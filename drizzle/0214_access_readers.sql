-- 0214_access_readers: b-access-1 (RULES-BUILD P24: ACCESS-01, 05, 08, 29)
-- Who sees what: sessions left for the nurse and the therapist, the vendor log for the auditor, the photo and export limits, the records officer
-- role apart from the desk roles, and the monthly look of the facility head at who opened a record. Expand-only: one new table, one index, new
-- functions and triggers; five functions are replaced from their last body with the same signature, owner and grants.

-- 1. package_sessions_left (0198 body): nurse and therapist too (ACCESS-05), for a patient on an OPEN visit of their branch only; doctor and BC as
--    before. "status": 'ready' when the next session of every service left is inside the paid value (the rule of package_reserve, 0098) and the
--    package is valid; else 'ask_cashier'. No rupiah leaves the function.
CREATE OR REPLACE FUNCTION public.package_sessions_left(p_patients uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_tz text;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','bc','nurse','therapist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read package sessions' USING ERRCODE = '42501';
  END IF;
  IF p_patients IS NULL OR array_position(p_patients, NULL) IS NOT NULL OR cardinality(p_patients) > 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patients' USING ERRCODE = '22023';
  END IF;
  SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('patient_id', p.id, 'packages', k.packages) ORDER BY p.id)
      FROM (SELECT DISTINCT x AS id FROM unnest(p_patients) x) p
      JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = p.id
      CROSS JOIN LATERAL (SELECT public.patient_canonical(a.tenant_id, pt.id) AS canon) c
      CROSS JOIN LATERAL (SELECT public.patient_cluster(a.tenant_id, c.canon) AS ids) u
      CROSS JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('id', pk.id, 'name', cv.name, 'left', s.available, 'reserved', s.reserved,
                 'valid_until', (pk.validity_end AT TIME ZONE v_tz)::date, 'expired', pk.validity_end <= clock_timestamp(),
                 'shared', NOT pk.patient_id = ANY (u.ids),
                 'status', CASE WHEN pk.validity_end > clock_timestamp() AND (s.available = 0 OR s.next_max <= public.package_paid(pk) - public.package_taken(pk))
                                THEN 'ready' ELSE 'ask_cashier' END) ORDER BY pk.validity_end, pk.id) AS packages
          FROM public.packages pk
          JOIN public.catalog_versions cv ON cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
          CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE x.state = 'available') AS available, count(*) FILTER (WHERE x.state = 'reserved') AS reserved,
                                     max(x.allocated_value) FILTER (WHERE x.state = 'available' AND x.n = 1) AS next_max
                                FROM (SELECT y.state, y.allocated_value, row_number() OVER (PARTITION BY y.state, y.service_item_id ORDER BY y.seq) AS n
                                        FROM public.package_sessions y WHERE y.tenant_id = pk.tenant_id AND y.package_id = pk.id) x) s
         WHERE pk.tenant_id = a.tenant_id AND pk.state = 'active' AND s.available + s.reserved > 0
           AND (pk.patient_id = ANY (u.ids)
                OR pk.id IN (SELECT bn.package_id FROM public.package_beneficiaries bn
                              WHERE bn.tenant_id = a.tenant_id AND bn.patient_id = ANY (u.ids) AND bn.removed_at IS NULL)
                   AND public.package_beneficiary_active(a.tenant_id, pk.id, c.canon))) k
     WHERE k.packages IS NOT NULL
       AND (EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.patient_id = ANY (u.ids)
                       AND (a.role IN ('doctor','bc') OR v.closed_at IS NULL))
            OR a.role = 'bc' AND EXISTS (SELECT 1 FROM public.followups f WHERE f.tenant_id = a.tenant_id AND f.branch_id = a.branch_id
                                          AND f.assignee_staff_id = a.staff_id AND f.state = 'open' AND f.patient_id = ANY (u.ids)))), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- 2. Akses Vendor for the auditor, read only (ACCESS-08): support_owner_reader (0047 body) guards both session readers. The auditor's log names
--    the kind of data read, never the row id (as the masked projection of Log Audit). Deciding, ending and revoking stay with the owner.
CREATE OR REPLACE FUNCTION public.support_owner_reader() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: Akses Vendor is for the owner, Admin Pusat and the auditor' USING ERRCODE = '42501';
  END IF;
  RETURN a.tenant_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.support_session_reads_for_owner(p_session uuid, p_offset integer, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := public.support_owner_reader();
BEGIN
  IF p_session IS NULL OR NOT EXISTS (SELECT 1 FROM public.support_sessions WHERE id = p_session AND tenant_id = v_tenant) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: no such support session' USING ERRCODE = 'P0002';
  END IF;
  IF p_offset IS NULL OR p_offset < 0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: page out of range' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object(
    'totals', jsonb_build_object(
      'windows', (SELECT count(*) FROM public.support_bind_tickets t WHERE t.session_id = p_session),
      'refused', (SELECT count(*) FROM public.vendor_actions va WHERE va.action = 'support_bind' AND va.outcome = 'denied' AND va.object_id = p_session),
      'reads', (SELECT count(*) FROM public.support_session_reads r WHERE r.session_id = p_session)),
    'events', coalesce((
      SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
               'kind', e.kind, 'at', e.at, 'used_at', e.used_at, 'reason', e.reason, 'object_kind', e.object_kind,
               'id', CASE WHEN public.app_acting_role() IS DISTINCT FROM 'auditor' THEN e.row_id END))
             || CASE WHEN e.kind = 'read' THEN jsonb_build_object('row_found', public.support_read_row_exists(e.object_kind, v_tenant, e.row_id)) ELSE '{}'::jsonb END
             ORDER BY e.at, e.kind, e.k)
        FROM (SELECT * FROM (
                SELECT 'window'::text AS kind, t.issued_at AS at, t.used_at, NULL::text AS reason, NULL::text AS object_kind, NULL::uuid AS row_id, t.id::text AS k
                  FROM public.support_bind_tickets t WHERE t.session_id = p_session
                UNION ALL
                SELECT 'refused', va.at, NULL, coalesce(va.reason_code, 'unknown'), NULL, NULL, lpad(va.seq::text, 19, '0')
                  FROM public.vendor_actions va WHERE va.action = 'support_bind' AND va.outcome = 'denied' AND va.object_id = p_session
                UNION ALL
                SELECT 'read', r.first_read_at, NULL, NULL, r.table_name, r.row_id, r.table_name || ':' || r.row_id::text
                  FROM public.support_session_reads r WHERE r.session_id = p_session) x
               ORDER BY x.at, x.kind, x.k OFFSET p_offset LIMIT p_limit) e), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_dual_identities()
 RETURNS TABLE(request_id uuid, account_id uuid, vendor_name text, state text, requested_at timestamp with time zone, platform_decided_at timestamp with time zone, clinic_approved_at timestamp with time zone, effective boolean, revoked_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: Akses Vendor is for the owner, Admin Pusat and the auditor' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT q.id, (q.payload ->> 'account_id')::uuid, vs.display_name, q.state, q.requested_at,
         CASE WHEN q.decided_by IS NOT NULL THEN q.decided_at END, q.clinic_approved_at,
         q.state = 'approved' AND q.clinic_approved_at IS NOT NULL AND q.clinic_revoked_at IS NULL, q.clinic_revoked_at
    FROM public.vendor_requests q
    LEFT JOIN public.vendor_staff vs ON vs.account_id = (q.payload ->> 'account_id')::uuid
   WHERE q.kind = 'dual_identity' AND q.tenant_id = a.tenant_id
   ORDER BY q.requested_at DESC;
END
$function$
;--> statement-breakpoint

-- 3. RATE-4 (ACCESS-29): media_token_issue (0092 body) refuses the 61st photo in a minute.
CREATE INDEX "media_tokens_staff_issued" ON "media_tokens" USING btree ("tenant_id","staff_id","issued_at");--> statement-breakpoint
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
  IF NOT FOUND OR m.removed_at IS NOT NULL OR NOT public.media_readable(m.tenant_id, m.branch_id, m.kind) THEN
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

-- RATE-5 (ACCESS-29): at most 5 exports in 5 minutes for one staff member, over every bulk file (reports, journal, sub-ledgers, Coretax, commission
-- batch, clinic export). Each of them already writes its 'export' audit row in the transaction of the download, so the log is the counter; a
-- single document (one receipt, one record copy) is not counted. Called first in the export's own transaction; the lock makes parallel
-- downloads wait for each other, so the sixth is seen.
CREATE FUNCTION public.export_allowance() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  PERFORM pg_advisory_xact_lock(hashtextextended('export_allowance:' || a.tenant_id::text || ':' || a.staff_id::text, 0));
  IF (SELECT count(*) FROM public.audit_events e
       WHERE e.tenant_id = a.tenant_id AND e.at > clock_timestamp() - interval '5 minutes' AND e.staff_id = a.staff_id
         AND e.action = 'export' AND e.outcome = 'success'
         AND e.object_kind IN ('report','journal','subledger','coretax','payout_batch','tenant_export')) >= 5 THEN
    RAISE EXCEPTION 'ERR_RATE_LIMITED: exports' USING ERRCODE = '54000';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.export_allowance() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.export_allowance() TO clinic_app;--> statement-breakpoint

-- 4. The records officer opens signed records, so the role is not given to someone who is also BC, front office or CS (ACCESS-01, provisional).
--    New rows only: whoever holds both today keeps them until the owner removes one. Checked on the role itself, on a request and on an
--    invitation, so the refusal comes when it is asked, not when the owner approves.
CREATE FUNCTION public.staff_roles_conflict(p_roles text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'records_officer' = ANY (p_roles) AND p_roles && ARRAY['bc','fo_cashier','central_cs']
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_roles_conflict(text[]) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.staff_role_conflict_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_roles text[];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  IF TG_TABLE_NAME = 'role_requests' THEN
    IF NEW.change <> 'grant' THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'staff_invitations' THEN
    v_roles := NEW.roles;
  ELSIF NEW.role NOT IN ('records_officer','bc','fo_cashier','central_cs') THEN
    RETURN NEW;
  ELSE
    -- Only a pair this row itself makes: the new role against the roles held.
    SELECT array_agg(r.role) FILTER (WHERE (r.role = 'records_officer') <> (NEW.role = 'records_officer')) || NEW.role INTO v_roles
      FROM public.staff_roles r WHERE r.tenant_id = NEW.tenant_id AND r.staff_id = NEW.staff_id;
  END IF;
  IF public.staff_roles_conflict(v_roles) THEN
    RAISE EXCEPTION 'ERR_ROLE_CONFLICT: the records officer is not also BC, front office or CS' USING ERRCODE = 'P0422';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_role_conflict_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER staff_roles_conflict BEFORE INSERT ON public.staff_roles FOR EACH ROW EXECUTE FUNCTION public.staff_role_conflict_guard();--> statement-breakpoint
CREATE TRIGGER role_requests_conflict BEFORE INSERT ON public.role_requests FOR EACH ROW EXECUTE FUNCTION public.staff_role_conflict_guard();--> statement-breakpoint
CREATE TRIGGER staff_invitations_conflict BEFORE INSERT ON public.staff_invitations FOR EACH ROW EXECUTE FUNCTION public.staff_role_conflict_guard();--> statement-breakpoint

-- 5. The monthly look at who opened a record (ACCESS-01): one row per time the facility head says "checked", append-only.
CREATE TABLE "record_access_checks" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"month" date NOT NULL,
	"seqs" bigint[] NOT NULL,
	"openings" integer NOT NULL,
	"note" text,
	"checked_by" uuid NOT NULL,
	"checked_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "record_access_checks_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "record_access_checks_check" CHECK (date_trunc('month', "record_access_checks"."month"::timestamp) = "record_access_checks"."month"::timestamp
        and "record_access_checks"."openings" >= cardinality("record_access_checks"."seqs")
        and ("record_access_checks"."note" is null or char_length("record_access_checks"."note") between 1 and 500))
);
--> statement-breakpoint
ALTER TABLE "record_access_checks" ADD CONSTRAINT "record_access_checks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_access_checks" ADD CONSTRAINT "record_access_checks_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_access_checks" ADD CONSTRAINT "record_access_checks_staff_fk" FOREIGN KEY ("tenant_id","checked_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "record_access_checks_month" ON "record_access_checks" USING btree ("tenant_id","branch_id","month");--> statement-breakpoint
-- No grant and no policy: read and written through the two functions below only. Support never reads it.
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.record_access_checks', 'tenant-shared', 'audit', '{facility_head}', 'record_access_check (src/modules/audit/access-check.ts)', 'the branch whose openings were checked');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.record_access_checks', 'never');--> statement-breakpoint
ALTER TABLE public.record_access_checks ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER record_access_checks_no_truncate BEFORE TRUNCATE ON public.record_access_checks FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.record_access_checks ENABLE ALWAYS TRIGGER record_access_checks_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.record_access_checks_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'a record access check is never changed or deleted' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_access_checks_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER record_access_checks_guard BEFORE UPDATE OR DELETE ON public.record_access_checks FOR EACH ROW EXECUTE FUNCTION public.record_access_checks_guard();--> statement-breakpoint
ALTER TABLE public.record_access_checks ENABLE ALWAYS TRIGGER record_access_checks_guard;--> statement-breakpoint

-- A name as two lists can be compared: no bracket, nothing after a comma, no leading title, one space, lower case.
CREATE FUNCTION public.person_name_key(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT lower(btrim(regexp_replace(regexp_replace(regexp_replace(coalesce(p, ''), '\(.*?\)|,.*$', '', 'g'), '^\s*((dr|drg|ns|apt)\.?\s+)+', '', 'i'), '\s+', ' ', 'g')))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.person_name_key(text) FROM PUBLIC;--> statement-breakpoint

-- Who may look, and at which finished month (branch time): the facility head, at the active branch. The month must have ended, so the sample
-- of a month never changes after it was checked.
CREATE FUNCTION public.record_access_scope(p_month date, OUT tenant_id uuid, OUT staff_id uuid, OUT branch_id uuid, OUT starts timestamptz, OUT ends timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_tz text;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role <> 'facility_head' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the facility head checks who opened a record' USING ERRCODE = '42501';
  END IF;
  SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id;
  IF p_month IS NULL OR p_month <> date_trunc('month', p_month::timestamp)::date
     OR p_month >= date_trunc('month', clock_timestamp() AT TIME ZONE v_tz)::date OR p_month < (clock_timestamp() AT TIME ZONE v_tz)::date - 400 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: month' USING ERRCODE = '22023';
  END IF;
  tenant_id := a.tenant_id; staff_id := a.staff_id; branch_id := a.branch_id;
  starts := p_month::timestamp AT TIME ZONE v_tz;
  ends := (p_month + interval '1 month') AT TIME ZONE v_tz;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_access_scope(date) FROM PUBLIC;--> statement-breakpoint

-- The openings of the month at the branch by others than the facility head: every opening of a patient who carries a staff member's name (there
-- is no link between the two lists, so the name is the only sign), and 20 of the rest, chosen by the log's own hash: nobody can steer it, and
-- the same month always gives the same twenty. Nothing clinical: who, when, which patient, and whether that patient was at the branch that day.
CREATE FUNCTION public.record_access_rows(p_tenant uuid, p_branch uuid, p_staff uuid, p_from timestamptz, p_to timestamptz)
RETURNS TABLE (seq bigint, at timestamptz, staff_name text, acting_role text, reason_code text, patient_id uuid, patient_name text, patient_mrn text, staff_record boolean, present boolean, total bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH o AS (
    SELECT e.seq, e.at, e.hash, e.staff_id, e.acting_role, e.reason_code, public.patient_canonical(p_tenant, v.patient_id) AS patient_id
      FROM public.audit_events e
      LEFT JOIN public.examinations x ON x.tenant_id = e.tenant_id AND x.id = e.object_id
      JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = coalesce(x.visit_id, e.object_id)
     WHERE e.tenant_id = p_tenant AND e.at >= p_from AND e.at < p_to AND e.branch_id = p_branch AND e.action = 'clinical_read'
       AND e.object_kind = 'examination' AND e.reason_code IN ('exam_viewed','record_viewed') AND e.outcome = 'success'
       AND e.staff_id IS NOT NULL AND e.staff_id <> p_staff),
  n AS (SELECT DISTINCT public.person_name_key(s.display_name) AS k FROM public.staff s WHERE s.tenant_id = p_tenant),
  m AS (
    SELECT o.*, pt.full_name, pt.mrn, EXISTS (SELECT 1 FROM n WHERE n.k <> '' AND n.k = public.person_name_key(pt.full_name)) AS staff_record
      FROM o JOIN public.patients pt ON pt.tenant_id = p_tenant AND pt.id = o.patient_id),
  r AS (SELECT m.*, row_number() OVER (PARTITION BY m.staff_record ORDER BY m.hash) AS n, count(*) OVER () AS total FROM m)
  SELECT r.seq, r.at, s.display_name, r.acting_role, r.reason_code, r.patient_id, r.full_name, r.mrn, r.staff_record,
         EXISTS (SELECT 1 FROM public.visits v JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
                  WHERE v.tenant_id = p_tenant AND v.branch_id = p_branch AND v.patient_id = ANY (public.patient_cluster(p_tenant, r.patient_id))
                    AND (v.checked_in_at AT TIME ZONE b.timezone)::date = (r.at AT TIME ZONE b.timezone)::date),
         r.total
    FROM r JOIN public.staff s ON s.tenant_id = p_tenant AND s.id = r.staff_id
   WHERE r.staff_record AND r.n <= 200 OR NOT r.staff_record AND r.n <= 20
   ORDER BY r.staff_record DESC, r.seq
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_access_rows(uuid, uuid, uuid, timestamptz, timestamptz) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.record_access_sample(p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  s record;
BEGIN
  SELECT * INTO s FROM public.record_access_scope(p_month);
  RETURN jsonb_build_object(
    'openings', coalesce((SELECT max(r.total) FROM public.record_access_rows(s.tenant_id, s.branch_id, s.staff_id, s.starts, s.ends) r), 0),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(r) - 'total' ORDER BY r.staff_record DESC, r.seq)
                        FROM public.record_access_rows(s.tenant_id, s.branch_id, s.staff_id, s.starts, s.ends) r), '[]'::jsonb),
    'checks', coalesce((SELECT jsonb_agg(jsonb_build_object('at', c.checked_at, 'by', st.display_name, 'note', c.note, 'rows', cardinality(c.seqs)) ORDER BY c.checked_at DESC, c.id DESC)
                          FROM public.record_access_checks c JOIN public.staff st ON st.tenant_id = c.tenant_id AND st.id = c.checked_by
                         WHERE c.tenant_id = s.tenant_id AND c.branch_id = s.branch_id AND c.month = p_month), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_access_sample(date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_access_sample(date) TO clinic_app;--> statement-breakpoint

-- "Sudah diperiksa": stores which log rows were shown. A second look of the same month is a new row.
CREATE FUNCTION public.record_access_check(p_month date, p_note text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  s record;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_id uuid;
BEGIN
  PERFORM public.tenant_actor_lock();
  SELECT * INTO s FROM public.record_access_scope(p_month);
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.record_access_checks (tenant_id, branch_id, month, seqs, openings, note, checked_by)
  SELECT s.tenant_id, s.branch_id, p_month, coalesce(array_agg(r.seq ORDER BY r.seq), '{}'), coalesce(max(r.total), 0), v_note, s.staff_id
    FROM public.record_access_rows(s.tenant_id, s.branch_id, s.staff_id, s.starts, s.ends) r
  RETURNING id INTO v_id;
  PERFORM public.audit_append('approval', 'record_access_check', v_id, 'success', 'record_access_checked');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_access_check(date, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_access_check(date, text) TO clinic_app;
