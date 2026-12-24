-- 0335_consent_switch_doctor: q-privacy
-- Decisions 10 and 12 (DECIDED-q-privacy.md). UU 17/2023 Pasal 293, Permenkes 290/2008 Pasal 5, 7, 9, 13, 16. REVIEW_REQUIRED (R3, clinical signing).
-- 1. The clinic's responsible doctor switches the new consent text on per branch with own name and date; a lawyer's name is optional. Rows of before stay.
-- 2. The sheet names every point: the reason (Indikasi of the service), the risks of the alternatives, and what happens when it is not done.
-- 3. Services whose own text lacks one of those lines are listed for the responsible doctor.
-- 4. The page is told whether the signature will count as witnessed (nothing is blocked; the rule itself is 0276).
-- 5. For a patient under 18 the parent or guardian signs one more paragraph under the new text.
-- Signed consents keep the text they were signed with. Expand only.
ALTER TABLE "consent_rule_starts" ADD COLUMN "responsible_name" text;
--> statement-breakpoint
ALTER TABLE "consent_rule_starts" ADD COLUMN "responsible_on" date;
--> statement-breakpoint
ALTER TABLE "consent_rule_starts" DROP CONSTRAINT "consent_rule_starts_check";
--> statement-breakpoint
ALTER TABLE "consent_rule_starts" ADD CONSTRAINT "consent_rule_starts_check" CHECK ("consent_rule_starts"."rule" in ('text','bc_body_photos') and length(btrim("consent_rule_starts"."reason")) between 3 and 500
      and num_nonnulls("consent_rule_starts"."responsible_name", "consent_rule_starts"."responsible_on") in (0, 2)
      and CASE WHEN "consent_rule_starts"."rule" = 'text' and "consent_rule_starts"."starts_on" is not null THEN "consent_rule_starts"."responsible_name" is not null or num_nonnulls("consent_rule_starts"."read_by", "consent_rule_starts"."read_on") = 2
        ELSE num_nonnulls("consent_rule_starts"."responsible_name", "consent_rule_starts"."read_by", "consent_rule_starts"."read_on") = 0 END
      and ("consent_rule_starts"."responsible_name" is null or length(btrim("consent_rule_starts"."responsible_name")) between 3 and 120)
      and ("consent_rule_starts"."read_by" is null or length(btrim("consent_rule_starts"."read_by")) between 3 and 120));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.consent_rule_set(p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['facility_head'], p_branch);
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
  v_rule text := p ->> 'rule';
  v_from date;
  v_read date;
  v_by text;
  v_lawyer text;
  v_id uuid;
BEGIN
  IF v_rule IS NULL OR v_rule NOT IN ('text','bc_body_photos') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: rule' USING ERRCODE = '22023';
  END IF;
  IF nullif(p ->> 'from', '') IS NOT NULL THEN
    v_from := public.safety_date(p, 'from');
    IF v_from < v_today THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: from' USING ERRCODE = '22023';
    END IF;
    -- The newest row decides: a later date on a running rule would stop it until then.
    IF public.consent_rule_on(a.tenant_id, a.branch_id, v_rule) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_on' USING ERRCODE = '55000';
    END IF;
    IF v_rule = 'text' THEN
      -- 0335: the responsible doctor answers for the text with name and date; a lawyer's name is optional.
      v_by := public.safety_text(p, 'responsible', 3, 120, true);
      v_read := public.safety_date(p, 'responsible_on');
      IF v_read > v_today THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: responsible_on' USING ERRCODE = '22023';
      END IF;
      v_lawyer := public.safety_text(p, 'lawyer', 3, 120, false);
    END IF;
  END IF;
  INSERT INTO public.consent_rule_starts (tenant_id, branch_id, rule, starts_on, read_by, responsible_name, responsible_on, reason, set_by)
  VALUES (a.tenant_id, a.branch_id, v_rule, v_from, v_lawyer, v_by, v_read,
          public.safety_text(p, 'reason', 3, 500, true), a.staff_id) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'consent_rule', v_id, 'success', 'consent_rule_set');
  RETURN v_id;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.consent_frame(p_title text, p_condition text, p_items text, p_total bigint) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'PERSETUJUAN TINDAKAN KEDOKTERAN' || E'\n\n' || p_title || E'\nDiagnosis atau keadaan saya: ' || p_condition
    || E'\n\nSaya sudah mendapat penjelasan langsung, dengan bahasa yang saya pahami, tentang tindakan di bawah ini: alasannya, tujuan dan caranya, risikonya, pilihan lain beserta risikonya, dan akibatnya bila tidak dilakukan.'
    || E'\n' || p_items
    || E'\n\nRisiko umum: kemerahan, bengkak, nyeri, atau memar sementara; reaksi alergi; infeksi. Risiko yang jarang tetapi berat sudah dijelaskan kepada saya.'
    || E'\n\nHasil setiap orang berbeda dan tidak dijamin.'
    || E'\n\nPerkiraan biaya seluruhnya: ' || CASE WHEN p_total IS NULL THEN 'sebagian belum ada harganya, saya tanyakan sebelum tindakan dimulai' ELSE public.consent_rupiah(p_total) END
    || '. Jumlah akhir sesuai tagihan. Bila rencana atau biaya berubah sebelum tindakan dimulai, saya diberi tahu dan diminta menyetujui lagi.'
    || E'\n\nSaya sudah memberi tahu dokter tentang alergi, penyakit, obat, kehamilan atau menyusui, dan tindakan sebelumnya.'
    || E'\n\nSaya sudah diberi kesempatan bertanya dan pertanyaan saya sudah dijawab. Saya boleh menolak, meminta pendapat dokter lain, atau meminta tindakan dihentikan. Sebelum tindakan dimulai, saya boleh menarik persetujuan ini secara tertulis.'
    || E'\n\nSaya menyetujui tindakan di atas. Persetujuan ini tidak menghapus tanggung jawab klinik bila terjadi kelalaian.'
$$;
--> statement-breakpoint
-- One treatment on the sheet. p_reason: Indikasi of the service, printed when its own text does not say the reason. Without an own text a risky treatment keeps the
-- general sentence of before (the page asks the responsible doctor for the real one); any other treatment prints the four general lines.
CREATE FUNCTION public.consent_frame_item(p_stage integer, p_name text, p_qty integer, p_dose text, p_scope text, p_body text, p_contra text, p_cost bigint, p_basis text, p_reason text, p_risky boolean) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT format(E'\nTahap %s: %s × %s%s%s%s\n%s%s\nPerkiraan biaya: %s.', p_stage, p_name, p_qty, p_dose,
    CASE WHEN p_scope IS NULL THEN '' ELSE E'\nProduk dan area: ' || p_scope END,
    CASE WHEN coalesce(p_body, '') ~* 'alasan tindakan' THEN ''
         WHEN nullif(btrim(p_reason), '') IS NOT NULL THEN E'\nAlasan tindakan: ' || btrim(p_reason)
         WHEN nullif(btrim(p_body), '') IS NULL AND NOT p_risky THEN E'\nAlasan tindakan: Untuk memperbaiki keluhan yang saya sampaikan. Tindakan ini tidak mendesak.' ELSE '' END,
    coalesce(nullif(btrim(p_body), ''), CASE WHEN p_risky
      THEN 'Saya telah mendapat penjelasan tentang tujuan, cara, dan manfaat tindakan ini, kemungkinan efek sampingnya termasuk yang jarang tetapi berat, serta pilihan lain termasuk tidak menjalani tindakan.'
      ELSE E'Pilihan lain dan risikonya: Perawatan di rumah, tindakan lain yang dijelaskan dokter, atau tidak melakukan tindakan. Risikonya sudah dijelaskan.'
        || E'\nBila tidak dilakukan: Keluhan dapat menetap atau berubah. Menunda tindakan biasanya tidak membahayakan, kecuali dokter menjelaskan lain.'
        || E'\nPerkiraan hasil: Mungkin perlu lebih dari satu kali tindakan, dan hasilnya dapat bersifat sementara.' END),
    CASE WHEN nullif(btrim(p_contra), '') IS NULL THEN '' ELSE E'\nKontraindikasi: ' || btrim(p_contra) END,
    CASE p_basis WHEN 'free' THEN 'tanpa biaya' WHEN 'package' THEN 'memakai paket yang sudah dibeli' WHEN 'unknown' THEN 'belum ada harganya di cabang ini' ELSE public.consent_rupiah(p_cost) END)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_frame_item(integer, text, integer, text, text, text, text, bigint, text, text, boolean) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.consent_text_full(p_tenant uuid, p_plan uuid, p_branch uuid, p_scopes jsonb) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.consent_frame(c.title, c.condition,
      coalesce(string_agg(public.consent_frame_item(t.stage, cv.name, t.qty,
          CASE WHEN t.dose_micro IS NULL THEN '' ELSE format(' (dosis %s %s)', public.consent_dose(t.dose_micro), t.dose_unit) END,
          p_scopes ->> t.id::text, cv.consent_template, cv.contraindications, k.cost, k.basis, cv.indications, public.consent_item_risky(t)), E'\n' ORDER BY t.stage, t.catalog_version_id, t.id), ''),
      CASE WHEN bool_or(k.cost IS NULL) THEN NULL ELSE coalesce(sum(k.cost), 0)::bigint END)
    FROM public.care_plans c
    LEFT JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id)
    LEFT JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
    LEFT JOIN LATERAL public.consent_item_cost(t.tenant_id, p_branch, t) k ON t.id IS NOT NULL
   WHERE c.tenant_id = p_tenant AND c.id = p_plan
   GROUP BY c.id, c.title, c.condition
$$;
--> statement-breakpoint
-- The risky services in use. missing: null = no own text; else the lines its own text lacks (none = complete). Indikasi of the service counts as the reason.
CREATE FUNCTION public.consent_services(p_tenant uuid) RETURNS TABLE (item_id uuid, name text, missing text[])
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT cv.item_id, cv.name, CASE WHEN nullif(btrim(cv.consent_template), '') IS NOT NULL THEN
           array(SELECT n.line FROM unnest(ARRAY['Alasan tindakan','Risiko pilihan lain','Bila tidak dilakukan']) WITH ORDINALITY n(line, i)
                  WHERE strpos(lower(cv.consent_template), lower(n.line)) = 0 AND NOT (n.line = 'Alasan tindakan' AND nullif(btrim(cv.indications), '') IS NOT NULL) ORDER BY n.i) END
    FROM public.catalog_versions cv JOIN public.catalog_items i ON i.tenant_id = cv.tenant_id AND i.id = cv.item_id AND i.kind = 'service'
   WHERE cv.tenant_id = p_tenant AND cv.state = 'active'
     AND cv.category IN ('filler','toxin','threads','laser_ablative','laser_non_ablative','injection','infusion','peeling_chemical','microneedling')
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_services(uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.consent_rules() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role <> 'facility_head' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the consent rules' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('today', public.safety_today(a.tenant_id, a.branch_id), 'branch_id', a.branch_id,
    'rules', (SELECT jsonb_object_agg(n.rule, jsonb_build_object('on', public.consent_rule_on(a.tenant_id, a.branch_id, n.rule), 'from', r.starts_on, 'read_by', r.read_by, 'read_on', r.read_on, 'responsible', r.responsible_name, 'responsible_on', r.responsible_on, 'reason', r.reason, 'set_at', r.set_at,
                 'set_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = r.set_by)))
                FROM unnest(ARRAY['text','bc_body_photos']) n(rule)
                LEFT JOIN LATERAL (SELECT * FROM public.consent_rule_starts x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.rule = n.rule ORDER BY x.set_at DESC, x.id DESC LIMIT 1) r ON true),
    'text', public.consent_frame('Program contoh', 'garis halus di dahi', public.consent_frame_item(1, 'Contoh tindakan', 1, ' (dosis 20 unit)', 'nama produk, dahi',
              '[teks persetujuan layanan ini, dari halaman Layanan]', NULL, 1500000, 'price', 'kerutan halus di dahi', true), 1500000),
    'withdrawal', public.consent_withdrawal_body('Nama Pasien', NULL, 'Nama Pasien', 1, '24-12-2026 10.02', '- Contoh tindakan × 1', 'ingin menunda dulu'),
    'without_text', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', x.item_id, 'name', x.name) ORDER BY x.name) FROM public.consent_services(a.tenant_id) x WHERE x.missing IS NULL), '[]'::jsonb),
    -- 0335: a text of the clinic's own without a line the law names; the responsible doctor completes it in Layanan.
    'incomplete', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', x.item_id, 'name', x.name, 'missing', to_jsonb(x.missing)) ORDER BY x.name)
        FROM public.consent_services(a.tenant_id) x WHERE cardinality(x.missing) > 0), '[]'::jsonb));
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.consent_refusal_parts() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('head', 'PENOLAKAN TINDAKAN KEDOKTERAN',
    'foot', 'Saya sudah mendapat penjelasan tentang tindakan di atas: tujuan, cara, manfaat, risiko, pilihan lain, dan akibat bila tindakan tidak dilakukan. '
         || 'Saya memilih tidak menjalani tindakan itu. Akibat penolakan ini sudah dijelaskan dan menjadi tanggung jawab saya. Klinik tetap bertanggung jawab atas pelayanan yang diberikannya. '
         || 'Penolakan ini tidak memutuskan hubungan saya dengan dokter. Saya tetap dapat berobat di klinik ini dan boleh berubah pikiran kapan saja.')
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.consent_withdrawal_body(p_signer text, p_relation text, p_patient text, p_version integer, p_on text, p_items text, p_reason text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'PENARIKAN PERSETUJUAN TINDAKAN' || E'\n\n' || format('Saya, %s%s, menarik persetujuan versi %s yang ditandatangani pada %s untuk:', p_signer,
      CASE WHEN p_relation IS NULL THEN '' ELSE format(' (%s dari %s)', CASE p_relation WHEN 'lainnya' THEN 'pendamping' ELSE p_relation END, p_patient) END, p_version, p_on)
    || E'\n' || p_items || E'\n\nAlasan: ' || p_reason
    || E'\n\nTindakan yang belum dimulai tidak dilakukan. Akibat penarikan ini sudah dijelaskan dan menjadi tanggung jawab saya. Klinik tetap bertanggung jawab atas pelayanan yang sudah diberikannya. Untuk tindakan yang sudah dibayar tetapi belum dilakukan, saya memilih saldo atau uang kembali. Saya boleh memberi persetujuan baru kapan saja.'
$$;
--> statement-breakpoint
-- What a parent or guardian signs besides the sheet; word for word with guardianText (src/modules/clinical/consent/guardian-text.ts), which shows it before the signature.
CREATE FUNCTION public.consent_guardian_text(p_name text, p_relation text, p_patient text, p_document text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT format('Saya, %s, adalah %s dari %s, yang belum berusia 18 tahun.', p_name, CASE p_relation WHEN 'lainnya' THEN 'pendamping' ELSE p_relation END, p_patient)
    || CASE p_document WHEN 'ktp' THEN ' Saya sudah menunjukkan KTP.' WHEN 'kartu_keluarga' THEN ' Saya sudah menunjukkan kartu keluarga.' WHEN 'akta_lahir' THEN ' Saya sudah menunjukkan akta lahir.'
         WHEN 'penetapan_wali' THEN ' Saya sudah menunjukkan penetapan wali.' ELSE '' END
    || ' Saya berhak mewakilinya dan sudah mendapat penjelasan bersama anak. Anak juga sudah diberi kesempatan bertanya dan menyampaikan pendapatnya.'
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_guardian_text(text, text, text, text) FROM PUBLIC;
--> statement-breakpoint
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
        WHERE g.tenant_id = c.tenant_id AND g.patient_id = public.patient_canonical(c.tenant_id, c.patient_id) AND g.document_seen IS NOT NULL) END,
    'can_explain', a.role = 'doctor' AND public.credential_valid(a.staff_id, a.branch_id, clock_timestamp()), 'text', v_text, 'content_hash', encode(sha256(convert_to(v_text, 'UTF8')), 'hex'),
    'terms_changed', coalesce((SELECT public.consent_terms_changed(k) FROM public.procedure_consents k WHERE k.tenant_id = c.tenant_id AND k.plan_id = c.id AND k.state = 'active'), false),
    'items', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('plan_item_id', t.id, 'stage', t.stage, 'catalog_version_id', t.catalog_version_id,
               'name', cv.name, 'qty', t.qty, 'dose_micro', t.dose_micro, 'dose_unit', t.dose_unit,
               'risky', public.consent_item_risky(t), 'scope', coalesce((s.x).scopes ->> t.id::text, (SELECT ci.scope FROM public.procedure_consents k JOIN public.procedure_consent_items ci ON ci.tenant_id = k.tenant_id AND ci.consent_id = k.id
                  WHERE k.tenant_id = t.tenant_id AND k.plan_id = t.plan_id AND k.state = 'active' AND ci.plan_item_id = t.id LIMIT 1)))) ORDER BY t.stage, t.catalog_version_id, t.id)
               FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
              WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id)), '[]'::jsonb));
END
$$;
--> statement-breakpoint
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
  -- 0335: a parent or guardian signs one more paragraph (UU 17/2023 Pasal 293), shown above the signature; part of the stored text and its hash.
  IF s.rule AND v_guardian AND (pt.birth_date > (v_today - interval '18 years')::date OR pt.identity_type = 'newborn_via_guardian') THEN
    v_text := v_text || E'\n\n' || public.consent_guardian_text(btrim(p ->> 'guardian_name'), p ->> 'guardian_relation', pt.full_name,
      (SELECT g.document_seen FROM public.guardians g WHERE g.tenant_id = v.tenant_id AND g.patient_id = pt.id AND g.document_seen IS NOT NULL
          AND lower(btrim(g.guardian_name)) = lower(btrim(p ->> 'guardian_name')) ORDER BY g.document_seen LIMIT 1));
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
$$;
