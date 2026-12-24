-- 0319_access_review_repairs_2: r-access (second look). Repairs of the second outside review of access, copies, staff and messages. Expand-only: six bodies replaced, each starts from its
-- newest body; signatures, owner, grants, volatility and search_path stay.

-- 1. A request closed without a hand-over came back to the list of the branch as open after a later signature, and took the next copy of the same patient, made
-- for something else, so that the checkers of the branch could open it. 0306 body; one condition.
CREATE OR REPLACE FUNCTION public.record_copy_task_stale(t record_copy_tasks)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  -- the checked copy is not complete any more, it was not handed over yet, and the request still waits for it
  SELECT EXISTS (SELECT 1 FROM public.record_copy_requests q WHERE q.tenant_id = t.tenant_id AND q.id = t.copy_request_id AND public.record_copy_outdated(q))
     AND NOT EXISTS (SELECT 1 FROM public.record_copy_handoffs h WHERE h.tenant_id = t.tenant_id AND h.copy_request_id = t.copy_request_id)
     AND EXISTS (SELECT 1 FROM public.data_subject_requests r WHERE r.tenant_id = t.tenant_id AND r.id = t.request_id AND r.state <> 'closed')
$function$;--> statement-breakpoint

-- 2. The guard let the check of a copy that is not complete any more be emptied: a comparison with null is neither true nor false. 0306 body.
CREATE OR REPLACE FUNCTION public.record_copy_tasks_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.approved_at IS NOT NULL AND (TG_OP = 'UPDATE' AND NEW.branch_id = OLD.branch_id AND NEW.copy_request_id <> OLD.copy_request_id
          AND NEW.approved_at > OLD.approved_at AND public.record_copy_task_stale(OLD)) IS NOT TRUE
     OR to_jsonb(NEW) - ARRAY['branch_id','copy_request_id','approved_by','approved_as','approved_at'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['branch_id','copy_request_id','approved_by','approved_as','approved_at']
     OR NEW.branch_id <> OLD.branch_id AND NEW.approved_at IS NOT NULL THEN
    RAISE EXCEPTION 'a copy task is approved once and never deleted' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;--> statement-breakpoint

-- 3. The branch saw that a checked copy must be checked again, the officer who hands it over did not. New key "again"; the check itself stays named, because a paper
-- that was given out before the later entry is still recorded. 0239 body.
CREATE OR REPLACE FUNCTION public.record_copy_task_for(p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- What the officer sees of the copy: the branches that can make it, or the task and its approval. Nothing of the record.
DECLARE
  a record := public.privacy_actor(NULL);
  r public.data_subject_requests;
BEGIN
  SELECT * INTO r FROM public.data_subject_requests x WHERE x.tenant_id = a.tenant_id AND x.id = p_request;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'branches', CASE WHEN r."right" = 'access' AND r.patient_id IS NOT NULL THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name), '[]'::jsonb)
      FROM public.branches b WHERE b.tenant_id = a.tenant_id
       AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = b.tenant_id AND v.branch_id = b.id AND v.patient_id = ANY (public.dsr_subject_cluster(a.tenant_id, r.patient_id)))) ELSE '[]'::jsonb END,
    'old_copies', CASE WHEN r."right" = 'access' AND r.patient_id IS NOT NULL THEN (SELECT coalesce(jsonb_agg(q.id ORDER BY q.requested_at DESC, q.id), '[]'::jsonb) FROM public.record_copy_requests q
      WHERE q.tenant_id = a.tenant_id AND NOT q.needs_check AND q.record_count > 0 AND q.patient_id = ANY (public.dsr_subject_cluster(a.tenant_id, r.patient_id))) ELSE '[]'::jsonb END,
    'task', (SELECT jsonb_build_object('id', t.id, 'branch_id', b.id, 'branch_name', b.name, 'sent_at', t.sent_at, 'approved_at', t.approved_at, 'copy_request_id', t.copy_request_id, 'again', public.record_copy_task_stale(t),
        'approved_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id = t.approved_by))
      FROM public.record_copy_tasks t JOIN public.branches b ON b.tenant_id = t.tenant_id AND b.id = t.branch_id WHERE t.tenant_id = a.tenant_id AND t.request_id = r.id));
END $function$;--> statement-breakpoint

-- 4. Work left at one branch kept the notices of all branches open after the last day was taken back, and an open notice mutes the next one. 0306 body.
CREATE OR REPLACE FUNCTION public.staff_end_membership_withdraw(p_staff uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v_membership uuid;
BEGIN
  SELECT * INTO a FROM public.staff_admin_lock();
  v_membership := public.staff_target(a.tenant_id, a.staff_id, p_staff);
  IF NOT public.staff_admin_may_touch(a.tenant_id, a.role, p_staff) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: this staff member is managed by the owner' USING ERRCODE = '42501';
  END IF;
  UPDATE public.memberships SET effective_to = NULL WHERE tenant_id = a.tenant_id AND id = v_membership AND effective_to > clock_timestamp();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no planned last day' USING ERRCODE = '55000';
  END IF;
  PERFORM public.audit_append('settings_change', 'staff', p_staff, 'success', 'membership_end_withdrawn');
  -- per branch: work that is left at one branch keeps only the notice of that branch
  UPDATE public.notifications n SET settled_at = clock_timestamp()
   WHERE n.tenant_id = a.tenant_id AND n.subject_id = p_staff AND n.type = 'staff_left' AND n.acknowledged_at IS NULL AND n.settled_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.staff_work_items(a.tenant_id, p_staff, NULL, NULL) w WHERE w.branch_id IS NOT DISTINCT FROM n.branch_id);
END
$function$;--> statement-breakpoint

-- 5. An Owner checked the own permit alone although another Owner, who had invited them, could check it alone. The holder checks it only when there is no other
-- Owner at all. 0306 body; one condition.
CREATE OR REPLACE FUNCTION public.credential_alone_refusal(c staff_credentials, p_owner uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = c.tenant_id AND sb.staff_id = c.staff_id AND sb.role = 'facility_head'
                        AND (c.branch_id IS NULL OR sb.branch_id = c.branch_id)) THEN 'not_facility_head'
    WHEN NOT public.credential_conflicted(c, p_owner) THEN 'not_needed'
    WHEN public.credential_has_verifier(c) THEN 'other_verifier'
    WHEN EXISTS (SELECT 1 FROM public.staff_roles r
                   JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.staff_id
                   JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                  WHERE r.tenant_id = c.tenant_id AND r.role = 'owner' AND r.staff_id <> p_owner
                    AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
                    AND (p_owner = c.staff_id OR r.staff_id <> c.staff_id AND r.staff_id NOT IN (SELECT public.credential_inviter(c.tenant_id, c.staff_id)))) THEN 'other_verifier'
    ELSE NULL END
$function$;--> statement-breakpoint

-- 6. A stop written to one clinic number was used when the chat of the other number was matched, but not kept with it: a patient without a promo consent did not
-- count as someone who refused (the survey went on). And a chat given to someone of one branch and then routed to another stayed with a person who cannot open it.
-- 0306 body; the match keeps the stop, the route checks the assignee.
CREATE OR REPLACE FUNCTION public.inbox_conversation_update(p_conversation uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.inbox_actor();
  c public.conversations;
  v_now timestamptz;
  v_action text := p ->> 'action';
  v_uuid uuid;
  v_assignee uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(v_action, '') NOT IN ('assign','unassign','route','match','close','reopen','labels')
     OR p - 'action' - 'staff_id' - 'branch_id' - 'patient_id' - 'labels' - 'reason' <> '{}'::jsonb
     OR p ? 'reason' AND (v_action <> 'match' OR p ->> 'reason' IS NULL OR p ->> 'reason' NOT IN ('nomor_baru','nomor_kedua','nomor_keluarga')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: update' USING ERRCODE = '22023';
  END IF;
  c := public.inbox_conversation_for(a.tenant_id, p_conversation);
  v_now := clock_timestamp();
  BEGIN
    v_uuid := coalesce(p ->> 'staff_id', p ->> 'branch_id', p ->> 'patient_id')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: id' USING ERRCODE = '22023';
  END;
  IF v_action = 'assign' THEN
    -- an active inbox member who can read this conversation's branch
    IF NOT EXISTS (
         SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
          WHERE s.tenant_id = c.tenant_id AND s.id = v_uuid AND m.effective_from <= v_now AND (m.effective_to IS NULL OR m.effective_to > v_now)
            AND (EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role = 'central_cs')
              OR EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id
                           AND sb.role IN ('manager','fo_cashier','bc') AND (c.branch_id IS NULL OR sb.branch_id = c.branch_id)))) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.conversations SET assignee_staff_id = v_uuid, assigned_at = v_now, updated_at = v_now WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSIF v_action = 'unassign' THEN
    UPDATE public.conversations SET assignee_staff_id = NULL, assigned_at = NULL, updated_at = v_now WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSIF v_action = 'route' THEN
    -- a brand-wide conversation to one of the caller's branches (or any branch for central_cs); then SET-42
    IF c.branch_id IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_routed' USING ERRCODE = '55000';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = c.tenant_id AND b.id = v_uuid)
       OR (a.role <> 'central_cs' AND NOT public.app_branch_allowed(v_uuid)) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
    END IF;
    -- whoever cannot read the inbox of that branch does not keep the chat: nobody there would see that it waits
    IF NOT public.staff_works_at(c.tenant_id, c.assignee_staff_id, v_uuid, ARRAY['central_cs','manager','fo_cashier','bc'], v_now, NULL, NULL) THEN
      c.assignee_staff_id := NULL;
      c.assigned_at := NULL;
    END IF;
    v_assignee := CASE WHEN c.assignee_staff_id IS NULL AND public.inbox_assignment_mode(c.tenant_id, v_uuid, v_now) = 'bergilir'
                       THEN public.inbox_next_assignee(c.tenant_id, v_uuid, v_now) END;
    UPDATE public.conversations SET branch_id = v_uuid, updated_at = v_now,
           assignee_staff_id = coalesce(c.assignee_staff_id, v_assignee), assigned_at = CASE WHEN v_assignee IS NOT NULL THEN v_now ELSE c.assigned_at END
     WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSIF v_action = 'match' THEN
    IF NOT EXISTS (SELECT 1 FROM public.patients pt WHERE pt.tenant_id = c.tenant_id AND pt.id = v_uuid) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
    END IF;
    IF public.promo_number_recorded(c.tenant_id, v_uuid, c.contact_wa_id) THEN
      p := p - 'reason';
    ELSIF NOT p ? 'reason' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: match_reason_required' USING ERRCODE = '55000';
    END IF;
    c.stop_requested_at := (SELECT max(x.stop_requested_at) FROM public.conversations x WHERE x.tenant_id = c.tenant_id AND (x.id = c.id OR x.contact_wa_id = c.contact_wa_id));
    UPDATE public.conversations SET patient_id = public.patient_canonical(c.tenant_id, v_uuid), stop_requested_at = c.stop_requested_at, updated_at = v_now WHERE tenant_id = c.tenant_id AND id = c.id;
    IF c.stop_requested_at IS NOT NULL THEN
      PERFORM public.promo_stop_apply(c.tenant_id, c.branch_id, public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, v_uuid)), c.stop_requested_at);
    END IF;
  ELSIF v_action IN ('close','reopen') THEN
    UPDATE public.conversations SET state = CASE WHEN v_action = 'close' THEN 'closed' ELSE 'open' END, updated_at = v_now
     WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSE
    IF jsonb_typeof(p -> 'labels') IS DISTINCT FROM 'array' OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(p -> 'labels') e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~ '^[a-z][a-z0-9_]{1,30}$') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: labels' USING ERRCODE = '22023';
    END IF;
    UPDATE public.conversations SET labels = ARRAY(SELECT DISTINCT e #>> '{}' FROM jsonb_array_elements(p -> 'labels') e ORDER BY 1), updated_at = v_now
     WHERE tenant_id = c.tenant_id AND id = c.id;
  END IF;
  PERFORM public.audit_append('settings_change', 'conversation', c.id, 'success', 'inbox_' || v_action || coalesce('_' || (p ->> 'reason'), ''));
  RETURN (SELECT jsonb_build_object('id', x.id, 'branch_id', x.branch_id, 'assignee_staff_id', x.assignee_staff_id, 'patient_id', x.patient_id,
                  'state', x.state, 'labels', to_jsonb(x.labels)) FROM public.conversations x WHERE x.tenant_id = c.tenant_id AND x.id = c.id);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: update' USING ERRCODE = '22023';
END
$function$;
