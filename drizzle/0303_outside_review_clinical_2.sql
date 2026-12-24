-- 0303_outside_review_clinical_2: r-clinical (outside review of 24 Dec 2026: clinical, treatment room and pharmacy functions; R3)
-- Functions only, each from its newest body, two new ones beside theirs (4); the signatures, volatility, SECURITY DEFINER, search_path, grants and locks of the others are unchanged.

-- 1. treatment_confirm (0231): the doctor whom the corrected record names as performer does not confirm that treatment.
CREATE OR REPLACE FUNCTION public.treatment_confirm(p_execution uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['doctor'], NULLIF(current_setting('app.active_branch_id', true), '')::uuid);
  e public.treatment_executions;
  v_id uuid;
BEGIN
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_execution;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: treatment not found' USING ERRCODE = 'P0002';
  END IF;
  -- also when the record was corrected since (0255): nobody confirms their own treatment
  IF e.performer_staff_id = a.staff_id OR public.treatment_performer_of(e.tenant_id, e.id) = a.staff_id OR NOT public.credential_valid(a.staff_id, a.branch_id, clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: another licensed doctor confirms' USING ERRCODE = '42501';
  END IF;
  IF e.state <> 'finished' OR e.supervisor_staff_id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_delegated' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.treatment_confirmations (tenant_id, execution_id, note, confirmed_by) VALUES (e.tenant_id, e.id, public.safety_text(p, 'note', 3, 1000, false), a.staff_id)
    ON CONFLICT (tenant_id, execution_id) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: treatment_confirmed' USING ERRCODE = '55000';
  END IF;
  PERFORM public.audit_append('sign', 'treatment_execution', e.id, 'success', 'delegated_treatment_confirmed');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_confirm(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_confirm(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- 2. delegation_record (0231): a facility head who also nurses does not write a delegation to themselves.
CREATE OR REPLACE FUNCTION public.delegation_record(p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['doctor','facility_head'], p_branch);
  v_staff uuid;
  v_doctor uuid;
  v_from date;
  v_until date;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(p ->> 'category', '') NOT IN ('filler','toxin','threads','laser_ablative','injection','infusion','laser_non_ablative','peeling_chemical','microneedling','facial','body_treatment','consultation') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: category' USING ERRCODE = '22023';
  END IF;
  v_from := public.safety_date(p, 'valid_from'); v_until := public.safety_date(p, 'valid_until');
  IF v_until < v_from OR v_until < public.safety_today(a.tenant_id, a.branch_id) OR v_until > v_from + 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: valid_until' USING ERRCODE = '22023';
  END IF;
  SELECT s.id INTO v_staff FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id::text = p ->> 'staff_id';
  IF v_staff IS NULL OR NOT (public.consent_staff_role(a.tenant_id, v_staff, a.branch_id, 'nurse') OR public.consent_staff_role(a.tenant_id, v_staff, a.branch_id, 'therapist')) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_staff = a.staff_id THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: own_delegation' USING ERRCODE = '22023';
  END IF;
  IF a.role = 'doctor' THEN
    v_doctor := a.staff_id;
  ELSE
    SELECT s.id INTO v_doctor FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id::text = p ->> 'doctor_id';
  END IF;
  IF v_doctor IS NULL OR v_doctor = v_staff OR NOT public.consent_staff_role(a.tenant_id, v_doctor, a.branch_id, 'doctor') OR NOT public.credential_valid(v_doctor, a.branch_id, clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: doctor' USING ERRCODE = '22023';
  END IF;
  IF NOT public.delegation_allowed(a.tenant_id, a.branch_id, v_staff, p ->> 'category') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_delegable' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.treatment_delegations (tenant_id, branch_id, staff_id, category, doctor_id, valid_from, valid_until, paper_ref, recorded_by, recorded_as)
  VALUES (a.tenant_id, a.branch_id, v_staff, p ->> 'category', v_doctor, v_from, v_until, public.safety_text(p, 'paper_ref', 2, 200, true), a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'treatment_delegation', v_id, 'success', 'delegation_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.delegation_record(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.delegation_record(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- 3. complaint_flag_do (0257): an open service complaint of a visit no longer keeps a clinical one of the same visit out; the same kind is still flagged once.
CREATE OR REPLACE FUNCTION public.complaint_flag_do(a record, p_patient uuid, p_branch uuid, p_visit uuid, p_message uuid, p_source text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_kind text := p ->> 'kind';
  v_triage text;
  v_id uuid;
  v_now timestamptz;
  v_event uuid;
  r text;
  v_received uuid := (p ->> 'received_branch_id')::uuid;
  v_at uuid;
BEGIN
  p := p - 'received_branch_id';
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'kind' - 'summary' - 'triage' - 'category' <> '{}'::jsonb
     OR coalesce(v_kind, '') NOT IN ('klinis','layanan')
     OR jsonb_typeof(p -> 'summary') IS DISTINCT FROM 'string' OR length(btrim(p ->> 'summary')) NOT BETWEEN 3 AND 1000
     OR v_kind = 'klinis' AND (p ? 'category' OR p ? 'triage' AND coalesce(p ->> 'triage', '') NOT IN ('merah','kuning','hijau'))
     OR v_kind = 'layanan' AND (p ? 'triage' OR coalesce(p ->> 'category', '') NOT IN ('waktu_tunggu','tagihan','sikap_staf','lainnya')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: complaint' USING ERRCODE = '22023';
  END IF;
  IF a.role = 'manager' AND v_kind <> 'layanan' OR p_source = 'pharmacist' AND (a.role <> 'pharmacist' OR v_kind <> 'klinis') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not raise this complaint' USING ERRCODE = '42501';
  END IF;
  IF v_kind = 'klinis' AND NOT p ? 'triage' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: triage_required' USING ERRCODE = '22023';
  END IF;
  IF p_source = 'staff_flag' AND p_visit IS NOT NULL AND EXISTS (SELECT 1 FROM public.complaint_tasks t
       WHERE t.tenant_id = a.tenant_id AND t.visit_id = p_visit AND t.source = 'staff_flag' AND t.kind = v_kind AND t.state <> 'resolved') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_flagged' USING ERRCODE = '55000';
  END IF;
  v_now := clock_timestamp();
  v_triage := p ->> 'triage';
  INSERT INTO public.complaint_tasks (tenant_id, branch_id, received_branch_id, patient_id, visit_id, message_id, kind, source, triage, category, summary, due_at,
                                      flagged_by, flagged_as, created_at)
  VALUES (a.tenant_id, p_branch, v_received, p_patient, p_visit, p_message, v_kind, p_source, v_triage, p ->> 'category', btrim(p ->> 'summary'),
          public.complaint_due_at(a.tenant_id, public.complaint_clock_branch(a.tenant_id, p_branch, v_received, v_now), v_kind, v_triage, v_now), a.staff_id, a.role, v_now)
  RETURNING id INTO v_id;
  INSERT INTO public.complaint_events (tenant_id, branch_id, task_id, task_kind, kind, actor_id, actor_role, triage) VALUES (a.tenant_id, p_branch, v_id, v_kind, 'flagged', a.staff_id, a.role, v_triage);
  PERFORM public.audit_append('settings_change', 'complaint_task', v_id, 'success', 'complaint_flagged');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (p_branch, 'ComplaintFlagged', 'complaint_task', v_id,
          jsonb_strip_nulls(jsonb_build_object('task_id', v_id, 'branch_id', p_branch, 'received_branch_id', v_received, 'patient_id', p_patient, 'visit_id', p_visit, 'message_id', p_message,
                                               'kind', v_kind, 'source', p_source, 'triage', v_triage, 'category', p ->> 'category')))
  RETURNING id INTO v_event;
  FOREACH r IN ARRAY CASE v_kind WHEN 'klinis' THEN ARRAY['doctor','nurse','pharmacist','facility_head'] ELSE ARRAY['manager','facility_head'] END LOOP
    -- The branch that gave the treatment and the one where the patient is now.
    FOREACH v_at IN ARRAY array_remove(ARRAY[p_branch, v_received], NULL) LOOP
      INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, source_event_id, raised_by)
      VALUES (a.tenant_id, 'complaint_' || v_kind, r, v_at, 'complaint_task', v_id, v_event, a.staff_id);
    END LOOP;
  END LOOP;
  RETURN v_id;
END
$$;--> statement-breakpoint

-- 4. complaint_triage and complaint_resolve with the level the page showed (new, beside the ones with three values, which the previous image calls): a page from before a
-- complaint became MERAH neither lowers nor closes it.
CREATE FUNCTION public.complaint_triage(p_task uuid, p_triage text, p_note text, p_seen text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.complaint_actor();
  v_now text;
BEGIN
  SELECT x.triage INTO v_now FROM public.complaint_tasks x WHERE x.tenant_id = a.tenant_id AND x.id = p_task FOR UPDATE;
  -- first the command with its own checks: who may not see the complaint learns nothing from the level
  PERFORM public.complaint_triage(p_task, p_triage, p_note);
  IF v_now IS DISTINCT FROM p_seen AND v_now IS DISTINCT FROM p_triage THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: triage_changed' USING ERRCODE = '55000';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_triage(uuid, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complaint_triage(uuid, text, text, text) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.complaint_resolve(p_task uuid, p_outcome text, p_note text, p_seen text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.complaint_actor();
  v_now text;
BEGIN
  SELECT x.triage INTO v_now FROM public.complaint_tasks x WHERE x.tenant_id = a.tenant_id AND x.id = p_task FOR UPDATE;
  -- first the command with its own checks: who may not see the complaint learns nothing from the level
  PERFORM public.complaint_resolve(p_task, p_outcome, p_note);
  IF v_now IS DISTINCT FROM p_seen THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: triage_changed' USING ERRCODE = '55000';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_resolve(uuid, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complaint_resolve(uuid, text, text, text) TO clinic_app;--> statement-breakpoint

-- 5. prescription_item_state (0266): a medicine paid on a line of the visit that does not name its hand-over, then cancelled, asks for its money back first too.
CREATE OR REPLACE FUNCTION public.prescription_item_state(pi public.prescription_items, OUT handed numeric, OUT round_no integer, OUT kind text, OUT left_qty numeric, OUT parts integer,
  OUT part_limit integer, OUT normal_from date, OUT last_at timestamptz, OUT blocker text) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  rx public.prescriptions;
  v_in numeric;
  v_pct integer;
  x record;
BEGIN
  SELECT * INTO rx FROM public.prescriptions r WHERE r.tenant_id = pi.tenant_id AND r.id = pi.prescription_id;
  part_limit := coalesce((rx.set48_snapshot ->> 'sebagian')::integer, 4);
  v_pct := coalesce((rx.set48_snapshot ->> 'jeda')::integer, 75);
  SELECT coalesce(sum(d.quantity), 0), max(d.handed_at) INTO handed, last_at FROM public.dispensings d WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'handed';
  round_no := floor(handed / pi.quantity);
  v_in := handed - round_no * pi.quantity;
  kind := CASE WHEN v_in > 0 OR handed = 0 THEN 'rest' ELSE 'repeat' END;
  left_qty := CASE WHEN handed >= pi.quantity * (pi.repeats + 1) THEN 0 ELSE pi.quantity - v_in END;
  SELECT count(*) INTO parts FROM (SELECT sum(d.quantity) OVER (ORDER BY d.handed_at, d.id) AS upto FROM public.dispensings d
                                    WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'handed') y WHERE y.upto > round_no * pi.quantity;
  IF kind = 'repeat' AND left_qty > 0 THEN
    -- the last full round: counted from its first hand-over over all its days, and never before 75% of the last part
    SELECT min(y.day) AS first_day, max(y.day) AS last_day, sum(y.supply_days) AS days, (array_agg(y.supply_days ORDER BY y.handed_at DESC, y.id DESC))[1] AS last_days INTO x
      FROM (SELECT d.id, d.handed_at, d.supply_days, public.stock_local_date(d.tenant_id, d.branch_id, d.handed_at) AS day, sum(d.quantity) OVER (ORDER BY d.handed_at, d.id) AS upto
              FROM public.dispensings d WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'handed') y WHERE y.upto > (round_no - 1) * pi.quantity;
    normal_from := greatest(x.first_day + ceil(x.days * v_pct / 100.0)::integer, x.last_day + ceil(x.last_days * v_pct / 100.0)::integer);
  END IF;
  blocker := CASE WHEN rx.state <> 'signed' OR pi.removed_at IS NOT NULL THEN 'prescription_unsigned'
                  WHEN EXISTS (SELECT 1 FROM public.prescription_copies c WHERE c.tenant_id = rx.tenant_id AND c.prescription_id = rx.id AND c.purpose = 'beli_lain') THEN 'copy_closed'
                  WHEN left_qty <= 0 THEN 'all_taken'
                  WHEN rx.valid_until <= clock_timestamp() THEN 'prescription_expired'
                  WHEN EXISTS (SELECT 1 FROM public.prescription_pickups k WHERE k.tenant_id = pi.tenant_id AND k.prescription_item_id = pi.id AND k.state = 'doctor') THEN 'ask_doctor'
                  WHEN EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state IN ('queued','prepared'))
                    OR EXISTS (SELECT 1 FROM public.prescription_pickups k WHERE k.tenant_id = pi.tenant_id AND k.prescription_item_id = pi.id AND k.state = 'waiting') THEN 'still_waiting'
                  WHEN EXISTS (SELECT 1 FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = coalesce(d.invoice_line_id, public.dispensing_exact_line(d))
                                 JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
                                WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'cancelled'
                                  AND (public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity')).units_left > 0)
                    -- 0303: or on a line that bills the medicine without naming its hand-over: units nobody else still waits for
                    OR EXISTS (SELECT 1 FROM public.dispensings d JOIN public.invoices i ON i.tenant_id = d.tenant_id AND i.visit_id = d.visit_id AND i.state = 'issued' AND NOT i.consultation
                                 JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.dispensing_id IS NULL AND l.selection_item_id IS NULL
                                WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'cancelled' AND public.dispensing_billed_by(d, l)
                                  AND (public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity')).units_left
                                      > (SELECT coalesce(sum(ceil(o.quantity)), 0) FROM public.dispensings o
                                          WHERE o.tenant_id = d.tenant_id AND o.visit_id = d.visit_id AND o.state IN ('queued','prepared') AND public.dispensing_billed_by(o, l))) THEN 'refund_first'
                  WHEN left_qty <> trunc(left_qty) THEN 'broken_quantity' END;
END
$$;--> statement-breakpoint
