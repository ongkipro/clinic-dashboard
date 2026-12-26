-- 0412_vendor_home_changes_only: v-home
-- Yang terakhir dilakukan on Beranda filled up with refusals that only asked a person at work for a new code. They stay in Catatan Aktivitas.
-- Clinics in trouble (tone alert) stand in the queue, the bell and the menu count too, for the two roles that open Kesehatan Sistem.
-- Bodies of 0401: one condition changed in vendor_console_home, the count of the new matters in vendor_console_shell. The matter
-- itself ('trouble') stands in the body of vendor_home_queue in 0415, the last one.
CREATE OR REPLACE FUNCTION public.vendor_console_home(p_token text, p_ip text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record;
  v_roles text[];
  v_now timestamptz;
  v_today date;
  v_res jsonb;
BEGIN
  SELECT * INTO g FROM public.vendor_console_guard(p_token, p_ip, 'console_home');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  v_roles := ARRAY(SELECT r.role FROM public.vendor_staff_roles r WHERE r.staff_id = g.staff_id);
  v_now := clock_timestamp();
  v_today := (v_now AT TIME ZONE 'Asia/Jakarta')::date;
  v_res := jsonb_build_object('ok', true, 'at', v_now,
    'queue', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', q.kind, 'id', q.object_id, 'tenant_id', q.tenant_id,
                                'tenant', (SELECT t.legal_name FROM public.tenants t WHERE t.id = q.tenant_id),
                                'since', q.since, 'due', q.due, 'n', q.n, 'detail', q.detail, 'waits', q.waits) ORDER BY q.waits, coalesce(q.since, q.due::timestamptz), q.kind)
                         FROM public.vendor_home_queue(g.staff_id, v_roles, v_now) q), '[]'::jsonb),
    'clinics', (SELECT jsonb_build_object('live', count(*) FILTER (WHERE r.lifecycle_state = 'live'),
                                          'preparing', count(*) FILTER (WHERE r.lifecycle_state IN ('provisioning','onboarding')),
                                          'suspended', count(*) FILTER (WHERE r.lifecycle_state = 'suspended'),
                                          'exit', count(*) FILTER (WHERE r.lifecycle_state = 'exit')) FROM public.tenants_registry r),
    'preparing', CASE WHEN v_roles && ARRAY['platform_owner','onboarding'] THEN coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'state', x.state, 'stage', x.p) ORDER BY x.p ->> 'changed_at', x.id)
          FROM (SELECT r.id, t.legal_name AS name, r.lifecycle_state AS state, public.vendor_clinic_stage(r.id, v_now) AS p
                  FROM public.tenants_registry r LEFT JOIN public.tenants t ON t.id = r.id
                 WHERE r.lifecycle_state IN ('provisioning','onboarding')) x), '[]'::jsonb) END,
    'trouble', CASE WHEN v_roles && ARRAY['platform_owner','support'] THEN coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'reasons', x.j) ORDER BY x.name, x.id)
          FROM (SELECT r.id, t.legal_name AS name, public.vendor_tenant_health_reasons(r.id, v_now) AS j
                  FROM public.tenants_registry r LEFT JOIN public.tenants t ON t.id = r.id WHERE r.lifecycle_state <> 'closed') x
         WHERE x.j @> '[{"tone":"alert"}]' OR x.j @> '[{"tone":"warning"}]'), '[]'::jsonb) END,
    -- the date and the clinic only: amounts stay behind the 10-minute check of Tagihan Server
    'bills', CASE WHEN v_roles && ARRAY['platform_owner','vendor_finance','vendor_auditor'] THEN coalesce((
        SELECT jsonb_agg(jsonb_build_object('tenant_id', i.tenant_id, 'name', t.legal_name, 'number', i.number, 'due', i.due_date, 'days', i.due_date - v_today) ORDER BY i.due_date, i.id)
          FROM public.vendor_invoices i LEFT JOIN public.tenants t ON t.id = i.tenant_id
         WHERE i.state = 'issued' AND i.due_date <= v_today + 14), '[]'::jsonb) END,
    'sessions', CASE WHEN v_roles && ARRAY['platform_owner','onboarding','support','vendor_auditor'] THEN coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', s.id, 'tenant_id', s.tenant_id, 'name', t.legal_name, 'ends_at', s.ends_at, 'mine', s.opened_by = g.staff_id) ORDER BY s.ends_at, s.id)
          FROM public.support_sessions s LEFT JOIN public.tenants t ON t.id = s.tenant_id
         WHERE s.state = 'active' AND public.support_session_live(s)), '[]'::jsonb) END,
    -- changes and refusals; no page views, and no refusal that only asked for a new code (every 10 minutes, somebody at work)
    'actions', CASE WHEN v_roles && ARRAY['platform_owner','vendor_auditor'] THEN coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', x.id, 'at', x.at, 'actor', v.display_name, 'action', x.action, 'tenant', t.legal_name, 'outcome', x.outcome, 'reason', x.reason_code) ORDER BY x.seq DESC)
          FROM (SELECT * FROM public.vendor_actions a
                 WHERE CASE WHEN a.outcome = 'denied' THEN a.reason_code IS DISTINCT FROM 'totp_not_verified' ELSE a.action !~ '^console_|_read$' END ORDER BY a.seq DESC LIMIT 6) x
          LEFT JOIN public.vendor_staff v ON v.id = x.staff_id LEFT JOIN public.tenants t ON t.id = x.tenant_id), '[]'::jsonb) END);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner','onboarding','support','vendor_finance','vendor_auditor'], interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_shell(p_token text, p_ip text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record;
  v_roles text[];
  v_now timestamptz;
  v_res jsonb;
BEGIN
  SELECT * INTO g FROM public.vendor_console_guard(p_token, p_ip, 'console_shell');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  v_roles := ARRAY(SELECT r.role FROM public.vendor_staff_roles r WHERE r.staff_id = g.staff_id);
  v_now := clock_timestamp();
  v_res := jsonb_build_object('ok', true,
    'todo', coalesce((SELECT jsonb_object_agg(x.kind, x.n) FROM (SELECT q.kind, sum(CASE WHEN q.kind IN ('demo_new','demo_tell','prep_still','bill_overdue','access_review','trouble') THEN q.n ELSE 1 END) AS n FROM public.vendor_home_queue(g.staff_id, v_roles, v_now) q
                                                                   WHERE NOT q.waits GROUP BY q.kind) x), '{}'::jsonb),
    'sessions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'tenant_id', s.tenant_id, 'name', t.legal_name, 'ends_at', s.ends_at) ORDER BY s.ends_at, s.id)
                            FROM public.support_sessions s LEFT JOIN public.tenants t ON t.id = s.tenant_id
                           WHERE s.opened_by = g.staff_id AND s.state = 'active' AND public.support_session_live(s)), '[]'::jsonb),
    'clinics', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', t.legal_name, 'state', r.lifecycle_state,
                                  'codes', coalesce((SELECT jsonb_agg(b.code ORDER BY b.code) FROM public.branches b WHERE b.tenant_id = r.id), '[]'::jsonb)) ORDER BY t.legal_name, r.id)
                           FROM public.tenants_registry r LEFT JOIN public.tenants t ON t.id = r.id), '[]'::jsonb));
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner','onboarding','support','vendor_finance','vendor_auditor'], interval '12 hours');
  RETURN v_res;
END
$$;
