-- 0265_commission_earned_repairs: c-com-1
-- Repairs of 0255 (rules 49 to 62), found by attacking it. Functions only: no table, no stored row changes. Each body is the last one plus the lines marked 0265.

-- commission_performers_sync (from 0255_commission_earned.sql): the sessions of a package are read again when its sales commission changes, so the order of naming, paying and treating makes no difference.
CREATE OR REPLACE FUNCTION public.commission_performers_sync(p_tenant uuid, p_line uuid, p_cause text, p_fact_kind text, p_fact uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid;
BEGIN
  PERFORM public.commission_consultation_sync(p_tenant, p_line, p_cause, p_fact_kind, p_fact);
  FOR v_id IN SELECT x.execution_id FROM public.commission_line_executions(p_tenant, p_line) x LOOP
    PERFORM public.commission_execution_sync(p_tenant, v_id, p_cause, p_fact_kind, p_fact);
  END LOOP;
  IF public.commission_line_earns(p_tenant, p_line) THEN
    FOR v_id IN SELECT u.session_id FROM public.invoice_lines l JOIN public.package_substitutions u ON u.tenant_id = l.tenant_id AND u.id = l.substitution_id
                 WHERE l.tenant_id = p_tenant AND l.id = p_line LOOP
      PERFORM public.commission_session_sync(p_tenant, v_id, p_cause, p_fact_kind, p_fact);
    END LOOP;
    FOR v_id IN SELECT s.id FROM public.packages o JOIN public.packages x ON x.tenant_id = o.tenant_id AND coalesce(x.restored_from_id, x.id) = o.id -- 0265
                  JOIN public.package_sessions s ON s.tenant_id = x.tenant_id AND s.package_id = x.id AND s.state = 'redeemed'
                 WHERE o.tenant_id = p_tenant AND o.invoice_line_id = p_line ORDER BY s.id LOOP
      PERFORM public.commission_session_sync(p_tenant, v_id, p_cause, p_fact_kind, p_fact);
    END LOOP;
  END IF;
END
$$;--> statement-breakpoint

-- commission_line_earn (from 0255_commission_earned.sql): a merge after the first money never makes a second person the one who brought the patient.
CREATE OR REPLACE FUNCTION public.commission_line_earn(p_tenant uuid, p_line uuid, p_fact_kind text, p_fact uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  i public.invoices;
  sa public.commission_sale_attributions;
  v_new uuid;
BEGIN
  SELECT x.* INTO i FROM public.invoices x JOIN public.invoice_lines l ON l.tenant_id = x.tenant_id AND l.invoice_id = x.id WHERE l.tenant_id = p_tenant AND l.id = p_line;
  SELECT * INTO sa FROM public.commission_sale_attributions x WHERE x.tenant_id = p_tenant AND x.invoice_id = i.id AND x.state = 'active';
  IF public.commission_line_basis(p_tenant, p_line) > 0 THEN
    PERFORM public.commission_contribution(p_tenant, i.sold_branch_id, sa.closing_bc_staff_id, 'closing_bc', 'invoice_line', p_line, p_line, i.issued_at);
    PERFORM public.commission_contribution(p_tenant, i.sold_branch_id, sa.guiding_bc_staff_id, 'guiding_bc', 'invoice_line', p_line, p_line, i.issued_at);
    v_new := public.commission_new_patient_staff(p_tenant, i.id);
    IF NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.commission_contributions c ON c.tenant_id = l.tenant_id AND c.invoice_line_id = l.id -- 0265
                    WHERE l.tenant_id = p_tenant AND l.invoice_id = i.id AND c.contribution_type = 'new_patient' AND c.staff_id <> v_new) THEN
      PERFORM public.commission_contribution(p_tenant, i.sold_branch_id, v_new, 'new_patient', 'invoice_line', p_line, p_line, i.issued_at);
    END IF;
  END IF;
  PERFORM public.commission_line_sync(p_tenant, p_line, 'attribution', p_fact_kind, p_fact);
END
$$;--> statement-breakpoint

-- commission_attribute_sale (from 0255_commission_earned.sql): the seller of a package may name herself while no money came in; one waiting request per bill, because its decision writes both names.
CREATE OR REPLACE FUNCTION public.commission_attribute_sale(p_key text, p_invoice uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_attribution_actor();
  i public.invoices;
  cur public.commission_sale_attributions;
  v_id uuid;
  v_closing uuid;
  v_guiding uuid;
  v_approval uuid;
  v_zone text;
  v_named uuid[];
  v_reason text;
BEGIN
  SELECT x.id, x.state INTO v_id, cur.state FROM public.commission_sale_attributions x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN jsonb_build_object('attribution_id', v_id, 'state', cur.state);
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice FOR UPDATE;
  IF i.id IS NULL OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id OR i.counter THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice_not_issued' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.commission_sale_attributions x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND x.state = 'pending_approval') THEN -- 0265
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: attribution_pending' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'closing_bc_staff_id' - 'guiding_bc_staff_id' - 'reason' <> '{}'::jsonb
     OR NOT (p ? 'closing_bc_staff_id' OR p ? 'guiding_bc_staff_id') OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: attribution' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO cur FROM public.commission_sale_attributions x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND x.state = 'active' FOR UPDATE;
  v_closing := coalesce((p ->> 'closing_bc_staff_id')::uuid, cur.closing_bc_staff_id);
  v_guiding := coalesce((p ->> 'guiding_bc_staff_id')::uuid, cur.guiding_bc_staff_id);
  IF EXISTS (SELECT 1 FROM unnest(ARRAY[v_closing, v_guiding]) s(id) WHERE s.id IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = i.tenant_id AND r.staff_id = s.id AND r.role = 'bc')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_a_bc' USING ERRCODE = '22023';
  END IF;
  v_reason := NULLIF(btrim(coalesce(p ->> 'reason', '')), '');
  -- the people who get something they did not have
  v_named := array_remove(ARRAY[CASE WHEN v_closing IS DISTINCT FROM cur.closing_bc_staff_id THEN v_closing END, CASE WHEN v_guiding IS DISTINCT FROM cur.guiding_bc_staff_id THEN v_guiding END], NULL);
  v_zone := (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id);
  IF (cur.closing_bc_staff_id IS NULL OR cur.closing_bc_staff_id = v_closing) AND (cur.guiding_bc_staff_id IS NULL OR cur.guiding_bc_staff_id = v_guiding)
     -- 0255: filled in at once only by somebody else, on the day of the sale, before a batch that was sent in holds commission of this bill
     -- 0265: or by the seller herself on a sale without a visit, before any money
     AND (cardinality(v_named) = 0 OR (NOT a.staff_id = ANY (v_named)
            OR i.visit_id IS NULL AND i.issued_by = a.staff_id
               AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND public.commission_line_basis(l.tenant_id, l.id) > 0))
          AND (clock_timestamp() AT TIME ZONE v_zone)::date = (i.issued_at AT TIME ZONE v_zone)::date
          AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.commission_contributions c ON c.tenant_id = l.tenant_id AND c.invoice_line_id = l.id
                            JOIN public.commission_entitlements e ON e.tenant_id = c.tenant_id AND e.contribution_id = c.id
                           WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND public.commission_entitlement_sealed(e.tenant_id, e.id))) THEN
    -- naming the BC is part of the sale until money is received; after that somebody forgot, and says why
    IF length(coalesce(v_reason, 'sale')) NOT BETWEEN 3 AND 500 OR v_reason IS NULL AND cardinality(v_named) > 0
         AND EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND public.commission_line_basis(l.tenant_id, l.id) > 0) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: fill_reason' USING ERRCODE = '22023';
    END IF;
    IF cur.id IS NOT NULL THEN
      UPDATE public.commission_sale_attributions SET state = 'superseded', ended_at = clock_timestamp() WHERE tenant_id = cur.tenant_id AND id = cur.id;
    END IF;
    INSERT INTO public.commission_sale_attributions (tenant_id, branch_id, invoice_id, closing_bc_staff_id, guiding_bc_staff_id, state, source, reason,
                                                     attributed_by, attributed_as, command_key)
    VALUES (i.tenant_id, i.branch_id, i.id, v_closing, v_guiding, 'active', 'command', v_reason, a.staff_id, a.role, p_key)
    RETURNING id INTO v_id;
    PERFORM public.commission_attribution_reconcile(i.tenant_id, i.id, a.staff_id, a.role);
    PERFORM public.audit_append('money_correction', 'commission_attribution', v_id, 'success', 'commission_attributed');
    RETURN jsonb_build_object('attribution_id', v_id, 'state', 'active');
  END IF;
  -- a correction: a pending row the approval activates (its id is the approval subject)
  IF length(coalesce(v_reason, '')) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF NOT a.role = ANY (SELECT unnest(t.requester_roles) FROM public.approval_types t WHERE t.key = 'attribution_correction') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: attribution_request' USING ERRCODE = '42501'; -- 0022, 0182: cashier, manager or finance asks
  END IF;
  v_id := public.uuid_generate_v7();
  v_approval := public.approval_request('attribution_correction', 'commission_sale_attribution', v_id, v_reason, i.branch_id, NULL);
  INSERT INTO public.commission_sale_attributions (id, tenant_id, branch_id, invoice_id, closing_bc_staff_id, guiding_bc_staff_id, state, source, approval_id,
                                                   reason, attributed_by, attributed_as, command_key)
  VALUES (v_id, i.tenant_id, i.branch_id, i.id, v_closing, v_guiding, 'pending_approval', 'correction', v_approval, v_reason, a.staff_id, a.role, p_key);
  RETURN jsonb_build_object('attribution_id', v_id, 'state', 'pending_approval');
EXCEPTION WHEN invalid_text_representation THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: attribution' USING ERRCODE = '22023';
END
$$;--> statement-breakpoint

-- treatment_note_write (from 0242_treatment_record_repairs.sql): the note belongs to the performer the record names now (0255 signed correction).
CREATE OR REPLACE FUNCTION public.treatment_note_write(p_execution uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  o public.treatment_notes;
  v_body text;
  v_reason text;
  v_kind text;
  v_sign boolean;
  v_last integer;
  v_content jsonb;
  v_id uuid;
  v_seen timestamptz;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'body' - 'sign' - 'kind' - 'version' - 'reason' - 'seen' <> '{}'::jsonb OR jsonb_typeof(p -> 'sign') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_seen := (p ->> 'seen')::timestamptz;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END;
  v_sign := (p ->> 'sign')::boolean;
  v_body := public.safety_text(p, 'body', 3, 4000, true);
  IF e.state <> 'finished' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_finished' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO o FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.version = 1;
  SELECT coalesce(max(n.version), 0) INTO v_last FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.signed_at IS NOT NULL;
  IF NOT v_sign THEN
    IF a.staff_id IS DISTINCT FROM public.treatment_performer_of(e.tenant_id, e.id) AND a.staff_id IS DISTINCT FROM e.assisting_staff_id AND a.staff_id IS DISTINCT FROM e.finished_by THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: not_your_treatment' USING ERRCODE = '42501';
    ELSIF v_last > 0 THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: note_signed' USING ERRCODE = '55000';
    ELSIF o.id IS NOT NULL AND o.written_at IS DISTINCT FROM v_seen THEN -- 0242: someone else wrote since this screen was opened
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: note_changed' USING ERRCODE = '55000';
    END IF;
    IF o.id IS NULL THEN
      INSERT INTO public.treatment_notes (tenant_id, branch_id, visit_id, execution_id, version, kind, body, written_by, written_as)
      VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, 1, 'original', v_body, a.staff_id, a.role) RETURNING id INTO v_id;
    ELSE
      UPDATE public.treatment_notes SET body = v_body, written_by = a.staff_id, written_as = a.role, written_at = clock_timestamp() WHERE tenant_id = o.tenant_id AND id = o.id RETURNING id INTO v_id;
    END IF;
    PERFORM public.audit_append('settings_change', 'treatment_note', v_id, 'success', 'treatment_note_kept');
    RETURN jsonb_build_object('id', v_id, 'version', 1, 'signed', false);
  END IF;
  IF a.staff_id IS DISTINCT FROM public.treatment_performer_of(e.tenant_id, e.id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: performer_only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                   JOIN public.auth_user u ON u.id = m.account_id AND u.two_factor_enabled WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: second_factor_required' USING ERRCODE = '42501';
  END IF;
  v_kind := coalesce(p ->> 'kind', 'original');
  IF v_kind NOT IN ('original','correction','addendum') OR (v_kind = 'original') <> (v_last = 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN v_last > 0 THEN 'note_signed' ELSE 'not_signed' END USING ERRCODE = '55000';
  END IF;
  IF v_last = 0 AND o.id IS NOT NULL AND o.written_at IS DISTINCT FROM v_seen THEN -- 0242
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: note_changed' USING ERRCODE = '55000';
  END IF;
  IF v_last > 0 THEN
    v_reason := public.safety_text(p, 'reason', 3, 500, true);
    IF (p ->> 'version') IS DISTINCT FROM v_last::text THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: stale_version' USING ERRCODE = '55000';
    ELSIF v_kind = 'correction' AND NOT public.treatment_note_open(e.tenant_id, e.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_window_closed' USING ERRCODE = '55000';
    ELSIF v_kind = 'correction' AND v_body = (SELECT n.body FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.kind <> 'addendum' ORDER BY n.version DESC LIMIT 1) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: no_change' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- what was signed: the treatment as it stands now, with the note
  v_content := public.treatment_record_json(e) || jsonb_strip_nulls(jsonb_build_object('note', v_body, 'kind', v_kind, 'reason', v_reason));
  IF o.id IS NOT NULL AND v_last = 0 THEN
    UPDATE public.treatment_notes SET body = v_body, signed_by = a.staff_id, signed_as = a.role, signed_at = clock_timestamp(), content = v_content, content_hash = public.record_hash(v_content)
     WHERE tenant_id = o.tenant_id AND id = o.id RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.treatment_notes (tenant_id, branch_id, visit_id, execution_id, version, kind, body, reason, written_by, written_as, signed_by, signed_as, signed_at, content, content_hash)
    VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, v_last + 1, v_kind, v_body, v_reason, a.staff_id, a.role, a.staff_id, a.role, clock_timestamp(), v_content, public.record_hash(v_content)) RETURNING id INTO v_id;
  END IF;
  PERFORM public.audit_append('sign', 'treatment_note', v_id, 'success', 'treatment_note_' || CASE v_kind WHEN 'original' THEN 'signed' WHEN 'correction' THEN 'corrected' ELSE 'added' END);
  RETURN jsonb_build_object('id', v_id, 'version', greatest(v_last + 1, 1), 'signed', true);
END
$$;--> statement-breakpoint

-- treatment_record (from 0242_treatment_record_repairs.sql): as above.
CREATE OR REPLACE FUNCTION public.treatment_record(p_visit uuid) RETURNS jsonb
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
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = v.tenant_id AND x.id = v.branch_id;
  SELECT * INTO pt FROM public.patients x WHERE x.tenant_id = v.tenant_id AND x.id = public.patient_canonical(v.tenant_id, v.patient_id);
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'treatment_record_viewed');
  RETURN jsonb_build_object('today', public.safety_today(v.tenant_id, v.branch_id), 'timezone', b.timezone, 'branch', b.name, 'address', b.address,
    'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = v.tenant_id), 'patient', pt.full_name, 'mrn', pt.mrn,
    'reader', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'items', coalesce((SELECT jsonb_agg(public.treatment_record_json(e) || jsonb_build_object('notes', public.treatment_notes_json(e.tenant_id, e.id), 'asked', e.finished_at >= public.treatment_notes_from(),
        'may', CASE WHEN a.staff_id = public.treatment_performer_of(e.tenant_id, e.id) THEN CASE WHEN n.id IS NULL THEN 'sign' WHEN public.treatment_note_open(e.tenant_id, e.id) THEN 'correct' ELSE 'add' END
                    WHEN n.id IS NULL AND a.staff_id IN (e.assisting_staff_id, e.finished_by) THEN 'write' END,
        'aftercare', CASE WHEN e.counted THEN nullif(btrim(coalesce(cv.aftercare_text, '')), '') END,
        'control', (SELECT jsonb_build_object('id', c.id, 'wanted_on', c.wanted_on, 'outcome', c.outcome, 'by_room', c.closed_as IN ('doctor','nurse','therapist')) FROM public.control_visit_requests c
                     WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id ORDER BY c.asked_at DESC, c.id DESC LIMIT 1)) ORDER BY e.finished_at, e.id)
        FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        LEFT JOIN public.treatment_notes n ON n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.version = 1 AND n.signed_at IS NOT NULL
       WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished'), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- treatment_notes_due (from 0242_treatment_record_repairs.sql): as above.
CREATE OR REPLACE FUNCTION public.treatment_notes_due() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
BEGIN
  IF NOT public.treatment_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('execution_id', e.id, 'visit_id', e.visit_id, 'treatment', cv.name, 'patient_name', p.full_name, 'patient_mrn', p.mrn, 'finished_at', e.finished_at, 'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = e.tenant_id AND b.id = e.branch_id)) ORDER BY e.finished_at, e.id)
    FROM public.treatment_executions e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id JOIN public.patients p ON p.tenant_id = v.tenant_id AND p.id = public.patient_canonical(v.tenant_id, v.patient_id)
    JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
   WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND public.treatment_performer_of(e.tenant_id, e.id) = a.staff_id AND e.state = 'finished' AND e.finished_at > clock_timestamp() - interval '14 days' AND e.finished_at >= public.treatment_notes_from()
     AND NOT EXISTS (SELECT 1 FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.signed_at IS NOT NULL)), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- satusehat_materialize (from 0117_satusehat_resources.sql): a record sent after a signed correction names who did the treatment.
CREATE OR REPLACE FUNCTION public.satusehat_materialize(o public.satusehat_outbox, p_env text, p_org text, p_ctx jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  rv public.record_versions;
  r record;
  l public.satusehat_links;
  v_fp text;
  v_reg uuid;
  v_valid boolean;
  v_pinned boolean;
  v_enc jsonb := jsonb_build_array(jsonb_build_array('Encounter', 'visit'));
BEGIN
  SELECT * INTO rv FROM public.record_versions x WHERE x.tenant_id = o.tenant_id AND x.id = o.exam_version_id;
  SELECT s.id INTO v_reg FROM public.satusehat_code_systems s WHERE s.kind = 'icd10' AND s.code = '*' AND s.effective_to IS NULL;
  FOR r IN
    SELECT 'Encounter'::text AS fhir_type, 'visit'::text AS local_key,
           jsonb_build_object('visit_id', o.visit_id, 'class', 'AMB', 'organization', p_org) || p_ctx AS m, NULL::text AS hold
    UNION ALL
    SELECT 'Condition', 'exam:' || c, jsonb_build_object('code', c, 'system', 'http://hl7.org/fhir/sid/icd-10', 'register_id', v_reg, 'rank', ord,
           'organization', p_org, 'patient_ihs', p_ctx ->> 'patient_ihs', 'visit_id', o.visit_id, 'parents', v_enc), NULL
      FROM jsonb_array_elements_text(rv.content -> 'icd10_codes') WITH ORDINALITY AS t(c, ord)
    UNION ALL
    SELECT 'Observation', 'exam:' || x.key,
           jsonb_build_object('field', x.key, 'code', s.code, 'display', s.display, 'register_id', s.id,
             'value', CASE WHEN x.key = 'suhu_c10' THEN (x.value #>> '{}')::numeric / 10 ELSE (x.value #>> '{}')::numeric END, 'unit', u.unit, 'ucum', u.ucum,
             'organization', p_org, 'patient_ihs', p_ctx ->> 'patient_ihs', 'practitioner_ihs', p_ctx ->> 'practitioner_ihs',
             'effective', p_ctx ->> 'in_progress_at', 'visit_id', o.visit_id, 'parents', v_enc),
           CASE WHEN s.id IS NULL OR u.ucum IS NULL THEN 'terminology_unmapped' END
      FROM jsonb_each(coalesce(rv.content -> 'vitals', '{}'::jsonb)) x
      LEFT JOIN public.satusehat_code_systems s ON s.kind = 'loinc' AND s.local_field = x.key AND s.effective_to IS NULL
      LEFT JOIN (VALUES ('td_sistolik', 'mmHg', 'mm[Hg]'), ('td_diastolik', 'mmHg', 'mm[Hg]'), ('nadi', 'beats/minute', '/min'), ('suhu_c10', 'C', 'Cel'),
                        ('berat_kg', 'kg', 'kg')) u(field, unit, ucum) ON u.field = x.key
    UNION ALL
    SELECT 'Procedure', 'exec:' || te.id,
           jsonb_build_object('execution_id', te.id, 'code', mp.code, 'display', mp.display, 'map_id', mp.id, 'register_id', s9.id,
             'organization', p_org, 'patient_ihs', p_ctx ->> 'patient_ihs', 'practitioner_ihs', public.satusehat_ihs(te.tenant_id, public.treatment_performer_of(te.tenant_id, te.id)),
             'start', te.started_at, 'end', te.finished_at, 'parents', v_enc),
           CASE WHEN mp.id IS NULL OR s9.id IS NULL THEN 'terminology_unmapped'
                WHEN public.satusehat_ihs(te.tenant_id, public.treatment_performer_of(te.tenant_id, te.id)) IS NULL THEN 'practitioner_unresolved' END
      FROM public.treatment_executions te
      JOIN public.plan_items pi ON pi.tenant_id = te.tenant_id AND pi.id = te.plan_item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = pi.tenant_id AND cv.id = pi.catalog_version_id
      LEFT JOIN public.satusehat_code_maps mp ON mp.tenant_id = te.tenant_id AND mp.item_id = cv.item_id AND mp.kind = 'icd9cm' AND mp.effective_to IS NULL
      LEFT JOIN public.satusehat_code_systems s9 ON s9.kind = 'icd9cm' AND s9.code = '*' AND s9.effective_to IS NULL
     WHERE te.tenant_id = o.tenant_id AND te.visit_id = o.visit_id AND te.state = 'finished' AND te.counted
    UNION ALL
    SELECT 'Medication', 'med:' || it.id, jsonb_build_object('item_id', it.id, 'kfa', it.kfa_code, 'register_id', sk.id, 'organization', p_org),
           CASE WHEN it.kfa_code IS NULL OR sk.id IS NULL THEN 'terminology_unmapped' END
      FROM public.prescription_items it
      JOIN public.prescriptions pr ON pr.tenant_id = it.tenant_id AND pr.id = it.prescription_id AND pr.state = 'signed'
      LEFT JOIN public.satusehat_code_systems sk ON sk.kind = 'kfa' AND sk.code = '*' AND sk.effective_to IS NULL
     WHERE it.tenant_id = o.tenant_id AND it.visit_id = o.visit_id AND it.removed_at IS NULL
    UNION ALL
    SELECT 'MedicationRequest', 'mreq:' || it.id,
           jsonb_build_object('item_id', it.id, 'prescription_id', pr.id, 'signa', it.signa, 'quantity', it.quantity, 'authored_on', pr.signed_at,
             'organization', p_org, 'patient_ihs', p_ctx ->> 'patient_ihs', 'practitioner_ihs', public.satusehat_ihs(pr.tenant_id, pr.prescriber_staff_id),
             'parents', v_enc || jsonb_build_array(jsonb_build_array('Medication', 'med:' || it.id))),
           CASE WHEN public.satusehat_ihs(pr.tenant_id, pr.prescriber_staff_id) IS NULL THEN 'practitioner_unresolved' END
      FROM public.prescription_items it
      JOIN public.prescriptions pr ON pr.tenant_id = it.tenant_id AND pr.id = it.prescription_id AND pr.state = 'signed'
     WHERE it.tenant_id = o.tenant_id AND it.visit_id = o.visit_id AND it.removed_at IS NULL
    UNION ALL
    SELECT 'MedicationDispense', 'mdisp:' || d.id,
           jsonb_build_object('dispensing_id', d.id, 'item_id', it.id, 'quantity', d.quantity, 'handed_over', d.handed_at,
             'organization', p_org, 'patient_ihs', p_ctx ->> 'patient_ihs', 'practitioner_ihs', public.satusehat_ihs(d.tenant_id, d.handed_by),
             'parents', v_enc || jsonb_build_array(jsonb_build_array('Medication', 'med:' || it.id), jsonb_build_array('MedicationRequest', 'mreq:' || it.id))),
           CASE WHEN public.satusehat_ihs(d.tenant_id, d.handed_by) IS NULL THEN 'practitioner_unresolved' END
      FROM public.dispensings d
      JOIN public.prescription_items it ON it.tenant_id = d.tenant_id AND it.id = d.prescription_item_id AND it.removed_at IS NULL
      JOIN public.prescriptions pr ON pr.tenant_id = it.tenant_id AND pr.id = it.prescription_id AND pr.state = 'signed'
     WHERE d.tenant_id = o.tenant_id AND d.visit_id = o.visit_id AND d.state = 'handed'
  LOOP
    -- the rank lives in the Encounter's diagnosis list, not in the Condition: it is pinned but not part of the Condition's content
    v_fp := encode(sha256(convert_to((r.m - 'rank')::text, 'UTF8')), 'hex');
    SELECT * INTO l FROM public.satusehat_links x
     WHERE x.tenant_id = o.tenant_id AND x.environment = p_env AND x.fhir_type = r.fhir_type AND x.visit_id = o.visit_id AND x.local_key = r.local_key FOR UPDATE;
    IF l.id IS NULL THEN
      INSERT INTO public.satusehat_links (tenant_id, branch_id, environment, visit_id, fhir_type, local_key, organization_id, current_revision, status, status_reason)
      VALUES (o.tenant_id, o.branch_id, p_env, o.visit_id, r.fhir_type, r.local_key, p_org, o.revision,
              CASE WHEN r.hold IS NULL THEN 'queued' ELSE 'held' END, r.hold) RETURNING * INTO l;
    ELSIF l.current_revision < o.revision THEN
      IF l.status = 'confirmed' AND v_fp = (SELECT lr.fingerprint FROM public.satusehat_link_revisions lr
                                              WHERE lr.tenant_id = l.tenant_id AND lr.link_id = l.id AND lr.revision = l.confirmed_revision) THEN
        UPDATE public.satusehat_links SET current_revision = o.revision, confirmed_revision = o.revision, updated_at = clock_timestamp()
         WHERE tenant_id = l.tenant_id AND id = l.id;
      ELSIF l.status IN ('confirmed','held','queued') THEN
        UPDATE public.satusehat_links SET current_revision = o.revision, status = 'queued', status_reason = NULL, next_at = clock_timestamp(), updated_at = clock_timestamp()
         WHERE tenant_id = l.tenant_id AND id = l.id;
      ELSE
        -- failed / exception / outcome_unknown / withdrawal_pending: the barrier holds; the revision moves forward and waits behind it
        UPDATE public.satusehat_links SET current_revision = o.revision, updated_at = clock_timestamp() WHERE tenant_id = l.tenant_id AND id = l.id;
      END IF;
    END IF;
    SELECT * INTO l FROM public.satusehat_links x WHERE x.tenant_id = o.tenant_id AND x.id = l.id;
    v_pinned := EXISTS (SELECT 1 FROM public.satusehat_link_revisions lr WHERE lr.tenant_id = l.tenant_id AND lr.link_id = l.id AND lr.revision = l.current_revision);
    IF r.hold IS NULL OR v_pinned THEN
      INSERT INTO public.satusehat_link_revisions (tenant_id, link_id, revision, exam_version_id, materialized, fingerprint, organization_id)
      VALUES (o.tenant_id, l.id, l.current_revision, o.exam_version_id, r.m, v_fp, p_org) ON CONFLICT DO NOTHING;
      -- production sends only validated terminology: decided by the register / map rows PINNED for the link's current revision
      SELECT (rg.id IS NULL OR rg.validated) AND (mp.id IS NULL OR mp.validated) INTO v_valid
        FROM public.satusehat_link_revisions lr
        LEFT JOIN public.satusehat_code_systems rg ON rg.id = (lr.materialized ->> 'register_id')::uuid
        LEFT JOIN public.satusehat_code_maps mp ON mp.tenant_id = lr.tenant_id AND mp.id = (lr.materialized ->> 'map_id')::uuid
       WHERE lr.tenant_id = l.tenant_id AND lr.link_id = l.id AND lr.revision = l.current_revision;
      IF p_env = 'production' AND NOT coalesce(v_valid, false) THEN
        UPDATE public.satusehat_links SET status = 'held', status_reason = 'mapping_unvalidated', updated_at = clock_timestamp()
         WHERE tenant_id = l.tenant_id AND id = l.id AND status = 'queued';
      ELSE
        UPDATE public.satusehat_links SET status = 'queued', status_reason = NULL, next_at = clock_timestamp(), updated_at = clock_timestamp()
         WHERE tenant_id = l.tenant_id AND id = l.id AND status = 'held'
           AND status_reason IN ('mapping_unvalidated','terminology_unmapped','practitioner_unresolved');
      END IF;
    ELSE
      UPDATE public.satusehat_links SET status = 'held', status_reason = r.hold, updated_at = clock_timestamp()
       WHERE tenant_id = l.tenant_id AND id = l.id AND status = 'queued';
    END IF;
  END LOOP;
  -- a source gone from this revision (no guide rule for withdrawal: manual)
  UPDATE public.satusehat_links x SET status = 'withdrawal_pending', status_reason = 'source_removed', updated_at = clock_timestamp()
   WHERE x.tenant_id = o.tenant_id AND x.environment = p_env AND x.visit_id = o.visit_id AND x.fhir_type <> 'Encounter' AND x.status IN ('confirmed','queued','held')
     AND x.current_revision < o.revision AND x.remote_id IS NOT NULL;
  UPDATE public.satusehat_links x SET status = 'held', status_reason = 'source_removed', updated_at = clock_timestamp()
   WHERE x.tenant_id = o.tenant_id AND x.environment = p_env AND x.visit_id = o.visit_id AND x.fhir_type <> 'Encounter' AND x.status = 'queued'
     AND x.current_revision < o.revision AND x.remote_id IS NULL;
  -- organization binding (plan §6, r2 P1-3)
  UPDATE public.satusehat_links x SET status = 'exception', status_reason = 'organization_changed', updated_at = clock_timestamp()
   WHERE x.tenant_id = o.tenant_id AND x.environment = p_env AND x.visit_id = o.visit_id AND x.organization_id <> p_org
     AND x.status IN ('queued','held','confirmed','outcome_unknown');
END
$$;--> statement-breakpoint

-- package_session_reversal_answers (from 0222_package_session_reversal.sql): the performer the record names now answers for the session.
CREATE OR REPLACE FUNCTION public.package_session_reversal_answers(p_tenant uuid, p_execution uuid, p_staff uuid, p_role text, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_role IN ('doctor','nurse','therapist','facility_head') AND EXISTS (
    SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.id = p_execution AND e.branch_id = p_branch
       AND (p_role = 'facility_head' OR public.treatment_performer_of(e.tenant_id, e.id) = p_staff OR p_role = 'doctor' AND e.supervisor_staff_id = p_staff))
$$;--> statement-breakpoint

-- package_session_reversal_get (from 0225_package_repairs.sql): as above.
CREATE OR REPLACE FUNCTION public.package_session_reversal_get(p_session uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
$$;--> statement-breakpoint

-- package_session_reversal_tell (from 0225_package_repairs.sql): as above.
CREATE OR REPLACE FUNCTION public.package_session_reversal_tell() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.treatment_executions;
  v_staff uuid;
BEGIN
  IF NEW.state = 'confirmed' THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
    VALUES (NEW.tenant_id, 'session_reversal_confirmed', 'owner', NEW.branch_id, 'package_session', NEW.session_id, NEW.answered_by);
    RETURN NULL;
  END IF;
  IF NEW.state IN ('denied','rejected','approved') THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
    VALUES (NEW.tenant_id, 'session_reversal_done', NEW.requested_by, NEW.branch_id, 'package_session', NEW.session_id, coalesce(NEW.decided_by, NEW.answered_by));
  END IF;
  IF NEW.state IN ('requested','approved') THEN
    SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.execution_id;
    SELECT p.id INTO v_staff FROM (VALUES (public.treatment_performer_of(e.tenant_id, e.id), 1), (e.supervisor_staff_id, 2)) p(id, n)
     WHERE p.id IS DISTINCT FROM NEW.requested_by
       AND EXISTS (SELECT 1 FROM public.staff_roles r JOIN public.staff_branches b ON b.tenant_id = r.tenant_id AND b.staff_role_id = r.id AND b.branch_id = NEW.branch_id
                    WHERE r.tenant_id = NEW.tenant_id AND r.staff_id = p.id AND (r.role = 'doctor' OR NEW.state = 'requested' AND p.n = 1 AND r.role IN ('nurse','therapist')))
     ORDER BY p.n LIMIT 1;
    INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
    VALUES (NEW.tenant_id, CASE WHEN NEW.state = 'requested' THEN 'session_reversal_asked' ELSE 'session_reversal_record' END,
            CASE WHEN v_staff IS NULL THEN 'facility_head' END, v_staff, NEW.branch_id, 'package_session', NEW.session_id, coalesce(NEW.decided_by, NEW.requested_by));
  END IF;
  RETURN NULL;
END
$$;
