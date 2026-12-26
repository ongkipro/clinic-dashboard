-- 0343_copy_ready_date: q-privacy
-- Decision 13 (DECIDED-q-privacy.md): within 3x24 hours the applicant hears when the copy is ready (PP 33/2026 Pasal 78(2)). The officer writes the date and
-- the branch where it is collected; a new date is a new row. The request stays open until the copy is handed over. Expand only.
CREATE TABLE public.record_copy_ready_dates (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  request_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  ready_on date NOT NULL,
  set_by uuid NOT NULL,
  set_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT record_copy_ready_dates_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT record_copy_ready_dates_request_fk FOREIGN KEY (tenant_id, request_id) REFERENCES public.data_subject_requests(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT record_copy_ready_dates_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT record_copy_ready_dates_set_by_fk FOREIGN KEY (tenant_id, set_by) REFERENCES public.staff(tenant_id, id) ON DELETE RESTRICT
)
--> statement-breakpoint
CREATE INDEX record_copy_ready_dates_request_idx ON public.record_copy_ready_dates USING btree (tenant_id, request_id, set_at)
--> statement-breakpoint
ALTER TABLE public.record_copy_ready_dates ENABLE ROW LEVEL SECURITY
--> statement-breakpoint
REVOKE ALL ON public.record_copy_ready_dates FROM PUBLIC
--> statement-breakpoint
CREATE TRIGGER record_copy_ready_dates_guard BEFORE INSERT OR UPDATE OR DELETE ON public.record_copy_ready_dates FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only()
--> statement-breakpoint
ALTER TABLE public.record_copy_ready_dates ENABLE ALWAYS TRIGGER record_copy_ready_dates_guard
--> statement-breakpoint
CREATE TRIGGER record_copy_ready_dates_no_truncate BEFORE TRUNCATE ON public.record_copy_ready_dates FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable()
--> statement-breakpoint
ALTER TABLE public.record_copy_ready_dates ENABLE ALWAYS TRIGGER record_copy_ready_dates_no_truncate
--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.record_copy_ready_dates', 'tenant-shared', 'privacy', '{}', 'record_copy_ready_set (src/modules/privacy/copy-tasks.ts)', 'the branch where the copy is collected')
--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.record_copy_ready_dates', 'never')
--> statement-breakpoint
CREATE FUNCTION public.record_copy_ready_set(p_request uuid, p_branch uuid, p_on date) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
DECLARE
  a record := public.privacy_actor('data_request');
  r public.data_subject_requests := public.dsr_open(a, p_request);
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
  v_id uuid;
BEGIN
  IF r."right" <> 'access' OR r.patient_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: link_invalid_for_request' USING ERRCODE = '22023';
  END IF;
  IF r.identity_verified_at IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: identity_unverified' USING ERRCODE = '55000';
  END IF;
  IF p_on IS NULL OR p_on < v_today OR p_on > v_today + 60 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: ready_on' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = p_branch AND v.patient_id = ANY (public.dsr_subject_cluster(a.tenant_id, r.patient_id))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.record_copy_ready_dates (tenant_id, request_id, branch_id, ready_on, set_by) VALUES (a.tenant_id, r.id, p_branch, p_on, a.staff_id) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'record_copy_ready', v_id, 'success', 'record_copy_ready_set');
  RETURN v_id;
END $function$
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_ready_set(uuid, uuid, date) FROM PUBLIC
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_copy_ready_set(uuid, uuid, date) TO clinic_app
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
        'approved_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id = t.approved_by))
      FROM public.record_copy_tasks t JOIN public.branches b ON b.tenant_id = t.tenant_id AND b.id = t.branch_id WHERE t.tenant_id = a.tenant_id AND t.request_id = r.id));
END $function$
