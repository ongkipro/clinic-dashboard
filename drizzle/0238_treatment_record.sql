-- 0238_treatment_record: b-clinic-3
-- GAPS N04, a complete treatment record. New: the note of the person who gave the care with a signature (treatment_notes; Permenkes 24/2022 Pasal 16),
-- the room and the person of a waiting patient (visit_rooms), the request for a control visit (control_visit_requests), their commands, and the readers
-- treatment_record, treatment_notes_due, patient_treatment_records, control_request_list. Replaced from their last bodies: treatment_get (0165),
-- treatment_room_list (0187), treatment_waits (0198), treatment_room_notes (0231). Expand only; no row is rewritten.

-- ── Tables ──────────────────────────────────────────────────────────────────────────────────────────────────────
-- A note may change until it is signed; a signed version is final. The first version is the note, a later one a correction or an addendum.
CREATE FUNCTION public.treatment_notes_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'treatment notes are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND (OLD.signed_at IS NOT NULL
     OR (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.visit_id, NEW.execution_id, NEW.version, NEW.kind) IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.visit_id, OLD.execution_id, OLD.version, OLD.kind)) THEN
    RAISE EXCEPTION 'a signed treatment note is final' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_notes_guard() FROM PUBLIC;--> statement-breakpoint

CREATE TABLE "treatment_notes" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"kind" text NOT NULL,
	"body" text NOT NULL,
	"reason" text,
	"written_by" uuid NOT NULL,
	"written_as" text NOT NULL,
	"written_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"signed_by" uuid,
	"signed_as" text,
	"signed_at" timestamp with time zone,
	"content" jsonb,
	"content_hash" text,
	CONSTRAINT "treatment_notes_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "treatment_notes_version_key" UNIQUE("tenant_id","execution_id","version"),
	CONSTRAINT "treatment_notes_check" CHECK ("treatment_notes"."version" >= 1 and "treatment_notes"."kind" in ('original','correction','addendum') and ("treatment_notes"."kind" = 'original') = ("treatment_notes"."version" = 1)
      and length(btrim("treatment_notes"."body")) between 3 and 4000 and ("treatment_notes"."kind" = 'original') = ("treatment_notes"."reason" is null) and ("treatment_notes"."reason" is null or length(btrim("treatment_notes"."reason")) between 3 and 500)
      and "treatment_notes"."written_as" in ('doctor','nurse','therapist') and num_nonnulls("treatment_notes"."signed_by","treatment_notes"."signed_as","treatment_notes"."signed_at","treatment_notes"."content","treatment_notes"."content_hash") in (0,5)
      and ("treatment_notes"."version" = 1 or "treatment_notes"."signed_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "treatment_notes" ADD CONSTRAINT "treatment_notes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_notes" ADD CONSTRAINT "treatment_notes_execution_fk" FOREIGN KEY ("tenant_id","branch_id","visit_id","execution_id") REFERENCES "public"."treatment_executions"("tenant_id","branch_id","visit_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_notes" ADD CONSTRAINT "treatment_notes_written_by_fk" FOREIGN KEY ("tenant_id","written_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_notes" ADD CONSTRAINT "treatment_notes_signed_by_fk" FOREIGN KEY ("tenant_id","signed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.treatment_notes', 'tenant-shared', 'treatment', '{}', 'treatment_note_write (src/modules/treatment)', 'as the treatment');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.treatment_notes', 'never');--> statement-breakpoint
ALTER TABLE public.treatment_notes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER treatment_notes_guard BEFORE INSERT OR UPDATE OR DELETE ON public.treatment_notes FOR EACH ROW EXECUTE FUNCTION public.treatment_notes_guard();--> statement-breakpoint
ALTER TABLE public.treatment_notes ENABLE ALWAYS TRIGGER treatment_notes_guard;--> statement-breakpoint
CREATE TRIGGER treatment_notes_no_truncate BEFORE TRUNCATE ON public.treatment_notes FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.treatment_notes ENABLE ALWAYS TRIGGER treatment_notes_no_truncate;--> statement-breakpoint

-- Who takes a waiting patient and where: the newest row counts, an empty column says nobody or no room.
CREATE TABLE "visit_rooms" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"room_id" uuid,
	"staff_id" uuid,
	"set_by" uuid NOT NULL,
	"set_as" text NOT NULL,
	"set_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "visit_rooms_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "visit_rooms" ADD CONSTRAINT "visit_rooms_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_rooms" ADD CONSTRAINT "visit_rooms_visit_fk" FOREIGN KEY ("tenant_id","branch_id","visit_id") REFERENCES "public"."visits"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_rooms" ADD CONSTRAINT "visit_rooms_room_fk" FOREIGN KEY ("tenant_id","branch_id","room_id") REFERENCES "public"."rooms"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_rooms" ADD CONSTRAINT "visit_rooms_staff_id_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_rooms" ADD CONSTRAINT "visit_rooms_set_by_fk" FOREIGN KEY ("tenant_id","set_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.visit_rooms', 'tenant-shared', 'treatment', '{}', 'treatment_room_set (src/modules/treatment)', 'as the visit');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.visit_rooms', 'never');--> statement-breakpoint
ALTER TABLE public.visit_rooms ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER visit_rooms_guard BEFORE INSERT OR UPDATE OR DELETE ON public.visit_rooms FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.visit_rooms ENABLE ALWAYS TRIGGER visit_rooms_guard;--> statement-breakpoint
CREATE TRIGGER visit_rooms_no_truncate BEFORE TRUNCATE ON public.visit_rooms FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.visit_rooms ENABLE ALWAYS TRIGGER visit_rooms_no_truncate;--> statement-breakpoint

CREATE INDEX "visit_rooms_visit_idx" ON "visit_rooms" USING btree ("tenant_id","visit_id","set_at");--> statement-breakpoint

-- The room asks the front desk to book a control visit. The day is chosen by a person. No free text, so no clinical text can reach the desk.
CREATE FUNCTION public.control_visit_requests_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'control visit requests are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.closed_at IS NOT NULL OR TG_OP = 'UPDATE' AND (OLD.closed_at IS NOT NULL
     OR (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.visit_id, NEW.execution_id, NEW.wanted_on, NEW.asked_by, NEW.asked_as, NEW.asked_at)
        IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.visit_id, OLD.execution_id, OLD.wanted_on, OLD.asked_by, OLD.asked_as, OLD.asked_at)) THEN
    RAISE EXCEPTION 'a control visit request is asked once and closed once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.control_visit_requests_guard() FROM PUBLIC;--> statement-breakpoint

CREATE TABLE "control_visit_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"wanted_on" date NOT NULL,
	"asked_by" uuid NOT NULL,
	"asked_as" text NOT NULL,
	"asked_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"outcome" text,
	"closed_by" uuid,
	"closed_as" text,
	"closed_at" timestamp with time zone,
	CONSTRAINT "control_visit_requests_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "control_visit_requests_check" CHECK (("control_visit_requests"."outcome" is null or "control_visit_requests"."outcome" in ('booked','dropped')) and num_nonnulls("control_visit_requests"."outcome","control_visit_requests"."closed_by","control_visit_requests"."closed_as","control_visit_requests"."closed_at") in (0,4))
);
--> statement-breakpoint
ALTER TABLE "control_visit_requests" ADD CONSTRAINT "control_visit_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "control_visit_requests" ADD CONSTRAINT "control_visit_requests_execution_fk" FOREIGN KEY ("tenant_id","branch_id","visit_id","execution_id") REFERENCES "public"."treatment_executions"("tenant_id","branch_id","visit_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "control_visit_requests" ADD CONSTRAINT "control_visit_requests_asked_by_fk" FOREIGN KEY ("tenant_id","asked_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "control_visit_requests" ADD CONSTRAINT "control_visit_requests_closed_by_fk" FOREIGN KEY ("tenant_id","closed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.control_visit_requests', 'tenant-shared', 'treatment', '{}', 'treatment_control_ask, control_request_close (src/modules/treatment)', 'as the visit');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.control_visit_requests', 'never');--> statement-breakpoint
ALTER TABLE public.control_visit_requests ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER control_visit_requests_guard BEFORE INSERT OR UPDATE OR DELETE ON public.control_visit_requests FOR EACH ROW EXECUTE FUNCTION public.control_visit_requests_guard();--> statement-breakpoint
ALTER TABLE public.control_visit_requests ENABLE ALWAYS TRIGGER control_visit_requests_guard;--> statement-breakpoint
CREATE TRIGGER control_visit_requests_no_truncate BEFORE TRUNCATE ON public.control_visit_requests FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.control_visit_requests ENABLE ALWAYS TRIGGER control_visit_requests_no_truncate;--> statement-breakpoint

CREATE UNIQUE INDEX "control_visit_requests_open_key" ON "control_visit_requests" USING btree ("tenant_id","execution_id") WHERE "control_visit_requests"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "control_visit_requests_branch_idx" ON "control_visit_requests" USING btree ("tenant_id","branch_id","wanted_on");--> statement-breakpoint

INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('control_asked', 'Pasien perlu dibuatkan jadwal kontrol', '{fo_cashier}', '{control_visit_request}', false);--> statement-breakpoint

-- ── What the room lists ─────────────────────────────────────────────────────────────────────────────────────────
-- Treatments only: every service, and a product given in the room (DEC-065). Never a package. A product leaves the list when the patient did not
-- choose it (the choice of the visit was sent without it, or nothing was bought), declined it, or took it home. What was started always stays.
CREATE FUNCTION public.treatment_item_listed(v public.visits, p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = p_item)
      OR EXISTS (
    SELECT 1 FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
      JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
     WHERE t.tenant_id = v.tenant_id AND t.id = p_item AND CASE ci.kind
       WHEN 'service' THEN true
       WHEN 'product' THEN
         NOT EXISTS (SELECT 1 FROM public.selection_items s JOIN public.dispensings d ON d.tenant_id = s.tenant_id AND d.selection_item_id = s.id
                      WHERE s.tenant_id = v.tenant_id AND s.plan_item_id = t.id AND (d.state IN ('handed','cancelled')
                        OR EXISTS (SELECT 1 FROM public.product_declines x WHERE x.tenant_id = d.tenant_id AND x.dispensing_id = d.id AND x.ended_at IS NULL)))
         AND (public.addition_of_visit(v.tenant_id, v.id, t.id)
              OR EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = v.tenant_id AND s.plan_item_id = t.id)
              OR NOT EXISTS (SELECT 1 FROM public.selections s WHERE s.tenant_id = v.tenant_id AND s.visit_id = v.id)
                 AND NOT EXISTS (SELECT 1 FROM public.visit_no_purchases n WHERE n.tenant_id = v.tenant_id AND n.visit_id = v.id AND n.withdrawn_at IS NULL))
       ELSE false END)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_item_listed(public.visits, uuid) FROM PUBLIC;--> statement-breakpoint

-- The newest room and person set for a visit.
CREATE FUNCTION public.visit_room_now(p_tenant uuid, p_visit uuid) RETURNS public.visit_rooms
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT r.* FROM public.visit_rooms r WHERE r.tenant_id = p_tenant AND r.visit_id = p_visit ORDER BY r.set_at DESC, r.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_room_now(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- 0165 body: treatments only, and the room and person set for the visit.
CREATE OR REPLACE FUNCTION public.treatment_get(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
      SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'name', cv.name, 'stage', t.stage, 'qty', t.qty,
               'blockers', to_jsonb(public.treatment_item_blockers(v, t.id)),
               'performers', coalesce((
                 SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'mode', m.mode,
                          'credential_ok', public.credential_valid(s.id, v.branch_id, clock_timestamp())) ORDER BY s.display_name, s.id)
                   FROM public.staff s
                   CROSS JOIN LATERAL (SELECT public.consent_mode(v.tenant_id, v.branch_id, s.id, t.catalog_version_id) AS mode) m
                  WHERE s.tenant_id = v.tenant_id AND m.mode IN ('performs','supervised')), '[]'::jsonb),
               'execution', (SELECT to_jsonb(e) - 'tenant_id' - 'start_command_key' - 'finish_command_key'
                               FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))
             ORDER BY t.stage, cv.name, t.id)
        FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
        JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       WHERE t.tenant_id = v.tenant_id AND (t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, pt.id)) AND public.treatment_item_listed(v, t.id)
             OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))), '[]'::jsonb),
    'assigned', (SELECT jsonb_build_object('room_id', r.room_id, 'staff_id', r.staff_id) FROM public.visit_room_now(v.tenant_id, v.id) r WHERE r.id IS NOT NULL), -- 0238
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
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_get(uuid) TO clinic_app;--> statement-breakpoint

-- 0187 body: treatments only, the room set for a waiting patient, who takes the patient and whether that is the reader.
CREATE OR REPLACE FUNCTION public.treatment_room_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
                   WHERE v.appointment_id IS NOT NULL AND rr.tenant_id = v.tenant_id AND rr.appointment_id = v.appointment_id AND rr.kind = 'room' AND r.kind = 'treatment'
                   ORDER BY rr.active DESC, rr.id LIMIT 1)),
               'taken_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = v.tenant_id AND s.id = vr.staff_id),
               -- "Tugas saya": who treats, assists or supervises, who was set for the patient, or who is booked for the appointment
               'mine', coalesce(vr.staff_id = a.staff_id, false)
                 OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND a.staff_id IN (e.performer_staff_id, e.assisting_staff_id, e.supervisor_staff_id))
                 OR vr.staff_id IS NULL AND v.appointment_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = v.tenant_id AND ap.id = v.appointment_id AND ap.performer_staff_id = a.staff_id),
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
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_room_list() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_room_list() TO clinic_app;--> statement-breakpoint

-- 0198 body: treatments only.
CREATE OR REPLACE FUNCTION public.treatment_waits() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_tz text;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','nurse','therapist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not use the treatment room' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot serve visits now' USING ERRCODE = '42501';
  END IF;
  IF NOT public.treatment_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT x.timezone INTO v_tz FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = a.branch_id;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('visit_id', v.id, 'waits', to_jsonb(w.waits)) ORDER BY v.checked_in_at, v.id)
      FROM public.visits v
      CROSS JOIN LATERAL (
        SELECT i.waits FROM (
          SELECT t.id, t.stage, public.treatment_item_blockers(v, t.id) AS waits
            FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
           WHERE t.tenant_id = v.tenant_id AND t.removed_at IS NULL AND c.state = 'active'
             AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))
             AND public.treatment_item_listed(v, t.id)
             AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id)) i
         ORDER BY cardinality(i.waits), i.stage, i.id LIMIT 1) w
     WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.closed_at IS NULL
       AND (v.checked_in_at AT TIME ZONE v_tz)::date = (clock_timestamp() AT TIME ZONE v_tz)::date), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_waits() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_waits() TO clinic_app;--> statement-breakpoint

-- 0231 body: which check of a device is overdue and since when, and the kinds of device a treatment names (GAPS N04 (4)).
CREATE OR REPLACE FUNCTION public.treatment_room_notes(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  v_today date;
  v_people uuid[];
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := public.safety_today(v.tenant_id, v.branch_id);
  v_people := public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id));
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'device_lines_viewed');
  RETURN jsonb_build_object('hold', coalesce(public.delegation_hold_from(v.tenant_id, v.branch_id) <= v_today, false),
    'away', coalesce((SELECT jsonb_agg(s.display_name ORDER BY s.display_name) FROM public.staff s WHERE s.tenant_id = v.tenant_id AND public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'doctor')
        AND public.staff_on_leave(v.tenant_id, s.id, v.branch_id, v_today)), '[]'::jsonb),
    'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'overdue', EXISTS (SELECT 1 FROM public.device_schedules c WHERE c.tenant_id = d.tenant_id AND c.device_id = d.id AND c.active AND c.next_due_on < v_today),
        'type', d.device_type, 'due', (SELECT jsonb_agg(jsonb_build_object('kind', c.kind, 'on', c.next_due_on) ORDER BY c.next_due_on, c.kind) FROM public.device_schedules c WHERE c.tenant_id = d.tenant_id AND c.device_id = d.id AND c.active AND c.next_due_on < v_today)) ORDER BY d.label, d.id)
        FROM public.branch_devices d WHERE d.tenant_id = v.tenant_id AND d.branch_id = v.branch_id AND d.is_active AND d.device_type <> 'centrifuge'), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'category', cv.category,
        'uses_device', coalesce(cv.category IN ('laser_ablative','laser_non_ablative','microneedling'), false) OR EXISTS (SELECT 1 FROM public.service_resources r WHERE r.tenant_id = cv.tenant_id AND r.version_id = cv.id AND r.kind = 'device' AND r.code <> 'centrifuge'),
        'device_types', coalesce((SELECT jsonb_agg(DISTINCT r.code) FROM public.service_resources r WHERE r.tenant_id = cv.tenant_id AND r.version_id = cv.id AND r.kind = 'device'), '[]'::jsonb),
        'delegations', CASE WHEN cv.category IS NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'state', public.delegation_state(v.tenant_id, v.branch_id, s.id, cv.category, v_today)) ORDER BY s.display_name, s.id)
            FROM public.staff s WHERE s.tenant_id = v.tenant_id AND public.consent_mode(v.tenant_id, v.branch_id, s.id, t.catalog_version_id) = 'supervised'), '[]'::jsonb) END,
        'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'device_id', l.device_id, 'device', d.label, 'area', l.area, 'settings', l.settings, 'by', s.display_name, 'at', l.recorded_at) ORDER BY l.recorded_at, l.id)
            FROM public.treatment_device_lines l JOIN public.treatment_executions e ON e.tenant_id = l.tenant_id AND e.id = l.execution_id JOIN public.branch_devices d ON d.tenant_id = l.tenant_id AND d.id = l.device_id
            JOIN public.staff s ON s.tenant_id = l.tenant_id AND s.id = l.recorded_by
           WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)), '[]'::jsonb),
        'confirmed', (SELECT jsonb_build_object('by', s.display_name, 'at', f.confirmed_at, 'note', f.note) FROM public.treatment_confirmations f JOIN public.treatment_executions e ON e.tenant_id = f.tenant_id AND e.id = f.execution_id
            JOIN public.staff s ON s.tenant_id = f.tenant_id AND s.id = f.confirmed_by WHERE f.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id ORDER BY f.confirmed_at DESC LIMIT 1),
        'previous', coalesce((SELECT jsonb_agg(q.j) FROM (
            SELECT DISTINCT ON (l.device_id) jsonb_build_object('device_id', l.device_id, 'area', l.area, 'settings', l.settings, 'at', e.started_at) AS j
              FROM public.treatment_device_lines l JOIN public.treatment_executions e ON e.tenant_id = l.tenant_id AND e.id = l.execution_id JOIN public.visits o ON o.tenant_id = e.tenant_id AND o.id = e.visit_id
              JOIN public.plan_items ot ON ot.tenant_id = e.tenant_id AND ot.id = e.plan_item_id JOIN public.catalog_versions ov ON ov.tenant_id = ot.tenant_id AND ov.id = ot.catalog_version_id
             WHERE l.tenant_id = v.tenant_id AND o.id <> v.id AND o.checked_in_at < v.checked_in_at AND o.patient_id = ANY (v_people) AND ov.item_id = cv.item_id AND l.branch_id = v.branch_id
               AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)
             ORDER BY l.device_id, e.started_at DESC, l.recorded_at DESC) q), '[]'::jsonb)))
      FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
     WHERE t.tenant_id = v.tenant_id AND (t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY (v_people)
           OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_room_notes(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_room_notes(uuid) TO clinic_app;--> statement-breakpoint

-- ── The record of a treatment ───────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.treatment_record_json(e public.treatment_executions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('execution_id', e.id, 'visit_id', e.visit_id, 'plan_item_id', e.plan_item_id, 'name', cv.name, 'started_at', e.started_at, 'finished_at', e.finished_at,
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = e.tenant_id AND b.id = e.branch_id), 'outcome', e.outcome, 'stop_reason', e.stop_reason,
    'room', (SELECT r.name FROM public.rooms r WHERE r.tenant_id = e.tenant_id AND r.id = e.room_id),
    'performer', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.performer_staff_id),
    'assistant', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.assisting_staff_id),
    'supervisor', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.supervisor_staff_id),
    'materials', coalesce((SELECT jsonb_agg(jsonb_build_object('name', lb.name, 'unit', si.unit, 'amount', g.consumed, 'batch_no', b.batch_no, 'expiry', g.expiry) ORDER BY lb.name, g.expiry, b.batch_no, g.batch_id)
        FROM public.treatment_requests(e) q CROSS JOIN LATERAL public.material_batch_ledger(q.tenant_id, q.id) g
        JOIN public.stock_batches b ON b.tenant_id = q.tenant_id AND b.id = g.batch_id JOIN public.stock_items si ON si.tenant_id = b.tenant_id AND si.id = b.item_id
        CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb WHERE g.consumed > 0), '[]'::jsonb),
    'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('device', d.label, 'area', l.area, 'settings', l.settings) ORDER BY l.recorded_at, l.id)
        FROM public.treatment_device_lines l JOIN public.branch_devices d ON d.tenant_id = l.tenant_id AND d.id = l.device_id
       WHERE l.tenant_id = e.tenant_id AND l.execution_id = e.id AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)), '[]'::jsonb))
    FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
   WHERE t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_record_json(public.treatment_executions) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.treatment_notes_json(p_tenant uuid, p_execution uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('version', n.version, 'kind', n.kind, 'body', n.body, 'reason', n.reason, 'written_by', w.display_name, 'written_at', n.written_at,
           'signed_by', s.display_name, 'signed_as', n.signed_as, 'signed_at', n.signed_at) ORDER BY n.version), '[]'::jsonb)
    FROM public.treatment_notes n JOIN public.staff w ON w.tenant_id = n.tenant_id AND w.id = n.written_by LEFT JOIN public.staff s ON s.tenant_id = n.tenant_id AND s.id = n.signed_by
   WHERE n.tenant_id = p_tenant AND n.execution_id = p_execution
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_notes_json(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- May the signed note still be corrected? As the doctor's record (DEC-159): within 48 hours of the signature, and only when it was signed on the day of
-- the treatment. Afterwards an addendum.
CREATE FUNCTION public.treatment_note_open(p_tenant uuid, p_execution uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT clock_timestamp() < n.signed_at + interval '48 hours' AND (n.signed_at AT TIME ZONE b.timezone)::date = (e.finished_at AT TIME ZONE b.timezone)::date
    FROM public.treatment_notes n JOIN public.treatment_executions e ON e.tenant_id = n.tenant_id AND e.id = n.execution_id JOIN public.branches b ON b.tenant_id = n.tenant_id AND b.id = n.branch_id
   WHERE n.tenant_id = p_tenant AND n.execution_id = p_execution AND n.version = 1 AND n.signed_at IS NOT NULL), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_note_open(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- p {body, sign, kind?, version?, reason?}. sign false keeps an unsigned note (whoever performed, assisted or finished). sign true is for the person who
-- gave the care, with an enrolled second factor (the module checks the code): the first signature, then a correction or an addendum with a reason. `version`
-- is the newest version the screen showed.
CREATE FUNCTION public.treatment_note_write(p_execution uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  o public.treatment_notes;
  v_body text;
  v_reason text;
  v_kind text;
  v_sign boolean;
  v_last integer;
  v_content jsonb;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'body' - 'sign' - 'kind' - 'version' - 'reason' <> '{}'::jsonb OR jsonb_typeof(p -> 'sign') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  v_sign := (p ->> 'sign')::boolean;
  v_body := public.safety_text(p, 'body', 3, 4000, true);
  IF e.state <> 'finished' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_finished' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO o FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.version = 1;
  SELECT coalesce(max(n.version), 0) INTO v_last FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.signed_at IS NOT NULL;
  IF NOT v_sign THEN
    IF a.staff_id IS DISTINCT FROM e.performer_staff_id AND a.staff_id IS DISTINCT FROM e.assisting_staff_id AND a.staff_id IS DISTINCT FROM e.finished_by THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: not_your_treatment' USING ERRCODE = '42501';
    ELSIF v_last > 0 THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: note_signed' USING ERRCODE = '55000';
    END IF;
    IF o.id IS NULL THEN
      INSERT INTO public.treatment_notes (tenant_id, branch_id, visit_id, execution_id, version, kind, body, written_by, written_as)
      VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, 1, 'original', v_body, a.staff_id, a.role) RETURNING id INTO v_id;
    ELSE
      UPDATE public.treatment_notes SET body = v_body, written_by = a.staff_id, written_as = a.role, written_at = clock_timestamp() WHERE tenant_id = o.tenant_id AND id = o.id RETURNING id INTO v_id;
    END IF;
    PERFORM public.audit_append('settings_change', 'treatment_note', v_id, 'success', 'treatment_note_kept');
    RETURN jsonb_build_object('id', v_id, 'version', 1, 'signed', false);
  END IF;
  IF a.staff_id IS DISTINCT FROM e.performer_staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: performer_only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                   JOIN public.auth_user u ON u.id = m.account_id AND u.two_factor_enabled WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: second_factor_required' USING ERRCODE = '42501';
  END IF;
  v_kind := coalesce(p ->> 'kind', 'original');
  IF v_kind NOT IN ('original','correction','addendum') OR (v_kind = 'original') <> (v_last = 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN v_last > 0 THEN 'note_signed' ELSE 'not_signed' END USING ERRCODE = '55000';
  END IF;
  IF v_last > 0 THEN
    v_reason := public.safety_text(p, 'reason', 3, 500, true);
    IF (p ->> 'version') IS DISTINCT FROM v_last::text THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: stale_version' USING ERRCODE = '55000';
    ELSIF v_kind = 'correction' AND NOT public.treatment_note_open(e.tenant_id, e.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_window_closed' USING ERRCODE = '55000';
    ELSIF v_kind = 'correction' AND v_body = (SELECT n.body FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.kind <> 'addendum' ORDER BY n.version DESC LIMIT 1) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: no_change' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- what was signed: the treatment as it stands now, with the note
  v_content := public.treatment_record_json(e) || jsonb_strip_nulls(jsonb_build_object('note', v_body, 'kind', v_kind, 'reason', v_reason));
  IF o.id IS NOT NULL AND v_last = 0 THEN
    UPDATE public.treatment_notes SET body = v_body, signed_by = a.staff_id, signed_as = a.role, signed_at = clock_timestamp(), content = v_content, content_hash = public.record_hash(v_content)
     WHERE tenant_id = o.tenant_id AND id = o.id RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.treatment_notes (tenant_id, branch_id, visit_id, execution_id, version, kind, body, reason, written_by, written_as, signed_by, signed_as, signed_at, content, content_hash)
    VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, v_last + 1, v_kind, v_body, v_reason, a.staff_id, a.role, a.staff_id, a.role, clock_timestamp(), v_content, public.record_hash(v_content)) RETURNING id INTO v_id;
  END IF;
  PERFORM public.audit_append('sign', 'treatment_note', v_id, 'success', 'treatment_note_' || CASE v_kind WHEN 'original' THEN 'signed' WHEN 'correction' THEN 'corrected' ELSE 'added' END);
  RETURN jsonb_build_object('id', v_id, 'version', greatest(v_last + 1, 1), 'signed', true);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_note_write(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_note_write(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- The finished treatments of a visit for the room: the record, the notes, what the reader may do with the note, the aftercare text and the control visit.
CREATE FUNCTION public.treatment_record(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = v.tenant_id AND x.id = v.branch_id;
  SELECT * INTO pt FROM public.patients x WHERE x.tenant_id = v.tenant_id AND x.id = public.patient_canonical(v.tenant_id, v.patient_id);
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'treatment_record_viewed');
  RETURN jsonb_build_object('today', public.safety_today(v.tenant_id, v.branch_id), 'timezone', b.timezone, 'branch', b.name, 'address', b.address,
    'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = v.tenant_id), 'patient', pt.full_name, 'mrn', pt.mrn,
    'reader', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'items', coalesce((SELECT jsonb_agg(public.treatment_record_json(e) || jsonb_build_object('notes', public.treatment_notes_json(e.tenant_id, e.id),
        'may', CASE WHEN a.staff_id = e.performer_staff_id THEN CASE WHEN n.id IS NULL THEN 'sign' WHEN public.treatment_note_open(e.tenant_id, e.id) THEN 'correct' ELSE 'add' END
                    WHEN n.id IS NULL AND a.staff_id IN (e.assisting_staff_id, e.finished_by) THEN 'write' END,
        'aftercare', CASE WHEN e.counted THEN nullif(btrim(coalesce(cv.aftercare_text, '')), '') END,
        'control', (SELECT jsonb_build_object('id', c.id, 'wanted_on', c.wanted_on, 'outcome', c.outcome) FROM public.control_visit_requests c
                     WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id ORDER BY c.asked_at DESC, c.id DESC LIMIT 1)) ORDER BY e.finished_at, e.id)
        FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        LEFT JOIN public.treatment_notes n ON n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.version = 1 AND n.signed_at IS NOT NULL
       WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished'), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_record(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_record(uuid) TO clinic_app;--> statement-breakpoint

-- The reader's own finished treatments of the last 14 days at this branch that still wait for a signature. No text of a note.
CREATE FUNCTION public.treatment_notes_due() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
BEGIN
  IF NOT public.treatment_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('execution_id', e.id, 'visit_id', e.visit_id, 'treatment', cv.name, 'patient_name', p.full_name, 'patient_mrn', p.mrn, 'finished_at', e.finished_at) ORDER BY e.finished_at, e.id)
    FROM public.treatment_executions e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id JOIN public.patients p ON p.tenant_id = v.tenant_id AND p.id = public.patient_canonical(v.tenant_id, v.patient_id)
    JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
   WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.performer_staff_id = a.staff_id AND e.state = 'finished' AND e.finished_at > clock_timestamp() - interval '14 days'
     AND NOT EXISTS (SELECT 1 FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.signed_at IS NOT NULL)), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_notes_due() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_notes_due() TO clinic_app;--> statement-breakpoint

-- The treatments of one patient at the active branch, for those who read the medical record (as record_get): the profile and the examination sheet.
CREATE FUNCTION public.patient_treatment_records(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_reader(ARRAY['doctor','facility_head','records_officer']);
  v_people uuid[];
BEGIN
  IF a.branch_id IS NULL OR NOT public.app_branch_allowed(a.branch_id) OR NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_people := public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient));
  PERFORM public.audit_append('clinical_read', 'patient', p_patient, 'success', 'treatment_records_viewed');
  RETURN coalesce((SELECT jsonb_agg(public.treatment_record_json(x.e) || jsonb_build_object('notes', public.treatment_notes_json(a.tenant_id, (x.e).id)) ORDER BY (x.e).finished_at DESC, (x.e).id DESC)
    FROM (SELECT e FROM public.treatment_executions e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
           WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.state = 'finished' AND v.patient_id = ANY (v_people) ORDER BY e.finished_at DESC, e.id DESC LIMIT 50) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_treatment_records(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_treatment_records(uuid) TO clinic_app;--> statement-breakpoint

-- ── The room and the person of a waiting patient ────────────────────────────────────────────────────────────────
CREATE FUNCTION public.treatment_room_set(p_visit uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits := public.treatment_visit_locked(a.tenant_id, a.branch_id, p_visit);
  v_room uuid;
  v_staff uuid;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'room_id' - 'staff_id' <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: room' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_room := (p ->> 'room_id')::uuid;
    v_staff := (p ->> 'staff_id')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: room' USING ERRCODE = '22023';
  END;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  IF v_room IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.tenant_id = v.tenant_id AND r.branch_id = v.branch_id AND r.id = v_room AND r.kind = 'treatment' AND r.is_active) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: room not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_staff IS NOT NULL AND NOT (public.consent_staff_role(v.tenant_id, v_staff, v.branch_id, 'doctor') OR public.consent_staff_role(v.tenant_id, v_staff, v.branch_id, 'nurse')
     OR public.consent_staff_role(v.tenant_id, v_staff, v.branch_id, 'therapist')) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.visit_rooms (tenant_id, branch_id, visit_id, room_id, staff_id, set_by, set_as) VALUES (v.tenant_id, v.branch_id, v.id, v_room, v_staff, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'visit', v.id, 'success', 'visit_room_set');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_room_set(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_room_set(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- ── The request for a control visit ─────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.treatment_control_ask(p_execution uuid, p_day text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  v_day date := public.safety_date(jsonb_build_object('wanted_on', p_day), 'wanted_on');
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
  v_id uuid;
BEGIN
  IF e.state <> 'finished' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_finished' USING ERRCODE = '55000';
  ELSIF v_day <= v_today OR v_day > v_today + 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: wanted_on' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.control_visit_requests (tenant_id, branch_id, visit_id, execution_id, wanted_on, asked_by, asked_as)
    VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, v_day, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: control_open' USING ERRCODE = '55000';
  END;
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
  VALUES (e.tenant_id, 'control_asked', 'fo_cashier', e.branch_id, 'control_visit_request', v_id, a.staff_id);
  PERFORM public.audit_append('settings_change', 'control_visit_request', v_id, 'success', 'control_visit_asked');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_control_ask(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_control_ask(uuid, text) TO clinic_app;--> statement-breakpoint

-- The front desk (or Central CS) closes it when the appointment is made or the patient does not want one; the room may only withdraw it.
CREATE FUNCTION public.control_request_close(p_request uuid, p_outcome text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  c public.control_visit_requests;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('fo_cashier','central_cs','doctor','nurse','therapist') OR a.role IN ('doctor','nurse','therapist') AND p_outcome IS DISTINCT FROM 'dropped' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not close a control visit request' USING ERRCODE = '42501';
  ELSIF p_outcome IS NULL OR p_outcome NOT IN ('booked','dropped') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: outcome' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO c FROM public.control_visit_requests x WHERE x.tenant_id = a.tenant_id AND x.id = p_request FOR UPDATE;
  IF NOT FOUND OR a.role <> 'central_cs' AND c.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(c.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: request not found' USING ERRCODE = 'P0002';
  ELSIF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot serve visits now' USING ERRCODE = '42501';
  ELSIF c.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: control_closed' USING ERRCODE = '55000';
  END IF;
  UPDATE public.control_visit_requests SET outcome = p_outcome, closed_by = a.staff_id, closed_as = a.role, closed_at = clock_timestamp() WHERE tenant_id = c.tenant_id AND id = c.id;
  PERFORM public.audit_append('settings_change', 'control_visit_request', c.id, 'success', 'control_visit_' || p_outcome);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.control_request_close(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.control_request_close(uuid, text) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.control_request_list(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('fo_cashier','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read control visit requests' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  RETURN jsonb_build_object('today', public.safety_today(b.tenant_id, b.id), 'requests', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', c.id, 'patient_id', p.id, 'patient_name', p.full_name, 'patient_mrn', p.mrn, 'treatment', cv.name, 'treated_on', (e.finished_at AT TIME ZONE b.timezone)::date,
             'wanted_on', c.wanted_on, 'asked_by', s.display_name) ORDER BY c.wanted_on, c.asked_at, c.id)
      FROM public.control_visit_requests c JOIN public.visits v ON v.tenant_id = c.tenant_id AND v.id = c.visit_id JOIN public.patients p ON p.tenant_id = v.tenant_id AND p.id = public.patient_canonical(v.tenant_id, v.patient_id)
      JOIN public.treatment_executions e ON e.tenant_id = c.tenant_id AND e.id = c.execution_id JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.asked_by
     WHERE c.tenant_id = b.tenant_id AND c.branch_id = b.id AND c.closed_at IS NULL), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.control_request_list(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.control_request_list(uuid) TO clinic_app;
