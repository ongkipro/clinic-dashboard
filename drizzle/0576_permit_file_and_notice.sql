-- 0576_permit_file_and_notice: rpeople (AU-people-settings-15).
-- The file of an STR, SIP or certificate, added by the Owner or Admin Pusat when they record it or later while it waits: who checks it opens the paper beside
-- Verifikasi. One file per permit, never changed (a wrong one: reject the permit and record it again). credential_proofs (0213) stays what it is: the file and note of an Owner who checks alone.
-- And a permit that waits stands in the bell of the facility heads who may check it, or of the Owners who may when no facility head can; the notice goes with the decision.
-- Expand-only: one table, new functions, one notice type, two triggers. lazy: bytes in the database (up to 5 MB, as credential_proofs) until the object store holds documents (ARCH-9).
CREATE TABLE public.credential_files (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  credential_id uuid NOT NULL,
  file_name text NOT NULL,
  media_type text NOT NULL,
  size_bytes bigint NOT NULL,
  sha256 text NOT NULL,
  content bytea NOT NULL,
  uploaded_by uuid NOT NULL,
  uploaded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT credential_files_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT credential_files_once_key UNIQUE (tenant_id, credential_id),
  CONSTRAINT credential_files_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT credential_files_credential_fk FOREIGN KEY (tenant_id, credential_id) REFERENCES public.staff_credentials(tenant_id, id) ON DELETE restrict,
  CONSTRAINT credential_files_uploaded_by_fk FOREIGN KEY (tenant_id, uploaded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT credential_files_file_check CHECK (sha256 = encode(sha256(content), 'hex') AND size_bytes BETWEEN 1 AND 5242880 AND size_bytes = octet_length(content)
    AND media_type IN ('application/pdf','image/png','image/jpeg') AND length(file_name) BETWEEN 1 AND 200 AND file_name !~ '[/\\]')
);--> statement-breakpoint
-- No grant and no policy: the staff read it through the functions below, the bytes one file at a time and audited.
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.credential_files', 'tenant-shared', 'org', '{}', 'credential_file_add (src/modules/org/licences/files)', 'as the credential');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.credential_files', 'never');--> statement-breakpoint
ALTER TABLE public.credential_files ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER credential_files_guard BEFORE UPDATE OR DELETE ON public.credential_files FOR EACH ROW EXECUTE FUNCTION public.branch_papers_guard();--> statement-breakpoint
ALTER TABLE public.credential_files ENABLE ALWAYS TRIGGER credential_files_guard;--> statement-breakpoint
CREATE TRIGGER credential_files_no_truncate BEFORE TRUNCATE ON public.credential_files FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.credential_files ENABLE ALWAYS TRIGGER credential_files_no_truncate;--> statement-breakpoint

CREATE FUNCTION public.credential_file_add(p_id uuid, p jsonb, p_content bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  c public.staff_credentials;
  v_type text;
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','admin_pusat') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the Owner or Admin Pusat records credentials' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('configuration') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot change this now' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR length(btrim(coalesce(p ->> 'file_name', ''))) NOT BETWEEN 1 AND 200 OR p ->> 'file_name' ~ '[/\\]' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: file_name' USING ERRCODE = '22023';
  END IF;
  IF p_content IS NULL OR octet_length(p_content) NOT BETWEEN 1 AND 5242880 OR p ->> 'sha256' IS DISTINCT FROM encode(sha256(p_content), 'hex') THEN
    RAISE EXCEPTION 'ERR_INVALID_FILE: file missing, too large or checksum mismatch' USING ERRCODE = '22023';
  END IF;
  -- The type comes from the bytes, never from the caller (as credential_verify_alone).
  v_type := CASE
    WHEN substring(p_content FROM 1 FOR 5) = '\x255044462d'::bytea THEN 'application/pdf'
    WHEN substring(p_content FROM 1 FOR 8) = '\x89504e470d0a1a0a'::bytea THEN 'image/png'
    WHEN substring(p_content FROM 1 FOR 3) = '\xffd8ff'::bytea THEN 'image/jpeg' END;
  IF v_type IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_FILE: only PDF, PNG or JPEG by content' USING ERRCODE = '22023';
  END IF;
  c := public.credential_open(a, p_id);
  IF c.state <> 'pending' OR EXISTS (SELECT 1 FROM public.credential_files f WHERE f.tenant_id = c.tenant_id AND f.credential_id = c.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: file_closed' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.credential_files (tenant_id, credential_id, file_name, media_type, size_bytes, sha256, content, uploaded_by)
  VALUES (c.tenant_id, c.id, btrim(p ->> 'file_name'), v_type, octet_length(p_content), encode(sha256(p_content), 'hex'), p_content, a.staff_id)
  RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'staff_credential', c.id, 'success', 'credential_file_added');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.credential_file_add(uuid, jsonb, bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.credential_file_add(uuid, jsonb, bytea) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.credential_file_list(p_ids uuid[]) RETURNS TABLE (credential_id uuid, file_name text, uploaded_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT f.credential_id, f.file_name, f.uploaded_at
    FROM public.approval_actor() a
    JOIN public.credential_files f ON f.tenant_id = a.tenant_id AND f.credential_id = ANY (p_ids)
    JOIN public.staff_credentials k ON k.tenant_id = f.tenant_id AND k.id = f.credential_id
   WHERE public.credential_readable(k.tenant_id, k.staff_id, k.branch_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.credential_file_list(uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.credential_file_list(uuid[]) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.credential_file_content(p_credential uuid) RETURNS TABLE (file_name text, media_type text, content bytea, sha256 text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_file uuid;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT f.id INTO v_file FROM public.credential_files f JOIN public.staff_credentials k ON k.tenant_id = f.tenant_id AND k.id = f.credential_id
   WHERE f.tenant_id = a.tenant_id AND f.credential_id = p_credential AND public.credential_readable(k.tenant_id, k.staff_id, k.branch_id);
  IF v_file IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: file not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('export', 'staff_credential', p_credential, 'success', 'credential_file_downloaded');
  RETURN QUERY SELECT f.file_name, f.media_type, f.content, f.sha256 FROM public.credential_files f WHERE f.tenant_id = a.tenant_id AND f.id = v_file;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.credential_file_content(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.credential_file_content(uuid) TO clinic_app;--> statement-breakpoint

INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('credential_waiting', 'Izin staf menunggu Anda periksa', '{facility_head,owner}', '{staff_credential}', false);--> statement-breakpoint
-- Told once, when it is recorded, by name: only who may really check this one (credential_decidable). The notice never stops the record.
CREATE FUNCTION public.credential_check_notify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    PERFORM public.notification_settle(NEW.tenant_id, NEW.id, '{credential_waiting}', true);
    RETURN NULL;
  END IF;
  IF NEW.replaces IS NOT NULL THEN -- a permit that gets a replacement is never decided again
    PERFORM public.notification_settle(NEW.tenant_id, NEW.replaces, '{credential_waiting}', true);
  END IF;
  INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
  SELECT DISTINCT NEW.tenant_id, 'credential_waiting', r.staff_id, NEW.branch_id, 'staff_credential', NEW.id, NEW.recorded_by
    FROM public.staff_roles r
    JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.staff_id
    JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
   WHERE r.tenant_id = NEW.tenant_id AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
     AND CASE WHEN public.credential_has_verifier(NEW)
              THEN r.role = 'facility_head' AND NOT public.credential_conflicted(NEW, r.staff_id) AND EXISTS (SELECT 1 FROM public.staff_branches sb
                     WHERE sb.tenant_id = r.tenant_id AND sb.staff_role_id = r.id AND sb.branch_id IN (SELECT public.credential_branches(NEW.tenant_id, NEW.staff_id, NEW.branch_id)))
              ELSE r.role = 'owner' AND (NOT public.credential_conflicted(NEW, r.staff_id) OR public.credential_alone_refusal(NEW, r.staff_id) IS NULL) END;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'credential_check_notify: %', SQLSTATE;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.credential_check_notify() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER staff_credentials_waiting AFTER INSERT ON public.staff_credentials FOR EACH ROW WHEN (NEW.state = 'pending') EXECUTE FUNCTION public.credential_check_notify();--> statement-breakpoint
CREATE TRIGGER staff_credentials_checked AFTER UPDATE OF state ON public.staff_credentials FOR EACH ROW WHEN (OLD.state = 'pending' AND NEW.state <> 'pending') EXECUTE FUNCTION public.credential_check_notify();
