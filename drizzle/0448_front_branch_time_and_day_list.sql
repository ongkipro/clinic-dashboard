-- 0448_front_branch_time_and_day_list: ufront
-- The screen of the waiting room gets the time zone of its branch, and the paper list of the day for when internet or power fails (DR-3). Expand only.

-- ── 1. The 0229 body plus 'timezone': a clinic in WITA or WIT showed a clock one or two hours early. ──
CREATE OR REPLACE FUNCTION public.queue_display_feed(p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x public.queue_displays;
  b public.branches;
  s jsonb;
  d date;
BEGIN
  IF coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' THEN
    RETURN NULL;
  END IF;
  SELECT q.* INTO x FROM public.queue_displays q JOIN public.tenants_registry tr ON tr.id = q.tenant_id
   WHERE q.token_hash = p_token_hash AND q.revoked_at IS NULL AND tr.lifecycle_state IN ('live','suspended');
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT * INTO b FROM public.branches WHERE tenant_id = x.tenant_id AND id = x.branch_id;
  s := public.queue_settings(x.tenant_id, x.branch_id);
  d := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object(
    'branch', b.name, 'timezone', b.timezone, 'orientation', coalesce(s ->> 'orientasi', 'landscape'), 'voice', coalesce((s ->> 'suara')::boolean, false),
    'current', coalesce((SELECT jsonb_agg(jsonb_build_object('number', c.n, 'room', c.room) ORDER BY c.at DESC) FROM (
        SELECT public.queue_number(t) AS n, r.name AS room, t.called_at AS at
          FROM public.queue_tickets t JOIN public.rooms r ON r.tenant_id = t.tenant_id AND r.id = t.room_id
         WHERE t.tenant_id = x.tenant_id AND t.branch_id = x.branch_id AND t.queue_date = d AND t.state = 'called'
         ORDER BY t.called_at DESC LIMIT 6) c), '[]'::jsonb),
    'next', coalesce((SELECT jsonb_agg(w.n ORDER BY w.seq) FROM (
        SELECT public.queue_number(t) AS n, t.seq FROM public.queue_tickets t
         WHERE t.tenant_id = x.tenant_id AND t.branch_id = x.branch_id AND t.queue_date = d AND t.state = 'waiting'
           AND public.visit_served_at(t.tenant_id, t.visit_id) IS NULL -- 0229
         ORDER BY t.seq LIMIT 6) w), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- ── 2. The answer of patient_medicines (0248) as a function of its own, so the sheet, the room and the paper list say the same. Not callable by the app. ──
CREATE FUNCTION public.patient_medicine_facts(p_tenant uuid, p_ids uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
    -- What the patient said last: at an intake (a value the doctor corrected counts as corrected), and to a doctor.
    'told', (SELECT jsonb_build_object('value', coalesce(w.corrected_value, f.value), 'at', i.sent_at)
               FROM public.intake_facts f JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id AND i.state = 'sent'
               LEFT JOIN LATERAL (SELECT x.* FROM public.intake_verifications x WHERE x.tenant_id = f.tenant_id AND x.fact_id = f.id ORDER BY x.verified_at DESC, x.id DESC LIMIT 1) w ON true
              WHERE f.tenant_id = p_tenant AND f.kind = 'medication' AND f.patient_id = ANY (p_ids) ORDER BY i.sent_at DESC, f.id DESC LIMIT 1),
    'told_doctor', (SELECT jsonb_build_object('answer', e.safety_answers #>> '{medication,a}', 'note', e.safety_answers #>> '{medication,note}', 'at', e.updated_at)
               FROM public.examinations e WHERE e.tenant_id = p_tenant AND e.patient_id = ANY (p_ids) AND e.safety_answers ? 'medication' ORDER BY e.updated_at DESC, e.id DESC LIMIT 1),
    -- Prescribed by the clinic in the last 90 days (provisional: change the interval here).
    'prescribed', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'signa', i.signa, 'external_use', i.external_use, 'signed_at', p.signed_at) ORDER BY p.signed_at DESC, i.added_at, i.id)
               FROM public.prescriptions p JOIN public.prescription_items i ON i.tenant_id = p.tenant_id AND i.prescription_id = p.id AND i.removed_at IS NULL
               JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id
              WHERE p.tenant_id = p_tenant AND p.patient_id = ANY (p_ids) AND p.state = 'signed' AND p.signed_at > clock_timestamp() - interval '90 days'), '[]'::jsonb))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_medicine_facts(uuid, uuid[]) FROM PUBLIC;--> statement-breakpoint
-- The 0248 body: same roles, same open visit, same answer.
CREATE OR REPLACE FUNCTION public.patient_medicines(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_canon uuid;
  v_ids uuid[];
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','nurse','therapist','pharmacist','facility_head') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read current medicines' USING ERRCODE = '42501';
  END IF;
  v_canon := public.patient_canonical(a.tenant_id, p_patient);
  v_ids := public.patient_cluster(a.tenant_id, v_canon);
  IF a.branch_id IS NULL OR NOT public.app_branch_allowed(a.branch_id)
     OR NOT EXISTS (SELECT 1 FROM public.patients WHERE tenant_id = a.tenant_id AND id = v_canon)
     OR NOT EXISTS (SELECT 1 FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.closed_at IS NULL AND x.patient_id = ANY (v_ids)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: no open visit here' USING ERRCODE = 'P0002';
  END IF;
  RETURN public.patient_medicine_facts(a.tenant_id, v_ids);
END
$$;--> statement-breakpoint

-- ── 3. The paper list of one branch and one day, today or tomorrow: who comes, with allergies and current medicines (DR-3). The five roles that may read
-- both. A nurse or a therapist reads a record at an open visit only (IAM-5); this list is the one exception, for the patients of these two days and with
-- nothing but these two facts. The branch is the one the person works at now, so the audit row names it. Every opening is one audit row. ──
CREATE FUNCTION public.day_backup_list(p_branch uuid, p_day date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
  r jsonb;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','nurse','therapist','pharmacist','facility_head') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read allergies and medicines' USING ERRCODE = '42501';
  END IF;
  IF p_branch IS DISTINCT FROM a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  IF p_day IS NULL OR p_day NOT IN (today, today + 1) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: day' USING ERRCODE = '22023';
  END IF;
  WITH w AS (
    SELECT ap.id, ap.starts_at AS at, true AS booked, public.patient_canonical(ap.tenant_id, ap.patient_id) AS patient, cv.name AS service, NULL::text AS purpose, s.display_name AS performer
      FROM public.appointments ap
      JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
      JOIN public.staff s ON s.tenant_id = ap.tenant_id AND s.id = ap.performer_staff_id
     WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = b.id AND (ap.starts_at AT TIME ZONE b.timezone)::date = p_day
       AND (ap.state IN ('booked','confirmed','arrived') OR ap.state = 'held' AND ap.hold_until > clock_timestamp())
    UNION ALL
    SELECT v.id, v.checked_in_at, false, public.patient_canonical(v.tenant_id, v.patient_id), NULL, v.purpose, NULL
      FROM public.visits v
     WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id AND v.appointment_id IS NULL AND v.closed_at IS NULL AND (v.checked_in_at AT TIME ZONE b.timezone)::date = p_day),
  f AS MATERIALIZED (
    SELECT pt.id, pt.full_name, pt.mrn, pt.birth_date, public.exam_cautions(a.tenant_id, pt.id) AS allergies, public.patient_allergy_answer(a.tenant_id, pt.id) AS answer,
           public.patient_medicine_facts(a.tenant_id, public.patient_cluster(a.tenant_id, pt.id)) AS medicines
      FROM public.patients pt WHERE pt.tenant_id = a.tenant_id AND pt.id IN (SELECT w.patient FROM w))
  SELECT jsonb_build_object('branch', b.name, 'address', b.address, 'timezone', b.timezone, 'day', to_char(p_day, 'YYYY-MM-DD'), 'now', clock_timestamp(),
           'rows', coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'at', w.at, 'booked', w.booked, 'service', w.service, 'purpose', w.purpose, 'performer', w.performer,
             'patient_name', f.full_name, 'patient_mrn', f.mrn, 'birth_date', to_char(f.birth_date, 'YYYY-MM-DD'),
             'allergies', (SELECT coalesce(jsonb_agg(c ->> 'value'), '[]'::jsonb) FROM jsonb_array_elements(f.allergies) c), 'allergy_answer', f.answer, 'medicines', f.medicines)
             ORDER BY w.at, w.id), '[]'::jsonb)) INTO r
    FROM w JOIN f ON f.id = w.patient;
  PERFORM public.audit_append('clinical_read', 'branch', b.id, 'success', 'day_list_viewed');
  RETURN r;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.day_backup_list(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.day_backup_list(uuid, date) TO clinic_app;
