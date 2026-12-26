-- 0389_report_wait_use: g-lead
-- Laporan Operasional, need 9 of 24 December: two draft figures of the KPI dictionary. K28: minutes from check-in to the first care (the examination is opened or a
-- treatment starts). K29: booked minutes against open minutes per room and per device. Readers like report_k24 (dashboard_actor, facts only, no patient).
-- K29 booked: the appointment stands (booked, confirmed) and holds the room, or the patient came. visit_close releases the reservation of a finished visit, so for an
-- arrived appointment the newest interval counts whether it is held or not; a late arrival leaves its first interval behind, which does not count. No-show and cancelled do not count.
-- K29 open: the weekly hours in force now less the closures of the day, from the day the room or device was registered (or first booked, when that is earlier).
-- Expand only: two functions. Rollback: the older image does not call them.
CREATE FUNCTION public.report_k28(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','finance','auditor'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN (
    WITH v AS (
      SELECT x.id, x.branch_id, x.checked_in_at, (x.checked_in_at AT TIME ZONE b.timezone)::date AS day,
             least((SELECT e.created_at FROM public.examinations e WHERE e.tenant_id = x.tenant_id AND e.visit_id = x.id),
                   (SELECT min(t.started_at) FROM public.treatment_executions t WHERE t.tenant_id = x.tenant_id AND t.visit_id = x.id)) AS care_at
        FROM public.visits x JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id
       WHERE x.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR x.branch_id = a.branch_id)
         AND x.checked_in_at >= (p_from::timestamp AT TIME ZONE b.timezone) AND x.checked_in_at < ((p_to + 1)::timestamp AT TIME ZONE b.timezone))
    SELECT jsonb_build_object('kpi', 'k28', 'from', p_from, 'to', p_to, 'branch_id', a.branch_id, 'as_of', clock_timestamp(),
      'visits', coalesce(jsonb_agg(jsonb_build_object('branch_id', v.branch_id, 'day', v.day, 'checked_in_at', v.checked_in_at, 'care_at', v.care_at) ORDER BY v.checked_in_at, v.id), '[]'::jsonb))
      FROM v);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.report_k28(date, date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.report_k28(date, date, uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.report_k29(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','finance','auditor'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN (
    WITH br AS (SELECT b.id, b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR b.id = a.branch_id)),
    res AS (
      SELECT 'room'::text AS kind, r.id, r.branch_id, r.name AS label, NULL::text AS device_type, r.created_at FROM public.rooms r WHERE r.tenant_id = a.tenant_id AND r.is_active
      UNION ALL
      SELECT 'device', d.id, d.branch_id, d.label, d.device_type, d.created_at FROM public.branch_devices d WHERE d.tenant_id = a.tenant_id AND d.is_active),
    ap AS (
      SELECT p.id, p.state FROM public.appointments p JOIN br ON br.id = p.branch_id
       WHERE p.tenant_id = a.tenant_id AND p.state IN ('booked','confirmed','arrived')
         AND p.starts_at >= (p_from::timestamp AT TIME ZONE br.timezone) AND p.starts_at < ((p_to + 1)::timestamp AT TIME ZONE br.timezone)),
    used AS (
      SELECT q.kind, q.resource_id, (sum(extract(epoch FROM q.ends_at - q.starts_at)) / 60)::bigint AS minutes, min(q.starts_at) AS first_at
        FROM (SELECT DISTINCT r.appointment_id, r.kind, r.resource_id, r.starts_at, r.ends_at
                FROM ap JOIN public.resource_reservations r ON r.tenant_id = a.tenant_id AND r.appointment_id = ap.id AND r.kind IN ('room','device')
               WHERE r.active OR (ap.state = 'arrived' AND r.starts_at = (SELECT n.starts_at FROM public.resource_reservations n
                      WHERE n.tenant_id = a.tenant_id AND n.appointment_id = ap.id ORDER BY n.id DESC LIMIT 1))) q
       GROUP BY q.kind, q.resource_id),
    days AS (
      SELECT br.id AS branch_id, br.timezone, g.d::date AS day,
             coalesce((SELECT range_agg(tstzrange(public.roster_instant(g.d::date, h.opens, br.timezone), public.roster_instant(g.d::date, h.closes, br.timezone), '[)'))
                         FROM public.branch_hours h WHERE h.tenant_id = a.tenant_id AND h.branch_id = br.id AND h.weekday = extract(dow FROM g.d)), '{}'::tstzmultirange)
           - coalesce((SELECT range_agg(CASE WHEN c.from_time IS NULL THEN tstzrange(g.d::date::timestamp AT TIME ZONE br.timezone, (g.d::date + 1)::timestamp AT TIME ZONE br.timezone, '[)')
                                             ELSE tstzrange(public.roster_instant(g.d::date, c.from_time, br.timezone), public.roster_instant(g.d::date, c.until_time, br.timezone), '[)') END)
                         FROM public.branch_closures c WHERE c.tenant_id = a.tenant_id AND c.branch_id = br.id AND c.closed_on = g.d::date), '{}'::tstzmultirange) AS open
        FROM br CROSS JOIN generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') AS g(d)),
    mins AS (SELECT x.branch_id, x.timezone, x.day, coalesce((SELECT sum(extract(epoch FROM upper(u.r) - lower(u.r))) / 60 FROM unnest(x.open) AS u(r)), 0) AS minutes FROM days x)
    SELECT jsonb_build_object('kpi', 'k29', 'from', p_from, 'to', p_to, 'branch_id', a.branch_id, 'as_of', clock_timestamp(),
      'resources', coalesce(jsonb_agg(jsonb_build_object('kind', s.kind, 'id', s.id, 'branch_id', s.branch_id, 'label', s.label, 'device_type', s.device_type, 'booked', coalesce(u.minutes, 0),
        'open', (SELECT coalesce(sum(m.minutes), 0)::bigint FROM mins m
                  WHERE m.branch_id = s.branch_id AND m.day >= (least(s.created_at, coalesce(u.first_at, s.created_at)) AT TIME ZONE m.timezone)::date))
        ORDER BY s.branch_id, s.kind DESC, s.label, s.id), '[]'::jsonb))
      FROM res s JOIN br ON br.id = s.branch_id LEFT JOIN used u ON u.kind = s.kind AND u.resource_id = s.id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.report_k29(date, date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.report_k29(date, date, uuid) TO clinic_app;
