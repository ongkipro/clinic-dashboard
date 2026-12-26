-- 0469_site_domain_last_repairs: h_check_routing
-- Outside review of 0445 (REVIEW-h-check-routing.md, packet 4). REVIEW_REQUIRED (tenancy). Bodies of 0445, 0426 and 0456; owner and rights stay. Changed:
-- set_main, observe: the latest wish for the main address wins (main_asked_at); an older one no longer takes it back after a fault.
-- due, observe, worker: a validation that Cloudflare gave up starts again once an hour while the clinic's record is right (provider_restarted_at);
--   a call that Cloudflare refused is repeated after an hour (a removed name: after a day), not in every round.
-- observe: our own outage fails no setup and writes no reason; the whole seven days are left after a wait for KlinikMu; a late refusal does not count
--   against a hostname that two people made by hand, and a removed one of that kind is not looked at again.
-- step, vendor_console_domain_step: without a free Turnstile widget nobody can record or confirm that the domain is on one.
ALTER TABLE public.site_hostnames ADD COLUMN main_asked_at timestamptz, ADD COLUMN provider_restarted_at timestamptz;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.site_domain_set_main(p_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  h public.site_hostnames;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat'], NULL);
  IF p_id IS NOT NULL THEN
    SELECT * INTO h FROM public.site_hostnames x WHERE x.tenant_id = a.tenant_id AND x.id = p_id AND x.kind = 'own' AND x.state <> 'removed';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: domain' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  UPDATE public.site_hostnames SET wanted_main = CASE WHEN h.id IS NULL OR h.state = 'active' THEN false ELSE is_main END, is_main = CASE WHEN h.id IS NULL OR h.state = 'active' THEN false ELSE is_main END
   WHERE tenant_id = a.tenant_id AND kind = 'own' AND id IS DISTINCT FROM p_id AND (is_main OR wanted_main);
  UPDATE public.site_hostnames SET wanted_main = true, main_asked_at = clock_timestamp(), is_main = (state = 'active') WHERE tenant_id = a.tenant_id AND id = p_id;
  PERFORM public.audit_append('settings_change', 'site_domain', coalesce(p_id, a.tenant_id), 'success', CASE WHEN p_id IS NULL THEN 'site_domain_main_sub' ELSE 'site_domain_main_set' END);
  RETURN CASE WHEN h.id IS NULL THEN 'sub' WHEN h.state = 'active' THEN 'now' ELSE 'later' END;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.site_domain_due(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_res jsonb;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: worker only' USING ERRCODE = '42501';
  END IF;
  WITH due AS (
    SELECT x.id FROM public.site_hostnames x WHERE x.next_check_at <= clock_timestamp() AND x.kind = 'own'
       -- what a removed name left at Cloudflare serves its next holder: that one takes it over, and deletes it at its own end
       AND NOT (x.state = 'removed' AND EXISTS (SELECT 1 FROM public.site_hostnames o WHERE o.kind = 'own' AND o.name = x.name AND o.state <> 'removed' AND o.proof_seen_at IS NOT NULL))
     ORDER BY x.next_check_at LIMIT least(greatest(p_limit, 1), 100) FOR UPDATE SKIP LOCKED
  ), taken AS (
    UPDATE public.site_hostnames x SET next_check_at = clock_timestamp() + interval '5 minutes' FROM due WHERE x.id = due.id
    RETURNING x.*
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'domain', t.domain, 'state', t.state, 'proof', t.proof, 'provider_id', t.provider_id,
           'provider_due', t.state IN ('checking','failed') AND (t.provider_error IS NULL OR t.provider_error NOT LIKE 'refused%' OR t.provider_checked_at < clock_timestamp() - interval '1 hour') OR t.provider_checked_at IS NULL OR t.provider_checked_at < clock_timestamp() - interval '1 day',
           'asked', t.provider_checked_at IS NULL,
           'restart', t.provider_restarted_at IS NULL OR t.provider_restarted_at < clock_timestamp() - interval '1 hour') ORDER BY t.id), '[]'::jsonb) INTO v_res FROM taken t;
  RETURN v_res;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.site_domain_observe(p_id uuid, p_facts jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  h public.site_hostnames;
  v_tenant uuid;
  v_now timestamptz;
  v_reason text;
  v_ready boolean;
  v_probe boolean := (p_facts ->> 'probe')::boolean;
  v_slot integer;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: worker only' USING ERRCODE = '42501';
  END IF;
  SELECT x.tenant_id INTO v_tenant FROM public.site_hostnames x WHERE x.id = p_id AND x.kind = 'own';
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_tenant::text, 0));
  SELECT * INTO h FROM public.site_hostnames x WHERE x.id = p_id FOR UPDATE;
  v_now := clock_timestamp();

  IF p_facts ? 'provider' AND jsonb_typeof(p_facts -> 'provider') = 'object' THEN
    h.provider_id := p_facts -> 'provider' ->> 'id';
    h.provider_status := p_facts -> 'provider' ->> 'status';
    h.provider_ssl_status := p_facts -> 'provider' ->> 'ssl';
    h.provider_checked_at := v_now;
    h.provider_error := NULL;
    IF h.provider_status = 'gone' THEN -- the next round makes it again
      h.provider_id := NULL;
      h.provider_checked_at := NULL;
    ELSIF h.state <> 'removed' THEN -- this hostname is ours now: an earlier holder's end must not delete it
      UPDATE public.site_hostnames x SET provider_deleted_at = v_now, next_check_at = NULL
       WHERE x.kind = 'own' AND x.name = h.name AND x.id <> h.id AND x.state = 'removed' AND x.provider_id = h.provider_id AND x.provider_deleted_at IS NULL;
    END IF;
  ELSIF p_facts ? 'provider_error' AND h.provider_id IS DISTINCT FROM 'hand' THEN -- two people made it meanwhile: the worker's old answer does not count
    h.provider_error := left(p_facts ->> 'provider_error', 60);
    IF h.provider_error LIKE 'refused%' THEN -- a person must look; asked again after an hour, not in every round
      h.provider_checked_at := v_now;
    END IF;
  END IF;
  UPDATE public.site_hostnames SET provider_id = h.provider_id, provider_status = h.provider_status, provider_ssl_status = h.provider_ssl_status,
         provider_checked_at = h.provider_checked_at, provider_error = h.provider_error,
         provider_restarted_at = CASE WHEN (p_facts ->> 'restarted')::boolean THEN v_now ELSE provider_restarted_at END WHERE id = h.id;

  IF h.state = 'removed' THEN
    UPDATE public.site_hostnames SET provider_deleted_at = CASE WHEN (p_facts ->> 'deleted')::boolean THEN v_now ELSE provider_deleted_at END,
           next_check_at = CASE WHEN (p_facts ->> 'deleted')::boolean OR provider_id IS NULL OR provider_id = 'hand' OR provider_deleted_at IS NOT NULL THEN NULL
                               WHEN provider_error LIKE 'refused%' THEN v_now + interval '1 day' ELSE v_now + interval '1 hour' END WHERE id = h.id;
    RETURN 'removed';
  END IF;

  IF h.state = 'waiting' THEN
    IF p_facts ->> 'proof' = 'yes' THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('site_domain_slot', 0));
      v_slot := public.site_domain_slot(h.domain);
      BEGIN
        UPDATE public.site_hostnames SET proof_seen_at = v_now, turnstile_slot = v_slot, state = 'checking', reason = NULL, state_since = v_now,
               deadline_at = v_now + interval '7 days', next_check_at = v_now,
               -- a sibling name of the same domain is already on the widget
               turnstile_ok_at = (SELECT min(o.turnstile_ok_at) FROM public.site_hostnames o WHERE o.tenant_id = h.tenant_id AND o.domain = h.domain AND o.state <> 'removed') WHERE id = h.id;
        RETURN 'checking';
      EXCEPTION WHEN unique_violation THEN
        v_reason := 'name_taken';
      END;
    END IF;
    IF h.deadline_at <= v_now THEN
      PERFORM public.site_domain_end(h.id, 'timeout', NULL);
      PERFORM public.site_domain_tell(h.tenant_id, h.id, 'site_domain_ended');
      RETURN 'removed';
    END IF;
    UPDATE public.site_hostnames SET reason = coalesce(v_reason, CASE WHEN p_facts ->> 'proof' = 'error' THEN 'dns_error' ELSE 'txt_missing' END),
           next_check_at = v_now + CASE WHEN h.state_since > v_now - interval '2 hours' THEN interval '5 minutes' ELSE interval '1 hour' END WHERE id = h.id;
    RETURN 'waiting';
  END IF;

  IF h.state = 'checking' THEN
    IF h.turnstile_slot IS NULL THEN -- every widget was full: again as soon as one has room or KlinikMu made one more
      PERFORM pg_advisory_xact_lock(hashtextextended('site_domain_slot', 0));
      h.turnstile_slot := public.site_domain_slot(h.domain);
      UPDATE public.site_hostnames SET turnstile_slot = h.turnstile_slot WHERE id = h.id;
    END IF;
    v_reason := CASE
      WHEN p_facts -> 'provider' ->> 'status' = 'blocked' THEN 'blocked'
      WHEN p_facts ->> 'target' = 'error' THEN 'dns_error'
      WHEN p_facts ->> 'target' = 'no' THEN 'cname_wrong'
      WHEN p_facts -> 'provider' ->> 'reason' IN ('caa','dns_error','cname_wrong') THEN p_facts -> 'provider' ->> 'reason'
      WHEN p_facts -> 'provider' ->> 'status' = 'gone' THEN 'certificate'
      -- nobody created it yet (steps by hand), or Cloudflare refused our setting: KlinikMu must act
      WHEN h.provider_id IS NULL OR h.provider_error LIKE 'refused%' THEN 'turnstile'
      WHEN h.provider_status IS DISTINCT FROM 'active' OR h.provider_ssl_status IS DISTINCT FROM 'active' THEN 'certificate'
      WHEN h.turnstile_ok_at IS NULL OR h.turnstile_slot IS NULL THEN 'turnstile'
      WHEN v_probe IS FALSE THEN 'probe_failed' END;
    v_ready := v_reason IS NULL AND p_facts ->> 'target' = 'yes' AND v_probe IS TRUE;
    IF v_ready THEN
      IF h.wanted_main THEN
        UPDATE public.site_hostnames SET is_main = false, wanted_main = false WHERE tenant_id = h.tenant_id AND kind = 'own' AND id <> h.id
           AND (is_main OR wanted_main AND coalesce(main_asked_at, created_at) <= coalesce(h.main_asked_at, h.created_at));
      END IF;
      UPDATE public.site_hostnames SET state = 'active', reason = NULL, state_since = v_now, activated_at = v_now, probe_ok_at = v_now, probe_good = 1, probe_bad = 0,
             deadline_at = NULL, next_check_at = v_now + interval '5 minutes', is_main = h.wanted_main WHERE id = h.id;
      PERFORM public.notification_settle(h.tenant_id, h.id, '{site_domain_failed}', true);
      PERFORM public.site_domain_tell(h.tenant_id, h.id, 'site_domain_active');
      RETURN 'active';
    END IF;
    -- Waiting for KlinikMu never uses up the clinic's time, and a round without a probe (our own outage) judges nobody.
    IF v_reason = 'blocked' OR h.deadline_at <= v_now AND v_reason <> 'turnstile' AND v_probe IS NOT NULL THEN
      UPDATE public.site_hostnames SET state = 'failed', reason = CASE WHEN v_reason IN ('blocked','cname_wrong','caa','dns_error') THEN v_reason ELSE 'timeout' END, state_since = v_now, warned_at = NULL,
             deadline_at = v_now + interval '7 days', next_check_at = v_now + interval '1 hour' WHERE id = h.id;
      PERFORM public.site_domain_tell(h.tenant_id, h.id, 'site_domain_failed');
      RETURN 'failed';
    END IF;
    UPDATE public.site_hostnames SET reason = coalesce(v_reason, h.reason),
           deadline_at = CASE WHEN v_reason = 'turnstile' THEN greatest(h.deadline_at, v_now + interval '7 days') ELSE h.deadline_at END,
           next_check_at = v_now + CASE WHEN h.state_since > v_now - interval '2 hours' THEN interval '5 minutes' ELSE interval '30 minutes' END WHERE id = h.id;
    RETURN 'checking';
  END IF;

  IF h.state = 'active' THEN
    IF v_probe IS FALSE AND h.probe_bad >= 2 THEN -- three in a row
      UPDATE public.site_hostnames SET state = 'failed', state_since = v_now, is_main = false, probe_bad = h.probe_bad + 1, probe_good = 0, warned_at = NULL,
             reason = CASE WHEN h.provider_status = 'blocked' THEN 'blocked' WHEN p_facts ->> 'target' = 'no' THEN 'cname_wrong' WHEN p_facts ->> 'target' = 'error' THEN 'dns_error' ELSE 'probe_failed' END,
             deadline_at = v_now + interval '7 days', next_check_at = v_now + interval '5 minutes', provider_checked_at = NULL WHERE id = h.id;
      PERFORM public.site_domain_tell(h.tenant_id, h.id, 'site_domain_broken');
      RETURN 'failed';
    END IF;
    UPDATE public.site_hostnames SET probe_ok_at = CASE WHEN v_probe THEN v_now ELSE probe_ok_at END,
           probe_good = CASE WHEN v_probe THEN least(h.probe_good + 1, 1000) WHEN v_probe IS FALSE THEN 0 ELSE h.probe_good END,
           probe_bad = CASE WHEN v_probe THEN 0 WHEN v_probe IS FALSE THEN h.probe_bad + 1 ELSE h.probe_bad END, next_check_at = v_now + interval '5 minutes' WHERE id = h.id;
    RETURN 'active';
  END IF;

  -- failed
  IF h.activated_at IS NULL AND v_probe IS TRUE AND h.provider_status IS DISTINCT FROM 'blocked' THEN -- a setup that works after all goes on where it stood
    UPDATE public.site_hostnames SET state = 'checking', reason = 'certificate', state_since = v_now, deadline_at = v_now + interval '7 days', next_check_at = v_now WHERE id = h.id;
    RETURN 'checking';
  END IF;
  IF h.activated_at IS NOT NULL AND v_probe IS TRUE AND h.probe_good >= 5 AND h.provider_status = 'active' AND h.provider_ssl_status = 'active' THEN -- six in a row
    IF h.wanted_main THEN
      UPDATE public.site_hostnames SET is_main = false, wanted_main = false WHERE tenant_id = h.tenant_id AND kind = 'own' AND id <> h.id
         AND (is_main OR wanted_main AND coalesce(main_asked_at, created_at) <= coalesce(h.main_asked_at, h.created_at)); -- a later wish stays
    END IF;
    UPDATE public.site_hostnames SET state = 'active', reason = NULL, state_since = v_now, probe_ok_at = v_now, probe_good = h.probe_good + 1, probe_bad = 0, deadline_at = NULL,
           warned_at = NULL, next_check_at = v_now + interval '5 minutes', is_main = h.wanted_main WHERE id = h.id;
    PERFORM public.notification_settle(h.tenant_id, h.id, '{site_domain_broken}', true);
    PERFORM public.site_domain_tell(h.tenant_id, h.id, 'site_domain_active');
    RETURN 'active';
  END IF;
  IF h.deadline_at <= v_now AND v_probe IS FALSE THEN
    PERFORM public.site_domain_end(h.id, 'timeout', NULL);
    PERFORM public.notification_settle(h.tenant_id, h.id, '{site_domain_broken,site_domain_failed}', true);
    PERFORM public.site_domain_tell(h.tenant_id, h.id, 'site_domain_ended');
    RETURN 'removed';
  END IF;
  IF h.warned_at IS NULL AND h.deadline_at <= v_now + interval '1 day' THEN
    PERFORM public.site_domain_tell(h.tenant_id, h.id, CASE WHEN h.activated_at IS NULL THEN 'site_domain_failed' ELSE 'site_domain_broken' END);
    h.warned_at := v_now;
  END IF;
  UPDATE public.site_hostnames SET warned_at = h.warned_at, probe_ok_at = CASE WHEN v_probe THEN v_now ELSE probe_ok_at END,
         probe_good = CASE WHEN v_probe THEN h.probe_good + 1 WHEN v_probe IS FALSE THEN 0 ELSE h.probe_good END,
         next_check_at = v_now + CASE WHEN h.activated_at IS NULL THEN interval '1 hour' ELSE interval '5 minutes' END WHERE id = h.id;
  RETURN 'failed';
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.site_domain_step(h public.site_hostnames) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN h.state = 'removed' THEN CASE WHEN public.site_domain_leftover(h) AND (h.provider_id IS NULL OR h.provider_id = 'hand' OR h.provider_deleted_at IS NOT NULL OR h.provider_error LIKE 'refused%') THEN 'clean' END
    WHEN h.state = 'checking' AND h.hand_by IS NOT NULL AND h.hand_ok_by IS NULL THEN 'confirm'
    WHEN h.state = 'checking' AND h.turnstile_slot IS NULL THEN 'look'
    WHEN h.state = 'checking' AND (h.turnstile_ok_at IS NULL OR h.provider_id IS NULL) THEN 'record'
    WHEN h.state = 'checking' AND h.provider_error LIKE 'refused%' OR h.state = 'failed' AND (h.reason = 'blocked' OR h.activated_at IS NOT NULL) OR h.reason = 'name_taken' THEN 'look' END
$$;--> statement-breakpoint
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
    WHEN p_step IN ('record','confirm') AND h.turnstile_slot IS NULL THEN 'domain_moved' -- every widget is full: there is none to put it on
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
         WHERE kind = 'own' AND tenant_id = h.tenant_id AND domain = h.domain AND state <> 'removed' AND proof_seen_at IS NOT NULL AND turnstile_ok_at IS NULL
           AND turnstile_slot = h.turnstile_slot;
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
