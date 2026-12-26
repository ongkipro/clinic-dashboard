-- 0398_clinical_values_repairs_2: q-clinical
-- Repairs of 0344 after the outside review (REVIEW-q-clinical.md). Expand only: seven function bodies and one new internal function.
-- clinical_values_licensed: the doctor's own STR and SIP, both live, by the rule of credential_valid (0068). A nurse who heads the clinic with a valid nurse's
-- licence passed with a doctor's SIP alone, or with one whose replacement was revoked.
-- clinical_values_actor: a clinic that has left (exit) confirmed values; one that is being set up may, so clinical_values_adopt stores the kit and the start day itself.
-- clinical_values_token with the branch: kit, filler answer and start day changed in another tab refuse the confirmation too.
-- filler_rescue_put, stock_cosmetic_injected: "BPOM NA..." and "NA/..." are cosmetic numbers as well (same pattern as src/modules/inventory/cosmetic-number.ts).
-- safety_kit_state: the decision of today is also shown when the kit was never checked.
-- REVIEW_REQUIRED (R3, clinical and access).
CREATE OR REPLACE FUNCTION public.clinical_values_licensed(p_tenant uuid, p_staff uuid, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.credential_valid(p_staff, p_branch, clock_timestamp()) AND EXISTS (
    WITH live AS (
      SELECT c.kind, c.profession, c.branch_id FROM public.staff_credentials c
        JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = p_branch CROSS JOIN LATERAL (SELECT (clock_timestamp() AT TIME ZONE b.timezone)::date AS d) t
       WHERE c.tenant_id = p_tenant AND c.staff_id = p_staff AND c.profession IN ('dokter','dokter_gigi') AND c.state = 'verified' AND c.valid_from <= t.d AND (c.expires_on IS NULL OR c.expires_on >= t.d)
         AND NOT EXISTS (SELECT 1 FROM public.staff_credentials r WHERE r.tenant_id = c.tenant_id AND r.replaces = c.id AND (r.state IN ('suspended','revoked') OR r.state = 'verified' AND r.valid_from <= t.d)))
    SELECT 1 FROM live s JOIN live p ON p.profession = s.profession WHERE s.kind = 'str' AND p.kind = 'sip' AND p.branch_id = p_branch)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.clinical_values_actor(p_branch uuid, OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.tenant_actor_lock() x;
  IF role <> 'facility_head' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the responsible doctor confirms this' USING ERRCODE = '42501';
  END IF;
  -- before the clinic opens (configuration) and while it serves patients; a clinic that has left confirms nothing
  IF NOT (public.tenant_capability('existing_appointment') OR public.tenant_capability('configuration')) THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot serve visits now' USING ERRCODE = '42501';
  END IF;
  IF branch_id IS NULL OR p_branch IS DISTINCT FROM branch_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: not your active branch' USING ERRCODE = '42501';
  END IF;
  IF NOT public.clinical_values_licensed(tenant_id, staff_id, branch_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: doctor_licence' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('clinical_values:' || tenant_id::text, 0));
END
$$;--> statement-breakpoint
CREATE FUNCTION public.clinical_values_token(p_tenant uuid, p_branch uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT md5(public.clinical_values_token(p_tenant)
    || ':' || coalesce((SELECT l.id::text FROM public.emergency_kit_lists l WHERE l.tenant_id = p_tenant AND l.branch_id = p_branch ORDER BY l.set_at DESC, l.id DESC LIMIT 1), '')
    || ':' || coalesce((SELECT r.id::text FROM public.filler_rescue_answers r WHERE r.tenant_id = p_tenant AND r.branch_id = p_branch ORDER BY r.confirmed_at DESC, r.id DESC LIMIT 1), '')
    || ':' || coalesce(public.delegation_hold_from(p_tenant, p_branch)::text, ''))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinical_values_token(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.clinical_values() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_today date;
  v_pairs public.treatment_pair_rules;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role <> 'facility_head' OR a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the responsible doctor confirms this' USING ERRCODE = '42501';
  END IF;
  v_today := public.safety_today(a.tenant_id, a.branch_id);
  SELECT * INTO v_pairs FROM public.treatment_pair_rules r WHERE r.tenant_id = a.tenant_id ORDER BY r.confirmed_at DESC, r.id DESC LIMIT 1;
  RETURN jsonb_build_object('today', v_today, 'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id), 'seen', public.clinical_values_token(a.tenant_id, a.branch_id),
    'licensed', public.clinical_values_licensed(a.tenant_id, a.staff_id, a.branch_id),
    'adopted', (SELECT jsonb_build_object('at', x.confirmed_at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.confirmed_by))
       FROM public.clinical_values_adopted x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id ORDER BY x.confirmed_at DESC, x.id DESC LIMIT 1),
    'services', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', c.item_id, 'name', c.name, 'category', c.category, 'devices', c.devices, 'aftercare', c.aftercare, 'sort', r.sort,
          'rule', CASE WHEN r.id IS NOT NULL THEN public.interval_rule_json(r) || jsonb_build_object('here', r.everywhere OR public.clinical_value_here(a.tenant_id, a.branch_id, r.branch_id, r.confirmed_at)) END) ORDER BY c.category NULLS LAST, lower(c.name), c.item_id)
       FROM public.clinical_value_services(a.tenant_id) c
       LEFT JOIN LATERAL (SELECT x.* FROM public.service_interval_rules x WHERE x.tenant_id = a.tenant_id AND x.item_id = c.item_id ORDER BY x.confirmed_at DESC, x.id DESC LIMIT 1) r ON true), '[]'::jsonb),
    'pairs', CASE WHEN v_pairs.id IS NOT NULL THEN jsonb_build_object('pairs', v_pairs.pairs, 'at', v_pairs.confirmed_at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = v_pairs.confirmed_by),
       'here', public.clinical_value_here(a.tenant_id, a.branch_id, v_pairs.branch_id, v_pairs.confirmed_at)) END,
    'kit', (SELECT jsonb_build_object('place', l.place, 'contents', l.contents) FROM public.emergency_kit_lists l WHERE l.tenant_id = a.tenant_id AND l.branch_id = a.branch_id ORDER BY l.set_at DESC, l.id DESC LIMIT 1),
    'rescue', public.filler_rescue_json(a.tenant_id, a.branch_id), 'hold_from', public.delegation_hold_from(a.tenant_id, a.branch_id),
    -- who does a kind of treatment on a doctor's word without a valid paper today
    'papers', (SELECT jsonb_build_object('staff', count(DISTINCT x.staff_id), 'kinds', count(DISTINCT x.category)) FROM (
        SELECT s.id AS staff_id, c.category FROM public.clinical_value_services(a.tenant_id) c CROSS JOIN public.staff s
         WHERE s.tenant_id = a.tenant_id AND c.category IS NOT NULL AND public.consent_staff_role(a.tenant_id, s.id, a.branch_id, 'nurse')
           AND public.consent_mode(a.tenant_id, a.branch_id, s.id, c.version_id) = 'supervised' AND public.delegation_state(a.tenant_id, a.branch_id, s.id, c.category, v_today) <> 'valid') x));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.clinical_values_adopt(p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.clinical_values_actor(p_branch);
  s jsonb;
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
  v_hold date;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'seen' - 'services' - 'pairs' - 'pairs_source' - 'kit' - 'rescue' - 'hold_from' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'services') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'services') > 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: values' USING ERRCODE = '22023';
  END IF;
  IF p ->> 'seen' IS DISTINCT FROM public.clinical_values_token(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: interval_changed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'services') x WHERE jsonb_typeof(x) <> 'object' OR coalesce(x ->> 'item_id', '') !~ '^[0-9a-f-]{36}$' OR NOT x ? 'sort' OR x ->> 'sort' IS NULL)
     OR (SELECT count(*) <> count(DISTINCT x ->> 'item_id') FROM jsonb_array_elements(p -> 'services') x) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: values' USING ERRCODE = '22023';
  END IF;
  FOR s IN SELECT x FROM jsonb_array_elements(p -> 'services') x ORDER BY x ->> 'item_id' LOOP
    PERFORM public.interval_rule_put(a.tenant_id, a.branch_id, a.staff_id, a.role, (s ->> 'item_id')::uuid, s - 'item_id' || jsonb_build_object('effective_from', v_today));
  END LOOP;
  IF jsonb_typeof(p -> 'pairs') = 'object' THEN
    IF EXISTS (SELECT 1 FROM jsonb_each(p -> 'pairs') x WHERE x.key !~ '^(filler|toxin|threads|rf|hifu|light|heavy|booster|facial)>(filler|toxin|threads|rf|hifu|light|heavy|booster|facial)$'
                 OR jsonb_typeof(x.value) <> 'number' OR x.value::text !~ '^\d{1,3}$' OR x.value::text::integer NOT BETWEEN 1 AND 365) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: pairs' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.treatment_pair_rules (tenant_id, branch_id, pairs, source, effective_from, confirmed_by, confirmed_as)
    VALUES (a.tenant_id, a.branch_id, p -> 'pairs', public.safety_text(p, 'pairs_source', 3, 2000, true), v_today, a.staff_id, a.role);
  ELSIF p ? 'pairs' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: pairs' USING ERRCODE = '22023';
  END IF;
  -- as emergency_kit_list_set and delegation_hold_set (0227, 0231) store them; those two refuse a clinic that is still being set up
  IF p ? 'kit' THEN
    INSERT INTO public.emergency_kit_lists (tenant_id, branch_id, place, contents, set_by, set_as)
    VALUES (a.tenant_id, a.branch_id, public.safety_text(p -> 'kit', 'place', 2, 120, true), public.safety_text(p -> 'kit', 'contents', 3, 2000, true), a.staff_id, a.role) RETURNING id INTO v_id;
    PERFORM public.audit_append('settings_change', 'emergency_kit_list', v_id, 'success', 'emergency_kit_list_set');
  END IF;
  IF p ? 'rescue' THEN PERFORM public.filler_rescue_put(a.tenant_id, a.branch_id, a.staff_id, a.role, p -> 'rescue'); END IF;
  IF p ? 'hold_from' THEN
    v_hold := public.safety_date(p, 'hold_from');
    IF v_hold IS NULL OR v_hold < v_today THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: from' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.delegation_holds (tenant_id, branch_id, hold_from, reason, set_by) VALUES (a.tenant_id, a.branch_id, v_hold, 'Dikonfirmasi bersama Angka Awal Klinis.', a.staff_id) RETURNING id INTO v_id;
    PERFORM public.audit_append('settings_change', 'delegation_hold', v_id, 'success', 'delegation_hold_set');
  END IF;
  INSERT INTO public.clinical_values_adopted (tenant_id, branch_id, confirmed_by, confirmed_as) VALUES (a.tenant_id, a.branch_id, a.staff_id, a.role) RETURNING id INTO v_id;
  IF jsonb_array_length(p -> 'services') > 0 OR p ? 'pairs' THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
    SELECT a.tenant_id, 'clinical_values_changed', 'facility_head', b.id, 'clinical_values_adopted', v_id, a.staff_id FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id <> a.branch_id;
  END IF;
  PERFORM public.audit_append('settings_change', 'clinical_values_adopted', v_id, 'success', 'clinical_values_adopted');
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.filler_rescue_put(p_tenant uuid, p_branch uuid, p_staff uuid, p_role text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k text := p ->> 'kind';
  v_today date := public.safety_today(p_tenant, p_branch);
  v_asked date;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(k, '') NOT IN ('own','hospital','not_offered')
     OR p - (CASE k WHEN 'own' THEN ARRAY['kind','product','license_no'] WHEN 'hospital' THEN ARRAY['kind','hospital','phone','minutes','asked_on','contact'] ELSE ARRAY['kind'] END) <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: rescue' USING ERRCODE = '22023';
  END IF;
  IF k = 'own' AND coalesce(p ->> 'license_no', '') ~* '^\s*((B?POM|NO|NOMOR|NOTIFIKASI)[ .:/-]+(RI[ .:/-]+)?)*N[A-E][ .:/-]*\d' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: rescue_cosmetic' USING ERRCODE = '22023';
  END IF;
  IF k = 'hospital' THEN
    IF coalesce(p ->> 'minutes', '') !~ '^\d{1,3}$' OR (p ->> 'minutes')::integer NOT BETWEEN 1 AND 600 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: rescue_minutes' USING ERRCODE = '22023';
    END IF;
    v_asked := public.safety_date(p, 'asked_on');
    IF v_asked > v_today OR v_asked < v_today - 183 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: rescue_asked_on' USING ERRCODE = '22023';
    END IF;
  END IF;
  INSERT INTO public.filler_rescue_answers (tenant_id, branch_id, kind, product, license_no, hospital, phone, minutes, asked_on, contact, confirmed_by, confirmed_as)
  VALUES (p_tenant, p_branch, k, public.safety_text(p, 'product', 2, 120, k = 'own'), public.safety_text(p, 'license_no', 3, 60, k = 'own'), public.safety_text(p, 'hospital', 3, 120, k = 'hospital'),
          public.safety_text(p, 'phone', 5, 30, k = 'hospital'), (p ->> 'minutes')::smallint, v_asked, public.safety_text(p, 'contact', 2, 120, k = 'hospital'), p_staff, p_role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'filler_rescue_answer', v_id, 'success', 'filler_rescue_answered');
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_cosmetic_injected() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['pharmacist','purchasing','owner','admin_pusat','manager','facility_head','finance','auditor']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read this' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(s.id ORDER BY s.id) FROM public.stock_items s WHERE s.tenant_id = a.tenant_id AND s.registration_no ~* '^\s*((B?POM|NO|NOMOR|NOTIFIKASI)[ .:/-]+(RI[ .:/-]+)?)*N[A-E][ .:/-]*\d'
     AND (s.toxin OR s.vial_size IS NOT NULL OR EXISTS (SELECT 1 FROM public.pharmacy_recipe_items r JOIN public.catalog_versions v ON v.tenant_id = r.tenant_id AND v.id = r.catalog_version_id AND v.state = 'active'
          WHERE r.tenant_id = s.tenant_id AND r.stock_item_id = s.id AND v.category IN ('injection','filler','toxin','microneedling','infusion')))), '[]'::jsonb);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.safety_kit_state(p_tenant uuid, p_branch uuid, p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.logbook_entries;
  d public.logbook_entries;
  v text[] := '{}';
BEGIN
  SELECT * INTO d FROM public.logbook_entries e WHERE e.tenant_id = p_tenant AND e.branch_id = p_branch AND e.kind = 'emergency_kit' AND e.kit_event = 'decision' AND e.performed_on = p_today
     AND NOT EXISTS (SELECT 1 FROM public.logbook_entries n WHERE n.tenant_id = e.tenant_id AND n.corrects = e.id) ORDER BY public.logbook_first_at(e.tenant_id, e.id) DESC, e.id DESC LIMIT 1;
  SELECT * INTO c FROM public.logbook_entries e WHERE e.tenant_id = p_tenant AND e.branch_id = p_branch AND e.kind = 'emergency_kit' AND e.kit_event = 'check'
     AND NOT EXISTS (SELECT 1 FROM public.logbook_entries n WHERE n.tenant_id = e.tenant_id AND n.corrects = e.id) ORDER BY e.performed_on DESC, public.logbook_first_at(e.tenant_id, e.id) DESC, e.id DESC LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('checked', false, 'problems', CASE WHEN EXISTS (SELECT 1 FROM public.catalog_versions x WHERE x.tenant_id = p_tenant AND x.state = 'active'
      AND x.category IN ('filler','toxin','threads','injection','infusion','laser_ablative','laser_non_ablative')) THEN '["never"]'::jsonb ELSE '[]'::jsonb END)
      || CASE WHEN d.id IS NOT NULL THEN jsonb_build_object('decision', CASE WHEN d.id IS NOT NULL THEN jsonb_build_object('continue', d.kit_continue, 'note', d.note,
      'name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.recorded_by)) END) ELSE '{}'::jsonb END;
  END IF;
  IF (c.performed_on + interval '1 month')::date < p_today THEN v := v || 'late'::text; END IF;
  IF NOT c.kit_complete THEN v := v || 'incomplete'::text; END IF;
  IF NOT c.kit_sealed THEN v := v || 'seal_broken'::text; END IF;
  IF c.nearest_expiry < p_today THEN v := v || 'expired'::text; END IF;
  IF EXISTS (SELECT 1 FROM public.logbook_entries o WHERE o.tenant_id = p_tenant AND o.branch_id = p_branch AND o.kind = 'emergency_kit' AND o.kit_event = 'opened' AND o.performed_on >= c.performed_on
               AND NOT EXISTS (SELECT 1 FROM public.logbook_entries n WHERE n.tenant_id = o.tenant_id AND n.corrects = o.id)
               AND (o.performed_on, public.logbook_first_at(o.tenant_id, o.id)) > (c.performed_on, public.logbook_first_at(c.tenant_id, c.id))) THEN v := v || 'opened'::text; END IF;
  RETURN jsonb_strip_nulls(jsonb_build_object('checked', true, 'check_id', c.id, 'checked_on', c.performed_on, 'due_on', (c.performed_on + interval '1 month')::date, 'nearest_expiry', c.nearest_expiry,
    'problems', to_jsonb(v), 'decision', CASE WHEN d.id IS NOT NULL THEN jsonb_build_object('continue', d.kit_continue, 'note', d.note,
      'name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.recorded_by)) END));
END
$$;
