-- 0375_before_treatment: x-b-clinical
-- Petunjuk sebelum tindakan. Two optional clinical fields of a service version, reviewed with the aftercare text: what the patient avoids before the
-- treatment and from how many days before. New readers: before_care (front desk and room, the text now in force; no patient in it), catalog_review_before
-- (the same two fields for the reviewer). Replaced from its last body: catalog_publish (0337). Expand only; no row is changed.
ALTER TABLE "catalog_versions" ADD COLUMN "before_text" text;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "before_days" integer;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD CONSTRAINT "catalog_versions_before_check" CHECK (("catalog_versions"."before_text" is null or length("catalog_versions"."before_text") <= 2000 and "catalog_versions"."category" is not null)
      and ("catalog_versions"."before_days" is null or "catalog_versions"."before_days" between 1 and 90 and "catalog_versions"."before_text" is not null));--> statement-breakpoint

-- The text in force now of the service of this version (a booking may name an older version). Nothing about a patient.
CREATE FUNCTION public.before_care(p_version uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('name', n.name, 'text', btrim(n.before_text), 'days', n.before_days, 'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = n.tenant_id))
    FROM public.catalog_versions v JOIN public.catalog_versions n ON n.tenant_id = v.tenant_id AND n.item_id = v.item_id AND n.state = 'active'
   WHERE v.tenant_id = public.app_tenant_id() AND v.id = p_version AND nullif(btrim(n.before_text), '') IS NOT NULL
     AND public.app_staff_id() IS NOT NULL AND public.app_role_in(ARRAY['owner','admin_pusat','manager','facility_head','fo_cashier','central_cs','bc','doctor','nurse','therapist'])
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.before_care(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.before_care(uuid) TO clinic_app;--> statement-breakpoint

-- Beside catalog_review_target (0055), with its rule for a clinical review.
CREATE FUNCTION public.catalog_review_before(p_approval uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('text', v.before_text, 'days', v.before_days, 'active_text', a.before_text, 'active_days', a.before_days)
    FROM public.approvals ap JOIN public.catalog_versions v ON v.tenant_id = ap.tenant_id AND v.approval_id = ap.id
    LEFT JOIN public.catalog_versions a ON a.tenant_id = v.tenant_id AND a.item_id = v.item_id AND a.state = 'active'
   WHERE ap.tenant_id = public.app_tenant_id() AND ap.id = p_approval AND ap.type = 'catalog_clinical_review' AND public.app_staff_id() IS NOT NULL
     AND public.app_role_in(ARRAY['owner','admin_pusat','manager','facility_head'])
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.catalog_review_before(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.catalog_review_before(uuid) TO clinic_app;--> statement-breakpoint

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
$function$;
