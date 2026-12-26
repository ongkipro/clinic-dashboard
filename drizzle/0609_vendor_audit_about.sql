-- 0609_vendor_audit_about: rvendor
-- AU-growth-vendor-15: Catatan Aktivitas says what each row is about, and role, result and person are searched in the database, not in the rows already read.
-- What a row is about: the member, bill, request, notice, domain, step or key it names. A person of a clinic is never named (TEN-16): an invitation of
-- an Owner says only that. No amount, no reason, no mail address. The words of a code are given by the page (audit/about.ts).
CREATE FUNCTION public.vendor_action_about(p_object uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE WHEN p_object IS NULL THEN NULL ELSE coalesce(
    (SELECT jsonb_build_object('kind', 'staff', 'text', x.display_name) FROM public.vendor_staff x WHERE x.id = p_object),
    (SELECT jsonb_build_object('kind', 'staff_invite', 'text', x.display_name) FROM public.vendor_staff_invitations x WHERE x.id = p_object),
    (SELECT jsonb_build_object('kind', 'bill', 'text', x.number) FROM public.vendor_invoices x WHERE x.id = p_object),
    (SELECT jsonb_build_object('kind', 'transfer', 'text', i.number) FROM public.vendor_bank_transfers x JOIN public.vendor_invoices i ON i.id = x.invoice_id WHERE x.id = p_object),
    (SELECT jsonb_build_object('kind', 'slip', 'text', i.number) FROM public.vendor_withholding_slips x JOIN public.vendor_withholdings w ON w.id = x.withholding_id
       JOIN public.vendor_invoices i ON i.id = w.invoice_id WHERE x.id = p_object),
    (SELECT jsonb_build_object('kind', 'payment', 'text', i.number) FROM public.vendor_payment_attempts x JOIN public.vendor_invoices i ON i.id = x.invoice_id WHERE x.id = p_object),
    (SELECT jsonb_build_object('kind', 'request', 'text', x.kind) FROM public.vendor_requests x WHERE x.id = p_object),
    (SELECT jsonb_build_object('kind', 'billing_value', 'text', x.kind) FROM public.vendor_billing_decisions x WHERE x.id = p_object),
    (SELECT jsonb_build_object('kind', 'notice', 'text', x.title) FROM public.platform_notices x WHERE x.id = p_object),
    (SELECT jsonb_build_object('kind', 'clinic_name', 'text', x.old_name || ' menjadi ' || x.new_name) FROM public.tenant_name_changes x WHERE x.id = p_object),
    (SELECT jsonb_build_object('kind', 'demo', 'text', CASE WHEN x.cleared_at IS NULL THEN x.clinic_name END) FROM public.site_demo_applications x WHERE x.id = p_object),
    (SELECT jsonb_build_object('kind', 'domain', 'text', x.name) FROM public.site_hostnames x WHERE x.id = p_object),
    (SELECT jsonb_build_object('kind', 'check', 'text', x.item, 'branch', b.name) FROM public.onboarding_checklist_items x
       LEFT JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id WHERE x.id = p_object),
    (SELECT jsonb_build_object('kind', 'template', 'text', x.kind, 'version', x.version) FROM public.vendor_legal_templates x WHERE x.id = p_object),
    (SELECT jsonb_build_object('kind', 'api_key', 'text', x.name) FROM public.public_api_keys x WHERE x.id = p_object),
    (SELECT jsonb_build_object('kind', 'owner_invite') FROM public.tenant_owner_invitations x WHERE x.id = p_object),
    (SELECT jsonb_build_object('kind', 'recovery', 'text', s.display_name) FROM public.platform_recovery_requests x LEFT JOIN public.vendor_staff s ON s.id = x.vendor_staff_id WHERE x.id = p_object)
  ) END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_action_about(uuid) FROM PUBLIC;
--> statement-breakpoint
-- The list reads the newest rows; the refusals of a month are found without reading every page view before them.
CREATE INDEX IF NOT EXISTS vendor_actions_at_idx ON public.vendor_actions (at DESC, seq DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS vendor_actions_denied_idx ON public.vendor_actions (at DESC, seq DESC) WHERE outcome = 'denied';
--> statement-breakpoint
DROP FUNCTION public.vendor_console_actions_list(text, text, uuid, timestamp with time zone, timestamp with time zone, integer, boolean);
--> statement-breakpoint
CREATE FUNCTION public.vendor_console_actions_list(p_token text, p_ip text, p_tenant uuid DEFAULT NULL::uuid, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_limit integer DEFAULT 100, p_changes boolean DEFAULT false, p_role text DEFAULT NULL::text, p_outcome text DEFAULT NULL::text, p_staff uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v record;
  g record;
  v_roles text[] := ARRAY['platform_owner','vendor_auditor'];
  v_lim integer := greatest(1, least(coalesce(p_limit, 100), 200));
  v_res jsonb;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session');
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, v_roles, 'actions_read', p_tenant, NULL, v.second_factor_at, interval '12 hours');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  IF p_tenant IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.tenants_registry tr WHERE tr.id = p_tenant) THEN
    PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'actions_read', NULL, NULL, 'denied', 'tenant_not_found', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'tenant_not_found');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
    RETURN v_res;
  END IF;
  v_res := jsonb_build_object('ok', true, 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', q.id,
      'at', q.at,
      'actorName', q.actor_name,
      'actorRole', q.acting_role,
      'action', q.action,
      'tenantId', q.tenant_id,
      'tenantName', q.legal_name,
      'outcome', q.outcome,
      'reasonCode', q.reason_code,
      'about', public.vendor_action_about(nullif(q.object_id, q.tenant_id)),
      'clientIp', public._vendor_mask_ip(q.client_ip)
    ) ORDER BY q.at DESC, q.seq DESC)
    FROM (
      SELECT a.id, a.seq, a.at, vs.display_name AS actor_name, a.acting_role, a.action, a.tenant_id, t.legal_name, a.outcome, a.reason_code, a.client_ip, a.object_id
        FROM public.vendor_actions a
        LEFT JOIN public.tenants t ON t.id = a.tenant_id
        LEFT JOIN public.vendor_staff vs ON vs.id = a.staff_id
       WHERE (p_tenant IS NULL OR a.tenant_id = p_tenant)
         AND (p_from IS NULL OR a.at >= p_from)
         AND (p_to IS NULL OR a.at <= p_to)
         AND (p_role IS NULL OR a.acting_role = p_role)
         AND (p_outcome IS NULL OR a.outcome = p_outcome)
         AND (p_staff IS NULL OR a.staff_id = p_staff)
         -- a view of a console page is logged as <page>_read or console_<page>; a refusal is always listed
         AND (p_changes IS NOT TRUE OR a.outcome <> 'success' OR a.action !~ '(^console_|_read$)')
       ORDER BY a.at DESC, a.seq DESC
       LIMIT v_lim
    ) q
  ), '[]'::jsonb),
    -- for the choice of a person; who left stays, his rows do too
    'people', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name, 'left', s.state = 'exited') ORDER BY s.state = 'exited', s.display_name, s.id) FROM public.vendor_staff s), '[]'::jsonb));
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'actions_read', p_tenant, NULL, 'success', 'list', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_actions_list(text, text, uuid, timestamp with time zone, timestamp with time zone, integer, boolean, text, text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_actions_list(text, text, uuid, timestamp with time zone, timestamp with time zone, integer, boolean, text, text, uuid) TO clinic_vendor;
--> statement-breakpoint
DROP FUNCTION public.vendor_console_actions_export(text, text, uuid, timestamp with time zone, timestamp with time zone);
--> statement-breakpoint
CREATE FUNCTION public.vendor_console_actions_export(p_token text, p_ip text, p_tenant uuid DEFAULT NULL::uuid, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_role text DEFAULT NULL::text, p_outcome text DEFAULT NULL::text, p_staff uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner','vendor_auditor'];
  v_now timestamptz;
  v_recent integer;
  v_count integer;
  v_rows jsonb;
  v_res jsonb;
  v_tenant_exists boolean := false;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'vendor_actions_export', p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF p_tenant IS NOT NULL THEN
    SELECT EXISTS (SELECT 1 FROM public.tenants_registry tr WHERE tr.id = p_tenant) INTO v_tenant_exists;
  END IF;
  IF p_from IS NOT NULL AND p_to IS NOT NULL AND p_from > p_to THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_actions_export', CASE WHEN v_tenant_exists THEN p_tenant ELSE NULL END, NULL, 'denied', 'invalid_range', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'invalid_range');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  IF p_tenant IS NOT NULL AND NOT v_tenant_exists THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_actions_export', NULL, NULL, 'denied', 'tenant_not_found', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'tenant_not_found');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('vendor_actions_export:' || w.account_id::text, 0));
  v_now := clock_timestamp();
  SELECT count(*) INTO v_recent
    FROM public.vendor_actions a
   WHERE a.account_id = w.account_id
     AND a.action = 'vendor_actions_export'
     AND a.outcome = 'success'
     AND a.at > v_now - interval '5 minutes';
  IF v_recent >= 5 THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_actions_export', p_tenant, NULL, 'denied', 'rate_limited', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_RATE_LIMITED', 'reason', 'rate_limited');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  WITH slice AS (
    SELECT a.id, a.seq, a.at, vs.display_name AS actor_name, a.acting_role, a.action, a.tenant_id, t.legal_name, a.outcome, a.reason_code, a.client_ip, a.object_id
      FROM public.vendor_actions a
      LEFT JOIN public.tenants t ON t.id = a.tenant_id
      LEFT JOIN public.vendor_staff vs ON vs.id = a.staff_id
     WHERE (p_tenant IS NULL OR a.tenant_id = p_tenant)
       AND (p_from IS NULL OR a.at >= p_from)
       AND (p_to IS NULL OR a.at <= p_to)
       AND (p_role IS NULL OR a.acting_role = p_role)
       AND (p_outcome IS NULL OR a.outcome = p_outcome)
       AND (p_staff IS NULL OR a.staff_id = p_staff)
     ORDER BY a.at DESC, a.seq DESC
     LIMIT 10001
  )
  SELECT count(*)::int,
         CASE WHEN count(*) > 10000 THEN '[]'::jsonb
              ELSE coalesce(jsonb_agg(jsonb_build_object(
                'id', s.id,
                'at', s.at,
                'actorName', s.actor_name,
                'actorRole', s.acting_role,
                'action', s.action,
                'tenantId', s.tenant_id,
                'tenantName', s.legal_name,
                'outcome', s.outcome,
                'reasonCode', s.reason_code,
                'about', public.vendor_action_about(nullif(s.object_id, s.tenant_id)),
                'clientIp', public._vendor_mask_ip(s.client_ip)
              ) ORDER BY s.at DESC, s.seq DESC), '[]'::jsonb)
         END
    INTO v_count, v_rows
    FROM slice s;
  IF v_count > 10000 THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_actions_export', p_tenant, NULL, 'denied', 'row_limit_exceeded', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_LIMIT_EXCEEDED', 'reason', 'row_limit_exceeded', 'count', v_count, 'max', 10000);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_actions_export', p_tenant, NULL, 'success', 'exported', p_ip);
  v_res := jsonb_build_object('ok', true, 'count', v_count, 'rows', v_rows);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_actions_export(text, text, uuid, timestamp with time zone, timestamp with time zone, text, text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_actions_export(text, text, uuid, timestamp with time zone, timestamp with time zone, text, text, uuid) TO clinic_vendor;
