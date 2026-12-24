-- 0271_consent_explained_photo_areas: c-care-2 (RULES-BUILD P23, rules CLINICAL-23 to 26; Permenkes 290/2008 Pasal 5, 7, 9, 10)
--   1. consent_rule_starts: the facility head switches the new consent text on per branch, from a date, with the name of the lawyer who read it. No row = the
--      text and the behaviour of before (0248); a missing explanation then only warns. A second key opens body photos to BC, which see face photos only.
--   2. procedure_explanations: a doctor confirms "saya sudah menjelaskan" over the text shown. From the start date a risky treatment waits for it.
--   3. The consented item keeps its product and area and the estimated cost; a rise before the start asks for a new consent. Older rows hold null and never ask.
--   4. procedure_consent_withdrawals: the written withdrawal, signed afterwards by who consented, or the note that they will not sign.
--   5. clinical_media.area: face, body or intimate. An intimate photo opens for the treating doctor and the facility head only. Null (older rows) stays closed to BC.
-- Expand-only. Texts are DRAFTS until a lawyer has read them. The replaced functions start from their newest bodies (0072, 0164, 0168, 0214, 0248); the media
-- readers differ from those in one call (media_readable becomes media_open).

CREATE TABLE "consent_rule_starts" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"rule" text NOT NULL,
	"starts_on" date,
	"read_by" text,
	"read_on" date,
	"reason" text NOT NULL,
	"set_by" uuid NOT NULL,
	"set_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "consent_rule_starts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "consent_rule_starts_check" CHECK ("consent_rule_starts"."rule" in ('text','bc_body_photos') and length(btrim("consent_rule_starts"."reason")) between 3 and 500
      and num_nonnulls("consent_rule_starts"."read_by", "consent_rule_starts"."read_on") = CASE WHEN "consent_rule_starts"."rule" = 'text' and "consent_rule_starts"."starts_on" is not null THEN 2 ELSE 0 END
      and ("consent_rule_starts"."read_by" is null or length(btrim("consent_rule_starts"."read_by")) between 3 and 120))
);
--> statement-breakpoint
CREATE TABLE "procedure_explanations" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"base_hash" text NOT NULL,
	"scopes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"explained_by" uuid NOT NULL,
	"explained_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "procedure_explanations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "procedure_explanations_check" CHECK ("procedure_explanations"."base_hash" ~ '^[0-9a-f]{64}$' and jsonb_typeof("procedure_explanations"."scopes") = 'object')
);
--> statement-breakpoint
CREATE TABLE "procedure_consent_withdrawals" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"consent_id" uuid NOT NULL,
	"withdrawal_text" text NOT NULL,
	"content_hash" text NOT NULL,
	"signature_png" "bytea",
	"unsigned_reason" text,
	"recorded_by" uuid NOT NULL,
	"recorded_as" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "procedure_consent_withdrawals_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "procedure_consent_withdrawals_once_key" UNIQUE("tenant_id","consent_id"),
	CONSTRAINT "procedure_consent_withdrawals_check" CHECK (num_nonnulls("procedure_consent_withdrawals"."signature_png", "procedure_consent_withdrawals"."unsigned_reason") = 1
      and ("procedure_consent_withdrawals"."unsigned_reason" is null or length(btrim("procedure_consent_withdrawals"."unsigned_reason")) between 3 and 500)
      and ("procedure_consent_withdrawals"."signature_png" is null or octet_length("procedure_consent_withdrawals"."signature_png") between 68 and 204800)
      and "procedure_consent_withdrawals"."content_hash" = encode(sha256(convert_to("procedure_consent_withdrawals"."withdrawal_text", 'UTF8')), 'hex') and "procedure_consent_withdrawals"."recorded_as" in ('doctor','nurse'))
);
--> statement-breakpoint
ALTER TABLE "consent_rule_starts" ADD CONSTRAINT "consent_rule_starts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_rule_starts" ADD CONSTRAINT "consent_rule_starts_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_rule_starts" ADD CONSTRAINT "consent_rule_starts_set_by_fk" FOREIGN KEY ("tenant_id","set_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "consent_rule_starts_at_idx" ON "consent_rule_starts" USING btree ("tenant_id","branch_id","rule","set_at");--> statement-breakpoint
ALTER TABLE "procedure_explanations" ADD CONSTRAINT "procedure_explanations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procedure_explanations" ADD CONSTRAINT "procedure_explanations_visit_fk" FOREIGN KEY ("tenant_id","branch_id","visit_id") REFERENCES "public"."visits"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procedure_explanations" ADD CONSTRAINT "procedure_explanations_plan_fk" FOREIGN KEY ("tenant_id","plan_id") REFERENCES "public"."care_plans"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procedure_explanations" ADD CONSTRAINT "procedure_explanations_by_fk" FOREIGN KEY ("tenant_id","explained_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "procedure_explanations_plan_idx" ON "procedure_explanations" USING btree ("tenant_id","plan_id","visit_id","explained_at");--> statement-breakpoint
ALTER TABLE "procedure_consent_withdrawals" ADD CONSTRAINT "procedure_consent_withdrawals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procedure_consent_withdrawals" ADD CONSTRAINT "procedure_consent_withdrawals_consent_fk" FOREIGN KEY ("tenant_id","branch_id","consent_id") REFERENCES "public"."procedure_consents"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procedure_consent_withdrawals" ADD CONSTRAINT "procedure_consent_withdrawals_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.consent_rule_starts', 'tenant-shared', 'clinical', '{}', 'consent_rule_set (src/modules/clinical/consent)', 'the branch it is set for'),
  ('public.procedure_explanations', 'tenant-shared', 'clinical', '{}', 'procedure_explanation_confirm (src/modules/clinical/consent)', 'the visit''s branch'),
  ('public.procedure_consent_withdrawals', 'tenant-shared', 'clinical', '{}', 'consent_withdrawal_sign (src/modules/clinical/consent)', 'the consent''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.consent_rule_starts', 'never'), ('public.procedure_explanations', 'never'), ('public.procedure_consent_withdrawals', 'never');--> statement-breakpoint
ALTER TABLE public.consent_rule_starts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER consent_rule_starts_guard BEFORE INSERT OR UPDATE OR DELETE ON public.consent_rule_starts FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.consent_rule_starts ENABLE ALWAYS TRIGGER consent_rule_starts_guard;--> statement-breakpoint
CREATE TRIGGER consent_rule_starts_no_truncate BEFORE TRUNCATE ON public.consent_rule_starts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.consent_rule_starts ENABLE ALWAYS TRIGGER consent_rule_starts_no_truncate;--> statement-breakpoint
ALTER TABLE public.procedure_explanations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER procedure_explanations_guard BEFORE INSERT OR UPDATE OR DELETE ON public.procedure_explanations FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.procedure_explanations ENABLE ALWAYS TRIGGER procedure_explanations_guard;--> statement-breakpoint
CREATE TRIGGER procedure_explanations_no_truncate BEFORE TRUNCATE ON public.procedure_explanations FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.procedure_explanations ENABLE ALWAYS TRIGGER procedure_explanations_no_truncate;--> statement-breakpoint
ALTER TABLE public.procedure_consent_withdrawals ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER procedure_consent_withdrawals_guard BEFORE INSERT OR UPDATE OR DELETE ON public.procedure_consent_withdrawals FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.procedure_consent_withdrawals ENABLE ALWAYS TRIGGER procedure_consent_withdrawals_guard;--> statement-breakpoint
CREATE TRIGGER procedure_consent_withdrawals_no_truncate BEFORE TRUNCATE ON public.procedure_consent_withdrawals FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.procedure_consent_withdrawals ENABLE ALWAYS TRIGGER procedure_consent_withdrawals_no_truncate;--> statement-breakpoint
ALTER TABLE "procedure_consents" ADD COLUMN "explanation_id" uuid;--> statement-breakpoint
ALTER TABLE "procedure_consents" ADD CONSTRAINT "procedure_consents_explanation_fk" FOREIGN KEY ("tenant_id","explanation_id") REFERENCES "public"."procedure_explanations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procedure_consent_items" ADD COLUMN "scope" text;--> statement-breakpoint
ALTER TABLE "procedure_consent_items" ADD COLUMN "estimated_cost" bigint;--> statement-breakpoint
ALTER TABLE "procedure_consent_items" ADD CONSTRAINT "procedure_consent_items_scope_check" CHECK (("procedure_consent_items"."scope" is null or length(btrim("procedure_consent_items"."scope")) between 2 and 200) and ("procedure_consent_items"."estimated_cost" is null or "procedure_consent_items"."estimated_cost" >= 0));--> statement-breakpoint
ALTER TABLE "clinical_media" ADD COLUMN "area" text;--> statement-breakpoint
ALTER TABLE "clinical_media" ADD COLUMN "intimate_requested_by" uuid;--> statement-breakpoint
ALTER TABLE "clinical_media" ADD COLUMN "intimate_agreed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clinical_media" ADD COLUMN "intimate_companion" text;--> statement-breakpoint
ALTER TABLE "clinical_media" ADD CONSTRAINT "clinical_media_requested_by_fk" FOREIGN KEY ("tenant_id","intimate_requested_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_media" ADD CONSTRAINT "clinical_media_area_check" CHECK (("clinical_media"."area" is null or "clinical_media"."kind" = 'photo' and "clinical_media"."area" in ('face','body','intimate'))
      and num_nonnulls("clinical_media"."intimate_requested_by", "clinical_media"."intimate_agreed_at", "clinical_media"."intimate_companion") in (0, 3)
      and ("clinical_media"."area" is not null or "clinical_media"."intimate_companion" is null)
      and ("clinical_media"."intimate_companion" is null or "clinical_media"."intimate_companion" in ('present','declined')));--> statement-breakpoint

-- ── The rules and their start dates ─────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.consent_rule_from(p_tenant uuid, p_branch uuid, p_rule text) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT r.starts_on FROM public.consent_rule_starts r WHERE r.tenant_id = p_tenant AND r.branch_id = p_branch AND r.rule = p_rule ORDER BY r.set_at DESC, r.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_rule_from(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.consent_rule_on(p_tenant uuid, p_branch uuid, p_rule text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(public.consent_rule_from(p_tenant, p_branch, p_rule) <= public.safety_today(p_tenant, p_branch), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_rule_on(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.consent_rule_set(p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['facility_head'], p_branch);
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
  v_rule text := p ->> 'rule';
  v_from date;
  v_read date;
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
      v_read := public.safety_date(p, 'read_on');
      IF v_read > v_today THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: read_on' USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;
  INSERT INTO public.consent_rule_starts (tenant_id, branch_id, rule, starts_on, read_by, read_on, reason, set_by)
  VALUES (a.tenant_id, a.branch_id, v_rule, v_from, CASE WHEN v_read IS NOT NULL THEN public.safety_text(p, 'read_by', 3, 120, true) END, v_read,
          public.safety_text(p, 'reason', 3, 500, true), a.staff_id) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'consent_rule', v_id, 'success', 'consent_rule_set');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_rule_set(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.consent_rule_set(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- ── The new text ────────────────────────────────────────────────────────────────────────────────────────────────
-- Injections, threads, needling, peels, lasers, and anything planned with a dose (CLINICAL-24).
CREATE FUNCTION public.consent_item_risky(t public.plan_items) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT t.dose_micro IS NOT NULL OR EXISTS (SELECT 1 FROM public.catalog_versions cv WHERE cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
    AND cv.category IN ('filler','toxin','threads','laser_ablative','laser_non_ablative','injection','infusion','peeling_chemical','microneedling'))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_item_risky(public.plan_items) FROM PUBLIC;--> statement-breakpoint
-- What a plan item costs the patient as known now: nothing when free or taken from a package on an open visit, else its newest bill line, else the branch's price.
CREATE FUNCTION public.consent_item_cost(p_tenant uuid, p_branch uuid, t public.plan_items, OUT cost bigint, OUT basis text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN x.basis IN ('free','package') THEN 0 ELSE coalesce(x.line, x.list) END,
         CASE WHEN x.basis IS NOT NULL THEN x.basis WHEN coalesce(x.line, x.list) IS NULL THEN 'unknown' ELSE 'price' END
    FROM (SELECT
      CASE WHEN EXISTS (SELECT 1 FROM public.visit_free_items f JOIN public.visits v ON v.tenant_id = f.tenant_id AND v.id = f.visit_id AND v.closed_at IS NULL
                         WHERE f.tenant_id = p_tenant AND f.plan_item_id = t.id AND f.withdrawn_at IS NULL) THEN 'free'
           WHEN EXISTS (SELECT 1 FROM public.visit_package_choices c JOIN public.visits v ON v.tenant_id = c.tenant_id AND v.id = c.visit_id AND v.closed_at IS NULL
                         WHERE c.tenant_id = p_tenant AND c.plan_item_id = t.id AND c.withdrawn_at IS NULL)
             OR EXISTS (SELECT 1 FROM public.care_plans cp JOIN public.visits v ON v.tenant_id = cp.tenant_id AND v.closed_at IS NULL
                           AND v.patient_id = ANY (public.patient_cluster(cp.tenant_id, public.patient_canonical(cp.tenant_id, cp.patient_id)))
                         WHERE cp.tenant_id = p_tenant AND cp.id = t.plan_id AND (public.package_covering_session(v.tenant_id, v.id, t.id)).id IS NOT NULL) THEN 'package' END AS basis,
      (SELECT ceil(l.unit_price * l.quantity)::bigint FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state <> 'void'
        WHERE l.tenant_id = p_tenant AND l.plan_item_id = t.id ORDER BY l.created_at DESC, l.id DESC LIMIT 1) AS line,
      (SELECT ceil(public.catalog_branch_price(cv.item_id, p_branch) * public.treatment_item_units(p_tenant, NULL, t.id))::bigint
         FROM public.catalog_versions cv WHERE cv.tenant_id = p_tenant AND cv.id = t.catalog_version_id) AS list) x
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_item_cost(uuid, uuid, public.plan_items) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.consent_rupiah(p bigint) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT 'Rp ' || replace(to_char(p, 'FM999,999,999,999,990'), ',', '.') $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_rupiah(bigint) FROM PUBLIC;--> statement-breakpoint
-- DRAFT wording around the treatments (Permenkes 290/2008 Pasal 7): one place, also shown as a sample to who switches it on.
CREATE FUNCTION public.consent_frame(p_title text, p_condition text, p_items text, p_total bigint) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'PERSETUJUAN TINDAKAN KEDOKTERAN' || E'\n\n' || p_title || E'\nKeluhan atau diagnosis: ' || p_condition || E'\n' || p_items
    || E'\n\nPerkiraan biaya seluruhnya: ' || CASE WHEN p_total IS NULL THEN 'sebagian belum ada harganya, saya tanyakan sebelum tindakan dimulai' ELSE public.consent_rupiah(p_total) END
    || '. Jumlah akhir sesuai tagihan. Bila rencana berubah atau biayanya naik sebelum tindakan dimulai, saya diberi tahu dan diminta menyetujui lagi.'
    || E'\n\nHasil tindakan tidak dijamin dan dapat berbeda pada setiap orang.'
    || E'\n\nRisiko umum: kemerahan, bengkak, nyeri, atau memar sementara; reaksi alergi; infeksi. Risiko yang jarang tetapi berat sudah dijelaskan kepada saya.'
    || E'\n\nSaya sudah diberi kesempatan bertanya dan memilih, termasuk memilih tidak menjalani tindakan. Saya boleh meminta tindakan dihentikan kapan saja, dan boleh menarik persetujuan ini secara tertulis sebelum tindakan dimulai.'
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_frame(text, text, text, bigint) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.consent_frame_item(p_stage integer, p_name text, p_qty integer, p_dose text, p_scope text, p_body text, p_contra text, p_cost bigint, p_basis text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT format(E'\nTahap %s — %s × %s%s%s\n%s%s\nPerkiraan biaya: %s.', p_stage, p_name, p_qty, p_dose,
    CASE WHEN p_scope IS NULL THEN '' ELSE E'\nProduk dan area: ' || p_scope END,
    coalesce(nullif(btrim(p_body), ''), 'Saya telah mendapat penjelasan tentang tujuan, cara, dan manfaat tindakan ini, kemungkinan efek sampingnya termasuk yang jarang tetapi berat, serta pilihan lain termasuk tidak menjalani tindakan.'),
    CASE WHEN nullif(btrim(p_contra), '') IS NULL THEN '' ELSE E'\nKontraindikasi: ' || btrim(p_contra) END,
    CASE p_basis WHEN 'free' THEN 'tanpa biaya' WHEN 'package' THEN 'memakai paket yang sudah dibeli' WHEN 'unknown' THEN 'belum ada harganya di cabang ini' ELSE public.consent_rupiah(p_cost) END)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_frame_item(integer, text, integer, text, text, text, text, bigint, text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.consent_text_full(p_tenant uuid, p_plan uuid, p_branch uuid, p_scopes jsonb) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.consent_frame(c.title, c.condition,
      coalesce(string_agg(public.consent_frame_item(t.stage, cv.name, t.qty,
          CASE WHEN t.dose_micro IS NULL THEN '' ELSE format(' (dosis %s %s)', public.consent_dose(t.dose_micro), t.dose_unit) END,
          p_scopes ->> t.id::text, cv.consent_template, cv.contraindications, k.cost, k.basis), E'\n' ORDER BY t.stage, t.catalog_version_id, t.id), ''),
      CASE WHEN bool_or(k.cost IS NULL) THEN NULL ELSE coalesce(sum(k.cost), 0)::bigint END)
    FROM public.care_plans c
    LEFT JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id)
    LEFT JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
    LEFT JOIN LATERAL public.consent_item_cost(t.tenant_id, p_branch, t) k ON t.id IS NOT NULL
   WHERE c.tenant_id = p_tenant AND c.id = p_plan
   GROUP BY c.id, c.title, c.condition
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_text_full(uuid, uuid, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
-- What stands on the sheet now: the rule, the text without product and area (the explanation is bound to it), the explanation of this visit over exactly that text, and the text to sign.
CREATE FUNCTION public.consent_sheet(v public.visits, p_plan uuid, OUT rule boolean, OUT base_hash text, OUT x public.procedure_explanations, OUT body text)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  rule := public.consent_rule_on(v.tenant_id, v.branch_id, 'text');
  body := CASE WHEN rule THEN public.consent_text_full(v.tenant_id, p_plan, v.branch_id, '{}'::jsonb) ELSE public.consent_text_of(v.tenant_id, p_plan) END;
  base_hash := encode(sha256(convert_to(body, 'UTF8')), 'hex');
  SELECT * INTO x FROM public.procedure_explanations e WHERE e.tenant_id = v.tenant_id AND e.plan_id = p_plan AND e.visit_id = v.id ORDER BY e.explained_at DESC, e.id DESC LIMIT 1;
  IF x.base_hash IS DISTINCT FROM base_hash THEN
    x := NULL;
  ELSIF rule AND x.scopes <> '{}'::jsonb THEN
    body := public.consent_text_full(v.tenant_id, p_plan, v.branch_id, x.scopes);
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_sheet(public.visits, uuid) FROM PUBLIC;--> statement-breakpoint

-- "Saya sudah menjelaskan" (Pasal 10): the treating doctor or another doctor of the branch whose STR and SIP are valid. The same confirmation twice is one row.
CREATE FUNCTION public.procedure_explanation_confirm(p_visit uuid, p_plan uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.consent_actor(true);
  tg record := public.consent_target(a, p_visit, p_plan);
  v public.visits := tg.v;
  s record;
  v_scopes jsonb := '{}'::jsonb;
  v_id uuid;
  r record;
BEGIN
  IF a.role <> 'doctor' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: explain_doctor' USING ERRCODE = '42501';
  END IF;
  IF NOT public.credential_valid(a.staff_id, a.branch_id, clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: explain_credential' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'base_hash' - 'scopes' <> '{}'::jsonb OR coalesce(p ->> 'base_hash', '') !~ '^[0-9a-f]{64}$'
     OR p ? 'scopes' AND jsonb_typeof(p -> 'scopes') <> 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: explanation' USING ERRCODE = '22023';
  END IF;
  s := public.consent_sheet(v, p_plan);
  IF s.base_hash <> p ->> 'base_hash' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: plan_changed' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = v.tenant_id AND t.plan_id = p_plan AND t.removed_at IS NULL AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: empty_plan' USING ERRCODE = '22023';
  END IF;
  -- Product and area are part of the new text only.
  IF s.rule THEN
    FOR r IN SELECT t.id, public.consent_item_risky(t) AS risky FROM public.plan_items t
              WHERE t.tenant_id = v.tenant_id AND t.plan_id = p_plan AND t.removed_at IS NULL AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id) LOOP
      v_scopes := v_scopes || jsonb_strip_nulls(jsonb_build_object(r.id::text, public.safety_text(jsonb_build_object('scope', p -> 'scopes' ->> r.id::text), 'scope', 2, 200, r.risky)));
    END LOOP;
  END IF;
  IF (s.x).id IS NOT NULL AND (s.x).explained_by = a.staff_id AND (s.x).scopes = v_scopes THEN
    RETURN (s.x).id;
  END IF;
  INSERT INTO public.procedure_explanations (tenant_id, branch_id, visit_id, plan_id, base_hash, scopes, explained_by)
  VALUES (v.tenant_id, v.branch_id, v.id, p_plan, s.base_hash, v_scopes, a.staff_id) RETURNING id INTO v_id;
  PERFORM public.audit_append('sign', 'procedure_explanation', v_id, 'success', 'consent_explained');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.procedure_explanation_confirm(uuid, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.procedure_explanation_confirm(uuid, uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- A consent signed under the new text no longer covers the plan when an item that has not been started costs more now, or the doctor confirmed another product or area.
CREATE FUNCTION public.consent_terms_changed(k public.procedure_consents) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT k.explanation_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.procedure_explanations n JOIN public.procedure_explanations o ON o.tenant_id = n.tenant_id AND o.id = k.explanation_id
            WHERE n.tenant_id = k.tenant_id AND n.plan_id = k.plan_id AND n.explained_at > k.captured_at AND n.scopes <> o.scopes)
      OR EXISTS (SELECT 1 FROM public.procedure_consent_items ci
                   JOIN public.plan_items t ON t.tenant_id = ci.tenant_id AND t.id = ci.plan_item_id AND t.removed_at IS NULL
                  CROSS JOIN LATERAL public.consent_item_cost(t.tenant_id, k.branch_id, t) now_
                  WHERE ci.tenant_id = k.tenant_id AND ci.consent_id = k.id AND ci.estimated_cost IS NOT NULL AND now_.cost > ci.estimated_cost
                    AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.plan_item_id = t.id)
                    AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id) AND public.consent_rule_on(k.tenant_id, k.branch_id, 'text'))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_terms_changed(public.procedure_consents) FROM PUBLIC;--> statement-breakpoint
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
              WHEN public.consent_terms_changed(k) THEN 'outdated' -- 0271: dearer now, or another product or area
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
  v public.visits := tg.v;
  s record := public.consent_sheet(v, c.id);
  v_text text := s.body;
BEGIN
  PERFORM public.audit_append('clinical_read', 'care_plan', c.id, 'success', 'consent_text_viewed');
  RETURN jsonb_build_object('rule', s.rule, 'base_hash', s.base_hash, 'explained', CASE WHEN (s.x).id IS NOT NULL THEN jsonb_build_object('at', (s.x).explained_at, 'mine', (s.x).explained_by = a.staff_id,
      'by', (SELECT d.display_name FROM public.staff d WHERE d.tenant_id = c.tenant_id AND d.id = (s.x).explained_by)) END,
    'can_explain', a.role = 'doctor' AND public.credential_valid(a.staff_id, a.branch_id, clock_timestamp()), 'text', v_text, 'content_hash', encode(sha256(convert_to(v_text, 'UTF8')), 'hex'),
    'items', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('plan_item_id', t.id, 'stage', t.stage, 'catalog_version_id', t.catalog_version_id,
               'name', cv.name, 'qty', t.qty, 'dose_micro', t.dose_micro, 'dose_unit', t.dose_unit,
               'risky', public.consent_item_risky(t), 'scope', (s.x).scopes ->> t.id::text)) ORDER BY t.stage, t.catalog_version_id, t.id)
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
                                         captured_by, captured_as, consent_text, content_hash, signature_png, signature_sha256, signature_size, explanation_id)
  VALUES (v_id, v.tenant_id, v.branch_id, pt.id, v.id, e.id, c.id,
          coalesce((SELECT max(version) FROM public.procedure_consents x WHERE x.tenant_id = c.tenant_id AND x.plan_id = c.id), 0) + 1,
          p ->> 'signer', CASE WHEN v_guardian THEN btrim(p ->> 'guardian_name') END, CASE WHEN v_guardian THEN p ->> 'guardian_relation' END,
          a.staff_id, a.role, v_text, encode(sha256(convert_to(v_text, 'UTF8')), 'hex'),
          p_signature, encode(sha256(p_signature), 'hex'), octet_length(p_signature), (s.x).id);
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
            'explained_at', x.explained_at, 'explained_by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = k.tenant_id AND s.id = x.explained_by),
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
$$;--> statement-breakpoint

-- ── The written withdrawal (Pasal 5: in writing, by who consented) ───────────────────────────────────────────────
-- DRAFT wording. The withdrawal itself holds from the button (procedure_consent_withdraw); this is its paper.
CREATE FUNCTION public.consent_withdrawal_body(p_signer text, p_relation text, p_patient text, p_version integer, p_on text, p_items text, p_reason text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'PENARIKAN PERSETUJUAN TINDAKAN' || E'\n\n' || format('Saya, %s%s, menarik persetujuan versi %s yang ditandatangani pada %s untuk:', p_signer,
      CASE WHEN p_relation IS NULL THEN '' ELSE format(' (%s dari %s)', CASE p_relation WHEN 'lainnya' THEN 'pendamping' ELSE p_relation END, p_patient) END, p_version, p_on)
    || E'\n' || p_items || E'\n\nAlasan: ' || p_reason
    || E'\n\nAkibat dari penarikan ini sudah dijelaskan kepada saya dan menjadi tanggung jawab saya. Tindakan yang belum dimulai tidak dilakukan. Uang yang sudah dibayar diurus di kasir sesuai aturan klinik. Saya boleh memberi persetujuan baru kapan saja.'
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_withdrawal_body(text, text, text, integer, text, text, text) FROM PUBLIC;--> statement-breakpoint
-- The withdrawn consent of the actor's branch and the text to sign, built from what was signed then.
CREATE FUNCTION public.consent_withdrawal_target(a record, p_consent uuid, OUT k public.procedure_consents, OUT body text, OUT signer_name text)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_patient text;
  v_zone text;
BEGIN
  SELECT * INTO k FROM public.procedure_consents x WHERE x.tenant_id = a.tenant_id AND x.id = p_consent;
  IF NOT FOUND OR k.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(k.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: consent not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.consent_rule_on(k.tenant_id, k.branch_id, 'text') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: rule_off' USING ERRCODE = '55000';
  END IF;
  IF k.state <> 'withdrawn' OR k.refuse_reason IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_withdrawn' USING ERRCODE = '55000';
  END IF;
  SELECT p.full_name INTO v_patient FROM public.patients p WHERE p.tenant_id = k.tenant_id AND p.id = public.patient_canonical(k.tenant_id, k.patient_id);
  SELECT b.timezone INTO v_zone FROM public.branches b WHERE b.tenant_id = k.tenant_id AND b.id = k.branch_id;
  signer_name := coalesce(k.guardian_name, v_patient);
  body := public.consent_withdrawal_body(signer_name, k.guardian_relation, v_patient, k.version, to_char(k.captured_at AT TIME ZONE v_zone, 'DD-MM-YYYY HH24.MI'),
    (SELECT string_agg('- ' || cv.name || ' × ' || i.qty, E'\n' ORDER BY i.stage, cv.name, i.id) FROM public.procedure_consent_items i
       JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id WHERE i.tenant_id = k.tenant_id AND i.consent_id = k.id), k.withdraw_reason);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_withdrawal_target(record, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.consent_withdrawal_text(p_consent uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.consent_actor(false);
  t record := public.consent_withdrawal_target(a, p_consent);
BEGIN
  PERFORM public.audit_append('clinical_read', 'procedure_consent', p_consent, 'success', 'consent_text_viewed');
  RETURN jsonb_build_object('text', t.body, 'content_hash', encode(sha256(convert_to(t.body, 'UTF8')), 'hex'), 'signer', (t.k).signer, 'signer_name', t.signer_name, 'visit_id', (t.k).visit_id,
    'recorded', EXISTS (SELECT 1 FROM public.procedure_consent_withdrawals w WHERE w.tenant_id = (t.k).tenant_id AND w.consent_id = p_consent));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_withdrawal_text(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.consent_withdrawal_text(uuid) TO clinic_app;--> statement-breakpoint
-- p: expected_hash, and unsigned_reason instead of a signature when they will not sign.
CREATE FUNCTION public.consent_withdrawal_sign(p_consent uuid, p jsonb, p_signature bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.consent_actor(false);
  t record := public.consent_withdrawal_target(a, p_consent);
  v_hash text := encode(sha256(convert_to(t.body, 'UTF8')), 'hex');
  v_unsigned text;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'expected_hash' - 'unsigned_reason' <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: withdrawal' USING ERRCODE = '22023';
  END IF;
  v_unsigned := public.safety_text(p, 'unsigned_reason', 3, 500, p_signature IS NULL);
  IF v_unsigned IS NOT NULL AND p_signature IS NOT NULL OR p_signature IS NOT NULL AND (octet_length(p_signature) NOT BETWEEN 68 AND 204800
     OR substring(p_signature FROM 1 FOR 8) <> '\x89504e470d0a1a0a'::bytea OR substring(p_signature FROM 13 FOR 4) <> '\x49484452'::bytea) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: signature' USING ERRCODE = '22023';
  END IF;
  IF p ->> 'expected_hash' IS DISTINCT FROM v_hash THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: plan_changed' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.procedure_consent_withdrawals (tenant_id, branch_id, consent_id, withdrawal_text, content_hash, signature_png, unsigned_reason, recorded_by, recorded_as)
  VALUES ((t.k).tenant_id, (t.k).branch_id, p_consent, t.body, v_hash, p_signature, v_unsigned, a.staff_id, a.role) ON CONFLICT (tenant_id, consent_id) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_recorded' USING ERRCODE = '55000';
  END IF;
  PERFORM public.audit_append('sign', 'procedure_consent', p_consent, 'success', 'consent_withdrawal_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_withdrawal_sign(uuid, jsonb, bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.consent_withdrawal_sign(uuid, jsonb, bytea) TO clinic_app;--> statement-breakpoint

-- ── Readers ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- For who treats at the visit's branch: under 18 (CLINICAL-25, a warning only) with the filler and toxin in the open plans, and the withdrawals that still miss their paper.
CREATE FUNCTION public.consent_visit_notes(p_visit uuid) RETURNS jsonb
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
        AND k.state = 'withdrawn' AND k.refuse_reason IS NULL AND NOT EXISTS (SELECT 1 FROM public.procedure_consent_withdrawals w WHERE w.tenant_id = k.tenant_id AND w.consent_id = k.id)), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_visit_notes(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.consent_visit_notes(uuid) TO clinic_app;--> statement-breakpoint
-- The rules of the active branch and both draft texts filled with an example, for who switches them on.
CREATE FUNCTION public.consent_rules() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role <> 'facility_head' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the consent rules' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('today', public.safety_today(a.tenant_id, a.branch_id), 'branch_id', a.branch_id,
    'rules', (SELECT jsonb_object_agg(n.rule, jsonb_build_object('on', public.consent_rule_on(a.tenant_id, a.branch_id, n.rule), 'from', r.starts_on, 'read_by', r.read_by, 'read_on', r.read_on, 'reason', r.reason, 'set_at', r.set_at,
                 'set_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = r.set_by)))
                FROM unnest(ARRAY['text','bc_body_photos']) n(rule)
                LEFT JOIN LATERAL (SELECT * FROM public.consent_rule_starts x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.rule = n.rule ORDER BY x.set_at DESC, x.id DESC LIMIT 1) r ON true),
    'text', public.consent_frame('Program contoh', 'garis halus di dahi', public.consent_frame_item(1, 'Contoh tindakan', 1, ' (dosis 20 unit)', 'nama produk, dahi',
              '[teks persetujuan layanan ini, dari halaman Layanan]', NULL, 1500000, 'price'), 1500000),
    'withdrawal', public.consent_withdrawal_body('Nama Pasien', NULL, 'Nama Pasien', 1, '24-12-2026 10.02', '- Contoh tindakan × 1', 'ingin menunda dulu'),
    'without_text', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', cv.item_id, 'name', cv.name) ORDER BY cv.name) FROM public.catalog_versions cv
        JOIN public.catalog_items i ON i.tenant_id = cv.tenant_id AND i.id = cv.item_id AND i.kind = 'service'
       WHERE cv.tenant_id = a.tenant_id AND cv.state = 'active' AND nullif(btrim(cv.consent_template), '') IS NULL
         AND cv.category IN ('filler','toxin','threads','laser_ablative','laser_non_ablative','injection','infusion','peeling_chemical','microneedling')), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_rules() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.consent_rules() TO clinic_app;--> statement-breakpoint

-- ── Photos: what they show decides who opens them (CLINICAL-26; narrows DEC-056) ─────────────────────────────────
-- Beside media_readable (role, branch, membership). BC: face, and body where the facility head opened it; an unnamed photo is closed to BC. Intimate: the facility
-- head, the doctor who took it, a doctor who wrote an examination of this patient at the branch. A definer: policies and definers ask the same question.
CREATE FUNCTION public.media_area_open(p_tenant uuid, p_branch uuid, p_patient uuid, p_area text, p_uploader uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(p_tenant = public.app_tenant_id() AND CASE
    WHEN public.app_acting_role() = 'bc' THEN coalesce(p_area = 'face' OR p_area = 'body' AND public.consent_rule_on(p_tenant, p_branch, 'bc_body_photos'), false)
    WHEN p_area = 'intimate' THEN public.app_acting_role() = 'facility_head' OR public.app_acting_role() = 'doctor' AND (p_uploader = public.app_staff_id()
      OR EXISTS (SELECT 1 FROM public.examinations e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
                  WHERE e.tenant_id = p_tenant AND e.branch_id = p_branch AND e.author_id = public.app_staff_id()
                    AND v.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))))
    ELSE true END, false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.media_area_open(uuid, uuid, uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.media_area_open(uuid, uuid, uuid, text, uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.media_open(m public.clinical_media) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.media_readable(m.tenant_id, m.branch_id, m.kind) AND (m.kind <> 'photo' OR public.media_area_open(m.tenant_id, m.branch_id, m.patient_id, m.area, m.uploaded_by))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.media_open(public.clinical_media) FROM PUBLIC;--> statement-breakpoint
ALTER POLICY clinical_media_read ON public.clinical_media USING (tenant_id = public.app_tenant_id() AND removed_at IS NULL AND public.media_readable(tenant_id, branch_id, kind)
  AND (kind <> 'photo' OR public.media_area_open(tenant_id, branch_id, patient_id, area, uploaded_by)));--> statement-breakpoint
-- Name or correct what a photo shows. Only who may open the photo now; the audit row keeps each value, so the order of changes stays readable.
CREATE FUNCTION public.media_area_set(p_media uuid, p_area text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  m public.clinical_media;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('doctor','nurse','facility_head') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not name a photo' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_area, '') NOT IN ('face','body','intimate') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: area' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO m FROM public.clinical_media x WHERE x.tenant_id = a.tenant_id AND x.id = p_media FOR UPDATE;
  IF NOT FOUND OR m.removed_at IS NOT NULL OR m.kind <> 'photo' OR m.branch_id IS DISTINCT FROM a.branch_id OR NOT public.media_open(m) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: media not found' USING ERRCODE = 'P0002';
  END IF;
  IF m.area IS NOT DISTINCT FROM p_area THEN
    RETURN;
  END IF;
  UPDATE public.clinical_media SET area = p_area WHERE tenant_id = m.tenant_id AND id = m.id;
  PERFORM public.audit_append('settings_change', 'clinical_media', m.id, 'success', 'media_area_' || p_area);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.media_area_set(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.media_area_set(uuid, text) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.media_add(p_visit uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.media_uploader();
  v public.visits;
  v_exam uuid;
  v_area text := p ->> 'area';
  v_doctor uuid;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'kind' - 'angle' - 'width' - 'height' - 'sha256' - 'content_type' - 'size_bytes' - 'file_name' - 'taken_at' - 'examination_id'
          - 'thumb_sha256' - 'thumb_width' - 'thumb_height' - 'area' - 'intimate' <> '{}'::jsonb
     OR coalesce(p ->> 'kind', '') NOT IN ('photo','document')
     OR (p ->> 'kind' = 'photo') <> (p ? 'angle' AND p ? 'width' AND p ? 'height')
     OR p ? 'width' AND (jsonb_typeof(p -> 'width') <> 'number' OR (p ->> 'width') !~ '^[0-9]{1,5}$')
     OR p ? 'height' AND (jsonb_typeof(p -> 'height') <> 'number' OR (p ->> 'height') !~ '^[0-9]{1,5}$')
     OR jsonb_typeof(p -> 'size_bytes') IS DISTINCT FROM 'number' OR (p ->> 'size_bytes') !~ '^[0-9]{1,7}$'
     OR coalesce(p ->> 'sha256', '') !~ '^[0-9a-f]{64}$'
     OR p ? 'examination_id' AND coalesce(p ->> 'examination_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR p ? 'taken_at' AND coalesce(p ->> 'taken_at', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'
     -- 0271: what the photo shows; the confirmations come with an intimate one and only with it
     OR p ? 'area' AND (p ->> 'kind' <> 'photo' OR coalesce(p ->> 'area', '') NOT IN ('face','body','intimate'))
     OR (p ? 'intimate') <> (coalesce(p ->> 'area', '') = 'intimate')
     -- 0164: the thumbnail keys come together, on a photo only
     OR (p ? 'thumb_sha256' OR p ? 'thumb_width' OR p ? 'thumb_height')
        AND NOT (p ->> 'kind' = 'photo' AND p ? 'thumb_sha256' AND p ? 'thumb_width' AND p ? 'thumb_height')
     OR p ? 'thumb_sha256' AND coalesce(p ->> 'thumb_sha256', '') !~ '^[0-9a-f]{64}$'
     OR p ? 'thumb_width' AND (jsonb_typeof(p -> 'thumb_width') <> 'number' OR (p ->> 'thumb_width') !~ '^[0-9]{1,3}$')
     OR p ? 'thumb_height' AND (jsonb_typeof(p -> 'thumb_height') <> 'number' OR (p ->> 'thumb_height') !~ '^[0-9]{1,3}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: media' USING ERRCODE = '22023';
  END IF;
  IF a.role = 'bc' AND p ->> 'kind' <> 'photo' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a BC adds photos only' USING ERRCODE = '42501';
  END IF;
  -- 0271: BC take face photos (body photos where the facility head opened them, rule bc_body_photos); an unnamed one of theirs is a face photo.
  IF a.role = 'bc' THEN
    v_area := coalesce(v_area, 'face');
    IF NOT public.media_area_open(a.tenant_id, a.branch_id, NULL, v_area, NULL) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: bc_face_only' USING ERRCODE = '42501';
    END IF;
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  -- 0164 (owner decision via the integrator, PR-4): a photo needs the patient's active clinical_photo consent; documents and reads do not.
  IF p ->> 'kind' = 'photo' AND NOT public.consent_active(v.patient_id, 'clinical_photo') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: no_photo_consent' USING ERRCODE = '42501';
  END IF;
  -- 0271: an intimate photo only at a doctor's request, with the patient's spoken agreement, without the face, a companion offered.
  IF v_area = 'intimate' THEN
    v_doctor := CASE WHEN a.role = 'doctor' THEN a.staff_id ELSE (SELECT e.author_id FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id) END;
    IF v_doctor IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: intimate_doctor' USING ERRCODE = '55000';
    END IF;
    IF jsonb_typeof(p -> 'intimate') <> 'object' OR (p -> 'intimate') - 'agreed' - 'no_face' - 'companion' <> '{}'::jsonb OR (p #> '{intimate,agreed}') IS DISTINCT FROM 'true'::jsonb
       OR (p #> '{intimate,no_face}') IS DISTINCT FROM 'true'::jsonb OR coalesce(p #>> '{intimate,companion}', '') NOT IN ('present','declined') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: intimate' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.clinical_media_blobs b WHERE b.tenant_id = a.tenant_id AND b.sha256 = p ->> 'sha256'
                   AND b.content_type = p ->> 'content_type' AND b.size_bytes = (p ->> 'size_bytes')::integer) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: object_missing' USING ERRCODE = '22023';
  END IF;
  -- 0164: the thumbnail is a stored image blob of this tenant (≤ 256 KiB), as the main object is
  IF p ? 'thumb_sha256' AND NOT EXISTS (SELECT 1 FROM public.clinical_media_blobs b WHERE b.tenant_id = a.tenant_id AND b.sha256 = p ->> 'thumb_sha256'
                   AND b.content_type IN ('image/jpeg','image/png','image/webp') AND b.size_bytes <= 262144) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: thumb' USING ERRCODE = '22023';
  END IF;
  v_exam := (p ->> 'examination_id')::uuid;
  IF v_exam IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.id = v_exam AND e.visit_id = v.id AND e.state = 'draft') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: examination_not_draft' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.clinical_media (tenant_id, branch_id, patient_id, visit_id, examination_id, kind, angle, content_type, size_bytes, width, height,
                                       sha256, object_key, file_name, taken_at, uploaded_by, uploaded_as, thumb_sha256, thumb_width, thumb_height,
                                       area, intimate_requested_by, intimate_agreed_at, intimate_companion)
    VALUES (v.tenant_id, v.branch_id, public.patient_canonical(v.tenant_id, v.patient_id), v.id, v_exam, p ->> 'kind', p ->> 'angle', p ->> 'content_type',
            (p ->> 'size_bytes')::integer, (p ->> 'width')::integer, (p ->> 'height')::integer, p ->> 'sha256',
            'tenants/' || v.tenant_id::text || '/clinical-media/' || (p ->> 'sha256'), btrim(coalesce(p ->> 'file_name', '')),
            coalesce((p ->> 'taken_at')::timestamptz, clock_timestamp()), a.staff_id, a.role,
            p ->> 'thumb_sha256', (p ->> 'thumb_width')::integer, (p ->> 'thumb_height')::integer,
            v_area, v_doctor, CASE WHEN v_doctor IS NOT NULL THEN clock_timestamp() END, p #>> '{intimate,companion}')
    RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation OR invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: media' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'clinical_media', v_id, 'success', 'media_uploaded');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v.branch_id, 'ClinicalMediaAdded', 'clinical_media', v_id,
          jsonb_strip_nulls(jsonb_build_object('media_id', v_id, 'visit_id', v.id, 'branch_id', v.branch_id, 'kind', p ->> 'kind', 'angle', p ->> 'angle')));
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.media_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  o jsonb := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END;
  n jsonb := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || (coalesce(n, o) ->> 'tenant_id'), 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'clinical media are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF TG_TABLE_NAME = 'clinical_media' AND n ->> 'removed_at' IS NOT NULL THEN
      RAISE EXCEPTION 'media open present' USING ERRCODE = '42501';
    END IF;
    IF TG_TABLE_NAME = 'media_tokens' AND (n ->> 'used_count')::integer <> 0 THEN
      RAISE EXCEPTION 'a token opens unused' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'clinical_media_blobs' THEN
    RAISE EXCEPTION 'media bytes never change' USING ERRCODE = '42501';
  END IF;
  IF TG_TABLE_NAME = 'media_tokens' THEN
    IF (n ->> 'used_count')::integer <> (o ->> 'used_count')::integer + 1 OR n ->> 'last_used_at' IS NULL
       OR n - 'used_count' - 'last_used_at' IS DISTINCT FROM o - 'used_count' - 'last_used_at' THEN
      RAISE EXCEPTION 'a token changes only by use' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- 0271: the area is who may open the photo, not its content; it may be named or corrected (media_area_set, audited with the new value).
  IF o ->> 'removed_at' IS NULL AND n ->> 'area' IS NOT NULL AND n ->> 'area' IS DISTINCT FROM o ->> 'area' AND n - 'area' IS NOT DISTINCT FROM o - 'area' THEN
    RETURN NEW;
  END IF;
  IF o ->> 'removed_at' IS NOT NULL OR n ->> 'removed_at' IS NULL
     OR n - 'removed_at' - 'removed_by' - 'removed_as' - 'removed_reason' IS DISTINCT FROM o - 'removed_at' - 'removed_by' - 'removed_as' - 'removed_reason' THEN
    RAISE EXCEPTION 'media change only by removal, once' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.examination_id AND e.state = 'signed') THEN
    RAISE EXCEPTION 'media of a signed examination are final' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.media_list(p_patient uuid, p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := public.media_reader();
  v_canon uuid := public.patient_canonical(v_tenant, p_patient);
  r jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', m.id, 'visit_id', m.visit_id, 'branch_id', m.branch_id, 'examination_id', m.examination_id,
           'kind', m.kind, 'angle', m.angle, 'content_type', m.content_type, 'size_bytes', m.size_bytes, 'width', m.width, 'height', m.height,
           'file_name', m.file_name, 'taken_at', m.taken_at, 'uploaded_by', m.uploaded_by, 'uploaded_as', m.uploaded_as,
           'area', m.area, 'thumb_width', m.thumb_width, 'thumb_height', m.thumb_height)) ORDER BY m.taken_at DESC, m.id), '[]'::jsonb)
    INTO r
    FROM public.clinical_media m
   WHERE m.tenant_id = v_tenant AND m.patient_id = ANY (public.patient_cluster(v_tenant, v_canon))
     AND (p_visit IS NULL OR m.visit_id = p_visit)
     AND m.removed_at IS NULL AND public.media_open(m);
  -- Audited when something is shown (a reader who lost the branch sees nothing and no longer holds the
  -- branch the audit row would need, CLIN-026).
  IF r <> '[]'::jsonb THEN
    PERFORM public.audit_append('clinical_read', 'patient', v_canon, 'success', 'media_listed');
  END IF;
  RETURN r;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.media_compare(p_a uuid, p_b uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := public.media_reader();
  ma public.clinical_media;
  mb public.clinical_media;
  x public.clinical_media;
  v_protocol jsonb;
  v_reasons text[] := '{}';
  wa bigint;
  wb bigint;
BEGIN
  IF p_a IS NULL OR p_b IS NULL OR p_a = p_b THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: compare' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO ma FROM public.clinical_media m WHERE m.tenant_id = v_tenant AND m.id = p_a;
  SELECT * INTO mb FROM public.clinical_media m WHERE m.tenant_id = v_tenant AND m.id = p_b;
  IF ma.id IS NULL OR mb.id IS NULL OR ma.removed_at IS NOT NULL OR mb.removed_at IS NOT NULL
     OR NOT public.media_open(ma) OR NOT public.media_open(mb) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: media not found' USING ERRCODE = 'P0002';
  END IF;
  IF ma.kind <> 'photo' OR mb.kind <> 'photo'
     OR public.patient_canonical(v_tenant, ma.patient_id) <> public.patient_canonical(v_tenant, mb.patient_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: compare' USING ERRCODE = '22023';
  END IF;
  IF mb.taken_at < ma.taken_at OR mb.taken_at = ma.taken_at AND mb.id < ma.id THEN
    x := ma; ma := mb; mb := x;
  END IF;
  v_protocol := public.setting_value_at('SET-29', NULL, clock_timestamp());
  IF ma.angle <> mb.angle THEN
    v_reasons := v_reasons || 'angle_differs'::text;
  END IF;
  IF NOT (coalesce(v_protocol, '[]'::jsonb) @> to_jsonb(ma.angle) AND coalesce(v_protocol, '[]'::jsonb) @> to_jsonb(mb.angle)) THEN
    v_reasons := v_reasons || 'angle_not_in_protocol'::text;
  END IF;
  wa := ma.width::bigint * mb.height::bigint;
  wb := mb.width::bigint * ma.height::bigint;
  IF abs(wa - wb) * 20 > greatest(wa, wb) THEN
    v_reasons := v_reasons || 'aspect_differs'::text;
  END IF;
  IF mb.taken_at - ma.taken_at < interval '24 hours' THEN
    v_reasons := v_reasons || 'time_too_close'::text;
  END IF;
  PERFORM public.audit_append('clinical_read', 'clinical_media', ma.id, 'success', 'media_compared');
  RETURN jsonb_build_object('status', CASE WHEN cardinality(v_reasons) = 0 THEN 'comparable' ELSE 'warning' END,
                            'comparable', cardinality(v_reasons) = 0, 'reasons', to_jsonb(v_reasons),
                            'earlier', jsonb_build_object('id', ma.id, 'angle', ma.angle, 'taken_at', ma.taken_at, 'width', ma.width, 'height', ma.height),
                            'later', jsonb_build_object('id', mb.id, 'angle', mb.angle, 'taken_at', mb.taken_at, 'width', mb.width, 'height', mb.height));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.media_token_issue(p_media uuid, p_purpose text, p_token_hash text, p_ttl_seconds integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  m public.clinical_media;
  t public.media_tokens;
  v_now timestamptz;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('doctor','nurse','therapist','facility_head','records_officer','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read clinical media' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('clinical_read') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: clinical reads are not available' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_purpose, '') NOT IN ('view','download') OR coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$'
     OR p_ttl_seconds IS NULL OR p_ttl_seconds NOT BETWEEN 1 AND 600 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: token' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO m FROM public.clinical_media x WHERE x.tenant_id = a.tenant_id AND x.id = p_media;
  IF NOT FOUND OR m.removed_at IS NOT NULL OR NOT public.media_open(m) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: media not found' USING ERRCODE = 'P0002';
  END IF;
  -- RATE-4 (ACCESS-29): at most 60 photos a minute for one staff member. Counted under tenant_actor_lock(), so parallel loads cannot pass together.
  IF (SELECT count(*) FROM public.media_tokens x WHERE x.tenant_id = a.tenant_id AND x.staff_id = a.staff_id
         AND x.issued_at > clock_timestamp() - interval '1 minute') >= 60 THEN
    RAISE EXCEPTION 'ERR_RATE_LIMITED: media' USING ERRCODE = '54000';
  END IF;
  v_now := clock_timestamp(); -- HYG-016: one clock read, after tenant_actor_lock(); issued_at and expires_at share it
  INSERT INTO public.media_tokens (tenant_id, branch_id, media_id, staff_id, acting_role, token_hash, purpose, issued_at, expires_at)
  VALUES (m.tenant_id, m.branch_id, m.id, a.staff_id, a.role, p_token_hash, p_purpose, v_now, v_now + make_interval(secs => p_ttl_seconds))
  RETURNING * INTO t;
  PERFORM public.audit_append('clinical_read', 'clinical_media', m.id, 'success', 'media_token_issued');
  RETURN jsonb_build_object('token_id', t.id, 'expires_at', t.expires_at);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.media_token_redeem(p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  t public.media_tokens;
  m public.clinical_media;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('doctor','nurse','therapist','facility_head','records_officer','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read clinical media' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('clinical_read') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: clinical reads are not available' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO t FROM public.media_tokens x WHERE x.token_hash = coalesce(p_token_hash, '') AND x.tenant_id = a.tenant_id FOR UPDATE;
  IF NOT FOUND OR t.staff_id <> a.staff_id OR t.acting_role <> a.role THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: link not found' USING ERRCODE = 'P0002';
  END IF;
  IF clock_timestamp() > t.expires_at THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: link_expired' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM public.clinical_media x WHERE x.tenant_id = t.tenant_id AND x.id = t.media_id;
  IF m.removed_at IS NOT NULL OR NOT public.media_open(m) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: access_revoked' USING ERRCODE = '42501';
  END IF;
  UPDATE public.media_tokens SET used_count = used_count + 1, last_used_at = clock_timestamp() WHERE tenant_id = t.tenant_id AND id = t.id;
  PERFORM public.audit_append(CASE WHEN t.purpose = 'download' THEN 'media_download' ELSE 'media_view' END, 'clinical_media', m.id, 'success',
                              CASE WHEN t.purpose = 'download' THEN 'media_downloaded' ELSE 'media_viewed' END);
  RETURN jsonb_build_object('media_id', m.id, 'purpose', t.purpose, 'content_type', m.content_type, 'size_bytes', m.size_bytes,
                            'sha256', m.sha256, 'object_key', m.object_key, 'file_name', m.file_name,
                            -- 0164: the thumbnail (null on a row without one)
                            'thumb_sha256', m.thumb_sha256,
                            'thumb_content_type', (SELECT bl.content_type FROM public.clinical_media_blobs bl WHERE bl.tenant_id = m.tenant_id AND bl.sha256 = m.thumb_sha256));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.media_blob_get(p_token_hash text) RETURNS bytea
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b bytea;
BEGIN
  SELECT bl.content INTO b
    FROM public.media_tokens t
    JOIN public.clinical_media m ON m.tenant_id = t.tenant_id AND m.id = t.media_id
    JOIN public.clinical_media_blobs bl ON bl.tenant_id = m.tenant_id AND bl.sha256 = m.sha256
   WHERE t.token_hash = coalesce(p_token_hash, '') AND t.tenant_id = public.app_tenant_id()
     AND t.staff_id = public.app_staff_id() AND t.acting_role = public.app_acting_role()
     AND t.used_count >= 1 AND clock_timestamp() <= t.expires_at
     AND m.removed_at IS NULL AND public.media_open(m);
  IF b IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: media not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN b;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.media_blob_get(p_token_hash text, p_thumb boolean) RETURNS bytea
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b bytea;
BEGIN
  SELECT bl.content INTO b
    FROM public.media_tokens t
    JOIN public.clinical_media m ON m.tenant_id = t.tenant_id AND m.id = t.media_id
    JOIN public.clinical_media_blobs bl ON bl.tenant_id = m.tenant_id
     AND bl.sha256 = CASE WHEN coalesce(p_thumb, false) THEN coalesce(m.thumb_sha256, m.sha256) ELSE m.sha256 END
   WHERE t.token_hash = coalesce(p_token_hash, '') AND t.tenant_id = public.app_tenant_id()
     AND t.staff_id = public.app_staff_id() AND t.acting_role = public.app_acting_role()
     AND t.used_count >= 1 AND clock_timestamp() <= t.expires_at
     AND m.removed_at IS NULL AND public.media_open(m);
  IF b IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: media not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN b;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.media_blob_locate(p_token_hash text, p_thumb boolean) RETURNS TABLE (content bytea, object_key text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN QUERY
  SELECT bl.content, 'tenants/' || bl.tenant_id::text || '/clinical-media/' || bl.sha256
    FROM public.media_tokens t
    JOIN public.clinical_media m ON m.tenant_id = t.tenant_id AND m.id = t.media_id
    JOIN public.clinical_media_blobs bl ON bl.tenant_id = m.tenant_id
     AND bl.sha256 = CASE WHEN coalesce(p_thumb, false) THEN coalesce(m.thumb_sha256, m.sha256) ELSE m.sha256 END
   WHERE t.token_hash = coalesce(p_token_hash, '') AND t.tenant_id = public.app_tenant_id()
     AND t.staff_id = public.app_staff_id() AND t.acting_role = public.app_acting_role()
     AND t.used_count >= 1 AND clock_timestamp() <= t.expires_at
     AND m.removed_at IS NULL AND public.media_open(m);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: media not found' USING ERRCODE = 'P0002';
  END IF;
END
$$;
