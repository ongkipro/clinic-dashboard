-- 0352_tax_words_and_lists: q-tax. Decisions T5, T6, T10, T14, questions 49 and 53 (DECIDED-q-tax.md, 2026-12-24).
-- T6: a PKP prints the registered name, address and NPWP of the PT, "Harga termasuk PPN", and a note on an exempt line; a clinic that is not a PKP never
-- prints the word PPN (PER-11/PJ/2025 Pasal 51 to 54). T14: what a PKP gave away in a month. T5: turnover of last year. T10: how old the patients'
-- balances are. Question 53: written-off debts of a year. Question 49: the written agreement for taking a staff debt from pay.
-- Readers and texts only: no posting, no amount and no past receipt changes.
ALTER TABLE public.tenants ADD COLUMN tax_address text;--> statement-breakpoint
ALTER TABLE public.tenants ADD CONSTRAINT tenants_tax_address_check CHECK (tax_address IS NULL OR length(btrim(tax_address)) BETWEEN 10 AND 300);--> statement-breakpoint
ALTER TABLE public.tax_profile_changes ADD COLUMN tax_address text;--> statement-breakpoint
ALTER TABLE public.tax_profile_changes ADD CONSTRAINT tax_profile_changes_address_check CHECK (tax_address IS NULL OR length(btrim(tax_address)) BETWEEN 10 AND 300);--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.tenants_tax_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  c public.tax_profile_changes;
BEGIN
  IF (NEW.npwp, NEW.is_pkp, NEW.pkp_effective_from, NEW.tax_address) IS DISTINCT FROM (OLD.npwp, OLD.is_pkp, OLD.pkp_effective_from, OLD.tax_address) THEN
    SELECT * INTO c FROM public.tax_profile_changes x WHERE x.tenant_id = NEW.id ORDER BY x.changed_at DESC, x.id DESC LIMIT 1;
    IF c.id IS NULL OR (c.npwp, c.is_pkp, c.pkp_effective_from, c.tax_address) IS DISTINCT FROM (NEW.npwp, NEW.is_pkp, NEW.pkp_effective_from, NEW.tax_address) THEN
      RAISE EXCEPTION 'tenant tax fields change only through tax_profile_set' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.tax_profile_set(p_key text, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  t public.tenants;
  v_pkp boolean;
  v_from date;
  v_npwp text;
  v_address text;
  v_latest date;
  v_today date;
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner sets the tax profile' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('configuration') AND NOT public.tenant_capability('cashier') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tax profile cannot change now' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'npwp' - 'is_pkp' - 'pkp_effective_from' - 'reason' - 'tax_address' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'is_pkp') IS DISTINCT FROM 'boolean'
     OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500
     OR p ? 'npwp' AND p ->> 'npwp' IS NOT NULL AND (p ->> 'npwp') !~ '^[0-9]{15,16}$'
     OR length(btrim(coalesce(p ->> 'tax_address', ''))) NOT BETWEEN 10 AND 300 AND btrim(coalesce(p ->> 'tax_address', '')) <> '' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tax profile' USING ERRCODE = '22023';
  END IF;
  v_pkp := (p ->> 'is_pkp')::boolean;
  IF v_pkp THEN
    IF coalesce(p ->> 'pkp_effective_from', '') !~ '^\d{4}-\d{2}-\d{2}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: pkp_effective_from' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_from := (p ->> 'pkp_effective_from')::date;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: pkp_effective_from' USING ERRCODE = '22023';
    END;
  ELSIF p ? 'pkp_effective_from' AND p ->> 'pkp_effective_from' IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: pkp_effective_from' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO t FROM public.tenants x WHERE x.id = a.tenant_id FOR UPDATE;
  v_npwp := CASE WHEN p ? 'npwp' THEN nullif(p ->> 'npwp', '') ELSE t.npwp END;
  -- 0352 (T6): the address of the PT as registered as PKP, usually the head office; one line, because it is printed on a receipt
  v_address := CASE WHEN p ? 'tax_address' THEN nullif(btrim(regexp_replace(coalesce(p ->> 'tax_address', ''), '\s+', ' ', 'g')), '') ELSE t.tax_address END;
  IF v_pkp AND v_npwp IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: npwp_required' USING ERRCODE = '22023';
  END IF;
  IF (v_pkp, v_from) IS DISTINCT FROM (t.is_pkp, t.pkp_effective_from) THEN
    v_latest := public.tax_latest_issued_date(a.tenant_id);
    v_today := public.tax_local_date(a.tenant_id, clock_timestamp(), NULL);
    IF t.is_pkp AND v_latest IS NOT NULL AND v_latest >= t.pkp_effective_from THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pkp_era_has_invoices' USING ERRCODE = '55000';
    END IF;
    IF v_pkp AND (v_latest IS NOT NULL AND v_from <= v_latest OR v_from > v_today + 366) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pkp_effective_from' USING ERRCODE = '55000';
    END IF;
    IF v_pkp THEN
      PERFORM public.feature_gate_lock('vat_on_invoices');
      IF NOT public.feature_gate_open('vat_on_invoices') THEN
        RAISE EXCEPTION 'ERR_GATE_CLOSED: vat_on_invoices' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  BEGIN
    INSERT INTO public.tax_profile_changes (tenant_id, npwp, is_pkp, pkp_effective_from, tax_address, reason, command_key, changed_by, changed_as)
    VALUES (a.tenant_id, v_npwp, v_pkp, v_from, v_address, btrim(p ->> 'reason'), p_key, a.staff_id, a.role)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a tax profile change with this key exists' USING ERRCODE = '23505';
  END;
  UPDATE public.tenants SET npwp = v_npwp, is_pkp = v_pkp, pkp_effective_from = v_from, tax_address = v_address WHERE id = a.tenant_id;
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (NULL, 'TaxProfileChanged', 'tenant', a.tenant_id, jsonb_build_object('tenant_id', a.tenant_id, 'change_id', v_id));
  PERFORM public.audit_append('settings_change', 'tax_profile', v_id, 'success', 'tax_profile_changed');
  RETURN v_id;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.tax_profile_get()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  t public.tenants;
  v_today date;
  v_turnover bigint;
  v_year bigint;
  y public.tax_turnover_openings;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','finance','admin_pusat','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the tax profile' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO t FROM public.tenants x WHERE x.id = a.tenant_id;
  v_today := public.tax_local_date(a.tenant_id, clock_timestamp(), NULL);
  v_year := public.tax_turnover_year(a.tenant_id, v_today);
  SELECT * INTO y FROM public.tax_turnover_openings x WHERE x.tenant_id = a.tenant_id AND x.book_year = extract(year FROM v_today) ORDER BY x.seq DESC LIMIT 1;
  -- 0270 (rulebook 95): the figure finance added lies in this book year, so inside the last 12 months; without it the early warning stayed silent
  v_turnover := public.tax_turnover_12m(a.tenant_id, v_today) + coalesce(y.amount, 0);
  RETURN jsonb_build_object(
    'npwp', t.npwp, 'tax_address', t.tax_address, 'is_pkp', t.is_pkp, 'pkp_effective_from', t.pkp_effective_from,
    'pkp_now', public.tax_pkp_at(a.tenant_id, clock_timestamp(), NULL),
    'vat_gate_open', public.feature_gate_open('vat_on_invoices'),
    'can_change', a.role = 'owner',
    'turnover_12m', v_turnover, 'as_of', v_today,
    'warning', CASE WHEN t.is_pkp THEN 'none' WHEN v_turnover >= 4800000000 THEN 'over' WHEN v_turnover >= 4000000000 THEN 'near' ELSE 'none' END,
    -- 0261 (rulebook 95): the duty follows the book year; the 12-month figure warns earlier. Sales outside this software are only what finance added.
    'book_year', extract(year FROM v_today)::integer, 'turnover_year', v_year + coalesce(y.amount, 0),
    'turnover_opening', CASE WHEN y.id IS NOT NULL THEN jsonb_build_object('amount', y.amount, 'source', y.source_note, 'at', y.recorded_at,
                          'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = y.tenant_id AND s.id = y.recorded_by)) END,
    -- 0352 (T5): last year, for the card about the income tax of the PT
    'turnover_last_year', public.tax_turnover_year(a.tenant_id, make_date(extract(year FROM v_today)::integer - 1, 12, 31))
                          + coalesce((SELECT x.amount FROM public.tax_turnover_openings x WHERE x.tenant_id = a.tenant_id AND x.book_year = extract(year FROM v_today) - 1 ORDER BY x.seq DESC LIMIT 1), 0),
    'data_since', (SELECT min(public.tax_local_date(i.tenant_id, i.issued_at, i.branch_id)) FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.issued_at IS NOT NULL),
    'year_over', NOT t.is_pkp AND v_year + coalesce(y.amount, 0) > 4800000000, 'can_add_turnover', a.role = 'finance',
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'npwp', c.npwp, 'is_pkp', c.is_pkp, 'pkp_effective_from', c.pkp_effective_from,
                                   'reason', c.reason, 'changed_at', c.changed_at, 'changed_by', s.display_name) ORDER BY c.changed_at DESC, c.id DESC)
                           FROM (SELECT * FROM public.tax_profile_changes x WHERE x.tenant_id = a.tenant_id ORDER BY x.changed_at DESC, x.id DESC LIMIT 50) c
                           JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.changed_by), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE FUNCTION public.receipt_drop_field(p_body text, p_field text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  -- the line that holds only this field goes, words included; next to another field only the field goes
  SELECT string_agg(replace(x.line, '{{' || p_field || '}}', ''), E'\n' ORDER BY x.n)
    FROM regexp_split_to_table(p_body, E'\n') WITH ORDINALITY x(line, n)
   WHERE position('{{' || p_field || '}}' IN x.line) = 0 OR position('{{' IN replace(x.line, '{{' || p_field || '}}', '')) > 0
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.kasir_receipt_body(i invoices, p_number text, p_at timestamp with time zone, p_tenders jsonb, OUT body text, OUT paper text, OUT template_version_id uuid)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  v_now bigint;
  v_before bigint;
  v_left bigint;
  v_part boolean;
  v_pkp boolean := coalesce(i.is_pkp_at_issue, false);
  v_address text := (SELECT t.tax_address FROM public.tenants t WHERE t.id = i.tenant_id);
  v_npwp text := (SELECT t.npwp FROM public.tenants t WHERE t.id = i.tenant_id);
  fmt CONSTANT text := 'FM999G999G999G999';
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = i.tenant_id AND x.id = i.branch_id;
  -- 0352 (T6, PER-11/PJ/2025 Pasal 52): the receipt of a PKP is also its tax invoice for a consumer; a package is an advance payment, an exempt line says so
  SELECT string_agg(CASE WHEN v_pkp AND ci.kind = 'package' THEN 'Pembayaran di muka untuk ' ELSE '' END || cv.name || ' × ' || l.quantity || '  Rp' || to_char(l.line_total, fmt)
                    || CASE WHEN v_pkp AND l.tax_category = 'exempt_medical' THEN E'\nPPN dibebaskan (PP 49/2022)' ELSE '' END, E'\n' ORDER BY l.created_at, l.id)
    INTO v_lines FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
    JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
   WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  SELECT coalesce(sum(l.unit_price * l.quantity), 0), coalesce(sum(l.discount), 0), coalesce(sum(l.line_total), 0), coalesce(sum(l.vat_amount), 0)
    INTO v_subtotal, v_discount, v_total, v_vat FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  SELECT string_agg(CASE t ->> 'method' WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN public.tender_words('edc', t -> 'details') WHEN 'paylater' THEN public.tender_words('paylater', t -> 'details') WHEN 'transfer' THEN 'Transfer' WHEN 'qris' THEN 'QRIS' WHEN 'qris_manual' THEN 'QRIS (Ref ' || (t #>> '{details,reference}') || ')' WHEN 'va' THEN 'Virtual Account' WHEN 'payment_link' THEN 'Link Bayar' WHEN 'balance' THEN 'Saldo' ELSE t ->> 'method' END
                    || ' Rp' || to_char((t ->> 'amount')::bigint, fmt), ', ')
    INTO v_methods FROM jsonb_array_elements(p_tenders) t;
  SELECT coalesce(sum((t ->> 'amount')::bigint), 0) INTO v_now FROM jsonb_array_elements(p_tenders) t;
  rp := 'Rp' || to_char(v_now, fmt);
  SELECT coalesce(sum(public.kasir_line_paid(l.tenant_id, l.id)), 0) INTO v_before FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  v_left := greatest(0, public.kasir_outstanding(i.tenant_id, i.id) - v_now);
  v_part := v_before > 0 OR v_left > 0;
  SELECT pt.* INTO v_patient FROM public.patients pt WHERE pt.tenant_id = i.tenant_id AND pt.id = public.patient_canonical(i.tenant_id, i.patient_id);
  v_cashier := coalesce((SELECT s.display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = public.app_staff_id()), 'Pembayaran online');
  v_vals := jsonb_build_object(
    'klinik.nama', (SELECT t.legal_name FROM public.tenants t WHERE t.id = i.tenant_id),
    'klinik.npwp', v_npwp, 'klinik.alamat_pajak', v_address,
    'cabang.nama', b.name, 'cabang.alamat', b.address,
    'tanggal', to_char((p_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI'),
    'struk.nomor', p_number, 'struk.baris', replace(v_lines, ',', '.'), 'struk.total', replace(rp, ',', '.'), 'struk.metode_bayar', replace(v_methods, ',', '.'),
    'struk.subtotal', replace('Rp' || to_char(v_subtotal, fmt), ',', '.'),
    'struk.diskon', replace('Rp' || to_char(v_discount, fmt), ',', '.'),
    'struk.total_tagihan', replace('Rp' || to_char(v_total, fmt), ',', '.'),
    'struk.ppn', CASE WHEN v_vat > 0 THEN replace('Harga termasuk PPN Rp' || to_char(v_vat, fmt), ',', '.') END,
    'struk.dibayar_sebelumnya', replace('Rp' || to_char(v_before, fmt), ',', '.'),
    'struk.sisa_tagihan', replace('Rp' || to_char(v_left, fmt), ',', '.'),
    'kasir.nama', v_cashier,
    'pasien.nama', v_patient.full_name,
    'pasien.no_rm', v_patient.mrn,
    'vendor.nama', coalesce(vi ->> 'legal_name', '') || CASE WHEN vi -> 'placeholders' ? 'legal_name' THEN ' (contoh, belum diisi)' ELSE '' END);
  SELECT v.* INTO tv FROM public.document_template_versions v JOIN public.document_templates t ON t.tenant_id = v.tenant_id AND t.id = v.template_id
   WHERE v.tenant_id = i.tenant_id AND v.kind = 'receipt' AND v.state = 'active' AND t.state = 'active'
   ORDER BY v.created_at DESC, v.id DESC LIMIT 1;
  IF tv.id IS NOT NULL THEN
    body := tv.body || CASE WHEN v_part AND position('{{struk.dibayar_sebelumnya}}' IN tv.body) = 0 AND position('{{struk.sisa_tagihan}}' IN tv.body) = 0
                                                 THEN E'\n\nSudah dibayar sebelumnya {{struk.dibayar_sebelumnya}}\nSisa tagihan {{struk.sisa_tagihan}}' ELSE '' END;
    paper := tv.paper;
    template_version_id := tv.id;
    UPDATE public.document_template_versions SET used_at = clock_timestamp() WHERE tenant_id = tv.tenant_id AND id = tv.id AND used_at IS NULL;
  ELSE
    body := E'{{klinik.nama}}\n{{cabang.nama}} · {{cabang.alamat}}\nNPWP {{klinik.npwp}}\n\nStruk {{struk.nomor}}\n{{tanggal}}\n'
              || CASE WHEN v_patient.id IS NOT NULL THEN E'Pasien {{pasien.nama}} · {{pasien.no_rm}}\n' ELSE '' END
              || E'Kasir {{kasir.nama}}\n\n{{struk.baris}}\n\nSubtotal {{struk.subtotal}}\n'
              || CASE WHEN v_discount > 0 THEN E'Diskon {{struk.diskon}}\n' ELSE '' END
              || E'Total tagihan {{struk.total_tagihan}}\n{{struk.ppn}}\n\n'
              || CASE WHEN v_part THEN E'Sudah dibayar sebelumnya {{struk.dibayar_sebelumnya}}\n' ELSE '' END
              || CASE WHEN v_part THEN 'Dibayar sekarang' ELSE 'Total dibayar' END || E' {{struk.total}}\n{{struk.metode_bayar}}'
              || CASE WHEN v_part THEN E'\nSisa tagihan {{struk.sisa_tagihan}}' ELSE '' END;
    paper := '80mm';
  END IF;
  IF NOT v_pkp OR v_address IS NULL THEN
    body := public.receipt_drop_field(body, 'klinik.alamat_pajak');
  ELSIF position('{{klinik.alamat_pajak}}' IN body) = 0 THEN -- a text written before 0352: the address goes under the line with the NPWP
    body := regexp_replace(body, '(^|\n)([^\n]*\{\{klinik\.npwp\}\}[^\n]*)', E'\\1\\2\nAlamat PT {{klinik.alamat_pajak}}');
  END IF;
  IF v_vat = 0 THEN
    body := public.receipt_drop_field(body, 'struk.ppn');
  ELSIF position('{{struk.ppn}}' IN body) = 0 THEN
    body := body || E'\n\n{{struk.ppn}}';
  END IF;
  body := public.template_fill(body, v_vals);
END
$function$;--> statement-breakpoint
CREATE FUNCTION public.receipt_tax_head(p_tenant uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT coalesce(E'\nNPWP ' || t.npwp, '') || coalesce(E'\nAlamat PT ' || t.tax_address, '') FROM public.tenants t WHERE t.id = p_tenant
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.deposit_receive(p_key text, p_appointment uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  tb public.appointment_deposit_terms;
  v_cutoff smallint;
  v_forfeits boolean;
  v_terms text;
  v_con text;
BEGIN
  -- Roles: kasir_actor admits owner, manager, FO/cashier and finance only (mutation run 1: a second check here was redundant).
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'cash_tendered' - 'details' <> '{}'::jsonb
     OR coalesce(p ->> 'method', '') NOT IN ('cash','edc','transfer','qris_manual','balance')
     OR (p ->> 'method' = 'cash') <> (p ? 'cash_tendered')
     OR p ? 'cash_tendered' AND (jsonb_typeof(p -> 'cash_tendered') IS DISTINCT FROM 'number' OR (p ->> 'cash_tendered') !~ '^[1-9]\d{0,12}$')
     OR p ? 'details' AND (p ->> 'method' NOT IN ('edc','transfer','qris_manual') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' - 'instalment_months' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: deposit' USING ERRCODE = '22023';
  END IF;
  IF public.tender_refusal(p ->> 'method', p -> 'details') IS NOT NULL THEN -- q-market-3
    RAISE EXCEPTION 'ERR_INVALID_INPUT: %', public.tender_refusal(p ->> 'method', p -> 'details') USING ERRCODE = '22023';
  END IF;
  -- DEPOSIT-21: a manual QRIS carries its reference and nothing else, as in payment_receive (0161).
  IF p ->> 'method' = 'qris_manual' AND (jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object' OR (p -> 'details') - 'reference' <> '{}'::jsonb
                                         OR coalesce(p #>> '{details,reference}', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference' USING ERRCODE = '22023';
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
  IF NOT public.deposit_covered(a.tenant_id, v.booking_dp_amount) THEN -- DEPOSIT-15: more than the lawyer's answer covers
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: deposit_over_limit' USING ERRCODE = '55000';
  END IF;
  IF NOT public.appointment_deposit_asked(ap, v) THEN -- DEPOSIT-10
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: deposit_not_asked' USING ERRCODE = '55000';
  END IF;
  -- DEPOSIT-18: the terms at the booking and the terms now; the milder binds and is printed.
  SELECT * INTO tb FROM public.appointment_deposit_terms t WHERE t.tenant_id = a.tenant_id AND t.appointment_id = ap.id AND t.stage = 'booking';
  v_cutoff := least(s.cutoff_hours, coalesce(tb.cutoff_hours, s.cutoff_hours));
  v_forfeits := v_cutoff > 0 AND public.deposit_may_forfeit(a.tenant_id) AND coalesce(tb.forfeits, true);
  IF NOT public.kasir_method_enabled(p ->> 'method', v_at) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  END IF;
  v_amount := v.booking_dp_amount;
  IF p ->> 'method' = 'qris_manual' AND EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = a.tenant_id AND y.method = 'qris_manual'
                                                    AND upper(y.details ->> 'reference') = upper(p #>> '{details,reference}')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference_used' USING ERRCODE = '22023';
  END IF;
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
  v_terms := public.deposit_terms_text(replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.'), v_cutoff, v_forfeits, public.deposit_contact(b));
  v_body := (SELECT t.legal_name FROM public.tenants t WHERE t.id = a.tenant_id) || E'\n' || b.name || coalesce(' · ' || b.address, '') || E'\n\nStruk ' || v_number
            || E'\n' || to_char((v_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI')
            || E'\n' || public.kasir_kw_header(a.tenant_id, v_patient, a.staff_id)
            || CASE WHEN v_pkp THEN public.receipt_tax_head(a.tenant_id) || E'\n\nPembayaran di muka untuk ' ELSE E'\n\nDP booking ' END || v.name || '  Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\nJadwal ' || to_char((ap.starts_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI')
            || E'\n\nSubtotal Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || CASE WHEN v_split.vat > 0 THEN E'\nHarga termasuk PPN Rp' || replace(to_char(v_split.vat, 'FM999G999G999G999'), ',', '.') WHEN v_pkp AND v.tax_category = 'exempt_medical' THEN E'\nPPN dibebaskan (PP 49/2022)' ELSE '' END
            || E'\n\nTotal dibayar Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n' || CASE p ->> 'method' WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN public.tender_words('edc', p -> 'details') WHEN 'balance' THEN 'Saldo pasien' WHEN 'qris_manual' THEN 'QRIS ' || (p #>> '{details,reference}') ELSE 'Transfer' END || ' Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n\n' || v_terms;
  BEGIN
    INSERT INTO public.receipts (tenant_id, branch_id, invoice_id, number, total, body, paper, is_simulated, command_key, issued_by, issued_as, issued_at)
    VALUES (a.tenant_id, b.id, NULL, v_number, v_amount, v_body, '80mm', false, p_key, a.staff_id, a.role, v_at)
    RETURNING id INTO v_receipt;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a receipt with this key exists' USING ERRCODE = '23505';
  END;
  INSERT INTO public.booking_deposits (tenant_id, branch_id, appointment_id, patient_id, catalog_version_id, receipt_id, method, amount, tax_category,
                                       is_pkp_at_receipt, vat_base, vat_amount, vat_recognised_amount, cutoff_hours, forfeits, command_key, received_by, received_as, received_at)
  VALUES (a.tenant_id, b.id, ap.id, v_patient, v.id, v_receipt, p ->> 'method', v_amount, v.tax_category, v_pkp, v_split.base, v_split.vat, v_split.vat,
          v_cutoff, v_forfeits, p_key, a.staff_id, a.role, v_at)
  RETURNING id INTO v_id;
  INSERT INTO public.appointment_deposit_terms (tenant_id, branch_id, appointment_id, stage, required, amount, cutoff_hours, forfeits, terms_version, body, recorded_at)
  VALUES (a.tenant_id, b.id, ap.id, 'receipt', true, v_amount, v_cutoff, v_forfeits, public.deposit_terms_version(), v_terms, v_at);
  BEGIN
  INSERT INTO public.payments (tenant_id, branch_id, receipt_id, seq, invoice_id, patient_id, method, amount, cash_tendered, change_given, details,
                               environment, is_simulated, received_by, received_as, received_at)
  VALUES (a.tenant_id, b.id, v_receipt, 1, NULL, v_patient, p ->> 'method', v_amount, (p ->> 'cash_tendered')::bigint,
          CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount END, p -> 'details', 'production', false, a.staff_id, a.role, v_at)
  RETURNING id INTO v_pay;
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_con = CONSTRAINT_NAME;
    IF v_con = 'payments_qris_manual_reference_key' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference_used' USING ERRCODE = '22023';
    END IF;
    RAISE;
  END;
  IF p ->> 'method' = 'balance' THEN -- P02: from the patient's balance, never below zero
    PERFORM public.balance_post(a.tenant_id, v_patient, b.id, 'use', -v_amount, jsonb_build_object('payment_id', v_pay), 'use:' || v_pay::text, a.staff_id, a.role);
  END IF;
  INSERT INTO public.payment_allocations (tenant_id, branch_id, payment_id, booking_deposit_id, amount, vat_portion, method, environment, is_simulated)
  VALUES (a.tenant_id, b.id, v_pay, v_id, v_amount, v_split.vat, p ->> 'method', 'production', false);
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (a.tenant_id, b.id, 'PaymentReceived', 'payment', v_pay, a.staff_id, a.role, jsonb_build_object('payment_id', v_pay, 'deposit_id', v_id)),
         (a.tenant_id, b.id, 'BookingDepositReceived', 'booking_deposit', v_id, a.staff_id, a.role, jsonb_build_object('deposit_id', v_id, 'appointment_id', ap.id, 'payment_id', v_pay));
  PERFORM public.audit_append('money_correction', 'booking_deposit', v_id, 'success', 'booking_deposit_received');
  RETURN jsonb_build_object('deposit_id', v_id, 'receipt_id', v_receipt, 'number', v_number, 'amount', v_amount,
                            'change', CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount ELSE 0 END, 'replayed', false);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_top_up(p_key text, p_patient uuid, p_branch uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
                           OR (p -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' - 'instalment_months' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: top_up' USING ERRCODE = '22023';
  END IF;
  IF public.tender_refusal(p ->> 'method', p -> 'details') IS NOT NULL THEN -- q-market-3
    RAISE EXCEPTION 'ERR_INVALID_INPUT: %', public.tender_refusal(p ->> 'method', p -> 'details') USING ERRCODE = '22023';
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
            || E'\n\nTotal dibayar Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n' || CASE p ->> 'method' WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN public.tender_words('edc', p -> 'details') ELSE 'Transfer' END || ' Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.');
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
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.template_placeholders(p_kind text, OUT required text[], OUT allowed text[])
 RETURNS record
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT r, r || o FROM (SELECT
    CASE p_kind
      WHEN 'letter' THEN ARRAY['klinik.nama','tanggal','pasien.nama','pasien.no_rm','dokter.nama','dokter.sip']
      WHEN 'receipt' THEN ARRAY['klinik.nama','cabang.alamat','klinik.npwp','struk.nomor','tanggal','struk.baris','struk.total']
      WHEN 'consent' THEN ARRAY['klinik.nama','pasien.nama','pasien.no_rm','tindakan.daftar','tindakan.risiko','tanggal','tanda_tangan']
      WHEN 'legal' THEN ARRAY['klinik.nama','vendor.nama','tanggal'] END AS r,
    CASE p_kind
      WHEN 'letter' THEN ARRAY['cabang.nama','cabang.alamat','pasien.tanggal_lahir','pasien.jenis_kelamin','kunjungan.tanggal',
                               'pemeriksaan.keluhan','pemeriksaan.objektif','pemeriksaan.asesmen','pemeriksaan.rencana','pemeriksaan.icd10']
      WHEN 'receipt' THEN ARRAY['cabang.nama','pasien.nama','pasien.no_rm','kasir.nama','struk.subtotal','struk.diskon','struk.total_tagihan','struk.ppn',
                                'struk.metode_bayar','struk.dibayar_sebelumnya','struk.sisa_tagihan','klinik.alamat_pajak','vendor.nama']
      WHEN 'consent' THEN ARRAY['cabang.nama','dokter.nama','dokter.sip']
      WHEN 'legal' THEN ARRAY['klinik.npwp','cabang.alamat','vendor.nib','vendor.pse','vendor.npwp','vendor.situs','vendor.url_privasi',
                              'vendor.email_dukungan','vendor.telepon_dukungan'] END AS o) x
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.template_get(p_template uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.template_reader();
  t public.document_templates;
  ph record;
  vi jsonb := public.vendor_identity();
  sample jsonb;
  f text;
  k text;
BEGIN
  SELECT * INTO t FROM public.document_templates x WHERE x.tenant_id = a.tenant_id AND x.id = p_template;
  IF NOT FOUND OR NOT public.template_readable(t.tenant_id, t.kind) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: template not found' USING ERRCODE = 'P0002';
  END IF;
  ph := public.template_placeholders(t.kind);
  sample := jsonb_build_object(
    'klinik.nama', (SELECT x.legal_name FROM public.tenants x WHERE x.id = t.tenant_id),
    'klinik.npwp', (SELECT x.npwp FROM public.tenants x WHERE x.id = t.tenant_id),
    'klinik.alamat_pajak', coalesce((SELECT x.tax_address FROM public.tenants x WHERE x.id = t.tenant_id), 'Jl. Kantor Pusat No. 1'),
    'tanggal', to_char((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date, 'DD-MM-YYYY'),
    'cabang.nama', 'Cabang Contoh', 'cabang.alamat', 'Jl. Contoh No. 1',
    'pasien.nama', 'Pasien Contoh', 'pasien.no_rm', 'RM-CONTOH', 'pasien.tanggal_lahir', '01-01-1990', 'pasien.jenis_kelamin', 'Perempuan',
    'kunjungan.tanggal', to_char((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date, 'DD-MM-YYYY'),
    'dokter.nama', 'dr. Contoh', 'dokter.sip', 'SIP-CONTOH',
    'pemeriksaan.keluhan', 'Keluhan contoh', 'pemeriksaan.objektif', 'Temuan contoh', 'pemeriksaan.asesmen', 'Asesmen contoh',
    'pemeriksaan.rencana', 'Rencana contoh', 'pemeriksaan.icd10', 'L70.0',
    'struk.nomor', 'INV-CONTOH', 'struk.baris', 'Layanan contoh × 1  Rp100.000', 'struk.total', 'Rp100.000', 'struk.metode_bayar', 'Tunai',
    'struk.subtotal', 'Rp100.000', 'struk.diskon', 'Rp0', 'struk.total_tagihan', 'Rp100.000', 'struk.ppn', 'Harga termasuk PPN Rp9.910', 'struk.dibayar_sebelumnya', 'Rp0', 'struk.sisa_tagihan', 'Rp0', 'kasir.nama', 'Kasir Contoh',
    'tindakan.daftar', 'Tindakan contoh', 'tindakan.risiko', 'Risiko contoh', 'tanda_tangan', '(tanda tangan)');
  -- vendor_identity() keys (0017) under the template's names.
  FOR f, k IN SELECT * FROM (VALUES ('nama','legal_name'), ('nib','nib'), ('pse','pse_number'), ('npwp','npwp'), ('situs','website'),
                                     ('url_privasi','privacy_url'), ('email_dukungan','support_email'), ('telepon_dukungan','support_phone')) m(a, b) LOOP
    sample := sample || jsonb_build_object('vendor.' || f, coalesce(vi ->> k, '')
      || CASE WHEN vi -> 'placeholders' ? k THEN ' (contoh, belum diisi)' ELSE '' END);
  END LOOP;
  RETURN jsonb_build_object('id', t.id, 'kind', t.kind, 'letter_type', t.letter_type, 'name', t.name, 'state', t.state,
    'writable', a.role IN ('owner','admin_pusat') OR a.role = 'facility_head' AND t.kind IN ('consent','letter'),
    'required', to_jsonb(ph.required), 'allowed', to_jsonb(ph.allowed),
    'versions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'state', v.state, 'paper', v.paper, 'body', v.body,
                 'used', v.used_at IS NOT NULL, 'created_at', v.created_at,
                 'created_by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = v.tenant_id AND s.id = v.created_by),
                 'preview', public.template_fill(v.body, sample)) ORDER BY v.version DESC)
               FROM public.document_template_versions v WHERE v.tenant_id = t.tenant_id AND v.template_id = t.id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE FUNCTION public.tax_free_list(p_period text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']);
  v_from date;
  v_to date;
BEGIN
  -- T14 (PMK 11/2025 Pasal 2 a and b, PER-11/PJ/2025 Pasal 54): what the clinic gave away in a month as a PKP. Information only: nothing is posted here.
  IF p_period IS NULL OR p_period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  v_from := (p_period || '-01')::date;
  v_to := (v_from + interval '1 month')::date - 1;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'at', x.at, 'branch', b.name, 'item', x.item, 'kind', x.kind, 'quantity', x.quantity, 'reason', x.reason, 'note', x.note,
                            'price', x.price, 'cost', c.cost, 'uncosted', c.uncosted, 'invoice_id', x.invoice_id, 'invoice', x.number) ORDER BY x.at, x.id)
    FROM (
      SELECT l.id, l.tenant_id, l.branch_id, i.issued_at AS at, cv.name AS item, ci.kind, l.quantity, coalesce(r.reason, CASE l.discount_kind WHEN 'promo' THEN 'promo' ELSE 'lain' END) AS reason,
             r.note, l.discount AS price, i.id AS invoice_id, i.number, i.visit_id, l.plan_item_id, l.dispensing_id
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued' AND i.is_pkp_at_issue
        JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
        LEFT JOIN public.line_discount_reasons r ON r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id
       WHERE l.tenant_id = a.tenant_id AND l.discount > 0 AND l.line_total = 0 AND i.issued_at >= v_from - 1 AND i.issued_at < v_to + 2
      UNION ALL
      SELECT f.id, f.tenant_id, f.branch_id, e.started_at, cv.name, ci.kind, 1, 'perawatan', NULL, f.value, NULL, NULL, f.visit_id, f.plan_item_id, NULL
        FROM public.visit_free_items f JOIN public.treatment_executions e ON e.tenant_id = f.tenant_id AND e.visit_id = f.visit_id AND e.plan_item_id = f.plan_item_id
        JOIN public.plan_items t ON t.tenant_id = f.tenant_id AND t.id = f.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
       WHERE f.tenant_id = a.tenant_id AND f.withdrawn_at IS NULL AND e.started_at >= v_from - 1 AND e.started_at < v_to + 2 AND public.tax_pkp_at(f.tenant_id, e.started_at, f.branch_id)) x
    JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id
    -- known cost: the goods handed over, or the materials used at the treatment; wages are not in it. Null when no stock movement carries a value yet.
    LEFT JOIN LATERAL (
      SELECT -sum(v.value) AS cost, bool_or(v.uncosted_qty <> 0) AS uncosted
        FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
       WHERE m.tenant_id = x.tenant_id AND (m.source_kind = 'dispensing' AND m.source_id = x.dispensing_id
          OR m.source_kind = 'material_consumption' AND x.dispensing_id IS NULL AND m.source_id IN (
               SELECT y.id FROM public.material_consumptions y JOIN public.material_requests q ON q.tenant_id = y.tenant_id AND q.id = y.request_id
                WHERE q.tenant_id = x.tenant_id AND q.visit_id = x.visit_id AND q.plan_item_id = x.plan_item_id))) c ON true
   WHERE (x.at AT TIME ZONE b.timezone)::date BETWEEN v_from AND v_to), '[]'::jsonb);
END
$function$;--> statement-breakpoint
CREATE FUNCTION public.bad_debt_list(p_year integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']);
BEGIN
  -- Question 53 (PMK 207/PMK.010/2015 Pasal 3 to 5): the debts written off in a book year, with what the yearly tax return asks. The identity number of a
  -- patient is never opened for this; no treatment is named. The auditor reads without a patient's name and address, as on a bill.
  IF p_year IS NULL OR p_year NOT BETWEEN 2000 AND 2100 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: year' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'on', x.day, 'branch', x.branch, 'name', x.name, 'address', x.address, 'npwp', x.npwp, 'code', x.code,
                            'limit', x.amount, 'unpaid', x.unpaid, 'since', x.since) ORDER BY x.day, x.id)
    FROM (
      SELECT w.id, 'patient' AS kind, (w.created_at AT TIME ZONE b.timezone)::date AS day, b.name AS branch, CASE WHEN a.role <> 'auditor' THEN p.full_name END AS name,
             CASE WHEN a.role <> 'auditor' THEN nullif(btrim(p.address), '') END AS address, NULL::text AS npwp, p.mrn AS code, r.amount, w.amount AS unpaid,
             (r.created_at AT TIME ZONE b.timezone)::date AS since
        FROM public.write_offs w JOIN public.receivables r ON r.tenant_id = w.tenant_id AND r.id = w.receivable_id JOIN public.branches b ON b.tenant_id = w.tenant_id AND b.id = w.branch_id
        JOIN public.patients p ON p.tenant_id = r.tenant_id AND p.id = public.patient_canonical(r.tenant_id, r.patient_id)
       WHERE w.tenant_id = a.tenant_id
      UNION ALL
      SELECT e.id, 'supplier', (e.closed_at AT TIME ZONE b.timezone)::date, b.name, s.name, nullif(btrim(s.address), ''), nullif(btrim(s.npwp), ''), NULL, e.amount, e.amount, (e.created_at AT TIME ZONE b.timezone)::date
        FROM public.supplier_credit_expectations e JOIN public.suppliers s ON s.tenant_id = e.tenant_id AND s.id = e.supplier_id JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
       WHERE e.tenant_id = a.tenant_id AND e.state = 'written_off') x
   WHERE extract(year FROM x.day) = p_year), '[]'::jsonb);
END
$function$;--> statement-breakpoint
CREATE FUNCTION public.balance_age()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']);
  v_now timestamptz := clock_timestamp();
  v_out jsonb;
BEGIN
  -- T10: money on patient balances never lapses; this only says how long it has been there. The oldest money counts as used first.
  WITH e AS (
    SELECT x.account_id, x.amount, x.created_at, sum(x.amount) FILTER (WHERE x.amount > 0) OVER (PARTITION BY x.account_id ORDER BY x.seq) AS upto,
           coalesce(-sum(x.amount) FILTER (WHERE x.amount < 0) OVER (PARTITION BY x.account_id), 0) AS used
      FROM public.balance_entries x WHERE x.tenant_id = a.tenant_id),
  lots AS (
    SELECT e.account_id, least(e.amount, e.upto - e.used)::bigint AS left_over, e.created_at,
           CASE WHEN e.created_at > v_now - interval '1 year' THEN 'y0' WHEN e.created_at > v_now - interval '2 years' THEN 'y1' ELSE 'y2' END AS age
      FROM e WHERE e.amount > 0 AND e.upto > e.used)
  SELECT jsonb_build_object('total', coalesce((SELECT sum(l.left_over) FROM lots l), 0),
    'ages', (SELECT jsonb_agg(jsonb_build_object('age', g.age, 'amount', coalesce(z.amount, 0), 'patients', coalesce(z.n, 0)) ORDER BY g.age)
               FROM (VALUES ('y0'), ('y1'), ('y2')) g(age) LEFT JOIN (SELECT l.age, sum(l.left_over) AS amount, count(DISTINCT l.account_id) AS n FROM lots l GROUP BY l.age) z ON z.age = g.age),
    'old_patients', CASE WHEN a.role = 'owner' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('patient_id', y.id, 'name', y.full_name, 'mrn', y.mrn, 'amount', y.amount, 'since', y.since) ORDER BY y.since, y.id)
               FROM (SELECT p.id, p.full_name, p.mrn, sum(l.left_over) AS amount, min(l.created_at) AS since FROM lots l
                       JOIN public.balance_accounts c ON c.tenant_id = a.tenant_id AND c.id = l.account_id
                       JOIN public.patients p ON p.tenant_id = c.tenant_id AND p.id = public.patient_canonical(c.tenant_id, c.patient_id)
                      WHERE l.age <> 'y0' GROUP BY p.id, p.full_name, p.mrn ORDER BY min(l.created_at), p.id LIMIT 50) y), '[]'::jsonb) END)
    INTO v_out;
  RETURN v_out;
END
$function$;--> statement-breakpoint
CREATE TABLE public.staff_deduction_agreements (
	id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	staff_id uuid NOT NULL,
	state text NOT NULL,
	agreed_on date NOT NULL,
	recorded_by uuid NOT NULL,
	recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	command_key text NOT NULL,
	CONSTRAINT staff_deduction_agreements_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT staff_deduction_agreements_command_key UNIQUE (tenant_id, command_key),
	CONSTRAINT staff_deduction_agreements_check CHECK (state IN ('agreed','withdrawn') AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$'),
	CONSTRAINT staff_deduction_agreements_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT staff_deduction_agreements_staff_fk FOREIGN KEY (tenant_id, staff_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT staff_deduction_agreements_recorded_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX staff_deduction_agreements_staff_idx ON public.staff_deduction_agreements USING btree (tenant_id, staff_id);--> statement-breakpoint
ALTER TABLE public.staff_deduction_agreements ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY staff_deduction_agreements_read ON public.staff_deduction_agreements FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.stock_member_now(tenant_id)
  AND (public.app_role_in(ARRAY['owner','admin_pusat','finance','auditor']) OR staff_id = public.app_staff_id()));--> statement-breakpoint
GRANT SELECT ON public.staff_deduction_agreements TO clinic_app;--> statement-breakpoint
CREATE POLICY staff_deduction_agreements_operator_read ON public.staff_deduction_agreements FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.staff_deduction_agreements', tenant_id, id));--> statement-breakpoint
GRANT SELECT (id, tenant_id, staff_id, recorded_by, recorded_at) ON public.staff_deduction_agreements TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER staff_deduction_agreements_insert_only BEFORE UPDATE OR DELETE ON public.staff_deduction_agreements FOR EACH ROW EXECUTE FUNCTION public.commission_insert_only();--> statement-breakpoint
ALTER TABLE public.staff_deduction_agreements ENABLE ALWAYS TRIGGER staff_deduction_agreements_insert_only;--> statement-breakpoint
CREATE TRIGGER staff_deduction_agreements_no_truncate BEFORE TRUNCATE ON public.staff_deduction_agreements FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.staff_deduction_agreements ENABLE ALWAYS TRIGGER staff_deduction_agreements_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.staff_deduction_agreements', 'tenant-ledger', 'commission', '{owner,admin_pusat,finance,auditor,manager,bc,doctor,nurse,therapist,fo_cashier,central_cs,pharmacist}', 'staff_deduction_agreement_set (src/modules/commission)', 'none (tenant-wide; the person reads its own rows)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.staff_deduction_agreements', 'personal');--> statement-breakpoint
CREATE FUNCTION public.staff_deduction_agreement_set(p_key text, p_staff uuid, p_state text, p_on date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.tenant_actor_lock();
  x public.staff_deduction_agreements;
  v_id uuid;
BEGIN
  -- Question 49 (PP 36/2021 Pasal 63(3)): taking a debt from an employee's pay needs a written agreement; the paper stays with the clinic, its date stands here
  IF a.role NOT IN ('owner','admin_pusat') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not record a deduction agreement' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = p_staff) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.staff_admin_may_touch(a.tenant_id, a.role, p_staff) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: this staff member is managed by the owner' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR coalesce(p_state, '') NOT IN ('agreed','withdrawn') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: deduction_agreement' USING ERRCODE = '22023';
  END IF;
  IF p_on IS NULL OR p_on < DATE '1980-01-01' OR p_on > public.tax_local_date(a.tenant_id, clock_timestamp(), NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: agreed_on' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO x FROM public.staff_deduction_agreements y WHERE y.tenant_id = a.tenant_id AND y.command_key = p_key;
  IF x.id IS NOT NULL THEN
    IF (x.staff_id, x.state, x.agreed_on) IS DISTINCT FROM (p_staff, p_state, p_on) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a deduction agreement with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN x.id;
  END IF;
  INSERT INTO public.staff_deduction_agreements (tenant_id, staff_id, state, agreed_on, recorded_by, command_key) VALUES (a.tenant_id, p_staff, p_state, p_on, a.staff_id, p_key) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'staff_deduction_agreement', v_id, 'success', 'staff_deduction_agreement_set');
  RETURN v_id;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.receipt_drop_field(text, text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.receipt_tax_head(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tax_free_list(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.tax_free_list(text) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.bad_debt_list(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.bad_debt_list(integer) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.balance_age() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.balance_age() TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_deduction_agreement_set(text, uuid, text, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_deduction_agreement_set(text, uuid, text, date) TO clinic_app;
