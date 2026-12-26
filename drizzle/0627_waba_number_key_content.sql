-- 0627_waba_number_key_content: rreviewdtwo
-- Outside review of 25 Dec 2026 (d 049): "Tambah Nomor" in the console. vendor_console_waba_save on 0466, one step changed: the replay of a number compares what was sent.
-- Same signature, no table changes: the code before this file works on.
CREATE OR REPLACE FUNCTION public.vendor_console_waba_save(p_token text, p_ip text, p_tenant uuid, p_step text, p_key text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  a public.waba_accounts;
  n public.wa_numbers;
  v_roles text[] := CASE WHEN p_step = 'check' THEN ARRAY['platform_owner','onboarding','support'] ELSE ARRAY['platform_owner','onboarding'] END;
  v_action text := 'waba_' || CASE WHEN p_step IN ('connect','number','check','end') THEN p_step ELSE 'check' END;
  v_state text;
  v_why text;
  v_now timestamptz;
  v_branch uuid;
  v_live integer;
  v_id uuid;
  v_k text;
  v_v jsonb;
  v_at text;
  v_replay boolean := false;
  v_res jsonb;
BEGIN
  IF public.vendor_session_valid(p_token) AND p_tenant IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, v_action, p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  v_state := (SELECT r.lifecycle_state FROM public.tenants_registry r JOIN public.tenants t ON t.id = r.id WHERE r.id = p_tenant);
  SELECT * INTO a FROM public.waba_accounts x WHERE x.tenant_id = p_tenant AND x.state <> 'revoked' FOR UPDATE;
  v_id := a.id;
  v_why := CASE WHEN v_state IS NULL THEN 'not_found'
    WHEN p_step IS NULL OR p_step NOT IN ('connect','number','check','end') OR jsonb_typeof(p) IS DISTINCT FROM 'object'
      OR p_step IN ('connect','number') AND coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN 'invalid_input'
    -- the end of a link needs no call to Meta: it stays possible everywhere
    WHEN p_step <> 'end' AND NOT public.waba_mock_allowed() THEN 'waba_live_missing'
    WHEN p_step <> 'end' AND v_state NOT IN ('onboarding','live') THEN 'waba_clinic_state'
    WHEN p_step = 'connect' AND a.id IS NOT NULL AND a.command_key <> p_key THEN 'waba_exists'
    WHEN p_step <> 'connect' AND a.id IS NULL THEN 'waba_none' END;
  IF v_why IS NULL THEN
    v_now := clock_timestamp();
    BEGIN
      IF p_step = 'connect' AND a.id IS NOT NULL THEN
        v_replay := true;
      ELSIF p_step = 'connect' THEN
        IF jsonb_typeof(p -> 'granted_scopes') IS DISTINCT FROM 'array' OR jsonb_typeof(p -> 'app_subscribed') IS DISTINCT FROM 'boolean'
           OR p - 'encrypted_token' - 'dek_ref' - 'token_kind' - 'granted_scopes' - 'meta_waba_id' - 'meta_business_id' - 'business_verification_status' - 'portfolio_messaging_limit' - 'app_subscribed' <> '{}'::jsonb THEN
          RAISE EXCEPTION 'fields' USING ERRCODE = 'check_violation';
        END IF;
        INSERT INTO public.waba_accounts (tenant_id, state, onboarding_channel, meta_waba_id, meta_business_id, business_verification_status, portfolio_messaging_limit, app_subscribed, started_as, started_at, command_key)
        VALUES (p_tenant, CASE WHEN (p ->> 'app_subscribed')::boolean THEN 'app_subscribed' ELSE 'token_exchanged' END, 'cloud_api', p ->> 'meta_waba_id', p ->> 'meta_business_id', p ->> 'business_verification_status',
                (p ->> 'portfolio_messaging_limit')::integer, (p ->> 'app_subscribed')::boolean, 'vendor', v_now, p_key) RETURNING id INTO v_id;
        INSERT INTO public.token_vault (tenant_id, waba_id, token_kind, granted_scopes, encrypted_token, dek_ref, created_at)
        VALUES (p_tenant, v_id, p ->> 'token_kind', ARRAY(SELECT jsonb_array_elements_text(p -> 'granted_scopes')), p ->> 'encrypted_token', p ->> 'dek_ref', v_now);
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
        VALUES (p_tenant, NULL, 'WabaConnected', 'waba_account', v_id, NULL, NULL, v_now, jsonb_build_object('waba_id', v_id));
      ELSIF p_step = 'number' THEN
        SELECT * INTO n FROM public.wa_numbers x WHERE x.tenant_id = p_tenant AND x.command_key = p_key;
        IF n.id IS NOT NULL THEN
          v_replay := true;
          -- the same press again; another number, branch or way of use under its key is refused, not answered as done
          IF (n.phone_number, n.phone_number_id, n.branch_id, n.is_coexistence)
             IS DISTINCT FROM (p ->> 'phone_number', p ->> 'phone_number_id', (p ->> 'branch_id')::uuid, (p ->> 'is_coexistence')::boolean) THEN
            v_why := 'key_reused';
          END IF;
        ELSE
          IF p - 'branch_id' - 'phone_number' - 'phone_number_id' - 'is_coexistence' - 'registration_pin_enc' - 'pin_dek_ref' <> '{}'::jsonb OR jsonb_typeof(p -> 'is_coexistence') IS DISTINCT FROM 'boolean' THEN
            RAISE EXCEPTION 'fields' USING ERRCODE = 'check_violation';
          END IF;
          v_branch := (p ->> 'branch_id')::uuid;
          v_live := (SELECT count(*) FROM public.wa_numbers x WHERE x.tenant_id = p_tenant AND x.waba_id = a.id AND x.state <> 'revoked');
          v_why := CASE WHEN v_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = v_branch) THEN 'not_found'
            WHEN a.state IN ('signup_started','token_exchanged') THEN 'waba_not_ready'
            WHEN a.business_verification_status <> 'verified' AND v_live >= 2 THEN 'waba_verify_first' WHEN v_live >= 20 THEN 'waba_number_cap' END;
          IF v_why IS NULL THEN
            INSERT INTO public.wa_numbers (tenant_id, waba_id, branch_id, phone_number, phone_number_id, display_name, is_coexistence, registration_pin_enc, pin_dek_ref, added_as, added_at, updated_at, command_key)
            VALUES (p_tenant, a.id, v_branch, p ->> 'phone_number', p ->> 'phone_number_id', public.waba_brand(p_tenant) || coalesce(' – ' || (SELECT b.name FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = v_branch), ''),
                    (p ->> 'is_coexistence')::boolean, p ->> 'registration_pin_enc', p ->> 'pin_dek_ref', 'vendor', v_now, v_now, p_key) RETURNING * INTO n;
          END IF;
        END IF;
        v_id := n.id;
      ELSIF p_step = 'check' THEN
        IF p - 'business_verification_status' - 'portfolio_messaging_limit' - 'numbers' <> '{}'::jsonb OR jsonb_typeof(coalesce(p -> 'numbers', '{}'::jsonb)) IS DISTINCT FROM 'object' THEN
          RAISE EXCEPTION 'fields' USING ERRCODE = 'check_violation';
        END IF;
        UPDATE public.waba_accounts SET business_verification_status = coalesce(p ->> 'business_verification_status', business_verification_status),
               portfolio_messaging_limit = coalesce((p ->> 'portfolio_messaging_limit')::integer, portfolio_messaging_limit), updated_at = v_now WHERE tenant_id = p_tenant AND id = a.id;
        FOR v_k, v_v IN SELECT * FROM jsonb_each(coalesce(p -> 'numbers', '{}'::jsonb)) LOOP
          SELECT * INTO n FROM public.wa_numbers x WHERE x.tenant_id = p_tenant AND x.waba_id = a.id AND x.phone_number_id = v_k AND x.state <> 'revoked' FOR UPDATE;
          CONTINUE WHEN n.id IS NULL;
          UPDATE public.wa_numbers SET registered_at = coalesce(registered_at, v_now), updated_at = v_now,
                 display_name_status = coalesce(v_v ->> 'display_name_status', display_name_status), quality_rating = coalesce(v_v ->> 'quality_rating', quality_rating),
                 state = public.wa_number_next_state(CASE WHEN n.registered_at IS NULL THEN 'number_registered' ELSE state END, coalesce(v_v ->> 'display_name_status', display_name_status), coalesce(v_v ->> 'quality_rating', quality_rating))
           WHERE tenant_id = p_tenant AND id = n.id;
          IF n.registered_at IS NULL THEN
            INSERT INTO public.waba_routes (phone_number_id, meta_waba_id, tenant_id, waba_id, wa_number_id, branch_id, created_at) VALUES (n.phone_number_id, a.meta_waba_id, p_tenant, a.id, n.id, n.branch_id, v_now);
            INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
            VALUES (p_tenant, n.branch_id, 'WabaNumberRegistered', 'wa_number', n.id, NULL, NULL, v_now, jsonb_build_object('wa_number_id', n.id, 'waba_id', a.id));
          END IF;
        END LOOP;
      ELSE
        IF length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 300 OR p - 'reason' <> '{}'::jsonb THEN
          RAISE EXCEPTION 'reason' USING ERRCODE = 'check_violation';
        END IF;
        UPDATE public.waba_accounts SET end_note = btrim(p ->> 'reason') WHERE tenant_id = p_tenant AND id = a.id;
        PERFORM public.waba_revoke_do(p_tenant, a.id, 'vendor_ended', NULL, NULL, v_now);
      END IF;
      IF v_why IS NULL AND p_step IN ('number','check') THEN
        UPDATE public.waba_accounts SET state = public.waba_derive_state(tenant_id, id), updated_at = v_now,
               previous_state = CASE WHEN state = 'verification_required' AND business_verification_status = 'verified' THEN NULL ELSE previous_state END WHERE tenant_id = p_tenant AND id = a.id;
      END IF;
    EXCEPTION WHEN check_violation OR not_null_violation OR invalid_text_representation OR numeric_value_out_of_range THEN
      v_why := 'invalid_input';
      v_id := a.id;
    WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_at = CONSTRAINT_NAME;
      v_why := CASE WHEN p_step = 'connect' THEN 'waba_taken' WHEN v_at IN ('wa_numbers_branch_live','wa_numbers_brand_live') THEN 'waba_branch_taken' ELSE 'waba_number_taken' END;
      v_id := a.id;
    END;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, p_tenant, v_id, CASE WHEN v_why IS NULL THEN 'success' ELSE 'denied' END, coalesce(v_why, CASE WHEN v_replay THEN 'replayed' END), p_ip);
  v_res := CASE WHEN v_why IS NULL THEN jsonb_build_object('ok', true, 'replayed', v_replay)
      || CASE WHEN p_step = 'number' THEN jsonb_build_object('phone_number_id', n.phone_number_id, 'pending', n.state = 'number_pending_registration') ELSE '{}'::jsonb END
    ELSE jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END) END;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;
