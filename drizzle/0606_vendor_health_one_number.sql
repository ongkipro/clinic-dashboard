-- 0606_vendor_health_one_number: rvendor
-- AU-growth-vendor-17, 20, 22, 31 and console-17: one number of clinics that need a look (Beranda, Kesehatan Sistem, Klinik), without closed clinics; a worker or
-- backup that is missing is a matter of its own; a clinic is asked how it goes after a week and a month, and when it hardly uses the app.

CREATE OR REPLACE FUNCTION public.vendor_tenant_health_reasons(p_tenant uuid, p_now timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
       v AS (SELECT count(*) AS n, min(x.received_at) AS oldest FROM public.meta_webhook_receipts x WHERE x.tenant_id = p_tenant AND x.state IN ('received','held_out_of_order')),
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
         UNION ALL SELECT 4, 'meta_waiting', 'alert', v.oldest < p_now - interval '15 minutes', v.n, extract(epoch FROM p_now - v.oldest) FROM v
         UNION ALL SELECT 0, 'audit_broken', 'alert', a.broken_seq IS NOT NULL, 1, NULL FROM public.ops_audit_checks a WHERE a.tenant_id = p_tenant)
  SELECT coalesce(jsonb_agg(jsonb_build_object('code', r.code, 'tone', r.tone, 'count', r.cnt, 'oldest_seconds', floor(r.oldest)::bigint) ORDER BY r.n, r.code), '[]'::jsonb) FROM r WHERE r.hit
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_health(p_token text, p_ip text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
    'tenants', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', tn.legal_name, 'state', t.lifecycle_state, 'reasons', public.vendor_tenant_health_reasons(t.id, v_now), 'providers', jsonb_build_object(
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
      FROM public.tenants_registry t LEFT JOIN public.tenants tn ON tn.id = t.id WHERE t.lifecycle_state <> 'closed'), '[]'::jsonb),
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
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_home_queue(p_staff uuid, p_roles text[], p_now timestamp with time zone)
 RETURNS TABLE(kind text, object_id uuid, tenant_id uuid, since timestamp with time zone, due date, n integer, detail text, waits boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH me AS (SELECT 'platform_owner' = ANY (p_roles) AS po, 'onboarding' = ANY (p_roles) AS onb, 'vendor_finance' = ANY (p_roles) AS fin,
                     (p_now AT TIME ZONE 'Asia/Jakarta')::date AS today)
  SELECT 'lifecycle'::text, q.id, q.tenant_id, q.requested_at, NULL::date, 1, q.kind::text, q.requested_by = p_staff OR NOT me.po
    FROM me, public.vendor_requests q
   WHERE q.state = 'pending' AND q.kind IN ('suspension','reactivation','exit','closure') AND (me.po OR q.requested_by = p_staff)
  UNION ALL -- 0554: another name for a clinic that has had a bill, asked by one and approved by another
  SELECT 'clinic_name', c.id, c.tenant_id, c.requested_at, NULL, 1, NULL, c.requested_by = p_staff OR NOT me.po
    FROM me, public.tenant_name_changes c WHERE c.state = 'pending' AND (me.po OR c.requested_by = p_staff)
  UNION ALL -- approved, but the system could not apply it; gone once the same clinic has a newer request
  SELECT 'lifecycle_stuck', q.id, q.tenant_id, q.decided_at, NULL, 1, q.kind, false
    FROM me, public.vendor_requests q
   WHERE q.state = 'approved' AND q.consumed_at IS NULL AND q.kind IN ('suspension','reactivation','exit','closure') AND (me.po OR q.requested_by = p_staff)
     AND q.decided_at > p_now - interval '60 days'
     AND coalesce(public.vendor_lifecycle_block(q.id, p_now), 'none') NOT IN ('none','superseded','not_a_step','not_lifecycle')
     AND NOT public.vendor_lifecycle_superseded(q.id) -- _block names an old refusal or a lapsed approval first
     AND NOT EXISTS (SELECT 1 FROM public.vendor_requests z WHERE z.tenant_id = q.tenant_id AND z.requested_at > q.requested_at
                        AND z.kind IN ('suspension','reactivation','exit','closure') AND z.state IN ('pending','approved'))
  UNION ALL
  SELECT 'owner_invite', i.id, i.tenant_id, i.requested_at, NULL, 1, NULL, i.requested_by = p_staff OR NOT me.po
    FROM me, public.tenant_owner_invitations i WHERE i.state = 'pending' AND (me.po OR me.onb AND i.requested_by = p_staff)
  UNION ALL -- the last invitation ran out and the clinic still has no Owner
  SELECT 'owner_invite_expired', i.id, i.tenant_id, i.expires_at, NULL, 1, NULL, false
    FROM me, public.tenants_registry r
    CROSS JOIN LATERAL (SELECT x.* FROM public.tenant_owner_invitations x WHERE x.tenant_id = r.id ORDER BY x.requested_at DESC, x.id DESC LIMIT 1) i
   WHERE (me.po OR me.onb) AND r.lifecycle_state IN ('provisioning','onboarding') AND i.state IN ('issued','expired') AND i.expires_at <= p_now
     AND NOT public.tenant_has_role(r.id, 'owner')
  UNION ALL
  SELECT 'billing_request', q.id, q.tenant_id, q.requested_at, NULL, 1, q.kind, q.requested_by = p_staff OR NOT me.po
    FROM me, public.vendor_requests q
   WHERE q.state = 'pending' AND q.kind IN ('server_fee_change','invoice_waiver') AND (me.po OR me.fin AND q.requested_by = p_staff)
  UNION ALL
  SELECT 'billing_value', d.id, NULL, d.requested_at, NULL, 1, d.kind, d.requested_by = p_staff OR NOT me.po
    FROM me, public.vendor_billing_decisions d WHERE d.state = 'pending' AND (me.po OR me.fin AND d.requested_by = p_staff)
  UNION ALL
  SELECT 'transfer', b.id, b.tenant_id, b.recorded_at, NULL, 1, NULL, b.recorded_by = p_staff OR NOT me.po
    FROM me, public.vendor_bank_transfers b WHERE b.state = 'recorded' AND (me.po OR me.fin AND b.recorded_by = p_staff)
  UNION ALL
  SELECT 'slip', b.id, b.tenant_id, b.submitted_at, NULL, 1, NULL, false
    FROM me, public.vendor_withholding_slips b WHERE b.state = 'submitted' AND me.fin
  UNION ALL -- a clinic that works and has never had a bill: a person issues the first one
  SELECT 'first_bill', NULL, r.id, (SELECT min(e.at) FROM public.tenant_lifecycle_events e WHERE e.tenant_id = r.id AND e.to_state = 'live'), NULL, 1, NULL, false
    FROM me, public.tenants_registry r
   WHERE (me.fin OR me.po) AND r.lifecycle_state IN ('live','suspended')
     AND NOT EXISTS (SELECT 1 FROM public.vendor_invoices v WHERE v.tenant_id = r.id)
     AND EXISTS (SELECT 1 FROM public.vendor_billing_plan_tenant(r.id, p_now))
  UNION ALL
  SELECT 'bill_overdue', NULL, v.tenant_id, NULL, min(v.due_date), count(*)::int, NULL, false
    FROM me, public.vendor_invoices v WHERE (me.fin OR me.po) AND v.state = 'issued' AND v.due_date < me.today AND public.vendor_invoice_payable(v.id, me.today) > 0 GROUP BY v.tenant_id
  UNION ALL
  SELECT 'demo_new', NULL, NULL, min(a.created_at), NULL, count(*)::int, NULL, false
    FROM me, public.site_demo_applications a WHERE (me.po OR me.onb) AND a.state = 'baru' AND a.cleared_at IS NULL HAVING count(*) > 0
  UNION ALL -- the applicant is told at least 3 x 24 hours before the data is cleared; a week is left for it (0334)
  SELECT 'demo_tell', NULL, NULL, NULL, NULL, count(*)::int, NULL, false
    FROM me, public.site_demo_applications a
   WHERE (me.po OR me.onb) AND a.state <> 'jadi_tenant' AND a.cleared_at IS NULL AND (a.clearing_told_at IS NULL OR a.clearing_told_at < a.state_changed_at)
     AND a.state_changed_at <= p_now - make_interval(months => coalesce(public.data_clearing_months('demo_application', me.today), 12)) + interval '7 days'
  HAVING count(*) > 0
  UNION ALL -- clinics that need a look (the same rule as the list on Beranda, Kesehatan Sistem and Klinik), as one matter; lazy: reads every clinic for each page of the console, keep the tone on the clinic past a few hundred
  SELECT 'trouble', NULL, NULL, min(p_now - make_interval(secs => x.oldest)), NULL, count(*)::int, NULL, false
    FROM (SELECT (SELECT max((e.j ->> 'oldest_seconds')::numeric)::double precision FROM jsonb_array_elements(y.j) AS e(j) WHERE e.j ->> 'tone' IN ('alert','warning')) AS oldest
            FROM (SELECT public.vendor_tenant_health_reasons(r.id, p_now) AS j FROM public.tenants_registry r
                   WHERE r.lifecycle_state <> 'closed' AND p_roles && ARRAY['platform_owner','support']) y
           WHERE y.j @> '[{"tone":"alert"}]' OR y.j @> '[{"tone":"warning"}]') x
  HAVING count(*) > 0
  UNION ALL -- our own server: no sign of the worker for 5 minutes, no backup for 26 hours, or never one (OBS-4)
  SELECT 'server_watch', NULL, NULL, x.last, NULL, 1, x.what, false
    FROM (SELECT 'worker'::text AS what, (SELECT max(b.beat_at) FROM public.ops_worker_heartbeats b) AS last, interval '5 minutes' AS most
          UNION ALL SELECT 'backup', (SELECT max(b.finished_at) FROM public.ops_backup_runs b), interval '26 hours') x
   WHERE p_roles && ARRAY['platform_owner','support'] AND (x.last IS NULL OR x.last < p_now - x.most)
  UNION ALL -- after a week and after a month somebody asks the clinic how it goes; gone with a note written since, or two weeks later
  SELECT 'opened', NULL, x.id, x.at + make_interval(days => x.d), NULL, 1, x.d::text, false
    FROM me, (SELECT r.id, l.at, CASE WHEN l.at <= p_now - interval '30 days' THEN 30 ELSE 7 END AS d
                FROM public.tenants_registry r
               CROSS JOIN LATERAL (SELECT min(e.at) AS at FROM public.tenant_lifecycle_events e WHERE e.tenant_id = r.id AND e.to_state = 'live') l
               WHERE r.lifecycle_state = 'live' AND l.at <= p_now - interval '7 days') x
   WHERE (me.po OR me.onb) AND x.at > p_now - make_interval(days => x.d + 14)
     AND NOT EXISTS (SELECT 1 FROM public.vendor_clinic_notes c WHERE c.tenant_id = x.id AND c.withdrawn_at IS NULL AND c.at >= x.at + make_interval(days => x.d))
  UNION ALL -- a clinic that opened the app on fewer than 3 of the last 7 days, until a note of this week says why
  SELECT 'little_used', NULL, x.id, NULL, NULL, 1, x.used::text, false
    FROM me, (SELECT r.id, public.vendor_tenant_used_days(r.id, p_now) AS used FROM public.tenants_registry r
               WHERE r.lifecycle_state = 'live' AND p_roles && ARRAY['platform_owner','onboarding']
                 AND EXISTS (SELECT 1 FROM (SELECT min(e.at) AS at FROM public.tenant_lifecycle_events e WHERE e.tenant_id = r.id AND e.to_state = 'live') l
                              WHERE l.at <= p_now - interval '21 days' AND l.at NOT BETWEEN p_now - interval '44 days' AND p_now - interval '30 days') -- not beside 'opened'
                 AND NOT EXISTS (SELECT 1 FROM public.vendor_clinic_notes c WHERE c.tenant_id = r.id AND c.withdrawn_at IS NULL AND c.at > p_now - interval '7 days')) x
   WHERE (me.po OR me.onb) AND x.used < 3
  UNION ALL -- 7 days without a change is our own limit (VENDOR-PLAN 5)
  SELECT 'prep_still', NULL, NULL, min(x.at), NULL, count(*)::int, NULL, false
    FROM me, (SELECT (public.vendor_clinic_stage(r.id, p_now) ->> 'changed_at')::timestamptz AS at
                FROM public.tenants_registry r WHERE r.lifecycle_state IN ('provisioning','onboarding')) x
   WHERE (me.po OR me.onb) AND x.at < p_now - interval '7 days' HAVING count(*) > 0
  UNION ALL
  SELECT 'support', s.id, s.tenant_id, s.requested_at, NULL, 1, NULL, true
    FROM public.support_sessions s JOIN public.tenants_registry r ON r.id = s.tenant_id AND r.lifecycle_state <> 'closed'
   WHERE s.state = 'pending_approval' AND s.opened_by = p_staff AND p_roles && ARRAY['platform_owner','onboarding','support','vendor_auditor']
  UNION ALL
  SELECT 'evidence', NULL, NULL, e.updated_at, NULL, 1, e.obligation_key,
         (SELECT a.staff_id FROM public.vendor_actions a WHERE a.action = 'evidence_submit' AND a.outcome = 'success' AND a.reason_code = e.obligation_key
           ORDER BY a.seq DESC LIMIT 1) IS NOT DISTINCT FROM p_staff
    FROM me, public.vendor_evidence_items e WHERE me.po AND e.state = 'submitted'
  UNION ALL -- no clinic can start while KlinikMu's own profile is incomplete, or nobody holds Keuangan beside a Pemilik Platform (Profil says which)
  SELECT 'profile', NULL, NULL, NULL, NULL, count(*)::int, NULL, false
    FROM me, unnest(public.vendor_go_live_blockers()) b(code) WHERE me.po HAVING count(*) > 0
  UNION ALL -- two people are needed for every approval
  SELECT 'approvers', NULL, NULL, NULL, NULL, 1, NULL, false
    FROM me, (SELECT count(*)::int AS n FROM public.vendor_staff s JOIN public.auth_user u ON u.id = s.account_id
               WHERE s.state = 'active' AND u.two_factor_enabled
                 AND EXISTS (SELECT 1 FROM public.vendor_staff_roles r WHERE r.staff_id = s.id AND r.role = 'platform_owner')) x
   WHERE me.po AND x.n < 2
  UNION ALL -- an incident that is not over, and any notice whose planned end has passed while clinics still read it
  SELECT 'notice', p.id, NULL, coalesce(CASE WHEN p.ends_at < p_now THEN p.ends_at END, p.published_at), NULL, 1, CASE WHEN p.ends_at < p_now THEN 'late' ELSE p.kind END, false
    FROM me, public.platform_notices p
   WHERE (me.po OR 'support' = ANY (p_roles)) AND p.published_at IS NOT NULL AND p.closed_at IS NULL AND (p.kind = 'incident' OR p.ends_at < p_now)
  UNION ALL -- a notice to every clinic is published by a Pemilik Platform
  SELECT 'notice_draft', p.id, NULL, p.created_at, NULL, 1, NULL, false
    FROM me, public.platform_notices p WHERE me.po AND p.state = 'draft' AND p.audience = 'all'
  UNION ALL -- every 90 days (0400); nobody reviews himself
  SELECT 'access_review', NULL, NULL, NULL, NULL, count(*)::int, NULL, false
    FROM me, public.vendor_staff v WHERE me.po AND v.id <> p_staff AND public.vendor_access_review_due(v.id) HAVING count(*) > 0
  UNION ALL -- 0415: account recovery through KlinikMu
  SELECT CASE q.state WHEN 'wanted' THEN 'recovery_wanted' WHEN 'used' THEN 'recovery_used' ELSE 'recovery' END, q.id, q.tenant_id,
         coalesce(CASE WHEN q.state = 'used' THEN q.closed_at END, q.asked_at, q.created_at), NULL, 1, NULL, q.state = 'checked' AND (NOT me.po OR q.asked_by = p_staff)
    FROM me, public.platform_recovery_requests q
   WHERE (q.state = 'wanted' AND q.expires_at > p_now AND (me.po OR me.onb OR 'support' = ANY (p_roles))
      OR q.state = 'checked' AND q.expires_at > p_now AND (me.po OR (me.onb OR 'support' = ANY (p_roles)) AND q.asked_by = p_staff)
      OR q.state = 'used' AND q.reviewed_at IS NULL AND me.po)
     AND q.account_id <> (SELECT v.account_id FROM public.vendor_staff v WHERE v.id = p_staff)
  UNION ALL -- own domains of clinics: a step at Cloudflare by one of us, the second person, a broken one
  SELECT x.kind, NULL, NULL, min(x.since), NULL, count(*)::int, NULL, x.kind = 'domain_confirm' AND bool_and(x.mine)
    FROM (SELECT CASE public.site_domain_step(h) WHEN 'look' THEN 'domain_look' WHEN 'confirm' THEN 'domain_confirm' WHEN 'record' THEN 'domain_step' WHEN 'clean' THEN 'domain_step' END AS kind,
                 CASE WHEN h.state = 'checking' THEN coalesce(h.hand_at, h.state_since) ELSE h.state_since END AS since, h.hand_by = p_staff AS mine FROM me, public.site_hostnames h
           WHERE h.kind = 'own' AND (me.po OR me.onb OR 'support' = ANY (p_roles))) x
   WHERE x.kind IS NOT NULL GROUP BY x.kind;
END
$function$;
--> statement-breakpoint
-- The messaging limit beside the numbers and their quality: what the page Integrasi showed, now on the record of the clinic.
CREATE OR REPLACE FUNCTION public.vendor_console_waba_view(p_token text, p_ip text, p_tenant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  w record;
  a public.waba_accounts;
  v_res jsonb;
BEGIN
  SELECT * INTO w FROM public.vendor_console_guard(p_token, p_ip, 'console_waba_view');
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO a FROM public.waba_accounts x WHERE x.tenant_id = p_tenant ORDER BY (x.state = 'revoked'), x.started_at DESC LIMIT 1;
  v_res := jsonb_build_object('ok', true,
    'waba', CASE WHEN a.id IS NOT NULL THEN jsonb_build_object('id', a.id, 'state', a.state, 'verification', a.business_verification_status, 'since', a.started_at, 'revoked_at', a.revoked_at, 'end_note', a.end_note,
              'limit', a.portfolio_messaging_limit, 'restriction', CASE WHEN a.restricted_until > clock_timestamp() THEN a.restriction END) END,
    'numbers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', n.id, 'phone_number', n.phone_number, 'display_name', n.display_name, 'branch', b.name, 'state', n.state, 'quality', n.quality_rating,
                                   'name_status', n.display_name_status) ORDER BY n.added_at, n.id)
                 FROM public.wa_numbers n LEFT JOIN public.branches b ON b.tenant_id = n.tenant_id AND b.id = n.branch_id WHERE n.tenant_id = p_tenant AND n.waba_id = a.id AND n.state <> 'revoked'), '[]'::jsonb),
    -- a branch has one number, and so has the brand
    'free_branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id) FROM public.branches b WHERE b.tenant_id = p_tenant
                 AND NOT EXISTS (SELECT 1 FROM public.wa_numbers n WHERE n.tenant_id = b.tenant_id AND n.branch_id = b.id AND n.state <> 'revoked')), '[]'::jsonb),
    'brand_free', NOT EXISTS (SELECT 1 FROM public.wa_numbers n WHERE n.tenant_id = p_tenant AND n.branch_id IS NULL AND n.state <> 'revoked'));
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner','onboarding','support'], interval '12 hours');
  RETURN v_res;
END
$function$;
