-- 0281_control_record_repairs: c-care-3 (repairs)
-- 1. control_request_close took the row of the request before the tenant lock, control_requests_booked (0280) the other way round: the room withdrawing a request
--    while the front desk booked it ended in a deadlock. Now the lock comes first in both.
-- 2. The treatment record left out bulk material, so a treatment that used only that read "Tidak ada bahan yang dicatat". It stands there as an estimate without a batch,
--    as in the clinic export (0280). Notes signed before keep the content they were signed with.
-- Replaced from their last bodies: control_request_close (0238), treatment_record_json (0255). Expand only; no row is changed.

CREATE OR REPLACE FUNCTION public.control_request_close(p_request uuid, p_outcome text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  c public.control_visit_requests;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock(); -- 0281: the tenant lock before the row, as the booking; the same checks as approval_actor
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

CREATE OR REPLACE FUNCTION public.treatment_record_json(e public.treatment_executions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('execution_id', e.id, 'visit_id', e.visit_id, 'plan_item_id', e.plan_item_id, 'name', cv.name, 'started_at', e.started_at, 'finished_at', e.finished_at,
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = e.tenant_id AND b.id = e.branch_id), 'outcome', e.outcome, 'stop_reason', e.stop_reason,
    'room', (SELECT r.name FROM public.rooms r WHERE r.tenant_id = e.tenant_id AND r.id = e.room_id),
    'performer', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = public.treatment_performer_of(e.tenant_id, e.id)),
    'assistant', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.assisting_staff_id),
    'supervisor', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.supervisor_staff_id),
    'materials', coalesce((SELECT jsonb_agg(jsonb_build_object('name', lb.name, 'unit', si.unit, 'amount', g.consumed, 'batch_no', b.batch_no, 'expiry', g.expiry) ORDER BY lb.name, g.expiry, b.batch_no, g.batch_id)
        FROM public.treatment_requests(e) q CROSS JOIN LATERAL public.material_batch_ledger(q.tenant_id, q.id) g
        JOIN public.stock_batches b ON b.tenant_id = q.tenant_id AND b.id = g.batch_id JOIN public.stock_items si ON si.tenant_id = b.tenant_id AND si.id = b.item_id
        CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb WHERE g.consumed > 0), '[]'::jsonb)
      -- 0281: bulk material is written down as an estimate and has no batch
      || coalesce((SELECT jsonb_agg(jsonb_build_object('name', lb.name, 'unit', si.unit, 'amount', ml.quantity, 'batch_no', NULL, 'expiry', NULL, 'estimated', true) ORDER BY lb.name, ml.id)
        FROM public.treatment_requests(e) q JOIN public.material_consumption_lines ml ON ml.tenant_id = q.tenant_id AND ml.request_id = q.id AND ml.estimated AND ml.quantity > 0
        JOIN public.stock_items si ON si.tenant_id = ml.tenant_id AND si.id = ml.item_id
        CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb), '[]'::jsonb),
    'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('device', d.label, 'area', l.area, 'settings', l.settings) ORDER BY l.recorded_at, l.id)
        FROM public.treatment_device_lines l JOIN public.branch_devices d ON d.tenant_id = l.tenant_id AND d.id = l.device_id
       WHERE l.tenant_id = e.tenant_id AND l.execution_id = e.id AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)), '[]'::jsonb))
    || coalesce((SELECT jsonb_build_object('performer_change', jsonb_build_object('from', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.from_staff_id), 'reason', c.reason,
                          'signed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.signed_by), 'signed_as', c.signed_as, 'signed_at', c.signed_at))
                   FROM public.treatment_performer_corrections c WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id ORDER BY c.seq DESC LIMIT 1), '{}'::jsonb) -- 0255
    FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
   WHERE t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_record_json(public.treatment_executions) FROM PUBLIC;
