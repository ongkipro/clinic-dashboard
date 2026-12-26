-- room_last_sessions: wclini (CF-1, PR-14, CLIN-013). Expand only, readers only. Widens who reads clinical history: REVIEW_REQUIRED.
-- Sesi Lalu and Instruksi Dokter in the treatment room. The doctor, nurse or therapist who has the OPEN visit of a patient at the active branch reads
--   items[].orders   : what the doctor signed about this plan item: dose, note of the item, plan note; nothing before the signature
--   items[].sessions : the last three finished treatments of the same service or the same kind, at every branch of the clinic, as treatment_record_json
--                      with the signed notes only
--   recent           : the last three finished treatments of any kind (for the doctor before a plan exists)
--   skin             : the newest signed Fitzpatrick type, with its day and doctor
-- A closed visit, another branch's visit, another role and another clinic get ERR_NOT_FOUND or ERR_FORBIDDEN as before; every read is audited.
-- Rollback: the older image never calls it.
CREATE FUNCTION public.patient_skin_type(p_tenant uuid, p_people uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('value', r.content -> 'template_values' ->> 'fitzpatrick', 'signed_at', e.signed_at, 'doctor', s.display_name,
           'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = e.tenant_id AND b.id = e.branch_id))
    FROM public.examinations e CROSS JOIN LATERAL public.record_current(e.tenant_id, e.id) r JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = e.author_id
   WHERE e.tenant_id = p_tenant AND e.patient_id = ANY (p_people) AND e.state = 'signed' AND r.content -> 'template_values' ->> 'fitzpatrick' IN ('I','II','III','IV','V','VI')
   ORDER BY e.signed_at DESC, e.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_skin_type(uuid, uuid[]) FROM PUBLIC;--> statement-breakpoint

-- One earlier treatment as the room reads it: the record, its branch, and of its notes only what somebody signed.
CREATE FUNCTION public.treatment_session_json(e public.treatment_executions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.treatment_record_json(e) || jsonb_build_object(
    'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = e.tenant_id AND b.id = e.branch_id),
    'asked', e.finished_at >= public.treatment_notes_from(),
    'notes', coalesce((SELECT jsonb_agg(n.j ORDER BY n.i) FROM jsonb_array_elements(public.treatment_notes_json(e.tenant_id, e.id)) WITH ORDINALITY n(j, i) WHERE n.j ->> 'signed_at' IS NOT NULL), '[]'::jsonb))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_session_json(public.treatment_executions) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.treatment_last_sessions(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  v_people uuid[];
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR v.closed_at IS NOT NULL OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: open visit not found' USING ERRCODE = 'P0002';
  END IF;
  v_people := public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id));
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'last_sessions_viewed');
  RETURN jsonb_build_object('skin', public.patient_skin_type(v.tenant_id, v_people),
    'recent', coalesce((SELECT jsonb_agg(public.treatment_session_json(x.e) ORDER BY (x.e).finished_at DESC, (x.e).id DESC)
      FROM (SELECT e FROM public.treatment_executions e JOIN public.visits o ON o.tenant_id = e.tenant_id AND o.id = e.visit_id
             WHERE e.tenant_id = v.tenant_id AND e.state = 'finished' AND e.visit_id <> v.id AND o.patient_id = ANY (v_people) ORDER BY e.finished_at DESC, e.id DESC LIMIT 3) x), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id,
        -- what the doctor signed: the examination that planned the item, and the one of this visit when it is another
        'orders', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('visit_here', x.visit_id = v.id, 'signed_at', x.signed_at, 'doctor', s.display_name, 'plan_note', nullif(btrim(r.content ->> 'plan_note'), ''),
              'dose_micro', CASE WHEN x.id = t.examination_id THEN t.dose_micro END, 'dose_unit', CASE WHEN x.id = t.examination_id THEN t.dose_unit END,
              'note', CASE WHEN x.id = t.examination_id THEN nullif(btrim(t.note), '') END)) ORDER BY x.signed_at DESC)
            FROM public.examinations x CROSS JOIN LATERAL public.record_current(x.tenant_id, x.id) r JOIN public.staff s ON s.tenant_id = x.tenant_id AND s.id = x.author_id
           WHERE x.tenant_id = v.tenant_id AND x.state = 'signed' AND (x.id = t.examination_id OR x.visit_id = v.id)), '[]'::jsonb),
        'sessions', coalesce((SELECT jsonb_agg(public.treatment_session_json(q.e) || jsonb_build_object('same_service', q.same) ORDER BY (q.e).finished_at DESC, (q.e).id DESC)
            FROM (SELECT e, ov.item_id = cv.item_id AS same FROM public.treatment_executions e JOIN public.visits o ON o.tenant_id = e.tenant_id AND o.id = e.visit_id
                    JOIN public.plan_items ot ON ot.tenant_id = e.tenant_id AND ot.id = e.plan_item_id JOIN public.catalog_versions ov ON ov.tenant_id = ot.tenant_id AND ov.id = ot.catalog_version_id
                   WHERE e.tenant_id = v.tenant_id AND e.state = 'finished' AND e.visit_id <> v.id AND o.patient_id = ANY (v_people) AND (ov.item_id = cv.item_id OR ov.category = cv.category)
                   ORDER BY e.finished_at DESC, e.id DESC LIMIT 3) q), '[]'::jsonb)) ORDER BY t.stage, t.id)
      FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
      JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
     WHERE t.tenant_id = v.tenant_id AND ci.kind = 'service' AND (t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY (v_people)
           OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_last_sessions(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_last_sessions(uuid) TO clinic_app;
