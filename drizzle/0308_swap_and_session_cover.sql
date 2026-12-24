-- 0308_swap_and_session_cover: r-package. Outside review of the packages, second part (REVIEW-r-package.md).

-- The check of package_reserve, now also for a swap of a session that is set aside: the bill holds this service and no unit of it is left for a session.
-- A unit of free care (P06) is not one that a session could pay.
CREATE FUNCTION public.visit_service_billed(p_tenant uuid, p_visit uuid, p_service uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT b.units > 0 AND EXISTS (SELECT 1 FROM public.selections c WHERE c.tenant_id = p_tenant AND c.visit_id = p_visit)
     AND b.units + (SELECT count(*) FROM public.package_sessions x WHERE x.tenant_id = p_tenant AND x.reserved_visit_id = p_visit AND x.service_item_id = p_service
                       AND x.state IN ('reserved','redeemed','reversed'))
      >= (SELECT coalesce(sum(ceil(si.quantity)), 0) FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
           WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service' AND cv.item_id = p_service
             AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = si.plan_item_id AND f.withdrawn_at IS NULL))
       + (SELECT coalesce(sum(t.qty), 0) FROM public.clinical_requests q JOIN public.plan_items t ON t.tenant_id = q.tenant_id AND t.id = q.added_item_id
            JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
           WHERE q.tenant_id = p_tenant AND q.visit_id = p_visit AND cv.item_id = p_service AND public.addition_of_visit(p_tenant, p_visit, t.id)
             AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = t.id AND f.withdrawn_at IS NULL))
    FROM (SELECT coalesce(sum(l.quantity), 0) AS units FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
           WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND NOT i.consultation AND l.item_id = p_service AND l.substitution_id IS NULL
             AND NOT public.consultation_line_refunded(l.tenant_id, l.id, NULL, NULL)) b
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_service_billed(uuid, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
-- package_reserve: the check above in one place.
CREATE OR REPLACE FUNCTION public.package_reserve(p_key text, p_package uuid, p_visit uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.package_actor(ARRAY['fo_cashier','manager']);
  v public.visits;
  pk public.packages;
  s public.package_sessions;
  v_service uuid;
  v_need bigint;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'service_item_id' <> '{}'::jsonb
     OR p ? 'service_item_id' AND coalesce(p ->> 'service_item_id', '') !~ '^[0-9a-fA-F-]{36}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reserve' USING ERRCODE = '22023';
  END IF;
  v_service := (p ->> 'service_item_id')::uuid;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit AND x.branch_id = a.branch_id FOR UPDATE;
  IF NOT FOUND OR v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  pk := public.package_locked(a.tenant_id, p_package);
  -- T-082 (PR-93, DATA-67): the visit's patient is the owner's or an active beneficiary of a sharing package, checked under the
  -- package row lock (package_locked) together with the paid value below, so two beneficiaries never reserve beyond it.
  IF NOT public.package_patient_may_use(pk.tenant_id, pk.id, v.patient_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: package not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM 1 FROM public.package_sessions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id ORDER BY x.seq FOR UPDATE;
  SELECT * INTO s FROM public.package_sessions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id AND x.state = 'available'
     AND (v_service IS NULL OR x.service_item_id = v_service) ORDER BY x.seq LIMIT 1;
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_SESSION_NOT_UNLOCKED: no_session' USING ERRCODE = 'P0422';
  END IF;
  -- The visit's bill already holds this service (not refunded in full) and no unit of it is left for a session: the patient would pay with money and with the
  -- session. Same visit lock as invoice_issue, so of a bill and a reservation at the same moment only the first stands. Before a bill, or before the choice is
  -- confirmed (which item the bill pays is then open), nothing changes.
  IF public.visit_service_billed(v.tenant_id, v.id, s.service_item_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: service_billed' USING ERRCODE = '55000';
  END IF;
  v_need := public.package_taken(pk) + s.allocated_value - public.package_paid(pk);
  IF v_need > 0 THEN
    RAISE EXCEPTION 'ERR_SESSION_NOT_UNLOCKED: need %', v_need USING ERRCODE = 'P0422';
  END IF;
  UPDATE public.package_sessions SET state = 'reserved', reserved_visit_id = v.id, beneficiary_patient_id = public.patient_canonical(v.tenant_id, v.patient_id),
         version = version + 1 WHERE tenant_id = s.tenant_id AND id = s.id;
  PERFORM public.package_sync_vat(pk.tenant_id, pk.id, clock_timestamp());
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (pk.tenant_id, v.branch_id, 'SessionReserved', 'package_session', s.id, a.staff_id, a.role,
          jsonb_build_object('session_id', s.id, 'package_id', pk.id, 'visit_id', v.id));
  PERFORM public.audit_append('settings_change', 'package_session', s.id, 'success', 'session_reserved');
  RETURN jsonb_build_object('session_id', s.id);
END
$function$;
--> statement-breakpoint
-- package_substitution_decide: two cheaper swaps, or a swap and a reservation, gave back more than was paid; no answer counted as yes; a session set aside for a visit
-- was swapped to a service its bill already holds.
CREATE OR REPLACE FUNCTION public.package_substitution_decide(p_substitution uuid, p_approve boolean, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.package_actor(ARRAY['doctor','facility_head']);
  u public.package_substitutions;
  pk public.packages;
  s public.package_sessions;
  sv public.catalog_versions;
  v_split record;
  v_pkp boolean;
  v_now timestamptz; -- 0211: the ledger finds the VAT of this swap by it
BEGIN
  SELECT * INTO u FROM public.package_substitutions x WHERE x.tenant_id = a.tenant_id AND x.id = p_substitution AND x.branch_id = a.branch_id;
  IF u.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: substitution not found' USING ERRCODE = 'P0002';
  END IF;
  IF u.requested_by = a.staff_id THEN
    RAISE EXCEPTION 'ERR_APPROVER_IS_REQUESTER: substitution' USING ERRCODE = 'P0422';
  END IF;
  pk := public.package_locked(a.tenant_id, u.package_id);
  SELECT * INTO u FROM public.package_substitutions x WHERE x.tenant_id = a.tenant_id AND x.id = p_substitution FOR UPDATE;
  SELECT * INTO s FROM public.package_sessions x WHERE x.tenant_id = a.tenant_id AND x.id = u.session_id FOR UPDATE;
  IF u.state <> 'pending' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: substitution_decided' USING ERRCODE = '55000';
  END IF;
  IF p_approve IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision' USING ERRCODE = '22023';
  END IF;
  IF NOT p_approve THEN
    IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
    END IF;
    UPDATE public.package_substitutions SET state = 'declined', decided_by = a.staff_id, decided_as = a.role, decided_at = clock_timestamp(), decision_reason = btrim(p_reason)
     WHERE tenant_id = u.tenant_id AND id = u.id;
    PERFORM public.audit_append('approval', 'package_substitution', u.id, 'success', 'substitution_declined');
    RETURN jsonb_build_object('state', 'declined');
  END IF;
  IF s.state NOT IN ('available','reserved') OR s.reserved_execution_id IS NOT NULL OR s.service_item_id <> u.old_service_item_id OR s.allocated_value <> u.old_value THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: session_changed' USING ERRCODE = '55000';
  END IF;
  -- the request checked this; another swap or a reservation can have taken the paid value since
  IF s.state = 'available' AND u.difference < 0 AND public.package_taken(pk) + s.allocated_value > public.package_paid(pk) THEN
    RAISE EXCEPTION 'ERR_SESSION_NOT_UNLOCKED: substitution' USING ERRCODE = 'P0422';
  END IF;
  SELECT x.* INTO sv FROM public.catalog_versions x WHERE x.tenant_id = u.tenant_id AND x.item_id = u.new_service_item_id AND x.state = 'active';
  -- set aside for a visit of another branch, or for one whose bill already holds the new service; or the new service is no longer offered
  IF sv.id IS NULL OR s.state = 'reserved' AND (NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = s.tenant_id AND v.id = s.reserved_visit_id AND v.branch_id = a.branch_id)
                                                OR public.visit_service_billed(s.tenant_id, s.reserved_visit_id, u.new_service_item_id)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: session_changed' USING ERRCODE = '55000';
  END IF;
  v_now := clock_timestamp();
  UPDATE public.package_substitutions SET state = 'approved', decided_by = a.staff_id, decided_as = a.role, decided_at = v_now, decision_reason = NULLIF(btrim(coalesce(p_reason, '')), '')
   WHERE tenant_id = u.tenant_id AND id = u.id;
  v_pkp := EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = pk.tenant_id AND i.id = pk.invoice_id AND i.is_pkp_at_issue);
  IF u.difference < 0 THEN
    SELECT * INTO v_split FROM public.tax_vat_split(u.new_price, sv.tax_category, v_pkp);
    UPDATE public.package_sessions SET service_item_id = u.new_service_item_id, allocated_value = u.new_price, tax_category = sv.tax_category, tax_basis = sv.tax_basis,
           vat_base = v_split.base, vat_amount = v_split.vat, vat_recognised_amount = least(vat_recognised_amount, v_split.vat),
           vat_recognised_at = CASE WHEN least(vat_recognised_amount, v_split.vat) > 0 THEN vat_recognised_at END, version = version + 1
     WHERE tenant_id = s.tenant_id AND id = s.id;
    UPDATE public.packages SET moved_to_balance = moved_to_balance - u.difference WHERE tenant_id = pk.tenant_id AND id = pk.id;
    PERFORM public.balance_post(pk.tenant_id, pk.patient_id, a.branch_id, 'from_substitution', -u.difference,
                                jsonb_build_object('source_kind', 'package_substitution', 'source_id', u.id), 'substitution:' || u.id::text, a.staff_id, a.role);
    PERFORM public.package_sync_vat(pk.tenant_id, pk.id, v_now);
  ELSE
    UPDATE public.package_sessions SET service_item_id = u.new_service_item_id, tax_category = sv.tax_category, tax_basis = sv.tax_basis, version = version + 1
     WHERE tenant_id = s.tenant_id AND id = s.id;
  END IF;
  PERFORM public.audit_append('approval', 'package_substitution', u.id, 'success', 'substitution_approved');
  RETURN jsonb_build_object('state', 'approved', 'difference', u.difference);
END
$function$;
--> statement-breakpoint
-- visit_session_cover: a session went to a chosen item the bill already paid, and the added item it was set aside for was billed as well.
-- visit_session_cover_at holds the answer; p_start is the item that is being started: its execution row is there before its session is bound to it.
CREATE FUNCTION public.visit_session_cover_at(p_tenant uuid, p_visit uuid, p_start uuid)
 RETURNS TABLE(plan_item_id uuid, selection_item_id uuid, service_item_id uuid, session_id uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH f AS (SELECT x.plan_item_id FROM public.visit_free_items x WHERE x.tenant_id = p_tenant AND x.visit_id = p_visit AND x.withdrawn_at IS NULL),
  s AS (
    SELECT x.id, x.service_item_id, x.package_id, x.seq, e.plan_item_id AS bound
      FROM public.package_sessions x LEFT JOIN public.treatment_executions e ON e.tenant_id = x.tenant_id AND e.id = x.reserved_execution_id
     WHERE x.tenant_id = p_tenant AND x.reserved_visit_id = p_visit AND x.state IN ('reserved','redeemed','reversed')),
  w AS (
    SELECT t.id AS item, si.id AS sel, cv.item_id AS service, 0 AS later
      FROM public.selection_items si
      JOIN public.plan_items t ON t.tenant_id = si.tenant_id AND t.id = si.plan_item_id AND t.qty = 1
      JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
     WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service' AND si.quantity = 1 AND EXISTS (SELECT 1 FROM s)
    UNION ALL
    SELECT t.id, NULL, cv.item_id, 1
      FROM public.clinical_requests q
      JOIN public.plan_items t ON t.tenant_id = q.tenant_id AND t.id = q.added_item_id AND t.qty = 1
      JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
     WHERE q.tenant_id = p_tenant AND q.visit_id = p_visit AND EXISTS (SELECT 1 FROM s) AND public.addition_of_visit(p_tenant, p_visit, t.id)),
  -- (the chain: when the doctor changed the selected item after the choice, its successor was treated)
  b AS (SELECT DISTINCT ON (w.item) w.item, w.sel, w.service, s.id AS session FROM w JOIN s
           ON s.bound = w.item OR w.later = 0 AND s.bound IS NOT NULL AND w.item = ANY ((public.treatment_item_chain(p_tenant, s.bound)).items) ORDER BY w.item, s.id),
  fs AS (SELECT s.id, s.service_item_id, row_number() OVER (PARTITION BY s.service_item_id ORDER BY s.package_id, s.seq) AS n FROM s WHERE s.bound IS NULL),
  fw0 AS (SELECT w.*, row_number() OVER (PARTITION BY w.service, w.later ORDER BY w.item) AS n, count(*) OVER (PARTITION BY w.service, w.later) AS cnt FROM w
          WHERE NOT EXISTS (SELECT 1 FROM b WHERE b.item = w.item) AND NOT EXISTS (SELECT 1 FROM f WHERE f.plan_item_id = w.item)
            -- already treated without a session, or an addition already on a bill (not refunded in full): that one is paid as billed
            AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id = w.item
                              AND (e.state <> 'finished' AND w.item IS DISTINCT FROM p_start OR e.counted))
            AND (w.later = 0 OR NOT EXISTS (SELECT 1 FROM public.addition_line(p_tenant, p_visit, w.item) l WHERE l.id IS NOT NULL AND NOT public.consultation_line_refunded(l.tenant_id, l.id, NULL, NULL)))),
  -- units of a chosen service the bill holds and no other item has used: the last items of that service are paid with them, not by a session
  pd AS (SELECT q.service, q.units - (SELECT coalesce(sum(ceil(si.quantity)), 0) FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
                                       WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service' AND cv.item_id = q.service
                                         AND NOT EXISTS (SELECT 1 FROM fw0 WHERE fw0.sel = si.id) AND NOT EXISTS (SELECT 1 FROM b WHERE b.sel = si.id)
                                         AND NOT EXISTS (SELECT 1 FROM f WHERE f.plan_item_id = si.plan_item_id)) AS units
           FROM (SELECT l.item_id AS service, sum(l.quantity) AS units FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                  WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND NOT i.consultation AND l.substitution_id IS NULL AND l.plan_item_id IS NULL
                    AND NOT public.consultation_line_refunded(l.tenant_id, l.id, NULL, NULL) AND EXISTS (SELECT 1 FROM fs) GROUP BY l.item_id) q),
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
REVOKE ALL ON FUNCTION public.visit_session_cover_at(uuid, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.visit_session_cover(p_tenant uuid, p_visit uuid)
 RETURNS TABLE(plan_item_id uuid, selection_item_id uuid, service_item_id uuid, session_id uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT * FROM public.visit_session_cover_at(p_tenant, p_visit, NULL)
$function$;
--> statement-breakpoint
-- package_covering_session: at the start only the item a session is for takes it (visit_session_cover): never one that a bill already pays. Chosen items of one
-- service may start in any order; before the choice there is nothing to compare with.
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
     AND (EXISTS (SELECT 1 FROM public.visit_session_cover_at(p_tenant, p_visit, p_item) c WHERE c.session_id = s.id AND (c.plan_item_id = p_item
                    OR NOT public.addition_of_visit(p_tenant, p_visit, p_item) AND NOT public.addition_of_visit(p_tenant, p_visit, c.plan_item_id)))
       OR NOT EXISTS (SELECT 1 FROM public.selections c WHERE c.tenant_id = p_tenant AND c.visit_id = p_visit) AND NOT public.addition_of_visit(p_tenant, p_visit, p_item))
   ORDER BY s.package_id, s.seq LIMIT 1
$function$;
--> statement-breakpoint
-- package_session_reversal_get: what other people wrote about a session is read at the branch of the request, as in the list; owner and finance everywhere.
CREATE OR REPLACE FUNCTION public.package_session_reversal_get(p_session uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.package_actor(ARRAY['owner','manager','fo_cashier','finance','auditor','doctor','nurse','therapist','facility_head']);
  s public.package_sessions;
  pk public.packages;
  r public.package_session_reversals;
  e public.treatment_executions;
  v_block text;
  v_open boolean;
  v_answers boolean;
  v_room boolean := a.role IN ('doctor','nurse','therapist','facility_head'); -- 0225: the room sees no price
  v_text boolean := a.role <> 'auditor'; -- 0225: the reasons may name a patient, whom the auditor sees masked
BEGIN
  SELECT * INTO s FROM public.package_sessions x WHERE x.tenant_id = a.tenant_id AND x.id = p_session;
  v_answers := s.reserved_execution_id IS NOT NULL AND public.package_session_reversal_answers(a.tenant_id, s.reserved_execution_id, a.staff_id, a.role, a.branch_id);
  IF s.id IS NULL OR a.role IN ('doctor','nurse','therapist','facility_head') AND NOT v_answers THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: session not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = a.tenant_id AND x.id = s.package_id;
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = a.tenant_id AND x.id = s.reserved_execution_id;
  SELECT * INTO r FROM public.package_session_reversals x WHERE x.tenant_id = a.tenant_id AND x.session_id = s.id ORDER BY x.requested_at DESC, x.id DESC LIMIT 1;
  v_block := public.package_session_reversal_block(s);
  v_text := v_text AND (a.role IN ('owner','finance') OR r.branch_id = a.branch_id);
  v_open := coalesce(r.state IN ('requested','confirmed','approved'), false);
  RETURN jsonb_build_object('session_id', s.id, 'seq', s.seq, 'state', s.state, 'value', CASE WHEN NOT v_room THEN s.allocated_value END, 'redeemed_at', s.redeemed_at, 'visit_id', s.reserved_visit_id,
    'service', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = s.tenant_id AND cv.item_id = s.service_item_id AND cv.state = 'active' LIMIT 1),
    'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = s.tenant_id AND b.id = s.redeemed_branch_id),
    'package', jsonb_build_object('id', pk.id, 'state', pk.state, 'name', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id)),
    'owner_patient_id', pk.patient_id, 'patient', public.kasir_patient_json(s.tenant_id, coalesce(s.beneficiary_patient_id, pk.patient_id), a.role = 'auditor'),
    'performer', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = e.tenant_id AND x.id = public.treatment_performer_of(e.tenant_id, e.id)),
    'blocked', v_block, 'can_request', a.role IN ('fo_cashier','manager') AND s.redeemed_branch_id = a.branch_id AND v_block IS NULL AND NOT v_open,
    'can_answer', coalesce(r.state = 'requested' AND v_answers AND r.requested_by <> a.staff_id, false),
    'can_decide', coalesce(r.state = 'confirmed' AND a.role = 'owner' AND a.staff_id NOT IN (r.requested_by, r.answered_by), false),
    'materials', coalesce((SELECT jsonb_agg(jsonb_build_object('line_id', m.line_id, 'name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'quantity', trunc(m.quantity),
                             'unopened', coalesce((SELECT (u ->> 'quantity')::numeric FROM jsonb_array_elements(coalesce(r.unopened, '[]'::jsonb)) u WHERE u ->> 'line_id' = m.line_id::text), 0),
                             'recounted', public.package_material_recounted(s.tenant_id, s.reserved_execution_id, m.batch_id, m.depot_id))
                             ORDER BY lb.name, b.batch_no, m.line_id)
                             FROM public.package_session_materials(s.tenant_id, s.reserved_execution_id) m
                             JOIN public.stock_items i ON i.tenant_id = s.tenant_id AND i.id = m.item_id
                             JOIN public.stock_batches b ON b.tenant_id = s.tenant_id AND b.id = m.batch_id
                             CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
                            WHERE m.quantity >= 1), '[]'::jsonb),
    'request', CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('id', r.id, 'state', r.state, 'reason', CASE WHEN v_text THEN r.request_reason END, 'at', r.requested_at,
        'by', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = r.tenant_id AND x.id = r.requested_by), 'by_role', r.requested_as,
        'answer', CASE WHEN v_text THEN r.answer_reason END, 'answered_at', r.answered_at, 'answered_as', r.answered_as,
        'answered_by', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = r.tenant_id AND x.id = r.answered_by),
        'decision', CASE WHEN v_text THEN r.decision_reason END, 'decided_at', r.decided_at,
        'decided_by', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = r.tenant_id AND x.id = r.decided_by),
        'amount', CASE WHEN NOT v_room THEN r.amount END, 'to', CASE WHEN r.state = 'approved' THEN CASE WHEN r.balance_entry_id IS NULL THEN 'package' ELSE 'balance' END END) END);
END
$function$
;
--> statement-breakpoint
-- package_extension_get: the same for the reason of an extension, which can be medical.
CREATE OR REPLACE FUNCTION public.package_extension_get(p_package uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  pk public.packages;
  r record;
  v_own boolean;
  v_live boolean;
  v_limit integer := coalesce((public.setting_value_at('SET-49') #>> '{}')::integer, 0);
  v_used boolean;
BEGIN
  SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = a.tenant_id AND x.id = p_package;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: package not found' USING ERRCODE = 'P0002';
  END IF;
  v_own := a.role = 'owner' OR a.role = 'manager' AND a.branch_id = pk.sold_branch_id;
  v_live := pk.state = 'active' AND public.package_ends_at(pk) > clock_timestamp() AND pk.restored_from_id IS NULL;
  v_used := EXISTS (SELECT 1 FROM public.package_extensions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id AND x.kind = 'patient');
  SELECT * INTO r FROM public.package_restorable(pk);
  RETURN jsonb_build_object('id', pk.id, 'state', pk.state, 'patient_ref', public.kasir_patient_json(pk.tenant_id, pk.patient_id, a.role = 'auditor'),
    'name', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id),
    'sold_branch', (SELECT jsonb_build_object('id', b.id, 'name', b.name) FROM public.branches b WHERE b.tenant_id = pk.tenant_id AND b.id = pk.sold_branch_id),
    'sold_on', public.tax_local_date(pk.tenant_id, pk.created_at, pk.sold_branch_id), 'last_day', public.package_last_day(pk),
    'today', public.tax_local_date(pk.tenant_id, clock_timestamp(), pk.sold_branch_id), 'ended', public.package_ends_at(pk) <= clock_timestamp(),
    'own_branch', v_own, 'restored_from_id', pk.restored_from_id,
    'patient', jsonb_build_object('available', v_own AND v_live AND v_limit > 0 AND NOT v_used, 'limit', v_limit, 'used', v_used),
    'clinic', jsonb_build_object('available', v_own AND v_live),
    'medical', jsonb_build_object('available', a.role = 'owner' AND v_live AND public.package_medical_until(pk) > public.package_last_day(pk), 'until', public.package_medical_until(pk),
      'doctors', CASE WHEN a.role = 'owner' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id) FROM public.staff s
        WHERE s.tenant_id = pk.tenant_id AND EXISTS (SELECT 1 FROM public.staff_roles sr WHERE sr.tenant_id = s.tenant_id AND sr.staff_id = s.id AND sr.role = 'doctor')), '[]'::jsonb) ELSE '[]'::jsonb END),
    'restore', jsonb_build_object('available', v_own AND pk.state = 'expired' AND pk.restored_from_id IS NULL AND r.value > 0 AND NOT r.taxed
        AND NOT EXISTS (SELECT 1 FROM public.packages x WHERE x.tenant_id = pk.tenant_id AND x.restored_from_id = pk.id),
      'sessions', r.sessions, 'value', r.value, 'closed_sessions', r.closed_sessions, 'taxed', r.taxed,
      'package_id', (SELECT x.id FROM public.packages x WHERE x.tenant_id = pk.tenant_id AND x.restored_from_id = pk.id)),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'days', x.days, 'lost_from', x.lost_from, 'lost_until', x.lost_until,
        'old_last_day', public.tax_local_date(x.tenant_id, x.old_end, x.branch_id), 'new_last_day', public.tax_local_date(x.tenant_id, x.new_end, x.branch_id),
        'amount', x.amount, 'reason', CASE WHEN v_own THEN x.reason END, 'at', x.created_at, 'by_role', x.created_as,
        'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.created_by),
        'doctor', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.doctor_staff_id)) ORDER BY x.created_at DESC, x.id DESC)
        FROM public.package_extensions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id), '[]'::jsonb));
END
$function$
;
--> statement-breakpoint
-- Outside review of 0297: two people in one record at the same time. The second undo took the money of the first for the kept person's, so the clinic would pay one use
-- twice; and money that came back from a purchase of the one paid with the money of the other went to who bought.
-- patient_merge_third: a record of somebody else who was in this record too, as another undo said or because it was hers from before.
CREATE FUNCTION public.patient_merge_third(m patient_merges, p_kind text, p_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.patient_merges o WHERE o.tenant_id = m.tenant_id AND o.survivor_id = m.survivor_id AND o.merged_id <> m.merged_id AND o.undone_at IS NOT NULL
                    AND (EXISTS (SELECT 1 FROM public.patient_merge_moves mv WHERE mv.tenant_id = o.tenant_id AND mv.merge_id = o.id AND mv.role = 'source' AND mv.object_kind = p_kind AND mv.object_id = p_id)
                      OR o.merged_id = (SELECT r.patient FROM public.patient_merge_root(m.tenant_id, p_kind, p_id) r)))
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_merge_third(patient_merges, text, uuid) FROM PUBLIC;
--> statement-breakpoint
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
        second := second + used; owed := owed - used; v := v - used; put := put + v;
      ELSE -- a purchase undone: the money goes back to whose money paid it
        IF (lent ->> k)::bigint > 0 THEN
          used := least(v, (lent ->> k)::bigint, greatest(owed, 0));
          second := second + used; owed := owed - used; v := v - used; lent := lent || jsonb_build_object(k, (lent ->> k)::bigint - used);
        ELSIF (lent ->> k)::bigint < 0 THEN
          used := least(v, -(lent ->> k)::bigint, greatest(-owed, 0));
          own := own + used; owed := owed + used; v := v - used; lent := lent || jsonb_build_object(k, (lent ->> k)::bigint + used);
        END IF;
        IF (lent3 ->> k)::bigint > 0 THEN
          used := least(v, (lent3 ->> k)::bigint);
          third := third + used; v := v - used; lent3 := lent3 || jsonb_build_object(k, (lent3 ->> k)::bigint - used);
        ELSIF (lent3 ->> k)::bigint < 0 THEN
          used := least(v, -(lent3 ->> k)::bigint);
          own := own + used; v := v - used; lent3 := lent3 || jsonb_build_object(k, (lent3 ->> k)::bigint + used);
        END IF;
      END IF;
      IF who = 'merged' THEN second := second + v; ELSIF who = 'third' THEN third := third + v; ELSE own := own + v; END IF;
    ELSIF who = 'merged' THEN
      used := least(second, v); second := second - used; v := v - used;
      used := least(own, v); own := own - used; owed := owed - used; v := v - used;
      third := third - v;
      IF k IS NOT NULL THEN
        lent := lent || jsonb_build_object(k, coalesce((lent ->> k)::bigint, 0) - used); lent3 := lent3 || jsonb_build_object(k, coalesce((lent3 ->> k)::bigint, 0) + v);
      END IF;
    ELSIF who = 'third' THEN
      used := least(third, v); third := third - used; v := v - used;
      used := least(own, v); own := own - used; v := v - used;
      second := second - v; owed := owed + v;
      IF k IS NOT NULL THEN
        lent := lent || jsonb_build_object(k, coalesce((lent ->> k)::bigint, 0) + v); lent3 := lent3 || jsonb_build_object(k, coalesce((lent3 ->> k)::bigint, 0) - used);
      END IF;
    ELSE -- third last: the other undo counted the two people of this one as one, and their money as spent first
      used := least(own, v); own := own - used; v := v - used;
      used := least(second, v); second := second - used; owed := owed + used; v := v - used;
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
