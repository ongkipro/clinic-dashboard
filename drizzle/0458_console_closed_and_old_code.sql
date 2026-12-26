-- 0458_console_closed_and_old_code: v-rest. Expand-only: three function bodies, no table and no row changed.
-- 1. A closed clinic: closing ends its access, as the console says before two people decide and as tenant_capability answers (0038: nothing is allowed).
--    Its people still signed in and opened every page, because account_memberships (body of 0007) did not ask the state of the clinic. It is the one read
--    behind every request of the app, so the rule stands here. Another clinic of the same person stays open. Nothing is deleted.
CREATE OR REPLACE FUNCTION public.account_memberships(p_account_id uuid)
RETURNS TABLE (tenant_id uuid, membership_id uuid, staff_id uuid, role text, branch_ids uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.tenant_id, m.id, s.id, r.role,
         CASE WHEN r.role IN ('manager','facility_head','records_officer','fo_cashier','bc',
                              'doctor','nurse','therapist','pharmacist')
              THEN COALESCE((SELECT array_agg(b.branch_id ORDER BY b.branch_id)
                               FROM public.staff_branches b
                              WHERE b.tenant_id = r.tenant_id AND b.staff_role_id = r.id), '{}')
              ELSE NULL END
    FROM public.memberships m
    JOIN public.tenants_registry g ON g.id = m.tenant_id AND g.lifecycle_state <> 'closed'
    JOIN public.staff s ON s.tenant_id = m.tenant_id AND s.membership_id = m.id
    JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id
   WHERE m.account_id = p_account_id
     AND m.effective_from <= now()
     AND (m.effective_to IS NULL OR m.effective_to > now())
$$;--> statement-breakpoint
-- 2. Opening Tagihan Server with an authenticator code older than 10 minutes: one refusal in the log for ten minutes, the rule of vendor_console_guard
--    (0034). The page is drawn twice for one opening, at the same moment: who finds the other one writing the refusal leaves it to him and never waits. Only reading (*_read): a refused change is
--    logged every time. Body of 0040.
CREATE OR REPLACE FUNCTION public.vendor_console_writer(p_token text, p_ip text, p_roles text[], p_action text, p_tenant uuid,
                                             OUT account_id uuid, OUT staff_id uuid, OUT role text, OUT refusal text)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v record;
  g record;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    -- As vendor_console_guard (0034): no valid session means nothing to attribute, and an
    -- unauthenticated caller must not be able to write log rows (flooding). Not logged.
    refusal := 'no_session';
    RETURN;
  END IF;
  IF right(p_action, 5) = '_read' AND v.second_factor_at < clock_timestamp() - interval '10 minutes'
     AND EXISTS (SELECT 1 FROM public.vendor_staff s WHERE s.account_id = v.account_id AND s.state = 'active') THEN
    IF NOT pg_try_advisory_xact_lock(hashtextextended('vendor_read_refused:' || v.account_id::text || p_action || coalesce(p_tenant::text, ''), 0)) OR EXISTS (SELECT 1 FROM public.vendor_actions a
                WHERE a.account_id = v.account_id AND a.action = p_action AND a.outcome = 'denied' AND a.reason_code = 'totp_not_verified'
                  AND a.tenant_id IS NOT DISTINCT FROM p_tenant AND a.client_ip IS NOT DISTINCT FROM left(p_ip, 64) AND a.at > clock_timestamp() - interval '10 minutes') THEN
      account_id := v.account_id;
      refusal := 'totp_not_verified';
      RETURN;
    END IF;
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, p_roles, p_action, p_tenant, p_tenant, v.second_factor_at, interval '10 minutes');
  account_id := v.account_id;
  staff_id := g.staff_id;
  role := g.role;
  refusal := g.refusal;
END
$$;--> statement-breakpoint
-- 3. The record of a clinic links back to its demo application. Body of 0402, adds 'demo'.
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
    -- The way back to the application it comes of, for the roles of Pengajuan Demo; its id only.
    'demo', CASE WHEN v_roles && ARRAY['platform_owner','onboarding'] THEN (SELECT a.id FROM public.site_demo_applications a WHERE a.tenant_id = p_tenant) END,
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
$function$;
