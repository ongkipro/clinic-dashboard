-- 0585_running_month_checked: rbooks
-- Tutup Bulan (AU-money-25): the month that is still running can be checked, so its open work is found before the last day. Two keys more: `running` and `today`.
-- The lock does not change: ledger_period_lock refuses a month that is not over (period_open).
CREATE OR REPLACE FUNCTION public.ledger_close_check(p_period text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance']);
  v_from date; v_end date; v_cut timestamptz;
  v_desk jsonb; v_batches jsonb; v_bank jsonb; v_hand jsonb;
  v_receipts jsonb := '[]'::jsonb;
  b record; o jsonb;
BEGIN
  IF coalesce(p_period, '') !~ '^2[0-9]{3}-(0[1-9]|1[0-2])$' OR p_period > to_char(public.tax_local_date(a.tenant_id, clock_timestamp(), NULL), 'YYYY-MM') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  v_from := to_date(p_period || '-01', 'YYYY-MM-DD');
  v_end := (v_from + interval '1 month - 1 day')::date;
  v_cut := (public.commission_period(a.tenant_id, p_period)).period_end;
  v_desk := public.gateway_settlement_desk(v_from, v_end, NULL) -> 'open';
  v_batches := public.commission_batches_list();
  v_bank := public.bank_compare(p_period);
  v_hand := public.ledger_handover_exceptions(v_from, v_end, NULL);
  FOR b IN SELECT x.id, x.name FROM public.branches x WHERE x.tenant_id = a.tenant_id ORDER BY x.name, x.id LOOP
    o := public.payable_overview(b.id) -> 'uninvoiced';
    v_receipts := v_receipts || coalesce((
      SELECT jsonb_build_array(jsonb_build_object('branch_id', b.id, 'branch', b.name, 'count', count(*), 'amount', sum((u ->> 'grni')::bigint), 'listed', jsonb_array_length(o)))
        FROM jsonb_array_elements(o) u WHERE public.tax_local_date(a.tenant_id, (u ->> 'received_at')::timestamptz, b.id) <= v_end HAVING count(*) > 0), '[]'::jsonb);
  END LOOP;
  RETURN jsonb_build_object('role', a.role, 'period', p_period, 'today', public.tax_local_date(a.tenant_id, clock_timestamp(), NULL), 'running', p_period = to_char(public.tax_local_date(a.tenant_id, clock_timestamp(), NULL), 'YYYY-MM'),
    'status', public.ledger_status_json(a.tenant_id), 'blockers', to_jsonb(public.ledger_close_blockers()),
    'before_start', coalesce(p_period < to_char(public.ledger_starts_on(a.tenant_id), 'YYYY-MM'), false),
    'locked', (SELECT jsonb_build_object('at', x.locked_at, 'by', st.display_name) FROM public.ledger_periods x LEFT JOIN public.staff st ON st.tenant_id = x.tenant_id AND st.id = x.locked_by
                WHERE x.tenant_id = a.tenant_id AND x.period = p_period),
    'waiting', public.ledger_waiting(a.tenant_id, v_end),
    -- an imported opening balance stops every lock until it is posted, whatever its day (0141)
    'import_waiting', EXISTS (SELECT 1 FROM public.domain_events de LEFT JOIN public.event_receipts er ON er.tenant_id = de.tenant_id AND er.event_id = de.id AND er.consumer = 'ledger.posting'
                               WHERE de.tenant_id = a.tenant_id AND de.type IN ('OpeningImportApplied','OpeningImportReversed') AND (er.id IS NULL OR er.done_at IS NULL)),
    'shifts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'branch', br.name, 'cashier', st.display_name, 'state', s.state, 'day', public.tax_local_date(s.tenant_id, s.opened_at, s.branch_id)) ORDER BY s.opened_at, s.id)
                 FROM public.ledger_unsettled_shifts(a.tenant_id, v_end) s JOIN public.branches br ON br.tenant_id = s.tenant_id AND br.id = s.branch_id
                 JOIN public.staff st ON st.tenant_id = s.tenant_id AND st.id = s.cashier_id), '[]'::jsonb),
    'petty', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', c.branch_id, 'branch', br.name, 'day', public.tax_local_date(c.tenant_id, c.counted_at, c.branch_id)) ORDER BY br.name, c.id)
                 FROM public.petty_cash_counts c JOIN public.branches br ON br.tenant_id = c.tenant_id AND br.id = c.branch_id
                WHERE c.tenant_id = a.tenant_id AND c.state = 'pending' AND public.tax_local_date(c.tenant_id, c.counted_at, c.branch_id) <= v_end), '[]'::jsonb),
    -- a payout pays the oldest payments first, so what the month still waits for is its payments less every payout recorded until today
    'payouts', coalesce((SELECT jsonb_agg(jsonb_build_object('branch', br.name, 'method', q.method, 'amount', least(q.month, q.listed), 'listed', q.listed) ORDER BY br.name, q.method) FROM (
        SELECT (d ->> 'branch_id')::uuid AS branch_id, d ->> 'method' AS method, (d ->> 'amount')::bigint AS listed,
               coalesce((SELECT sum(y.amount) FROM public.payments_now y WHERE y.tenant_id = a.tenant_id AND NOT y.is_simulated AND y.branch_id = (d ->> 'branch_id')::uuid AND y.method = d ->> 'method'
                           AND public.tax_local_date(y.tenant_id, y.received_at, y.branch_id) <= v_end), 0)
             - coalesce((SELECT sum(z.amount) FROM public.booking_deposits z WHERE z.tenant_id = a.tenant_id AND z.state = 'refunded' AND z.refund_method = 'edc' AND d ->> 'method' = 'edc'
                           AND z.branch_id = (d ->> 'branch_id')::uuid AND public.tax_local_date(z.tenant_id, z.decided_at, z.branch_id) <= v_end), 0)
             - coalesce((SELECT sum(g.gross) FROM public.gateway_settlements_now g WHERE g.tenant_id = a.tenant_id AND g.branch_id = (d ->> 'branch_id')::uuid AND g.method = d ->> 'method'), 0) AS month
          FROM jsonb_array_elements(v_desk) d) q
        JOIN public.branches br ON br.tenant_id = a.tenant_id AND br.id = q.branch_id WHERE q.month > 0), '[]'::jsonb),
    'receipts', v_receipts,
    'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x -> 'id', 'period', x -> 'period', 'state', x -> 'state', 'net_payable', x -> 'net_payable', 'pay_on', x -> 'pay_on') ORDER BY x ->> 'period')
                 FROM jsonb_array_elements(v_batches -> 'batches') x WHERE x ->> 'state' <> 'paid' AND x ->> 'period' <= p_period), '[]'::jsonb),
    -- commission in no batch, while the month has none yet: what the month's batch would take (commission_batch_candidates), beside what Rekap Komisi shows
    'unbatched', CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(v_batches -> 'batches') x WHERE x ->> 'period' = p_period) THEN 0 ELSE
        coalesce((SELECT sum(e.amount) FROM public.commission_entitlements e WHERE e.tenant_id = a.tenant_id AND e.accrued_at < v_cut
                    AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = e.tenant_id AND i.entitlement_id = e.id)), 0)
      + coalesce((SELECT sum(x.amount) FROM public.commission_adjustments x JOIN public.commission_entitlements e ON e.tenant_id = x.tenant_id AND e.id = x.entitlement_id
                   WHERE x.tenant_id = a.tenant_id AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = x.tenant_id AND i.adjustment_id = x.id)
                     AND CASE WHEN EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = e.tenant_id AND i.entitlement_id = e.id) THEN x.adjusted_at ELSE e.accrued_at END < v_cut), 0) END,
    'unbatched_listed', (v_batches -> 'unbatched' ->> 'gross')::bigint + (v_batches -> 'unbatched' ->> 'adjustments')::bigint,
    'handovers', (v_hand ->> 'fractional')::integer + (v_hand ->> 'unlinked')::integer,
    'bank', jsonb_build_object('accounts', jsonb_array_length(v_bank -> 'accounts'),
      'missing', (SELECT count(*) FROM jsonb_array_elements(v_bank -> 'accounts') x WHERE x ->> 'balance' IS NULL), 'difference', v_bank -> 'difference'));
END
$function$;
