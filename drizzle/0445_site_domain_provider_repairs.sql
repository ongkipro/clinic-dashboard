-- 0445_site_domain_provider_repairs: h_check_routing
-- Review of 0426 (REVIEW-h-check-routing.md). REVIEW_REQUIRED (tenancy). Bodies of 0426; owner and rights stay. Changed:
-- leftover, observe: a removed name whose hostname at Cloudflare serves its next holder is neither deleted nor offered to a person as "clean".
-- observe: a hostname gone at Cloudflare is made again; the domain that was replaced no longer takes the main address back when it recovers; a broken
--   domain is ended only by a failed probe, not in a round in which our own address did not answer.
-- observe: our own outage neither fails nor ends a setup; a failed setup that works goes on; a domain comes back only with hostname and certificate
--   active and leaves the wish for the next one; an old "blocked" does not count again; the last warning is told again after a new setup.
-- leftover: what one person recorded by hand is cleaned up too when the domain ends before the second person confirmed.
-- observe: a day is left after a wait for KlinikMu; without a free Turnstile widget a domain waits instead of using the first one.
-- vendor_home_queue (on 0428): the age of a broken or ended domain counts from that state, not from a step by hand long before.
-- public_site_reserved_slugs (on 0429): 'daftar-cadangan', a staff page since 0448 (parity: src/lib/hosts.ts).
-- due: says when somebody asked (then the worker starts a stopped validation again) and looks at Cloudflare in every round while a
--   domain is broken (0444, which this body replaces).
-- set_main: the present main address keeps its wish until the chosen one is active, so it returns after a fault.
CREATE OR REPLACE FUNCTION public.site_domain_leftover(h public.site_hostnames) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT h.kind = 'own' AND h.state = 'removed' AND (h.provider_id IS NOT NULL AND h.provider_deleted_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM public.site_hostnames o WHERE o.kind = 'own' AND o.name = h.name AND o.state <> 'removed' AND o.proof_seen_at IS NOT NULL)
      OR (h.turnstile_ok_at IS NOT NULL OR h.hand_by IS NOT NULL) AND h.cleaned_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM public.site_hostnames o WHERE o.kind = 'own' AND o.domain = h.domain AND o.state <> 'removed' AND o.proof_seen_at IS NOT NULL))
$$;--> statement-breakpoint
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
  UPDATE public.site_hostnames SET wanted_main = true, is_main = (state = 'active') WHERE tenant_id = a.tenant_id AND id = p_id;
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
           'provider_due', t.state IN ('checking','failed') OR t.provider_checked_at IS NULL OR t.provider_checked_at < clock_timestamp() - interval '1 day',
           'asked', t.provider_checked_at IS NULL) ORDER BY t.id), '[]'::jsonb) INTO v_res FROM taken t;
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
  ELSIF p_facts ? 'provider_error' THEN
    h.provider_error := left(p_facts ->> 'provider_error', 60);
  END IF;
  UPDATE public.site_hostnames SET provider_id = h.provider_id, provider_status = h.provider_status, provider_ssl_status = h.provider_ssl_status,
         provider_checked_at = h.provider_checked_at, provider_error = h.provider_error WHERE id = h.id;

  IF h.state = 'removed' THEN
    UPDATE public.site_hostnames SET provider_deleted_at = CASE WHEN (p_facts ->> 'deleted')::boolean THEN v_now ELSE provider_deleted_at END,
           next_check_at = CASE WHEN (p_facts ->> 'deleted')::boolean OR provider_id IS NULL OR provider_deleted_at IS NOT NULL THEN NULL ELSE v_now + interval '1 hour' END WHERE id = h.id;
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
        UPDATE public.site_hostnames SET is_main = false, wanted_main = false WHERE tenant_id = h.tenant_id AND kind = 'own' AND (is_main OR wanted_main) AND id <> h.id;
      END IF;
      UPDATE public.site_hostnames SET state = 'active', reason = NULL, state_since = v_now, activated_at = v_now, probe_ok_at = v_now, probe_good = 1, probe_bad = 0,
             deadline_at = NULL, next_check_at = v_now + interval '5 minutes', is_main = h.wanted_main WHERE id = h.id;
      PERFORM public.notification_settle(h.tenant_id, h.id, '{site_domain_failed}', true);
      PERFORM public.site_domain_tell(h.tenant_id, h.id, 'site_domain_active');
      RETURN 'active';
    END IF;
    -- Waiting for KlinikMu never uses up the clinic's time.
    IF v_reason = 'blocked' OR h.deadline_at <= v_now AND v_reason <> 'turnstile' THEN
      UPDATE public.site_hostnames SET state = 'failed', reason = CASE WHEN v_reason IN ('blocked','cname_wrong','caa','dns_error') THEN v_reason ELSE 'timeout' END, state_since = v_now, warned_at = NULL,
             deadline_at = v_now + interval '7 days', next_check_at = v_now + interval '1 hour' WHERE id = h.id;
      PERFORM public.site_domain_tell(h.tenant_id, h.id, 'site_domain_failed');
      RETURN 'failed';
    END IF;
    UPDATE public.site_hostnames SET reason = coalesce(v_reason, h.reason, 'probe_failed'),
           deadline_at = CASE WHEN v_reason = 'turnstile' THEN greatest(h.deadline_at, v_now + interval '1 day') ELSE h.deadline_at END,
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
      UPDATE public.site_hostnames SET is_main = false, wanted_main = false WHERE tenant_id = h.tenant_id AND kind = 'own' AND is_main AND id <> h.id;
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
CREATE OR REPLACE FUNCTION public.vendor_home_queue(p_staff uuid, p_roles text[], p_now timestamptz)
RETURNS TABLE (kind text, object_id uuid, tenant_id uuid, since timestamptz, due date, n integer, detail text, waits boolean)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH me AS (SELECT 'platform_owner' = ANY (p_roles) AS po, 'onboarding' = ANY (p_roles) AS onb, 'vendor_finance' = ANY (p_roles) AS fin,
                     (p_now AT TIME ZONE 'Asia/Jakarta')::date AS today)
  SELECT 'lifecycle'::text, q.id, q.tenant_id, q.requested_at, NULL::date, 1, q.kind::text, q.requested_by = p_staff OR NOT me.po
    FROM me, public.vendor_requests q
   WHERE q.state = 'pending' AND q.kind IN ('suspension','reactivation','exit','closure') AND (me.po OR q.requested_by = p_staff)
  UNION ALL -- approved, but the system could not apply it; gone once the same clinic has a newer request
  SELECT 'lifecycle_stuck', q.id, q.tenant_id, q.decided_at, NULL, 1, q.kind, false
    FROM me, public.vendor_requests q
   WHERE q.state = 'approved' AND q.consumed_at IS NULL AND q.kind IN ('suspension','reactivation','exit','closure') AND (me.po OR q.requested_by = p_staff)
     AND q.decided_at > p_now - interval '60 days'
     AND coalesce(public.vendor_lifecycle_block(q.id, p_now), 'none') NOT IN ('none','superseded','not_a_step','not_lifecycle')
     AND NOT public.vendor_lifecycle_superseded(q.id) -- _block names an old refusal or a lapsed approval first
     AND NOT EXISTS (SELECT 1 FROM public.vendor_requests z WHERE z.tenant_id = q.tenant_id AND z.requested_at > q.requested_at
                        AND z.kind IN ('suspension','reactivation','exit','closure') AND z.state IN ('pending','approved'))
  UNION ALL
  SELECT 'owner_invite', i.id, i.tenant_id, i.requested_at, NULL, 1, NULL, i.requested_by = p_staff OR NOT me.po
    FROM me, public.tenant_owner_invitations i WHERE i.state = 'pending' AND (me.po OR me.onb AND i.requested_by = p_staff)
  UNION ALL -- the last invitation ran out and the clinic still has no Owner
  SELECT 'owner_invite_expired', i.id, i.tenant_id, i.expires_at, NULL, 1, NULL, false
    FROM me, public.tenants_registry r
    CROSS JOIN LATERAL (SELECT x.* FROM public.tenant_owner_invitations x WHERE x.tenant_id = r.id ORDER BY x.requested_at DESC, x.id DESC LIMIT 1) i
   WHERE (me.po OR me.onb) AND r.lifecycle_state IN ('provisioning','onboarding') AND i.state IN ('issued','expired') AND i.expires_at <= p_now
     AND NOT public.tenant_has_role(r.id, 'owner')
  UNION ALL
  SELECT 'billing_request', q.id, q.tenant_id, q.requested_at, NULL, 1, q.kind, q.requested_by = p_staff OR NOT me.po
    FROM me, public.vendor_requests q
   WHERE q.state = 'pending' AND q.kind IN ('server_fee_change','invoice_waiver') AND (me.po OR me.fin AND q.requested_by = p_staff)
  UNION ALL
  SELECT 'billing_value', d.id, NULL, d.requested_at, NULL, 1, d.kind, d.requested_by = p_staff OR NOT me.po
    FROM me, public.vendor_billing_decisions d WHERE d.state = 'pending' AND (me.po OR me.fin AND d.requested_by = p_staff)
  UNION ALL
  SELECT 'transfer', b.id, b.tenant_id, b.recorded_at, NULL, 1, NULL, b.recorded_by = p_staff OR NOT me.po
    FROM me, public.vendor_bank_transfers b WHERE b.state = 'recorded' AND (me.po OR me.fin AND b.recorded_by = p_staff)
  UNION ALL
  SELECT 'slip', b.id, b.tenant_id, b.submitted_at, NULL, 1, NULL, false
    FROM me, public.vendor_withholding_slips b WHERE b.state = 'submitted' AND me.fin
  UNION ALL -- a clinic that works and has never had a bill: a person issues the first one
  SELECT 'first_bill', NULL, r.id, (SELECT min(e.at) FROM public.tenant_lifecycle_events e WHERE e.tenant_id = r.id AND e.to_state = 'live'), NULL, 1, NULL, false
    FROM me, public.tenants_registry r
   WHERE (me.fin OR me.po) AND r.lifecycle_state IN ('live','suspended')
     AND NOT EXISTS (SELECT 1 FROM public.vendor_invoices v WHERE v.tenant_id = r.id)
     AND EXISTS (SELECT 1 FROM public.vendor_billing_plan_tenant(r.id, p_now))
  UNION ALL
  SELECT 'bill_overdue', NULL, v.tenant_id, NULL, min(v.due_date), count(*)::int, NULL, false
    FROM me, public.vendor_invoices v WHERE (me.fin OR me.po) AND v.state = 'issued' AND v.due_date < me.today AND public.vendor_invoice_payable(v.id, me.today) > 0 GROUP BY v.tenant_id
  UNION ALL
  SELECT 'demo_new', NULL, NULL, min(a.created_at), NULL, count(*)::int, NULL, false
    FROM me, public.site_demo_applications a WHERE (me.po OR me.onb) AND a.state = 'baru' AND a.cleared_at IS NULL HAVING count(*) > 0
  UNION ALL -- the applicant is told at least 3 x 24 hours before the data is cleared; a week is left for it (0334)
  SELECT 'demo_tell', NULL, NULL, NULL, NULL, count(*)::int, NULL, false
    FROM me, public.site_demo_applications a
   WHERE (me.po OR me.onb) AND a.state <> 'jadi_tenant' AND a.cleared_at IS NULL AND (a.clearing_told_at IS NULL OR a.clearing_told_at < a.state_changed_at)
     AND a.state_changed_at <= p_now - make_interval(months => coalesce(public.data_clearing_months('demo_application', me.today), 12)) + interval '7 days'
  HAVING count(*) > 0
  UNION ALL -- clinics with an alert, as one matter; lazy: reads every clinic for each page of the console, keep the tone on the clinic past a few hundred
  SELECT 'trouble', NULL, NULL, min(p_now - make_interval(secs => x.oldest)), NULL, count(*)::int, NULL, false
    FROM (SELECT (SELECT max((e.j ->> 'oldest_seconds')::numeric)::double precision FROM jsonb_array_elements(y.j) AS e(j) WHERE e.j ->> 'tone' = 'alert') AS oldest
            FROM (SELECT public.vendor_tenant_health_reasons(r.id, p_now) AS j FROM public.tenants_registry r
                   WHERE r.lifecycle_state <> 'closed' AND p_roles && ARRAY['platform_owner','support']) y
           WHERE y.j @> '[{"tone":"alert"}]') x
  HAVING count(*) > 0
  UNION ALL -- 7 days without a change is our own limit (VENDOR-PLAN 5)
  SELECT 'prep_still', NULL, NULL, min(x.at), NULL, count(*)::int, NULL, false
    FROM me, (SELECT (public.vendor_clinic_stage(r.id, p_now) ->> 'changed_at')::timestamptz AS at
                FROM public.tenants_registry r WHERE r.lifecycle_state IN ('provisioning','onboarding')) x
   WHERE (me.po OR me.onb) AND x.at < p_now - interval '7 days' HAVING count(*) > 0
  UNION ALL
  SELECT 'support', s.id, s.tenant_id, s.requested_at, NULL, 1, NULL, true
    FROM public.support_sessions s JOIN public.tenants_registry r ON r.id = s.tenant_id AND r.lifecycle_state <> 'closed'
   WHERE s.state = 'pending_approval' AND s.opened_by = p_staff AND p_roles && ARRAY['platform_owner','onboarding','support','vendor_auditor']
  UNION ALL
  SELECT 'evidence', NULL, NULL, e.updated_at, NULL, 1, e.obligation_key,
         (SELECT a.staff_id FROM public.vendor_actions a WHERE a.action = 'evidence_submit' AND a.outcome = 'success' AND a.reason_code = e.obligation_key
           ORDER BY a.seq DESC LIMIT 1) IS NOT DISTINCT FROM p_staff
    FROM me, public.vendor_evidence_items e WHERE me.po AND e.state = 'submitted'
  UNION ALL -- no clinic can start while KlinikMu's own profile is incomplete, or nobody holds Keuangan beside a Pemilik Platform (Profil says which)
  SELECT 'profile', NULL, NULL, NULL, NULL, count(*)::int, NULL, false
    FROM me, unnest(public.vendor_go_live_blockers()) b(code) WHERE me.po HAVING count(*) > 0
  UNION ALL -- two people are needed for every approval
  SELECT 'approvers', NULL, NULL, NULL, NULL, 1, NULL, false
    FROM me, (SELECT count(*)::int AS n FROM public.vendor_staff s JOIN public.auth_user u ON u.id = s.account_id
               WHERE s.state = 'active' AND u.two_factor_enabled
                 AND EXISTS (SELECT 1 FROM public.vendor_staff_roles r WHERE r.staff_id = s.id AND r.role = 'platform_owner')) x
   WHERE me.po AND x.n < 2
  UNION ALL -- an incident that is not over, and any notice whose planned end has passed while clinics still read it
  SELECT 'notice', p.id, NULL, coalesce(CASE WHEN p.ends_at < p_now THEN p.ends_at END, p.published_at), NULL, 1, CASE WHEN p.ends_at < p_now THEN 'late' ELSE p.kind END, false
    FROM me, public.platform_notices p
   WHERE (me.po OR 'support' = ANY (p_roles)) AND p.published_at IS NOT NULL AND p.closed_at IS NULL AND (p.kind = 'incident' OR p.ends_at < p_now)
  UNION ALL -- a notice to every clinic is published by a Pemilik Platform
  SELECT 'notice_draft', p.id, NULL, p.created_at, NULL, 1, NULL, false
    FROM me, public.platform_notices p WHERE me.po AND p.state = 'draft' AND p.audience = 'all'
  UNION ALL -- every 90 days (0400); nobody reviews himself
  SELECT 'access_review', NULL, NULL, NULL, NULL, count(*)::int, NULL, false
    FROM me, public.vendor_staff v WHERE me.po AND v.id <> p_staff AND public.vendor_access_review_due(v.id) HAVING count(*) > 0
  UNION ALL -- 0415: account recovery through KlinikMu
  SELECT CASE q.state WHEN 'wanted' THEN 'recovery_wanted' WHEN 'used' THEN 'recovery_used' ELSE 'recovery' END, q.id, q.tenant_id,
         coalesce(CASE WHEN q.state = 'used' THEN q.closed_at END, q.asked_at, q.created_at), NULL, 1, NULL, q.state = 'checked' AND (NOT me.po OR q.asked_by = p_staff)
    FROM me, public.platform_recovery_requests q
   WHERE (q.state = 'wanted' AND q.expires_at > p_now AND (me.po OR me.onb OR 'support' = ANY (p_roles))
      OR q.state = 'checked' AND q.expires_at > p_now AND (me.po OR (me.onb OR 'support' = ANY (p_roles)) AND q.asked_by = p_staff)
      OR q.state = 'used' AND q.reviewed_at IS NULL AND me.po)
     AND q.account_id <> (SELECT v.account_id FROM public.vendor_staff v WHERE v.id = p_staff)
  UNION ALL -- own domains of clinics: a step at Cloudflare by one of us, the second person, a broken one
  SELECT x.kind, NULL, NULL, min(x.since), NULL, count(*)::int, NULL, x.kind = 'domain_confirm' AND bool_and(x.mine)
    FROM (SELECT CASE public.site_domain_step(h) WHEN 'look' THEN 'domain_look' WHEN 'confirm' THEN 'domain_confirm' WHEN 'record' THEN 'domain_step' WHEN 'clean' THEN 'domain_step' END AS kind,
                 CASE WHEN h.state = 'checking' THEN coalesce(h.hand_at, h.state_since) ELSE h.state_since END AS since, h.hand_by = p_staff AS mine FROM me, public.site_hostnames h
           WHERE h.kind = 'own' AND (me.po OR me.onb OR 'support' = ANY (p_roles))) x
   WHERE x.kind IS NOT NULL GROUP BY x.kind;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.public_site_reserved_slugs() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY[
    'aftercare','antrean','api','apotek','audit','ekspor','hari-ini','jadwal',
    'jadwal-staf','kampanye','kasir','katalog','keluhan','kepatuhan','keuangan',
    'komisi','laporan','layanan','lead','logbook','masuk','otomasi','pasien',
    'pasienku','pembelian','pemeriksaan','pendampingan','pengaturan','pengguna-akses',
    'permintaan','persetujuan','persetujuan-tindakan','pesan','piutang','privasi',
    'ringkasan','ruang','satusehat','saya','simulasi','situs','staf','stok',
    'templat','vendor','verifikasi','terkunci','aktifkan-2fa','dev','undangan','layar-antrean',
    'media','klinikmu','ajukan-demo','pelimpahan','salinan-rekam-medis',
    'login','signin','sign-in','lupa-password','lupa-kata-sandi','forgot-password','reset-password',
    'daftar','register','signup','sign-up',
    'www','cname','asal','app','booking','admin','mail','stg','staging','status','ns1','ns2','mx','smtp','imap','pop','ftp','webmail',
    'autodiscover','autoconfig','cdn','static','assets','help','bantuan','support','dukungan','blog','docs','demo','test','m','pay','bayar',
    'webhook','klinik','pratinjau','daftar-cadangan'
  ]::text[];
$$;
