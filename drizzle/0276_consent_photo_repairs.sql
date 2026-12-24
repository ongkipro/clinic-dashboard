-- 0276_consent_photo_repairs: c-care-2, second pass over 0271 (RULES-BUILD P23)
--   1. The cost on the sheet: a session of a package the patient holds, or already done from one, costs nothing; a later visit asks for no new consent only because
--      the price list shows an amount. A real bill that is higher still does.
--   2. The doctor's explanation is bound to the treatments, not to the price: the front desk choosing a package or a price change no longer undoes it. It is bound to
--      the plan items themselves, so an item taken out and added again needs its product and area again.
--   3. Another product or area is compared per consented item with the newest explanation, only while the rule runs.
--   4. Withdrawals from before the start date ask for no paper.
--   5. The witness is stored when the signature is taken: a licensed doctor or nurse other than who explained.
-- Expand-only. Older rows hold null in procedure_consents.witnessed and name no witness.

ALTER TABLE "procedure_consents" ADD COLUMN "witnessed" boolean;--> statement-breakpoint

-- Whether a session of a package the patient holds is left for this item: the n-th open item of a service needs n sessions.
-- lazy: packages shared by another patient and other plans of the same service are not counted; count them when a clinic sells shared courses.
CREATE FUNCTION public.consent_item_in_package(t public.plan_items) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT t.qty = 1 AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.plan_item_id = t.id)
    AND (SELECT count(*) FROM public.plan_items o WHERE o.tenant_id = t.tenant_id AND o.plan_id = t.plan_id AND o.removed_at IS NULL AND o.qty = 1 AND (o.stage, o.id) <= (t.stage, t.id)
            AND public.package_plan_service(o.tenant_id, o.id) = public.package_plan_service(t.tenant_id, t.id) AND NOT public.consent_refused(o.tenant_id, o.plan_id, o.id)
            AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = o.tenant_id AND e.plan_item_id = o.id)
            AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state <> 'void' WHERE l.tenant_id = o.tenant_id AND l.plan_item_id = o.id))
     <= (SELECT count(*) FROM public.care_plans c JOIN public.packages pk ON pk.tenant_id = c.tenant_id AND pk.state = 'active' AND public.package_ends_at(pk) > clock_timestamp()
                AND pk.patient_id = ANY (public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, c.patient_id)))
           JOIN public.package_sessions s ON s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state IN ('available','reserved') AND s.reserved_execution_id IS NULL
                AND s.service_item_id = public.package_plan_service(t.tenant_id, t.id)
          WHERE c.tenant_id = t.tenant_id AND c.id = t.plan_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_item_in_package(public.plan_items) FROM PUBLIC;--> statement-breakpoint
-- basis 'billed': a bill line names the amount; 'price': only the branch's price list does.
CREATE OR REPLACE FUNCTION public.consent_item_cost(p_tenant uuid, p_branch uuid, t public.plan_items, OUT cost bigint, OUT basis text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN x.basis IN ('free','package') THEN 0 WHEN x.line IS NOT NULL THEN x.line WHEN x.held THEN 0 ELSE x.list END,
         CASE WHEN x.basis IS NOT NULL THEN x.basis WHEN x.line IS NOT NULL THEN 'billed' WHEN x.held THEN 'package' WHEN x.list IS NULL THEN 'unknown' ELSE 'price' END
    FROM (SELECT
      CASE WHEN EXISTS (SELECT 1 FROM public.visit_free_items f JOIN public.visits v ON v.tenant_id = f.tenant_id AND v.id = f.visit_id
                         WHERE f.tenant_id = p_tenant AND f.plan_item_id = t.id AND f.withdrawn_at IS NULL
                           AND (v.closed_at IS NULL OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = f.tenant_id AND e.visit_id = f.visit_id AND e.plan_item_id = t.id))) THEN 'free'
           WHEN EXISTS (SELECT 1 FROM public.visit_package_choices c JOIN public.visits v ON v.tenant_id = c.tenant_id AND v.id = c.visit_id AND v.closed_at IS NULL
                         WHERE c.tenant_id = p_tenant AND c.plan_item_id = t.id AND c.withdrawn_at IS NULL)
             OR EXISTS (SELECT 1 FROM public.care_plans cp JOIN public.visits v ON v.tenant_id = cp.tenant_id AND v.closed_at IS NULL
                           AND v.patient_id = ANY (public.patient_cluster(cp.tenant_id, public.patient_canonical(cp.tenant_id, cp.patient_id)))
                         WHERE cp.tenant_id = p_tenant AND cp.id = t.plan_id AND (public.package_covering_session(v.tenant_id, v.id, t.id)).id IS NOT NULL)
             OR EXISTS (SELECT 1 FROM public.treatment_executions e JOIN public.package_sessions s ON s.tenant_id = e.tenant_id AND s.reserved_execution_id = e.id
                         WHERE e.tenant_id = p_tenant AND e.plan_item_id = t.id) THEN 'package' END AS basis,
      public.consent_item_in_package(t) AS held,
      (SELECT ceil(l.unit_price * l.quantity)::bigint FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state <> 'void'
        WHERE l.tenant_id = p_tenant AND l.plan_item_id = t.id ORDER BY l.created_at DESC, l.id DESC LIMIT 1) AS line,
      (SELECT ceil(public.catalog_branch_price(cv.item_id, p_branch) * public.treatment_item_units(p_tenant, NULL, t.id))::bigint
         FROM public.catalog_versions cv WHERE cv.tenant_id = p_tenant AND cv.id = t.catalog_version_id) AS list) x
$$;--> statement-breakpoint
-- DRAFT wording, as in 0271; without the dash.
CREATE OR REPLACE FUNCTION public.consent_frame_item(p_stage integer, p_name text, p_qty integer, p_dose text, p_scope text, p_body text, p_contra text, p_cost bigint, p_basis text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT format(E'\nTahap %s: %s × %s%s%s\n%s%s\nPerkiraan biaya: %s.', p_stage, p_name, p_qty, p_dose,
    CASE WHEN p_scope IS NULL THEN '' ELSE E'\nProduk dan area: ' || p_scope END,
    coalesce(nullif(btrim(p_body), ''), 'Saya telah mendapat penjelasan tentang tujuan, cara, dan manfaat tindakan ini, kemungkinan efek sampingnya termasuk yang jarang tetapi berat, serta pilihan lain termasuk tidak menjalani tindakan.'),
    CASE WHEN nullif(btrim(p_contra), '') IS NULL THEN '' ELSE E'\nKontraindikasi: ' || btrim(p_contra) END,
    CASE p_basis WHEN 'free' THEN 'tanpa biaya' WHEN 'package' THEN 'memakai paket yang sudah dibeli' WHEN 'unknown' THEN 'belum ada harganya di cabang ini' ELSE public.consent_rupiah(p_cost) END)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.consent_sheet(v public.visits, p_plan uuid, OUT rule boolean, OUT base_hash text, OUT x public.procedure_explanations, OUT body text)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  rule := public.consent_rule_on(v.tenant_id, v.branch_id, 'text');
  body := CASE WHEN rule THEN public.consent_text_full(v.tenant_id, p_plan, v.branch_id, '{}'::jsonb) ELSE public.consent_text_of(v.tenant_id, p_plan) END;
  -- What the doctor explained: the treatments with their own texts, the condition and the plan items; not the price, which the patient reads and agrees to.
  base_hash := encode(sha256(convert_to(CASE WHEN rule THEN 'teks-baru' || E'\n' || public.consent_text_of(v.tenant_id, p_plan)
      || (SELECT E'\n' || c.condition || E'\n' || coalesce(string_agg(t.id::text, ',' ORDER BY t.id), '') FROM public.care_plans c
            LEFT JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id)
           WHERE c.tenant_id = v.tenant_id AND c.id = p_plan GROUP BY c.id, c.condition)
      ELSE body END, 'UTF8')), 'hex');
  SELECT * INTO x FROM public.procedure_explanations e WHERE e.tenant_id = v.tenant_id AND e.plan_id = p_plan AND e.visit_id = v.id ORDER BY e.explained_at DESC, e.id DESC LIMIT 1;
  IF x.base_hash IS DISTINCT FROM base_hash THEN
    x := NULL;
  ELSIF rule AND x.scopes <> '{}'::jsonb THEN
    body := public.consent_text_full(v.tenant_id, p_plan, v.branch_id, x.scopes);
  END IF;
END
$$;--> statement-breakpoint
-- A signed consent no longer covers the plan when an item that has not been started costs more now, or the doctor named another product or area for it afterwards.
CREATE OR REPLACE FUNCTION public.consent_terms_changed(k public.procedure_consents) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.consent_rule_on(k.tenant_id, k.branch_id, 'text') AND EXISTS (
    SELECT 1 FROM public.procedure_consent_items ci
      JOIN public.plan_items t ON t.tenant_id = ci.tenant_id AND t.id = ci.plan_item_id AND t.removed_at IS NULL
     CROSS JOIN LATERAL public.consent_item_cost(t.tenant_id, k.branch_id, t) now_
      LEFT JOIN LATERAL (SELECT n.scopes FROM public.procedure_explanations n WHERE n.tenant_id = k.tenant_id AND n.plan_id = k.plan_id AND n.explained_at > k.captured_at AND n.scopes <> '{}'::jsonb -- an explanation under the old text names nothing
                          ORDER BY n.explained_at DESC, n.id DESC LIMIT 1) n ON true
     WHERE ci.tenant_id = k.tenant_id AND ci.consent_id = k.id
       AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.plan_item_id = t.id)
       AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id)
       -- Signed as costing nothing (package, linked care): the price list alone is no rise, a bill is.
       AND (ci.estimated_cost IS NOT NULL AND now_.cost > ci.estimated_cost AND NOT (ci.estimated_cost = 0 AND now_.basis = 'price')
         OR n.scopes IS NOT NULL AND n.scopes ->> t.id::text IS DISTINCT FROM ci.scope))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.consent_visit_notes(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
  pt public.patients;
  v_people uuid[];
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR a.role NOT IN ('doctor','nurse','therapist','facility_head') OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = v.tenant_id AND id = public.patient_canonical(v.tenant_id, v.patient_id);
  v_people := public.patient_cluster(v.tenant_id, pt.id);
  RETURN jsonb_build_object('rule', public.consent_rule_on(v.tenant_id, v.branch_id, 'text'),
    'minor', coalesce(pt.birth_date > (public.safety_today(v.tenant_id, v.branch_id) - interval '18 years')::date, false) OR pt.identity_type = 'newborn_via_guardian',
    'cosmetic', coalesce((SELECT jsonb_agg(DISTINCT cv.name) FROM public.care_plans c JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
        JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id AND cv.category IN ('filler','toxin')
       WHERE c.tenant_id = v.tenant_id AND c.state = 'active' AND c.patient_id = ANY (v_people)), '[]'::jsonb),
    'unwritten', coalesce((SELECT jsonb_agg(k.id) FROM public.procedure_consents k WHERE k.tenant_id = v.tenant_id AND k.branch_id = v.branch_id AND k.patient_id = ANY (v_people)
        AND k.state = 'withdrawn' AND k.refuse_reason IS NULL
        AND (SELECT (k.withdrawn_at AT TIME ZONE b.timezone)::date FROM public.branches b WHERE b.tenant_id = k.tenant_id AND b.id = k.branch_id) >= public.consent_rule_from(k.tenant_id, k.branch_id, 'text') -- only from the start date
        AND NOT EXISTS (SELECT 1 FROM public.procedure_consent_withdrawals w WHERE w.tenant_id = k.tenant_id AND w.consent_id = k.id)), '[]'::jsonb));
END
$$;--> statement-breakpoint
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
  s record;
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
CREATE OR REPLACE FUNCTION public.consent_document(p_consent uuid) RETURNS jsonb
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
            'witness', coalesce(k.witnessed, false), 'explained_at', x.explained_at, 'explained_by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = k.tenant_id AND s.id = x.explained_by),
            'withdrawal', (SELECT jsonb_build_object('text', w.withdrawal_text, 'signature', encode(w.signature_png, 'base64'), 'unsigned_reason', w.unsigned_reason, 'recorded_at', w.recorded_at, 'recorded_as', w.recorded_as,
                             'recorded_by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = w.tenant_id AND s.id = w.recorded_by))
                             FROM public.procedure_consent_withdrawals w WHERE w.tenant_id = k.tenant_id AND w.consent_id = k.id),
            'superseded_at', k.superseded_at, 'withdrawn_at', k.withdrawn_at, 'withdraw_reason', k.withdraw_reason,
            'patient', jsonb_build_object('name', p.full_name, 'mrn', p.mrn, 'birth_date', p.birth_date),
            'clinic', (SELECT x.legal_name FROM public.tenants x WHERE x.id = k.tenant_id), 'branch_name', b.name, 'timezone', b.timezone,
            'reader_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = k.tenant_id AND s.id = public.app_staff_id()))
            FROM public.patients p CROSS JOIN public.branches b
            LEFT JOIN public.procedure_explanations x ON x.tenant_id = k.tenant_id AND x.id = k.explanation_id
           WHERE p.tenant_id = k.tenant_id AND p.id = public.patient_canonical(k.tenant_id, k.patient_id) AND b.tenant_id = k.tenant_id AND b.id = k.branch_id);
END
$$;
