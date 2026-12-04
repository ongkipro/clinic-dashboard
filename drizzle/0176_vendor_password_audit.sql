-- HYG-AUDIT-62 round 3 (lane w19-bugs; SEC-16 "every vendor action … audited in the vendor log"): a vendor-console account's own
-- password change is a vendor_actions row (action `password_changed`, outcome success, object = the replacement auth session).
--
-- vendor_actions.action is constrained by a pattern CHECK (vendor_actions_action_check, 0031: '^[a-z][a-z_]{2,60}$'), not by an enum
-- or a closed list, so `password_changed` needs no constraint change. The vocabulary is closed by the writers: vendor_log (0032) has no
-- grant and is called only by definers. This adds the one definer for this code.
--
-- vendor_password_changed_log(token, ip): called by the vendor console's auth (src/app/vendor/_lib/server.ts) right after Better Auth
-- answered a /change-password with the replacement session (src/auth/server.ts after hook). Not a console entry point (no vendor_guard:
-- a suspended or role-less account that changes its password is still logged), so it is not named vendor_console_*. It writes only when
-- the evidence of a change is in the database, so a session holder cannot log a change that did not happen:
--   - the token is a live, unlocked vendor-surface session (vendor_session's rule),
--   - that session was created at most 2 minutes ago (the replacement Better Auth creates for the change), and
--   - the account's credential password row was updated at most 2 minutes ago;
-- and once per session (advisory lock + existing row), so a retry or a replayed call never adds a second row. Ids and codes only:
-- never the password, a hash or the token. Returns whether a row was written.
CREATE FUNCTION public.vendor_password_changed_log(p_token text, p_ip text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_session uuid;
  v_account uuid;
BEGIN
  SELECT s.id, s.user_id INTO v_session, v_account
    FROM public.auth_session s
   WHERE p_token IS NOT NULL AND length(p_token) BETWEEN 16 AND 256
     AND s.token = p_token AND s.surface = 'vendor'
     AND s.expires_at > clock_timestamp() AND s.locked_at IS NULL
     AND s.created_at >= clock_timestamp() - interval '2 minutes';
  IF v_session IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.auth_account a
        WHERE a.user_id = v_account AND a.provider_id = 'credential' AND a.password IS NOT NULL
          AND a.updated_at >= clock_timestamp() - interval '2 minutes') THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('vendor_password_changed:' || v_session::text, 0));
  IF EXISTS (SELECT 1 FROM public.vendor_actions x WHERE x.action = 'password_changed' AND x.object_id = v_session) THEN
    RETURN false;
  END IF;
  PERFORM public.vendor_log((SELECT st.id FROM public.vendor_staff st WHERE st.account_id = v_account), v_account, NULL,
                            'password_changed', NULL, v_session, 'success', NULL, p_ip);
  RETURN true;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_password_changed_log(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_password_changed_log(text, text) TO clinic_vendor;
