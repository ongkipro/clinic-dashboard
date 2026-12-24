-- 0268_complaint_call_repairs: b-clinic-5
-- Repairs of P21 (0257, 0258) found by trying to break it. Same signatures, owners and grants: only bodies change.

-- Rulebook 114: "a doctor looked" means after the level it has now was set. A note written while it was HIJAU is not a look at a KUNING.
CREATE OR REPLACE FUNCTION public.complaint_resolve(p_task uuid, p_outcome text, p_note text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.complaint_actor();
  t public.complaint_tasks := public.complaint_handled(a, p_task);
BEGIN
  IF coalesce(p_outcome, '') NOT IN ('kontrol_gratis','edukasi','resep_tambahan','rujuk','penjelasan','jadwal_ulang','eskalasi_tagihan','pembinaan_staf','lainnya')
     OR length(btrim(coalesce(p_note, ''))) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: resolution' USING ERRCODE = '22023';
  END IF;
  IF t.state = 'resolved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: resolved' USING ERRCODE = '55000';
  END IF;
  -- Rulebook 114: a complaint that was ever MERAH is closed by a doctor; KUNING by others only after a doctor wrote about it since it got this level or was (re)opened.
  IF t.kind = 'klinis' AND a.role NOT IN ('doctor','facility_head') THEN
    IF t.was_red THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: doctor_closes_red' USING ERRCODE = '42501';
    END IF;
    IF t.triage = 'kuning' AND NOT EXISTS (SELECT 1 FROM public.complaint_events e
         WHERE e.tenant_id = t.tenant_id AND e.task_id = t.id AND e.actor_role IN ('doctor','facility_head') AND e.kind IN ('flagged','note','triaged','reopened')
           AND e.created_at >= coalesce((SELECT max(o.created_at) FROM public.complaint_events o WHERE o.tenant_id = t.tenant_id AND o.task_id = t.id AND o.kind IN ('reopened','triaged')), '-infinity')) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: doctor_looks_first' USING ERRCODE = '42501';
    END IF;
  END IF;
  UPDATE public.complaint_tasks SET state = 'resolved', assigned_to = coalesce(t.assigned_to, a.staff_id), assigned_as = coalesce(t.assigned_as, a.role),
         resolved_at = clock_timestamp(), resolved_by = a.staff_id, resolved_as = a.role, resolution_outcome = p_outcome, resolution_note = btrim(p_note)
   WHERE tenant_id = t.tenant_id AND id = t.id;
  PERFORM public.complaint_logged(a, t, 'resolved', btrim(p_note), 'ComplaintResolved', jsonb_build_object('outcome', p_outcome));
END
$$;--> statement-breakpoint

-- Rulebook 115: the branch where the patient is may own the clock, so it is told about a complaint past its target as well.
CREATE OR REPLACE FUNCTION public.complaint_escalate_due(p_tenant uuid, p_branch uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t public.complaint_tasks;
  v_event uuid;
BEGIN
  FOR t IN SELECT * FROM public.complaint_tasks x
            WHERE x.tenant_id = p_tenant AND (p_branch IS NULL AND public.app_branch_allowed(x.branch_id) OR x.branch_id = p_branch OR x.received_branch_id = p_branch)
              AND x.state <> 'resolved' AND x.escalated_at IS NULL AND x.due_at < clock_timestamp()
            ORDER BY x.id FOR UPDATE LOOP
    UPDATE public.complaint_tasks SET escalated_at = clock_timestamp() WHERE tenant_id = t.tenant_id AND id = t.id;
    INSERT INTO public.complaint_events (tenant_id, branch_id, task_id, task_kind, kind) VALUES (t.tenant_id, t.branch_id, t.id, t.kind, 'escalated');
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (t.tenant_id, t.branch_id, 'ComplaintEscalated', 'complaint_task', t.id, jsonb_build_object('task_id', t.id, 'branch_id', t.branch_id, 'kind', t.kind))
    RETURNING id INTO v_event;
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, source_event_id)
    SELECT t.tenant_id, 'complaint_overdue', CASE t.kind WHEN 'klinis' THEN 'facility_head' ELSE 'owner' END, x.branch_id, 'complaint_task', t.id, v_event
      FROM unnest(CASE WHEN t.kind = 'klinis' AND t.received_branch_id <> t.branch_id THEN ARRAY[t.branch_id, t.received_branch_id] ELSE ARRAY[t.branch_id] END) AS x(branch_id);
  END LOOP;
END
$$;--> statement-breakpoint

-- Two areas of one service at one visit are one treatment, not a treatment 0 days later. p_not: the visit (or, as before, the execution) that does not count.
CREATE OR REPLACE FUNCTION public.interval_last_on(p_tenant uuid, p_patient uuid, p_item uuid, p_not uuid) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT max((e.finished_at AT TIME ZONE b.timezone)::date)
    FROM public.visits v
    JOIN public.treatment_executions e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop' AND e.id IS DISTINCT FROM p_not AND v.id IS DISTINCT FROM p_not
    JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
    JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id AND cv.item_id = p_item
    JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
   WHERE v.tenant_id = p_tenant AND v.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.interval_visit(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'early', coalesce((SELECT jsonb_object_agg(t.id, x.j - 'rule_id')
       FROM public.care_plans c JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
       JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       CROSS JOIN LATERAL (SELECT public.interval_early(v.tenant_id, v.patient_id, cv.item_id, v_today, v.id) AS j) x
      WHERE c.tenant_id = v.tenant_id AND c.state = 'active' AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id))) AND x.j IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id)), '{}'::jsonb),
    'skin', (SELECT jsonb_build_object('name', cv.name, 'on', (e.finished_at AT TIME ZONE b.timezone)::date)
       FROM public.visits w JOIN public.treatment_executions e ON e.tenant_id = w.tenant_id AND e.visit_id = w.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop' AND w.id <> v.id
       JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
      WHERE w.tenant_id = v.tenant_id AND w.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))
        AND cv.category IN ('peeling_chemical','laser_ablative','laser_non_ablative','microneedling') ORDER BY e.finished_at DESC, e.id LIMIT 1),
    'reasons', coalesce((SELECT jsonb_object_agg(e.plan_item_id, jsonb_build_object('reason', r.reason, 'days', r.days, 'last_on', r.last_on,
         'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.written_by)))
       FROM public.treatment_interval_reasons r JOIN public.treatment_executions e ON e.tenant_id = r.tenant_id AND e.id = r.execution_id WHERE r.tenant_id = v.tenant_id AND r.visit_id = v.id), '{}'::jsonb),
    'controls', coalesce((SELECT jsonb_object_agg(e.plan_item_id, m.days) FROM public.treatment_executions e
       JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
       CROSS JOIN LATERAL (SELECT jsonb_agg((e.finished_at AT TIME ZONE b.timezone)::date + (x ->> 'day')::integer ORDER BY (x ->> 'day')::integer) AS days
          FROM public.interval_rule_at(e.tenant_id, cv.item_id, (e.finished_at AT TIME ZONE b.timezone)::date) r, jsonb_array_elements(r.moments) x WHERE x ->> 'by' = 'kontrol') m
      WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop' AND m.days IS NOT NULL), '{}'::jsonb),
    -- the finished filler treatments: each gets a card for the patient (rulebook 118)
    'filler', coalesce((SELECT jsonb_agg(e.plan_item_id ORDER BY e.finished_at, e.id) FROM public.treatment_executions e
       JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
      WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop' AND cv.category = 'filler'), '[]'::jsonb));
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.treatment_interval_reason(p_execution uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  v_item uuid;
  v_reason text := public.safety_text(jsonb_build_object('reason', p_reason), 'reason', 3, 500, true);
  j jsonb;
  v_id uuid;
BEGIN
  SELECT cv.item_id INTO v_item FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id WHERE t.tenant_id = e.tenant_id AND t.id = e.plan_item_id;
  j := public.interval_early(e.tenant_id, (SELECT v.patient_id FROM public.visits v WHERE v.tenant_id = e.tenant_id AND v.id = e.visit_id), v_item, public.safety_today(e.tenant_id, e.branch_id), e.visit_id);
  IF j IS NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.treatment_interval_reasons (tenant_id, branch_id, visit_id, execution_id, rule_id, last_on, days, reason, written_by, written_as)
  VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, (j ->> 'rule_id')::uuid, (j ->> 'last_on')::date, (j ->> 'days')::integer, v_reason, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'treatment_execution', e.id, 'success', 'treatment_earlier_than_advised');
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'ERR_VERSION_CONFLICT: reason_written' USING ERRCODE = '55000';
END
$$;--> statement-breakpoint

-- One unanswered call noted by two people (or by a second click) counted twice and brought in the doctor. The screen says how many misses it showed ('seen'); a
-- caller without it (the version before this one) works as before.
CREATE OR REPLACE FUNCTION public.followup_call_record(p_call uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.followup_call_actor(ARRAY['nurse','doctor','facility_head','fo_cashier']);
  c public.followup_calls;
  v_kind text := p ->> 'result';
  v_note text;
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
  v_missed integer;
  v_level text;
  v_yes text;
  v_task uuid;
  v_state text;
BEGIN
  SELECT * INTO c FROM public.followup_calls x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_call FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: call not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'result' - 'answers' - 'note' - 'seen' <> '{}'::jsonb OR coalesce(v_kind, '') NOT IN ('reached','missed','message_sent')
     OR (v_kind = 'reached') <> (p ? 'answers') OR v_kind <> 'reached' AND p ? 'note'
     OR p ? 'seen' AND (v_kind <> 'missed' OR jsonb_typeof(p -> 'seen') <> 'number' OR p ->> 'seen' !~ '^[0-9]{1,4}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: call' USING ERRCODE = '22023';
  END IF;
  v_note := public.safety_text(p, 'note', 3, 500, false);
  IF c.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: call_closed' USING ERRCODE = '55000';
  END IF;
  v_missed := public.followup_call_missed(c.tenant_id, c.id);
  v_state := c.state;
  IF v_kind = 'reached' THEN
    -- a patient who calls back is recorded at once, also while the extra day or the doctor is waited for; not before the planned day
    IF c.first_due_on > v_today THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_due' USING ERRCODE = '55000';
    END IF;
    IF jsonb_typeof(p -> 'answers') <> 'object' OR EXISTS (SELECT 1 FROM public.followup_call_questions() q WHERE jsonb_typeof(p -> 'answers' -> q.code) IS DISTINCT FROM 'boolean')
       OR (SELECT count(*) FROM jsonb_object_keys(p -> 'answers')) <> (SELECT count(*) FROM public.followup_call_questions()) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: answers' USING ERRCODE = '22023';
    END IF;
    SELECT string_agg(q.label, '; ' ORDER BY q.n), (array_agg(q.triage ORDER BY array_position(ARRAY['merah','kuning','hijau'], q.triage)))[1] INTO v_yes, v_level
      FROM public.followup_call_questions() q WHERE (p -> 'answers' ->> q.code)::boolean;
    IF v_yes IS NOT NULL THEN
      v_task := public.complaint_flag_do(a, (SELECT public.patient_canonical(v.tenant_id, v.patient_id) FROM public.visits v WHERE v.tenant_id = c.tenant_id AND v.id = c.visit_id), c.branch_id, c.visit_id, NULL,
        'followup_call', jsonb_build_object('kind', 'klinis', 'triage', v_level, 'summary', 'Telepon tindak lanjut, pasien menjawab ya: ' || v_yes || coalesce('. Catatan: ' || v_note, '')));
    END IF;
    v_state := 'done';
  ELSIF v_kind = 'missed' THEN
    IF c.state <> 'open' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: waits_for_doctor' USING ERRCODE = '55000';
    ELSIF c.due_on > v_today THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_due' USING ERRCODE = '55000';
    ELSIF (p ->> 'seen')::integer <> v_missed THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: missed_noted' USING ERRCODE = '55000';
    END IF;
    v_state := CASE WHEN v_missed + 1 < 2 THEN 'open' WHEN c.watched THEN 'waiting_doctor' WHEN v_missed + 1 = 2 THEN 'open' ELSE 'unreached' END;
  ELSE
    IF v_missed < 2 AND c.state <> 'waiting_doctor' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: call_first' USING ERRCODE = '55000';
    ELSIF EXISTS (SELECT 1 FROM public.followup_call_attempts x WHERE x.tenant_id = c.tenant_id AND x.call_id = c.id AND x.kind = 'message_sent') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: message_sent' USING ERRCODE = '55000';
    END IF;
  END IF;
  INSERT INTO public.followup_call_attempts (tenant_id, branch_id, call_id, kind, answers, note, complaint_id, made_by, made_as)
  VALUES (c.tenant_id, c.branch_id, c.id, v_kind, p -> 'answers', v_note, v_task, a.staff_id, a.role);
  UPDATE public.followup_calls SET state = v_state, closed_at = CASE WHEN v_state IN ('done','unreached') THEN clock_timestamp() END,
         due_on = CASE WHEN v_kind = 'missed' AND v_missed + 1 = 2 THEN v_today + 1 ELSE c.due_on END
   WHERE tenant_id = c.tenant_id AND id = c.id;
  IF v_state = 'waiting_doctor' AND c.state = 'open' THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
    VALUES (c.tenant_id, 'followup_unreached', 'doctor', c.branch_id, 'followup_call', c.id, a.staff_id);
  END IF;
  PERFORM public.audit_append('settings_change', 'followup_call', c.id, 'success', 'followup_call_' || v_kind);
  RETURN jsonb_build_object('state', v_state, 'missed', v_missed + CASE WHEN v_kind = 'missed' THEN 1 ELSE 0 END, 'complaint_id', v_task);
END
$$;--> statement-breakpoint

-- Rulebook 25: a package is paid treatment too. Each session done gives the moments its service had on that day, from that day; before a session is done there is
-- nothing to check on. A plain line counts each of its treatments (never more than were bought), not only the first.
CREATE OR REPLACE FUNCTION public.control_terms(p_tenant uuid, p_line uuid, OUT allowed integer, OUT until date, OUT moments date[])
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l public.invoice_lines;
  i public.invoices;
  cv public.catalog_versions;
  v_tz text;
  v_bought date;
  v_done date[];
  v_days integer[];
  v_people uuid[];
BEGIN
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = p_line;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = p_tenant AND x.id = l.invoice_id;
  SELECT * INTO cv FROM public.catalog_versions x WHERE x.tenant_id = p_tenant AND x.id = l.catalog_version_id;
  SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = i.branch_id;
  v_bought := (i.issued_at AT TIME ZONE v_tz)::date;
  v_people := public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, i.patient_id));
  SELECT coalesce(array_agg((m ->> 'day')::integer ORDER BY (m ->> 'day')::integer), '{}') INTO v_days
    FROM public.interval_rule_at(p_tenant, cv.item_id, v_bought) r, jsonb_array_elements(r.moments) m WHERE m ->> 'by' = 'kontrol';
  IF cardinality(v_days) > 0 THEN
    SELECT array_agg(x.d) INTO v_done FROM (SELECT (e.finished_at AT TIME ZONE v_tz)::date AS d
      FROM public.visits v JOIN public.treatment_executions e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.counted
      JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions x ON x.tenant_id = t.tenant_id AND x.id = t.catalog_version_id AND x.item_id = cv.item_id
     WHERE v.tenant_id = p_tenant AND v.patient_id = ANY (v_people) AND (e.finished_at AT TIME ZONE v_tz)::date >= v_bought
     GROUP BY 1 ORDER BY 1 LIMIT greatest(l.quantity, 1)) x;
    SELECT array_agg(d + n ORDER BY d + n) INTO moments FROM unnest(coalesce(v_done, ARRAY[v_bought])) d, unnest(v_days) n;
  ELSE
    -- the sessions of a package that were done on the buyer; a session given to a family member is that person's
    SELECT array_agg(x.d + (m ->> 'day')::integer ORDER BY x.d + (m ->> 'day')::integer) INTO moments
      FROM (SELECT s.service_item_id, (s.redeemed_at AT TIME ZONE v_tz)::date AS d FROM public.packages k JOIN public.package_sessions s ON s.tenant_id = k.tenant_id AND s.package_id = k.id AND s.state = 'redeemed'
             WHERE k.tenant_id = p_tenant AND k.invoice_line_id = l.id AND (s.beneficiary_patient_id IS NULL OR s.beneficiary_patient_id = ANY (v_people))
             GROUP BY 1, 2) x
      CROSS JOIN LATERAL public.interval_rule_at(p_tenant, x.service_item_id, x.d) r CROSS JOIN LATERAL jsonb_array_elements(r.moments) m WHERE m ->> 'by' = 'kontrol';
  END IF;
  moments := coalesce(moments, '{}');
  allowed := least(greatest(coalesce(cv.control_count, 0), cardinality(moments)), 20); -- 20: the most one line can hold (control_schedule)
  IF allowed > 0 THEN
    until := greatest(v_bought + coalesce(cv.control_validity_days, 0), moments[cardinality(moments)]);
  END IF;
END
$$;--> statement-breakpoint

-- The bill number of another branch is not for the front office, manager or doctor of this one (the cashier refuses it too); what is left is never below zero.
CREATE OR REPLACE FUNCTION public.control_lines(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  p public.patients;
BEGIN
  IF a.role NOT IN ('owner','manager','fo_cashier','doctor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not schedule a control' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO p FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = public.patient_canonical(a.tenant_id, p_patient);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('today', public.safety_today(a.tenant_id, a.branch_id), 'patient', jsonb_build_object('id', p.id, 'name', p.full_name, 'mrn', p.mrn),
    'days', coalesce((public.setting_value_at('SET-7', NULL, clock_timestamp()) ->> 'hari')::integer, 7),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('line_id', l.id, 'item', cv.name, 'bought_on', (i.issued_at AT TIME ZONE b.timezone)::date, 'branch_id', b.id, 'branch_name', b.name,
         'here', a.role = 'owner' OR b.id = a.branch_id, 'number', CASE WHEN a.role = 'owner' OR a.role <> 'doctor' AND b.id = a.branch_id THEN i.number END, 'allowed', t.allowed, 'until', t.until, 'moments', to_jsonb(t.moments), 'controls', x.rows,
         'left', greatest(t.allowed - x.taken, 0)) ORDER BY i.issued_at DESC, l.id)
      FROM public.invoices i JOIN public.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id
      JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
      JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
      CROSS JOIN LATERAL public.control_terms(l.tenant_id, l.id) t
      CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE c.state <> 'cancelled')::integer AS taken, coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'control_date', c.control_date, 'valid_until', c.valid_until, 'state', c.state,
             'moved', c.cancel_code IS NOT DISTINCT FROM 'moved') ORDER BY c.seq), '[]'::jsonb) AS rows FROM public.consultation_controls c WHERE c.tenant_id = l.tenant_id AND c.invoice_line_id = l.id) x
     WHERE i.tenant_id = a.tenant_id AND i.patient_id = ANY (public.patient_cluster(a.tenant_id, p.id)) AND i.state = 'issued' AND NOT i.consultation
       AND (i.issued_at > clock_timestamp() - interval '400 days' OR EXISTS (SELECT 1 FROM public.packages k WHERE k.tenant_id = l.tenant_id AND k.invoice_line_id = l.id AND k.validity_end > clock_timestamp() - interval '90 days'))
       AND t.allowed > 0 AND NOT public.consultation_line_refunded(l.tenant_id, l.id, NULL, NULL)), '[]'::jsonb));
END
$$;
