-- 0395_session_cover_third_round: r-package, third round of the outside review
-- Which item a package session pays: a chosen item the doctor changed to another service, one with a paid line of its own from an earlier visit, one that was stopped; a bill for chosen
-- items never pays an added one; a session set aside for somebody who shares the package is not promised in the owner's consent text. Expand-only: two new functions, bodies from 0383.

-- The service of a plan item now: of the item the doctor put in its place, when there is one.
CREATE FUNCTION public.plan_item_service_now(p_tenant uuid, p_item uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $function$
  WITH RECURSIVE c AS (
    SELECT t.id, t.plan_id, t.removed_by_request_id, t.catalog_version_id, 0 AS n FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.id = p_item
    UNION ALL
    SELECT o.id, o.plan_id, o.removed_by_request_id, o.catalog_version_id, c.n + 1 FROM c JOIN public.plan_items o
        ON o.tenant_id = p_tenant AND o.plan_id = c.plan_id AND o.request_id = c.removed_by_request_id)
  SELECT cv.item_id FROM c JOIN public.catalog_versions cv ON cv.tenant_id = p_tenant AND cv.id = c.catalog_version_id ORDER BY c.n DESC LIMIT 1
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.plan_item_service_now(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
-- The item has a bill line of its own, of this visit or an earlier one, with a unit no treatment has used (nor was its money moved to the balance).
CREATE FUNCTION public.treatment_own_line_open(p_tenant uuid, p_visit uuid, p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $function$
  SELECT EXISTS (SELECT 1 FROM public.treatment_own_line(p_tenant, p_visit, p_item) l WHERE l.id IS NOT NULL
    AND public.line_units_left(p_tenant, ARRAY[l.id],
          (SELECT coalesce(sum(public.treatment_item_units(e.tenant_id, e.visit_id, e.plan_item_id)), 0)
             FROM public.treatment_item_chain(p_tenant, p_item) k JOIN public.treatment_executions e ON e.tenant_id = p_tenant AND e.plan_item_id = ANY (k.items)
            WHERE NOT public.package_execution_covered(e.tenant_id, e.id)
              AND (e.counted OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = e.tenant_id AND b.source_kind = 'treatment_execution' AND b.source_id = e.id))),
          'infinity', false) > 0)
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_own_line_open(uuid, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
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
    SELECT t.id AS item, si.id AS sel, cv.item_id AS service, 0 AS later,
           -- the bill has the service that was chosen, the session is of the one it was changed to
           CASE WHEN t.removed_by_request_id IS NULL THEN cv.item_id ELSE public.plan_item_service_now(p_tenant, t.id) END AS want
      FROM public.selection_items si
      JOIN public.plan_items t ON t.tenant_id = si.tenant_id AND t.id = si.plan_item_id AND t.qty = 1
      JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
     WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service' AND si.quantity = 1 AND EXISTS (SELECT 1 FROM s) AND NOT public.selection_item_dropped(si)
    UNION ALL
    SELECT t.id, NULL, cv.item_id, 1, cv.item_id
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
  -- chosen, with a line of its own from an earlier visit that is not used up
  ol AS (SELECT w.item FROM w WHERE w.later = 0 AND EXISTS (SELECT 1 FROM fs) AND public.treatment_own_line_open(p_tenant, p_visit, w.item)),
  fw0 AS (SELECT w.*, row_number() OVER (PARTITION BY w.service, w.later ORDER BY w.item) AS n, count(*) OVER (PARTITION BY w.service, w.later) AS cnt FROM w
          WHERE NOT EXISTS (SELECT 1 FROM b WHERE b.item = w.item) AND NOT EXISTS (SELECT 1 FROM f WHERE f.plan_item_id = w.item)
            -- started on this visit, or its successor was, without a session: it cannot be started again; an addition already on a bill (not refunded in full) is paid as billed
            AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id IS DISTINCT FROM p_start
                              AND (e.plan_item_id = w.item OR w.later = 0 AND w.item = ANY ((public.treatment_item_chain(p_tenant, e.plan_item_id)).items)))
            AND NOT EXISTS (SELECT 1 FROM ol WHERE ol.item = w.item)
            AND (w.later = 0 OR NOT EXISTS (SELECT 1 FROM public.addition_line(p_tenant, p_visit, w.item) l WHERE l.id IS NOT NULL AND public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false) > 0))),
  -- units of a chosen service the bill holds and no other item has used: the last items of that service are paid with them, not by a session
  pd AS (SELECT q.service, q.units - (SELECT coalesce(sum(ceil(si.quantity)), 0) FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
                                       WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service' AND cv.item_id = q.service AND NOT public.selection_item_dropped(si)
                                         AND NOT EXISTS (SELECT 1 FROM fw0 WHERE fw0.sel = si.id) AND NOT EXISTS (SELECT 1 FROM b WHERE b.sel = si.id)
                                         AND NOT EXISTS (SELECT 1 FROM f WHERE f.plan_item_id = si.plan_item_id) AND NOT EXISTS (SELECT 1 FROM ol WHERE ol.item = si.plan_item_id)) AS units
           FROM (SELECT l.item_id AS service, sum(public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false)) AS units FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                  WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND NOT i.consultation AND l.substitution_id IS NULL AND l.plan_item_id IS NULL
                    AND EXISTS (SELECT 1 FROM fs) GROUP BY l.item_id) q),
  fw AS (SELECT x.item, x.sel, x.service, x.want, row_number() OVER (PARTITION BY x.want ORDER BY x.later, x.want <> x.service, x.item) AS n FROM fw0 x
          WHERE x.later = 1 OR x.n <= x.cnt - greatest(0, coalesce((SELECT pd.units FROM pd WHERE pd.service = x.service), 0)))
  SELECT b.item, b.sel, b.service, b.session FROM b
  UNION ALL
  SELECT fw.item, fw.sel, fw.service, fs.id FROM fw JOIN fs ON fs.service_item_id = fw.want AND fs.n = fw.n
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
  SELECT b.units + b.own > 0 AND EXISTS (SELECT 1 FROM public.selections c WHERE c.tenant_id = p_tenant AND c.visit_id = p_visit)
     AND least(b.units, q.need) + b.own + (SELECT count(*) FROM public.package_sessions x WHERE x.tenant_id = p_tenant AND x.reserved_visit_id = p_visit AND x.service_item_id = p_service
                       AND x.state IN ('reserved','redeemed','reversed'))
      >= q.need
       + (SELECT coalesce(sum(t.qty), 0) FROM public.clinical_requests q JOIN public.plan_items t ON t.tenant_id = q.tenant_id AND t.id = q.added_item_id
            JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
           WHERE q.tenant_id = p_tenant AND q.visit_id = p_visit AND cv.item_id = p_service AND public.addition_of_visit(p_tenant, p_visit, t.id)
             AND (NOT public.consent_refused(t.tenant_id, t.plan_id, t.id) OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id = t.id))
             AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = t.id AND f.withdrawn_at IS NULL))
    FROM (SELECT coalesce(sum(public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false)) FILTER (WHERE l.plan_item_id IS NULL), 0) AS units,
                 coalesce(sum(public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false)) FILTER (WHERE l.plan_item_id IS NOT NULL), 0) AS own FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
           WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND NOT i.consultation AND l.item_id = p_service AND l.substitution_id IS NULL
             -- the line of an addition counts while that addition is in the need above
             AND (l.plan_item_id IS NULL OR public.addition_of_visit(p_tenant, p_visit, l.plan_item_id)
                  AND EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.id = l.plan_item_id AND (NOT public.consent_refused(t.tenant_id, t.plan_id, t.id)
                        OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id = t.id)))
                  AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = l.plan_item_id AND f.withdrawn_at IS NULL))) b
    -- what the bill holds for the chosen ones never pays an added one
    CROSS JOIN LATERAL (SELECT coalesce(sum(ceil(si.quantity)), 0) AS need FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
           WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service' AND NOT public.selection_item_dropped(si)
             AND CASE WHEN EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.id = si.plan_item_id AND t.removed_by_request_id IS NOT NULL) THEN public.plan_item_service_now(p_tenant, si.plan_item_id) ELSE cv.item_id END = p_service
             AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = si.plan_item_id AND f.withdrawn_at IS NULL)) q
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
     -- a line of its own that is not used up pays it, on this visit or an earlier one
     AND NOT public.treatment_own_line_open(p_tenant, p_visit, p_item)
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
                             WHERE cp.tenant_id = o.tenant_id AND cp.id = o.plan_id AND k.session_id IS NOT NULL AND k.service_item_id = public.package_plan_service(o.tenant_id, o.id) AND k.plan_item_id = ANY ((public.treatment_item_chain(o.tenant_id, o.id)).items)))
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
                -- set aside for the visit of somebody who shares the package: theirs
                AND (s.state = 'available' OR EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = s.tenant_id AND v.id = s.reserved_visit_id
                                                         AND v.patient_id = ANY (public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, c.patient_id)))))
                -- set aside for an item of another plan: that item's
                AND NOT (s.state = 'reserved' AND EXISTS (SELECT 1 FROM public.visit_session_cover(s.tenant_id, s.reserved_visit_id) k JOIN public.plan_items o ON o.tenant_id = s.tenant_id AND o.id = k.plan_item_id
                                                           WHERE k.session_id = s.id AND o.plan_id <> t.plan_id))
          WHERE c.tenant_id = t.tenant_id AND c.id = t.plan_id)
$function$;
