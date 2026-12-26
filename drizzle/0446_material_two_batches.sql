-- 0446_material_two_batches: ugoods
-- GW-1: material_consume, from 0408. A filler or toxin partly used from two batches is written down in one go: several rows of one request line, each
-- with its own batch, so a recall finds the patient under every batch. Everything else is as it was; no table changes.
CREATE OR REPLACE FUNCTION public.material_consume(p_key text, p_request uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.material_actor(ARRAY['doctor','nurse','therapist']);
  r public.material_requests := public.material_request_locked(a.tenant_id, a.branch_id, p_request);
  v_id uuid;
  v_l record;
  v_al record;
  v_qty numeric;
  v_batches uuid[];
  v_takes numeric[];
  v_found boolean;
  v_at timestamptz;
  v_use text;
  v_open numeric;
  v_vial uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: consumption' USING ERRCODE = '22023';
  END IF;
  IF r.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: request %', r.state USING ERRCODE = '55000';
  END IF;
  IF p ? 'lines' THEN
    -- One line may be used from several batches: then every row names its batch, each batch once. The other rules are those of material_lines_checked.
    IF EXISTS (SELECT 1 FROM public.material_payload_lines(a.tenant_id, r.id, p -> 'lines') x
                WHERE x.request_line_id IS NULL OR x.quantity IS NULL OR scale(x.quantity) > 4 OR x.quantity > 1000000000 OR x.quantity < 0)
       OR EXISTS (SELECT 1 FROM public.material_payload_lines(a.tenant_id, r.id, p -> 'lines') x
                   GROUP BY x.request_line_id HAVING count(*) > 1 AND count(DISTINCT x.batch_id) < count(*)) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END IF;
  END IF;
  BEGIN
    INSERT INTO public.material_consumptions (tenant_id, branch_id, request_id, command_key, consumed_by, consumed_as)
    VALUES (a.tenant_id, r.branch_id, r.id, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    IF EXISTS (SELECT 1 FROM public.material_consumptions c WHERE c.tenant_id = a.tenant_id AND c.request_id = r.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the request was already consumed' USING ERRCODE = '55000';
    END IF;
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a consumption with this key exists' USING ERRCODE = '23505';
  END;
  FOR v_l IN SELECT * FROM public.material_request_lines y WHERE y.tenant_id = r.tenant_id AND y.request_id = r.id ORDER BY y.id LOOP
    v_found := false;
    IF p ? 'lines' THEN
      SELECT array_agg(z.batch_id ORDER BY z.batch_id), array_agg(z.quantity ORDER BY z.batch_id), sum(z.quantity) INTO v_batches, v_takes, v_qty
        FROM public.material_payload_lines(a.tenant_id, r.id, p -> 'lines') z WHERE z.request_line_id = v_l.id;
      v_found := v_takes IS NOT NULL;
    END IF;
    IF NOT v_found THEN
      v_qty := (SELECT coalesce(sum(g.free), 0) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id);
      v_batches := ARRAY[NULL::uuid];
      v_takes := ARRAY[v_qty];
    END IF;
    IF v_l.material_class = 'bulk' THEN
      IF v_batches[1] IS NOT NULL THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: a bulk line names no batch' USING ERRCODE = '22023';
      END IF;
      -- Impl review ce8d7903 P1: a bulk line handed to the room count must still hold its whole issue (no return or
      -- waste on it, pending or decided), and the estimate cannot exceed what is open on the line.
      IF v_qty > 0 AND (EXISTS (SELECT 1 FROM public.material_return_lines r0 WHERE r0.tenant_id = a.tenant_id AND r0.request_line_id = v_l.id)
                        OR EXISTS (SELECT 1 FROM public.material_waste_lines w0 WHERE w0.tenant_id = a.tenant_id AND w0.request_line_id = v_l.id)) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a returned or wasted bulk line cannot be consumed' USING ERRCODE = '55000';
      END IF;
      IF v_qty > (SELECT coalesce(sum(g.free), 0) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id) THEN
        RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: more than was issued and is still open on the line' USING ERRCODE = 'P0422';
      END IF;
      INSERT INTO public.material_consumption_lines (tenant_id, branch_id, request_id, consumption_id, request_line_id, item_id, batch_id, quantity, class_used, estimated)
      VALUES (a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, NULL, v_qty, 'bulk', true);
    ELSIF v_qty = 0 THEN
      INSERT INTO public.material_consumption_lines (tenant_id, branch_id, request_id, consumption_id, request_line_id, item_id, batch_id, quantity, class_used, estimated)
      VALUES (a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, NULL, 0, v_l.material_class, false);
    ELSE
      IF v_l.material_class = 'precise' AND v_batches[1] IS NULL AND (SELECT count(*) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id AND g.free > 0) > 1
         AND v_qty <> (SELECT sum(g.free) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: a precise line names its batch' USING ERRCODE = '22023';
      END IF;
      FOR i IN 1 .. cardinality(v_takes) LOOP
        FOR v_al IN SELECT * FROM public.material_allocate(a.tenant_id, r.id, v_l.id, v_batches[i], v_takes[i]) LOOP
          INSERT INTO public.material_consumption_lines (tenant_id, branch_id, request_id, consumption_id, request_line_id, item_id, batch_id, quantity, class_used, estimated)
          VALUES (a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, v_al.batch_id, v_al.take, v_l.material_class, false);
        END LOOP;
      END LOOP;
    END IF;
  END LOOP;
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = a.tenant_id
     AND b.id IN (SELECT c.batch_id FROM public.material_consumption_lines c WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id) ORDER BY b.id FOR UPDATE;
  PERFORM 1 FROM public.batch_holdings h WHERE h.tenant_id = a.tenant_id AND h.depot_id = r.room_depot_id
     AND h.batch_id IN (SELECT c.batch_id FROM public.material_consumption_lines c WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id) ORDER BY h.id FOR UPDATE;
  -- 0190: what is used beyond the sealed stock came from the open vial, which must have been within its use-by when the treatment started.
  -- A vial whose disposal waits is refused by material_vial_take; its decision cannot commit in between (tenant_actor_lock: one command per
  -- tenant at a time).
  v_at := coalesce((SELECT max(x.started_at) FROM public.treatment_executions x WHERE x.tenant_id = r.tenant_id AND x.visit_id = r.visit_id
                       AND (x.material_request_id = r.id OR x.plan_item_id = r.plan_item_id)),
                   (SELECT c.consumed_at FROM public.material_consumptions c WHERE c.tenant_id = a.tenant_id AND c.id = v_id));
  IF EXISTS (SELECT 1 FROM (SELECT c.batch_id, sum(c.quantity) q FROM public.material_consumption_lines c
                             WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id IS NOT NULL GROUP BY c.batch_id) c
               JOIN public.opened_vials v ON v.tenant_id = a.tenant_id AND v.batch_id = c.batch_id AND v.depot_id = r.room_depot_id AND v.state = 'open'
               JOIN public.batch_holdings h ON h.tenant_id = v.tenant_id AND h.batch_id = v.batch_id AND h.depot_id = v.depot_id
              WHERE v.use_by <= v_at AND h.quantity >= c.q AND h.quantity - v.remaining < c.q
                AND NOT EXISTS (SELECT 1 FROM public.stock_disposals d WHERE d.tenant_id = v.tenant_id AND d.vial_id = v.id AND d.state = 'pending_approval')) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: vial_lapsed' USING ERRCODE = 'P0422';
  END IF;
  -- 0217 (STOCK-07): this use takes from an opened vial (material_vial_take empties the open vial first) that another patient already had.
  v_use := (SELECT max(s.patient_use) FROM public.material_vial_shared(a.tenant_id, r.id) s
             WHERE NOT (s.patient_use = 'one' AND s.reason)
               AND EXISTS (SELECT 1 FROM public.material_consumption_lines c WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id = s.batch_id AND c.quantity > 0));
  IF v_use IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: %', CASE v_use WHEN 'tool' THEN 'tool_second_patient' ELSE 'vial_second_patient' END USING ERRCODE = 'P0422';
  END IF;
  FOR v_al IN SELECT c.batch_id, sum(c.quantity) q FROM public.material_consumption_lines c
             WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id IS NOT NULL GROUP BY c.batch_id ORDER BY c.batch_id LOOP
    v_vial := NULL;
    SELECT v.id, v.remaining INTO v_vial, v_open FROM public.opened_vials v WHERE v.tenant_id = a.tenant_id AND v.batch_id = v_al.batch_id AND v.depot_id = r.room_depot_id AND v.state = 'open';
    PERFORM public.material_vial_take(a.tenant_id, v_al.batch_id, r.room_depot_id, v_al.q);
    v_open := CASE WHEN v_vial IS NULL THEN 0 ELSE v_open - (SELECT v.remaining FROM public.opened_vials v WHERE v.tenant_id = a.tenant_id AND v.id = v_vial) END;
    PERFORM public.stock_move_depot(a.tenant_id, v_al.batch_id, r.room_depot_id, 'consume', -v_al.q, NULL, 'material_consumption', v_id, a.staff_id, a.role, NULL);
    PERFORM public.material_vial_opened(a.tenant_id, v_al.batch_id, r.room_depot_id, v_al.q - v_open, v_at, a.staff_id, a.role);
  END LOOP;
  PERFORM public.material_request_settle(a.tenant_id, r.id);
  PERFORM public.audit_append('settings_change', 'material_request', r.id, 'success', 'material_consumed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (r.branch_id, 'StockConsumed', 'material_request', r.id, jsonb_build_object('request_id', r.id, 'consumption_id', v_id));
  RETURN v_id;
END
$function$;
