-- 0459_audit_daily_check: SEC-5, OPS-3 (audit log): each clinic's audit chain is checked once a day by the worker and copied once a day to write-once storage when
-- a bucket is configured. Expand-only:
--   1. ops_audit_checks: the last check and copy of a clinic (no audit content), no runtime table right;
--   2. audit_check_due, audit_check, audit_copy_rows, audit_copy_done: unbound, clinic_executor only (src/modules/audit/audit.ts);
--   3. ops_health_snapshot (on 0180): the figures `audit`, counts and instants only;
--   4. vendor_tenant_health_reasons (on 0452): the clinic whose chain is broken.

CREATE TABLE public.ops_audit_checks (
  tenant_id uuid PRIMARY KEY NOT NULL REFERENCES public.tenants_registry(id) ON DELETE RESTRICT,
  checked_at timestamptz NOT NULL,
  broken_seq bigint, -- the first record that does not fit; null while the chain is whole
  copied_at timestamptz, -- the last day the copy is up to date; null while nothing is copied
  copied_seq bigint,
  CONSTRAINT ops_audit_checks_copy_check CHECK ((copied_at IS NULL) = (copied_seq IS NULL))
);--> statement-breakpoint
ALTER TABLE public.ops_audit_checks ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.ops_audit_checks FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.ops_audit_checks', 'platform', 'platform/observability', '{}', 'audit_check, audit_copy_done (src/workers/audit.ts)', 'none');--> statement-breakpoint

-- The clinics whose check (or, with p_copy, whose copy) of today, in Jakarta, is not done.
CREATE FUNCTION public.audit_check_due(p_copy boolean) RETURNS TABLE (tenant_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_day timestamptz := date_trunc('day', clock_timestamp() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta';
BEGIN
  IF coalesce(current_setting('app.tenant_id', true), '') <> '' THEN
    RAISE EXCEPTION 'audit_check_due must run unbound' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT t.id FROM public.tenants t LEFT JOIN public.ops_audit_checks c ON c.tenant_id = t.id
    WHERE (c.tenant_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.audit_events e WHERE e.tenant_id = t.id))
      AND (c.checked_at IS NULL OR c.checked_at < v_day OR p_copy AND (c.copied_at IS NULL OR c.copied_at < v_day))
    ORDER BY t.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.audit_check_due(boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.audit_check_due(boolean) TO clinic_executor;--> statement-breakpoint

-- One clinic: the chain as audit_verify_all (0011) reads it, then the anchors of the copies ([{seq, hash}]): a chain made anew in the database is whole
-- in itself but does not carry the copied hashes. Answers and keeps the first record that does not fit.
-- lazy: reads the whole chain each day; upgrade = start at the last copied anchor once a clinic holds millions of records.
CREATE FUNCTION public.audit_check(p_tenant uuid, p_anchors jsonb) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.audit_events;
  v_prev text := repeat('0', 64);
  v_expect bigint := 1;
  v_broken bigint;
  v_anchor bigint;
BEGIN
  IF coalesce(current_setting('app.tenant_id', true), '') <> '' THEN
    RAISE EXCEPTION 'audit_check must run unbound' USING ERRCODE = '42501';
  END IF;
  FOR e IN SELECT * FROM public.audit_events a WHERE a.tenant_id = p_tenant ORDER BY a.seq LOOP
    IF e.seq <> v_expect OR e.prev_hash <> v_prev
       OR e.hash <> encode(public.digest(e.prev_hash || public.audit_canonical(e), 'sha256'), 'hex') THEN
      v_broken := e.seq;
      EXIT;
    END IF;
    v_prev := e.hash;
    v_expect := v_expect + 1;
  END LOOP;
  SELECT min(x.seq) INTO v_anchor FROM jsonb_to_recordset(coalesce(p_anchors, '[]'::jsonb)) AS x(seq bigint, hash text)
   WHERE NOT EXISTS (SELECT 1 FROM public.audit_events a WHERE a.tenant_id = p_tenant AND a.seq = x.seq AND a.hash = x.hash);
  v_broken := least(v_broken, v_anchor);
  INSERT INTO public.ops_audit_checks AS c (tenant_id, checked_at, broken_seq) VALUES (p_tenant, clock_timestamp(), v_broken)
    ON CONFLICT (tenant_id) DO UPDATE SET checked_at = excluded.checked_at, broken_seq = excluded.broken_seq;
  RETURN v_broken;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.audit_check(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.audit_check(uuid, jsonb) TO clinic_executor;--> statement-breakpoint

-- The records after the last copied one, oldest first, as audit_export (0011) writes them.
CREATE FUNCTION public.audit_copy_rows(p_tenant uuid, p_after bigint, p_limit integer) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF coalesce(current_setting('app.tenant_id', true), '') <> '' THEN
    RAISE EXCEPTION 'audit_copy_rows must run unbound' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT public.audit_export(e) FROM public.audit_events e WHERE e.tenant_id = p_tenant AND e.seq > p_after
    ORDER BY e.seq LIMIT greatest(1, least(coalesce(p_limit, 1), 50000));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.audit_copy_rows(uuid, bigint, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.audit_copy_rows(uuid, bigint, integer) TO clinic_executor;--> statement-breakpoint

CREATE FUNCTION public.audit_copy_done(p_tenant uuid, p_seq bigint) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF coalesce(current_setting('app.tenant_id', true), '') <> '' THEN
    RAISE EXCEPTION 'audit_copy_done must run unbound' USING ERRCODE = '42501';
  END IF;
  UPDATE public.ops_audit_checks SET copied_at = clock_timestamp(), copied_seq = p_seq WHERE tenant_id = p_tenant;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.audit_copy_done(uuid, bigint) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.audit_copy_done(uuid, bigint) TO clinic_executor;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.ops_health_snapshot() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_wal_on boolean := current_setting('archive_mode') IN ('on', 'always');
  w record;
  o record;
  b record;
  a record;
  c record;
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
  SELECT count(*)::int AS clinics, count(*) FILTER (WHERE x.broken_seq IS NOT NULL)::int AS broken, min(x.checked_at) AS checked_at, min(x.copied_at) AS copied_at
    INTO c FROM public.ops_audit_checks x;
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
      'wal_failed_at', CASE WHEN v_wal_on THEN a.last_failed_time END),
    'audit', jsonb_build_object(
      'clinics', c.clinics,
      'broken', c.broken,
      'checked_at', c.checked_at,
      'check_age_seconds', floor(extract(epoch FROM v_now - c.checked_at))::int,
      'copied_at', c.copied_at,
      'copy_age_seconds', floor(extract(epoch FROM v_now - c.copied_at))::int));
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.vendor_tenant_health_reasons(p_tenant uuid, p_now timestamptz) RETURNS jsonb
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
       -- the newest export of the clinic failed and nobody has one since (a week long)
       e AS (SELECT count(*) AS n, min(z.requested_at) AS oldest
               FROM (SELECT x.state, x.requested_at FROM public.tenant_exports x WHERE x.tenant_id = p_tenant ORDER BY x.requested_at DESC, x.id DESC LIMIT 1) z
              WHERE z.state = 'failed' AND z.requested_at > p_now - interval '7 days'),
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
         UNION ALL SELECT 11, 'satusehat_not_connected', 'info', NOT q.is_on AND q.open > 0, q.open, NULL FROM q
         UNION ALL SELECT 12, 'export_failed', 'warning', e.n > 0, e.n, extract(epoch FROM p_now - e.oldest) FROM e
         UNION ALL SELECT 0, 'audit_broken', 'alert', a.broken_seq IS NOT NULL, 1, NULL FROM public.ops_audit_checks a WHERE a.tenant_id = p_tenant)
  SELECT coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'tone', r.tone, 'count', r.cnt, 'oldest_seconds', floor(r.oldest)::bigint) ORDER BY r.n), '[]'::jsonb) FROM r WHERE r.hit
$$;
