-- HYG-AUDIT-22 (button sweep P1, lane clinical; REVIEW-S5-clinical F1, F2, F4). Three functions, each from its latest
-- (and only) definition, with the same SECURITY DEFINER, search_path, volatility and grants:
--   * selection_confirm (0082): the doctor path is bound in the database, not only on the sheet. A doctor confirms only as
--     the examining doctor (ERR_FORBIDDEN), only after signing (ERR_VERSION_CONFLICT not signed), and only on a visit
--     without an intake (ERR_VERSION_CONFLICT a BC accompanies this visit). BC and FO are unchanged.
--   * intake_open (0069): locks the visit row before it looks for or writes the intake, so it serialises with
--     selection_confirm (which locks the same row): a BC opening the intake and a doctor confirming cannot both pass.
--   * record_correction_sync (0071): a late record correction is approved or rejected only by a person who can read the
--     record where they act (record_get's rules: exam_readable, the record's branch active, clinical_read available).

CREATE OR REPLACE FUNCTION public.selection_confirm(p_key text, p_visit uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
  FOR v_e IN SELECT x FROM jsonb_array_elements(p -> 'items') x LOOP
    IF jsonb_typeof(v_e) IS DISTINCT FROM 'object' OR v_e - 'plan_item_id' - 'catalog_version_id' - 'quantity' <> '{}'::jsonb
       OR (v_e ? 'plan_item_id') = (v_e ? 'catalog_version_id') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: an item names a plan item or a product version' USING ERRCODE = '22023';
    END IF;
    v_pi := NULL;
    BEGIN
      IF v_e ? 'plan_item_id' THEN
        SELECT * INTO v_pi FROM public.plan_items x WHERE x.tenant_id = v.tenant_id AND x.id = (v_e ->> 'plan_item_id')::uuid;
        v_ver := v_pi.catalog_version_id;
        v_qty := coalesce((v_e ->> 'quantity')::numeric, v_pi.qty);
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
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.selection_confirm(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.selection_confirm(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.intake_open(p_visit uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x record := public.intake_actor_visit(p_visit);
  a record := x.a;
  v public.visits := x.v;
  i public.intakes;
BEGIN
  -- HYG-AUDIT-22: the visit row first (the lock selection_confirm holds), then the intake: a doctor's confirmation of a
  -- visit without a BC and this open serialise, and each sees the other's committed row.
  SELECT * INTO v FROM public.visits w WHERE w.tenant_id = a.tenant_id AND w.id = v.id FOR UPDATE;
  SELECT * INTO i FROM public.intakes WHERE tenant_id = a.tenant_id AND visit_id = v.id;
  IF FOUND THEN
    RETURN i.id;
  END IF;
  INSERT INTO public.intakes (tenant_id, branch_id, visit_id, patient_id, author_id, author_role)
  VALUES (a.tenant_id, v.branch_id, v.id, public.patient_canonical(a.tenant_id, v.patient_id), a.staff_id, 'bc')
  RETURNING * INTO i;
  IF v.intake = 'not_started' THEN
    UPDATE public.visits SET intake = 'in_progress' WHERE tenant_id = v.tenant_id AND id = v.id;
  END IF;
  PERFORM public.audit_append('settings_change', 'intake', i.id, 'success', 'intake_opened');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (i.branch_id, 'IntakeOpened', 'intake', i.id, jsonb_build_object('intake_id', i.id, 'visit_id', i.visit_id, 'branch_id', i.branch_id));
  RETURN i.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_open(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.intake_open(uuid) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.record_correction_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.record_corrections;
  e public.examinations;
  v public.record_versions;
  v_state text := NEW.state;
BEGIN
  IF NEW.type <> 'record_late_correction' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO c FROM public.record_corrections WHERE tenant_id = NEW.tenant_id AND approval_id = NEW.id AND state = 'pending' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  -- HYG-AUDIT-22: never decided blind. A person who approves or rejects must be able to read the record where they act,
  -- under the same rules as record_get: a clinical reader of the record's branch, acting at that branch, with clinical reads
  -- available. The requester's cancellation and a decision without a person (no staff bound) are unchanged.
  IF NEW.state IN ('approved','rejected') AND public.app_staff_id() IS NOT NULL AND NOT (
       public.exam_readable(c.tenant_id, c.branch_id)
       AND NULLIF(current_setting('app.active_branch_id', true), '')::uuid IS NOT DISTINCT FROM c.branch_id
       AND public.tenant_capability('clinical_read')) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the approver cannot read the record here' USING ERRCODE = '42501';
  END IF;
  IF NEW.state = 'approved' THEN
    SELECT * INTO e FROM public.examinations WHERE tenant_id = c.tenant_id AND id = c.examination_id FOR UPDATE;
    v := public.record_write_version(e, c.delta, c.reason, c.requested_by, c.requested_as, NEW.id);
  ELSIF NEW.state NOT IN ('rejected','cancelled') THEN
    RETURN NULL;
  END IF;
  UPDATE public.record_corrections SET state = v_state, decided_at = clock_timestamp(), version_id = CASE WHEN v_state = 'approved' THEN v.id END
   WHERE tenant_id = c.tenant_id AND id = c.id;
  IF public.app_staff_id() IS NOT NULL THEN
    PERFORM public.audit_append('sign', 'examination', c.examination_id, 'success',
            CASE v_state WHEN 'approved' THEN 'record_corrected' WHEN 'rejected' THEN 'record_correction_rejected' ELSE 'record_correction_cancelled' END);
  END IF;
  IF v_state = 'approved' THEN
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (c.tenant_id, c.branch_id, 'RecordCorrected', 'examination', c.examination_id,
            jsonb_build_object('examination_id', c.examination_id, 'version_id', v.id, 'approval_id', NEW.id, 'change', 'approved'));
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_correction_sync() FROM PUBLIC;--> statement-breakpoint
