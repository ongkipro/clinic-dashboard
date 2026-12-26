-- 0401_vendor_home: v-home
-- The home of the vendor console (/vendor), its bell, its menu counts and its clinic search (VENDOR-PLAN 1 and 2, PR-87, TEN-16, TEN-17).
-- Expand only: three new functions, no table, no change of an existing function.
--   vendor_home_queue     one row per matter that waits, for the roles a person holds
--   vendor_console_home   the page; vendor_console_shell: what every page of the console shows around itself
-- They return ids, clinic and vendor staff names, states, codes, dates and counts. Never a patient, a person of the clinic, a contact, an
-- amount, a purpose or a reason somebody wrote. A block is NULL when no role held by the caller opens the page behind it.
-- Notices (0399), the access review (0400) and the clinic helpers vendor_clinic_stage and vendor_tenant_health_reasons (0402) come from their
-- own migrations; these bodies are plpgsql, so they are looked up when the functions run, after the whole chain.

-- One row per matter. `waits`: the caller cannot act, another person must (he asked for it himself, or the Owner of the clinic decides).
-- Everybody sees only matters of a page he may open. Approvals: whoever asked never approves (PR-57).
CREATE FUNCTION public.vendor_home_queue(p_staff uuid, p_roles text[], p_now timestamptz)
RETURNS TABLE (kind text, object_id uuid, tenant_id uuid, since timestamptz, due date, n integer, detail text, waits boolean)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH me AS (SELECT 'platform_owner' = ANY (p_roles) AS po, 'onboarding' = ANY (p_roles) AS onb, 'vendor_finance' = ANY (p_roles) AS fin,
                     (p_now AT TIME ZONE 'Asia/Jakarta')::date AS today)
  SELECT 'lifecycle'::text, q.id, q.tenant_id, q.requested_at, NULL::date, 1, q.kind::text, q.requested_by = p_staff OR NOT me.po
    FROM me, public.vendor_requests q
   WHERE q.state = 'pending' AND q.kind IN ('suspension','reactivation','exit','closure') AND (me.po OR q.requested_by = p_staff)
  UNION ALL -- approved, but the system could not apply it; gone once the same clinic has a newer request
  SELECT 'lifecycle_stuck', q.id, q.tenant_id, q.decided_at, NULL, 1, q.kind, false
    FROM me, public.vendor_requests q
   WHERE q.state = 'approved' AND q.consumed_at IS NULL AND q.kind IN ('suspension','reactivation','exit') AND (me.po OR q.requested_by = p_staff)
     AND q.decided_at > p_now - interval '60 days'
     AND coalesce(public.vendor_lifecycle_block(q.id, p_now), 'none') NOT IN ('none','superseded','not_a_step','not_lifecycle')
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
    FROM me, public.vendor_invoices v WHERE (me.fin OR me.po) AND v.state = 'issued' AND v.due_date < me.today GROUP BY v.tenant_id
  UNION ALL
  SELECT 'demo_new', NULL, NULL, min(a.created_at), NULL, count(*)::int, NULL, false
    FROM me, public.site_demo_applications a WHERE (me.po OR me.onb) AND a.state = 'baru' AND a.cleared_at IS NULL HAVING count(*) > 0
  UNION ALL -- the applicant is told at least 3 x 24 hours before the data is cleared; a week is left for it (0334)
  SELECT 'demo_tell', NULL, NULL, NULL, NULL, count(*)::int, NULL, false
    FROM me, public.site_demo_applications a
   WHERE (me.po OR me.onb) AND a.state <> 'jadi_tenant' AND a.cleared_at IS NULL AND (a.clearing_told_at IS NULL OR a.clearing_told_at < a.state_changed_at)
     AND a.state_changed_at <= p_now - make_interval(months => coalesce(public.data_clearing_months('demo_application', me.today), 12)) + interval '7 days'
  HAVING count(*) > 0
  UNION ALL -- 7 days without a change is our own limit (VENDOR-PLAN 5)
  SELECT 'prep_still', NULL, NULL, min(x.at), NULL, count(*)::int, NULL, false
    FROM me, (SELECT (public.vendor_clinic_stage(r.id, p_now) ->> 'changed_at')::timestamptz AS at
                FROM public.tenants_registry r WHERE r.lifecycle_state IN ('provisioning','onboarding')) x
   WHERE (me.po OR me.onb) AND x.at < p_now - interval '7 days' HAVING count(*) > 0
  UNION ALL
  SELECT 'support', s.id, s.tenant_id, s.requested_at, NULL, 1, NULL, true
    FROM public.support_sessions s WHERE s.state = 'pending_approval' AND s.opened_by = p_staff
  UNION ALL
  SELECT 'evidence', NULL, NULL, e.updated_at, NULL, 1, e.obligation_key,
         (SELECT a.staff_id FROM public.vendor_actions a WHERE a.action = 'evidence_submit' AND a.outcome = 'success' AND a.reason_code = e.obligation_key
           ORDER BY a.seq DESC LIMIT 1) IS NOT DISTINCT FROM p_staff
    FROM me, public.vendor_evidence_items e WHERE me.po AND e.state = 'submitted'
  UNION ALL -- no clinic can start while KlinikMu's own profile is incomplete
  SELECT 'profile', NULL, NULL, NULL, NULL, count(*)::int, NULL, false
    FROM me, unnest(public.vendor_go_live_blockers()) b(code) WHERE me.po AND b.code <> 'vendor_staff_maker_checker' HAVING count(*) > 0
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
    FROM me, public.vendor_staff v WHERE me.po AND v.id <> p_staff AND public.vendor_access_review_due(v.id) HAVING count(*) > 0;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_home_queue(uuid, text[], timestamptz) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.vendor_console_home(p_token text, p_ip text) RETURNS jsonb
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
    -- changes and refusals, no page views
    'actions', CASE WHEN v_roles && ARRAY['platform_owner','vendor_auditor'] THEN coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', x.id, 'at', x.at, 'actor', v.display_name, 'action', x.action, 'tenant', t.legal_name, 'outcome', x.outcome, 'reason', x.reason_code) ORDER BY x.seq DESC)
          FROM (SELECT * FROM public.vendor_actions a
                 WHERE a.outcome = 'denied' OR a.action !~ '^console_|_read$' ORDER BY a.seq DESC LIMIT 6) x
          LEFT JOIN public.vendor_staff v ON v.id = x.staff_id LEFT JOIN public.tenants t ON t.id = x.tenant_id), '[]'::jsonb) END);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner','onboarding','support','vendor_finance','vendor_auditor'], interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_home(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_home(text, text) TO clinic_vendor;--> statement-breakpoint

-- Around every page: the matters this person can act on, per kind (bell and menu counts; three new applications count as three, an
-- incomplete profile as one), his own running support sessions (the banner,
-- UI-17) and the clinics for the search. Clinic names, states and branch codes are what the list Klinik shows to all five roles.
CREATE FUNCTION public.vendor_console_shell(p_token text, p_ip text) RETURNS jsonb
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
    'todo', coalesce((SELECT jsonb_object_agg(x.kind, x.n) FROM (SELECT q.kind, sum(CASE WHEN q.kind IN ('demo_new','demo_tell','prep_still','bill_overdue','access_review') THEN q.n ELSE 1 END) AS n FROM public.vendor_home_queue(g.staff_id, v_roles, v_now) q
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
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_shell(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_shell(text, text) TO clinic_vendor;
