-- 0264_timed_clearing_draft: c-base-2
-- Clearing by time (ACCESS-12, -13, -14, -15), as a draft that is SWITCHED OFF: data_clearing_rules is empty, and without a rule in force nothing is
-- cleared by time. Privacy officers see which chats and leads of people who never became a patient had no contact for 24 months; with a rule one of
-- them clears each person after a check. The daily job empties old demo applications. A lawyer first confirms the periods and how people are told.
CREATE TABLE public.data_clearing_rules (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  kind text NOT NULL,
  months integer,
  starts_on date NOT NULL,
  note text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT data_clearing_rules_kind_starts_key UNIQUE (kind, starts_on),
  CONSTRAINT data_clearing_rules_check CHECK (kind IN ('contact','demo_application') AND (months IS NULL OR months BETWEEN 1 AND 120) AND length(btrim(note)) BETWEEN 10 AND 500)
);
--> statement-breakpoint
COMMENT ON TABLE public.data_clearing_rules IS 'Keeping periods, from a date. Empty = clearing by time is off; months NULL = off again from that date. No runtime role reads or writes it; note says who confirmed it.';
--> statement-breakpoint
ALTER TABLE public.data_clearing_rules ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.data_clearing_rules FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER data_clearing_rules_immutable BEFORE UPDATE OR DELETE ON public.data_clearing_rules FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();
--> statement-breakpoint
CREATE TRIGGER data_clearing_rules_no_truncate BEFORE TRUNCATE ON public.data_clearing_rules FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();
--> statement-breakpoint
ALTER TABLE public.data_clearing_rules ENABLE ALWAYS TRIGGER data_clearing_rules_immutable;
--> statement-breakpoint
ALTER TABLE public.data_clearing_rules ENABLE ALWAYS TRIGGER data_clearing_rules_no_truncate;
--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.data_clearing_rules', 'platform', 'privacy/contacts', '{}', 'a migration, after the lawyer confirmed it', 'none');
--> statement-breakpoint
CREATE FUNCTION public.data_clearing_months(p_kind text, p_on date) RETURNS integer LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  SELECT r.months FROM public.data_clearing_rules r WHERE r.kind = p_kind AND r.starts_on <= p_on ORDER BY r.starts_on DESC LIMIT 1
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.data_clearing_months(text, date) FROM PUBLIC;
--> statement-breakpoint
ALTER TABLE public.contact_clearings ADD COLUMN last_contact_at timestamptz;
--> statement-breakpoint
ALTER TABLE public.contact_clearings DROP CONSTRAINT contact_clearings_check;
--> statement-breakpoint
ALTER TABLE public.contact_clearings ADD CONSTRAINT contact_clearings_check CHECK (
    kind IN ('erase','question','expired') AND state IN ('open','held','cleared','declined','answered') AND num_nonnulls(lead_id, conversation_id) = 1
    AND due_at = asked_at + interval '72 hours' AND asked_at <= created_at
    AND (state = 'open') = (decided_at IS NULL) AND num_nonnulls(decided_by, decided_as, decided_at) IN (0, 3)
    AND (state = 'open' OR told_channel IS NOT NULL) AND (told_channel IS NULL OR told_channel IN ('whatsapp','phone','in_person','letter'))
    AND (kind <> 'question' OR state IN ('open','answered')) AND (state <> 'answered' OR kind = 'question') AND (kind <> 'expired' OR state IN ('open','cleared'))
    AND (state <> 'cleared' OR kind = 'expired' OR checked_method IS NOT NULL) AND (checked_method IS NULL OR checked_method IN ('message_from_number','call_back','in_person'))
    AND (state = 'held') = (reason_code IS NOT NULL AND reason_code IN ('payment','complaint','dispute'))
    AND (state = 'declined') = (reason_code IS NOT NULL AND reason_code IN ('not_owner','withdrawn'))
    AND (phone_mark IS NULL OR state = 'cleared' AND kind = 'erase' AND phone_mark ~ '^[A-Za-z0-9_-]{43}$')
    AND (kind = 'expired') = (last_contact_at IS NOT NULL)
    AND lead_count >= 0 AND conversation_count >= 0 AND message_count >= 0 AND receipt_count >= 0);
--> statement-breakpoint
CREATE FUNCTION public.contact_clearing_apply(p_actor record, p_id uuid, p_leads uuid[], p_conversations uuid[], p_method text, p_told text, p_mark text, p_reason text, p_now timestamptz)
 RETURNS void LANGUAGE plpgsql SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
-- The clearing itself with its report (from contact_clearing_decide, 0239): on request and by time empty the same things.
DECLARE
  l public.leads;
  v_events text[];
  v_messages integer := 0;
  v_receipts integer := 0;
BEGIN
  SELECT array_agg(m.provider_message_id), count(*) INTO v_events, v_messages FROM public.messages m
   WHERE m.tenant_id = p_actor.tenant_id AND m.conversation_id = ANY (p_conversations);
  SELECT count(*) INTO v_receipts FROM public.meta_webhook_receipts r
   WHERE r.tenant_id = p_actor.tenant_id AND (r.provider_event_id = ANY (v_events) OR r.target_message_id = ANY (v_events));
  UPDATE public.contact_clearings SET state = 'cleared', checked_method = p_method, told_channel = p_told, reason_code = NULL,
      phone_mark = p_mark, lead_count = cardinality(p_leads), conversation_count = cardinality(p_conversations),
      message_count = v_messages, receipt_count = v_receipts, decided_by = p_actor.staff_id, decided_as = p_actor.role, decided_at = p_now
   WHERE id = p_id;
  UPDATE public.meta_webhook_receipts r SET raw_payload_enc = NULL, payload_dek_ref = NULL, target_message_id = NULL, provider_event_id = public.contact_cleared_mark(r.provider_event_id), clearing_id = p_id
   WHERE r.tenant_id = p_actor.tenant_id AND (r.provider_event_id = ANY (v_events) OR r.target_message_id = ANY (v_events));
  UPDATE public.messages m SET body_enc = NULL, body_dek_ref = NULL, media_meta_id = NULL, media_mime_type = NULL,
      provider_message_id = public.contact_cleared_mark(m.provider_message_id), clearing_id = p_id
   WHERE m.tenant_id = p_actor.tenant_id AND m.conversation_id = ANY (p_conversations);
  FOR l IN SELECT * FROM public.leads x WHERE x.tenant_id = p_actor.tenant_id AND x.id = ANY (p_leads) ORDER BY x.id FOR UPDATE LOOP
    UPDATE public.leads x SET contact_name_enc = NULL, contact_name_dek_ref = NULL, contact_phone = NULL, lost_note = NULL, clearing_id = p_id, updated_at = p_now,
        stage = 'lost', lost_reason = coalesce(x.lost_reason, p_reason), lost_at = coalesce(x.lost_at, p_now)
     WHERE x.id = l.id;
    IF l.stage <> 'lost' THEN
      PERFORM public.lead_logged(p_actor, (SELECT x FROM public.leads x WHERE x.id = l.id), 'stage_changed', l.stage, p_reason, p_now);
    END IF;
  END LOOP;
  UPDATE public.conversations c SET contact_wa_id = NULL, contact_name_enc = NULL, contact_name_dek_ref = NULL, labels = '{}', state = 'closed', updated_at = p_now, clearing_id = p_id
   WHERE c.tenant_id = p_actor.tenant_id AND c.id = ANY (p_conversations);
END $function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_clearing_apply(record, uuid, uuid[], uuid[], text, text, text, text, timestamptz) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.contact_clearing_decide(p_id uuid, p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.privacy_actor('data_request');
  k public.contact_clearings;
  z record;
  v_now timestamptz;
  v_state text := p ->> 'state';
BEGIN
  SELECT * INTO k FROM public.contact_clearings x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: clearing request not found' USING ERRCODE = 'P0002';
  END IF;
  IF k.state NOT IN ('open','held') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_decided' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - ARRAY['state','told','method','reason','nothing_open','phone_mark'] <> '{}'::jsonb
     OR v_state IS NULL OR v_state NOT IN ('cleared','held','declined','answered') OR (v_state = 'answered') <> (k.kind = 'question') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p ->> 'told', '') NOT IN ('whatsapp','phone','in_person','letter') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: told' USING ERRCODE = '22023';
  END IF;
  v_now := clock_timestamp();
  IF v_state = 'cleared' THEN
    IF coalesce(p ->> 'method', '') NOT IN ('message_from_number','call_back','in_person') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: method' USING ERRCODE = '22023';
    END IF;
    IF (p -> 'nothing_open') IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: nothing_open' USING ERRCODE = '22023';
    END IF;
    PERFORM 1 FROM public.conversations c WHERE c.tenant_id = a.tenant_id
       AND c.id = ANY ((SELECT s.conversations FROM public.contact_clearing_scope(a.tenant_id, k.lead_id, k.conversation_id) s)::uuid[]) ORDER BY c.id FOR UPDATE;
    SELECT * INTO z FROM public.contact_clearing_scope(a.tenant_id, k.lead_id, k.conversation_id);
    IF z.blocked IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_%', CASE z.blocked WHEN 'patient' THEN 'is_patient' ELSE z.blocked END USING ERRCODE = '55000';
    END IF;
    IF z.wa IS NOT NULL AND coalesce(p ->> 'phone_mark', '') !~ '^[A-Za-z0-9_-]{43}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: phone_mark' USING ERRCODE = '22023';
    END IF;
    PERFORM public.contact_clearing_apply(a, k.id, z.leads, z.conversations, p ->> 'method', p ->> 'told', CASE WHEN z.wa IS NOT NULL THEN p ->> 'phone_mark' END, 'minta_dihapus', v_now);
  ELSE
    IF v_state <> 'answered' AND NOT coalesce(p ->> 'reason' = ANY (CASE v_state WHEN 'held' THEN ARRAY['payment','complaint','dispute'] ELSE ARRAY['not_owner','withdrawn'] END), false) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
    END IF;
    UPDATE public.contact_clearings SET state = v_state, told_channel = p ->> 'told', reason_code = CASE WHEN v_state <> 'answered' THEN p ->> 'reason' END,
        decided_by = a.staff_id, decided_as = a.role, decided_at = v_now
     WHERE id = k.id;
  END IF;
  PERFORM public.audit_append('settings_change', 'contact_clearing', k.id, 'success',
    CASE v_state WHEN 'cleared' THEN 'contact_cleared' WHEN 'held' THEN 'contact_clearing_held' WHEN 'declined' THEN 'contact_clearing_declined' ELSE 'contact_question_answered' END);
  RETURN v_state;
END $function$;
--> statement-breakpoint
CREATE FUNCTION public.contact_last_contact(p_tenant uuid, p_leads uuid[], p_conversations uuid[]) RETURNS timestamptz LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  -- the last contact of any kind; work of the staff on the lead counts too, so doubt keeps the data longer
  SELECT max(x.at) FROM (
    SELECT greatest(c.created_at, c.last_inbound_at, c.last_outbound_at, c.stop_requested_at) AS at FROM public.conversations c WHERE c.tenant_id = p_tenant AND c.id = ANY (p_conversations)
    UNION ALL SELECT greatest(l.created_at, l.updated_at) FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (p_leads)
    UNION ALL SELECT e.created_at FROM public.lead_events e WHERE e.tenant_id = p_tenant AND e.lead_id = ANY (p_leads)) x
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_last_contact(uuid, uuid[], uuid[]) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION public.contact_clearing_asked(p_tenant uuid, p_leads uuid[], p_conversations uuid[]) RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  -- a request of the person that is not answered yet, or held for a payment, complaint or dispute: that one is finished first
  SELECT EXISTS (SELECT 1 FROM public.contact_clearings k WHERE k.tenant_id = p_tenant AND k.state IN ('open','held') AND (k.lead_id = ANY (p_leads) OR k.conversation_id = ANY (p_conversations)))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_clearing_asked(uuid, uuid[], uuid[]) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION public.contact_clearing_due() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
-- For the privacy officers: people who never became a patient, without any contact for the period (24 months while no rule says otherwise), the oldest
-- 200 first. No name, number or message. `blocked`: what must end first. `active`: whether one may be cleared at all.
DECLARE
  a record := public.privacy_actor(NULL);
  v_rule integer := public.data_clearing_months('contact', (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date);
  v_before timestamptz := clock_timestamp() - make_interval(months => coalesce(v_rule, 24));
BEGIN
  RETURN jsonb_build_object('active', v_rule IS NOT NULL, 'months', coalesce(v_rule, 24), 'rows', coalesce((SELECT jsonb_agg(q.r ORDER BY q.last_at, q.who) FROM (
    WITH p AS (
      SELECT c.contact_wa_id AS who, c.id AS conversation_id, NULL::uuid AS lead_id, greatest(c.created_at, c.last_inbound_at, c.last_outbound_at) AS at
        FROM public.conversations c WHERE c.tenant_id = a.tenant_id AND c.clearing_id IS NULL
      UNION ALL
      SELECT coalesce(c.contact_wa_id, ltrim(l.contact_phone, '+'), l.id::text), l.conversation_id, l.id, greatest(l.created_at, l.updated_at)
        FROM public.leads l LEFT JOIN public.conversations c ON c.tenant_id = l.tenant_id AND c.id = l.conversation_id WHERE l.tenant_id = a.tenant_id AND l.clearing_id IS NULL),
    g AS (
      SELECT p.who, (array_agg(p.conversation_id ORDER BY p.conversation_id) FILTER (WHERE p.conversation_id IS NOT NULL))[1] AS conv, (array_agg(p.lead_id ORDER BY p.lead_id) FILTER (WHERE p.lead_id IS NOT NULL))[1] AS lead
        FROM p GROUP BY p.who HAVING max(p.at) < v_before)
    SELECT g.who, t.at AS last_at, jsonb_build_object('lead_id', CASE WHEN g.conv IS NULL THEN g.lead END, 'conversation_id', g.conv, 'last_contact_at', t.at,
        'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = coalesce(
            (SELECT c.branch_id FROM public.conversations c WHERE c.tenant_id = a.tenant_id AND c.id = g.conv), (SELECT l.branch_id FROM public.leads l WHERE l.tenant_id = a.tenant_id AND l.id = g.lead))),
        'leads', cardinality(z.leads), 'conversations', cardinality(z.conversations),
        'messages', (SELECT count(*) FROM public.messages m WHERE m.tenant_id = a.tenant_id AND m.conversation_id = ANY (z.conversations)),
        'files', (SELECT count(*) FROM public.messages m WHERE m.tenant_id = a.tenant_id AND m.conversation_id = ANY (z.conversations) AND m.kind = 'media'),
        'blocked', coalesce(z.blocked, CASE WHEN public.contact_clearing_asked(a.tenant_id, z.leads, z.conversations) THEN 'asked' END)) AS r
      FROM g
      CROSS JOIN LATERAL public.contact_clearing_scope(a.tenant_id, CASE WHEN g.conv IS NULL THEN g.lead END, g.conv) z
      CROSS JOIN LATERAL (SELECT public.contact_last_contact(a.tenant_id, z.leads, z.conversations) AS at) t
     WHERE z.blocked IS DISTINCT FROM 'patient' AND t.at < v_before
     ORDER BY t.at, g.who LIMIT 200) q), '[]'::jsonb));
END $function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_clearing_due() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.contact_clearing_due() TO clinic_app;
--> statement-breakpoint
CREATE FUNCTION public.contact_clearing_expire(p_lead uuid, p_conversation uuid, p jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
-- One person whose period is over, cleared by a privacy officer after a check (a payment proof in a chat is only seen by a person). Refused while no
-- rule is in force. No "do not contact" mark: this person never asked for one.
DECLARE
  a record := public.privacy_actor('data_request');
  z record;
  v_months integer := public.data_clearing_months('contact', (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date);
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
  IF coalesce(p ->> 'told', '') NOT IN ('whatsapp','phone','in_person','letter') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: told' USING ERRCODE = '22023';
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
  v_last := public.contact_last_contact(a.tenant_id, z.leads, z.conversations);
  IF v_last >= v_now - make_interval(months => v_months) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_recent' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.contact_clearings (tenant_id, branch_id, kind, lead_id, conversation_id, asked_at, due_at, created_by, created_as, created_at, last_contact_at)
  VALUES (a.tenant_id, v_branch, 'expired', p_lead, p_conversation, v_now, v_now + interval '72 hours', a.staff_id, a.role, v_now, v_last) RETURNING id INTO v_id;
  PERFORM public.contact_clearing_apply(a, v_id, z.leads, z.conversations, NULL, p ->> 'told', NULL, 'tidak_merespons', v_now);
  PERFORM public.audit_append('settings_change', 'contact_clearing', v_id, 'success', 'contact_expired');
  RETURN v_id;
END $function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_clearing_expire(uuid, uuid, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.contact_clearing_expire(uuid, uuid, jsonb) TO clinic_app;
--> statement-breakpoint
CREATE FUNCTION public.demo_application_empty(p_id uuid) RETURNS void LANGUAGE plpgsql SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
-- What clearing an application empties, on request and by time (0228).
BEGIN
  UPDATE public.site_demo_applications SET contact_name = 'Data dihapus', contact_role = 'lainnya', clinic_name = 'Data dihapus', city = 'Data dihapus', whatsapp = '+6280000000000',
      email = NULL, current_system = NULL, notes = NULL, ip_hash = repeat('0', 64), cleared_at = clock_timestamp() WHERE id = p_id;
  UPDATE public.site_demo_application_events SET note = 'Data dihapus' WHERE application_id = p_id AND note IS NOT NULL;
END $function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.demo_application_empty(uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_demo_application_clear(p_token text, p_ip text, p_id uuid, p_expected text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- ACCESS-14: the applicant asked to be removed (within 3x24 hours). State, dates, branch band, source and consent stay; an application that
-- became a customer follows the contract file. The words that replace the person satisfy the table's own checks.
DECLARE
  w record;
  a public.site_demo_applications;
  v_roles text[] := ARRAY['platform_owner', 'onboarding'];
  v_code text;
  v_why text;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'demo_application_clear', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO a FROM public.site_demo_applications x WHERE x.id = p_id FOR UPDATE;
  SELECT c.code, c.why INTO v_code, v_why FROM (VALUES
    (1, a.id IS NULL, 'ERR_NOT_FOUND', 'not_found'), (2, a.state IS DISTINCT FROM p_expected, 'ERR_VERSION_CONFLICT', 'stale_state'),
    (3, a.state = 'jadi_tenant', 'ERR_VERSION_CONFLICT', 'became_tenant')) c(n, hit, code, why) WHERE c.hit ORDER BY c.n LIMIT 1;
  IF v_code IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_clear', NULL, p_id, 'denied', v_why, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', v_code, 'reason', v_why);
  END IF;
  IF a.cleared_at IS NULL THEN
    PERFORM public.demo_application_empty(a.id);
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_clear', NULL, a.id, 'success', 'cleared', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END $function$;
--> statement-breakpoint
CREATE FUNCTION public.demo_application_clear_due() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
-- The daily job. Nothing without a rule in force. An application keeps the shorter of the period in force now and the one in force when it was sent; one
-- that became a customer follows the contract file. The clock is the database's own: no caller can make a period end early.
DECLARE
  d record;
  v_now timestamptz := clock_timestamp();
  v_months integer := public.data_clearing_months('demo_application', (v_now AT TIME ZONE 'Asia/Jakarta')::date);
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'demo_application_clear_due runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  IF v_months IS NULL THEN
    RETURN 0;
  END IF;
  FOR d IN SELECT x.id FROM public.site_demo_applications x
            WHERE x.cleared_at IS NULL AND x.state <> 'jadi_tenant'
              AND x.state_changed_at < v_now - make_interval(months => least(v_months, public.data_clearing_months('demo_application', (x.created_at AT TIME ZONE 'Asia/Jakarta')::date)))
            ORDER BY x.state_changed_at, x.id LIMIT 500 FOR UPDATE SKIP LOCKED LOOP
    PERFORM public.demo_application_empty(d.id);
    PERFORM public.vendor_log(NULL, NULL, NULL, 'demo_application_clear', NULL, d.id, 'success', 'expired', NULL, NULL, 'demo_clearing');
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END $function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.demo_application_clear_due() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.demo_application_clear_due() TO clinic_app;
