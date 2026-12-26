-- 0495_unavailable_now: wfront (FF-2; PR-48, PR-83, UX-33). Expand only. It closes booking places and decides the cause of a DP: REVIEW_REQUIRED.
-- A person, a room or a device drops out in the middle of the day. Until now only a leave of whole days said so, and only a manager could record it,
-- so whoever fell ill at 13.00 stayed bookable, also online. resource_outages says from when until when; everything that gives a place away asks it, so
-- the places close at the press. The appointments stay as they are and are worked off on Janji Terdampak: a colleague at the same hour, another room,
-- another time, or cancelled. A person is out for one day at most here (who is away longer has a leave: Sakit or Izin, by the manager); a room or a device
-- also without an end. An outage is ended, never deleted; what was moved while it lasted stays moved.
-- Also closed from now on: a device the logbook calls out of service (it was named as affected and still booked).
-- A leave stays per branch, as it is recorded; for the DP a leave Sakit of another branch still counts (0325).
-- Rollback: the older image never calls the new functions; an open outage keeps its places closed until it ends.
CREATE TABLE public.resource_outages (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	kind text NOT NULL,
	resource_id uuid NOT NULL,
	starts_at timestamp with time zone NOT NULL,
	ends_at timestamp with time zone,
	note text,
	recorded_by uuid NOT NULL,
	recorded_as text NOT NULL,
	recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	ended_at timestamp with time zone,
	ended_by uuid,
	ended_as text,
	CONSTRAINT resource_outages_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT resource_outages_check CHECK (kind IN ('staff','room','device') AND (ends_at IS NOT NULL OR kind <> 'staff') AND (ends_at IS NULL OR ends_at > starts_at)
      AND (note IS NULL OR length(btrim(note)) BETWEEN 3 AND 200) AND num_nonnulls(ended_at, ended_by, ended_as) IN (0, 3)),
	-- two open records of the same person, room or device never overlap
	CONSTRAINT resource_outages_no_overlap EXCLUDE USING gist (tenant_id WITH =, kind WITH =, resource_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (ended_at IS NULL),
	CONSTRAINT resource_outages_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT resource_outages_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
	CONSTRAINT resource_outages_recorded_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT resource_outages_ended_by_fk FOREIGN KEY (tenant_id, ended_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX resource_outages_resource_idx ON public.resource_outages USING btree (tenant_id, kind, resource_id);--> statement-breakpoint
-- No grant and no policy: only the functions below read and write it.
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.resource_outages', 'tenant-shared', 'scheduling', '{}', 'outage_start, outage_until, outage_end (src/modules/scheduling/outages/outages.ts)', 'branch that recorded it; a person is out at every branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.resource_outages', 'never');--> statement-breakpoint
ALTER TABLE public.resource_outages ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE FUNCTION public.resource_outages_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'an outage is ended, never deleted' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  IF TG_OP = 'INSERT' THEN
    IF NEW.ended_at IS NOT NULL OR NOT public.outage_subject(NEW.tenant_id, NEW.branch_id, NEW.kind, NEW.resource_id) THEN
      RAISE EXCEPTION 'an outage starts open and names a person, a room or a device of its branch' USING ERRCODE = '42501';
    END IF;
  ELSIF OLD.ended_at IS NOT NULL OR to_jsonb(NEW) - '{ends_at,ended_at,ended_by,ended_as}'::text[] IS DISTINCT FROM to_jsonb(OLD) - '{ends_at,ended_at,ended_by,ended_as}'::text[] THEN
    RAISE EXCEPTION 'only the end of an open outage changes' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER resource_outages_guard BEFORE INSERT OR UPDATE OR DELETE ON public.resource_outages FOR EACH ROW EXECUTE FUNCTION public.resource_outages_guard();--> statement-breakpoint
ALTER TABLE public.resource_outages ENABLE ALWAYS TRIGGER resource_outages_guard;--> statement-breakpoint
CREATE TRIGGER resource_outages_no_truncate BEFORE TRUNCATE ON public.resource_outages FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.resource_outages ENABLE ALWAYS TRIGGER resource_outages_no_truncate;--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('resource_out', 'Petugas, ruang, atau alat dicatat tidak bisa dipakai', ARRAY['manager','fo_cashier'], ARRAY['resource_outage'], false);--> statement-breakpoint

-- ── What the readers ask ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Somebody who treats patients at this branch, or a room or device of it.
CREATE FUNCTION public.outage_subject(p_tenant uuid, p_branch uuid, p_kind text, p_resource uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_kind
    WHEN 'staff' THEN public.roster_staff_at(p_tenant, p_resource, p_branch)
                      AND EXISTS (SELECT 1 FROM public.staff_branches x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.staff_id = p_resource AND x.role IN ('doctor','nurse','therapist'))
    WHEN 'room' THEN EXISTS (SELECT 1 FROM public.rooms x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.id = p_resource)
    WHEN 'device' THEN EXISTS (SELECT 1 FROM public.branch_devices x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.id = p_resource) END
$$;--> statement-breakpoint
-- An outage lasts until it was ended, else until its own end, else on. One taken back before it began covers nothing.
CREATE FUNCTION public.outage_hits(p_tenant uuid, p_kind text, p_resource uuid, p_from timestamptz, p_until timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.resource_outages o
                  WHERE o.tenant_id = p_tenant AND o.kind = p_kind AND o.resource_id = p_resource AND coalesce(o.ended_at, 'infinity') > o.starts_at
                    AND o.starts_at < p_until AND p_from < coalesce(o.ended_at, o.ends_at, 'infinity'))
$$;--> statement-breakpoint
-- The logbook calls it out of service (device_is_down). A running outage with an end says until when, so later days can be booked before the repair is written down.
CREATE FUNCTION public.device_closed(p_tenant uuid, p_device uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.device_is_down(p_tenant, p_device)
     AND NOT EXISTS (SELECT 1 FROM public.resource_outages o WHERE o.tenant_id = p_tenant AND o.kind = 'device' AND o.resource_id = p_device AND o.ended_at IS NULL
                        AND o.starts_at <= clock_timestamp() AND o.ends_at > clock_timestamp())
$$;--> statement-breakpoint
CREATE FUNCTION public.place_is_out(p_tenant uuid, p_kind text, p_id uuid, p_from timestamptz, p_until timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.outage_hits(p_tenant, p_kind, p_id, p_from, p_until) OR p_kind = 'device' AND public.device_closed(p_tenant, p_id)
$$;--> statement-breakpoint
-- A leave of whole days, per branch as it is recorded.
CREATE FUNCTION public.staff_leave_on(p_tenant uuid, p_staff uuid, p_branch uuid, p_on date) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.staff_leave l WHERE l.tenant_id = p_tenant AND l.staff_id = p_staff AND l.branch_id = p_branch AND l.cancelled_at IS NULL
                    AND p_on BETWEEN l.from_date AND l.to_date)
$$;--> statement-breakpoint
-- Asked for a day by the treatment room (the supervising doctor is not there): on the present day also somebody who is out at this moment.
CREATE OR REPLACE FUNCTION public.staff_on_leave(p_tenant uuid, p_staff uuid, p_branch uuid, p_on date) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.staff_leave_on(p_tenant, p_staff, p_branch, p_on)
      OR p_on = (SELECT (clock_timestamp() AT TIME ZONE b.timezone)::date FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = p_branch)
         AND public.outage_hits(p_tenant, 'staff', p_staff, clock_timestamp(), clock_timestamp() + interval '1 second')
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.staff_available(p_staff uuid, p_branch uuid, p_from timestamp with time zone, p_until timestamp with time zone) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((
    SELECT p_staff IS NOT NULL AND p_from IS NOT NULL AND p_until IS NOT NULL AND p_until > p_from
       AND public.branch_is_open(p_branch, p_from, p_until)
       AND public.roster_staff_at(b.tenant_id, p_staff, b.id)
       -- an announced leave (staff_end_membership_on): no slot after the last working day
       AND EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                    WHERE s.tenant_id = b.tenant_id AND s.id = p_staff AND (m.effective_to IS NULL OR m.effective_to >= p_until))
       AND EXISTS (SELECT 1 FROM public.staff_shifts w
                    WHERE w.tenant_id = b.tenant_id AND w.branch_id = b.id AND w.staff_id = p_staff AND w.kind = 'work'
                      AND w.shift_date = (p_from AT TIME ZONE b.timezone)::date
                      AND public.roster_instant(w.shift_date, w.starts, b.timezone) <= p_from
                      AND p_until <= public.roster_instant(w.shift_date, w.ends, b.timezone))
       AND NOT EXISTS (SELECT 1 FROM public.staff_shifts br
                        WHERE br.tenant_id = b.tenant_id AND br.branch_id = b.id AND br.staff_id = p_staff AND br.kind = 'break'
                          AND br.shift_date = (p_from AT TIME ZONE b.timezone)::date
                          AND public.roster_instant(br.shift_date, br.starts, b.timezone) < p_until
                          AND p_from < public.roster_instant(br.shift_date, br.ends, b.timezone))
       AND NOT EXISTS (SELECT 1 FROM public.staff_leave l
                        WHERE l.tenant_id = b.tenant_id AND l.branch_id = b.id AND l.staff_id = p_staff AND l.cancelled_at IS NULL
                          AND (p_from AT TIME ZONE b.timezone)::date BETWEEN l.from_date AND l.to_date)
       AND NOT public.outage_hits(b.tenant_id, 'staff', p_staff, p_from, p_until)
      FROM public.branches b
     WHERE b.tenant_id = public.app_tenant_id() AND b.id = p_branch AND public.app_staff_id() IS NOT NULL), false)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.booking_pick(p_tenant uuid, p_branch uuid, p_version uuid, p_from timestamp with time zone, p_until timestamp with time zone, p_staff uuid) RETURNS TABLE(staff_id uuid, rooms uuid[], devices uuid[])
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v public.catalog_versions;
  v_kind text;
  v_rooms uuid[] := '{}';
  v_devices uuid[] := '{}';
  v_pick uuid;
  req record;
  v_tz text;
  v_day0 timestamptz;
  v_day1 timestamptz;
BEGIN
  SELECT * INTO v FROM public.catalog_versions WHERE tenant_id = p_tenant AND id = p_version AND state = 'active';
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT i.kind INTO v_kind FROM public.catalog_items i WHERE i.tenant_id = p_tenant AND i.id = v.item_id;
  IF v_kind IS DISTINCT FROM 'service'
     OR NOT EXISTS (SELECT 1 FROM public.branch_services bs WHERE bs.tenant_id = p_tenant AND bs.branch_id = p_branch AND bs.item_id = v.item_id)
     OR NOT public.branch_is_open(p_branch, p_from, p_until) THEN
    RETURN;
  END IF;
  -- One free active room of each required kind, one free active device of each required type.
  FOR req IN SELECT sr.kind, sr.code FROM public.service_resources sr WHERE sr.tenant_id = p_tenant AND sr.version_id = v.id AND sr.required ORDER BY sr.kind, sr.code LOOP
    IF req.kind = 'room' THEN
      SELECT x.id INTO v_pick FROM public.rooms x
       WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.kind = req.code AND x.is_active
         AND NOT public.booking_busy(p_tenant, 'room', x.id, p_from, p_until) AND NOT public.place_is_out(p_tenant, 'room', x.id, p_from, p_until)
       ORDER BY x.id LIMIT 1;
      IF v_pick IS NULL THEN RETURN; END IF;
      v_rooms := v_rooms || v_pick;
    ELSE
      SELECT x.id INTO v_pick FROM public.branch_devices x
       WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.device_type = req.code AND x.is_active
         AND NOT public.booking_busy(p_tenant, 'device', x.id, p_from, p_until) AND NOT public.place_is_out(p_tenant, 'device', x.id, p_from, p_until)
       ORDER BY x.id LIMIT 1;
      IF v_pick IS NULL THEN RETURN; END IF;
      v_devices := v_devices || v_pick;
    END IF;
  END LOOP;
  -- The performer: eligible at this branch (plan r1 P1-5), available, not reserved anywhere; the named
  -- one, else the one with the fewest live reservations that branch-local day (impl review r1 P2), then by id.
  SELECT timezone INTO v_tz FROM public.branches WHERE tenant_id = p_tenant AND id = p_branch;
  v_day0 := ((p_from AT TIME ZONE v_tz)::date)::timestamp AT TIME ZONE v_tz;
  v_day1 := ((p_from AT TIME ZONE v_tz)::date + 1)::timestamp AT TIME ZONE v_tz;
  SELECT s.id INTO v_pick
    FROM public.staff s
   WHERE s.tenant_id = p_tenant AND (p_staff IS NULL OR s.id = p_staff)
     AND public.booking_eligible(p_tenant, p_branch, v.id, v.category, s.id)
     AND public.staff_available(s.id, p_branch, p_from, p_until)
     AND NOT public.booking_busy(p_tenant, 'staff', s.id, p_from, p_until)
   ORDER BY (SELECT count(*) FROM public.resource_reservations r JOIN public.appointments ap
               ON ap.tenant_id = r.tenant_id AND ap.branch_id = r.branch_id AND ap.id = r.appointment_id
              WHERE r.tenant_id = p_tenant AND r.kind = 'staff' AND r.resource_id = s.id AND r.active
                AND public.appointment_live(ap)
                AND r.starts_at >= v_day0 AND r.starts_at < v_day1), s.id
   LIMIT 1;
  IF v_pick IS NULL THEN
    RETURN;
  END IF;
  staff_id := v_pick; rooms := v_rooms; devices := v_devices;
  RETURN NEXT;
END
$$;--> statement-breakpoint
-- The same for a visitor of the public site, who has no staff context.
CREATE OR REPLACE FUNCTION public._public_booking_pick(p_tenant uuid, p_branch uuid, p_version uuid, p_from timestamp with time zone, p_until timestamp with time zone, p_staff uuid) RETURNS TABLE(staff_id uuid, rooms uuid[], devices uuid[])
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v public.catalog_versions;
  v_b public.branches;
  v_kind text;
  v_rooms uuid[] := '{}';
  v_devices uuid[] := '{}';
  v_pick uuid;
  req record;
  v_day0 timestamptz;
  v_day1 timestamptz;
  v_local_date date;
  v_start_time time;
  v_last_time time;
BEGIN
  IF p_from IS NULL OR p_until IS NULL OR p_until <= p_from THEN
    RETURN;
  END IF;
  SELECT * INTO v FROM public.catalog_versions WHERE tenant_id = p_tenant AND id = p_version AND state = 'active';
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT * INTO v_b FROM public.branches WHERE tenant_id = p_tenant AND id = p_branch;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT i.kind INTO v_kind FROM public.catalog_items i WHERE i.tenant_id = p_tenant AND i.id = v.item_id;
  IF v_kind IS DISTINCT FROM 'service'
     OR NOT EXISTS (SELECT 1 FROM public.branch_services bs WHERE bs.tenant_id = p_tenant AND bs.branch_id = p_branch AND bs.item_id = v.item_id) THEN
    RETURN;
  END IF;

  -- Branch open check (mirrors branch_is_open for single local date without requiring app.staff_id)
  v_local_date := (p_from AT TIME ZONE v_b.timezone)::date;
  IF v_local_date <> ((p_until - interval '1 microsecond') AT TIME ZONE v_b.timezone)::date THEN
    RETURN;
  END IF;
  v_start_time := (p_from AT TIME ZONE v_b.timezone)::time;
  v_last_time := ((p_until - interval '1 microsecond') AT TIME ZONE v_b.timezone)::time;

  IF NOT EXISTS (
    SELECT 1 FROM public.branch_hours h
     WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch
       AND h.weekday = extract(dow FROM (p_from AT TIME ZONE v_b.timezone))
       AND h.opens <= v_start_time
       AND (v_last_time < h.closes OR (h.closes = time '23:59:59.999999' AND v_last_time = h.closes))
  ) OR EXISTS (
    SELECT 1 FROM public.branch_closures c
     WHERE c.tenant_id = p_tenant AND c.branch_id = p_branch AND c.closed_on = v_local_date
       AND (c.from_time IS NULL OR (c.from_time < v_last_time AND v_start_time < c.until_time))
  ) THEN
    RETURN;
  END IF;

  -- One free active room of each required kind, one free active device of each required type
  FOR req IN SELECT sr.kind, sr.code FROM public.service_resources sr WHERE sr.tenant_id = p_tenant AND sr.version_id = v.id AND sr.required ORDER BY sr.kind, sr.code LOOP
    IF req.kind = 'room' THEN
      SELECT x.id INTO v_pick FROM public.rooms x
       WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.kind = req.code AND x.is_active
         AND NOT public.booking_busy(p_tenant, 'room', x.id, p_from, p_until) AND NOT public.place_is_out(p_tenant, 'room', x.id, p_from, p_until)
       ORDER BY x.id LIMIT 1;
      IF v_pick IS NULL THEN RETURN; END IF;
      v_rooms := v_rooms || v_pick;
    ELSE
      SELECT x.id INTO v_pick FROM public.branch_devices x
       WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.device_type = req.code AND x.is_active
         AND NOT public.booking_busy(p_tenant, 'device', x.id, p_from, p_until) AND NOT public.place_is_out(p_tenant, 'device', x.id, p_from, p_until)
       ORDER BY x.id LIMIT 1;
      IF v_pick IS NULL THEN RETURN; END IF;
      v_devices := v_devices || v_pick;
    END IF;
  END LOOP;

  -- Performer: eligible, active membership at branch, rostered work shift with no break/leave, not busy
  v_day0 := v_local_date::timestamp AT TIME ZONE v_b.timezone;
  v_day1 := (v_local_date + 1)::timestamp AT TIME ZONE v_b.timezone;
  SELECT s.id INTO v_pick
    FROM public.staff s
   WHERE s.tenant_id = p_tenant AND (p_staff IS NULL OR s.id = p_staff)
     AND public.booking_eligible(p_tenant, p_branch, v.id, v.category, s.id)
     AND public.roster_staff_at(p_tenant, s.id, p_branch)
     AND EXISTS (SELECT 1 FROM public.memberships m WHERE m.tenant_id = s.tenant_id AND m.id = s.membership_id AND (m.effective_to IS NULL OR m.effective_to >= p_until))
     AND EXISTS (
       SELECT 1 FROM public.staff_shifts w
        WHERE w.tenant_id = p_tenant AND w.branch_id = p_branch AND w.staff_id = s.id AND w.kind = 'work'
          AND w.shift_date = v_local_date
          AND public.roster_instant(w.shift_date, w.starts, v_b.timezone) <= p_from
          AND p_until <= public.roster_instant(w.shift_date, w.ends, v_b.timezone)
     )
     AND NOT EXISTS (
       SELECT 1 FROM public.staff_shifts br
        WHERE br.tenant_id = p_tenant AND br.branch_id = p_branch AND br.staff_id = s.id AND br.kind = 'break'
          AND br.shift_date = v_local_date
          AND public.roster_instant(br.shift_date, br.starts, v_b.timezone) < p_until
          AND p_from < public.roster_instant(br.shift_date, br.ends, v_b.timezone)
     )
     AND NOT public.staff_leave_on(p_tenant, s.id, p_branch, v_local_date)
     AND NOT public.outage_hits(p_tenant, 'staff', s.id, p_from, p_until)
     AND NOT public.booking_busy(p_tenant, 'staff', s.id, p_from, p_until)
   ORDER BY (
     SELECT count(*) FROM public.resource_reservations r
       JOIN public.appointments ap ON ap.tenant_id = r.tenant_id AND ap.branch_id = r.branch_id AND ap.id = r.appointment_id
      WHERE r.tenant_id = p_tenant AND r.kind = 'staff' AND r.resource_id = s.id AND r.active
        AND public.appointment_live(ap)
        AND r.starts_at >= v_day0 AND r.starts_at < v_day1
   ), s.id
   LIMIT 1;
  IF v_pick IS NULL THEN
    RETURN;
  END IF;
  staff_id := v_pick; rooms := v_rooms; devices := v_devices;
  RETURN NEXT;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.booking_open_starts(p_tenant uuid, p_branch uuid, p_version uuid, p_from date, p_to date, p_staff uuid, p_without uuid[], p_after time without time zone, p_before time without time zone) RETURNS TABLE(starts_at timestamp with time zone, ends_at timestamp with time zone, staff uuid[], rooms jsonb, devices jsonb)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v public.catalog_versions;
  v_tz text;
  v_len interval;
  v_need bigint;
BEGIN
  SELECT * INTO v FROM public.catalog_versions x WHERE x.tenant_id = p_tenant AND x.id = p_version AND x.state = 'active';
  IF NOT FOUND OR v.treatment_min IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.catalog_items i WHERE i.tenant_id = p_tenant AND i.id = v.item_id AND i.kind = 'service')
     OR NOT EXISTS (SELECT 1 FROM public.branch_services bs WHERE bs.tenant_id = p_tenant AND bs.branch_id = p_branch AND bs.item_id = v.item_id) THEN
    RETURN;
  END IF;
  SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = p_branch;
  v_len := make_interval(mins => public.booking_minutes(v));
  SELECT count(*) INTO v_need FROM public.service_resources r WHERE r.tenant_id = p_tenant AND r.version_id = v.id AND r.required;
  RETURN QUERY
  WITH grid AS MATERIALIZED (
    SELECT q.day, q.at, q.at + v_len AS until
      FROM (SELECT d.day::date AS day, make_interval(mins => i.n * 15)::time AS t, (d.day::date + make_interval(mins => i.n * 15)) AT TIME ZONE v_tz AS at
              FROM generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d(day) CROSS JOIN generate_series(0, 95) i(n)) q
     WHERE q.at >= clock_timestamp() AND (p_after IS NULL OR q.t >= p_after) AND (p_before IS NULL OR q.t < p_before)
       AND EXISTS (SELECT 1 FROM public.branch_hours h WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch AND h.weekday = extract(dow FROM q.day) AND h.opens <= q.t AND q.t < h.closes)
  ), open AS MATERIALIZED (
    SELECT g.day, g.at, g.until FROM grid g WHERE public.branch_is_open(p_branch, g.at, g.until)
  ), busy AS MATERIALIZED (
    SELECT t.kind, t.resource_id, t.starts_at, t.ends_at FROM public.booking_taken(p_tenant, p_from::timestamp AT TIME ZONE v_tz, (p_to + 2)::timestamp AT TIME ZONE v_tz, p_without) t
  ), people AS MATERIALIZED (
    SELECT s.id FROM public.staff s WHERE s.tenant_id = p_tenant AND (p_staff IS NULL OR s.id = p_staff) AND public.booking_eligible(p_tenant, p_branch, v.id, v.category, s.id)
  ), shifts AS MATERIALIZED (
    SELECT w.staff_id, w.shift_date AS day, public.roster_instant(w.shift_date, w.starts, v_tz) AS a, public.roster_instant(w.shift_date, w.ends, v_tz) AS z
      FROM public.staff_shifts w JOIN people p ON p.id = w.staff_id
     WHERE w.tenant_id = p_tenant AND w.branch_id = p_branch AND w.kind = 'work' AND w.shift_date BETWEEN p_from AND p_to
  ), outs AS MATERIALIZED ( -- 0495: who or what cannot be used, and when
    SELECT o.kind, o.resource_id, o.starts_at AS a, coalesce(o.ended_at, o.ends_at, 'infinity') AS z FROM public.resource_outages o
     WHERE o.tenant_id = p_tenant AND coalesce(o.ended_at, 'infinity') > o.starts_at AND coalesce(o.ended_at, o.ends_at, 'infinity') > p_from::timestamp AT TIME ZONE v_tz
    UNION ALL
    SELECT 'device', x.id, '-infinity', 'infinity' FROM public.branch_devices x
     WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.is_active AND x.device_type IN (SELECT r.code FROM public.service_resources r WHERE r.tenant_id = p_tenant AND r.version_id = v.id AND r.required AND r.kind = 'device')
       AND public.device_closed(p_tenant, x.id)
  ), maybe AS MATERIALIZED ( -- the cheap conditions first; staff_available then decides
    SELECT o.day, o.at, o.until, p.id FROM open o CROSS JOIN people p
     WHERE EXISTS (SELECT 1 FROM shifts w WHERE w.staff_id = p.id AND w.day = o.day AND w.a <= o.at AND o.until <= w.z)
       AND NOT EXISTS (SELECT 1 FROM busy b WHERE b.kind = 'staff' AND b.resource_id = p.id AND b.starts_at < o.until AND o.at < b.ends_at)
       AND NOT EXISTS (SELECT 1 FROM outs u WHERE u.kind = 'staff' AND u.resource_id = p.id AND u.a < o.until AND o.at < u.z)
  ), load AS MATERIALIZED (
    SELECT b.resource_id AS id, (b.starts_at AT TIME ZONE v_tz)::date AS day, count(*) AS n FROM busy b WHERE b.kind = 'staff' GROUP BY 1, 2
  ), folk AS MATERIALIZED (
    SELECT m.at, array_agg(m.id ORDER BY coalesce(l.n, 0), m.id) AS ids
      FROM maybe m LEFT JOIN load l ON l.id = m.id AND l.day = m.day
     WHERE public.staff_available(m.id, p_branch, m.at, m.until)
     GROUP BY m.at
  ), things AS MATERIALIZED (
    SELECT r.kind, r.code, x.id FROM public.service_resources r JOIN public.rooms x ON x.tenant_id = r.tenant_id AND x.branch_id = p_branch AND x.kind = r.code AND x.is_active
     WHERE r.tenant_id = p_tenant AND r.version_id = v.id AND r.required AND r.kind = 'room'
    UNION ALL
    SELECT r.kind, r.code, x.id FROM public.service_resources r JOIN public.branch_devices x ON x.tenant_id = r.tenant_id AND x.branch_id = p_branch AND x.device_type = r.code AND x.is_active
     WHERE r.tenant_id = p_tenant AND r.version_id = v.id AND r.required AND r.kind = 'device'
  ), per_kind AS (
    SELECT o.at, t.kind, t.code, jsonb_agg(t.id ORDER BY t.id) AS ids
      FROM open o JOIN things t ON NOT EXISTS (SELECT 1 FROM busy b WHERE b.kind = t.kind AND b.resource_id = t.id AND b.starts_at < o.until AND o.at < b.ends_at)
       AND NOT EXISTS (SELECT 1 FROM outs u WHERE u.kind = t.kind AND u.resource_id = t.id AND u.a < o.until AND o.at < u.z)
     GROUP BY o.at, t.kind, t.code
  ), places AS (
    SELECT k.at, count(*) AS n, jsonb_object_agg(k.code, k.ids) FILTER (WHERE k.kind = 'room') AS rooms, jsonb_object_agg(k.code, k.ids) FILTER (WHERE k.kind = 'device') AS devices
      FROM per_kind k GROUP BY k.at
  )
  SELECT o.at, o.until, f.ids, coalesce(g.rooms, '{}'::jsonb), coalesce(g.devices, '{}'::jsonb)
    FROM open o JOIN folk f ON f.at = o.at LEFT JOIN places g ON g.at = o.at
   WHERE coalesce(g.n, 0) = v_need
   ORDER BY o.at;
END
$$;--> statement-breakpoint
-- Papan: `out`, the time a column cannot be used; it is no free time.
CREATE OR REPLACE FUNCTION public.schedule_board(p_branch uuid, p_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  v_a timestamptz;
  v_z timestamptz;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc','doctor','nurse','therapist']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the calendar' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF p_date IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END IF;
  v_a := p_date::timestamp AT TIME ZONE b.timezone;
  v_z := (p_date + 1)::timestamp AT TIME ZONE b.timezone;
  RETURN (
    WITH hours AS MATERIALIZED (
      SELECT public.roster_instant(p_date, h.opens, b.timezone) AS a, public.roster_instant(p_date, h.closes, b.timezone) AS z
        FROM public.branch_hours h WHERE h.tenant_id = a.tenant_id AND h.branch_id = p_branch AND h.weekday = extract(dow FROM p_date)
    ), shut AS MATERIALIZED (
      SELECT coalesce(range_agg(tstzrange(CASE WHEN c.from_time IS NULL THEN v_a ELSE public.roster_instant(p_date, c.from_time, b.timezone) END,
                                          CASE WHEN c.until_time IS NULL THEN v_z ELSE public.roster_instant(p_date, c.until_time, b.timezone) END, '[)')), '{}'::tstzmultirange) AS r
        FROM public.branch_closures c WHERE c.tenant_id = a.tenant_id AND c.branch_id = p_branch AND c.closed_on = p_date
    ), taken AS MATERIALIZED (
      SELECT t.* FROM public.booking_taken(a.tenant_id, v_a, v_z, NULL) t
    ), busy AS MATERIALIZED (
      SELECT t.kind, t.resource_id, range_agg(tstzrange(t.starts_at, t.ends_at, '[)')) AS r FROM taken t GROUP BY t.kind, t.resource_id
    ), outs AS MATERIALIZED (
      SELECT x.kind, x.resource_id, range_agg(tstzrange(greatest(x.a, v_a), least(x.z, v_z), '[)')) AS r
        FROM (SELECT o.kind, o.resource_id, o.starts_at AS a, coalesce(o.ended_at, o.ends_at, 'infinity') AS z FROM public.resource_outages o WHERE o.tenant_id = a.tenant_id AND coalesce(o.ended_at, 'infinity') > o.starts_at
              UNION ALL
              SELECT 'device', d.id, '-infinity', 'infinity' FROM public.branch_devices d WHERE d.tenant_id = a.tenant_id AND d.branch_id = p_branch AND d.is_active AND public.device_closed(d.tenant_id, d.id)) x
       WHERE x.a < v_z AND x.z > v_a GROUP BY x.kind, x.resource_id
    ), people AS MATERIALIZED (
      SELECT s.id, s.display_name AS name, m.effective_to,
             (SELECT array_agg(DISTINCT sb.role) FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = p_branch AND sb.role IN ('doctor','nurse','therapist')) AS roles,
             public.staff_leave_on(a.tenant_id, s.id, p_branch, p_date) AS away
        FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
       WHERE s.tenant_id = a.tenant_id AND public.roster_staff_at(a.tenant_id, s.id, p_branch)
         AND EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = p_branch AND sb.role IN ('doctor','nurse','therapist'))
    ), shifts AS MATERIALIZED (
      SELECT w.staff_id, w.kind, public.roster_instant(w.shift_date, w.starts, b.timezone) AS a, public.roster_instant(w.shift_date, w.ends, b.timezone) AS z
        FROM public.staff_shifts w WHERE w.tenant_id = a.tenant_id AND w.branch_id = p_branch AND w.shift_date = p_date
    ), staff_free AS (
      SELECT p.id, lower(x.r) AS a, upper(x.r) AS z
        FROM people p
        JOIN shifts w ON w.staff_id = p.id AND w.kind = 'work'
        JOIN hours h ON greatest(h.a, w.a) < least(h.z, w.z, coalesce(p.effective_to, 'infinity'))
        CROSS JOIN shut
        CROSS JOIN LATERAL unnest(tstzmultirange(tstzrange(greatest(h.a, w.a), least(h.z, w.z, coalesce(p.effective_to, 'infinity')), '[)')) - shut.r
          - coalesce((SELECT range_agg(tstzrange(k.a, k.z, '[)')) FROM shifts k WHERE k.staff_id = p.id AND k.kind = 'break'), '{}'::tstzmultirange)
          - coalesce((SELECT y.r FROM busy y WHERE y.kind = 'staff' AND y.resource_id = p.id), '{}'::tstzmultirange)
          - coalesce((SELECT y.r FROM outs y WHERE y.kind = 'staff' AND y.resource_id = p.id), '{}'::tstzmultirange)) x(r)
       WHERE NOT p.away
    ), places AS MATERIALIZED (
      SELECT 'room' AS kind, x.id, x.name, x.kind AS sort, x.is_active AS active FROM public.rooms x WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch
      UNION ALL
      SELECT 'device', x.id, x.label, x.device_type, x.is_active FROM public.branch_devices x WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch
    ), place_free AS (
      SELECT q.kind, q.id, lower(x.r) AS a, upper(x.r) AS z
        FROM places q CROSS JOIN hours h CROSS JOIN shut
        CROSS JOIN LATERAL unnest(tstzmultirange(tstzrange(h.a, h.z, '[)')) - shut.r
          - coalesce((SELECT y.r FROM busy y WHERE y.kind = q.kind AND y.resource_id = q.id), '{}'::tstzmultirange)
          - coalesce((SELECT y.r FROM outs y WHERE y.kind = q.kind AND y.resource_id = q.id), '{}'::tstzmultirange)) x(r)
       WHERE q.active
    ), place_rows AS (
      SELECT q.kind, q.name, jsonb_build_object('id', q.id, 'name', q.name, 'sort', q.sort, 'active', q.active,
               'out', coalesce((SELECT jsonb_agg(jsonb_build_object('from', lower(p.r), 'until', upper(p.r)) ORDER BY lower(p.r)) FROM outs y CROSS JOIN LATERAL unnest(y.r) p(r) WHERE y.kind = q.kind AND y.resource_id = q.id), '[]'::jsonb),
               'free', coalesce((SELECT jsonb_agg(jsonb_build_object('from', f.a, 'until', f.z) ORDER BY f.a) FROM place_free f WHERE f.kind = q.kind AND f.id = q.id), '[]'::jsonb)) AS j
        FROM places q
    )
    SELECT jsonb_build_object(
      'open', coalesce((SELECT jsonb_agg(jsonb_build_object('from', lower(x.r), 'until', upper(x.r)) ORDER BY lower(x.r))
                          FROM hours h CROSS JOIN shut CROSS JOIN LATERAL unnest(tstzmultirange(tstzrange(h.a, h.z, '[)')) - shut.r) x(r)), '[]'::jsonb),
      'staff', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'roles', to_jsonb(p.roles), 'away', p.away,
                 'shifts', coalesce((SELECT jsonb_agg(jsonb_build_object('from', w.a, 'until', w.z) ORDER BY w.a) FROM shifts w WHERE w.staff_id = p.id AND w.kind = 'work'), '[]'::jsonb),
                 'breaks', coalesce((SELECT jsonb_agg(jsonb_build_object('from', w.a, 'until', w.z) ORDER BY w.a) FROM shifts w WHERE w.staff_id = p.id AND w.kind = 'break'), '[]'::jsonb),
                 'out', coalesce((SELECT jsonb_agg(jsonb_build_object('from', lower(o.r), 'until', upper(o.r)) ORDER BY lower(o.r)) FROM outs y CROSS JOIN LATERAL unnest(y.r) o(r) WHERE y.kind = 'staff' AND y.resource_id = p.id), '[]'::jsonb),
                 'elsewhere', coalesce((SELECT jsonb_agg(jsonb_build_object('from', t.starts_at, 'until', t.ends_at) ORDER BY t.starts_at) FROM taken t
                                         WHERE t.kind = 'staff' AND t.resource_id = p.id AND t.branch_id <> p_branch), '[]'::jsonb),
                 'free', coalesce((SELECT jsonb_agg(jsonb_build_object('from', f.a, 'until', f.z) ORDER BY f.a) FROM staff_free f WHERE f.id = p.id), '[]'::jsonb))
                 ORDER BY p.name, p.id) FROM people p), '[]'::jsonb),
      'rooms', coalesce((SELECT jsonb_agg(r.j ORDER BY r.name) FROM place_rows r WHERE r.kind = 'room'), '[]'::jsonb),
      'devices', coalesce((SELECT jsonb_agg(r.j ORDER BY r.name) FROM place_rows r WHERE r.kind = 'device'), '[]'::jsonb)));
END
$$;--> statement-breakpoint

-- ── What an outage means for an appointment ─────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.appointment_performer_away(ap public.appointments) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.outage_hits(ap.tenant_id, 'staff', ap.performer_staff_id, public.appointment_expected(ap), public.appointment_expected(ap) + (ap.ends_at - ap.starts_at))
      OR public.staff_leave_on(ap.tenant_id, ap.performer_staff_id, ap.branch_id, (ap.starts_at AT TIME ZONE (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id))::date)
$$;--> statement-breakpoint
-- "Petugas perlu diganti": gone from the clinic, the role or the branch (0241), or away at that time.
CREATE FUNCTION public.appointment_needs_staff(ap public.appointments) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT NOT public.appointment_staffed(ap, NULL, NULL) OR public.appointment_performer_away(ap)
$$;--> statement-breakpoint
-- She has come and her treatment has not begun, so another person or place may still be given to it.
CREATE FUNCTION public.appointment_waiting_here(ap public.appointments) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ap.state = 'arrived' AND (
    EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = ap.tenant_id AND v.appointment_id = ap.id AND v.closed_at IS NULL AND v.treatment NOT IN ('in_progress','done'))
    OR EXISTS (SELECT 1 FROM public.visit_joined_appointments j JOIN public.visits v ON v.tenant_id = j.tenant_id AND v.id = j.visit_id WHERE j.tenant_id = ap.tenant_id AND j.appointment_id = ap.id AND v.closed_at IS NULL AND v.treatment <> 'done'))
$$;--> statement-breakpoint
-- Whom the patient booked, when the clinic put somebody else there. The appointment may go back to that person.
CREATE FUNCTION public.appointment_first_staff(ap public.appointments) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (e.payload->>'from_staff_id')::uuid FROM public.domain_events e
   WHERE e.tenant_id = ap.tenant_id AND e.aggregate_id = ap.id AND e.type = 'AppointmentStaffReplaced' ORDER BY e.occurred_at, e.id LIMIT 1
$$;--> statement-breakpoint
-- Its room or device cannot be used at that time. Per kind of room and type of device the reservation that counts: the active one, else (just released) the newest.
CREATE FUNCTION public.appointment_place_out(ap public.appointments) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM (SELECT DISTINCT ON (r.kind, coalesce(o.kind, d.device_type)) r.kind, r.resource_id, coalesce(o.is_active, d.is_active) AS is_active
                     FROM public.resource_reservations r
                     LEFT JOIN public.rooms o ON r.kind = 'room' AND o.tenant_id = r.tenant_id AND o.id = r.resource_id
                     LEFT JOIN public.branch_devices d ON r.kind = 'device' AND d.tenant_id = r.tenant_id AND d.id = r.resource_id
                    WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind <> 'staff'
                    ORDER BY r.kind, coalesce(o.kind, d.device_type), r.active DESC, r.id DESC) h
     WHERE NOT h.is_active OR public.place_is_out(ap.tenant_id, h.kind, h.resource_id, public.appointment_expected(ap), public.appointment_expected(ap) + (ap.ends_at - ap.starts_at)))
$$;--> statement-breakpoint
-- 'away' also while the person is out at that time; new 'place'; 'replaced' no longer once the patient has the person back whom she booked.
CREATE OR REPLACE FUNCTION public.appointment_clinic_cause(ap appointments, p_no_show boolean, p_paid_at timestamp with time zone) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN NOT public.appointment_staffed(ap, NULL, NULL)
         AND NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                                    JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id JOIN public.staff_branches sb ON sb.tenant_id = r.tenant_id AND sb.staff_role_id = r.id AND sb.branch_id = ap.branch_id
                          WHERE s.tenant_id = ap.tenant_id AND s.id = ap.performer_staff_id AND m.effective_from <= clock_timestamp() AND m.effective_to <= clock_timestamp()
                            -- the roles appointment_staffed asks for
                            AND r.role = ANY (coalesce((SELECT array_agg(DISTINCT x.role) FROM public.service_staff_eligibility e
                                  CROSS JOIN LATERAL unnest(CASE WHEN e.role IS NOT NULL THEN ARRAY[e.role] WHEN e.staff_id = ap.performer_staff_id THEN ARRAY['doctor','nurse','therapist'] ELSE '{}' END) x(role)
                                 WHERE e.tenant_id = ap.tenant_id AND e.version_id = ap.catalog_version_id AND e.mode IN ('performs','supervised')), ARRAY['doctor','nurse','therapist']))
                            AND m.effective_to >= public.appointment_expected(ap) + (ap.ends_at - ap.starts_at)) THEN 'left'
    WHEN EXISTS (SELECT 1 FROM public.staff_leave l JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
                  WHERE l.tenant_id = ap.tenant_id AND l.staff_id = ap.performer_staff_id AND l.cancelled_at IS NULL AND (l.branch_id = ap.branch_id OR l.kind = 'sick')
                    AND (ap.starts_at AT TIME ZONE b.timezone)::date BETWEEN l.from_date AND l.to_date) THEN 'away'
    WHEN public.appointment_performer_away(ap) THEN 'away'
    WHEN public.appointment_place_out(ap) THEN 'place'
    WHEN NOT p_no_show AND (SELECT e.payload->>'from_staff_id' FROM public.domain_events e WHERE e.tenant_id = ap.tenant_id AND e.aggregate_id = ap.id AND e.type = 'AppointmentStaffReplaced'
                               AND e.occurred_at > coalesce(p_paid_at, '-infinity') ORDER BY e.occurred_at, e.id LIMIT 1) <> ap.performer_staff_id::text THEN 'replaced' END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.appointment_cause_text(p_cause text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_cause WHEN 'left' THEN 'Petugas tidak lagi bertugas pada jadwal ini' WHEN 'away' THEN 'Petugas berhalangan pada jadwal ini' WHEN 'place' THEN 'Ruang atau alat tidak bisa dipakai pada jadwal ini' WHEN 'replaced' THEN 'Petugas diganti oleh klinik' END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.appointments_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r public.appointments := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || r.tenant_id::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'appointments are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- T-045: an appointment is created held or booked; the later states come from the writers.
    IF NEW.state NOT IN ('held','booked') THEN
      RAISE EXCEPTION 'an appointment is created held or booked' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- appointment_replace_staff: another performer for a scheduled appointment whose performer no longer works at the branch at that time or is away then (0495),
  -- or back to the person the patient booked; nothing else changes. The performer's own reservation was released first; the room and the devices stay reserved (0275).
  IF NEW.performer_staff_id IS DISTINCT FROM OLD.performer_staff_id AND (OLD.state IN ('booked','confirmed','arrived') OR OLD.state = 'held' AND OLD.hold_until > clock_timestamp())
     AND to_jsonb(NEW) - 'performer_staff_id' = to_jsonb(OLD) - 'performer_staff_id'
     AND (public.appointment_needs_staff(OLD) OR NEW.performer_staff_id = public.appointment_first_staff(OLD))
     AND NOT EXISTS (SELECT 1 FROM public.resource_reservations rr
                      WHERE rr.tenant_id = NEW.tenant_id AND rr.branch_id = NEW.branch_id AND rr.appointment_id = NEW.id AND rr.kind = 'staff' AND rr.active) THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.patient_id, NEW.catalog_version_id, NEW.performer_staff_id, NEW.starts_at, NEW.ends_at,
      NEW.channel, NEW.source, NEW.campaign, NEW.note, NEW.created_by, NEW.created_as, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.patient_id, OLD.catalog_version_id, OLD.performer_staff_id, OLD.starts_at, OLD.ends_at,
      OLD.channel, OLD.source, OLD.campaign, OLD.note, OLD.created_by, OLD.created_as, OLD.created_at) THEN
    RAISE EXCEPTION 'an appointment keeps its patient, service, performer, time and source' USING ERRCODE = '42501';
  END IF;
  -- T-045 (PR-83, DEC-055): held → booked; booked → confirmed; booked|confirmed → cancelled, no-show,
  -- rescheduled or arrived (T-047). A releasing state needs its reservations released first.
  IF NOT (OLD.state = 'held' AND NEW.state = 'booked' AND NEW.hold_until IS NULL
          OR OLD.state = 'held' AND NEW.state = 'held' AND OLD.hold_until > clock_timestamp() AND to_jsonb(NEW) - 'hold_until' = to_jsonb(OLD) - 'hold_until'
          OR OLD.state = 'booked' AND NEW.state = 'confirmed'
          OR OLD.state IN ('booked','confirmed') AND NEW.state IN ('cancelled','no_show','rescheduled','arrived')
          OR OLD.state = 'rescheduled' AND OLD.state_reason IS NULL AND to_jsonb(NEW) - 'state_reason' = to_jsonb(OLD) - 'state_reason'
          -- P07 (rulebook 8): a no-show marked by mistake is corrected with its DP, and comes back when the owner takes the correction back
          OR (OLD.state, NEW.state) IN (('no_show','cancelled'),('cancelled','no_show')) AND EXISTS (
               SELECT 1 FROM public.deposit_corrections c JOIN public.booking_deposits d ON d.tenant_id = c.tenant_id AND d.id = c.deposit_id
                WHERE c.tenant_id = NEW.tenant_id AND d.appointment_id = NEW.id AND c.no_show AND (c.reversed_at IS NULL) = (NEW.state = 'cancelled'))) THEN
    RAISE EXCEPTION 'the only change to an appointment here is confirming a hold' USING ERRCODE = '42501';
  END IF;
  IF NEW.state IN ('cancelled','no_show','rescheduled') AND EXISTS (
       SELECT 1 FROM public.resource_reservations rr
        WHERE rr.tenant_id = NEW.tenant_id AND rr.branch_id = NEW.branch_id AND rr.appointment_id = NEW.id AND rr.active) THEN
    RAISE EXCEPTION 'release the reservations before leaving the schedule' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.appointment_replace_staff(p_appointment uuid, p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment); -- role, branch and tenant; holds the tenant lock
  v_start timestamptz := public.appointment_expected(ap);
  v_end timestamptz := v_start + (ap.ends_at - ap.starts_at);
  v_held boolean;
BEGIN
  IF NOT (ap.state IN ('booked','confirmed') OR ap.state = 'held' AND ap.hold_until > clock_timestamp() OR public.appointment_waiting_here(ap)) OR v_end <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  -- 0495: also while the performer is away at that time, and back to the person the patient booked
  IF NOT public.appointment_needs_staff(ap) AND NOT coalesce(p_staff = public.appointment_first_staff(ap), false) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: still_works_here' USING ERRCODE = '55000';
  END IF;
  IF p_staff IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: staff' USING ERRCODE = '22023';
  END IF;
  -- The conditions of appointment_staff_options: able to perform the service there, on the roster and free.
  IF p_staff = ap.performer_staff_id OR NOT EXISTS (
       SELECT 1 FROM public.staff s JOIN public.catalog_versions v ON v.tenant_id = s.tenant_id AND v.id = ap.catalog_version_id
        WHERE s.tenant_id = ap.tenant_id AND s.id = p_staff
          AND public.booking_eligible(ap.tenant_id, ap.branch_id, v.id, v.category, s.id)
          AND public.staff_available(s.id, ap.branch_id, v_start, v_end)
          AND NOT public.booking_busy(ap.tenant_id, 'staff', s.id, v_start, v_end)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END IF;
  UPDATE public.resource_reservations SET active = false
   WHERE tenant_id = ap.tenant_id AND branch_id = ap.branch_id AND appointment_id = ap.id AND kind = 'staff' AND active;
  v_held := FOUND;
  UPDATE public.appointments SET performer_staff_id = p_staff WHERE tenant_id = ap.tenant_id AND id = ap.id;
  BEGIN
    INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
    SELECT ap.tenant_id, ap.branch_id, ap.id, 'staff', p_staff, v_start, v_end WHERE v_held;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END;
  PERFORM public.appointment_changed(ap, 'AppointmentStaffReplaced', 'appointment_staff_replaced', jsonb_build_object('from_staff_id', ap.performer_staff_id, 'to_staff_id', p_staff));
  RETURN jsonb_build_object('appointment_id', ap.id, 'staff_id', p_staff);
END
$$;--> statement-breakpoint
-- Also who is away: the leave and outage rows are looked at once, so a long calendar stays quick.
CREATE OR REPLACE FUNCTION public.appointments_unstaffed(p_branch uuid, p_from date, p_to date) RETURNS uuid[]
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
    RAISE EXCEPTION 'ERR_INVALID_INPUT: range' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((
    SELECT array_agg(ap.id ORDER BY ap.starts_at, ap.id) FROM public.appointments ap
     WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch AND ap.starts_at >= p_from::timestamp AT TIME ZONE b.timezone AND ap.starts_at < (p_to + 1)::timestamp AT TIME ZONE b.timezone
       AND (ap.state <> 'arrived' OR public.appointment_waiting_here(ap)) AND public.appointment_live(ap) AND public.appointment_expected(ap) + (ap.ends_at - ap.starts_at) > clock_timestamp()
       AND (NOT public.appointment_staffed(ap, NULL, NULL)
            OR ap.performer_staff_id IN (SELECT l.staff_id FROM public.staff_leave l WHERE l.tenant_id = a.tenant_id AND l.cancelled_at IS NULL AND l.to_date >= p_from AND l.from_date <= p_to
                                         UNION ALL SELECT o.resource_id FROM public.resource_outages o WHERE o.tenant_id = a.tenant_id AND o.kind = 'staff' AND coalesce(o.ended_at, o.ends_at) > clock_timestamp())
               AND public.appointment_performer_away(ap))), '{}');
END
$$;--> statement-breakpoint
-- Who or what has upcoming appointments that cannot be served as booked, and why: one pass over the live reservations. 'out': an outage (0495).
CREATE FUNCTION public.resources_down(p_tenant uuid, p_branch uuid, p_until timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH live AS MATERIALIZED (
    SELECT ap AS x, r.kind, r.resource_id, public.appointment_expected(ap) AS a, public.appointment_expected(ap) + (ap.ends_at - ap.starts_at) AS z, (ap.starts_at AT TIME ZONE b.timezone)::date AS day
      FROM public.branches b
      JOIN public.appointments ap ON ap.tenant_id = b.tenant_id AND ap.branch_id = b.id AND ap.starts_at > clock_timestamp() - interval '1 day' AND ap.starts_at < p_until AND ap.ends_at > clock_timestamp()
      JOIN public.resource_reservations r ON r.tenant_id = ap.tenant_id AND r.branch_id = ap.branch_id AND r.appointment_id = ap.id AND r.active
     WHERE b.tenant_id = p_tenant AND b.id = p_branch AND public.appointment_live(ap) AND (ap.state <> 'arrived' OR public.appointment_waiting_here(ap))
  ), outs AS MATERIALIZED (
    SELECT o.kind, o.resource_id, o.starts_at AS a, coalesce(o.ends_at, 'infinity') AS z FROM public.resource_outages o
     WHERE o.tenant_id = p_tenant AND o.ended_at IS NULL AND coalesce(o.ends_at, 'infinity') > clock_timestamp()
  ), away AS MATERIALIZED (
    SELECT l.staff_id, l.from_date, l.to_date FROM public.staff_leave l
     WHERE l.tenant_id = p_tenant AND l.branch_id = p_branch AND l.cancelled_at IS NULL AND l.to_date >= (clock_timestamp() - interval '1 day')::date
  ), gone AS MATERIALIZED ( -- a performer who still works here at the last appointment of a service does so at the earlier ones
    SELECT q.performer, q.version FROM (SELECT DISTINCT ON ((l.x).performer_staff_id, (l.x).catalog_version_id) (l.x).performer_staff_id AS performer, (l.x).catalog_version_id AS version, l.x
                                          FROM live l WHERE l.kind = 'staff' ORDER BY (l.x).performer_staff_id, (l.x).catalog_version_id, l.a DESC) q
     WHERE NOT public.appointment_staffed(q.x, NULL, NULL)
  ), places AS MATERIALIZED (
    SELECT 'room' AS kind, o.id, o.name, o.is_active, false AS closed FROM public.rooms o WHERE o.tenant_id = p_tenant AND o.branch_id = p_branch
    UNION ALL
    SELECT 'device', d.id, d.label, d.is_active, public.device_closed(d.tenant_id, d.id) FROM public.branch_devices d WHERE d.tenant_id = p_tenant AND d.branch_id = p_branch
  ), why AS (
    SELECT l.kind, l.resource_id, l.a,
           CASE WHEN l.kind = 'staff' AND EXISTS (SELECT 1 FROM gone g WHERE g.performer = l.resource_id AND g.version = (l.x).catalog_version_id) AND NOT public.appointment_staffed(l.x, NULL, NULL) THEN 'left'
                WHEN l.kind = 'staff' AND EXISTS (SELECT 1 FROM away w WHERE w.staff_id = l.resource_id AND l.day BETWEEN w.from_date AND w.to_date) THEN 'away'
                WHEN NOT p.is_active THEN 'inactive'
                WHEN EXISTS (SELECT 1 FROM outs o WHERE o.kind = l.kind AND o.resource_id = l.resource_id AND o.a < l.z AND l.a < o.z) THEN 'out'
                WHEN p.closed THEN 'out_of_service' END AS cause
      FROM live l LEFT JOIN places p ON p.kind = l.kind AND p.id = l.resource_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('kind', q.kind, 'id', q.resource_id, 'name', coalesce(s.display_name, p.name), 'cause', q.cause, 'count', q.n, 'first_at', q.first_at, 'last_at', q.last_at)
                            ORDER BY q.first_at, coalesce(s.display_name, p.name)), '[]'::jsonb)
    FROM (SELECT y.kind, y.resource_id, y.cause, count(*)::int AS n, min(y.a) AS first_at, max(y.a) AS last_at FROM why y WHERE y.cause IS NOT NULL GROUP BY y.kind, y.resource_id, y.cause) q
    LEFT JOIN places p ON p.kind = q.kind AND p.id = q.resource_id
    LEFT JOIN public.staff s ON q.kind = 'staff' AND s.tenant_id = p_tenant AND s.id = q.resource_id
$$;--> statement-breakpoint
-- `p_days`: today and so many days on (Hari Ini asks for two); NULL: everything to come.
CREATE FUNCTION public.booking_resources_down(p_branch uuid, p_days integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not book' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  RETURN public.resources_down(a.tenant_id, p_branch, coalesce(((clock_timestamp() AT TIME ZONE b.timezone)::date + p_days)::timestamp AT TIME ZONE b.timezone, 'infinity'));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.booking_resources_down(p_branch uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.booking_resources_down(p_branch, NULL)
$$;--> statement-breakpoint

-- ── The call about a change ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.appointment_call_attempts ADD COLUMN outcome text DEFAULT 'unanswered' NOT NULL;--> statement-breakpoint
ALTER TABLE public.appointment_call_attempts ADD CONSTRAINT appointment_call_attempts_outcome_check CHECK (outcome IN ('unanswered','agreed'));--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.appointment_call_note(p_appointment uuid, p_seen integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  v_n integer;
BEGIN
  IF p_seen IS NULL OR p_seen < 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: seen' USING ERRCODE = '22023';
  ELSIF ap.state <> 'booked' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_booked' USING ERRCODE = '55000';
  ELSIF ap.starts_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: call_too_late' USING ERRCODE = '55000';
  END IF;
  SELECT count(*)::integer INTO v_n FROM public.appointment_call_attempts x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id AND x.outcome = 'unanswered';
  IF v_n <> p_seen THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: call_noted' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.appointment_call_attempts (tenant_id, branch_id, appointment_id, made_by, made_as)
  VALUES (ap.tenant_id, ap.branch_id, ap.id, public.app_staff_id(), public.app_acting_role());
  PERFORM public.audit_append('settings_change', 'appointment', ap.id, 'success', 'appointment_call_unanswered');
  RETURN v_n + 1;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.appointment_call_list(p_branch uuid, p_on date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the calls' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF p_on IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((
    SELECT jsonb_object_agg(l.appointment_id, jsonb_build_object('n', l.n, 'last_at', l.made_at, 'last_by', s.display_name))
      FROM (SELECT DISTINCT ON (x.appointment_id) x.tenant_id, x.appointment_id, x.made_at, x.made_by, count(*) OVER (PARTITION BY x.appointment_id) AS n
              FROM public.appointments ap JOIN public.appointment_call_attempts x ON x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id AND x.outcome = 'unanswered'
             WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch
               AND ap.starts_at >= p_on::timestamp AT TIME ZONE b.timezone AND ap.starts_at < (p_on + 1)::timestamp AT TIME ZONE b.timezone
             ORDER BY x.appointment_id, x.made_at DESC, x.id DESC) l
      JOIN public.staff s ON s.tenant_id = l.tenant_id AND s.id = l.made_by), '{}'::jsonb);
END
$$;--> statement-breakpoint
-- Janji Terdampak: nobody answered, or the patient agrees to the colleague who takes over. Who agrees has been spoken to, so a booked appointment is confirmed with it.
CREATE FUNCTION public.appointment_change_note(p_appointment uuid, p_outcome text, p_seen integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  v_n integer;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('unanswered','agreed') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: outcome' USING ERRCODE = '22023';
  ELSIF p_seen IS NULL OR p_seen < 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: seen' USING ERRCODE = '22023';
  ELSIF NOT (ap.state IN ('booked','confirmed') OR ap.state = 'held' AND ap.hold_until > clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  ELSIF public.appointment_expected(ap) <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: call_too_late' USING ERRCODE = '55000';
  ELSIF p_outcome = 'agreed' AND (public.appointment_first_staff(ap) IS NULL OR public.appointment_needs_staff(ap)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_replaced' USING ERRCODE = '55000';
  END IF;
  SELECT count(*)::integer INTO v_n FROM public.appointment_call_attempts x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id AND x.outcome = 'unanswered';
  IF p_outcome = 'unanswered' AND v_n <> p_seen THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: call_noted' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.appointment_call_attempts (tenant_id, branch_id, appointment_id, made_by, made_as, outcome)
  VALUES (ap.tenant_id, ap.branch_id, ap.id, public.app_staff_id(), public.app_acting_role(), p_outcome);
  PERFORM public.audit_append('settings_change', 'appointment', ap.id, 'success', CASE p_outcome WHEN 'agreed' THEN 'appointment_change_agreed' ELSE 'appointment_call_unanswered' END);
  IF p_outcome = 'agreed' AND ap.state = 'booked' THEN
    PERFORM public.appointment_confirm(ap.id);
  END IF;
  RETURN v_n + CASE p_outcome WHEN 'unanswered' THEN 1 ELSE 0 END;
END
$$;--> statement-breakpoint

-- ── Who works today ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- `out`: from when until when today.
CREATE OR REPLACE FUNCTION public.duty_today(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('fo_cashier','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read who is on duty' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object('today', today, 'staff', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name, 'roles', r.roles, 'hours', h.hours,
             'away', public.staff_leave_on(s.tenant_id, s.id, b.id, today),
             'out', coalesce((SELECT jsonb_agg(jsonb_build_object('starts', to_char(p.a, 'HH24:MI'), 'ends', CASE WHEN p.z >= today + 1 THEN '24:00' ELSE to_char(p.z, 'HH24:MI') END) ORDER BY p.a)
                                FROM (SELECT o.starts_at AT TIME ZONE b.timezone AS a, coalesce(o.ended_at, o.ends_at) AT TIME ZONE b.timezone AS z FROM public.resource_outages o
                                       WHERE o.tenant_id = s.tenant_id AND o.kind = 'staff' AND o.resource_id = s.id AND coalesce(o.ended_at, 'infinity') > o.starts_at) p
                               WHERE p.a::date = today), '[]'::jsonb)) ORDER BY h.first, s.display_name, s.id)
      FROM public.staff s
      JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id AND m.effective_from <= clock_timestamp()
                               AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
      CROSS JOIN LATERAL (SELECT jsonb_agg(sb.role ORDER BY sb.role) AS roles FROM public.staff_branches sb
                           WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = b.id AND sb.role IN ('doctor','nurse','therapist','bc','fo_cashier')) r
      CROSS JOIN LATERAL (SELECT min(x.starts) AS first, jsonb_agg(jsonb_build_object('starts', to_char(x.starts, 'HH24:MI'),
                                   'ends', CASE WHEN x.ends = time '23:59:59.999999' THEN '24:00' ELSE to_char(x.ends, 'HH24:MI') END) ORDER BY x.starts) AS hours
                            FROM public.staff_shifts x WHERE x.tenant_id = s.tenant_id AND x.staff_id = s.id AND x.branch_id = b.id AND x.shift_date = today AND x.kind = 'work') h
     WHERE s.tenant_id = a.tenant_id AND r.roles IS NOT NULL AND h.hours IS NOT NULL), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- Jadwal Praktik: a doctor who is out for some hours shows it as a break.
CREATE OR REPLACE FUNCTION public.doctor_schedule() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_days constant integer := 14;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('fo_cashier','central_cs','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the doctor schedule' USING ERRCODE = '42501';
  END IF;
  RETURN (
    WITH b AS (
      SELECT x.id, x.name, x.timezone, x.address, x.whatsapp_number, (clock_timestamp() AT TIME ZONE x.timezone)::date AS today
        FROM public.branches x WHERE x.tenant_id = a.tenant_id
    ), d AS (
      SELECT s.id, s.display_name, b.id AS branch_id, b.today, b.timezone, m.effective_to
        FROM b JOIN public.staff_branches sb ON sb.tenant_id = a.tenant_id AND sb.branch_id = b.id AND sb.role = 'doctor'
        JOIN public.staff s ON s.tenant_id = a.tenant_id AND s.id = sb.staff_id
        JOIN public.memberships m ON m.tenant_id = a.tenant_id AND m.id = s.membership_id AND m.effective_from <= clock_timestamp()
                                 AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
    ), h AS (
      SELECT d.id, x.branch_id, x.shift_date, x.kind, x.starts, x.ends
        FROM d JOIN public.staff_shifts x ON x.tenant_id = a.tenant_id AND x.staff_id = d.id AND x.branch_id = d.branch_id
                                         AND x.shift_date BETWEEN d.today AND d.today + v_days - 1
       WHERE (d.effective_to IS NULL OR (x.shift_date + time '00:00') AT TIME ZONE d.timezone < d.effective_to)
         AND NOT public.staff_leave_on(a.tenant_id, x.staff_id, x.branch_id, x.shift_date)
      UNION ALL
      SELECT q.id, q.branch_id, q.a::date, 'break', q.a::time, CASE WHEN q.z::date > q.a::date THEN time '23:59:59.999999' ELSE q.z::time END
        FROM (SELECT d.id, d.branch_id, o.starts_at AT TIME ZONE d.timezone AS a, coalesce(o.ended_at, o.ends_at) AT TIME ZONE d.timezone AS z
                FROM d JOIN public.resource_outages o ON o.tenant_id = a.tenant_id AND o.kind = 'staff' AND o.resource_id = d.id AND coalesce(o.ended_at, 'infinity') > o.starts_at
               WHERE coalesce(o.ended_at, o.ends_at) > clock_timestamp()) q
    )
    SELECT jsonb_build_object(
      'days', v_days,
      'branches', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'id', b.id, 'name', b.name, 'timezone', b.timezone, 'address', b.address, 'whatsapp', b.whatsapp_number, 'today', b.today,
          'book', a.role = 'central_cs' OR a.role = 'fo_cashier' AND public.app_branch_allowed(b.id) AND EXISTS (
                    SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = a.tenant_id AND sb.staff_id = a.staff_id AND sb.role = a.role AND sb.branch_id = b.id),
          'rostered', coalesce((SELECT jsonb_agg(DISTINCT x.shift_date) FROM public.staff_shifts x WHERE x.tenant_id = a.tenant_id AND x.branch_id = b.id
                                  AND x.kind = 'work' AND x.shift_date BETWEEN b.today AND b.today + v_days - 1), '[]'::jsonb),
          'closures', coalesce((SELECT jsonb_agg(jsonb_build_object('date', c.closed_on, 'from', to_char(c.from_time, 'HH24:MI'), 'until', to_char(c.until_time, 'HH24:MI')) ORDER BY c.closed_on, c.from_time)
                                  FROM public.branch_closures c WHERE c.tenant_id = a.tenant_id AND c.branch_id = b.id AND c.closed_on BETWEEN b.today AND b.today + v_days - 1), '[]'::jsonb)
        ) ORDER BY b.name, b.id) FROM b), '[]'::jsonb),
      'doctors', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.display_name, 'branches', p.branches,
          'shifts', coalesce((SELECT jsonb_agg(jsonb_build_object('branch', h.branch_id, 'date', h.shift_date, 'kind', h.kind, 'starts', to_char(h.starts, 'HH24:MI'),
                                     'ends', CASE WHEN h.ends = time '23:59:59.999999' THEN '24:00' ELSE to_char(h.ends, 'HH24:MI') END) ORDER BY h.shift_date, h.starts)
                                FROM h WHERE h.id = p.id), '[]'::jsonb)) ORDER BY p.display_name, p.id)
        FROM (SELECT d.id, d.display_name, jsonb_agg(DISTINCT d.branch_id) AS branches FROM d GROUP BY d.id, d.display_name) p), '[]'::jsonb)));
END
$$;--> statement-breakpoint

-- ── Recording it ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- The five booking roles, at a branch they serve: whoever is at the desk when it happens. p_from and p_until are the branch's own clock; p_from NULL: now;
-- p_until NULL: a person until the end of that day, a room or a device until it is taken back. No kind and no reason of an absence is asked.
CREATE FUNCTION public.outage_start(p_branch uuid, p_kind text, p_resource uuid, p_from timestamp without time zone, p_until timestamp without time zone, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  v_id uuid := public.uuid_generate_v7();
  v_note text := NULLIF(btrim(coalesce(p_note, '')), '');
  v_from timestamptz;
  v_until timestamptz;
  v_midnight timestamptz;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not close a place' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot change appointments now' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF NOT coalesce(public.outage_subject(a.tenant_id, p_branch, p_kind, p_resource), false) THEN -- another branch's or clinic's reads the same
    RAISE EXCEPTION 'ERR_NOT_FOUND: resource not found' USING ERRCODE = 'P0002';
  END IF;
  IF length(v_note) NOT BETWEEN 3 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  v_from := date_trunc('minute', clock_timestamp());
  v_from := greatest(v_from, coalesce(p_from AT TIME ZONE b.timezone, v_from)); -- never back in time: what is over is not moved any more
  v_midnight := ((v_from AT TIME ZONE b.timezone)::date + 1)::timestamp AT TIME ZONE b.timezone;
  v_until := CASE WHEN p_until IS NULL AND p_kind = 'staff' THEN v_midnight ELSE p_until AT TIME ZONE b.timezone END;
  IF v_from > clock_timestamp() + interval '366 days' OR v_until <= v_from OR v_until > v_from + interval '367 days' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: until' USING ERRCODE = '22023';
  ELSIF p_kind = 'staff' AND v_until > v_midnight THEN -- longer than the day is a leave (leave_add)
    RAISE EXCEPTION 'ERR_INVALID_INPUT: until_day' USING ERRCODE = '22023';
  ELSIF p_kind = 'staff' AND public.staff_leave_on(a.tenant_id, p_resource, p_branch, (v_from AT TIME ZONE b.timezone)::date) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_away' USING ERRCODE = '55000';
  END IF;
  PERFORM public.booking_expire_holds(a.tenant_id);
  BEGIN
    INSERT INTO public.resource_outages (id, tenant_id, branch_id, kind, resource_id, starts_at, ends_at, note, recorded_by, recorded_as)
    VALUES (v_id, a.tenant_id, p_branch, p_kind, p_resource, v_from, v_until, v_note, a.staff_id, a.role);
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_out' USING ERRCODE = '55000';
  END;
  PERFORM public.roster_changed(p_branch, 'outage_started', 'resource_outage', v_id, jsonb_build_object('kind', p_kind, 'resource_id', p_resource));
  -- The manager and the front desk of this branch are told, except the role that recorded it; so is every other branch where this person works that day.
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
  SELECT a.tenant_id, 'resource_out', r.role, x.id, 'resource_outage', v_id, a.staff_id
    FROM public.branches x CROSS JOIN (VALUES ('manager'), ('fo_cashier')) r (role)
   WHERE x.tenant_id = a.tenant_id AND (x.id, r.role) IS DISTINCT FROM (p_branch, a.role)
     AND (x.id = p_branch OR p_kind = 'staff' AND EXISTS (SELECT 1 FROM public.staff_shifts w WHERE w.tenant_id = a.tenant_id AND w.staff_id = p_resource AND w.branch_id = x.id
                                                            AND w.kind = 'work' AND w.shift_date = (v_from AT TIME ZONE x.timezone)::date));
  RETURN jsonb_build_object('id', v_id, 'from', v_from, 'until', v_until, 'count', (
    SELECT count(*) FROM public.resource_reservations r JOIN public.appointments ap ON ap.tenant_id = r.tenant_id AND ap.id = r.appointment_id
     WHERE r.tenant_id = a.tenant_id AND r.branch_id = p_branch AND r.kind = p_kind AND r.resource_id = p_resource AND r.active AND public.appointment_live(ap) AND (ap.state <> 'arrived' OR public.appointment_waiting_here(ap))
       AND r.starts_at < coalesce(v_until, 'infinity') AND r.ends_at > v_from));
END
$$;--> statement-breakpoint
-- The open record of this person, room or device, read for a change of it. A person's may be changed from any branch where she works.
CREATE FUNCTION public.outage_open(p_id uuid, p_branch uuid) RETURNS public.resource_outages
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  o public.resource_outages;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not open a place again' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot change appointments now' USING ERRCODE = '42501';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  SELECT * INTO o FROM public.resource_outages x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
  IF NOT FOUND OR o.branch_id <> p_branch AND NOT coalesce(public.outage_subject(a.tenant_id, p_branch, o.kind, o.resource_id), false) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: outage not found' USING ERRCODE = 'P0002';
  END IF;
  IF o.ended_at IS NOT NULL OR o.ends_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: outage_over' USING ERRCODE = '55000';
  END IF;
  RETURN o;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.outage_until(p_id uuid, p_branch uuid, p_until timestamp without time zone) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  o public.resource_outages := public.outage_open(p_id, p_branch);
  v_tz text := (SELECT x.timezone FROM public.branches x WHERE x.tenant_id = o.tenant_id AND x.id = p_branch);
  v_midnight timestamptz := ((o.starts_at AT TIME ZONE v_tz)::date + 1)::timestamp AT TIME ZONE v_tz;
  v_until timestamptz := CASE WHEN p_until IS NULL AND o.kind = 'staff' THEN v_midnight ELSE p_until AT TIME ZONE v_tz END;
BEGIN
  IF v_until <= greatest(clock_timestamp(), o.starts_at) OR v_until > o.starts_at + interval '367 days' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: until' USING ERRCODE = '22023';
  ELSIF o.kind = 'staff' AND v_until > v_midnight THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: until_day' USING ERRCODE = '22023';
  END IF;
  BEGIN
    UPDATE public.resource_outages SET ends_at = v_until WHERE tenant_id = o.tenant_id AND id = o.id;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_out' USING ERRCODE = '55000';
  END;
  PERFORM public.roster_changed(p_branch, 'outage_changed', 'resource_outage', o.id, jsonb_build_object('kind', o.kind, 'resource_id', o.resource_id));
END
$$;--> statement-breakpoint
-- "Sudah Bisa Lagi": the places are free from this moment. What was handed over or moved stays so until somebody changes it.
CREATE FUNCTION public.outage_end(p_id uuid, p_branch uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  o public.resource_outages := public.outage_open(p_id, p_branch);
BEGIN
  UPDATE public.resource_outages SET ended_at = clock_timestamp(), ended_by = public.app_staff_id(), ended_as = public.app_acting_role() WHERE tenant_id = o.tenant_id AND id = o.id;
  PERFORM public.notification_settle(o.tenant_id, o.id, ARRAY['resource_out'], true);
  PERFORM public.roster_changed(p_branch, 'outage_ended', 'resource_outage', o.id, jsonb_build_object('kind', o.kind, 'resource_id', o.resource_id));
END
$$;--> statement-breakpoint

-- ── Reading it ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- What is out at this branch now or later: also a person whose outage another branch recorded.
CREATE FUNCTION public.outages_now(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the outages' USING ERRCODE = '42501';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'resource_id', o.resource_id, 'name', coalesce(s.display_name, r.name, d.label), 'from', o.starts_at, 'until', o.ends_at, 'note', o.note,
                       'by', w.display_name, 'at', o.recorded_at, 'branch', CASE WHEN o.branch_id <> p_branch THEN x.name END) ORDER BY o.starts_at, coalesce(s.display_name, r.name, d.label), o.id)
      FROM public.resource_outages o
      JOIN public.staff w ON w.tenant_id = o.tenant_id AND w.id = o.recorded_by
      JOIN public.branches x ON x.tenant_id = o.tenant_id AND x.id = o.branch_id
      LEFT JOIN public.staff s ON o.kind = 'staff' AND s.tenant_id = o.tenant_id AND s.id = o.resource_id
      LEFT JOIN public.rooms r ON o.kind = 'room' AND r.tenant_id = o.tenant_id AND r.id = o.resource_id
      LEFT JOIN public.branch_devices d ON o.kind = 'device' AND d.tenant_id = o.tenant_id AND d.id = o.resource_id
     WHERE o.tenant_id = a.tenant_id AND o.ended_at IS NULL AND coalesce(o.ends_at, 'infinity') > clock_timestamp()
       AND (o.branch_id = p_branch OR public.outage_subject(a.tenant_id, p_branch, o.kind, o.resource_id))), '[]'::jsonb);
END
$$;--> statement-breakpoint
-- Jadwal Saya: my own, in whatever role I act now.
CREATE FUNCTION public.outages_mine(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 62 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: range' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', o.id, 'branch_id', o.branch_id, 'branch', x.name, 'timezone', x.timezone, 'from', o.starts_at, 'until', coalesce(o.ended_at, o.ends_at), 'by', w.display_name) ORDER BY o.starts_at, o.id)
      FROM public.resource_outages o
      JOIN public.staff w ON w.tenant_id = o.tenant_id AND w.id = o.recorded_by
      JOIN public.branches x ON x.tenant_id = o.tenant_id AND x.id = o.branch_id
     WHERE o.tenant_id = a.tenant_id AND o.kind = 'staff' AND o.resource_id = a.staff_id AND coalesce(o.ended_at, 'infinity') > o.starts_at
       AND (o.starts_at AT TIME ZONE x.timezone)::date BETWEEN p_from AND p_to), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- ── Janji Terdampak ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- A free active room of the same kind, or device of the same type, at that time.
CREATE FUNCTION public.place_instead(p_tenant uuid, p_branch uuid, p_kind text, p_id uuid, p_from timestamptz, p_until timestamptz) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.id FROM (
    SELECT n.id, n.name FROM public.rooms o JOIN public.rooms n ON n.tenant_id = o.tenant_id AND n.branch_id = o.branch_id AND n.kind = o.kind AND n.id <> o.id AND n.is_active
     WHERE p_kind = 'room' AND o.tenant_id = p_tenant AND o.branch_id = p_branch AND o.id = p_id
    UNION ALL
    SELECT n.id, n.label FROM public.branch_devices o JOIN public.branch_devices n ON n.tenant_id = o.tenant_id AND n.branch_id = o.branch_id AND n.device_type = o.device_type AND n.id <> o.id AND n.is_active
     WHERE p_kind = 'device' AND o.tenant_id = p_tenant AND o.branch_id = p_branch AND o.id = p_id) x
   WHERE NOT public.booking_busy(p_tenant, p_kind, x.id, p_from, p_until) AND NOT public.place_is_out(p_tenant, p_kind, x.id, p_from, p_until)
   ORDER BY x.name, x.id LIMIT 1
$$;--> statement-breakpoint
-- The worklist of one person, room or device, read from what is there: the appointments that still hold it, and what was done with the others since it was
-- known. `phase`: open (nobody can serve it as booked), here (the same, and the patient is already waiting in the clinic), tell (somebody else takes it, the patient has not agreed yet), done, plan (nothing is
-- wrong with it: the list for a check beforehand). No reason of an absence. `result`: what a move or a cancellation does to the DP, as the form has to show it.
CREATE FUNCTION public.affected_work(p_branch uuid, p_kind text, p_resource uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  v_from timestamptz;
  v_to timestamptz;
  v_since timestamptz;
  v_money boolean;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not change appointments' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF p_kind IS NULL OR p_kind NOT IN ('staff','room','device') OR p_resource IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  ELSIF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: range' USING ERRCODE = '22023';
  END IF;
  v_from := p_from::timestamp AT TIME ZONE b.timezone;
  v_to := (p_to + 1)::timestamp AT TIME ZONE b.timezone;
  v_money := public.deposit_readable(a.tenant_id, p_branch);
  -- known since the first record that touches these days; without one (left, not active, logbook) since this morning
  v_since := coalesce((SELECT min(k.at) FROM (
      SELECT o.recorded_at AS at FROM public.resource_outages o
       WHERE o.tenant_id = a.tenant_id AND o.kind = p_kind AND o.resource_id = p_resource AND coalesce(o.ended_at, 'infinity') > o.starts_at AND o.starts_at < v_to AND coalesce(o.ended_at, o.ends_at, 'infinity') > v_from
      UNION ALL
      SELECT l.created_at FROM public.staff_leave l
       WHERE p_kind = 'staff' AND l.tenant_id = a.tenant_id AND l.staff_id = p_resource AND l.branch_id = p_branch AND l.cancelled_at IS NULL AND l.from_date <= p_to AND l.to_date >= p_from) k),
    (clock_timestamp() AT TIME ZONE b.timezone)::date::timestamp AT TIME ZONE b.timezone);
  RETURN jsonb_build_object('since', v_since, 'rows', coalesce((
    WITH mine AS MATERIALIZED (
      SELECT ap AS x, public.appointment_expected(ap) AS at, public.appointment_expected(ap) + (ap.ends_at - ap.starts_at) AS until,
             CASE WHEN p_kind = 'staff' THEN ap.performer_staff_id = p_resource ELSE h.active END AS holds, r.at AS replaced_at
        FROM public.appointments ap
        LEFT JOIN LATERAL (SELECT true AS had, bool_or(h.active) AS active FROM public.resource_reservations h
                            WHERE p_kind <> 'staff' AND h.tenant_id = ap.tenant_id AND h.appointment_id = ap.id AND h.kind = p_kind AND h.resource_id = p_resource HAVING count(*) > 0) h ON true
        LEFT JOIN LATERAL (SELECT max(e.occurred_at) AS at FROM public.domain_events e
                            WHERE p_kind = 'staff' AND ap.performer_staff_id <> p_resource AND e.tenant_id = ap.tenant_id AND e.aggregate_id = ap.id AND e.type = 'AppointmentStaffReplaced'
                              AND e.occurred_at >= v_since - interval '1 minute' AND e.payload->>'from_staff_id' = p_resource::text) r ON true
       WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch AND ap.starts_at >= v_from AND ap.starts_at < v_to
         AND (p_kind = 'staff' AND (ap.performer_staff_id = p_resource OR r.at IS NOT NULL) OR h.had)
    ), known AS (
      SELECT m.*, public.appointment_live(m.x) AS live,
             CASE WHEN NOT m.holds OR NOT public.appointment_live(m.x) THEN NULL
                  WHEN p_kind = 'staff' THEN CASE WHEN NOT public.appointment_staffed(m.x, NULL, NULL) THEN 'left'
                                                  WHEN public.staff_leave_on(a.tenant_id, p_resource, p_branch, ((m.x).starts_at AT TIME ZONE b.timezone)::date) THEN 'away'
                                                  WHEN public.outage_hits(a.tenant_id, 'staff', p_resource, m.at, m.until) THEN 'out' END
                  WHEN EXISTS (SELECT 1 FROM public.rooms o WHERE p_kind = 'room' AND o.tenant_id = a.tenant_id AND o.id = p_resource AND NOT o.is_active
                               UNION ALL SELECT 1 FROM public.branch_devices d WHERE p_kind = 'device' AND d.tenant_id = a.tenant_id AND d.id = p_resource AND NOT d.is_active) THEN 'inactive'
                  WHEN public.outage_hits(a.tenant_id, p_kind, p_resource, m.at, m.until) THEN 'out'
                  WHEN p_kind = 'device' AND public.device_closed(a.tenant_id, p_resource) THEN 'out_of_service' END AS hit
        FROM mine m
    ), called AS (
      SELECT k.*, c.seen, c.n, c.last_at, c.last_by, c.agreed_at
        FROM known k
        LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE t.outcome = 'unanswered')::int AS seen, count(*) FILTER (WHERE t.outcome = 'unanswered' AND t.made_at >= v_since)::int AS n, max(t.made_at) FILTER (WHERE t.outcome = 'unanswered') AS last_at, max(t.made_at) FILTER (WHERE t.outcome = 'agreed') AS agreed_at,
                                  (SELECT s.display_name FROM public.appointment_call_attempts l JOIN public.staff s ON s.tenant_id = l.tenant_id AND s.id = l.made_by
                                    WHERE l.tenant_id = (k.x).tenant_id AND l.appointment_id = (k.x).id AND l.outcome = 'unanswered' ORDER BY l.made_at DESC, l.id DESC LIMIT 1) AS last_by
                             FROM public.appointment_call_attempts t WHERE t.tenant_id = (k.x).tenant_id AND t.appointment_id = (k.x).id) c ON true
    ), sorted AS (
      SELECT c.*,
             CASE WHEN c.live AND c.holds THEN CASE WHEN (c.x).state = 'arrived' THEN CASE WHEN c.hit IS NOT NULL AND public.appointment_waiting_here(c.x) THEN 'here' END WHEN c.until <= clock_timestamp() THEN NULL WHEN c.hit IS NULL THEN 'plan' ELSE 'open' END
                  WHEN c.live AND p_kind = 'staff' THEN CASE WHEN (c.x).state = 'arrived' OR c.agreed_at > c.replaced_at OR (c.x).state = 'confirmed' AND (c.x).state_changed_at > c.replaced_at THEN 'done' ELSE 'tell' END
                  WHEN c.live THEN 'done'
                  WHEN (c.x).state_changed_at >= v_since THEN 'done' END AS phase,
             CASE WHEN (c.x).state = 'rescheduled' THEN 'moved' WHEN (c.x).state IN ('cancelled','no_show') THEN (c.x).state WHEN c.live AND NOT c.holds THEN CASE p_kind WHEN 'staff' THEN 'replaced' ELSE 'placed' END END AS how
        FROM called c
    )
    SELECT jsonb_agg(jsonb_build_object(
             'id', (s.x).id, 'state', (s.x).state, 'starts_at', s.at, 'ends_at', s.until, 'phase', s.phase, 'cause', s.hit, 'how', s.how,
             'patient_id', p.id, 'patient_name', p.full_name, 'patient_mrn', p.mrn, 'service_name', v.name, 'performer_id', w.id, 'performer_name', w.display_name,
             'version_id', (SELECT n.id FROM public.catalog_versions n WHERE n.tenant_id = v.tenant_id AND n.item_id = v.item_id AND n.state = 'active' AND n.treatment_min IS NOT NULL
                               AND EXISTS (SELECT 1 FROM public.branch_services bs WHERE bs.tenant_id = n.tenant_id AND bs.branch_id = p_branch AND bs.item_id = n.item_id)),
             'options', CASE WHEN s.phase IN ('open','here') AND p_kind = 'staff' THEN coalesce((
                 SELECT jsonb_agg(jsonb_build_object('id', o.id, 'name', o.display_name) ORDER BY o.display_name, o.id) FROM public.staff o
                  WHERE o.tenant_id = a.tenant_id AND o.id <> p_resource AND public.booking_eligible(a.tenant_id, p_branch, v.id, v.category, o.id)
                    AND public.staff_available(o.id, p_branch, s.at, s.until) AND NOT public.booking_busy(a.tenant_id, 'staff', o.id, s.at, s.until)), '[]'::jsonb) END,
             'place', CASE WHEN s.phase IN ('open','here') AND p_kind <> 'staff' THEN (
                 SELECT coalesce(o.name, d.label) FROM (SELECT public.place_instead(a.tenant_id, p_branch, p_kind, p_resource, s.at, s.until) AS id) q
                   LEFT JOIN public.rooms o ON p_kind = 'room' AND o.tenant_id = a.tenant_id AND o.id = q.id LEFT JOIN public.branch_devices d ON p_kind = 'device' AND d.tenant_id = a.tenant_id AND d.id = q.id) END,
             'places', CASE WHEN s.how = 'placed' THEN (SELECT string_agg(coalesce(o.name, d.label), ', ' ORDER BY coalesce(o.name, d.label)) FROM public.resource_reservations h
                 LEFT JOIN public.rooms o ON h.kind = 'room' AND o.tenant_id = h.tenant_id AND o.id = h.resource_id LEFT JOIN public.branch_devices d ON h.kind = 'device' AND d.tenant_id = h.tenant_id AND d.id = h.resource_id
                WHERE h.tenant_id = a.tenant_id AND h.appointment_id = (s.x).id AND h.kind = p_kind AND h.active) END,
             'deposit', (SELECT jsonb_build_object('result', q.result, 'amount', CASE WHEN v_money THEN d.amount END) FROM public.booking_deposits d
                          CROSS JOIN LATERAL public.deposit_change_result(s.x, d, false, a.role) q
                          WHERE d.tenant_id = a.tenant_id AND d.appointment_id = (s.x).id AND d.state = 'held'),
             'to', CASE WHEN (s.x).rescheduled_to IS NOT NULL THEN (SELECT jsonb_build_object('id', n.id, 'starts_at', n.starts_at, 'ends_at', n.ends_at, 'name', t.display_name)
                          FROM public.appointments n JOIN public.staff t ON t.tenant_id = n.tenant_id AND t.id = n.performer_staff_id WHERE n.tenant_id = a.tenant_id AND n.id = (s.x).rescheduled_to) END,
             'back', s.how = 'replaced' AND (s.x).state <> 'arrived' AND public.appointment_first_staff(s.x) = p_resource AND public.staff_available(p_resource, p_branch, s.at, s.until)
                       AND NOT public.booking_busy(a.tenant_id, 'staff', p_resource, s.at, s.until),
             'calls', coalesce(s.n, 0), 'seen', coalesce(s.seen, 0), 'call_at', s.last_at, 'call_by', s.last_by, 'agreed_at', s.agreed_at) ORDER BY s.at, p.full_name, (s.x).id)
      FROM sorted s
      JOIN public.patients p ON p.tenant_id = a.tenant_id AND p.id = public.patient_canonical(a.tenant_id, (s.x).patient_id)
      JOIN public.catalog_versions v ON v.tenant_id = a.tenant_id AND v.id = (s.x).catalog_version_id
      JOIN public.staff w ON w.tenant_id = a.tenant_id AND w.id = (s.x).performer_staff_id
     WHERE s.phase IS NOT NULL), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- "Ganti Petugas" for the ticked rows in one press. p_staff NULL: for each the colleague who is free then with the least that day. What cannot be handed over
-- stays as it is and is named with its reason; the others are done.
CREATE FUNCTION public.appointments_take_over(p_branch uuid, p_ids uuid[], p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  ap public.appointments;
  v_to uuid;
  v_out jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not change appointments' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF coalesce(cardinality(p_ids), 0) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: rows' USING ERRCODE = '22023';
  ELSIF EXISTS (SELECT 1 FROM unnest(p_ids) i(id) WHERE NOT EXISTS (SELECT 1 FROM public.appointments x WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch AND x.id = i.id))
     OR p_staff IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = p_staff) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  FOR ap IN SELECT x.* FROM public.appointments x WHERE x.tenant_id = a.tenant_id AND x.id = ANY (p_ids) ORDER BY x.starts_at, x.id LOOP
    v_to := coalesce(p_staff, (
      SELECT s.id FROM public.staff s JOIN public.catalog_versions v ON v.tenant_id = s.tenant_id AND v.id = ap.catalog_version_id
       WHERE s.tenant_id = a.tenant_id AND s.id <> ap.performer_staff_id AND public.booking_eligible(a.tenant_id, p_branch, v.id, v.category, s.id)
         AND public.staff_available(s.id, p_branch, public.appointment_expected(ap), public.appointment_expected(ap) + (ap.ends_at - ap.starts_at))
         AND NOT public.booking_busy(a.tenant_id, 'staff', s.id, public.appointment_expected(ap), public.appointment_expected(ap) + (ap.ends_at - ap.starts_at))
       ORDER BY (SELECT count(*) FROM public.resource_reservations r WHERE r.tenant_id = a.tenant_id AND r.kind = 'staff' AND r.resource_id = s.id AND r.active
                    AND (r.starts_at AT TIME ZONE b.timezone)::date = (ap.starts_at AT TIME ZONE b.timezone)::date), s.display_name, s.id LIMIT 1));
    IF v_to IS NULL THEN
      v_out := v_out || jsonb_build_object('id', ap.id, 'why', 'none_free');
      CONTINUE;
    END IF;
    BEGIN
      PERFORM public.appointment_replace_staff(ap.id, v_to);
      v_out := v_out || jsonb_build_object('id', ap.id, 'staff_id', v_to);
    EXCEPTION WHEN SQLSTATE '55000' THEN
      v_out := v_out || jsonb_build_object('id', ap.id, 'why', split_part(SQLERRM, ': ', 2));
    END;
  END LOOP;
  RETURN v_out;
END
$$;--> statement-breakpoint
-- The same for a room or device: every place of the ticked appointments that cannot be used is changed for a free one of its kind. The patient notices nothing.
CREATE FUNCTION public.appointments_swap_place(p_branch uuid, p_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_id uuid;
  ap public.appointments;
  r record;
  v_start timestamptz;
  v_end timestamptz;
  v_to uuid;
  v_n integer;
  v_out jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not change appointments' USING ERRCODE = '42501';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF coalesce(cardinality(p_ids), 0) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: rows' USING ERRCODE = '22023';
  ELSIF EXISTS (SELECT 1 FROM unnest(p_ids) i(id) WHERE NOT EXISTS (SELECT 1 FROM public.appointments x WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch AND x.id = i.id)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  FOR v_id IN SELECT x.id FROM public.appointments x WHERE x.tenant_id = a.tenant_id AND x.id = ANY (p_ids) ORDER BY x.starts_at, x.id LOOP
    BEGIN
      ap := public.appointment_open(v_id);
      v_start := public.appointment_expected(ap);
      v_end := v_start + (ap.ends_at - ap.starts_at);
      IF NOT (ap.state IN ('booked','confirmed') OR ap.state = 'held' AND ap.hold_until > clock_timestamp() OR public.appointment_waiting_here(ap)) OR v_end <= clock_timestamp() THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
      END IF;
      v_n := 0;
      FOR r IN SELECT x.kind, x.resource_id FROM public.resource_reservations x
                 LEFT JOIN public.rooms o ON x.kind = 'room' AND o.tenant_id = x.tenant_id AND o.id = x.resource_id
                 LEFT JOIN public.branch_devices d ON x.kind = 'device' AND d.tenant_id = x.tenant_id AND d.id = x.resource_id
                WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id AND x.kind <> 'staff' AND x.active
                  AND (NOT coalesce(o.is_active, d.is_active) OR public.place_is_out(ap.tenant_id, x.kind, x.resource_id, v_start, v_end)) ORDER BY x.kind, x.resource_id LOOP
        v_to := public.place_instead(ap.tenant_id, ap.branch_id, r.kind, r.resource_id, v_start, v_end);
        IF v_to IS NULL THEN
          RAISE EXCEPTION 'ERR_VERSION_CONFLICT: none_free' USING ERRCODE = '55000';
        END IF;
        UPDATE public.resource_reservations SET active = false WHERE tenant_id = ap.tenant_id AND branch_id = ap.branch_id AND appointment_id = ap.id AND kind = r.kind AND resource_id = r.resource_id AND active;
        INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) VALUES (ap.tenant_id, ap.branch_id, ap.id, r.kind, v_to, v_start, v_end);
        PERFORM public.appointment_changed(ap, 'AppointmentPlaceReplaced', 'appointment_place_replaced', jsonb_build_object('kind', r.kind, 'from_id', r.resource_id, 'to_id', v_to));
        v_n := v_n + 1;
      END LOOP;
      IF v_n = 0 THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: place_fine' USING ERRCODE = '55000';
      END IF;
      v_out := v_out || jsonb_build_object('id', ap.id, 'to', v_to);
    EXCEPTION WHEN SQLSTATE '55000' THEN
      v_out := v_out || jsonb_build_object('id', v_id, 'why', split_part(SQLERRM, ': ', 2));
    END;
  END LOOP;
  RETURN v_out;
END
$$;--> statement-breakpoint

-- ── Rights ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.resource_outages_guard(), public.outage_subject(uuid, uuid, text, uuid), public.outage_hits(uuid, text, uuid, timestamptz, timestamptz), public.device_closed(uuid, uuid),
  public.place_is_out(uuid, text, uuid, timestamptz, timestamptz), public.staff_leave_on(uuid, uuid, uuid, date), public.appointment_performer_away(public.appointments), public.appointment_needs_staff(public.appointments), public.appointment_waiting_here(public.appointments),
  public.appointment_first_staff(public.appointments), public.appointment_place_out(public.appointments), public.resources_down(uuid, uuid, timestamptz), public.outage_open(uuid, uuid),
  public.place_instead(uuid, uuid, text, uuid, timestamptz, timestamptz), public.booking_resources_down(uuid, integer), public.appointment_change_note(uuid, text, integer),
  public.outage_start(uuid, text, uuid, timestamp, timestamp, text), public.outage_until(uuid, uuid, timestamp), public.outage_end(uuid, uuid), public.outages_now(uuid), public.outages_mine(date, date),
  public.affected_work(uuid, text, uuid, date, date), public.appointments_take_over(uuid, uuid[], uuid), public.appointments_swap_place(uuid, uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.booking_resources_down(uuid, integer), public.appointment_change_note(uuid, text, integer), public.outage_start(uuid, text, uuid, timestamp, timestamp, text), public.outage_until(uuid, uuid, timestamp),
  public.outage_end(uuid, uuid), public.outages_now(uuid), public.outages_mine(date, date), public.affected_work(uuid, text, uuid, date, date), public.appointments_take_over(uuid, uuid[], uuid),
  public.appointments_swap_place(uuid, uuid[]) TO clinic_app;
