-- 0348_session_cover_and_second_merge: r-package, second look of the outside review
-- Which treatment a package session pays (P18), the cost named in the consent text, and the undo of a merge of the same two people (P19).
-- Expand-only: bodies start from 0308 (cover, billed, merge outcome and third), 0276 (consent cost), 0254 (merge person), 0262 (balance_post) and 0159 (swap request).

-- A chosen item the patient refused in writing takes no place; a session whose swap difference is not paid comes last; what went off a bill (taken off or paid back) is no unit of it.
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
     WHERE q.tenant_id = p_tenant AND q.visit_id = p_visit AND EXISTS (SELECT 1 FROM s) AND public.addition_of_visit(p_tenant, p_visit, t.id)),
  -- (the chain: when the doctor changed the selected item after the choice, its successor was treated)
  b AS (SELECT DISTINCT ON (w.item) w.item, w.sel, w.service, s.id AS session FROM w JOIN s
           ON s.bound = w.item OR w.later = 0 AND s.bound IS NOT NULL AND w.item = ANY ((public.treatment_item_chain(p_tenant, s.bound)).items) ORDER BY w.item, s.id),
  fs AS (SELECT s.id, s.service_item_id, row_number() OVER (PARTITION BY s.service_item_id ORDER BY s.settled DESC, s.package_id, s.seq) AS n FROM s WHERE s.bound IS NULL),
  fw0 AS (SELECT w.*, row_number() OVER (PARTITION BY w.service, w.later ORDER BY w.item) AS n, count(*) OVER (PARTITION BY w.service, w.later) AS cnt FROM w
          WHERE NOT EXISTS (SELECT 1 FROM b WHERE b.item = w.item) AND NOT EXISTS (SELECT 1 FROM f WHERE f.plan_item_id = w.item)
            -- already treated without a session, or an addition already on a bill (not refunded in full): that one is paid as billed
            AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id = w.item
                              AND (e.state <> 'finished' AND w.item IS DISTINCT FROM p_start OR e.counted))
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
-- The item has money of its own waiting: a line of its own, or a paid unit left on this visit's bill or on the bill of the visit it comes from. While its treatment runs, that
-- unit is already counted as taken.
CREATE OR REPLACE FUNCTION public.treatment_paid_apart(p_tenant uuid, p_visit uuid, p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $function$
  SELECT EXISTS (SELECT 1 FROM public.treatment_own_line(p_tenant, p_visit, p_item) l WHERE l.id IS NOT NULL AND public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false) > 0)
      OR public.treatment_units_left(v, p_item, 'free') >= CASE WHEN EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id = p_item
                                                                                AND e.state <> 'finished') THEN 0 ELSE 1 END
    FROM public.visits v WHERE v.tenant_id = p_tenant AND v.id = p_visit
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_paid_apart(uuid, uuid, uuid) FROM PUBLIC;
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
          AND (EXISTS (SELECT 1 FROM public.treatment_item_chain(p_tenant, p_item) k JOIN public.selection_items si ON si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.plan_item_id = ANY (k.items))
               OR NOT public.treatment_paid_apart(p_tenant, p_visit, p_item)))
   ORDER BY s.package_id, s.seq LIMIT 1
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
             AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = t.id AND f.withdrawn_at IS NULL))
    FROM (SELECT coalesce(sum(public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false)), 0) AS units FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
           WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND NOT i.consultation AND l.item_id = p_service AND l.substitution_id IS NULL
             -- the line of an addition counts while that addition is in the need above
             AND (l.plan_item_id IS NULL OR public.addition_of_visit(p_tenant, p_visit, l.plan_item_id)
                  AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = l.plan_item_id AND f.withdrawn_at IS NULL))) b
$function$;
--> statement-breakpoint
-- The cost named in the consent text: a session counts for one item only, the one it is set aside for; linked care needs none.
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
            AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state <> 'void' WHERE l.tenant_id = o.tenant_id AND l.plan_item_id = o.id))
     <= (SELECT count(*) FROM public.care_plans c JOIN public.packages pk ON pk.tenant_id = c.tenant_id AND pk.state = 'active' AND public.package_ends_at(pk) > clock_timestamp()
                AND pk.patient_id = ANY (public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, c.patient_id)))
           JOIN public.package_sessions s ON s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state IN ('available','reserved') AND s.reserved_execution_id IS NULL
                AND s.service_item_id = public.package_plan_service(t.tenant_id, t.id)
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
                         WHERE cp.tenant_id = p_tenant AND cp.id = t.plan_id AND k.session_id IS NOT NULL AND k.plan_item_id = ANY ((public.treatment_item_chain(p_tenant, t.id)).items))
             OR EXISTS (SELECT 1 FROM public.treatment_executions e JOIN public.package_sessions s ON s.tenant_id = e.tenant_id AND s.reserved_execution_id = e.id
                         WHERE e.tenant_id = p_tenant AND e.plan_item_id = t.id) THEN 'package' END AS basis,
      public.consent_item_in_package(t) AS held,
      (SELECT ceil(l.unit_price * l.quantity)::bigint FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state <> 'void'
        WHERE l.tenant_id = p_tenant AND l.plan_item_id = t.id ORDER BY l.created_at DESC, l.id DESC LIMIT 1) AS line,
      (SELECT ceil(public.catalog_branch_price(cv.item_id, p_branch) * public.treatment_item_units(p_tenant, NULL, t.id))::bigint
         FROM public.catalog_versions cv WHERE cv.tenant_id = p_tenant AND cv.id = t.catalog_version_id) AS list) x
$function$;
--> statement-breakpoint
-- A purchase undone gives its money back also when both had used some of the other's; what the second and somebody else used of each other is set off between those two.
CREATE OR REPLACE FUNCTION public.patient_merge_outcome(m patient_merges, p_choices jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  -- another undone merge into this record ran when this one began: counted from there, so that what was hers is not taken for the kept person's
  since timestamptz := least(m.merged_at, (SELECT min(o.merged_at) FROM public.patient_merges o WHERE o.tenant_id = m.tenant_id AND o.survivor_id = m.survivor_id
                                             AND o.merged_id <> m.merged_id AND o.merged_at < m.merged_at AND o.undone_at > m.merged_at));
  own bigint := coalesce((SELECT b.balance_after FROM public.balance_entries b JOIN public.balance_accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
                           WHERE b.tenant_id = m.tenant_id AND a.patient_id = m.survivor_id AND b.created_at <= since ORDER BY b.seq DESC LIMIT 1), 0);
  second bigint := 0;
  third bigint := 0; -- of somebody else who was in this record too: what another undo said was theirs
  owed bigint := 0; -- above 0: the kept person used the second person's money; below 0: the other way round
  took bigint := 0; -- the two sides of owed apart: what the kept person used of the second's money and
  gave bigint := 0; -- the other way round; a purchase undone gives back its own side, whatever the other side is
  by3 bigint := 0; -- of owed, what somebody else used of the second's money
  of3 bigint := 0; -- what the second used of somebody else's; these two are set off against each other, never against the kept person's money
  z bigint;
  lent jsonb := '{}'; -- owed, per purchase
  lent3 jsonb := '{}'; -- the same with third: above 0 their money paid it, below 0 the kept person's money paid theirs
  put bigint := 0; -- what the owner put back after another undo of this record, not yet used up below
  used bigint;
  who text;
  k text;
  v bigint;
  e record;
BEGIN
  FOR e IN
    WITH x AS (
      SELECT i.item_id, i.seq, i.kind, i.amount, i.root_kind, i.root_id, i.person FROM public.patient_merge_items(m, p_choices) i WHERE i.item = 'balance_entry'
      UNION ALL
      SELECT b.id, b.seq, b.kind, b.amount, r.kind, r.id, 'survivor' FROM public.balance_entries b JOIN public.balance_accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
        CROSS JOIN LATERAL public.patient_merge_root(b.tenant_id, CASE WHEN b.payment_id IS NOT NULL THEN 'payment' ELSE b.source_kind END, coalesce(b.payment_id, b.source_id)) r
       WHERE b.tenant_id = m.tenant_id AND a.patient_id = m.survivor_id AND b.created_at > since AND b.created_at <= m.merged_at)
    SELECT x.*, x.kind = 'merge_undo_out' OR public.patient_merge_third(m, x.root_kind, x.root_id) AS other,
           -- a DP and a bill of one appointment have the same root, but are two purchases
           x.root_id::text || CASE WHEN x.kind = 'dp_transfer' OR be.source_kind = 'booking_deposit' OR EXISTS (SELECT 1 FROM public.payment_allocations al
                                     WHERE al.tenant_id = be.tenant_id AND al.payment_id = be.payment_id AND al.booking_deposit_id IS NOT NULL) THEN '/dp' ELSE '' END AS k,
           x.kind = 'merge_restore' AND EXISTS (SELECT 1 FROM public.patient_merge_shortages s JOIN public.patient_merges o ON o.tenant_id = s.tenant_id AND o.id = s.merge_id
                           WHERE s.tenant_id = m.tenant_id AND s.id = x.root_id AND o.survivor_id = m.survivor_id AND o.merged_id <> m.merged_id AND o.undone_at > m.merged_at) AS put_back
      FROM x JOIN public.balance_entries be ON be.tenant_id = m.tenant_id AND be.id = x.item_id ORDER BY x.seq LOOP
    who := CASE WHEN e.person = 'survivor' AND e.other THEN 'third' ELSE e.person END;
    k := e.k;
    v := abs(e.amount);
    IF e.amount > 0 THEN
      IF e.put_back AND who = 'survivor' THEN -- it made good a use that also emptied the second person's money: hers first
        used := least(v, greatest(owed, 0));
        second := second + used; owed := owed - used; took := took - used; by3 := greatest(0, by3 - used); v := v - used; put := put + v;
      ELSE -- a purchase undone: the money goes back to whose money paid it
        IF (lent ->> k)::bigint > 0 THEN
          used := least(v, (lent ->> k)::bigint, took);
          z := CASE WHEN who = 'third' THEN least(used, by3) ELSE used END; -- the rest was set off: the second owes it again
          IF who = 'third' THEN by3 := by3 - z; of3 := of3 + used - z; END IF;
          second := second + used; owed := owed - z; took := took - used; v := v - used; lent := lent || jsonb_build_object(k, (lent ->> k)::bigint - used);
        ELSIF (lent ->> k)::bigint < 0 THEN
          used := least(v, -(lent ->> k)::bigint, gave);
          own := own + used; owed := owed + used; gave := gave - used; v := v - used; lent := lent || jsonb_build_object(k, (lent ->> k)::bigint + used);
        END IF;
        IF (lent3 ->> k)::bigint > 0 THEN
          used := least(v, (lent3 ->> k)::bigint);
          IF who = 'merged' THEN z := least(used, of3); of3 := of3 - z; by3 := by3 + used - z; owed := owed + used - z; END IF;
          third := third + used; v := v - used; lent3 := lent3 || jsonb_build_object(k, (lent3 ->> k)::bigint - used);
        ELSIF (lent3 ->> k)::bigint < 0 THEN
          used := least(v, -(lent3 ->> k)::bigint);
          own := own + used; v := v - used; lent3 := lent3 || jsonb_build_object(k, (lent3 ->> k)::bigint + used);
        END IF;
      END IF;
      IF who = 'merged' THEN second := second + v; ELSIF who = 'third' THEN third := third + v; ELSE own := own + v; END IF;
    ELSIF who = 'merged' THEN
      used := least(second, v); second := second - used; v := v - used;
      used := least(own, v); own := own - used; owed := owed - used; gave := gave + used; v := v - used;
      third := third - v; z := least(v, by3); by3 := by3 - z; owed := owed - z; of3 := of3 + v - z;
      IF k IS NOT NULL THEN
        lent := lent || jsonb_build_object(k, coalesce((lent ->> k)::bigint, 0) - used); lent3 := lent3 || jsonb_build_object(k, coalesce((lent3 ->> k)::bigint, 0) + v);
      END IF;
    ELSIF who = 'third' THEN
      used := least(third, v); third := third - used; v := v - used;
      used := least(own, v); own := own - used; v := v - used;
      second := second - v; took := took + v; z := least(v, of3); of3 := of3 - z; by3 := by3 + v - z; owed := owed + v - z;
      IF k IS NOT NULL THEN
        lent := lent || jsonb_build_object(k, coalesce((lent ->> k)::bigint, 0) + v); lent3 := lent3 || jsonb_build_object(k, coalesce((lent3 ->> k)::bigint, 0) - used);
      END IF;
    ELSE -- third last: the other undo counted the two people of this one as one, and their money as spent first
      used := least(own, v); own := own - used; v := v - used;
      used := least(second, v); second := second - used; owed := owed + used; took := took + used; v := v - used;
      third := third - v;
      IF k IS NOT NULL THEN
        lent := lent || jsonb_build_object(k, coalesce((lent ->> k)::bigint, 0) + used); lent3 := lent3 || jsonb_build_object(k, coalesce((lent3 ->> k)::bigint, 0) + v);
      END IF;
    END IF;
  END LOOP;
  SELECT owed + coalesce(sum(CASE WHEN i.owner_person = 'merged' THEN i.amount ELSE -i.amount END), 0),
         least(put, coalesce(sum(i.amount) FILTER (WHERE i.owner_person = 'merged' AND public.patient_merge_third(m, i.root_kind, i.root_id)), 0))
    INTO owed, put FROM public.patient_merge_items(m, p_choices) i WHERE i.item = 'package_session' AND i.kind <> 'reserved' AND i.person <> i.owner_person;
  used := greatest(0, least(owed, put, own)); -- the same for a session of hers that somebody else used
  second := second + used; own := own - used; owed := owed - used;
  RETURN jsonb_build_object('moved', second, 'left', own + third, 'short', abs(owed), 'short_person', CASE WHEN owed > 0 THEN 'merged' WHEN owed < 0 THEN 'survivor' END,
    'stamp', md5((SELECT coalesce(string_agg(concat_ws('/', i.item, i.item_id, i.kind, i.amount, i.root_kind, i.root_id, i.person, i.asked, i.owner_person), ',' ORDER BY i.item, i.item_id), '') FROM public.patient_merge_items(m, '[]'::jsonb) i)
      || coalesce((SELECT '-' || md5(string_agg(o.id::text, ',' ORDER BY o.id)) FROM public.patient_merges o WHERE o.tenant_id = m.tenant_id AND o.survivor_id = m.survivor_id
                      AND o.id <> m.id AND o.undone_at > m.merged_at), ''))); -- another undo since then changes whose the rest is
END
$function$;
--> statement-breakpoint
-- An earlier merge of the same two counts too: its undo has taken out what was hers then.
CREATE OR REPLACE FUNCTION public.patient_merge_third(m patient_merges, p_kind text, p_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.patient_merges o WHERE o.tenant_id = m.tenant_id AND o.survivor_id = m.survivor_id AND o.id <> m.id AND o.undone_at IS NOT NULL
                    AND (EXISTS (SELECT 1 FROM public.patient_merge_moves mv WHERE mv.tenant_id = o.tenant_id AND mv.merge_id = o.id AND mv.role = 'source' AND mv.object_kind = p_kind AND mv.object_id = p_id)
                      OR o.merged_id = (SELECT r.patient FROM public.patient_merge_root(m.tenant_id, p_kind, p_id) r)))
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_merge_person(m patient_merges, p_kind text, p_id uuid, p_patient uuid, p_made timestamp with time zone, p_choices jsonb, OUT person text, OUT asked boolean)
 RETURNS record
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE WHEN g.merged_id = m.merged_id THEN 'merged' WHEN g.merged_id = m.survivor_id THEN 'survivor' WHEN p_patient = m.merged_id OR q.open AND p_choices @> jsonb_build_array(jsonb_build_object('kind', p_kind, 'id', p_id)) THEN 'merged' ELSE 'survivor' END, q.open
    FROM (SELECT coalesce(p_patient = m.survivor_id AND p_made >= m.merged_at
                   -- a record another undo gave to somebody else is settled
                   AND NOT EXISTS (SELECT 1 FROM public.patient_merge_moves mv WHERE mv.tenant_id = m.tenant_id AND mv.role = 'source' AND mv.object_kind = p_kind AND mv.object_id = p_id), false) AS open) q
    -- the last undo that gave the record to one of these two: it is still hers
    LEFT JOIN LATERAL (SELECT o.merged_id FROM public.patient_merge_moves mv JOIN public.patient_merges o ON o.tenant_id = mv.tenant_id AND o.id = mv.merge_id
                        WHERE mv.tenant_id = m.tenant_id AND mv.merge_id <> m.id AND mv.role = 'source' AND mv.object_kind = p_kind AND mv.object_id = p_id
                        ORDER BY o.undone_at DESC LIMIT 1) g ON true
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_post(p_tenant uuid, p_patient uuid, p_branch uuid, p_kind text, p_amount bigint, p_refs jsonb, p_key text, p_staff uuid, p_role text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_patient uuid;
  acc public.balance_accounts;
  e public.balance_entries;
  v_payment uuid := NULLIF(p_refs ->> 'payment_id', '')::uuid;
  v_charge uuid := NULLIF(p_refs ->> 'charge_id', '')::uuid;
  v_skind text := NULLIF(p_refs ->> 'source_kind', '');
  v_sid uuid := NULLIF(p_refs ->> 'source_id', '')::uuid;
  v_reason text := NULLIF(btrim(coalesce(p_refs ->> 'reason', '')), '');
  v_type text := CASE WHEN p_kind = 'use' THEN 'BalanceUsed' WHEN p_kind = 'top_up' THEN 'BalanceToppedUp'
                      WHEN p_kind IN ('from_expiry','from_cancel','from_interrupted_treatment','from_substitution','from_refund','dp_transfer','dp_correction_undo') THEN 'BalanceMoved' END;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  v_patient := public.patient_canonical(p_tenant, p_patient); -- after the lock: a merge or its undo may have run meanwhile
  IF v_patient IS NULL OR p_amount IS NULL OR p_amount = 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: balance entry' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO e FROM public.balance_entries x WHERE x.tenant_id = p_tenant AND x.command_key = p_key;
  IF e.id IS NOT NULL THEN
    IF (e.branch_id, e.kind, e.amount, e.payment_id, e.charge_id, e.source_kind, e.source_id, e.reason)
       IS DISTINCT FROM (p_branch, p_kind, p_amount, v_payment, v_charge, v_skind, v_sid, v_reason)
       OR NOT EXISTS (SELECT 1 FROM public.balance_accounts x WHERE x.tenant_id = p_tenant AND x.id = e.account_id AND x.patient_id = v_patient) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a balance entry with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN e.id;
  END IF;
  SELECT * INTO acc FROM public.balance_accounts x WHERE x.tenant_id = p_tenant AND x.patient_id = v_patient FOR UPDATE;
  IF acc.id IS NULL THEN
    INSERT INTO public.balance_accounts (tenant_id, patient_id) VALUES (p_tenant, v_patient) RETURNING * INTO acc;
  END IF;
  IF acc.balance + p_amount < 0 THEN
    RAISE EXCEPTION 'ERR_BALANCE_INSUFFICIENT: insufficient' USING ERRCODE = '55000';
  END IF;
  -- P07 (rulebook 3): what a patient asked back of a DP the clinic owes her is hers until it is paid out; nothing else spends it, in any branch
  IF p_kind IN ('use','to_package_restore','dp_correction_undo') AND acc.balance + p_amount < (
       SELECT coalesce(sum(r.amount), 0) FROM public.deposit_claims c JOIN public.refunds r ON r.tenant_id = c.tenant_id AND r.id = c.refund_id
        WHERE c.tenant_id = p_tenant AND r.patient_id = acc.patient_id AND r.state IN ('requested','approved')) THEN
    RAISE EXCEPTION 'ERR_BALANCE_INSUFFICIENT: held_for_refund' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.balance_entries (tenant_id, account_id, branch_id, kind, amount, balance_after, payment_id, charge_id, source_kind, source_id, reason,
                                      command_key, created_by, created_as)
  VALUES (p_tenant, acc.id, p_branch, p_kind, p_amount, acc.balance + p_amount, v_payment, v_charge, v_skind, v_sid, v_reason, p_key, p_staff, p_role)
  RETURNING * INTO e;
  IF v_type IS NOT NULL THEN
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (p_tenant, p_branch, v_type, 'balance_entry', e.id, p_staff, p_role,
            jsonb_strip_nulls(jsonb_build_object('entry_id', e.id, 'account_id', acc.id, 'patient_id', acc.patient_id, 'kind', p_kind,
                                                 'payment_id', v_payment, 'charge_id', v_charge, 'source_kind', v_skind, 'source_id', v_sid)));
  END IF;
  RETURN e.id;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.package_substitution_request(p_key text, p_session uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.package_actor(ARRAY['fo_cashier','manager','bc']);
  s public.package_sessions;
  pk public.packages;
  v_new uuid;
  v_price bigint;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'service_item_id' - 'reason' <> '{}'::jsonb OR coalesce(p ->> 'service_item_id', '') !~ '^[0-9a-fA-F-]{36}$'
     OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: substitution' USING ERRCODE = '22023';
  END IF;
  v_new := (p ->> 'service_item_id')::uuid;
  SELECT * INTO s FROM public.package_sessions x WHERE x.tenant_id = a.tenant_id AND x.id = p_session;
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: session not found' USING ERRCODE = 'P0002';
  END IF;
  pk := public.package_locked(a.tenant_id, s.package_id);
  SELECT * INTO s FROM public.package_sessions x WHERE x.tenant_id = a.tenant_id AND x.id = p_session FOR UPDATE;
  IF s.state NOT IN ('available','reserved') OR s.reserved_execution_id IS NOT NULL
     OR s.state = 'available' AND public.package_taken(pk) + s.allocated_value > public.package_paid(pk) THEN
    RAISE EXCEPTION 'ERR_SESSION_NOT_UNLOCKED: substitution' USING ERRCODE = 'P0422';
  END IF;
  -- set aside for a visit of another branch: that branch asks and decides (package_substitution_decide), at its price
  IF s.state = 'reserved' AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = s.tenant_id AND v.id = s.reserved_visit_id AND v.branch_id = a.branch_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: session_changed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.package_substitutions u WHERE u.tenant_id = s.tenant_id AND u.session_id = s.id AND u.state = 'pending') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: substitution_pending' USING ERRCODE = '55000';
  END IF;
  -- HYG-AUDIT-22 review H1: one dearer swap per session. Its value stays allocated_value and the difference is a separate paid line, so a
  -- later swap measured from allocated_value would bill the difference again (dearer) or keep it (cheaper), and a second approval would
  -- hide an unpaid first difference. The session stays usable on its swapped service (pay the difference, then redeem); a further change
  -- goes through Batalkan Paket.
  IF EXISTS (SELECT 1 FROM public.package_substitutions u WHERE u.tenant_id = s.tenant_id AND u.session_id = s.id AND u.state = 'approved' AND u.difference > 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: substitution_dearer' USING ERRCODE = '55000';
  END IF;
  IF v_new = s.service_item_id OR NOT EXISTS (SELECT 1 FROM public.catalog_items i WHERE i.tenant_id = a.tenant_id AND i.id = v_new AND i.kind = 'service') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: service' USING ERRCODE = '22023';
  END IF;
  v_price := public.catalog_branch_price(v_new, a.branch_id, clock_timestamp());
  IF v_price IS NULL OR v_price < 1 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: service' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.package_substitutions (tenant_id, branch_id, package_id, session_id, old_service_item_id, new_service_item_id, old_value, new_price,
                                              difference, reason, requested_by, requested_as, command_key)
    VALUES (a.tenant_id, a.branch_id, pk.id, s.id, s.service_item_id, v_new, s.allocated_value, v_price, v_price - s.allocated_value, btrim(p ->> 'reason'),
            a.staff_id, a.role, p_key)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a substitution with this key exists' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('approval', 'package_substitution', v_id, 'success', 'substitution_requested');
  RETURN v_id;
END
$function$;
