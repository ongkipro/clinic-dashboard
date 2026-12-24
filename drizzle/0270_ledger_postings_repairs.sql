-- 0270_ledger_postings_repairs: c-led-1 (review of 0256 and 0261). Expand-only: five functions replaced, one repair of rows; no posted journal changes.
-- ledger_rule_deposit (from 0256_ledger_postings.sql): a DP paid from the balance passes through money between branches, as a bill does
CREATE OR REPLACE FUNCTION public.ledger_rule_deposit(p_tenant uuid, p_deposit uuid, p_kind text, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  d public.booking_deposits;
  v_net bigint;
  v_line_vat bigint;
BEGIN
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = p_tenant AND x.id = p_deposit;
  IF d.id IS NULL THEN
    RETURN NULL;
  END IF;
  v_net := d.amount - d.vat_amount;
  IF p_kind = 'received' THEN
    IF d.method = 'balance' THEN -- 0270 (rulebook 75): the balance may have been paid in at another branch
      PERFORM public.ledger_rule_balance_crossed(p_tenant, (SELECT b.id FROM public.payment_allocations al JOIN public.balance_entries b ON b.tenant_id = al.tenant_id AND b.payment_id = al.payment_id
                                                             WHERE al.tenant_id = p_tenant AND al.booking_deposit_id = d.id AND b.kind = 'use'), p_event);
    END IF;
    RETURN public.ledger_post(p_tenant, 'auto', 'deposit_received:' || d.id, 'BookingDepositReceived', 'booking_deposit', d.id, p_event,
      public.tax_local_date(p_tenant, d.received_at, d.branch_id),
      jsonb_build_array(public.jl(public.ledger_tender(d.method), d.branch_id, d.amount, 0), public.jl('liability_booking_dp', d.branch_id, 0, v_net),
                        public.jl('vat_payable', d.branch_id, 0, d.vat_amount)), NULL, NULL, NULL);
  ELSIF p_kind = 'applied' AND d.state = 'applied' THEN
    -- the DP's recognised VAT leaves the DP object (−V) and the line takes v ≤ V (S6); any excess V − v is reversed here
    v_line_vat := coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.object_kind = 'line' AND v.cause = 'deposit_apply' AND v.source_id = d.id), 0);
    RETURN public.ledger_post(p_tenant, 'auto', 'deposit_applied:' || d.id, 'BookingDepositApplied', 'booking_deposit', d.id, p_event,
      public.tax_local_date(p_tenant, d.decided_at, d.branch_id),
      jsonb_build_array(public.jl('liability_booking_dp', d.branch_id, v_net, 0), public.jl('vat_payable', d.branch_id, d.vat_amount - v_line_vat, 0),
                        public.jl('liability_paid_not_delivered', d.branch_id, 0, d.amount - v_line_vat)), NULL, NULL, NULL);
  ELSIF p_kind = 'forfeited' AND d.state = 'forfeited' THEN
    RETURN public.ledger_post(p_tenant, 'auto', 'deposit_forfeited:' || d.id, 'BookingDepositForfeited', 'booking_deposit', d.id, p_event,
      public.tax_local_date(p_tenant, d.decided_at, d.branch_id),
      CASE WHEN public.tax_local_date(p_tenant, d.decided_at, d.branch_id) >= public.ledger_rule_since('deposit_forfeit_net')
        -- the VAT recorded at the payment stays payable (rulebook 19); before that day the whole amount was income
        THEN jsonb_build_array(public.jl('liability_booking_dp', d.branch_id, v_net, 0), public.jl('other_income', d.branch_id, 0, v_net))
        ELSE jsonb_build_array(public.jl('liability_booking_dp', d.branch_id, v_net, 0), public.jl('vat_payable', d.branch_id, d.vat_amount, 0),
                               public.jl('other_income', d.branch_id, 0, d.amount)) END, 'PENDING A-10 / Q-05 (draft)', NULL, NULL);
  ELSIF p_kind = 'refunded' AND d.state = 'refunded' THEN
    RETURN public.ledger_post(p_tenant, 'auto', 'deposit_refunded:' || d.id, 'BookingDepositRefunded', 'booking_deposit', d.id, p_event,
      public.tax_local_date(p_tenant, d.decided_at, d.branch_id),
      jsonb_build_array(public.jl('liability_booking_dp', d.branch_id, v_net, 0), public.jl('vat_payable', d.branch_id, d.vat_amount, 0),
                        public.jl(public.ledger_tender(d.refund_method), d.branch_id, 0, d.amount)), NULL, NULL, NULL);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
-- ledger_rule_supplier_credit_note (from 0256_ledger_postings.sql)
CREATE OR REPLACE FUNCTION public.ledger_rule_supplier_credit_note(p_tenant uuid, p_note uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  n public.supplier_credit_notes;
  e public.supplier_credit_expectations;
  v_day date;
  v_loss bigint := 0;
  v_held bigint := 0;
  v_diff bigint;
BEGIN
  SELECT * INTO n FROM public.supplier_credit_notes x WHERE x.tenant_id = p_tenant AND x.id = p_note;
  v_day := public.tax_local_date(p_tenant, n.recorded_at, n.branch_id);
  IF n.id IS NULL OR v_day < public.ledger_rule_since('supplier_credit') THEN
    RETURN NULL;
  END IF;
  IF n.return_id IS NOT NULL THEN
    PERFORM public.ledger_rule_supplier_returned(p_tenant, n.return_id, NULL); -- the debt first
    SELECT * INTO e FROM public.supplier_credit_expectations x WHERE x.tenant_id = p_tenant AND x.return_id = n.return_id;
    -- 0270: a return given up before 0256 has no loss journal, so its goods still stand as a debt and the note settles that. Once the books started
    -- officially, that debt was cleared by hand before the start (ledger_opening_differences), so the note takes a loss back there too.
    IF e.state = 'written_off' AND e.closed_at <= n.recorded_at
       AND (EXISTS (SELECT 1 FROM public.domain_events v WHERE v.tenant_id = p_tenant AND v.type = 'SupplierCreditWrittenOff' AND v.aggregate_kind = 'supplier_return' AND v.aggregate_id = e.return_id)
            OR EXISTS (SELECT 1 FROM public.ledger_activations x WHERE x.tenant_id = p_tenant AND x.starts_on IS NOT NULL AND e.closed_at <= x.activated_at)) THEN
      v_loss := least(n.amount, e.amount);
    ELSE
      v_held := e.amount;
    END IF;
  END IF;
  v_diff := n.amount - v_held - v_loss; -- above 0: the supplier credits more than the goods stood for
  RETURN public.ledger_post(p_tenant, 'auto', 'supplier_credit_noted:' || n.id, 'SupplierCreditNoteRecorded', 'supplier_credit_note', n.id, p_event, v_day,
    jsonb_build_array(public.jl('supplier_receivable', n.branch_id, greatest(n.amount - v_held, 0), greatest(v_held - n.amount, 0)),
                      public.jl('bad_debt_expense', n.branch_id, 0, v_loss),
                      public.jl('purchase_price_variance', n.branch_id, greatest(-v_diff, 0), greatest(v_diff, 0))), NULL, NULL, NULL);
END
$$;--> statement-breakpoint
-- recon_report (from 0187_dashboard_windows.sql): a hand-over finance settled, or one inside a package or a treatment, is no exception any more
CREATE OR REPLACE FUNCTION public.recon_report(p_from date, p_to date, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']);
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
      -- receivables: created (+), collected (−, its payment), written off (−)
      SELECT 'receivables', 'receivable', rv.id, rv.id::text, public.tax_local_date(t, rv.created_at, rv.branch_id), rv.branch_id, rv.amount
        FROM public.receivables rv WHERE rv.tenant_id = t AND rv.created_at >= v_lo AND rv.created_at < v_hi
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
      SELECT e.id AS entry_id, coalesce(o.source_kind, e.source_kind) AS source_kind, coalesce(o.source_id, e.source_id) AS source_id,
             e.business_date, e.period, e.original_period, l.branch_id, c.key AS account, l.debit, l.credit
        FROM public.journal_entries e JOIN public.journal_lines l ON l.tenant_id = e.tenant_id AND l.entry_id = e.id
        JOIN public.ledger_accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id
        LEFT JOIN public.journal_entries o ON o.tenant_id = e.tenant_id AND o.id = e.reverses_entry_id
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
      UNION ALL
      -- a consultation fee posts on its invoice line (ConsultationFeeCharged); the operational fact is the fee
      SELECT 'k2', CASE WHEN s.source_kind = 'invoice_line' THEN 'consultation_fee' ELSE s.source_kind END,
             CASE WHEN s.source_kind = 'invoice_line' THEN coalesce((SELECT f.id FROM public.consultation_fees f WHERE f.tenant_id = t AND f.fee_line_id = s.source_id), s.source_id)
                  ELSE s.source_id END,
             s.entry_id, s.business_date, s.period, s.original_period, s.branch_id, s.credit - s.debit
        FROM src s WHERE s.account IN ('revenue_treatment','revenue_product','revenue_consultation')
         -- the K2 sources (performance, redemption, hand-over, consultation fee); revenue from balance moves (a delivered refund) is not a K2 fact
         AND s.source_kind IN ('treatment_execution','package_session','dispensing','invoice_line')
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
                          WHEN 'TreatmentFinished' THEN 'treatment_execution' WHEN 'SessionRedeemed' THEN 'package_session' WHEN 'ProductHandedOver' THEN 'dispensing'
                          WHEN 'ConsultationFeeCharged' THEN 'consultation_fee' WHEN 'ReceivableCreated' THEN 'receivable' WHEN 'ReceivableWrittenOff' THEN 'write_off' END AS kind,
             CASE ev.type WHEN 'PaymentAllocated' THEN (ev.payload ->> 'payment_id')::uuid WHEN 'ReceivableCollected' THEN (ev.payload ->> 'payment_id')::uuid
                          WHEN 'BalanceToppedUp' THEN (SELECT al.payment_id FROM public.balance_entries b JOIN public.payment_allocations al
                                                         ON al.tenant_id = b.tenant_id AND al.top_up_id = b.source_id
                                                      WHERE b.tenant_id = t AND b.id = (ev.payload ->> 'entry_id')::uuid)
                          WHEN 'BookingDepositReceived' THEN (SELECT al.payment_id FROM public.payment_allocations al
                                                              WHERE al.tenant_id = t AND al.booking_deposit_id = (ev.payload ->> 'deposit_id')::uuid)
                          WHEN 'BookingDepositRefunded' THEN (ev.payload ->> 'deposit_id')::uuid WHEN 'RefundPaid' THEN (ev.payload ->> 'refund_id')::uuid
                          WHEN 'TreatmentFinished' THEN (ev.payload ->> 'execution_id')::uuid WHEN 'SessionRedeemed' THEN (ev.payload ->> 'session_id')::uuid
                          WHEN 'ProductHandedOver' THEN (ev.payload ->> 'dispensing_id')::uuid WHEN 'ReceivableCreated' THEN (ev.payload ->> 'receivable_id')::uuid
                          WHEN 'ReceivableWrittenOff' THEN (ev.payload ->> 'write_off_id')::uuid
                          WHEN 'ConsultationFeeCharged' THEN (SELECT f.id FROM public.consultation_fees f
                                                              WHERE f.tenant_id = t AND f.fee_line_id = (ev.payload ->> 'invoice_line_id')::uuid) END AS id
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
                              FROM (SELECT d.branch_id, count(*) FILTER (WHERE si.quantity <> trunc(si.quantity)) AS fractional,
                                           count(*) FILTER (WHERE si.quantity = trunc(si.quantity)) AS unlinked
                                      FROM public.dispensings d JOIN public.selection_items si ON si.tenant_id = d.tenant_id AND si.id = d.selection_item_id
                                     WHERE d.tenant_id = t AND d.state = 'handed' AND d.handed_at >= v_lo AND d.handed_at < v_hi AND d.branch_id IN (SELECT b.id FROM br b)
                                       AND public.tax_local_date(d.tenant_id, d.handed_at, d.branch_id) BETWEEN p_from AND p_to
                                       AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                                        WHERE l.tenant_id = d.tenant_id AND l.selection_item_id = d.selection_item_id AND i.state = 'issued')
                                       AND NOT EXISTS (SELECT 1 FROM public.handover_settlements s WHERE s.tenant_id = d.tenant_id AND s.dispensing_id = d.id AND s.state = 'posted')
                                       AND public.handover_open(d.tenant_id, d.id) -- 0270: as ledger_handover_exceptions since 0256
                                     GROUP BY d.branch_id) h), '[]'::jsonb),
      'unavailable', '[]'::jsonb));
END
$$;--> statement-breakpoint
-- tax_profile_get (from 0261_ledger_start.sql)
CREATE OR REPLACE FUNCTION public.tax_profile_get() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
    'npwp', t.npwp, 'is_pkp', t.is_pkp, 'pkp_effective_from', t.pkp_effective_from,
    'pkp_now', public.tax_pkp_at(a.tenant_id, clock_timestamp(), NULL),
    'vat_gate_open', public.feature_gate_open('vat_on_invoices'),
    'can_change', a.role = 'owner',
    'turnover_12m', v_turnover, 'as_of', v_today,
    'warning', CASE WHEN t.is_pkp THEN 'none' WHEN v_turnover >= 4800000000 THEN 'over' WHEN v_turnover >= 4000000000 THEN 'near' ELSE 'none' END,
    -- 0261 (rulebook 95): the duty follows the book year; the 12-month figure warns earlier. Sales outside this software are only what finance added.
    'book_year', extract(year FROM v_today)::integer, 'turnover_year', v_year + coalesce(y.amount, 0),
    'turnover_opening', CASE WHEN y.id IS NOT NULL THEN jsonb_build_object('amount', y.amount, 'source', y.source_note, 'at', y.recorded_at,
                          'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = y.tenant_id AND s.id = y.recorded_by)) END,
    'data_since', (SELECT min(public.tax_local_date(i.tenant_id, i.issued_at, i.branch_id)) FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.issued_at IS NOT NULL),
    'year_over', NOT t.is_pkp AND v_year + coalesce(y.amount, 0) > 4800000000, 'can_add_turnover', a.role = 'finance',
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'npwp', c.npwp, 'is_pkp', c.is_pkp, 'pkp_effective_from', c.pkp_effective_from,
                                   'reason', c.reason, 'changed_at', c.changed_at, 'changed_by', s.display_name) ORDER BY c.changed_at DESC, c.id DESC)
                           FROM (SELECT * FROM public.tax_profile_changes x WHERE x.tenant_id = a.tenant_id ORDER BY x.changed_at DESC, x.id DESC LIMIT 50) c
                           JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.changed_by), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- ledger_journal_export (from 0269_commission_recovery.sql): an official journal stays in the file whatever map it was booked with; a later map can not drop it silently
CREATE OR REPLACE FUNCTION public.ledger_journal_export(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['finance']);
  s public.ledger_activations;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ledger_period:' || a.tenant_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.domain_events de
      LEFT JOIN public.event_receipts er
        ON er.tenant_id = de.tenant_id AND er.event_id = de.id AND er.consumer = 'ledger.posting'
     WHERE de.tenant_id = a.tenant_id
       AND de.type IN ('OpeningImportApplied', 'OpeningImportReversed')
       AND (er.id IS NULL OR er.done_at IS NULL)
  ) THEN
    PERFORM public.audit_append('export', 'journal', NULL, 'denied', 'posting_incomplete');
    RETURN jsonb_build_object('refused', 'posting_incomplete');
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  -- a refusal RETURNS its reason (no raise) so the denied audit row commits with it
  PERFORM public.feature_gate_lock('journal_export');
  IF NOT public.feature_gate_open('journal_export') THEN
    PERFORM public.audit_append('export', 'journal', NULL, 'denied', 'posting_map_unsigned');
    RETURN jsonb_build_object('refused', 'posting_map_unsigned');
  END IF;
  SELECT * INTO s FROM public.ledger_activations x WHERE x.tenant_id = a.tenant_id AND (x.starts_on IS NOT NULL OR x.map_version = public.ledger_map_version());
  IF s.id IS NULL OR p_to < s.starts_on THEN
    PERFORM public.audit_append('export', 'journal', NULL, 'denied', 'ledger_not_activated');
    RETURN jsonb_build_object('refused', 'ledger_not_activated');
  END IF;
  PERFORM public.audit_append('export', 'journal', NULL, 'success', 'journal_exported');
  RETURN jsonb_build_object('rows', coalesce((SELECT jsonb_agg(jsonb_build_object('date', public.ledger_booked_date(e.business_date, e.period, e.original_period), 'business_date', e.business_date, 'branch', b.code, 'account', c.key, 'debit', l.debit, 'credit', l.credit, 'reference', e.posting_key)
                                    ORDER BY public.ledger_booked_date(e.business_date, e.period, e.original_period), e.id, l.id)
                     FROM public.journal_entries e JOIN public.journal_lines l ON l.tenant_id = e.tenant_id AND l.entry_id = e.id
                     JOIN public.ledger_accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id
                     LEFT JOIN public.branches b ON b.tenant_id = l.tenant_id AND b.id = l.branch_id
                    WHERE e.tenant_id = a.tenant_id AND public.ledger_booked_date(e.business_date, e.period, e.original_period) BETWEEN p_from AND p_to
                      AND (s.starts_on IS NULL OR public.ledger_official(e, s.starts_on, s.activated_at))
                      AND (s.starts_on IS NOT NULL OR e.kind <> 'auto' OR e.map_version IN (public.ledger_map_version(), 'draft-11-2026-11-19', 'draft-11-2026-11-26-t128', 'draft-11-2026-12-24-p12'))), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- A supplier credit note taken back before 0256 left its return closed, so the right note could not be recorded and the return not be given up.
UPDATE public.supplier_credit_expectations e SET state = 'expected', credit_note_id = NULL, closed_by = NULL, closed_as = NULL, closed_at = NULL
 WHERE e.state = 'received' AND NOT EXISTS (SELECT 1 FROM public.supplier_credit_notes n WHERE n.tenant_id = e.tenant_id AND n.return_id = e.return_id AND n.state = 'live');
