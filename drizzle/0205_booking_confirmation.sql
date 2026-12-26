-- P22 (R3; PR-67, UX-24, HYG-AUDIT-117): what the confirmation page of an online booking may name. public_booking_otp_verify_and_book answers with the
-- times only, and the page must not take the treatment and the branch from its own form or address, which the visitor can change. This reader answers with
-- the public slugs of the booked treatment, branch and requested doctor; the page looks their names up in the live public catalogue. Expand-only: one new
-- function, no table or earlier function changes.
-- It answers only for the booking of the caller: the clinic of the slug, the hash of the one-time intent token (its HttpOnly cookie) and the command key
-- the booking was made with must all belong to one finished booking. Anything else is the same not_found. No id, name, phone number, date of birth or code.
CREATE FUNCTION public.public_booking_confirmation(p_slug text, p_intent_hash text, p_command_key text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_t record;
  v_out jsonb;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: public booking runs unbound' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_t FROM public._public_booking_tenant(p_slug);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  SELECT jsonb_build_object('state', 'found', 'treatmentSlug', wf.public_slug, 'branchSlug', lower(b.code), 'doctorSlug', d.public_slug)
    INTO v_out
    FROM public.public_booking_intents i
    JOIN public.appointments ap ON ap.tenant_id = i.tenant_id AND ap.id = i.appointment_id
    JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
    JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
    LEFT JOIN public.public_web_fields wf ON wf.tenant_id = cv.tenant_id AND wf.item_id = cv.item_id
    LEFT JOIN public.doctor_listing_consents d ON d.tenant_id = i.tenant_id AND d.id = i.doctor_consent_id AND d.state = 'granted'
   WHERE i.tenant_id = v_t.tenant_id
     AND i.intent_hash = p_intent_hash
     AND i.command_key = p_command_key
     AND i.consumed_at IS NOT NULL;
  RETURN coalesce(v_out, jsonb_build_object('state', 'not_found'));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.public_booking_confirmation(text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.public_booking_confirmation(text, text, text) TO clinic_app;
