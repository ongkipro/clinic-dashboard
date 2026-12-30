-- 0663_letter_after_visit: a doctor writes a letter after the day of the visit when that doctor examined the patient.
-- Newest bodies before this file: letter_create and letter_options in 0075_documents.sql. Expand-only; former app keeps reading 'branch_name', 'visits' and 'templates'.

-- Buat Surat: a draft from the active version of an active letter template for a visit at the active branch.
-- On the day of the visit (open, or closed today): the examining doctor, or any doctor of the branch when there is no
-- examination. After that day: only the examining doctor (a closed visit without an examination stays refused with visit_closed).
-- As before 0663, a visit that was never closed and has no examination stays open to any doctor of the branch, also on a later day.
-- Written on another day than the visit: names the visit's date even when the template omits {{kunjungan.tanggal}}.
CREATE OR REPLACE FUNCTION public.letter_create(p_visit uuid, p_template_version uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.letter_actor();
  v public.visits;
  b public.branches;
  e public.examinations;
  tv public.document_template_versions;
  t public.document_templates;
  v_today date;
  v_visit_day date;
  v_body text;
  v_id uuid;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO b FROM public.branches WHERE tenant_id = v.tenant_id AND id = v.branch_id;
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id;
  v_today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  IF v.closed_at IS NOT NULL AND (v.closed_at AT TIME ZONE b.timezone)::date < v_today AND e.id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO tv FROM public.document_template_versions x WHERE x.tenant_id = a.tenant_id AND x.id = p_template_version;
  SELECT * INTO t FROM public.document_templates x WHERE x.tenant_id = a.tenant_id AND x.id = tv.template_id;
  IF tv.id IS NULL OR tv.kind <> 'letter' OR tv.state <> 'active' OR t.state <> 'active' THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: template not found' USING ERRCODE = 'P0002';
  END IF;
  IF e.id IS NOT NULL AND e.author_id <> a.staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the examining doctor writes a letter for this visit' USING ERRCODE = '42501';
  END IF;
  v_visit_day := (v.checked_in_at AT TIME ZONE b.timezone)::date;
  v_body := public.template_fill(tv.body, public.letter_values(v.tenant_id, v.id, a.staff_id));
  IF v_visit_day <> v_today AND position('{{kunjungan.tanggal}}' in tv.body) = 0 THEN
    v_body := v_body || E'\n\nTanggal kunjungan: ' || to_char(v_visit_day, 'DD-MM-YYYY');
  END IF;
  INSERT INTO public.medical_letters (tenant_id, branch_id, visit_id, patient_id, examination_id, template_version_id, letter_type, body, author_id)
  VALUES (v.tenant_id, v.branch_id, v.id, public.patient_canonical(v.tenant_id, v.patient_id), e.id, tv.id, t.letter_type, v_body, a.staff_id)
  RETURNING id INTO v_id;
  -- Used once (plan r2): later letters match no row and leave the version untouched.
  UPDATE public.document_template_versions SET used_at = clock_timestamp() WHERE tenant_id = tv.tenant_id AND id = tv.id AND used_at IS NULL;
  PERFORM public.audit_append('sign', 'medical_letter', v_id, 'success', 'letter_created');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.letter_create(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.letter_create(uuid, uuid) TO clinic_app;--> statement-breakpoint

-- The Buat Surat form: today's visits at the active branch, earlier visits examined by this doctor (30 days, or the named one of any age), and the active letter templates.
CREATE OR REPLACE FUNCTION public.letter_options(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.letter_actor();
  b public.branches;
  today date;
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = a.branch_id;
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object('branch_name', b.name,
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object('visit_id', v.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'checked_in_at', v.checked_in_at,
               'examined_by_other', EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.author_id <> a.staff_id))
               ORDER BY v.checked_in_at, v.id)
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id AND (p_visit IS NULL OR v.id = p_visit)
         AND (v.closed_at IS NULL AND (v.checked_in_at AT TIME ZONE b.timezone)::date = today OR (v.closed_at AT TIME ZONE b.timezone)::date = today)), '[]'::jsonb),
    'earlier', coalesce((
      SELECT jsonb_agg(jsonb_build_object('visit_id', r.id, 'patient_name', r.full_name, 'patient_mrn', r.mrn, 'checked_in_at', r.checked_in_at)
               ORDER BY r.checked_in_at DESC, r.id DESC)
        FROM (
          SELECT v.id, pt.full_name, pt.mrn, v.checked_in_at
            FROM public.visits v
            JOIN public.examinations e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.author_id = a.staff_id
            JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
           WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id
             AND (v.closed_at IS NOT NULL AND (v.closed_at AT TIME ZONE b.timezone)::date < today
                  OR v.closed_at IS NULL AND (v.checked_in_at AT TIME ZONE b.timezone)::date < today)
             AND (p_visit IS NOT NULL AND v.id = p_visit
                  OR p_visit IS NULL AND v.checked_in_at >= clock_timestamp() - interval '30 days')
           ORDER BY v.checked_in_at DESC, v.id DESC
           LIMIT 200
        ) r), '[]'::jsonb),
    'templates', coalesce((
      SELECT jsonb_agg(jsonb_build_object('version_id', v.id, 'name', t.name, 'letter_type', t.letter_type) ORDER BY t.letter_type, t.name, t.id)
        FROM public.document_templates t
        JOIN public.document_template_versions v ON v.tenant_id = t.tenant_id AND v.template_id = t.id AND v.state = 'active'
       WHERE t.tenant_id = a.tenant_id AND t.kind = 'letter' AND t.state = 'active'), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.letter_options(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.letter_options(uuid) TO clinic_app;
