-- clearing_other_chat (e-goods-check): contact_clearing_expire (on 0551). Two leads with the same typed number, one of them on the chat of another number: since
-- 0523 a fresh message of the clinic in that chat was neither a contact nor "not recorded yet", so both leads could be cleared at once. It is asked for there too.
CREATE OR REPLACE FUNCTION public.contact_clearing_expire(p_lead uuid, p_conversation uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- One person whose period is over, cleared by a privacy officer after a check (a payment proof in a chat is only seen by a person). Refused while no
-- rule is in force, and (0334) before 3x24 hours after the recorded notice. No "do not contact" mark: this person never asked for one.
DECLARE
  a record := public.privacy_actor('data_request');
  z record;
  n record;
  v_months integer := public.contact_clearing_months(a.tenant_id, (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date);
  v_now timestamptz;
  v_last timestamptz;
  v_branch uuid;
  v_cleared uuid;
  v_id uuid;
  v_chats uuid[];
BEGIN
  IF num_nonnulls(p_lead, p_conversation) <> 1 OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'told' - 'nothing_open' <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: clearing' USING ERRCODE = '22023';
  END IF;
  IF v_months IS NULL THEN
    RAISE EXCEPTION 'ERR_GATE_CLOSED: clearing_off' USING ERRCODE = '42501';
  END IF;
  IF p_lead IS NOT NULL THEN
    SELECT l.branch_id, l.clearing_id INTO v_branch, v_cleared FROM public.leads l WHERE l.tenant_id = a.tenant_id AND l.id = p_lead;
  ELSE
    SELECT c.branch_id, c.clearing_id INTO v_branch, v_cleared FROM public.conversations c WHERE c.tenant_id = a.tenant_id AND c.id = p_conversation;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: lead or chat not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_cleared IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_cleared' USING ERRCODE = '55000';
  END IF;
  IF (p -> 'nothing_open') IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: nothing_open' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.conversations c WHERE c.tenant_id = a.tenant_id
     AND c.id = ANY ((SELECT s.conversations FROM public.contact_clearing_scope(a.tenant_id, p_lead, p_conversation) s)::uuid[]) ORDER BY c.id FOR UPDATE;
  SELECT * INTO z FROM public.contact_clearing_scope(a.tenant_id, p_lead, p_conversation);
  IF z.blocked IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_%', CASE z.blocked WHEN 'patient' THEN 'is_patient' ELSE z.blocked END USING ERRCODE = '55000';
  END IF;
  IF public.contact_clearing_asked(a.tenant_id, z.leads, z.conversations) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_asked' USING ERRCODE = '55000';
  END IF;
  v_now := clock_timestamp();
  v_last := public.contact_clearing_last(a.tenant_id, z.leads, z.conversations);
  IF v_last >= v_now - make_interval(months => v_months) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_recent' USING ERRCODE = '55000';
  END IF;
  -- a message of the clinic that no notice explains yet: it may be the one that tells the person, so it is recorded before anything is cleared
  -- (0568) also in the chat of another number that a lead of this person belongs to: the same chats as contact_clearing_last
  v_chats := z.conversations || ARRAY(SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = a.tenant_id AND l.id = ANY (z.leads) AND l.conversation_id IS NOT NULL);
  IF EXISTS (SELECT 1 FROM (SELECT c.last_outbound_at AS at FROM public.conversations c WHERE c.tenant_id = a.tenant_id AND c.id = ANY (v_chats)
                            UNION ALL SELECT m.created_at FROM public.messages m WHERE m.tenant_id = a.tenant_id AND m.conversation_id = ANY (v_chats) AND m.direction = 'out') o
              WHERE o.at >= v_now - interval '7 days'
                AND NOT EXISTS (SELECT 1 FROM public.contact_clearing_notices x WHERE x.tenant_id = a.tenant_id AND (x.lead_id = ANY (z.leads) OR x.conversation_id = ANY (v_chats))
                                   AND x.outcome <> 'keep' AND o.at BETWEEN x.told_at - CASE x.outcome WHEN 'told' THEN interval '7 days' ELSE interval '1 day' END AND x.told_at + interval '1 hour')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_unrecorded' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO n FROM public.contact_clearing_told(a.tenant_id, z.leads, z.conversations, v_last);
  IF n.told_at IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_not_told' USING ERRCODE = '55000';
  END IF;
  IF n.opens_at > v_now THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_told_recently' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.contact_clearings (tenant_id, branch_id, kind, lead_id, conversation_id, asked_at, due_at, created_by, created_as, created_at, last_contact_at)
  VALUES (a.tenant_id, v_branch, 'expired', p_lead, p_conversation, v_now, v_now + interval '72 hours', a.staff_id, a.role, v_now, v_last) RETURNING id INTO v_id;
  PERFORM public.contact_clearing_apply(a, v_id, z.leads, z.conversations, NULL, n.channel, NULL, 'tidak_merespons', v_now);
  PERFORM public.audit_append('settings_change', 'contact_clearing', v_id, 'success', 'contact_expired');
  RETURN v_id;
END $function$;
