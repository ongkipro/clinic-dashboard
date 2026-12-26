-- 0400_vendor_access_review: v-run
-- VENDOR-PLAN item 10: who of KlinikMu still needs access. Per person the last use of the console and the last confirmation by another platform
-- owner, due every 90 days (our own interval). The activity log can be read without the page views. Nothing leaves the log or its CSV.
CREATE TABLE public.vendor_access_reviews (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  staff_id uuid NOT NULL,
  roles text[] NOT NULL,
  reviewed_by uuid NOT NULL,
  reviewed_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT vendor_access_reviews_check CHECK (reviewed_by <> staff_id and cardinality(roles) > 0)
);--> statement-breakpoint
ALTER TABLE public.vendor_access_reviews ADD CONSTRAINT vendor_access_reviews_staff_fk FOREIGN KEY (staff_id) REFERENCES public.vendor_staff(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.vendor_access_reviews ADD CONSTRAINT vendor_access_reviews_by_fk FOREIGN KEY (reviewed_by) REFERENCES public.vendor_staff(id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX vendor_access_reviews_staff_idx ON public.vendor_access_reviews USING btree (staff_id, reviewed_at);--> statement-breakpoint
CREATE INDEX vendor_actions_staff_idx ON public.vendor_actions USING btree (staff_id, at) WHERE outcome = 'success';--> statement-breakpoint
ALTER TABLE public.vendor_access_reviews ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER vendor_access_reviews_guard BEFORE UPDATE OR DELETE ON public.vendor_access_reviews FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.vendor_access_reviews', 'platform', 'vendor', '{}', 'vendor_console_access_review (platform owner; append-only)', 'none');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.vendor_access_reviews', 'never');--> statement-breakpoint

-- Active, and nobody confirmed the access in the last 90 days. The interval stands here only.
CREATE FUNCTION public.vendor_access_review_due(p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT s.state = 'active' AND greatest(s.created_at, (SELECT max(r.reviewed_at) FROM public.vendor_access_reviews r WHERE r.staff_id = s.id)) < now() - interval '90 days'
    FROM public.vendor_staff s WHERE s.id = p_staff), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_access_review_due(uuid) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.vendor_console_staff_list(p_token text, p_ip text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_resp jsonb;
  v record;
  g record;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session');
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, ARRAY['platform_owner'], 'console_staff_list', NULL, NULL, v.second_factor_at, interval '12 hours');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  UPDATE public.vendor_staff_invitations SET state = 'expired', closed_at = now() WHERE state = 'pending' AND expires_at <= now();
  v_resp := jsonb_build_object('ok', true,
    'me', g.staff_id,
    'staff', coalesce((SELECT jsonb_agg(jsonb_build_object(
                'id', s.id, 'name', s.display_name, 'email', u.email, 'state', s.state, 'totp', u.two_factor_enabled, 'since', s.created_at,
                'last_seen', greatest((SELECT max(a.at) FROM public.vendor_actions a WHERE a.staff_id = s.id AND a.outcome = 'success'),
                  (SELECT max(x.second_factor_at) FROM public.auth_session x WHERE x.user_id = s.account_id AND x.surface = 'vendor')),
                'reviewed_at', rv.reviewed_at, 'reviewed_by', rv.by_name, 'review_due', public.vendor_access_review_due(s.id),
                'roles', (SELECT coalesce(jsonb_agg(r.role ORDER BY r.role), '[]'::jsonb) FROM public.vendor_staff_roles r WHERE r.staff_id = s.id))
              ORDER BY s.state = 'exited', s.display_name)
              FROM public.vendor_staff s JOIN public.auth_user u ON u.id = s.account_id
              LEFT JOIN LATERAL (SELECT x.reviewed_at, b.display_name AS by_name FROM public.vendor_access_reviews x JOIN public.vendor_staff b ON b.id = x.reviewed_by
                                  WHERE x.staff_id = s.id ORDER BY x.reviewed_at DESC, x.id DESC LIMIT 1) rv ON true), '[]'::jsonb),
    'invitations', coalesce((SELECT jsonb_agg(jsonb_build_object(
                'id', i.id, 'name', i.display_name, 'email', i.email, 'roles', to_jsonb(i.roles),
                'invited_by', b.display_name, 'expires_at', i.expires_at) ORDER BY i.invited_at DESC)
              FROM public.vendor_staff_invitations i JOIN public.vendor_staff b ON b.id = i.invited_by
             WHERE i.state = 'pending'), '[]'::jsonb));
  -- HYG-008b: authority re-read after the last wait, before this exit.
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner'], interval '12 hours');
  RETURN v_resp;
END
$function$;--> statement-breakpoint

-- One platform owner confirms that another person still needs exactly these roles; never for oneself.
CREATE FUNCTION public.vendor_console_access_review(p_token text, p_ip text, p_staff uuid, p_expected text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  s public.vendor_staff;
  v_roles text[] := ARRAY['platform_owner'];
  v_has text[];
  v_bad text;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'access_review', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO s FROM public.vendor_staff x WHERE x.id = p_staff FOR SHARE;
  v_has := ARRAY(SELECT r.role FROM public.vendor_staff_roles r WHERE r.staff_id = s.id ORDER BY r.role);
  v_bad := CASE WHEN s.id IS NULL THEN 'not_found' WHEN s.id = w.staff_id THEN 'self_change' WHEN s.state <> 'active' THEN 'vendor_staff_inactive'
    WHEN v_has IS DISTINCT FROM ARRAY(SELECT x FROM unnest(p_expected) x ORDER BY x) OR cardinality(v_has) = 0 THEN 'stale_roles' END;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'access_review', NULL, p_staff, 'denied', v_bad, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_bad WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'self_change' THEN 'ERR_FORBIDDEN' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_bad);
  END IF;
  -- a second press within a minute is the same confirmation
  IF NOT EXISTS (SELECT 1 FROM public.vendor_access_reviews r WHERE r.staff_id = s.id AND r.reviewed_by = w.staff_id AND r.roles = v_has AND r.reviewed_at > clock_timestamp() - interval '1 minute') THEN
    INSERT INTO public.vendor_access_reviews (staff_id, roles, reviewed_by) VALUES (s.id, v_has, w.staff_id);
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'access_review', NULL, s.id, 'success', 'confirmed', p_ip);
  END IF;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_access_review(text, text, uuid, text[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_access_review(text, text, uuid, text[]) TO clinic_vendor;--> statement-breakpoint

-- The same reader with one more argument that has a default: a call with six arguments (the running build) still finds it.
DROP FUNCTION public.vendor_console_actions_list(text, text, uuid, timestamptz, timestamptz, integer);--> statement-breakpoint
CREATE FUNCTION public.vendor_console_actions_list(
  p_token text,
  p_ip text,
  p_tenant uuid DEFAULT NULL,
  p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL,
  p_limit integer DEFAULT 100,
  p_changes boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v record;
  g record;
  v_roles text[] := ARRAY['platform_owner','vendor_auditor'];
  v_lim integer := greatest(1, least(coalesce(p_limit, 100), 200));
  v_res jsonb;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session');
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, v_roles, 'actions_read', p_tenant, NULL, v.second_factor_at, interval '12 hours');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  IF p_tenant IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.tenants_registry tr WHERE tr.id = p_tenant) THEN
    PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'actions_read', NULL, NULL, 'denied', 'tenant_not_found', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'tenant_not_found');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
    RETURN v_res;
  END IF;
  v_res := jsonb_build_object('ok', true, 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', q.id,
      'at', q.at,
      'actorName', q.actor_name,
      'actorRole', q.acting_role,
      'action', q.action,
      'tenantId', q.tenant_id,
      'tenantName', q.legal_name,
      'outcome', q.outcome,
      'reasonCode', q.reason_code,
      'clientIp', public._vendor_mask_ip(q.client_ip)
    ) ORDER BY q.at DESC, q.seq DESC)
    FROM (
      SELECT a.id, a.seq, a.at, vs.display_name AS actor_name, a.acting_role, a.action, a.tenant_id, t.legal_name, a.outcome, a.reason_code, a.client_ip
        FROM public.vendor_actions a
        LEFT JOIN public.tenants t ON t.id = a.tenant_id
        LEFT JOIN public.vendor_staff vs ON vs.id = a.staff_id
       WHERE (p_tenant IS NULL OR a.tenant_id = p_tenant)
         AND (p_from IS NULL OR a.at >= p_from)
         AND (p_to IS NULL OR a.at <= p_to)
         -- a view of a console page is logged as <page>_read or console_<page>; a refusal is always listed
         AND (p_changes IS NOT TRUE OR a.outcome <> 'success' OR a.action !~ '(^console_|_read$)')
       ORDER BY a.at DESC, a.seq DESC
       LIMIT v_lim
    ) q
  ), '[]'::jsonb));
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'actions_read', p_tenant, NULL, 'success', 'list', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_actions_list(text, text, uuid, timestamptz, timestamptz, integer, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_actions_list(text, text, uuid, timestamptz, timestamptz, integer, boolean) TO clinic_vendor;
