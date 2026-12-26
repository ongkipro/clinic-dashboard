-- 0442_otp_resend_once: c-check-api. REVIEW_REQUIRED (auth: booking code).
-- Six requests for another code at the same moment sent six messages: the wait of 60 seconds and the limit of five were counted only after the send.
-- Bodies of 0137. prepare now takes the minute and counts the send before it happens; commit only puts the new code in place.
-- A send that fails keeps the old code valid, as before, and now waits a minute like any other.
CREATE OR REPLACE FUNCTION public.public_booking_otp_resend_prepare(
  p_slug text,
  p_intent_hash text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz;
  v_t record;
  v_intent public.public_booking_intents;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: public booking runs unbound' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_t FROM public._public_booking_tenant(p_slug);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  PERFORM set_config('app.tenant_id', v_t.tenant_id::text, true);
  PERFORM public.real_patient_gate_assert(v_t.tenant_id);
  IF NOT public.tenant_capability('new_booking') THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  SELECT * INTO v_intent
    FROM public.public_booking_intents i
   WHERE i.tenant_id = v_t.tenant_id AND i.intent_hash = p_intent_hash
     FOR UPDATE;
  v_now := clock_timestamp(); -- after the lock
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;
  IF v_intent.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: intent_already_used' USING ERRCODE = '55000';
  END IF;
  IF v_intent.otp_attempts >= 5 THEN
    IF v_intent.purged_at IS NULL THEN
      UPDATE public.public_booking_intents
         SET phone_e164 = NULL, patient_name = NULL, birth_date = NULL, sex = NULL, purged_at = v_now
       WHERE id = v_intent.id;
    END IF;
    RETURN jsonb_build_object('state', 'otp_locked');
  END IF;
  -- Enforce absolute 15-minute server-side intent lifetime under row lock (never revive aged intents).
  IF v_intent.purged_at IS NOT NULL OR v_intent.phone_e164 IS NULL OR v_intent.created_at + interval '15 minutes' <= v_now THEN
    IF v_intent.purged_at IS NULL THEN
      UPDATE public.public_booking_intents
         SET phone_e164 = NULL, patient_name = NULL, birth_date = NULL, sex = NULL, purged_at = v_now
       WHERE id = v_intent.id;
    END IF;
    RETURN jsonb_build_object('state', 'otp_expired');
  END IF;
  IF v_intent.resend_count >= 5 THEN
    RAISE EXCEPTION 'ERR_RATE_LIMITED: resend_limit' USING ERRCODE = '55000';
  END IF;
  IF v_now - v_intent.last_sent_at < interval '60 seconds' THEN
    RAISE EXCEPTION 'ERR_RATE_LIMITED: resend_cooldown' USING ERRCODE = '55000';
  END IF;
  -- The send that follows is counted here, under the row lock: a second request at the same moment finds the minute already taken.
  UPDATE public.public_booking_intents SET resend_count = resend_count + 1, last_sent_at = v_now WHERE id = v_intent.id;

  RETURN jsonb_build_object(
    'state', 'ready',
    'deliveryPhone', v_intent.phone_e164
  );
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.public_booking_otp_resend_commit(
  p_slug text,
  p_intent_hash text,
  p_new_otp_hash text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_t record;
  v_intent public.public_booking_intents;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: public booking runs unbound' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_t FROM public._public_booking_tenant(p_slug);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  PERFORM set_config('app.tenant_id', v_t.tenant_id::text, true);
  PERFORM public.real_patient_gate_assert(v_t.tenant_id);
  IF NOT public.tenant_capability('new_booking') THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  SELECT * INTO v_intent
    FROM public.public_booking_intents i
   WHERE i.tenant_id = v_t.tenant_id AND i.intent_hash = p_intent_hash
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;
  IF v_intent.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: intent_already_used' USING ERRCODE = '55000';
  END IF;
  IF v_intent.otp_attempts >= 5 THEN
    IF v_intent.purged_at IS NULL THEN
      UPDATE public.public_booking_intents
         SET phone_e164 = NULL, patient_name = NULL, birth_date = NULL, sex = NULL, purged_at = v_now
       WHERE id = v_intent.id;
    END IF;
    RETURN jsonb_build_object('state', 'otp_locked');
  END IF;
  IF v_intent.purged_at IS NOT NULL OR v_intent.phone_e164 IS NULL OR v_intent.created_at + interval '15 minutes' <= v_now THEN
    IF v_intent.purged_at IS NULL THEN
      UPDATE public.public_booking_intents
         SET phone_e164 = NULL, patient_name = NULL, birth_date = NULL, sex = NULL, purged_at = v_now
       WHERE id = v_intent.id;
    END IF;
    RETURN jsonb_build_object('state', 'otp_expired');
  END IF;

  -- Preserve cumulative otp_attempts (never reset on resend) and original ip_hash.
  UPDATE public.public_booking_intents
     SET otp_hash = p_new_otp_hash,
         otp_expires_at = v_now + interval '5 minutes'
   WHERE id = v_intent.id;

  RETURN jsonb_build_object(
    'state', 'otp_sent',
    'expiresAt', to_char((v_now + interval '5 minutes') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'resendCount', v_intent.resend_count
  );
END
$$;
