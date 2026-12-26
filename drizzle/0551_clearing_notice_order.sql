-- clearing_notice_order (e-goods): after the third outside reading (packet e-goods-r3-clearing, REVIEW-e-goods.md). Several attempts to tell one person:
-- contact_clearing_notice (on 0537): an earlier attempt can be recorded after a later one; contact_clearing_last and contact_clearing_expire (on 0523): when
-- the person was reached in the end, the unanswered messages of the 7 days before are the attempts, not a new contact that starts the period again.
CREATE OR REPLACE FUNCTION public.contact_clearing_last(p_tenant uuid, p_leads uuid[], p_conversations uuid[]) RETURNS timestamptz LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  -- The last contact of this person. A message of the clinic counts, except the one that tells about the clearing: sent within the day before a recorded notice
  -- (7 days when the person was reached in the end; or the hour after), or, while the person was not told in this round, in the last 7 days (so that the officer has the time to record it). A round starts with
  -- the last contact before those 7 days. "Keep my data" counts from its record.
  WITH n AS (SELECT x.outcome, x.told_at, x.created_at FROM public.contact_clearing_notices x WHERE x.tenant_id = p_tenant AND (x.lead_id = ANY (p_leads) OR x.conversation_id = ANY (p_conversations)
       OR x.conversation_id IN (SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (p_leads)))),
  c AS (SELECT k.* FROM public.conversations k WHERE k.tenant_id = p_tenant
       AND (k.id = ANY (p_conversations) OR k.id IN (SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (p_leads)))),
  o AS (SELECT q.at, q.at >= clock_timestamp() - interval '7 days' AS fresh
          FROM (SELECT c.last_outbound_at AS at FROM c UNION ALL SELECT m.created_at FROM public.messages m JOIN c ON m.conversation_id = c.id WHERE m.tenant_id = p_tenant AND m.direction = 'out') q
         WHERE NOT EXISTS (SELECT 1 FROM n WHERE n.outcome <> 'keep' AND q.at BETWEEN n.told_at - CASE n.outcome WHEN 'told' THEN interval '7 days' ELSE interval '1 day' END AND n.told_at + interval '1 hour')),
  s AS (SELECT max(x.at) AS at FROM (
    SELECT greatest(c.created_at, c.last_inbound_at, c.stop_requested_at) AS at FROM c
    UNION ALL SELECT o.at FROM o WHERE NOT o.fresh
    UNION ALL SELECT greatest(l.created_at, l.updated_at) FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (p_leads)
    UNION ALL SELECT e.created_at FROM public.lead_events e WHERE e.tenant_id = p_tenant AND e.lead_id = ANY (p_leads)
    UNION ALL SELECT n.created_at FROM n WHERE n.outcome = 'keep') x)
  SELECT greatest(s.at, (SELECT max(o.at) FROM o WHERE o.fresh AND EXISTS (SELECT 1 FROM n WHERE n.outcome = 'told' AND n.told_at >= s.at))) FROM s
$$;--> statement-breakpoint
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
  IF EXISTS (SELECT 1 FROM (SELECT c.last_outbound_at AS at FROM public.conversations c WHERE c.tenant_id = a.tenant_id AND c.id = ANY (z.conversations)
                            UNION ALL SELECT m.created_at FROM public.messages m WHERE m.tenant_id = a.tenant_id AND m.conversation_id = ANY (z.conversations) AND m.direction = 'out') o
              WHERE o.at >= v_now - interval '7 days'
                AND NOT EXISTS (SELECT 1 FROM public.contact_clearing_notices x WHERE x.tenant_id = a.tenant_id AND (x.lead_id = ANY (z.leads) OR x.conversation_id = ANY (z.conversations))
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
END $function$;--> statement-breakpoint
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
       AND (n.outcome = 'told' OR v_told BETWEEN n.told_at - interval '1 hour' AND n.told_at + interval '1 hour')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_told_already' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.contact_clearing_notices (tenant_id, lead_id, conversation_id, outcome, channel, told_at, told_by, told_as)
  VALUES (a.tenant_id, p_lead, p_conversation, p ->> 'outcome', p ->> 'channel', v_told, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'contact_clearing_notice', v_id, 'success', 'contact_notice_' || (p ->> 'outcome'));
  RETURN v_id;
END $function$;
