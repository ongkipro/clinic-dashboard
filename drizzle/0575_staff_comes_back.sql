-- 0575_staff_comes_back: rpeople (AU-people-settings-13, AU-people-settings-14).
-- 1. Terima Kembali. Somebody who left comes back as the same person: a new invitation (role, branches, first day) to the account they had; accepting it opens the ended
--    membership again. Permits, competence, commission and everything signed stay on the same staff row. The working time before the break and the roles of then are kept on
--    the invitation (previous_*), which is never deleted. The link works from the first day on, so access never starts earlier. Every session that was open when the first return invitation is made is listed as ended, so an old tablet stays out.
-- 2. The phone number of a colleague (staff_contacts), given with the invitation or on the record. Not a column of staff: that table is read by every role for the names.
--    Owner and Admin Pusat read phone and e-mail, a manager the phone of who works at their branch; nobody else.
-- 3. Somebody who comes back and forgot the password: Pulihkan Akses of the Owner (0181, identity check and authenticator step) works while a return invitation is open.
-- Expand-only: six empty columns, one table; staff_invite (0026) keeps its form and calls staff_invite_person; staff_invite_accept on the body of 0048, account_recovery_issue and account_recovery_use on 0181.
-- Rollback: the older image never sets the new columns; an open return invitation is then refused as before ("already a member" is asked by the old page only when it accepts).
ALTER TABLE public.staff_invitations ADD COLUMN phone text;--> statement-breakpoint
ALTER TABLE public.staff_invitations ADD COLUMN return_staff_id uuid;--> statement-breakpoint
ALTER TABLE public.staff_invitations ADD COLUMN start_on date;--> statement-breakpoint
ALTER TABLE public.staff_invitations ADD COLUMN previous_from timestamp with time zone;--> statement-breakpoint
ALTER TABLE public.staff_invitations ADD COLUMN previous_to timestamp with time zone;--> statement-breakpoint
ALTER TABLE public.staff_invitations ADD COLUMN previous_roles text[];--> statement-breakpoint
ALTER TABLE public.staff_invitations ADD CONSTRAINT staff_invitations_return_staff_fk FOREIGN KEY (tenant_id, return_staff_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.staff_invitations ADD CONSTRAINT staff_invitations_phone_check CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{7,14}$');--> statement-breakpoint
ALTER TABLE public.staff_invitations ADD CONSTRAINT staff_invitations_return_check CHECK ((return_staff_id IS NULL) = (start_on IS NULL)
  AND (return_staff_id IS NULL OR accepted_staff_id IS NULL OR accepted_staff_id = return_staff_id)
  AND (previous_from IS NULL) = (previous_to IS NULL) AND (previous_from IS NULL) = (previous_roles IS NULL)
  AND (previous_from IS NOT NULL) = (return_staff_id IS NOT NULL AND state = 'accepted'));--> statement-breakpoint
CREATE INDEX staff_invitations_return_idx ON public.staff_invitations (tenant_id, return_staff_id) WHERE return_staff_id IS NOT NULL;--> statement-breakpoint
GRANT SELECT (phone, return_staff_id, start_on, previous_from, previous_to, previous_roles) ON public.staff_invitations TO clinic_app;--> statement-breakpoint

CREATE TABLE public.staff_contacts (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  staff_id uuid NOT NULL,
  phone text,
  updated_by uuid NOT NULL,
  updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT staff_contacts_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT staff_contacts_staff_key UNIQUE (tenant_id, staff_id),
  CONSTRAINT staff_contacts_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT staff_contacts_staff_fk FOREIGN KEY (tenant_id, staff_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT staff_contacts_updated_by_fk FOREIGN KEY (tenant_id, updated_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT staff_contacts_phone_check CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{7,14}$')
);--> statement-breakpoint
-- No grant and no policy: read and written through the functions below only.
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.staff_contacts', 'tenant-shared', 'org', '{}', 'staff_phone_set, staff_invite_accept (src/modules/org/staff)', 'none; the staff member');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.staff_contacts', 'never');--> statement-breakpoint
ALTER TABLE public.staff_contacts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

-- One invitation. p_return null: a new person (as 0026). Otherwise the ended member comes back: e-mail and name come from their record, never from the caller.
CREATE FUNCTION public.staff_invite_person(p_email text, p_name text, p_roles text[], p_branches uuid[], p_token_hash text, p_days integer, p_phone text, p_return uuid, p_start date)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_id uuid;
  v_email text := lower(btrim(p_email));
  v_name text := btrim(p_name);
  v_phone text := NULLIF(btrim(p_phone), '');
  m public.memberships;
BEGIN
  SELECT * INTO a FROM public.staff_admin_lock();
  IF p_return IS NOT NULL THEN
    SELECT * INTO m FROM public.memberships WHERE tenant_id = a.tenant_id AND id = public.staff_target(a.tenant_id, a.staff_id, p_return) FOR UPDATE;
    IF NOT public.staff_admin_may_touch(a.tenant_id, a.role, p_return) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: this staff member is managed by the owner' USING ERRCODE = '42501';
    END IF;
    IF m.effective_to IS NULL OR m.effective_to > clock_timestamp() THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: still a member' USING ERRCODE = '55000';
    END IF;
    SELECT lower(u.email), s.display_name INTO v_email, v_name FROM public.staff s, public.auth_user u WHERE s.tenant_id = a.tenant_id AND s.id = p_return AND u.id = m.account_id;
    IF p_start IS NULL OR p_start NOT BETWEEN (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date AND (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date + 60 THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: invalid first day' USING ERRCODE = '22023';
    END IF;
  ELSIF p_start IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: invalid invitation' USING ERRCODE = '22023';
  END IF;
  -- NULL arrays first: NULL makes every later check unknown, and IF unknown does not raise.
  IF p_roles IS NULL OR p_days IS NULL OR v_email IS NULL OR p_token_hash IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: invalid invitation' USING ERRCODE = '22023';
  END IF;
  -- One row per role and branch (a duplicate would only fail later, at accept).
  p_roles := ARRAY(SELECT DISTINCT r FROM unnest(p_roles) r ORDER BY 1);
  IF cardinality(p_roles) = 0 OR EXISTS (SELECT 1 FROM unnest(p_roles) r WHERE r IS NULL OR r NOT IN
       ('owner','admin_pusat','finance','facility_head','records_officer','auditor','central_cs','marketing','purchasing',
        'manager','fo_cashier','bc','doctor','nurse','therapist','pharmacist'))
     OR length(v_email) > 254 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[a-z]{2,}$'
     OR length(coalesce(v_name, '')) NOT BETWEEN 2 AND 120 OR v_phone !~ '^\+[1-9][0-9]{7,14}$' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: invalid invitation' USING ERRCODE = '22023';
  END IF;
  p_branches := ARRAY(SELECT DISTINCT b FROM unnest(coalesce(p_branches, '{}')) b ORDER BY 1);
  IF p_days NOT BETWEEN 1 AND 14 THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: an invitation lasts 1 to 14 days' USING ERRCODE = '22023';
  END IF;
  IF a.role = 'admin_pusat' AND EXISTS (SELECT 1 FROM unnest(p_roles) r WHERE r NOT IN ('manager','fo_cashier','bc','doctor','nurse','therapist','pharmacist')) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: inviting this role needs the owner' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_roles) r WHERE r IN ('manager','facility_head','records_officer','fo_cashier','bc','doctor','nurse','therapist','pharmacist'))
     AND cardinality(p_branches) = 0 THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a branch role needs a branch' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_branches) b WHERE NOT EXISTS (SELECT 1 FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = b)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  -- An account has one membership per tenant: who has or had one is not invited as somebody new.
  IF p_return IS NULL AND EXISTS (SELECT 1 FROM public.memberships x JOIN public.auth_user u ON u.id = x.account_id
              WHERE x.tenant_id = a.tenant_id AND lower(u.email) = v_email) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already a member' USING ERRCODE = '55000';
  END IF;
  -- An expired invitation for this email no longer blocks a new one.
  UPDATE public.staff_invitations SET state = 'expired', closed_at = now()
   WHERE tenant_id = a.tenant_id AND email = v_email AND state = 'pending' AND expires_at <= now();
  -- Old sessions stay out: every session still open now is listed as ended for this membership, once per break (a second link must not end the sign-in made for the first).
  IF p_return IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.staff_invitations i WHERE i.tenant_id = a.tenant_id AND i.return_staff_id = p_return AND i.invited_at >= m.effective_to) THEN
    PERFORM public.staff_revoke(a.tenant_id, m.id, NULL, 'membership_ended', a.staff_id);
  END IF;
  BEGIN
    INSERT INTO public.staff_invitations (tenant_id, email, display_name, roles, branch_ids, token_hash, invited_by, expires_at, phone, return_staff_id, start_on)
    VALUES (a.tenant_id, v_email, v_name, p_roles, p_branches, p_token_hash, a.staff_id,
            greatest(now(), p_start::timestamp AT TIME ZONE 'Asia/Jakarta') + make_interval(days => p_days), v_phone, p_return, p_start)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: an invitation for this email is pending' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'staff_invitation', v_id, 'success', 'invitation_created');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_invite_person(text, text, text[], uuid[], text, integer, text, uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_invite_person(text, text, text[], uuid[], text, integer, text, uuid, date) TO clinic_app;--> statement-breakpoint
-- The form of 0026, for the image before this one and for its callers.
CREATE OR REPLACE FUNCTION public.staff_invite(p_email text, p_name text, p_roles text[], p_branches uuid[], p_token_hash text, p_days integer)
RETURNS uuid
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.staff_invite_person(p_email, p_name, p_roles, p_branches, p_token_hash, p_days, NULL, NULL, NULL)
$$;--> statement-breakpoint

-- Body of 0048; new: a return invitation opens the ended membership of the same person again, and the phone of the invitation goes to the record.
CREATE OR REPLACE FUNCTION public.staff_invite_accept(p_token_hash text, p_account uuid)
 RETURNS TABLE(tenant_id uuid, staff_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  inv public.staff_invitations;
  m public.memberships;
  v_email text;
  v_membership uuid;
  v_staff uuid;
  v_role text;
  v_role_id uuid;
  v_branch uuid;
  v_before text[];
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: accept runs outside a tenant context' USING ERRCODE = '42501';
  END IF;
  -- HYG-008a (R1-M3): staff_access before the invitation row (the order staff_end_membership ->
  -- staff_invitations_recheck uses), then the checks on the wall clock.
  -- An unknown token is refused at once (same generic answer); a token that appears later is
  -- not picked up by the locked re-read, which must name the tenant resolved here (review r1).
  SELECT i.tenant_id INTO v_role_id FROM public.staff_invitations i WHERE i.token_hash = p_token_hash;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invitation not valid' USING ERRCODE = 'P0002';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_role_id::text, 0));
  SELECT * INTO inv FROM public.staff_invitations i WHERE i.token_hash = p_token_hash AND i.tenant_id = v_role_id FOR UPDATE;
  IF NOT FOUND OR inv.state <> 'pending' OR inv.expires_at <= clock_timestamp()
     OR NOT public.staff_inviter_may_grant(inv.tenant_id, inv.invited_by, inv.roles) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invitation not valid' USING ERRCODE = 'P0002';
  END IF;
  SELECT email INTO v_email FROM public.auth_user WHERE id = p_account;
  IF NOT FOUND OR lower(v_email) <> inv.email THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the invitation is for another email' USING ERRCODE = '42501';
  END IF;
  SELECT x.* INTO m FROM public.memberships x WHERE x.tenant_id = inv.tenant_id AND x.account_id = p_account FOR UPDATE;
  IF inv.return_staff_id IS NULL THEN
    IF m.id IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already a member' USING ERRCODE = '55000';
    END IF;
    INSERT INTO public.memberships (tenant_id, account_id) VALUES (inv.tenant_id, p_account) RETURNING id INTO v_membership;
    INSERT INTO public.staff (tenant_id, membership_id, display_name) VALUES (inv.tenant_id, v_membership, inv.display_name) RETURNING id INTO v_staff;
  ELSE
    -- 0575: only the person the invitation names, and only while they are away.
    SELECT s.id INTO v_staff FROM public.staff s WHERE s.tenant_id = inv.tenant_id AND s.membership_id = m.id;
    IF v_staff IS DISTINCT FROM inv.return_staff_id OR m.effective_to IS NULL OR m.effective_to > clock_timestamp() THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already a member' USING ERRCODE = '55000';
    END IF;
    IF inv.start_on > (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_started' USING ERRCODE = '55000';
    END IF;
    v_before := ARRAY(SELECT r.role FROM public.staff_roles r WHERE r.tenant_id = inv.tenant_id AND r.staff_id = v_staff ORDER BY 1);
    -- The roles of before end here; what they may do now is the invitation. The staff row, permits and signed work stay.
    DELETE FROM public.staff_branches b WHERE b.tenant_id = inv.tenant_id AND b.staff_id = v_staff;
    DELETE FROM public.staff_roles r WHERE r.tenant_id = inv.tenant_id AND r.staff_id = v_staff;
    UPDATE public.memberships x SET effective_from = clock_timestamp(), effective_to = NULL WHERE x.tenant_id = inv.tenant_id AND x.id = m.id;
  END IF;
  FOREACH v_role IN ARRAY inv.roles LOOP
    INSERT INTO public.staff_roles (tenant_id, staff_id, role) VALUES (inv.tenant_id, v_staff, v_role) RETURNING id INTO v_role_id;
    IF v_role IN ('manager','facility_head','records_officer','fo_cashier','bc','doctor','nurse','therapist','pharmacist') THEN
      FOREACH v_branch IN ARRAY inv.branch_ids LOOP
        INSERT INTO public.staff_branches (tenant_id, staff_role_id, staff_id, role, branch_id) VALUES (inv.tenant_id, v_role_id, v_staff, v_role, v_branch);
      END LOOP;
    END IF;
  END LOOP;
  IF inv.phone IS NOT NULL THEN
    INSERT INTO public.staff_contacts (tenant_id, staff_id, phone, updated_by) VALUES (inv.tenant_id, v_staff, inv.phone, inv.invited_by)
    ON CONFLICT ON CONSTRAINT staff_contacts_staff_key DO UPDATE SET phone = excluded.phone, updated_by = excluded.updated_by, updated_at = clock_timestamp();
  END IF;
  UPDATE public.staff_invitations SET state = 'accepted', accepted_staff_id = v_staff, closed_at = now(),
         previous_from = CASE WHEN inv.return_staff_id IS NOT NULL THEN m.effective_from END, previous_to = CASE WHEN inv.return_staff_id IS NOT NULL THEN m.effective_to END,
         previous_roles = CASE WHEN inv.return_staff_id IS NOT NULL THEN v_before END
   WHERE id = inv.id;
  -- What they carried on themselves is theirs again: the notice "left behind" goes where nothing is left (as staff_end_membership_withdraw).
  IF inv.return_staff_id IS NOT NULL THEN
    UPDATE public.notifications n SET settled_at = clock_timestamp()
     WHERE n.tenant_id = inv.tenant_id AND n.subject_id = v_staff AND n.type = 'staff_left' AND n.acknowledged_at IS NULL AND n.settled_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.staff_work_items(inv.tenant_id, v_staff, NULL, NULL) w WHERE w.branch_id IS NOT DISTINCT FROM n.branch_id);
  END IF;
  -- The acceptance is audited as the new staff member acting in its first invited role
  -- (at its first branch for a branch role); the context is bound only for this call.
  v_role := inv.roles[1];
  PERFORM set_config('app.tenant_id', inv.tenant_id::text, true),
          set_config('app.staff_id', v_staff::text, true),
          set_config('app.roles', v_role, true),
          set_config('app.active_branch_id',
            CASE WHEN v_role IN ('manager','facility_head','records_officer','fo_cashier','bc','doctor','nurse','therapist','pharmacist')
                 THEN inv.branch_ids[1]::text ELSE '' END, true);
  PERFORM public.audit_append('settings_change', 'staff_invitation', inv.id, 'success', 'invitation_accepted');
  PERFORM set_config('app.tenant_id', '', true), set_config('app.staff_id', '', true),
          set_config('app.roles', '', true), set_config('app.active_branch_id', '', true);
  RETURN QUERY SELECT inv.tenant_id, v_staff;
END
$function$;--> statement-breakpoint

-- For the holder of an open link: for somebody who worked here before, the first day (null: a new person), and whether this sign-in is one of those that ended with the
-- old membership: then they sign in once more before accepting, or the clinic would stay closed for that session.
CREATE FUNCTION public.invitation_return(p_token_hash text, p_session uuid) RETURNS TABLE (start_on date, started boolean, old_session boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT i.start_on, i.start_on <= (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date, p_session IS NOT NULL AND public.staff_session_revoked(s.membership_id, p_session)
    FROM public.staff_invitations i JOIN public.staff s ON s.tenant_id = i.tenant_id AND s.id = i.return_staff_id
   WHERE i.token_hash = p_token_hash AND i.state = 'pending' AND i.expires_at > now()
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.invitation_return(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.invitation_return(text, uuid) TO clinic_app;--> statement-breakpoint

-- May this role look after the phone of this colleague? A manager: who works at a branch of theirs. Internal.
CREATE FUNCTION public.staff_contact_reach(p_tenant uuid, p_role text, p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.staff s WHERE s.tenant_id = p_tenant AND s.id = p_staff) AND (p_role IN ('owner','admin_pusat')
      OR p_role = 'manager' AND EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = p_tenant AND sb.staff_id = p_staff AND public.app_branch_allowed(sb.branch_id)))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_contact_reach(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.staff_contact_get(p_staff uuid) RETURNS TABLE (phone text, email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: contact of staff' USING ERRCODE = '42501';
  END IF;
  IF NOT public.staff_contact_reach(a.tenant_id, a.role, p_staff) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN QUERY SELECT c.phone, CASE WHEN a.role IN ('owner','admin_pusat') THEN u.email END
    FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id JOIN public.auth_user u ON u.id = m.account_id
    LEFT JOIN public.staff_contacts c ON c.tenant_id = s.tenant_id AND c.staff_id = s.id
   WHERE s.tenant_id = a.tenant_id AND s.id = p_staff;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_contact_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_contact_get(uuid) TO clinic_app;--> statement-breakpoint
-- Null takes the number away. It opens nothing (sign-in goes by e-mail), so the manager may keep it right too; the audit row names the person, never the number.
CREATE FUNCTION public.staff_phone_set(p_staff uuid, p_phone text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_phone text := NULLIF(btrim(p_phone), '');
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','admin_pusat','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: contact of staff' USING ERRCODE = '42501';
  END IF;
  IF NOT public.staff_contact_reach(a.tenant_id, a.role, p_staff) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_phone !~ '^\+[1-9][0-9]{7,14}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: phone' USING ERRCODE = '22023';
  END IF;
  IF v_phone IS NOT DISTINCT FROM (SELECT c.phone FROM public.staff_contacts c WHERE c.tenant_id = a.tenant_id AND c.staff_id = p_staff) THEN
    RETURN;
  END IF;
  INSERT INTO public.staff_contacts (tenant_id, staff_id, phone, updated_by) VALUES (a.tenant_id, p_staff, v_phone, a.staff_id)
  ON CONFLICT ON CONSTRAINT staff_contacts_staff_key DO UPDATE SET phone = excluded.phone, updated_by = excluded.updated_by, updated_at = clock_timestamp();
  PERFORM public.audit_append('settings_change', 'staff', p_staff, 'success', 'staff_phone_changed');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_phone_set(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_phone_set(uuid, text) TO clinic_app;--> statement-breakpoint

-- Pulihkan Akses while a return invitation is open. Bodies of 0181; the checks on who issues, the identity note and the shared account are unchanged.
CREATE FUNCTION public.staff_return_open(p_tenant uuid, p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.staff_invitations i WHERE i.tenant_id = p_tenant AND i.return_staff_id = p_staff AND i.state = 'pending' AND i.expires_at > clock_timestamp())
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_return_open(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.account_recovery_issue(p_staff uuid, p_token_hash text, p_note text, p_minutes integer) RETURNS uuid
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
     AND (m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()) OR public.staff_return_open(a.tenant_id, p_staff));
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
CREATE OR REPLACE FUNCTION public.account_recovery_use(p_token_hash text, p_account uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid;
  g public.account_recovery_grants;
  v_role text;
  v_away boolean;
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
                       AND (m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()) OR public.staff_return_open(g.tenant_id, g.staff_id)))
     OR EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = g.tenant_id AND r.staff_id = g.staff_id AND r.role = 'owner')
     OR NOT public.account_recovery_single_clinic(g.tenant_id, g.account_id) THEN
    RETURN false;
  END IF;
  -- 0575: away, with an open return invitation: they cannot act here yet, so the use is audited in the name of the Owner who issued it.
  v_away := NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                         WHERE s.tenant_id = g.tenant_id AND s.id = g.staff_id AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()));
  -- A role it can act in: a tenant-wide role, or a branch role with a branch (audit_append needs one for Level 3).
  SELECT r.role INTO v_role FROM public.staff_roles r
   WHERE r.tenant_id = g.tenant_id AND r.staff_id = g.staff_id
     AND (r.role IN ('admin_pusat','finance','central_cs','marketing','purchasing','auditor')
          OR EXISTS (SELECT 1 FROM public.staff_branches b WHERE b.tenant_id = r.tenant_id AND b.staff_role_id = r.id))
   ORDER BY r.role LIMIT 1;
  IF v_role IS NULL AND NOT v_away THEN
    RETURN false; -- a member with no role cannot act, so cannot be audited acting; nothing to recover into
  END IF;
  UPDATE public.account_recovery_grants SET state = 'used', closed_at = clock_timestamp()
   WHERE tenant_id = g.tenant_id AND id = g.id;
  -- Audited as the account holder acting in one of its roles (as an invitation acceptance is).
  PERFORM public.account_recovery_audit(g.tenant_id, CASE WHEN v_away THEN g.issued_by ELSE g.staff_id END, CASE WHEN v_away THEN 'owner' ELSE v_role END, g.id, 'account_recovery_used');
  INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by) VALUES
    (g.tenant_id, 'account_recovery_used', NULL, g.staff_id, NULL, 'account_recovery', g.id, NULL),
    (g.tenant_id, 'account_recovery_used', 'owner', NULL, NULL, 'account_recovery', g.id, NULL);
  RETURN true;
END
$$;
