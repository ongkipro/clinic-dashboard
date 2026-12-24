-- clinic_closure: v-clinics (VENDOR-PLAN 6)
-- A clinic that leaves can now be closed from the console. The table, vendor_request_roles and the transition knew `closure` since 0038; these five
-- functions (last bodies 0146 and 0152) only listed the other three kinds. Each is unchanged but for that list, plus the hand-over of a closure in _list.
CREATE OR REPLACE FUNCTION public.vendor_console_lifecycle_decide(p_token text, p_ip text, p_request uuid, p_approve boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  q public.vendor_requests;
  v_action text := 'lifecycle_decide';
  v_roles text[] := ARRAY['platform_owner'];
  v_why text;
  v_res jsonb;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, v_action,
                                                    (SELECT r.tenant_id FROM public.vendor_requests r WHERE r.id = p_request));
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO q FROM public.vendor_requests WHERE id = p_request FOR UPDATE;
  v_why := CASE
    WHEN q.id IS NULL OR q.kind NOT IN ('suspension','reactivation','exit','closure') THEN 'not_found'
    WHEN q.requested_by = w.staff_id THEN 'approver_is_requester'
    WHEN q.state <> 'pending' THEN 'already_decided'
    WHEN p_approve IS NULL OR NOT p_approve AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN 'invalid_input'
    WHEN p_approve AND NOT EXISTS (SELECT 1 FROM public.vendor_staff v JOIN public.vendor_staff_roles r ON r.staff_id = v.id AND r.role = q.requested_as
                                    WHERE v.id = q.requested_by AND v.state = 'active') THEN 'requester_inactive' END;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, q.tenant_id, CASE WHEN q.id IS NOT NULL THEN p_request END, 'denied', v_why, p_ip);
    v_res := jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT'
                                 WHEN 'approver_is_requester' THEN 'ERR_APPROVER_IS_REQUESTER' ELSE 'ERR_VERSION_CONFLICT' END);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  UPDATE public.vendor_requests SET state = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, decided_by = w.staff_id, decided_at = now(),
         decision_reason = NULLIF(btrim(p_reason), '')
   WHERE id = p_request;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, q.tenant_id, p_request, 'success',
                            CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, p_ip);
  v_res := jsonb_build_object('ok', true, 'state', CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_lifecycle_cancel(p_token text, p_ip text, p_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  q public.vendor_requests;
  v_roles text[] := ARRAY['vendor_finance','support','platform_owner'];
  v_res jsonb;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'lifecycle_cancel',
                                                    (SELECT r.tenant_id FROM public.vendor_requests r WHERE r.id = p_request));
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO q FROM public.vendor_requests WHERE id = p_request FOR UPDATE;
  IF q.id IS NULL OR q.kind NOT IN ('suspension','reactivation','exit','closure') OR q.requested_by <> w.staff_id OR q.state <> 'pending' THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'lifecycle_cancel', q.tenant_id, CASE WHEN q.id IS NOT NULL THEN p_request END, 'denied', 'not_found', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'not_found');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  UPDATE public.vendor_requests SET state = 'cancelled', decided_at = now() WHERE id = p_request;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'lifecycle_cancel', q.tenant_id, p_request, 'success', NULL, p_ip);
  v_res := jsonb_build_object('ok', true);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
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
             'applied_at', q.consumed_at, 'handover', CASE WHEN q.kind = 'closure' THEN q.payload END,
             'blocked', CASE WHEN q.state = 'approved' AND q.consumed_at IS NULL THEN public.vendor_lifecycle_block(q.id, v_now) END)
             ORDER BY q.requested_at DESC)
      FROM public.vendor_requests q WHERE q.tenant_id = p_tenant AND q.kind IN ('suspension','reactivation','exit','closure')), '[]'::jsonb));
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner','onboarding','support','vendor_finance','vendor_auditor'], interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_lifecycle_block(p_request uuid, p_now timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN q.id IS NULL OR q.kind NOT IN ('suspension','reactivation','exit','closure') THEN 'not_lifecycle'
    WHEN q.state <> 'approved' THEN 'not_approved'
    WHEN q.consumed_at IS NOT NULL THEN 'already_consumed'
    WHEN q.decided_at < p_now - interval '30 days' THEN 'approval_expired'
    WHEN EXISTS (SELECT 1 FROM public.vendor_actions a WHERE a.object_id = q.id AND a.action = 'request_consume' AND a.outcome = 'denied')
      THEN coalesce((SELECT a.reason_code FROM public.vendor_actions a WHERE a.object_id = q.id AND a.action = 'request_consume' AND a.outcome = 'denied'
                      ORDER BY a.seq DESC LIMIT 1), 'refused')
    WHEN public.vendor_lifecycle_superseded(q.id) THEN 'superseded'
    WHEN NOT (q.kind = 'suspension' AND r.lifecycle_state = 'live' OR q.kind = 'reactivation' AND r.lifecycle_state = 'suspended'
              OR q.kind = 'exit' AND r.lifecycle_state IN ('live','suspended') OR q.kind = 'closure' AND r.lifecycle_state = 'exit') THEN 'not_a_step'
    END
    FROM (SELECT 1) one
    LEFT JOIN public.vendor_requests q ON q.id = p_request
    LEFT JOIN public.tenants_registry r ON r.id = q.tenant_id
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_lifecycle_due(p_limit integer, p_request uuid DEFAULT NULL)
RETURNS TABLE (id uuid, kind text, tenant_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
BEGIN
  RETURN QUERY
    SELECT q.id, q.kind, q.tenant_id FROM public.vendor_requests q
     WHERE q.kind IN ('suspension','reactivation','exit','closure') AND q.state = 'approved' AND q.consumed_at IS NULL
       AND (p_request IS NULL OR q.id = p_request)
       AND public.vendor_lifecycle_block(q.id, v_now) IS NULL
     ORDER BY q.decided_at, q.id
     LIMIT greatest(1, least(coalesce(p_limit, 20), 100));
END
$$;--> statement-breakpoint
-- Asked by one platform owner, approved by another, applied by the worker (tenant_lifecycle_transition: exit to closed, 0038). Refused until the clinic has
-- taken a full export made after it began to leave; without one, only with the reason written down and how and when the clinic was told, which the second
-- person reads before deciding. Closing ends access. It deletes nothing.
CREATE FUNCTION public.vendor_console_closure_request(p_token text, p_ip text, p_tenant uuid, p_reason text, p_no_export text, p_channel text, p_told_on date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner'];
  v_state text;
  v_facts jsonb;
  v_now timestamptz := clock_timestamp();
  v_taken boolean;
  v_no_export text := nullif(btrim(coalesce(p_no_export, '')), '');
  v_why text;
  v_id uuid;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'lifecycle_request', p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF p_tenant IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('vendor_request:closure:' || p_tenant::text, 0));
  END IF;
  SELECT lifecycle_state INTO v_state FROM public.tenants_registry WHERE id = p_tenant;
  v_facts := public.vendor_exit_facts(p_tenant, v_now, false);
  v_taken := coalesce((v_facts #>> '{export,downloads}')::int, 0) > 0;
  v_why := CASE
    WHEN v_state IS NULL THEN 'not_found'
    WHEN v_state <> 'exit' THEN 'not_a_step'
    WHEN length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 10 AND 500 THEN 'invalid_input'
    WHEN NOT v_taken AND v_no_export IS NULL THEN 'export_missing'
    WHEN NOT v_taken AND (length(v_no_export) NOT BETWEEN 10 AND 500 OR p_channel IS NULL OR p_channel NOT IN ('whatsapp','email','phone','letter','meeting')
         OR p_told_on IS NULL OR p_told_on > (v_now AT TIME ZONE 'Asia/Jakarta')::date OR p_told_on < ((v_facts ->> 'since')::timestamptz AT TIME ZONE 'Asia/Jakarta')::date) THEN 'invalid_input'
    WHEN EXISTS (SELECT 1 FROM public.vendor_requests r WHERE r.kind = 'closure' AND r.tenant_id = p_tenant
                    AND (r.state = 'pending' OR r.state = 'approved' AND r.consumed_at IS NULL AND public.vendor_lifecycle_block(r.id, v_now) IS NULL)) THEN 'already_pending' END;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'lifecycle_request', CASE WHEN v_state IS NOT NULL THEN p_tenant END, NULL, 'denied', v_why, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT'
                               WHEN 'already_pending' THEN 'ERR_IDEMPOTENCY_CONFLICT' ELSE 'ERR_VERSION_CONFLICT' END);
  END IF;
  INSERT INTO public.vendor_requests (kind, tenant_id, payload, reason, requested_by, requested_as)
  VALUES ('closure', p_tenant, CASE WHEN v_taken THEN jsonb_build_object('export_on', v_facts #> '{export,completed_at}', 'files', v_facts #> '{export,files}')
                                    ELSE jsonb_build_object('no_export', v_no_export, 'told_by', p_channel, 'told_on', p_told_on) END, btrim(p_reason), w.staff_id, w.role)
  RETURNING id INTO v_id;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'lifecycle_request', p_tenant, v_id, 'success', 'closure', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_closure_request(text, text, uuid, text, text, text, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_closure_request(text, text, uuid, text, text, text, date) TO clinic_vendor;
