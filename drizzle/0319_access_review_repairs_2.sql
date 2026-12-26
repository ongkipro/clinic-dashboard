-- 0319_access_review_repairs_2: r-access (second look). Repairs of the second outside review of access, copies, staff and messages. Expand-only: twelve bodies replaced, each starts from its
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
$function$;--> statement-breakpoint

-- 7. After a clinic revoked its WhatsApp account and connected again, the template of the revoked account (the older id) was still chosen by name. It has no number
-- that sends, so every reminder, aftercare message and automatic message was refused. The template of the connected account counts; one place looks it up.
-- automation_template: 0112 body; reminder_scan_tenant (0194) and visit_aftercare (0111): they ask automation_template now.
CREATE OR REPLACE FUNCTION public.automation_template(p_tenant uuid, p_name text, p_category text)
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT t.id FROM public.wa_templates t
    JOIN public.waba_accounts w ON w.tenant_id = t.tenant_id AND w.id = t.waba_id AND w.state <> 'revoked'
   WHERE t.tenant_id = p_tenant AND t.name = p_name AND t.status = 'approved' AND t.category = p_category
   ORDER BY t.language = 'id' DESC, t.id LIMIT 1
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.reminder_scan_tenant(p_tenant uuid, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '15s'
AS $function$
DECLARE
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  ap public.appointments;
  v_tz text;
  v_set jsonb;
  v_kind text;
  v_due timestamptz;
  v_local timestamp;
  v_tpl uuid;
  v_out uuid;
  v_queued integer := 0;
  v_refused integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'reminder_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR ap IN SELECT a.* FROM public.appointments a
             JOIN public.tenants_registry tr ON tr.id = a.tenant_id AND tr.lifecycle_state IN ('onboarding','live','suspended')
            WHERE a.tenant_id = p_tenant AND a.state IN ('booked','confirmed') AND a.starts_at > v_now AND a.starts_at < v_now + interval '2 days'
            ORDER BY a.tenant_id, a.starts_at, a.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || ap.tenant_id::text, 0));
    SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id;
    v_local := v_now AT TIME ZONE v_tz;
    CONTINUE WHEN v_local::time < time '07:00' OR v_local::time >= time '21:00';
    v_set := public.reminder_setting(ap.tenant_id, ap.branch_id, v_now);
    FOREACH v_kind IN ARRAY ARRAY['h1','same_day'] LOOP
      CONTINUE WHEN EXISTS (SELECT 1 FROM public.appointment_reminders r WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = v_kind);
      v_due := public.reminder_due_at(ap, v_kind, v_set, v_tz);
      CONTINUE WHEN v_now < v_due;
      CONTINUE WHEN v_kind = 'h1' AND v_local::date <> (ap.starts_at AT TIME ZONE v_tz)::date - 1;
      v_tpl := public.automation_template(ap.tenant_id, 'pengingat_janji', 'utility');
      IF v_tpl IS NULL THEN
        v_refused := v_refused + 1;
        CONTINUE;
      END IF;
      BEGIN
        v_out := public.outbound_enqueue_do(ap.tenant_id, 'reminder:' || ap.id::text || ':' || v_kind, 'care_reminder', ap.patient_id, ap.branch_id,
                                            v_tpl, 'appointment', ap.id, v_local::date, NULL, NULL, v_now);
        INSERT INTO public.appointment_reminders (tenant_id, branch_id, appointment_id, patient_id, kind, outbound_id, due_at, created_at)
        VALUES (ap.tenant_id, ap.branch_id, ap.id, public.patient_canonical(ap.tenant_id, ap.patient_id), v_kind, v_out, v_due, v_now);
        v_queued := v_queued + 1;
      EXCEPTION WHEN SQLSTATE '55000' OR SQLSTATE 'P0002' OR SQLSTATE '22023' THEN
        -- '55000' also matches its class: a lock that was not free within the limit (55P03) is the scan's error, never a refusal
        IF SQLSTATE NOT IN ('55000','P0002','22023') THEN RAISE; END IF;
        -- only the enqueue refusals are swallowed (no phone, no sendable number, template unusable / not found); anything else raises
        v_refused := v_refused + 1;
      END;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('queued', v_queued, 'refused', v_refused);
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.visit_aftercare()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_versions uuid[];
  v_tpl uuid;
  v_tz text;
  v_out uuid;
BEGIN
  IF OLD.closed_at IS NOT NULL OR NEW.closed_at IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  v_versions := public.aftercare_versions(NEW.tenant_id, NEW.id);
  IF cardinality(v_versions) = 0 THEN
    RETURN NULL;
  END IF;
  v_tpl := public.automation_template(NEW.tenant_id, 'perawatan_anda', 'utility');
  SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.branch_id;
  -- review r2 P3-2: queue first, then the notice carries the queued row (NULL when refused or without a template)
  IF v_tpl IS NOT NULL THEN
    BEGIN
      v_out := public.outbound_enqueue_do(NEW.tenant_id, 'aftercare:' || NEW.id::text, 'aftercare', NEW.patient_id, NEW.branch_id, v_tpl,
                                          'visit', NEW.id, (NEW.closed_at AT TIME ZONE coalesce(v_tz, 'Asia/Jakarta'))::date, NULL, NULL, NEW.closed_at);
    EXCEPTION WHEN SQLSTATE '55000' OR SQLSTATE 'P0002' OR SQLSTATE '22023' THEN
      v_out := NULL;
    END;
  END IF;
  INSERT INTO public.aftercare_notices (tenant_id, branch_id, visit_id, patient_id, catalog_version_ids, outbound_id, created_at)
  VALUES (NEW.tenant_id, NEW.branch_id, NEW.id, public.patient_canonical(NEW.tenant_id, NEW.patient_id), v_versions, v_out, NEW.closed_at)
  ON CONFLICT (tenant_id, visit_id) DO NOTHING;
  RETURN NULL;
END
$function$;--> statement-breakpoint

-- 8. The chat said "no upcoming appointment" as soon as the patient had confirmed it. Newest body (0246); one state more.
CREATE OR REPLACE FUNCTION public.inbox_thread_get(p_conversation uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  c public.conversations;
  v_now timestamptz;
  v_cluster uuid[];
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.tenant_actor_lock() x;
  IF a.role NOT IN ('owner','central_cs','manager','fo_cashier','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the inbox' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.conversations x WHERE x.tenant_id = a.tenant_id AND x.id = p_conversation;
  IF c.id IS NULL OR NOT public.inbox_readable(c.tenant_id, c.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: conversation not found' USING ERRCODE = 'P0002';
  END IF;
  v_now := clock_timestamp();
  v_cluster := CASE WHEN c.patient_id IS NOT NULL THEN public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, c.patient_id)) END;
  RETURN jsonb_build_object('role', a.role, 'can_write', a.role <> 'owner', 'now', v_now,
    'promo', CASE WHEN NOT public.campaign_gate_open(c.tenant_id) THEN 'locked' WHEN c.patient_id IS NOT NULL AND public.promo_number_recorded(c.tenant_id, c.patient_id, c.contact_wa_id)
                       AND public.promo_allowed(c.tenant_id, c.patient_id) THEN 'open' ELSE 'refused' END,
    'conversation', jsonb_build_object('id', c.id, 'branch_id', c.branch_id, 'contact_wa_id', c.contact_wa_id, 'contact_name_enc', c.contact_name_enc,
      'patient_id', c.patient_id, 'assignee_staff_id', c.assignee_staff_id, 'state', c.state, 'labels', to_jsonb(c.labels), 'stop_requested_at',
      CASE WHEN c.patient_id IS NOT NULL AND public.promo_allowed(c.tenant_id, c.patient_id) THEN NULL ELSE c.stop_requested_at END,
      'window_expires_at', c.window_expires_at, 'window_open', c.window_expires_at IS NOT NULL AND v_now < c.window_expires_at,
      'sending', public.inbox_can_send(c.tenant_id, c.waba_id, c.wa_number_id)),
    'messages', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'direction', m.direction, 'sent_via', m.sent_via, 'kind', m.kind,
        'body_enc', m.body_enc, 'template_name', (SELECT t.name FROM public.wa_templates t WHERE t.tenant_id = m.tenant_id AND t.id = m.template_id),
        'media_mime_type', m.media_mime_type, 'status', m.status, 'at', coalesce(m.provider_at, m.sent_at, m.created_at),
        'author_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = m.tenant_id AND s.id = m.author_staff_id))
        ORDER BY coalesce(m.provider_at, m.sent_at, m.created_at), m.id)
      FROM public.messages m WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id), '[]'::jsonb),
    'patient', CASE WHEN c.patient_id IS NULL THEN NULL ELSE (SELECT jsonb_build_object('id', pt.id, 'full_name', pt.full_name, 'mrn', pt.mrn,
        'marketing_consent', EXISTS (SELECT 1 FROM public.consents k WHERE k.tenant_id = c.tenant_id AND k.purpose = 'marketing_wa'
                                       AND k.withdrawn_at IS NULL AND k.patient_id = ANY (v_cluster)),
        'next_appointment_at', (SELECT min(ap.starts_at) FROM public.appointments ap WHERE ap.tenant_id = c.tenant_id AND ap.patient_id = ANY (v_cluster)
                                  AND ap.starts_at >= v_now AND ap.state IN ('booked','confirmed')))
      FROM public.patients pt WHERE pt.tenant_id = c.tenant_id AND pt.id = public.patient_canonical(c.tenant_id, c.patient_id)) END,
    'templates', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'language', t.language, 'category', t.category,
        'param_count', t.param_count, 'body', t.body) ORDER BY t.name, t.language)
      FROM public.wa_templates t WHERE t.tenant_id = c.tenant_id AND t.waba_id = c.waba_id AND t.status = 'approved' AND t.name <> 'ajakan_ulasan'), '[]'::jsonb));
END
$function$;--> statement-breakpoint

-- 9. The rows of a new schedule of the same receivable carried the step names of the old one, so an overdue row made no task once the old task existed. A later
-- schedule has names of its own (row_1, then v2_row_1). followup_scan_tenant: newest body; the step name only.
CREATE OR REPLACE FUNCTION public.followup_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '15s'
AS $function$
DECLARE
  t record;
  c record;
  v_now timestamptz := clock_timestamp();
  r record;
  v_today date;
  v_exp date;
  v_d integer;
  v_k integer;
  v_step text;
  v_paid bigint;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'followup_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR t IN SELECT tr.id AS tenant_id FROM public.tenants_registry tr WHERE tr.id = p_tenant AND tr.lifecycle_state IN ('onboarding','live','suspended') ORDER BY tr.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || t.tenant_id::text, 0));
    -- control_due (Scenario PR-30): a scheduled free control whose source line is issued and not refunded, from control_date − 2 to valid_until
    FOR c IN SELECT cc.id, cc.branch_id, cc.patient_id, cc.control_date, cc.valid_until, il.invoice_id, il.plan_item_id
               FROM public.consultation_controls cc
               JOIN public.invoice_lines il ON il.tenant_id = cc.tenant_id AND il.id = cc.invoice_line_id
               JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id AND i.state = 'issued'
              WHERE cc.tenant_id = t.tenant_id AND cc.state = 'scheduled'
                AND NOT public.consultation_line_refunded(cc.tenant_id, cc.invoice_line_id, NULL, 0) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < c.control_date - 2 OR v_today > c.valid_until;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'control_due', 'consultation_control', c.id, 'due', 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id,
          (SELECT pi.plan_id FROM public.plan_items pi WHERE pi.tenant_id = t.tenant_id AND pi.id = c.plan_item_id), c.branch_id, v_now),
        c.control_date - 2, v_now);
    END LOOP;
    -- package_stage (DEC-105): an active, unexpired package with ≥1 redeemed, ≥1 available and no reserved session; the next available session
    -- is due 30 days after the last redemption (a fixed rule, revisable by decision).
    FOR c IN SELECT pk.id, pk.sold_branch_id AS branch_id, pk.patient_id, pk.invoice_id,
                    (SELECT max(s.redeemed_at) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'redeemed') AS last_at,
                    (SELECT min(s.seq) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'available') AS next_seq
               FROM public.packages pk
              WHERE pk.tenant_id = t.tenant_id AND pk.state = 'active' AND public.package_ends_at(pk) > v_now
                AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'redeemed')
                AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'available')
                AND NOT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'reserved') LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < public.followup_branch_today(t.tenant_id, c.branch_id, c.last_at) + 30;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'package_stage', 'package', c.id, 'stage_' || c.next_seq, 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id, NULL, c.branch_id, v_now),
        public.followup_branch_today(t.tenant_id, c.branch_id, c.last_at) + 30, v_now);
    END LOOP;
    -- package_expiry (SET-23): the smallest threshold d already crossed while unused sessions remain; an earlier still-open expiry step of the
    -- package is closed by the scan (dismissed, diganti — no staff).
    FOR c IN SELECT pk.id, pk.sold_branch_id AS branch_id, pk.patient_id, pk.invoice_id, pk.validity_end
               FROM public.packages pk
              WHERE pk.tenant_id = t.tenant_id AND pk.state = 'active' AND public.package_ends_at(pk) > v_now
                AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state IN ('available','reserved')) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      v_exp := public.followup_branch_today(t.tenant_id, c.branch_id, c.validity_end);
      SELECT min(d) INTO v_d FROM (SELECT (x #>> '{}')::integer AS d FROM jsonb_array_elements(public.followup_setting(t.tenant_id, 'SET-23', v_now)) x) th
       WHERE v_today >= v_exp - d;
      CONTINUE WHEN v_d IS NULL OR v_today > v_exp;
      -- a package that was extended gets a new set of steps for its new last day (d7, then d7_x1): a closed step is never made again
      v_step := 'd' || v_d || coalesce((SELECT '_x' || count(*) FROM public.package_extensions x WHERE x.tenant_id = t.tenant_id AND x.package_id = c.id AND x.kind <> 'restore' HAVING count(*) > 0), '');
      v_k := public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'package_expiry', 'package', c.id, v_step, 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id, NULL, c.branch_id, v_now), v_exp - v_d, v_now);
      v_n := v_n + v_k;
      UPDATE public.followups SET state = 'dismissed', outcome = 'diganti', closed_at = v_now, updated_at = v_now
       WHERE tenant_id = t.tenant_id AND rule_code = 'package_expiry' AND source_id = c.id AND state = 'open' AND step <> v_step;
    END LOOP;
    -- instalment_locked: an active package schedule whose package still has an available session; each row past due and not covered by
    -- what was paid since the schedule was set (the T-083 coverage rule).
    FOR c IN SELECT s.id AS schedule_id, s.branch_id, s.patient_id, s.package_id, s.base_paid
               FROM public.instalment_schedules s JOIN public.packages pk ON pk.tenant_id = s.tenant_id AND pk.id = s.package_id AND pk.state = 'active'
              WHERE s.tenant_id = t.tenant_id AND s.state = 'active' AND s.package_id IS NOT NULL
                AND EXISTS (SELECT 1 FROM public.package_sessions ps WHERE ps.tenant_id = pk.tenant_id AND ps.package_id = pk.id AND ps.state = 'available') LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      v_paid := public.instalment_target_paid(t.tenant_id, c.package_id, NULL) - c.base_paid;
      FOR r IN SELECT x.id, x.due_on, sum(x.amount) OVER (ORDER BY x.seq) AS cum FROM public.instalment_rows x
                WHERE x.tenant_id = t.tenant_id AND x.schedule_id = c.schedule_id ORDER BY x.seq LOOP
        CONTINUE WHEN r.due_on >= v_today OR v_paid >= r.cum;
        v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'instalment_locked', 'instalment_row', r.id, 'overdue', 'cs',
          NULL, r.due_on, v_now);
      END LOOP;
    END LOOP;
    -- receivable: an open receivable with a remaining amount; with an active schedule each uncovered row due by today, else one 'open' step.
    FOR c IN SELECT rc.id, rc.branch_id, rc.patient_id, rc.collected_amount, rc.created_at,
                    (SELECT s.id FROM public.instalment_schedules s WHERE s.tenant_id = rc.tenant_id AND s.receivable_id = rc.id AND s.state = 'active') AS schedule_id,
                    (SELECT s.base_paid FROM public.instalment_schedules s WHERE s.tenant_id = rc.tenant_id AND s.receivable_id = rc.id AND s.state = 'active') AS base_paid,
                    (SELECT s.version FROM public.instalment_schedules s WHERE s.tenant_id = rc.tenant_id AND s.receivable_id = rc.id AND s.state = 'active') AS version
               FROM public.receivables rc
              WHERE rc.tenant_id = t.tenant_id AND rc.state = 'open' AND rc.amount - rc.collected_amount - rc.written_off_amount > 0 LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      IF c.schedule_id IS NULL THEN
        v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'receivable', 'receivable', c.id, 'open', 'cs', NULL,
          public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at), v_now);
      ELSE
        FOR r IN SELECT x.seq, x.due_on, sum(x.amount) OVER (ORDER BY x.seq) AS cum FROM public.instalment_rows x
                  WHERE x.tenant_id = t.tenant_id AND x.schedule_id = c.schedule_id ORDER BY x.seq LOOP
          CONTINUE WHEN r.due_on > v_today OR c.collected_amount - c.base_paid >= r.cum;
          v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'receivable', 'receivable', c.id,
            CASE WHEN c.version > 1 THEN 'v' || c.version || '_' ELSE '' END || 'row_' || r.seq, 'cs', NULL,
            r.due_on, v_now);
        END LOOP;
      END IF;
    END LOOP;
    -- plan_unselected (SET-22 kunjungan_kedua): an active plan with a non-removed item neither selected nor on an issued invoice line, the
    -- window after the plan's date passed.
    v_k := (public.followup_setting(t.tenant_id, 'SET-22', v_now) ->> 'kunjungan_kedua')::integer;
    FOR c IN SELECT cp.id, cp.branch_id, cp.patient_id, cp.created_at FROM public.care_plans cp
              WHERE cp.tenant_id = t.tenant_id AND cp.state = 'active'
                AND EXISTS (SELECT 1 FROM public.plan_items pi WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.removed_at IS NULL
                  AND coalesce((SELECT sum(si.quantity) FROM public.selection_items si WHERE si.tenant_id = pi.tenant_id AND si.plan_item_id = pi.id), 0) < pi.qty
                  AND NOT EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id AND i.state = 'issued'
                                   WHERE il.tenant_id = pi.tenant_id AND il.plan_item_id = pi.id)) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at) + v_k;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'plan_unselected', 'care_plan', c.id, 'unselected', 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, NULL, c.id, c.branch_id, v_now),
        public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at) + v_k, v_now);
    END LOOP;
    -- dormant (SET-22 tidak_datang): a canonical patient with a closed visit, no open visit and no live appointment in the cluster, the last
    -- visit older than the threshold; keyed to that last visit (a later visit and a new dormancy make a new step).
    v_k := (public.followup_setting(t.tenant_id, 'SET-22', v_now) ->> 'tidak_datang')::integer;
    FOR c IN SELECT pt.id AS patient_id, lv.id AS visit_id, lv.branch_id, lv.checked_in_at
               FROM public.patients pt
               CROSS JOIN LATERAL (SELECT v.id, v.branch_id, v.checked_in_at FROM public.visits v
                                    WHERE v.tenant_id = pt.tenant_id AND v.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))
                                    ORDER BY v.checked_in_at DESC, v.id DESC LIMIT 1) lv
              WHERE pt.tenant_id = t.tenant_id AND NOT public.patient_is_merged(pt.tenant_id, pt.id)
                AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = pt.tenant_id AND v.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))
                                 AND v.closed_at IS NULL)
                AND NOT EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = pt.tenant_id AND ap.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))
                                 AND public.appointment_live(ap)) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today <= public.followup_branch_today(t.tenant_id, c.branch_id, c.checked_in_at) + v_k;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'dormant', 'patient', c.patient_id,
        'visit_' || replace(c.visit_id::text, '-', ''), 'cs', NULL, public.followup_branch_today(t.tenant_id, c.branch_id, c.checked_in_at) + v_k + 1, v_now);
    END LOOP;
  END LOOP;
  RETURN v_n;
END
$function$;--> statement-breakpoint

-- 10. A typed "konfirmasi" went to the newest reminder even when that appointment was cancelled, so the open appointment stayed unconfirmed. An open appointment
-- comes first. reminder_reply_handle: 0193 body; the order only.
CREATE OR REPLACE FUNCTION public.reminder_reply_handle(p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  rt record;
  m public.messages;
  r public.appointment_reminders;
  o public.outbound_messages;
  v_offset integer;
  ap public.appointments;
  v_now timestamptz := clock_timestamp();
  v_ctx text := p ->> 'context_provider_message_id';
  v_action text := p ->> 'action';
  v_tz text;
  v_fid uuid;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the webhook path is unbound' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'phone_number_id' - 'provider_message_id' - 'action' - 'context_provider_message_id' <> '{}'::jsonb
     OR v_action IS NULL OR v_action NOT IN ('confirm','reschedule') OR p ->> 'provider_message_id' IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reply' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO rt FROM public.waba_route_resolve(p ->> 'phone_number_id');
  IF rt.tenant_id IS NULL THEN
    RETURN 'no_reminder';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || rt.tenant_id::text, 0));
  SELECT * INTO m FROM public.messages x
   WHERE x.tenant_id = rt.tenant_id AND x.provider_message_id = p ->> 'provider_message_id' AND x.direction = 'in';
  IF m.id IS NULL THEN
    RETURN 'no_reminder';
  END IF;
  -- the reminder this reply answers: the quoted template (context id) exactly, else the latest unanswered one in the conversation. A reminder is
  -- a sent message of reminder_scan (its appointment_reminders row) or of the pengingat scenario (its automation_occurrences row, 0193).
  IF v_ctx IS NOT NULL THEN
    SELECT x.* INTO o FROM public.outbound_messages x
     WHERE x.tenant_id = rt.tenant_id AND x.conversation_id = m.conversation_id AND x.state = 'sent' AND x.source_kind = 'appointment'
       AND x.provider_message_id = v_ctx
       AND (EXISTS (SELECT 1 FROM public.appointment_reminders ar WHERE ar.tenant_id = x.tenant_id AND ar.outbound_id = x.id)
            OR EXISTS (SELECT 1 FROM public.automation_occurrences oc WHERE oc.tenant_id = x.tenant_id AND oc.outbound_id = x.id AND oc.scenario = 'pengingat'));
  ELSE
    SELECT x.* INTO o FROM public.outbound_messages x
     WHERE x.tenant_id = rt.tenant_id AND x.conversation_id = m.conversation_id AND x.state = 'sent' AND x.source_kind = 'appointment'
       AND (EXISTS (SELECT 1 FROM public.appointment_reminders ar WHERE ar.tenant_id = x.tenant_id AND ar.outbound_id = x.id AND ar.reply IS NULL)
            OR EXISTS (SELECT 1 FROM public.automation_occurrences oc WHERE oc.tenant_id = x.tenant_id AND oc.outbound_id = x.id AND oc.scenario = 'pengingat')
               AND NOT EXISTS (SELECT 1 FROM public.appointment_reminders ar WHERE ar.tenant_id = x.tenant_id AND ar.outbound_id = x.id))
     ORDER BY EXISTS (SELECT 1 FROM public.appointments q WHERE q.tenant_id = x.tenant_id AND q.id = x.source_id AND q.state IN ('booked','confirmed') AND q.starts_at > v_now) DESC,
              x.sent_at DESC, x.id DESC LIMIT 1;
  END IF;
  IF o.id IS NULL THEN
    RETURN 'no_reminder';
  END IF;
  SELECT * INTO r FROM public.appointment_reminders x WHERE x.tenant_id = o.tenant_id AND x.outbound_id = o.id;
  IF r.reply IS NOT NULL THEN
    RETURN 'already_answered';
  END IF;
  SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = o.tenant_id AND x.id = o.source_id FOR UPDATE;
  IF ap.id IS NULL OR ap.state NOT IN ('booked','confirmed') OR ap.starts_at <= v_now THEN
    RETURN 'appointment_closed';
  END IF;
  IF r.id IS NULL THEN
    -- the scenario's message gets its answer row now (the guard: a reminder starts unanswered)
    SELECT x.offset_days INTO v_offset FROM public.automation_occurrences x
     WHERE x.tenant_id = o.tenant_id AND x.outbound_id = o.id AND x.scenario = 'pengingat';
    INSERT INTO public.appointment_reminders (tenant_id, branch_id, appointment_id, patient_id, kind, outbound_id, due_at, created_at)
    VALUES (ap.tenant_id, ap.branch_id, ap.id, public.patient_canonical(ap.tenant_id, ap.patient_id), 'auto_h' || v_offset, o.id, o.sent_at, v_now)
    RETURNING * INTO r;
  END IF;
  IF v_action = 'confirm' THEN
    UPDATE public.appointment_reminders SET reply = 'confirm', reply_message_id = m.id, replied_at = v_now WHERE tenant_id = r.tenant_id AND id = r.id;
    IF ap.state = 'booked' THEN
      -- a patient's reply has no staff actor (plan r1 P1-2: appointments_state_check admits state_changed_by null for confirmed only)
      UPDATE public.appointments SET state = 'confirmed', state_changed_at = v_now, state_changed_by = NULL WHERE tenant_id = ap.tenant_id AND id = ap.id;
      INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
      VALUES (ap.tenant_id, ap.branch_id, 'AppointmentConfirmed', 'appointment', ap.id, NULL, NULL, v_now,
              jsonb_build_object('appointment_id', ap.id, 'branch_id', ap.branch_id, 'patient_id', ap.patient_id, 'reminder_id', r.id));
    END IF;
    RETURN 'confirmed';
  END IF;
  -- reschedule: a CS task (PR-83); the appointment is unchanged until CS moves it with the T-045 writer
  -- while CS has an open task for this appointment, a repeated request belongs to it (0193)
  SELECT f.id INTO v_fid FROM public.followups f
   WHERE f.tenant_id = ap.tenant_id AND f.rule_code = 'reschedule_request' AND f.source_id = ap.id AND f.state = 'open' ORDER BY f.created_at, f.id LIMIT 1;
  IF v_fid IS NULL THEN
    SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id;
    PERFORM public.followup_create(ap.tenant_id, ap.branch_id, ap.patient_id, 'reschedule_request', 'appointment', ap.id, r.kind, 'cs', NULL,
                                   (v_now AT TIME ZONE v_tz)::date, v_now);
    SELECT f.id INTO v_fid FROM public.followups f
     WHERE f.tenant_id = ap.tenant_id AND f.rule_code = 'reschedule_request' AND f.source_id = ap.id AND f.step = r.kind;
  END IF;
  UPDATE public.appointment_reminders SET reply = 'reschedule', reply_message_id = m.id, replied_at = v_now, followup_id = v_fid
   WHERE tenant_id = r.tenant_id AND id = r.id;
  RETURN 'reschedule_requested';
END
$function$;
