-- 0246_promo_rules_repairs: review of 0243 (P27, b-access-3; rulebook 147, 186, 187, 189, 191). Expand-only: functions from their last bodies, one data step.
-- 1. A BERHENTI / STOP that came before the chat was matched (or before the number was the patient's) no longer leaves a consent that looks active, is
--    never used and cannot be given again. 2. At 18 the patient can sign every consent again, the care notice too. 3. The review request goes out only
--    from the daily scan. 4. Refill: not on the day of the sale, one reminder for the last purchase. 5. Plan reminders queued as care before 0243 stop.
-- One place that ends promo consents for a stop: the consents of these patients given up to p_at, without a staff member
CREATE FUNCTION public.promo_stop_apply(p_tenant uuid, p_branch uuid, p_patients uuid[], p_at timestamptz) RETURNS integer
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k public.consents;
  v_now timestamptz := clock_timestamp();
  v_n integer := 0;
BEGIN
  FOR k IN SELECT x.* FROM public.consents x WHERE x.tenant_id = p_tenant AND x.purpose = 'marketing_wa' AND x.withdrawn_at IS NULL AND x.granted_at <= p_at
             AND x.patient_id = ANY (p_patients)
           ORDER BY x.id FOR UPDATE LOOP
    UPDATE public.consents SET withdrawn_at = v_now, withdraw_channel = 'whatsapp', withdraw_reason = 'Pasien menulis BERHENTI atau STOP di WhatsApp'
     WHERE tenant_id = k.tenant_id AND id = k.id;
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
    VALUES (k.tenant_id, p_branch, 'ConsentRecorded', 'consent', k.id, NULL, NULL, v_now,
            jsonb_build_object('consent_id', k.id, 'patient_id', k.patient_id, 'consent_text_id', k.consent_text_id, 'purpose', k.purpose, 'change', 'withdrawn'));
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_stop_apply(uuid, uuid, uuid[], timestamptz) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_stop_handle(p jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  rt record;
  m public.messages;
  c public.conversations;
  v_now timestamptz := clock_timestamp();
  v_at timestamptz;
  v_ids uuid[];
  v_n integer;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the webhook path is unbound' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'phone_number_id' - 'provider_message_id' <> '{}'::jsonb OR p ->> 'provider_message_id' IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: stop' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO rt FROM public.waba_route_resolve(p ->> 'phone_number_id');
  IF rt.tenant_id IS NULL THEN
    RETURN 'no_message';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || rt.tenant_id::text, 0));
  SELECT * INTO m FROM public.messages x WHERE x.tenant_id = rt.tenant_id AND x.provider_message_id = p ->> 'provider_message_id' AND x.direction = 'in';
  IF m.id IS NULL THEN
    RETURN 'no_message';
  END IF;
  SELECT * INTO c FROM public.conversations x WHERE x.tenant_id = m.tenant_id AND x.id = m.conversation_id FOR UPDATE;
  -- the moment the patient wrote it, never later than now; a stop that arrives late does not undo a consent given after it
  -- (Meta writes whole seconds, so the end of that second counts)
  v_at := least(coalesce(date_trunc('second', m.provider_at) + interval '1 second', v_now), v_now);
  UPDATE public.conversations SET stop_requested_at = greatest(stop_requested_at, v_at), updated_at = v_now WHERE tenant_id = c.tenant_id AND id = c.id;
  -- the matched patient and everybody whose recorded number this is, with their merged records
  SELECT coalesce(array_agg(DISTINCT u.id), '{}') INTO v_ids
    FROM (SELECT c.patient_id AS p WHERE c.patient_id IS NOT NULL
          UNION SELECT cp.patient_id FROM public.contact_points cp WHERE cp.tenant_id = c.tenant_id AND cp.kind = 'phone' AND cp.value = '+' || c.contact_wa_id) w
    CROSS JOIN LATERAL unnest(public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, w.p))) u(id);
  v_n := public.promo_stop_apply(c.tenant_id, c.branch_id, v_ids, v_at);
  RETURN CASE WHEN v_n > 0 THEN 'withdrawn' ELSE 'noted' END;
END
$$;--> statement-breakpoint
-- Matching (from 0243): a chat that already carries a stop ends the older promo consent of the patient it is matched to
CREATE OR REPLACE FUNCTION public.inbox_conversation_update(p_conversation uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.inbox_actor();
  c public.conversations;
  v_now timestamptz;
  v_action text := p ->> 'action';
  v_uuid uuid;
  v_assignee uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR v_action NOT IN ('assign','unassign','route','match','close','reopen','labels')
     OR p - 'action' - 'staff_id' - 'branch_id' - 'patient_id' - 'labels' - 'reason' <> '{}'::jsonb
     OR p ? 'reason' AND (v_action <> 'match' OR p ->> 'reason' IS NULL OR p ->> 'reason' NOT IN ('nomor_baru','nomor_kedua','nomor_keluarga')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: update' USING ERRCODE = '22023';
  END IF;
  c := public.inbox_conversation_for(a.tenant_id, p_conversation);
  v_now := clock_timestamp();
  BEGIN
    v_uuid := coalesce(p ->> 'staff_id', p ->> 'branch_id', p ->> 'patient_id')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: id' USING ERRCODE = '22023';
  END;
  IF v_action = 'assign' THEN
    -- an active inbox member who can read this conversation's branch
    IF NOT EXISTS (
         SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
          WHERE s.tenant_id = c.tenant_id AND s.id = v_uuid AND m.effective_from <= v_now AND (m.effective_to IS NULL OR m.effective_to > v_now)
            AND (EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role = 'central_cs')
              OR EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id
                           AND sb.role IN ('manager','fo_cashier','bc') AND (c.branch_id IS NULL OR sb.branch_id = c.branch_id)))) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.conversations SET assignee_staff_id = v_uuid, assigned_at = v_now, updated_at = v_now WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSIF v_action = 'unassign' THEN
    UPDATE public.conversations SET assignee_staff_id = NULL, assigned_at = NULL, updated_at = v_now WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSIF v_action = 'route' THEN
    -- a brand-wide conversation to one of the caller's branches (or any branch for central_cs); then SET-42
    IF c.branch_id IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_routed' USING ERRCODE = '55000';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = c.tenant_id AND b.id = v_uuid)
       OR (a.role <> 'central_cs' AND NOT public.app_branch_allowed(v_uuid)) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
    END IF;
    v_assignee := CASE WHEN c.assignee_staff_id IS NULL AND public.inbox_assignment_mode(c.tenant_id, v_uuid, v_now) = 'bergilir'
                       THEN public.inbox_next_assignee(c.tenant_id, v_uuid, v_now) END;
    UPDATE public.conversations SET branch_id = v_uuid, updated_at = v_now,
           assignee_staff_id = coalesce(assignee_staff_id, v_assignee), assigned_at = CASE WHEN assignee_staff_id IS NULL AND v_assignee IS NOT NULL THEN v_now ELSE assigned_at END
     WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSIF v_action = 'match' THEN
    IF NOT EXISTS (SELECT 1 FROM public.patients pt WHERE pt.tenant_id = c.tenant_id AND pt.id = v_uuid) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
    END IF;
    IF public.promo_number_recorded(c.tenant_id, v_uuid, c.contact_wa_id) THEN
      p := p - 'reason';
    ELSIF NOT p ? 'reason' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: match_reason_required' USING ERRCODE = '55000';
    END IF;
    UPDATE public.conversations SET patient_id = public.patient_canonical(c.tenant_id, v_uuid), updated_at = v_now WHERE tenant_id = c.tenant_id AND id = c.id;
    IF c.stop_requested_at IS NOT NULL THEN
      PERFORM public.promo_stop_apply(c.tenant_id, c.branch_id, public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, v_uuid)), c.stop_requested_at);
    END IF;
  ELSIF v_action IN ('close','reopen') THEN
    UPDATE public.conversations SET state = CASE WHEN v_action = 'close' THEN 'closed' ELSE 'open' END, updated_at = v_now
     WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSE
    IF jsonb_typeof(p -> 'labels') IS DISTINCT FROM 'array' OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(p -> 'labels') e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~ '^[a-z][a-z0-9_]{1,30}$') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: labels' USING ERRCODE = '22023';
    END IF;
    UPDATE public.conversations SET labels = ARRAY(SELECT DISTINCT e #>> '{}' FROM jsonb_array_elements(p -> 'labels') e ORDER BY 1), updated_at = v_now
     WHERE tenant_id = c.tenant_id AND id = c.id;
  END IF;
  PERFORM public.audit_append('settings_change', 'conversation', c.id, 'success', 'inbox_' || v_action || coalesce('_' || (p ->> 'reason'), ''));
  RETURN (SELECT jsonb_build_object('id', x.id, 'branch_id', x.branch_id, 'assignee_staff_id', x.assignee_staff_id, 'patient_id', x.patient_id,
                  'state', x.state, 'labels', to_jsonb(x.labels)) FROM public.conversations x WHERE x.tenant_id = c.tenant_id AND x.id = c.id);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: update' USING ERRCODE = '22023';
END
$$;--> statement-breakpoint
-- Consents (guard from 0059): the care notice is still never withdrawn; only one signed before the 18th birthday ends, when the grown patient signs
CREATE OR REPLACE FUNCTION public.consents_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'consents are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.withdrawn_at IS NOT NULL OR NEW.withdrawn_by IS NOT NULL OR NEW.withdrawn_as IS NOT NULL
       OR NEW.withdraw_channel IS NOT NULL OR NEW.withdraw_reason IS NOT NULL THEN
      RAISE EXCEPTION 'a consent is recorded granted; withdrawal is a later change' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.patient_id, NEW.purpose, NEW.consent_text_id, NEW.granted_at, NEW.granted_by, NEW.granted_as, NEW.grant_channel)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.patient_id, OLD.purpose, OLD.consent_text_id, OLD.granted_at, OLD.granted_by, OLD.granted_as, OLD.grant_channel) THEN
    RAISE EXCEPTION 'a consent grant is never changed' USING ERRCODE = '42501';
  END IF;
  IF OLD.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION 'a withdrawal is recorded once' USING ERRCODE = '42501';
  END IF;
  IF OLD.purpose = 'care_notice' AND NOT coalesce((
       SELECT extract(year FROM age((OLD.granted_at AT TIME ZONE 'Asia/Jakarta')::date, pt.birth_date)) < 18
          AND extract(year FROM age((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date, pt.birth_date)) >= 18
         FROM public.patients pt WHERE pt.tenant_id = OLD.tenant_id AND pt.id = public.patient_canonical(OLD.tenant_id, OLD.patient_id)), false) THEN
    RAISE EXCEPTION 'the care notice is the facility''s legal basis and is not withdrawn' USING ERRCODE = '42501';
  END IF;
  IF NEW.withdrawn_at IS NULL THEN
    RAISE EXCEPTION 'the only change to a consent is its withdrawal' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- Granting (from 0243): a consent from before the 18th birthday is replaced for every purpose, and a promo consent that a stop has ended for good too
CREATE OR REPLACE FUNCTION public.consent_grant(p_patient uuid, p_purpose text, p_text uuid, p_channel text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_current uuid;
  v_id uuid := public.uuid_generate_v7();
  v_birth date;
  k public.consents;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['fo_cashier','central_cs','bc','doctor','records_officer','manager']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not record consents' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot record consents now' USING ERRCODE = '42501';
  END IF;
  IF p_purpose IS NULL OR p_purpose NOT IN ('care_notice','clinical_photo','marketing_wa','publication') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: purpose' USING ERRCODE = '22023';
  END IF;
  IF p_channel IS NULL OR p_channel NOT IN ('in_person','paper','whatsapp','phone') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: channel' USING ERRCODE = '22023';
  END IF;
  -- Two grants for one patient already serialize on tenant_actor_lock (the tenant's staff_access
  -- advisory lock), and consents_one_active backs the rule; no row lock is needed here.
  PERFORM 1 FROM public.patients WHERE tenant_id = a.tenant_id AND id = p_patient AND NOT public.patient_is_merged(a.tenant_id, p_patient); -- T-042
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.consent_texts WHERE tenant_id = a.tenant_id AND id = p_text AND purpose = p_purpose) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: consent text not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT id INTO v_current FROM public.consent_texts
   WHERE tenant_id = a.tenant_id AND purpose = p_purpose AND effective_from <= clock_timestamp()
   ORDER BY version DESC LIMIT 1;
  IF v_current IS DISTINCT FROM p_text THEN
    RETURN jsonb_build_object('ok', false, 'code', 'consent_text_changed');
  END IF;
  SELECT birth_date INTO v_birth FROM public.patients WHERE tenant_id = a.tenant_id AND id = p_patient;
  IF extract(year FROM age((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date, v_birth)) < 18 THEN
    -- rule 191: promos never go to a patient under 18, whoever agreed
    IF p_purpose = 'marketing_wa' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'under_age');
    END IF;
  ELSE
    -- rule 191: what was signed before the 18th birthday ends when the patient agrees
    FOR k IN SELECT * FROM public.consents x WHERE x.tenant_id = a.tenant_id AND x.patient_id = ANY (public.patient_cluster(a.tenant_id, p_patient)) AND x.purpose = p_purpose
                AND x.withdrawn_at IS NULL AND extract(year FROM age((x.granted_at AT TIME ZONE 'Asia/Jakarta')::date, v_birth)) < 18 ORDER BY x.id FOR UPDATE LOOP
      UPDATE public.consents SET withdrawn_at = clock_timestamp(), withdrawn_by = a.staff_id, withdrawn_as = a.role, withdraw_channel = p_channel,
             withdraw_reason = 'Diganti persetujuan pasien sendiri setelah berusia 18 tahun' WHERE tenant_id = k.tenant_id AND id = k.id;
      INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
      VALUES (a.branch_id, 'ConsentRecorded', 'consent', k.id, jsonb_build_object('consent_id', k.id, 'patient_id', k.patient_id,
              'consent_text_id', k.consent_text_id, 'purpose', k.purpose, 'change', 'withdrawn'));
    END LOOP;
    -- rule 186: what is left is blocked by a stop (a number added to the patient after it): it ends here, so the new consent counts
    IF p_purpose = 'marketing_wa' AND NOT public.promo_allowed(a.tenant_id, p_patient) THEN
      PERFORM public.promo_stop_apply(a.tenant_id, a.branch_id, public.patient_cluster(a.tenant_id, p_patient), clock_timestamp());
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.consents WHERE tenant_id = a.tenant_id AND patient_id = ANY (public.patient_cluster(a.tenant_id, p_patient)) AND purpose = p_purpose AND withdrawn_at IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'already_granted');
  END IF;
  INSERT INTO public.consents (id, tenant_id, patient_id, purpose, consent_text_id, granted_at, granted_by, granted_as, grant_channel)
  VALUES (v_id, a.tenant_id, p_patient, p_purpose, p_text, clock_timestamp(), a.staff_id, a.role, p_channel);
  PERFORM public.audit_append('settings_change', 'consent', v_id, 'success', 'consent_granted');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.branch_id, 'ConsentRecorded', 'consent', v_id, jsonb_build_object('consent_id', v_id, 'patient_id', p_patient,
          'consent_text_id', p_text, 'purpose', p_purpose, 'change', 'granted'));
  RETURN jsonb_build_object('ok', true, 'consent_id', v_id);
END
$$;--> statement-breakpoint
-- The queue (from 0243): the review request only from the daily scan (rule 189: the same for everyone, once in 12 months, nobody picks who gets it)
CREATE OR REPLACE FUNCTION public.outbound_enqueue_do(p_tenant uuid, p_key text, p_purpose text, p_patient uuid, p_branch uuid, p_template uuid,
                                           p_source_kind text, p_source_id uuid, p_planned date, p_by uuid, p_as text, p_now timestamptz) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid;
  v_patient uuid;
  v_phone text;
  t public.wa_templates;
  n public.wa_numbers;
  v_conv uuid;
  v_category text := CASE WHEN p_purpose = 'promo' THEN 'marketing' ELSE 'utility' END;
BEGIN
  SELECT o.id INTO v_id FROM public.outbound_messages o WHERE o.tenant_id = p_tenant AND o.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  -- P27: one legal gate for every promo (campaign, birthday, refill, plan, review, a code)
  IF v_category = 'marketing' AND NOT public.campaign_gate_open(p_tenant) THEN
    RAISE EXCEPTION 'ERR_GATE_CLOSED: campaign_sending' USING ERRCODE = '42501';
  END IF;
  v_patient := public.patient_canonical(p_tenant, p_patient);
  IF NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = p_tenant AND x.id = v_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  -- an approved template of the purpose's category whose body passes W-05 (PRIV-15: no diagnosis, photo or service name)
  SELECT * INTO t FROM public.wa_templates x WHERE x.tenant_id = p_tenant AND x.id = p_template;
  IF t.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: template not found' USING ERRCODE = 'P0002';
  END IF;
  IF t.status <> 'approved' OR t.category <> v_category THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: template_not_usable' USING ERRCODE = '55000';
  END IF;
  IF t.name = 'ajakan_ulasan' AND NOT (p_by IS NULL AND p_key LIKE 'auto:ulasan:%') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: review_template' USING ERRCODE = '55000';
  END IF;
  IF NOT public.outbound_template_ok(p_tenant, t.body) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: template_clinical_content' USING ERRCODE = '22023';
  END IF;
  -- PR-4, P27: a promo needs promo_allowed (consent at 18 or older, no stop) at enqueue; re-checked at dispatch
  IF v_category = 'marketing' AND NOT public.promo_allowed(p_tenant, v_patient) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_marketing_consent' USING ERRCODE = '55000';
  END IF;
  -- the cluster's primary phone (contact_points carry '+'; WhatsApp ids do not)
  SELECT ltrim(cp.value, '+') INTO v_phone FROM public.contact_points cp
   WHERE cp.tenant_id = p_tenant AND cp.kind = 'phone' AND cp.patient_id = ANY (public.patient_cluster(p_tenant, v_patient))
   ORDER BY (cp.patient_id = v_patient) DESC, cp.is_primary DESC, cp.id LIMIT 1;
  IF v_phone IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_phone_required' USING ERRCODE = '55000';
  END IF;
  -- a sendable number of the template's WABA: the branch's, else brand-wide, else the earliest sendable
  SELECT x.* INTO n FROM public.wa_numbers x
   WHERE x.tenant_id = p_tenant AND x.waba_id = t.waba_id AND public.inbox_can_send(p_tenant, x.waba_id, x.id)
   ORDER BY (x.branch_id IS NOT DISTINCT FROM p_branch) DESC, (x.branch_id IS NULL) DESC, x.added_at, x.id LIMIT 1;
  IF n.id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: number_not_sending' USING ERRCODE = '55000';
  END IF;
  -- first contact: the conversation exists without a window (approved templates send regardless of it, P2-1)
  INSERT INTO public.conversations (tenant_id, waba_id, wa_number_id, branch_id, contact_wa_id, patient_id, created_at, updated_at)
  VALUES (p_tenant, n.waba_id, n.id, coalesce(n.branch_id, p_branch), v_phone, v_patient, p_now, p_now)
  ON CONFLICT (tenant_id, wa_number_id, contact_wa_id) DO NOTHING;
  SELECT c.id INTO v_conv FROM public.conversations c WHERE c.tenant_id = p_tenant AND c.wa_number_id = n.id AND c.contact_wa_id = v_phone;
  INSERT INTO public.outbound_messages (tenant_id, branch_id, purpose, category, template_id, patient_id, waba_id, wa_number_id, conversation_id,
                                        contact_wa_id, source_kind, source_id, planned_for, command_key, enqueued_by, enqueued_as, created_at)
  VALUES (p_tenant, p_branch, p_purpose, v_category, t.id, v_patient, n.waba_id, n.id, v_conv, v_phone, p_source_kind, p_source_id, p_planned,
          p_key, p_by, p_as, p_now)
  RETURNING id INTO v_id;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
  VALUES (p_tenant, p_branch, 'OutboundMessageQueued', 'outbound_message', v_id, p_by, p_as, p_now,
          jsonb_build_object('outbound_id', v_id, 'patient_id', v_patient, 'purpose', p_purpose, 'category', v_category, 'source_kind', p_source_kind,
                             'source_id', p_source_id));
  RETURN v_id;
END
$$;--> statement-breakpoint
-- The inbox (from 0243): the same for a single template
CREATE OR REPLACE FUNCTION public.inbox_send_queue(p_key text, p_conversation uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.inbox_actor();
  c public.conversations;
  t public.wa_templates;
  v_now timestamptz;
  v_id uuid;
  v_kind text := p ->> 'kind';
  v_template uuid;
BEGIN
  SELECT m.id INTO v_id FROM public.messages m WHERE m.tenant_id = a.tenant_id AND m.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN (SELECT jsonb_build_object('message_id', m.id, 'status', m.status, 'replayed', true, 'conversation_id', m.conversation_id)
              FROM public.messages m WHERE m.tenant_id = a.tenant_id AND m.id = v_id);
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR v_kind NOT IN ('text','template')
     OR p - 'kind' - 'body_enc' - 'body_dek_ref' - 'template_id' <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: message' USING ERRCODE = '22023';
  END IF;
  c := public.inbox_conversation_for(a.tenant_id, p_conversation);
  v_now := clock_timestamp();
  IF NOT public.inbox_can_send(c.tenant_id, c.waba_id, c.wa_number_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: number_not_sending' USING ERRCODE = '55000';
  END IF;
  IF v_kind = 'text' THEN
    IF c.window_expires_at IS NULL OR v_now >= c.window_expires_at THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: window_closed' USING ERRCODE = '55000';
    END IF;
    IF NOT public.tenant_capability('care_message') THEN
      RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: messaging is not available now' USING ERRCODE = '42501';
    END IF;
  ELSE
    BEGIN
      v_template := (p ->> 'template_id')::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: template' USING ERRCODE = '22023';
    END;
    SELECT * INTO t FROM public.wa_templates x WHERE x.tenant_id = c.tenant_id AND x.id = v_template AND x.waba_id = c.waba_id;
    IF t.id IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: template not found' USING ERRCODE = 'P0002';
    END IF;
    IF t.status <> 'approved' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: template_not_approved' USING ERRCODE = '55000';
    END IF;
    IF NOT public.tenant_capability(CASE WHEN t.category = 'marketing' THEN 'marketing_message' ELSE 'care_message' END) THEN
      RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: messaging is not available now' USING ERRCODE = '42501';
    END IF;
    -- P27 (rules 186, 187). The answer never says which part is missing, so nobody links a stranger's chat to a patient who agreed.
    IF t.name = 'ajakan_ulasan' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: review_template' USING ERRCODE = '55000';
    END IF;
    IF t.category = 'marketing' THEN
      IF NOT public.campaign_gate_open(c.tenant_id) THEN
        RAISE EXCEPTION 'ERR_GATE_CLOSED: campaign_sending' USING ERRCODE = '42501';
      END IF;
      IF c.patient_id IS NULL OR NOT public.promo_number_recorded(c.tenant_id, c.patient_id, c.contact_wa_id) OR NOT public.promo_allowed(c.tenant_id, c.patient_id) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_not_allowed' USING ERRCODE = '55000';
      END IF;
      IF NOT public.promo_hours(c.tenant_id, c.branch_id, v_now) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_hours' USING ERRCODE = '55000';
      END IF;
    END IF;
  END IF;
  INSERT INTO public.messages (tenant_id, conversation_id, direction, sent_via, kind, body_enc, body_dek_ref, template_id, template_category,
                               status, author_staff_id, author_as, command_key, created_at)
  VALUES (c.tenant_id, c.id, 'out', 'cloud_api', v_kind, p ->> 'body_enc', p ->> 'body_dek_ref', t.id, t.category, 'queued', a.staff_id, a.role,
          p_key, v_now)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('message_id', v_id, 'status', 'queued', 'replayed', false, 'conversation_id', c.id, 'waba_id', c.waba_id,
    'wa_number_id', c.wa_number_id, 'template_name', t.name, 'template_language', t.language);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: message' USING ERRCODE = '22023';
END
$$;--> statement-breakpoint
-- The thread (from 0243): the review request is not offered; the stop is shown until the patient agrees again
CREATE OR REPLACE FUNCTION public.inbox_thread_get(p_conversation uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  c public.conversations;
  v_now timestamptz;
  v_cluster uuid[];
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.tenant_actor_lock() x;
  IF a.role NOT IN ('owner','central_cs','manager','fo_cashier','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the inbox' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.conversations x WHERE x.tenant_id = a.tenant_id AND x.id = p_conversation;
  IF c.id IS NULL OR NOT public.inbox_readable(c.tenant_id, c.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: conversation not found' USING ERRCODE = 'P0002';
  END IF;
  v_now := clock_timestamp();
  v_cluster := CASE WHEN c.patient_id IS NOT NULL THEN public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, c.patient_id)) END;
  RETURN jsonb_build_object('role', a.role, 'can_write', a.role <> 'owner', 'now', v_now,
    'promo', CASE WHEN NOT public.campaign_gate_open(c.tenant_id) THEN 'locked' WHEN c.patient_id IS NOT NULL AND public.promo_number_recorded(c.tenant_id, c.patient_id, c.contact_wa_id)
                       AND public.promo_allowed(c.tenant_id, c.patient_id) THEN 'open' ELSE 'refused' END,
    'conversation', jsonb_build_object('id', c.id, 'branch_id', c.branch_id, 'contact_wa_id', c.contact_wa_id, 'contact_name_enc', c.contact_name_enc,
      'patient_id', c.patient_id, 'assignee_staff_id', c.assignee_staff_id, 'state', c.state, 'labels', to_jsonb(c.labels), 'stop_requested_at',
      CASE WHEN c.patient_id IS NOT NULL AND public.promo_allowed(c.tenant_id, c.patient_id) THEN NULL ELSE c.stop_requested_at END,
      'window_expires_at', c.window_expires_at, 'window_open', c.window_expires_at IS NOT NULL AND v_now < c.window_expires_at,
      'sending', public.inbox_can_send(c.tenant_id, c.waba_id, c.wa_number_id)),
    'messages', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'direction', m.direction, 'sent_via', m.sent_via, 'kind', m.kind,
        'body_enc', m.body_enc, 'template_name', (SELECT t.name FROM public.wa_templates t WHERE t.tenant_id = m.tenant_id AND t.id = m.template_id),
        'media_mime_type', m.media_mime_type, 'status', m.status, 'at', coalesce(m.provider_at, m.sent_at, m.created_at),
        'author_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = m.tenant_id AND s.id = m.author_staff_id))
        ORDER BY coalesce(m.provider_at, m.sent_at, m.created_at), m.id)
      FROM public.messages m WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id), '[]'::jsonb),
    'patient', CASE WHEN c.patient_id IS NULL THEN NULL ELSE (SELECT jsonb_build_object('id', pt.id, 'full_name', pt.full_name, 'mrn', pt.mrn,
        'marketing_consent', EXISTS (SELECT 1 FROM public.consents k WHERE k.tenant_id = c.tenant_id AND k.purpose = 'marketing_wa'
                                       AND k.withdrawn_at IS NULL AND k.patient_id = ANY (v_cluster)),
        'next_appointment_at', (SELECT min(ap.starts_at) FROM public.appointments ap WHERE ap.tenant_id = c.tenant_id AND ap.patient_id = ANY (v_cluster)
                                  AND ap.starts_at >= v_now AND ap.state = 'booked'))
      FROM public.patients pt WHERE pt.tenant_id = c.tenant_id AND pt.id = public.patient_canonical(c.tenant_id, c.patient_id)) END,
    'templates', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'language', t.language, 'category', t.category,
        'param_count', t.param_count, 'body', t.body) ORDER BY t.name, t.language)
      FROM public.wa_templates t WHERE t.tenant_id = c.tenant_id AND t.waba_id = c.waba_id AND t.status = 'approved' AND t.name <> 'ajakan_ulasan'), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- Follow-ups (from 0108): 'may be invited' is the same answer as for every promo, so not for a patient under 18 or after a stop
CREATE OR REPLACE FUNCTION public.followup_json(f public.followups, p_role text, p_today date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH m AS (
    SELECT public.promo_allowed(f.tenant_id, f.patient_id) AS consent),
  v AS (
    SELECT m.consent, (p_role IN ('owner','central_cs','manager','bc','finance') OR p_role = 'marketing' AND m.consent) AS identity FROM m)
  SELECT jsonb_build_object(
    'id', f.id, 'branch_id', f.branch_id, 'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = f.tenant_id AND b.id = f.branch_id),
    'rule_code', f.rule_code, 'source_kind', f.source_kind, 'source_id', CASE WHEN v.identity THEN f.source_id END, 'step', f.step,
    'role_queue', f.role_queue, 'assignee_staff_id', f.assignee_staff_id,
    'assignee_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = f.tenant_id AND s.id = f.assignee_staff_id),
    'patient_id', CASE WHEN v.identity OR p_role = 'auditor' THEN f.patient_id END,
    'patient_name', CASE WHEN v.identity THEN (SELECT pt.full_name FROM public.patients pt WHERE pt.tenant_id = f.tenant_id AND pt.id = f.patient_id) END,
    'patient_mrn', CASE WHEN v.identity THEN (SELECT pt.mrn FROM public.patients pt WHERE pt.tenant_id = f.tenant_id AND pt.id = f.patient_id)
                        WHEN p_role = 'auditor' THEN (SELECT '***' || right(pt.mrn, 3) FROM public.patients pt WHERE pt.tenant_id = f.tenant_id AND pt.id = f.patient_id) END,
    'consent_masked', NOT v.identity, 'promo_blocked', f.rule_code = 'dormant' AND NOT v.consent,
    'original_due_on', f.original_due_on, 'due_on', f.due_on, 'snooze_count', f.snooze_count,
    'due_today', f.state = 'open' AND f.due_on = p_today, 'overdue', f.state = 'open' AND f.due_on < p_today,
    'state', f.state, 'outcome', f.outcome,
    'outcome_note', CASE WHEN p_role IN ('owner','central_cs','manager','bc','finance') THEN f.outcome_note END,
    'closed_at', f.closed_at, 'created_at', f.created_at)
  FROM v
$$;--> statement-breakpoint
-- The daily scan (from 0243): when a refill reminder leaves, and for which purchase
CREATE OR REPLACE FUNCTION public.automation_scan_tenant(p_tenant uuid, p_now timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  t record;
  c record;
  v_set jsonb;
  v_cap integer;
  v_k integer;
  v_tz text;
  v_today date;
  v_care uuid;
  v_remind uuid;
  v_promo uuid;
  v_birthday uuid;
  v_survey uuid;
  v_control uuid;
  v_plan uuid;
  v_review uuid;
  v_open boolean;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'automation_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR t IN SELECT tr.id AS tenant_id FROM public.tenants_registry tr WHERE tr.id = p_tenant AND tr.lifecycle_state IN ('onboarding','live','suspended') ORDER BY tr.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || t.tenant_id::text, 0));
    v_set := public.followup_setting(t.tenant_id, 'SET-19', v_now);
    v_cap := (v_set ->> 'batas_harian')::integer;
    v_care := public.automation_template(t.tenant_id, 'tindak_lanjut_perawatan', 'utility');
    v_remind := public.automation_template(t.tenant_id, 'pengingat_janji', 'utility');
    v_promo := public.automation_template(t.tenant_id, 'isi_ulang_produk', 'marketing');
    v_birthday := public.automation_template(t.tenant_id, 'sapaan_ulang_tahun', 'marketing');
    -- P27 (rule 188): care and promo each have their own template, so one text never serves both
    v_survey := public.automation_template(t.tenant_id, 'survei_kunjungan', 'utility');
    v_control := public.automation_template(t.tenant_id, 'kontrol_dokter', 'utility');
    v_plan := public.automation_template(t.tenant_id, 'rencana_perawatan', 'marketing');
    v_review := public.automation_template(t.tenant_id, 'ajakan_ulasan', 'marketing');
    -- while the legal gate is closed no promo scenario writes a row, so nothing is used up and nothing waits
    v_open := public.campaign_gate_open(t.tenant_id);

    -- pengingat: H-k before a booked / confirmed appointment (H-1 and same day are T-095's) → ('care_reminder', 'appointment')
    v_k := (v_set ->> 'pengingat')::integer;
    IF v_k IS NOT NULL THEN
      FOR c IN SELECT ap.id, ap.branch_id, ap.patient_id, ap.starts_at, b.timezone FROM public.appointments ap
                 JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
                WHERE ap.tenant_id = t.tenant_id AND ap.state IN ('booked','confirmed') AND ap.starts_at > v_now
                  AND (ap.starts_at AT TIME ZONE b.timezone)::date = (v_now AT TIME ZONE b.timezone)::date + v_k LOOP
        CONTINUE WHEN (v_now AT TIME ZONE c.timezone)::time < time '07:00' OR (v_now AT TIME ZONE c.timezone)::time >= time '21:00';
        v_today := (v_now AT TIME ZONE c.timezone)::date;
        PERFORM public.automation_occur(t.tenant_id, c.branch_id, 'pengingat', 'appointment', c.id, c.patient_id, v_k, v_today, v_cap,
                                        (c.starts_at AT TIME ZONE c.timezone)::date, c.timezone, 'care_reminder', 'appointment', c.id, v_remind, v_now);
        v_n := v_n + 1;
      END LOOP;
    END IF;

    -- after the visit. Care ('care_reminder', 'followup'): aftercare (needs a counted execution), kepuasan (stops after a refusal), belum_jadwal
    -- (only a check-up the doctor asked for that has no appointment yet, on the cluster's latest visit). Promo ('promo', 'patient'): rencana (an
    -- unselected, unbilled, non-removed plan item from the visit's examinations) and ulasan (rule 189: the same link for everyone of 18 or older with
    -- promo consent, 3 days after the visit, once in 12 months, never by score; on only when the clinic has the approved template)
    FOR c IN SELECT v.id, v.branch_id, v.patient_id, b.timezone, (v.closed_at AT TIME ZONE b.timezone)::date AS closed_day,
                    k.scenario, k.days::integer AS k
               FROM public.visits v
               JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
               CROSS JOIN LATERAL (VALUES ('aftercare', v_set ->> 'aftercare'), ('kepuasan', v_set ->> 'kepuasan'), ('belum_jadwal', v_set ->> 'belum_jadwal'),
                                          ('rencana', CASE WHEN v_open THEN v_set ->> 'rencana' END), ('ulasan', CASE WHEN v_open AND v_review IS NOT NULL THEN '3' END)) k(scenario, days)
              WHERE v.tenant_id = t.tenant_id AND v.closed_at IS NOT NULL AND k.days IS NOT NULL AND k.days <> 'false'
                AND (v.closed_at AT TIME ZONE b.timezone)::date + k.days::integer = (v_now AT TIME ZONE b.timezone)::date LOOP
      CONTINUE WHEN (v_now AT TIME ZONE c.timezone)::time < time '07:00' OR (v_now AT TIME ZONE c.timezone)::time >= time '21:00';
      CONTINUE WHEN c.scenario = 'aftercare' AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e
                     WHERE e.tenant_id = t.tenant_id AND e.visit_id = c.id AND e.counted);
      CONTINUE WHEN c.scenario = 'kepuasan' AND public.promo_stopped(t.tenant_id, c.patient_id);
      CONTINUE WHEN c.scenario = 'ulasan' AND (NOT public.promo_allowed(t.tenant_id, c.patient_id)
        OR EXISTS (SELECT 1 FROM public.automation_occurrences x WHERE x.tenant_id = t.tenant_id AND x.scenario = 'ulasan' AND x.state = 'queued'
                      AND x.created_at > v_now - interval '12 months'
                      AND x.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, c.patient_id)))));
      CONTINUE WHEN c.scenario = 'rencana' AND NOT EXISTS (
        SELECT 1 FROM public.examinations e
          JOIN public.care_plans cp ON cp.tenant_id = e.tenant_id AND cp.state = 'active'
          JOIN public.plan_items pi ON pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.removed_at IS NULL
                                    AND (cp.created_exam_id = e.id OR pi.examination_id = e.id)
         WHERE e.tenant_id = t.tenant_id AND e.visit_id = c.id
           AND coalesce((SELECT sum(si.quantity) FROM public.selection_items si WHERE si.tenant_id = pi.tenant_id AND si.plan_item_id = pi.id), 0) < pi.qty
           AND NOT EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id AND i.state = 'issued'
                            WHERE il.tenant_id = pi.tenant_id AND il.plan_item_id = pi.id));
      CONTINUE WHEN c.scenario = 'belum_jadwal' AND (
        EXISTS (SELECT 1 FROM public.visits v2 WHERE v2.tenant_id = t.tenant_id AND v2.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, c.patient_id)))
                 AND (v2.closed_at IS NULL OR v2.checked_in_at > (SELECT v3.checked_in_at FROM public.visits v3 WHERE v3.tenant_id = t.tenant_id AND v3.id = c.id)))
        OR EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = t.tenant_id AND ap.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, c.patient_id)))
                    AND public.appointment_live(ap))
        OR NOT (EXISTS (SELECT 1 FROM public.consultation_controls cc WHERE cc.tenant_id = t.tenant_id AND cc.state = 'scheduled' AND cc.valid_until >= (v_now AT TIME ZONE c.timezone)::date
                           AND cc.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, c.patient_id))))
             OR EXISTS (SELECT 1 FROM public.control_visit_requests cr JOIN public.visits rv ON rv.tenant_id = cr.tenant_id AND rv.id = cr.visit_id
                         WHERE cr.tenant_id = t.tenant_id AND cr.closed_at IS NULL
                           AND rv.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, c.patient_id))))));
      v_today := (v_now AT TIME ZONE c.timezone)::date;
      IF c.scenario IN ('rencana','ulasan') THEN
        PERFORM public.automation_occur(t.tenant_id, c.branch_id, c.scenario, 'visit', c.id, c.patient_id, c.k, v_today, v_cap, NULL, c.timezone,
                                        'promo', 'patient', public.patient_canonical(t.tenant_id, c.patient_id), CASE c.scenario WHEN 'rencana' THEN v_plan ELSE v_review END, v_now);
      ELSE
        PERFORM public.automation_occur(t.tenant_id, c.branch_id, c.scenario, 'visit', c.id, c.patient_id, c.k, v_today, v_cap, NULL, c.timezone,
                                        'care_reminder', 'followup', c.id, CASE c.scenario WHEN 'kepuasan' THEN v_survey WHEN 'belum_jadwal' THEN v_control ELSE v_care END, v_now);
      END IF;
      v_n := v_n + 1;
    END LOOP;

    -- isi_ulang (rule 147): H-k before a handed cosmetic runs out: the days of supply in force on the day of handover, for each unit. Never a
    -- prescription item, a medicine or a device, and nothing without days of supply. Not a returned line -> ('promo', 'patient')
    v_k := (v_set ->> 'isi_ulang')::integer;
    IF v_open AND v_k IS NOT NULL THEN
      FOR c IN SELECT d.id, d.branch_id, d.patient_id, b.timezone, d.stock_item_id, d.handed_at, (d.handed_at AT TIME ZONE b.timezone)::date AS handed_day,
                      least(floor(r.days * d.quantity), 3650)::integer AS supply
                 FROM public.dispensings d
                 JOIN public.branches b ON b.tenant_id = d.tenant_id AND b.id = d.branch_id
                 JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
                 CROSS JOIN LATERAL (SELECT x.days FROM public.stock_refill_days x WHERE x.tenant_id = d.tenant_id AND x.item_id = d.stock_item_id AND x.at <= d.handed_at
                                      ORDER BY x.at DESC, x.id DESC LIMIT 1) r
                WHERE d.tenant_id = t.tenant_id AND d.state = 'handed' AND d.prescription_item_id IS NULL AND d.patient_id IS NOT NULL AND r.days IS NOT NULL
                  AND public.stock_item_refillable(si)
                  AND NOT EXISTS (SELECT 1 FROM public.refunds r2 WHERE r2.tenant_id = d.tenant_id AND r2.state = 'paid' AND r2.returned_quantity IS NOT NULL
                                   AND r2.invoice_line_id = d.invoice_line_id) LOOP
        v_today := (v_now AT TIME ZONE c.timezone)::date;
        -- a supply shorter than the notice: halfway through it, never on the day of the sale
        CONTINUE WHEN v_today <> c.handed_day + greatest(c.supply - v_k, (c.supply + 1) / 2, 1);
        -- bought again since (and kept): the later purchase has its own reminder; and never a second one for this purchase when SET-19 changes
        CONTINUE WHEN EXISTS (SELECT 1 FROM public.dispensings d2 WHERE d2.tenant_id = t.tenant_id AND d2.stock_item_id = c.stock_item_id AND d2.state = 'handed'
                                 AND d2.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, c.patient_id)))
                                 AND (d2.handed_at, d2.id) > (c.handed_at, c.id) AND d2.handed_at <= v_now
                                 AND NOT EXISTS (SELECT 1 FROM public.refunds r3 WHERE r3.tenant_id = d2.tenant_id AND r3.state = 'paid' AND r3.returned_quantity IS NOT NULL
                                                  AND r3.invoice_line_id = d2.invoice_line_id))
          OR EXISTS (SELECT 1 FROM public.automation_occurrences x WHERE x.tenant_id = t.tenant_id AND x.scenario = 'isi_ulang' AND x.source_id = c.id AND x.state = 'queued');
        CONTINUE WHEN (v_now AT TIME ZONE c.timezone)::time < time '07:00' OR (v_now AT TIME ZONE c.timezone)::time >= time '21:00';
        PERFORM public.automation_occur(t.tenant_id, c.branch_id, 'isi_ulang', 'dispensing', c.id, c.patient_id, v_k, v_today, v_cap, NULL,
                                        c.timezone, 'promo', 'patient', public.patient_canonical(t.tenant_id, c.patient_id), v_promo, v_now);
        v_n := v_n + 1;
      END LOOP;
    END IF;

    -- ulang_tahun (when true): on the birth date's month / day in the registered branch's timezone (29 Feb → 28 Feb in a non-leap year),
    -- once a year (offset = the year) → ('promo', 'patient') with marketing consent
    IF v_open AND (v_set ->> 'ulang_tahun') = 'true' THEN
      FOR c IN SELECT pt.id, pt.registered_branch_id AS branch_id, b.timezone, pt.birth_date FROM public.patients pt
                 JOIN public.branches b ON b.tenant_id = pt.tenant_id AND b.id = pt.registered_branch_id
                WHERE pt.tenant_id = t.tenant_id AND NOT public.patient_is_merged(pt.tenant_id, pt.id)
                  AND extract(year FROM age((v_now AT TIME ZONE b.timezone)::date, pt.birth_date)) >= 18 LOOP
        v_today := (v_now AT TIME ZONE c.timezone)::date;
        CONTINUE WHEN NOT (extract(month FROM c.birth_date) = extract(month FROM v_today)
          AND (extract(day FROM c.birth_date) = extract(day FROM v_today)
               OR extract(month FROM c.birth_date) = 2 AND extract(day FROM c.birth_date) = 29 AND extract(day FROM v_today) = 28
                  AND extract(day FROM (v_today + 1)) = 1));
        CONTINUE WHEN (v_now AT TIME ZONE c.timezone)::time < time '07:00' OR (v_now AT TIME ZONE c.timezone)::time >= time '21:00';
        PERFORM public.automation_occur(t.tenant_id, c.branch_id, 'ulang_tahun', 'patient', c.id, c.id, extract(year FROM v_today)::integer,
                                        v_today, v_cap, NULL, c.timezone, 'promo', 'patient', c.id, v_birthday, v_now);
        v_n := v_n + 1;
      END LOOP;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('considered', v_n);
END
$$;--> statement-breakpoint
-- One data step: an invitation to come back that was queued as care before 0243 is a promo now (rule 188) and is not sent
WITH s AS (
  UPDATE public.outbound_messages o SET state = 'skipped', skip_reason = 'campaign_locked', decided_at = clock_timestamp()
   WHERE o.state = 'queued' AND o.category = 'utility' AND (o.command_key LIKE 'auto:rencana:%' OR o.command_key LIKE 'auto:belum_jadwal:%'
           AND EXISTS (SELECT 1 FROM public.wa_templates t WHERE t.tenant_id = o.tenant_id AND t.id = o.template_id AND t.name = 'tindak_lanjut_perawatan'))
  RETURNING o.tenant_id, o.branch_id, o.id, o.patient_id, o.purpose, o.decided_at)
INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
SELECT s.tenant_id, s.branch_id, 'OutboundMessageSkipped', 'outbound_message', s.id, NULL, NULL, s.decided_at,
       jsonb_build_object('outbound_id', s.id, 'patient_id', s.patient_id, 'purpose', s.purpose, 'skip_reason', 'campaign_locked') FROM s; -- queued as care before 0243
