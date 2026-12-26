-- 0596_patient_open_complaint (r-patient): AU-front-5. Who works on the open complaint of a patient, for the first tab of the profile.
-- Reads only, expand-only: one new function. Nothing is replaced, no row is written.
-- Rollback: the older image does not call it.

-- The open complaint of one patient on the profile: NULL when there is none; `id` when this person may open it (complaint_open_marks, 0494); `work` (who handles it, until when)
-- only for whoever reads its content (complaint_sees, 0257). Never the kind or a word of it, so nothing is written to the log.
CREATE FUNCTION public.patient_open_complaint(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  m record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT * INTO m FROM public.complaint_open_marks(ARRAY[p_patient]);
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object('id', m.open_id, 'work', (
    SELECT jsonb_build_object('by', s.display_name, 'due', t.due_at) FROM public.complaint_tasks t LEFT JOIN public.staff s ON s.tenant_id = t.tenant_id AND s.id = t.assigned_to
     WHERE t.tenant_id = a.tenant_id AND t.id = m.open_id AND public.complaint_sees(a.role, t)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_open_complaint(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_open_complaint(uuid) TO clinic_app;
