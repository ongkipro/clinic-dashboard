-- 0396_device_state_routine_skip: x-b-management
-- Repairs after the outside review of 0367 and 0372 (24 December). Newest bodies before: 0367, 0321 (booking_resources_down), 0372. Owner, grants and answers stay; no table
-- changes. Expand only. Rollback: the older image calls the same functions.

-- A correction written in the afternoon says what was seen in the morning (logbook_first_at, 0227): it no longer stands after a breakdown or a repair in between.
CREATE OR REPLACE FUNCTION public.device_is_down(p_tenant uuid, p_device uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH x AS (
    SELECT e.id, e.performed_on, e.result FROM public.logbook_entries e
     WHERE e.tenant_id = p_tenant AND e.device_id = p_device AND e.kind IN ('calibration','maintenance')
       AND NOT EXISTS (SELECT 1 FROM public.logbook_entries c WHERE c.tenant_id = e.tenant_id AND c.corrects = e.id))
  SELECT coalesce((SELECT x.result FROM x WHERE x.performed_on = (SELECT max(y.performed_on) FROM x y)
                    ORDER BY public.logbook_first_at(p_tenant, x.id) DESC, x.id DESC LIMIT 1) = 'out_of_service', false)
$$;--> statement-breakpoint

-- Janji Terdampak asks the same function, so a device has one state everywhere.
CREATE OR REPLACE FUNCTION public.booking_resources_down(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not book' USING ERRCODE = '42501';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  RETURN coalesce((
    WITH down AS (
      SELECT 'room' AS kind, x.id, x.name, 'inactive' AS cause FROM public.rooms x
       WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch AND NOT x.is_active
      UNION ALL
      SELECT 'device', x.id, x.label, CASE WHEN x.is_active THEN 'out_of_service' ELSE 'inactive' END FROM public.branch_devices x
       WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch
         AND (NOT x.is_active OR public.device_is_down(x.tenant_id, x.id))
      UNION ALL
      SELECT 'staff', x.id, x.display_name, 'left' FROM public.staff x WHERE x.tenant_id = a.tenant_id
    ), held AS (
      SELECT w.kind, w.id, w.name, w.cause, count(*)::int AS n, min(ap.starts_at) AS first_at, max(ap.starts_at) AS last_at
        FROM down w
        JOIN public.resource_reservations r ON r.tenant_id = a.tenant_id AND r.branch_id = p_branch AND r.kind = w.kind AND r.resource_id = w.id AND r.active
        JOIN public.appointments ap ON ap.tenant_id = r.tenant_id AND ap.branch_id = r.branch_id AND ap.id = r.appointment_id
       WHERE public.appointment_live(ap) AND ap.ends_at > clock_timestamp()
         AND (w.kind <> 'staff' OR NOT public.appointment_staffed(ap, NULL, NULL))
       GROUP BY w.kind, w.id, w.name, w.cause
    )
    SELECT jsonb_agg(jsonb_build_object('kind', x.kind, 'id', x.id, 'name', x.name, 'cause', x.cause, 'count', x.n, 'first_at', x.first_at, 'last_at', x.last_at)
                     ORDER BY x.first_at, x.name) FROM held x), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- Every open report is shown, however many (closing asks for all of them); who repaired it is what the logbook says after a correction.
CREATE OR REPLACE FUNCTION public.device_card_get(p_device uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_reader(ARRAY['doctor','nurse','therapist','manager','facility_head','owner','admin_pusat','auditor','pharmacist']);
  v_branch uuid;
  v_today date;
BEGIN
  SELECT d.branch_id INTO v_branch FROM public.branch_devices d WHERE d.tenant_id = a.tenant_id AND d.id = p_device;
  IF v_branch IS NULL OR NOT public.logbook_readable(a.tenant_id, v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: device not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := public.safety_today(a.tenant_id, v_branch);
  RETURN jsonb_build_object('role', a.role, 'today', v_today, 'can_report', a.branch_id = v_branch AND a.role IN ('doctor','nurse','therapist','manager'),
    'can_edit', a.branch_id = v_branch AND a.role = 'manager', 'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch),
    'device', public.device_card_json(a.tenant_id, p_device, v_today),
    'reports', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', r.id, 'usable', r.usable, 'problem', r.problem, 'reported_name', s.display_name, 'reported_as', r.reported_as,
                  'reported_at', r.reported_at, 'closed_at', r.closed_at, 'closed_name', (SELECT c.display_name FROM public.staff c WHERE c.tenant_id = r.tenant_id AND c.id = r.closed_by),
                  'closed_as', r.closed_as, 'repaired_by', (
                    WITH RECURSIVE e AS (SELECT l.id, l.performer_name FROM public.logbook_entries l WHERE l.tenant_id = r.tenant_id AND l.id = r.closed_entry_id
                      UNION ALL SELECT l.id, l.performer_name FROM e JOIN public.logbook_entries l ON l.tenant_id = r.tenant_id AND l.corrects = e.id)
                    SELECT e.performer_name FROM e WHERE NOT EXISTS (SELECT 1 FROM public.logbook_entries c WHERE c.tenant_id = r.tenant_id AND c.corrects = e.id) LIMIT 1)))
                  ORDER BY r.closed_at IS NOT NULL, r.reported_at DESC, r.id DESC)
                FROM (SELECT * FROM public.device_reports y WHERE y.tenant_id = a.tenant_id AND y.device_id = p_device ORDER BY y.closed_at IS NOT NULL, y.reported_at DESC, y.id DESC
                       LIMIT greatest(50, (SELECT count(*) FROM public.device_reports o WHERE o.tenant_id = a.tenant_id AND o.device_id = p_device AND o.closed_at IS NULL))) r
                JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.reported_by), '[]'::jsonb),
    'entries', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', e.id, 'kind', e.kind, 'performed_on', e.performed_on, 'result', e.result, 'performer_name', e.performer_name,
                  'certificate_no', e.certificate_no, 'note', e.note, 'corrected', EXISTS (SELECT 1 FROM public.logbook_entries c WHERE c.tenant_id = e.tenant_id AND c.corrects = e.id),
                  'recorded_name', s.display_name, 'recorded_as', e.recorded_as)) ORDER BY e.performed_on DESC, e.recorded_at DESC, e.id DESC)
                FROM (SELECT * FROM public.logbook_entries y WHERE y.tenant_id = a.tenant_id AND y.device_id = p_device AND y.kind IN ('calibration','maintenance')
                       ORDER BY y.performed_on DESC, y.recorded_at DESC, y.id DESC LIMIT 50) e
                JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = e.recorded_by), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- A month that Uang Keluar 30 Hari counts can be marked without a cost at once, for instance when its bill is already recorded as an invoice; booking it still waits until
-- seven days before the due day.
CREATE OR REPLACE FUNCTION public.routine_month_take(p_tenant uuid, p_branch uuid, p_cost uuid, p_month text) RETURNS smallint
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.routine_costs;
  v_today date := public.safety_today(p_tenant, p_branch);
BEGIN
  SELECT x.* INTO c FROM public.routine_costs x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.id = p_cost FOR UPDATE;
  IF c.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: routine cost not found' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(p_month, '') !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' OR p_month < c.first_month OR p_month > c.last_month THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: month' USING ERRCODE = '22023';
  END IF;
  IF public.routine_due_on(p_month, c.day_of_month) > v_today + 30 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: month_early' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.routine_open_months(p_tenant, c.id, v_today + 30) m WHERE m.month = p_month) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: month_done' USING ERRCODE = '55000';
  END IF;
  RETURN (SELECT count(*) + 1 FROM public.routine_cost_months x WHERE x.tenant_id = p_tenant AND x.cost_id = c.id AND x.month = p_month);
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.routine_cost_confirm(p_key text, p_branch uuid, p_cost uuid, p_month text, p jsonb, p_receipt bytea DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.payables_actor(ARRAY['owner','finance','manager'], p_branch);
  v_expense uuid;
  v_attempt smallint;
BEGIN
  SELECT x.expense_id INTO v_expense FROM public.routine_cost_months x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_expense IS NOT NULL THEN
    RETURN v_expense;
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p ? 'category_id' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: expense' USING ERRCODE = '22023';
  END IF;
  v_attempt := public.routine_month_take(a.tenant_id, a.branch_id, p_cost, p_month);
  IF public.routine_due_on(p_month, (SELECT c.day_of_month FROM public.routine_costs c WHERE c.tenant_id = a.tenant_id AND c.id = p_cost)) > public.safety_today(a.tenant_id, a.branch_id) + 7 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: month_early' USING ERRCODE = '22023';
  END IF;
  v_expense := public.expense_record(encode(sha256(convert_to('routine:' || p_key, 'UTF8')), 'hex'), a.branch_id,
    p || jsonb_build_object('category_id', (SELECT c.category_id FROM public.routine_costs c WHERE c.tenant_id = a.tenant_id AND c.id = p_cost)), p_receipt);
  INSERT INTO public.routine_cost_months (tenant_id, cost_id, month, attempt, expense_id, command_key, recorded_by, recorded_as)
  VALUES (a.tenant_id, p_cost, p_month, v_attempt, v_expense, p_key, a.staff_id, a.role);
  RETURN v_expense;
END
$$;
