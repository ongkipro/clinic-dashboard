-- 0673_visit_doctors: dokter-hari-ini (wave 40; PR-10, PR-71, UX-6, RAM-05, RAM-09). Expand only: no row that exists is changed, no backfill.
-- Which doctor a visit belongs to (visit_doctors: insert only, the newest row counts, a row without a doctor gives the patient back). The doctor of a booking and the author of a
-- begun examination are derived (visit_doctor_now), never written. A doctor takes a free patient by starting the examination; a colleague's only after a question. A second
-- call of one number says who called it a moment ago. The day lists of a branch read today by index.
-- Commission is untouched: it reads who performed, never this table.
-- Rollback: the older image ignores the table and the new keys and calls exam_open and queue_call, which did not change. REVIEW_REQUIRED (R3, clinical access).
CREATE TABLE public.visit_doctors (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	visit_id uuid NOT NULL,
	doctor_id uuid,
	how text NOT NULL,
	reason text,
	set_by uuid NOT NULL,
	set_as text NOT NULL,
	set_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT visit_doctors_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT visit_doctors_how_check CHECK (how IN ('desk','taken','handed','released') AND (how = 'released') = (doctor_id IS NULL)),
	CONSTRAINT visit_doctors_reason_check CHECK (reason IS NULL OR char_length(btrim(reason)) BETWEEN 3 AND 200),
	CONSTRAINT visit_doctors_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT visit_doctors_visit_fk FOREIGN KEY (tenant_id, branch_id, visit_id) REFERENCES public.visits(tenant_id, branch_id, id) ON DELETE restrict,
	CONSTRAINT visit_doctors_doctor_fk FOREIGN KEY (tenant_id, doctor_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT visit_doctors_set_by_fk FOREIGN KEY (tenant_id, set_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX visit_doctors_visit_idx ON public.visit_doctors USING btree (tenant_id, visit_id, set_at);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.visit_doctors', 'tenant-shared', 'visits', '{}', 'visit_doctor_set, exam_start (src/modules/visits/doctor.ts, src/modules/clinical/exam/exam.ts)', 'as the visit');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.visit_doctors', 'never');--> statement-breakpoint
-- No policy and no grant to clinic_app: read and written only through the functions below.
ALTER TABLE public.visit_doctors ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER visit_doctors_guard BEFORE INSERT OR UPDATE OR DELETE ON public.visit_doctors FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.visit_doctors ENABLE ALWAYS TRIGGER visit_doctors_guard;--> statement-breakpoint
CREATE TRIGGER visit_doctors_no_truncate BEFORE TRUNCATE ON public.visit_doctors FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.visit_doctors ENABLE ALWAYS TRIGGER visit_doctors_no_truncate;--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('visit_doctor_changed', 'Pasien Anda dipegang dokter lain atau diserahkan kepada Anda', '{doctor}', '{visit}', false);--> statement-breakpoint

-- Whose patient this is: who examines her, else who was set last (nobody, when she was given back), else the doctor she booked. No row: nobody.
CREATE FUNCTION public.visit_doctor_now(p_tenant uuid, p_visit uuid) RETURNS TABLE (doctor_id uuid, how text, since timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN QUERY SELECT e.author_id, 'exam'::text, e.created_at FROM public.examinations e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit;
  IF FOUND THEN
    RETURN;
  END IF;
  RETURN QUERY SELECT d.doctor_id, d.how, d.set_at FROM public.visit_doctors d WHERE d.tenant_id = p_tenant AND d.visit_id = p_visit ORDER BY d.set_at DESC, d.id DESC LIMIT 1;
  IF FOUND THEN
    RETURN;
  END IF;
  RETURN QUERY SELECT x.performer_staff_id, 'booked'::text, NULL::timestamptz
    FROM (SELECT ap.performer_staff_id
            FROM public.visits v
            JOIN public.appointments ap ON ap.tenant_id = v.tenant_id
             AND (ap.id = v.appointment_id OR ap.id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id))
           WHERE v.tenant_id = p_tenant AND v.id = p_visit
             AND public.consent_staff_role(p_tenant, ap.performer_staff_id, v.branch_id, 'doctor') -- before the LIMIT: a nurse's appointment hides no doctor
           ORDER BY (ap.id = v.appointment_id) DESC NULLS LAST, ap.starts_at, ap.id LIMIT 1) x;
END
$$;--> statement-breakpoint

-- The doctors a patient of this branch can be given to. on_duty: a work shift today and not away, as `people` of visit_waits.
CREATE FUNCTION public.visit_doctor_choices(p_tenant uuid, p_branch uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name, 'on_duty',
             EXISTS (SELECT 1 FROM public.staff_shifts h WHERE h.tenant_id = s.tenant_id AND h.staff_id = s.id AND h.branch_id = p_branch AND h.shift_date = public.roster_today(p_tenant, p_branch) AND h.kind = 'work')
             AND NOT public.staff_on_leave(p_tenant, s.id, p_branch, public.roster_today(p_tenant, p_branch))) ORDER BY s.display_name, s.id), '[]'::jsonb)
    FROM public.staff s
   WHERE s.tenant_id = p_tenant AND s.id IN (SELECT sb.staff_id FROM public.staff_branches sb WHERE sb.tenant_id = p_tenant AND sb.branch_id = p_branch AND sb.role = 'doctor')
     AND public.exam_receiver_ok(p_tenant, s.id, p_branch)
$$;--> statement-breakpoint

-- One change of doctor: the row, one notice to each doctor concerned who did not press, and the audit code. No name and no reason in the notice or the audit row.
CREATE FUNCTION public.visit_doctor_write(a record, v public.visits, p_before uuid, p_doctor uuid, p_how text, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.visit_doctors (tenant_id, branch_id, visit_id, doctor_id, how, reason, set_by, set_as)
  VALUES (v.tenant_id, v.branch_id, v.id, p_doctor, p_how, p_reason, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.notification_settle(v.tenant_id, v.id, '{visit_doctor_changed}', true); -- the older one says no longer how it is, whoever pressed
  INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
  SELECT v.tenant_id, 'visit_doctor_changed', s, v.branch_id, 'visit', v.id, a.staff_id FROM unnest(ARRAY[p_before, p_doctor]) s WHERE s <> a.staff_id;
  PERFORM public.audit_append('settings_change', 'visit', v.id, 'success', 'visit_doctor_' || p_how);
  RETURN v_id;
END
$$;--> statement-breakpoint

-- Atur Dokter, Serahkan ke Dokter Lain, Lepas Pasien. p_seen: the doctor the page showed. Only before the examination; a begun one has its own hand-over (0219).
CREATE FUNCTION public.visit_doctor_set(p_visit uuid, p_doctor uuid, p_seen uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  v public.visits;
  v_now uuid;
  v_reason text := nullif(btrim(p_reason), '');
BEGIN
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','facility_head','doctor']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not set the doctor of a visit' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot serve visits now' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit FOR UPDATE;
  IF NOT FOUND OR a.role NOT IN ('owner','admin_pusat') AND v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: exam_started' USING ERRCODE = '55000';
  END IF;
  SELECT d.doctor_id INTO v_now FROM public.visit_doctor_now(v.tenant_id, v.id) d;
  IF v_now IS DISTINCT FROM p_seen THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: doctor_changed' USING ERRCODE = '55000';
  END IF;
  IF a.role = 'doctor' AND v_now IS DISTINCT FROM a.staff_id AND p_doctor IS DISTINCT FROM a.staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a doctor gives away only an own patient' USING ERRCODE = '42501';
  END IF;
  IF p_doctor IS NOT NULL AND NOT public.exam_receiver_ok(v.tenant_id, p_doctor, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: doctor not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_doctor IS NOT DISTINCT FROM v_now THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: doctor_same' USING ERRCODE = '55000';
  END IF;
  IF char_length(v_reason) NOT BETWEEN 3 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  RETURN public.visit_doctor_write(a, v, v_now, p_doctor,
    CASE WHEN p_doctor IS NULL THEN 'released' WHEN p_doctor = a.staff_id THEN 'taken' WHEN a.role = 'doctor' THEN 'handed' ELSE 'desk' END, v_reason);
END
$$;--> statement-breakpoint

-- Mulai Pemeriksaan: the press takes a free patient. A colleague's patient only with p_take, given on the doctor the page showed (p_seen).
CREATE FUNCTION public.exam_start(p_visit uuid, p_seen uuid, p_take boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.exam_actor();
  v public.visits;
  e public.examinations;
  v_now uuid;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit FOR UPDATE;
  IF NOT FOUND OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = a.tenant_id AND x.visit_id = v.id;
  IF FOUND THEN
    IF e.author_id <> a.staff_id THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: exam_of_colleague' USING ERRCODE = '55000';
    END IF;
    RETURN e.id;
  END IF;
  SELECT d.doctor_id INTO v_now FROM public.visit_doctor_now(v.tenant_id, v.id) d;
  IF v_now <> a.staff_id AND NOT coalesce(p_take, false) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: other_doctor' USING ERRCODE = '55000';
  END IF;
  IF v_now <> a.staff_id AND p_seen IS DISTINCT FROM v_now THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: doctor_changed' USING ERRCODE = '55000';
  END IF;
  IF v_now IS DISTINCT FROM a.staff_id THEN
    PERFORM public.visit_doctor_write(a, v, v_now, a.staff_id, 'taken', NULL);
  END IF;
  RETURN public.exam_open(v.id);
END
$$;--> statement-breakpoint

-- The notice ends when the doctor is done with the patient or the visit closes.
CREATE FUNCTION public.visit_doctor_notices() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.notification_settle(NEW.tenant_id, NEW.id, '{visit_doctor_changed}', true);
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE TRIGGER visits_doctor_notices AFTER UPDATE OF doctor, closed_at ON public.visits FOR EACH ROW
  WHEN (NEW.doctor = 'done' AND OLD.doctor IS DISTINCT FROM NEW.doctor OR NEW.closed_at IS NOT NULL AND OLD.closed_at IS NULL) EXECUTE FUNCTION public.visit_doctor_notices();--> statement-breakpoint

-- One call of a number. A call made since the page was read, by somebody else, is said first (called_meanwhile); p_again calls all the same. The caller checks the room.
CREATE FUNCTION public.queue_call_checked(t public.queue_tickets, p_staff uuid, p_room uuid, p_seen_called_at timestamptz, p_seen_room uuid, p_again boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF t.called_at IS NOT NULL AND t.state = 'called' AND (t.called_at, t.room_id) IS DISTINCT FROM (p_seen_called_at, p_seen_room) AND t.called_by <> p_staff AND NOT coalesce(p_again, false) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: called_meanwhile' USING ERRCODE = '55000';
  END IF;
  UPDATE public.queue_tickets SET state = 'called', called_at = clock_timestamp(), called_by = p_staff, room_id = p_room
   WHERE tenant_id = t.tenant_id AND id = t.id;
  PERFORM public.queue_changed('queue_ticket', t.id, 'queue_called');
END
$$;--> statement-breakpoint

-- Panggil at the desk, on the call the page showed. queue_call(uuid, uuid) stays for the former app.
CREATE FUNCTION public.queue_call_seen(p_ticket uuid, p_room uuid, p_seen_called_at timestamptz, p_seen_room uuid, p_again boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.visit_actor();
  t public.queue_tickets := public.queue_ticket_open(a, p_ticket);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.tenant_id = t.tenant_id AND r.branch_id = t.branch_id AND r.id = p_room AND r.is_active) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: room not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.queue_call_checked(t, a.staff_id, p_room, p_seen_called_at, p_seen_room, p_again);
END
$$;--> statement-breakpoint

-- Panggil ke Ruang Periksa: whoever serves the patient calls her number. Calling takes nobody: it is not examining.
CREATE FUNCTION public.room_call(p_visit uuid, p_room uuid, p_seen_called_at timestamptz, p_seen_room uuid, p_again boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  v_kind text := CASE a.role WHEN 'doctor' THEN 'consultation' END; -- who may call, and to which kind of room
  v public.visits;
  t public.queue_tickets;
BEGIN
  IF v_kind IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not call a patient to a room' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot serve visits now' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO t FROM public.queue_tickets q
   WHERE q.tenant_id = v.tenant_id AND q.visit_id = v.id AND q.queue_date = public.roster_today(v.tenant_id, v.branch_id) FOR UPDATE;
  IF NOT FOUND OR t.state = 'done' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_ticket' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.tenant_id = v.tenant_id AND r.branch_id = v.branch_id AND r.id = p_room AND r.is_active AND r.kind = v_kind) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: room not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.queue_call_checked(t, a.staff_id, p_room, p_seen_called_at, p_seen_room, p_again);
END
$$;--> statement-breakpoint

-- Whose patient this is, for the examination page and to say it again after a refusal. No clinical word.
CREATE FUNCTION public.visit_doctor_get(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','facility_head','doctor','records_officer']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the doctor of a visit' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR a.role NOT IN ('owner','admin_pusat') AND v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN (SELECT jsonb_build_object('id', d.doctor_id, 'name', s.display_name, 'since', d.since)
            FROM public.visit_doctor_now(v.tenant_id, v.id) d JOIN public.staff s ON s.tenant_id = v.tenant_id AND s.id = d.doctor_id);
END
$$;--> statement-breakpoint

-- The open visits of a branch where something is paid here and not done yet, for Hari Ini. The rule stays in visit_closing_open.
CREATE FUNCTION public.visits_undone(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Hari Ini' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  RETURN coalesce((SELECT jsonb_agg(v.id ORDER BY v.checked_in_at, v.id) FROM public.visits v
    WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id AND v.closed_at IS NULL
      AND CASE WHEN v.payment = 'done' AND v.treatment = 'not_started' THEN public.visit_closing_open(v.id) -> 'undone' <> '[]'::jsonb ELSE false END), '[]'::jsonb);
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION public.visit_doctor_now(uuid, uuid), public.visit_doctor_choices(uuid, uuid), public.visit_doctor_write(record, public.visits, uuid, uuid, text, text), public.visit_doctor_notices(), public.queue_call_checked(public.queue_tickets, uuid, uuid, timestamptz, uuid, boolean), public.visit_doctor_set(uuid, uuid, uuid, text), public.visit_doctor_get(uuid), public.exam_start(uuid, uuid, boolean), public.queue_call_seen(uuid, uuid, timestamptz, uuid, boolean), public.room_call(uuid, uuid, timestamptz, uuid, boolean), public.visits_undone(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_doctor_set(uuid, uuid, uuid, text), public.visit_doctor_get(uuid), public.exam_start(uuid, uuid, boolean), public.queue_call_seen(uuid, uuid, timestamptz, uuid, boolean), public.room_call(uuid, uuid, timestamptz, uuid, boolean), public.visits_undone(uuid) TO clinic_app;--> statement-breakpoint

-- visit_arrival_cancel (on 0667): a doctor or a room set for the patient is no service; both may stand when the arrival is undone.
CREATE OR REPLACE FUNCTION public.visit_arrival_cancel(p_visit uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.visit_actor();
  v public.visits;
  b public.branches;
  ap public.appointments;
  ref record;
  v_used boolean;
BEGIN
  IF p_reason IS NULL OR p_reason NOT IN ('wrong_patient','not_here','other') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: arrival_reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v FROM public.visits WHERE tenant_id = a.tenant_id AND id = p_visit FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, v.branch_id);
  IF v.cancel_reason IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: arrival_cancelled' USING ERRCODE = '55000';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_closed' USING ERRCODE = '55000';
  END IF;
  IF (v.checked_in_at AT TIME ZONE b.timezone)::date <> (clock_timestamp() AT TIME ZONE b.timezone)::date THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: arrival_day' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: arrival_joined' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY[v.intake, v.doctor, v.selection, v.consent, v.payment, v.preparation, v.treatment, v.dispensing]) s(state) WHERE s.state NOT IN ('not_started','not_needed')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: arrival_used' USING ERRCODE = '55000';
  END IF;
  FOR ref IN
    SELECT c.relname, col.attname
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_attribute col ON col.attrelid = c.oid
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p') AND NOT c.relispartition
       AND c.relname NOT IN ('queue_tickets','visit_joined_appointments','visit_doctors','visit_rooms')
       AND col.attnum > 0 AND NOT col.attisdropped AND col.atttypid = 'uuid'::regtype AND col.attname LIKE '%visit_id'
       AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute t WHERE t.attrelid = c.oid AND t.attnum > 0 AND NOT t.attisdropped AND t.attname = 'tenant_id')
     ORDER BY c.relname, col.attname
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE tenant_id = $1 AND %I = $2)', ref.relname, ref.attname)
       INTO v_used USING v.tenant_id, v.id;
    IF v_used THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: arrival_used' USING ERRCODE = '55000';
    END IF;
  END LOOP;
  UPDATE public.visits
     SET closed_at = clock_timestamp(),
         closed_by = a.staff_id,
         cancel_reason = p_reason,
         cancelled_appointment_id = v.appointment_id,
         appointment_id = NULL,
         intake = CASE WHEN intake = 'not_started' THEN 'not_needed' ELSE intake END,
         doctor = CASE WHEN doctor = 'not_started' THEN 'not_needed' ELSE doctor END,
         selection = CASE WHEN selection = 'not_started' THEN 'not_needed' ELSE selection END,
         consent = CASE WHEN consent = 'not_started' THEN 'not_needed' ELSE consent END,
         payment = CASE WHEN payment = 'not_started' THEN 'not_needed' ELSE payment END,
         preparation = CASE WHEN preparation = 'not_started' THEN 'not_needed' ELSE preparation END,
         treatment = CASE WHEN treatment = 'not_started' THEN 'not_needed' ELSE treatment END,
         dispensing = CASE WHEN dispensing = 'not_started' THEN 'not_needed' ELSE dispensing END
   WHERE tenant_id = v.tenant_id AND id = v.id;
  UPDATE public.queue_tickets SET state = 'done'
   WHERE tenant_id = v.tenant_id AND visit_id = v.id AND state <> 'done';
  IF v.appointment_id IS NOT NULL THEN
    SELECT * INTO ap FROM public.appointments WHERE tenant_id = v.tenant_id AND id = v.appointment_id FOR UPDATE;
    IF FOUND THEN
      IF ap.channel = 'walk_in' AND ap.created_at > v.checked_in_at - interval '1 minute' THEN
        PERFORM public.appointment_release(ap);
        UPDATE public.appointments
           SET state = 'cancelled', cancel_cause = 'clinic', state_reason = 'Kedatangan dibatalkan',
               state_changed_at = clock_timestamp(), state_changed_by = a.staff_id
         WHERE tenant_id = ap.tenant_id AND id = ap.id;
      ELSIF coalesce(v.appointment_was, 'booked') = 'confirmed' THEN
        UPDATE public.appointments
           SET state = 'confirmed', state_changed_at = clock_timestamp(), state_changed_by = a.staff_id
         WHERE tenant_id = ap.tenant_id AND id = ap.id;
      ELSE
        UPDATE public.appointments
           SET state = 'booked', state_changed_at = NULL, state_changed_by = NULL
         WHERE tenant_id = ap.tenant_id AND id = ap.id;
      END IF;
      PERFORM public.audit_append('settings_change', 'appointment', ap.id, 'success', 'appointment_arrival_cancelled');
    END IF;
  END IF;
  PERFORM public.visit_changed(v, 'VisitArrivalCancelled', 'visit_arrival_cancelled');
END
$$;--> statement-breakpoint

-- visits_today (on 0667): the doctor of the visit; today by index.
CREATE OR REPLACE FUNCTION public.visits_today(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Hari Ini' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  v_lo := today::timestamp AT TIME ZONE b.timezone;
  v_hi := (today + 1)::timestamp AT TIME ZONE b.timezone;
  RETURN jsonb_build_object(
    'now', clock_timestamp(), 'timezone', b.timezone, 'today', today,
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', v.id, 'kind', v.kind, 'checked_in_at', v.checked_in_at, 'appointment_id', v.appointment_id, 'starts_at', ap.starts_at,
               'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn,
               'intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'consent', v.consent, 'payment', v.payment,
               'preparation', v.preparation, 'treatment', v.treatment, 'dispensing', v.dispensing, 'blocker', v.blocker, 'closed_at', v.closed_at, 'left_reason', v.left_reason,
               'doctor_id', dn.doctor_id, 'doctor_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = v.tenant_id AND s.id = dn.doctor_id))
             ORDER BY coalesce(ap.starts_at, v.checked_in_at), v.id)
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id) -- T-042
        LEFT JOIN public.appointments ap ON ap.tenant_id = v.tenant_id AND ap.id = v.appointment_id
        LEFT JOIN LATERAL public.visit_doctor_now(v.tenant_id, v.id) dn ON true
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = p_branch AND v.cancel_reason IS NULL
         AND (v.closed_at IS NULL OR v.closed_at >= v_lo AND v.closed_at < v_hi)), '[]'::jsonb),
    'arrivals', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', ap.id, 'state', ap.state, 'starts_at', ap.starts_at, 'check_in_from', ap.starts_at - interval '2 hours',
               'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'service_name', cv.name)
             ORDER BY ap.starts_at, ap.id)
        FROM public.appointments ap
        JOIN public.patients pt ON pt.tenant_id = ap.tenant_id AND pt.id = public.patient_canonical(ap.tenant_id, ap.patient_id) -- T-042
        JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
       WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch AND ap.state IN ('booked','confirmed')
         AND ap.starts_at >= v_lo AND ap.starts_at < v_hi), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- visit_arrival_facts (on 0373): today by index.
CREATE OR REPLACE FUNCTION public.visit_arrival_facts(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Hari Ini' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, coalesce(p_branch, a.branch_id));
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  v_lo := today::timestamp AT TIME ZONE b.timezone;
  v_hi := (today + 1)::timestamp AT TIME ZONE b.timezone;
  RETURN (
    WITH v AS (
      SELECT x.id, public.patient_canonical(x.tenant_id, x.patient_id) AS patient_id, x.purpose, x.closed_at, cv.name AS service
        FROM public.visits x
        LEFT JOIN public.appointments ap ON ap.tenant_id = x.tenant_id AND ap.id = x.appointment_id
        LEFT JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
       WHERE x.tenant_id = a.tenant_id AND x.branch_id = b.id AND (x.closed_at IS NULL OR x.closed_at >= v_lo AND x.closed_at < v_hi)),
    p AS (
      SELECT v.patient_id AS id FROM v
      UNION
      SELECT public.patient_canonical(ap.tenant_id, ap.patient_id) FROM public.appointments ap
       WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = b.id AND ap.state IN ('booked','confirmed') AND ap.starts_at >= v_lo AND ap.starts_at < v_hi)
    SELECT jsonb_build_object(
      'visits', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'patient_id', v.patient_id, 'purpose', v.purpose, 'service', v.service,
                 'served_at', public.visit_served_at(a.tenant_id, v.id),
                 'package', CASE
                   WHEN v.closed_at IS NOT NULL THEN NULL
                   WHEN EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = a.tenant_id AND s.reserved_visit_id = v.id AND s.state = 'reserved') THEN 'reserved'
                   WHEN EXISTS (SELECT 1 FROM public.packages pk
                                 WHERE pk.tenant_id = a.tenant_id AND pk.state = 'active' AND public.package_ends_at(pk) > clock_timestamp()
                                   AND (public.package_paid(pk) > 0 OR pk.price = 0)
                                   AND (pk.patient_id = ANY (public.patient_cluster(a.tenant_id, v.patient_id))
                                        OR pk.id IN (SELECT bn.package_id FROM public.package_beneficiaries bn
                                                      WHERE bn.tenant_id = a.tenant_id AND bn.patient_id = ANY (public.patient_cluster(a.tenant_id, v.patient_id)) AND bn.removed_at IS NULL)
                                           AND public.package_beneficiary_active(a.tenant_id, pk.id, v.patient_id))
                                   AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'available')) THEN 'active'
                 END)) FROM v), '[]'::jsonb),
      'patients', coalesce((SELECT jsonb_agg(jsonb_build_object('id', pt.id, 'identity_type', pt.identity_type, 'occupation', pt.occupation,
                 'religion', CASE WHEN pt.religion = 'belum_diisi' THEN pt.religion ELSE '' END,
                 'education', CASE WHEN pt.education = 'belum_diisi' THEN pt.education ELSE '' END,
                 'marital_status', CASE WHEN pt.marital_status = 'belum_diisi' THEN pt.marital_status ELSE '' END))
            FROM p JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = p.id), '[]'::jsonb)));
END
$$;--> statement-breakpoint

-- queue_board (on 0667): who called, whose patient, the room that was booked, the doctors to choose from.
CREATE OR REPLACE FUNCTION public.queue_board(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  d date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the queue' USING ERRCODE = '42501';
  END IF;
  b := public.queue_branch(a, p_branch);
  d := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object(
    'now', clock_timestamp(), 'timezone', b.timezone, 'today', d, 'branch_id', b.id,
    'tickets', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', t.id, 'number', public.queue_number(t), 'seq', t.seq, 'state', t.state, 'called_at', t.called_at,
               'room_id', t.room_id, 'room_name', r.name, 'visit_id', t.visit_id, 'kind', v.kind, 'patient_id', p.id,
               'patient_name', p.full_name, 'patient_mrn', p.mrn, 'created_at', t.created_at,
               'called_by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id = t.called_by),
               'doctor_id', dn.doctor_id, 'doctor_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id = dn.doctor_id),
               'needs_doctor', v.doctor NOT IN ('done','not_needed'),
               'booked_room', (SELECT jsonb_build_object('id', x.id, 'name', x.name) FROM public.resource_reservations rr JOIN public.rooms x ON x.tenant_id = rr.tenant_id AND x.id = rr.resource_id
                  WHERE rr.tenant_id = v.tenant_id AND rr.kind = 'room' AND rr.active AND x.kind = 'treatment'
                    AND (rr.appointment_id = v.appointment_id OR rr.appointment_id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id))
                  ORDER BY (rr.appointment_id = v.appointment_id) DESC NULLS LAST, rr.id LIMIT 1)) ORDER BY t.seq)
        FROM public.queue_tickets t
        JOIN public.visits v ON v.tenant_id = t.tenant_id AND v.id = t.visit_id
        JOIN public.patients p ON p.tenant_id = v.tenant_id AND p.id = public.patient_canonical(v.tenant_id, v.patient_id) -- T-042
        LEFT JOIN public.rooms r ON r.tenant_id = t.tenant_id AND r.id = t.room_id
        LEFT JOIN LATERAL public.visit_doctor_now(v.tenant_id, v.id) dn ON true
       WHERE t.tenant_id = a.tenant_id AND t.branch_id = b.id AND t.queue_date = d AND v.cancel_reason IS NULL), '[]'::jsonb),
    'doctors', public.visit_doctor_choices(a.tenant_id, b.id),
    'rooms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY r.name)
        FROM public.rooms r WHERE r.tenant_id = a.tenant_id AND r.branch_id = b.id AND r.is_active), '[]'::jsonb),
    'displays', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'label', x.label, 'created_at', x.created_at) ORDER BY x.created_at)
        FROM public.queue_displays x WHERE x.tenant_id = a.tenant_id AND x.branch_id = b.id AND x.revoked_at IS NULL), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- pemeriksaan_visits (on 0667): whose patient, her hour and her number; the doctors and consultation rooms; today by index.
CREATE OR REPLACE FUNCTION public.pemeriksaan_visits(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','facility_head','records_officer') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Pemeriksaan' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  v_lo := today::timestamp AT TIME ZONE b.timezone;
  v_hi := (today + 1)::timestamp AT TIME ZONE b.timezone;
  RETURN jsonb_build_object('today', today, 'branch_name', b.name,
    'doctors', CASE WHEN a.role = 'records_officer' THEN '[]'::jsonb ELSE public.visit_doctor_choices(a.tenant_id, b.id) END,
    'rooms', CASE WHEN a.role = 'records_officer' THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY r.name)
        FROM public.rooms r WHERE r.tenant_id = a.tenant_id AND r.branch_id = b.id AND r.is_active AND r.kind = 'consultation'), '[]'::jsonb) END,
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', v.id, 'kind', v.kind, 'service', public.visit_booked_names(v.tenant_id, v.id), 'purpose', v.purpose, 'checked_in_at', v.checked_in_at, 'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn,
               'intake', v.intake, 'doctor', v.doctor, 'closed', v.closed_at IS NOT NULL, 'intake_state', i.state,
               'exam_id', e.id, 'exam_state', e.state, 'author_id', e.author_id, 'author_name', au.display_name,
               'cautions', jsonb_array_length(public.exam_cautions(v.tenant_id, pt.id)),
               'doctor_id', dn.doctor_id, 'doctor_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = v.tenant_id AND s.id = dn.doctor_id),
               'doctor_how', dn.how, 'doctor_since', dn.since,
               'starts_at', coalesce(
                 (SELECT public.appointment_expected(ap) FROM public.appointments ap WHERE ap.tenant_id = v.tenant_id AND ap.id = v.appointment_id),
                 (SELECT public.appointment_expected(ap) FROM public.visit_joined_appointments j JOIN public.appointments ap ON ap.tenant_id = j.tenant_id AND ap.id = j.appointment_id
                   WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id ORDER BY ap.starts_at, ap.id LIMIT 1)),
               'ticket', CASE WHEN a.role <> 'records_officer' THEN
                 (SELECT jsonb_build_object('id', t.id, 'number', public.queue_number(t), 'state', t.state, 'called_at', t.called_at, 'room_id', t.room_id,
                           'room_name', (SELECT r.name FROM public.rooms r WHERE r.tenant_id = t.tenant_id AND r.id = t.room_id),
                           'called_by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id = t.called_by))
                    FROM public.queue_tickets t WHERE t.tenant_id = v.tenant_id AND t.visit_id = v.id AND t.queue_date = today) END)
             ORDER BY v.checked_in_at, v.id)
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
        LEFT JOIN public.intakes i ON i.tenant_id = v.tenant_id AND i.visit_id = v.id
        LEFT JOIN public.examinations e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id
        LEFT JOIN public.staff au ON au.tenant_id = e.tenant_id AND au.id = e.author_id
        LEFT JOIN LATERAL public.visit_doctor_now(v.tenant_id, v.id) dn ON true
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id AND v.cancel_reason IS NULL
         AND (v.closed_at IS NULL AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi
              OR v.closed_at >= v_lo AND v.closed_at < v_hi)), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- pendampingan_visits (on 0667): today by index.
CREATE OR REPLACE FUNCTION public.pendampingan_visits(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role <> 'bc' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Pendampingan' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  v_lo := today::timestamp AT TIME ZONE b.timezone;
  v_hi := (today + 1)::timestamp AT TIME ZONE b.timezone;
  RETURN jsonb_build_object('today', today, 'branch_name', b.name,
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', v.id, 'kind', v.kind, 'service', public.visit_booked_names(v.tenant_id, v.id), 'purpose', v.purpose, 'checked_in_at', v.checked_in_at, 'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn,
               'intake', v.intake, 'doctor', v.doctor, 'closed', v.closed_at IS NOT NULL,
               'intake_id', i.id, 'intake_state', i.state, 'author_id', i.author_id, 'author_name', au.display_name)
             ORDER BY v.checked_in_at, v.id)
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
        LEFT JOIN public.intakes i ON i.tenant_id = v.tenant_id AND i.visit_id = v.id
        LEFT JOIN public.staff au ON au.tenant_id = i.tenant_id AND au.id = i.author_id
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id AND v.cancel_reason IS NULL
         AND (v.closed_at IS NULL AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi
              OR v.closed_at >= v_lo AND v.closed_at < v_hi)), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- visit_waits (on 0539): the doctor of the visit; today by index.
CREATE OR REPLACE FUNCTION public.visit_waits(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  d date;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read who waits' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  d := public.roster_today(a.tenant_id, b.id);
  v_lo := d::timestamp AT TIME ZONE b.timezone;
  v_hi := (d + 1)::timestamp AT TIME ZONE b.timezone;
  RETURN jsonb_build_object('now', clock_timestamp(), 'timezone', b.timezone,
    'people', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.display_name, 'doctor', x.doctor, 'late', public.staff_delay_today(a.tenant_id, b.id, x.id)) ORDER BY x.display_name, x.id)
      FROM (SELECT s.id, s.display_name, bool_or(sb.role = 'doctor') AS doctor FROM public.staff s JOIN public.staff_branches sb ON sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = b.id
             WHERE s.tenant_id = a.tenant_id AND sb.role IN ('doctor','nurse','therapist')
               AND EXISTS (SELECT 1 FROM public.staff_shifts h WHERE h.tenant_id = s.tenant_id AND h.staff_id = s.id AND h.branch_id = b.id AND h.shift_date = d AND h.kind = 'work')
               AND NOT public.staff_on_leave(a.tenant_id, s.id, b.id, d)
             GROUP BY s.id, s.display_name) x), '[]'::jsonb),
    'visits', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'patient_id', v.patient_id, 'checked_in_at', v.checked_in_at,
               'starts_at', (SELECT public.appointment_expected(ap) FROM public.appointments ap WHERE ap.tenant_id = v.tenant_id AND ap.id = v.appointment_id),
               'intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'consent', v.consent, 'payment', v.payment, 'preparation', v.preparation, 'treatment', v.treatment, 'dispensing', v.dispensing,
               'assigned', (SELECT r.staff_id FROM public.visit_rooms r WHERE r.tenant_id = v.tenant_id AND r.visit_id = v.id ORDER BY r.set_at DESC, r.id DESC LIMIT 1),
               'doctor_id', (SELECT dn.doctor_id FROM public.visit_doctor_now(v.tenant_id, v.id) dn),
               'mine', EXISTS (SELECT 1 FROM public.intakes i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.author_id = a.staff_id),
               'since', greatest(v.checked_in_at,
                          (SELECT max(i.sent_at) FROM public.intakes i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id),
                          (SELECT max(e.signed_at) FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id),
                          (SELECT max(x.finished_at) FROM public.treatment_executions x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id)),
               -- what the visit was booked for, in order; the services that were joined on arrival too
               'for', coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', ap.performer_staff_id, 'minutes', public.booking_minutes(cv)) ORDER BY ap.starts_at, ap.id)
                        FROM public.appointments ap JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
                       WHERE ap.tenant_id = v.tenant_id AND ap.state = 'arrived'
                         AND (ap.id = v.appointment_id OR EXISTS (SELECT 1 FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id AND j.appointment_id = ap.id))), '[]'::jsonb),
               -- with whom she is at this moment
               'with', coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', w.who, 'from', w.at)) FROM (
                          SELECT e.author_id AS who, e.created_at AS at FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'draft' AND v.doctor = 'in_progress'
                          UNION ALL
                          SELECT x.performer_staff_id, x.started_at FROM public.treatment_executions x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.state <> 'finished') w), '[]'::jsonb))
             ORDER BY v.checked_in_at, v.id)
        FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id AND v.closed_at IS NULL AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi), '[]'::jsonb),
    'coming', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ap.id, 'staff_id', ap.performer_staff_id, 'starts_at', public.appointment_expected(ap), 'minutes', public.booking_minutes(cv)) ORDER BY ap.starts_at, ap.id)
        FROM public.appointments ap JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
       WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = b.id AND ap.state IN ('booked','confirmed') AND ap.starts_at >= v_lo AND ap.starts_at < v_hi), '[]'::jsonb));
END
$$;
