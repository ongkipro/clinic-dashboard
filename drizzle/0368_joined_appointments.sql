-- 0368_joined_appointments: x-b-patient
-- Several appointments on one arrival. A visit keeps the appointment it was opened on (visits.appointment_id); every further appointment of the same
-- patient, branch and day is joined to it once (visit_joined_appointments, insert only). The appointment becomes arrived, no second queue number is
-- given, and a DP still held goes to the patient's balance (deposit_decide, code joined_visit).
-- A visit already closed that day can be joined only when care was given in it (visit_has_care), so a DP cannot leave the manager's decision that way.
-- Replaced from their last bodies: visit_close (0262), appointment_no_show (0093), treatment_room_list (0320), staff_work_items (0350),
-- visit_item_price (0279), pendampingan_visit (0218). visit_check_in stays: one open visit per patient and branch.
-- lazy: pharmacy_room_depot reads the room of the first appointment only; the person who prepares can choose another room.
-- Expand only. REVIEW_REQUIRED (R3: the DP part).
CREATE TABLE "visit_joined_appointments" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"appointment_id" uuid NOT NULL,
	"joined_by" uuid NOT NULL,
	"joined_as" text NOT NULL,
	"joined_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "visit_joined_appointments_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "visit_joined_appointments_appointment_key" UNIQUE("tenant_id","appointment_id"),
	CONSTRAINT "visit_joined_appointments_as_check" CHECK ("visit_joined_appointments"."joined_as" in ('owner','admin_pusat','manager','fo_cashier'))
);
--> statement-breakpoint
ALTER TABLE "visit_joined_appointments" ADD CONSTRAINT "visit_joined_appointments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_joined_appointments" ADD CONSTRAINT "visit_joined_appointments_visit_fk" FOREIGN KEY ("tenant_id","branch_id","visit_id") REFERENCES "public"."visits"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_joined_appointments" ADD CONSTRAINT "visit_joined_appointments_appointment_fk" FOREIGN KEY ("tenant_id","branch_id","appointment_id") REFERENCES "public"."appointments"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_joined_appointments" ADD CONSTRAINT "visit_joined_appointments_joined_by_fk" FOREIGN KEY ("tenant_id","joined_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "visit_joined_appointments_visit_idx" ON "visit_joined_appointments" USING btree ("tenant_id","visit_id");--> statement-breakpoint
ALTER TABLE public.visit_joined_appointments ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY visit_joined_appointments_read ON public.visit_joined_appointments FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc','doctor','nurse','therapist']) AND public.app_branch_allowed(branch_id));--> statement-breakpoint
GRANT SELECT ON public.visit_joined_appointments TO clinic_app;--> statement-breakpoint
CREATE POLICY visit_joined_appointments_operator_read ON public.visit_joined_appointments FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.visit_joined_appointments', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.visit_joined_appointments TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.visit_joined_appointments', 'branch-scoped', 'visits', '{owner,admin_pusat,manager,fo_cashier,central_cs,bc,doctor,nurse,therapist}', 'visit_join_appointment (src/modules/visits)', 'branch of the visit');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.visit_joined_appointments', 'personal');--> statement-breakpoint
CREATE FUNCTION public.visit_joined_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a joined appointment is never changed or deleted' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.visits v JOIN public.appointments ap ON ap.tenant_id = v.tenant_id AND ap.branch_id = v.branch_id AND ap.id = NEW.appointment_id AND ap.state = 'arrived'
                  WHERE v.tenant_id = NEW.tenant_id AND v.branch_id = NEW.branch_id AND v.id = NEW.visit_id AND v.appointment_id IS DISTINCT FROM ap.id
                    AND public.patient_canonical(v.tenant_id, v.patient_id) = public.patient_canonical(ap.tenant_id, ap.patient_id))
     OR EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = NEW.tenant_id AND v.appointment_id = NEW.appointment_id) THEN
    RAISE EXCEPTION 'an appointment joins one visit of its own patient and branch' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_joined_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER visit_joined_guard BEFORE INSERT OR UPDATE OR DELETE ON public.visit_joined_appointments FOR EACH ROW EXECUTE FUNCTION public.visit_joined_guard();--> statement-breakpoint
ALTER TABLE public.visit_joined_appointments ENABLE ALWAYS TRIGGER visit_joined_guard;--> statement-breakpoint
CREATE TRIGGER visit_joined_no_truncate BEFORE TRUNCATE ON public.visit_joined_appointments FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.visit_joined_appointments ENABLE ALWAYS TRIGGER visit_joined_no_truncate;--> statement-breakpoint

-- The visit of that day this appointment can be joined to: the open one, else the last closed one in which care was given. Null: none.
CREATE FUNCTION public.appointment_here(ap public.appointments) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT v.id FROM public.visits v JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
   WHERE v.tenant_id = ap.tenant_id AND v.branch_id = ap.branch_id AND ap.state IN ('booked','confirmed')
     AND v.patient_id = ANY (public.patient_cluster(ap.tenant_id, public.patient_canonical(ap.tenant_id, ap.patient_id)))
     AND (v.checked_in_at AT TIME ZONE b.timezone)::date = (ap.starts_at AT TIME ZONE b.timezone)::date
     AND (v.closed_at IS NULL OR public.visit_has_care(v.tenant_id, v.id))
   ORDER BY (v.closed_at IS NULL) DESC, v.checked_in_at DESC, v.id LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_here(public.appointments) FROM PUBLIC;--> statement-breakpoint

-- Gabungkan ke kunjungan ini. p_visit is what the page showed: refused when the appointment belongs with another visit by now.
CREATE FUNCTION public.visit_join_appointment(p_visit uuid, p_appointment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.visit_actor();
  ap public.appointments;
  v public.visits;
  d public.booking_deposits;
BEGIN
  PERFORM public.booking_expire_holds(a.tenant_id);
  SELECT * INTO ap FROM public.appointments WHERE tenant_id = a.tenant_id AND id = p_appointment FOR UPDATE;
  SELECT * INTO v FROM public.visits WHERE tenant_id = a.tenant_id AND id = p_visit FOR UPDATE;
  IF ap.id IS NULL OR v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment or visit not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, ap.branch_id);
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, v.branch_id);
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF (ap.starts_at AT TIME ZONE (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id))::date
     <> (clock_timestamp() AT TIME ZONE (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id))::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_today' USING ERRCODE = '22023';
  END IF;
  IF public.appointment_here(ap) IS DISTINCT FROM v.id THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: other_visit' USING ERRCODE = '55000';
  END IF;
  UPDATE public.appointments SET state = 'arrived', state_changed_at = clock_timestamp(), state_changed_by = a.staff_id
   WHERE tenant_id = ap.tenant_id AND id = ap.id
  RETURNING * INTO ap;
  INSERT INTO public.visit_joined_appointments (tenant_id, branch_id, visit_id, appointment_id, joined_by, joined_as)
  VALUES (a.tenant_id, v.branch_id, v.id, ap.id, a.staff_id, a.role);
  IF v.closed_at IS NOT NULL THEN -- an open visit keeps the performer and the room until it closes (visit_close)
    UPDATE public.resource_reservations SET active = false WHERE tenant_id = ap.tenant_id AND branch_id = ap.branch_id AND appointment_id = ap.id AND active;
  END IF;
  -- The bill takes the DP of the appointment the visit was opened on; the DP of a joined one is paid from the balance.
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id AND x.state = 'held'
     AND NOT EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = x.tenant_id AND c.deposit_id = x.id AND c.state = 'waiting') FOR UPDATE;
  IF d.id IS NOT NULL THEN
    PERFORM public.deposit_decide(d, 'moved_to_balance', 'joined_visit', a.staff_id, a.role, NULL, NULL);
    PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'deposit_to_balance');
  END IF;
  PERFORM public.appointment_changed(ap, 'AppointmentJoinedVisit', 'appointment_joined_visit', jsonb_build_object('visit_id', v.id));
  RETURN jsonb_build_object('visit_id', v.id, 'appointment_id', ap.id, 'deposit', d.id IS NOT NULL);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_join_appointment(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_join_appointment(uuid, uuid) TO clinic_app;--> statement-breakpoint

-- Hari Ini, or one appointment: which visit each appointment of today belongs with (`joinable`) and what was joined (`joined`).
CREATE FUNCTION public.visit_same_day(p_branch uuid, p_appointment uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
  b public.branches;
  v_today date;
BEGIN
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the arrivals' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  v_today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object(
    'joinable', coalesce((SELECT jsonb_agg(jsonb_build_object('appointment_id', x.id, 'visit_id', v.id, 'checked_in_at', v.checked_in_at, 'open', v.closed_at IS NULL,
                            'service', cv.name, 'starts_at', x.starts_at,
                            'deposit', EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = x.tenant_id AND d.appointment_id = x.id AND d.state = 'held')) ORDER BY x.starts_at, x.id)
        FROM (SELECT ap.id, ap.tenant_id, ap.starts_at, ap.catalog_version_id, public.appointment_here(ap) AS visit_id FROM public.appointments ap
               WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = b.id AND ap.state IN ('booked','confirmed') AND (p_appointment IS NULL OR ap.id = p_appointment)
                 AND ap.starts_at >= v_today::timestamp AT TIME ZONE b.timezone AND ap.starts_at < (v_today + 1)::timestamp AT TIME ZONE b.timezone) x
        JOIN public.visits v ON v.tenant_id = x.tenant_id AND v.id = x.visit_id
        JOIN public.catalog_versions cv ON cv.tenant_id = x.tenant_id AND cv.id = x.catalog_version_id), '[]'::jsonb),
    'joined', coalesce((SELECT jsonb_agg(jsonb_build_object('appointment_id', ap.id, 'visit_id', v.id, 'checked_in_at', v.checked_in_at, 'open', v.closed_at IS NULL,
                            'service', cv.name, 'starts_at', ap.starts_at) ORDER BY ap.starts_at, ap.id)
        FROM public.visit_joined_appointments j
        JOIN public.visits v ON v.tenant_id = j.tenant_id AND v.id = j.visit_id
        JOIN public.appointments ap ON ap.tenant_id = j.tenant_id AND ap.id = j.appointment_id
        JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
       WHERE j.tenant_id = a.tenant_id AND j.branch_id = b.id
         AND CASE WHEN p_appointment IS NULL THEN v.closed_at IS NULL OR (v.closed_at AT TIME ZONE b.timezone)::date = v_today ELSE ap.id = p_appointment END), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_same_day(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_same_day(uuid, uuid) TO clinic_app;--> statement-breakpoint


CREATE OR REPLACE FUNCTION public.appointment_no_show(p_appointment uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  v_here uuid;
BEGIN
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF clock_timestamp() < public.appointment_no_show_from(ap) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: before_no_show_time' USING ERRCODE = '22023';
  END IF;
  -- 0368: she is here, or was treated here that day: the appointment is joined to that visit. A held DP after care keeps its own refusal (visited_here).
  v_here := public.appointment_here(ap);
  IF v_here IS NOT NULL AND (public.appointment_visited(ap) IS DISTINCT FROM 'here'
       OR NOT EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.state = 'held')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_is_here' USING ERRCODE = '55000';
  END IF;
  PERFORM public.appointment_release(ap);
  UPDATE public.appointments SET state = 'no_show', state_changed_at = clock_timestamp(), state_changed_by = public.app_staff_id()
   WHERE tenant_id = ap.tenant_id AND id = ap.id;
  PERFORM public.deposit_on_patient_change(ap, 'no_show', true); -- T-077 (PR-83): the DP is forfeited
  PERFORM public.appointment_changed(ap, 'AppointmentNoShow', 'appointment_no_show', '{}'::jsonb);
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.visit_close(p_visit uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.visit_actor();
  v public.visits;
  d public.booking_deposits;
  v_stopped boolean;
BEGIN
  SELECT * INTO v FROM public.visits WHERE tenant_id = a.tenant_id AND id = p_visit FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, v.branch_id);
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_closed' USING ERRCODE = '55000';
  END IF;
  IF public.addition_unbilled_counted(v.tenant_id, v.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: unbilled_addition' USING ERRCODE = '55000';
  END IF;
  IF public.treatment_unbilled_counted(v) THEN -- 0188 (BILL-1)
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: unbilled_treatment' USING ERRCODE = '55000';
  END IF;
  IF public.product_unbilled(v.tenant_id, v.id, true) THEN -- P03 (rulebook 26)
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: unbilled_product' USING ERRCODE = '55000';
  END IF;
  IF v.payment IN ('in_progress','blocked') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: unpaid_bill' USING ERRCODE = '55000';
  END IF;
  IF v.dispensing IN ('in_progress','blocked') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pending_dispensing' USING ERRCODE = '55000';
  END IF;
  IF v.treatment IN ('in_progress','blocked') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pending_treatment' USING ERRCODE = '55000';
  END IF;
  -- T-079 (PR-12, 17:341): the consultation fee is decided before the visit closes (may refuse consultation_fee_due).
  PERFORM public.consultation_fee_on_close(v, a.staff_id, a.role);
  -- P07 (rulebook 1 and 2): a DP still held goes to the balance when the patient was served or seen, or was stopped by the clinic or the doctor. After a
  -- check-in alone it stays for the branch manager (DP Perlu Diputuskan). It never blocks the closing.
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = v.tenant_id AND x.appointment_id = v.appointment_id AND x.state = 'held' FOR UPDATE;
  IF d.id IS NOT NULL THEN
    v_stopped := EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.state = 'waiting');
    IF v_stopped OR public.visit_has_care(v.tenant_id, v.id) THEN
      PERFORM public.deposit_decide(d, 'moved_to_balance', CASE WHEN v_stopped THEN 'visit_stopped' ELSE 'arrived_not_billed' END, a.staff_id, a.role, NULL, NULL);
      PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'deposit_to_balance');
    END IF;
  END IF;
  IF v.appointment_id IS NOT NULL THEN
    UPDATE public.resource_reservations SET active = false
     WHERE tenant_id = v.tenant_id AND branch_id = v.branch_id AND appointment_id = v.appointment_id AND active;
  END IF;
  UPDATE public.resource_reservations SET active = false -- 0368: and those of the joined appointments
   WHERE tenant_id = v.tenant_id AND branch_id = v.branch_id AND active AND appointment_id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id);
  -- HYG-AUDIT-2 (0144): a step still not started when the visit closes did not apply to it; it closes as not_needed in
  -- the same statement (a closed visit is final), so the board never shows a finished visit as unpaid or waiting.
  UPDATE public.visits SET closed_at = clock_timestamp(), closed_by = a.staff_id,
         intake = CASE WHEN intake = 'not_started' THEN 'not_needed' ELSE intake END,
         doctor = CASE WHEN doctor = 'not_started' THEN 'not_needed' ELSE doctor END,
         selection = CASE WHEN selection = 'not_started' THEN 'not_needed' ELSE selection END,
         consent = CASE WHEN consent = 'not_started' THEN 'not_needed' ELSE consent END,
         payment = CASE WHEN payment = 'not_started' THEN 'not_needed' ELSE payment END,
         preparation = CASE WHEN preparation = 'not_started' THEN 'not_needed' ELSE preparation END,
         treatment = CASE WHEN treatment = 'not_started' THEN 'not_needed' ELSE treatment END,
         dispensing = CASE WHEN dispensing = 'not_started' THEN 'not_needed' ELSE dispensing END
   WHERE tenant_id = v.tenant_id AND id = v.id
  RETURNING * INTO v;
  UPDATE public.queue_tickets SET state = 'done' WHERE tenant_id = v.tenant_id AND visit_id = v.id AND state <> 'done'; -- T-048
  PERFORM public.visit_changed(v, 'VisitClosed', 'visit_closed');
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.treatment_room_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.treatment_actor();
  b public.branches;
  v_today date;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = a.branch_id;
  IF NOT FOUND OR NOT public.treatment_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  v_lo := v_today::timestamp AT TIME ZONE b.timezone;
  v_hi := (v_today + 1)::timestamp AT TIME ZONE b.timezone;
  RETURN jsonb_build_object('now', clock_timestamp(), 'today', v_today, 'branch_name', b.name, 'visits', coalesce((
    SELECT jsonb_agg(x.j ORDER BY x.checked_in_at, x.id) FROM (
      SELECT v.id, v.checked_in_at, jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'closed', v.closed_at IS NOT NULL,
               'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'blocker', v.blocker,
               'steps', jsonb_build_object('intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'consent', v.consent, 'payment', v.payment,
                                           'preparation', v.preparation, 'treatment', v.treatment, 'dispensing', v.dispensing),
               'room', coalesce(
                 (SELECT jsonb_build_object('id', r.id, 'name', r.name) FROM public.treatment_executions e JOIN public.rooms r ON r.tenant_id = e.tenant_id AND r.id = e.room_id
                   WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id ORDER BY e.started_at DESC LIMIT 1),
                 (SELECT jsonb_build_object('id', r.id, 'name', r.name) FROM public.rooms r WHERE r.tenant_id = v.tenant_id AND r.id = vr.room_id), -- 0238
                 (SELECT jsonb_build_object('id', r.id, 'name', r.name) FROM public.resource_reservations rr JOIN public.rooms r ON r.tenant_id = rr.tenant_id AND r.id = rr.resource_id
                   WHERE rr.tenant_id = v.tenant_id AND (rr.appointment_id = v.appointment_id OR rr.appointment_id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id)) AND rr.kind = 'room' AND r.kind = 'treatment'
                   ORDER BY (rr.appointment_id = v.appointment_id) DESC NULLS LAST, rr.active DESC, rr.id LIMIT 1)),
               'taken_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = v.tenant_id AND s.id = vr.staff_id),
               -- "Tugas saya": who treats, assists or supervises, who was set for the patient, or who is booked for the appointment
               'mine', coalesce(vr.staff_id = a.staff_id, false)
                 OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND a.staff_id IN (public.treatment_performer_of(e.tenant_id, e.id), e.assisting_staff_id, e.supervisor_staff_id))
                 OR vr.staff_id IS NULL AND EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = v.tenant_id AND (ap.id = v.appointment_id OR ap.id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id)) AND ap.performer_staff_id = a.staff_id),
               'items', coalesce((
                 SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'name', cv.name, 'stage', t.stage,
                          'execution', (SELECT jsonb_build_object('id', e.id, 'state', e.state, 'stage', e.stage, 'stage_started_at', e.stage_started_at,
                                                                  'paused_at', e.paused_at, 'outcome', e.outcome)
                                          FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))
                          ORDER BY t.stage, cv.name, t.id)
                   FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
                   JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                  WHERE t.tenant_id = v.tenant_id AND t.id IN ( -- 0187: the two sources by their own index; one OR read every plan item
                          SELECT q.id FROM public.care_plans k JOIN public.plan_items q ON q.tenant_id = k.tenant_id AND q.plan_id = k.id AND q.removed_at IS NULL
                           WHERE k.tenant_id = v.tenant_id AND k.state = 'active' AND k.patient_id = ANY (cl.ids) AND public.treatment_item_listed(v, q.id)
                          UNION SELECT e.plan_item_id FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id)), '[]'::jsonb)
             ) AS j
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
        CROSS JOIN LATERAL (SELECT public.patient_cluster(v.tenant_id, pt.id) AS ids OFFSET 0) cl
        LEFT JOIN LATERAL public.visit_room_now(v.tenant_id, v.id) vr ON true
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id
         AND (v.closed_at IS NULL AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi OR v.closed_at >= v_lo AND v.closed_at < v_hi)
         AND (EXISTS (SELECT 1 FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
                       WHERE t.tenant_id = v.tenant_id AND t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY (cl.ids) AND public.treatment_item_listed(v, t.id))
              OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id))) x), '[]'::jsonb));
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.staff_work_items(p_tenant uuid, p_staff uuid, p_minus_role text, p_minus_branch uuid)
 RETURNS TABLE(kind text, id uuid, branch_id uuid, patient_id uuid, starts_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT 'appointment', ap.id, ap.branch_id, ap.patient_id, ap.starts_at FROM public.appointments ap
   WHERE ap.tenant_id = p_tenant AND ap.performer_staff_id = p_staff AND ap.state <> 'arrived' AND public.appointment_live(ap) AND public.appointment_expected(ap) + (ap.ends_at - ap.starts_at) > clock_timestamp()
     AND NOT public.appointment_staffed(ap, p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'waiting', v.id, v.branch_id, v.patient_id, v.checked_in_at FROM public.visits v
    JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
   WHERE v.tenant_id = p_tenant AND v.closed_at IS NULL
     AND (v.checked_in_at AT TIME ZONE b.timezone)::date = (clock_timestamp() AT TIME ZONE b.timezone)::date
     AND (EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = v.tenant_id AND (ap.id = v.appointment_id OR ap.id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id)) AND ap.performer_staff_id = p_staff
                     AND NOT public.appointment_staffed(ap, p_minus_role, p_minus_branch))
            AND (v.doctor IN ('not_started','in_progress') OR v.treatment IN ('not_started','in_progress'))
          OR EXISTS (SELECT 1 FROM public.treatment_executions e JOIN public.plan_items i ON i.tenant_id = e.tenant_id AND i.id = e.plan_item_id
                      WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.performer_staff_id = p_staff AND e.finished_at IS NULL
                        AND NOT public.staff_works_at(p_tenant, p_staff, v.branch_id, coalesce((SELECT array_agg(DISTINCT r.role) FROM public.service_staff_eligibility s
                              CROSS JOIN LATERAL unnest(CASE WHEN s.role IS NOT NULL THEN ARRAY[s.role] WHEN s.staff_id = p_staff THEN ARRAY['doctor','nurse','therapist'] ELSE '{}' END) r(role)
                             WHERE s.tenant_id = i.tenant_id AND s.version_id = i.catalog_version_id AND s.mode IN ('performs','supervised')), ARRAY['doctor','nurse','therapist']),
                              clock_timestamp(), p_minus_role, p_minus_branch)))
  UNION ALL
  SELECT 'exam', e.id, e.branch_id, e.patient_id, e.created_at FROM public.examinations e
   WHERE e.tenant_id = p_tenant AND e.author_id = p_staff AND e.state = 'draft'
     AND NOT public.staff_works_at(p_tenant, p_staff, e.branch_id, ARRAY['doctor'], 'infinity', p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'chat', c.id, c.branch_id, c.patient_id, c.last_inbound_at FROM public.conversations c
   WHERE c.tenant_id = p_tenant AND c.assignee_staff_id = p_staff AND c.state = 'open'
     AND NOT public.staff_works_at(p_tenant, p_staff, c.branch_id, ARRAY['central_cs','manager','fo_cashier','bc'], 'infinity', p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'lead', l.id, l.branch_id, l.patient_id, l.created_at FROM public.leads l
   WHERE l.tenant_id = p_tenant AND l.assignee_staff_id = p_staff AND l.stage NOT IN ('converted','lost')
     AND NOT public.staff_works_at(p_tenant, p_staff, l.branch_id, ARRAY['central_cs','bc','manager'], 'infinity', p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'followup', f.id, f.branch_id, f.patient_id, f.created_at FROM public.followups f
   WHERE f.tenant_id = p_tenant AND f.assignee_staff_id = p_staff AND f.state = 'open'
     AND NOT public.staff_works_at(p_tenant, p_staff, f.branch_id, CASE WHEN f.role_queue = 'bc' THEN ARRAY['bc'] ELSE ARRAY['central_cs','manager'] END, 'infinity', p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'cash', s.id, s.branch_id, NULL, s.opened_at FROM public.cash_shifts s
   WHERE s.tenant_id = p_tenant AND s.cashier_id = p_staff AND s.state IN ('open','recount')
     AND NOT public.staff_works_at(p_tenant, p_staff, s.branch_id, ARRAY[s.cashier_role], 'infinity', p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'plan', cp.id, cp.branch_id, cp.patient_id, g.effective_from FROM public.guiding_bc_assignments g
    JOIN public.care_plans cp ON cp.tenant_id = g.tenant_id AND cp.id = g.care_plan_id AND cp.state = 'active'
   WHERE g.tenant_id = p_tenant AND g.staff_id = p_staff AND g.state = 'active'
     AND NOT public.staff_works_at(p_tenant, p_staff, cp.branch_id, ARRAY['bc'], 'infinity', p_minus_role, p_minus_branch)
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.visit_item_price(p_tenant uuid, p_visit uuid, p_item uuid, p_now bigint)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT coalesce((SELECT min(least(p_now, public.catalog_branch_price_then(ap.tenant_id, p_item, ap.branch_id, public.appointment_price_day(ap))))
                     FROM public.visits v JOIN public.appointments ap ON ap.tenant_id = v.tenant_id AND (ap.id = v.appointment_id OR ap.id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id))
                     JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id AND cv.item_id = p_item
                    WHERE v.tenant_id = p_tenant AND v.id = p_visit AND p_now IS NOT NULL), p_now)
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.pendampingan_visit(p_visit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v public.visits;
  pt public.patients;
  i public.intakes;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR NOT a.role IN ('bc','doctor','facility_head','records_officer') OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = v.tenant_id AND id = public.patient_canonical(v.tenant_id, v.patient_id);
  SELECT * INTO i FROM public.intakes WHERE tenant_id = v.tenant_id AND visit_id = v.id;
  PERFORM public.audit_append('clinical_read', 'intake', coalesce(i.id, v.id), 'success', 'intake_viewed');
  RETURN jsonb_build_object(
    'visit', jsonb_build_object('id', v.id, 'branch_id', v.branch_id, 'checked_in_at', v.checked_in_at, 'closed', v.closed_at IS NOT NULL,
              'intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'payment', v.payment,
              -- 0218: the category of the booked service (null: a walk-in), which chooses the safety questions (rule 126).
              'service_category', (SELECT cv.category FROM public.appointments ap JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
                                    WHERE ap.tenant_id = v.tenant_id AND (ap.id = v.appointment_id OR ap.id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id))
                                    ORDER BY (cv.category = 'facial'), (ap.id = v.appointment_id) DESC, ap.id LIMIT 1)), -- 0368: a facial asks less, so another booked service decides
    'patient', jsonb_build_object('id', pt.id, 'name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date, 'sex', pt.sex),
    'intake', CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object(
              'id', i.id, 'state', i.state, 'complaint', i.complaint, 'author_id', i.author_id,
              'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = i.author_id),
              'sent_at', i.sent_at, 'reviewed_prior', to_jsonb(i.reviewed_prior),
              'facts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'value', f.value, 'provenance', f.provenance, 'prior_fact_id', f.prior_fact_id,
                                                    'current_value', coalesce(l.corrected_value, f.value), 'verified_at', l.verified_at) ORDER BY f.kind)
                                   FROM public.intake_facts f CROSS JOIN LATERAL public.intake_decision_latest(f.tenant_id, f.id) l WHERE f.tenant_id = i.tenant_id AND f.intake_id = i.id), '[]'::jsonb),
              'observation', (SELECT jsonb_build_object('chips', to_jsonb(o.chips), 'note', o.note) FROM public.skin_observations o WHERE o.tenant_id = i.tenant_id AND o.intake_id = i.id)) END,
    'history', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', h.id, 'kind', h.kind, 'value', h.value, 'provenance', h.provenance,
               'sent_at', (SELECT ii.sent_at FROM public.intakes ii WHERE ii.tenant_id = h.tenant_id AND ii.id = h.intake_id),
               -- 0209: the value in force (a doctor's correction or clearing, else the BC's own) and when a doctor last decided on it.
               'current_value', coalesce(l.corrected_value, h.value), 'verified_at', l.verified_at) ORDER BY h.kind)
        FROM public.intake_history(v.tenant_id, v.patient_id, i.id) h
        CROSS JOIN LATERAL public.intake_decision_latest(h.tenant_id, h.id) l), '[]'::jsonb),
    'visits_before', coalesce((
      SELECT jsonb_agg(jsonb_build_object('visit_id', ii.visit_id, 'sent_at', ii.sent_at, 'complaint', ii.complaint) ORDER BY ii.sent_at DESC)
        FROM (SELECT * FROM public.intakes ii WHERE ii.tenant_id = v.tenant_id AND ii.state = 'sent' AND ii.id IS DISTINCT FROM i.id
                 AND ii.patient_id = ANY (public.patient_cluster(v.tenant_id, pt.id)) ORDER BY ii.sent_at DESC LIMIT 5) ii), '[]'::jsonb));
END
$function$;
