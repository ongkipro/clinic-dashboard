-- 0520_appointments_together: wfront (FF-3; PR-6, PR-83, UX-5). Expand only. It books, moves and lets arrive several appointments at once: REVIEW_REQUIRED.
-- "Facial dan laser sekali datang" was two bookings that knew nothing of each other: two searches, two chances to lose the second place, two moves.
-- appointment_links ties appointments with one id: `visit` several services of one patient on one day (at most four, here), `course` the sessions of a
-- series and `friends` people who come together (both written by later functions). Every appointment stays what it was, with its own person, room, DP and
-- history. The tie follows an appointment that is moved, is never deleted, and counts only while the members stand (and, visit and friends, on one day).
-- All or none: every member is booked by booking_create and moved by appointment_reschedule_shown / _clinic, in one transaction, so no rule of theirs is
-- copied or loosened. Two treatments that need days between them (treatment_pair_rules) are not booked or moved into one visit in that order.
-- Rollback: the older image never calls the new functions; tied appointments then stand as single ones.
CREATE TABLE public.appointment_links (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	link_id uuid NOT NULL,
	kind text NOT NULL,
	appointment_id uuid NOT NULL,
	linked_by uuid,
	linked_as text NOT NULL,
	linked_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT appointment_links_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT appointment_links_one_key UNIQUE (tenant_id, kind, appointment_id),
	CONSTRAINT appointment_links_check CHECK (kind IN ('visit','course','friends')),
	CONSTRAINT appointment_links_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT appointment_links_appointment_fk FOREIGN KEY (tenant_id, branch_id, appointment_id) REFERENCES public.appointments(tenant_id, branch_id, id) ON DELETE restrict,
	CONSTRAINT appointment_links_linked_by_fk FOREIGN KEY (tenant_id, linked_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX appointment_links_link_idx ON public.appointment_links USING btree (tenant_id, link_id);--> statement-breakpoint
-- No grant and no policy: only the functions below read and write it.
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.appointment_links', 'tenant-shared', 'scheduling', '{}', 'appointments_book_together (src/modules/scheduling/together/together.ts); appointments_link_follow', 'branch of the appointments');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.appointment_links', 'never');--> statement-breakpoint
ALTER TABLE public.appointment_links ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE FUNCTION public.appointment_links_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a tie between appointments is never changed or deleted' USING ERRCODE = '42501';
  END IF;
  -- one id, one kind, one branch
  IF EXISTS (SELECT 1 FROM public.appointment_links l WHERE l.tenant_id = NEW.tenant_id AND l.link_id = NEW.link_id AND (l.kind <> NEW.kind OR l.branch_id <> NEW.branch_id)) THEN
    RAISE EXCEPTION 'tied appointments share kind and branch' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER appointment_links_guard BEFORE INSERT OR UPDATE OR DELETE ON public.appointment_links FOR EACH ROW EXECUTE FUNCTION public.appointment_links_guard();--> statement-breakpoint
ALTER TABLE public.appointment_links ENABLE ALWAYS TRIGGER appointment_links_guard;--> statement-breakpoint
CREATE TRIGGER appointment_links_no_truncate BEFORE TRUNCATE ON public.appointment_links FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.appointment_links ENABLE ALWAYS TRIGGER appointment_links_no_truncate;--> statement-breakpoint

-- ── The tie follows a moved appointment, whoever moved it ───────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.appointments_link_follow() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.appointment_links (tenant_id, branch_id, link_id, kind, appointment_id, linked_by, linked_as)
  SELECT l.tenant_id, l.branch_id, l.link_id, l.kind, NEW.rescheduled_to, NEW.state_changed_by, 'moved'
    FROM public.appointment_links l WHERE l.tenant_id = NEW.tenant_id AND l.appointment_id = NEW.id
  ON CONFLICT ON CONSTRAINT appointment_links_one_key DO NOTHING;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE TRIGGER appointments_link_follow AFTER UPDATE OF state ON public.appointments FOR EACH ROW WHEN (NEW.state = 'rescheduled' AND OLD.state <> 'rescheduled') EXECUTE FUNCTION public.appointments_link_follow();--> statement-breakpoint
ALTER TABLE public.appointments ENABLE ALWAYS TRIGGER appointments_link_follow;--> statement-breakpoint
CREATE FUNCTION public.appointments_tie(p_tenant uuid, p_kind text, p_ids uuid[]) RETURNS uuid
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_link uuid := public.uuid_generate_v7();
BEGIN
  INSERT INTO public.appointment_links (tenant_id, branch_id, link_id, kind, appointment_id, linked_by, linked_as)
  SELECT ap.tenant_id, ap.branch_id, v_link, p_kind, ap.id, public.app_staff_id(), public.app_acting_role()
    FROM public.appointments ap WHERE ap.tenant_id = p_tenant AND ap.id = ANY (p_ids);
  RETURN v_link;
END
$$;--> statement-breakpoint
-- The members that count beside an appointment, itself included: standing ones; for a visit and for friends of its own day.
CREATE FUNCTION public.appointment_mates(ap public.appointments, p_kind text) RETURNS SETOF public.appointments
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT o.* FROM public.appointment_links m
    JOIN public.appointment_links l ON l.tenant_id = m.tenant_id AND l.link_id = m.link_id
    JOIN public.appointments o ON o.tenant_id = l.tenant_id AND o.id = l.appointment_id
    JOIN public.branches b ON b.tenant_id = o.tenant_id AND b.id = o.branch_id
   WHERE m.tenant_id = ap.tenant_id AND m.appointment_id = ap.id AND m.kind = p_kind
     AND (o.id = ap.id OR o.state IN ('booked','confirmed','arrived') OR o.state = 'held' AND o.hold_until > clock_timestamp())
     AND (p_kind = 'course' OR (o.starts_at AT TIME ZONE b.timezone)::date = (ap.starts_at AT TIME ZONE b.timezone)::date)
   ORDER BY o.starts_at, o.id
$$;--> statement-breakpoint

-- ── Two treatments in one visit: the days the clinic wants between them ─────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.booking_pair_days(p_tenant uuid, p_branch uuid, p_first uuid, p_then uuid, p_on date) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT nullif((k.pairs ->> (public.pair_kind((public.interval_rule_here(p_tenant, p_branch, a.item_id, p_on)).sort) || '>'
                           || public.pair_kind((public.interval_rule_here(p_tenant, p_branch, b.item_id, p_on)).sort)))::integer, 0)
    FROM public.catalog_versions a, public.catalog_versions b, public.pair_rules_here(p_tenant, p_branch, p_on) k
   WHERE a.tenant_id = p_tenant AND a.id = p_first AND b.tenant_id = p_tenant AND b.id = p_then AND a.item_id <> b.item_id AND k.id IS NOT NULL
$$;--> statement-breakpoint
CREATE FUNCTION public.appointments_pair_order(ap public.appointments) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.appointment_mates(ap, 'visit') x JOIN public.appointment_mates(ap, 'visit') y ON x.starts_at < y.starts_at
              WHERE public.booking_pair_days(ap.tenant_id, ap.branch_id, x.catalog_version_id, y.catalog_version_id,
                      (ap.starts_at AT TIME ZONE (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id))::date) > 0) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: pair_order' USING ERRCODE = '22023';
  END IF;
END
$$;--> statement-breakpoint
-- For the search: which service may not come right after which other one, and how many days they need. Numbers only, no reason and no clinical word.
CREATE FUNCTION public.booking_pairs(p_branch uuid, p_versions uuid[], p_on date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not book' USING ERRCODE = '42501';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF p_on IS NULL OR coalesce(cardinality(p_versions), 0) NOT BETWEEN 2 AND 4 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: services' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('first', x.v, 'then', y.v, 'days', d.n))
                     FROM (SELECT DISTINCT unnest(p_versions) AS v) x CROSS JOIN (SELECT DISTINCT unnest(p_versions) AS v) y
                     CROSS JOIN LATERAL (SELECT public.booking_pair_days(a.tenant_id, p_branch, x.v, y.v, p_on) AS n) d
                    WHERE x.v <> y.v AND d.n > 0), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- ── Book several services of one patient for one day: all or none ───────────────────────────────────────────────────────────────────────────────
-- p_items: [{"version": uuid, "start": instant, "staff": uuid or null}], two to four.
CREATE FUNCTION public.appointments_book_together(p_branch uuid, p_patient uuid, p_items jsonb, p_channel text, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  i record;
  r jsonb;
  v_ids uuid[] := '{}';
  v_out jsonb := '[]';
  v_link uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not book' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 2 AND 4 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: services' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(DISTINCT ((x.value ->> 'start')::timestamptz AT TIME ZONE b.timezone)::date) FROM jsonb_array_elements(p_items) x) <> 1 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: one_day' USING ERRCODE = '22023';
  END IF;
  FOR i IN SELECT (x.value ->> 'version')::uuid AS version, (x.value ->> 'start')::timestamptz AS at, (x.value ->> 'staff')::uuid AS staff FROM jsonb_array_elements(p_items) x ORDER BY 2 LOOP
    r := public.booking_create(p_branch, p_patient, i.version, i.at, i.staff, p_channel, NULL, NULL, p_note, false);
    v_ids := v_ids || (r ->> 'appointment_id')::uuid;
    v_out := v_out || jsonb_build_array(r);
  END LOOP;
  v_link := public.appointments_tie(a.tenant_id, 'visit', v_ids);
  PERFORM public.appointments_pair_order(ap) FROM public.appointments ap WHERE ap.tenant_id = a.tenant_id AND ap.id = v_ids[1];
  RETURN jsonb_build_object('link_id', v_link, 'items', v_out);
END
$$;--> statement-breakpoint

-- ── Move several tied appointments: all or none ─────────────────────────────────────────────────────────────────────────────────────────────────
-- p_moves: [{"id", "start", "staff", "shown"}]; p_reason: the clinic asks for the move (owner and manager, as appointment_reschedule_clinic decides).
-- Their own old places are free for each other. Who moves later goes last first, who moves earlier first first: so no member meets the old time of another.
CREATE FUNCTION public.appointments_move_together(p_moves jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  i record;
  ap public.appointments;
  r jsonb;
  v_ids uuid[];
  v_out jsonb := '[]';
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF jsonb_typeof(p_moves) IS DISTINCT FROM 'array' OR jsonb_array_length(p_moves) NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: moves' USING ERRCODE = '22023';
  END IF;
  SELECT array_agg((x.value ->> 'id')::uuid) INTO v_ids FROM jsonb_array_elements(p_moves) x;
  FOR i IN SELECT unnest(v_ids) AS id LOOP
    ap := public.appointment_open(i.id); -- role, clinic and branch of every one, before anything is let go
    IF ap.state NOT IN ('booked','confirmed') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
    END IF;
  END LOOP;
  IF (SELECT count(DISTINCT x) FROM unnest(v_ids) x) <> cardinality(v_ids)
     OR NOT EXISTS (SELECT 1 FROM public.appointment_links l WHERE l.tenant_id = a.tenant_id AND l.appointment_id = ANY (v_ids) GROUP BY l.link_id HAVING count(*) = cardinality(v_ids)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_together' USING ERRCODE = '55000';
  END IF;
  PERFORM public.appointment_release(o) FROM public.appointments o WHERE o.tenant_id = a.tenant_id AND o.id = ANY (v_ids);
  FOR i IN SELECT o.id, m.at, m.staff, m.shown FROM (SELECT (x.value ->> 'id')::uuid AS id, (x.value ->> 'start')::timestamptz AS at, (x.value ->> 'staff')::uuid AS staff, x.value ->> 'shown' AS shown FROM jsonb_array_elements(p_moves) x) m
             JOIN public.appointments o ON o.tenant_id = a.tenant_id AND o.id = m.id
            ORDER BY (m.at > o.starts_at) DESC, CASE WHEN m.at > o.starts_at THEN -extract(epoch FROM o.starts_at) ELSE extract(epoch FROM o.starts_at) END, o.id LOOP
    r := CASE WHEN p_reason IS NULL THEN public.appointment_reschedule_shown(i.id, i.at, i.staff, i.shown) ELSE public.appointment_reschedule_clinic(i.id, i.at, i.staff, i.shown, p_reason) END;
    v_out := v_out || jsonb_build_array(r || jsonb_build_object('from', i.id));
  END LOOP;
  PERFORM public.appointments_pair_order(o) FROM public.appointments o WHERE o.tenant_id = a.tenant_id AND o.id = (v_out -> 0 ->> 'appointment_id')::uuid;
  RETURN v_out;
END
$$;--> statement-breakpoint

-- ── One arrival for the whole visit: the first is checked in, the others join it (0368) ─────────────────────────────────────────────────────────
CREATE FUNCTION public.visit_check_in_together(p_appointment uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_visit uuid := public.visit_check_in(p_appointment);
  o record;
BEGIN
  FOR o IN SELECT m.id FROM public.appointments ap CROSS JOIN LATERAL public.appointment_mates(ap, 'visit') m
            WHERE ap.tenant_id = public.app_tenant_id() AND ap.id = p_appointment AND m.id <> ap.id AND m.state IN ('booked','confirmed') ORDER BY m.starts_at, m.id LOOP
    PERFORM public.visit_join_appointment(v_visit, o.id);
  END LOOP;
  RETURN v_visit;
END
$$;--> statement-breakpoint

-- ── Reads: who belongs to an appointment, and the marks of a list ───────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.appointment_companions(p_appointment uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  ap public.appointments;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc','doctor','nurse','therapist']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the calendar' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO ap FROM public.appointments WHERE tenant_id = a.tenant_id AND id = p_appointment;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, ap.branch_id);
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('kind', k.kind, 'id', o.id, 'state', o.state, 'starts_at', o.starts_at, 'ends_at', o.ends_at, 'service_name', v.name,
                       'performer_id', o.performer_staff_id, 'performer_name', s.display_name, 'patient_id', pt.id, 'patient_name', pt.full_name) ORDER BY k.kind, o.starts_at, o.id)
      FROM (VALUES ('visit'), ('course'), ('friends')) k(kind)
      CROSS JOIN LATERAL public.appointment_mates(ap, k.kind) o
      JOIN public.catalog_versions v ON v.tenant_id = o.tenant_id AND v.id = o.catalog_version_id
      JOIN public.staff s ON s.tenant_id = o.tenant_id AND s.id = o.performer_staff_id
      JOIN public.patients pt ON pt.tenant_id = o.tenant_id AND pt.id = public.patient_canonical(o.tenant_id, o.patient_id)
     WHERE o.id <> ap.id), '[]'::jsonb);
END
$$;--> statement-breakpoint
-- [{"id": appointment, "kind", "link", "n": how many stand that day}]; only where more than one stands.
CREATE FUNCTION public.appointment_link_marks(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc','doctor','nurse','therapist']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the calendar' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 62 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: dates' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'link', q.link_id, 'n', q.n))
      FROM (SELECT o.id, l.kind, l.link_id, count(*) OVER (PARTITION BY l.link_id, (o.starts_at AT TIME ZONE b.timezone)::date) AS n
              FROM public.appointments o JOIN public.appointment_links l ON l.tenant_id = o.tenant_id AND l.appointment_id = o.id
             WHERE o.tenant_id = a.tenant_id AND o.branch_id = b.id AND l.kind <> 'course' AND public.appointment_live(o)
               AND o.starts_at >= p_from::timestamp AT TIME ZONE b.timezone AND o.starts_at < (p_to + 1)::timestamp AT TIME ZONE b.timezone) q
     WHERE q.n > 1), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- ── "Terakhir dengan ...": a hint beside the person, never a choice ─────────────────────────────────────────────────────────────────────────────
-- Who did this service last for the patient, else who did the last treatment of any kind. Name and day only. `here`: she can be booked for it at this branch.
CREATE FUNCTION public.patient_last_with(p_patient uuid, p_branch uuid, p_version uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.catalog_versions;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not book' USING ERRCODE = '42501';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  SELECT * INTO v FROM public.catalog_versions x WHERE x.tenant_id = a.tenant_id AND x.id = p_version;
  IF v.id IS NULL OR NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient or service not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN (SELECT jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'on', (e.finished_at AT TIME ZONE b.timezone)::date, 'same', cv.item_id = v.item_id,
                   'here', public.booking_eligible(a.tenant_id, p_branch, v.id, v.category, s.id))
            FROM public.visits w
            JOIN public.treatment_executions e ON e.tenant_id = w.tenant_id AND e.visit_id = w.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop'
            JOIN public.plan_items i ON i.tenant_id = e.tenant_id AND i.id = e.plan_item_id
            JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id
            JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
            JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = e.performer_staff_id
           WHERE w.tenant_id = a.tenant_id AND w.patient_id = ANY (public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient)))
           ORDER BY (cv.item_id = v.item_id) DESC, e.finished_at DESC, e.id DESC LIMIT 1);
END
$$;--> statement-breakpoint

-- ── Rights ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.appointment_links_guard(), public.appointments_link_follow(), public.appointments_tie(uuid, text, uuid[]), public.appointment_mates(public.appointments, text),
  public.booking_pair_days(uuid, uuid, uuid, uuid, date), public.appointments_pair_order(public.appointments), public.booking_pairs(uuid, uuid[], date),
  public.appointments_book_together(uuid, uuid, jsonb, text, text), public.appointments_move_together(jsonb, text), public.visit_check_in_together(uuid),
  public.appointment_companions(uuid), public.appointment_link_marks(uuid, date, date), public.patient_last_with(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.booking_pairs(uuid, uuid[], date), public.appointments_book_together(uuid, uuid, jsonb, text, text), public.appointments_move_together(jsonb, text),
  public.visit_check_in_together(uuid), public.appointment_companions(uuid), public.appointment_link_marks(uuid, date, date), public.patient_last_with(uuid, uuid, uuid) TO clinic_app;
