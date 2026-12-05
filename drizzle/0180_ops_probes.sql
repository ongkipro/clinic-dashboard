-- GAP-04 / HYG-AUDIT-64 (OBS-2, OBS-3, OBS-4, DR-1): platform probe sources. The worker runs in its own container, so its liveness file
-- (/tmp/clinic-worker-heartbeat.json, DEL-4) is unreadable by the app; the worker also beats into ops_worker_heartbeats. The backup job
-- (pgBackRest, OBSERVABILITY.md backup-stale) records each finished backup in ops_backup_runs as the database owner. ops_health_snapshot returns
-- platform-wide counts, ages and instants only: no tenant id, no name, no payload, no code text. Two platform tables (no tenant, no
-- runtime table privilege); every read and write goes through the three functions below.

CREATE TABLE public.ops_worker_heartbeats (
  worker_id text PRIMARY KEY NOT NULL,
  beat_at timestamptz NOT NULL,
  tick bigint NOT NULL,
  ok boolean NOT NULL,
  error_count integer NOT NULL,
  failing_since timestamptz, -- first beat of the current run of failed cycles; null while the last cycle was ok (review W20 m3)
  CONSTRAINT ops_worker_heartbeats_id_check CHECK (worker_id ~ '^[A-Za-z0-9_.:-]{1,80}$'),
  CONSTRAINT ops_worker_heartbeats_tick_check CHECK (tick >= 0),
  CONSTRAINT ops_worker_heartbeats_errors_check CHECK (error_count BETWEEN 0 AND 1000)
);--> statement-breakpoint
ALTER TABLE public.ops_worker_heartbeats ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.ops_worker_heartbeats FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.ops_worker_heartbeats', 'platform', 'platform/observability', '{}', 'ops_worker_beat (src/workers/runner.ts)', 'none');--> statement-breakpoint

-- Append-only: one row per finished backup; a failed backup records nothing (its absence is the signal).
CREATE TABLE public.ops_backup_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL,
  finished_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ops_backup_runs_kind_check CHECK (kind IN ('full', 'diff', 'incr')),
  CONSTRAINT ops_backup_runs_time_check CHECK (finished_at <= recorded_at + interval '5 minutes')
);--> statement-breakpoint
ALTER TABLE public.ops_backup_runs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.ops_backup_runs FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.ops_backup_runs', 'platform', 'platform/observability', '{}', 'ops_record_backup (backup job as the database owner)', 'none');--> statement-breakpoint

-- The worker's beat (clinic_app; only src/workers/runner.ts calls it — tests/observability/ops-db.test.ts structural check). Review W20 M2:
-- refused (42501) while a tenant context is bound, so no tenant request path can forge a beat (the worker's pool is unbound); at most 50
-- distinct worker ids fresh within 7 days (a new id beyond that is refused, 54000). Rows silent for 7 days are pruned (operational rows,
-- not history; a restarted worker without WORKER_ID gets a new pid id). Residual risk: unbound app code can still beat (DEC-191).
CREATE FUNCTION public.ops_worker_beat(p_worker text, p_tick bigint, p_ok boolean, p_error_count integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
BEGIN
  IF coalesce(current_setting('app.tenant_id', true), '') <> '' THEN
    RAISE EXCEPTION 'ops_worker_beat refused in a tenant context' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.ops_worker_heartbeats WHERE beat_at < v_now - interval '7 days';
  IF NOT EXISTS (SELECT 1 FROM public.ops_worker_heartbeats WHERE worker_id = p_worker)
     AND (SELECT count(*) FROM public.ops_worker_heartbeats) >= 50 THEN
    RAISE EXCEPTION 'ops_worker_beat: too many worker ids' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.ops_worker_heartbeats AS h (worker_id, beat_at, tick, ok, error_count, failing_since)
  VALUES (p_worker, v_now, p_tick, p_ok, least(greatest(p_error_count, 0), 1000), CASE WHEN p_ok THEN NULL ELSE v_now END)
  ON CONFLICT (worker_id) DO UPDATE SET beat_at = excluded.beat_at, tick = excluded.tick, ok = excluded.ok, error_count = excluded.error_count,
    failing_since = CASE WHEN excluded.ok THEN NULL ELSE coalesce(h.failing_since, excluded.beat_at) END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ops_worker_beat(text, bigint, boolean, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ops_worker_beat(text, bigint, boolean, integer) TO clinic_app;--> statement-breakpoint

-- The backup job's record. Owner only (no runtime grant): the job runs `psql` as the migration owner after pgBackRest reports success.
CREATE FUNCTION public.ops_record_backup(p_kind text, p_finished_at timestamptz) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO public.ops_backup_runs (kind, finished_at) VALUES (p_kind, p_finished_at);
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ops_record_backup(text, timestamptz) FROM PUBLIC;--> statement-breakpoint

-- Platform-wide aggregates for /api/health/worker, /api/health/backup (clinic_app) and, inside the guarded vendor_console_health below,
-- Konsol Vendor › Kesehatan Platform (no clinic_vendor grant). Exactly the keys src/lib/observability/ops.ts projectOps reads. One clock read.
-- Outbox = domain-event receipts (the worker's fast loop): pending = open and retryable; dead_letter = open with attempts exhausted.
-- WAL figures count only while archive_mode is on (as vendor_console_health, 0127).
CREATE FUNCTION public.ops_health_snapshot() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_wal_on boolean := current_setting('archive_mode') IN ('on', 'always');
  w record;
  o record;
  b record;
  a record;
BEGIN
  SELECT max(h.beat_at) AS beat_at, count(*)::int AS workers,
         (array_agg(h.ok ORDER BY h.beat_at DESC))[1] AS ok,
         (array_agg(h.tick ORDER BY h.beat_at DESC))[1] AS tick,
         (array_agg(h.error_count ORDER BY h.beat_at DESC))[1] AS error_count,
         (array_agg(h.failing_since ORDER BY h.beat_at DESC))[1] AS failing_since
    INTO w FROM public.ops_worker_heartbeats h;
  SELECT count(*) FILTER (WHERE er.attempts < ec.max_attempts)::int AS pending,
         min(de.occurred_at) FILTER (WHERE er.attempts < ec.max_attempts) AS oldest,
         count(*) FILTER (WHERE er.attempts >= ec.max_attempts)::int AS dead
    INTO o
    FROM public.event_receipts er
    JOIN public.event_consumers ec ON ec.name = er.consumer
    JOIN public.domain_events de ON de.tenant_id = er.tenant_id AND de.id = er.event_id
   WHERE er.done_at IS NULL;
  SELECT max(r.finished_at) AS finished_at INTO b FROM public.ops_backup_runs r;
  SELECT x.last_archived_time, x.last_failed_time INTO a FROM pg_catalog.pg_stat_archiver x;
  RETURN jsonb_build_object(
    'at', v_now,
    'worker', jsonb_build_object(
      'workers', w.workers,
      'last_beat_at', w.beat_at,
      'beat_age_seconds', floor(extract(epoch FROM v_now - w.beat_at))::int,
      'ok', w.ok,
      'tick', w.tick,
      'error_count', w.error_count,
      'failing_seconds', floor(extract(epoch FROM v_now - w.failing_since))::int),
    'outbox', jsonb_build_object(
      'pending', o.pending,
      'oldest_pending_seconds', floor(extract(epoch FROM v_now - o.oldest))::int,
      'dead_letter', o.dead),
    'backup', jsonb_build_object(
      'last_at', b.finished_at,
      'age_seconds', floor(extract(epoch FROM v_now - b.finished_at))::int,
      'wal_readable', v_wal_on,
      'wal_archived_at', CASE WHEN v_wal_on THEN a.last_archived_time END,
      'wal_failed_at', CASE WHEN v_wal_on THEN a.last_failed_time END));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ops_health_snapshot() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ops_health_snapshot() TO clinic_app;--> statement-breakpoint

-- Konsol Vendor › Kesehatan Platform gets the snapshot only through its guarded reader (review W20 B1): the 0127 body (latest; no later
-- migration replaces it) with one added key, 'ops'. The guard, roles, health_read log and authority re-check are unchanged.
CREATE OR REPLACE FUNCTION public.vendor_console_health(p_token text, p_ip text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v record;
  g record;
  v_now timestamptz;
  v_roles text[] := ARRAY['platform_owner','support'];
  v_wal_on boolean;
  v_wal_at timestamptz;
  v_wal_failed timestamptz;
  r jsonb;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session'); -- not logged (as every console reader)
  END IF;
  -- read-only page: the 12-hour second factor (as console_staff_list), not the 10-minute writer step-up
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, v_roles, 'health_read', NULL, NULL, v.second_factor_at, interval '12 hours');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal); -- vendor_guard logged the denial
  END IF;
  v_now := clock_timestamp();
  -- pg_stat_archiver (readable by every role on PostgreSQL 16); the times count only while archive_mode is on (off in tests and locally).
  v_wal_on := current_setting('archive_mode') IN ('on', 'always');
  SELECT a.last_archived_time, a.last_failed_time INTO v_wal_at, v_wal_failed FROM pg_catalog.pg_stat_archiver a;
  r := jsonb_build_object('ok', true, 'at', v_now,
    'tenants', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', tn.legal_name, 'state', t.lifecycle_state, 'providers', jsonb_build_object(
        'outbox', (SELECT jsonb_build_object(
            'open', count(*) FILTER (WHERE er.done_at IS NULL),
            'oldest_seconds', floor(extract(epoch FROM v_now - min(de.occurred_at) FILTER (WHERE er.done_at IS NULL)))::int,
            -- r2 (review 1d2a370d #2): exhausted receipts are a CURRENT dead-letter stock; the receipts record no failure time, so the
            -- outbox's 1-hour and 24-hour failure counts are not measured (null) — never the stock, never dated by occurred_at.
            'dead_letter', count(*) FILTER (WHERE er.done_at IS NULL AND er.attempts >= ec.max_attempts),
            'failed_24h', NULL, 'failed_1h', NULL, 'attempts_1h', NULL,
            'codes', public.vendor_health_codes(array_agg(er.consumer) FILTER (WHERE er.done_at IS NULL AND er.attempts >= ec.max_attempts)),
            'last_activity', NULL)
          FROM public.event_receipts er JOIN public.domain_events de ON de.tenant_id = er.tenant_id AND de.id = er.event_id
          JOIN public.event_consumers ec ON ec.name = er.consumer WHERE er.tenant_id = t.id),
        'whatsapp', public.vendor_health_whatsapp(t.id, v_now),
        'satusehat', (SELECT jsonb_build_object(
            'open', (SELECT count(*) FROM public.satusehat_outbox x WHERE x.tenant_id = t.id AND x.state IN ('queued','held','leased')),
            'oldest_seconds', (SELECT floor(extract(epoch FROM v_now - min(x.created_at)))::int FROM public.satusehat_outbox x WHERE x.tenant_id = t.id AND x.state = 'queued'),
            'failed_1h', count(*) FILTER (WHERE a.started_at > v_now - interval '1 hour' AND a.outcome IS NOT NULL AND a.outcome <> 'ok'),
            'attempts_1h', count(*) FILTER (WHERE a.started_at > v_now - interval '1 hour' AND a.outcome IS NOT NULL),
            'failed_24h', count(*) FILTER (WHERE a.started_at > v_now - interval '24 hours' AND a.outcome IS NOT NULL AND a.outcome <> 'ok'),
            'codes', public.vendor_health_codes(array_agg(coalesce(a.error_code, a.outcome)) FILTER (WHERE a.started_at > v_now - interval '24 hours' AND a.outcome IS NOT NULL AND a.outcome <> 'ok')
                       || coalesce((SELECT array_agg(x.hold_reason) FROM public.satusehat_outbox x WHERE x.tenant_id = t.id AND x.state = 'held'), '{}')),
            'last_activity', max(a.started_at))
          FROM public.satusehat_attempts a WHERE a.tenant_id = t.id),
        'payment_webhook', (SELECT jsonb_build_object(
            'open', NULL, 'oldest_seconds', NULL, 'attempts_1h', NULL,
            'failed_1h', count(*) FILTER (WHERE w.received_at > v_now - interval '1 hour' AND (w.outcome LIKE 'rejected_%' OR w.outcome LIKE 'dropped_%')),
            'failed_24h', count(*) FILTER (WHERE w.received_at > v_now - interval '24 hours' AND (w.outcome LIKE 'rejected_%' OR w.outcome LIKE 'dropped_%')),
            'codes', public.vendor_health_codes(array_agg(w.outcome) FILTER (WHERE w.received_at > v_now - interval '24 hours' AND w.outcome NOT IN ('received','applied','duplicate'))),
            'last_activity', max(w.received_at))
          FROM public.payment_webhook_events w WHERE w.tenant_id = t.id),
        'meta_webhook', (SELECT jsonb_build_object(
            'open', count(*) FILTER (WHERE m.state IN ('received','held_out_of_order')),
            'oldest_seconds', floor(extract(epoch FROM v_now - min(m.received_at) FILTER (WHERE m.state IN ('received','held_out_of_order'))))::int,
            'failed_1h', count(*) FILTER (WHERE m.received_at > v_now - interval '1 hour' AND m.state = 'rejected_signature'),
            'failed_24h', count(*) FILTER (WHERE m.received_at > v_now - interval '24 hours' AND m.state = 'rejected_signature'),
            'attempts_1h', NULL,
            'codes', public.vendor_health_codes(array_agg(coalesce(m.error_code, m.state)) FILTER (WHERE m.received_at > v_now - interval '24 hours' AND m.state IN ('held_out_of_order','rejected_signature'))),
            'last_activity', max(m.received_at))
          FROM public.meta_webhook_receipts m WHERE m.tenant_id = t.id)
      )) ORDER BY tn.legal_name, t.id)
      FROM public.tenants_registry t LEFT JOIN public.tenants tn ON tn.id = t.id), '[]'::jsonb),
    'platform', jsonb_build_object(
      'unrouted', (SELECT count(*) FROM public.meta_webhook_receipts m WHERE m.tenant_id IS NULL AND m.received_at > v_now - interval '24 hours'),
      'wal_readable', v_wal_on,
      'wal_archived_at', CASE WHEN v_wal_on THEN v_wal_at END,
      'wal_failed_at', CASE WHEN v_wal_on THEN v_wal_failed END),
    -- Option A: no source exists for these (no probe, no request counter); worker_heartbeat / backup_age stay listed and the page drops
    -- them only when 'ops' carries a beat / a backup record (GAP-04).
    'not_measured', jsonb_build_array('uptime', 'worker_heartbeat', 'backup_age', 'error_rate'),
    -- GAP-04 (0180): platform-wide worker heartbeat, outbox and backup figures, behind this function's guard and health_read log.
    'ops', public.ops_health_snapshot());
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'health_read', NULL, NULL, 'success', 'list', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN r;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_health(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_health(text, text) TO clinic_vendor;
