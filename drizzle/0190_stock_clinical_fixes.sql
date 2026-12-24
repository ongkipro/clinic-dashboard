-- HYG-AUDIT-116 (stock and clinical fixes of the 2026-12-23 system review). Re-creates existing functions from their newest bodies;
-- signatures, volatility, SECURITY DEFINER, search_path, grants, locks and the tenant / role / branch checks are unchanged (CREATE OR
-- REPLACE keeps the ACL; the REVOKE / GRANT lines restate it). One nullable column (item 4); no other table, policy or data change.
--   1. branch_transfer_receive (0078): a batch held at the sending branch (recalled, quarantined, temperature excursion) while part of
--      it was in transit arrived as active, usable stock. The source batches are now locked with the destination ones, in id order, and a
--      held one refuses the receipt (ERR_STOCK_UNFIT, reason source_held). The sender cancels: the units return to the held batch.
--   2. material_vial_take (0165) and material_consume (0080): using fresh stock beside an opened vial past its use-by ran the vial down,
--      so its expired remainder became sealed, fit stock. A lapsed vial is now taken from last: the sealed part goes first and only what it
--      cannot cover leaves the vial. The room's waste cannot say which part it means, so it counts as sealed stock while there is any;
--      the remainder itself leaves through Buang Sisa Vial (stock_vial_dispose). A consumption the sealed part cannot cover is refused
--      (CLIN-019; ERR_STOCK_UNFIT: vial_lapsed) when the vial was already past its use-by as the treatment started (now, when no
--      treatment is linked): a vial that lapses during the treatment does not block recording what was used from it.
--   3. clinical_request_create, clinical_request_decide, clinical_request_options (0076): a plan change or substitution on an item with
--      an execution on this visit put a fresh item in its place, startable again on the visit's paid bill (DEC-074 (1): one execution per
--      visit and plan item; a stopped item is redone on a later visit). Refused (ERR_VERSION_CONFLICT: item_started) when proposed and when
--      approved, under the visit lock treatment_start takes; declining stays possible, and the proposal form no longer offers the item.
--   4. intake_verify, exam_sheet (0149, 0071): an earlier visit's allergy cleared by mistake could not be put back in the same draft
--      examination. "confirmed" on a fact this examination cleared undoes the clearing: the value shown before it counts again (this
--      draft's own decision, which the clearing overwrites and cleared_value keeps; else an earlier doctor's correction; else the BC's
--      value). exam_sheet lists those facts (cleared_allergies) while the examination is a draft.
--   5. letter_get (0075): also the branch's timezone (the letter PDF prints the signature in branch time) and updated_at (0191).

-- 1
CREATE OR REPLACE FUNCTION public.branch_transfer_receive(p_transfer uuid, p_depot uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', NULL);
  t public.depot_transfers;
  d public.depots;
  l record;
  v_batch uuid;
BEGIN
  SELECT * INTO t FROM public.depot_transfers x WHERE x.tenant_id = a.tenant_id AND x.id = p_transfer FOR UPDATE;
  IF NOT FOUND OR t.kind <> 'inter' OR a.role = 'pharmacist' AND t.to_branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: transfer not found' USING ERRCODE = 'P0002';
  END IF;
  IF t.state <> 'sent' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: transfer %', t.state USING ERRCODE = '55000';
  END IF;
  SELECT * INTO d FROM public.depots x WHERE x.tenant_id = t.tenant_id AND x.branch_id = t.to_branch_id
     AND x.id = coalesce(p_depot, public.depot_default(t.tenant_id, t.to_branch_id));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: depot not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT d.active THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the depot is inactive' USING ERRCODE = '55000';
  END IF;
  -- Destination batches: found or opened at 0, then locked in id order (P2-2).
  FOR l IN SELECT x.*, sb.batch_no, sb.expiry FROM public.depot_transfer_lines x JOIN public.stock_batches sb ON sb.tenant_id = x.tenant_id AND sb.id = x.source_batch_id
            WHERE x.tenant_id = t.tenant_id AND x.transfer_id = t.id ORDER BY x.source_batch_id LOOP
    SELECT b.id INTO v_batch FROM public.stock_batches b
     WHERE b.tenant_id = t.tenant_id AND b.branch_id = t.to_branch_id AND b.item_id = l.item_id AND b.batch_no = l.batch_no AND b.expiry = l.expiry;
    IF v_batch IS NULL THEN
      INSERT INTO public.stock_batches (tenant_id, branch_id, item_id, batch_no, expiry, quantity) VALUES (t.tenant_id, t.to_branch_id, l.item_id, l.batch_no, l.expiry, 0)
      RETURNING id INTO v_batch;
    END IF;
    UPDATE public.depot_transfer_lines SET destination_batch_id = v_batch WHERE tenant_id = l.tenant_id AND id = l.id;
  END LOOP;
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = t.tenant_id
     AND b.id IN (SELECT y.id FROM public.depot_transfer_lines x CROSS JOIN LATERAL (VALUES (x.source_batch_id), (x.destination_batch_id)) y(id)
                   WHERE x.tenant_id = t.tenant_id AND x.transfer_id = t.id) ORDER BY b.id FOR UPDATE;
  -- 0190: held at the sender since it was sent.
  IF EXISTS (SELECT 1 FROM public.depot_transfer_lines x JOIN public.stock_batches b ON b.tenant_id = x.tenant_id AND b.id = x.source_batch_id
              WHERE x.tenant_id = t.tenant_id AND x.transfer_id = t.id AND b.state <> 'active') THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: source_held' USING ERRCODE = 'P0422';
  END IF;
  IF EXISTS (SELECT 1 FROM public.depot_transfer_lines x JOIN public.stock_batches b ON b.tenant_id = x.tenant_id AND b.id = x.destination_batch_id
              WHERE x.tenant_id = t.tenant_id AND x.transfer_id = t.id AND b.state = 'recalled') THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: recalled' USING ERRCODE = 'P0422';
  END IF;
  FOR l IN SELECT * FROM public.depot_transfer_lines x WHERE x.tenant_id = t.tenant_id AND x.transfer_id = t.id ORDER BY x.destination_batch_id LOOP
    PERFORM public.stock_move_depot(t.tenant_id, l.destination_batch_id, d.id, 'transfer_in', l.quantity, NULL, 'depot_transfer', t.id, a.staff_id, a.role, 'in');
  END LOOP;
  UPDATE public.depot_transfers SET state = 'received', to_depot_id = d.id, closed_by = a.staff_id, closed_as = a.role, closed_at = clock_timestamp()
   WHERE tenant_id = t.tenant_id AND id = t.id;
  PERFORM public.audit_append('settings_change', 'depot_transfer', t.id, 'success', 'stock_transfer_received');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (t.to_branch_id, 'StockTransferred', 'depot_transfer', t.id, jsonb_build_object('transfer_id', t.id, 'kind', 'inter', 'state', 'received'));
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_transfer_receive(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_transfer_receive(uuid, uuid) TO clinic_app;--> statement-breakpoint

-- 2
CREATE OR REPLACE FUNCTION public.material_vial_take(p_tenant uuid, p_batch uuid, p_depot uuid, p_qty numeric)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v public.opened_vials;
  v_new numeric;
  v_take numeric := p_qty;
BEGIN
  SELECT * INTO v FROM public.opened_vials x WHERE x.tenant_id = p_tenant AND x.batch_id = p_batch AND x.depot_id = p_depot AND x.state = 'open' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.stock_disposals x WHERE x.tenant_id = v.tenant_id AND x.vial_id = v.id AND x.state = 'pending_approval') THEN
    IF coalesce((SELECT h.quantity FROM public.batch_holdings h WHERE h.tenant_id = p_tenant AND h.depot_id = p_depot AND h.batch_id = p_batch), 0)
       - v.remaining < coalesce(p_qty, 0) THEN
      RAISE EXCEPTION 'ERR_STOCK_UNFIT: vial_disposal_pending' USING ERRCODE = 'P0422';
    END IF;
    RETURN;
  END IF;
  -- 0190: a lapsed vial gives only what the depot's sealed stock cannot cover, so its remainder never turns into sealed stock.
  IF public.stock_vial_unfit(v) IS NOT NULL THEN
    v_take := greatest(p_qty - greatest(coalesce((SELECT h.quantity FROM public.batch_holdings h
                                                   WHERE h.tenant_id = p_tenant AND h.depot_id = p_depot AND h.batch_id = p_batch), 0) - v.remaining, 0), 0);
  END IF;
  v_new := greatest(v.remaining - v_take, 0);
  UPDATE public.opened_vials SET remaining = v_new,
         state = CASE WHEN v_new = 0 THEN CASE WHEN public.stock_vial_unfit(v) IS NOT NULL THEN 'lapsed' ELSE 'finished' END ELSE state END,
         closed_at = CASE WHEN v_new = 0 THEN clock_timestamp() END
   WHERE tenant_id = v.tenant_id AND id = v.id AND remaining > v_new;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_vial_take(uuid, uuid, uuid, numeric) FROM PUBLIC;--> statement-breakpoint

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
  v_x record;
  v_al record;
  v_qty numeric;
  v_batch uuid;
  v_found boolean;
  v_at timestamptz;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: consumption' USING ERRCODE = '22023';
  END IF;
  IF r.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: request %', r.state USING ERRCODE = '55000';
  END IF;
  IF p ? 'lines' THEN
    PERFORM 1 FROM public.material_lines_checked(a.tenant_id, r.id, p -> 'lines', true);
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
      SELECT * INTO v_x FROM public.material_lines_checked(a.tenant_id, r.id, p -> 'lines', true) z WHERE z.request_line_id = v_l.id;
      v_found := FOUND;
    END IF;
    -- T-063 fix: never read a field of an unassigned record (a CASE evaluates it on a fresh connection: "record v_x is not
    -- assigned yet" when lines are omitted).
    IF v_found THEN
      v_batch := v_x.batch_id;
      v_qty := v_x.quantity;
    ELSE
      v_batch := NULL;
      v_qty := (SELECT coalesce(sum(g.free), 0) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id);
    END IF;
    IF v_l.material_class = 'bulk' THEN
      IF v_batch IS NOT NULL THEN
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
      IF v_l.material_class = 'precise' AND v_batch IS NULL AND (SELECT count(*) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id AND g.free > 0) > 1 THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: a precise line names its batch' USING ERRCODE = '22023';
      END IF;
      FOR v_al IN SELECT * FROM public.material_allocate(a.tenant_id, r.id, v_l.id, v_batch, v_qty) LOOP
        INSERT INTO public.material_consumption_lines (tenant_id, branch_id, request_id, consumption_id, request_line_id, item_id, batch_id, quantity, class_used, estimated)
        VALUES (a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, v_al.batch_id, v_al.take, v_l.material_class, false);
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
                       AND (x.material_request_id = r.id OR x.plan_item_id = r.plan_item_id)), clock_timestamp());
  IF EXISTS (SELECT 1 FROM (SELECT c.batch_id, sum(c.quantity) q FROM public.material_consumption_lines c
                             WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id IS NOT NULL GROUP BY c.batch_id) c
               JOIN public.opened_vials v ON v.tenant_id = a.tenant_id AND v.batch_id = c.batch_id AND v.depot_id = r.room_depot_id AND v.state = 'open'
               JOIN public.batch_holdings h ON h.tenant_id = v.tenant_id AND h.batch_id = v.batch_id AND h.depot_id = v.depot_id
              WHERE v.use_by <= v_at AND h.quantity >= c.q AND h.quantity - v.remaining < c.q
                AND NOT EXISTS (SELECT 1 FROM public.stock_disposals d WHERE d.tenant_id = v.tenant_id AND d.vial_id = v.id AND d.state = 'pending_approval')) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: vial_lapsed' USING ERRCODE = 'P0422';
  END IF;
  FOR v_al IN SELECT c.batch_id, sum(c.quantity) q FROM public.material_consumption_lines c
             WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id IS NOT NULL GROUP BY c.batch_id ORDER BY c.batch_id LOOP
    PERFORM public.material_vial_take(a.tenant_id, v_al.batch_id, r.room_depot_id, v_al.q);
    PERFORM public.stock_move_depot(a.tenant_id, v_al.batch_id, r.room_depot_id, 'consume', -v_al.q, NULL, 'material_consumption', v_id, a.staff_id, a.role, NULL);
  END LOOP;
  PERFORM public.material_request_settle(a.tenant_id, r.id);
  PERFORM public.audit_append('settings_change', 'material_request', r.id, 'success', 'material_consumed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (r.branch_id, 'StockConsumed', 'material_request', r.id, jsonb_build_object('request_id', r.id, 'consumption_id', v_id));
  RETURN v_id;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_consume(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.material_consume(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- 3
CREATE OR REPLACE FUNCTION public.clinical_request_create(p_visit uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.request_actor(ARRAY['bc','doctor','nurse','therapist']);
  v public.visits;
  e public.examinations;
  c public.care_plans;
  t public.plan_items;
  v_kind text := p ->> 'kind';
  v_ver uuid;
  v_stage integer;
  v_qty integer;
  v_dose bigint;
  v_unit text;
  v_id uuid;
  v_event uuid;
  r text;
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'kind' - 'plan_id' - 'catalog_version_id' - 'stage' - 'qty' - 'target_item_id' - 'dose_micro' - 'dose_unit' - 'reason' <> '{}'::jsonb
     OR coalesce(v_kind, '') NOT IN ('addition','plan_change','substitution')
     OR coalesce(p ->> 'plan_id', '') !~ uuid_re OR coalesce(p ->> 'catalog_version_id', '') !~ uuid_re
     OR (v_kind = 'addition') = (p ? 'target_item_id') OR p ? 'target_item_id' AND coalesce(p ->> 'target_item_id', '') !~ uuid_re
     OR jsonb_typeof(p -> 'stage') IS DISTINCT FROM 'number' OR (p ->> 'stage') !~ '^[0-9]{1,2}$'
     OR jsonb_typeof(p -> 'qty') IS DISTINCT FROM 'number' OR (p ->> 'qty') !~ '^[0-9]{1,4}$'
     OR (p ? 'dose_micro') <> (p ? 'dose_unit')
     OR p ? 'dose_micro' AND (jsonb_typeof(p -> 'dose_micro') <> 'number' OR (p ->> 'dose_micro') !~ '^[0-9]{1,10}$')
     OR p ? 'dose_unit' AND coalesce(p ->> 'dose_unit', '') NOT IN ('unit','ml','mg','cm2')
     OR jsonb_typeof(p -> 'reason') IS DISTINCT FROM 'string' OR length(btrim(p ->> 'reason')) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: request' USING ERRCODE = '22023';
  END IF;
  IF a.role = 'bc' AND p ? 'dose_micro' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: bc_may_not_set_dose' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit FOR UPDATE;
  IF NOT FOUND OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_examination' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO c FROM public.care_plans x WHERE x.tenant_id = v.tenant_id AND x.id = (p ->> 'plan_id')::uuid FOR UPDATE;
  IF NOT FOUND OR NOT c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: plan not found' USING ERRCODE = 'P0002';
  END IF;
  IF c.state <> 'active' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: plan_closed' USING ERRCODE = '55000';
  END IF;
  v_ver := (p ->> 'catalog_version_id')::uuid;
  v_stage := (p ->> 'stage')::integer;
  v_qty := (p ->> 'qty')::integer;
  v_dose := (p ->> 'dose_micro')::bigint;
  v_unit := p ->> 'dose_unit';
  IF v_kind <> 'addition' THEN
    SELECT * INTO t FROM public.plan_items x WHERE x.tenant_id = c.tenant_id AND x.id = (p ->> 'target_item_id')::uuid FOR UPDATE;
    IF NOT FOUND OR t.plan_id <> c.id THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: plan item not found' USING ERRCODE = 'P0002';
    END IF;
    IF t.removed_at IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_removed' USING ERRCODE = '55000';
    END IF;
    -- 0190 (DEC-074 (1)): treated, or being treated, on this visit.
    IF EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.plan_item_id = t.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_started' USING ERRCODE = '55000';
    END IF;
    IF v_kind = 'plan_change' THEN
      IF v_ver <> t.catalog_version_id THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: version_changed' USING ERRCODE = '22023';
      END IF;
      IF a.role = 'bc' THEN
        v_dose := t.dose_micro;
        v_unit := t.dose_unit;
      END IF;
      IF v_stage = t.stage AND v_qty = t.qty AND v_dose IS NOT DISTINCT FROM t.dose_micro AND v_unit IS NOT DISTINCT FROM t.dose_unit THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: no_change' USING ERRCODE = '22023';
      END IF;
    ELSIF v_ver = t.catalog_version_id THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: same_item' USING ERRCODE = '22023';
    END IF;
  END IF;
  PERFORM public.exam_version(v.tenant_id, v_ver, ARRAY['service','product','package']);
  BEGIN
    INSERT INTO public.clinical_requests (tenant_id, branch_id, visit_id, patient_id, examination_id, plan_id, kind, target_item_id, catalog_version_id,
                                          stage, qty, dose_micro, dose_unit, reason, requested_by, requested_as)
    VALUES (v.tenant_id, v.branch_id, v.id, public.patient_canonical(v.tenant_id, v.patient_id), e.id, c.id, v_kind, t.id, v_ver,
            v_stage, v_qty, v_dose, v_unit, btrim(p ->> 'reason'), a.staff_id, a.role)
    RETURNING id INTO v_id;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_request_pending' USING ERRCODE = '55000';
    WHEN check_violation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: request' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'clinical_request', v_id, 'success', 'clinical_request_created');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v.branch_id, 'ClinicalRequestCreated', 'clinical_request', v_id,
          jsonb_build_object('request_id', v_id, 'visit_id', v.id, 'plan_id', c.id, 'branch_id', v.branch_id, 'kind', v_kind))
  RETURNING id INTO v_event;
  FOREACH r IN ARRAY ARRAY['doctor','facility_head'] LOOP
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, source_event_id, raised_by)
    VALUES (v.tenant_id, 'clinical_request_pending', r, v.branch_id, 'clinical_request', v_id, v_event, a.staff_id);
  END LOOP;
  RETURN v_id;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinical_request_create(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.clinical_request_create(uuid, jsonb) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.clinical_request_decide(p_request uuid, p_approve boolean, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  q public.clinical_requests;
  v public.visits;
  c public.care_plans;
  t public.plan_items;
  v_added uuid;
  v_consent text;
  v_event uuid;
BEGIN
  -- A nurse is a delegated decider in 07:47 but no delegation exists yet (Q-07): named refusal.
  a := public.request_actor(ARRAY['doctor','facility_head','nurse']);
  IF a.role = 'nurse' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: nurse_delegation_not_configured' USING ERRCODE = '42501';
  END IF;
  IF p_approve IS NULL OR NOT p_approve AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO q FROM public.clinical_requests x WHERE x.tenant_id = a.tenant_id AND x.id = p_request FOR UPDATE;
  IF NOT FOUND OR q.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(q.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: request not found' USING ERRCODE = 'P0002';
  END IF;
  IF q.requested_by = a.staff_id THEN
    RAISE EXCEPTION 'ERR_APPROVER_IS_REQUESTER: the requester cannot decide their own request' USING ERRCODE = 'P0422';
  END IF;
  IF q.state <> 'pending' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: decided' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = q.tenant_id AND x.id = q.visit_id FOR UPDATE;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO c FROM public.care_plans x WHERE x.tenant_id = q.tenant_id AND x.id = q.plan_id FOR UPDATE;
  IF c.state <> 'active' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: plan_closed' USING ERRCODE = '55000';
  END IF;
  IF NOT p_approve THEN
    UPDATE public.clinical_requests SET state = 'declined', decided_by = a.staff_id, decided_as = a.role, decided_at = clock_timestamp(), decision_reason = btrim(p_reason)
     WHERE tenant_id = q.tenant_id AND id = q.id;
    PERFORM public.audit_append('approval', 'clinical_request', q.id, 'success', 'clinical_request_declined');
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (q.branch_id, 'ClinicalRequestDecided', 'clinical_request', q.id, jsonb_build_object('request_id', q.id, 'decision', 'declined', 'kind', q.kind));
    RETURN jsonb_build_object('state', 'declined');
  END IF;
  IF q.target_item_id IS NOT NULL THEN
    SELECT * INTO t FROM public.plan_items x WHERE x.tenant_id = q.tenant_id AND x.id = q.target_item_id FOR UPDATE;
    IF t.removed_at IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_removed' USING ERRCODE = '55000';
    END IF;
    -- 0190 (DEC-074 (1)): treated, or being treated, on this visit.
    IF EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.plan_item_id = t.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_started' USING ERRCODE = '55000';
    END IF;
  END IF;
  PERFORM public.exam_version(q.tenant_id, q.catalog_version_id, ARRAY['service','product','package']);
  IF t.id IS NOT NULL THEN
    UPDATE public.plan_items SET removed_at = clock_timestamp(), removed_by_request_id = q.id WHERE tenant_id = t.tenant_id AND id = t.id;
  END IF;
  INSERT INTO public.plan_items (tenant_id, branch_id, plan_id, examination_id, stage, catalog_version_id, qty, dose_micro, dose_unit, request_id)
  VALUES (q.tenant_id, c.branch_id, c.id, q.examination_id, q.stage, q.catalog_version_id, q.qty, q.dose_micro, q.dose_unit, q.id)
  RETURNING id INTO v_added;
  UPDATE public.clinical_requests SET state = 'approved', decided_by = a.staff_id, decided_as = a.role, decided_at = clock_timestamp(), added_item_id = v_added
   WHERE tenant_id = q.tenant_id AND id = q.id;
  -- The patient agreement step opens again when the consent no longer covers the plan (T-054's state).
  v_consent := public.consent_state(q.tenant_id, c.id);
  IF v_consent <> 'active' THEN
    UPDATE public.visits SET consent = 'in_progress' WHERE tenant_id = v.tenant_id AND id = v.id AND closed_at IS NULL AND consent <> 'in_progress';
  END IF;
  PERFORM public.audit_append('approval', 'clinical_request', q.id, 'success', 'clinical_request_approved');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (q.branch_id, 'ClinicalRequestDecided', 'clinical_request', q.id,
          jsonb_build_object('request_id', q.id, 'visit_id', q.visit_id, 'plan_id', c.id, 'item_id', v_added, 'decision', 'approved', 'kind', q.kind))
  RETURNING id INTO v_event;
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (q.branch_id, 'CarePlanUpdated', 'care_plan', c.id,
          jsonb_strip_nulls(jsonb_build_object('change', 'request_applied', 'plan_id', c.id, 'request_id', q.id, 'item_id', v_added, 'removed_item_id', t.id)));
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, source_event_id, raised_by)
  VALUES (q.tenant_id, 'clinical_request_approved', 'fo_cashier', q.branch_id, 'clinical_request', q.id, v_event, a.staff_id);
  RETURN jsonb_build_object('state', 'approved', 'item_id', v_added, 'consent', v_consent);
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinical_request_decide(uuid, boolean, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.clinical_request_decide(uuid, boolean, text) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.clinical_request_options(p_visit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.request_actor(ARRAY['bc','doctor','nurse','therapist']);
  b public.branches;
  v_full boolean := a.role <> 'bc';
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = a.branch_id;
  RETURN jsonb_build_object('role', a.role, 'branch_name', b.name,
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object('visit_id', v.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'checked_in_at', v.checked_in_at,
               'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('plan_id', c.id, 'title', c.title)
                                     || CASE WHEN v_full THEN jsonb_build_object('condition', c.condition) ELSE '{}'::jsonb END
                                     || jsonb_build_object('items', coalesce((
                                          SELECT jsonb_agg(jsonb_build_object('item_id', t.id, 'stage', t.stage, 'qty', t.qty, 'catalog_version_id', t.catalog_version_id,
                                                   'name', cv.name)
                                                   || CASE WHEN v_full THEN jsonb_build_object('dose_micro', t.dose_micro, 'dose_unit', t.dose_unit) ELSE '{}'::jsonb END
                                                   ORDER BY t.stage, t.created_at, t.id)
                                            FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                                           WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
                                             AND NOT EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.plan_item_id = t.id)), '[]'::jsonb)) ORDER BY c.created_at, c.id)
                                   FROM public.care_plans c
                                  WHERE c.tenant_id = v.tenant_id AND c.state = 'active' AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, pt.id))), '[]'::jsonb))
               ORDER BY v.checked_in_at, v.id)
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id AND v.closed_at IS NULL AND (p_visit IS NULL OR v.id = p_visit)
         AND EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id)), '[]'::jsonb),
    'catalog', coalesce((
      SELECT jsonb_agg(jsonb_build_object('catalog_version_id', cv.id, 'name', cv.name, 'kind', it.kind) ORDER BY cv.name, cv.id)
        FROM public.catalog_versions cv JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
       WHERE cv.tenant_id = a.tenant_id AND cv.state = 'active' AND it.kind IN ('service','product','package')), '[]'::jsonb));
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinical_request_options(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.clinical_request_options(uuid) TO clinic_app;--> statement-breakpoint

-- 4
-- What this examination's own decision showed before the doctor cleared the allergy (NULL: no decision of its own before that).
ALTER TABLE public.intake_verifications ADD COLUMN cleared_value text;--> statement-breakpoint

-- The correction of a fact in force before examination p_exam (NULL: none, the BC's own value counts). Internal.
CREATE FUNCTION public.intake_value_before(p_tenant uuid, p_fact uuid, p_exam uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.corrected_value FROM public.intake_verifications x
   WHERE x.tenant_id = p_tenant AND x.fact_id = p_fact AND x.examination_id <> p_exam ORDER BY x.verified_at DESC, x.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_value_before(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.intake_verify(p_exam uuid, p_fact uuid, p_decision text, p_value text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  e public.examinations := public.exam_draft(p_exam);
  i public.intakes;
  w public.intake_verifications;
  v_value text := CASE WHEN p_decision = 'corrected' THEN btrim(p_value) END;
  v_decision text := p_decision;
  v_allergy text;
BEGIN
  IF coalesce(p_decision, '') NOT IN ('confirmed','corrected')
     OR p_decision = 'corrected' AND length(coalesce(v_value, '')) NOT BETWEEN 1 AND 500
     OR p_decision = 'confirmed' AND p_value IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: verification' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO i FROM public.intakes x WHERE x.tenant_id = e.tenant_id AND x.visit_id = e.visit_id;
  IF NOT FOUND OR i.state <> 'sent' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: intake_not_sent' USING ERRCODE = '55000';
  END IF;
  -- 0144 (review): also an allergy fact the patient's caution shows now (exam_cautions), when it comes from an earlier
  -- visit the BC did not mark "same as before"; otherwise the doctor could never correct or clear it. 0149: any of
  -- the shown facts, not only the first.
  -- 0190: also "confirmed" on an allergy this examination itself cleared, which undoes the clearing.
  SELECT * INTO w FROM public.intake_verifications x WHERE x.tenant_id = e.tenant_id AND x.examination_id = e.id AND x.fact_id = p_fact FOR UPDATE;
  SELECT f.value INTO v_allergy FROM public.intake_facts f WHERE f.tenant_id = e.tenant_id AND f.id = p_fact AND f.kind = 'allergy';
  IF p_decision = 'confirmed' AND w.corrected_value = 'Tidak ada alergi' AND v_allergy IS NOT NULL THEN
    v_value := NULLIF(NULLIF(coalesce(w.cleared_value, public.intake_value_before(e.tenant_id, p_fact, e.id)), 'Tidak ada alergi'), v_allergy);
    v_decision := CASE WHEN v_value IS NULL THEN 'confirmed' ELSE 'corrected' END;
  ELSIF NOT EXISTS (SELECT 1 FROM public.intake_facts f WHERE f.tenant_id = e.tenant_id AND f.id = p_fact
                   AND (f.intake_id = i.id OR f.id = ANY (i.reviewed_prior)
                        OR EXISTS (SELECT 1 FROM jsonb_array_elements(public.exam_cautions(e.tenant_id, e.patient_id)) c
                                    WHERE c ->> 'fact_id' = f.id::text))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: fact not found' USING ERRCODE = 'P0002';
  END IF;
  IF w.id IS NOT NULL THEN
    IF (w.decision, w.corrected_value) IS NOT DISTINCT FROM (v_decision, v_value) THEN
      RETURN w.version;
    END IF;
    UPDATE public.intake_verifications SET decision = v_decision, corrected_value = v_value, version = w.version + 1,
           cleared_value = CASE WHEN v_value = 'Tidak ada alergi' AND v_allergy IS NOT NULL THEN coalesce(w.corrected_value, v_allergy) END,
           verified_by = e.author_id, verified_at = clock_timestamp()
     WHERE tenant_id = w.tenant_id AND id = w.id RETURNING * INTO w;
  ELSE
    INSERT INTO public.intake_verifications (tenant_id, branch_id, examination_id, fact_id, decision, corrected_value, verified_by)
    VALUES (e.tenant_id, e.branch_id, e.id, p_fact, v_decision, v_value, e.author_id)
    RETURNING * INTO w;
  END IF;
  PERFORM public.exam_changed(e.branch_id, 'IntakeVerified', 'examination', e.id, 'intake_verified',
    jsonb_build_object('examination_id', e.id, 'fact_id', p_fact, 'decision', v_decision));
  RETURN w.version;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_verify(uuid, uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.intake_verify(uuid, uuid, text, text) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.exam_sheet(p_visit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v public.visits;
  pt public.patients;
  i public.intakes;
  e public.examinations;
  rv public.record_versions;
  c jsonb;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR NOT a.role IN ('doctor','facility_head','records_officer') OR v.branch_id IS DISTINCT FROM a.branch_id
     OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = v.tenant_id AND id = public.patient_canonical(v.tenant_id, v.patient_id);
  SELECT * INTO i FROM public.intakes WHERE tenant_id = v.tenant_id AND visit_id = v.id;
  SELECT * INTO e FROM public.examinations WHERE tenant_id = v.tenant_id AND visit_id = v.id;
  -- T-053: a signed examination shows its latest version (the row itself never changes after signing).
  rv := public.record_current(v.tenant_id, e.id);
  c := CASE WHEN e.state = 'signed' THEN rv.content ELSE to_jsonb(e) END;
  PERFORM public.audit_append('clinical_read', 'examination', coalesce(e.id, v.id), 'success', 'exam_viewed');
  RETURN jsonb_build_object(
    'visit', jsonb_build_object('id', v.id, 'branch_id', v.branch_id, 'checked_in_at', v.checked_in_at, 'closed', v.closed_at IS NOT NULL,
              'intake', v.intake, 'doctor', v.doctor),
    'patient', jsonb_build_object('id', pt.id, 'name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date, 'sex', pt.sex),
    'cautions', public.exam_cautions(v.tenant_id, pt.id),
    -- 0190: allergies this draft examination cleared that no other row of the sheet still shows, with the value an undo puts back.
    'cleared_allergies', coalesce((
      SELECT jsonb_agg(jsonb_build_object('fact_id', y.id, 'value', y.value) ORDER BY y.verified_at, y.id)
        FROM (SELECT f.id, w.verified_at, coalesce(w.cleared_value, public.intake_value_before(w.tenant_id, f.id, e.id), f.value) AS value
                FROM public.intake_verifications w JOIN public.intake_facts f ON f.tenant_id = w.tenant_id AND f.id = w.fact_id
               WHERE w.tenant_id = e.tenant_id AND w.examination_id = e.id AND e.state = 'draft' AND f.kind = 'allergy'
                 AND w.corrected_value = 'Tidak ada alergi' AND f.intake_id <> i.id AND NOT f.id = ANY (i.reviewed_prior)) y
       WHERE y.value <> 'Tidak ada alergi'), '[]'::jsonb),
    'intake', CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object(
              'id', i.id, 'state', i.state, 'complaint', i.complaint, 'sent_at', i.sent_at, 'author_id', i.author_id,
              'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = i.author_id),
              'observation', (SELECT jsonb_build_object('chips', to_jsonb(o.chips), 'note', o.note) FROM public.skin_observations o WHERE o.tenant_id = i.tenant_id AND o.intake_id = i.id),
              'facts', coalesce((
                SELECT jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'value', f.value, 'provenance', f.provenance, 'prior', f.intake_id <> i.id,
                         'verification', (SELECT jsonb_build_object('decision', w.decision, 'corrected_value', w.corrected_value, 'version', w.version,
                                                   'verified_at', w.verified_at, 'provenance', w.provenance)
                                            FROM public.intake_verifications w WHERE w.tenant_id = f.tenant_id AND w.examination_id = e.id AND w.fact_id = f.id))
                         ORDER BY f.intake_id <> i.id, f.kind, f.id)
                  FROM public.intake_facts f
                 WHERE f.tenant_id = i.tenant_id AND i.state = 'sent' AND (f.intake_id = i.id OR f.id = ANY (i.reviewed_prior))), '[]'::jsonb)) END,
    'examination', CASE WHEN e.id IS NULL THEN NULL ELSE jsonb_build_object(
              'id', e.id, 'state', e.state, 'author_id', e.author_id,
              'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.author_id),
              'subjective', c -> 'subjective', 'objective', c -> 'objective',
              'assessment', c -> 'assessment', 'plan_note', c -> 'plan_note',
              'template_key', c -> 'template_key', 'template_values', c -> 'template_values',
              'vitals', c -> 'vitals', 'icd10_codes', c -> 'icd10_codes',
              'updated_at', e.updated_at, 'signed_at', e.signed_at, 'signed_as', e.signed_as, 'version', rv.version, 'content_hash', rv.content_hash,
              'marks', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', m.id, 'template', m.template, 'layer', m.layer, 'x', m.x, 'y', m.y,
                                   'label', m.label, 'catalog_version_id', m.catalog_version_id, 'dose_micro', m.dose_micro, 'dose_unit', m.dose_unit)) ORDER BY m.created_at, m.id)
                                   FROM public.face_map_marks m WHERE m.tenant_id = e.tenant_id AND m.examination_id = e.id), '[]'::jsonb)) END,
    'earlier', coalesce((
      SELECT jsonb_agg(jsonb_build_object('visit_id', x.id, 'checked_in_at', x.checked_in_at, 'branch_name', x.branch_name, 'complaint', x.complaint,
               'assessment', x.assessment, 'icd10_codes', to_jsonb(x.icd10_codes), 'author_name', x.author_name) ORDER BY x.checked_in_at DESC)
        FROM (SELECT pv.id, pv.checked_in_at, br.name AS branch_name, pi.complaint,
                     CASE WHEN pe.state = 'signed' THEN (public.record_current(pe.tenant_id, pe.id)).content ->> 'assessment' ELSE pe.assessment END AS assessment,
                     CASE WHEN pe.state = 'signed' THEN ARRAY(SELECT jsonb_array_elements_text((public.record_current(pe.tenant_id, pe.id)).content -> 'icd10_codes'))
                          ELSE pe.icd10_codes END AS icd10_codes,
                     pa.display_name AS author_name
                FROM public.visits pv
                JOIN public.branches br ON br.tenant_id = pv.tenant_id AND br.id = pv.branch_id
                LEFT JOIN public.intakes pi ON pi.tenant_id = pv.tenant_id AND pi.visit_id = pv.id AND pi.state = 'sent'
                LEFT JOIN public.examinations pe ON pe.tenant_id = pv.tenant_id AND pe.visit_id = pv.id
                LEFT JOIN public.staff pa ON pa.tenant_id = pe.tenant_id AND pa.id = pe.author_id
               WHERE pv.tenant_id = v.tenant_id AND pv.id <> v.id AND pv.checked_in_at < v.checked_in_at
                 AND pv.patient_id = ANY (public.patient_cluster(v.tenant_id, pt.id))
                 AND (pi.id IS NOT NULL OR pe.id IS NOT NULL)
               ORDER BY pv.checked_in_at DESC LIMIT 5) x), '[]'::jsonb),
    'plans', public.exam_plans_json(v.tenant_id, pt.id, v.branch_id, true));
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_sheet(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.exam_sheet(uuid) TO clinic_app;--> statement-breakpoint

-- 5
CREATE OR REPLACE FUNCTION public.letter_get(p_letter uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.letter_reader();
  l public.medical_letters;
BEGIN
  SELECT * INTO l FROM public.medical_letters x WHERE x.tenant_id = a.tenant_id AND x.id = p_letter;
  IF NOT FOUND OR l.branch_id IS DISTINCT FROM a.branch_id OR NOT public.exam_readable(l.tenant_id, l.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: letter not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'medical_letter', l.id, 'success', 'letter_viewed');
  RETURN public.letter_row(l) || jsonb_build_object(
    'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = l.tenant_id AND b.id = l.branch_id),
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = l.tenant_id AND b.id = l.branch_id), 'updated_at', l.updated_at,
    'own', l.author_id = a.staff_id AND a.role = 'doctor',
    'body', CASE WHEN l.state = 'draft' THEN l.body ELSE (public.letter_current(l.tenant_id, l.id)).body END,
    'correctable_direct', l.state = 'signed' AND clock_timestamp() <= l.signed_at + interval '48 hours',
    'pending_correction', EXISTS (SELECT 1 FROM public.medical_letter_corrections c WHERE c.tenant_id = l.tenant_id AND c.letter_id = l.id AND c.state = 'pending'),
    'versions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'kind', v.kind, 'body', v.body, 'reason', v.reason,
                 'created_at', v.created_at, 'approved', v.approval_id IS NOT NULL) ORDER BY v.version DESC)
               FROM public.medical_letter_versions v WHERE v.tenant_id = l.tenant_id AND v.letter_id = l.id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.letter_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.letter_get(uuid) TO clinic_app;
