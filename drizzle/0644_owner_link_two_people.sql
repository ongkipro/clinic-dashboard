-- 0644_owner_link_two_people: z-sec-entry
-- DEC-033, TEN-17: the Owner's link makes its holder the clinic's only Owner, so two people of KlinikMu stand between it and a clinic. 0613 gave it to the
-- one who asked, who also types the name and the mail address: after one ordinary approval that person could join the clinic alone, without a support
-- session. The door is closed: the link is the approver's, and a lost one means cancel and ask again. The column handed_at stays (expand only) and is never
-- written any more.
REVOKE EXECUTE ON FUNCTION public.vendor_console_owner_invite_copy(text, text, uuid, text) FROM clinic_vendor;
--> statement-breakpoint
-- The approved secret stays as it was approved (the rule of 0040).
CREATE OR REPLACE FUNCTION public.tenant_owner_invitations_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'owner invitations are never deleted' USING ERRCODE = '42501';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.email, NEW.display_name, NEW.requested_by, NEW.requested_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.email, OLD.display_name, OLD.requested_by, OLD.requested_at)
     OR NOT (OLD.state = 'pending' AND NEW.state IN ('issued','cancelled')
             OR OLD.state = 'issued' AND NEW.state IN ('accepted','cancelled','expired')
                AND (NEW.approved_by, NEW.approved_at, NEW.token_hash, NEW.expires_at)
                    IS NOT DISTINCT FROM (OLD.approved_by, OLD.approved_at, OLD.token_hash, OLD.expires_at)) THEN
    RAISE EXCEPTION 'an owner invitation only moves forward' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
