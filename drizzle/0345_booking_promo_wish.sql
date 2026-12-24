-- 0345_booking_promo_wish: q-privacy
-- Decision 9 (DECIDED-q-privacy.md): the online booking form has an empty promo box. Ticking it is a WISH, not the consent: the clinic's own promo text was
-- not shown there, so the desk reads the text to the patient and records the consent (consent_grant, 18 or older). Expand only.
ALTER TABLE public.public_booking_intents ADD COLUMN promo_wish_at timestamptz;
--> statement-breakpoint
CREATE FUNCTION public.public_booking_promo_wish(p_slug text, p_intent_hash text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
DECLARE
  v_t record;
BEGIN
  -- It follows public_booking_otp_request in the same transaction, which has bound this clinic (no staff); any other binding is refused.
  SELECT * INTO v_t FROM public._public_booking_tenant(p_slug);
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF public.app_staff_id() IS NOT NULL OR public.app_tenant_id() IS DISTINCT FROM v_t.tenant_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: public booking only' USING ERRCODE = '42501';
  END IF;
  UPDATE public.public_booking_intents i SET promo_wish_at = clock_timestamp()
   WHERE i.tenant_id = v_t.tenant_id AND i.intent_hash = p_intent_hash AND i.consumed_at IS NULL AND i.purged_at IS NULL AND i.promo_wish_at IS NULL;
  RETURN FOUND;
END $function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.public_booking_promo_wish(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.public_booking_promo_wish(text, text) TO clinic_app;
--> statement-breakpoint
CREATE FUNCTION public.patient_promo_wish(p_patient uuid) RETURNS timestamptz LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
-- When this patient last asked for promos in an online booking, for the roles that record consents. NULL when there is nothing to ask: under 18, already
-- agreed, or stopped or withdrawn after the wish.
DECLARE
  t uuid := public.app_tenant_id();
  v_ids uuid[];
  v_at timestamptz;
BEGIN
  IF t IS NULL OR public.app_staff_id() IS NULL OR NOT public.app_role_in(ARRAY['fo_cashier','central_cs','bc','doctor','records_officer','manager']) THEN
    RETURN NULL;
  END IF;
  v_ids := public.patient_cluster(t, p_patient);
  SELECT max(i.promo_wish_at) INTO v_at FROM public.public_booking_intents i JOIN public.appointments a ON a.tenant_id = i.tenant_id AND a.id = i.appointment_id
   WHERE i.tenant_id = t AND i.promo_wish_at IS NOT NULL AND a.patient_id = ANY (v_ids);
  IF v_at IS NULL OR EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = t AND p.id = p_patient AND p.birth_date > ((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date - interval '18 years')::date)
     OR EXISTS (SELECT 1 FROM public.consents k WHERE k.tenant_id = t AND k.patient_id = ANY (v_ids) AND k.purpose = 'marketing_wa' AND (k.withdrawn_at IS NULL OR k.withdrawn_at >= v_at))
     OR EXISTS (SELECT 1 FROM public.conversations c WHERE c.tenant_id = t AND c.stop_requested_at >= v_at AND (c.patient_id = ANY (v_ids) OR public.promo_number_recorded(t, p_patient, c.contact_wa_id))) THEN
    RETURN NULL;
  END IF;
  RETURN v_at;
END $function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_promo_wish(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_promo_wish(uuid) TO clinic_app;
