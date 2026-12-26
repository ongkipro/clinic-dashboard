-- 0504_outside_review_clinical_masks: e_clinical
-- Second reading of 0475 by the outside reviewer (REVIEW-e-clinical.md, packet r1). Bodies from their newest version, same signatures and grants:
--   incident_masked (0475): dates, times and doses that begin with 08 or 62 stay; landlines without spaces, NIK as 6-6-4, BPJS and NPWP are covered.
--   allergy_names_none (new): one list of answers that name no allergy, for allergy_decide (0475) and allergy_add (0218).

CREATE OR REPLACE FUNCTION public.incident_masked(p_text text, p_names text[], p_mrn text)
RETURNS text
LANGUAGE plpgsql
 IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  w text;
BEGIN
  p_text := regexp_replace(p_text, '[[:alnum:]._%+-]+@[[:alnum:].-]+', '[disamarkan]', 'g');
  -- mobile numbers; a date ("08-05-2026 14.30", also from its month on), a time before a date and a span of time are not one
  p_text := regexp_replace(p_text, '(\+62|\m62|\m0)(?![ ().-]*8[./-]\d{1,2}[./-](19|20)?\d{2}\M(?![.-]?\d))(?!8[./-](19|20)\d{2}\M)(?!8[./-]\d{2}[ ,(]+\d{1,2}[.:][0-5]\d\M)'
    || '(?!8([.][0-5]\d)?[ ,(]+\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\M)(?!8[.][0-5]\d *- *[0-2]\d[.][0-5]\d\M)[ ().-]*8([ ().-]*\d){7,11}\M'
    -- landlines, with or without spaces
    || '|\(0\d{2,3}\)[ .-]*\d([ .-]*\d){4,7}\M|(\+62[ .-]*|\m62[ .-]+(?!\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\M)|\m0)[2-79]\d{1,2}[ .-]+\d([ .-]?\d){5,7}\M|(\+62|\m62)[2-79]\d{7,9}\M|\m0[2-79]\d{7,9}\M'
    -- NIK (16 digits, as 4-4-4-4, 6-6-4 or 2-2-2-6-4), BPJS (13), NPWP (15)
    || '|\m\d{4}([ .-]?\d{4}){3}\M|\m\d{2}[ .-]?\d{2}[ .-]?\d{2}[ .-]?\d{6}[ .-]?\d{4}\M|\m000\d{10}\M|\m\d{2}[.]\d{3}[.]\d{3}[.]\d[.-]\d{3}[.]\d{3}\M', '[disamarkan]', 'g');
  IF p_mrn IS NOT NULL THEN
    p_text := regexp_replace(p_text, regexp_replace(p_mrn, '([^[:alnum:]])', '\\\1', 'g'), '[disamarkan]', 'gi');
  END IF;
  FOR w IN SELECT x FROM (SELECT DISTINCT btrim(regexp_replace(n, '[^[:alnum:]]+', ' ', 'g')) x FROM unnest(p_names) n) y WHERE x ~ ' ' ORDER BY length(x) DESC LOOP
    p_text := regexp_replace(p_text, '\m' || replace(w, ' ', '[^[:alnum:]]+') || '\M', '[disamarkan]', 'gi');
  END LOOP;
  FOR w IN SELECT DISTINCT x FROM unnest(p_names) n CROSS JOIN LATERAL regexp_split_to_table(n, '[^[:alnum:]]+') x WHERE length(x) >= 2 LOOP
    p_text := CASE WHEN length(w) > 2 THEN regexp_replace(p_text, '\m' || w || '\M', '[disamarkan]', 'gi')
                   ELSE regexp_replace(p_text, '\m(' || initcap(w) || '|' || upper(w) || ')\M', '[disamarkan]', 'g') END;
  END LOOP;
  RETURN regexp_replace(p_text, '(\[disamarkan\])([[:space:].,]*\[disamarkan\])+', '[disamarkan]', 'g');
END
$$;--> statement-breakpoint
-- true when the text names no allergy: only marks, or one of the usual words for "none" and "not known"
CREATE FUNCTION public.allergy_names_none(p_value text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  SELECT x = '' OR x IN ('tidak ada alergi','tidak ada','tidak tahu','tidak','tidak punya alergi','tidak ada riwayat alergi','tidak diketahui','belum ada','belum tahu','nihil','kosong','none','n a','nkda')
    FROM (SELECT lower(btrim(regexp_replace(coalesce(p_value, ''), '[^[:alnum:]]+', ' ', 'g'))) AS x) y
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.allergy_names_none(text) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.allergy_decide(p_visit uuid, p_fact uuid, p_decision text, p_value text, p_reason text, p_shown timestamp with time zone)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.exam_actor();
  v public.visits := public.allergy_visit(a.tenant_id, a.branch_id, p_visit);
BEGIN
  IF p_shown IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: shown_version' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_decision, '') NOT IN ('confirmed','corrected','cleared') OR (p_decision = 'corrected') <> (p_value IS NOT NULL)
     OR p_decision = 'corrected' AND (length(btrim(p_value)) NOT BETWEEN 2 AND 500 OR public.allergy_names_none(p_value)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: allergy' USING ERRCODE = '22023';
  END IF;
  -- Rule 109: one allergy at a time, each with a reason.
  IF p_decision = 'cleared' AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  PERFORM public.allergy_decided(a.tenant_id, a.staff_id, v, p_fact, p_decision, p_value, p_reason, p_shown);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.allergy_add(p_visit uuid, p_value text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record;
  v public.visits;
  v_value text := regexp_replace(btrim(coalesce(p_value, '')), '\s+', ' ', 'g');
  c jsonb;
  v_fact uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role IS NULL OR NOT a.role IN ('doctor','nurse','therapist','pharmacist','bc','fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not record an allergy' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot serve visits now' USING ERRCODE = '42501';
  END IF;
  v := public.allergy_visit(a.tenant_id, a.branch_id, p_visit);
  IF v.closed_at IS NOT NULL AND a.role <> 'doctor' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  -- An answer that names no allergy is not one: the intake holds "no" and "not known".
  IF length(v_value) NOT BETWEEN 2 AND 200 OR public.allergy_names_none(v_value) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: allergy' USING ERRCODE = '22023';
  END IF;
  SELECT x INTO c FROM jsonb_array_elements(public.exam_cautions(a.tenant_id, v.patient_id)) x WHERE lower(btrim(x ->> 'value')) = lower(v_value);
  IF c IS NOT NULL THEN
    IF a.role = 'doctor' AND c ->> 'provenance' <> 'clinician_verified' THEN
      PERFORM public.allergy_decided(a.tenant_id, a.staff_id, v, (c ->> 'fact_id')::uuid, 'confirmed', NULL, NULL, NULL);
    END IF;
    RETURN jsonb_build_object('recorded', true) || CASE WHEN a.role = 'fo_cashier' THEN '{}'::jsonb ELSE jsonb_build_object('already', true) END;
  END IF;
  INSERT INTO public.intake_facts (tenant_id, branch_id, visit_id, patient_id, kind, value, provenance, author_id, author_role)
  VALUES (a.tenant_id, v.branch_id, v.id, public.patient_canonical(a.tenant_id, v.patient_id), 'allergy', v_value, 'staff_reported', a.staff_id, a.role)
  RETURNING id INTO v_fact;
  PERFORM public.audit_append('settings_change', 'visit', v.id, 'success', 'allergy_reported');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v.branch_id, 'AllergyReported', 'visit', v.id, jsonb_build_object('visit_id', v.id, 'fact_id', v_fact, 'branch_id', v.branch_id));
  IF a.role = 'doctor' THEN
    PERFORM public.allergy_decided(a.tenant_id, a.staff_id, v, v_fact, 'confirmed', NULL, NULL, NULL);
  ELSE
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
    VALUES (a.tenant_id, 'allergy_reported', 'doctor', v.branch_id, 'visit', v.id, a.staff_id);
  END IF;
  RETURN jsonb_build_object('recorded', true);
END
$$;
