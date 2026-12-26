-- 0286_ledger_month_close: c-led-3 (GAPS N10 point 4, Tutup Bulan). Expand-only: two readers inside the database, one reader for finance and the owner, and one
-- more refusal in the month lock. No row changes; a month locked before this migration stays as it is.
-- What stops a lock. PROVISIONAL (owner question 65, the accountant confirms): open shifts and waiting postings. Without 'open_shifts' in this list an open shift
-- only warns, as rulebook 77 says; waiting postings always stop it.
CREATE FUNCTION public.ledger_close_blockers() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT ARRAY['open_shifts','postings_waiting'] $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_close_blockers() FROM PUBLIC;--> statement-breakpoint
-- The shifts of the days up to p_through whose cash is not settled: open (nobody counted yet), or counted with a difference nobody approved. The day is the
-- branch's own: the opening day of an open shift, the closing day (on which the difference is booked) of a counted one.
CREATE FUNCTION public.ledger_unsettled_shifts(p_tenant uuid, p_through date) RETURNS SETOF public.cash_shifts
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT s.* FROM public.cash_shifts s
   WHERE s.tenant_id = p_tenant AND s.state <> 'closed' AND public.tax_local_date(s.tenant_id, coalesce(s.closed_at, s.opened_at), s.branch_id) <= p_through
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_unsettled_shifts(uuid, date) FROM PUBLIC;--> statement-breakpoint
-- What is still open for a month that is over. The figures come from the readers of the pages behind them, so both say the same; where such a page also shows
-- what came after the month, 'listed' is what it shows.
CREATE FUNCTION public.ledger_close_check(p_period text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance']);
  v_from date; v_end date;
  v_desk jsonb; v_batches jsonb; v_bank jsonb; v_hand jsonb;
  v_receipts jsonb := '[]'::jsonb;
  b record; o jsonb;
BEGIN
  IF coalesce(p_period, '') !~ '^2[0-9]{3}-(0[1-9]|1[0-2])$' OR p_period >= to_char(public.tax_local_date(a.tenant_id, clock_timestamp(), NULL), 'YYYY-MM') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  v_from := to_date(p_period || '-01', 'YYYY-MM-DD');
  v_end := (v_from + interval '1 month - 1 day')::date;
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
  RETURN jsonb_build_object('role', a.role, 'period', p_period, 'status', public.ledger_status_json(a.tenant_id), 'blockers', to_jsonb(public.ledger_close_blockers()),
    'before_start', coalesce(p_period < to_char(public.ledger_starts_on(a.tenant_id), 'YYYY-MM'), false),
    'locked', (SELECT jsonb_build_object('at', x.locked_at, 'by', st.display_name) FROM public.ledger_periods x LEFT JOIN public.staff st ON st.tenant_id = x.tenant_id AND st.id = x.locked_by
                WHERE x.tenant_id = a.tenant_id AND x.period = p_period),
    'waiting', public.ledger_waiting(a.tenant_id, v_end),
    -- an imported opening balance stops every lock until it is posted, whatever its day (0141)
    'import_waiting', EXISTS (SELECT 1 FROM public.domain_events de LEFT JOIN public.event_receipts er ON er.tenant_id = de.tenant_id AND er.event_id = de.id AND er.consumer = 'ledger.posting'
                               WHERE de.tenant_id = a.tenant_id AND de.type IN ('OpeningImportApplied','OpeningImportReversed') AND (er.id IS NULL OR er.done_at IS NULL)),
    'shifts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'branch', br.name, 'cashier', st.display_name, 'state', s.state, 'opened_at', s.opened_at) ORDER BY s.opened_at, s.id)
                 FROM public.ledger_unsettled_shifts(a.tenant_id, v_end) s JOIN public.branches br ON br.tenant_id = s.tenant_id AND br.id = s.branch_id
                 JOIN public.staff st ON st.tenant_id = s.tenant_id AND st.id = s.cashier_id), '[]'::jsonb),
    'petty', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', c.branch_id, 'branch', br.name, 'counted_at', c.counted_at) ORDER BY br.name, c.id)
                 FROM public.petty_cash_counts c JOIN public.branches br ON br.tenant_id = c.tenant_id AND br.id = c.branch_id
                WHERE c.tenant_id = a.tenant_id AND c.state = 'pending' AND public.tax_local_date(c.tenant_id, c.counted_at, c.branch_id) <= v_end), '[]'::jsonb),
    -- a payout pays the oldest payments first, so what the month still waits for is its payments less every payout recorded until today
    'payouts', coalesce((SELECT jsonb_agg(jsonb_build_object('branch', br.name, 'method', q.method, 'amount', least(q.month, q.listed), 'listed', q.listed) ORDER BY br.name, q.method) FROM (
        SELECT (d ->> 'branch_id')::uuid AS branch_id, d ->> 'method' AS method, (d ->> 'amount')::bigint AS listed,
               coalesce((SELECT sum(y.amount) FROM public.payments y WHERE y.tenant_id = a.tenant_id AND NOT y.is_simulated AND y.branch_id = (d ->> 'branch_id')::uuid AND y.method = d ->> 'method'
                           AND public.tax_local_date(y.tenant_id, y.received_at, y.branch_id) <= v_end), 0)
             - coalesce((SELECT sum(z.amount) FROM public.booking_deposits z WHERE z.tenant_id = a.tenant_id AND z.state = 'refunded' AND z.refund_method = 'edc' AND d ->> 'method' = 'edc'
                           AND z.branch_id = (d ->> 'branch_id')::uuid AND public.tax_local_date(z.tenant_id, z.decided_at, z.branch_id) <= v_end), 0)
             - coalesce((SELECT sum(g.gross) FROM public.gateway_settlements g WHERE g.tenant_id = a.tenant_id AND g.branch_id = (d ->> 'branch_id')::uuid AND g.method = d ->> 'method'), 0) AS month
          FROM jsonb_array_elements(v_desk) d) q
        JOIN public.branches br ON br.tenant_id = a.tenant_id AND br.id = q.branch_id WHERE q.month > 0), '[]'::jsonb),
    'receipts', v_receipts,
    'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x -> 'id', 'period', x -> 'period', 'state', x -> 'state', 'net_payable', x -> 'net_payable', 'pay_on', x -> 'pay_on') ORDER BY x ->> 'period')
                 FROM jsonb_array_elements(v_batches -> 'batches') x WHERE x ->> 'state' <> 'paid' AND x ->> 'period' <= p_period), '[]'::jsonb),
    -- commission in no batch, while the month has none yet
    'unbatched', CASE WHEN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_batches -> 'batches') x WHERE x ->> 'period' = p_period)
                      THEN (v_batches -> 'unbatched' ->> 'gross')::bigint + (v_batches -> 'unbatched' ->> 'adjustments')::bigint ELSE 0 END,
    'handovers', (v_hand ->> 'fractional')::integer + (v_hand ->> 'unlinked')::integer,
    'bank', jsonb_build_object('accounts', jsonb_array_length(v_bank -> 'accounts'),
      'missing', (SELECT count(*) FROM jsonb_array_elements(v_bank -> 'accounts') x WHERE x ->> 'balance' IS NULL), 'difference', v_bank -> 'difference'));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_close_check(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ledger_close_check(text) TO clinic_app;--> statement-breakpoint
-- ledger_period_lock (from 0261_ledger_start.sql): an open shift of the month stops the lock
CREATE OR REPLACE FUNCTION public.ledger_period_lock(p_key text, p_period text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['finance']);
  v_id uuid;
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
    RAISE EXCEPTION 'ERR_POSTING_INCOMPLETE: pending opening import postings' USING ERRCODE = '55000';
  END IF;
  IF p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR coalesce(p_period, '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  SELECT x.id INTO v_id FROM public.ledger_periods x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF p_period >= to_char(public.tax_local_date(a.tenant_id, clock_timestamp(), NULL), 'YYYY-MM') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: period_open' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_periods x WHERE x.tenant_id = a.tenant_id AND x.period = p_period) OR p_period < to_char(public.ledger_starts_on(a.tenant_id), 'YYYY-MM') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: period_locked' USING ERRCODE = '55000';
  END IF;
  -- 0286 (provisional): a shift nobody counted yet, unless ledger_close_blockers leaves it out
  IF 'open_shifts' = ANY (public.ledger_close_blockers())
     AND EXISTS (SELECT 1 FROM public.ledger_unsettled_shifts(a.tenant_id, (to_date(p_period || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date) s WHERE s.state = 'open') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: shifts_open' USING ERRCODE = '55000';
  END IF;
  -- rulebook 77: a posting of that month still waiting
  IF public.ledger_waiting(a.tenant_id, (to_date(p_period || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date) > 0 THEN
    RAISE EXCEPTION 'ERR_POSTING_INCOMPLETE: postings_waiting' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.ledger_periods (tenant_id, period, locked_by, command_key) VALUES (a.tenant_id, p_period, a.staff_id, p_key) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'ledger_period', v_id, 'success', 'period_locked');
  RETURN v_id;
END
$$;
