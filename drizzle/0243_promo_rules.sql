-- 0243 promo_rules: P27 (rulebook 147, 186-189, 191; b-access-3). Expand-only. Every promo stays behind the closed legal gate (campaign_sending, Q-15).
-- 1. One gate for campaigns, birthday, refill, unchosen plan items, review requests and a single marketing template; 07.00-21.00 of the branch for all.
-- 2. promo_allowed is the one answer to "may this patient get a promo": an active marketing consent given at 18 or older, no later BERHENTI / STOP.
-- 3. BERHENTI / STOP in WhatsApp withdraws the consent at once, without a staff member; a chat matched to a patient with another number needs a reason.
-- 4. Care and promo have their own templates; the survey names the visit date and stops after a refusal; a check-up reminder only when the doctor asked.
-- 5. The review link no longer depends on a score: 18+, promo consent, once in 12 months. 6. Refill reminders: cosmetics with days of supply only.
-- 7. A guardian's document that was seen. Replaced from their last bodies: see each function.
-- ── Columns and checks ──────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "conversations" ADD COLUMN "stop_requested_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "conversations_stop_idx" ON "conversations" USING btree ("tenant_id") WHERE "conversations"."stop_requested_at" is not null;--> statement-breakpoint
ALTER TABLE "guardians" ADD COLUMN "document_seen" text;--> statement-breakpoint
ALTER TABLE "guardians" ADD CONSTRAINT "guardians_document_check" CHECK ("guardians"."document_seen" is null or "guardians"."document_seen" in ('ktp','kartu_keluarga','akta_lahir','penetapan_wali'));--> statement-breakpoint
ALTER TABLE "consents" DROP CONSTRAINT "consents_withdrawal_check";--> statement-breakpoint
ALTER TABLE "consents" ADD CONSTRAINT "consents_withdrawal_check" CHECK (("consents"."withdrawn_at" is null and "consents"."withdrawn_by" is null and "consents"."withdrawn_as" is null and "consents"."withdraw_channel" is null and "consents"."withdraw_reason" is null)
      or ("consents"."withdrawn_at" is not null and (("consents"."withdrawn_by" is not null and "consents"."withdrawn_as" is not null)
            or ("consents"."withdrawn_by" is null and "consents"."withdrawn_as" is null and "consents"."withdraw_channel" = 'whatsapp' and "consents"."purpose" = 'marketing_wa'))
          and "consents"."withdraw_channel" is not null
          and "consents"."withdraw_reason" is not null and length(btrim("consents"."withdraw_reason")) between 3 and 500 and "consents"."withdrawn_at" >= "consents"."granted_at"));--> statement-breakpoint
ALTER TABLE "surveys" DROP CONSTRAINT "surveys_check";--> statement-breakpoint
ALTER TABLE "surveys" ADD CONSTRAINT "surveys_check" CHECK ("surveys"."score" between 1 and 5 and (not "surveys"."review_eligible" or "surveys"."score" >= 4)
      and (("surveys"."followup_id" is not null) = ("surveys"."score" <= 2))
      and "surveys"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "surveys"."recorded_as" in ('owner','central_cs','manager'));--> statement-breakpoint
ALTER TABLE "automation_occurrences" DROP CONSTRAINT "automation_occurrences_check";--> statement-breakpoint
ALTER TABLE "automation_occurrences" ADD CONSTRAINT "automation_occurrences_check" CHECK ("automation_occurrences"."scenario" in ('pengingat','aftercare','kepuasan','rencana','belum_jadwal','isi_ulang','ulang_tahun','ulasan') and "automation_occurrences"."source_kind" in ('appointment','visit','dispensing','patient')
      and "automation_occurrences"."state" in ('queued','skipped')
      and (("automation_occurrences"."state" = 'queued') = ("automation_occurrences"."outbound_id" is not null and "automation_occurrences"."planned_for" is not null))
      and (("automation_occurrences"."state" = 'skipped') = ("automation_occurrences"."skip_reason" is not null))
      and ("automation_occurrences"."skip_reason" is null or "automation_occurrences"."skip_reason" in ('cap_horizon_exceeded','no_consent','patient_phone_required','number_not_sending','template_not_usable','template_missing'))
      and "automation_occurrences"."cap_deferred_days" between 0 and 7 and ("automation_occurrences"."planned_for" is null or "automation_occurrences"."planned_for" = "automation_occurrences"."original_planned_for" + "automation_occurrences"."cap_deferred_days"));--> statement-breakpoint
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
      and ("outbound_messages"."skip_reason" is null or "outbound_messages"."skip_reason" in ('consent_withdrawn','patient_merged','number_not_sending','template_withdrawn','campaign_locked','cap_horizon_exceeded','appointment_closed','patient_stopped'))
      and ("outbound_messages"."deferred_reason" is null or "outbound_messages"."deferred_reason" in ('budget_reached','tenant_suspended','cap_reached','send_retry')));--> statement-breakpoint
-- ── How long one product lasts (rule 147): append-only, the value in force on the day of handover counts; no value = no reminder ─────
CREATE TABLE "stock_refill_days" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"days" smallint,
	"command_key" text NOT NULL,
	"by" uuid NOT NULL,
	"as" text NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "stock_refill_days_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "stock_refill_days_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "stock_refill_days_check" CHECK (("stock_refill_days"."days" is null or "stock_refill_days"."days" between 1 and 365) and "stock_refill_days"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);--> statement-breakpoint
ALTER TABLE "stock_refill_days" ADD CONSTRAINT "stock_refill_days_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_refill_days" ADD CONSTRAINT "stock_refill_days_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."stock_items"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_refill_days" ADD CONSTRAINT "stock_refill_days_by_fk" FOREIGN KEY ("tenant_id","by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_refill_days_item_idx" ON "stock_refill_days" USING btree ("tenant_id","item_id","at");--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.stock_refill_days', 'tenant-shared', 'inventory', '{}', 'stock_refill_days_set (src/modules/inventory/refill.ts)', 'none (an item belongs to the clinic)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_refill_days', 'never');--> statement-breakpoint
ALTER TABLE public.stock_refill_days ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER stock_refill_days_immutable BEFORE UPDATE OR DELETE ON public.stock_refill_days FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_refill_days ENABLE ALWAYS TRIGGER stock_refill_days_immutable;--> statement-breakpoint
CREATE TRIGGER stock_refill_days_no_truncate BEFORE TRUNCATE ON public.stock_refill_days FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_refill_days ENABLE ALWAYS TRIGGER stock_refill_days_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.stock_item_refillable(si public.stock_items) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- a product with a cosmetic notification number (BPOM NA to NE) and nothing that makes it a medicine or a device; unknown = no
  SELECT coalesce(si.registration_no, '') ~* '^\s*N[A-E][ .-]*\d' AND NOT public.stock_item_medicine(si) AND si.vial_size IS NULL
     AND EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = si.tenant_id AND ci.id = si.catalog_item_id AND ci.kind = 'product')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_item_refillable(public.stock_items) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.stock_refill_days_set(p_key text, p_item uuid, p_days integer) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing','admin_pusat'], 'configuration', NULL);
  si public.stock_items;
  v_id uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_days IS NOT NULL AND p_days NOT BETWEEN 1 AND 365 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refill_days' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO si FROM public.stock_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_days IS NOT NULL AND NOT public.stock_item_refillable(si) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refill_not_allowed' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.stock_refill_days (tenant_id, item_id, days, command_key, by, "as") VALUES (a.tenant_id, si.id, p_days, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'stock_item', si.id, 'success', 'stock_refill_days_set');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_refill_days_set(text, uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_refill_days_set(text, uuid, integer) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.stock_refill_days_get(p_item uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  si public.stock_items;
BEGIN
  SELECT * INTO si FROM public.stock_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('allowed', public.stock_item_refillable(si), 'can_set', a.role IN ('pharmacist','purchasing','admin_pusat'),
    'days', (SELECT d.days FROM public.stock_refill_days d WHERE d.tenant_id = si.tenant_id AND d.item_id = si.id ORDER BY d.at DESC, d.id DESC LIMIT 1));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_refill_days_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_refill_days_get(uuid) TO clinic_app;--> statement-breakpoint
-- ── The one promo predicate, the hours, the gate for the screens ─────────────────────────────────────────────────
CREATE FUNCTION public.promo_number_recorded(p_tenant uuid, p_patient uuid, p_wa text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.contact_points x WHERE x.tenant_id = p_tenant AND x.kind = 'phone' AND x.value = '+' || p_wa
                    AND x.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient))))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_number_recorded(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.promo_allowed(p_tenant uuid, p_patient uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- an active marketing consent of the patient cluster, given at 18 or older (a guardian's consent never counts, rule 191; the age is this one
  -- number), and no BERHENTI / STOP written after it from a chat of the patient or from one of the recorded numbers
  SELECT EXISTS (
    SELECT 1 FROM public.patients pt
      JOIN public.consents k ON k.tenant_id = pt.tenant_id AND k.patient_id = ANY (public.patient_cluster(p_tenant, pt.id)) AND k.purpose = 'marketing_wa' AND k.withdrawn_at IS NULL
     WHERE pt.tenant_id = p_tenant AND pt.id = public.patient_canonical(p_tenant, p_patient)
       AND extract(year FROM age((k.granted_at AT TIME ZONE 'Asia/Jakarta')::date, pt.birth_date)) >= 18
       AND NOT EXISTS (SELECT 1 FROM public.conversations c WHERE c.tenant_id = p_tenant AND c.stop_requested_at >= k.granted_at
             AND (c.patient_id = ANY (public.patient_cluster(p_tenant, pt.id)) OR public.promo_number_recorded(p_tenant, pt.id, c.contact_wa_id))))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_allowed(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.promo_stopped(p_tenant uuid, p_patient uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- the patient refused messages (BERHENTI / STOP, or a withdrawn marketing consent) and has not agreed again: the survey stops too (rule 188)
  SELECT NOT public.promo_allowed(p_tenant, p_patient) AND (
    EXISTS (SELECT 1 FROM public.consents k WHERE k.tenant_id = p_tenant AND k.purpose = 'marketing_wa' AND k.withdrawn_at IS NOT NULL
               AND k.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient))))
    OR EXISTS (SELECT 1 FROM public.conversations c WHERE c.tenant_id = p_tenant AND c.stop_requested_at IS NOT NULL
                  AND (c.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient))) OR public.promo_number_recorded(p_tenant, p_patient, c.contact_wa_id))))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_stopped(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.promo_hours(p_tenant uuid, p_branch uuid, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- rule 186: 07.00 to 21.00 on the clock of the branch
  SELECT l.t >= time '07:00' AND l.t < time '21:00' FROM (SELECT (p_at AT TIME ZONE coalesce((SELECT b.timezone FROM public.branches b
    WHERE b.tenant_id = p_tenant AND b.id = p_branch), 'Asia/Jakarta'))::time AS t) l
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_hours(uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.promo_gate_open() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  -- any bound staff member: yes or no, never which evidence is missing
  SELECT * INTO a FROM public.approval_actor();
  RETURN public.campaign_gate_open(a.tenant_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_gate_open() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.promo_gate_open() TO clinic_app;--> statement-breakpoint
-- ── BERHENTI / STOP (rule 186): called by the webhook in the transaction that stored the message; ids only ───────
CREATE FUNCTION public.promo_stop_handle(p jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  rt record;
  m public.messages;
  c public.conversations;
  k public.consents;
  v_now timestamptz := clock_timestamp();
  v_at timestamptz;
  v_ids uuid[];
  v_n integer := 0;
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
  FOR k IN SELECT x.* FROM public.consents x WHERE x.tenant_id = c.tenant_id AND x.purpose = 'marketing_wa' AND x.withdrawn_at IS NULL AND x.granted_at <= v_at
             AND x.patient_id = ANY (v_ids)
           ORDER BY x.id FOR UPDATE LOOP
    UPDATE public.consents SET withdrawn_at = v_now, withdraw_channel = 'whatsapp', withdraw_reason = 'Pasien menulis BERHENTI atau STOP di WhatsApp'
     WHERE tenant_id = k.tenant_id AND id = k.id;
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
    VALUES (k.tenant_id, c.branch_id, 'ConsentRecorded', 'consent', k.id, NULL, NULL, v_now,
            jsonb_build_object('consent_id', k.id, 'patient_id', k.patient_id, 'consent_text_id', k.consent_text_id, 'purpose', k.purpose, 'change', 'withdrawn'));
    v_n := v_n + 1;
  END LOOP;
  RETURN CASE WHEN v_n > 0 THEN 'withdrawn' ELSE 'noted' END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_stop_handle(jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.promo_stop_handle(jsonb) TO clinic_app;--> statement-breakpoint
-- ── Queue (from 0109): the gate and the predicate for every promo, whoever queues it ─────────────────────────────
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
-- Dispatch (from 0193): every promo waits for 07.00 and stops at 21.00, passes the gate and the predicate again; a queued survey stops after a refusal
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
-- Template fields (from 0111): the survey names the visit date; a promo template with two fields starts with the name
CREATE OR REPLACE FUNCTION public.outbound_params(o public.outbound_messages) RETURNS text[]
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_name text;
  v_branch text;
  v_tz text;
  v_out bigint;
  v_numbers text;
  v_at timestamptz;
  v_clinic text;
  v_token text;
  v_now timestamptz;
  v_fields integer;
BEGIN
  SELECT pt.full_name INTO v_name FROM public.patients pt WHERE pt.tenant_id = o.tenant_id AND pt.id = o.patient_id;
  SELECT b.name, b.timezone INTO v_branch, v_tz FROM public.branches b
   WHERE b.tenant_id = o.tenant_id AND b.id = coalesce(o.branch_id, (SELECT n.branch_id FROM public.wa_numbers n WHERE n.tenant_id = o.tenant_id AND n.id = o.wa_number_id));
  v_branch := coalesce(v_branch, (SELECT t.legal_name FROM public.tenants t WHERE t.id = o.tenant_id));
  IF o.purpose = 'bill' THEN
    SELECT string_agg(coalesce(i.number, 'tagihan'), ', ' ORDER BY i.issued_at), sum(public.kasir_outstanding(i.tenant_id, i.id))::bigint
      INTO v_numbers, v_out
      FROM public.invoices i WHERE i.tenant_id = o.tenant_id AND i.visit_id = o.source_id AND i.state = 'issued' AND public.kasir_outstanding(i.tenant_id, i.id) > 0;
    -- amount, reference, the clinic's payment channel and an authenticated link — never a treatment name (BILL-22)
    RETURN ARRAY[v_name, coalesce(v_numbers, '-'), 'Rp' || replace(to_char(coalesce(v_out, 0), 'FM999G999G999G999'), ',', '.'),
                 'kasir ' || v_branch, '/tagihan/' || o.source_id::text];
  ELSIF o.purpose = 'care_reminder' THEN
    -- T-095 (plan r1 P1-3, PRIV-15): an appointment reminder names the clinic, the branch, the date and the time — never the service
    SELECT ap.starts_at INTO v_at FROM public.appointments ap WHERE ap.tenant_id = o.tenant_id AND ap.id = o.source_id AND o.source_kind = 'appointment';
    IF v_at IS NULL THEN
      SELECT v.closed_at INTO v_at FROM public.visits v WHERE v.tenant_id = o.tenant_id AND v.id = o.source_id AND o.source_kind = 'followup' AND o.command_key LIKE 'auto:%';
      IF v_at IS NULL THEN
        RETURN ARRAY[v_name, v_branch];
      END IF;
      RETURN ARRAY[v_name, v_branch, extract(day FROM v_at AT TIME ZONE v_tz)::integer || ' '
        || (ARRAY['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'])[extract(month FROM v_at AT TIME ZONE v_tz)::integer]
        || ' ' || extract(year FROM v_at AT TIME ZONE v_tz)::integer];
    END IF;
    -- the clinic's display name (SET-1, read unbound: review r2 P3-2) else the legal name; dates without the server locale
    v_clinic := coalesce(nullif(btrim(public.followup_setting(o.tenant_id, 'SET-1', clock_timestamp()) ->> 'nama'), ''),
                         (SELECT t.legal_name FROM public.tenants t WHERE t.id = o.tenant_id));
    v_tz := coalesce(v_tz, 'Asia/Jakarta');
    RETURN ARRAY[v_name, v_clinic || ' – ' || v_branch || ', '
      || (ARRAY['Minggu','Senin','Selasa','Rabu','Kamis','Jumat','Sabtu'])[extract(dow FROM v_at AT TIME ZONE v_tz)::integer + 1] || ' '
      || extract(day FROM v_at AT TIME ZONE v_tz)::integer || ' '
      || (ARRAY['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'])[extract(month FROM v_at AT TIME ZONE v_tz)::integer] || ' '
      || extract(year FROM v_at AT TIME ZONE v_tz)::integer || ' pukul ' || to_char(v_at AT TIME ZONE v_tz, 'HH24:MI')];
  ELSIF o.purpose = 'aftercare' THEN
    -- T-096 (plan r1 §3, P1-1): the link token is minted here, at claim time, and only its hash is kept (7 days from the claim); the plain
    -- token exists only in these params, sent to Meta. A new claim (a resend) mints a new token and the old one stops working. The
    -- claim time is read from the row (outbound_claim updates it without refreshing its loop record — review r2 P3-1).
    v_token := translate(encode(public.gen_random_bytes(32), 'base64'), '+/=', '-_');
    v_now := coalesce((SELECT x.claimed_at FROM public.outbound_messages x WHERE x.tenant_id = o.tenant_id AND x.id = o.id), clock_timestamp());
    UPDATE public.aftercare_notices SET token_hash = public.aftercare_hash(v_token), expires_at = v_now + interval '7 days', outbound_id = o.id,
           otp_hash = NULL, otp_expires_at = NULL, otp_attempts = 0, otp_locked_until = NULL, session_hash = NULL, session_expires_at = NULL
     WHERE tenant_id = o.tenant_id AND visit_id = o.source_id;
    v_clinic := coalesce(nullif(btrim(public.followup_setting(o.tenant_id, 'SET-1', clock_timestamp()) ->> 'nama'), ''),
                         (SELECT t.legal_name FROM public.tenants t WHERE t.id = o.tenant_id));
    -- "perawatan Anda": the patient's name, the clinic and branch, the path — never a treatment (PRIV-15)
    RETURN ARRAY[v_name, v_clinic || ' – ' || v_branch, '/aftercare/' || v_token];
  END IF;
  SELECT t.param_count INTO v_fields FROM public.wa_templates t WHERE t.tenant_id = o.tenant_id AND t.id = o.template_id;
  RETURN CASE WHEN v_fields >= 2 THEN ARRAY[v_name, v_branch] ELSE ARRAY[v_branch] END;
END
$$;--> statement-breakpoint
-- ── The daily scan (from 0194) ───────────────────────────────────────────────────────────────────────────────────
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
      FOR c IN SELECT d.id, d.branch_id, d.patient_id, b.timezone, (d.handed_at AT TIME ZONE b.timezone)::date + floor(r.days * d.quantity)::integer AS run_out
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
        CONTINUE WHEN v_today <> c.run_out - v_k;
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

-- The delivery log (from 0193) also filters the review requests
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
  IF p_scenario IS NOT NULL AND p_scenario NOT IN ('pengingat','aftercare','kepuasan','rencana','belum_jadwal','isi_ulang','ulang_tahun','ulasan')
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
-- ── The inbox ────────────────────────────────────────────────────────────────────────────────────────────────────
-- A single template (from 0193): the gate, then one neutral refusal (no patient, no consent, under 18, a stop, a number that is not the patient's), then the hours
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

-- Matching (from 0105): a patient whose recorded numbers do not include this chat's number needs a reason; the log keeps it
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

-- The thread (from 0105): whether a promo may go to this chat, and since when the person asked to stop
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
      'patient_id', c.patient_id, 'assignee_staff_id', c.assignee_staff_id, 'state', c.state, 'labels', to_jsonb(c.labels), 'stop_requested_at', c.stop_requested_at,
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
      FROM public.wa_templates t WHERE t.tenant_id = c.tenant_id AND t.waba_id = c.waba_id AND t.status = 'approved'), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- ── Segments and marketing's contact list (from 0115, 0067): the same predicate ──────────────────────────────────
CREATE OR REPLACE FUNCTION public.campaign_members(p_tenant uuid, p_rules jsonb, p_today date) RETURNS SETOF uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT pt.id FROM public.patients pt
   WHERE pt.tenant_id = p_tenant
     AND public.patient_canonical(p_tenant, pt.id) = pt.id
     AND public.promo_allowed(p_tenant, pt.id)
     AND (NOT p_rules ? 'branch_id' OR pt.registered_branch_id = (p_rules ->> 'branch_id')::uuid)
     AND (NOT p_rules ? 'birthday_month' OR extract(month FROM pt.birth_date) = (p_rules ->> 'birthday_month')::integer)
     AND (NOT p_rules ? 'sex' OR pt.sex = p_rules ->> 'sex')
     AND (NOT p_rules ? 'age_min' OR extract(year FROM age(p_today, pt.birth_date)) >= (p_rules ->> 'age_min')::integer)
     AND (NOT p_rules ? 'age_max' OR extract(year FROM age(p_today, pt.birth_date)) <= (p_rules ->> 'age_max')::integer)
     AND (NOT p_rules ? 'visit_within_days' OR EXISTS (
            SELECT 1 FROM public.visits v WHERE v.tenant_id = p_tenant AND v.patient_id = ANY (public.patient_cluster(p_tenant, pt.id))
               AND v.checked_in_at >= (p_today - (p_rules ->> 'visit_within_days')::integer)::timestamp AT TIME ZONE 'Asia/Jakarta'))
     AND (NOT p_rules ? 'no_visit_within_days' OR NOT EXISTS (
            SELECT 1 FROM public.visits v WHERE v.tenant_id = p_tenant AND v.patient_id = ANY (public.patient_cluster(p_tenant, pt.id))
               AND v.checked_in_at >= (p_today - (p_rules ->> 'no_visit_within_days')::integer)::timestamp AT TIME ZONE 'Asia/Jakarta'))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.marketing_contacts() RETURNS TABLE (patient_id uuid, full_name text, phone text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role <> 'marketing' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: marketing contacts are for the marketing role' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT p.id, p.full_name, cp.value
      FROM public.patients p
      LEFT JOIN public.contact_points cp ON cp.tenant_id = p.tenant_id AND cp.patient_id = p.id AND cp.kind = 'phone' AND cp.is_primary
     WHERE p.tenant_id = a.tenant_id AND NOT public.patient_is_merged(p.tenant_id, p.id) -- T-042: the survivor, with consents of the cluster
       AND public.promo_allowed(p.tenant_id, p.id)
     ORDER BY p.full_name, p.id;
END
$$;--> statement-breakpoint
-- ── Consent (from 0067): no marketing consent under 18; at 18 the patient's own consent replaces the old one ─────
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
  IF p_purpose = 'marketing_wa' THEN
    -- rule 191: promos never go to a patient under 18, whoever agreed. A consent given before the 18th birthday ends when the patient agrees in person.
    SELECT birth_date INTO v_birth FROM public.patients WHERE tenant_id = a.tenant_id AND id = p_patient;
    IF extract(year FROM age((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date, v_birth)) < 18 THEN
      RETURN jsonb_build_object('ok', false, 'code', 'under_age');
    END IF;
    FOR k IN SELECT * FROM public.consents x WHERE x.tenant_id = a.tenant_id AND x.patient_id = ANY (public.patient_cluster(a.tenant_id, p_patient)) AND x.purpose = p_purpose
                AND x.withdrawn_at IS NULL AND extract(year FROM age((x.granted_at AT TIME ZONE 'Asia/Jakarta')::date, v_birth)) < 18 ORDER BY x.id FOR UPDATE LOOP
      UPDATE public.consents SET withdrawn_at = clock_timestamp(), withdrawn_by = a.staff_id, withdrawn_as = a.role, withdraw_channel = p_channel,
             withdraw_reason = 'Diganti persetujuan pasien sendiri setelah berusia 18 tahun' WHERE tenant_id = k.tenant_id AND id = k.id;
      INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
      VALUES (a.branch_id, 'ConsentRecorded', 'consent', k.id, jsonb_build_object('consent_id', k.id, 'patient_id', k.patient_id,
              'consent_text_id', k.consent_text_id, 'purpose', k.purpose, 'change', 'withdrawn'));
    END LOOP;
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
-- ── Survey (from 0113): the score no longer decides who is asked for a review (rule 189); old rows keep their value ──
CREATE OR REPLACE FUNCTION public.survey_record(p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
  s public.surveys;
  v_score integer;
  v_id uuid;
  v_patient uuid;
  v_mgr uuid;
  v_fu uuid;
  v_now timestamptz;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.tenant_actor_lock() x;
  IF a.role NOT IN ('owner','central_cs','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not record surveys' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('care_message') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED' USING ERRCODE = '42501';
  END IF;
  -- visit_id must be a UUID string (review r1 P2: a malformed id answers ERR_INVALID_INPUT, never a raw cast error)
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'visit_id' - 'score' <> '{}'::jsonb OR jsonb_typeof(p -> 'score') IS DISTINCT FROM 'number'
     OR (p ->> 'score') !~ '^[1-5]$' OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$'
     OR jsonb_typeof(p -> 'visit_id') IS DISTINCT FROM 'string'
     OR (p ->> 'visit_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: survey' USING ERRCODE = '22023';
  END IF;
  v_score := (p ->> 'score')::integer;
  SELECT * INTO s FROM public.surveys x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF s.id IS NOT NULL THEN
    -- a replay answers the first survey only to a caller who may still record on that survey's branch (review r1 P1): the same
    -- not-found as for a visit outside the caller's branches, so the replay never confirms a survey the caller cannot see
    IF a.role = 'manager' AND NOT public.app_branch_allowed(s.branch_id) OR a.branch_id IS NOT NULL AND s.branch_id <> a.branch_id THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
    END IF;
    RETURN s.id;  -- replay of the same key
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'visit_id')::uuid;
  IF v.id IS NULL OR a.role = 'manager' AND NOT public.app_branch_allowed(v.branch_id) OR a.branch_id IS NOT NULL AND v.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  IF v.closed_at IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_open' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.surveys x WHERE x.tenant_id = a.tenant_id AND x.visit_id = v.id) THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: visit_surveyed' USING ERRCODE = '23505';
  END IF;
  v_now := clock_timestamp();
  v_patient := public.patient_canonical(a.tenant_id, v.patient_id);
  v_id := public.uuid_generate_v7();
  IF v_score <= 2 THEN
    -- the visit branch's first active manager (by staff id); unassigned when none (the branch manager still reads and works it)
    SELECT sb.staff_id INTO v_mgr FROM public.staff_branches sb
      JOIN public.staff st ON st.tenant_id = sb.tenant_id AND st.id = sb.staff_id
      JOIN public.memberships m ON m.tenant_id = st.tenant_id AND m.id = st.membership_id
     WHERE sb.tenant_id = a.tenant_id AND sb.branch_id = v.branch_id AND sb.role = 'manager'
       AND m.effective_from <= v_now AND (m.effective_to IS NULL OR m.effective_to > v_now)
     ORDER BY sb.staff_id LIMIT 1;
    PERFORM public.followup_create(a.tenant_id, v.branch_id, v_patient, 'survey_low', 'survey', v_id, 'low', 'cs', v_mgr,
                                   public.followup_branch_today(a.tenant_id, v.branch_id, v_now), v_now);
    SELECT f.id INTO v_fu FROM public.followups f
     WHERE f.tenant_id = a.tenant_id AND f.rule_code = 'survey_low' AND f.source_id = v_id AND f.step = 'low';
  END IF;
  INSERT INTO public.surveys (id, tenant_id, branch_id, visit_id, patient_id, score, review_eligible, followup_id, command_key,
                              recorded_by, recorded_as, recorded_at)
  VALUES (v_id, a.tenant_id, v.branch_id, v.id, v_patient, v_score, false, v_fu, p_key, a.staff_id, a.role, v_now);
  PERFORM public.audit_append('settings_change', 'survey', v_id, 'success', 'survey_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- ── The guardian's document (from 0133, 0067): which paper was seen, never its number ─────────────────────────────
CREATE OR REPLACE FUNCTION public.patient_register(p jsonb, p_identity_enc text, p_identity_bidx text, p_decision text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  f jsonb := coalesce(p, '{}'::jsonb);
  v_branch uuid;
  v_tz text;
  v_today date;
  v_birth date;
  v_type text := f ->> 'identity_type';
  v_phone text;
  v_minor boolean;
  v_guardian jsonb := f -> 'guardian';
  v_gphone text;
  v_ids uuid[];
  v_seq bigint;
  v_id uuid := public.uuid_generate_v7();
  v_mrn text;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not register patients' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('new_booking') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant does not take new patients now' USING ERRCODE = '42501';
  END IF;
  -- T-120 ARCH-10 >>
  PERFORM public.real_patient_gate_assert(a.tenant_id);
  -- T-120 ARCH-10 <<
  IF jsonb_typeof(f) <> 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: fields must be an object' USING ERRCODE = '22023';
  END IF;
  -- The registration branch: the active one, else the chosen one (central CS on Semua Cabang).
  IF NULLIF(f ->> 'branch_id', '') IS NOT NULL AND f ->> 'branch_id' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  v_branch := coalesce(a.branch_id, NULLIF(f ->> 'branch_id', '')::uuid);
  IF a.branch_id IS NOT NULL AND NULLIF(f ->> 'branch_id', '') IS NOT NULL AND (f ->> 'branch_id')::uuid <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: registration for another branch' USING ERRCODE = '42501';
  END IF;
  SELECT timezone INTO v_tz FROM public.branches WHERE tenant_id = a.tenant_id AND id = v_branch;
  IF v_branch IS NULL OR v_tz IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := (clock_timestamp() AT TIME ZONE v_tz)::date;
  BEGIN
    v_birth := (f ->> 'birth_date')::date;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: birth date' USING ERRCODE = '22023';
  END;
  IF v_birth IS NULL OR v_birth < date '1900-01-01' OR v_birth > v_today THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: birth date' USING ERRCODE = '22023';
  END IF;
  v_minor := v_birth > (v_today - interval '18 years')::date;
  v_phone := public.patient_phone_norm(f ->> 'phone');
  IF v_phone IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: phone' USING ERRCODE = '22023';
  END IF;
  -- Identity: encrypted value and index for nik/passport/kitas; none for a newborn (table checks too).
  IF v_type IN ('nik','passport','kitas') THEN
    IF p_identity_enc IS NULL OR p_identity_bidx IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: identity number required' USING ERRCODE = '22023';
    END IF;
  ELSIF v_type = 'newborn_via_guardian' THEN
    IF p_identity_enc IS NOT NULL OR p_identity_bidx IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: a newborn has no identity number' USING ERRCODE = '22023';
    END IF;
  ELSE
    RAISE EXCEPTION 'ERR_INVALID_INPUT: identity type' USING ERRCODE = '22023';
  END IF;
  -- A guardian for a minor and a newborn (UU 35/2014; plan r1 open point 5); optional otherwise.
  IF (v_minor OR v_type = 'newborn_via_guardian') AND (v_guardian IS NULL OR jsonb_typeof(v_guardian) <> 'object') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: guardian_required' USING ERRCODE = '22023';
  END IF;
  IF v_guardian IS NOT NULL AND jsonb_typeof(v_guardian) = 'object' THEN
    v_gphone := CASE WHEN NULLIF(v_guardian ->> 'phone', '') IS NULL THEN NULL ELSE public.patient_phone_norm(v_guardian ->> 'phone') END;
    IF NULLIF(v_guardian ->> 'phone', '') IS NOT NULL AND v_gphone IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: guardian phone' USING ERRCODE = '22023';
    END IF;
    IF NULLIF(v_guardian ->> 'document', '') NOT IN ('ktp','kartu_keluarga','akta_lahir','penetapan_wali') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: guardian document' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF p_decision IS NOT NULL AND p_decision <> 'new' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision' USING ERRCODE = '22023';
  END IF;
  -- Review r1 P3-3: the remaining required fields are checked before any duplicate pause, so a pause is
  -- never followed by a refusal of fields the user already entered.
  IF f ->> 'sex' IS DISTINCT FROM 'female' AND f ->> 'sex' IS DISTINCT FROM 'male'
     OR coalesce(f ->> 'religion', '') NOT IN ('islam','kristen','katolik','hindu','buddha','konghucu','lainnya')
     OR coalesce(f ->> 'education', '') NOT IN ('tidak_sekolah','sd','smp','sma','diploma','s1','s2','s3','lainnya')
     OR coalesce(f ->> 'marital_status', '') NOT IN ('belum_kawin','kawin','cerai_hidup','cerai_mati')
     OR length(btrim(coalesce(f ->> 'occupation', ''))) NOT BETWEEN 2 AND 80
     OR length(btrim(coalesce(f ->> 'full_name', ''))) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: required_fields' USING ERRCODE = '22023';
  END IF;
  -- The same identity in the tenant: never a second record (PR-5); offer the existing one.
  IF p_identity_bidx IS NOT NULL THEN
    SELECT array_agg(id) INTO v_ids FROM public.patients WHERE tenant_id = a.tenant_id AND identity_bidx = p_identity_bidx;
    IF v_ids IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'code', 'duplicate_identity', 'matches', public.patient_match_rows(a.tenant_id, v_ids));
    END IF;
  END IF;
  -- The same phone, or the same name and birth date: an explicit decision (UX-4, no auto-merge).
  IF p_decision IS DISTINCT FROM 'new' THEN
    SELECT array_agg(id) INTO v_ids FROM (
      SELECT p.id FROM public.patients p
       WHERE p.tenant_id = a.tenant_id
         AND (EXISTS (SELECT 1 FROM public.contact_points c WHERE c.tenant_id = p.tenant_id AND c.patient_id = p.id AND c.kind = 'phone' AND c.value = v_phone)
              OR (lower(btrim(p.full_name)) = lower(btrim(f ->> 'full_name')) AND p.birth_date = v_birth))
       ORDER BY p.full_name, p.mrn LIMIT 20) m;
    IF v_ids IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'code', 'duplicate_decision_required', 'matches', public.patient_match_rows(a.tenant_id, v_ids));
    END IF;
  END IF;
  -- The MRN, gap-free per tenant, taken after every check (19:340).
  INSERT INTO public.patient_mrn_counters (tenant_id, last_seq) VALUES (a.tenant_id, 1)
    ON CONFLICT (tenant_id) DO UPDATE SET last_seq = public.patient_mrn_counters.last_seq + 1
    RETURNING last_seq INTO v_seq;
  v_mrn := 'RM-' || lpad(v_seq::text, 6, '0');
  BEGIN
    INSERT INTO public.patients (id, tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, no_identity_reason,
        religion, occupation, education, marital_status, address, registered_branch_id, created_by, created_as)
    VALUES (v_id, a.tenant_id, v_mrn, btrim(f ->> 'full_name'), v_birth, f ->> 'sex', v_type, p_identity_enc, p_identity_bidx,
        NULLIF(btrim(f ->> 'no_identity_reason'), ''), f ->> 'religion', btrim(f ->> 'occupation'), f ->> 'education', f ->> 'marital_status',
        NULLIF(btrim(f ->> 'address'), ''), v_branch, a.staff_id, a.role);
    INSERT INTO public.contact_points (tenant_id, patient_id, kind, value, is_primary) VALUES (a.tenant_id, v_id, 'phone', v_phone, true);
    IF v_guardian IS NOT NULL AND jsonb_typeof(v_guardian) = 'object' THEN
      INSERT INTO public.guardians (tenant_id, patient_id, guardian_name, relation, phone, guardian_patient_id, document_seen)
      VALUES (a.tenant_id, v_id, btrim(v_guardian ->> 'name'), v_guardian ->> 'relation', v_gphone, NULLIF(v_guardian ->> 'patient_id', '')::uuid, NULLIF(v_guardian ->> 'document', ''));
    END IF;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the identity was registered meanwhile' USING ERRCODE = '23505';
    WHEN check_violation OR not_null_violation OR foreign_key_violation OR invalid_text_representation THEN
      -- The message names the constraint only (never a value: SQLERRM of a check can quote one).
      DECLARE v_c text;
      BEGIN
        GET STACKED DIAGNOSTICS v_c = CONSTRAINT_NAME;
        RAISE EXCEPTION 'ERR_INVALID_INPUT: %', coalesce(NULLIF(v_c, ''), 'invalid value') USING ERRCODE = '22023';
      END;
  END;
  PERFORM public.audit_append('settings_change', 'patient', v_id, 'success', 'patient_registered');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v_branch, 'PatientRegistered', 'patient', v_id, jsonb_build_object('patient_id', v_id, 'branch_id', v_branch));
  RETURN jsonb_build_object('ok', true, 'patient_id', v_id, 'mrn', v_mrn);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  r jsonb;
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','facility_head','records_officer','fo_cashier','central_cs','bc','doctor','nurse','therapist','pharmacist','finance']) THEN
    PERFORM public.audit_append('access_denied', 'patient', p_id, 'denied', 'role_forbidden');
    RETURN NULL;
  END IF;
  v_id := public.patient_canonical(a.tenant_id, p_id); -- T-042: a merged duplicate opens its survivor
  SELECT jsonb_build_object('id', p.id, 'merged_into', CASE WHEN v_id <> p_id THEN v_id END, 'mrn', p.mrn, 'full_name', p.full_name, 'birth_date', p.birth_date, 'sex', p.sex,
                            'identity_type', p.identity_type, 'religion', p.religion, 'occupation', p.occupation, 'education', p.education,
                            'marital_status', p.marital_status, 'address', p.address, 'registered_branch_id', p.registered_branch_id,
                            'created_at', p.created_at,
                            'phone', (SELECT c.value FROM public.contact_points c WHERE c.tenant_id = p.tenant_id AND c.patient_id = p.id AND c.kind = 'phone' AND c.is_primary),
                            'guardians', coalesce((SELECT jsonb_agg(jsonb_build_object('name', g.guardian_name, 'relation', g.relation, 'phone', g.phone, 'document', g.document_seen) ORDER BY g.created_at)
                                                    FROM public.guardians g WHERE g.tenant_id = p.tenant_id AND g.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id))), '[]'::jsonb))
    INTO r FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = v_id;
  IF r IS NULL THEN
    PERFORM public.audit_append('access_denied', 'patient', p_id, 'denied', 'patient_not_found');
  END IF;
  RETURN r;
END
$$;
