-- 0411_privacy_review_repairs: q-privacy
-- What the outside review of 0332 to 0345 and our own second look found (REVIEW-q-privacy.md). Function bodies only; signatures, tables and rights stay.
-- 1. Clearing by time: only the clinic's own rule counts, and its newest decision wins, also over one planned earlier for a later day.
-- 2. The 3x24 hours after a notice stay when the person is noted as unreachable afterwards; "keep my data" ends every notice recorded before it.
-- 3. The clinic's own message about the clearing no longer hides an earlier message, and an earlier notice is no new contact.
CREATE OR REPLACE FUNCTION public.contact_clearing_months(p_tenant uuid, p_on date) RETURNS integer LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  -- the newest decision of the clinic among those that have started; none, or months NULL = off
  SELECT x.months FROM public.contact_clearing_rules x WHERE x.tenant_id = p_tenant AND x.starts_on <= p_on ORDER BY x.set_at DESC, x.id DESC LIMIT 1
$$
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.contact_clearing_last(p_tenant uuid, p_leads uuid[], p_conversations uuid[]) RETURNS timestamptz LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  -- The last contact of this person. A message of the clinic counts, except the one that tells about the clearing: sent within the day before a recorded notice
  -- (or the hour after), or, while no notice of this round is recorded yet, in the last 7 days (so that the officer has the time to record it). "Keep my data" counts from its record.
  WITH n AS (SELECT x.outcome, x.told_at, x.created_at FROM public.contact_clearing_notices x WHERE x.tenant_id = p_tenant AND (x.lead_id = ANY (p_leads) OR x.conversation_id = ANY (p_conversations))),
  c AS (SELECT k.* FROM public.conversations k WHERE k.tenant_id = p_tenant
       AND (k.id = ANY (p_conversations) OR k.id IN (SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (p_leads)))),
  o AS (SELECT c.last_outbound_at AS at FROM c UNION ALL SELECT m.created_at FROM public.messages m JOIN c ON m.conversation_id = c.id WHERE m.tenant_id = p_tenant AND m.direction = 'out')
  SELECT max(x.at) FROM (
    SELECT greatest(c.created_at, c.last_inbound_at, c.stop_requested_at) AS at FROM c
    UNION ALL SELECT o.at FROM o WHERE NOT EXISTS (SELECT 1 FROM n WHERE n.outcome <> 'keep' AND o.at BETWEEN n.told_at - interval '1 day' AND n.told_at + interval '1 hour')
       AND (o.at < clock_timestamp() - interval '7 days' OR EXISTS (SELECT 1 FROM n WHERE n.outcome <> 'keep'
          AND n.created_at > coalesce((SELECT max(k.created_at) FROM n k WHERE k.outcome = 'keep'), '-infinity') AND n.told_at >= coalesce((SELECT max(c.last_inbound_at) FROM c), '-infinity')))
    UNION ALL SELECT greatest(l.created_at, l.updated_at) FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (p_leads)
    UNION ALL SELECT e.created_at FROM public.lead_events e WHERE e.tenant_id = p_tenant AND e.lead_id = ANY (p_leads)
    UNION ALL SELECT n.created_at FROM n WHERE n.outcome = 'keep') x
$$
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.contact_clearing_told(p_tenant uuid, p_leads uuid[], p_conversations uuid[], p_last timestamptz, OUT outcome text, OUT channel text, OUT told_at timestamptz, OUT opens_at timestamptz) RETURNS record
LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  -- The newest notice after the last contact of this person and recorded after any "keep my data". Clearing opens 3x24 hours after the latest time the person was
  -- told, also when a later attempt did not reach them; at once only when nobody was ever reached.
  WITH n AS (SELECT x.* FROM public.contact_clearing_notices x WHERE x.tenant_id = p_tenant AND (x.lead_id = ANY (p_leads) OR x.conversation_id = ANY (p_conversations))),
  v AS (SELECT n.* FROM n WHERE n.outcome <> 'keep' AND n.told_at >= p_last AND NOT EXISTS (SELECT 1 FROM n k WHERE k.outcome = 'keep' AND k.created_at >= n.created_at))
  SELECT v.outcome, v.channel, v.told_at, greatest(v.told_at, (SELECT max(t.told_at) + interval '72 hours' FROM v t WHERE t.outcome = 'told')) FROM v ORDER BY v.told_at DESC, v.id DESC LIMIT 1
$$
--> statement-breakpoint
-- 4. The same for a demo application; the notice follows the shorter period, as the daily job does.
CREATE OR REPLACE FUNCTION public.vendor_console_demo_application_told(p_token text, p_ip text, p_id uuid, p_phase text, p_channel text, p_expected text) RETURNS jsonb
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
    (7, p_phase = 'before' AND a.state_changed_at > v_now - make_interval(months => least(coalesce(public.data_clearing_months('demo_application', (v_now AT TIME ZONE 'Asia/Jakarta')::date), 12), public.data_clearing_months('demo_application', (a.created_at AT TIME ZONE 'Asia/Jakarta')::date))) + interval '7 days',
        'ERR_VERSION_CONFLICT', 'not_due'),
    -- the applicant was told less than 3x24 hours ago: "unreachable" would clear at once
    (8, p_phase = 'before' AND p_channel = 'unreachable' AND a.clearing_told_channel <> 'unreachable' AND a.clearing_told_at >= a.state_changed_at AND a.clearing_told_at > v_now - interval '72 hours',
        'ERR_VERSION_CONFLICT', 'told_recently')) c(n, hit, code, why) WHERE c.hit ORDER BY c.n LIMIT 1;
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
-- 5. The clinic's legal adviser is a name with letters, as the responsible person already is.
CREATE OR REPLACE FUNCTION public.deposit_legal_record(p_key text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  cur public.deposit_legal_approvals;
  v_id uuid;
  v_on date;
  v_forfeits boolean;
BEGIN
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'kind' - 'approved_on' - 'responsible' - 'lawyer' - 'reference' - 'terms_version' - 'forfeits' - 'max_amount' - 'warned' <> '{}'::jsonb
     OR coalesce(p ->> 'kind', '') NOT IN ('approved','withdrawn') OR coalesce(p ->> 'approved_on', '') !~ '^\d{4}-\d{2}-\d{2}$'
     OR length(btrim(coalesce(p ->> 'responsible', ''))) NOT BETWEEN 3 AND 120 OR p ->> 'responsible' !~ '[[:alpha:]]'
     OR EXISTS (SELECT 1 FROM jsonb_each(p) x WHERE x.key IN ('responsible','lawyer','reference') AND jsonb_typeof(x.value) NOT IN ('string','null'))
     OR p ->> 'lawyer' IS NOT NULL AND (length(btrim(p ->> 'lawyer')) NOT BETWEEN 3 AND 120 OR p ->> 'lawyer' !~ '[[:alpha:]]') OR p ->> 'reference' IS NOT NULL AND length(btrim(p ->> 'reference')) NOT BETWEEN 3 AND 120 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: approval' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_on := (p ->> 'approved_on')::date;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: approved_on' USING ERRCODE = '22023';
  END;
  IF v_on > (clock_timestamp() AT TIME ZONE 'Asia/Jayapura')::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: approved_on' USING ERRCODE = '22023';
  END IF;
  cur := public.deposit_approval(a.tenant_id);
  IF p ->> 'kind' = 'approved' THEN
    IF jsonb_typeof(p -> 'forfeits') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p -> 'max_amount') IS DISTINCT FROM 'number' OR (p ->> 'max_amount') !~ '^[1-9]\d{0,11}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: approval' USING ERRCODE = '22023';
    END IF;
    v_forfeits := (p ->> 'forfeits')::boolean;
    IF (p ->> 'terms_version') IS DISTINCT FROM public.deposit_terms_version()::text THEN -- the page showed an older text
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: terms_changed' USING ERRCODE = '55000';
    END IF;
    -- a text by which money is lost: the clinic's own legal adviser agreed in writing, and the warning was read
    IF v_forfeits AND (NULLIF(btrim(p ->> 'lawyer'), '') IS NULL OR (p -> 'warned') IS DISTINCT FROM 'true'::jsonb) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: forfeit_adviser' USING ERRCODE = '22023';
    END IF;
  ELSIF cur.id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_approved' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.deposit_legal_approvals (tenant_id, kind, approved_on, responsible_name, lawyer, reference, terms_version, terms_text, forfeits, max_amount, command_key, recorded_by, recorded_as)
  VALUES (a.tenant_id, p ->> 'kind', v_on, btrim(p ->> 'responsible'), NULLIF(btrim(p ->> 'lawyer'), ''), NULLIF(btrim(p ->> 'reference'), ''),
          CASE WHEN p ->> 'kind' = 'approved' THEN public.deposit_terms_version() ELSE cur.terms_version END,
          CASE WHEN p ->> 'kind' = 'approved' THEN public.deposit_terms_template(v_forfeits) ELSE cur.terms_text END,
          CASE WHEN p ->> 'kind' = 'approved' THEN v_forfeits ELSE cur.forfeits END, CASE WHEN p ->> 'kind' = 'approved' THEN (p ->> 'max_amount')::bigint ELSE cur.max_amount END,
          p_key, a.staff_id, a.role)
  RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'deposit_legal_approval', v_id, 'success', CASE WHEN p ->> 'kind' = 'approved' THEN 'deposit_terms_approved' ELSE 'deposit_terms_withdrawn' END);
  RETURN jsonb_build_object('id', v_id, 'kind', p ->> 'kind');
END
$$
--> statement-breakpoint
-- 6. The paragraph a parent or guardian signs is compared with the one that was shown (a paper noted or a name corrected meanwhile).
CREATE OR REPLACE FUNCTION public.procedure_consent_capture(p_visit uuid, p_plan uuid, p jsonb, p_signature bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.consent_actor(true);
  tg record := public.consent_target(a, p_visit, p_plan);
  v public.visits := tg.v;
  e public.examinations := tg.e;
  c public.care_plans := tg.c;
  pt public.patients;
  v_today date;
  v_text text;
  v_prev public.procedure_consents;
  v_id uuid;
  v_guardian boolean;
  v_more text;
  s record;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'signer' - 'guardian_name' - 'guardian_relation' - 'guardian_text' - 'expected_hash' <> '{}'::jsonb
     OR coalesce(p ->> 'signer', '') NOT IN ('patient','guardian') OR coalesce(p ->> 'expected_hash', '') !~ '^[0-9a-f]{64}$'
     OR (p ->> 'signer' = 'guardian') <> (p ? 'guardian_name' AND p ? 'guardian_relation')
     OR p ? 'guardian_name' AND length(btrim(coalesce(p ->> 'guardian_name', ''))) NOT BETWEEN 2 AND 120
     OR p ? 'guardian_relation' AND coalesce(p ->> 'guardian_relation', '') NOT IN ('ayah','ibu','wali','lainnya') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: consent' USING ERRCODE = '22023';
  END IF;
  IF p_signature IS NULL OR octet_length(p_signature) NOT BETWEEN 68 AND 204800
     OR substring(p_signature FROM 1 FOR 8) <> '\x89504e470d0a1a0a'::bytea OR substring(p_signature FROM 13 FOR 4) <> '\x49484452'::bytea THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: signature' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: empty_plan' USING ERRCODE = '22023';
  END IF;
  -- The guardian rule on the branch-local date (DEC-050).
  SELECT * INTO pt FROM public.patients WHERE tenant_id = v.tenant_id AND id = public.patient_canonical(v.tenant_id, v.patient_id);
  SELECT (clock_timestamp() AT TIME ZONE b.timezone)::date INTO v_today FROM public.branches b WHERE b.tenant_id = v.tenant_id AND b.id = v.branch_id;
  v_guardian := p ->> 'signer' = 'guardian';
  IF NOT v_guardian AND (pt.birth_date > (v_today - interval '18 years')::date OR pt.identity_type = 'newborn_via_guardian') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: guardian_required' USING ERRCODE = '22023';
  END IF;
  -- The text signed is the text shown: a plan changed since is refused.
  s := public.consent_sheet(v, c.id);
  -- 0271: a risky treatment is signed for after a doctor has confirmed the explanation (from the date the facility head set).
  IF s.rule AND (s.x).id IS NULL AND EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
       AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id) AND public.consent_item_risky(t)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_explained' USING ERRCODE = '55000';
  END IF;
  v_text := s.body;
  IF encode(sha256(convert_to(v_text, 'UTF8')), 'hex') <> p ->> 'expected_hash' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: plan_changed' USING ERRCODE = '55000';
  END IF;
  -- 0335: a parent or guardian signs one more paragraph (UU 17/2023 Pasal 293), shown above the signature; part of the stored text and its hash.
  IF s.rule AND v_guardian AND (pt.birth_date > (v_today - interval '18 years')::date OR pt.identity_type = 'newborn_via_guardian') THEN
    v_more := public.consent_guardian_text(btrim(p ->> 'guardian_name'), p ->> 'guardian_relation', pt.full_name,
      (SELECT g.document_seen FROM public.guardians g WHERE g.tenant_id = v.tenant_id AND g.patient_id = pt.id AND g.document_seen IS NOT NULL
          AND lower(btrim(g.guardian_name)) = lower(btrim(p ->> 'guardian_name')) ORDER BY g.document_seen LIMIT 1));
    v_text := v_text || E'\n\n' || v_more;
  END IF;
  -- The paragraph signed is the paragraph shown; the previous image does not send it.
  IF p ? 'guardian_text' AND (p ->> 'guardian_text') IS DISTINCT FROM coalesce(v_more, '') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: plan_changed' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO v_prev FROM public.procedure_consents x WHERE x.tenant_id = c.tenant_id AND x.plan_id = c.id AND x.state = 'active' FOR UPDATE;
  v_id := public.uuid_generate_v7();
  IF v_prev.id IS NOT NULL THEN
    UPDATE public.procedure_consents SET state = 'superseded', superseded_at = clock_timestamp(), superseded_by_id = v_id
     WHERE tenant_id = v_prev.tenant_id AND id = v_prev.id;
  END IF;
  INSERT INTO public.procedure_consents (id, tenant_id, branch_id, patient_id, visit_id, examination_id, plan_id, version, signer, guardian_name, guardian_relation,
                                         captured_by, captured_as, consent_text, content_hash, signature_png, signature_sha256, signature_size, explanation_id, witnessed)
  VALUES (v_id, v.tenant_id, v.branch_id, pt.id, v.id, e.id, c.id,
          coalesce((SELECT max(version) FROM public.procedure_consents x WHERE x.tenant_id = c.tenant_id AND x.plan_id = c.id), 0) + 1,
          p ->> 'signer', CASE WHEN v_guardian THEN btrim(p ->> 'guardian_name') END, CASE WHEN v_guardian THEN p ->> 'guardian_relation' END,
          a.staff_id, a.role, v_text, encode(sha256(convert_to(v_text, 'UTF8')), 'hex'),
          p_signature, encode(sha256(p_signature), 'hex'), octet_length(p_signature), (s.x).id,
          -- Pasal 9: a health worker beside who explained, with a licence valid here now (CLINICAL-24).
          (s.x).id IS NOT NULL AND (s.x).explained_by <> a.staff_id AND public.credential_valid(a.staff_id, a.branch_id, clock_timestamp()));
  INSERT INTO public.procedure_consent_items (tenant_id, branch_id, consent_id, plan_item_id, stage, catalog_version_id, qty, dose_micro, dose_unit, scope, estimated_cost)
  SELECT v.tenant_id, v.branch_id, v_id, t.id, t.stage, t.catalog_version_id, t.qty, t.dose_micro, t.dose_unit,
         (s.x).scopes ->> t.id::text, CASE WHEN s.rule THEN (public.consent_item_cost(t.tenant_id, v.branch_id, t)).cost END
    FROM public.plan_items t WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id);
  UPDATE public.visits SET consent = 'done' WHERE tenant_id = v.tenant_id AND id = v.id AND closed_at IS NULL AND consent <> 'done';
  PERFORM public.audit_append('sign', 'procedure_consent', v_id, 'success', 'consent_recorded');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v.branch_id, 'ConsentRecorded', 'procedure_consent', v_id,
          jsonb_strip_nulls(jsonb_build_object('consent_id', v_id, 'visit_id', v.id, 'plan_id', c.id, 'branch_id', v.branch_id,
                                               'superseded_id', v_prev.id, 'signer', p ->> 'signer')));
  RETURN v_id;
END
$$
--> statement-breakpoint
-- 7. A lead found by its number may belong to a chat of another number: that chat's patient or open complaint holds the clearing too.
CREATE OR REPLACE FUNCTION public.contact_clearing_scope(p_tenant uuid, p_lead uuid, p_conversation uuid, OUT wa text, OUT leads uuid[], OUT conversations uuid[], OUT blocked text)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- Everything that carries this person's number: the asked lead or chat, and every lead and chat of the same number. `blocked` says why it may
-- not be cleared now: 'patient' (linked to a patient, or the number of a registered patient or guardian), 'complaint' (an open one from the chat),
-- 'processing' (a webhook of the chat still waits for its worker, or a reply queued in the last 10 minutes has no answer yet).
BEGIN
  SELECT coalesce(c.contact_wa_id, ltrim(l.contact_phone, '+')) INTO wa
    FROM (SELECT 1) one
    LEFT JOIN public.leads l ON l.tenant_id = p_tenant AND l.id = p_lead
    LEFT JOIN public.conversations c ON c.tenant_id = p_tenant AND c.id = coalesce(p_conversation, l.conversation_id);
  SELECT coalesce(array_agg(c.id ORDER BY c.id), '{}') INTO conversations FROM public.conversations c
   WHERE c.tenant_id = p_tenant AND c.clearing_id IS NULL
     AND (c.id = p_conversation OR c.contact_wa_id = wa OR c.id = (SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = p_lead));
  SELECT coalesce(array_agg(l.id ORDER BY l.id), '{}') INTO leads FROM public.leads l
   WHERE l.tenant_id = p_tenant AND l.clearing_id IS NULL
     AND (l.id = p_lead OR l.conversation_id = ANY (contact_clearing_scope.conversations) OR l.contact_phone = '+' || wa);
  blocked := CASE
    WHEN EXISTS (SELECT 1 FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (contact_clearing_scope.leads) AND l.patient_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.conversations c WHERE c.tenant_id = p_tenant AND c.id = ANY (contact_clearing_scope.conversations) AND c.patient_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.leads l JOIN public.conversations c ON c.tenant_id = l.tenant_id AND c.id = l.conversation_id WHERE l.tenant_id = p_tenant AND l.id = ANY (contact_clearing_scope.leads) AND c.patient_id IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.outbound_messages o WHERE o.tenant_id = p_tenant AND o.conversation_id = ANY (contact_clearing_scope.conversations))
      OR EXISTS (SELECT 1 FROM public.contact_points x WHERE x.tenant_id = p_tenant AND x.value = '+' || wa)
      OR EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = p_tenant AND g.phone = '+' || wa)
      OR EXISTS (SELECT 1 FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (contact_clearing_scope.leads)
                  AND (EXISTS (SELECT 1 FROM public.contact_points x WHERE x.tenant_id = p_tenant AND x.value = l.contact_phone)
                    OR EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = p_tenant AND g.phone = l.contact_phone))) THEN 'patient'
    WHEN EXISTS (SELECT 1 FROM public.complaint_tasks t JOIN public.messages m ON m.tenant_id = t.tenant_id AND m.id = t.message_id
                  WHERE t.tenant_id = p_tenant AND t.state <> 'resolved' AND (m.conversation_id = ANY (contact_clearing_scope.conversations)
                    OR m.conversation_id IN (SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (contact_clearing_scope.leads)))) THEN 'complaint'
    WHEN EXISTS (SELECT 1 FROM public.meta_webhook_receipts r JOIN public.messages m ON m.provider_message_id IN (r.provider_event_id, r.target_message_id)
                  WHERE m.tenant_id = p_tenant AND m.conversation_id = ANY (contact_clearing_scope.conversations) AND r.tenant_id = p_tenant AND r.state = 'received')
      OR EXISTS (SELECT 1 FROM public.messages m WHERE m.tenant_id = p_tenant AND m.conversation_id = ANY (contact_clearing_scope.conversations)
                  AND m.status = 'queued' AND m.created_at > clock_timestamp() - interval '10 minutes') THEN 'processing' END;
END $function$
--> statement-breakpoint
-- 8. The number of a cleared application stays 14 days at most; the job runs once a day.
CREATE OR REPLACE FUNCTION public.demo_application_clear_due()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- The daily job. Nothing without a rule in force. An application keeps the shorter of the period in force now and the one in force when it was sent; one
-- that became a customer follows the contract file. 0334: skipped without a notice recorded after the last status, at least 3x24 hours ago; the number stays
-- until the person was told that the data is gone, 14 days at most (13 days and the time until the next daily run). The clock is the database's own: no caller can make a period end early.
DECLARE
  d record;
  v_now timestamptz := clock_timestamp();
  v_months integer := public.data_clearing_months('demo_application', (v_now AT TIME ZONE 'Asia/Jakarta')::date);
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'demo_application_clear_due runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR d IN SELECT x.id FROM public.site_demo_applications x WHERE x.cleared_at < v_now - interval '13 days' AND x.whatsapp <> '+6280000000000'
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
-- 9. The wish of a merged patient reads every record of the person.
CREATE OR REPLACE FUNCTION public.patient_promo_wish(p_patient uuid) RETURNS timestamptz LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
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
  v_ids := public.patient_cluster(t, public.patient_canonical(t, p_patient));
  SELECT max(i.promo_wish_at) INTO v_at FROM public.public_booking_intents i JOIN public.appointments a ON a.tenant_id = i.tenant_id AND a.id = i.appointment_id
   WHERE i.tenant_id = t AND i.promo_wish_at IS NOT NULL AND a.patient_id = ANY (v_ids);
  IF v_at IS NULL OR EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = t AND p.id = ANY (v_ids) AND p.birth_date > ((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date - interval '18 years')::date)
     OR EXISTS (SELECT 1 FROM public.consents k WHERE k.tenant_id = t AND k.patient_id = ANY (v_ids) AND k.purpose = 'marketing_wa' AND (k.withdrawn_at IS NULL OR k.withdrawn_at >= v_at))
     OR EXISTS (SELECT 1 FROM public.conversations c WHERE c.tenant_id = t AND c.stop_requested_at >= v_at AND (c.patient_id = ANY (v_ids) OR public.promo_number_recorded(t, p_patient, c.contact_wa_id))) THEN
    RETURN NULL;
  END IF;
  RETURN v_at;
END $function$
