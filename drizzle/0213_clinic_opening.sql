-- 0213_clinic_opening: b-start-1 (GAPS-NEXT N07: a new clinic can open).
--   1. The only Owner may check the permit of the facility head although they hold, recorded or invited it, when nobody else can: with a file,
--      a note and its own audit reason (credential_verify_alone, credential_proofs, staff_credentials.self_checked). credential_decide is unchanged.
--   2. The responsible person of a branch is active staff with the facility head role at that branch (branch_update_profile, body of 0058).
--   3. Four dated papers per branch with file and expiry date, a reminder and never a lock (branch_papers, branch_paper_alerts).
--   4. The Owner reads the same go-live points as the vendor console (clinic_go_live_points over tenant_go_live_blockers of 0053).
-- Expand-only: three new tables, one column with a default, one CHECK that admits more, one new CHECK that every existing row meets.
-- Re-created from their only earlier body: staff_credentials_guard and credential_decidable (0068), branch_update_profile (0058).

ALTER TABLE "staff_credentials" ADD COLUMN "self_checked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_credentials" DROP CONSTRAINT "staff_credentials_verifier_check";--> statement-breakpoint
ALTER TABLE "staff_credentials" ADD CONSTRAINT "staff_credentials_verifier_check" CHECK ("staff_credentials"."decided_by" is null or "staff_credentials"."self_checked" or ("staff_credentials"."decided_by" <> "staff_credentials"."staff_id" and "staff_credentials"."decided_by" <> "staff_credentials"."recorded_by"));--> statement-breakpoint
ALTER TABLE "staff_credentials" ADD CONSTRAINT "staff_credentials_self_checked_check" CHECK (not "staff_credentials"."self_checked" or "staff_credentials"."state" in ('verified','suspended','revoked'));--> statement-breakpoint

CREATE TABLE "credential_proofs" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"credential_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"media_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"content" "bytea" NOT NULL,
	"note" text NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "credential_proofs_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "credential_proofs_once_key" UNIQUE("tenant_id","credential_id"),
	CONSTRAINT "credential_proofs_file_check" CHECK ("credential_proofs"."sha256" = encode(sha256("credential_proofs"."content"), 'hex') and "credential_proofs"."size_bytes" between 1 and 5242880 and "credential_proofs"."size_bytes" = octet_length("credential_proofs"."content")
      and "credential_proofs"."media_type" in ('application/pdf','image/png','image/jpeg') and length("credential_proofs"."file_name") between 1 and 200 and "credential_proofs"."file_name" !~ '[/\\]'),
	CONSTRAINT "credential_proofs_note_check" CHECK (length(btrim("credential_proofs"."note")) between 10 and 500)
);
--> statement-breakpoint
CREATE TABLE "branch_papers" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"number" text,
	"issuer" text NOT NULL,
	"document_date" date NOT NULL,
	"valid_until" date,
	"note" text,
	"file_name" text NOT NULL,
	"media_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"content" "bytea" NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_as" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "branch_papers_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "branch_papers_kind_check" CHECK ("branch_papers"."kind" in ('sertifikat_standar','akreditasi','kontrak_limbah','laporan_penanggung_jawab')
      and ("branch_papers"."kind" not in ('akreditasi','kontrak_limbah') or "branch_papers"."valid_until" is not null)),
	CONSTRAINT "branch_papers_text_check" CHECK (("branch_papers"."number" is null or length(btrim("branch_papers"."number")) between 2 and 80) and length(btrim("branch_papers"."issuer")) between 2 and 120
      and ("branch_papers"."note" is null or length(btrim("branch_papers"."note")) between 1 and 300) and ("branch_papers"."valid_until" is null or "branch_papers"."valid_until" >= "branch_papers"."document_date")),
	CONSTRAINT "branch_papers_file_check" CHECK ("branch_papers"."sha256" = encode(sha256("branch_papers"."content"), 'hex') and "branch_papers"."size_bytes" between 1 and 5242880 and "branch_papers"."size_bytes" = octet_length("branch_papers"."content")
      and "branch_papers"."media_type" in ('application/pdf','image/png','image/jpeg') and length("branch_papers"."file_name") between 1 and 200 and "branch_papers"."file_name" !~ '[/\\]')
);
--> statement-breakpoint
CREATE TABLE "branch_paper_alerts" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"paper_id" uuid NOT NULL,
	"threshold" integer NOT NULL,
	"alerted_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "branch_paper_alerts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "branch_paper_alerts_once_key" UNIQUE("tenant_id","paper_id","threshold"),
	CONSTRAINT "branch_paper_alerts_threshold_check" CHECK ("branch_paper_alerts"."threshold" in (60, 30, 7))
);
--> statement-breakpoint
ALTER TABLE "credential_proofs" ADD CONSTRAINT "credential_proofs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credential_proofs" ADD CONSTRAINT "credential_proofs_credential_fk" FOREIGN KEY ("tenant_id","credential_id") REFERENCES "public"."staff_credentials"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credential_proofs" ADD CONSTRAINT "credential_proofs_uploaded_by_fk" FOREIGN KEY ("tenant_id","uploaded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_papers" ADD CONSTRAINT "branch_papers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_papers" ADD CONSTRAINT "branch_papers_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_papers" ADD CONSTRAINT "branch_papers_recorded_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_paper_alerts" ADD CONSTRAINT "branch_paper_alerts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_paper_alerts" ADD CONSTRAINT "branch_paper_alerts_paper_fk" FOREIGN KEY ("tenant_id","paper_id") REFERENCES "public"."branch_papers"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "branch_papers_current_idx" ON "branch_papers" USING btree ("tenant_id","branch_id","kind","recorded_at");--> statement-breakpoint

-- No grant and no policy on the three tables: the staff read them through the functions below (file bytes only one at a time, audited).
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.credential_proofs', 'tenant-shared', 'org', '{}', 'credential_verify_alone (src/modules/org/licences/alone)', 'as the credential'),
  ('public.branch_papers', 'tenant-shared', 'compliance', '{}', 'branch_paper_record (src/modules/compliance/papers)', 'the branch of the paper'),
  ('public.branch_paper_alerts', 'tenant-shared', 'compliance', '{}', 'branch_paper_scan_tenant (src/modules/compliance/papers)', 'none');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES
  ('public.credential_proofs', 'never'), ('public.branch_papers', 'never'), ('public.branch_paper_alerts', 'never');--> statement-breakpoint
ALTER TABLE public.credential_proofs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.branch_papers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.branch_paper_alerts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE FUNCTION public.branch_papers_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'papers, proofs and their reminders are never changed or deleted' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_papers_guard() FROM PUBLIC;--> statement-breakpoint

CREATE TRIGGER credential_proofs_guard BEFORE UPDATE OR DELETE ON public.credential_proofs FOR EACH ROW EXECUTE FUNCTION public.branch_papers_guard();--> statement-breakpoint
ALTER TABLE public.credential_proofs ENABLE ALWAYS TRIGGER credential_proofs_guard;--> statement-breakpoint
CREATE TRIGGER credential_proofs_no_truncate BEFORE TRUNCATE ON public.credential_proofs FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.credential_proofs ENABLE ALWAYS TRIGGER credential_proofs_no_truncate;--> statement-breakpoint
CREATE TRIGGER branch_papers_guard BEFORE UPDATE OR DELETE ON public.branch_papers FOR EACH ROW EXECUTE FUNCTION public.branch_papers_guard();--> statement-breakpoint
ALTER TABLE public.branch_papers ENABLE ALWAYS TRIGGER branch_papers_guard;--> statement-breakpoint
CREATE TRIGGER branch_papers_no_truncate BEFORE TRUNCATE ON public.branch_papers FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.branch_papers ENABLE ALWAYS TRIGGER branch_papers_no_truncate;--> statement-breakpoint
CREATE TRIGGER branch_paper_alerts_guard BEFORE UPDATE OR DELETE ON public.branch_paper_alerts FOR EACH ROW EXECUTE FUNCTION public.branch_papers_guard();--> statement-breakpoint
ALTER TABLE public.branch_paper_alerts ENABLE ALWAYS TRIGGER branch_paper_alerts_guard;--> statement-breakpoint
CREATE TRIGGER branch_paper_alerts_no_truncate BEFORE TRUNCATE ON public.branch_paper_alerts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.branch_paper_alerts ENABLE ALWAYS TRIGGER branch_paper_alerts_no_truncate;--> statement-breakpoint

-- ── 1. The permit of the facility head, checked by the only Owner ────────────────────────────────────────────────
-- staff_credentials_guard: the body of 0068 plus the mark.
CREATE OR REPLACE FUNCTION public.staff_credentials_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r public.staff_credentials := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  t public.staff_credentials;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || r.tenant_id::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'credentials are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'pending' THEN
      RAISE EXCEPTION 'a credential is recorded pending' USING ERRCODE = '42501';
    END IF;
    IF NEW.self_checked THEN
      RAISE EXCEPTION 'a credential is recorded without a check' USING ERRCODE = '42501';
    END IF;
    IF NEW.replaces IS NOT NULL THEN
      SELECT * INTO t FROM public.staff_credentials WHERE tenant_id = NEW.tenant_id AND id = NEW.replaces;
      IF NOT FOUND OR t.staff_id <> NEW.staff_id OR t.kind <> NEW.kind OR t.branch_id IS DISTINCT FROM NEW.branch_id THEN
        RAISE EXCEPTION 'a replacement names a credential of the same staff, kind and branch' USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.staff_id, NEW.kind, NEW.number, NEW.issuer, NEW.profession, NEW.scope, NEW.branch_id, NEW.valid_from,
      NEW.expires_on, NEW.evidence_note, NEW.replaces, NEW.recorded_by, NEW.recorded_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.staff_id, OLD.kind, OLD.number, OLD.issuer, OLD.profession, OLD.scope, OLD.branch_id, OLD.valid_from,
      OLD.expires_on, OLD.evidence_note, OLD.replaces, OLD.recorded_by, OLD.recorded_at) THEN
    RAISE EXCEPTION 'a recorded credential never changes; record a replacement' USING ERRCODE = '42501';
  END IF;
  IF NOT (OLD.state = 'pending' AND NEW.state IN ('verified','rejected')
          OR OLD.state = 'verified' AND NEW.state IN ('suspended','revoked')
          OR OLD.state = 'suspended' AND NEW.state = 'revoked') THEN
    RAISE EXCEPTION 'a credential moves pending to verified or rejected, verified to suspended or revoked, suspended to revoked' USING ERRCODE = '42501';
  END IF;
  -- The verification decision is set once (r2 (a)); a revocation after a suspension restamps the end.
  IF OLD.state <> 'pending' AND (NEW.decided_by, NEW.decided_at, NEW.decision_reason) IS DISTINCT FROM (OLD.decided_by, OLD.decided_at, OLD.decision_reason) THEN
    RAISE EXCEPTION 'a credential keeps its decision' USING ERRCODE = '42501';
  END IF;
  -- 0213: the mark "checked by the only Owner" is set once, with the verification, and only over a stored file and note.
  IF NEW.self_checked IS DISTINCT FROM OLD.self_checked AND NOT (NEW.self_checked AND OLD.state = 'pending' AND NEW.state = 'verified'
       AND EXISTS (SELECT 1 FROM public.credential_proofs p WHERE p.tenant_id = NEW.tenant_id AND p.credential_id = NEW.id AND p.uploaded_by = NEW.decided_by)) THEN
    RAISE EXCEPTION 'the self-check mark is set with the verification and its proof only' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- Why p_owner may not check c alone; null = may. Only a permit or STR of a facility head (at the permit's branch, at any branch for an STR),
-- only when the normal check is closed to this Owner, and only when no facility head and no other active Owner can do it.
CREATE FUNCTION public.credential_alone_refusal(c public.staff_credentials, p_owner uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = c.tenant_id AND sb.staff_id = c.staff_id AND sb.role = 'facility_head'
                        AND (c.branch_id IS NULL OR sb.branch_id = c.branch_id)) THEN 'not_facility_head'
    WHEN NOT public.credential_conflicted(c, p_owner) THEN 'not_needed'
    WHEN public.credential_has_verifier(c) THEN 'other_verifier'
    WHEN EXISTS (SELECT 1 FROM public.staff_roles r
                   JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.staff_id
                   JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                  WHERE r.tenant_id = c.tenant_id AND r.role = 'owner' AND r.staff_id <> p_owner
                    AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
                    AND NOT public.credential_conflicted(c, r.staff_id)) THEN 'other_verifier'
    ELSE NULL END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.credential_alone_refusal(public.staff_credentials, uuid) FROM PUBLIC;--> statement-breakpoint

-- credential_decidable: the body of 0068 plus the answer 'alone'.
CREATE OR REPLACE FUNCTION public.credential_decidable(p_ids uuid[]) RETURNS TABLE (credential_id uuid, ok boolean, why text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_tenant uuid := public.app_tenant_id();
  v_staff uuid := public.app_staff_id();
  v_role text := public.app_acting_role();
  c public.staff_credentials;
BEGIN
  FOR c IN SELECT * FROM public.staff_credentials k WHERE k.tenant_id = v_tenant AND k.id = ANY (p_ids)
             AND public.credential_readable(k.tenant_id, k.staff_id, k.branch_id) LOOP
    credential_id := c.id;
    why := CASE
      WHEN v_role NOT IN ('facility_head','owner') THEN 'role'
      WHEN v_role = 'facility_head' AND NOT EXISTS (
             SELECT 1 FROM public.credential_branches(c.tenant_id, c.staff_id, c.branch_id) b(bid)
               JOIN public.staff_branches sb ON sb.tenant_id = v_tenant AND sb.staff_id = v_staff AND sb.role = 'facility_head' AND sb.branch_id = b.bid
              WHERE public.app_branch_allowed(b.bid)) THEN 'scope'
      WHEN v_role = 'owner' AND public.credential_has_verifier(c) THEN 'facility_head'
      -- 0213: nobody else can check it, so the only Owner may, with file and note (credential_verify_alone).
      WHEN v_role = 'owner' AND public.credential_alone_refusal(c, v_staff) IS NULL THEN 'alone'
      WHEN v_staff = c.staff_id THEN 'holder'
      WHEN v_staff = c.recorded_by THEN 'recorder'
      WHEN v_staff IN (SELECT public.credential_inviter(c.tenant_id, c.staff_id)) THEN 'inviter'
      ELSE NULL END;
    ok := why IS NULL;
    RETURN NEXT;
  END LOOP;
END
$$;--> statement-breakpoint

CREATE FUNCTION public.credential_verify_alone(p_id uuid, p jsonb, p_content bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  c public.staff_credentials;
  v_why text;
  v_type text;
  v_today date;
  v_proof uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the Owner checks a permit alone' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('configuration') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot change this now' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR length(btrim(coalesce(p ->> 'note', ''))) NOT BETWEEN 10 AND 500
     OR length(btrim(coalesce(p ->> 'file_name', ''))) NOT BETWEEN 1 AND 200 OR p ->> 'file_name' ~ '[/\\]' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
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
  c := public.credential_open(a, p_id);
  IF c.state <> 'pending' OR EXISTS (SELECT 1 FROM public.staff_credentials r WHERE r.tenant_id = c.tenant_id AND r.replaces = c.id AND r.state <> 'rejected') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_pending' USING ERRCODE = '55000';
  END IF;
  v_why := public.credential_alone_refusal(c, a.staff_id);
  IF v_why IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: %', v_why USING ERRCODE = '42501';
  END IF;
  v_today := (clock_timestamp() AT TIME ZONE public.credential_timezone(c.tenant_id, c.staff_id, c.branch_id))::date;
  IF c.expires_on < v_today OR NOT public.credential_holder_ok(c.tenant_id, c.staff_id, c.branch_id) THEN
    RAISE EXCEPTION 'ERR_CREDENTIAL_INVALID: expired or holder not active' USING ERRCODE = 'P0422';
  END IF;
  INSERT INTO public.credential_proofs (tenant_id, credential_id, file_name, media_type, size_bytes, sha256, content, note, uploaded_by)
  VALUES (c.tenant_id, c.id, btrim(p ->> 'file_name'), v_type, octet_length(p_content), encode(sha256(p_content), 'hex'), p_content, btrim(p ->> 'note'), a.staff_id)
  RETURNING id INTO v_proof;
  UPDATE public.staff_credentials SET state = 'verified', self_checked = true, decided_by = a.staff_id, decided_at = clock_timestamp()
   WHERE tenant_id = c.tenant_id AND id = c.id RETURNING * INTO c;
  PERFORM public.credential_changed(c, 'approval', 'credential_verified_alone');
  RETURN v_proof;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.credential_verify_alone(uuid, jsonb, bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.credential_verify_alone(uuid, jsonb, bytea) TO clinic_app;--> statement-breakpoint

-- The note and file name of the marked checks among the credentials the caller may read; the file itself one at a time, audited.
CREATE FUNCTION public.credential_proof_list(p_ids uuid[]) RETURNS TABLE (credential_id uuid, file_name text, note text, uploaded_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT p.credential_id, p.file_name, p.note, p.uploaded_at
    FROM public.approval_actor() a
    JOIN public.credential_proofs p ON p.tenant_id = a.tenant_id AND p.credential_id = ANY (p_ids)
    JOIN public.staff_credentials k ON k.tenant_id = p.tenant_id AND k.id = p.credential_id
   WHERE public.credential_readable(k.tenant_id, k.staff_id, k.branch_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.credential_proof_list(uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.credential_proof_list(uuid[]) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.credential_proof_content(p_credential uuid) RETURNS TABLE (file_name text, media_type text, content bytea, sha256 text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_proof uuid;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT p.id INTO v_proof FROM public.credential_proofs p JOIN public.staff_credentials k ON k.tenant_id = p.tenant_id AND k.id = p.credential_id
   WHERE p.tenant_id = a.tenant_id AND p.credential_id = p_credential AND public.credential_readable(k.tenant_id, k.staff_id, k.branch_id);
  IF v_proof IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: file not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('export', 'credential_proof', v_proof, 'success', 'credential_proof_downloaded');
  RETURN QUERY SELECT p.file_name, p.media_type, p.content, p.sha256 FROM public.credential_proofs p WHERE p.tenant_id = a.tenant_id AND p.id = v_proof;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.credential_proof_content(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.credential_proof_content(uuid) TO clinic_app;--> statement-breakpoint

-- ── 2. The responsible person of a branch ────────────────────────────────────────────────────────────────────────
-- branch_update_profile: the body of 0058 with the rule on responsible_staff_id.
CREATE OR REPLACE FUNCTION public.branch_update_profile(p_branch uuid, p jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  f jsonb := coalesce(p, '{}'::jsonb);
  v_staff uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  b := public.branch_authorize(a.tenant_id, a.staff_id, a.role, p_branch, false);
  IF jsonb_typeof(f) <> 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: fields must be an object' USING ERRCODE = '22023';
  END IF;
  IF f ? 'name' AND length(btrim(coalesce(f ->> 'name', ''))) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: name' USING ERRCODE = '22023';
  END IF;
  IF f ? 'timezone' AND coalesce(f ->> 'timezone', '') NOT IN ('Asia/Jakarta','Asia/Makassar','Asia/Jayapura') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: timezone' USING ERRCODE = '22023';
  END IF;
  IF NULLIF(f ->> 'responsible_staff_id', '') IS NOT NULL THEN
    IF f ->> 'responsible_staff_id' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: responsible_staff' USING ERRCODE = '22023';
    END IF;
    v_staff := (f ->> 'responsible_staff_id')::uuid;
    -- 0213: active staff who hold the facility head role at this branch. The person already recorded is kept when the rest of the licence data
    -- is saved (a value from before this rule, or someone who left): the page warns about it.
    IF v_staff IS DISTINCT FROM b.responsible_staff_id AND NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                    WHERE s.tenant_id = a.tenant_id AND s.id = v_staff
                      AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
                      AND EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id
                                   AND sb.role = 'facility_head' AND sb.branch_id = p_branch)) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: responsible_staff' USING ERRCODE = '22023';
    END IF;
  END IF;
  BEGIN
    UPDATE public.branches SET
      name = CASE WHEN f ? 'name' THEN btrim(f ->> 'name') ELSE name END,
      timezone = CASE WHEN f ? 'timezone' THEN f ->> 'timezone' ELSE timezone END,
      address = CASE WHEN f ? 'address' THEN NULLIF(btrim(f ->> 'address'), '') ELSE address END,
      whatsapp_number = CASE WHEN f ? 'whatsapp_number' THEN NULLIF(btrim(f ->> 'whatsapp_number'), '') ELSE whatsapp_number END,
      map_url = CASE WHEN f ? 'map_url' THEN NULLIF(btrim(f ->> 'map_url'), '') ELSE map_url END,
      licence_number = CASE WHEN f ? 'licence_number' THEN NULLIF(btrim(f ->> 'licence_number'), '') ELSE licence_number END,
      nib = CASE WHEN f ? 'nib' THEN NULLIF(btrim(f ->> 'nib'), '') ELSE nib END,
      facility_code = CASE WHEN f ? 'facility_code' THEN NULLIF(btrim(f ->> 'facility_code'), '') ELSE facility_code END,
      satusehat_org_id = CASE WHEN f ? 'satusehat_org_id' THEN NULLIF(btrim(f ->> 'satusehat_org_id'), '') ELSE satusehat_org_id END,
      responsible_staff_id = CASE WHEN f ? 'responsible_staff_id' THEN v_staff ELSE responsible_staff_id END,
      publish_from = CASE WHEN f ? 'publish_from' THEN NULLIF(f ->> 'publish_from', '')::timestamptz ELSE publish_from END,
      publish_until = CASE WHEN f ? 'publish_until' THEN NULLIF(f ->> 'publish_until', '')::timestamptz ELSE publish_until END
     WHERE tenant_id = a.tenant_id AND id = p_branch;
  EXCEPTION
    WHEN check_violation OR invalid_datetime_format OR datetime_field_overflow THEN
      DECLARE v_c text;
      BEGIN
        GET STACKED DIAGNOSTICS v_c = CONSTRAINT_NAME;
        RAISE EXCEPTION 'ERR_INVALID_INPUT: %', coalesce(NULLIF(v_c, ''), 'invalid value') USING ERRCODE = '22023';
      END;
  END;
  PERFORM public.branch_changed(p_branch, 'profile', 'branch', p_branch);
END
$$;--> statement-breakpoint

-- ── 3. Dated papers per branch ───────────────────────────────────────────────────────────────────────────────────
-- Who reads a paper of p_branch: Owner, Admin Pusat and Auditor the clinic, the facility head their own branch.
CREATE FUNCTION public.branch_paper_reader(p_role text, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(p_role IN ('owner','admin_pusat','auditor') OR p_role = 'facility_head' AND public.app_branch_allowed(p_branch), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_paper_reader(text, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.branch_paper_record(p_branch uuid, p jsonb, p_content bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_type text;
  v_tz text;
  v_date date;
  v_until date;
  v_id uuid;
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
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(p ->> 'kind', '') NOT IN ('sertifikat_standar','akreditasi','kontrak_limbah','laporan_penanggung_jawab')
     OR coalesce(p ->> 'document_date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR p ->> 'valid_until' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     OR length(btrim(coalesce(p ->> 'issuer', ''))) NOT BETWEEN 2 AND 120 OR length(btrim(p ->> 'number')) NOT BETWEEN 2 AND 80 OR length(btrim(p ->> 'note')) NOT BETWEEN 1 AND 300
     OR length(btrim(coalesce(p ->> 'file_name', ''))) NOT BETWEEN 1 AND 200 OR p ->> 'file_name' ~ '[/\\]' THEN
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
  INSERT INTO public.branch_papers (tenant_id, branch_id, kind, number, issuer, document_date, valid_until, note, file_name, media_type, size_bytes, sha256, content, recorded_by, recorded_as)
  VALUES (a.tenant_id, p_branch, p ->> 'kind', btrim(p ->> 'number'), btrim(p ->> 'issuer'), v_date, v_until, btrim(p ->> 'note'), btrim(p ->> 'file_name'), v_type,
          octet_length(p_content), encode(sha256(p_content), 'hex'), p_content, a.staff_id, a.role)
  RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'branch_paper', v_id, 'success', 'branch_paper_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_paper_record(uuid, jsonb, bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_paper_record(uuid, jsonb, bytea) TO clinic_app;--> statement-breakpoint

-- The papers the caller may read, without the file bytes. is_current: the newest of its branch and kind. days_left in the branch's own date.
CREATE FUNCTION public.branch_paper_list() RETURNS TABLE (id uuid, branch_id uuid, kind text, number text, issuer text, document_date date, valid_until date, note text,
  file_name text, recorded_name text, recorded_at timestamptz, is_current boolean, days_left integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT p.id, p.branch_id, p.kind, p.number, p.issuer, p.document_date, p.valid_until, p.note, p.file_name, s.display_name, p.recorded_at,
         NOT EXISTS (SELECT 1 FROM public.branch_papers n WHERE n.tenant_id = p.tenant_id AND n.branch_id = p.branch_id AND n.kind = p.kind AND (n.recorded_at, n.id) > (p.recorded_at, p.id)),
         p.valid_until - (clock_timestamp() AT TIME ZONE b.timezone)::date
    FROM public.approval_actor() a
    JOIN public.branch_papers p ON p.tenant_id = a.tenant_id
    JOIN public.branches b ON b.tenant_id = p.tenant_id AND b.id = p.branch_id
    JOIN public.staff s ON s.tenant_id = p.tenant_id AND s.id = p.recorded_by
   WHERE public.branch_paper_reader(a.role, p.branch_id)
   ORDER BY p.recorded_at DESC, p.id DESC
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_paper_list() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_paper_list() TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.branch_paper_content(p_paper uuid) RETURNS TABLE (file_name text, media_type text, content bytea, sha256 text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT EXISTS (SELECT 1 FROM public.branch_papers p WHERE p.tenant_id = a.tenant_id AND p.id = p_paper AND public.branch_paper_reader(a.role, p.branch_id)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: file not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('export', 'branch_paper', p_paper, 'success', 'branch_paper_downloaded');
  RETURN QUERY SELECT p.file_name, p.media_type, p.content, p.sha256 FROM public.branch_papers p WHERE p.tenant_id = a.tenant_id AND p.id = p_paper;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_paper_content(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_paper_content(uuid) TO clinic_app;--> statement-breakpoint

-- The daily reminder for one clinic (as credential_alert_scan_tenant, 0194): 60, 30 and 7 days before the date on the current paper, once each.
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('branch_paper_expiry', 'Dokumen cabang hampir habis masa berlaku', '{owner,admin_pusat,facility_head}', '{branch_paper}', false);--> statement-breakpoint
CREATE FUNCTION public.branch_paper_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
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
    SELECT p.id, p.branch_id, t.d AS today, p.valid_until - t.d AS days
      FROM public.branch_papers p
      JOIN public.tenants_registry r ON r.id = p.tenant_id AND r.lifecycle_state IN ('onboarding','live','suspended')
      JOIN public.branches b ON b.tenant_id = p.tenant_id AND b.id = p.branch_id
     CROSS JOIN LATERAL (SELECT coalesce(p_today, (clock_timestamp() AT TIME ZONE b.timezone)::date) AS d) t
     WHERE p.tenant_id = p_tenant AND p.valid_until - t.d BETWEEN 0 AND 60
       AND NOT EXISTS (SELECT 1 FROM public.branch_papers n WHERE n.tenant_id = p.tenant_id AND n.branch_id = p.branch_id AND n.kind = p.kind AND (n.recorded_at, n.id) > (p.recorded_at, p.id))
     ORDER BY p.id
  LOOP
    v_threshold := CASE WHEN k.days <= 7 THEN 7 WHEN k.days <= 30 THEN 30 ELSE 60 END;
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.branch_paper_alerts x WHERE x.tenant_id = p_tenant AND x.paper_id = k.id AND x.threshold <= v_threshold);
    v_alert := NULL;
    INSERT INTO public.branch_paper_alerts (tenant_id, paper_id, threshold, alerted_on) VALUES (p_tenant, k.id, v_threshold, k.today)
      ON CONFLICT (tenant_id, paper_id, threshold) DO NOTHING RETURNING id INTO v_alert;
    CONTINUE WHEN v_alert IS NULL;
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
    SELECT p_tenant, 'branch_paper_expiry', x.role, k.branch_id, 'branch_paper', k.id FROM unnest(ARRAY['owner','admin_pusat','facility_head']) AS x(role);
    v_sent := v_sent + 1;
  END LOOP;
  RETURN v_sent;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_paper_scan_tenant(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_paper_scan_tenant(uuid, date) TO clinic_app;--> statement-breakpoint

-- ── 4. The go-live points, as the vendor console reads them ──────────────────────────────────────────────────────
-- Owner only. points is null once the clinic is live (or ended): nothing is waiting to open. Codes only, in the order of the go-live check.
CREATE FUNCTION public.clinic_go_live_points() RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the Owner reads the go-live points' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenants_registry r WHERE r.id = a.tenant_id AND r.lifecycle_state IN ('provisioning','onboarding')) THEN
    RETURN NULL;
  END IF;
  RETURN public.tenant_go_live_blockers(a.tenant_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinic_go_live_points() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.clinic_go_live_points() TO clinic_app;
