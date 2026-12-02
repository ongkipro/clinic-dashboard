-- HYG-AUDIT-15 (PR-13; DEC-139 limit, final HYG-AUDIT-2 review m1). Re-creates two existing functions; volatility,
-- SECURITY DEFINER (none on exam_cautions, kept on intake_verify), search_path, grants and the tenant / role / branch
-- checks are unchanged (CREATE OR REPLACE keeps the ACL; the REVOKE / GRANT lines restate it). No table, policy or data
-- change. The result shape is unchanged: a jsonb array of {fact_id, kind, value, provenance, sent_at[, verified_at,
-- decision]}; every reader (exam_sheet, patient_cautions, pharmacy dispensing detail, pemeriksaan_visits count) already
-- reads it as a list.
-- 1. exam_cautions (0144): every un-cleared allergy fact of the merge cluster is a caution, not only the latest one
--    (0070/0144 DISTINCT ON (f.kind)). Per fact, the effective value is the latest verification's corrected value, else
--    the BC's value; a fact whose effective value is NO_ALLERGY ("Tidak ada alergi", intake.ts) is not a caution. So a
--    doctor's intake_verify correction clears or replaces exactly the fact it names, and a later "no allergy" answer
--    (its own fact) hides nothing. Facts with the same effective value (case-insensitive) show once (a BC retyping an
--    allergy recorded before a different later one adds a new fact; "same as before" adds none, 0069 intake_save), so
--    the list never repeats an allergy: a doctor-verified fact first (an unverified duplicate never shadows it), then
--    the most recent. The hidden duplicate stays un-cleared and shows again if the doctor clears the shown one.
--    Order of the list: most recent first.
-- 2. intake_verify (0144): the examining doctor may verify any allergy fact the caution currently shows (0144 accepted
--    only the first element, which was the only one). Same actor (exam_draft: Dokter, author, tenant, branch, open
--    draft), definer, search_path, grants.

-- 1. exam_cautions
CREATE OR REPLACE FUNCTION public.exam_cautions(p_tenant uuid, p_patient uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('fact_id', x.id, 'kind', x.kind, 'value', x.value, 'provenance', x.provenance, 'sent_at', x.sent_at)
         || CASE WHEN x.w_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('verified_at', x.verified_at, 'decision', x.decision) END
         ORDER BY x.sent_at DESC, x.id DESC), '[]'::jsonb)
    FROM (SELECT DISTINCT ON (lower(y.value)) y.*
            FROM (SELECT f.id, f.kind,
                         CASE WHEN w.id IS NULL THEN f.value ELSE coalesce(w.corrected_value, f.value) END AS value,
                         CASE WHEN w.id IS NULL THEN f.provenance ELSE w.provenance END AS provenance,
                         i.sent_at, w.id AS w_id, w.verified_at, w.decision
                    FROM public.intake_facts f
                    JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id AND i.state = 'sent'
                    LEFT JOIN LATERAL (SELECT x.* FROM public.intake_verifications x WHERE x.tenant_id = f.tenant_id AND x.fact_id = f.id
                                        ORDER BY x.verified_at DESC, x.id DESC LIMIT 1) w ON true
                   WHERE f.tenant_id = p_tenant AND f.kind = 'allergy' AND f.provenance = 'bc_captured_unverified'
                     AND f.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))) y
           WHERE y.value <> 'Tidak ada alergi'
           ORDER BY lower(y.value), (y.w_id IS NOT NULL) DESC, y.sent_at DESC, y.id DESC) x
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_cautions(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- 2. intake_verify
CREATE OR REPLACE FUNCTION public.intake_verify(p_exam uuid, p_fact uuid, p_decision text, p_value text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft(p_exam);
  i public.intakes;
  w public.intake_verifications;
  v_value text := CASE WHEN p_decision = 'corrected' THEN btrim(p_value) END;
BEGIN
  IF coalesce(p_decision, '') NOT IN ('confirmed','corrected')
     OR p_decision = 'corrected' AND length(coalesce(v_value, '')) NOT BETWEEN 1 AND 500
     OR p_decision = 'confirmed' AND p_value IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: verification' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO i FROM public.intakes x WHERE x.tenant_id = e.tenant_id AND x.visit_id = e.visit_id;
  IF NOT FOUND OR i.state <> 'sent' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: intake_not_sent' USING ERRCODE = '55000';
  END IF;
  -- 0144 (review): also an allergy fact the patient's caution shows now (exam_cautions), when it comes from an earlier
  -- visit the BC did not mark "same as before"; otherwise the doctor could never correct or clear it. 0149: any of
  -- the shown facts, not only the first.
  IF NOT EXISTS (SELECT 1 FROM public.intake_facts f WHERE f.tenant_id = e.tenant_id AND f.id = p_fact
                   AND (f.intake_id = i.id OR f.id = ANY (i.reviewed_prior)
                        OR EXISTS (SELECT 1 FROM jsonb_array_elements(public.exam_cautions(e.tenant_id, e.patient_id)) c
                                    WHERE c ->> 'fact_id' = f.id::text))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: fact not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO w FROM public.intake_verifications x WHERE x.tenant_id = e.tenant_id AND x.examination_id = e.id AND x.fact_id = p_fact FOR UPDATE;
  IF FOUND THEN
    IF (w.decision, w.corrected_value) IS NOT DISTINCT FROM (p_decision, v_value) THEN
      RETURN w.version;
    END IF;
    UPDATE public.intake_verifications SET decision = p_decision, corrected_value = v_value, version = w.version + 1,
           verified_by = e.author_id, verified_at = clock_timestamp()
     WHERE tenant_id = w.tenant_id AND id = w.id RETURNING * INTO w;
  ELSE
    INSERT INTO public.intake_verifications (tenant_id, branch_id, examination_id, fact_id, decision, corrected_value, verified_by)
    VALUES (e.tenant_id, e.branch_id, e.id, p_fact, p_decision, v_value, e.author_id)
    RETURNING * INTO w;
  END IF;
  PERFORM public.exam_changed(e.branch_id, 'IntakeVerified', 'examination', e.id, 'intake_verified',
    jsonb_build_object('examination_id', e.id, 'fact_id', p_fact, 'decision', p_decision));
  RETURN w.version;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_verify(uuid, uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.intake_verify(uuid, uuid, text, text) TO clinic_app;
