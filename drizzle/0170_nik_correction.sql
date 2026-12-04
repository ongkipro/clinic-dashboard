-- HYG-AUDIT-57 / HYG-AUDIT-59 wave 17 (lane w17-nik, DEC-159): NIK correction, the DSR addendum link and late-correction approvals.
--
-- (1) NIK correction (PR-5; Permenkes 24/2022 Pasal 30(6)-(7), DEC-159). A wrongly entered identity number (NIK) is corrected by
--     patient_identity_correct: the TS layer validates the 16 digits exactly as registration does, seals the number under the
--     tenant data key and computes its blind index; only the sealed value and the index reach this function. Within 2x24 h of
--     the NIK's input (its last identity_number revision, else the registration) the registering roles (front office, central CS)
--     correct it; the records officer and the facility head at any time, and only they after 2x24 h (late_identity_needs_records_
--     officer), the same rule as name, birth date and sex in 0169: the one of them acting is the 30(7) approval. A NIK already
--     used by another patient of the tenant is refused (duplicate_identity, as registration; the same person is merged in Gabung
--     Pasien instead). The revision keeps the sealed old and new values (never plaintext; patient_revisions has no reader),
--     the audit row is content-free (patient_identity_corrected). SATUSEHAT re-match: the patient's current identity decision
--     (satusehat_patient_identity) is superseded, so the next item of the patient looks the NIK up again exactly as the first
--     match does after registration (satusehat_prepare: no current decision -> NIK lookup), and the items held for identity
--     review are requeued as new resend items (ids only, as satusehat_identity_resolve does). patients_rows_guard admits the
--     rewrite only with this transaction's revision. patient_revisions.created_as gains central_cs (a registering role).
-- (2) HYG-AUDIT-59 (1): a data subject's clinical correction request can be fulfilled by a signed addendum: link kind
--     record_addendum (dsr_links_kind_check, dsr_link_valid_in_cluster, dsr_link, dsr_close, dsr_link_options), latest bodies 0134.
-- (3) HYG-AUDIT-59 (2): record_correction_sync (latest 0169) refuses approving ANY late correction approval, including a letter
--     correction or one without a correction row; rejecting or cancelling still closes it.

-- ── (1) NIK correction ───────────────────────────────────────────────────────────────────────────
ALTER TABLE "patient_revisions" DROP CONSTRAINT "patient_revisions_check";--> statement-breakpoint
ALTER TABLE "patient_revisions" ADD CONSTRAINT "patient_revisions_check" CHECK ("patient_revisions"."revision" >= 1 AND cardinality("patient_revisions"."changed") >= 1
      AND jsonb_typeof("patient_revisions"."before") = 'object' AND jsonb_typeof("patient_revisions"."after") = 'object'
      AND length(btrim("patient_revisions"."reason")) BETWEEN 3 AND 300
      AND "patient_revisions"."created_as" IN ('owner','manager','facility_head','records_officer','fo_cashier','doctor','central_cs'));--> statement-breakpoint

-- Latest body: 0158_sweep_patient.sql, plus the identity correction branch.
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

CREATE FUNCTION public.patient_identity_correct(p_patient uuid, p_identity_enc text, p_identity_bidx text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  pt public.patients;
  v_input timestamptz;
  v_rev integer;
  v_rematch boolean := false;
  o record;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['fo_cashier','central_cs','records_officer','facility_head']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not correct the identity number' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('data_request') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: patient data cannot be changed now' USING ERRCODE = '42501';
  END IF;
  PERFORM public.real_patient_gate_assert(a.tenant_id);
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  -- The sealed number and its index, in the stored formats (patients_identity_enc_check / _bidx_check).
  IF p_identity_enc IS NULL OR p_identity_bidx IS NULL
     OR p_identity_enc !~ '^v1\.[1-9][0-9]{0,8}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' OR p_identity_bidx !~ '^[A-Za-z0-9_-]{43}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: identity number required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO pt FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient AND NOT p.opening_reversed FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  IF public.patient_is_merged(a.tenant_id, pt.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_merged' USING ERRCODE = '55000';
  END IF;
  IF pt.identity_type <> 'nik' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_nik' USING ERRCODE = '22023';
  END IF;
  IF pt.identity_bidx = p_identity_bidx THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: no_change' USING ERRCODE = '22023';
  END IF;
  -- Pasal 30(6)-(7): the NIK's input is its last correction, else the registration; after 2x24 h only the records officer or
  -- the facility head acting corrects it (exactly 48:00 is still inside, as in 0169).
  v_input := greatest(pt.created_at, (SELECT max(r.created_at) FROM public.patient_revisions r
                                       WHERE r.tenant_id = pt.tenant_id AND r.patient_id = pt.id AND 'identity_number' = ANY (r.changed)));
  IF a.role NOT IN ('records_officer','facility_head') AND v_input < clock_timestamp() - interval '48 hours' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: late_identity_needs_records_officer' USING ERRCODE = '42501';
  END IF;
  -- The same identity in the tenant: never two records (PR-5, as patient_register); the unique index decides a race.
  IF EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.identity_bidx = p_identity_bidx AND p.id <> pt.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: duplicate_identity' USING ERRCODE = '55000';
  END IF;
  SELECT coalesce(max(r.revision), 0) + 1 INTO v_rev FROM public.patient_revisions r WHERE r.tenant_id = pt.tenant_id AND r.patient_id = pt.id;
  INSERT INTO public.patient_revisions (tenant_id, patient_id, revision, changed, before, after, reason, created_by, created_as, kind)
  VALUES (pt.tenant_id, pt.id, v_rev, ARRAY['identity_number'],
          jsonb_build_object('identity_type', pt.identity_type, 'identity_enc', pt.identity_enc),
          jsonb_build_object('identity_type', pt.identity_type, 'identity_enc', p_identity_enc),
          btrim(p_reason), a.staff_id, a.role, 'error_fix');
  BEGIN
    UPDATE public.patients SET identity_enc = p_identity_enc, identity_bidx = p_identity_bidx WHERE tenant_id = pt.tenant_id AND id = pt.id;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: duplicate_identity' USING ERRCODE = '55000';
    WHEN check_violation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: identity number required' USING ERRCODE = '22023';
  END;
  -- SATUSEHAT re-match: supersede the current identity decision (the next item looks the new NIK up, as after registration)
  -- and requeue the items held for identity review (new resend items: ids only).
  IF EXISTS (SELECT 1 FROM public.satusehat_patient_identity i WHERE i.tenant_id = pt.tenant_id AND i.patient_id = pt.id AND i.is_current) THEN
    UPDATE public.satusehat_patient_identity SET is_current = false WHERE tenant_id = pt.tenant_id AND patient_id = pt.id AND is_current;
    v_rematch := true;
  END IF;
  FOR o IN SELECT x.id FROM public.satusehat_outbox x JOIN public.satusehat_visit_context c ON c.tenant_id = x.tenant_id AND c.visit_id = x.visit_id
            WHERE x.tenant_id = pt.tenant_id AND x.state = 'held' AND x.hold_reason = 'identity_review'
              AND c.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id)) LOOP
    PERFORM public.satusehat_requeue(pt.tenant_id, o.id);
    v_rematch := true;
  END LOOP;
  PERFORM public.audit_append('settings_change', 'patient', pt.id, 'success', 'patient_identity_corrected');
  RETURN jsonb_build_object('revision', v_rev, 'rematch', v_rematch);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_identity_correct(uuid, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_identity_correct(uuid, text, text, text) TO clinic_app;--> statement-breakpoint

-- ── (2) DSR: the addendum as its own link kind ───────────────────────────────────────────────────
ALTER TABLE "data_subject_request_links" DROP CONSTRAINT "dsr_links_kind_check";--> statement-breakpoint
ALTER TABLE "data_subject_request_links" ADD CONSTRAINT "dsr_links_kind_check" CHECK ("data_subject_request_links"."link_kind" in ('record_copy','record_version','record_correction','record_addendum','consent_withdrawal')
      and (("data_subject_request_links"."link_kind" = 'record_copy') = ("data_subject_request_links"."handoff_ref" is not null))
      and ("data_subject_request_links"."handoff_ref" is null or length(btrim("data_subject_request_links"."handoff_ref")) between 3 and 200)
      and ("data_subject_request_links"."link_kind" not in ('record_version','record_correction','record_addendum') or "data_subject_request_links"."addresses_request" = true));--> statement-breakpoint

-- Latest bodies: 0134_data_subject_requests.sql.
CREATE OR REPLACE FUNCTION public.dsr_link_valid_in_cluster(
  p_tenant uuid,
  p_right text,
  p_correction_scope text,
  p_requested_purposes text[],
  p_identity_verified_at timestamptz,
  p_cluster uuid[],
  p_kind text,
  p_link_id uuid
) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF cardinality(p_cluster) = 0 THEN
    RETURN false;
  END IF;
  IF p_kind = 'record_copy' THEN
    RETURN p_right = 'access' AND p_identity_verified_at IS NOT NULL AND EXISTS (
      SELECT 1
        FROM public.record_copy_requests c
        JOIN public.record_copy_handoffs h
          ON h.tenant_id = c.tenant_id AND h.copy_request_id = c.id
       WHERE c.tenant_id = p_tenant
         AND c.id = p_link_id
         AND c.patient_id = ANY (p_cluster)
         AND c.record_count > 0
         AND h.handed_off_at >= c.requested_at
         AND h.handed_off_at >= p_identity_verified_at
    );
  ELSIF p_kind = 'record_version' THEN
    RETURN p_right = 'correction' AND p_correction_scope = 'clinical' AND EXISTS (
      SELECT 1
        FROM public.record_versions rv
        JOIN public.examinations e ON e.tenant_id = rv.tenant_id AND e.id = rv.examination_id
       WHERE rv.tenant_id = p_tenant AND rv.id = p_link_id AND rv.kind = 'correction' AND e.patient_id = ANY (p_cluster)
    );
  ELSIF p_kind = 'record_correction' THEN
    RETURN p_right = 'correction' AND p_correction_scope = 'clinical' AND EXISTS (
      SELECT 1
        FROM public.record_corrections rc
        JOIN public.examinations e ON e.tenant_id = rc.tenant_id AND e.id = rc.examination_id
        JOIN public.record_versions rv ON rv.tenant_id = rc.tenant_id AND rv.id = rc.version_id AND rv.kind = 'correction'
       WHERE rc.tenant_id = p_tenant AND rc.id = p_link_id AND rc.state = 'approved' AND rc.version_id IS NOT NULL AND e.patient_id = ANY (p_cluster)
    );
  ELSIF p_kind = 'record_addendum' THEN
    -- HYG-AUDIT-59 (0170): a signed addendum (record_addenda, 0169) is the only late clinical correction (Pasal 30(6)); it fulfils a
    -- clinical correction request like a correction version does.
    RETURN p_right = 'correction' AND p_correction_scope = 'clinical' AND EXISTS (
      SELECT 1
        FROM public.record_addenda ra
        JOIN public.examinations e ON e.tenant_id = ra.tenant_id AND e.id = ra.examination_id
       WHERE ra.tenant_id = p_tenant AND ra.id = p_link_id AND e.patient_id = ANY (p_cluster)
    );
  ELSIF p_kind = 'consent_withdrawal' THEN
    IF p_right = 'restriction' THEN
      RETURN EXISTS (
        SELECT 1 FROM public.consents c
         WHERE c.tenant_id = p_tenant AND c.id = p_link_id AND c.patient_id = ANY (p_cluster)
           AND c.withdrawn_at IS NOT NULL AND c.purpose = ANY (coalesce(p_requested_purposes, ARRAY[]::text[]))
      );
    ELSIF p_right = 'erasure' THEN
      RETURN EXISTS (
        SELECT 1 FROM public.consents c
         WHERE c.tenant_id = p_tenant AND c.id = p_link_id AND c.patient_id = ANY (p_cluster)
           AND c.withdrawn_at IS NOT NULL AND c.purpose IN ('marketing_wa','publication')
      );
    ELSIF p_right = 'consent_withdrawal' THEN
      RETURN EXISTS (
        SELECT 1 FROM public.consents c
         WHERE c.tenant_id = p_tenant AND c.id = p_link_id AND c.patient_id = ANY (p_cluster)
           AND c.withdrawn_at IS NOT NULL AND c.purpose IN ('clinical_photo','marketing_wa','publication')
      );
    END IF;
  END IF;
  RETURN false;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dsr_link_valid_in_cluster(uuid, text, text, text[], timestamptz, uuid[], text, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dsr_link(
  p_id uuid,
  p_kind text,
  p_link uuid,
  p_handoff_ref text DEFAULT NULL,
  p_addresses_request boolean DEFAULT false
) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.privacy_actor('data_request');
  r public.data_subject_requests := public.dsr_open(a, p_id);
  v_cluster uuid[];
  v_existing uuid;
  v_handoff text := NULLIF(btrim(coalesce(p_handoff_ref, '')), '');
  v_confirmed_ref text;
  v_id uuid;
BEGIN
  IF r.identity_verified_at IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: identity_unverified' USING ERRCODE = '55000';
  END IF;
  IF r.patient_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: subject_required' USING ERRCODE = '22023';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('record_copy','record_version','record_correction','record_addendum','consent_withdrawal') OR p_link IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: link_required' USING ERRCODE = '22023';
  END IF;

  IF r."right" = 'correction' AND r.correction_scope = 'demographic' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: demographic_unavailable' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'record_copy' AND (v_handoff IS NULL OR length(v_handoff) NOT BETWEEN 3 AND 200) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: handoff_ref_required' USING ERRCODE = '22023';
  END IF;
  IF p_kind <> 'record_copy' AND v_handoff IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: handoff_ref_unexpected' USING ERRCODE = '22023';
  END IF;
  IF p_kind IN ('record_version','record_correction','record_addendum') AND p_addresses_request IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: addresses_request_required' USING ERRCODE = '22023';
  END IF;

  v_cluster := public.dsr_subject_cluster(a.tenant_id, r.patient_id);

  IF p_kind = 'record_copy' THEN
    SELECT h.handoff_ref INTO v_confirmed_ref
      FROM public.record_copy_handoffs h
     WHERE h.tenant_id = a.tenant_id AND h.copy_request_id = p_link;
    IF NOT FOUND OR v_confirmed_ref IS DISTINCT FROM v_handoff THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: copy_handoff_unconfirmed' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF NOT public.dsr_link_valid_in_cluster(a.tenant_id, r."right", r.correction_scope, r.requested_purposes, r.identity_verified_at, v_cluster, p_kind, p_link) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: link_invalid_for_request' USING ERRCODE = '22023';
  END IF;

  SELECT id INTO v_existing FROM public.data_subject_request_links
   WHERE tenant_id = a.tenant_id AND request_id = p_id AND link_kind = p_kind AND link_id = p_link;
  IF FOUND THEN
    RETURN v_existing;
  END IF;

  INSERT INTO public.data_subject_request_links (tenant_id, request_id, link_kind, link_id, handoff_ref, addresses_request, created_by)
  VALUES (a.tenant_id, p_id, p_kind, p_link, v_handoff, coalesce(p_addresses_request, false), a.staff_id)
  RETURNING id INTO v_id;

  PERFORM public.audit_append('settings_change', 'data_subject_request', p_id, 'success', 'dsr_linked');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dsr_link(uuid, text, uuid, text, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.dsr_link(uuid, text, uuid, text, boolean) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dsr_close(
  p_id uuid,
  p_outcome text,
  p_basis_code text,
  p_note text DEFAULT NULL,
  p_delivery_channel text DEFAULT NULL,
  p_delivery_confirmed_at timestamptz DEFAULT NULL,
  p_delivery_ref text DEFAULT NULL,
  p_withdrawal_source text DEFAULT NULL,
  p_withdrawal_attestation text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.privacy_actor('data_request');
  r public.data_subject_requests := public.dsr_open(a, p_id);
  v_now timestamptz := clock_timestamp();
  v_cluster uuid[];
  v_note text := NULLIF(btrim(coalesce(p_note, '')), '');
  v_dref text := NULLIF(btrim(coalesce(p_delivery_ref, '')), '');
  v_watt text := NULLIF(btrim(coalesce(p_withdrawal_attestation, '')), '');
  v_still_active int := 0;
  v_inactive_count int := 0;
  v_purpose text;
  v_has_valid_link boolean := false;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('fulfilled','partially_fulfilled','refused','withdrawn')
     OR p_basis_code IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: outcome_required' USING ERRCODE = '22023';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) > 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note_too_long' USING ERRCODE = '22023';
  END IF;

  -- Withdrawn: permitted before or after verification, but ONLY with explicit source + officer attestation (Finding #4).
  IF p_outcome = 'withdrawn' THEN
    IF p_basis_code <> 'withdrawn_by_requester'
       OR p_withdrawal_source IS NULL OR p_withdrawal_source NOT IN ('in_person','paper','whatsapp','phone','email')
       OR v_watt IS NULL OR length(v_watt) NOT BETWEEN 5 AND 200
       OR p_delivery_channel IS NOT NULL OR p_delivery_confirmed_at IS NOT NULL OR v_dref IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: withdrawal_required' USING ERRCODE = '22023';
    END IF;
    UPDATE public.data_subject_requests
       SET state = 'closed',
           outcome = 'withdrawn',
           outcome_basis_code = p_basis_code,
           outcome_note = v_note,
           withdrawal_source = p_withdrawal_source,
           withdrawal_attestation = v_watt,
           closed_at = v_now,
           closed_by = a.staff_id
     WHERE tenant_id = a.tenant_id AND id = p_id;
    PERFORM public.audit_append('settings_change', 'data_subject_request', p_id, 'success', 'dsr_closed');
    RETURN;
  END IF;

  -- Non-withdrawn: verified identity + confirmed delivery + valid finite chronology (Findings #4 & #7).
  IF r.identity_verified_at IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: identity_unverified' USING ERRCODE = '55000';
  END IF;
  IF p_delivery_channel IS NULL OR p_delivery_channel NOT IN ('in_person','paper','whatsapp','phone','email')
     OR p_delivery_confirmed_at IS NULL OR NOT isfinite(p_delivery_confirmed_at)
     OR v_dref IS NULL OR length(v_dref) NOT BETWEEN 3 AND 200
     OR p_withdrawal_source IS NOT NULL OR v_watt IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: delivery_required' USING ERRCODE = '22023';
  END IF;
  IF p_delivery_confirmed_at < r.identity_verified_at OR r.identity_verified_at < r.received_at OR p_delivery_confirmed_at > v_now THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: chronology_invalid' USING ERRCODE = '22023';
  END IF;

  -- Validate typed outcome basis matches outcome family.
  IF (p_outcome = 'fulfilled' AND p_basis_code NOT IN ('fulfilled_delivered','fulfilled_corrected','fulfilled_consent_withdrawn','fulfilled_restricted'))
     OR (p_outcome = 'partially_fulfilled' AND p_basis_code NOT IN ('partial_medical_record_retention_pmk24_2022','partial_demographic_edit_pending','partial_subset_applied'))
     OR (p_outcome = 'refused' AND p_basis_code NOT IN ('refused_medical_record_retention_pmk24_2022','refused_statutory_tax_accounting_retention','refused_demographic_edit_unavailable','refused_unverifiable_or_unauthorized','refused_no_matching_data')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: basis_required' USING ERRCODE = '22023';
  END IF;

  v_cluster := public.dsr_subject_cluster(a.tenant_id, r.patient_id);

  -- Revalidate EVERY previously linked row against the CURRENT canonical cluster (Finding #3: unmerge after link blocks closure).
  IF EXISTS (
    SELECT 1 FROM public.data_subject_request_links l
     WHERE l.tenant_id = a.tenant_id AND l.request_id = p_id
       AND NOT public.dsr_link_valid_in_cluster(a.tenant_id, r."right", r.correction_scope, r.requested_purposes, r.identity_verified_at, v_cluster, l.link_kind, l.link_id)
  ) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: cluster_changed' USING ERRCODE = '55000';
  END IF;

  -- D3 Erasure (Finding #2): NEVER 'fulfilled' even with zero retained history.
  IF r."right" = 'erasure' THEN
    IF p_outcome = 'fulfilled' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: clinical_retention' USING ERRCODE = '55000';
    END IF;
    IF p_outcome = 'partially_fulfilled' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.data_subject_request_links l
         WHERE l.tenant_id = a.tenant_id AND l.request_id = p_id AND l.link_kind = 'consent_withdrawal'
      ) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: link_required' USING ERRCODE = '55000';
      END IF;
      IF EXISTS (
        SELECT 1
          FROM public.data_subject_request_links l
          JOIN public.consents cw ON cw.tenant_id = l.tenant_id AND cw.id = l.link_id
          JOIN public.consents active_c ON active_c.tenant_id = a.tenant_id
           AND active_c.patient_id = ANY (v_cluster)
           AND active_c.purpose = cw.purpose
           AND active_c.withdrawn_at IS NULL
         WHERE l.tenant_id = a.tenant_id AND l.request_id = p_id AND l.link_kind = 'consent_withdrawal'
      ) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: restriction_still_active' USING ERRCODE = '55000';
      END IF;
    END IF;
  END IF;

  -- Correction (Finding #1): demographic correction can never close 'fulfilled' until D2 lands.
  IF r."right" = 'correction' AND r.correction_scope = 'demographic' AND p_outcome = 'fulfilled' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: demographic_unavailable' USING ERRCODE = '55000';
  END IF;

  -- Fulfillment checks for non-refused outcomes.
  IF p_outcome IN ('fulfilled','partially_fulfilled') THEN
    IF r."right" = 'access' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.data_subject_request_links l
         WHERE l.tenant_id = a.tenant_id AND l.request_id = p_id AND l.link_kind = 'record_copy'
      ) INTO v_has_valid_link;
      IF NOT v_has_valid_link THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: link_required' USING ERRCODE = '55000';
      END IF;

    ELSIF r."right" = 'correction' AND r.correction_scope = 'clinical' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.data_subject_request_links l
         WHERE l.tenant_id = a.tenant_id AND l.request_id = p_id AND l.link_kind IN ('record_version','record_correction','record_addendum')
      ) INTO v_has_valid_link;
      IF NOT v_has_valid_link THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: link_required' USING ERRCODE = '55000';
      END IF;

    ELSIF r."right" = 'consent_withdrawal' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.data_subject_request_links l
         WHERE l.tenant_id = a.tenant_id AND l.request_id = p_id AND l.link_kind = 'consent_withdrawal'
      ) INTO v_has_valid_link;
      IF NOT v_has_valid_link THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: link_required' USING ERRCODE = '55000';
      END IF;
      IF EXISTS (
        SELECT 1
          FROM public.data_subject_request_links l
          JOIN public.consents cw ON cw.tenant_id = l.tenant_id AND cw.id = l.link_id
          JOIN public.consents active_c ON active_c.tenant_id = a.tenant_id
           AND active_c.patient_id = ANY (v_cluster)
           AND active_c.purpose = cw.purpose
           AND active_c.withdrawn_at IS NULL
         WHERE l.tenant_id = a.tenant_id AND l.request_id = p_id AND l.link_kind = 'consent_withdrawal'
      ) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: restriction_still_active' USING ERRCODE = '55000';
      END IF;

    ELSIF r."right" = 'restriction' THEN
      IF cardinality(v_cluster) = 0 THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: subject_required' USING ERRCODE = '22023';
      END IF;
      FOREACH v_purpose IN ARRAY coalesce(r.requested_purposes, ARRAY[]::text[]) LOOP
        IF EXISTS (
          SELECT 1 FROM public.consents c
           WHERE c.tenant_id = a.tenant_id AND c.patient_id = ANY (v_cluster) AND c.purpose = v_purpose AND c.withdrawn_at IS NULL
        ) THEN
          v_still_active := v_still_active + 1;
        ELSE
          v_inactive_count := v_inactive_count + 1;
        END IF;
      END LOOP;
      IF p_outcome = 'fulfilled' AND v_still_active > 0 THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: restriction_still_active' USING ERRCODE = '55000';
      END IF;
      IF p_outcome = 'partially_fulfilled' AND v_inactive_count = 0 THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: restriction_still_active' USING ERRCODE = '55000';
      END IF;
    END IF;
  END IF;

  UPDATE public.data_subject_requests
     SET state = 'closed',
         outcome = p_outcome,
         outcome_basis_code = p_basis_code,
         outcome_note = v_note,
         delivery_channel = p_delivery_channel,
         delivery_confirmed_at = p_delivery_confirmed_at,
         delivery_actor = a.staff_id,
         delivery_ref = v_dref,
         closed_at = v_now,
         closed_by = a.staff_id
   WHERE tenant_id = a.tenant_id AND id = p_id;

  PERFORM public.audit_append('settings_change', 'data_subject_request', p_id, 'success', 'dsr_closed');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dsr_close(uuid, text, text, text, text, timestamptz, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.dsr_close(uuid, text, text, text, text, timestamptz, text, text, text) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dsr_link_options(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.privacy_actor('data_request');
  r public.data_subject_requests;
  v_cluster uuid[];
  v_copies jsonb := '[]'::jsonb;
  v_unconfirmed_copies jsonb := '[]'::jsonb;
  v_versions jsonb := '[]'::jsonb;
  v_corrections jsonb := '[]'::jsonb;
  v_addenda jsonb := '[]'::jsonb;
  v_consents jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO r FROM public.data_subject_requests WHERE tenant_id = a.tenant_id AND id = p_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: not_found' USING ERRCODE = 'P0002';
  END IF;
  v_cluster := public.dsr_subject_cluster(a.tenant_id, r.patient_id);
  IF cardinality(v_cluster) = 0 THEN
    RETURN jsonb_build_object('record_copies', v_copies, 'unconfirmed_record_copies', v_unconfirmed_copies, 'record_versions', v_versions, 'record_corrections', v_corrections, 'record_addenda', v_addenda, 'consent_withdrawals', v_consents);
  END IF;

  IF r."right" = 'access' AND r.identity_verified_at IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id,
      'requested_at', c.requested_at,
      'record_count', c.record_count,
      'handoff_ref', h.handoff_ref,
      'handed_off_at', h.handed_off_at
    ) ORDER BY h.handed_off_at DESC, c.id DESC), '[]'::jsonb)
      INTO v_copies
      FROM public.record_copy_requests c
      JOIN public.record_copy_handoffs h
        ON h.tenant_id = c.tenant_id AND h.copy_request_id = c.id
     WHERE c.tenant_id = a.tenant_id
       AND c.patient_id = ANY (v_cluster)
       AND c.record_count > 0
       AND h.handed_off_at >= c.requested_at
       AND h.handed_off_at >= r.identity_verified_at;

    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id,
      'requested_at', c.requested_at,
      'record_count', c.record_count
    ) ORDER BY c.requested_at DESC, c.id DESC), '[]'::jsonb)
      INTO v_unconfirmed_copies
      FROM public.record_copy_requests c
     WHERE c.tenant_id = a.tenant_id
       AND c.patient_id = ANY (v_cluster)
       AND c.record_count > 0
       AND NOT EXISTS (
         SELECT 1 FROM public.record_copy_handoffs h
          WHERE h.tenant_id = c.tenant_id AND h.copy_request_id = c.id
       );
  ELSIF r."right" = 'correction' AND r.correction_scope = 'clinical' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', rv.id, 'version', rv.version, 'created_at', rv.created_at) ORDER BY rv.created_at DESC), '[]'::jsonb)
      INTO v_versions
      FROM public.record_versions rv
      JOIN public.examinations e ON e.tenant_id = rv.tenant_id AND e.id = rv.examination_id
     WHERE rv.tenant_id = a.tenant_id AND rv.kind = 'correction' AND e.patient_id = ANY (v_cluster);

    SELECT coalesce(jsonb_agg(jsonb_build_object('id', rc.id, 'decided_at', rc.decided_at, 'version_id', rc.version_id) ORDER BY rc.decided_at DESC), '[]'::jsonb)
      INTO v_corrections
      FROM public.record_corrections rc
      JOIN public.examinations e ON e.tenant_id = rc.tenant_id AND e.id = rc.examination_id
      JOIN public.record_versions rv ON rv.tenant_id = rc.tenant_id AND rv.id = rc.version_id AND rv.kind = 'correction'
     WHERE rc.tenant_id = a.tenant_id AND rc.state = 'approved' AND rc.version_id IS NOT NULL AND e.patient_id = ANY (v_cluster);

    -- HYG-AUDIT-59: the signed addenda of the subject's records (ids, order and time only; never the body or reason).
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', ra.id, 'seq', ra.seq, 'created_at', ra.created_at) ORDER BY ra.created_at DESC, ra.id DESC), '[]'::jsonb)
      INTO v_addenda
      FROM public.record_addenda ra
      JOIN public.examinations e ON e.tenant_id = ra.tenant_id AND e.id = ra.examination_id
     WHERE ra.tenant_id = a.tenant_id AND e.patient_id = ANY (v_cluster);
  ELSIF r."right" IN ('consent_withdrawal','restriction','erasure') THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'purpose', c.purpose, 'withdrawn_at', c.withdrawn_at) ORDER BY c.withdrawn_at DESC), '[]'::jsonb)
      INTO v_consents
      FROM public.consents c
     WHERE c.tenant_id = a.tenant_id
       AND c.patient_id = ANY (v_cluster)
       AND c.withdrawn_at IS NOT NULL
       AND (
         (r."right" = 'restriction' AND c.purpose = ANY (coalesce(r.requested_purposes, ARRAY[]::text[])))
         OR (r."right" = 'erasure' AND c.purpose IN ('marketing_wa','publication'))
         OR (r."right" = 'consent_withdrawal' AND c.purpose IN ('clinical_photo','marketing_wa','publication'))
       );
  END IF;

  RETURN jsonb_build_object(
    'record_copies', v_copies,
    'unconfirmed_record_copies', v_unconfirmed_copies,
    'record_versions', v_versions,
    'record_corrections', v_corrections,
    'record_addenda', v_addenda,
    'consent_withdrawals', v_consents
  );
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dsr_link_options(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.dsr_link_options(uuid) TO clinic_app;--> statement-breakpoint

-- ── (3) Late correction approvals: never approved ────────────────────────────────────────────────
-- Latest body: 0169_rme_addendum.sql, plus the refusal of any approval first.
CREATE OR REPLACE FUNCTION public.record_correction_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.record_corrections;
  v_state text := NEW.state;
BEGIN
  IF NEW.type <> 'record_late_correction' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO c FROM public.record_corrections WHERE tenant_id = NEW.tenant_id AND approval_id = NEW.id AND state = 'pending' FOR UPDATE;
  IF NOT FOUND THEN
    -- HYG-AUDIT-59 (0170): no late correction approval is ever approved, whatever its subject: a letter correction (its own
    -- sync refuses too) or one with no correction row behind it (opened directly with approval_request). Reject or cancel
    -- closes it. A record correction keeps the order below (never decided blind first, then the window).
    IF NEW.state = 'approved' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_window_closed' USING ERRCODE = '55000';
    END IF;
    RETURN NULL;
  END IF;
  -- HYG-AUDIT-22: never decided blind. A person who approves or rejects must be able to read the record where they act,
  -- under the same rules as record_get: a clinical reader of the record's branch, acting at that branch, with clinical reads
  -- available. The requester's cancellation and a decision without a person (no staff bound) are unchanged.
  IF NEW.state IN ('approved','rejected') AND public.app_staff_id() IS NOT NULL AND NOT (
       public.exam_readable(c.tenant_id, c.branch_id)
       AND NULLIF(current_setting('app.active_branch_id', true), '')::uuid IS NOT DISTINCT FROM c.branch_id
       AND public.tenant_capability('clinical_read')) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the approver cannot read the record here' USING ERRCODE = '42501';
  END IF;
  -- HYG-AUDIT-55 (Pasal 30(6)-(7)): a late clinical correction is never applied; the doctor adds a signed addendum instead.
  IF NEW.state = 'approved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_window_closed' USING ERRCODE = '55000';
  ELSIF NEW.state NOT IN ('rejected','cancelled') THEN
    RETURN NULL;
  END IF;
  UPDATE public.record_corrections SET state = v_state, decided_at = clock_timestamp(), version_id = NULL
   WHERE tenant_id = c.tenant_id AND id = c.id;
  IF public.app_staff_id() IS NOT NULL THEN
    PERFORM public.audit_append('sign', 'examination', c.examination_id, 'success',
            CASE v_state WHEN 'rejected' THEN 'record_correction_rejected' ELSE 'record_correction_cancelled' END);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_correction_sync() FROM PUBLIC;
