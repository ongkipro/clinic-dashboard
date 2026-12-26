-- 0323_doctor_schedule: q-market
-- Jadwal Dokter (q-market-1): when and at which branch a doctor practises, for the roles that answer the patient and have no Jadwal Staf. One new
-- reader over the shifts that exist; no table, nothing replaced. Rollback: the older image never calls it.

-- The next 14 days of every branch (each in its own zone), the doctors posted there and their shifts. A day of leave and a day after the last working
-- day carry no shift, so the answer never says that somebody is away or leaves, and why stays in Jadwal Staf (0060). `rostered`: the days for
-- which the branch entered anybody's hours; without any, "not entered yet" is the honest answer. `book`: booking_branch lets this role book there.
CREATE FUNCTION public.doctor_schedule() RETURNS jsonb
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
         AND NOT EXISTS (SELECT 1 FROM public.staff_leave l WHERE l.tenant_id = a.tenant_id AND l.branch_id = x.branch_id AND l.staff_id = x.staff_id
                            AND l.cancelled_at IS NULL AND x.shift_date BETWEEN l.from_date AND l.to_date)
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
REVOKE ALL ON FUNCTION public.doctor_schedule() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.doctor_schedule() TO clinic_app;
