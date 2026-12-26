-- 0479_console_seen: e_access
-- Outside review 047-vendor-03 (REVIEW-e-access.md). Expand-only: two new functions in front of vendor_console_checklist_set (0051) and
-- vendor_console_api_human (0431), which stay for the version of the app that still runs. Two people of our team on one clinic: a page drawn before
-- the colleague's change took that change back without a word. p_seen is the time of the last change the page showed; another one is refused, unless
-- the row already says what is asked (the first answer was lost): then it is answered ok and nothing is written again.
CREATE FUNCTION public.vendor_console_checklist_set_seen(p_token text, p_ip text, p_tenant uuid, p_branch uuid, p_item text,
                                                         p_status text, p_note text, p_owner uuid, p_seen timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['onboarding','platform_owner'];
  v_moved uuid;
  v_same boolean;
  v_res jsonb;
BEGIN
  IF public.vendor_session_valid(p_token) AND p_tenant IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'checklist_set', p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT c.id, (c.status, c.note, c.owner_staff) IS NOT DISTINCT FROM (p_status, nullif(btrim(coalesce(p_note, '')), ''), p_owner) INTO v_moved, v_same
    FROM public.onboarding_checklist_items c
   WHERE c.tenant_id = p_tenant AND c.branch_id IS NOT DISTINCT FROM p_branch AND c.item = p_item AND c.updated_at IS DISTINCT FROM p_seen;
  IF v_same THEN
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', true, 'id', v_moved);
  END IF;
  IF v_moved IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'checklist_set', p_tenant, v_moved, 'denied', 'item_moved', p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'item_moved');
  END IF;
  v_res := public.vendor_console_checklist_set(p_token, p_ip, p_tenant, p_branch, p_item, p_status, p_note, p_owner);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_checklist_set_seen(text, text, uuid, uuid, text, text, text, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_checklist_set_seen(text, text, uuid, uuid, text, text, text, uuid, timestamptz) TO clinic_vendor;--> statement-breakpoint
CREATE FUNCTION public.vendor_console_api_human_seen(p_token text, p_ip text, p_tenant uuid, p_hosts text[], p_slot integer, p_seen timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner','onboarding','support'];
  v_hosts text[] := coalesce(p_hosts, '{}');
  v_action text := CASE WHEN cardinality(v_hosts) = 0 THEN 'api_human_off' ELSE 'api_human_ready' END;
  a public.public_api_access;
  v_same boolean;
  v_res jsonb;
BEGIN
  IF public.vendor_session_valid(p_token) AND p_tenant IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, v_action, p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO a FROM public.public_api_access x WHERE x.tenant_id = p_tenant;
  -- no row: nothing noted, or closed in the meantime
  v_same := (coalesce(a.human_hosts, '{}'), a.human_slot) IS NOT DISTINCT FROM (v_hosts, CASE WHEN cardinality(v_hosts) > 0 THEN p_slot END);
  -- a clinic that is not there is said by the function itself
  IF a.human_at IS DISTINCT FROM p_seen AND EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = p_tenant) THEN
    IF v_same THEN
      PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
      RETURN jsonb_build_object('ok', true);
    END IF;
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, p_tenant, NULL, 'denied', 'human_moved', p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'human_moved');
  END IF;
  v_res := public.vendor_console_api_human(p_token, p_ip, p_tenant, p_hosts, p_slot);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_api_human_seen(text, text, uuid, text[], integer, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_api_human_seen(text, text, uuid, text[], integer, timestamptz) TO clinic_vendor;
