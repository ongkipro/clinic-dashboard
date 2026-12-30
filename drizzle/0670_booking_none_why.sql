-- 0670_booking_none_why: lane jadwal (wave 39 row 3). Expand only: adds booking_none_why without replacing any existing function or table.
-- Explains why booking_slots returned no start on a date, using the same predicates as booking_open_starts (0495) and booking_slots (0481).
-- Never returns staff names, leave kinds or outage reasons.
CREATE FUNCTION public.booking_none_why(
  p_branch uuid,
  p_version uuid,
  p_date date,
  p_staff uuid DEFAULT NULL,
  p_moving uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  a record;
  b public.branches;
  v public.catalog_versions;
  v_len interval;
  v_without uuid[];
  v_own_at timestamptz; -- of the appointment that moves
  v_own_staff uuid;
  v_out jsonb;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc','doctor','nurse','therapist']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read booking slots' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  SELECT * INTO v FROM public.catalog_versions WHERE tenant_id = a.tenant_id AND id = p_version AND state = 'active';
  IF NOT FOUND OR v.treatment_min IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: service not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_date IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END IF;
  IF p_moving IS NOT NULL THEN
    SELECT ap.starts_at, ap.performer_staff_id INTO v_own_at, v_own_staff FROM public.appointments ap WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch AND ap.id = p_moving;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
    END IF;
    v_without := ARRAY[p_moving];
  END IF;

  -- a closed branch first: its services, rooms and people may be put away already, and none of that is the cause
  IF b.closed_at IS NOT NULL OR b.closes_on < p_date THEN
    RETURN jsonb_build_object('why', 'branch_ends');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branch_services bs WHERE bs.tenant_id = a.tenant_id AND bs.branch_id = p_branch AND bs.item_id = v.item_id) THEN
    RETURN jsonb_build_object('why', 'not_here');
  END IF;

  v_len := make_interval(mins => public.booking_minutes(v));

  WITH need AS MATERIALIZED (
    SELECT r.kind, r.code
      FROM public.service_resources r
     WHERE r.tenant_id = a.tenant_id AND r.version_id = v.id AND r.required
  ), things AS MATERIALIZED (
    SELECT r.kind, r.code, x.id
      FROM public.service_resources r
      JOIN public.rooms x ON x.tenant_id = r.tenant_id AND x.branch_id = p_branch AND x.kind = r.code AND x.is_active
     WHERE r.tenant_id = a.tenant_id AND r.version_id = v.id AND r.required AND r.kind = 'room'
    UNION ALL
    SELECT r.kind, r.code, x.id
      FROM public.service_resources r
      JOIN public.branch_devices x ON x.tenant_id = r.tenant_id AND x.branch_id = p_branch AND x.device_type = r.code AND x.is_active
     WHERE r.tenant_id = a.tenant_id AND r.version_id = v.id AND r.required AND r.kind = 'device'
  ), people AS MATERIALIZED ( -- who left is nobody here any more (roster_staff_at is a condition of staff_available too)
    SELECT s.id, m.effective_to AS leaves
      FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
     WHERE s.tenant_id = a.tenant_id AND (p_staff IS NULL OR s.id = p_staff)
       AND public.roster_staff_at(a.tenant_id, s.id, p_branch)
       AND public.booking_eligible(a.tenant_id, p_branch, v.id, v.category, s.id)
  ), grid0 AS MATERIALIZED (
    SELECT q.day, q.at, q.at + v_len AS until
      FROM (SELECT p_date AS day, make_interval(mins => i.n * 15)::time AS t, (p_date + make_interval(mins => i.n * 15)) AT TIME ZONE b.timezone AS at
              FROM generate_series(0, 95) i(n)) q
     WHERE EXISTS (SELECT 1 FROM public.branch_hours h WHERE h.tenant_id = a.tenant_id AND h.branch_id = p_branch AND h.weekday = extract(dow FROM q.day) AND h.opens <= q.t AND q.t < h.closes)
  ), open0 AS MATERIALIZED (
    SELECT g.day, g.at, g.until FROM grid0 g WHERE public.branch_is_open(p_branch, g.at, g.until)
  ), fits AS MATERIALIZED ( -- open0 without the closures: the visit fits into one opening time
    SELECT g.at, g.until FROM grid0 g
     WHERE EXISTS (SELECT 1 FROM public.branch_hours h WHERE h.tenant_id = a.tenant_id AND h.branch_id = p_branch AND h.weekday = extract(dow FROM g.day)
                      AND public.roster_instant(g.day, h.opens, b.timezone) <= g.at AND g.until <= public.roster_instant(g.day, h.closes, b.timezone))
  ), shut AS MATERIALIZED ( -- the coming starts that a closure of part of the day takes
    SELECT f.at, f.until, c.reason, c.from_time
      FROM fits f JOIN public.branch_closures c ON c.tenant_id = a.tenant_id AND c.branch_id = p_branch AND c.closed_on = p_date AND c.from_time IS NOT NULL
       AND public.roster_instant(c.closed_on, c.from_time, b.timezone) < f.until AND f.at < public.roster_instant(c.closed_on, c.until_time, b.timezone)
     WHERE f.at >= clock_timestamp()
  ), open AS MATERIALIZED (
    SELECT o.day, o.at, o.until FROM open0 o WHERE o.at >= clock_timestamp()
  ), busy AS MATERIALIZED (
    SELECT t.kind, t.resource_id, t.starts_at, t.ends_at
      FROM public.booking_taken(a.tenant_id, p_date::timestamp AT TIME ZONE b.timezone, (p_date + 2)::timestamp AT TIME ZONE b.timezone, v_without) t
  ), shifts AS MATERIALIZED (
    SELECT w.staff_id, w.shift_date AS day, public.roster_instant(w.shift_date, w.starts, b.timezone) AS a, public.roster_instant(w.shift_date, w.ends, b.timezone) AS z
      FROM public.staff_shifts w JOIN people p ON p.id = w.staff_id
     WHERE w.tenant_id = a.tenant_id AND w.branch_id = p_branch AND w.kind = 'work' AND w.shift_date = p_date
       AND (p.leaves IS NULL OR public.roster_instant(w.shift_date, w.starts, b.timezone) < p.leaves) -- a shift after the last working day is nobody's
  ), outs AS MATERIALIZED (
    SELECT o.kind, o.resource_id, o.starts_at AS a, coalesce(o.ended_at, o.ends_at, 'infinity') AS z
      FROM public.resource_outages o
     WHERE o.tenant_id = a.tenant_id AND coalesce(o.ended_at, 'infinity') > o.starts_at
       AND coalesce(o.ended_at, o.ends_at, 'infinity') > p_date::timestamp AT TIME ZONE b.timezone
    UNION ALL
    SELECT 'device', x.id, '-infinity', 'infinity'
      FROM public.branch_devices x
     WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch AND x.is_active
       AND x.device_type IN (SELECT r.code FROM need r WHERE r.kind = 'device')
       AND public.device_closed(a.tenant_id, x.id)
  ), shut_shift AS MATERIALIZED ( -- those of them that a shift covers
    SELECT k.reason, k.from_time FROM shut k WHERE EXISTS (SELECT 1 FROM shifts w WHERE w.a <= k.at AND k.until <= w.z)
  ), duty AS MATERIALIZED (
    SELECT o.day, o.at, o.until, p.id
      FROM open o CROSS JOIN people p
     WHERE EXISTS (SELECT 1 FROM shifts w WHERE w.staff_id = p.id AND w.day = o.day AND w.a <= o.at AND o.until <= w.z)
  ), able AS MATERIALIZED (
    SELECT d.day, d.at, d.until, d.id
      FROM duty d
     WHERE public.staff_available(d.id, p_branch, d.at, d.until)
  ), free AS MATERIALIZED (
    SELECT ab.day, ab.at, ab.until, ab.id
      FROM able ab
     WHERE NOT EXISTS (SELECT 1 FROM busy bs WHERE bs.kind = 'staff' AND bs.resource_id = ab.id AND bs.starts_at < ab.until AND ab.at < bs.ends_at)
  ), usable AS MATERIALIZED (
    SELECT o.at, o.until, t.kind, t.code, t.id
      FROM open o JOIN things t
        ON NOT EXISTS (SELECT 1 FROM outs u WHERE u.kind = t.kind AND u.resource_id = t.id AND u.a < o.until AND o.at < u.z)
  ), empty AS MATERIALIZED (
    SELECT u.at, u.kind, u.code, u.id
      FROM usable u
     WHERE NOT EXISTS (SELECT 1 FROM busy bs WHERE bs.kind = u.kind AND bs.resource_id = u.id AND bs.starts_at < u.until AND u.at < bs.ends_at)
  )
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM need n WHERE NOT EXISTS (SELECT 1 FROM things t WHERE t.kind = n.kind AND t.code = n.code)) THEN
      (SELECT jsonb_build_object('why', 'no_place', 'kind', n.kind, 'code', n.code)
         FROM need n WHERE NOT EXISTS (SELECT 1 FROM things t WHERE t.kind = n.kind AND t.code = n.code)
        ORDER BY n.kind, n.code LIMIT 1)
    WHEN NOT EXISTS (SELECT 1 FROM people) THEN
      jsonb_build_object('why', 'nobody_may', 'item', v.item_id)
    WHEN NOT EXISTS (SELECT 1 FROM public.branch_hours h WHERE h.tenant_id = a.tenant_id AND h.branch_id = p_branch) THEN
      jsonb_build_object('why', 'no_hours')
    WHEN NOT EXISTS (SELECT 1 FROM public.branch_hours h WHERE h.tenant_id = a.tenant_id AND h.branch_id = p_branch AND h.weekday = extract(dow FROM p_date)) THEN
      jsonb_build_object('why', 'closed_day')
    WHEN EXISTS (SELECT 1 FROM public.branch_closures c WHERE c.tenant_id = a.tenant_id AND c.branch_id = p_branch AND c.closed_on = p_date AND c.from_time IS NULL) THEN
      (SELECT jsonb_strip_nulls(jsonb_build_object('why', 'closure', 'note', c.reason))
         FROM public.branch_closures c
        WHERE c.tenant_id = a.tenant_id AND c.branch_id = p_branch AND c.closed_on = p_date AND c.from_time IS NULL
        ORDER BY c.id LIMIT 1)
    WHEN NOT EXISTS (SELECT 1 FROM open) AND EXISTS (SELECT 1 FROM shut) THEN
      jsonb_build_object('why', 'closure_part', 'minutes', public.booking_minutes(v),
        'note', (SELECT string_agg(r.reason, ', ' ORDER BY r.f, r.reason) FROM (SELECT k.reason, min(k.from_time) AS f FROM shut k GROUP BY k.reason) r))
    WHEN NOT EXISTS (SELECT 1 FROM fits) THEN
      jsonb_build_object('why', 'too_long', 'minutes', public.booking_minutes(v))
    WHEN NOT EXISTS (SELECT 1 FROM open) THEN
      jsonb_build_object('why', 'over')
    WHEN NOT EXISTS (SELECT 1 FROM shifts) THEN
      jsonb_build_object('why', 'nobody_on')
    WHEN NOT EXISTS (SELECT 1 FROM duty) AND EXISTS (SELECT 1 FROM shut_shift) THEN
      jsonb_build_object('why', 'closure_shift',
        'note', (SELECT string_agg(r.reason, ', ' ORDER BY r.f, r.reason) FROM (SELECT k.reason, min(k.from_time) AS f FROM shut_shift k GROUP BY k.reason) r))
    WHEN NOT EXISTS (SELECT 1 FROM duty) AND NOT EXISTS ( -- every shift has ended, or its last start for this visit has passed
      SELECT 1 FROM shifts w WHERE w.z > clock_timestamp() AND NOT EXISTS (SELECT 1 FROM fits f WHERE w.a <= f.at AND f.until <= w.z)) THEN
      jsonb_build_object('why', 'shift_over')
    WHEN NOT EXISTS (SELECT 1 FROM duty) THEN
      jsonb_build_object('why', 'shift_short')
    WHEN NOT EXISTS (SELECT 1 FROM able) THEN
      jsonb_build_object('why', 'away')
    WHEN EXISTS (SELECT 1 FROM need n WHERE NOT EXISTS (SELECT 1 FROM able ab JOIN usable u ON u.at = ab.at AND u.kind = n.kind AND u.code = n.code)) THEN
      (SELECT jsonb_build_object('why', 'place_out', 'kind', n.kind, 'code', n.code)
         FROM need n WHERE NOT EXISTS (SELECT 1 FROM able ab JOIN usable u ON u.at = ab.at AND u.kind = n.kind AND u.code = n.code)
        ORDER BY n.kind, n.code LIMIT 1)
    WHEN NOT EXISTS ( -- outages alone leave no hour with everything: not the bookings
      SELECT 1 FROM able ab WHERE NOT EXISTS (SELECT 1 FROM need n WHERE NOT EXISTS (SELECT 1 FROM usable u WHERE u.at = ab.at AND u.kind = n.kind AND u.code = n.code))) THEN
      jsonb_build_object('why', 'no_match')
    WHEN NOT EXISTS (SELECT 1 FROM free) THEN
      jsonb_build_object('why', 'staff_full')
    WHEN EXISTS (SELECT 1 FROM need n WHERE NOT EXISTS (SELECT 1 FROM free fr JOIN usable u ON u.at = fr.at AND u.kind = n.kind AND u.code = n.code)) THEN
      (SELECT jsonb_build_object('why', 'place_out_free', 'kind', n.kind, 'code', n.code)
         FROM need n WHERE NOT EXISTS (SELECT 1 FROM free fr JOIN usable u ON u.at = fr.at AND u.kind = n.kind AND u.code = n.code)
        ORDER BY n.kind, n.code LIMIT 1)
    WHEN EXISTS (SELECT 1 FROM need n WHERE NOT EXISTS (SELECT 1 FROM free fr JOIN empty em ON em.at = fr.at AND em.kind = n.kind AND em.code = n.code)) THEN
      (SELECT jsonb_build_object('why', 'place_full', 'kind', n.kind, 'code', n.code) || CASE WHEN EXISTS ( -- out: a part of those hours is lost to an outage
                SELECT 1 FROM free fr JOIN things t ON t.kind = n.kind AND t.code = n.code
                 WHERE NOT EXISTS (SELECT 1 FROM usable u WHERE u.at = fr.at AND u.kind = t.kind AND u.id = t.id)) THEN '{"out": true}'::jsonb ELSE '{}'::jsonb END
         FROM need n WHERE NOT EXISTS (SELECT 1 FROM free fr JOIN empty em ON em.at = fr.at AND em.kind = n.kind AND em.code = n.code)
        ORDER BY n.kind, n.code LIMIT 1)
    WHEN NOT EXISTS (
      SELECT 1 FROM (SELECT DISTINCT fr.at FROM free fr) fa
       WHERE NOT EXISTS (
         SELECT 1 FROM need n
          WHERE NOT EXISTS (SELECT 1 FROM empty em WHERE em.at = fa.at AND em.kind = n.kind AND em.code = n.code)
       )
    ) THEN
      jsonb_build_object('why', 'no_match')
    WHEN p_moving IS NOT NULL AND NOT EXISTS ( -- appointment_move_slots never offers the own hour with the own performer
      SELECT 1 FROM free fr
       WHERE (fr.at, fr.id) IS DISTINCT FROM (v_own_at, v_own_staff)
         AND NOT EXISTS (SELECT 1 FROM need n WHERE NOT EXISTS (SELECT 1 FROM empty em WHERE em.at = fr.at AND em.kind = n.kind AND em.code = n.code))
    ) THEN
      jsonb_build_object('why', 'only_own')
    ELSE NULL
  END INTO v_out;

  RETURN v_out;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_none_why(uuid, uuid, date, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.booking_none_why(uuid, uuid, date, uuid, uuid) TO clinic_app;
