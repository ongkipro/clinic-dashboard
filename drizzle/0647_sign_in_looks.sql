-- 0647_sign_in_looks: the sign-in pages of the staff in the look of the clinic (owner, 27 Dec 2026). Risk: access (an answer before the sign-in).
-- 1. sign_in_looks: what the Owner approved for the sign-in pages: on or off, name, colour, logo, icon in three sizes, and the key of the clinic's own sign-in link.
--    Append-only: a change is the next version, the highest one is in force. No grant and no policy: read and written through the functions below only.
-- 2. One source for each value: name and colour come from clinic_look (SET-1, 0593, 0629), the logo is the clinic's logo of public_sites. A version keeps them as they were when
--    the Owner saved, so nobody else (Admin Pusat changes SET-1, Marketing the logo) changes a page on which passwords are typed.
-- 3. Which clinic, before anybody signed in: only by link_key, 122 random bits. No slug, no host, no e-mail address: those would tell a stranger which clinics exist. An unknown
--    key, one that was renewed, a look that is off and a closed clinic are the same empty answer, and the page is then the one of KlinikMu.
-- 4. The bytes stand where the pictures of the clinic already stand (public_site_media, 0173), so the orphan GC (0183) covers them as it is.
-- Expand-only: one table, nine functions, nothing replaced. Rollback: the older image never calls them.
CREATE TABLE public.sign_in_looks (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  version integer NOT NULL,
  enabled boolean NOT NULL,
  name text NOT NULL,
  accent text,
  logo_media_id uuid,
  icon_media_id uuid,
  icon_192_media_id uuid,
  icon_48_media_id uuid,
  link_key text NOT NULL,
  set_by uuid NOT NULL,
  set_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT sign_in_looks_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT sign_in_looks_version_key UNIQUE (tenant_id, version),
  CONSTRAINT sign_in_looks_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT sign_in_looks_logo_fk FOREIGN KEY (tenant_id, logo_media_id) REFERENCES public.public_site_media(tenant_id, id) ON DELETE restrict,
  CONSTRAINT sign_in_looks_icon_fk FOREIGN KEY (tenant_id, icon_media_id) REFERENCES public.public_site_media(tenant_id, id) ON DELETE restrict,
  CONSTRAINT sign_in_looks_icon_192_fk FOREIGN KEY (tenant_id, icon_192_media_id) REFERENCES public.public_site_media(tenant_id, id) ON DELETE restrict,
  CONSTRAINT sign_in_looks_icon_48_fk FOREIGN KEY (tenant_id, icon_48_media_id) REFERENCES public.public_site_media(tenant_id, id) ON DELETE restrict,
  CONSTRAINT sign_in_looks_set_by_fk FOREIGN KEY (tenant_id, set_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT sign_in_looks_version_check CHECK (version >= 1),
  CONSTRAINT sign_in_looks_accent_check CHECK (accent IS NULL OR accent ~ '^#[0-9A-Fa-f]{6}$'),
  CONSTRAINT sign_in_looks_link_key_check CHECK (link_key ~ '^[0-9a-f]{32}$'),
  CONSTRAINT sign_in_looks_icons_check CHECK ((icon_media_id IS NULL) = (icon_192_media_id IS NULL) AND (icon_media_id IS NULL) = (icon_48_media_id IS NULL))
);--> statement-breakpoint
CREATE INDEX sign_in_looks_link_key_idx ON public.sign_in_looks (link_key);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.sign_in_looks', 'tenant-shared', 'org', '{}', 'sign_in_look_save (src/modules/org/sign-in-look)', 'none; the whole clinic');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.sign_in_looks', 'never');--> statement-breakpoint
ALTER TABLE public.sign_in_looks ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.sign_in_looks FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.sign_in_looks_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'ERR_IMMUTABLE: sign_in_looks rows are never updated or deleted' USING ERRCODE = '55000';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.sign_in_looks_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER sign_in_looks_guard BEFORE UPDATE OR DELETE ON public.sign_in_looks FOR EACH ROW EXECUTE FUNCTION public.sign_in_looks_guard();--> statement-breakpoint
ALTER TABLE public.sign_in_looks ENABLE ALWAYS TRIGGER sign_in_looks_guard;--> statement-breakpoint
CREATE TRIGGER sign_in_looks_no_truncate BEFORE TRUNCATE ON public.sign_in_looks FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.sign_in_looks ENABLE ALWAYS TRIGGER sign_in_looks_no_truncate;--> statement-breakpoint

-- The look in force of one clinic, or no row. Internal.
CREATE FUNCTION public.sign_in_look_of(p_tenant uuid) RETURNS SETOF public.sign_in_looks
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT l.* FROM public.sign_in_looks l WHERE l.tenant_id = p_tenant ORDER BY l.version DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.sign_in_look_of(uuid) FROM PUBLIC;--> statement-breakpoint
-- The file name of a stored picture of one clinic: hash and extension. Internal.
CREATE FUNCTION public.sign_in_file(p_tenant uuid, p_media uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.sha256 || '.' || CASE m.content_type WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png' ELSE 'webp' END
    FROM public.public_site_media m WHERE m.tenant_id = p_tenant AND m.id = p_media
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.sign_in_file(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- Pengaturan > Halaman Masuk (Owner): the look in force and, in `now`, what name, colour and logo of the clinic are today.
CREATE FUNCTION public.sign_in_look_view() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  l public.sign_in_looks;
  v_now jsonb;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the sign-in look is the Owner''s' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO l FROM public.sign_in_look_of(a.tenant_id);
  v_now := public.clinic_look(a.tenant_id, clock_timestamp());
  RETURN jsonb_build_object('version', coalesce(l.version, 0), 'enabled', coalesce(l.enabled, false), 'key', l.link_key, 'name', l.name, 'accent', l.accent,
    'logo', public.sign_in_file(a.tenant_id, l.logo_media_id), 'icon', public.sign_in_file(a.tenant_id, l.icon_media_id), 'icon48', public.sign_in_file(a.tenant_id, l.icon_48_media_id), 'set_at', l.set_at,
    'now', jsonb_build_object('name', v_now ->> 'clinic_name', 'accent', v_now ->> 'accent',
      'logo', (SELECT regexp_replace(s.logo, '^.*/', '') FROM public.public_sites s WHERE s.tenant_id = a.tenant_id)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.sign_in_look_view() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.sign_in_look_view() TO clinic_app;--> statement-breakpoint

-- Registers one picture and returns the key to upload to, or null when the bytes are in the database. A logo becomes the clinic's logo of Situs Klinik too (its draft: what
-- patients see changes when the site is published), so there is one logo.
CREATE FUNCTION public.sign_in_picture_put(p_kind text, p_sha256 text, p_content_type text, p_size integer, p_content bytea) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_media uuid;
  v_db boolean;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the sign-in look is the Owner''s' USING ERRCODE = '42501';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('logo','icon') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  IF p_content_type IS NULL OR p_content_type NOT IN ('image/jpeg','image/png','image/webp') OR (p_kind = 'icon' AND p_content_type <> 'image/png') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: type' USING ERRCODE = '22023';
  END IF;
  IF p_size IS NULL OR p_size NOT BETWEEN 1 AND 1048576 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: size' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_sha256, '') !~ '^[0-9a-f]{64}$'
     OR (p_content IS NOT NULL AND (encode(sha256(p_content), 'hex') <> p_sha256 OR octet_length(p_content) <> p_size)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: checksum' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock_shared(public._object_lock_key(a.tenant_id, p_sha256)); -- 0183: the orphan GC waits for this upload
  INSERT INTO public.public_site_media (tenant_id, sha256, content_type, size_bytes, content, created_by)
  VALUES (a.tenant_id, p_sha256, p_content_type, p_size, p_content, a.staff_id)
  ON CONFLICT (tenant_id, sha256) DO NOTHING;
  -- the stored row decides where the bytes are (the same picture may be there from before)
  SELECT m.id, m.content IS NOT NULL INTO v_media, v_db FROM public.public_site_media m WHERE m.tenant_id = a.tenant_id AND m.sha256 = p_sha256;
  IF v_media IS NULL THEN
    RAISE EXCEPTION 'ERR_CONFLICT: picture' USING ERRCODE = '40001';
  END IF;
  IF p_kind = 'logo' THEN
    UPDATE public.public_sites s SET logo = '/media/public/' || s.slug || '/' || public.sign_in_file(a.tenant_id, v_media), updated_by = a.staff_id, updated_at = clock_timestamp()
     WHERE s.tenant_id = a.tenant_id;
  END IF;
  RETURN CASE WHEN v_db THEN NULL ELSE 'tenants/' || a.tenant_id::text || '/public-media/' || p_sha256 END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.sign_in_picture_put(text, text, text, integer, bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.sign_in_picture_put(text, text, text, integer, bytea) TO clinic_app;--> statement-breakpoint

-- The next version. p_seen: the version the page was drawn with. p_logo, p_icons: hashes of pictures of this clinic, p_icons in the order 512, 192, 48;
-- null keeps what is there, an empty text or an empty list takes it away.
-- p_new_link: another key; the old link and every device that remembers it show KlinikMu again until the next sign-in.
CREATE FUNCTION public.sign_in_look_save(p_seen integer, p_enabled boolean, p_logo text, p_icons text[], p_new_link boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  l public.sign_in_looks;
  v_now jsonb;
  v_logo uuid;
  v_icons uuid[];
  v_key text;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock(); -- one writer per clinic at a time
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the sign-in look is the Owner''s' USING ERRCODE = '42501';
  END IF;
  IF p_seen IS NULL OR p_enabled IS NULL OR p_new_link IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: look' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO l FROM public.sign_in_look_of(a.tenant_id);
  IF coalesce(l.version, 0) <> p_seen THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the look changed' USING ERRCODE = '40001';
  END IF;
  IF p_logo IS NULL THEN
    v_logo := l.logo_media_id;
  ELSIF p_logo <> '' THEN
    SELECT m.id INTO v_logo FROM public.public_site_media m WHERE m.tenant_id = a.tenant_id AND m.sha256 = p_logo;
    IF v_logo IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: logo' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  IF p_icons IS NULL THEN
    v_icons := ARRAY[l.icon_media_id, l.icon_192_media_id, l.icon_48_media_id];
  ELSIF cardinality(p_icons) > 0 THEN
    SELECT array_agg(m.id ORDER BY i.n) INTO v_icons FROM unnest(p_icons) WITH ORDINALITY i(sha, n)
      JOIN public.public_site_media m ON m.tenant_id = a.tenant_id AND m.sha256 = i.sha AND m.content_type = 'image/png';
    IF coalesce(cardinality(v_icons), 0) <> 3 OR cardinality(p_icons) <> 3 THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: icon' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  v_key := CASE WHEN l.link_key IS NULL OR p_new_link THEN replace(gen_random_uuid()::text, '-', '') ELSE l.link_key END;
  -- Another link changes only the link: name and colour stay as the Owner last approved them.
  v_now := CASE WHEN p_new_link AND l.version IS NOT NULL THEN jsonb_build_object('clinic_name', l.name, 'accent', l.accent) ELSE public.clinic_look(a.tenant_id, clock_timestamp()) END;
  INSERT INTO public.sign_in_looks (tenant_id, version, enabled, name, accent, logo_media_id, icon_media_id, icon_192_media_id, icon_48_media_id, link_key, set_by)
  VALUES (a.tenant_id, p_seen + 1, p_enabled, v_now ->> 'clinic_name', v_now ->> 'accent', v_logo, v_icons[1], v_icons[2], v_icons[3], v_key, a.staff_id);
  PERFORM public.audit_append('settings_change', 'tenant', a.tenant_id, 'success',
    CASE WHEN p_new_link AND l.link_key IS NOT NULL THEN 'sign_in_link_renewed' WHEN p_enabled THEN 'sign_in_look_set' ELSE 'sign_in_look_off' END);
  RETURN jsonb_build_object('version', p_seen + 1, 'key', v_key, 'name', v_now ->> 'clinic_name', 'accent', v_now ->> 'accent');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.sign_in_look_save(integer, boolean, text, text[], boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.sign_in_look_save(integer, boolean, text, text[], boolean) TO clinic_app;--> statement-breakpoint

-- Before the sign-in, no clinic bound: the look behind one key, or null. No id of the clinic is in it.
CREATE FUNCTION public.sign_in_look_by_key(p_key text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('name', l.name, 'accent', l.accent, 'logo', public.sign_in_file(l.tenant_id, l.logo_media_id), 'icon', public.sign_in_file(l.tenant_id, l.icon_media_id),
      'icon192', public.sign_in_file(l.tenant_id, l.icon_192_media_id), 'icon48', public.sign_in_file(l.tenant_id, l.icon_48_media_id))
    FROM (SELECT DISTINCT k.tenant_id FROM public.sign_in_looks k WHERE k.link_key = p_key) t
    CROSS JOIN LATERAL public.sign_in_look_of(t.tenant_id) l
    JOIN public.tenants_registry r ON r.id = t.tenant_id AND r.lifecycle_state IN ('onboarding','live','suspended')
   WHERE l.link_key = p_key AND l.enabled
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.sign_in_look_by_key(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.sign_in_look_by_key(text) TO clinic_app;--> statement-breakpoint
-- One picture of that look, by its file name; anything else of the clinic is no row.
CREATE FUNCTION public.sign_in_picture_by_key(p_key text, p_file text) RETURNS TABLE (content_type text, size_bytes integer, content bytea, object_key text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.content_type, m.size_bytes, m.content, CASE WHEN m.content IS NULL THEN 'tenants/' || m.tenant_id::text || '/public-media/' || m.sha256 END
    FROM (SELECT DISTINCT k.tenant_id FROM public.sign_in_looks k WHERE k.link_key = p_key) t
    CROSS JOIN LATERAL public.sign_in_look_of(t.tenant_id) l
    JOIN public.tenants_registry r ON r.id = t.tenant_id AND r.lifecycle_state IN ('onboarding','live','suspended')
    JOIN public.public_site_media m ON m.tenant_id = l.tenant_id AND m.id IN (l.logo_media_id, l.icon_media_id, l.icon_192_media_id, l.icon_48_media_id)
   WHERE l.link_key = p_key AND l.enabled AND public.sign_in_file(l.tenant_id, m.id) = p_file
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.sign_in_picture_by_key(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.sign_in_picture_by_key(text, text) TO clinic_app;--> statement-breakpoint
-- The key this device may remember, or null: of the bound clinic for its own active staff (p_invitation null), or of the clinic of an open invitation for who holds its link.
CREATE FUNCTION public.sign_in_key_for(p_invitation text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid;
BEGIN
  IF p_invitation IS NULL THEN
    v_tenant := (public.approval_actor()).tenant_id;
  ELSE
    SELECT i.tenant_id INTO v_tenant FROM public.staff_invitations i WHERE i.token_hash = p_invitation AND i.state = 'pending' AND i.expires_at > clock_timestamp();
    IF v_tenant IS NULL THEN
      SELECT o.tenant_id INTO v_tenant FROM public.tenant_owner_invitations o WHERE o.token_hash = p_invitation AND o.state = 'issued' AND o.expires_at > clock_timestamp();
    END IF;
  END IF;
  RETURN (SELECT l.link_key FROM public.sign_in_look_of(v_tenant) l WHERE l.enabled);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.sign_in_key_for(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.sign_in_key_for(text) TO clinic_app;
