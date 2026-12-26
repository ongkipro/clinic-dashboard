-- 0456_domain_confirm_shown: e_access
-- Outside review 001-access-01 (REVIEW-e-access.md). Body of 0426; owner and rights stay. New: the second person confirms the scope that the
-- screen showed; a note taken back and written again with another scope in the meantime is refused.
CREATE OR REPLACE FUNCTION public.vendor_console_domain_step(p_token text, p_ip text, p_id uuid, p_step text, p_scope text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  h public.site_hostnames;
  v_roles text[] := CASE WHEN p_step = 'stop' THEN ARRAY['platform_owner','support'] ELSE ARRAY['platform_owner','onboarding','support'] END;
  v_action text := 'domain_' || CASE WHEN p_step IN ('record','confirm','undo','retry','clean','stop') THEN p_step ELSE 'retry' END;
  v_tenant uuid := (SELECT x.tenant_id FROM public.site_hostnames x WHERE x.id = p_id AND x.kind = 'own');
  v_why text;
  v_now timestamptz;
  v_res jsonb;
BEGIN
  IF public.vendor_session_valid(p_token) AND v_tenant IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, v_action, v_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO h FROM public.site_hostnames x WHERE x.id = p_id AND x.kind = 'own' FOR UPDATE;
  v_now := clock_timestamp();
  v_why := CASE
    WHEN h.id IS NULL THEN 'not_found'
    WHEN p_step IS NULL OR p_step NOT IN ('record','confirm','undo','retry','clean','stop') OR p_step = 'record' AND (p_scope IS NULL OR p_scope NOT IN ('all','turnstile'))
      OR p_step = 'stop' AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN 'invalid_input'
    WHEN p_step = 'record' AND (h.state <> 'checking' OR h.hand_by IS NOT NULL AND h.hand_ok_by IS NULL OR h.turnstile_ok_at IS NOT NULL AND h.provider_id IS NOT NULL) THEN 'domain_moved'
    WHEN p_step IN ('confirm','undo') AND (h.state <> 'checking' OR h.hand_by IS NULL OR h.hand_ok_by IS NOT NULL) THEN 'domain_moved'
    WHEN p_step = 'confirm' AND p_scope IS DISTINCT FROM h.hand_scope THEN 'domain_moved'
    WHEN p_step = 'confirm' AND h.hand_by = w.staff_id THEN 'domain_same_person'
    WHEN p_step = 'retry' AND h.state = 'removed' AND NOT public.site_domain_leftover(h) THEN 'domain_moved'
    WHEN p_step = 'clean' AND public.site_domain_step(h) IS DISTINCT FROM 'clean' THEN 'domain_moved'
    WHEN p_step = 'stop' AND h.state = 'removed' THEN 'domain_moved' END;
  IF v_why IS NULL THEN
    CASE p_step
      WHEN 'record' THEN
        UPDATE public.site_hostnames SET hand_scope = p_scope, hand_by = w.staff_id, hand_at = v_now, hand_ok_by = NULL, hand_ok_at = NULL WHERE id = h.id;
      WHEN 'undo' THEN
        UPDATE public.site_hostnames SET hand_scope = NULL, hand_by = NULL, hand_at = NULL WHERE id = h.id;
      WHEN 'confirm' THEN
        UPDATE public.site_hostnames SET hand_ok_by = w.staff_id, hand_ok_at = v_now, next_check_at = v_now,
               provider_id = CASE WHEN h.hand_scope = 'all' THEN coalesce(h.provider_id, 'hand') ELSE h.provider_id END,
               provider_status = CASE WHEN h.hand_scope = 'all' THEN 'active' ELSE h.provider_status END,
               provider_ssl_status = CASE WHEN h.hand_scope = 'all' THEN 'active' ELSE h.provider_ssl_status END,
               provider_checked_at = CASE WHEN h.hand_scope = 'all' THEN v_now ELSE h.provider_checked_at END,
               provider_error = CASE WHEN h.hand_scope = 'all' THEN NULL ELSE h.provider_error END WHERE id = h.id;
        -- the widget knows the domain, so its other name needs no second step there
        UPDATE public.site_hostnames SET turnstile_ok_at = v_now, next_check_at = CASE WHEN state = 'checking' THEN v_now ELSE next_check_at END
         WHERE kind = 'own' AND tenant_id = h.tenant_id AND domain = h.domain AND state <> 'removed' AND proof_seen_at IS NOT NULL AND turnstile_ok_at IS NULL;
      WHEN 'retry' THEN
        UPDATE public.site_hostnames SET next_check_at = v_now, provider_checked_at = NULL, provider_error = NULL,
               state = CASE WHEN h.state = 'failed' AND h.activated_at IS NULL THEN 'checking' ELSE h.state END,
               state_since = CASE WHEN h.state = 'failed' AND h.activated_at IS NULL THEN v_now ELSE h.state_since END,
               deadline_at = CASE WHEN h.state = 'failed' AND h.activated_at IS NULL THEN v_now + interval '7 days' ELSE h.deadline_at END WHERE id = h.id;
      WHEN 'clean' THEN
        UPDATE public.site_hostnames SET cleaned_at = v_now, provider_deleted_at = CASE WHEN provider_id IS NOT NULL THEN coalesce(provider_deleted_at, v_now) END, next_check_at = NULL WHERE id = h.id;
      WHEN 'stop' THEN
        UPDATE public.site_hostnames SET stop_note = btrim(p_reason) WHERE id = h.id;
        PERFORM public.site_domain_end(h.id, 'stopped', NULL);
        PERFORM public.notification_settle(h.tenant_id, h.id, '{site_domain_broken,site_domain_failed}', true);
        PERFORM public.site_domain_tell(h.tenant_id, h.id, 'site_domain_ended');
    END CASE;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, h.tenant_id, h.id, CASE WHEN v_why IS NULL THEN 'success' ELSE 'denied' END, v_why, p_ip);
  v_res := CASE WHEN v_why IS NULL THEN jsonb_build_object('ok', true)
    ELSE jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT'
                            WHEN 'domain_same_person' THEN 'ERR_FORBIDDEN' ELSE 'ERR_VERSION_CONFLICT' END) END;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;
