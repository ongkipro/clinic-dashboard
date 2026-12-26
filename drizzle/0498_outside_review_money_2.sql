-- 0498_outside_review_money_2: emoney
-- Second reading of 0471 (REVIEW-e-money.md): proven findings. New small readers and bodies only, no change of a table or a right.
-- treatment_unit_service, treatment_units_left, visit_session_cover_at (on 0471): a treatment changed to another service uses the unit it was billed as, on any
-- visit, in any order and after a refund; two changed items do not hold the session of a third one.
-- balance_payout_do, refund_request (on 0471): money that reached the balance from an item, a package or a DP waits for the correction of its payment too.
-- balance_payout_request (on 0471): a paylater payment that never reached the balance does not count for its branch.
-- receipt_drop_field (on 0471): a field between brackets goes with them.
-- The service a planned treatment had at a moment: the item itself, or what the doctor had changed it to by then (plan_item_service_now, with a time).
CREATE FUNCTION public.plan_item_service_at(p_tenant uuid, p_item uuid, p_at timestamptz) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $function$
  WITH RECURSIVE c AS (
    SELECT t.id, t.plan_id, t.removed_by_request_id, t.removed_at, t.catalog_version_id, 0 AS n FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.id = p_item
    UNION ALL
    SELECT o.id, o.plan_id, o.removed_by_request_id, o.removed_at, o.catalog_version_id, c.n + 1 FROM c JOIN public.plan_items o
        ON o.tenant_id = p_tenant AND o.plan_id = c.plan_id AND o.request_id = c.removed_by_request_id AND c.removed_at <= p_at)
  SELECT cv.item_id FROM c JOIN public.catalog_versions cv ON cv.tenant_id = p_tenant AND cv.id = c.catalog_version_id ORDER BY c.n DESC LIMIT 1
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.plan_item_service_at(uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- What each chosen treatment of a visit is billed as: the service it had when the bill of the choice was issued, or the one that was chosen when the bill holds
-- that one instead. It reads what the bill was issued with, so a later refund and the order of performing change nothing. No rows without such a bill.
CREATE FUNCTION public.treatment_unit_services(p_tenant uuid, p_visit uuid) RETURNS TABLE(selection_item_id uuid, service uuid)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $function$
#variable_conflict use_column
DECLARE
  b public.invoices;
  v_back uuid[] := '{}'; -- changed, but billed as the service that was chosen
  v_next uuid;
BEGIN
  SELECT i.* INTO b FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND public.invoice_is_choice(i.tenant_id, i.id)
   ORDER BY i.issued_at, i.id LIMIT 1;
  IF b.id IS NULL THEN
    RETURN;
  END IF;
  LOOP
    WITH i AS (
      SELECT si.id, ceil(si.quantity) AS units, cv.item_id AS chosen,
             CASE WHEN t.removed_by_request_id IS NULL OR si.id = ANY (v_back) THEN cv.item_id ELSE public.plan_item_service_at(p_tenant, t.id, b.issued_at) END AS billed
        FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
        LEFT JOIN public.plan_items t ON t.tenant_id = si.tenant_id AND t.id = si.plan_item_id
       WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service' AND NOT public.selection_item_dropped(si)
         AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = si.plan_item_id AND f.withdrawn_at IS NULL)
         -- given on a package session: it needs no unit of the bill
         AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND public.package_execution_covered(p_tenant, e.id)
                            AND si.plan_item_id = ANY ((public.treatment_item_chain(p_tenant, e.plan_item_id)).items))),
    s AS (
      SELECT q.service, (SELECT coalesce(sum(l.quantity), 0) FROM public.invoice_lines l
                          WHERE l.tenant_id = p_tenant AND l.invoice_id = b.id AND l.item_id = q.service AND l.plan_item_id IS NULL AND l.substitution_id IS NULL)
                      - (SELECT coalesce(sum(i.units), 0) FROM i WHERE i.billed = q.service) AS spare,
             (SELECT count(*) FROM public.package_sessions x WHERE x.tenant_id = p_tenant AND x.reserved_visit_id = p_visit AND x.service_item_id = q.service
                 AND x.state = 'reserved' AND x.reserved_execution_id IS NULL) AS sessions
        FROM (SELECT i.billed AS service FROM i UNION SELECT i.chosen FROM i) q)
    -- too few units of the new service: one goes back to the chosen service, when that has a unit to spare or no free session makes up for it
    SELECT i.id INTO v_next FROM i JOIN s n ON n.service = i.billed JOIN s c ON c.service = i.chosen
     WHERE i.billed <> i.chosen AND n.spare < 0 AND (c.spare >= i.units OR n.spare + n.sessions < 0)
     ORDER BY c.spare >= i.units DESC, i.id DESC LIMIT 1;
    EXIT WHEN NOT FOUND;
    v_back := v_back || v_next;
  END LOOP;
  RETURN QUERY
    SELECT si.id, CASE WHEN t.removed_by_request_id IS NULL OR si.id = ANY (v_back) THEN cv.item_id ELSE public.plan_item_service_at(p_tenant, t.id, b.issued_at) END
      FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
      LEFT JOIN public.plan_items t ON t.tenant_id = si.tenant_id AND t.id = si.plan_item_id
     WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service';
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_unit_services(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- on 0471: the service whose unit an item uses, by the bill of the visit it was chosen on. p_now null: an answer only when a bill gives it.
CREATE OR REPLACE FUNCTION public.treatment_unit_service(p_tenant uuid, p_visit uuid, p_item uuid, p_now uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
  k record;
  si public.selection_items;
  v_service uuid;
BEGIN
  SELECT * INTO k FROM public.treatment_item_chain(p_tenant, p_item);
  IF cardinality(k.services) = 1 THEN
    RETURN k.services[1]; -- never changed to another service
  END IF;
  SELECT s.* INTO si FROM public.selection_items s WHERE s.tenant_id = p_tenant AND s.plan_item_id = ANY (k.items) ORDER BY (s.plan_item_id = p_item) DESC, s.id DESC LIMIT 1;
  IF si.id IS NOT NULL THEN
    v_service := (SELECT u.service FROM public.treatment_unit_services(p_tenant, si.visit_id) u WHERE u.selection_item_id = si.id);
  ELSE -- no choice was confirmed: the service it had when this visit's bill was issued, when that bill holds it
    v_service := (SELECT cv.item_id FROM public.invoices i
                    JOIN public.plan_items t ON t.tenant_id = i.tenant_id AND t.id = ANY (k.items) AND t.created_at <= i.issued_at AND (t.removed_at IS NULL OR t.removed_at > i.issued_at)
                    JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                   WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND public.invoice_is_choice(i.tenant_id, i.id)
                     AND EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.item_id = cv.item_id AND l.plan_item_id IS NULL AND l.substitution_id IS NULL)
                   ORDER BY i.issued_at, i.id LIMIT 1);
  END IF;
  RETURN coalesce(v_service, CASE WHEN p_now IS NOT NULL THEN public.treatment_billed_service(p_tenant, p_item) END);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_units_left(v visits, p_item uuid, p_mode text)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  k record;
  o record;
  w record;
  u record;
  v_left numeric := 0;
  v_early numeric := 0;
  v_late numeric := 0;
  v_others numeric;
  v_took numeric;
  v_related boolean;
  v_unit uuid;
BEGIN
  SELECT * INTO k FROM public.treatment_item_chain(v.tenant_id, p_item);
  -- a changed item uses the units of the service it was billed as, never those of an item that was chosen as its other service
  v_unit := public.treatment_unit_service(v.tenant_id, v.id, p_item, NULL);
  IF v_unit IS NOT NULL THEN
    k.services := ARRAY[v_unit];
  END IF;
  SELECT * INTO o FROM public.treatment_visit_units(v.tenant_id, v.id, k.services);
  FOR w IN SELECT DISTINCT x.id, x.checked_in_at < v.checked_in_at AS early FROM public.examinations e JOIN public.visits x ON x.tenant_id = e.tenant_id AND x.id = e.visit_id
            WHERE e.tenant_id = v.tenant_id AND x.id <> v.id
              AND e.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id))) LOOP
    SELECT * INTO u FROM public.treatment_visit_units(v.tenant_id, w.id, k.services);
    -- only an earlier visit lends a paid unit: a later one, open at another branch, would spend it a second time
    -- an unpaid line lends nothing to another visit, nor does it free a unit that visit has used (0320)
    v_left := v_left + CASE WHEN w.early OR p_mode = 'billed' THEN 1 ELSE 0 END * greatest(0, CASE WHEN p_mode = 'billed' THEN u.billed - u.unpaid - u.taken
                                        ELSE public.line_units_left(v.tenant_id, u.paid_lines, u.taken, 'infinity', p_mode = 'free') END);
    -- what that visit took beyond its own bill, as that bill stood at its last start
    v_took := greatest(0, CASE WHEN p_mode = 'billed' THEN u.taken_new - u.billed
                               ELSE 0 - public.treatment_line_units_at(v.tenant_id, u.lines, u.taken_new, (SELECT coalesce(max(e.started_at), 'infinity') FROM public.treatment_executions e
                                                                                                            WHERE e.tenant_id = v.tenant_id AND e.visit_id = w.id)) END);
    IF w.early THEN
      v_early := v_early + v_took;
    ELSE
      v_late := v_late + v_took;
    END IF;
  END LOOP;
  v_others := greatest(0, v_left - v_early) - v_late;
  v_related := NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.plan_item_id = ANY (k.items) AND e.visit_id <> v.id
                             AND (e.state <> 'finished' OR e.counted OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = e.tenant_id
                                    AND b.source_kind = 'treatment_execution' AND b.source_id = e.id)))
    AND (EXISTS (SELECT 1 FROM public.plan_items t JOIN public.examinations e ON e.tenant_id = t.tenant_id AND e.id = t.examination_id
                  WHERE t.tenant_id = v.tenant_id AND t.id = ANY (k.items) AND e.visit_id <> v.id)
      OR EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = v.tenant_id AND s.plan_item_id = ANY (k.items) AND s.visit_id <> v.id)
      OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.plan_item_id = ANY (k.items) AND e.visit_id <> v.id));
  IF NOT v_related THEN -- its own bill only, less this visit's treatments of an earlier plan, which an earlier bill holds
    o.taken := greatest(0, o.taken - least(greatest(0, v_others),
      (SELECT coalesce(sum(public.treatment_item_units(e.tenant_id, e.visit_id, e.plan_item_id)), 0) FROM public.treatment_executions e
        WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND public.treatment_unit_service(e.tenant_id, e.visit_id, e.plan_item_id, public.package_plan_service(e.tenant_id, e.plan_item_id)) = ANY (k.services)
          AND (EXISTS (SELECT 1 FROM public.treatment_item_chain(e.tenant_id, e.plan_item_id) c JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = ANY (c.items)
                         JOIN public.examinations x ON x.tenant_id = t.tenant_id AND x.id = t.examination_id WHERE x.visit_id <> v.id)
               OR EXISTS (SELECT 1 FROM public.treatment_item_chain(e.tenant_id, e.plan_item_id) c JOIN public.selection_items s ON s.tenant_id = e.tenant_id AND s.plan_item_id = ANY (c.items)
                           WHERE s.visit_id <> v.id)))));
    v_others := least(0, v_others);
  END IF;
  RETURN v_others + CASE WHEN p_mode = 'billed' THEN o.billed - o.taken ELSE public.line_units_left(v.tenant_id, o.lines, o.taken, 'infinity', p_mode = 'free') END;
END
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
-- Money of this payment lies, or lay, on the patient's balance: a top-up, a moved DP, or a bill whose item or package went back to the balance.
CREATE FUNCTION public.payment_fed_balance(p_tenant uuid, p_payment uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $function$
  -- a cancelled payment (0490) and the one that takes it back brought nothing
  SELECT NOT public.payment_is_cancelled(p_tenant, p_payment) AND NOT EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.id = p_payment AND y.reverses_payment_id IS NOT NULL)
     AND (EXISTS (SELECT 1 FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.payment_id = p_payment AND al.top_up_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.payments y JOIN public.booking_deposits d ON d.tenant_id = y.tenant_id AND d.receipt_id = y.receipt_id AND d.state = 'moved_to_balance'
                  WHERE y.tenant_id = p_tenant AND y.id = p_payment)
      OR EXISTS (SELECT 1 FROM (SELECT al.invoice_line_id AS id FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.payment_id = p_payment AND al.invoice_line_id IS NOT NULL
                                UNION SELECT d.applied_line_id FROM public.payments y JOIN public.booking_deposits d ON d.tenant_id = y.tenant_id AND d.receipt_id = y.receipt_id AND d.applied_line_id IS NOT NULL
                                       WHERE y.tenant_id = p_tenant AND y.id = p_payment) x
                  JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = x.id
                 WHERE l.moved_to_balance > (SELECT coalesce(sum(r.amount), 0) FROM public.refunds r WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state = 'paid' AND r.destination = 'cash')
                    OR EXISTS (SELECT 1 FROM public.packages pk JOIN public.packages p ON p.tenant_id = pk.tenant_id AND pk.id IN (p.id, p.restored_from_id)
                                WHERE pk.tenant_id = l.tenant_id AND (pk.invoice_line_id = l.id OR pk.id = (SELECT u.package_id FROM public.package_substitutions u WHERE u.tenant_id = l.tenant_id AND u.id = l.substitution_id))
                                  AND EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = p.tenant_id AND b.amount > 0 AND b.source_kind IN ('package','package_session','package_substitution')
                                                 AND b.source_id IN (SELECT p.id UNION ALL SELECT s.id FROM public.package_sessions s WHERE s.tenant_id = p.tenant_id AND s.package_id = p.id
                                                                     UNION ALL SELECT u.id FROM public.package_substitutions u WHERE u.tenant_id = p.tenant_id AND u.package_id = p.id)))))
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payment_fed_balance(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- The way one of the payments behind this patient's balance was made is being corrected.
CREATE FUNCTION public.balance_correction_pending(p_tenant uuid, p_patient uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $function$
  SELECT EXISTS (SELECT 1 FROM public.payment_method_corrections c JOIN public.payments y ON y.tenant_id = c.tenant_id AND y.id = c.payment_id
                  WHERE c.tenant_id = p_tenant AND c.state = 'pending' AND y.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
                    AND public.payment_fed_balance(p_tenant, y.id))
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.balance_correction_pending(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_payout_do(p_tenant uuid, p_staff uuid, p_role text, p_branch uuid, p_patient uuid, p_key text, p_amount bigint, p_cause text, p_reason text, p_account jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_patient uuid := public.patient_canonical(p_tenant, p_patient);
  acc public.balance_accounts;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
BEGIN
  IF p_role = 'owner' THEN -- the owner approves; a second person asks
    RAISE EXCEPTION 'ERR_FORBIDDEN: owner_payout' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO acc FROM public.balance_accounts x WHERE x.tenant_id = p_tenant AND x.patient_id = v_patient FOR UPDATE;
  IF p_amount > coalesce(acc.balance, 0) - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.patient_id = v_patient AND r.kind = 'balance' AND r.state IN ('requested','approved')), 0) THEN
    RAISE EXCEPTION 'ERR_BALANCE_INSUFFICIENT: above_balance' USING ERRCODE = '55000';
  END IF;
  -- how this balance was paid in is being corrected: the decision comes first
  IF public.balance_correction_pending(p_tenant, v_patient) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_pending' USING ERRCODE = '55000';
  END IF;
  v_approval := public.approval_request('refund_exception', 'refund', v_id, p_reason, p_branch, p_amount);
  INSERT INTO public.refunds (id, tenant_id, branch_id, patient_id, amount, destination, state, delivered, reason, approval_id, requested_by, requested_as, command_key, cause, kind)
  VALUES (v_id, p_tenant, p_branch, v_patient, p_amount, 'cash', 'requested', false, p_reason, v_approval, p_staff, p_role, p_key, p_cause, 'balance');
  PERFORM public.refund_account_record(p_tenant, p_branch, v_id, p_account, p_staff, p_role);
  PERFORM public.audit_append('money_correction', 'refund', v_id, 'success', 'balance_payout_requested');
  RETURN jsonb_build_object('refund_id', v_id, 'state', 'requested', 'approval_id', v_approval);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.refund_request(p_key text, p_line uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  l public.invoice_lines;
  i public.invoices;
  r public.refunds;
  v_dest text;
  v_amount bigint;
  v_room bigint;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
  v_delivered boolean;
  v_qty integer;
  v_handed numeric;
  s record;
  v_fee public.consultation_fees;
  c public.refunds;
  v_cause text;
  v_kind text;
  v_complaint uuid;
  v_agreed boolean;
  v_units numeric;
  v_ask boolean;
  g record;
  v_abs uuid[] := '{}'; -- waiting money refunds the consultation fee takes whole once this refund to balance is paid
  v_abs_sum bigint := 0;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'amount' - 'destination' - 'reason' - 'returned_quantity' - 'cause' - 'complaint_id' - 'patient_agreed' - 'goods_left' - 'account' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,12}$'
     OR coalesce(p ->> 'destination', 'balance') NOT IN ('balance','cash') OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500
     OR p ? 'returned_quantity' AND (jsonb_typeof(p -> 'returned_quantity') IS DISTINCT FROM 'number' OR (p ->> 'returned_quantity') !~ '^[1-9]\d{0,4}$')
     OR coalesce(p ->> 'cause', 'patient') NOT IN ('clinic','doctor','patient') OR p ? 'complaint_id' AND coalesce(p ->> 'complaint_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
     OR p ? 'patient_agreed' AND jsonb_typeof(p -> 'patient_agreed') <> 'boolean' OR p ? 'goods_left' AND (jsonb_typeof(p -> 'goods_left') <> 'boolean' OR NOT p ? 'returned_quantity') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund' USING ERRCODE = '22023';
  END IF;
  IF p_key LIKE 'take\_off%' THEN -- the keys of Batalkan Item, which refunds_paylater trusts
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund' USING ERRCODE = '22023';
  END IF;
  v_dest := coalesce(p ->> 'destination', 'balance');
  v_amount := (p ->> 'amount')::bigint;
  v_qty := (p ->> 'returned_quantity')::integer;
  v_cause := coalesce(p ->> 'cause', 'patient'); -- P05 (rulebook 24): not said, then it is the patient's own choice, the strictest reading
  v_agreed := (p ->> 'patient_agreed')::boolean;
  -- Replay: the same key returns its refund.
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF r.id IS NOT NULL THEN
    IF r.invoice_line_id IS DISTINCT FROM p_line OR r.amount <> v_amount OR r.destination <> v_dest OR coalesce(r.cause, v_cause) <> v_cause THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a refund with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('refund_id', r.id, 'state', r.state, 'approval_id', r.approval_id,
                              'fee_deducted', coalesce((SELECT f.deducted FROM public.consultation_fees f WHERE f.tenant_id = r.tenant_id AND f.recharge_refund_id = r.id), 0));
  END IF;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.id = p_line;
  SELECT x.* INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = l.invoice_id;
  IF l.id IS NULL OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: line not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT x.* INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = l.invoice_id FOR UPDATE;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.id = p_line FOR UPDATE;
  IF i.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice %', i.state USING ERRCODE = '55000';
  END IF;
  IF i.patient_id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice_without_patient' USING ERRCODE = '55000';
  END IF;
  IF i.consultation THEN -- T-079 (r1 P1-3): a consultation fee is never refunded
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: consultation_line' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: package_line' USING ERRCODE = '55000';
  END IF;
  -- Before line_unpaid: a converted remainder is never paid on the line, so that check would always answer first.
  IF l.receivable_amount > 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: line_on_receivable' USING ERRCODE = '55000';
  END IF;
  IF l.line_total - l.cancelled_amount - public.kasir_line_paid(l.tenant_id, l.id) > 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: line_unpaid' USING ERRCODE = '55000';
  END IF;
  -- how this item was paid is being corrected: the decision comes first, a refund would block it for good (payment_correction_blocker)
  IF EXISTS (SELECT 1 FROM public.payment_method_corrections mc WHERE mc.tenant_id = l.tenant_id AND mc.state = 'pending'
                AND (EXISTS (SELECT 1 FROM public.payment_allocations al WHERE al.tenant_id = mc.tenant_id AND al.payment_id = mc.payment_id AND al.invoice_line_id = l.id)
                     OR EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = mc.tenant_id AND d.receipt_id = mc.receipt_id AND d.applied_line_id = l.id)))
     -- or how the balance it was paid with came in, when money goes out for it
     OR v_dest = 'cash' AND v_cause <> 'patient' AND EXISTS (SELECT 1 FROM public.payment_allocations al WHERE al.tenant_id = l.tenant_id AND al.invoice_line_id = l.id AND al.method = 'balance')
        AND public.balance_correction_pending(l.tenant_id, i.patient_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_pending' USING ERRCODE = '55000';
  END IF;
  -- P05 (rulebook 28): what the clinic did not deliver goes to balance only when the patient said yes to that
  IF v_dest = 'balance' AND v_cause <> 'patient' AND v_agreed IS NOT TRUE THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patient_agreed' USING ERRCODE = '22023';
  END IF;
  IF p ? 'complaint_id' THEN -- P05 (rulebook 30 C): a clinical complaint of this patient with a finding
    SELECT t.id INTO v_complaint FROM public.complaint_tasks t WHERE t.tenant_id = a.tenant_id AND t.id = (p ->> 'complaint_id')::uuid AND public.complaint_found(t)
       AND t.patient_id = ANY (public.patient_cluster(i.tenant_id, public.patient_canonical(i.tenant_id, i.patient_id)));
    IF v_complaint IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: complaint not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  -- T-079 (r1 P2-3): a pending cash refund on this line that, with this balance refund, would complete the full refund and
  -- be absorbed whole by the re-charge gives its room to this one. It is failed when this one is paid (below, or at its approval), never by a request.
  IF v_dest = 'balance' AND v_cause = 'patient' THEN
    v_abs := public.refund_absorbed(l.tenant_id, l.id, v_amount);
    v_abs_sum := coalesce((SELECT sum(x.amount) FROM public.refunds x WHERE x.tenant_id = l.tenant_id AND x.id = ANY (v_abs)), 0);
  END IF;
  v_room := public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id) + v_abs_sum;
  IF v_amount > v_room THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_above_paid' USING ERRCODE = '55000';
  END IF;
  IF v_dest = 'cash' AND public.line_paylater_left(l.tenant_id, l.id) = 0 AND (SELECT x.money FROM public.refund_legs(l.tenant_id, i.patient_id, l.id, v_amount, v_cause) x) <= 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paid_from_balance' USING ERRCODE = '55000';
  END IF;
  v_fee := NULL;
  IF v_dest = 'cash' AND v_cause = 'patient' THEN -- T-079 (plan §7.5): a cash refund the re-charge would absorb whole is a refund to balance
    v_fee := public.consultation_recharge_due(l.tenant_id, l.id, v_amount);
    IF v_fee.id IS NOT NULL AND v_fee.fee_amount >= v_amount THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_absorbed_by_fee' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF v_dest = 'cash' AND a.role = 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: an owner refunds to balance; a cash refund is requested by staff' USING ERRCODE = '42501';
  END IF;
  -- 0188: per unit. Goods that come back were delivered; other money comes out of the undelivered units first, and only what they cannot hold is
  -- a refund of something delivered (it reverses revenue).
  -- A refund that still waits already holds the undelivered units it was asked for.
  v_delivered := v_qty IS NOT NULL OR v_amount > (SELECT x.gross_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x)
                   - (SELECT coalesce(sum(y.amount), 0) FROM public.refunds y WHERE y.tenant_id = l.tenant_id AND y.invoice_line_id = ANY (public.line_group(l.tenant_id, l.id))
                         AND y.state IN ('requested','approved') AND NOT y.delivered AND y.id <> ALL (v_abs))
                 OR public.difference_delivered(l.tenant_id, l.id); -- 0211: the difference of a performed package session
  IF v_qty IS NOT NULL THEN
    -- not more than was handed over and not returned yet, nor than this line sold (unlinked lines of one product share their hand-overs)
    v_handed := least((SELECT coalesce(sum(x.quantity), 0) FROM public.dispensings d JOIN public.dispensing_lines x ON x.tenant_id = d.tenant_id AND x.dispensing_id = d.id
                        WHERE d.tenant_id = l.tenant_id AND d.state = 'handed' AND (d.invoice_line_id = l.id OR d.visit_id = i.visit_id) AND public.dispensing_billed_by(d, l))
                      - (SELECT coalesce(sum(y.returned_quantity), 0) FROM public.refunds y WHERE y.tenant_id = l.tenant_id
                          AND y.invoice_line_id = ANY (public.line_group(l.tenant_id, l.id)) AND y.state IN ('requested','approved','paid')),
                      l.quantity - (SELECT coalesce(sum(y.returned_quantity), 0) FROM public.refunds y WHERE y.tenant_id = l.tenant_id AND y.invoice_line_id = l.id
                                     AND y.state IN ('requested','approved','paid')));
    IF v_qty > v_handed THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: returned_quantity' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- P05 (rulebook 30): A = whole units that were not delivered, or goods that came back; B = part of a price, or work already done; C = harm, with its complaint
  v_units := CASE WHEN v_qty IS NOT NULL THEN v_qty ELSE round(v_amount::numeric * l.quantity / l.line_total) END;
  v_kind := CASE WHEN v_complaint IS NOT NULL THEN 'harm'
                 WHEN v_qty IS NOT NULL THEN CASE WHEN v_amount <= ceil(l.line_total::numeric * v_qty / l.quantity) THEN 'returned' ELSE 'goodwill' END
                 WHEN NOT v_delivered AND (v_amount = v_room AND public.refund_reserved(l.tenant_id, l.id) = v_abs_sum -- the rest of the line, with no other part waiting
                                              OR v_units >= 1 AND v_amount BETWEEN floor(l.line_total::numeric * v_units / l.quantity) AND ceil(l.line_total::numeric * v_units / l.quantity))
                 THEN 'undelivered' ELSE 'goodwill' END;
  v_ask := v_dest = 'cash' OR v_kind = 'harm' AND a.role <> 'owner'
           OR v_kind = 'goodwill' AND NOT coalesce((SELECT public.discount_within_limit(a.role, v.price, v.given + v_amount, clock_timestamp()) FROM public.line_left_value(l.tenant_id, l.id, v_abs[1]) v), false);
  -- 0357: goodwill was measured against more units than stay after this one
  IF NOT v_ask AND a.role <> 'owner' AND v_kind IN ('undelivered','returned') THEN
    v_ask := public.goodwill_outgrown(l.tenant_id, l.id, v_amount, v_units, v_abs, clock_timestamp());
  END IF;
  IF NOT v_ask THEN
    PERFORM public.refund_absorb(l.tenant_id, v_abs);
  ELSIF v_amount > v_room - v_abs_sum THEN -- it only waits: the other refund keeps its room
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_above_paid' USING ERRCODE = '55000';
  END IF;
  IF p ? 'account' AND v_dest <> 'cash' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: account' USING ERRCODE = '22023';
  END IF;
  IF v_ask THEN
    v_approval := public.approval_request('refund_exception', 'refund', v_id, btrim(p ->> 'reason'), i.branch_id, v_amount);
  END IF;
  r := NULL;
  r.id := v_id; r.tenant_id := a.tenant_id; r.branch_id := i.branch_id; r.patient_id := public.patient_canonical(i.tenant_id, i.patient_id);
  r.invoice_id := i.id; r.invoice_line_id := l.id; r.amount := v_amount; r.destination := v_dest; r.state := 'requested'; r.delivered := v_delivered; r.vat_reversed := 0;
  r.returned_quantity := v_qty; r.reason := btrim(p ->> 'reason'); r.approval_id := v_approval; r.requested_by := a.staff_id; r.requested_as := a.role;
  r.requested_at := clock_timestamp(); r.command_key := p_key; r.cause := v_cause; r.kind := v_kind; r.complaint_id := v_complaint; r.patient_agreed := v_agreed;
  r.goods_left := CASE WHEN v_qty IS NOT NULL THEN coalesce((p ->> 'goods_left')::boolean, true) END;
  IF v_ask THEN
    SELECT 0::bigint AS o_vat, NULL::uuid AS o_credit, NULL::uuid AS o_cash, 0::bigint AS o_deducted INTO s;
  ELSE
    SELECT * INTO s FROM public.refund_settle(r, a.staff_id, a.role, NULL);
    r.state := 'paid'; r.vat_reversed := s.o_vat; r.balance_entry_id := s.o_credit; r.paid_by := a.staff_id; r.paid_as := a.role; r.paid_at := clock_timestamp();
  END IF;
  INSERT INTO public.refunds SELECT (r).*;
  PERFORM public.refund_account_record(a.tenant_id, i.branch_id, v_id, p -> 'account', a.staff_id, a.role);
  PERFORM public.audit_append('money_correction', 'refund', v_id, 'success', CASE WHEN NOT v_ask THEN 'refund_to_balance' WHEN v_dest = 'cash' THEN 'refund_cash_requested' ELSE 'refund_requested' END);
  RETURN jsonb_build_object('refund_id', v_id, 'state', r.state, 'approval_id', v_approval, 'kind', v_kind, 'fee_deducted', coalesce(s.o_deducted, 0));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_payout_request(p_key text, p_patient uuid, p_branch uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  r public.refunds;
  v_branch uuid := coalesce(a.branch_id, p_branch);
BEGIN
  IF p_key IS NULL OR p_key LIKE 'take\_off%' OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'amount' - 'cause' - 'reason' - 'account' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,11}$' OR coalesce(p ->> 'cause', '') NOT IN ('clinic','doctor','patient')
     OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: payout' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF r.id IS NOT NULL THEN
    IF r.kind IS DISTINCT FROM 'balance' OR r.patient_id <> public.patient_canonical(a.tenant_id, p_patient) OR r.amount <> (p ->> 'amount')::bigint THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a refund with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('refund_id', r.id, 'state', r.state, 'approval_id', r.approval_id);
  END IF;
  IF a.branch_id IS NOT NULL AND p_branch IS NOT NULL AND p_branch <> a.branch_id OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: another branch' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients pt WHERE pt.tenant_id = a.tenant_id AND pt.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  -- a provider takes a paylater refund off the payout of the branch that took the payment: asked at another one, both branches would wait for the wrong amount
  -- lazy: paylater money of two branches on one balance is not split, either branch may ask it back; keep the branch per entry when that happens
  IF public.balance_paylater_left(a.tenant_id, p_patient) > 0
     AND NOT EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = a.tenant_id AND y.branch_id = v_branch AND y.method = 'paylater' AND NOT y.is_simulated AND public.payment_fed_balance(y.tenant_id, y.id)
                        AND y.patient_id = ANY (public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient)))) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paylater_other_branch' USING ERRCODE = '55000';
  END IF;
  RETURN public.balance_payout_do(a.tenant_id, a.staff_id, a.role, v_branch, p_patient, p_key, (p ->> 'amount')::bigint, p ->> 'cause', btrim(p ->> 'reason'), p -> 'account');
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.receipt_drop_field(p_body text, p_field text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  -- the line that holds only this field goes, words included; next to another field (0407) the field goes with the words before it: "Total {{x}} · PPN {{y}}"
  -- first on its line it takes the sign after it along: "PPN {{y}} · Total {{x}}"
  -- between brackets it goes with them: "Total {{x}} (termasuk PPN {{y}})"; next to another field there only the field and its sign
  SELECT coalesce(string_agg(regexp_replace(regexp_replace(regexp_replace(regexp_replace(x.line, '\s*\([^(){}]*\{\{' || replace(p_field, '.', '\.') || '\}\}[^(){}]*\)', '', 'g'),
                                            '(\()[^(){}]*\{\{' || replace(p_field, '.', '\.') || '\}\}\s*[·|,;/–-]?\s*', '\1'), '^[^{}]*\{\{' || replace(p_field, '.', '\.') || '\}\}\s*[·|,;/–-]?\s*', ''),
                                            '[^{}]*\{\{' || replace(p_field, '.', '\.') || '\}\}', '', 'g'), E'\n' ORDER BY x.n), '')
    FROM regexp_split_to_table(p_body, E'\n') WITH ORDINALITY x(line, n)
   WHERE position('{{' || p_field || '}}' IN x.line) = 0 OR position('{{' IN replace(x.line, '{{' || p_field || '}}', '')) > 0
$function$;
