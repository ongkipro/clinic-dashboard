-- 0531_recipe_from_stock: wgoods (GW-5). Resep BHP chosen from stock. A row of a service's recipe may carry stock_item_id: the material is then the item's name and
-- the unit is the item's unit, checked when it is written. When the version becomes active (after the pharmacist's review, which stays) that row is connected
-- to the stock item by itself, so "Hubungkan ke Stok" is only for a row in own words. A row that did not change keeps the connection it had in the version before,
-- with the quantity in proportion; so a new version no longer asks the pharmacist to connect everything again.
-- Expand only: catalog_publish replaced from its newest body (0375), one trigger. Rollback: restore the body, drop the trigger; the extra key is not read by anybody.--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.catalog_publish(p_item uuid, p_kind text, p_code text, p_fields jsonb, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v_item uuid := p_item;
  v_kind text;
  cur public.catalog_versions;
  src public.catalog_versions;
  v_formula jsonb;
  v_category text;
  v_prep integer;
  v_treat integer;
  v_buffer integer;
  v_online boolean;
  v_aftercare text;
  v_before text;
  v_before_days integer;
  v_recall integer;
  v_resources jsonb;
  v_elig jsonb;
  v_cur_elig jsonb;
  v_kept uuid[];
  v_floor integer;
  e jsonb;
  v_next integer;
  v_clinical boolean;
  v_materials boolean;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
  v_mapproval uuid;
  v_state text;
  f jsonb := coalesce(p_fields, '{}'::jsonb);
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not publish catalog versions' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(f) <> 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: fields must be an object' USING ERRCODE = '22023';
  END IF;
  IF v_item IS NULL THEN
    IF p_kind IS NULL OR p_code IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: a new item needs a kind and a code' USING ERRCODE = '22023';
    END IF;
    BEGIN
      INSERT INTO public.catalog_items (tenant_id, kind, code, created_by) VALUES (a.tenant_id, p_kind, upper(btrim(p_code)), a.staff_id)
      RETURNING id, kind INTO v_item, v_kind;
    EXCEPTION
      WHEN unique_violation THEN RAISE EXCEPTION 'ERR_VERSION_CONFLICT: code already used' USING ERRCODE = '23505';
      WHEN check_violation THEN RAISE EXCEPTION 'ERR_INVALID_INPUT: kind or code not allowed' USING ERRCODE = '22023';
    END;
  ELSE
    SELECT kind INTO v_kind FROM public.catalog_items WHERE tenant_id = a.tenant_id AND id = v_item FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: catalog item not found' USING ERRCODE = 'P0002';
    END IF;
    IF EXISTS (SELECT 1 FROM public.catalog_versions WHERE tenant_id = a.tenant_id AND item_id = v_item AND state = 'pending_review') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: catalog_review_pending' USING ERRCODE = '55000';
    END IF;
  END IF;
  SELECT * INTO cur FROM public.catalog_versions WHERE tenant_id = a.tenant_id AND item_id = v_item AND state = 'active';
  -- The carry-forward source: the active version, else the latest (a first version rejected or
  -- withdrawn, corrected from the latest one). Never the gate baseline (that is cur only).
  SELECT * INTO src FROM public.catalog_versions WHERE tenant_id = a.tenant_id AND item_id = v_item
   ORDER BY (state = 'active') DESC, version DESC LIMIT 1;
  SELECT coalesce(max(version), 0) + 1 INTO v_next FROM public.catalog_versions WHERE tenant_id = a.tenant_id AND item_id = v_item;
  BEGIN
    -- An omitted recipe keeps the source's; an explicit [] clears it.
    v_formula := CASE WHEN f ? 'material_formula' THEN f -> 'material_formula' ELSE coalesce(src.material_formula, '[]'::jsonb) END;
    IF jsonb_typeof(v_formula) <> 'array' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: material formula must be a list' USING ERRCODE = '22023';
    END IF;
    IF jsonb_array_length(v_formula) > 50 OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(v_formula) x
          WHERE jsonb_typeof(x) <> 'object' OR jsonb_typeof(x -> 'material') IS DISTINCT FROM 'string'
             OR jsonb_typeof(x -> 'qty') IS DISTINCT FROM 'number' OR jsonb_typeof(x -> 'unit') IS DISTINCT FROM 'string') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: material formula rows need material, qty and unit' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_formula) x
                WHERE length(btrim(x ->> 'material')) NOT BETWEEN 1 AND 120 OR (x ->> 'qty')::numeric <= 0
                   OR (x ->> 'qty')::numeric > 100000 OR length(btrim(x ->> 'unit')) NOT BETWEEN 1 AND 16) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: material formula rows need material, qty > 0 and unit' USING ERRCODE = '22023';
    END IF;
    -- 0531: a row that names a stock item says what that item is called and counted in; a row taken over as it stands is not asked again
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_formula) x WHERE x ? 'stock_item_id' AND NOT coalesce(src.material_formula, '[]'::jsonb) @> jsonb_build_array(x)
                  AND NOT EXISTS (SELECT 1 FROM public.stock_items si CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
                                   WHERE si.tenant_id = a.tenant_id AND si.active AND si.id::text = x ->> 'stock_item_id' AND lb.name = x ->> 'material' AND si.unit = x ->> 'unit')) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: recipe_item' USING ERRCODE = '22023';
    END IF;
    IF v_kind <> 'service' THEN
      IF f ?| ARRAY['category','prep_min','treatment_min','buffer_min','online_bookable','aftercare_text','before_text','before_days','resources','eligibility','recall_after_days'] THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: service fields are for services only' USING ERRCODE = '22023';
      END IF;
      v_online := false;
      v_recall := NULL;
      v_resources := '[]'::jsonb;
      v_elig := '[]'::jsonb;
    ELSE
      v_category := CASE WHEN f ? 'category' THEN NULLIF(f ->> 'category', '') ELSE src.category END;
      IF v_category IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.delegation_floor d WHERE d.category = v_category) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: category not allowed' USING ERRCODE = '22023';
      END IF;
      v_prep := coalesce((f ->> 'prep_min')::integer, src.prep_min, 10);
      v_treat := coalesce((f ->> 'treatment_min')::integer, src.treatment_min, 30);
      v_buffer := coalesce((f ->> 'buffer_min')::integer, src.buffer_min, 10);
      v_online := coalesce((f ->> 'online_bookable')::boolean, src.online_bookable, false);
      v_aftercare := CASE WHEN f ? 'aftercare_text' THEN public.catalog_norm(f ->> 'aftercare_text') ELSE src.aftercare_text END;
      v_before := CASE WHEN f ? 'before_text' THEN public.catalog_norm(f ->> 'before_text') ELSE src.before_text END;
      v_before_days := CASE WHEN f ? 'before_days' THEN (f ->> 'before_days')::integer ELSE src.before_days END;
      -- GAP-10 (0178): an omitted recall carries forward; an explicit null turns it off (bounds: the column check).
      v_recall := CASE WHEN f ? 'recall_after_days' THEN (f ->> 'recall_after_days')::integer ELSE src.recall_after_days END;
      IF f ? 'resources' THEN
        IF jsonb_typeof(f -> 'resources') <> 'array' OR jsonb_array_length(f -> 'resources') > 20 THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: resources must be a list of at most 20' USING ERRCODE = '22023';
        END IF;
        v_resources := (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', x ->> 'kind', 'code', x ->> 'code',
                                                                    'required', coalesce((x ->> 'required')::boolean, true))
                                                  ORDER BY x ->> 'kind', x ->> 'code'), '[]'::jsonb)
                          FROM jsonb_array_elements(f -> 'resources') x);
      ELSE
        v_resources := coalesce((SELECT jsonb_agg(jsonb_build_object('kind', r.kind, 'code', r.code, 'required', r.required) ORDER BY r.kind, r.code)
                                   FROM public.service_resources r WHERE r.tenant_id = a.tenant_id AND r.version_id = src.id), '[]'::jsonb);
      END IF;
      IF f ? 'eligibility' THEN
        IF jsonb_typeof(f -> 'eligibility') <> 'array' OR jsonb_array_length(f -> 'eligibility') > 50 THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: eligibility must be a list of at most 50' USING ERRCODE = '22023';
        END IF;
        v_elig := (SELECT coalesce(jsonb_agg(jsonb_build_object('role', NULLIF(x ->> 'role', ''), 'staff_id', lower(NULLIF(x ->> 'staff_id', '')), 'mode', x ->> 'mode')
                                             ORDER BY NULLIF(x ->> 'role', ''), lower(NULLIF(x ->> 'staff_id', '')), x ->> 'mode'), '[]'::jsonb)
                     FROM jsonb_array_elements(f -> 'eligibility') x);
      ELSE
        v_elig := coalesce((SELECT jsonb_agg(jsonb_build_object('role', e.role, 'staff_id', e.staff_id::text, 'mode', e.mode)
                                   ORDER BY e.role, e.staff_id::text, e.mode)
                         FROM public.service_staff_eligibility e WHERE e.tenant_id = a.tenant_id AND e.version_id = src.id), '[]'::jsonb);
      END IF;
      -- W4 fix A (HYG-AUDIT-6 / 0151, REVIEW-W4-org H1 + R-M1; review W4-fixA L1): a manager reads only the staff of its own
      -- branches (staff_manager_visible), so its form neither shows nor posts a named row for anyone else. Those rows are never
      -- the manager's to set. A posted row for a staff member the manager cannot read is refused (other_branch_eligibility)
      -- unless it repeats a row of the carry-forward source exactly (a manager neither adds nor changes one); every such row of
      -- the source that catalog_eligibility_kept keeps (member active, floor of the source's category met) is carried unchanged
      -- (a manager never removes one). A row whose member left or lost the clinical role is dropped, as the form drops it for a
      -- member the manager can read (T-035 review Argon), so it never blocks the save; the drop is an eligibility change and
      -- goes to clinical review. A category change is the manager's own act: a kept row the new category's floor no longer
      -- allows is refused (other_branch_eligibility), never dropped.
      IF a.role = 'manager' THEN
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_elig) x
                    WHERE x ->> 'staff_id' IS NOT NULL AND NOT public.staff_manager_visible((x ->> 'staff_id')::uuid)
                      AND NOT EXISTS (SELECT 1 FROM public.service_staff_eligibility e
                                       WHERE e.tenant_id = a.tenant_id AND e.version_id = src.id
                                         AND e.staff_id = (x ->> 'staff_id')::uuid AND e.mode = x ->> 'mode')) THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: other_branch_eligibility' USING ERRCODE = '22023';
        END IF;
        v_kept := public.catalog_eligibility_kept_at(src.id, src.category);
        IF v_category IS NOT NULL AND v_category IS DISTINCT FROM src.category
           AND EXISTS (SELECT 1 FROM unnest(v_kept) k WHERE NOT k = ANY (public.catalog_eligibility_kept_at(src.id, v_category))) THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: other_branch_eligibility' USING ERRCODE = '22023';
        END IF;
        v_elig := (SELECT coalesce(jsonb_agg(t.x ORDER BY t.x ->> 'role', t.x ->> 'staff_id', t.x ->> 'mode'), '[]'::jsonb) FROM (
            SELECT x FROM jsonb_array_elements(v_elig) x
             WHERE x ->> 'staff_id' IS NULL OR public.staff_manager_visible((x ->> 'staff_id')::uuid)
            UNION ALL
            SELECT jsonb_build_object('role', e.role, 'staff_id', e.staff_id::text, 'mode', e.mode)
              FROM public.service_staff_eligibility e
             WHERE e.tenant_id = a.tenant_id AND e.version_id = src.id AND e.staff_id = ANY (v_kept)
          ) t(x));
      END IF;
    END IF;
    -- The legal floor (DEC-047 (3)): every row, carried or new, against the version's category.
    IF jsonb_array_length(v_elig) > 0 AND v_category IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: category_required' USING ERRCODE = '22023';
    END IF;
    FOR e IN SELECT x FROM jsonb_array_elements(v_elig) x LOOP
      IF (e ->> 'role' IS NULL) = (e ->> 'staff_id' IS NULL) OR e ->> 'role' NOT IN ('doctor','nurse','therapist')
         OR e ->> 'mode' IS DISTINCT FROM 'performs' AND e ->> 'mode' IS DISTINCT FROM 'supervised' AND e ->> 'mode' IS DISTINCT FROM 'assists' THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: eligibility rows name a doctor, nurse or therapist role or one staff member, and a mode' USING ERRCODE = '22023';
      END IF;
      IF e ->> 'role' IS NOT NULL THEN
        SELECT public.catalog_mode_rank(d.max_mode) INTO v_floor FROM public.delegation_floor d
         WHERE d.category = v_category AND d.profession = e ->> 'role';
      ELSE
        SELECT max(public.catalog_mode_rank(d.max_mode)) INTO v_floor
          FROM public.staff s
          JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
          JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id
          JOIN public.delegation_floor d ON d.category = v_category AND d.profession = r.role
         WHERE s.tenant_id = a.tenant_id AND s.id = (e ->> 'staff_id')::uuid
           AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp());
      END IF;
      IF coalesce(v_floor, 0) < public.catalog_mode_rank(e ->> 'mode') THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: delegation_floor' USING ERRCODE = '22023';
      END IF;
    END LOOP;
  EXCEPTION
    -- Bad casts only (my own ERR_ raises use 22023 and pass through untouched).
    WHEN invalid_text_representation OR numeric_value_out_of_range OR invalid_datetime_format THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: %', SQLERRM USING ERRCODE = '22023';
  END;
  v_cur_elig := coalesce((SELECT jsonb_agg(jsonb_build_object('role', e.role, 'staff_id', e.staff_id::text, 'mode', e.mode)
                                   ORDER BY e.role, e.staff_id::text, e.mode)
                         FROM public.service_staff_eligibility e WHERE e.tenant_id = a.tenant_id AND e.version_id = cur.id), '[]'::jsonb);
  v_clinical := (public.catalog_norm(f ->> 'indications'), public.catalog_norm(f ->> 'contraindications'),
                 public.catalog_norm(f ->> 'consent_template'), public.catalog_norm(f ->> 'delegation'), public.catalog_norm(v_aftercare), public.catalog_norm(v_before), v_before_days, v_elig)
                IS DISTINCT FROM
                (public.catalog_norm(cur.indications), public.catalog_norm(cur.contraindications),
                 public.catalog_norm(cur.consent_template), public.catalog_norm(cur.delegation), public.catalog_norm(cur.aftercare_text), public.catalog_norm(cur.before_text), cur.before_days, v_cur_elig);
  v_materials := v_formula IS DISTINCT FROM coalesce(cur.material_formula, '[]'::jsonb);
  -- The approvals name the version that will exist (same transaction); tenant-wide reviews.
  IF v_clinical THEN
    v_approval := public.approval_request('catalog_clinical_review', 'catalog_version', v_id, p_reason, NULL, NULL);
  END IF;
  IF v_materials THEN
    v_mapproval := public.approval_request('catalog_materials_review', 'catalog_version', v_id, p_reason, NULL, NULL);
  END IF;
  IF v_clinical OR v_materials THEN
    v_state := 'pending_review';
  ELSE
    v_state := 'active';
    IF cur.id IS NOT NULL THEN
      UPDATE public.catalog_versions SET state = 'superseded' WHERE tenant_id = a.tenant_id AND id = cur.id;
    END IF;
  END IF;
  BEGIN
    INSERT INTO public.catalog_versions (id, tenant_id, item_id, version, state, name, tax_category, tax_basis, normal_price, control_count,
        control_validity_days, booking_dp_enabled, booking_dp_amount, booking_dp_new_only, min_dp_pct, installments_allowed, validity_days, material_formula,
        commission_scope, indications, contraindications, consent_template, delegation, category, prep_min, treatment_min, buffer_min,
        online_bookable, aftercare_text, before_text, before_days, recall_after_days, reason, created_by, created_as, approval_id, materials_approval_id)
    VALUES (v_id, a.tenant_id, v_item, v_next, v_state, btrim(f ->> 'name'), f ->> 'tax_category', btrim(f ->> 'tax_basis'),
        (f ->> 'normal_price')::bigint, coalesce((f ->> 'control_count')::integer, 0), (f ->> 'control_validity_days')::integer,
        coalesce((f ->> 'booking_dp_enabled')::boolean, false), (f ->> 'booking_dp_amount')::bigint,
        coalesce((f ->> 'booking_dp_enabled')::boolean, false) AND coalesce((f ->> 'booking_dp_new_only')::boolean, src.booking_dp_new_only, false), (f ->> 'min_dp_pct')::integer,
        coalesce((f ->> 'installments_allowed')::boolean, false), (f ->> 'validity_days')::integer,
        v_formula,
        coalesce(ARRAY(SELECT jsonb_array_elements_text(f -> 'commission_scope')), '{}'::text[]),
        public.catalog_norm(f ->> 'indications'), public.catalog_norm(f ->> 'contraindications'),
        public.catalog_norm(f ->> 'consent_template'), public.catalog_norm(f ->> 'delegation'),
        v_category, v_prep, v_treat, v_buffer, v_online, v_aftercare, v_before, v_before_days, v_recall,
        btrim(coalesce(p_reason, '')), a.staff_id, a.role, v_approval, v_mapproval);
    INSERT INTO public.service_resources (tenant_id, version_id, kind, code, required)
    SELECT a.tenant_id, v_id, x ->> 'kind', x ->> 'code', (x ->> 'required')::boolean FROM jsonb_array_elements(v_resources) x;
    INSERT INTO public.service_staff_eligibility (tenant_id, version_id, role, staff_id, mode)
    SELECT a.tenant_id, v_id, x ->> 'role', (x ->> 'staff_id')::uuid, x ->> 'mode' FROM jsonb_array_elements(v_elig) x;
  EXCEPTION
    WHEN check_violation OR not_null_violation OR invalid_text_representation OR numeric_value_out_of_range
      OR unique_violation OR foreign_key_violation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: %', SQLERRM USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'catalog_version', v_id, 'success',
          CASE WHEN v_state = 'pending_review' THEN 'catalog_review_requested' ELSE 'catalog_version_published' END);
  IF v_state = 'active' THEN
    INSERT INTO public.domain_events (type, aggregate_kind, aggregate_id, payload)
    VALUES ('CatalogVersionPublished', 'catalog_version', v_id, jsonb_build_object('item_id', v_item));
  END IF;
  RETURN jsonb_build_object('item_id', v_item, 'version_id', v_id, 'version', v_next, 'state', v_state,
                            'approval_id', v_approval, 'materials_approval_id', v_mapproval);
END
$function$;--> statement-breakpoint
CREATE FUNCTION public.catalog_recipe_connect() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
DECLARE
  -- the version whose connections go on: the one that was active until now, else the latest before this one
  v_prev uuid := (SELECT v.id FROM public.catalog_versions v WHERE v.tenant_id = NEW.tenant_id AND v.item_id = NEW.item_id AND v.version < NEW.version AND v.state = 'superseded' ORDER BY v.version DESC LIMIT 1);
BEGIN
  INSERT INTO public.pharmacy_recipe_items (tenant_id, catalog_version_id, row_index, stock_item_id, quantity, set_by)
  SELECT NEW.tenant_id, NEW.id, (x.ord - 1)::integer, coalesce(own.id, kept.stock_item_id), coalesce(own.q, kept.q),
         coalesce((SELECT ap.decided_by FROM public.approvals ap WHERE ap.tenant_id = NEW.tenant_id AND ap.id = NEW.materials_approval_id), kept.set_by, NEW.created_by)
    FROM jsonb_array_elements(NEW.material_formula) WITH ORDINALITY x(e, ord)
    LEFT JOIN LATERAL (SELECT si.id, round((x.e ->> 'qty')::numeric, 4) AS q FROM public.stock_items si
                        WHERE si.tenant_id = NEW.tenant_id AND si.id::text = x.e ->> 'stock_item_id' AND si.active AND si.unit = x.e ->> 'unit') own ON true
    LEFT JOIN LATERAL (SELECT m.stock_item_id, m.set_by, round(m.quantity * (x.e ->> 'qty')::numeric / (o.e ->> 'qty')::numeric, 4) AS q
                         FROM public.catalog_versions p CROSS JOIN LATERAL jsonb_array_elements(p.material_formula) WITH ORDINALITY o(e, ord)
                         JOIN public.pharmacy_recipe_items m ON m.tenant_id = p.tenant_id AND m.catalog_version_id = p.id AND m.row_index = o.ord - 1
                         JOIN public.stock_items si ON si.tenant_id = m.tenant_id AND si.id = m.stock_item_id AND si.active
                        WHERE p.tenant_id = NEW.tenant_id AND p.id = v_prev AND NOT x.e ? 'stock_item_id' AND NOT o.e ? 'stock_item_id'
                          AND lower(btrim(o.e ->> 'material')) = lower(btrim(x.e ->> 'material')) AND lower(btrim(o.e ->> 'unit')) = lower(btrim(x.e ->> 'unit'))
                        ORDER BY (o.ord = x.ord) DESC, o.ord LIMIT 1) kept ON true
   WHERE coalesce(own.q, kept.q) BETWEEN 0.0001 AND 100000
  ON CONFLICT (tenant_id, catalog_version_id, row_index) DO NOTHING;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.catalog_recipe_connect() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER catalog_versions_recipe_new AFTER INSERT ON public.catalog_versions FOR EACH ROW WHEN (NEW.state = 'active' AND NEW.material_formula <> '[]'::jsonb) EXECUTE FUNCTION public.catalog_recipe_connect();--> statement-breakpoint
CREATE TRIGGER catalog_versions_recipe_active AFTER UPDATE OF state ON public.catalog_versions FOR EACH ROW WHEN (NEW.state = 'active' AND OLD.state <> 'active' AND NEW.material_formula <> '[]'::jsonb) EXECUTE FUNCTION public.catalog_recipe_connect();--> statement-breakpoint
ALTER TABLE public.catalog_versions ENABLE ALWAYS TRIGGER catalog_versions_recipe_new, ENABLE ALWAYS TRIGGER catalog_versions_recipe_active;
