-- 0226 patient_data_state: b-access-2 (GAPS N03, RULES-BUILD P26 item 1).
-- 1. ACCESS-23: a support session never opens a patient's record, photo, consent or chat. Until a lawyer has answered on Pasal 22(3) of the
--    vendor's access, these tables take the class 'never': the operator policy goes, the session refuses the table, a running session stops
--    reading it at once. Reads made before stay in the log. catalog_versions keeps 'clinical' (the clinic's own service texts, no patient).
ALTER TABLE public.support_object_kinds DISABLE TRIGGER support_object_kinds_immutable;--> statement-breakpoint
UPDATE public.support_object_kinds SET support_class = 'never' WHERE table_name = ANY (ARRAY[
'public.care_plans','public.clinical_incident_events','public.clinical_incidents','public.clinical_media','public.clinical_requests','public.complaint_events',
'public.complaint_tasks','public.contraindication_reviews','public.dispensing_lines','public.dispensings','public.exam_draft_events','public.examinations',
'public.face_map_marks','public.intake_facts','public.intakes','public.intake_verifications','public.labels','public.medical_letter_corrections',
'public.medical_letters','public.medical_letter_versions','public.plan_items','public.prescription_items','public.prescriptions','public.procedure_consent_items',
'public.procedure_consents','public.record_addenda','public.record_copy_requests','public.record_corrections','public.record_versions','public.skin_observations',
'public.treatment_execution_events','public.treatment_executions','public.consents','public.conversations','public.messages','public.outbound_messages',
'public.aftercare_notices','public.logbook_entries']);--> statement-breakpoint
ALTER TABLE public.support_object_kinds ENABLE TRIGGER support_object_kinds_immutable;--> statement-breakpoint
DROP POLICY "care_plans_operator_read" ON public.care_plans;--> statement-breakpoint
DROP POLICY "clinical_incident_events_operator_read" ON public.clinical_incident_events;--> statement-breakpoint
DROP POLICY "clinical_incidents_operator_read" ON public.clinical_incidents;--> statement-breakpoint
DROP POLICY "clinical_media_operator_read" ON public.clinical_media;--> statement-breakpoint
DROP POLICY "clinical_requests_operator_read" ON public.clinical_requests;--> statement-breakpoint
DROP POLICY "complaint_events_operator_read" ON public.complaint_events;--> statement-breakpoint
DROP POLICY "complaint_tasks_operator_read" ON public.complaint_tasks;--> statement-breakpoint
DROP POLICY "contraindication_reviews_operator_read" ON public.contraindication_reviews;--> statement-breakpoint
DROP POLICY "dispensing_lines_operator_read" ON public.dispensing_lines;--> statement-breakpoint
DROP POLICY "dispensings_operator_read" ON public.dispensings;--> statement-breakpoint
DROP POLICY "exam_draft_events_operator_read" ON public.exam_draft_events;--> statement-breakpoint
DROP POLICY "examinations_operator_read" ON public.examinations;--> statement-breakpoint
DROP POLICY "face_map_marks_operator_read" ON public.face_map_marks;--> statement-breakpoint
DROP POLICY "intake_facts_operator_read" ON public.intake_facts;--> statement-breakpoint
DROP POLICY "intakes_operator_read" ON public.intakes;--> statement-breakpoint
DROP POLICY "intake_verifications_operator_read" ON public.intake_verifications;--> statement-breakpoint
DROP POLICY "labels_operator_read" ON public.labels;--> statement-breakpoint
DROP POLICY "medical_letter_corrections_operator_read" ON public.medical_letter_corrections;--> statement-breakpoint
DROP POLICY "medical_letters_operator_read" ON public.medical_letters;--> statement-breakpoint
DROP POLICY "medical_letter_versions_operator_read" ON public.medical_letter_versions;--> statement-breakpoint
DROP POLICY "plan_items_operator_read" ON public.plan_items;--> statement-breakpoint
DROP POLICY "prescription_items_operator_read" ON public.prescription_items;--> statement-breakpoint
DROP POLICY "prescriptions_operator_read" ON public.prescriptions;--> statement-breakpoint
DROP POLICY "procedure_consent_items_operator_read" ON public.procedure_consent_items;--> statement-breakpoint
DROP POLICY "procedure_consents_operator_read" ON public.procedure_consents;--> statement-breakpoint
DROP POLICY "record_addenda_operator_read" ON public.record_addenda;--> statement-breakpoint
DROP POLICY "record_copy_requests_operator_read" ON public.record_copy_requests;--> statement-breakpoint
DROP POLICY "record_corrections_operator_read" ON public.record_corrections;--> statement-breakpoint
DROP POLICY "record_versions_operator_read" ON public.record_versions;--> statement-breakpoint
DROP POLICY "skin_observations_operator_read" ON public.skin_observations;--> statement-breakpoint
DROP POLICY "treatment_execution_events_operator_read" ON public.treatment_execution_events;--> statement-breakpoint
DROP POLICY "treatment_executions_operator_read" ON public.treatment_executions;--> statement-breakpoint
DROP POLICY "consents_operator_read" ON public.consents;--> statement-breakpoint
DROP POLICY "conversations_operator_read" ON public.conversations;--> statement-breakpoint
DROP POLICY "messages_operator_read" ON public.messages;--> statement-breakpoint
DROP POLICY "outbound_messages_operator_read" ON public.outbound_messages;--> statement-breakpoint
DROP POLICY "aftercare_notices_operator_read" ON public.aftercare_notices;--> statement-breakpoint
DROP POLICY "logbook_entries_operator_read" ON public.logbook_entries;--> statement-breakpoint

-- 2. Social data nobody was asked for: 'belum_diisi' instead of an invented answer. patient_register keeps refusing it.
ALTER TABLE "patients" DROP CONSTRAINT "patients_social_check";--> statement-breakpoint
ALTER TABLE "patients" ADD CONSTRAINT "patients_social_check" CHECK ("patients"."religion" in ('islam','kristen','katolik','hindu','buddha','konghucu','lainnya','belum_diisi')
      and "patients"."education" in ('tidak_sekolah','sd','smp','sma','diploma','s1','s2','s3','lainnya','belum_diisi')
      and "patients"."marital_status" in ('belum_kawin','kawin','cerai_hidup','cerai_mati','belum_diisi')
      and length(btrim("patients"."occupation")) between 2 and 80);--> statement-breakpoint
-- A caller booked by front office or central CS (owner question 12): the same incomplete state as an online booking, written by staff.
ALTER TABLE "patients" DROP CONSTRAINT "patients_identity_check";--> statement-breakpoint
ALTER TABLE "patients" ADD CONSTRAINT "patients_identity_check" CHECK (("patients"."identity_type" = 'nik' and "patients"."identity_enc" is not null and "patients"."identity_bidx" is not null and "patients"."no_identity_reason" is null)
      or ("patients"."identity_type" in ('passport','kitas') and "patients"."identity_enc" is not null and "patients"."identity_bidx" is not null and length(btrim(coalesce("patients"."no_identity_reason", ''))) between 3 and 300)
      or ("patients"."identity_type" = 'newborn_via_guardian' and "patients"."identity_enc" is null and "patients"."identity_bidx" is null and length(btrim(coalesce("patients"."no_identity_reason", ''))) between 3 and 300)
      or ("patients"."identity_type" = 'online_pending' and "patients"."created_as" = 'patient_online' and "patients"."created_by" is null and "patients"."identity_enc" is null and "patients"."identity_bidx" is null and "patients"."no_identity_reason" = 'Pendaftaran awal booking online, lengkapi identitas di Front Office')
      or ("patients"."identity_type" = 'online_pending' and "patients"."created_as" in ('fo_cashier','central_cs') and "patients"."created_by" is not null and "patients"."identity_enc" is null and "patients"."identity_bidx" is null and "patients"."no_identity_reason" = 'Pendaftaran awal lewat telepon, lengkapi identitas saat datang')
      or ("patients"."identity_type" = 'opening_import' and "patients"."opening_batch_id" is not null and "patients"."created_as" = 'owner' and "patients"."created_by" is not null and "patients"."identity_enc" is null and "patients"."identity_bidx" is null and "patients"."no_identity_reason" = 'Impor data awal klinik, lengkapi identitas saat kunjungan'));--> statement-breakpoint
-- Existing online and imported patients whose social data was never touched get the same state. One field changed by a person = left alone.
ALTER TABLE public.patients DISABLE TRIGGER patients_guard;--> statement-breakpoint
UPDATE public.patients p SET religion = 'belum_diisi', education = 'belum_diisi', marital_status = 'belum_diisi', occupation = 'Belum diisi'
 WHERE ((p.created_as = 'patient_online' AND p.occupation = 'Booking online (belum dilengkapi)') OR (p.opening_batch_id IS NOT NULL AND p.occupation = 'Belum diisi'))
   AND p.religion = 'lainnya' AND p.education = 'lainnya' AND p.marital_status = 'belum_kawin'
   AND NOT EXISTS (SELECT 1 FROM public.patient_revisions r WHERE r.tenant_id = p.tenant_id AND r.patient_id = p.id
                      AND r.changed && ARRAY['religion','education','marital_status','occupation']);--> statement-breakpoint
ALTER TABLE public.patients ENABLE ALWAYS TRIGGER patients_guard;--> statement-breakpoint

-- 0145 body; only the four values.
CREATE OR REPLACE FUNCTION public.public_booking_otp_verify_and_book(p_slug text, p_intent_hash text, p_otp_hash text, p_command_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_t record;
  v_intent public.public_booking_intents;
  v_existing_appt public.appointments;
  v_branch public.branches;
  v_ver public.catalog_versions;
  v_patient_id uuid;
  v_mrn_seq bigint;
  v_mrn text;
  v_pick record;
  v_end timestamptz;
  v_is_hold boolean;
  v_hold_until timestamptz;
  v_appt_id uuid := public.uuid_generate_v7();
  x uuid;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: public booking runs unbound' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_t FROM public._public_booking_tenant(p_slug);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  -- OD-1 Option B: re-assert real-patient gate inside booking commit transaction!
  PERFORM set_config('app.tenant_id', v_t.tenant_id::text, true);
  PERFORM public.real_patient_gate_assert(v_t.tenant_id);

  IF NOT public.tenant_capability('new_booking') THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  -- Serialize with tenant clinical/scheduling/doctor-consent writers (canonical lock order: staff_access:<tenant> BEFORE row locks).
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_t.tenant_id::text, 0));

  SELECT * INTO v_intent
    FROM public.public_booking_intents i
   WHERE i.tenant_id = v_t.tenant_id AND i.intent_hash = p_intent_hash
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  -- T-125 r3 Finding #1: refresh clock AFTER acquiring staff_access and intent row locks so a request
  -- that waited past OTP expiry, branch unpublish, or doctor membership expiry fails closed cleanly!
  v_now := clock_timestamp();

  IF v_intent.consumed_at IS NOT NULL THEN
    IF v_intent.command_key = p_command_key AND v_intent.appointment_id IS NOT NULL THEN
      SELECT * INTO v_existing_appt
        FROM public.appointments ap
       WHERE ap.tenant_id = v_t.tenant_id AND ap.id = v_intent.appointment_id;
      RETURN jsonb_build_object(
        'state', CASE
          WHEN v_existing_appt.state = 'held' AND (v_existing_appt.hold_until IS NULL OR v_existing_appt.hold_until > v_now) THEN 'held'
          WHEN v_existing_appt.state IN ('booked', 'confirmed', 'arrived') THEN 'confirmed'
          ELSE 'inactive'
        END,
        'replayed', true,
        'sourceTag', v_intent.source_tag,
        'startsAt', to_char(v_existing_appt.starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'endsAt', to_char(v_existing_appt.ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'holdUntil', CASE WHEN v_existing_appt.hold_until IS NOT NULL THEN to_char(v_existing_appt.hold_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') ELSE NULL END
      );
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: intent_already_used' USING ERRCODE = '55000';
  END IF;

  IF v_intent.otp_attempts >= 5 THEN
    IF v_intent.purged_at IS NULL THEN
      UPDATE public.public_booking_intents
         SET phone_e164 = NULL, patient_name = NULL, birth_date = NULL, sex = NULL, purged_at = v_now
       WHERE id = v_intent.id;
    END IF;
    RETURN jsonb_build_object('state', 'otp_locked');
  END IF;
  IF v_intent.purged_at IS NOT NULL OR v_intent.otp_expires_at <= v_now THEN
    IF v_intent.purged_at IS NULL THEN
      UPDATE public.public_booking_intents
         SET phone_e164 = NULL, patient_name = NULL, birth_date = NULL, sex = NULL, purged_at = v_now
       WHERE id = v_intent.id;
    END IF;
    RETURN jsonb_build_object('state', 'otp_expired');
  END IF;

  IF v_intent.otp_hash IS DISTINCT FROM p_otp_hash THEN
    IF v_intent.otp_attempts + 1 >= 5 THEN
      UPDATE public.public_booking_intents
         SET otp_attempts = otp_attempts + 1,
             phone_e164 = NULL,
             patient_name = NULL,
             birth_date = NULL,
             sex = NULL,
             purged_at = v_now
       WHERE id = v_intent.id;
    ELSE
      UPDATE public.public_booking_intents
         SET otp_attempts = otp_attempts + 1
       WHERE id = v_intent.id;
    END IF;
    RETURN jsonb_build_object(
      'state', CASE WHEN v_intent.otp_attempts + 1 >= 5 THEN 'otp_locked' ELSE 'otp_mismatch' END,
      'attemptsRemaining', greatest(0, 5 - (v_intent.otp_attempts + 1))
    );
  END IF;

  SELECT * INTO v_branch
    FROM public.branches b
   WHERE b.tenant_id = v_t.tenant_id AND b.id = v_intent.branch_id
     AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
     AND (b.publish_until IS NULL OR b.publish_until > v_now);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  SELECT cv.* INTO v_ver
    FROM public.catalog_versions cv
    JOIN public.public_web_fields wf ON wf.tenant_id = cv.tenant_id AND wf.item_id = cv.item_id
   WHERE cv.tenant_id = v_t.tenant_id AND cv.id = v_intent.catalog_version_id
     AND cv.state = 'active' AND cv.online_bookable = true
     AND wf.published = true
     AND wf.clinical_reviewed_version = cv.version
     AND wf.clinical_reviewed_artifact_sha IS NOT NULL
     AND wf.clinical_reviewed_artifact_sha = public._site_web_review_artifact_sha(
       wf.public_slug, cv.name, wf.purpose, wf.performed_by,
       cv.treatment_min, wf.downtime, wf.sessions, wf.interval_days,
       cv.contraindications, wf.hero_photo, wf.hero_alt, wf.caption
     );
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: service_unavailable' USING ERRCODE = 'P0002';
  END IF;

  -- T-125: Re-verify the EXACT consent row under staff_access lock so a mid-flow withdrawal (even followed by re-grant) fails closed immediately!
  IF v_intent.doctor_staff_id IS NOT NULL THEN
    IF v_intent.doctor_consent_id IS NULL OR NOT EXISTS (
      SELECT 1
        FROM public.doctor_listing_consents d
        JOIN public.public_sites s ON s.tenant_id = d.tenant_id
        JOIN public.staff st ON st.tenant_id = d.tenant_id AND st.id = d.staff_id
        JOIN public.memberships m ON m.tenant_id = st.tenant_id AND m.id = st.membership_id
        JOIN public.staff_roles sr ON sr.tenant_id = st.tenant_id AND sr.staff_id = st.id AND sr.role = 'doctor'
        JOIN public.staff_branches sb ON sb.tenant_id = st.tenant_id AND sb.staff_id = st.id AND sb.role = 'doctor' AND sb.branch_id = v_branch.id
       WHERE d.tenant_id = v_t.tenant_id
         AND d.id = v_intent.doctor_consent_id
         AND d.staff_id = v_intent.doctor_staff_id
         AND d.state = 'granted'
         AND s.state = 'published' AND s.show_doctors = true
         AND m.effective_from <= v_now AND (m.effective_to IS NULL OR m.effective_to > v_now)
    ) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: doctor_unavailable' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  SELECT p.id INTO v_patient_id
    FROM public.contact_points cp
    JOIN public.patients p ON p.tenant_id = cp.tenant_id AND p.id = cp.patient_id
   WHERE cp.tenant_id = v_t.tenant_id
     AND cp.kind = 'phone'
     AND cp.value = v_intent.phone_e164
     AND lower(btrim(p.full_name)) = lower(btrim(v_intent.patient_name))
     AND p.birth_date = v_intent.birth_date
     AND NOT public.patient_is_merged(v_t.tenant_id, p.id)
   ORDER BY p.created_at ASC
   LIMIT 1;

  IF v_patient_id IS NULL THEN
    INSERT INTO public.patient_mrn_counters (tenant_id, last_seq) VALUES (v_t.tenant_id, 1)
      ON CONFLICT (tenant_id) DO UPDATE SET last_seq = public.patient_mrn_counters.last_seq + 1
      RETURNING last_seq INTO v_mrn_seq;
    v_mrn := 'RM-' || lpad(v_mrn_seq::text, 6, '0');

    INSERT INTO public.patients (
      tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason,
      religion, occupation, education, marital_status, registered_branch_id,
      created_by, created_as, created_at
    ) VALUES (
      v_t.tenant_id, v_mrn, v_intent.patient_name, v_intent.birth_date, v_intent.sex,
      'online_pending', 'Pendaftaran awal booking online, lengkapi identitas di Front Office',
      'belum_diisi', 'Belum diisi', 'belum_diisi', 'belum_diisi', -- b-access-2: nobody was asked (N03)
      v_branch.id, NULL, 'patient_online', v_now
    ) RETURNING id INTO v_patient_id;

    INSERT INTO public.contact_points (tenant_id, patient_id, kind, value, is_primary, created_at)
    VALUES (v_t.tenant_id, v_patient_id, 'phone', v_intent.phone_e164, true, v_now);
  END IF;

  PERFORM public.booking_expire_holds(v_t.tenant_id);
  v_end := v_intent.slot_start + make_interval(mins => public.booking_minutes(v_ver));

  IF EXISTS (
    SELECT 1 FROM public.appointments ap
     WHERE ap.tenant_id = v_t.tenant_id
       AND ap.patient_id = ANY (public.patient_cluster(v_t.tenant_id, v_patient_id))
       AND public.appointment_live(ap)
       AND ap.starts_at < v_end AND v_intent.slot_start < ap.ends_at
  ) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_overlap' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_pick
    FROM public._public_booking_pick(v_t.tenant_id, v_branch.id, v_ver.id, v_intent.slot_start, v_end, v_intent.doctor_staff_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END IF;

  -- G-33 (review fix): a DP hold needs the service flag AND the branch's SET-10 DP booking switch, the same rule
  -- deposit_receive applies (0133) and the booking page shows (public_booking_catalog dpBooking). Tenant context is
  -- bound above, so setting_value_at resolves this tenant.
  v_is_hold := coalesce(v_ver.booking_dp_enabled, false) AND coalesce((public.deposit_setting(v_branch.id, v_now)).enabled, false);
  IF v_is_hold THEN
    v_hold_until := v_now + make_interval(mins => (public.setting_value_at('SET-17', NULL, v_now))::text::integer);
  END IF;

  INSERT INTO public.appointments (
    id, tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id,
    starts_at, ends_at, state, hold_until, channel, source, created_by, created_as
  ) VALUES (
    v_appt_id, v_t.tenant_id, v_branch.id, v_patient_id, v_ver.id, v_pick.staff_id,
    v_intent.slot_start, v_end, CASE WHEN v_is_hold THEN 'held' ELSE 'booked' END,
    v_hold_until, 'online', v_intent.source_tag, NULL, 'patient_online'
  );

  BEGIN
    INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
    VALUES (v_t.tenant_id, v_branch.id, v_appt_id, 'staff', v_pick.staff_id, v_intent.slot_start, v_end);
    FOREACH x IN ARRAY v_pick.rooms LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
      VALUES (v_t.tenant_id, v_branch.id, v_appt_id, 'room', x, v_intent.slot_start, v_end);
    END LOOP;
    FOREACH x IN ARRAY v_pick.devices LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
      VALUES (v_t.tenant_id, v_branch.id, v_appt_id, 'device', x, v_intent.slot_start, v_end);
    END LOOP;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END;

  PERFORM public.catalog_version_reference(v_ver.id);
  UPDATE public.public_booking_intents
     SET consumed_at = v_now,
         appointment_id = v_appt_id,
         command_key = p_command_key,
         phone_e164 = NULL,
         patient_name = NULL,
         birth_date = NULL,
         sex = NULL
   WHERE id = v_intent.id;

  IF NOT v_is_hold THEN
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (
      v_t.tenant_id, v_branch.id, 'AppointmentBooked', 'appointment', v_appt_id,
      jsonb_build_object('appointment_id', v_appt_id, 'branch_id', v_branch.id, 'patient_id', v_patient_id,
                         'catalog_version_id', v_ver.id, 'performer_staff_id', v_pick.staff_id, 'channel', 'online')
    );
  END IF;

  RETURN jsonb_build_object(
    'state', CASE WHEN v_is_hold THEN 'held' ELSE 'confirmed' END,
    'replayed', false,
    'sourceTag', v_intent.source_tag,
    'startsAt', to_char(v_intent.slot_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'endsAt', to_char(v_end AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'holdUntil', CASE WHEN v_hold_until IS NOT NULL THEN to_char(v_hold_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') ELSE NULL END
  );
END
$function$;--> statement-breakpoint

-- 0141 body; only the four values.
CREATE OR REPLACE FUNCTION public.import_apply(p_tenant_id uuid, p_actor_staff_id uuid, p_batch_id uuid, p_revision integer, p_manifest_sha256 text, p_entries jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET log_parameter_max_length_on_error TO '0'
AS $function$
DECLARE
  a record;
  v_b public.import_batches%ROWTYPE;
  v_now timestamptz;
  v_e jsonb;
  v_row public.import_rows%ROWTYPE;
  v_existing public.source_id_map%ROWTYPE;
  v_had_reversed boolean;
  v_local_id uuid;
  v_fact_id uuid;
  v_fact_kind text;
  v_patient_id uuid;
  v_patient_hash text;
  v_acc_id uuid;
  v_acc_bal bigint;
  v_mrn_seq bigint;
  v_branch_tz text;
  v_cutover_ts timestamptz;
  v_cat_item_id uuid;
  v_cat_ver_id uuid;
  v_full_name text;
  v_birth_str text;
  v_birth_date date;
  v_sex text;
  v_phone text;
  v_cat_code text;
  v_cat_ver_str text;
  v_rem_str text;
  v_hist_str text;
  v_exp_str text;
  v_exp_date date;
  v_rem_sessions integer;
  v_hist_used integer;
  v_base_val bigint;
  v_rem_mod bigint;
  v_sess_val bigint;
  v_i integer;
  v_tuple text;
  v_computed_digest text;
  v_applied integer := 0;
  v_replayed integer := 0;
  v_reimported integer := 0;
  v_facts integer := 0;
  v_pending_left integer := 0;
BEGIN
  -- Fail closed if server-level ordinary or sampled statement/duration logging is enabled without bind-parameter suppression (r7/r8 P2 #2).
  IF (coalesce(current_setting('log_statement', true), 'none') <> 'none'
      OR coalesce(current_setting('log_min_duration_statement', true), '-1') <> '-1'
      OR coalesce(current_setting('log_min_duration_sample', true), '-1') <> '-1'
      OR coalesce(nullif(current_setting('log_transaction_sample_rate', true), '')::double precision, 0) > 0)
     AND coalesce(current_setting('log_parameter_max_length', true), '-1') <> '0' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: unsafe server parameter logging configuration' USING ERRCODE = '42501', DETAIL = '', HINT = '';
  END IF;
  SELECT * INTO a FROM public._import_executor_owner(p_tenant_id, p_actor_staff_id);
  PERFORM public.real_patient_gate_assert(a.tenant_id);
  PERFORM pg_advisory_xact_lock(hashtextextended('ledger_period:' || a.tenant_id::text, 0));
  v_now := clock_timestamp();

  SELECT * INTO v_b FROM public.import_batches
   WHERE tenant_id = a.tenant_id AND id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: import batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_b.state <> 'approved' OR v_b.payload_purged_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: batch must be approved and unpurged' USING ERRCODE = '55000';
  END IF;
  IF v_b.approved_revision <> p_revision OR v_b.approved_manifest_sha256 IS DISTINCT FROM p_manifest_sha256 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: approval revision or manifest mismatch' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.ledger_periods lp
     WHERE lp.tenant_id = a.tenant_id AND lp.period = to_char(v_b.cutover_date, 'YYYY-MM')
  ) THEN
    RAISE EXCEPTION 'ERR_PERIOD_LOCKED: cutover period is locked' USING ERRCODE = '55000';
  END IF;
  IF p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array' OR jsonb_array_length(p_entries) <> v_b.row_count THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: entries must cover every batch row' USING ERRCODE = '22023';
  END IF;

  UPDATE public.import_batches SET state = 'applying' WHERE tenant_id = a.tenant_id AND id = p_batch_id;

  FOR v_e IN SELECT * FROM jsonb_array_elements(p_entries) LOOP
    IF jsonb_typeof(v_e) <> 'object' OR coalesce(v_e->>'rowNo', '') !~ '^[1-9][0-9]{0,3}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_row FROM public.import_rows
     WHERE tenant_id = a.tenant_id
       AND batch_id = p_batch_id
       AND entity = (v_e->>'entity')
       AND row_no = (v_e->>'rowNo')::int
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: import row missing' USING ERRCODE = 'P0002';
    END IF;
    IF v_row.applied_state <> 'pending' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: duplicate entry in apply request' USING ERRCODE = '22023';
    END IF;
    IF v_row.branch_id IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: opening row requires branch_id' USING ERRCODE = '22023';
    END IF;

    -- Pre-validate fields and compute cryptographic SQL apply_digest over the EXACT values being applied (r2 P1 #1 & P2 #5):
    IF jsonb_typeof(v_e->'data') <> 'object' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
    END IF;

    IF v_row.entity = 'patients' THEN
      v_full_name := btrim(coalesce(v_e->'data'->>'fullName', ''));
      v_birth_str := coalesce(v_e->'data'->>'birthDate', '');
      v_sex := coalesce(v_e->'data'->>'sex', '');
      v_phone := NULLIF(btrim(coalesce(v_e->'data'->>'phone', '')), '');
      IF length(v_full_name) < 2 OR length(v_full_name) > 120
         OR v_sex NOT IN ('female', 'male')
         OR (v_phone IS NOT NULL AND v_phone !~ '^\+[1-9][0-9]{7,14}$') THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
      END IF;
      v_birth_date := public._import_parse_iso_date(v_birth_str);
      v_tuple := 'v1|patients|' || v_row.branch_id::text || '|' || v_full_name || '|' || v_birth_str || '|' || v_sex || '|' || coalesce(v_phone, '');
    ELSE
      v_patient_hash := coalesce(v_e->'data'->>'patientSourceKeyHash', '');
      IF v_patient_hash !~ '^[0-9a-f]{64}$' OR v_row.amount_idr <= 0 THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
      END IF;
      IF v_row.entity = 'packages' THEN
        v_cat_code := upper(btrim(coalesce(v_e->'data'->>'catalogCode', '')));
        v_cat_ver_str := coalesce(v_e->'data'->>'catalogVersionId', '');
        v_rem_str := coalesce(v_e->'data'->>'remainingSessions', '');
        v_hist_str := coalesce(v_e->'data'->>'historicalUsedCount', '0');
        v_exp_str := coalesce(v_e->'data'->>'expiresOn', '');
        IF length(v_cat_code) < 1 OR length(v_cat_code) > 64
           OR v_cat_ver_str !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
           OR v_rem_str !~ '^[1-9][0-9]{0,3}$'
           OR v_hist_str !~ '^[0-9]{1,4}$' THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
        END IF;
        v_cat_ver_id := lower(v_cat_ver_str)::uuid;
        v_exp_date := public._import_parse_iso_date(v_exp_str);
        v_rem_sessions := v_rem_str::int;
        v_hist_used := v_hist_str::int;
        IF v_rem_sessions < 1 OR v_rem_sessions > 1000 THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
        END IF;
        v_tuple := 'v1|packages|' || v_row.branch_id::text || '|' || v_patient_hash || '|' || v_row.amount_idr::text || '|' || v_cat_code || '|' || v_cat_ver_id::text || '|' || v_rem_sessions::text || '|' || v_hist_used::text || '|' || v_exp_str;
      ELSE
        v_tuple := 'v1|' || v_row.entity || '|' || v_row.branch_id::text || '|' || v_patient_hash || '|' || v_row.amount_idr::text;
      END IF;
    END IF;

    v_computed_digest := encode(sha256(convert_to(v_tuple, 'UTF8')), 'hex');
    IF v_computed_digest IS DISTINCT FROM v_row.apply_digest THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: applied payload does not match approved staged digest' USING ERRCODE = '55000';
    END IF;

    SELECT * INTO v_existing FROM public.source_id_map
     WHERE tenant_id = a.tenant_id
       AND source_system = v_b.source_system
       AND entity = v_row.entity
       AND source_key_hash = v_row.source_key_hash
       AND state = 'active'
     FOR UPDATE;

    IF FOUND THEN
      IF v_existing.canonical_payload_sha256 IS DISTINCT FROM v_row.canonical_payload_sha256 THEN
        RAISE EXCEPTION 'ERR_SOURCE_CONFLICT: payload hash mismatch on replay' USING ERRCODE = '23505';
      END IF;
      UPDATE public.import_rows
         SET local_id = v_existing.local_id, applied_state = 'replayed'
       WHERE tenant_id = a.tenant_id AND id = v_row.id;
      v_replayed := v_replayed + 1;
      CONTINUE;
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM public.source_id_map
       WHERE tenant_id = a.tenant_id
         AND source_system = v_b.source_system
         AND entity = v_row.entity
         AND source_key_hash = v_row.source_key_hash
         AND state = 'reversed'
    ) INTO v_had_reversed;

    SELECT b.timezone INTO v_branch_tz FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_row.branch_id;
    IF v_branch_tz IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
    END IF;
    v_cutover_ts := (v_b.cutover_date::timestamp + time '12:00:00') AT TIME ZONE v_branch_tz;

    IF v_row.entity = 'patients' THEN
      INSERT INTO public.patient_mrn_counters (tenant_id, last_seq) VALUES (a.tenant_id, 1)
      ON CONFLICT (tenant_id) DO UPDATE SET last_seq = public.patient_mrn_counters.last_seq + 1
      RETURNING last_seq INTO v_mrn_seq;

      BEGIN
        INSERT INTO public.patients (
          tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason,
          religion, occupation, education, marital_status, registered_branch_id,
          opening_batch_id, created_by, created_as, created_at
        ) VALUES (
          a.tenant_id,
          'RM-' || lpad(v_mrn_seq::text, 6, '0'),
          v_full_name,
          v_birth_date,
          v_sex,
          'opening_import',
          'Impor data awal klinik, lengkapi identitas saat kunjungan',
          'belum_diisi', -- b-access-2: the old system's file does not carry these (N03)
          'Belum diisi',
          'belum_diisi',
          'belum_diisi',
          v_row.branch_id,
          p_batch_id,
          a.staff_id,
          'owner',
          v_cutover_ts
        ) RETURNING id INTO v_local_id;

        IF v_phone IS NOT NULL THEN
          INSERT INTO public.contact_points (tenant_id, patient_id, kind, value, is_primary, created_at)
          VALUES (a.tenant_id, v_local_id, 'phone', v_phone, true, v_cutover_ts);
        END IF;
      EXCEPTION WHEN others THEN
        -- Catch internal write errors inside PL/pgSQL so PostgreSQL never logs or surfaces DETAIL ("Failing row contains (...)") with patient fields (r6 P2 #1).
        RAISE EXCEPTION 'ERR_INVALID_INPUT: patient write failed' USING ERRCODE = '22023', DETAIL = '', HINT = '';
      END;
      v_fact_kind := NULL;
    ELSE
      SELECT sm.local_id INTO v_patient_id
        FROM public.source_id_map sm
       WHERE sm.tenant_id = a.tenant_id
         AND sm.source_system = v_b.source_system
         AND sm.entity = 'patients'
         AND sm.source_key_hash = v_patient_hash
         AND sm.state = 'active';
      IF v_patient_id IS NULL THEN
        RAISE EXCEPTION 'ERR_NOT_FOUND: referenced patient not mapped' USING ERRCODE = 'P0002';
      END IF;

      v_fact_id := public.uuid_generate_v7();
      IF v_row.entity = 'balances' THEN
        v_fact_kind := 'balance';
        INSERT INTO public.balance_accounts (tenant_id, patient_id)
        VALUES (a.tenant_id, v_patient_id)
        ON CONFLICT (tenant_id, patient_id) DO NOTHING;

        SELECT ba.id, ba.balance INTO v_acc_id, v_acc_bal
          FROM public.balance_accounts ba
         WHERE ba.tenant_id = a.tenant_id AND ba.patient_id = v_patient_id
         FOR UPDATE;

        INSERT INTO public.balance_entries (
          tenant_id, account_id, branch_id, kind, amount, balance_after,
          vat_settled, source_kind, source_id, command_key, created_by, created_as, created_at
        ) VALUES (
          a.tenant_id, v_acc_id, v_row.branch_id, 'opening_balance', v_row.amount_idr, v_acc_bal + v_row.amount_idr,
          false, 'import_opening_fact', v_fact_id, 'openbal:' || v_fact_id::text, a.staff_id, 'owner', v_cutover_ts
        ) RETURNING id INTO v_local_id;

      ELSIF v_row.entity = 'packages' THEN
        v_fact_kind := 'package';
        -- Recheck that the approved (catalog_version_id, catalog_code) is still an active service version in this tenant (r5 P2 #1).
        SELECT ci.id INTO v_cat_item_id
          FROM public.catalog_versions cv
          JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
         WHERE cv.tenant_id = a.tenant_id
           AND cv.id = v_cat_ver_id
           AND upper(btrim(ci.code)) = v_cat_code
           AND cv.state = 'active'
           AND ci.kind = 'service';
        IF v_cat_item_id IS NULL THEN
          RAISE EXCEPTION 'ERR_NOT_FOUND: active catalog service version not found for opening package' USING ERRCODE = 'P0002';
        END IF;

        INSERT INTO public.packages (
          tenant_id, sold_branch_id, patient_id, is_opening, opening_batch_id, opening_historical_used_count,
          item_id, catalog_version_id, price, min_dp, validity_end, state, created_by, created_as, created_at
        ) VALUES (
          a.tenant_id, v_row.branch_id, v_patient_id, true, p_batch_id, v_hist_used,
          v_cat_item_id, v_cat_ver_id, v_row.amount_idr, 1,
          (v_exp_date::timestamp + time '23:59:59') AT TIME ZONE v_branch_tz,
          'active', a.staff_id, 'owner', v_cutover_ts
        ) RETURNING id INTO v_local_id;

        v_base_val := v_row.amount_idr / v_rem_sessions;
        v_rem_mod := v_row.amount_idr % v_rem_sessions;
        FOR v_i IN 1..v_rem_sessions LOOP
          v_sess_val := v_base_val + CASE WHEN v_i <= v_rem_mod THEN 1 ELSE 0 END;
          INSERT INTO public.package_sessions (
            tenant_id, package_id, seq, service_item_id, allocated_value,
            tax_category, tax_basis, vat_base, vat_amount, vat_recognised_amount, state, created_at
          ) VALUES (
            a.tenant_id, v_local_id, v_i::smallint, v_cat_item_id, v_sess_val,
            'non_object', 'opening_import', v_sess_val, 0, 0, 'available', v_cutover_ts
          );
        END LOOP;

      ELSIF v_row.entity = 'booking_dps' THEN
        v_fact_kind := 'booking_dp';
        INSERT INTO public.booking_deposits (
          tenant_id, branch_id, patient_id, is_opening, opening_batch_id,
          method, amount, tax_category, is_pkp_at_receipt, vat_base, vat_amount, vat_recognised_amount,
          cutoff_hours, state, command_key, received_by, received_as, received_at
        ) VALUES (
          a.tenant_id, v_row.branch_id, v_patient_id, true, p_batch_id,
          'transfer', v_row.amount_idr, 'non_object', false, v_row.amount_idr, 0, 0,
          24, 'held', 'opendp:' || v_fact_id::text, a.staff_id, 'owner', v_cutover_ts
        ) RETURNING id INTO v_local_id;

      ELSIF v_row.entity = 'receivables' THEN
        v_fact_kind := 'receivable';
        INSERT INTO public.receivables (
          tenant_id, branch_id, patient_id, is_opening, opening_batch_id,
          amount, collected_amount, written_off_amount, state, command_key, created_by, created_as, created_at
        ) VALUES (
          a.tenant_id, v_row.branch_id, v_patient_id, true, p_batch_id,
          v_row.amount_idr, 0, 0, 'open', 'openar:' || v_fact_id::text, a.staff_id, 'owner', v_cutover_ts
        ) RETURNING id INTO v_local_id;
      ELSE
        RAISE EXCEPTION 'ERR_INVALID_INPUT: unsupported entity' USING ERRCODE = '22023';
      END IF;

      INSERT INTO public.import_opening_facts (
        id, tenant_id, batch_id, fact_kind, entity_id, branch_id, effective_date, amount_idr, created_at
      ) VALUES (
        v_fact_id, a.tenant_id, p_batch_id, v_fact_kind, v_local_id, v_row.branch_id, v_b.cutover_date, v_row.amount_idr, v_now
      );

      INSERT INTO public.domain_events (
        tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload
      ) VALUES (
        a.tenant_id, v_row.branch_id, 'OpeningImportApplied', 'import_opening_fact', v_fact_id,
        a.staff_id, 'owner',
        jsonb_build_object('batch_id', p_batch_id, 'fact_id', v_fact_id, 'fact_kind', v_fact_kind)
      );
      v_facts := v_facts + 1;
    END IF;

    INSERT INTO public.source_id_map (
      tenant_id, source_system, entity, source_key_hash,
      canonical_payload_sha256, local_id, batch_id, state, created_at
    ) VALUES (
      a.tenant_id, v_b.source_system, v_row.entity, v_row.source_key_hash,
      v_row.canonical_payload_sha256, v_local_id, p_batch_id, 'active', v_now
    );

    UPDATE public.import_rows
       SET local_id = v_local_id, applied_state = 'applied'
     WHERE tenant_id = a.tenant_id AND id = v_row.id;
    v_applied := v_applied + 1;
    IF v_had_reversed THEN
      v_reimported := v_reimported + 1;
    END IF;
  END LOOP;

  SELECT count(*)::int INTO v_pending_left FROM public.import_rows
   WHERE tenant_id = a.tenant_id AND batch_id = p_batch_id AND applied_state = 'pending';
  IF v_pending_left <> 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: unapplied rows remain in batch' USING ERRCODE = '22023';
  END IF;

  UPDATE public.import_batches
     SET state = 'applied', applied_by = a.staff_id, applied_at = v_now
   WHERE tenant_id = a.tenant_id AND id = p_batch_id;

  PERFORM public.audit_append('settings_change', 'import_batch', p_batch_id, 'success', 'import_batch_applied');
  RETURN jsonb_build_object(
    'batchId', p_batch_id,
    'state', 'applied',
    'appliedCount', v_applied,
    'replayedCount', v_replayed,
    'reimportedAfterReversalCount', v_reimported,
    'factCount', v_facts
  );
END
$function$;--> statement-breakpoint

-- 0169 body; only the three field rules.
CREATE OR REPLACE FUNCTION public.patient_update(p_patient uuid, p_before jsonb, p_after jsonb, p_reason text, p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  pt public.patients;
  f jsonb := coalesce(p_after, '{}'::jsonb);
  v_tz text;
  v_today date;
  v_birth date;
  v_phone text;
  v_address text;
  v_before jsonb;
  v_after jsonb;
  v_changed text[];
  v_rev integer;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','manager','facility_head','records_officer','fo_cashier','doctor']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not edit patient data' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('data_request') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: patient data cannot be changed now' USING ERRCODE = '42501';
  END IF;
  PERFORM public.real_patient_gate_assert(a.tenant_id);
  IF p_kind IS NULL OR p_kind NOT IN ('change','error_fix') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(f) <> 'object' OR jsonb_typeof(p_before) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: fields must be an object' USING ERRCODE = '22023';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO pt FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient AND NOT p.opening_reversed FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  IF public.patient_is_merged(a.tenant_id, pt.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_merged' USING ERRCODE = '55000';
  END IF;
  v_before := public.patient_edit_fields(pt) || jsonb_build_object('phone',
    (SELECT c.value FROM public.contact_points c WHERE c.tenant_id = pt.tenant_id AND c.patient_id = pt.id AND c.kind = 'phone' AND c.is_primary));
  IF p_before IS DISTINCT FROM v_before THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_changed' USING ERRCODE = '55000';
  END IF;
  -- The same field rules as patient_register (0133); the birth date against the registration branch's clock.
  SELECT timezone INTO v_tz FROM public.branches WHERE tenant_id = pt.tenant_id AND id = pt.registered_branch_id;
  v_today := (clock_timestamp() AT TIME ZONE v_tz)::date;
  BEGIN
    v_birth := (f ->> 'birth_date')::date;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: birth date' USING ERRCODE = '22023';
  END;
  IF v_birth IS NULL OR v_birth < date '1900-01-01' OR v_birth > v_today THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: birth date' USING ERRCODE = '22023';
  END IF;
  v_phone := public.patient_phone_norm(f ->> 'phone');
  IF v_phone IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: phone' USING ERRCODE = '22023';
  END IF;
  v_address := NULLIF(btrim(coalesce(f ->> 'address', '')), '');
  IF f ->> 'sex' IS DISTINCT FROM 'female' AND f ->> 'sex' IS DISTINCT FROM 'male'
     -- b-access-2 (N03): a field nobody was asked for may stay 'belum_diisi'; a field that has an answer never goes back to it.
     OR (coalesce(f ->> 'religion', '') NOT IN ('islam','kristen','katolik','hindu','buddha','konghucu','lainnya')
         AND NOT (f ->> 'religion' IS NOT DISTINCT FROM 'belum_diisi' AND pt.religion = 'belum_diisi'))
     OR (coalesce(f ->> 'education', '') NOT IN ('tidak_sekolah','sd','smp','sma','diploma','s1','s2','s3','lainnya')
         AND NOT (f ->> 'education' IS NOT DISTINCT FROM 'belum_diisi' AND pt.education = 'belum_diisi'))
     OR (coalesce(f ->> 'marital_status', '') NOT IN ('belum_kawin','kawin','cerai_hidup','cerai_mati')
         AND NOT (f ->> 'marital_status' IS NOT DISTINCT FROM 'belum_diisi' AND pt.marital_status = 'belum_diisi'))
     OR length(btrim(coalesce(f ->> 'occupation', ''))) NOT BETWEEN 2 AND 80
     OR length(btrim(coalesce(f ->> 'full_name', ''))) NOT BETWEEN 2 AND 120
     OR length(coalesce(v_address, '')) > 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: required_fields' USING ERRCODE = '22023';
  END IF;
  IF v_birth > (v_today - interval '18 years')::date
     AND NOT EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = pt.tenant_id AND g.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: guardian_required' USING ERRCODE = '22023';
  END IF;
  v_after := jsonb_build_object('full_name', btrim(f ->> 'full_name'), 'birth_date', v_birth, 'sex', f ->> 'sex', 'religion', f ->> 'religion',
                                'occupation', btrim(f ->> 'occupation'), 'education', f ->> 'education', 'marital_status', f ->> 'marital_status',
                                'address', v_address, 'phone', v_phone);
  SELECT coalesce(array_agg(k ORDER BY k), '{}') INTO v_changed FROM jsonb_object_keys(v_after) k WHERE v_after -> k IS DISTINCT FROM v_before -> k;
  IF cardinality(v_changed) = 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: no_change' USING ERRCODE = '22023';
  END IF;
  -- Pasal 30(7): a field input more than 2x24 h ago (its last revision, else registration) changes only with the records officer
  -- or the facility head acting (they perform it): always for an identity field, whatever the kind; for any other field when
  -- the edit fixes a wrong input. A real-world change of a contact or other demographic field stays direct.
  IF a.role NOT IN ('records_officer','facility_head') THEN
    IF EXISTS (SELECT 1 FROM unnest(v_changed) k
                WHERE k IN ('full_name','birth_date','sex')
                  AND greatest(pt.created_at, (SELECT max(r.created_at) FROM public.patient_revisions r
                                                WHERE r.tenant_id = pt.tenant_id AND r.patient_id = pt.id AND k = ANY (r.changed))) < clock_timestamp() - interval '48 hours') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: late_identity_needs_records_officer' USING ERRCODE = '42501';
    END IF;
    IF p_kind = 'error_fix' AND EXISTS (
         SELECT 1 FROM unnest(v_changed) k
          WHERE greatest(pt.created_at, (SELECT max(r.created_at) FROM public.patient_revisions r
                                          WHERE r.tenant_id = pt.tenant_id AND r.patient_id = pt.id AND k = ANY (r.changed))) < clock_timestamp() - interval '48 hours') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: late_admin_fix_needs_records_officer' USING ERRCODE = '42501';
    END IF;
  END IF;
  SELECT coalesce(max(r.revision), 0) + 1 INTO v_rev FROM public.patient_revisions r WHERE r.tenant_id = pt.tenant_id AND r.patient_id = pt.id;
  INSERT INTO public.patient_revisions (tenant_id, patient_id, revision, changed, before, after, reason, created_by, created_as, kind)
  VALUES (pt.tenant_id, pt.id, v_rev, v_changed, v_before, v_after, btrim(p_reason), a.staff_id, a.role, p_kind);
  IF v_after - 'phone' IS DISTINCT FROM v_before - 'phone' THEN
    UPDATE public.patients
       SET full_name = v_after ->> 'full_name', birth_date = v_birth, sex = v_after ->> 'sex', religion = v_after ->> 'religion',
           occupation = v_after ->> 'occupation', education = v_after ->> 'education', marital_status = v_after ->> 'marital_status', address = v_address
     WHERE tenant_id = pt.tenant_id AND id = pt.id;
  END IF;
  IF 'phone' = ANY (v_changed) THEN
    UPDATE public.contact_points SET is_primary = false
     WHERE tenant_id = pt.tenant_id AND patient_id = pt.id AND kind = 'phone' AND is_primary;
    INSERT INTO public.contact_points (tenant_id, patient_id, kind, value, is_primary) VALUES (pt.tenant_id, pt.id, 'phone', v_phone, true);
  END IF;
  PERFORM public.audit_append('settings_change', 'patient', pt.id, 'success', 'patient_updated');
  RETURN jsonb_build_object('revision', v_rev, 'changed', to_jsonb(v_changed));
END
$function$;--> statement-breakpoint

-- 3. A caller: name, phone, birth date and sex (owner question 12; changes PR-5). Everything else is asked at the first visit: the patient
-- stands as online_pending, so Lengkapi NIK and Ubah Data complete it. Under 18: the full form with the guardian. Same duplicate step as
-- patient_register.
CREATE FUNCTION public.patient_register_caller(p jsonb, p_decision text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  f jsonb := coalesce(p, '{}'::jsonb);
  v_branch uuid;
  v_tz text;
  v_today date;
  v_birth date;
  v_name text;
  v_phone text;
  v_ids uuid[];
  v_seq bigint;
  v_id uuid := public.uuid_generate_v7();
  v_mrn text;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not register patients' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('new_booking') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant does not take new patients now' USING ERRCODE = '42501';
  END IF;
  PERFORM public.real_patient_gate_assert(a.tenant_id);
  IF jsonb_typeof(f) <> 'object' OR (p_decision IS NOT NULL AND p_decision <> 'new') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: fields' USING ERRCODE = '22023';
  END IF;
  -- The branch of the appointment: the active one, else the chosen one (central CS on Semua Cabang).
  IF coalesce(f ->> 'branch_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  v_branch := (f ->> 'branch_id')::uuid;
  SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch;
  IF v_tz IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  IF a.branch_id IS NOT NULL AND v_branch <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: registration for another branch' USING ERRCODE = '42501';
  END IF;
  v_today := (clock_timestamp() AT TIME ZONE v_tz)::date;
  v_name := btrim(coalesce(f ->> 'full_name', ''));
  IF length(v_name) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: name' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_birth := (f ->> 'birth_date')::date;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    v_birth := NULL;
  END;
  IF v_birth IS NULL OR v_birth < date '1900-01-01' OR v_birth > v_today THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: birth date' USING ERRCODE = '22023';
  END IF;
  IF v_birth > (v_today - interval '18 years')::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: minor_full_form' USING ERRCODE = '22023';
  END IF;
  IF f ->> 'sex' IS DISTINCT FROM 'female' AND f ->> 'sex' IS DISTINCT FROM 'male' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: sex' USING ERRCODE = '22023';
  END IF;
  v_phone := public.patient_phone_norm(f ->> 'phone');
  IF v_phone IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: phone' USING ERRCODE = '22023';
  END IF;
  IF p_decision IS NULL THEN
    SELECT array_agg(m.id) INTO v_ids FROM (
      SELECT x.id FROM public.patients x
       WHERE x.tenant_id = a.tenant_id
         AND (EXISTS (SELECT 1 FROM public.contact_points c WHERE c.tenant_id = x.tenant_id AND c.patient_id = x.id AND c.kind = 'phone' AND c.value = v_phone)
              OR (lower(btrim(x.full_name)) = lower(v_name) AND x.birth_date = v_birth))
       ORDER BY x.full_name, x.mrn LIMIT 20) m;
    IF v_ids IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'code', 'duplicate_decision_required', 'matches', public.patient_match_rows(a.tenant_id, v_ids));
    END IF;
  END IF;
  INSERT INTO public.patient_mrn_counters (tenant_id, last_seq) VALUES (a.tenant_id, 1)
    ON CONFLICT (tenant_id) DO UPDATE SET last_seq = public.patient_mrn_counters.last_seq + 1
    RETURNING last_seq INTO v_seq;
  v_mrn := 'RM-' || lpad(v_seq::text, 6, '0');
  INSERT INTO public.patients (id, tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status,
                               registered_branch_id, created_by, created_as)
  VALUES (v_id, a.tenant_id, v_mrn, v_name, v_birth, f ->> 'sex', 'online_pending', 'Pendaftaran awal lewat telepon, lengkapi identitas saat datang',
          'belum_diisi', 'Belum diisi', 'belum_diisi', 'belum_diisi', v_branch, a.staff_id, a.role);
  INSERT INTO public.contact_points (tenant_id, patient_id, kind, value, is_primary) VALUES (a.tenant_id, v_id, 'phone', v_phone, true);
  PERFORM public.audit_append('settings_change', 'patient', v_id, 'success', 'patient_registered_caller');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v_branch, 'PatientRegistered', 'patient', v_id, jsonb_build_object('patient_id', v_id, 'branch_id', v_branch));
  RETURN jsonb_build_object('ok', true, 'patient_id', v_id, 'mrn', v_mrn);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_register_caller(jsonb, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_register_caller(jsonb, text) TO clinic_app;--> statement-breakpoint

-- 4. May this clinic register patients now? Asked by Pendaftaran Pasien before it shows the form (N03): 'open', 'not_live' (the clinic has not
-- started, ARCH-10) or 'suspended'. The same two rules as patient_register; which condition is missing stays with Owner and Admin Pusat.
CREATE FUNCTION public.patient_registration_state() RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not register patients' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('new_booking') THEN
    RETURN 'suspended';
  END IF;
  RETURN CASE WHEN public.residency_is_production() AND cardinality(public.real_patient_gate(a.tenant_id)) > 0 THEN 'not_live' ELSE 'open' END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_registration_state() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_registration_state() TO clinic_app;--> statement-breakpoint

-- 5. "Sudah dibayar, belum dikerjakan" on the patient profile: services billed and paid whose treatment has not started, over all visits of the
-- patient, counted as the treatment gate counts them (treatment_visit_units, line_units_left), so a refund or a treatment at a later visit takes
-- it off. Package sessions are not here (they stand under Paket & Saldo). No amount: this is a list of work, not a new rule about the money.
-- Read by the cashier's readers; front office and manager see what was paid at their active branch.
CREATE FUNCTION public.patient_paid_not_done(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  g uuid[];
  s record;
  w record;
  u record;
  v_left numeric;
  v_out jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO a FROM public.kasir_reader(NULL);
  IF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient AND NOT p.opening_reversed) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  g := public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient));
  -- Billed at the visit.
  FOR s IN
    SELECT l.item_id, (array_agg(cv.name ORDER BY i.issued_at DESC, l.id))[1] AS name, max(i.issued_at) AS paid_on, (array_agg(b.name ORDER BY i.issued_at DESC, l.id))[1] AS branch
      FROM public.invoices i
      JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
      JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id AND ci.kind = 'service'
      JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id AND cv.category IS DISTINCT FROM 'consultation'
      JOIN public.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id
     WHERE i.tenant_id = a.tenant_id AND i.patient_id = ANY (g) AND i.state = 'issued' AND NOT i.consultation AND i.visit_id IS NOT NULL
       AND l.plan_item_id IS NULL AND l.substitution_id IS NULL AND (a.branch_id IS NULL OR i.branch_id = a.branch_id)
     GROUP BY l.item_id
  LOOP
    v_left := 0;
    FOR w IN SELECT v.id FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.patient_id = ANY (g) LOOP
      SELECT * INTO u FROM public.treatment_visit_units(a.tenant_id, w.id, ARRAY[s.item_id]);
      v_left := v_left + greatest(0, public.line_units_left(a.tenant_id, u.paid_lines, greatest(0, u.taken - u.unpaid), 'infinity', false)) - greatest(0, u.taken_new - u.billed);
    END LOOP;
    IF v_left > 0 THEN
      v_out := v_out || jsonb_build_object('name', s.name, 'quantity', v_left, 'at', s.paid_on, 'branch', s.branch);
    END IF;
  END LOOP;
  -- An added or replaced treatment with its own line.
  FOR s IN
    SELECT l.id, l.plan_item_id, cv.name, i.issued_at, i.visit_id, b.name AS branch
      FROM public.invoices i
      JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.plan_item_id IS NOT NULL
      JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
      JOIN public.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id
     WHERE i.tenant_id = a.tenant_id AND i.patient_id = ANY (g) AND i.state = 'issued' AND (a.branch_id IS NULL OR i.branch_id = a.branch_id)
       AND l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id) <= 0
       AND public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false) > 0
       AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e
                        WHERE e.tenant_id = l.tenant_id AND (public.treatment_own_line(e.tenant_id, e.visit_id, e.plan_item_id)).id = l.id
                          AND e.visit_id IN (SELECT v.id FROM public.visits v WHERE v.tenant_id = l.tenant_id AND v.patient_id = ANY (g)))
     ORDER BY i.issued_at DESC, l.id
  LOOP
    v_out := v_out || jsonb_build_object('name', s.name, 'quantity', 1, 'at', s.issued_at, 'branch', s.branch);
  END LOOP;
  RETURN v_out;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_paid_not_done(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_paid_not_done(uuid) TO clinic_app;
