-- 0441_invitation_closed_clinic: a-join. Expand-only: two function bodies, no table and no row changed.
-- A clinic that is closed takes in nobody: an invitation still open at the closing could be accepted and made a member of the closed clinic. The rule stands
-- in staff_inviter_may_grant (body of 0026), which staff_invite_accept asks under its lock. staff_invite_lookup (body of 0026) asks it as well, so a link
-- whose inviter may no longer invite reads as "tidak berlaku lagi" when it is opened, not only after a password was typed.
CREATE OR REPLACE FUNCTION public.staff_inviter_may_grant(p_tenant uuid, p_inviter uuid, p_roles text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.tenants_registry g WHERE g.id = p_tenant AND g.lifecycle_state <> 'closed')
     AND EXISTS (
    SELECT 1 FROM public.staff s
      JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
      JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id
     WHERE s.tenant_id = p_tenant AND s.id = p_inviter
       AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
       AND (r.role = 'owner'
            OR r.role = 'admin_pusat' AND p_roles <@ ARRAY['manager','fo_cashier','bc','doctor','nurse','therapist','pharmacist']))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.staff_invite_lookup(p_token_hash text) RETURNS TABLE (email text, display_name text, clinic text, roles text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT i.email, i.display_name, t.legal_name, i.roles
    FROM public.staff_invitations i JOIN public.tenants t ON t.id = i.tenant_id
   WHERE i.token_hash = p_token_hash AND i.state = 'pending' AND i.expires_at > now()
     AND public.staff_inviter_may_grant(i.tenant_id, i.invited_by, i.roles)
$$;
