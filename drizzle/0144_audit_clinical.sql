-- HYG-AUDIT-2 lane r3-clinical (DEC-138). Re-creates four existing functions with one change each; volatility,
-- SECURITY DEFINER, search_path, grants and the tenant / role / branch checks are unchanged (CREATE OR REPLACE keeps
-- the ACL; the REVOKE / GRANT lines restate it). No table, policy or data change.
-- 1. exam_cautions (0070): the structured "Tidak ada alergi" answer (intake.ts NO_ALLERGY, the BC's choice) is not an
--    allergy caution, and it never hides a recorded allergy: the caution is the latest sent allergy fact of the merge
--    cluster whose effective value (the doctor's correction when corrected) is not NO_ALLERGY. 0070 took the latest
--    allergy fact of any value (intake_history), so a later "no allergy" would have replaced a verified allergy
--    (review F1). A recorded allergy stops being a caution only when a doctor corrects that fact to NO_ALLERGY
--    (intake_verify, the clinician path).
-- 2. pemeriksaan_visits (0070): the queue's caution count is the number of exam_cautions (it counted every allergy
--    fact, a stated "no allergy" included).
-- 3. visit_close (0095): steps still not_started close as not_needed in the closing statement.
-- 4. treatment_get (0081): each open vial names its item, unit and batch number (D-23).
-- 5. intake_verify (0070): the examining doctor may also verify the allergy fact the caution currently shows, even when
--    it belongs to an earlier visit's intake, so a recorded allergy can be corrected or cleared (to NO_ALLERGY) by the
--    clinician (review). Same actor (exam_draft: Dokter, author, tenant, branch, open draft), definer, search_path, grants.

-- 1. exam_cautions
CREATE OR REPLACE FUNCTION public.exam_cautions(p_tenant uuid, p_patient uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('fact_id', x.id, 'kind', x.kind, 'value', x.value, 'provenance', x.provenance, 'sent_at', x.sent_at)
         || CASE WHEN x.w_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('verified_at', x.verified_at, 'decision', x.decision) END), '[]'::jsonb)
    FROM (SELECT DISTINCT ON (f.kind) f.id, f.kind,
                 CASE WHEN w.id IS NULL THEN f.value ELSE coalesce(w.corrected_value, f.value) END AS value,
                 CASE WHEN w.id IS NULL THEN f.provenance ELSE w.provenance END AS provenance,
                 i.sent_at, w.id AS w_id, w.verified_at, w.decision
            FROM public.intake_facts f
            JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id AND i.state = 'sent'
            LEFT JOIN LATERAL (SELECT x.* FROM public.intake_verifications x WHERE x.tenant_id = f.tenant_id AND x.fact_id = f.id
                                ORDER BY x.verified_at DESC, x.id DESC LIMIT 1) w ON true
           WHERE f.tenant_id = p_tenant AND f.kind = 'allergy' AND f.provenance = 'bc_captured_unverified'
             AND f.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
             AND (CASE WHEN w.id IS NULL THEN f.value ELSE coalesce(w.corrected_value, f.value) END) <> 'Tidak ada alergi'
           ORDER BY f.kind, i.sent_at DESC, f.id DESC) x
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_cautions(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- 2. pemeriksaan_visits
CREATE OR REPLACE FUNCTION public.pemeriksaan_visits(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','facility_head','records_officer') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Pemeriksaan' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object('today', today, 'branch_name', b.name,
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', v.id, 'kind', v.kind, 'checked_in_at', v.checked_in_at, 'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn,
               'intake', v.intake, 'doctor', v.doctor, 'closed', v.closed_at IS NOT NULL, 'intake_state', i.state,
               'exam_id', e.id, 'exam_state', e.state, 'author_id', e.author_id, 'author_name', au.display_name,
               'cautions', jsonb_array_length(public.exam_cautions(v.tenant_id, pt.id)))
             ORDER BY v.checked_in_at, v.id)
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
        LEFT JOIN public.intakes i ON i.tenant_id = v.tenant_id AND i.visit_id = v.id
        LEFT JOIN public.examinations e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id
        LEFT JOIN public.staff au ON au.tenant_id = e.tenant_id AND au.id = e.author_id
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id
         AND (v.closed_at IS NULL AND (v.checked_in_at AT TIME ZONE b.timezone)::date = today
              OR (v.closed_at AT TIME ZONE b.timezone)::date = today)), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pemeriksaan_visits(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pemeriksaan_visits(uuid) TO clinic_app;--> statement-breakpoint

-- 3. visit_close
CREATE OR REPLACE FUNCTION public.visit_close(p_visit uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.visit_actor();
  v public.visits;
BEGIN
  SELECT * INTO v FROM public.visits WHERE tenant_id = a.tenant_id AND id = p_visit FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, v.branch_id);
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_closed' USING ERRCODE = '55000';
  END IF;
  IF public.addition_unbilled_counted(v.tenant_id, v.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: unbilled_addition' USING ERRCODE = '55000';
  END IF;
  IF v.payment IN ('in_progress','blocked') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: unpaid_bill' USING ERRCODE = '55000';
  END IF;
  IF v.dispensing IN ('in_progress','blocked') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pending_dispensing' USING ERRCODE = '55000';
  END IF;
  IF v.treatment IN ('in_progress','blocked') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pending_treatment' USING ERRCODE = '55000';
  END IF;
  -- T-079 (PR-12, 17:341): the consultation fee is decided before the visit closes (may refuse consultation_fee_due).
  PERFORM public.consultation_fee_on_close(v, a.staff_id, a.role);
  IF v.appointment_id IS NOT NULL THEN
    UPDATE public.resource_reservations SET active = false
     WHERE tenant_id = v.tenant_id AND branch_id = v.branch_id AND appointment_id = v.appointment_id AND active;
  END IF;
  -- HYG-AUDIT-2 (0144): a step still not started when the visit closes did not apply to it; it closes as not_needed in
  -- the same statement (a closed visit is final), so the board never shows a finished visit as unpaid or waiting.
  UPDATE public.visits SET closed_at = clock_timestamp(), closed_by = a.staff_id,
         intake = CASE WHEN intake = 'not_started' THEN 'not_needed' ELSE intake END,
         doctor = CASE WHEN doctor = 'not_started' THEN 'not_needed' ELSE doctor END,
         selection = CASE WHEN selection = 'not_started' THEN 'not_needed' ELSE selection END,
         consent = CASE WHEN consent = 'not_started' THEN 'not_needed' ELSE consent END,
         payment = CASE WHEN payment = 'not_started' THEN 'not_needed' ELSE payment END,
         preparation = CASE WHEN preparation = 'not_started' THEN 'not_needed' ELSE preparation END,
         treatment = CASE WHEN treatment = 'not_started' THEN 'not_needed' ELSE treatment END,
         dispensing = CASE WHEN dispensing = 'not_started' THEN 'not_needed' ELSE dispensing END
   WHERE tenant_id = v.tenant_id AND id = v.id
  RETURNING * INTO v;
  UPDATE public.queue_tickets SET state = 'done' WHERE tenant_id = v.tenant_id AND visit_id = v.id AND state <> 'done'; -- T-048
  PERFORM public.visit_changed(v, 'VisitClosed', 'visit_closed');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_close(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_close(uuid) TO clinic_app;--> statement-breakpoint

-- 4. treatment_get
CREATE OR REPLACE FUNCTION public.treatment_get(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  pt public.patients;
  b public.branches;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pt FROM public.patients x WHERE x.tenant_id = v.tenant_id AND x.id = public.patient_canonical(v.tenant_id, v.patient_id);
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = v.tenant_id AND x.id = v.branch_id;
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'treatment_viewed');
  RETURN jsonb_build_object('now', clock_timestamp(),
    'visit', jsonb_build_object('id', v.id, 'closed', v.closed_at IS NOT NULL, 'blocker', v.blocker,
                                'steps', jsonb_build_object('intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'consent', v.consent, 'payment', v.payment,
                                                            'preparation', v.preparation, 'treatment', v.treatment, 'dispensing', v.dispensing)),
    'patient', jsonb_build_object('id', pt.id, 'name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date),
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'name', cv.name, 'stage', t.stage, 'qty', t.qty,
               'blockers', to_jsonb(public.treatment_item_blockers(v, t.id)),
               'performers', coalesce((
                 SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'mode', m.mode,
                          'credential_ok', public.credential_valid(s.id, v.branch_id, clock_timestamp())) ORDER BY s.display_name, s.id)
                   FROM public.staff s
                   CROSS JOIN LATERAL (SELECT public.consent_mode(v.tenant_id, v.branch_id, s.id, t.catalog_version_id) AS mode) m
                  WHERE s.tenant_id = v.tenant_id AND m.mode IN ('performs','supervised')), '[]'::jsonb),
               'execution', (SELECT to_jsonb(e) - 'tenant_id' - 'start_command_key' - 'finish_command_key'
                               FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))
             ORDER BY t.stage, cv.name, t.id)
        FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
        JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       WHERE t.tenant_id = v.tenant_id AND (t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, pt.id))
             OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))), '[]'::jsonb),
    'supervisors', coalesce((
      SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s
       WHERE s.tenant_id = v.tenant_id AND public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'doctor')
         AND public.credential_valid(s.id, v.branch_id, clock_timestamp())), '[]'::jsonb),
    'assistants', coalesce((
      SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s
       WHERE s.tenant_id = v.tenant_id AND (public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'doctor')
             OR public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'nurse') OR public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'therapist'))), '[]'::jsonb),
    'rooms', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY r.name, r.id)
        FROM public.rooms r WHERE r.tenant_id = v.tenant_id AND r.branch_id = v.branch_id AND r.kind = 'treatment' AND r.is_active), '[]'::jsonb),
    'material_requests', coalesce((
      SELECT jsonb_agg(public.material_request_json(r) ORDER BY r.requested_at, r.id)
        FROM public.material_requests r WHERE r.tenant_id = v.tenant_id AND r.branch_id = v.branch_id AND r.visit_id = v.id), '[]'::jsonb),
    'room_depots', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'room_id', d.room_id) ORDER BY d.name, d.id)
        FROM public.depots d WHERE d.tenant_id = v.tenant_id AND d.branch_id = v.branch_id AND d.kind = 'ruang' AND d.active), '[]'::jsonb),
    'stock_items', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', i.id, 'code', lb.code, 'name', lb.name, 'unit', i.unit, 'class', i.material_class) ORDER BY lb.name, i.id)
        FROM public.stock_items i CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE i.tenant_id = v.tenant_id AND i.active), '[]'::jsonb),
    'open_vials', coalesce((
      SELECT jsonb_agg(jsonb_build_object('batch_id', o.batch_id, 'depot_id', o.depot_id, 'remaining', o.remaining, 'use_by', o.use_by,
               'lapsed', public.stock_vial_unfit(o) IS NOT NULL, 'item_name', lb.name, 'unit', si.unit, 'batch_no', sb.batch_no) ORDER BY o.use_by, o.id)
        FROM public.opened_vials o JOIN public.depots d ON d.tenant_id = o.tenant_id AND d.id = o.depot_id AND d.kind = 'ruang'
        JOIN public.stock_batches sb ON sb.tenant_id = o.tenant_id AND sb.id = o.batch_id
        JOIN public.stock_items si ON si.tenant_id = sb.tenant_id AND si.id = sb.item_id
        CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
       WHERE o.tenant_id = v.tenant_id AND o.branch_id = v.branch_id AND o.state = 'open'
         AND o.batch_id IN (SELECT il.batch_id FROM public.material_issue_lines il WHERE il.tenant_id = v.tenant_id
                              AND il.request_id IN (SELECT r.id FROM public.material_requests r WHERE r.tenant_id = v.tenant_id AND r.visit_id = v.id))), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_get(uuid) TO clinic_app;--> statement-breakpoint

-- 5. intake_verify
CREATE OR REPLACE FUNCTION public.intake_verify(p_exam uuid, p_fact uuid, p_decision text, p_value text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft(p_exam);
  i public.intakes;
  w public.intake_verifications;
  v_value text := CASE WHEN p_decision = 'corrected' THEN btrim(p_value) END;
BEGIN
  IF coalesce(p_decision, '') NOT IN ('confirmed','corrected')
     OR p_decision = 'corrected' AND length(coalesce(v_value, '')) NOT BETWEEN 1 AND 500
     OR p_decision = 'confirmed' AND p_value IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: verification' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO i FROM public.intakes x WHERE x.tenant_id = e.tenant_id AND x.visit_id = e.visit_id;
  IF NOT FOUND OR i.state <> 'sent' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: intake_not_sent' USING ERRCODE = '55000';
  END IF;
  -- 0144 (review): also the allergy fact the patient's caution shows now (exam_cautions), when it comes from an earlier
  -- visit the BC did not mark "same as before"; otherwise the doctor could never correct or clear it.
  IF NOT EXISTS (SELECT 1 FROM public.intake_facts f WHERE f.tenant_id = e.tenant_id AND f.id = p_fact
                   AND (f.intake_id = i.id OR f.id = ANY (i.reviewed_prior)
                        OR f.id::text = (public.exam_cautions(e.tenant_id, e.patient_id) -> 0 ->> 'fact_id'))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: fact not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO w FROM public.intake_verifications x WHERE x.tenant_id = e.tenant_id AND x.examination_id = e.id AND x.fact_id = p_fact FOR UPDATE;
  IF FOUND THEN
    IF (w.decision, w.corrected_value) IS NOT DISTINCT FROM (p_decision, v_value) THEN
      RETURN w.version;
    END IF;
    UPDATE public.intake_verifications SET decision = p_decision, corrected_value = v_value, version = w.version + 1,
           verified_by = e.author_id, verified_at = clock_timestamp()
     WHERE tenant_id = w.tenant_id AND id = w.id RETURNING * INTO w;
  ELSE
    INSERT INTO public.intake_verifications (tenant_id, branch_id, examination_id, fact_id, decision, corrected_value, verified_by)
    VALUES (e.tenant_id, e.branch_id, e.id, p_fact, p_decision, v_value, e.author_id)
    RETURNING * INTO w;
  END IF;
  PERFORM public.exam_changed(e.branch_id, 'IntakeVerified', 'examination', e.id, 'intake_verified',
    jsonb_build_object('examination_id', e.id, 'fact_id', p_fact, 'decision', p_decision));
  RETURN w.version;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_verify(uuid, uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.intake_verify(uuid, uuid, text, text) TO clinic_app;
