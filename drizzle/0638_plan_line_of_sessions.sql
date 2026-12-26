-- 0638_plan_line_of_sessions: plan-package
-- A doctor's plan line counts the times in all ("Laser, 3 kali": Jadwalkan Rangkaian, Rencana and Tindak Lanjut read it so), a visit takes what is chosen for it, and a package session is
-- one time. 0091 (T-076, r2 F5) let a session pay only a plan line of ONE, so that one session never pays three times: the patient who paid a package of three was refused at the
-- start as "not paid", at every visit. The rule stays (one session, one time), it now looks at the visit instead of the whole line.
-- package_covering_session (on 0467): any line, unless this visit's choice of it is another number than one; an addition of today keeps the old rule (all its times are wanted today).
-- visit_session_cover_at (on 0498): a chosen item of quantity one, whatever its line counts. treatment_item_units: in 0641 only.
-- consent_item_in_package, consent_item_cost (on 0467): the consent says "package" for a line of more when there is a session
-- for each time left, and "free" when every time is.
-- left: still to be given and not free; free: given or marked as linked care. With the items it replaced, as plan_item_states; one that was stopped and does not count took nothing.
CREATE FUNCTION public.plan_item_times_left(t public.plan_items, OUT times numeric, OUT free numeric) RETURNS record
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH e AS (SELECT x.*, public.treatment_item_units(x.tenant_id, x.visit_id, x.plan_item_id) AS n FROM public.treatment_executions x
              WHERE x.tenant_id = t.tenant_id AND x.plan_item_id = ANY ((public.treatment_item_chain(t.tenant_id, t.id)).items)),
  f AS (SELECT x.visit_id, x.plan_item_id FROM public.visit_free_items x WHERE x.tenant_id = t.tenant_id AND x.withdrawn_at IS NULL
           AND x.plan_item_id = ANY ((public.treatment_item_chain(t.tenant_id, t.id)).items)),
  u AS (SELECT e.n, EXISTS (SELECT 1 FROM f WHERE f.visit_id = e.visit_id AND f.plan_item_id = e.plan_item_id) AS free, false AS marked FROM e WHERE e.state <> 'finished' OR e.counted
        UNION ALL
        SELECT public.treatment_item_units(t.tenant_id, f.visit_id, t.id), true, true FROM f JOIN public.visits v ON v.tenant_id = t.tenant_id AND v.id = f.visit_id AND v.closed_at IS NULL
         WHERE f.plan_item_id = t.id AND NOT EXISTS (SELECT 1 FROM e WHERE e.visit_id = f.visit_id AND e.plan_item_id = f.plan_item_id))
  SELECT greatest(0, t.qty - coalesce(sum(u.n), 0)), coalesce(sum(u.n) FILTER (WHERE u.free AND NOT u.marked), 0)
         -- a mark is free care only for a time that is still to be given
         + least(coalesce(sum(u.n) FILTER (WHERE u.marked), 0), greatest(0, t.qty - coalesce(sum(u.n) FILTER (WHERE NOT u.marked), 0))) FROM u
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.plan_item_times_left(public.plan_items) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.package_covering_session(p_tenant uuid, p_visit uuid, p_item uuid)
 RETURNS package_sessions
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT s.* FROM public.package_sessions s
   WHERE s.tenant_id = p_tenant AND s.reserved_visit_id = p_visit AND s.state = 'reserved' AND s.reserved_execution_id IS NULL
     AND s.service_item_id = public.package_plan_service(p_tenant, p_item)
     -- one session, one time: of a plan of three the visit takes one. An addition is wanted today with all its times; a choice of more than one is paid at the cashier
     AND CASE WHEN public.addition_of_visit(p_tenant, p_visit, p_item) THEN EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.id = p_item AND t.qty = 1)
              ELSE NOT EXISTS (SELECT 1 FROM public.treatment_item_chain(p_tenant, p_item) k JOIN public.selection_items si ON si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.plan_item_id = ANY (k.items)
                                WHERE si.quantity <> 1) END
     AND public.package_session_settled(s)
     AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = p_item AND f.withdrawn_at IS NULL) -- P06
     -- a line of its own that is not used up pays it, on this visit or an earlier one
     AND NOT public.treatment_own_line_open(p_tenant, p_visit, p_item)
     AND (EXISTS (SELECT 1 FROM public.visit_session_cover_at(p_tenant, p_visit, p_item) c WHERE c.session_id = s.id AND c.plan_item_id = ANY ((public.treatment_item_chain(p_tenant, p_item)).items))
       -- one chosen item (or its successor) may start with the session of another chosen one; an item that was not chosen, or a visit without a choice, only when
       -- nothing else pays the item: the paid unit goes first and the session stays for the chosen one
       OR NOT public.addition_of_visit(p_tenant, p_visit, p_item)
          AND (EXISTS (SELECT 1 FROM public.visit_session_cover_at(p_tenant, p_visit, p_item) c WHERE c.session_id = s.id AND c.selection_item_id IS NOT NULL)
               OR NOT EXISTS (SELECT 1 FROM public.selections c WHERE c.tenant_id = p_tenant AND c.visit_id = p_visit))
          AND (EXISTS (SELECT 1 FROM public.treatment_item_chain(p_tenant, p_item) k JOIN public.selection_items si ON si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.plan_item_id = ANY (k.items)
                         -- of that service already when it was chosen: changed from another service, it may have its own paid unit
                         JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id AND cv.item_id = s.service_item_id)
               OR NOT public.treatment_paid_apart(p_tenant, p_visit, p_item)))
   ORDER BY EXISTS (SELECT 1 FROM public.visit_session_cover_at(p_tenant, p_visit, p_item) c WHERE c.session_id = s.id AND c.plan_item_id = ANY ((public.treatment_item_chain(p_tenant, p_item)).items)) DESC, s.package_id, s.seq LIMIT 1
$function$;--> statement-breakpoint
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
  -- the chosen items, each with the service whose unit of the bill it uses
  bs AS (SELECT si.id, si.plan_item_id, ceil(si.quantity) AS units, CASE WHEN t.removed_by_request_id IS NULL THEN cv.item_id
                  ELSE coalesce((SELECT u.service FROM public.treatment_unit_services(p_tenant, p_visit) u WHERE u.selection_item_id = si.id), cv.item_id) END AS service
           FROM public.selection_items si LEFT JOIN public.plan_items t ON t.tenant_id = si.tenant_id AND t.id = si.plan_item_id
           JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
          WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service' AND EXISTS (SELECT 1 FROM s) AND NOT public.selection_item_dropped(si)),
  w AS (
    SELECT t.id AS item, si.id AS sel, (SELECT bs.service FROM bs WHERE bs.id = si.id) AS service, 0 AS later,
           -- the bill has the service that was chosen, the session is of the one it was changed to
           CASE WHEN t.removed_by_request_id IS NULL THEN cv.item_id ELSE public.plan_item_service_now(p_tenant, t.id) END AS want
      FROM public.selection_items si
      JOIN public.plan_items t ON t.tenant_id = si.tenant_id AND t.id = si.plan_item_id -- the plan may count more times: this visit takes one (si.quantity)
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
  el AS (SELECT w.*, count(*) OVER (PARTITION BY w.service, w.later) AS cnt, row_number() OVER (PARTITION BY w.want, w.later, w.want <> w.service ORDER BY w.item) AS nth FROM w
          WHERE NOT EXISTS (SELECT 1 FROM b WHERE b.item = w.item) AND NOT EXISTS (SELECT 1 FROM f WHERE f.plan_item_id = w.item)
            -- started on this visit, or its successor was, without a session: it cannot be started again; an addition already on a bill (not refunded in full) is paid as billed
            AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id IS DISTINCT FROM p_start
                              AND (e.plan_item_id = w.item OR w.later = 0 AND w.item = ANY ((public.treatment_item_chain(p_tenant, e.plan_item_id)).items)))
            AND NOT EXISTS (SELECT 1 FROM ol WHERE ol.item = w.item)
            AND (w.later = 0 OR NOT EXISTS (SELECT 1 FROM public.addition_line(p_tenant, p_visit, w.item) l WHERE l.id IS NOT NULL AND public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false) > 0))),
  -- units of a chosen service the bill holds and no other item has used: the last items of that service are paid with them, not by a session
  pd AS (SELECT q.service, q.units - (SELECT coalesce(sum(si.units), 0) FROM bs si WHERE si.service = q.service
                                         AND NOT EXISTS (SELECT 1 FROM el WHERE el.sel = si.id) AND NOT EXISTS (SELECT 1 FROM b WHERE b.sel = si.id)
                                         AND NOT EXISTS (SELECT 1 FROM f WHERE f.plan_item_id = si.plan_item_id) AND NOT EXISTS (SELECT 1 FROM ol WHERE ol.item = si.plan_item_id)) AS units
           FROM (SELECT l.item_id AS service, sum(public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false)) AS units FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                  WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND NOT i.consultation AND l.substitution_id IS NULL AND l.plan_item_id IS NULL
                    AND EXISTS (SELECT 1 FROM fs) GROUP BY l.item_id) q),
  -- the paid units go to the items no session waits for; for an item changed to another service one waits only when the items chosen as that service leave it over
  fw0 AS (SELECT el.*, row_number() OVER (PARTITION BY el.service, el.later ORDER BY
             el.nth <= (SELECT count(*) FROM fs WHERE fs.service_item_id = el.want)
                       - CASE WHEN el.want = el.service THEN 0
                              ELSE greatest(0, coalesce((SELECT max(x.cnt) FROM el x WHERE x.service = el.want AND x.later = 0), 0) - greatest(0, coalesce((SELECT pd.units FROM pd WHERE pd.service = el.want), 0))) END DESC,
             el.item) AS n FROM el),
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
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.consent_item_in_package(t plan_items)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  -- the patient signs it: true only when each time of the line was given on a session or is certainly held by one; a line that is free in part never is
  WITH p AS (SELECT public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, c.patient_id)) AS who, public.package_plan_service(t.tenant_id, t.id) AS service
               FROM public.care_plans c WHERE c.tenant_id = t.tenant_id AND c.id = t.plan_id),
  -- sessions set aside on an open visit for an item, of this plan or another, and not used yet: that item's
  k AS (SELECT x.plan_item_id, s.id FROM p JOIN public.visits v ON v.tenant_id = t.tenant_id AND v.patient_id = ANY (p.who) AND v.closed_at IS NULL
         CROSS JOIN LATERAL public.visit_session_cover(v.tenant_id, v.id) x
          JOIN public.package_sessions s ON s.tenant_id = t.tenant_id AND s.id = x.session_id AND s.reserved_execution_id IS NULL AND s.service_item_id = p.service),
  -- times without a session of their own yet: of this item, and of those written down before it in any open plan of the patient. An addition that was billed needs none
  o AS (SELECT i.id, (public.plan_item_times_left(i)).times - (SELECT count(*) FROM k WHERE k.plan_item_id = ANY ((public.treatment_item_chain(i.tenant_id, i.id)).items))
               - CASE WHEN i.id = t.id THEN 0 ELSE
                   (SELECT coalesce(sum(public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false)), 0) FROM public.invoice_lines l JOIN public.invoices b ON b.tenant_id = l.tenant_id AND b.id = l.invoice_id AND b.state <> 'void'
                     WHERE l.tenant_id = i.tenant_id AND l.plan_item_id = i.id) END AS need
          FROM p JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.patient_id = ANY (p.who) AND (c.closed_at IS NULL OR c.id = t.plan_id)
          JOIN public.plan_items i ON i.tenant_id = t.tenant_id AND i.plan_id = c.id AND i.removed_at IS NULL AND (i.created_at, i.id) <= (t.created_at, t.id)
           AND public.package_plan_service(i.tenant_id, i.id) = p.service AND NOT public.consent_refused(i.tenant_id, i.plan_id, i.id))
  SELECT (public.plan_item_times_left(t)).free = 0 AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.plan_item_id = ANY ((public.treatment_item_chain(t.tenant_id, t.id)).items) AND (e.state <> 'finished' OR e.counted)
                        AND (NOT public.package_execution_covered(e.tenant_id, e.id) -- or its session was taken back afterwards
                             OR EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = e.tenant_id AND s.reserved_execution_id = e.id AND s.state = 'reversed')))
     AND EXISTS (SELECT 1 FROM o WHERE o.id = t.id AND (o.need <= 0 OR (SELECT sum(greatest(0, a.need)) FROM o a)
         <= (SELECT count(*) FROM p JOIN public.packages pk ON pk.tenant_id = t.tenant_id AND pk.patient_id = ANY (p.who) AND pk.state = 'active' AND public.package_ends_at(pk) > clock_timestamp()
               JOIN public.package_sessions s ON s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.service_item_id = p.service AND s.reserved_execution_id IS NULL
              WHERE NOT EXISTS (SELECT 1 FROM k WHERE k.id = s.id)
                -- set aside for the visit of somebody who shares the package: theirs
                AND (s.state = 'available' OR s.state = 'reserved' AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = s.tenant_id AND v.id = s.reserved_visit_id AND v.patient_id = ANY (p.who))))))
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.consent_item_cost(p_tenant uuid, p_branch uuid, t plan_items, OUT cost bigint, OUT basis text)
 RETURNS record
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE WHEN x.basis IN ('free','package') THEN 0 WHEN x.line IS NOT NULL THEN x.line WHEN x.held THEN 0 ELSE x.list END,
         CASE WHEN x.basis IS NOT NULL THEN x.basis WHEN x.line IS NOT NULL THEN 'billed' WHEN x.held THEN 'package' WHEN x.list IS NULL THEN 'unknown' ELSE 'price' END
    FROM (SELECT
      CASE WHEN n.free >= t.qty THEN 'free' -- every time of it
           WHEN EXISTS (SELECT 1 FROM public.visit_package_choices c JOIN public.visits v ON v.tenant_id = c.tenant_id AND v.id = c.visit_id AND v.closed_at IS NULL
                         WHERE c.tenant_id = p_tenant AND c.plan_item_id = t.id AND c.withdrawn_at IS NULL) THEN 'package' END AS basis, -- a line that is a package itself, chosen today
      public.consent_item_in_package(t) AS held,
      (SELECT ceil(l.unit_price * l.quantity)::bigint FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state <> 'void'
        WHERE l.tenant_id = p_tenant AND l.plan_item_id = t.id AND public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false) > 0 ORDER BY l.created_at DESC, l.id DESC LIMIT 1) AS line,
      (SELECT ceil(public.catalog_branch_price(cv.item_id, p_branch) * (t.qty - n.free))::bigint
         FROM public.catalog_versions cv WHERE cv.tenant_id = p_tenant AND cv.id = t.catalog_version_id) AS list
      FROM public.plan_item_times_left(t) n) x
$function$;
