-- 0624_room_waits_not_taken: r-check-care
-- treatment_waits says what a visit still waits for by its best treatment that has not begun (0473). A treatment the patient did not take on the paid bill now stands behind
-- the ones that were taken, as a refused one did: only when nothing else is left does it speak for the visit, and the list then calls nobody in for it.
-- The body of 0473 with one other ORDER BY; same roles, same rows, nothing stored. The rule is that of the room page (record-text.ts withChoice, "not_chosen").
CREATE OR REPLACE FUNCTION public.treatment_waits() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_tz text;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','nurse','therapist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not use the treatment room' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot serve visits now' USING ERRCODE = '42501';
  END IF;
  IF NOT public.treatment_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT x.timezone INTO v_tz FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = a.branch_id;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('visit_id', v.id, 'waits', to_jsonb(w.waits)) ORDER BY v.checked_in_at, v.id)
      FROM public.visits v
      CROSS JOIN LATERAL (
        SELECT i.waits FROM (
          SELECT t.id, t.stage, public.treatment_item_blockers(v, t.id) AS waits
            FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
           WHERE t.tenant_id = v.tenant_id AND t.removed_at IS NULL AND c.state = 'active'
             AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))
             AND public.treatment_item_listed(v, t.id) AND EXISTS (SELECT 1 FROM public.catalog_versions sv JOIN public.catalog_items si ON si.tenant_id = sv.tenant_id AND si.id = sv.item_id AND si.kind = 'service' WHERE sv.tenant_id = t.tenant_id AND sv.id = t.catalog_version_id)
             AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id)) i
         ORDER BY ('consent_refused' = ANY (i.waits) OR 'payment_unpaid' = ANY (i.waits) AND v.payment = 'done' AND v.selection = 'done'), cardinality(i.waits), i.stage, i.id LIMIT 1) w
     WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.closed_at IS NULL
       AND (v.checked_in_at AT TIME ZONE v_tz)::date = (clock_timestamp() AT TIME ZONE v_tz)::date), '[]'::jsonb);
END
$$;
