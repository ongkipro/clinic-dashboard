-- 0346_coretax_month_of_money: q-tax
-- T7 (DECIDED-q-tax.md): the Coretax file follows the month in which the money came in or the service was given, whichever was first, read from the VAT the
-- app already recorded; still one row per bill line (one per month when it was paid in parts), a DP under its own receipt.
-- - Months up to the last one exported by the month of the bill keep that rule ('billed'); later months are 'recorded'. A bill of an exported month is not
--   reported again: only what lowers its VAT afterwards is, in the return file. Each export stores its rule.
-- - What was given back or lowered is in the return file, per bill line. A balance that already carries its VAT (0339) pays a taxed line without a second row.
-- - The comparison of both months stays. Expand only: one nullable column, new readers, replaced documents. REVIEW_REQUIRED (R3, tax).
ALTER TABLE "coretax_exports" ADD COLUMN "basis" text;--> statement-breakpoint
ALTER TABLE "coretax_exports" ADD CONSTRAINT "coretax_exports_basis_check" CHECK ("coretax_exports"."basis" is null or "coretax_exports"."basis" in ('billed','recorded'));--> statement-breakpoint
GRANT SELECT (basis) ON public.coretax_exports TO clinic_app, clinic_operator;--> statement-breakpoint
-- The last month whose digunggung file was made by the month of the bill (rows from before this migration have no rule stored: that one).
CREATE FUNCTION public.coretax_billed_until(p_tenant uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(max(e.period), '0000-00') FROM public.coretax_exports e WHERE e.tenant_id = p_tenant AND e.doc_kind = 'retail' AND coalesce(e.basis, 'billed') = 'billed'
$$;--> statement-breakpoint
CREATE FUNCTION public.coretax_basis(p_tenant uuid, p_period text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_period <= public.coretax_billed_until(p_tenant) THEN 'billed' ELSE 'recorded' END
$$;--> statement-breakpoint
-- The document the VAT of a balance entry came from: a bill line or a DP. A balance given back after a wrong merge is followed to its first entry.
CREATE FUNCTION public.coretax_lot_doc(p_tenant uuid, p_lot uuid, OUT doc text, OUT doc_id uuid) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b public.balance_entries;
BEGIN
  FOR i IN 1..10 LOOP
    SELECT * INTO b FROM public.balance_entries x WHERE x.tenant_id = p_tenant AND x.id = coalesce(doc_id, p_lot);
    EXIT WHEN b.kind IS DISTINCT FROM 'merge_undo_in';
    SELECT m.lot_id INTO doc_id FROM public.balance_vat_moves m JOIN public.balance_entries e ON e.tenant_id = m.tenant_id AND e.id = m.entry_id
     WHERE m.tenant_id = p_tenant AND m.kind = 'moved_out' AND e.source_id = b.source_id AND e.branch_id = b.branch_id ORDER BY m.seq LIMIT 1;
  END LOOP;
  doc := CASE WHEN b.kind = 'dp_transfer' THEN 'deposit' ELSE 'line' END;
  doc_id := CASE
    WHEN b.kind IN ('from_expiry','from_cancel') THEN (SELECT k.invoice_line_id FROM public.packages k WHERE k.tenant_id = p_tenant AND k.id = b.source_id)
    WHEN b.kind = 'from_substitution' THEN (SELECT k.invoice_line_id FROM public.package_substitutions u JOIN public.packages k ON k.tenant_id = u.tenant_id AND k.id = u.package_id WHERE u.tenant_id = p_tenant AND u.id = b.source_id)
    WHEN b.kind = 'from_interrupted_treatment' THEN (SELECT v.object_id FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.cause = 'interrupted' AND v.source_id = b.source_id LIMIT 1)
    WHEN b.kind = 'from_refund' THEN (SELECT r.invoice_line_id FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.id = b.source_id)
    ELSE b.source_id END;
END
$$;--> statement-breakpoint
-- Every recorded VAT movement with the document it belongs to. first: money received or service given; else something that lowers VAT (or keeps it on a
-- balance). ref: the refund it is part of. moved_line: the bill line a DP was used on. Sums to the VAT of the books, movement by movement.
CREATE FUNCTION public.coretax_vat_facts(p_tenant uuid) RETURNS TABLE(doc text, doc_id uuid, day date, amount bigint, first boolean, ref uuid, moved_line uuid, term text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp SET jit = off AS $$
  WITH m AS MATERIALIZED (
    SELECT x.term, x.day, x.amount, x.source_kind, x.source_id, x.object_kind, x.object_id FROM public.subledger_movements(p_tenant, ARRAY['vat']) x
     WHERE x.term NOT IN ('input_credited','paid','session_attribution')), -- an attribution moves VAT inside one package line
  plain AS (
    SELECT m.*, e.source_id AS event_source FROM m LEFT JOIN public.vat_events e ON m.source_kind = 'vat_event' AND e.tenant_id = p_tenant AND e.id = m.source_id WHERE m.object_kind <> 'balance'),
  bal AS (
    SELECT m.day, m.amount, b.kind, b.lot_id, b.entry_id, n.payment_id, CASE WHEN n.kind IN ('from_refund','cash_refund') THEN n.source_id END AS ref, d.doc, d.doc_id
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
  SELECT b.doc, b.doc_id, b.day, (CASE WHEN r.total = 0 THEN b.amount ELSE -(div(-b.amount * greatest(r.vat - r.total, 0), r.vat)) END)::bigint, false, NULL, NULL, 'balance_vat'
    FROM bal b JOIN rest r ON r.payment_id = b.payment_id WHERE b.kind = 'used' AND r.vat > r.total
$$;--> statement-breakpoint
-- A document of a VAT movement: number for the file, its own base and VAT, its month, and whether an own tax invoice was made for the bill.
CREATE FUNCTION public.coretax_doc_of(p_tenant uuid, p_doc text, p_id uuid) RETURNS TABLE(info text, number text, period text, base bigint, vat bigint, tax_category text, kind text, own boolean, voided boolean, sort timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT i.number || '/' || (SELECT count(*) FROM public.invoice_lines y WHERE y.tenant_id = l.tenant_id AND y.invoice_id = l.invoice_id AND (y.created_at, y.id) <= (l.created_at, l.id)), i.number,
         to_char(public.tax_local_date(i.tenant_id, i.issued_at, i.branch_id), 'YYYY-MM'), l.vat_base, l.vat_amount, CASE WHEN l.vat_amount = 0 AND NOT i.is_pkp_at_issue THEN 'taxable_service' ELSE l.tax_category END, c.kind,
         EXISTS (SELECT 1 FROM public.invoice_tax_documents t WHERE t.tenant_id = i.tenant_id AND t.invoice_id = i.id AND t.removed_at IS NULL), i.voided_at IS NOT NULL, i.issued_at
    FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id JOIN public.catalog_items c ON c.tenant_id = l.tenant_id AND c.id = l.item_id
   WHERE p_doc = 'line' AND l.tenant_id = p_tenant AND l.id = p_id
  UNION ALL
  SELECT r.number, r.number, to_char(public.tax_local_date(d.tenant_id, d.received_at, d.branch_id), 'YYYY-MM'), d.vat_base, d.vat_amount, d.tax_category, 'service', false, false, d.received_at
    FROM public.booking_deposits d LEFT JOIN public.receipts r ON r.tenant_id = d.tenant_id AND r.id = d.receipt_id WHERE p_doc = 'deposit' AND d.tenant_id = p_tenant AND d.id = p_id
  UNION ALL -- a package brought in from before the app: no bill line
  SELECT 'PAKET-' || upper(left(replace(k.id::text, '-', ''), 12)), 'PAKET-' || upper(left(replace(k.id::text, '-', ''), 12)), to_char(public.tax_local_date(k.tenant_id, k.created_at, k.sold_branch_id), 'YYYY-MM'), 0, 0, 'taxable_service', 'package', false, false, k.created_at
    FROM public.packages k WHERE p_doc = 'package' AND k.tenant_id = p_tenant AND k.id = p_id
$$;--> statement-breakpoint
-- One row of the digunggung file, by the rule of the month. recorded: per document the VAT that became due in the month; and without VAT (exempt, not a tax
-- object) the money received, or the service given on credit.
CREATE FUNCTION public.coretax_rows(p_tenant uuid, p_period text) RETURNS TABLE(serial bigint, info text, issue_date date, kind text, tax_category text, vat_base bigint, vat_amount bigint, pending boolean)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_until text := public.coretax_billed_until(p_tenant);
  v_from date := (p_period || '-01')::date;
  v_to date := (v_from + interval '1 month')::date;
BEGIN
  IF p_period <= v_until THEN
    RETURN QUERY SELECT x.serial, x.info, x.issue_date, x.kind, x.tax_category, x.vat_base, x.vat_amount, x.pending FROM public.coretax_lines(p_tenant, p_period) x WHERE x.void_period IS DISTINCT FROM p_period;
    RETURN;
  END IF;
  RETURN QUERY
  WITH f AS MATERIALIZED (SELECT * FROM public.coretax_vat_facts(p_tenant) x WHERE x.ref IS NULL AND x.day < v_to),
  -- a DP received in a month that was filed by the month of the bill was not in that file: its VAT is reported with the bill it is used on
  g AS (SELECT CASE WHEN f.moved_line IS NOT NULL AND d.period <= v_until THEN 'line' ELSE f.doc END AS doc, CASE WHEN f.moved_line IS NOT NULL AND d.period <= v_until THEN f.moved_line ELSE f.doc_id END AS doc_id, f.day, f.amount
          FROM f LEFT JOIN LATERAL public.coretax_doc_of(p_tenant, f.doc, f.doc_id) d ON f.doc = 'deposit'),
  s AS (SELECT g.doc, g.doc_id, sum(g.amount) FILTER (WHERE g.day >= v_from) AS now, coalesce(sum(g.amount) FILTER (WHERE g.day < v_from), 0) AS before, min(g.day) FILTER (WHERE g.day >= v_from AND g.amount > 0) AS day
          FROM g GROUP BY 1, 2 HAVING sum(g.amount) FILTER (WHERE g.day >= v_from) > 0),
  taxed AS (
    SELECT s.doc, s.doc_id, s.day, s.now::bigint AS due, d.*,
           (CASE WHEN d.vat > 0 THEN div(d.base::numeric * (s.before + s.now), d.vat) - div(d.base::numeric * s.before, d.vat) ELSE div(s.now * 100 + 5, 11) END)::bigint AS part
      FROM s CROSS JOIN LATERAL public.coretax_doc_of(p_tenant, s.doc, s.doc_id) AS d(info, number, period, base, vat, tax_category, kind, own, voided, sort)),
  free AS (
    SELECT x.doc, x.doc_id, min(x.day) AS day, sum(x.amount)::bigint AS amount FROM (
      SELECT 'line' AS doc, l.id AS doc_id, public.tax_local_date(p_tenant, a.created_at, a.branch_id) AS day, a.amount
        FROM public.payment_allocations a JOIN public.invoice_lines l ON l.tenant_id = a.tenant_id AND l.id = a.invoice_line_id JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
       WHERE a.tenant_id = p_tenant AND NOT a.is_simulated AND i.is_pkp_at_issue AND l.vat_amount = 0 AND a.created_at >= v_from - 1 AND a.created_at < v_to + 1
      UNION ALL
      SELECT 'line', l.id, public.tax_local_date(p_tenant, r.created_at, r.branch_id), y.amount
        FROM public.receivables r JOIN public.receivable_lines y ON y.tenant_id = r.tenant_id AND y.receivable_id = r.id JOIN public.invoice_lines l ON l.tenant_id = y.tenant_id AND l.id = y.invoice_line_id
        JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
       WHERE r.tenant_id = p_tenant AND i.is_pkp_at_issue AND l.vat_amount = 0 AND r.created_at >= v_from - 1 AND r.created_at < v_to + 1
      UNION ALL
      SELECT 'deposit', d.id, public.tax_local_date(p_tenant, a.created_at, a.branch_id), a.amount
        FROM public.payment_allocations a JOIN public.booking_deposits d ON d.tenant_id = a.tenant_id AND d.id = a.booking_deposit_id
       WHERE a.tenant_id = p_tenant AND NOT a.is_simulated AND d.is_pkp_at_receipt AND d.vat_amount = 0 AND a.created_at >= v_from - 1 AND a.created_at < v_to + 1) x
     WHERE x.day >= v_from AND x.day < v_to GROUP BY 1, 2),
  a AS (
    SELECT t.info, t.day, t.kind, t.tax_category, t.part AS base, t.due AS vat, t.doc, t.doc_id, t.period, t.own, t.sort FROM taxed t
    UNION ALL
    SELECT d.info, z.day, d.kind, d.tax_category, z.amount, 0, z.doc, z.doc_id, d.period, d.own, d.sort FROM free z CROSS JOIN LATERAL public.coretax_doc_of(p_tenant, z.doc, z.doc_id) d WHERE NOT d.voided)
  SELECT n.serial, n.info, n.day, n.kind, n.tax_category, n.base, n.vat, n.doc = 'line' AND public.discount_pending(p_tenant, n.doc_id) FROM (
    SELECT a.*, replace(p_period, '-', '')::bigint * 1000000 + row_number() OVER (ORDER BY a.sort, a.info, a.doc_id) AS serial FROM a WHERE a.period > v_until) n
   WHERE NOT n.own; -- numbered before a bill with its own tax invoice is left out
END
$$;--> statement-breakpoint
-- One row of the return file for a 'recorded' month: what lowered the VAT of a document, per refund; without a refund, a document whose VAT went down in the
-- month. A bill filed by its own month before: everything that lowered it since (a void has its own list).
CREATE FUNCTION public.coretax_return_rows(p_tenant uuid, p_period text) RETURNS TABLE(number text, ref text, day date, vat_base bigint, vat_amount bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH u AS (SELECT public.coretax_billed_until(p_tenant) AS until),
  f AS MATERIALIZED (SELECT * FROM public.coretax_vat_facts(p_tenant) x WHERE to_char(x.day, 'YYYY-MM') = p_period),
  g AS (
    SELECT f.doc, f.doc_id, f.ref, max(f.day) AS day, sum(f.amount) AS all_, sum(f.amount) FILTER (WHERE NOT f.first AND f.term <> 'line_void') AS down FROM f GROUP BY 1, 2, 3)
  SELECT d.number, 'RTR-' || CASE WHEN g.ref IS NULL THEN replace(p_period, '-', '') || '-' || left(replace(g.doc_id::text, '-', ''), 20) ELSE g.ref::text END, g.day,
         (CASE WHEN d.vat > 0 THEN div(d.base::numeric * v.vat, d.vat) ELSE div(v.vat * 100 + 5, 11) END)::bigint, v.vat::bigint
    FROM g CROSS JOIN u CROSS JOIN LATERAL public.coretax_doc_of(p_tenant, g.doc, g.doc_id) d
    CROSS JOIN LATERAL (SELECT -CASE WHEN g.ref IS NULL AND d.period <= u.until THEN g.down ELSE g.all_ END AS vat) v
   WHERE v.vat > 0 AND NOT d.own AND NOT (g.doc = 'deposit' AND d.period <= u.until)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.coretax_billed_until(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.coretax_basis(uuid, text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.coretax_lot_doc(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.coretax_vat_facts(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.coretax_doc_of(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.coretax_rows(uuid, text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.coretax_return_rows(uuid, text) FROM PUBLIC;--> statement-breakpoint
-- coretax_block (from 0125): the rows of the month by its own rule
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
         AND NOT EXISTS (SELECT 1 FROM public.coretax_rows(p_tenant, p_period)) THEN 'not_pkp'
    WHEN NOT public.feature_gate_open('coretax_export') THEN 'gate_closed'
  END
$function$;--> statement-breakpoint
-- coretax_doc_retail (from 0125): the same rows and elements, from coretax_rows
CREATE OR REPLACE FUNCTION public.coretax_doc_retail(p_tenant uuid, p_tin text, p_period text, OUT n bigint, OUT base numeric, OUT vat numeric, OUT pending bigint, OUT mismatch bigint, OUT doc text)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  SELECT count(*), coalesce(sum(r.vat_base), 0), coalesce(sum(r.vat_amount), 0), count(*) FILTER (WHERE r.pending),
         -- rows whose frozen VAT differs from DJP's 12 % × DPP Nilai Lain (half up): reported, never changed (decision 3; owner/tax adviser item)
         count(*) FILTER (WHERE r.tax_category IN ('taxable_goods','taxable_service') AND r.vat_amount <> (public.coretax_other_base(r.vat_base) * 12 + 50) / 100),
         CASE WHEN count(*) > 0 THEN
           '<?xml version="1.0" encoding="utf-8"?>' || E'\n' || xmlelement(name "RetailInvoiceBulk",
             xmlattributes('http://www.w3.org/2001/XMLSchema-instance' AS "xmlns:xsi", 'schema.xsd' AS "xsi:noNamespaceSchemaLocation"),
             xmlelement(name "TIN", p_tin),
             xmlelement(name "TaxPeriodMonth", split_part(p_period, '-', 2)::integer),
             xmlelement(name "TaxPeriodYear", split_part(p_period, '-', 1)::integer),
             xmlelement(name "ListOfRetailInvoice", xmlagg(xmlelement(name "RetailInvoice",
               xmlelement(name "TrxCode", CASE r.tax_category WHEN 'exempt_medical' THEN '08' WHEN 'non_object' THEN 'NoVAT' ELSE 'Normal' END),
               xmlelement(name "BuyerName", 'Konsumen Akhir'),
               xmlelement(name "BuyerIdOpt", 'NIK'),
               xmlelement(name "BuyerIdNumber", '0000000000000000'),
               xmlelement(name "GoodServiceOpt", CASE WHEN r.tax_category = 'taxable_goods' OR r.kind IN ('product','material') THEN 'A' ELSE 'B' END),
               xmlelement(name "SerialNo", r.serial),
               xmlelement(name "TransactionDate", to_char(r.issue_date, 'YYYY-MM-DD')),
               xmlelement(name "TaxBaseSellingPrice", r.vat_base),
               xmlelement(name "OtherTaxBaseSellingPrice", CASE WHEN r.tax_category IN ('taxable_goods','taxable_service') THEN public.coretax_other_base(r.vat_base) ELSE r.vat_base END),
               xmlelement(name "VAT", r.vat_amount),
               xmlelement(name "STLG", 0),
               xmlelement(name "Info", public.coretax_txt(r.info))) ORDER BY r.serial)))::text || E'\n' END
    INTO n, base, vat, pending, mismatch, doc
    FROM public.coretax_rows(p_tenant, p_period) r;
END
$function$;--> statement-breakpoint
-- coretax_doc_pembatalan (from 0125): only a bill that was filed by its own month can be cancelled there
CREATE OR REPLACE FUNCTION public.coretax_doc_pembatalan(p_tenant uuid, p_tin text, p_period text, OUT n bigint, OUT base numeric, OUT vat numeric, OUT doc text)
 RETURNS record
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH m AS (
    SELECT DISTINCT to_char(public.tax_local_date(i.tenant_id, i.issued_at, i.branch_id), 'YYYY-MM') AS issue_period
      FROM public.invoices i
     WHERE i.tenant_id = p_tenant AND i.is_pkp_at_issue AND i.voided_at IS NOT NULL
       AND to_char(public.tax_local_date(i.tenant_id, i.voided_at, i.branch_id), 'YYYY-MM') = p_period
       AND to_char(public.tax_local_date(i.tenant_id, i.issued_at, i.branch_id), 'YYYY-MM') <= public.coretax_billed_until(p_tenant)),
  r AS (SELECT m.issue_period, x.* FROM m, LATERAL public.coretax_lines(p_tenant, m.issue_period) x WHERE x.void_period = p_period)
  SELECT count(*), coalesce(sum(r.vat_base), 0), coalesce(sum(r.vat_amount), 0),
         CASE WHEN count(*) > 0 THEN
           '<?xml version="1.0" encoding="utf-8"?>' || E'\n' || xmlelement(name "DaftarPembatalanCoretax",
             xmlelement(name "TIN", p_tin),
             xmlelement(name "TaxPeriodMonth", split_part(p_period, '-', 2)::integer),
             xmlelement(name "TaxPeriodYear", split_part(p_period, '-', 1)::integer),
             xmlelement(name "ListOfCancellation", xmlagg(xmlelement(name "Cancellation",
               xmlelement(name "SerialNo", r.serial),
               xmlelement(name "Info", public.coretax_txt(r.info)),
               xmlelement(name "TransactionDate", to_char(r.issue_date, 'YYYY-MM-DD')),
               xmlelement(name "VoidDate", to_char(r.void_date, 'YYYY-MM-DD')),
               xmlelement(name "TaxPeriodReported", CASE WHEN r.issue_period < p_period THEN r.issue_period ELSE 'none' END),
               xmlelement(name "TaxBaseSellingPrice", r.vat_base),
               xmlelement(name "VAT", r.vat_amount)) ORDER BY r.issue_period, r.serial)))::text || E'\n' END
    FROM r
$function$;--> statement-breakpoint
-- coretax_doc_retur (from 0261): by the rule of the month
CREATE OR REPLACE FUNCTION public.coretax_doc_retur(p_tenant uuid, p_tin text, p_period text, OUT n bigint, OUT base numeric, OUT vat numeric, OUT doc text)
 RETURNS record
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH r AS (
    SELECT o.amount - o.vat_reversed AS base, o.vat_reversed AS vat, o.number, 'RTR-' || o.id::text AS ref, o.d, o.paid_at AS sort FROM (
      SELECT f.id, f.amount, f.vat_reversed, f.paid_at, i.number, public.tax_local_date(f.tenant_id, f.paid_at, f.branch_id) AS d
        FROM public.refunds f JOIN public.invoices i ON i.tenant_id = f.tenant_id AND i.id = f.invoice_id
       WHERE f.tenant_id = p_tenant AND f.state = 'paid' AND f.vat_reversed > 0 AND i.is_pkp_at_issue
         AND NOT EXISTS (SELECT 1 FROM public.invoice_tax_documents t WHERE t.tenant_id = i.tenant_id AND t.invoice_id = i.id AND t.removed_at IS NULL)) o WHERE public.coretax_basis(p_tenant, p_period) = 'billed' AND to_char(o.d, 'YYYY-MM') = p_period
    UNION ALL
    SELECT x.vat_base, x.vat_amount, x.number, x.ref, x.day, x.day::timestamptz FROM public.coretax_return_rows(p_tenant, p_period) x WHERE public.coretax_basis(p_tenant, p_period) = 'recorded')
  SELECT count(*), coalesce(sum(r.base), 0), coalesce(sum(r.vat), 0),
         CASE WHEN count(*) > 0 THEN
           '<?xml version="1.0" encoding="utf-8"?>' || E'\n' || xmlelement(name "OutputSpecialDocReturn",
             xmlattributes('schema.xsd' AS "xsi:noNamespaceSchemaLocation", 'http://www.w3.org/2001/XMLSchema-instance' AS "xmlns:xsi"),
             xmlelement(name "TIN", p_tin),
             xmlelement(name "OutputReturnDataList", xmlagg(xmlelement(name "OutputReturnData",
               xmlelement(name "DocumentNumber", r.number),
               xmlelement(name "ReturnDocumentNumber", r.ref),
               xmlelement(name "TransactionType", '01'),
               xmlelement(name "DocumentType", '1'),
               xmlelement(name "TransactionDetail", '01'),
               xmlelement(name "TransactionDocument", '01'),
               xmlelement(name "DocumentDate", to_char(r.d, 'DD-MM-YYYY')),
               xmlelement(name "BuyerTIN", '0000000000000000'),
               xmlelement(name "BuyerTaxpayerName", 'Konsumen Akhir'),
               xmlelement(name "BuyerAddress", '-'),
               xmlelement(name "ReturnTaxBase", r.base),
               xmlelement(name "ReturnVAT", r.vat),
               xmlelement(name "ReturnSTLG", 0)) ORDER BY r.sort, r.ref)))::text || E'\n' END
    FROM r
$function$;--> statement-breakpoint
-- coretax_status (from 0301): the rule of the month; the comparison no longer read from the file
CREATE OR REPLACE FUNCTION public.coretax_status(p_period text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']);
  t public.tenants;
  v_block text;
  v_tin text;
  rt record; rr record; rp record;
  v_own jsonb;
  v_own_vat numeric;
  v_recorded numeric;
  v_billed numeric;
BEGIN
  IF p_period IS NULL OR p_period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO t FROM public.tenants x WHERE x.id = a.tenant_id;
  v_block := public.coretax_block(a.tenant_id, p_period);
  v_tin := coalesce(public.coretax_tin(t.npwp), '0000000000000000');
  SELECT * INTO rt FROM public.coretax_doc_retail(a.tenant_id, v_tin, p_period);
  SELECT * INTO rr FROM public.coretax_doc_retur(a.tenant_id, v_tin, p_period);
  SELECT * INTO rp FROM public.coretax_doc_pembatalan(a.tenant_id, v_tin, p_period);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'invoice', q.invoice, 'number', q.number, 'issued_on', q.issued_on, 'vat', q.vat) ORDER BY q.issued_on DESC, q.id), '[]'::jsonb), coalesce(sum(q.vat), 0)
    INTO v_own, v_own_vat
    FROM (SELECT d.id, i.number AS invoice, d.number, d.issued_on, coalesce((SELECT sum(l.vat_amount) FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), 0) AS vat
            FROM public.invoice_tax_documents d JOIN public.invoices i ON i.tenant_id = d.tenant_id AND i.id = d.invoice_id
           WHERE d.tenant_id = a.tenant_id AND d.removed_at IS NULL AND i.state = 'issued'
             AND to_char(public.tax_local_date(i.tenant_id, i.issued_at, i.branch_id), 'YYYY-MM') = p_period) q;
  -- a refund of such a bill is in no return file (coretax_doc_retur), and lowers the month of the bill all the same
  v_own_vat := v_own_vat - coalesce((SELECT sum(f.vat_reversed) FROM public.refunds f JOIN public.invoices i ON i.tenant_id = f.tenant_id AND i.id = f.invoice_id
    WHERE f.tenant_id = a.tenant_id AND f.state = 'paid' AND f.vat_reversed > 0 AND i.is_pkp_at_issue AND to_char(public.tax_local_date(f.tenant_id, f.paid_at, f.branch_id), 'YYYY-MM') = p_period
      AND EXISTS (SELECT 1 FROM public.invoice_tax_documents d WHERE d.tenant_id = i.tenant_id AND d.invoice_id = i.id AND d.removed_at IS NULL)), 0);
  SELECT coalesce(sum(m.amount), 0) INTO v_recorded FROM public.subledger_movements(a.tenant_id, ARRAY['vat']) m
   WHERE m.term NOT IN ('input_credited','paid') AND to_char(m.day, 'YYYY-MM') = p_period;
  -- by the month of the bill, for the comparison, whatever the rule of the file
  v_billed := coalesce((SELECT sum(l.vat_amount) FROM public.coretax_lines(a.tenant_id, p_period) l WHERE l.void_period IS DISTINCT FROM p_period), 0) + v_own_vat
    - coalesce((SELECT sum(f.vat_reversed) FROM public.refunds f JOIN public.invoices i ON i.tenant_id = f.tenant_id AND i.id = f.invoice_id
        WHERE f.tenant_id = a.tenant_id AND f.state = 'paid' AND f.vat_reversed > 0 AND i.is_pkp_at_issue AND to_char(public.tax_local_date(f.tenant_id, f.paid_at, f.branch_id), 'YYYY-MM') = p_period
          AND NOT EXISTS (SELECT 1 FROM public.invoice_tax_documents d WHERE d.tenant_id = i.tenant_id AND d.invoice_id = i.id AND d.removed_at IS NULL)), 0);
  RETURN jsonb_build_object(
    'basis', public.coretax_basis(a.tenant_id, p_period), 'billed_until', NULLIF(public.coretax_billed_until(a.tenant_id), '0000-00'),
    -- 0261 (rulebook 97): the month of the bill and the month of the payment side by side, since 0340 the file follows the second
    'own_documents', v_own, 'can_mark', a.role = 'finance',
    'months', CASE WHEN public.coretax_in_bounds(rt.n, rt.base, rt.vat) AND public.coretax_in_bounds(rr.n, rr.base, rr.vat)
                   THEN jsonb_build_object('billed', v_billed, 'recorded', v_recorded, 'difference', v_billed - v_recorded) END,
    'period', p_period, 'role', a.role, 'is_pkp', t.is_pkp, 'pkp_effective_from', t.pkp_effective_from, 'npwp_set', t.npwp IS NOT NULL,
    'gate_open', public.feature_gate_open('coretax_export'),
    'missing', coalesce((SELECT jsonb_agg(m.label ORDER BY m.obligation_key) FROM public.feature_gate_missing('coretax_export') m), '[]'::jsonb),
    'block', v_block,
    'docs', jsonb_build_object(
      'retail', CASE WHEN public.coretax_in_bounds(rt.n, rt.base, rt.vat)
                     THEN jsonb_build_object('n', rt.n, 'base', rt.base, 'vat', rt.vat, 'pending', rt.pending, 'mismatch', rt.mismatch, 'bounds_exceeded', false)
                     ELSE jsonb_build_object('n', 0, 'base', 0, 'vat', 0, 'pending', 0, 'mismatch', 0, 'bounds_exceeded', true) END,
      'faktur', jsonb_build_object('n', 0, 'base', 0, 'vat', 0, 'bounds_exceeded', false),
      'retur', CASE WHEN public.coretax_in_bounds(rr.n, rr.base, rr.vat) THEN jsonb_build_object('n', rr.n, 'base', rr.base, 'vat', rr.vat, 'bounds_exceeded', false)
                    ELSE jsonb_build_object('n', 0, 'base', 0, 'vat', 0, 'bounds_exceeded', true) END,
      'pembatalan', CASE WHEN public.coretax_in_bounds(rp.n, rp.base, rp.vat) THEN jsonb_build_object('n', rp.n, 'base', rp.base, 'vat', rp.vat, 'bounds_exceeded', false)
                         ELSE jsonb_build_object('n', 0, 'base', 0, 'vat', 0, 'bounds_exceeded', true) END),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('period', e.period, 'kind', e.doc_kind, 'basis', coalesce(e.basis, 'billed'), 'sha256', e.sha256, 'rows', e.row_count, 'base', e.tax_base_total,
                                                           'vat', e.vat_total, 'by', s.display_name, 'at', e.exported_at) ORDER BY e.exported_at DESC, e.id DESC)
                           FROM (SELECT * FROM public.coretax_exports x WHERE x.tenant_id = a.tenant_id ORDER BY x.exported_at DESC, x.id DESC LIMIT 20) e
                           JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = e.exported_by), '[]'::jsonb));
END
$function$;--> statement-breakpoint
-- coretax_export (from 0125): the rule stands with the file
CREATE OR REPLACE FUNCTION public.coretax_export(p_period text, p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance']);
  v_block text;
  v_tin text;
  d record;
  v_sha text;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('retail','faktur','retur','pembatalan') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  -- the evidence the gate reads is locked before the answer is used (PR-97: no revocation between check and export)
  PERFORM public.feature_gate_lock('coretax_export');
  v_block := public.coretax_block(a.tenant_id, p_period);
  IF v_block IS NOT NULL THEN
    PERFORM public.audit_append('export', 'coretax', NULL, 'denied', 'coretax_' || v_block);
    RETURN jsonb_build_object('refused', v_block,
      'missing', CASE WHEN v_block = 'gate_closed' THEN coalesce((SELECT jsonb_agg(m.label ORDER BY m.obligation_key) FROM public.feature_gate_missing('coretax_export') m), '[]'::jsonb) END);
  END IF;
  v_tin := public.coretax_tin((SELECT t.npwp FROM public.tenants t WHERE t.id = a.tenant_id));
  IF p_kind = 'retail' THEN
    SELECT x.n, x.base, x.vat, x.doc, x.pending INTO d FROM public.coretax_doc_retail(a.tenant_id, v_tin, p_period) x;
    IF d.pending > 0 THEN
      PERFORM public.audit_append('export', 'coretax', NULL, 'denied', 'coretax_discount_pending');
      RETURN jsonb_build_object('refused', 'discount_pending', 'count', d.pending);
    END IF;
  ELSIF p_kind = 'faktur' THEN
    -- no buyer tax identity is recorded by the clinic: the named-buyer faktur has no rows (see coretax_doc_faktur)
    SELECT x.n, x.base, x.vat, x.doc INTO d FROM public.coretax_doc_faktur(v_tin, '[]'::jsonb) x;
  ELSIF p_kind = 'retur' THEN
    SELECT x.n, x.base, x.vat, x.doc INTO d FROM public.coretax_doc_retur(a.tenant_id, v_tin, p_period) x;
  ELSE
    SELECT x.n, x.base, x.vat, x.doc INTO d FROM public.coretax_doc_pembatalan(a.tenant_id, v_tin, p_period) x;
  END IF;
  IF NOT public.coretax_in_bounds(d.n, d.base, d.vat) THEN
    PERFORM public.audit_append('export', 'coretax', NULL, 'denied', 'coretax_bounds_exceeded');
    RETURN jsonb_build_object('refused', 'bounds_exceeded');
  END IF;
  IF d.n = 0 AND p_kind <> 'faktur' THEN
    PERFORM public.audit_append('export', 'coretax', NULL, 'denied', 'coretax_empty');
    RETURN jsonb_build_object('refused', 'empty');
  END IF;
  v_sha := encode(sha256(convert_to(d.doc, 'UTF8')), 'hex');
  INSERT INTO public.coretax_exports (tenant_id, period, doc_kind, sha256, row_count, tax_base_total, vat_total, exported_by, exported_as, basis)
  VALUES (a.tenant_id, p_period, p_kind, v_sha, d.n, d.base, d.vat, a.staff_id, a.role, public.coretax_basis(a.tenant_id, p_period));
  PERFORM public.audit_append('export', 'coretax', NULL, 'success', 'coretax_' || p_kind);
  RETURN jsonb_build_object('doc', d.doc, 'sha256', v_sha, 'rows', d.n, 'base', d.base, 'vat', d.vat);
END
$function$;
