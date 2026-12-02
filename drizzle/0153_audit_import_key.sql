-- HYG-AUDIT-5 (PR-85; HYG-AUDIT-2 settings review m4): "Simpan untuk Persetujuan" is idempotent.
-- The Owner form carries a per-intent key; it is stored on the staged batch, unique per tenant. A replay with the same
-- key returns the batch already staged (no second batch, no second audit row) only when every incoming row matches a
-- staged row by its deterministic digests (review F1); the same key with another source, cutover date, row count or
-- any row content is refused with ERR_IDEMPOTENCY_CONFLICT, so corrected data is never dropped silently. Batches staged before this migration keep a NULL key (NULLs never collide).
-- import_stage keeps its owner check (_import_executor_owner), the real-patient gate (real_patient_gate_assert),
-- SECURITY DEFINER, search_path and the clinic_executor-only grant (DEC-133); only the key handling is new.
ALTER TABLE public.import_batches ADD COLUMN command_key text;--> statement-breakpoint
ALTER TABLE public.import_batches ADD CONSTRAINT import_batches_command_key UNIQUE (tenant_id, command_key);--> statement-breakpoint
ALTER TABLE public.import_batches ADD CONSTRAINT import_batches_command_key_check
  CHECK (command_key IS NULL OR command_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');--> statement-breakpoint

-- The key is part of the batch identity (latest body: 0141).
CREATE OR REPLACE FUNCTION public.import_batches_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ERR_IMMUTABLE: import batches are never deleted' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.tenant_id, NEW.source_system, NEW.cutover_date, NEW.staged_by, NEW.staged_at, NEW.purge_after, NEW.command_key)
       IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.source_system, OLD.cutover_date, OLD.staged_by, OLD.staged_at, OLD.purge_after, OLD.command_key) THEN
      RAISE EXCEPTION 'ERR_IMMUTABLE: batch identity and purge_after are immutable' USING ERRCODE = '55000';
    END IF;
    IF OLD.validated_manifest_sha256 IS NOT NULL AND NEW.validated_manifest_sha256 IS DISTINCT FROM OLD.validated_manifest_sha256 THEN
      RAISE EXCEPTION 'ERR_IMMUTABLE: validated manifest digest is immutable once sealed' USING ERRCODE = '55000';
    END IF;
    IF OLD.applied_at IS NOT NULL AND (NEW.applied_by, NEW.applied_at) IS DISTINCT FROM (OLD.applied_by, OLD.applied_at) THEN
      RAISE EXCEPTION 'ERR_IMMUTABLE: applied attribution is immutable' USING ERRCODE = '55000';
    END IF;
    IF OLD.state = 'rolled_back' AND NEW.state IS DISTINCT FROM 'rolled_back' THEN
      RAISE EXCEPTION 'ERR_IMMUTABLE: rolled_back batch is terminal' USING ERRCODE = '55000';
    END IF;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.import_batches_guard() FROM PUBLIC;--> statement-breakpoint

-- A new trailing argument changes the signature: drop the 5-argument form so no caller reaches a keyless overload
-- by accident, then recreate it (latest body: 0141) with p_command_key DEFAULT NULL.
DROP FUNCTION public.import_stage(uuid,uuid,text,date,jsonb);--> statement-breakpoint
CREATE FUNCTION public.import_stage(
  p_tenant_id uuid,
  p_actor_staff_id uuid,
  p_source_system text,
  p_cutover_date date,
  p_rows jsonb,
  p_command_key text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_now timestamptz;
  v_batch_id uuid;
  v_count integer;
  v_r jsonb;
  v_src text := lower(btrim(coalesce(p_source_system, '')));
  v_branch uuid;
  v_entity text;
  v_row_no_str text;
  v_amt_str text;
  v_dek_str text;
  v_amt bigint;
  v_penc text;
  v_manifest_sha text;
  v_c_pat integer := 0;
  v_c_pkg integer := 0;
  v_c_bal integer := 0;
  v_c_dp integer := 0;
  v_c_ar integer := 0;
  v_s_pkg bigint := 0;
  v_s_bal bigint := 0;
  v_s_dp bigint := 0;
  v_s_ar bigint := 0;
  v_summary jsonb;
  v_key text := lower(nullif(btrim(coalesce(p_command_key, '')), ''));
  v_prior record;
BEGIN
  SELECT * INTO a FROM public._import_executor_owner(p_tenant_id, p_actor_staff_id);
  PERFORM public.real_patient_gate_assert(a.tenant_id);
  v_now := clock_timestamp();

  IF v_src !~ '^[a-z0-9][a-z0-9_-]{1,39}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid source_system' USING ERRCODE = '22023';
  END IF;
  IF p_cutover_date IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: cutover_date required' USING ERRCODE = '22023';
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: rows must be array' USING ERRCODE = '22023';
  END IF;
  v_count := jsonb_array_length(p_rows);
  IF v_count < 1 OR v_count > 2000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: batch row count out of range' USING ERRCODE = '22023';
  END IF;

  IF v_key IS NOT NULL AND v_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid command key' USING ERRCODE = '22023';
  END IF;

  -- HYG-AUDIT-5: a replayed key answers the batch it already staged (a concurrent twin waits on the unique index,
  -- then finds the committed row). It is a replay only when source, cutover date, row count and every row's
  -- deterministic digests match (source_key_hash, canonical_payload_sha256, apply_digest, branch, amount; they survive
  -- the purge, which nulls only payload_enc). Anything else is refused: corrected data is never answered with the old
  -- batch. The incoming side is compared as normalised text, with no casts: malformed input simply does not match.
  INSERT INTO public.import_batches (
    tenant_id, source_system, cutover_date, state, row_count,
    validation_revision, validated_manifest_sha256, summary_json,
    staged_by, staged_at, purge_after, command_key
  ) VALUES (
    a.tenant_id, v_src, p_cutover_date, 'validated', v_count,
    1, NULL, NULL,
    a.staff_id, v_now, v_now + interval '7 days', v_key
  ) ON CONFLICT (tenant_id, command_key) DO NOTHING
  RETURNING id INTO v_batch_id;

  IF v_batch_id IS NULL THEN
    SELECT b.id, b.state, b.validation_revision, b.row_count, b.validated_manifest_sha256, b.source_system, b.cutover_date
      INTO v_prior
      FROM public.import_batches b
     WHERE b.tenant_id = a.tenant_id AND b.command_key = v_key;
    IF NOT FOUND OR v_prior.source_system <> v_src OR v_prior.cutover_date <> p_cutover_date OR v_prior.row_count <> v_count
       OR (SELECT string_agg(t.s, '|' ORDER BY t.s) FROM (
             SELECT r.entity || ':' || r.row_no::text || ':' || r.source_key_hash || ':' || r.canonical_payload_sha256 || ':' ||
                    r.apply_digest || ':' || coalesce(r.branch_id::text, '') || ':' || r.amount_idr::text AS s
               FROM public.import_rows r
              WHERE r.tenant_id = a.tenant_id AND r.batch_id = v_prior.id) t)
          IS DISTINCT FROM
          (SELECT string_agg(t.s, '|' ORDER BY t.s) FROM (
             SELECT coalesce(x->>'entity', '') || ':' || coalesce(x->>'rowNo', '') || ':' || lower(coalesce(x->>'sourceKeyHash', '')) || ':' ||
                    lower(coalesce(x->>'canonicalPayloadSha256', '')) || ':' || lower(coalesce(x->>'applyDigest', '')) || ':' ||
                    lower(coalesce(x->>'branchId', '')) || ':' || coalesce(x->>'amountIdr', '0') AS s
               FROM jsonb_array_elements(p_rows) x) t) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: an import batch with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object(
      'batchId', v_prior.id,
      'state', v_prior.state,
      'validationRevision', v_prior.validation_revision,
      'rowCount', v_prior.row_count,
      'validatedManifestSha256', v_prior.validated_manifest_sha256,
      'replayed', true
    );
  END IF;

  FOR v_r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    IF jsonb_typeof(v_r) <> 'object' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged row' USING ERRCODE = '22023';
    END IF;
    v_entity := coalesce(v_r->>'entity', '');
    v_penc := v_r->>'payloadEnc';
    v_row_no_str := coalesce(v_r->>'rowNo', '');
    v_amt_str := coalesce(v_r->>'amountIdr', '0');
    v_dek_str := coalesce(v_r->>'dekVersion', '');
    IF v_entity NOT IN ('patients', 'packages', 'balances', 'receivables', 'booking_dps')
       OR v_row_no_str !~ '^[1-9][0-9]{0,3}$'
       OR v_amt_str !~ '^[0-9]{1,13}$'
       OR v_dek_str !~ '^[1-9][0-9]{0,8}$'
       OR coalesce(v_r->>'sourceKeyHash', '') !~ '^[0-9a-f]{64}$'
       OR coalesce(v_r->>'canonicalPayloadSha256', '') !~ '^[0-9a-f]{64}$'
       OR coalesce(v_r->>'applyDigest', '') !~ '^[0-9a-f]{64}$'
       OR coalesce(v_r->>'branchId', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged row metadata' USING ERRCODE = '22023';
    END IF;
    IF v_penc IS NULL OR v_penc !~ '^v1\.[1-9][0-9]{0,8}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: staged payload must be versioned AEAD envelope' USING ERRCODE = '22023';
    END IF;
    v_branch := (v_r->>'branchId')::uuid;
    v_amt := v_amt_str::bigint;
    IF NOT EXISTS (
      SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch
    ) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found in tenant' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO public.import_rows (
      tenant_id, batch_id, entity, row_no, source_key_hash,
      canonical_payload_sha256, apply_digest, branch_id, amount_idr, payload_enc, dek_version
    ) VALUES (
      a.tenant_id, v_batch_id, v_entity, v_row_no_str::int, (v_r->>'sourceKeyHash'),
      (v_r->>'canonicalPayloadSha256'), (v_r->>'applyDigest'), v_branch,
      v_amt, v_penc, v_dek_str::int
    );
    IF v_entity = 'patients' THEN v_c_pat := v_c_pat + 1;
    ELSIF v_entity = 'packages' THEN v_c_pkg := v_c_pkg + 1; v_s_pkg := v_s_pkg + v_amt;
    ELSIF v_entity = 'balances' THEN v_c_bal := v_c_bal + 1; v_s_bal := v_s_bal + v_amt;
    ELSIF v_entity = 'booking_dps' THEN v_c_dp := v_c_dp + 1; v_s_dp := v_s_dp + v_amt;
    ELSIF v_entity = 'receivables' THEN v_c_ar := v_c_ar + 1; v_s_ar := v_s_ar + v_amt;
    END IF;
  END LOOP;

  -- Server-derived manifest digest over the EXACT staged rows (including ciphertext SHA-256) so approval is
  -- cryptographically bound to the staged rows and never trusts a caller-supplied manifest string (r3 P1 #1).
  SELECT encode(sha256(convert_to(
    'import-manifest-v2|' || v_src || '|' || to_char(p_cutover_date, 'YYYY-MM-DD') || '|' ||
    string_agg(
      r.entity || ':' || r.row_no::text || ':' || r.source_key_hash || ':' || r.canonical_payload_sha256 || ':' ||
      r.apply_digest || ':' || coalesce(r.branch_id::text, '') || ':' || r.amount_idr::text || ':' ||
      r.dek_version::text || ':' || encode(sha256(convert_to(r.payload_enc, 'UTF8')), 'hex'),
      '|' ORDER BY CASE r.entity WHEN 'patients' THEN 0 WHEN 'balances' THEN 1 WHEN 'packages' THEN 2 WHEN 'booking_dps' THEN 3 ELSE 4 END, r.row_no
    ),
    'UTF8'
  )), 'hex')
    INTO v_manifest_sha
    FROM public.import_rows r
   WHERE r.tenant_id = a.tenant_id AND r.batch_id = v_batch_id;

  v_summary := jsonb_build_object(
    'cutoverDate', to_char(p_cutover_date, 'YYYY-MM-DD'),
    'validatedManifestSha256', v_manifest_sha,
    'totalRows', v_count,
    'counts', jsonb_build_object('patients', v_c_pat, 'packages', v_c_pkg, 'balances', v_c_bal, 'bookingDps', v_c_dp, 'receivables', v_c_ar),
    'totalsIdr', jsonb_build_object('packagesPaidRemaining', v_s_pkg::text, 'balances', v_s_bal::text, 'bookingDps', v_s_dp::text, 'receivables', v_s_ar::text)
  );
  UPDATE public.import_batches
     SET validated_manifest_sha256 = v_manifest_sha,
         summary_json = v_summary
   WHERE tenant_id = a.tenant_id AND id = v_batch_id;

  PERFORM public.audit_append('settings_change', 'import_batch', v_batch_id, 'success', 'import_batch_staged');
  RETURN jsonb_build_object(
    'batchId', v_batch_id,
    'state', 'validated',
    'validationRevision', 1,
    'rowCount', v_count,
    'validatedManifestSha256', v_manifest_sha
  );
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.import_stage(uuid,uuid,text,date,jsonb,text) FROM PUBLIC, clinic_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.import_stage(uuid,uuid,text,date,jsonb,text) TO clinic_executor;
