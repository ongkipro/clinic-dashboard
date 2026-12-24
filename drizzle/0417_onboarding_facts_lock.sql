-- 0417_onboarding_facts_lock: v-clinics
-- Why: the read locked the clinic's KlinikMu permission and then the audit entry; a status change takes them the other way round (tests/db/lock-order.test.ts).
-- Same answer, same grants.
CREATE OR REPLACE FUNCTION public.vendor_console_onboarding_facts(p_token text, p_ip text, p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v record;
  g record;
  v_roles text[] := ARRAY['onboarding','platform_owner'];
  v_why text;
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
  v_res jsonb;
BEGIN
  -- staff_access before anything that can log or lock the tenant's rows, as vendor_console_checklist_set does (0307): tenant_lifecycle_apply_request
  -- asks for the same rows.
  IF public.vendor_session_valid(p_token) AND p_tenant IS NOT NULL AND EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  END IF;
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session');
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, v_roles, 'onboarding_facts_read', p_tenant, p_tenant, v.second_factor_at, interval '12 hours');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  v_why := CASE WHEN p_tenant IS NULL OR NOT EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant) THEN 'not_found'
    WHEN NOT EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant AND lifecycle_state = 'onboarding') THEN 'not_onboarding'
    WHEN NOT public.onboarding_grant_active(p_tenant) THEN 'grant_not_active' END;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'onboarding_facts_read', p_tenant, NULL, 'denied', v_why, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' ELSE 'ERR_FORBIDDEN' END, 'reason', v_why);
  END IF;
  v_res := jsonb_build_object('ok', true,
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'address', length(btrim(coalesce(b.address, ''))) > 0,
                              'open_days', (SELECT count(DISTINCT h.weekday) FROM public.branch_hours h WHERE h.tenant_id = b.tenant_id AND h.branch_id = b.id),
                              'rooms', (SELECT count(*) FROM public.rooms r WHERE r.tenant_id = b.tenant_id AND r.branch_id = b.id AND r.is_active)) ORDER BY b.code)
                            FROM public.branches b WHERE b.tenant_id = p_tenant), '[]'::jsonb),
    'services', (SELECT count(*) FROM public.catalog_versions x JOIN public.catalog_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
                  WHERE x.tenant_id = p_tenant AND x.state = 'active' AND i.kind = 'service'),
    'services_no_price', (SELECT count(*) FROM public.catalog_versions x JOIN public.catalog_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
                           WHERE x.tenant_id = p_tenant AND x.state = 'active' AND i.kind = 'service' AND x.normal_price = 0),
    'services_no_staff', (SELECT count(*) FROM public.catalog_versions x JOIN public.catalog_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
                           WHERE x.tenant_id = p_tenant AND x.state = 'active' AND i.kind = 'service'
                             AND NOT EXISTS (SELECT 1 FROM public.service_staff_eligibility e WHERE e.tenant_id = x.tenant_id AND e.version_id = x.id)),
    'staff', (SELECT count(*) FROM public.staff s WHERE s.tenant_id = p_tenant),
    'credentials_waiting', (SELECT count(*) FROM public.staff_credentials c WHERE c.tenant_id = p_tenant AND c.state = 'pending'),
    'credentials_ok', (SELECT count(*) FROM public.staff_credentials c WHERE c.tenant_id = p_tenant AND c.state = 'verified' AND c.ended_at IS NULL AND (c.expires_on IS NULL OR c.expires_on >= v_today)),
    'tax_set', EXISTS (SELECT 1 FROM public.tax_profile_changes t WHERE t.tenant_id = p_tenant),
    'payment_methods_set', EXISTS (SELECT 1 FROM public.setting_versions t WHERE t.tenant_id = p_tenant AND t.key = 'SET-14' AND t.branch_id IS NULL AND t.state IN ('active','superseded')),
    'whatsapp', public.vendor_service_connected(p_tenant, 'whatsapp'), 'satusehat', public.vendor_service_connected(p_tenant, 'satusehat'),
    'papers', coalesce((SELECT jsonb_object_agg(z.key, coalesce((SELECT CASE WHEN public.evidence_item_open(e.id) THEN 'approved' ELSE e.state END FROM public.evidence_items e
                                                                   WHERE e.tenant_id = p_tenant AND e.obligation_key = z.key), 'missing'))
                          FROM public.compliance_obligations z
                         WHERE z.scope = 'tenant' AND (z.key = 'processor_agreement_signed' OR z.key IN (SELECT f.obligation_key FROM public.feature_gates f WHERE f.key = 'clinical_go_live'))), '{}'::jsonb));
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'onboarding_facts_read', p_tenant, NULL, 'success', 'read', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$$;
