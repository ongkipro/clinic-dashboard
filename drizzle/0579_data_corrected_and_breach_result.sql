-- AU-people-settings-12, -24 (PR-50, PR-92, DEC-126 (4), DEC-059). Ubah Data exists (0158), so a request to correct a name, phone number or address closes as done:
--   * a data change of the patient (patient_revisions) made since the request came in is evidence, linked with the officer's confirmation that it answers the request;
--     Dipenuhi and Sebagian dipenuhi need it, Ditolak does not. Only the names of the changed fields are shown, never a value.
--   * breaches.assessment: one optional line with the result of the assessment. breach_assess(uuid) stays and writes none.
-- Expand only: two checks wider, one nullable column, one function with a second argument. Rollback: the bodies of 0170, 0134 and 0065.
ALTER TABLE public.data_subject_request_links DROP CONSTRAINT dsr_links_kind_check;--> statement-breakpoint
ALTER TABLE public.data_subject_request_links ADD CONSTRAINT dsr_links_kind_check CHECK (link_kind IN ('record_copy','record_version','record_correction','record_addendum','consent_withdrawal','patient_revision')
  AND ((link_kind = 'record_copy') = (handoff_ref IS NOT NULL))
  AND (handoff_ref IS NULL OR length(btrim(handoff_ref)) BETWEEN 3 AND 200)
  AND (link_kind NOT IN ('record_version','record_correction','record_addendum','patient_revision') OR addresses_request = true));--> statement-breakpoint
ALTER TABLE public.breaches ADD COLUMN assessment text;--> statement-breakpoint
ALTER TABLE public.breaches ADD CONSTRAINT breaches_assessment_check CHECK (assessment IS NULL OR (state <> 'open' AND length(btrim(assessment)) BETWEEN 3 AND 500));--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dsr_link_valid_in_cluster(p_tenant uuid, p_right text, p_correction_scope text, p_requested_purposes text[], p_identity_verified_at timestamp with time zone, p_cluster uuid[], p_kind text, p_link_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  ELSIF p_kind = 'patient_revision' THEN
    -- Ubah Data (0158): the change belongs to this patient; dsr_link took only one made since the request came in
    RETURN p_right = 'correction' AND p_correction_scope = 'demographic' AND EXISTS (
      SELECT 1 FROM public.patient_revisions pr WHERE pr.tenant_id = p_tenant AND pr.id = p_link_id AND pr.patient_id = ANY (p_cluster)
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
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dsr_link(p_id uuid, p_kind text, p_link uuid, p_handoff_ref text DEFAULT NULL::text, p_addresses_request boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  IF p_kind IS NULL OR p_kind NOT IN ('record_copy','record_version','record_correction','record_addendum','consent_withdrawal','patient_revision') OR p_link IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: link_required' USING ERRCODE = '22023';
  END IF;

  IF p_kind = 'record_copy' AND (v_handoff IS NULL OR length(v_handoff) NOT BETWEEN 3 AND 200) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: handoff_ref_required' USING ERRCODE = '22023';
  END IF;
  IF p_kind <> 'record_copy' AND v_handoff IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: handoff_ref_unexpected' USING ERRCODE = '22023';
  END IF;
  IF p_kind IN ('record_version','record_correction','record_addendum','patient_revision') AND p_addresses_request IS DISTINCT FROM true THEN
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

  IF NOT public.dsr_link_valid_in_cluster(a.tenant_id, r."right", r.correction_scope, r.requested_purposes, r.identity_verified_at, v_cluster, p_kind, p_link)
     OR p_kind = 'patient_revision' AND NOT EXISTS (SELECT 1 FROM public.patient_revisions pr WHERE pr.tenant_id = a.tenant_id AND pr.id = p_link AND pr.created_at >= r.received_at) THEN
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
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dsr_close(p_id uuid, p_outcome text, p_basis_code text, p_note text DEFAULT NULL::text, p_delivery_channel text DEFAULT NULL::text, p_delivery_confirmed_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_delivery_ref text DEFAULT NULL::text, p_withdrawal_source text DEFAULT NULL::text, p_withdrawal_attestation text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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

    ELSIF r."right" = 'correction' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.data_subject_request_links l
         WHERE l.tenant_id = a.tenant_id AND l.request_id = p_id AND CASE r.correction_scope WHEN 'clinical' THEN l.link_kind IN ('record_version','record_correction','record_addendum') ELSE l.link_kind = 'patient_revision' END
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
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dsr_link_options(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  v_revisions jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO r FROM public.data_subject_requests WHERE tenant_id = a.tenant_id AND id = p_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: not_found' USING ERRCODE = 'P0002';
  END IF;
  v_cluster := public.dsr_subject_cluster(a.tenant_id, r.patient_id);
  IF cardinality(v_cluster) = 0 THEN
    RETURN jsonb_build_object('record_copies', v_copies, 'unconfirmed_record_copies', v_unconfirmed_copies, 'record_versions', v_versions, 'record_corrections', v_corrections, 'record_addenda', v_addenda, 'consent_withdrawals', v_consents, 'patient_revisions', v_revisions);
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
  ELSIF r."right" = 'correction' THEN
    -- the changed fields by name and the time only; never a value or the reason
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', pr.id, 'changed', pr.changed, 'created_at', pr.created_at) ORDER BY pr.created_at DESC, pr.id DESC), '[]'::jsonb)
      INTO v_revisions
      FROM public.patient_revisions pr
     WHERE pr.tenant_id = a.tenant_id AND pr.patient_id = ANY (v_cluster) AND pr.created_at >= r.received_at;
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
    'consent_withdrawals', v_consents,
    'patient_revisions', v_revisions
  );
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dsr_get(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.privacy_actor('data_request');
  v_now timestamptz := clock_timestamp();
  r public.data_subject_requests;
  v_cluster uuid[];
  v_mrn text;
  v_assignee text;
  v_assignee_active boolean;
  v_has_clinical boolean := false;
  v_links jsonb;
  v_restr jsonb := '[]'::jsonb;
  v_officers jsonb;
  v_purpose text;
  v_pstatus text;
BEGIN
  SELECT * INTO r FROM public.data_subject_requests WHERE tenant_id = a.tenant_id AND id = p_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: not_found' USING ERRCODE = 'P0002';
  END IF;

  v_cluster := public.dsr_subject_cluster(a.tenant_id, r.patient_id);
  IF r.patient_id IS NOT NULL THEN
    SELECT pt.mrn INTO v_mrn FROM public.patients pt WHERE pt.tenant_id = a.tenant_id AND pt.id = public.patient_canonical(a.tenant_id, r.patient_id);
    v_has_clinical := EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = a.tenant_id AND e.patient_id = ANY (v_cluster))
                   OR EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.patient_id = ANY (v_cluster));
  END IF;

  IF r.assigned_to IS NOT NULL THEN
    SELECT st.display_name INTO v_assignee FROM public.staff st WHERE st.tenant_id = a.tenant_id AND st.id = r.assigned_to;
    v_assignee_active := public.dsr_is_privacy_officer(a.tenant_id, r.assigned_to);
  ELSE
    v_assignee_active := true;
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', l.id,
    'link_kind', l.link_kind,
    'link_id', l.link_id,
    'handoff_ref', l.handoff_ref,
    'addresses_request', l.addresses_request,
    'cluster_valid', public.dsr_link_valid_in_cluster(a.tenant_id, r."right", r.correction_scope, r.requested_purposes, r.identity_verified_at, v_cluster, l.link_kind, l.link_id),
    'purpose', CASE WHEN l.link_kind = 'consent_withdrawal' THEN (SELECT c.purpose FROM public.consents c WHERE c.tenant_id = a.tenant_id AND c.id = l.link_id) ELSE NULL END,
    'changed', CASE WHEN l.link_kind = 'patient_revision' THEN (SELECT pr.changed FROM public.patient_revisions pr WHERE pr.tenant_id = a.tenant_id AND pr.id = l.link_id) END,
    'created_at', l.created_at
  ) ORDER BY l.created_at ASC, l.id ASC), '[]'::jsonb)
  INTO v_links
  FROM public.data_subject_request_links l
  WHERE l.tenant_id = a.tenant_id AND l.request_id = r.id;

  IF r."right" = 'restriction' AND r.requested_purposes IS NOT NULL THEN
    FOREACH v_purpose IN ARRAY r.requested_purposes LOOP
      IF cardinality(v_cluster) > 0 AND EXISTS (
        SELECT 1 FROM public.consents c
         WHERE c.tenant_id = a.tenant_id AND c.patient_id = ANY (v_cluster) AND c.purpose = v_purpose AND c.withdrawn_at IS NULL
      ) THEN
        v_pstatus := 'still_active';
      ELSIF EXISTS (
        SELECT 1
          FROM public.data_subject_request_links l
          JOIN public.consents c ON c.tenant_id = a.tenant_id AND c.id = l.link_id AND c.purpose = v_purpose AND c.patient_id = ANY (v_cluster)
         WHERE l.tenant_id = a.tenant_id AND l.request_id = r.id AND l.link_kind = 'consent_withdrawal'
      ) THEN
        v_pstatus := 'applied';
      ELSE
        v_pstatus := 'already_inactive';
      END IF;
      v_restr := v_restr || jsonb_build_object('purpose', v_purpose, 'status', v_pstatus);
    END LOOP;
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'staff_id', o.staff_id,
    'display_name', o.display_name,
    'role', o.role
  ) ORDER BY o.display_name ASC), '[]'::jsonb)
  INTO v_officers
  FROM (
    SELECT DISTINCT ON (s.id) s.id AS staff_id, s.display_name, sr.role
      FROM public.staff s
      JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
      JOIN public.staff_roles sr ON sr.tenant_id = s.tenant_id AND sr.staff_id = s.id
     WHERE s.tenant_id = a.tenant_id
       AND m.effective_from <= v_now AND (m.effective_to IS NULL OR m.effective_to > v_now)
       AND (sr.role = 'owner' OR (sr.role = 'admin_pusat' AND EXISTS (
         SELECT 1 FROM public.staff_duties d
          WHERE d.tenant_id = s.tenant_id AND d.staff_id = s.id AND d.duty = 'data_protection' AND d.ended_at IS NULL
       )))
     ORDER BY s.id, (sr.role = 'owner') DESC
  ) o;

  RETURN jsonb_build_object(
    'now', v_now,
    'id', r.id,
    'patient_id', r.patient_id,
    'mrn', v_mrn,
    'requester_kind', r.requester_kind,
    'right', r."right",
    'correction_scope', r.correction_scope,
    'requested_purposes', r.requested_purposes,
    'channel', r.channel,
    'received_at', r.received_at,
    'deadline_at', r.deadline_at,
    'state', r.state,
    'identity_verified_at', r.identity_verified_at,
    'identity_method', r.identity_method,
    'assigned_to', r.assigned_to,
    'assignee_name', v_assignee,
    'assignee_active', v_assignee_active,
    'has_clinical_records', v_has_clinical,
    'restriction_statuses', v_restr,
    'links', v_links,
    'outcome', r.outcome,
    'outcome_basis_code', r.outcome_basis_code,
    'outcome_note', r.outcome_note,
    'delivery_channel', r.delivery_channel,
    'delivery_confirmed_at', r.delivery_confirmed_at,
    'delivery_ref', r.delivery_ref,
    'withdrawal_source', r.withdrawal_source,
    'withdrawal_attestation', r.withdrawal_attestation,
    'closed_at', r.closed_at,
    'officers', v_officers
  );
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.breaches_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  r public.breaches := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || r.tenant_id::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'breaches are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'open' THEN
      RAISE EXCEPTION 'a breach is recorded open' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.aware_at, NEW.deadline_at, NEW.description, NEW.affected_count, NEW.data_categories, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.aware_at, OLD.deadline_at, OLD.description, OLD.affected_count, OLD.data_categories, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'a breach keeps its awareness time, deadline and description' USING ERRCODE = '42501';
  END IF;
  IF NOT (OLD.state = 'open' AND NEW.state = 'assessed'
          OR OLD.state = 'assessed' AND NEW.state IN ('notified','not_notifiable')
          OR OLD.state IN ('notified','not_notifiable') AND NEW.state = 'closed') THEN
    RAISE EXCEPTION 'a breach moves open, assessed, notified or not notifiable, closed' USING ERRCODE = '42501';
  END IF;
  IF OLD.state <> 'open' AND (NEW.assessed_at, NEW.assessed_by, NEW.assessment) IS DISTINCT FROM (OLD.assessed_at, OLD.assessed_by, OLD.assessment)
     OR OLD.state IN ('notified','not_notifiable') AND (NEW.concluded_at, NEW.concluded_by, NEW.not_notifiable_reason)
        IS DISTINCT FROM (OLD.concluded_at, OLD.concluded_by, OLD.not_notifiable_reason) THEN
    RAISE EXCEPTION 'a breach keeps its earlier steps' USING ERRCODE = '42501';
  END IF;
  IF NEW.state = 'notified' AND NOT EXISTS (SELECT 1 FROM public.breach_notices n WHERE n.tenant_id = NEW.tenant_id AND n.breach_id = NEW.id) THEN
    RAISE EXCEPTION 'a breach is notified only with a notice' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
CREATE FUNCTION public.breach_assess(p_breach uuid, p_result text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.privacy_actor('data_request');
  b public.breaches := public.breach_open(a, p_breach);
  v_result text := nullif(btrim(coalesce(p_result, '')), '');
BEGIN
  IF b.state <> 'open' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_open' USING ERRCODE = '55000';
  END IF;
  IF length(v_result) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: assessment' USING ERRCODE = '22023';
  END IF;
  UPDATE public.breaches SET state = 'assessed', assessment = v_result, assessed_at = clock_timestamp(), assessed_by = a.staff_id WHERE tenant_id = b.tenant_id AND id = b.id;
  PERFORM public.audit_append('settings_change', 'breach', b.id, 'success', 'breach_assessed');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.breach_assess(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.breach_assess(uuid, text) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.breach_assess(p_breach uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.breach_assess(p_breach, NULL);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.privacy_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT (a.role = 'owner' OR a.role = 'admin_pusat' AND EXISTS (
           SELECT 1 FROM public.staff_duties d
            WHERE d.tenant_id = a.tenant_id AND d.staff_id = a.staff_id AND d.duty = 'data_protection' AND d.ended_at IS NULL)) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the privacy officers read the privacy registers' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'now', clock_timestamp(),
    'texts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'purpose', t.purpose, 'version', t.version, 'body', t.body,
                 'effective_from', t.effective_from) ORDER BY t.purpose, t.version DESC)
        FROM public.consent_texts t WHERE t.tenant_id = a.tenant_id), '[]'::jsonb),
    'counts', coalesce((SELECT jsonb_agg(jsonb_build_object('purpose', x.purpose, 'active', x.active, 'withdrawn', x.withdrawn) ORDER BY x.purpose) FROM (
        SELECT c.purpose, count(*) FILTER (WHERE c.withdrawn_at IS NULL) AS active, count(*) FILTER (WHERE c.withdrawn_at IS NOT NULL) AS withdrawn
          FROM public.consents c WHERE c.tenant_id = a.tenant_id GROUP BY c.purpose) x), '[]'::jsonb),
    'recent', coalesce((SELECT jsonb_agg(r ORDER BY r ->> 'at' DESC) FROM (
        SELECT jsonb_build_object('id', c.id, 'patient_id', c.patient_id, 'patient_mrn', p.mrn, 'patient_name', p.full_name, 'purpose', c.purpose,
                 'text_version', t.version, 'state', CASE WHEN c.withdrawn_at IS NULL THEN 'active' ELSE 'withdrawn' END,
                 'granted_at', c.granted_at, 'grant_channel', c.grant_channel, 'withdrawn_at', c.withdrawn_at, 'withdraw_channel', c.withdraw_channel,
                 'at', greatest(c.granted_at, coalesce(c.withdrawn_at, c.granted_at))) AS r
          FROM public.consents c
          JOIN public.patients p ON p.tenant_id = c.tenant_id AND p.id = c.patient_id
          JOIN public.consent_texts t ON t.tenant_id = c.tenant_id AND t.id = c.consent_text_id
         WHERE c.tenant_id = a.tenant_id
         ORDER BY greatest(c.granted_at, coalesce(c.withdrawn_at, c.granted_at)) DESC, c.id LIMIT 50) s), '[]'::jsonb),
    'processors', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'service', x.service, 'data_categories', x.data_categories,
                 'location', x.location, 'role', x.role, 'cross_border', x.cross_border, 'transfer_basis', x.transfer_basis, 'agreement_ref', x.agreement_ref,
                 'active', x.active, 'updated_at', x.updated_at) ORDER BY x.active DESC, x.name)
        FROM public.processors x WHERE x.tenant_id = a.tenant_id), '[]'::jsonb),
    'breaches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'aware_at', b.aware_at, 'deadline_at', b.deadline_at, 'description', b.description,
                 'affected_count', b.affected_count, 'data_categories', b.data_categories, 'state', b.state, 'not_notifiable_reason', b.not_notifiable_reason,
                 'assessed_at', b.assessed_at, 'assessment', b.assessment, 'concluded_at', b.concluded_at, 'closed_at', b.closed_at, 'created_at', b.created_at,
                 'notices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', n.id, 'recipient_kind', n.recipient_kind, 'recipient', n.recipient,
                     'sent_at', n.sent_at, 'channel', n.channel, 'content_summary', n.content_summary, 'file_name', n.file_name, 'media_type', n.media_type,
                     'size_bytes', n.size_bytes, 'sha256', n.sha256) ORDER BY n.sent_at, n.id)
                   FROM public.breach_notices n WHERE n.tenant_id = b.tenant_id AND n.breach_id = b.id), '[]'::jsonb)) ORDER BY b.aware_at DESC, b.id)
        FROM public.breaches b WHERE b.tenant_id = a.tenant_id), '[]'::jsonb));
END
$function$
