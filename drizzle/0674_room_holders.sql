-- 0674_room_holders: ruang-tim (PRW-01 to PRW-04, PRW-08, PRW-11, INJ-09, ALT-3, ALT-12; PR-14). Expand only, no backfill. Tenancy and roles: REVIEW_REQUIRED.
-- Several nurses at work: who has the patient now and where she is, one source each (visit_holder_now, visit_place_now); Ambil, Ambil Alih and Lepas (treatment_take);
-- a running treatment changes hands and rooms without a change in treatment_executions: performer, assistant, commission and the signed record stay as they were.
-- The clock tells the holder first and the nurses and therapists of the branch five minutes later; a drip has a target too; a room in use says so before a start.
-- Rollback: the older image ignores the new column, keys and functions.
ALTER TABLE public.visit_rooms ADD COLUMN note text CHECK (note IS NULL OR char_length(btrim(note)) BETWEEN 1 AND 200);--> statement-breakpoint
UPDATE public.scope_map SET writer_service = 'treatment_room_set, treatment_take (src/modules/treatment/record.ts)' WHERE table_name = 'public.visit_rooms';--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('room_patient_changed', 'Pasien di ruang diambil alih atau diserahkan', '{doctor,nurse,therapist}', '{visit}', false);--> statement-breakpoint
ALTER TABLE public.treatment_marks DROP CONSTRAINT treatment_marks_check, ADD CONSTRAINT treatment_marks_check CHECK (CASE kind
    WHEN 'target' THEN stage IN ('anesthesia','procedure','recovery') AND (minutes IS NULL OR minutes BETWEEN 1 AND 180) AND is_on IS NULL AND target_id IS NULL AND set_by IS NOT NULL AND set_as IN ('doctor','nurse','therapist')
    WHEN 'wait_doctor' THEN stage IS NULL AND minutes IS NULL AND is_on IS NOT NULL AND target_id IS NULL AND set_by IS NOT NULL AND set_as IN ('doctor','nurse','therapist')
    WHEN 'target_told' THEN stage IS NULL AND minutes IS NULL AND is_on IS NULL AND target_id IS NOT NULL AND set_by IS NULL AND set_as IS NULL
    WHEN 'target_told_all' THEN stage IS NULL AND minutes IS NULL AND is_on IS NULL AND target_id IS NOT NULL AND set_by IS NULL AND set_as IS NULL
    ELSE false END);--> statement-breakpoint
-- one mark of each kind per target: the old key took one of any kind, so the second one would have stopped the scan of the whole clinic
ALTER TABLE public.treatment_marks DROP CONSTRAINT treatment_marks_told_key, ADD CONSTRAINT treatment_marks_target_kind_key UNIQUE (tenant_id, target_id, kind);--> statement-breakpoint
-- May this person perform this version here now: the two rules of the start (0073, 0447), asked together for the room list and for the holder.
CREATE FUNCTION public.treatment_may(p_tenant uuid, p_branch uuid, p_staff uuid, p_version uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.consent_mode(p_tenant, p_branch, p_staff, p_version) IN ('performs','supervised') AND public.performer_credential_valid(p_tenant, p_staff, p_branch, p_version, clock_timestamp())
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_may(uuid, uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- ── One source each: who has her, and where is she ───────────────────────────────────────────────────────────────
-- The newest of two things counts: a start (whoever pressed Mulai) or a row of visit_rooms (Ambil, Ambil Alih, Lepas, Serahkan, Atur Ruang dan Petugas). Between two
-- treatments, when the starter may do none of what is left, nobody has her: she is free for those who may. No row: nobody touched the visit yet.
-- p_may: answers of treatment_may that the caller already has, {"<staff>:<version>": boolean}; the list asks for many visits at once.
CREATE FUNCTION public.visit_holder_now(p_tenant uuid, p_visit uuid, p_may jsonb DEFAULT NULL) RETURNS TABLE (staff_id uuid, since timestamptz, by_start boolean, note text)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v public.visits;
  l record;
  r record;
BEGIN
  SELECT e.branch_id, e.started_by, e.started_at INTO l FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit ORDER BY e.started_at DESC, e.id DESC LIMIT 1;
  SELECT x.staff_id, x.set_at, x.note INTO r FROM public.visit_rooms x WHERE x.tenant_id = p_tenant AND x.visit_id = p_visit ORDER BY x.set_at DESC, x.id DESC LIMIT 1;
  IF l.started_at IS NULL AND r.set_at IS NULL THEN
    RETURN;
  ELSIF l.started_at IS NULL OR r.set_at > l.started_at THEN
    RETURN QUERY SELECT r.staff_id, r.set_at, false, r.note;
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.state <> 'finished') THEN
    SELECT * INTO v FROM public.visits x WHERE x.tenant_id = p_tenant AND x.id = p_visit;
    -- what is still to do today: a later stage of the plan is for another day, unless it was added on this visit (order.ts laterStage); what an earlier visit finished is not listed
    IF (SELECT bool_or(coalesce((p_may ->> (l.started_by || ':' || d.version_id))::boolean, public.treatment_may(p_tenant, l.branch_id, l.started_by, d.version_id))) FROM (
          SELECT DISTINCT o.version_id FROM (
          SELECT t.id, t.catalog_version_id AS version_id FROM public.care_plans c JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
            JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id AND ci.kind = 'service'
           WHERE c.tenant_id = p_tenant AND c.state = 'active' AND c.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, v.patient_id)))
             AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id = t.id)
             AND (t.stage <= (SELECT max(b.stage) FROM public.treatment_executions e JOIN public.plan_items b ON b.tenant_id = e.tenant_id AND b.id = e.plan_item_id WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit)
                  OR public.addition_of_visit(p_tenant, p_visit, t.id)) OFFSET 0) o -- the fence: treatment_item_listed is only asked about what is left
           WHERE public.treatment_item_listed(v, o.id)) d) = false THEN
      l.started_by := NULL;
    END IF;
  END IF;
  RETURN QUERY SELECT l.started_by, l.started_at, true, NULL::text;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_holder_now(uuid, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
-- The room of the newest row that names one, else of the newest start; `since`: from when she is in it without a break, also when a colleague took her over there.
-- No row: not known (the room list then shows the reservation). Lane APT-02 reads this function in step 2: there must not be a second one.
CREATE FUNCTION public.visit_place_now(p_tenant uuid, p_visit uuid) RETURNS TABLE (room_id uuid, since timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH l AS (SELECT e.room_id, e.started_at AS at FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.room_id IS NOT NULL ORDER BY e.started_at DESC, e.id DESC LIMIT 1),
  r AS (SELECT x.room_id, x.set_at AS at FROM public.visit_rooms x WHERE x.tenant_id = p_tenant AND x.visit_id = p_visit
          AND (x.room_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit)) -- before a start 'no room' is an answer; after it she is where she was last
        ORDER BY x.set_at DESC, x.id DESC LIMIT 1),
  n AS (SELECT CASE WHEN r.room_id IS NOT NULL AND (l.at IS NULL OR r.at > l.at) THEN r.room_id ELSE coalesce(l.room_id, r.room_id) END AS room_id,
               CASE WHEN r.room_id IS NOT NULL AND (l.at IS NULL OR r.at > l.at) THEN r.at ELSE coalesce(l.at, r.at) END AS at FROM (SELECT 1) o LEFT JOIN l ON true LEFT JOIN r ON true),
  h AS (SELECT e.room_id, e.started_at AS at FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.room_id IS NOT NULL
        UNION ALL SELECT x.room_id, x.set_at FROM public.visit_rooms x WHERE x.tenant_id = p_tenant AND x.visit_id = p_visit AND x.room_id IS NOT NULL)
  SELECT n.room_id, coalesce((SELECT min(h.at) FROM h WHERE h.room_id = n.room_id AND h.at > coalesce((SELECT max(x.at) FROM h x WHERE x.room_id <> n.room_id), '-infinity')), n.at) FROM n WHERE n.room_id IS NOT NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_place_now(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- A drip that runs: from Mulai Infus (a correction keeps the first time) until Selesai Infus. NULL: none.
CREATE FUNCTION public.treatment_infusion_since(e public.treatment_executions) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT o.recorded_at FROM public.treatment_observations o JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
    JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id AND cv.category = 'infusion'
   WHERE e.state IN ('started','paused') AND o.tenant_id = e.tenant_id AND o.execution_id = e.id AND o.kind = 'start' AND o.corrects IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.treatment_observations x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id AND x.kind = 'end')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_infusion_since(public.treatment_executions) FROM PUBLIC;--> statement-breakpoint
-- When the target that counts now is over: from the start of the stage, for a drip from Mulai Infus (a pause of the treatment does not stop a drip). The scan and the board read only this.
CREATE FUNCTION public.treatment_target_due(e public.treatment_executions) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN e.stage IN ('anesthesia','recovery') THEN e.stage_started_at WHEN e.stage = 'procedure' THEN public.treatment_infusion_since(e) END + make_interval(mins => (public.treatment_target_now(e)).minutes)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_target_due(public.treatment_executions) FROM PUBLIC;--> statement-breakpoint
-- ── Ambil, Ambil Alih, Lepas ────────────────────────────────────────────────────────────────────────────────────
-- Who had her and who has her now are told, never who pressed; an older notice of this visit goes first, so nobody collects them.
CREATE FUNCTION public.room_patient_told(p_tenant uuid, p_branch uuid, p_visit uuid, p_before uuid, p_after uuid, p_by uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.notification_settle(p_tenant, p_visit, '{room_patient_changed}', true);
  INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
  SELECT DISTINCT p_tenant, 'room_patient_changed', s, p_branch, 'visit', p_visit, p_by FROM unnest(ARRAY[p_before, p_after]) s WHERE s IS NOT NULL AND s IS DISTINCT FROM p_by;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.room_patient_told(uuid, uuid, uuid, uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.treatment_take(p_visit uuid, p_seen_staff uuid, p_do text, p_note text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits := public.treatment_visit_locked(a.tenant_id, a.branch_id, p_visit);
  v_note text := nullif(btrim(p_note), '');
  v_holder uuid;
  v_after uuid := CASE WHEN p_do = 'release' THEN NULL ELSE a.staff_id END;
  v_id uuid;
BEGIN
  IF p_do IS NULL OR p_do NOT IN ('take','over','release') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: do' USING ERRCODE = '22023';
  ELSIF v_note IS NOT NULL AND (p_do = 'take' OR char_length(v_note) > 200) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  ELSIF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  SELECT h.staff_id INTO v_holder FROM public.visit_holder_now(v.tenant_id, v.id) h;
  IF p_do = 'release' THEN
    IF v_holder IS DISTINCT FROM a.staff_id THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_yours' USING ERRCODE = '55000';
    ELSIF EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state IN ('started','paused')) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: still_running' USING ERRCODE = '55000';
    END IF;
  ELSIF v_holder = a.staff_id THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_mine' USING ERRCODE = '55000';
  ELSIF v_holder IS NOT NULL AND (p_do = 'take' OR v_holder IS DISTINCT FROM p_seen_staff) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: taken' USING ERRCODE = '55000';
  END IF;
  -- the room goes along: taking never moves her
  INSERT INTO public.visit_rooms (tenant_id, branch_id, visit_id, room_id, staff_id, set_by, set_as, note)
  VALUES (v.tenant_id, v.branch_id, v.id, (SELECT p.room_id FROM public.visit_place_now(v.tenant_id, v.id) p), v_after, a.staff_id, a.role, v_note) RETURNING id INTO v_id;
  PERFORM public.room_patient_told(v.tenant_id, v.branch_id, v.id, v_holder, v_after, a.staff_id);
  PERFORM public.audit_append('settings_change', 'visit', v.id, 'success', CASE WHEN p_do = 'release' THEN 'visit_room_released' WHEN v_holder IS NULL THEN 'visit_room_taken' ELSE 'visit_room_taken_over' END);
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_take(uuid, uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_take(uuid, uuid, text, text) TO clinic_app;--> statement-breakpoint
-- 0238 body: 'seen_staff' (who had her on the screen) and 'note' are optional; without 'seen_staff' (the former app) nothing is compared, but who is replaced is told. With it and without 'room_id' the room stays.
CREATE OR REPLACE FUNCTION public.treatment_room_set(p_visit uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits := public.treatment_visit_locked(a.tenant_id, a.branch_id, p_visit);
  v_room uuid;
  v_staff uuid;
  v_seen uuid;
  v_note text := nullif(btrim(p ->> 'note'), '');
  v_holder uuid;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'room_id' - 'staff_id' - 'seen_staff' - 'note' <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: room' USING ERRCODE = '22023';
  ELSIF char_length(v_note) > 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_room := (p ->> 'room_id')::uuid;
    v_staff := (p ->> 'staff_id')::uuid;
    v_seen := (p ->> 'seen_staff')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: room' USING ERRCODE = '22023';
  END;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  SELECT h.staff_id INTO v_holder FROM public.visit_holder_now(v.tenant_id, v.id) h;
  IF p ? 'seen_staff' AND v_holder IS DISTINCT FROM v_seen THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: taken' USING ERRCODE = '55000';
  END IF;
  -- a running treatment always has somebody; the former app names nobody when it only sets the room, so there the holder stays
  IF v_staff IS NULL AND v_holder IS NOT NULL AND EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state IN ('started','paused')) THEN
    IF p ? 'seen_staff' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: still_running' USING ERRCODE = '55000';
    END IF;
    v_staff := v_holder;
  END IF;
  IF v_room IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.tenant_id = v.tenant_id AND r.branch_id = v.branch_id AND r.id = v_room AND r.kind = 'treatment' AND r.is_active) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: room not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_staff IS NOT NULL AND NOT (public.consent_staff_role(v.tenant_id, v_staff, v.branch_id, 'doctor') OR public.consent_staff_role(v.tenant_id, v_staff, v.branch_id, 'nurse')
     OR public.consent_staff_role(v.tenant_id, v_staff, v.branch_id, 'therapist')) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  IF p ? 'seen_staff' AND NOT p ? 'room_id' THEN -- handed over where she is; checked above only for a room somebody chose
    SELECT n.room_id INTO v_room FROM public.visit_place_now(v.tenant_id, v.id) n;
  END IF;
  INSERT INTO public.visit_rooms (tenant_id, branch_id, visit_id, room_id, staff_id, set_by, set_as, note) VALUES (v.tenant_id, v.branch_id, v.id, v_room, v_staff, a.staff_id, a.role, v_note) RETURNING id INTO v_id;
  IF v_holder IS DISTINCT FROM v_staff THEN -- also for the former app: nobody is replaced without being told
    PERFORM public.room_patient_told(v.tenant_id, v.branch_id, v.id, v_holder, v_staff, a.staff_id);
  END IF;
  PERFORM public.audit_append('settings_change', 'visit', v.id, 'success', 'visit_room_set');
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.room_patient_notices() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.notification_settle(NEW.tenant_id, NEW.id, '{room_patient_changed}', true);
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.room_patient_notices() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER visits_room_patient_notices AFTER UPDATE OF closed_at ON public.visits FOR EACH ROW WHEN (OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL) EXECUTE FUNCTION public.room_patient_notices();--> statement-breakpoint
-- jit off (as 0672): the planner guesses too many rows and compiled for 0.3 to 0.7 s an answer of 15 ms.
-- 0524 body: the holder, the booked person, the end of the last treatment, what the reader may do, and the end of the own shift.
CREATE OR REPLACE FUNCTION public.treatment_room_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp' SET jit = off
AS $function$
DECLARE
  a record := public.treatment_actor();
  b public.branches;
  v_today date;
  v_lo timestamptz;
  v_hi timestamptz;
  v_may jsonb;
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = a.branch_id;
  IF NOT FOUND OR NOT public.treatment_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  v_lo := v_today::timestamp AT TIME ZONE b.timezone;
  v_hi := (v_today + 1)::timestamp AT TIME ZONE b.timezone;
  -- 0674: may this person treat it, once per person and version: the reader, and who started something on the visit (visit_holder_now asks for her)
  SELECT coalesce(jsonb_object_agg(q.staff_id || ':' || q.version_id, public.treatment_may(a.tenant_id, b.id, q.staff_id, q.version_id)), '{}'::jsonb) INTO v_may FROM (
    SELECT DISTINCT w.staff_id, t.catalog_version_id AS version_id FROM public.visits v CROSS JOIN LATERAL (SELECT public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)) AS ids OFFSET 0) cl
      JOIN public.care_plans c ON c.tenant_id = v.tenant_id AND c.state = 'active' AND c.patient_id = ANY (cl.ids) JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
      CROSS JOIN LATERAL (SELECT a.staff_id UNION SELECT e.started_by FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id) w(staff_id)
     WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id AND (v.closed_at IS NULL AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi OR v.closed_at >= v_lo AND v.closed_at < v_hi)) q;
  RETURN jsonb_build_object('now', clock_timestamp(), 'today', v_today, 'branch_name', b.name, 'me', a.staff_id,
    'shift_end', (SELECT max(public.roster_instant(s.shift_date, s.ends, b.timezone)) FROM public.staff_shifts s WHERE s.tenant_id = a.tenant_id AND s.branch_id = b.id AND s.staff_id = a.staff_id AND s.shift_date = v_today AND s.kind = 'work'),
    'visits', coalesce((
    SELECT jsonb_agg(x.j ORDER BY x.checked_in_at, x.id) FROM (
      SELECT v.id, v.checked_in_at, jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'closed', v.closed_at IS NOT NULL,
               'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'blocker', v.blocker,
               'steps', jsonb_build_object('intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'consent', v.consent, 'payment', v.payment,
                                           'preparation', v.preparation, 'treatment', v.treatment, 'dispensing', v.dispensing),
               'room', coalesce(
                 (SELECT jsonb_build_object('id', r.id, 'name', r.name) FROM public.visit_place_now(v.tenant_id, v.id) pl JOIN public.rooms r ON r.tenant_id = v.tenant_id AND r.id = pl.room_id), -- 0674
                 (SELECT jsonb_build_object('id', r.id, 'name', r.name) FROM public.resource_reservations rr JOIN public.rooms r ON r.tenant_id = rr.tenant_id AND r.id = rr.resource_id
                   WHERE rr.tenant_id = v.tenant_id AND (rr.appointment_id = v.appointment_id OR rr.appointment_id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id)) AND rr.kind = 'room' AND r.kind = 'treatment'
                   ORDER BY rr.active DESC, (rr.appointment_id = v.appointment_id) DESC NULLS LAST, rr.id LIMIT 1)),
               'taken_by', hs.display_name,
               'holder', CASE WHEN hs.id IS NOT NULL THEN jsonb_build_object('id', hs.id, 'name', hs.display_name, 'since', ho.since, 'note', ho.note, 'me', hs.id = a.staff_id) END,
               'booked', (SELECT jsonb_build_object('id', s.id, 'name', s.display_name) FROM public.appointments ap JOIN public.staff s ON s.tenant_id = ap.tenant_id AND s.id = ap.performer_staff_id
                           WHERE ap.tenant_id = v.tenant_id AND ap.id IN (SELECT v.appointment_id UNION ALL SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id)
                           ORDER BY (ap.id = v.appointment_id) DESC NULLS LAST, ap.starts_at, ap.id LIMIT 1),
               'last_finished_at', (SELECT max(e.finished_at) FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id),
               -- "Tugas saya": who treats, assists or supervises, who was set for the patient, or who is booked for the appointment
               'mine', coalesce(ho.staff_id = a.staff_id AND NOT (ho.by_start AND v.treatment = 'done'), false) -- 0674; who only pressed Mulai has nothing more to do once all is done
                 OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND a.staff_id IN (public.treatment_performer_of(e.tenant_id, e.id), public.treatment_assistant_of(e.tenant_id, e.id), e.supervisor_staff_id))
                 OR ho.staff_id IS NULL AND EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = v.tenant_id AND (ap.id = v.appointment_id OR ap.id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id)) AND ap.performer_staff_id = a.staff_id),
               'items', coalesce((
                 SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'name', cv.name, 'stage', t.stage,
                          'execution', x.j) || CASE WHEN x.j IS NULL THEN jsonb_build_object('may', coalesce((v_may ->> (a.staff_id || ':' || t.catalog_version_id))::boolean, false)) ELSE '{}'::jsonb END
                          ORDER BY t.stage, cv.name, t.id)
                   FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
                   JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                   LEFT JOIN LATERAL (SELECT jsonb_build_object('id', e.id, 'state', e.state, 'stage', e.stage, 'stage_started_at', e.stage_started_at, 'paused_at', e.paused_at, 'outcome', e.outcome) AS j
                                        FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id) x ON true
                  WHERE t.tenant_id = v.tenant_id AND t.id IN ( -- 0187: the two sources by their own index; one OR read every plan item
                          SELECT q.id FROM public.care_plans k JOIN public.plan_items q ON q.tenant_id = k.tenant_id AND q.plan_id = k.id AND q.removed_at IS NULL
                           WHERE k.tenant_id = v.tenant_id AND k.state = 'active' AND k.patient_id = ANY (cl.ids) AND public.treatment_item_listed(v, q.id) AND EXISTS (SELECT 1 FROM public.catalog_versions sv JOIN public.catalog_items si ON si.tenant_id = sv.tenant_id AND si.id = sv.item_id AND si.kind = 'service' WHERE sv.tenant_id = q.tenant_id AND sv.id = q.catalog_version_id)
                          UNION SELECT e.plan_item_id FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id)), '[]'::jsonb)
             ) AS j
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
        CROSS JOIN LATERAL (SELECT public.patient_cluster(v.tenant_id, pt.id) AS ids OFFSET 0) cl
        LEFT JOIN LATERAL public.visit_holder_now(v.tenant_id, v.id, v_may) ho ON true
        LEFT JOIN public.staff hs ON hs.tenant_id = v.tenant_id AND hs.id = ho.staff_id
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id
         AND (v.closed_at IS NULL AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi OR v.closed_at >= v_lo AND v.closed_at < v_hi)
         AND (EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id) -- first: a started visit needs no look at its plan
              OR EXISTS (SELECT 1 FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
                       WHERE t.tenant_id = v.tenant_id AND t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY (cl.ids) AND public.treatment_item_listed(v, t.id) AND EXISTS (SELECT 1 FROM public.catalog_versions sv JOIN public.catalog_items si ON si.tenant_id = sv.tenant_id AND si.id = sv.item_id AND si.kind = 'service' WHERE sv.tenant_id = t.tenant_id AND sv.id = t.catalog_version_id)))) x), '[]'::jsonb));
END
$function$;--> statement-breakpoint
-- 0641 body: one key more, 'held': who has the patient now, since when, the message and the room.
CREATE OR REPLACE FUNCTION public.treatment_get(p_visit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  pt public.patients;
  b public.branches;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pt FROM public.patients x WHERE x.tenant_id = v.tenant_id AND x.id = public.patient_canonical(v.tenant_id, v.patient_id);
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = v.tenant_id AND x.id = v.branch_id;
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'treatment_viewed');
  RETURN jsonb_build_object('now', clock_timestamp(),
    'visit', jsonb_build_object('id', v.id, 'closed', v.closed_at IS NOT NULL, 'blocker', v.blocker,
                                'steps', jsonb_build_object('intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'consent', v.consent, 'payment', v.payment,
                                                            'preparation', v.preparation, 'treatment', v.treatment, 'dispensing', v.dispensing)),
    'patient', jsonb_build_object('id', pt.id, 'name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date),
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'name', cv.name, 'kind', ci.kind, 'stage', t.stage, 'qty', t.qty, 'today', CASE WHEN (public.package_covering_session(v.tenant_id, v.id, t.id)).id IS NOT NULL THEN 1 ELSE public.treatment_item_units(v.tenant_id, v.id, t.id) END,
               'blockers', to_jsonb(public.treatment_item_blockers(v, t.id)),
               'performers', coalesce((
                 SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'mode', m.mode,
                          'credential_ok', public.performer_credential_valid(v.tenant_id, s.id, v.branch_id, t.catalog_version_id, clock_timestamp())) ORDER BY s.display_name, s.id)
                   FROM public.staff s
                   CROSS JOIN LATERAL (SELECT public.consent_mode(v.tenant_id, v.branch_id, s.id, t.catalog_version_id) AS mode) m
                  WHERE s.tenant_id = v.tenant_id AND m.mode IN ('performs','supervised')), '[]'::jsonb),
               'execution', (SELECT to_jsonb(e) - 'tenant_id' - 'start_command_key' - 'finish_command_key' || jsonb_build_object('performer_staff_id', public.treatment_performer_of(e.tenant_id, e.id))
                               FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))
             ORDER BY t.stage, cv.name, t.id)
        -- the OR below spans two tables, so treatment_item_listed was asked about every plan item of the clinic. The items of this patient and of this visit first (OFFSET 0), then the same terms.
        FROM (SELECT x.* FROM public.plan_items x WHERE x.tenant_id = v.tenant_id AND x.id = ANY (ARRAY(
                SELECT y.id FROM public.care_plans z JOIN public.plan_items y ON y.tenant_id = z.tenant_id AND y.plan_id = z.id
                 WHERE z.tenant_id = v.tenant_id AND z.patient_id = ANY ((SELECT public.patient_cluster(v.tenant_id, pt.id))::uuid[])
                UNION SELECT e.plan_item_id FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id)) OFFSET 0) t
        JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
        JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
       WHERE t.tenant_id = v.tenant_id AND (t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY ((SELECT public.patient_cluster(v.tenant_id, pt.id))::uuid[]) AND public.treatment_item_listed(v, t.id)
             OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))), '[]'::jsonb),
    'assigned', (SELECT jsonb_build_object('room_id', r.room_id, 'staff_id', r.staff_id) FROM public.visit_room_now(v.tenant_id, v.id) r WHERE r.id IS NOT NULL), -- 0238
    'held', (SELECT jsonb_build_object('staff_id', ho.staff_id, 'name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = v.tenant_id AND s.id = ho.staff_id), 'since', ho.since, 'note', ho.note,
                      'note_by', CASE WHEN ho.note IS NOT NULL THEN (SELECT s.display_name FROM public.visit_room_now(v.tenant_id, v.id) r JOIN public.staff s ON s.tenant_id = v.tenant_id AND s.id = r.set_by) END,
                      'room_id', (SELECT pl.room_id FROM public.visit_place_now(v.tenant_id, v.id) pl)) FROM public.visit_holder_now(v.tenant_id, v.id) ho), -- 0674
    'supervisors', coalesce((
      SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s
       WHERE s.tenant_id = v.tenant_id AND public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'doctor')
         AND public.credential_valid(s.id, v.branch_id, clock_timestamp())), '[]'::jsonb),
    'assistants', coalesce((
      SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s
       WHERE s.tenant_id = v.tenant_id AND (public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'doctor')
             OR public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'nurse') OR public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'therapist'))), '[]'::jsonb),
    'rooms', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY r.name, r.id)
        FROM public.rooms r WHERE r.tenant_id = v.tenant_id AND r.branch_id = v.branch_id AND r.kind = 'treatment' AND r.is_active), '[]'::jsonb),
    'material_requests', coalesce((
      SELECT jsonb_agg(public.material_request_json(r) ORDER BY r.requested_at, r.id)
        FROM public.material_requests r WHERE r.tenant_id = v.tenant_id AND r.branch_id = v.branch_id AND r.visit_id = v.id), '[]'::jsonb),
    'room_depots', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'room_id', d.room_id) ORDER BY d.name, d.id)
        FROM public.depots d WHERE d.tenant_id = v.tenant_id AND d.branch_id = v.branch_id AND d.kind = 'ruang' AND d.active), '[]'::jsonb),
    'stock_items', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', i.id, 'code', lb.code, 'name', lb.name, 'unit', i.unit, 'class', i.material_class) ORDER BY lb.name, i.id)
        FROM public.stock_items i CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE i.tenant_id = v.tenant_id AND i.active), '[]'::jsonb),
    'open_vials', coalesce((
      SELECT jsonb_agg(jsonb_build_object('batch_id', o.batch_id, 'depot_id', o.depot_id, 'remaining', o.remaining, 'use_by', o.use_by,
               'lapsed', public.stock_vial_unfit(o) IS NOT NULL, 'item_name', lb.name, 'unit', si.unit, 'batch_no', sb.batch_no,
               'disposal_pending', EXISTS (SELECT 1 FROM public.stock_disposals sd WHERE sd.tenant_id = o.tenant_id AND sd.vial_id = o.id AND sd.state = 'pending_approval')) ORDER BY o.use_by, o.id)
        FROM public.opened_vials o JOIN public.depots d ON d.tenant_id = o.tenant_id AND d.id = o.depot_id AND d.kind = 'ruang'
        JOIN public.stock_batches sb ON sb.tenant_id = o.tenant_id AND sb.id = o.batch_id
        JOIN public.stock_items si ON si.tenant_id = sb.tenant_id AND si.id = sb.item_id
        CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
       WHERE o.tenant_id = v.tenant_id AND o.branch_id = v.branch_id AND o.state = 'open'
         AND o.batch_id IN (SELECT il.batch_id FROM public.material_issue_lines il WHERE il.tenant_id = v.tenant_id
                              AND il.request_id IN (SELECT r.id FROM public.material_requests r WHERE r.tenant_id = v.tenant_id AND r.visit_id = v.id))), '[]'::jsonb));
END
$function$;--> statement-breakpoint
-- ── The clock ────────────────────────────────────────────────────────────────────────────────────────────────────
-- 0542 body: a target also for a drip that runs.
CREATE OR REPLACE FUNCTION public.treatment_target_set(p_execution uuid, p_minutes integer) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  v_id uuid;
BEGIN
  IF e.state = 'finished' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: finished' USING ERRCODE = '55000';
  ELSIF e.stage NOT IN ('anesthesia','recovery') AND (e.stage <> 'procedure' OR public.treatment_infusion_since(e) IS NULL) THEN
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
-- 0542 body: who has her, where she is now, when the target is over and the drip; who is over time stands first.
CREATE OR REPLACE FUNCTION public.treatment_running(p_visit uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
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
             'stage_started_at', e.stage_started_at, 'paused_at', e.paused_at, 'room', (SELECT r.name FROM public.rooms r WHERE r.tenant_id = e.tenant_id AND r.id = pl.room_id), 'room_id', pl.room_id,
             'holder_id', hs.id, 'holder', hs.display_name, 'holder_since', ho.since, 'holder_note', ho.note,
             'holder_note_by', CASE WHEN ho.note IS NOT NULL THEN (SELECT s.display_name FROM public.visit_room_now(e.tenant_id, e.visit_id) r JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = r.set_by) END,
             'due_at', q.due_at, 'infusion_started_at', q.drip,
             'last_observed_at', CASE WHEN q.drip IS NOT NULL THEN (SELECT max(o.recorded_at) FROM public.treatment_observations o WHERE o.tenant_id = e.tenant_id AND o.execution_id = e.id AND o.corrects IS NULL AND o.kind IN ('start','reading')) END,
             'performer', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = public.treatment_performer_of(e.tenant_id, e.id)),
             'assistant_id', h.id, 'assistant', h.display_name, 'minutes', (public.treatment_target_now(e)).minutes,
             'may_assist', a.staff_id IN (public.treatment_performer_of(e.tenant_id, e.id), e.supervisor_staff_id, e.started_by),
             'waits_doctor', (SELECT m.set_at FROM (SELECT x.is_on, x.set_at FROM public.treatment_marks x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id AND x.kind = 'wait_doctor' ORDER BY x.set_at DESC, x.id DESC LIMIT 1) m WHERE m.is_on),
             'usual', (SELECT m.minutes FROM public.treatment_marks m JOIN public.treatment_executions o ON o.tenant_id = m.tenant_id AND o.id = m.execution_id
                         JOIN public.plan_items ot ON ot.tenant_id = o.tenant_id AND ot.id = o.plan_item_id JOIN public.catalog_versions ov ON ov.tenant_id = ot.tenant_id AND ov.id = ot.catalog_version_id
                        WHERE m.tenant_id = e.tenant_id AND m.kind = 'target' AND m.minutes IS NOT NULL AND m.stage = e.stage AND ov.item_id = cv.item_id AND o.id <> e.id ORDER BY m.set_at DESC, m.id DESC LIMIT 1))
             -- over time first; a paused stage stands still, a drip does not
             ORDER BY coalesce(q.due_at <= CASE WHEN q.drip IS NULL THEN coalesce(e.paused_at, clock_timestamp()) ELSE clock_timestamp() END, false) DESC, e.started_at, e.id)
      FROM public.treatment_executions e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
      JOIN public.patients p ON p.tenant_id = v.tenant_id AND p.id = public.patient_canonical(v.tenant_id, v.patient_id)
      JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
      LEFT JOIN public.staff h ON h.tenant_id = e.tenant_id AND h.id = public.treatment_assistant_of(e.tenant_id, e.id)
      CROSS JOIN LATERAL (SELECT public.treatment_target_due(e) AS due_at, CASE WHEN e.stage = 'procedure' THEN public.treatment_infusion_since(e) END AS drip OFFSET 0) q
      LEFT JOIN LATERAL public.visit_place_now(e.tenant_id, e.visit_id) pl ON true LEFT JOIN LATERAL public.visit_holder_now(e.tenant_id, e.visit_id) ho ON true
      LEFT JOIN public.staff hs ON hs.tenant_id = e.tenant_id AND hs.id = ho.staff_id
     WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.state <> 'finished' AND v.closed_at IS NULL AND (p_visit IS NULL OR e.visit_id = p_visit)), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- 0542 body: one notice to who has her (else to who set the target); five minutes later one to the nurses and one to the therapists of the branch, once per target.
CREATE OR REPLACE FUNCTION public.treatment_target_scan_tenant(p_tenant uuid, p_now timestamptz DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off SET lock_timeout = '15s' AS $$
DECLARE
  r record;
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_n integer := 0;
  v_wait constant interval := interval '5 minutes'; -- how long the holder is the only one told; a rule of the app, not a setting
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'treatment_target_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  -- A pause stops the clock of the cream, not of a drip: in 'procedure' treatment_target_due only answers while a drip runs.
  -- cheap when nothing runs over: this scan is asked every few seconds. Two reasons to go on: nobody was told, or the holder was and five minutes have passed.
  IF NOT EXISTS (SELECT 1 FROM public.treatment_executions e CROSS JOIN LATERAL public.treatment_target_now(e) m
                  WHERE e.tenant_id = p_tenant AND (e.state = 'started' OR e.state = 'paused' AND e.stage = 'procedure') AND e.stage <> 'preparation' AND m.id IS NOT NULL AND public.treatment_target_due(e) <= v_now
                    AND (NOT EXISTS (SELECT 1 FROM public.treatment_marks x WHERE x.tenant_id = m.tenant_id AND x.target_id = m.id AND x.kind = 'target_told')
                         OR public.treatment_target_due(e) + v_wait <= v_now AND NOT EXISTS (SELECT 1 FROM public.treatment_marks x WHERE x.tenant_id = m.tenant_id AND x.target_id = m.id AND x.kind = 'target_told_all'))) THEN
    RETURN 0;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  -- First everybody, for what an EARLIER run told the holder; then the holders. In this order the holder is always first, also after a worker that stood still.
  FOR r IN SELECT e.branch_id, e.visit_id, e.id AS execution_id, m.id AS target_id FROM public.treatment_executions e CROSS JOIN LATERAL public.treatment_target_now(e) m
            WHERE e.tenant_id = p_tenant AND (e.state = 'started' OR e.state = 'paused' AND e.stage = 'procedure') AND e.stage <> 'preparation' AND m.id IS NOT NULL AND public.treatment_target_due(e) + v_wait <= v_now
              AND EXISTS (SELECT 1 FROM public.treatment_marks x WHERE x.tenant_id = m.tenant_id AND x.target_id = m.id AND x.kind = 'target_told')
              AND NOT EXISTS (SELECT 1 FROM public.treatment_marks x WHERE x.tenant_id = m.tenant_id AND x.target_id = m.id AND x.kind = 'target_told_all') LOOP
    INSERT INTO public.treatment_marks (tenant_id, branch_id, visit_id, execution_id, kind, target_id) VALUES (p_tenant, r.branch_id, r.visit_id, r.execution_id, 'target_told_all', r.target_id);
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
    SELECT p_tenant, 'room_time_over', q.role, r.branch_id, 'visit', r.visit_id FROM unnest(ARRAY['nurse','therapist']) q(role);
    v_n := v_n + 1;
  END LOOP;
  FOR r IN SELECT e.branch_id, e.visit_id, e.id AS execution_id, m.id AS target_id, m.set_by, (SELECT h.staff_id FROM public.visit_holder_now(e.tenant_id, e.visit_id) h) AS holder
             FROM public.treatment_executions e CROSS JOIN LATERAL public.treatment_target_now(e) m
            WHERE e.tenant_id = p_tenant AND (e.state = 'started' OR e.state = 'paused' AND e.stage = 'procedure') AND e.stage <> 'preparation' AND m.id IS NOT NULL AND public.treatment_target_due(e) <= v_now
              AND NOT EXISTS (SELECT 1 FROM public.treatment_marks x WHERE x.tenant_id = m.tenant_id AND x.target_id = m.id AND x.kind = 'target_told') LOOP
    -- a holder who no longer works in the room of this branch would never read it
    IF NOT EXISTS (SELECT 1 FROM unnest(ARRAY['doctor','nurse','therapist']) q(role) WHERE public.consent_staff_role(p_tenant, r.holder, r.branch_id, q.role)) THEN
      r.holder := r.set_by;
    END IF;
    INSERT INTO public.treatment_marks (tenant_id, branch_id, visit_id, execution_id, kind, target_id) VALUES (p_tenant, r.branch_id, r.visit_id, r.execution_id, 'target_told', r.target_id);
    INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id) VALUES (p_tenant, 'room_time_over', r.holder, r.branch_id, 'visit', r.visit_id);
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint
-- 0578 body: ONE line changed, room_time_over (a drip still waits on its target in 'procedure').
CREATE OR REPLACE FUNCTION public.notice_done(n public.notifications) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t uuid := n.tenant_id;
  s uuid := n.subject_id;
  v_today date := CASE WHEN n.branch_id IS NULL THEN (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date ELSE public.safety_today(n.tenant_id, n.branch_id) END;
BEGIN
  RETURN CASE n.type
    -- People
    WHEN 'leave_requested' THEN NOT EXISTS (SELECT 1 FROM public.leave_requests x WHERE x.tenant_id = t AND x.id = s AND x.state = 'pending')
    WHEN 'commission_question' THEN NOT EXISTS (SELECT 1 FROM public.commission_questions x WHERE x.tenant_id = t AND x.id = s AND x.state <> 'answered')
    WHEN 'credential_expiry' THEN EXISTS (SELECT 1 FROM public.staff_credentials x WHERE x.tenant_id = t AND (x.id = s AND x.state IN ('rejected','suspended','revoked') OR x.replaces = s AND x.state IN ('verified','suspended','revoked')))
    WHEN 'competence_letter_due' THEN EXISTS (SELECT 1 FROM public.staff_competence_letters l JOIN public.staff_competence_letters x ON x.tenant_id = l.tenant_id AND x.staff_id = l.staff_id AND (x.recorded_at, x.id) > (l.recorded_at, l.id)
                                               WHERE l.tenant_id = t AND l.id = s)
    WHEN 'delegation_due' THEN NOT EXISTS (SELECT 1 FROM public.treatment_delegations d WHERE d.tenant_id = t AND d.id = s AND d.revoked_at IS NULL
                                              AND NOT EXISTS (SELECT 1 FROM public.treatment_delegations x WHERE x.tenant_id = d.tenant_id AND x.branch_id = d.branch_id AND x.staff_id = d.staff_id AND x.category = d.category
                                                                 AND x.revoked_at IS NULL AND x.valid_until > d.valid_until))
    WHEN 'branch_paper_expiry' THEN EXISTS (SELECT 1 FROM public.branch_papers p JOIN public.branch_papers x ON x.tenant_id = p.tenant_id AND x.branch_id = p.branch_id AND x.kind = p.kind
                                                AND lower(x.title) IS NOT DISTINCT FROM lower(p.title) AND (x.recorded_at, x.id) > (p.recorded_at, p.id) WHERE p.tenant_id = t AND p.id = s)
    -- Patients and the room
    WHEN 'waitlist_offer' THEN NOT EXISTS (SELECT 1 FROM public.waitlist_entries x WHERE x.tenant_id = t AND x.id = s AND x.state = 'offered')
    WHEN 'pickup_doctor' THEN NOT EXISTS (SELECT 1 FROM public.prescription_pickups x JOIN public.prescriptions r ON r.tenant_id = x.tenant_id AND r.id = x.prescription_id WHERE x.tenant_id = t AND r.visit_id = s AND x.state = 'doctor')
    WHEN 'room_needs_doctor' THEN EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = t AND v.id = s AND v.closed_at IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.treatment_marks x WHERE x.tenant_id = t AND x.visit_id = s AND x.kind = 'wait_doctor' AND NOT x.is_on AND x.set_at > n.created_at)
    WHEN 'room_time_over' THEN NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t AND e.visit_id = s AND e.state IN ('started','paused') AND CASE WHEN e.stage IN ('anesthesia','recovery') THEN e.stage_started_at WHEN e.stage = 'procedure' THEN public.treatment_infusion_since(e) END <= n.created_at
                                              AND NOT EXISTS (SELECT 1 FROM public.treatment_marks x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id AND x.kind = 'target' AND x.set_at > n.created_at))
    WHEN 'incident_report_due' THEN NOT EXISTS (SELECT 1 FROM public.clinical_incident_reports x WHERE x.tenant_id = t AND x.incident_id = s AND x.sent_on IS NULL AND x.withdrawn_at IS NULL)
    WHEN 'incident_report_line' THEN NOT EXISTS (SELECT 1 FROM public.clinical_incident_reports x WHERE x.tenant_id = t AND x.incident_id = s AND x.channel IN ('bpom_obat','bpom_kosmetik','kemenkes_alat') AND x.sent_on IS NULL AND x.withdrawn_at IS NULL)
    -- Money
    WHEN 'addition_unpaid_finished' THEN NOT EXISTS (SELECT 1 FROM public.treatment_executions e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
                                              WHERE e.tenant_id = t AND e.plan_item_id = s AND e.counted AND v.closed_at IS NULL AND NOT public.addition_paid(t, e.visit_id, s) AND NOT public.package_execution_covered(t, e.id))
    WHEN 'instalment_due' THEN NOT EXISTS (SELECT 1 FROM public.instalment_schedules x WHERE x.tenant_id = t AND x.id = s AND x.state = 'active'
                                              AND public.instalment_target_paid(t, x.package_id, x.receivable_id) - x.base_paid
                                                  < (SELECT sum(r.amount) FROM public.instalment_rows r WHERE r.tenant_id = t AND r.schedule_id = s AND r.seq <= (SELECT max(y.seq) FROM public.instalment_rows y WHERE y.tenant_id = t AND y.schedule_id = s AND y.reminded_on IS NOT NULL)))
    WHEN 'medicine_stopped' THEN EXISTS (SELECT 1 FROM public.refunds x WHERE x.tenant_id = t AND x.invoice_id = s AND x.requested_at >= n.created_at AND x.state <> 'failed')
    WHEN 'package_ending' THEN NOT EXISTS (SELECT 1 FROM public.packages x WHERE x.tenant_id = t AND x.id = s AND x.state = 'active'
                                              AND EXISTS (SELECT 1 FROM public.package_sessions y WHERE y.tenant_id = t AND y.package_id = s AND y.state IN ('available','reserved'))
                                              AND NOT EXISTS (SELECT 1 FROM public.package_extensions y WHERE y.tenant_id = t AND y.package_id = s AND y.kind <> 'restore' AND y.created_at > n.created_at))
    WHEN 'session_reversal_asked' THEN NOT EXISTS (SELECT 1 FROM public.package_session_reversals x WHERE x.tenant_id = t AND x.session_id = s AND x.state = 'requested')
    WHEN 'session_reversal_confirmed' THEN NOT EXISTS (SELECT 1 FROM public.package_session_reversals x WHERE x.tenant_id = t AND x.session_id = s AND x.state = 'confirmed')
    WHEN 'supplier_account_check' THEN NOT EXISTS (SELECT 1 FROM public.supplier_accounts x WHERE x.tenant_id = t AND x.supplier_id = s AND x.state = 'waiting')
    WHEN 'vendor_invoice_reminder' THEN NOT EXISTS (SELECT 1 FROM public.vendor_invoices x WHERE x.tenant_id = t AND x.id = s AND x.state = 'issued')
    WHEN 'vendor_slip_missing' THEN NOT EXISTS (SELECT 1 FROM public.vendor_invoices x WHERE x.tenant_id = t AND x.id = s AND x.state = 'issued' AND (public.vendor_withholding_now(x.id, v_today)).lapsed)
    -- Goods and devices
    WHEN 'transfer_difference' THEN public.transfer_differences_decided(t, s)
    WHEN 'transfer_difference_special' THEN public.transfer_differences_decided(t, s)
    WHEN 'transfer_difference_late' THEN public.transfer_differences_decided(t, s)
    WHEN 'device_problem' THEN NOT EXISTS (SELECT 1 FROM public.device_reports x WHERE x.tenant_id = t AND x.device_id = s AND x.closed_at IS NULL)
    WHEN 'device_head_low' THEN NOT EXISTS (SELECT 1 FROM public.device_heads x WHERE x.tenant_id = t AND x.device_id = s AND x.removed_at IS NULL AND public.device_head_low(x))
    WHEN 'device_warranty_ending' THEN NOT EXISTS (SELECT 1 FROM public.device_cards x WHERE x.tenant_id = t AND x.device_id = s AND x.warranty_until = x.warranty_told AND x.warranty_until >= v_today)
    WHEN 'logbook_calibration_due' THEN NOT EXISTS (SELECT 1 FROM public.device_schedules x WHERE x.tenant_id = t AND x.id = s AND x.active AND x.next_due_on <= v_today)
    WHEN 'logbook_maintenance_due' THEN NOT EXISTS (SELECT 1 FROM public.device_schedules x WHERE x.tenant_id = t AND x.id = s AND x.active AND x.next_due_on <= v_today)
    -- Logbook: a later reading of the same place inside its limits (a correction counts as one); a kit without an open problem; waste that was taken.
    WHEN 'temperature_out' THEN EXISTS (SELECT 1 FROM public.logbook_entries e JOIN public.logbook_entries x ON x.tenant_id = e.tenant_id AND x.kind = 'temperature' AND x.place_id = e.place_id AND x.recorded_at > e.recorded_at AND x.performed_on >= e.performed_on AND NOT x.out_of_range
                                                AND NOT EXISTS (SELECT 1 FROM public.logbook_entries c WHERE c.tenant_id = x.tenant_id AND c.corrects = x.id) WHERE e.tenant_id = t AND e.id = s)
    WHEN 'kit_opened' THEN public.safety_kit_state(t, n.branch_id, v_today) -> 'problems' = '[]'::jsonb
    WHEN 'kit_problem' THEN public.safety_kit_state(t, n.branch_id, v_today) -> 'problems' = '[]'::jsonb
    WHEN 'waste_near_limit' THEN NOT public.waste_open(t, s)
    -- Site and reminders
    WHEN 'automation_proposed' THEN NOT EXISTS (SELECT 1 FROM public.automation_scenario_drafts x WHERE x.tenant_id = t AND x.id = s AND x.state = 'pending')
    WHEN 'site_text_waiting' THEN NOT EXISTS (SELECT 1 FROM public.public_web_fields x WHERE x.tenant_id = t AND x.item_id = s AND public.site_text_waits(x))
  END;
END
$$;--> statement-breakpoint
CREATE TRIGGER treatment_observations_notices AFTER INSERT ON public.treatment_observations FOR EACH ROW WHEN (NEW.kind = 'end') EXECUTE FUNCTION public.notices_recheck('{room_time_over}', 'visit_id');--> statement-breakpoint
-- 0532 body: by room, the room where the treatment ended. The execution keeps the room of its start; every sum over all rooms is what it was.
CREATE OR REPLACE FUNCTION public.report_treatment_results(p_from date, p_to date, p_branch uuid, p_by text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','finance','auditor'], p_branch);
  t uuid := a.tenant_id;
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  IF coalesce(p_by, '') NOT IN ('service','performer','room','device') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: by' USING ERRCODE = '22023';
  END IF;
  RETURN (
    WITH f AS MATERIALIZED (SELECT * FROM public.treatment_result_facts(t, p_from, p_to, a.branch_id)),
    x AS (SELECT e.id, CASE WHEN p_by = 'room' THEN coalesce((SELECT r.room_id FROM public.visit_rooms r WHERE r.tenant_id = t AND r.visit_id = e.visit_id AND r.room_id IS NOT NULL
                                                                         AND r.set_at > e.started_at AND r.set_at <= coalesce(e.finished_at, clock_timestamp()) ORDER BY r.set_at DESC, r.id DESC LIMIT 1), e.room_id) END AS room_id, CASE WHEN p_by = 'performer' THEN public.treatment_performer_of(t, e.id) END AS performer
            FROM (SELECT DISTINCT f.execution_id FROM f) d JOIN public.treatment_executions e ON e.tenant_id = t AND e.id = d.execution_id),
    dv AS (SELECT u.execution_id, string_agg(u.device_id::text, ',' ORDER BY u.label, u.device_id) AS key, string_agg(u.label, ' + ' ORDER BY u.label, u.device_id) AS name
             FROM (SELECT DISTINCT l.execution_id, l.device_id, b.label FROM public.treatment_device_lines l JOIN x ON x.id = l.execution_id JOIN public.branch_devices b ON b.tenant_id = t AND b.id = l.device_id
                    WHERE p_by = 'device' AND l.tenant_id = t AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)) u GROUP BY 1),
    g AS (SELECT CASE p_by WHEN 'service' THEN f.item_id::text WHEN 'performer' THEN x.performer::text WHEN 'room' THEN x.room_id::text ELSE dv.key END AS key, min(dv.name) AS device,
                 sum(f.done)::integer AS done, sum(f.minutes)::integer AS minutes, sum(f.value)::bigint AS value, sum(f.material)::bigint AS material, sum(f.commission)::bigint AS commission,
                 sum(f.uncosted)::integer AS uncosted, sum(f.estimated)::integer AS estimated
            FROM f LEFT JOIN x ON x.id = f.execution_id LEFT JOIN dv ON dv.execution_id = f.execution_id GROUP BY 1)
    SELECT coalesce(jsonb_agg(jsonb_build_object('key', g.key, 'branch', CASE WHEN p_by = 'room' AND a.branch_id IS NULL THEN (SELECT b.name FROM public.rooms r JOIN public.branches b ON b.tenant_id = t AND b.id = r.branch_id WHERE r.tenant_id = t AND r.id = g.key::uuid) END,
             'name', CASE p_by WHEN 'service' THEN (SELECT v.name FROM public.catalog_versions v WHERE v.tenant_id = t AND v.item_id = g.key::uuid AND v.state IN ('active','superseded') ORDER BY v.version DESC LIMIT 1)
                               WHEN 'performer' THEN (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t AND s.id = g.key::uuid)
                               WHEN 'room' THEN (SELECT r.name FROM public.rooms r WHERE r.tenant_id = t AND r.id = g.key::uuid) ELSE g.device END,
             'done', g.done, 'minutes', g.minutes, 'value', g.value, 'material', g.material, 'commission', g.commission, 'uncosted', g.uncosted, 'estimated', g.estimated)
             ORDER BY g.key IS NULL, g.value DESC, g.done DESC, g.key), '[]'::jsonb)
      FROM g WHERE g.done <> 0 OR g.value <> 0 OR g.material <> 0 OR g.commission <> 0 OR g.uncosted <> 0 OR g.estimated <> 0);
END
$$;--> statement-breakpoint
-- ── Before a start: which rooms are in use, or kept for somebody who has arrived ─────────────────────────────────
-- {room: {since}} another patient is under treatment there now; {room: {held_from}} it is reserved for a patient who is in the clinic. A warning, never a block, and no name.
CREATE FUNCTION public.rooms_in_use(p_visit uuid, p_item uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
  v_len interval;
  b public.branches;
  v_own uuid[];
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['doctor','nurse','therapist']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not use the treatment room' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN -- as treatment_get: the active branch only, one answer for all others
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = v.tenant_id AND x.id = v.branch_id;
  v_own := public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, v.patient_id));
  SELECT make_interval(mins => cv.treatment_min) INTO v_len FROM public.plan_items i JOIN public.care_plans c ON c.tenant_id = i.tenant_id AND c.id = i.plan_id AND c.patient_id = ANY (v_own) JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id WHERE i.tenant_id = a.tenant_id AND i.id = p_item;
  RETURN coalesce((SELECT jsonb_object_agg(q.room_id, CASE WHEN q.since IS NOT NULL THEN jsonb_build_object('since', q.since) ELSE jsonb_build_object('held_from', q.held_from) END) FROM (
    SELECT u.room_id, min(u.since) AS since, min(u.held_from) AS held_from FROM (
      SELECT p.room_id, p.since, NULL::timestamptz AS held_from
        FROM (SELECT DISTINCT e.visit_id FROM public.treatment_executions e WHERE e.tenant_id = a.tenant_id AND e.branch_id = v.branch_id AND e.state IN ('started','paused')) r
        JOIN public.visits o ON o.tenant_id = a.tenant_id AND o.id = r.visit_id AND o.closed_at IS NULL AND NOT o.patient_id = ANY (v_own)
        CROSS JOIN LATERAL public.visit_place_now(a.tenant_id, o.id) p
      UNION ALL
      SELECT t.resource_id, NULL, t.starts_at FROM public.booking_taken(a.tenant_id, clock_timestamp(), clock_timestamp() + coalesce(v_len, interval '0'), NULL) t
        JOIN public.appointments ap ON ap.tenant_id = a.tenant_id AND ap.id = t.appointment_id AND ap.state = 'arrived'
        JOIN public.visits o ON o.tenant_id = a.tenant_id AND o.branch_id = v.branch_id AND o.closed_at IS NULL AND NOT o.patient_id = ANY (v_own) AND o.treatment NOT IN ('done','not_needed') AND (o.checked_in_at AT TIME ZONE b.timezone)::date = (clock_timestamp() AT TIME ZONE b.timezone)::date
             AND (o.appointment_id = ap.id OR EXISTS (SELECT 1 FROM public.visit_joined_appointments j WHERE j.tenant_id = o.tenant_id AND j.visit_id = o.id AND j.appointment_id = ap.id))
        LEFT JOIN LATERAL public.visit_place_now(a.tenant_id, o.id) p ON true
       WHERE t.kind = 'room' AND t.branch_id = v.branch_id AND (p.room_id IS NULL OR p.room_id = t.resource_id)) u GROUP BY u.room_id) q), '{}'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.rooms_in_use(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.rooms_in_use(uuid, uuid) TO clinic_app;
