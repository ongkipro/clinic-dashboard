-- 0451_outbound_stale_and_account_events: u-close-growth-vendor (VW-1, VW-2). Expand-only. REVIEW_REQUIRED (webhook, sending).
-- 1. The queue filled while WhatsApp was off. On the first day with a real sender a message more than three days late is skipped (too_late), and a bill
--    that is paid or voided by then too (bill_settled).
-- 2. What Meta says about the account itself (webhook fields account_update, phone_number_quality_update, phone_number_name_update): meta_account_event
--    keeps one receipt per event, drops the older of two and events from before this connection, and hands the fact to waba_webhook_account_update.
--    A restriction stands on waba_accounts (restriction, restricted_until; 'infinity' = until Meta ends it): 'start' = no conversation may be started
--    (the queue waits, replies go on), 'all' = nothing is sent. Owner and Admin Pusat get a notice.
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
      and ("outbound_messages"."skip_reason" is null or "outbound_messages"."skip_reason" in ('consent_withdrawn','patient_merged','number_not_sending','template_withdrawn','campaign_locked','cap_horizon_exceeded','appointment_closed','patient_stopped','too_late','bill_settled'))
      and ("outbound_messages"."deferred_reason" is null or "outbound_messages"."deferred_reason" in ('budget_reached','tenant_suspended','cap_reached','send_retry')));--> statement-breakpoint
ALTER TABLE "meta_webhook_receipts" DROP CONSTRAINT "meta_webhook_receipts_check";--> statement-breakpoint
ALTER TABLE "meta_webhook_receipts" ADD CONSTRAINT "meta_webhook_receipts_check" CHECK (length("meta_webhook_receipts"."provider_event_id") between 1 and 200 and "meta_webhook_receipts"."body_sha256" ~ '^[0-9a-f]{64}$'
      and "meta_webhook_receipts"."state" in ('received','processed','held_out_of_order','duplicate','rejected_signature','dropped_unknown_route','refused_event') and "meta_webhook_receipts"."kind" in ('message','status','preference','account','unknown')
      and ("meta_webhook_receipts"."signature_ok" or "meta_webhook_receipts"."state" = 'rejected_signature')
      and (("meta_webhook_receipts"."raw_payload_enc" is null) = ("meta_webhook_receipts"."payload_dek_ref" is null))
      and ("meta_webhook_receipts"."raw_payload_enc" is null or ("meta_webhook_receipts"."tenant_id" is not null and "meta_webhook_receipts"."raw_payload_enc" ~ '^v1\.[1-9][0-9]{0,8}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' and "meta_webhook_receipts"."payload_dek_ref" ~ '^dek:v[1-9][0-9]{0,8}$'))
      and ("meta_webhook_receipts"."state" not in ('rejected_signature','dropped_unknown_route','refused_event') or "meta_webhook_receipts"."raw_payload_enc" is null)
      and ("meta_webhook_receipts"."observed_status" is null or "meta_webhook_receipts"."observed_status" in ('sent','delivered','read','failed'))
      and ("meta_webhook_receipts"."error_code" is null or "meta_webhook_receipts"."error_code" ~ '^[a-z][a-z_]{1,60}$'));--> statement-breakpoint
CREATE INDEX "meta_webhook_receipts_account" ON "meta_webhook_receipts" USING btree ("target_message_id","status_at") WHERE "meta_webhook_receipts"."kind" = 'account';--> statement-breakpoint
ALTER TABLE "waba_accounts" ADD COLUMN "restriction" text;--> statement-breakpoint
ALTER TABLE "waba_accounts" ADD COLUMN "restricted_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "waba_accounts" ADD CONSTRAINT "waba_accounts_restriction_check" CHECK (("waba_accounts"."restriction" is null) = ("waba_accounts"."restricted_until" is null) and ("waba_accounts"."restriction" is null or "waba_accounts"."restriction" in ('start','all')));--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('waba_restricted', 'WhatsApp klinik dibatasi Meta', '{owner,admin_pusat}', '{waba_account}', false),
  ('waba_quality_low', 'Kualitas nomor WhatsApp klinik turun', '{owner,admin_pusat}', '{waba_account}', false),
  ('waba_name_declined', 'Nama tampil WhatsApp ditolak Meta', '{owner,admin_pusat}', '{waba_account}', false);--> statement-breakpoint

CREATE FUNCTION public.waba_tell(p_tenant uuid, p_waba uuid, p_type text) RETURNS void
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
  SELECT p_tenant, p_type, r, NULL, 'waba_account', p_waba FROM unnest(ARRAY['owner','admin_pusat']) r
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.waba_tell(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.outbound_claim_tenant(p_tenant uuid, p_now timestamptz DEFAULT NULL, p_limit integer DEFAULT 20) RETURNS jsonb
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
    -- the wait may have passed 21:00, the start of an appointment, or the end of the clinic's contract
    IF p_now IS NULL THEN v_now := clock_timestamp(); END IF;
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM public.tenants_registry tr WHERE tr.id = tn.tenant_id AND tr.lifecycle_state IN ('onboarding','live','suspended'));
    -- Meta blocks this account for now: its messages wait (0451)
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.waba_accounts w WHERE w.tenant_id = tn.tenant_id AND w.id = tn.waba_id AND w.restricted_until > v_now);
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
      -- 0451: what lay more than three days after its day (WhatsApp was not switched on, or stood still) says nothing useful any more
      IF o.planned_for < v_today - 3 THEN
        UPDATE public.outbound_messages SET state = 'skipped', skip_reason = 'too_late', decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
        VALUES (o.tenant_id, o.branch_id, 'OutboundMessageSkipped', 'outbound_message', o.id, NULL, NULL, v_now,
                jsonb_build_object('outbound_id', o.id, 'patient_id', o.patient_id, 'purpose', o.purpose, 'skip_reason', 'too_late'));
        CONTINUE;
      END IF;
      -- 0451: the bill was paid or voided while it waited
      IF o.purpose = 'bill' AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = o.tenant_id AND i.visit_id = o.source_id AND i.state = 'issued'
            AND public.kasir_outstanding(i.tenant_id, i.id) > 0) THEN
        UPDATE public.outbound_messages SET state = 'skipped', skip_reason = 'bill_settled', decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
        VALUES (o.tenant_id, o.branch_id, 'OutboundMessageSkipped', 'outbound_message', o.id, NULL, NULL, v_now,
                jsonb_build_object('outbound_id', o.id, 'patient_id', o.patient_id, 'purpose', o.purpose, 'skip_reason', 'bill_settled'));
        CONTINUE;
      END IF;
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
      CONTINUE WHEN (v_ap.id IS NOT NULL OR o.category = 'marketing' OR o.command_key LIKE 'auto:%') AND (v_local < time '07:00' OR v_local >= time '21:00');
      -- PR-4: a promo whose marketing consent is gone is not sent (no port call, no budget)
      IF o.category = 'marketing' AND NOT public.promo_allowed(o.tenant_id, o.patient_id) THEN
        UPDATE public.outbound_messages SET state = 'skipped', skip_reason = 'consent_withdrawn', decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
        VALUES (o.tenant_id, o.branch_id, 'OutboundMessageSkipped', 'outbound_message', o.id, NULL, NULL, v_now,
                jsonb_build_object('outbound_id', o.id, 'patient_id', o.patient_id, 'purpose', o.purpose, 'skip_reason', 'consent_withdrawn'));
        CONTINUE;
      END IF;
      -- rule 188: a refusal stops the survey, also one that was already queued
      IF o.command_key LIKE 'auto:kepuasan:%' AND public.promo_stopped(o.tenant_id, o.patient_id) THEN
        UPDATE public.outbound_messages SET state = 'skipped', skip_reason = 'patient_stopped', decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
        VALUES (o.tenant_id, o.branch_id, 'OutboundMessageSkipped', 'outbound_message', o.id, NULL, NULL, v_now,
                jsonb_build_object('outbound_id', o.id, 'patient_id', o.patient_id, 'purpose', o.purpose, 'skip_reason', 'patient_stopped'));
        CONTINUE;
      END IF;
      -- T-100 (review r1 P1-2 d), P27: no promo of any kind goes out while the Q-15 evidence is not approved (never given, revoked, expired)
      IF o.purpose = 'promo' AND NOT public.campaign_gate_open(o.tenant_id) THEN
        UPDATE public.outbound_messages SET state = 'skipped', skip_reason = 'campaign_locked', decided_at = v_now WHERE tenant_id = o.tenant_id AND id = o.id;
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
        VALUES (o.tenant_id, o.branch_id, 'OutboundMessageSkipped', 'outbound_message', o.id, NULL, NULL, v_now,
                jsonb_build_object('outbound_id', o.id, 'patient_id', o.patient_id, 'purpose', o.purpose, 'skip_reason', 'campaign_locked'));
        CONTINUE;
      END IF;
      -- PR-56: a suspended tenant's promos wait; care messages continue
      IF o.category = 'marketing' AND v_suspended THEN
        UPDATE public.outbound_messages SET planned_for = v_today + 1, rescheduled_count = least(rescheduled_count + 1, 365), deferred_reason = 'tenant_suspended'
         WHERE tenant_id = o.tenant_id AND id = o.id;
        CONTINUE;
      END IF;
      -- a row that will not send is skipped before the budget, so it never holds a recipient's slot (review r1 P3-1)
      SELECT * INTO t FROM public.wa_templates x WHERE x.tenant_id = o.tenant_id AND x.id = o.template_id;
      IF t.status <> 'approved' OR t.category <> o.category OR NOT public.outbound_template_ok(o.tenant_id, t.body) THEN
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
            UPDATE public.outbound_messages SET planned_for = v_defer, rescheduled_count = least(rescheduled_count + 1, 365), deferred_reason = 'cap_reached'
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
                 rescheduled_count = least(rescheduled_count + CASE WHEN v_defer > o.planned_for THEN 1 ELSE 0 END, 365)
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

CREATE OR REPLACE FUNCTION public.inbox_can_send(p_tenant uuid, p_waba uuid, p_number uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.waba_accounts w JOIN public.wa_numbers n ON n.tenant_id = w.tenant_id AND n.waba_id = w.id
     WHERE w.tenant_id = p_tenant AND w.id = p_waba AND n.id = p_number
       AND (w.state IN ('active','quality_restricted','display_name_pending','number_registered')
            OR (w.state = 'verification_required' AND w.previous_state IN ('active','quality_restricted','display_name_pending','number_registered')))
       AND (w.restriction IS DISTINCT FROM 'all' OR w.restricted_until <= clock_timestamp())
       AND n.state IN ('active','quality_restricted','display_name_pending','number_registered')
       AND EXISTS (SELECT 1 FROM public.token_vault t WHERE t.tenant_id = w.tenant_id AND t.waba_id = w.id AND t.revoked_at IS NULL))
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.waba_status() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  w public.waba_accounts;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.tenant_actor_lock() x;
  IF NOT public.waba_accounts_readable(a.tenant_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read WhatsApp' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO w FROM public.waba_accounts x WHERE x.tenant_id = a.tenant_id ORDER BY (x.state = 'revoked'), x.started_at DESC LIMIT 1;
  IF w.id IS NULL THEN
    RETURN jsonb_build_object('role', a.role, 'can_manage', a.role IN ('owner','admin_pusat'), 'waba', NULL, 'numbers', '[]'::jsonb);
  END IF;
  RETURN jsonb_build_object('role', a.role, 'can_manage', a.role IN ('owner','admin_pusat'),
    'waba', jsonb_build_object('id', w.id, 'state', w.state, 'onboarding_channel', w.onboarding_channel, 'bsp_provider', w.bsp_provider,
      'meta_waba_id', w.meta_waba_id, 'business_verification_status', w.business_verification_status, 'portfolio_messaging_limit', w.portfolio_messaging_limit,
      'daily_outbound_budget', floor(w.portfolio_messaging_limit * coalesce((public.setting_value_at('SET-21', NULL, clock_timestamp()) #>> '{}')::numeric, 80) / 100.0)::integer,
      'app_subscribed', w.app_subscribed, 'restriction', CASE WHEN w.restricted_until > clock_timestamp() THEN w.restriction END,
      'restricted_until', CASE WHEN w.restricted_until > clock_timestamp() AND isfinite(w.restricted_until) THEN w.restricted_until END, 'revoked_at', w.revoked_at,
      'has_active_token', EXISTS (SELECT 1 FROM public.token_vault t WHERE t.tenant_id = w.tenant_id AND t.waba_id = w.id AND t.revoked_at IS NULL),
      'token_kind', (SELECT t.token_kind FROM public.token_vault t WHERE t.tenant_id = w.tenant_id AND t.waba_id = w.id AND t.revoked_at IS NULL),
      'granted_scopes', (SELECT to_jsonb(t.granted_scopes) FROM public.token_vault t WHERE t.tenant_id = w.tenant_id AND t.waba_id = w.id AND t.revoked_at IS NULL),
      'sending_allowed', coalesce(w.restricted_until <= clock_timestamp(), true) AND (w.state IN ('active','quality_restricted','display_name_pending')
        OR (w.state = 'verification_required' AND w.previous_state IN ('active','quality_restricted','display_name_pending')))),
    'numbers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', n.id, 'branch_id', n.branch_id, 'phone_number', n.phone_number, 'phone_number_id', n.phone_number_id,
                 'display_name', n.display_name, 'state', n.state, 'display_name_status', n.display_name_status, 'quality_rating', n.quality_rating,
                 'is_coexistence', n.is_coexistence, 'history_sync_enabled', n.history_sync_enabled, 'has_pin', true) ORDER BY n.added_at, n.id)
               FROM public.wa_numbers n WHERE n.tenant_id = w.tenant_id AND n.waba_id = w.id AND public.wa_numbers_readable(n.tenant_id, n.branch_id)), '[]'::jsonb));
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.waba_webhook_account_update(p_meta_waba_id text, p_event text, p_detail jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w public.waba_accounts;
  v_now timestamptz;
  v_was text;
  v_until timestamptz;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the webhook path is unbound' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO w FROM public.waba_accounts x WHERE x.meta_waba_id = p_meta_waba_id AND x.state <> 'revoked';
  IF w.id IS NULL THEN
    RETURN 'unknown';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || w.tenant_id::text, 0));
  SELECT * INTO w FROM public.waba_accounts x WHERE x.tenant_id = w.tenant_id AND x.id = w.id FOR UPDATE;
  IF w.state = 'revoked' THEN
    RETURN 'duplicate';
  END IF;
  v_now := clock_timestamp();
  IF p_event IN ('partner_removed','account_revoked') THEN
    PERFORM public.waba_revoke_do(w.tenant_id, w.id, p_event, NULL, NULL, v_now);
    PERFORM public.waba_audit_service(w.tenant_id, 'settings_change', 'waba_account', w.id, 'success', 'waba_revoked');
    RETURN 'revoked';
  ELSIF p_event = 'verification_update' AND coalesce(p_detail ->> 'business_verification_status', '') IN ('unverified','pending','verified') THEN
    UPDATE public.waba_accounts SET business_verification_status = p_detail ->> 'business_verification_status', updated_at = v_now WHERE tenant_id = w.tenant_id AND id = w.id;
    UPDATE public.waba_accounts SET state = public.waba_derive_state(tenant_id, id),
           previous_state = CASE WHEN state = 'verification_required' AND business_verification_status = 'verified' THEN NULL ELSE previous_state END
     WHERE tenant_id = w.tenant_id AND id = w.id;
    PERFORM public.waba_audit_service(w.tenant_id, 'settings_change', 'waba_account', w.id, 'success', 'waba_verification_updated');
    RETURN 'recorded';
  ELSIF p_event = 'quality_update' AND coalesce(p_detail ->> 'quality_rating', '') IN ('unknown','green','yellow','red') THEN
    v_was := (SELECT n.quality_rating FROM public.wa_numbers n WHERE n.tenant_id = w.tenant_id AND n.waba_id = w.id AND n.phone_number_id = p_detail ->> 'phone_number_id' AND n.state <> 'revoked');
    UPDATE public.wa_numbers SET quality_rating = p_detail ->> 'quality_rating', updated_at = v_now,
           state = public.wa_number_next_state(state, display_name_status, p_detail ->> 'quality_rating')
     WHERE tenant_id = w.tenant_id AND waba_id = w.id AND phone_number_id = p_detail ->> 'phone_number_id' AND state <> 'revoked';
    UPDATE public.waba_accounts SET state = public.waba_derive_state(tenant_id, id), updated_at = v_now WHERE tenant_id = w.tenant_id AND id = w.id;
    PERFORM public.waba_audit_service(w.tenant_id, 'settings_change', 'waba_account', w.id, 'success', 'waba_quality_updated');
    IF p_detail ->> 'quality_rating' = 'red' AND v_was IS DISTINCT FROM 'red' AND v_was IS NOT NULL THEN
      PERFORM public.waba_tell(w.tenant_id, w.id, 'waba_quality_low');
    ELSIF NOT EXISTS (SELECT 1 FROM public.wa_numbers n WHERE n.tenant_id = w.tenant_id AND n.waba_id = w.id AND n.state <> 'revoked' AND n.quality_rating = 'red') THEN
      PERFORM public.notification_settle(w.tenant_id, w.id, '{waba_quality_low}', true);
    END IF;
    RETURN 'recorded';
  ELSIF p_event = 'name_update' AND coalesce(p_detail ->> 'display_name_status', '') IN ('pending_review','approved','declined') THEN
    v_was := (SELECT n.display_name_status FROM public.wa_numbers n WHERE n.tenant_id = w.tenant_id AND n.waba_id = w.id AND n.phone_number_id = p_detail ->> 'phone_number_id' AND n.state <> 'revoked');
    UPDATE public.wa_numbers SET display_name_status = p_detail ->> 'display_name_status', updated_at = v_now,
           state = public.wa_number_next_state(state, p_detail ->> 'display_name_status', quality_rating)
     WHERE tenant_id = w.tenant_id AND waba_id = w.id AND phone_number_id = p_detail ->> 'phone_number_id' AND state <> 'revoked';
    UPDATE public.waba_accounts SET state = public.waba_derive_state(tenant_id, id), updated_at = v_now WHERE tenant_id = w.tenant_id AND id = w.id;
    PERFORM public.waba_audit_service(w.tenant_id, 'settings_change', 'waba_account', w.id, 'success', 'waba_name_updated');
    IF p_detail ->> 'display_name_status' = 'declined' AND v_was IS DISTINCT FROM 'declined' AND v_was IS NOT NULL THEN
      PERFORM public.waba_tell(w.tenant_id, w.id, 'waba_name_declined');
    ELSIF NOT EXISTS (SELECT 1 FROM public.wa_numbers n WHERE n.tenant_id = w.tenant_id AND n.waba_id = w.id AND n.state <> 'revoked' AND n.display_name_status = 'declined') THEN
      PERFORM public.notification_settle(w.tenant_id, w.id, '{waba_name_declined}', true);
    END IF;
    RETURN 'recorded';
  ELSIF p_event = 'limit_update' AND coalesce(p_detail ->> 'portfolio_messaging_limit', '') ~ '^[0-9]{1,9}$' THEN
    UPDATE public.waba_accounts SET portfolio_messaging_limit = least((p_detail ->> 'portfolio_messaging_limit')::integer, 100000000), updated_at = v_now WHERE tenant_id = w.tenant_id AND id = w.id;
    PERFORM public.waba_audit_service(w.tenant_id, 'settings_change', 'waba_account', w.id, 'success', 'waba_limit_updated');
    RETURN 'recorded';
  ELSIF p_event = 'restricted' AND coalesce(p_detail ->> 'scope', '') IN ('start','all') THEN
    v_until := coalesce((p_detail ->> 'until')::timestamptz, 'infinity');
    IF v_until <= v_now THEN
      RETURN 'stale'; -- over before we heard of it
    END IF;
    UPDATE public.waba_accounts SET restriction = p_detail ->> 'scope', restricted_until = v_until, updated_at = v_now WHERE tenant_id = w.tenant_id AND id = w.id;
    PERFORM public.waba_audit_service(w.tenant_id, 'settings_change', 'waba_account', w.id, 'success', 'waba_restricted');
    IF w.restricted_until IS NULL OR w.restricted_until <= v_now OR w.restriction IS DISTINCT FROM p_detail ->> 'scope' THEN
      PERFORM public.waba_tell(w.tenant_id, w.id, 'waba_restricted');
    END IF;
    RETURN 'recorded';
  ELSIF p_event = 'restriction_ended' THEN
    UPDATE public.waba_accounts SET restriction = NULL, restricted_until = NULL, updated_at = v_now WHERE tenant_id = w.tenant_id AND id = w.id;
    PERFORM public.waba_audit_service(w.tenant_id, 'settings_change', 'waba_account', w.id, 'success', 'waba_restriction_ended');
    PERFORM public.notification_settle(w.tenant_id, w.id, '{waba_restricted}', true);
    RETURN 'recorded';
  END IF;
  RAISE EXCEPTION 'ERR_INVALID_INPUT: event' USING ERRCODE = '22023';
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.waba_revoke_do(p_tenant uuid, p_waba uuid, p_reason text, p_staff uuid, p_role text, p_now timestamptz) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_event uuid := public.uuid_generate_v7();
BEGIN
  UPDATE public.token_vault SET revoked_at = p_now, revoked_reason = p_reason WHERE tenant_id = p_tenant AND waba_id = p_waba AND revoked_at IS NULL;
  UPDATE public.wa_numbers SET state = 'revoked', revoked_at = p_now, updated_at = p_now WHERE tenant_id = p_tenant AND waba_id = p_waba AND state <> 'revoked';
  UPDATE public.waba_routes SET active = false, deactivated_at = p_now WHERE tenant_id = p_tenant AND waba_id = p_waba AND active;
  UPDATE public.waba_accounts SET state = 'revoked', revoked_at = p_now, updated_at = p_now WHERE tenant_id = p_tenant AND id = p_waba;
  INSERT INTO public.domain_events (id, tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
  VALUES (v_event, p_tenant, NULL, 'WabaRevoked', 'waba_account', p_waba, p_staff, p_role, p_now, jsonb_build_object('waba_id', p_waba, 'reason', p_reason));
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, source_event_id)
  VALUES (p_tenant, 'waba_revoked', 'owner', NULL, 'waba_account', p_waba, v_event);
  -- an ended link has no open restriction, quality or name to look at (0451)
  PERFORM public.notification_settle(p_tenant, p_waba, '{waba_restricted,waba_quality_low,waba_name_declined}', true);
END
$$;--> statement-breakpoint

-- One account event of Meta, on an unbound connection. p: {provider_event_id, meta_waba_id, body_sha256, at, event, detail, phone?}; `phone` (digits) names the
-- number, as Meta sends no phone number id here. Answers processed, duplicate, stale, unknown_number or dropped_unknown_route.
CREATE FUNCTION public.meta_account_event(p jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w public.waba_accounts;
  v_event text := p ->> 'provider_event_id';
  v_at timestamptz;
  v_number text;
  v_detail jsonb := coalesce(p -> 'detail', '{}'::jsonb);
  v_topic text;
  v_out text;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the webhook path is unbound' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(v_detail) IS DISTINCT FROM 'object'
     OR p - 'provider_event_id' - 'meta_waba_id' - 'body_sha256' - 'at' - 'event' - 'detail' - 'phone' <> '{}'::jsonb
     OR coalesce(v_event, '') !~ '^acct:[0-9a-f]{64}$' OR p ->> 'at' IS NULL
     OR coalesce(p ->> 'event', '') NOT IN ('partner_removed','account_revoked','verification_update','quality_update','name_update','limit_update','restricted','restriction_ended') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: account_event' USING ERRCODE = '22023';
  END IF;
  v_at := (p ->> 'at')::timestamptz;
  SELECT * INTO w FROM public.waba_accounts x WHERE x.meta_waba_id = p ->> 'meta_waba_id' AND x.state <> 'revoked';
  IF w.id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || w.tenant_id::text, 0));
    SELECT * INTO w FROM public.waba_accounts x WHERE x.id = w.id AND x.state <> 'revoked';
  END IF;
  IF EXISTS (SELECT 1 FROM public.meta_webhook_receipts r WHERE r.provider_event_id = v_event AND r.kind = 'account' AND r.signature_ok AND r.state = 'processed') THEN
    INSERT INTO public.meta_webhook_receipts (provider_event_id, kind, tenant_id, signature_ok, state, body_sha256) VALUES (v_event, 'account', w.tenant_id, true, 'duplicate', p ->> 'body_sha256');
    RETURN 'duplicate';
  END IF;
  IF w.id IS NULL THEN
    RETURN public.meta_webhook_drop(jsonb_build_object('state', 'dropped_unknown_route', 'provider_event_id', v_event, 'kind', 'account', 'body_sha256', p ->> 'body_sha256', 'error_code', 'unknown_route'));
  END IF;
  IF p ->> 'event' IN ('quality_update','name_update') THEN
    v_number := (SELECT n.phone_number_id FROM public.wa_numbers n WHERE n.tenant_id = w.tenant_id AND n.waba_id = w.id AND n.phone_number = '+' || (p ->> 'phone') AND n.state <> 'revoked');
    v_detail := v_detail || jsonb_build_object('phone_number_id', v_number);
  END IF;
  -- one line of facts per account and matter (and number): of two events the later one stands, whatever the order they arrive in
  v_topic := 'account:' || w.meta_waba_id || ':' || CASE WHEN p ->> 'event' IN ('restricted','restriction_ended') THEN 'restriction' ELSE p ->> 'event' END || coalesce(':' || v_number, '');
  IF v_at < date_trunc('second', w.started_at)
     OR EXISTS (SELECT 1 FROM public.meta_webhook_receipts r WHERE r.kind = 'account' AND r.target_message_id = v_topic AND r.status_at > v_at AND r.state = 'processed' AND r.tenant_id = w.tenant_id) THEN
    v_out := 'stale';
  ELSIF p ->> 'event' IN ('quality_update','name_update') AND v_number IS NULL THEN
    v_out := 'unknown_number';
  ELSE
    v_out := CASE public.waba_webhook_account_update(w.meta_waba_id, p ->> 'event', v_detail) WHEN 'stale' THEN 'stale' ELSE 'processed' END;
  END IF;
  INSERT INTO public.meta_webhook_receipts (provider_event_id, kind, phone_number_id, tenant_id, signature_ok, state, body_sha256, target_message_id, status_at, error_code, processed_at)
  VALUES (v_event, 'account', v_number, w.tenant_id, true, 'processed', p ->> 'body_sha256', v_topic, v_at, CASE v_out WHEN 'stale' THEN 'older_event' WHEN 'unknown_number' THEN 'unknown_number' END, clock_timestamp());
  RETURN v_out;
EXCEPTION WHEN check_violation OR invalid_datetime_format OR datetime_field_overflow THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: account_event' USING ERRCODE = '22023';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.meta_account_event(jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.meta_account_event(jsonb) TO clinic_app;
