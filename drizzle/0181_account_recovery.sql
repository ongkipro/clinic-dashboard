-- W21 IAM-15 (lane w21-recovery): account and factor recovery for clinic staff, approved by the clinic's Owner.
--
-- A staff member who forgot their password or lost their authenticator has no self-service path (backup codes aside). The Owner, after a
-- TOTP step-up (checked by the app: src/app/(app)/staf/pulihkan-actions.ts) and after checking the person's identity in person (required
-- note), issues a one-time recovery link: short-lived (5 to 60 minutes; the screen uses 30), single use, only its SHA-256 hash stored,
-- shown once and handed over in person (no email transport). Opening it lets the holder set a new password; the app then removes the
-- old authenticator and backup codes and ends every session of the account (src/auth/server.ts recoverAccount, on the auth pool, in the
-- same transaction window as account_recovery_use below). The next sign-in enrols a new authenticator through the existing session gate.
--
-- Rules (spec 07 IAM-15, IAM-16; "different person"):
--   - only the Owner issues or cancels (staff_admin_lock, then acting role owner), never for their own account;
--   - an Owner account is not recovered here (the vendor's Pemilik Platform approves that; see the W21 report "Needs owner");
--   - the account must belong to this clinic only: an account with an active membership of another clinic, or a vendor_staff row, is
--     refused (a clinic Owner never resets an account that opens another tenant or the vendor console);
--   - one open grant per account (partial unique index); an open grant past its deadline is recorded as expired (state + audit) the next
--     time either side touches it (issue, cancel, use), and is never usable;
--   - use re-checks everything on the wall clock after the tenant's staff_access lock: the grant is open and unexpired, the issuer still
--     holds Owner in an active membership, the target membership is active, the target holds no Owner role and has no other clinic or
--     vendor identity;
--   - audit rows (ids and codes only, never the token, its hash or the note) on issue, use, expiry and cancel; in-app notifications to the
--     account holder (recipient_staff_id) and to the Owner role on issue and on use;
--   - history is kept: no DELETE or TRUNCATE; only the open -> used | cancelled | expired transition is allowed.
-- The token hash never leaves the database (column grants exclude it; lookups take the hash and return no id).

CREATE TABLE public.account_recovery_grants (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  staff_id uuid NOT NULL,
  account_id uuid NOT NULL,
  token_hash text NOT NULL,
  identity_note text NOT NULL,
  issued_by uuid NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'open',
  closed_at timestamptz,
  closed_by uuid,
  CONSTRAINT account_recovery_grants_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT account_recovery_grants_token_key UNIQUE (token_hash),
  CONSTRAINT account_recovery_grants_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants (id) ON DELETE RESTRICT,
  CONSTRAINT account_recovery_grants_staff_fk FOREIGN KEY (tenant_id, staff_id) REFERENCES public.staff (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT account_recovery_grants_issuer_fk FOREIGN KEY (tenant_id, issued_by) REFERENCES public.staff (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT account_recovery_grants_closer_fk FOREIGN KEY (tenant_id, closed_by) REFERENCES public.staff (tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT account_recovery_grants_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT account_recovery_grants_note_check CHECK (length(btrim(identity_note)) BETWEEN 10 AND 300),
  CONSTRAINT account_recovery_grants_state_check CHECK (state IN ('open', 'used', 'cancelled', 'expired')),
  CONSTRAINT account_recovery_grants_window_check CHECK (expires_at > issued_at AND expires_at <= issued_at + interval '60 minutes'),
  CONSTRAINT account_recovery_grants_closed_check CHECK ((state = 'open') = (closed_at IS NULL)),
  CONSTRAINT account_recovery_grants_not_self_check CHECK (staff_id <> issued_by)
);--> statement-breakpoint
CREATE UNIQUE INDEX account_recovery_grants_one_open ON public.account_recovery_grants (account_id) WHERE state = 'open';--> statement-breakpoint
CREATE INDEX account_recovery_grants_staff_idx ON public.account_recovery_grants (tenant_id, staff_id, issued_at DESC);--> statement-breakpoint

-- Append-only history: a row is never deleted; only an open row closes, once, and nothing else changes.
CREATE FUNCTION public.account_recovery_grants_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'account recovery grants are never deleted' USING ERRCODE = '42501';
  END IF;
  IF OLD.state <> 'open' OR NEW.state = 'open'
     OR (NEW.id, NEW.tenant_id, NEW.staff_id, NEW.account_id, NEW.token_hash, NEW.identity_note, NEW.issued_by, NEW.issued_at, NEW.expires_at)
        IS DISTINCT FROM
        (OLD.id, OLD.tenant_id, OLD.staff_id, OLD.account_id, OLD.token_hash, OLD.identity_note, OLD.issued_by, OLD.issued_at, OLD.expires_at) THEN
    RAISE EXCEPTION 'an account recovery grant only closes once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER account_recovery_grants_guard BEFORE UPDATE OR DELETE ON public.account_recovery_grants
  FOR EACH ROW EXECUTE FUNCTION public.account_recovery_grants_guard();--> statement-breakpoint
ALTER TABLE public.account_recovery_grants ENABLE ALWAYS TRIGGER account_recovery_grants_guard;--> statement-breakpoint
CREATE TRIGGER account_recovery_grants_no_truncate BEFORE TRUNCATE ON public.account_recovery_grants
  FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.account_recovery_grants ENABLE ALWAYS TRIGGER account_recovery_grants_no_truncate;--> statement-breakpoint

-- Read: the Owner of the tenant (the staff detail shows the open grant and its deadline). Never the token hash.
ALTER TABLE public.account_recovery_grants ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.account_recovery_grants FROM PUBLIC;--> statement-breakpoint
CREATE POLICY account_recovery_grants_read ON public.account_recovery_grants FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner']));--> statement-breakpoint
GRANT SELECT (id, tenant_id, staff_id, issued_by, issued_at, expires_at, state, closed_at, closed_by)
  ON public.account_recovery_grants TO clinic_app;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.account_recovery_grants', 'tenant-shared', 'auth', '{owner}',
   'account_recovery_issue, account_recovery_cancel, account_recovery_use (src/auth/recovery.ts)', 'none');--> statement-breakpoint
-- TEN-17: a vendor support session never reads recovery grants.
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.account_recovery_grants', 'never');--> statement-breakpoint

-- System-only alerts (raised by the functions below, never by notification_raise): the account holder (addressed to the staff member)
-- and the Owner role, tenant-wide. Content is the type and the grant id only.
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('account_recovery_issued', 'Tautan pemulihan akses dibuat', '{owner}', '{account_recovery}', false),
  ('account_recovery_used', 'Akses akun dipulihkan', '{owner}', '{account_recovery}', false);--> statement-breakpoint

-- Is this account a member of this clinic only? An active (or future) membership of another tenant, or any vendor_staff row, says no.
-- Checked under this tenant's staff_access lock only: an invitation acceptance into another tenant (under that tenant's lock) can commit
-- between this check and the reset. Exploiting it needs that tenant's invitation token as well (review W21 Nit-2; accepted).
CREATE FUNCTION public.account_recovery_single_clinic(p_tenant uuid, p_account uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.memberships m
                      WHERE m.account_id = p_account AND m.tenant_id <> p_tenant
                        AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()))
     AND NOT EXISTS (SELECT 1 FROM public.vendor_staff v WHERE v.account_id = p_account)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.account_recovery_single_clinic(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- Audit one grant event as a given actor (bound for this call only, as staff_invite_accept does). The actor must hold p_role in an
-- active membership (audit_append checks it again); a branch role acts at its first branch.
CREATE FUNCTION public.account_recovery_audit(p_tenant uuid, p_actor uuid, p_role text, p_grant uuid, p_reason_code text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant text := current_setting('app.tenant_id', true);
  v_staff text := current_setting('app.staff_id', true);
  v_roles text := current_setting('app.roles', true);
  v_branch text := current_setting('app.active_branch_id', true);
BEGIN
  PERFORM set_config('app.tenant_id', p_tenant::text, true),
          set_config('app.staff_id', p_actor::text, true),
          set_config('app.roles', p_role, true),
          set_config('app.active_branch_id', coalesce((
            SELECT b.branch_id::text FROM public.staff_branches b
             WHERE b.tenant_id = p_tenant AND b.staff_id = p_actor AND b.role = p_role ORDER BY b.branch_id LIMIT 1), ''), true);
  PERFORM public.audit_append('settings_change', 'account_recovery', p_grant, 'success', p_reason_code);
  PERFORM set_config('app.tenant_id', coalesce(v_tenant, ''), true), set_config('app.staff_id', coalesce(v_staff, ''), true),
          set_config('app.roles', coalesce(v_roles, ''), true), set_config('app.active_branch_id', coalesce(v_branch, ''), true);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.account_recovery_audit(uuid, uuid, text, uuid, text) FROM PUBLIC;--> statement-breakpoint

-- An open grant past its deadline becomes expired, audited as its issuer (who still holds Owner; otherwise as the acting Owner p_owner,
-- when given). Returns whether the grant was expired by this call.
CREATE FUNCTION public.account_recovery_expire(g public.account_recovery_grants, p_owner uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid;
BEGIN
  IF g.state <> 'open' OR g.expires_at > clock_timestamp() THEN
    RETURN false;
  END IF;
  UPDATE public.account_recovery_grants SET state = 'expired', closed_at = clock_timestamp()
   WHERE tenant_id = g.tenant_id AND id = g.id AND state = 'open';
  v_actor := CASE WHEN EXISTS (
                     SELECT 1 FROM public.staff s
                       JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                       JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role = 'owner'
                      WHERE s.tenant_id = g.tenant_id AND s.id = g.issued_by
                        AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()))
                   THEN g.issued_by ELSE p_owner END;
  -- lazy: an expiry first seen by a use attempt whose issuer lost Owner is closed without an audit row (no Owner to act as); the
  -- issue and use rows already name the grant. Upgrade path: a worker sweep acting as a service actor.
  IF v_actor IS NOT NULL THEN
    PERFORM public.account_recovery_audit(g.tenant_id, v_actor, 'owner', g.id, 'account_recovery_expired');
  END IF;
  RETURN true;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.account_recovery_expire(public.account_recovery_grants, uuid) FROM PUBLIC;--> statement-breakpoint

-- Pulihkan Akses (Owner, after a TOTP step-up checked by the app). Returns the grant id; the caller shows the token once.
CREATE FUNCTION public.account_recovery_issue(p_staff uuid, p_token_hash text, p_note text, p_minutes integer) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_account uuid;
  v_actor_account uuid;
  v_id uuid;
  g public.account_recovery_grants;
BEGIN
  SELECT * INTO a FROM public.staff_admin_lock();
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the Owner approves an account recovery' USING ERRCODE = '42501';
  END IF;
  IF p_staff IS NULL OR p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$'
     OR length(btrim(coalesce(p_note, ''))) NOT BETWEEN 10 AND 300 OR p_minutes IS NULL OR p_minutes NOT BETWEEN 5 AND 60 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid recovery request' USING ERRCODE = '22023';
  END IF;
  SELECT m.account_id INTO v_account
    FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
   WHERE s.tenant_id = a.tenant_id AND s.id = p_staff
     AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp());
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT m.account_id INTO v_actor_account
    FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
   WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id;
  IF p_staff = a.staff_id OR v_account = v_actor_account THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: nobody recovers their own account' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = a.tenant_id AND r.staff_id = p_staff AND r.role = 'owner') THEN
    RAISE EXCEPTION 'ERR_RECOVERY_OWNER: an Owner account is recovered through the vendor' USING ERRCODE = '42501';
  END IF;
  IF NOT public.account_recovery_single_clinic(a.tenant_id, v_account) THEN
    RAISE EXCEPTION 'ERR_RECOVERY_SHARED_ACCOUNT: the account is used outside this clinic' USING ERRCODE = '42501';
  END IF;
  -- An open grant past its deadline no longer blocks a new one.
  SELECT * INTO g FROM public.account_recovery_grants x WHERE x.account_id = v_account AND x.state = 'open' FOR UPDATE;
  IF FOUND THEN
    PERFORM public.account_recovery_expire(g, a.staff_id);
  END IF;
  BEGIN
    INSERT INTO public.account_recovery_grants (tenant_id, staff_id, account_id, token_hash, identity_note, issued_by, issued_at, expires_at)
    VALUES (a.tenant_id, p_staff, v_account, p_token_hash, btrim(p_note), a.staff_id, clock_timestamp(),
            clock_timestamp() + make_interval(mins => p_minutes))
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: an open recovery link exists for this account' USING ERRCODE = '55000';
  END;
  PERFORM public.audit_append('settings_change', 'account_recovery', v_id, 'success', 'account_recovery_issued');
  INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by) VALUES
    (a.tenant_id, 'account_recovery_issued', NULL, p_staff, NULL, 'account_recovery', v_id, a.staff_id),
    (a.tenant_id, 'account_recovery_issued', 'owner', NULL, NULL, 'account_recovery', v_id, a.staff_id);
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.account_recovery_issue(uuid, text, text, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.account_recovery_issue(uuid, text, text, integer) TO clinic_app;--> statement-breakpoint

-- Batalkan (Owner): an open grant closes as cancelled; one already past its deadline closes as expired instead. Returns the new state.
CREATE FUNCTION public.account_recovery_cancel(p_grant uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  g public.account_recovery_grants;
BEGIN
  SELECT * INTO a FROM public.staff_admin_lock();
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the Owner cancels an account recovery' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO g FROM public.account_recovery_grants x WHERE x.tenant_id = a.tenant_id AND x.id = p_grant FOR UPDATE;
  IF NOT FOUND OR g.state <> 'open' THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: no open recovery link' USING ERRCODE = 'P0002';
  END IF;
  IF public.account_recovery_expire(g, a.staff_id) THEN
    RETURN 'expired';
  END IF;
  UPDATE public.account_recovery_grants SET state = 'cancelled', closed_at = clock_timestamp(), closed_by = a.staff_id
   WHERE tenant_id = a.tenant_id AND id = g.id;
  PERFORM public.audit_append('settings_change', 'account_recovery', g.id, 'success', 'account_recovery_cancelled');
  RETURN 'cancelled';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.account_recovery_cancel(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.account_recovery_cancel(uuid) TO clinic_app;--> statement-breakpoint

-- The recovery link page (before sign-in, outside a tenant context): who and which clinic, for an open, unexpired grant only. Returns
-- the account id so the app can reset exactly that account (never shown).
CREATE FUNCTION public.account_recovery_lookup(p_token_hash text)
RETURNS TABLE (account_id uuid, display_name text, clinic text, email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the recovery link is read outside a tenant context' USING ERRCODE = '42501';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT g.account_id, s.display_name, t.legal_name, u.email
      FROM public.account_recovery_grants g
      JOIN public.staff s ON s.tenant_id = g.tenant_id AND s.id = g.staff_id
      JOIN public.tenants t ON t.id = g.tenant_id
      JOIN public.auth_user u ON u.id = g.account_id
     WHERE g.token_hash = p_token_hash AND g.state = 'open' AND g.expires_at > clock_timestamp();
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.account_recovery_lookup(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.account_recovery_lookup(text) TO clinic_app;--> statement-breakpoint

-- Using the link (outside a tenant context): called by the app while its auth-pool transaction holding the new password, the removed
-- authenticator and the ended sessions is still open (src/auth/server.ts recoverAccount): true commits that reset, false rolls it back.
-- A grant past its deadline is recorded as expired (and answers false); every other refusal answers false and changes nothing.
CREATE FUNCTION public.account_recovery_use(p_token_hash text, p_account uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid;
  g public.account_recovery_grants;
  v_role text;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the recovery link is used outside a tenant context' USING ERRCODE = '42501';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR p_account IS NULL THEN
    RETURN false;
  END IF;
  -- staff_access before the grant row (the order every access change takes), then every check on the wall clock.
  SELECT x.tenant_id INTO v_tenant FROM public.account_recovery_grants x WHERE x.token_hash = p_token_hash;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_tenant::text, 0));
  SELECT * INTO g FROM public.account_recovery_grants x WHERE x.token_hash = p_token_hash AND x.tenant_id = v_tenant FOR UPDATE;
  IF NOT FOUND OR g.state <> 'open' OR g.account_id <> p_account THEN
    RETURN false;
  END IF;
  IF public.account_recovery_expire(g, NULL) THEN
    RETURN false;
  END IF;
  -- The issuer still holds Owner; the target is an active member holding no Owner role, of this clinic only.
  IF NOT EXISTS (SELECT 1 FROM public.staff s
                   JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                   JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role = 'owner'
                  WHERE s.tenant_id = g.tenant_id AND s.id = g.issued_by
                    AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()))
     OR NOT EXISTS (SELECT 1 FROM public.staff s
                      JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                     WHERE s.tenant_id = g.tenant_id AND s.id = g.staff_id AND m.account_id = g.account_id
                       AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()))
     OR EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = g.tenant_id AND r.staff_id = g.staff_id AND r.role = 'owner')
     OR NOT public.account_recovery_single_clinic(g.tenant_id, g.account_id) THEN
    RETURN false;
  END IF;
  -- A role it can act in: a tenant-wide role, or a branch role with a branch (audit_append needs one for Level 3).
  SELECT r.role INTO v_role FROM public.staff_roles r
   WHERE r.tenant_id = g.tenant_id AND r.staff_id = g.staff_id
     AND (r.role IN ('admin_pusat','finance','central_cs','marketing','purchasing','auditor')
          OR EXISTS (SELECT 1 FROM public.staff_branches b WHERE b.tenant_id = r.tenant_id AND b.staff_role_id = r.id))
   ORDER BY r.role LIMIT 1;
  IF v_role IS NULL THEN
    RETURN false; -- a member with no role cannot act, so cannot be audited acting; nothing to recover into
  END IF;
  UPDATE public.account_recovery_grants SET state = 'used', closed_at = clock_timestamp()
   WHERE tenant_id = g.tenant_id AND id = g.id;
  -- Audited as the account holder acting in one of its roles (as an invitation acceptance is).
  PERFORM public.account_recovery_audit(g.tenant_id, g.staff_id, v_role, g.id, 'account_recovery_used');
  INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by) VALUES
    (g.tenant_id, 'account_recovery_used', NULL, g.staff_id, NULL, 'account_recovery', g.id, NULL),
    (g.tenant_id, 'account_recovery_used', 'owner', NULL, NULL, 'account_recovery', g.id, NULL);
  RETURN true;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.account_recovery_use(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.account_recovery_use(text, uuid) TO clinic_app;
