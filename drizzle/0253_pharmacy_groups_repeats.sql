-- 0253 (c-care-1, RULES-BUILD P17; rulebook STOCK-01 to 04, 06, 19 to 22): product groups, repeats of a prescription, part of a medicine at a time, compounded
-- medicines. Expand-only. Groups, day counts and limits are proposals for the pharmacist and the doctor (FUTURE-CHANGES.md). Existing products keep working:
-- a product without a group behaves as before until the clinic itself sets a start date (pharmacy_rule_starts), which is off by default.

-- 1. What a product is: append-only, the newest row counts. Set by the pharmacist.
CREATE TABLE "stock_item_profiles" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"product_group" text NOT NULL,
	"injectable" boolean NOT NULL,
	"no_pack_number" boolean NOT NULL,
	"maker" text,
	"form" text,
	"strength" text,
	"pack_content" text,
	"command_key" text NOT NULL,
	"by" uuid NOT NULL,
	"as" text NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "stock_item_profiles_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "stock_item_profiles_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "stock_item_profiles_check" CHECK ("stock_item_profiles"."product_group" in ('prescription','otc','cosmetic','device','compounded') and "stock_item_profiles"."as" = 'pharmacist'
      and not ("stock_item_profiles"."injectable" and "stock_item_profiles"."product_group" = 'cosmetic')
      and ("stock_item_profiles"."maker" is null or length(btrim("stock_item_profiles"."maker")) between 2 and 120)
      and ("stock_item_profiles"."form" is null or length(btrim("stock_item_profiles"."form")) between 2 and 60)
      and ("stock_item_profiles"."strength" is null or length(btrim("stock_item_profiles"."strength")) between 1 and 60)
      and ("stock_item_profiles"."pack_content" is null or length(btrim("stock_item_profiles"."pack_content")) between 1 and 60)
      and "stock_item_profiles"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
-- 2. From which day the clinic refuses a product without a group or a number, and a medicine without its days. No row = not in force.
CREATE TABLE "pharmacy_rule_starts" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"active" boolean NOT NULL,
	"command_key" text NOT NULL,
	"by" uuid NOT NULL,
	"as" text NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "pharmacy_rule_starts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "pharmacy_rule_starts_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "pharmacy_rule_starts_check" CHECK ("pharmacy_rule_starts"."as" in ('owner','pharmacist') and "pharmacy_rule_starts"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
-- 3. The rest of a prescribed medicine, or a repeat, that a patient comes back for: asked by the pharmacist, billed by the cashier as a sale without a visit.
CREATE TABLE "prescription_pickups" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"prescription_id" uuid NOT NULL,
	"prescription_item_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"quantity" numeric NOT NULL,
	"changed" jsonb NOT NULL,
	"early_from" date,
	"early_reason" text,
	"state" text DEFAULT 'waiting' NOT NULL,
	"invoice_line_id" uuid,
	"command_key" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"close_reason" text,
	CONSTRAINT "prescription_pickups_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "prescription_pickups_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "prescription_pickups_check" CHECK ("prescription_pickups"."kind" in ('rest','repeat') and "prescription_pickups"."state" in ('waiting','billed','cancelled','doctor')
      and "prescription_pickups"."quantity" between 1 and 10000 and "prescription_pickups"."quantity" = trunc("prescription_pickups"."quantity")
      and jsonb_typeof("prescription_pickups"."changed") = 'object' and ("prescription_pickups"."early_from" is null) = ("prescription_pickups"."early_reason" is null)
      and ("prescription_pickups"."early_reason" is null or length(btrim("prescription_pickups"."early_reason")) between 3 and 300)
      and ("prescription_pickups"."close_reason" is null or length(btrim("prescription_pickups"."close_reason")) between 3 and 300)
      and ("prescription_pickups"."state" = 'billed') = ("prescription_pickups"."invoice_line_id" is not null)
      and num_nonnulls("prescription_pickups"."closed_by", "prescription_pickups"."closed_at") = case when "prescription_pickups"."state" in ('billed','cancelled') then 2 else 0 end
      and "prescription_pickups"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "prescription_pickups_open_key" ON "prescription_pickups" USING btree ("tenant_id","prescription_item_id") WHERE "prescription_pickups"."state" = 'waiting';--> statement-breakpoint
CREATE INDEX "prescription_pickups_branch_idx" ON "prescription_pickups" USING btree ("tenant_id","branch_id","state","requested_at");--> statement-breakpoint
-- 4. Why a copy of a prescription was made: for the file, or to buy the rest elsewhere (which closes the prescription here).
CREATE TABLE "prescription_copies" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"prescription_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"command_key" text NOT NULL,
	"by" uuid NOT NULL,
	"as" text NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "prescription_copies_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "prescription_copies_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "prescription_copies_check" CHECK ("prescription_copies"."purpose" in ('arsip','beli_lain') and "prescription_copies"."as" = 'pharmacist' and "prescription_copies"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
CREATE INDEX "prescription_copies_rx_idx" ON "prescription_copies" USING btree ("tenant_id","prescription_id");--> statement-breakpoint
-- 5. A hand-over split in two: how much it was, how much goes now, and the row that holds the paid rest (none = the rest was not billed).
CREATE TABLE "dispensing_splits" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"dispensing_id" uuid NOT NULL,
	"rest_dispensing_id" uuid,
	"quantity_before" numeric NOT NULL,
	"quantity_now" numeric NOT NULL,
	"command_key" text NOT NULL,
	"by" uuid NOT NULL,
	"as" text NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "dispensing_splits_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "dispensing_splits_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "dispensing_splits_check" CHECK ("dispensing_splits"."quantity_now" > 0 and "dispensing_splits"."quantity_now" < "dispensing_splits"."quantity_before" and "dispensing_splits"."as" = 'pharmacist'
      and "dispensing_splits"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
CREATE INDEX "dispensing_splits_dispensing_idx" ON "dispensing_splits" USING btree ("tenant_id","dispensing_id");--> statement-breakpoint
-- 6. A medicine the pharmacy made itself, for one waiting hand-over of one patient's prescription. The ingredients are a snapshot; what came from stock also has its movements.
CREATE TABLE "medicine_compoundings" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"dispensing_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"depot_id" uuid NOT NULL,
	"quantity" numeric NOT NULL,
	"use_by" date NOT NULL,
	"storage" text NOT NULL,
	"ingredients" jsonb NOT NULL,
	"command_key" text NOT NULL,
	"by" uuid NOT NULL,
	"as" text NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "medicine_compoundings_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "medicine_compoundings_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "medicine_compoundings_check" CHECK ("medicine_compoundings"."quantity" > 0 and "medicine_compoundings"."storage" in ('ruang','sejuk','dingin') and "medicine_compoundings"."as" = 'pharmacist'
      and jsonb_typeof("medicine_compoundings"."ingredients") = 'array' and jsonb_array_length("medicine_compoundings"."ingredients") between 1 and 20 and "medicine_compoundings"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
CREATE INDEX "medicine_compoundings_dispensing_idx" ON "medicine_compoundings" USING btree ("tenant_id","dispensing_id");--> statement-breakpoint
CREATE INDEX "stock_item_profiles_item_idx" ON "stock_item_profiles" USING btree ("tenant_id","item_id","at");--> statement-breakpoint
CREATE INDEX "pharmacy_rule_starts_at_idx" ON "pharmacy_rule_starts" USING btree ("tenant_id","at");--> statement-breakpoint

ALTER TABLE "prescription_items" ADD COLUMN "repeats" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "prescription_items" ADD COLUMN "supply_days" smallint;--> statement-breakpoint
ALTER TABLE "prescription_items" ADD CONSTRAINT "prescription_items_repeat_check" CHECK ("prescription_items"."repeats" between 0 and 9 and ("prescription_items"."supply_days" is null or "prescription_items"."supply_days" between 1 and 366)
      and ("prescription_items"."repeats" = 0 or "prescription_items"."supply_days" is not null and "prescription_items"."repeats" * "prescription_items"."supply_days" < 90));--> statement-breakpoint
ALTER TABLE "dispensings" ADD COLUMN "part" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "dispensings" ADD COLUMN "supply_days" smallint;--> statement-breakpoint
-- a later part or repeat has the bill line that paid it and the prescription line it belongs to, and no visit
ALTER TABLE "dispensings" DROP CONSTRAINT "dispensings_check";--> statement-breakpoint
ALTER TABLE "dispensings" ADD CONSTRAINT "dispensings_check" CHECK ((((state = ANY (ARRAY['queued'::text, 'prepared'::text, 'handed'::text, 'cancelled'::text])) AND ((quantity >= 0.0001) AND (quantity <= (1000000000)::numeric)) AND (scale(quantity) <= 4)
      AND (num_nonnulls(selection_item_id, CASE WHEN visit_id IS NOT NULL THEN prescription_item_id END, invoice_line_id) = 1) AND (part BETWEEN 1 AND 20) AND (supply_days IS NULL OR supply_days BETWEEN 1 AND 366)
      AND ((invoice_line_id IS NULL) = (visit_id IS NOT NULL)) AND ((visit_id IS NULL) OR (patient_id IS NOT NULL)) AND (num_nonnulls(prepared_at, prepared_by, prepare_key, depot_id) = ANY (ARRAY[0, 4])) AND (num_nonnulls(handed_at, handed_by, hand_key, checks) = ANY (ARRAY[0, 4])) AND (num_nonnulls(cancelled_at, cancelled_by, cancel_reason) = ANY (ARRAY[0, 3])) AND ((state = ANY (ARRAY['prepared'::text, 'handed'::text])) <= (prepared_at IS NOT NULL)) AND ((state = 'handed'::text) = (handed_at IS NOT NULL)) AND ((state = 'cancelled'::text) = (cancelled_at IS NOT NULL)) AND ((prepare_key IS NULL) OR (prepare_key ~ '^[A-Za-z0-9_.:-]{8,128}$'::text)) AND ((hand_key IS NULL) OR (hand_key ~ '^[A-Za-z0-9_.:-]{8,128}$'::text)) AND ((checks IS NULL) OR (jsonb_typeof(checks) = 'object'::text)) AND ((exception_note IS NULL) OR ((length(btrim(exception_note)) >= 3) AND (length(btrim(exception_note)) <= 500))) AND ((exception_note IS NULL) OR (handed_at IS NOT NULL)) AND ((cancel_reason IS NULL) OR ((length(btrim(cancel_reason)) >= 3) AND (length(btrim(cancel_reason)) <= 300))))));--> statement-breakpoint
ALTER TABLE "dispensings" DROP CONSTRAINT "dispensings_prescription_item_key";--> statement-breakpoint
CREATE UNIQUE INDEX "dispensings_prescription_visit_key" ON "dispensings" USING btree ("tenant_id","prescription_item_id") WHERE "dispensings"."visit_id" is not null;--> statement-breakpoint
CREATE INDEX "dispensings_prescription_item_idx" ON "dispensings" USING btree ("tenant_id","prescription_item_id");--> statement-breakpoint
ALTER TABLE "dispensings" DROP CONSTRAINT "dispensings_invoice_line_key";--> statement-breakpoint
ALTER TABLE "dispensings" ADD CONSTRAINT "dispensings_invoice_line_part_key" UNIQUE("tenant_id","invoice_line_id","part");--> statement-breakpoint
ALTER TABLE "dispensings" ADD CONSTRAINT "dispensings_prescription_line_fk" FOREIGN KEY ("tenant_id","prescription_item_id") REFERENCES "public"."prescription_items"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_item_profiles" ADD CONSTRAINT "stock_item_profiles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_item_profiles" ADD CONSTRAINT "stock_item_profiles_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."stock_items"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_item_profiles" ADD CONSTRAINT "stock_item_profiles_by_fk" FOREIGN KEY ("tenant_id","by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.stock_item_profiles ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.stock_item_profiles', 'tenant-shared', 'inventory', '{}', 'stock_item_profile_set (src/modules/inventory/groups.ts)', 'none (an item belongs to the clinic)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_item_profiles', 'never');--> statement-breakpoint
CREATE TRIGGER stock_item_profiles_no_truncate BEFORE TRUNCATE ON public.stock_item_profiles FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_item_profiles ENABLE ALWAYS TRIGGER stock_item_profiles_no_truncate;--> statement-breakpoint
CREATE TRIGGER stock_item_profiles_immutable BEFORE UPDATE OR DELETE ON public.stock_item_profiles FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_item_profiles ENABLE ALWAYS TRIGGER stock_item_profiles_immutable;--> statement-breakpoint
ALTER TABLE "pharmacy_rule_starts" ADD CONSTRAINT "pharmacy_rule_starts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pharmacy_rule_starts" ADD CONSTRAINT "pharmacy_rule_starts_by_fk" FOREIGN KEY ("tenant_id","by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.pharmacy_rule_starts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.pharmacy_rule_starts', 'tenant-shared', 'pharmacy', '{}', 'pharmacy_rules_set (src/modules/inventory/groups.ts)', 'none (the whole clinic)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.pharmacy_rule_starts', 'never');--> statement-breakpoint
CREATE TRIGGER pharmacy_rule_starts_no_truncate BEFORE TRUNCATE ON public.pharmacy_rule_starts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.pharmacy_rule_starts ENABLE ALWAYS TRIGGER pharmacy_rule_starts_no_truncate;--> statement-breakpoint
CREATE TRIGGER pharmacy_rule_starts_immutable BEFORE UPDATE OR DELETE ON public.pharmacy_rule_starts FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.pharmacy_rule_starts ENABLE ALWAYS TRIGGER pharmacy_rule_starts_immutable;--> statement-breakpoint
ALTER TABLE "prescription_pickups" ADD CONSTRAINT "prescription_pickups_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescription_pickups" ADD CONSTRAINT "prescription_pickups_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescription_pickups" ADD CONSTRAINT "prescription_pickups_prescription_fk" FOREIGN KEY ("tenant_id","prescription_id") REFERENCES "public"."prescriptions"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescription_pickups" ADD CONSTRAINT "prescription_pickups_item_fk" FOREIGN KEY ("tenant_id","prescription_item_id") REFERENCES "public"."prescription_items"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescription_pickups" ADD CONSTRAINT "prescription_pickups_line_fk" FOREIGN KEY ("tenant_id","invoice_line_id") REFERENCES "public"."invoice_lines"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescription_pickups" ADD CONSTRAINT "prescription_pickups_by_fk" FOREIGN KEY ("tenant_id","requested_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescription_pickups" ADD CONSTRAINT "prescription_pickups_closed_by_fk" FOREIGN KEY ("tenant_id","closed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.prescription_pickups ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.prescription_pickups', 'clinical', 'pharmacy', '{}', 'prescription_pickup_* (src/modules/pharmacy/pickups.ts)', 'the prescription''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.prescription_pickups', 'never');--> statement-breakpoint
CREATE TRIGGER prescription_pickups_no_truncate BEFORE TRUNCATE ON public.prescription_pickups FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.prescription_pickups ENABLE ALWAYS TRIGGER prescription_pickups_no_truncate;--> statement-breakpoint
ALTER TABLE "prescription_copies" ADD CONSTRAINT "prescription_copies_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescription_copies" ADD CONSTRAINT "prescription_copies_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescription_copies" ADD CONSTRAINT "prescription_copies_prescription_fk" FOREIGN KEY ("tenant_id","prescription_id") REFERENCES "public"."prescriptions"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prescription_copies" ADD CONSTRAINT "prescription_copies_by_fk" FOREIGN KEY ("tenant_id","by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.prescription_copies ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.prescription_copies', 'clinical', 'pharmacy', '{}', 'prescription_copy_make (src/modules/pharmacy/copy.ts)', 'the prescription''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.prescription_copies', 'never');--> statement-breakpoint
CREATE TRIGGER prescription_copies_no_truncate BEFORE TRUNCATE ON public.prescription_copies FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.prescription_copies ENABLE ALWAYS TRIGGER prescription_copies_no_truncate;--> statement-breakpoint
CREATE TRIGGER prescription_copies_immutable BEFORE UPDATE OR DELETE ON public.prescription_copies FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.prescription_copies ENABLE ALWAYS TRIGGER prescription_copies_immutable;--> statement-breakpoint
ALTER TABLE "dispensing_splits" ADD CONSTRAINT "dispensing_splits_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispensing_splits" ADD CONSTRAINT "dispensing_splits_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispensing_splits" ADD CONSTRAINT "dispensing_splits_dispensing_fk" FOREIGN KEY ("tenant_id","dispensing_id") REFERENCES "public"."dispensings"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispensing_splits" ADD CONSTRAINT "dispensing_splits_rest_fk" FOREIGN KEY ("tenant_id","rest_dispensing_id") REFERENCES "public"."dispensings"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispensing_splits" ADD CONSTRAINT "dispensing_splits_by_fk" FOREIGN KEY ("tenant_id","by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.dispensing_splits ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.dispensing_splits', 'clinical', 'pharmacy', '{}', 'dispensing_split (src/modules/pharmacy/pickups.ts)', 'the dispensing''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.dispensing_splits', 'never');--> statement-breakpoint
CREATE TRIGGER dispensing_splits_no_truncate BEFORE TRUNCATE ON public.dispensing_splits FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.dispensing_splits ENABLE ALWAYS TRIGGER dispensing_splits_no_truncate;--> statement-breakpoint
CREATE TRIGGER dispensing_splits_immutable BEFORE UPDATE OR DELETE ON public.dispensing_splits FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.dispensing_splits ENABLE ALWAYS TRIGGER dispensing_splits_immutable;--> statement-breakpoint
ALTER TABLE "medicine_compoundings" ADD CONSTRAINT "medicine_compoundings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medicine_compoundings" ADD CONSTRAINT "medicine_compoundings_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medicine_compoundings" ADD CONSTRAINT "medicine_compoundings_dispensing_fk" FOREIGN KEY ("tenant_id","dispensing_id") REFERENCES "public"."dispensings"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medicine_compoundings" ADD CONSTRAINT "medicine_compoundings_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."stock_items"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medicine_compoundings" ADD CONSTRAINT "medicine_compoundings_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."stock_batches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medicine_compoundings" ADD CONSTRAINT "medicine_compoundings_by_fk" FOREIGN KEY ("tenant_id","by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medicine_compoundings" ADD CONSTRAINT "medicine_compoundings_depot_fk" FOREIGN KEY ("tenant_id","branch_id","depot_id") REFERENCES "public"."depots"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.medicine_compoundings ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.medicine_compoundings', 'clinical', 'pharmacy', '{}', 'medicine_compound (src/modules/pharmacy/compounding.ts)', 'the dispensing''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.medicine_compoundings', 'never');--> statement-breakpoint
CREATE TRIGGER medicine_compoundings_no_truncate BEFORE TRUNCATE ON public.medicine_compoundings FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.medicine_compoundings ENABLE ALWAYS TRIGGER medicine_compoundings_no_truncate;--> statement-breakpoint
CREATE TRIGGER medicine_compoundings_immutable BEFORE UPDATE OR DELETE ON public.medicine_compoundings FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.medicine_compoundings ENABLE ALWAYS TRIGGER medicine_compoundings_immutable;--> statement-breakpoint

-- ── Helpers ───────────────────────────────────────────────────────────────────────────────────────────────────────────
-- The group a product had at a moment (a later mark never changes what was already sold). NULL = nobody chose one.
CREATE FUNCTION public.stock_item_group(p_tenant uuid, p_item uuid, p_at timestamptz DEFAULT 'infinity') RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.product_group FROM public.stock_item_profiles x WHERE x.tenant_id = p_tenant AND x.item_id = p_item AND x.at <= p_at ORDER BY x.at DESC, x.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_item_group(uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- The group a registration number stands for (BPOM medicine letters, cosmetic notification, Kemenkes device); NULL = says nothing. Provisional: supplements,
-- herbal medicine and imported food go with the medicines sold without a prescription.
CREATE FUNCTION public.registration_group(p_no text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN x.n ~ '^[DG][KNP][A-Z]\d' THEN 'prescription' WHEN x.n ~ '^[DG][TBE][A-Z]\d' OR x.n ~ '^(S[DIL]|T[RIL]|HT|FF|QD|QL|QI|BTR)\d' THEN 'otc'
              WHEN x.n ~ '^N[A-E]\d' THEN 'cosmetic' WHEN x.n ~ '^(AK|PK)[LD]\d' THEN 'device' END
    FROM (SELECT upper(regexp_replace(coalesce(p_no, ''), '[^A-Za-z0-9]', '', 'g')) AS n) x
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.registration_group(text) FROM PUBLIC;--> statement-breakpoint
-- What still misses before a product may be sold: its group, its number, or a number that contradicts the group. Materials are not sold and miss nothing.
CREATE FUNCTION public.stock_item_incomplete(si public.stock_items) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = si.tenant_id AND ci.id = si.catalog_item_id AND ci.kind = 'product') THEN NULL
              WHEN g.v IS NULL THEN 'group' WHEN g.v = 'compounded' THEN NULL WHEN NULLIF(btrim(coalesce(si.registration_no, '')), '') IS NULL THEN 'number'
              WHEN public.registration_group(si.registration_no) <> g.v THEN 'mismatch' END
    FROM (SELECT public.stock_item_group(si.tenant_id, si.id) AS v) g
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_item_incomplete(public.stock_items) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.pharmacy_rules_on(p_tenant uuid, p_branch uuid, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT r.active AND r.starts_on <= public.stock_local_date(p_tenant, p_branch, p_at) FROM public.pharmacy_rule_starts r
                    WHERE r.tenant_id = p_tenant AND r.at <= p_at ORDER BY r.at DESC, r.id DESC LIMIT 1), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pharmacy_rules_on(uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- The hand-over checks: a cosmetic without a prescription asks four, everything else the seven of CD-19.
CREATE FUNCTION public.dispensing_checks(d public.dispensings) RETURNS text[]
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN d.prescription_item_id IS NULL AND public.stock_item_group(d.tenant_id, d.stock_item_id, d.queued_at) = 'cosmetic' THEN ARRAY['identity','allergy','label','counselling']
              ELSE ARRAY['identity','validity','dose','allergy','clarification','label','counselling'] END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_checks(public.dispensings) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.dispensing_medicine(d public.dispensings) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT d.prescription_item_id IS NOT NULL OR coalesce(public.stock_item_group(d.tenant_id, d.stock_item_id, d.queued_at) IN ('prescription','otc','compounded'), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_medicine(public.dispensings) FROM PUBLIC;--> statement-breakpoint
-- STOCK-06: how long the batch of a medicine must last; NULL = the days are not known, or it is no medicine (a cosmetic only gets a warning).
CREATE FUNCTION public.dispensing_until(d public.dispensings) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN d.supply_days IS NOT NULL AND public.dispensing_medicine(d) THEN public.stock_local_date(d.tenant_id, d.branch_id, clock_timestamp()) + d.supply_days END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_until(public.dispensings) FROM PUBLIC;--> statement-breakpoint
-- STOCK-21: days a compounded medicine may wait for its patient (provisional: the pharmacist decides the numbers).
CREATE FUNCTION public.compounding_wait_days(p_external boolean) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT CASE WHEN p_external THEN 7 ELSE 1 END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.compounding_wait_days(boolean) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.dispensing_compounded(d public.dispensings) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(d.prescription_item_id IS NOT NULL AND public.stock_item_group(d.tenant_id, d.stock_item_id, d.queued_at) = 'compounded', false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_compounded(public.dispensings) FROM PUBLIC;--> statement-breakpoint
-- The preparation that is still good for this hand-over: its own batch, fit, still there.
CREATE FUNCTION public.dispensing_compounding(d public.dispensings) RETURNS public.medicine_compoundings
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.* FROM public.medicine_compoundings c JOIN public.stock_batches b ON b.tenant_id = c.tenant_id AND b.id = c.batch_id
   WHERE c.tenant_id = d.tenant_id AND c.dispensing_id = d.id AND (b.quantity > 0 AND public.stock_unfit_reason(b) IS NULL OR d.state IN ('handed','cancelled')) ORDER BY c.at DESC, c.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_compounding(public.dispensings) FROM PUBLIC;--> statement-breakpoint
-- The batches one hand-over takes from a depot: the preparation of a compounded medicine; else first expired first out, among the batches that last long enough.
CREATE FUNCTION public.dispensing_batches(d public.dispensings, p_depot uuid) RETURNS TABLE (batch_id uuid, take numeric)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_until date := public.dispensing_until(d);
  v_left numeric := d.quantity;
  c public.medicine_compoundings;
  r record;
BEGIN
  IF public.dispensing_compounded(d) THEN
    c := public.dispensing_compounding(d);
    IF c.id IS NULL OR c.depot_id <> p_depot OR c.quantity < d.quantity THEN
      RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: not_compounded' USING ERRCODE = 'P0422';
    END IF;
    RETURN QUERY SELECT c.batch_id, d.quantity;
    RETURN;
  END IF;
  IF v_until IS NULL THEN
    RETURN QUERY SELECT f.batch_id, f.take FROM public.stock_fefo_depot(d.tenant_id, p_depot, d.stock_item_id, d.quantity) f;
    RETURN;
  END IF;
  FOR r IN SELECT sb.id, h.quantity - coalesce(ov.remaining, 0) AS avail
             FROM public.batch_holdings h JOIN public.stock_batches sb ON sb.tenant_id = h.tenant_id AND sb.id = h.batch_id
             LEFT JOIN public.opened_vials ov ON ov.tenant_id = h.tenant_id AND ov.batch_id = h.batch_id AND ov.depot_id = h.depot_id AND ov.state = 'open' AND public.stock_vial_unfit(ov) IS NOT NULL
            WHERE h.tenant_id = d.tenant_id AND h.depot_id = p_depot AND h.item_id = d.stock_item_id AND public.stock_unfit_reason(sb) IS NULL AND sb.expiry >= v_until
              AND h.quantity > coalesce(ov.remaining, 0) ORDER BY sb.expiry, sb.received_at, sb.id LOOP
    EXIT WHEN v_left <= 0;
    batch_id := r.id; take := least(r.avail, v_left);
    v_left := v_left - take;
    RETURN NEXT;
  END LOOP;
  IF v_left > 0 THEN
    RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: batch_too_short' USING ERRCODE = 'P0422';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_batches(public.dispensings, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.dispensing_hint(d public.dispensings, p_depot uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN (SELECT jsonb_agg(jsonb_build_object('batch_id', b.id, 'batch_no', b.batch_no, 'expiry', b.expiry, 'quantity', f.q) ORDER BY b.expiry, b.received_at, b.id)
            FROM (SELECT g.batch_id, sum(g.take) q FROM public.dispensing_batches(d, p_depot) g GROUP BY g.batch_id) f
            JOIN public.stock_batches b ON b.tenant_id = d.tenant_id AND b.id = f.batch_id);
EXCEPTION WHEN SQLSTATE 'P0422' OR SQLSTATE '22023' THEN
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_hint(public.dispensings, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.dispensing_depot(d public.dispensings) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((public.dispensing_compounding(d)).depot_id,
    (SELECT x.id FROM public.depots x WHERE x.tenant_id = d.tenant_id AND x.branch_id = d.branch_id AND x.kind = 'apotek' AND x.active AND public.dispensing_hint(d, x.id) IS NOT NULL
      ORDER BY x.created_at, x.id LIMIT 1),
    public.depot_default(d.tenant_id, d.branch_id))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_depot(public.dispensings) FROM PUBLIC;--> statement-breakpoint
-- STOCK-01: the longer of the normal period (or the short one of an acute illness) and all the days the doctor allowed, never more than 90.
CREATE FUNCTION public.prescription_days(rx public.prescriptions, p_set jsonb) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT least(90, greatest((p_set ->> CASE WHEN rx.is_acute THEN 'masa_akut' ELSE 'masa' END)::integer,
    (SELECT max(i.supply_days * (i.repeats + 1)) FROM public.prescription_items i WHERE i.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL AND i.repeats > 0)))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.prescription_days(public.prescriptions, jsonb) FROM PUBLIC;--> statement-breakpoint
-- How far one prescribed medicine is: handed units, the round it is in, what may still be taken and from when a repeat is not early (STOCK-02, 03, 04).
CREATE FUNCTION public.prescription_item_state(pi public.prescription_items, OUT handed numeric, OUT round_no integer, OUT kind text, OUT left_qty numeric, OUT parts integer,
  OUT part_limit integer, OUT normal_from date, OUT last_at timestamptz, OUT blocker text) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  rx public.prescriptions;
  v_in numeric;
  v_pct integer;
  x record;
BEGIN
  SELECT * INTO rx FROM public.prescriptions r WHERE r.tenant_id = pi.tenant_id AND r.id = pi.prescription_id;
  part_limit := coalesce((rx.set48_snapshot ->> 'sebagian')::integer, 4);
  v_pct := coalesce((rx.set48_snapshot ->> 'jeda')::integer, 75);
  SELECT coalesce(sum(d.quantity), 0), max(d.handed_at) INTO handed, last_at FROM public.dispensings d WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'handed';
  round_no := floor(handed / pi.quantity);
  v_in := handed - round_no * pi.quantity;
  kind := CASE WHEN v_in > 0 OR handed = 0 THEN 'rest' ELSE 'repeat' END;
  left_qty := CASE WHEN handed >= pi.quantity * (pi.repeats + 1) THEN 0 ELSE pi.quantity - v_in END;
  SELECT count(*) INTO parts FROM (SELECT sum(d.quantity) OVER (ORDER BY d.handed_at, d.id) AS upto FROM public.dispensings d
                                    WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'handed') y WHERE y.upto > round_no * pi.quantity;
  IF kind = 'repeat' AND left_qty > 0 THEN
    -- the last full round: counted from its first hand-over over all its days, and never before 75% of the last part
    SELECT min(y.day) AS first_day, max(y.day) AS last_day, sum(y.supply_days) AS days, (array_agg(y.supply_days ORDER BY y.handed_at DESC, y.id DESC))[1] AS last_days INTO x
      FROM (SELECT d.id, d.handed_at, d.supply_days, public.stock_local_date(d.tenant_id, d.branch_id, d.handed_at) AS day, sum(d.quantity) OVER (ORDER BY d.handed_at, d.id) AS upto
              FROM public.dispensings d WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'handed') y WHERE y.upto > (round_no - 1) * pi.quantity;
    normal_from := greatest(x.first_day + ceil(x.days * v_pct / 100.0)::integer, x.last_day + ceil(x.last_days * v_pct / 100.0)::integer);
  END IF;
  blocker := CASE WHEN rx.state <> 'signed' OR pi.removed_at IS NOT NULL THEN 'prescription_unsigned'
                  WHEN EXISTS (SELECT 1 FROM public.prescription_copies c WHERE c.tenant_id = rx.tenant_id AND c.prescription_id = rx.id AND c.purpose = 'beli_lain') THEN 'copy_closed'
                  WHEN left_qty <= 0 THEN 'all_taken'
                  WHEN rx.valid_until <= clock_timestamp() THEN 'prescription_expired'
                  WHEN EXISTS (SELECT 1 FROM public.prescription_pickups k WHERE k.tenant_id = pi.tenant_id AND k.prescription_item_id = pi.id AND k.state = 'doctor') THEN 'ask_doctor'
                  WHEN EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state IN ('queued','prepared'))
                    OR EXISTS (SELECT 1 FROM public.prescription_pickups k WHERE k.tenant_id = pi.tenant_id AND k.prescription_item_id = pi.id AND k.state = 'waiting') THEN 'still_waiting'
                  WHEN left_qty <> trunc(left_qty) THEN 'broken_quantity' END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.prescription_item_state(public.prescription_items) FROM PUBLIC;--> statement-breakpoint

-- ── Guards ────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.prescription_pickups_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'pick-ups are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state NOT IN ('waiting','doctor') THEN
      RAISE EXCEPTION 'a pick-up opens waiting or with the doctor' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.state <> 'waiting' OR NEW.state NOT IN ('billed','cancelled')
     OR to_jsonb(NEW) - ARRAY['state','invoice_line_id','closed_by','closed_at','close_reason'] <> to_jsonb(OLD) - ARRAY['state','invoice_line_id','closed_by','closed_at','close_reason'] THEN
    RAISE EXCEPTION 'a pick-up is billed or cancelled, once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.prescription_pickups_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER prescription_pickups_guard BEFORE INSERT OR UPDATE OR DELETE ON public.prescription_pickups FOR EACH ROW EXECUTE FUNCTION public.prescription_pickups_guard();--> statement-breakpoint
ALTER TABLE public.prescription_pickups ENABLE ALWAYS TRIGGER prescription_pickups_guard;--> statement-breakpoint
-- STOCK-21: a compounded medicine is never bought, received, moved to another branch or found: its only batches come from medicine_compound.
CREATE FUNCTION public.stock_batches_compounded_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF public.stock_item_group(NEW.tenant_id, NEW.item_id) = 'compounded' AND coalesce(current_setting('app.compounding', true), '') <> NEW.item_id::text THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: compounded_only_here' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_batches_compounded_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER stock_batches_compounded_guard BEFORE INSERT ON public.stock_batches FOR EACH ROW EXECUTE FUNCTION public.stock_batches_compounded_guard();--> statement-breakpoint
ALTER TABLE public.stock_batches ENABLE ALWAYS TRIGGER stock_batches_compounded_guard;--> statement-breakpoint

-- ── Replaced functions (each from its newest body) ────────────────────────────────────────────────────────────────────
-- prescription_items_guard: repeats and days are fixed as the rest
CREATE OR REPLACE FUNCTION public.prescription_items_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_state text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'prescription items are never deleted' USING ERRCODE = '42501';
  END IF;
  SELECT rx.state INTO v_state FROM public.prescriptions rx WHERE rx.tenant_id = NEW.tenant_id AND rx.id = NEW.prescription_id;
  IF v_state IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'a signed prescription is final' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.removed_at IS NOT NULL THEN
      RAISE EXCEPTION 'an item is added live' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.visit_id, NEW.prescription_id, NEW.catalog_version_id, NEW.stock_item_id, NEW.kfa_code, NEW.signa,
      NEW.quantity, NEW.external_use, NEW.added_at, NEW.repeats, NEW.supply_days)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.visit_id, OLD.prescription_id, OLD.catalog_version_id, OLD.stock_item_id, OLD.kfa_code, OLD.signa,
      OLD.quantity, OLD.external_use, OLD.added_at, OLD.repeats, OLD.supply_days)
     OR OLD.removed_at IS NOT NULL OR NEW.removed_at IS NULL THEN
    RAISE EXCEPTION 'a prescription item is only removed, once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
-- prescription_item_add: repeats (0 unless the doctor writes a number) and days of supply
CREATE OR REPLACE FUNCTION public.prescription_item_add(p_key text, p_rx uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_actor(ARRAY['doctor']);
  rx public.prescriptions := public.prescription_draft_locked(a.tenant_id, a.branch_id, a.staff_id, p_rx);
  v_ver uuid;
  v_qty numeric;
  v_cat uuid;
  v_stock uuid;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'catalog_version_id' - 'quantity' - 'signa' - 'kfa_code' - 'external_use' - 'repeats' - 'supply_days' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'signa') IS DISTINCT FROM 'string' OR length(btrim(p ->> 'signa')) NOT BETWEEN 3 AND 200
     OR p ? 'external_use' AND jsonb_typeof(p -> 'external_use') <> 'boolean'
     OR p ? 'repeats' AND coalesce(p ->> 'repeats', '') !~ '^\d$' OR p ? 'supply_days' AND coalesce(p ->> 'supply_days', '') !~ '^[1-9]\d{0,2}$'
     OR p ? 'kfa_code' AND coalesce(p ->> 'kfa_code', '') !~ '^[0-9A-Za-z.-]{3,40}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: item' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_ver := (p ->> 'catalog_version_id')::uuid;
    v_qty := (p ->> 'quantity')::numeric;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: item' USING ERRCODE = '22023';
  END;
  IF v_qty IS NULL OR NOT (v_qty > 0 AND v_qty <= 100000 AND scale(v_qty) <= 4) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: quantity' USING ERRCODE = '22023';
  END IF;
  -- STOCK-02: a repeat needs the days one round lasts, and the last round must start inside the 90 days a prescription can hold
  IF coalesce((p ->> 'supply_days')::integer, 1) > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: supply_days' USING ERRCODE = '22023';
  END IF;
  IF coalesce((p ->> 'repeats')::integer, 0) > 0 THEN
    IF NOT p ? 'supply_days' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: repeats_need_days' USING ERRCODE = '22023';
    ELSIF (p ->> 'repeats')::integer * (p ->> 'supply_days')::integer >= 90 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: repeats_too_long' USING ERRCODE = '22023';
    ELSIF v_qty <> trunc(v_qty) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: repeats_whole_units' USING ERRCODE = '22023';
    END IF;
  END IF;
  SELECT it.id INTO v_cat FROM public.catalog_versions cv JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
   WHERE cv.tenant_id = a.tenant_id AND cv.id = v_ver AND cv.state = 'active' AND it.kind = 'product';
  IF v_cat IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: product not found' USING ERRCODE = 'P0002';
  END IF;
  IF public.pharmacy_special(a.tenant_id, v_cat) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
  END IF;
  SELECT si.id INTO v_stock FROM public.stock_items si WHERE si.tenant_id = a.tenant_id AND si.catalog_item_id = v_cat AND si.active;
  IF v_stock IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: product_without_stock_item' USING ERRCODE = '22023';
  END IF;
  PERFORM public.catalog_version_reference(v_ver);
  INSERT INTO public.prescription_items (tenant_id, branch_id, visit_id, prescription_id, catalog_version_id, stock_item_id, kfa_code, signa, quantity, external_use, repeats, supply_days)
  VALUES (rx.tenant_id, rx.branch_id, rx.visit_id, rx.id, v_ver, v_stock, p ->> 'kfa_code', btrim(p ->> 'signa'), v_qty, coalesce((p ->> 'external_use')::boolean, false), coalesce((p ->> 'repeats')::smallint, 0), (p ->> 'supply_days')::smallint)
  RETURNING id INTO v_id;
  RETURN v_id;
END
$function$;--> statement-breakpoint
-- prescription_sign: the validity covers the repeats
CREATE OR REPLACE FUNCTION public.prescription_sign(p_rx uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_actor(ARRAY['doctor']);
  rx public.prescriptions;
  v_now timestamptz := clock_timestamp();
  v_set jsonb;
  v_days integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.staff s
                   JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                   JOIN public.auth_user u ON u.id = m.account_id AND u.two_factor_enabled
                  WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: second_factor_required' USING ERRCODE = '42501';
  END IF;
  rx := public.prescription_draft_locked(a.tenant_id, a.branch_id, a.staff_id, p_rx);
  IF NOT EXISTS (SELECT 1 FROM public.prescription_items i WHERE i.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: empty_prescription' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = rx.tenant_id AND v.id = rx.visit_id AND v.closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the visit is closed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.prescription_items i JOIN public.stock_items si ON si.tenant_id = i.tenant_id AND si.id = i.stock_item_id
              WHERE i.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL AND public.pharmacy_special(si.tenant_id, si.catalog_item_id)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
  END IF;
  v_set := public.setting_value_at('SET-48', NULL, v_now);
  v_days := (v_set ->> CASE WHEN rx.is_acute THEN 'masa_akut' ELSE 'masa' END)::integer;
  IF v_days IS NULL OR v_days NOT BETWEEN 1 AND 90 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: prescription validity setting' USING ERRCODE = '55000';
  END IF;
  v_days := public.prescription_days(rx, v_set); -- 0253 (STOCK-01)
  UPDATE public.prescriptions SET state = 'signed', signed_at = v_now, valid_until = v_now + make_interval(days => v_days), set48_snapshot = v_set
   WHERE tenant_id = rx.tenant_id AND id = rx.id;
  INSERT INTO public.dispensings (tenant_id, branch_id, visit_id, patient_id, prescription_item_id, stock_item_id, quantity, external_use, supply_days)
  SELECT i.tenant_id, i.branch_id, i.visit_id, rx.patient_id, i.id, i.stock_item_id, i.quantity, i.external_use, i.supply_days
    FROM public.prescription_items i WHERE i.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL ORDER BY i.id;
  PERFORM public.pharmacy_visit_steps(rx.tenant_id, rx.visit_id);
  PERFORM public.audit_append('sign', 'prescription', rx.id, 'success', 'prescription_signed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (rx.branch_id, 'PrescriptionSigned', 'prescription', rx.id, jsonb_build_object('prescription_id', rx.id, 'visit_id', rx.visit_id));
END
$function$;--> statement-breakpoint
-- prescription_get: repeats, days, handed units, and the end date before signing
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
    'patient', public.pharmacy_patient_json(rx.tenant_id, rx.visit_id),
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
-- dispensings_guard: pick-ups, groups, days
CREATE OR REPLACE FUNCTION public.dispensings_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  k public.prescription_pickups;
  pi public.prescription_items;
  si public.stock_items;
  v_ids text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'dispensings are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'queued' OR NEW.prepared_at IS NOT NULL
       OR NEW.visit_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = NEW.tenant_id AND v.branch_id = NEW.branch_id AND v.id = NEW.visit_id AND v.closed_at IS NULL)
       OR NEW.visit_id IS NULL AND NOT EXISTS (
            SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
             WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.invoice_line_id AND i.branch_id = NEW.branch_id AND (i.counter OR i.visit_id IS NOT NULL) AND i.state = 'issued'
               AND i.patient_id IS NOT DISTINCT FROM NEW.patient_id) THEN
      RAISE EXCEPTION 'a dispensing opens queued on an open visit or an issued counter sale' USING ERRCODE = '42501';
    END IF;
    -- 0253: the first row of a sale without a visit. Billed from a pick-up it carries its prescription; anything else may not be a medicine that needs one, nor
    -- (from the clinic's own start date) a product without a group or a number.
    IF NEW.visit_id IS NULL AND NEW.part = 1 THEN
      v_ids := NULLIF(current_setting('app.rx_pickup', true), '');
      IF v_ids IS NOT NULL THEN
        SELECT x.* INTO k FROM public.prescription_pickups x JOIN public.prescription_items y ON y.tenant_id = x.tenant_id AND y.id = x.prescription_item_id
          JOIN public.prescriptions r ON r.tenant_id = x.tenant_id AND r.id = x.prescription_id
         WHERE x.tenant_id = NEW.tenant_id AND x.branch_id = NEW.branch_id AND x.id = ANY (v_ids::uuid[]) AND x.state = 'waiting' AND y.stock_item_id = NEW.stock_item_id AND x.quantity = NEW.quantity
           AND public.patient_canonical(r.tenant_id, r.patient_id) = public.patient_canonical(NEW.tenant_id, NEW.patient_id) ORDER BY x.id LIMIT 1 FOR UPDATE OF x;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pickup_closed' USING ERRCODE = '55000';
        END IF;
        SELECT * INTO pi FROM public.prescription_items x WHERE x.tenant_id = k.tenant_id AND x.id = k.prescription_item_id;
        NEW.prescription_item_id := pi.id;
        NEW.external_use := pi.external_use;
        NEW.supply_days := ceil(pi.supply_days * k.quantity / pi.quantity);
        UPDATE public.prescription_pickups SET state = 'billed', invoice_line_id = NEW.invoice_line_id, closed_by = (SELECT i.issued_by FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id
               AND l.invoice_id = i.id WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.invoice_line_id), closed_at = clock_timestamp() WHERE tenant_id = k.tenant_id AND id = k.id;
      ELSIF NEW.prescription_item_id IS NOT NULL THEN
        RAISE EXCEPTION 'a repeat is billed from its pick-up' USING ERRCODE = '42501';
      ELSE
        SELECT * INTO si FROM public.stock_items x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.stock_item_id;
        IF public.stock_item_group(si.tenant_id, si.id) IN ('prescription','compounded') THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: needs_prescription' USING ERRCODE = '22023';
        ELSIF public.pharmacy_rules_on(NEW.tenant_id, NEW.branch_id, NEW.queued_at) AND public.stock_item_incomplete(si) IS NOT NULL THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: product_incomplete' USING ERRCODE = '22023';
        END IF;
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  -- 0188: a refund of some of the units lowers a waiting dispensing; nothing else changes with it, and it never grows.
  -- 0253: so does a hand-over split in parts; the pharmacist fills in the days it lasts.
  IF OLD.state IN ('queued','prepared') AND NEW.quantity > 0 AND NEW.quantity <= OLD.quantity AND to_jsonb(NEW) <> to_jsonb(OLD)
     AND to_jsonb(NEW) - 'quantity' - 'supply_days' = to_jsonb(OLD) - 'quantity' - 'supply_days' THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.visit_id, NEW.patient_id, NEW.selection_item_id, NEW.prescription_item_id, NEW.invoice_line_id, NEW.stock_item_id, NEW.quantity,
      NEW.external_use, NEW.queued_at, NEW.part, NEW.supply_days)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.visit_id, OLD.patient_id, OLD.selection_item_id, OLD.prescription_item_id, OLD.invoice_line_id, OLD.stock_item_id, OLD.quantity,
      OLD.external_use, OLD.queued_at, OLD.part, OLD.supply_days)
     OR OLD.state IN ('handed','cancelled')
     OR NOT (OLD.state = 'queued' AND NEW.state IN ('prepared','cancelled') OR OLD.state = 'prepared' AND NEW.state IN ('handed','cancelled'))
     OR OLD.prepared_at IS NOT NULL AND (NEW.prepared_at, NEW.prepared_by, NEW.prepare_key, NEW.depot_id) IS DISTINCT FROM (OLD.prepared_at, OLD.prepared_by, OLD.prepare_key, OLD.depot_id) THEN
    RAISE EXCEPTION 'a dispensing moves queued → prepared → handed or cancelled, once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dispensing_blocker(d dispensings)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT coalesce(public.pharmacy_rx_blocker(d),
    CASE WHEN d.visit_id IS NOT NULL AND d.queued_at >= public.product_gate_from() THEN CASE WHEN d.state IN ('queued','prepared') THEN public.product_bill_blocker(d) END
         WHEN d.visit_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = d.tenant_id AND v.id = d.visit_id AND v.payment IN ('in_progress','blocked'))
              OR d.visit_id IS NULL AND EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                                  WHERE l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id
                                                    AND (i.state <> 'issued' OR public.kasir_outstanding(i.tenant_id, i.id) > 0))
         THEN 'payment_unpaid' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = d.tenant_id AND si.id = d.stock_item_id AND public.pharmacy_special(si.tenant_id, si.catalog_item_id))
         THEN 'special_item' END,
    -- 0253 (STOCK-20): marked as a medicine that needs a prescription before it was asked for; or, from the clinic's own start date, without a group or a number
    CASE WHEN d.prescription_item_id IS NULL AND public.stock_item_group(d.tenant_id, d.stock_item_id, d.queued_at) IN ('prescription','compounded') THEN 'needs_prescription' END,
    CASE WHEN d.state IN ('queued','prepared') AND public.pharmacy_rules_on(d.tenant_id, d.branch_id, d.queued_at)
          AND EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = d.tenant_id AND si.id = d.stock_item_id AND public.stock_item_incomplete(si) IS NOT NULL) THEN 'product_incomplete' END,
    -- T-078 (r1 #4): a product whose line has a pending refund is not handed over.
    -- 0188: a visit product too, through its linked or matching line; and none once refunds left no unit to hand over.
    (SELECT CASE WHEN x.pending THEN 'refund_pending'
                 WHEN x.refunded AND (SELECT s.units_left FROM public.line_group_state(d.tenant_id, x.line, NULL, NULL, 'infinity') s) <= 0 THEN 'refunded' END
       FROM (SELECT d.visit_id IS NULL OR d.queued_at < public.product_gate_from() AS old, bool_or(public.refund_reserved(l.tenant_id, l.id) > 0) AS pending, bool_or(l.moved_to_balance > 0) AS refunded, (array_agg(l.id))[1] AS line
               FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
              WHERE l.tenant_id = d.tenant_id AND i.state = 'issued' AND (l.id = d.invoice_line_id OR i.visit_id = d.visit_id) AND public.dispensing_billed_by(d, l)) x WHERE x.old))
$function$;--> statement-breakpoint
-- dispense_prepare: only batches that last, or the preparation
CREATE OR REPLACE FUNCTION public.dispense_prepare(p_key text, p_dispensing uuid, p_depot uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  v_depot uuid;
  v_block text;
BEGIN
  IF d.state <> 'queued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  v_block := public.dispensing_blocker(d);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  END IF;
  v_depot := coalesce(p_depot, public.dispensing_depot(d));
  IF NOT EXISTS (SELECT 1 FROM public.depots x WHERE x.tenant_id = d.tenant_id AND x.branch_id = d.branch_id AND x.id = v_depot AND x.kind IN ('apotek','gudang') AND x.active) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: depot' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.dispensing_batches(d, v_depot);
  BEGIN
    UPDATE public.dispensings SET state = 'prepared', depot_id = v_depot, prepared_at = clock_timestamp(), prepared_by = a.staff_id, prepare_key = p_key
     WHERE tenant_id = d.tenant_id AND id = d.id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a preparation with this key exists' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'dispensing_prepared');
END
$function$;--> statement-breakpoint
-- dispense_hand_over: the checks of the group, days, batches that last, the preparation, parts
CREATE OR REPLACE FUNCTION public.dispense_hand_over(p_key text, p_dispensing uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  ck constant text[] := public.dispensing_checks(d);
  v_made public.medicine_compoundings;
  v_note text := NULLIF(btrim(coalesce(p ->> 'exception_note', '')), '');
  v_block text;
  v_l record;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'checks' - 'exception_note' - 'batches' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'checks') IS DISTINCT FROM 'object'
     OR (SELECT count(*) FROM jsonb_object_keys(p -> 'checks') k) <> cardinality(ck)
     OR EXISTS (SELECT 1 FROM unnest(ck) c WHERE jsonb_typeof(p -> 'checks' -> c) IS DISTINCT FROM 'boolean')
     OR p ? 'batches' AND (jsonb_typeof(p -> 'batches') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'batches') NOT BETWEEN 1 AND 20) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the seven checks' USING ERRCODE = '22023';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) NOT BETWEEN 3 AND 500
     OR (EXISTS (SELECT 1 FROM unnest(ck) c WHERE p -> 'checks' -> c = 'false'::jsonb)) <> (v_note IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: checks_incomplete' USING ERRCODE = '22023';
  END IF;
  IF d.state <> 'prepared' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  v_block := public.dispensing_blocker(d);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  END IF;
  -- 0253 (STOCK-06): from the clinic's own start date a medicine leaves only with the days it lasts
  IF d.supply_days IS NULL AND public.dispensing_medicine(d) AND public.pharmacy_rules_on(d.tenant_id, d.branch_id, d.queued_at) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: days_missing' USING ERRCODE = '55000';
  END IF;
  IF public.dispensing_compounded(d) THEN -- STOCK-21
    v_made := public.dispensing_compounding(d);
    IF v_made.id IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_compounded' USING ERRCODE = '55000';
    ELSIF public.stock_local_date(v_made.tenant_id, v_made.branch_id, clock_timestamp()) > public.stock_local_date(v_made.tenant_id, v_made.branch_id, v_made.at) + public.compounding_wait_days(d.external_use) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: compound_too_old' USING ERRCODE = '55000';
    ELSIF NOT EXISTS (SELECT 1 FROM public.labels l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: label_not_printed' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF d.external_use AND p -> 'checks' -> 'label' = 'true'::jsonb
     AND NOT EXISTS (SELECT 1 FROM public.labels l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id AND l.kind = 'external_use') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: label_not_printed' USING ERRCODE = '55000';
  END IF;
  -- The batches: the pharmacist's (each fit in the depot, summing to the quantity) or FEFO; aggregated per batch.
  BEGIN
    IF p ? 'batches' THEN
      IF (SELECT count(DISTINCT x ->> 'batch_id') <> count(*) OR sum((x ->> 'quantity')::numeric) <> d.quantity
            OR bool_or(NOT ((x ->> 'quantity')::numeric > 0 AND scale((x ->> 'quantity')::numeric) <= 4))
            OR bool_or(NOT EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id AND b.branch_id = d.branch_id
                                    AND b.id = (x ->> 'batch_id')::uuid AND b.item_id = d.stock_item_id))
            FROM jsonb_array_elements(p -> 'batches') x) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: batches' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.dispensing_lines (tenant_id, branch_id, dispensing_id, batch_id, quantity)
      SELECT d.tenant_id, d.branch_id, d.id, (x ->> 'batch_id')::uuid, (x ->> 'quantity')::numeric FROM jsonb_array_elements(p -> 'batches') x;
    ELSE
      INSERT INTO public.dispensing_lines (tenant_id, branch_id, dispensing_id, batch_id, quantity)
      SELECT d.tenant_id, d.branch_id, d.id, f.batch_id, sum(f.take) FROM public.dispensing_batches(d, d.depot_id) f GROUP BY f.batch_id;
    END IF;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: batches' USING ERRCODE = '22023';
  END;
  -- 0253: no hand-over from a batch that ends before the medicine does, nor of a compounded medicine from another preparation
  IF EXISTS (SELECT 1 FROM public.dispensing_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
              WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id AND (b.expiry < public.dispensing_until(d) OR v_made.batch_id <> b.id)) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: batch_too_short' USING ERRCODE = 'P0422';
  END IF;
  -- Lock the batches then the depot's holdings in id order (lock order), re-assert fitness, move.
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id
     AND b.id IN (SELECT l.batch_id FROM public.dispensing_lines l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id) ORDER BY b.id FOR UPDATE;
  PERFORM 1 FROM public.batch_holdings h WHERE h.tenant_id = d.tenant_id AND h.depot_id = d.depot_id
     AND h.batch_id IN (SELECT l.batch_id FROM public.dispensing_lines l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id) ORDER BY h.id FOR UPDATE;
  FOR v_l IN SELECT * FROM public.dispensing_lines l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id ORDER BY l.batch_id LOOP
    PERFORM public.stock_assert_fit_depot(d.tenant_id, v_l.batch_id, d.depot_id, v_l.quantity);
    PERFORM public.material_vial_take(d.tenant_id, v_l.batch_id, d.depot_id,
      least(v_l.quantity, coalesce((SELECT v.remaining FROM public.opened_vials v WHERE v.tenant_id = d.tenant_id AND v.batch_id = v_l.batch_id AND v.depot_id = d.depot_id
                                     AND v.state = 'open' AND public.stock_vial_unfit(v) IS NULL), 0)));
    PERFORM public.stock_move_depot(d.tenant_id, v_l.batch_id, d.depot_id, 'dispense', -v_l.quantity, NULL, 'dispensing', d.id, a.staff_id, a.role, NULL);
  END LOOP;
  BEGIN
    UPDATE public.dispensings SET state = 'handed', handed_at = clock_timestamp(), handed_by = a.staff_id, hand_key = p_key, checks = p -> 'checks', exception_note = v_note
     WHERE tenant_id = d.tenant_id AND id = d.id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a handover with this key exists' USING ERRCODE = '23505';
  END;
  -- T-105 r8 G-VAT-S1 >>
  -- a visit selection product handed over: its exact linked live line recognises the delivered share's VAT now (BILL-6 earlier of payment
  -- or delivery; HYG-023 mechanism). Already paid → 0 more (the payment recognised it). Unlinked / fractional / counter / prescription: none.
  PERFORM public.vat_line_deliver(dl.tenant_id, dl.id, greatest(ceil(d.quantity), (SELECT sum(ceil(x.quantity)) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.state = 'handed' AND (x.invoice_line_id = dl.id OR x.id = dl.dispensing_id OR x.selection_item_id = dl.selection_item_id)))::bigint, dl.quantity, clock_timestamp(), d.id)
     FROM public.invoice_lines dl JOIN public.invoices di ON di.tenant_id = dl.tenant_id AND di.id = dl.invoice_id AND di.state = 'issued'
    WHERE dl.tenant_id = d.tenant_id AND (dl.id = public.dispensing_exact_line(d) AND dl.dispensing_id = d.id
       OR d.selection_item_id IS NOT NULL AND d.quantity = trunc(d.quantity) AND dl.selection_item_id = d.selection_item_id
       OR d.part > 1 AND dl.id = d.invoice_line_id); -- 0253: a later part, over all the parts handed so far
  -- T-105 r8 G-VAT-S1 <<
  IF d.visit_id IS NOT NULL THEN
    PERFORM public.pharmacy_visit_steps(d.tenant_id, d.visit_id);
  END IF;
  PERFORM public.audit_append('sign', 'dispensing', d.id, 'success', 'dispensing_handed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (d.branch_id, CASE WHEN d.prescription_item_id IS NOT NULL THEN 'MedicationDispensed' ELSE 'ProductHandedOver' END, 'dispensing', d.id,
          jsonb_strip_nulls(jsonb_build_object('dispensing_id', d.id, 'visit_id', d.visit_id, 'invoice_line_id', d.invoice_line_id)));
END
$function$;--> statement-breakpoint
-- pharmacy_dispensing_row: part, days, group, checks
CREATE OR REPLACE FUNCTION public.pharmacy_dispensing_row(d dispensings)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_depot uuid := coalesce(d.depot_id, public.dispensing_depot(d));
  v_hint jsonb;
  v_short boolean := false;
BEGIN
  v_hint := CASE WHEN d.state IN ('queued','prepared') THEN public.dispensing_hint(d, v_depot) END;
  IF v_hint IS NULL AND d.state IN ('queued','prepared') AND public.dispensing_until(d) IS NOT NULL THEN
    v_short := public.pharmacy_fefo_hint(d.tenant_id, v_depot, d.stock_item_id, d.quantity) IS NOT NULL;
  END IF;
  RETURN jsonb_build_object('id', d.id, 'state', d.state,
    'source', CASE WHEN d.prescription_item_id IS NOT NULL THEN 'prescription' WHEN d.selection_item_id IS NOT NULL THEN 'selection' ELSE 'counter' END,
    'declined', (SELECT jsonb_build_object('units', n.units, 'cause', n.cause) FROM public.product_declines n
                  WHERE n.tenant_id = d.tenant_id AND n.dispensing_id = d.id AND n.ended_at IS NULL AND d.state IN ('queued','prepared')),
    'release', (SELECT r.kind FROM public.dispensing_releases r WHERE r.tenant_id = d.tenant_id AND r.dispensing_id = d.id),
    'patient', public.pharmacy_dispensing_patient(d), 'item', public.pharmacy_item_name(d.tenant_id, d.stock_item_id),
    'quantity', d.quantity, 'external_use', d.external_use, 'queued_at', d.queued_at, 'prepared_at', d.prepared_at, 'handed_at', d.handed_at,
    'depot', (SELECT jsonb_build_object('id', x.id, 'name', x.name, 'kind', x.kind) FROM public.depots x WHERE x.tenant_id = d.tenant_id AND x.id = v_depot),
    'suggestion', v_hint,
    'blocker', coalesce(public.dispensing_blocker(d), CASE WHEN d.state IN ('queued','prepared') AND v_hint IS NULL
                                                       THEN CASE WHEN public.dispensing_compounded(d) THEN 'not_compounded' WHEN v_short THEN 'batch_too_short' ELSE 'stock_unavailable' END END),
    'part', d.part, 'supply_days', d.supply_days, 'group', public.stock_item_group(d.tenant_id, d.stock_item_id, d.queued_at), 'checks_needed', to_jsonb(public.dispensing_checks(d)),
    'days_needed', d.supply_days IS NULL AND d.state IN ('queued','prepared') AND public.dispensing_medicine(d) AND public.pharmacy_rules_on(d.tenant_id, d.branch_id, d.queued_at),
    'compounded', public.dispensing_compounded(d),
    'label', (SELECT jsonb_build_object('kind', l.kind, 'print_count', l.print_count, 'last_printed_at', l.last_printed_at)
                FROM public.labels l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id));
END
$function$;--> statement-breakpoint
-- pharmacy_dispensing_get: repeats, the preparation, the splits
CREATE OR REPLACE FUNCTION public.pharmacy_dispensing_get(p_dispensing uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist','doctor','facility_head','records_officer']);
  d public.dispensings;
  pi public.prescription_items;
  rx public.prescriptions;
BEGIN
  SELECT * INTO d FROM public.dispensings x WHERE x.tenant_id = a.tenant_id AND x.id = p_dispensing;
  IF NOT FOUND OR d.branch_id <> a.branch_id OR NOT public.pharmacy_readable(d.tenant_id, d.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: dispensing not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pi FROM public.prescription_items x WHERE x.tenant_id = d.tenant_id AND x.id = d.prescription_item_id;
  SELECT * INTO rx FROM public.prescriptions x WHERE x.tenant_id = d.tenant_id AND x.id = pi.prescription_id;
  PERFORM public.audit_append('clinical_read', 'dispensing', d.id, 'success', 'dispensing_viewed');
  RETURN public.pharmacy_dispensing_row(d) || jsonb_build_object(
    'birth_date', (SELECT pt.birth_date FROM public.patients pt WHERE pt.tenant_id = d.tenant_id AND pt.id = d.patient_id),
    'cautions', public.exam_cautions(d.tenant_id, d.patient_id),
    -- never: no answer anywhere; unknown: only "Tidak tahu"; asked: an answer (an allergy, or that there is none)
    'allergy_history', (SELECT CASE WHEN bool_or(lower(btrim(f.value)) <> 'tidak tahu') THEN 'asked' WHEN count(*) > 0 THEN 'unknown' ELSE 'never' END
                          FROM public.intake_facts f LEFT JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id
                         WHERE f.tenant_id = d.tenant_id AND f.kind = 'allergy' AND (f.intake_id IS NULL OR i.state = 'sent')
                           AND f.patient_id = ANY (public.patient_cluster(d.tenant_id, public.patient_canonical(d.tenant_id, d.patient_id)))),
    'prescription', CASE WHEN rx.id IS NOT NULL THEN jsonb_build_object('id', rx.id, 'state', rx.state, 'is_acute', rx.is_acute, 'signed_at', rx.signed_at,
      'valid_until', rx.valid_until, 'prescriber', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = rx.tenant_id AND s.id = rx.prescriber_staff_id),
      'signa', pi.signa, 'kfa_code', pi.kfa_code, 'item_id', pi.id, 'quantity', pi.quantity, 'repeats', pi.repeats, 'supply_days', pi.supply_days,
      'handed', (SELECT coalesce(sum(x.quantity), 0) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.prescription_item_id = pi.id AND x.state = 'handed')) END,
    'compounding', (SELECT jsonb_build_object('batch_no', b.batch_no, 'use_by', m.use_by, 'storage', m.storage, 'at', m.at, 'quantity', m.quantity, 'ingredients', m.ingredients,
                              'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = m.tenant_id AND s.id = m.by), 'hand_by', public.stock_local_date(m.tenant_id, m.branch_id, m.at) + public.compounding_wait_days(d.external_use))
                      FROM public.dispensing_compounding(d) m JOIN public.stock_batches b ON b.tenant_id = m.tenant_id AND b.id = m.batch_id),
    'splits', coalesce((SELECT jsonb_agg(jsonb_build_object('at', s.at, 'before', s.quantity_before, 'now', s.quantity_now, 'paid', s.rest_dispensing_id IS NOT NULL) ORDER BY s.at, s.id)
                          FROM public.dispensing_splits s WHERE s.tenant_id = d.tenant_id AND s.dispensing_id = d.id), '[]'::jsonb),
    'checks', d.checks, 'exception_note', d.exception_note, 'cancel_reason', d.cancel_reason,
    'handed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.handed_by),
    'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id', l.batch_id, 'batch_no', b.batch_no, 'expiry', b.expiry, 'quantity', l.quantity) ORDER BY b.expiry, l.batch_id)
                           FROM public.dispensing_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
                          WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
-- prescription_copy: handed units, repeats, why copies were made
CREATE OR REPLACE FUNCTION public.prescription_copy(p_dispensing uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist']);
  rx public.prescriptions;
  b public.branches;
  v_today date;
BEGIN
  SELECT r.* INTO rx FROM public.dispensings d
    JOIN public.prescription_items i ON i.tenant_id = d.tenant_id AND i.id = d.prescription_item_id
    JOIN public.prescriptions r ON r.tenant_id = i.tenant_id AND r.id = i.prescription_id
   WHERE d.tenant_id = a.tenant_id AND d.id = p_dispensing AND d.branch_id = a.branch_id;
  IF NOT FOUND OR rx.branch_id <> a.branch_id OR rx.signed_at IS NULL OR NOT public.pharmacy_readable(rx.tenant_id, rx.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: prescription not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = rx.tenant_id AND x.id = rx.branch_id;
  v_today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  PERFORM public.audit_append('clinical_read', 'prescription', rx.id, 'success', 'prescription_copied');
  RETURN jsonb_build_object('id', rx.id, 'state', rx.state, 'signed_at', rx.signed_at, 'printed_at', clock_timestamp(),
    'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = rx.tenant_id), 'branch', b.name, 'address', b.address, 'licence_number', b.licence_number,
    'patient', public.pharmacy_patient_json(rx.tenant_id, rx.visit_id),
    'birth_date', (SELECT pt.birth_date FROM public.visits v JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = v.patient_id
                    WHERE v.tenant_id = rx.tenant_id AND v.id = rx.visit_id),
    'prescriber', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = rx.tenant_id AND s.id = rx.prescriber_staff_id),
    'prescriber_sip', (SELECT c.number FROM public.staff_credentials c WHERE c.tenant_id = rx.tenant_id AND c.staff_id = rx.prescriber_staff_id AND c.kind = 'sip'
                          AND c.branch_id = rx.branch_id AND c.state = 'verified' ORDER BY c.valid_from DESC, c.id DESC LIMIT 1),
    'pharmacist', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'pharmacist_sipa', (SELECT c.number FROM public.staff_credentials c WHERE c.tenant_id = a.tenant_id AND c.staff_id = a.staff_id AND c.kind = 'sipa'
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
-- commission_accrue_line: nor on a repeat
CREATE OR REPLACE FUNCTION public.commission_accrue_line(p_tenant uuid, p_line uuid, p_fact_kind text, p_fact uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  l public.invoice_lines;
  i public.invoices;
  sa public.commission_sale_attributions;
  v_basis bigint;
  v_registrar uuid;
  v_contribution uuid;
BEGIN
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = p_line;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = p_tenant AND x.id = l.invoice_id;
  IF i.id IS NULL OR i.state <> 'issued' THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.receivable_lines rl JOIN public.write_offs w ON w.tenant_id = rl.tenant_id AND w.receivable_id = rl.receivable_id
              WHERE rl.tenant_id = p_tenant AND rl.invoice_line_id = p_line) THEN
    RETURN; -- BILL-23: no commission on a written-off item
  END IF;
  IF EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = p_tenant AND (d.id = l.dispensing_id OR d.invoice_line_id = l.id) AND d.prescription_item_id IS NOT NULL) THEN
    RETURN; -- P03: provisional until the responsible doctor and a lawyer confirm; to pay it, take this check out in a new migration
  END IF;
  v_basis := public.commission_line_basis(p_tenant, p_line);
  SELECT * INTO sa FROM public.commission_sale_attributions x WHERE x.tenant_id = p_tenant AND x.invoice_id = i.id AND x.state = 'active';
  v_contribution := public.commission_contribution(p_tenant, i.sold_branch_id, sa.closing_bc_staff_id, 'closing_bc', 'invoice_line', l.id, l.id, i.issued_at);
  PERFORM public.commission_accrue_percent(p_tenant, v_contribution, v_basis, p_fact_kind, p_fact);
  v_contribution := public.commission_contribution(p_tenant, i.sold_branch_id, sa.guiding_bc_staff_id, 'guiding_bc', 'invoice_line', l.id, l.id, i.issued_at);
  PERFORM public.commission_accrue_percent(p_tenant, v_contribution, v_basis, p_fact_kind, p_fact);
  IF i.visit_id IS NOT NULL AND i.patient_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.visits v WHERE v.tenant_id = p_tenant AND v.id <> i.visit_id
          AND v.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, i.patient_id)))
          AND v.checked_in_at < (SELECT v2.checked_in_at FROM public.visits v2 WHERE v2.tenant_id = p_tenant AND v2.id = i.visit_id)) THEN
    SELECT p.created_by INTO v_registrar FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = public.patient_canonical(p_tenant, i.patient_id);
    v_contribution := public.commission_contribution(p_tenant, i.sold_branch_id, v_registrar, 'new_patient', 'invoice_line', l.id, l.id, i.issued_at);
    PERFORM public.commission_accrue_percent(p_tenant, v_contribution, v_basis, p_fact_kind, p_fact);
  END IF;
END
$function$;--> statement-breakpoint
-- item_is_medicine: the chosen group too
CREATE OR REPLACE FUNCTION public.item_is_medicine(p_tenant uuid, p_item uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT public.pharmacy_special(p_tenant, p_item)
      OR EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = p_tenant AND si.catalog_item_id = p_item AND coalesce(si.registration_no, '') ~* '^\s*[DG][A-Z]{2}[ .-]*\d')
      OR EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = p_tenant AND si.catalog_item_id = p_item AND public.stock_item_group(si.tenant_id, si.id) IN ('prescription','otc','compounded'))
$function$;--> statement-breakpoint
-- stock_item_medicine: the chosen group too
CREATE OR REPLACE FUNCTION public.stock_item_medicine(si stock_items)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  -- registered as a medicine (BPOM D… or G…), on the special list, a toxin, or ever prescribed and not registered as a cosmetic or a device
  SELECT coalesce(public.stock_item_group(si.tenant_id, si.id) IN ('prescription','otc','compounded'), false) OR public.pharmacy_special(si.tenant_id, si.catalog_item_id) OR si.toxin OR coalesce(si.registration_no, '') ~* '^\s*[DG][A-Z]{2}[ .-]*\d'
      OR coalesce(si.registration_no, '') !~* '^\s*(N[A-E][ .-]*\d|AK[LD])'
         AND EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = si.tenant_id AND d.stock_item_id = si.id AND d.prescription_item_id IS NOT NULL)
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_unfit_reason(b stock_batches, p_at timestamp with time zone DEFAULT clock_timestamp())
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE WHEN b.state = 'recalled' THEN 'recalled'
              WHEN b.state = 'quarantined' THEN 'quarantined'
              WHEN b.state = 'temperature_excursion' THEN 'temperature_excursion'
              WHEN b.expiry <= public.stock_local_date(b.tenant_id, b.branch_id, p_at) THEN 'expired'
              -- 0253 (STOCK-20): the pharmacist found no registration number on the pack: held until one is known
              WHEN (SELECT x.no_pack_number FROM public.stock_item_profiles x WHERE x.tenant_id = b.tenant_id AND x.item_id = b.item_id ORDER BY x.at DESC, x.id DESC LIMIT 1) THEN 'quarantined' END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_dispose(p_key text, p_batch uuid, p_quantity numeric, p_witness uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
  b public.stock_batches;
  d public.stock_disposals;
  t jsonb := public.setting_value_at('SET-43', NULL, clock_timestamp());
  v_cause text;
  v_value bigint;
  v_month bigint;
  v_vial boolean;
  v_level text;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
  v_today date;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_quantity IS NULL OR NOT (p_quantity > 0 AND p_quantity <= 1000000000 AND scale(p_quantity) <= 4)
     OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: disposal' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF NOT FOUND OR b.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  v_cause := public.stock_unfit_reason(b);
  IF v_cause IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the batch is fit' USING ERRCODE = '22023';
  END IF;
  IF p_quantity > b.quantity THEN
    RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: more than the batch holds' USING ERRCODE = 'P0422';
  END IF;
  IF public.stock_disposal_blocks(a.tenant_id, b.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a disposal of this batch is waiting for approval' USING ERRCODE = '55000';
  END IF;
  IF p_witness IS NULL OR p_witness = a.staff_id THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the witness is the requester' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
        WHERE s.tenant_id = a.tenant_id AND s.id = p_witness
          AND m.effective_from <= now() AND (m.effective_to IS NULL OR m.effective_to > now())
          AND (EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = a.branch_id)
               OR EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role IN ('owner','admin_pusat')))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: witness not found' USING ERRCODE = 'P0002';
  END IF;
  -- Review m3: disposals of one branch serialize here, so the monthly SET-43 sum below sees every earlier one.
  PERFORM pg_advisory_xact_lock(hashtextextended('stock_disposal:' || a.tenant_id::text || ':' || b.branch_id::text, 0));
  v_value := coalesce((SELECT round(p_quantity * c.last_unit_cost)::bigint FROM public.stock_costs c
                        WHERE c.tenant_id = a.tenant_id AND c.branch_id = b.branch_id AND c.item_id = b.item_id), 0);
  v_today := public.stock_local_date(a.tenant_id, b.branch_id, clock_timestamp());
  v_month := coalesce((SELECT sum(x.value_rupiah) FROM public.stock_disposals x
                        WHERE x.tenant_id = a.tenant_id AND x.branch_id = b.branch_id AND x.state IN ('posted','pending_approval')
                          AND date_trunc('month', public.stock_local_date(a.tenant_id, b.branch_id, x.requested_at)) = date_trunc('month', v_today)), 0);
  v_vial := EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id = b.item_id
                          AND (i.vial_size IS NOT NULL OR i.high_value OR i.toxin -- 0217 (STOCK-19): both marks count as injectable
                               OR (SELECT x.injectable FROM public.stock_item_profiles x WHERE x.tenant_id = i.tenant_id AND x.item_id = i.id ORDER BY x.at DESC, x.id DESC LIMIT 1))); -- 0253: so does the pharmacist's own mark
  v_level := CASE WHEN v_value >= (t ->> 'musnah_owner')::bigint THEN 'owner'
                  -- Review m1: an uncosted item (no last_unit_cost) has an unknown value, never "below the threshold".
                  WHEN v_vial OR v_cause <> 'expired' OR v_value >= (t ->> 'musnah_kedua_kejadian')::bigint
                       OR NOT EXISTS (SELECT 1 FROM public.stock_costs c WHERE c.tenant_id = a.tenant_id AND c.branch_id = b.branch_id
                                         AND c.item_id = b.item_id AND c.last_unit_cost IS NOT NULL)
                       OR v_month + v_value >= (t ->> 'musnah_kedua_bulan')::bigint THEN 'second'
                  ELSE 'none' END;
  -- Review m2: the witness never approves, so an owner-level disposal cannot be witnessed by an owner (with one owner it
  -- could never be approved).
  IF v_level = 'owner' AND EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = a.tenant_id AND r.staff_id = p_witness AND r.role = 'owner') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the witness cannot approve this disposal' USING ERRCODE = '22023';
  END IF;
  IF v_level <> 'none' THEN
    v_approval := public.approval_request('disposal', 'stock_disposal', v_id, btrim(p_reason), b.branch_id, v_value);
  END IF;
  BEGIN
    INSERT INTO public.stock_disposals (id, tenant_id, branch_id, item_id, batch_id, quantity, value_rupiah, cause, reason, witness_id, level, state,
                                       approval_id, command_key, requested_by, requested_as, closed_at)
    VALUES (v_id, a.tenant_id, b.branch_id, b.item_id, b.id, p_quantity, v_value, v_cause, btrim(p_reason), p_witness, v_level,
            CASE WHEN v_level = 'none' THEN 'posted' ELSE 'pending_approval' END, v_approval, p_key, a.staff_id, a.role,
            CASE WHEN v_level = 'none' THEN clock_timestamp() END)
    RETURNING * INTO d;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a disposal with this key exists' USING ERRCODE = '23505';
  END;
  IF v_level = 'none' THEN
    PERFORM public.stock_disposal_post(d, a.staff_id, a.role);
  ELSE
    PERFORM public.audit_append('settings_change', 'stock_disposal', d.id, 'success', 'stock_disposal_requested');
  END IF;
  RETURN jsonb_build_object('id', d.id, 'state', d.state, 'level', d.level);
END
$function$;--> statement-breakpoint
-- subledger_performance: the first part of a paid split keeps its line
CREATE OR REPLACE FUNCTION public.subledger_performance(p_tenant uuid, p_from timestamp with time zone DEFAULT '-infinity'::timestamp with time zone, p_to timestamp with time zone DEFAULT 'infinity'::timestamp with time zone)
 RETURNS TABLE(at timestamp with time zone, branch_id uuid, amount bigint, source_kind text, source_id uuid, line_id uuid)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
#variable_conflict use_column
BEGIN
RETURN QUERY
WITH rf AS MATERIALIZED (SELECT DISTINCT unnest(public.line_group(p_tenant, r.invoice_line_id)) AS line_id FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND NOT r.delivered)
-- the delivered ordinary line of a counted single treatment (the commission performer's line rule, 0102): the visit's line of the plan item,
-- else its unlinked line of the same service unless the item was an approved addition; never a package line or a covered execution
-- 0188: net of a refund paid before the delivery (line_group_state), asked only for a line whose group has one
SELECT x.finished_at, x.branch_id, -CASE WHEN rf.line_id IS NULL THEN ((x.line_total - x.vat_amount) * x.qty) / x.quantity ELSE (SELECT s.net FROM public.line_group_state(p_tenant, x.line_id, x.id, x.qty, x.finished_at) s) END,
       'treatment_execution', x.id, x.line_id
  FROM (SELECT DISTINCT ON (e.id) e.id, e.branch_id, e.finished_at, t.qty, l.id AS line_id, l.line_total, l.vat_amount, l.quantity
          FROM public.treatment_executions e
          JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
          LEFT JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
          JOIN public.invoices i ON i.tenant_id = e.tenant_id AND i.visit_id = e.visit_id AND i.state = 'issued' AND NOT i.consultation
          JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.substitution_id IS NULL
           AND (l.plan_item_id = e.plan_item_id OR l.plan_item_id IS NULL AND l.item_id = cv.item_id
                                                   AND NOT (t.request_id IS NOT NULL AND public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id)))
         WHERE e.tenant_id = p_tenant AND e.state = 'finished' AND e.counted AND e.finished_at >= p_from AND e.finished_at <= p_to AND (e.finished_at < p_to OR p_to = 'infinity')
           AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)
           -- package_execution_covered (0091), as two joins: the function's OR over an array reads every session per execution
           AND NOT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = e.tenant_id AND s.reserved_execution_id = e.id)
           AND NOT EXISTS (SELECT 1 FROM (SELECT unnest(s.returned_execution_ids) AS id FROM public.package_sessions s
                                           WHERE s.tenant_id = p_tenant AND cardinality(s.returned_execution_ids) > 0) r WHERE r.id = e.id)
         ORDER BY e.id, (l.plan_item_id IS NOT NULL) DESC, l.created_at, l.id) x
  LEFT JOIN rf ON rf.line_id = x.line_id
UNION ALL
-- a handed product: its counter line, or the visit's line of that catalog item (0188: the line linked to its selection row first, as its journal)
SELECT x.handed_at, x.branch_id, -CASE WHEN rf.line_id IS NULL THEN floor(((x.line_total - x.vat_amount) * x.quantity) / x.line_qty)::bigint ELSE (SELECT s.net FROM public.line_group_state(p_tenant, x.line_id, x.id, x.quantity, x.handed_at) s) END,
       'dispensing', x.id, x.line_id
  FROM (SELECT d.id, d.branch_id, d.handed_at, d.quantity, l.id AS line_id, l.line_total, l.vat_amount, l.quantity AS line_qty
          FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id
         WHERE d.tenant_id = p_tenant AND d.state = 'handed' AND d.handed_at >= p_from AND d.handed_at <= p_to AND (d.handed_at < p_to OR p_to = 'infinity')
        UNION ALL
        (SELECT DISTINCT ON (d.id) d.id, d.branch_id, d.handed_at, CASE WHEN l.dispensing_id = d.id THEN ceil(d.quantity) ELSE d.quantity END, l.id, l.line_total, l.vat_amount, l.quantity
           FROM public.dispensings d
           JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
           JOIN public.invoices i ON i.tenant_id = d.tenant_id AND i.visit_id = d.visit_id AND i.state = 'issued'
           JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.item_id = si.catalog_item_id
            AND l.plan_item_id IS NULL AND l.substitution_id IS NULL AND (l.dispensing_id IS NULL OR l.dispensing_id = d.id)
            AND (coalesce(l.dispensing_id = d.id OR l.selection_item_id = d.selection_item_id, false) -- 0253: a paid rest hangs on the same line
                 OR NOT EXISTS (SELECT 1 FROM public.dispensings od WHERE od.tenant_id = l.tenant_id AND od.invoice_line_id = l.id))
          WHERE d.tenant_id = p_tenant AND d.state = 'handed' AND d.invoice_line_id IS NULL AND d.handed_at >= p_from AND d.handed_at <= p_to AND (d.handed_at < p_to OR p_to = 'infinity')
            AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)
            AND NOT EXISTS (SELECT 1 FROM public.dispensing_releases dr WHERE dr.tenant_id = d.tenant_id AND dr.dispensing_id = d.id AND dr.kind = 'complaint')
          ORDER BY d.id, (l.dispensing_id IS NOT NULL AND (l.line_total = 0 OR l.cancelled_amount + l.moved_to_balance < l.line_total)) DESC, (l.dispensing_id IS NOT NULL) DESC, (l.selection_item_id = d.selection_item_id) DESC NULLS LAST, (l.selection_item_id IS NULL) DESC, l.created_at, l.id)) x
  LEFT JOIN rf ON rf.line_id = x.line_id
UNION ALL
-- a charged (or recharged) consultation fee
SELECT c.at, f.branch_id, -(l.line_total - l.vat_amount), 'consultation_fee', f.id, l.id
  FROM public.consultation_fees f JOIN public.invoice_lines l ON l.tenant_id = f.tenant_id AND l.id = f.fee_line_id
 CROSS JOIN LATERAL (SELECT CASE WHEN f.state = 'recharged' THEN f.recharged_at ELSE f.decided_at END AS at) c
 WHERE f.tenant_id = p_tenant AND f.state IN ('charged','recharged') AND c.at >= p_from AND (c.at < p_to OR p_to = 'infinity');
END
$function$;--> statement-breakpoint
-- kasir_invoice_get: several parts on one line: the one that waits
CREATE OR REPLACE FUNCTION public.kasir_invoice_get(p_invoice uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  i public.invoices;
  v_mask boolean := a.role = 'auditor';
  v_at timestamptz := clock_timestamp();
  c public.payment_port_configs;
  v_port boolean;
  v_prod_mock boolean;
  v_bal bigint;
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  v_bal := CASE WHEN i.patient_id IS NULL THEN 0 ELSE public.balance_of(i.tenant_id, i.patient_id) END;
  c := public.payment_port_of(i.tenant_id);
  v_port := public.payment_port_usable(c);
  -- BILL-29, scenario PR-68: a production tenant whose port is the mock is not offered QRIS, VA or link at all.
  v_prod_mock := c.id IS NOT NULL AND c.provider = 'mock' AND public.payment_deploy_env() = 'production';
  RETURN public.kasir_invoice_row(i, v_mask) || jsonb_build_object(
    'branch', (SELECT jsonb_build_object('id', b.id, 'name', b.name) FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id),
    'is_pkp_at_issue', i.is_pkp_at_issue, 'patient_balance', CASE WHEN v_mask OR i.patient_id IS NULL THEN NULL ELSE v_bal END, 'voided_at', i.voided_at, 'role', a.role,
    'can_pay', a.role IN ('owner','manager','fo_cashier','finance'),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'name', cv.name, 'quantity', l.quantity, 'unit_price', l.unit_price,
                                 'discount', l.discount, 'discount_kind', l.discount_kind,
                                 'discount_requested', (SELECT ap.amount_rupiah FROM public.approvals ap WHERE ap.tenant_id = l.tenant_id AND ap.id = l.discount_approval_id AND ap.state = 'pending'),
                                 'promo_code', (SELECT pc.code FROM public.promo_usages pu JOIN public.promo_codes pc ON pc.tenant_id = pu.tenant_id AND pc.id = pu.promo_id
                                                 WHERE pu.tenant_id = l.tenant_id AND pu.invoice_line_id = l.id),
                                 'line_total', l.line_total, 'tax_category', l.tax_category, 'vat_amount', l.vat_amount,
                                 'vat_recognised', l.vat_recognised_amount, 'paid', public.kasir_line_paid(l.tenant_id, l.id), 'plan_item_id', l.plan_item_id,
                                 'dispensing', (SELECT jsonb_build_object('id', d.id, 'state', d.state) FROM public.dispensings d WHERE d.tenant_id = l.tenant_id AND d.invoice_line_id = l.id
                                                 ORDER BY (d.state IN ('queued','prepared')) DESC, d.part DESC LIMIT 1))
                                 ORDER BY l.created_at, l.id)
                         FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
                        WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), '[]'::jsonb),
    'receipts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'number', r.number, 'total', r.total, 'issued_at', r.issued_at, 'is_simulated', r.is_simulated,
                                    'payments', (SELECT jsonb_agg(jsonb_build_object('seq', y.seq, 'method', y.method, 'amount', y.amount, 'change', y.change_given) ORDER BY y.seq)
                                                   FROM public.payments y WHERE y.tenant_id = r.tenant_id AND y.receipt_id = r.id)) ORDER BY r.issued_at, r.id)
                            FROM public.receipts r WHERE r.tenant_id = i.tenant_id AND r.invoice_id = i.id), '[]'::jsonb),
    -- QRIS, VA and link: available through a usable port with the channel (QRIS also enabled in SET-14); VA listed only
    -- for a provisioned port that has it (r2 F-4); none of them in production with the mock. HYG-AUDIT-35: manual QRIS (a static sticker,
    -- confirmed in the merchant app, no port) follows the SET-14 QRIS switch and is offered with or without a port.
    'tenders', (SELECT jsonb_agg(jsonb_build_object('method', m.k, 'available', m.ok, 'blocked', m.why) ORDER BY m.o) FROM (VALUES
        (1, 'cash', public.kasir_method_enabled('cash', v_at), CASE WHEN NOT public.kasir_method_enabled('cash', v_at) THEN 'method_disabled' END),
        (2, 'qris', v_port AND 'qris' = ANY (c.channels) AND public.kasir_method_enabled('qris', v_at),
            CASE WHEN NOT v_port OR NOT 'qris' = ANY (coalesce(c.channels, '{}')) THEN 'payment_port' WHEN NOT public.kasir_method_enabled('qris', v_at) THEN 'method_disabled' END),
        (3, 'qris_manual', public.kasir_method_enabled('qris_manual', v_at), CASE WHEN NOT public.kasir_method_enabled('qris_manual', v_at) THEN 'method_disabled' END),
        (4, 'edc', public.kasir_method_enabled('edc', v_at), CASE WHEN NOT public.kasir_method_enabled('edc', v_at) THEN 'method_disabled' END),
        (5, 'transfer', public.kasir_method_enabled('transfer', v_at), CASE WHEN NOT public.kasir_method_enabled('transfer', v_at) THEN 'method_disabled' END),
        (6, 'va', v_port AND 'va' = ANY (c.channels), NULL),
        (7, 'payment_link', v_port AND 'payment_link' = ANY (coalesce(c.channels, '{}')), CASE WHEN NOT (v_port AND 'payment_link' = ANY (coalesce(c.channels, '{}'))) THEN 'payment_port' END),
        (8, 'balance', i.patient_id IS NOT NULL AND v_bal > 0 AND public.kasir_method_enabled('balance', v_at),
            CASE WHEN NOT public.kasir_method_enabled('balance', v_at) THEN 'method_disabled' WHEN i.patient_id IS NULL OR v_bal = 0 THEN 'balance' END)) m(o, k, ok, why)
      WHERE NOT (v_prod_mock AND m.k IN ('qris','va','payment_link')) AND NOT (m.k = 'va' AND NOT (v_port AND 'va' = ANY (coalesce(c.channels, '{}'))))),
    'port', CASE WHEN v_port THEN jsonb_build_object('provider', c.provider, 'simulated', c.provider = 'mock') END,
    'charges', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'channel', x.channel, 'amount', x.amount, 'state', x.state, 'order_ref', x.order_ref,
                                   'expires_at', x.expires_at, 'is_simulated', x.is_simulated, 'review_flag', x.review_flag, 'balance_pending', x.balance_pending,
                                   'receipt_id', x.receipt_id) ORDER BY x.created_at DESC, x.id)
                           FROM public.payment_charges x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id), '[]'::jsonb),
    'void', (SELECT jsonb_build_object('approval_id', ap.id, 'state', ap.state, 'requested_at', ap.requested_at,
                                       'reason', CASE WHEN v_mask THEN NULL ELSE ap.request_reason END)
               FROM public.approvals ap WHERE ap.tenant_id = i.tenant_id AND ap.type = 'invoice_void' AND ap.subject_id = i.id
              ORDER BY ap.requested_at DESC LIMIT 1));
END
$function$;--> statement-breakpoint
-- kasir_counter_items: not what needs a prescription, nor (from the start date) an incomplete product
CREATE OR REPLACE FUNCTION public.kasir_counter_items(p_branch uuid, p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_reader(p_branch);
  v_q text := NULLIF(btrim(coalesce(p_query, '')), '');
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  IF length(v_q) > 80 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: query' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(x.j ORDER BY x.n) FROM (
      SELECT jsonb_build_object('item_id', ci.id, 'code', ci.code, 'name', cv.name, 'tax_category', cv.tax_category,
               'price', public.catalog_branch_price(ci.id, a.branch_id, clock_timestamp())) j, lower(cv.name) n
        FROM public.catalog_items ci JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
       WHERE ci.tenant_id = a.tenant_id AND ci.kind = 'product'
         AND EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = ci.tenant_id AND si.catalog_item_id = ci.id AND si.active
                        AND coalesce(public.stock_item_group(si.tenant_id, si.id) NOT IN ('prescription','compounded'), true)
                        AND NOT (public.pharmacy_rules_on(ci.tenant_id, a.branch_id, clock_timestamp()) AND public.stock_item_incomplete(si) IS NOT NULL))
         AND NOT public.pharmacy_special(ci.tenant_id, ci.id)
         AND (v_q IS NULL OR strpos(lower(cv.name), lower(v_q)) > 0 OR strpos(lower(ci.code), lower(v_q)) > 0)
       ORDER BY lower(cv.name) LIMIT 50) x), '[]'::jsonb);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_post_event(p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  e public.domain_events;
  p jsonb;
BEGIN
  SELECT * INTO e FROM public.domain_events x WHERE x.id = p_event;
  IF e.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: event' USING ERRCODE = 'P0002';
  END IF;
  -- a bound caller (the consumer binds the event's tenant) may only post its own tenant's events
  IF public.app_tenant_id() IS DISTINCT FROM e.tenant_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: event of another tenant' USING ERRCODE = '42501';
  END IF;
  p := e.payload;
  RETURN CASE e.type
    WHEN 'PaymentAllocated' THEN public.ledger_rule_payment_allocated(e.tenant_id, (p ->> 'allocation_id')::uuid, e.id)
    WHEN 'TreatmentFinished' THEN public.ledger_rule_treatment_finished(e.tenant_id, (p ->> 'execution_id')::uuid, e.id)
    WHEN 'SessionRedeemed' THEN public.ledger_rule_session_redeemed(e.tenant_id, (p ->> 'session_id')::uuid, e.id)
    WHEN 'ConsultationFeeCharged' THEN public.ledger_rule_consultation_charged(e.tenant_id, (p ->> 'invoice_line_id')::uuid, e.id)
    WHEN 'MedicationDispensed' THEN public.ledger_rule_product_handed(e.tenant_id, (p ->> 'dispensing_id')::uuid, e.id) -- P03
    WHEN 'MedicineCompounded' THEN public.ledger_rule_stock(e.tenant_id, 'compounding', (p ->> 'compounding_id')::uuid, 'consume', e.id) -- 0253 (P17)
    WHEN 'StockSampled' THEN public.ledger_rule_stock(e.tenant_id, 'stock_sample', (p ->> 'sample_id')::uuid, 'waste', e.id) -- P03 (0233)
    WHEN 'ProductHandedOver' THEN public.ledger_rule_product_handed(e.tenant_id, (p ->> 'dispensing_id')::uuid, e.id)
    WHEN 'BalanceToppedUp' THEN public.ledger_rule_balance_topped_up(e.tenant_id, (p ->> 'entry_id')::uuid, e.id)
    WHEN 'BalanceMoved' THEN public.ledger_rule_balance_moved(e.tenant_id, (p ->> 'entry_id')::uuid, e.id)
    WHEN 'ReceivableCreated' THEN public.ledger_rule_receivable_created(e.tenant_id, (p ->> 'receivable_id')::uuid, e.id)
    WHEN 'ReceivableCollected' THEN public.ledger_rule_receivable_collected(e.tenant_id, (p ->> 'payment_id')::uuid, e.id)
    WHEN 'ReceivableWrittenOff' THEN public.ledger_rule_receivable_written_off(e.tenant_id, (p ->> 'write_off_id')::uuid, e.id)
    WHEN 'BookingDepositReceived' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'received', e.id)
    WHEN 'BookingDepositApplied' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'applied', e.id)
    WHEN 'BookingDepositForfeited' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'forfeited', e.id)
    WHEN 'BookingDepositRefunded' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'refunded', e.id)
    WHEN 'RefundPaid' THEN public.ledger_rule_refund_paid(e.tenant_id, (p ->> 'refund_id')::uuid, e.id)
    WHEN 'ProductReturned' THEN public.ledger_rule_product_returned(e.tenant_id, (p ->> 'refund_id')::uuid, e.id)
    WHEN 'StockConsumed' THEN public.ledger_rule_stock(e.tenant_id, 'material_consumption', (p ->> 'consumption_id')::uuid, 'consume', e.id)
    WHEN 'StockWasted' THEN coalesce(public.ledger_rule_stock(e.tenant_id, 'material_waste', (p ->> 'waste_id')::uuid, 'waste', e.id),
                                     public.ledger_rule_stock(e.tenant_id, 'material_return', (p ->> 'return_id')::uuid, 'waste', e.id))
    -- 0147 (E2-04): a pharmacy disposal, Dr waste_expense / Cr inventory at the value of its `waste` movements.
    WHEN 'StockDisposed' THEN public.ledger_rule_stock(e.tenant_id, 'stock_disposal', (p ->> 'disposal_id')::uuid, 'waste', e.id)
    -- 0150 (HYG-AUDIT-7): a receipt outside the PO path, Dr inventory / Cr grni or opening equity at its movement value.
    WHEN 'StockReceived' THEN public.ledger_rule_stock_received(e.tenant_id, (p ->> 'batch_id')::uuid, e.id)
    -- 0171 (HYG-AUDIT-21): a stock-count variance, net per count: shortage Dr waste_expense / Cr inventory, surplus the reverse.
    WHEN 'StockAdjusted' THEN public.ledger_rule_stock_adjusted(e.tenant_id, (p ->> 'count_id')::uuid, e.id)
    WHEN 'CommissionAccrued' THEN public.ledger_rule_commission(e.tenant_id, 'accrued', (p ->> 'entitlement_id')::uuid, e.id)
    WHEN 'CommissionAdjusted' THEN public.ledger_rule_commission(e.tenant_id, 'adjusted', (p ->> 'adjustment_id')::uuid, e.id)
    WHEN 'CommissionPaid' THEN public.ledger_rule_commission(e.tenant_id, 'paid', (p ->> 'batch_id')::uuid, e.id)
    WHEN 'StockTransferred' THEN public.ledger_rule_stock_transferred(e.tenant_id, (p ->> 'transfer_id')::uuid, p ->> 'state', e.id)
    WHEN 'GoodsReceived' THEN public.ledger_rule_goods_received(e.tenant_id, (p ->> 'receipt_id')::uuid, e.id)
    WHEN 'GoodsReceiptReversed' THEN public.ledger_rule_goods_receipt_reversed(e.tenant_id, (p ->> 'receipt_id')::uuid, e.id) -- N09 (0234)
    WHEN 'SupplierInvoiceRecorded' THEN public.ledger_rule_supplier_invoice(e.tenant_id, (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'ExpenseRecorded' THEN public.ledger_rule_expense(e.tenant_id, (p ->> 'expense_id')::uuid, false, e.id)
    WHEN 'ExpenseReversed' THEN public.ledger_rule_expense(e.tenant_id, (p ->> 'expense_id')::uuid, true, e.id)
    WHEN 'SupplierPaymentAllocated' THEN public.ledger_rule_supplier_payment(e.tenant_id, (p ->> 'payment_id')::uuid, (p ->> 'invoice_id')::uuid, false, e.id)
    WHEN 'SupplierPaymentReversed' THEN public.ledger_rule_supplier_payment(e.tenant_id, (p ->> 'payment_id')::uuid, NULL, true, e.id)
    WHEN 'SupplierReturned' THEN public.ledger_rule_supplier_returned(e.tenant_id, (p ->> 'return_id')::uuid, e.id)
    WHEN 'SupplierCreditApplied' THEN public.ledger_rule_supplier_credit(e.tenant_id, (p ->> 'credit_note_id')::uuid, (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'InvoiceVoided' THEN public.ledger_rule_reversal(e.tenant_id, 'InvoiceVoided', (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'SupplierInvoiceReversed' THEN public.ledger_rule_reversal(e.tenant_id, 'SupplierInvoiceReversed', (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'SupplierCreditReversed' THEN public.ledger_rule_reversal(e.tenant_id, 'SupplierCreditReversed', (p ->> 'credit_note_id')::uuid, e.id)
    WHEN 'InvoiceIssued' THEN public.ledger_wake_visit(e.tenant_id,
      (SELECT i.visit_id FROM public.invoices i WHERE i.tenant_id = e.tenant_id AND i.id = (p ->> 'invoice_id')::uuid))
    WHEN 'ApprovalDecided' THEN CASE WHEN p ->> 'approval_type' = 'manual_discount' AND p ->> 'subject_kind' = 'invoice_line' THEN
      public.ledger_wake_visit(e.tenant_id, (SELECT i.visit_id FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                              WHERE l.tenant_id = e.tenant_id AND l.id = (p ->> 'subject_id')::uuid)) END
    WHEN 'OpeningImportApplied' THEN public.ledger_rule_opening_import(e.tenant_id, (p ->> 'fact_id')::uuid, e.id)
    WHEN 'OpeningImportReversed' THEN public.ledger_rule_opening_import_reversed(e.tenant_id, (p ->> 'fact_id')::uuid, e.id)
    -- 0174 (HYG-AUDIT-37): Setoran QRIS/EDC, Dr bank (received) + merchant fee expense (fee) / Cr gateway clearing (gross).
    WHEN 'GatewaySettlementReceived' THEN (SELECT public.ledger_rule_gateway_settlement(e.tenant_id, g.id, g.branch_id, g.settled_on, g.gross, g.fee, e.id)
                                             FROM public.gateway_settlements g WHERE g.tenant_id = e.tenant_id AND g.id = (p ->> 'settlement_id')::uuid)
    -- 0207: a package close that moved no money still reverses the VAT of what was never delivered.
    WHEN 'PackageExpired' THEN public.ledger_rule_package_closed(e.tenant_id, (p ->> 'package_id')::uuid, e.id)
    WHEN 'PackageCancelled' THEN public.ledger_rule_package_closed(e.tenant_id, (p ->> 'package_id')::uuid, e.id)
    -- P18: a restored package, and a counted session corrected
    WHEN 'PackageRestored' THEN public.ledger_rule_package_restored(e.tenant_id, (p ->> 'package_id')::uuid, e.id)
    WHEN 'SessionReversed' THEN public.ledger_rule_session_reversed(e.tenant_id, (p ->> 'reversal_id')::uuid, e.id)
    ELSE NULL END;
END
$function$;--> statement-breakpoint
-- ── Product groups ────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.stock_item_profile_set(p_key text, p_item uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'configuration', NULL);
  si public.stock_items;
  v_group text := p ->> 'group';
  v_inj boolean;
  v_none boolean;
  v_number text;
  v_id uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'group' - 'injectable' - 'no_pack_number' - 'maker' - 'form' - 'strength' - 'pack_content' <> '{}'::jsonb
     OR v_group IS NULL OR v_group NOT IN ('prescription','otc','cosmetic','device','compounded')
     OR p ? 'injectable' AND jsonb_typeof(p -> 'injectable') <> 'boolean' OR p ? 'no_pack_number' AND jsonb_typeof(p -> 'no_pack_number') <> 'boolean'
     OR length(btrim(coalesce(p ->> 'maker', 'xx'))) NOT BETWEEN 2 AND 120 OR length(btrim(coalesce(p ->> 'form', 'xx'))) NOT BETWEEN 2 AND 60
     OR length(btrim(coalesce(p ->> 'strength', 'x'))) NOT BETWEEN 1 AND 60 OR length(btrim(coalesce(p ->> 'pack_content', 'x'))) NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: profile' USING ERRCODE = '22023';
  END IF;
  v_inj := coalesce((p ->> 'injectable')::boolean, false);
  v_none := coalesce((p ->> 'no_pack_number')::boolean, false);
  SELECT * INTO si FROM public.stock_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  v_number := NULLIF(btrim(coalesce(si.registration_no, '')), '');
  IF v_group = 'cosmetic' AND (v_inj OR si.toxin OR si.vial_size IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: cosmetic_injectable' USING ERRCODE = '22023';
  END IF;
  IF v_none AND (v_number IS NOT NULL OR v_group = 'compounded') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: number_present' USING ERRCODE = '22023';
  END IF;
  IF v_group = 'compounded' AND v_number IS NOT NULL OR public.registration_group(v_number) <> v_group THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: group_number_mismatch' USING ERRCODE = '22023';
  END IF;
  IF v_group = 'compounded' AND public.stock_item_group(si.tenant_id, si.id) IS DISTINCT FROM 'compounded'
     AND EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id = si.tenant_id AND b.item_id = si.id AND b.quantity > 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: compounded_has_stock' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.stock_item_profiles (tenant_id, item_id, product_group, injectable, no_pack_number, maker, form, strength, pack_content, command_key, by, "as")
    VALUES (a.tenant_id, si.id, v_group, v_inj, v_none, btrim(p ->> 'maker'), btrim(p ->> 'form'), btrim(p ->> 'strength'), btrim(p ->> 'pack_content'), p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'stock_item', si.id, 'success', 'stock_item_profile_set');
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_item_profile_json(si public.stock_items) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('item_id', si.id, 'code', lb.code, 'name', lb.name, 'kind', lb.kind, 'unit', si.unit, 'registration_no', si.registration_no,
      'suggested', public.registration_group(si.registration_no), 'incomplete', public.stock_item_incomplete(si), 'group', x.product_group, 'injectable', coalesce(x.injectable, false),
      'counts_injectable', coalesce(x.injectable, false) OR si.toxin OR si.high_value OR si.vial_size IS NOT NULL, 'no_pack_number', coalesce(x.no_pack_number, false),
      'maker', x.maker, 'form', x.form, 'strength', x.strength, 'pack_content', x.pack_content, 'at', x.at,
      'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = si.tenant_id AND s.id = x.by))
    FROM public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
    LEFT JOIN LATERAL (SELECT y.* FROM public.stock_item_profiles y WHERE y.tenant_id = si.tenant_id AND y.item_id = si.id ORDER BY y.at DESC, y.id DESC LIMIT 1) x ON true
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_item_profile_json(public.stock_items) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.stock_item_profile_get(p_item uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  si public.stock_items;
BEGIN
  SELECT * INTO si FROM public.stock_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN public.stock_item_profile_json(si);
END
$$;--> statement-breakpoint
-- The products that still miss something, and the day the clinic starts to refuse them.
CREATE FUNCTION public.stock_item_profile_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
BEGIN
  RETURN jsonb_build_object('role', a.role,
    'start', (SELECT jsonb_build_object('starts_on', r.starts_on, 'active', r.active, 'at', r.at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.by))
                FROM public.pharmacy_rule_starts r WHERE r.tenant_id = a.tenant_id ORDER BY r.at DESC, r.id DESC LIMIT 1),
    'rows', coalesce((SELECT jsonb_agg(x.j ORDER BY (x.j ->> 'incomplete') IS NULL, lower(x.j ->> 'name'), x.j ->> 'item_id')
                        FROM (SELECT public.stock_item_profile_json(si) j FROM public.stock_items si JOIN public.catalog_items ci ON ci.tenant_id = si.tenant_id AND ci.id = si.catalog_item_id AND ci.kind = 'product'
                               WHERE si.tenant_id = a.tenant_id AND si.active) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE FUNCTION public.pharmacy_rules_set(p_key text, p_starts date, p_active boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(CASE WHEN p_active THEN ARRAY['owner','pharmacist'] ELSE ARRAY['owner'] END, 'configuration', NULL);
  v_today date;
  r public.pharmacy_rule_starts;
  v_id uuid;
BEGIN
  v_today := (SELECT min(public.stock_local_date(b.tenant_id, b.id, clock_timestamp())) FROM public.branches b WHERE b.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR b.id = a.branch_id));
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_active IS NULL OR p_starts IS NULL OR NOT isfinite(p_starts) OR coalesce(p_starts NOT BETWEEN v_today AND v_today + 366, true) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: starts_on' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('pharmacy_rules:' || a.tenant_id::text, 0));
  SELECT * INTO r FROM public.pharmacy_rule_starts x WHERE x.tenant_id = a.tenant_id ORDER BY x.at DESC, x.id DESC LIMIT 1;
  IF a.role <> 'owner' AND r.active AND r.starts_on < p_starts THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: rules_planned' USING ERRCODE = '55000'; -- later than planned: the owner decides
  END IF;
  BEGIN
    INSERT INTO public.pharmacy_rule_starts (tenant_id, starts_on, active, command_key, by, "as") VALUES (a.tenant_id, p_starts, p_active, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'pharmacy_rule_start', v_id, 'success', CASE WHEN p_active THEN 'pharmacy_rules_started' ELSE 'pharmacy_rules_ended' END);
  RETURN v_id;
END
$$;--> statement-breakpoint

-- ── Days of supply and part of a medicine ─────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.dispensing_days_set(p_dispensing uuid, p_days integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
BEGIN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: supply_days' USING ERRCODE = '22023';
  END IF;
  IF d.state NOT IN ('queued','prepared') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  UPDATE public.dispensings SET supply_days = p_days WHERE tenant_id = d.tenant_id AND id = d.id AND supply_days IS DISTINCT FROM p_days;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'dispensing_days_set');
END
$$;--> statement-breakpoint
-- STOCK-04: hand over p_quantity now. Paid: the rest becomes its own waiting row of the same bill line. Not billed: only the part is billed, the rest stays open on the prescription.
CREATE FUNCTION public.dispensing_split(p_key text, p_dispensing uuid, p_quantity numeric) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  pi public.prescription_items;
  s record;
  v_line uuid;
  v_block text;
  v_done integer;
  v_limit integer;
  v_rest uuid;
  v_days integer;
  v_id uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_quantity IS NULL OR p_quantity <> trunc(p_quantity) OR d.quantity <> trunc(d.quantity) OR NOT (p_quantity > 0 AND p_quantity < d.quantity) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: split_quantity' USING ERRCODE = '22023';
  END IF;
  IF d.state NOT IN ('queued','prepared') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  IF (public.dispensing_compounding(d)).id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_made' USING ERRCODE = '55000';
  END IF;
  v_line := coalesce(d.invoice_line_id, public.dispensing_exact_line(d));
  IF d.prescription_item_id IS NOT NULL THEN
    SELECT * INTO pi FROM public.prescription_items x WHERE x.tenant_id = d.tenant_id AND x.id = d.prescription_item_id;
    SELECT * INTO s FROM public.prescription_item_state(pi);
    v_done := s.parts; v_limit := s.part_limit;
  ELSE
    SELECT count(*) INTO v_done FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.state = 'handed' AND x.invoice_line_id = v_line;
    v_done := v_done + CASE WHEN d.part > 1 AND NOT EXISTS (SELECT 1 FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.invoice_line_id = v_line AND x.part = 1) THEN 1 ELSE 0 END;
    v_limit := coalesce((public.setting_value_at('SET-48', NULL, clock_timestamp()) ->> 'sebagian')::integer, 4);
  END IF;
  -- this part and at least one more after it
  IF v_done + 2 > v_limit THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: last_part' USING ERRCODE = '55000';
  END IF;
  v_days := ceil(d.supply_days * p_quantity / d.quantity);
  IF v_line IS NULL THEN
    IF d.prescription_item_id IS NULL OR public.product_units_open(d) < d.quantity THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: split_not_possible' USING ERRCODE = '55000';
    END IF;
    UPDATE public.dispensings SET quantity = p_quantity, supply_days = v_days WHERE tenant_id = d.tenant_id AND id = d.id;
  ELSE
    v_block := public.dispensing_blocker(d);
    IF v_block IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
    END IF;
    UPDATE public.dispensings SET quantity = p_quantity, supply_days = v_days WHERE tenant_id = d.tenant_id AND id = d.id;
    INSERT INTO public.dispensings (tenant_id, branch_id, visit_id, patient_id, invoice_line_id, prescription_item_id, stock_item_id, quantity, external_use, supply_days, part)
    SELECT d.tenant_id, d.branch_id, NULL, i.patient_id, l.id, d.prescription_item_id, d.stock_item_id, d.quantity - p_quantity, d.external_use, CASE WHEN d.supply_days IS NOT NULL THEN greatest(1, d.supply_days - v_days) END,
           1 + coalesce((SELECT max(x.part) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.invoice_line_id = l.id), 1)
      FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id WHERE l.tenant_id = d.tenant_id AND l.id = v_line
    RETURNING id INTO v_rest;
  END IF;
  BEGIN
    INSERT INTO public.dispensing_splits (tenant_id, branch_id, dispensing_id, rest_dispensing_id, quantity_before, quantity_now, command_key, by, "as")
    VALUES (d.tenant_id, d.branch_id, d.id, v_rest, d.quantity, p_quantity, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'dispensing_split');
  RETURN v_id;
END
$$;--> statement-breakpoint

-- ── The rest and the repeats of a prescription ────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.prescription_pickup_row(pi public.prescription_items) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('item_id', pi.id, 'prescription_id', rx.id, 'patient', public.pharmacy_patient_json(rx.tenant_id, rx.visit_id), 'item', public.pharmacy_item_name(pi.tenant_id, pi.stock_item_id),
      'quantity', pi.quantity, 'repeats', pi.repeats, 'supply_days', pi.supply_days, 'signa', pi.signa, 'signed_at', rx.signed_at, 'valid_until', rx.valid_until,
      'prescriber', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = rx.tenant_id AND s.id = rx.prescriber_staff_id),
      'handed', st.handed, 'round', st.round_no, 'kind', st.kind, 'left', st.left_qty, 'parts', st.parts, 'part_limit', st.part_limit, 'normal_from', st.normal_from, 'last_at', st.last_at,
      'early', coalesce(st.normal_from > public.stock_local_date(pi.tenant_id, pi.branch_id, clock_timestamp()), false), 'blocker', st.blocker,
      'dispensing_id', (SELECT d.id FROM public.dispensings d WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id ORDER BY d.queued_at DESC, d.id DESC LIMIT 1),
      'pickup', (SELECT jsonb_build_object('id', k.id, 'kind', k.kind, 'quantity', k.quantity, 'state', k.state, 'requested_at', k.requested_at) FROM public.prescription_pickups k
                  WHERE k.tenant_id = pi.tenant_id AND k.prescription_item_id = pi.id AND k.state IN ('waiting','doctor') ORDER BY k.requested_at DESC, k.id DESC LIMIT 1))
    FROM public.prescriptions rx CROSS JOIN LATERAL public.prescription_item_state(pi) st WHERE rx.tenant_id = pi.tenant_id AND rx.id = pi.prescription_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.prescription_pickup_row(public.prescription_items) FROM PUBLIC;--> statement-breakpoint
-- The medicines of this branch a patient may still come back for (a rest, a repeat), and the requests that wait for the cashier.
CREATE FUNCTION public.prescription_pickup_list(p_query text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist']);
  v_q text := lower(NULLIF(btrim(coalesce(p_query, '')), ''));
BEGIN
  IF NOT public.pharmacy_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  IF length(v_q) > 80 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: query' USING ERRCODE = '22023';
  END IF;
  RETURN (SELECT jsonb_build_object('total', count(*), 'rows', coalesce(jsonb_agg(y.j ORDER BY y.o) FILTER (WHERE y.o <= 200), '[]'::jsonb)) FROM (
    SELECT x.j, row_number() OVER (ORDER BY (x.j -> 'pickup') = 'null'::jsonb, x.j ->> 'valid_until', x.j ->> 'item_id') AS o FROM (
      SELECT public.prescription_pickup_row(i) AS j FROM public.prescriptions rx JOIN public.prescription_items i ON i.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL
        JOIN public.patients pt ON pt.tenant_id = rx.tenant_id AND pt.id = public.patient_canonical(rx.tenant_id, rx.patient_id)
       WHERE rx.tenant_id = a.tenant_id AND rx.branch_id = a.branch_id AND rx.state = 'signed' AND rx.valid_until > clock_timestamp()
         AND (v_q IS NULL OR strpos(lower(pt.full_name), v_q) > 0 OR strpos(lower(pt.mrn), v_q) > 0)
         AND (SELECT coalesce(sum(d.quantity), 0) FROM public.dispensings d WHERE d.tenant_id = i.tenant_id AND d.prescription_item_id = i.id AND d.state = 'handed') < i.quantity * (i.repeats + 1)
      OFFSET 0) x -- one evaluation of the row
     WHERE x.j ->> 'blocker' IS NULL OR x.j -> 'pickup' <> 'null'::jsonb) y);
END
$$;--> statement-breakpoint
CREATE FUNCTION public.prescription_pickup_get(p_item uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist']);
  pi public.prescription_items;
BEGIN
  SELECT * INTO pi FROM public.prescription_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item AND x.removed_at IS NULL;
  IF NOT FOUND OR pi.branch_id <> a.branch_id OR NOT public.pharmacy_readable(pi.tenant_id, pi.branch_id)
     OR NOT EXISTS (SELECT 1 FROM public.prescriptions r WHERE r.tenant_id = pi.tenant_id AND r.id = pi.prescription_id AND r.state = 'signed') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: prescription not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'prescription', pi.prescription_id, 'success', 'prescription_viewed');
  RETURN public.prescription_pickup_row(pi) || jsonb_build_object(
    'cautions', public.exam_cautions(pi.tenant_id, (SELECT r.patient_id FROM public.prescriptions r WHERE r.tenant_id = pi.tenant_id AND r.id = pi.prescription_id)),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'quantity', d.quantity, 'handed_at', d.handed_at, 'supply_days', d.supply_days,
                                   'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.handed_by)) ORDER BY d.handed_at DESC, d.id DESC)
                           FROM public.dispensings d WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'handed'), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- p: quantity; changed {allergy, pregnancy, side_effects}: true = something changed since the last time, which sends the patient back to the doctor; early_reason.
CREATE FUNCTION public.prescription_pickup_request(p_key text, p_item uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  pi public.prescription_items;
  s record;
  v_qty numeric;
  v_reason text := NULLIF(btrim(coalesce(p ->> 'early_reason', '')), '');
  v_early boolean;
  v_doctor boolean;
  v_id uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'quantity' - 'changed' - 'early_reason' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'changed') IS DISTINCT FROM 'object' OR (p -> 'changed') - 'allergy' - 'pregnancy' - 'side_effects' <> '{}'::jsonb
     OR EXISTS (SELECT 1 FROM unnest(ARRAY['allergy','pregnancy','side_effects']) k WHERE jsonb_typeof(p -> 'changed' -> k) IS DISTINCT FROM 'boolean')
     OR coalesce(p ->> 'quantity', '') !~ '^\d{1,5}$' OR v_reason IS NOT NULL AND length(v_reason) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: pickup' USING ERRCODE = '22023';
  END IF;
  v_qty := (p ->> 'quantity')::numeric;
  -- one request of a prescription at a time
  PERFORM 1 FROM public.prescriptions r JOIN public.prescription_items x ON x.tenant_id = r.tenant_id AND x.prescription_id = r.id
    WHERE x.tenant_id = a.tenant_id AND x.id = p_item FOR UPDATE OF r;
  SELECT * INTO pi FROM public.prescription_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item;
  IF NOT FOUND OR pi.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: prescription not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO s FROM public.prescription_item_state(pi);
  IF s.blocker IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', s.blocker USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = pi.tenant_id AND si.id = pi.stock_item_id AND public.pharmacy_special(si.tenant_id, si.catalog_item_id)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
  END IF;
  IF v_qty NOT BETWEEN 1 AND s.left_qty THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: pickup_quantity' USING ERRCODE = '22023';
  END IF;
  IF v_qty < s.left_qty AND s.parts + 2 > s.part_limit THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: last_part' USING ERRCODE = '55000';
  END IF;
  v_early := s.kind = 'repeat' AND s.normal_from > public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp());
  v_doctor := EXISTS (SELECT 1 FROM jsonb_each(p -> 'changed') c WHERE c.value = 'true'::jsonb);
  IF v_early AND v_reason IS NULL AND NOT v_doctor THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: early_reason' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.prescription_pickups (tenant_id, branch_id, prescription_id, prescription_item_id, kind, quantity, changed, early_from, early_reason, state, command_key, requested_by)
    VALUES (pi.tenant_id, pi.branch_id, pi.prescription_id, pi.id, s.kind, v_qty, p -> 'changed', CASE WHEN v_early AND v_reason IS NOT NULL THEN s.normal_from END, CASE WHEN v_early THEN v_reason END,
            CASE WHEN v_doctor THEN 'doctor' ELSE 'waiting' END, p_key, a.staff_id) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'prescription', pi.prescription_id, 'success', CASE WHEN v_doctor THEN 'prescription_pickup_doctor' ELSE 'prescription_pickup_requested' END);
  RETURN jsonb_build_object('id', v_id, 'state', CASE WHEN v_doctor THEN 'doctor' ELSE 'waiting' END);
END
$$;--> statement-breakpoint
CREATE FUNCTION public.prescription_pickup_cancel(p_pickup uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist','fo_cashier','manager']);
  k public.prescription_pickups;
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO k FROM public.prescription_pickups x WHERE x.tenant_id = a.tenant_id AND x.id = p_pickup FOR UPDATE;
  IF NOT FOUND OR k.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: pick-up not found' USING ERRCODE = 'P0002';
  END IF;
  IF k.state <> 'waiting' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pickup_%', k.state USING ERRCODE = '55000';
  END IF;
  UPDATE public.prescription_pickups SET state = 'cancelled', closed_by = a.staff_id, closed_at = clock_timestamp(), close_reason = btrim(p_reason) WHERE tenant_id = k.tenant_id AND id = k.id;
  PERFORM public.audit_append('settings_change', 'prescription', k.prescription_id, 'success', 'prescription_pickup_cancelled');
END
$$;--> statement-breakpoint
-- What the cashier has to bill: patient, medicine, quantity and price; nothing else of the prescription.
CREATE FUNCTION public.prescription_pickup_waiting(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', k.id, 'patient_id', pt.id, 'patient', pt.full_name, 'mrn', pt.mrn, 'name', cv.name, 'quantity', k.quantity, 'kind', k.kind,
                            'price', public.catalog_branch_price(si.catalog_item_id, k.branch_id, clock_timestamp()), 'requested_at', k.requested_at) ORDER BY k.requested_at, k.id)
                     FROM public.prescription_pickups k JOIN public.prescription_items pi ON pi.tenant_id = k.tenant_id AND pi.id = k.prescription_item_id
                     JOIN public.prescriptions rx ON rx.tenant_id = k.tenant_id AND rx.id = k.prescription_id
                     JOIN public.patients pt ON pt.tenant_id = rx.tenant_id AND pt.id = public.patient_canonical(rx.tenant_id, rx.patient_id)
                     JOIN public.stock_items si ON si.tenant_id = pi.tenant_id AND si.id = pi.stock_item_id
                     JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.item_id = si.catalog_item_id AND cv.state = 'active'
                    WHERE k.tenant_id = a.tenant_id AND k.branch_id = a.branch_id AND k.state = 'waiting' AND rx.valid_until > clock_timestamp()), '[]'::jsonb);
END
$$;--> statement-breakpoint
-- One bill for the waiting pick-ups of one patient: a sale without a visit at today's price, whose hand-over keeps its prescription (dispensings_guard).
CREATE FUNCTION public.prescription_pickup_bill(p_key text, p_pickups uuid[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  x record;
  v_invoice uuid;
  v_out jsonb;
BEGIN
  IF coalesce(cardinality(p_pickups), 0) NOT BETWEEN 1 AND 20 OR cardinality(p_pickups) <> (SELECT count(DISTINCT u) FROM unnest(p_pickups) u) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: pickup' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.prescriptions r WHERE r.tenant_id = a.tenant_id AND r.id IN (SELECT k.prescription_id FROM public.prescription_pickups k WHERE k.tenant_id = a.tenant_id AND k.id = ANY (p_pickups))
    ORDER BY r.id FOR UPDATE;
  PERFORM 1 FROM public.prescription_pickups k WHERE k.tenant_id = a.tenant_id AND k.id = ANY (p_pickups) ORDER BY k.id FOR UPDATE;
  SELECT count(*) AS n, count(DISTINCT public.patient_canonical(rx.tenant_id, rx.patient_id)) AS patients, count(DISTINCT k.branch_id) AS branches, bool_and(k.state = 'waiting') AS waiting,
         bool_and(rx.valid_until > clock_timestamp()) AS valid, min(k.branch_id::text)::uuid AS branch, min(public.patient_canonical(rx.tenant_id, rx.patient_id)::text) AS patient,
         jsonb_agg(jsonb_build_object('item_id', si.catalog_item_id, 'quantity', k.quantity::integer) ORDER BY k.id) AS lines
    INTO x FROM public.prescription_pickups k JOIN public.prescription_items pi ON pi.tenant_id = k.tenant_id AND pi.id = k.prescription_item_id
    JOIN public.prescriptions rx ON rx.tenant_id = k.tenant_id AND rx.id = k.prescription_id JOIN public.stock_items si ON si.tenant_id = pi.tenant_id AND si.id = pi.stock_item_id
   WHERE k.tenant_id = a.tenant_id AND k.id = ANY (p_pickups) AND (a.branch_id IS NULL OR k.branch_id = a.branch_id);
  IF x.n <> cardinality(p_pickups) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: pick-up not found' USING ERRCODE = 'P0002';
  END IF;
  IF x.patients <> 1 OR x.branches <> 1 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: one_patient' USING ERRCODE = '22023';
  END IF;
  IF NOT x.waiting THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pickup_closed' USING ERRCODE = '55000';
  END IF;
  IF NOT x.valid THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: prescription_expired' USING ERRCODE = '55000';
  END IF;
  v_invoice := public.invoice_open(p_key, x.branch, jsonb_build_object('patient_id', x.patient, 'counter', true));
  PERFORM pg_catalog.set_config('app.rx_pickup', p_pickups::text, true);
  v_out := public.invoice_issue(p_key, v_invoice, jsonb_build_object('lines', x.lines));
  PERFORM pg_catalog.set_config('app.rx_pickup', '', true);
  IF EXISTS (SELECT 1 FROM public.prescription_pickups k WHERE k.tenant_id = a.tenant_id AND k.id = ANY (p_pickups) AND k.state <> 'billed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pickup_closed' USING ERRCODE = '55000';
  END IF;
  RETURN v_out;
END
$$;--> statement-breakpoint
-- STOCK-04: a copy to buy elsewhere closes what was not handed over; a copy for the file closes nothing.
CREATE FUNCTION public.prescription_copy_make(p_key text, p_dispensing uuid, p_purpose text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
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
  IF NOT FOUND OR rx.signed_at IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: prescription not found' USING ERRCODE = 'P0002';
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

-- ── Compounded medicines ──────────────────────────────────────────────────────────────────────────────────────────────
-- p: use_by, storage, ingredients [{batch_id, depot_id, quantity} | {name, quantity, unit}].
CREATE FUNCTION public.medicine_compound(p_key text, p_dispensing uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  v_id uuid := public.uuid_generate_v7();
  v_today date := public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp());
  v_use_by date;
  v_block text;
  v_depot uuid;
  v_batch uuid;
  v_out jsonb := '[]'::jsonb;
  g record;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'use_by' - 'storage' - 'ingredients' <> '{}'::jsonb
     OR coalesce(p ->> 'use_by', '') !~ '^\d{4}-\d{2}-\d{2}$' OR coalesce(p ->> 'storage', '') NOT IN ('ruang','sejuk','dingin')
     OR jsonb_typeof(p -> 'ingredients') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'ingredients') NOT BETWEEN 1 AND 20
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'ingredients') x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR coalesce(x ->> 'quantity', '') !~ '^\d{1,7}(\.\d{1,4})?$' OR (x ->> 'quantity')::numeric <= 0
                  OR NOT CASE WHEN x ? 'batch_id' THEN x - 'batch_id' - 'depot_id' - 'quantity' = '{}'::jsonb AND coalesce(x ->> 'batch_id', '') ~ '^[0-9a-fA-F-]{36}$' AND coalesce(x ->> 'depot_id', '') ~ '^[0-9a-fA-F-]{36}$'
                              ELSE x - 'name' - 'quantity' - 'unit' = '{}'::jsonb AND length(btrim(coalesce(x ->> 'name', ''))) BETWEEN 2 AND 120 AND length(btrim(coalesce(x ->> 'unit', ''))) BETWEEN 1 AND 20 END) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: compounding' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_use_by := (p ->> 'use_by')::date;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_by' USING ERRCODE = '22023';
  END;
  IF (SELECT count(*) FILTER (WHERE x ? 'batch_id') <> count(DISTINCT (lower(x ->> 'batch_id'), lower(x ->> 'depot_id'))) FILTER (WHERE x ? 'batch_id') FROM jsonb_array_elements(p -> 'ingredients') x) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: ingredient_repeated' USING ERRCODE = '22023';
  END IF;
  IF NOT public.dispensing_compounded(d) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_a_compounded_product' USING ERRCODE = '22023';
  END IF;
  IF d.state <> 'queued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  v_block := public.dispensing_blocker(d);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  END IF;
  IF (public.dispensing_compounding(d)).id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_made' USING ERRCODE = '55000';
  END IF;
  -- long enough for the days of use; at most 180 days (provisional: the pharmacist decides per form)
  IF v_use_by <= v_today OR v_use_by > v_today + 180 OR v_use_by < v_today + coalesce(d.supply_days, 0) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_by' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id AND b.id IN (SELECT (x ->> 'batch_id')::uuid FROM jsonb_array_elements(p -> 'ingredients') x WHERE x ? 'batch_id') ORDER BY b.id FOR UPDATE;
  PERFORM 1 FROM public.batch_holdings h WHERE h.tenant_id = d.tenant_id AND h.batch_id IN (SELECT (x ->> 'batch_id')::uuid FROM jsonb_array_elements(p -> 'ingredients') x WHERE x ? 'batch_id') ORDER BY h.id FOR UPDATE;
  FOR g IN SELECT x.v, (x.v ->> 'batch_id')::uuid AS batch, (x.v ->> 'depot_id')::uuid AS depot, (x.v ->> 'quantity')::numeric AS q, b.id, b.batch_no, b.branch_id, si.id AS item, si.unit, si.catalog_item_id, lb.name
             FROM jsonb_array_elements(p -> 'ingredients') WITH ORDINALITY x(v, o) LEFT JOIN public.stock_batches b ON b.tenant_id = d.tenant_id AND b.id::text = lower(x.v ->> 'batch_id')
             LEFT JOIN public.stock_items si ON si.tenant_id = b.tenant_id AND si.id = b.item_id LEFT JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb ON true ORDER BY x.o LOOP
    IF g.v ? 'batch_id' THEN
      IF g.id IS NULL OR g.branch_id <> d.branch_id OR NOT EXISTS (SELECT 1 FROM public.depots x WHERE x.tenant_id = d.tenant_id AND x.branch_id = d.branch_id AND x.id = g.depot AND x.active) THEN
        RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
      END IF;
      IF public.pharmacy_special(d.tenant_id, g.catalog_item_id) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
      END IF;
      IF public.stock_item_group(d.tenant_id, g.item) = 'compounded' THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: ingredient_compounded' USING ERRCODE = '22023';
      END IF;
      PERFORM public.stock_assert_fit_depot(d.tenant_id, g.batch, g.depot, g.q);
      PERFORM public.material_vial_take(d.tenant_id, g.batch, g.depot, least(g.q, coalesce((SELECT v.remaining FROM public.opened_vials v WHERE v.tenant_id = d.tenant_id AND v.batch_id = g.batch
                                                                                             AND v.depot_id = g.depot AND v.state = 'open' AND public.stock_vial_unfit(v) IS NULL), 0)));
      PERFORM public.stock_move_depot(d.tenant_id, g.batch, g.depot, 'consume', -g.q, NULL, 'compounding', v_id, a.staff_id, a.role, NULL);
      v_out := v_out || jsonb_build_object('name', g.name, 'quantity', g.q, 'unit', g.unit, 'batch_id', g.batch, 'batch_no', g.batch_no);
    ELSE
      v_out := v_out || jsonb_build_object('name', btrim(g.v ->> 'name'), 'quantity', g.q, 'unit', btrim(g.v ->> 'unit'));
    END IF;
  END LOOP;
  v_depot := coalesce((SELECT x.id FROM public.depots x WHERE x.tenant_id = d.tenant_id AND x.branch_id = d.branch_id AND x.kind = 'apotek' AND x.active ORDER BY x.created_at, x.id LIMIT 1),
                      public.depot_default(d.tenant_id, d.branch_id));
  PERFORM pg_catalog.set_config('app.compounding', d.stock_item_id::text, true);
  INSERT INTO public.stock_batches (tenant_id, branch_id, item_id, batch_no, expiry, quantity)
  VALUES (d.tenant_id, d.branch_id, d.stock_item_id, 'RC' || to_char(v_today, 'YYMMDD') || '-' || upper(right(replace(v_id::text, '-', ''), 6)), v_use_by, 0) RETURNING id INTO v_batch;
  PERFORM pg_catalog.set_config('app.compounding', '', true);
  -- provisional until the accountant confirms: the ingredients are the cost (materials_cost), so the made medicine enters stock at nothing and is not counted twice
  INSERT INTO public.stock_receipt_costs (tenant_id, branch_id, item_id, source_kind, source_id, unit_cost, created_by, created_as)
  VALUES (d.tenant_id, d.branch_id, d.stock_item_id, 'compounding', v_id, 0, a.staff_id, a.role);
  PERFORM public.stock_move_depot(d.tenant_id, v_batch, v_depot, 'receive', d.quantity, 'Racikan', 'compounding', v_id, a.staff_id, a.role, NULL);
  BEGIN
    INSERT INTO public.medicine_compoundings (id, tenant_id, branch_id, dispensing_id, item_id, batch_id, depot_id, quantity, use_by, storage, ingredients, command_key, by, "as")
    VALUES (v_id, d.tenant_id, d.branch_id, d.id, d.stock_item_id, v_batch, v_depot, d.quantity, v_use_by, p ->> 'storage', v_out, p_key, a.staff_id, a.role);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'medicine_compounded');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (d.branch_id, 'MedicineCompounded', 'medicine_compounding', v_id, jsonb_build_object('compounding_id', v_id));
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.compounding_options(p_dispensing uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist']);
  d public.dispensings;
BEGIN
  SELECT * INTO d FROM public.dispensings x WHERE x.tenant_id = a.tenant_id AND x.id = p_dispensing;
  IF NOT FOUND OR d.branch_id <> a.branch_id OR NOT public.pharmacy_readable(d.tenant_id, d.branch_id) OR NOT public.dispensing_compounded(d) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: dispensing not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('today', public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp()), 'wait_days', public.compounding_wait_days(d.external_use),
    'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id', sb.id, 'depot_id', h.depot_id, 'depot', dp.name, 'item', public.pharmacy_item_name(sb.tenant_id, sb.item_id), 'batch_no', sb.batch_no,
                                            'expiry', sb.expiry, 'held', h.quantity) ORDER BY sb.item_id, sb.expiry, sb.id, h.depot_id)
                           FROM public.batch_holdings h JOIN public.stock_batches sb ON sb.tenant_id = h.tenant_id AND sb.id = h.batch_id
                           JOIN public.stock_items si ON si.tenant_id = sb.tenant_id AND si.id = sb.item_id AND si.active
                           JOIN public.depots dp ON dp.tenant_id = h.tenant_id AND dp.id = h.depot_id AND dp.active
                          WHERE h.tenant_id = a.tenant_id AND h.branch_id = a.branch_id AND h.quantity > 0 AND public.stock_unfit_reason(sb) IS NULL
                            AND NOT public.pharmacy_special(si.tenant_id, si.catalog_item_id) AND public.stock_item_group(si.tenant_id, si.id) IS DISTINCT FROM 'compounded'), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- STOCK-22: the number on the paper behind each line of the printed stock card, and the supplier. A role that does not see whose medicine it was gets neither.
CREATE FUNCTION public.stock_card_documents(p_item uuid, p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
  v_mask boolean := a.role IN ('purchasing','auditor');
  v_tz text;
BEGIN
  IF p_from > p_to THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.stock_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch;
  RETURN coalesce((SELECT jsonb_object_agg(x.id, jsonb_build_object('number', x.number, 'party', x.party)) FROM (
    SELECT m.id,
           coalesce(CASE m.source_kind
             WHEN 'supplier_receipt' THEN (SELECT r.delivery_note FROM public.supplier_receipts r WHERE r.tenant_id = m.tenant_id AND r.id = m.source_id)
             WHEN 'goods_receipt' THEN (SELECT r.delivery_note FROM public.goods_receipts r WHERE r.tenant_id = m.tenant_id AND r.id = m.source_id)
             WHEN 'supplier_return' THEN (SELECT r.credit_note_ref FROM public.supplier_returns r WHERE r.tenant_id = m.tenant_id AND r.id = m.source_id)
             WHEN 'depot_transfer' THEN (SELECT r.request_no FROM public.depot_transfer_requests r WHERE r.tenant_id = m.tenant_id AND r.transfer_id = m.source_id AND r.request_no IS NOT NULL ORDER BY r.recorded_at LIMIT 1)
             WHEN 'stock_disposal' THEN (SELECT r.handover_no FROM public.stock_disposal_papers r WHERE r.tenant_id = m.tenant_id AND r.disposal_id = m.source_id AND r.handover_no IS NOT NULL ORDER BY r.at DESC LIMIT 1)
             WHEN 'dispensing' THEN (SELECT i.number FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id
                                       JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id WHERE d.tenant_id = m.tenant_id AND d.id = m.source_id)
           END, upper(right(replace(m.source_id::text, '-', ''), 8))) AS number,
           CASE m.source_kind
             WHEN 'supplier_receipt' THEN (SELECT s.name FROM public.supplier_receipts r JOIN public.suppliers s ON s.tenant_id = r.tenant_id AND s.id = r.supplier_id WHERE r.tenant_id = m.tenant_id AND r.id = m.source_id)
             WHEN 'goods_receipt' THEN (SELECT s.name FROM public.goods_receipts r JOIN public.suppliers s ON s.tenant_id = r.tenant_id AND s.id = r.supplier_id WHERE r.tenant_id = m.tenant_id AND r.id = m.source_id)
             WHEN 'supplier_return' THEN (SELECT s.name FROM public.supplier_returns r JOIN public.suppliers s ON s.tenant_id = r.tenant_id AND s.id = r.supplier_id WHERE r.tenant_id = m.tenant_id AND r.id = m.source_id)
           END AS party
      FROM public.stock_movements m
     WHERE m.tenant_id = a.tenant_id AND m.branch_id = v_branch AND m.item_id = p_item AND NOT (v_mask AND m.kind IN ('issue','consume','return','waste','dispense'))
       AND (p_from IS NULL OR m.created_at >= p_from::timestamp AT TIME ZONE v_tz) AND (p_to IS NULL OR m.created_at < (p_to + 1)::timestamp AT TIME ZONE v_tz)
     ORDER BY m.seq DESC LIMIT 1001) x), '{}'::jsonb);
END
$$;--> statement-breakpoint
UPDATE public.event_consumers SET event_types = (SELECT array_agg(DISTINCT x) FROM unnest(event_types || ARRAY['MedicineCompounded']) AS x) WHERE name = 'ledger.posting';--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_card_documents(uuid, uuid, date, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_card_documents(uuid, uuid, date, date) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_item_profile_set(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_item_profile_set(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_item_profile_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_item_profile_get(uuid) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_item_profile_list() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_item_profile_list() TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pharmacy_rules_set(text, date, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pharmacy_rules_set(text, date, boolean) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_days_set(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.dispensing_days_set(uuid, integer) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_split(text, uuid, numeric) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.dispensing_split(text, uuid, numeric) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.prescription_pickup_list(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.prescription_pickup_list(text) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.prescription_pickup_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.prescription_pickup_get(uuid) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.prescription_pickup_request(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.prescription_pickup_request(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.prescription_pickup_cancel(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.prescription_pickup_cancel(uuid, text) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.prescription_pickup_waiting(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.prescription_pickup_waiting(uuid) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.prescription_pickup_bill(text, uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.prescription_pickup_bill(text, uuid[]) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.prescription_copy_make(text, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.prescription_copy_make(text, uuid, text) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.medicine_compound(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.medicine_compound(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.compounding_options(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.compounding_options(uuid) TO clinic_app;
