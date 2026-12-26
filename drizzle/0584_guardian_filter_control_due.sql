-- 0584_guardian_filter_control_due: r-book (AU-front-10, 19, 22). No right changes: the same roles read the same rows.

-- AU-front-22: Keluarga / Wali becomes the filter "Punya wali" of Daftar Pasien. With it a row says who the guardian is, and the text also finds the guardian's name.
ALTER TABLE public.patient_segments DROP CONSTRAINT patient_segments_filters_check;--> statement-breakpoint
ALTER TABLE public.patient_segments ADD CONSTRAINT patient_segments_filters_check CHECK (jsonb_typeof(filters) = 'object' and filters - 'branch_id' - 'last_visit' - 'visiting_now' - 'has_guardian' = '{}'::jsonb and filters <> '{}'::jsonb);--> statement-breakpoint

-- segment_save (on 0066)
CREATE OR REPLACE FUNCTION public.segment_save(p_name text, p_filters jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.segment_actor();
  f jsonb := p_filters;
  v_id uuid;
BEGIN
  IF length(btrim(coalesce(p_name, ''))) NOT BETWEEN 2 AND 60 OR jsonb_typeof(f) IS DISTINCT FROM 'object'
     OR f - 'branch_id' - 'last_visit' - 'visiting_now' - 'has_guardian' <> '{}'::jsonb OR f = '{}'::jsonb
     OR (f ? 'last_visit' AND coalesce(f ->> 'last_visit', '') NOT IN ('30d','90d','never'))
     OR (f ? 'visiting_now' AND jsonb_typeof(f -> 'visiting_now') <> 'boolean')
     OR (f ? 'has_guardian' AND jsonb_typeof(f -> 'has_guardian') <> 'boolean')
     OR (f ? 'branch_id' AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id::text = f ->> 'branch_id')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: segment' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.patient_segments (tenant_id, staff_id, name, filters) VALUES (a.tenant_id, a.staff_id, btrim(p_name), f)
  ON CONFLICT ON CONSTRAINT patient_segments_name_key DO UPDATE SET filters = EXCLUDED.filters, updated_at = clock_timestamp()
  RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'patient_segment', v_id, 'success', 'segment_saved');
  RETURN v_id;
END
$$;--> statement-breakpoint

-- patient_search (on 0574): the same roles, count and limits.
CREATE OR REPLACE FUNCTION public.patient_search(p_query text, p_filters jsonb, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_now timestamptz;
  q text := btrim(coalesce(p_query, ''));
  raw_digits text := regexp_replace(coalesce(p_query, ''), '[^0-9]', '', 'g');
  norm_digits text;
  v_mrn text := public.patient_mrn_typed(p_query);
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_branch uuid;
  v_last text;
  v_visiting boolean;
  v_guardian boolean;
  v_after_name text;
  v_rows jsonb;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','facility_head','records_officer','fo_cashier','central_cs','bc','doctor','nurse','therapist','pharmacist','finance']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not search patients' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(f) <> 'object' OR f - 'branch_id' - 'last_visit' - 'visiting_now' - 'has_guardian' <> '{}'::jsonb
     OR (f ? 'last_visit' AND coalesce(f ->> 'last_visit', '') NOT IN ('30d','90d','never'))
     OR (f ? 'visiting_now' AND jsonb_typeof(f -> 'visiting_now') <> 'boolean')
     OR (f ? 'has_guardian' AND jsonb_typeof(f -> 'has_guardian') <> 'boolean')
     OR (f ? 'branch_id' AND coalesce(f ->> 'branch_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
     OR length(q) > 80 OR (length(q) = 1) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: search' USING ERRCODE = '22023';
  END IF;
  v_branch := (f ->> 'branch_id')::uuid;
  v_last := f ->> 'last_visit';
  v_visiting := coalesce((f ->> 'visiting_now')::boolean, false);
  v_guardian := coalesce((f ->> 'has_guardian')::boolean, false);
  v_now := clock_timestamp();
  INSERT INTO public.patient_search_log (tenant_id, staff_id, role, branch_id, searched_at) VALUES (a.tenant_id, a.staff_id, a.role, a.branch_id, v_now);
  IF (SELECT count(*) FROM public.patient_search_log l WHERE l.tenant_id = a.tenant_id AND l.staff_id = a.staff_id AND l.searched_at > v_now - interval '1 hour') > 200
     AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.tenant_id = a.tenant_id AND n.type = 'patient_search_abuse' AND n.subject_kind = 'staff'
                       AND n.subject_id = a.staff_id AND n.created_at > v_now - interval '1 hour') THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, created_at)
    VALUES (a.tenant_id, 'patient_search_abuse', 'facility_head', a.branch_id, 'staff', a.staff_id, v_now);
  END IF;
  IF (SELECT count(*) FROM public.patient_search_log l WHERE l.tenant_id = a.tenant_id AND l.staff_id = a.staff_id AND l.searched_at > v_now - interval '1 minute') > 30 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_RATE_LIMITED');
  END IF;
  IF p_after IS NOT NULL THEN
    SELECT full_name INTO v_after_name FROM public.patients WHERE tenant_id = a.tenant_id AND id = p_after;
    IF v_after_name IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: after' USING ERRCODE = '22023';
    END IF;
  END IF;
  norm_digits := regexp_replace(raw_digits, '^0', '62');
  SELECT coalesce(jsonb_agg(r ORDER BY r ->> 'full_name', r ->> 'id'), '[]'::jsonb) INTO v_rows FROM (
    SELECT jsonb_build_object('id', p.id, 'mrn', p.mrn, 'full_name', p.full_name, 'birth_year', extract(year from p.birth_date)::int,
             'masked_phone', (SELECT left(c.value, 3) || repeat('•', greatest(length(c.value) - 7, 0)) || right(c.value, 4)
                                FROM public.contact_points c WHERE c.tenant_id = p.tenant_id AND c.patient_id = p.id AND c.kind = 'phone' AND c.is_primary),
             'registered_branch_id', p.registered_branch_id, 'registered_branch', rb.name,
             'open_visit_branch', (SELECT b.name FROM public.visits v JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
                                    WHERE v.tenant_id = p.tenant_id AND v.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND v.closed_at IS NULL AND public.patient_search_visit_visible(a.tenant_id, a.staff_id, a.role, v.branch_id)
                                    ORDER BY v.checked_in_at DESC, v.id DESC LIMIT 1),
             'last_visit_at', (SELECT max(v.checked_in_at) FROM public.visits v
                                WHERE v.tenant_id = p.tenant_id AND v.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND public.patient_search_visit_visible(a.tenant_id, a.staff_id, a.role, v.branch_id)))
             || CASE WHEN v_guardian THEN jsonb_build_object('guardian', (SELECT jsonb_build_object('name', g.guardian_name, 'relation', g.relation) FROM public.guardians g
                                WHERE g.tenant_id = p.tenant_id AND g.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) ORDER BY g.created_at DESC, g.id DESC LIMIT 1)) ELSE '{}'::jsonb END AS r
      FROM public.patients p
      JOIN public.branches rb ON rb.tenant_id = p.tenant_id AND rb.id = p.registered_branch_id
     WHERE p.tenant_id = a.tenant_id AND NOT public.patient_is_merged(p.tenant_id, p.id) -- T-042: survivors only, matched over the cluster
       AND (NOT v_guardian OR EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = p.tenant_id AND g.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id))))
       AND (q = '' OR v_guardian AND EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = p.tenant_id AND g.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id))
                                               AND g.guardian_name ILIKE '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%')
            OR p.full_name ILIKE '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
            OR EXISTS (SELECT 1 FROM public.patients m WHERE m.tenant_id = p.tenant_id AND m.id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND m.mrn IN (upper(q), v_mrn))
            OR length(raw_digits) >= 6 AND EXISTS (SELECT 1 FROM public.contact_points c WHERE c.tenant_id = p.tenant_id AND c.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND c.kind = 'phone'
                                                       AND (substr(c.value, 2) = norm_digits OR right(substr(c.value, 2), length(raw_digits)) = raw_digits)))
       AND (v_branch IS NULL OR p.registered_branch_id = v_branch)
       AND (NOT v_visiting OR EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = p.tenant_id AND v.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND v.closed_at IS NULL
                                        AND public.patient_search_visit_visible(a.tenant_id, a.staff_id, a.role, v.branch_id)))
       AND (v_last IS NULL
            OR v_last = 'never' AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = p.tenant_id AND v.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND public.patient_search_visit_visible(a.tenant_id, a.staff_id, a.role, v.branch_id))
            OR v_last IN ('30d','90d') AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = p.tenant_id AND v.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id))
                                                     AND public.patient_search_visit_visible(a.tenant_id, a.staff_id, a.role, v.branch_id)
                                                     AND v.checked_in_at >= v_now - CASE v_last WHEN '30d' THEN interval '30 days' ELSE interval '90 days' END))
       AND (p_after IS NULL OR (p.full_name, p.id) > (v_after_name, p_after))
     ORDER BY p.full_name, p.id LIMIT 51) s;
  RETURN jsonb_build_object('ok', true, 'rows', (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM (SELECT x FROM jsonb_array_elements(v_rows) x LIMIT 50) y),
                            'more', jsonb_array_length(v_rows) > 50);
END
$$;--> statement-breakpoint

-- AU-front-19: control_request_list (on 0280) also says which appointment next_on is, so the row can open it.
CREATE OR REPLACE FUNCTION public.control_request_list(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('fo_cashier','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read control visit requests' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  RETURN jsonb_build_object('today', public.safety_today(b.tenant_id, b.id), 'requests', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', c.id, 'patient_id', p.id, 'patient_name', p.full_name, 'patient_mrn', p.mrn, 'treatment', cv.name, 'treated_on', (e.finished_at AT TIME ZONE b.timezone)::date,
             'wanted_on', c.wanted_on, 'asked_by', s.display_name, 'again', c.again,
             'next_on', n.on_day, 'next_id', n.id) ORDER BY c.wanted_on, c.asked_at, c.id)
      FROM public.control_visit_requests c JOIN public.visits v ON v.tenant_id = c.tenant_id AND v.id = c.visit_id JOIN public.patients p ON p.tenant_id = v.tenant_id AND p.id = public.patient_canonical(v.tenant_id, v.patient_id)
      JOIN public.treatment_executions e ON e.tenant_id = c.tenant_id AND e.id = c.execution_id JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.asked_by
      LEFT JOIN LATERAL (SELECT ap.id, (ap.starts_at AT TIME ZONE b.timezone)::date AS on_day FROM public.appointments ap WHERE ap.tenant_id = c.tenant_id AND ap.branch_id = c.branch_id
                           AND ap.patient_id = ANY (public.patient_cluster(c.tenant_id, p.id)) AND ap.starts_at > clock_timestamp() AND public.appointment_live(ap) ORDER BY ap.starts_at, ap.id LIMIT 1) n ON true
     WHERE c.tenant_id = b.tenant_id AND c.branch_id = b.id AND c.closed_at IS NULL), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- AU-front-10: how many open requests want a day until a week from today, for the number in the menu. The readers of the list, the branch rule of the list, no lock.
CREATE FUNCTION public.control_requests_due(p_branch uuid) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('fo_cashier','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read control visit requests' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  RETURN (SELECT count(*)::int FROM public.control_visit_requests c
           WHERE c.tenant_id = b.tenant_id AND c.branch_id = b.id AND c.closed_at IS NULL AND c.wanted_on <= public.safety_today(b.tenant_id, b.id) + 7);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.control_requests_due(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.control_requests_due(uuid) TO clinic_app;
