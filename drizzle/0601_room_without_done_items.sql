-- 0601_room_without_done_items: u-check-build-rest. A plan goes on over several visits (0499). On the next visit Ruang Tindakan listed the treatments that were done earlier, and once a new item
-- of the same service was paid, the done one stood above it as "Siap dimulai": the nurse started the old item and the doctor's instruction on the new one was not read.
-- A service whose sessions were all done on other visits leaves the room, unless it was chosen again on this visit, is marked free of charge here, or is the only item of its service and
-- a package session, a clinical complaint or an incident leads to it. What may be started
-- by the rules of money, consent and room (treatment_start) does not change: that check is now treatment_item_startable, the listing rule until here.
CREATE FUNCTION public.treatment_item_done_before(v public.visits, p_item uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = v.tenant_id AND t.id = p_item
                    AND t.qty <= (SELECT coalesce(sum(public.treatment_item_units(e.tenant_id, e.visit_id, e.plan_item_id)), 0) FROM public.treatment_executions e
                                   WHERE e.tenant_id = v.tenant_id AND e.plan_item_id = t.id AND e.visit_id <> v.id AND (e.state <> 'finished' OR e.counted)))
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_item_done_before(public.visits, uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION public.treatment_item_startable(v visits, p_item uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = p_item)
      OR EXISTS (
    SELECT 1 FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
      JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
     WHERE t.tenant_id = v.tenant_id AND t.id = p_item AND CASE ci.kind
       WHEN 'service' THEN true
       WHEN 'product' THEN
         NOT EXISTS (SELECT 1 FROM public.selection_items s JOIN public.dispensings d ON d.tenant_id = s.tenant_id AND d.selection_item_id = s.id
                      WHERE s.tenant_id = v.tenant_id AND s.plan_item_id = t.id AND (d.state IN ('handed','cancelled')
                        OR EXISTS (SELECT 1 FROM public.product_declines x WHERE x.tenant_id = d.tenant_id AND x.dispensing_id = d.id AND x.ended_at IS NULL)))
         AND (public.addition_of_visit(v.tenant_id, v.id, t.id)
              OR EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = v.tenant_id AND s.plan_item_id = t.id)
              OR NOT EXISTS (SELECT 1 FROM public.selections s WHERE s.tenant_id = v.tenant_id AND s.visit_id = v.id)
                 AND NOT EXISTS (SELECT 1 FROM public.visit_no_purchases n WHERE n.tenant_id = v.tenant_id AND n.visit_id = v.id AND n.withdrawn_at IS NULL))
       ELSE false END)
  );
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_item_startable(public.visits, uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_item_listed(v visits, p_item uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = p_item)
      OR EXISTS (
    SELECT 1 FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
      JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
     WHERE t.tenant_id = v.tenant_id AND t.id = p_item AND CASE ci.kind
       WHEN 'service' THEN
         NOT public.treatment_item_done_before(v, t.id)
         OR EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = v.tenant_id AND s.visit_id = v.id AND s.plan_item_id = t.id AND NOT public.selection_item_dropped(s))
         OR EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = v.tenant_id AND f.visit_id = v.id AND f.plan_item_id = t.id AND f.withdrawn_at IS NULL)
         -- the only place of its service: a package session, or care for a complaint or an incident
         OR NOT EXISTS (SELECT 1 FROM public.care_plans c JOIN public.plan_items o ON o.tenant_id = c.tenant_id AND o.plan_id = c.id AND o.removed_at IS NULL AND o.id <> t.id
                         WHERE c.tenant_id = v.tenant_id AND c.state = 'active' AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))
                           AND public.treatment_billed_service(o.tenant_id, o.id) = public.treatment_billed_service(t.tenant_id, t.id) AND NOT public.treatment_item_done_before(v, o.id))
            AND (public.treatment_payment_blocker(v, t.id) IS NULL
              OR EXISTS (SELECT 1 FROM public.complaint_tasks c WHERE c.tenant_id = v.tenant_id AND c.branch_id = v.branch_id AND c.kind = 'klinis' AND c.state <> 'resolved'
                            AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id))))
              OR EXISTS (SELECT 1 FROM public.clinical_incidents c JOIN public.treatment_executions e ON e.tenant_id = c.tenant_id AND e.plan_item_id = t.id AND e.started_at <= c.occurred_at
                          WHERE c.tenant_id = v.tenant_id AND c.branch_id = v.branch_id AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))))
       WHEN 'product' THEN
         NOT EXISTS (SELECT 1 FROM public.selection_items s JOIN public.dispensings d ON d.tenant_id = s.tenant_id AND d.selection_item_id = s.id
                      WHERE s.tenant_id = v.tenant_id AND s.plan_item_id = t.id AND (d.state IN ('handed','cancelled')
                        OR EXISTS (SELECT 1 FROM public.product_declines x WHERE x.tenant_id = d.tenant_id AND x.dispensing_id = d.id AND x.ended_at IS NULL)))
         AND (public.addition_of_visit(v.tenant_id, v.id, t.id)
              OR EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = v.tenant_id AND s.plan_item_id = t.id)
              OR NOT EXISTS (SELECT 1 FROM public.selections s WHERE s.tenant_id = v.tenant_id AND s.visit_id = v.id)
                 AND NOT EXISTS (SELECT 1 FROM public.visit_no_purchases n WHERE n.tenant_id = v.tenant_id AND n.visit_id = v.id AND n.withdrawn_at IS NULL))
       ELSE false END)
  );
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_start(p_key text, p_visit uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.treatment_actor();
  v public.visits := public.treatment_visit_locked(a.tenant_id, a.branch_id, p_visit);
  r public.material_requests;
  v_item uuid;
  v_performer uuid;
  v_assistant uuid;
  v_supervisor uuid;
  v_room uuid;
  v_request uuid;
  g jsonb;
  b jsonb;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR (p -> 'identity_confirmed') IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: confirm the patient''s identity' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_item := NULLIF(p ->> 'plan_item_id', '')::uuid;
    v_performer := NULLIF(p ->> 'performer_id', '')::uuid;
    v_assistant := NULLIF(p ->> 'assistant_id', '')::uuid;
    v_supervisor := NULLIF(p ->> 'supervisor_id', '')::uuid;
    v_room := NULLIF(p ->> 'room_id', '')::uuid;
    v_request := NULLIF(p ->> 'material_request_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start' USING ERRCODE = '22023';
  END;
  IF v_item IS NULL OR v_performer IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: plan item and performer' USING ERRCODE = '22023';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the visit is closed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.plan_item_id = v_item) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: this item was already started on this visit' USING ERRCODE = '55000';
  END IF;
  -- People (P2-3): the assistant a room role of the branch ≠ performer; a supervisor a credentialed doctor ≠ performer.
  IF v_assistant IS NOT NULL AND (v_assistant = v_performer OR NOT (public.consent_staff_role(v.tenant_id, v_assistant, v.branch_id, 'doctor')
       OR public.consent_staff_role(v.tenant_id, v_assistant, v.branch_id, 'nurse') OR public.consent_staff_role(v.tenant_id, v_assistant, v.branch_id, 'therapist'))) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: assistant' USING ERRCODE = '22023';
  END IF;
  IF v_supervisor IS NOT NULL AND (v_supervisor = v_performer OR NOT public.consent_staff_role(v.tenant_id, v_supervisor, v.branch_id, 'doctor')
       OR NOT public.credential_valid(v_supervisor, v.branch_id, clock_timestamp())) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: supervisor' USING ERRCODE = '22023';
  END IF;
  -- The material request (P1-1): issued, unconsumed, of this visit, for this item or none, not linked elsewhere.
  IF v_request IS NOT NULL THEN
    SELECT * INTO r FROM public.material_requests x WHERE x.tenant_id = v.tenant_id AND x.id = v_request FOR UPDATE;
    IF NOT FOUND OR r.branch_id <> v.branch_id OR r.visit_id <> v.id OR (r.plan_item_id IS NOT NULL AND r.plan_item_id <> v_item) OR r.state <> 'issued'
       OR EXISTS (SELECT 1 FROM public.material_consumptions c WHERE c.tenant_id = r.tenant_id AND c.request_id = r.id)
       OR EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = r.tenant_id AND x.material_request_id = r.id) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: material request' USING ERRCODE = '22023';
    END IF;
    v_room := coalesce(v_room, (SELECT d.room_id FROM public.depots d WHERE d.tenant_id = r.tenant_id AND d.id = r.room_depot_id));
  END IF;
  IF v_room IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.rooms x WHERE x.tenant_id = v.tenant_id AND x.branch_id = v.branch_id AND x.id = v_room AND x.kind = 'treatment' AND x.is_active) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: room' USING ERRCODE = '22023';
  END IF;
  -- 0558: material that is in the room for this item and was recalled goes back first; a treatment that is under way is finished and recorded as it was done
  IF EXISTS (SELECT 1 FROM public.material_requests x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.state = 'issued' AND (x.id = v_request OR x.plan_item_id = v_item)
                AND public.material_recalled(x.tenant_id, x.id, clock_timestamp())) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: recalled_in_room' USING ERRCODE = 'P0422';
  END IF;
  -- The gate (0073) for this item, performer and supervisor; payment by the per-item rule (0188 treatment_payment_blocker:
  -- the item paid and not refunded, a package session, a free redo; an addition released or paid).
  g := public.treatment_start_check(v.id, ARRAY[v_item], v_performer, v_supervisor);
  b := g -> 'blockers';
  IF NOT public.treatment_item_startable(v, v_item) THEN -- 0242: a package, or a product handed over, left out or declined, from an old screen
    b := b || to_jsonb('not_in_room'::text);
  END IF;
  IF public.treatment_payment_blocker(v, v_item) IS NOT NULL THEN
    b := b || to_jsonb(public.treatment_payment_blocker(v, v_item));
  END IF;
  IF jsonb_array_length(b) > 0 THEN
    RAISE EXCEPTION 'ERR_START_BLOCKED: %', (SELECT string_agg(x, ',') FROM jsonb_array_elements_text(b) x) USING ERRCODE = 'P0422';
  END IF;
  BEGIN
    INSERT INTO public.treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, room_id, material_request_id, performer_staff_id, assisting_staff_id,
                                             supervisor_staff_id, identity_confirmed, started_by, started_as, start_command_key)
    VALUES (v.tenant_id, v.branch_id, v.id, v_item, v_room, v_request, v_performer, v_assistant, v_supervisor, true, a.staff_id, a.role, p_key)
    RETURNING id INTO v_id;
    INSERT INTO public.treatment_execution_events (tenant_id, branch_id, visit_id, execution_id, kind, command_key, by, "as")
    VALUES (v.tenant_id, v.branch_id, v.id, v_id, 'start', p_key, a.staff_id, a.role);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a start with this key exists' USING ERRCODE = '23505';
  END;
  UPDATE public.visits SET treatment = 'in_progress' WHERE tenant_id = v.tenant_id AND id = v.id;
  PERFORM public.audit_append('sign', 'treatment_execution', v_id, 'success', 'treatment_started');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v.branch_id, 'TreatmentStarted', 'treatment_execution', v_id,
          jsonb_build_object('execution_id', v_id, 'visit_id', v.id, 'plan_item_id', v_item, 'performer_id', v_performer));
  RETURN v_id;
END
$function$;
