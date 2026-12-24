-- 0355_copy_file_known: d-lead
-- The officer who records the hand-over of a record copy had to pick the PDF from the own computer, although the app gives that file only to the branch,
-- and any PDF was accepted. The app now notes the fingerprint of every copy it renders; the hand-over uses it, and refuses the file of another copy.
-- Expand only. No clinical content: a copy id, a SHA-256 and who opened it.
CREATE TABLE public.record_copy_files (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  copy_request_id uuid NOT NULL,
  sha256 text NOT NULL,
  noted_by uuid NOT NULL,
  noted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT record_copy_files_check CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT record_copy_files_copy_fk FOREIGN KEY (tenant_id, copy_request_id) REFERENCES public.record_copy_requests(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT record_copy_files_noted_by_fk FOREIGN KEY (tenant_id, noted_by) REFERENCES public.staff(tenant_id, id) ON DELETE RESTRICT
)
--> statement-breakpoint
CREATE INDEX record_copy_files_copy_idx ON public.record_copy_files USING btree (tenant_id, copy_request_id, noted_at)
--> statement-breakpoint
ALTER TABLE public.record_copy_files ENABLE ROW LEVEL SECURITY
--> statement-breakpoint
REVOKE ALL ON public.record_copy_files FROM PUBLIC
--> statement-breakpoint
CREATE TRIGGER record_copy_files_guard BEFORE INSERT OR UPDATE OR DELETE ON public.record_copy_files FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only()
--> statement-breakpoint
ALTER TABLE public.record_copy_files ENABLE ALWAYS TRIGGER record_copy_files_guard
--> statement-breakpoint
CREATE TRIGGER record_copy_files_no_truncate BEFORE TRUNCATE ON public.record_copy_files FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable()
--> statement-breakpoint
ALTER TABLE public.record_copy_files ENABLE ALWAYS TRIGGER record_copy_files_no_truncate
--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.record_copy_files', 'tenant-shared', 'privacy', '{}', 'record_copy_file_note (src/modules/privacy/copy-tasks.ts)', 'the branch that made the copy')
--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.record_copy_files', 'never')
--> statement-breakpoint
CREATE FUNCTION public.record_copy_file_note(p_copy uuid, p_sha256 text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
-- The server calls this right after it rendered the file. Only for a copy of the active branch that this person just opened; the same file again adds nothing.
DECLARE
  a record := public.record_copy_actor();
BEGIN
  IF p_sha256 IS NULL OR p_sha256 !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: sha256' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.record_copy_requests c WHERE c.tenant_id = a.tenant_id AND c.id = p_copy AND c.branch_id = a.branch_id
     AND EXISTS (SELECT 1 FROM public.audit_events e WHERE e.tenant_id = a.tenant_id AND e.at >= c.requested_at AND e.staff_id = a.staff_id
                    AND e.object_kind = 'record_copy_request' AND e.object_id = c.id AND e.reason_code = 'record_copy_rendered' AND e.outcome = 'success');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: copy request not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.record_copy_files (tenant_id, copy_request_id, sha256, noted_by)
  SELECT a.tenant_id, p_copy, p_sha256, a.staff_id
   WHERE p_sha256 IS DISTINCT FROM (SELECT f.sha256 FROM public.record_copy_files f WHERE f.tenant_id = a.tenant_id AND f.copy_request_id = p_copy ORDER BY f.noted_at DESC, f.id DESC LIMIT 1);
END $function$
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_file_note(uuid, text) FROM PUBLIC
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_copy_file_note(uuid, text) TO clinic_app
--> statement-breakpoint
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
  v_sha text := p_artifact_sha256;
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
     OR p_artifact_sha256 !~ '^[0-9a-f]{64}$'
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
  IF p_handed_off_at < c.requested_at OR p_handed_off_at < r.identity_verified_at
     OR EXISTS (SELECT 1 FROM public.record_copy_tasks t WHERE t.tenant_id = a.tenant_id AND t.request_id = r.id AND t.copy_request_id = p_copy_request AND p_handed_off_at < date_trunc('second', t.approved_at)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: chronology_invalid' USING ERRCODE = '22023';
  END IF;

  -- 0228, 0239 (CLINICAL-39): only the copy that was checked is handed over; without a task only one from before the check.
  IF EXISTS (SELECT 1 FROM public.record_copy_tasks t WHERE t.tenant_id = a.tenant_id AND t.request_id = r.id AND t.copy_request_id IS DISTINCT FROM p_copy_request)
     OR c.needs_check AND NOT EXISTS (SELECT 1 FROM public.record_copy_tasks t WHERE t.tenant_id = a.tenant_id AND t.request_id = r.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: copy_not_approved' USING ERRCODE = '55000';
  END IF;

  -- 0355: the app knows the file it made. Without a fingerprint the last file opened before the hand-over counts; a given one has to be a file of
  -- this copy. A copy from before 0355 has none, so there the officer still gives it.
  IF v_sha IS NULL THEN
    SELECT f.sha256 INTO v_sha FROM public.record_copy_files f WHERE f.tenant_id = a.tenant_id AND f.copy_request_id = c.id
     ORDER BY f.noted_at <= p_handed_off_at DESC, f.noted_at DESC, f.id DESC LIMIT 1;
    IF v_sha IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: file_required' USING ERRCODE = '22023';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.record_copy_files f WHERE f.tenant_id = a.tenant_id AND f.copy_request_id = c.id)
        AND NOT EXISTS (SELECT 1 FROM public.record_copy_files f WHERE f.tenant_id = a.tenant_id AND f.copy_request_id = c.id AND f.sha256 = v_sha) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: file_not_this_copy' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_existing FROM public.record_copy_handoffs WHERE tenant_id = a.tenant_id AND copy_request_id = p_copy_request FOR UPDATE;
  IF FOUND THEN
    IF (p_artifact_sha256 IS NULL OR v_existing.artifact_sha256 = v_sha)
       AND v_existing.handoff_channel = p_channel
       AND v_existing.handed_off_at = p_handed_off_at
       AND v_existing.handoff_ref = v_ref THEN
      RETURN v_existing.id;
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: handoff_already_confirmed' USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.record_copy_handoffs (tenant_id, copy_request_id, artifact_sha256, handoff_channel, handed_off_at, handoff_ref, confirmed_by, confirmed_at)
  VALUES (a.tenant_id, p_copy_request, v_sha, p_channel, p_handed_off_at, v_ref, a.staff_id, v_now)
  RETURNING id INTO v_id;

  PERFORM public.audit_append('export', 'record_copy_request', p_copy_request, 'success', 'record_copy_handoff_confirmed');
  RETURN v_id;
END
$function$
--> statement-breakpoint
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
    'ready', (SELECT jsonb_build_object('ready_on', d.ready_on, 'branch_name', b.name, 'set_at', d.set_at) FROM public.record_copy_ready_dates d
      JOIN public.branches b ON b.tenant_id = d.tenant_id AND b.id = d.branch_id WHERE d.tenant_id = a.tenant_id AND d.request_id = r.id ORDER BY d.set_at DESC, d.id DESC LIMIT 1),
    'task', (SELECT jsonb_build_object('id', t.id, 'branch_id', b.id, 'branch_name', b.name, 'sent_at', t.sent_at, 'approved_at', t.approved_at, 'copy_request_id', t.copy_request_id, 'again', public.record_copy_task_stale(t),
        'file_known', EXISTS (SELECT 1 FROM public.record_copy_files f WHERE f.tenant_id = t.tenant_id AND f.copy_request_id = t.copy_request_id),
        'approved_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id = t.approved_by))
      FROM public.record_copy_tasks t JOIN public.branches b ON b.tenant_id = t.tenant_id AND b.id = t.branch_id WHERE t.tenant_id = a.tenant_id AND t.request_id = r.id));
END $function$
