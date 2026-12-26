-- 0607_photo_treatments_of_today: u-check-build-rest. A photo of a visit could be marked with a treatment that was done on an earlier visit: a plan goes on over several visits (0499), so
-- the choice held the same name twice, the done one and the one of today. The list is now the one of Ruang Tindakan (treatment_item_listed, 0601); what was done on this visit stays.
CREATE OR REPLACE FUNCTION public.media_visit(p_visit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_tenant uuid := public.media_reader();
  v public.visits;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = v_tenant AND x.id = p_visit;
  IF NOT FOUND OR NOT public.media_readable(v_tenant, v.branch_id, 'photo') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('areas', CASE WHEN public.app_role_in(ARRAY['doctor','nurse']) THEN '["face","body","intimate"]'::jsonb
      WHEN public.app_role_in(ARRAY['bc','therapist']) THEN CASE WHEN public.consent_rule_on(v_tenant, v.branch_id, 'bc_body_photos') THEN '["face","body"]'::jsonb ELSE '["face"]'::jsonb END ELSE '[]'::jsonb END,
    'treatments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'name', q.name, 'state', q.state,
      'before', (SELECT count(*) FROM public.clinical_media m WHERE m.tenant_id = v_tenant AND m.visit_id = v.id AND m.plan_item_id = q.id AND m.moment = 'before' AND m.removed_at IS NULL),
      'after', (SELECT count(*) FROM public.clinical_media m WHERE m.tenant_id = v_tenant AND m.visit_id = v.id AND m.plan_item_id = q.id AND m.moment = 'after' AND m.removed_at IS NULL)) ORDER BY q.stage, q.created_at, q.id)
    FROM (SELECT t.id, t.stage, t.created_at, cv.name,
                 CASE WHEN EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v_tenant AND e.visit_id = v.id AND e.plan_item_id = t.id AND e.state <> 'finished') THEN 'running'
                      WHEN EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v_tenant AND e.visit_id = v.id AND e.plan_item_id = t.id) THEN 'done' ELSE 'waiting' END AS state
            FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
            JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
           WHERE t.tenant_id = v_tenant AND it.kind = 'service' AND c.patient_id = ANY (public.patient_cluster(v_tenant, public.patient_canonical(v_tenant, v.patient_id)))
             AND (EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v_tenant AND e.visit_id = v.id AND e.plan_item_id = t.id)
                  OR v.closed_at IS NULL AND c.state = 'active' AND t.removed_at IS NULL AND public.treatment_item_listed(v, t.id))) q), '[]'::jsonb));
END
$function$;
