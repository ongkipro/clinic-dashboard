-- Wave 37 (orang-pasien): Guardian ("Wali") add, correct and end on the patient profile.
-- Replaces the guardian-edits deferral of DEC-164. History stays: correcting ends the old row
-- (ended_at) and inserts a new one; ending sets ended_at. Every write leaves a patient_revisions
-- row and an audit row. Only active guardians (ended_at IS NULL) count for reads and checks,
-- except contact_clearing_scope (a former guardian's number is still patient data).

ALTER TABLE public.guardians ADD COLUMN ended_at timestamptz;--> statement-breakpoint

-- Latest body: 0172_patient_identity_completion.sql, plus the guardians ended_at branch.
CREATE OR REPLACE FUNCTION public.patients_rows_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'patients' AND TG_OP = 'UPDATE' THEN
    IF OLD.opening_batch_id IS NOT NULL
       AND NOT OLD.opening_reversed
       AND NEW.opening_reversed
       AND (NEW.id, NEW.tenant_id, NEW.mrn, NEW.full_name, NEW.birth_date, NEW.sex, NEW.identity_type, NEW.identity_enc,
            NEW.identity_bidx, NEW.no_identity_reason, NEW.religion, NEW.occupation, NEW.education, NEW.marital_status,
            NEW.address, NEW.ihs_patient_id, NEW.registered_branch_id, NEW.opening_batch_id, NEW.created_by, NEW.created_as, NEW.created_at)
           IS NOT DISTINCT FROM
           (OLD.id, OLD.tenant_id, OLD.mrn, OLD.full_name, OLD.birth_date, OLD.sex, OLD.identity_type, OLD.identity_enc,
            OLD.identity_bidx, OLD.no_identity_reason, OLD.religion, OLD.occupation, OLD.education, OLD.marital_status,
            OLD.address, OLD.ihs_patient_id, OLD.registered_branch_id, OLD.opening_batch_id, OLD.created_by, OLD.created_as, OLD.created_at) THEN
      RETURN NEW;
    END IF;
    -- HYG-AUDIT-22 patient_update: demographic columns only, recorded OLD -> NEW by a revision of this transaction.
    IF (NEW.id, NEW.tenant_id, NEW.mrn, NEW.identity_type, NEW.identity_enc, NEW.identity_bidx, NEW.no_identity_reason, NEW.ihs_patient_id,
        NEW.registered_branch_id, NEW.opening_batch_id, NEW.opening_reversed, NEW.created_by, NEW.created_as, NEW.created_at)
       IS NOT DISTINCT FROM
       (OLD.id, OLD.tenant_id, OLD.mrn, OLD.identity_type, OLD.identity_enc, OLD.identity_bidx, OLD.no_identity_reason, OLD.ihs_patient_id,
        OLD.registered_branch_id, OLD.opening_batch_id, OLD.opening_reversed, OLD.created_by, OLD.created_as, OLD.created_at)
       AND EXISTS (SELECT 1 FROM public.patient_revisions r
                    WHERE r.tenant_id = OLD.tenant_id AND r.patient_id = OLD.id AND r.txid = txid_current()
                      AND r.before - 'phone' = public.patient_edit_fields(OLD) AND r.after - 'phone' = public.patient_edit_fields(NEW)) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'patients' AND TG_OP = 'UPDATE' THEN
    -- HYG-AUDIT-57 patient_identity_correct: only the sealed NIK and its blind index change (a NIK stays a NIK), recorded
    -- OLD -> NEW (sealed values) by an identity_number revision of this transaction; every other column unchanged.
    IF OLD.identity_type = 'nik' AND NEW.identity_type = 'nik' AND NEW.identity_enc IS NOT NULL AND NEW.identity_bidx IS NOT NULL
       AND NEW.identity_bidx IS DISTINCT FROM OLD.identity_bidx
       AND to_jsonb(NEW) - 'identity_enc' - 'identity_bidx' = to_jsonb(OLD) - 'identity_enc' - 'identity_bidx'
       AND EXISTS (SELECT 1 FROM public.patient_revisions r
                    WHERE r.tenant_id = OLD.tenant_id AND r.patient_id = OLD.id AND r.txid = txid_current()
                      AND r.changed = ARRAY['identity_number']
                      AND r.before ->> 'identity_enc' = OLD.identity_enc AND r.after ->> 'identity_enc' = NEW.identity_enc) THEN
      RETURN NEW;
    END IF;
    -- HYG-AUDIT-28 patient_identity_correct (completion): a patient without a number (online booking, opening import, newborn via
    -- guardian) becomes a NIK patient: identity_type -> 'nik', the sealed NIK and its index set, no_identity_reason cleared, recorded
    -- by an identity_type + identity_number revision of this transaction; every other column unchanged. Never the reverse.
    IF OLD.identity_type IN ('online_pending','opening_import','newborn_via_guardian') AND NEW.identity_type = 'nik'
       AND OLD.identity_enc IS NULL AND NEW.identity_enc IS NOT NULL AND NEW.identity_bidx IS NOT NULL AND NEW.no_identity_reason IS NULL
       AND to_jsonb(NEW) - 'identity_type' - 'identity_enc' - 'identity_bidx' - 'no_identity_reason'
         = to_jsonb(OLD) - 'identity_type' - 'identity_enc' - 'identity_bidx' - 'no_identity_reason'
       AND EXISTS (SELECT 1 FROM public.patient_revisions r
                    WHERE r.tenant_id = OLD.tenant_id AND r.patient_id = OLD.id AND r.txid = txid_current()
                      AND r.changed = ARRAY['identity_type','identity_number']
                      AND r.before ->> 'identity_type' = OLD.identity_type AND r.before ->> 'identity_enc' IS NULL
                      AND r.before ->> 'no_identity_reason' IS NOT DISTINCT FROM OLD.no_identity_reason
                      AND r.after ->> 'identity_type' = 'nik' AND r.after ->> 'identity_enc' = NEW.identity_enc) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'contact_points' AND TG_OP = 'UPDATE' THEN
    -- HYG-AUDIT-22 patient_update: the old primary phone becomes non-primary history, nothing else changes.
    IF OLD.is_primary AND NOT NEW.is_primary
       AND (NEW.id, NEW.tenant_id, NEW.patient_id, NEW.kind, NEW.value, NEW.created_at)
           IS NOT DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.patient_id, OLD.kind, OLD.value, OLD.created_at)
       AND EXISTS (SELECT 1 FROM public.patient_revisions r
                    WHERE r.tenant_id = OLD.tenant_id AND r.patient_id = OLD.patient_id AND r.txid = txid_current()
                      AND r.before ->> 'phone' = OLD.value AND r.after ->> 'phone' IS DISTINCT FROM OLD.value) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'guardians' AND TG_OP = 'UPDATE' THEN
    IF OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL AND to_jsonb(NEW) - 'ended_at' = to_jsonb(OLD) - 'ended_at'
       AND EXISTS (SELECT 1 FROM public.patient_revisions r WHERE r.tenant_id = OLD.tenant_id AND r.txid = txid_current()
                    AND r.changed = ARRAY['guardian'] AND r.before ->> 'id' = OLD.id::text) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'patient records are never deleted or rewritten here' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patients_rows_guard() FROM PUBLIC;--> statement-breakpoint

-- Add (p_guardian NULL, p_fields object), correct (both), or end (p_guardian, p_fields NULL) a guardian.
CREATE FUNCTION public.patient_guardian_write(p_patient uuid, p_guardian uuid, p_fields jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  pt public.patients;
  g public.guardians;
  v_cluster uuid[];
  v_name text;
  v_relation text;
  v_phone_raw text;
  v_phone text;
  v_doc text;
  v_reason text;
  v_tz text;
  v_today date;
  v_rev integer;
  v_new_id uuid;
  v_before jsonb;
  v_after jsonb;
  v_audit text;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','manager','facility_head','records_officer','fo_cashier','doctor']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not edit patient data' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('data_request') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: patient data cannot be changed now' USING ERRCODE = '42501';
  END IF;
  PERFORM public.real_patient_gate_assert(a.tenant_id);
  SELECT * INTO pt FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient AND NOT p.opening_reversed FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  IF public.patient_is_merged(a.tenant_id, pt.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_merged' USING ERRCODE = '55000';
  END IF;
  IF p_guardian IS NULL AND p_fields IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: fields' USING ERRCODE = '22023';
  END IF;
  v_cluster := public.patient_cluster(pt.tenant_id, pt.id);
  IF p_guardian IS NOT NULL THEN
    SELECT * INTO g FROM public.guardians x
     WHERE x.tenant_id = pt.tenant_id AND x.id = p_guardian AND x.patient_id = ANY (v_cluster)
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: guardian not found' USING ERRCODE = 'P0002';
    END IF;
    IF g.ended_at IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: guardian_changed' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF p_fields IS NOT NULL THEN
    IF jsonb_typeof(p_fields) <> 'object' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: fields' USING ERRCODE = '22023';
    END IF;
    v_name := btrim(coalesce(p_fields ->> 'name', ''));
    IF length(v_name) NOT BETWEEN 2 AND 120 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: guardian_name' USING ERRCODE = '22023';
    END IF;
    v_relation := coalesce(p_fields ->> 'relation', '');
    IF v_relation NOT IN ('ayah','ibu','wali','lainnya') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: guardian_relation' USING ERRCODE = '22023';
    END IF;
    v_phone_raw := btrim(coalesce(p_fields ->> 'phone', ''));
    IF v_phone_raw = '' THEN
      v_phone := NULL;
    ELSE
      v_phone := public.patient_phone_norm(v_phone_raw);
      IF v_phone IS NULL THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: guardian_phone' USING ERRCODE = '22023';
      END IF;
    END IF;
    v_doc := NULLIF(btrim(coalesce(p_fields ->> 'document', '')), '');
    IF v_doc IS NOT NULL AND v_doc NOT IN ('ktp','kartu_keluarga','akta_lahir','penetapan_wali') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: guardian_document' USING ERRCODE = '22023';
    END IF;
    IF p_guardian IS NOT NULL
       AND v_name = g.guardian_name
       AND v_relation = g.relation
       AND v_phone IS NOT DISTINCT FROM g.phone
       AND v_doc IS NOT DISTINCT FROM g.document_seen THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: no_change' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.guardians x
       WHERE x.tenant_id = pt.tenant_id
         AND x.patient_id = ANY (v_cluster)
         AND x.ended_at IS NULL
         AND (p_guardian IS NULL OR x.id <> p_guardian)
         AND lower(btrim(x.guardian_name)) = lower(v_name)
         AND x.relation = v_relation
    ) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: guardian_exists' USING ERRCODE = '55000';
    END IF;
    v_new_id := public.uuid_generate_v7();
    v_reason := CASE WHEN p_guardian IS NULL THEN 'Wali ditambahkan' ELSE 'Data wali dibetulkan' END;
    v_after := jsonb_build_object('id', v_new_id, 'name', v_name, 'relation', v_relation, 'phone', v_phone, 'document', v_doc);
    v_audit := CASE WHEN p_guardian IS NULL THEN 'patient_guardian_added' ELSE 'patient_guardian_corrected' END;
  ELSE
    v_reason := btrim(coalesce(p_reason, ''));
    IF length(v_reason) NOT BETWEEN 3 AND 300 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
    END IF;
    SELECT timezone INTO v_tz FROM public.branches WHERE tenant_id = pt.tenant_id AND id = pt.registered_branch_id;
    v_today := (clock_timestamp() AT TIME ZONE v_tz)::date;
    IF pt.birth_date > (v_today - interval '18 years')::date
       AND NOT EXISTS (
         SELECT 1 FROM public.guardians x
          WHERE x.tenant_id = pt.tenant_id
            AND x.patient_id = ANY (v_cluster)
            AND x.ended_at IS NULL
            AND x.id <> p_guardian
       ) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: guardian_required' USING ERRCODE = '22023';
    END IF;
    v_new_id := NULL;
    v_after := '{}'::jsonb;
    v_audit := 'patient_guardian_ended';
  END IF;
  v_before := CASE WHEN p_guardian IS NULL THEN '{}'::jsonb
                   ELSE jsonb_build_object('id', g.id, 'name', g.guardian_name, 'relation', g.relation, 'phone', g.phone, 'document', g.document_seen) END;
  SELECT coalesce(max(r.revision), 0) + 1 INTO v_rev FROM public.patient_revisions r WHERE r.tenant_id = pt.tenant_id AND r.patient_id = pt.id;
  INSERT INTO public.patient_revisions (tenant_id, patient_id, revision, changed, before, after, reason, created_by, created_as, kind)
  VALUES (pt.tenant_id, pt.id, v_rev, ARRAY['guardian'], v_before, v_after, v_reason, a.staff_id, a.role, 'change');
  IF p_guardian IS NOT NULL THEN
    UPDATE public.guardians SET ended_at = clock_timestamp()
     WHERE tenant_id = pt.tenant_id AND id = g.id;
  END IF;
  IF p_fields IS NOT NULL THEN
    INSERT INTO public.guardians (id, tenant_id, patient_id, guardian_name, relation, phone, guardian_patient_id, document_seen)
    VALUES (v_new_id, pt.tenant_id, CASE WHEN p_guardian IS NULL THEN pt.id ELSE g.patient_id END,
            v_name, v_relation, v_phone, CASE WHEN p_guardian IS NULL THEN NULL ELSE g.guardian_patient_id END, v_doc);
  END IF;
  PERFORM public.audit_append('settings_change', 'patient', pt.id, 'success', v_audit);
  RETURN jsonb_build_object('guardian_id', v_new_id, 'revision', v_rev);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_guardian_write(uuid, uuid, jsonb, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_guardian_write(uuid, uuid, jsonb, text) TO clinic_app;--> statement-breakpoint

-- Latest body: 0243_promo_rules.sql. Adds guardian id and filters active guardians only.
CREATE OR REPLACE FUNCTION public.patient_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  r jsonb;
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','facility_head','records_officer','fo_cashier','central_cs','bc','doctor','nurse','therapist','pharmacist','finance']) THEN
    PERFORM public.audit_append('access_denied', 'patient', p_id, 'denied', 'role_forbidden');
    RETURN NULL;
  END IF;
  v_id := public.patient_canonical(a.tenant_id, p_id); -- T-042: a merged duplicate opens its survivor
  SELECT jsonb_build_object('id', p.id, 'merged_into', CASE WHEN v_id <> p_id THEN v_id END, 'mrn', p.mrn, 'full_name', p.full_name, 'birth_date', p.birth_date, 'sex', p.sex,
                            'identity_type', p.identity_type, 'religion', p.religion, 'occupation', p.occupation, 'education', p.education,
                            'marital_status', p.marital_status, 'address', p.address, 'registered_branch_id', p.registered_branch_id,
                            'created_at', p.created_at,
                            'phone', (SELECT c.value FROM public.contact_points c WHERE c.tenant_id = p.tenant_id AND c.patient_id = p.id AND c.kind = 'phone' AND c.is_primary),
                            'guardians', coalesce((SELECT jsonb_agg(jsonb_build_object('id', g.id, 'name', g.guardian_name, 'relation', g.relation, 'phone', g.phone, 'document', g.document_seen) ORDER BY g.created_at)
                                                    FROM public.guardians g WHERE g.tenant_id = p.tenant_id AND g.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND g.ended_at IS NULL), '[]'::jsonb))
    INTO r FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = v_id;
  IF r IS NULL THEN
    PERFORM public.audit_append('access_denied', 'patient', p_id, 'denied', 'patient_not_found');
  END IF;
  RETURN r;
END
$$;--> statement-breakpoint

-- Latest body: 0226_patient_data_state.sql. Under-18 check counts active guardians only.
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
     AND NOT EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = pt.tenant_id AND g.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id)) AND g.ended_at IS NULL) THEN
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

-- Latest body: 0584_guardian_filter_control_due.sql. Guardian reads and filter count active guardians only.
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
                                WHERE g.tenant_id = p.tenant_id AND g.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND g.ended_at IS NULL ORDER BY g.created_at DESC, g.id DESC LIMIT 1)) ELSE '{}'::jsonb END AS r
      FROM public.patients p
      JOIN public.branches rb ON rb.tenant_id = p.tenant_id AND rb.id = p.registered_branch_id
     WHERE p.tenant_id = a.tenant_id AND NOT public.patient_is_merged(p.tenant_id, p.id) -- T-042: survivors only, matched over the cluster
       AND (NOT v_guardian OR EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = p.tenant_id AND g.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND g.ended_at IS NULL))
       AND (q = '' OR v_guardian AND EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = p.tenant_id AND g.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND g.ended_at IS NULL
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

-- Latest body: 0335_consent_switch_doctor.sql. Active guardians only, of the merged records too (as patient_get).
CREATE OR REPLACE FUNCTION public.procedure_consent_text(p_visit uuid, p_plan uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.consent_actor(false);
  tg record := public.consent_target(a, p_visit, p_plan);
  c public.care_plans := tg.c;
  v public.visits := tg.v;
  s record := public.consent_sheet(v, c.id);
  v_text text := s.body;
BEGIN
  PERFORM public.audit_append('clinical_read', 'care_plan', c.id, 'success', 'consent_text_viewed');
  RETURN jsonb_build_object('rule', s.rule, 'base_hash', s.base_hash, 'explained', CASE WHEN (s.x).id IS NOT NULL THEN jsonb_build_object('at', (s.x).explained_at, 'mine', (s.x).explained_by = a.staff_id,
      'by', (SELECT d.display_name FROM public.staff d WHERE d.tenant_id = c.tenant_id AND d.id = (s.x).explained_by)) END,
    -- 0335: whether the signature taken by this reader counts as witnessed (the rule of procedure_consent_capture, 0276)
    'witness', (s.x).id IS NOT NULL AND (s.x).explained_by <> a.staff_id AND public.credential_valid(a.staff_id, a.branch_id, clock_timestamp()),
    'guardians', CASE WHEN s.rule THEN (SELECT jsonb_agg(jsonb_build_object('name', g.guardian_name, 'document', g.document_seen)) FROM public.guardians g
        WHERE g.tenant_id = c.tenant_id AND g.patient_id = ANY (public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, c.patient_id))) AND g.document_seen IS NOT NULL AND g.ended_at IS NULL) END,
    'can_explain', a.role = 'doctor' AND public.credential_valid(a.staff_id, a.branch_id, clock_timestamp()), 'text', v_text, 'content_hash', encode(sha256(convert_to(v_text, 'UTF8')), 'hex'),
    'terms_changed', coalesce((SELECT public.consent_terms_changed(k) FROM public.procedure_consents k WHERE k.tenant_id = c.tenant_id AND k.plan_id = c.id AND k.state = 'active'), false),
    'items', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('plan_item_id', t.id, 'stage', t.stage, 'catalog_version_id', t.catalog_version_id,
               'name', cv.name, 'qty', t.qty, 'dose_micro', t.dose_micro, 'dose_unit', t.dose_unit,
               'risky', public.consent_item_risky(t), 'scope', coalesce((s.x).scopes ->> t.id::text, (SELECT ci.scope FROM public.procedure_consents k JOIN public.procedure_consent_items ci ON ci.tenant_id = k.tenant_id AND ci.consent_id = k.id
                  WHERE k.tenant_id = t.tenant_id AND k.plan_id = t.plan_id AND k.state = 'active' AND ci.plan_item_id = t.id LIMIT 1)))) ORDER BY t.stage, t.catalog_version_id, t.id)
               FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
              WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id)), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- Latest body: 0411_privacy_review_repairs.sql. Active guardians only, of the merged records too (as procedure_consent_text).
CREATE OR REPLACE FUNCTION public.procedure_consent_capture(p_visit uuid, p_plan uuid, p jsonb, p_signature bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.consent_actor(true);
  tg record := public.consent_target(a, p_visit, p_plan);
  v public.visits := tg.v;
  e public.examinations := tg.e;
  c public.care_plans := tg.c;
  pt public.patients;
  v_today date;
  v_text text;
  v_prev public.procedure_consents;
  v_id uuid;
  v_guardian boolean;
  v_more text;
  s record;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'signer' - 'guardian_name' - 'guardian_relation' - 'guardian_text' - 'expected_hash' <> '{}'::jsonb
     OR coalesce(p ->> 'signer', '') NOT IN ('patient','guardian') OR coalesce(p ->> 'expected_hash', '') !~ '^[0-9a-f]{64}$'
     OR (p ->> 'signer' = 'guardian') <> (p ? 'guardian_name' AND p ? 'guardian_relation')
     OR p ? 'guardian_name' AND length(btrim(coalesce(p ->> 'guardian_name', ''))) NOT BETWEEN 2 AND 120
     OR p ? 'guardian_relation' AND coalesce(p ->> 'guardian_relation', '') NOT IN ('ayah','ibu','wali','lainnya') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: consent' USING ERRCODE = '22023';
  END IF;
  IF p_signature IS NULL OR octet_length(p_signature) NOT BETWEEN 68 AND 204800
     OR substring(p_signature FROM 1 FOR 8) <> '\x89504e470d0a1a0a'::bytea OR substring(p_signature FROM 13 FOR 4) <> '\x49484452'::bytea THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: signature' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: empty_plan' USING ERRCODE = '22023';
  END IF;
  -- The guardian rule on the branch-local date (DEC-050).
  SELECT * INTO pt FROM public.patients WHERE tenant_id = v.tenant_id AND id = public.patient_canonical(v.tenant_id, v.patient_id);
  SELECT (clock_timestamp() AT TIME ZONE b.timezone)::date INTO v_today FROM public.branches b WHERE b.tenant_id = v.tenant_id AND b.id = v.branch_id;
  v_guardian := p ->> 'signer' = 'guardian';
  IF NOT v_guardian AND (pt.birth_date > (v_today - interval '18 years')::date OR pt.identity_type = 'newborn_via_guardian') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: guardian_required' USING ERRCODE = '22023';
  END IF;
  -- The text signed is the text shown: a plan changed since is refused.
  s := public.consent_sheet(v, c.id);
  -- 0271: a risky treatment is signed for after a doctor has confirmed the explanation (from the date the facility head set).
  IF s.rule AND (s.x).id IS NULL AND EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
       AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id) AND public.consent_item_risky(t)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_explained' USING ERRCODE = '55000';
  END IF;
  v_text := s.body;
  IF encode(sha256(convert_to(v_text, 'UTF8')), 'hex') <> p ->> 'expected_hash' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: plan_changed' USING ERRCODE = '55000';
  END IF;
  -- 0335: a parent or guardian signs one more paragraph (UU 17/2023 Pasal 293), shown above the signature; part of the stored text and its hash.
  IF s.rule AND v_guardian AND (pt.birth_date > (v_today - interval '18 years')::date OR pt.identity_type = 'newborn_via_guardian') THEN
    v_more := public.consent_guardian_text(btrim(p ->> 'guardian_name'), p ->> 'guardian_relation', pt.full_name,
      (SELECT g.document_seen FROM public.guardians g WHERE g.tenant_id = v.tenant_id AND g.patient_id = ANY (public.patient_cluster(v.tenant_id, pt.id)) AND g.document_seen IS NOT NULL AND g.ended_at IS NULL
          AND lower(btrim(g.guardian_name)) = lower(btrim(p ->> 'guardian_name')) ORDER BY g.document_seen LIMIT 1));
    v_text := v_text || E'\n\n' || v_more;
  END IF;
  -- The paragraph signed is the paragraph shown; the previous image does not send it.
  IF p ? 'guardian_text' AND (p ->> 'guardian_text') IS DISTINCT FROM coalesce(v_more, '') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: plan_changed' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO v_prev FROM public.procedure_consents x WHERE x.tenant_id = c.tenant_id AND x.plan_id = c.id AND x.state = 'active' FOR UPDATE;
  v_id := public.uuid_generate_v7();
  IF v_prev.id IS NOT NULL THEN
    UPDATE public.procedure_consents SET state = 'superseded', superseded_at = clock_timestamp(), superseded_by_id = v_id
     WHERE tenant_id = v_prev.tenant_id AND id = v_prev.id;
  END IF;
  INSERT INTO public.procedure_consents (id, tenant_id, branch_id, patient_id, visit_id, examination_id, plan_id, version, signer, guardian_name, guardian_relation,
                                         captured_by, captured_as, consent_text, content_hash, signature_png, signature_sha256, signature_size, explanation_id, witnessed)
  VALUES (v_id, v.tenant_id, v.branch_id, pt.id, v.id, e.id, c.id,
          coalesce((SELECT max(version) FROM public.procedure_consents x WHERE x.tenant_id = c.tenant_id AND x.plan_id = c.id), 0) + 1,
          p ->> 'signer', CASE WHEN v_guardian THEN btrim(p ->> 'guardian_name') END, CASE WHEN v_guardian THEN p ->> 'guardian_relation' END,
          a.staff_id, a.role, v_text, encode(sha256(convert_to(v_text, 'UTF8')), 'hex'),
          p_signature, encode(sha256(p_signature), 'hex'), octet_length(p_signature), (s.x).id,
          -- Pasal 9: a health worker beside who explained, with a licence valid here now (CLINICAL-24).
          (s.x).id IS NOT NULL AND (s.x).explained_by <> a.staff_id AND public.credential_valid(a.staff_id, a.branch_id, clock_timestamp()));
  INSERT INTO public.procedure_consent_items (tenant_id, branch_id, consent_id, plan_item_id, stage, catalog_version_id, qty, dose_micro, dose_unit, scope, estimated_cost)
  SELECT v.tenant_id, v.branch_id, v_id, t.id, t.stage, t.catalog_version_id, t.qty, t.dose_micro, t.dose_unit,
         (s.x).scopes ->> t.id::text, CASE WHEN s.rule THEN (public.consent_item_cost(t.tenant_id, v.branch_id, t)).cost END
    FROM public.plan_items t WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id);
  UPDATE public.visits SET consent = 'done' WHERE tenant_id = v.tenant_id AND id = v.id AND closed_at IS NULL AND consent <> 'done';
  PERFORM public.audit_append('sign', 'procedure_consent', v_id, 'success', 'consent_recorded');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v.branch_id, 'ConsentRecorded', 'procedure_consent', v_id,
          jsonb_strip_nulls(jsonb_build_object('consent_id', v_id, 'visit_id', v.id, 'plan_id', c.id, 'branch_id', v.branch_id,
                                               'superseded_id', v_prev.id, 'signer', p ->> 'signer')));
  RETURN v_id;
END
$$;--> statement-breakpoint

-- Latest body: 0342_patient_vouchers.sql. Plain SQL, not SECURITY DEFINER. Active guardians only.
CREATE OR REPLACE FUNCTION public.voucher_for_patient(p_tenant uuid, p_owner uuid, p_patient uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(public.patient_canonical(p_tenant, p_owner) = public.patient_canonical(p_tenant, p_patient)
    OR EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = p_tenant AND g.guardian_patient_id IS NOT NULL AND g.ended_at IS NULL
                  AND (g.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_owner))) AND g.guardian_patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
                    OR g.guardian_patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_owner))) AND g.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient))))), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.voucher_for_patient(uuid, uuid, uuid) FROM PUBLIC;
