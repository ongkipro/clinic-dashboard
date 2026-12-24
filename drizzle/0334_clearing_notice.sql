-- 0334_clearing_notice: q-privacy
-- Decision 8 (DECIDED-q-privacy.md). UU 27/2022 Pasal 42 to 45, PP 33/2026 Pasal 81 to 87. REVIEW_REQUIRED (R3, clears personal data).
-- 1. Clearing chats and leads by time is switched on by each clinic itself: its data officer sets the months with name and date (contact_clearing_rules).
-- 2. Two steps per person: the day the person was told is recorded (contact_clearing_notices); clearing opens 3x24 hours later. Nobody reached: recorded too.
-- 3. The clinic's privacy page prints the period once a rule is in force and the site is published again (klinik.masa_kontak, 0333).
-- 4. Demo applications: 12 months after the last status. The daily job skips one without a recorded notice, and keeps the number until the person was told
--    that the data is gone (14 days at most).
-- 5. clinic_message_facts: the clinic's name, number, privacy page and data officer for ready messages. Expand only.
CREATE TABLE public.contact_clearing_rules (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  months integer,
  starts_on date NOT NULL,
  responsible_name text NOT NULL,
  responsible_on date NOT NULL,
  set_by uuid NOT NULL,
  set_as text NOT NULL,
  set_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT contact_clearing_rules_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT contact_clearing_rules_set_by_fk FOREIGN KEY (tenant_id, set_by) REFERENCES public.staff(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT contact_clearing_rules_check CHECK ((months IS NULL OR months BETWEEN 1 AND 120) AND length(btrim(responsible_name)) BETWEEN 3 AND 120)
)
--> statement-breakpoint
CREATE TABLE public.contact_clearing_notices (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  lead_id uuid,
  conversation_id uuid,
  outcome text NOT NULL,
  channel text NOT NULL,
  told_at timestamptz NOT NULL,
  told_by uuid NOT NULL,
  told_as text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT contact_clearing_notices_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT contact_clearing_notices_lead_fk FOREIGN KEY (tenant_id, lead_id) REFERENCES public.leads(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT contact_clearing_notices_conversation_fk FOREIGN KEY (tenant_id, conversation_id) REFERENCES public.conversations(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT contact_clearing_notices_told_by_fk FOREIGN KEY (tenant_id, told_by) REFERENCES public.staff(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT contact_clearing_notices_check CHECK (num_nonnulls(lead_id, conversation_id) = 1 AND outcome IN ('told','unreachable','keep')
    AND channel IN ('whatsapp','phone','in_person','letter') AND told_at <= created_at)
)
--> statement-breakpoint
COMMENT ON TABLE public.contact_clearing_notices IS 'Told before the clearing by time: told = clearing opens 72 hours later; unreachable = tried through channel, nobody answered; keep = the person asked to keep the data, the period starts again.'
--> statement-breakpoint
CREATE INDEX contact_clearing_rules_at_idx ON public.contact_clearing_rules USING btree (tenant_id, starts_on, set_at)
--> statement-breakpoint
CREATE INDEX contact_clearing_notices_lead_idx ON public.contact_clearing_notices USING btree (tenant_id, lead_id, told_at) WHERE lead_id IS NOT NULL
--> statement-breakpoint
CREATE INDEX contact_clearing_notices_conversation_idx ON public.contact_clearing_notices USING btree (tenant_id, conversation_id, told_at) WHERE conversation_id IS NOT NULL
--> statement-breakpoint
ALTER TABLE public.contact_clearing_rules ENABLE ROW LEVEL SECURITY
--> statement-breakpoint
REVOKE ALL ON public.contact_clearing_rules FROM PUBLIC
--> statement-breakpoint
CREATE TRIGGER contact_clearing_rules_guard BEFORE INSERT OR UPDATE OR DELETE ON public.contact_clearing_rules FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only()
--> statement-breakpoint
ALTER TABLE public.contact_clearing_rules ENABLE ALWAYS TRIGGER contact_clearing_rules_guard
--> statement-breakpoint
CREATE TRIGGER contact_clearing_rules_no_truncate BEFORE TRUNCATE ON public.contact_clearing_rules FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable()
--> statement-breakpoint
ALTER TABLE public.contact_clearing_rules ENABLE ALWAYS TRIGGER contact_clearing_rules_no_truncate
--> statement-breakpoint
ALTER TABLE public.contact_clearing_notices ENABLE ROW LEVEL SECURITY
--> statement-breakpoint
REVOKE ALL ON public.contact_clearing_notices FROM PUBLIC
--> statement-breakpoint
CREATE TRIGGER contact_clearing_notices_guard BEFORE INSERT OR UPDATE OR DELETE ON public.contact_clearing_notices FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only()
--> statement-breakpoint
ALTER TABLE public.contact_clearing_notices ENABLE ALWAYS TRIGGER contact_clearing_notices_guard
--> statement-breakpoint
CREATE TRIGGER contact_clearing_notices_no_truncate BEFORE TRUNCATE ON public.contact_clearing_notices FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable()
--> statement-breakpoint
ALTER TABLE public.contact_clearing_notices ENABLE ALWAYS TRIGGER contact_clearing_notices_no_truncate
--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.contact_clearing_rules', 'tenant-shared', 'privacy/contacts', '{}', 'contact_clearing_rule_set (src/modules/privacy/contacts)', 'none'),
  ('public.contact_clearing_notices', 'tenant-shared', 'privacy/contacts', '{}', 'contact_clearing_notice (src/modules/privacy/contacts)', 'none')
--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.contact_clearing_rules', 'never'), ('public.contact_clearing_notices', 'never')
--> statement-breakpoint
CREATE FUNCTION public.contact_clearing_months(p_tenant uuid, p_on date) RETURNS integer LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  -- the clinic's own rule first (months NULL = switched off by the clinic); a platform rule (0264) counts only for a clinic that never set one
  SELECT CASE WHEN r.id IS NOT NULL THEN r.months ELSE public.data_clearing_months('contact', p_on) END
    FROM (SELECT 1) one LEFT JOIN LATERAL (SELECT x.id, x.months FROM public.contact_clearing_rules x
      WHERE x.tenant_id = p_tenant AND x.starts_on <= p_on ORDER BY x.starts_on DESC, x.set_at DESC, x.id DESC LIMIT 1) r ON true
$$
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_clearing_months(uuid, date) FROM PUBLIC
--> statement-breakpoint
CREATE FUNCTION public.contact_clearing_rule() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
-- For the privacy officers: the period in force, and every rule the clinic set, the newest first.
DECLARE
  a record := public.privacy_actor(NULL);
BEGIN
  RETURN jsonb_build_object('months', public.contact_clearing_months(a.tenant_id, (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date),
    'rules', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'months', r.months, 'starts_on', r.starts_on, 'responsible_name', r.responsible_name,
        'responsible_on', r.responsible_on, 'set_at', r.set_at, 'set_by', s.display_name) ORDER BY r.starts_on DESC, r.set_at DESC, r.id DESC)
      FROM public.contact_clearing_rules r JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.set_by WHERE r.tenant_id = a.tenant_id), '[]'::jsonb));
END $function$
--> statement-breakpoint
CREATE FUNCTION public.contact_clearing_rule_set(p jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
-- The data officer answers for the period with name and date. months NULL switches clearing by time off from that day. Never backdated.
DECLARE
  a record := public.privacy_actor('data_request');
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
  v_from date;
  v_on date;
  v_name text;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - ARRAY['months','from','responsible','responsible_on'] <> '{}'::jsonb OR NOT p ? 'months'
     OR jsonb_typeof(p -> 'months') NOT IN ('number','null') OR coalesce(p ->> 'months', '1') !~ '^[0-9]{1,3}$' OR coalesce(p ->> 'months', '1')::integer NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: months' USING ERRCODE = '22023';
  END IF;
  v_from := public.safety_date(p, 'from');
  IF v_from IS NULL OR v_from < v_today OR v_from > v_today + 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: from' USING ERRCODE = '22023';
  END IF;
  v_name := public.safety_text(p, 'responsible', 3, 120, true);
  v_on := public.safety_date(p, 'responsible_on');
  IF v_on IS NULL OR v_on > v_today THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: responsible_on' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.contact_clearing_rules (tenant_id, months, starts_on, responsible_name, responsible_on, set_by, set_as)
  VALUES (a.tenant_id, (p ->> 'months')::integer, v_from, v_name, v_on, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'contact_clearing_rule', v_id, 'success', CASE WHEN p ->> 'months' IS NULL THEN 'contact_clearing_off' ELSE 'contact_clearing_on' END);
  RETURN v_id;
END $function$
--> statement-breakpoint
CREATE FUNCTION public.contact_clearing_last(p_tenant uuid, p_leads uuid[], p_conversations uuid[]) RETURNS timestamptz LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  -- contact_last_contact (0264), but the message that tells the person about the clearing is not a new contact: an unanswered message of the clinic sent
  -- in the last day, or up to a day before a recorded notice, does not start the period again. "Keep my data" does.
  WITH n AS (SELECT max(x.told_at) FILTER (WHERE x.outcome <> 'keep') AS told, max(x.told_at) FILTER (WHERE x.outcome = 'keep') AS kept FROM public.contact_clearing_notices x
              WHERE x.tenant_id = p_tenant AND (x.lead_id = ANY (p_leads) OR x.conversation_id = ANY (p_conversations)))
  SELECT max(x.at) FROM (
    SELECT greatest(c.created_at, c.last_inbound_at, c.stop_requested_at, CASE WHEN c.last_outbound_at < least(coalesce(n.told, 'infinity'), clock_timestamp()) - interval '1 day'
             OR c.last_outbound_at > n.told + interval '1 day' AND c.last_outbound_at < clock_timestamp() - interval '1 day' THEN c.last_outbound_at END) AS at
      FROM public.conversations c, n WHERE c.tenant_id = p_tenant
       AND (c.id = ANY (p_conversations) OR c.id IN (SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (p_leads)))
    UNION ALL SELECT greatest(l.created_at, l.updated_at) FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (p_leads)
    UNION ALL SELECT e.created_at FROM public.lead_events e WHERE e.tenant_id = p_tenant AND e.lead_id = ANY (p_leads)
    UNION ALL SELECT n.kept FROM n) x
$$
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_clearing_last(uuid, uuid[], uuid[]) FROM PUBLIC
--> statement-breakpoint
CREATE FUNCTION public.contact_clearing_told(p_tenant uuid, p_leads uuid[], p_conversations uuid[], p_last timestamptz, OUT outcome text, OUT channel text, OUT told_at timestamptz, OUT opens_at timestamptz) RETURNS record
LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  -- the newest notice after the last contact of this person; clearing opens 3x24 hours after it, at once when nobody could be reached
  SELECT x.outcome, x.channel, x.told_at, CASE x.outcome WHEN 'told' THEN x.told_at + interval '72 hours' ELSE x.told_at END FROM public.contact_clearing_notices x
   WHERE x.tenant_id = p_tenant AND (x.lead_id = ANY (p_leads) OR x.conversation_id = ANY (p_conversations)) AND x.outcome <> 'keep' AND x.told_at >= p_last
   ORDER BY x.told_at DESC, x.id DESC LIMIT 1
$$
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_clearing_told(uuid, uuid[], uuid[], timestamptz) FROM PUBLIC
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.contact_clearing_due()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- For the privacy officers: people who never became a patient, without any contact for the period (24 months while no rule says otherwise), the oldest
-- 200 first. No name, number or message. `blocked`: what must end first. `active`: whether one may be cleared at all. 0334: the clinic's own period, and
-- `told_at`, `opens_at`, `outcome`: the notice before the clearing, without which nothing is cleared.
DECLARE
  a record := public.privacy_actor(NULL);
  v_rule integer := public.contact_clearing_months(a.tenant_id, (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date);
  v_before timestamptz := clock_timestamp() - make_interval(months => coalesce(v_rule, 24));
BEGIN
  RETURN jsonb_build_object('active', v_rule IS NOT NULL, 'months', coalesce(v_rule, 24), 'rows', coalesce((SELECT jsonb_agg(q.r ORDER BY q.last_at, q.who) FROM (
    WITH p AS (
      SELECT c.contact_wa_id AS who, c.id AS conversation_id, NULL::uuid AS lead_id, greatest(c.created_at, c.last_inbound_at) AS at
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
        'blocked', coalesce(z.blocked, CASE WHEN public.contact_clearing_asked(a.tenant_id, z.leads, z.conversations) THEN 'asked' END),
        'outcome', n.outcome, 'channel', n.channel, 'told_at', n.told_at, 'opens_at', n.opens_at) AS r
      FROM g
      CROSS JOIN LATERAL public.contact_clearing_scope(a.tenant_id, CASE WHEN g.conv IS NULL THEN g.lead END, g.conv) z
      CROSS JOIN LATERAL (SELECT public.contact_clearing_last(a.tenant_id, z.leads, z.conversations) AS at) t
      LEFT JOIN LATERAL public.contact_clearing_told(a.tenant_id, z.leads, z.conversations, t.at) n ON true
     WHERE z.blocked IS DISTINCT FROM 'patient' AND t.at < v_before
     ORDER BY t.at, g.who LIMIT 200) q), '[]'::jsonb));
END $function$
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.contact_clearing_due_phone(p_lead uuid, p_conversation uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- The number of one person whose period is over, to tell them before the clearing (ACCESS-12). NULL when nobody may be cleared by this id: no rule in
-- force, another clinic, already cleared, a patient, or a contact since then.
DECLARE
  a record := public.privacy_actor('data_request');
  z record;
  v_now timestamptz := clock_timestamp();
  v_months integer := public.contact_clearing_months(a.tenant_id, (v_now AT TIME ZONE 'Asia/Jakarta')::date);
BEGIN
  IF num_nonnulls(p_lead, p_conversation) <> 1 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: clearing' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO z FROM public.contact_clearing_scope(a.tenant_id, p_lead, p_conversation);
  RETURN CASE WHEN v_months IS NOT NULL AND z.blocked IS DISTINCT FROM 'patient'
                AND public.contact_clearing_last(a.tenant_id, z.leads, z.conversations) < v_now - make_interval(months => v_months) THEN '+' || z.wa END;
END $function$
--> statement-breakpoint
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
END $function$
--> statement-breakpoint
CREATE FUNCTION public.contact_clearing_notice(p_lead uuid, p_conversation uuid, p jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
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
  IF p ->> 'outcome' <> 'keep' AND EXISTS (SELECT 1 FROM public.contact_clearing_told(a.tenant_id, z.leads, z.conversations, v_last) n WHERE n.told_at IS NOT NULL AND n.outcome = p ->> 'outcome') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_told_already' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.contact_clearing_notices (tenant_id, lead_id, conversation_id, outcome, channel, told_at, told_by, told_as)
  VALUES (a.tenant_id, p_lead, p_conversation, p ->> 'outcome', p ->> 'channel', v_told, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'contact_clearing_notice', v_id, 'success', 'contact_notice_' || (p ->> 'outcome'));
  RETURN v_id;
END $function$
--> statement-breakpoint
CREATE FUNCTION public.clinic_message_facts(p_branch uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
-- For the ready messages staff copy: public facts of their own clinic only. `contact`: the branch's number, else the first branch that has one.
DECLARE
  t uuid := public.app_tenant_id();
BEGIN
  IF t IS NULL OR public.app_staff_id() IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: clinic staff only' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'clinic', coalesce((SELECT s.brand_name FROM public.public_sites s WHERE s.tenant_id = t), (SELECT x.legal_name FROM public.tenants x WHERE x.id = t)),
    'contact', (SELECT b.whatsapp_number FROM public.branches b WHERE b.tenant_id = t AND b.whatsapp_number IS NOT NULL ORDER BY (b.id = p_branch) DESC NULLS LAST, b.created_at, b.id LIMIT 1),
    'site_slug', (SELECT s.slug FROM public.public_sites s WHERE s.tenant_id = t AND s.state = 'published'),
    'vendor', nullif(btrim(coalesce(public.vendor_identity() ->> 'legal_name', '')), ''),
    'officer', (SELECT s.display_name FROM public.staff_duties d JOIN public.staff s ON s.tenant_id = d.tenant_id AND s.id = d.staff_id
                 WHERE d.tenant_id = t AND d.duty = 'data_protection' AND d.ended_at IS NULL ORDER BY s.display_name LIMIT 1));
END $function$
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_clearing_rule() FROM PUBLIC
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.contact_clearing_rule() TO clinic_app
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_clearing_rule_set(jsonb) FROM PUBLIC
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.contact_clearing_rule_set(jsonb) TO clinic_app
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_clearing_notice(uuid, uuid, jsonb) FROM PUBLIC
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.contact_clearing_notice(uuid, uuid, jsonb) TO clinic_app
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinic_message_facts(uuid) FROM PUBLIC
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.clinic_message_facts(uuid) TO clinic_app
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public._site_build_facts(p_tenant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_site public.public_sites%ROWTYPE;
  v_tenant public.tenants%ROWTYPE;
  v_counsel_id uuid := public._public_site_counsel_approval(p_tenant);
  v_tariff_allowed boolean := false;
  v_branches jsonb;
  v_treatments jsonb;
  v_templates jsonb;
  v_primary_addr text;
  v_primary_wa text;
  v_core jsonb;
  v_sha text;
  v_vendor jsonb;
BEGIN
  SELECT * INTO v_tenant FROM public.tenants WHERE id = p_tenant;
  SELECT * INTO v_site FROM public.public_sites WHERE tenant_id = p_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: site settings not configured' USING ERRCODE = 'P0002';
  END IF;

  -- Optional permissions are active ONLY when bound to the currently valid counsel approval!
  v_tariff_allowed := (v_counsel_id IS NOT NULL AND v_site.counsel_approval_id = v_counsel_id AND v_site.tariff_list_allowed);

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'slug', lower(b.code),
      'name', b.name,
      'city', coalesce(nullif(split_part(coalesce(b.address, ''), ',', 2), ''), b.name),
      'timezone', b.timezone,
      'address', b.address,
      'mapUrl', b.map_url,
      'whatsapp', b.whatsapp_number,
      'publishFrom', CASE WHEN b.publish_from IS NOT NULL THEN to_char(b.publish_from AT TIME ZONE b.timezone, 'YYYY-MM-DD') ELSE NULL END,
      'publishUntil', CASE WHEN b.publish_until IS NOT NULL THEN to_char(b.publish_until AT TIME ZONE b.timezone, 'YYYY-MM-DD') ELSE NULL END,
      'hours', coalesce((
        SELECT jsonb_agg(jsonb_build_object('weekday', h.weekday, 'opens', to_char(h.opens, 'HH24:MI'), 'closes', to_char(h.closes, 'HH24:MI')) ORDER BY h.weekday, h.opens)
          FROM public.branch_hours h
         WHERE h.tenant_id = b.tenant_id AND h.branch_id = b.id
      ), '[]'::jsonb)
    ) ORDER BY lower(b.code)
  ), '[]'::jsonb)
  INTO v_branches
  FROM public.branches b
  WHERE b.tenant_id = p_tenant
    AND b.publish_from IS NOT NULL
    AND b.publish_from <= v_now
    AND (b.publish_until IS NULL OR b.publish_until > v_now);

  -- G-32: the clinic contact comes from the first branch published now (not an unpublished or closed one).
  SELECT nullif(btrim(b.address), ''), nullif(btrim(b.whatsapp_number), '')
    INTO v_primary_addr, v_primary_wa
    FROM public.branches b
   WHERE b.tenant_id = p_tenant
     AND b.publish_from IS NOT NULL
     AND b.publish_from <= v_now
     AND (b.publish_until IS NULL OR b.publish_until > v_now)
   ORDER BY b.created_at ASC, b.id ASC
   LIMIT 1;

  v_vendor := public.vendor_identity();

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'slug', wf.public_slug,
      'name', cv.name,
      'category', cv.category,
      'purpose', wf.purpose,
      'performedBy', wf.performed_by,
      'durationMin', cv.treatment_min,
      'downtime', wf.downtime,
      'sessions', wf.sessions,
      'intervalDays', wf.interval_days,
      'contraindications', cv.contraindications,
      'priceNote', wf.price_note,
      'heroPhoto', wf.hero_photo,
      'heroAlt', wf.hero_alt,
      'caption', wf.caption,
      'clinicalReview', jsonb_build_object(
        'state', CASE
          WHEN wf.clinical_reviewed_version = cv.version
           AND wf.clinical_reviewed_artifact_sha IS NOT NULL
           AND wf.clinical_reviewed_artifact_sha = public._site_web_review_artifact_sha(
             wf.public_slug, cv.name, wf.purpose, wf.performed_by,
             cv.treatment_min, wf.downtime, wf.sessions, wf.interval_days,
             cv.contraindications, wf.hero_photo, wf.hero_alt, wf.caption
           )
          THEN 'approved' ELSE 'pending' END,
        'reviewedVersion', wf.clinical_reviewed_version,
        'currentVersion', cv.version,
        'reviewedArtifactHash', wf.clinical_reviewed_artifact_sha
      ),
      'publishPrice', wf.publish_price,
      'onlineBookable', cv.online_bookable,
      'published', wf.published,
      'branchSlugs', coalesce((
        SELECT jsonb_agg(lower(b.code) ORDER BY lower(b.code))
          FROM public.branch_services bs
          JOIN public.branches b ON b.tenant_id = bs.tenant_id AND b.id = bs.branch_id
         WHERE bs.tenant_id = p_tenant AND bs.item_id = ci.id
           AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
           AND (b.publish_until IS NULL OR b.publish_until > v_now)
      ), '[]'::jsonb),
      'branchPrices', coalesce((
        SELECT jsonb_object_agg(
          lower(b.code),
          coalesce((
            SELECT bp.price
              FROM public.branch_prices bp
             WHERE bp.tenant_id = p_tenant AND bp.branch_id = b.id AND bp.item_id = ci.id
               AND bp.state = 'active' AND bp.effective_from <= v_now
             ORDER BY bp.effective_from DESC, bp.created_at DESC
             LIMIT 1
          ), cv.normal_price)
        )
          FROM public.branch_services bs
          JOIN public.branches b ON b.tenant_id = bs.tenant_id AND b.id = bs.branch_id
         WHERE bs.tenant_id = p_tenant AND bs.item_id = ci.id
           AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
           AND (b.publish_until IS NULL OR b.publish_until > v_now)
      ), '{}'::jsonb)
    ) ORDER BY wf.public_slug
  ), '[]'::jsonb)
  INTO v_treatments
  FROM public.public_web_fields wf
  JOIN public.catalog_items ci ON ci.tenant_id = wf.tenant_id AND ci.id = wf.item_id AND ci.kind = 'service'
  JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
  WHERE wf.tenant_id = p_tenant AND wf.published = true;

  SELECT coalesce(jsonb_object_agg(t.kind, jsonb_build_object('version', t.version, 'body', t.body)), '{}'::jsonb)
    INTO v_templates
    FROM public.vendor_legal_templates t
   WHERE t.is_active = true;

  v_core := jsonb_build_object(
    'counselApproved', (v_counsel_id IS NOT NULL),
    'counselApprovalId', v_counsel_id,
    'tariffListAllowed', v_tariff_allowed,
    'brand', v_site.brand_name,
    'slug', v_site.slug,
    'accent', v_site.accent_hex,
    'heroPhoto', public._site_media_ref(v_site.slug, v_site.hero_photo),
    'logo', public._site_media_ref(v_site.slug, v_site.logo),
    'oneLine', v_site.one_line,
    'sections', jsonb_build_object(
      'treatments', v_site.show_treatments,
      'branches', v_site.show_branches,
      'doctors', v_site.show_doctors
    ),
    'branches', v_branches,
    'treatments', v_treatments,
    'legalTemplates', v_templates,
    'templateVars', jsonb_build_object(
      'klinik.nama', v_site.brand_name,
      -- G-32 / PR-55: real tenant and vendor-profile values; a missing or placeholder value is printed visibly marked,
      -- never as a plausible fake. The clinic has no email field: that place shows the WhatsApp number (0228, ACCESS-30).
      'klinik.alamat', coalesce(v_primary_addr, 'Alamat klinik (belum diisi)'),
      'klinik.kontak', coalesce(v_primary_wa, 'Kontak klinik (belum diisi)'),
      'klinik.email', coalesce('WhatsApp ' || v_primary_wa, 'Kontak klinik (belum diisi)'),
      -- 0334: only a clinic whose own clearing rule is in force promises a period; else the page says "until you ask us" (0333)
      'klinik.masa_kontak', coalesce((SELECT m.n || ' bulan sejak kontak terakhir, atau lebih cepat bila Anda memintanya'
        FROM (SELECT public.contact_clearing_months(p_tenant, (v_now AT TIME ZONE 'Asia/Jakarta')::date) AS n) m WHERE m.n IS NOT NULL), ''),
      'vendor.nama', CASE
        WHEN nullif(btrim(coalesce(v_vendor ->> 'legal_name', '')), '') IS NULL THEN 'Nama pemroses data (belum diisi)'
        ELSE (v_vendor ->> 'legal_name') || CASE WHEN v_vendor -> 'placeholders' ? 'legal_name' THEN ' (contoh, belum diisi)' ELSE '' END
      END
    )
  );
  v_sha := encode(sha256(convert_to(v_core::text, 'UTF8')), 'hex');

  RETURN v_core || jsonb_build_object(
    'factsSha256', v_sha,
    'nowIso', to_char(v_now AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  );
END
$function$
--> statement-breakpoint
ALTER TABLE public.site_demo_applications ADD COLUMN clearing_told_at timestamptz, ADD COLUMN clearing_told_channel text, ADD COLUMN after_told_at timestamptz,
  ADD CONSTRAINT site_demo_applications_told_check CHECK (num_nonnulls(clearing_told_at, clearing_told_channel) IN (0, 2)
    AND (clearing_told_channel IS NULL OR clearing_told_channel IN ('whatsapp','email','phone','unreachable')) AND (after_told_at IS NULL OR cleared_at IS NOT NULL))
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.demo_application_clear_due()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- The daily job. Nothing without a rule in force. An application keeps the shorter of the period in force now and the one in force when it was sent; one
-- that became a customer follows the contract file. 0334: skipped without a notice recorded after the last status, at least 3x24 hours ago; the number stays
-- until the person was told that the data is gone, 14 days at most. The clock is the database's own: no caller can make a period end early.
DECLARE
  d record;
  v_now timestamptz := clock_timestamp();
  v_months integer := public.data_clearing_months('demo_application', (v_now AT TIME ZONE 'Asia/Jakarta')::date);
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'demo_application_clear_due runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR d IN SELECT x.id FROM public.site_demo_applications x WHERE x.cleared_at < v_now - interval '14 days' AND x.whatsapp <> '+6280000000000'
            ORDER BY x.cleared_at, x.id LIMIT 500 FOR UPDATE SKIP LOCKED LOOP
    UPDATE public.site_demo_applications SET whatsapp = '+6280000000000' WHERE id = d.id;
    PERFORM public.vendor_log(NULL, NULL, NULL, 'demo_application_clear', NULL, d.id, 'success', 'number_expired', NULL, NULL, 'demo_clearing');
  END LOOP;
  IF v_months IS NULL THEN
    RETURN 0;
  END IF;
  FOR d IN SELECT x.id, x.whatsapp, x.clearing_told_channel FROM public.site_demo_applications x
            WHERE x.cleared_at IS NULL AND x.state <> 'jadi_tenant' AND x.clearing_told_at >= x.state_changed_at
              AND x.clearing_told_at <= v_now - CASE x.clearing_told_channel WHEN 'unreachable' THEN interval '0' ELSE interval '72 hours' END
              AND x.state_changed_at < v_now - make_interval(months => least(v_months, public.data_clearing_months('demo_application', (x.created_at AT TIME ZONE 'Asia/Jakarta')::date)))
            ORDER BY x.state_changed_at, x.id LIMIT 500 FOR UPDATE SKIP LOCKED LOOP
    PERFORM public.demo_application_empty(d.id);
    IF d.clearing_told_channel <> 'unreachable' THEN
      UPDATE public.site_demo_applications SET whatsapp = d.whatsapp WHERE id = d.id;
    END IF;
    PERFORM public.vendor_log(NULL, NULL, NULL, 'demo_application_clear', NULL, d.id, 'success', 'expired', NULL, NULL, 'demo_clearing');
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END $function$
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_demo_applications(p_token text, p_ip text, p_state text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v record;
  g record;
  v_roles text[] := ARRAY['platform_owner', 'onboarding'];
  v_states text[] := ARRAY['baru', 'dihubungi', 'demo', 'penawaran', 'ditolak', 'jadi_tenant'];
  v_res jsonb;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session');
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, v_roles, 'demo_applications_read', NULL, NULL, v.second_factor_at, interval '12 hours');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  IF p_state IS NOT NULL AND NOT (p_state = ANY (v_states)) THEN
    PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'demo_applications_read', NULL, NULL, 'denied', 'invalid_input', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'invalid_input');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
    RETURN v_res;
  END IF;
  v_res := jsonb_build_object(
    'ok', true,
    'counts', (SELECT jsonb_object_agg(s.state, (SELECT count(*) FROM public.site_demo_applications a WHERE a.state = s.state))
                 FROM unnest(v_states) s(state)),
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', x.id, 'created_at', x.created_at, 'clinic_name', x.clinic_name, 'city', x.city, 'branch_band', x.branch_band,
               'contact_name', x.contact_name, 'contact_role', x.contact_role, 'state', x.state, 'state_changed_at', x.state_changed_at, 'cleared_at', x.cleared_at, 'told_at', CASE WHEN x.clearing_told_at >= x.state_changed_at THEN x.clearing_told_at END, 'tell_after', x.cleared_at IS NOT NULL AND x.whatsapp <> '+6280000000000')
             ORDER BY x.created_at DESC, x.id DESC)
        FROM (SELECT * FROM public.site_demo_applications a WHERE p_state IS NULL OR a.state = p_state
               ORDER BY a.created_at DESC, a.id DESC LIMIT 200) x), '[]'::jsonb)
  );
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'demo_applications_read', NULL, NULL, 'success', 'list', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$function$
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_demo_application(p_token text, p_ip text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v record;
  g record;
  a public.site_demo_applications;
  v_roles text[] := ARRAY['platform_owner', 'onboarding'];
  v_res jsonb;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session');
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, v_roles, 'demo_application_read', NULL, p_id, v.second_factor_at, interval '12 hours');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  SELECT * INTO a FROM public.site_demo_applications x WHERE x.id = p_id;
  IF a.id IS NULL THEN
    PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'demo_application_read', NULL, p_id, 'denied', 'not_found', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'not_found');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
    RETURN v_res;
  END IF;
  v_res := jsonb_build_object(
    'ok', true,
    'application', jsonb_build_object(
      'id', a.id, 'source', a.source, 'created_at', a.created_at, 'contact_name', a.contact_name, 'contact_role', a.contact_role,
      'clinic_name', a.clinic_name, 'city', a.city, 'branch_band', a.branch_band, 'whatsapp', a.whatsapp, 'email', a.email,
      'current_system', a.current_system, 'notes', a.notes, 'consent_at', a.consent_at, 'privacy_version', a.privacy_version,
      'state', a.state, 'state_changed_at', a.state_changed_at, 'cleared_at', a.cleared_at, 'told_at', CASE WHEN a.clearing_told_at >= a.state_changed_at THEN a.clearing_told_at END, 'tell_after', a.cleared_at IS NOT NULL AND a.whatsapp <> '+6280000000000', 'told_channel', a.clearing_told_channel),
    'events', coalesce((
      SELECT jsonb_agg(jsonb_build_object('at', e.at, 'staff', s.display_name, 'from', e.from_state, 'to', e.to_state, 'note', e.note)
             ORDER BY e.at DESC, e.id DESC)
        FROM public.site_demo_application_events e JOIN public.vendor_staff s ON s.id = e.staff_id
       WHERE e.application_id = a.id), '[]'::jsonb)
  );
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'demo_application_read', NULL, a.id, 'success', 'read', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$function$
--> statement-breakpoint
CREATE FUNCTION public.vendor_console_demo_application_told(p_token text, p_ip text, p_id uuid, p_phase text, p_channel text, p_expected text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
-- The applicant was told by hand (PP 33/2026 Pasal 87): `before` opens the clearing 3x24 hours later (at once for unreachable), `after` drops the number.
DECLARE
  w record;
  a public.site_demo_applications;
  v_roles text[] := ARRAY['platform_owner', 'onboarding'];
  v_code text;
  v_why text;
  v_now timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'demo_application_told', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO a FROM public.site_demo_applications x WHERE x.id = p_id FOR UPDATE;
  SELECT c.code, c.why INTO v_code, v_why FROM (VALUES
    (1, a.id IS NULL, 'ERR_NOT_FOUND', 'not_found'),
    (2, p_phase IS NULL OR p_phase NOT IN ('before','after') OR p_channel IS NULL OR p_channel NOT IN ('whatsapp','email','phone','unreachable'), 'ERR_INVALID_INPUT', 'invalid_input'),
    (3, a.state IS DISTINCT FROM p_expected, 'ERR_VERSION_CONFLICT', 'stale_state'), (4, a.state = 'jadi_tenant', 'ERR_VERSION_CONFLICT', 'became_tenant'),
    (5, p_phase = 'before' AND a.cleared_at IS NOT NULL, 'ERR_VERSION_CONFLICT', 'already_cleared'), (6, p_phase = 'after' AND a.cleared_at IS NULL, 'ERR_VERSION_CONFLICT', 'not_cleared'),
    (7, p_phase = 'before' AND a.state_changed_at > v_now - make_interval(months => coalesce(public.data_clearing_months('demo_application', (v_now AT TIME ZONE 'Asia/Jakarta')::date), 12)) + interval '7 days',
        'ERR_VERSION_CONFLICT', 'not_due')) c(n, hit, code, why) WHERE c.hit ORDER BY c.n LIMIT 1;
  IF v_code IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_told', NULL, p_id, 'denied', v_why, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', v_code, 'reason', v_why);
  END IF;
  IF p_phase = 'before' AND (a.clearing_told_at IS NULL OR a.clearing_told_at < a.state_changed_at OR a.clearing_told_channel <> p_channel) THEN
    UPDATE public.site_demo_applications SET clearing_told_at = v_now, clearing_told_channel = p_channel WHERE id = a.id;
  ELSIF p_phase = 'after' AND a.after_told_at IS NULL THEN
    UPDATE public.site_demo_applications SET after_told_at = v_now, whatsapp = '+6280000000000' WHERE id = a.id;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_told', NULL, a.id, 'success', p_phase || '_' || p_channel, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END $function$
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_demo_application_told(text, text, uuid, text, text, text) FROM PUBLIC
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_demo_application_told(text, text, uuid, text, text, text) TO clinic_vendor
--> statement-breakpoint
INSERT INTO public.data_clearing_rules (kind, months, starts_on, note) VALUES ('demo_application', 12, '2026-12-24', 'KlinikMu''s own choice for its sales cycle (DECIDED-q-privacy 8, C8d); not checked by a lawyer. A shorter or longer period is a new row.')
