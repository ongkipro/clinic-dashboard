-- HYG-AUDIT-22 lane patient: Ubah Data on Profil Pasien (UX-29, 17:235; PRIV-2 "demographic correction edits the patient record").
-- Patient rows stay append-audited: patient_update first writes an immutable revision (who, as which role, when, why, the
-- full demographic snapshot before and after, and the changed field names), then rewrites the demographic columns of the
-- patient. patients_rows_guard admits that rewrite only when a revision of this transaction records exactly OLD -> NEW
-- and every other column (MRN, identity, branch, creation, opening flags) is unchanged; anything else is still refused.
-- A phone change keeps the old number as a non-primary contact point (is_primary true -> false, the only contact update
-- admitted, again only with this transaction's revision) and adds the new one as primary: no contact row is rewritten
-- or deleted. Phone and address are stored as patient_register stores them (E.164 contact point, plain address); the
-- identity number, its type and guardians are not edited here. The audit row is content-free (patient_updated).

CREATE TABLE "patient_revisions" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"changed" text[] NOT NULL,
	"before" jsonb NOT NULL,
	"after" jsonb NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_as" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	-- The writing transaction: patients_rows_guard admits the matching rewrite in this transaction only.
	"txid" bigint DEFAULT txid_current() NOT NULL,
	CONSTRAINT "patient_revisions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "patient_revisions_patient_revision_key" UNIQUE("tenant_id","patient_id","revision"),
	CONSTRAINT "patient_revisions_check" CHECK ("patient_revisions"."revision" >= 1 AND cardinality("patient_revisions"."changed") >= 1
      AND jsonb_typeof("patient_revisions"."before") = 'object' AND jsonb_typeof("patient_revisions"."after") = 'object'
      AND length(btrim("patient_revisions"."reason")) BETWEEN 3 AND 300
      AND "patient_revisions"."created_as" IN ('owner','manager','facility_head','records_officer','fo_cashier','doctor'))
);
--> statement-breakpoint
ALTER TABLE "patient_revisions" ADD CONSTRAINT "patient_revisions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_revisions" ADD CONSTRAINT "patient_revisions_patient_fk" FOREIGN KEY ("tenant_id","patient_id") REFERENCES "public"."patients"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_revisions" ADD CONSTRAINT "patient_revisions_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

-- Never rewritten, deleted or truncated. RLS on, no app or operator grant: the history holds earlier personal values;
-- the audit log (patient_updated) shows who and when. A history reader is a later task.
CREATE FUNCTION public.patient_revisions_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'patient revisions are never deleted or rewritten' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_revisions_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER patient_revisions_guard BEFORE UPDATE OR DELETE ON public.patient_revisions FOR EACH ROW EXECUTE FUNCTION public.patient_revisions_guard();--> statement-breakpoint
ALTER TABLE public.patient_revisions ENABLE ALWAYS TRIGGER patient_revisions_guard;--> statement-breakpoint
CREATE TRIGGER patient_revisions_no_truncate BEFORE TRUNCATE ON public.patient_revisions FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.patient_revisions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.patient_revisions', 'tenant-shared', 'patients', '{}', 'patient_update (src/modules/patients)', 'none');--> statement-breakpoint
-- Vendor support access (TEN-14, TEN-19): never supportable. No app role reads the history (reader_roles '{}'), and the
-- operator never sees more than the app (B-01/B-03), as for patient_search_log (0066); so no operator policy or grant.
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.patient_revisions', 'never');--> statement-breakpoint

-- The editable demographic columns of a patient row, as stored in a revision (phone is added from the contact point).
CREATE FUNCTION public.patient_edit_fields(p public.patients) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('full_name', p.full_name, 'birth_date', p.birth_date, 'sex', p.sex, 'religion', p.religion,
                            'occupation', p.occupation, 'education', p.education, 'marital_status', p.marital_status, 'address', p.address)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_edit_fields(public.patients) FROM PUBLIC;--> statement-breakpoint

-- Latest body: 0142_fix_patients_rows_guard.sql, plus the two patient_update branches (nested IFs, so a field of one
-- table is never parsed for another).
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
  RAISE EXCEPTION 'patient records are never deleted or rewritten here' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patients_rows_guard() FROM PUBLIC;--> statement-breakpoint

-- Ubah Data (PR-5 fields, PRIV-2). Editors: exactly the full (●) "Patient identity" roles of 07:41 (DEC-138 (7)): owner,
-- manager, facility head, records officer, front office and doctor.
-- p_before is the snapshot the form showed: any difference means someone changed the patient meanwhile. The same field
-- rules as patient_register; a patient who becomes a minor needs a recorded guardian. A merged duplicate is edited
-- through its survivor. Returns the revision number and the changed field names (never values).
CREATE FUNCTION public.patient_update(p_patient uuid, p_before jsonb, p_after jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
     OR coalesce(f ->> 'religion', '') NOT IN ('islam','kristen','katolik','hindu','buddha','konghucu','lainnya')
     OR coalesce(f ->> 'education', '') NOT IN ('tidak_sekolah','sd','smp','sma','diploma','s1','s2','s3','lainnya')
     OR coalesce(f ->> 'marital_status', '') NOT IN ('belum_kawin','kawin','cerai_hidup','cerai_mati')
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
  SELECT coalesce(max(r.revision), 0) + 1 INTO v_rev FROM public.patient_revisions r WHERE r.tenant_id = pt.tenant_id AND r.patient_id = pt.id;
  INSERT INTO public.patient_revisions (tenant_id, patient_id, revision, changed, before, after, reason, created_by, created_as)
  VALUES (pt.tenant_id, pt.id, v_rev, v_changed, v_before, v_after, btrim(p_reason), a.staff_id, a.role);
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
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_update(uuid, jsonb, jsonb, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_update(uuid, jsonb, jsonb, text) TO clinic_app;
--> statement-breakpoint

-- ── Salinan Rekam Medis (PR-49; review F3, F4, F5) ─────────────────────────────────────────────────
-- F4 (DEC-138 (7): follow 07): the copy carries clinical content, and 07 says clinical content is never visible to
-- non-clinical roles; 17:235 names records officer and doctor. Copy roles: doctor, records officer, facility head
-- (the record_versions readers). Earlier front-office rows stay valid history.
ALTER TABLE "record_copy_requests" DROP CONSTRAINT "record_copy_requests_check";--> statement-breakpoint
ALTER TABLE "record_copy_requests" ADD CONSTRAINT "record_copy_requests_check" CHECK ("record_copy_requests"."record_count" >= 0
      and "record_copy_requests"."requested_as" in ('fo_cashier','doctor','records_officer','facility_head')
      and length(btrim("record_copy_requests"."reason")) between 3 and 300);--> statement-breakpoint

-- Latest body: 0071 (roles changed only).
CREATE OR REPLACE FUNCTION public.record_copy_actor(OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.tenant_actor_lock() a;
  IF role NOT IN ('doctor','records_officer','facility_head') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not request a record copy' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('patient_copy') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: record copies are not available' USING ERRCODE = '42501';
  END IF;
  IF branch_id IS NULL OR NOT public.app_branch_allowed(branch_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: an active branch is needed' USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_actor() FROM PUBLIC;--> statement-breakpoint

-- Latest body: 0071 (roles changed only).
CREATE OR REPLACE FUNCTION public.copy_request_readable(p_tenant uuid, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(p_tenant = public.app_tenant_id() AND public.app_role_in(ARRAY['doctor','records_officer','facility_head']) AND public.app_branch_allowed(p_branch)
    AND EXISTS (
      SELECT 1 FROM public.staff s
        JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
        JOIN public.staff_branches sb ON sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.role = public.app_acting_role() AND sb.branch_id = p_branch
       WHERE s.tenant_id = p_tenant AND s.id = public.app_staff_id()
         AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.copy_request_readable(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.copy_request_readable(uuid, uuid) TO clinic_app;--> statement-breakpoint

-- Latest body: 0071, plus (F3, PMK 24/2022 Pasal 26(6)) per record the treatments performed (finished executions of the
-- visit), the signed prescriptions, the branch timezone, and the signature attestation (signer name, role, verified SIP
-- of the branch at the signing date if stored, signed time, current version number, time and content hash); plus
-- (F5, SEC-5) every render is audited content-free (record_copy_rendered), so a replayed copy is never served unlogged.
CREATE OR REPLACE FUNCTION public.record_copy_data(p_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.record_copy_actor();
  q public.record_copy_requests;
  pt public.patients;
BEGIN
  SELECT * INTO q FROM public.record_copy_requests x WHERE x.tenant_id = a.tenant_id AND x.id = p_request;
  IF NOT FOUND OR q.requested_by <> a.staff_id OR q.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: copy request not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = q.tenant_id AND id = q.patient_id;
  PERFORM public.audit_append('export', 'record_copy_request', q.id, 'success', 'record_copy_rendered');
  RETURN jsonb_build_object(
    'request_id', q.id, 'requested_at', q.requested_at,
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = q.tenant_id AND b.id = q.branch_id),
    'patient', jsonb_build_object('name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date),
    'clinic', (SELECT legal_name FROM public.tenants WHERE id = q.tenant_id),
    'records', coalesce((SELECT jsonb_agg(jsonb_build_object(
                 'checked_in_at', v.checked_in_at, 'branch_name', b.name, 'timezone', b.timezone,
                 'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.author_id),
                 'signed_at', e.signed_at, 'signed_as', e.signed_as,
                 'signer_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.signed_by),
                 'signer_sip', (SELECT c.number FROM public.staff_credentials c
                                 WHERE c.tenant_id = e.tenant_id AND c.staff_id = e.signed_by AND c.kind = 'sip' AND c.state = 'verified'
                                   AND c.branch_id = e.branch_id AND c.valid_from <= (e.signed_at AT TIME ZONE b.timezone)::date
                                   AND (c.expires_on IS NULL OR c.expires_on >= (e.signed_at AT TIME ZONE b.timezone)::date)
                                 ORDER BY c.valid_from DESC, c.id LIMIT 1),
                 'version', cur.version, 'version_at', cur.created_at, 'version_hash', cur.content_hash,
                 'content', cur.content - 'marks' - 'verifications',
                 'treatments', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'outcome', x.outcome, 'finished_at', x.finished_at,
                                                 'performer', (SELECT display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.performer_staff_id))
                                                 ORDER BY x.finished_at, x.id)
                                          FROM public.treatment_executions x
                                          JOIN public.plan_items pi ON pi.tenant_id = x.tenant_id AND pi.id = x.plan_item_id
                                          JOIN public.catalog_versions cv ON cv.tenant_id = pi.tenant_id AND cv.id = pi.catalog_version_id
                                         WHERE x.tenant_id = e.tenant_id AND x.visit_id = e.visit_id AND x.state = 'finished'), '[]'::jsonb),
                 'prescriptions', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'quantity', i.quantity, 'signa', i.signa, 'external_use', i.external_use)
                                                    ORDER BY i.added_at, i.id)
                                             FROM public.prescriptions p
                                             JOIN public.prescription_items i ON i.tenant_id = p.tenant_id AND i.prescription_id = p.id AND i.removed_at IS NULL
                                             JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id
                                            WHERE p.tenant_id = e.tenant_id AND p.visit_id = e.visit_id AND p.state = 'signed'), '[]'::jsonb))
                 ORDER BY e.signed_at, e.id)
               FROM public.record_copy_rows(q.tenant_id, q.patient_id) e
               CROSS JOIN LATERAL public.record_current(e.tenant_id, e.id) cur
               JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
               JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_data(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_copy_data(uuid) TO clinic_app;
