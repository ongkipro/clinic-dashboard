-- 0234_purchasing_rules: b-stock-2 (GAPS-NEXT N09, RULES-BUILD P14: BILLING-PO-BYPASS, STOCK-28, STOCK-29, STOCK-33).
--   1. Medicine purchasing (supplier licence, order letter signed by the pharmacist with SIPA, receipt confirmed by the pharmacist, the orderer does
--      not receive) holds per branch from the date set in purchasing_rule_starts; no row = not yet. PROVISIONAL until the pharmacist confirms.
--      Always, without a date: nothing from the special list is ordered or received, and a cash purchase ("Pembelian Tunai") never carries medicine.
--   2. A receipt without an order at or above SET-43 "po_owner" is recorded at once and waits for the owner: its supplier invoice is not paid before.
--      It starts with this migration; earlier receipts have no request and stay payable.
--   3. A wrong receipt is reversed by a new entry while nothing of it was used, moved or invoiced; it leaves at the value it came in with.
--   4. Invoice papers, one-invoice reader, a version on Ubah PO, transfer destinations by name.
-- Expand-only. Functions replaced from their only (or newest) body, with owner, grants and search_path kept: see the lines marked 0234.
-- A row that is closed once: never deleted; only the columns named as trigger arguments change, the first of them from null to a value.
CREATE FUNCTION public.purchasing_rows_close_once() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% rows are never deleted', TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF to_jsonb(NEW) ->> TG_ARGV[0] IS NOT NULL THEN
      RAISE EXCEPTION '% rows open unclosed', TG_TABLE_NAME USING ERRCODE = '42501';
    END IF;
  ELSIF to_jsonb(OLD) ->> TG_ARGV[0] IS NOT NULL OR to_jsonb(NEW) ->> TG_ARGV[0] IS NULL OR to_jsonb(NEW) - TG_ARGV::text[] IS DISTINCT FROM to_jsonb(OLD) - TG_ARGV::text[] THEN
    RAISE EXCEPTION '% rows are closed once and keep what was recorded', TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.purchasing_rows_close_once() FROM PUBLIC;--> statement-breakpoint
CREATE TABLE "purchasing_rule_starts" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"active" boolean NOT NULL,
	"command_key" text NOT NULL,
	"set_by" uuid NOT NULL,
	"set_as" text NOT NULL,
	"set_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "purchasing_rule_starts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "purchasing_rule_starts_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "purchasing_rule_starts_check" CHECK ("purchasing_rule_starts"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "purchasing_rule_starts"."set_as" in ('owner','pharmacist'))
);
--> statement-breakpoint
ALTER TABLE "purchasing_rule_starts" ADD CONSTRAINT "purchasing_rule_starts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchasing_rule_starts" ADD CONSTRAINT "purchasing_rule_starts_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchasing_rule_starts" ADD CONSTRAINT "purchasing_rule_starts_by_fk" FOREIGN KEY ("tenant_id","set_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchasing_rule_starts_branch_idx" ON "purchasing_rule_starts" USING btree ("tenant_id","branch_id","starts_on");--> statement-breakpoint
ALTER TABLE public.purchasing_rule_starts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER purchasing_rule_starts_guard BEFORE INSERT OR UPDATE OR DELETE ON public.purchasing_rule_starts FOR EACH ROW EXECUTE FUNCTION public.payables_rows_insert_only();--> statement-breakpoint
ALTER TABLE public.purchasing_rule_starts ENABLE ALWAYS TRIGGER purchasing_rule_starts_guard;--> statement-breakpoint
CREATE TRIGGER purchasing_rule_starts_no_truncate BEFORE TRUNCATE ON public.purchasing_rule_starts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.purchasing_rule_starts ENABLE ALWAYS TRIGGER purchasing_rule_starts_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.purchasing_rule_starts', 'tenant-shared', 'purchasing', '{}', 'purchasing_rules_set (src/modules/purchasing)', 'the branch where the rules hold');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.purchasing_rule_starts', 'never');--> statement-breakpoint
CREATE TABLE "supplier_licences" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"licence_no" text NOT NULL,
	"licence_until" date,
	"certificate_no" text NOT NULL,
	"certificate_until" date NOT NULL,
	"command_key" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_as" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "supplier_licences_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "supplier_licences_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "supplier_licences_check" CHECK ("supplier_licences"."kind" in ('produsen','distributor') and length(btrim("supplier_licences"."licence_no")) between 3 and 80 and length(btrim("supplier_licences"."certificate_no")) between 3 and 80 and "supplier_licences"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
ALTER TABLE "supplier_licences" ADD CONSTRAINT "supplier_licences_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_licences" ADD CONSTRAINT "supplier_licences_supplier_fk" FOREIGN KEY ("tenant_id","supplier_id") REFERENCES "public"."suppliers"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_licences" ADD CONSTRAINT "supplier_licences_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_licences_supplier_idx" ON "supplier_licences" USING btree ("tenant_id","supplier_id","recorded_at");--> statement-breakpoint
ALTER TABLE public.supplier_licences ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER supplier_licences_guard BEFORE INSERT OR UPDATE OR DELETE ON public.supplier_licences FOR EACH ROW EXECUTE FUNCTION public.payables_rows_insert_only();--> statement-breakpoint
ALTER TABLE public.supplier_licences ENABLE ALWAYS TRIGGER supplier_licences_guard;--> statement-breakpoint
CREATE TRIGGER supplier_licences_no_truncate BEFORE TRUNCATE ON public.supplier_licences FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.supplier_licences ENABLE ALWAYS TRIGGER supplier_licences_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.supplier_licences', 'tenant-shared', 'purchasing', '{}', 'supplier_licence_record (src/modules/purchasing)', 'none: the supplier serves the whole clinic');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.supplier_licences', 'never');--> statement-breakpoint
CREATE TABLE "purchase_order_signatures" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"po_id" uuid NOT NULL,
	"version" text NOT NULL,
	"sipa_number" text NOT NULL,
	"command_key" text NOT NULL,
	"signed_by" uuid NOT NULL,
	"signed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "purchase_order_signatures_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "purchase_order_signatures_version_key" UNIQUE("tenant_id","po_id","version"),
	CONSTRAINT "purchase_order_signatures_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "purchase_order_signatures_check" CHECK ("purchase_order_signatures"."version" ~ '^[0-9a-f]{32}$' and length(btrim("purchase_order_signatures"."sipa_number")) between 2 and 80 and "purchase_order_signatures"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
ALTER TABLE "purchase_order_signatures" ADD CONSTRAINT "purchase_order_signatures_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_signatures" ADD CONSTRAINT "purchase_order_signatures_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_signatures" ADD CONSTRAINT "purchase_order_signatures_po_fk" FOREIGN KEY ("tenant_id","po_id") REFERENCES "public"."purchase_orders"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_signatures" ADD CONSTRAINT "purchase_order_signatures_by_fk" FOREIGN KEY ("tenant_id","signed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.purchase_order_signatures ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER purchase_order_signatures_guard BEFORE INSERT OR UPDATE OR DELETE ON public.purchase_order_signatures FOR EACH ROW EXECUTE FUNCTION public.payables_rows_insert_only();--> statement-breakpoint
ALTER TABLE public.purchase_order_signatures ENABLE ALWAYS TRIGGER purchase_order_signatures_guard;--> statement-breakpoint
CREATE TRIGGER purchase_order_signatures_no_truncate BEFORE TRUNCATE ON public.purchase_order_signatures FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.purchase_order_signatures ENABLE ALWAYS TRIGGER purchase_order_signatures_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.purchase_order_signatures', 'tenant-shared', 'purchasing', '{}', 'po_sign (src/modules/purchasing)', 'the ordering branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.purchase_order_signatures', 'never');--> statement-breakpoint
CREATE TABLE "receiving_delegations" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"valid_until" date NOT NULL,
	"paper_ref" text NOT NULL,
	"file_name" text NOT NULL,
	"media_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"content" "bytea" NOT NULL,
	"command_key" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"revoke_reason" text,
	CONSTRAINT "receiving_delegations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "receiving_delegations_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "receiving_delegations_check" CHECK ("receiving_delegations"."valid_until" >= "receiving_delegations"."valid_from" and "receiving_delegations"."staff_id" <> "receiving_delegations"."recorded_by" and length(btrim("receiving_delegations"."paper_ref")) between 2 and 120 and "receiving_delegations"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and num_nonnulls("receiving_delegations"."revoked_at", "receiving_delegations"."revoked_by", "receiving_delegations"."revoke_reason") in (0, 3) and ("receiving_delegations"."revoke_reason" is null or length(btrim("receiving_delegations"."revoke_reason")) between 3 and 300)
      and "receiving_delegations"."sha256" = encode(sha256("receiving_delegations"."content"), 'hex') and "receiving_delegations"."size_bytes" between 1 and 5242880 and "receiving_delegations"."size_bytes" = octet_length("receiving_delegations"."content")
      and "receiving_delegations"."media_type" in ('application/pdf','image/png','image/jpeg') and length("receiving_delegations"."file_name") between 1 and 200 and "receiving_delegations"."file_name" !~ '[/\\]')
);
--> statement-breakpoint
ALTER TABLE "receiving_delegations" ADD CONSTRAINT "receiving_delegations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receiving_delegations" ADD CONSTRAINT "receiving_delegations_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receiving_delegations" ADD CONSTRAINT "receiving_delegations_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receiving_delegations" ADD CONSTRAINT "receiving_delegations_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receiving_delegations" ADD CONSTRAINT "receiving_delegations_revoked_by_fk" FOREIGN KEY ("tenant_id","revoked_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.receiving_delegations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER receiving_delegations_guard BEFORE INSERT OR UPDATE OR DELETE ON public.receiving_delegations FOR EACH ROW EXECUTE FUNCTION public.purchasing_rows_close_once('revoked_at','revoked_by','revoke_reason');--> statement-breakpoint
ALTER TABLE public.receiving_delegations ENABLE ALWAYS TRIGGER receiving_delegations_guard;--> statement-breakpoint
CREATE TRIGGER receiving_delegations_no_truncate BEFORE TRUNCATE ON public.receiving_delegations FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.receiving_delegations ENABLE ALWAYS TRIGGER receiving_delegations_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.receiving_delegations', 'tenant-shared', 'purchasing', '{}', 'receiving_delegation_record, receiving_delegation_revoke (src/modules/purchasing)', 'the branch where it is valid');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.receiving_delegations', 'never');--> statement-breakpoint
CREATE TABLE "goods_receipt_drafts" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"po_id" uuid,
	"receipt" jsonb NOT NULL,
	"checks" jsonb NOT NULL,
	"command_key" text NOT NULL,
	"prepared_by" uuid NOT NULL,
	"prepared_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"receipt_id" uuid,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"close_reason" text,
	CONSTRAINT "goods_receipt_drafts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "goods_receipt_drafts_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "goods_receipt_drafts_check" CHECK (jsonb_typeof("goods_receipt_drafts"."receipt") = 'object' and jsonb_typeof("goods_receipt_drafts"."checks") = 'object' and "goods_receipt_drafts"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and ("goods_receipt_drafts"."closed_at" is null) = ("goods_receipt_drafts"."closed_by" is null) and num_nonnulls("goods_receipt_drafts"."receipt_id", "goods_receipt_drafts"."close_reason") = case when "goods_receipt_drafts"."closed_at" is null then 0 else 1 end
      and ("goods_receipt_drafts"."close_reason" is null or length(btrim("goods_receipt_drafts"."close_reason")) between 3 and 300))
);
--> statement-breakpoint
ALTER TABLE "goods_receipt_drafts" ADD CONSTRAINT "goods_receipt_drafts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_drafts" ADD CONSTRAINT "goods_receipt_drafts_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_drafts" ADD CONSTRAINT "goods_receipt_drafts_supplier_fk" FOREIGN KEY ("tenant_id","supplier_id") REFERENCES "public"."suppliers"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_drafts" ADD CONSTRAINT "goods_receipt_drafts_po_fk" FOREIGN KEY ("tenant_id","po_id") REFERENCES "public"."purchase_orders"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_drafts" ADD CONSTRAINT "goods_receipt_drafts_receipt_fk" FOREIGN KEY ("tenant_id","receipt_id") REFERENCES "public"."goods_receipts"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_drafts" ADD CONSTRAINT "goods_receipt_drafts_by_fk" FOREIGN KEY ("tenant_id","prepared_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_drafts" ADD CONSTRAINT "goods_receipt_drafts_closed_by_fk" FOREIGN KEY ("tenant_id","closed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "goods_receipt_drafts_po_key" ON "goods_receipt_drafts" USING btree ("tenant_id","po_id") WHERE "goods_receipt_drafts"."closed_at" is null and "goods_receipt_drafts"."po_id" is not null;--> statement-breakpoint
ALTER TABLE public.goods_receipt_drafts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER goods_receipt_drafts_guard BEFORE INSERT OR UPDATE OR DELETE ON public.goods_receipt_drafts FOR EACH ROW EXECUTE FUNCTION public.purchasing_rows_close_once('closed_at','closed_by','close_reason','receipt_id');--> statement-breakpoint
ALTER TABLE public.goods_receipt_drafts ENABLE ALWAYS TRIGGER goods_receipt_drafts_guard;--> statement-breakpoint
CREATE TRIGGER goods_receipt_drafts_no_truncate BEFORE TRUNCATE ON public.goods_receipt_drafts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.goods_receipt_drafts ENABLE ALWAYS TRIGGER goods_receipt_drafts_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.goods_receipt_drafts', 'tenant-shared', 'purchasing', '{}', 'goods_receipt_submit, goods_receipt_draft_close (src/modules/purchasing)', 'the receiving branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.goods_receipt_drafts', 'never');--> statement-breakpoint
CREATE TABLE "goods_receipt_checks" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"checked" boolean NOT NULL,
	"temperature" numeric,
	"mismatch" text,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "goods_receipt_checks_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "goods_receipt_checks_receipt_key" UNIQUE("tenant_id","receipt_id"),
	CONSTRAINT "goods_receipt_checks_check" CHECK (("goods_receipt_checks"."temperature" is null or "goods_receipt_checks"."temperature" between -80 and 60 and scale("goods_receipt_checks"."temperature") <= 1) and ("goods_receipt_checks"."mismatch" is null or length(btrim("goods_receipt_checks"."mismatch")) between 3 and 500))
);
--> statement-breakpoint
ALTER TABLE "goods_receipt_checks" ADD CONSTRAINT "goods_receipt_checks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_checks" ADD CONSTRAINT "goods_receipt_checks_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_checks" ADD CONSTRAINT "goods_receipt_checks_receipt_fk" FOREIGN KEY ("tenant_id","receipt_id") REFERENCES "public"."goods_receipts"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_checks" ADD CONSTRAINT "goods_receipt_checks_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.goods_receipt_checks ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER goods_receipt_checks_guard BEFORE INSERT OR UPDATE OR DELETE ON public.goods_receipt_checks FOR EACH ROW EXECUTE FUNCTION public.payables_rows_insert_only();--> statement-breakpoint
ALTER TABLE public.goods_receipt_checks ENABLE ALWAYS TRIGGER goods_receipt_checks_guard;--> statement-breakpoint
CREATE TRIGGER goods_receipt_checks_no_truncate BEFORE TRUNCATE ON public.goods_receipt_checks FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.goods_receipt_checks ENABLE ALWAYS TRIGGER goods_receipt_checks_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.goods_receipt_checks', 'tenant-shared', 'purchasing', '{}', 'goods_receipt_submit (src/modules/purchasing)', 'the receiving branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.goods_receipt_checks', 'never');--> statement-breakpoint
CREATE TABLE "goods_receipt_reversals" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"value" bigint NOT NULL,
	"grni" bigint NOT NULL,
	"reason" text NOT NULL,
	"command_key" text NOT NULL,
	"reversed_by" uuid NOT NULL,
	"reversed_as" text NOT NULL,
	"reversed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "goods_receipt_reversals_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "goods_receipt_reversals_receipt_key" UNIQUE("tenant_id","receipt_id"),
	CONSTRAINT "goods_receipt_reversals_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "goods_receipt_reversals_check" CHECK ("goods_receipt_reversals"."value" between 0 and 1000000000000000000 and "goods_receipt_reversals"."grni" between 0 and 1000000000000000000 and length(btrim("goods_receipt_reversals"."reason")) between 3 and 300 and "goods_receipt_reversals"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "goods_receipt_reversals"."reversed_as" in ('pharmacist','purchasing'))
);
--> statement-breakpoint
ALTER TABLE "goods_receipt_reversals" ADD CONSTRAINT "goods_receipt_reversals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_reversals" ADD CONSTRAINT "goods_receipt_reversals_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_reversals" ADD CONSTRAINT "goods_receipt_reversals_receipt_fk" FOREIGN KEY ("tenant_id","receipt_id") REFERENCES "public"."goods_receipts"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_reversals" ADD CONSTRAINT "goods_receipt_reversals_by_fk" FOREIGN KEY ("tenant_id","reversed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.goods_receipt_reversals ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER goods_receipt_reversals_guard BEFORE INSERT OR UPDATE OR DELETE ON public.goods_receipt_reversals FOR EACH ROW EXECUTE FUNCTION public.payables_rows_insert_only();--> statement-breakpoint
ALTER TABLE public.goods_receipt_reversals ENABLE ALWAYS TRIGGER goods_receipt_reversals_guard;--> statement-breakpoint
CREATE TRIGGER goods_receipt_reversals_no_truncate BEFORE TRUNCATE ON public.goods_receipt_reversals FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.goods_receipt_reversals ENABLE ALWAYS TRIGGER goods_receipt_reversals_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.goods_receipt_reversals', 'tenant-shared', 'purchasing', '{}', 'goods_receipt_reverse (src/modules/purchasing)', 'the receiving branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.goods_receipt_reversals', 'never');--> statement-breakpoint
CREATE TABLE "goods_receipt_reviews" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"source_kind" text NOT NULL,
	"source_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"owner_from" bigint NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"approval_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "goods_receipt_reviews_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "goods_receipt_reviews_approval_key" UNIQUE("tenant_id","approval_id"),
	CONSTRAINT "goods_receipt_reviews_check" CHECK ("goods_receipt_reviews"."source_kind" in ('goods_receipt','supplier_receipt') and "goods_receipt_reviews"."amount" between 0 and 1000000000000000000 and "goods_receipt_reviews"."owner_from" between 0 and "goods_receipt_reviews"."amount"
      and "goods_receipt_reviews"."state" in ('pending','approved','rejected','cancelled') and ("goods_receipt_reviews"."state" = 'pending') = ("goods_receipt_reviews"."closed_at" is null))
);
--> statement-breakpoint
ALTER TABLE "goods_receipt_reviews" ADD CONSTRAINT "goods_receipt_reviews_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_reviews" ADD CONSTRAINT "goods_receipt_reviews_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_reviews" ADD CONSTRAINT "goods_receipt_reviews_supplier_fk" FOREIGN KEY ("tenant_id","supplier_id") REFERENCES "public"."suppliers"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_reviews" ADD CONSTRAINT "goods_receipt_reviews_approval_fk" FOREIGN KEY ("tenant_id","approval_id") REFERENCES "public"."approvals"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goods_receipt_reviews" ADD CONSTRAINT "goods_receipt_reviews_by_fk" FOREIGN KEY ("tenant_id","requested_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "goods_receipt_reviews_live_key" ON "goods_receipt_reviews" USING btree ("tenant_id","source_id") WHERE "goods_receipt_reviews"."state" in ('pending','approved');--> statement-breakpoint
ALTER TABLE public.goods_receipt_reviews ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER goods_receipt_reviews_guard BEFORE INSERT OR UPDATE OR DELETE ON public.goods_receipt_reviews FOR EACH ROW EXECUTE FUNCTION public.purchasing_rows_close_once('closed_at','state');--> statement-breakpoint
ALTER TABLE public.goods_receipt_reviews ENABLE ALWAYS TRIGGER goods_receipt_reviews_guard;--> statement-breakpoint
CREATE TRIGGER goods_receipt_reviews_no_truncate BEFORE TRUNCATE ON public.goods_receipt_reviews FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.goods_receipt_reviews ENABLE ALWAYS TRIGGER goods_receipt_reviews_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.goods_receipt_reviews', 'tenant-shared', 'purchasing', '{}', 'receipt_review_open, receipt_review_sync (src/modules/purchasing)', 'the receiving branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.goods_receipt_reviews', 'never');--> statement-breakpoint
CREATE TABLE "supplier_invoice_papers" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"media_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"content" "bytea" NOT NULL,
	"command_key" text NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "supplier_invoice_papers_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "supplier_invoice_papers_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "supplier_invoice_papers_check" CHECK ("supplier_invoice_papers"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "supplier_invoice_papers"."sha256" = encode(sha256("supplier_invoice_papers"."content"), 'hex') and "supplier_invoice_papers"."size_bytes" between 1 and 5242880 and "supplier_invoice_papers"."size_bytes" = octet_length("supplier_invoice_papers"."content")
      and "supplier_invoice_papers"."media_type" in ('application/pdf','image/png','image/jpeg') and length("supplier_invoice_papers"."file_name") between 1 and 200 and "supplier_invoice_papers"."file_name" !~ '[/\\]')
);
--> statement-breakpoint
ALTER TABLE "supplier_invoice_papers" ADD CONSTRAINT "supplier_invoice_papers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoice_papers" ADD CONSTRAINT "supplier_invoice_papers_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoice_papers" ADD CONSTRAINT "supplier_invoice_papers_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "public"."supplier_invoices"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoice_papers" ADD CONSTRAINT "supplier_invoice_papers_by_fk" FOREIGN KEY ("tenant_id","uploaded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_invoice_papers_invoice_idx" ON "supplier_invoice_papers" USING btree ("tenant_id","invoice_id");--> statement-breakpoint
ALTER TABLE public.supplier_invoice_papers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER supplier_invoice_papers_guard BEFORE INSERT OR UPDATE OR DELETE ON public.supplier_invoice_papers FOR EACH ROW EXECUTE FUNCTION public.payables_rows_insert_only();--> statement-breakpoint
ALTER TABLE public.supplier_invoice_papers ENABLE ALWAYS TRIGGER supplier_invoice_papers_guard;--> statement-breakpoint
CREATE TRIGGER supplier_invoice_papers_no_truncate BEFORE TRUNCATE ON public.supplier_invoice_papers FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.supplier_invoice_papers ENABLE ALWAYS TRIGGER supplier_invoice_papers_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.supplier_invoice_papers', 'tenant-shared', 'purchasing', '{}', 'supplier_invoice_paper_add (src/modules/purchasing)', 'the invoiced branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.supplier_invoice_papers', 'never');--> statement-breakpoint
-- The owner decides; whoever recorded the receipt asks and never decides (as purchase_order, 0196).
INSERT INTO public.approval_types (key, label, requester_roles, approver_roles, owner_self) VALUES
  ('goods_receipt', 'Penerimaan tanpa PO', '{purchasing,pharmacist}', '{owner}', false);--> statement-breakpoint

-- ── What is a medicine, a licence, a signature ─────────────────────────────────────────────────────────────────
CREATE FUNCTION public.stock_item_medicine(si public.stock_items) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- registered as a medicine (BPOM D… or G…), on the special list, a toxin, or ever prescribed and not registered as a cosmetic or a device
  SELECT public.pharmacy_special(si.tenant_id, si.catalog_item_id) OR si.toxin OR coalesce(si.registration_no, '') ~* '^\s*[DG][A-Z]{2}[ .-]*\d'
      OR coalesce(si.registration_no, '') !~* '^\s*(N[A-E][ .-]*\d|AK[LD])'
         AND EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = si.tenant_id AND d.stock_item_id = si.id AND d.prescription_item_id IS NOT NULL)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_item_medicine(public.stock_items) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.purchasing_rules_on(p_tenant uuid, p_branch uuid, p_at timestamptz) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT s.active FROM public.purchasing_rule_starts s WHERE s.tenant_id = p_tenant AND s.branch_id = p_branch AND s.set_at <= p_at
                      AND s.starts_on <= public.stock_local_date(p_tenant, p_branch, p_at) ORDER BY s.starts_on DESC, s.set_at DESC, s.id DESC LIMIT 1), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.purchasing_rules_on(uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.supplier_cash(p_tenant uuid, p_supplier uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.tenant_id = p_tenant AND s.id = p_supplier AND s.name ~* '^\s*pembelian\s+tunai')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_cash(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.supplier_licensed(p_tenant uuid, p_supplier uuid, p_on date) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- the newest record counts; an expired licence or certificate is no licence
  SELECT NOT public.supplier_cash(p_tenant, p_supplier) AND coalesce((SELECT (l.licence_until IS NULL OR l.licence_until >= p_on) AND l.certificate_until >= p_on
    FROM public.supplier_licences l WHERE l.tenant_id = p_tenant AND l.supplier_id = p_supplier ORDER BY l.recorded_at DESC, l.id DESC LIMIT 1), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_licensed(uuid, uuid, date) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.pharmacist_sipa(p_tenant uuid, p_staff uuid, p_branch uuid, p_on date) RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.number FROM public.staff_credentials c WHERE c.tenant_id = p_tenant AND c.staff_id = p_staff AND c.kind = 'sipa' AND c.branch_id = p_branch
     AND c.state = 'verified' AND c.valid_from <= p_on AND (c.expires_on IS NULL OR c.expires_on >= p_on) ORDER BY c.valid_from DESC, c.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pharmacist_sipa(uuid, uuid, uuid, date) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.receiving_confirmer(p_tenant uuid, p_staff uuid, p_branch uuid, p_on date) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.pharmacist_sipa(p_tenant, p_staff, p_branch, p_on) IS NOT NULL
      OR EXISTS (SELECT 1 FROM public.receiving_delegations d WHERE d.tenant_id = p_tenant AND d.staff_id = p_staff AND d.branch_id = p_branch
                    AND d.revoked_at IS NULL AND p_on BETWEEN d.valid_from AND d.valid_until)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.receiving_confirmer(uuid, uuid, uuid, date) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.po_version(p_tenant uuid, p_po uuid) RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- what the order says now: supplier, arrival date, note and its active lines
  SELECT md5(jsonb_build_array(po.supplier_id, po.expected_date, po.note,
           (SELECT jsonb_agg(jsonb_build_array(l.item_id, trim_scale(l.ordered_qty), l.unit_price) ORDER BY l.item_id)
              FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id AND l.active))::text)
    FROM public.purchase_orders po WHERE po.tenant_id = p_tenant AND po.id = p_po
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.po_version(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.po_medicine(p_tenant uuid, p_po uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.purchase_order_lines l JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
                  WHERE l.tenant_id = p_tenant AND l.po_id = p_po AND l.active AND public.stock_item_medicine(i))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.po_medicine(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.po_signed(p_tenant uuid, p_po uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.purchase_order_signatures s WHERE s.tenant_id = p_tenant AND s.po_id = p_po AND s.version = public.po_version(p_tenant, p_po))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.po_signed(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.goods_receipt_reversed(p_tenant uuid, p_kind text, p_source uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_kind = 'goods_receipt' AND EXISTS (SELECT 1 FROM public.goods_receipt_reversals x WHERE x.tenant_id = p_tenant AND x.receipt_id = p_source)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.goods_receipt_reversed(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.po_received(p_tenant uuid, p_po uuid, p_item uuid) RETURNS numeric LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(r.quantity), 0) FROM public.goods_receipts g JOIN public.supplier_receipts r ON r.tenant_id = g.tenant_id AND r.source_kind = 'goods_receipt' AND r.source_id = g.id
    JOIN public.stock_batches b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id
   WHERE g.tenant_id = p_tenant AND g.po_id = p_po AND b.item_id = p_item AND NOT public.goods_receipt_reversed(g.tenant_id, 'goods_receipt', g.id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.po_received(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.supplier_week(p_tenant uuid, p_branch uuid, p_supplier uuid, p_at timestamptz) RETURNS TABLE (total bigint, entries bigint) LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- orders sent and receipts without an order, one supplier and one branch, the 7 days up to p_at
  SELECT coalesce(sum(x.v), 0)::bigint, count(*) FROM (
    SELECT public.po_total(po.tenant_id, po.id) AS v FROM public.purchase_orders po
     WHERE po.tenant_id = p_tenant AND po.branch_id = p_branch AND po.supplier_id = p_supplier AND po.state <> 'cancelled' AND po.sent_at > p_at - interval '7 days' AND po.sent_at <= p_at
    UNION ALL
    SELECT sum(public.payables_grni(r)) FROM public.supplier_receipts r LEFT JOIN public.goods_receipts g ON g.tenant_id = r.tenant_id AND g.id = r.source_id AND r.source_kind = 'goods_receipt'
     WHERE r.tenant_id = p_tenant AND r.branch_id = p_branch AND r.supplier_id = p_supplier AND g.po_id IS NULL AND r.received_at > p_at - interval '7 days' AND r.received_at <= p_at
       AND NOT public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id)
     GROUP BY r.source_id) x
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_week(uuid, uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- ── Gates in the data: whichever command writes ────────────────────────────────────────────────────────────────
-- STOCK-28: an item on the special list is not ordered, received or entered as opening stock.
CREATE FUNCTION public.stock_special_refuse() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF public.pharmacy_special(NEW.tenant_id, (SELECT i.catalog_item_id FROM public.stock_items i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.item_id)) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: special_item' USING ERRCODE = 'P0422';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_special_refuse() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER purchase_order_lines_special BEFORE INSERT OR UPDATE OF active ON public.purchase_order_lines FOR EACH ROW WHEN (NEW.active) EXECUTE FUNCTION public.stock_special_refuse();--> statement-breakpoint
ALTER TABLE public.purchase_order_lines ENABLE ALWAYS TRIGGER purchase_order_lines_special;--> statement-breakpoint
CREATE TRIGGER stock_movements_special BEFORE INSERT ON public.stock_movements FOR EACH ROW WHEN (NEW.kind = 'receive') EXECUTE FUNCTION public.stock_special_refuse();--> statement-breakpoint
ALTER TABLE public.stock_movements ENABLE ALWAYS TRIGGER stock_movements_special;--> statement-breakpoint

-- STOCK-29: draft → sent of an order with medicine. Orders already sent are not touched.
CREATE FUNCTION public.purchase_orders_medicine_gate() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
BEGIN
  IF NOT public.po_medicine(NEW.tenant_id, NEW.id) THEN
    RETURN NEW;
  END IF;
  IF public.supplier_cash(NEW.tenant_id, NEW.supplier_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: cash_medicine' USING ERRCODE = '42501';
  END IF;
  IF public.purchasing_rules_on(NEW.tenant_id, NEW.branch_id, v_now) THEN
    IF NOT public.supplier_licensed(NEW.tenant_id, NEW.supplier_id, public.stock_local_date(NEW.tenant_id, NEW.branch_id, v_now)) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: supplier_unlicensed' USING ERRCODE = '42501';
    END IF;
    IF NOT public.po_signed(NEW.tenant_id, NEW.id) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: pharmacist_signature' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.purchase_orders_medicine_gate() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER purchase_orders_medicine_gate BEFORE UPDATE OF state ON public.purchase_orders FOR EACH ROW WHEN (OLD.state = 'draft' AND NEW.state = 'sent') EXECUTE FUNCTION public.purchase_orders_medicine_gate();--> statement-breakpoint
ALTER TABLE public.purchase_orders ENABLE ALWAYS TRIGGER purchase_orders_medicine_gate;--> statement-breakpoint

-- STOCK-33 and BILLING-PO-BYPASS: who receives, from whom, and medicine without a signed order letter is recorded but held.
CREATE FUNCTION public.supplier_receipts_rules() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_on date := public.stock_local_date(NEW.tenant_id, NEW.branch_id, NEW.received_at);
  v_rules boolean := public.purchasing_rules_on(NEW.tenant_id, NEW.branch_id, NEW.received_at);
  v_med boolean := (SELECT public.stock_item_medicine(i) FROM public.stock_batches b JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
                     WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.batch_id);
  po public.purchase_orders;
BEGIN
  IF v_med AND public.supplier_cash(NEW.tenant_id, NEW.supplier_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: cash_medicine' USING ERRCODE = '42501';
  END IF;
  IF NOT v_rules THEN
    RETURN NEW;
  END IF;
  IF NEW.source_kind = 'goods_receipt' THEN
    SELECT p.* INTO po FROM public.goods_receipts g JOIN public.purchase_orders p ON p.tenant_id = g.tenant_id AND p.id = g.po_id WHERE g.tenant_id = NEW.tenant_id AND g.id = NEW.source_id;
  END IF;
  IF NOT v_med THEN
    IF po.created_by = NEW.received_by THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: orderer_receives' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.received_as <> 'pharmacist' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: pharmacist_confirms' USING ERRCODE = '42501';
  END IF;
  IF NOT public.receiving_confirmer(NEW.tenant_id, NEW.received_by, NEW.branch_id, v_on) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: confirmer_paper' USING ERRCODE = '42501';
  END IF;
  IF NOT public.supplier_licensed(NEW.tenant_id, NEW.supplier_id, v_on) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: supplier_unlicensed' USING ERRCODE = '42501';
  END IF;
  IF (po.id IS NULL OR NOT public.po_signed(po.tenant_id, po.id))
     AND EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.batch_id AND b.state = 'active') THEN
    PERFORM public.stock_batch_hold(NEW.batch_id, 'quarantined', 'Diterima tanpa surat pesanan yang ditandatangani Apoteker. Periksa asal barangnya dulu.');
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_receipts_rules() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER supplier_receipts_rules BEFORE INSERT ON public.supplier_receipts FOR EACH ROW EXECUTE FUNCTION public.supplier_receipts_rules();--> statement-breakpoint
ALTER TABLE public.supplier_receipts ENABLE ALWAYS TRIGGER supplier_receipts_rules;--> statement-breakpoint

-- A reversed receipt is not invoiced.
CREATE FUNCTION public.supplier_invoice_lines_reversed() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.supplier_receipts r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.receipt_id AND public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: receipt_reversed' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_invoice_lines_reversed() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER supplier_invoice_lines_reversed BEFORE INSERT ON public.supplier_invoice_lines FOR EACH ROW EXECUTE FUNCTION public.supplier_invoice_lines_reversed();--> statement-breakpoint
ALTER TABLE public.supplier_invoice_lines ENABLE ALWAYS TRIGGER supplier_invoice_lines_reversed;--> statement-breakpoint

-- ── Owner approval of a receipt without an order ───────────────────────────────────────────────────────────────
CREATE FUNCTION public.receipt_review_open(p_tenant uuid, p_branch uuid, p_supplier uuid, p_kind text, p_source uuid, p_by uuid, p_note text) RETURNS void LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid := public.uuid_generate_v7();
  v_from bigint := public.po_owner_from(clock_timestamp());
  v_amount bigint := (SELECT coalesce(sum(public.payables_grni(r)), 0) FROM public.supplier_receipts r WHERE r.tenant_id = p_tenant AND r.source_kind = p_kind AND r.source_id = p_source);
BEGIN
  IF v_amount < v_from THEN
    RETURN;
  END IF;
  INSERT INTO public.goods_receipt_reviews (id, tenant_id, branch_id, supplier_id, source_kind, source_id, amount, owner_from, approval_id, requested_by)
  VALUES (v_id, p_tenant, p_branch, p_supplier, p_kind, p_source, v_amount, v_from,
          public.approval_request('goods_receipt', 'goods_receipt_review', v_id, p_note, p_branch, v_amount), p_by);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.receipt_review_open(uuid, uuid, uuid, text, uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.receipt_review_sync() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.type = 'goods_receipt' AND NEW.subject_kind = 'goods_receipt_review' AND OLD.state = 'pending' AND NEW.state <> 'pending' THEN
    UPDATE public.goods_receipt_reviews SET state = NEW.state, closed_at = clock_timestamp() WHERE tenant_id = NEW.tenant_id AND approval_id = NEW.id AND state = 'pending';
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.receipt_review_sync() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER approvals_receipt_review_sync AFTER UPDATE OF state ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.receipt_review_sync();--> statement-breakpoint
ALTER TABLE public.approvals ENABLE ALWAYS TRIGGER approvals_receipt_review_sync;--> statement-breakpoint
CREATE FUNCTION public.payable_block(p_tenant uuid, p_invoice uuid) RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- why finance may not pay this invoice yet: a receipt on it needs the owner and no request of it was approved
  SELECT CASE v.state WHEN 'pending' THEN 'owner_review_pending' ELSE 'owner_review_refused' END
    FROM public.supplier_invoice_lines l JOIN public.supplier_receipts r ON r.tenant_id = l.tenant_id AND r.id = l.receipt_id
    JOIN public.goods_receipt_reviews v ON v.tenant_id = r.tenant_id AND v.source_id = r.source_id
   WHERE l.tenant_id = p_tenant AND l.invoice_id = p_invoice AND NOT l.reversed
     AND NOT EXISTS (SELECT 1 FROM public.goods_receipt_reviews ok WHERE ok.tenant_id = v.tenant_id AND ok.source_id = v.source_id AND ok.state = 'approved')
   ORDER BY v.requested_at DESC, v.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payable_block(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.receipt_review_ask(p_key text, p_source uuid, p_note text) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  -- asked again after a refusal or a withdrawal (goods already used must still be settled)
  a record := public.stock_actor(ARRAY['purchasing','pharmacist'], 'operations', NULL);
  v public.goods_receipt_reviews;
BEGIN
  IF length(btrim(coalesce(p_note, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v FROM public.goods_receipt_reviews x WHERE x.tenant_id = a.tenant_id AND x.source_id = p_source AND (a.branch_id IS NULL OR x.branch_id = a.branch_id)
   ORDER BY x.requested_at DESC, x.id DESC LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: receipt not found' USING ERRCODE = 'P0002';
  END IF;
  IF v.state IN ('pending','approved') OR public.goods_receipt_reversed(v.tenant_id, v.source_kind, v.source_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: review_%', v.state USING ERRCODE = '55000';
  END IF;
  PERFORM public.receipt_review_open(v.tenant_id, v.branch_id, v.supplier_id, v.source_kind, v.source_id, a.staff_id, btrim(p_note));
  RETURN (SELECT x.approval_id FROM public.goods_receipt_reviews x WHERE x.tenant_id = v.tenant_id AND x.source_id = v.source_id AND x.state = 'pending');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.receipt_review_ask(text, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.receipt_review_ask(text, uuid, text) TO clinic_app;--> statement-breakpoint
-- ── Functions replaced ─────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.supplier_receive(p_key text, p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', p_branch);
  v_supplier uuid;
  v_id uuid;
  v_batch uuid;
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_supplier := NULLIF(p ->> 'supplier_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: supplier' USING ERRCODE = '22023';
  END;
  v_id := public.supplier_receive_into(a.tenant_id, a.staff_id, a.role, a.branch_id, v_supplier, p, 'supplier_receipt', NULL, p_key);
  SELECT r.batch_id INTO v_batch FROM public.supplier_receipts r WHERE r.tenant_id = a.tenant_id AND r.id = v_id;
  PERFORM public.audit_append('settings_change', 'supplier_receipt', v_id, 'success', 'supplier_received');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.branch_id, 'StockReceived', 'stock_batch', v_batch, jsonb_build_object('batch_id', v_batch, 'reason', p ->> 'reason'));
  -- 0234: at or above SET-43 the owner looks at it before its invoice is paid
  IF p ->> 'reason' = 'penerimaan' THEN
    PERFORM public.receipt_review_open(a.tenant_id, a.branch_id, v_supplier, 'supplier_receipt', v_id, a.staff_id, NULL);
  END IF;
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.goods_receipt_record(p_key text, p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', p_branch);
  v_id uuid := public.uuid_generate_v7();
  v_supplier uuid;
  v_po uuid;
  v_depot uuid;
  po public.purchase_orders;
  v_l jsonb;
  v_pl public.purchase_order_lines;
  v_cost jsonb;
  v_sum record;
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'supplier_id' - 'po_id' - 'depot_id' - 'delivery_note' - 'lines' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'lines') NOT BETWEEN 1 AND 100
     OR p ? 'delivery_note' AND coalesce(p ->> 'delivery_note', '') !~ '^[A-Za-z0-9][A-Za-z0-9./ -]{0,39}$'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object'
                  OR x - 'item_id' - 'batch_no' - 'expiry' - 'quantity' - 'unit_cost' <> '{}'::jsonb) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE coalesce(x ->> 'expiry', '') = '') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: expiry_missing' USING ERRCODE = '22023';
  END IF;
  -- Every line's quantity bounded before any PO line is counted (review 2665ab81 P3).
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x
              WHERE CASE WHEN coalesce(x ->> 'quantity', '') ~ '^\d{1,10}(\.\d{1,4})?$' THEN (x ->> 'quantity')::numeric NOT BETWEEN 0.0001 AND 1000000000 ELSE true END) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: quantity' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_supplier := (p ->> 'supplier_id')::uuid;
    v_po := NULLIF(p ->> 'po_id', '')::uuid;
    v_depot := coalesce(NULLIF(p ->> 'depot_id', '')::uuid, public.depot_default(a.tenant_id, a.branch_id));
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
  END;
  IF NOT EXISTS (SELECT 1 FROM public.depots d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.id = v_depot AND d.active) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: depot not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_po IS NOT NULL THEN
    po := public.po_locked(a.tenant_id, a.branch_id, v_po);
    IF po.state NOT IN ('sent','partially_received') OR po.supplier_id IS DISTINCT FROM v_supplier THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: purchase order %', po.state USING ERRCODE = '55000';
    END IF;
    PERFORM 1 FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id ORDER BY l.id FOR UPDATE;
    BEGIN
      FOR v_sum IN SELECT (x ->> 'item_id')::uuid AS item, sum((x ->> 'quantity')::numeric) AS q FROM jsonb_array_elements(p -> 'lines') x GROUP BY 1 LOOP
        SELECT * INTO v_pl FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id AND l.item_id = v_sum.item AND l.active;
        IF v_pl.id IS NULL THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: item_not_ordered' USING ERRCODE = '22023';
        END IF;
        IF v_sum.q IS NULL OR v_pl.received_qty + v_sum.q > v_pl.ordered_qty THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: more_than_ordered' USING ERRCODE = '22023';
        END IF;
        UPDATE public.purchase_order_lines SET received_qty = received_qty + v_sum.q WHERE tenant_id = v_pl.tenant_id AND id = v_pl.id;
      END LOOP;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
    END;
  END IF;
  BEGIN
    INSERT INTO public.goods_receipts (id, tenant_id, branch_id, supplier_id, po_id, depot_id, delivery_note, command_key, received_by, received_as)
    VALUES (v_id, a.tenant_id, a.branch_id, v_supplier, v_po, v_depot, p ->> 'delivery_note', p_key, a.staff_id, a.role);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a receipt with this key exists' USING ERRCODE = '23505';
            WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: supplier not found' USING ERRCODE = 'P0002';
  END;
  FOR v_l IN SELECT x FROM jsonb_array_elements(p -> 'lines') x ORDER BY x ->> 'item_id', x ->> 'batch_no', x ->> 'expiry' LOOP
    v_cost := coalesce(v_l -> 'unit_cost', CASE WHEN v_po IS NOT NULL THEN to_jsonb((SELECT l.unit_price FROM public.purchase_order_lines l
                                                   WHERE l.tenant_id = a.tenant_id AND l.po_id = v_po AND l.item_id::text = v_l ->> 'item_id')) END);
    PERFORM public.supplier_receive_into(a.tenant_id, a.staff_id, a.role, a.branch_id, v_supplier,
      jsonb_build_object('item_id', v_l -> 'item_id', 'batch_no', v_l -> 'batch_no', 'expiry', v_l -> 'expiry', 'quantity', v_l -> 'quantity',
                         'reason', 'penerimaan', 'unit_cost', v_cost, 'depot_id', v_depot)
      || CASE WHEN p ? 'delivery_note' THEN jsonb_build_object('delivery_note', p -> 'delivery_note') ELSE '{}'::jsonb END,
      'goods_receipt', v_id, NULL);
  END LOOP;
  IF v_po IS NOT NULL THEN
    UPDATE public.purchase_orders SET state = CASE WHEN NOT EXISTS (SELECT 1 FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id
                                                                       AND l.active AND l.received_qty < l.ordered_qty) THEN 'received' ELSE 'partially_received' END
     WHERE tenant_id = po.tenant_id AND id = po.id;
  ELSE
    PERFORM public.receipt_review_open(a.tenant_id, a.branch_id, v_supplier, 'goods_receipt', v_id, a.staff_id, NULL); -- 0234
  END IF;
  PERFORM public.audit_append('settings_change', 'goods_receipt', v_id, 'success', 'goods_received');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.branch_id, 'GoodsReceived', 'goods_receipt', v_id,
          jsonb_build_object('receipt_id', v_id) || CASE WHEN v_po IS NOT NULL THEN jsonb_build_object('purchase_order_id', v_po) ELSE '{}'::jsonb END);
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.supplier_batch_open(p_tenant uuid, p_branch uuid, p_supplier uuid, p_batch uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT sum(r.quantity) FROM public.supplier_receipts r
                    WHERE r.tenant_id = p_tenant AND r.branch_id = p_branch AND r.supplier_id = p_supplier AND r.batch_id = p_batch
                      AND NOT public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id)), 0) -- 0234
       - coalesce((SELECT sum(x.quantity) FROM public.supplier_returns x
                    WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.supplier_id = p_supplier AND x.batch_id = p_batch), 0)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.purchase_order_lines_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_state text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'purchase order lines are never deleted' USING ERRCODE = '42501';
  END IF;
  SELECT po.state INTO v_state FROM public.purchase_orders po WHERE po.tenant_id = NEW.tenant_id AND po.id = NEW.po_id AND po.branch_id = NEW.branch_id;
  IF v_state IS NULL THEN
    RAISE EXCEPTION 'a line belongs to a purchase order of its branch' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF v_state <> 'draft' OR NEW.received_qty <> 0 OR NOT NEW.active THEN
      RAISE EXCEPTION 'lines are added to a draft' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.po_id, NEW.item_id) IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.po_id, OLD.item_id)
     OR v_state = 'draft' AND NEW.received_qty <> OLD.received_qty
     OR v_state <> 'draft' AND ((NEW.ordered_qty, NEW.unit_price, NEW.active) IS DISTINCT FROM (OLD.ordered_qty, OLD.unit_price, OLD.active)
                                OR NEW.received_qty < OLD.received_qty AND NEW.received_qty <> public.po_received(NEW.tenant_id, NEW.po_id, NEW.item_id) -- 0234: down only to what its live receipts say
                                OR NOT OLD.active OR v_state NOT IN ('sent','partially_received') AND NOT (v_state = 'received' AND NEW.received_qty < OLD.received_qty)) THEN
    RAISE EXCEPTION 'a line is edited on a draft; afterwards only received grows' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.purchase_orders_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_back boolean := false;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'purchase orders are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'draft' THEN
      RAISE EXCEPTION 'a purchase order opens as a draft' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- 0234: a reversed receipt opens the order again, to exactly what its lines say
  v_back := OLD.state IN ('partially_received','received') AND NEW.state IN ('sent','partially_received')
    AND EXISTS (SELECT 1 FROM public.goods_receipts g JOIN public.goods_receipt_reversals x ON x.tenant_id = g.tenant_id AND x.receipt_id = g.id WHERE g.tenant_id = NEW.tenant_id AND g.po_id = NEW.id)
    AND (NEW.state = 'partially_received') = EXISTS (SELECT 1 FROM public.purchase_order_lines l WHERE l.tenant_id = NEW.tenant_id AND l.po_id = NEW.id AND l.received_qty > 0)
    AND EXISTS (SELECT 1 FROM public.purchase_order_lines l WHERE l.tenant_id = NEW.tenant_id AND l.po_id = NEW.id AND l.active AND l.received_qty < l.ordered_qty);
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.supplier_id, NEW.number, NEW.command_key, NEW.created_at, NEW.created_by)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.supplier_id, OLD.number, OLD.command_key, OLD.created_at, OLD.created_by)
     OR OLD.state = 'cancelled' OR OLD.state = 'received' AND NOT v_back
     OR OLD.state <> 'draft' AND (NEW.expected_date, NEW.note) IS DISTINCT FROM (OLD.expected_date, OLD.note)
     OR NOT (OLD.state = 'draft' AND NEW.state IN ('draft','sent','cancelled')
             OR OLD.state IN ('sent','partially_received') AND NEW.state IN ('partially_received','received')
             OR OLD.state = 'sent' AND NEW.state = 'cancelled' OR v_back)
     OR NEW.state = 'cancelled' AND EXISTS (SELECT 1 FROM public.purchase_order_lines l WHERE l.tenant_id = NEW.tenant_id AND l.po_id = NEW.id AND l.received_qty > 0) THEN
    RAISE EXCEPTION 'a purchase order moves draft → sent → received, or is cancelled before any receipt' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_movements_value() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.stock_costs;
  mo record;
  v_value bigint;
  v_unc numeric;
  v_unit numeric;
  v_costed numeric;
  v_costed_out numeric;
  v_qa numeric;
  v_va bigint;
  v_ua numeric;
BEGIN
  INSERT INTO public.stock_costs (tenant_id, branch_id, item_id) VALUES (NEW.tenant_id, NEW.branch_id, NEW.item_id)
    ON CONFLICT (tenant_id, branch_id, item_id) DO NOTHING;
  SELECT * INTO c FROM public.stock_costs x WHERE x.tenant_id = NEW.tenant_id AND x.branch_id = NEW.branch_id AND x.item_id = NEW.item_id FOR UPDATE;
  IF NEW.leg = 'in' THEN
    SELECT mv.value, mv.uncosted_qty, mv.unit_cost INTO mo
      FROM public.stock_movements m
      JOIN public.stock_batches bo ON bo.tenant_id = m.tenant_id AND bo.id = m.batch_id
      JOIN public.stock_batches bi ON bi.tenant_id = NEW.tenant_id AND bi.id = NEW.batch_id
      JOIN public.stock_movement_values mv ON mv.tenant_id = m.tenant_id AND mv.movement_id = m.id
     WHERE m.tenant_id = NEW.tenant_id AND m.source_kind = NEW.source_kind AND m.source_id = NEW.source_id AND m.leg = 'out'
       AND m.kind = CASE WHEN NEW.kind = 'transfer_in' THEN 'transfer_out' ELSE NEW.kind END AND m.quantity = -NEW.quantity
       AND bo.item_id = bi.item_id AND bo.batch_no = bi.batch_no AND bo.expiry = bi.expiry;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'an in leg follows its valued out leg' USING ERRCODE = '42501';
    END IF;
    v_value := -mo.value;
    v_unc := -mo.uncosted_qty;
    v_unit := mo.unit_cost;
  ELSIF NEW.source_kind = 'receipt_correction' THEN
    -- 0234: a reversed receipt leaves at the value it came in with, never more than what is left
    v_costed := c.quantity - c.uncosted_quantity;
    v_costed_out := least(-NEW.quantity, v_costed);
    v_value := -CASE WHEN v_costed_out = v_costed THEN c.value
                     ELSE least(c.value, coalesce((SELECT mv.value FROM public.stock_movements m JOIN public.stock_movement_values mv ON mv.tenant_id = m.tenant_id AND mv.movement_id = m.id
                                                    WHERE m.tenant_id = NEW.tenant_id AND m.source_kind = 'supplier_receipt' AND m.source_id = NEW.source_id AND m.batch_id = NEW.batch_id), 0)) END;
    v_unc := -(-NEW.quantity - v_costed_out);
    v_unit := CASE WHEN v_costed_out > 0 THEN round(-v_value::numeric / v_costed_out, 4) END;
  ELSIF NEW.quantity < 0 THEN
    v_costed := c.quantity - c.uncosted_quantity;
    v_costed_out := least(-NEW.quantity, v_costed);
    v_value := CASE WHEN v_costed_out = 0 THEN 0
                    WHEN v_costed_out = v_costed THEN -c.value
                    ELSE -round(c.value::numeric * v_costed_out / v_costed)::bigint END;
    v_unc := -(-NEW.quantity - v_costed_out);
    v_unit := CASE WHEN v_costed > 0 THEN round(c.value::numeric / v_costed, 4) END;
  ELSE
    v_unit := (SELECT rc.unit_cost FROM public.stock_receipt_costs rc
                WHERE NEW.kind = 'receive' AND rc.tenant_id = NEW.tenant_id AND rc.source_kind = NEW.source_kind AND rc.source_id = NEW.source_id AND rc.item_id = NEW.item_id);
    v_unit := coalesce(v_unit, c.last_unit_cost);
    v_value := CASE WHEN v_unit IS NULL THEN 0 ELSE round(NEW.quantity * v_unit)::bigint END;
    v_unc := CASE WHEN v_unit IS NULL THEN NEW.quantity ELSE 0 END;
  END IF;
  v_qa := c.quantity + NEW.quantity;
  v_va := c.value + v_value;
  v_ua := c.uncosted_quantity + v_unc;
  INSERT INTO public.stock_movement_values (tenant_id, branch_id, item_id, movement_id, seq, quantity, value, uncosted_qty, unit_cost,
                                            quantity_after, value_after, uncosted_after)
  VALUES (NEW.tenant_id, NEW.branch_id, NEW.item_id, NEW.id, NEW.seq, NEW.quantity, v_value, v_unc, v_unit, v_qa, v_va, v_ua);
  UPDATE public.stock_costs SET quantity = v_qa, value = v_va, uncosted_quantity = v_ua, last_seq = NEW.seq,
         last_unit_cost = CASE WHEN v_qa > v_ua THEN round(v_va::numeric / (v_qa - v_ua), 4) ELSE last_unit_cost END
   WHERE tenant_id = c.tenant_id AND id = c.id;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payables_allocate(pm public.supplier_payments, p_invoice uuid, p_amount bigint, p_key text) RETURNS bigint
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  inv public.supplier_invoices;
  v_take bigint;
BEGIN
  SELECT * INTO inv FROM public.supplier_invoices x WHERE x.tenant_id = pm.tenant_id AND x.id = p_invoice FOR UPDATE;
  IF NOT FOUND OR inv.branch_id <> pm.branch_id OR inv.supplier_id <> pm.supplier_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  -- 0234 (BILLING-PO-BYPASS)
  IF public.payable_block(inv.tenant_id, inv.id) IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: %', public.payable_block(inv.tenant_id, inv.id) USING ERRCODE = '42501';
  END IF;
  SELECT x.amount - x.allocated_amount INTO v_take FROM public.supplier_payments x WHERE x.tenant_id = pm.tenant_id AND x.id = pm.id;
  v_take := least(coalesce(p_amount, v_take), v_take, CASE WHEN inv.state = 'open' THEN inv.total - inv.paid_amount - inv.credited_amount ELSE 0 END);
  IF v_take <= 0 THEN
    RETURN 0;
  END IF;
  BEGIN
    INSERT INTO public.supplier_payment_allocations (tenant_id, branch_id, supplier_id, payment_id, invoice_id, amount, command_key)
    VALUES (pm.tenant_id, pm.branch_id, pm.supplier_id, pm.id, inv.id, v_take, p_key);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: an allocation with this key exists' USING ERRCODE = '23505';
  END;
  UPDATE public.supplier_invoices SET paid_amount = paid_amount + v_take,
         state = CASE WHEN paid_amount + v_take + credited_amount = total THEN 'paid' ELSE 'open' END
   WHERE tenant_id = inv.tenant_id AND id = inv.id;
  UPDATE public.supplier_payments SET allocated_amount = allocated_amount + v_take WHERE tenant_id = pm.tenant_id AND id = pm.id;
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (pm.branch_id, 'SupplierPaymentAllocated', 'supplier_payment', pm.id, jsonb_build_object('payment_id', pm.id, 'invoice_id', inv.id));
  RETURN v_take;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payables_allocate_many(pm public.supplier_payments, p_targets jsonb, p_key text) RETURNS bigint
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_t record;
  v_got bigint;
  v_total bigint := 0;
BEGIN
  IF p_targets IS NOT NULL THEN
    IF jsonb_typeof(p_targets) IS DISTINCT FROM 'array' OR jsonb_array_length(p_targets) NOT BETWEEN 1 AND 50
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_targets) x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR x - 'invoice_id' - 'amount' <> '{}'::jsonb
                    OR coalesce(x ->> 'invoice_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                    OR x ? 'amount' AND public.payables_money(x -> 'amount') IS NULL)
       OR (SELECT count(DISTINCT x ->> 'invoice_id') <> count(*) FROM jsonb_array_elements(p_targets) x) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: allocations' USING ERRCODE = '22023';
    END IF;
    PERFORM 1 FROM public.supplier_invoices i WHERE i.tenant_id = pm.tenant_id
       AND i.id IN (SELECT (x ->> 'invoice_id')::uuid FROM jsonb_array_elements(p_targets) x) ORDER BY i.id FOR UPDATE;
    FOR v_t IN SELECT (x ->> 'invoice_id')::uuid AS invoice_id, public.payables_money(x -> 'amount') AS amount
                 FROM jsonb_array_elements(p_targets) x ORDER BY (x ->> 'invoice_id') LOOP
      EXIT WHEN (SELECT x.amount - x.allocated_amount FROM public.supplier_payments x WHERE x.tenant_id = pm.tenant_id AND x.id = pm.id) = 0;
      v_got := public.payables_allocate(pm, v_t.invoice_id, v_t.amount, encode(sha256(convert_to(p_key || ':' || v_t.invoice_id::text, 'UTF8')), 'hex'));
      IF v_got = 0 THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: nothing_outstanding' USING ERRCODE = '55000';
      END IF;
      v_total := v_total + v_got;
    END LOOP;
  ELSE
    PERFORM 1 FROM public.supplier_invoices i WHERE i.tenant_id = pm.tenant_id AND i.branch_id = pm.branch_id AND i.supplier_id = pm.supplier_id
       AND i.state = 'open' ORDER BY i.id FOR UPDATE;
    FOR v_t IN SELECT i.id AS invoice_id FROM public.supplier_invoices i
                WHERE i.tenant_id = pm.tenant_id AND i.branch_id = pm.branch_id AND i.supplier_id = pm.supplier_id AND i.state = 'open'
                  AND public.payable_block(i.tenant_id, i.id) IS NULL -- 0234
                ORDER BY i.due_date, i.invoice_date, i.id LOOP
      EXIT WHEN (SELECT x.amount - x.allocated_amount FROM public.supplier_payments x WHERE x.tenant_id = pm.tenant_id AND x.id = pm.id) = 0;
      v_total := v_total + public.payables_allocate(pm, v_t.invoice_id, NULL, encode(sha256(convert_to(p_key || ':' || v_t.invoice_id::text, 'UTF8')), 'hex'));
    END LOOP;
  END IF;
  -- 0234: a new payment that covers less than its amount while an invoice of this supplier waits for the owner would pay that invoice in advance
  IF pm.recorded_at >= transaction_timestamp() AND (SELECT x.amount > x.allocated_amount FROM public.supplier_payments x WHERE x.tenant_id = pm.tenant_id AND x.id = pm.id)
     AND EXISTS (SELECT 1 FROM public.supplier_invoices i WHERE i.tenant_id = pm.tenant_id AND i.branch_id = pm.branch_id AND i.supplier_id = pm.supplier_id AND i.state = 'open'
                    AND public.payable_block(i.tenant_id, i.id) IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: owner_review_pending' USING ERRCODE = '42501';
  END IF;
  RETURN v_total;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payable_overview(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_cost_reader(p_branch);
  v_today date := public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp());
BEGIN
  RETURN jsonb_build_object('branch_id', a.branch_id, 'today', v_today,
    'invoices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'supplier_id', i.supplier_id, 'supplier_name', s.name, 'number', i.number, 'kind', i.kind,
                     'invoice_date', i.invoice_date, 'due_date', i.due_date, 'total', i.total, 'paid', i.paid_amount, 'credited', i.credited_amount,
                     'outstanding', CASE WHEN i.state = 'open' THEN i.total - i.paid_amount - i.credited_amount ELSE 0 END, 'state', i.state,
                     'overdue', i.state = 'open' AND i.due_date::date < v_today,
                     'variance', (SELECT sum(l.amount - l.grni_amount) FROM public.supplier_invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id),
                     'blocked', CASE WHEN i.state = 'open' THEN public.payable_block(i.tenant_id, i.id) END) -- 0234
                     ORDER BY (i.state = 'open') DESC, i.due_date, i.id)
                     FROM public.supplier_invoices i JOIN public.suppliers s ON s.tenant_id = i.tenant_id AND s.id = i.supplier_id
                    WHERE i.tenant_id = a.tenant_id AND i.branch_id = a.branch_id
                      AND (i.state = 'open' OR i.recorded_at > clock_timestamp() - interval '90 days')), '[]'::jsonb),
    'uninvoiced', coalesce((SELECT jsonb_agg(jsonb_build_object('receipt_id', r.id, 'supplier_id', r.supplier_id, 'supplier_name', s.name, 'item', lb.name, 'unit', it.unit,
                     'batch_no', b.batch_no, 'quantity', r.quantity, 'unit_cost', r.unit_cost, 'grni', public.payables_grni(r), 'received_at', r.received_at,
                     'delivery_note', r.delivery_note) ORDER BY s.name, r.received_at, r.id)
                     FROM public.supplier_receipts r JOIN public.suppliers s ON s.tenant_id = r.tenant_id AND s.id = r.supplier_id
                     JOIN public.stock_batches b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id
                     JOIN public.stock_items it ON it.tenant_id = b.tenant_id AND it.id = b.item_id
                     CROSS JOIN LATERAL public.stock_item_label(it.tenant_id, it.catalog_item_id) lb
                    WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND NOT public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id) -- 0234
                      AND NOT EXISTS (SELECT 1 FROM public.supplier_invoice_lines l WHERE l.tenant_id = r.tenant_id AND l.receipt_id = r.id AND NOT l.reversed)), '[]'::jsonb),
    'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', pm.id, 'supplier_id', pm.supplier_id, 'supplier_name', s.name, 'amount', pm.amount,
                     'unallocated', CASE WHEN pm.state = 'live' THEN pm.amount - pm.allocated_amount ELSE 0 END, 'method', pm.method, 'paid_on', pm.paid_on,
                     'reference', pm.reference, 'state', pm.state) ORDER BY pm.paid_on DESC, pm.id)
                     FROM public.supplier_payments pm JOIN public.suppliers s ON s.tenant_id = pm.tenant_id AND s.id = pm.supplier_id
                    WHERE pm.tenant_id = a.tenant_id AND pm.branch_id = a.branch_id
                      AND (pm.state = 'live' AND pm.allocated_amount < pm.amount OR pm.recorded_at > clock_timestamp() - interval '90 days')), '[]'::jsonb),
    'credit_notes', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'supplier_id', c.supplier_id, 'supplier_name', s.name, 'number', c.number, 'amount', c.amount,
                     'available', c.available_amount, 'source', c.source_kind, 'issued_on', c.issued_on, 'state', c.state) ORDER BY c.issued_on DESC, c.id)
                     FROM public.supplier_credit_notes c JOIN public.suppliers s ON s.tenant_id = c.tenant_id AND s.id = c.supplier_id
                    WHERE c.tenant_id = a.tenant_id AND c.branch_id = a.branch_id
                      AND (c.state = 'live' AND c.available_amount > 0 OR c.recorded_at > clock_timestamp() - interval '90 days')), '[]'::jsonb),
    'expected_credits', coalesce((SELECT jsonb_agg(jsonb_build_object('return_id', e.return_id, 'supplier_id', e.supplier_id, 'supplier_name', s.name, 'amount', e.amount,
                     'uncosted', e.uncosted, 'created_at', e.created_at) ORDER BY e.created_at, e.id)
                     FROM public.supplier_credit_expectations e JOIN public.suppliers s ON s.tenant_id = e.tenant_id AND s.id = e.supplier_id
                    WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.state = 'expected'), '[]'::jsonb),
    'balances', coalesce((SELECT jsonb_agg(public.supplier_balance_json(a.tenant_id, a.branch_id, s.id) ORDER BY lower(s.name), s.id)
                     FROM public.suppliers s WHERE s.tenant_id = a.tenant_id
                      AND (EXISTS (SELECT 1 FROM public.supplier_invoices i WHERE i.tenant_id = s.tenant_id AND i.branch_id = a.branch_id AND i.supplier_id = s.id AND i.state <> 'reversed')
                           OR EXISTS (SELECT 1 FROM public.supplier_payments pm WHERE pm.tenant_id = s.tenant_id AND pm.branch_id = a.branch_id AND pm.supplier_id = s.id AND pm.state = 'live')
                           OR EXISTS (SELECT 1 FROM public.supplier_credit_notes c WHERE c.tenant_id = s.tenant_id AND c.branch_id = a.branch_id AND c.supplier_id = s.id))), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.goods_receipt_json(g public.goods_receipts) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', g.id, 'branch_id', g.branch_id, 'supplier_id', g.supplier_id,
           'supplier_name', (SELECT s.name FROM public.suppliers s WHERE s.tenant_id = g.tenant_id AND s.id = g.supplier_id),
           'po_id', g.po_id, 'po_number', (SELECT po.number FROM public.purchase_orders po WHERE po.tenant_id = g.tenant_id AND po.id = g.po_id),
           'depot_id', g.depot_id, 'delivery_note', g.delivery_note, 'received_at', g.received_at, 'received_as', g.received_as,
           'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('receipt_id', r.id, 'batch_id', r.batch_id, 'batch_no', b.batch_no, 'expiry', b.expiry, 'item', lb.name,
                                'unit', i.unit, 'quantity', r.quantity,
                                'unit_cost', CASE WHEN public.stock_cost_readable(g.tenant_id, g.branch_id) THEN r.unit_cost END,
                                'grni', CASE WHEN public.stock_cost_readable(g.tenant_id, g.branch_id) THEN public.payables_grni(r) END,
                                'invoiced', EXISTS (SELECT 1 FROM public.supplier_invoice_lines l WHERE l.tenant_id = r.tenant_id AND l.receipt_id = r.id AND NOT l.reversed))
                                ORDER BY lb.name, b.batch_no, r.id)
                               FROM public.supplier_receipts r JOIN public.stock_batches b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id
                               JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
                               CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
                              WHERE r.tenant_id = g.tenant_id AND r.source_kind = 'goods_receipt' AND r.source_id = g.id), '[]'::jsonb),
           -- 0234
           'received_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = g.tenant_id AND s.id = g.received_by),
           'checks', (SELECT jsonb_build_object('checked', c.checked, 'temperature', c.temperature, 'mismatch', c.mismatch) FROM public.goods_receipt_checks c WHERE c.tenant_id = g.tenant_id AND c.receipt_id = g.id),
           'reversed', (SELECT jsonb_build_object('at', x.reversed_at, 'reason', x.reason, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.reversed_by))
                          FROM public.goods_receipt_reversals x WHERE x.tenant_id = g.tenant_id AND x.receipt_id = g.id),
           'review', (SELECT jsonb_build_object('state', v.state, 'approval_id', v.approval_id, 'reason', ap.decision_reason) FROM public.goods_receipt_reviews v
                        JOIN public.approvals ap ON ap.tenant_id = v.tenant_id AND ap.id = v.approval_id
                       WHERE v.tenant_id = g.tenant_id AND v.source_id = g.id ORDER BY v.requested_at DESC, v.id DESC LIMIT 1))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.po_save(p_key text, p_po uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  po public.purchase_orders;
  v_branch uuid;
  v_supplier uuid;
  v_id uuid;
  v_l jsonb;
  v_item uuid;
  v_qty numeric;
  v_price bigint;
BEGIN
  BEGIN
    v_branch := NULLIF(p ->> 'branch_id', '')::uuid;
    v_supplier := NULLIF(p ->> 'supplier_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: purchase order' USING ERRCODE = '22023';
  END;
  a := public.stock_actor(ARRAY['purchasing','admin_pusat','owner','manager'], 'operations', v_branch);
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'supplier_id' - 'branch_id' - 'expected_date' - 'note' - 'lines' - 'version' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'lines') NOT BETWEEN 1 AND 100
     OR p ? 'expected_date' AND public.payables_date(p ->> 'expected_date') IS NULL
     OR p ? 'note' AND length(btrim(coalesce(p ->> 'note', ''))) NOT BETWEEN 1 AND 300
     OR (SELECT count(DISTINCT x ->> 'item_id') <> count(*) FROM jsonb_array_elements(p -> 'lines') x) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: purchase order' USING ERRCODE = '22023';
  END IF;
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.tenant_id = a.tenant_id AND s.id = v_supplier AND s.active) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: supplier not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_po IS NULL THEN
    BEGIN
      INSERT INTO public.purchase_orders (tenant_id, branch_id, supplier_id, number, expected_date, note, command_key, created_by)
      VALUES (a.tenant_id, a.branch_id, v_supplier, public.po_next_number(a.tenant_id, a.branch_id), p ->> 'expected_date', NULLIF(btrim(p ->> 'note'), ''), p_key, a.staff_id)
      RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a purchase order with this key exists' USING ERRCODE = '23505';
    END;
  ELSE
    SELECT * INTO po FROM public.purchase_orders x WHERE x.tenant_id = a.tenant_id AND x.id = p_po FOR UPDATE;
    IF NOT FOUND OR po.branch_id <> a.branch_id THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: purchase order not found' USING ERRCODE = 'P0002';
    END IF;
    IF po.state <> 'draft' OR po.supplier_id <> v_supplier THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: purchase order %', po.state USING ERRCODE = '55000';
    END IF;
    IF p ? 'version' AND p ->> 'version' IS DISTINCT FROM public.po_version(po.tenant_id, po.id) THEN -- 0234: somebody saved it meanwhile
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: po_changed' USING ERRCODE = '55000';
    END IF;
    UPDATE public.purchase_orders SET expected_date = p ->> 'expected_date', note = NULLIF(btrim(p ->> 'note'), '') WHERE tenant_id = po.tenant_id AND id = po.id;
    v_id := po.id;
  END IF;
  FOR v_l IN SELECT x FROM jsonb_array_elements(p -> 'lines') x ORDER BY x ->> 'item_id' LOOP
    BEGIN
      v_item := (v_l ->> 'item_id')::uuid;
      v_qty := (v_l ->> 'quantity')::numeric;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: line' USING ERRCODE = '22023';
    END;
    v_price := CASE WHEN jsonb_typeof(v_l -> 'unit_price') = 'number' AND (v_l ->> 'unit_price') ~ '^[0-9]{1,10}$' AND (v_l ->> 'unit_price')::bigint <= 1000000000
                    THEN (v_l ->> 'unit_price')::bigint END;
    IF jsonb_typeof(v_l) IS DISTINCT FROM 'object' OR v_l - 'item_id' - 'quantity' - 'unit_price' <> '{}'::jsonb
       OR v_qty IS NULL OR NOT (v_qty BETWEEN 0.0001 AND 1000000000 AND scale(v_qty) <= 4) OR v_price IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: line' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id = v_item AND i.active) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO public.purchase_order_lines (tenant_id, branch_id, po_id, item_id, ordered_qty, unit_price)
    VALUES (a.tenant_id, a.branch_id, v_id, v_item, v_qty, v_price)
    ON CONFLICT (tenant_id, po_id, item_id) DO UPDATE SET ordered_qty = EXCLUDED.ordered_qty, unit_price = EXCLUDED.unit_price, active = true;
  END LOOP;
  UPDATE public.purchase_order_lines SET active = false
   WHERE tenant_id = a.tenant_id AND po_id = v_id AND active AND item_id::text NOT IN (SELECT x ->> 'item_id' FROM jsonb_array_elements(p -> 'lines') x);
  PERFORM public.audit_append('settings_change', 'purchase_order', v_id, 'success', CASE WHEN p_po IS NULL THEN 'po_created' ELSE 'po_updated' END);
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.purchasing_context() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
BEGIN
  RETURN jsonb_build_object('role', a.role, 'active_branch_id', a.branch_id,
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id) FROM public.branches b
                           WHERE b.tenant_id = a.tenant_id AND (a.role NOT IN ('manager','pharmacist') OR b.id = a.branch_id)), '[]'::jsonb),
    -- 0234: where stock may be sent; names only, a branch role still reads its own branch alone
    'destinations', CASE WHEN a.role IN ('pharmacist','purchasing') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id)
                       FROM public.branches b WHERE b.tenant_id = a.tenant_id), '[]'::jsonb) ELSE '[]'::jsonb END,
    'money', a.role IN ('owner','admin_pusat','finance','purchasing','auditor','manager'),
    'can_supplier', a.role IN ('purchasing','admin_pusat','owner'),
    'can_po', a.role IN ('purchasing','admin_pusat','owner','manager'),
    'can_receive', a.role IN ('pharmacist','purchasing'),
    'can_return', a.role IN ('purchasing','pharmacist','manager','admin_pusat','owner'),
    'can_transfer', a.role IN ('pharmacist','purchasing'),
    'can_invoice', a.role IN ('purchasing','finance'),
    'can_pay', a.role = 'finance',
    'suppliers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'active', s.active, 'payment_terms_days', s.payment_terms_days)
                                           ORDER BY s.active DESC, lower(s.name), s.id) FROM public.suppliers s WHERE s.tenant_id = a.tenant_id), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'name', lb.name, 'code', lb.code, 'unit', i.unit) ORDER BY lb.name, i.id)
                         FROM public.stock_items i CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
                        WHERE i.tenant_id = a.tenant_id AND i.active AND NOT public.pharmacy_special(i.tenant_id, i.catalog_item_id)), '[]'::jsonb)); -- 0234: never bought (STOCK-28)
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.approval_subject(p_approval uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  ap public.approvals;
  v_at timestamptz;
  v jsonb;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT x.* INTO ap FROM public.approvals x JOIN public.approval_types t ON t.key = x.type
   WHERE x.tenant_id = a.tenant_id AND x.id = p_approval
     AND (x.requested_by = a.staff_id
          OR a.role = ANY (t.approver_roles)
             AND (a.role = 'owner' OR public.app_branch_allowed(x.branch_id) OR a.role = 'facility_head' AND public.approval_is_tenant_setting_draft(x.tenant_id, x.id)));
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  CASE ap.subject_kind
    WHEN 'purchase_order_request' THEN
      -- as asked, never the draft of today; `previous` is the last one the owner decided (one withdrawn by an edit was never decided);
      -- prices for cost readers only, so not for its requester in another role or at another branch
      SELECT jsonb_build_object('po_id', po.id, 'number', po.number, 'supplier', s.name, 'expected_date', r.expected_date, 'note', r.note, 'po_state', po.state,
               'amount', r.amount, 'owner_from', r.owner_from, 'request_state', r.state,
               'lines', (SELECT jsonb_agg(l || jsonb_build_object('name', lb.name, 'unit', i.unit) ORDER BY lb.name, i.id)
                           FROM jsonb_array_elements(r.lines) l JOIN public.stock_items i ON i.tenant_id = r.tenant_id AND i.id = (l ->> 'item_id')::uuid
                           CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb),
               'previous', (SELECT jsonb_build_object('state', p.state, 'amount', p.amount, 'expected_date', p.expected_date, 'note', p.note,
                                     'lines', (SELECT jsonb_agg(l || jsonb_build_object('name', lb.name, 'unit', i.unit) ORDER BY lb.name, i.id)
                                                 FROM jsonb_array_elements(p.lines) l JOIN public.stock_items i ON i.tenant_id = p.tenant_id AND i.id = (l ->> 'item_id')::uuid
                                                 CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb))
                              FROM public.purchase_order_requests p WHERE p.tenant_id = r.tenant_id AND p.po_id = r.po_id AND p.state IN ('superseded','rejected')
                               AND (p.requested_at, p.id) < (r.requested_at, r.id)
                             ORDER BY p.requested_at DESC, p.id DESC LIMIT 1))
        INTO v FROM public.purchase_order_requests r JOIN public.purchase_orders po ON po.tenant_id = r.tenant_id AND po.id = r.po_id
        JOIN public.suppliers s ON s.tenant_id = po.tenant_id AND s.id = po.supplier_id
       WHERE r.tenant_id = ap.tenant_id AND r.id = ap.subject_id AND r.approval_id = ap.id AND public.stock_cost_readable(r.tenant_id, r.branch_id);
    WHEN 'goods_receipt_review' THEN -- 0234: goods that came without an order, at their cost
      SELECT jsonb_build_object('receipt_id', CASE WHEN r.source_kind = 'goods_receipt' THEN r.source_id END, 'supplier', s.name, 'amount', r.amount, 'owner_from', r.owner_from,
               'request_state', r.state, 'received_at', min(x.received_at), 'delivery_note', min(x.delivery_note), 'reversed', public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id),
               'week_total', w.total, 'week_entries', w.entries,
               'lines', jsonb_agg(jsonb_build_object('name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry, 'quantity', x.quantity, 'unit_price', x.unit_cost) ORDER BY lb.name, x.id))
        INTO v FROM public.goods_receipt_reviews r JOIN public.suppliers s ON s.tenant_id = r.tenant_id AND s.id = r.supplier_id
        JOIN public.supplier_receipts x ON x.tenant_id = r.tenant_id AND x.source_kind = r.source_kind AND x.source_id = r.source_id
        JOIN public.stock_batches b ON b.tenant_id = x.tenant_id AND b.id = x.batch_id JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
        CROSS JOIN LATERAL public.supplier_week(r.tenant_id, r.branch_id, r.supplier_id, r.requested_at) w
       WHERE r.tenant_id = ap.tenant_id AND r.id = ap.subject_id AND r.approval_id = ap.id AND public.stock_cost_readable(r.tenant_id, r.branch_id)
       GROUP BY r.id, r.tenant_id, r.source_kind, r.source_id, r.amount, r.owner_from, r.state, s.name, w.total, w.entries;
    WHEN 'stock_count' THEN
      -- the blind count of stock_count_get: `hidden` for whoever counted, no line and no difference then; `counter` never decides it
      -- valued as a disposal is (0165): the last unit cost of the item at the branch; the value for cost readers only (stock_cost_readable)
      SELECT jsonb_build_object('count_id', c.id, 'started_at', c.started_at, 'threshold_pct', c.threshold_pct, 'total', count(l.id), 'blind', c.blind, 'hidden', h.hidden,
               'counter', public.stock_count_counter(c.tenant_id, c.id, a.staff_id),
               'lines', CASE WHEN h.hidden THEN '[]'::jsonb ELSE coalesce(jsonb_agg(jsonb_build_object('name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry, 'depot', dp.name,
                          'system_qty', l.system_qty, 'counted_qty', l.counted_qty, 'uncosted', sc.last_unit_cost IS NULL,
                          'value', CASE WHEN public.stock_cost_readable(c.tenant_id, c.branch_id) THEN round((l.counted_qty - l.system_qty) * sc.last_unit_cost)::bigint END)
                          ORDER BY lb.name, b.expiry, l.id) FILTER (WHERE l.counted_qty <> l.system_qty), '[]'::jsonb) END)
        INTO v FROM public.stock_counts c CROSS JOIN LATERAL (SELECT public.stock_count_hidden(c, a.staff_id, a.role) AS hidden) h
        JOIN public.stock_count_lines l ON l.tenant_id = c.tenant_id AND l.count_id = c.id
        JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
        LEFT JOIN public.depots dp ON dp.tenant_id = l.tenant_id AND dp.id = l.depot_id
        LEFT JOIN public.stock_costs sc ON sc.tenant_id = c.tenant_id AND sc.branch_id = c.branch_id AND sc.item_id = l.item_id
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id GROUP BY c.tenant_id, c.id, c.blind, c.started_at, c.threshold_pct, h.hidden;
    WHEN 'stock_disposal' THEN
      SELECT jsonb_build_object('item_id', d.item_id, 'name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry, 'quantity', d.quantity,
               'batch_qty', b.quantity, 'cause', d.cause, 'vial', d.vial_id IS NOT NULL, 'owner_level', d.level = 'owner',
               'uncosted', NOT EXISTS (SELECT 1 FROM public.stock_costs sc WHERE sc.tenant_id = d.tenant_id AND sc.branch_id = d.branch_id AND sc.item_id = d.item_id AND sc.last_unit_cost IS NOT NULL),
               'witness', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.witness_id),
               'depot', (SELECT dp.name FROM public.depots dp WHERE dp.tenant_id = d.tenant_id AND dp.id = d.depot_id))
        INTO v FROM public.stock_disposals d JOIN public.stock_batches b ON b.tenant_id = d.tenant_id AND b.id = d.batch_id
        JOIN public.stock_items i ON i.tenant_id = d.tenant_id AND i.id = d.item_id CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE d.tenant_id = ap.tenant_id AND d.id = ap.subject_id AND d.approval_id = ap.id;
    WHEN 'invoice' THEN
      SELECT jsonb_build_object('invoice_id', i.id, 'number', i.number, 'issued_at', i.issued_at, 'items', count(l.id), 'total', coalesce(sum(l.line_total), 0),
               'paid', coalesce(sum(public.kasir_line_paid(l.tenant_id, l.id)), 0))
        INTO v FROM public.invoices i LEFT JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
       WHERE i.tenant_id = ap.tenant_id AND i.id = ap.subject_id GROUP BY i.id, i.number, i.issued_at;
    WHEN 'invoice_line' THEN
      SELECT jsonb_build_object('invoice_id', i.id, 'number', i.number, 'item', cv.name, 'quantity', l.quantity, 'gross', l.unit_price * l.quantity)
        INTO v FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
        JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
       WHERE l.tenant_id = ap.tenant_id AND l.id = ap.subject_id AND l.discount_approval_id = ap.id;
    WHEN 'refund' THEN
      SELECT jsonb_build_object('refund_id', r.id, 'number', i.number, 'item', cv.name, 'line_total', l.line_total,
               -- the patient's money left on this item, other waiting refunds taken off (as refund_request counts its room)
               'held', public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id) + CASE WHEN r.state IN ('requested','approved') THEN r.amount ELSE 0 END)
        INTO v FROM public.refunds r JOIN public.invoices i ON i.tenant_id = r.tenant_id AND i.id = r.invoice_id
        JOIN public.invoice_lines l ON l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id
        JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
       WHERE r.tenant_id = ap.tenant_id AND r.id = ap.subject_id AND r.approval_id = ap.id;
    WHEN 'receivable' THEN
      SELECT jsonb_build_object('receivable_id', r.id, 'amount', r.amount, 'collected', r.collected_amount, 'created_at', r.created_at)
        INTO v FROM public.receivables r WHERE r.tenant_id = ap.tenant_id AND r.id = ap.subject_id;
    WHEN 'cash_shift_count' THEN
      SELECT jsonb_build_object('shift_id', c.shift_id, 'opened_at', s.opened_at, 'counted', c.counted_cash, 'expected', c.expected_cash, 'threshold', c.threshold,
               -- 0197: the shift's first, blind count when it differed and this request came with the recount
               'first', (SELECT f.counted_cash FROM public.cash_shift_counts f WHERE f.tenant_id = c.tenant_id AND f.shift_id = c.shift_id AND f.seq = 1 AND f.approval_id IS NULL AND f.id <> c.id AND f.counted_cash <> f.expected_cash),
               'cashier', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = s.tenant_id AND st.id = s.cashier_id))
        INTO v FROM public.cash_shift_counts c JOIN public.cash_shifts s ON s.tenant_id = c.tenant_id AND s.id = c.shift_id
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    WHEN 'payout_batch' THEN
      SELECT jsonb_build_object('batch_id', b.id, 'period', b.period_key, 'recipients', count(l.id), 'gross', coalesce(sum(l.gross), 0),
               'adjustments', coalesce(sum(l.adjustments), 0), 'net', coalesce(sum(l.net_payable), 0),
               'previous', (SELECT jsonb_build_object('period', p.period_key, 'net', (SELECT coalesce(sum(pl.net_payable), 0) FROM public.payout_batch_lines pl WHERE pl.tenant_id = p.tenant_id AND pl.batch_id = p.id))
                              FROM public.payout_batches p WHERE p.tenant_id = b.tenant_id AND p.period_key < b.period_key AND p.state IN ('approved','paid')
                             ORDER BY p.period_key DESC LIMIT 1))
        INTO v FROM public.payout_batches b LEFT JOIN public.payout_batch_lines l ON l.tenant_id = b.tenant_id AND l.batch_id = b.id
       WHERE b.tenant_id = ap.tenant_id AND b.id = ap.subject_id GROUP BY b.tenant_id, b.id, b.period_key;
    WHEN 'commission_sale_attribution' THEN
      SELECT jsonb_build_object('invoice_id', i.id, 'number', i.number, 'closing', cn.display_name, 'guiding', gn.display_name, 'closing_before', co.display_name, 'guiding_before', go.display_name)
        INTO v FROM public.commission_sale_attributions n JOIN public.invoices i ON i.tenant_id = n.tenant_id AND i.id = n.invoice_id
        LEFT JOIN LATERAL (SELECT * FROM public.commission_sale_attributions o WHERE o.tenant_id = n.tenant_id AND o.invoice_id = n.invoice_id AND o.id <> n.id
                              AND (n.state = 'pending_approval' AND o.state = 'active' OR n.state <> 'pending_approval' AND o.state IN ('active','superseded') AND o.attributed_at < n.attributed_at)
                            ORDER BY o.attributed_at DESC, o.id DESC LIMIT 1) o ON true
        LEFT JOIN public.staff cn ON cn.tenant_id = n.tenant_id AND cn.id = n.closing_bc_staff_id LEFT JOIN public.staff gn ON gn.tenant_id = n.tenant_id AND gn.id = n.guiding_bc_staff_id
        LEFT JOIN public.staff co ON co.tenant_id = n.tenant_id AND co.id = o.closing_bc_staff_id LEFT JOIN public.staff go ON go.tenant_id = n.tenant_id AND go.id = o.guiding_bc_staff_id
       WHERE n.tenant_id = ap.tenant_id AND n.id = ap.subject_id AND n.approval_id = ap.id;
    WHEN 'guiding_bc_assignment' THEN
      SELECT jsonb_build_object('patient_id', cp.patient_id, 'guiding', gn.display_name, 'guiding_before', go.display_name)
        INTO v FROM public.guiding_bc_assignments n JOIN public.care_plans cp ON cp.tenant_id = n.tenant_id AND cp.id = n.care_plan_id
        LEFT JOIN LATERAL (SELECT * FROM public.guiding_bc_assignments o WHERE o.tenant_id = n.tenant_id AND o.care_plan_id = n.care_plan_id AND o.id <> n.id
                              AND (n.state = 'pending_approval' AND o.state = 'active' OR n.state <> 'pending_approval' AND o.state IN ('active','superseded') AND o.assigned_at < n.assigned_at)
                            ORDER BY o.assigned_at DESC, o.id DESC LIMIT 1) o ON true
        LEFT JOIN public.staff gn ON gn.tenant_id = n.tenant_id AND gn.id = n.staff_id LEFT JOIN public.staff go ON go.tenant_id = n.tenant_id AND go.id = o.staff_id
       WHERE n.tenant_id = ap.tenant_id AND n.id = ap.subject_id AND n.approval_id = ap.id;
    WHEN 'setting_version' THEN
      SELECT CASE WHEN x.state IN ('active','superseded') THEN x.effective_from - interval '1 microsecond' ELSE coalesce(ap.decided_at, clock_timestamp()) END
        INTO v_at FROM public.setting_versions x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.subject_id;
      SELECT jsonb_build_object('key', x.key, 'branch_id', x.branch_id, 'value', x.value, 'before', public.setting_value_at(x.key, x.branch_id, v_at))
        INTO v FROM public.setting_versions x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.subject_id AND x.approval_id = ap.id;
    WHEN 'letter_correction' THEN
      SELECT jsonb_build_object('letter_id', c.letter_id) INTO v FROM public.medical_letter_corrections c
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    ELSE
      RETURN NULL;
  END CASE;
  RETURN v || jsonb_build_object('kind', ap.subject_kind);
END
$$;--> statement-breakpoint
-- ── Commands ───────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.purchasing_rules_set(p_key text, p_branch uuid, p_starts date, p_active boolean) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  -- from today or later; the pharmacist of the branch or the owner starts the rules, only the owner ends them
  a record := public.stock_actor(CASE WHEN p_active THEN ARRAY['owner','pharmacist'] ELSE ARRAY['owner'] END, 'configuration', p_branch);
  v_id uuid;
BEGIN
  IF a.branch_id IS NULL OR p_active IS NULL OR p_starts IS NULL OR NOT isfinite(p_starts) OR p_starts < public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp())
     OR p_starts > public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp()) + 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: starts_on' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.purchasing_rule_starts (tenant_id, branch_id, starts_on, active, command_key, set_by, set_as)
  VALUES (a.tenant_id, a.branch_id, p_starts, p_active, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'purchasing_rule_start', v_id, 'success', CASE WHEN p_active THEN 'purchasing_rules_started' ELSE 'purchasing_rules_ended' END);
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.purchasing_rules_set(text, uuid, date, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.purchasing_rules_set(text, uuid, date, boolean) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.supplier_licence_record(p_key text, p_supplier uuid, p jsonb) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['purchasing','admin_pusat','owner','pharmacist'], 'operations', NULL);
  v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.tenant_id = a.tenant_id AND s.id = p_supplier) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: supplier not found' USING ERRCODE = 'P0002';
  END IF;
  IF public.supplier_cash(a.tenant_id, p_supplier) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: cash_licence' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'kind' - 'licence_no' - 'licence_until' - 'certificate_no' - 'certificate_until' <> '{}'::jsonb
     OR public.payables_date(p ->> 'certificate_until') IS NULL OR p ? 'licence_until' AND public.payables_date(p ->> 'licence_until') IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: licence' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.supplier_licences (tenant_id, supplier_id, kind, licence_no, licence_until, certificate_no, certificate_until, command_key, recorded_by, recorded_as)
    VALUES (a.tenant_id, p_supplier, p ->> 'kind', btrim(p ->> 'licence_no'), public.payables_date(p ->> 'licence_until'), btrim(p ->> 'certificate_no'),
            public.payables_date(p ->> 'certificate_until'), p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation OR not_null_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: licence' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'supplier', p_supplier, 'success', 'supplier_licence_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_licence_record(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.supplier_licence_record(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.po_sign(p_key text, p_po uuid, p_version text) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
  po public.purchase_orders := public.po_locked(a.tenant_id, a.branch_id, p_po);
  v_today date := public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp());
  v_sipa text := public.pharmacist_sipa(a.tenant_id, a.staff_id, a.branch_id, v_today);
  v_id uuid;
BEGIN
  IF po.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: purchase order %', po.state USING ERRCODE = '55000';
  END IF;
  IF p_version IS DISTINCT FROM public.po_version(po.tenant_id, po.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: po_changed' USING ERRCODE = '55000';
  END IF;
  IF NOT public.po_medicine(po.tenant_id, po.id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: no_medicine' USING ERRCODE = '22023';
  END IF;
  IF v_sipa IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: sipa_missing' USING ERRCODE = '42501';
  END IF;
  IF public.supplier_cash(po.tenant_id, po.supplier_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: cash_medicine' USING ERRCODE = '42501';
  END IF;
  IF public.purchasing_rules_on(po.tenant_id, po.branch_id, clock_timestamp()) AND NOT public.supplier_licensed(po.tenant_id, po.supplier_id, v_today) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: supplier_unlicensed' USING ERRCODE = '42501';
  END IF;
  IF public.po_signed(po.tenant_id, po.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: po_signed' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.purchase_order_signatures (tenant_id, branch_id, po_id, version, sipa_number, command_key, signed_by)
  VALUES (po.tenant_id, po.branch_id, po.id, p_version, v_sipa, p_key, a.staff_id) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'purchase_order', po.id, 'success', 'po_signed');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.po_sign(text, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.po_sign(text, uuid, text) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.receiving_delegation_record(p_key text, p_branch uuid, p jsonb, p_content bytea) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  -- the pharmacist of the branch, with a valid SIPA, delegates in writing to a pharmacy worker of the same branch
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', p_branch);
  v_from date := public.payables_date(p ->> 'valid_from');
  v_until date := public.payables_date(p ->> 'valid_until');
  v_today date := public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp());
  v_type text;
  v_staff uuid;
  v_id uuid;
BEGIN
  IF public.pharmacist_sipa(a.tenant_id, a.staff_id, a.branch_id, v_today) IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: sipa_missing' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'staff_id' - 'valid_from' - 'valid_until' - 'paper_ref' - 'file_name' - 'sha256' <> '{}'::jsonb OR v_from IS NULL OR v_until IS NULL
     OR v_until < v_from OR v_until < v_today OR v_until > v_from + 366 OR length(btrim(coalesce(p ->> 'paper_ref', ''))) NOT BETWEEN 2 AND 120
     OR coalesce(p ->> 'staff_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: delegation' USING ERRCODE = '22023';
  END IF;
  v_staff := (p ->> 'staff_id')::uuid;
  IF v_staff = a.staff_id OR NOT EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = a.tenant_id AND sb.staff_id = v_staff AND sb.role = 'pharmacist' AND sb.branch_id = a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_content IS NULL OR octet_length(p_content) NOT BETWEEN 1 AND 5242880 OR p ->> 'sha256' IS DISTINCT FROM encode(sha256(p_content), 'hex')
     OR length(btrim(coalesce(p ->> 'file_name', ''))) NOT BETWEEN 1 AND 200 OR p ->> 'file_name' ~ '[/\\]' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: file' USING ERRCODE = '22023';
  END IF;
  -- the type comes from the bytes, never from the caller (as branch_paper_record)
  v_type := CASE
    WHEN substring(p_content FROM 1 FOR 5) = '\x255044462d'::bytea THEN 'application/pdf'
    WHEN substring(p_content FROM 1 FOR 8) = '\x89504e470d0a1a0a'::bytea THEN 'image/png'
    WHEN substring(p_content FROM 1 FOR 3) = '\xffd8ff'::bytea THEN 'image/jpeg' END;
  IF v_type IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: file_type' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.receiving_delegations (tenant_id, branch_id, staff_id, valid_from, valid_until, paper_ref, file_name, media_type, size_bytes, sha256, content, command_key, recorded_by)
  VALUES (a.tenant_id, a.branch_id, v_staff, v_from, v_until, btrim(p ->> 'paper_ref'), btrim(p ->> 'file_name'), v_type, octet_length(p_content), encode(sha256(p_content), 'hex'), p_content, p_key, a.staff_id)
  RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'receiving_delegation', v_id, 'success', 'receiving_delegation_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.receiving_delegation_record(text, uuid, jsonb, bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.receiving_delegation_record(text, uuid, jsonb, bytea) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.receiving_delegation_revoke(p_id uuid, p_reason text) RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  UPDATE public.receiving_delegations SET revoked_at = clock_timestamp(), revoked_by = a.staff_id, revoke_reason = btrim(p_reason)
   WHERE tenant_id = a.tenant_id AND branch_id = a.branch_id AND id = p_id AND revoked_at IS NULL AND staff_id <> a.staff_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: delegation not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('settings_change', 'receiving_delegation', p_id, 'success', 'receiving_delegation_revoked');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.receiving_delegation_revoke(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.receiving_delegation_revoke(uuid, text) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.goods_receipt_submit(p_key text, p_branch uuid, p jsonb) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  -- Terima Barang. p: goods_receipt_record's payload + check {checked, temperature, mismatch} + draft_id (the prepared receipt a pharmacist confirms).
  -- Purchasing with medicine, or with an order of their own, only prepares: the pharmacist's confirmation puts it into stock (STOCK-33).
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', p_branch);
  v_body jsonb := p - 'check' - 'draft_id';
  v_check jsonb := coalesce(p -> 'check', '{}'::jsonb);
  v_rules boolean;
  v_med boolean;
  v_cold boolean;
  v_temp numeric;
  v_po uuid;
  d public.goods_receipt_drafts;
  v_id uuid;
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'lines') NOT BETWEEN 1 AND 100
     OR jsonb_typeof(v_check) <> 'object' OR v_check - 'checked' - 'temperature' - 'mismatch' <> '{}'::jsonb
     OR v_check ? 'checked' AND jsonb_typeof(v_check -> 'checked') <> 'boolean'
     OR v_check ? 'temperature' AND coalesce(v_check ->> 'temperature', '') !~ '^-?[0-9]{1,2}([.][0-9])?$'
     OR v_check ? 'mismatch' AND length(btrim(coalesce(v_check ->> 'mismatch', ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
  END IF;
  v_temp := (v_check ->> 'temperature')::numeric;
  IF v_temp NOT BETWEEN -80 AND 60 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
  END IF;
  v_rules := public.purchasing_rules_on(a.tenant_id, a.branch_id, clock_timestamp());
  SELECT coalesce(bool_or(public.stock_item_medicine(i)), false), coalesce(bool_or(public.stock_item_medicine(i) AND i.storage = 'dingin'), false) INTO v_med, v_cold
    FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id::text IN (SELECT x ->> 'item_id' FROM jsonb_array_elements(p -> 'lines') x);
  v_po := CASE WHEN coalesce(p ->> 'po_id', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (p ->> 'po_id')::uuid END;
  IF v_rules AND a.role = 'purchasing' AND (v_med OR EXISTS (SELECT 1 FROM public.purchase_orders o WHERE o.tenant_id = a.tenant_id AND o.id = v_po AND o.created_by = a.staff_id)) THEN
    PERFORM public.goods_receipt_prepare_check(a.tenant_id, a.branch_id, v_body, v_po);
    BEGIN
      INSERT INTO public.goods_receipt_drafts (tenant_id, branch_id, supplier_id, po_id, receipt, checks, command_key, prepared_by)
      VALUES (a.tenant_id, a.branch_id, (p ->> 'supplier_id')::uuid, v_po, v_body, v_check, p_key, a.staff_id) RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      IF EXISTS (SELECT 1 FROM public.goods_receipt_drafts x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key) THEN
        RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a prepared receipt with this key exists' USING ERRCODE = '23505';
      END IF;
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: draft_waiting' USING ERRCODE = '55000';
    END;
    PERFORM public.audit_append('settings_change', 'goods_receipt_draft', v_id, 'success', 'goods_receipt_prepared');
    RETURN jsonb_build_object('draft_id', v_id);
  END IF;
  IF v_rules AND v_med THEN
    IF v_check -> 'checked' IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: goods_unchecked' USING ERRCODE = '22023';
    END IF;
    IF v_cold AND v_temp IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: arrival_temperature' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF p ? 'draft_id' THEN
    SELECT * INTO d FROM public.goods_receipt_drafts x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id::text = p ->> 'draft_id' FOR UPDATE;
    IF NOT FOUND OR a.role <> 'pharmacist' THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: prepared receipt not found' USING ERRCODE = 'P0002';
    END IF;
    IF d.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: draft_closed' USING ERRCODE = '55000';
    END IF;
    IF d.po_id IS DISTINCT FROM v_po OR d.supplier_id::text IS DISTINCT FROM p ->> 'supplier_id' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
    END IF;
    -- the pharmacist does not see prices: a line without one takes the price that was prepared for its item
    SELECT jsonb_set(v_body, '{lines}', jsonb_agg(CASE WHEN x ? 'unit_cost' OR c.cost IS NULL THEN x ELSE x || jsonb_build_object('unit_cost', c.cost) END)) INTO v_body
      FROM jsonb_array_elements(p -> 'lines') x
      LEFT JOIN LATERAL (SELECT y -> 'unit_cost' AS cost FROM jsonb_array_elements(d.receipt -> 'lines') y WHERE y ->> 'item_id' = x ->> 'item_id' AND y ? 'unit_cost' LIMIT 1) c ON true;
  END IF;
  v_id := public.goods_receipt_record(p_key, p_branch, v_body);
  IF v_check <> '{}'::jsonb THEN
    INSERT INTO public.goods_receipt_checks (tenant_id, branch_id, receipt_id, checked, temperature, mismatch, recorded_by)
    VALUES (a.tenant_id, a.branch_id, v_id, coalesce((v_check ->> 'checked')::boolean, false), v_temp, btrim(v_check ->> 'mismatch'), a.staff_id);
  END IF;
  IF d.id IS NOT NULL THEN
    UPDATE public.goods_receipt_drafts SET receipt_id = v_id, closed_by = a.staff_id, closed_at = clock_timestamp() WHERE tenant_id = d.tenant_id AND id = d.id;
  END IF;
  RETURN jsonb_build_object('receipt_id', v_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.goods_receipt_submit(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.goods_receipt_submit(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.goods_receipt_prepare_check(p_tenant uuid, p_branch uuid, p jsonb, p_po uuid) RETURNS void LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  -- what goods_receipt_record would refuse, told to the one who prepares instead of to the pharmacist later
  po public.purchase_orders;
  v_today date := public.stock_local_date(p_tenant, p_branch, clock_timestamp());
  x jsonb;
BEGIN
  IF p - 'supplier_id' - 'po_id' - 'depot_id' - 'delivery_note' - 'lines' <> '{}'::jsonb OR p ? 'po_id' AND p_po IS NULL
     OR p ? 'delivery_note' AND coalesce(p ->> 'delivery_note', '') !~ '^[A-Za-z0-9][A-Za-z0-9./ -]{0,39}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.tenant_id = p_tenant AND s.id::text = p ->> 'supplier_id' AND s.active) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: supplier not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_po IS NOT NULL THEN
    po := public.po_locked(p_tenant, p_branch, p_po);
    IF po.state NOT IN ('sent','partially_received') OR po.supplier_id::text <> p ->> 'supplier_id' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: purchase order %', po.state USING ERRCODE = '55000';
    END IF;
  END IF;
  FOR x IN SELECT l FROM jsonb_array_elements(p -> 'lines') l LOOP
    IF jsonb_typeof(x) <> 'object' OR x - 'item_id' - 'batch_no' - 'expiry' - 'quantity' - 'unit_cost' <> '{}'::jsonb OR coalesce(x ->> 'batch_no', '') !~ '^[A-Za-z0-9][A-Za-z0-9./-]{0,39}$'
       OR NOT (CASE WHEN coalesce(x ->> 'quantity', '') ~ '^[0-9]{1,10}([.][0-9]{1,4})?$' THEN (x ->> 'quantity')::numeric BETWEEN 0.0001 AND 1000000000 ELSE false END)
       OR (p_po IS NULL OR x ? 'unit_cost') AND NOT (CASE WHEN jsonb_typeof(x -> 'unit_cost') = 'number' AND x ->> 'unit_cost' ~ '^[0-9]{1,10}$' THEN (x ->> 'unit_cost')::bigint <= 1000000000 ELSE false END) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
    END IF;
    IF public.payables_date(x ->> 'expiry') IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: expiry_missing' USING ERRCODE = '22023';
    END IF;
    IF public.payables_date(x ->> 'expiry') <= v_today THEN
      RAISE EXCEPTION 'ERR_STOCK_UNFIT: expired' USING ERRCODE = 'P0422';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = p_tenant AND i.id::text = x ->> 'item_id' AND i.active) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
    END IF;
  END LOOP;
  IF public.supplier_cash(p_tenant, (p ->> 'supplier_id')::uuid) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: cash_medicine' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = p_tenant AND i.id::text IN (SELECT l ->> 'item_id' FROM jsonb_array_elements(p -> 'lines') l) AND public.pharmacy_special(i.tenant_id, i.catalog_item_id)) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: special_item' USING ERRCODE = 'P0422';
  END IF;
  IF EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = p_tenant AND i.id::text IN (SELECT l ->> 'item_id' FROM jsonb_array_elements(p -> 'lines') l) AND public.stock_item_medicine(i))
     AND NOT public.supplier_licensed(p_tenant, (p ->> 'supplier_id')::uuid, v_today) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: supplier_unlicensed' USING ERRCODE = '42501';
  END IF;
  IF p_po IS NOT NULL AND EXISTS (SELECT 1 FROM (SELECT l ->> 'item_id' AS item, sum((l ->> 'quantity')::numeric) AS q FROM jsonb_array_elements(p -> 'lines') l GROUP BY 1) s
              WHERE NOT EXISTS (SELECT 1 FROM public.purchase_order_lines pl WHERE pl.tenant_id = p_tenant AND pl.po_id = p_po AND pl.active AND pl.item_id::text = s.item AND pl.received_qty + s.q <= pl.ordered_qty)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: more_than_ordered' USING ERRCODE = '22023';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.goods_receipt_prepare_check(uuid, uuid, jsonb, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.goods_receipt_draft_close(p_draft uuid, p_reason text) RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', NULL);
  d public.goods_receipt_drafts;
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO d FROM public.goods_receipt_drafts x WHERE x.tenant_id = a.tenant_id AND x.id = p_draft AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: prepared receipt not found' USING ERRCODE = 'P0002';
  END IF;
  IF d.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: draft_closed' USING ERRCODE = '55000';
  END IF;
  UPDATE public.goods_receipt_drafts SET close_reason = btrim(p_reason), closed_by = a.staff_id, closed_at = clock_timestamp() WHERE tenant_id = d.tenant_id AND id = d.id;
  PERFORM public.audit_append('settings_change', 'goods_receipt_draft', d.id, 'success', 'goods_receipt_draft_closed');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.goods_receipt_draft_close(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.goods_receipt_draft_close(uuid, text) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.goods_receipt_blocker(g public.goods_receipts) RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- why this receipt can no longer be reversed; null = it can
  SELECT CASE
    WHEN public.goods_receipt_reversed(g.tenant_id, 'goods_receipt', g.id) THEN 'receipt_reversed'
    WHEN EXISTS (SELECT 1 FROM public.supplier_receipts r JOIN public.supplier_invoice_lines l ON l.tenant_id = r.tenant_id AND l.receipt_id = r.id AND NOT l.reversed
                  WHERE r.tenant_id = g.tenant_id AND r.source_kind = 'goods_receipt' AND r.source_id = g.id) THEN 'receipt_invoiced'
    WHEN EXISTS (SELECT 1 FROM public.supplier_receipts r JOIN public.stock_movements m ON m.tenant_id = r.tenant_id AND m.source_kind = 'supplier_receipt' AND m.source_id = r.id
                  JOIN public.stock_movements u ON u.tenant_id = m.tenant_id AND u.batch_id = m.batch_id AND u.seq > m.seq AND u.kind <> 'receive' AND u.source_kind <> 'receipt_correction'
                  WHERE r.tenant_id = g.tenant_id AND r.source_kind = 'goods_receipt' AND r.source_id = g.id)
      OR EXISTS (SELECT 1 FROM public.supplier_receipts r WHERE r.tenant_id = g.tenant_id AND r.source_kind = 'goods_receipt' AND r.source_id = g.id
                  GROUP BY r.batch_id HAVING public.supplier_depot_sealed(g.tenant_id, g.depot_id, r.batch_id) < sum(r.quantity)) THEN 'receipt_used' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.goods_receipt_blocker(public.goods_receipts) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.goods_receipt_reverse(p_key text, p_receipt uuid, p_reason text) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', NULL);
  g public.goods_receipts;
  po public.purchase_orders;
  r public.supplier_receipts;
  v_block text;
  v_mov uuid;
  v_value bigint := 0;
  v_grni bigint := 0;
  v_id uuid := public.uuid_generate_v7();
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO g FROM public.goods_receipts x WHERE x.tenant_id = a.tenant_id AND x.id = p_receipt AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: receipt not found' USING ERRCODE = 'P0002';
  END IF;
  IF a.role <> 'pharmacist' AND public.purchasing_rules_on(g.tenant_id, g.branch_id, clock_timestamp())
     AND EXISTS (SELECT 1 FROM public.supplier_receipts x JOIN public.stock_batches b ON b.tenant_id = x.tenant_id AND b.id = x.batch_id JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
                  WHERE x.tenant_id = g.tenant_id AND x.source_kind = 'goods_receipt' AND x.source_id = g.id AND public.stock_item_medicine(i)) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: pharmacist_confirms' USING ERRCODE = '42501';
  END IF;
  -- lock order of goods_receipt_record: order, its lines, then receipts and batches by id
  IF g.po_id IS NOT NULL THEN
    po := public.po_locked(g.tenant_id, g.branch_id, g.po_id);
    PERFORM 1 FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id ORDER BY l.id FOR UPDATE;
  END IF;
  PERFORM 1 FROM public.supplier_receipts x WHERE x.tenant_id = g.tenant_id AND x.source_kind = 'goods_receipt' AND x.source_id = g.id ORDER BY x.id FOR UPDATE;
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = g.tenant_id AND b.id IN (SELECT x.batch_id FROM public.supplier_receipts x WHERE x.tenant_id = g.tenant_id AND x.source_id = g.id) ORDER BY b.id FOR UPDATE;
  v_block := public.goods_receipt_blocker(g);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  END IF;
  FOR r IN SELECT * FROM public.supplier_receipts x WHERE x.tenant_id = g.tenant_id AND x.source_kind = 'goods_receipt' AND x.source_id = g.id ORDER BY x.id DESC LOOP
    v_mov := public.stock_move_depot(r.tenant_id, r.batch_id, g.depot_id, 'adjust', -r.quantity, 'Koreksi penerimaan: ' || btrim(p_reason), 'receipt_correction', r.id, a.staff_id, a.role, NULL);
    v_value := v_value - (SELECT mv.value FROM public.stock_movement_values mv WHERE mv.tenant_id = r.tenant_id AND mv.movement_id = v_mov);
    v_grni := v_grni + public.payables_grni(r);
  END LOOP;
  INSERT INTO public.goods_receipt_reversals (id, tenant_id, branch_id, receipt_id, value, grni, reason, command_key, reversed_by, reversed_as)
  VALUES (v_id, g.tenant_id, g.branch_id, g.id, v_value, v_grni, btrim(p_reason), p_key, a.staff_id, a.role);
  IF g.po_id IS NOT NULL THEN
    UPDATE public.purchase_order_lines l SET received_qty = public.po_received(l.tenant_id, l.po_id, l.item_id)
     WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id AND l.active AND l.received_qty <> public.po_received(l.tenant_id, l.po_id, l.item_id);
    UPDATE public.purchase_orders SET state = CASE WHEN EXISTS (SELECT 1 FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id AND l.received_qty > 0) THEN 'partially_received' ELSE 'sent' END
     WHERE tenant_id = po.tenant_id AND id = po.id;
  END IF;
  -- a request still waiting for the owner has nothing left to decide
  UPDATE public.approvals SET state = 'cancelled', decided_by = a.staff_id, decided_as = a.role, decided_at = clock_timestamp()
   WHERE tenant_id = g.tenant_id AND state = 'pending' AND id IN (SELECT v.approval_id FROM public.goods_receipt_reviews v WHERE v.tenant_id = g.tenant_id AND v.source_id = g.id AND v.state = 'pending');
  PERFORM public.audit_append('settings_change', 'goods_receipt', g.id, 'success', 'goods_receipt_reversed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (g.branch_id, 'GoodsReceiptReversed', 'goods_receipt', g.id, jsonb_build_object('receipt_id', g.id));
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.goods_receipt_reverse(text, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.goods_receipt_reverse(text, uuid, text) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.supplier_invoice_paper_add(p_key text, p_invoice uuid, p jsonb, p_content bytea) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.payables_actor(ARRAY['purchasing','finance'], (SELECT i.branch_id FROM public.supplier_invoices i WHERE i.tenant_id = public.app_tenant_id() AND i.id = p_invoice));
  v_type text;
  v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.supplier_invoices i WHERE i.tenant_id = a.tenant_id AND i.id = p_invoice AND i.kind = 'purchase') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  IF (SELECT count(*) FROM public.supplier_invoice_papers x WHERE x.tenant_id = a.tenant_id AND x.invoice_id = p_invoice) >= 10 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: too_many_files' USING ERRCODE = '22023';
  END IF;
  IF p_content IS NULL OR octet_length(p_content) NOT BETWEEN 1 AND 5242880 OR p ->> 'sha256' IS DISTINCT FROM encode(sha256(p_content), 'hex')
     OR length(btrim(coalesce(p ->> 'file_name', ''))) NOT BETWEEN 1 AND 200 OR p ->> 'file_name' ~ '[/\\]' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: file' USING ERRCODE = '22023';
  END IF;
  -- the type comes from the bytes, never from the caller (as branch_paper_record)
  v_type := CASE
    WHEN substring(p_content FROM 1 FOR 5) = '\x255044462d'::bytea THEN 'application/pdf'
    WHEN substring(p_content FROM 1 FOR 8) = '\x89504e470d0a1a0a'::bytea THEN 'image/png'
    WHEN substring(p_content FROM 1 FOR 3) = '\xffd8ff'::bytea THEN 'image/jpeg' END;
  IF v_type IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: file_type' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.supplier_invoice_papers (tenant_id, branch_id, invoice_id, file_name, media_type, size_bytes, sha256, content, command_key, uploaded_by)
  VALUES (a.tenant_id, a.branch_id, p_invoice, btrim(p ->> 'file_name'), v_type, octet_length(p_content), encode(sha256(p_content), 'hex'), p_content, p_key, a.staff_id) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'supplier_invoice', p_invoice, 'success', 'supplier_invoice_paper_added');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_invoice_paper_add(text, uuid, jsonb, bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.supplier_invoice_paper_add(text, uuid, jsonb, bytea) TO clinic_app;--> statement-breakpoint
-- ── Readers ────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.purchasing_paper(p_kind text, p_id uuid) RETURNS TABLE (file_name text, media_type text, content bytea, sha256 text) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid;
BEGIN
  -- an invoice paper for whoever sees money at its branch; a delegation letter for the pharmacists of its branch, the owner and the auditor
  IF p_kind = 'invoice' THEN
    SELECT x.branch_id INTO v_branch FROM public.supplier_invoice_papers x WHERE x.tenant_id = a.tenant_id AND x.id = p_id AND public.stock_cost_readable(x.tenant_id, x.branch_id);
  ELSIF p_kind = 'delegation' THEN
    SELECT x.branch_id INTO v_branch FROM public.receiving_delegations x WHERE x.tenant_id = a.tenant_id AND x.id = p_id
       AND (a.role IN ('owner','auditor') OR a.role = 'pharmacist' AND x.branch_id = a.branch_id);
  END IF;
  IF v_branch IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: file not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('export', CASE p_kind WHEN 'invoice' THEN 'supplier_invoice_paper' ELSE 'receiving_delegation' END, p_id, 'success', 'purchasing_paper_downloaded');
  RETURN QUERY SELECT x.file_name, x.media_type, x.content, x.sha256 FROM public.supplier_invoice_papers x WHERE p_kind = 'invoice' AND x.tenant_id = a.tenant_id AND x.id = p_id
     UNION ALL SELECT x.file_name, x.media_type, x.content, x.sha256 FROM public.receiving_delegations x WHERE p_kind = 'delegation' AND x.tenant_id = a.tenant_id AND x.id = p_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.purchasing_paper(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.purchasing_paper(text, uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.receiving_facts(p_branch uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  -- what the forms of one branch need to know before they are sent
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
  v_now timestamptz := clock_timestamp();
  v_today date := public.stock_local_date(a.tenant_id, v_branch, v_now);
BEGIN
  RETURN jsonb_build_object('rules_on', public.purchasing_rules_on(a.tenant_id, v_branch, v_now), 'today', v_today, 'near_days', public.stock_expiry_days(a.tenant_id, v_branch, v_now),
    'next', (SELECT jsonb_build_object('starts_on', s.starts_on, 'active', s.active) FROM public.purchasing_rule_starts s WHERE s.tenant_id = a.tenant_id AND s.branch_id = v_branch AND s.starts_on > v_today
              ORDER BY s.set_at DESC, s.id DESC LIMIT 1),
    'can_start', a.role IN ('owner','pharmacist'), 'can_end', a.role = 'owner',
    'confirmer', a.role = 'pharmacist' AND public.receiving_confirmer(a.tenant_id, a.staff_id, v_branch, v_today),
    'sipa', a.role = 'pharmacist' AND public.pharmacist_sipa(a.tenant_id, a.staff_id, v_branch, v_today) IS NOT NULL,
    'medicine', coalesce((SELECT jsonb_agg(i.id) FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.active AND public.stock_item_medicine(i)), '[]'::jsonb),
    'cold', coalesce((SELECT jsonb_agg(i.id) FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.active AND i.storage = 'dingin'), '[]'::jsonb),
    'unlicensed', coalesce((SELECT jsonb_agg(s.id) FROM public.suppliers s WHERE s.tenant_id = a.tenant_id AND NOT public.supplier_licensed(s.tenant_id, s.id, v_today)), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.receiving_facts(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.receiving_facts(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.supplier_licence_get(p_supplier uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.tenant_id = a.tenant_id AND s.id = p_supplier) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: supplier not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('cash', public.supplier_cash(a.tenant_id, p_supplier), 'can_record', a.role IN ('purchasing','admin_pusat','owner','pharmacist') AND NOT public.supplier_cash(a.tenant_id, p_supplier),
    'licensed', public.supplier_licensed(a.tenant_id, p_supplier, (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date),
    'records', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'licence_no', l.licence_no, 'licence_until', l.licence_until, 'certificate_no', l.certificate_no, 'certificate_until', l.certificate_until,
                            'recorded_at', l.recorded_at, 'recorded_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = l.tenant_id AND s.id = l.recorded_by)) ORDER BY l.recorded_at DESC, l.id DESC)
                           FROM public.supplier_licences l WHERE l.tenant_id = a.tenant_id AND l.supplier_id = p_supplier), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_licence_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.supplier_licence_get(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.po_facts(p_po uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  po public.purchase_orders;
  b public.branches;
  v_now timestamptz := clock_timestamp();
  v_today date;
  v_money boolean;
BEGIN
  SELECT * INTO po FROM public.purchase_orders x WHERE x.tenant_id = a.tenant_id AND x.id = p_po;
  IF NOT FOUND OR NOT public.stock_readable(po.tenant_id, po.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: purchase order not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = po.tenant_id AND x.id = po.branch_id;
  v_today := public.stock_local_date(po.tenant_id, po.branch_id, v_now);
  v_money := public.stock_cost_readable(po.tenant_id, po.branch_id);
  RETURN jsonb_build_object('version', public.po_version(po.tenant_id, po.id), 'medicine', public.po_medicine(po.tenant_id, po.id), 'rules_on', public.purchasing_rules_on(po.tenant_id, po.branch_id, v_now),
    'cash', public.supplier_cash(po.tenant_id, po.supplier_id), 'licensed', public.supplier_licensed(po.tenant_id, po.supplier_id, v_today),
    'sipa', CASE WHEN a.role = 'pharmacist' THEN public.pharmacist_sipa(a.tenant_id, a.staff_id, po.branch_id, v_today) END, 'own', po.created_by = a.staff_id,
    'signature', (SELECT jsonb_build_object('name', st.display_name, 'sipa', s.sipa_number, 'at', s.signed_at, 'current', s.version = public.po_version(po.tenant_id, po.id))
                    FROM public.purchase_order_signatures s JOIN public.staff st ON st.tenant_id = s.tenant_id AND st.id = s.signed_by
                   WHERE s.tenant_id = po.tenant_id AND s.po_id = po.id ORDER BY (s.version = public.po_version(po.tenant_id, po.id)) DESC, s.signed_at DESC LIMIT 1),
    'draft', (SELECT jsonb_build_object('id', d.id, 'at', d.prepared_at) FROM public.goods_receipt_drafts d WHERE d.tenant_id = po.tenant_id AND d.po_id = po.id AND d.closed_at IS NULL),
    'week', CASE WHEN v_money THEN (SELECT jsonb_build_object('total', w.total + CASE WHEN po.state = 'draft' THEN public.po_total(po.tenant_id, po.id) ELSE 0 END,
                                             'entries', w.entries + CASE WHEN po.state = 'draft' THEN 1 ELSE 0 END)
                                      FROM public.supplier_week(po.tenant_id, po.branch_id, po.supplier_id, coalesce(po.sent_at, v_now)) w) END,
    'letterhead', public.purchasing_letterhead(po.tenant_id, po.branch_id), 'printed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'supplier', (SELECT jsonb_build_object('name', s.name, 'address', s.address, 'phone', s.phone) FROM public.suppliers s WHERE s.tenant_id = po.tenant_id AND s.id = po.supplier_id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.po_facts(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.po_facts(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.purchasing_letterhead(p_tenant uuid, p_branch uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('clinic', t.legal_name, 'branch', b.name, 'address', b.address, 'licence_number', b.licence_number, 'printed_at', clock_timestamp())
    FROM public.branches b JOIN public.tenants t ON t.id = b.tenant_id WHERE b.tenant_id = p_tenant AND b.id = p_branch
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.purchasing_letterhead(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.supplier_week_list(p_branch uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  -- a note for the owner: several orders or receipts of one supplier that together pass the limit within 7 days
  a record := public.stock_cost_reader(p_branch);
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('supplier_id', s.id, 'supplier_name', s.name, 'total', w.total, 'entries', w.entries) ORDER BY w.total DESC, s.id)
    FROM public.suppliers s CROSS JOIN LATERAL public.supplier_week(a.tenant_id, a.branch_id, s.id, clock_timestamp()) w
   WHERE s.tenant_id = a.tenant_id AND w.entries > 1 AND w.total >= public.po_owner_from(clock_timestamp())), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_week_list(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.supplier_week_list(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.goods_receipt_get(p_receipt uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  g public.goods_receipts;
BEGIN
  SELECT * INTO g FROM public.goods_receipts x WHERE x.tenant_id = a.tenant_id AND x.id = p_receipt;
  IF NOT FOUND OR NOT public.stock_readable(g.tenant_id, g.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: receipt not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN public.goods_receipt_json(g) || jsonb_build_object('branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = g.tenant_id AND b.id = g.branch_id),
    'depot', (SELECT d.name FROM public.depots d WHERE d.tenant_id = g.tenant_id AND d.id = g.depot_id), 'blocker', public.goods_receipt_blocker(g),
    'held', EXISTS (SELECT 1 FROM public.supplier_receipts r JOIN public.stock_batches b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id WHERE r.tenant_id = g.tenant_id AND r.source_id = g.id AND b.state = 'quarantined'));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.goods_receipt_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.goods_receipt_get(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.goods_receipt_draft_json(d public.goods_receipt_drafts) RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', d.id, 'branch_id', d.branch_id, 'supplier_id', d.supplier_id, 'supplier_name', (SELECT s.name FROM public.suppliers s WHERE s.tenant_id = d.tenant_id AND s.id = d.supplier_id),
    'po_id', d.po_id, 'po_number', (SELECT po.number FROM public.purchase_orders po WHERE po.tenant_id = d.tenant_id AND po.id = d.po_id), 'delivery_note', d.receipt ->> 'delivery_note',
    'prepared_at', d.prepared_at, 'prepared_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.prepared_by), 'checks', d.checks,
    'state', CASE WHEN d.closed_at IS NULL THEN 'waiting' WHEN d.receipt_id IS NULL THEN 'returned' ELSE 'confirmed' END, 'close_reason', d.close_reason,
    'lines', (SELECT jsonb_agg(jsonb_build_object('item_id', i.id, 'name', lb.name, 'unit', i.unit, 'batch_no', x ->> 'batch_no', 'expiry', x ->> 'expiry', 'quantity', (x ->> 'quantity')::numeric) ORDER BY lb.name, x ->> 'batch_no')
                FROM jsonb_array_elements(d.receipt -> 'lines') x JOIN public.stock_items i ON i.tenant_id = d.tenant_id AND i.id::text = x ->> 'item_id' CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.goods_receipt_draft_json(public.goods_receipt_drafts) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.goods_receipt_draft_list(p_branch uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
BEGIN
  -- waiting, and what was sent back in the last 14 days
  RETURN coalesce((SELECT jsonb_agg(public.goods_receipt_draft_json(d) ORDER BY (d.closed_at IS NULL) DESC, d.prepared_at DESC, d.id) FROM public.goods_receipt_drafts d
    WHERE d.tenant_id = a.tenant_id AND d.branch_id = v_branch AND (d.closed_at IS NULL OR d.receipt_id IS NULL AND d.closed_at > clock_timestamp() - interval '14 days')), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.goods_receipt_draft_list(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.goods_receipt_draft_list(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.goods_receipt_draft_get(p_draft uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  d public.goods_receipt_drafts;
BEGIN
  SELECT * INTO d FROM public.goods_receipt_drafts x WHERE x.tenant_id = a.tenant_id AND x.id = p_draft;
  IF NOT FOUND OR NOT public.stock_readable(d.tenant_id, d.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: prepared receipt not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN public.goods_receipt_draft_json(d);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.goods_receipt_draft_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.goods_receipt_draft_get(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.receiving_delegation_list(p_branch uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
BEGIN
  IF a.role NOT IN ('pharmacist','owner','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read delegations' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'staff', s.display_name, 'own', d.staff_id = a.staff_id, 'valid_from', d.valid_from, 'valid_until', d.valid_until, 'paper_ref', d.paper_ref, 'file_name', d.file_name,
               'recorded_at', d.recorded_at, 'recorded_by', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = d.tenant_id AND x.id = d.recorded_by), 'revoked_at', d.revoked_at, 'revoke_reason', d.revoke_reason)
               ORDER BY (d.revoked_at IS NULL) DESC, d.valid_until DESC, d.id) FROM public.receiving_delegations d JOIN public.staff s ON s.tenant_id = d.tenant_id AND s.id = d.staff_id
              WHERE d.tenant_id = a.tenant_id AND d.branch_id = v_branch), '[]'::jsonb),
    'candidates', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id) FROM public.staff_branches sb JOIN public.staff s ON s.tenant_id = sb.tenant_id AND s.id = sb.staff_id
              WHERE sb.tenant_id = a.tenant_id AND sb.branch_id = v_branch AND sb.role = 'pharmacist' AND s.id <> a.staff_id), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.receiving_delegation_list(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.receiving_delegation_list(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.payable_get(p_invoice uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  -- one invoice whatever its age or state (payable_overview keeps closed ones 90 days)
  a record := public.stock_reader();
  i public.supplier_invoices;
  v_today date;
BEGIN
  SELECT * INTO i FROM public.supplier_invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND OR NOT public.stock_cost_readable(i.tenant_id, i.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := public.stock_local_date(i.tenant_id, i.branch_id, clock_timestamp());
  RETURN jsonb_build_object('today', v_today, 'branch', (SELECT jsonb_build_object('id', b.id, 'name', b.name) FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id),
    'invoice', jsonb_build_object('id', i.id, 'supplier_id', i.supplier_id, 'supplier_name', (SELECT s.name FROM public.suppliers s WHERE s.tenant_id = i.tenant_id AND s.id = i.supplier_id), 'number', i.number, 'kind', i.kind,
      'invoice_date', i.invoice_date, 'due_date', i.due_date, 'total', i.total, 'paid', i.paid_amount, 'credited', i.credited_amount,
      'outstanding', CASE WHEN i.state = 'open' THEN i.total - i.paid_amount - i.credited_amount ELSE 0 END, 'state', i.state, 'overdue', i.state = 'open' AND i.due_date::date < v_today,
      'variance', (SELECT sum(l.amount - l.grni_amount) FROM public.supplier_invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id),
      'blocked', CASE WHEN i.state = 'open' THEN public.payable_block(i.tenant_id, i.id) END),
    'reverse_reason', i.reverse_reason,
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('receipt_id', r.id, 'goods_receipt_id', CASE WHEN r.source_kind = 'goods_receipt' THEN r.source_id END, 'item', lb.name, 'unit', it.unit, 'batch_no', b.batch_no,
                          'quantity', r.quantity, 'grni', l.grni_amount, 'amount', l.amount, 'received_at', r.received_at) ORDER BY lb.name, r.id)
                         FROM public.supplier_invoice_lines l JOIN public.supplier_receipts r ON r.tenant_id = l.tenant_id AND r.id = l.receipt_id JOIN public.stock_batches b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id
                         JOIN public.stock_items it ON it.tenant_id = b.tenant_id AND it.id = b.item_id CROSS JOIN LATERAL public.stock_item_label(it.tenant_id, it.catalog_item_id) lb
                        WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), '[]'::jsonb),
    'papers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'file_name', x.file_name, 'uploaded_at', x.uploaded_at) ORDER BY x.uploaded_at, x.id) FROM public.supplier_invoice_papers x
                          WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payable_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.payable_get(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.supplier_return_get(p_return uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  r public.supplier_returns;
BEGIN
  SELECT * INTO r FROM public.supplier_returns x WHERE x.tenant_id = a.tenant_id AND x.id = p_return;
  IF NOT FOUND OR NOT public.stock_readable(r.tenant_id, r.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: return not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN public.supplier_return_json(r) || jsonb_build_object('letterhead', public.purchasing_letterhead(r.tenant_id, r.branch_id),
    'returned_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.returned_by),
    'printed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'supplier', (SELECT jsonb_build_object('name', s.name, 'address', s.address, 'phone', s.phone) FROM public.suppliers s WHERE s.tenant_id = r.tenant_id AND s.id = r.supplier_id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_return_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.supplier_return_get(uuid) TO clinic_app;
