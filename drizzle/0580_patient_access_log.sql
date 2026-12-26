-- patient_access_log (r-patient): AU-people-settings-11, AU-clinical-10. Riwayat Akses on the profile of a patient, and Surat of a chosen period.
-- Reads only, expand-only: two new functions and one index. Nothing is replaced, no row is written.
-- Rollback: the older image does not call them.

-- The openings of one patient lie in the log under the visit, the examination, the prescription and so on. This finds them by the thing that was opened.
CREATE INDEX audit_events_object_reads_idx ON public.audit_events USING btree (tenant_id, object_id, at) WHERE outcome = 'success' AND action IN ('clinical_read','media_view','media_download','export');--> statement-breakpoint

-- Who opened the clinical data of this patient, one row per day, person, role and branch, newest day first: from when to when, which kinds of data, and whether the patient
-- was at that branch on that day. The owner reads every branch, the facility head the branches the log shows that person (policy audit_events_read). Twenty days with
-- openings at a time; `p_before` is the oldest day already shown. Never what was read; complaints, incidents and requests are only "lain", because not every reader may know of them.
CREATE FUNCTION public.patient_access_log(p_patient uuid, p_before date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_people uuid[];
  v_tz text;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','facility_head') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner and the facility head see who opened a record' USING ERRCODE = '42501';
  END IF;
  SELECT b.timezone INTO v_tz FROM public.patients p JOIN public.branches b ON b.tenant_id = p.tenant_id AND b.id = p.registered_branch_id WHERE p.tenant_id = a.tenant_id AND p.id = p_patient;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_people := public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient));
  RETURN (
    WITH things AS MATERIALIZED (
      SELECT x AS id FROM unnest(v_people) x
      UNION SELECT q.id FROM public.visits q WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people)
      UNION SELECT q.id FROM public.examinations q WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people)
      UNION SELECT q.id FROM public.prescriptions q WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people)
      UNION SELECT q.id FROM public.dispensings q WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people)
      UNION SELECT q.id FROM public.clinical_media q WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people)
      UNION SELECT q.id FROM public.result_pictures q WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people)
      UNION SELECT q.id FROM public.intakes q WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people)
      UNION SELECT q.id FROM public.care_plans q WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people)
      UNION SELECT q.id FROM public.procedure_consents q WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people)
      UNION SELECT q.id FROM public.medical_letters q WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people)
      UNION SELECT q.id FROM public.clinical_requests q WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people)
      UNION SELECT q.id FROM public.complaint_tasks q WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people)
      UNION SELECT q.id FROM public.clinical_incidents q WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people)
      UNION SELECT q.id FROM public.online_checks q WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people)
      UNION SELECT f.id FROM public.online_check_photos f JOIN public.online_checks q ON q.tenant_id = f.tenant_id AND q.id = f.check_id WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people)
      UNION SELECT t.id FROM public.treatment_executions t JOIN public.visits q ON q.tenant_id = t.tenant_id AND q.id = t.visit_id WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people)
      UNION SELECT q.id FROM public.record_copy_requests q WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people)
      UNION SELECT q.id FROM public.record_copy_tasks q WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (v_people)),
    opened AS (
      SELECT e.at, coalesce(b.timezone, v_tz) AS tz, e.staff_id, e.acting_role, e.branch_id,
             CASE WHEN e.action = 'export' OR e.object_kind LIKE 'record\_copy\_%' THEN 'salinan'
                  WHEN e.object_kind IN ('clinical_media') OR e.reason_code = 'media_listed' THEN 'foto'
                  WHEN e.object_kind = 'result_picture' OR e.reason_code = 'result_pictures_viewed' THEN 'gambar_hasil'
                  WHEN e.object_kind = 'examination' OR e.reason_code IN ('doctor_brief_viewed','previsit_answers_viewed') THEN 'rekam_medis'
                  WHEN e.object_kind = 'intake' THEN 'pendampingan'
                  WHEN e.object_kind IN ('prescription','dispensing') THEN 'resep'
                  WHEN e.reason_code IN ('consent_text_viewed','consent_viewed','consent_document_viewed','consent_signature_viewed') THEN 'persetujuan'
                  WHEN e.object_kind = 'medical_letter' THEN 'surat'
                  WHEN e.reason_code = 'patient_plans_viewed' THEN 'rencana'
                  WHEN e.reason_code = 'patient_routine_viewed' THEN 'rutinitas'
                  WHEN e.reason_code = 'patient_progress_viewed' THEN 'perkembangan'
                  WHEN e.reason_code = 'followup_phone_shown' THEN 'nomor_hp'
                  WHEN e.object_kind IN ('visit','treatment_execution') OR e.reason_code = 'treatment_records_viewed' THEN 'tindakan'
                  ELSE 'lain' END AS what
        FROM things t JOIN public.audit_events e ON e.tenant_id = a.tenant_id AND e.object_id = t.id
        LEFT JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
       WHERE e.outcome = 'success' AND e.action IN ('clinical_read','media_view','media_download','export') AND num_nonnulls(e.staff_id, e.vendor_staff_id) > 0
         AND (a.role = 'owner' OR public.app_branch_allowed(e.branch_id))),
    rows AS (
      SELECT (o.at AT TIME ZONE o.tz)::date AS day, o.tz, o.staff_id, o.acting_role, o.branch_id, min(o.at) AS first_at, max(o.at) AS last_at, jsonb_agg(DISTINCT o.what) AS what
        FROM opened o GROUP BY 1, 2, 3, 4, 5),
    days AS (SELECT DISTINCT r.day FROM rows r WHERE p_before IS NULL OR r.day < p_before ORDER BY r.day DESC LIMIT 21),
    shown AS (SELECT d.day FROM days d ORDER BY d.day DESC LIMIT 20)
    SELECT jsonb_build_object(
      'next', CASE WHEN (SELECT count(*) FROM days) > 20 THEN (SELECT min(s.day) FROM shown s) END,
      'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('day', r.day, 'timezone', r.tz, 'first_at', r.first_at, 'last_at', r.last_at, 'staff', s.display_name, 'role', r.acting_role, 'branch', b.name, 'what', r.what,
          'present', r.branch_id IS NULL OR EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = r.branch_id AND v.patient_id = ANY (v_people) AND (v.checked_in_at AT TIME ZONE r.tz)::date = r.day))
          ORDER BY r.day DESC, r.last_at DESC, s.display_name, r.acting_role)
        FROM rows r JOIN shown d ON d.day = r.day LEFT JOIN public.staff s ON s.tenant_id = a.tenant_id AND s.id = r.staff_id LEFT JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = r.branch_id), '[]'::jsonb)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_access_log(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_access_log(uuid, date) TO clinic_app;--> statement-breakpoint

-- letter_list (0075) shows the last thirty days. The same letters, readers and branch for a chosen period (days of the branch), newest first, two hundred at most:
-- the doctor's own, every letter for the facility head and the records officer.
CREATE FUNCTION public.letter_period(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.letter_reader();
  v_tz text;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR p_from < DATE '2000-01-01' OR p_to > DATE '2200-01-01' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id;
  RETURN (
    WITH found AS MATERIALIZED (
      SELECT l FROM public.medical_letters l
       WHERE l.tenant_id = a.tenant_id AND l.branch_id = a.branch_id AND public.exam_readable(l.tenant_id, l.branch_id) AND (a.role <> 'doctor' OR l.author_id = a.staff_id)
         AND l.created_at >= p_from::timestamp AT TIME ZONE v_tz AND l.created_at < (p_to + 1)::timestamp AT TIME ZONE v_tz
       ORDER BY l.created_at DESC, l.id LIMIT 201)
    SELECT jsonb_build_object('role', a.role, 'more', (SELECT count(*) > 200 FROM found),
      'letters', coalesce((SELECT jsonb_agg(public.letter_row(q.l) ORDER BY (q.l).created_at DESC, (q.l).id) FROM (SELECT f.l FROM found f ORDER BY (f.l).created_at DESC, (f.l).id LIMIT 200) q), '[]'::jsonb)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.letter_period(date, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.letter_period(date, date) TO clinic_app;
