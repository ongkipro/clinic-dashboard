-- clinic_follow_up: v-clinics (VENDOR-PLAN 3, 4, 5, 6)
-- The console says why a clinic is in trouble, how far its preparation is and whose turn it is, on how many days it was used, whom to call and what was
-- agreed with them. Counts, codes and dates only: no patient, no staff member of the clinic, no amount of the clinic's own money (TEN-16, TEN-17).
-- Expand only. Two platform tables, five read helpers (no grant), four entry points.
CREATE TABLE public.vendor_clinic_contacts (
  tenant_id uuid PRIMARY KEY NOT NULL REFERENCES public.tenants_registry(id) ON DELETE restrict,
  name text NOT NULL,
  position text NOT NULL,
  whatsapp text,
  email text,
  updated_by uuid NOT NULL REFERENCES public.vendor_staff(id) ON DELETE restrict,
  updated_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT vendor_clinic_contacts_name_check CHECK (length(name) BETWEEN 2 AND 120 AND name = btrim(name)),
  CONSTRAINT vendor_clinic_contacts_position_check CHECK (length(position) BETWEEN 2 AND 60 AND position = btrim(position)),
  CONSTRAINT vendor_clinic_contacts_reach_check CHECK (whatsapp IS NOT NULL OR email IS NOT NULL),
  CONSTRAINT vendor_clinic_contacts_whatsapp_check CHECK (whatsapp IS NULL OR whatsapp ~ '^\+628[0-9]{7,12}$'),
  CONSTRAINT vendor_clinic_contacts_email_check CHECK (email IS NULL OR (email = lower(email) AND length(email) <= 254 AND email ~ '^[a-z0-9._+-]+@([a-z0-9-]+\.)+[a-z]{2,}$'))
);--> statement-breakpoint
CREATE TABLE public.vendor_clinic_notes (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.tenants_registry(id) ON DELETE restrict,
  at timestamptz DEFAULT clock_timestamp() NOT NULL,
  staff_id uuid NOT NULL REFERENCES public.vendor_staff(id) ON DELETE restrict,
  body text NOT NULL,
  withdrawn_at timestamptz,
  withdrawn_by uuid REFERENCES public.vendor_staff(id) ON DELETE restrict,
  command_key text NOT NULL,
  CONSTRAINT vendor_clinic_notes_command_key UNIQUE (command_key),
  CONSTRAINT vendor_clinic_notes_check CHECK (length(body) BETWEEN 3 AND 500 AND body = btrim(body) AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$'
    AND (withdrawn_at IS NULL) = (withdrawn_by IS NULL))
);--> statement-breakpoint
CREATE INDEX vendor_clinic_notes_tenant_idx ON public.vendor_clinic_notes USING btree (tenant_id, at);--> statement-breakpoint
ALTER TABLE public.vendor_clinic_contacts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.vendor_clinic_notes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.vendor_clinic_contacts, public.vendor_clinic_notes FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.vendor_clinic_contacts', 'platform', 'vendor', '{}', 'vendor_console_clinic_contact_set (vendor staff, not the auditor)', 'none'),
  ('public.vendor_clinic_notes', 'platform', 'vendor', '{}', 'vendor_console_clinic_note_add / _withdraw (vendor staff, not the auditor; append-only)', 'none');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.vendor_clinic_contacts', 'never'), ('public.vendor_clinic_notes', 'never');--> statement-breakpoint
CREATE FUNCTION public.vendor_clinic_notes_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.withdrawn_at IS NOT NULL OR NEW.withdrawn_at IS NULL
     OR (NEW.id, NEW.tenant_id, NEW.at, NEW.staff_id, NEW.body, NEW.command_key) IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.at, OLD.staff_id, OLD.body, OLD.command_key) THEN
    RAISE EXCEPTION 'a note about a clinic is only withdrawn, never changed or deleted' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_clinic_notes_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER vendor_clinic_notes_guard BEFORE UPDATE OR DELETE ON public.vendor_clinic_notes FOR EACH ROW EXECUTE FUNCTION public.vendor_clinic_notes_guard();--> statement-breakpoint
ALTER TABLE public.vendor_clinic_notes ENABLE ALWAYS TRIGGER vendor_clinic_notes_guard;--> statement-breakpoint
CREATE TRIGGER vendor_clinic_notes_no_truncate BEFORE TRUNCATE ON public.vendor_clinic_notes FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint

-- ── Read helpers: run by the entry points only ─────────────────────────────────────────────────────────────────────────────────────
-- Is the service switched on for the clinic? One that was never connected cannot be broken.
CREATE FUNCTION public.vendor_service_connected(p_tenant uuid, p_service text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_service
    WHEN 'satusehat' THEN EXISTS (SELECT 1 FROM public.satusehat_credentials c WHERE c.tenant_id = p_tenant AND c.revoked_at IS NULL)
    WHEN 'whatsapp' THEN EXISTS (SELECT 1 FROM public.waba_accounts w WHERE w.tenant_id = p_tenant AND w.revoked_at IS NULL AND w.state IN ('number_registered','active')) END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_service_connected(uuid, text) FROM PUBLIC;--> statement-breakpoint
-- Why: the limits of vendor_tenant_health (0152, OBS-4), each with its count and the age of the oldest. A service that was never connected gives one
-- neutral line, and only when something already waits for it.
CREATE FUNCTION public.vendor_tenant_health_reasons(p_tenant uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH o AS (SELECT count(*) FILTER (WHERE er.done_at IS NULL) AS open, min(de.occurred_at) FILTER (WHERE er.done_at IS NULL) AS oldest,
                    count(*) FILTER (WHERE er.done_at IS NULL AND er.attempts >= ec.max_attempts) AS dead
               FROM public.event_receipts er JOIN public.domain_events de ON de.tenant_id = er.tenant_id AND de.id = er.event_id
               JOIN public.event_consumers ec ON ec.name = er.consumer WHERE er.tenant_id = p_tenant),
       w AS (SELECT public.vendor_health_whatsapp(p_tenant, p_now) AS j, public.vendor_service_connected(p_tenant, 'whatsapp') AS is_on),
       q AS (SELECT count(*) AS open, min(x.created_at) AS oldest, public.vendor_service_connected(p_tenant, 'satusehat') AS is_on
               FROM public.satusehat_outbox x WHERE x.tenant_id = p_tenant AND x.state = 'queued'),
       s AS (SELECT count(*) FILTER (WHERE a.started_at > p_now - interval '1 hour' AND a.outcome <> 'ok') AS failed_1h,
                    count(*) FILTER (WHERE a.started_at > p_now - interval '1 hour') AS attempts_1h,
                    count(*) FILTER (WHERE a.outcome <> 'ok') AS failed_24h
               FROM public.satusehat_attempts a WHERE a.tenant_id = p_tenant AND a.started_at > p_now - interval '24 hours' AND a.outcome IS NOT NULL),
       p AS (SELECT count(*) AS n FROM public.payment_webhook_events x
              WHERE x.tenant_id = p_tenant AND x.received_at > p_now - interval '24 hours' AND (x.outcome LIKE 'rejected_%' OR x.outcome LIKE 'dropped_%')),
       m AS (SELECT count(*) AS n FROM public.meta_webhook_receipts x
              WHERE x.tenant_id = p_tenant AND x.received_at > p_now - interval '24 hours' AND x.state = 'rejected_signature'),
       r(n, code, tone, hit, cnt, oldest) AS (
         SELECT 1, 'events_waiting', 'alert', o.oldest < p_now - interval '15 minutes', o.open, extract(epoch FROM p_now - o.oldest) FROM o
         UNION ALL SELECT 2, 'whatsapp_waiting', 'alert', w.is_on AND coalesce((w.j ->> 'oldest_seconds')::int, 0) > 900, (w.j ->> 'open')::bigint, (w.j ->> 'oldest_seconds')::int FROM w
         UNION ALL SELECT 3, 'satusehat_waiting', 'alert', q.is_on AND q.oldest < p_now - interval '15 minutes', q.open, extract(epoch FROM p_now - q.oldest) FROM q
         UNION ALL SELECT 4, 'satusehat_failing', 'alert', s.attempts_1h > 0 AND s.failed_1h::numeric / nullif(s.attempts_1h, 0) > 0.05, s.failed_1h, NULL FROM s
         UNION ALL SELECT 5, 'events_failed', 'warning', o.dead > 0, o.dead, NULL FROM o
         UNION ALL SELECT 6, 'whatsapp_failed', 'warning', coalesce((w.j ->> 'failed_24h')::int, 0) > 0, (w.j ->> 'failed_24h')::bigint, NULL FROM w
         UNION ALL SELECT 7, 'satusehat_failed', 'warning', s.failed_24h > 0 AND NOT (s.attempts_1h > 0 AND s.failed_1h::numeric / nullif(s.attempts_1h, 0) > 0.05), s.failed_24h, NULL FROM s
         UNION ALL SELECT 8, 'payment_rejected', 'warning', p.n > 0, p.n, NULL FROM p
         UNION ALL SELECT 9, 'meta_rejected', 'warning', m.n > 0, m.n, NULL FROM m
         UNION ALL SELECT 10, 'whatsapp_not_connected', 'info', NOT w.is_on AND (w.j ->> 'open')::int > 0, (w.j ->> 'open')::bigint, NULL FROM w
         UNION ALL SELECT 11, 'satusehat_not_connected', 'info', NOT q.is_on AND q.open > 0, q.open, NULL FROM q)
  SELECT coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'tone', r.tone, 'count', r.cnt, 'oldest_seconds', floor(r.oldest)::bigint) ORDER BY r.n), '[]'::jsonb) FROM r WHERE r.hit
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_tenant_health_reasons(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- One source: the tone is the worst of the reasons.
CREATE OR REPLACE FUNCTION public.vendor_tenant_health(p_tenant uuid, p_now timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN bool_or(x ->> 'tone' = 'alert') THEN 'alert' WHEN bool_or(x ->> 'tone' = 'warning') THEN 'warning' ELSE 'ok' END
    FROM jsonb_array_elements(public.vendor_tenant_health_reasons(p_tenant, p_now)) x
$$;--> statement-breakpoint
-- On how many of the last seven days (today included) someone of the clinic did something in the app. Days only: no person, no hour, no count of actions.
-- The ids are time-ordered, so the unique index on (tenant_id, id) finds the week; occurred_at decides.
CREATE FUNCTION public.vendor_tenant_used_days(p_tenant uuid, p_now timestamptz) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT count(DISTINCT (e.occurred_at AT TIME ZONE 'Asia/Jakarta')::date)::int FROM public.domain_events e
   WHERE e.tenant_id = p_tenant AND e.staff_id IS NOT NULL
     AND e.id >= (lpad(to_hex(floor(extract(epoch FROM p_now - interval '8 days') * 1000)::bigint), 12, '0') || repeat('0', 20))::uuid
     AND (e.occurred_at AT TIME ZONE 'Asia/Jakarta')::date BETWEEN (p_now AT TIME ZONE 'Asia/Jakarta')::date - 6 AND (p_now AT TIME ZONE 'Asia/Jakarta')::date
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_tenant_used_days(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- The way from contract to opening: the step, what is still open (tenant_go_live_blockers, the same list the clinic sees), whose turn it is, and since
-- when nothing has moved. NULL once the clinic is open.
CREATE FUNCTION public.vendor_clinic_stage(p_tenant uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH r AS (SELECT lifecycle_state AS state, created_at FROM public.tenants_registry WHERE id = p_tenant AND lifecycle_state IN ('provisioning','onboarding')),
       i AS (SELECT CASE WHEN x.state = 'issued' AND x.expires_at <= p_now THEN 'expired' ELSE x.state END AS state
               FROM public.tenant_owner_invitations x WHERE x.tenant_id = p_tenant ORDER BY x.requested_at DESC, x.id DESC LIMIT 1),
       b AS (SELECT u.x, u.x LIKE 'vendor:%' OR u.x IN ('checklist:payment_port','checklist:waba','checklist:satusehat','checklist:not_seeded') AS ours
               FROM r, unnest(public.tenant_go_live_blockers(p_tenant)) u(x) WHERE r.state = 'onboarding'),
       c AS (SELECT greatest((SELECT r.created_at FROM r),
                    (SELECT max(e.at) FROM public.tenant_lifecycle_events e WHERE e.tenant_id = p_tenant),
                    (SELECT max(k.updated_at) FROM public.onboarding_checklist_items k WHERE k.tenant_id = p_tenant),
                    (SELECT max(v.updated_at) FROM public.evidence_items v WHERE v.tenant_id = p_tenant),
                    (SELECT max(greatest(o.requested_at, o.approved_at, o.closed_at)) FROM public.tenant_owner_invitations o WHERE o.tenant_id = p_tenant)) AS at)
  SELECT jsonb_build_object(
           'step', CASE
             WHEN r.state = 'onboarding' THEN CASE WHEN EXISTS (SELECT 1 FROM b) THEN 'preparing' ELSE 'ready_to_open' END
             WHEN public.tenant_has_role(p_tenant, 'owner') THEN
               CASE WHEN coalesce((SELECT public.evidence_item_open(v.id) FROM public.evidence_items v WHERE v.tenant_id = p_tenant AND v.obligation_key = 'processor_agreement_signed'), false)
                    THEN 'ready_to_start' ELSE 'agreement' END
             ELSE CASE (SELECT i.state FROM i) WHEN 'pending' THEN 'invite_approval' WHEN 'issued' THEN 'invite_sent' WHEN 'expired' THEN 'invite_expired' ELSE 'invite_none' END END,
           'total', CASE WHEN r.state = 'onboarding' THEN (SELECT count(*) FROM public.onboarding_checklist_items k WHERE k.tenant_id = p_tenant) + 1
                      + (SELECT count(*) FROM public.feature_gates f JOIN public.compliance_obligations z ON z.key = f.obligation_key WHERE f.key = 'clinical_go_live' AND z.scope = 'tenant') END,
           'open', (SELECT count(*) FROM b WHERE b.x NOT LIKE 'vendor:%' AND b.x <> 'checklist:not_seeded'),
           'clinic_open', (SELECT count(*) FROM b WHERE NOT b.ours), 'vendor_open', (SELECT count(*) FROM b WHERE b.ours),
           'blockers', coalesce((SELECT jsonb_agg(b.x) FROM b), '[]'::jsonb),
           'changed_at', (SELECT c.at FROM c), 'still_days', greatest(0, floor(extract(epoch FROM p_now - (SELECT c.at FROM c)) / 86400))::int)
    FROM r
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_clinic_stage(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- A clinic that leaves: since when, whether a full export was finished and taken after that, and what is still owed to KlinikMu (only for the roles
-- that open Tagihan Server). Never the file, its list or its checksum. NULL in every other state.
CREATE FUNCTION public.vendor_exit_facts(p_tenant uuid, p_now timestamptz, p_money boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH l AS (SELECT (SELECT max(e.at) FROM public.tenant_lifecycle_events e WHERE e.tenant_id = p_tenant AND e.to_state = 'exit') AS since,
                    (SELECT max(e.at) FROM public.tenant_lifecycle_events e WHERE e.tenant_id = p_tenant AND e.to_state = 'closed') AS closed_at
               FROM public.tenants_registry r WHERE r.id = p_tenant AND r.lifecycle_state IN ('exit','closed')),
       x AS (SELECT t.id, t.state, t.completed_at, t.expires_at, t.file_count, t.download_count, t.manifest_sha256 IS NOT NULL AS has_checksum FROM public.tenant_exports t, l
              WHERE t.tenant_id = p_tenant AND t.state IN ('ready','expired') AND t.completed_at IS NOT NULL AND t.completed_at >= l.since
              ORDER BY t.download_count > 0 DESC, t.completed_at DESC LIMIT 1)
  SELECT jsonb_build_object('since', l.since, 'closed_at', l.closed_at, 'days', greatest(0, floor(extract(epoch FROM coalesce(l.closed_at, p_now) - l.since) / 86400))::int,
           'export', (SELECT jsonb_build_object('completed_at', x.completed_at, 'files', x.file_count, 'has_checksum', x.has_checksum, 'downloads', x.download_count,
                                                'available', x.state = 'ready' AND x.expires_at > p_now) FROM x),
           'export_running', EXISTS (SELECT 1 FROM public.tenant_exports t WHERE t.tenant_id = p_tenant AND t.state IN ('queued','running')),
           'open_bills', CASE WHEN p_money THEN (SELECT count(*) FROM public.vendor_invoices i WHERE i.tenant_id = p_tenant AND i.state = 'issued') END)
    FROM l
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_exit_facts(uuid, timestamptz, boolean) FROM PUBLIC;--> statement-breakpoint

-- ── Entry points ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_tenants(p_token text, p_ip text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_resp jsonb;
  g record;
  v_now timestamptz;
  v_today date;
  v_money boolean;
BEGIN
  SELECT * INTO g FROM public.vendor_console_guard(p_token, p_ip, 'console_tenants');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  v_now := clock_timestamp();
  v_today := (v_now AT TIME ZONE 'Asia/Jakarta')::date;
  -- The server fee and its payment go only to the roles that open Tagihan Server.
  v_money := EXISTS (SELECT 1 FROM public.vendor_staff_roles x WHERE x.staff_id = g.staff_id AND x.role IN ('platform_owner','vendor_finance','vendor_auditor'));
  v_resp := jsonb_build_object('ok', true, 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
             'id', r.id, 'state', r.lifecycle_state, 'name', t.legal_name,
             'branches', (SELECT count(*) FROM public.branches b WHERE b.tenant_id = r.id),
             'fee', CASE WHEN v_money THEN coalesce(f.amount_rupiah, 1000000) END, 'fee_source', CASE WHEN NOT v_money THEN NULL WHEN f.amount_rupiah IS NULL THEN 'default' ELSE 'version' END,
             'go_live', (SELECT (min(e.at) AT TIME ZONE 'Asia/Jakarta')::date FROM public.tenant_lifecycle_events e
                          WHERE e.tenant_id = r.id AND e.from_state = 'onboarding' AND e.to_state = 'live'),
             'payment', CASE
                 WHEN NOT v_money THEN NULL
                 WHEN EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.tenant_id = r.id AND i.state = 'issued' AND i.due_date < v_today) THEN 'overdue'
                 WHEN EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.tenant_id = r.id AND i.state = 'issued') THEN 'due'
                 WHEN EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.tenant_id = r.id AND i.state = 'paid') THEN 'paid'
                 WHEN EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.tenant_id = r.id) THEN 'closed'
                 ELSE 'none' END,
             'health', public.vendor_tenant_health(r.id, v_now), 'health_reasons', public.vendor_tenant_health_reasons(r.id, v_now),
             'stage', public.vendor_clinic_stage(r.id, v_now), 'used_days_7', public.vendor_tenant_used_days(r.id, v_now), 'created_at', r.created_at,
             'branch_code', (SELECT b.code FROM public.branches b WHERE b.tenant_id = r.id ORDER BY b.created_at, b.code LIMIT 1))
           ORDER BY t.legal_name, r.id)
      FROM public.tenants_registry r LEFT JOIN public.tenants t ON t.id = r.id
      LEFT JOIN LATERAL (SELECT sf.amount_rupiah FROM public.server_fee_versions sf
                          WHERE sf.tenant_id = r.id AND sf.effective_month <= to_char(v_today, 'YYYY-MM')
                          ORDER BY sf.effective_month DESC LIMIT 1) f ON true), '[]'::jsonb));
  -- HYG-008b: authority re-read after the last wait, before this exit.
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner','onboarding','support','vendor_finance','vendor_auditor'], interval '12 hours');
  RETURN v_resp;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_tenant_detail(p_token text, p_ip text, p_tenant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_resp jsonb;
  g record;
  v_now timestamptz;
  v_roles text[];
BEGIN
  SELECT * INTO g FROM public.vendor_console_guard(p_token, p_ip, 'console_tenant_detail');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant) THEN
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner','onboarding','support','vendor_finance','vendor_auditor'], interval '12 hours');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND');
  END IF;
  v_now := clock_timestamp();
  v_roles := ARRAY(SELECT x.role FROM public.vendor_staff_roles x WHERE x.staff_id = g.staff_id);
  v_resp := jsonb_build_object('ok', true,
    'id', p_tenant,
    'state', (SELECT lifecycle_state FROM public.tenants_registry WHERE id = p_tenant),
    'name', (SELECT legal_name FROM public.tenants WHERE id = p_tenant),
    'sak', (SELECT sak_framework FROM public.tenants WHERE id = p_tenant),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('code', b.code, 'name', b.name, 'timezone', b.timezone) ORDER BY b.code)
                            FROM public.branches b WHERE b.tenant_id = p_tenant), '[]'::jsonb),
    'has_owner', public.tenant_has_role(p_tenant, 'owner'),
    'processor_agreement', coalesce((SELECT public.evidence_item_open(i.id) FROM public.evidence_items i
                                      WHERE i.tenant_id = p_tenant AND i.obligation_key = 'processor_agreement_signed'), false),
    'invitations', coalesce((SELECT jsonb_agg(jsonb_build_object(
                               'id', o.id, 'email', o.email, 'name', o.display_name,
                               'state', CASE WHEN o.state = 'issued' AND o.expires_at <= now() THEN 'expired' ELSE o.state END,
                               'requested_by', rq.display_name, 'requested_by_id', o.requested_by, 'requested_at', o.requested_at,
                               'approved_by', ap.display_name, 'expires_at', o.expires_at) ORDER BY o.requested_at DESC)
                              FROM public.tenant_owner_invitations o
                              JOIN public.vendor_staff rq ON rq.id = o.requested_by
                              LEFT JOIN public.vendor_staff ap ON ap.id = o.approved_by
                             WHERE o.tenant_id = p_tenant), '[]'::jsonb),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('from', e.from_state, 'to', e.to_state, 'reason', e.reason, 'at', e.at) ORDER BY e.seq)
                           FROM public.tenant_lifecycle_events e WHERE e.tenant_id = p_tenant), '[]'::jsonb),
    'me', g.staff_id,
    'my_roles', (SELECT jsonb_agg(r.role ORDER BY r.role) FROM public.vendor_staff_roles r WHERE r.staff_id = g.staff_id));
  v_resp := v_resp || jsonb_build_object(
    'created_at', (SELECT r.created_at FROM public.tenants_registry r WHERE r.id = p_tenant),
    'go_live_at', public.tenant_go_live_at(p_tenant),
    'health', public.vendor_tenant_health(p_tenant, v_now), 'health_reasons', public.vendor_tenant_health_reasons(p_tenant, v_now),
    'used_days_7', public.vendor_tenant_used_days(p_tenant, v_now), 'stage', public.vendor_clinic_stage(p_tenant, v_now),
    'exit', public.vendor_exit_facts(p_tenant, v_now, v_roles && ARRAY['platform_owner','vendor_finance','vendor_auditor']),
    -- The latest support session: state and times only. What it was for is free text and stays out.
    'last_support', (SELECT jsonb_build_object('state', CASE WHEN s.state = 'active' AND NOT public.support_session_live(s) THEN 'expired' ELSE s.state END,
                                               'requested_at', s.requested_at, 'ends_at', s.ends_at, 'ended_at', s.ended_at)
                       FROM public.support_sessions s WHERE s.tenant_id = p_tenant ORDER BY s.requested_at DESC LIMIT 1),
    'bill', CASE WHEN v_roles && ARRAY['platform_owner','vendor_finance','vendor_auditor'] THEN (
      SELECT jsonb_build_object('open', count(*), 'total', coalesce(sum(i.total_rupiah), 0), 'due_date', min(i.due_date))
        FROM public.vendor_invoices i WHERE i.tenant_id = p_tenant AND i.state = 'issued') END,
    -- The people of the console who follow the clinic; the auditor reads the log, not the notes.
    'contact', CASE WHEN v_roles && ARRAY['platform_owner','onboarding','support','vendor_finance'] THEN (
      SELECT jsonb_build_object('name', c.name, 'position', c.position, 'whatsapp', c.whatsapp, 'email', c.email, 'updated_at', c.updated_at,
                                'updated_by', (SELECT v.display_name FROM public.vendor_staff v WHERE v.id = c.updated_by))
        FROM public.vendor_clinic_contacts c WHERE c.tenant_id = p_tenant) END,
    'notes', CASE WHEN v_roles && ARRAY['platform_owner','onboarding','support','vendor_finance'] THEN coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', x.id, 'at', x.at, 'by', v.display_name, 'body', CASE WHEN x.withdrawn_at IS NULL THEN x.body END,
                                          'withdrawn_at', x.withdrawn_at, 'mine', x.staff_id = g.staff_id) ORDER BY x.at DESC, x.id DESC)
        FROM (SELECT * FROM public.vendor_clinic_notes z WHERE z.tenant_id = p_tenant ORDER BY z.at DESC, z.id DESC LIMIT 50) x
        JOIN public.vendor_staff v ON v.id = x.staff_id), '[]'::jsonb) END);
  -- HYG-008b: authority re-read after the last wait, before this exit.
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner','onboarding','support','vendor_finance','vendor_auditor'], interval '12 hours');
  RETURN v_resp;
END
$function$;--> statement-breakpoint
CREATE FUNCTION public.vendor_console_clinic_contact_set(p_token text, p_ip text, p_tenant uuid, p_name text, p_position text, p_whatsapp text, p_email text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner','onboarding','support','vendor_finance'];
  v_name text := btrim(coalesce(p_name, ''));
  v_position text := btrim(coalesce(p_position, ''));
  v_whatsapp text := nullif(btrim(coalesce(p_whatsapp, '')), '');
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_why text;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'clinic_contact_set', p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  v_why := CASE
    WHEN p_tenant IS NULL OR NOT EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant) THEN 'not_found'
    WHEN length(v_name) NOT BETWEEN 2 AND 120 OR v_name ~ '[[:cntrl:]]' OR length(v_position) NOT BETWEEN 2 AND 60 OR v_position ~ '[[:cntrl:]]' THEN 'invalid_input'
    WHEN v_whatsapp IS NULL AND v_email IS NULL THEN 'contact_unreachable'
    WHEN v_whatsapp IS NOT NULL AND v_whatsapp !~ '^\+628[0-9]{7,12}$' THEN 'invalid_whatsapp'
    WHEN v_email IS NOT NULL AND (length(v_email) > 254 OR v_email !~ '^[a-z0-9._+-]+@([a-z0-9-]+\.)+[a-z]{2,}$') THEN 'invalid_email' END;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'clinic_contact_set', p_tenant, NULL, 'denied', v_why, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' ELSE 'ERR_INVALID_INPUT' END, 'reason', v_why);
  END IF;
  INSERT INTO public.vendor_clinic_contacts AS c (tenant_id, name, position, whatsapp, email, updated_by) VALUES (p_tenant, v_name, v_position, v_whatsapp, v_email, w.staff_id)
  ON CONFLICT (tenant_id) DO UPDATE SET name = excluded.name, position = excluded.position, whatsapp = excluded.whatsapp, email = excluded.email,
    updated_by = excluded.updated_by, updated_at = clock_timestamp();
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'clinic_contact_set', p_tenant, p_tenant, 'success', NULL, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_clinic_contact_set(text, text, uuid, text, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_clinic_contact_set(text, text, uuid, text, text, text, text) TO clinic_vendor;--> statement-breakpoint
CREATE FUNCTION public.vendor_console_clinic_note_add(p_token text, p_ip text, p_tenant uuid, p_key text, p_body text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  n public.vendor_clinic_notes;
  v_roles text[] := ARRAY['platform_owner','onboarding','support','vendor_finance'];
  v_body text := btrim(coalesce(p_body, ''));
  v_why text;
  v_id uuid;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'clinic_note_add', p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  v_why := CASE
    WHEN p_tenant IS NULL OR NOT EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant) THEN 'not_found'
    WHEN length(v_body) NOT BETWEEN 3 AND 500 OR translate(v_body, E'\n\r\t', '') ~ '[[:cntrl:]]' OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN 'invalid_input' END;
  IF v_why IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('vendor_clinic_note:' || p_key, 0));
    SELECT * INTO n FROM public.vendor_clinic_notes x WHERE x.command_key = p_key;
    IF n.id IS NOT NULL THEN
      IF n.tenant_id = p_tenant AND n.staff_id = w.staff_id AND n.body = v_body THEN
        PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
        RETURN jsonb_build_object('ok', true, 'id', n.id);
      END IF;
      v_why := 'key_reused';
    END IF;
  END IF;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'clinic_note_add', p_tenant, NULL, 'denied', v_why, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'key_reused' THEN 'ERR_IDEMPOTENCY_CONFLICT' ELSE 'ERR_INVALID_INPUT' END, 'reason', v_why);
  END IF;
  INSERT INTO public.vendor_clinic_notes (tenant_id, staff_id, body, command_key) VALUES (p_tenant, w.staff_id, v_body, p_key) RETURNING id INTO v_id;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'clinic_note_add', p_tenant, v_id, 'success', NULL, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_clinic_note_add(text, text, uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_clinic_note_add(text, text, uuid, text, text) TO clinic_vendor;--> statement-breakpoint
-- The writer of a note, or a platform owner, takes it back: it stays in the record as withdrawn and is no longer shown.
CREATE FUNCTION public.vendor_console_clinic_note_withdraw(p_token text, p_ip text, p_note uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  n public.vendor_clinic_notes;
  v_roles text[] := ARRAY['platform_owner','onboarding','support','vendor_finance'];
  v_why text;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'clinic_note_withdraw', (SELECT x.tenant_id FROM public.vendor_clinic_notes x WHERE x.id = p_note));
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO n FROM public.vendor_clinic_notes x WHERE x.id = p_note FOR UPDATE;
  v_why := CASE WHEN n.id IS NULL THEN 'not_found'
    WHEN n.staff_id <> w.staff_id AND NOT EXISTS (SELECT 1 FROM public.vendor_staff_roles r WHERE r.staff_id = w.staff_id AND r.role = 'platform_owner') THEN 'not_note_writer' END;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'clinic_note_withdraw', n.tenant_id, n.id, 'denied', v_why, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' ELSE 'ERR_FORBIDDEN' END, 'reason', v_why);
  END IF;
  IF n.withdrawn_at IS NULL THEN
    UPDATE public.vendor_clinic_notes SET withdrawn_at = clock_timestamp(), withdrawn_by = w.staff_id WHERE id = n.id;
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'clinic_note_withdraw', n.tenant_id, n.id, 'success', NULL, p_ip);
  END IF;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_clinic_note_withdraw(text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_clinic_note_withdraw(text, text, uuid) TO clinic_vendor;--> statement-breakpoint
-- What the clinic has set up so far, as counts beside each point of the checklist: configuration only (TEN-13), only while the clinic is being prepared
-- and its permission for KlinikMu runs. A count never ticks a point.
CREATE FUNCTION public.vendor_console_onboarding_facts(p_token text, p_ip text, p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v record;
  g record;
  v_roles text[] := ARRAY['onboarding','platform_owner'];
  v_why text;
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
  v_res jsonb;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session');
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, v_roles, 'onboarding_facts_read', p_tenant, p_tenant, v.second_factor_at, interval '12 hours');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  v_why := CASE WHEN p_tenant IS NULL OR NOT EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant) THEN 'not_found'
    WHEN NOT EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant AND lifecycle_state = 'onboarding') THEN 'not_onboarding'
    WHEN NOT public.onboarding_grant_active(p_tenant) THEN 'grant_not_active' END;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'onboarding_facts_read', p_tenant, NULL, 'denied', v_why, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' ELSE 'ERR_FORBIDDEN' END, 'reason', v_why);
  END IF;
  v_res := jsonb_build_object('ok', true,
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'address', length(btrim(coalesce(b.address, ''))) > 0,
                              'open_days', (SELECT count(DISTINCT h.weekday) FROM public.branch_hours h WHERE h.tenant_id = b.tenant_id AND h.branch_id = b.id),
                              'rooms', (SELECT count(*) FROM public.rooms r WHERE r.tenant_id = b.tenant_id AND r.branch_id = b.id AND r.is_active)) ORDER BY b.code)
                            FROM public.branches b WHERE b.tenant_id = p_tenant), '[]'::jsonb),
    'services', (SELECT count(*) FROM public.catalog_versions x JOIN public.catalog_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
                  WHERE x.tenant_id = p_tenant AND x.state = 'active' AND i.kind = 'service'),
    'services_no_price', (SELECT count(*) FROM public.catalog_versions x JOIN public.catalog_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
                           WHERE x.tenant_id = p_tenant AND x.state = 'active' AND i.kind = 'service' AND x.normal_price = 0),
    'services_no_staff', (SELECT count(*) FROM public.catalog_versions x JOIN public.catalog_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
                           WHERE x.tenant_id = p_tenant AND x.state = 'active' AND i.kind = 'service'
                             AND NOT EXISTS (SELECT 1 FROM public.service_staff_eligibility e WHERE e.tenant_id = x.tenant_id AND e.version_id = x.id)),
    'staff', (SELECT count(*) FROM public.staff s WHERE s.tenant_id = p_tenant),
    'credentials_waiting', (SELECT count(*) FROM public.staff_credentials c WHERE c.tenant_id = p_tenant AND c.state = 'pending'),
    'credentials_ok', (SELECT count(*) FROM public.staff_credentials c WHERE c.tenant_id = p_tenant AND c.state = 'verified' AND c.ended_at IS NULL AND (c.expires_on IS NULL OR c.expires_on >= v_today)),
    'tax_set', EXISTS (SELECT 1 FROM public.tax_profile_changes t WHERE t.tenant_id = p_tenant),
    'payment_methods_set', EXISTS (SELECT 1 FROM public.setting_versions t WHERE t.tenant_id = p_tenant AND t.key = 'SET-14' AND t.branch_id IS NULL AND t.state IN ('active','superseded')),
    'whatsapp', public.vendor_service_connected(p_tenant, 'whatsapp'), 'satusehat', public.vendor_service_connected(p_tenant, 'satusehat'),
    'papers', coalesce((SELECT jsonb_object_agg(z.key, coalesce((SELECT CASE WHEN public.evidence_item_open(e.id) THEN 'approved' ELSE e.state END FROM public.evidence_items e
                                                                   WHERE e.tenant_id = p_tenant AND e.obligation_key = z.key), 'missing'))
                          FROM public.compliance_obligations z
                         WHERE z.scope = 'tenant' AND (z.key = 'processor_agreement_signed' OR z.key IN (SELECT f.obligation_key FROM public.feature_gates f WHERE f.key = 'clinical_go_live'))), '{}'::jsonb));
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'onboarding_facts_read', p_tenant, NULL, 'success', 'read', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_onboarding_facts(text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_onboarding_facts(text, text, uuid) TO clinic_vendor;
