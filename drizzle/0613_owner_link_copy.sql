-- 0613_owner_link_copy: rvendor
ALTER TABLE public.tenant_owner_invitations ADD COLUMN handed_at timestamptz;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.tenant_owner_invitations_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'owner invitations are never deleted' USING ERRCODE = '42501';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.email, NEW.display_name, NEW.requested_by, NEW.requested_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.email, OLD.display_name, OLD.requested_by, OLD.requested_at)
     OR NOT (OLD.state = 'pending' AND NEW.state IN ('issued','cancelled')
             OR OLD.state = 'issued' AND NEW.state IN ('accepted','cancelled','expired')
                AND (NEW.approved_by, NEW.approved_at, NEW.token_hash, NEW.expires_at)
                    IS NOT DISTINCT FROM (OLD.approved_by, OLD.approved_at, OLD.token_hash, OLD.expires_at)
             OR OLD.state = 'issued' AND NEW.state = 'issued' AND OLD.handed_at IS NULL AND NEW.handed_at IS NOT NULL -- the link made anew, once (0613)
                AND (NEW.approved_by, NEW.approved_at, NEW.expires_at) IS NOT DISTINCT FROM (OLD.approved_by, OLD.approved_at, OLD.expires_at)) THEN
    RAISE EXCEPTION 'an owner invitation only moves forward' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
--> statement-breakpoint
-- Who asked for the Owner's link may take it once after the approval (AU-growth-vendor-23): he is the one who talks with the clinic. Only a hash is kept, so the
-- link is made anew and the one the approver saw stops working. Name, mail address, approver and last day stay as they were approved.
CREATE FUNCTION public.vendor_console_owner_invite_copy(p_token text, p_ip text, p_invitation uuid, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  w record;
  i public.tenant_owner_invitations;
  v_roles text[] := ARRAY['onboarding','platform_owner'];
BEGIN
  SELECT tenant_id INTO i.tenant_id FROM public.tenant_owner_invitations WHERE id = p_invitation;
  -- staff_access before anything that can log or lock the tenant row, as vendor_console_owner_invite_approve does.
  IF public.vendor_session_valid(p_token) AND i.tenant_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = i.tenant_id) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || i.tenant_id::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'owner_invite_copy', i.tenant_id);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  PERFORM 1 FROM public.tenants_registry WHERE id = i.tenant_id FOR UPDATE;
  SELECT * INTO i FROM public.tenant_owner_invitations WHERE id = p_invitation FOR UPDATE;
  IF NOT FOUND OR i.state <> 'issued' OR i.expires_at <= clock_timestamp() OR public.tenant_has_role(i.tenant_id, 'owner') THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_copy', i.tenant_id, p_invitation, 'denied', 'invite_not_open', p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'invite_not_open');
  END IF;
  IF i.requested_by <> w.staff_id THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_copy', i.tenant_id, p_invitation, 'denied', 'not_requester', p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'not_requester');
  END IF;
  IF i.handed_at IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_copy', i.tenant_id, p_invitation, 'denied', 'link_already_taken', p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'link_already_taken');
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_copy', i.tenant_id, p_invitation, 'denied', 'invalid_input', p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'invalid_input');
  END IF;
  UPDATE public.tenant_owner_invitations SET token_hash = p_token_hash, handed_at = clock_timestamp() WHERE id = p_invitation;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_copy', i.tenant_id, p_invitation, 'success', NULL, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_owner_invite_copy(text, text, uuid, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_owner_invite_copy(text, text, uuid, text) TO clinic_vendor;
--> statement-breakpoint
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
                               'approved_by', ap.display_name, 'expires_at', o.expires_at, 'handed', o.handed_at IS NOT NULL) ORDER BY o.requested_at DESC)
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
--> statement-breakpoint
-- The code of the first branch beside each clinic: two clinics may carry one name (AU-growth-vendor-29).
CREATE OR REPLACE FUNCTION public.vendor_console_flags(p_token text, p_ip text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v record;
  g record;
  v_roles text[] := ARRAY['platform_owner'];
  v_res jsonb;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session');
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, v_roles, 'flags_read', NULL, NULL, v.second_factor_at, interval '12 hours');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  v_res := jsonb_build_object(
    'ok', true,
    'writesOpen', true,
    'catalogue', coalesce((
      SELECT jsonb_agg(jsonb_build_object('key', f.key, 'label', f.label, 'description', f.description, 'tenderRef', f.tender_ref) ORDER BY f.key)
        FROM public.platform_feature_flags f
    ), '[]'::jsonb),
    'assignments', coalesce((
      SELECT jsonb_agg(jsonb_build_object('tenantId', tf.tenant_id, 'clinic', t.legal_name, 'flagKey', tf.flag_key, 'enabled', tf.enabled, 'decisionRef', tf.decision_ref, 'reason', tf.reason, 'updatedAt', tf.updated_at)
                       ORDER BY t.legal_name, tf.tenant_id, tf.flag_key)
        FROM public.tenant_feature_flags tf LEFT JOIN public.tenants t ON t.id = tf.tenant_id
    ), '[]'::jsonb),
    'clinics', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', t.legal_name, 'state', r.lifecycle_state,
               'branch_code', (SELECT b.code FROM public.branches b WHERE b.tenant_id = r.id ORDER BY b.created_at, b.code LIMIT 1)) ORDER BY t.legal_name, r.id)
        FROM public.tenants_registry r JOIN public.tenants t ON t.id = r.id
    ), '[]'::jsonb)
  );
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'flags_read', NULL, NULL, 'success', 'list', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$function$;
