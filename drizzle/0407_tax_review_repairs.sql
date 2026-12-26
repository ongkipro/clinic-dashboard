-- 0407_tax_review_repairs: q-tax
-- Outside review of 0349. A person whose whole commission went to an old debt is paid nothing, but the commission still counts for PPh 21: the gross stands with
-- the batch (tax 0), counts in the month, and the tax can be recorded as a correction. Before, the gross was lost, and a batch with only such people refused
-- every correction. A second payment call with another gross is a conflict.
-- Outside review of 0346 and 0352: several parts of a balance and several payouts lose no rupiah in the return file, a package from before the app is its own
-- document, a clinic that left PKP still files returns; a receipt and its preview of a clinic without PKP drop the word before the VAT field too. Function bodies only. REVIEW_REQUIRED (R3, money and tax).
CREATE OR REPLACE FUNCTION public.commission_batch_pay(p_batch uuid, p_method text, p_taxes jsonb, p_bases jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_batch_actor(ARRAY['finance']);
  b public.payout_batches;
  v_taxes jsonb := coalesce(p_taxes, '{}'::jsonb);
  v_bases jsonb := coalesce(p_bases, '{}'::jsonb);
  v_month text;
BEGIN
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(v_taxes) <> 'object' OR jsonb_typeof(v_bases) <> 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_amount' USING ERRCODE = '22023';
  END IF;
  IF b.state = 'approved' THEN
    PERFORM public.feature_gate_lock('commission_tax_withheld');
    IF public.feature_gate_open('commission_tax_withheld') THEN
      IF EXISTS (SELECT 1 FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.net_payable > 0 AND NOT v_taxes ? l.staff_id::text) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_missing' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_each_text(v_taxes) t LEFT JOIN public.payout_batch_lines l ON l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.staff_id::text = t.key AND l.net_payable > 0
                  WHERE l.id IS NULL OR coalesce(t.value, '') !~ '^(0|[1-9][0-9]{0,12})$') THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_amount' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_each_text(v_taxes) t JOIN public.payout_batch_lines l ON l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.staff_id::text = t.key WHERE t.value::bigint > l.net_payable) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_above_pay' USING ERRCODE = '22023'; -- 0349: said by its own name, never cut
      END IF;
      -- 0349: the gross of somebody who is not an employee, never less than the commission; for anybody else there is none
      IF EXISTS (SELECT 1 FROM jsonb_each_text(v_bases) t LEFT JOIN public.payout_tax_people(b.tenant_id, b.id) p ON p.staff_id::text = t.key AND p.net > 0
                  WHERE CASE WHEN p.staff_id IS NULL OR p.employment IS DISTINCT FROM 'independent' OR coalesce(t.value, '') !~ '^(0|[1-9][0-9]{0,11})$' THEN true ELSE t.value::bigint < p.earned END) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_base' USING ERRCODE = '22023';
      END IF;
      v_month := public.payout_tax_month(b.tenant_id, b.id);
      INSERT INTO public.payout_batch_taxes (tenant_id, batch_id, staff_id, withheld, entered_by, employment, tax_month, tax_base, proposed, rule_version)
      SELECT b.tenant_id, b.id, p.staff_id, coalesce((v_taxes ->> p.staff_id::text)::bigint, 0), a.staff_id, p.employment, v_month, z.base,
             CASE WHEN z.base IS NOT NULL THEN public.income_tax_on(p.gross_before + z.base, (v_month || '-01')::date) - public.income_tax_on(p.gross_before, (v_month || '-01')::date) END,
             CASE WHEN z.base IS NOT NULL THEN (SELECT y.rule_version FROM public.income_tax_rates y WHERE y.effective_from <= (v_month || '-01')::date ORDER BY y.effective_from DESC, y.rule_version DESC LIMIT 1) END
        FROM public.payout_tax_people(b.tenant_id, b.id) p CROSS JOIN LATERAL (SELECT CASE WHEN p.employment = 'independent' THEN coalesce((v_bases ->> p.staff_id::text)::bigint, p.earned) END AS base) z
       WHERE v_taxes ? p.staff_id::text OR p.net <= 0 AND p.earned > 0; -- 0407: whose commission went to an old debt has no money to hold tax from, but a gross; the tax follows as a correction
    ELSIF v_taxes <> '{}'::jsonb OR v_bases <> '{}'::jsonb THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tax_off' USING ERRCODE = '55000';
    END IF;
  ELSIF b.state = 'paid' THEN -- 0322: a second click is answered only for the tax that was recorded
    IF (SELECT coalesce(jsonb_object_agg(t.key, t.value), '{}'::jsonb) FROM jsonb_each_text(v_taxes) t)
         <> (SELECT coalesce(jsonb_object_agg(x.staff_id::text, x.withheld::text), '{}'::jsonb) FROM public.payout_batch_taxes x JOIN public.payout_batch_lines l ON l.tenant_id = x.tenant_id AND l.batch_id = x.batch_id AND l.staff_id = x.staff_id AND l.net_payable > 0
              WHERE x.tenant_id = b.tenant_id AND x.batch_id = b.id)
       -- 0407: and for the gross that was recorded
       OR EXISTS (SELECT 1 FROM jsonb_each_text(v_bases) t LEFT JOIN public.payout_batch_taxes x ON x.tenant_id = b.tenant_id AND x.batch_id = b.id AND x.staff_id::text = t.key WHERE x.tax_base::text IS DISTINCT FROM t.value) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_paid' USING ERRCODE = '55000';
    END IF;
  ELSIF v_taxes <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_approved' USING ERRCODE = '55000';
  END IF;
  PERFORM public.commission_batch_mark_paid(p_batch, p_method);
END
$function$;--> statement-breakpoint
-- coretax_lot_doc (from 0346)
CREATE OR REPLACE FUNCTION public.coretax_lot_doc(p_tenant uuid, p_lot uuid, OUT doc text, OUT doc_id uuid) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b public.balance_entries;
  k public.packages;
BEGIN
  FOR i IN 1..10 LOOP
    SELECT * INTO b FROM public.balance_entries x WHERE x.tenant_id = p_tenant AND x.id = coalesce(doc_id, p_lot);
    EXIT WHEN b.kind IS DISTINCT FROM 'merge_undo_in';
    SELECT m.lot_id INTO doc_id FROM public.balance_vat_moves m JOIN public.balance_entries e ON e.tenant_id = m.tenant_id AND e.id = m.entry_id
     WHERE m.tenant_id = p_tenant AND m.kind = 'moved_out' AND e.source_id = b.source_id AND e.branch_id = b.branch_id ORDER BY m.seq LIMIT 1;
  END LOOP;
  IF b.kind IN ('from_expiry','from_cancel','from_substitution') THEN -- 0407: a package from before the app has no bill line, it is its own document (as in coretax_vat_facts)
    SELECT x.* INTO k FROM public.packages x WHERE x.tenant_id = p_tenant
       AND x.id = CASE WHEN b.kind = 'from_substitution' THEN (SELECT u.package_id FROM public.package_substitutions u WHERE u.tenant_id = p_tenant AND u.id = b.source_id) ELSE b.source_id END;
    doc := CASE WHEN k.invoice_line_id IS NULL THEN 'package' ELSE 'line' END;
    doc_id := coalesce(k.invoice_line_id, k.id);
    RETURN;
  END IF;
  doc := CASE WHEN b.kind = 'dp_transfer' THEN 'deposit' ELSE 'line' END;
  doc_id := CASE
    WHEN b.kind = 'from_interrupted_treatment' THEN (SELECT v.object_id FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.cause = 'interrupted' AND v.source_id = b.source_id LIMIT 1)
    WHEN b.kind = 'from_refund' THEN (SELECT r.invoice_line_id FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.id = b.source_id)
    ELSE b.source_id END;
END
$$;--> statement-breakpoint
-- coretax_vat_facts (from 0346)
CREATE OR REPLACE FUNCTION public.coretax_vat_facts(p_tenant uuid) RETURNS TABLE(doc text, doc_id uuid, day date, amount bigint, first boolean, ref uuid, moved_line uuid, term text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp SET jit = off AS $$
  WITH m AS MATERIALIZED (
    SELECT x.term, x.day, x.amount, x.source_kind, x.source_id, x.object_kind, x.object_id FROM public.subledger_movements(p_tenant, ARRAY['vat']) x
     WHERE x.term NOT IN ('input_credited','paid','session_attribution')), -- an attribution moves VAT inside one package line
  plain AS (
    SELECT m.*, e.source_id AS event_source FROM m LEFT JOIN public.vat_events e ON m.source_kind = 'vat_event' AND e.tenant_id = p_tenant AND e.id = m.source_id WHERE m.object_kind <> 'balance'),
  bal AS (
    SELECT m.day, m.amount, b.kind, b.lot_id, b.entry_id, n.payment_id, sum(-m.amount) OVER (PARTITION BY n.payment_id, b.kind ORDER BY b.seq) AS upto, CASE WHEN n.kind IN ('from_refund','cash_refund') THEN n.source_id END AS ref, d.doc, d.doc_id
      FROM m JOIN public.vat_events e ON e.tenant_id = p_tenant AND e.id = m.source_id JOIN public.balance_vat_moves b ON b.tenant_id = p_tenant AND b.id = e.source_id
      LEFT JOIN public.balance_entries n ON n.tenant_id = p_tenant AND n.id = b.entry_id CROSS JOIN LATERAL public.coretax_lot_doc(p_tenant, b.lot_id) d
     WHERE m.object_kind = 'balance'),
  -- what a payment from the balance already carried, against the VAT of what it paid (the same payment)
  used AS (SELECT u.payment_id, u.day, -sum(u.amount) AS vat FROM bal u WHERE u.kind = 'used' GROUP BY 1, 2),
  paid AS (
    SELECT u.day, u.vat, a.id, a.invoice_line_id, a.booking_deposit_id, sum(a.vat_portion) OVER (PARTITION BY u.payment_id) AS total,
           sum(a.vat_portion) OVER (PARTITION BY u.payment_id ORDER BY a.id) AS upto, a.vat_portion
      FROM used u JOIN public.payment_allocations a ON a.tenant_id = p_tenant AND a.payment_id = u.payment_id AND a.vat_portion > 0),
  share AS (
    SELECT p.*, div(least(p.vat, p.total) * p.upto, p.total) - div(least(p.vat, p.total) * (p.upto - p.vat_portion), p.total) AS part FROM paid p),
  rest AS (
    SELECT u.payment_id, u.vat, coalesce((SELECT sum(a.vat_portion) FROM public.payment_allocations a WHERE a.tenant_id = p_tenant AND a.payment_id = u.payment_id), 0) AS total FROM used u)
  SELECT CASE WHEN p.object_kind = 'deposit' OR p.term = 'deposit_apply' THEN 'deposit' WHEN p.object_kind IN ('package','session') AND k.invoice_line_id IS NULL THEN 'package' ELSE 'line' END,
         CASE WHEN p.object_kind = 'deposit' THEN p.object_id WHEN p.term = 'deposit_apply' THEN p.event_source WHEN p.object_kind IN ('package','session') THEN coalesce(k.invoice_line_id, k.id) ELSE p.object_id END,
         p.day, p.amount, p.term IN ('payment_vat','dp_vat','session_delivery','line_delivery','receivable_convert','cutover_residue'),
         CASE WHEN p.source_kind = 'refund' THEN p.source_id END, CASE WHEN p.term = 'deposit_apply' AND p.object_kind = 'line' THEN p.object_id END, p.term
    FROM plain p
    LEFT JOIN public.package_sessions s ON p.object_kind = 'session' AND s.tenant_id = p_tenant AND s.id = p.object_id
    LEFT JOIN public.packages k ON p.object_kind IN ('package','session') AND k.tenant_id = p_tenant AND k.id = coalesce(s.package_id, p.object_id)
  UNION ALL
  SELECT b.doc, b.doc_id, b.day, b.amount, false, b.ref, NULL, 'balance_vat' FROM bal b WHERE b.kind <> 'used'
  UNION ALL
  SELECT CASE WHEN x.invoice_line_id IS NULL THEN 'deposit' ELSE 'line' END, coalesce(x.invoice_line_id, x.booking_deposit_id), x.day, -x.part::bigint, true, NULL, NULL, 'balance_vat' FROM share x WHERE x.part > 0
  UNION ALL -- a balance with VAT that paid a debt whose VAT was already due at the service: the first bill was never delivered, so its VAT goes down
  SELECT b.doc, b.doc_id, b.day, (div((r.vat - r.total) * (b.upto + b.amount), r.vat) - div((r.vat - r.total) * b.upto, r.vat))::bigint /* 0407: over several parts together exactly the difference */, false, NULL, NULL, 'balance_vat'
    FROM bal b JOIN rest r ON r.payment_id = b.payment_id WHERE b.kind = 'used' AND r.vat > r.total
$$;--> statement-breakpoint
-- coretax_return_rows (from 0346)
CREATE OR REPLACE FUNCTION public.coretax_return_rows(p_tenant uuid, p_period text) RETURNS TABLE(number text, ref text, day date, vat_base bigint, vat_amount bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH u AS (SELECT public.coretax_billed_until(p_tenant) AS until),
  f AS MATERIALIZED (SELECT x.*, to_char(x.day, 'YYYY-MM') AS month FROM public.coretax_vat_facts(p_tenant) x WHERE to_char(x.day, 'YYYY-MM') <= p_period),
  g AS (
    SELECT f.doc, f.doc_id, f.ref, f.month, max(f.day) AS day, sum(f.amount) AS all_, sum(f.amount) FILTER (WHERE NOT f.first AND f.term <> 'line_void') AS down FROM f GROUP BY 1, 2, 3, 4),
  -- 0407: with the returns of the document before it, so that the bases of several returns are together exactly the base of the line
  h AS (
    SELECT g.doc, g.doc_id, g.ref, g.month, g.day, d.number, d.period, d.base, d.vat AS doc_vat, d.own, v.vat, sum(greatest(v.vat, 0)) OVER (PARTITION BY g.doc, g.doc_id ORDER BY g.month, g.day, g.ref) AS upto
      FROM g CROSS JOIN u CROSS JOIN LATERAL public.coretax_doc_of(p_tenant, g.doc, g.doc_id) d
      CROSS JOIN LATERAL (SELECT -CASE WHEN g.ref IS NULL AND d.period <= u.until THEN g.down ELSE g.all_ END AS vat) v
     WHERE EXISTS (SELECT 1 FROM g x WHERE x.doc = g.doc AND x.doc_id = g.doc_id AND x.month = p_period AND (x.all_ < 0 OR x.down < 0)))
  SELECT h.number, 'RTR-' || CASE WHEN h.ref IS NULL THEN replace(p_period, '-', '') || '-' || left(replace(h.doc_id::text, '-', ''), 20) ELSE h.ref::text END, h.day,
         (CASE WHEN h.doc_vat > 0 THEN div(h.base::numeric * h.upto, h.doc_vat) - div(h.base::numeric * (h.upto - h.vat), h.doc_vat) ELSE div(h.vat * 100 + 5, 11) END)::bigint, h.vat::bigint
    FROM h CROSS JOIN u WHERE h.month = p_period AND h.vat > 0 AND NOT h.own AND NOT (h.doc = 'deposit' AND h.period <= u.until)
$$;--> statement-breakpoint
-- coretax_block (from 0346): a clinic that is no PKP any more still files what it gave back
CREATE OR REPLACE FUNCTION public.coretax_block(p_tenant uuid, p_period text)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN p_period IS NULL OR p_period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR p_period < '2022-01' THEN 'bad_period'
    WHEN p_period > to_char(public.tax_local_date(p_tenant, clock_timestamp(), NULL), 'YYYY-MM') THEN 'future_period'
    WHEN public.coretax_tin((SELECT t.npwp FROM public.tenants t WHERE t.id = p_tenant)) IS NULL THEN 'npwp_missing'
    WHEN NOT coalesce((SELECT t.is_pkp FROM public.tenants t WHERE t.id = p_tenant), false)
         AND NOT EXISTS (SELECT 1 FROM public.coretax_rows(p_tenant, p_period)) AND NOT EXISTS (SELECT 1 FROM public.coretax_return_rows(p_tenant, p_period)) THEN 'not_pkp'
    WHEN NOT public.feature_gate_open('coretax_export') THEN 'gate_closed'
  END
$function$;--> statement-breakpoint
-- receipt_drop_field (from 0352)
CREATE OR REPLACE FUNCTION public.receipt_drop_field(p_body text, p_field text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  -- the line that holds only this field goes, words included; next to another field (0407) the field goes with the words before it: "Total {{x}} · PPN {{y}}"
  SELECT string_agg(regexp_replace(x.line, '[^{}]*\{\{' || replace(p_field, '.', '\.') || '\}\}', '', 'g'), E'\n' ORDER BY x.n)
    FROM regexp_split_to_table(p_body, E'\n') WITH ORDINALITY x(line, n)
   WHERE position('{{' || p_field || '}}' IN x.line) = 0 OR position('{{' IN replace(x.line, '{{' || p_field || '}}', '')) > 0
$function$;--> statement-breakpoint
-- tax_profile_set (from 0352)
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
     OR length(btrim(regexp_replace(coalesce(p ->> 'tax_address', ''), '\s+', ' ', 'g'))) NOT BETWEEN 10 AND 300 AND btrim(regexp_replace(coalesce(p ->> 'tax_address', ''), '\s+', ' ', 'g')) <> '' THEN -- 0407: measured as it is stored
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
-- template_get (from 0352)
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
                 'preview', public.template_fill(CASE WHEN t.kind = 'receipt' AND NOT public.tax_pkp_at(t.tenant_id, clock_timestamp(), NULL)
                   THEN public.receipt_drop_field(public.receipt_drop_field(v.body, 'struk.ppn'), 'klinik.alamat_pajak') ELSE v.body END, sample)) /* 0407: as the receipt of this clinic comes out */ ORDER BY v.version DESC)
               FROM public.document_template_versions v WHERE v.tenant_id = t.tenant_id AND v.template_id = t.id), '[]'::jsonb));
END
$function$;
