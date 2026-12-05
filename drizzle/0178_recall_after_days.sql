-- Wave 20 lane w20-recall (GAP-10, GAP-11, HYG-AUDIT-65; R2). Latest bodies copied: catalog_publish 0154, followup_list 0113,
-- pharmacy_recall_trace 0087, followups_check 0113 (no later migration redefines them; 0113's Drizzle comment lines are not copied).
-- Grants survive CREATE OR REPLACE.
--
-- GAP-10: recall_after_days per service version (nullable = off; 1-730; no seeded values: the clinical lead fills them). An operational
-- field: active at once (no clinical review), audited by catalog_publish's settings_change row like every catalog edit. When a treatment
-- execution finishes 'completed' and the item's ACTIVE version at that moment has a value, a PR-30 follow-up (rule 'recall', source the
-- execution, BC queue, the guiding BC when known) is created due finished-day + N in the branch's timezone, once per execution (the
-- followups unique key). The recall runs in a savepoint: any failure leaves the finish committed and an ids-only
-- RecallFollowUpFailed event. The PR-94 patient WhatsApp is NOT queued here (review M1: a message dated up to 730 days ahead cannot
-- be withdrawn); it is a later SET-19 scenario sent on the due day (owner decision).
--
-- GAP-11: pharmacy_recall_trace also lists the patients who received the batch in a treatment room: consumption lines of the batch
-- ('consumed'), and issue lines of the batch not settled at batch level ('issued': the request not yet consumed; 'estimated': a bulk
-- line used as an estimate without a batch), each with what came back from the room ('returned').
-- Same reader, roles, branch check and clinical-read audit as 0087; no treatment name.

ALTER TABLE "catalog_versions" ADD COLUMN "recall_after_days" integer;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD CONSTRAINT "catalog_versions_recall_check" CHECK ("catalog_versions"."recall_after_days" is null or "catalog_versions"."recall_after_days" between 1 and 730);--> statement-breakpoint
ALTER TABLE "followups" DROP CONSTRAINT "followups_check";--> statement-breakpoint
ALTER TABLE "followups" ADD CONSTRAINT "followups_check" CHECK ("followups"."state" in ('open','done','dismissed')
      and ("followups"."rule_code", "followups"."source_kind", "followups"."role_queue") in (('control_due','consultation_control','bc'), ('package_stage','package','bc'), ('package_expiry','package','bc'), ('instalment_locked','instalment_row','cs'), ('receivable','receivable','cs'), ('plan_unselected','care_plan','bc'), ('no_show','appointment','cs'), ('dormant','patient','cs'), ('reschedule_request','appointment','cs'), ('survey_low','survey','cs'), ('recall','treatment_execution','bc'))
      and "followups"."step" ~ '^[a-z0-9_]{1,40}$' and "followups"."snooze_count" between 0 and 50 and "followups"."due_on" >= "followups"."original_due_on"
      and (("followups"."assignee_staff_id" is null) = ("followups"."assigned_at" is null))
      and (("followups"."state" = 'open') = ("followups"."closed_at" is null)) and (("followups"."state" = 'open') = ("followups"."outcome" is null))
      and (("followups"."closed_by" is null) = ("followups"."closed_as" is null))
      and ("followups"."outcome_note" is null or length(btrim("followups"."outcome_note")) between 3 and 500)
      and ("followups"."state" <> 'done' or "followups"."outcome" in ('dihubungi','jadwal_dibuat','sudah_bayar','tidak_tertarik','tidak_merespons','lainnya') and "followups"."closed_by" is not null
           and ("followups"."outcome" <> 'lainnya' or "followups"."outcome_note" is not null))
      and ("followups"."state" <> 'dismissed' or ("followups"."outcome" = 'diganti' and "followups"."closed_by" is null)
           or ("followups"."outcome" = 'dilewati' and "followups"."closed_by" is not null and "followups"."outcome_note" is not null)));--> statement-breakpoint

-- catalog_publish (0154 body) + recall_after_days: services only; omitted = carried from the source version; not a review field.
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
      IF f ?| ARRAY['category','prep_min','treatment_min','buffer_min','online_bookable','aftercare_text','resources','eligibility','recall_after_days'] THEN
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
                 public.catalog_norm(f ->> 'consent_template'), public.catalog_norm(f ->> 'delegation'), v_aftercare, v_elig)
                IS DISTINCT FROM
                (public.catalog_norm(cur.indications), public.catalog_norm(cur.contraindications),
                 public.catalog_norm(cur.consent_template), public.catalog_norm(cur.delegation), cur.aftercare_text, v_cur_elig);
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
        control_validity_days, booking_dp_enabled, booking_dp_amount, min_dp_pct, installments_allowed, validity_days, material_formula,
        commission_scope, indications, contraindications, consent_template, delegation, category, prep_min, treatment_min, buffer_min,
        online_bookable, aftercare_text, recall_after_days, reason, created_by, created_as, approval_id, materials_approval_id)
    VALUES (v_id, a.tenant_id, v_item, v_next, v_state, btrim(f ->> 'name'), f ->> 'tax_category', btrim(f ->> 'tax_basis'),
        (f ->> 'normal_price')::bigint, coalesce((f ->> 'control_count')::integer, 0), (f ->> 'control_validity_days')::integer,
        coalesce((f ->> 'booking_dp_enabled')::boolean, false), (f ->> 'booking_dp_amount')::bigint, (f ->> 'min_dp_pct')::integer,
        coalesce((f ->> 'installments_allowed')::boolean, false), (f ->> 'validity_days')::integer,
        v_formula,
        coalesce(ARRAY(SELECT jsonb_array_elements_text(f -> 'commission_scope')), '{}'::text[]),
        public.catalog_norm(f ->> 'indications'), public.catalog_norm(f ->> 'contraindications'),
        public.catalog_norm(f ->> 'consent_template'), public.catalog_norm(f ->> 'delegation'),
        v_category, v_prep, v_treat, v_buffer, v_online, v_aftercare, v_recall,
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
$function$
;--> statement-breakpoint

-- followup_list (0113 body) + 'recall' in the p_rule filter; otherwise identical.
CREATE OR REPLACE FUNCTION public.followup_list(p_filter text, p_scope text, p_rule text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_now timestamptz;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.tenant_actor_lock() x;
  IF a.role NOT IN ('owner','central_cs','manager','bc','finance','marketing','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read follow-ups' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_filter, 'open') NOT IN ('all','open','due_today','overdue','done','dismissed') OR coalesce(p_scope, 'all') NOT IN ('all','mine','unassigned')
     OR p_rule IS NOT NULL AND p_rule NOT IN ('control_due','package_stage','package_expiry','instalment_locked','receivable','plan_unselected','no_show','dormant','reschedule_request','survey_low','recall') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: filter' USING ERRCODE = '22023';
  END IF;
  v_now := clock_timestamp();
  RETURN jsonb_build_object('role', a.role, 'can_write', a.role IN ('central_cs','manager','bc'), 'now', v_now,
    'followups', coalesce((SELECT jsonb_agg(public.followup_json(f, a.role, public.followup_branch_today(f.tenant_id, f.branch_id, v_now)) ORDER BY f.due_on, f.id)
      FROM (SELECT * FROM public.followups f
             WHERE f.tenant_id = a.tenant_id AND public.followups_readable(f.tenant_id, f.branch_id, f.rule_code, f.role_queue, f.assignee_staff_id)
               AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)
               AND (p_rule IS NULL OR f.rule_code = p_rule)
               AND CASE coalesce(p_filter, 'open')
                     WHEN 'all' THEN true WHEN 'done' THEN f.state = 'done' WHEN 'dismissed' THEN f.state = 'dismissed'
                     WHEN 'open' THEN f.state = 'open'
                     WHEN 'due_today' THEN f.state = 'open' AND f.due_on = public.followup_branch_today(f.tenant_id, f.branch_id, v_now)
                     ELSE f.state = 'open' AND f.due_on < public.followup_branch_today(f.tenant_id, f.branch_id, v_now) END
               AND CASE coalesce(p_scope, 'all') WHEN 'mine' THEN f.assignee_staff_id = a.staff_id WHEN 'unassigned' THEN f.assignee_staff_id IS NULL ELSE true END
             ORDER BY f.due_on, f.id LIMIT 200) f), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- The recall follow-up (GAP-10). SECURITY INVOKER like 0108's no-show trigger: treatment_executions change only inside the 0081 definers,
-- so it runs with the definer's rights. Fires once per execution (finished is final, 0081 guard; followup_create's unique key makes a
-- replay a no-op). A CRM side effect never blocks or mislabels the clinical finish: the whole recall runs in its own savepoint
-- (BEGIN … EXCEPTION WHEN OTHERS); a failure rolls back only the recall and leaves an ids-only RecallFollowUpFailed outbox event
-- (execution, plan item, SQLSTATE) so a lost recall is visible. No patient message here: the PR-94 reminder is a later step.
CREATE FUNCTION public.treatment_executions_followup_recall() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_days integer;
  v_plan uuid;
  v_patient uuid;
  v_now timestamptz := clock_timestamp();
  v_state text;
BEGIN
  IF OLD.state IS DISTINCT FROM 'finished' AND NEW.state = 'finished' AND NEW.outcome = 'completed' THEN
    BEGIN
      SELECT av.recall_after_days, pi.plan_id INTO v_days, v_plan
        FROM public.plan_items pi
        JOIN public.catalog_versions pv ON pv.tenant_id = pi.tenant_id AND pv.id = pi.catalog_version_id
        JOIN public.catalog_versions av ON av.tenant_id = pv.tenant_id AND av.item_id = pv.item_id AND av.state = 'active'
       WHERE pi.tenant_id = NEW.tenant_id AND pi.id = NEW.plan_item_id;
      IF v_days IS NOT NULL THEN
        v_patient := public.patient_canonical(NEW.tenant_id, (SELECT v.patient_id FROM public.visits v WHERE v.tenant_id = NEW.tenant_id AND v.id = NEW.visit_id));
        PERFORM public.followup_create(NEW.tenant_id, NEW.branch_id, v_patient, 'recall', 'treatment_execution', NEW.id, 'recall', 'bc',
                                       public.followup_guiding_bc(NEW.tenant_id, v_patient, NULL, v_plan, NEW.branch_id, v_now),
                                       public.followup_branch_today(NEW.tenant_id, NEW.branch_id, NEW.finished_at) + v_days, v_now);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
      BEGIN
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, occurred_at, payload)
        VALUES (NEW.tenant_id, NEW.branch_id, 'RecallFollowUpFailed', 'treatment_execution', NEW.id, v_now,
                jsonb_build_object('execution_id', NEW.id, 'plan_item_id', NEW.plan_item_id, 'error', 'sqlstate_' || lower(v_state)));
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'recall follow-up failed for execution % (sqlstate %), and its failure event too', NEW.id, v_state;
      END;
    END;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_executions_followup_recall() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER treatment_executions_30_recall AFTER UPDATE OF state ON public.treatment_executions FOR EACH ROW
  EXECUTE FUNCTION public.treatment_executions_followup_recall();--> statement-breakpoint
ALTER TABLE public.treatment_executions ENABLE ALWAYS TRIGGER treatment_executions_30_recall;--> statement-breakpoint

-- Recall trace (0087 body) + 'room': the patients who received the batch in a treatment room (GAP-11).
CREATE OR REPLACE FUNCTION public.pharmacy_recall_trace(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist','facility_head','manager']);
  b public.stock_batches;
BEGIN
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch;
  IF NOT FOUND OR b.branch_id <> a.branch_id OR NOT public.app_branch_allowed(b.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'stock_batch', b.id, 'success', 'recall_traced');
  RETURN jsonb_build_object('batch_id', b.id, 'batch_no', b.batch_no, 'expiry', b.expiry, 'state', b.state, 'item', public.pharmacy_item_name(b.tenant_id, b.item_id),
    'dispensed', coalesce((SELECT jsonb_agg(jsonb_build_object('dispensing_id', d.id, 'patient', public.pharmacy_dispensing_patient(d),
                                   'quantity', l.quantity, 'handed_at', d.handed_at) ORDER BY d.handed_at DESC, d.id)
                             FROM public.dispensing_lines l JOIN public.dispensings d ON d.tenant_id = l.tenant_id AND d.id = l.dispensing_id AND d.state = 'handed'
                            WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id), '[]'::jsonb),
    'room', coalesce((SELECT jsonb_agg(jsonb_build_object('request_id', x.request_id, 'patient', public.pharmacy_patient_json(b.tenant_id, x.visit_id),
                                 'quantity', x.quantity, 'returned', x.returned, 'at', x.at, 'basis', x.basis) ORDER BY x.at DESC, x.request_id)
                        FROM (SELECT r.id AS request_id, r.visit_id, sum(l.quantity) AS quantity, 0::numeric AS returned, c.consumed_at AS at, 'consumed' AS basis
                                FROM public.material_consumption_lines l
                                JOIN public.material_consumptions c ON c.tenant_id = l.tenant_id AND c.id = l.consumption_id
                                JOIN public.material_requests r ON r.tenant_id = l.tenant_id AND r.id = l.request_id
                               WHERE l.tenant_id = b.tenant_id AND l.branch_id = b.branch_id AND l.batch_id = b.id AND l.quantity > 0
                               GROUP BY r.id, r.visit_id, c.consumed_at
                              UNION ALL
                              -- issued from this batch with no batch-level use recorded: 'estimated' = a bulk line consumed as an
                              -- estimate (no batch), 'issued' = not yet consumed; returned = what came back from the room (any decision)
                              SELECT r.id, r.visit_id, sum(il.quantity), sum(il.returned), i.issued_at,
                                     CASE WHEN bool_or(il.estimated) THEN 'estimated' ELSE 'issued' END
                                FROM (SELECT il.*,
                                             EXISTS (SELECT 1 FROM public.material_consumption_lines l
                                                      WHERE l.tenant_id = il.tenant_id AND l.request_line_id = il.request_line_id AND l.estimated) AS estimated,
                                             coalesce((SELECT sum(rl.quantity) FROM public.material_return_lines rl
                                                        WHERE rl.tenant_id = il.tenant_id AND rl.request_line_id = il.request_line_id AND rl.batch_id = il.batch_id), 0) AS returned
                                        FROM public.material_issue_lines il
                                       WHERE il.tenant_id = b.tenant_id AND il.branch_id = b.branch_id AND il.batch_id = b.id) il
                                JOIN public.material_issues i ON i.tenant_id = il.tenant_id AND i.id = il.issue_id
                                JOIN public.material_requests r ON r.tenant_id = il.tenant_id AND r.id = il.request_id AND r.state <> 'cancelled'
                               WHERE NOT EXISTS (SELECT 1 FROM public.material_consumption_lines l
                                                  WHERE l.tenant_id = il.tenant_id AND l.request_line_id = il.request_line_id AND l.batch_id = b.id AND l.quantity > 0)
                                 AND (il.estimated OR NOT EXISTS (SELECT 1 FROM public.material_consumptions c WHERE c.tenant_id = il.tenant_id AND c.request_id = il.request_id))
                               GROUP BY r.id, r.visit_id, i.issued_at) x), '[]'::jsonb),
    'holds', coalesce((SELECT jsonb_agg(jsonb_build_object('from', h.from_state, 'to', h.to_state, 'reason', h.reason, 'at', h.at) ORDER BY h.at, h.id)
                         FROM public.stock_batch_holds h WHERE h.tenant_id = b.tenant_id AND h.batch_id = b.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
