-- 0292_control_when_booked: d-clinic
-- The room and the aftercare print name the appointment that was made for a control visit; until now they said the front desk would still call.
-- treatment_record (from 0265_commission_earned_repairs.sql). New: control.starts_at, the time of the appointment that still stands; null otherwise.
CREATE OR REPLACE FUNCTION public.treatment_record(p_visit uuid) RETURNS jsonb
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
    'items', coalesce((SELECT jsonb_agg(public.treatment_record_json(e) || jsonb_build_object('notes', public.treatment_notes_json(e.tenant_id, e.id), 'asked', e.finished_at >= public.treatment_notes_from(),
        'may', CASE WHEN a.staff_id = public.treatment_performer_of(e.tenant_id, e.id) THEN CASE WHEN n.id IS NULL THEN 'sign' WHEN public.treatment_note_open(e.tenant_id, e.id) THEN 'correct' ELSE 'add' END
                    WHEN n.id IS NULL AND a.staff_id IN (e.assisting_staff_id, e.finished_by) THEN 'write' END,
        'aftercare', CASE WHEN e.counted THEN nullif(btrim(coalesce(cv.aftercare_text, '')), '') END,
        'control', (SELECT jsonb_build_object('id', c.id, 'wanted_on', c.wanted_on, 'outcome', c.outcome, 'by_room', c.closed_as IN ('doctor','nurse','therapist'), 'starts_at', (
                        WITH RECURSIVE moved(id, state, starts_at, rescheduled_to) AS ( -- the booked appointment and the ones it was moved to
                          SELECT ap.id, ap.state, ap.starts_at, ap.rescheduled_to FROM public.appointments ap WHERE ap.tenant_id = c.tenant_id AND ap.id = c.appointment_id
                          UNION
                          SELECT ap.id, ap.state, ap.starts_at, ap.rescheduled_to FROM moved JOIN public.appointments ap ON ap.tenant_id = c.tenant_id AND ap.id = moved.rescheduled_to)
                        SELECT moved.starts_at FROM moved WHERE moved.state IN ('booked','confirmed') LIMIT 1)) FROM public.control_visit_requests c
                     WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id ORDER BY c.asked_at DESC, c.id DESC LIMIT 1)) ORDER BY e.finished_at, e.id)
        FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        LEFT JOIN public.treatment_notes n ON n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.version = 1 AND n.signed_at IS NOT NULL
       WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished'), '[]'::jsonb));
END
$$;
