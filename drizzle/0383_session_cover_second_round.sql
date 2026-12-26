-- 0383_session_cover_second_round: r-package, second round of the outside review
-- Which item a package session pays when an added item is refused in writing, when the successor of a chosen item was given on the bill, and when a billed item was changed to
-- the service of another chosen one; the cost named in the consent text for the same cases. Expand-only: bodies start from 0348.

CREATE OR REPLACE FUNCTION public.visit_session_cover_at(p_tenant uuid, p_visit uuid, p_start uuid)
 RETURNS TABLE(plan_item_id uuid, selection_item_id uuid, service_item_id uuid, session_id uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH f AS (SELECT x.plan_item_id FROM public.visit_free_items x WHERE x.tenant_id = p_tenant AND x.visit_id = p_visit AND x.withdrawn_at IS NULL),
  s AS (
    SELECT x.id, x.service_item_id, x.package_id, x.seq, public.package_session_settled(x) AS settled, e.plan_item_id AS bound
      FROM public.package_sessions x LEFT JOIN public.treatment_executions e ON e.tenant_id = x.tenant_id AND e.id = x.reserved_execution_id
     WHERE x.tenant_id = p_tenant AND x.reserved_visit_id = p_visit AND x.state IN ('reserved','redeemed','reversed')),
  w AS (
    SELECT t.id AS item, si.id AS sel, cv.item_id AS service, 0 AS later
      FROM public.selection_items si
      JOIN public.plan_items t ON t.tenant_id = si.tenant_id AND t.id = si.plan_item_id AND t.qty = 1
      JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
     WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service' AND si.quantity = 1 AND EXISTS (SELECT 1 FROM s) AND NOT public.selection_item_dropped(si)
    UNION ALL
    SELECT t.id, NULL, cv.item_id, 1
      FROM public.clinical_requests q
      JOIN public.plan_items t ON t.tenant_id = q.tenant_id AND t.id = q.added_item_id AND t.qty = 1
      JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
     WHERE q.tenant_id = p_tenant AND q.visit_id = p_visit AND EXISTS (SELECT 1 FROM s) AND public.addition_of_visit(p_tenant, p_visit, t.id)
         -- refused in writing before it was given: takes no session, as a chosen one
         AND (NOT public.consent_refused(t.tenant_id, t.plan_id, t.id) OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id = t.id))),
  -- (the chain: when the doctor changed the selected item after the choice, its successor was treated)
  b AS (SELECT DISTINCT ON (w.item) w.item, w.sel, w.service, s.id AS session FROM w JOIN s
           ON s.bound = w.item OR w.later = 0 AND s.bound IS NOT NULL AND w.item = ANY ((public.treatment_item_chain(p_tenant, s.bound)).items) ORDER BY w.item, s.id),
  fs AS (SELECT s.id, s.service_item_id, row_number() OVER (PARTITION BY s.service_item_id ORDER BY s.settled DESC, s.package_id, s.seq) AS n FROM s WHERE s.bound IS NULL),
  fw0 AS (SELECT w.*, row_number() OVER (PARTITION BY w.service, w.later ORDER BY w.item) AS n, count(*) OVER (PARTITION BY w.service, w.later) AS cnt FROM w
          WHERE NOT EXISTS (SELECT 1 FROM b WHERE b.item = w.item) AND NOT EXISTS (SELECT 1 FROM f WHERE f.plan_item_id = w.item)
            -- already treated without a session, or an addition already on a bill (not refunded in full): that one is paid as billed
            AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit
                              AND (e.plan_item_id = w.item OR w.later = 0 AND w.item = ANY ((public.treatment_item_chain(p_tenant, e.plan_item_id)).items)) -- or its successor was
                              AND (e.state <> 'finished' AND e.plan_item_id IS DISTINCT FROM p_start OR e.counted
                                OR EXISTS (SELECT 1 FROM public.balance_entries x WHERE x.tenant_id = e.tenant_id AND x.source_kind = 'treatment_execution' AND x.source_id = e.id)))
            AND (w.later = 0 OR NOT EXISTS (SELECT 1 FROM public.addition_line(p_tenant, p_visit, w.item) l WHERE l.id IS NOT NULL AND public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false) > 0))),
  -- units of a chosen service the bill holds and no other item has used: the last items of that service are paid with them, not by a session
  pd AS (SELECT q.service, q.units - (SELECT coalesce(sum(ceil(si.quantity)), 0) FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
                                       WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service' AND cv.item_id = q.service AND NOT public.selection_item_dropped(si)
                                         AND NOT EXISTS (SELECT 1 FROM fw0 WHERE fw0.sel = si.id) AND NOT EXISTS (SELECT 1 FROM b WHERE b.sel = si.id)
                                         AND NOT EXISTS (SELECT 1 FROM f WHERE f.plan_item_id = si.plan_item_id)) AS units
           FROM (SELECT l.item_id AS service, sum(public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false)) AS units FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                  WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND NOT i.consultation AND l.substitution_id IS NULL AND l.plan_item_id IS NULL
                    AND EXISTS (SELECT 1 FROM fs) GROUP BY l.item_id) q),
  fw AS (SELECT x.item, x.sel, x.service, row_number() OVER (PARTITION BY x.service ORDER BY x.later, x.item) AS n FROM fw0 x
          WHERE x.later = 1 OR x.n <= x.cnt - greatest(0, coalesce((SELECT pd.units FROM pd WHERE pd.service = x.service), 0)))
  SELECT b.item, b.sel, b.service, b.session FROM b
  UNION ALL
  SELECT fw.item, fw.sel, fw.service, fs.id FROM fw JOIN fs ON fs.service_item_id = fw.service AND fs.n = fw.n
  UNION ALL
  -- P06: linked care, one row per unit, without a session
  SELECT f.plan_item_id, (SELECT si.id FROM public.selection_items si WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.plan_item_id = f.plan_item_id ORDER BY si.id LIMIT 1),
         public.treatment_billed_service(p_tenant, f.plan_item_id), NULL
    FROM f CROSS JOIN LATERAL generate_series(1, public.treatment_item_units(p_tenant, p_visit, f.plan_item_id)::integer)
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.visit_service_billed(p_tenant uuid, p_visit uuid, p_service uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT b.units > 0 AND EXISTS (SELECT 1 FROM public.selections c WHERE c.tenant_id = p_tenant AND c.visit_id = p_visit)
     AND b.units + (SELECT count(*) FROM public.package_sessions x WHERE x.tenant_id = p_tenant AND x.reserved_visit_id = p_visit AND x.service_item_id = p_service
                       AND x.state IN ('reserved','redeemed','reversed'))
      >= (SELECT coalesce(sum(ceil(si.quantity)), 0) FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
           WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service' AND cv.item_id = p_service AND NOT public.selection_item_dropped(si)
             AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = si.plan_item_id AND f.withdrawn_at IS NULL))
       + (SELECT coalesce(sum(t.qty), 0) FROM public.clinical_requests q JOIN public.plan_items t ON t.tenant_id = q.tenant_id AND t.id = q.added_item_id
            JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
           WHERE q.tenant_id = p_tenant AND q.visit_id = p_visit AND cv.item_id = p_service AND public.addition_of_visit(p_tenant, p_visit, t.id)
             AND (NOT public.consent_refused(t.tenant_id, t.plan_id, t.id) OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id = t.id))
             AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = t.id AND f.withdrawn_at IS NULL))
    FROM (SELECT coalesce(sum(public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false)), 0) AS units FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
           WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND NOT i.consultation AND l.item_id = p_service AND l.substitution_id IS NULL
             -- the line of an addition counts while that addition is in the need above
             AND (l.plan_item_id IS NULL OR public.addition_of_visit(p_tenant, p_visit, l.plan_item_id)
                  AND EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.id = l.plan_item_id AND (NOT public.consent_refused(t.tenant_id, t.plan_id, t.id)
                        OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id = t.id)))
                  AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = l.plan_item_id AND f.withdrawn_at IS NULL))) b
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.package_covering_session(p_tenant uuid, p_visit uuid, p_item uuid)
 RETURNS package_sessions
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT s.* FROM public.package_sessions s
   WHERE s.tenant_id = p_tenant AND s.reserved_visit_id = p_visit AND s.state = 'reserved' AND s.reserved_execution_id IS NULL
     AND s.service_item_id = public.package_plan_service(p_tenant, p_item)
     AND EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.id = p_item AND t.qty = 1)
     AND public.package_session_settled(s)
     AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = p_item AND f.withdrawn_at IS NULL) -- P06
     AND (EXISTS (SELECT 1 FROM public.visit_session_cover_at(p_tenant, p_visit, p_item) c WHERE c.session_id = s.id AND c.plan_item_id = p_item)
       -- one chosen item (or its successor) may start with the session of another chosen one; an item that was not chosen, or a visit without a choice, only when
       -- nothing else pays the item: the paid unit goes first and the session stays for the chosen one
       OR NOT public.addition_of_visit(p_tenant, p_visit, p_item)
          AND (EXISTS (SELECT 1 FROM public.visit_session_cover_at(p_tenant, p_visit, p_item) c WHERE c.session_id = s.id AND c.selection_item_id IS NOT NULL)
               OR NOT EXISTS (SELECT 1 FROM public.selections c WHERE c.tenant_id = p_tenant AND c.visit_id = p_visit))
          AND (EXISTS (SELECT 1 FROM public.treatment_item_chain(p_tenant, p_item) k JOIN public.selection_items si ON si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.plan_item_id = ANY (k.items)
                         -- of that service already when it was chosen: changed from another service, it may have its own paid unit
                         JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id AND cv.item_id = s.service_item_id)
               OR NOT public.treatment_paid_apart(p_tenant, p_visit, p_item)))
   ORDER BY EXISTS (SELECT 1 FROM public.visit_session_cover_at(p_tenant, p_visit, p_item) c WHERE c.session_id = s.id AND c.plan_item_id = p_item) DESC, s.package_id, s.seq LIMIT 1
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.consent_item_in_package(t plan_items)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT t.qty = 1 AND t.removed_at IS NULL AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id) AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.plan_item_id = t.id)
    AND (SELECT count(*) FROM public.plan_items o WHERE o.tenant_id = t.tenant_id AND o.plan_id = t.plan_id AND o.removed_at IS NULL AND o.qty = 1 AND ((o.stage, o.id) <= (t.stage, t.id)
                 -- a session set aside for a later item on an open visit is that item's
                 OR EXISTS (SELECT 1 FROM public.care_plans cp JOIN public.visits v ON v.tenant_id = cp.tenant_id AND v.closed_at IS NULL
                               AND v.patient_id = ANY (public.patient_cluster(cp.tenant_id, public.patient_canonical(cp.tenant_id, cp.patient_id)))
                              CROSS JOIN LATERAL public.visit_session_cover(v.tenant_id, v.id) k
                             WHERE cp.tenant_id = o.tenant_id AND cp.id = o.plan_id AND k.session_id IS NOT NULL AND k.plan_item_id = ANY ((public.treatment_item_chain(o.tenant_id, o.id)).items)))
            AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f JOIN public.visits v ON v.tenant_id = f.tenant_id AND v.id = f.visit_id AND v.closed_at IS NULL
                             WHERE f.tenant_id = o.tenant_id AND f.plan_item_id = o.id AND f.withdrawn_at IS NULL)
            AND public.package_plan_service(o.tenant_id, o.id) = public.package_plan_service(t.tenant_id, t.id) AND NOT public.consent_refused(o.tenant_id, o.plan_id, o.id)
            AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = o.tenant_id AND e.plan_item_id = o.id)
            AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state <> 'void'
                             WHERE l.tenant_id = o.tenant_id AND l.plan_item_id = o.id AND public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false) > 0))
     <= (SELECT count(*) FROM public.care_plans c JOIN public.packages pk ON pk.tenant_id = c.tenant_id AND pk.state = 'active' AND public.package_ends_at(pk) > clock_timestamp()
                AND pk.patient_id = ANY (public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, c.patient_id)))
           JOIN public.package_sessions s ON s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state IN ('available','reserved') AND s.reserved_execution_id IS NULL
                AND s.service_item_id = public.package_plan_service(t.tenant_id, t.id)
                -- set aside for an item of another plan: that item's
                AND NOT (s.state = 'reserved' AND EXISTS (SELECT 1 FROM public.visit_session_cover(s.tenant_id, s.reserved_visit_id) k JOIN public.plan_items o ON o.tenant_id = s.tenant_id AND o.id = k.plan_item_id
                                                           WHERE k.session_id = s.id AND o.plan_id <> t.plan_id))
          WHERE c.tenant_id = t.tenant_id AND c.id = t.plan_id)
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.consent_item_cost(p_tenant uuid, p_branch uuid, t plan_items, OUT cost bigint, OUT basis text)
 RETURNS record
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE WHEN x.basis IN ('free','package') THEN 0 WHEN x.line IS NOT NULL THEN x.line WHEN x.held THEN 0 ELSE x.list END,
         CASE WHEN x.basis IS NOT NULL THEN x.basis WHEN x.line IS NOT NULL THEN 'billed' WHEN x.held THEN 'package' WHEN x.list IS NULL THEN 'unknown' ELSE 'price' END
    FROM (SELECT
      CASE WHEN EXISTS (SELECT 1 FROM public.visit_free_items f JOIN public.visits v ON v.tenant_id = f.tenant_id AND v.id = f.visit_id
                         WHERE f.tenant_id = p_tenant AND f.plan_item_id = t.id AND f.withdrawn_at IS NULL
                           AND (v.closed_at IS NULL OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = f.tenant_id AND e.visit_id = f.visit_id AND e.plan_item_id = t.id))) THEN 'free'
           WHEN EXISTS (SELECT 1 FROM public.visit_package_choices c JOIN public.visits v ON v.tenant_id = c.tenant_id AND v.id = c.visit_id AND v.closed_at IS NULL
                         WHERE c.tenant_id = p_tenant AND c.plan_item_id = t.id AND c.withdrawn_at IS NULL)
             OR EXISTS (SELECT 1 FROM public.care_plans cp JOIN public.visits v ON v.tenant_id = cp.tenant_id AND v.closed_at IS NULL
                           AND v.patient_id = ANY (public.patient_cluster(cp.tenant_id, public.patient_canonical(cp.tenant_id, cp.patient_id)))
                        CROSS JOIN LATERAL public.visit_session_cover(v.tenant_id, v.id) k
                         WHERE cp.tenant_id = p_tenant AND cp.id = t.plan_id AND k.session_id IS NOT NULL AND k.service_item_id = public.package_plan_service(p_tenant, t.id) AND k.plan_item_id = ANY ((public.treatment_item_chain(p_tenant, t.id)).items))
             OR EXISTS (SELECT 1 FROM public.treatment_executions e JOIN public.package_sessions s ON s.tenant_id = e.tenant_id AND s.reserved_execution_id = e.id
                         WHERE e.tenant_id = p_tenant AND e.plan_item_id = t.id) THEN 'package' END AS basis,
      public.consent_item_in_package(t) AS held,
      (SELECT ceil(l.unit_price * l.quantity)::bigint FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state <> 'void'
        WHERE l.tenant_id = p_tenant AND l.plan_item_id = t.id AND public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false) > 0 ORDER BY l.created_at DESC, l.id DESC LIMIT 1) AS line,
      (SELECT ceil(public.catalog_branch_price(cv.item_id, p_branch) * public.treatment_item_units(p_tenant, NULL, t.id))::bigint
         FROM public.catalog_versions cv WHERE cv.tenant_id = p_tenant AND cv.id = t.catalog_version_id) AS list) x
$function$;
