-- An item the doctor holds back for a contraindication (Tahan, PR-11) is not sold: treatment_start_check never lets it start, yet it could still be chosen and
-- paid for. The plan says so to whoever offers it and the choice refuses it, as for a refused item (0248). Aman Dilakukan ends it.
CREATE FUNCTION public.contraindication_held(p_tenant uuid, p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- The last review counts: an item of an earlier visit may be judged again in a later examination.
  SELECT coalesce((SELECT r.decision = 'blocked' FROM public.contraindication_reviews r WHERE r.tenant_id = p_tenant AND r.plan_item_id = p_item ORDER BY r.reviewed_at DESC, r.id DESC LIMIT 1), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contraindication_held(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- From 0248. New: held, the fact only and never the reason (the Beauty Consultant and the cashier read this projection).
CREATE OR REPLACE FUNCTION public.exam_plans_json(p_tenant uuid, p_patient uuid, p_branch uuid, p_full boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'state', c.state, 'created_at', c.created_at)
           || CASE WHEN p_full THEN jsonb_build_object('condition', c.condition, 'created_exam_id', c.created_exam_id) ELSE '{}'::jsonb END
           || jsonb_build_object('items', coalesce((
                SELECT jsonb_agg(x.j ORDER BY x.stage, x.created_at, x.id) FROM (
                  SELECT t.stage, t.created_at, t.id, jsonb_build_object('id', t.id, 'stage', t.stage, 'item_id', it.id, 'version_id', cv.id,
                           'name', cv.name, 'kind', it.kind, 'qty', t.qty, 'unit_price', pr.price, 'line_total', t.qty * pr.price)
                         || CASE WHEN p_full THEN jsonb_strip_nulls(jsonb_build_object('dose_micro', t.dose_micro, 'dose_unit', t.dose_unit, 'note', t.note, 'examination_id', t.examination_id)) ELSE '{}'::jsonb END
                         || CASE WHEN public.consent_refused(t.tenant_id, t.plan_id, t.id) THEN '{"refused": true}'::jsonb ELSE '{}'::jsonb END
                         || CASE WHEN public.contraindication_held(t.tenant_id, t.id) THEN '{"held": true}'::jsonb ELSE '{}'::jsonb END AS j
                    FROM public.plan_items t
                    JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                    JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
                    CROSS JOIN LATERAL (SELECT public.catalog_branch_price(it.id, p_branch) AS price) pr
                   WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL) x), '[]'::jsonb))
           ORDER BY c.created_at, c.id), '[]'::jsonb)
    FROM public.care_plans c
   WHERE c.tenant_id = p_tenant AND c.state = 'active'
     AND c.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
$$;--> statement-breakpoint
-- From 0248. New: item_held.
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
    IF v_pi.id IS NOT NULL AND public.consent_refused(v_pi.tenant_id, v_pi.plan_id, v_pi.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_refused' USING ERRCODE = '55000';
    END IF;
    IF v_pi.id IS NOT NULL AND public.contraindication_held(v_pi.tenant_id, v_pi.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_held' USING ERRCODE = '55000';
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
$$;
