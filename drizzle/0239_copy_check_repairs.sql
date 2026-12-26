-- 0239_copy_check_repairs: b-access-2 (review of 0226 and 0228; CLINICAL-39, ACCESS-12, ACCESS-13, ACCESS-23)
-- The check of a record copy is a real check: whoever checks opens the copy without making a newer one, a copy older than a signature or
-- correction is not complete, no copy made from now on goes out unchecked, a task can move to another branch, a closed request leaves the list.
-- Clearing: never without the mark of a known number, never while a reply is going out, never when a number typed on the lead is a patient's.
-- A cleared message leaves a one-way mark of its provider id, so a late or repeated webhook of it brings nothing of the person back.
ALTER TABLE public.record_copy_requests ADD COLUMN needs_check boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE public.record_copy_requests ALTER COLUMN needs_check SET DEFAULT true;--> statement-breakpoint
COMMENT ON COLUMN public.record_copy_requests.needs_check IS 'false: made before 0239, may be handed over without a checked task (CLINICAL-39)';--> statement-breakpoint
-- 0232 gave the vendor's operator role a policy on a table of class never (ACCESS-23).
DROP POLICY IF EXISTS dispensing_releases_operator_read ON public.dispensing_releases;--> statement-breakpoint
REVOKE SELECT ON public.dispensing_releases FROM clinic_operator;--> statement-breakpoint
-- The copy a task is about: the one that was checked, or the newest of its branch since it was sent.
CREATE FUNCTION public.record_copy_task_copy(t public.record_copy_tasks) RETURNS SETOF public.record_copy_requests LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  SELECT q.* FROM public.record_copy_requests q WHERE q.tenant_id = t.tenant_id AND q.branch_id = t.branch_id AND q.record_count > 0
     AND CASE WHEN t.copy_request_id IS NOT NULL THEN q.id = t.copy_request_id
              ELSE q.requested_at >= t.sent_at AND q.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, t.patient_id))) END
   ORDER BY q.requested_at DESC, q.id DESC LIMIT 1
$$;--> statement-breakpoint
-- Was anything that belongs in the copy signed, corrected or added after it was made?
CREATE FUNCTION public.record_copy_outdated(q public.record_copy_requests) RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  SELECT count(*) > q.record_count OR coalesce(bool_or(e.signed_at > q.requested_at
      OR EXISTS (SELECT 1 FROM public.record_versions v WHERE v.tenant_id = e.tenant_id AND v.examination_id = e.id AND v.created_at > q.requested_at)
      OR EXISTS (SELECT 1 FROM public.record_addenda d WHERE d.tenant_id = e.tenant_id AND d.examination_id = e.id AND d.created_at > q.requested_at)
      OR EXISTS (SELECT 1 FROM public.prescriptions p WHERE p.tenant_id = e.tenant_id AND p.visit_id = e.visit_id AND p.signed_at > q.requested_at)
      OR EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = e.tenant_id AND x.visit_id = e.visit_id AND x.finished_at > q.requested_at)), false)
    FROM public.record_copy_rows(q.tenant_id, public.patient_canonical(q.tenant_id, q.patient_id)) e
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_task_copy(public.record_copy_tasks) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_outdated(public.record_copy_requests) FROM PUBLIC;--> statement-breakpoint
-- From 0169. New: the branch of a task opens the copy of the task, whoever made it.
CREATE OR REPLACE FUNCTION public.record_copy_data(p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.record_copy_actor();
  q public.record_copy_requests;
  pt public.patients;
BEGIN
  SELECT * INTO q FROM public.record_copy_requests x WHERE x.tenant_id = a.tenant_id AND x.id = p_request;
  IF NOT FOUND OR q.branch_id <> a.branch_id OR q.requested_by <> a.staff_id AND NOT EXISTS (
       SELECT 1 FROM public.record_copy_tasks t JOIN public.data_subject_requests r ON r.tenant_id = t.tenant_id AND r.id = t.request_id
         JOIN LATERAL public.record_copy_task_copy(t) c ON c.id = q.id
        WHERE t.tenant_id = a.tenant_id AND t.branch_id = a.branch_id
          AND (t.approved_at IS NULL AND r.state <> 'closed' OR t.approved_at > clock_timestamp() - interval '30 days')) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: copy request not found' USING ERRCODE = 'P0002';
  END IF;
  -- The content is read now: after a later signature it would not be what stands in the file.
  IF q.requested_by <> a.staff_id AND public.record_copy_outdated(q) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: copy_outdated' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = q.tenant_id AND id = q.patient_id;
  PERFORM public.audit_append('export', 'record_copy_request', q.id, 'success', 'record_copy_rendered');
  RETURN jsonb_build_object(
    'request_id', q.id, 'requested_at', q.requested_at,
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = q.tenant_id AND b.id = q.branch_id),
    'patient', jsonb_build_object('name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date),
    'clinic', (SELECT legal_name FROM public.tenants WHERE id = q.tenant_id),
    'records', coalesce((SELECT jsonb_agg(jsonb_build_object(
                 'checked_in_at', v.checked_in_at, 'branch_name', b.name, 'timezone', b.timezone,
                 'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.author_id),
                 'signed_at', e.signed_at, 'signed_as', e.signed_as,
                 'signer_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.signed_by),
                 'signer_sip', (SELECT c.number FROM public.staff_credentials c
                                 WHERE c.tenant_id = e.tenant_id AND c.staff_id = e.signed_by AND c.kind = 'sip' AND c.state = 'verified'
                                   AND c.branch_id = e.branch_id AND c.valid_from <= (e.signed_at AT TIME ZONE b.timezone)::date
                                   AND (c.expires_on IS NULL OR c.expires_on >= (e.signed_at AT TIME ZONE b.timezone)::date)
                                 ORDER BY c.valid_from DESC, c.id LIMIT 1),
                 'version', cur.version, 'version_at', cur.created_at, 'version_hash', cur.content_hash,
                 'content', cur.content - 'marks' - 'verifications',
                 'treatments', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'outcome', x.outcome, 'finished_at', x.finished_at,
                                                 'performer', (SELECT display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.performer_staff_id))
                                                 ORDER BY x.finished_at, x.id)
                                          FROM public.treatment_executions x
                                          JOIN public.plan_items pi ON pi.tenant_id = x.tenant_id AND pi.id = x.plan_item_id
                                          JOIN public.catalog_versions cv ON cv.tenant_id = pi.tenant_id AND cv.id = pi.catalog_version_id
                                         WHERE x.tenant_id = e.tenant_id AND x.visit_id = e.visit_id AND x.state = 'finished'), '[]'::jsonb),
                 'prescriptions', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'quantity', i.quantity, 'signa', i.signa, 'external_use', i.external_use)
                                                    ORDER BY i.added_at, i.id)
                                             FROM public.prescriptions p
                                             JOIN public.prescription_items i ON i.tenant_id = p.tenant_id AND i.prescription_id = p.id AND i.removed_at IS NULL
                                             JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id
                                            WHERE p.tenant_id = e.tenant_id AND p.visit_id = e.visit_id AND p.state = 'signed'), '[]'::jsonb),
                 'addenda', public.record_addenda_json(e.tenant_id, e.id))
                 ORDER BY e.signed_at, e.id)
               FROM public.record_copy_rows(q.tenant_id, q.patient_id) e
               CROSS JOIN LATERAL public.record_current(e.tenant_id, e.id) cur
               JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
               JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
-- From 0228. New: an unchecked task may move to another branch.
CREATE OR REPLACE FUNCTION public.record_copy_tasks_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.approved_at IS NOT NULL
     OR to_jsonb(NEW) - ARRAY['branch_id','copy_request_id','approved_by','approved_as','approved_at'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['branch_id','copy_request_id','approved_by','approved_as','approved_at']
     OR NEW.branch_id <> OLD.branch_id AND NEW.approved_at IS NOT NULL THEN
    RAISE EXCEPTION 'a copy task is approved once and never deleted' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;--> statement-breakpoint
-- From 0228. New: branch_id of the task, and the copies from before the check that may still be handed over.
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
    'task', (SELECT jsonb_build_object('id', t.id, 'branch_id', b.id, 'branch_name', b.name, 'sent_at', t.sent_at, 'approved_at', t.approved_at, 'copy_request_id', t.copy_request_id,
        'approved_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id = t.approved_by))
      FROM public.record_copy_tasks t JOIN public.branches b ON b.tenant_id = t.tenant_id AND b.id = t.branch_id WHERE t.tenant_id = a.tenant_id AND t.request_id = r.id));
END $function$;--> statement-breakpoint
-- From 0228. New: a second officer who picks another branch is told, not answered with the first task.
CREATE OR REPLACE FUNCTION public.record_copy_task_send(p_request uuid, p_branch uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.privacy_actor('data_request');
  r public.data_subject_requests := public.dsr_open(a, p_request);
  v_id uuid;
  v_at uuid;
BEGIN
  IF r."right" <> 'access' OR r.patient_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: link_invalid_for_request' USING ERRCODE = '22023';
  END IF;
  IF r.identity_verified_at IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: identity_unverified' USING ERRCODE = '55000';
  END IF;
  SELECT t.id, t.branch_id INTO v_id, v_at FROM public.record_copy_tasks t WHERE t.tenant_id = a.tenant_id AND t.request_id = r.id;
  IF v_id IS NOT NULL AND v_at IS DISTINCT FROM p_branch THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: copy_task_exists' USING ERRCODE = '55000';
  END IF;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = p_branch AND v.patient_id = ANY (public.dsr_subject_cluster(a.tenant_id, r.patient_id))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.record_copy_tasks (tenant_id, request_id, branch_id, patient_id, sent_by, due_at)
  VALUES (a.tenant_id, r.id, p_branch, public.patient_canonical(a.tenant_id, r.patient_id), a.staff_id, r.deadline_at) RETURNING id INTO v_id;
  PERFORM public.audit_append('export', 'record_copy_task', v_id, 'success', 'record_copy_task_sent');
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
  SELECT a.tenant_id, 'record_copy_wanted', x, p_branch, 'record_copy_task', v_id, a.staff_id FROM unnest(ARRAY['doctor','records_officer','facility_head']) x;
  RETURN v_id;
END $function$;--> statement-breakpoint
CREATE FUNCTION public.record_copy_task_move(p_request uuid, p_branch uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
-- The branch does not act: another branch the patient visited makes the copy. The task and its deadline stay; a checked one does not move.
DECLARE
  a record := public.privacy_actor('data_request');
  r public.data_subject_requests := public.dsr_open(a, p_request);
  t public.record_copy_tasks;
BEGIN
  SELECT * INTO t FROM public.record_copy_tasks x WHERE x.tenant_id = a.tenant_id AND x.request_id = r.id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: task not found' USING ERRCODE = 'P0002';
  END IF;
  IF t.approved_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_approved' USING ERRCODE = '55000';
  END IF;
  IF t.branch_id = p_branch THEN
    RETURN t.id;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = p_branch AND v.patient_id = ANY (public.dsr_subject_cluster(a.tenant_id, r.patient_id))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.record_copy_tasks SET branch_id = p_branch WHERE id = t.id;
  PERFORM public.audit_append('export', 'record_copy_task', t.id, 'success', 'record_copy_task_moved');
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
  SELECT a.tenant_id, 'record_copy_wanted', x, p_branch, 'record_copy_task', t.id, a.staff_id FROM unnest(ARRAY['doctor','records_officer','facility_head']) x;
  RETURN t.id;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_task_move(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_copy_task_move(uuid, uuid) TO clinic_app;--> statement-breakpoint
-- From 0228. New: an unchecked task of a closed request is gone, and a copy says whether something was signed after it.
CREATE OR REPLACE FUNCTION public.record_copy_task_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- The tasks of the active branch: the open ones, and those approved in the last 30 days.
DECLARE
  a record := public.record_copy_actor();
  v_now timestamptz := clock_timestamp();
BEGIN
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'patient_id', t.patient_id, 'patient_name', p.full_name, 'mrn', p.mrn, 'sent_at', t.sent_at, 'due_at', t.due_at,
      'approved_at', t.approved_at, 'approved_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id = t.approved_by),
      'copy', CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('id', c.id, 'at', c.requested_at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.requested_by),
              'records', c.record_count, 'outdated', c.outdated) END,
      'may_approve', t.approved_at IS NULL AND c.id IS NOT NULL AND NOT c.outdated AND (a.role = 'doctor' OR a.role = 'facility_head' AND v_now >= t.sent_at + interval '48 hours'))
      ORDER BY t.approved_at NULLS FIRST, t.due_at, t.id), '[]'::jsonb)
    FROM public.record_copy_tasks t
    JOIN public.patients p ON p.tenant_id = t.tenant_id AND p.id = t.patient_id
    JOIN public.data_subject_requests r ON r.tenant_id = t.tenant_id AND r.id = t.request_id
    LEFT JOIN LATERAL (SELECT q.*, public.record_copy_outdated(q) AS outdated FROM public.record_copy_task_copy(t) q) c ON true
   WHERE t.tenant_id = a.tenant_id AND t.branch_id = a.branch_id AND (t.approved_at IS NULL AND r.state <> 'closed' OR t.approved_at > v_now - interval '30 days'));
END $function$;--> statement-breakpoint
-- From 0228. New: refuses a closed request and an outdated copy. The request is locked first, in the order of the officer's commands.
CREATE OR REPLACE FUNCTION public.record_copy_task_approve(p_task uuid, p_copy uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- The check of CLINICAL-39: the right patient, and complete. Not whether the patient may have it. The newest copy counts.
DECLARE
  a record := public.record_copy_actor();
  t public.record_copy_tasks;
  c public.record_copy_requests;
  v_state text;
  v_now timestamptz;
BEGIN
  IF a.role = 'records_officer' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a doctor checks the copy' USING ERRCODE = '42501';
  END IF;
  SELECT r.state INTO v_state FROM public.data_subject_requests r WHERE r.tenant_id = a.tenant_id
     AND r.id = (SELECT x.request_id FROM public.record_copy_tasks x WHERE x.tenant_id = a.tenant_id AND x.id = p_task AND x.branch_id = a.branch_id) FOR SHARE;
  SELECT * INTO t FROM public.record_copy_tasks x WHERE x.tenant_id = a.tenant_id AND x.id = p_task AND x.branch_id = a.branch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: task not found' USING ERRCODE = 'P0002';
  END IF;
  v_now := clock_timestamp();
  IF t.approved_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_approved' USING ERRCODE = '55000';
  END IF;
  IF v_state = 'closed' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: closed' USING ERRCODE = '55000';
  END IF;
  IF a.role = 'facility_head' AND v_now < t.sent_at + interval '48 hours' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: doctor_first' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.record_copy_task_copy(t);
  IF p_copy IS NULL OR c.id IS DISTINCT FROM p_copy THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: copy_changed' USING ERRCODE = '55000';
  END IF;
  IF public.record_copy_outdated(c) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: copy_outdated' USING ERRCODE = '55000';
  END IF;
  UPDATE public.record_copy_tasks SET copy_request_id = p_copy, approved_by = a.staff_id, approved_as = a.role, approved_at = v_now WHERE id = t.id;
  PERFORM public.audit_append('export', 'record_copy_task', t.id, 'success', 'record_copy_task_approved');
  INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, subject_kind, subject_id, raised_by)
  VALUES (a.tenant_id, 'record_copy_checked', t.sent_by, 'data_subject_request', t.request_id, a.staff_id);
  RETURN t.id;
END $function$;--> statement-breakpoint
-- From 0228. New: a copy made from now on needs a checked task.
CREATE OR REPLACE FUNCTION public.dsr_confirm_copy_handoff(p_id uuid, p_copy_request uuid, p_artifact_sha256 text, p_channel text, p_handed_off_at timestamp with time zone, p_handoff_ref text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.privacy_actor('data_request');
  r public.data_subject_requests := public.dsr_open(a, p_id);
  v_now timestamptz := clock_timestamp();
  v_cluster uuid[];
  c public.record_copy_requests;
  v_existing public.record_copy_handoffs;
  v_ref text := NULLIF(btrim(coalesce(p_handoff_ref, '')), '');
  v_id uuid;
BEGIN
  IF r."right" <> 'access' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: link_invalid_for_request' USING ERRCODE = '22023';
  END IF;
  IF r.identity_verified_at IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: identity_unverified' USING ERRCODE = '55000';
  END IF;
  IF r.patient_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: subject_required' USING ERRCODE = '22023';
  END IF;
  IF p_copy_request IS NULL
     OR p_artifact_sha256 IS NULL OR p_artifact_sha256 !~ '^[0-9a-f]{64}$'
     OR p_channel IS NULL OR p_channel NOT IN ('in_person','paper','whatsapp','phone','email')
     OR p_handed_off_at IS NULL OR NOT isfinite(p_handed_off_at) OR p_handed_off_at > v_now
     OR v_ref IS NULL OR length(v_ref) NOT BETWEEN 3 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: handoff_ref_required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO c FROM public.record_copy_requests WHERE tenant_id = a.tenant_id AND id = p_copy_request FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: not_found' USING ERRCODE = 'P0002';
  END IF;
  IF c.record_count <= 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: copy_handoff_unconfirmed' USING ERRCODE = '22023';
  END IF;
  v_cluster := public.dsr_subject_cluster(a.tenant_id, r.patient_id);
  IF NOT (c.patient_id = ANY (v_cluster)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: link_invalid_for_request' USING ERRCODE = '22023';
  END IF;
  IF p_handed_off_at < c.requested_at OR p_handed_off_at < r.identity_verified_at THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: chronology_invalid' USING ERRCODE = '22023';
  END IF;

  -- 0228, 0239 (CLINICAL-39): only the copy that was checked is handed over; without a task only one from before the check.
  IF EXISTS (SELECT 1 FROM public.record_copy_tasks t WHERE t.tenant_id = a.tenant_id AND t.request_id = r.id AND t.copy_request_id IS DISTINCT FROM p_copy_request)
     OR c.needs_check AND NOT EXISTS (SELECT 1 FROM public.record_copy_tasks t WHERE t.tenant_id = a.tenant_id AND t.request_id = r.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: copy_not_approved' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_existing FROM public.record_copy_handoffs WHERE tenant_id = a.tenant_id AND copy_request_id = p_copy_request FOR UPDATE;
  IF FOUND THEN
    IF v_existing.artifact_sha256 = p_artifact_sha256
       AND v_existing.handoff_channel = p_channel
       AND v_existing.handed_off_at = p_handed_off_at
       AND v_existing.handoff_ref = v_ref THEN
      RETURN v_existing.id;
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: handoff_already_confirmed' USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.record_copy_handoffs (tenant_id, copy_request_id, artifact_sha256, handoff_channel, handed_off_at, handoff_ref, confirmed_by, confirmed_at)
  VALUES (a.tenant_id, p_copy_request, p_artifact_sha256, p_channel, p_handed_off_at, v_ref, a.staff_id, v_now)
  RETURNING id INTO v_id;

  PERFORM public.audit_append('export', 'record_copy_request', p_copy_request, 'success', 'record_copy_handoff_confirmed');
  RETURN v_id;
END
$function$;--> statement-breakpoint
-- From 0228. New: a number typed on a lead counts too when it is a patient's, and a reply that is going out waits.
CREATE OR REPLACE FUNCTION public.contact_clearing_scope(p_tenant uuid, p_lead uuid, p_conversation uuid, OUT wa text, OUT leads uuid[], OUT conversations uuid[], OUT blocked text)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- Everything that carries this person's number: the asked lead or chat, and every lead and chat of the same number. `blocked` says why it may
-- not be cleared now: 'patient' (linked to a patient, or the number of a registered patient or guardian), 'complaint' (an open one from the chat),
-- 'processing' (a webhook of the chat still waits for its worker, or a reply queued in the last 10 minutes has no answer yet).
BEGIN
  SELECT coalesce(c.contact_wa_id, ltrim(l.contact_phone, '+')) INTO wa
    FROM (SELECT 1) one
    LEFT JOIN public.leads l ON l.tenant_id = p_tenant AND l.id = p_lead
    LEFT JOIN public.conversations c ON c.tenant_id = p_tenant AND c.id = coalesce(p_conversation, l.conversation_id);
  SELECT coalesce(array_agg(c.id ORDER BY c.id), '{}') INTO conversations FROM public.conversations c
   WHERE c.tenant_id = p_tenant AND c.clearing_id IS NULL
     AND (c.id = p_conversation OR c.contact_wa_id = wa OR c.id = (SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = p_lead));
  SELECT coalesce(array_agg(l.id ORDER BY l.id), '{}') INTO leads FROM public.leads l
   WHERE l.tenant_id = p_tenant AND l.clearing_id IS NULL
     AND (l.id = p_lead OR l.conversation_id = ANY (contact_clearing_scope.conversations) OR l.contact_phone = '+' || wa);
  blocked := CASE
    WHEN EXISTS (SELECT 1 FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (contact_clearing_scope.leads) AND l.patient_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.conversations c WHERE c.tenant_id = p_tenant AND c.id = ANY (contact_clearing_scope.conversations) AND c.patient_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.outbound_messages o WHERE o.tenant_id = p_tenant AND o.conversation_id = ANY (contact_clearing_scope.conversations))
      OR EXISTS (SELECT 1 FROM public.contact_points x WHERE x.tenant_id = p_tenant AND x.value = '+' || wa)
      OR EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = p_tenant AND g.phone = '+' || wa)
      OR EXISTS (SELECT 1 FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (contact_clearing_scope.leads)
                  AND (EXISTS (SELECT 1 FROM public.contact_points x WHERE x.tenant_id = p_tenant AND x.value = l.contact_phone)
                    OR EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = p_tenant AND g.phone = l.contact_phone))) THEN 'patient'
    WHEN EXISTS (SELECT 1 FROM public.complaint_tasks t JOIN public.messages m ON m.tenant_id = t.tenant_id AND m.id = t.message_id
                  WHERE t.tenant_id = p_tenant AND m.conversation_id = ANY (contact_clearing_scope.conversations) AND t.state <> 'resolved') THEN 'complaint'
    WHEN EXISTS (SELECT 1 FROM public.meta_webhook_receipts r JOIN public.messages m ON m.provider_message_id IN (r.provider_event_id, r.target_message_id)
                  WHERE m.tenant_id = p_tenant AND m.conversation_id = ANY (contact_clearing_scope.conversations) AND r.tenant_id = p_tenant AND r.state = 'received')
      OR EXISTS (SELECT 1 FROM public.messages m WHERE m.tenant_id = p_tenant AND m.conversation_id = ANY (contact_clearing_scope.conversations)
                  AND m.status = 'queued' AND m.created_at > clock_timestamp() - interval '10 minutes') THEN 'processing' END;
END $function$;--> statement-breakpoint
CREATE FUNCTION public.contact_cleared_mark(p_provider_id text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  SELECT 'cleared:' || encode(sha256(convert_to(p_provider_id, 'UTF8')), 'hex')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_cleared_mark(text) FROM PUBLIC;--> statement-breakpoint
-- From 0228. New: the mark of the provider id instead of the row's own id.
CREATE OR REPLACE FUNCTION public.messages_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'messages are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM public.conversations c WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.conversation_id AND c.clearing_id IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_cleared' USING ERRCODE = '55000';
  END IF;
  -- 0228: the one change that empties a row: contact_clearing_decide, with its report. Nothing changes a cleared row again.
  IF TG_OP = 'UPDATE' AND OLD.clearing_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_cleared' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.clearing_id IS NOT NULL THEN
    IF NOT public.contact_clearing_live(OLD.tenant_id, NEW.clearing_id) OR num_nonnulls(NEW.body_enc, NEW.body_dek_ref, NEW.media_meta_id) > 0 OR NEW.provider_message_id IS DISTINCT FROM public.contact_cleared_mark(OLD.provider_message_id)
       OR to_jsonb(NEW) - ARRAY['clearing_id','body_enc','body_dek_ref','media_meta_id','media_mime_type','provider_message_id'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['clearing_id','body_enc','body_dek_ref','media_meta_id','media_mime_type','provider_message_id'] THEN
      RAISE EXCEPTION 'a clearing empties the contact and nothing else' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND (
       (to_jsonb(NEW) - 'status' - 'provider_message_id' - 'sent_at' - 'delivered_at' - 'read_at' - 'failed_at')
         IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'provider_message_id' - 'sent_at' - 'delivered_at' - 'read_at' - 'failed_at')
     OR OLD.direction = 'in'
     OR (OLD.provider_message_id IS NOT NULL AND NEW.provider_message_id IS DISTINCT FROM OLD.provider_message_id)
     OR public.message_status_rank(NEW.status) < public.message_status_rank(OLD.status)
     OR (NEW.status = 'failed' AND OLD.status NOT IN ('queued','sent','failed'))
     OR (OLD.status = 'failed' AND NEW.status <> 'failed')) THEN
    RAISE EXCEPTION 'a message keeps its content; its status only advances' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
-- From 0228. New: the mark of the event id instead of the row's own id.
CREATE OR REPLACE FUNCTION public.meta_webhook_receipts_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'webhook receipts are never deleted' USING ERRCODE = '42501';
  END IF;
  -- 0228: the one change that empties a row: contact_clearing_decide, with its report. Nothing changes a cleared row again.
  IF TG_OP = 'UPDATE' AND OLD.clearing_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_cleared' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.clearing_id IS NOT NULL THEN
    IF NOT public.contact_clearing_live(OLD.tenant_id, NEW.clearing_id) OR OLD.state = 'received' OR num_nonnulls(NEW.raw_payload_enc, NEW.payload_dek_ref, NEW.target_message_id) > 0 OR NEW.provider_event_id <> public.contact_cleared_mark(OLD.provider_event_id)
       OR to_jsonb(NEW) - ARRAY['clearing_id','raw_payload_enc','payload_dek_ref','target_message_id','provider_event_id'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['clearing_id','raw_payload_enc','payload_dek_ref','target_message_id','provider_event_id'] THEN
      RAISE EXCEPTION 'a clearing empties the contact and nothing else' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'state' - 'processed_at') IS DISTINCT FROM (to_jsonb(OLD) - 'state' - 'processed_at')
     OR NOT (OLD.state IN ('received','held_out_of_order') AND NEW.state = 'processed') THEN
    RAISE EXCEPTION 'a receipt only moves to processed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
-- From 0105. New: an event of a cleared message is written down without its payload and changes nothing.
CREATE OR REPLACE FUNCTION public.meta_webhook_ingest(p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  rt record;
  v_now timestamptz;
  v_receipt uuid;
  v_kind text := p ->> 'kind';
  c public.conversations;
  v_msg uuid;
  v_at timestamptz;
  v_assignee uuid;
  v_target public.messages;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the webhook path is unbound' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(v_kind, '') NOT IN ('message','status')
     OR p - 'provider_event_id' - 'kind' - 'phone_number_id' - 'body_sha256' - 'raw_payload_enc' - 'payload_dek_ref' - 'contact_wa_id'
          - 'contact_name_enc' - 'contact_name_dek_ref' - 'direction' - 'sent_via' - 'msg_kind' - 'body_enc' - 'body_dek_ref' - 'media_meta_id'
          - 'media_mime_type' - 'provider_message_id' - 'provider_at' - 'target_message_id' - 'observed_status' - 'status_at' <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: event' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO rt FROM public.waba_route_resolve(p ->> 'phone_number_id');
  IF rt.tenant_id IS NULL THEN
    RETURN public.meta_webhook_drop(jsonb_build_object('state', 'dropped_unknown_route', 'provider_event_id', p ->> 'provider_event_id',
      'kind', v_kind, 'phone_number_id', p ->> 'phone_number_id', 'body_sha256', p ->> 'body_sha256', 'error_code', 'unknown_route'));
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || rt.tenant_id::text, 0));
  v_now := clock_timestamp();
  -- another tenant's message (a status for it, or a message with its provider id): dropped and audited, never a duplicate of it (review r1 P2-2)
  IF EXISTS (SELECT 1 FROM public.messages m WHERE m.tenant_id <> rt.tenant_id
              AND m.provider_message_id = CASE WHEN v_kind = 'status' THEN p ->> 'target_message_id' ELSE p ->> 'provider_message_id' END)
     OR EXISTS (SELECT 1 FROM public.meta_webhook_receipts r WHERE r.provider_event_id = p ->> 'provider_event_id' AND r.kind = v_kind
                 AND r.signature_ok AND r.state IN ('received','processed','held_out_of_order') AND r.tenant_id IS DISTINCT FROM rt.tenant_id) THEN
    INSERT INTO public.meta_webhook_receipts (provider_event_id, kind, phone_number_id, tenant_id, signature_ok, state, body_sha256, error_code)
    VALUES (p ->> 'provider_event_id', v_kind, p ->> 'phone_number_id', NULL, true, 'dropped_unknown_route', p ->> 'body_sha256', 'tenant_mismatch')
    RETURNING id INTO v_receipt;
    PERFORM public.waba_audit_service(rt.tenant_id, 'access_denied', 'meta_webhook', v_receipt, 'denied', 'tenant_mismatch');
    RETURN 'dropped';
  END IF;
  -- 0239: a late status or a repeated delivery of a cleared message (ACCESS-12): no payload, no id that holds the number, no new chat
  IF EXISTS (SELECT 1 FROM public.messages m WHERE m.tenant_id = rt.tenant_id AND m.clearing_id IS NOT NULL
              AND m.provider_message_id = public.contact_cleared_mark(CASE WHEN v_kind = 'status' THEN p ->> 'target_message_id' ELSE p ->> 'provider_message_id' END)) THEN
    INSERT INTO public.meta_webhook_receipts (provider_event_id, kind, phone_number_id, tenant_id, signature_ok, state, body_sha256)
    VALUES (public.contact_cleared_mark(p ->> 'provider_event_id'), v_kind, p ->> 'phone_number_id', rt.tenant_id, true, 'duplicate', p ->> 'body_sha256');
    RETURN 'duplicate';
  END IF;
  -- duplicate: the routed tenant's verified live receipt, or the message already stored → a duplicate row, nothing else
  IF EXISTS (SELECT 1 FROM public.meta_webhook_receipts r WHERE r.provider_event_id = p ->> 'provider_event_id' AND r.kind = v_kind
              AND r.signature_ok AND r.state IN ('received','processed','held_out_of_order') AND r.tenant_id = rt.tenant_id)
     OR v_kind = 'message' AND EXISTS (SELECT 1 FROM public.messages m WHERE m.tenant_id = rt.tenant_id AND m.provider_message_id = p ->> 'provider_message_id') THEN
    INSERT INTO public.meta_webhook_receipts (provider_event_id, kind, phone_number_id, tenant_id, signature_ok, state, body_sha256)
    VALUES (p ->> 'provider_event_id', v_kind, p ->> 'phone_number_id', rt.tenant_id, true, 'duplicate', p ->> 'body_sha256');
    RETURN 'duplicate';
  END IF;
  IF v_kind = 'status' THEN
    SELECT * INTO v_target FROM public.messages m WHERE m.tenant_id = rt.tenant_id AND m.provider_message_id = p ->> 'target_message_id';
    INSERT INTO public.meta_webhook_receipts (provider_event_id, kind, phone_number_id, tenant_id, signature_ok, state, body_sha256, raw_payload_enc,
                                              payload_dek_ref, target_message_id, observed_status, status_at, processed_at)
    VALUES (p ->> 'provider_event_id', v_kind, p ->> 'phone_number_id', rt.tenant_id, true,
            CASE WHEN v_target.id IS NULL THEN 'held_out_of_order' ELSE 'processed' END, p ->> 'body_sha256', p ->> 'raw_payload_enc',
            p ->> 'payload_dek_ref', p ->> 'target_message_id', p ->> 'observed_status', (p ->> 'status_at')::timestamptz,
            CASE WHEN v_target.id IS NULL THEN NULL ELSE v_now END);
    IF v_target.id IS NULL THEN
      RETURN 'held';
    END IF;
    PERFORM public.message_apply_status(rt.tenant_id, v_target.id, p ->> 'observed_status', (p ->> 'status_at')::timestamptz);
    RETURN 'processed';
  END IF;
  -- a message: the receipt, the conversation (created on first contact; matched to one canonical patient by phone), the message
  INSERT INTO public.meta_webhook_receipts (provider_event_id, kind, phone_number_id, tenant_id, signature_ok, state, body_sha256, raw_payload_enc,
                                            payload_dek_ref, processed_at)
  VALUES (p ->> 'provider_event_id', v_kind, p ->> 'phone_number_id', rt.tenant_id, true, 'processed', p ->> 'body_sha256', p ->> 'raw_payload_enc',
          p ->> 'payload_dek_ref', v_now);
  v_at := (p ->> 'provider_at')::timestamptz;
  SELECT * INTO c FROM public.conversations x WHERE x.tenant_id = rt.tenant_id AND x.wa_number_id = rt.wa_number_id AND x.contact_wa_id = p ->> 'contact_wa_id' FOR UPDATE;
  IF c.id IS NULL THEN
    v_assignee := CASE WHEN rt.branch_id IS NOT NULL
                        AND public.inbox_assignment_mode(rt.tenant_id, rt.branch_id, v_now) = 'bergilir'
                       THEN public.inbox_next_assignee(rt.tenant_id, rt.branch_id, v_now) END;
    INSERT INTO public.conversations (tenant_id, waba_id, wa_number_id, branch_id, contact_wa_id, contact_name_enc, contact_name_dek_ref, patient_id,
                                      assignee_staff_id, assigned_at, created_at, updated_at)
    VALUES (rt.tenant_id, rt.waba_id, rt.wa_number_id, rt.branch_id, p ->> 'contact_wa_id', p ->> 'contact_name_enc', p ->> 'contact_name_dek_ref',
            (SELECT CASE WHEN count(DISTINCT public.patient_canonical(cp.tenant_id, cp.patient_id)) = 1
                         THEN min(public.patient_canonical(cp.tenant_id, cp.patient_id)::text)::uuid END
               FROM public.contact_points cp WHERE cp.tenant_id = rt.tenant_id AND cp.kind = 'phone' AND cp.value = '+' || (p ->> 'contact_wa_id')),
            v_assignee, CASE WHEN v_assignee IS NOT NULL THEN v_now END, v_now, v_now)
    RETURNING * INTO c;
  END IF;
  INSERT INTO public.messages (tenant_id, conversation_id, direction, sent_via, kind, body_enc, body_dek_ref, media_meta_id, media_mime_type,
                               provider_message_id, status, provider_at, sent_at, created_at)
  VALUES (rt.tenant_id, c.id, p ->> 'direction', coalesce(p ->> 'sent_via', 'cloud_api'), p ->> 'msg_kind', p ->> 'body_enc', p ->> 'body_dek_ref',
          p ->> 'media_meta_id', p ->> 'media_mime_type', p ->> 'provider_message_id',
          CASE WHEN p ->> 'direction' = 'in' THEN 'received' ELSE 'sent' END, v_at, CASE WHEN p ->> 'direction' = 'out' THEN v_at END, v_now)
  RETURNING id INTO v_msg;
  IF p ->> 'direction' = 'in' THEN
    -- a late inbound never moves the window back
    UPDATE public.conversations SET last_inbound_at = greatest(coalesce(last_inbound_at, v_at), v_at),
           window_expires_at = greatest(coalesce(last_inbound_at, v_at), v_at) + interval '24 hours', state = 'open', updated_at = v_now
     WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSE
    -- a Coexistence echo (TD-24): an outbound response; the window unchanged
    UPDATE public.conversations SET last_outbound_at = greatest(coalesce(last_outbound_at, v_at), v_at),
           first_response_at = coalesce(first_response_at, CASE WHEN last_inbound_at IS NOT NULL AND v_at >= last_inbound_at THEN v_at END),
           updated_at = v_now
     WHERE tenant_id = c.tenant_id AND id = c.id;
  END IF;
  PERFORM public.message_apply_held(rt.tenant_id, v_msg, p ->> 'provider_message_id');
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, occurred_at, payload)
  VALUES (rt.tenant_id, c.branch_id, CASE WHEN p ->> 'direction' = 'in' THEN 'MessageReceived' ELSE 'MessageEchoed' END, 'conversation', c.id, v_now,
          jsonb_build_object('conversation_id', c.id, 'message_id', v_msg));
  RETURN 'processed';
EXCEPTION WHEN check_violation OR invalid_text_representation OR invalid_datetime_format THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: event' USING ERRCODE = '22023';
END
$function$;--> statement-breakpoint
-- From 0228. New: every chat in scope is locked before the scope is read for good, and a known number needs a real mark.
CREATE OR REPLACE FUNCTION public.contact_clearing_decide(p_id uuid, p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.privacy_actor('data_request');
  k public.contact_clearings;
  z record;
  l public.leads;
  v_now timestamptz;
  v_state text := p ->> 'state';
  v_events text[];
  v_messages integer := 0;
  v_receipts integer := 0;
BEGIN
  SELECT * INTO k FROM public.contact_clearings x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: clearing request not found' USING ERRCODE = 'P0002';
  END IF;
  IF k.state NOT IN ('open','held') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_decided' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - ARRAY['state','told','method','reason','nothing_open','phone_mark'] <> '{}'::jsonb
     OR v_state IS NULL OR v_state NOT IN ('cleared','held','declined','answered') OR (v_state = 'answered') <> (k.kind = 'question') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p ->> 'told', '') NOT IN ('whatsapp','phone','in_person','letter') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: told' USING ERRCODE = '22023';
  END IF;
  v_now := clock_timestamp();
  IF v_state = 'cleared' THEN
    IF coalesce(p ->> 'method', '') NOT IN ('message_from_number','call_back','in_person') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: method' USING ERRCODE = '22023';
    END IF;
    IF (p -> 'nothing_open') IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: nothing_open' USING ERRCODE = '22023';
    END IF;
    PERFORM 1 FROM public.conversations c WHERE c.tenant_id = a.tenant_id
       AND c.id = ANY ((SELECT s.conversations FROM public.contact_clearing_scope(a.tenant_id, k.lead_id, k.conversation_id) s)::uuid[]) ORDER BY c.id FOR UPDATE;
    SELECT * INTO z FROM public.contact_clearing_scope(a.tenant_id, k.lead_id, k.conversation_id);
    IF z.blocked IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_%', CASE z.blocked WHEN 'patient' THEN 'is_patient' ELSE z.blocked END USING ERRCODE = '55000';
    END IF;
    IF z.wa IS NOT NULL AND coalesce(p ->> 'phone_mark', '') !~ '^[A-Za-z0-9_-]{43}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: phone_mark' USING ERRCODE = '22023';
    END IF;
    SELECT array_agg(m.provider_message_id), count(*) INTO v_events, v_messages FROM public.messages m
     WHERE m.tenant_id = a.tenant_id AND m.conversation_id = ANY (z.conversations);
    SELECT count(*) INTO v_receipts FROM public.meta_webhook_receipts r
     WHERE r.tenant_id = a.tenant_id AND (r.provider_event_id = ANY (v_events) OR r.target_message_id = ANY (v_events));
    UPDATE public.contact_clearings SET state = 'cleared', checked_method = p ->> 'method', told_channel = p ->> 'told', reason_code = NULL,
        phone_mark = CASE WHEN z.wa IS NOT NULL THEN p ->> 'phone_mark' END, lead_count = cardinality(z.leads), conversation_count = cardinality(z.conversations),
        message_count = v_messages, receipt_count = v_receipts, decided_by = a.staff_id, decided_as = a.role, decided_at = v_now
     WHERE id = k.id;
    UPDATE public.meta_webhook_receipts r SET raw_payload_enc = NULL, payload_dek_ref = NULL, target_message_id = NULL, provider_event_id = public.contact_cleared_mark(r.provider_event_id), clearing_id = k.id
     WHERE r.tenant_id = a.tenant_id AND (r.provider_event_id = ANY (v_events) OR r.target_message_id = ANY (v_events));
    UPDATE public.messages m SET body_enc = NULL, body_dek_ref = NULL, media_meta_id = NULL, media_mime_type = NULL,
        provider_message_id = public.contact_cleared_mark(m.provider_message_id), clearing_id = k.id
     WHERE m.tenant_id = a.tenant_id AND m.conversation_id = ANY (z.conversations);
    FOR l IN SELECT * FROM public.leads x WHERE x.tenant_id = a.tenant_id AND x.id = ANY (z.leads) ORDER BY x.id FOR UPDATE LOOP
      UPDATE public.leads x SET contact_name_enc = NULL, contact_name_dek_ref = NULL, contact_phone = NULL, lost_note = NULL, clearing_id = k.id, updated_at = v_now,
          stage = 'lost', lost_reason = coalesce(x.lost_reason, 'minta_dihapus'), lost_at = coalesce(x.lost_at, v_now)
       WHERE x.id = l.id;
      IF l.stage <> 'lost' THEN
        PERFORM public.lead_logged(a, (SELECT x FROM public.leads x WHERE x.id = l.id), 'stage_changed', l.stage, 'minta_dihapus', v_now);
      END IF;
    END LOOP;
    UPDATE public.conversations c SET contact_wa_id = NULL, contact_name_enc = NULL, contact_name_dek_ref = NULL, labels = '{}', state = 'closed', updated_at = v_now, clearing_id = k.id
     WHERE c.tenant_id = a.tenant_id AND c.id = ANY (z.conversations);
  ELSE
    IF v_state <> 'answered' AND NOT coalesce(p ->> 'reason' = ANY (CASE v_state WHEN 'held' THEN ARRAY['payment','complaint','dispute'] ELSE ARRAY['not_owner','withdrawn'] END), false) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
    END IF;
    UPDATE public.contact_clearings SET state = v_state, told_channel = p ->> 'told', reason_code = CASE WHEN v_state <> 'answered' THEN p ->> 'reason' END,
        decided_by = a.staff_id, decided_as = a.role, decided_at = v_now
     WHERE id = k.id;
  END IF;
  PERFORM public.audit_append('settings_change', 'contact_clearing', k.id, 'success',
    CASE v_state WHEN 'cleared' THEN 'contact_cleared' WHEN 'held' THEN 'contact_clearing_held' WHEN 'declined' THEN 'contact_clearing_declined' ELSE 'contact_question_answered' END);
  RETURN v_state;
END $function$;
