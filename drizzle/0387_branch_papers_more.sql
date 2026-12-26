-- 0387_branch_papers_more: g-lead
-- Dokumen Cabang, need 8 of 24 December: three open kinds (SOP atau kebijakan, Perjanjian atau kontrak, Dokumen lain) with a name of their own and an optional end date,
-- and one reminder for Owner and Admin Pusat when a doctor starts or stops at a branch or its responsible person changes (Permenkes 11/2025: report through OSS, to the
-- Ministry's application and to the health office). Reminders only: no gate reads any of these rows.
-- The newest paper of a branch, kind and name is the current one. A contract of staff (private) is read by Owner and Admin Pusat only, and its reminder goes to them only.
-- branch_practice_changes: what the daily scan saw. The people of a branch seen for the first time, and every change while the clinic is still being set up, are written without a reminder.
-- Bodies from 0213: branch_paper_record, branch_paper_content, branch_paper_scan_tenant (replaced), branch_paper_list (made again: two more columns at the end).
-- Expand only: two columns with a default, a wider CHECK, one table. Rollback: the older image lists an open kind it has no words for; remove none, move the image forward.
ALTER TABLE "branch_papers" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "branch_papers" ADD COLUMN "private" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "branch_papers" DROP CONSTRAINT "branch_papers_kind_check";--> statement-breakpoint
ALTER TABLE "branch_papers" ADD CONSTRAINT "branch_papers_kind_check" CHECK ("branch_papers"."kind" in ('sertifikat_standar','akreditasi','kontrak_limbah','laporan_penanggung_jawab','sop','perjanjian','lain')
      and ("branch_papers"."kind" not in ('akreditasi','kontrak_limbah') or "branch_papers"."valid_until" is not null));--> statement-breakpoint
ALTER TABLE "branch_papers" ADD CONSTRAINT "branch_papers_title_check" CHECK (("branch_papers"."kind" in ('sop','perjanjian','lain')) = ("branch_papers"."title" is not null)
      and ("branch_papers"."title" is null or length(btrim("branch_papers"."title")) between 2 and 120) and (not "branch_papers"."private" or "branch_papers"."kind" = 'perjanjian'));--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.branch_paper_record(p_branch uuid, p jsonb, p_content bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_type text;
  v_tz text;
  v_date date;
  v_until date;
  v_id uuid;
  v_title text := NULLIF(btrim(p ->> 'title'), '');
  v_private boolean := coalesce(p -> 'private' = 'true'::jsonb, false);
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','admin_pusat') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the Owner or Admin Pusat records branch papers' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('configuration') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot change this now' USING ERRCODE = '42501';
  END IF;
  SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_branch;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(p ->> 'kind', '') NOT IN ('sertifikat_standar','akreditasi','kontrak_limbah','laporan_penanggung_jawab','sop','perjanjian','lain')
     OR coalesce(p ->> 'document_date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR p ->> 'valid_until' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     OR length(btrim(coalesce(p ->> 'issuer', ''))) NOT BETWEEN 2 AND 120 OR length(btrim(p ->> 'number')) NOT BETWEEN 2 AND 80 OR length(btrim(p ->> 'note')) NOT BETWEEN 1 AND 300
     OR length(btrim(coalesce(p ->> 'file_name', ''))) NOT BETWEEN 1 AND 200 OR p ->> 'file_name' ~ '[/\\]' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: paper' USING ERRCODE = '22023';
  END IF;
  -- 0387: the open kinds carry a name of their own; only a contract can be kept to Owner and Admin Pusat (a contract of staff).
  IF (p ->> 'kind' IN ('sop','perjanjian','lain')) IS DISTINCT FROM (v_title IS NOT NULL) OR length(v_title) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: title' USING ERRCODE = '22023';
  END IF;
  IF v_private AND p ->> 'kind' <> 'perjanjian' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: paper' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_date := (p ->> 'document_date')::date;
    v_until := (p ->> 'valid_until')::date;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: paper' USING ERRCODE = '22023';
  END;
  IF v_date > (clock_timestamp() AT TIME ZONE v_tz)::date OR v_until < v_date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: dates' USING ERRCODE = '22023';
  END IF;
  IF p ->> 'kind' IN ('akreditasi','kontrak_limbah') AND v_until IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: valid_until' USING ERRCODE = '22023';
  END IF;
  IF p_content IS NULL OR octet_length(p_content) NOT BETWEEN 1 AND 5242880 OR p ->> 'sha256' IS DISTINCT FROM encode(sha256(p_content), 'hex') THEN
    RAISE EXCEPTION 'ERR_INVALID_FILE: file missing, too large or checksum mismatch' USING ERRCODE = '22023';
  END IF;
  -- The type comes from the bytes, never from the caller (as evidence_upload).
  v_type := CASE
    WHEN substring(p_content FROM 1 FOR 5) = '\x255044462d'::bytea THEN 'application/pdf'
    WHEN substring(p_content FROM 1 FOR 8) = '\x89504e470d0a1a0a'::bytea THEN 'image/png'
    WHEN substring(p_content FROM 1 FOR 3) = '\xffd8ff'::bytea THEN 'image/jpeg' END;
  IF v_type IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_FILE: only PDF, PNG or JPEG by content' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.branch_papers (tenant_id, branch_id, kind, number, issuer, document_date, valid_until, note, file_name, media_type, size_bytes, sha256, content, recorded_by, recorded_as, title, private)
  VALUES (a.tenant_id, p_branch, p ->> 'kind', btrim(p ->> 'number'), btrim(p ->> 'issuer'), v_date, v_until, btrim(p ->> 'note'), btrim(p ->> 'file_name'), v_type,
          octet_length(p_content), encode(sha256(p_content), 'hex'), p_content, a.staff_id, a.role, v_title, v_private)
  RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'branch_paper', v_id, 'success', 'branch_paper_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint
DROP FUNCTION public.branch_paper_list();--> statement-breakpoint
CREATE FUNCTION public.branch_paper_list() RETURNS TABLE (id uuid, branch_id uuid, kind text, number text, issuer text, document_date date, valid_until date, note text,
  file_name text, recorded_name text, recorded_at timestamptz, is_current boolean, days_left integer, title text, private boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT p.id, p.branch_id, p.kind, p.number, p.issuer, p.document_date, p.valid_until, p.note, p.file_name, s.display_name, p.recorded_at,
         NOT EXISTS (SELECT 1 FROM public.branch_papers n WHERE n.tenant_id = p.tenant_id AND n.branch_id = p.branch_id AND n.kind = p.kind AND lower(n.title) IS NOT DISTINCT FROM lower(p.title) AND (n.recorded_at, n.id) > (p.recorded_at, p.id)),
         p.valid_until - (clock_timestamp() AT TIME ZONE b.timezone)::date, p.title, p.private
    FROM public.approval_actor() a
    JOIN public.branch_papers p ON p.tenant_id = a.tenant_id
    JOIN public.branches b ON b.tenant_id = p.tenant_id AND b.id = p.branch_id
    JOIN public.staff s ON s.tenant_id = p.tenant_id AND s.id = p.recorded_by
   WHERE public.branch_paper_reader(a.role, p.branch_id) AND (NOT p.private OR a.role IN ('owner','admin_pusat'))
   ORDER BY p.recorded_at DESC, p.id DESC
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_paper_list() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_paper_list() TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.branch_paper_content(p_paper uuid) RETURNS TABLE (file_name text, media_type text, content bytea, sha256 text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT EXISTS (SELECT 1 FROM public.branch_papers p WHERE p.tenant_id = a.tenant_id AND p.id = p_paper AND public.branch_paper_reader(a.role, p.branch_id) AND (NOT p.private OR a.role IN ('owner','admin_pusat'))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: file not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('export', 'branch_paper', p_paper, 'success', 'branch_paper_downloaded');
  RETURN QUERY SELECT p.file_name, p.media_type, p.content, p.sha256 FROM public.branch_papers p WHERE p.tenant_id = a.tenant_id AND p.id = p_paper;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.branch_paper_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  k record;
  v_threshold integer;
  v_alert uuid;
  v_sent integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'branch_paper_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR k IN
    SELECT p.id, p.branch_id, p.private, t.d AS today, p.valid_until - t.d AS days
      FROM public.branch_papers p
      JOIN public.tenants_registry r ON r.id = p.tenant_id AND r.lifecycle_state IN ('onboarding','live','suspended')
      JOIN public.branches b ON b.tenant_id = p.tenant_id AND b.id = p.branch_id
     CROSS JOIN LATERAL (SELECT coalesce(p_today, (clock_timestamp() AT TIME ZONE b.timezone)::date) AS d) t
     WHERE p.tenant_id = p_tenant AND p.valid_until - t.d BETWEEN 0 AND 60
       AND NOT EXISTS (SELECT 1 FROM public.branch_papers n WHERE n.tenant_id = p.tenant_id AND n.branch_id = p.branch_id AND n.kind = p.kind AND lower(n.title) IS NOT DISTINCT FROM lower(p.title) AND (n.recorded_at, n.id) > (p.recorded_at, p.id))
     ORDER BY p.id
  LOOP
    v_threshold := CASE WHEN k.days <= 7 THEN 7 WHEN k.days <= 30 THEN 30 ELSE 60 END;
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.branch_paper_alerts x WHERE x.tenant_id = p_tenant AND x.paper_id = k.id AND x.threshold <= v_threshold);
    v_alert := NULL;
    INSERT INTO public.branch_paper_alerts (tenant_id, paper_id, threshold, alerted_on) VALUES (p_tenant, k.id, v_threshold, k.today)
      ON CONFLICT (tenant_id, paper_id, threshold) DO NOTHING RETURNING id INTO v_alert;
    CONTINUE WHEN v_alert IS NULL;
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
    SELECT p_tenant, 'branch_paper_expiry', x.role, k.branch_id, 'branch_paper', k.id FROM unnest(ARRAY['owner','admin_pusat','facility_head']) AS x(role)
     WHERE NOT k.private OR x.role <> 'facility_head';
    v_sent := v_sent + 1;
  END LOOP;
  RETURN v_sent;
END
$$;--> statement-breakpoint

CREATE TABLE public.branch_practice_changes (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	staff_id uuid NOT NULL,
	part text NOT NULL,
	change text NOT NULL,
	to_report boolean NOT NULL,
	noticed_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT branch_practice_changes_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT branch_practice_changes_check CHECK (part IN ('doctor','responsible') AND change IN ('start','stop')),
	CONSTRAINT branch_practice_changes_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT branch_practice_changes_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
	CONSTRAINT branch_practice_changes_staff_fk FOREIGN KEY (tenant_id, staff_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX branch_practice_changes_last_idx ON public.branch_practice_changes USING btree (tenant_id, branch_id, part, staff_id, noticed_at DESC);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.branch_practice_changes', 'tenant-shared', 'compliance', '{}', 'branch_practice_scan_tenant (src/modules/compliance/papers)', 'the branch of the change');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.branch_practice_changes', 'never');--> statement-breakpoint
ALTER TABLE public.branch_practice_changes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER branch_practice_changes_guard BEFORE UPDATE OR DELETE ON public.branch_practice_changes FOR EACH ROW EXECUTE FUNCTION public.branch_papers_guard();--> statement-breakpoint
ALTER TABLE public.branch_practice_changes ENABLE ALWAYS TRIGGER branch_practice_changes_guard;--> statement-breakpoint
CREATE TRIGGER branch_practice_changes_no_truncate BEFORE TRUNCATE ON public.branch_practice_changes FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.branch_practice_changes ENABLE ALWAYS TRIGGER branch_practice_changes_no_truncate;--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('branch_practice_changed', 'Dokter atau penanggung jawab cabang berganti, perlu dilaporkan', '{owner,admin_pusat}', '{branch}', false);--> statement-breakpoint
-- Compared with what is stored instead of a trigger on every way a doctor comes and goes (invitation, role, branch, last working day, end of membership).
CREATE FUNCTION public.branch_practice_scan_tenant(p_tenant uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_told integer;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'branch_practice_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('branch_practice:' || p_tenant::text, 0)); -- two workers never tell the same change twice
  WITH here AS (
         SELECT DISTINCT sb.branch_id, sb.staff_id, 'doctor'::text AS part FROM public.staff_branches sb
          WHERE sb.tenant_id = p_tenant AND sb.role = 'doctor' AND public.roster_staff_at(p_tenant, sb.staff_id, sb.branch_id)
         UNION ALL
         SELECT b.id, b.responsible_staff_id, 'responsible' FROM public.branches b WHERE b.tenant_id = p_tenant AND b.responsible_staff_id IS NOT NULL
       ), seen AS (
         SELECT DISTINCT ON (c.branch_id, c.part, c.staff_id) c.branch_id, c.staff_id, c.part, c.change FROM public.branch_practice_changes c
          WHERE c.tenant_id = p_tenant ORDER BY c.branch_id, c.part, c.staff_id, c.noticed_at DESC, c.id DESC
       ), diff AS (
         SELECT coalesce(h.branch_id, s.branch_id) AS branch_id, coalesce(h.staff_id, s.staff_id) AS staff_id, coalesce(h.part, s.part) AS part,
                CASE WHEN h.staff_id IS NULL THEN 'stop' ELSE 'start' END AS change
           FROM here h FULL JOIN (SELECT * FROM seen WHERE seen.change = 'start') s ON s.branch_id = h.branch_id AND s.staff_id = h.staff_id AND s.part = h.part
          WHERE h.staff_id IS NULL OR s.staff_id IS NULL
       ), put AS (
         INSERT INTO public.branch_practice_changes (tenant_id, branch_id, staff_id, part, change, to_report)
         SELECT p_tenant, d.branch_id, d.staff_id, d.part, d.change,
                EXISTS (SELECT 1 FROM seen WHERE seen.branch_id = d.branch_id) AND r.lifecycle_state IN ('live','suspended')
           FROM diff d JOIN public.tenants_registry r ON r.id = p_tenant AND r.lifecycle_state IN ('onboarding','live','suspended')
         RETURNING branch_id, to_report
       ), told AS (
         INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
         SELECT p_tenant, 'branch_practice_changed', x.role, b.branch_id, 'branch', b.branch_id
           FROM (SELECT DISTINCT put.branch_id FROM put WHERE put.to_report) b CROSS JOIN unnest(ARRAY['owner','admin_pusat']) AS x(role)
         RETURNING branch_id
       )
  SELECT count(DISTINCT told.branch_id)::integer INTO v_told FROM told;
  RETURN v_told;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_practice_scan_tenant(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_practice_scan_tenant(uuid) TO clinic_app;--> statement-breakpoint
-- What Dokumen Cabang still asks to report: the changes noticed after the newest report paper of the branch. The readers of the papers.
CREATE FUNCTION public.branch_practice_open() RETURNS TABLE (id uuid, branch_id uuid, staff_name text, part text, change text, noticed_on text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.id, c.branch_id, s.display_name, c.part, c.change, to_char(c.noticed_at AT TIME ZONE b.timezone, 'YYYY-MM-DD')
    FROM public.approval_actor() a
    JOIN public.branch_practice_changes c ON c.tenant_id = a.tenant_id AND c.to_report
    JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
    JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.staff_id
   WHERE public.branch_paper_reader(a.role, c.branch_id)
     AND NOT EXISTS (SELECT 1 FROM public.branch_papers p WHERE p.tenant_id = c.tenant_id AND p.branch_id = c.branch_id AND p.kind = 'laporan_penanggung_jawab' AND p.recorded_at > c.noticed_at)
   ORDER BY c.noticed_at, c.id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_practice_open() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_practice_open() TO clinic_app;
