-- Privacy: clearing on request, questions for the privacy officer, the copy task and demo applications (GAPS N03, RULES-BUILD P26; lane b-access-2; R3).
-- ACCESS-12 / ACCESS-13: a person who never became a patient asks to be removed. The privacy officer clears the lead and the unlinked chat of
--   that number together: name, number, notes, message contents, media ids and the webhook payloads. Source, stage, dates and counts stay.
--   Whoever is a patient follows the patient rules and is refused here. An open complaint holds it; the officer states that no payment proof
--   or dispute is open. The row of contact_clearings is the report. The guards admit this one change and nothing after it.
-- ACCESS-30: the inbox and the lead page pass a message about data on to the officer.
-- CLINICAL-39: a verified access request becomes a task of one branch; a doctor (after 48 hours the facility head) checks patient and
--   completeness before the officer can record the hand-over. The officer opens no record.
-- ACCESS-14: a demo application is cleared when the applicant asks.
-- ACCESS-30: the clinic's privacy text names WhatsApp and the job title of the person in charge instead of an email address the clinic has no
--   field for; a text that still has the email place shows the WhatsApp number; no publishing without a WhatsApp number.
CREATE TABLE public.contact_clearings (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  branch_id uuid,
  kind text NOT NULL,
  lead_id uuid,
  conversation_id uuid,
  asked_at timestamptz NOT NULL,
  due_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'open',
  checked_method text,
  told_channel text,
  reason_code text,
  lead_count integer NOT NULL DEFAULT 0,
  conversation_count integer NOT NULL DEFAULT 0,
  message_count integer NOT NULL DEFAULT 0,
  receipt_count integer NOT NULL DEFAULT 0,
  phone_mark text,
  created_by uuid NOT NULL,
  created_as text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decided_by uuid,
  decided_as text,
  decided_at timestamptz,
  CONSTRAINT contact_clearings_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT contact_clearings_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT contact_clearings_lead_fk FOREIGN KEY (tenant_id, lead_id) REFERENCES public.leads(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT contact_clearings_conversation_fk FOREIGN KEY (tenant_id, conversation_id) REFERENCES public.conversations(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT contact_clearings_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.staff(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT contact_clearings_decided_by_fk FOREIGN KEY (tenant_id, decided_by) REFERENCES public.staff(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT contact_clearings_check CHECK (
    kind IN ('erase','question') AND state IN ('open','held','cleared','declined','answered') AND num_nonnulls(lead_id, conversation_id) = 1
    AND due_at = asked_at + interval '72 hours' AND asked_at <= created_at
    AND (state = 'open') = (decided_at IS NULL) AND num_nonnulls(decided_by, decided_as, decided_at) IN (0, 3)
    AND (state = 'open' OR told_channel IS NOT NULL) AND (told_channel IS NULL OR told_channel IN ('whatsapp','phone','in_person','letter'))
    AND (kind = 'erase' OR state IN ('open','answered')) AND (state <> 'answered' OR kind = 'question')
    AND (state <> 'cleared' OR checked_method IS NOT NULL) AND (checked_method IS NULL OR checked_method IN ('message_from_number','call_back','in_person'))
    AND (state = 'held') = (reason_code IS NOT NULL AND reason_code IN ('payment','complaint','dispute'))
    AND (state = 'declined') = (reason_code IS NOT NULL AND reason_code IN ('not_owner','withdrawn'))
    AND (phone_mark IS NULL OR state = 'cleared' AND phone_mark ~ '^[A-Za-z0-9_-]{43}$')
    AND lead_count >= 0 AND conversation_count >= 0 AND message_count >= 0 AND receipt_count >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX contact_clearings_lead_open_key ON public.contact_clearings (tenant_id, kind, lead_id) WHERE lead_id IS NOT NULL AND state IN ('open','held');
--> statement-breakpoint
CREATE UNIQUE INDEX contact_clearings_conversation_open_key ON public.contact_clearings (tenant_id, kind, conversation_id) WHERE conversation_id IS NOT NULL AND state IN ('open','held');
--> statement-breakpoint
CREATE INDEX contact_clearings_mark_idx ON public.contact_clearings (tenant_id, phone_mark) WHERE phone_mark IS NOT NULL;
--> statement-breakpoint
ALTER TABLE public.contact_clearings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.contact_clearings FROM PUBLIC;
--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.contact_clearings', 'tenant-shared', 'privacy/contacts', '{owner,admin_pusat}', 'contact_clearing_request, contact_clearing_decide (src/modules/privacy/contacts)', 'the branch of the lead or chat');
--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.contact_clearings', 'never');
--> statement-breakpoint
CREATE FUNCTION public.contact_clearings_guard() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'pg_catalog', 'pg_temp' AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a clearing report is never deleted' USING ERRCODE = '42501';
  END IF;
  IF OLD.state NOT IN ('open','held')
     OR (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.kind, NEW.lead_id, NEW.conversation_id, NEW.asked_at, NEW.due_at, NEW.created_by, NEW.created_as, NEW.created_at)
        IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.kind, OLD.lead_id, OLD.conversation_id, OLD.asked_at, OLD.due_at, OLD.created_by, OLD.created_as, OLD.created_at) THEN
    RAISE EXCEPTION 'a finished clearing report does not change' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER contact_clearings_guard BEFORE UPDATE OR DELETE ON public.contact_clearings FOR EACH ROW EXECUTE FUNCTION public.contact_clearings_guard();
--> statement-breakpoint
CREATE TRIGGER contact_clearings_no_truncate BEFORE TRUNCATE ON public.contact_clearings FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();
--> statement-breakpoint
ALTER TABLE public.contact_clearings ENABLE ALWAYS TRIGGER contact_clearings_guard;
--> statement-breakpoint
ALTER TABLE public.contact_clearings ENABLE ALWAYS TRIGGER contact_clearings_no_truncate;
--> statement-breakpoint
ALTER TABLE public.leads ADD COLUMN clearing_id uuid;
--> statement-breakpoint
ALTER TABLE public.leads ADD CONSTRAINT leads_clearing_fk FOREIGN KEY (tenant_id, clearing_id) REFERENCES public.contact_clearings(tenant_id, id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE public.conversations ADD COLUMN clearing_id uuid;
--> statement-breakpoint
ALTER TABLE public.conversations ADD CONSTRAINT conversations_clearing_fk FOREIGN KEY (tenant_id, clearing_id) REFERENCES public.contact_clearings(tenant_id, id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE public.messages ADD COLUMN clearing_id uuid;
--> statement-breakpoint
ALTER TABLE public.messages ADD CONSTRAINT messages_clearing_fk FOREIGN KEY (tenant_id, clearing_id) REFERENCES public.contact_clearings(tenant_id, id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE public.meta_webhook_receipts ADD COLUMN clearing_id uuid;
--> statement-breakpoint
ALTER TABLE public.meta_webhook_receipts ADD CONSTRAINT meta_webhook_receipts_clearing_fk FOREIGN KEY (tenant_id, clearing_id) REFERENCES public.contact_clearings(tenant_id, id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE public.conversations ALTER COLUMN contact_wa_id DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE public.conversations ADD CONSTRAINT conversations_contact_check CHECK ((contact_wa_id IS NULL) = (clearing_id IS NOT NULL));
--> statement-breakpoint
ALTER TABLE public.leads DROP CONSTRAINT leads_check;
--> statement-breakpoint
ALTER TABLE public.leads ADD CONSTRAINT leads_check CHECK (((command_key ~ '^[A-Za-z0-9_.:-]{8,128}$'::text) AND (stage = ANY (ARRAY['new'::text, 'contacted'::text, 'booked'::text, 'arrived'::text, 'converted'::text, 'lost'::text])) AND (source = ANY (ARRAY['whatsapp'::text, 'walk_in'::text, 'phone'::text, 'instagram'::text, 'tiktok'::text, 'website'::text, 'referral'::text, 'ads'::text, 'other'::text])) AND ((stage <> ALL (ARRAY['contacted'::text, 'booked'::text, 'arrived'::text, 'converted'::text])) OR ((contacted_at IS NOT NULL) AND (first_response_at IS NOT NULL))) AND ((stage <> ALL (ARRAY['booked'::text, 'arrived'::text, 'converted'::text])) OR ((patient_id IS NOT NULL) AND (branch_id IS NOT NULL) AND (appointment_id IS NOT NULL) AND (booked_at IS NOT NULL))) AND ((stage <> ALL (ARRAY['arrived'::text, 'converted'::text])) OR ((visit_id IS NOT NULL) AND (arrived_at IS NOT NULL))) AND ((stage = 'converted'::text) = ((converted_invoice_id IS NOT NULL) AND (converted_at IS NOT NULL))) AND ((stage = 'lost'::text) = ((lost_reason IS NOT NULL) AND (lost_at IS NOT NULL))) AND ((lost_reason IS NULL) OR (lost_reason = ANY (ARRAY['harga'::text, 'jadwal'::text, 'lokasi'::text, 'tidak_merespons'::text, 'memilih_klinik_lain'::text, 'tidak_cocok'::text, 'duplikat'::text, 'lainnya'::text, 'minta_dihapus'::text]))) AND ((lost_reason IS DISTINCT FROM 'lainnya'::text) OR (lost_note IS NOT NULL) OR (clearing_id IS NOT NULL)) AND ((lost_reason IS DISTINCT FROM 'minta_dihapus'::text) OR (clearing_id IS NOT NULL)) AND ((lost_note IS NULL) OR ((length(btrim(lost_note)) >= 3) AND (length(btrim(lost_note)) <= 500))) AND ((assignee_staff_id IS NULL) = (assigned_at IS NULL)) AND ((contact_name_enc IS NULL) = (contact_name_dek_ref IS NULL)) AND ((contact_name_enc IS NULL) OR ((contact_name_enc ~ '^v1\.[1-9][0-9]{0,8}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'::text) AND (contact_name_dek_ref ~ '^dek:v[1-9][0-9]{0,8}$'::text))) AND ((contact_phone IS NULL) OR (contact_phone ~ '^\+[1-9][0-9]{7,14}$'::text)) AND ((conversation_id IS NULL) OR (source = 'whatsapp'::text))));
--> statement-breakpoint
ALTER TABLE public.messages DROP CONSTRAINT messages_check;
--> statement-breakpoint
ALTER TABLE public.messages ADD CONSTRAINT messages_check CHECK (((direction = ANY (ARRAY['in'::text, 'out'::text])) AND (kind = ANY (ARRAY['text'::text, 'template'::text, 'media'::text])) AND (status = ANY (ARRAY['received'::text, 'queued'::text, 'sent'::text, 'delivered'::text, 'read'::text, 'failed'::text])) AND (sent_via = ANY (ARRAY['cloud_api'::text, 'business_app'::text])) AND ((body_enc IS NULL) = (body_dek_ref IS NULL)) AND ((body_enc IS NULL) OR ((body_enc ~ '^v1\.[1-9][0-9]{0,8}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'::text) AND (body_dek_ref ~ '^dek:v[1-9][0-9]{0,8}$'::text))) AND ((kind = 'template'::text) = (template_id IS NOT NULL)) AND ((template_id IS NULL) = (template_category IS NULL)) AND ((clearing_id IS NOT NULL) OR ((kind = 'media'::text) = (media_meta_id IS NOT NULL))) AND ((media_meta_id IS NULL) OR (media_meta_id !~* '^https?://'::text)) AND ((clearing_id IS NOT NULL) OR (kind <> 'text'::text) OR (body_enc IS NOT NULL)) AND ((direction = 'in'::text) = (status = 'received'::text)) AND ((direction = 'out'::text) OR (sent_via = 'cloud_api'::text)) AND ((direction = 'in'::text) OR (sent_via = 'business_app'::text) OR (kind = 'template'::text) OR (author_staff_id IS NOT NULL)) AND ((author_staff_id IS NULL) = (author_as IS NULL)) AND ((status = ANY (ARRAY['received'::text, 'queued'::text, 'failed'::text])) OR (provider_message_id IS NOT NULL)) AND ((command_key IS NULL) OR (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$'::text))));
--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('contact_request_new', 'Permintaan calon pasien tentang datanya', '{owner,admin_pusat}', '{contact_clearing}', false),
  ('record_copy_wanted', 'Salinan rekam medis diminta pasien', '{doctor,records_officer,facility_head}', '{record_copy_task}', false),
  ('record_copy_checked', 'Salinan rekam medis sudah diperiksa, siap diserahkan', '{owner,admin_pusat}', '{data_subject_request}', false);
--> statement-breakpoint
CREATE FUNCTION public.contact_clearing_live(p_tenant uuid, p_clearing uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  SELECT EXISTS (SELECT 1 FROM public.contact_clearings k WHERE k.tenant_id = p_tenant AND k.id = p_clearing AND k.state = 'cleared')
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_clearing_live(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.leads_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'leads are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.stage <> 'new' THEN
      RAISE EXCEPTION 'a lead starts new' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- 0228: the one change that empties a row: contact_clearing_decide, with its report. Nothing changes a cleared row again.
  IF TG_OP = 'UPDATE' AND OLD.clearing_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_cleared' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.clearing_id IS NOT NULL THEN
    IF NOT public.contact_clearing_live(OLD.tenant_id, NEW.clearing_id) OR OLD.patient_id IS NOT NULL OR num_nonnulls(NEW.contact_name_enc, NEW.contact_name_dek_ref, NEW.contact_phone, NEW.lost_note) > 0 OR NEW.stage <> 'lost'
       OR to_jsonb(NEW) - ARRAY['clearing_id','contact_name_enc','contact_name_dek_ref','contact_phone','lost_note','stage','lost_reason','lost_at','updated_at'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['clearing_id','contact_name_enc','contact_name_dek_ref','contact_phone','lost_note','stage','lost_reason','lost_at','updated_at'] THEN
      RAISE EXCEPTION 'a clearing empties the contact and nothing else' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.source, NEW.command_key, NEW.created_by, NEW.created_as, NEW.created_at)
       IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.source, OLD.command_key, OLD.created_by, OLD.created_as, OLD.created_at)
     OR OLD.conversation_id IS NOT NULL AND NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR OLD.branch_id IS NOT NULL AND NEW.branch_id IS NULL
     OR OLD.first_response_at IS NOT NULL AND NEW.first_response_at IS DISTINCT FROM OLD.first_response_at
     OR OLD.stage = 'converted' AND to_jsonb(NEW) - 'updated_at' IS DISTINCT FROM to_jsonb(OLD) - 'updated_at'
     OR NOT public.lead_stage_edge(OLD.stage, NEW.stage) THEN
    RAISE EXCEPTION 'a lead keeps its identity; its stage moves along the pipeline only' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.conversations_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'conversations are never deleted' USING ERRCODE = '42501';
  END IF;
  -- 0228: the one change that empties a row: contact_clearing_decide, with its report. Nothing changes a cleared row again.
  IF TG_OP = 'UPDATE' AND OLD.clearing_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_cleared' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.clearing_id IS NOT NULL THEN
    IF NOT public.contact_clearing_live(OLD.tenant_id, NEW.clearing_id) OR OLD.patient_id IS NOT NULL OR num_nonnulls(NEW.contact_wa_id, NEW.contact_name_enc, NEW.contact_name_dek_ref) > 0 OR NEW.state <> 'closed'
       OR to_jsonb(NEW) - ARRAY['clearing_id','contact_wa_id','contact_name_enc','contact_name_dek_ref','labels','state','closed_at','updated_at'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['clearing_id','contact_wa_id','contact_name_enc','contact_name_dek_ref','labels','state','closed_at','updated_at'] THEN
      RAISE EXCEPTION 'a clearing empties the contact and nothing else' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND ((NEW.id, NEW.tenant_id, NEW.waba_id, NEW.wa_number_id, NEW.contact_wa_id, NEW.created_at)
       IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.waba_id, OLD.wa_number_id, OLD.contact_wa_id, OLD.created_at)
     OR NEW.last_inbound_at < OLD.last_inbound_at OR NEW.last_outbound_at < OLD.last_outbound_at
     OR (OLD.first_response_at IS NOT NULL AND NEW.first_response_at IS DISTINCT FROM OLD.first_response_at)
     OR (OLD.branch_id IS NOT NULL AND NEW.branch_id IS DISTINCT FROM OLD.branch_id AND NEW.branch_id IS NULL)) THEN
    RAISE EXCEPTION 'a conversation keeps its identity; its window and responses never move back' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.messages_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'messages are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM public.conversations c WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.conversation_id AND c.clearing_id IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_cleared' USING ERRCODE = '55000';
  END IF;
  -- 0228: the one change that empties a row: contact_clearing_decide, with its report. Nothing changes a cleared row again.
  IF TG_OP = 'UPDATE' AND OLD.clearing_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_cleared' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.clearing_id IS NOT NULL THEN
    IF NOT public.contact_clearing_live(OLD.tenant_id, NEW.clearing_id) OR num_nonnulls(NEW.body_enc, NEW.body_dek_ref, NEW.media_meta_id) > 0 OR NEW.provider_message_id IS DISTINCT FROM (CASE WHEN OLD.provider_message_id IS NOT NULL THEN 'cleared:' || OLD.id END)
       OR to_jsonb(NEW) - ARRAY['clearing_id','body_enc','body_dek_ref','media_meta_id','media_mime_type','provider_message_id'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['clearing_id','body_enc','body_dek_ref','media_meta_id','media_mime_type','provider_message_id'] THEN
      RAISE EXCEPTION 'a clearing empties the contact and nothing else' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND (
       (to_jsonb(NEW) - 'status' - 'provider_message_id' - 'sent_at' - 'delivered_at' - 'read_at' - 'failed_at')
         IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'provider_message_id' - 'sent_at' - 'delivered_at' - 'read_at' - 'failed_at')
     OR OLD.direction = 'in'
     OR (OLD.provider_message_id IS NOT NULL AND NEW.provider_message_id IS DISTINCT FROM OLD.provider_message_id)
     OR public.message_status_rank(NEW.status) < public.message_status_rank(OLD.status)
     OR (NEW.status = 'failed' AND OLD.status NOT IN ('queued','sent','failed'))
     OR (OLD.status = 'failed' AND NEW.status <> 'failed')) THEN
    RAISE EXCEPTION 'a message keeps its content; its status only advances' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.meta_webhook_receipts_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'webhook receipts are never deleted' USING ERRCODE = '42501';
  END IF;
  -- 0228: the one change that empties a row: contact_clearing_decide, with its report. Nothing changes a cleared row again.
  IF TG_OP = 'UPDATE' AND OLD.clearing_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_cleared' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.clearing_id IS NOT NULL THEN
    IF NOT public.contact_clearing_live(OLD.tenant_id, NEW.clearing_id) OR OLD.state = 'received' OR num_nonnulls(NEW.raw_payload_enc, NEW.payload_dek_ref, NEW.target_message_id) > 0 OR NEW.provider_event_id <> 'cleared:' || OLD.id
       OR to_jsonb(NEW) - ARRAY['clearing_id','raw_payload_enc','payload_dek_ref','target_message_id','provider_event_id'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['clearing_id','raw_payload_enc','payload_dek_ref','target_message_id','provider_event_id'] THEN
      RAISE EXCEPTION 'a clearing empties the contact and nothing else' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'state' - 'processed_at') IS DISTINCT FROM (to_jsonb(OLD) - 'state' - 'processed_at')
     OR NOT (OLD.state IN ('received','held_out_of_order') AND NEW.state = 'processed') THEN
    RAISE EXCEPTION 'a receipt only moves to processed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
--> statement-breakpoint
CREATE FUNCTION public.contact_clearing_scope(p_tenant uuid, p_lead uuid, p_conversation uuid, OUT wa text, OUT leads uuid[], OUT conversations uuid[], OUT blocked text)
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
-- Everything that carries this person's number: the asked lead or chat, and every lead and chat of the same number. `blocked` says why it may
-- not be cleared now: 'patient' (linked to a patient, or the number of a registered patient or guardian), 'complaint' (an open one from the chat),
-- 'processing' (a webhook of the chat still waits for its worker).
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
      OR EXISTS (SELECT 1 FROM public.outbound_messages o WHERE o.tenant_id = p_tenant AND o.conversation_id = ANY (contact_clearing_scope.conversations))
      OR EXISTS (SELECT 1 FROM public.contact_points x WHERE x.tenant_id = p_tenant AND x.value = '+' || wa)
      OR EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = p_tenant AND g.phone = '+' || wa) THEN 'patient'
    WHEN EXISTS (SELECT 1 FROM public.complaint_tasks t JOIN public.messages m ON m.tenant_id = t.tenant_id AND m.id = t.message_id
                  WHERE t.tenant_id = p_tenant AND m.conversation_id = ANY (contact_clearing_scope.conversations) AND t.state <> 'resolved') THEN 'complaint'
    WHEN EXISTS (SELECT 1 FROM public.meta_webhook_receipts r JOIN public.messages m ON m.provider_message_id IN (r.provider_event_id, r.target_message_id)
                  WHERE m.tenant_id = p_tenant AND m.conversation_id = ANY (contact_clearing_scope.conversations) AND r.tenant_id = p_tenant AND r.state = 'received') THEN 'processing' END;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_clearing_scope(uuid, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION public.contact_clearing_request(p_kind text, p_lead uuid, p_conversation uuid, p_asked_at timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
-- Passed on by whoever reads the lead or the chat. One open request per lead or chat and kind: a second press returns the first.
DECLARE
  a record;
  v_branch uuid;
  v_cleared uuid;
  v_id uuid;
  v_now timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','central_cs','manager','fo_cashier','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not pass a data request on' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('data_request') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot record this now' USING ERRCODE = '42501';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('erase','question') OR num_nonnulls(p_lead, p_conversation) <> 1
     OR p_asked_at IS NULL OR NOT isfinite(p_asked_at) OR p_asked_at > v_now OR p_asked_at < v_now - interval '365 days' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: clearing request' USING ERRCODE = '22023';
  END IF;
  IF p_lead IS NOT NULL THEN
    SELECT l.branch_id, l.clearing_id INTO v_branch, v_cleared FROM public.leads l
     WHERE l.tenant_id = a.tenant_id AND l.id = p_lead AND a.role <> 'fo_cashier' AND public.leads_readable(l.tenant_id, l.branch_id, l.assignee_staff_id);
  ELSE
    SELECT c.branch_id, c.clearing_id INTO v_branch, v_cleared FROM public.conversations c
     WHERE c.tenant_id = a.tenant_id AND c.id = p_conversation AND public.inbox_readable(c.tenant_id, c.branch_id);
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: lead or chat not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_cleared IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_cleared' USING ERRCODE = '55000';
  END IF;
  SELECT k.id INTO v_id FROM public.contact_clearings k
   WHERE k.tenant_id = a.tenant_id AND k.kind = p_kind AND k.state IN ('open','held') AND (k.lead_id = p_lead OR k.conversation_id = p_conversation);
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF p_kind = 'erase' AND (public.contact_clearing_scope(a.tenant_id, p_lead, p_conversation)).blocked = 'patient' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_is_patient' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.contact_clearings (tenant_id, branch_id, kind, lead_id, conversation_id, asked_at, due_at, created_by, created_as, created_at)
  VALUES (a.tenant_id, v_branch, p_kind, p_lead, p_conversation, p_asked_at, p_asked_at + interval '72 hours', a.staff_id, a.role, v_now) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'contact_clearing', v_id, 'success', CASE p_kind WHEN 'erase' THEN 'contact_clearing_requested' ELSE 'contact_question_sent' END);
  -- The owner, and every Admin Pusat who carries the data-protection duty.
  INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, subject_kind, subject_id, raised_by)
  SELECT a.tenant_id, 'contact_request_new', x.role, x.staff, 'contact_clearing', v_id, a.staff_id
    FROM (SELECT 'owner' AS role, NULL::uuid AS staff UNION ALL
          SELECT DISTINCT NULL, d.staff_id FROM public.staff_duties d JOIN public.staff_roles r ON r.tenant_id = d.tenant_id AND r.staff_id = d.staff_id AND r.role = 'admin_pusat'
           WHERE d.tenant_id = a.tenant_id AND d.duty = 'data_protection' AND d.ended_at IS NULL) x;
  RETURN v_id;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.contact_clearing_list(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
-- The officer's list (the 200 newest, the open ones first), or one row with what its decision needs. No message content, ever.
DECLARE
  a record := public.privacy_actor(NULL);
  r jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(x.j ORDER BY x.done, CASE WHEN x.done THEN NULL ELSE x.due_at END, x.created_at DESC), '[]'::jsonb) INTO r FROM (
    SELECT k.state NOT IN ('open','held') AS done, k.due_at, k.created_at, jsonb_build_object(
        'id', k.id, 'kind', k.kind, 'state', k.state, 'asked_at', k.asked_at, 'due_at', k.due_at, 'source', CASE WHEN k.lead_id IS NULL THEN 'chat' ELSE 'lead' END,
        'branch_name', b.name, 'created_by', s.display_name, 'decided_by', d.display_name, 'decided_at', k.decided_at, 'reason_code', k.reason_code,
        'checked_method', k.checked_method, 'told_channel', k.told_channel, 'lead_count', k.lead_count, 'conversation_count', k.conversation_count,
        'message_count', k.message_count)
      || CASE WHEN p_id IS NULL THEN '{}'::jsonb ELSE (SELECT jsonb_build_object('lead_id', k.lead_id, 'conversation_id', k.conversation_id, 'phone', '+' || z.wa, 'blocked', z.blocked,
            'now_leads', cardinality(z.leads), 'now_conversations', cardinality(z.conversations),
            'now_messages', (SELECT count(*) FROM public.messages m WHERE m.tenant_id = a.tenant_id AND m.conversation_id = ANY (z.conversations)))
          FROM public.contact_clearing_scope(a.tenant_id, k.lead_id, k.conversation_id) z) END AS j
      FROM public.contact_clearings k
      JOIN public.staff s ON s.tenant_id = k.tenant_id AND s.id = k.created_by
      LEFT JOIN public.staff d ON d.tenant_id = k.tenant_id AND d.id = k.decided_by
      LEFT JOIN public.branches b ON b.tenant_id = k.tenant_id AND b.id = k.branch_id
     WHERE k.tenant_id = a.tenant_id AND (p_id IS NULL OR k.id = p_id)
     ORDER BY 1, k.created_at DESC LIMIT 200) x;
  IF p_id IS NOT NULL AND r = '[]'::jsonb THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: clearing request not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN r;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.contact_clearing_decide(p_id uuid, p jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
DECLARE
  a record := public.privacy_actor('data_request');
  k public.contact_clearings;
  z record;
  l public.leads;
  v_now timestamptz;
  v_state text := p ->> 'state';
  v_events text[];
  v_messages integer := 0;
  v_receipts integer := 0;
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
    PERFORM 1 FROM public.conversations c WHERE c.tenant_id = a.tenant_id AND c.id = k.conversation_id FOR UPDATE;
    SELECT * INTO z FROM public.contact_clearing_scope(a.tenant_id, k.lead_id, k.conversation_id);
    IF z.blocked IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_%', CASE z.blocked WHEN 'patient' THEN 'is_patient' ELSE z.blocked END USING ERRCODE = '55000';
    END IF;
    IF z.wa IS NOT NULL AND NOT p ? 'phone_mark' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: phone_mark' USING ERRCODE = '22023';
    END IF;
    SELECT array_agg(m.provider_message_id), count(*) INTO v_events, v_messages FROM public.messages m
     WHERE m.tenant_id = a.tenant_id AND m.conversation_id = ANY (z.conversations);
    SELECT count(*) INTO v_receipts FROM public.meta_webhook_receipts r
     WHERE r.tenant_id = a.tenant_id AND (r.provider_event_id = ANY (v_events) OR r.target_message_id = ANY (v_events));
    UPDATE public.contact_clearings SET state = 'cleared', checked_method = p ->> 'method', told_channel = p ->> 'told', reason_code = NULL,
        phone_mark = CASE WHEN z.wa IS NOT NULL THEN p ->> 'phone_mark' END, lead_count = cardinality(z.leads), conversation_count = cardinality(z.conversations),
        message_count = v_messages, receipt_count = v_receipts, decided_by = a.staff_id, decided_as = a.role, decided_at = v_now
     WHERE id = k.id;
    UPDATE public.meta_webhook_receipts r SET raw_payload_enc = NULL, payload_dek_ref = NULL, target_message_id = NULL, provider_event_id = 'cleared:' || r.id, clearing_id = k.id
     WHERE r.tenant_id = a.tenant_id AND (r.provider_event_id = ANY (v_events) OR r.target_message_id = ANY (v_events));
    UPDATE public.messages m SET body_enc = NULL, body_dek_ref = NULL, media_meta_id = NULL, media_mime_type = NULL,
        provider_message_id = CASE WHEN m.provider_message_id IS NOT NULL THEN 'cleared:' || m.id END, clearing_id = k.id
     WHERE m.tenant_id = a.tenant_id AND m.conversation_id = ANY (z.conversations);
    FOR l IN SELECT * FROM public.leads x WHERE x.tenant_id = a.tenant_id AND x.id = ANY (z.leads) ORDER BY x.id FOR UPDATE LOOP
      UPDATE public.leads x SET contact_name_enc = NULL, contact_name_dek_ref = NULL, contact_phone = NULL, lost_note = NULL, clearing_id = k.id, updated_at = v_now,
          stage = 'lost', lost_reason = coalesce(x.lost_reason, 'minta_dihapus'), lost_at = coalesce(x.lost_at, v_now)
       WHERE x.id = l.id;
      IF l.stage <> 'lost' THEN
        PERFORM public.lead_logged(a, (SELECT x FROM public.leads x WHERE x.id = l.id), 'stage_changed', l.stage, 'minta_dihapus', v_now);
      END IF;
    END LOOP;
    UPDATE public.conversations c SET contact_wa_id = NULL, contact_name_enc = NULL, contact_name_dek_ref = NULL, labels = '{}', state = 'closed', updated_at = v_now, clearing_id = k.id
     WHERE c.tenant_id = a.tenant_id AND c.id = ANY (z.conversations);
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
END $$;
--> statement-breakpoint
CREATE FUNCTION public.contact_do_not_contact(p_mark text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
-- Asked before a lead is typed in: did the owner of this number ask to be removed? Yes or no, never who or when.
DECLARE
  a record := public.lead_actor();
BEGIN
  RETURN EXISTS (SELECT 1 FROM public.contact_clearings k WHERE k.tenant_id = a.tenant_id AND k.phone_mark = p_mark);
END $$;
--> statement-breakpoint
CREATE TABLE public.record_copy_tasks (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  request_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  sent_by uuid NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  due_at timestamptz NOT NULL,
  copy_request_id uuid,
  approved_by uuid,
  approved_as text,
  approved_at timestamptz,
  CONSTRAINT record_copy_tasks_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT record_copy_tasks_request_key UNIQUE (tenant_id, request_id),
  CONSTRAINT record_copy_tasks_request_fk FOREIGN KEY (tenant_id, request_id) REFERENCES public.data_subject_requests(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT record_copy_tasks_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT record_copy_tasks_patient_fk FOREIGN KEY (tenant_id, patient_id) REFERENCES public.patients(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT record_copy_tasks_sent_by_fk FOREIGN KEY (tenant_id, sent_by) REFERENCES public.staff(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT record_copy_tasks_copy_fk FOREIGN KEY (tenant_id, copy_request_id) REFERENCES public.record_copy_requests(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT record_copy_tasks_approved_by_fk FOREIGN KEY (tenant_id, approved_by) REFERENCES public.staff(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT record_copy_tasks_check CHECK (num_nonnulls(copy_request_id, approved_by, approved_as, approved_at) IN (0, 4) AND (approved_as IS NULL OR approved_as IN ('doctor','facility_head')))
);
--> statement-breakpoint
CREATE INDEX record_copy_tasks_branch_idx ON public.record_copy_tasks (tenant_id, branch_id, approved_at);
--> statement-breakpoint
ALTER TABLE public.record_copy_tasks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON public.record_copy_tasks FROM PUBLIC;
--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.record_copy_tasks', 'tenant-shared', 'privacy/requests', '{}', 'record_copy_task_send, record_copy_task_approve (src/modules/privacy/copy-tasks)', 'the branch that makes the copy');
--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.record_copy_tasks', 'never');
--> statement-breakpoint
CREATE FUNCTION public.record_copy_tasks_guard() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'pg_catalog', 'pg_temp' AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.approved_at IS NOT NULL
     OR to_jsonb(NEW) - ARRAY['copy_request_id','approved_by','approved_as','approved_at'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['copy_request_id','approved_by','approved_as','approved_at'] THEN
    RAISE EXCEPTION 'a copy task is approved once and never deleted' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER record_copy_tasks_guard BEFORE UPDATE OR DELETE ON public.record_copy_tasks FOR EACH ROW EXECUTE FUNCTION public.record_copy_tasks_guard();
--> statement-breakpoint
CREATE TRIGGER record_copy_tasks_no_truncate BEFORE TRUNCATE ON public.record_copy_tasks FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();
--> statement-breakpoint
ALTER TABLE public.record_copy_tasks ENABLE ALWAYS TRIGGER record_copy_tasks_guard;
--> statement-breakpoint
ALTER TABLE public.record_copy_tasks ENABLE ALWAYS TRIGGER record_copy_tasks_no_truncate;
--> statement-breakpoint
CREATE FUNCTION public.record_copy_task_for(p_request uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
-- What the officer sees of the copy: the branches that can make it, or the task and its approval. Nothing of the record.
DECLARE
  a record := public.privacy_actor(NULL);
  r public.data_subject_requests;
BEGIN
  SELECT * INTO r FROM public.data_subject_requests x WHERE x.tenant_id = a.tenant_id AND x.id = p_request;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: not_found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'branches', CASE WHEN r."right" = 'access' AND r.patient_id IS NOT NULL THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name), '[]'::jsonb)
      FROM public.branches b WHERE b.tenant_id = a.tenant_id
       AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = b.tenant_id AND v.branch_id = b.id AND v.patient_id = ANY (public.dsr_subject_cluster(a.tenant_id, r.patient_id)))) ELSE '[]'::jsonb END,
    'task', (SELECT jsonb_build_object('id', t.id, 'branch_name', b.name, 'sent_at', t.sent_at, 'approved_at', t.approved_at, 'copy_request_id', t.copy_request_id,
        'approved_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id = t.approved_by))
      FROM public.record_copy_tasks t JOIN public.branches b ON b.tenant_id = t.tenant_id AND b.id = t.branch_id WHERE t.tenant_id = a.tenant_id AND t.request_id = r.id));
END $$;
--> statement-breakpoint
CREATE FUNCTION public.record_copy_task_send(p_request uuid, p_branch uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
DECLARE
  a record := public.privacy_actor('data_request');
  r public.data_subject_requests := public.dsr_open(a, p_request);
  v_id uuid;
BEGIN
  IF r."right" <> 'access' OR r.patient_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: link_invalid_for_request' USING ERRCODE = '22023';
  END IF;
  IF r.identity_verified_at IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: identity_unverified' USING ERRCODE = '55000';
  END IF;
  SELECT t.id INTO v_id FROM public.record_copy_tasks t WHERE t.tenant_id = a.tenant_id AND t.request_id = r.id;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = p_branch AND v.patient_id = ANY (public.dsr_subject_cluster(a.tenant_id, r.patient_id))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.record_copy_tasks (tenant_id, request_id, branch_id, patient_id, sent_by, due_at)
  VALUES (a.tenant_id, r.id, p_branch, public.patient_canonical(a.tenant_id, r.patient_id), a.staff_id, r.deadline_at) RETURNING id INTO v_id;
  PERFORM public.audit_append('export', 'record_copy_task', v_id, 'success', 'record_copy_task_sent');
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
  SELECT a.tenant_id, 'record_copy_wanted', x, p_branch, 'record_copy_task', v_id, a.staff_id FROM unnest(ARRAY['doctor','records_officer','facility_head']) x;
  RETURN v_id;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.record_copy_task_list() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
-- The tasks of the active branch: the open ones, and those approved in the last 30 days.
DECLARE
  a record := public.record_copy_actor();
  v_now timestamptz := clock_timestamp();
BEGIN
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'patient_id', t.patient_id, 'patient_name', p.full_name, 'mrn', p.mrn, 'sent_at', t.sent_at, 'due_at', t.due_at,
      'approved_at', t.approved_at, 'approved_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id = t.approved_by),
      'copy', CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('id', c.id, 'at', c.requested_at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.requested_by),
              'records', c.record_count) END,
      'may_approve', t.approved_at IS NULL AND c.id IS NOT NULL AND (a.role = 'doctor' OR a.role = 'facility_head' AND v_now >= t.sent_at + interval '48 hours'))
      ORDER BY t.approved_at NULLS FIRST, t.due_at, t.id), '[]'::jsonb)
    FROM public.record_copy_tasks t
    JOIN public.patients p ON p.tenant_id = t.tenant_id AND p.id = t.patient_id
    LEFT JOIN LATERAL (SELECT * FROM public.record_copy_requests q WHERE q.tenant_id = t.tenant_id AND q.branch_id = t.branch_id AND q.record_count > 0
        AND CASE WHEN t.copy_request_id IS NOT NULL THEN q.id = t.copy_request_id
                 ELSE q.requested_at >= t.sent_at AND q.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, t.patient_id))) END
        ORDER BY q.requested_at DESC, q.id DESC LIMIT 1) c ON true
   WHERE t.tenant_id = a.tenant_id AND t.branch_id = a.branch_id AND (t.approved_at IS NULL OR t.approved_at > v_now - interval '30 days'));
END $$;
--> statement-breakpoint
CREATE FUNCTION public.record_copy_task_approve(p_task uuid, p_copy uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
-- The check of CLINICAL-39: the right patient, and complete. Not whether the patient may have it. The newest copy counts.
DECLARE
  a record := public.record_copy_actor();
  t public.record_copy_tasks;
  v_now timestamptz;
BEGIN
  IF a.role = 'records_officer' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a doctor checks the copy' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO t FROM public.record_copy_tasks x WHERE x.tenant_id = a.tenant_id AND x.id = p_task AND x.branch_id = a.branch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: task not found' USING ERRCODE = 'P0002';
  END IF;
  v_now := clock_timestamp();
  IF t.approved_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_approved' USING ERRCODE = '55000';
  END IF;
  IF a.role = 'facility_head' AND v_now < t.sent_at + interval '48 hours' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: doctor_first' USING ERRCODE = '42501';
  END IF;
  IF p_copy IS DISTINCT FROM (SELECT q.id FROM public.record_copy_requests q WHERE q.tenant_id = t.tenant_id AND q.branch_id = t.branch_id AND q.record_count > 0 AND q.requested_at >= t.sent_at
        AND q.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, t.patient_id))) ORDER BY q.requested_at DESC, q.id DESC LIMIT 1) OR p_copy IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: copy_changed' USING ERRCODE = '55000';
  END IF;
  UPDATE public.record_copy_tasks SET copy_request_id = p_copy, approved_by = a.staff_id, approved_as = a.role, approved_at = v_now WHERE id = t.id;
  PERFORM public.audit_append('export', 'record_copy_task', t.id, 'success', 'record_copy_task_approved');
  INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, subject_kind, subject_id, raised_by)
  VALUES (a.tenant_id, 'record_copy_checked', t.sent_by, 'data_subject_request', t.request_id, a.staff_id);
  RETURN t.id;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dsr_confirm_copy_handoff(p_id uuid, p_copy_request uuid, p_artifact_sha256 text, p_channel text, p_handed_off_at timestamp with time zone, p_handoff_ref text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.privacy_actor('data_request');
  r public.data_subject_requests := public.dsr_open(a, p_id);
  v_now timestamptz := clock_timestamp();
  v_cluster uuid[];
  c public.record_copy_requests;
  v_existing public.record_copy_handoffs;
  v_ref text := NULLIF(btrim(coalesce(p_handoff_ref, '')), '');
  v_id uuid;
BEGIN
  IF r."right" <> 'access' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: link_invalid_for_request' USING ERRCODE = '22023';
  END IF;
  IF r.identity_verified_at IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: identity_unverified' USING ERRCODE = '55000';
  END IF;
  IF r.patient_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: subject_required' USING ERRCODE = '22023';
  END IF;
  IF p_copy_request IS NULL
     OR p_artifact_sha256 IS NULL OR p_artifact_sha256 !~ '^[0-9a-f]{64}$'
     OR p_channel IS NULL OR p_channel NOT IN ('in_person','paper','whatsapp','phone','email')
     OR p_handed_off_at IS NULL OR NOT isfinite(p_handed_off_at) OR p_handed_off_at > v_now
     OR v_ref IS NULL OR length(v_ref) NOT BETWEEN 3 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: handoff_ref_required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO c FROM public.record_copy_requests WHERE tenant_id = a.tenant_id AND id = p_copy_request FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: not_found' USING ERRCODE = 'P0002';
  END IF;
  IF c.record_count <= 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: copy_handoff_unconfirmed' USING ERRCODE = '22023';
  END IF;
  v_cluster := public.dsr_subject_cluster(a.tenant_id, r.patient_id);
  IF NOT (c.patient_id = ANY (v_cluster)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: link_invalid_for_request' USING ERRCODE = '22023';
  END IF;
  IF p_handed_off_at < c.requested_at OR p_handed_off_at < r.identity_verified_at THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: chronology_invalid' USING ERRCODE = '22023';
  END IF;

  -- 0228 (CLINICAL-39): a request passed on as a task is handed over only as the copy the doctor checked.
  IF EXISTS (SELECT 1 FROM public.record_copy_tasks t WHERE t.tenant_id = a.tenant_id AND t.request_id = r.id AND t.copy_request_id IS DISTINCT FROM p_copy_request) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: copy_not_approved' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_existing FROM public.record_copy_handoffs WHERE tenant_id = a.tenant_id AND copy_request_id = p_copy_request FOR UPDATE;
  IF FOUND THEN
    IF v_existing.artifact_sha256 = p_artifact_sha256
       AND v_existing.handoff_channel = p_channel
       AND v_existing.handed_off_at = p_handed_off_at
       AND v_existing.handoff_ref = v_ref THEN
      RETURN v_existing.id;
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: handoff_already_confirmed' USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.record_copy_handoffs (tenant_id, copy_request_id, artifact_sha256, handoff_channel, handed_off_at, handoff_ref, confirmed_by, confirmed_at)
  VALUES (a.tenant_id, p_copy_request, p_artifact_sha256, p_channel, p_handed_off_at, v_ref, a.staff_id, v_now)
  RETURNING id INTO v_id;

  PERFORM public.audit_append('export', 'record_copy_request', p_copy_request, 'success', 'record_copy_handoff_confirmed');
  RETURN v_id;
END
$function$;
--> statement-breakpoint
CREATE FUNCTION public.breach_letter_printed(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
DECLARE
  a record := public.privacy_actor(NULL);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.breaches b WHERE b.tenant_id = a.tenant_id AND b.id = p_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: breach not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('export', 'breach', p_id, 'success', 'breach_letter_printed');
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public._site_canonical_legal_pages(p_vars jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_kind text;
  v_ver integer;
  v_tpl text;
  v_sha text;
  v_rendered text;
  v_out jsonb := '{}'::jsonb;
  v_defaults jsonb := jsonb_build_object(
    'kebijakan-privasi',
    E'Kebijakan Privasi {{klinik.nama}}\n\n{{klinik.nama}} (alamat: {{klinik.alamat}}, WhatsApp: {{klinik.kontak}}) mengelola data pribadi dan rekam medis pasien sesuai UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi dan Permenkes No. 24 Tahun 2022. Sistem dikelola secara teknis oleh {{vendor.nama}} sebagai pemroses data.\n\nPasien berhak mengajukan permintaan akses, perbaikan, penarikan persetujuan, atau pembatasan pemrosesan. Pertanyaan dan keluhan tentang data pribadi ditujukan kepada Petugas Pelindungan Data {{klinik.nama}} lewat WhatsApp {{klinik.kontak}} atau surat ke {{klinik.alamat}}.',
    'syarat-ketentuan',
    E'Syarat dan Ketentuan {{klinik.nama}}\n\nLayanan informasi daring pada situs resmi {{klinik.nama}} bersifat edukatif dan informatif sesuai Permenkes 1787/2010, bukan pengganti konsultasi medis langsung. Seluruh jadwal kunjungan dan tindakan tunduk pada evaluasi dokter di {{klinik.alamat}} (kontak: {{klinik.kontak}}).',
    'kebijakan-pembatalan',
    E'Kebijakan Pembatalan dan Perubahan Jadwal {{klinik.nama}}\n\nPerubahan jadwal atau pembatalan kunjungan dapat dilakukan melalui kontak resmi {{klinik.nama}} di WhatsApp {{klinik.kontak}}. Ketentuan pengembalian uang muka mengikuti kebijakan klinik yang berlaku saat reservasi.'
  );
BEGIN
  -- 0228 (ACCESS-30): people must be able to reach the clinic electronically about their data.
  IF coalesce(p_vars->>'klinik.kontak', '') !~ '[0-9]{6}' THEN
    RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: no electronic contact' USING ERRCODE = '22023';
  END IF;
  FOREACH v_kind IN ARRAY ARRAY['kebijakan-privasi','syarat-ketentuan','kebijakan-pembatalan'] LOOP
    SELECT t.version, t.body INTO v_ver, v_tpl
      FROM public.vendor_legal_templates t
     WHERE t.kind = v_kind AND t.is_active = true
     LIMIT 1;
    IF NOT FOUND THEN
      v_ver := 1;
      v_tpl := v_defaults->>v_kind;
    END IF;
    IF v_tpl IS NULL OR length(btrim(v_tpl)) < 20 OR v_tpl ~ '[<>]' THEN
      RAISE EXCEPTION 'ERR_INVALID_SNAPSHOT: invalid legal template for %', v_kind USING ERRCODE = '22023';
    END IF;
    v_sha := encode(sha256(convert_to(v_tpl, 'UTF8')), 'hex');
    v_rendered := replace(
      replace(
        replace(
          replace(
            replace(v_tpl, '{{klinik.nama}}', coalesce(p_vars->>'klinik.nama', '')),
            '{{klinik.alamat}}', coalesce(p_vars->>'klinik.alamat', '')
          ),
          '{{klinik.kontak}}', coalesce(p_vars->>'klinik.kontak', '')
        ),
        '{{klinik.email}}', coalesce(p_vars->>'klinik.email', '')
      ),
      '{{vendor.nama}}', coalesce(p_vars->>'vendor.nama', '')
    );
    v_out := v_out || jsonb_build_object(
      v_kind,
      jsonb_build_object(
        'kind', v_kind,
        'version', v_ver,
        'templateSha256', v_sha,
        'body', v_rendered
      )
    );
  END LOOP;
  RETURN v_out;
END
$function$;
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
$function$;
--> statement-breakpoint
ALTER TABLE public.site_demo_applications ADD COLUMN cleared_at timestamptz;
--> statement-breakpoint
CREATE FUNCTION public.vendor_console_demo_application_clear(p_token text, p_ip text, p_id uuid, p_expected text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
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
    UPDATE public.site_demo_applications SET contact_name = 'Data dihapus', contact_role = 'lainnya', clinic_name = 'Data dihapus', city = 'Data dihapus', whatsapp = '+6280000000000',
        email = NULL, current_system = NULL, notes = NULL, ip_hash = repeat('0', 64), cleared_at = clock_timestamp() WHERE id = a.id;
    UPDATE public.site_demo_application_events SET note = 'Data dihapus' WHERE application_id = a.id AND note IS NOT NULL;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'demo_application_clear', NULL, a.id, 'success', 'cleared', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_clearing_request(text, uuid, uuid, timestamptz) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.contact_clearing_request(text, uuid, uuid, timestamptz) TO clinic_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_clearing_list(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.contact_clearing_list(uuid) TO clinic_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_clearing_decide(uuid, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.contact_clearing_decide(uuid, jsonb) TO clinic_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_do_not_contact(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.contact_do_not_contact(text) TO clinic_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_task_for(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_copy_task_for(uuid) TO clinic_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_task_send(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_copy_task_send(uuid, uuid) TO clinic_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_task_list() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_copy_task_list() TO clinic_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_task_approve(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_copy_task_approve(uuid, uuid) TO clinic_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.breach_letter_printed(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.breach_letter_printed(uuid) TO clinic_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_clearings_guard() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_tasks_guard() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_demo_application_clear(text, text, uuid, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_demo_application_clear(text, text, uuid, text) TO clinic_vendor;
