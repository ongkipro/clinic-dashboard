-- 0227_safety_registers: b-start-2 (GAPS-NEXT N15, RULES-BUILD P22, rules CLINICAL-28, 29, 30, STOCK-24).
--   1. Incidents: every staff role except the read-only auditor reports; link to the stopped treatment or the MERAH complaint; reviewer other than the
--      treating doctor; several outside reports per incident (clinical_incident_reports), a missing number no longer holds the closing; print reader.
--   2. The question "Catat sebagai insiden?" for a MERAH complaint (complaint_incident_answers). complaint_resolve is unchanged.
--   3. Logbook: emergency kit, temperatures and stored waste as new kinds, pharmacist as reader and writer, pages of 50, one reminder per case.
-- Expand-only: new tables, nullable columns, two CHECKs that admit more, new functions; the two-argument logbook_overview keeps its answer.
-- Re-created from their only earlier body (0085): incident_readable, incident_report, incident_handle, incident_json, incident_list, incident_get,
-- incident_patient_options, clinical_incidents_guard, logbook_readable, logbook_record, logbook_overview.


ALTER TABLE "clinical_incidents" ADD COLUMN "complaint_id" uuid;--> statement-breakpoint
ALTER TABLE "clinical_incidents" ADD COLUMN "execution_id" uuid;--> statement-breakpoint
ALTER TABLE "clinical_incidents" ADD COLUMN "reviewer_name" text;--> statement-breakpoint

ALTER TABLE "clinical_incidents" ADD CONSTRAINT "clinical_incidents_complaint_fk" FOREIGN KEY ("tenant_id","branch_id","complaint_id") REFERENCES "public"."complaint_tasks"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "clinical_incidents" ADD CONSTRAINT "clinical_incidents_execution_fk" FOREIGN KEY ("tenant_id","execution_id") REFERENCES "public"."treatment_executions"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "clinical_incidents" ADD CONSTRAINT "clinical_incidents_reviewer_check" CHECK ("clinical_incidents"."reviewer_name" is null or (length(btrim("clinical_incidents"."reviewer_name")) between 3 and 120 and "clinical_incidents"."investigated_at" is not null));--> statement-breakpoint

CREATE INDEX "clinical_incidents_complaint_idx" ON "clinical_incidents" USING btree ("tenant_id","complaint_id") WHERE "clinical_incidents"."complaint_id" is not null;--> statement-breakpoint
CREATE INDEX "clinical_incidents_execution_idx" ON "clinical_incidents" USING btree ("tenant_id","execution_id") WHERE "clinical_incidents"."execution_id" is not null;--> statement-breakpoint

-- The body of 0085 without "closed needs a submission" (CLINICAL-29: a missing number is a reminder, never a lock).
ALTER TABLE "clinical_incidents" DROP CONSTRAINT "clinical_incidents_check";--> statement-breakpoint
ALTER TABLE "clinical_incidents" ADD CONSTRAINT "clinical_incidents_check" CHECK ("clinical_incidents"."classification" in ('ktd','knc','ktc','kpc','sentinel') and "clinical_incidents"."state" in ('reported','investigating','closed') and "clinical_incidents"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and ("clinical_incidents"."classification" <> 'kpc' or "clinical_incidents"."patient_id" is null) and ("clinical_incidents"."visit_id" is null or "clinical_incidents"."patient_id" is not null)
      and ("clinical_incidents"."state" = 'reported') = ("clinical_incidents"."officer_id" is null)
      and ("clinical_incidents"."investigated_at" is null) = ("clinical_incidents"."investigation" is null) and ("clinical_incidents"."investigation" is null) = ("clinical_incidents"."root_cause" is null)
      and ("clinical_incidents"."report_required" is not false or "clinical_incidents"."report_recipient" is null and "clinical_incidents"."report_due_on" is null)
      and ("clinical_incidents"."report_required" is not true or "clinical_incidents"."report_recipient" is not null and "clinical_incidents"."report_due_on" is not null)
      and ("clinical_incidents"."submitted_at" is null) = ("clinical_incidents"."submission_ref" is null) and ("clinical_incidents"."submitted_at" is null or "clinical_incidents"."report_required" is true)
      and ("clinical_incidents"."state" = 'closed') = ("clinical_incidents"."closed_at" is not null) and ("clinical_incidents"."closed_at" is null) = ("clinical_incidents"."closed_by" is null)
      and ("clinical_incidents"."state" <> 'closed' or "clinical_incidents"."investigated_at" is not null and "clinical_incidents"."corrective_action" is not null and "clinical_incidents"."report_required" is not null));--> statement-breakpoint

ALTER TABLE "clinical_incident_events" DROP CONSTRAINT "clinical_incident_events_check";--> statement-breakpoint
ALTER TABLE "clinical_incident_events" ADD CONSTRAINT "clinical_incident_events_check" CHECK ("clinical_incident_events"."kind" in ('reported','taken','investigated','determined','submitted','closed','report_added','report_sent','report_withdrawn'));--> statement-breakpoint


ALTER TABLE "logbook_entries" ADD COLUMN "kit_event" text;--> statement-breakpoint

ALTER TABLE "logbook_entries" ADD COLUMN "kit_complete" boolean;--> statement-breakpoint

ALTER TABLE "logbook_entries" ADD COLUMN "kit_sealed" boolean;--> statement-breakpoint

ALTER TABLE "logbook_entries" ADD COLUMN "nearest_expiry" date;--> statement-breakpoint

ALTER TABLE "logbook_entries" ADD COLUMN "kit_continue" boolean;--> statement-breakpoint

ALTER TABLE "logbook_entries" ADD COLUMN "place_id" uuid;--> statement-breakpoint

ALTER TABLE "logbook_entries" ADD COLUMN "reading_slot" text;--> statement-breakpoint

ALTER TABLE "logbook_entries" ADD COLUMN "temp_low" smallint;--> statement-breakpoint

ALTER TABLE "logbook_entries" ADD COLUMN "temp_high" smallint;--> statement-breakpoint

ALTER TABLE "logbook_entries" ADD COLUMN "temp_now" smallint;--> statement-breakpoint

ALTER TABLE "logbook_entries" ADD COLUMN "limit_low" smallint;--> statement-breakpoint

ALTER TABLE "logbook_entries" ADD COLUMN "limit_high" smallint;--> statement-breakpoint

ALTER TABLE "logbook_entries" ADD COLUMN "out_of_range" boolean;--> statement-breakpoint

ALTER TABLE "logbook_entries" ADD COLUMN "storage" text;--> statement-breakpoint

ALTER TABLE "logbook_entries" ADD COLUMN "store_until" date;--> statement-breakpoint

ALTER TABLE "logbook_entries" DROP CONSTRAINT "logbook_entries_kind_check";--> statement-breakpoint
ALTER TABLE "logbook_entries" ADD CONSTRAINT "logbook_entries_kind_check" CHECK ("logbook_entries"."kind" in ('sterilization','calibration','maintenance','b3_waste','waste_stored','emergency_kit','temperature') and "logbook_entries"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and ("logbook_entries"."kind" = 'sterilization') = ("logbook_entries"."method" is not null and "logbook_entries"."passed" is not null and "logbook_entries"."items_text" is not null)
      and ("logbook_entries"."kind" in ('calibration','maintenance')) = ("logbook_entries"."result" is not null and "logbook_entries"."performer_name" is not null and "logbook_entries"."device_id" is not null)
      and ("logbook_entries"."kind" = 'b3_waste') = ("logbook_entries"."waste_category" is not null and "logbook_entries"."quantity_grams" is not null and "logbook_entries"."handler_name" is not null and "logbook_entries"."handover_ref" is not null)
      and ("logbook_entries"."kind" = 'sterilization' or "logbook_entries"."cycle_no" is null and "logbook_entries"."room_id" is null)
      and ("logbook_entries"."kind" in ('calibration','maintenance') or "logbook_entries"."certificate_no" is null)
      and ("logbook_entries"."kind" in ('sterilization','calibration','maintenance') or "logbook_entries"."device_id" is null)
      and ("logbook_entries"."method" is null or "logbook_entries"."method" in ('autoclave','chemical','uv','other'))
      and ("logbook_entries"."result" is null or "logbook_entries"."result" in ('ok','adjusted','out_of_service'))
      and ("logbook_entries"."waste_category" is null or "logbook_entries"."waste_category" in ('infectious','sharps','pharmaceutical','chemical','other'))
      and ("logbook_entries"."quantity_grams" is null or "logbook_entries"."quantity_grams" between 1 and 100000000));--> statement-breakpoint

ALTER TABLE "logbook_entries" ADD CONSTRAINT "logbook_entries_more_kinds_check" CHECK (("logbook_entries"."kind" = 'emergency_kit') = ("logbook_entries"."kit_event" is not null) and ("logbook_entries"."kit_event" is null or "logbook_entries"."kit_event" in ('check','opened','decision'))
      and coalesce("logbook_entries"."kit_event" = 'check', false) = ("logbook_entries"."kit_complete" is not null) and ("logbook_entries"."kit_complete" is null) = ("logbook_entries"."kit_sealed" is null) and ("logbook_entries"."kit_event" = 'check' or "logbook_entries"."nearest_expiry" is null)
      and coalesce("logbook_entries"."kit_event" = 'decision', false) = ("logbook_entries"."kit_continue" is not null) and ("logbook_entries"."kit_event" is distinct from 'decision' or "logbook_entries"."note" is not null)
      and ("logbook_entries"."kit_event" is distinct from 'opened' or "logbook_entries"."items_text" is not null) and ("logbook_entries"."kit_event" is distinct from 'check' or "logbook_entries"."kit_complete" or "logbook_entries"."items_text" is not null)
      and ("logbook_entries"."kind" = 'temperature') = ("logbook_entries"."place_id" is not null) and num_nonnulls("logbook_entries"."place_id", "logbook_entries"."reading_slot", "logbook_entries"."temp_low", "logbook_entries"."temp_high", "logbook_entries"."temp_now", "logbook_entries"."out_of_range") in (0, 6)
      and ("logbook_entries"."kind" = 'temperature' or num_nonnulls("logbook_entries"."limit_low", "logbook_entries"."limit_high") = 0) and ("logbook_entries"."reading_slot" is null or "logbook_entries"."reading_slot" in ('morning','evening'))
      and ("logbook_entries"."temp_low" is null or ("logbook_entries"."temp_low" between -900 and 900 and "logbook_entries"."temp_high" between -900 and 900 and "logbook_entries"."temp_low" <= "logbook_entries"."temp_now" and "logbook_entries"."temp_now" <= "logbook_entries"."temp_high"))
      and ("logbook_entries"."kind" = 'waste_stored') = ("logbook_entries"."storage" is not null) and num_nonnulls("logbook_entries"."storage", "logbook_entries"."store_until") in (0, 2) and ("logbook_entries"."storage" is null or ("logbook_entries"."storage" in ('normal','frozen') and "logbook_entries"."store_until" >= "logbook_entries"."performed_on" and "logbook_entries"."waste_category" is not null and "logbook_entries"."quantity_grams" is not null)));--> statement-breakpoint


-- ── Tables (no grant, no policy: read and written through the definers below) ─────────────────────────────────────
CREATE FUNCTION public.safety_rows_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% rows are never deleted', TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'clinical_incident_reports' THEN
    -- What was named stays; the sending date, the number and the withdrawal are each set once; a sent report is not withdrawn.
    IF to_jsonb(NEW) - ARRAY['sent_on','sent_by','sent_as','reference','withdrawn_at','withdrawn_by','withdraw_reason']
         IS DISTINCT FROM to_jsonb(OLD) - ARRAY['sent_on','sent_by','sent_as','reference','withdrawn_at','withdrawn_by','withdraw_reason']
       OR (to_jsonb(OLD) ->> 'sent_on') IS NOT NULL AND (to_jsonb(NEW) ->> 'sent_on', to_jsonb(NEW) ->> 'sent_by', to_jsonb(NEW) ->> 'withdrawn_at') IS DISTINCT FROM (to_jsonb(OLD) ->> 'sent_on', to_jsonb(OLD) ->> 'sent_by', NULL)
       OR (to_jsonb(OLD) ->> 'reference') IS NOT NULL AND to_jsonb(NEW) ->> 'reference' IS DISTINCT FROM to_jsonb(OLD) ->> 'reference'
       OR (to_jsonb(OLD) ->> 'withdrawn_at') IS NOT NULL THEN
      RAISE EXCEPTION 'an outside report keeps what was recorded' USING ERRCODE = '42501';
    END IF;
  ELSIF TG_OP = 'UPDATE' AND (to_jsonb(NEW) -> 'id', to_jsonb(NEW) -> 'tenant_id', to_jsonb(NEW) -> 'branch_id', to_jsonb(NEW) -> 'kind')
      IS DISTINCT FROM (to_jsonb(OLD) -> 'id', to_jsonb(OLD) -> 'tenant_id', to_jsonb(OLD) -> 'branch_id', to_jsonb(OLD) -> 'kind') THEN
    RAISE EXCEPTION '% rows keep their branch and kind', TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.safety_rows_guard() FROM PUBLIC;--> statement-breakpoint

CREATE TABLE "clinical_incident_reports" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"incident_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"recipient" text NOT NULL,
	"due_on" date,
	"batch_no" text,
	"added_by" uuid NOT NULL,
	"added_as" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"sent_on" date,
	"sent_by" uuid,
	"sent_as" text,
	"reference" text,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by" uuid,
	"withdraw_reason" text,
	CONSTRAINT "clinical_incident_reports_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "clinical_incident_reports_check" CHECK ("clinical_incident_reports"."channel" in ('kemenkes','knkp','bpom_obat','bpom_kosmetik','kemenkes_alat','dinkes','lainnya') and length(btrim("clinical_incident_reports"."recipient")) between 2 and 200
      and ("clinical_incident_reports"."batch_no" is null or length(btrim("clinical_incident_reports"."batch_no")) between 1 and 80) and ("clinical_incident_reports"."reference" is null or length(btrim("clinical_incident_reports"."reference")) between 1 and 120)
      and num_nonnulls("clinical_incident_reports"."sent_on", "clinical_incident_reports"."sent_by", "clinical_incident_reports"."sent_as") in (0, 3) and ("clinical_incident_reports"."reference" is null or "clinical_incident_reports"."sent_on" is not null)
      and num_nonnulls("clinical_incident_reports"."withdrawn_at", "clinical_incident_reports"."withdrawn_by", "clinical_incident_reports"."withdraw_reason") in (0, 3) and ("clinical_incident_reports"."withdrawn_at" is null or "clinical_incident_reports"."sent_on" is null)
      and ("clinical_incident_reports"."withdraw_reason" is null or length(btrim("clinical_incident_reports"."withdraw_reason")) between 3 and 500))
);
--> statement-breakpoint
ALTER TABLE "clinical_incident_reports" ADD CONSTRAINT "clinical_incident_reports_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_incident_reports" ADD CONSTRAINT "clinical_incident_reports_incident_fk" FOREIGN KEY ("tenant_id","branch_id","incident_id") REFERENCES "public"."clinical_incidents"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_incident_reports" ADD CONSTRAINT "clinical_incident_reports_added_by_fk" FOREIGN KEY ("tenant_id","added_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_incident_reports" ADD CONSTRAINT "clinical_incident_reports_sent_by_fk" FOREIGN KEY ("tenant_id","sent_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_incident_reports" ADD CONSTRAINT "clinical_incident_reports_withdrawn_by_fk" FOREIGN KEY ("tenant_id","withdrawn_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.clinical_incident_reports', 'tenant-shared', 'safety', '{}', 'incident_report_line_add, incident_report_line_step (src/modules/safety)', 'the branch of the incident');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.clinical_incident_reports', 'never');--> statement-breakpoint
ALTER TABLE public.clinical_incident_reports ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER clinical_incident_reports_guard BEFORE INSERT OR UPDATE OR DELETE ON public.clinical_incident_reports FOR EACH ROW EXECUTE FUNCTION public.safety_rows_guard();--> statement-breakpoint
ALTER TABLE public.clinical_incident_reports ENABLE ALWAYS TRIGGER clinical_incident_reports_guard;--> statement-breakpoint
CREATE TRIGGER clinical_incident_reports_no_truncate BEFORE TRUNCATE ON public.clinical_incident_reports FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.clinical_incident_reports ENABLE ALWAYS TRIGGER clinical_incident_reports_no_truncate;--> statement-breakpoint


CREATE INDEX "clinical_incident_reports_incident_idx" ON "clinical_incident_reports" USING btree ("tenant_id","incident_id","added_at");--> statement-breakpoint

CREATE TABLE "complaint_incident_answers" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"answered_by" uuid NOT NULL,
	"answered_as" text NOT NULL,
	"answered_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "complaint_incident_answers_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "complaint_incident_answers_task_key" UNIQUE("tenant_id","task_id"),
	CONSTRAINT "complaint_incident_answers_check" CHECK (length(btrim("complaint_incident_answers"."reason")) between 3 and 500)
);
--> statement-breakpoint
ALTER TABLE "complaint_incident_answers" ADD CONSTRAINT "complaint_incident_answers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complaint_incident_answers" ADD CONSTRAINT "complaint_incident_answers_task_fk" FOREIGN KEY ("tenant_id","branch_id","task_id") REFERENCES "public"."complaint_tasks"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complaint_incident_answers" ADD CONSTRAINT "complaint_incident_answers_answered_by_fk" FOREIGN KEY ("tenant_id","answered_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.complaint_incident_answers', 'tenant-shared', 'safety', '{}', 'complaint_incident_decline (src/modules/safety)', 'the branch of the complaint');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.complaint_incident_answers', 'never');--> statement-breakpoint
ALTER TABLE public.complaint_incident_answers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER complaint_incident_answers_guard BEFORE INSERT OR UPDATE OR DELETE ON public.complaint_incident_answers FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.complaint_incident_answers ENABLE ALWAYS TRIGGER complaint_incident_answers_guard;--> statement-breakpoint
CREATE TRIGGER complaint_incident_answers_no_truncate BEFORE TRUNCATE ON public.complaint_incident_answers FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.complaint_incident_answers ENABLE ALWAYS TRIGGER complaint_incident_answers_no_truncate;--> statement-breakpoint


CREATE TABLE "logbook_entry_patients" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	CONSTRAINT "logbook_entry_patients_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "logbook_entry_patients_entry_key" UNIQUE("tenant_id","entry_id")
);
--> statement-breakpoint
ALTER TABLE "logbook_entry_patients" ADD CONSTRAINT "logbook_entry_patients_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_entry_patients" ADD CONSTRAINT "logbook_entry_patients_entry_fk" FOREIGN KEY ("tenant_id","entry_id") REFERENCES "public"."logbook_entries"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "logbook_entry_patients" ADD CONSTRAINT "logbook_entry_patients_patient_fk" FOREIGN KEY ("tenant_id","patient_id") REFERENCES "public"."patients"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.logbook_entry_patients', 'tenant-shared', 'safety', '{}', 'logbook_record (src/modules/safety)', 'as the logbook entry');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.logbook_entry_patients', 'never');--> statement-breakpoint
ALTER TABLE public.logbook_entry_patients ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER logbook_entry_patients_guard BEFORE INSERT OR UPDATE OR DELETE ON public.logbook_entry_patients FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.logbook_entry_patients ENABLE ALWAYS TRIGGER logbook_entry_patients_guard;--> statement-breakpoint
CREATE TRIGGER logbook_entry_patients_no_truncate BEFORE TRUNCATE ON public.logbook_entry_patients FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.logbook_entry_patients ENABLE ALWAYS TRIGGER logbook_entry_patients_no_truncate;--> statement-breakpoint


CREATE TABLE "waste_handover_items" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"handover_id" uuid NOT NULL,
	"stored_id" uuid NOT NULL,
	CONSTRAINT "waste_handover_items_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "waste_handover_items_handover_stored_key" UNIQUE("tenant_id","handover_id","stored_id")
);
--> statement-breakpoint
CREATE INDEX "waste_handover_items_stored_idx" ON "waste_handover_items" USING btree ("tenant_id","stored_id");--> statement-breakpoint
ALTER TABLE "waste_handover_items" ADD CONSTRAINT "waste_handover_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waste_handover_items" ADD CONSTRAINT "waste_handover_items_handover_fk" FOREIGN KEY ("tenant_id","handover_id") REFERENCES "public"."logbook_entries"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waste_handover_items" ADD CONSTRAINT "waste_handover_items_stored_fk" FOREIGN KEY ("tenant_id","stored_id") REFERENCES "public"."logbook_entries"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.waste_handover_items', 'tenant-shared', 'safety', '{}', 'logbook_record (src/modules/safety)', 'as the logbook entry');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.waste_handover_items', 'never');--> statement-breakpoint
ALTER TABLE public.waste_handover_items ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER waste_handover_items_guard BEFORE INSERT OR UPDATE OR DELETE ON public.waste_handover_items FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.waste_handover_items ENABLE ALWAYS TRIGGER waste_handover_items_guard;--> statement-breakpoint
CREATE TRIGGER waste_handover_items_no_truncate BEFORE TRUNCATE ON public.waste_handover_items FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.waste_handover_items ENABLE ALWAYS TRIGGER waste_handover_items_no_truncate;--> statement-breakpoint


CREATE TABLE "emergency_kit_lists" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"place" text NOT NULL,
	"contents" text NOT NULL,
	"set_by" uuid NOT NULL,
	"set_as" text NOT NULL,
	"set_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "emergency_kit_lists_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "emergency_kit_lists_check" CHECK (length(btrim("emergency_kit_lists"."place")) between 2 and 120 and length(btrim("emergency_kit_lists"."contents")) between 3 and 2000)
);
--> statement-breakpoint
ALTER TABLE "emergency_kit_lists" ADD CONSTRAINT "emergency_kit_lists_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emergency_kit_lists" ADD CONSTRAINT "emergency_kit_lists_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emergency_kit_lists" ADD CONSTRAINT "emergency_kit_lists_set_by_fk" FOREIGN KEY ("tenant_id","set_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.emergency_kit_lists', 'tenant-shared', 'safety', '{}', 'emergency_kit_list_set (src/modules/safety)', 'the branch of the kit');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.emergency_kit_lists', 'never');--> statement-breakpoint
ALTER TABLE public.emergency_kit_lists ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER emergency_kit_lists_guard BEFORE INSERT OR UPDATE OR DELETE ON public.emergency_kit_lists FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.emergency_kit_lists ENABLE ALWAYS TRIGGER emergency_kit_lists_guard;--> statement-breakpoint
CREATE TRIGGER emergency_kit_lists_no_truncate BEFORE TRUNCATE ON public.emergency_kit_lists FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.emergency_kit_lists ENABLE ALWAYS TRIGGER emergency_kit_lists_no_truncate;--> statement-breakpoint


CREATE TABLE "temperature_places" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"limit_low" smallint,
	"limit_high" smallint,
	"active" boolean DEFAULT true NOT NULL,
	"set_by" uuid NOT NULL,
	"set_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "temperature_places_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "temperature_places_tenant_branch_id_key" UNIQUE("tenant_id","branch_id","id"),
	CONSTRAINT "temperature_places_check" CHECK ("temperature_places"."kind" in ('fridge','room','freezer') and length(btrim("temperature_places"."name")) between 2 and 80 and num_nonnulls("temperature_places"."limit_low", "temperature_places"."limit_high") >= 1
      and ("temperature_places"."limit_low" is null or "temperature_places"."limit_low" between -900 and 900) and ("temperature_places"."limit_high" is null or "temperature_places"."limit_high" between -900 and 900) and ("temperature_places"."limit_low" is null or "temperature_places"."limit_high" is null or "temperature_places"."limit_low" < "temperature_places"."limit_high"))
);
--> statement-breakpoint
ALTER TABLE "temperature_places" ADD CONSTRAINT "temperature_places_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_places" ADD CONSTRAINT "temperature_places_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "temperature_places" ADD CONSTRAINT "temperature_places_set_by_fk" FOREIGN KEY ("tenant_id","set_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.temperature_places', 'tenant-shared', 'safety', '{}', 'temperature_place_set (src/modules/safety)', 'the branch of the place');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.temperature_places', 'never');--> statement-breakpoint
ALTER TABLE public.temperature_places ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER temperature_places_guard BEFORE INSERT OR UPDATE OR DELETE ON public.temperature_places FOR EACH ROW EXECUTE FUNCTION public.safety_rows_guard();--> statement-breakpoint
ALTER TABLE public.temperature_places ENABLE ALWAYS TRIGGER temperature_places_guard;--> statement-breakpoint
CREATE TRIGGER temperature_places_no_truncate BEFORE TRUNCATE ON public.temperature_places FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.temperature_places ENABLE ALWAYS TRIGGER temperature_places_no_truncate;--> statement-breakpoint


CREATE UNIQUE INDEX "temperature_places_name_key" ON "temperature_places" USING btree ("tenant_id","branch_id",lower("name"));--> statement-breakpoint
ALTER TABLE "logbook_entries" ADD CONSTRAINT "logbook_entries_place_fk" FOREIGN KEY ("tenant_id","branch_id","place_id") REFERENCES "public"."temperature_places"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

CREATE TABLE "safety_alerts" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"alerted_on" date NOT NULL,
	CONSTRAINT "safety_alerts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "safety_alerts_once_key" UNIQUE("tenant_id","kind","subject_id","due_on"),
	CONSTRAINT "safety_alerts_check" CHECK ("safety_alerts"."kind" in ('kit_due','kit_expiry','waste_near_limit','incident_report_due','competence_60','competence_30','delegation_30'))
);
--> statement-breakpoint
ALTER TABLE "safety_alerts" ADD CONSTRAINT "safety_alerts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.safety_alerts', 'tenant-shared', 'safety', '{}', 'safety_reminder_scan_tenant, staff_paper_scan_tenant (src/modules/safety)', 'none');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.safety_alerts', 'never');--> statement-breakpoint
ALTER TABLE public.safety_alerts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER safety_alerts_guard BEFORE INSERT OR UPDATE OR DELETE ON public.safety_alerts FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.safety_alerts ENABLE ALWAYS TRIGGER safety_alerts_guard;--> statement-breakpoint
CREATE TRIGGER safety_alerts_no_truncate BEFORE TRUNCATE ON public.safety_alerts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.safety_alerts ENABLE ALWAYS TRIGGER safety_alerts_no_truncate;--> statement-breakpoint


-- Existing outside reports become the first line of their incident (one line each; the old columns stay).
INSERT INTO public.clinical_incident_reports (tenant_id, branch_id, incident_id, channel, recipient, due_on, added_by, added_as, sent_on, sent_by, sent_as, reference)
SELECT i.tenant_id, i.branch_id, i.id, 'lainnya', i.report_recipient, i.report_due_on, i.officer_id, 'facility_head', (i.submitted_at AT TIME ZONE b.timezone)::date,
       CASE WHEN i.submitted_at IS NOT NULL THEN i.officer_id END, CASE WHEN i.submitted_at IS NOT NULL THEN 'facility_head' END, i.submission_ref
  FROM public.clinical_incidents i JOIN public.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id WHERE i.report_required;--> statement-breakpoint

INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('incident_report_line', 'Laporan ke luar perlu dikirim apoteker', '{pharmacist}', '{clinical_incident}', false),
  ('incident_report_due', 'Laporan insiden ke luar belum dikirim', '{facility_head,pharmacist}', '{clinical_incident}', false),
  ('kit_problem', 'Kit darurat perlu diperiksa', '{facility_head,pharmacist}', '{logbook_entry}', false),
  ('kit_opened', 'Kit darurat dibuka', '{facility_head,pharmacist}', '{logbook_entry}', false),
  ('temperature_out', 'Suhu penyimpanan di luar batas', '{facility_head,pharmacist}', '{logbook_entry}', false),
  ('waste_near_limit', 'Limbah medis mendekati batas simpan', '{manager,facility_head}', '{logbook_entry}', false);--> statement-breakpoint


-- ── 1. Incidents ────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.incident_readable(p_tenant uuid, p_branch uuid, p_reporter uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(public.stock_member_now(p_tenant) AND public.app_branch_allowed(p_branch) AND (
      public.app_role_in(ARRAY['owner','auditor'])
      OR p_reporter = public.app_staff_id() AND public.app_role_in(ARRAY['admin_pusat','finance','purchasing','marketing','central_cs'])
      OR (public.app_role_in(ARRAY['facility_head'])
          OR p_reporter = public.app_staff_id() AND public.app_role_in(ARRAY['doctor','nurse','therapist','pharmacist','bc','manager','fo_cashier','records_officer']))
         AND p_branch = NULLIF(current_setting('app.active_branch_id', true), '')::uuid AND EXISTS (
        SELECT 1 FROM public.staff_branches sb
         WHERE sb.tenant_id = p_tenant AND sb.staff_id = public.app_staff_id() AND sb.role = public.app_acting_role() AND sb.branch_id = p_branch)), false)
$$;--> statement-breakpoint

-- The reporter: every staff role but the read-only auditor (CLINICAL-28); a branch role at its active branch, a clinic-wide role at any branch of the clinic.
CREATE FUNCTION public.incident_reporter(p_branch uuid, OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_active uuid;
BEGIN
  SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, v_active FROM public.tenant_actor_lock() a;
  IF role = 'auditor' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the auditor reads only' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot serve visits now' USING ERRCODE = '42501';
  END IF;
  branch_id := p_branch;
  IF p_branch IS NULL OR role IN ('manager','facility_head','records_officer','fo_cashier','bc','doctor','nurse','therapist','pharmacist') AND v_active IS DISTINCT FROM p_branch
     OR NOT public.app_branch_allowed(p_branch) OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = incident_reporter.tenant_id AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: not your active branch' USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.incident_reporter(uuid) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.clinical_incidents_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'incidents are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'reported' OR num_nonnulls(NEW.officer_id, NEW.investigation, NEW.report_required, NEW.submitted_at, NEW.corrective_action, NEW.closed_at) > 0 THEN
      RAISE EXCEPTION 'an incident opens reported' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.classification, NEW.occurred_at, NEW.patient_id, NEW.visit_id, NEW.summary, NEW.immediate_response,
      NEW.reported_by, NEW.reported_as, NEW.reported_at, NEW.command_key, NEW.complaint_id, NEW.execution_id)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.classification, OLD.occurred_at, OLD.patient_id, OLD.visit_id, OLD.summary, OLD.immediate_response,
      OLD.reported_by, OLD.reported_as, OLD.reported_at, OLD.command_key, OLD.complaint_id, OLD.execution_id)
     OR OLD.state = 'closed'
     OR NOT (OLD.state = NEW.state OR OLD.state = 'reported' AND NEW.state = 'investigating' OR OLD.state = 'investigating' AND NEW.state = 'closed')
     OR OLD.officer_id IS NOT NULL AND NEW.officer_id IS DISTINCT FROM OLD.officer_id
     OR OLD.investigated_at IS NOT NULL AND (NEW.investigation, NEW.root_cause, NEW.investigated_at, NEW.reviewer_name) IS DISTINCT FROM (OLD.investigation, OLD.root_cause, OLD.investigated_at, OLD.reviewer_name)
     OR OLD.report_required IS NOT NULL AND (NEW.report_required, NEW.report_recipient, NEW.report_due_on) IS DISTINCT FROM (OLD.report_required, OLD.report_recipient, OLD.report_due_on)
     OR OLD.submitted_at IS NOT NULL AND (NEW.submitted_at, NEW.submission_ref) IS DISTINCT FROM (OLD.submitted_at, OLD.submission_ref) THEN
    RAISE EXCEPTION 'an incident only moves forward and keeps what was recorded' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.incident_report(p_key text, p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.incident_reporter(p_branch);
  v_class text := p ->> 'classification';
  v_at timestamptz;
  v_patient uuid;
  v_visit uuid;
  v_complaint uuid;
  v_execution uuid;
  v_id uuid;
  v_event uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(v_class, '') NOT IN ('ktd','knc','ktc','kpc','sentinel') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: classification' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_at := (p ->> 'occurred_at')::timestamptz;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: occurred_at' USING ERRCODE = '22023';
  END;
  IF v_at IS NULL OR v_at > clock_timestamp() + interval '5 minutes' OR v_at < clock_timestamp() - interval '366 days' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: occurred_at' USING ERRCODE = '22023';
  END IF;
  IF p ->> 'patient_id' IS NOT NULL THEN
    IF v_class = 'kpc' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: patient_id' USING ERRCODE = '22023';
    END IF;
    SELECT x.id INTO v_patient FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id::text = p ->> 'patient_id';
    IF v_patient IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  IF p ->> 'visit_id' IS NOT NULL THEN
    SELECT v.id INTO v_visit FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.id::text = p ->> 'visit_id' AND v.patient_id = v_patient;
    IF v_visit IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  -- 0227: the treatment or the complaint the report comes from; of this branch and this patient.
  IF p ->> 'execution_id' IS NOT NULL THEN
    SELECT e.id INTO v_execution FROM public.treatment_executions e WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.id::text = p ->> 'execution_id' AND e.visit_id = v_visit;
    IF v_execution IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: treatment not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  IF p ->> 'complaint_id' IS NOT NULL THEN
    SELECT c.id INTO v_complaint FROM public.complaint_tasks c WHERE c.tenant_id = a.tenant_id AND c.branch_id = a.branch_id AND c.id::text = p ->> 'complaint_id' AND c.kind = 'klinis'
       AND (v_patient IS NULL OR c.patient_id = v_patient) AND public.complaint_readable(c.tenant_id, c.branch_id, c.kind);
    IF v_complaint IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: complaint not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  INSERT INTO public.clinical_incidents (tenant_id, branch_id, classification, occurred_at, patient_id, visit_id, summary, immediate_response, reported_by, reported_as, command_key, execution_id, complaint_id)
  VALUES (a.tenant_id, a.branch_id, v_class, v_at, v_patient, v_visit, public.safety_text(p, 'summary', 3, 1000, true),
          public.safety_text(p, 'immediate_response', 3, 1000, true), a.staff_id, a.role, p_key, v_execution, v_complaint)
  RETURNING id INTO v_id;
  INSERT INTO public.clinical_incident_events (tenant_id, branch_id, incident_id, kind, actor_id, actor_role) VALUES (a.tenant_id, a.branch_id, v_id, 'reported', a.staff_id, a.role);
  PERFORM public.audit_append('settings_change', 'clinical_incident', v_id, 'success', 'incident_reported');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.branch_id, 'IncidentReported', 'clinical_incident', v_id, jsonb_build_object('incident_id', v_id, 'branch_id', a.branch_id, 'classification', v_class))
  RETURNING id INTO v_event;
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, source_event_id, raised_by)
  VALUES (a.tenant_id, 'incident_reported', 'facility_head', a.branch_id, 'clinical_incident', v_id, v_event, a.staff_id);
  RETURN v_id;
END
$$;--> statement-breakpoint

-- Did p_staff examine, perform or supervise in this visit? Then another doctor reviews (CLINICAL-28).
CREATE FUNCTION public.incident_treated_by(p_tenant uuid, p_visit uuid, p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND p_staff IN (e.performer_staff_id, e.assisting_staff_id, e.supervisor_staff_id))
      OR EXISTS (SELECT 1 FROM public.examinations x WHERE x.tenant_id = p_tenant AND x.visit_id = p_visit AND p_staff IN (x.author_id, x.signed_by)), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.incident_treated_by(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- One outside report of an incident (channel, recipient, optional date and batch). Nothing is sent by the system.
CREATE FUNCTION public.incident_report_line_put(i public.clinical_incidents, p_staff uuid, p_role text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_channel text := coalesce(nullif(p ->> 'channel', ''), 'lainnya');
  v_id uuid;
BEGIN
  IF v_channel NOT IN ('kemenkes','knkp','bpom_obat','bpom_kosmetik','kemenkes_alat','dinkes','lainnya') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: channel' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.clinical_incident_reports (tenant_id, branch_id, incident_id, channel, recipient, due_on, batch_no, added_by, added_as)
  VALUES (i.tenant_id, i.branch_id, i.id, v_channel, public.safety_text(p, 'recipient', 2, 200, true), CASE WHEN nullif(p ->> 'due_on', '') IS NOT NULL THEN public.safety_date(p, 'due_on') END,
          public.safety_text(p, 'batch_no', 1, 80, false), p_staff, p_role) RETURNING id INTO v_id;
  IF v_channel IN ('bpom_obat','bpom_kosmetik','kemenkes_alat') AND p_role <> 'pharmacist' THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
    VALUES (i.tenant_id, 'incident_report_line', 'pharmacist', i.branch_id, 'clinical_incident', i.id, p_staff);
  END IF;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.incident_report_line_put(public.clinical_incidents, uuid, text, jsonb) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.incident_handle(p_incident uuid, p_step text, p jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  -- the actor lock, role and capability first, before any row is read (review e891e890 P1-1); another branch's
  -- incident is not found
  a record := public.safety_actor(ARRAY['facility_head'], NULLIF(current_setting('app.active_branch_id', true), '')::uuid);
  i public.clinical_incidents;
BEGIN
  SELECT * INTO i FROM public.clinical_incidents x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_incident FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: incident not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(coalesce(p, '{}'::jsonb)) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: body' USING ERRCODE = '22023';
  END IF;
  p := coalesce(p, '{}'::jsonb);
  IF i.state = 'closed' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: incident closed' USING ERRCODE = '55000';
  END IF;
  IF p_step = 'take' THEN
    IF i.state <> 'reported' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already taken' USING ERRCODE = '55000';
    END IF;
    UPDATE public.clinical_incidents SET state = 'investigating', officer_id = a.staff_id WHERE tenant_id = i.tenant_id AND id = i.id;
  ELSIF i.state = 'reported' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_taken' USING ERRCODE = '55000';
  ELSIF p_step = 'investigate' THEN
    IF i.investigated_at IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already investigated' USING ERRCODE = '55000';
    END IF;
    -- 0227: the officer who treated this patient names the other doctor who reviewed.
    IF public.incident_treated_by(i.tenant_id, i.visit_id, a.staff_id) AND (public.safety_text(p, 'reviewer', 3, 120, false) IS NULL
         OR lower(btrim(p ->> 'reviewer')) = (SELECT lower(btrim(s.display_name)) FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id)) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: reviewer' USING ERRCODE = '22023';
    END IF;
    UPDATE public.clinical_incidents SET investigation = public.safety_text(p, 'investigation', 3, 2000, true), root_cause = public.safety_text(p, 'root_cause', 3, 1000, true),
           investigated_at = clock_timestamp(), reviewer_name = public.safety_text(p, 'reviewer', 3, 120, false)
     WHERE tenant_id = i.tenant_id AND id = i.id;
  ELSIF p_step = 'determine' THEN
    IF i.report_required IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already determined' USING ERRCODE = '55000';
    END IF;
    IF jsonb_typeof(p -> 'report_required') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: report_required' USING ERRCODE = '22023';
    END IF;
    IF (p ->> 'report_required')::boolean THEN
      UPDATE public.clinical_incidents SET report_required = true, report_recipient = public.safety_text(p, 'recipient', 2, 200, true), report_due_on = public.safety_date(p, 'due_on')
       WHERE tenant_id = i.tenant_id AND id = i.id;
      PERFORM public.incident_report_line_put(i, a.staff_id, a.role, p);
    ELSE
      UPDATE public.clinical_incidents SET report_required = false WHERE tenant_id = i.tenant_id AND id = i.id;
    END IF;
  ELSIF p_step = 'submit' THEN
    IF i.report_required IS NOT TRUE THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_report_required' USING ERRCODE = '55000';
    END IF;
    IF i.submitted_at IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already submitted' USING ERRCODE = '55000';
    END IF;
    UPDATE public.clinical_incidents SET submitted_at = clock_timestamp(), submission_ref = public.safety_text(p, 'reference', 1, 120, true)
     WHERE tenant_id = i.tenant_id AND id = i.id;
    UPDATE public.clinical_incident_reports l SET sent_on = public.safety_today(i.tenant_id, i.branch_id), sent_by = a.staff_id, sent_as = a.role, reference = public.safety_text(p, 'reference', 1, 120, true)
     WHERE l.tenant_id = i.tenant_id AND l.id = (SELECT x.id FROM public.clinical_incident_reports x WHERE x.tenant_id = i.tenant_id AND x.incident_id = i.id AND x.sent_on IS NULL AND x.withdrawn_at IS NULL
                                                 ORDER BY x.recipient = i.report_recipient DESC, x.added_at, x.id LIMIT 1);
  ELSIF p_step = 'close' THEN
    IF i.investigated_at IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: investigation_unfinished' USING ERRCODE = '55000';
    END IF;
    -- 0227: the decision is needed; a report still to be sent, or without its number, is a reminder (CLINICAL-29).
    IF i.report_required IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: report_not_submitted' USING ERRCODE = '55000';
    END IF;
    UPDATE public.clinical_incidents SET state = 'closed', corrective_action = public.safety_text(p, 'corrective_action', 3, 1000, true), closed_by = a.staff_id, closed_at = clock_timestamp()
     WHERE tenant_id = i.tenant_id AND id = i.id;
  ELSE
    RAISE EXCEPTION 'ERR_INVALID_INPUT: step' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.clinical_incident_events (tenant_id, branch_id, incident_id, kind, actor_id, actor_role)
  VALUES (i.tenant_id, i.branch_id, i.id, CASE p_step WHEN 'take' THEN 'taken' WHEN 'investigate' THEN 'investigated' WHEN 'determine' THEN 'determined'
                                                       WHEN 'submit' THEN 'submitted' ELSE 'closed' END, a.staff_id, a.role);
  PERFORM public.audit_append('settings_change', 'clinical_incident', i.id, 'success', 'incident_' || p_step);
END
$$;--> statement-breakpoint

-- The pharmacist works on an incident they reported or that has a report for the pharmacist (medicine, cosmetic, device).
CREATE FUNCTION public.incident_for_pharmacist(i public.clinical_incidents, p_role text, p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_role = 'pharmacist' AND (i.reported_by = p_staff OR EXISTS (SELECT 1 FROM public.clinical_incident_reports l
    WHERE l.tenant_id = i.tenant_id AND l.incident_id = i.id AND l.withdrawn_at IS NULL AND l.channel IN ('bpom_obat','bpom_kosmetik','kemenkes_alat')))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.incident_for_pharmacist(public.clinical_incidents, text, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.incident_report_line_actor(p_incident uuid, OUT i public.clinical_incidents, OUT staff_id uuid, OUT role text)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['facility_head','pharmacist'], NULLIF(current_setting('app.active_branch_id', true), '')::uuid);
BEGIN
  SELECT * INTO i FROM public.clinical_incidents x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_incident FOR UPDATE;
  IF NOT FOUND OR a.role = 'pharmacist' AND NOT public.incident_for_pharmacist(i, a.role, a.staff_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: incident not found' USING ERRCODE = 'P0002';
  END IF;
  staff_id := a.staff_id;
  role := a.role;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.incident_report_line_actor(uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.incident_report_line_add(p_incident uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.incident_report_line_actor(p_incident);
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: body' USING ERRCODE = '22023';
  END IF;
  v_id := public.incident_report_line_put(a.i, a.staff_id, a.role, p);
  INSERT INTO public.clinical_incident_events (tenant_id, branch_id, incident_id, kind, actor_id, actor_role) VALUES ((a.i).tenant_id, (a.i).branch_id, (a.i).id, 'report_added', a.staff_id, a.role);
  PERFORM public.audit_append('settings_change', 'clinical_incident', (a.i).id, 'success', 'incident_report_added');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.incident_report_line_add(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.incident_report_line_add(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- p_step: send {sent_on, reference?} | number {reference} | withdraw {reason}. Also after the incident is closed.
CREATE FUNCTION public.incident_report_line_step(p_incident uuid, p_line uuid, p_step text, p jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.incident_report_line_actor(p_incident);
  l public.clinical_incident_reports;
  v_on date;
BEGIN
  SELECT * INTO l FROM public.clinical_incident_reports x WHERE x.tenant_id = (a.i).tenant_id AND x.incident_id = (a.i).id AND x.id = p_line FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: report not found' USING ERRCODE = 'P0002';
  END IF;
  IF l.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: report_withdrawn' USING ERRCODE = '55000';
  END IF;
  IF p_step = 'send' THEN
    IF l.sent_on IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: report_sent' USING ERRCODE = '55000';
    END IF;
    v_on := public.safety_date(p, 'sent_on');
    IF v_on > public.safety_today(l.tenant_id, l.branch_id) OR v_on < ((a.i).occurred_at AT TIME ZONE 'Asia/Jakarta')::date - 1 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: sent_on' USING ERRCODE = '22023';
    END IF;
    UPDATE public.clinical_incident_reports SET sent_on = v_on, sent_by = a.staff_id, sent_as = a.role, reference = public.safety_text(p, 'reference', 1, 120, false) WHERE tenant_id = l.tenant_id AND id = l.id;
  ELSIF p_step = 'number' THEN
    IF l.sent_on IS NULL OR l.reference IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: report_number' USING ERRCODE = '55000';
    END IF;
    UPDATE public.clinical_incident_reports SET reference = public.safety_text(p, 'reference', 1, 120, true) WHERE tenant_id = l.tenant_id AND id = l.id;
  ELSIF p_step = 'withdraw' THEN
    IF l.sent_on IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: report_sent' USING ERRCODE = '55000';
    END IF;
    UPDATE public.clinical_incident_reports SET withdrawn_at = clock_timestamp(), withdrawn_by = a.staff_id, withdraw_reason = public.safety_text(p, 'reason', 3, 500, true) WHERE tenant_id = l.tenant_id AND id = l.id;
  ELSE
    RAISE EXCEPTION 'ERR_INVALID_INPUT: step' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.clinical_incident_events (tenant_id, branch_id, incident_id, kind, actor_id, actor_role)
  VALUES (l.tenant_id, l.branch_id, l.incident_id, CASE p_step WHEN 'withdraw' THEN 'report_withdrawn' ELSE 'report_sent' END, a.staff_id, a.role);
  PERFORM public.audit_append('settings_change', 'clinical_incident', l.incident_id, 'success', 'incident_report_' || p_step);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.incident_report_line_step(uuid, uuid, text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.incident_report_line_step(uuid, uuid, text, jsonb) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.incident_json(i public.clinical_incidents, p_full boolean, p_patient boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'id', i.id, 'branch_id', i.branch_id, 'classification', i.classification, 'occurred_at', i.occurred_at, 'state', i.state,
    'summary', i.summary, 'immediate_response', i.immediate_response, 'reported_at', i.reported_at, 'reported_as', i.reported_as,
    'reported_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = i.reported_by),
    'mine', i.reported_by = public.app_staff_id(),
    'patient_id', CASE WHEN p_patient THEN i.patient_id END,
    'patient_name', CASE WHEN p_patient THEN (SELECT p.full_name FROM public.patients p WHERE p.tenant_id = i.tenant_id AND p.id = i.patient_id) END,
    'patient_mrn', CASE WHEN p_patient THEN (SELECT p.mrn FROM public.patients p WHERE p.tenant_id = i.tenant_id AND p.id = i.patient_id) END,
    'has_patient', i.patient_id IS NOT NULL,
    'officer_name', CASE WHEN p_full THEN (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = i.officer_id) END,
    'investigation', CASE WHEN p_full THEN i.investigation END, 'root_cause', CASE WHEN p_full THEN i.root_cause END,
    'investigated_at', CASE WHEN p_full THEN i.investigated_at END,
    'report_required', CASE WHEN p_full THEN i.report_required END, 'report_recipient', CASE WHEN p_full THEN i.report_recipient END,
    'report_due_on', CASE WHEN p_full THEN i.report_due_on END, 'submitted_at', CASE WHEN p_full THEN i.submitted_at END,
    'submission_ref', CASE WHEN p_full THEN i.submission_ref END, 'corrective_action', CASE WHEN p_full THEN i.corrective_action END,
    'late', i.reported_at > i.occurred_at + interval '48 hours', 'complaint_id', i.complaint_id,
    'treatment', CASE WHEN p_patient THEN (SELECT v.name FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
                                             JOIN public.catalog_versions v ON v.tenant_id = t.tenant_id AND v.id = t.catalog_version_id WHERE e.tenant_id = i.tenant_id AND e.id = i.execution_id) END,
    'reviewer_name', CASE WHEN p_full THEN i.reviewer_name END,
    'open_reports', CASE WHEN p_full THEN (SELECT count(*) FROM public.clinical_incident_reports l WHERE l.tenant_id = i.tenant_id AND l.incident_id = i.id AND l.withdrawn_at IS NULL AND l.reference IS NULL) END,
    'closed_at', i.closed_at))
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.incident_list(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_reader(ARRAY['doctor','nurse','therapist','pharmacist','bc','manager','facility_head','fo_cashier','records_officer','owner','admin_pusat','finance','purchasing','marketing','central_cs','auditor']);
  v_all boolean;
BEGIN
  IF p_branch IS NULL OR NOT public.app_branch_allowed(p_branch) OR a.role NOT IN ('owner','auditor','admin_pusat','finance','purchasing','marketing','central_cs') AND a.branch_id IS DISTINCT FROM p_branch
     OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_branch) THEN  -- review e891e890 P2-4
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  v_all := a.role IN ('facility_head','owner','auditor');
  RETURN jsonb_build_object('role', a.role, 'register', v_all,
    'can_report', a.role <> 'auditor',
    'can_handle', a.role = 'facility_head' AND a.branch_id = p_branch,
    'incidents', coalesce((SELECT jsonb_agg(public.incident_json(i, v_all, a.role IN ('doctor','nurse','therapist','pharmacist','bc','facility_head','fo_cashier','records_officer','central_cs'))
                                            ORDER BY i.state = 'closed', i.occurred_at DESC, i.id)
      FROM public.clinical_incidents i
     WHERE i.tenant_id = a.tenant_id AND i.branch_id = p_branch AND (v_all OR i.reported_by = a.staff_id OR public.incident_for_pharmacist(i, a.role, a.staff_id))), '[]'::jsonb));
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.incident_get(p_incident uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_reader(ARRAY['doctor','nurse','therapist','pharmacist','bc','manager','facility_head','fo_cashier','records_officer','owner','admin_pusat','finance','purchasing','marketing','central_cs','auditor']);
  i public.clinical_incidents;
  v_all boolean;
BEGIN
  SELECT * INTO i FROM public.clinical_incidents x WHERE x.tenant_id = a.tenant_id AND x.id = p_incident;
  IF NOT FOUND OR NOT public.app_branch_allowed(i.branch_id) OR a.role NOT IN ('owner','auditor','admin_pusat','finance','purchasing','marketing','central_cs') AND a.branch_id IS DISTINCT FROM i.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: incident not found' USING ERRCODE = 'P0002';
  END IF;
  v_all := a.role IN ('facility_head','owner','auditor');
  IF NOT v_all AND i.reported_by <> a.staff_id AND NOT public.incident_for_pharmacist(i, a.role, a.staff_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: incident not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.patient_id IS NOT NULL AND (v_all OR i.reported_by <> a.staff_id) THEN
    PERFORM public.audit_append('clinical_read', 'clinical_incident', i.id, 'success', 'incident_read');
  END IF;
  RETURN public.incident_json(i, v_all, a.role IN ('doctor','nurse','therapist','pharmacist','bc','facility_head','fo_cashier','records_officer','central_cs'))
    || jsonb_build_object('can_handle', a.role = 'facility_head' AND a.branch_id = i.branch_id AND i.state <> 'closed',
         'needs_reviewer', a.role = 'facility_head' AND public.incident_treated_by(i.tenant_id, i.visit_id, a.staff_id),
         'can_add_report', a.branch_id = i.branch_id AND (a.role = 'facility_head' OR public.incident_for_pharmacist(i, a.role, a.staff_id)),
         'today', public.safety_today(i.tenant_id, i.branch_id),
         'reports', CASE WHEN v_all OR public.incident_for_pharmacist(i, a.role, a.staff_id) THEN coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', l.id, 'channel', l.channel,
             'recipient', l.recipient, 'due_on', l.due_on, 'batch_no', l.batch_no, 'sent_on', l.sent_on, 'reference', l.reference, 'withdraw_reason', l.withdraw_reason, 'withdrawn_at', l.withdrawn_at,
             'added_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = l.tenant_id AND s.id = l.added_by))) ORDER BY l.added_at, l.id)
           FROM public.clinical_incident_reports l WHERE l.tenant_id = i.tenant_id AND l.incident_id = i.id), '[]'::jsonb) END,
         'events', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', e.kind, 'actor_as', e.actor_role, 'at', e.created_at,
                                   'actor_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.actor_id)) ORDER BY e.created_at, e.id)
                              FROM public.clinical_incident_events e WHERE e.tenant_id = i.tenant_id AND e.incident_id = i.id), '[]'::jsonb));
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.incident_patient_options(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.incident_reporter(p_branch);
BEGIN
  IF a.role NOT IN ('doctor','nurse','therapist','pharmacist','bc','facility_head','fo_cashier','records_officer','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not see patients here' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('patient_id', p.id, 'visit_id', v.id, 'name', p.full_name, 'mrn', p.mrn) ORDER BY lower(p.full_name), v.id)
    FROM public.visits v JOIN public.patients p ON p.tenant_id = v.tenant_id AND p.id = v.patient_id
   WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id
     AND (v.checked_in_at AT TIME ZONE coalesce((SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id), 'Asia/Jakarta'))::date
         >= public.safety_today(a.tenant_id, a.branch_id) - 7), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- ── incident_prefill: what Catat Insiden takes from a stopped treatment or a clinical complaint. Reads only; nothing is reported by it. ──
CREATE FUNCTION public.incident_prefill(p_execution uuid, p_complaint uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_reader(ARRAY['doctor','nurse','therapist','pharmacist','facility_head']);
  r record;
BEGIN
  IF num_nonnulls(p_execution, p_complaint) <> 1 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: source' USING ERRCODE = '22023';
  END IF;
  IF p_execution IS NOT NULL THEN
    SELECT e.id, e.visit_id, v.patient_id, coalesce(e.finished_at, e.started_at) AS at, cv.name AS treatment, e.outcome, e.stop_reason AS text INTO r
      FROM public.treatment_executions e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
      JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
     WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.id = p_execution AND a.role IN ('doctor','nurse','therapist','facility_head');
  ELSE
    SELECT c.id, CASE WHEN v.patient_id = c.patient_id THEN c.visit_id END AS visit_id, c.patient_id, c.created_at AS at, NULL::text AS treatment, NULL::text AS outcome, c.summary AS text INTO r
      FROM public.complaint_tasks c LEFT JOIN public.visits v ON v.tenant_id = c.tenant_id AND v.id = c.visit_id
     WHERE c.tenant_id = a.tenant_id AND c.branch_id = a.branch_id AND c.id = p_complaint AND c.kind = 'klinis' AND public.complaint_readable(c.tenant_id, c.branch_id, c.kind);
  END IF;
  IF r.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: source not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', CASE WHEN p_execution IS NULL THEN 'complaint_task' ELSE 'treatment_execution' END, r.id, 'success', 'incident_prefill');
  RETURN (SELECT jsonb_strip_nulls(jsonb_build_object('patient_id', p.id, 'visit_id', r.visit_id, 'name', p.full_name, 'mrn', p.mrn, 'at', r.at, 'treatment', r.treatment, 'outcome', r.outcome, 'text', r.text,
            'recorded', EXISTS (SELECT 1 FROM public.clinical_incidents i WHERE i.tenant_id = a.tenant_id AND (i.execution_id = p_execution OR i.complaint_id = p_complaint))))
            FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = r.patient_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.incident_prefill(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.incident_prefill(uuid, uuid) TO clinic_app;--> statement-breakpoint

-- What names a person becomes "[disamarkan]": e-mail addresses, Indonesian mobile and identity numbers, the record number, every whole name in p_names, and
-- each word of a name: three letters or more in any case, two letters only when written with a capital ("Na", "NA"), as "di" or "ke" is an ordinary word.
-- It cannot know every name in free text: the page asks to read the sheet before it leaves the clinic.
CREATE FUNCTION public.incident_masked(p_text text, p_names text[], p_mrn text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w text;
BEGIN
  p_text := regexp_replace(p_text, '[[:alnum:]._%+-]+@[[:alnum:].-]+', '[disamarkan]', 'g');
  p_text := regexp_replace(p_text, '(\+62|\m62|\m0)[ ().-]*8([ .-]*\d){7,11}\M|\m\d{16}\M', '[disamarkan]', 'g');
  IF p_mrn IS NOT NULL THEN
    p_text := regexp_replace(p_text, regexp_replace(p_mrn, '([^[:alnum:]])', '\\\1', 'g'), '[disamarkan]', 'gi');
  END IF;
  FOR w IN SELECT x FROM (SELECT DISTINCT btrim(regexp_replace(n, '[^[:alnum:]]+', ' ', 'g')) x FROM unnest(p_names) n) y WHERE x ~ ' ' ORDER BY length(x) DESC LOOP
    p_text := regexp_replace(p_text, '\m' || replace(w, ' ', '[^[:alnum:]]+') || '\M', '[disamarkan]', 'gi');
  END LOOP;
  FOR w IN SELECT DISTINCT x FROM unnest(p_names) n CROSS JOIN LATERAL regexp_split_to_table(n, '[^[:alnum:]]+') x WHERE length(x) >= 2 LOOP
    p_text := CASE WHEN length(w) > 2 THEN regexp_replace(p_text, '\m' || w || '\M', '[disamarkan]', 'gi')
                   ELSE regexp_replace(p_text, '\m(' || initcap(w) || '|' || upper(w) || ')\M', '[disamarkan]', 'g') END;
  END LOOP;
  RETURN regexp_replace(p_text, '(\[disamarkan\])([[:space:].,]*\[disamarkan\])+', '[disamarkan]', 'g');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.incident_masked(text, text[], text) FROM PUBLIC;--> statement-breakpoint

-- ── incident_print: one page for the clinic's file, or the version that leaves the clinic (no names, no record number). Audited like opening it. ──
CREATE FUNCTION public.incident_print(p_incident uuid, p_outside boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_reader(ARRAY['facility_head','owner','auditor']);
  i public.clinical_incidents;
  v jsonb;
  v_names text[];
  k text;
BEGIN
  SELECT * INTO i FROM public.clinical_incidents x WHERE x.tenant_id = a.tenant_id AND x.id = p_incident;
  IF NOT FOUND OR NOT public.app_branch_allowed(i.branch_id) OR a.role = 'facility_head' AND a.branch_id IS DISTINCT FROM i.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: incident not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'clinical_incident', i.id, 'success', CASE WHEN p_outside THEN 'incident_print_outside' ELSE 'incident_print' END);
  v := public.incident_json(i, true, NOT coalesce(p_outside, true) AND a.role = 'facility_head') || jsonb_build_object('outside', coalesce(p_outside, true),
    'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = i.tenant_id), 'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id),
    'address', (SELECT b.address FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id),
    'printed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'reports', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('channel', l.channel, 'recipient', l.recipient, 'due_on', l.due_on, 'batch_no', l.batch_no, 'sent_on', l.sent_on, 'reference', l.reference)) ORDER BY l.added_at, l.id)
      FROM public.clinical_incident_reports l WHERE l.tenant_id = i.tenant_id AND l.incident_id = i.id AND l.withdrawn_at IS NULL), '[]'::jsonb));
  IF coalesce(p_outside, true) THEN
    SELECT array_agg(n) INTO v_names FROM (
      SELECT p.full_name AS n FROM public.patients p WHERE p.tenant_id = i.tenant_id AND p.id = ANY (public.patient_cluster(i.tenant_id, public.patient_canonical(i.tenant_id, i.patient_id)))
      UNION SELECT s.display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND (s.id IN (i.reported_by, i.officer_id) OR EXISTS (
        SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = i.tenant_id AND e.visit_id = i.visit_id AND s.id IN (e.performer_staff_id, e.assisting_staff_id, e.supervisor_staff_id))
        OR EXISTS (SELECT 1 FROM public.examinations m WHERE m.tenant_id = i.tenant_id AND m.visit_id = i.visit_id AND s.id IN (m.author_id, m.signed_by)))
      UNION SELECT i.reviewer_name) x WHERE n IS NOT NULL;
    FOREACH k IN ARRAY ARRAY['summary','immediate_response','investigation','root_cause','corrective_action'] LOOP
      IF v ? k THEN
        v := jsonb_set(v, ARRAY[k], to_jsonb(public.incident_masked(v ->> k, v_names, (SELECT p.mrn FROM public.patients p WHERE p.tenant_id = i.tenant_id AND p.id = i.patient_id))));
      END IF;
    END LOOP;
    v := v - ARRAY['reported_name','officer_name','reviewer_name','patient_id','patient_name','patient_mrn','complaint_id','mine','printed_by'];
  END IF;
  RETURN v;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.incident_print(uuid, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.incident_print(uuid, boolean) TO clinic_app;--> statement-breakpoint

-- ── 2. The question on a MERAH complaint ─────────────────────────────────────────────────────────────────────────
-- {ask, recorded, incident_id? (only when this reader may open it), reason?}. ask: MERAH, no incident and no answer yet.
CREATE FUNCTION public.complaint_incident_state(p_task uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_reader(ARRAY['doctor','nurse','pharmacist','facility_head']);
  t public.complaint_tasks;
  i public.clinical_incidents;
  n public.complaint_incident_answers;
BEGIN
  SELECT * INTO t FROM public.complaint_tasks x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_task;
  IF NOT FOUND OR NOT public.complaint_readable(t.tenant_id, t.branch_id, t.kind) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: complaint not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO i FROM public.clinical_incidents x WHERE x.tenant_id = t.tenant_id AND x.complaint_id = t.id ORDER BY x.reported_at, x.id LIMIT 1;
  SELECT * INTO n FROM public.complaint_incident_answers x WHERE x.tenant_id = t.tenant_id AND x.task_id = t.id;
  RETURN jsonb_strip_nulls(jsonb_build_object('ask', t.triage IS NOT DISTINCT FROM 'merah' AND i.id IS NULL AND n.id IS NULL, 'recorded', i.id IS NOT NULL,
    'incident_id', CASE WHEN a.role = 'facility_head' OR i.reported_by = a.staff_id THEN i.id END, 'reason', n.reason,
    'answered_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = n.tenant_id AND s.id = n.answered_by), 'answered_at', n.answered_at));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_incident_state(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complaint_incident_state(uuid) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.complaint_incident_decline(p_task uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['doctor','nurse','pharmacist','facility_head'], NULLIF(current_setting('app.active_branch_id', true), '')::uuid);
  t public.complaint_tasks;
  v_id uuid;
BEGIN
  SELECT * INTO t FROM public.complaint_tasks x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_task FOR UPDATE;
  IF NOT FOUND OR NOT public.complaint_readable(t.tenant_id, t.branch_id, t.kind) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: complaint not found' USING ERRCODE = 'P0002';
  END IF;
  IF t.triage IS DISTINCT FROM 'merah' OR EXISTS (SELECT 1 FROM public.clinical_incidents i WHERE i.tenant_id = t.tenant_id AND i.complaint_id = t.id)
     OR EXISTS (SELECT 1 FROM public.complaint_incident_answers n WHERE n.tenant_id = t.tenant_id AND n.task_id = t.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: incident_answered' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.complaint_incident_answers (tenant_id, branch_id, task_id, reason, answered_by, answered_as)
  VALUES (t.tenant_id, t.branch_id, t.id, public.safety_text(p, 'reason', 3, 500, true), a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'complaint_task', t.id, 'success', 'complaint_not_incident');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_incident_decline(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complaint_incident_decline(uuid, jsonb) TO clinic_app;--> statement-breakpoint


-- ── 3. Logbook ──────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.logbook_readable(p_tenant uuid, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(public.stock_member_now(p_tenant) AND public.app_branch_allowed(p_branch) AND (
      public.app_role_in(ARRAY['owner','admin_pusat','auditor'])
      OR public.app_role_in(ARRAY['doctor','nurse','therapist','manager','facility_head','pharmacist'])
         AND p_branch = NULLIF(current_setting('app.active_branch_id', true), '')::uuid AND EXISTS (
        SELECT 1 FROM public.staff_branches sb
         WHERE sb.tenant_id = p_tenant AND sb.staff_id = public.app_staff_id() AND sb.role = public.app_acting_role() AND sb.branch_id = p_branch)), false)
$$;--> statement-breakpoint

-- Who writes which kind (kit: check, opened, decision).
CREATE FUNCTION public.logbook_writes(p_role text, p_kind text, p_event text DEFAULT NULL) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(CASE
    WHEN p_kind IN ('sterilization','calibration','maintenance','b3_waste','waste_stored') THEN p_role IN ('doctor','nurse','therapist','manager')
    WHEN p_kind = 'temperature' THEN p_role IN ('doctor','nurse','therapist','manager','pharmacist')
    WHEN p_kind = 'emergency_kit' THEN CASE p_event WHEN 'check' THEN p_role IN ('doctor','nurse','pharmacist') WHEN 'opened' THEN p_role IN ('doctor','nurse','therapist','pharmacist')
                                                    WHEN 'decision' THEN p_role = 'facility_head' END END, false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.logbook_writes(text, text, text) FROM PUBLIC;--> statement-breakpoint

-- The last day stored medical waste may stay (CLINICAL waste, PermenLHK P.56/2015 Pasal 8: infectious, sharps and pathological 2 days above 0 degrees, 90 days at
-- or below 0; other B3 180 days below 50 kg a day). PROVISIONAL: the environment office or a lawyer confirms. 'other' takes the strict value. The
-- result is written on the row, so a later change never moves an old one.
CREATE FUNCTION public.waste_store_until(p_category text, p_storage text, p_on date) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_on + CASE WHEN p_category IN ('pharmaceutical','chemical') THEN 180 WHEN p_storage = 'frozen' THEN 90 ELSE 2 END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.waste_store_until(text, text, date) FROM PUBLIC;--> statement-breakpoint

-- Stored waste still in the clinic: not corrected by a newer row and not taken by a handover that stands. A corrected handover takes nothing any more: its
-- correction names again what went along. That no two standing handovers take the same waste is held by logbook_record under the lock of the clinic.
CREATE FUNCTION public.waste_taken(p_tenant uuid, p_entry uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.waste_handover_items x WHERE x.tenant_id = p_tenant AND x.stored_id = p_entry
                    AND NOT EXISTS (SELECT 1 FROM public.logbook_entries c WHERE c.tenant_id = p_tenant AND c.corrects = x.handover_id))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.waste_taken(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.waste_open(p_tenant uuid, p_entry uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.logbook_entries c WHERE c.tenant_id = p_tenant AND c.corrects = p_entry)
     AND NOT public.waste_taken(p_tenant, p_entry)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.waste_open(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE INDEX "logbook_entries_corrects_idx" ON "logbook_entries" USING btree ("tenant_id","corrects") WHERE "logbook_entries"."corrects" is not null;--> statement-breakpoint

-- When an entry was first written: of a correction, the time of the row at the start of its chain. A correction made in the afternoon says what was seen in
-- the morning, so it never stands after what happened in between.
CREATE FUNCTION public.logbook_first_at(p_tenant uuid, p_entry uuid) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH RECURSIVE c AS (
    SELECT e.corrects, e.recorded_at FROM public.logbook_entries e WHERE e.tenant_id = p_tenant AND e.id = p_entry
    UNION ALL SELECT e.corrects, e.recorded_at FROM c JOIN public.logbook_entries e ON e.tenant_id = p_tenant AND e.id = c.corrects)
  SELECT min(recorded_at) FROM c
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.logbook_first_at(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.logbook_record(p_key text, p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['doctor','nurse','therapist','manager','pharmacist','facility_head'], p_branch);
  v_kind text := p ->> 'kind';
  v_on date;
  v_device uuid;
  v_room uuid;
  v_corrects uuid;
  v_qty bigint;
  v_id uuid;
  v_event text := CASE WHEN p ->> 'kind' = 'emergency_kit' THEN p ->> 'event' END;
  v_patient uuid;
  v_place public.temperature_places;
  v_low smallint;
  v_high smallint;
  v_now smallint;
  v_out boolean;
  v_closes uuid[];
  v_known boolean := false;
  k text;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(v_kind, '') NOT IN ('sterilization','calibration','maintenance','b3_waste','waste_stored','emergency_kit','temperature')
     OR v_kind = 'emergency_kit' AND coalesce(v_event, '') NOT IN ('check','opened','decision') THEN
    IF NOT public.logbook_writes(a.role, 'sterilization') AND a.role <> 'pharmacist' THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: role may not write the logbook' USING ERRCODE = '42501';
    END IF;
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  IF NOT public.logbook_writes(a.role, v_kind, v_event) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not write this log' USING ERRCODE = '42501';
  END IF;
  v_on := public.safety_date(p, 'performed_on');
  IF v_on > public.safety_today(a.tenant_id, a.branch_id) OR v_on < public.safety_today(a.tenant_id, a.branch_id) - 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: performed_on' USING ERRCODE = '22023';
  END IF;
  IF p ? 'device_id' AND p ->> 'device_id' IS NOT NULL THEN
    SELECT d.id INTO v_device FROM public.branch_devices d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.id::text = p ->> 'device_id';
    IF v_device IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: device not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  IF p ? 'room_id' AND p ->> 'room_id' IS NOT NULL THEN
    SELECT r.id INTO v_room FROM public.rooms r WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND r.id::text = p ->> 'room_id';
    IF v_room IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: room not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  IF p ? 'corrects' AND p ->> 'corrects' IS NOT NULL THEN
    SELECT e.id, coalesce(e.out_of_range, false) OR coalesce(NOT (e.kit_complete AND e.kit_sealed), false) INTO v_corrects, v_known FROM public.logbook_entries e WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.id::text = p ->> 'corrects' AND e.kind = v_kind AND e.kit_event IS NOT DISTINCT FROM v_event;
    IF v_corrects IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: entry not found' USING ERRCODE = 'P0002';
    END IF;
    -- One correction per entry: the second would leave two rows that both count.
    IF EXISTS (SELECT 1 FROM public.logbook_entries c WHERE c.tenant_id = a.tenant_id AND c.corrects = v_corrects) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: entry_corrected' USING ERRCODE = '55000';
    END IF;
    IF public.waste_taken(a.tenant_id, v_corrects) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: waste_handed_over' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF v_kind IN ('calibration','maintenance') AND v_device IS NULL OR v_kind NOT IN ('sterilization','calibration','maintenance') AND v_device IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: device_id' USING ERRCODE = '22023';
  END IF;
  IF v_room IS NOT NULL AND v_kind <> 'sterilization' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: room_id' USING ERRCODE = '22023';
  END IF;
  IF v_kind = 'sterilization' AND (coalesce(p ->> 'method', '') NOT IN ('autoclave','chemical','uv','other') OR jsonb_typeof(p -> 'passed') IS DISTINCT FROM 'boolean') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: sterilization' USING ERRCODE = '22023';
  END IF;
  IF v_kind IN ('calibration','maintenance') AND coalesce(p ->> 'result', '') NOT IN ('ok','adjusted','out_of_service') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: result' USING ERRCODE = '22023';
  END IF;
  IF v_kind IN ('b3_waste','waste_stored') THEN
    IF coalesce(p ->> 'waste_category', '') NOT IN ('infectious','sharps','pharmaceutical','chemical','other') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: waste_category' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(p -> 'quantity_grams') IS DISTINCT FROM 'number' OR (p ->> 'quantity_grams') !~ '^\d{1,9}$' OR (p ->> 'quantity_grams')::bigint NOT BETWEEN 1 AND 100000000 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: quantity_grams' USING ERRCODE = '22023';
    END IF;
    v_qty := (p ->> 'quantity_grams')::bigint;
  END IF;
  IF v_kind = 'waste_stored' AND coalesce(p ->> 'storage', '') NOT IN ('normal','frozen') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: storage' USING ERRCODE = '22023';
  END IF;
  -- The stored waste this handover takes away: open rows of this branch, of the same category. A correction names the whole list again and may name what the
  -- corrected handover took; a caller that names none (the image before 0227) keeps what fits the category.
  IF v_kind = 'b3_waste' AND p ? 'closes' THEN
    IF jsonb_typeof(p -> 'closes') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'closes') > 200 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: closes' USING ERRCODE = '22023';
    END IF;
    SELECT array_agg(e.id ORDER BY e.id) INTO v_closes FROM public.logbook_entries e
     WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.kind = 'waste_stored' AND e.waste_category = p ->> 'waste_category' AND e.performed_on <= v_on
       AND e.id::text IN (SELECT jsonb_array_elements_text(p -> 'closes')) AND (public.waste_open(e.tenant_id, e.id)
         OR EXISTS (SELECT 1 FROM public.waste_handover_items x WHERE x.tenant_id = e.tenant_id AND x.stored_id = e.id AND x.handover_id = v_corrects));
    IF coalesce(cardinality(v_closes), 0) <> jsonb_array_length(p -> 'closes') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: waste_closed' USING ERRCODE = '55000';
    END IF;
  ELSIF v_kind = 'b3_waste' AND v_corrects IS NOT NULL THEN
    SELECT array_agg(e.id ORDER BY e.id) INTO v_closes FROM public.waste_handover_items x JOIN public.logbook_entries e ON e.tenant_id = x.tenant_id AND e.id = x.stored_id
     WHERE x.tenant_id = a.tenant_id AND x.handover_id = v_corrects AND e.waste_category = p ->> 'waste_category' AND e.performed_on <= v_on;
  END IF;
  IF v_event = 'check' THEN
    IF jsonb_typeof(p -> 'complete') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p -> 'sealed') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: kit' USING ERRCODE = '22023';
    END IF;
  ELSIF v_event = 'decision' AND jsonb_typeof(p -> 'continue') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: continue' USING ERRCODE = '22023';
  ELSIF v_event = 'opened' AND nullif(p ->> 'patient_id', '') IS NOT NULL THEN
    SELECT v.patient_id INTO v_patient FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.patient_id::text = p ->> 'patient_id' LIMIT 1;
    IF v_patient IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  IF v_kind = 'temperature' THEN
    SELECT x.* INTO v_place FROM public.temperature_places x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id::text = p ->> 'place_id' AND (x.active OR v_corrects IS NOT NULL);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: place not found' USING ERRCODE = 'P0002';
    END IF;
    IF coalesce(p ->> 'slot', '') NOT IN ('morning','evening') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: slot' USING ERRCODE = '22023';
    END IF;
    FOREACH k IN ARRAY ARRAY['low','high','now'] LOOP
      IF jsonb_typeof(p -> k) IS DISTINCT FROM 'number' OR (p ->> k) !~ '^-?\d{1,3}$' THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: temperature' USING ERRCODE = '22023';
      END IF;
    END LOOP;
    v_low := (p ->> 'low')::smallint; v_high := (p ->> 'high')::smallint; v_now := (p ->> 'now')::smallint;
    IF NOT (v_low <= v_now AND v_now <= v_high AND v_low >= -900 AND v_high <= 900) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: temperature' USING ERRCODE = '22023';
    END IF;
    v_out := coalesce(v_low < v_place.limit_low, false) OR coalesce(v_high > v_place.limit_high, false);
  END IF;
  INSERT INTO public.logbook_entries (tenant_id, branch_id, kind, performed_on, device_id, room_id, cycle_no, method, items_text, passed, result, performer_name,
                                      certificate_no, waste_category, quantity_grams, handler_name, handover_ref, note, corrects, command_key, recorded_by, recorded_as,
                                      kit_event, kit_complete, kit_sealed, nearest_expiry, kit_continue, place_id, reading_slot, temp_low, temp_high, temp_now, limit_low, limit_high, out_of_range, storage, store_until)
  VALUES (a.tenant_id, a.branch_id, v_kind, v_on, v_device, v_room,
          CASE WHEN v_kind = 'sterilization' THEN public.safety_text(p, 'cycle_no', 1, 40, false) END,
          CASE WHEN v_kind = 'sterilization' THEN p ->> 'method' END,
          CASE WHEN v_kind = 'sterilization' THEN public.safety_text(p, 'items', 2, 500, true)
               WHEN v_event = 'opened' OR v_event = 'check' THEN public.safety_text(p, 'items', 2, 500, v_event = 'opened' OR NOT (p ->> 'complete')::boolean) END,
          CASE WHEN v_kind = 'sterilization' THEN (p ->> 'passed')::boolean END,
          CASE WHEN v_kind IN ('calibration','maintenance') THEN p ->> 'result' END,
          CASE WHEN v_kind IN ('calibration','maintenance') THEN public.safety_text(p, 'performer_name', 2, 120, true) END,
          CASE WHEN v_kind IN ('calibration','maintenance') THEN public.safety_text(p, 'certificate_no', 1, 80, false) END,
          CASE WHEN v_kind IN ('b3_waste','waste_stored') THEN p ->> 'waste_category' END, v_qty,
          CASE WHEN v_kind = 'b3_waste' THEN public.safety_text(p, 'handler_name', 2, 120, true) END,
          CASE WHEN v_kind = 'b3_waste' THEN public.safety_text(p, 'handover_ref', 1, 80, true) END,
          public.safety_text(p, 'note', 3, 500, v_event IS NOT DISTINCT FROM 'decision'), v_corrects, p_key, a.staff_id, a.role,
          v_event, CASE WHEN v_event = 'check' THEN (p ->> 'complete')::boolean END, CASE WHEN v_event = 'check' THEN (p ->> 'sealed')::boolean END,
          CASE WHEN v_event = 'check' AND nullif(p ->> 'nearest_expiry', '') IS NOT NULL THEN public.safety_date(p, 'nearest_expiry') END, CASE WHEN v_event = 'decision' THEN (p ->> 'continue')::boolean END,
          v_place.id, CASE WHEN v_kind = 'temperature' THEN p ->> 'slot' END, v_low, v_high, v_now, v_place.limit_low, v_place.limit_high, v_out,
          CASE WHEN v_kind = 'waste_stored' THEN p ->> 'storage' END, CASE WHEN v_kind = 'waste_stored' THEN public.waste_store_until(p ->> 'waste_category', p ->> 'storage', v_on) END)
  RETURNING id INTO v_id;
  IF v_kind IN ('calibration','maintenance') AND v_corrects IS NULL THEN
    UPDATE public.device_schedules s SET next_due_on = greatest(s.next_due_on, v_on + s.interval_days)
     WHERE s.tenant_id = a.tenant_id AND s.device_id = v_device AND s.kind = v_kind;
  END IF;
  IF v_patient IS NOT NULL THEN
    INSERT INTO public.logbook_entry_patients (tenant_id, entry_id, patient_id) VALUES (a.tenant_id, v_id, v_patient);
  END IF;
  INSERT INTO public.waste_handover_items (tenant_id, handover_id, stored_id) SELECT a.tenant_id, v_id, x FROM unnest(v_closes) x;
  -- The pharmacist and the facility head are told the same day (ids only); a correction tells them when it shows a
  -- problem the corrected row did not have, and nobody again for one already told.
  IF (v_corrects IS NULL AND v_event = 'opened') OR NOT v_known AND (v_out OR v_event = 'check' AND NOT ((p ->> 'complete')::boolean AND (p ->> 'sealed')::boolean)) THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
    SELECT a.tenant_id, CASE WHEN v_event = 'opened' THEN 'kit_opened' WHEN v_event = 'check' THEN 'kit_problem' ELSE 'temperature_out' END, x, a.branch_id, 'logbook_entry', v_id, a.staff_id
      FROM unnest(ARRAY['pharmacist','facility_head']) x;
  END IF;
  PERFORM public.audit_append('settings_change', 'logbook_entry', v_id, 'success', 'logbook_' || replace(v_kind, 'b3_', ''));
  RETURN v_id;
END
$$;--> statement-breakpoint

-- The kit of a branch today: {checked, check_id, checked_on, due_on, nearest_expiry, problems: [late, incomplete, seal_broken, expired, opened], decision?}.
-- Without a first check the clinic has not started this log: checked = false and no problem is claimed. It warns, it never blocks (CLINICAL-30).
CREATE FUNCTION public.safety_kit_state(p_tenant uuid, p_branch uuid, p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.logbook_entries;
  d public.logbook_entries;
  v text[] := '{}';
BEGIN
  SELECT * INTO c FROM public.logbook_entries e WHERE e.tenant_id = p_tenant AND e.branch_id = p_branch AND e.kind = 'emergency_kit' AND e.kit_event = 'check'
     AND NOT EXISTS (SELECT 1 FROM public.logbook_entries n WHERE n.tenant_id = e.tenant_id AND n.corrects = e.id) ORDER BY e.performed_on DESC, public.logbook_first_at(e.tenant_id, e.id) DESC, e.id DESC LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('checked', false, 'problems', '[]'::jsonb);
  END IF;
  IF (c.performed_on + interval '1 month')::date < p_today THEN v := v || 'late'::text; END IF;
  IF NOT c.kit_complete THEN v := v || 'incomplete'::text; END IF;
  IF NOT c.kit_sealed THEN v := v || 'seal_broken'::text; END IF;
  IF c.nearest_expiry < p_today THEN v := v || 'expired'::text; END IF;
  IF EXISTS (SELECT 1 FROM public.logbook_entries o WHERE o.tenant_id = p_tenant AND o.branch_id = p_branch AND o.kind = 'emergency_kit' AND o.kit_event = 'opened' AND o.performed_on >= c.performed_on
               AND NOT EXISTS (SELECT 1 FROM public.logbook_entries n WHERE n.tenant_id = o.tenant_id AND n.corrects = o.id)
               AND (o.performed_on, public.logbook_first_at(o.tenant_id, o.id)) > (c.performed_on, public.logbook_first_at(c.tenant_id, c.id))) THEN v := v || 'opened'::text; END IF;
  SELECT * INTO d FROM public.logbook_entries e WHERE e.tenant_id = p_tenant AND e.branch_id = p_branch AND e.kind = 'emergency_kit' AND e.kit_event = 'decision' AND e.performed_on = p_today
     AND NOT EXISTS (SELECT 1 FROM public.logbook_entries n WHERE n.tenant_id = e.tenant_id AND n.corrects = e.id) ORDER BY e.recorded_at DESC, e.id DESC LIMIT 1;
  RETURN jsonb_strip_nulls(jsonb_build_object('checked', true, 'check_id', c.id, 'checked_on', c.performed_on, 'due_on', (c.performed_on + interval '1 month')::date, 'nearest_expiry', c.nearest_expiry,
    'problems', to_jsonb(v), 'decision', CASE WHEN d.id IS NOT NULL THEN jsonb_build_object('continue', d.kit_continue, 'note', d.note,
      'name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.recorded_by)) END));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.safety_kit_state(uuid, uuid, date) FROM PUBLIC;--> statement-breakpoint

-- For the treatment room: the kit of the active branch.
CREATE FUNCTION public.emergency_kit_notice() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_reader(ARRAY['doctor','nurse','therapist','pharmacist','facility_head']);
BEGIN
  RETURN public.safety_kit_state(a.tenant_id, a.branch_id, public.safety_today(a.tenant_id, a.branch_id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.emergency_kit_notice() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.emergency_kit_notice() TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.emergency_kit_list_set(p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['facility_head','pharmacist'], p_branch);
  v_id uuid;
BEGIN
  INSERT INTO public.emergency_kit_lists (tenant_id, branch_id, place, contents, set_by, set_as)
  VALUES (a.tenant_id, a.branch_id, public.safety_text(p, 'place', 2, 120, true), public.safety_text(p, 'contents', 3, 2000, true), a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'emergency_kit_list', v_id, 'success', 'emergency_kit_list_set');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.emergency_kit_list_set(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.emergency_kit_list_set(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- p: {id?, name, kind, low?, high?, active?}; degrees in tenths. The limits are written on each reading, so a change never re-judges an old one.
CREATE FUNCTION public.temperature_place_set(p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['pharmacist','facility_head'], p_branch);
  v_low smallint;
  v_high smallint;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(p ->> 'kind', '') NOT IN ('fridge','room','freezer') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p ->> 'low', '0') !~ '^-?\d{1,3}$' OR coalesce(p ->> 'high', '0') !~ '^-?\d{1,3}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: limits' USING ERRCODE = '22023';
  END IF;
  v_low := (p ->> 'low')::smallint; v_high := (p ->> 'high')::smallint;
  IF v_low IS NULL AND v_high IS NULL OR v_low >= v_high OR v_low < -900 OR v_high > 900 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: limits' USING ERRCODE = '22023';
  END IF;
  BEGIN
    IF nullif(p ->> 'id', '') IS NULL THEN
      INSERT INTO public.temperature_places (tenant_id, branch_id, name, kind, limit_low, limit_high, set_by)
      VALUES (a.tenant_id, a.branch_id, public.safety_text(p, 'name', 2, 80, true), p ->> 'kind', v_low, v_high, a.staff_id) RETURNING id INTO v_id;
    ELSE
      UPDATE public.temperature_places x SET name = public.safety_text(p, 'name', 2, 80, true), limit_low = v_low, limit_high = v_high, active = coalesce((p ->> 'active')::boolean, x.active),
             set_by = a.staff_id, set_at = clock_timestamp()
       WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id::text = p ->> 'id' AND x.kind = p ->> 'kind' RETURNING x.id INTO v_id;
      IF v_id IS NULL THEN
        RAISE EXCEPTION 'ERR_NOT_FOUND: place not found' USING ERRCODE = 'P0002';
      END IF;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: place_name' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'temperature_place', v_id, 'success', 'temperature_place_set');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.temperature_place_set(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.temperature_place_set(uuid, jsonb) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.logbook_read(p_branch uuid, p_kind text, p_limit integer, p_offset integer, p_more boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_reader(ARRAY['doctor','nurse','therapist','manager','facility_head','owner','admin_pusat','auditor','pharmacist']);
  v_today date;
BEGIN
  IF p_kind IS NOT NULL AND p_kind NOT IN ('sterilization','calibration','maintenance','b3_waste') AND NOT (p_more AND p_kind IN ('emergency_kit','temperature')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  IF p_branch IS NULL OR NOT public.logbook_readable(a.tenant_id, p_branch)
     OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_branch) THEN  -- review e891e890 P2-4
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := public.safety_today(a.tenant_id, p_branch);
  -- The kit log names who the kit was opened for, to the clinical roles only: written down like opening a record.
  IF p_more AND coalesce(p_kind, 'emergency_kit') = 'emergency_kit' AND a.role IN ('doctor','nurse','therapist','pharmacist','facility_head')
     AND EXISTS (SELECT 1 FROM public.logbook_entry_patients lp JOIN public.logbook_entries e ON e.tenant_id = lp.tenant_id AND e.id = lp.entry_id WHERE lp.tenant_id = a.tenant_id AND e.branch_id = p_branch) THEN
    PERFORM public.audit_append('clinical_read', 'logbook_entry', NULL, 'success', 'kit_patients_listed');
  END IF;
  RETURN jsonb_build_object(
    'role', a.role,
    'can_write', a.branch_id = p_branch AND (public.logbook_writes(a.role, coalesce(p_kind, 'sterilization')) OR public.logbook_writes(a.role, p_kind, 'check')),
    'can_schedule', a.role = 'manager' AND a.branch_id = p_branch,
    'today', v_today,
    'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'type', d.device_type, 'active', d.is_active,
        'schedules', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'kind', s.kind, 'interval_days', s.interval_days, 'next_due_on', s.next_due_on,
                                 'active', s.active, 'overdue', s.active AND d.is_active AND s.next_due_on < v_today) ORDER BY s.kind)
                               FROM public.device_schedules s WHERE s.tenant_id = d.tenant_id AND s.device_id = d.id), '[]'::jsonb))
        ORDER BY (EXISTS (SELECT 1 FROM public.device_schedules s WHERE s.tenant_id = d.tenant_id AND s.device_id = d.id AND s.active AND d.is_active AND s.next_due_on < v_today)) DESC,
                 NOT d.is_active, lower(d.label), d.id)
      FROM public.branch_devices d WHERE d.tenant_id = a.tenant_id AND d.branch_id = p_branch), '[]'::jsonb),
    'rooms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY lower(r.name), r.id)
      FROM public.rooms r WHERE r.tenant_id = a.tenant_id AND r.branch_id = p_branch AND r.is_active), '[]'::jsonb),
    'entries', coalesce((SELECT jsonb_agg(x.j ORDER BY x.performed_on DESC, x.id DESC) FROM (
      SELECT e.performed_on, e.id, jsonb_strip_nulls(jsonb_build_object('id', e.id, 'kind', e.kind, 'performed_on', e.performed_on,
               'device_id', e.device_id, 'device_label', d.label, 'room_id', e.room_id, 'room_name', r.name, 'cycle_no', e.cycle_no, 'method', e.method, 'items', e.items_text,
               'passed', e.passed, 'result', e.result, 'performer_name', e.performer_name, 'certificate_no', e.certificate_no,
               'waste_category', e.waste_category, 'quantity_grams', e.quantity_grams, 'handler_name', e.handler_name, 'handover_ref', e.handover_ref,
               'note', e.note, 'corrects', e.corrects, 'kit_event', e.kit_event, 'kit_complete', e.kit_complete, 'kit_sealed', e.kit_sealed, 'nearest_expiry', e.nearest_expiry, 'kit_continue', e.kit_continue,
               'place_id', e.place_id, 'place_name', (SELECT t.name FROM public.temperature_places t WHERE t.tenant_id = e.tenant_id AND t.id = e.place_id), 'slot', e.reading_slot,
               'temp_low', e.temp_low, 'temp_high', e.temp_high, 'temp_now', e.temp_now, 'limit_low', e.limit_low, 'limit_high', e.limit_high, 'out_of_range', e.out_of_range,
               'storage', e.storage, 'store_until', e.store_until, 'handed_over', CASE WHEN e.kind = 'waste_stored' THEN public.waste_taken(e.tenant_id, e.id) END,
               'closes', CASE WHEN p_more AND e.kind = 'b3_waste' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'category', w.waste_category, 'grams', w.quantity_grams, 'stored_on', w.performed_on, 'store_until', w.store_until, 'storage', w.storage) ORDER BY w.store_until, w.id), '[]'::jsonb)
                 FROM public.waste_handover_items h JOIN public.logbook_entries w ON w.tenant_id = h.tenant_id AND w.id = h.stored_id WHERE h.tenant_id = e.tenant_id AND h.handover_id = e.id) END,
               'patient_id', CASE WHEN a.role IN ('doctor','nurse','therapist','pharmacist','facility_head') THEN lp.patient_id END,
               'patient_name', CASE WHEN a.role IN ('doctor','nurse','therapist','pharmacist','facility_head') THEN (SELECT p.full_name FROM public.patients p WHERE p.tenant_id = lp.tenant_id AND p.id = lp.patient_id) END, 'corrected', EXISTS (SELECT 1 FROM public.logbook_entries c WHERE c.tenant_id = e.tenant_id AND c.corrects = e.id),
               'recorded_name', s.display_name, 'recorded_as', e.recorded_as, 'recorded_at', e.recorded_at)) AS j
        FROM public.logbook_entries e
        JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = e.recorded_by
        LEFT JOIN public.branch_devices d ON d.tenant_id = e.tenant_id AND d.id = e.device_id
        LEFT JOIN public.rooms r ON r.tenant_id = e.tenant_id AND r.id = e.room_id
        LEFT JOIN public.logbook_entry_patients lp ON lp.tenant_id = e.tenant_id AND lp.entry_id = e.id
       WHERE e.tenant_id = a.tenant_id AND e.branch_id = p_branch
         AND (p_kind IS NULL OR e.kind = p_kind OR p_kind = 'calibration' AND e.kind = 'maintenance' OR p_kind = 'b3_waste' AND e.kind = 'waste_stored')
         AND (p_more OR e.kind IN ('sterilization','calibration','maintenance','b3_waste'))
       ORDER BY e.performed_on DESC, e.id DESC LIMIT p_limit OFFSET p_offset) x), '[]'::jsonb))
    || CASE WHEN p_more THEN jsonb_build_object(
      'total', (SELECT count(*) FROM public.logbook_entries e WHERE e.tenant_id = a.tenant_id AND e.branch_id = p_branch
         AND (p_kind IS NULL OR e.kind = p_kind OR p_kind = 'calibration' AND e.kind = 'maintenance' OR p_kind = 'b3_waste' AND e.kind = 'waste_stored')
         AND (p_more OR e.kind IN ('sterilization','calibration','maintenance','b3_waste'))),
      'page_size', p_limit, 'can_place', a.role IN ('pharmacist','facility_head') AND a.branch_id = p_branch, 'can_decide', a.role = 'facility_head' AND a.branch_id = p_branch,
      'kit', public.safety_kit_state(a.tenant_id, p_branch, v_today),
      'kit_list', (SELECT jsonb_build_object('place', l.place, 'contents', l.contents, 'set_at', l.set_at, 'set_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = l.tenant_id AND s.id = l.set_by))
                     FROM public.emergency_kit_lists l WHERE l.tenant_id = a.tenant_id AND l.branch_id = p_branch ORDER BY l.set_at DESC, l.id DESC LIMIT 1),
      'places', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'kind', t.kind, 'low', t.limit_low, 'high', t.limit_high, 'active', t.active) ORDER BY NOT t.active, lower(t.name))
                     FROM public.temperature_places t WHERE t.tenant_id = a.tenant_id AND t.branch_id = p_branch), '[]'::jsonb),
      'stored', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'category', e.waste_category, 'grams', e.quantity_grams, 'stored_on', e.performed_on, 'store_until', e.store_until, 'storage', e.storage) ORDER BY e.store_until, e.id)
                     FROM public.logbook_entries e WHERE e.tenant_id = a.tenant_id AND e.branch_id = p_branch AND e.kind = 'waste_stored' AND public.waste_open(e.tenant_id, e.id)), '[]'::jsonb))
       ELSE '{}'::jsonb END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.logbook_read(uuid, text, integer, integer, boolean) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.logbook_overview(p_branch uuid, p_kind text) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.logbook_read(p_branch, p_kind, 200, 0, false)
$$;--> statement-breakpoint

-- Page p_page (from 1) of 50 entries, with the total and the new kinds.
CREATE FUNCTION public.logbook_overview(p_branch uuid, p_kind text, p_page integer) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.logbook_read(p_branch, p_kind, 50, 50 * (least(greatest(coalesce(p_page, 1), 1), 100000) - 1), true)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.logbook_overview(uuid, text, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.logbook_overview(uuid, text, integer) TO clinic_app;--> statement-breakpoint

-- ── The daily reminders of one clinic: kit check due or an item expired, waste one day (long terms: seven days) before its limit, an outside report past its
-- date. Once per case. Returns the number of cases told. ──
CREATE FUNCTION public.safety_reminder_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  b record;
  x record;
  k jsonb;
  v_today date;
  v_new uuid;
  v_sent integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'safety_reminder_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR b IN SELECT y.id FROM public.branches y JOIN public.tenants_registry r ON r.id = y.tenant_id AND r.lifecycle_state IN ('onboarding','live','suspended') WHERE y.tenant_id = p_tenant ORDER BY y.id LOOP
    v_today := coalesce(p_today, public.safety_today(p_tenant, b.id));
    k := public.safety_kit_state(p_tenant, b.id, v_today);
    FOR x IN
      SELECT 'kit_due' AS kind, 'kit_problem' AS type, (k ->> 'check_id')::uuid AS subject, 'logbook_entry' AS subject_kind, (k ->> 'due_on')::date AS due, ARRAY['pharmacist','facility_head'] AS roles WHERE k -> 'problems' ? 'late'
      UNION ALL SELECT 'kit_expiry', 'kit_problem', (k ->> 'check_id')::uuid, 'logbook_entry', (k ->> 'nearest_expiry')::date, ARRAY['pharmacist','facility_head'] WHERE k -> 'problems' ? 'expired'
      UNION ALL SELECT 'waste_near_limit', 'waste_near_limit', e.id, 'logbook_entry', e.store_until, ARRAY['manager','facility_head'] FROM public.logbook_entries e
        WHERE e.tenant_id = p_tenant AND e.branch_id = b.id AND e.kind = 'waste_stored' AND e.store_until - CASE WHEN e.store_until - e.performed_on > 7 THEN 7 ELSE 1 END <= v_today AND public.waste_open(e.tenant_id, e.id)
      UNION ALL SELECT 'incident_report_due', 'incident_report_due', l.incident_id, 'clinical_incident', l.due_on, CASE WHEN l.channel IN ('bpom_obat','bpom_kosmetik','kemenkes_alat') THEN ARRAY['facility_head','pharmacist'] ELSE ARRAY['facility_head'] END
        FROM public.clinical_incident_reports l WHERE l.tenant_id = p_tenant AND l.branch_id = b.id AND l.sent_on IS NULL AND l.withdrawn_at IS NULL AND l.due_on <= v_today
    LOOP
      v_new := NULL;
      INSERT INTO public.safety_alerts (tenant_id, kind, subject_id, due_on, alerted_on) VALUES (p_tenant, x.kind, x.subject, x.due, v_today) ON CONFLICT (tenant_id, kind, subject_id, due_on) DO NOTHING RETURNING id INTO v_new;
      CONTINUE WHEN v_new IS NULL;
      INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id) SELECT p_tenant, x.type, r, b.id, x.subject_kind, x.subject FROM unnest(x.roles) r;
      v_sent := v_sent + 1;
    END LOOP;
  END LOOP;
  RETURN v_sent;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.safety_reminder_scan_tenant(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.safety_reminder_scan_tenant(uuid, date) TO clinic_app;
