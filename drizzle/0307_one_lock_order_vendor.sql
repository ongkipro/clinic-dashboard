-- 0307_one_lock_order_vendor: d-locks, second look at 0289 (one lock order). REVIEW_REQUIRED (tenancy, vendor console). Expand-only: five functions, no table, no row changed.
-- The three owner invitation functions held the tenant row and then waited for the audit lock; an Owner who accepts holds the audit lock (audit_append)
-- and then needs the tenant row (the foreign key of vendor_actions): 40P01. tests/db/lock-order.test.ts.
-- vendor_console_owner_invite: 0049 body.
CREATE OR REPLACE FUNCTION public.vendor_console_owner_invite(p_token text, p_ip text, p_tenant uuid, p_owner_name text, p_owner_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  w record;
  v_invite uuid;
  v_email text := lower(btrim(coalesce(p_owner_email, '')));
BEGIN
  -- staff_access before anything that can log or lock the tenant row, as vendor_console_checklist_set does.
  IF public.vendor_session_valid(p_token) AND p_tenant IS NOT NULL AND EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, ARRAY['onboarding','platform_owner'], 'owner_invite_request', p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  PERFORM 1 FROM public.tenants_registry WHERE id = p_tenant FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.tenants WHERE id = p_tenant) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_request', NULL, p_tenant, 'denied', 'not_found', p_ip);
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND');
  END IF;
  -- Expired issued invitations are closed first.
  UPDATE public.tenant_owner_invitations SET state = 'expired', closed_at = now()
   WHERE tenant_id = p_tenant AND state = 'issued' AND expires_at <= now();
  IF public.tenant_has_role(p_tenant, 'owner')
     OR EXISTS (SELECT 1 FROM public.tenant_owner_invitations WHERE tenant_id = p_tenant AND state IN ('pending','issued')) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_request', p_tenant, p_tenant, 'denied', 'owner_or_invitation_exists', p_ip);
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'owner_or_invitation_exists');
  END IF;
  IF length(btrim(coalesce(p_owner_name, ''))) NOT BETWEEN 2 AND 120
     OR length(v_email) > 254 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[a-z]{2,}$' THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_request', p_tenant, p_tenant, 'denied', 'invalid_input', p_ip);
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT');
  END IF;
  INSERT INTO public.tenant_owner_invitations (tenant_id, email, display_name, requested_by)
  VALUES (p_tenant, v_email, btrim(p_owner_name), w.staff_id) RETURNING id INTO v_invite;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_request', p_tenant, v_invite, 'success', NULL, p_ip);
  -- HYG-008b: authority re-read after the last wait, before this exit.
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'invitation_id', v_invite);
END
$function$;
--> statement-breakpoint
-- vendor_console_owner_invite_approve: 0049 body.
CREATE OR REPLACE FUNCTION public.vendor_console_owner_invite_approve(p_token text, p_ip text, p_invitation uuid, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  w record;
  i public.tenant_owner_invitations;
BEGIN
  SELECT tenant_id INTO i.tenant_id FROM public.tenant_owner_invitations WHERE id = p_invitation;
  -- staff_access before anything that can log or lock the tenant row, as vendor_console_checklist_set does.
  IF public.vendor_session_valid(p_token) AND i.tenant_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = i.tenant_id) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || i.tenant_id::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, ARRAY['platform_owner'], 'owner_invite_approve', i.tenant_id);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  PERFORM 1 FROM public.tenants_registry WHERE id = i.tenant_id FOR UPDATE;
  SELECT * INTO i FROM public.tenant_owner_invitations WHERE id = p_invitation FOR UPDATE;
  IF NOT FOUND OR i.state <> 'pending' THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_approve', i.tenant_id, p_invitation, 'denied', 'not_pending', p_ip);
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'not_pending');
  END IF;
  IF i.requested_by = w.staff_id THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_approve', i.tenant_id, p_invitation, 'denied', 'approver_is_requester', p_ip);
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_APPROVER_IS_REQUESTER');
  END IF;
  IF public.tenant_has_role(i.tenant_id, 'owner') THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_approve', i.tenant_id, p_invitation, 'denied', 'owner_exists', p_ip);
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'owner_exists');
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_approve', i.tenant_id, p_invitation, 'denied', 'invalid_input', p_ip);
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT');
  END IF;
  UPDATE public.tenant_owner_invitations
     SET state = 'issued', approved_by = w.staff_id, approved_at = now(), token_hash = p_token_hash, expires_at = now() + interval '7 days'
   WHERE id = p_invitation;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_approve', i.tenant_id, p_invitation, 'success', NULL, p_ip);
  -- HYG-008b: authority re-read after the last wait, before this exit.
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner'], interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END
$function$;
--> statement-breakpoint
-- vendor_console_owner_invite_cancel: 0049 body.
CREATE OR REPLACE FUNCTION public.vendor_console_owner_invite_cancel(p_token text, p_ip text, p_invitation uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  w record;
  v_tenant uuid;
BEGIN
  SELECT tenant_id INTO v_tenant FROM public.tenant_owner_invitations WHERE id = p_invitation;
  -- staff_access before anything that can log or lock the tenant row, as vendor_console_checklist_set does.
  IF public.vendor_session_valid(p_token) AND v_tenant IS NOT NULL AND EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = v_tenant) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, ARRAY['onboarding','platform_owner'], 'owner_invite_cancel', v_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  UPDATE public.tenant_owner_invitations SET state = 'cancelled', closed_at = now()
   WHERE id = p_invitation AND state IN ('pending','issued');
  IF NOT FOUND THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_cancel', v_tenant, p_invitation, 'denied', 'not_open', p_ip);
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND');
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_cancel', v_tenant, p_invitation, 'success', NULL, p_ip);
  -- HYG-008b: authority re-read after the last wait, before this exit.
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END
$function$;
--> statement-breakpoint
-- feature_gate_lock: 0030 body. An action may call it first (assertFeatureGate) and its command afterwards; whoever decides the evidence has staff_access
-- and then the row. Without a bound clinic there is no lock to take (the key is NULL).
CREATE OR REPLACE FUNCTION public.feature_gate_lock(p_gate text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || public.app_tenant_id()::text, 0));
  PERFORM 1 FROM public.evidence_items i JOIN public.feature_gates g ON g.obligation_key = i.obligation_key
   WHERE g.key = p_gate AND i.tenant_id = public.app_tenant_id()
   FOR SHARE OF i;
  PERFORM 1 FROM public.vendor_evidence_items v JOIN public.feature_gates g ON g.obligation_key = v.obligation_key
   WHERE g.key = p_gate
   FOR SHARE OF v;
END
$function$;
--> statement-breakpoint
-- satusehat_practitioner_lookup_claim: 0128 body; the overdue lookups in the order of the clinic, because each writes the audit entry of its clinic.
CREATE OR REPLACE FUNCTION public.satusehat_practitioner_lookup_claim(p_now timestamp with time zone DEFAULT NULL::timestamp with time zone, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  l public.satusehat_practitioner_lookups;
  v_out jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.satusehat_unbound();
  FOR l IN SELECT * FROM public.satusehat_practitioner_lookups x WHERE x.state IN ('pending','leased') AND x.expires_at <= v_now
            ORDER BY x.tenant_id, x.id FOR UPDATE SKIP LOCKED LOOP
    UPDATE public.satusehat_practitioner_lookups SET state = 'expired', nik_enc = NULL, lease_until = NULL, finished_at = v_now WHERE tenant_id = l.tenant_id AND id = l.id;
    PERFORM public.satusehat_audit_service(l.tenant_id, 'satusehat_practitioner_lookup', l.id, 'success', 'satusehat_lookup_expired');
  END LOOP;
  UPDATE public.satusehat_practitioner_lookups x SET state = 'pending', lease_until = NULL
   WHERE x.id IN (SELECT y.id FROM public.satusehat_practitioner_lookups y WHERE y.state = 'leased' AND y.lease_until <= v_now FOR UPDATE SKIP LOCKED);
  FOR l IN SELECT x.* FROM public.satusehat_practitioner_lookups x
             JOIN public.tenants_registry tr ON tr.id = x.tenant_id AND tr.lifecycle_state IN ('live','suspended')
            WHERE x.state = 'pending' ORDER BY x.requested_at, x.id LIMIT p_limit FOR UPDATE OF x SKIP LOCKED LOOP
    UPDATE public.satusehat_practitioner_lookups SET state = 'leased', lease_gen = lease_gen + 1, lease_until = v_now + interval '2 minutes'
     WHERE tenant_id = l.tenant_id AND id = l.id;
    v_out := v_out || jsonb_build_object('id', l.id, 'gen', l.lease_gen + 1, 'tenant_id', l.tenant_id, 'branch_id', l.branch_id,
      'staff_id', l.staff_id, 'nik_enc', l.nik_enc, 'expires_at', l.expires_at, 'environment', l.environment,
      'credential', (SELECT jsonb_build_object('id', c.id, 'generation', c.generation, 'organization_id', c.organization_id, 'client_id', c.client_id,
                       'secret_enc', c.secret_enc) FROM public.satusehat_credentials c
                      WHERE c.tenant_id = l.tenant_id AND c.branch_id = l.branch_id AND c.environment = l.environment AND c.revoked_at IS NULL),
      'keys', (SELECT coalesce(jsonb_agg(jsonb_build_object('version', k.version, 'wrapped', k.wrapped, 'is_current', k.is_current) ORDER BY k.version), '[]'::jsonb)
                 FROM public.tenant_data_keys k WHERE k.tenant_id = l.tenant_id));
  END LOOP;
  RETURN v_out;
END
$function$;
