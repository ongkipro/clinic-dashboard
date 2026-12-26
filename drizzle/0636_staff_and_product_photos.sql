-- 0636_staff_and_product_photos: photos. One photo for a staff member and one for a product or material (owner, 26 Dec 2026). Risk: access.
-- 1. photo_versions: who or what the picture is of, and which picture. Append-only: a new photo is the next version, taking it away is a version without a picture; the highest
--    version is the photo of now. No grant and no policy: read and written through the functions below only.
-- 2. The bytes stand where the pictures of the clinic already stand: public_site_media (0173), content-addressed per clinic, in the database or, with an object store, encrypted
--    under tenants/<clinic>/public-media/. So the orphan GC (0183) covers them as it is. Never clinical_media: these are not patient photos and have none of its access rules.
--    Nothing here makes a picture public: public_site_media_get answers only for a file the published site names.
-- 3. Who may: a staff member their own; for a colleague the roles and reach of staff_phone_set (0575: Owner, Admin Pusat, the manager of their branch); for a product or material
--    the roles of catalog_publish (Owner, Admin Pusat, Manager). Every set and remove is an audit event.
-- 4. Who sees: every active staff member of the clinic, and only a photo of now. An older one or one taken away is the same not-found as a file of another clinic.
-- Expand-only: one table, six functions, nothing replaced. Rollback: the older image never calls them.
CREATE TABLE public.photo_versions (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  staff_id uuid,
  item_id uuid,
  version integer NOT NULL,
  media_id uuid,
  set_by uuid NOT NULL,
  set_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT photo_versions_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT photo_versions_staff_key UNIQUE (tenant_id, staff_id, version),
  CONSTRAINT photo_versions_item_key UNIQUE (tenant_id, item_id, version),
  CONSTRAINT photo_versions_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT photo_versions_staff_fk FOREIGN KEY (tenant_id, staff_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT photo_versions_item_fk FOREIGN KEY (tenant_id, item_id) REFERENCES public.catalog_items(tenant_id, id) ON DELETE restrict,
  CONSTRAINT photo_versions_media_fk FOREIGN KEY (tenant_id, media_id) REFERENCES public.public_site_media(tenant_id, id) ON DELETE restrict,
  CONSTRAINT photo_versions_set_by_fk FOREIGN KEY (tenant_id, set_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT photo_versions_subject_check CHECK ((staff_id IS NULL) <> (item_id IS NULL)),
  CONSTRAINT photo_versions_version_check CHECK (version >= 1)
);--> statement-breakpoint
CREATE INDEX photo_versions_media_idx ON public.photo_versions (tenant_id, media_id) WHERE media_id IS NOT NULL;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.photo_versions', 'tenant-shared', 'org', '{}', 'photo_set, photo_remove (src/modules/org/photos)', 'none; the staff member or the catalogue item');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.photo_versions', 'never');--> statement-breakpoint
ALTER TABLE public.photo_versions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.photo_versions FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.photo_versions_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'ERR_IMMUTABLE: photo_versions rows are never updated or deleted' USING ERRCODE = '55000';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.photo_versions_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER photo_versions_guard BEFORE UPDATE OR DELETE ON public.photo_versions FOR EACH ROW EXECUTE FUNCTION public.photo_versions_guard();--> statement-breakpoint
ALTER TABLE public.photo_versions ENABLE ALWAYS TRIGGER photo_versions_guard;--> statement-breakpoint
CREATE TRIGGER photo_versions_no_truncate BEFORE TRUNCATE ON public.photo_versions FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.photo_versions ENABLE ALWAYS TRIGGER photo_versions_no_truncate;--> statement-breakpoint

-- Who changes the photo of whom or what. Internal: judged after the clinic's staff_access lock, so two changes at once get two versions.
CREATE FUNCTION public.photo_actor(p_kind text, p_id uuid, OUT tenant_id uuid, OUT staff_id uuid) RETURNS record
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  tenant_id := a.tenant_id;
  staff_id := a.staff_id;
  IF p_kind = 'staff' THEN
    IF p_id IS NOT DISTINCT FROM a.staff_id THEN
      RETURN;
    END IF;
    IF a.role NOT IN ('owner','admin_pusat','manager') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: photo of a colleague' USING ERRCODE = '42501';
    END IF;
    IF public.staff_contact_reach(a.tenant_id, a.role, p_id) IS NOT TRUE THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
    END IF;
  ELSIF p_kind = 'item' THEN
    IF a.role NOT IN ('owner','admin_pusat','manager') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: photo of a product' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.catalog_items i WHERE i.tenant_id = a.tenant_id AND i.id = p_id AND i.kind IN ('product','material')) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: product not found' USING ERRCODE = 'P0002';
    END IF;
  ELSE
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.photo_actor(text, uuid) FROM PUBLIC;--> statement-breakpoint

-- Returns the key to upload to, or null when the bytes are in the database. The same picture again changes nothing. The application makes the picture small first
-- (480 px, src/modules/org/photos), so half a megabyte is plenty.
CREATE FUNCTION public.photo_set(p_kind text, p_id uuid, p_sha256 text, p_content_type text, p_size integer, p_content bytea) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_version integer;
  v_was uuid;
  v_media uuid;
  v_db boolean;
BEGIN
  SELECT * INTO a FROM public.photo_actor(p_kind, p_id);
  IF p_content_type IS NULL OR p_content_type NOT IN ('image/jpeg','image/png','image/webp') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: type' USING ERRCODE = '22023';
  END IF;
  IF p_size IS NULL OR p_size NOT BETWEEN 1 AND 524288 THEN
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
  IF v_media IS NULL THEN -- a version without a picture means taken away; never by accident (a snapshot older than another upload of the same picture)
    RAISE EXCEPTION 'ERR_CONFLICT: picture' USING ERRCODE = '40001';
  END IF;
  SELECT p.version, p.media_id INTO v_version, v_was FROM public.photo_versions p
   WHERE p.tenant_id = a.tenant_id AND CASE p_kind WHEN 'staff' THEN p.staff_id = p_id ELSE p.item_id = p_id END ORDER BY p.version DESC LIMIT 1;
  IF v_was IS DISTINCT FROM v_media THEN
    INSERT INTO public.photo_versions (tenant_id, staff_id, item_id, version, media_id, set_by)
    VALUES (a.tenant_id, CASE p_kind WHEN 'staff' THEN p_id END, CASE p_kind WHEN 'item' THEN p_id END, coalesce(v_version, 0) + 1, v_media, a.staff_id);
    PERFORM public.audit_append('settings_change', CASE p_kind WHEN 'staff' THEN 'staff' ELSE 'catalog_item' END, p_id, 'success', p_kind || '_photo_set');
  END IF;
  RETURN CASE WHEN v_db THEN NULL ELSE 'tenants/' || a.tenant_id::text || '/public-media/' || p_sha256 END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.photo_set(text, uuid, text, text, integer, bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.photo_set(text, uuid, text, text, integer, bytea) TO clinic_app;--> statement-breakpoint

-- Without a photo there is nothing to take away: no version, no event.
CREATE FUNCTION public.photo_remove(p_kind text, p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_version integer;
  v_was uuid;
BEGIN
  SELECT * INTO a FROM public.photo_actor(p_kind, p_id);
  SELECT p.version, p.media_id INTO v_version, v_was FROM public.photo_versions p
   WHERE p.tenant_id = a.tenant_id AND CASE p_kind WHEN 'staff' THEN p.staff_id = p_id ELSE p.item_id = p_id END ORDER BY p.version DESC LIMIT 1;
  IF v_was IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO public.photo_versions (tenant_id, staff_id, item_id, version, set_by)
  VALUES (a.tenant_id, CASE p_kind WHEN 'staff' THEN p_id END, CASE p_kind WHEN 'item' THEN p_id END, v_version + 1, a.staff_id);
  PERFORM public.audit_append('settings_change', CASE p_kind WHEN 'staff' THEN 'staff' ELSE 'catalog_item' END, p_id, 'success', p_kind || '_photo_removed');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.photo_remove(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.photo_remove(text, uuid) TO clinic_app;--> statement-breakpoint

-- The file names of the photos of now. p_items null: of the staff, all of them (the shell reads it once for every avatar). Otherwise of these products; an id may be the
-- catalogue item or its stock item, and comes back as it was asked.
CREATE FUNCTION public.photo_files(p_items uuid[]) RETURNS TABLE (id uuid, file text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF p_items IS NULL THEN
    RETURN QUERY
      SELECT x.staff_id, m.sha256 || '.' || replace(split_part(m.content_type, '/', 2), 'jpeg', 'jpg')
        FROM (SELECT DISTINCT ON (p.staff_id) p.staff_id, p.media_id FROM public.photo_versions p
               WHERE p.tenant_id = a.tenant_id AND p.staff_id IS NOT NULL ORDER BY p.staff_id, p.version DESC) x
        JOIN public.public_site_media m ON m.tenant_id = a.tenant_id AND m.id = x.media_id;
  ELSE
    RETURN QUERY
      SELECT q.id, m.sha256 || '.' || replace(split_part(m.content_type, '/', 2), 'jpeg', 'jpg')
        FROM (SELECT DISTINCT u AS id FROM unnest(p_items) u) q
        LEFT JOIN public.stock_items s ON s.tenant_id = a.tenant_id AND s.id = q.id
        CROSS JOIN LATERAL (SELECT p.media_id FROM public.photo_versions p
                             WHERE p.tenant_id = a.tenant_id AND p.item_id = coalesce(s.catalog_item_id, q.id) ORDER BY p.version DESC LIMIT 1) x
        JOIN public.public_site_media m ON m.tenant_id = a.tenant_id AND m.id = x.media_id;
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.photo_files(uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.photo_files(uuid[]) TO clinic_app;--> statement-breakpoint

-- One picture, for the route /saya/foto. Only a photo of now; any other name gives no row.
CREATE FUNCTION public.photo_open(p_file text) RETURNS TABLE (content_type text, size_bytes integer, content bytea, object_key text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  a record;
  v_sha text := split_part(coalesce(p_file, ''), '.', 1);
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF coalesce(p_file, '') !~ '^[0-9a-f]{64}\.(jpg|png|webp)$' THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT m.content_type, m.size_bytes, m.content, CASE WHEN m.content IS NULL THEN 'tenants/' || m.tenant_id::text || '/public-media/' || m.sha256 END
      FROM public.public_site_media m
     WHERE m.tenant_id = a.tenant_id AND m.sha256 = v_sha AND split_part(p_file, '.', 2) = CASE m.content_type WHEN 'image/jpeg' THEN 'jpg' ELSE split_part(m.content_type, '/', 2) END
       AND EXISTS (SELECT 1 FROM public.photo_versions p WHERE p.tenant_id = a.tenant_id AND p.media_id = m.id
                    AND NOT EXISTS (SELECT 1 FROM public.photo_versions n WHERE n.tenant_id = a.tenant_id AND n.staff_id = p.staff_id AND n.version > p.version)
                    AND NOT EXISTS (SELECT 1 FROM public.photo_versions n WHERE n.tenant_id = a.tenant_id AND n.item_id = p.item_id AND n.version > p.version));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.photo_open(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.photo_open(text) TO clinic_app;
