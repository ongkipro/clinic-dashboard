-- 0440_domain_list_refusal: h-routing
-- The list of own domains leaves by the two exits every console reader has: the guard's refusal and the re-check, which also refuses a role that does not
-- hold it and records that refusal (tests/rls/vendor-authority.test.ts). Body of 0426, nothing else changed; owner and rights stay.
CREATE OR REPLACE FUNCTION public.vendor_console_domain_list(p_token text, p_ip text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner','onboarding','support'];
  v_res jsonb;
BEGIN
  SELECT * INTO w FROM public.vendor_console_guard(p_token, p_ip, 'console_domain_list');
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  -- another role is refused by the re-check below, which gives nothing of this back
  v_res := jsonb_build_object('ok', true,
    'slots', (SELECT count(DISTINCT h.domain) FROM public.site_hostnames h WHERE h.kind = 'own' AND h.turnstile_slot IS NOT NULL AND (h.state <> 'removed' OR public.site_domain_leftover(h))),
    'names', (SELECT count(*) FROM public.site_hostnames h WHERE h.kind = 'own' AND h.provider_id IS NOT NULL AND h.provider_deleted_at IS NULL),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', h.id, 'tenant_id', h.tenant_id, 'clinic', t.legal_name, 'name', h.name, 'domain', h.domain, 'state', h.state, 'reason', h.reason,
               'main', h.is_main, 'was_active', h.activated_at IS NOT NULL, 'since', h.state_since, 'deadline', h.deadline_at, 'created_at', h.created_at, 'next_check', h.next_check_at,
               'probe_ok_at', h.probe_ok_at, 'provider', h.provider_status, 'ssl', h.provider_ssl_status, 'provider_error', h.provider_error, 'slot', h.turnstile_slot, 'turnstile_ok', h.turnstile_ok_at IS NOT NULL,
               'hand_scope', h.hand_scope, 'hand_by', a.display_name, 'hand_at', h.hand_at, 'hand_ok_by', b.display_name, 'hand_ok_at', h.hand_ok_at, 'mine', h.hand_by = w.staff_id,
               'step', public.site_domain_step(h), 'stop_note', h.stop_note)
             ORDER BY public.site_domain_step(h) IS NULL, h.state = 'removed', h.state_since, h.id)
      FROM public.site_hostnames h JOIN public.tenants t ON t.id = h.tenant_id
      LEFT JOIN public.vendor_staff a ON a.id = h.hand_by LEFT JOIN public.vendor_staff b ON b.id = h.hand_ok_by
     WHERE h.kind = 'own' AND (h.state <> 'removed' OR public.site_domain_leftover(h) OR h.removed_at > clock_timestamp() - interval '30 days')), '[]'::jsonb));
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$$;
