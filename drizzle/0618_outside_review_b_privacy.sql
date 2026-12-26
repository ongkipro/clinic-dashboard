-- 0618_outside_review_b_privacy: rreviewtwo
-- Outside review of 25 December, batch b, privacy (REVIEW-batch-1225-b.md): four functions replaced on their live bodies, same arguments and rights. Nothing stored changes.
-- patient_page_answers (on 0507): other answers under a key that was used are refused, not dropped while the page says that they were sent
CREATE OR REPLACE FUNCTION public.patient_page_answers(p_token_hash text, p_session_hash text, p_key text, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  g record := public.patient_page_writer(p_token_hash, p_session_hash);
  v_branch uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.patient_previsit_answers a WHERE a.tenant_id = g.tenant_id AND a.command_key = p_key AND a.patient_id = g.patient_id) THEN
    IF NOT EXISTS (SELECT 1 FROM public.patient_previsit_answers a WHERE a.tenant_id = g.tenant_id AND a.command_key = p_key AND a.patient_id = g.patient_id AND a.answers = p) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: sent_before' USING ERRCODE = '55000';
    END IF;
    RETURN;
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p = '{}'::jsonb OR p - '{allergy,medication,pregnancy,condition,skincare,prior_treatment,note}'::text[] <> '{}'::jsonb
     OR EXISTS (SELECT 1 FROM jsonb_each(p) e WHERE jsonb_typeof(e.value) <> 'string' OR length(btrim(e.value #>> '{}')) NOT BETWEEN 1 AND 500) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: answers' USING ERRCODE = '22023';
  END IF;
  SELECT ap.branch_id INTO v_branch FROM public.appointments ap WHERE ap.tenant_id = g.tenant_id AND ap.patient_id = ANY (public.patient_cluster(g.tenant_id, public.patient_canonical(g.tenant_id, g.patient_id)))
     AND public.appointment_live(ap) AND ap.ends_at > clock_timestamp() ORDER BY ap.starts_at LIMIT 1;
  IF v_branch IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_appointment' USING ERRCODE = '55000';
  END IF;
  IF (SELECT count(*) FROM public.patient_previsit_answers a WHERE a.tenant_id = g.tenant_id AND a.patient_id = g.patient_id AND a.created_at > clock_timestamp() - interval '1 day') >= 10 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: too_many' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.patient_previsit_answers (tenant_id, branch_id, patient_id, answers, command_key) VALUES (g.tenant_id, v_branch, g.patient_id, p, p_key);
END
$function$;
--> statement-breakpoint
-- patient_page_ask (on 0507): the same for a request to the clinic
CREATE OR REPLACE FUNCTION public.patient_page_ask(p_token_hash text, p_session_hash text, p_key text, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  g record := public.patient_page_writer(p_token_hash, p_session_hash);
  ap public.appointments;
  v_kind text := p ->> 'kind';
  v_branch uuid := g.branch_id;
  v_on date;
  v_id uuid;
BEGIN
  SELECT r.id INTO v_id FROM public.patient_page_requests r WHERE r.tenant_id = g.tenant_id AND r.command_key = p_key AND r.patient_id = g.patient_id;
  IF v_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.patient_page_requests r WHERE r.tenant_id = g.tenant_id AND r.id = v_id AND r.kind = v_kind AND r.note IS NOT DISTINCT FROM nullif(btrim(coalesce(p ->> 'note', '')), '')
                      AND (v_kind NOT IN ('pindah','batal') OR r.appointment_id::text = lower(p ->> 'appointment_id'))
                      AND (v_kind <> 'pindah' OR r.wish_on IS NOT DISTINCT FROM (p ->> 'wish_on')::date AND r.wish_part IS NOT DISTINCT FROM nullif(p ->> 'wish_part', ''))) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: sent_before' USING ERRCODE = '55000';
    END IF;
    RETURN v_id;
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - '{kind,appointment_id,wish_on,wish_part,note}'::text[] <> '{}'::jsonb OR v_kind IS NULL OR v_kind NOT IN ('pindah','batal','tanya','keluhan')
     OR length(btrim(coalesce(p ->> 'note', ''))) > 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: request' USING ERRCODE = '22023';
  END IF;
  IF v_kind IN ('tanya','keluhan') AND length(btrim(coalesce(p ->> 'note', ''))) < 3 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  IF v_kind IN ('pindah','batal') THEN
    ap := public.patient_page_appointment(g.tenant_id, g.patient_id, (p ->> 'appointment_id')::uuid);
    v_branch := ap.branch_id;
    IF EXISTS (SELECT 1 FROM public.patient_page_requests r WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.done_at IS NULL) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: asked_already' USING ERRCODE = '55000';
    END IF;
    v_on := CASE WHEN v_kind = 'pindah' THEN (p ->> 'wish_on')::date END;
    IF v_on IS NOT NULL AND v_on NOT BETWEEN public.safety_today(ap.tenant_id, ap.branch_id) AND public.safety_today(ap.tenant_id, ap.branch_id) + 180 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: wish_on' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF (SELECT count(*) FROM public.patient_page_requests r WHERE r.tenant_id = g.tenant_id AND r.patient_id = g.patient_id AND (r.done_at IS NULL OR r.created_at > clock_timestamp() - interval '1 hour')) >= 5 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: too_many' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.patient_page_requests (tenant_id, branch_id, patient_id, appointment_id, kind, wish_on, wish_part, note, command_key)
  VALUES (g.tenant_id, v_branch, g.patient_id, ap.id, v_kind, v_on, CASE WHEN v_kind = 'pindah' THEN nullif(p ->> 'wish_part', '') END, nullif(btrim(coalesce(p ->> 'note', '')), ''), p_key) RETURNING id INTO v_id;
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
  SELECT g.tenant_id, 'patient_page_request', r, v_branch, 'patient_page_request', v_id FROM unnest(ARRAY['fo_cashier','central_cs','manager']) r;
  RETURN v_id;
END
$function$;
--> statement-breakpoint
-- patient_progress (on its last body): after the visit the stages of plans at other branches are left out, as the other parts are
CREATE OR REPLACE FUNCTION public.patient_progress(p_patient uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.approval_actor();
  v_people uuid[];
  v_here boolean;
  v_doctor boolean;
BEGIN
  IF a.role NOT IN ('doctor','facility_head','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: progress is read by doctor, facility head and BC' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('clinical_read') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: clinical reads are not available' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_people := public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient));
  IF a.branch_id IS NULL OR NOT public.app_branch_allowed(a.branch_id) OR NOT (
       EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.patient_id = ANY (v_people))
       OR EXISTS (SELECT 1 FROM public.appointments x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.patient_id = ANY (v_people))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_here := EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.patient_id = ANY (v_people) AND v.closed_at IS NULL);
  v_doctor := a.role <> 'bc';
  PERFORM public.audit_append('clinical_read', 'patient', p_patient, 'success', 'patient_progress_viewed');
  RETURN jsonb_build_object('role', a.role, 'patient', (SELECT jsonb_build_object('name', p.full_name, 'mrn', p.mrn) FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient),
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    -- something was done at a branch whose data this reader does not see now
    'elsewhere', NOT v_here AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.patient_id = ANY (v_people) AND NOT public.app_branch_allowed(v.branch_id)),
    'treatments', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', e.id, 'at', e.finished_at, 'on', public.stock_local_date(e.tenant_id, e.branch_id, e.finished_at), 'name', cv.name, 'stage', t.stage, 'plan_id', CASE WHEN v_doctor THEN t.plan_id END, 'branch', b.name)) ORDER BY e.finished_at, e.id)
        FROM public.treatment_executions e JOIN public.visits o ON o.tenant_id = e.tenant_id AND o.id = e.visit_id JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
        JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       WHERE e.tenant_id = a.tenant_id AND e.counted AND o.patient_id = ANY (v_people) AND (v_here OR public.app_branch_allowed(e.branch_id))), '[]'::jsonb),
    'products', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'at', d.handed_at, 'on', public.stock_local_date(d.tenant_id, d.branch_id, d.handed_at), 'name', n.name, 'branch', b.name) ORDER BY d.handed_at, d.id)
        FROM public.dispensings d JOIN public.branches b ON b.tenant_id = d.tenant_id AND b.id = d.branch_id JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
        JOIN LATERAL (SELECT c.name FROM public.catalog_versions c WHERE c.tenant_id = si.tenant_id AND c.item_id = si.catalog_item_id ORDER BY c.state = 'active' DESC, c.version DESC LIMIT 1) n ON true
       WHERE d.tenant_id = a.tenant_id AND d.state = 'handed' AND d.patient_id = ANY (v_people) AND (v_here OR public.app_branch_allowed(d.branch_id))), '[]'::jsonb),
    'skin', coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'at', q.created_at, 'on', public.stock_local_date(q.tenant_id, q.branch_id, q.created_at), 'chips', to_jsonb(q.chips), 'by', s.display_name) ORDER BY q.created_at, q.id)
        FROM public.skin_observations q JOIN public.intakes i ON i.tenant_id = q.tenant_id AND i.id = q.intake_id JOIN public.staff s ON s.tenant_id = q.tenant_id AND s.id = q.author_id
       WHERE q.tenant_id = a.tenant_id AND i.patient_id = ANY (v_people) AND cardinality(q.chips) > 0 AND (i.state = 'sent' OR i.author_id = a.staff_id) AND (v_here OR public.app_branch_allowed(q.branch_id))), '[]'::jsonb))
    || CASE WHEN v_doctor THEN jsonb_build_object(
    'exams', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'at', e.signed_at, 'on', public.stock_local_date(e.tenant_id, e.branch_id, v.checked_in_at), 'doctor', s.display_name, 'branch', b.name,
              'template', r.content ->> 'template_key', 'values', r.content -> 'template_values') ORDER BY v.checked_in_at, e.id)
        FROM public.examinations e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
        JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = e.author_id CROSS JOIN LATERAL public.record_current(e.tenant_id, e.id) r
       WHERE e.tenant_id = a.tenant_id AND e.patient_id = ANY (v_people) AND e.state = 'signed' AND jsonb_typeof(r.content -> 'template_values') = 'object' AND r.content ->> 'template_key' IS NOT NULL
         AND (v_here OR public.app_branch_allowed(e.branch_id))), '[]'::jsonb),
    'evaluations', coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'plan_id', q.plan_id, 'title', c.title, 'stage', q.stage, 'result', q.result, 'next_step', q.next_step, 'at', q.recorded_at, 'on', public.stock_local_date(q.tenant_id, q.branch_id, q.recorded_at), 'doctor', s.display_name, 'branch', b.name) ORDER BY q.recorded_at, q.id)
        FROM public.plan_evaluations q JOIN public.care_plans c ON c.tenant_id = q.tenant_id AND c.id = q.plan_id JOIN public.staff s ON s.tenant_id = q.tenant_id AND s.id = q.recorded_by JOIN public.branches b ON b.tenant_id = q.tenant_id AND b.id = q.branch_id
       WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people) AND (v_here OR public.app_branch_allowed(q.branch_id))), '[]'::jsonb),
    'stages', (SELECT coalesce(jsonb_agg(g.x ORDER BY g.n), '[]'::jsonb) FROM jsonb_array_elements(public.plan_stages_given(a.tenant_id, v_people)) WITH ORDINALITY g(x, n)
                WHERE v_here OR EXISTS (SELECT 1 FROM public.care_plans c WHERE c.tenant_id = a.tenant_id AND c.id = (g.x ->> 'plan_id')::uuid AND public.app_branch_allowed(c.branch_id)))) ELSE '{}'::jsonb END;
END
$function$;
--> statement-breakpoint
-- patient_history (on 0545): the score of a survey and a first question only for who may read them where they stand
CREATE OR REPLACE FUNCTION public.patient_history(p_patient uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v_ids uuid[];
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.approval_actor() x;
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read contacts' USING ERRCODE = '42501';
  END IF;
  v_ids := public.patient_cluster(a.tenant_id, public.patient_contact_subject(a.tenant_id, p_patient));
  RETURN jsonb_build_object('rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('at', x.at, 'kind', x.kind, 'what', x.what, 'channel', x.channel, 'result', x.result, 'on', x.next_on, 'note', x.note,
             'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = x.by_id),
             'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = x.branch_id)) ORDER BY x.at DESC, x.kind)
      FROM (SELECT * FROM (
        SELECT c.at, 'contact' AS kind, c.source AS what, c.channel, c.result, c.next_on, c.note, c.by_id, c.branch_id FROM public.patient_contact_rows(a.tenant_id, v_ids) c
        UNION ALL
        SELECT o.sent_at, 'message', o.purpose, 'whatsapp', 'terkirim', NULL, NULL, o.enqueued_by, o.branch_id
          FROM public.outbound_messages o WHERE o.tenant_id = a.tenant_id AND o.patient_id = ANY (v_ids) AND o.sent_at IS NOT NULL
        UNION ALL
        SELECT f.created_at, 'task', f.rule_code, NULL, f.state, f.due_on, NULL, f.assignee_staff_id, f.branch_id
          FROM public.followups f WHERE f.tenant_id = a.tenant_id AND f.patient_id = ANY (v_ids) AND public.followups_readable(f.tenant_id, f.branch_id, f.rule_code, f.role_queue, f.assignee_staff_id)
        UNION ALL
        SELECT t.created_at, 'complaint', 'opened', NULL, t.state, NULL, NULL, NULL, t.branch_id FROM public.complaint_tasks t WHERE t.tenant_id = a.tenant_id AND t.patient_id = ANY (v_ids)
        UNION ALL
        SELECT t.resolved_at, 'complaint', 'closed', NULL, t.state, NULL, NULL, NULL, t.branch_id FROM public.complaint_tasks t WHERE t.tenant_id = a.tenant_id AND t.patient_id = ANY (v_ids) AND t.resolved_at IS NOT NULL
        UNION ALL
        SELECT s.recorded_at, 'survey', CASE WHEN public.surveys_readable(s.tenant_id, s.branch_id) THEN s.score::text END, NULL, NULL, NULL, NULL, s.recorded_by, s.branch_id
          FROM public.surveys s WHERE s.tenant_id = a.tenant_id AND s.patient_id = ANY (v_ids)
        UNION ALL
        SELECT l.created_at, 'lead', l.source, NULL, NULL, NULL, NULL, NULL, l.branch_id
          FROM public.leads l WHERE l.tenant_id = a.tenant_id AND l.patient_id = ANY (v_ids) AND public.leads_readable(l.tenant_id, l.branch_id, l.assignee_staff_id)
      ) y WHERE y.at IS NOT NULL ORDER BY y.at DESC LIMIT 100) x), '[]'::jsonb));
END
$function$;
