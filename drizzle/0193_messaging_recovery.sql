-- HYG-AUDIT-118 (PR-28, PR-31, PR-69, PR-83, PR-4, W-05; DEC-102, DEC-106, DEC-107, DEC-109): the confirmed messaging defects.
--   1. An inbound event that can never be stored is recorded as refused (refused_event, metadata only) and no longer blocks its delivery.
--   2. Konfirmasi / Ubah Jadwal also answer the H-k reminder of the pengingat scenario (an appointment_reminders row "auto_h<k>" is written
--      when the reply arrives, so messages already sent are covered).
--   3. The claim rechecks the appointment (closed or started: skipped, appointment_closed), keeps appointment reminders and automated
--      messages inside 07:00-21:00 of the branch, and never defers a reminder past its appointment's day.
--   4. One provider-id pattern: "+" and "/" are accepted, as the cloud adapter does.
--   5. Recovery: one clinic and a small batch per claim (outbound_claim_tenant); a send that did not leave returns to the queue with a
--      growing delay, at most 5 attempts (outbound_release); a claim without an answer for 15 minutes reads as "unknown", is never resent, and keeps
--      its place in the budget and the daily cap.
--      Every claim carries its attempt number; a late answer of an earlier attempt changes nothing (outbound_release, outbound_complete_attempt).
--      A reply from Pesan is stored before the call and its outcome after it; one that did not go out reads "failed" (inbox_send_fail).
--   6. A marketing template needs a matched patient with consent.
--   7. Campaign results and the Otomasi log read Meta's later "failed" status and the unknown rows; a message skipped at the claim is under
--      Dilewati with its reason. The clinic's backlog, the vendor's health and Integrasi count the unknown rows.
-- Expand-only: wider checks, new functions, and new bodies under the same signatures. Bodies start from the newest definitions: 0115
-- (outbound_claim, campaign_workspace_list), 0112 (automation_log_list), 0110 (reminder_reply_handle), 0109 (guard, outbound_complete, outbound_backlog),
-- 0105 (inbox_send_queue, inbox_send_record, meta_webhook_drop), 0127 (vendor_health_whatsapp), 0152 (vendor_console_integrations); tests/db/crm-worker-drift.test.ts pins what may differ.
ALTER TABLE "meta_webhook_receipts" DROP CONSTRAINT "meta_webhook_receipts_check";--> statement-breakpoint
ALTER TABLE "meta_webhook_receipts" ADD CONSTRAINT "meta_webhook_receipts_check" CHECK (length("meta_webhook_receipts"."provider_event_id") between 1 and 200 and "meta_webhook_receipts"."body_sha256" ~ '^[0-9a-f]{64}$'
      and "meta_webhook_receipts"."state" in ('received','processed','held_out_of_order','duplicate','rejected_signature','dropped_unknown_route','refused_event') and "meta_webhook_receipts"."kind" in ('message','status','unknown')
      and ("meta_webhook_receipts"."signature_ok" or "meta_webhook_receipts"."state" = 'rejected_signature')
      and (("meta_webhook_receipts"."raw_payload_enc" is null) = ("meta_webhook_receipts"."payload_dek_ref" is null))
      and ("meta_webhook_receipts"."raw_payload_enc" is null or ("meta_webhook_receipts"."tenant_id" is not null and "meta_webhook_receipts"."raw_payload_enc" ~ '^v1\.[1-9][0-9]{0,8}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' and "meta_webhook_receipts"."payload_dek_ref" ~ '^dek:v[1-9][0-9]{0,8}$'))
      and ("meta_webhook_receipts"."state" not in ('rejected_signature','dropped_unknown_route','refused_event') or "meta_webhook_receipts"."raw_payload_enc" is null)
      and ("meta_webhook_receipts"."observed_status" is null or "meta_webhook_receipts"."observed_status" in ('sent','delivered','read','failed'))
      and ("meta_webhook_receipts"."error_code" is null or "meta_webhook_receipts"."error_code" ~ '^[a-z][a-z_]{1,60}$'));--> statement-breakpoint
ALTER TABLE "appointment_reminders" DROP CONSTRAINT "appointment_reminders_check";--> statement-breakpoint
ALTER TABLE "appointment_reminders" ADD CONSTRAINT "appointment_reminders_check" CHECK (("appointment_reminders"."kind" in ('h1','same_day') or "appointment_reminders"."kind" ~ '^auto_h[0-9]{1,2}$')
      and ("appointment_reminders"."reply" is null or "appointment_reminders"."reply" in ('confirm','reschedule'))
      and (("appointment_reminders"."reply" is null) = ("appointment_reminders"."reply_message_id" is null)) and (("appointment_reminders"."reply" is null) = ("appointment_reminders"."replied_at" is null))
      and (("appointment_reminders"."followup_id" is not null) = ("appointment_reminders"."reply" is not distinct from 'reschedule')));--> statement-breakpoint
ALTER TABLE "outbound_messages" DROP CONSTRAINT "outbound_messages_check";--> statement-breakpoint
ALTER TABLE "outbound_messages" ADD CONSTRAINT "outbound_messages_check" CHECK ("outbound_messages"."purpose" in ('care_reminder','aftercare','promo','bill') and "outbound_messages"."category" in ('utility','marketing')
      and (("outbound_messages"."purpose" = 'promo') = ("outbound_messages"."category" = 'marketing')) and "outbound_messages"."state" in ('queued','sending','sent','skipped','failed')
      and ("outbound_messages"."purpose", "outbound_messages"."source_kind") in (('bill','visit'), ('care_reminder','appointment'), ('care_reminder','followup'), ('care_reminder','consultation_control'), ('aftercare','visit'), ('promo','campaign'), ('promo','promo_code'), ('promo','patient'))
      and "outbound_messages"."contact_wa_id" ~ '^[1-9][0-9]{7,14}$' and "outbound_messages"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and "outbound_messages"."rescheduled_count" between 0 and 365 and "outbound_messages"."attempt_count" between 0 and 20
      and (("outbound_messages"."enqueued_by" is null) = ("outbound_messages"."enqueued_as" is null))
      and (("outbound_messages"."state" = 'sent') = ("outbound_messages"."sent_at" is not null and "outbound_messages"."provider_message_id" is not null))
      and (("outbound_messages"."state" = 'skipped') = ("outbound_messages"."skip_reason" is not null)) and (("outbound_messages"."state" = 'failed') = ("outbound_messages"."error_code" is not null))
      and ("outbound_messages"."state" not in ('sending','sent','failed') or "outbound_messages"."claimed_at" is not null)
      and (("outbound_messages"."state" in ('sent','skipped','failed')) = ("outbound_messages"."decided_at" is not null))
      and ("outbound_messages"."skip_reason" is null or "outbound_messages"."skip_reason" in ('consent_withdrawn','patient_merged','number_not_sending','template_withdrawn','campaign_locked','cap_horizon_exceeded','appointment_closed'))
      and ("outbound_messages"."deferred_reason" is null or "outbound_messages"."deferred_reason" in ('budget_reached','tenant_suspended','cap_reached','send_retry')));--> statement-breakpoint
ALTER TABLE "messages" DROP CONSTRAINT "messages_check";--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_check" CHECK ("messages"."direction" in ('in','out') and "messages"."kind" in ('text','template','media')
      and "messages"."status" in ('received','queued','sent','delivered','read','failed') and "messages"."sent_via" in ('cloud_api','business_app')
      and (("messages"."body_enc" is null) = ("messages"."body_dek_ref" is null)) and ("messages"."body_enc" is null or ("messages"."body_enc" ~ '^v1\.[1-9][0-9]{0,8}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' and "messages"."body_dek_ref" ~ '^dek:v[1-9][0-9]{0,8}$'))
      and (("messages"."kind" = 'template') = ("messages"."template_id" is not null)) and (("messages"."template_id" is null) = ("messages"."template_category" is null))
      and (("messages"."kind" = 'media') = ("messages"."media_meta_id" is not null)) and ("messages"."media_meta_id" is null or "messages"."media_meta_id" !~* '^https?://')
      and ("messages"."kind" <> 'text' or "messages"."body_enc" is not null)
      and (("messages"."direction" = 'in') = ("messages"."status" = 'received')) and ("messages"."direction" = 'out' or "messages"."sent_via" = 'cloud_api')
      and ("messages"."direction" = 'in' or "messages"."sent_via" = 'business_app' or "messages"."kind" = 'template' or "messages"."author_staff_id" is not null)
      and (("messages"."author_staff_id" is null) = ("messages"."author_as" is null))
      and ("messages"."status" in ('received','queued','failed') or "messages"."provider_message_id" is not null)
      and ("messages"."command_key" is null or "messages"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$'));--> statement-breakpoint

-- 1. The refused event (state refused_event, no payload, no contact).
CREATE OR REPLACE FUNCTION public.meta_webhook_drop(p jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_state text := p ->> 'state';
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the webhook path is unbound' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(v_state, '') NOT IN ('rejected_signature','dropped_unknown_route','refused_event')
     OR p - 'state' - 'provider_event_id' - 'kind' - 'phone_number_id' - 'body_sha256' - 'error_code' <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: drop' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.meta_webhook_receipts (provider_event_id, kind, phone_number_id, signature_ok, state, body_sha256, error_code)
  VALUES (left(coalesce(nullif(p ->> 'provider_event_id', ''), 'unknown'), 200), coalesce(p ->> 'kind', 'unknown'), p ->> 'phone_number_id',
          v_state <> 'rejected_signature', v_state, p ->> 'body_sha256', p ->> 'error_code');
  PERFORM public.vendor_log(NULL, NULL, NULL, 'meta_webhook_drop', NULL, NULL, 'denied', v_state, NULL, NULL, 'meta_webhook');
  RETURN v_state;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: drop' USING ERRCODE = '22023';
END
$$;--> statement-breakpoint

-- 2. The reply handler finds the reminder through the sent message, whichever scan queued it.
CREATE OR REPLACE FUNCTION public.reminder_reply_handle(p jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  rt record;
  m public.messages;
  r public.appointment_reminders;
  o public.outbound_messages;
  v_offset integer;
  ap public.appointments;
  v_now timestamptz := clock_timestamp();
  v_ctx text := p ->> 'context_provider_message_id';
  v_action text := p ->> 'action';
  v_tz text;
  v_fid uuid;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the webhook path is unbound' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'phone_number_id' - 'provider_message_id' - 'action' - 'context_provider_message_id' <> '{}'::jsonb
     OR v_action IS NULL OR v_action NOT IN ('confirm','reschedule') OR p ->> 'provider_message_id' IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reply' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO rt FROM public.waba_route_resolve(p ->> 'phone_number_id');
  IF rt.tenant_id IS NULL THEN
    RETURN 'no_reminder';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || rt.tenant_id::text, 0));
  SELECT * INTO m FROM public.messages x
   WHERE x.tenant_id = rt.tenant_id AND x.provider_message_id = p ->> 'provider_message_id' AND x.direction = 'in';
  IF m.id IS NULL THEN
    RETURN 'no_reminder';
  END IF;
  -- the reminder this reply answers: the quoted template (context id) exactly, else the latest unanswered one in the conversation. A reminder is
  -- a sent message of reminder_scan (its appointment_reminders row) or of the pengingat scenario (its automation_occurrences row, 0193).
  IF v_ctx IS NOT NULL THEN
    SELECT x.* INTO o FROM public.outbound_messages x
     WHERE x.tenant_id = rt.tenant_id AND x.conversation_id = m.conversation_id AND x.state = 'sent' AND x.source_kind = 'appointment'
       AND x.provider_message_id = v_ctx
       AND (EXISTS (SELECT 1 FROM public.appointment_reminders ar WHERE ar.tenant_id = x.tenant_id AND ar.outbound_id = x.id)
            OR EXISTS (SELECT 1 FROM public.automation_occurrences oc WHERE oc.tenant_id = x.tenant_id AND oc.outbound_id = x.id AND oc.scenario = 'pengingat'));
  ELSE
    SELECT x.* INTO o FROM public.outbound_messages x
     WHERE x.tenant_id = rt.tenant_id AND x.conversation_id = m.conversation_id AND x.state = 'sent' AND x.source_kind = 'appointment'
       AND (EXISTS (SELECT 1 FROM public.appointment_reminders ar WHERE ar.tenant_id = x.tenant_id AND ar.outbound_id = x.id AND ar.reply IS NULL)
            OR EXISTS (SELECT 1 FROM public.automation_occurrences oc WHERE oc.tenant_id = x.tenant_id AND oc.outbound_id = x.id AND oc.scenario = 'pengingat')
               AND NOT EXISTS (SELECT 1 FROM public.appointment_reminders ar WHERE ar.tenant_id = x.tenant_id AND ar.outbound_id = x.id))
     ORDER BY x.sent_at DESC, x.id DESC LIMIT 1;
  END IF;
  IF o.id IS NULL THEN
    RETURN 'no_reminder';
  END IF;
  SELECT * INTO r FROM public.appointment_reminders x WHERE x.tenant_id = o.tenant_id AND x.outbound_id = o.id;
  IF r.reply IS NOT NULL THEN
    RETURN 'already_answered';
  END IF;
  SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = o.tenant_id AND x.id = o.source_id FOR UPDATE;
  IF ap.id IS NULL OR ap.state NOT IN ('booked','confirmed') OR ap.starts_at <= v_now THEN
    RETURN 'appointment_closed';
  END IF;
  IF r.id IS NULL THEN
    -- the scenario's message gets its answer row now (the guard: a reminder starts unanswered)
    SELECT x.offset_days INTO v_offset FROM public.automation_occurrences x
     WHERE x.tenant_id = o.tenant_id AND x.outbound_id = o.id AND x.scenario = 'pengingat';
    INSERT INTO public.appointment_reminders (tenant_id, branch_id, appointment_id, patient_id, kind, outbound_id, due_at, created_at)
    VALUES (ap.tenant_id, ap.branch_id, ap.id, public.patient_canonical(ap.tenant_id, ap.patient_id), 'auto_h' || v_offset, o.id, o.sent_at, v_now)
    RETURNING * INTO r;
  END IF;
  IF v_action = 'confirm' THEN
    UPDATE public.appointment_reminders SET reply = 'confirm', reply_message_id = m.id, replied_at = v_now WHERE tenant_id = r.tenant_id AND id = r.id;
    IF ap.state = 'booked' THEN
      -- a patient's reply has no staff actor (plan r1 P1-2: appointments_state_check admits state_changed_by null for confirmed only)
      UPDATE public.appointments SET state = 'confirmed', state_changed_at = v_now, state_changed_by = NULL WHERE tenant_id = ap.tenant_id AND id = ap.id;
      INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
      VALUES (ap.tenant_id, ap.branch_id, 'AppointmentConfirmed', 'appointment', ap.id, NULL, NULL, v_now,
              jsonb_build_object('appointment_id', ap.id, 'branch_id', ap.branch_id, 'patient_id', ap.patient_id, 'reminder_id', r.id));
    END IF;
    RETURN 'confirmed';
  END IF;
  -- reschedule: a CS task (PR-83); the appointment is unchanged until CS moves it with the T-045 writer
  -- while CS has an open task for this appointment, a repeated request belongs to it (0193)
  SELECT f.id INTO v_fid FROM public.followups f
   WHERE f.tenant_id = ap.tenant_id AND f.rule_code = 'reschedule_request' AND f.source_id = ap.id AND f.state = 'open' ORDER BY f.created_at, f.id LIMIT 1;
  IF v_fid IS NULL THEN
    SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id;
    PERFORM public.followup_create(ap.tenant_id, ap.branch_id, ap.patient_id, 'reschedule_request', 'appointment', ap.id, r.kind, 'cs', NULL,
                                   (v_now AT TIME ZONE v_tz)::date, v_now);
    SELECT f.id INTO v_fid FROM public.followups f
     WHERE f.tenant_id = ap.tenant_id AND f.rule_code = 'reschedule_request' AND f.source_id = ap.id AND f.step = r.kind;
  END IF;
  UPDATE public.appointment_reminders SET reply = 'reschedule', reply_message_id = m.id, replied_at = v_now, followup_id = v_fid
   WHERE tenant_id = r.tenant_id AND id = r.id;
  RETURN 'reschedule_requested';
END
$$;--> statement-breakpoint

-- 5. The guard admits sending -> queued (outbound_release only: nobody else may update the table).
CREATE OR REPLACE FUNCTION public.outbound_messages_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'outbound messages are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'queued' OR NEW.attempt_count <> 0 OR NEW.rescheduled_count <> 0 THEN
      RAISE EXCEPTION 'an outbound message starts queued' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.purpose, NEW.category, NEW.template_id, NEW.patient_id, NEW.waba_id, NEW.wa_number_id,
      NEW.conversation_id, NEW.contact_wa_id, NEW.source_kind, NEW.source_id, NEW.command_key, NEW.enqueued_by, NEW.enqueued_as, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.purpose, OLD.category, OLD.template_id, OLD.patient_id, OLD.waba_id, OLD.wa_number_id,
      OLD.conversation_id, OLD.contact_wa_id, OLD.source_kind, OLD.source_id, OLD.command_key, OLD.enqueued_by, OLD.enqueued_as, OLD.created_at)
     OR OLD.state IN ('sent','skipped','failed')
     OR NEW.planned_for < OLD.planned_for
     OR NOT ((OLD.state, NEW.state) IN (('queued','queued'), ('queued','sending'), ('queued','skipped'), ('sending','sent'), ('sending','failed'), ('sending','queued')))
     OR NEW.attempt_count < OLD.attempt_count OR NEW.rescheduled_count < OLD.rescheduled_count THEN
    RAISE EXCEPTION 'an outbound message keeps its identity and moves forward only' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- What a reader shows for an outbound row: Meta's later "failed" status wins over "sent"; a claim without an answer for 15 minutes is "unknown"
-- (the worker stopped, or the provider's answer was lost: the message may have been sent, so nobody resends it).
CREATE FUNCTION public.outbound_effective_state(p_state text, p_claimed_at timestamptz, p_message_status text, p_now timestamptz) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_state = 'sent' AND p_message_status = 'failed' THEN 'failed'
              WHEN p_state = 'sending' AND p_claimed_at <= p_now - interval '15 minutes' THEN 'unknown'
              ELSE p_state END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.outbound_effective_state(text, timestamptz, text, timestamptz) FROM PUBLIC;--> statement-breakpoint

-- The clinics with a queued row that may be due (UTC+14 is the furthest local day), as [{tenant_id}]; ids only. Unbound worker only.
CREATE FUNCTION public.outbound_claim_tenants(p_now timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := coalesce(p_now, clock_timestamp());
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'outbound_claim_tenants runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('tenant_id', tr.id) ORDER BY tr.id), '[]'::jsonb) FROM public.tenants_registry tr
           WHERE tr.lifecycle_state IN ('onboarding','live','suspended')
             AND EXISTS (SELECT 1 FROM public.outbound_messages o WHERE o.tenant_id = tr.id AND o.state = 'queued'
                          AND o.planned_for <= (v_now AT TIME ZONE 'UTC' + interval '14 hours')::date));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.outbound_claim_tenants(timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.outbound_claim_tenants(timestamptz) TO clinic_app;--> statement-breakpoint

-- The claim, for one clinic and at most p_limit messages, in the caller's transaction: only that clinic's writers wait, and a worker that stops
-- leaves at most one batch without an answer. The rules are 0115's plus the three above; a busy clinic is given up after 15 seconds.
CREATE FUNCTION public.outbound_claim_tenant(p_tenant uuid, p_now timestamptz DEFAULT NULL, p_limit integer DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  tn record;
  o public.outbound_messages;
  t public.wa_templates;
  v_today date;
  v_budget integer;
  v_seen text[];
  v_out jsonb := '[]'::jsonb;
  v_suspended boolean;
  v_tz text;
  v_cap integer;
  v_defer date;
  v_ap public.appointments;
  v_ap_day date;
  v_local time;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'outbound_claim_tenant runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  IF p_tenant IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: claim' USING ERRCODE = '22023';
  END IF;
  FOR tn IN SELECT DISTINCT o2.tenant_id, o2.waba_id FROM public.outbound_messages o2
             JOIN public.tenants_registry tr ON tr.id = o2.tenant_id AND tr.lifecycle_state IN ('onboarding','live','suspended')
            WHERE o2.tenant_id = p_tenant AND o2.state = 'queued' ORDER BY o2.tenant_id, o2.waba_id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || tn.tenant_id::text, 0));
    v_suspended := (SELECT tr.lifecycle_state = 'suspended' FROM public.tenants_registry tr WHERE tr.id = tn.tenant_id);
    v_budget := coalesce(public.outbound_budget_limit(tn.tenant_id, tn.waba_id, v_now), 0);
    v_seen := public.outbound_recipients_24h(tn.tenant_id, tn.waba_id, v_now);
    FOR o IN SELECT * FROM public.outbound_messages x
              WHERE x.tenant_id = tn.tenant_id AND x.waba_id = tn.waba_id AND x.state = 'queued'
              ORDER BY x.planned_for, (x.category = 'utility') DESC, x.created_at, x.id FOR UPDATE LOOP
      EXIT WHEN v_n >= p_limit;
      v_tz := coalesce((SELECT b.timezone FROM public.branches b WHERE b.tenant_id = o.tenant_id AND b.id = o.branch_id), 'Asia/Jakarta');
      v_today := (v_now AT TIME ZONE v_tz)::date;
      CONTINUE WHEN o.planned_for > v_today;
      -- a released row waits 5, 10, 20, then 40 minutes after its last attempt (0193)
      CONTINUE WHEN o.deferred_reason = 'send_retry' AND v_now < o.claimed_at + interval '5 minutes' * power(2, least(o.attempt_count, 8) - 1);
      -- PR-69: a reminder of an appointment that is cancelled, moved, done or already started is not sent (0193)
      v_ap := NULL;
      v_ap_day := NULL;
      IF o.source_kind = 'appointment' THEN
        SELECT * INTO v_ap FROM public.appointments x WHERE x.tenant_id = o.tenant_id AND x.id = o.source_id;
        IF v_ap.id IS NOT NULL AND (v_ap.state NOT IN ('booked','confirmed') OR v_ap.starts_at <= v_now) THEN
          UPDATE public.outbound_messages SET state = 'skipped', skip_reason = 'appointment_closed', decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
          INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
          VALUES (o.tenant_id, o.branch_id, 'OutboundMessageSkipped', 'outbound_message', o.id, NULL, NULL, v_now,
                  jsonb_build_object('outbound_id', o.id, 'patient_id', o.patient_id, 'purpose', o.purpose, 'skip_reason', 'appointment_closed'));
          CONTINUE;
        END IF;
        v_ap_day := (v_ap.starts_at AT TIME ZONE v_tz)::date;
      END IF;
      -- the window the scans queue in (DEC-107, DEC-109: never 21:00-07:00 of the branch) also holds when the message goes out: it waits
      v_local := (v_now AT TIME ZONE v_tz)::time;
      CONTINUE WHEN (v_ap.id IS NOT NULL OR o.command_key LIKE 'auto:%') AND (v_local < time '07:00' OR v_local >= time '21:00');
      -- PR-4: a promo whose marketing consent is gone is not sent (no port call, no budget)
      IF o.category = 'marketing' AND NOT EXISTS (SELECT 1 FROM public.consents c WHERE c.tenant_id = o.tenant_id AND c.purpose = 'marketing_wa'
           AND c.withdrawn_at IS NULL AND c.patient_id = ANY (public.patient_cluster(o.tenant_id, o.patient_id))) THEN
        UPDATE public.outbound_messages SET state = 'skipped', skip_reason = 'consent_withdrawn', decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
        VALUES (o.tenant_id, o.branch_id, 'OutboundMessageSkipped', 'outbound_message', o.id, NULL, NULL, v_now,
                jsonb_build_object('outbound_id', o.id, 'patient_id', o.patient_id, 'purpose', o.purpose, 'skip_reason', 'consent_withdrawn'));
        CONTINUE;
      END IF;
      -- T-100 (review r1 P1-2 d): a campaign message whose Q-15 evidence is no longer approved (revoked, expired) is not sent
      IF o.purpose = 'promo' AND o.source_kind = 'campaign' AND NOT public.campaign_gate_open(o.tenant_id) THEN
        UPDATE public.outbound_messages SET state = 'skipped', skip_reason = 'campaign_locked', decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
        VALUES (o.tenant_id, o.branch_id, 'OutboundMessageSkipped', 'outbound_message', o.id, NULL, NULL, v_now,
                jsonb_build_object('outbound_id', o.id, 'patient_id', o.patient_id, 'purpose', o.purpose, 'skip_reason', 'campaign_locked'));
        CONTINUE;
      END IF;
      -- PR-56: a suspended tenant's promos wait; care messages continue
      IF o.category = 'marketing' AND v_suspended THEN
        UPDATE public.outbound_messages SET planned_for = v_today + 1, rescheduled_count = rescheduled_count + 1, deferred_reason = 'tenant_suspended'
         WHERE tenant_id = o.tenant_id AND id = o.id;
        CONTINUE;
      END IF;
      -- a row that will not send is skipped before the budget, so it never holds a recipient's slot (review r1 P3-1)
      SELECT * INTO t FROM public.wa_templates x WHERE x.tenant_id = o.tenant_id AND x.id = o.template_id;
      IF t.status <> 'approved' OR NOT public.outbound_template_ok(o.tenant_id, t.body) THEN
        UPDATE public.outbound_messages SET state = 'skipped', skip_reason = 'template_withdrawn', decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
        VALUES (o.tenant_id, o.branch_id, 'OutboundMessageSkipped', 'outbound_message', o.id, NULL, NULL, v_now,
                jsonb_build_object('outbound_id', o.id, 'patient_id', o.patient_id, 'purpose', o.purpose, 'skip_reason', 'template_withdrawn'));
        CONTINUE;
      END IF;
      IF NOT public.inbox_can_send(o.tenant_id, o.waba_id, o.wa_number_id) THEN
        UPDATE public.outbound_messages SET state = 'skipped', skip_reason = 'number_not_sending', decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
        VALUES (o.tenant_id, o.branch_id, 'OutboundMessageSkipped', 'outbound_message', o.id, NULL, NULL, v_now,
                jsonb_build_object('outbound_id', o.id, 'patient_id', o.patient_id, 'purpose', o.purpose, 'skip_reason', 'number_not_sending'));
        CONTINUE;
      END IF;
      -- T-100 (plan r3 §5b): the per-patient daily cap at dispatch (every promo): under the patient's cap lock (after staff_access), today's
      -- count without this row = automation_cap_count(today, today) − 1 (sending/sent today plus due/overdue queued rows, care included).
      -- At the cap → deferred to the first day with room in today+1 … today+7 (cap_reached), else skipped cap_horizon_exceeded.
      IF o.category = 'marketing' THEN
        PERFORM public.automation_cap_lock(o.tenant_id, o.patient_id);
        v_cap := (public.followup_setting(o.tenant_id, 'SET-19', v_now) ->> 'batas_harian')::integer;
        IF public.automation_cap_count(o.tenant_id, o.patient_id, v_today, v_today, v_tz) - 1 >= v_cap THEN
          v_defer := public.outbound_cap_defer_day(o.tenant_id, o.patient_id, v_today, v_cap, v_tz);
          IF v_defer IS NULL THEN
            UPDATE public.outbound_messages SET state = 'skipped', skip_reason = 'cap_horizon_exceeded', decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
            INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
            VALUES (o.tenant_id, o.branch_id, 'OutboundMessageSkipped', 'outbound_message', o.id, NULL, NULL, v_now,
                    jsonb_build_object('outbound_id', o.id, 'patient_id', o.patient_id, 'purpose', o.purpose, 'skip_reason', 'cap_horizon_exceeded'));
          ELSE
            UPDATE public.outbound_messages SET planned_for = v_defer, rescheduled_count = rescheduled_count + 1, deferred_reason = 'cap_reached'
             WHERE tenant_id = o.tenant_id AND id = o.id;
          END IF;
          CONTINUE;
        END IF;
      END IF;
      -- W-06 / PR-31: a recipient already reached in 24 h costs nothing; a new one beyond the budget waits for the next window
      IF NOT (o.contact_wa_id = ANY (v_seen)) THEN
        IF cardinality(v_seen) >= v_budget THEN
          -- a reminder is never moved past its appointment's day: on that day it stays due and goes out when the budget frees (0193)
          v_defer := greatest(o.planned_for, least(v_today + 1, coalesce(v_ap_day, v_today + 1)));
          UPDATE public.outbound_messages SET planned_for = v_defer, deferred_reason = 'budget_reached',
                 rescheduled_count = rescheduled_count + CASE WHEN v_defer > o.planned_for THEN 1 ELSE 0 END
           WHERE tenant_id = o.tenant_id AND id = o.id;
          CONTINUE;
        END IF;
        v_seen := v_seen || o.contact_wa_id;
      END IF;
      UPDATE public.outbound_messages SET state = 'sending', attempt_count = attempt_count + 1, claimed_at = v_now, deferred_reason = NULL
       WHERE tenant_id = o.tenant_id AND id = o.id;
      v_n := v_n + 1;
      v_out := v_out || jsonb_build_object(
        'id', o.id, 'attempt', o.attempt_count + 1, 'tenant_id', o.tenant_id, 'meta_waba_id', (SELECT w.meta_waba_id FROM public.waba_accounts w WHERE w.tenant_id = o.tenant_id AND w.id = o.waba_id),
        'phone_number_id', (SELECT n.phone_number_id FROM public.wa_numbers n WHERE n.tenant_id = o.tenant_id AND n.id = o.wa_number_id),
        'to', o.contact_wa_id, 'template_name', t.name, 'template_language', t.language,
        'params', to_jsonb((public.outbound_params(o))[1:t.param_count]),
        'encrypted_token', (SELECT v.encrypted_token FROM public.token_vault v WHERE v.tenant_id = o.tenant_id AND v.waba_id = o.waba_id AND v.revoked_at IS NULL),
        'keys', (SELECT coalesce(jsonb_agg(jsonb_build_object('version', k.version, 'wrapped', k.wrapped, 'is_current', k.is_current) ORDER BY k.version), '[]'::jsonb)
                   FROM public.tenant_data_keys k WHERE k.tenant_id = o.tenant_id));
    END LOOP;
  END LOOP;
  RETURN v_out;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.outbound_claim_tenant(uuid, timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.outbound_claim_tenant(uuid, timestamptz, integer) TO clinic_app;--> statement-breakpoint

-- The previous image's call (all clinics, one transaction): the same rules, bounded. The dispatcher of this version calls outbound_claim_tenant.
CREATE OR REPLACE FUNCTION public.outbound_claim(p_now timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_tenant uuid;
  v_out jsonb := '[]'::jsonb;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'outbound_claim runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR v_tenant IN SELECT (x ->> 'tenant_id')::uuid FROM jsonb_array_elements(public.outbound_claim_tenants(v_now)) x LOOP
    EXIT WHEN jsonb_array_length(v_out) >= 50;
    v_out := v_out || public.outbound_claim_tenant(v_tenant, v_now, 50 - jsonb_array_length(v_out));
  END LOOP;
  RETURN v_out;
END
$$;--> statement-breakpoint

-- A claimed message that surely did not leave (no token, the connection was never made, Meta's 429) returns to the queue; the fifth attempt is
-- final. Never for a timeout or an unreadable answer: those stay "sending" and read as unknown. Unbound worker only; a replay answers the state,
-- and p_attempt (the claim's "attempt") keeps a late one from releasing a newer claim, whose message would then be sent twice.
CREATE FUNCTION public.outbound_release(p_id uuid, p_attempt integer, p_error_code text, p_now timestamptz DEFAULT NULL) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  o public.outbound_messages;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'outbound_release runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_error_code, '') = '' OR p_attempt IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: release' USING ERRCODE = '22023';
  END IF;
  SELECT x.tenant_id INTO o.tenant_id FROM public.outbound_messages x WHERE x.id = p_id;
  IF o.tenant_id IS NULL THEN
    RAISE EXCEPTION 'outbound message not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || o.tenant_id::text, 0));
  SELECT * INTO o FROM public.outbound_messages x WHERE x.tenant_id = o.tenant_id AND x.id = p_id FOR UPDATE;
  IF o.state <> 'sending' THEN
    RETURN o.state; -- replay
  END IF;
  IF o.attempt_count <> p_attempt THEN
    RETURN 'superseded';
  END IF;
  IF o.attempt_count >= 5 THEN
    UPDATE public.outbound_messages SET state = 'failed', error_code = left(p_error_code, 80), decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
    RETURN 'failed';
  END IF;
  UPDATE public.outbound_messages SET state = 'queued', deferred_reason = 'send_retry' WHERE tenant_id = o.tenant_id AND id = o.id;
  RETURN 'queued';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.outbound_release(uuid, integer, text, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.outbound_release(uuid, integer, text, timestamptz) TO clinic_app;--> statement-breakpoint

-- 4. One provider-id pattern on both send paths.
CREATE OR REPLACE FUNCTION public.outbound_complete(p_id uuid, p_provider_message_id text, p_error_code text, p_now timestamptz DEFAULT NULL) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  o public.outbound_messages;
  v_msg uuid;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'outbound_complete runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  SELECT x.tenant_id INTO o.tenant_id FROM public.outbound_messages x WHERE x.id = p_id;
  IF o.tenant_id IS NULL THEN
    RAISE EXCEPTION 'outbound message not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || o.tenant_id::text, 0));
  SELECT * INTO o FROM public.outbound_messages x WHERE x.tenant_id = o.tenant_id AND x.id = p_id FOR UPDATE;
  IF o.state IN ('sent','failed','skipped') THEN
    RETURN o.state; -- replay
  END IF;
  IF o.state <> 'sending' THEN
    RAISE EXCEPTION 'outbound message not claimed' USING ERRCODE = '55000';
  END IF;
  IF p_error_code IS NOT NULL THEN
    UPDATE public.outbound_messages SET state = 'failed', error_code = left(p_error_code, 80), decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
    RETURN 'failed';
  END IF;
  IF coalesce(p_provider_message_id, '') !~ '^[A-Za-z0-9_.:=+/-]{8,200}$' THEN
    RAISE EXCEPTION 'provider id' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.messages (tenant_id, conversation_id, direction, sent_via, kind, template_id, template_category, provider_message_id, status, sent_at, created_at)
  VALUES (o.tenant_id, o.conversation_id, 'out', 'cloud_api', 'template', o.template_id, o.category, p_provider_message_id, 'sent', v_now, v_now)
  RETURNING id INTO v_msg;
  UPDATE public.conversations SET last_outbound_at = greatest(coalesce(last_outbound_at, v_now), v_now), updated_at = v_now
   WHERE tenant_id = o.tenant_id AND id = o.conversation_id;
  UPDATE public.outbound_messages SET state = 'sent', sent_at = v_now, provider_message_id = p_provider_message_id, message_id = v_msg, decided_at = v_now
   WHERE tenant_id = o.tenant_id AND id = o.id;
  PERFORM public.message_apply_held(o.tenant_id, v_msg, p_provider_message_id);
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
  VALUES (o.tenant_id, o.branch_id, 'MessageSent', 'conversation', o.conversation_id, NULL, NULL, v_now,
          jsonb_build_object('conversation_id', o.conversation_id, 'message_id', v_msg, 'outbound_id', o.id));
  RETURN 'sent';
END
$$;--> statement-breakpoint
-- The dispatcher's call: outbound_complete for the attempt that holds the claim, "superseded" for an earlier one. A name of its own: the previous
-- image calls outbound_complete with four untyped parameters, which an overload would make ambiguous.
CREATE FUNCTION public.outbound_complete_attempt(p_id uuid, p_attempt integer, p_provider_message_id text, p_error_code text, p_now timestamptz DEFAULT NULL) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  o public.outbound_messages;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'outbound_complete_attempt runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  IF p_attempt IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: complete' USING ERRCODE = '22023';
  END IF;
  SELECT x.tenant_id INTO o.tenant_id FROM public.outbound_messages x WHERE x.id = p_id;
  IF o.tenant_id IS NULL THEN
    RAISE EXCEPTION 'outbound message not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || o.tenant_id::text, 0));
  SELECT * INTO o FROM public.outbound_messages x WHERE x.tenant_id = o.tenant_id AND x.id = p_id FOR UPDATE;
  IF o.state IN ('queued','sending') AND o.attempt_count <> p_attempt THEN
    RETURN 'superseded';
  END IF;
  RETURN public.outbound_complete(p_id, p_provider_message_id, p_error_code, p_now);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.outbound_complete_attempt(uuid, integer, text, text, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.outbound_complete_attempt(uuid, integer, text, text, timestamptz) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.inbox_send_record(p_message uuid, p_provider_message_id text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.inbox_actor();
  m public.messages;
  c public.conversations;
  v_now timestamptz;
BEGIN
  SELECT * INTO m FROM public.messages x WHERE x.tenant_id = a.tenant_id AND x.id = p_message AND x.direction = 'out' FOR UPDATE;
  IF m.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: message not found' USING ERRCODE = 'P0002';
  END IF;
  c := public.inbox_conversation_for(m.tenant_id, m.conversation_id);
  IF m.status <> 'queued' THEN
    RETURN m.status; -- replay
  END IF;
  IF coalesce(p_provider_message_id, '') !~ '^[A-Za-z0-9_.:=+/-]{8,200}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: provider id' USING ERRCODE = '22023';
  END IF;
  v_now := clock_timestamp();
  UPDATE public.messages SET status = 'sent', provider_message_id = p_provider_message_id, sent_at = v_now WHERE tenant_id = m.tenant_id AND id = m.id;
  UPDATE public.conversations SET last_outbound_at = greatest(coalesce(last_outbound_at, v_now), v_now),
         first_response_at = coalesce(first_response_at, CASE WHEN last_inbound_at IS NOT NULL THEN v_now END), updated_at = v_now
   WHERE tenant_id = c.tenant_id AND id = c.id;
  PERFORM public.message_apply_held(m.tenant_id, m.id, p_provider_message_id);
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
  VALUES (m.tenant_id, c.branch_id, 'MessageSent', 'conversation', c.id, a.staff_id, a.role, v_now,
          jsonb_build_object('conversation_id', c.id, 'message_id', m.id));
  RETURN 'sent';
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'ERR_VERSION_CONFLICT: provider_id_taken' USING ERRCODE = '55000';
END
$$;--> statement-breakpoint
-- A stored reply that surely did not go out (WhatsApp refused it, or it was never reached): failed, final, without a provider id. A new attempt is
-- a new message with its own key. A replay answers the state.
CREATE FUNCTION public.inbox_send_fail(p_message uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.inbox_actor();
  m public.messages;
BEGIN
  SELECT * INTO m FROM public.messages x WHERE x.tenant_id = a.tenant_id AND x.id = p_message AND x.direction = 'out' FOR UPDATE;
  IF m.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: message not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.inbox_conversation_for(m.tenant_id, m.conversation_id);
  IF m.status <> 'queued' THEN
    RETURN m.status; -- replay
  END IF;
  UPDATE public.messages SET status = 'failed', failed_at = clock_timestamp() WHERE tenant_id = m.tenant_id AND id = m.id;
  RETURN 'failed';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.inbox_send_fail(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.inbox_send_fail(uuid) TO clinic_app;--> statement-breakpoint
-- W-06: the recipients of the last 24 hours (body: 0109). A template that surely did not go out (failed without a provider id) reached nobody.
CREATE OR REPLACE FUNCTION public.outbound_recipients_24h(p_tenant uuid, p_waba uuid, p_at timestamptz) RETURNS text[]
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT x.wa), '{}'::text[]) FROM (
    SELECT o.contact_wa_id AS wa FROM public.outbound_messages o
     WHERE o.tenant_id = p_tenant AND o.waba_id = p_waba AND o.state IN ('sending','sent') AND coalesce(o.sent_at, o.claimed_at) > p_at - interval '24 hours'
    UNION
    SELECT c.contact_wa_id FROM public.messages m JOIN public.conversations c ON c.tenant_id = m.tenant_id AND c.id = m.conversation_id
     WHERE m.tenant_id = p_tenant AND c.waba_id = p_waba AND m.direction = 'out' AND m.kind = 'template' AND NOT (m.status = 'failed' AND m.provider_message_id IS NULL) AND coalesce(m.sent_at, m.created_at) > p_at - interval '24 hours') x
$$;--> statement-breakpoint

-- 6. A marketing template needs a matched patient.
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
    -- W-05: without a matched patient nobody can show the consent (a shared number, a new contact): no promotion (0193)
    IF t.category = 'marketing' AND c.patient_id IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: match_patient_first' USING ERRCODE = '55000';
    END IF;
    IF t.category = 'marketing' AND NOT EXISTS (
         SELECT 1 FROM public.consents k WHERE k.tenant_id = c.tenant_id AND k.purpose = 'marketing_wa' AND k.withdrawn_at IS NULL
            AND k.patient_id = ANY (public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, c.patient_id)))) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: marketing_consent_required' USING ERRCODE = '55000';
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

-- 7. The readers.
CREATE OR REPLACE FUNCTION public.automation_log_list(p_scenario text DEFAULT NULL, p_state text DEFAULT 'all') RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_now timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','admin_pusat','central_cs','marketing','auditor','manager','facility_head') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the delivery log' USING ERRCODE = '42501';
  END IF;
  IF p_scenario IS NOT NULL AND p_scenario NOT IN ('pengingat','aftercare','kepuasan','rencana','belum_jadwal','isi_ulang','ulang_tahun')
     OR coalesce(p_state, 'all') NOT IN ('all','queued','sent','capped','skipped','failed','unknown') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: filter' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'rows', coalesce((
    SELECT jsonb_agg(r ORDER BY r ->> 'created_at' DESC, r ->> 'id' DESC) FROM (
      SELECT jsonb_build_object('id', x.id, 'scenario', x.scenario, 'branch_id', x.branch_id,
               'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = x.tenant_id AND b.id = x.branch_id),
               'original_planned_for', x.original_planned_for, 'planned_for', x.planned_for, 'cap_deferred_days', x.cap_deferred_days,
               'capped', x.cap_deferred_days > 0 OR coalesce(x.skip_reason, o.skip_reason, '') = 'cap_horizon_exceeded',
               'state', CASE WHEN x.state = 'skipped' THEN 'skipped' ELSE coalesce(s.effective, 'queued') END, 'skip_reason', coalesce(x.skip_reason, o.skip_reason),
               'consent_masked', NOT v.identity AND a.role = 'marketing',
               'patient_name', CASE WHEN v.identity THEN pt.full_name END,
               'patient_mrn', CASE WHEN v.identity THEN pt.mrn WHEN a.role = 'auditor' THEN '***' || right(pt.mrn, 3) END,
               'created_at', x.created_at) AS r
        FROM public.automation_occurrences x
        JOIN public.patients pt ON pt.tenant_id = x.tenant_id AND pt.id = x.patient_id
        LEFT JOIN public.outbound_messages o ON o.tenant_id = x.tenant_id AND o.id = x.outbound_id
        LEFT JOIN public.messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id
        CROSS JOIN LATERAL (SELECT public.outbound_effective_state(o.state, o.claimed_at, m.status, v_now) AS effective) s
        CROSS JOIN LATERAL (SELECT a.role IN ('owner','admin_pusat','central_cs','facility_head','manager')
                                   OR a.role = 'marketing' AND EXISTS (SELECT 1 FROM public.consents c WHERE c.tenant_id = x.tenant_id AND c.purpose = 'marketing_wa'
                                        AND c.withdrawn_at IS NULL AND c.patient_id = ANY (public.patient_cluster(x.tenant_id, x.patient_id))) AS identity) v
       WHERE x.tenant_id = a.tenant_id AND public.automation_occurrences_readable(x.tenant_id, x.branch_id)
         AND (a.branch_id IS NULL OR x.branch_id = a.branch_id)
         AND (p_scenario IS NULL OR x.scenario = p_scenario)
         AND CASE coalesce(p_state, 'all') WHEN 'all' THEN true
               WHEN 'capped' THEN x.cap_deferred_days > 0 OR coalesce(x.skip_reason, o.skip_reason, '') = 'cap_horizon_exceeded'
               WHEN 'skipped' THEN x.state = 'skipped' OR s.effective = 'skipped'
               WHEN 'queued' THEN x.state = 'queued' AND coalesce(s.effective, 'queued') IN ('queued','sending')
               ELSE x.state = 'queued' AND s.effective = p_state END
       ORDER BY x.created_at DESC, x.id DESC LIMIT 200) q), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.campaign_workspace_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
  v_open boolean;
  v_now timestamptz := clock_timestamp();
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.tenant_actor_lock() x;
  IF NOT public.campaign_workspace_readable(a.tenant_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the campaign workspace' USING ERRCODE = '42501';
  END IF;
  v_open := public.campaign_gate_open(a.tenant_id);
  RETURN jsonb_build_object(
    'role', a.role,
    'can_manage', a.role IN ('owner','admin_pusat','marketing'),
    'gate', jsonb_build_object('open', v_open,
      'missing', CASE WHEN v_open OR a.role NOT IN ('owner','admin_pusat') THEN '[]'::jsonb
                      ELSE coalesce((SELECT jsonb_agg(m.label ORDER BY m.label) FROM public.feature_gate_missing('campaign_sending') m), '[]'::jsonb) END),
    'segments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'rules', s.rules,
                   'members', (SELECT count(*) FROM public.campaign_members(s.tenant_id, s.rules, v_today)), 'updated_at', s.updated_at)
                 ORDER BY s.name, s.id)
               FROM public.campaign_segments s WHERE s.tenant_id = a.tenant_id), '[]'::jsonb),
    'campaigns', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'code', c.code, 'channel', c.channel, 'active', c.active,
                   'segment_id', c.segment_id, 'template_id', c.template_id, 'template_name', t.name, 'scheduled_for', c.scheduled_for,
                   'send_state', c.send_state, 'queued_at', c.queued_at,
                   'outcomes', (SELECT jsonb_build_object(
                       'queued', count(*) FILTER (WHERE s.effective = 'queued'), 'sending', count(*) FILTER (WHERE s.effective = 'sending'),
                       'sent', count(*) FILTER (WHERE s.effective = 'sent'), 'skipped', count(*) FILTER (WHERE o.state = 'skipped'),
                       'failed', count(*) FILTER (WHERE s.effective = 'failed'),
                       'unknown', count(*) FILTER (WHERE s.effective = 'unknown'))
                     FROM public.outbound_messages o
                     LEFT JOIN public.messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id
                     CROSS JOIN LATERAL (SELECT public.outbound_effective_state(o.state, o.claimed_at, m.status, v_now) AS effective) s
                    WHERE o.tenant_id = c.tenant_id AND o.source_kind = 'campaign' AND o.source_id = c.id))
                 ORDER BY c.active DESC, c.name, c.id)
               FROM public.campaigns c LEFT JOIN public.wa_templates t ON t.tenant_id = c.tenant_id AND t.id = c.template_id
              WHERE c.tenant_id = a.tenant_id), '[]'::jsonb),
    'templates', CASE WHEN a.role IN ('owner','admin_pusat','marketing') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) ORDER BY t.name, t.id)
               FROM public.wa_templates t WHERE t.tenant_id = a.tenant_id AND t.category = 'marketing' AND t.status = 'approved'
                 AND public.outbound_template_ok(t.tenant_id, t.body)), '[]'::jsonb) ELSE '[]'::jsonb END,
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id)
               FROM public.branches b WHERE b.tenant_id = a.tenant_id), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- The rows without an answer (outbound_effective_state = unknown) of the last 24 hours, by the instant of their claim: the clinic's backlog lists
-- them (counts only), and the vendor's two readers count them with the failures under the code no_answer (vendor_tenant_health follows).
CREATE OR REPLACE FUNCTION public.outbound_backlog(p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_now timestamptz;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.tenant_actor_lock() x;
  IF a.role NOT IN ('owner','admin_pusat','central_cs','marketing','auditor','manager','fo_cashier','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the outbound backlog' USING ERRCODE = '42501';
  END IF;
  IF p_branch IS NOT NULL AND a.branch_id IS NOT NULL AND p_branch <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: another branch' USING ERRCODE = '42501';
  END IF;
  v_now := clock_timestamp();
  RETURN jsonb_build_object('role', a.role,
    'queued', coalesce((SELECT jsonb_agg(jsonb_build_object('planned_for', x.planned_for, 'purpose', x.purpose, 'count', x.n,
                                                            'deferred_budget', x.d_budget, 'deferred_suspended', x.d_susp) ORDER BY x.planned_for, x.purpose)
      FROM (SELECT o.planned_for, o.purpose, count(*)::integer n,
                   count(*) FILTER (WHERE o.deferred_reason = 'budget_reached')::integer d_budget,
                   count(*) FILTER (WHERE o.deferred_reason = 'tenant_suspended')::integer d_susp
              FROM public.outbound_messages o
             WHERE o.tenant_id = a.tenant_id AND o.state = 'queued' AND public.outbound_readable(o.tenant_id, o.branch_id)
               AND (coalesce(p_branch, a.branch_id) IS NULL OR o.branch_id IS NULL OR o.branch_id = coalesce(p_branch, a.branch_id))
             GROUP BY o.planned_for, o.purpose) x), '[]'::jsonb),
    'unknown', coalesce((SELECT jsonb_agg(jsonb_build_object('planned_for', x.planned_for, 'purpose', x.purpose, 'count', x.n) ORDER BY x.planned_for, x.purpose)
      FROM (SELECT o.planned_for, o.purpose, count(*)::integer n
              FROM public.outbound_messages o
             WHERE o.tenant_id = a.tenant_id AND public.outbound_effective_state(o.state, o.claimed_at, NULL, v_now) = 'unknown'
               AND o.claimed_at > v_now - interval '24 hours' AND public.outbound_readable(o.tenant_id, o.branch_id)
               AND (coalesce(p_branch, a.branch_id) IS NULL OR o.branch_id IS NULL OR o.branch_id = coalesce(p_branch, a.branch_id))
             GROUP BY o.planned_for, o.purpose) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_health_whatsapp(p_tenant uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
SELECT jsonb_build_object(
            'open', count(*) FILTER (WHERE d.due),
            'oldest_seconds', floor(extract(epoch FROM p_now - min(o.created_at) FILTER (WHERE d.due)))::int,
            'failed_1h', count(*) FILTER (WHERE o.state = 'failed' AND o.decided_at > p_now - interval '1 hour' OR d.no_answer AND o.claimed_at > p_now - interval '1 hour'),
            'failed_24h', count(*) FILTER (WHERE o.state = 'failed' AND o.decided_at > p_now - interval '24 hours' OR d.no_answer AND o.claimed_at > p_now - interval '24 hours'),
            'attempts_1h', count(*) FILTER (WHERE o.claimed_at > p_now - interval '1 hour'),
            'codes', public.vendor_health_codes(array_agg(CASE WHEN d.no_answer THEN 'no_answer' ELSE coalesce(o.error_code, o.deferred_reason) END) FILTER (WHERE (o.state = 'failed' AND o.decided_at > p_now - interval '24 hours') OR (d.no_answer AND o.claimed_at > p_now - interval '24 hours') OR (o.state = 'queued' AND o.deferred_reason IS NOT NULL))),
            'last_activity', max(o.claimed_at))
          FROM public.outbound_messages o
          CROSS JOIN LATERAL (SELECT o.state = 'queued' AND o.planned_for <= (p_now AT TIME ZONE coalesce(
                     (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = o.tenant_id AND b.id = o.branch_id), 'Asia/Jakarta'))::date AS due,
                                     public.outbound_effective_state(o.state, o.claimed_at, NULL, p_now) = 'unknown' AS no_answer) d
         WHERE o.tenant_id = p_tenant
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_integrations(p_token text, p_ip text, p_tenant uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v record;
  g record;
  v_now timestamptz;
  v_roles text[] := ARRAY['support'];
  v_res jsonb;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session');
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, v_roles, 'integrations_read', p_tenant, NULL, v.second_factor_at, interval '12 hours');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  IF p_tenant IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.tenants_registry tr WHERE tr.id = p_tenant) THEN
    PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'integrations_read', NULL, NULL, 'denied', 'tenant_not_found', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'tenant_not_found');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
    RETURN v_res;
  END IF;
  v_now := clock_timestamp();
  v_res := jsonb_build_object(
    'ok', true,
    'at', v_now,
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'tenantId', tr.id,
        'legalName', t.legal_name,
        'state', tr.lifecycle_state,
        'whatsapp', jsonb_build_object(
          'accountsCount', (SELECT count(*)::int FROM public.waba_accounts wa WHERE wa.tenant_id = tr.id),
          'activeAccounts', (SELECT count(*)::int FROM public.waba_accounts wa WHERE wa.tenant_id = tr.id AND wa.revoked_at IS NULL AND wa.state IN ('number_registered','active')),
          'failed24h', (SELECT count(*)::int FROM public.outbound_messages o WHERE o.tenant_id = tr.id AND (o.state = 'failed' AND o.decided_at > v_now - interval '24 hours'
                              OR public.outbound_effective_state(o.state, o.claimed_at, NULL, v_now) = 'unknown' AND o.claimed_at > v_now - interval '24 hours')),
          'codes', (SELECT public._vendor_closed_codes(array_agg(coalesce(o.error_code, o.deferred_reason, 'no_answer')))
                      FROM public.outbound_messages o
                     WHERE o.tenant_id = tr.id AND (o.state = 'failed' AND o.decided_at > v_now - interval '24 hours'
                              OR public.outbound_effective_state(o.state, o.claimed_at, NULL, v_now) = 'unknown' AND o.claimed_at > v_now - interval '24 hours')),
          'quality', (SELECT (array_agg(n.quality_rating ORDER BY array_position(ARRAY['red','yellow','green','unknown'], n.quality_rating)))[1]
                        FROM public.wa_numbers n WHERE n.tenant_id = tr.id AND n.state <> 'revoked'),
          'limit', (SELECT wa.portfolio_messaging_limit FROM public.waba_accounts wa WHERE wa.tenant_id = tr.id AND wa.state <> 'revoked'
                     ORDER BY wa.started_at DESC LIMIT 1),
          'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('branchId', n.branch_id, 'code', b.code, 'name', b.name,
                                                                    'state', n.state, 'quality', n.quality_rating)
                                                 ORDER BY b.code NULLS FIRST, n.id)
                                  FROM public.wa_numbers n LEFT JOIN public.branches b ON b.tenant_id = n.tenant_id AND b.id = n.branch_id
                                 WHERE n.tenant_id = tr.id AND n.state <> 'revoked'), '[]'::jsonb)
        ),
        'satusehat', jsonb_build_object(
          'queued', (SELECT count(*)::int FROM public.satusehat_outbox x WHERE x.tenant_id = tr.id AND x.state IN ('queued','held','leased')),
          'failed24h', (SELECT count(*)::int FROM public.satusehat_attempts a WHERE a.tenant_id = tr.id AND a.started_at > v_now - interval '24 hours' AND a.outcome IS NOT NULL AND a.outcome <> 'ok'),
          'codes', (SELECT public._vendor_closed_codes(array_agg(coalesce(a.error_code, a.outcome)))
                      FROM public.satusehat_attempts a
                     WHERE a.tenant_id = tr.id AND a.started_at > v_now - interval '24 hours' AND a.outcome IS NOT NULL AND a.outcome <> 'ok')
        ),
        'payments', jsonb_build_object(
          'rejected24h', (SELECT count(*)::int FROM public.payment_webhook_events w WHERE w.tenant_id = tr.id AND w.received_at > v_now - interval '24 hours' AND (w.outcome LIKE 'rejected_%' OR w.outcome LIKE 'dropped_%')),
          'codes', (SELECT public._vendor_closed_codes(array_agg(w.outcome))
                      FROM public.payment_webhook_events w
                     WHERE w.tenant_id = tr.id AND w.received_at > v_now - interval '24 hours' AND w.outcome NOT IN ('received','applied','duplicate'))
        )
      ) ORDER BY t.legal_name, tr.id)
      FROM public.tenants_registry tr
      LEFT JOIN public.tenants t ON t.id = tr.id
      WHERE p_tenant IS NULL OR tr.id = p_tenant
    ), '[]'::jsonb)
  );
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'integrations_read', p_tenant, NULL, 'success', 'list', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$$;
