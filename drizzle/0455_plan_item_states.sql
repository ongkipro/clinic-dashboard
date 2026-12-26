-- 0455_plan_item_states (u-close-clinical, CW-2)
-- On the second visit Diskusi Pilihan ticked the whole plan again, paid treatments too, and Kasir made a second bill: nothing told the choice what the
-- patient has already chosen, paid or received. plan_item_states says it per item of the active plans; plan_options and exam_sheet hand it to the pages and
-- selection_confirm refuses to sell more than the rest of an item that was already taken, unless the line says "again" (Beli Lagi).
--
-- Units of one item: qty = done + paid + chosen + rest (never below 0).
--   done    given: treatments that count (package sessions and linked care too), products handed over, packages bought
--   paid    paid and still to be given: the units the treatment room would accept as payment today (treatment_units_left), shared out over the items of the
--           same service, the ones chosen before first; a refund, a void and units moved to the balance are out of it by the same rule
--   chosen  on the way: chosen on another open visit and not billed yet, billed and not paid, or paid on a later visit
--   rest    what is still to be sold
CREATE FUNCTION public.plan_item_states(p_tenant uuid, p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v public.visits;
  v_canon uuid;
  v_cluster uuid[];
  r record;
  k record;
  l public.invoice_lines;
  v_done numeric;
  v_paid numeric;
  v_chosen numeric;
  v_own numeric;
  v_need numeric;
  v_part numeric;
  v_sessions integer;
  v_service text;
  v_used jsonb := '{}';
  v_out jsonb := '{}';
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = p_tenant AND x.id = p_visit;
  IF NOT FOUND THEN
    RETURN v_out;
  END IF;
  v_canon := public.patient_canonical(p_tenant, v.patient_id);
  v_cluster := public.patient_cluster(p_tenant, v_canon);
  -- a patient who never chose, paid, received or holds anything: every item is still to be sold, and the caller reads a missing state so
  IF NOT EXISTS (SELECT 1 FROM public.selections s WHERE s.tenant_id = p_tenant AND s.patient_id = ANY (v_cluster) AND s.visit_id <> v.id)
     AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.patient_id = ANY (v_cluster) AND NOT i.consultation)
     AND NOT EXISTS (SELECT 1 FROM public.visits w JOIN public.treatment_executions e ON e.tenant_id = w.tenant_id AND e.visit_id = w.id WHERE w.tenant_id = p_tenant AND w.patient_id = ANY (v_cluster))
     AND NOT EXISTS (SELECT 1 FROM public.packages p WHERE p.tenant_id = p_tenant AND p.patient_id = ANY (v_cluster))
     AND NOT EXISTS (SELECT 1 FROM public.package_beneficiaries p WHERE p.tenant_id = p_tenant AND p.patient_id = ANY (v_cluster)) THEN
    RETURN v_out;
  END IF;
  FOR r IN SELECT t.id, t.qty, t.created_at, it.id AS item, it.kind,
                  EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = p_tenant AND s.plan_item_id = t.id AND s.visit_id <> v.id) AS before
             FROM public.care_plans c JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
             JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
             JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
            WHERE c.tenant_id = p_tenant AND c.state = 'active' AND c.patient_id = ANY (v_cluster)
            ORDER BY before DESC, t.stage, t.created_at, t.id LOOP
    v_done := 0; v_paid := 0; v_chosen := 0; v_own := 0; v_sessions := 0;
    SELECT * INTO k FROM public.treatment_item_chain(p_tenant, r.id); -- with the items it replaced
    IF r.kind = 'product' THEN
      SELECT coalesce(sum(ceil(d.quantity)) FILTER (WHERE d.state = 'handed'), 0), coalesce(sum(ceil(d.quantity)) FILTER (WHERE d.state <> 'handed'), 0) INTO v_done, v_chosen
        FROM public.selection_items s JOIN public.dispensings d ON d.tenant_id = s.tenant_id AND d.selection_item_id = s.id
       WHERE s.tenant_id = p_tenant AND s.plan_item_id = ANY (k.items) AND s.visit_id <> v.id AND d.state <> 'cancelled' AND NOT public.selection_item_dropped(s);
    ELSIF r.kind = 'package' THEN
      SELECT count(*) INTO v_done FROM public.packages p WHERE p.tenant_id = p_tenant AND p.patient_id = ANY (v_cluster) AND p.item_id = r.item AND p.state <> 'cancelled' AND p.created_at >= r.created_at;
      SELECT count(*) INTO v_chosen FROM public.visit_package_choices c JOIN public.visits w ON w.tenant_id = c.tenant_id AND w.id = c.visit_id AND w.closed_at IS NULL
       WHERE c.tenant_id = p_tenant AND c.plan_item_id = r.id AND c.visit_id <> v.id AND c.withdrawn_at IS NULL AND public.visit_package_choice_sale(c) IS NULL;
    ELSIF r.kind = 'service' THEN
      SELECT coalesce(sum(public.treatment_item_units(p_tenant, e.visit_id, e.plan_item_id)), 0) INTO v_done
        FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.plan_item_id = ANY (k.items) AND (e.state <> 'finished' OR e.counted);
      -- given on this visit without a payment (from before 0188): it is still to be sold, so that Kasir can bill it
      SELECT coalesce(sum(public.treatment_item_units(p_tenant, e.visit_id, e.plan_item_id)), 0) INTO v_own
        FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = v.id AND e.plan_item_id = ANY (k.items) AND (e.state <> 'finished' OR e.counted)
         AND NOT public.package_execution_covered(e.tenant_id, e.id);
      IF v_own > 0 THEN
        v_done := v_done - least(v_own, greatest(0, 0 - public.treatment_units_left(v, r.id, 'kept')));
        v_own := 0;
      END IF;
      -- chosen elsewhere: per visit and service, shared out in the order of the choice
      SELECT coalesce(sum(greatest(0, least(x.units, x.waiting - x.earlier))), 0) INTO v_chosen FROM (
        SELECT ceil(s.quantity) AS units,
               (SELECT coalesce(sum(ceil(q.quantity)), 0) FROM public.selection_items q JOIN public.catalog_versions qv ON qv.tenant_id = q.tenant_id AND qv.id = q.catalog_version_id
                 WHERE q.tenant_id = p_tenant AND q.visit_id = w.id AND q.kind = 'service' AND qv.item_id = cv.item_id AND q.id < s.id AND NOT public.selection_item_dropped(q)) AS earlier,
               CASE WHEN u.billed > 0 AND w.checked_in_at < v.checked_in_at THEN u.unpaid
                    WHEN u.billed > 0 THEN public.line_units_left(p_tenant, u.lines, u.taken, 'infinity', false)
                    WHEN w.closed_at IS NULL THEN
                      (SELECT coalesce(sum(ceil(q.quantity)), 0) FROM public.selection_items q JOIN public.catalog_versions qv ON qv.tenant_id = q.tenant_id AND qv.id = q.catalog_version_id
                        WHERE q.tenant_id = p_tenant AND q.visit_id = w.id AND q.kind = 'service' AND qv.item_id = cv.item_id AND NOT public.selection_item_dropped(q))
                      - (SELECT coalesce(sum(public.treatment_item_units(p_tenant, e.visit_id, e.plan_item_id)), 0) FROM public.treatment_executions e
                          WHERE e.tenant_id = p_tenant AND e.visit_id = w.id AND public.treatment_billed_service(p_tenant, e.plan_item_id) = cv.item_id AND (e.state <> 'finished' OR e.counted))
                    ELSE 0 END AS waiting
          FROM public.selection_items s JOIN public.visits w ON w.tenant_id = s.tenant_id AND w.id = s.visit_id
          JOIN public.catalog_versions cv ON cv.tenant_id = s.tenant_id AND cv.id = s.catalog_version_id
         CROSS JOIN LATERAL public.treatment_visit_units(p_tenant, w.id, ARRAY[cv.item_id]) u
         WHERE s.tenant_id = p_tenant AND s.plan_item_id = ANY (k.items) AND s.visit_id <> v.id AND s.kind = 'service' AND NOT public.selection_item_dropped(s)) x;
      -- a line of its own (an addition)
      l := public.treatment_own_line(p_tenant, v.id, r.id);
      IF l.id IS NOT NULL THEN
        v_own := greatest(0, public.line_units_left(p_tenant, ARRAY[l.id],
          (SELECT coalesce(sum(public.treatment_item_units(e.tenant_id, e.visit_id, e.plan_item_id)), 0) FROM public.treatment_executions e
            WHERE e.tenant_id = p_tenant AND e.plan_item_id = ANY (k.items) AND NOT public.package_execution_covered(e.tenant_id, e.id)
              AND (e.state <> 'finished' OR e.counted OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = e.tenant_id AND b.source_kind = 'treatment_execution' AND b.source_id = e.id))),
          'infinity', false));
        IF public.kasir_line_paid(l.tenant_id, l.id) >= l.line_total - l.cancelled_amount - l.receivable_amount THEN
          v_paid := v_own;
        ELSE
          v_chosen := v_chosen + v_own;
        END IF;
      END IF;
      v_need := r.qty - v_done - v_chosen - v_paid;
      IF v_need > 0 THEN
        v_service := public.treatment_billed_service(p_tenant, r.id)::text;
        v_part := least(v_need, greatest(0, public.treatment_units_left(v, r.id, 'kept') - coalesce((v_used ->> v_service)::numeric, 0)));
        v_used := v_used || jsonb_build_object(v_service, coalesce((v_used ->> v_service)::numeric, 0) + v_part);
        v_paid := v_paid + v_part;
      END IF;
      -- sessions of the patient's packages that no visit holds yet
      SELECT count(*) INTO v_sessions FROM public.packages p JOIN public.package_sessions s ON s.tenant_id = p.tenant_id AND s.package_id = p.id AND s.state = 'available' AND s.service_item_id = r.item
       WHERE p.tenant_id = p_tenant AND p.state = 'active' AND public.package_ends_at(p) > clock_timestamp()
         AND (p.patient_id = ANY (v_cluster) OR EXISTS (SELECT 1 FROM public.package_beneficiaries b WHERE b.tenant_id = p_tenant AND b.package_id = p.id AND b.patient_id = ANY (v_cluster)))
         AND public.package_patient_may_use(p_tenant, p.id, v_canon);
    END IF;
    v_done := least(v_done, r.qty);
    v_paid := least(v_paid, r.qty - v_done);
    v_chosen := least(v_chosen, r.qty - v_done - v_paid);
    v_out := v_out || jsonb_build_object(r.id::text, jsonb_build_object('done', v_done, 'paid', v_paid, 'chosen', v_chosen, 'rest', r.qty - v_done - v_paid - v_chosen,
      -- the room would start it today as far as the money goes (a refund that was asked for holds it)
      'ready', r.kind = 'service' AND v_paid > 0 AND public.treatment_payment_blocker(v, r.id) IS NULL
               AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = v.id AND e.plan_item_id = r.id),
      'sessions', v_sessions));
  END LOOP;
  RETURN v_out;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.plan_item_states(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.plan_options(p_visit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v public.visits;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR NOT a.role IN ('bc','fo_cashier','doctor','nurse','therapist') OR v.branch_id IS DISTINCT FROM a.branch_id
     OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('visit_id', v.id, 'plans', public.exam_plans_json(v.tenant_id, v.patient_id, v.branch_id, false),
    'states', public.plan_item_states(v.tenant_id, v.id));
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.exam_sheet(p_visit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v public.visits;
  pt public.patients;
  i public.intakes;
  e public.examinations;
  rv public.record_versions;
  c jsonb;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR NOT a.role IN ('doctor','facility_head','records_officer') OR v.branch_id IS DISTINCT FROM a.branch_id
     OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = v.tenant_id AND id = public.patient_canonical(v.tenant_id, v.patient_id);
  SELECT * INTO i FROM public.intakes WHERE tenant_id = v.tenant_id AND visit_id = v.id;
  SELECT * INTO e FROM public.examinations WHERE tenant_id = v.tenant_id AND visit_id = v.id;
  -- T-053: a signed examination shows its latest version (the row itself never changes after signing).
  rv := public.record_current(v.tenant_id, e.id);
  c := CASE WHEN e.state = 'signed' THEN rv.content ELSE to_jsonb(e) END;
  PERFORM public.audit_append('clinical_read', 'examination', coalesce(e.id, v.id), 'success', 'exam_viewed');
  RETURN jsonb_build_object(
    'visit', jsonb_build_object('id', v.id, 'branch_id', v.branch_id, 'checked_in_at', v.checked_in_at, 'closed', v.closed_at IS NOT NULL,
              'intake', v.intake, 'doctor', v.doctor,
              'service_category', (SELECT cv.category FROM public.appointments ap JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
                                    WHERE ap.tenant_id = v.tenant_id AND ap.id = v.appointment_id),
              -- 0338: the device types of the booked treatment (radiofrequency and HIFU have no category of their own)
              'service_devices', coalesce((SELECT jsonb_agg(DISTINCT r.code) FROM public.appointments ap JOIN public.service_resources r ON r.tenant_id = ap.tenant_id AND r.version_id = ap.catalog_version_id AND r.kind = 'device'
                                    WHERE ap.tenant_id = v.tenant_id AND (ap.id = v.appointment_id OR ap.id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id))), '[]'::jsonb),
              -- what else was booked and joined to this visit: its safety questions are asked too
              'joined_categories', coalesce((SELECT jsonb_agg(DISTINCT cv.category) FROM public.appointments ap JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
                                    WHERE ap.tenant_id = v.tenant_id AND cv.category IS NOT NULL AND ap.id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id)), '[]'::jsonb),
              -- 0219 (rule 112): a signature given now comes after the day of the visit.
              'past_day', (SELECT (clock_timestamp() AT TIME ZONE b.timezone)::date > (v.checked_in_at AT TIME ZONE b.timezone)::date
                             FROM public.branches b WHERE b.tenant_id = v.tenant_id AND b.id = v.branch_id)),
    'patient', jsonb_build_object('id', pt.id, 'name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date, 'sex', pt.sex),
    -- 0206: with the version of each (shown), which the verification form posts back.
    'cautions', coalesce((SELECT jsonb_agg(x.c || jsonb_build_object('shown', coalesce(x.c -> 'verified_at', x.c -> 'sent_at')) ORDER BY x.n)
                            FROM jsonb_array_elements(public.exam_cautions(v.tenant_id, pt.id)) WITH ORDINALITY x(c, n)), '[]'::jsonb),
    -- 0190: allergies this draft examination cleared that no other row of the sheet still shows, with the value an undo puts back.
    -- 0206: only while that clearing is the latest decision on the fact (another branch may have put it back since).
    'cleared_allergies', coalesce((
      SELECT jsonb_agg(jsonb_build_object('fact_id', y.id, 'value', y.value, 'shown', y.verified_at) ORDER BY y.verified_at, y.id)
        FROM (SELECT DISTINCT ON (lower(z.value)) z.* FROM (SELECT f.id, w.verified_at, coalesce(w.cleared_value, public.intake_value_before(w.tenant_id, f.id, e.id)) AS value
                FROM public.intake_verifications w JOIN public.intake_facts f ON f.tenant_id = w.tenant_id AND f.id = w.fact_id
               WHERE w.tenant_id = e.tenant_id AND w.examination_id = e.id AND e.state = 'draft' AND f.kind = 'allergy'
                 AND w.id = (public.intake_decision_latest(w.tenant_id, f.id)).id
                 AND w.corrected_value = 'Tidak ada alergi' AND NOT coalesce(i.state = 'sent' AND (f.intake_id = i.id OR f.id = ANY (i.reviewed_prior)), false)) z
               ORDER BY lower(z.value), z.verified_at DESC, z.id DESC) y
       -- 0219: an allergy recorded twice is one line, and none once a record of it stands again.
       WHERE y.value <> 'Tidak ada alergi' AND NOT EXISTS (
         SELECT 1 FROM jsonb_array_elements(public.exam_cautions(v.tenant_id, pt.id)) q WHERE lower(q ->> 'value') = lower(y.value))), '[]'::jsonb),
    'intake', CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object(
              'id', i.id, 'state', i.state, 'complaint', i.complaint, 'sent_at', i.sent_at, 'author_id', i.author_id,
              'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = i.author_id),
              'observation', (SELECT jsonb_build_object('chips', to_jsonb(o.chips), 'note', o.note) FROM public.skin_observations o WHERE o.tenant_id = i.tenant_id AND o.intake_id = i.id),
              'facts', coalesce((
                SELECT jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'provenance', f.provenance, 'prior', f.intake_id <> i.id,
                         -- A confirmation shows the text it confirms (a bare one, also from before 0206: the BC's).
                         'value', coalesce((SELECT coalesce(w.corrected_value, f.value) FROM public.intake_verifications w
                                             WHERE w.tenant_id = f.tenant_id AND w.examination_id = e.id AND w.fact_id = f.id AND w.decision = 'confirmed' AND w.verified_by = e.author_id
                                               AND (e.state = 'signed' OR w.id = (public.intake_decision_latest(f.tenant_id, f.id)).id)),
                                           public.intake_value_before(f.tenant_id, f.id, e.id)),
                         'shown', coalesce((public.intake_decision_latest(f.tenant_id, f.id)).verified_at, (SELECT s.sent_at FROM public.intakes s WHERE s.tenant_id = f.tenant_id AND s.id = f.intake_id)),
                         'verification', (SELECT jsonb_build_object('decision', w.decision, 'corrected_value', w.corrected_value, 'version', w.version,
                                                   'verified_at', w.verified_at, 'provenance', w.provenance)
                                            FROM public.intake_verifications w WHERE w.tenant_id = f.tenant_id AND w.examination_id = e.id AND w.fact_id = f.id
                                             -- 0219: a decision of the doctor before the hand-over is not the signer's.
                                             AND w.verified_by = e.author_id
                                             AND (e.state = 'signed' OR w.id = (public.intake_decision_latest(f.tenant_id, f.id)).id)))
                         ORDER BY f.intake_id <> i.id, f.kind, f.id)
                  FROM public.intake_facts f
                 WHERE f.tenant_id = i.tenant_id AND i.state = 'sent' AND (f.intake_id = i.id OR f.id = ANY (i.reviewed_prior))), '[]'::jsonb)) END,
    'examination', CASE WHEN e.id IS NULL THEN NULL ELSE jsonb_build_object(
              'id', e.id, 'state', e.state, 'author_id', e.author_id,
              'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.author_id),
              'subjective', c -> 'subjective', 'objective', c -> 'objective',
              'assessment', c -> 'assessment', 'plan_note', c -> 'plan_note',
              'template_key', c -> 'template_key', 'template_values', c -> 'template_values',
              'vitals', c -> 'vitals', 'icd10_codes', c -> 'icd10_codes',
              'safety_answers', coalesce(c -> 'safety_answers', '{}'::jsonb), 'signed_late', coalesce(e.signed_late, false),
              'added_after_close', coalesce(CASE WHEN e.state = 'signed' THEN c ELSE public.record_content(e) END -> 'added_after_close', '[]'::jsonb),
              'copies', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'content', x.content, 'reason', x.reason, 'contact_note', x.contact_note, 'created_at', x.created_at,
                          'author_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.author_id),
                          'to_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.to_staff_id),
                          'by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.created_by)) ORDER BY x.seq)
                          FROM public.exam_draft_events x WHERE x.tenant_id = e.tenant_id AND x.examination_id = e.id), '[]'::jsonb),
              'updated_at', e.updated_at, 'shown_parts', public.record_shown_parts(e), 'signed_at', e.signed_at, 'signed_as', e.signed_as, 'version', rv.version, 'content_hash', rv.content_hash,
              'marks', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', m.id, 'template', m.template, 'layer', m.layer, 'x', m.x, 'y', m.y,
                                   'label', m.label, 'catalog_version_id', m.catalog_version_id, 'dose_micro', m.dose_micro, 'dose_unit', m.dose_unit)) ORDER BY m.created_at, m.id)
                                   FROM public.face_map_marks m WHERE m.tenant_id = e.tenant_id AND m.examination_id = e.id), '[]'::jsonb)) END,
    'earlier', coalesce((
      SELECT jsonb_agg(jsonb_build_object('visit_id', x.id, 'checked_in_at', x.checked_in_at, 'branch_name', x.branch_name, 'complaint', x.complaint,
               'assessment', x.assessment, 'icd10_codes', to_jsonb(x.icd10_codes), 'author_name', x.author_name) ORDER BY x.checked_in_at DESC)
        FROM (SELECT pv.id, pv.checked_in_at, br.name AS branch_name, pi.complaint,
                     CASE WHEN pe.state = 'signed' THEN (public.record_current(pe.tenant_id, pe.id)).content ->> 'assessment' ELSE pe.assessment END AS assessment,
                     CASE WHEN pe.state = 'signed' THEN ARRAY(SELECT jsonb_array_elements_text((public.record_current(pe.tenant_id, pe.id)).content -> 'icd10_codes'))
                          ELSE pe.icd10_codes END AS icd10_codes,
                     pa.display_name AS author_name
                FROM public.visits pv
                JOIN public.branches br ON br.tenant_id = pv.tenant_id AND br.id = pv.branch_id
                LEFT JOIN public.intakes pi ON pi.tenant_id = pv.tenant_id AND pi.visit_id = pv.id AND pi.state = 'sent'
                LEFT JOIN public.examinations pe ON pe.tenant_id = pv.tenant_id AND pe.visit_id = pv.id
                LEFT JOIN public.staff pa ON pa.tenant_id = pe.tenant_id AND pa.id = pe.author_id
               WHERE pv.tenant_id = v.tenant_id AND pv.id <> v.id AND pv.checked_in_at < v.checked_in_at
                 AND pv.patient_id = ANY (public.patient_cluster(v.tenant_id, pt.id))
                 AND (pi.id IS NOT NULL OR pe.id IS NOT NULL)
               ORDER BY pv.checked_in_at DESC LIMIT 5) x), '[]'::jsonb),
    'plans', public.exam_plans_json(v.tenant_id, pt.id, v.branch_id, true),
    'plan_states', public.plan_item_states(v.tenant_id, v.id));
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.selection_confirm(p_key text, p_visit uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_actor(ARRAY['bc','doctor','fo_cashier']);
  v public.visits := public.pharmacy_visit_locked(a.tenant_id, a.branch_id, p_visit);
  v_canon uuid;
  v_sel uuid;
  v_guide uuid;
  v_close uuid;
  v_e jsonb;
  v_pi public.plan_items;
  v_ver uuid;
  v_qty numeric;
  v_kind text;
  v_cat uuid;
  v_si uuid;
  v_stock uuid;
  v_states jsonb;
  v_state jsonb;
  v_again boolean;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'items' - 'guiding_bc_id' - 'closing_bc_id' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'items') NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: selection' USING ERRCODE = '22023';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the visit is closed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.selections s WHERE s.tenant_id = v.tenant_id AND s.visit_id = v.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the selection of this visit is confirmed' USING ERRCODE = '55000';
  END IF;
  -- HYG-AUDIT-22: the doctor path (Kirim ke Kasir on the exam sheet) is for a visit no BC accompanies. Only the examining
  -- doctor, after signing, and only while no intake exists. The visit row is locked above and intake_open now locks it
  -- before it looks for or writes an intake, so a BC opening the intake and the doctor confirming cannot both pass.
  IF a.role = 'doctor' THEN
    IF NOT EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.author_id = a.staff_id) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: only the examining doctor confirms' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.author_id = a.staff_id AND e.state = 'signed') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the examination is not signed' USING ERRCODE = '55000';
    END IF;
    IF v.intake <> 'not_started' OR EXISTS (SELECT 1 FROM public.intakes i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a BC accompanies this visit' USING ERRCODE = '55000';
    END IF;
  END IF;
  BEGIN
    v_guide := NULLIF(p ->> 'guiding_bc_id', '')::uuid;
    v_close := NULLIF(p ->> 'closing_bc_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: staff' USING ERRCODE = '22023';
  END;
  IF a.role = 'bc' THEN
    v_guide := coalesce(v_guide, a.staff_id);
    v_close := coalesce(v_close, a.staff_id);
  END IF;
  IF v_guide IS NOT NULL AND NOT public.consent_staff_role(v.tenant_id, v_guide, v.branch_id, 'bc')
     OR v_close IS NOT NULL AND NOT public.consent_staff_role(v.tenant_id, v_close, v.branch_id, 'bc') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: a guiding or closing BC is a BC of the branch' USING ERRCODE = '22023';
  END IF;
  v_canon := public.patient_canonical(v.tenant_id, v.patient_id);
  BEGIN
    INSERT INTO public.selections (tenant_id, branch_id, visit_id, patient_id, guiding_bc_staff_id, closing_bc_staff_id, command_key, confirmed_by, confirmed_as)
    VALUES (v.tenant_id, v.branch_id, v.id, v_canon, v_guide, v_close, p_key, a.staff_id, a.role) RETURNING id INTO v_sel;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a selection with this key exists' USING ERRCODE = '23505';
  END;
  -- What the patient has of each plan item already. Two open visits of one patient confirm one after the other, so the second sees the first.
  PERFORM pg_advisory_xact_lock(hashtextextended('selection:' || v.tenant_id::text || ':' || v_canon::text, 0));
  v_states := public.plan_item_states(v.tenant_id, v.id);
  FOR v_e IN SELECT x FROM jsonb_array_elements(p -> 'items') x LOOP
    IF jsonb_typeof(v_e) IS DISTINCT FROM 'object' OR v_e - 'plan_item_id' - 'catalog_version_id' - 'quantity' - 'again' <> '{}'::jsonb
       OR (v_e ? 'plan_item_id') = (v_e ? 'catalog_version_id') OR v_e ? 'again' AND NOT (jsonb_typeof(v_e -> 'again') = 'boolean' AND v_e ? 'plan_item_id') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: an item names a plan item or a product version' USING ERRCODE = '22023';
    END IF;
    v_pi := NULL;
    v_again := coalesce((v_e ->> 'again')::boolean, false);
    BEGIN
      IF v_e ? 'plan_item_id' THEN
        SELECT * INTO v_pi FROM public.plan_items x WHERE x.tenant_id = v.tenant_id AND x.id = (v_e ->> 'plan_item_id')::uuid;
        v_ver := v_pi.catalog_version_id;
        v_state := v_states -> v_pi.id::text;
        IF (v_state ->> 'rest')::numeric >= v_pi.qty THEN
          v_state := NULL; -- nothing of it was taken yet
        END IF;
        v_qty := coalesce((v_e ->> 'quantity')::numeric, CASE WHEN NOT v_again THEN NULLIF((v_state ->> 'rest')::numeric, 0) END, v_pi.qty);
      ELSE
        v_ver := (v_e ->> 'catalog_version_id')::uuid;
        v_qty := (v_e ->> 'quantity')::numeric;
      END IF;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: item' USING ERRCODE = '22023';
    END;
    IF v_e ? 'plan_item_id' AND (v_pi.id IS NULL OR v_pi.removed_at IS NOT NULL OR NOT EXISTS (
         SELECT 1 FROM public.care_plans c WHERE c.tenant_id = v_pi.tenant_id AND c.id = v_pi.plan_id AND c.state = 'active'
            AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, v_canon)))) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: plan item not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_pi.id IS NOT NULL AND public.consent_refused(v_pi.tenant_id, v_pi.plan_id, v_pi.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_refused' USING ERRCODE = '55000';
    END IF;
    IF v_pi.id IS NOT NULL AND public.contraindication_held(v_pi.tenant_id, v_pi.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_held' USING ERRCODE = '55000';
    END IF;
    -- Already chosen, paid or given: only the rest is sold, more of it only as an explicit repeat (Beli Lagi).
    IF v_pi.id IS NOT NULL AND v_state IS NOT NULL AND NOT v_again AND v_qty > (v_state ->> 'rest')::numeric THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_bought' USING ERRCODE = '55000';
    END IF;
    IF v_qty IS NULL OR NOT (v_qty > 0 AND v_qty <= 1000 AND scale(v_qty) <= 4) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: quantity' USING ERRCODE = '22023';
    END IF;
    SELECT it.kind, it.id INTO v_kind, v_cat FROM public.catalog_versions cv JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
     WHERE cv.tenant_id = v.tenant_id AND cv.id = v_ver AND (cv.state = 'active' OR v_pi.id IS NOT NULL AND cv.state IN ('active','superseded'));
    IF v_kind IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: catalog version not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_kind NOT IN ('service','product') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: services and products only' USING ERRCODE = '22023';
    END IF;
    IF public.pharmacy_special(v.tenant_id, v_cat) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
    END IF;
    PERFORM public.catalog_version_reference(v_ver);
    BEGIN
      INSERT INTO public.selection_items (tenant_id, branch_id, visit_id, selection_id, kind, plan_item_id, catalog_version_id, quantity)
      VALUES (v.tenant_id, v.branch_id, v.id, v_sel, v_kind, v_pi.id, v_ver, v_qty) RETURNING id INTO v_si;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: a plan item is selected once' USING ERRCODE = '22023';
    END;
    IF v_kind = 'product' THEN
      SELECT si.id INTO v_stock FROM public.stock_items si WHERE si.tenant_id = v.tenant_id AND si.catalog_item_id = v_cat AND si.active;
      IF v_stock IS NULL THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: product_without_stock_item' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.dispensings (tenant_id, branch_id, visit_id, patient_id, selection_item_id, stock_item_id, quantity)
      VALUES (v.tenant_id, v.branch_id, v.id, v_canon, v_si, v_stock, v_qty);
    END IF;
  END LOOP;
  UPDATE public.visits SET selection = 'done' WHERE tenant_id = v.tenant_id AND id = v.id;
  PERFORM public.pharmacy_visit_steps(v.tenant_id, v.id);
  PERFORM public.audit_append('settings_change', 'selection', v_sel, 'success', 'selection_confirmed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v.branch_id, 'ItemsSelected', 'selection', v_sel, jsonb_build_object('selection_id', v_sel, 'visit_id', v.id));
  RETURN v_sel;
END
$function$;
