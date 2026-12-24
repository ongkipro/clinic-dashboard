-- 0248_consent_refusal: b-clinic-4 (N05, P25)
-- A patient can refuse a treatment in writing; the pages can say what a treatment still waits for; a signed consent can be read and printed as signed;
-- the copy of a record holds other branches only with the patient's consent; current medicines join the allergies at every branch with an open visit.
-- Expand-only: two nullable columns, one state more, new functions; nobody's rows change. Bodies re-created from the last ones on disk.
-- ── 1. A refusal is a version of the plan's consent record: state refused, the items refused in procedure_consent_items, the reason, the signature ──
ALTER TABLE public.procedure_consents ADD COLUMN refuse_reason text;--> statement-breakpoint
ALTER TABLE public.procedure_consents DROP CONSTRAINT procedure_consents_state_check;--> statement-breakpoint
ALTER TABLE public.procedure_consents ADD CONSTRAINT "procedure_consents_state_check" CHECK ("procedure_consents"."state" in ('active','superseded','withdrawn','refused') and "procedure_consents"."version" >= 1 and "procedure_consents"."captured_as" in ('doctor','nurse')
      and (num_nonnulls("procedure_consents"."superseded_at", "procedure_consents"."superseded_by_id") = 2) = ("procedure_consents"."state" = 'superseded') and num_nonnulls("procedure_consents"."superseded_at", "procedure_consents"."superseded_by_id") in (0, 2)
      and (num_nonnulls("procedure_consents"."withdrawn_at", "procedure_consents"."withdrawn_by", "procedure_consents"."withdrawn_as", "procedure_consents"."withdraw_reason") = 4) = ("procedure_consents"."state" = 'withdrawn')
      and num_nonnulls("procedure_consents"."withdrawn_at", "procedure_consents"."withdrawn_by", "procedure_consents"."withdrawn_as", "procedure_consents"."withdraw_reason") in (0, 4)
      and ("procedure_consents"."withdraw_reason" is null or length(btrim("procedure_consents"."withdraw_reason")) between 3 and 500) and ("procedure_consents"."withdrawn_as" is null or "procedure_consents"."withdrawn_as" in ('doctor','nurse')));--> statement-breakpoint
ALTER TABLE public.procedure_consents ADD CONSTRAINT "procedure_consents_refusal_check" CHECK (("procedure_consents"."refuse_reason" is null or length(btrim("procedure_consents"."refuse_reason")) between 3 and 500)
      and ("procedure_consents"."state" <> 'refused' or "procedure_consents"."refuse_reason" is not null) and ("procedure_consents"."state" not in ('active','superseded') or "procedure_consents"."refuse_reason" is null));--> statement-breakpoint
GRANT SELECT (refuse_reason) ON public.procedure_consents TO clinic_app;--> statement-breakpoint
-- ── 2. The scope of a record copy (ACCESS-02). all_branches null: made before this migration, keeps the content it had. requested_by is who recorded the consent ──
ALTER TABLE public.record_copy_requests ADD COLUMN all_branches boolean, ADD COLUMN consented_on date;--> statement-breakpoint
ALTER TABLE public.record_copy_requests ADD CONSTRAINT "record_copy_requests_scope_check" CHECK (("record_copy_requests"."all_branches" is true) = ("record_copy_requests"."consented_on" is not null));--> statement-breakpoint
-- ── 3. Consent functions. From 0073 (consent_state: 0147, treatment_start_check: 0231, treatment_item_blockers: 0188); a refused item leaves the consent and blocks the start ──
CREATE OR REPLACE FUNCTION public.consent_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  o jsonb := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END;
  n jsonb := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || (coalesce(n, o) ->> 'tenant_id'), 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'consents and reviews are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF TG_TABLE_NAME = 'procedure_consents' AND n ->> 'state' NOT IN ('active','refused') THEN
      RAISE EXCEPTION 'a consent opens active, a refusal refused' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'procedure_consent_items' THEN
    RAISE EXCEPTION 'consented items never change' USING ERRCODE = '42501';
  END IF;
  IF TG_TABLE_NAME = 'procedure_consents' THEN
    IF NOT (o ->> 'state' = 'active' AND n ->> 'state' IN ('superseded','withdrawn') OR o ->> 'state' = 'refused' AND n ->> 'state' = 'withdrawn')
       OR n - 'state' - 'superseded_at' - 'superseded_by_id' - 'withdrawn_at' - 'withdrawn_by' - 'withdrawn_as' - 'withdraw_reason'
          IS DISTINCT FROM o - 'state' - 'superseded_at' - 'superseded_by_id' - 'withdrawn_at' - 'withdrawn_by' - 'withdrawn_as' - 'withdraw_reason' THEN
      RAISE EXCEPTION 'a consent is final; it is superseded or withdrawn once' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- contraindication_reviews
  IF (n -> 'id', n -> 'tenant_id', n -> 'branch_id', n -> 'examination_id', n -> 'plan_item_id')
     IS DISTINCT FROM (o -> 'id', o -> 'tenant_id', o -> 'branch_id', o -> 'examination_id', o -> 'plan_item_id') THEN
    RAISE EXCEPTION 'a review keeps its examination and item' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.examinations e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
              WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.examination_id AND v.closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'a review of a closed visit is final' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- Whether the patient refuses this plan item now.
CREATE FUNCTION public.consent_refused(p_tenant uuid, p_plan uuid, p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.procedure_consents k JOIN public.procedure_consent_items i ON i.tenant_id = k.tenant_id AND i.consent_id = k.id
                  WHERE k.tenant_id = p_tenant AND k.plan_id = p_plan AND k.state = 'refused' AND i.plan_item_id = p_item)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_refused(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.consent_text_of(p_tenant uuid, p_plan uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'PERSETUJUAN TINDAKAN KEDOKTERAN' || E'\n\n' || c.title || E'\n'
    || coalesce(string_agg(
         format(E'\nTahap %s — %s × %s%s\n%s%s',
                t.stage, cv.name, t.qty,
                CASE WHEN t.dose_micro IS NULL THEN '' ELSE format(' (dosis %s %s)', public.consent_dose(t.dose_micro), t.dose_unit) END,
                coalesce(NULLIF(btrim(cv.consent_template), ''),
                         'Saya telah mendapat penjelasan tentang tujuan, cara, manfaat, dan kemungkinan efek samping tindakan ini, serta pilihan lain yang tersedia.'),
                CASE WHEN NULLIF(btrim(cv.contraindications), '') IS NULL THEN '' ELSE E'\nKontraindikasi: ' || btrim(cv.contraindications) END),
         E'\n' ORDER BY t.stage, t.catalog_version_id, t.id), '')
    || E'\n\nRisiko umum: kemerahan, bengkak, nyeri, atau memar sementara; reaksi alergi; infeksi; hasil yang berbeda dari harapan. '
    || 'Saya dapat bertanya dan menarik persetujuan ini sebelum tindakan dimulai.'
    FROM public.care_plans c
    LEFT JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id)
    LEFT JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
   WHERE c.tenant_id = p_tenant AND c.id = p_plan
   GROUP BY c.id, c.title
$$;--> statement-breakpoint
-- none | active | outdated | refused (every item of the plan is refused).
CREATE OR REPLACE FUNCTION public.consent_state(p_tenant uuid, p_plan uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.plan_id = p_plan AND t.removed_at IS NULL)
                   AND NOT EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.plan_id = p_plan AND t.removed_at IS NULL
                                      AND NOT public.consent_refused(p_tenant, p_plan, t.id)) THEN 'refused'
              WHEN k.id IS NULL THEN 'none'
              WHEN k.captured_at + make_interval(days => coalesce(
                     (SELECT (v.value)::int FROM public.setting_versions v
                       WHERE v.tenant_id = p_tenant AND v.key = 'SET-47' AND v.state = 'active' AND v.branch_id IS NULL
                         AND v.effective_from <= k.captured_at
                       ORDER BY v.effective_from DESC, v.id DESC LIMIT 1),
                     (public.setting_default('SET-47'))::int)) <= now() THEN 'outdated'
              -- A refusal that ended after this consent was signed: the patient signs again.
              WHEN EXISTS (SELECT 1 FROM public.procedure_consents r JOIN public.procedure_consent_items i ON i.tenant_id = r.tenant_id AND i.consent_id = r.id
                             JOIN public.plan_items t ON t.tenant_id = i.tenant_id AND t.id = i.plan_item_id AND t.removed_at IS NULL
                            WHERE r.tenant_id = p_tenant AND r.plan_id = p_plan AND r.refuse_reason IS NOT NULL AND r.withdrawn_at > k.captured_at) THEN 'outdated'
              WHEN EXISTS (
                WITH plan AS (SELECT stage, catalog_version_id AS ver, coalesce(dose_unit, '') AS unit, sum(qty) AS qty, sum(dose_micro) AS dose
                                FROM public.plan_items WHERE tenant_id = p_tenant AND plan_id = p_plan AND removed_at IS NULL AND NOT public.consent_refused(p_tenant, p_plan, id) GROUP BY 1, 2, 3),
                     cons AS (SELECT stage, catalog_version_id AS ver, coalesce(dose_unit, '') AS unit, sum(qty) AS qty, sum(dose_micro) AS dose
                                FROM public.procedure_consent_items ci WHERE tenant_id = k.tenant_id AND consent_id = k.id
                                 -- What the patient refused after signing is no longer covered, also when it was taken out of the plan and put back as a new item.
                                 AND NOT EXISTS (SELECT 1 FROM public.procedure_consents r JOIN public.procedure_consent_items ri ON ri.tenant_id = r.tenant_id AND ri.consent_id = r.id
                                                  WHERE r.tenant_id = p_tenant AND r.plan_id = p_plan AND r.refuse_reason IS NOT NULL AND r.version > k.version AND ri.plan_item_id = ci.plan_item_id)
                               GROUP BY 1, 2, 3)
                SELECT 1 FROM plan LEFT JOIN cons USING (stage, ver, unit)
                 WHERE cons.ver IS NULL OR plan.qty > cons.qty OR coalesce(plan.dose, 0) > coalesce(cons.dose, 0)) THEN 'outdated'
              ELSE 'active' END
    FROM (SELECT p_tenant AS t) s
    LEFT JOIN public.procedure_consents k ON k.tenant_id = p_tenant AND k.plan_id = p_plan AND k.state = 'active'
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.procedure_consent_text(p_visit uuid, p_plan uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.consent_actor(false);
  tg record := public.consent_target(a, p_visit, p_plan);
  c public.care_plans := tg.c;
  v_text text := public.consent_text_of(c.tenant_id, c.id);
BEGIN
  PERFORM public.audit_append('clinical_read', 'care_plan', c.id, 'success', 'consent_text_viewed');
  RETURN jsonb_build_object('text', v_text, 'content_hash', encode(sha256(convert_to(v_text, 'UTF8')), 'hex'),
    'items', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('plan_item_id', t.id, 'stage', t.stage, 'catalog_version_id', t.catalog_version_id,
               'name', cv.name, 'qty', t.qty, 'dose_micro', t.dose_micro, 'dose_unit', t.dose_unit)) ORDER BY t.stage, t.catalog_version_id, t.id)
               FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
              WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id)), '[]'::jsonb));
END
$$;--> statement-breakpoint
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
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'signer' - 'guardian_name' - 'guardian_relation' - 'expected_hash' <> '{}'::jsonb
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
  v_text := public.consent_text_of(c.tenant_id, c.id);
  IF encode(sha256(convert_to(v_text, 'UTF8')), 'hex') <> p ->> 'expected_hash' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: plan_changed' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO v_prev FROM public.procedure_consents x WHERE x.tenant_id = c.tenant_id AND x.plan_id = c.id AND x.state = 'active' FOR UPDATE;
  v_id := public.uuid_generate_v7();
  IF v_prev.id IS NOT NULL THEN
    UPDATE public.procedure_consents SET state = 'superseded', superseded_at = clock_timestamp(), superseded_by_id = v_id
     WHERE tenant_id = v_prev.tenant_id AND id = v_prev.id;
  END IF;
  INSERT INTO public.procedure_consents (id, tenant_id, branch_id, patient_id, visit_id, examination_id, plan_id, version, signer, guardian_name, guardian_relation,
                                         captured_by, captured_as, consent_text, content_hash, signature_png, signature_sha256, signature_size)
  VALUES (v_id, v.tenant_id, v.branch_id, pt.id, v.id, e.id, c.id,
          coalesce((SELECT max(version) FROM public.procedure_consents x WHERE x.tenant_id = c.tenant_id AND x.plan_id = c.id), 0) + 1,
          p ->> 'signer', CASE WHEN v_guardian THEN btrim(p ->> 'guardian_name') END, CASE WHEN v_guardian THEN p ->> 'guardian_relation' END,
          a.staff_id, a.role, v_text, encode(sha256(convert_to(v_text, 'UTF8')), 'hex'),
          p_signature, encode(sha256(p_signature), 'hex'), octet_length(p_signature));
  INSERT INTO public.procedure_consent_items (tenant_id, branch_id, consent_id, plan_item_id, stage, catalog_version_id, qty, dose_micro, dose_unit)
  SELECT v.tenant_id, v.branch_id, v_id, t.id, t.stage, t.catalog_version_id, t.qty, t.dose_micro, t.dose_unit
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
-- The items a patient can still refuse: in the plan, not refused, not begun.
CREATE FUNCTION public.consent_refusable(p_visit public.visits, p_plan uuid) RETURNS SETOF public.plan_items
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT t.* FROM public.plan_items t
   WHERE t.tenant_id = p_visit.tenant_id AND t.plan_id = p_plan AND t.removed_at IS NULL AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id)
     AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.plan_item_id = t.id AND (e.visit_id = p_visit.id OR e.state <> 'finished'))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_refusable(public.visits, uuid) FROM PUBLIC;--> statement-breakpoint
-- The refusal text (Permenkes 290/2008 Pasal 16: after an explanation, in writing, the consequence is the patient's, the relation with the doctor goes on).
-- A draft for the lawyer: replace this function to change it; every signed refusal keeps the text it was signed with.
CREATE FUNCTION public.consent_refusal_parts() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('head', 'PENOLAKAN TINDAKAN KEDOKTERAN',
    'foot', 'Saya sudah mendapat penjelasan tentang tindakan di atas: tujuan, cara, manfaat, risiko, pilihan lain, dan akibat bila tindakan tidak dilakukan. '
         || 'Saya menolak tindakan ini. Akibat dari penolakan ini menjadi tanggung jawab saya. '
         || 'Penolakan ini tidak memutuskan hubungan saya dengan dokter. Saya boleh berubah pikiran dan menyetujui tindakan ini nanti.')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_refusal_parts() FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.consent_refusal_line(t public.plan_items) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT format('Tahap %s: %s × %s%s', t.stage, cv.name, t.qty,
                CASE WHEN t.dose_micro IS NULL THEN '' ELSE format(' (dosis %s %s)', public.consent_dose(t.dose_micro), t.dose_unit) END)
    FROM public.catalog_versions cv WHERE cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_refusal_line(public.plan_items) FROM PUBLIC;--> statement-breakpoint
-- The parts of the text to read before a refusal, with one line per item that can be refused. Doctor or nurse of the branch, open visit.
CREATE FUNCTION public.procedure_refusal_text(p_visit uuid, p_plan uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.consent_actor(false);
  tg record := public.consent_target(a, p_visit, p_plan);
  v public.visits := tg.v;
  c public.care_plans := tg.c;
BEGIN
  PERFORM public.audit_append('clinical_read', 'care_plan', c.id, 'success', 'consent_text_viewed');
  RETURN public.consent_refusal_parts() || jsonb_build_object('title', c.title,
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'line', public.consent_refusal_line(t)) ORDER BY t.stage, t.catalog_version_id, t.id)
                         FROM public.consent_refusable(v, c.id) t), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.procedure_refusal_text(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.procedure_refusal_text(uuid, uuid) TO clinic_app;--> statement-breakpoint
-- The patient or guardian refuses items of a plan, in writing. Not held by the clinic's subscription: a refusal is a safety record. Returns the record id.
CREATE FUNCTION public.procedure_refusal_capture(p_visit uuid, p_plan uuid, p jsonb, p_signature bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.consent_actor(false);
  tg record := public.consent_target(a, p_visit, p_plan);
  v public.visits := tg.v;
  e public.examinations := tg.e;
  c public.care_plans := tg.c;
  pt public.patients;
  v_items uuid[];
  v_reason text := btrim(coalesce(p ->> 'reason', ''));
  v_today date;
  v_text text;
  v_id uuid := public.uuid_generate_v7();
  v_guardian boolean;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'signer' - 'guardian_name' - 'guardian_relation' - 'expected_hash' - 'reason' - 'items' <> '{}'::jsonb
     OR coalesce(p ->> 'signer', '') NOT IN ('patient','guardian') OR coalesce(p ->> 'expected_hash', '') !~ '^[0-9a-f]{64}$'
     OR (p ->> 'signer' = 'guardian') <> (p ? 'guardian_name' AND p ? 'guardian_relation')
     OR p ? 'guardian_name' AND length(btrim(coalesce(p ->> 'guardian_name', ''))) NOT BETWEEN 2 AND 120
     OR p ? 'guardian_relation' AND coalesce(p ->> 'guardian_relation', '') NOT IN ('ayah','ibu','wali','lainnya')
     OR jsonb_typeof(p -> 'items') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refusal' USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF p_signature IS NULL OR octet_length(p_signature) NOT BETWEEN 68 AND 204800
     OR substring(p_signature FROM 1 FOR 8) <> '\x89504e470d0a1a0a'::bytea OR substring(p_signature FROM 13 FOR 4) <> '\x49484452'::bytea THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: signature' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'items') x WHERE jsonb_typeof(x) <> 'string' OR x #>> '{}' !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: items' USING ERRCODE = '22023';
  END IF;
  SELECT array_agg(DISTINCT x::uuid) INTO v_items FROM jsonb_array_elements_text(p -> 'items') x;
  IF v_items IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: items' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = v.tenant_id AND x.plan_item_id = ANY (v_items) AND (x.visit_id = v.id OR x.state <> 'finished')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_started' USING ERRCODE = '55000';
  END IF;
  IF (SELECT count(*) FROM public.consent_refusable(v, c.id) t WHERE t.id = ANY (v_items)) <> cardinality(v_items) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: plan_changed' USING ERRCODE = '55000';
  END IF;
  -- The guardian rule of a consent (0073, DEC-050).
  SELECT * INTO pt FROM public.patients WHERE tenant_id = v.tenant_id AND id = public.patient_canonical(v.tenant_id, v.patient_id);
  SELECT (clock_timestamp() AT TIME ZONE b.timezone)::date INTO v_today FROM public.branches b WHERE b.tenant_id = v.tenant_id AND b.id = v.branch_id;
  v_guardian := p ->> 'signer' = 'guardian';
  IF NOT v_guardian AND (pt.birth_date > (v_today - interval '18 years')::date OR pt.identity_type = 'newborn_via_guardian') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: guardian_required' USING ERRCODE = '22023';
  END IF;
  -- The text signed is the text shown, the reason included.
  SELECT (q ->> 'head') || E'\n\n' || c.title || E'\n\n'
         || (SELECT string_agg(public.consent_refusal_line(t), E'\n' ORDER BY t.stage, t.catalog_version_id, t.id) FROM public.plan_items t WHERE t.tenant_id = v.tenant_id AND t.id = ANY (v_items))
         || E'\n\n' || (q ->> 'foot') || E'\n\nAlasan: ' || v_reason
    INTO v_text FROM public.consent_refusal_parts() q;
  IF encode(sha256(convert_to(v_text, 'UTF8')), 'hex') <> p ->> 'expected_hash' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: plan_changed' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.procedure_consents (id, tenant_id, branch_id, patient_id, visit_id, examination_id, plan_id, version, state, refuse_reason, signer, guardian_name, guardian_relation,
                                         captured_by, captured_as, consent_text, content_hash, signature_png, signature_sha256, signature_size)
  VALUES (v_id, v.tenant_id, v.branch_id, pt.id, v.id, e.id, c.id,
          coalesce((SELECT max(version) FROM public.procedure_consents x WHERE x.tenant_id = c.tenant_id AND x.plan_id = c.id), 0) + 1, 'refused', v_reason,
          p ->> 'signer', CASE WHEN v_guardian THEN btrim(p ->> 'guardian_name') END, CASE WHEN v_guardian THEN p ->> 'guardian_relation' END,
          a.staff_id, a.role, v_text, encode(sha256(convert_to(v_text, 'UTF8')), 'hex'), p_signature, encode(sha256(p_signature), 'hex'), octet_length(p_signature));
  INSERT INTO public.procedure_consent_items (tenant_id, branch_id, consent_id, plan_item_id, stage, catalog_version_id, qty, dose_micro, dose_unit)
  SELECT v.tenant_id, v.branch_id, v_id, t.id, t.stage, t.catalog_version_id, t.qty, t.dose_micro, t.dose_unit
    FROM public.plan_items t WHERE t.tenant_id = v.tenant_id AND t.id = ANY (v_items);
  -- Nothing is left to ask once the other items are signed for or every item is refused.
  IF public.consent_state(c.tenant_id, c.id) IN ('active','refused') THEN
    UPDATE public.visits SET consent = 'done' WHERE tenant_id = v.tenant_id AND id = v.id AND closed_at IS NULL AND consent <> 'done';
  END IF;
  PERFORM public.audit_append('sign', 'procedure_consent', v_id, 'success', 'consent_refused');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v.branch_id, 'ConsentRefused', 'procedure_consent', v_id, jsonb_build_object('consent_id', v_id, 'visit_id', v.id, 'plan_id', c.id, 'branch_id', v.branch_id));
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.procedure_refusal_capture(uuid, uuid, jsonb, bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.procedure_refusal_capture(uuid, uuid, jsonb, bytea) TO clinic_app;--> statement-breakpoint
-- The patient changed their mind, at any branch where they have an open visit. The refusal stays in the history; the items need a consent before they start.
CREATE FUNCTION public.procedure_refusal_end(p_visit uuid, p_consent uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.consent_actor(false);
  k public.procedure_consents;
  v public.visits;
  tg record;
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO k FROM public.procedure_consents x WHERE x.tenant_id = a.tenant_id AND x.id = p_consent;
  tg := public.consent_target(a, p_visit, k.plan_id); -- not found: no such record, or a plan of another patient
  v := tg.v;
  SELECT * INTO k FROM public.procedure_consents x WHERE x.tenant_id = a.tenant_id AND x.id = p_consent FOR UPDATE;
  IF k.state <> 'refused' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refusal_not_active' USING ERRCODE = '55000';
  END IF;
  UPDATE public.procedure_consents SET state = 'withdrawn', withdrawn_at = clock_timestamp(), withdrawn_by = a.staff_id, withdrawn_as = a.role, withdraw_reason = btrim(p_reason)
   WHERE tenant_id = k.tenant_id AND id = k.id;
  IF public.consent_state(k.tenant_id, k.plan_id) NOT IN ('active','refused') THEN
    UPDATE public.visits SET consent = 'not_started' WHERE tenant_id = v.tenant_id AND id = v.id AND closed_at IS NULL AND consent = 'done';
  END IF;
  PERFORM public.audit_append('sign', 'procedure_consent', k.id, 'success', 'consent_refusal_ended');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v.branch_id, 'ConsentRefusalEnded', 'procedure_consent', k.id, jsonb_build_object('consent_id', k.id, 'visit_id', v.id, 'plan_id', k.plan_id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.procedure_refusal_end(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.procedure_refusal_end(uuid, uuid, text) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_start_check(p_visit uuid, p_items uuid[], p_performer uuid, p_supervisor uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
  e public.examinations;
  v_plan uuid;
  k public.procedure_consents;
  b text[] := '{}';
  v_mode text;
  w text[] := '{}';
  v_today date;
  v_hold boolean;
  v_category text;
  v_paper text;
  t public.plan_items;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','nurse','therapist','facility_head','records_officer') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not check treatment start' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_items IS NULL OR cardinality(p_items) = 0 OR p_performer IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start_check' USING ERRCODE = '22023';
  END IF;
  -- The requested items: of one active plan of the visit's patient cluster.
  SELECT min(c.id::text)::uuid INTO v_plan FROM public.plan_items x JOIN public.care_plans c ON c.tenant_id = x.tenant_id AND c.id = x.plan_id
   WHERE x.tenant_id = v.tenant_id AND x.id = ANY (p_items) AND c.state = 'active'
     AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))
  HAVING count(DISTINCT c.id) = 1 AND count(*) = cardinality(p_items);
  IF v_plan IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: plan items not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id;
  IF e.id IS NULL OR e.state <> 'signed' THEN
    b := b || 'examination_unsigned'::text;
  END IF;
  IF NOT public.credential_valid(p_performer, v.branch_id, clock_timestamp()) THEN
    b := b || CASE WHEN public.consent_credential_lapsed(v.tenant_id, p_performer, v.branch_id) THEN 'credential_expired' ELSE 'credential_missing' END;
  END IF;
  -- 0231: the written delegation and the presence of the supervising doctor; blockers only from the branch's own date, else warnings.
  v_today := public.safety_today(v.tenant_id, v.branch_id);
  v_hold := coalesce(public.delegation_hold_from(v.tenant_id, v.branch_id) <= v_today, false);
  FOR t IN SELECT * FROM public.plan_items x WHERE x.tenant_id = v.tenant_id AND x.id = ANY (p_items) ORDER BY x.stage, x.id LOOP
    v_mode := public.consent_mode(v.tenant_id, v.branch_id, p_performer, t.catalog_version_id);
    IF v_mode IN ('none','assists')
       OR v_mode = 'supervised' AND NOT (p_supervisor IS NOT NULL AND p_supervisor <> p_performer
                                         AND public.consent_staff_role(v.tenant_id, p_supervisor, v.branch_id, 'doctor')
                                         AND public.credential_valid(p_supervisor, v.branch_id, clock_timestamp())) THEN
      IF NOT 'not_eligible' = ANY (b) THEN b := b || 'not_eligible'::text; END IF;
    END IF;
    IF v_mode = 'supervised' THEN
      SELECT cv.category INTO v_category FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.id = t.catalog_version_id;
      IF v_category IS NOT NULL THEN
        v_paper := public.delegation_state(v.tenant_id, v.branch_id, p_performer, v_category, v_today);
        IF v_paper <> 'valid' AND NOT 'delegation_' || v_paper = ANY (w) THEN w := w || ('delegation_' || v_paper); END IF;
      END IF;
      IF p_supervisor IS NOT NULL AND public.staff_on_leave(v.tenant_id, p_supervisor, v.branch_id, v_today) AND NOT 'supervisor_away' = ANY (w) THEN w := w || 'supervisor_away'::text; END IF;
    END IF;
    IF NOT 'contraindication_unresolved' = ANY (b) AND (
         EXISTS (SELECT 1 FROM public.contraindication_reviews r WHERE r.tenant_id = v.tenant_id AND r.examination_id = e.id AND r.plan_item_id = t.id AND r.decision = 'blocked')
         OR EXISTS (SELECT 1 FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.id = t.catalog_version_id AND NULLIF(btrim(cv.contraindications), '') IS NOT NULL)
            AND NOT EXISTS (SELECT 1 FROM public.contraindication_reviews r WHERE r.tenant_id = v.tenant_id AND r.examination_id = e.id AND r.plan_item_id = t.id AND r.decision = 'cleared')) THEN
      b := b || 'contraindication_unresolved'::text;
    END IF;
  END LOOP;
  -- Consent (PR-11, CLIN-022): the active consent covers the plan's active items per (stage, version, unit). A dose
  -- where none was consented is a group of another unit (dose_unit is set exactly when a dose is), so it has no match.
  -- One rule for the gate and the pages: consent_state (window, amounts, an ended refusal). 0248: a refused item says so instead.
  SELECT * INTO k FROM public.procedure_consents x WHERE x.tenant_id = v.tenant_id AND x.plan_id = v_plan AND x.state = 'active';
  IF EXISTS (SELECT 1 FROM unnest(p_items) x WHERE public.consent_refused(v.tenant_id, v_plan, x)) THEN
    b := b || 'consent_refused'::text;
  ELSIF k.id IS NULL THEN
    b := b || 'consent_missing'::text;
  ELSIF EXISTS (SELECT 1 FROM public.plan_items x WHERE x.tenant_id = v.tenant_id AND x.id = ANY (p_items) AND x.removed_at IS NOT NULL)
     OR public.consent_state(v.tenant_id, v_plan) <> 'active' THEN
    b := b || 'consent_mismatch'::text;
  END IF;
  IF v_hold THEN
    b := b || w;
    w := '{}';
  END IF;
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'treatment_start_checked');
  RETURN jsonb_build_object('ok', cardinality(b) = 0, 'blockers', to_jsonb(b), 'warnings', to_jsonb(w), 'plan_id', v_plan, 'consent_id', k.id);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_item_blockers(v visits, p_item uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  b text[] := '{}';
  e public.examinations;
  t public.plan_items;
  k public.procedure_consents;
BEGIN
  SELECT * INTO t FROM public.plan_items x WHERE x.tenant_id = v.tenant_id AND x.id = p_item;
  b := array_remove(ARRAY[public.treatment_payment_blocker(v, p_item)], NULL);
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id;
  IF e.id IS NULL OR e.state <> 'signed' THEN b := b || 'examination_unsigned'::text; END IF;
  IF EXISTS (SELECT 1 FROM public.contraindication_reviews r WHERE r.tenant_id = v.tenant_id AND r.examination_id = e.id AND r.plan_item_id = t.id AND r.decision = 'blocked')
     OR EXISTS (SELECT 1 FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.id = t.catalog_version_id AND NULLIF(btrim(cv.contraindications), '') IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM public.contraindication_reviews r WHERE r.tenant_id = v.tenant_id AND r.examination_id = e.id AND r.plan_item_id = t.id AND r.decision = 'cleared') THEN
    b := b || 'contraindication_unresolved'::text;
  END IF;
  SELECT * INTO k FROM public.procedure_consents x WHERE x.tenant_id = v.tenant_id AND x.plan_id = t.plan_id AND x.state = 'active';
  IF public.consent_refused(v.tenant_id, t.plan_id, t.id) THEN
    b := b || 'consent_refused'::text;
  ELSIF k.id IS NULL THEN
    b := b || 'consent_missing'::text;
  ELSIF public.consent_state(v.tenant_id, t.plan_id) <> 'active' THEN
    b := b || 'consent_mismatch'::text;
  END IF;
  RETURN b;
END
$function$;--> statement-breakpoint
-- From 0238: a refused item speaks for the visit only when nothing else waits.
CREATE OR REPLACE FUNCTION public.treatment_waits() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_tz text;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','nurse','therapist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not use the treatment room' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot serve visits now' USING ERRCODE = '42501';
  END IF;
  IF NOT public.treatment_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT x.timezone INTO v_tz FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = a.branch_id;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('visit_id', v.id, 'waits', to_jsonb(w.waits)) ORDER BY v.checked_in_at, v.id)
      FROM public.visits v
      CROSS JOIN LATERAL (
        SELECT i.waits FROM (
          SELECT t.id, t.stage, public.treatment_item_blockers(v, t.id) AS waits
            FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
           WHERE t.tenant_id = v.tenant_id AND t.removed_at IS NULL AND c.state = 'active'
             AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))
             AND public.treatment_item_listed(v, t.id)
             AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id)) i
         ORDER BY ('consent_refused' = ANY (i.waits)), cardinality(i.waits), i.stage, i.id LIMIT 1) w
     WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.closed_at IS NULL
       AND (v.checked_in_at AT TIME ZONE v_tz)::date = (clock_timestamp() AT TIME ZONE v_tz)::date), '[]'::jsonb);
END
$$;--> statement-breakpoint
-- From 0089 and 0215: an addition the patient refuses is not released and not shown as agreed.
CREATE OR REPLACE FUNCTION public.addition_release(p_key text, p_plan_item uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  t0 public.plan_items;
  t public.plan_items;
  c public.care_plans;
  v public.visits;
  q public.clinical_requests;
  k public.procedure_consents;
  v_collector uuid;
  v_id uuid;
BEGIN
  IF a.role NOT IN ('fo_cashier','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not release an addition' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('cashier') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the cashier is not available now' USING ERRCODE = '42501';
  END IF;
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: an active branch is needed' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'collector_staff_id' <> '{}'::jsonb OR coalesce(p ->> 'collector_staff_id', '') !~ '^[0-9a-fA-F-]{36}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: collector' USING ERRCODE = '22023';
  END IF;
  v_collector := (p ->> 'collector_staff_id')::uuid;
  -- The addition's request names its visit; lock the visit first, then the plan, the item and the request.
  SELECT x.* INTO t0 FROM public.plan_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_plan_item;
  SELECT x.* INTO q FROM public.clinical_requests x WHERE x.tenant_id = a.tenant_id AND x.id = t0.request_id;
  SELECT x.* INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = q.visit_id AND x.branch_id = a.branch_id FOR UPDATE;
  IF t0.id IS NULL OR q.id IS NULL OR v.id IS NULL OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: addition not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT x.* INTO c FROM public.care_plans x WHERE x.tenant_id = v.tenant_id AND x.id = t0.plan_id FOR UPDATE;
  SELECT x.* INTO t FROM public.plan_items x WHERE x.tenant_id = v.tenant_id AND x.id = p_plan_item FOR UPDATE;
  SELECT x.* INTO q FROM public.clinical_requests x WHERE x.tenant_id = v.tenant_id AND x.id = t.request_id FOR UPDATE;
  IF NOT public.addition_of_visit(v.tenant_id, v.id, t.id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: addition not found' USING ERRCODE = 'P0002';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  IF c.state <> 'active' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: plan_not_active' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.addition_releases x WHERE x.tenant_id = v.tenant_id AND x.plan_item_id = t.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: addition_already_released' USING ERRCODE = '55000';
  END IF;
  IF public.consent_refused(t.tenant_id, t.plan_id, t.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: consent_not_active' USING ERRCODE = '55000';
  END IF;
  -- The patient agreement (PR-11, CLIN-022): the plan's active consent covers the plan with the addition.
  SELECT x.* INTO k FROM public.procedure_consents x WHERE x.tenant_id = c.tenant_id AND x.plan_id = c.id AND x.state = 'active';
  IF k.id IS NULL OR public.consent_state(c.tenant_id, c.id) <> 'active' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: consent_not_active' USING ERRCODE = '55000';
  END IF;
  IF NOT (public.consent_staff_role(v.tenant_id, v_collector, v.branch_id, 'fo_cashier') OR public.consent_staff_role(v.tenant_id, v_collector, v.branch_id, 'manager')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: collector' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.addition_releases (tenant_id, branch_id, visit_id, plan_item_id, request_id, authorized_by, consent_id, collector_staff_id,
                                          released_by, released_as, command_key)
    VALUES (v.tenant_id, v.branch_id, v.id, t.id, q.id, q.decided_by, k.id, v_collector, a.staff_id, a.role, p_key)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a release with this key exists' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('approval', 'addition_release', v_id, 'success', 'addition_released');
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (v.tenant_id, v.branch_id, 'AdditionReleasedBeforePayment', 'addition_release', v_id, a.staff_id, a.role,
          jsonb_build_object('release_id', v_id, 'visit_id', v.id, 'plan_item_id', t.id, 'collector_staff_id', v_collector));
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.addition_visit_list(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  v public.visits;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND v.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('visit_id', v.id, 'branch_id', v.branch_id, 'closed', v.closed_at IS NOT NULL, 'payment', v.payment,
    'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, a.role = 'auditor'),
    'additions', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'plan_item_id', t.id, 'request_id', q.id, 'item_id', cv.item_id, 'name', cv.name, 'quantity', t.qty,
        'price', public.catalog_branch_price(cv.item_id, v.branch_id, clock_timestamp()),
        'consent_active', public.consent_state(t.tenant_id, t.plan_id) = 'active' AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id),
        'authorized_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = q.tenant_id AND s.id = q.decided_by),
        'release', (SELECT jsonb_build_object('id', r.id, 'released_at', r.released_at,
                      'released_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.released_by),
                      'collector', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.collector_staff_id))
                      FROM public.addition_releases r WHERE r.tenant_id = t.tenant_id AND r.plan_item_id = t.id),
        'invoice_line_id', (public.addition_line(v.tenant_id, v.id, t.id)).id,
        'invoice_id', (public.addition_line(v.tenant_id, v.id, t.id)).invoice_id,
        'paid', public.addition_paid(v.tenant_id, v.id, t.id),
        'session', EXISTS (SELECT 1 FROM public.visit_session_cover(v.tenant_id, v.id) c WHERE c.plan_item_id = t.id),
        'counted', EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id
                             AND e.state = 'finished' AND e.counted)) ORDER BY q.decided_at, t.id)
      FROM public.clinical_requests q
      JOIN public.plan_items t ON t.tenant_id = q.tenant_id AND t.id = q.added_item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
     WHERE q.tenant_id = v.tenant_id AND q.visit_id = v.id AND public.addition_of_visit(v.tenant_id, v.id, t.id)), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- ── 4. Readers ──
-- The list also carries the patient (for the allergies), and per plan the refused items and the contraindications nobody reviewed or that the doctor holds.
CREATE OR REPLACE FUNCTION public.consent_visits(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','nurse') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Persetujuan Tindakan' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object('today', today, 'branch_name', b.name, 'visits', coalesce((
    SELECT jsonb_agg(jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'closed', v.closed_at IS NOT NULL,
             'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'exam_state', e.state,
             'plans', (SELECT coalesce(jsonb_agg(jsonb_build_object('plan_id', c.id, 'title', c.title, 'consent', public.consent_state(c.tenant_id, c.id),
                         'refused', (SELECT count(*) FROM public.plan_items t WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND public.consent_refused(c.tenant_id, c.id, t.id)),
                         'unreviewed', (SELECT count(*) FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                                         WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND NULLIF(btrim(cv.contraindications), '') IS NOT NULL
                                           AND NOT public.consent_refused(c.tenant_id, c.id, t.id)
                                           AND NOT EXISTS (SELECT 1 FROM public.contraindication_reviews r WHERE r.tenant_id = t.tenant_id AND r.examination_id = e.id AND r.plan_item_id = t.id)),
                         'held', (SELECT count(*) FROM public.plan_items t JOIN public.contraindication_reviews r ON r.tenant_id = t.tenant_id AND r.examination_id = e.id AND r.plan_item_id = t.id AND r.decision = 'blocked'
                                   WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL)) ORDER BY c.created_at, c.id), '[]'::jsonb)
                         FROM public.care_plans c WHERE c.tenant_id = v.tenant_id AND c.state = 'active'
                          AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, pt.id))
                          AND EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL)))
             ORDER BY v.checked_in_at, v.id)
      FROM public.visits v
      JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
      JOIN public.examinations e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id
     WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id
       AND (v.closed_at IS NULL AND (v.checked_in_at AT TIME ZONE b.timezone)::date = today OR (v.closed_at AT TIME ZONE b.timezone)::date = today)), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.consent_visit(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
  pt public.patients;
  e public.examinations;
  v_today date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR NOT a.role IN ('doctor','nurse') OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = v.tenant_id AND id = public.patient_canonical(v.tenant_id, v.patient_id);
  SELECT * INTO e FROM public.examinations WHERE tenant_id = v.tenant_id AND visit_id = v.id;
  SELECT (clock_timestamp() AT TIME ZONE b.timezone)::date INTO v_today FROM public.branches b WHERE b.tenant_id = v.tenant_id AND b.id = v.branch_id;
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'consent_viewed');
  RETURN jsonb_build_object(
    'visit', jsonb_build_object('id', v.id, 'closed', v.closed_at IS NOT NULL, 'consent', v.consent),
    'patient', jsonb_build_object('id', pt.id, 'name', pt.full_name, 'mrn', pt.mrn,
                                  'guardian_required', pt.birth_date > (v_today - interval '18 years')::date OR pt.identity_type = 'newborn_via_guardian'),
    'examination', CASE WHEN e.id IS NULL THEN NULL ELSE jsonb_build_object('id', e.id, 'state', e.state, 'author_id', e.author_id) END,
    'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('plan_id', c.id, 'title', c.title, 'consent', public.consent_state(c.tenant_id, c.id),
               'items', (SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('plan_item_id', t.id, 'stage', t.stage, 'name', cv.name, 'qty', t.qty,
                           'dose_micro', t.dose_micro, 'dose_unit', t.dose_unit, 'has_contraindications', NULLIF(btrim(cv.contraindications), '') IS NOT NULL,
                           'refusal', (SELECT k.id FROM public.procedure_consents k JOIN public.procedure_consent_items ki ON ki.tenant_id = k.tenant_id AND ki.consent_id = k.id
                                      WHERE k.tenant_id = t.tenant_id AND k.plan_id = t.plan_id AND k.state = 'refused' AND ki.plan_item_id = t.id LIMIT 1),
                           'review', (SELECT r.decision FROM public.contraindication_reviews r WHERE r.tenant_id = t.tenant_id AND r.examination_id = e.id AND r.plan_item_id = t.id)))
                           ORDER BY t.stage, t.catalog_version_id, t.id), '[]'::jsonb)
                           FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                          WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL),
               'history', (SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('consent_id', k.id, 'version', k.version, 'state', k.state, 'signer', k.signer,
                           'guardian_name', k.guardian_name, 'captured_as', k.captured_as, 'captured_at', k.captured_at,
                           'captured_by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = k.tenant_id AND s.id = k.captured_by),
                           'superseded_at', k.superseded_at, 'withdrawn_at', k.withdrawn_at, 'withdraw_reason', k.withdraw_reason, 'refuse_reason', k.refuse_reason,
                           -- Set when another branch holds the document: only that branch opens it.
                           'branch_name', CASE WHEN k.branch_id <> v.branch_id THEN (SELECT kb.name FROM public.branches kb WHERE kb.tenant_id = k.tenant_id AND kb.id = k.branch_id) END,
                           'refused_items', CASE WHEN k.refuse_reason IS NOT NULL THEN (SELECT jsonb_agg(rv.name ORDER BY ki.stage, rv.name) FROM public.procedure_consent_items ki
                              JOIN public.catalog_versions rv ON rv.tenant_id = ki.tenant_id AND rv.id = ki.catalog_version_id WHERE ki.tenant_id = k.tenant_id AND ki.consent_id = k.id) END)) ORDER BY k.version DESC), '[]'::jsonb)
                           FROM public.procedure_consents k WHERE k.tenant_id = c.tenant_id AND k.plan_id = c.id))
             ORDER BY c.created_at, c.id)
        FROM public.care_plans c WHERE c.tenant_id = v.tenant_id AND c.state = 'active' AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, pt.id))), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- One signed consent or refusal as it was signed: the stored text, never the template of today. The signature itself comes from consent_signature (audited there).
CREATE FUNCTION public.consent_document(p_consent uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k public.procedure_consents;
BEGIN
  SELECT * INTO k FROM public.procedure_consents x WHERE x.tenant_id = public.app_tenant_id() AND x.id = p_consent;
  IF NOT FOUND OR NOT public.consent_readable(k.tenant_id, k.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: consent not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'procedure_consent', k.id, 'success', 'consent_document_viewed');
  RETURN (SELECT jsonb_build_object('consent_id', k.id, 'visit_id', k.visit_id, 'version', k.version, 'state', k.state, 'refusal', k.refuse_reason IS NOT NULL, 'text', k.consent_text, 'content_hash', k.content_hash,
            'signer', k.signer, 'guardian_name', k.guardian_name, 'guardian_relation', k.guardian_relation, 'captured_at', k.captured_at, 'captured_as', k.captured_as,
            'captured_by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = k.tenant_id AND s.id = k.captured_by),
            'superseded_at', k.superseded_at, 'withdrawn_at', k.withdrawn_at, 'withdraw_reason', k.withdraw_reason,
            'patient', jsonb_build_object('name', p.full_name, 'mrn', p.mrn, 'birth_date', p.birth_date),
            'clinic', (SELECT x.legal_name FROM public.tenants x WHERE x.id = k.tenant_id), 'branch_name', b.name, 'timezone', b.timezone,
            'reader_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = k.tenant_id AND s.id = public.app_staff_id()))
            FROM public.patients p, public.branches b
           WHERE p.tenant_id = k.tenant_id AND p.id = public.patient_canonical(k.tenant_id, k.patient_id) AND b.tenant_id = k.tenant_id AND b.id = k.branch_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_document(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.consent_document(uuid) TO clinic_app;--> statement-breakpoint
-- What each treatment of an open visit that has not begun still waits for: the same blockers as the room and the start. No amounts.
CREATE FUNCTION public.treatment_open_points(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR NOT a.role IN ('doctor','nurse','therapist','facility_head','records_officer') OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('closed', v.closed_at IS NOT NULL, 'steps', jsonb_build_object('selection', v.selection, 'payment', v.payment),
    'items', CASE WHEN v.closed_at IS NOT NULL THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'name', cv.name, 'stage', t.stage, 'blockers', to_jsonb(public.treatment_item_blockers(v, t.id))) ORDER BY t.stage, cv.name, t.id)
        FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
        JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       WHERE t.tenant_id = v.tenant_id AND t.removed_at IS NULL AND c.state = 'active'
         AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))
         AND public.treatment_item_listed(v, t.id)
         AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id)), '[]'::jsonb) END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_open_points(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_open_points(uuid) TO clinic_app;--> statement-breakpoint
-- From 0198. The records officer sees who still has to sign (patient, doctor, date), of the branch, without the visit to open.
CREATE OR REPLACE FUNCTION public.pemeriksaan_unsigned(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','facility_head','records_officer') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read unsigned examinations' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN (
    WITH d AS (
      SELECT e.id AS exam_id, e.author_id, v.id AS visit_id, v.checked_in_at, v.patient_id, v.tenant_id,
             today - (v.checked_in_at AT TIME ZONE b.timezone)::date AS days, row_number() OVER (ORDER BY v.checked_in_at, v.id) AS n
        FROM public.examinations e
        JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
       WHERE e.tenant_id = a.tenant_id AND e.branch_id = b.id AND e.state = 'draft'
         AND (a.role IN ('facility_head','records_officer') OR e.author_id = a.staff_id)
         AND (v.closed_at IS NOT NULL OR (v.checked_in_at AT TIME ZONE b.timezone)::date < today))
    SELECT jsonb_build_object('today', today, 'timezone', b.timezone, 'branch_name', b.name, 'total', (SELECT count(*) FROM d),
      'elsewhere', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_name', o.name, 'total', o.total) ORDER BY o.name, o.id)
          FROM (SELECT ob.id, ob.name, count(*) AS total
                  FROM public.examinations e
                  JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
                  JOIN public.branches ob ON ob.tenant_id = e.tenant_id AND ob.id = e.branch_id
                 WHERE a.role = 'doctor' AND e.tenant_id = a.tenant_id AND e.author_id = a.staff_id AND e.branch_id <> b.id AND e.state = 'draft'
                   AND public.app_branch_allowed(ob.id)
                   AND EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = a.tenant_id AND sb.staff_id = a.staff_id AND sb.role = a.role AND sb.branch_id = ob.id)
                   AND (v.closed_at IS NOT NULL OR (v.checked_in_at AT TIME ZONE ob.timezone)::date < (clock_timestamp() AT TIME ZONE ob.timezone)::date)
                 GROUP BY ob.id, ob.name) o), '[]'::jsonb),
      'exams', coalesce((SELECT jsonb_agg(CASE WHEN a.role = 'records_officer' THEN '{}'::jsonb ELSE jsonb_build_object('visit_id', d.visit_id) END || jsonb_build_object('exam_id', d.exam_id, 'checked_in_at', d.checked_in_at, 'days', d.days,
                 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'author_id', d.author_id, 'author_name', au.display_name) ORDER BY d.n)
          FROM d
          JOIN public.patients pt ON pt.tenant_id = d.tenant_id AND pt.id = public.patient_canonical(d.tenant_id, d.patient_id)
          JOIN public.staff au ON au.tenant_id = d.tenant_id AND au.id = d.author_id
         WHERE d.n <= 200), '[]'::jsonb)));
END
$$;--> statement-breakpoint
-- ── 5. Safety facts at every branch with an open visit (ACCESS-02): the current medicines, beside the allergies of patient_cautions ──
-- Whole clinic, but only while the patient has an open visit at the reader's active branch. Which further facts belong here waits for the responsible doctor.
CREATE FUNCTION public.patient_medicines(p_patient uuid) RETURNS jsonb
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
  RETURN jsonb_build_object(
    -- What the patient said last: at an intake (a value the doctor corrected counts as corrected), and to a doctor.
    'told', (SELECT jsonb_build_object('value', coalesce(w.corrected_value, f.value), 'at', i.sent_at)
               FROM public.intake_facts f JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id AND i.state = 'sent'
               LEFT JOIN LATERAL (SELECT x.* FROM public.intake_verifications x WHERE x.tenant_id = f.tenant_id AND x.fact_id = f.id ORDER BY x.verified_at DESC, x.id DESC LIMIT 1) w ON true
              WHERE f.tenant_id = a.tenant_id AND f.kind = 'medication' AND f.patient_id = ANY (v_ids) ORDER BY i.sent_at DESC, f.id DESC LIMIT 1),
    'told_doctor', (SELECT jsonb_build_object('answer', e.safety_answers #>> '{medication,a}', 'note', e.safety_answers #>> '{medication,note}', 'at', e.updated_at)
               FROM public.examinations e WHERE e.tenant_id = a.tenant_id AND e.patient_id = ANY (v_ids) AND e.safety_answers ? 'medication' ORDER BY e.updated_at DESC, e.id DESC LIMIT 1),
    -- Prescribed by the clinic in the last 90 days (provisional: change the interval here).
    'prescribed', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'signa', i.signa, 'external_use', i.external_use, 'signed_at', p.signed_at) ORDER BY p.signed_at DESC, i.added_at, i.id)
               FROM public.prescriptions p JOIN public.prescription_items i ON i.tenant_id = p.tenant_id AND i.prescription_id = p.id AND i.removed_at IS NULL
               JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id
              WHERE p.tenant_id = a.tenant_id AND p.patient_id = ANY (v_ids) AND p.state = 'signed' AND p.signed_at > clock_timestamp() - interval '90 days'), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_medicines(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_medicines(uuid) TO clinic_app;--> statement-breakpoint
-- ── 6. The copy of a record (ACCESS-02): the asking branch's records, or every branch's when the patient agreed ──
-- The records a request holds (from record_copy_rows, 0071).
CREATE FUNCTION public.record_copy_scoped(q public.record_copy_requests) RETURNS SETOF public.examinations
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT e.* FROM public.record_copy_rows(q.tenant_id, public.patient_canonical(q.tenant_id, q.patient_id)) e WHERE q.all_branches IS NOT FALSE OR e.branch_id = q.branch_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_scoped(public.record_copy_requests) FROM PUBLIC;--> statement-breakpoint
-- p_consented_on: the day the patient agreed that records of other branches go along; null: not agreed. The caller is who recorded it.
CREATE FUNCTION public.record_copy_request(p_patient uuid, p_reason text, p_consented_on date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.record_copy_actor();
  v_canon uuid;
  v_count integer;
  v_id uuid;
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  v_canon := public.patient_canonical(a.tenant_id, p_patient);
  IF NOT EXISTS (SELECT 1 FROM public.patients WHERE tenant_id = a.tenant_id AND id = v_canon)
     OR NOT EXISTS (SELECT 1 FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id
                     AND x.patient_id = ANY (public.patient_cluster(a.tenant_id, v_canon))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  -- The patient agrees on a day that has come, on the branch's calendar, and not before their first visit (a mistyped year).
  IF p_consented_on > (SELECT (clock_timestamp() AT TIME ZONE b.timezone)::date FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id) OR NOT isfinite(p_consented_on)
     OR p_consented_on < (SELECT min((x.checked_in_at AT TIME ZONE b.timezone)::date) FROM public.visits x JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id
                           WHERE x.tenant_id = a.tenant_id AND x.patient_id = ANY (public.patient_cluster(a.tenant_id, v_canon))) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: consented_on' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) INTO v_count FROM public.record_copy_rows(a.tenant_id, v_canon) e WHERE p_consented_on IS NOT NULL OR e.branch_id = a.branch_id;
  INSERT INTO public.record_copy_requests (tenant_id, branch_id, patient_id, record_count, reason, requested_by, requested_as, all_branches, consented_on)
  VALUES (a.tenant_id, a.branch_id, v_canon, v_count, btrim(p_reason), a.staff_id, a.role, p_consented_on IS NOT NULL, p_consented_on)
  RETURNING id INTO v_id;
  PERFORM public.audit_append('export', 'record_copy_request', v_id, 'success', CASE WHEN p_consented_on IS NULL THEN 'record_copy_produced' ELSE 'record_copy_produced_all_branches' END);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.branch_id, 'RecordCopyRequested', 'record_copy_request', v_id, jsonb_build_object('request_id', v_id, 'patient_id', v_canon));
  RETURN jsonb_build_object('request_id', v_id, 'record_count', v_count);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_request(uuid, text, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_copy_request(uuid, text, date) TO clinic_app;--> statement-breakpoint
-- The call without the question (an older page): no consent was asked, so only the asking branch.
CREATE OR REPLACE FUNCTION public.record_copy_request(p_patient uuid, p_reason text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.record_copy_request(p_patient, p_reason, NULL::date)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.record_copy_outdated(q public.record_copy_requests) RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  SELECT count(*) > q.record_count OR coalesce(bool_or(e.signed_at > q.requested_at
      OR EXISTS (SELECT 1 FROM public.record_versions v WHERE v.tenant_id = e.tenant_id AND v.examination_id = e.id AND v.created_at > q.requested_at)
      OR EXISTS (SELECT 1 FROM public.record_addenda d WHERE d.tenant_id = e.tenant_id AND d.examination_id = e.id AND d.created_at > q.requested_at)
      OR EXISTS (SELECT 1 FROM public.prescriptions p WHERE p.tenant_id = e.tenant_id AND p.visit_id = e.visit_id AND p.signed_at > q.requested_at)
      OR EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = e.tenant_id AND x.visit_id = e.visit_id AND x.finished_at > q.requested_at)
      OR EXISTS (SELECT 1 FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.visit_id = e.visit_id AND n.signed_at > q.requested_at)), false)
    FROM public.record_copy_scoped(q) e
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.record_copy_data(p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.record_copy_actor();
  q public.record_copy_requests;
  pt public.patients;
BEGIN
  SELECT * INTO q FROM public.record_copy_requests x WHERE x.tenant_id = a.tenant_id AND x.id = p_request;
  IF NOT FOUND OR q.branch_id <> a.branch_id OR q.requested_by <> a.staff_id AND NOT EXISTS (
       SELECT 1 FROM public.record_copy_tasks t JOIN public.data_subject_requests r ON r.tenant_id = t.tenant_id AND r.id = t.request_id
         JOIN LATERAL public.record_copy_task_copy(t) c ON c.id = q.id
        WHERE t.tenant_id = a.tenant_id AND t.branch_id = a.branch_id
          AND (t.approved_at IS NULL AND r.state <> 'closed' OR t.approved_at > clock_timestamp() - interval '30 days')) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: copy request not found' USING ERRCODE = 'P0002';
  END IF;
  -- The content is read now: after a later signature it would not be what stands in the file.
  IF q.requested_by <> a.staff_id AND public.record_copy_outdated(q) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: copy_outdated' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = q.tenant_id AND id = q.patient_id;
  PERFORM public.audit_append('export', 'record_copy_request', q.id, 'success', 'record_copy_rendered');
  RETURN jsonb_build_object(
    'request_id', q.id, 'requested_at', q.requested_at,
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = q.tenant_id AND b.id = q.branch_id),
    'patient', jsonb_build_object('name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date),
    'scope', jsonb_build_object('all_branches', q.all_branches, 'consented_on', q.consented_on, 'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = q.tenant_id AND b.id = q.branch_id)),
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
                                                 'performer', (SELECT display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.performer_staff_id),
                                                 'notes', coalesce((SELECT jsonb_agg(jsonb_build_object('version', n.version, 'kind', n.kind, 'body', n.body, 'reason', n.reason, 'signed_at', n.signed_at,
                                                               'signed_as', n.signed_as, 'content_hash', n.content_hash, 'signed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = n.tenant_id AND s.id = n.signed_by)) ORDER BY n.version)
                                                             FROM public.treatment_notes n WHERE n.tenant_id = x.tenant_id AND n.execution_id = x.id AND n.signed_at IS NOT NULL), '[]'::jsonb))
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
                                            WHERE p.tenant_id = e.tenant_id AND p.visit_id = e.visit_id AND p.state = 'signed'), '[]'::jsonb),
                 'addenda', public.record_addenda_json(e.tenant_id, e.id))
                 ORDER BY e.signed_at, e.id)
               FROM public.record_copy_scoped(q) e
               CROSS JOIN LATERAL public.record_current(e.tenant_id, e.id) cur
               JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
               JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
-- From 0239. left_out: the patient has signed records at another branch that this copy does not hold.
CREATE OR REPLACE FUNCTION public.record_copy_task_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- The tasks of the active branch: the open ones, and those approved in the last 30 days.
DECLARE
  a record := public.record_copy_actor();
  v_now timestamptz := clock_timestamp();
BEGIN
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'patient_id', t.patient_id, 'patient_name', p.full_name, 'mrn', p.mrn, 'sent_at', t.sent_at, 'due_at', t.due_at,
      'approved_at', t.approved_at, 'approved_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id = t.approved_by),
      'copy', CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('id', c.id, 'at', c.requested_at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.requested_by),
              'records', c.record_count, 'outdated', c.outdated, 'all_branches', c.all_branches, 'consented_on', c.consented_on, 'left_out', c.left_out) END,
      'may_approve', t.approved_at IS NULL AND c.id IS NOT NULL AND NOT c.outdated AND (a.role = 'doctor' OR a.role = 'facility_head' AND v_now >= t.sent_at + interval '48 hours'))
      ORDER BY t.approved_at NULLS FIRST, t.due_at, t.id), '[]'::jsonb)
    FROM public.record_copy_tasks t
    JOIN public.patients p ON p.tenant_id = t.tenant_id AND p.id = t.patient_id
    JOIN public.data_subject_requests r ON r.tenant_id = t.tenant_id AND r.id = t.request_id
    LEFT JOIN LATERAL (SELECT q.*, public.record_copy_outdated(q) AS outdated,
                         q.all_branches IS FALSE AND EXISTS (SELECT 1 FROM public.record_copy_rows(q.tenant_id, public.patient_canonical(q.tenant_id, q.patient_id)) e WHERE e.branch_id <> q.branch_id) AS left_out FROM public.record_copy_task_copy(t) q) c ON true
   WHERE t.tenant_id = a.tenant_id AND t.branch_id = a.branch_id AND (t.approved_at IS NULL AND r.state <> 'closed' OR t.approved_at > v_now - interval '30 days'));
END $function$;--> statement-breakpoint
-- ── 7. A refused treatment is not sold: the plan says so to whoever offers it, the choice refuses it, and refused after the choice nothing of it is left to bill ──
-- From 0070. The fact only (refused: true), never the reason: the Beauty Consultant and the cashier read this projection.
CREATE OR REPLACE FUNCTION public.exam_plans_json(p_tenant uuid, p_patient uuid, p_branch uuid, p_full boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'state', c.state, 'created_at', c.created_at)
           || CASE WHEN p_full THEN jsonb_build_object('condition', c.condition, 'created_exam_id', c.created_exam_id) ELSE '{}'::jsonb END
           || jsonb_build_object('items', coalesce((
                SELECT jsonb_agg(x.j ORDER BY x.stage, x.created_at, x.id) FROM (
                  SELECT t.stage, t.created_at, t.id, jsonb_build_object('id', t.id, 'stage', t.stage, 'item_id', it.id, 'version_id', cv.id,
                           'name', cv.name, 'kind', it.kind, 'qty', t.qty, 'unit_price', pr.price, 'line_total', t.qty * pr.price)
                         || CASE WHEN p_full THEN jsonb_strip_nulls(jsonb_build_object('dose_micro', t.dose_micro, 'dose_unit', t.dose_unit, 'note', t.note, 'examination_id', t.examination_id)) ELSE '{}'::jsonb END
                         || CASE WHEN public.consent_refused(t.tenant_id, t.plan_id, t.id) THEN '{"refused": true}'::jsonb ELSE '{}'::jsonb END AS j
                    FROM public.plan_items t
                    JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                    JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
                    CROSS JOIN LATERAL (SELECT public.catalog_branch_price(it.id, p_branch) AS price) pr
                   WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL) x), '[]'::jsonb))
           ORDER BY c.created_at, c.id), '[]'::jsonb)
    FROM public.care_plans c
   WHERE c.tenant_id = p_tenant AND c.state = 'active'
     AND c.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
$$;--> statement-breakpoint
-- From 0156. New: item_refused.
CREATE OR REPLACE FUNCTION public.selection_confirm(p_key text, p_visit uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['bc','doctor','fo_cashier']);
  v public.visits := public.pharmacy_visit_locked(a.tenant_id, a.branch_id, p_visit);
  v_canon uuid;
  v_sel uuid;
  v_guide uuid;
  v_close uuid;
  v_e jsonb;
  v_pi public.plan_items;
  v_ver uuid;
  v_qty numeric;
  v_kind text;
  v_cat uuid;
  v_si uuid;
  v_stock uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'items' - 'guiding_bc_id' - 'closing_bc_id' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'items') NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: selection' USING ERRCODE = '22023';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the visit is closed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.selections s WHERE s.tenant_id = v.tenant_id AND s.visit_id = v.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the selection of this visit is confirmed' USING ERRCODE = '55000';
  END IF;
  -- HYG-AUDIT-22: the doctor path (Kirim ke Kasir on the exam sheet) is for a visit no BC accompanies. Only the examining
  -- doctor, after signing, and only while no intake exists. The visit row is locked above and intake_open now locks it
  -- before it looks for or writes an intake, so a BC opening the intake and the doctor confirming cannot both pass.
  IF a.role = 'doctor' THEN
    IF NOT EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.author_id = a.staff_id) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: only the examining doctor confirms' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.author_id = a.staff_id AND e.state = 'signed') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the examination is not signed' USING ERRCODE = '55000';
    END IF;
    IF v.intake <> 'not_started' OR EXISTS (SELECT 1 FROM public.intakes i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a BC accompanies this visit' USING ERRCODE = '55000';
    END IF;
  END IF;
  BEGIN
    v_guide := NULLIF(p ->> 'guiding_bc_id', '')::uuid;
    v_close := NULLIF(p ->> 'closing_bc_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: staff' USING ERRCODE = '22023';
  END;
  IF a.role = 'bc' THEN
    v_guide := coalesce(v_guide, a.staff_id);
    v_close := coalesce(v_close, a.staff_id);
  END IF;
  IF v_guide IS NOT NULL AND NOT public.consent_staff_role(v.tenant_id, v_guide, v.branch_id, 'bc')
     OR v_close IS NOT NULL AND NOT public.consent_staff_role(v.tenant_id, v_close, v.branch_id, 'bc') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: a guiding or closing BC is a BC of the branch' USING ERRCODE = '22023';
  END IF;
  v_canon := public.patient_canonical(v.tenant_id, v.patient_id);
  BEGIN
    INSERT INTO public.selections (tenant_id, branch_id, visit_id, patient_id, guiding_bc_staff_id, closing_bc_staff_id, command_key, confirmed_by, confirmed_as)
    VALUES (v.tenant_id, v.branch_id, v.id, v_canon, v_guide, v_close, p_key, a.staff_id, a.role) RETURNING id INTO v_sel;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a selection with this key exists' USING ERRCODE = '23505';
  END;
  FOR v_e IN SELECT x FROM jsonb_array_elements(p -> 'items') x LOOP
    IF jsonb_typeof(v_e) IS DISTINCT FROM 'object' OR v_e - 'plan_item_id' - 'catalog_version_id' - 'quantity' <> '{}'::jsonb
       OR (v_e ? 'plan_item_id') = (v_e ? 'catalog_version_id') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: an item names a plan item or a product version' USING ERRCODE = '22023';
    END IF;
    v_pi := NULL;
    BEGIN
      IF v_e ? 'plan_item_id' THEN
        SELECT * INTO v_pi FROM public.plan_items x WHERE x.tenant_id = v.tenant_id AND x.id = (v_e ->> 'plan_item_id')::uuid;
        v_ver := v_pi.catalog_version_id;
        v_qty := coalesce((v_e ->> 'quantity')::numeric, v_pi.qty);
      ELSE
        v_ver := (v_e ->> 'catalog_version_id')::uuid;
        v_qty := (v_e ->> 'quantity')::numeric;
      END IF;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: item' USING ERRCODE = '22023';
    END;
    IF v_e ? 'plan_item_id' AND (v_pi.id IS NULL OR v_pi.removed_at IS NOT NULL OR NOT EXISTS (
         SELECT 1 FROM public.care_plans c WHERE c.tenant_id = v_pi.tenant_id AND c.id = v_pi.plan_id AND c.state = 'active'
            AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, v_canon)))) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: plan item not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_pi.id IS NOT NULL AND public.consent_refused(v_pi.tenant_id, v_pi.plan_id, v_pi.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_refused' USING ERRCODE = '55000';
    END IF;
    IF v_qty IS NULL OR NOT (v_qty > 0 AND v_qty <= 1000 AND scale(v_qty) <= 4) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: quantity' USING ERRCODE = '22023';
    END IF;
    SELECT it.kind, it.id INTO v_kind, v_cat FROM public.catalog_versions cv JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
     WHERE cv.tenant_id = v.tenant_id AND cv.id = v_ver AND (cv.state = 'active' OR v_pi.id IS NOT NULL AND cv.state IN ('active','superseded'));
    IF v_kind IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: catalog version not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_kind NOT IN ('service','product') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: services and products only' USING ERRCODE = '22023';
    END IF;
    IF public.pharmacy_special(v.tenant_id, v_cat) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
    END IF;
    PERFORM public.catalog_version_reference(v_ver);
    BEGIN
      INSERT INTO public.selection_items (tenant_id, branch_id, visit_id, selection_id, kind, plan_item_id, catalog_version_id, quantity)
      VALUES (v.tenant_id, v.branch_id, v.id, v_sel, v_kind, v_pi.id, v_ver, v_qty) RETURNING id INTO v_si;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: a plan item is selected once' USING ERRCODE = '22023';
    END;
    IF v_kind = 'product' THEN
      SELECT si.id INTO v_stock FROM public.stock_items si WHERE si.tenant_id = v.tenant_id AND si.catalog_item_id = v_cat AND si.active;
      IF v_stock IS NULL THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: product_without_stock_item' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.dispensings (tenant_id, branch_id, visit_id, patient_id, selection_item_id, stock_item_id, quantity)
      VALUES (v.tenant_id, v.branch_id, v.id, v_canon, v_si, v_stock, v_qty);
    END IF;
  END LOOP;
  UPDATE public.visits SET selection = 'done' WHERE tenant_id = v.tenant_id AND id = v.id;
  PERFORM public.pharmacy_visit_steps(v.tenant_id, v.id);
  PERFORM public.audit_append('settings_change', 'selection', v_sel, 'success', 'selection_confirmed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v.branch_id, 'ItemsSelected', 'selection', v_sel, jsonb_build_object('selection_id', v_sel, 'visit_id', v.id));
  RETURN v_sel;
END
$$;--> statement-breakpoint
-- From 0232. New: a chosen treatment the patient refuses. A product keeps its own mark (tidak diambil), because the pharmacy holds it.
CREATE OR REPLACE FUNCTION public.selection_item_dropped(si public.selection_items) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT si.kind = 'service' AND EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = si.tenant_id AND t.id = si.plan_item_id AND public.consent_refused(t.tenant_id, t.plan_id, t.id))
           AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = si.tenant_id AND e.visit_id = si.visit_id AND e.plan_item_id = si.plan_item_id) -- given here before it was refused elsewhere: still billed
    OR si.kind = 'product' AND EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = si.tenant_id AND d.selection_item_id = si.id AND d.queued_at >= public.product_gate_from()
           AND (d.state = 'cancelled' OR d.state <> 'handed' AND EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = d.tenant_id AND n.dispensing_id = d.id AND n.ended_at IS NULL)))
$$;
