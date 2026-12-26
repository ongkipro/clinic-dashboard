-- 0218_allergy_everywhere: b-clinic-1 (P20 part 1, RULEBOOK rules 108, 109 and 126; clinical, R3; provisional until the responsible doctor confirms).
-- An allergy could be recorded and decided only through a sent BC intake and the doctor's own open draft. Now:
--   1. intake_facts also holds an allergy reported outside an intake: provenance staff_reported, no intake, the visit it was heard at and the
--      role that wrote it. Such a row never changes. intake_verifications also holds a doctor's decision taken outside a draft examination
--      (examination_id null, insert-only) and the reason of a clearing. Both only relax or add: the previous image reads and writes as before.
--   2. exam_cautions (newest body 0149): counts those allergies too, on every branch, until a doctor decides; "Tidak tahu" is an open question
--      of the intake, never an allergy. Each caution says who reported it (reported_as) when it did not come from an intake.
--   3. allergy_add (new): nurse, therapist, pharmacist, BC and front office on an open visit of their branch, unverified, the doctors told
--      without clinical text; a doctor on any visit of the branch, also signed or closed, recorded and verified at once.
--   4. allergy_decide (new): a doctor of the branch confirms, corrects or clears one allergy on any visit; a clearing needs a reason.
--   5. intake_verify (newest body 0206, both overloads): an allergy no longer waits for the BC's intake. Other facts still do.
--   6. intake_save (only body 0069): the kind "change" (what changed since the last visit), and the retyped allergy: an answer that repeats the
--      BC's old words after a doctor corrected or cleared them is a new fact, not "same as before".
--   7. pendampingan_visit (newest body 0209): a sent fact shows the value in force; the category of the booked service chooses the questions.
-- Volatility, SECURITY DEFINER, search_path, grants, locks and the tenant / role / branch checks of the re-created functions are unchanged.

-- 1
ALTER TABLE "intake_facts" ALTER COLUMN "intake_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "intake_facts" ADD COLUMN "visit_id" uuid;--> statement-breakpoint
ALTER TABLE "intake_facts" ADD COLUMN "author_role" text;--> statement-breakpoint
ALTER TABLE "intake_facts" ADD CONSTRAINT "intake_facts_visit_fk" FOREIGN KEY ("tenant_id","branch_id","visit_id") REFERENCES "public"."visits"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intake_facts" DROP CONSTRAINT "intake_facts_kind_check";--> statement-breakpoint
ALTER TABLE "intake_facts" ADD CONSTRAINT "intake_facts_kind_check" CHECK ("intake_facts"."kind" in ('allergy','medication','pregnancy','condition','skincare','prior_treatment','note','change') and "intake_facts"."provenance" in ('patient_reported','bc_captured_unverified','staff_reported'));--> statement-breakpoint
ALTER TABLE "intake_facts" ADD CONSTRAINT "intake_facts_source_check" CHECK (case when "intake_facts"."provenance" = 'staff_reported'
      then "intake_facts"."intake_id" is null and "intake_facts"."visit_id" is not null and "intake_facts"."kind" = 'allergy' and "intake_facts"."author_role" is not null and "intake_facts"."author_role" in ('doctor','nurse','therapist','pharmacist','bc','fo_cashier')
      else "intake_facts"."intake_id" is not null and "intake_facts"."visit_id" is null and "intake_facts"."author_role" is null end);--> statement-breakpoint
ALTER TABLE "intake_verifications" ALTER COLUMN "examination_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "intake_verifications" ADD COLUMN "clear_reason" text;--> statement-breakpoint
ALTER TABLE "intake_verifications" ADD CONSTRAINT "intake_verifications_reason_check" CHECK ("intake_verifications"."clear_reason" is null or "intake_verifications"."corrected_value" is not distinct from 'Tidak ada alergi' and length(btrim("intake_verifications"."clear_reason")) between 3 and 300);--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('allergy_reported', 'Ada catatan pasien baru yang menunggu dokter', '{doctor}', '{visit}', false);--> statement-breakpoint

-- A reported allergy belongs to no intake: written once, never changed.
CREATE OR REPLACE FUNCTION public.intake_parts_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
  v_intake uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.intake_id ELSE NEW.intake_id END;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_tenant::text, 0));
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id, NEW.intake_id) IS DISTINCT FROM (OLD.tenant_id, OLD.intake_id) THEN
    RAISE EXCEPTION 'a part keeps its intake' USING ERRCODE = '42501';
  END IF;
  IF v_intake IS NULL THEN
    IF TG_OP <> 'INSERT' THEN
      RAISE EXCEPTION 'a reported allergy never changes' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.intakes i WHERE i.tenant_id = v_tenant AND i.id = v_intake AND i.state = 'sent') THEN
    RAISE EXCEPTION 'a sent intake is final' USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_parts_guard() FROM PUBLIC;--> statement-breakpoint

-- A decision outside an examination is written once, never changed.
CREATE OR REPLACE FUNCTION public.exam_parts_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  o jsonb := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END;
  n jsonb := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END;
  r jsonb := coalesce(n, o);
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || (r ->> 'tenant_id'), 0));
  IF TG_TABLE_NAME = 'intake_verifications' AND TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'verifications are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_TABLE_NAME = 'face_map_marks' AND TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a mark is replaced, not changed' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND (n -> 'id', n -> 'tenant_id', n -> 'branch_id', n -> 'examination_id', n -> 'fact_id')
                         IS DISTINCT FROM (o -> 'id', o -> 'tenant_id', o -> 'branch_id', o -> 'examination_id', o -> 'fact_id') THEN
    RAISE EXCEPTION 'a verification keeps its examination and fact' USING ERRCODE = '42501';
  END IF;
  IF TG_TABLE_NAME = 'intake_verifications' AND r ->> 'examination_id' IS NULL THEN
    IF TG_OP <> 'INSERT' THEN
      RAISE EXCEPTION 'a decision outside an examination never changes' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.examinations e
                  WHERE e.tenant_id = (r ->> 'tenant_id')::uuid AND e.id = (r ->> 'examination_id')::uuid AND e.state = 'draft') THEN
    RAISE EXCEPTION 'a signed examination is final' USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_parts_guard() FROM PUBLIC;--> statement-breakpoint

-- 2
CREATE OR REPLACE FUNCTION public.exam_cautions(p_tenant uuid, p_patient uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('fact_id', x.id, 'kind', x.kind, 'value', x.value, 'provenance', x.provenance, 'sent_at', x.sent_at)
         || CASE WHEN x.w_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('verified_at', x.verified_at, 'decision', x.decision) END
         || CASE WHEN x.author_role IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('reported_as', x.author_role) END
         ORDER BY x.sent_at DESC, x.id DESC), '[]'::jsonb)
    FROM (SELECT DISTINCT ON (lower(y.value)) y.*
            FROM (SELECT f.id, f.kind, f.author_role,
                         CASE WHEN w.id IS NULL THEN f.value ELSE coalesce(w.corrected_value, f.value) END AS value,
                         CASE WHEN w.id IS NULL THEN f.provenance ELSE w.provenance END AS provenance,
                         coalesce(i.sent_at, f.created_at) AS sent_at, w.id AS w_id, w.verified_at, w.decision
                    FROM public.intake_facts f
                    LEFT JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id AND i.state = 'sent'
                    LEFT JOIN LATERAL (SELECT x.* FROM public.intake_verifications x WHERE x.tenant_id = f.tenant_id AND x.fact_id = f.id
                                        ORDER BY x.verified_at DESC, x.id DESC LIMIT 1) w ON true
                   WHERE f.tenant_id = p_tenant AND f.kind = 'allergy' AND (i.id IS NOT NULL AND f.provenance = 'bc_captured_unverified' OR f.provenance = 'staff_reported')
                     AND f.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))) y
           WHERE y.value <> 'Tidak ada alergi' AND lower(btrim(y.value)) <> 'tidak tahu'
           ORDER BY lower(y.value), (y.w_id IS NOT NULL) DESC, y.sent_at DESC, y.id DESC) x
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_cautions(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- 5. The author's draft, also after the visit closed (rule 111): intake_verify now, the writers of 0219 too. exam_draft (0070) keeps
-- refusing a closed visit for the care plan.
CREATE FUNCTION public.exam_draft_late(p_exam uuid) RETURNS public.examinations
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.exam_actor();
  e public.examinations;
BEGIN
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = a.tenant_id AND x.id = p_exam FOR UPDATE;
  IF NOT FOUND OR e.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(e.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: examination not found' USING ERRCODE = 'P0002';
  END IF;
  IF e.author_id <> a.staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the doctor who opened the examination edits it' USING ERRCODE = '42501';
  END IF;
  IF e.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: examination_%', e.state USING ERRCODE = '55000';
  END IF;
  RETURN e;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_draft_late(uuid) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.intake_verify(p_exam uuid, p_fact uuid, p_decision text, p_value text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  e public.examinations := public.exam_draft_late(p_exam);
  i public.intakes;
  f public.intake_facts;
  w public.intake_verifications; -- this examination's own decision
  l public.intake_verifications; -- the decision in force
  v_value text := CASE WHEN p_decision = 'corrected' THEN btrim(p_value) END;
  v_decision text := p_decision;
  v_before text;
  v_now text;
  v_own boolean;
  v_own_cleared boolean;
  v_cleared text;
  v_sent boolean;
BEGIN
  IF coalesce(p_decision, '') NOT IN ('confirmed','corrected')
     OR p_decision = 'corrected' AND length(coalesce(v_value, '')) NOT BETWEEN 1 AND 500
     OR p_decision = 'confirmed' AND p_value IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: verification' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO i FROM public.intakes x WHERE x.tenant_id = e.tenant_id AND x.visit_id = e.visit_id;
  v_sent := FOUND AND i.state = 'sent';
  SELECT * INTO f FROM public.intake_facts x WHERE x.tenant_id = e.tenant_id AND x.id = p_fact;
  SELECT * INTO w FROM public.intake_verifications x WHERE x.tenant_id = e.tenant_id AND x.examination_id = e.id AND x.fact_id = p_fact FOR UPDATE;
  l := public.intake_decision_latest(e.tenant_id, p_fact);
  v_own := w.id IS NOT NULL AND w.id = l.id;
  v_own_cleared := v_own AND f.kind = 'allergy' AND w.corrected_value IS NOT DISTINCT FROM 'Tidak ada alergi'; -- never NULL
  -- 0144 (review): also an allergy fact the patient's caution shows now (exam_cautions), when it comes from an earlier
  -- visit the BC did not mark "same as before"; otherwise the doctor could never correct or clear it. 0149: any of
  -- the shown facts, not only the first.
  -- 0190: also "confirmed" on an allergy this examination itself cleared, which undoes the clearing.
  -- 0218 (rule 108): without a sent intake only an allergy that stands, or this examination's own clearing of one.
  IF f.id IS NULL OR NOT (p_decision = 'confirmed' AND v_own_cleared OR v_sent AND (f.intake_id IS NOT DISTINCT FROM i.id OR f.id = ANY (i.reviewed_prior))
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(public.exam_cautions(e.tenant_id, e.patient_id)) c WHERE c ->> 'fact_id' = f.id::text)) THEN
    IF NOT v_sent THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: intake_not_sent' USING ERRCODE = '55000';
    END IF;
    RAISE EXCEPTION 'ERR_NOT_FOUND: fact not found' USING ERRCODE = 'P0002';
  END IF;
  v_before := public.intake_value_before(e.tenant_id, p_fact, e.id);
  v_now := coalesce(l.corrected_value, f.value);
  IF p_decision = 'confirmed' THEN
    -- Rule 108: "Benar" keeps the value the sheet shows (exam_sheet, exam_cautions).
    IF v_own AND NOT v_own_cleared THEN
      RETURN w.version; -- this doctor's own decision is the one shown
    END IF;
    -- Rule 109: the undo of this examination's own clearing, unless "no allergy" was the answer it started from.
    v_value := CASE WHEN v_own_cleared AND v_before <> 'Tidak ada alergi' THEN coalesce(w.cleared_value, v_before) ELSE v_before END;
    v_decision := CASE WHEN v_value = v_before THEN 'confirmed' ELSE 'corrected' END;
    v_value := CASE WHEN v_decision = 'corrected' OR v_value <> f.value THEN v_value END;
  ELSIF v_own AND w.decision = 'corrected' AND w.corrected_value = v_value THEN
    RETURN w.version;
  ELSIF f.kind = 'allergy' AND v_value = 'Tidak ada alergi' THEN
    v_cleared := CASE WHEN v_now = 'Tidak ada alergi' THEN v_before ELSE v_now END;
  END IF;
  IF w.id IS NOT NULL THEN
    UPDATE public.intake_verifications SET decision = v_decision, corrected_value = v_value, version = w.version + 1, cleared_value = v_cleared, clear_reason = NULL,
           verified_by = e.author_id, verified_at = clock_timestamp()
     WHERE tenant_id = w.tenant_id AND id = w.id RETURNING * INTO w;
  ELSE
    INSERT INTO public.intake_verifications (tenant_id, branch_id, examination_id, fact_id, decision, corrected_value, cleared_value, verified_by)
    VALUES (e.tenant_id, e.branch_id, e.id, p_fact, v_decision, v_value, v_cleared, e.author_id)
    RETURNING * INTO w;
  END IF;
  PERFORM public.exam_changed(e.branch_id, 'IntakeVerified', 'examination', e.id, 'intake_verified',
    jsonb_build_object('examination_id', e.id, 'fact_id', p_fact, 'decision', v_decision));
  RETURN w.version;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_verify(uuid, uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.intake_verify(uuid, uuid, text, text) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.intake_verify(p_exam uuid, p_fact uuid, p_decision text, p_value text, p_shown timestamptz) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft_late(p_exam);
BEGIN
  IF p_shown IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: shown_version' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.intake_facts f LEFT JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id AND i.state = 'sent'
              WHERE f.tenant_id = e.tenant_id AND f.id = p_fact AND (i.id IS NOT NULL OR f.intake_id IS NULL)
                AND f.patient_id = ANY (public.patient_cluster(e.tenant_id, public.patient_canonical(e.tenant_id, e.patient_id)))
                AND coalesce((public.intake_decision_latest(f.tenant_id, f.id)).verified_at, i.sent_at, f.created_at) <> p_shown) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: stale_version' USING ERRCODE = '55000';
  END IF;
  -- Rule 109: an allergy that warns is cleared by allergy_decide, with its reason.
  IF p_decision = 'corrected' AND btrim(p_value) = 'Tidak ada alergi' AND EXISTS (
       SELECT 1 FROM public.intake_facts f, jsonb_array_elements(public.exam_cautions(e.tenant_id, e.patient_id)) c
        WHERE f.tenant_id = e.tenant_id AND f.id = p_fact AND f.kind = 'allergy'
          AND lower(c ->> 'value') = lower(coalesce((public.intake_decision_latest(f.tenant_id, f.id)).corrected_value, f.value))) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  RETURN public.intake_verify(p_exam, p_fact, p_decision, p_value);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_verify(uuid, uuid, text, text, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.intake_verify(uuid, uuid, text, text, timestamptz) TO clinic_app;--> statement-breakpoint

-- 3 and 4. The visit of an allergy command: of the caller's tenant and active branch.
CREATE FUNCTION public.allergy_visit(p_tenant uuid, p_branch uuid, p_visit uuid) RETURNS public.visits
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v public.visits;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = p_tenant AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id IS DISTINCT FROM p_branch OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.allergy_visit(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- One decision of a doctor on one allergy. With an own draft on the visit it is that examination's own decision (intake_verify), so the
-- signed record holds it; else a row of its own. A correction or a clearing settles every record of the same allergy (two staff, two visits may
-- have written it): the caution shows it once, so the doctor decides once. p_shown: the version of the caution the screen showed (NULL: no screen). Internal: the
-- caller has checked the doctor, the branch and the visit.
CREATE FUNCTION public.allergy_decided(p_tenant uuid, p_staff uuid, v public.visits, p_fact uuid, p_decision text, p_value text, p_reason text, p_shown timestamptz) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  f public.intake_facts;
  e public.examinations;
  l public.intake_verifications;
  c jsonb;
  v_old text;
  v_value text := CASE p_decision WHEN 'cleared' THEN 'Tidak ada alergi' WHEN 'corrected' THEN btrim(p_value) END;
BEGIN
  SELECT * INTO f FROM public.intake_facts x WHERE x.tenant_id = p_tenant AND x.id = p_fact AND x.kind = 'allergy'
     AND x.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, v.patient_id)));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: fact not found' USING ERRCODE = 'P0002';
  END IF;
  l := public.intake_decision_latest(p_tenant, f.id);
  IF p_shown IS NOT NULL AND coalesce(l.verified_at, (SELECT i.sent_at FROM public.intakes i WHERE i.tenant_id = f.tenant_id AND i.id = f.intake_id), f.created_at) <> p_shown THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: stale_version' USING ERRCODE = '55000';
  END IF;
  SELECT x INTO c FROM jsonb_array_elements(public.exam_cautions(p_tenant, v.patient_id)) x WHERE x ->> 'fact_id' = f.id::text;
  IF c IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: fact not found' USING ERRCODE = 'P0002';
  END IF;
  v_old := lower(c ->> 'value');
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = p_tenant AND x.visit_id = v.id AND x.author_id = p_staff AND x.state = 'draft';
  LOOP
    IF e.id IS NOT NULL THEN
      PERFORM public.intake_verify(e.id, f.id, CASE p_decision WHEN 'confirmed' THEN 'confirmed' ELSE 'corrected' END, v_value);
      IF p_decision = 'cleared' THEN
        UPDATE public.intake_verifications SET clear_reason = btrim(p_reason) WHERE tenant_id = p_tenant AND examination_id = e.id AND fact_id = f.id;
      END IF;
    ELSE
      INSERT INTO public.intake_verifications (tenant_id, branch_id, fact_id, decision, corrected_value, cleared_value, clear_reason, verified_by)
      VALUES (p_tenant, v.branch_id, f.id, CASE p_decision WHEN 'confirmed' THEN 'confirmed' ELSE 'corrected' END,
              coalesce(v_value, NULLIF(c ->> 'value', f.value)), CASE p_decision WHEN 'cleared' THEN c ->> 'value' END,
              CASE p_decision WHEN 'cleared' THEN btrim(p_reason) END, p_staff);
      -- The event of intake_verify, with the visit instead of an examination.
      INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
      VALUES (v.branch_id, 'IntakeVerified', 'visit', v.id, jsonb_build_object('change', 'intake_verified', 'visit_id', v.id, 'fact_id', f.id,
              'decision', CASE p_decision WHEN 'confirmed' THEN 'confirmed' ELSE 'corrected' END));
    END IF;
    EXIT WHEN p_decision = 'confirmed' OR lower(v_value) = v_old;
    -- The next record of the old value: exam_cautions shows it now that this one is settled.
    SELECT x INTO c FROM jsonb_array_elements(public.exam_cautions(p_tenant, v.patient_id)) x WHERE lower(x ->> 'value') = v_old;
    EXIT WHEN NOT FOUND;
    SELECT * INTO f FROM public.intake_facts x WHERE x.tenant_id = p_tenant AND x.id = (c ->> 'fact_id')::uuid;
  END LOOP;
  PERFORM public.audit_append('settings_change', 'visit', v.id, 'success', 'allergy_' || p_decision);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.allergy_decided(uuid, uuid, public.visits, uuid, text, text, text, timestamptz) FROM PUBLIC;--> statement-breakpoint

-- allergy_add. Answers {recorded} with "already" when the same allergy stands. Front office gets no "already" (it may not read allergies).
CREATE FUNCTION public.allergy_add(p_visit uuid, p_value text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
  IF length(v_value) NOT BETWEEN 2 AND 200 OR lower(v_value) IN ('tidak ada alergi','tidak ada','tidak tahu','tidak') THEN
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
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.allergy_add(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.allergy_add(uuid, text) TO clinic_app;--> statement-breakpoint

-- allergy_decide: a doctor acting at the branch of the visit, whatever the state of the visit or its examination.
CREATE FUNCTION public.allergy_decide(p_visit uuid, p_fact uuid, p_decision text, p_value text, p_reason text, p_shown timestamptz) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.exam_actor();
  v public.visits := public.allergy_visit(a.tenant_id, a.branch_id, p_visit);
BEGIN
  IF p_shown IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: shown_version' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_decision, '') NOT IN ('confirmed','corrected','cleared') OR (p_decision = 'corrected') <> (p_value IS NOT NULL)
     OR p_decision = 'corrected' AND (length(btrim(p_value)) NOT BETWEEN 2 AND 500 OR lower(btrim(p_value)) IN ('tidak ada alergi','tidak ada','tidak tahu','tidak')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: allergy' USING ERRCODE = '22023';
  END IF;
  -- Rule 109: one allergy at a time, each with a reason.
  IF p_decision = 'cleared' AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  PERFORM public.allergy_decided(a.tenant_id, a.staff_id, v, p_fact, p_decision, p_value, p_reason, p_shown);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.allergy_decide(uuid, uuid, text, text, text, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.allergy_decide(uuid, uuid, text, text, text, timestamptz) TO clinic_app;--> statement-breakpoint

-- 6
CREATE OR REPLACE FUNCTION public.intake_save(p_intake uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x record := public.intake_draft(p_intake);
  a record := x.a;
  i public.intakes := x.i;
  v_keys text;
  v_code text;
  f jsonb;
  h public.intake_facts;
  v_kind text;
  v_value text;
  v_reviewed uuid[] := '{}';
  v_seen text[] := '{}';
  o jsonb;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: intake' USING ERRCODE = '22023';
  END IF;
  -- Every key at every depth, lower-case, for the refusal classes (PR-9, CLIN-003).
  SELECT string_agg(lower(k), ' ') INTO v_keys FROM (
    WITH RECURSIVE walk(val) AS (
      SELECT p UNION ALL
      SELECT c.v FROM walk w CROSS JOIN LATERAL (
        SELECT e.value AS v FROM jsonb_each(CASE WHEN jsonb_typeof(w.val) = 'object' THEN w.val ELSE '{}' END) e
        UNION ALL
        SELECT e.value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.val) = 'array' THEN w.val ELSE '[]' END) e) c)
    SELECT k.key AS k FROM walk w CROSS JOIN LATERAL jsonb_object_keys(CASE WHEN jsonb_typeof(w.val) = 'object' THEN w.val ELSE '{}' END) k(key)) keys;
  v_code := CASE
    WHEN v_keys ~ '(score|grade|fitzpatrick|skin_type|tipe_kulit|nilai|skor|derajat|level|rating)' OR jsonb_typeof(p -> 'observation') = 'object' AND EXISTS (
           SELECT 1 FROM jsonb_each(p -> 'observation') e WHERE jsonb_typeof(e.value) = 'number')
         OR jsonb_typeof(p #> '{observation,chips}') = 'array' AND EXISTS (
           SELECT 1 FROM jsonb_array_elements(p #> '{observation,chips}') c WHERE jsonb_typeof(c) <> 'string') THEN 'score_field'
    WHEN v_keys ~ '(diagnos|icd|assessment|kesimpulan)' THEN 'diagnosis_forbidden'
    WHEN v_keys ~ '(sign|ttd|tanda_tangan|verified|verifikasi)' THEN 'sign_forbidden'
  END;
  IF v_code IS NOT NULL THEN
    PERFORM public.audit_append('access_denied', 'intake', i.id, 'denied', v_code);
    RETURN jsonb_build_object('ok', false, 'code', v_code);
  END IF;
  -- The allowlist: top level and each part.
  IF p - 'complaint' - 'facts' - 'observation' <> '{}'::jsonb
     OR p ? 'complaint' AND jsonb_typeof(p -> 'complaint') NOT IN ('string','null')
     OR p ? 'complaint' AND jsonb_typeof(p -> 'complaint') = 'string' AND length(btrim(p ->> 'complaint')) NOT BETWEEN 3 AND 1000
     OR p ? 'facts' AND jsonb_typeof(p -> 'facts') <> 'array'
     OR p ? 'observation' AND jsonb_typeof(p -> 'observation') NOT IN ('object','null')
     OR jsonb_typeof(p -> 'observation') = 'object' AND ((p -> 'observation') - 'chips' - 'note' <> '{}'::jsonb
        OR jsonb_typeof(p #> '{observation,chips}') IS DISTINCT FROM 'array'
        OR (p #> '{observation,note}') IS NOT NULL AND jsonb_typeof(p #> '{observation,note}') NOT IN ('string','null')
        OR length(btrim(coalesce(p #>> '{observation,note}', ''))) > 1000
        OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p #> '{observation,chips}') c WHERE c NOT IN ('kering','berminyak','kombinasi','kemerahan','jerawat_aktif','bekas_jerawat','flek','pori_besar','garis_halus','sensitif','iritasi','lainnya'))) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: intake' USING ERRCODE = '22023';
  END IF;
  IF p ? 'complaint' THEN
    UPDATE public.intakes SET complaint = NULLIF(btrim(coalesce(p ->> 'complaint', '')), ''), updated_at = clock_timestamp()
     WHERE tenant_id = i.tenant_id AND id = i.id;
  END IF;
  IF p ? 'facts' THEN
    FOR f IN SELECT * FROM jsonb_array_elements(p -> 'facts') LOOP
      IF jsonb_typeof(f) <> 'object' OR f - 'kind' - 'value' - 'same_as' <> '{}'::jsonb OR coalesce(f ->> 'kind', '') NOT IN ('allergy','medication','pregnancy','condition','skincare','prior_treatment','note','change')
         OR (f ? 'value') = (f ? 'same_as') OR f ? 'value' AND length(btrim(coalesce(f ->> 'value', ''))) NOT BETWEEN 1 AND 500
         OR (f ->> 'kind') = ANY (v_seen) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: fact' USING ERRCODE = '22023';
      END IF;
      v_kind := f ->> 'kind';
      v_seen := v_seen || v_kind;
      SELECT * INTO h FROM public.intake_history(i.tenant_id, i.patient_id, i.id) hh WHERE hh.kind = v_kind AND v_kind <> 'change'; -- what changed is asked anew at every visit
      IF f ? 'same_as' THEN
        IF h.id IS NULL OR (f ->> 'same_as') IS DISTINCT FROM h.id::text THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: same_as' USING ERRCODE = '22023';
        END IF;
        v_value := NULL;
      ELSE
        v_value := btrim(f ->> 'value');
      END IF;
      -- Replace the draft's fact of this kind; an unchanged answer adds none (CLIN-001).
      DELETE FROM public.intake_facts WHERE tenant_id = i.tenant_id AND intake_id = i.id AND kind = v_kind;
      -- 0218: "the same" is the value in force. After a doctor's correction or clearing the old words are a new answer, and so is "no allergy".
      IF v_value IS NULL OR h.id IS NOT NULL AND v_value = coalesce((public.intake_decision_latest(h.tenant_id, h.id)).corrected_value, h.value)
           AND NOT (h.kind = 'allergy' AND v_value = 'Tidak ada alergi' AND h.value <> v_value) THEN
        v_reviewed := v_reviewed || h.id;
      ELSE
        INSERT INTO public.intake_facts (tenant_id, branch_id, intake_id, patient_id, kind, value, prior_fact_id, author_id)
        VALUES (i.tenant_id, i.branch_id, i.id, i.patient_id, v_kind, v_value, h.id, a.staff_id);
      END IF;
    END LOOP;
    -- reviewed_prior: the history facts answered "same" now, plus earlier ones of kinds not sent in this save.
    UPDATE public.intakes SET reviewed_prior = ARRAY(
             SELECT DISTINCT r FROM unnest(i.reviewed_prior || v_reviewed) r
              WHERE r = ANY (v_reviewed) OR NOT EXISTS (
                SELECT 1 FROM public.intake_facts hf WHERE hf.tenant_id = i.tenant_id AND hf.id = r AND hf.kind = ANY (v_seen))
              ORDER BY r),
           updated_at = clock_timestamp()
     WHERE tenant_id = i.tenant_id AND id = i.id;
  END IF;
  IF p ? 'observation' THEN
    DELETE FROM public.skin_observations WHERE tenant_id = i.tenant_id AND intake_id = i.id;
    o := p -> 'observation';
    IF jsonb_typeof(o) = 'object' AND (jsonb_array_length(o -> 'chips') > 0 OR length(btrim(coalesce(o ->> 'note', ''))) > 0) THEN
      INSERT INTO public.skin_observations (tenant_id, branch_id, intake_id, chips, note, author_id)
      VALUES (i.tenant_id, i.branch_id, i.id, ARRAY(SELECT DISTINCT c FROM jsonb_array_elements_text(o -> 'chips') c ORDER BY c),
              NULLIF(btrim(coalesce(o ->> 'note', '')), ''), a.staff_id);
    END IF;
  END IF;
  PERFORM public.audit_append('settings_change', 'intake', i.id, 'success', 'intake_saved');
  RETURN jsonb_build_object('ok', true);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_save(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.intake_save(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- 7
CREATE OR REPLACE FUNCTION public.pendampingan_visit(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
  pt public.patients;
  i public.intakes;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR NOT a.role IN ('bc','doctor','facility_head','records_officer') OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = v.tenant_id AND id = public.patient_canonical(v.tenant_id, v.patient_id);
  SELECT * INTO i FROM public.intakes WHERE tenant_id = v.tenant_id AND visit_id = v.id;
  PERFORM public.audit_append('clinical_read', 'intake', coalesce(i.id, v.id), 'success', 'intake_viewed');
  RETURN jsonb_build_object(
    'visit', jsonb_build_object('id', v.id, 'branch_id', v.branch_id, 'checked_in_at', v.checked_in_at, 'closed', v.closed_at IS NOT NULL,
              'intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'payment', v.payment,
              -- 0218: the category of the booked service (null: a walk-in), which chooses the safety questions (rule 126).
              'service_category', (SELECT cv.category FROM public.appointments ap JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
                                    WHERE ap.tenant_id = v.tenant_id AND ap.id = v.appointment_id)),
    'patient', jsonb_build_object('id', pt.id, 'name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date, 'sex', pt.sex),
    'intake', CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object(
              'id', i.id, 'state', i.state, 'complaint', i.complaint, 'author_id', i.author_id,
              'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = i.author_id),
              'sent_at', i.sent_at, 'reviewed_prior', to_jsonb(i.reviewed_prior),
              'facts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'value', f.value, 'provenance', f.provenance, 'prior_fact_id', f.prior_fact_id,
                                                    'current_value', coalesce(l.corrected_value, f.value), 'verified_at', l.verified_at) ORDER BY f.kind)
                                   FROM public.intake_facts f CROSS JOIN LATERAL public.intake_decision_latest(f.tenant_id, f.id) l WHERE f.tenant_id = i.tenant_id AND f.intake_id = i.id), '[]'::jsonb),
              'observation', (SELECT jsonb_build_object('chips', to_jsonb(o.chips), 'note', o.note) FROM public.skin_observations o WHERE o.tenant_id = i.tenant_id AND o.intake_id = i.id)) END,
    'history', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', h.id, 'kind', h.kind, 'value', h.value, 'provenance', h.provenance,
               'sent_at', (SELECT ii.sent_at FROM public.intakes ii WHERE ii.tenant_id = h.tenant_id AND ii.id = h.intake_id),
               -- 0209: the value in force (a doctor's correction or clearing, else the BC's own) and when a doctor last decided on it.
               'current_value', coalesce(l.corrected_value, h.value), 'verified_at', l.verified_at) ORDER BY h.kind)
        FROM public.intake_history(v.tenant_id, v.patient_id, i.id) h
        CROSS JOIN LATERAL public.intake_decision_latest(h.tenant_id, h.id) l), '[]'::jsonb),
    'visits_before', coalesce((
      SELECT jsonb_agg(jsonb_build_object('visit_id', ii.visit_id, 'sent_at', ii.sent_at, 'complaint', ii.complaint) ORDER BY ii.sent_at DESC)
        FROM (SELECT * FROM public.intakes ii WHERE ii.tenant_id = v.tenant_id AND ii.state = 'sent' AND ii.id IS DISTINCT FROM i.id
                 AND ii.patient_id = ANY (public.patient_cluster(v.tenant_id, pt.id)) ORDER BY ii.sent_at DESC LIMIT 5) ii), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pendampingan_visit(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pendampingan_visit(uuid) TO clinic_app;
