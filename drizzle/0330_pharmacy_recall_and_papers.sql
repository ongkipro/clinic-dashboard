-- 0330_pharmacy_recall_and_papers: q-pharma (DECIDED-q-pharma.md P14, P15, P17, P18).
-- Expand-only: two append-only tables, one empty column, one relaxed check, new bodies. Nothing is sent by the app: the pharmacist notes what was received and reported.
-- Contact times and outer limits: Peraturan BPOM 12/2026 art. 9, 10, 12(8), 13(4), 17(3)b; the contact times are house rules. Report of a destruction: Permenkes 5/2026 art. 89 to 93.
ALTER TABLE "prescriptions" ADD COLUMN "weight_kg" numeric;--> statement-breakpoint
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_weight_check" CHECK ("prescriptions"."weight_kg" is null or "prescriptions"."weight_kg" between 0.5 and 400 and scale("prescriptions"."weight_kg") <= 1);--> statement-breakpoint
-- P18: the doctor who wrote it may note that the patient buys it at an apotek
ALTER TABLE "prescription_copies" DROP CONSTRAINT "prescription_copies_check";--> statement-breakpoint
ALTER TABLE "prescription_copies" ADD CONSTRAINT "prescription_copies_check" CHECK ("prescription_copies"."purpose" in ('arsip','beli_lain') and ("prescription_copies"."as" = 'pharmacist' or "prescription_copies"."as" = 'doctor' and "prescription_copies"."purpose" = 'beli_lain') and "prescription_copies"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$');--> statement-breakpoint
-- P14: the letter behind a recall and when the goods went back; every save is a new row, the newest counts
CREATE TABLE "stock_recall_letters" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"recall_class" text,
	"letter_no" text,
	"letter_date" date,
	"return_by" date,
	"returned_on" date,
	"note" text,
	"command_key" text NOT NULL,
	"by" uuid NOT NULL,
	"as" text NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "stock_recall_letters_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "stock_recall_letters_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "stock_recall_letters_check" CHECK (num_nonnulls("stock_recall_letters"."recall_class", "stock_recall_letters"."letter_no", "stock_recall_letters"."letter_date", "stock_recall_letters"."return_by", "stock_recall_letters"."returned_on") > 0
      and ("stock_recall_letters"."recall_class" is null or "stock_recall_letters"."recall_class" in ('I','II','III')) and ("stock_recall_letters"."letter_no" is null or length(btrim("stock_recall_letters"."letter_no")) between 1 and 80)
      and ("stock_recall_letters"."return_by" is null or "stock_recall_letters"."letter_date" is null or "stock_recall_letters"."return_by" >= "stock_recall_letters"."letter_date") and ("stock_recall_letters"."note" is null or length(btrim("stock_recall_letters"."note")) between 3 and 300) and "stock_recall_letters"."as" = 'pharmacist' and "stock_recall_letters"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
CREATE INDEX "stock_recall_letters_batch_idx" ON "stock_recall_letters" USING btree ("tenant_id","batch_id","at");--> statement-breakpoint
ALTER TABLE "stock_recall_letters" ADD CONSTRAINT "stock_recall_letters_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_recall_letters" ADD CONSTRAINT "stock_recall_letters_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_recall_letters" ADD CONSTRAINT "stock_recall_letters_by_fk" FOREIGN KEY ("tenant_id","by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_recall_letters" ADD CONSTRAINT "stock_recall_letters_batch_fk" FOREIGN KEY ("tenant_id","branch_id","batch_id") REFERENCES "public"."stock_batches"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.stock_recall_letters ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.stock_recall_letters', 'branch-scoped', 'inventory', '{}', 'stock_recall_letter_save (src/modules/inventory/recall.ts)', 'the branch of the recalled batch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_recall_letters', 'never');--> statement-breakpoint
CREATE TRIGGER stock_recall_letters_no_truncate BEFORE TRUNCATE ON public.stock_recall_letters FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_recall_letters ENABLE ALWAYS TRIGGER stock_recall_letters_no_truncate;--> statement-breakpoint
CREATE TRIGGER stock_recall_letters_immutable BEFORE UPDATE OR DELETE ON public.stock_recall_letters FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_recall_letters ENABLE ALWAYS TRIGGER stock_recall_letters_immutable;--> statement-breakpoint
-- P15: to whom the destruction was reported, when and under which number; a correction is a new row
CREATE TABLE "stock_disposal_notices" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"disposal_id" uuid NOT NULL,
	"reported_to" text NOT NULL,
	"reported_on" date NOT NULL,
	"report_no" text,
	"command_key" text NOT NULL,
	"by" uuid NOT NULL,
	"as" text NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "stock_disposal_notices_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "stock_disposal_notices_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "stock_disposal_notices_check" CHECK (length(btrim("stock_disposal_notices"."reported_to")) between 3 and 120 and ("stock_disposal_notices"."report_no" is null or length(btrim("stock_disposal_notices"."report_no")) between 1 and 80) and "stock_disposal_notices"."as" = 'pharmacist' and "stock_disposal_notices"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
CREATE INDEX "stock_disposal_notices_disposal_idx" ON "stock_disposal_notices" USING btree ("tenant_id","disposal_id","at");--> statement-breakpoint
ALTER TABLE "stock_disposal_notices" ADD CONSTRAINT "stock_disposal_notices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_disposal_notices" ADD CONSTRAINT "stock_disposal_notices_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_disposal_notices" ADD CONSTRAINT "stock_disposal_notices_by_fk" FOREIGN KEY ("tenant_id","by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_disposal_notices" ADD CONSTRAINT "stock_disposal_notices_disposal_fk" FOREIGN KEY ("tenant_id","disposal_id") REFERENCES "public"."stock_disposals"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.stock_disposal_notices ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.stock_disposal_notices', 'branch-scoped', 'inventory', '{}', 'stock_disposal_notice_save (src/modules/inventory/papers/papers.ts)', 'the branch of the disposal');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_disposal_notices', 'never');--> statement-breakpoint
CREATE TRIGGER stock_disposal_notices_no_truncate BEFORE TRUNCATE ON public.stock_disposal_notices FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_disposal_notices ENABLE ALWAYS TRIGGER stock_disposal_notices_no_truncate;--> statement-breakpoint
CREATE TRIGGER stock_disposal_notices_immutable BEFORE UPDATE OR DELETE ON public.stock_disposal_notices FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_disposal_notices ENABLE ALWAYS TRIGGER stock_disposal_notices_immutable;--> statement-breakpoint
-- P14: when the patients of a recalled batch should have been called (house rule), and the outer limit of the letter. The one place to change them.
CREATE FUNCTION public.recall_times(p_class text, p_recalled date, p_letter date, OUT contact_by date, OUT outer_by date)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_class WHEN 'I' THEN p_recalled WHEN 'II' THEN public.working_day_after(p_recalled, 5) END,
         CASE WHEN p_letter IS NOT NULL THEN CASE p_class WHEN 'I' THEN public.working_day_after(p_letter, 40) WHEN 'II' THEN public.working_day_after(p_letter, 80) WHEN 'III' THEN public.working_day_after(p_letter, 120) END END
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_recall_letter_save(p_key text, p_batch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
  b public.stock_batches;
  v_today date;
  v_id uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'class' - 'letter_no' - 'letter_date' - 'return_by' - 'returned_on' - 'note' <> '{}'::jsonb
     OR EXISTS (SELECT 1 FROM unnest(ARRAY['letter_date','return_by','returned_on']) k WHERE p ? k AND coalesce(p ->> k, '') !~ '^\d{4}-\d{2}-\d{2}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: recall_letter' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF NOT FOUND OR b.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF b.state <> 'recalled' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_recalled' USING ERRCODE = '55000';
  END IF;
  v_today := public.stock_local_date(a.tenant_id, b.branch_id, clock_timestamp());
  BEGIN
    IF (p ->> 'letter_date')::date > v_today OR (p ->> 'returned_on')::date > v_today OR (p ->> 'returned_on')::date < (p ->> 'letter_date')::date THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: recall_dates' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.stock_recall_letters (tenant_id, branch_id, batch_id, recall_class, letter_no, letter_date, return_by, returned_on, note, command_key, by, "as")
    VALUES (b.tenant_id, b.branch_id, b.id, p ->> 'class', NULLIF(btrim(p ->> 'letter_no'), ''), (p ->> 'letter_date')::date, (p ->> 'return_by')::date, (p ->> 'returned_on')::date, NULLIF(btrim(p ->> 'note'), ''), p_key, a.staff_id, a.role)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
            WHEN check_violation OR datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: recall_letter' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'stock_batch', b.id, 'success', 'stock_recall_letter');
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_disposal_notice_save(p_key text, p_disposal uuid, p_to text, p_on date, p_no text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
  d public.stock_disposals;
  v_id uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: disposal_notice' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO d FROM public.stock_disposals x WHERE x.tenant_id = a.tenant_id AND x.id = p_disposal;
  IF NOT FOUND OR d.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: disposal not found' USING ERRCODE = 'P0002';
  END IF;
  IF d.state <> 'posted' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the disposal is not carried out' USING ERRCODE = '55000';
  END IF;
  IF p_on IS NULL OR NOT isfinite(p_on) OR p_on > public.stock_local_date(d.tenant_id, d.branch_id, clock_timestamp()) OR p_on < public.stock_local_date(d.tenant_id, d.branch_id, d.closed_at) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: disposal_notice_date' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.stock_disposal_notices (tenant_id, branch_id, disposal_id, reported_to, reported_on, report_no, command_key, by, "as")
    VALUES (d.tenant_id, d.branch_id, d.id, btrim(p_to), p_on, NULLIF(btrim(p_no), ''), p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
            WHEN check_violation OR not_null_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: disposal_notice' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'stock_disposal', d.id, 'success', 'stock_disposal_notice');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- P17: the weight on a draft; the doctor who writes it
CREATE FUNCTION public.prescription_weight_set(p_key text, p_rx uuid, p_weight numeric) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['doctor']);
  rx public.prescriptions := public.prescription_draft_locked(a.tenant_id, a.branch_id, a.staff_id, p_rx);
BEGIN
  IF p_weight IS NOT NULL AND NOT (p_weight BETWEEN 0.5 AND 400 AND scale(p_weight) <= 1) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: weight' USING ERRCODE = '22023';
  END IF;
  UPDATE public.prescriptions SET weight_kg = p_weight WHERE tenant_id = rx.tenant_id AND id = rx.id AND weight_kg IS DISTINCT FROM p_weight;
END
$$;--> statement-breakpoint
-- The weight measured in this visit, whole kilograms from the vital signs; the newest examination
CREATE FUNCTION public.visit_weight(p_tenant uuid, p_visit uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (e.vitals ->> 'berat_kg')::numeric FROM public.examinations e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.vitals ->> 'berat_kg' ~ '^\d{1,3}$' ORDER BY e.created_at DESC, e.id DESC LIMIT 1
$$;--> statement-breakpoint
-- P15: what was destroyed before this day is not asked for afterwards
DO $do$ BEGIN
  EXECUTE format($f$CREATE FUNCTION public.disposal_notice_from() RETURNS timestamptz LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT %L::timestamptz $$$f$, to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') || '+00');
END $do$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.disposal_notice_from(), public.recall_times(text, date, date), public.stock_recall_letter_save(text, uuid, jsonb), public.stock_disposal_notice_save(text, uuid, text, date, text),
  public.prescription_weight_set(text, uuid, numeric), public.visit_weight(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_recall_letter_save(text, uuid, jsonb), public.stock_disposal_notice_save(text, uuid, text, date, text), public.prescription_weight_set(text, uuid, numeric) TO clinic_app;--> statement-breakpoint
-- prescriptions_guard: from 0082. P17: the weight may change while it is a draft, nothing else with it.
CREATE OR REPLACE FUNCTION public.prescriptions_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'prescriptions are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'draft' THEN
      RAISE EXCEPTION 'a prescription opens as a draft' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.state = 'draft' AND NEW.weight_kg IS DISTINCT FROM OLD.weight_kg AND to_jsonb(NEW) - 'weight_kg' = to_jsonb(OLD) - 'weight_kg' THEN
    RETURN NEW;
  END IF;
  IF NEW.weight_kg IS DISTINCT FROM OLD.weight_kg OR (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.visit_id, NEW.patient_id, NEW.prescriber_staff_id, NEW.is_acute, NEW.command_key, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.visit_id, OLD.patient_id, OLD.prescriber_staff_id, OLD.is_acute, OLD.command_key, OLD.created_at)
     OR OLD.state = 'signed' OR NEW.state <> 'signed' THEN
    RAISE EXCEPTION 'a prescription keeps its identity and is signed once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- prescription_create: from 0154. P17: starts with the weight measured in this visit.
CREATE OR REPLACE FUNCTION public.prescription_create(p_key text, p_visit uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['doctor']);
  v public.visits := public.pharmacy_visit_locked(a.tenant_id, a.branch_id, p_visit);
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'is_acute' <> '{}'::jsonb OR p ? 'is_acute' AND jsonb_typeof(p -> 'is_acute') <> 'boolean' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: prescription' USING ERRCODE = '22023';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the visit is closed' USING ERRCODE = '55000';
  END IF;
  -- W4 fix A (REVIEW-W4-resep F1; 07:50 doctor "◐ prescribe", 19:91 Resep inside the examining doctor's UX-8 sheet): only the
  -- author of the visit's examination prescribes; another doctor of the branch, or a visit with no examination, is refused.
  IF NOT EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.author_id = a.staff_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the examining doctor prescribes' USING ERRCODE = '42501';
  END IF;
  BEGIN
    INSERT INTO public.prescriptions (tenant_id, branch_id, visit_id, patient_id, prescriber_staff_id, is_acute, command_key, weight_kg)
    VALUES (v.tenant_id, v.branch_id, v.id, public.patient_canonical(v.tenant_id, v.patient_id), a.staff_id, coalesce((p ->> 'is_acute')::boolean, false), p_key, public.visit_weight(v.tenant_id, v.id))
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a prescription with this key exists' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('sign', 'prescription', v_id, 'success', 'prescription_drafted');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- prescription_get: from 0253. P17: weight and age.
CREATE OR REPLACE FUNCTION public.prescription_get(p_rx uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist','doctor','facility_head','records_officer']);
  rx public.prescriptions;
BEGIN
  SELECT * INTO rx FROM public.prescriptions x WHERE x.tenant_id = a.tenant_id AND x.id = p_rx;
  IF NOT FOUND OR rx.branch_id <> a.branch_id OR NOT public.pharmacy_readable(rx.tenant_id, rx.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: prescription not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'prescription', rx.id, 'success', 'prescription_viewed');
  RETURN jsonb_build_object('id', rx.id, 'state', rx.state, 'is_acute', rx.is_acute, 'created_at', rx.created_at, 'signed_at', rx.signed_at, 'valid_until', rx.valid_until,
    'patient', public.pharmacy_patient_json(rx.tenant_id, rx.visit_id), 'weight_kg', rx.weight_kg, 'measured_kg', CASE WHEN rx.state = 'draft' THEN public.visit_weight(rx.tenant_id, rx.visit_id) END,
    'age', (SELECT extract(year FROM age(public.stock_local_date(rx.tenant_id, rx.branch_id, coalesce(rx.signed_at, clock_timestamp())), pt.birth_date))::integer FROM public.patients pt WHERE pt.tenant_id = rx.tenant_id AND pt.id = public.patient_canonical(rx.tenant_id, rx.patient_id)),
    -- a draft: how long it will hold when it is signed now
    'valid_days', CASE WHEN rx.state = 'draft' THEN public.prescription_days(rx, public.setting_value_at('SET-48', NULL, clock_timestamp())) END,
    'prescriber', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = rx.tenant_id AND s.id = rx.prescriber_staff_id),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'item', public.pharmacy_item_name(i.tenant_id, i.stock_item_id), 'signa', i.signa,
                                 'kfa_code', i.kfa_code, 'quantity', i.quantity, 'external_use', i.external_use, 'repeats', i.repeats, 'supply_days', i.supply_days,
                                 'handed', (SELECT coalesce(sum(d.quantity), 0) FROM public.dispensings d WHERE d.tenant_id = i.tenant_id AND d.prescription_item_id = i.id AND d.state = 'handed'),
                                 'dispensing', (SELECT jsonb_build_object('id', d.id, 'state', d.state) FROM public.dispensings d WHERE d.tenant_id = i.tenant_id AND d.prescription_item_id = i.id AND d.visit_id IS NOT NULL))
                                 ORDER BY i.added_at, i.id)
                         FROM public.prescription_items i WHERE i.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL), '[]'::jsonb));
END
$function$;--> statement-breakpoint
-- prescription_copy: from 0253. P17: age, sex, weight and address of the patient, the phone of the clinic. P18: the doctor who wrote it prints it for an apotek.
CREATE OR REPLACE FUNCTION public.prescription_copy(p_dispensing uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist','doctor']);
  rx public.prescriptions;
  b public.branches;
  v_today date;
BEGIN
  SELECT r.* INTO rx FROM public.dispensings d
    JOIN public.prescription_items i ON i.tenant_id = d.tenant_id AND i.id = d.prescription_item_id
    JOIN public.prescriptions r ON r.tenant_id = i.tenant_id AND r.id = i.prescription_id
   WHERE d.tenant_id = a.tenant_id AND d.id = p_dispensing AND d.branch_id = a.branch_id;
  IF NOT FOUND OR rx.branch_id <> a.branch_id OR a.role = 'doctor' AND rx.prescriber_staff_id <> a.staff_id OR rx.signed_at IS NULL OR NOT public.pharmacy_readable(rx.tenant_id, rx.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: prescription not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = rx.tenant_id AND x.id = rx.branch_id;
  v_today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  PERFORM public.audit_append('clinical_read', 'prescription', rx.id, 'success', 'prescription_copied');
  RETURN jsonb_build_object('id', rx.id, 'state', rx.state, 'signed_at', rx.signed_at, 'printed_at', clock_timestamp(),
    'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = rx.tenant_id), 'branch', b.name, 'address', b.address, 'licence_number', b.licence_number, 'phone', b.whatsapp_number, 'role', a.role,
    'weight_kg', rx.weight_kg, 'age', (SELECT extract(year FROM age(public.stock_local_date(rx.tenant_id, rx.branch_id, coalesce(rx.signed_at, clock_timestamp())), pt.birth_date))::integer FROM public.patients pt WHERE pt.tenant_id = rx.tenant_id AND pt.id = public.patient_canonical(rx.tenant_id, rx.patient_id)),
    'sex', (SELECT pt.sex FROM public.patients pt WHERE pt.tenant_id = rx.tenant_id AND pt.id = public.patient_canonical(rx.tenant_id, rx.patient_id)),
    'patient_address', (SELECT pt.address FROM public.patients pt WHERE pt.tenant_id = rx.tenant_id AND pt.id = public.patient_canonical(rx.tenant_id, rx.patient_id)),
    'patient', public.pharmacy_patient_json(rx.tenant_id, rx.visit_id),
    'birth_date', (SELECT pt.birth_date FROM public.visits v JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = v.patient_id
                    WHERE v.tenant_id = rx.tenant_id AND v.id = rx.visit_id),
    'prescriber', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = rx.tenant_id AND s.id = rx.prescriber_staff_id),
    'prescriber_sip', (SELECT c.number FROM public.staff_credentials c WHERE c.tenant_id = rx.tenant_id AND c.staff_id = rx.prescriber_staff_id AND c.kind = 'sip'
                          AND c.branch_id = rx.branch_id AND c.state = 'verified' ORDER BY c.valid_from DESC, c.id DESC LIMIT 1),
    'pharmacist', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'pharmacist_sipa', (SELECT c.number FROM public.staff_credentials c WHERE c.tenant_id = a.tenant_id AND a.role = 'pharmacist' AND c.staff_id = a.staff_id AND c.kind = 'sipa'
                          AND c.branch_id = rx.branch_id AND c.state = 'verified' AND c.valid_from <= v_today AND (c.expires_on IS NULL OR c.expires_on >= v_today)
                          ORDER BY c.valid_from DESC, c.id DESC LIMIT 1),
    'copies', coalesce((SELECT jsonb_agg(jsonb_build_object('purpose', c.purpose, 'at', c.at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.by)) ORDER BY c.at DESC, c.id DESC)
                          FROM public.prescription_copies c WHERE c.tenant_id = rx.tenant_id AND c.prescription_id = rx.id), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'item', public.pharmacy_item_name(i.tenant_id, i.stock_item_id), 'signa', i.signa,
                                 'quantity', i.quantity, 'external_use', i.external_use, 'repeats', i.repeats, 'supply_days', i.supply_days,
                                 'handed_quantity', (SELECT coalesce(sum(d.quantity), 0) FROM public.dispensings d WHERE d.tenant_id = i.tenant_id AND d.prescription_item_id = i.id AND d.state = 'handed'),
                                 'handed', EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = i.tenant_id AND d.prescription_item_id = i.id AND d.state = 'handed'))
                                 ORDER BY i.added_at, i.id)
                         FROM public.prescription_items i WHERE i.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL), '[]'::jsonb));
END
$function$;--> statement-breakpoint
-- prescription_copy_make: from 0266. P18: the doctor who wrote it may close the rest because the patient buys it at an apotek.
CREATE OR REPLACE FUNCTION public.prescription_copy_make(p_key text, p_dispensing uuid, p_purpose text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist','doctor']);
  rx public.prescriptions;
  d public.dispensings;
  v_one uuid;
  v_id uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_purpose IS NULL OR p_purpose NOT IN ('arsip','beli_lain') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: purpose' USING ERRCODE = '22023';
  END IF;
  SELECT r.* INTO rx FROM public.dispensings x JOIN public.prescription_items i ON i.tenant_id = x.tenant_id AND i.id = x.prescription_item_id
    JOIN public.prescriptions r ON r.tenant_id = i.tenant_id AND r.id = i.prescription_id WHERE x.tenant_id = a.tenant_id AND x.id = p_dispensing AND x.branch_id = a.branch_id;
  IF NOT FOUND OR rx.signed_at IS NULL OR a.role = 'doctor' AND rx.prescriber_staff_id <> a.staff_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: prescription not found' USING ERRCODE = 'P0002';
  END IF;
  IF a.role = 'doctor' AND p_purpose <> 'beli_lain' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not use the pharmacy' USING ERRCODE = '42501';
  END IF;
  IF p_purpose = 'beli_lain' THEN
    FOR v_one IN SELECT x.id FROM public.dispensings x JOIN public.prescription_items i ON i.tenant_id = x.tenant_id AND i.id = x.prescription_item_id
                  WHERE x.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND x.state IN ('queued','prepared') ORDER BY x.id LOOP
      d := public.dispensing_locked(a.tenant_id, a.branch_id, v_one);
      CONTINUE WHEN d.state NOT IN ('queued','prepared');
      IF d.invoice_line_id IS NOT NULL OR public.product_units_open(d) < ceil(d.quantity) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paid_waiting' USING ERRCODE = '55000';
      END IF;
      UPDATE public.dispensings SET state = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = a.staff_id, cancel_reason = 'Dibeli di tempat lain' WHERE tenant_id = d.tenant_id AND id = d.id;
      PERFORM public.pharmacy_visit_steps(d.tenant_id, d.visit_id);
    END LOOP;
    PERFORM 1 FROM public.prescriptions r WHERE r.tenant_id = rx.tenant_id AND r.id = rx.id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public.dispensings x JOIN public.prescription_items i ON i.tenant_id = x.tenant_id AND i.id = x.prescription_item_id
                WHERE x.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND x.state IN ('queued','prepared')) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paid_waiting' USING ERRCODE = '55000';
    END IF;
    UPDATE public.prescription_pickups SET state = 'cancelled', closed_by = a.staff_id, closed_at = clock_timestamp(), close_reason = 'Dibeli di tempat lain'
     WHERE tenant_id = rx.tenant_id AND prescription_id = rx.id AND state = 'waiting';
  END IF;
  BEGIN
    INSERT INTO public.prescription_copies (tenant_id, branch_id, prescription_id, purpose, command_key, by, "as")
    VALUES (rx.tenant_id, rx.branch_id, rx.id, p_purpose, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'prescription', rx.id, 'success', CASE WHEN p_purpose = 'beli_lain' THEN 'prescription_copy_elsewhere' ELSE 'prescription_copy_archive' END);
  RETURN v_id;
END
$$;--> statement-breakpoint
-- stock_recall_list: from 0221. P14: the letter, when to call the patients and the outer limit.
CREATE OR REPLACE FUNCTION public.stock_recall_list(p_query text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist','facility_head']);
  v_q text := lower(btrim(coalesce(p_query, '')));
BEGIN
  IF length(v_q) > 80 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: query' USING ERRCODE = '22023';
  END IF;
  -- Without a query: what is recalled or held. With one: any batch of the branch by batch number or product name.
  RETURN jsonb_build_object('today', public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp()), 'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'rows', coalesce((SELECT jsonb_agg(j ORDER BY o, e, id) FROM (
      SELECT CASE b.state WHEN 'recalled' THEN 0 WHEN 'active' THEN 2 ELSE 1 END AS o, b.expiry AS e, b.id,
             jsonb_build_object('id', b.id, 'name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry, 'state', b.state, 'quantity', b.quantity,
               'hold', (SELECT jsonb_build_object('reason', h.reason, 'at', h.at) FROM public.stock_batch_holds h
                         WHERE b.state <> 'active' AND h.tenant_id = b.tenant_id AND h.batch_id = b.id ORDER BY h.at DESC, h.id DESC LIMIT 1),
               'letter', CASE WHEN b.state = 'recalled' THEN (SELECT jsonb_build_object('class', l.recall_class, 'letter_no', l.letter_no, 'letter_date', l.letter_date, 'return_by', l.return_by, 'returned_on', l.returned_on, 'note', l.note,
                                   'contact_by', t.contact_by, 'outer_by', t.outer_by)
                                 FROM public.stock_recall_letters l CROSS JOIN LATERAL public.recall_times(l.recall_class, public.stock_local_date(b.tenant_id, b.branch_id, b.held_at), l.letter_date) t
                                WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id ORDER BY l.at DESC, l.id DESC LIMIT 1) END) AS j
        FROM public.stock_batches b JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE b.tenant_id = a.tenant_id AND b.branch_id = a.branch_id
         AND CASE WHEN v_q = '' THEN b.state <> 'active' ELSE strpos(lower(b.batch_no), v_q) > 0 OR strpos(lower(lb.name), v_q) > 0 END
       ORDER BY 1, 2, 3 LIMIT 101) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- stock_disposal_view: from 0165. P15: whether a carried out destruction was reported.
CREATE OR REPLACE FUNCTION public.stock_disposal_view(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
BEGIN
  RETURN jsonb_build_object(
    'disposals', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', x.id, 'batch_id', x.batch_id, 'batch_no', b.batch_no, 'name', lb.name, 'unit', i.unit,
               'quantity', x.quantity, 'value', x.value_rupiah, 'cause', x.cause, 'reason', x.reason, 'level', x.level, 'state', x.state,
               'approval_id', x.approval_id, 'reported', x.state = 'posted' AND EXISTS (SELECT 1 FROM public.stock_disposal_notices n WHERE n.tenant_id = x.tenant_id AND n.disposal_id = x.id),
               'report_due', x.state = 'posted' AND x.closed_at >= public.disposal_notice_from() AND (i.toxin OR public.registration_class(i.registration_no) IS NOT NULL)
                             AND NOT EXISTS (SELECT 1 FROM public.stock_disposal_notices n WHERE n.tenant_id = x.tenant_id AND n.disposal_id = x.id), 'requested_at', x.requested_at, 'vial', x.vial_id IS NOT NULL,
               'depot_name', (SELECT dp.name FROM public.depots dp WHERE dp.tenant_id = x.tenant_id AND dp.id = x.depot_id),
               'requested_by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.requested_by),
               'witness_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.witness_id))
             ORDER BY x.requested_at DESC, x.id DESC)
        FROM (SELECT * FROM public.stock_disposals y WHERE y.tenant_id = a.tenant_id AND y.branch_id = v_branch ORDER BY y.requested_at DESC, y.id DESC LIMIT 50) x
        JOIN public.stock_batches b ON b.tenant_id = x.tenant_id AND b.id = x.batch_id
        JOIN public.stock_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb), '[]'::jsonb),
    'witnesses', CASE WHEN a.role <> 'pharmacist' THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
       WHERE s.tenant_id = a.tenant_id AND s.id <> a.staff_id
         AND m.effective_from <= now() AND (m.effective_to IS NULL OR m.effective_to > now())
         AND (EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = v_branch)
              OR EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role IN ('owner','admin_pusat')))), '[]'::jsonb) END);
END
$$;--> statement-breakpoint
-- stock_disposal_report: from 0217. P15: to whom it was reported.
CREATE OR REPLACE FUNCTION public.stock_disposal_report(p_disposal uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  d public.stock_disposals;
BEGIN
  SELECT * INTO d FROM public.stock_disposals x WHERE x.tenant_id = a.tenant_id AND x.id = p_disposal;
  IF NOT FOUND OR NOT public.stock_readable(d.tenant_id, d.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: disposal not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN (
    SELECT jsonb_build_object('id', d.id, 'state', d.state, 'level', d.level, 'cause', d.cause, 'reason', d.reason, 'quantity', d.quantity, 'value', d.value_rupiah,
             'vial', d.vial_id IS NOT NULL, 'requested_at', d.requested_at, 'closed_at', d.closed_at, 'can_write', a.role = 'pharmacist',
             'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = d.tenant_id), 'branch', (SELECT x.name FROM public.branches x WHERE x.tenant_id = d.tenant_id AND x.id = d.branch_id),
             'name', lb.name, 'unit', i.unit, 'registration_no', i.registration_no, 'batch_no', b.batch_no, 'expiry', b.expiry,
             'requested_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.requested_by),
             'witness', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.witness_id),
             'approved_by', (SELECT s.display_name FROM public.approvals ap JOIN public.staff s ON s.tenant_id = ap.tenant_id AND s.id = ap.decided_by
                              WHERE ap.tenant_id = d.tenant_id AND ap.id = d.approval_id AND ap.state = 'approved'),
             'approved_at', (SELECT ap.decided_at FROM public.approvals ap WHERE ap.tenant_id = d.tenant_id AND ap.id = d.approval_id AND ap.state = 'approved'),
             'notice', (SELECT jsonb_build_object('reported_to', n.reported_to, 'reported_on', n.reported_on, 'report_no', n.report_no) FROM public.stock_disposal_notices n
                          WHERE n.tenant_id = d.tenant_id AND n.disposal_id = d.id ORDER BY n.at DESC, n.id DESC LIMIT 1),
             'papers', (SELECT jsonb_build_object('packaging_destroyed', p.packaging_destroyed, 'handler_name', p.handler_name, 'handover_no', p.handover_no, 'at', p.at)
                          FROM public.stock_disposal_papers p WHERE p.tenant_id = d.tenant_id AND p.disposal_id = d.id ORDER BY p.at DESC, p.id DESC LIMIT 1))
      FROM public.stock_batches b JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
      CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
     WHERE b.tenant_id = d.tenant_id AND b.id = d.batch_id);
END
$$;
