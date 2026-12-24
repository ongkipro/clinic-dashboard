-- 0263_meta_stop_promo_names: c-base-2
-- 1. The stop button of WhatsApp itself (webhook field user_preferences) withdraws the promo consent like BERHENTI does (rule 186); switching it on
--    again there gives nothing back. The receipt keeps no number and no payload.
-- 2. Lead, survey and automation log show Marketing a name only while a promo may go to the person (promo_allowed, 0243), like the other readers.
-- 3. clinic_operator loses SELECT on the tables of support class 'never': row security let no row through already, the grant said otherwise.
ALTER TABLE "meta_webhook_receipts" DROP CONSTRAINT "meta_webhook_receipts_check";--> statement-breakpoint
ALTER TABLE "meta_webhook_receipts" ADD CONSTRAINT "meta_webhook_receipts_check" CHECK (length("meta_webhook_receipts"."provider_event_id") between 1 and 200 and "meta_webhook_receipts"."body_sha256" ~ '^[0-9a-f]{64}$'
      and "meta_webhook_receipts"."state" in ('received','processed','held_out_of_order','duplicate','rejected_signature','dropped_unknown_route','refused_event') and "meta_webhook_receipts"."kind" in ('message','status','preference','unknown')
      and ("meta_webhook_receipts"."signature_ok" or "meta_webhook_receipts"."state" = 'rejected_signature')
      and (("meta_webhook_receipts"."raw_payload_enc" is null) = ("meta_webhook_receipts"."payload_dek_ref" is null))
      and ("meta_webhook_receipts"."raw_payload_enc" is null or ("meta_webhook_receipts"."tenant_id" is not null and "meta_webhook_receipts"."raw_payload_enc" ~ '^v1\.[1-9][0-9]{0,8}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' and "meta_webhook_receipts"."payload_dek_ref" ~ '^dek:v[1-9][0-9]{0,8}$'))
      and ("meta_webhook_receipts"."state" not in ('rejected_signature','dropped_unknown_route','refused_event') or "meta_webhook_receipts"."raw_payload_enc" is null)
      and ("meta_webhook_receipts"."observed_status" is null or "meta_webhook_receipts"."observed_status" in ('sent','delivered','read','failed'))
      and ("meta_webhook_receipts"."error_code" is null or "meta_webhook_receipts"."error_code" ~ '^[a-z][a-z_]{1,60}$'));--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_stop_apply_as(p_tenant uuid, p_branch uuid, p_patients uuid[], p_at timestamp with time zone, p_reason text)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  k public.consents;
  v_now timestamptz := clock_timestamp();
  v_n integer := 0;
BEGIN
  FOR k IN SELECT x.* FROM public.consents x WHERE x.tenant_id = p_tenant AND x.purpose = 'marketing_wa' AND x.withdrawn_at IS NULL AND x.granted_at <= p_at
             AND x.patient_id = ANY (p_patients)
           ORDER BY x.id FOR UPDATE LOOP
    UPDATE public.consents SET withdrawn_at = v_now, withdraw_channel = 'whatsapp', withdraw_reason = p_reason
     WHERE tenant_id = k.tenant_id AND id = k.id;
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
    VALUES (k.tenant_id, p_branch, 'ConsentRecorded', 'consent', k.id, NULL, NULL, v_now,
            jsonb_build_object('consent_id', k.id, 'patient_id', k.patient_id, 'consent_text_id', k.consent_text_id, 'purpose', k.purpose, 'change', 'withdrawn'));
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_stop_apply_as(uuid, uuid, uuid[], timestamptz, text) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_stop_apply(p_tenant uuid, p_branch uuid, p_patients uuid[], p_at timestamp with time zone)
 RETURNS integer
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT public.promo_stop_apply_as(p_tenant, p_branch, p_patients, p_at, 'Pasien menulis BERHENTI atau STOP di WhatsApp')
$function$;
--> statement-breakpoint
CREATE FUNCTION public.promo_preference_handle(p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  rt record;
  v_now timestamptz;
  v_at timestamptz;
  v_wa text := p ->> 'contact_wa_id';
  v_event text := p ->> 'provider_event_id';
  v_ids uuid[];
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the webhook path is unbound' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'provider_event_id' - 'phone_number_id' - 'body_sha256' - 'contact_wa_id' - 'value' - 'at' <> '{}'::jsonb
     OR coalesce(v_event, '') !~ '^pref:[0-9a-f]{64}$' OR coalesce(v_wa, '') !~ '^[1-9][0-9]{7,14}$' OR coalesce(p ->> 'value', '') NOT IN ('stop','resume')
     OR p ->> 'at' IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: preference' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO rt FROM public.waba_route_resolve(p ->> 'phone_number_id');
  IF rt.tenant_id IS NULL THEN
    RETURN public.meta_webhook_drop(jsonb_build_object('state', 'dropped_unknown_route', 'provider_event_id', v_event, 'kind', 'preference',
      'phone_number_id', p ->> 'phone_number_id', 'body_sha256', p ->> 'body_sha256', 'error_code', 'unknown_route'));
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || rt.tenant_id::text, 0));
  v_now := clock_timestamp();
  IF EXISTS (SELECT 1 FROM public.meta_webhook_receipts r WHERE r.provider_event_id = v_event AND r.kind = 'preference' AND r.signature_ok AND r.state = 'processed') THEN
    INSERT INTO public.meta_webhook_receipts (provider_event_id, kind, phone_number_id, tenant_id, signature_ok, state, body_sha256)
    VALUES (v_event, 'preference', p ->> 'phone_number_id', rt.tenant_id, true, 'duplicate', p ->> 'body_sha256');
    RETURN 'duplicate';
  END IF;
  INSERT INTO public.meta_webhook_receipts (provider_event_id, kind, phone_number_id, tenant_id, signature_ok, state, body_sha256, processed_at)
  VALUES (v_event, 'preference', p ->> 'phone_number_id', rt.tenant_id, true, 'processed', p ->> 'body_sha256', v_now);
  -- resume only lets Meta deliver again; the consent of the clinic is asked by the clinic (UU PDP: explicit), so nothing else is written
  IF p ->> 'value' = 'resume' THEN
    RETURN 'processed';
  END IF;
  -- as in promo_stop_handle: the end of that second, never later than now; a consent given after it stays
  v_at := least(date_trunc('second', (p ->> 'at')::timestamptz) + interval '1 second', v_now);
  UPDATE public.conversations SET stop_requested_at = greatest(stop_requested_at, v_at), updated_at = v_now
   WHERE tenant_id = rt.tenant_id AND contact_wa_id = v_wa;
  SELECT coalesce(array_agg(DISTINCT u.id), '{}') INTO v_ids
    FROM (SELECT c.patient_id AS p FROM public.conversations c WHERE c.tenant_id = rt.tenant_id AND c.contact_wa_id = v_wa AND c.patient_id IS NOT NULL
          UNION SELECT cp.patient_id FROM public.contact_points cp WHERE cp.tenant_id = rt.tenant_id AND cp.kind = 'phone' AND cp.value = '+' || v_wa) w
    CROSS JOIN LATERAL unnest(public.patient_cluster(rt.tenant_id, public.patient_canonical(rt.tenant_id, w.p))) u(id);
  PERFORM public.promo_stop_apply_as(rt.tenant_id, rt.branch_id, v_ids, v_at, 'Pasien mematikan pesan promosi di WhatsApp');
  RETURN 'processed';
EXCEPTION WHEN check_violation OR invalid_datetime_format OR datetime_field_overflow THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: preference' USING ERRCODE = '22023';
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_preference_handle(jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.promo_preference_handle(jsonb) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.lead_json(l leads, p_role text, p_now timestamp with time zone, p_sla integer, p_full boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH p AS (
    SELECT public.patient_canonical(l.tenant_id, l.patient_id) AS canon),
  k AS (
    SELECT p.canon, CASE WHEN p.canon IS NOT NULL THEN public.patient_cluster(l.tenant_id, p.canon) ELSE '{}'::uuid[] END AS cluster FROM p),
  m AS (
    SELECT k.canon, k.cluster, (k.canon IS NOT NULL AND public.promo_allowed(l.tenant_id, k.canon)) AS consent FROM k),
  v AS (
    SELECT m.*, (p_role IN ('central_cs','bc','manager','owner') OR p_role = 'marketing' AND m.consent) AS identity FROM m)
  SELECT jsonb_build_object(
    'id', l.id, 'branch_id', l.branch_id, 'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = l.tenant_id AND b.id = l.branch_id),
    'source', l.source, 'campaign_id', l.campaign_id,
    'campaign_name', (SELECT c.name FROM public.campaigns c WHERE c.tenant_id = l.tenant_id AND c.id = l.campaign_id),
    'conversation_id', CASE WHEN p_role IN ('central_cs','bc','manager','owner') THEN l.conversation_id END,
    'patient_id', CASE WHEN v.identity OR p_role = 'auditor' THEN v.canon END,
    'patient_name', CASE WHEN v.identity THEN (SELECT pt.full_name FROM public.patients pt WHERE pt.tenant_id = l.tenant_id AND pt.id = v.canon) END,
    'patient_mrn', CASE WHEN v.identity THEN (SELECT pt.mrn FROM public.patients pt WHERE pt.tenant_id = l.tenant_id AND pt.id = v.canon)
                        WHEN p_role = 'auditor' THEN (SELECT '***' || right(pt.mrn, 3) FROM public.patients pt WHERE pt.tenant_id = l.tenant_id AND pt.id = v.canon) END,
    'contact_name_enc', CASE WHEN v.identity THEN coalesce(l.contact_name_enc,
        (SELECT cv.contact_name_enc FROM public.conversations cv WHERE cv.tenant_id = l.tenant_id AND cv.id = l.conversation_id)) END,
    'contact_name_source', CASE WHEN v.identity THEN CASE WHEN l.contact_name_enc IS NOT NULL THEN 'lead' WHEN l.conversation_id IS NOT NULL THEN 'conversation' END END,
    'contact_phone', CASE WHEN v.identity THEN coalesce(l.contact_phone,
        (SELECT '+' || cv.contact_wa_id FROM public.conversations cv WHERE cv.tenant_id = l.tenant_id AND cv.id = l.conversation_id)) END,
    'assignee_staff_id', l.assignee_staff_id,
    'assignee_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = l.tenant_id AND s.id = l.assignee_staff_id),
    'stage', l.stage, 'lost_reason', l.lost_reason, 'lost_note', CASE WHEN p_role IN ('central_cs','bc','manager','owner') THEN l.lost_note END,
    'marketing_consent', v.consent, 'consent_masked', NOT v.identity,
    'first_response_at', l.first_response_at, 'contacted_at', l.contacted_at, 'booked_at', l.booked_at, 'arrived_at', l.arrived_at,
    'converted_at', l.converted_at, 'lost_at', l.lost_at, 'created_at', l.created_at,
    'appointment_id', l.appointment_id, 'visit_id', l.visit_id, 'converted_invoice_id', l.converted_invoice_id,
    'sla_minutes', p_sla,
    'response_minutes', CASE WHEN l.first_response_at IS NOT NULL THEN floor(extract(epoch FROM l.first_response_at - l.created_at) / 60)::integer END,
    'sla_overdue', l.first_response_at IS NULL AND l.stage = 'new' AND p_now > l.created_at + make_interval(mins => p_sla))
  || CASE WHEN p_full THEN jsonb_build_object(
       -- readiness for the next step (the facts the definer will check; r1 P2-4: "Belum ada pembayaran untuk konversi")
       'next_appointment_id', CASE WHEN l.stage = 'contacted' AND v.canon IS NOT NULL THEN public.lead_live_appointment(l.tenant_id, v.cluster, l.branch_id, NULL, l.created_at) END,
       'next_visit_id', CASE WHEN l.stage = 'booked' THEN public.lead_checked_in_visit(l.tenant_id, v.cluster, l.branch_id, NULL, l.appointment_id, l.created_at) END,
       'next_invoice_id', CASE WHEN l.stage = 'arrived' THEN public.lead_paid_invoice(l.tenant_id, v.cluster, l.visit_id, NULL, l.created_at) END,
       'events', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', e.kind, 'from_stage', e.from_stage, 'to_stage', e.to_stage, 'reason', e.reason,
           'actor_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.actor_id), 'at', e.created_at) ORDER BY e.created_at, e.id)
         FROM public.lead_events e WHERE e.tenant_id = l.tenant_id AND e.lead_id = l.id), '[]'::jsonb))
     ELSE '{}'::jsonb END
  FROM v
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.survey_list(p_branch uuid DEFAULT NULL::uuid, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.tenant_actor_lock() x;
  IF a.role NOT IN ('owner','central_cs','manager','marketing','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read surveys' USING ERRCODE = '42501';
  END IF;
  IF p_from IS NOT NULL AND p_to IS NOT NULL AND (p_to < p_from OR p_to - p_from > 366) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: range' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'rows', coalesce((
    SELECT jsonb_agg(r ORDER BY r ->> 'recorded_at' DESC, r ->> 'id' DESC) FROM (
      SELECT jsonb_build_object('id', s.id, 'branch_id', s.branch_id,
               'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = s.tenant_id AND b.id = s.branch_id),
               'day', public.followup_branch_today(s.tenant_id, s.branch_id, s.recorded_at), 'score', s.score,
               'review_eligible', s.review_eligible,
               'followup_state', (SELECT f.state FROM public.followups f WHERE f.tenant_id = s.tenant_id AND f.id = s.followup_id),
               'consent_masked', NOT v.identity AND a.role = 'marketing',
               'patient_name', CASE WHEN v.identity THEN pt.full_name END,
               'patient_mrn', CASE WHEN v.identity THEN pt.mrn WHEN a.role = 'auditor' THEN '***' || right(pt.mrn, 3) END,
               'recorded_at', s.recorded_at) AS r
        FROM public.surveys s
        JOIN public.patients pt ON pt.tenant_id = s.tenant_id AND pt.id = s.patient_id
        CROSS JOIN LATERAL (SELECT a.role IN ('owner','central_cs','manager')
                                   OR a.role = 'marketing' AND public.promo_allowed(s.tenant_id, s.patient_id) AS identity) v
       WHERE s.tenant_id = a.tenant_id AND public.surveys_readable(s.tenant_id, s.branch_id)
         AND (a.branch_id IS NULL OR s.branch_id = a.branch_id)
         AND (p_branch IS NULL OR s.branch_id = p_branch)
         AND (p_from IS NULL OR public.followup_branch_today(s.tenant_id, s.branch_id, s.recorded_at) >= p_from)
         AND (p_to IS NULL OR public.followup_branch_today(s.tenant_id, s.branch_id, s.recorded_at) <= p_to)
       ORDER BY s.recorded_at DESC, s.id DESC LIMIT 200) q), '[]'::jsonb));
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.automation_log_list(p_scenario text DEFAULT NULL::text, p_state text DEFAULT 'all'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
                                   OR a.role = 'marketing' AND public.promo_allowed(x.tenant_id, x.patient_id) AS identity) v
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
$function$;
--> statement-breakpoint
REVOKE SELECT ON public.aftercare_notices, public.care_plans, public.clinical_incident_events, public.clinical_incidents, public.clinical_media, public.clinical_requests, public.complaint_events, public.complaint_tasks, public.consents, public.contraindication_reviews, public.conversations, public.dispensing_lines, public.dispensings, public.exam_draft_events, public.examinations, public.face_map_marks, public.intake_facts, public.intake_verifications, public.intakes, public.labels, public.logbook_entries, public.medical_letter_corrections, public.medical_letter_versions, public.medical_letters, public.messages, public.outbound_messages, public.plan_items, public.prescription_items, public.prescriptions, public.procedure_consent_items, public.procedure_consents, public.record_addenda, public.record_copy_requests, public.record_corrections, public.record_versions, public.skin_observations, public.treatment_execution_events, public.treatment_executions FROM clinic_operator;
