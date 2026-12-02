-- HYG-AUDIT wave 4 lane vendor (R3): the lifecycle executor's reader and two vendor console list readers. Functions and grants only; no table.
--   HYG-AUDIT-4  vendor_lifecycle_due (clinic_executor only): the approved, unconsumed suspension / reactivation / exit requests the
--                executor worker may apply now (src/modules/vendor/lifecycle runLifecycleExecutor → tenant_lifecycle_apply_request, which
--                consumes once and writes the owner notice). vendor_console_lifecycle_list (0146) also answers `applied_at` and
--                `blocked` so the console says whether an approved request was applied, is waiting, or cannot be applied.
--   HYG-AUDIT-11 vendor_console_tenants (0049) also answers the monthly fee in force, the go-live date, a payment status and a health tone.
--   HYG-AUDIT-12 vendor_console_integrations (0143) also answers the WABA quality and messaging limit per tenant and a per-branch breakdown.
-- Each console reader keeps its guard, its log rows and its authority re-check before every exit after the guard (HYG-008b).

-- ── HYG-AUDIT-4 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Re-review RR1: the "tenant changed after this request" token is a per-tenant version, not a timestamp. The version is the tenant's
-- highest committed tenant_lifecycle_events.seq: an identity (CACHE 1) assigned inside tenant_lifecycle_transition while the tenant
-- row is held FOR UPDATE, so per tenant it grows in commit order, and a transition still in flight always gets a seq above every
-- committed one. A lifecycle request stores the version it was made against (stamped on insert, never changed afterwards), so a
-- request made or approved while a transition is in flight is superseded once that transition commits. NULL: other kinds, and
-- lifecycle requests made before 0152 (those keep the requested_at rule below).
ALTER TABLE public.vendor_requests ADD COLUMN lifecycle_seq bigint;--> statement-breakpoint

CREATE FUNCTION public.vendor_requests_lifecycle_seq() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.lifecycle_seq := CASE WHEN NEW.kind IN ('suspension','reactivation','exit','closure')
      THEN coalesce((SELECT max(e.seq) FROM public.tenant_lifecycle_events e WHERE e.tenant_id = NEW.tenant_id), 0) END;
  ELSIF NEW.lifecycle_seq IS DISTINCT FROM OLD.lifecycle_seq THEN
    RAISE EXCEPTION 'a vendor request is immutable' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_requests_lifecycle_seq() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER vendor_requests_lifecycle_seq BEFORE INSERT OR UPDATE ON public.vendor_requests
  FOR EACH ROW EXECUTE FUNCTION public.vendor_requests_lifecycle_seq();--> statement-breakpoint
ALTER TABLE public.vendor_requests ENABLE ALWAYS TRIGGER vendor_requests_lifecycle_seq;--> statement-breakpoint

-- Superseded: the tenant has a lifecycle event this request did not write, above the version the request was made against (legacy
-- rows: after requested_at). Internal, granted to nobody; read by vendor_lifecycle_block and at the apply point under the row lock.
CREATE FUNCTION public.vendor_lifecycle_superseded(p_request uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.vendor_requests q JOIN public.tenant_lifecycle_events e ON e.tenant_id = q.tenant_id
                  WHERE q.id = p_request AND e.vendor_request_id IS DISTINCT FROM q.id
                    AND CASE WHEN q.lifecycle_seq IS NOT NULL THEN e.seq > q.lifecycle_seq ELSE e.at > q.requested_at END)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_lifecycle_superseded(uuid) FROM PUBLIC;--> statement-breakpoint

-- Why a request is not applicable now (NULL: the worker may apply it). Internal, granted to nobody. Billing and grant kinds are never
-- lifecycle requests ('not_lifecycle'); closure has no console request path and stays out of the worker's scope ('not_lifecycle').
-- A refusal the worker recorded (vendor_request_consume_refused) stops further attempts, so a request whose approver left is tried once.
-- 'superseded' (review W4 F1, RR1) is terminal: the tenant's lifecycle changed after the request was made (vendor_lifecycle_superseded),
-- so the approval no longer describes the clinic and never fires later, even when its step becomes valid again (a second approved
-- suspension after a reactivation; an exit approved before, or while, a suspension is applied).
CREATE FUNCTION public.vendor_lifecycle_block(p_request uuid, p_now timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN q.id IS NULL OR q.kind NOT IN ('suspension','reactivation','exit') THEN 'not_lifecycle'
    WHEN q.state <> 'approved' THEN 'not_approved'
    WHEN q.consumed_at IS NOT NULL THEN 'already_consumed'
    WHEN q.decided_at < p_now - interval '30 days' THEN 'approval_expired'
    WHEN EXISTS (SELECT 1 FROM public.vendor_actions a WHERE a.object_id = q.id AND a.action = 'request_consume' AND a.outcome = 'denied')
      THEN coalesce((SELECT a.reason_code FROM public.vendor_actions a WHERE a.object_id = q.id AND a.action = 'request_consume' AND a.outcome = 'denied'
                      ORDER BY a.seq DESC LIMIT 1), 'refused')
    WHEN public.vendor_lifecycle_superseded(q.id) THEN 'superseded'
    WHEN NOT (q.kind = 'suspension' AND r.lifecycle_state = 'live' OR q.kind = 'reactivation' AND r.lifecycle_state = 'suspended'
              OR q.kind = 'exit' AND r.lifecycle_state IN ('live','suspended')) THEN 'not_a_step'
    END
    FROM (SELECT 1) one
    LEFT JOIN public.vendor_requests q ON q.id = p_request
    LEFT JOIN public.tenants_registry r ON r.id = q.tenant_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_lifecycle_block(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint

-- tenant_lifecycle_apply_request (0044) plus the same rule at the apply point, under the tenant lock (defence in depth for any executor
-- caller, not only the worker's reader): a superseded approval raises and nothing is consumed. Everything else is the 0044 body.
CREATE OR REPLACE FUNCTION public.tenant_lifecycle_apply_request(p_request uuid, p_kind text, p_tenant uuid, p_service text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_to text := CASE p_kind WHEN 'suspension' THEN 'suspended' WHEN 'reactivation' THEN 'live' WHEN 'exit' THEN 'exit' WHEN 'closure' THEN 'closed' END;
  v_reason text;
BEGIN
  IF v_to IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not a lifecycle request (not_found)' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  PERFORM 1 FROM public.tenants_registry WHERE id = p_tenant FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.vendor_requests q WHERE q.id = p_request AND q.tenant_id = p_tenant)
     AND public.vendor_lifecycle_superseded(p_request) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the tenant lifecycle changed after this request (superseded)' USING ERRCODE = '42501';
  END IF;
  PERFORM public.vendor_request_consume(p_request, p_kind, p_tenant, p_service);
  SELECT reason INTO STRICT v_reason FROM public.vendor_requests WHERE id = p_request;
  RETURN public.tenant_lifecycle_transition(p_tenant, v_to, v_reason, p_request, 'service', p_service);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tenant_lifecycle_apply_request(uuid, text, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.tenant_lifecycle_apply_request(uuid, text, uuid, text) TO clinic_executor;--> statement-breakpoint

-- The executor worker's reader: ids, kinds and tenants only, oldest approval first. p_request narrows to one request (the worker's
-- re-check after it takes the per-request lock). Applying stays with tenant_lifecycle_apply_request, which re-checks everything.
CREATE FUNCTION public.vendor_lifecycle_due(p_limit integer, p_request uuid DEFAULT NULL)
RETURNS TABLE (id uuid, kind text, tenant_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
BEGIN
  RETURN QUERY
    SELECT q.id, q.kind, q.tenant_id FROM public.vendor_requests q
     WHERE q.kind IN ('suspension','reactivation','exit') AND q.state = 'approved' AND q.consumed_at IS NULL
       AND (p_request IS NULL OR q.id = p_request)
       AND public.vendor_lifecycle_block(q.id, v_now) IS NULL
     ORDER BY q.decided_at, q.id
     LIMIT greatest(1, least(coalesce(p_limit, 20), 100));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_lifecycle_due(integer, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_lifecycle_due(integer, uuid) TO clinic_executor;--> statement-breakpoint

-- vendor_console_lifecycle_list (0146) plus `applied_at` (when the worker applied it) and `blocked` (why an approved, unapplied request
-- cannot be applied; NULL while the worker will apply it). Everything else is the 0146 body.
CREATE OR REPLACE FUNCTION public.vendor_console_lifecycle_list(p_token text, p_ip text, p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record;
  v_res jsonb;
  v_now timestamptz;
BEGIN
  SELECT * INTO g FROM public.vendor_console_guard(p_token, p_ip, 'console_lifecycle_list');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  v_now := clock_timestamp();
  v_res := jsonb_build_object('ok', true, 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'reason', q.reason, 'state', q.state,
             'requested_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = q.requested_by), 'requested_at', q.requested_at,
             'decided_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = q.decided_by), 'decided_at', q.decided_at,
             'decision_reason', q.decision_reason, 'consumed', q.consumed_at IS NOT NULL, 'mine', q.requested_by = g.staff_id,
             'applied_at', q.consumed_at,
             'blocked', CASE WHEN q.state = 'approved' AND q.consumed_at IS NULL THEN public.vendor_lifecycle_block(q.id, v_now) END)
             ORDER BY q.requested_at DESC)
      FROM public.vendor_requests q WHERE q.tenant_id = p_tenant AND q.kind IN ('suspension','reactivation','exit')), '[]'::jsonb));
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner','onboarding','support','vendor_finance','vendor_auditor'], interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_lifecycle_list(text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_lifecycle_list(text, text, uuid) TO clinic_vendor;--> statement-breakpoint

-- ── HYG-AUDIT-11 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- A tenant's health tone for the Tenant list (19 §3 "kesehatan"; OBS-4 as src/app/vendor/kesehatan/model.ts statusOf, coarse):
-- 'alert' when a backlog is older than 15 minutes (event outbox, WhatsApp due, SATUSEHAT queued) or SATUSEHAT fails > 5 % in 1 hour;
-- 'warning' when there is a dead letter or any failure in 24 hours (WhatsApp, SATUSEHAT, payment webhook, Meta signature); else 'ok'.
-- Counts only, never a row. Internal, granted to nobody (the p_now pattern of vendor_health_whatsapp).
CREATE FUNCTION public.vendor_tenant_health(p_tenant uuid, p_now timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH o AS (SELECT min(de.occurred_at) FILTER (WHERE er.done_at IS NULL) AS oldest,
                    count(*) FILTER (WHERE er.done_at IS NULL AND er.attempts >= ec.max_attempts) AS dead
               FROM public.event_receipts er JOIN public.domain_events de ON de.tenant_id = er.tenant_id AND de.id = er.event_id
               JOIN public.event_consumers ec ON ec.name = er.consumer WHERE er.tenant_id = p_tenant),
       w AS (SELECT public.vendor_health_whatsapp(p_tenant, p_now) AS j),
       s AS (SELECT (SELECT min(x.created_at) FROM public.satusehat_outbox x WHERE x.tenant_id = p_tenant AND x.state = 'queued') AS oldest,
                    count(*) FILTER (WHERE a.started_at > p_now - interval '1 hour' AND a.outcome IS NOT NULL AND a.outcome <> 'ok') AS failed_1h,
                    count(*) FILTER (WHERE a.started_at > p_now - interval '1 hour' AND a.outcome IS NOT NULL) AS attempts_1h,
                    count(*) FILTER (WHERE a.started_at > p_now - interval '24 hours' AND a.outcome IS NOT NULL AND a.outcome <> 'ok') AS failed_24h
               FROM public.satusehat_attempts a WHERE a.tenant_id = p_tenant),
       p AS (SELECT count(*) AS failed_24h FROM public.payment_webhook_events x
              WHERE x.tenant_id = p_tenant AND x.received_at > p_now - interval '24 hours' AND (x.outcome LIKE 'rejected_%' OR x.outcome LIKE 'dropped_%')),
       m AS (SELECT count(*) AS failed_24h FROM public.meta_webhook_receipts x
              WHERE x.tenant_id = p_tenant AND x.received_at > p_now - interval '24 hours' AND x.state = 'rejected_signature')
  SELECT CASE
    WHEN o.oldest < p_now - interval '15 minutes' OR s.oldest < p_now - interval '15 minutes'
      OR coalesce((w.j ->> 'oldest_seconds')::int, 0) > 900
      OR s.attempts_1h > 0 AND s.failed_1h::numeric / s.attempts_1h > 0.05 THEN 'alert'
    WHEN o.dead > 0 OR coalesce((w.j ->> 'failed_24h')::int, 0) > 0 OR s.failed_24h > 0 OR p.failed_24h > 0 OR m.failed_24h > 0 THEN 'warning'
    ELSE 'ok' END
    FROM o, w, s, p, m
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_tenant_health(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint

-- vendor_console_tenants (0049) plus, per tenant (19 §3 Tenant: "status siklus, biaya bulanan, cabang, go-live, status bayar, kesehatan"):
--   fee         the monthly server fee in force this month (Asia/Jakarta): the latest server_fee_versions row with effective_month <= the
--               current month, else the default 1.000.000 the invoice issuer uses (0120); integer rupiah. fee_source 'version' | 'default'.
--   go_live     the date (Asia/Jakarta) of the first onboarding → live transition, NULL before it (the issuer's v_go).
--   payment     'none' (no invoice), 'paid' (no open invoice, one paid), 'closed' (no open invoice, only waived or credited ones),
--               'due' (open, not past due), 'overdue' (an open invoice past its due date).
--   health      vendor_tenant_health: 'ok' | 'warning' | 'alert'.
-- Vendor data and counts only; nothing from a clinic table but the legal name and the branch count. Everything else is the 0049 body.
CREATE OR REPLACE FUNCTION public.vendor_console_tenants(p_token text, p_ip text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_resp jsonb;
  g record;
  v_now timestamptz;
  v_today date;
BEGIN
  SELECT * INTO g FROM public.vendor_console_guard(p_token, p_ip, 'console_tenants');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  v_now := clock_timestamp();
  v_today := (v_now AT TIME ZONE 'Asia/Jakarta')::date;
  v_resp := jsonb_build_object('ok', true, 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
             'id', r.id, 'state', r.lifecycle_state, 'name', t.legal_name,
             'branches', (SELECT count(*) FROM public.branches b WHERE b.tenant_id = r.id),
             'fee', coalesce(f.amount_rupiah, 1000000), 'fee_source', CASE WHEN f.amount_rupiah IS NULL THEN 'default' ELSE 'version' END,
             'go_live', (SELECT (min(e.at) AT TIME ZONE 'Asia/Jakarta')::date FROM public.tenant_lifecycle_events e
                          WHERE e.tenant_id = r.id AND e.from_state = 'onboarding' AND e.to_state = 'live'),
             'payment', CASE
                 WHEN EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.tenant_id = r.id AND i.state = 'issued' AND i.due_date < v_today) THEN 'overdue'
                 WHEN EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.tenant_id = r.id AND i.state = 'issued') THEN 'due'
                 WHEN EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.tenant_id = r.id AND i.state = 'paid') THEN 'paid'
                 WHEN EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.tenant_id = r.id) THEN 'closed'
                 ELSE 'none' END,
             'health', public.vendor_tenant_health(r.id, v_now))
           ORDER BY t.legal_name, r.id)
      FROM public.tenants_registry r LEFT JOIN public.tenants t ON t.id = r.id
      LEFT JOIN LATERAL (SELECT sf.amount_rupiah FROM public.server_fee_versions sf
                          WHERE sf.tenant_id = r.id AND sf.effective_month <= to_char(v_today, 'YYYY-MM')
                          ORDER BY sf.effective_month DESC LIMIT 1) f ON true), '[]'::jsonb));
  -- HYG-008b: authority re-read after the last wait, before this exit.
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner','onboarding','support','vendor_finance','vendor_auditor'], interval '12 hours');
  RETURN v_resp;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_tenants(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_tenants(text, text) TO clinic_vendor;--> statement-breakpoint

-- ── HYG-AUDIT-12 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- vendor_console_integrations (0143) plus, inside `whatsapp` (UX-42 "WABA quality and limit", per tenant/branch):
--   quality     the worst quality_rating of the tenant's active numbers (state <> 'revoked'): red > yellow > green > unknown; NULL
--               without a number. limit: portfolio_messaging_limit of the tenant's non-revoked WABA (NULL without one).
--   branches    one row per non-revoked number: branch id, code and name (NULL for a brand-wide number), number state and quality.
-- Never the phone number, the phone number id, the display name or a Meta id. Everything else is the 0143 body, except that
-- `activeAccounts` counts the WABA state 'active' (0143 named 'live', which is not a WABA state, so an active WABA counted as inactive).
CREATE OR REPLACE FUNCTION public.vendor_console_integrations(p_token text, p_ip text, p_tenant uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v record;
  g record;
  v_now timestamptz;
  v_roles text[] := ARRAY['support'];
  v_res jsonb;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session');
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, v_roles, 'integrations_read', p_tenant, NULL, v.second_factor_at, interval '12 hours');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  IF p_tenant IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.tenants_registry tr WHERE tr.id = p_tenant) THEN
    PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'integrations_read', NULL, NULL, 'denied', 'tenant_not_found', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'tenant_not_found');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
    RETURN v_res;
  END IF;
  v_now := clock_timestamp();
  v_res := jsonb_build_object(
    'ok', true,
    'at', v_now,
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'tenantId', tr.id,
        'legalName', t.legal_name,
        'state', tr.lifecycle_state,
        'whatsapp', jsonb_build_object(
          'accountsCount', (SELECT count(*)::int FROM public.waba_accounts wa WHERE wa.tenant_id = tr.id),
          'activeAccounts', (SELECT count(*)::int FROM public.waba_accounts wa WHERE wa.tenant_id = tr.id AND wa.revoked_at IS NULL AND wa.state IN ('number_registered','active')),
          'failed24h', (SELECT count(*)::int FROM public.outbound_messages o WHERE o.tenant_id = tr.id AND o.state = 'failed' AND o.decided_at > v_now - interval '24 hours'),
          'codes', (SELECT public._vendor_closed_codes(array_agg(coalesce(o.error_code, o.deferred_reason)))
                      FROM public.outbound_messages o
                     WHERE o.tenant_id = tr.id AND o.state = 'failed' AND o.decided_at > v_now - interval '24 hours'),
          'quality', (SELECT (array_agg(n.quality_rating ORDER BY array_position(ARRAY['red','yellow','green','unknown'], n.quality_rating)))[1]
                        FROM public.wa_numbers n WHERE n.tenant_id = tr.id AND n.state <> 'revoked'),
          'limit', (SELECT wa.portfolio_messaging_limit FROM public.waba_accounts wa WHERE wa.tenant_id = tr.id AND wa.state <> 'revoked'
                     ORDER BY wa.started_at DESC LIMIT 1),
          'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('branchId', n.branch_id, 'code', b.code, 'name', b.name,
                                                                    'state', n.state, 'quality', n.quality_rating)
                                                 ORDER BY b.code NULLS FIRST, n.id)
                                  FROM public.wa_numbers n LEFT JOIN public.branches b ON b.tenant_id = n.tenant_id AND b.id = n.branch_id
                                 WHERE n.tenant_id = tr.id AND n.state <> 'revoked'), '[]'::jsonb)
        ),
        'satusehat', jsonb_build_object(
          'queued', (SELECT count(*)::int FROM public.satusehat_outbox x WHERE x.tenant_id = tr.id AND x.state IN ('queued','held','leased')),
          'failed24h', (SELECT count(*)::int FROM public.satusehat_attempts a WHERE a.tenant_id = tr.id AND a.started_at > v_now - interval '24 hours' AND a.outcome IS NOT NULL AND a.outcome <> 'ok'),
          'codes', (SELECT public._vendor_closed_codes(array_agg(coalesce(a.error_code, a.outcome)))
                      FROM public.satusehat_attempts a
                     WHERE a.tenant_id = tr.id AND a.started_at > v_now - interval '24 hours' AND a.outcome IS NOT NULL AND a.outcome <> 'ok')
        ),
        'payments', jsonb_build_object(
          'rejected24h', (SELECT count(*)::int FROM public.payment_webhook_events w WHERE w.tenant_id = tr.id AND w.received_at > v_now - interval '24 hours' AND (w.outcome LIKE 'rejected_%' OR w.outcome LIKE 'dropped_%')),
          'codes', (SELECT public._vendor_closed_codes(array_agg(w.outcome))
                      FROM public.payment_webhook_events w
                     WHERE w.tenant_id = tr.id AND w.received_at > v_now - interval '24 hours' AND w.outcome NOT IN ('received','applied','duplicate'))
        )
      ) ORDER BY t.legal_name, tr.id)
      FROM public.tenants_registry tr
      LEFT JOIN public.tenants t ON t.id = tr.id
      WHERE p_tenant IS NULL OR tr.id = p_tenant
    ), '[]'::jsonb)
  );
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'integrations_read', p_tenant, NULL, 'success', 'list', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_integrations(text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_integrations(text, text, uuid) TO clinic_vendor;
