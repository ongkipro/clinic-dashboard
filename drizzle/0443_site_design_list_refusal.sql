-- 0443_site_design_list_refusal: n_prove
-- The list of custom designs leaves by the two exits every console reader has (as 0440): the guard's refusal and the re-check, which also refuses a role that does
-- not hold it and records that refusal (tests/rls/vendor-authority.test.ts). Body of 0429, nothing else changed; owner and rights stay.
CREATE OR REPLACE FUNCTION public.vendor_console_site_design_list(p_token text, p_ip text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner'];
  v_res jsonb;
BEGIN
  SELECT * INTO w FROM public.vendor_console_guard(p_token, p_ip, 'console_site_design_list');
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  -- another role is refused by the re-check below, which gives nothing of this back
  v_res := jsonb_build_object('ok', true,
    'clinics', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', t.legal_name, 'slug', s.slug, 'published', s.state = 'published' AND r.lifecycle_state = 'live',
                 'flag', coalesce(tf.enabled, false)) ORDER BY t.legal_name, r.id)
               FROM public.tenants_registry r JOIN public.tenants t ON t.id = r.id JOIN public.public_sites s ON s.tenant_id = r.id
               LEFT JOIN public.tenant_feature_flags tf ON tf.tenant_id = r.id AND tf.flag_key = 'site_custom_design'
              WHERE tf.enabled OR EXISTS (SELECT 1 FROM public.tenant_site_designs d WHERE d.tenant_id = r.id)), '[]'::jsonb),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'tenant_id', d.tenant_id, 'design', d.design_key, 'contract', d.contract, 'state', d.state,
                 'created_by', c.display_name, 'created_at', d.created_at, 'opened_at', d.opened_at, 'activated_by', a.display_name, 'activated_at', d.activated_at,
                 'decision', d.decision_ref, 'reason', d.reason, 'ended_by', e.display_name, 'ended_by_clinic', d.ended_by_clinic IS NOT NULL, 'ended_at', d.ended_at, 'end_reason', d.end_reason)
                 ORDER BY d.created_at DESC, d.id DESC)
               FROM public.tenant_site_designs d JOIN public.vendor_staff c ON c.id = d.created_by
               LEFT JOIN public.vendor_staff a ON a.id = d.activated_by LEFT JOIN public.vendor_staff e ON e.id = d.ended_by_vendor), '[]'::jsonb));
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$$;
