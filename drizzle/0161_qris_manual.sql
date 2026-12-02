-- HYG-AUDIT-35 (PR-24, BILL-17, BILL-18; NEEDS-REVIEW #5): the manual QRIS tender `qris_manual`. A clinic shows its static QRIS
-- sticker, the patient pays, the cashier confirms the credit in the bank or e-wallet merchant app and records the amount with the
-- reference (RRN or transaction id) it shows. No gateway, no charge, no port: it is a counter tender like EDC — the same payment_receive
-- path, the same allocation, the same tender account (ledger_tender: every external tender other than cash and transfer → Kliring
-- gateway, spec 11 :67 "gateway/QRIS/EDC"), stamped on the receiver's shift and shown there as its own expected line.
-- The reference is required and pays once per tenant (case-insensitive unique index). The SET-14 QRIS switch governs it (no new
-- setting: AGENTS.md "Settings are only the PR-38 list"). MDR is not modelled here: spec 11 books merchant fees at gateway settlement
-- (GatewaySettlementReceived), which is not built for any tender yet.

-- (1) The method lists of the payment tables (their checks re-created with the same terms plus qris_manual).
ALTER TABLE "payments" DROP CONSTRAINT "payments_check";--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_check" CHECK ("payments"."seq" between 1 and 6 and "payments"."method" in ('cash','edc','transfer','qris','qris_manual','va','payment_link','balance') and "payments"."environment" in ('production','staging','demo','local')
      and "payments"."amount" between 1 and 1000000000000
      and (("payments"."method" = 'cash') = ("payments"."cash_tendered" is not null)) and num_nonnulls("payments"."cash_tendered", "payments"."change_given") in (0, 2)
      and ("payments"."cash_tendered" is null or "payments"."cash_tendered" between "payments"."amount" and 1000000000000 and "payments"."change_given" = "payments"."cash_tendered" - "payments"."amount")
      and ("payments"."details" is null or jsonb_typeof("payments"."details") = 'object')
      and ("payments"."provider" is null or length("payments"."provider") between 1 and 40) and ("payments"."provider_account" is null or length("payments"."provider_account") between 1 and 80)
      and "payments"."received_as" in ('owner','manager','fo_cashier','finance'));--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_qris_manual_check" CHECK ("payments"."method" <> 'qris_manual'
      or coalesce("payments"."details" ->> 'reference', '') ~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$' and coalesce("payments"."details" - 'reference' = '{}'::jsonb, false)
         and "payments"."charge_id" is null and not "payments"."is_simulated");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_qris_manual_reference_key" ON "payments" USING btree ("tenant_id", upper("details" ->> 'reference')) WHERE "payments"."method" = 'qris_manual';--> statement-breakpoint
ALTER TABLE "payment_allocations" DROP CONSTRAINT "payment_allocations_check";--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_check" CHECK (num_nonnulls("payment_allocations"."invoice_line_id", "payment_allocations"."top_up_id", "payment_allocations"."booking_deposit_id", "payment_allocations"."receivable_id") = 1 and "payment_allocations"."amount" between 1 and 1000000000000
      and "payment_allocations"."vat_portion" between 0 and "payment_allocations"."amount" and "payment_allocations"."method" in ('cash','edc','transfer','qris','qris_manual','va','payment_link','balance') and "payment_allocations"."environment" in ('production','staging','demo','local'));--> statement-breakpoint
ALTER TABLE "cash_shift_count_lines" DROP CONSTRAINT "cash_shift_count_lines_check";--> statement-breakpoint
ALTER TABLE "cash_shift_count_lines" ADD CONSTRAINT "cash_shift_count_lines_check" CHECK ("cash_shift_count_lines"."method" in ('cash','edc','transfer','qris','qris_manual','va','payment_link','balance') and "cash_shift_count_lines"."payments" >= 0 and "cash_shift_count_lines"."received" >= 0 and "cash_shift_count_lines"."paid_out" >= 0
      and ("cash_shift_count_lines"."method" = 'cash' or "cash_shift_count_lines"."paid_out" = 0) and (("cash_shift_count_lines"."method" = 'cash') = ("cash_shift_count_lines"."counted" is not null)));--> statement-breakpoint

-- (2) kasir_method_enabled (re-created from 0087, the same signature): manual QRIS follows the SET-14 QRIS switch.
CREATE OR REPLACE FUNCTION public.kasir_method_enabled(p_method text, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((public.setting_value_at('SET-14', NULL, p_at) -> 'metode') ?
    CASE p_method WHEN 'cash' THEN 'tunai' WHEN 'edc' THEN 'edc' WHEN 'transfer' THEN 'transfer' WHEN 'qris' THEN 'qris' WHEN 'qris_manual' THEN 'qris' WHEN 'balance' THEN 'saldo' ELSE '-' END, false)
$$;--> statement-breakpoint

-- (3) payment_receive (re-created from 0096, the same signature, definer, search_path and grants): qris_manual is a counter tender
-- with its required reference, refused when the reference was already used in the tenant.
CREATE OR REPLACE FUNCTION public.payment_receive(p_key text, p_invoice uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  i public.invoices;
  v_at timestamptz := clock_timestamp();
  v_t jsonb;
  v_sum bigint := 0;
  v_r jsonb;
  v_con text;
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice FOR UPDATE;
  IF i.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice %', i.state USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = i.tenant_id AND ap.type = 'invoice_void' AND ap.subject_id = i.id AND ap.state = 'pending') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: void_pending' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'tenders' <> '{}'::jsonb OR jsonb_typeof(p -> 'tenders') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p -> 'tenders') NOT BETWEEN 1 AND 6
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t
                 WHERE jsonb_typeof(t) IS DISTINCT FROM 'object' OR t - 'method' - 'amount' - 'cash_tendered' - 'details' <> '{}'::jsonb
                    OR coalesce(t ->> 'method', '') NOT IN ('cash','edc','transfer','qris','qris_manual','va','payment_link','balance')
                    OR jsonb_typeof(t -> 'amount') IS DISTINCT FROM 'number' OR (t ->> 'amount') !~ '^[1-9]\d{0,12}$'
                    OR (t ->> 'method' = 'cash') <> (t ? 'cash_tendered')
                    OR t ? 'cash_tendered' AND (jsonb_typeof(t -> 'cash_tendered') IS DISTINCT FROM 'number' OR (t ->> 'cash_tendered') !~ '^[1-9]\d{0,12}$'
                                                 OR (t ->> 'cash_tendered')::bigint < (t ->> 'amount')::bigint)
                    OR t ? 'details' AND (t ->> 'method' NOT IN ('edc','transfer','qris_manual') OR jsonb_typeof(t -> 'details') IS DISTINCT FROM 'object'
                                          OR (t -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' <> '{}'::jsonb
                                          OR EXISTS (SELECT 1 FROM jsonb_each(t -> 'details') d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)))
     OR (SELECT count(*) FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'cash') > 1
     OR (SELECT count(*) FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'balance') > 1 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tenders' USING ERRCODE = '22023';
  END IF;
  -- HYG-AUDIT-35: a manual QRIS tender carries only its reference (the RRN or transaction id from the merchant app), required.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'qris_manual'
               AND (jsonb_typeof(t -> 'details') IS DISTINCT FROM 'object' OR (t -> 'details') - 'reference' <> '{}'::jsonb
                    OR coalesce(t #>> '{details,reference}', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference' USING ERRCODE = '22023';
  END IF;
  -- One reference pays once per tenant (case-insensitive): not twice in this Terima, not again after an earlier one. The unique
  -- index payments_qris_manual_reference_key settles a race (mapped below).
  IF (SELECT count(*) - count(DISTINCT upper(t #>> '{details,reference}')) FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'qris_manual') > 0
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t JOIN public.payments y
                  ON y.tenant_id = a.tenant_id AND y.method = 'qris_manual' AND upper(y.details ->> 'reference') = upper(t #>> '{details,reference}')
                 WHERE t ->> 'method' = 'qris_manual') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference_used' USING ERRCODE = '22023';
  END IF;
  FOR v_t IN SELECT t FROM jsonb_array_elements(p -> 'tenders') t LOOP
    IF v_t ->> 'method' IN ('qris','va','payment_link') THEN
      RAISE EXCEPTION 'ERR_NOT_AVAILABLE: payment_port' USING ERRCODE = '55000';
    ELSIF NOT public.kasir_method_enabled(v_t ->> 'method', v_at) THEN
      RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
    ELSIF v_t ->> 'method' = 'balance' AND i.patient_id IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_AVAILABLE: balance' USING ERRCODE = '55000';
    END IF;
    v_sum := v_sum + (v_t ->> 'amount')::bigint;
  END LOOP;
  -- Lines in id order, locked; the outstanding is read under the lock.
  PERFORM 1 FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id ORDER BY l.id FOR UPDATE;
  IF public.kasir_payable(i.tenant_id, i.id) = 0 AND public.kasir_outstanding(i.tenant_id, i.id) > 0 THEN -- T-080
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: discount_pending' USING ERRCODE = '55000';
  END IF;
  IF v_sum > public.kasir_payable(i.tenant_id, i.id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: overpayment' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = i.tenant_id AND pk.invoice_id = i.id AND public.kasir_line_paid(pk.tenant_id, pk.invoice_line_id) = 0
               AND v_sum < pk.min_dp) THEN
    RAISE EXCEPTION 'ERR_MIN_DP_NOT_MET: min_dp' USING ERRCODE = 'P0422';
  END IF;
  BEGIN
    v_r := public.kasir_record_payment(i, p_key, p -> 'tenders', NULL, a.staff_id, a.role, v_at);
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_con = CONSTRAINT_NAME;
    IF v_con = 'payments_qris_manual_reference_key' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference_used' USING ERRCODE = '22023';
    END IF;
    RAISE;
  END;
  PERFORM public.audit_append('money_correction', 'receipt', (v_r ->> 'receipt_id')::uuid, 'success', 'payment_received');
  RETURN jsonb_build_object('receipt_id', v_r -> 'receipt_id', 'number', v_r -> 'number', 'paid', v_r -> 'paid', 'change', v_r -> 'change',
    'outstanding', public.kasir_outstanding(i.tenant_id, i.id));
END
$$;--> statement-breakpoint

-- (4) kasir_invoice_get (re-created from 0097, the same signature): the manual QRIS tender after QRIS.
CREATE OR REPLACE FUNCTION public.kasir_invoice_get(p_invoice uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  i public.invoices;
  v_mask boolean := a.role = 'auditor';
  v_at timestamptz := clock_timestamp();
  c public.payment_port_configs;
  v_port boolean;
  v_prod_mock boolean;
  v_bal bigint;
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  v_bal := CASE WHEN i.patient_id IS NULL THEN 0 ELSE public.balance_of(i.tenant_id, i.patient_id) END;
  c := public.payment_port_of(i.tenant_id);
  v_port := public.payment_port_usable(c);
  -- BILL-29, scenario PR-68: a production tenant whose port is the mock is not offered QRIS, VA or link at all.
  v_prod_mock := c.id IS NOT NULL AND c.provider = 'mock' AND public.payment_deploy_env() = 'production';
  RETURN public.kasir_invoice_row(i, v_mask) || jsonb_build_object(
    'branch', (SELECT jsonb_build_object('id', b.id, 'name', b.name) FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id),
    'is_pkp_at_issue', i.is_pkp_at_issue, 'patient_balance', CASE WHEN v_mask OR i.patient_id IS NULL THEN NULL ELSE v_bal END, 'voided_at', i.voided_at, 'role', a.role,
    'can_pay', a.role IN ('owner','manager','fo_cashier','finance'),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'name', cv.name, 'quantity', l.quantity, 'unit_price', l.unit_price,
                                 'discount', l.discount, 'discount_kind', l.discount_kind,
                                 'discount_requested', (SELECT ap.amount_rupiah FROM public.approvals ap WHERE ap.tenant_id = l.tenant_id AND ap.id = l.discount_approval_id AND ap.state = 'pending'),
                                 'promo_code', (SELECT pc.code FROM public.promo_usages pu JOIN public.promo_codes pc ON pc.tenant_id = pu.tenant_id AND pc.id = pu.promo_id
                                                 WHERE pu.tenant_id = l.tenant_id AND pu.invoice_line_id = l.id),
                                 'line_total', l.line_total, 'tax_category', l.tax_category, 'vat_amount', l.vat_amount,
                                 'vat_recognised', l.vat_recognised_amount, 'paid', public.kasir_line_paid(l.tenant_id, l.id), 'plan_item_id', l.plan_item_id,
                                 'dispensing', (SELECT jsonb_build_object('id', d.id, 'state', d.state) FROM public.dispensings d WHERE d.tenant_id = l.tenant_id AND d.invoice_line_id = l.id))
                                 ORDER BY l.created_at, l.id)
                         FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
                        WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), '[]'::jsonb),
    'receipts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'number', r.number, 'total', r.total, 'issued_at', r.issued_at, 'is_simulated', r.is_simulated,
                                    'payments', (SELECT jsonb_agg(jsonb_build_object('seq', y.seq, 'method', y.method, 'amount', y.amount, 'change', y.change_given) ORDER BY y.seq)
                                                   FROM public.payments y WHERE y.tenant_id = r.tenant_id AND y.receipt_id = r.id)) ORDER BY r.issued_at, r.id)
                            FROM public.receipts r WHERE r.tenant_id = i.tenant_id AND r.invoice_id = i.id), '[]'::jsonb),
    -- QRIS, VA and link: available through a usable port with the channel (QRIS also enabled in SET-14); VA listed only
    -- for a provisioned port that has it (r2 F-4); none of them in production with the mock. HYG-AUDIT-35: manual QRIS (a static sticker,
    -- confirmed in the merchant app, no port) follows the SET-14 QRIS switch and is offered with or without a port.
    'tenders', (SELECT jsonb_agg(jsonb_build_object('method', m.k, 'available', m.ok, 'blocked', m.why) ORDER BY m.o) FROM (VALUES
        (1, 'cash', public.kasir_method_enabled('cash', v_at), CASE WHEN NOT public.kasir_method_enabled('cash', v_at) THEN 'method_disabled' END),
        (2, 'qris', v_port AND 'qris' = ANY (c.channels) AND public.kasir_method_enabled('qris', v_at),
            CASE WHEN NOT v_port OR NOT 'qris' = ANY (coalesce(c.channels, '{}')) THEN 'payment_port' WHEN NOT public.kasir_method_enabled('qris', v_at) THEN 'method_disabled' END),
        (3, 'qris_manual', public.kasir_method_enabled('qris_manual', v_at), CASE WHEN NOT public.kasir_method_enabled('qris_manual', v_at) THEN 'method_disabled' END),
        (4, 'edc', public.kasir_method_enabled('edc', v_at), CASE WHEN NOT public.kasir_method_enabled('edc', v_at) THEN 'method_disabled' END),
        (5, 'transfer', public.kasir_method_enabled('transfer', v_at), CASE WHEN NOT public.kasir_method_enabled('transfer', v_at) THEN 'method_disabled' END),
        (6, 'va', v_port AND 'va' = ANY (c.channels), NULL),
        (7, 'payment_link', v_port AND 'payment_link' = ANY (coalesce(c.channels, '{}')), CASE WHEN NOT (v_port AND 'payment_link' = ANY (coalesce(c.channels, '{}'))) THEN 'payment_port' END),
        (8, 'balance', i.patient_id IS NOT NULL AND v_bal > 0 AND public.kasir_method_enabled('balance', v_at),
            CASE WHEN NOT public.kasir_method_enabled('balance', v_at) THEN 'method_disabled' WHEN i.patient_id IS NULL OR v_bal = 0 THEN 'balance' END)) m(o, k, ok, why)
      WHERE NOT (v_prod_mock AND m.k IN ('qris','va','payment_link')) AND NOT (m.k = 'va' AND NOT (v_port AND 'va' = ANY (coalesce(c.channels, '{}'))))),
    'port', CASE WHEN v_port THEN jsonb_build_object('provider', c.provider, 'simulated', c.provider = 'mock') END,
    'charges', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'channel', x.channel, 'amount', x.amount, 'state', x.state, 'order_ref', x.order_ref,
                                   'expires_at', x.expires_at, 'is_simulated', x.is_simulated, 'review_flag', x.review_flag, 'balance_pending', x.balance_pending,
                                   'receipt_id', x.receipt_id) ORDER BY x.created_at DESC, x.id)
                           FROM public.payment_charges x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id), '[]'::jsonb),
    'void', (SELECT jsonb_build_object('approval_id', ap.id, 'state', ap.state, 'requested_at', ap.requested_at,
                                       'reason', CASE WHEN v_mask THEN NULL ELSE ap.request_reason END)
               FROM public.approvals ap WHERE ap.tenant_id = i.tenant_id AND ap.type = 'invoice_void' AND ap.subject_id = i.id
              ORDER BY ap.requested_at DESC LIMIT 1));
END
$$;--> statement-breakpoint

-- (5) kasir_receipt_body (re-created from 0148, the same signature): the receipt names manual QRIS with its reference.
CREATE OR REPLACE FUNCTION public.kasir_receipt_body(i public.invoices, p_number text, p_at timestamptz, p_tenders jsonb, OUT body text, OUT paper text, OUT template_version_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b public.branches;
  tv public.document_template_versions;
  vi jsonb := public.vendor_identity();
  v_lines text;
  v_methods text;
  v_vals jsonb;
  rp text;
  v_subtotal bigint;
  v_discount bigint;
  v_total bigint;
  v_vat bigint;
  v_cashier text;
  v_patient public.patients;
  fmt CONSTANT text := 'FM999G999G999G999';
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = i.tenant_id AND x.id = i.branch_id;
  SELECT string_agg(cv.name || ' × ' || l.quantity || '  Rp' || to_char(l.line_total, fmt), E'\n' ORDER BY l.created_at, l.id)
    INTO v_lines FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
   WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  SELECT coalesce(sum(l.unit_price * l.quantity), 0), coalesce(sum(l.discount), 0), coalesce(sum(l.line_total), 0), coalesce(sum(l.vat_amount), 0)
    INTO v_subtotal, v_discount, v_total, v_vat FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  SELECT string_agg(CASE t ->> 'method' WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN 'EDC' WHEN 'transfer' THEN 'Transfer' WHEN 'qris' THEN 'QRIS' WHEN 'qris_manual' THEN 'QRIS (Ref ' || (t #>> '{details,reference}') || ')' WHEN 'va' THEN 'Virtual Account' WHEN 'payment_link' THEN 'Link Bayar' WHEN 'balance' THEN 'Saldo' ELSE t ->> 'method' END
                    || ' Rp' || to_char((t ->> 'amount')::bigint, fmt), ', ')
    INTO v_methods FROM jsonb_array_elements(p_tenders) t;
  rp := 'Rp' || to_char((SELECT sum((t ->> 'amount')::bigint) FROM jsonb_array_elements(p_tenders) t), fmt);
  SELECT pt.* INTO v_patient FROM public.patients pt WHERE pt.tenant_id = i.tenant_id AND pt.id = public.patient_canonical(i.tenant_id, i.patient_id);
  v_cashier := coalesce((SELECT s.display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = public.app_staff_id()), 'Pembayaran online');
  v_vals := jsonb_build_object(
    'klinik.nama', (SELECT t.legal_name FROM public.tenants t WHERE t.id = i.tenant_id),
    'klinik.npwp', (SELECT t.npwp FROM public.tenants t WHERE t.id = i.tenant_id),
    'cabang.nama', b.name, 'cabang.alamat', b.address,
    'tanggal', to_char((p_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI'),
    'struk.nomor', p_number, 'struk.baris', replace(v_lines, ',', '.'), 'struk.total', replace(rp, ',', '.'), 'struk.metode_bayar', replace(v_methods, ',', '.'),
    'struk.subtotal', replace('Rp' || to_char(v_subtotal, fmt), ',', '.'),
    'struk.diskon', replace('Rp' || to_char(v_discount, fmt), ',', '.'),
    'struk.total_tagihan', replace('Rp' || to_char(v_total, fmt), ',', '.'),
    'struk.ppn', CASE WHEN v_vat > 0 THEN replace('Termasuk PPN Rp' || to_char(v_vat, fmt), ',', '.') ELSE 'Tanpa PPN' END,
    'kasir.nama', v_cashier,
    'pasien.nama', v_patient.full_name,
    'pasien.no_rm', v_patient.mrn,
    'vendor.nama', coalesce(vi ->> 'legal_name', '') || CASE WHEN vi -> 'placeholders' ? 'legal_name' THEN ' (contoh, belum diisi)' ELSE '' END);
  SELECT v.* INTO tv FROM public.document_template_versions v JOIN public.document_templates t ON t.tenant_id = v.tenant_id AND t.id = v.template_id
   WHERE v.tenant_id = i.tenant_id AND v.kind = 'receipt' AND v.state = 'active' AND t.state = 'active'
   ORDER BY v.created_at DESC, v.id DESC LIMIT 1;
  IF tv.id IS NOT NULL THEN
    body := public.template_fill(tv.body, v_vals);
    paper := tv.paper;
    template_version_id := tv.id;
    UPDATE public.document_template_versions SET used_at = clock_timestamp() WHERE tenant_id = tv.tenant_id AND id = tv.id AND used_at IS NULL;
  ELSE
    body := public.template_fill(E'{{klinik.nama}}\n{{cabang.nama}} · {{cabang.alamat}}\nNPWP {{klinik.npwp}}\n\nStruk {{struk.nomor}}\n{{tanggal}}\n'
              || CASE WHEN v_patient.id IS NOT NULL THEN E'Pasien {{pasien.nama}} · {{pasien.no_rm}}\n' ELSE '' END
              || E'Kasir {{kasir.nama}}\n\n{{struk.baris}}\n\nSubtotal {{struk.subtotal}}\n'
              || CASE WHEN v_discount > 0 THEN E'Diskon {{struk.diskon}}\n' ELSE '' END
              || E'Total tagihan {{struk.total_tagihan}}\n{{struk.ppn}}\n\nTotal dibayar {{struk.total}}\n{{struk.metode_bayar}}', v_vals);
    paper := '80mm';
  END IF;
END
$$;
