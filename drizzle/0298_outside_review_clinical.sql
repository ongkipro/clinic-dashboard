-- 0298_outside_review_clinical: r-clinical (outside review of 24 Dec 2026: clinical, treatment room and pharmacy functions; R3)
-- Functions only, each from its newest body; signatures, volatility, SECURITY DEFINER, search_path, grants and locks are unchanged. No table, column or row changes.

-- 1. intake_verify (0218): an allergy that warns does not turn into 'Tidak tahu' without a reason, and a correction settles every record of it.
CREATE OR REPLACE FUNCTION public.intake_verify(p_exam uuid, p_fact uuid, p_decision text, p_value text, p_shown timestamptz) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft_late(p_exam);
  v_old text; -- the allergy that warns, when this fact is one
  v_next uuid;
  v_version integer;
BEGIN
  IF p_shown IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: shown_version' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.intake_facts f LEFT JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id AND i.state = 'sent'
              WHERE f.tenant_id = e.tenant_id AND f.id = p_fact AND (i.id IS NOT NULL OR f.intake_id IS NULL)
                AND f.patient_id = ANY (public.patient_cluster(e.tenant_id, public.patient_canonical(e.tenant_id, e.patient_id)))
                AND coalesce((public.intake_decision_latest(f.tenant_id, f.id)).verified_at, i.sent_at, f.created_at) <> p_shown) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: stale_version' USING ERRCODE = '55000';
  END IF;
  SELECT lower(c ->> 'value') INTO v_old FROM public.intake_facts f, jsonb_array_elements(public.exam_cautions(e.tenant_id, e.patient_id)) c
   WHERE f.tenant_id = e.tenant_id AND f.id = p_fact AND f.kind = 'allergy'
     AND lower(c ->> 'value') = lower(coalesce((public.intake_decision_latest(f.tenant_id, f.id)).corrected_value, f.value));
  -- Rule 109: an allergy that warns is cleared by allergy_decide, with its reason. "Tidak tahu" warns nobody either (exam_cautions).
  IF p_decision = 'corrected' AND lower(btrim(p_value)) IN ('tidak ada alergi','tidak tahu') AND v_old IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  v_version := public.intake_verify(p_exam, p_fact, p_decision, p_value);
  -- As allergy_decide: a correction settles every record of the same allergy, which the caution shows once.
  WHILE p_decision = 'corrected' AND lower(btrim(p_value)) <> v_old LOOP
    SELECT (c ->> 'fact_id')::uuid INTO v_next FROM jsonb_array_elements(public.exam_cautions(e.tenant_id, e.patient_id)) c WHERE lower(c ->> 'value') = v_old;
    EXIT WHEN NOT FOUND;
    PERFORM public.intake_verify(p_exam, v_next, p_decision, p_value);
  END LOOP;
  RETURN v_version;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_verify(uuid, uuid, text, text, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.intake_verify(uuid, uuid, text, text, timestamptz) TO clinic_app;--> statement-breakpoint

-- 2. exam_moved (0219): a hand-over keeps the reason and the text of a clearing that another branch has overtaken.
CREATE OR REPLACE FUNCTION public.exam_moved(a record, e public.examinations, p_kind text, p_to uuid, p_reason text, p_note text) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF NOT public.exam_receiver_ok(e.tenant_id, p_to, e.branch_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: no_valid_licence' USING ERRCODE = '22023';
  END IF;
  PERFORM public.exam_draft_copied(e, p_kind, p_to, p_reason, p_note, a.staff_id, a.role);
  -- A decision on a fact (an allergy above all) stays in force as the first doctor's own; the second doctor decides again on the sheet, over
  -- the row of the examination. So every decision of the first doctor is kept, also one that another branch has overtaken since.
  INSERT INTO public.intake_verifications (tenant_id, branch_id, fact_id, decision, corrected_value, cleared_value, clear_reason, verified_by, verified_at)
  SELECT w.tenant_id, w.branch_id, w.fact_id, w.decision, w.corrected_value, w.cleared_value, w.clear_reason, w.verified_by, w.verified_at
    FROM public.intake_verifications w
   WHERE w.tenant_id = e.tenant_id AND w.examination_id = e.id AND w.verified_by = e.author_id
     AND NOT EXISTS (SELECT 1 FROM public.intake_verifications c WHERE c.tenant_id = w.tenant_id AND c.fact_id = w.fact_id AND c.examination_id IS NULL
                        AND c.verified_by = w.verified_by AND c.verified_at = w.verified_at);
  DELETE FROM public.face_map_marks WHERE tenant_id = e.tenant_id AND examination_id = e.id; -- in the copy
  UPDATE public.examinations SET author_id = p_to, subjective = NULL, objective = NULL, assessment = NULL, plan_note = NULL, template_key = NULL,
         template_values = '{}'::jsonb, vitals = '{}'::jsonb, icd10_codes = '{}'::text[], safety_answers = '{}'::jsonb, updated_at = clock_timestamp()
   WHERE tenant_id = e.tenant_id AND id = e.id;
  -- Everyone concerned but the one who did it: the two doctors, and the facility head at a takeover.
  INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
  SELECT e.tenant_id, 'exam_handed_over', s, e.branch_id, 'visit', e.visit_id, a.staff_id FROM unnest(ARRAY[e.author_id, p_to]) s WHERE s <> a.staff_id;
  IF p_kind = 'taken' THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
    VALUES (e.tenant_id, 'exam_handed_over', 'facility_head', e.branch_id, 'visit', e.visit_id, a.staff_id);
  END IF;
  PERFORM public.exam_changed(e.branch_id, 'ExaminationHandedOver', 'examination', e.id, 'examination_' || p_kind,
    jsonb_build_object('examination_id', e.id, 'visit_id', e.visit_id, 'branch_id', e.branch_id, 'from_staff_id', e.author_id, 'to_staff_id', p_to));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_moved(record, public.examinations, text, uuid, text, text) FROM PUBLIC;--> statement-breakpoint

-- 3. consent_state (0271): a treatment refused, wanted and refused again leaves the consent of the others standing.
CREATE OR REPLACE FUNCTION public.consent_state(p_tenant uuid, p_plan uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.plan_id = p_plan AND t.removed_at IS NULL)
                   AND NOT EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.plan_id = p_plan AND t.removed_at IS NULL
                                      AND NOT public.consent_refused(p_tenant, p_plan, t.id)) THEN 'refused'
              WHEN k.id IS NULL THEN 'none'
              WHEN k.captured_at + make_interval(days => coalesce(
                     (SELECT (v.value)::int FROM public.setting_versions v
                       WHERE v.tenant_id = p_tenant AND v.key = 'SET-47' AND v.state = 'active' AND v.branch_id IS NULL
                         AND v.effective_from <= k.captured_at
                       ORDER BY v.effective_from DESC, v.id DESC LIMIT 1),
                     (public.setting_default('SET-47'))::int)) <= now() THEN 'outdated'
              -- A refusal that ended after this consent was signed: the patient signs again.
              WHEN EXISTS (SELECT 1 FROM public.procedure_consents r JOIN public.procedure_consent_items i ON i.tenant_id = r.tenant_id AND i.consent_id = r.id
                             JOIN public.plan_items t ON t.tenant_id = i.tenant_id AND t.id = i.plan_item_id AND t.removed_at IS NULL
                            WHERE r.tenant_id = p_tenant AND r.plan_id = p_plan AND r.refuse_reason IS NOT NULL AND r.withdrawn_at > k.captured_at
                              AND NOT public.consent_refused(p_tenant, p_plan, t.id) /* refused again: nothing to sign for */) THEN 'outdated'
              WHEN EXISTS (
                WITH plan AS (SELECT stage, catalog_version_id AS ver, coalesce(dose_unit, '') AS unit, sum(qty) AS qty, sum(dose_micro) AS dose
                                FROM public.plan_items WHERE tenant_id = p_tenant AND plan_id = p_plan AND removed_at IS NULL AND NOT public.consent_refused(p_tenant, p_plan, id) GROUP BY 1, 2, 3),
                     cons AS (SELECT stage, catalog_version_id AS ver, coalesce(dose_unit, '') AS unit, sum(qty) AS qty, sum(dose_micro) AS dose
                                FROM public.procedure_consent_items ci WHERE tenant_id = k.tenant_id AND consent_id = k.id
                                 -- What the patient refused after signing is no longer covered, also when it was taken out of the plan and put back as a new item.
                                 AND NOT EXISTS (SELECT 1 FROM public.procedure_consents r JOIN public.procedure_consent_items ri ON ri.tenant_id = r.tenant_id AND ri.consent_id = r.id
                                                  WHERE r.tenant_id = p_tenant AND r.plan_id = p_plan AND r.refuse_reason IS NOT NULL AND r.version > k.version AND ri.plan_item_id = ci.plan_item_id)
                               GROUP BY 1, 2, 3)
                SELECT 1 FROM plan LEFT JOIN cons USING (stage, ver, unit)
                 WHERE cons.ver IS NULL OR plan.qty > cons.qty OR coalesce(plan.dose, 0) > coalesce(cons.dose, 0)) THEN 'outdated'
              WHEN public.consent_terms_changed(k) THEN 'outdated' -- 0271: dearer now, or another product or area
              ELSE 'active' END
    FROM (SELECT p_tenant AS t) s
    LEFT JOIN public.procedure_consents k ON k.tenant_id = p_tenant AND k.plan_id = p_plan AND k.state = 'active'
$$;--> statement-breakpoint

-- 4. consent_terms_changed (0276): an item put back in the plan is not covered by what was signed for the one taken out.
CREATE OR REPLACE FUNCTION public.consent_terms_changed(k public.procedure_consents) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.consent_rule_on(k.tenant_id, k.branch_id, 'text') AND EXISTS (
    SELECT 1 FROM public.procedure_consent_items ci
      JOIN public.plan_items t ON t.tenant_id = ci.tenant_id AND t.id = ci.plan_item_id AND t.removed_at IS NULL
     CROSS JOIN LATERAL public.consent_item_cost(t.tenant_id, k.branch_id, t) now_
      LEFT JOIN LATERAL (SELECT n.scopes FROM public.procedure_explanations n WHERE n.tenant_id = k.tenant_id AND n.plan_id = k.plan_id AND n.explained_at > k.captured_at AND n.scopes <> '{}'::jsonb -- an explanation under the old text names nothing
                          ORDER BY n.explained_at DESC, n.id DESC LIMIT 1) n ON true
     WHERE ci.tenant_id = k.tenant_id AND ci.consent_id = k.id
       AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.plan_item_id = t.id)
       AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id)
       -- Signed as costing nothing (package, linked care): the price list alone is no rise, a bill is.
       AND (ci.estimated_cost IS NOT NULL AND now_.cost > ci.estimated_cost AND NOT (ci.estimated_cost = 0 AND now_.basis = 'price')
         OR n.scopes IS NOT NULL AND n.scopes ->> t.id::text IS DISTINCT FROM ci.scope))
    -- Taken out and added again after a signature under the new text: price, product and area of the new item were never signed for.
    OR public.consent_rule_on(k.tenant_id, k.branch_id, 'text')
       AND EXISTS (SELECT 1 FROM public.procedure_consent_items ci WHERE ci.tenant_id = k.tenant_id AND ci.consent_id = k.id AND ci.estimated_cost IS NOT NULL)
       AND EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = k.tenant_id AND t.plan_id = k.plan_id AND t.removed_at IS NULL
                      AND NOT EXISTS (SELECT 1 FROM public.procedure_consent_items ci WHERE ci.tenant_id = k.tenant_id AND ci.consent_id = k.id AND ci.plan_item_id = t.id)
                      AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.plan_item_id = t.id)
                      AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id))
$$;--> statement-breakpoint

-- 5. treatment_visit_units (0188): one paid unit, one start, also when the item's own bill of an earlier visit was refunded.
CREATE OR REPLACE FUNCTION public.treatment_visit_units(p_tenant uuid, p_visit uuid, p_services uuid[],
                                             OUT billed numeric, OUT taken numeric, OUT taken_new numeric, OUT lines uuid[], OUT paid_lines uuid[], OUT unpaid numeric)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH l AS (SELECT il.id, il.quantity, il.line_total - il.cancelled_amount - il.receivable_amount - public.kasir_line_paid(il.tenant_id, il.id) <= 0 AS paid
               FROM public.invoices i JOIN public.invoice_lines il ON il.tenant_id = i.tenant_id AND il.invoice_id = i.id
              WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND NOT i.consultation AND il.item_id = ANY (p_services)
                AND il.plan_item_id IS NULL AND il.substitution_id IS NULL),
  e AS (SELECT public.treatment_item_units(p_tenant, p_visit, x.plan_item_id) AS units, x.started_at FROM public.treatment_executions x
         WHERE x.tenant_id = p_tenant AND x.visit_id = p_visit AND public.treatment_billed_service(p_tenant, x.plan_item_id) = ANY (p_services)
           AND (x.state <> 'finished' OR x.counted OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.source_kind = 'treatment_execution' AND b.source_id = x.id))
           AND NOT public.package_execution_covered(p_tenant, x.id) AND NOT public.addition_of_visit(p_tenant, p_visit, x.plan_item_id)
           -- its own line, unless that was refunded before the start or is not paid: then the start took a unit of this visit's bill (treatment_payment_blocker)
           AND NOT EXISTS (SELECT 1 FROM public.treatment_own_line(p_tenant, p_visit, x.plan_item_id) o
                            WHERE o.id IS NOT NULL AND public.kasir_line_paid(p_tenant, o.id) >= o.line_total - o.cancelled_amount
                              AND public.line_units_left(p_tenant, ARRAY[o.id], 0, x.started_at, false) >= public.treatment_item_units(p_tenant, p_visit, x.plan_item_id)))
  SELECT (SELECT coalesce(sum(l.quantity), 0) FROM l), (SELECT coalesce(sum(e.units), 0) FROM e),
         (SELECT coalesce(sum(e.units) FILTER (WHERE e.started_at >= public.refund_net_cutover()), 0) FROM e),
         (SELECT coalesce(array_agg(l.id), '{}') FROM l), (SELECT coalesce(array_agg(l.id) FILTER (WHERE l.paid), '{}') FROM l),
         (SELECT coalesce(sum(l.quantity) FILTER (WHERE NOT l.paid), 0) FROM l)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_visit_units(uuid, uuid, uuid[]) FROM PUBLIC;--> statement-breakpoint

-- 6. treatment_units_left (0188): a visit does not start on what a later visit has paid for itself.
CREATE OR REPLACE FUNCTION public.treatment_units_left(v public.visits, p_item uuid, p_mode text) RETURNS numeric
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k record;
  o record;
  w record;
  u record;
  v_left numeric := 0;
  v_early numeric := 0;
  v_late numeric := 0;
  v_others numeric;
  v_related boolean;
BEGIN
  SELECT * INTO k FROM public.treatment_item_chain(v.tenant_id, p_item);
  SELECT * INTO o FROM public.treatment_visit_units(v.tenant_id, v.id, k.services);
  FOR w IN SELECT DISTINCT x.id, x.checked_in_at < v.checked_in_at AS early FROM public.examinations e JOIN public.visits x ON x.tenant_id = e.tenant_id AND x.id = e.visit_id
            WHERE e.tenant_id = v.tenant_id AND x.id <> v.id
              AND e.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id))) LOOP
    SELECT * INTO u FROM public.treatment_visit_units(v.tenant_id, w.id, k.services);
    -- only an earlier visit lends a paid unit: a later one, open at another branch, would spend it a second time
    -- an unpaid line lends nothing to another visit; its own visit's treatments are counted against it first
    v_left := v_left + CASE WHEN w.early OR p_mode = 'billed' THEN 1 ELSE 0 END * greatest(0, CASE WHEN p_mode = 'billed' THEN u.billed - u.unpaid - greatest(0, u.taken - u.unpaid)
                                        ELSE public.line_units_left(v.tenant_id, u.paid_lines, greatest(0, u.taken - u.unpaid), 'infinity', p_mode = 'free') END);
    IF w.early THEN
      v_early := v_early + greatest(0, u.taken_new - u.billed);
    ELSE
      v_late := v_late + greatest(0, u.taken_new - u.billed);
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
  IF NOT v_related THEN -- its own bill only, less this visit's treatments that no earlier bill holds
    o.taken := greatest(0, o.taken - greatest(0, v_others));
    v_others := least(0, v_others);
  END IF;
  RETURN v_others + CASE WHEN p_mode = 'billed' THEN o.billed - o.taken ELSE public.line_units_left(v.tenant_id, o.lines, o.taken, 'infinity', p_mode = 'free') END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_units_left(public.visits, uuid, text) FROM PUBLIC;--> statement-breakpoint

-- 7. product_bill_blocker (0232): a released medicine that was paid since does not leave while its refund waits.
CREATE OR REPLACE FUNCTION public.product_bill_blocker(d public.dispensings) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_line uuid := public.dispensing_exact_line(d);
  v_open integer;
  x record;
BEGIN
  -- the patient's no comes first: a release says it may go out before it is paid, not that it is wanted
  IF EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = d.tenant_id AND n.dispensing_id = d.id AND n.ended_at IS NULL) THEN
    RETURN 'not_taken';
  END IF;
  -- its own line, or the visit's unlinked lines of the item; the undone ones only say that money went back
  SELECT bool_or(public.refund_reserved(l.tenant_id, l.id) > 0) AS pending, bool_or(l.moved_to_balance > 0) AS refunded,
         bool_or(public.discount_pending(l.tenant_id, l.id) OR public.kasir_line_paid(l.tenant_id, l.id) + l.receivable_amount < l.line_total - l.cancelled_amount) AS unpaid
    INTO x
    FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
   WHERE i.tenant_id = d.tenant_id AND i.visit_id = d.visit_id AND i.state = 'issued' AND (l.id = v_line OR v_line IS NULL AND public.dispensing_billed_by(d, l));
  IF x.pending THEN
    RETURN 'refund_pending'; -- also when released: the money is on its way back
  END IF;
  IF EXISTS (SELECT 1 FROM public.dispensing_releases r WHERE r.tenant_id = d.tenant_id AND r.dispensing_id = d.id) THEN
    RETURN NULL;
  END IF;
  v_open := public.product_units_open(d);
  IF v_open > 0 THEN
    RETURN CASE WHEN x.refunded THEN 'refunded' WHEN v_open < ceil(d.quantity) THEN 'partly_billed' ELSE 'not_billed' END;
  END IF;
  RETURN CASE WHEN x.unpaid OR EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = d.tenant_id AND v.id = d.visit_id AND v.payment = 'blocked') THEN 'payment_unpaid' END;
END
$$;--> statement-breakpoint

-- 8. dispensing_compounding (0266): a preparation of which a part was lost is made again.
CREATE OR REPLACE FUNCTION public.dispensing_compounding(d public.dispensings) RETURNS public.medicine_compoundings
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.* FROM public.medicine_compoundings c JOIN public.stock_batches b ON b.tenant_id = c.tenant_id AND b.id = c.batch_id
   WHERE c.tenant_id = d.tenant_id AND c.dispensing_id = d.id AND (b.quantity >= d.quantity AND public.stock_unfit_reason(b) IS NULL AND (public.dispensing_until(d) IS NULL OR b.expiry >= public.dispensing_until(d))
            AND public.stock_local_date(c.tenant_id, c.branch_id, clock_timestamp()) <= public.stock_local_date(c.tenant_id, c.branch_id, c.at) + public.compounding_wait_days(d.external_use) OR d.state IN ('handed','cancelled')) ORDER BY c.at DESC, c.id DESC LIMIT 1
$$;--> statement-breakpoint

-- 9. dispensing_split (0266): the limit counts the parts that wait, and the rest keeps the rules of the day the product was asked for.
CREATE OR REPLACE FUNCTION public.dispensing_split(p_key text, p_dispensing uuid, p_quantity numeric) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  pi public.prescription_items;
  s record;
  v_line uuid;
  v_block text;
  v_done integer;
  v_limit integer;
  v_rest uuid;
  v_days integer;
  v_id uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_quantity IS NULL OR p_quantity <> trunc(p_quantity) OR d.quantity <> trunc(d.quantity) OR NOT (p_quantity > 0 AND p_quantity < d.quantity) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: split_quantity' USING ERRCODE = '22023';
  END IF;
  IF d.state NOT IN ('queued','prepared') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  IF (public.dispensing_compounding(d)).id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_made' USING ERRCODE = '55000';
  END IF;
  v_line := coalesce(d.invoice_line_id, public.dispensing_exact_line(d));
  IF d.prescription_item_id IS NOT NULL THEN
    SELECT * INTO pi FROM public.prescription_items x WHERE x.tenant_id = d.tenant_id AND x.id = d.prescription_item_id;
    SELECT * INTO s FROM public.prescription_item_state(pi);
    v_done := s.parts; v_limit := s.part_limit;
  ELSE
    SELECT count(*) INTO v_done FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.state = 'handed' AND x.invoice_line_id = v_line;
    v_done := v_done + CASE WHEN d.part > 1 AND NOT EXISTS (SELECT 1 FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.invoice_line_id = v_line AND x.part = 1) THEN 1 ELSE 0 END;
    v_limit := coalesce((public.setting_value_at('SET-48', NULL, clock_timestamp()) ->> 'sebagian')::integer, 4);
  END IF;
  -- the parts that still wait count too: this one is counted below
  v_done := v_done + (SELECT count(*) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.id <> d.id AND x.state IN ('queued','prepared')
                         AND (x.invoice_line_id = v_line OR x.prescription_item_id = d.prescription_item_id));
  -- this part and at least one more after it
  IF v_done + 2 > v_limit THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: last_part' USING ERRCODE = '55000';
  END IF;
  v_days := ceil(d.supply_days * p_quantity / d.quantity);
  IF v_line IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = d.tenant_id AND n.dispensing_id = d.id AND n.ended_at IS NULL) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_taken' USING ERRCODE = '55000';
    ELSIF d.prescription_item_id IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: split_after_payment' USING ERRCODE = '55000';
    END IF;
    IF d.prescription_item_id IS NULL OR public.product_units_open(d) < d.quantity THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: split_not_possible' USING ERRCODE = '55000';
    END IF;
    UPDATE public.dispensings SET quantity = p_quantity, supply_days = v_days WHERE tenant_id = d.tenant_id AND id = d.id;
  ELSE
    v_block := public.dispensing_blocker(d);
    IF v_block IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
    END IF;
    UPDATE public.dispensings SET quantity = p_quantity, supply_days = v_days WHERE tenant_id = d.tenant_id AND id = d.id;
    INSERT INTO public.dispensings (tenant_id, branch_id, visit_id, patient_id, invoice_line_id, prescription_item_id, stock_item_id, quantity, external_use, supply_days, part, queued_at)
    SELECT d.tenant_id, d.branch_id, NULL, i.patient_id, l.id, d.prescription_item_id, d.stock_item_id, d.quantity - p_quantity, d.external_use, CASE WHEN d.supply_days IS NOT NULL THEN greatest(1, d.supply_days - v_days) END,
           1 + coalesce((SELECT max(x.part) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.invoice_line_id = l.id), 1),
           d.queued_at -- the rules of the day it was asked for
      FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id WHERE l.tenant_id = d.tenant_id AND l.id = v_line
    RETURNING id INTO v_rest;
  END IF;
  BEGIN
    INSERT INTO public.dispensing_splits (tenant_id, branch_id, dispensing_id, rest_dispensing_id, quantity_before, quantity_now, command_key, by, "as")
    VALUES (d.tenant_id, d.branch_id, d.id, v_rest, d.quantity, p_quantity, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'dispensing_split');
  RETURN v_id;
END
$$;--> statement-breakpoint

-- 10. dispense_hand_over (0266): what was made for one patient never goes to another.
CREATE OR REPLACE FUNCTION public.dispense_hand_over(p_key text, p_dispensing uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  ck constant text[] := public.dispensing_checks(d);
  v_made public.medicine_compoundings;
  v_note text := NULLIF(btrim(coalesce(p ->> 'exception_note', '')), '');
  v_block text;
  v_l record;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'checks' - 'exception_note' - 'batches' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'checks') IS DISTINCT FROM 'object'
     OR (SELECT count(*) FROM jsonb_object_keys(p -> 'checks') k) <> cardinality(ck)
     OR EXISTS (SELECT 1 FROM unnest(ck) c WHERE jsonb_typeof(p -> 'checks' -> c) IS DISTINCT FROM 'boolean')
     OR p ? 'batches' AND (jsonb_typeof(p -> 'batches') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'batches') NOT BETWEEN 1 AND 20) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the seven checks' USING ERRCODE = '22023';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) NOT BETWEEN 3 AND 500
     OR (EXISTS (SELECT 1 FROM unnest(ck) c WHERE p -> 'checks' -> c = 'false'::jsonb)) <> (v_note IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: checks_incomplete' USING ERRCODE = '22023';
  END IF;
  IF d.state <> 'prepared' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  v_block := public.dispensing_blocker(d);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  END IF;
  -- 0253 (STOCK-06): from the clinic's own start date a medicine leaves only with the days it lasts
  IF d.supply_days IS NULL AND public.dispensing_medicine(d) AND public.pharmacy_rules_on(d.tenant_id, d.branch_id, d.queued_at) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: days_missing' USING ERRCODE = '55000';
  END IF;
  IF public.dispensing_compounded(d) THEN -- STOCK-21
    v_made := public.dispensing_compounding(d);
    IF v_made.id IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN EXISTS (SELECT 1 FROM public.medicine_compoundings c WHERE c.tenant_id = d.tenant_id AND c.dispensing_id = d.id) THEN 'compound_too_old' ELSE 'not_compounded' END
        USING ERRCODE = '55000';
    ELSIF NOT EXISTS (SELECT 1 FROM public.labels l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id AND l.last_printed_at >= v_made.at) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: label_not_printed' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF d.external_use AND p -> 'checks' -> 'label' = 'true'::jsonb
     AND NOT EXISTS (SELECT 1 FROM public.labels l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id AND l.kind = 'external_use') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: label_not_printed' USING ERRCODE = '55000';
  END IF;
  -- The batches: the pharmacist's (each fit in the depot, summing to the quantity) or FEFO; aggregated per batch.
  BEGIN
    IF p ? 'batches' THEN
      IF (SELECT count(DISTINCT x ->> 'batch_id') <> count(*) OR sum((x ->> 'quantity')::numeric) <> d.quantity
            OR bool_or(NOT ((x ->> 'quantity')::numeric > 0 AND scale((x ->> 'quantity')::numeric) <= 4))
            OR bool_or(NOT EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id AND b.branch_id = d.branch_id
                                    AND b.id = (x ->> 'batch_id')::uuid AND b.item_id = d.stock_item_id))
            FROM jsonb_array_elements(p -> 'batches') x) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: batches' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.dispensing_lines (tenant_id, branch_id, dispensing_id, batch_id, quantity)
      SELECT d.tenant_id, d.branch_id, d.id, (x ->> 'batch_id')::uuid, (x ->> 'quantity')::numeric FROM jsonb_array_elements(p -> 'batches') x;
    ELSE
      INSERT INTO public.dispensing_lines (tenant_id, branch_id, dispensing_id, batch_id, quantity)
      SELECT d.tenant_id, d.branch_id, d.id, f.batch_id, sum(f.take) FROM public.dispensing_batches(d, d.depot_id) f GROUP BY f.batch_id;
    END IF;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: batches' USING ERRCODE = '22023';
  END;
  -- 0253: no hand-over from a batch that ends before the medicine does, nor of a compounded medicine from another preparation
  IF EXISTS (SELECT 1 FROM public.dispensing_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
              WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id AND (b.expiry < public.dispensing_until(d) OR v_made.batch_id <> b.id
                   OR EXISTS (SELECT 1 FROM public.medicine_compoundings c WHERE c.tenant_id = b.tenant_id AND c.batch_id = b.id AND c.dispensing_id <> d.id))) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: batch_too_short' USING ERRCODE = 'P0422';
  END IF;
  -- Lock the batches then the depot's holdings in id order (lock order), re-assert fitness, move.
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id
     AND b.id IN (SELECT l.batch_id FROM public.dispensing_lines l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id) ORDER BY b.id FOR UPDATE;
  PERFORM 1 FROM public.batch_holdings h WHERE h.tenant_id = d.tenant_id AND h.depot_id = d.depot_id
     AND h.batch_id IN (SELECT l.batch_id FROM public.dispensing_lines l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id) ORDER BY h.id FOR UPDATE;
  FOR v_l IN SELECT * FROM public.dispensing_lines l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id ORDER BY l.batch_id LOOP
    PERFORM public.stock_assert_fit_depot(d.tenant_id, v_l.batch_id, d.depot_id, v_l.quantity);
    PERFORM public.material_vial_take(d.tenant_id, v_l.batch_id, d.depot_id,
      least(v_l.quantity, coalesce((SELECT v.remaining FROM public.opened_vials v WHERE v.tenant_id = d.tenant_id AND v.batch_id = v_l.batch_id AND v.depot_id = d.depot_id
                                     AND v.state = 'open' AND public.stock_vial_unfit(v) IS NULL), 0)));
    PERFORM public.stock_move_depot(d.tenant_id, v_l.batch_id, d.depot_id, 'dispense', -v_l.quantity, NULL, 'dispensing', d.id, a.staff_id, a.role, NULL);
  END LOOP;
  BEGIN
    UPDATE public.dispensings SET state = 'handed', handed_at = clock_timestamp(), handed_by = a.staff_id, hand_key = p_key, checks = p -> 'checks', exception_note = v_note
     WHERE tenant_id = d.tenant_id AND id = d.id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a handover with this key exists' USING ERRCODE = '23505';
  END;
  -- T-105 r8 G-VAT-S1 >>
  -- a visit selection product handed over: its exact linked live line recognises the delivered share's VAT now (BILL-6 earlier of payment
  -- or delivery; HYG-023 mechanism). Already paid → 0 more (the payment recognised it). Unlinked / fractional / counter / prescription: none.
  PERFORM public.vat_line_deliver(dl.tenant_id, dl.id, greatest(ceil(d.quantity), (SELECT sum(ceil(x.quantity)) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.state = 'handed' AND (x.invoice_line_id = dl.id OR x.id = dl.dispensing_id OR x.selection_item_id = dl.selection_item_id)))::bigint, dl.quantity, clock_timestamp(), d.id)
     FROM public.invoice_lines dl JOIN public.invoices di ON di.tenant_id = dl.tenant_id AND di.id = dl.invoice_id AND di.state = 'issued'
    WHERE dl.tenant_id = d.tenant_id AND (dl.id = public.dispensing_exact_line(d) AND dl.dispensing_id = d.id
       OR d.selection_item_id IS NOT NULL AND d.quantity = trunc(d.quantity) AND dl.selection_item_id = d.selection_item_id
       OR d.part > 1 AND dl.id = d.invoice_line_id); -- 0253: a later part, over all the parts handed so far
  -- T-105 r8 G-VAT-S1 <<
  IF d.visit_id IS NOT NULL THEN
    PERFORM public.pharmacy_visit_steps(d.tenant_id, d.visit_id);
  END IF;
  PERFORM public.audit_append('sign', 'dispensing', d.id, 'success', 'dispensing_handed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (d.branch_id, CASE WHEN d.prescription_item_id IS NOT NULL THEN 'MedicationDispensed' ELSE 'ProductHandedOver' END, 'dispensing', d.id,
          jsonb_strip_nulls(jsonb_build_object('dispensing_id', d.id, 'visit_id', d.visit_id, 'invoice_line_id', d.invoice_line_id)));
END
$function$;--> statement-breakpoint
