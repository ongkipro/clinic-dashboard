-- HYG-AUDIT-2 R3 lane "cashier" (E1-05, E1-17, DEC-138 (10)). Two readers the Kasir screens need and no existing reader covers, and the
-- receipt body with the DEC-138 receipt content. No table, policy or writer changes.
--
-- (1) kasir_branch_staff: the staff a Kasir form may name at a branch — the collectors of an addition released before payment
--     (FO/cashier or manager of the branch, addition_release's own check) and the BCs of the branch (commission_attribute_sale's
--     closing/guiding BC). FO/cashier cannot read staff, staff_branches or memberships under RLS (0013), so the pickers need a definer.
--     The Kasir readers (kasir_reader: owner, manager, FO/cashier, finance, auditor; branch roles at their active branch only).
--     Ids and display names only.
CREATE FUNCTION public.kasir_branch_staff(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
BEGIN
  IF a.branch_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'collectors', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) ORDER BY x.name, x.id) FROM (
        SELECT DISTINCT s.id, s.display_name AS name FROM public.staff s
          JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
          JOIN public.staff_branches sb ON sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = a.branch_id AND sb.role IN ('fo_cashier','manager')
         WHERE s.tenant_id = a.tenant_id AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())) x), '[]'::jsonb),
    'bcs', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) ORDER BY x.name, x.id) FROM (
        SELECT DISTINCT s.id, s.display_name AS name FROM public.staff s
          JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
          JOIN public.staff_branches sb ON sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = a.branch_id AND sb.role = 'bc'
         WHERE s.tenant_id = a.tenant_id AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.kasir_branch_staff(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.kasir_branch_staff(uuid) TO clinic_app;--> statement-breakpoint

-- (2) kasir_sale_attribution: the sale attribution of a tagihan for the Kasir "Atribusi" card — the active closing/guiding BC (names)
--     and whether a correction waits in Persetujuan. commission_sale_attributions is readable only through commission_readable (the BC
--     itself, finance, owner), so the cashier needs a definer. The Kasir readers at the tagihan's branch; ids and display names only.
CREATE FUNCTION public.kasir_sale_attribution(p_invoice uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  i public.invoices;
  cur public.commission_sale_attributions;
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF i.id IS NULL OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO cur FROM public.commission_sale_attributions x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND x.state = 'active'
   ORDER BY x.attributed_at DESC, x.id DESC LIMIT 1;
  RETURN jsonb_build_object('invoice_id', i.id, 'branch_id', i.branch_id,
    'closing', (SELECT jsonb_build_object('id', s.id, 'name', s.display_name) FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = cur.closing_bc_staff_id),
    'guiding', (SELECT jsonb_build_object('id', s.id, 'name', s.display_name) FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = cur.guiding_bc_staff_id),
    'pending', EXISTS (SELECT 1 FROM public.commission_sale_attributions x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND x.state = 'pending_approval'));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.kasir_sale_attribution(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.kasir_sale_attribution(uuid) TO clinic_app;--> statement-breakpoint

-- (2b) kasir_addition_queue (E1-05): open visits of a branch with an approved Tindakan Tambahan not yet on an issued tagihan, so the Kasir
--      can release it (Izinkan Mulai) or bill it — kasir_queue lists only visits without an issued tagihan, and an addition usually comes
--      after the visit tagihan. Counts and flags only (no item, reason, dose or condition); the patient masked for the auditor.
--      The Kasir readers (kasir_reader); the branch is the reader's active branch, else the one asked for.
CREATE FUNCTION public.kasir_addition_queue(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(x.j ORDER BY x.t) FROM (
      SELECT jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, a.role = 'auditor'),
               'unbilled', count(*), 'unreleased', count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.addition_releases r WHERE r.tenant_id = t.tenant_id AND r.plan_item_id = t.id)),
               'counted', public.addition_unbilled_counted(v.tenant_id, v.id)) j, v.checked_in_at t
        FROM public.visits v
        JOIN public.clinical_requests q ON q.tenant_id = v.tenant_id AND q.visit_id = v.id
        JOIN public.plan_items t ON t.tenant_id = q.tenant_id AND t.id = q.added_item_id
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.closed_at IS NULL
         AND public.addition_of_visit(v.tenant_id, v.id, t.id) AND (public.addition_line(v.tenant_id, v.id, t.id)).id IS NULL
       GROUP BY v.tenant_id, v.id, v.checked_in_at, v.patient_id
       ORDER BY v.checked_in_at LIMIT 200) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.kasir_addition_queue(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.kasir_addition_queue(uuid) TO clinic_app;--> statement-breakpoint

-- (2c) kasir_patient_sale_options (E1-01, E1-10): what the Kasir may sell or take for a patient at a branch — the active package items with
--      the branch price now (Jual Paket) and the patient's scheduled appointments there whose service takes a booking DP and has none yet
--      (Terima DP), with the DP amount. catalog_versions is unreadable to FO/cashier and finance under RLS (0054), so the Kasir needs a
--      definer. No clinical content: item names, prices, appointment start and DP amount only. The Kasir readers (kasir_reader); the
--      branch is the reader's active branch, else the one asked for.
CREATE FUNCTION public.kasir_patient_sale_options(p_branch uuid, p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  v_patient uuid;
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT public.patient_canonical(p.tenant_id, p.id) INTO v_patient FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient;
  IF v_patient IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'packages', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', i.id, 'name', v.name, 'price', public.catalog_branch_price(i.id, a.branch_id, clock_timestamp()))
                                           ORDER BY v.name, i.id)
        FROM public.catalog_items i JOIN public.catalog_versions v ON v.tenant_id = i.tenant_id AND v.item_id = i.id AND v.state = 'active'
       WHERE i.tenant_id = a.tenant_id AND i.kind = 'package'), '[]'::jsonb),
    'dp_due', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ap.id, 'starts_at', ap.starts_at, 'name', v.name, 'amount', v.booking_dp_amount) ORDER BY ap.starts_at, ap.id)
        FROM public.appointments ap JOIN public.catalog_versions v ON v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id
       WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = a.branch_id AND public.patient_canonical(ap.tenant_id, ap.patient_id) = v_patient
         AND ap.state IN ('held','booked','confirmed') AND (ap.state <> 'held' OR ap.hold_until > clock_timestamp()) AND v.booking_dp_enabled
         AND NOT EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id)), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.kasir_patient_sale_options(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.kasir_patient_sale_options(uuid, uuid) TO clinic_app;--> statement-breakpoint

-- (3) kasir_receipt_body (re-created from 0090; DEC-138 (10)): the receipt names the patient and RM (when the tagihan has one), the
--     cashier (the acting staff; an online payment settled without staff says so), the subtotal before discount, the discount, the
--     tagihan total and a PPN line ("Termasuk PPN" with the VAT of the lines, "Tanpa PPN" when none). New template values kasir.nama,
--     struk.subtotal, struk.diskon, struk.total_tagihan, struk.ppn for tenant templates. Same signature, attributes (no definer: it runs
--     inside its calling writers) and grants; the receipt stays frozen at payment (only new receipts change).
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
  SELECT string_agg(CASE t ->> 'method' WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN 'EDC' WHEN 'transfer' THEN 'Transfer' WHEN 'qris' THEN 'QRIS' WHEN 'va' THEN 'Virtual Account' WHEN 'payment_link' THEN 'Link Bayar' WHEN 'balance' THEN 'Saldo' ELSE t ->> 'method' END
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
$$;--> statement-breakpoint

-- (4) KW receipts of a booking DP and a balance top-up (DEC-138 (10), review MINOR-3): the same content as an invoice receipt — patient
--     name and RM, the cashier, the subtotal and a PPN line ("Termasuk PPN" with the DP's VAT; a top-up is a prepayment: "Tanpa PPN").
--     deposit_receive (from 0133) and balance_top_up (from 0091) are re-created with only their body text changed: same signature,
--     SECURITY DEFINER, search_path, checks, writes and grants (CREATE OR REPLACE keeps the ACL). The shared header is a plain helper,
--     not executable by the app.
CREATE FUNCTION public.kasir_kw_header(p_tenant uuid, p_patient uuid, p_staff uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'Pasien ' || coalesce(pt.full_name, 'Pasien') || ' · ' || pt.mrn || E'\nKasir '
         || coalesce((SELECT s.display_name FROM public.staff s WHERE s.tenant_id = p_tenant AND s.id = p_staff), '-')
    FROM public.patients pt WHERE pt.tenant_id = p_tenant AND pt.id = p_patient
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.kasir_kw_header(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.deposit_receive(p_key text, p_appointment uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  ap public.appointments;
  v public.catalog_versions;
  b public.branches;
  s record;
  v_at timestamptz;
  v_pkp boolean;
  v_split record;
  v_amount bigint;
  v_number text;
  v_receipt uuid;
  v_pay uuid;
  v_id uuid;
  v_patient uuid;
  v_body text;
BEGIN
  -- Roles: kasir_actor admits owner, manager, FO/cashier and finance only (mutation run 1: a second check here was redundant).
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'cash_tendered' - 'details' <> '{}'::jsonb
     OR coalesce(p ->> 'method', '') NOT IN ('cash','edc','transfer')
     OR (p ->> 'method' = 'cash') <> (p ? 'cash_tendered')
     OR p ? 'cash_tendered' AND (jsonb_typeof(p -> 'cash_tendered') IS DISTINCT FROM 'number' OR (p ->> 'cash_tendered') !~ '^[1-9]\d{0,12}$')
     OR p ? 'details' AND (p ->> 'method' NOT IN ('edc','transfer') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: deposit' USING ERRCODE = '22023';
  END IF;
  PERFORM public.booking_expire_holds(a.tenant_id);
  SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = a.tenant_id AND x.id = p_appointment FOR UPDATE;
  IF ap.id IS NULL OR a.branch_id IS NOT NULL AND ap.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  -- Idempotent replay: the same key on the same appointment returns the deposit.
  SELECT x.id INTO v_id FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.id = v_id AND x.appointment_id = ap.id) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a deposit with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN (SELECT jsonb_build_object('deposit_id', x.id, 'receipt_id', x.receipt_id, 'number', r.number, 'amount', x.amount, 'change', 0, 'replayed', true)
              FROM public.booking_deposits x JOIN public.receipts r ON r.tenant_id = x.tenant_id AND r.id = x.receipt_id WHERE x.tenant_id = a.tenant_id AND x.id = v_id);
  END IF;
  IF ap.state NOT IN ('held','booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF ap.state = 'held' AND ap.hold_until <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: hold_expired' USING ERRCODE = '55000';
  END IF;
  IF ap.state = 'held' AND NOT public.tenant_capability('new_booking') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant does not take new bookings now' USING ERRCODE = '42501';
  END IF;
  -- T-120 ARCH-10 >>
  IF ap.state = 'held' AND ap.channel = 'online' THEN
    PERFORM public.real_patient_gate_assert(a.tenant_id);
  END IF;
  -- T-120 ARCH-10 <<
  IF EXISTS (SELECT 1 FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.appointment_id = ap.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: deposit_exists' USING ERRCODE = '55000';
  END IF;
  v_at := clock_timestamp();
  SELECT * INTO v FROM public.catalog_versions x WHERE x.tenant_id = a.tenant_id AND x.id = ap.catalog_version_id;
  SELECT * INTO s FROM public.deposit_setting(ap.branch_id, v_at);
  IF NOT s.enabled OR NOT v.booking_dp_enabled THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: deposit_off' USING ERRCODE = '55000';
  END IF;
  IF NOT public.kasir_method_enabled(p ->> 'method', v_at) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  END IF;
  v_amount := v.booking_dp_amount;
  IF p ? 'cash_tendered' AND (p ->> 'cash_tendered')::bigint < v_amount THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: cash_tendered' USING ERRCODE = '22023';
  END IF;
  v_pkp := public.tax_pkp_at(a.tenant_id, v_at, ap.branch_id);
  IF v_pkp AND v.tax_category IN ('taxable_service','taxable_goods') THEN
    PERFORM public.feature_gate_lock('vat_on_invoices');
    IF NOT public.feature_gate_open('vat_on_invoices') THEN
      RAISE EXCEPTION 'ERR_GATE_CLOSED: vat_on_invoices' USING ERRCODE = '42501';
    END IF;
  END IF;
  SELECT * INTO v_split FROM public.tax_vat_split(v_amount, v.tax_category, v_pkp);
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = ap.branch_id;
  v_patient := public.patient_canonical(a.tenant_id, ap.patient_id);
  IF ap.state = 'held' THEN
    UPDATE public.appointments SET state = 'booked', hold_until = NULL WHERE tenant_id = ap.tenant_id AND id = ap.id;
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (a.tenant_id, ap.branch_id, 'AppointmentBooked', 'appointment', ap.id, a.staff_id, a.role, jsonb_build_object('appointment_id', ap.id, 'branch_id', ap.branch_id,
            'patient_id', ap.patient_id, 'catalog_version_id', ap.catalog_version_id, 'performer_staff_id', ap.performer_staff_id, 'channel', ap.channel));
  END IF;
  v_number := public.kasir_next_number(a.tenant_id, b.id, 'KW');
  v_body := (SELECT t.legal_name FROM public.tenants t WHERE t.id = a.tenant_id) || E'\n' || b.name || coalesce(' · ' || b.address, '') || E'\n\nStruk ' || v_number
            || E'\n' || to_char((v_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI')
            || E'\n' || public.kasir_kw_header(a.tenant_id, v_patient, a.staff_id)
            || E'\n\nDP booking ' || v.name || '  Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\nJadwal ' || to_char((ap.starts_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI')
            || E'\n\nSubtotal Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || CASE WHEN v_split.vat > 0 THEN E'\nTermasuk PPN Rp' || replace(to_char(v_split.vat, 'FM999G999G999G999'), ',', '.') ELSE E'\nTanpa PPN' END
            || E'\n\nTotal dibayar Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n' || CASE p ->> 'method' WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN 'EDC' ELSE 'Transfer' END || ' Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.');
  BEGIN
    INSERT INTO public.receipts (tenant_id, branch_id, invoice_id, number, total, body, paper, is_simulated, command_key, issued_by, issued_as, issued_at)
    VALUES (a.tenant_id, b.id, NULL, v_number, v_amount, v_body, '80mm', false, p_key, a.staff_id, a.role, v_at)
    RETURNING id INTO v_receipt;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a receipt with this key exists' USING ERRCODE = '23505';
  END;
  INSERT INTO public.booking_deposits (tenant_id, branch_id, appointment_id, patient_id, catalog_version_id, receipt_id, method, amount, tax_category,
                                       is_pkp_at_receipt, vat_base, vat_amount, vat_recognised_amount, cutoff_hours, command_key, received_by, received_as, received_at)
  VALUES (a.tenant_id, b.id, ap.id, v_patient, v.id, v_receipt, p ->> 'method', v_amount, v.tax_category, v_pkp, v_split.base, v_split.vat, v_split.vat,
          s.cutoff_hours, p_key, a.staff_id, a.role, v_at)
  RETURNING id INTO v_id;
  INSERT INTO public.payments (tenant_id, branch_id, receipt_id, seq, invoice_id, patient_id, method, amount, cash_tendered, change_given, details,
                               environment, is_simulated, received_by, received_as, received_at)
  VALUES (a.tenant_id, b.id, v_receipt, 1, NULL, v_patient, p ->> 'method', v_amount, (p ->> 'cash_tendered')::bigint,
          CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount END, p -> 'details', 'production', false, a.staff_id, a.role, v_at)
  RETURNING id INTO v_pay;
  INSERT INTO public.payment_allocations (tenant_id, branch_id, payment_id, booking_deposit_id, amount, vat_portion, method, environment, is_simulated)
  VALUES (a.tenant_id, b.id, v_pay, v_id, v_amount, v_split.vat, p ->> 'method', 'production', false);
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (a.tenant_id, b.id, 'PaymentReceived', 'payment', v_pay, a.staff_id, a.role, jsonb_build_object('payment_id', v_pay, 'deposit_id', v_id)),
         (a.tenant_id, b.id, 'BookingDepositReceived', 'booking_deposit', v_id, a.staff_id, a.role, jsonb_build_object('deposit_id', v_id, 'appointment_id', ap.id, 'payment_id', v_pay));
  PERFORM public.audit_append('money_correction', 'booking_deposit', v_id, 'success', 'booking_deposit_received');
  RETURN jsonb_build_object('deposit_id', v_id, 'receipt_id', v_receipt, 'number', v_number, 'amount', v_amount,
                            'change', CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount ELSE 0 END, 'replayed', false);
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.balance_top_up(p_key text, p_patient uuid, p_branch uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  -- The branch: a branch role's own; else the named one, the active one, or the tenant's first by name (r-impl F1).
  v_branch uuid := coalesce(a.branch_id, p_branch, NULLIF(current_setting('app.active_branch_id', true), '')::uuid,
                            (SELECT x.id FROM public.branches x WHERE x.tenant_id = a.tenant_id ORDER BY x.name, x.id LIMIT 1));
  v_patient uuid;
  v_at timestamptz := clock_timestamp();
  v_amount bigint;
  v_number text;
  v_receipt uuid;
  v_pay uuid;
  v_id uuid;
  b public.branches;
  v_body text;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'amount' - 'cash_tendered' - 'details' <> '{}'::jsonb
     OR coalesce(p ->> 'method', '') NOT IN ('cash','edc','transfer') OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,12}$'
     OR (p ->> 'method' = 'cash') <> (p ? 'cash_tendered')
     OR p ? 'cash_tendered' AND (jsonb_typeof(p -> 'cash_tendered') IS DISTINCT FROM 'number' OR (p ->> 'cash_tendered') !~ '^[1-9]\d{0,12}$'
                                   OR (p ->> 'cash_tendered')::bigint < (p ->> 'amount')::bigint)
     OR p ? 'details' AND (p ->> 'method' NOT IN ('edc','transfer') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: top_up' USING ERRCODE = '22023';
  END IF;
  IF NOT public.kasir_method_enabled(p ->> 'method', v_at) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = v_branch;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT public.patient_canonical(x.tenant_id, x.id) INTO v_patient FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient;
  IF v_patient IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_amount := (p ->> 'amount')::bigint;
  v_number := public.kasir_next_number(a.tenant_id, b.id, 'KW');
  v_body := (SELECT t.legal_name FROM public.tenants t WHERE t.id = a.tenant_id) || E'\n' || b.name || coalesce(' · ' || b.address, '') || E'\n\nStruk ' || v_number
            || E'\n' || to_char((v_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI')
            || E'\n' || public.kasir_kw_header(a.tenant_id, v_patient, a.staff_id)
            || E'\n\nIsi Saldo  Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n\nSubtotal Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\nTanpa PPN'
            || E'\n\nTotal dibayar Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n' || CASE p ->> 'method' WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN 'EDC' ELSE 'Transfer' END || ' Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.');
  BEGIN
    INSERT INTO public.receipts (tenant_id, branch_id, invoice_id, number, total, body, paper, is_simulated, command_key, issued_by, issued_as, issued_at)
    VALUES (a.tenant_id, b.id, NULL, v_number, v_amount, v_body, '80mm', false, p_key, a.staff_id, a.role, v_at)
    RETURNING id INTO v_receipt;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a receipt with this key exists' USING ERRCODE = '23505';
  END;
  INSERT INTO public.balance_top_ups (tenant_id, branch_id, patient_id, receipt_id, amount, command_key, received_by, received_as, received_at)
  VALUES (a.tenant_id, b.id, v_patient, v_receipt, v_amount, p_key, a.staff_id, a.role, v_at)
  RETURNING id INTO v_id;
  INSERT INTO public.payments (tenant_id, branch_id, receipt_id, seq, invoice_id, patient_id, method, amount, cash_tendered, change_given, details,
                               environment, is_simulated, received_by, received_as, received_at)
  VALUES (a.tenant_id, b.id, v_receipt, 1, NULL, v_patient, p ->> 'method', v_amount, (p ->> 'cash_tendered')::bigint,
          CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount END, p -> 'details', 'production', false, a.staff_id, a.role, v_at)
  RETURNING id INTO v_pay;
  INSERT INTO public.payment_allocations (tenant_id, branch_id, payment_id, top_up_id, amount, vat_portion, method, environment, is_simulated)
  VALUES (a.tenant_id, b.id, v_pay, v_id, v_amount, 0, p ->> 'method', 'production', false);
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (a.tenant_id, b.id, 'PaymentReceived', 'payment', v_pay, a.staff_id, a.role, jsonb_build_object('payment_id', v_pay, 'top_up_id', v_id));
  PERFORM public.balance_post(a.tenant_id, v_patient, b.id, 'top_up', v_amount, jsonb_build_object('source_kind', 'balance_top_up', 'source_id', v_id),
                              'top_up:' || v_id::text, a.staff_id, a.role);
  PERFORM public.audit_append('money_correction', 'receipt', v_receipt, 'success', 'balance_topped_up');
  RETURN jsonb_build_object('receipt_id', v_receipt, 'number', v_number, 'top_up_id', v_id, 'change',
                            CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount ELSE 0 END);
END
$$;
