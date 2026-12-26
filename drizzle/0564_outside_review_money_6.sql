-- 0564_outside_review_money_6: emoney
-- What the reading of 0549 proved (REVIEW-e-money.md of the working notes, packet r9). The body starts from 0549; shape and grants stay.
-- treatment_unit_services: a treatment refused or free before the bill has no unit on it, and a unit that is not short is not asked for.
CREATE OR REPLACE FUNCTION public.treatment_unit_services(p_tenant uuid, p_visit uuid) RETURNS TABLE(selection_item_id uuid, service uuid)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $function$
#variable_conflict use_column
DECLARE
  b public.invoices;
BEGIN
  SELECT i.* INTO b FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND public.invoice_is_choice(i.tenant_id, i.id)
   ORDER BY i.issued_at, i.id LIMIT 1;
  IF b.id IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
  WITH i AS MATERIALIZED ( -- n: the changed ones, counted
    SELECT x.*, CASE WHEN x.billed <> x.chosen THEN row_number() OVER (PARTITION BY x.billed <> x.chosen ORDER BY x.id) END::integer AS n
      FROM (SELECT si.id, ceil(si.quantity) AS units, cv.item_id AS chosen,
                   CASE WHEN t.removed_by_request_id IS NULL THEN cv.item_id ELSE public.plan_item_service_at(p_tenant, t.id, b.issued_at) END AS billed,
                   -- no session of the billed service can pay it: changed again since, or done here without one
                   t.removed_by_request_id IS NOT NULL AND (public.plan_item_service_now(p_tenant, t.id) <> public.plan_item_service_at(p_tenant, t.id, b.issued_at)
                     OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND si.plan_item_id = ANY ((public.treatment_item_chain(p_tenant, e.plan_item_id)).items))) AS no_session
              FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
              LEFT JOIN public.plan_items t ON t.tenant_id = si.tenant_id AND t.id = si.plan_item_id
             WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service'
               -- refused or free before the bill: it holds no unit for them; after it their unit is no other's
               AND NOT (public.selection_item_dropped(si) AND EXISTS (SELECT 1 FROM public.procedure_consents k JOIN public.procedure_consent_items c ON c.tenant_id = k.tenant_id AND c.consent_id = k.id
                                                                       WHERE k.tenant_id = p_tenant AND k.state = 'refused' AND c.plan_item_id = si.plan_item_id AND k.captured_at < b.issued_at))
               AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = si.plan_item_id AND f.withdrawn_at IS NULL AND f.marked_at < b.issued_at)
               -- given on a package session: it needs no unit of the bill
               AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND public.package_execution_covered(p_tenant, e.id)
                                  AND si.plan_item_id = ANY ((public.treatment_item_chain(p_tenant, e.plan_item_id)).items))) x),
  s AS MATERIALIZED ( -- what the bill holds of each service, and the free sessions that make up for a unit
    SELECT q.service, (SELECT coalesce(sum(l.quantity), 0) FROM public.invoice_lines l
                        WHERE l.tenant_id = p_tenant AND l.invoice_id = b.id AND l.item_id = q.service AND l.plan_item_id IS NULL AND l.substitution_id IS NULL) AS units,
           (SELECT count(*) FROM public.package_sessions x WHERE x.tenant_id = p_tenant AND x.reserved_visit_id = p_visit AND x.service_item_id = q.service
               AND x.state = 'reserved' AND x.reserved_execution_id IS NULL) AS sessions
      FROM (SELECT i.billed AS service FROM i UNION SELECT i.chosen FROM i) q),
  -- one row per reading and treatment; back: read as the service that was chosen
  -- lazy: 8 changed treatments are read both ways (256 readings), more of them keep the service of the bill's moment
  r AS MATERIALIZED (
    SELECT m.mask, i.id, i.units, i.n, i.no_session, x.back, CASE WHEN x.back THEN i.chosen ELSE i.billed END AS service
      FROM generate_series(0, (1 << least(8, (SELECT count(i.n) FROM i))::integer) - 1) m(mask) CROSS JOIN i
      CROSS JOIN LATERAL (SELECT coalesce(i.n <= 8 AND (m.mask >> (i.n - 1)) & 1 = 1, false) AS back) x),
  d AS (SELECT r.mask, r.service, sum(r.units) AS units, count(*) FILTER (WHERE r.n IS NOT NULL AND NOT r.back) AS moved, count(*) FILTER (WHERE r.back) AS back,
               count(*) FILTER (WHERE r.n IS NOT NULL AND NOT r.back AND r.no_session) AS stuck FROM r GROUP BY 1, 2),
  best AS (
    SELECT d.mask FROM d JOIN s ON s.service = d.service GROUP BY d.mask
     ORDER BY sum(greatest(0, d.units - s.units - s.sessions)), -- the fewest treatments without a unit or a session
              sum(greatest(0, d.units - s.units)), -- then the units of the bill before the sessions
              sum(CASE WHEN d.units > s.units + s.sessions THEN d.moved ELSE 0 END), -- short either way: the service that was chosen
              sum(d.back), sum(CASE WHEN d.units > s.units THEN d.stuck ELSE 0 END), d.mask DESC LIMIT 1)
  SELECT si.id, CASE WHEN t.removed_by_request_id IS NULL OR EXISTS (SELECT 1 FROM r JOIN best ON best.mask = r.mask WHERE r.id = si.id AND r.back) THEN cv.item_id
                     ELSE public.plan_item_service_at(p_tenant, t.id, b.issued_at) END
    FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
    LEFT JOIN public.plan_items t ON t.tenant_id = si.tenant_id AND t.id = si.plan_item_id
   WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service';
END
$function$;
