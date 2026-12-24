-- 0251_transfer_difference_repairs: b-stock-3
-- Repairs of 0247 (P15), found by attack. Starts from the last bodies: transfer_decision_post and transfer_difference_decide (0247), branch_transfer_cancel (0078).
-- Grants, owner, security and search_path stay as they are (CREATE OR REPLACE).
-- 1. Goods that come back (found, released, cancelled) went into the depot named on the transfer even when it was closed in the meantime; stock then lay
--    in a depot no screen offers. They now go to the main depot of that branch.
-- 2. One manager could write off a toxin, a high-value item or a vial alone, and any number of small losses a month. The rules of stock_dispose now hold here too.
-- 3. The refusal of a release while the sender holds the batch has its own reason.
CREATE FUNCTION public.depot_open_or_default(p_tenant uuid, p_depot uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN d.active THEN d.id ELSE public.depot_default(d.tenant_id, d.branch_id) END FROM public.depots d WHERE d.tenant_id = p_tenant AND d.id = p_depot
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.depot_open_or_default(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.transfer_decision_post(d public.depot_transfer_decisions, p_by uuid, p_as text) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t public.depot_transfers;
  l public.depot_transfer_lines;
BEGIN
  SELECT * INTO t FROM public.depot_transfers x WHERE x.tenant_id = d.tenant_id AND x.id = d.transfer_id;
  SELECT x.* INTO l FROM public.depot_transfer_lines x JOIN public.depot_transfer_differences f ON f.tenant_id = x.tenant_id AND f.line_id = x.id WHERE f.tenant_id = d.tenant_id AND f.id = d.difference_id;
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id AND b.id IN (l.source_batch_id, l.destination_batch_id) ORDER BY b.id FOR UPDATE;
  IF d.found_to > 0 THEN
    IF EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id AND b.id = l.source_batch_id AND b.state <> 'active') THEN
      RAISE EXCEPTION 'ERR_STOCK_UNFIT: %', CASE d.kind WHEN 'release' THEN 'release_source_held' ELSE 'found_source_held' END USING ERRCODE = 'P0422';
    END IF;
    IF EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id AND b.id = l.destination_batch_id AND b.state = 'recalled') THEN
      RAISE EXCEPTION 'ERR_STOCK_UNFIT: recalled' USING ERRCODE = 'P0422';
    END IF;
    PERFORM public.stock_move_depot(d.tenant_id, l.destination_batch_id, public.depot_open_or_default(d.tenant_id, t.to_depot_id), 'transfer_in', d.found_to,
      CASE d.kind WHEN 'release' THEN 'Barang transfer ternyata baik' ELSE 'Barang transfer ditemukan' END, 'transfer_decision', d.id, p_by, p_as, 'in');
  END IF;
  IF d.found_from > 0 THEN
    PERFORM public.stock_move_depot(d.tenant_id, l.source_batch_id, public.depot_open_or_default(d.tenant_id, t.from_depot_id), 'transfer_in', d.found_from, 'Barang transfer ditemukan', 'transfer_decision', d.id, p_by, p_as, 'in');
  END IF;
  PERFORM public.audit_append('settings_change', 'depot_transfer', t.id, 'success', CASE WHEN d.lost > 0 THEN 'stock_transfer_loss' ELSE 'stock_transfer_found' END);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (t.from_branch_id, 'StockTransferred', 'depot_transfer', t.id, jsonb_build_object('transfer_id', t.id, 'kind', 'inter', 'state', 'decided', 'decision_id', d.id));
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.transfer_difference_decide(p_key text, p_difference uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['manager','owner'], 'operations', NULL);
  f public.depot_transfer_differences;
  t public.depot_transfers;
  d public.depot_transfer_decisions;
  s jsonb := public.setting_value_at('SET-43', NULL, clock_timestamp());
  o record;
  x record;
  v_from numeric := public.transfer_part_qty(p ->> 'found_from');
  v_to numeric := public.transfer_part_qty(p ->> 'found_to');
  v_lost numeric := public.transfer_part_qty(p ->> 'lost');
  v_event bigint;
  v_uncosted numeric;
  v_month bigint;
  v_marked boolean;
  v_level text := 'none';
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
BEGIN
  SELECT * INTO f FROM public.depot_transfer_differences y WHERE y.tenant_id = a.tenant_id AND y.id = p_difference;
  IF NOT FOUND OR a.role = 'manager' AND f.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: difference not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision_reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO t FROM public.depot_transfers y WHERE y.tenant_id = f.tenant_id AND y.id = f.transfer_id FOR UPDATE; -- one decision of a transfer at a time
  IF a.staff_id IN (t.created_by, t.closed_by) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: transfer_involved' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.depot_transfer_decisions y WHERE y.tenant_id = f.tenant_id AND y.difference_id = f.id AND y.state = 'pending_approval') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: decision_waiting' USING ERRCODE = '55000';
  END IF;
  IF f.kind = 'damaged' AND v_from + v_to > 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: damaged_not_found' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO o FROM public.transfer_difference_left(f);
  IF v_from + v_to + v_lost = 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision_empty' USING ERRCODE = '22023';
  END IF;
  IF v_from + v_to + v_lost > o.quantity THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: more_than_open' USING ERRCODE = '55000';
  END IF;
  IF v_lost > 0 THEN
    SELECT * INTO x FROM public.transfer_decision_values(f, v_from, v_to, v_lost);
    SELECT sum(y.value - coalesce(g.value, 0)) - x.from_value - x.to_value, sum(y.uncosted_qty - coalesce(g.uncosted, 0)) - x.from_uncosted - x.to_uncosted INTO v_event, v_uncosted
      FROM public.depot_transfer_differences y
      LEFT JOIN LATERAL (SELECT sum(z.found_from_value + z.found_to_value) AS value, sum(z.found_from_uncosted + z.found_to_uncosted) AS uncosted
                           FROM public.depot_transfer_decisions z WHERE z.tenant_id = y.tenant_id AND z.difference_id = y.id AND z.state = 'posted') g ON true
     WHERE y.tenant_id = f.tenant_id AND y.transfer_id = f.transfer_id;
    -- What the sending branch lost this month: transfers (counted by the day they were decided) and disposals, waiting ones included, as the monthly limit of stock_dispose (0217)
    v_month := coalesce((SELECT sum(z.lost_value) FROM public.depot_transfer_decisions z
                          WHERE z.tenant_id = f.tenant_id AND z.branch_id = f.branch_id AND z.lost > 0 AND z.state IN ('posted','pending_approval')
                            AND date_trunc('month', public.stock_local_date(f.tenant_id, f.branch_id, z.decided_at)) = date_trunc('month', public.stock_local_date(f.tenant_id, f.branch_id, clock_timestamp()))), 0)
             + coalesce((SELECT sum(z.value_rupiah) FROM public.stock_disposals z
                          WHERE z.tenant_id = f.tenant_id AND z.branch_id = f.branch_id AND z.state IN ('posted','pending_approval')
                            AND date_trunc('month', public.stock_local_date(f.tenant_id, f.branch_id, z.requested_at)) = date_trunc('month', public.stock_local_date(f.tenant_id, f.branch_id, clock_timestamp()))), 0);
    v_marked := EXISTS (SELECT 1 FROM public.depot_transfer_lines y JOIN public.stock_batches b ON b.tenant_id = y.tenant_id AND b.id = y.source_batch_id
                          JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
                         WHERE y.tenant_id = f.tenant_id AND y.id = f.line_id AND (i.vial_size IS NOT NULL OR i.high_value OR i.toxin));
    v_level := CASE WHEN f.special OR v_event >= (s ->> 'musnah_owner')::bigint THEN 'owner'
                    -- units without a known cost are never "below the limit" (as stock_dispose, 0147)
                    WHEN v_marked OR v_uncosted > 0 OR v_event >= (s ->> 'musnah_kedua_kejadian')::bigint OR v_month + x.lost_value >= (s ->> 'musnah_kedua_bulan')::bigint THEN 'second' ELSE 'none' END;
  END IF;
  IF v_level <> 'none' AND a.role <> 'owner' THEN
    v_approval := public.approval_request('transfer_loss', 'transfer_decision', v_id, btrim(p ->> 'reason'), f.branch_id, x.lost_value);
  END IF;
  d := public.transfer_decision_add(f, v_id, 'decide', v_from, v_to, v_lost, p ->> 'reason', v_level, v_approval, p_key, a.staff_id, a.role);
  IF v_approval IS NULL THEN
    PERFORM public.transfer_decision_post(d, a.staff_id, a.role);
  ELSE
    PERFORM public.audit_append('settings_change', 'depot_transfer', t.id, 'success', 'stock_transfer_loss_asked');
  END IF;
  RETURN jsonb_build_object('id', d.id, 'state', d.state, 'level', d.level);
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.branch_transfer_cancel(p_transfer uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', NULL);
  t public.depot_transfers;
  l record;
BEGIN
  SELECT * INTO t FROM public.depot_transfers x WHERE x.tenant_id = a.tenant_id AND x.id = p_transfer FOR UPDATE;
  IF NOT FOUND OR t.kind <> 'inter' OR a.role = 'pharmacist' AND t.from_branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: transfer not found' USING ERRCODE = 'P0002';
  END IF;
  IF t.state <> 'sent' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: transfer %', t.state USING ERRCODE = '55000';
  END IF;
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = t.tenant_id
     AND b.id IN (SELECT x.source_batch_id FROM public.depot_transfer_lines x WHERE x.tenant_id = t.tenant_id AND x.transfer_id = t.id) ORDER BY b.id FOR UPDATE;
  FOR l IN SELECT * FROM public.depot_transfer_lines x WHERE x.tenant_id = t.tenant_id AND x.transfer_id = t.id ORDER BY x.source_batch_id LOOP
    PERFORM public.stock_move_depot(t.tenant_id, l.source_batch_id, public.depot_open_or_default(t.tenant_id, t.from_depot_id), 'transfer_in', l.quantity, NULL, 'depot_transfer', t.id, a.staff_id, a.role, 'in');
  END LOOP;
  UPDATE public.depot_transfers SET state = 'cancelled', closed_by = a.staff_id, closed_as = a.role, closed_at = clock_timestamp()
   WHERE tenant_id = t.tenant_id AND id = t.id;
  PERFORM public.audit_append('settings_change', 'depot_transfer', t.id, 'success', 'stock_transfer_cancelled');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (t.from_branch_id, 'StockTransferred', 'depot_transfer', t.id, jsonb_build_object('transfer_id', t.id, 'kind', 'inter', 'state', 'cancelled'));
END
$$;
