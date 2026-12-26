-- 0637_recon_reversed_session: three documents that /keuangan/rekon showed as differences although the journal was right. Only the reader
-- changes: no row is touched, and entries posted before today pair as well. recon_report: from 0633.
--   1. an approved session correction: the fact is package_session_reversed (0222), its posting read package_session. Its waiting event was
--      not read either, so it stood as missing until it was posted;
--   2. a bill voided after its payment was cancelled (0490): the void mirrors the entry of the payment and the entry of its cancellation; both
--      mirrors named their payment, so the payment and the cancellation each stood against zero;
--   3. the rupiah of VAT that a later payment gives to a session already counted (0211): its entry (vat_event) takes revenue on that later
--      day and was not read, and the fact never said that the day of the session held one rupiah more.
CREATE OR REPLACE FUNCTION public.recon_report(p_from date, p_to date, p_branch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  a record := public.ledger_reader(ARRAY['owner','finance','auditor']);
  t uuid := a.tenant_id;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  IF p_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = t AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch' USING ERRCODE = 'P0002';
  END IF;
  v_lo := (p_from - 1)::timestamp AT TIME ZONE 'UTC';  -- 0186's coarse instants; the exact local day decides below
  v_hi := (p_to + 2)::timestamp AT TIME ZONE 'UTC';
  RETURN (
    WITH
    br AS (SELECT b.id, b.name FROM public.branches b WHERE b.tenant_id = t AND (p_branch IS NULL OR b.id = p_branch)),
    -- the payments of the window; their operational reference is the receipt number
    pay AS (SELECT y.id, y.branch_id, y.method, y.amount, y.is_simulated, public.tax_local_date(t, y.received_at, y.branch_id) AS day, r.number AS label
              FROM public.payments y JOIN public.receipts r ON r.tenant_id = y.tenant_id AND r.id = y.receipt_id
             WHERE y.tenant_id = t AND y.received_at >= v_lo AND y.received_at < v_hi),
    -- 0637: VAT recognised after the session was counted, of the sessions counted or the VAT recognised in the window
    late AS MATERIALIZED (
      SELECT v.id, v.delta, v.effective_at, s.id AS session_id, s.redeemed_branch_id AS branch_id, s.redeemed_at, s.allocated_value
        FROM public.package_sessions s JOIN public.vat_events v ON v.tenant_id = s.tenant_id AND v.object_kind = 'session' AND v.object_id = s.id
                                                               AND v.cause = 'session_attribution' AND v.effective_at > s.redeemed_at
       WHERE s.tenant_id = t AND s.state = 'redeemed' AND s.vat_amount > 0
         AND (s.redeemed_at >= v_lo AND s.redeemed_at < v_hi
              OR s.id IN (SELECT x.object_id FROM public.vat_events x WHERE x.tenant_id = t AND x.effective_at >= v_lo AND x.effective_at < v_hi
                             AND x.object_kind = 'session' AND x.cause = 'session_attribution'))),
    facts AS (
      -- K1 (dashboard_kpi k1 rows): payments received, not simulated, not balance usage; − cash refunds; − refunded booking DPs
      SELECT 'k1'::text AS metric, 'payment'::text AS kind, p.id, p.label, p.day, p.branch_id, p.amount
        FROM pay p WHERE NOT p.is_simulated AND p.method <> 'balance'
      UNION ALL
      SELECT 'k1', 'refund', r.id, r.id::text, public.tax_local_date(t, r.paid_at, r.branch_id), r.branch_id, b.amount
        FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id
       WHERE r.tenant_id = t AND r.state = 'paid' AND r.paid_at >= v_lo AND r.paid_at < v_hi
      UNION ALL
      SELECT 'k1', 'booking_deposit', d.id, d.id::text, public.tax_local_date(t, d.decided_at, d.branch_id), d.branch_id, -d.amount
        FROM public.booking_deposits d WHERE d.tenant_id = t AND d.state = 'refunded' AND d.decided_at >= v_lo AND d.decided_at < v_hi
      UNION ALL
      -- K2 (dashboard_kpi k2 rows): delivered net value at performance + redeemed package sessions (executing branch)
      SELECT 'k2', f.source_kind, f.source_id, f.source_id::text, f.day, f.branch_id, f.amount FROM public.kpi_k2_facts(t, p_from, p_to) f
      UNION ALL
      -- 0637: the VAT of a package session that was not recognised yet when it was counted is still in the revenue of that day (vat_base has it
      -- taken off already); it leaves on the day it is recognised (ledger_rule_session_redeemed, ledger_rule_package_vat). Read from the session's
      -- own columns: VAT recognised without its vat_event is no part of this and stays a difference
      SELECT 'k2', 'package_session', s.id, s.id::text, public.tax_local_date(t, s.redeemed_at, s.redeemed_branch_id), s.redeemed_branch_id,
             (s.vat_amount - s.vat_recognised_amount + coalesce((SELECT sum(v.delta) FROM late v WHERE v.session_id = s.id), 0))::bigint
        FROM public.package_sessions s WHERE s.tenant_id = t AND s.state = 'redeemed' AND s.vat_amount > 0 AND s.redeemed_at >= v_lo AND s.redeemed_at < v_hi
      UNION ALL
      SELECT 'k2', 'session_vat', v.id, v.id::text, public.tax_local_date(t, v.effective_at, v.branch_id), v.branch_id, -v.delta
        FROM late v WHERE v.effective_at >= v_lo AND v.effective_at < v_hi
      UNION ALL
      -- receivables: created (+), collected (−, its payment), written off (−)
      SELECT 'receivables', 'receivable', rv.id, rv.id::text, public.tax_local_date(t, rv.created_at, rv.branch_id), rv.branch_id, rv.amount
        FROM public.receivables rv WHERE rv.tenant_id = t AND NOT rv.is_opening AND rv.created_at >= v_lo AND rv.created_at < v_hi
      UNION ALL
      SELECT 'receivables', 'payment', p.id, p.label, p.day, p.branch_id, -al.amount
        FROM public.payment_allocations al JOIN pay p ON p.id = al.payment_id
       WHERE al.tenant_id = t AND al.receivable_id IS NOT NULL AND NOT al.is_simulated
      UNION ALL
      SELECT 'receivables', 'write_off', w.id, w.id::text, public.tax_local_date(t, w.created_at, w.branch_id), w.branch_id, -w.amount
        FROM public.write_offs w WHERE w.tenant_id = t AND w.created_at >= v_lo AND w.created_at < v_hi),
    -- each journal line of the tenant with its account and the source document; a reversal (ledger_mirror) keeps the document of the
    -- entry it reverses, so a voided fact nets on its own reference instead of appearing as two unrelated orphans
    jl AS (
      -- 0637: the entry of a session correction names the session; its fact is package_session_reversed (kpi_k2_facts, 0222), so the posting is too
      SELECT e.id AS entry_id,
             CASE WHEN coalesce(o.source_kind, e.source_kind) = 'package_session' AND coalesce(o.event, e.event) = 'SessionReversed' THEN 'package_session_reversed'
                  WHEN x.id IS NOT NULL THEN 'session_vat' -- the VAT of a session, recognised later: a document of its own, so it cannot hide an error of the session
                  ELSE coalesce(o.source_kind, e.source_kind) END AS source_kind,
             coalesce(o.source_id, e.source_id) AS source_id, o.id IS NOT NULL AND e.event = 'InvoiceVoided' AS voided,
             e.business_date, e.period, e.original_period, l.branch_id, c.key AS account, l.debit, l.credit
        FROM public.journal_entries e JOIN public.journal_lines l ON l.tenant_id = e.tenant_id AND l.entry_id = e.id
        JOIN public.ledger_accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id
        LEFT JOIN public.journal_entries o ON o.tenant_id = e.tenant_id AND o.id = e.reverses_entry_id
        LEFT JOIN public.vat_events x ON x.tenant_id = e.tenant_id AND x.id = coalesce(o.source_id, e.source_id) AND x.object_kind = 'session'
                                     AND coalesce(o.source_kind, e.source_kind) = 'vat_event'
       WHERE e.tenant_id = t AND e.business_date BETWEEN p_from AND p_to),
    -- the operational document behind a ledger source
    src AS (
      SELECT j.*,
             CASE WHEN j.source_kind = 'payment_allocation' THEN (SELECT al.payment_id FROM public.payment_allocations al WHERE al.tenant_id = t AND al.id = j.source_id)
                  WHEN j.source_kind = 'balance_entry' THEN (SELECT al.payment_id FROM public.balance_entries b JOIN public.payment_allocations al
                                                                ON al.tenant_id = b.tenant_id AND al.top_up_id = b.source_id
                                                             WHERE b.tenant_id = t AND b.id = j.source_id AND b.kind = 'top_up')
                  WHEN j.source_kind = 'booking_deposit' THEN (SELECT al.payment_id FROM public.payment_allocations al
                                                               WHERE al.tenant_id = t AND al.booking_deposit_id = j.source_id)
             END AS payment_id
        FROM jl j),
    -- 0637: the mirrors a void made of a payment and of its cancellation, where the two leave nothing on that day and branch: no money moved.
    -- A void that mirrored only one of the two is not here and stays a difference
    unmoved AS (
      SELECT m.entry_id FROM (SELECT s.entry_id, sum(s.debit - s.credit) OVER (PARTITION BY coalesce(y.reverses_payment_id, y.id), s.business_date, s.branch_id) AS net
                                FROM src s JOIN public.payments y ON y.tenant_id = t AND y.id = s.payment_id
                               WHERE s.voided AND s.source_kind = 'payment_allocation' AND s.account IN ('cash_shift','bank','gateway_clearing','petty_cash')) m
       WHERE m.net = 0),
    posts AS (
      -- K1 on the tender accounts (debit − credit): a received DP / top-up / allocation is its payment; a refunded DP is the deposit
      SELECT 'k1'::text AS metric,
             CASE WHEN s.source_kind = 'booking_deposit' AND s.credit > 0 THEN 'booking_deposit' WHEN s.payment_id IS NOT NULL THEN 'payment' ELSE s.source_kind END AS kind,
             CASE WHEN s.source_kind = 'booking_deposit' AND s.credit > 0 THEN s.source_id ELSE coalesce(s.payment_id, s.source_id) END AS id,
             s.entry_id, s.business_date, s.period, s.original_period, s.branch_id, s.debit - s.credit AS amount
        FROM src s WHERE s.account IN ('cash_shift','bank','gateway_clearing','petty_cash')
         -- patient money only (the K1 sources); expenses, supplier payments, commission payouts and gateway settlements move tender
         -- accounts too but are not K1 facts, so they are out of this reconciliation rather than false orphans
         AND s.source_kind IN ('payment_allocation','balance_entry','booking_deposit','refund')
         AND s.entry_id NOT IN (SELECT u.entry_id FROM unmoved u)
      UNION ALL
      -- a consultation fee posts on its invoice line (ConsultationFeeCharged); the operational fact is the fee
      SELECT 'k2', CASE WHEN s.source_kind = 'invoice_line' THEN 'consultation_fee' ELSE s.source_kind END,
             CASE WHEN s.source_kind = 'invoice_line' THEN coalesce((SELECT f.id FROM public.consultation_fees f WHERE f.tenant_id = t AND f.fee_line_id = s.source_id), s.source_id)
                  ELSE s.source_id END,
             s.entry_id, s.business_date, s.period, s.original_period, s.branch_id, s.credit - s.debit
        FROM src s WHERE s.account IN ('revenue_treatment','revenue_product','revenue_consultation')
         -- the K2 sources (performance, redemption and its correction, hand-over, consultation fee); revenue from balance moves (a delivered refund) is not a K2 fact
         AND s.source_kind IN ('treatment_execution','package_session','session_vat','package_session_reversed','dispensing','invoice_line')
      UNION ALL
      SELECT 'receivables', CASE WHEN s.payment_id IS NOT NULL THEN 'payment' ELSE s.source_kind END, coalesce(s.payment_id, s.source_id),
             s.entry_id, s.business_date, s.period, s.original_period, s.branch_id, s.debit - s.credit
        FROM src s WHERE s.account = 'patient_receivable' AND s.source_kind IN ('receivable','payment_allocation','write_off')),
    -- one posting per (metric, document, entry, day, branch): a multi-allocation receipt is aggregated per payment before matching
    postg AS (SELECT p.metric, p.kind, p.id, p.entry_id, p.business_date, p.period, p.original_period, p.branch_id, sum(p.amount)::bigint AS amount
                FROM posts p GROUP BY 1, 2, 3, 4, 5, 6, 7, 8 HAVING sum(p.amount) <> 0),
    -- open ledger.posting receipts, mapped to the same document reference
    pend AS (
      SELECT er.event_id, ev.type AS event,
             CASE ev.type WHEN 'PaymentAllocated' THEN 'payment' WHEN 'ReceivableCollected' THEN 'payment' WHEN 'BalanceToppedUp' THEN 'payment'
                          WHEN 'BookingDepositReceived' THEN 'payment' WHEN 'BookingDepositRefunded' THEN 'booking_deposit' WHEN 'RefundPaid' THEN 'refund'
                          WHEN 'TreatmentFinished' THEN 'treatment_execution' WHEN 'SessionRedeemed' THEN 'package_session' WHEN 'SessionReversed' THEN 'package_session_reversed' WHEN 'ProductHandedOver' THEN 'dispensing' WHEN 'MedicationDispensed' THEN 'dispensing' WHEN 'HandoverSettled' THEN 'dispensing'
                          WHEN 'ConsultationFeeCharged' THEN 'consultation_fee' WHEN 'ReceivableCreated' THEN 'receivable' WHEN 'ReceivableWrittenOff' THEN 'write_off' END AS kind,
             CASE ev.type WHEN 'PaymentAllocated' THEN (ev.payload ->> 'payment_id')::uuid WHEN 'ReceivableCollected' THEN (ev.payload ->> 'payment_id')::uuid
                          WHEN 'BalanceToppedUp' THEN (SELECT al.payment_id FROM public.balance_entries b JOIN public.payment_allocations al
                                                         ON al.tenant_id = b.tenant_id AND al.top_up_id = b.source_id
                                                      WHERE b.tenant_id = t AND b.id = (ev.payload ->> 'entry_id')::uuid)
                          WHEN 'BookingDepositReceived' THEN (SELECT al.payment_id FROM public.payment_allocations al
                                                              WHERE al.tenant_id = t AND al.booking_deposit_id = (ev.payload ->> 'deposit_id')::uuid)
                          WHEN 'BookingDepositRefunded' THEN (ev.payload ->> 'deposit_id')::uuid WHEN 'RefundPaid' THEN (ev.payload ->> 'refund_id')::uuid
                          WHEN 'TreatmentFinished' THEN (ev.payload ->> 'execution_id')::uuid WHEN 'SessionRedeemed' THEN (ev.payload ->> 'session_id')::uuid WHEN 'SessionReversed' THEN (ev.payload ->> 'session_id')::uuid
                          WHEN 'ProductHandedOver' THEN (ev.payload ->> 'dispensing_id')::uuid WHEN 'MedicationDispensed' THEN (ev.payload ->> 'dispensing_id')::uuid WHEN 'ReceivableCreated' THEN (ev.payload ->> 'receivable_id')::uuid
                          WHEN 'ReceivableWrittenOff' THEN (ev.payload ->> 'write_off_id')::uuid
                          WHEN 'HandoverSettled' THEN (SELECT h.dispensing_id FROM public.handover_settlements h WHERE h.tenant_id = t AND h.id = (ev.payload ->> 'settlement_id')::uuid)
                          WHEN 'ConsultationFeeCharged' THEN coalesce((SELECT f.id FROM public.consultation_fees f
                                                              WHERE f.tenant_id = t AND f.fee_line_id = (ev.payload ->> 'invoice_line_id')::uuid), (ev.payload ->> 'invoice_line_id')::uuid) END AS id
        FROM public.event_receipts er JOIN public.domain_events ev ON ev.tenant_id = er.tenant_id AND ev.id = er.event_id
       WHERE er.tenant_id = t AND er.consumer = 'ledger.posting' AND er.done_at IS NULL)
    -- the label of a reference: a payment's receipt number (of any day); any other document its id
    SELECT jsonb_build_object(
      'from', p_from, 'to', p_to, 'branch_id', p_branch, 'as_of', clock_timestamp(),
      'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id) FROM br b), '[]'::jsonb),
      'facts', coalesce((SELECT jsonb_agg(jsonb_build_object('metric', f.metric, 'ref', jsonb_build_object('kind', f.kind, 'id', f.id, 'label', f.label),
                                                           'day', f.day, 'branch_id', f.branch_id, 'amount', f.amount) ORDER BY f.day, f.metric, f.kind, f.id)
                           FROM facts f WHERE f.day BETWEEN p_from AND p_to AND f.amount <> 0 AND f.branch_id IN (SELECT b.id FROM br b)), '[]'::jsonb),
      'postings', coalesce((SELECT jsonb_agg(jsonb_build_object('metric', p.metric,
                                                              'ref', jsonb_build_object('kind', p.kind, 'id', p.id, 'label', coalesce((SELECT n.number FROM public.payments y JOIN public.receipts n ON n.tenant_id = y.tenant_id AND n.id = y.receipt_id WHERE y.tenant_id = t AND y.id = p.id), p.id::text)),
                                                              'entry_id', p.entry_id, 'business_day', p.business_date, 'period', p.period,
                                                              'original_period', p.original_period, 'branch_id', p.branch_id, 'amount', p.amount)
                                             ORDER BY p.business_date, p.metric, p.kind, p.id, p.entry_id)
                              FROM postg p WHERE p.branch_id IN (SELECT b.id FROM br b)), '[]'::jsonb),
      'pending', coalesce((SELECT jsonb_agg(jsonb_build_object('event_id', x.event_id, 'event', x.event,
                                                             'ref', jsonb_build_object('kind', x.kind, 'id', x.id, 'label', coalesce((SELECT n.number FROM public.payments y JOIN public.receipts n ON n.tenant_id = y.tenant_id AND n.id = y.receipt_id WHERE y.tenant_id = t AND y.id = x.id), x.id::text)))
                                            ORDER BY x.event_id)
                             FROM pend x WHERE x.kind IS NOT NULL AND x.id IS NOT NULL), '[]'::jsonb),
      -- inter-branch clearing: the legs of the selected branches only (no other branch's amount is exposed) ...
      'clearing', coalesce((SELECT jsonb_agg(jsonb_build_object('day', c.business_date, 'branch_id', c.branch_id, 'amount', c.amount) ORDER BY c.business_date, c.branch_id)
                              FROM (SELECT j.business_date, j.branch_id, sum(j.debit - j.credit)::bigint AS amount FROM jl j
                                     WHERE j.account = 'inter_branch_clearing' GROUP BY 1, 2) c
                             WHERE c.branch_id IN (SELECT b.id FROM br b)), '[]'::jsonb),
      -- ... and the tenant-wide net per day, which is what must be zero (R3 7adf39f6 F1). Only for a day the selected branches have a leg
      -- on, or a day that does not net to zero (a tenant-wide difference): a balanced day of other branches adds nothing to show.
      'clearing_net', coalesce((SELECT jsonb_agg(jsonb_build_object('day', n.business_date, 'amount', n.amount) ORDER BY n.business_date)
                                  FROM (SELECT j.business_date, sum(j.debit - j.credit)::bigint AS amount,
                                               bool_or(j.branch_id IN (SELECT b.id FROM br b)) AS shown
                                          FROM jl j WHERE j.account = 'inter_branch_clearing' GROUP BY 1) n
                                 WHERE n.shown OR n.amount <> 0), '[]'::jsonb),
      -- G-Q4 U1–U4 exception counts per branch (the 0124 hand-over rule; never valued on either side)
      'handover', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', h.branch_id, 'fractional', h.fractional, 'unlinked', h.unlinked) ORDER BY h.branch_id)
                              FROM (SELECT d.branch_id, count(*) FILTER (WHERE q.n <> trunc(q.n)) AS fractional,
                                           count(*) FILTER (WHERE q.n = trunc(q.n)) AS unlinked
                                      FROM public.dispensings d LEFT JOIN public.selection_items si ON si.tenant_id = d.tenant_id AND si.id = d.selection_item_id -- 0642: a medicine too
                                     CROSS JOIN LATERAL (SELECT coalesce(si.quantity, d.quantity) AS n) q
                                     WHERE d.tenant_id = t AND d.state = 'handed' AND d.handed_at >= v_lo AND d.handed_at < v_hi AND d.branch_id IN (SELECT b.id FROM br b)
                                       AND public.tax_local_date(d.tenant_id, d.handed_at, d.branch_id) BETWEEN p_from AND p_to
                                       AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                                        WHERE l.tenant_id = d.tenant_id AND l.selection_item_id = d.selection_item_id AND i.state = 'issued')
                                       AND NOT EXISTS (SELECT 1 FROM public.handover_settlements s WHERE s.tenant_id = d.tenant_id AND s.dispensing_id = d.id AND s.state = 'posted')
                                       AND public.handover_open(d.tenant_id, d.id) -- 0270: as ledger_handover_exceptions since 0256
                                     GROUP BY d.branch_id) h), '[]'::jsonb),
      -- 0622: treatments given in the period that no bill paid (a treatment of an earlier visit's bill that could not be told, or never billed): a count and their days, no value
      'unbilled', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', u.branch_id, 'treatments', u.n, 'days', u.days) ORDER BY u.branch_id)
                              FROM (SELECT e.branch_id, count(*) AS n, jsonb_agg(DISTINCT e.day) AS days FROM public.treatments_unbilled(t, p_from, p_to) e
                                     WHERE e.branch_id IN (SELECT b.id FROM br b) GROUP BY e.branch_id
                                   ) u), '[]'::jsonb),
      -- refunds from before the split that covered a unit given and one not given: revenue went down too far, the rest still stands as money for work to do
      'unsplit', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', u.branch_id, 'refunds', u.n, 'amount', u.amount, 'days', u.days) ORDER BY u.branch_id)
                             FROM (SELECT e.branch_id, count(*) AS n, sum(e.amount)::bigint AS amount, jsonb_agg(DISTINCT e.day) AS days FROM public.refunds_unsplit(t, p_from, p_to) e
                                    WHERE e.branch_id IN (SELECT b.id FROM br b) GROUP BY e.branch_id) u), '[]'::jsonb),
      'unavailable', '[]'::jsonb));
END
$function$;
