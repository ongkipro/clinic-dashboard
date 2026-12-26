-- 0421_invitation_cards: a-join
-- The invitation page says who invites and until when, and for a branch role in which branches. New functions beside the lookups, which keep
-- their shape: the holder of an open link only, never an answer for a link that is used, withdrawn or expired.
CREATE FUNCTION public.invitation_card(p_token_hash text) RETURNS TABLE (invited_by text, branches text[], expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT s.display_name,
         CASE WHEN i.roles && ARRAY['manager','facility_head','records_officer','fo_cashier','bc','doctor','nurse','therapist','pharmacist']
              THEN ARRAY(SELECT b.name FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = ANY (i.branch_ids) ORDER BY b.name)
              ELSE '{}'::text[] END,
         i.expires_at
    FROM public.staff_invitations i JOIN public.staff s ON s.tenant_id = i.tenant_id AND s.id = i.invited_by
   WHERE i.token_hash = p_token_hash AND i.state = 'pending' AND i.expires_at > now()
  UNION ALL
  -- The first Owner: invited by the product's team, whose names are not told on the clinic host.
  SELECT NULL::text, '{}'::text[], o.expires_at
    FROM public.tenant_owner_invitations o
   WHERE o.token_hash = p_token_hash AND o.state = 'issued' AND o.expires_at > now()
     AND NOT public.tenant_has_role(o.tenant_id, 'owner')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.invitation_card(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.invitation_card(text) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.vendor_staff_invitation_card(p_token_hash text) RETURNS TABLE (invited_by text, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT s.display_name, i.expires_at
    FROM public.vendor_staff_invitations i JOIN public.vendor_staff s ON s.id = i.invited_by
   WHERE i.token_hash = p_token_hash AND i.state = 'pending' AND i.expires_at > now()
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_staff_invitation_card(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_staff_invitation_card(text) TO clinic_vendor;
