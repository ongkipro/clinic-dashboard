-- 0247_transfer_differences: b-stock-3 (P15; rulebook LEDGER-10, STOCK-14, STOCK-17). Expand-only. REVIEW_REQUIRED (stock, money, approvals).
--
-- 1. A transfer to another branch is received by count: good, damaged and missing per batch, with the label check, the temperature of cold
--    goods, and a reason with a photo when it differs. Only the good units enter the stock of the receiving branch, at their share of the
--    value that left. The rest is an open difference at the sending branch: no stock, no loss yet.
-- 2. The manager of the sending branch or the owner decides it (found at the sender, found at the receiver, lost), never who sent or received.
--    SET-43 decides who approves the loss, counted over the whole transfer. The loss is booked at the sender; only the owner moves it.
-- 3. Damaged goods stay out of stock at the receiver: its pharmacist proves they are good (reason and a file) or destroys them with a witness.
-- 4. A held batch is released only with a file (temperature record or the maker's answer).
-- 5. A transfer with medicine carries why and the written request; missing is a warning, never a block.
-- Transfers received before keep their rows and journals. The old branch_transfer_receive stays callable: everything arrived good.

-- Decisions: never deleted; a new row is posted or pending; later only pending_approval to posted, rejected or cancelled.
CREATE FUNCTION public.transfer_decisions_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'transfer decisions are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.state NOT IN ('posted','pending_approval') THEN
    RAISE EXCEPTION 'a transfer decision starts posted or pending' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND NOT (OLD.state = 'pending_approval' AND NEW.state IN ('posted','rejected','cancelled')
       AND (to_jsonb(NEW) - 'state' - 'closed_at') = (to_jsonb(OLD) - 'state' - 'closed_at')) THEN
    RAISE EXCEPTION 'a transfer decision only leaves pending_approval once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_decisions_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TABLE "depot_transfer_receipts" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"labels_checked" boolean NOT NULL,
	"temperature" numeric,
	"reason" text,
	"due_on" date,
	"command_key" text,
	"received_by" uuid NOT NULL,
	"received_as" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "depot_transfer_receipts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "depot_transfer_receipts_transfer_key" UNIQUE("tenant_id","transfer_id"),
	CONSTRAINT "depot_transfer_receipts_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "depot_transfer_receipts_check" CHECK (("command_key" is null or "command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$') and ("command_key" is null) = (not "labels_checked")
      and ("temperature" is null or "temperature" between -80 and 60 and scale("temperature") <= 1)
      and ("due_on" is null) = ("reason" is null) and ("reason" is null or length(btrim("reason")) between 3 and 500) and "received_as" in ('pharmacist','purchasing'))
);
--> statement-breakpoint
ALTER TABLE "depot_transfer_receipts" ADD CONSTRAINT "depot_transfer_receipts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_receipts" ADD CONSTRAINT "depot_transfer_receipts_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_receipts" ADD CONSTRAINT "depot_transfer_receipts_transfer_fk" FOREIGN KEY ("tenant_id","transfer_id") REFERENCES "public"."depot_transfers"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_receipts" ADD CONSTRAINT "depot_transfer_receipts_by_fk" FOREIGN KEY ("tenant_id","received_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "depot_transfer_receipts_due_idx" ON "depot_transfer_receipts" USING btree ("tenant_id","due_on") WHERE "due_on" is not null;--> statement-breakpoint
ALTER TABLE public.depot_transfer_receipts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER depot_transfer_receipts_guard BEFORE INSERT OR UPDATE OR DELETE ON public.depot_transfer_receipts FOR EACH ROW EXECUTE FUNCTION public.payables_rows_insert_only();--> statement-breakpoint
ALTER TABLE public.depot_transfer_receipts ENABLE ALWAYS TRIGGER depot_transfer_receipts_guard;--> statement-breakpoint
CREATE TRIGGER depot_transfer_receipts_no_truncate BEFORE TRUNCATE ON public.depot_transfer_receipts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.depot_transfer_receipts ENABLE ALWAYS TRIGGER depot_transfer_receipts_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.depot_transfer_receipts', 'tenant-shared', 'inventory', '{}', 'branch_transfer_receive_checked, branch_transfer_receive (src/modules/inventory/transfers)', 'the receiving branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.depot_transfer_receipts', 'never');--> statement-breakpoint
CREATE TABLE "depot_transfer_differences" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"line_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"quantity" numeric NOT NULL,
	"value" bigint NOT NULL,
	"uncosted_qty" numeric NOT NULL,
	"special" boolean NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "depot_transfer_differences_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "depot_transfer_differences_line_key" UNIQUE("tenant_id","line_id","kind"),
	CONSTRAINT "depot_transfer_differences_check" CHECK ("kind" in ('damaged','missing') and "quantity" > 0 and "quantity" between 0 and 1000000000 and scale("quantity") <= 4 and "value" between 0 and 1000000000000000000
      and "uncosted_qty" between 0 and "quantity" and scale("uncosted_qty") <= 4)
);
--> statement-breakpoint
ALTER TABLE "depot_transfer_differences" ADD CONSTRAINT "depot_transfer_differences_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_differences" ADD CONSTRAINT "depot_transfer_differences_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_differences" ADD CONSTRAINT "depot_transfer_differences_transfer_fk" FOREIGN KEY ("tenant_id","transfer_id") REFERENCES "public"."depot_transfers"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_differences" ADD CONSTRAINT "depot_transfer_differences_line_fk" FOREIGN KEY ("tenant_id","line_id") REFERENCES "public"."depot_transfer_lines"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "depot_transfer_differences_transfer_idx" ON "depot_transfer_differences" USING btree ("tenant_id","transfer_id");--> statement-breakpoint
ALTER TABLE public.depot_transfer_differences ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER depot_transfer_differences_guard BEFORE INSERT OR UPDATE OR DELETE ON public.depot_transfer_differences FOR EACH ROW EXECUTE FUNCTION public.payables_rows_insert_only();--> statement-breakpoint
ALTER TABLE public.depot_transfer_differences ENABLE ALWAYS TRIGGER depot_transfer_differences_guard;--> statement-breakpoint
CREATE TRIGGER depot_transfer_differences_no_truncate BEFORE TRUNCATE ON public.depot_transfer_differences FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.depot_transfer_differences ENABLE ALWAYS TRIGGER depot_transfer_differences_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.depot_transfer_differences', 'tenant-shared', 'inventory', '{}', 'branch_transfer_receive_checked (src/modules/inventory/transfers)', 'the sending branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.depot_transfer_differences', 'never');--> statement-breakpoint
CREATE TABLE "depot_transfer_decisions" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"difference_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"found_from" numeric NOT NULL,
	"found_from_value" bigint NOT NULL,
	"found_from_uncosted" numeric NOT NULL,
	"found_to" numeric NOT NULL,
	"found_to_value" bigint NOT NULL,
	"found_to_uncosted" numeric NOT NULL,
	"lost" numeric NOT NULL,
	"lost_value" bigint NOT NULL,
	"lost_uncosted" numeric NOT NULL,
	"reason" text NOT NULL,
	"level" text NOT NULL,
	"state" text NOT NULL,
	"approval_id" uuid,
	"command_key" text NOT NULL,
	"decided_by" uuid NOT NULL,
	"decided_as" text NOT NULL,
	"decided_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "depot_transfer_decisions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "depot_transfer_decisions_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "depot_transfer_decisions_check" CHECK ("kind" in ('decide','release') and "found_from" between 0 and 1000000000 and scale("found_from") <= 4 and "found_to" between 0 and 1000000000 and scale("found_to") <= 4 and "lost" between 0 and 1000000000 and scale("lost") <= 4 and "found_from" + "found_to" + "lost" > 0
      and "found_from_value" >= 0 and "found_to_value" >= 0 and "lost_value" >= 0
      and "found_from_uncosted" between 0 and "found_from" and "found_to_uncosted" between 0 and "found_to" and "lost_uncosted" between 0 and "lost"
      and length(btrim("reason")) between 3 and 500 and "level" in ('none','second','owner') and ("lost" > 0 or "level" = 'none')
      and "state" in ('posted','pending_approval','rejected','cancelled') and ("state" = 'pending_approval') = ("closed_at" is null)
      and ("kind" = 'release' and "found_from" = 0 and "lost" = 0 and "decided_as" = 'pharmacist' or "kind" = 'decide' and "decided_as" in ('owner','manager'))
      and ("approval_id" is not null) = ("level" <> 'none' and "decided_as" <> 'owner') and ("approval_id" is not null or "state" = 'posted') and "command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
ALTER TABLE "depot_transfer_decisions" ADD CONSTRAINT "depot_transfer_decisions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_decisions" ADD CONSTRAINT "depot_transfer_decisions_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_decisions" ADD CONSTRAINT "depot_transfer_decisions_transfer_fk" FOREIGN KEY ("tenant_id","transfer_id") REFERENCES "public"."depot_transfers"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_decisions" ADD CONSTRAINT "depot_transfer_decisions_difference_fk" FOREIGN KEY ("tenant_id","difference_id") REFERENCES "public"."depot_transfer_differences"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_decisions" ADD CONSTRAINT "depot_transfer_decisions_approval_fk" FOREIGN KEY ("tenant_id","approval_id") REFERENCES "public"."approvals"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_decisions" ADD CONSTRAINT "depot_transfer_decisions_by_fk" FOREIGN KEY ("tenant_id","decided_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "depot_transfer_decisions_transfer_idx" ON "depot_transfer_decisions" USING btree ("tenant_id","transfer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "depot_transfer_decisions_pending_key" ON "depot_transfer_decisions" USING btree ("tenant_id","difference_id") WHERE "state" = 'pending_approval';--> statement-breakpoint
CREATE UNIQUE INDEX "depot_transfer_decisions_approval_key" ON "depot_transfer_decisions" USING btree ("tenant_id","approval_id") WHERE "approval_id" is not null;--> statement-breakpoint
ALTER TABLE public.depot_transfer_decisions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER depot_transfer_decisions_guard BEFORE INSERT OR UPDATE OR DELETE ON public.depot_transfer_decisions FOR EACH ROW EXECUTE FUNCTION public.transfer_decisions_guard();--> statement-breakpoint
ALTER TABLE public.depot_transfer_decisions ENABLE ALWAYS TRIGGER depot_transfer_decisions_guard;--> statement-breakpoint
CREATE TRIGGER depot_transfer_decisions_no_truncate BEFORE TRUNCATE ON public.depot_transfer_decisions FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.depot_transfer_decisions ENABLE ALWAYS TRIGGER depot_transfer_decisions_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.depot_transfer_decisions', 'tenant-shared', 'inventory', '{}', 'transfer_difference_decide, transfer_damage_release, transfer_loss_sync (src/modules/inventory/transfers)', 'the sending branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.depot_transfer_decisions', 'never');--> statement-breakpoint
CREATE TABLE "depot_transfer_loss_moves" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"bearer" text NOT NULL,
	"amount" bigint NOT NULL,
	"reason" text NOT NULL,
	"command_key" text NOT NULL,
	"moved_by" uuid NOT NULL,
	"moved_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "depot_transfer_loss_moves_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "depot_transfer_loss_moves_seq_key" UNIQUE("tenant_id","decision_id","seq"),
	CONSTRAINT "depot_transfer_loss_moves_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "depot_transfer_loss_moves_check" CHECK ("bearer" = case when "seq" % 2 = 1 then 'to' else 'from' end and "seq" > 0 and "amount" >= 0 and length(btrim("reason")) between 3 and 500 and "command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
ALTER TABLE "depot_transfer_loss_moves" ADD CONSTRAINT "depot_transfer_loss_moves_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_loss_moves" ADD CONSTRAINT "depot_transfer_loss_moves_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_loss_moves" ADD CONSTRAINT "depot_transfer_loss_moves_transfer_fk" FOREIGN KEY ("tenant_id","transfer_id") REFERENCES "public"."depot_transfers"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_loss_moves" ADD CONSTRAINT "depot_transfer_loss_moves_decision_fk" FOREIGN KEY ("tenant_id","decision_id") REFERENCES "public"."depot_transfer_decisions"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_loss_moves" ADD CONSTRAINT "depot_transfer_loss_moves_by_fk" FOREIGN KEY ("tenant_id","moved_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.depot_transfer_loss_moves ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER depot_transfer_loss_moves_guard BEFORE INSERT OR UPDATE OR DELETE ON public.depot_transfer_loss_moves FOR EACH ROW EXECUTE FUNCTION public.payables_rows_insert_only();--> statement-breakpoint
ALTER TABLE public.depot_transfer_loss_moves ENABLE ALWAYS TRIGGER depot_transfer_loss_moves_guard;--> statement-breakpoint
CREATE TRIGGER depot_transfer_loss_moves_no_truncate BEFORE TRUNCATE ON public.depot_transfer_loss_moves FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.depot_transfer_loss_moves ENABLE ALWAYS TRIGGER depot_transfer_loss_moves_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.depot_transfer_loss_moves', 'tenant-shared', 'inventory', '{}', 'transfer_loss_move (src/modules/inventory/transfers)', 'the branch that bears the loss from now on');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.depot_transfer_loss_moves', 'never');--> statement-breakpoint
CREATE TABLE "depot_transfer_disposals" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"witness_id" uuid NOT NULL,
	"packaging_destroyed" boolean NOT NULL,
	"handler_name" text,
	"handover_no" text,
	"command_key" text NOT NULL,
	"disposed_by" uuid NOT NULL,
	"disposed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "depot_transfer_disposals_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "depot_transfer_disposals_decision_key" UNIQUE("tenant_id","decision_id"),
	CONSTRAINT "depot_transfer_disposals_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "depot_transfer_disposals_check" CHECK ("witness_id" <> "disposed_by" and num_nonnulls("handler_name", "handover_no") in (0, 2) and ("handler_name" is null or length(btrim("handler_name")) between 2 and 120)
      and ("handover_no" is null or length(btrim("handover_no")) between 1 and 60) and "command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
ALTER TABLE "depot_transfer_disposals" ADD CONSTRAINT "depot_transfer_disposals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_disposals" ADD CONSTRAINT "depot_transfer_disposals_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_disposals" ADD CONSTRAINT "depot_transfer_disposals_transfer_fk" FOREIGN KEY ("tenant_id","transfer_id") REFERENCES "public"."depot_transfers"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_disposals" ADD CONSTRAINT "depot_transfer_disposals_decision_fk" FOREIGN KEY ("tenant_id","decision_id") REFERENCES "public"."depot_transfer_decisions"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_disposals" ADD CONSTRAINT "depot_transfer_disposals_witness_fk" FOREIGN KEY ("tenant_id","witness_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_disposals" ADD CONSTRAINT "depot_transfer_disposals_by_fk" FOREIGN KEY ("tenant_id","disposed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.depot_transfer_disposals ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER depot_transfer_disposals_guard BEFORE INSERT OR UPDATE OR DELETE ON public.depot_transfer_disposals FOR EACH ROW EXECUTE FUNCTION public.payables_rows_insert_only();--> statement-breakpoint
ALTER TABLE public.depot_transfer_disposals ENABLE ALWAYS TRIGGER depot_transfer_disposals_guard;--> statement-breakpoint
CREATE TRIGGER depot_transfer_disposals_no_truncate BEFORE TRUNCATE ON public.depot_transfer_disposals FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.depot_transfer_disposals ENABLE ALWAYS TRIGGER depot_transfer_disposals_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.depot_transfer_disposals', 'tenant-shared', 'inventory', '{}', 'transfer_damage_dispose (src/modules/inventory/transfers)', 'the receiving branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.depot_transfer_disposals', 'never');--> statement-breakpoint
CREATE TABLE "depot_transfer_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"shortage" text NOT NULL,
	"request_no" text NOT NULL,
	"requested_on" date NOT NULL,
	"pharmacist_name" text NOT NULL,
	"command_key" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_as" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "depot_transfer_requests_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "depot_transfer_requests_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "depot_transfer_requests_check" CHECK ("shortage" in ('urgent','outside_area','distributor_empty') and length(btrim("request_no")) between 1 and 60 and length(btrim("pharmacist_name")) between 3 and 120
      and "recorded_as" in ('pharmacist','purchasing') and "command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
ALTER TABLE "depot_transfer_requests" ADD CONSTRAINT "depot_transfer_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_requests" ADD CONSTRAINT "depot_transfer_requests_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_requests" ADD CONSTRAINT "depot_transfer_requests_transfer_fk" FOREIGN KEY ("tenant_id","transfer_id") REFERENCES "public"."depot_transfers"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_requests" ADD CONSTRAINT "depot_transfer_requests_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "depot_transfer_requests_transfer_idx" ON "depot_transfer_requests" USING btree ("tenant_id","transfer_id","recorded_at");--> statement-breakpoint
ALTER TABLE public.depot_transfer_requests ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER depot_transfer_requests_guard BEFORE INSERT OR UPDATE OR DELETE ON public.depot_transfer_requests FOR EACH ROW EXECUTE FUNCTION public.payables_rows_insert_only();--> statement-breakpoint
ALTER TABLE public.depot_transfer_requests ENABLE ALWAYS TRIGGER depot_transfer_requests_guard;--> statement-breakpoint
CREATE TRIGGER depot_transfer_requests_no_truncate BEFORE TRUNCATE ON public.depot_transfer_requests FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.depot_transfer_requests ENABLE ALWAYS TRIGGER depot_transfer_requests_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.depot_transfer_requests', 'tenant-shared', 'inventory', '{}', 'transfer_request_note (src/modules/inventory/transfers)', 'the branch that asked');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.depot_transfer_requests', 'never');--> statement-breakpoint
CREATE TABLE "depot_transfer_papers" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"media_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"content" "bytea" NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "depot_transfer_papers_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "depot_transfer_papers_subject_key" UNIQUE("tenant_id","subject_id"),
	CONSTRAINT "depot_transfer_papers_check" CHECK ("purpose" in ('parcel','request','release') and "sha256" = encode(sha256("content"), 'hex') and "size_bytes" between 1 and 5242880 and "size_bytes" = octet_length("content")
      and "media_type" in ('application/pdf','image/png','image/jpeg') and length("file_name") between 1 and 200 and "file_name" !~ '[/\\]')
);
--> statement-breakpoint
ALTER TABLE "depot_transfer_papers" ADD CONSTRAINT "depot_transfer_papers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_papers" ADD CONSTRAINT "depot_transfer_papers_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_papers" ADD CONSTRAINT "depot_transfer_papers_transfer_fk" FOREIGN KEY ("tenant_id","transfer_id") REFERENCES "public"."depot_transfers"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "depot_transfer_papers" ADD CONSTRAINT "depot_transfer_papers_by_fk" FOREIGN KEY ("tenant_id","uploaded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "depot_transfer_papers_transfer_idx" ON "depot_transfer_papers" USING btree ("tenant_id","transfer_id");--> statement-breakpoint
ALTER TABLE public.depot_transfer_papers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER depot_transfer_papers_guard BEFORE INSERT OR UPDATE OR DELETE ON public.depot_transfer_papers FOR EACH ROW EXECUTE FUNCTION public.payables_rows_insert_only();--> statement-breakpoint
ALTER TABLE public.depot_transfer_papers ENABLE ALWAYS TRIGGER depot_transfer_papers_guard;--> statement-breakpoint
CREATE TRIGGER depot_transfer_papers_no_truncate BEFORE TRUNCATE ON public.depot_transfer_papers FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.depot_transfer_papers ENABLE ALWAYS TRIGGER depot_transfer_papers_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.depot_transfer_papers', 'tenant-shared', 'inventory', '{}', 'transfer_paper_store (src/modules/inventory/transfers)', 'the branch that added it');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.depot_transfer_papers', 'never');--> statement-breakpoint
CREATE TABLE "stock_batch_release_papers" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"hold_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"media_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"content" "bytea" NOT NULL,
	"command_key" text NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "stock_batch_release_papers_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "stock_batch_release_papers_hold_key" UNIQUE("tenant_id","hold_id"),
	CONSTRAINT "stock_batch_release_papers_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "stock_batch_release_papers_check" CHECK ("command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "sha256" = encode(sha256("content"), 'hex') and "size_bytes" between 1 and 5242880 and "size_bytes" = octet_length("content")
      and "media_type" in ('application/pdf','image/png','image/jpeg') and length("file_name") between 1 and 200 and "file_name" !~ '[/\\]')
);
--> statement-breakpoint
ALTER TABLE "stock_batch_release_papers" ADD CONSTRAINT "stock_batch_release_papers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_batch_release_papers" ADD CONSTRAINT "stock_batch_release_papers_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_batch_release_papers" ADD CONSTRAINT "stock_batch_release_papers_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."stock_batches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_batch_release_papers" ADD CONSTRAINT "stock_batch_release_papers_hold_fk" FOREIGN KEY ("tenant_id","hold_id") REFERENCES "public"."stock_batch_holds"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_batch_release_papers" ADD CONSTRAINT "stock_batch_release_papers_by_fk" FOREIGN KEY ("tenant_id","uploaded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_batch_release_papers_batch_idx" ON "stock_batch_release_papers" USING btree ("tenant_id","batch_id");--> statement-breakpoint
ALTER TABLE public.stock_batch_release_papers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER stock_batch_release_papers_guard BEFORE INSERT OR UPDATE OR DELETE ON public.stock_batch_release_papers FOR EACH ROW EXECUTE FUNCTION public.payables_rows_insert_only();--> statement-breakpoint
ALTER TABLE public.stock_batch_release_papers ENABLE ALWAYS TRIGGER stock_batch_release_papers_guard;--> statement-breakpoint
CREATE TRIGGER stock_batch_release_papers_no_truncate BEFORE TRUNCATE ON public.stock_batch_release_papers FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_batch_release_papers ENABLE ALWAYS TRIGGER stock_batch_release_papers_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.stock_batch_release_papers', 'tenant-shared', 'inventory', '{}', 'stock_batch_release (src/modules/inventory/transfers)', 'the branch of the batch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_batch_release_papers', 'never');--> statement-breakpoint
-- ── Approvals and notices ──────────────────────────────────────────────────────────────────────────────────────
INSERT INTO public.approval_types (key, label, requester_roles, approver_roles, owner_self) VALUES
  ('transfer_loss', 'Kehilangan barang transfer', '{manager}', '{owner,manager}', false);--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('transfer_difference', 'Barang transfer kurang atau rusak, perlu keputusan', '{manager}', '{depot_transfer}', false),
  ('transfer_difference_special', 'Barang daftar khusus kurang atau rusak dalam transfer', '{owner,pharmacist}', '{depot_transfer}', false),
  ('transfer_difference_late', 'Selisih transfer belum diputuskan setelah batas waktu', '{owner}', '{depot_transfer}', false);--> statement-breakpoint

-- ── Helpers ────────────────────────────────────────────────────────────────────────────────────────────────────
-- The type of a photo or PDF, read from its bytes; the refusals of supplier_invoice_paper_add (0234).
CREATE FUNCTION public.stock_file_type(p jsonb, p_content bytea) RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_type text;
BEGIN
  IF p_content IS NULL OR octet_length(p_content) NOT BETWEEN 1 AND 5242880 OR p ->> 'sha256' IS DISTINCT FROM encode(sha256(p_content), 'hex')
     OR length(btrim(coalesce(p ->> 'file_name', ''))) NOT BETWEEN 1 AND 200 OR p ->> 'file_name' ~ '[/\\]' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: file' USING ERRCODE = '22023';
  END IF;
  v_type := CASE
    WHEN substring(p_content FROM 1 FOR 5) = '\x255044462d'::bytea THEN 'application/pdf'
    WHEN substring(p_content FROM 1 FOR 8) = '\x89504e470d0a1a0a'::bytea THEN 'image/png'
    WHEN substring(p_content FROM 1 FOR 3) = '\xffd8ff'::bytea THEN 'image/jpeg' END;
  IF v_type IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: file_type' USING ERRCODE = '22023';
  END IF;
  RETURN v_type;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.transfer_paper_store(p_tenant uuid, p_branch uuid, p_transfer uuid, p_purpose text, p_subject uuid, p jsonb, p_content bytea, p_by uuid) RETURNS void
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO public.depot_transfer_papers (tenant_id, branch_id, transfer_id, purpose, subject_id, file_name, media_type, size_bytes, sha256, content, uploaded_by)
  VALUES (p_tenant, p_branch, p_transfer, p_purpose, p_subject, btrim(p ->> 'file_name'), public.stock_file_type(p, p_content), octet_length(p_content), encode(sha256(p_content), 'hex'), p_content, p_by)
$$;--> statement-breakpoint
-- The part of a stock that p_qty units take with them: units with a known cost first, the last costed unit takes the rest of the value, so
-- the parts of one stock always add up to it. Whole rupiah.
CREATE FUNCTION public.stock_value_part(p_qty numeric, p_left numeric, p_value bigint, p_uncosted numeric, OUT value bigint, OUT uncosted numeric)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN x.take = 0 THEN 0 WHEN x.take = x.costed THEN p_value ELSE round(p_value::numeric * x.take / x.costed)::bigint END, p_qty - x.take
    FROM (SELECT p_left - p_uncosted AS costed, least(p_qty, p_left - p_uncosted) AS take) x
$$;--> statement-breakpoint
-- Monday to Friday. lazy: no table of public holidays; add one here when the clinic keeps it.
CREATE FUNCTION public.working_day_after(p_from date, p_days integer) RETURNS date LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT d::date FROM generate_series(p_from + 1, p_from + 7 * (p_days + 1), interval '1 day') d WHERE extract(isodow FROM d) < 6 ORDER BY d LIMIT 1 OFFSET p_days - 1
$$;--> statement-breakpoint
-- What of a difference nobody decided yet; a decision that waits for approval keeps its part.
CREATE FUNCTION public.transfer_difference_left(f public.depot_transfer_differences, OUT quantity numeric, OUT value bigint, OUT uncosted numeric)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT f.quantity - coalesce(sum(d.found_from + d.found_to + d.lost), 0), (f.value - coalesce(sum(d.found_from_value + d.found_to_value + d.lost_value), 0))::bigint,
         f.uncosted_qty - coalesce(sum(d.found_from_uncosted + d.found_to_uncosted + d.lost_uncosted), 0)
    FROM public.depot_transfer_decisions d WHERE d.tenant_id = f.tenant_id AND d.difference_id = f.id AND d.state IN ('posted','pending_approval')
$$;--> statement-breakpoint
-- Who bears a posted loss now: the sender until the owner moved it.
CREATE FUNCTION public.transfer_loss_bearer(p_tenant uuid, p_decision uuid) RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT m.bearer FROM public.depot_transfer_loss_moves m WHERE m.tenant_id = p_tenant AND m.decision_id = p_decision ORDER BY m.seq DESC LIMIT 1), 'from')
$$;--> statement-breakpoint

-- ── Value of an in leg ─────────────────────────────────────────────────────────────────────────────────────────
-- What an in leg brings: of its transfer, the out leg less the differences recorded for that line; of a decision, the part found there.
-- No row when the movement does not match what was recorded.
CREATE FUNCTION public.transfer_in_value(m public.stock_movements) RETURNS TABLE (value bigint, uncosted numeric, unit_cost numeric)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (-ov.value - coalesce(f.value, 0))::bigint, -ov.uncosted_qty - coalesce(f.uncosted, 0), ov.unit_cost
    FROM public.stock_movements o
    JOIN public.stock_batches bo ON bo.tenant_id = o.tenant_id AND bo.id = o.batch_id
    JOIN public.stock_batches bi ON bi.tenant_id = m.tenant_id AND bi.id = m.batch_id
    JOIN public.stock_movement_values ov ON ov.tenant_id = o.tenant_id AND ov.movement_id = o.id
    LEFT JOIN LATERAL (SELECT sum(x.quantity) AS quantity, sum(x.value) AS value, sum(x.uncosted_qty) AS uncosted
                         FROM public.depot_transfer_differences x JOIN public.depot_transfer_lines l ON l.tenant_id = x.tenant_id AND l.id = x.line_id
                        WHERE m.source_kind = 'depot_transfer' AND x.tenant_id = m.tenant_id AND x.transfer_id = m.source_id AND l.source_batch_id = o.batch_id) f ON true
   WHERE m.source_kind <> 'transfer_decision' AND o.tenant_id = m.tenant_id AND o.source_kind = m.source_kind AND o.source_id = m.source_id AND o.leg = 'out'
     AND o.kind = CASE WHEN m.kind = 'transfer_in' THEN 'transfer_out' ELSE m.kind END AND m.quantity = -o.quantity - coalesce(f.quantity, 0)
     AND bo.item_id = bi.item_id AND bo.batch_no = bi.batch_no AND bo.expiry = bi.expiry
  UNION ALL
  SELECT p.value, p.uncosted, CASE WHEN p.quantity > p.uncosted THEN round(p.value::numeric / (p.quantity - p.uncosted), 4) END
    FROM public.depot_transfer_decisions d
    JOIN public.depot_transfer_differences f ON f.tenant_id = d.tenant_id AND f.id = d.difference_id
    JOIN public.depot_transfer_lines l ON l.tenant_id = f.tenant_id AND l.id = f.line_id
    CROSS JOIN LATERAL (VALUES (l.source_batch_id, d.found_from, d.found_from_value, d.found_from_uncosted), (l.destination_batch_id, d.found_to, d.found_to_value, d.found_to_uncosted)) p(batch_id, quantity, value, uncosted)
   WHERE m.source_kind = 'transfer_decision' AND m.kind = 'transfer_in' AND d.tenant_id = m.tenant_id AND d.id = m.source_id AND d.state = 'posted'
     AND p.batch_id = m.batch_id AND p.quantity = m.quantity
$$;--> statement-breakpoint
-- stock_movements_value: the body of 0244; an in leg takes its value from transfer_in_value.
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
    SELECT * INTO mo FROM public.transfer_in_value(NEW);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'an in leg follows its valued out leg' USING ERRCODE = '42501';
    END IF;
    v_value := mo.value;
    v_unc := mo.uncosted;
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
         last_unit_cost = CASE WHEN v_qa > v_ua THEN round(v_va::numeric / (v_qa - v_ua), 4)
                               WHEN NEW.source_kind = 'receipt_correction' THEN public.stock_cost_before_receipt(NEW.id)
                               ELSE last_unit_cost END
   WHERE tenant_id = c.tenant_id AND id = c.id;
  RETURN NULL;
END
$$;--> statement-breakpoint
-- stock_movement_values_guard: the body of 0080; the same function proves the in leg.
CREATE OR REPLACE FUNCTION public.stock_movement_values_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  m public.stock_movements;
  c public.stock_costs;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'movement values are never changed or deleted' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM public.stock_movements x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.movement_id;
  IF NOT FOUND OR (m.branch_id, m.item_id, m.quantity, m.seq) IS DISTINCT FROM (NEW.branch_id, NEW.item_id, NEW.quantity, NEW.seq)
     OR EXISTS (SELECT 1 FROM public.stock_movements x WHERE x.tenant_id = NEW.tenant_id AND x.branch_id = NEW.branch_id AND x.item_id = NEW.item_id AND x.seq > NEW.seq) THEN
    RAISE EXCEPTION 'a value row values the newest movement of its item' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.stock_costs x WHERE x.tenant_id = NEW.tenant_id AND x.branch_id = NEW.branch_id AND x.item_id = NEW.item_id;
  IF NOT FOUND OR (c.quantity + NEW.quantity, c.value + NEW.value, c.uncosted_quantity + NEW.uncosted_qty)
                   IS DISTINCT FROM (NEW.quantity_after, NEW.value_after, NEW.uncosted_after) THEN
    RAISE EXCEPTION 'a value row continues its item''s cost' USING ERRCODE = '42501';
  END IF;
  IF m.leg = 'in' AND NOT EXISTS (SELECT 1 FROM public.transfer_in_value(m) x WHERE x.value = NEW.value AND x.uncosted = NEW.uncosted_qty) THEN
    RAISE EXCEPTION 'an in leg carries its out leg''s value' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- ── Receive ────────────────────────────────────────────────────────────────────────────────────────────────────
-- p_check NULL: everything arrived good (the command before 0247). Else {checked, temperature, reason, photo, lines: [{line_id, good, damaged}]}
-- with every line of the transfer once; what is neither good nor damaged is missing.
CREATE FUNCTION public.transfer_receive_do(p_tenant uuid, p_staff uuid, p_role text, p_branch uuid, p_transfer uuid, p_depot uuid, p_key text, p_check jsonb, p_photo bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t public.depot_transfers;
  d public.depots;
  l record;
  v_batch uuid;
  v_receipt uuid;
  v_short boolean := false;
  v_special boolean := false;
  v_lines jsonb := CASE WHEN p_check IS NULL THEN NULL ELSE p_check -> 'lines' END;
  v_value bigint;
  v_uncosted numeric;
  v_left numeric;
  v_missing numeric;
  v_part record;
BEGIN
  SELECT * INTO t FROM public.depot_transfers x WHERE x.tenant_id = p_tenant AND x.id = p_transfer FOR UPDATE;
  IF NOT FOUND OR t.kind <> 'inter' OR p_role = 'pharmacist' AND t.to_branch_id <> p_branch THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: transfer not found' USING ERRCODE = 'P0002';
  END IF;
  IF t.state <> 'sent' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: transfer %', t.state USING ERRCODE = '55000';
  END IF;
  SELECT * INTO d FROM public.depots x WHERE x.tenant_id = t.tenant_id AND x.branch_id = t.to_branch_id
     AND x.id = coalesce(p_depot, public.depot_default(t.tenant_id, t.to_branch_id));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: depot not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT d.active THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the depot is inactive' USING ERRCODE = '55000';
  END IF;
  IF p_check IS NOT NULL THEN
    IF jsonb_typeof(v_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(v_lines) > 200
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_lines) j WHERE coalesce(j ->> 'line_id', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
                     OR coalesce(j ->> 'good', '') !~ '^[0-9]{1,10}([.][0-9]{1,4})?$' OR coalesce(j ->> 'damaged', '') !~ '^[0-9]{1,10}([.][0-9]{1,4})?$') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: transfer_lines' USING ERRCODE = '22023';
    END IF;
    IF (SELECT array_agg(x.id ORDER BY x.id) FROM public.depot_transfer_lines x WHERE x.tenant_id = t.tenant_id AND x.transfer_id = t.id)
       IS DISTINCT FROM (SELECT array_agg((j ->> 'line_id')::uuid ORDER BY (j ->> 'line_id')::uuid) FROM jsonb_array_elements(v_lines) j) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: transfer_lines' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- Destination batches: found or opened at 0, then locked in id order (P2-2).
  FOR l IN SELECT x.*, sb.batch_no, sb.expiry FROM public.depot_transfer_lines x JOIN public.stock_batches sb ON sb.tenant_id = x.tenant_id AND sb.id = x.source_batch_id
            WHERE x.tenant_id = t.tenant_id AND x.transfer_id = t.id ORDER BY x.source_batch_id LOOP
    SELECT b.id INTO v_batch FROM public.stock_batches b
     WHERE b.tenant_id = t.tenant_id AND b.branch_id = t.to_branch_id AND b.item_id = l.item_id AND b.batch_no = l.batch_no AND b.expiry = l.expiry;
    IF v_batch IS NULL THEN
      INSERT INTO public.stock_batches (tenant_id, branch_id, item_id, batch_no, expiry, quantity) VALUES (t.tenant_id, t.to_branch_id, l.item_id, l.batch_no, l.expiry, 0)
      RETURNING id INTO v_batch;
    END IF;
    UPDATE public.depot_transfer_lines SET destination_batch_id = v_batch WHERE tenant_id = l.tenant_id AND id = l.id;
  END LOOP;
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = t.tenant_id
     AND b.id IN (SELECT y.id FROM public.depot_transfer_lines x CROSS JOIN LATERAL (VALUES (x.source_batch_id), (x.destination_batch_id)) y(id)
                   WHERE x.tenant_id = t.tenant_id AND x.transfer_id = t.id) ORDER BY b.id FOR UPDATE;
  -- 0190: held at the sender since it was sent.
  IF EXISTS (SELECT 1 FROM public.depot_transfer_lines x JOIN public.stock_batches b ON b.tenant_id = x.tenant_id AND b.id = x.source_batch_id
              WHERE x.tenant_id = t.tenant_id AND x.transfer_id = t.id AND b.state <> 'active') THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: source_held' USING ERRCODE = 'P0422';
  END IF;
  IF EXISTS (SELECT 1 FROM public.depot_transfer_lines x JOIN public.stock_batches b ON b.tenant_id = x.tenant_id AND b.id = x.destination_batch_id
              WHERE x.tenant_id = t.tenant_id AND x.transfer_id = t.id AND b.state = 'recalled') THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: recalled' USING ERRCODE = 'P0422';
  END IF;
  IF p_check IS NOT NULL THEN
    IF p_check -> 'checked' IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: labels_unchecked' USING ERRCODE = '22023';
    END IF;
    IF NULLIF(p_check ->> 'temperature', '') IS NOT NULL AND (p_check ->> 'temperature' !~ '^-?[0-9]{1,2}([.][0-9])?$' OR (p_check ->> 'temperature')::numeric NOT BETWEEN -80 AND 60) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: arrival_temperature' USING ERRCODE = '22023';
    END IF;
    IF NULLIF(p_check ->> 'temperature', '') IS NULL AND EXISTS (SELECT 1 FROM public.depot_transfer_lines x JOIN public.stock_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
                 WHERE x.tenant_id = t.tenant_id AND x.transfer_id = t.id AND i.storage = 'dingin') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: arrival_temperature' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM public.depot_transfer_lines x JOIN jsonb_array_elements(v_lines) j ON (j ->> 'line_id')::uuid = x.id
                WHERE x.tenant_id = t.tenant_id AND x.transfer_id = t.id AND (j ->> 'good')::numeric + (j ->> 'damaged')::numeric > x.quantity) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: more_than_sent' USING ERRCODE = '22023';
    END IF;
    v_short := EXISTS (SELECT 1 FROM public.depot_transfer_lines x JOIN jsonb_array_elements(v_lines) j ON (j ->> 'line_id')::uuid = x.id
                        WHERE x.tenant_id = t.tenant_id AND x.transfer_id = t.id AND (j ->> 'good')::numeric < x.quantity);
    IF v_short AND length(btrim(coalesce(p_check ->> 'reason', ''))) NOT BETWEEN 3 AND 500 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: difference_reason' USING ERRCODE = '22023';
    END IF;
    IF v_short AND p_photo IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: difference_photo' USING ERRCODE = '22023';
    END IF;
  END IF;
  BEGIN
    INSERT INTO public.depot_transfer_receipts (tenant_id, branch_id, transfer_id, labels_checked, temperature, reason, due_on, command_key, received_by, received_as)
    VALUES (t.tenant_id, t.to_branch_id, t.id, p_check IS NOT NULL, NULLIF(p_check ->> 'temperature', '')::numeric, CASE WHEN v_short THEN btrim(p_check ->> 'reason') END,
            CASE WHEN v_short THEN public.working_day_after(public.stock_local_date(t.tenant_id, t.from_branch_id, clock_timestamp()), 3) END,
            CASE WHEN p_check IS NOT NULL THEN p_key END, p_staff, p_role) RETURNING id INTO v_receipt;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a receipt with this key exists' USING ERRCODE = '23505';
  END;
  IF p_photo IS NOT NULL THEN
    PERFORM public.transfer_paper_store(t.tenant_id, t.to_branch_id, t.id, 'parcel', v_receipt, p_check -> 'photo', p_photo, p_staff);
  END IF;
  FOR l IN SELECT x.*, coalesce((j ->> 'good')::numeric, x.quantity) AS good, coalesce((j ->> 'damaged')::numeric, 0) AS damaged, -mv.value AS out_value, -mv.uncosted_qty AS out_uncosted,
                  public.pharmacy_special(x.tenant_id, i.catalog_item_id) AS special
             FROM public.depot_transfer_lines x JOIN public.stock_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
             JOIN public.stock_movements o ON o.tenant_id = x.tenant_id AND o.source_kind = 'depot_transfer' AND o.source_id = x.transfer_id AND o.batch_id = x.source_batch_id AND o.leg = 'out'
             JOIN public.stock_movement_values mv ON mv.tenant_id = o.tenant_id AND mv.movement_id = o.id
             LEFT JOIN jsonb_array_elements(v_lines) j ON (j ->> 'line_id')::uuid = x.id
            WHERE x.tenant_id = t.tenant_id AND x.transfer_id = t.id ORDER BY x.destination_batch_id LOOP
    -- the good units take their value first, then the damaged ones, then the missing ones
    SELECT * INTO v_part FROM public.stock_value_part(l.good, l.quantity, l.out_value, l.out_uncosted);
    v_left := l.quantity - l.good;
    v_value := l.out_value - v_part.value;
    v_uncosted := l.out_uncosted - v_part.uncosted;
    v_missing := l.quantity - l.good - l.damaged;
    IF l.damaged > 0 THEN
      SELECT * INTO v_part FROM public.stock_value_part(l.damaged, v_left, v_value, v_uncosted);
      INSERT INTO public.depot_transfer_differences (tenant_id, branch_id, transfer_id, line_id, kind, quantity, value, uncosted_qty, special)
      VALUES (t.tenant_id, t.from_branch_id, t.id, l.id, 'damaged', l.damaged, v_part.value, v_part.uncosted, l.special);
      v_value := v_value - v_part.value;
      v_uncosted := v_uncosted - v_part.uncosted;
    END IF;
    IF v_missing > 0 THEN
      INSERT INTO public.depot_transfer_differences (tenant_id, branch_id, transfer_id, line_id, kind, quantity, value, uncosted_qty, special)
      VALUES (t.tenant_id, t.from_branch_id, t.id, l.id, 'missing', v_missing, v_value, v_uncosted, l.special);
    END IF;
    v_special := v_special OR l.special AND l.good < l.quantity;
    IF l.good > 0 THEN
      PERFORM public.stock_move_depot(t.tenant_id, l.destination_batch_id, d.id, 'transfer_in', l.good, NULL, 'depot_transfer', t.id, p_staff, p_role, 'in');
    END IF;
  END LOOP;
  UPDATE public.depot_transfers SET state = 'received', to_depot_id = d.id, closed_by = p_staff, closed_as = p_role, closed_at = clock_timestamp()
   WHERE tenant_id = t.tenant_id AND id = t.id;
  PERFORM public.audit_append('settings_change', 'depot_transfer', t.id, 'success', CASE WHEN v_short THEN 'stock_transfer_received_short' ELSE 'stock_transfer_received' END);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (t.to_branch_id, 'StockTransferred', 'depot_transfer', t.id, jsonb_build_object('transfer_id', t.id, 'kind', 'inter', 'state', 'received'));
  IF v_short THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id) VALUES (t.tenant_id, 'transfer_difference', 'manager', t.from_branch_id, 'depot_transfer', t.id);
  END IF;
  IF v_special THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
    SELECT t.tenant_id, 'transfer_difference_special', r, t.from_branch_id, 'depot_transfer', t.id FROM unnest(ARRAY['owner','pharmacist']) r;
  END IF;
  RETURN jsonb_build_object('receipt_id', v_receipt, 'short', v_short);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.branch_transfer_receive(p_transfer uuid, p_depot uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  -- 0247: everything arrived good, without the label check; the screen uses branch_transfer_receive_checked
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', NULL);
BEGIN
  PERFORM public.transfer_receive_do(a.tenant_id, a.staff_id, a.role, a.branch_id, p_transfer, p_depot, NULL, NULL, NULL);
END
$$;--> statement-breakpoint
CREATE FUNCTION public.branch_transfer_receive_checked(p_key text, p_transfer uuid, p jsonb, p_photo bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', NULL);
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: transfer' USING ERRCODE = '22023';
  END IF;
  RETURN public.transfer_receive_do(a.tenant_id, a.staff_id, a.role, a.branch_id, p_transfer, NULLIF(p ->> 'depot_id', '')::uuid, p_key, p, p_photo);
END
$$;--> statement-breakpoint

-- ── Decide a difference ────────────────────────────────────────────────────────────────────────────────────────
-- The stock of a posted decision: what was found goes back into the batch it was sent from, or into the batch it was sent to. A batch that is
-- held stays held; goods never enter the receiver while the sender holds the batch (0190).
CREATE FUNCTION public.transfer_decision_post(d public.depot_transfer_decisions, p_by uuid, p_as text) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t public.depot_transfers;
  l public.depot_transfer_lines;
BEGIN
  SELECT * INTO t FROM public.depot_transfers x WHERE x.tenant_id = d.tenant_id AND x.id = d.transfer_id;
  SELECT x.* INTO l FROM public.depot_transfer_lines x JOIN public.depot_transfer_differences f ON f.tenant_id = x.tenant_id AND f.line_id = x.id WHERE f.tenant_id = d.tenant_id AND f.id = d.difference_id;
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id AND b.id IN (l.source_batch_id, l.destination_batch_id) ORDER BY b.id FOR UPDATE;
  IF d.found_to > 0 THEN
    IF EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id AND b.id = l.source_batch_id AND b.state <> 'active') THEN
      RAISE EXCEPTION 'ERR_STOCK_UNFIT: found_source_held' USING ERRCODE = 'P0422';
    END IF;
    IF EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id AND b.id = l.destination_batch_id AND b.state = 'recalled') THEN
      RAISE EXCEPTION 'ERR_STOCK_UNFIT: recalled' USING ERRCODE = 'P0422';
    END IF;
    PERFORM public.stock_move_depot(d.tenant_id, l.destination_batch_id, t.to_depot_id, 'transfer_in', d.found_to,
      CASE d.kind WHEN 'release' THEN 'Barang transfer ternyata baik' ELSE 'Barang transfer ditemukan' END, 'transfer_decision', d.id, p_by, p_as, 'in');
  END IF;
  IF d.found_from > 0 THEN
    PERFORM public.stock_move_depot(d.tenant_id, l.source_batch_id, t.from_depot_id, 'transfer_in', d.found_from, 'Barang transfer ditemukan', 'transfer_decision', d.id, p_by, p_as, 'in');
  END IF;
  PERFORM public.audit_append('settings_change', 'depot_transfer', t.id, 'success', CASE WHEN d.lost > 0 THEN 'stock_transfer_loss' ELSE 'stock_transfer_found' END);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (t.from_branch_id, 'StockTransferred', 'depot_transfer', t.id, jsonb_build_object('transfer_id', t.id, 'kind', 'inter', 'state', 'decided', 'decision_id', d.id));
END
$$;--> statement-breakpoint
-- What the three parts of a decision are worth, taken from what is still open in this order: found at the sender, found at the receiver, lost.
CREATE FUNCTION public.transfer_decision_values(f public.depot_transfer_differences, p_from numeric, p_to numeric, p_lost numeric, OUT from_value bigint, OUT from_uncosted numeric,
                                                OUT to_value bigint, OUT to_uncosted numeric, OUT lost_value bigint, OUT lost_uncosted numeric)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.value, x.uncosted, y.value, y.uncosted, z.value, z.uncosted
    FROM public.transfer_difference_left(f) o
    CROSS JOIN LATERAL public.stock_value_part(p_from, o.quantity, o.value, o.uncosted) x
    CROSS JOIN LATERAL public.stock_value_part(p_to, o.quantity - p_from, o.value - x.value, o.uncosted - x.uncosted) y
    CROSS JOIN LATERAL public.stock_value_part(p_lost, o.quantity - p_from - p_to, o.value - x.value - y.value, o.uncosted - x.uncosted - y.uncosted) z
$$;--> statement-breakpoint
-- Records one decision on a part of a difference (internal). The caller holds the transfer's lock.
CREATE FUNCTION public.transfer_decision_add(f public.depot_transfer_differences, p_id uuid, p_kind text, p_from numeric, p_to numeric, p_lost numeric, p_reason text, p_level text,
                                             p_approval uuid, p_key text, p_by uuid, p_as text) RETURNS public.depot_transfer_decisions
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x record;
  d public.depot_transfer_decisions;
BEGIN
  SELECT * INTO x FROM public.transfer_decision_values(f, p_from, p_to, p_lost);
  INSERT INTO public.depot_transfer_decisions (id, tenant_id, branch_id, transfer_id, difference_id, kind, found_from, found_from_value, found_from_uncosted, found_to, found_to_value, found_to_uncosted,
      lost, lost_value, lost_uncosted, reason, level, state, approval_id, command_key, decided_by, decided_as, closed_at)
  VALUES (p_id, f.tenant_id, f.branch_id, f.transfer_id, f.id, p_kind, p_from, x.from_value, x.from_uncosted, p_to, x.to_value, x.to_uncosted, p_lost, x.lost_value, x.lost_uncosted, btrim(p_reason), p_level,
      CASE WHEN p_approval IS NULL THEN 'posted' ELSE 'pending_approval' END, p_approval, p_key, p_by, p_as, CASE WHEN p_approval IS NULL THEN clock_timestamp() END) RETURNING * INTO d;
  RETURN d;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a decision with this key exists' USING ERRCODE = '23505';
END
$$;--> statement-breakpoint
-- The quantities of one decision as text: whole or up to 4 decimals, never negative, together more than 0 and at most what is still open.
CREATE FUNCTION public.transfer_part_qty(p text) RETURNS numeric LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF coalesce(NULLIF(p, ''), '0') !~ '^[0-9]{1,10}([.][0-9]{1,4})?$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: quantity' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce(NULLIF(p, ''), '0')::numeric;
END
$$;--> statement-breakpoint
-- p {found_from, found_to, lost, reason}. The manager of the sending branch or the owner, never who sent or received. The level counts the
-- whole transfer: what is lost, what waits and what is still open, less what was found, so a loss cannot be cut into small ones.
CREATE FUNCTION public.transfer_difference_decide(p_key text, p_difference uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['manager','owner'], 'operations', NULL);
  f public.depot_transfer_differences;
  t public.depot_transfers;
  d public.depot_transfer_decisions;
  s jsonb := public.setting_value_at('SET-43', NULL, clock_timestamp());
  o record;
  x record;
  v_from numeric := public.transfer_part_qty(p ->> 'found_from');
  v_to numeric := public.transfer_part_qty(p ->> 'found_to');
  v_lost numeric := public.transfer_part_qty(p ->> 'lost');
  v_event bigint;
  v_uncosted numeric;
  v_level text := 'none';
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
BEGIN
  SELECT * INTO f FROM public.depot_transfer_differences y WHERE y.tenant_id = a.tenant_id AND y.id = p_difference;
  IF NOT FOUND OR a.role = 'manager' AND f.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: difference not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision_reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO t FROM public.depot_transfers y WHERE y.tenant_id = f.tenant_id AND y.id = f.transfer_id FOR UPDATE; -- one decision of a transfer at a time
  IF a.staff_id IN (t.created_by, t.closed_by) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: transfer_involved' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.depot_transfer_decisions y WHERE y.tenant_id = f.tenant_id AND y.difference_id = f.id AND y.state = 'pending_approval') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: decision_waiting' USING ERRCODE = '55000';
  END IF;
  IF f.kind = 'damaged' AND v_from + v_to > 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: damaged_not_found' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO o FROM public.transfer_difference_left(f);
  IF v_from + v_to + v_lost = 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision_empty' USING ERRCODE = '22023';
  END IF;
  IF v_from + v_to + v_lost > o.quantity THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: more_than_open' USING ERRCODE = '55000';
  END IF;
  IF v_lost > 0 THEN
    SELECT * INTO x FROM public.transfer_decision_values(f, v_from, v_to, v_lost);
    SELECT sum(y.value - coalesce(g.value, 0)) - x.from_value - x.to_value, sum(y.uncosted_qty - coalesce(g.uncosted, 0)) - x.from_uncosted - x.to_uncosted INTO v_event, v_uncosted
      FROM public.depot_transfer_differences y
      LEFT JOIN LATERAL (SELECT sum(z.found_from_value + z.found_to_value) AS value, sum(z.found_from_uncosted + z.found_to_uncosted) AS uncosted
                           FROM public.depot_transfer_decisions z WHERE z.tenant_id = y.tenant_id AND z.difference_id = y.id AND z.state = 'posted') g ON true
     WHERE y.tenant_id = f.tenant_id AND y.transfer_id = f.transfer_id;
    v_level := CASE WHEN f.special OR v_event >= (s ->> 'musnah_owner')::bigint THEN 'owner'
                    -- units without a known cost are never "below the limit" (as stock_dispose, 0147)
                    WHEN v_uncosted > 0 OR v_event >= (s ->> 'musnah_kedua_kejadian')::bigint THEN 'second' ELSE 'none' END;
  END IF;
  IF v_level <> 'none' AND a.role <> 'owner' THEN
    v_approval := public.approval_request('transfer_loss', 'transfer_decision', v_id, btrim(p ->> 'reason'), f.branch_id, x.lost_value);
  END IF;
  d := public.transfer_decision_add(f, v_id, 'decide', v_from, v_to, v_lost, p ->> 'reason', v_level, v_approval, p_key, a.staff_id, a.role);
  IF v_approval IS NULL THEN
    PERFORM public.transfer_decision_post(d, a.staff_id, a.role);
  ELSE
    PERFORM public.audit_append('settings_change', 'depot_transfer', t.id, 'success', 'stock_transfer_loss_asked');
  END IF;
  RETURN jsonb_build_object('id', d.id, 'state', d.state, 'level', d.level);
END
$$;--> statement-breakpoint
-- The decision of a `transfer_loss` approval (as stock_disposal_sync): never by who sent or received; from the owner's limit only the owner.
CREATE FUNCTION public.transfer_loss_sync() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  d public.depot_transfer_decisions;
BEGIN
  IF NEW.type <> 'transfer_loss' OR NEW.subject_kind <> 'transfer_decision' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO d FROM public.depot_transfer_decisions x WHERE x.tenant_id = NEW.tenant_id AND x.approval_id = NEW.id AND x.state = 'pending_approval' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF NEW.state = 'approved' THEN
    IF d.level = 'owner' AND NEW.decided_as <> 'owner' THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: the owner approves this loss' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM public.depot_transfers t WHERE t.tenant_id = d.tenant_id AND t.id = d.transfer_id AND NEW.decided_by IN (t.created_by, t.closed_by)) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: transfer_involved' USING ERRCODE = '42501';
    END IF;
    UPDATE public.depot_transfer_decisions SET state = 'posted', closed_at = clock_timestamp() WHERE tenant_id = d.tenant_id AND id = d.id RETURNING * INTO d;
    PERFORM public.transfer_decision_post(d, NEW.decided_by, NEW.decided_as);
  ELSIF NEW.state IN ('rejected','cancelled') THEN
    UPDATE public.depot_transfer_decisions SET state = NEW.state, closed_at = clock_timestamp() WHERE tenant_id = d.tenant_id AND id = d.id;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE TRIGGER approvals_transfer_loss_sync AFTER UPDATE OF state ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.transfer_loss_sync();--> statement-breakpoint
-- Whether the reader may approve this loss: not who sent or received the goods; a manager not from the owner's limit.
CREATE FUNCTION public.approval_decides_transfer_loss(p_approval uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT (d.level <> 'owner' OR public.app_acting_role() = 'owner') AND public.app_staff_id() NOT IN (t.created_by, t.closed_by)
                     FROM public.approvals ap JOIN public.depot_transfer_decisions d ON d.tenant_id = ap.tenant_id AND d.approval_id = ap.id
                     JOIN public.depot_transfers t ON t.tenant_id = d.tenant_id AND t.id = d.transfer_id
                    WHERE ap.tenant_id = public.app_tenant_id() AND ap.id = p_approval AND ap.type = 'transfer_loss'), false)
$$;--> statement-breakpoint

-- ── Damaged goods at the receiver, and who bears a loss ────────────────────────────────────────────────────────
-- STOCK-14: the pharmacist of the receiving branch proves damaged units are good: a reason and a file. They enter the stock there.
CREATE FUNCTION public.transfer_damage_release(p_key text, p_difference uuid, p jsonb, p_content bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
  f public.depot_transfer_differences;
  d public.depot_transfer_decisions;
  v_qty numeric := public.transfer_part_qty(p ->> 'quantity');
BEGIN
  SELECT x.* INTO f FROM public.depot_transfer_differences x JOIN public.depot_transfers t ON t.tenant_id = x.tenant_id AND t.id = x.transfer_id
   WHERE x.tenant_id = a.tenant_id AND x.id = p_difference AND x.kind = 'damaged' AND t.to_branch_id = a.branch_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: difference not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision_reason' USING ERRCODE = '22023';
  END IF;
  IF p_content IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: release_evidence' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.depot_transfers t WHERE t.tenant_id = f.tenant_id AND t.id = f.transfer_id FOR UPDATE;
  IF v_qty = 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision_empty' USING ERRCODE = '22023';
  END IF;
  IF v_qty > (SELECT o.quantity FROM public.transfer_difference_left(f) o) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: more_than_open' USING ERRCODE = '55000';
  END IF;
  d := public.transfer_decision_add(f, public.uuid_generate_v7(), 'release', 0, v_qty, 0, p ->> 'reason', 'none', NULL, p_key, a.staff_id, a.role);
  PERFORM public.transfer_paper_store(a.tenant_id, a.branch_id, f.transfer_id, 'release', d.id, p -> 'file', p_content, a.staff_id);
  PERFORM public.transfer_decision_post(d, a.staff_id, a.role);
  RETURN d.id;
END
$$;--> statement-breakpoint
-- Damaged goods whose loss is decided are destroyed where they are, by the pharmacist with a witness. No stock and no journal: the units never
-- entered this branch and their loss is already booked.
CREATE FUNCTION public.transfer_damage_dispose(p_key text, p_decision uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
  d public.depot_transfer_decisions;
  v_witness uuid;
  v_id uuid;
BEGIN
  SELECT x.* INTO d FROM public.depot_transfer_decisions x JOIN public.depot_transfer_differences f ON f.tenant_id = x.tenant_id AND f.id = x.difference_id
    JOIN public.depot_transfers t ON t.tenant_id = x.tenant_id AND t.id = x.transfer_id
   WHERE x.tenant_id = a.tenant_id AND x.id = p_decision AND x.state = 'posted' AND x.lost > 0 AND f.kind = 'damaged' AND t.to_branch_id = a.branch_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: decision not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR coalesce(p ->> 'witness_id', '') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: witness' USING ERRCODE = '22023';
  END IF;
  v_witness := (p ->> 'witness_id')::uuid;
  IF v_witness = a.staff_id OR NOT public.stock_witness_ok(a.tenant_id, a.branch_id, v_witness) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: witness' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.depot_transfer_disposals (tenant_id, branch_id, transfer_id, decision_id, witness_id, packaging_destroyed, handler_name, handover_no, command_key, disposed_by)
    VALUES (a.tenant_id, a.branch_id, d.transfer_id, d.id, v_witness, p -> 'packaging_destroyed' IS NOT DISTINCT FROM 'true'::jsonb, NULLIF(btrim(p ->> 'handler'), ''), NULLIF(btrim(p ->> 'handover_no'), ''), p_key, a.staff_id)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_disposed' USING ERRCODE = '55000';
            WHEN check_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: handover' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'depot_transfer', d.transfer_id, 'success', 'stock_transfer_damage_disposed');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- Active staff of the branch, or the owner or admin pusat (the rule of stock_dispose, 0147).
CREATE FUNCTION public.stock_witness_ok(p_tenant uuid, p_branch uuid, p_staff uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
    WHERE s.tenant_id = p_tenant AND s.id = p_staff AND m.effective_from <= now() AND (m.effective_to IS NULL OR m.effective_to > now())
      AND (EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = p_branch)
           OR EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role IN ('owner','admin_pusat'))))
$$;--> statement-breakpoint
-- The owner moves a posted loss to the other branch, and back; each move is a new row and a new journal. p_bearer: who bears it from now on.
CREATE FUNCTION public.transfer_loss_move(p_key text, p_decision uuid, p_bearer text, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['owner'], 'operations', NULL);
  d public.depot_transfer_decisions;
  t public.depot_transfers;
  v_id uuid;
BEGIN
  SELECT * INTO d FROM public.depot_transfer_decisions x WHERE x.tenant_id = a.tenant_id AND x.id = p_decision AND x.state = 'posted' AND x.lost > 0;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: decision not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_bearer IS NULL OR p_bearer NOT IN ('from','to') OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision_reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO t FROM public.depot_transfers x WHERE x.tenant_id = d.tenant_id AND x.id = d.transfer_id FOR UPDATE;
  IF public.transfer_loss_bearer(d.tenant_id, d.id) = p_bearer THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: loss_already_there' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.depot_transfer_loss_moves (tenant_id, branch_id, transfer_id, decision_id, seq, bearer, amount, reason, command_key, moved_by)
    VALUES (d.tenant_id, CASE p_bearer WHEN 'to' THEN t.to_branch_id ELSE t.from_branch_id END, t.id, d.id,
            (SELECT count(*) + 1 FROM public.depot_transfer_loss_moves m WHERE m.tenant_id = d.tenant_id AND m.decision_id = d.id), p_bearer, d.lost_value, btrim(p_reason), p_key, a.staff_id)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a move with this key exists' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'depot_transfer', t.id, 'success', 'stock_transfer_loss_moved');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (t.from_branch_id, 'StockTransferred', 'depot_transfer', t.id, jsonb_build_object('transfer_id', t.id, 'kind', 'inter', 'state', 'loss_moved', 'move_id', v_id));
  RETURN v_id;
END
$$;--> statement-breakpoint

-- ── The written request (STOCK-17: a warning, never a block) ───────────────────────────────────────────────────
CREATE FUNCTION public.transfer_request_note(p_key text, p_transfer uuid, p jsonb, p_content bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', NULL);
  t public.depot_transfers;
  v_id uuid;
BEGIN
  SELECT * INTO t FROM public.depot_transfers x WHERE x.tenant_id = a.tenant_id AND x.id = p_transfer AND x.kind = 'inter';
  IF NOT FOUND OR a.role = 'pharmacist' AND a.branch_id NOT IN (t.from_branch_id, t.to_branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: transfer not found' USING ERRCODE = 'P0002';
  END IF;
  IF t.state = 'cancelled' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: transfer cancelled' USING ERRCODE = '55000';
  END IF;
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR coalesce(p ->> 'shortage', '') NOT IN ('urgent','outside_area','distributor_empty')
     OR length(btrim(coalesce(p ->> 'request_no', ''))) NOT BETWEEN 1 AND 60 OR length(btrim(coalesce(p ->> 'pharmacist_name', ''))) NOT BETWEEN 3 AND 120
     OR coalesce(p ->> 'requested_on', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR NOT pg_input_is_valid(p ->> 'requested_on', 'date') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: transfer_request' USING ERRCODE = '22023';
  END IF;
  IF (p ->> 'requested_on')::date NOT BETWEEN public.stock_local_date(t.tenant_id, t.to_branch_id, clock_timestamp()) - 366 AND public.stock_local_date(t.tenant_id, t.to_branch_id, clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: transfer_request_date' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.depot_transfer_requests (tenant_id, branch_id, transfer_id, shortage, request_no, requested_on, pharmacist_name, command_key, recorded_by, recorded_as)
    VALUES (t.tenant_id, t.to_branch_id, t.id, p ->> 'shortage', btrim(p ->> 'request_no'), (p ->> 'requested_on')::date, btrim(p ->> 'pharmacist_name'), p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a request with this key exists' USING ERRCODE = '23505';
  END;
  IF p_content IS NOT NULL THEN
    PERFORM public.transfer_paper_store(t.tenant_id, t.to_branch_id, t.id, 'request', v_id, p -> 'file', p_content, a.staff_id);
  END IF;
  PERFORM public.audit_append('settings_change', 'depot_transfer', t.id, 'success', 'stock_transfer_request_noted');
  RETURN v_id;
END
$$;--> statement-breakpoint

-- ── Release of a held batch (STOCK-14) ─────────────────────────────────────────────────────────────────────────
-- The body of stock_batch_hold (0082) as an internal step; p_evidence: the caller brings the file a release needs.
CREATE FUNCTION public.stock_batch_state_set(p_tenant uuid, p_staff uuid, p_role text, p_branch uuid, p_batch uuid, p_state text, p_reason text, p_evidence boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b public.stock_batches;
  v_hold uuid;
BEGIN
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = p_tenant AND x.id = p_batch FOR UPDATE;
  IF NOT FOUND OR b.branch_id <> p_branch THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_state IS NULL OR p_state NOT IN ('quarantined','temperature_excursion','recalled','active') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: state or reason' USING ERRCODE = '22023';
  END IF;
  IF b.state = 'recalled' OR b.state = p_state OR b.state <> 'active' AND p_state NOT IN ('active','recalled') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: batch already %', b.state USING ERRCODE = '55000';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: state or reason' USING ERRCODE = '22023';
  END IF;
  IF p_state = 'active' AND NOT p_evidence THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: release_evidence' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.stock_batch_holds (tenant_id, branch_id, batch_id, from_state, to_state, reason, by, "as")
  VALUES (b.tenant_id, b.branch_id, b.id, b.state, p_state, btrim(p_reason), p_staff, p_role) RETURNING id INTO v_hold;
  UPDATE public.stock_batches
     SET state = p_state,
         hold_reason = CASE WHEN p_state = 'active' THEN NULL ELSE btrim(p_reason) END,
         held_by = CASE WHEN p_state = 'active' THEN NULL ELSE p_staff END,
         held_at = CASE WHEN p_state = 'active' THEN NULL ELSE clock_timestamp() END
   WHERE tenant_id = b.tenant_id AND id = b.id;
  PERFORM public.audit_append('settings_change', 'stock_batch', b.id, 'success', 'stock_batch_' || p_state);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (b.branch_id, 'StockBatchHeld', 'stock_batch', b.id, jsonb_build_object('batch_id', b.id, 'state', p_state));
  RETURN v_hold;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_batch_hold(p_batch uuid, p_state text, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
BEGIN
  PERFORM public.stock_batch_state_set(a.tenant_id, a.staff_id, a.role, a.branch_id, p_batch, p_state, p_reason, false);
END
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_batch_release(p_key text, p_batch uuid, p_reason text, p_file jsonb, p_content bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
  v_hold uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: key' USING ERRCODE = '22023';
  END IF;
  v_hold := public.stock_batch_state_set(a.tenant_id, a.staff_id, a.role, a.branch_id, p_batch, 'active', p_reason, p_content IS NOT NULL);
  BEGIN
    INSERT INTO public.stock_batch_release_papers (tenant_id, branch_id, batch_id, hold_id, file_name, media_type, size_bytes, sha256, content, command_key, uploaded_by)
    VALUES (a.tenant_id, a.branch_id, p_batch, v_hold, btrim(p_file ->> 'file_name'), public.stock_file_type(p_file, p_content), octet_length(p_content), encode(sha256(p_content), 'hex'), p_content, p_key, a.staff_id);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a release with this key exists' USING ERRCODE = '23505';
  END;
  RETURN v_hold;
END
$$;--> statement-breakpoint

-- ── Ledger ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- The body of 0123 with three more states. A send books the whole value at the receiving branch. 'received': what did not arrive good goes back
-- to the sender. 'decided': found at the receiver, over to it again; lost, waste expense of the sender; found at the sender, nothing. 'loss_moved':
-- the expense goes to the branch that bears it now. Each posts once from its own rows. The account is provisional (accountant).
CREATE OR REPLACE FUNCTION public.ledger_rule_stock_transferred(p_tenant uuid, p_transfer uuid, p_state text, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t public.depot_transfers;
  d public.depot_transfer_decisions;
  m public.depot_transfer_loss_moves;
  v_payload jsonb;
  v bigint;
  v_at timestamptz;
  v_id uuid;
BEGIN
  SELECT * INTO t FROM public.depot_transfers x WHERE x.tenant_id = p_tenant AND x.id = p_transfer;
  IF t.id IS NULL OR t.kind <> 'inter' OR p_state NOT IN ('sent','cancelled','received','decided','loss_moved') THEN
    RETURN NULL;
  END IF;
  IF p_state = 'received' THEN
    SELECT coalesce(sum(f.value), 0) INTO v FROM public.depot_transfer_differences f WHERE f.tenant_id = p_tenant AND f.transfer_id = t.id;
    RETURN public.ledger_post(p_tenant, 'auto', 'stock_transfer_short:' || t.id, 'StockTransferred', 'depot_transfer', t.id, p_event, public.tax_local_date(p_tenant, t.closed_at, t.from_branch_id),
      jsonb_build_array(public.jl('inventory', t.from_branch_id, v, 0), public.jl('inventory', t.to_branch_id, 0, v)), 'Selisih transfer kembali ke pengirim', NULL, NULL);
  END IF;
  IF p_state IN ('decided','loss_moved') THEN
    SELECT e.payload INTO v_payload FROM public.domain_events e WHERE e.tenant_id = p_tenant AND e.id = p_event;
  END IF;
  IF p_state = 'decided' THEN
    SELECT * INTO d FROM public.depot_transfer_decisions x WHERE x.tenant_id = p_tenant AND x.id = (v_payload ->> 'decision_id')::uuid AND x.transfer_id = t.id AND x.state = 'posted';
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    RETURN public.ledger_post(p_tenant, 'auto', 'stock_transfer_decided:' || d.id, 'StockTransferred', 'transfer_decision', d.id, p_event, public.tax_local_date(p_tenant, d.closed_at, t.from_branch_id),
      jsonb_build_array(public.jl('inventory', t.to_branch_id, d.found_to_value, 0), public.jl('waste_expense', t.from_branch_id, d.lost_value, 0),
        public.jl('inventory', t.from_branch_id, 0, d.found_to_value + d.lost_value)), 'Keputusan selisih transfer', NULL, NULL);
  END IF;
  IF p_state = 'loss_moved' THEN
    SELECT * INTO m FROM public.depot_transfer_loss_moves x WHERE x.tenant_id = p_tenant AND x.id = (v_payload ->> 'move_id')::uuid AND x.transfer_id = t.id;
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    RETURN public.ledger_post(p_tenant, 'auto', 'stock_transfer_loss_moved:' || m.id, 'StockTransferred', 'transfer_loss_move', m.id, p_event, public.tax_local_date(p_tenant, m.moved_at, t.from_branch_id),
      jsonb_build_array(public.jl('waste_expense', m.branch_id, m.amount, 0),
        public.jl('waste_expense', CASE m.bearer WHEN 'to' THEN t.from_branch_id ELSE t.to_branch_id END, 0, m.amount)), 'Beban kerugian transfer dipindahkan', NULL, NULL);
  END IF;
  SELECT -sum(mv.value), min(x.created_at) INTO v, v_at FROM public.stock_movements x JOIN public.stock_movement_values mv ON mv.tenant_id = x.tenant_id AND mv.movement_id = x.id
   WHERE x.tenant_id = p_tenant AND x.source_kind = 'depot_transfer' AND x.source_id = t.id AND x.kind = 'transfer_out';
  -- the send posts from its movements whichever event is consumed first
  v_id := public.ledger_post(p_tenant, 'auto', 'stock_transferred:' || t.id, 'StockTransferred', 'depot_transfer', t.id,
    CASE WHEN p_state = 'sent' THEN p_event END, public.tax_local_date(p_tenant, v_at, t.from_branch_id),
    jsonb_build_array(public.jl('inventory', t.to_branch_id, v, 0), public.jl('inventory', t.from_branch_id, 0, v)), NULL, NULL, NULL);
  IF p_state = 'sent' THEN
    RETURN v_id;
  END IF;
  RETURN public.ledger_post(p_tenant, 'reversal', 'stock_transfer_cancelled:' || t.id, 'StockTransferred', 'depot_transfer', t.id, p_event,
    public.tax_local_date(p_tenant, t.closed_at, t.from_branch_id),
    jsonb_build_array(public.jl('inventory', t.from_branch_id, v, 0), public.jl('inventory', t.to_branch_id, 0, v)), 'Transfer dibatalkan', NULL,
    (SELECT e.id FROM public.journal_entries e WHERE e.tenant_id = p_tenant AND e.posting_key = 'stock_transferred:' || t.id));
END
$$;--> statement-breakpoint

-- ── Readers ────────────────────────────────────────────────────────────────────────────────────────────────────
-- One transfer with what arrived, what is open, what was decided, and what the reader may do. Money for cost readers only.
CREATE FUNCTION public.transfer_case(p_transfer uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  t public.depot_transfers;
  v_money boolean;
  v_involved boolean;
  v_today date;
  v_inbound boolean;
BEGIN
  SELECT * INTO t FROM public.depot_transfers x WHERE x.tenant_id = a.tenant_id AND x.id = p_transfer AND x.kind = 'inter';
  IF NOT FOUND OR NOT public.transfer_readable(t.tenant_id, t.from_branch_id, t.to_branch_id) OR a.role IN ('manager','pharmacist') AND a.branch_id NOT IN (t.from_branch_id, t.to_branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: transfer not found' USING ERRCODE = 'P0002';
  END IF;
  v_money := public.stock_cost_readable(t.tenant_id, t.from_branch_id) OR public.stock_cost_readable(t.tenant_id, t.to_branch_id);
  v_involved := a.staff_id IN (t.created_by, t.closed_by);
  v_today := public.stock_local_date(t.tenant_id, t.from_branch_id, clock_timestamp());
  v_inbound := a.role = 'purchasing' OR a.role = 'pharmacist' AND a.branch_id = t.to_branch_id;
  RETURN public.transfer_json(t) || jsonb_build_object('money', v_money, 'today', v_today, 'involved', v_involved,
    'closed_by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id = t.closed_by),
    'can_receive', t.state = 'sent' AND v_inbound,
    'can_cancel', t.state = 'sent' AND (a.role = 'purchasing' OR a.role = 'pharmacist' AND a.branch_id = t.from_branch_id),
    'can_decide', t.state = 'received' AND NOT v_involved AND (a.role = 'owner' OR a.role = 'manager' AND a.branch_id = t.from_branch_id),
    'can_handle', t.state = 'received' AND a.role = 'pharmacist' AND a.branch_id = t.to_branch_id,
    'can_move', a.role = 'owner', 'can_note', t.state <> 'cancelled' AND a.role IN ('pharmacist','purchasing'),
    'medicine', coalesce((SELECT jsonb_agg(l.id) FROM public.depot_transfer_lines l JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
                           WHERE l.tenant_id = t.tenant_id AND l.transfer_id = t.id AND public.stock_item_medicine(i)), '[]'::jsonb),
    'cold', EXISTS (SELECT 1 FROM public.depot_transfer_lines l JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
                     WHERE l.tenant_id = t.tenant_id AND l.transfer_id = t.id AND i.storage = 'dingin'),
    'depots', CASE WHEN t.state = 'sent' AND v_inbound THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) ORDER BY x.is_default DESC, x.name, x.id)
                 FROM public.depots x WHERE x.tenant_id = t.tenant_id AND x.branch_id = t.to_branch_id AND x.active AND x.kind <> 'ruang'), '[]'::jsonb) ELSE '[]'::jsonb END,
    'witnesses', CASE WHEN t.state = 'received' AND a.role = 'pharmacist' AND a.branch_id = t.to_branch_id THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
                 FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id <> a.staff_id AND public.stock_witness_ok(s.tenant_id, t.to_branch_id, s.id)), '[]'::jsonb) ELSE '[]'::jsonb END,
    'receipt', (SELECT jsonb_build_object('labels_checked', r.labels_checked, 'temperature', r.temperature, 'reason', r.reason, 'due_on', r.due_on, 'received_at', r.received_at)
                  FROM public.depot_transfer_receipts r WHERE r.tenant_id = t.tenant_id AND r.transfer_id = t.id),
    'request', (SELECT jsonb_build_object('id', q.id, 'shortage', q.shortage, 'request_no', q.request_no, 'requested_on', q.requested_on, 'pharmacist_name', q.pharmacist_name, 'recorded_at', q.recorded_at,
                         'recorded_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = q.tenant_id AND s.id = q.recorded_by))
                  FROM public.depot_transfer_requests q WHERE q.tenant_id = t.tenant_id AND q.transfer_id = t.id ORDER BY q.recorded_at DESC, q.id DESC LIMIT 1),
    'papers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'purpose', p.purpose, 'subject_id', p.subject_id, 'file_name', p.file_name, 'uploaded_at', p.uploaded_at) ORDER BY p.uploaded_at, p.id)
                          FROM public.depot_transfer_papers p WHERE p.tenant_id = t.tenant_id AND p.transfer_id = t.id), '[]'::jsonb),
    'differences', coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'line_id', f.line_id, 'kind', f.kind, 'quantity', f.quantity, 'special', f.special, 'open', o.quantity,
                         'value', CASE WHEN v_money THEN f.value END, 'uncosted', f.uncosted_qty > 0, 'waiting', EXISTS (SELECT 1 FROM public.depot_transfer_decisions w WHERE w.tenant_id = f.tenant_id AND w.difference_id = f.id AND w.state = 'pending_approval'),
                         'decisions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'found_from', d.found_from, 'found_to', d.found_to, 'lost', d.lost, 'lost_value', CASE WHEN v_money THEN d.lost_value END,
                                       'reason', d.reason, 'level', d.level, 'state', d.state, 'approval_id', d.approval_id, 'at', coalesce(d.closed_at, d.decided_at),
                                       'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.decided_by),
                                       'answer', (SELECT ap.decision_reason FROM public.approvals ap WHERE ap.tenant_id = d.tenant_id AND ap.id = d.approval_id),
                                       'bearer', CASE WHEN d.lost > 0 AND d.state = 'posted' THEN public.transfer_loss_bearer(d.tenant_id, d.id) END,
                                       'moved', (SELECT jsonb_build_object('reason', m.reason, 'at', m.moved_at) FROM public.depot_transfer_loss_moves m WHERE m.tenant_id = d.tenant_id AND m.decision_id = d.id ORDER BY m.seq DESC LIMIT 1),
                                       'disposal', (SELECT jsonb_build_object('at', x.disposed_at, 'packaging_destroyed', x.packaging_destroyed, 'handler', x.handler_name, 'handover_no', x.handover_no,
                                                       'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.disposed_by),
                                                       'witness', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.witness_id))
                                                      FROM public.depot_transfer_disposals x WHERE x.tenant_id = d.tenant_id AND x.decision_id = d.id)) ORDER BY d.decided_at, d.id)
                                     FROM public.depot_transfer_decisions d WHERE d.tenant_id = f.tenant_id AND d.difference_id = f.id), '[]'::jsonb)) ORDER BY f.line_id, f.kind)
                       FROM public.depot_transfer_differences f CROSS JOIN LATERAL public.transfer_difference_left(f) o WHERE f.tenant_id = t.tenant_id AND f.transfer_id = t.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- The transfers of a branch with something open: undecided, waiting for approval, or damaged goods not destroyed yet. Whatever their age.
CREATE FUNCTION public.transfer_difference_list(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'from_branch_id', x.from_branch_id, 'to_branch_id', x.to_branch_id, 'from_branch', bf.name, 'to_branch', bt.name, 'received_at', x.closed_at, 'due_on', r.due_on,
                            'late', s.open > 0 AND r.due_on < public.stock_local_date(x.tenant_id, x.from_branch_id, clock_timestamp()), 'open', s.open, 'waiting', s.waiting, 'to_destroy', s.to_destroy) ORDER BY r.due_on, x.id)
      FROM public.depot_transfer_receipts r JOIN public.depot_transfers x ON x.tenant_id = r.tenant_id AND x.id = r.transfer_id
      JOIN public.branches bf ON bf.tenant_id = x.tenant_id AND bf.id = x.from_branch_id JOIN public.branches bt ON bt.tenant_id = x.tenant_id AND bt.id = x.to_branch_id
      CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE o.quantity > 0) AS open, coalesce(sum(w.waiting), 0) AS waiting, coalesce(sum(w.to_destroy), 0) AS to_destroy
                            FROM public.depot_transfer_differences f CROSS JOIN LATERAL public.transfer_difference_left(f) o
                            CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE d.state = 'pending_approval') AS waiting,
                                                       count(*) FILTER (WHERE f.kind = 'damaged' AND d.state = 'posted' AND d.lost > 0
                                                         AND NOT EXISTS (SELECT 1 FROM public.depot_transfer_disposals y WHERE y.tenant_id = d.tenant_id AND y.decision_id = d.id)) AS to_destroy
                                                  FROM public.depot_transfer_decisions d WHERE d.tenant_id = f.tenant_id AND d.difference_id = f.id) w
                           WHERE f.tenant_id = x.tenant_id AND f.transfer_id = x.id) s
     WHERE r.tenant_id = a.tenant_id AND r.due_on IS NOT NULL AND v_branch IN (x.from_branch_id, x.to_branch_id) AND s.open + s.waiting + s.to_destroy > 0), '[]'::jsonb);
END
$$;--> statement-breakpoint
-- The files a batch of this item was released with, newest first, for the item page.
CREATE FUNCTION public.stock_release_list(p_item uuid, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'batch_id', p.batch_id, 'file_name', p.file_name, 'reason', h.reason, 'at', p.uploaded_at,
                            'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = p.tenant_id AND s.id = p.uploaded_by)) ORDER BY p.uploaded_at DESC, p.id DESC)
      FROM public.stock_batch_release_papers p JOIN public.stock_batch_holds h ON h.tenant_id = p.tenant_id AND h.id = p.hold_id
      JOIN public.stock_batches b ON b.tenant_id = p.tenant_id AND b.id = p.batch_id
     WHERE p.tenant_id = a.tenant_id AND p.branch_id = v_branch AND b.item_id = p_item), '[]'::jsonb);
END
$$;--> statement-breakpoint
-- p_kind 'transfer' (parcel, request, release of damaged goods) or 'release' (a held batch). Read by who reads that stock; every download is audited.
CREATE FUNCTION public.transfer_file(p_kind text, p_id uuid) RETURNS TABLE (file_name text, media_type text, content bytea, sha256 text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_subject uuid;
BEGIN
  IF p_kind = 'transfer' THEN
    SELECT x.transfer_id INTO v_subject FROM public.depot_transfer_papers x JOIN public.depot_transfers t ON t.tenant_id = x.tenant_id AND t.id = x.transfer_id
     WHERE x.tenant_id = a.tenant_id AND x.id = p_id AND public.transfer_readable(t.tenant_id, t.from_branch_id, t.to_branch_id) AND (a.role NOT IN ('manager','pharmacist') OR a.branch_id IN (t.from_branch_id, t.to_branch_id));
  ELSIF p_kind = 'release' THEN
    SELECT x.batch_id INTO v_subject FROM public.stock_batch_release_papers x WHERE x.tenant_id = a.tenant_id AND x.id = p_id AND (a.role NOT IN ('manager','pharmacist') OR a.branch_id = x.branch_id);
  END IF;
  IF v_subject IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: file not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('export', CASE p_kind WHEN 'transfer' THEN 'depot_transfer' ELSE 'stock_batch' END, v_subject, 'success', 'stock_paper_downloaded');
  RETURN QUERY SELECT x.file_name, x.media_type, x.content, x.sha256 FROM public.depot_transfer_papers x WHERE p_kind = 'transfer' AND x.tenant_id = a.tenant_id AND x.id = p_id
     UNION ALL SELECT x.file_name, x.media_type, x.content, x.sha256 FROM public.stock_batch_release_papers x WHERE p_kind = 'release' AND x.tenant_id = a.tenant_id AND x.id = p_id;
END
$$;--> statement-breakpoint
-- Daily, unbound worker connection only: a difference still undecided after its last day is told to the owner, once per transfer.
CREATE FUNCTION public.transfer_difference_scan_tenant(p_tenant uuid, p_at timestamptz DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_n integer;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'transfer_difference_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('transfer_difference_scan:' || p_tenant::text, 0));
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
  SELECT r.tenant_id, 'transfer_difference_late', 'owner', t.from_branch_id, 'depot_transfer', t.id
    FROM public.depot_transfer_receipts r JOIN public.depot_transfers t ON t.tenant_id = r.tenant_id AND t.id = r.transfer_id
   WHERE r.tenant_id = p_tenant AND r.due_on < public.stock_local_date(t.tenant_id, t.from_branch_id, coalesce(p_at, clock_timestamp()))
     AND EXISTS (SELECT 1 FROM public.depot_transfer_differences f CROSS JOIN LATERAL public.transfer_difference_left(f) o WHERE f.tenant_id = t.tenant_id AND f.transfer_id = t.id AND o.quantity > 0)
     AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.tenant_id = t.tenant_id AND n.type = 'transfer_difference_late' AND n.subject_id = t.id);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;--> statement-breakpoint
-- approval_subject: the body of 0234 with the loss of a transfer.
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
    WHEN 'transfer_decision' THEN -- 0247: the loss of a transfer as its manager asked it
      SELECT jsonb_build_object('transfer_id', d.transfer_id, 'from_branch', bf.name, 'to_branch', bt.name, 'name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry,
               'difference', f.kind, 'sent', l.quantity, 'short', f.quantity, 'lost', d.lost, 'found_from', d.found_from, 'found_to', d.found_to,
               'owner_level', d.level = 'owner', 'special', f.special, 'uncosted', d.lost_uncosted > 0, 'request_state', d.state)
        INTO v FROM public.depot_transfer_decisions d JOIN public.depot_transfer_differences f ON f.tenant_id = d.tenant_id AND f.id = d.difference_id
        JOIN public.depot_transfer_lines l ON l.tenant_id = f.tenant_id AND l.id = f.line_id JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.source_batch_id
        JOIN public.branches bf ON bf.tenant_id = l.tenant_id AND bf.id = l.from_branch_id JOIN public.branches bt ON bt.tenant_id = l.tenant_id AND bt.id = l.to_branch_id
        JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE d.tenant_id = ap.tenant_id AND d.id = ap.subject_id AND d.approval_id = ap.id;
    WHEN 'letter_correction' THEN
      SELECT jsonb_build_object('letter_id', c.letter_id) INTO v FROM public.medical_letter_corrections c
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    ELSE
      RETURN NULL;
  END CASE;
  RETURN v || jsonb_build_object('kind', ap.subject_kind);
END
$$;
--> statement-breakpoint
-- Grants: every added function is closed; the app calls the last group.
REVOKE ALL ON FUNCTION public.stock_file_type(jsonb, bytea) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_paper_store(uuid, uuid, uuid, text, uuid, jsonb, bytea, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_value_part(numeric, numeric, bigint, numeric) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.working_day_after(date, integer) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_difference_left(public.depot_transfer_differences) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_loss_bearer(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_in_value(public.stock_movements) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_receive_do(uuid, uuid, text, uuid, uuid, uuid, text, jsonb, bytea) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_transfer_receive_checked(text, uuid, jsonb, bytea) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_decision_post(public.depot_transfer_decisions, uuid, text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_decision_values(public.depot_transfer_differences, numeric, numeric, numeric) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_decision_add(public.depot_transfer_differences, uuid, text, numeric, numeric, numeric, text, text, uuid, text, uuid, text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_part_qty(text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_difference_decide(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_loss_sync() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.approval_decides_transfer_loss(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_damage_release(text, uuid, jsonb, bytea) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_damage_dispose(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_witness_ok(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_loss_move(text, uuid, text, text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_request_note(text, uuid, jsonb, bytea) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_batch_state_set(uuid, uuid, text, uuid, uuid, text, text, boolean) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_batch_release(text, uuid, text, jsonb, bytea) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_case(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_difference_list(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_release_list(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_file(text, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_difference_scan_tenant(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_transfer_receive_checked(text, uuid, jsonb, bytea) TO clinic_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.transfer_difference_decide(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.approval_decides_transfer_loss(uuid) TO clinic_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.transfer_damage_release(text, uuid, jsonb, bytea) TO clinic_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.transfer_damage_dispose(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.transfer_loss_move(text, uuid, text, text) TO clinic_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.transfer_request_note(text, uuid, jsonb, bytea) TO clinic_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_batch_release(text, uuid, text, jsonb, bytea) TO clinic_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.transfer_case(uuid) TO clinic_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.transfer_difference_list(uuid) TO clinic_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_release_list(uuid, uuid) TO clinic_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.transfer_file(text, uuid) TO clinic_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.transfer_difference_scan_tenant(uuid, timestamptz) TO clinic_app;
