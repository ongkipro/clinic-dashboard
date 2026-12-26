-- 0481_schedule_board: wfront (FF-1, PR-83)
-- "Who is free at 14.00, with a room and the laser?" Reads only: no table changes and nothing is written.
-- booking_open_starts gives every start of whole days with ALL free people, rooms and devices. booking_pick stays the one judge when something is
-- saved; this says the same for many days at once (tests/scheduling/board.test.ts compares the two start by start). booking_slots answers from it
-- and also names everybody who is free (`free`); its other fields mean what they did. schedule_board is one day in columns, appointments_per_day a month.

-- What is taken in a time window, per person, room and device. `p_without`: appointments that are about to move do not count.
CREATE FUNCTION public.booking_taken(p_tenant uuid, p_from timestamptz, p_until timestamptz, p_without uuid[])
RETURNS TABLE (kind text, resource_id uuid, starts_at timestamptz, ends_at timestamptz, appointment_id uuid, branch_id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT r.kind, r.resource_id, r.starts_at, r.ends_at, r.appointment_id, r.branch_id
    FROM public.resource_reservations r
    JOIN public.appointments ap ON ap.tenant_id = r.tenant_id AND ap.branch_id = r.branch_id AND ap.id = r.appointment_id
   WHERE r.tenant_id = p_tenant AND r.active AND public.appointment_live(ap)
     AND tstzrange(r.starts_at, r.ends_at, '[)') && tstzrange(p_from, p_until, '[)') -- the index of resource_reservations_no_overlap
     AND NOT r.appointment_id = ANY (coalesce(p_without, '{}'))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_taken(uuid, timestamptz, timestamptz, uuid[]) FROM PUBLIC;
--> statement-breakpoint

-- One row per start on the quarter hour that has a free person and one free room and device of every required kind. staff: in the order of
-- booking_pick (fewest appointments that day first). rooms, devices: {kind: [ids]}, all that are free, by id.
CREATE FUNCTION public.booking_open_starts(p_tenant uuid, p_branch uuid, p_version uuid, p_from date, p_to date, p_staff uuid, p_without uuid[], p_after time, p_before time)
RETURNS TABLE (starts_at timestamptz, ends_at timestamptz, staff uuid[], rooms jsonb, devices jsonb)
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
  ), maybe AS MATERIALIZED ( -- the cheap conditions first; staff_available then decides
    SELECT o.day, o.at, o.until, p.id FROM open o CROSS JOIN people p
     WHERE EXISTS (SELECT 1 FROM shifts w WHERE w.staff_id = p.id AND w.day = o.day AND w.a <= o.at AND o.until <= w.z)
       AND NOT EXISTS (SELECT 1 FROM busy b WHERE b.kind = 'staff' AND b.resource_id = p.id AND b.starts_at < o.until AND o.at < b.ends_at)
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
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_open_starts(uuid, uuid, uuid, date, date, uuid, uuid[], time, time) FROM PUBLIC;
--> statement-breakpoint

-- The body of 0061 with the reader above in place of 96 calls of booking_pick; new field `free`.
CREATE OR REPLACE FUNCTION public.booking_slots(p_branch uuid, p_version uuid, p_date date, p_staff uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.catalog_versions;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc','doctor','nurse','therapist']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read booking slots' USING ERRCODE = '42501';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  SELECT * INTO v FROM public.catalog_versions WHERE tenant_id = a.tenant_id AND id = p_version AND state = 'active';
  IF NOT FOUND OR v.treatment_min IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: service not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_date IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('starts_at', s.starts_at, 'ends_at', s.ends_at, 'staff_id', s.staff[1], 'free', to_jsonb(s.staff),
             'rooms', coalesce((SELECT jsonb_agg(x.value -> 0 ORDER BY x.key) FROM jsonb_each(s.rooms) x), '[]'::jsonb),
             'devices', coalesce((SELECT jsonb_agg(x.value -> 0 ORDER BY x.key) FROM jsonb_each(s.devices) x), '[]'::jsonb)) ORDER BY s.starts_at)
      FROM public.booking_open_starts(a.tenant_id, p_branch, v.id, p_date, p_date, p_staff, NULL, NULL, NULL) s), '[]'::jsonb);
END
$$;
--> statement-breakpoint

-- Ubah Jadwal (0394): at the own time everybody but the present performer may still take it over, so that start stays with the others who are free.
CREATE OR REPLACE FUNCTION public.appointment_move_slots(p_appointment uuid, p_version uuid, p_date date, p_staff uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  ap public.appointments;
  v_out jsonb;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not change appointments' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = a.tenant_id AND x.id = p_appointment;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, ap.branch_id);
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  BEGIN
    PERFORM public.appointment_release(ap);
    v_out := public.booking_slots(ap.branch_id, p_version, p_date, p_staff);
    RAISE EXCEPTION 'undo' USING ERRCODE = 'MV001'; -- the variable stays, the release does not
  EXCEPTION WHEN SQLSTATE 'MV001' THEN
    NULL;
  END;
  RETURN (SELECT coalesce(jsonb_agg(s.v || jsonb_build_object('staff_id', s.free -> 0, 'free', s.free) ORDER BY s.n), '[]'::jsonb)
            FROM (SELECT x.v, x.n, CASE WHEN (x.v ->> 'starts_at')::timestamptz = ap.starts_at THEN (x.v -> 'free') - ap.performer_staff_id::text ELSE x.v -> 'free' END AS free
                    FROM jsonb_array_elements(v_out) WITH ORDINALITY x(v, n)) s
           WHERE jsonb_array_length(s.free) > 0);
END
$$;
--> statement-breakpoint

-- The starts of up to 31 days with everybody and everything that is free, and the names. For the searches over several services, people or dates.
CREATE FUNCTION public.booking_openings(p_branch uuid, p_version uuid, p_from date, p_to date, p_staff uuid DEFAULT NULL, p_moving uuid[] DEFAULT NULL, p_after time DEFAULT NULL, p_before time DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc','doctor','nurse','therapist']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read booking slots' USING ERRCODE = '42501';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF NOT EXISTS (SELECT 1 FROM public.catalog_versions v WHERE v.tenant_id = a.tenant_id AND v.id = p_version AND v.state = 'active' AND v.treatment_min IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: service not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 31 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: dates' USING ERRCODE = '22023';
  END IF;
  RETURN (
    WITH s AS MATERIALIZED (
      SELECT * FROM public.booking_open_starts(a.tenant_id, p_branch, p_version, p_from, p_to, p_staff,
        (SELECT array_agg(ap.id) FROM public.appointments ap WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch AND ap.id = ANY (p_moving)), p_after, p_before))
    SELECT jsonb_build_object(
      'starts', coalesce((SELECT jsonb_agg(jsonb_build_object('starts_at', s.starts_at, 'ends_at', s.ends_at, 'staff', to_jsonb(s.staff), 'rooms', s.rooms, 'devices', s.devices) ORDER BY s.starts_at) FROM s), '[]'::jsonb),
      'staff', coalesce((SELECT jsonb_object_agg(x.id, x.display_name) FROM public.staff x WHERE x.tenant_id = a.tenant_id AND x.id IN (SELECT unnest(s.staff) FROM s)), '{}'::jsonb),
      'rooms', coalesce((SELECT jsonb_object_agg(x.id, x.name) FROM public.rooms x WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch), '{}'::jsonb),
      'devices', coalesce((SELECT jsonb_object_agg(x.id, x.label) FROM public.branch_devices x WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch), '{}'::jsonb)));
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_openings(uuid, uuid, date, date, uuid, uuid[], time, time) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.booking_openings(uuid, uuid, date, date, uuid, uuid[], time, time) TO clinic_app;
--> statement-breakpoint

-- One day of a branch in columns: opening hours, and per person, room and device the hours and the free pieces. A start is bookable where the whole
-- duration lies inside one free piece: one opening time and one shift hold it, and no closure, break, leave or appointment touches it (staff_available,
-- branch_is_open and booking_busy say the same). `away` never says why; a booking at another branch is only a time.
CREATE FUNCTION public.schedule_board(p_branch uuid, p_date date) RETURNS jsonb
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
    ), people AS MATERIALIZED (
      SELECT s.id, s.display_name AS name, m.effective_to,
             (SELECT array_agg(DISTINCT sb.role) FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = p_branch AND sb.role IN ('doctor','nurse','therapist')) AS roles,
             public.staff_on_leave(a.tenant_id, s.id, p_branch, p_date) AS away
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
          - coalesce((SELECT y.r FROM busy y WHERE y.kind = 'staff' AND y.resource_id = p.id), '{}'::tstzmultirange)) x(r)
       WHERE NOT p.away
    ), places AS MATERIALIZED (
      SELECT 'room' AS kind, x.id, x.name, x.kind AS sort, x.is_active AS active FROM public.rooms x WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch
      UNION ALL
      SELECT 'device', x.id, x.label, x.device_type, x.is_active FROM public.branch_devices x WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch
    ), place_free AS (
      SELECT q.kind, q.id, lower(x.r) AS a, upper(x.r) AS z
        FROM places q CROSS JOIN hours h CROSS JOIN shut
        CROSS JOIN LATERAL unnest(tstzmultirange(tstzrange(h.a, h.z, '[)')) - shut.r
          - coalesce((SELECT y.r FROM busy y WHERE y.kind = q.kind AND y.resource_id = q.id), '{}'::tstzmultirange)) x(r)
       WHERE q.active
    ), place_rows AS (
      SELECT q.kind, q.name, jsonb_build_object('id', q.id, 'name', q.name, 'sort', q.sort, 'active', q.active,
               'free', coalesce((SELECT jsonb_agg(jsonb_build_object('from', f.a, 'until', f.z) ORDER BY f.a) FROM place_free f WHERE f.kind = q.kind AND f.id = q.id), '[]'::jsonb)) AS j
        FROM places q
    )
    SELECT jsonb_build_object(
      'open', coalesce((SELECT jsonb_agg(jsonb_build_object('from', lower(x.r), 'until', upper(x.r)) ORDER BY lower(x.r))
                          FROM hours h CROSS JOIN shut CROSS JOIN LATERAL unnest(tstzmultirange(tstzrange(h.a, h.z, '[)')) - shut.r) x(r)), '[]'::jsonb),
      'staff', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'roles', to_jsonb(p.roles), 'away', p.away,
                 'shifts', coalesce((SELECT jsonb_agg(jsonb_build_object('from', w.a, 'until', w.z) ORDER BY w.a) FROM shifts w WHERE w.staff_id = p.id AND w.kind = 'work'), '[]'::jsonb),
                 'breaks', coalesce((SELECT jsonb_agg(jsonb_build_object('from', w.a, 'until', w.z) ORDER BY w.a) FROM shifts w WHERE w.staff_id = p.id AND w.kind = 'break'), '[]'::jsonb),
                 'elsewhere', coalesce((SELECT jsonb_agg(jsonb_build_object('from', t.starts_at, 'until', t.ends_at) ORDER BY t.starts_at) FROM taken t
                                         WHERE t.kind = 'staff' AND t.resource_id = p.id AND t.branch_id <> p_branch), '[]'::jsonb),
                 'free', coalesce((SELECT jsonb_agg(jsonb_build_object('from', f.a, 'until', f.z) ORDER BY f.a) FROM staff_free f WHERE f.id = p.id), '[]'::jsonb))
                 ORDER BY p.name, p.id) FROM people p), '[]'::jsonb),
      'rooms', coalesce((SELECT jsonb_agg(r.j ORDER BY r.name) FROM place_rows r WHERE r.kind = 'room'), '[]'::jsonb),
      'devices', coalesce((SELECT jsonb_agg(r.j ORDER BY r.name) FROM place_rows r WHERE r.kind = 'device'), '[]'::jsonb)));
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.schedule_board(uuid, date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.schedule_board(uuid, date) TO clinic_app;
--> statement-breakpoint

-- One row per day: how many appointments (those the day list counts: not cancelled, moved or missed), for all or for one person, room or device, and
-- whether the branch is closed all day (no opening hours, or a closure with its reason).
CREATE FUNCTION public.appointments_per_day(p_branch uuid, p_from date, p_to date, p_kind text DEFAULT NULL, p_resource uuid DEFAULT NULL) RETURNS jsonb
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
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 62 OR (p_resource IS NULL) <> (p_kind IS NULL) OR p_kind NOT IN ('staff','room','device') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: dates' USING ERRCODE = '22023';
  END IF;
  RETURN (
    WITH n AS (
      SELECT (ap.starts_at AT TIME ZONE b.timezone)::date AS day, count(*)::int AS n FROM public.appointments ap
       WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch AND ap.starts_at >= p_from::timestamp AT TIME ZONE b.timezone AND ap.starts_at < (p_to + 1)::timestamp AT TIME ZONE b.timezone
         AND public.appointment_live(ap)
         AND (p_resource IS NULL OR p_kind = 'staff' AND ap.performer_staff_id = p_resource
              OR p_kind <> 'staff' AND EXISTS (SELECT 1 FROM public.resource_reservations r WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = p_kind AND r.resource_id = p_resource AND r.active))
       GROUP BY 1)
    SELECT jsonb_agg(jsonb_build_object('date', d.day::date, 'count', coalesce(n.n, 0),
             'closed', c.reason IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.branch_hours h WHERE h.tenant_id = a.tenant_id AND h.branch_id = p_branch AND h.weekday = extract(dow FROM d.day)),
             'reason', c.reason) ORDER BY d.day)
      FROM generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d(day)
      LEFT JOIN n ON n.day = d.day::date
      LEFT JOIN LATERAL (SELECT x.reason FROM public.branch_closures x WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch AND x.closed_on = d.day::date AND x.from_time IS NULL ORDER BY x.created_at LIMIT 1) c ON true);
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointments_per_day(uuid, date, date, text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.appointments_per_day(uuid, date, date, text, uuid) TO clinic_app;
