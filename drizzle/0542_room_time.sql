-- 0542_room_time: wclini (CF-10, PR-14). Expand only; treatment_executions, its events and every signed note stay as they are.
-- Time in the room: a target in minutes at Anestesi Topikal or Pemulihan, set by a person and counted from the start of that stage (a pause moves it along), the mark
-- "Menunggu Dokter", one notice to whoever set the target when it is over, and the assistant of a treatment that still runs. Nothing starts or ends by itself.
-- The proposed minutes are the last ones used for the same service in this clinic; without them nothing is proposed.
-- treatment_notes_waiting gives the reader's own unsigned notes in full, for one page where each is ticked; the signature itself stays treatment_note_write (0238), once per note.
-- Rollback: the older image ignores the table and the functions.--> statement-breakpoint
CREATE TABLE public.treatment_marks (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  execution_id uuid NOT NULL,
  kind text NOT NULL,
  stage text,
  minutes integer,
  is_on boolean,
  target_id uuid,
  set_by uuid,
  set_as text,
  set_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT treatment_marks_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT treatment_marks_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT treatment_marks_execution_fk FOREIGN KEY (tenant_id, branch_id, visit_id, execution_id) REFERENCES public.treatment_executions(tenant_id, branch_id, visit_id, id) ON DELETE restrict,
  CONSTRAINT treatment_marks_by_fk FOREIGN KEY (tenant_id, set_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT treatment_marks_target_fk FOREIGN KEY (tenant_id, target_id) REFERENCES public.treatment_marks(tenant_id, id) ON DELETE restrict,
  CONSTRAINT treatment_marks_told_key UNIQUE (tenant_id, target_id),
  CONSTRAINT treatment_marks_check CHECK (CASE kind
    WHEN 'target' THEN stage IN ('anesthesia','recovery') AND (minutes IS NULL OR minutes BETWEEN 1 AND 180) AND is_on IS NULL AND target_id IS NULL AND set_by IS NOT NULL AND set_as IN ('doctor','nurse','therapist')
    WHEN 'wait_doctor' THEN stage IS NULL AND minutes IS NULL AND is_on IS NOT NULL AND target_id IS NULL AND set_by IS NOT NULL AND set_as IN ('doctor','nurse','therapist')
    WHEN 'target_told' THEN stage IS NULL AND minutes IS NULL AND is_on IS NULL AND target_id IS NOT NULL AND set_by IS NULL AND set_as IS NULL
    ELSE false END)
);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.treatment_marks', 'tenant-shared', 'treatment', '{}', 'treatment_target_set, treatment_wait_set, treatment_target_scan_tenant (src/modules/treatment/room-time.ts)', 'where the treatment runs');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.treatment_marks', 'never');--> statement-breakpoint
ALTER TABLE public.treatment_marks ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER treatment_marks_guard BEFORE INSERT OR UPDATE OR DELETE ON public.treatment_marks FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.treatment_marks ENABLE ALWAYS TRIGGER treatment_marks_guard;--> statement-breakpoint
CREATE TRIGGER treatment_marks_no_truncate BEFORE TRUNCATE ON public.treatment_marks FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.treatment_marks ENABLE ALWAYS TRIGGER treatment_marks_no_truncate;--> statement-breakpoint
CREATE INDEX treatment_marks_execution_idx ON public.treatment_marks USING btree (tenant_id, execution_id, kind, set_at);--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('room_time_over', 'Waktu di ruang tindakan sudah cukup', '{doctor,nurse,therapist}', '{visit}', false);--> statement-breakpoint
-- The target that counts now: the newest of the stage the treatment is in; null minutes took it away.
CREATE FUNCTION public.treatment_target_now(e public.treatment_executions) RETURNS public.treatment_marks
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.* FROM (SELECT x.* FROM public.treatment_marks x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id AND x.kind = 'target' AND x.stage = e.stage ORDER BY x.set_at DESC, x.id DESC LIMIT 1) m
   WHERE m.minutes IS NOT NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_target_now(public.treatment_executions) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.treatment_target_set(p_execution uuid, p_minutes integer) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  v_id uuid;
BEGIN
  IF e.state = 'finished' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: finished' USING ERRCODE = '55000';
  ELSIF e.stage NOT IN ('anesthesia','recovery') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: stage_moved' USING ERRCODE = '55000';
  ELSIF p_minutes IS NOT NULL AND p_minutes NOT BETWEEN 1 AND 180 OR p_minutes IS NULL AND (public.treatment_target_now(e)).id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: minutes' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.treatment_marks (tenant_id, branch_id, visit_id, execution_id, kind, stage, minutes, set_by, set_as)
  VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, 'target', e.stage, p_minutes, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'treatment_execution', e.id, 'success', 'treatment_target_set');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_target_set(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_target_set(uuid, integer) TO clinic_app;--> statement-breakpoint
-- "Menunggu Dokter": on tells the supervising doctor, else the doctors of the branch (as treatment_reaction_follow, 0492); off tells nobody.
CREATE FUNCTION public.treatment_wait_set(p_execution uuid, p_on boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  v_now boolean;
  v_id uuid;
BEGIN
  IF p_on IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: wait' USING ERRCODE = '22023';
  ELSIF e.state = 'finished' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: finished' USING ERRCODE = '55000';
  END IF;
  SELECT m.is_on INTO v_now FROM public.treatment_marks m WHERE m.tenant_id = e.tenant_id AND m.execution_id = e.id AND m.kind = 'wait_doctor' ORDER BY m.set_at DESC, m.id DESC LIMIT 1;
  IF coalesce(v_now, false) = p_on THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: wait_same' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.treatment_marks (tenant_id, branch_id, visit_id, execution_id, kind, is_on, set_by, set_as)
  VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, 'wait_doctor', p_on, a.staff_id, a.role) RETURNING id INTO v_id;
  IF p_on AND a.role <> 'doctor' THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
    VALUES (e.tenant_id, 'room_needs_doctor', CASE WHEN e.supervisor_staff_id IS NULL THEN 'doctor' END, e.supervisor_staff_id, e.branch_id, 'visit', e.visit_id, a.staff_id);
  END IF;
  PERFORM public.audit_append('settings_change', 'treatment_execution', e.id, 'success', CASE WHEN p_on THEN 'treatment_waits_doctor' ELSE 'treatment_waits_nobody' END);
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_wait_set(uuid, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_wait_set(uuid, boolean) TO clinic_app;--> statement-breakpoint
-- Who helps while the treatment runs: the same rows as the signed correction (0347), so treatment_assistant_of and the commission read one source. The signed note names the last one.
CREATE FUNCTION public.treatment_assistant_set(p_key text, p_execution uuid, p_staff uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  v_performer uuid := public.treatment_performer_of(e.tenant_id, e.id);
  v_now uuid := public.treatment_assistant_of(e.tenant_id, e.id);
  v_reason constant text := 'Ditetapkan saat tindakan berjalan';
  v_id uuid;
BEGIN
  IF e.state = 'finished' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: finished' USING ERRCODE = '55000';
  ELSIF a.staff_id IS DISTINCT FROM v_performer AND a.staff_id IS DISTINCT FROM e.supervisor_staff_id AND a.staff_id IS DISTINCT FROM e.started_by THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: performer_only' USING ERRCODE = '42501';
  ELSIF p_staff IS NOT DISTINCT FROM v_now THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: same_assistant' USING ERRCODE = '22023';
  ELSIF p_staff IS NOT NULL AND (p_staff = v_performer
     OR NOT EXISTS (SELECT 1 FROM unnest(ARRAY['doctor','nurse','therapist']) r(role) WHERE public.consent_staff_role(e.tenant_id, p_staff, e.branch_id, r.role))) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: assistant' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.treatment_assistant_corrections (tenant_id, branch_id, visit_id, execution_id, seq, from_staff_id, to_staff_id, reason, signed_by, signed_as, content_hash, command_key)
  VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, 1 + (SELECT count(*) FROM public.treatment_assistant_corrections c WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id),
          v_now, p_staff, v_reason, a.staff_id, a.role,
          public.record_hash(jsonb_build_object('execution_id', e.id, 'assistant_from', v_now, 'assistant_to', p_staff, 'reason', v_reason, 'signed_by', a.staff_id, 'signed_as', a.role)), p_key)
  RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'treatment_execution', e.id, 'success', 'treatment_assistant_set');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_assistant_set(text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_assistant_set(text, uuid, uuid) TO clinic_app;--> statement-breakpoint
-- Every treatment that runs at the active branch (or on one visit of it): room, people, stage, its clock, the target and the minutes this clinic used last for the same service and stage.
CREATE FUNCTION public.treatment_running(p_visit uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('doctor','nurse','therapist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not use the treatment room' USING ERRCODE = '42501';
  ELSIF NOT public.treatment_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('now', clock_timestamp(), 'running', coalesce((
    SELECT jsonb_agg(jsonb_build_object('execution_id', e.id, 'visit_id', e.visit_id, 'plan_item_id', e.plan_item_id, 'patient_name', p.full_name, 'treatment', cv.name, 'state', e.state, 'stage', e.stage,
             'stage_started_at', e.stage_started_at, 'paused_at', e.paused_at, 'room', (SELECT r.name FROM public.rooms r WHERE r.tenant_id = e.tenant_id AND r.id = e.room_id),
             'performer', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = public.treatment_performer_of(e.tenant_id, e.id)),
             'assistant_id', h.id, 'assistant', h.display_name, 'minutes', (public.treatment_target_now(e)).minutes,
             'may_assist', a.staff_id IN (public.treatment_performer_of(e.tenant_id, e.id), e.supervisor_staff_id, e.started_by),
             'waits_doctor', (SELECT m.set_at FROM (SELECT x.is_on, x.set_at FROM public.treatment_marks x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id AND x.kind = 'wait_doctor' ORDER BY x.set_at DESC, x.id DESC LIMIT 1) m WHERE m.is_on),
             'usual', (SELECT m.minutes FROM public.treatment_marks m JOIN public.treatment_executions o ON o.tenant_id = m.tenant_id AND o.id = m.execution_id
                         JOIN public.plan_items ot ON ot.tenant_id = o.tenant_id AND ot.id = o.plan_item_id JOIN public.catalog_versions ov ON ov.tenant_id = ot.tenant_id AND ov.id = ot.catalog_version_id
                        WHERE m.tenant_id = e.tenant_id AND m.kind = 'target' AND m.minutes IS NOT NULL AND m.stage = e.stage AND ov.item_id = cv.item_id AND o.id <> e.id ORDER BY m.set_at DESC, m.id DESC LIMIT 1))
             ORDER BY e.started_at, e.id)
      FROM public.treatment_executions e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
      JOIN public.patients p ON p.tenant_id = v.tenant_id AND p.id = public.patient_canonical(v.tenant_id, v.patient_id)
      JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
      LEFT JOIN public.staff h ON h.tenant_id = e.tenant_id AND h.id = public.treatment_assistant_of(e.tenant_id, e.id)
     WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.state <> 'finished' AND v.closed_at IS NULL AND (p_visit IS NULL OR e.visit_id = p_visit)), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_running(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_running(uuid) TO clinic_app;--> statement-breakpoint
-- The worker: one notice per target that is over, to the person who set it. A paused treatment waits; a target replaced or a stage left behind tells nobody.
CREATE FUNCTION public.treatment_target_scan_tenant(p_tenant uuid, p_now timestamptz DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  r record;
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'treatment_target_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  -- cheap when nothing runs over: this scan is asked every few seconds
  IF NOT EXISTS (SELECT 1 FROM public.treatment_executions e CROSS JOIN LATERAL public.treatment_target_now(e) m
                  WHERE e.tenant_id = p_tenant AND e.state = 'started' AND e.stage IN ('anesthesia','recovery') AND m.id IS NOT NULL AND e.stage_started_at + make_interval(mins => m.minutes) <= v_now
                    AND NOT EXISTS (SELECT 1 FROM public.treatment_marks x WHERE x.tenant_id = m.tenant_id AND x.target_id = m.id)) THEN
    RETURN 0;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  FOR r IN SELECT e.branch_id, e.visit_id, e.id AS execution_id, m.id AS target_id, m.set_by FROM public.treatment_executions e CROSS JOIN LATERAL public.treatment_target_now(e) m
            WHERE e.tenant_id = p_tenant AND e.state = 'started' AND e.stage IN ('anesthesia','recovery') AND m.id IS NOT NULL AND e.stage_started_at + make_interval(mins => m.minutes) <= v_now
              AND NOT EXISTS (SELECT 1 FROM public.treatment_marks x WHERE x.tenant_id = m.tenant_id AND x.target_id = m.id) LOOP
    INSERT INTO public.treatment_marks (tenant_id, branch_id, visit_id, execution_id, kind, target_id) VALUES (p_tenant, r.branch_id, r.visit_id, r.execution_id, 'target_told', r.target_id);
    INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id) VALUES (p_tenant, 'room_time_over', r.set_by, r.branch_id, 'visit', r.visit_id);
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_target_scan_tenant(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_target_scan_tenant(uuid, timestamptz) TO clinic_app;--> statement-breakpoint
-- The reader's own finished treatments without a signature, each with everything the signature covers, to be read before it is ticked.
CREATE FUNCTION public.treatment_notes_waiting() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v_out jsonb;
BEGIN
  IF NOT public.treatment_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT coalesce(jsonb_agg(public.treatment_record_json(e) || jsonb_build_object('patient_name', p.full_name, 'patient_mrn', p.mrn,
           'points_version', coalesce((SELECT max(x.version) FROM public.treatment_points x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id), 0),
           'product_missing', e.outcome IN ('completed','patient_stop') AND public.note_needs_product(cv.category) AND n.details ->> 'no_product' IS NULL AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.treatment_record_json(e) -> 'materials')),
           'note', CASE WHEN n.id IS NOT NULL THEN jsonb_build_object('body', n.body, 'details_text', public.note_details_text(n.details), 'written_at', n.written_at, 'written_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = n.tenant_id AND s.id = n.written_by)) END)
           ORDER BY e.finished_at, e.id), '[]'::jsonb) INTO v_out
    FROM public.treatment_executions e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id JOIN public.patients p ON p.tenant_id = v.tenant_id AND p.id = public.patient_canonical(v.tenant_id, v.patient_id)
    JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
    LEFT JOIN public.treatment_notes n ON n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.version = 1
   WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND public.treatment_performer_of(e.tenant_id, e.id) = a.staff_id AND e.state = 'finished' AND e.finished_at > clock_timestamp() - interval '14 days' AND e.finished_at >= public.treatment_notes_from()
     AND NOT EXISTS (SELECT 1 FROM public.treatment_notes s WHERE s.tenant_id = e.tenant_id AND s.execution_id = e.id AND s.signed_at IS NOT NULL);
  PERFORM public.audit_append('clinical_read', 'branch', a.branch_id, 'success', 'treatment_notes_waiting_viewed');
  RETURN v_out;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_notes_waiting() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_notes_waiting() TO clinic_app;
