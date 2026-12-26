-- 0475_outside_review_clinical: e_clinical
-- Repairs of the outside review (REVIEW-e-clinical.md; packets 028, 029, 031 and later). Bodies re-created from their newest version, same signatures and grants:
--   incident_handle (0227): the number of the first report goes to that recipient's own report only.
--   allergy_decide (0218): "Tidak  ada  alergi" with extra spaces is no allergy name either (as in allergy_add).
--   delegation_state, delegation_overview (0231): a letter holds while the doctor who signed it has a valid licence at the branch, not only a role.
--   incident_print, incident_treated_by (0320): the assistant named by a signed correction (0347) counts as the recorded one.
--   incident_masked (0320): landlines without brackets and identity numbers written in groups of four.
--   dispense_cancel (0299): the cashier is also told when the medicine was paid on a line that does not name its hand-over.

CREATE OR REPLACE FUNCTION public.incident_handle(p_incident uuid, p_step text, p jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  -- the actor lock, role and capability first, before any row is read (review e891e890 P1-1); another branch's
  -- incident is not found
  a record := public.safety_actor(ARRAY['facility_head'], NULLIF(current_setting('app.active_branch_id', true), '')::uuid);
  i public.clinical_incidents;
BEGIN
  SELECT * INTO i FROM public.clinical_incidents x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_incident FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: incident not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(coalesce(p, '{}'::jsonb)) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: body' USING ERRCODE = '22023';
  END IF;
  p := coalesce(p, '{}'::jsonb);
  IF i.state = 'closed' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: incident closed' USING ERRCODE = '55000';
  END IF;
  IF p_step = 'take' THEN
    IF i.state <> 'reported' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already taken' USING ERRCODE = '55000';
    END IF;
    UPDATE public.clinical_incidents SET state = 'investigating', officer_id = a.staff_id WHERE tenant_id = i.tenant_id AND id = i.id;
  ELSIF i.state = 'reported' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_taken' USING ERRCODE = '55000';
  ELSIF p_step = 'investigate' THEN
    IF i.investigated_at IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already investigated' USING ERRCODE = '55000';
    END IF;
    -- 0227: the officer who treated this patient names the other doctor who reviewed.
    IF public.incident_treated_by(i.tenant_id, i.visit_id, a.staff_id) AND (public.safety_text(p, 'reviewer', 3, 120, false) IS NULL
         OR lower(btrim(p ->> 'reviewer')) = (SELECT lower(btrim(s.display_name)) FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id)) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: reviewer' USING ERRCODE = '22023';
    END IF;
    UPDATE public.clinical_incidents SET investigation = public.safety_text(p, 'investigation', 3, 2000, true), root_cause = public.safety_text(p, 'root_cause', 3, 1000, true),
           investigated_at = clock_timestamp(), reviewer_name = public.safety_text(p, 'reviewer', 3, 120, false)
     WHERE tenant_id = i.tenant_id AND id = i.id;
  ELSIF p_step = 'determine' THEN
    IF i.report_required IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already determined' USING ERRCODE = '55000';
    END IF;
    IF jsonb_typeof(p -> 'report_required') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: report_required' USING ERRCODE = '22023';
    END IF;
    IF (p ->> 'report_required')::boolean THEN
      UPDATE public.clinical_incidents SET report_required = true, report_recipient = public.safety_text(p, 'recipient', 2, 200, true), report_due_on = public.safety_date(p, 'due_on')
       WHERE tenant_id = i.tenant_id AND id = i.id;
      PERFORM public.incident_report_line_put(i, a.staff_id, a.role, p);
    ELSE
      UPDATE public.clinical_incidents SET report_required = false WHERE tenant_id = i.tenant_id AND id = i.id;
    END IF;
  ELSIF p_step = 'submit' THEN
    IF i.report_required IS NOT TRUE THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_report_required' USING ERRCODE = '55000';
    END IF;
    IF i.submitted_at IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already submitted' USING ERRCODE = '55000';
    END IF;
    UPDATE public.clinical_incidents SET submitted_at = clock_timestamp(), submission_ref = public.safety_text(p, 'reference', 1, 120, true)
     WHERE tenant_id = i.tenant_id AND id = i.id;
    UPDATE public.clinical_incident_reports l SET sent_on = public.safety_today(i.tenant_id, i.branch_id), sent_by = a.staff_id, sent_as = a.role, reference = public.safety_text(p, 'reference', 1, 120, true)
     WHERE l.tenant_id = i.tenant_id AND l.id = (SELECT x.id FROM public.clinical_incident_reports x WHERE x.tenant_id = i.tenant_id AND x.incident_id = i.id AND x.sent_on IS NULL AND x.withdrawn_at IS NULL
                                                   AND x.recipient = i.report_recipient ORDER BY x.added_at, x.id LIMIT 1);
  ELSIF p_step = 'close' THEN
    IF i.investigated_at IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: investigation_unfinished' USING ERRCODE = '55000';
    END IF;
    -- 0227: the decision is needed; a report still to be sent, or without its number, is a reminder (CLINICAL-29).
    IF i.report_required IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: report_not_submitted' USING ERRCODE = '55000';
    END IF;
    UPDATE public.clinical_incidents SET state = 'closed', corrective_action = public.safety_text(p, 'corrective_action', 3, 1000, true), closed_by = a.staff_id, closed_at = clock_timestamp()
     WHERE tenant_id = i.tenant_id AND id = i.id;
  ELSE
    RAISE EXCEPTION 'ERR_INVALID_INPUT: step' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.clinical_incident_events (tenant_id, branch_id, incident_id, kind, actor_id, actor_role)
  VALUES (i.tenant_id, i.branch_id, i.id, CASE p_step WHEN 'take' THEN 'taken' WHEN 'investigate' THEN 'investigated' WHEN 'determine' THEN 'determined'
                                                       WHEN 'submit' THEN 'submitted' ELSE 'closed' END, a.staff_id, a.role);
  PERFORM public.audit_append('settings_change', 'clinical_incident', i.id, 'success', 'incident_' || p_step);
END
$$;--> statement-breakpoint


CREATE OR REPLACE FUNCTION public.allergy_decide(p_visit uuid, p_fact uuid, p_decision text, p_value text, p_reason text, p_shown timestamp with time zone)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.exam_actor();
  v public.visits := public.allergy_visit(a.tenant_id, a.branch_id, p_visit);
BEGIN
  IF p_shown IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: shown_version' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_decision, '') NOT IN ('confirmed','corrected','cleared') OR (p_decision = 'corrected') <> (p_value IS NOT NULL)
     OR p_decision = 'corrected' AND (length(btrim(p_value)) NOT BETWEEN 2 AND 500 OR lower(regexp_replace(btrim(p_value), '\s+', ' ', 'g')) IN ('tidak ada alergi','tidak ada','tidak tahu','tidak')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: allergy' USING ERRCODE = '22023';
  END IF;
  -- Rule 109: one allergy at a time, each with a reason.
  IF p_decision = 'cleared' AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  PERFORM public.allergy_decided(a.tenant_id, a.staff_id, v, p_fact, p_decision, p_value, p_reason, p_shown);
END
$$;--> statement-breakpoint


CREATE OR REPLACE FUNCTION public.delegation_state(p_tenant uuid, p_branch uuid, p_staff uuid, p_category text, p_on date)
RETURNS text
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  SELECT CASE WHEN bool_or(d.valid_from <= p_on AND d.valid_until >= p_on AND public.consent_staff_role(p_tenant, d.doctor_id, p_branch, 'doctor')
                                   AND public.credential_valid(d.doctor_id, p_branch, clock_timestamp())) THEN 'valid' WHEN bool_or(d.valid_from <= p_on) THEN 'expired' ELSE 'missing' END
    FROM public.treatment_delegations d WHERE d.tenant_id = p_tenant AND d.branch_id = p_branch AND d.staff_id = p_staff AND d.category = p_category AND d.revoked_at IS NULL
$$;--> statement-breakpoint


CREATE OR REPLACE FUNCTION public.delegation_overview()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.safety_reader(ARRAY['doctor','facility_head','nurse']);
  v_today date;
  v_all boolean := a.role IN ('doctor','facility_head');
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: no active branch' USING ERRCODE = '42501';
  END IF;
  v_today := public.safety_today(a.tenant_id, a.branch_id);
  IF a.role = 'doctor' THEN
    PERFORM public.audit_append('clinical_read', 'treatment_delegation', NULL, 'success', 'delegated_treatments_listed');
  END IF;
  RETURN jsonb_build_object('role', a.role, 'today', v_today, 'can_write', v_all, 'can_hold', a.role = 'facility_head', 'hold_from', public.delegation_hold_from(a.tenant_id, a.branch_id),
    'staff', CASE WHEN v_all THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name,
          'categories', (SELECT coalesce(jsonb_agg(c), '[]'::jsonb) FROM unnest(ARRAY['filler','toxin','threads','laser_ablative','injection','infusion','laser_non_ablative','peeling_chemical','microneedling','facial','body_treatment','consultation']) c WHERE public.delegation_allowed(a.tenant_id, a.branch_id, s.id, c))) ORDER BY s.display_name, s.id)
        FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id <> a.staff_id AND (public.consent_staff_role(a.tenant_id, s.id, a.branch_id, 'nurse') OR public.consent_staff_role(a.tenant_id, s.id, a.branch_id, 'therapist'))), '[]'::jsonb) ELSE '[]'::jsonb END,
    'doctors', CASE WHEN a.role = 'facility_head' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s WHERE s.tenant_id = a.tenant_id AND public.consent_staff_role(a.tenant_id, s.id, a.branch_id, 'doctor') AND public.credential_valid(s.id, a.branch_id, clock_timestamp())), '[]'::jsonb) ELSE '[]'::jsonb END,
    'delegations', coalesce((SELECT jsonb_agg(x.j ORDER BY x.revoked, x.valid_until DESC, x.id) FROM (
        SELECT d.id, d.valid_until, d.revoked_at IS NOT NULL AS revoked, jsonb_strip_nulls(jsonb_build_object('id', d.id, 'staff_id', d.staff_id, 'staff_name', n.display_name, 'category', d.category, 'doctor_name', dr.display_name,
                 'valid_from', d.valid_from, 'valid_until', d.valid_until, 'paper_ref', d.paper_ref, 'revoked_at', d.revoked_at, 'revoke_reason', d.revoke_reason,
                 'state', CASE WHEN d.revoked_at IS NOT NULL THEN 'revoked' WHEN d.valid_until < v_today THEN 'expired' WHEN NOT public.consent_staff_role(a.tenant_id, d.doctor_id, a.branch_id, 'doctor') THEN 'doctor_left' WHEN NOT public.credential_valid(d.doctor_id, a.branch_id, clock_timestamp()) THEN 'doctor_unlicensed' WHEN d.valid_from > v_today THEN 'future' WHEN d.valid_until <= v_today + 30 THEN 'ending' ELSE 'valid' END)) AS j
          FROM public.treatment_delegations d JOIN public.staff n ON n.tenant_id = d.tenant_id AND n.id = d.staff_id JOIN public.staff dr ON dr.tenant_id = d.tenant_id AND dr.id = d.doctor_id
         WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND (v_all OR d.staff_id = a.staff_id) ORDER BY d.revoked_at IS NOT NULL, d.valid_until DESC, d.id LIMIT 200) x), '[]'::jsonb),
    -- finished under supervision in the last 30 days and not confirmed yet, oldest first
    'to_confirm', CASE WHEN a.role = 'doctor' THEN coalesce((SELECT jsonb_agg(y.j ORDER BY y.at, y.id) FROM (
        SELECT e.id, e.finished_at AS at, jsonb_strip_nulls(jsonb_build_object('execution_id', e.id, 'visit_id', e.visit_id, 'treatment', cv.name, 'patient_name', p.full_name, 'patient_mrn', p.mrn, 'performer_name', n.display_name,
                 'mine', e.supervisor_staff_id = a.staff_id, 'finished_at', e.finished_at, 'outcome', e.outcome, 'stop_reason', e.stop_reason)) AS j
          FROM public.treatment_executions e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id JOIN public.patients p ON p.tenant_id = v.tenant_id AND p.id = v.patient_id
          JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
          JOIN public.staff n ON n.tenant_id = e.tenant_id AND n.id = e.performer_staff_id
         WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.state = 'finished' AND e.supervisor_staff_id IS NOT NULL AND e.performer_staff_id <> a.staff_id AND e.finished_at > clock_timestamp() - interval '30 days'
           AND NOT EXISTS (SELECT 1 FROM public.treatment_confirmations c WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id)
         ORDER BY e.finished_at, e.id LIMIT 100) y), '[]'::jsonb) ELSE '[]'::jsonb END);
END
$$;--> statement-breakpoint



CREATE OR REPLACE FUNCTION public.incident_masked(p_text text, p_names text[], p_mrn text)
RETURNS text
LANGUAGE plpgsql
 IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  w text;
BEGIN
  p_text := regexp_replace(p_text, '[[:alnum:]._%+-]+@[[:alnum:].-]+', '[disamarkan]', 'g');
  p_text := regexp_replace(p_text, '(\+62|\m62|\m0)[ ().-]*8([ ().-]*\d){7,11}\M|\(0\d{2,3}\)[ .-]*\d([ .-]*\d){4,7}\M|(\+62[ .-]*|\m62[ .-]+|\m0)[2-79]\d{1,2}[ .-]+\d([ .-]?\d){5,7}\M|\m\d{4}([ .-]?\d{4}){3}\M', '[disamarkan]', 'g');
  IF p_mrn IS NOT NULL THEN
    p_text := regexp_replace(p_text, regexp_replace(p_mrn, '([^[:alnum:]])', '\\\1', 'g'), '[disamarkan]', 'gi');
  END IF;
  FOR w IN SELECT x FROM (SELECT DISTINCT btrim(regexp_replace(n, '[^[:alnum:]]+', ' ', 'g')) x FROM unnest(p_names) n) y WHERE x ~ ' ' ORDER BY length(x) DESC LOOP
    p_text := regexp_replace(p_text, '\m' || replace(w, ' ', '[^[:alnum:]]+') || '\M', '[disamarkan]', 'gi');
  END LOOP;
  FOR w IN SELECT DISTINCT x FROM unnest(p_names) n CROSS JOIN LATERAL regexp_split_to_table(n, '[^[:alnum:]]+') x WHERE length(x) >= 2 LOOP
    p_text := CASE WHEN length(w) > 2 THEN regexp_replace(p_text, '\m' || w || '\M', '[disamarkan]', 'gi')
                   ELSE regexp_replace(p_text, '\m(' || initcap(w) || '|' || upper(w) || ')\M', '[disamarkan]', 'g') END;
  END LOOP;
  RETURN regexp_replace(p_text, '(\[disamarkan\])([[:space:].,]*\[disamarkan\])+', '[disamarkan]', 'g');
END
$$;--> statement-breakpoint


CREATE OR REPLACE FUNCTION public.incident_treated_by(p_tenant uuid, p_visit uuid, p_staff uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  SELECT coalesce(EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND p_staff IN (e.performer_staff_id, e.assisting_staff_id, e.supervisor_staff_id, public.treatment_performer_of(e.tenant_id, e.id), public.treatment_assistant_of(e.tenant_id, e.id)))
      OR EXISTS (SELECT 1 FROM public.examinations x WHERE x.tenant_id = p_tenant AND x.visit_id = p_visit AND p_staff IN (x.author_id, x.signed_by)), false)
$$;--> statement-breakpoint


CREATE OR REPLACE FUNCTION public.incident_print(p_incident uuid, p_outside boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.safety_reader(ARRAY['facility_head','owner','auditor']);
  i public.clinical_incidents;
  v jsonb;
  v_names text[];
  k text;
  v_mrn text;
  v_patients uuid[];
BEGIN
  SELECT * INTO i FROM public.clinical_incidents x WHERE x.tenant_id = a.tenant_id AND x.id = p_incident;
  IF NOT FOUND OR NOT public.app_branch_allowed(i.branch_id) OR a.role = 'facility_head' AND a.branch_id IS DISTINCT FROM i.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: incident not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'clinical_incident', i.id, 'success', CASE WHEN coalesce(p_outside, true) THEN 'incident_print_outside' ELSE 'incident_print' END);
  v := public.incident_json(i, true, NOT coalesce(p_outside, true) AND a.role = 'facility_head') || jsonb_build_object('outside', coalesce(p_outside, true),
    'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = i.tenant_id), 'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id),
    'address', (SELECT b.address FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id),
    'printed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'reports', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('channel', l.channel, 'recipient', l.recipient, 'due_on', l.due_on, 'batch_no', l.batch_no, 'sent_on', l.sent_on, 'reference', l.reference)) ORDER BY l.added_at, l.id)
      FROM public.clinical_incident_reports l WHERE l.tenant_id = i.tenant_id AND l.incident_id = i.id AND l.withdrawn_at IS NULL), '[]'::jsonb));
  IF coalesce(p_outside, true) THEN
    v_patients := public.patient_cluster(i.tenant_id, public.patient_canonical(i.tenant_id,
      coalesce(i.patient_id, (SELECT c.patient_id FROM public.complaint_tasks c WHERE c.tenant_id = i.tenant_id AND c.id = i.complaint_id))));
    SELECT array_agg(n) INTO v_names FROM (
      SELECT p.full_name AS n FROM public.patients p WHERE p.tenant_id = i.tenant_id AND p.id = ANY (v_patients)
      UNION SELECT s.display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND (s.id IN (i.reported_by, i.officer_id, i.closed_by) OR EXISTS (
        SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = i.tenant_id AND e.visit_id = i.visit_id AND s.id IN (e.performer_staff_id, e.assisting_staff_id, e.supervisor_staff_id, public.treatment_performer_of(e.tenant_id, e.id), public.treatment_assistant_of(e.tenant_id, e.id)))
        OR EXISTS (SELECT 1 FROM public.examinations m WHERE m.tenant_id = i.tenant_id AND m.visit_id = i.visit_id AND s.id IN (m.author_id, m.signed_by)))
      UNION SELECT i.reviewer_name) x WHERE n IS NOT NULL;
    FOREACH k IN ARRAY ARRAY['summary','immediate_response','investigation','root_cause','corrective_action'] LOOP
      IF v ? k THEN
        FOR v_mrn IN SELECT p.mrn FROM public.patients p WHERE p.tenant_id = i.tenant_id AND p.id = ANY (v_patients) UNION ALL SELECT NULL LOOP
          v := jsonb_set(v, ARRAY[k], to_jsonb(public.incident_masked(v ->> k, v_names, v_mrn)));
        END LOOP;
      END IF;
    END LOOP;
    v := v - ARRAY['reported_name','officer_name','reviewer_name','patient_id','patient_name','patient_mrn','complaint_id','mine','printed_by'];
  END IF;
  RETURN v;
END
$$;--> statement-breakpoint


CREATE OR REPLACE FUNCTION public.dispense_cancel(p_dispensing uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  v_invoice uuid;
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF d.state NOT IN ('queued','prepared') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  -- paid already: the cashier gives the money back, so the cashiers of the branch are told (the bill, never the item)
  SELECT l.invoice_id INTO v_invoice FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
   WHERE l.tenant_id = d.tenant_id AND l.id = coalesce(d.invoice_line_id, public.dispensing_exact_line(d)) AND i.state = 'issued' AND public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance > 0;
  UPDATE public.dispensings SET state = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = a.staff_id, cancel_reason = btrim(p_reason)
   WHERE tenant_id = d.tenant_id AND id = d.id;
  IF d.visit_id IS NOT NULL THEN
    PERFORM public.pharmacy_visit_steps(d.tenant_id, d.visit_id);
  END IF;
  -- or paid on a line of the visit that does not name its hand-over: units nobody else still waits for (the rule of prescription_item_state, refund_first)
  IF v_invoice IS NULL AND d.visit_id IS NOT NULL THEN
    SELECT l.invoice_id INTO v_invoice FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.dispensing_id IS NULL AND l.selection_item_id IS NULL
     WHERE i.tenant_id = d.tenant_id AND i.visit_id = d.visit_id AND i.state = 'issued' AND NOT i.consultation AND public.dispensing_billed_by(d, l)
       AND public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance > 0
       AND (public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity')).units_left
           > (SELECT coalesce(sum(ceil(o.quantity)), 0) FROM public.dispensings o
               WHERE o.tenant_id = d.tenant_id AND o.visit_id = d.visit_id AND o.state IN ('queued','prepared') AND public.dispensing_billed_by(o, l)
                 AND NOT EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = o.tenant_id AND n.dispensing_id = o.id AND n.ended_at IS NULL))
     ORDER BY l.created_at DESC, l.id DESC LIMIT 1;
  END IF;
  IF v_invoice IS NOT NULL THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
    VALUES (d.tenant_id, 'medicine_stopped', 'fo_cashier', d.branch_id, 'invoice', v_invoice, a.staff_id);
  END IF;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'dispensing_cancelled');
END
$$;--> statement-breakpoint


