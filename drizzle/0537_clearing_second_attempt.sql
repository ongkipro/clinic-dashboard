-- clearing_second_attempt (e-goods): after the second outside reading of 0523 (packet e-goods-r2-privacy, REVIEW-e-goods.md).
-- contact_clearing_notice (on 0334): a second attempt that did not reach the person either can be recorded. It was refused as already recorded, and since
-- 0523 nothing is cleared while the message of that attempt is not recorded. The same attempt twice (within the hour) is still refused.
CREATE OR REPLACE FUNCTION public.contact_clearing_notice(p_lead uuid, p_conversation uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- Step 1 of clearing by time: the officer records that this person was told (when, through what), could not be reached, or asked to keep the data.
DECLARE
  a record := public.privacy_actor('data_request');
  z record;
  v_now timestamptz := clock_timestamp();
  v_months integer := public.contact_clearing_months(a.tenant_id, (v_now AT TIME ZONE 'Asia/Jakarta')::date);
  v_last timestamptz;
  v_told timestamptz;
  v_cleared uuid;
  v_id uuid;
BEGIN
  IF num_nonnulls(p_lead, p_conversation) <> 1 OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - ARRAY['outcome','channel','told_at'] <> '{}'::jsonb
     OR coalesce(p ->> 'outcome', '') NOT IN ('told','unreachable','keep') OR coalesce(p ->> 'channel', '') NOT IN ('whatsapp','phone','in_person','letter') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: notice' USING ERRCODE = '22023';
  END IF;
  IF v_months IS NULL THEN
    RAISE EXCEPTION 'ERR_GATE_CLOSED: clearing_off' USING ERRCODE = '42501';
  END IF;
  BEGIN
    v_told := coalesce((p ->> 'told_at')::timestamptz, v_now);
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    v_told := NULL;
  END;
  IF p_lead IS NOT NULL THEN
    SELECT l.clearing_id INTO v_cleared FROM public.leads l WHERE l.tenant_id = a.tenant_id AND l.id = p_lead;
  ELSE
    SELECT c.clearing_id INTO v_cleared FROM public.conversations c WHERE c.tenant_id = a.tenant_id AND c.id = p_conversation;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: lead or chat not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_cleared IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_cleared' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO z FROM public.contact_clearing_scope(a.tenant_id, p_lead, p_conversation);
  IF z.blocked = 'patient' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_is_patient' USING ERRCODE = '55000';
  END IF;
  v_last := public.contact_clearing_last(a.tenant_id, z.leads, z.conversations);
  IF v_last >= v_now - make_interval(months => v_months) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_recent' USING ERRCODE = '55000';
  END IF;
  IF v_told IS NULL OR v_told > v_now OR v_told < v_now - interval '30 days' OR v_told < v_last THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: told_at' USING ERRCODE = '22023';
  END IF;
  IF p ->> 'outcome' <> 'keep' AND EXISTS (SELECT 1 FROM public.contact_clearing_told(a.tenant_id, z.leads, z.conversations, v_last) n WHERE n.told_at IS NOT NULL AND n.outcome = p ->> 'outcome'
       AND (n.outcome = 'told' OR v_told <= n.told_at + interval '1 hour')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_told_already' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.contact_clearing_notices (tenant_id, lead_id, conversation_id, outcome, channel, told_at, told_by, told_as)
  VALUES (a.tenant_id, p_lead, p_conversation, p ->> 'outcome', p ->> 'channel', v_told, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'contact_clearing_notice', v_id, 'success', 'contact_notice_' || (p ->> 'outcome'));
  RETURN v_id;
END $function$;
