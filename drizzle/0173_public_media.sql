-- HYG-AUDIT-10 wave 18 (lane w18-media; PR-64, G-29, UX-50, spec 17 "tenant accent/logo/hero photo only"; DEC-153/158 split): the hero
-- photo and the logo of the public clinic site, uploaded in /situs and served on the booking host at /media/public/<slug>/<sha256>.<ext>.
-- Never patient data: marketing images chosen by Owner, Admin Pusat or Marketing.
--
-- (1) public_site_media: content-addressed per tenant (tenant_id, sha256). The bytes live in `content` (the database store, used while
--     OBJECT_STORE_* is unset) or in the configured object store at tenants/<tenant>/public-media/<sha256> (`content` NULL; the app
--     encrypts every object with the KEK ring, src/lib/object-store/crypt.ts, like clinical media). Raster only (JPEG, PNG, WebP; an SVG
--     logo is refused: lighter than sanitising), ≤ 5 MiB; the app sniffs the type, refuses EXIF/XMP and computes the sha256 from the
--     bytes; a content row is re-checked here. Insert-only: rows are never updated or deleted (guard trigger), like the other
--     content-addressed stores. RLS on, no policy and no grant: only the two definers below touch it.
-- (2) public_sites.logo: the logo ref, the same format and CHECK as hero_photo.
-- (3) site_media_put(kind, sha256, type, size, content): Owner, Admin Pusat, Marketing (_site_actor, as site_save_settings). Needs the
--     site row (Simpan first). Registers the bytes (content) or the object (content NULL: returns the key to upload to), sets
--     hero_photo or logo to /media/public/<current slug>/<sha256>.<ext>, appends an audit event (settings_change, public_site,
--     public_site_hero_set / public_site_logo_set). The same bytes twice are one row (a retry is harmless: content-addressed).
-- (4) public_site_media_get(slug, file): the unbound read for the booking host. Only a live tenant's published site with live counsel
--     approval (public_site_by_slug's gates), and only a file its published snapshot names: an unpublished, suspended or revoked site,
--     another tenant's file and a never-published upload are all the same not-found (no row). The file must equal one of the
--     snapshot's image fields exactly (heroPhoto, logo, a treatment's heroPhoto).
-- (6) `media` joins the reserved slugs (hosts.ts RESERVED_SEGMENTS parity): /media/public/ is a booking-host route prefix.
-- (5) _site_media_ref(slug, ref): a valid ref re-pointed at the current slug (the slug may change until the first publish; the media row is
--     keyed by tenant, not slug). _site_build_facts (latest body 0145), site_admin_view and site_commit_publish (latest bodies 0136) are
--     re-created with `logo` next to `heroPhoto`, both through _site_media_ref; nothing else in their bodies changes. Signatures,
--     volatility, SECURITY DEFINER, search_path and grants unchanged (CREATE OR REPLACE keeps the ACL).

CREATE TABLE public.public_site_media (
  "id" uuid DEFAULT uuid_generate_v7() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "sha256" text NOT NULL,
  "content_type" text NOT NULL,
  "size_bytes" integer NOT NULL,
  "content" bytea,
  "created_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "public_site_media_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "public_site_media_tenant_id_id_key" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "public_site_media_sha_key" UNIQUE ("tenant_id", "sha256"),
  CONSTRAINT "public_site_media_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$' AND "content_type" IN ('image/jpeg','image/png','image/webp')
    AND "size_bytes" BETWEEN 1 AND 5242880
    AND ("content" IS NULL OR ("sha256" = encode(sha256("content"), 'hex') AND "size_bytes" = octet_length("content"))))
);--> statement-breakpoint
ALTER TABLE public.public_site_media ADD CONSTRAINT "public_site_media_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.public_site_media ADD CONSTRAINT "public_site_media_tenant_id_created_by_staff_tenant_id_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.public_site_media ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.public_site_media FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.public_site_media_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'ERR_IMMUTABLE: public_site_media rows are never updated or deleted' USING ERRCODE = '55000';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.public_site_media_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER public_site_media_guard BEFORE UPDATE OR DELETE ON public.public_site_media FOR EACH ROW EXECUTE FUNCTION public.public_site_media_guard();--> statement-breakpoint
ALTER TABLE public.public_site_media ENABLE ALWAYS TRIGGER public_site_media_guard;--> statement-breakpoint
CREATE TRIGGER public_site_media_no_truncate BEFORE TRUNCATE ON public.public_site_media FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.public_site_media ENABLE ALWAYS TRIGGER public_site_media_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.public_site_media', 'tenant-shared', 'public-site', '{}', 'site_media_put, public_site_media_get (src/modules/public-site/media.ts)', 'none (content-addressed per tenant)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.public_site_media', 'never');--> statement-breakpoint

ALTER TABLE public.public_sites ADD COLUMN "logo" text;--> statement-breakpoint
ALTER TABLE public.public_sites ADD CONSTRAINT "public_sites_logo_check" CHECK ("logo" is null or "logo" ~ '^/media/public/[a-z0-9-]+/[a-f0-9]{64}\.(jpg|jpeg|png|webp)$');--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.public_site_reserved_slugs() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY[
    'aftercare','antrean','api','apotek','audit','ekspor','hari-ini','jadwal',
    'jadwal-staf','kampanye','kasir','katalog','keluhan','kepatuhan','keuangan',
    'komisi','laporan','layanan','lead','logbook','masuk','otomasi','pasien',
    'pasienku','pembelian','pemeriksaan','pendampingan','pengaturan','pengguna-akses',
    'permintaan','persetujuan','persetujuan-tindakan','pesan','piutang','privasi',
    'ringkasan','ruang','satusehat','saya','simulasi','situs','staf','stok',
    'templat','vendor','verifikasi','terkunci','aktifkan-2fa','dev','undangan','layar-antrean',
    'media'
  ]::text[];
$$;--> statement-breakpoint

CREATE FUNCTION public._site_media_ref(p_slug text, p_ref text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_ref IS NOT NULL AND btrim(p_ref) ~ '^/media/public/[a-z0-9-]+/[a-f0-9]{64}\.(jpg|jpeg|png|webp)$'
    THEN '/media/public/' || p_slug || '/' || split_part(btrim(p_ref), '/', 5) ELSE NULL END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public._site_media_ref(text, text) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.site_media_put(p_kind text, p_sha256 text, p_content_type text, p_size integer, p_content bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_site public.public_sites%ROWTYPE;
  v_ref text;
  v_db boolean;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing'], NULL);
  IF p_kind IS NULL OR p_kind NOT IN ('hero','logo') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  IF p_content_type IS NULL OR p_content_type NOT IN ('image/jpeg','image/png','image/webp') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: type' USING ERRCODE = '22023';
  END IF;
  IF p_size IS NULL OR p_size NOT BETWEEN 1 AND 5242880 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: size' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_sha256, '') !~ '^[0-9a-f]{64}$'
     OR (p_content IS NOT NULL AND (encode(sha256(p_content), 'hex') <> p_sha256 OR octet_length(p_content) <> p_size)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: checksum' USING ERRCODE = '22023';
  END IF;
  PERFORM public.feature_gate_lock('public_site_publish');
  SELECT * INTO v_site FROM public.public_sites s WHERE s.tenant_id = a.tenant_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: site settings missing' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.public_site_media (tenant_id, sha256, content_type, size_bytes, content, created_by)
  VALUES (a.tenant_id, p_sha256, p_content_type, p_size, p_content, a.staff_id)
  ON CONFLICT (tenant_id, sha256) DO NOTHING;
  -- the stored row decides where the bytes are (the same image stored before the object store was configured stays in the database)
  SELECT m.content IS NOT NULL INTO v_db FROM public.public_site_media m WHERE m.tenant_id = a.tenant_id AND m.sha256 = p_sha256;
  v_ref := '/media/public/' || v_site.slug || '/' || p_sha256 || '.'
    || CASE p_content_type WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' ELSE 'webp' END;
  IF p_kind = 'hero' THEN
    UPDATE public.public_sites SET hero_photo = v_ref, updated_by = a.staff_id, updated_at = clock_timestamp() WHERE tenant_id = a.tenant_id;
  ELSE
    UPDATE public.public_sites SET logo = v_ref, updated_by = a.staff_id, updated_at = clock_timestamp() WHERE tenant_id = a.tenant_id;
  END IF;
  PERFORM public.audit_append('settings_change', 'public_site', a.tenant_id, 'success', 'public_site_' || p_kind || '_set');
  RETURN jsonb_build_object('ref', v_ref,
    'objectKey', CASE WHEN v_db THEN NULL ELSE 'tenants/' || a.tenant_id::text || '/public-media/' || p_sha256 END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_media_put(text, text, text, integer, bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_media_put(text, text, text, integer, bytea) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.public_site_media_get(p_slug text, p_file text)
RETURNS TABLE (content_type text, size_bytes integer, content bytea, object_key text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_sha text := split_part(coalesce(p_file, ''), '.', 1);
  v_row record;
  v_ref text;
BEGIN
  IF coalesce(p_file, '') !~ '^[0-9a-f]{64}\.(jpg|jpeg|png|webp)$' OR v_slug = '' OR v_slug = ANY (public.public_site_reserved_slugs()) THEN
    RETURN;
  END IF;
  SELECT s.tenant_id, v.counsel_approval_id, v.snapshot INTO v_row
    FROM public.public_sites s
    JOIN public.tenants_registry tr ON tr.id = s.tenant_id
    JOIN public.public_site_versions v ON v.tenant_id = s.tenant_id AND v.version = s.published_version
   WHERE s.slug = v_slug AND s.state = 'published' AND tr.lifecycle_state = 'live';
  IF NOT FOUND OR public._public_site_counsel_approval(v_row.tenant_id) IS DISTINCT FROM v_row.counsel_approval_id THEN
    RETURN;
  END IF;
  -- Exact match on the snapshot's image fields only (site hero, logo, a treatment hero): never a substring of free text.
  v_ref := '/media/public/' || v_slug || '/' || p_file;
  IF v_row.snapshot->>'heroPhoto' IS DISTINCT FROM v_ref AND v_row.snapshot->>'logo' IS DISTINCT FROM v_ref
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_row.snapshot->'treatments') = 'array'
                                                             THEN v_row.snapshot->'treatments' ELSE '[]'::jsonb END) t
                      WHERE t->>'heroPhoto' = v_ref) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT m.content_type, m.size_bytes, m.content,
           CASE WHEN m.content IS NULL THEN 'tenants/' || m.tenant_id::text || '/public-media/' || m.sha256 END
      FROM public.public_site_media m
     WHERE m.tenant_id = v_row.tenant_id AND m.sha256 = v_sha;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.public_site_media_get(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.public_site_media_get(text, text) TO clinic_app;--> statement-breakpoint

-- (5) _site_build_facts (latest body 0145): logo added; heroPhoto through _site_media_ref.
CREATE OR REPLACE FUNCTION public._site_build_facts(p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_site public.public_sites%ROWTYPE;
  v_tenant public.tenants%ROWTYPE;
  v_counsel_id uuid := public._public_site_counsel_approval(p_tenant);
  v_tariff_allowed boolean := false;
  v_branches jsonb;
  v_treatments jsonb;
  v_templates jsonb;
  v_primary_addr text;
  v_primary_wa text;
  v_core jsonb;
  v_sha text;
  v_vendor jsonb;
BEGIN
  SELECT * INTO v_tenant FROM public.tenants WHERE id = p_tenant;
  SELECT * INTO v_site FROM public.public_sites WHERE tenant_id = p_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: site settings not configured' USING ERRCODE = 'P0002';
  END IF;

  -- Optional permissions are active ONLY when bound to the currently valid counsel approval!
  v_tariff_allowed := (v_counsel_id IS NOT NULL AND v_site.counsel_approval_id = v_counsel_id AND v_site.tariff_list_allowed);

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'slug', lower(b.code),
      'name', b.name,
      'city', coalesce(nullif(split_part(coalesce(b.address, ''), ',', 2), ''), b.name),
      'timezone', b.timezone,
      'address', b.address,
      'mapUrl', b.map_url,
      'whatsapp', b.whatsapp_number,
      'publishFrom', CASE WHEN b.publish_from IS NOT NULL THEN to_char(b.publish_from AT TIME ZONE b.timezone, 'YYYY-MM-DD') ELSE NULL END,
      'publishUntil', CASE WHEN b.publish_until IS NOT NULL THEN to_char(b.publish_until AT TIME ZONE b.timezone, 'YYYY-MM-DD') ELSE NULL END,
      'hours', coalesce((
        SELECT jsonb_agg(jsonb_build_object('weekday', h.weekday, 'opens', to_char(h.opens, 'HH24:MI'), 'closes', to_char(h.closes, 'HH24:MI')) ORDER BY h.weekday, h.opens)
          FROM public.branch_hours h
         WHERE h.tenant_id = b.tenant_id AND h.branch_id = b.id
      ), '[]'::jsonb)
    ) ORDER BY lower(b.code)
  ), '[]'::jsonb)
  INTO v_branches
  FROM public.branches b
  WHERE b.tenant_id = p_tenant
    AND b.publish_from IS NOT NULL
    AND b.publish_from <= v_now
    AND (b.publish_until IS NULL OR b.publish_until > v_now);

  -- G-32: the clinic contact comes from the first branch published now (not an unpublished or closed one).
  SELECT nullif(btrim(b.address), ''), nullif(btrim(b.whatsapp_number), '')
    INTO v_primary_addr, v_primary_wa
    FROM public.branches b
   WHERE b.tenant_id = p_tenant
     AND b.publish_from IS NOT NULL
     AND b.publish_from <= v_now
     AND (b.publish_until IS NULL OR b.publish_until > v_now)
   ORDER BY b.created_at ASC, b.id ASC
   LIMIT 1;

  v_vendor := public.vendor_identity();

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'slug', wf.public_slug,
      'name', cv.name,
      'category', cv.category,
      'purpose', wf.purpose,
      'performedBy', wf.performed_by,
      'durationMin', cv.treatment_min,
      'downtime', wf.downtime,
      'sessions', wf.sessions,
      'intervalDays', wf.interval_days,
      'contraindications', cv.contraindications,
      'priceNote', wf.price_note,
      'heroPhoto', wf.hero_photo,
      'heroAlt', wf.hero_alt,
      'caption', wf.caption,
      'clinicalReview', jsonb_build_object(
        'state', CASE
          WHEN wf.clinical_reviewed_version = cv.version
           AND wf.clinical_reviewed_artifact_sha IS NOT NULL
           AND wf.clinical_reviewed_artifact_sha = public._site_web_review_artifact_sha(
             wf.public_slug, cv.name, wf.purpose, wf.performed_by,
             cv.treatment_min, wf.downtime, wf.sessions, wf.interval_days,
             cv.contraindications, wf.hero_photo, wf.hero_alt, wf.caption
           )
          THEN 'approved' ELSE 'pending' END,
        'reviewedVersion', wf.clinical_reviewed_version,
        'currentVersion', cv.version,
        'reviewedArtifactHash', wf.clinical_reviewed_artifact_sha
      ),
      'publishPrice', wf.publish_price,
      'onlineBookable', cv.online_bookable,
      'published', wf.published,
      'branchSlugs', coalesce((
        SELECT jsonb_agg(lower(b.code) ORDER BY lower(b.code))
          FROM public.branch_services bs
          JOIN public.branches b ON b.tenant_id = bs.tenant_id AND b.id = bs.branch_id
         WHERE bs.tenant_id = p_tenant AND bs.item_id = ci.id
           AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
           AND (b.publish_until IS NULL OR b.publish_until > v_now)
      ), '[]'::jsonb),
      'branchPrices', coalesce((
        SELECT jsonb_object_agg(
          lower(b.code),
          coalesce((
            SELECT bp.price
              FROM public.branch_prices bp
             WHERE bp.tenant_id = p_tenant AND bp.branch_id = b.id AND bp.item_id = ci.id
               AND bp.state = 'active' AND bp.effective_from <= v_now
             ORDER BY bp.effective_from DESC, bp.created_at DESC
             LIMIT 1
          ), cv.normal_price)
        )
          FROM public.branch_services bs
          JOIN public.branches b ON b.tenant_id = bs.tenant_id AND b.id = bs.branch_id
         WHERE bs.tenant_id = p_tenant AND bs.item_id = ci.id
           AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
           AND (b.publish_until IS NULL OR b.publish_until > v_now)
      ), '{}'::jsonb)
    ) ORDER BY wf.public_slug
  ), '[]'::jsonb)
  INTO v_treatments
  FROM public.public_web_fields wf
  JOIN public.catalog_items ci ON ci.tenant_id = wf.tenant_id AND ci.id = wf.item_id AND ci.kind = 'service'
  JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
  WHERE wf.tenant_id = p_tenant AND wf.published = true;

  SELECT coalesce(jsonb_object_agg(t.kind, jsonb_build_object('version', t.version, 'body', t.body)), '{}'::jsonb)
    INTO v_templates
    FROM public.vendor_legal_templates t
   WHERE t.is_active = true;

  v_core := jsonb_build_object(
    'counselApproved', (v_counsel_id IS NOT NULL),
    'counselApprovalId', v_counsel_id,
    'tariffListAllowed', v_tariff_allowed,
    'brand', v_site.brand_name,
    'slug', v_site.slug,
    'accent', v_site.accent_hex,
    'heroPhoto', public._site_media_ref(v_site.slug, v_site.hero_photo),
    'logo', public._site_media_ref(v_site.slug, v_site.logo),
    'oneLine', v_site.one_line,
    'sections', jsonb_build_object(
      'treatments', v_site.show_treatments,
      'branches', v_site.show_branches,
      'doctors', v_site.show_doctors
    ),
    'branches', v_branches,
    'treatments', v_treatments,
    'legalTemplates', v_templates,
    'templateVars', jsonb_build_object(
      'klinik.nama', v_site.brand_name,
      -- G-32 / PR-55: real tenant and vendor-profile values; a missing or placeholder value is printed visibly marked,
      -- never as a plausible fake. The clinic has no email field yet (owner decision pending), so it is always marked.
      'klinik.alamat', coalesce(v_primary_addr, 'Alamat klinik (belum diisi)'),
      'klinik.kontak', coalesce(v_primary_wa, 'Kontak klinik (belum diisi)'),
      'klinik.email', 'Email klinik (belum diisi)',
      'vendor.nama', CASE
        WHEN nullif(btrim(coalesce(v_vendor ->> 'legal_name', '')), '') IS NULL THEN 'Nama pemroses data (belum diisi)'
        ELSE (v_vendor ->> 'legal_name') || CASE WHEN v_vendor -> 'placeholders' ? 'legal_name' THEN ' (contoh, belum diisi)' ELSE '' END
      END
    )
  );
  v_sha := encode(sha256(convert_to(v_core::text, 'UTF8')), 'hex');

  RETURN v_core || jsonb_build_object(
    'factsSha256', v_sha,
    'nowIso', to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
END
$$;--> statement-breakpoint

-- (5) site_admin_view (latest body 0136): logo added.
CREATE OR REPLACE FUNCTION public.site_admin_view() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_now timestamptz := clock_timestamp();
  v_site jsonb;
  v_legal_name text;
  v_counsel_id uuid;
  v_missing jsonb;
  v_branches jsonb;
  v_services jsonb;
  v_versions jsonb;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing','facility_head'], NULL);
  SELECT legal_name INTO v_legal_name FROM public.tenants WHERE id = a.tenant_id;
  v_counsel_id := public._public_site_counsel_approval(a.tenant_id);

  SELECT jsonb_build_object(
    'slug', s.slug,
    'state', s.state,
    'firstPublishedAt', s.first_published_at,
    'publishedVersion', s.published_version,
    'brandName', s.brand_name,
    'accentHex', s.accent_hex,
    'heroPhoto', s.hero_photo,
    'logo', s.logo,
    'oneLine', s.one_line,
    'showTreatments', s.show_treatments,
    'showBranches', s.show_branches,
    'showDoctors', s.show_doctors,
    'tariffListAllowed', s.tariff_list_allowed,
    'doctorTitlesAllowed', s.doctor_titles_allowed,
    'counselApprovalId', s.counsel_approval_id,
    'metaPixelId', s.meta_pixel_id,
    'gaMeasurementId', s.ga_measurement_id
  ) INTO v_site
  FROM public.public_sites s WHERE s.tenant_id = a.tenant_id;

  SELECT coalesce(jsonb_agg(m.label ORDER BY m.obligation_key), '[]'::jsonb)
    INTO v_missing
    FROM public.feature_gate_missing('public_site_publish') m;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'code', b.code,
      'slug', lower(b.code),
      'name', b.name,
      'timezone', b.timezone,
      'inPublishWindow', (b.publish_from IS NOT NULL AND b.publish_from <= v_now AND (b.publish_until IS NULL OR b.publish_until > v_now)),
      'publishFrom', b.publish_from,
      'publishUntil', b.publish_until
    ) ORDER BY b.code
  ), '[]'::jsonb) INTO v_branches
  FROM public.branches b WHERE b.tenant_id = a.tenant_id;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'itemId', ci.id,
      'code', ci.code,
      'name', cv.name,
      'category', cv.category,
      'activeVersion', cv.version,
      'onlineBookable', cv.online_bookable,
      'contraindications', cv.contraindications,
      'durationMin', cv.treatment_min,
      'webField', CASE WHEN wf.id IS NULL THEN NULL ELSE jsonb_build_object(
        'publicSlug', wf.public_slug,
        'published', wf.published,
        'publishPrice', wf.publish_price,
        'purpose', wf.purpose,
        'performedBy', wf.performed_by,
        'downtime', wf.downtime,
        'sessions', wf.sessions,
        'intervalDays', wf.interval_days,
        'priceNote', wf.price_note,
        'heroPhoto', wf.hero_photo,
        'heroAlt', wf.hero_alt,
        'caption', wf.caption,
        'clinicalReviewedVersion', wf.clinical_reviewed_version,
        'clinicalReviewedArtifactSha', wf.clinical_reviewed_artifact_sha,
        'clinicalReviewedAt', wf.clinical_reviewed_at,
        'currentArtifactSha', public._site_web_review_artifact_sha(
          wf.public_slug, cv.name, wf.purpose, wf.performed_by,
          cv.treatment_min, wf.downtime, wf.sessions, wf.interval_days,
          cv.contraindications, wf.hero_photo, wf.hero_alt, wf.caption
        ),
        'clinicalReviewCurrent', (
          wf.clinical_reviewed_version = cv.version
          AND wf.clinical_reviewed_artifact_sha IS NOT NULL
          AND wf.clinical_reviewed_artifact_sha = public._site_web_review_artifact_sha(
            wf.public_slug, cv.name, wf.purpose, wf.performed_by,
            cv.treatment_min, wf.downtime, wf.sessions, wf.interval_days,
            cv.contraindications, wf.hero_photo, wf.hero_alt, wf.caption
          )
        )
      ) END
    ) ORDER BY ci.code
  ), '[]'::jsonb) INTO v_services
  FROM public.catalog_items ci
  JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
  LEFT JOIN public.public_web_fields wf ON wf.tenant_id = ci.tenant_id AND wf.item_id = ci.id
  WHERE ci.tenant_id = a.tenant_id AND ci.kind = 'service';

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'version', v.version,
      'slug', v.slug,
      'publishedAt', v.published_at,
      'tariffListAllowed', v.tariff_list_allowed
    ) ORDER BY v.version DESC
  ), '[]'::jsonb) INTO v_versions
  FROM (
    SELECT version, slug, published_at, tariff_list_allowed
      FROM public.public_site_versions
     WHERE tenant_id = a.tenant_id
     ORDER BY version DESC
     LIMIT 10
  ) v;

  RETURN jsonb_build_object(
    'site', v_site,
    'suggestedSlug', regexp_replace(lower(regexp_replace(coalesce(v_legal_name, 'klinik'), '^(pt|cv)\.?\s+', '', 'i')), '[^a-z0-9]+', '-', 'g'),
    'counselGateOpen', (v_counsel_id IS NOT NULL),
    'currentCounselApprovalId', v_counsel_id,
    'counselMissingLabels', v_missing,
    'branches', v_branches,
    'services', v_services,
    'recentVersions', v_versions
  );
END
$$;--> statement-breakpoint

-- (5) site_commit_publish (latest body 0136): logo allow-listed, checked and stored; heroPhoto through _site_media_ref.
CREATE OR REPLACE FUNCTION public.site_commit_publish(p_snapshot jsonb, p_expected_facts_sha text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_site public.public_sites%ROWTYPE;
  v_counsel_id uuid;
  v_facts jsonb;
  v_tariff_allowed boolean;
  v_now timestamptz := clock_timestamp();
  v_next_ver integer;
  v_snap_sha text;
  v_branch jsonb;
  v_hr jsonb;
  v_t jsonb;
  v_bt jsonb;
  v_bs text;
  v_lk text;
  v_lp jsonb;
  v_wf record;
  v_expected_price bigint;
  v_allowed_branches text[];
  v_canonical_branches jsonb;
  v_canonical_treatments jsonb;
  v_canonical_legal jsonb;
  v_canonical_sections jsonb;
  v_stored_snapshot jsonb;
  v_consult_tariff jsonb := jsonb_build_object('kind', 'consultation', 'text', 'Harga dijelaskan saat konsultasi');
  v_expected_branch jsonb;
  v_expected_treatment jsonb;
  v_current_review_sha text;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing'], 'public_site');
  PERFORM public.feature_gate_lock('public_site_publish');
  SELECT * INTO v_site FROM public.public_sites s WHERE s.tenant_id = a.tenant_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: site settings missing' USING ERRCODE = 'P0002';
  END IF;
  PERFORM 1 FROM public.public_web_fields wf WHERE wf.tenant_id = a.tenant_id ORDER BY wf.item_id FOR SHARE;
  PERFORM 1 FROM public.catalog_versions cv WHERE cv.tenant_id = a.tenant_id AND cv.state = 'active' ORDER BY cv.item_id FOR SHARE;

  v_counsel_id := public._public_site_counsel_approval(a.tenant_id);
  IF v_counsel_id IS NULL THEN
    RAISE EXCEPTION 'ERR_GATE_CLOSED: public_site_counsel unapproved or expired' USING ERRCODE = '55000';
  END IF;

  v_facts := public._site_build_facts(a.tenant_id);
  IF p_expected_facts_sha IS DISTINCT FROM (v_facts->>'factsSha256') THEN
    RAISE EXCEPTION 'ERR_CONFLICT: master facts changed between projection and publish' USING ERRCODE = '55000';
  END IF;

  -- Build authoritative canonical projections strictly from locked approved DB sources.
  v_tariff_allowed := (v_site.counsel_approval_id = v_counsel_id AND v_site.tariff_list_allowed);
  v_canonical_sections := jsonb_build_object(
    'treatments', v_site.show_treatments,
    'branches', v_site.show_branches,
    'doctors', v_site.show_doctors
  );

  SELECT coalesce(array_agg(lower(b.code) ORDER BY lower(b.code)), ARRAY[]::text[]),
         coalesce(jsonb_agg(
           jsonb_build_object(
             'slug', lower(b.code),
             'name', btrim(b.name),
             'city', btrim(coalesce(nullif(split_part(coalesce(b.address, ''), ',', 2), ''), b.name)),
             'timezone', coalesce(nullif(b.timezone, ''), 'Asia/Jakarta'),
             'address', NULLIF(btrim(coalesce(b.address, '')), ''),
             'mapUrl', CASE
               WHEN b.map_url IS NOT NULL AND length(btrim(b.map_url)) <= 450 AND btrim(b.map_url) ~ '^https://(maps\.google\.com|www\.google\.com/maps|maps\.app\.goo\.gl)/[^\s"''<>]+$'
               THEN btrim(b.map_url) ELSE NULL END,
             'whatsapp', CASE
               WHEN b.whatsapp_number IS NOT NULL AND regexp_replace(b.whatsapp_number, '[^0-9]', '', 'g') ~ '^[1-9][0-9]{7,14}$'
               THEN regexp_replace(b.whatsapp_number, '[^0-9]', '', 'g') ELSE NULL END,
             'hours', coalesce((
               SELECT jsonb_agg(jsonb_build_object('weekday', h.weekday, 'opens', to_char(h.opens, 'HH24:MI'), 'closes', to_char(h.closes, 'HH24:MI')) ORDER BY h.weekday, h.opens)
                 FROM public.branch_hours h
                WHERE h.tenant_id = b.tenant_id AND h.branch_id = b.id
             ), '[]'::jsonb),
             'closures', '[]'::jsonb
           ) ORDER BY lower(b.code)
         ), '[]'::jsonb)
    INTO v_allowed_branches, v_canonical_branches
    FROM public.branches b
   WHERE b.tenant_id = a.tenant_id
     AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
     AND (b.publish_until IS NULL OR b.publish_until > v_now);

  IF coalesce(array_length(v_allowed_branches, 1), 0) = 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: at least one active branch required' USING ERRCODE = '22023';
  END IF;

  v_canonical_legal := public._site_canonical_legal_pages(v_facts->'templateVars');

  -- 1. Strict fail-closed validation of caller-supplied p_snapshot (top-level + every nested object).
  IF p_snapshot IS NULL OR jsonb_typeof(p_snapshot) <> 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: snapshot must be object' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_snapshot) k
     WHERE k <> ALL (ARRAY['brand','slug','accent','heroPhoto','logo','oneLine','sections','branches','treatments','doctors','legalPages','builtAt'])
  ) THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unallowlisted top-level snapshot key' USING ERRCODE = '22023';
  END IF;
  IF position(a.tenant_id::text in p_snapshot::text) > 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: raw tenant_id forbidden in public snapshot' USING ERRCODE = '22023';
  END IF;
  IF (p_snapshot->>'slug') IS DISTINCT FROM v_site.slug
     OR (p_snapshot->>'brand') IS DISTINCT FROM btrim(v_site.brand_name)
     OR (p_snapshot->>'accent') IS DISTINCT FROM (CASE WHEN v_site.accent_hex ~* '^#[0-9a-f]{6}$' THEN v_site.accent_hex ELSE NULL END)
     OR (p_snapshot->>'oneLine') IS DISTINCT FROM NULLIF(btrim(coalesce(v_site.one_line, '')), '') THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: top-level site fields mismatch locked source' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_snapshot->'sections') <> 'object'
     OR (p_snapshot->'sections') IS DISTINCT FROM v_canonical_sections THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: sections mismatch locked source' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_snapshot->'doctors') <> 'array' OR jsonb_array_length(p_snapshot->'doctors') <> 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: doctors must be empty array until T-125' USING ERRCODE = '22023';
  END IF;
  -- HYG-AUDIT-10 (0173): the hero photo and the logo are re-pointed at the current slug (_site_media_ref).
  IF (p_snapshot->>'heroPhoto') IS DISTINCT FROM public._site_media_ref(v_site.slug, v_site.hero_photo) THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: heroPhoto mismatch or invalid ref' USING ERRCODE = '22023';
  END IF;
  IF (p_snapshot->>'logo') IS DISTINCT FROM public._site_media_ref(v_site.slug, v_site.logo) THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: logo mismatch or invalid ref' USING ERRCODE = '22023';
  END IF;

  -- 2. Strict nested branch validation (reject NULL/missing slugs, unknown keys, closures, or tampered values).
  IF jsonb_typeof(p_snapshot->'branches') <> 'array' OR jsonb_array_length(p_snapshot->'branches') = 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: branches must be non-empty array' USING ERRCODE = '22023';
  END IF;
  FOR v_branch IN SELECT * FROM jsonb_array_elements(p_snapshot->'branches') LOOP
    IF jsonb_typeof(v_branch) <> 'object' THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: branch item must be object' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_object_keys(v_branch) bk
       WHERE bk <> ALL (ARRAY['slug','name','city','timezone','address','mapUrl','whatsapp','hours','closures'])
    ) THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unallowlisted nested branch key' USING ERRCODE = '22023';
    END IF;
    IF (v_branch->>'slug') IS NULL OR btrim(v_branch->>'slug') = '' OR NOT ((v_branch->>'slug') = ANY (v_allowed_branches)) THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: missing or unauthorized branch slug %', coalesce(v_branch->>'slug', '<NULL>') USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(v_branch->'closures') <> 'array' OR jsonb_array_length(v_branch->'closures') <> 0 THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: stored branch closures must be empty' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(v_branch->'hours') <> 'array' THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: branch hours must be array' USING ERRCODE = '22023';
    END IF;
    FOR v_hr IN SELECT * FROM jsonb_array_elements(v_branch->'hours') LOOP
      IF jsonb_typeof(v_hr) <> 'object' OR EXISTS (
        SELECT 1 FROM jsonb_object_keys(v_hr) hk WHERE hk <> ALL (ARRAY['weekday','opens','closes'])
      ) THEN
        RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unallowlisted branch hour key' USING ERRCODE = '22023';
      END IF;
    END LOOP;
    SELECT cb INTO v_expected_branch
      FROM jsonb_array_elements(v_canonical_branches) cb
     WHERE cb->>'slug' = v_branch->>'slug'
     LIMIT 1;
    IF v_expected_branch IS NULL OR v_branch IS DISTINCT FROM v_expected_branch THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: branch payload mismatch locked master for %', v_branch->>'slug' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF jsonb_array_length(p_snapshot->'branches') <> jsonb_array_length(v_canonical_branches) THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: branch set mismatch locked active branches' USING ERRCODE = '22023';
  END IF;

  -- 3. Strict nested legalPages validation (exact 3 keys, strict nested keys, exact canonical rendered body & sha256).
  IF jsonb_typeof(p_snapshot->'legalPages') <> 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: legalPages must be object' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_snapshot->'legalPages') lk
     WHERE lk <> ALL (ARRAY['kebijakan-privasi','syarat-ketentuan','kebijakan-pembatalan'])
  ) THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unallowlisted legalPages key' USING ERRCODE = '22023';
  END IF;
  FOREACH v_lk IN ARRAY ARRAY['kebijakan-privasi','syarat-ketentuan','kebijakan-pembatalan'] LOOP
    v_lp := (p_snapshot->'legalPages')->v_lk;
    IF v_lp IS NULL OR jsonb_typeof(v_lp) <> 'object' OR EXISTS (
      SELECT 1 FROM jsonb_object_keys(v_lp) lpk WHERE lpk <> ALL (ARRAY['kind','version','templateSha256','body'])
    ) THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: invalid legalPage shape for %', v_lk USING ERRCODE = '22023';
    END IF;
    IF v_lp IS DISTINCT FROM (v_canonical_legal->v_lk) THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: legalPage mismatch locked template for %', v_lk USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- 4. Build authoritative canonical treatments from locked reviewed sources & validate caller treatments fail-closed.
  IF v_site.show_treatments THEN
    SELECT coalesce(jsonb_agg(t_row.obj ORDER BY t_row.slug), '[]'::jsonb)
      INTO v_canonical_treatments
      FROM (
        SELECT
          wf.public_slug AS slug,
          jsonb_build_object(
            'slug', wf.public_slug,
            'name', btrim(cv.name),
            'category', NULLIF(btrim(coalesce(cv.category, '')), ''),
            'purpose', btrim(wf.purpose),
            'performedBy', btrim(wf.performed_by),
            'duration', CASE WHEN cv.treatment_min IS NOT NULL AND cv.treatment_min > 0
              THEN public._site_format_id_int(cv.treatment_min::bigint) || ' menit' ELSE NULL END,
            'downtime', NULLIF(btrim(coalesce(wf.downtime, '')), ''),
            'sessions', CASE WHEN wf.sessions IS NOT NULL AND wf.sessions > 0 THEN
              public._site_format_id_int(wf.sessions::bigint) || ' sesi' ||
              CASE WHEN wf.interval_days IS NOT NULL AND wf.interval_days > 0
                THEN ', jarak ' || public._site_format_id_int(wf.interval_days::bigint) || ' hari' ELSE '' END
              ELSE NULL END,
            'contraindications', NULLIF(btrim(coalesce(cv.contraindications, '')), ''),
            'heroPhoto', CASE
              WHEN wf.hero_photo IS NOT NULL AND btrim(wf.hero_photo) ~ '^/media/public/[a-z0-9-]+/[a-f0-9]{64}\.(jpg|jpeg|png|webp)$'
              THEN btrim(wf.hero_photo) ELSE NULL END,
            'heroAlt', NULLIF(btrim(coalesce(wf.hero_alt, '')), ''),
            'caption', NULLIF(btrim(coalesce(wf.caption, '')), ''),
            'tariff', CASE
              WHEN v_tariff_allowed AND wf.publish_price AND br.first_price IS NOT NULL AND br.first_price > 0 THEN
                jsonb_build_object(
                  'kind', 'amount',
                  'amount', br.first_price,
                  'text', 'Rp' || public._site_format_id_int(br.first_price),
                  'note', NULLIF(btrim(coalesce(wf.price_note, '')), '')
                )
              ELSE v_consult_tariff
            END,
            'bookable', cv.online_bookable,
            'branchSlugs', br.slugs,
            'branchTariffs', br.tariffs
          ) AS obj
        FROM public.public_web_fields wf
        JOIN public.catalog_items ci ON ci.tenant_id = wf.tenant_id AND ci.id = wf.item_id AND ci.kind = 'service'
        JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
        JOIN LATERAL (
          SELECT
            jsonb_agg(sub.bslug ORDER BY sub.bslug) AS slugs,
            (array_agg(sub.eff_price ORDER BY sub.bslug) FILTER (WHERE sub.eff_price IS NOT NULL))[1] AS first_price,
            jsonb_agg(
              jsonb_build_object(
                'branchSlug', sub.bslug,
                'tariff', CASE
                  WHEN v_tariff_allowed AND wf.publish_price AND sub.eff_price IS NOT NULL AND sub.eff_price > 0 THEN
                    jsonb_build_object(
                      'kind', 'amount',
                      'amount', sub.eff_price,
                      'text', 'Rp' || public._site_format_id_int(sub.eff_price),
                      'note', NULLIF(btrim(coalesce(wf.price_note, '')), '')
                    )
                  ELSE v_consult_tariff
                END
              ) ORDER BY sub.bslug
            ) AS tariffs
          FROM (
            SELECT
              lower(b.code) AS bslug,
              coalesce((
                SELECT bp.price
                  FROM public.branch_prices bp
                 WHERE bp.tenant_id = a.tenant_id AND bp.branch_id = b.id AND bp.item_id = ci.id
                   AND bp.state = 'active' AND bp.effective_from <= v_now
                 ORDER BY bp.effective_from DESC, bp.created_at DESC
                 LIMIT 1
              ), cv.normal_price) AS eff_price
            FROM public.branch_services bs
            JOIN public.branches b ON b.tenant_id = bs.tenant_id AND b.id = bs.branch_id
            WHERE bs.tenant_id = a.tenant_id AND bs.item_id = ci.id
              AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
              AND (b.publish_until IS NULL OR b.publish_until > v_now)
          ) sub
        ) br ON br.slugs IS NOT NULL
        WHERE wf.tenant_id = a.tenant_id
          AND wf.published = true
          AND wf.clinical_reviewed_version = cv.version
          AND wf.clinical_reviewed_artifact_sha IS NOT NULL
          AND wf.clinical_reviewed_artifact_sha = public._site_web_review_artifact_sha(
            wf.public_slug, cv.name, wf.purpose, wf.performed_by,
            cv.treatment_min, wf.downtime, wf.sessions, wf.interval_days,
            cv.contraindications, wf.hero_photo, wf.hero_alt, wf.caption
          )
      ) t_row;
  ELSE
    v_canonical_treatments := '[]'::jsonb;
  END IF;

  IF jsonb_typeof(p_snapshot->'treatments') <> 'array' THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: treatments must be array' USING ERRCODE = '22023';
  END IF;
  IF NOT v_site.show_treatments AND jsonb_array_length(p_snapshot->'treatments') <> 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: treatments must be empty when section hidden' USING ERRCODE = '22023';
  END IF;

  FOR v_t IN SELECT * FROM jsonb_array_elements(p_snapshot->'treatments') LOOP
    IF jsonb_typeof(v_t) <> 'object' OR EXISTS (
      SELECT 1 FROM jsonb_object_keys(v_t) tk
       WHERE tk <> ALL (ARRAY['slug','name','category','purpose','performedBy','duration','downtime','sessions','contraindications','heroPhoto','heroAlt','caption','tariff','bookable','branchSlugs','branchTariffs'])
    ) THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unallowlisted treatment field for %', coalesce(v_t->>'slug', '<NULL>') USING ERRCODE = '22023';
    END IF;
    IF (v_t->>'slug') IS NULL OR btrim(v_t->>'slug') = '' THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: missing treatment slug' USING ERRCODE = '22023';
    END IF;

    SELECT wf.item_id, wf.public_slug, wf.publish_price, wf.purpose, wf.performed_by,
           wf.downtime, wf.sessions, wf.interval_days, wf.hero_photo, wf.hero_alt, wf.caption,
           wf.clinical_reviewed_version, wf.clinical_reviewed_artifact_sha,
           cv.version AS active_version, cv.name AS active_name, cv.treatment_min,
           cv.contraindications, cv.normal_price
      INTO v_wf
      FROM public.public_web_fields wf
      JOIN public.catalog_items ci ON ci.tenant_id = wf.tenant_id AND ci.id = wf.item_id AND ci.kind = 'service'
      JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
     WHERE wf.tenant_id = a.tenant_id AND wf.public_slug = (v_t->>'slug') AND wf.published = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unpublished or unknown treatment %', v_t->>'slug' USING ERRCODE = '22023';
    END IF;
    v_current_review_sha := public._site_web_review_artifact_sha(
      v_wf.public_slug, v_wf.active_name, v_wf.purpose, v_wf.performed_by,
      v_wf.treatment_min, v_wf.downtime, v_wf.sessions, v_wf.interval_days,
      v_wf.contraindications, v_wf.hero_photo, v_wf.hero_alt, v_wf.caption
    );
    IF v_wf.clinical_reviewed_version IS DISTINCT FROM v_wf.active_version
       OR v_wf.clinical_reviewed_artifact_sha IS NULL
       OR v_wf.clinical_reviewed_artifact_sha IS DISTINCT FROM v_current_review_sha THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unreviewed treatment %', v_t->>'slug' USING ERRCODE = '22023';
    END IF;

    -- Validate nested tariff object shape strictly
    IF jsonb_typeof(v_t->'tariff') <> 'object' OR EXISTS (
      SELECT 1 FROM jsonb_object_keys(v_t->'tariff') tfk WHERE tfk <> ALL (ARRAY['kind','amount','text','note'])
    ) THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: invalid tariff object for %', v_t->>'slug' USING ERRCODE = '22023';
    END IF;
    IF NOT (v_tariff_allowed AND v_wf.publish_price) AND (v_t->'tariff') IS DISTINCT FROM v_consult_tariff THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: hidden tariff leaked for %', v_t->>'slug' USING ERRCODE = '22023';
    END IF;

    -- Validate nested branchSlugs & branchTariffs fail-closed (no NULL slugs, no unknown nested keys)
    IF jsonb_typeof(v_t->'branchSlugs') <> 'array' OR jsonb_array_length(v_t->'branchSlugs') = 0 THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: invalid branchSlugs for %', v_t->>'slug' USING ERRCODE = '22023';
    END IF;
    FOR v_bs IN SELECT jsonb_array_elements_text(v_t->'branchSlugs') LOOP
      IF v_bs IS NULL OR NOT (v_bs = ANY (v_allowed_branches)) THEN
        RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unauthorized treatment branchSlug %', coalesce(v_bs, '<NULL>') USING ERRCODE = '22023';
      END IF;
    END LOOP;

    IF jsonb_typeof(v_t->'branchTariffs') <> 'array' THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: branchTariffs must be array for %', v_t->>'slug' USING ERRCODE = '22023';
    END IF;
    FOR v_bt IN SELECT * FROM jsonb_array_elements(v_t->'branchTariffs') LOOP
      IF jsonb_typeof(v_bt) <> 'object' OR EXISTS (
        SELECT 1 FROM jsonb_object_keys(v_bt) btk WHERE btk <> ALL (ARRAY['branchSlug','tariff'])
      ) THEN
        RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unallowlisted branchTariff key for %', v_t->>'slug' USING ERRCODE = '22023';
      END IF;
      IF (v_bt->>'branchSlug') IS NULL OR NOT ((v_bt->>'branchSlug') = ANY (v_allowed_branches)) THEN
        RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: missing or unauthorized branchTariff branch %', coalesce(v_bt->>'branchSlug', '<NULL>') USING ERRCODE = '22023';
      END IF;
      IF jsonb_typeof(v_bt->'tariff') <> 'object' OR EXISTS (
        SELECT 1 FROM jsonb_object_keys(v_bt->'tariff') btfk WHERE btfk <> ALL (ARRAY['kind','amount','text','note'])
      ) THEN
        RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: invalid nested branchTariff tariff for %', v_t->>'slug' USING ERRCODE = '22023';
      END IF;
      IF NOT (v_tariff_allowed AND v_wf.publish_price) THEN
        IF (v_bt->'tariff') IS DISTINCT FROM v_consult_tariff THEN
          RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: hidden branch tariff leaked' USING ERRCODE = '22023';
        END IF;
      ELSIF (v_bt->'tariff'->>'kind') = 'amount' THEN
        SELECT coalesce((
          SELECT bp.price
            FROM public.branch_prices bp
            JOIN public.branches b ON b.tenant_id = bp.tenant_id AND b.id = bp.branch_id
           WHERE bp.tenant_id = a.tenant_id AND lower(b.code) = (v_bt->>'branchSlug')
             AND bp.item_id = v_wf.item_id AND bp.state = 'active' AND bp.effective_from <= v_now
           ORDER BY bp.effective_from DESC, bp.created_at DESC
           LIMIT 1
        ), v_wf.normal_price) INTO v_expected_price;
        IF ((v_bt->'tariff'->>'amount')::bigint) IS DISTINCT FROM v_expected_price THEN
          RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: price mismatch for %', v_t->>'slug' USING ERRCODE = '22023';
        END IF;
      END IF;
    END LOOP;

    -- Exact equality against authoritative SQL canonical treatment projection
    SELECT ct INTO v_expected_treatment
      FROM jsonb_array_elements(v_canonical_treatments) ct
     WHERE ct->>'slug' = v_t->>'slug'
     LIMIT 1;
    IF v_expected_treatment IS NULL OR v_t IS DISTINCT FROM v_expected_treatment THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: treatment payload mismatch locked reviewed source for %', v_t->>'slug' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF jsonb_array_length(p_snapshot->'treatments') <> jsonb_array_length(v_canonical_treatments) THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: treatment set mismatch locked reviewed treatments' USING ERRCODE = '22023';
  END IF;

  -- Fail closed even if caller omitted a published live-branch treatment whose clinical review is missing or stale.
  IF v_site.show_treatments AND EXISTS (
    SELECT 1
      FROM public.public_web_fields wf
      JOIN public.catalog_items ci ON ci.tenant_id = wf.tenant_id AND ci.id = wf.item_id AND ci.kind = 'service'
      JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
     WHERE wf.tenant_id = a.tenant_id
       AND wf.published = true
       AND EXISTS (
         SELECT 1
           FROM public.branch_services bs
           JOIN public.branches b ON b.tenant_id = bs.tenant_id AND b.id = bs.branch_id
          WHERE bs.tenant_id = a.tenant_id AND bs.item_id = ci.id
            AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
            AND (b.publish_until IS NULL OR b.publish_until > v_now)
       )
       AND (
         wf.clinical_reviewed_version IS DISTINCT FROM cv.version
         OR wf.clinical_reviewed_artifact_sha IS NULL
         OR wf.clinical_reviewed_artifact_sha IS DISTINCT FROM public._site_web_review_artifact_sha(
           wf.public_slug, cv.name, wf.purpose, wf.performed_by,
           cv.treatment_min, wf.downtime, wf.sessions, wf.interval_days,
           cv.contraindications, wf.hero_photo, wf.hero_alt, wf.caption
         )
       )
  ) THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: unreviewed or stale clinical review on published treatment' USING ERRCODE = '22023';
  END IF;

  -- Construct stored snapshot strictly from authoritative locked SQL facts (never raw caller JSON!).
  v_stored_snapshot := jsonb_build_object(
    'brand', btrim(v_site.brand_name),
    'slug', v_site.slug,
    'accent', CASE WHEN v_site.accent_hex ~* '^#[0-9a-f]{6}$' THEN v_site.accent_hex ELSE NULL END,
    'heroPhoto', public._site_media_ref(v_site.slug, v_site.hero_photo),
    'logo', public._site_media_ref(v_site.slug, v_site.logo),
    'oneLine', NULLIF(btrim(coalesce(v_site.one_line, '')), ''),
    'sections', v_canonical_sections,
    'branches', v_canonical_branches,
    'treatments', v_canonical_treatments,
    'doctors', '[]'::jsonb,
    'legalPages', v_canonical_legal,
    'builtAt', to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );

  SELECT coalesce(max(version), 0) + 1 INTO v_next_ver
    FROM public.public_site_versions
   WHERE tenant_id = a.tenant_id;

  v_snap_sha := encode(sha256(convert_to(v_stored_snapshot::text, 'UTF8')), 'hex');

  INSERT INTO public.public_site_versions (
    tenant_id, site_id, version, slug, counsel_approval_id,
    tariff_list_allowed, doctor_titles_allowed,
    snapshot, snapshot_sha256, published_by, published_as, published_at
  ) VALUES (
    a.tenant_id, v_site.id, v_next_ver, v_site.slug, v_counsel_id,
    v_tariff_allowed, (v_site.counsel_approval_id = v_counsel_id AND v_site.doctor_titles_allowed),
    v_stored_snapshot, v_snap_sha, a.staff_id, a.role, v_now
  );

  UPDATE public.public_sites
     SET state = 'published',
         first_published_at = coalesce(first_published_at, v_now),
         published_version = v_next_ver,
         counsel_approval_id = v_counsel_id,
         tariff_list_allowed = v_tariff_allowed,
         doctor_titles_allowed = (v_site.counsel_approval_id = v_counsel_id AND v_site.doctor_titles_allowed),
         updated_by = a.staff_id,
         updated_at = v_now
   WHERE tenant_id = a.tenant_id;

  PERFORM public.audit_append('settings_change', 'public_site', a.tenant_id, 'success', 'public_site_published');
  RETURN jsonb_build_object('version', v_next_ver, 'slug', v_site.slug);
END
$$;--> statement-breakpoint
