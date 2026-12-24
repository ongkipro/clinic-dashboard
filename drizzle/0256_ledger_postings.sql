-- 0256_ledger_postings: c-led-1 (P12, first half; rulebook 19, 75, 81, 82, 88, 96). R3 money. Every rule applies from ledger_rule_since on; journals already
-- posted are never changed. Provisional until the accountant confirms (FUTURE-CHANGES.md); the posting map gets a new version, so an older sign-off
-- no longer covers it.
-- 1. A forfeited DP: other income is the part without VAT, the VAT stays payable (as the VAT records say). A DP that carries VAT waits for the tax
--    adviser's written answer (gate deposit_vat).
-- 2. A supplier credit that never came: finance asks with a reason, the owner approves every one (or does it alone); it is posted as a loss.
-- 3. A supplier credit note posts its difference from the goods returned when it is recorded; a price correction creates the supplier's debt first; a
--    note on a written-off return takes the loss back; money back from the supplier is received on the note.
-- 4. A product handed over without a bill is settled once, with a reason and one journal of its cost; a second person for "given free or lost".
-- 5. Supplier VAT on the supplier's invoice; an input VAT credit moves that amount from cost to vat_input.
-- 6. A patient balance paid in at one branch and used at another passes through money between branches (rulebook 75), as packages do.
CREATE FUNCTION public.ledger_rule_since(p_rule text) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_rule IN ('deposit_forfeit_net','supplier_credit','balance_branches') THEN DATE '2026-12-24' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_since(text) FROM PUBLIC;--> statement-breakpoint
CREATE TABLE "supplier_write_off_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"return_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"reason" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"approval_id" uuid NOT NULL,
	"command_key" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_as" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "supplier_write_off_requests_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "supplier_write_off_requests_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "supplier_write_off_requests_approval_key" UNIQUE("tenant_id","approval_id"),
	CONSTRAINT "supplier_write_off_requests_check" CHECK ("supplier_write_off_requests"."amount" between 0 and 1000000000000000000 and length(btrim("supplier_write_off_requests"."reason")) between 10 and 300
      and "supplier_write_off_requests"."state" in ('pending','approved','rejected','cancelled') and ("supplier_write_off_requests"."state" = 'pending') = ("supplier_write_off_requests"."closed_at" is null)
      and "supplier_write_off_requests"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "supplier_write_off_requests"."requested_as" in ('finance','owner'))
);
--> statement-breakpoint
CREATE TABLE "supplier_credit_refunds" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"credit_note_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"received_on" date NOT NULL,
	"reference" text NOT NULL,
	"state" text DEFAULT 'live' NOT NULL,
	"command_key" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"recorded_by" uuid NOT NULL,
	"reversed_at" timestamp with time zone,
	"reversed_by" uuid,
	"reverse_reason" text,
	CONSTRAINT "supplier_credit_refunds_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "supplier_credit_refunds_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "supplier_credit_refunds_check" CHECK ("supplier_credit_refunds"."amount" between 1 and 1000000000000000000 and "supplier_credit_refunds"."reference" ~ '^[A-Za-z0-9][A-Za-z0-9./ -]{0,39}$'
      and "supplier_credit_refunds"."state" in ('live','reversed') and "supplier_credit_refunds"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and ("supplier_credit_refunds"."state" = 'reversed') = ("supplier_credit_refunds"."reversed_at" is not null) and num_nonnulls("supplier_credit_refunds"."reversed_at", "supplier_credit_refunds"."reversed_by", "supplier_credit_refunds"."reverse_reason") in (0, 3)
      and ("supplier_credit_refunds"."reverse_reason" is null or length(btrim("supplier_credit_refunds"."reverse_reason")) between 3 and 300))
);
--> statement-breakpoint
CREATE TABLE "supplier_invoice_taxes" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"included" boolean NOT NULL,
	"tax_invoice_number" text,
	"tax_invoice_date" date,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "supplier_invoice_taxes_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "supplier_invoice_taxes_invoice_key" UNIQUE("tenant_id","invoice_id"),
	CONSTRAINT "supplier_invoice_taxes_check" CHECK ("supplier_invoice_taxes"."amount" between 1 and 1000000000000 and num_nonnulls("supplier_invoice_taxes"."tax_invoice_number", "supplier_invoice_taxes"."tax_invoice_date") in (0, 2)
      and ("supplier_invoice_taxes"."tax_invoice_number" is null or "supplier_invoice_taxes"."tax_invoice_number" ~ '^[0-9][0-9.-]{12,29}$'))
);
--> statement-breakpoint
CREATE TABLE "handover_settlements" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"dispensing_id" uuid NOT NULL,
	"cause" text NOT NULL,
	"note" text NOT NULL,
	"invoice_line_id" uuid,
	"cost" bigint NOT NULL,
	"state" text NOT NULL,
	"approval_id" uuid,
	"command_key" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "handover_settlements_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "handover_settlements_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "handover_settlements_approval_key" UNIQUE("tenant_id","approval_id"),
	CONSTRAINT "handover_settlements_check" CHECK ("handover_settlements"."cause" in ('billed_unlinked','never_billed','partial_unit','free_or_lost') and length(btrim("handover_settlements"."note")) between 10 and 500
      and ("handover_settlements"."cause" <> 'billed_unlinked' or "handover_settlements"."invoice_line_id" is not null) and ("handover_settlements"."cause" in ('billed_unlinked','partial_unit') or "handover_settlements"."invoice_line_id" is null)
      and "handover_settlements"."cost" between 0 and 1000000000000000000 and "handover_settlements"."state" in ('pending','posted','rejected','cancelled') and ("handover_settlements"."state" = 'pending') = ("handover_settlements"."closed_at" is null)
      and ("handover_settlements"."cause" = 'free_or_lost') = ("handover_settlements"."approval_id" is not null) and "handover_settlements"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
ALTER TABLE "supplier_write_off_requests" ADD CONSTRAINT "supplier_write_off_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_write_off_requests" ADD CONSTRAINT "supplier_write_off_requests_return_fk" FOREIGN KEY ("tenant_id","branch_id","supplier_id","return_id") REFERENCES "public"."supplier_returns"("tenant_id","branch_id","supplier_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_write_off_requests" ADD CONSTRAINT "supplier_write_off_requests_approval_fk" FOREIGN KEY ("tenant_id","approval_id") REFERENCES "public"."approvals"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_write_off_requests" ADD CONSTRAINT "supplier_write_off_requests_by_fk" FOREIGN KEY ("tenant_id","requested_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_write_off_requests_live_key" ON "supplier_write_off_requests" USING btree ("tenant_id","return_id") WHERE "supplier_write_off_requests"."state" = 'pending';--> statement-breakpoint
ALTER TABLE "supplier_credit_refunds" ADD CONSTRAINT "supplier_credit_refunds_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credit_refunds" ADD CONSTRAINT "supplier_credit_refunds_note_fk" FOREIGN KEY ("tenant_id","branch_id","supplier_id","credit_note_id") REFERENCES "public"."supplier_credit_notes"("tenant_id","branch_id","supplier_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credit_refunds" ADD CONSTRAINT "supplier_credit_refunds_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credit_refunds" ADD CONSTRAINT "supplier_credit_refunds_reversed_by_fk" FOREIGN KEY ("tenant_id","reversed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_credit_refunds_note_idx" ON "supplier_credit_refunds" USING btree ("tenant_id","credit_note_id");--> statement-breakpoint
ALTER TABLE "supplier_invoice_taxes" ADD CONSTRAINT "supplier_invoice_taxes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoice_taxes" ADD CONSTRAINT "supplier_invoice_taxes_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_invoice_taxes" ADD CONSTRAINT "supplier_invoice_taxes_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "public"."supplier_invoices"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_settlements" ADD CONSTRAINT "handover_settlements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_settlements" ADD CONSTRAINT "handover_settlements_dispensing_fk" FOREIGN KEY ("tenant_id","branch_id","dispensing_id") REFERENCES "public"."dispensings"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_settlements" ADD CONSTRAINT "handover_settlements_line_fk" FOREIGN KEY ("tenant_id","invoice_line_id") REFERENCES "public"."invoice_lines"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_settlements" ADD CONSTRAINT "handover_settlements_approval_fk" FOREIGN KEY ("tenant_id","approval_id") REFERENCES "public"."approvals"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handover_settlements" ADD CONSTRAINT "handover_settlements_by_fk" FOREIGN KEY ("tenant_id","requested_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "handover_settlements_live_key" ON "handover_settlements" USING btree ("tenant_id","dispensing_id") WHERE "handover_settlements"."state" in ('pending','posted');--> statement-breakpoint
CREATE UNIQUE INDEX "handover_settlements_line_key" ON "handover_settlements" USING btree ("tenant_id","invoice_line_id") WHERE "handover_settlements"."state" in ('pending','posted');--> statement-breakpoint
ALTER TABLE "vat_input_credits" ADD COLUMN "supplier_invoice_id" uuid;--> statement-breakpoint
ALTER TABLE "vat_input_credits" ADD CONSTRAINT "vat_input_credits_invoice_fk" FOREIGN KEY ("tenant_id","supplier_invoice_id") REFERENCES "public"."supplier_invoices"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vat_input_credits_invoice_idx" ON "vat_input_credits" USING btree ("tenant_id","supplier_invoice_id") WHERE "vat_input_credits"."supplier_invoice_id" is not null;--> statement-breakpoint
-- A credit note taken back frees its return: it is waited for again, and the right note can be recorded (before: never again).
ALTER TABLE "supplier_credit_notes" DROP CONSTRAINT "supplier_credit_notes_return_key";--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_credit_notes_return_live_key" ON "supplier_credit_notes" USING btree ("tenant_id","return_id") WHERE "supplier_credit_notes"."state" = 'live';--> statement-breakpoint
ALTER TABLE public.supplier_write_off_requests ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY supplier_write_off_requests_read ON public.supplier_write_off_requests FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.stock_cost_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.supplier_write_off_requests TO clinic_app;--> statement-breakpoint
CREATE POLICY supplier_write_off_requests_operator_read ON public.supplier_write_off_requests FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.supplier_write_off_requests', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.supplier_write_off_requests TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER supplier_write_off_requests_no_truncate BEFORE TRUNCATE ON public.supplier_write_off_requests FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.supplier_write_off_requests ENABLE ALWAYS TRIGGER supplier_write_off_requests_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.supplier_write_off_requests', 'tenant-ledger', 'purchasing', '{owner,admin_pusat,finance,purchasing,auditor,manager}', 'payables definers (src/modules/purchasing)', 'the returning branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.supplier_write_off_requests', 'money_total');--> statement-breakpoint
ALTER TABLE public.supplier_credit_refunds ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY supplier_credit_refunds_read ON public.supplier_credit_refunds FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.stock_cost_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.supplier_credit_refunds TO clinic_app;--> statement-breakpoint
CREATE POLICY supplier_credit_refunds_operator_read ON public.supplier_credit_refunds FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.supplier_credit_refunds', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.supplier_credit_refunds TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER supplier_credit_refunds_no_truncate BEFORE TRUNCATE ON public.supplier_credit_refunds FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.supplier_credit_refunds ENABLE ALWAYS TRIGGER supplier_credit_refunds_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.supplier_credit_refunds', 'tenant-ledger', 'purchasing', '{owner,admin_pusat,finance,purchasing,auditor,manager}', 'payables definers (src/modules/purchasing)', 'the credit branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.supplier_credit_refunds', 'money_total');--> statement-breakpoint
ALTER TABLE public.supplier_invoice_taxes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY supplier_invoice_taxes_read ON public.supplier_invoice_taxes FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.stock_cost_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.supplier_invoice_taxes TO clinic_app;--> statement-breakpoint
CREATE POLICY supplier_invoice_taxes_operator_read ON public.supplier_invoice_taxes FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.supplier_invoice_taxes', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.supplier_invoice_taxes TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER supplier_invoice_taxes_no_truncate BEFORE TRUNCATE ON public.supplier_invoice_taxes FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.supplier_invoice_taxes ENABLE ALWAYS TRIGGER supplier_invoice_taxes_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.supplier_invoice_taxes', 'tenant-ledger', 'purchasing', '{owner,admin_pusat,finance,purchasing,auditor,manager}', 'payables definers (src/modules/purchasing)', 'the invoice branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.supplier_invoice_taxes', 'money_total');--> statement-breakpoint
CREATE TRIGGER supplier_invoice_taxes_append_only BEFORE UPDATE OR DELETE ON public.supplier_invoice_taxes FOR EACH ROW EXECUTE FUNCTION public.subledger_append_only();--> statement-breakpoint
ALTER TABLE public.supplier_invoice_taxes ENABLE ALWAYS TRIGGER supplier_invoice_taxes_append_only;--> statement-breakpoint
ALTER TABLE public.handover_settlements ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY handover_settlements_read ON public.handover_settlements FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.ledger_readable(tenant_id));--> statement-breakpoint
GRANT SELECT ON public.handover_settlements TO clinic_app;--> statement-breakpoint
CREATE POLICY handover_settlements_operator_read ON public.handover_settlements FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.handover_settlements', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.handover_settlements TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER handover_settlements_no_truncate BEFORE TRUNCATE ON public.handover_settlements FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.handover_settlements ENABLE ALWAYS TRIGGER handover_settlements_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.handover_settlements', 'tenant-ledger', 'accounting', '{owner,finance,auditor}', 'handover_settle (src/modules/accounting/ledger)', 'the branch of the hand-over');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.handover_settlements', 'personal');--> statement-breakpoint
INSERT INTO public.approval_types (key, label, requester_roles, approver_roles, owner_self) VALUES
  ('supplier_write_off', 'Hapus tagihan ke pemasok', '{finance}', '{owner}', true),
  ('handover_settlement', 'Produk diberikan gratis atau hilang', '{finance}', '{owner}', false);--> statement-breakpoint
INSERT INTO public.compliance_obligations (key, scope, label, area, config_kind, valid_months) VALUES
  ('tax_advice_deposit', 'tenant', 'Jawaban konsultan pajak: PPN atas DP reservasi (klinik PKP)', 'tax', NULL, 12);--> statement-breakpoint
INSERT INTO public.feature_gates (key, obligation_key) VALUES ('deposit_vat', 'tax_advice_deposit');--> statement-breakpoint

-- Guards: what was asked or received is kept; each closes once.
CREATE FUNCTION public.ledger_request_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% is never deleted', TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  IF OLD.closed_at IS NOT NULL OR NEW.closed_at IS NULL OR to_jsonb(NEW) - 'state' - 'closed_at' IS DISTINCT FROM to_jsonb(OLD) - 'state' - 'closed_at' THEN
    RAISE EXCEPTION '% is decided once and keeps what was asked', TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_request_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER supplier_write_off_requests_guard BEFORE UPDATE OR DELETE ON public.supplier_write_off_requests FOR EACH ROW EXECUTE FUNCTION public.ledger_request_guard();--> statement-breakpoint
ALTER TABLE public.supplier_write_off_requests ENABLE ALWAYS TRIGGER supplier_write_off_requests_guard;--> statement-breakpoint
CREATE TRIGGER handover_settlements_guard BEFORE UPDATE OR DELETE ON public.handover_settlements FOR EACH ROW EXECUTE FUNCTION public.ledger_request_guard();--> statement-breakpoint
ALTER TABLE public.handover_settlements ENABLE ALWAYS TRIGGER handover_settlements_guard;--> statement-breakpoint
CREATE FUNCTION public.supplier_credit_refunds_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'supplier refunds are never deleted' USING ERRCODE = '42501';
  END IF;
  IF OLD.state <> 'live' OR NEW.state <> 'reversed' OR to_jsonb(NEW) - 'state' - 'reversed_at' - 'reversed_by' - 'reverse_reason'
     IS DISTINCT FROM to_jsonb(OLD) - 'state' - 'reversed_at' - 'reversed_by' - 'reverse_reason' THEN
    RAISE EXCEPTION 'a supplier refund keeps its amount and is reversed once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_credit_refunds_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER supplier_credit_refunds_guard BEFORE UPDATE OR DELETE ON public.supplier_credit_refunds FOR EACH ROW EXECUTE FUNCTION public.supplier_credit_refunds_guard();--> statement-breakpoint
ALTER TABLE public.supplier_credit_refunds ENABLE ALWAYS TRIGGER supplier_credit_refunds_guard;--> statement-breakpoint
-- supplier_credit_notes_guard (from 0084_payables.sql): available also follows the money the supplier paid back
CREATE OR REPLACE FUNCTION public.supplier_credit_notes_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'credit notes are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'live' OR NEW.available_amount <> NEW.amount THEN
      RAISE EXCEPTION 'a credit note opens live and fully available' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.supplier_id, NEW.number, NEW.amount, NEW.tax_amount, NEW.source_kind, NEW.return_id, NEW.invoice_id, NEW.issued_on,
      NEW.command_key, NEW.recorded_at, NEW.recorded_by, NEW.recorded_as)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.supplier_id, OLD.number, OLD.amount, OLD.tax_amount, OLD.source_kind, OLD.return_id, OLD.invoice_id, OLD.issued_on,
      OLD.command_key, OLD.recorded_at, OLD.recorded_by, OLD.recorded_as)
     OR OLD.state = 'reversed'
     OR NEW.state = 'live' AND NEW.available_amount <> NEW.amount - coalesce((SELECT sum(x.amount) FROM public.supplier_credit_applications x
                                                                               WHERE x.tenant_id = NEW.tenant_id AND x.credit_note_id = NEW.id AND NOT x.reversed), 0)
                                                              - coalesce((SELECT sum(x.amount) FROM public.supplier_credit_refunds x WHERE x.tenant_id = NEW.tenant_id AND x.credit_note_id = NEW.id AND x.state = 'live'), 0)
     OR NEW.state = 'reversed' AND (EXISTS (SELECT 1 FROM public.supplier_credit_applications x WHERE x.tenant_id = NEW.tenant_id AND x.credit_note_id = NEW.id AND NOT x.reversed) OR coalesce((SELECT sum(x.amount) FROM public.supplier_credit_refunds x WHERE x.tenant_id = NEW.tenant_id AND x.credit_note_id = NEW.id AND x.state = 'live'), 0) > 0) THEN
    RAISE EXCEPTION 'a credit note keeps its amount; available follows its live applications' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- supplier_credit_expectations_guard (from 0083_suppliers.sql): opens again when its note is taken back
CREATE OR REPLACE FUNCTION public.supplier_credit_expectations_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'credit expectations are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'expected' OR NOT EXISTS (
         SELECT 1 FROM public.supplier_returns r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.return_id AND r.value = NEW.amount
            AND NEW.uncosted = (r.uncosted_qty > 0)) THEN
      RAISE EXCEPTION 'an expectation opens expected at its return''s value' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.supplier_id, NEW.return_id, NEW.amount, NEW.uncosted, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.supplier_id, OLD.return_id, OLD.amount, OLD.uncosted, OLD.created_at)
     OR NOT (OLD.state = 'expected' AND NEW.state IN ('received','written_off')
             OR OLD.state = 'received' AND NEW.state = 'expected' AND NOT EXISTS (SELECT 1 FROM public.supplier_credit_notes n WHERE n.tenant_id = NEW.tenant_id AND n.return_id = NEW.return_id AND n.state = 'live')) THEN
    RAISE EXCEPTION 'an expectation closes once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- ── 1. DP ──────────────────────────────────────────────────────────────────────────────────────────────────────
-- ledger_rule_deposit (from 0123_ledger.sql): a forfeited DP keeps its VAT payable
CREATE OR REPLACE FUNCTION public.ledger_rule_deposit(p_tenant uuid, p_deposit uuid, p_kind text, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  d public.booking_deposits;
  v_net bigint;
  v_line_vat bigint;
BEGIN
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = p_tenant AND x.id = p_deposit;
  IF d.id IS NULL THEN
    RETURN NULL;
  END IF;
  v_net := d.amount - d.vat_amount;
  IF p_kind = 'received' THEN
    RETURN public.ledger_post(p_tenant, 'auto', 'deposit_received:' || d.id, 'BookingDepositReceived', 'booking_deposit', d.id, p_event,
      public.tax_local_date(p_tenant, d.received_at, d.branch_id),
      jsonb_build_array(public.jl(public.ledger_tender(d.method), d.branch_id, d.amount, 0), public.jl('liability_booking_dp', d.branch_id, 0, v_net),
                        public.jl('vat_payable', d.branch_id, 0, d.vat_amount)), NULL, NULL, NULL);
  ELSIF p_kind = 'applied' AND d.state = 'applied' THEN
    -- the DP's recognised VAT leaves the DP object (−V) and the line takes v ≤ V (S6); any excess V − v is reversed here
    v_line_vat := coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.object_kind = 'line' AND v.cause = 'deposit_apply' AND v.source_id = d.id), 0);
    RETURN public.ledger_post(p_tenant, 'auto', 'deposit_applied:' || d.id, 'BookingDepositApplied', 'booking_deposit', d.id, p_event,
      public.tax_local_date(p_tenant, d.decided_at, d.branch_id),
      jsonb_build_array(public.jl('liability_booking_dp', d.branch_id, v_net, 0), public.jl('vat_payable', d.branch_id, d.vat_amount - v_line_vat, 0),
                        public.jl('liability_paid_not_delivered', d.branch_id, 0, d.amount - v_line_vat)), NULL, NULL, NULL);
  ELSIF p_kind = 'forfeited' AND d.state = 'forfeited' THEN
    RETURN public.ledger_post(p_tenant, 'auto', 'deposit_forfeited:' || d.id, 'BookingDepositForfeited', 'booking_deposit', d.id, p_event,
      public.tax_local_date(p_tenant, d.decided_at, d.branch_id),
      CASE WHEN public.tax_local_date(p_tenant, d.decided_at, d.branch_id) >= public.ledger_rule_since('deposit_forfeit_net')
        -- the VAT recorded at the payment stays payable (rulebook 19); before that day the whole amount was income
        THEN jsonb_build_array(public.jl('liability_booking_dp', d.branch_id, v_net, 0), public.jl('other_income', d.branch_id, 0, v_net))
        ELSE jsonb_build_array(public.jl('liability_booking_dp', d.branch_id, v_net, 0), public.jl('vat_payable', d.branch_id, d.vat_amount, 0),
                               public.jl('other_income', d.branch_id, 0, d.amount)) END, 'PENDING A-10 / Q-05 (draft)', NULL, NULL);
  ELSIF p_kind = 'refunded' AND d.state = 'refunded' THEN
    RETURN public.ledger_post(p_tenant, 'auto', 'deposit_refunded:' || d.id, 'BookingDepositRefunded', 'booking_deposit', d.id, p_event,
      public.tax_local_date(p_tenant, d.decided_at, d.branch_id),
      jsonb_build_array(public.jl('liability_booking_dp', d.branch_id, v_net, 0), public.jl('vat_payable', d.branch_id, d.vat_amount, 0),
                        public.jl(public.ledger_tender(d.refund_method), d.branch_id, 0, d.amount)), NULL, NULL, NULL);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
-- A DP that carries VAT waits for the tax adviser's written answer, whichever way it is taken.
CREATE FUNCTION public.booking_deposits_vat_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.vat_amount > 0 THEN
    PERFORM public.feature_gate_lock('deposit_vat');
    IF NOT public.feature_gate_open('deposit_vat') THEN
      RAISE EXCEPTION 'ERR_GATE_CLOSED: deposit_vat' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_deposits_vat_gate() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER booking_deposits_vat_gate BEFORE INSERT ON public.booking_deposits FOR EACH ROW EXECUTE FUNCTION public.booking_deposits_vat_gate();--> statement-breakpoint
ALTER TABLE public.booking_deposits ENABLE ALWAYS TRIGGER booking_deposits_vat_gate;--> statement-breakpoint
-- ── 2. Supplier write-off ──────────────────────────────────────────────────────────────────────────────────────
-- Finance asks; the owner decides in Persetujuan, or writes off alone with a reason. The expectation closes at the decision.
CREATE FUNCTION public.supplier_write_off_close(p_tenant uuid, p_request uuid, p_staff uuid, p_role text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r public.supplier_write_off_requests;
  e public.supplier_credit_expectations;
BEGIN
  SELECT * INTO r FROM public.supplier_write_off_requests x WHERE x.tenant_id = p_tenant AND x.id = p_request;
  SELECT * INTO e FROM public.supplier_credit_expectations x WHERE x.tenant_id = p_tenant AND x.return_id = r.return_id FOR UPDATE;
  IF e.state <> 'expected' THEN -- the credit note came first
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: expectation %', e.state USING ERRCODE = '55000';
  END IF;
  UPDATE public.supplier_credit_expectations SET state = 'written_off', closed_reason = btrim(r.reason), closed_by = p_staff, closed_as = p_role, closed_at = clock_timestamp()
   WHERE tenant_id = e.tenant_id AND id = e.id;
  PERFORM public.audit_append('money_correction', 'supplier_return', r.return_id, 'success', 'credit_expectation_written_off');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (r.branch_id, 'SupplierCreditWrittenOff', 'supplier_return', r.return_id, jsonb_build_object('return_id', r.return_id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_write_off_close(uuid, uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.supplier_write_off_request(p_key text, p_return uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['finance','owner'], 'operations', NULL);
  e public.supplier_credit_expectations;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
  v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR length(v_reason) NOT BETWEEN 10 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO e FROM public.supplier_credit_expectations x WHERE x.tenant_id = a.tenant_id AND x.return_id = p_return FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: return not found' USING ERRCODE = 'P0002';
  END IF;
  IF e.state <> 'expected' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: expectation %', e.state USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.supplier_write_off_requests r WHERE r.tenant_id = a.tenant_id AND r.return_id = p_return AND r.state = 'pending') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: write_off_pending' USING ERRCODE = '55000';
  END IF;
  v_approval := CASE WHEN a.role = 'owner' THEN public.approval_owner_self('supplier_write_off', 'supplier_write_off_request', v_id, v_reason, e.branch_id, e.amount)
                     ELSE public.approval_request('supplier_write_off', 'supplier_write_off_request', v_id, v_reason, e.branch_id, e.amount) END;
  BEGIN
    INSERT INTO public.supplier_write_off_requests (id, tenant_id, branch_id, supplier_id, return_id, amount, reason, state, approval_id, command_key, requested_by, requested_as, closed_at)
    VALUES (v_id, e.tenant_id, e.branch_id, e.supplier_id, e.return_id, e.amount, v_reason, CASE WHEN a.role = 'owner' THEN 'approved' ELSE 'pending' END, v_approval, p_key, a.staff_id, a.role,
            CASE WHEN a.role = 'owner' THEN clock_timestamp() END);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a request with this key exists' USING ERRCODE = '23505';
  END;
  IF a.role = 'owner' THEN
    PERFORM public.supplier_write_off_close(a.tenant_id, v_id, a.staff_id, a.role);
  ELSE
    PERFORM public.audit_append('money_correction', 'supplier_return', p_return, 'success', 'supplier_write_off_requested');
  END IF;
  RETURN jsonb_build_object('request_id', v_id, 'approval_id', v_approval, 'state', CASE WHEN a.role = 'owner' THEN 'approved' ELSE 'pending' END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_write_off_request(text, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.supplier_write_off_request(text, uuid, text) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.supplier_write_off_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid;
BEGIN
  IF NEW.type <> 'supplier_write_off' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  UPDATE public.supplier_write_off_requests SET state = NEW.state, closed_at = clock_timestamp()
   WHERE tenant_id = NEW.tenant_id AND approval_id = NEW.id AND state = 'pending' RETURNING id INTO v_id;
  IF v_id IS NOT NULL AND NEW.state = 'approved' THEN
    PERFORM public.supplier_write_off_close(NEW.tenant_id, v_id, NEW.decided_by, NEW.decided_as);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_write_off_sync() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER approvals_supplier_write_off_sync AFTER UPDATE OF state ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.supplier_write_off_sync();--> statement-breakpoint
ALTER TABLE public.approvals ENABLE ALWAYS TRIGGER approvals_supplier_write_off_sync;--> statement-breakpoint

-- The 0084 command let finance make any amount disappear alone. It stays callable and refuses (a page from before this migration may still send it).
CREATE OR REPLACE FUNCTION public.supplier_credit_expectation_write_off(p_return uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.stock_actor(ARRAY['finance'], 'operations', NULL);
  RAISE EXCEPTION 'ERR_FORBIDDEN: owner_approval_needed' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
CREATE FUNCTION public.ledger_rule_supplier_write_off(p_tenant uuid, p_return uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.supplier_credit_expectations;
BEGIN
  SELECT * INTO e FROM public.supplier_credit_expectations x WHERE x.tenant_id = p_tenant AND x.return_id = p_return;
  IF e.id IS NULL OR e.state <> 'written_off' THEN
    RETURN NULL;
  END IF;
  PERFORM public.ledger_rule_supplier_returned(p_tenant, p_return, NULL); -- the debt first
  RETURN public.ledger_post(p_tenant, 'auto', 'supplier_credit_written_off:' || e.id, 'SupplierCreditWrittenOff', 'supplier_return', e.return_id, p_event,
    public.tax_local_date(p_tenant, e.closed_at, e.branch_id),
    jsonb_build_array(public.jl('bad_debt_expense', e.branch_id, e.amount, 0), public.jl('supplier_receivable', e.branch_id, 0, e.amount)), NULL, NULL, NULL);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_supplier_write_off(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- ── 3. Supplier credit note ────────────────────────────────────────────────────────────────────────────────────
-- supplier_credit_note_record (from 0084_payables.sql): a late note on a written-off return; an event for its posting
CREATE OR REPLACE FUNCTION public.supplier_credit_note_record(p_key text, p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.payables_actor(ARRAY['purchasing','finance'], p_branch);
  v_amount bigint := public.payables_money(p -> 'amount');
  v_tax bigint := coalesce(CASE WHEN p ? 'tax_amount' THEN CASE WHEN jsonb_typeof(p -> 'tax_amount') = 'number' AND (p ->> 'tax_amount') ~ '^[0-9]{1,18}$'
                                                          THEN (p ->> 'tax_amount')::numeric END END, 0);
  e public.supplier_credit_expectations;
  v_supplier uuid;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'supplier_id' - 'number' - 'amount' - 'tax_amount' - 'issued_on' - 'return_id' - 'invoice_id' <> '{}'::jsonb
     OR coalesce(p ->> 'number', '') !~ '^[A-Za-z0-9][A-Za-z0-9./ -]{0,39}$' OR v_amount IS NULL OR v_tax IS NULL OR v_tax > v_amount
     OR public.payables_date(p ->> 'issued_on') IS NULL OR (p ? 'return_id') = (p ? 'invoice_id')
     OR coalesce(p ->> 'supplier_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR coalesce(p ->> 'return_id', p ->> 'invoice_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: credit note' USING ERRCODE = '22023';
  END IF;
  v_supplier := (p ->> 'supplier_id')::uuid;
  IF p ? 'return_id' THEN
    SELECT * INTO e FROM public.supplier_credit_expectations x WHERE x.tenant_id = a.tenant_id AND x.return_id = (p ->> 'return_id')::uuid FOR UPDATE;
    IF NOT FOUND OR e.branch_id <> a.branch_id OR e.supplier_id <> v_supplier THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: return not found' USING ERRCODE = 'P0002';
    END IF;
    IF e.state = 'received' OR EXISTS (SELECT 1 FROM public.supplier_credit_notes c WHERE c.tenant_id = a.tenant_id AND c.return_id = e.return_id AND c.state = 'live') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: expectation received' USING ERRCODE = '55000';
    END IF;
    -- 0256: a credit that still came after the write-off is recorded on the same return, by finance; the loss is taken back by its posting
    IF e.state = 'written_off' AND a.role <> 'finance' THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: written_off_finance' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM public.supplier_invoices i WHERE i.tenant_id = a.tenant_id AND i.id = (p ->> 'invoice_id')::uuid
                     AND i.branch_id = a.branch_id AND i.supplier_id = v_supplier AND i.state <> 'reversed') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  BEGIN
    INSERT INTO public.supplier_credit_notes (tenant_id, branch_id, supplier_id, number, amount, tax_amount, available_amount, source_kind, return_id, invoice_id, issued_on,
                                              command_key, recorded_by, recorded_as)
    VALUES (a.tenant_id, a.branch_id, v_supplier, btrim(p ->> 'number'), v_amount, v_tax, v_amount, CASE WHEN p ? 'return_id' THEN 'return' ELSE 'invoice' END,
            (p ->> 'return_id')::uuid, (p ->> 'invoice_id')::uuid, p ->> 'issued_on', p_key, a.staff_id, a.role)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    IF EXISTS (SELECT 1 FROM public.supplier_credit_notes c WHERE c.tenant_id = a.tenant_id AND c.command_key = p_key) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a credit note with this key exists' USING ERRCODE = '23505';
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: duplicate_credit_note_number' USING ERRCODE = '55000';
  END;
  IF e.id IS NOT NULL AND e.state = 'expected' THEN
    UPDATE public.supplier_credit_expectations SET state = 'received', credit_note_id = v_id, closed_by = a.staff_id, closed_as = a.role, closed_at = clock_timestamp()
     WHERE tenant_id = e.tenant_id AND id = e.id;
  END IF;
  PERFORM public.audit_append('money_correction', 'supplier_credit_note', v_id, 'success', 'supplier_credit_note_recorded');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.branch_id, 'SupplierCreditNoteRecorded', 'supplier_credit_note', v_id, jsonb_build_object('credit_note_id', v_id));
  RETURN v_id;
END
$$;--> statement-breakpoint
-- What the supplier owes becomes the amount of the note: the goods returned stand there at their stock cost, so the difference is a purchase price
-- difference; a note without a return (price correction) creates the whole debt; a note after a write-off takes the loss back up to what was written off.
-- VAT: a clinic that is not PKP keeps supplier VAT in its cost, so both amounts include it. For a PKP clinic the VAT of the note stands in cost too, until
-- finance records it as an input VAT correction (ledger_rule_vat_input moves it), so the books and the VAT records change together.
CREATE FUNCTION public.ledger_rule_supplier_credit_note(p_tenant uuid, p_note uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  n public.supplier_credit_notes;
  e public.supplier_credit_expectations;
  v_day date;
  v_loss bigint := 0;
  v_held bigint := 0;
  v_diff bigint;
BEGIN
  SELECT * INTO n FROM public.supplier_credit_notes x WHERE x.tenant_id = p_tenant AND x.id = p_note;
  v_day := public.tax_local_date(p_tenant, n.recorded_at, n.branch_id);
  IF n.id IS NULL OR v_day < public.ledger_rule_since('supplier_credit') THEN
    RETURN NULL;
  END IF;
  IF n.return_id IS NOT NULL THEN
    PERFORM public.ledger_rule_supplier_returned(p_tenant, n.return_id, NULL); -- the debt first
    SELECT * INTO e FROM public.supplier_credit_expectations x WHERE x.tenant_id = p_tenant AND x.return_id = n.return_id;
    IF e.state = 'written_off' AND e.closed_at <= n.recorded_at THEN
      v_loss := least(n.amount, e.amount);
    ELSE
      v_held := e.amount;
    END IF;
  END IF;
  v_diff := n.amount - v_held - v_loss; -- above 0: the supplier credits more than the goods stood for
  RETURN public.ledger_post(p_tenant, 'auto', 'supplier_credit_noted:' || n.id, 'SupplierCreditNoteRecorded', 'supplier_credit_note', n.id, p_event, v_day,
    jsonb_build_array(public.jl('supplier_receivable', n.branch_id, greatest(n.amount - v_held, 0), greatest(v_held - n.amount, 0)),
                      public.jl('bad_debt_expense', n.branch_id, 0, v_loss),
                      public.jl('purchase_price_variance', n.branch_id, greatest(-v_diff, 0), greatest(v_diff, 0))), NULL, NULL, NULL);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_supplier_credit_note(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- The supplier pays the credit back instead of deducting it: a bank receipt against the same debt. Finance.
CREATE FUNCTION public.supplier_credit_refund_record(p_key text, p_credit_note uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['finance'], 'operations', NULL);
  c public.supplier_credit_notes;
  v_amount bigint := public.payables_money(p -> 'amount');
  v_on date := public.payables_date(p ->> 'received_on');
  v_id uuid;
BEGIN
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'amount' - 'received_on' - 'reference' <> '{}'::jsonb OR v_amount IS NULL
     OR coalesce(p ->> 'reference', '') !~ '^[A-Za-z0-9][A-Za-z0-9./ -]{0,39}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: supplier refund' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO c FROM public.supplier_credit_notes x WHERE x.tenant_id = a.tenant_id AND x.id = p_credit_note FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: credit note not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_on IS NULL OR v_on > public.stock_local_date(a.tenant_id, c.branch_id, clock_timestamp()) OR v_on < c.issued_on::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: received_on' USING ERRCODE = '22023';
  END IF;
  IF c.state <> 'live' OR v_amount > c.available_amount THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: above_available' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.supplier_credit_refunds (tenant_id, branch_id, supplier_id, credit_note_id, amount, received_on, reference, command_key, recorded_by)
    VALUES (c.tenant_id, c.branch_id, c.supplier_id, c.id, v_amount, v_on, p ->> 'reference', p_key, a.staff_id) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a refund with this key exists' USING ERRCODE = '23505';
  END;
  UPDATE public.supplier_credit_notes SET available_amount = available_amount - v_amount WHERE tenant_id = c.tenant_id AND id = c.id;
  PERFORM public.audit_append('money_correction', 'supplier_credit_note', c.id, 'success', 'supplier_credit_refunded');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (c.branch_id, 'SupplierCreditRefunded', 'supplier_credit_note', c.id, jsonb_build_object('refund_id', v_id));
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_credit_refund_record(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.supplier_credit_refund_record(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.ledger_rule_supplier_credit_refund(p_tenant uuid, p_refund uuid, p_reversed boolean, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r public.supplier_credit_refunds;
  v_id uuid;
BEGIN
  SELECT * INTO r FROM public.supplier_credit_refunds x WHERE x.tenant_id = p_tenant AND x.id = p_refund;
  IF r.id IS NULL THEN
    RETURN NULL;
  END IF;
  v_id := public.ledger_post(p_tenant, 'auto', 'supplier_credit_refunded:' || r.id, 'SupplierCreditRefunded', 'supplier_credit_refund', r.id, CASE WHEN NOT p_reversed THEN p_event END,
    r.received_on, jsonb_build_array(public.jl('bank', r.branch_id, r.amount, 0), public.jl('supplier_receivable', r.branch_id, 0, r.amount)), NULL, NULL, NULL);
  IF NOT p_reversed OR r.state <> 'reversed' THEN
    RETURN v_id;
  END IF;
  RETURN public.ledger_mirror(p_tenant, (SELECT e.id FROM public.journal_entries e WHERE e.tenant_id = p_tenant AND e.posting_key = 'supplier_credit_refunded:' || r.id),
    'supplier_credit_refund_reversed:' || r.id, 'SupplierCreditRefundReversed', 'supplier_credit_refund', r.id, p_event,
    public.tax_local_date(p_tenant, r.reversed_at, r.branch_id), 'Uang kembali dari pemasok dibatalkan');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_supplier_credit_refund(uuid, uuid, boolean, uuid) FROM PUBLIC;--> statement-breakpoint
-- supplier_payable_reverse (from 0100_expenses.sql): money back from the supplier can be taken back; a note taken back frees its return
CREATE OR REPLACE FUNCTION public.supplier_payable_reverse(p_kind text, p_id uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  -- the actor lock first, before any row is read (review 2665ab81 P1-1)
  a record := public.stock_actor(CASE WHEN p_kind = 'invoice' THEN ARRAY['purchasing','finance'] ELSE ARRAY['finance'] END, 'operations', NULL);
  inv public.supplier_invoices;
  pm public.supplier_payments;
  c public.supplier_credit_notes;
  v_x record;
  rf public.supplier_credit_refunds;
BEGIN
  IF p_kind NOT IN ('invoice','payment','credit_note','credit_refund') OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reversal' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'invoice' THEN
    SELECT * INTO inv FROM public.supplier_invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
    END IF;
    IF inv.kind = 'expense' THEN -- T-084: an expense owns its payable; reverse the expense (expense_reverse)
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: expense_invoice' USING ERRCODE = '55000';
    END IF;
    IF inv.state <> 'open' OR inv.paid_amount <> 0 OR inv.credited_amount <> 0 THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice_settled' USING ERRCODE = '55000';
    END IF;
    UPDATE public.supplier_invoices SET state = 'reversed', reversed_at = clock_timestamp(), reversed_by = a.staff_id, reverse_reason = btrim(p_reason)
     WHERE tenant_id = inv.tenant_id AND id = inv.id;
    UPDATE public.supplier_invoice_lines SET reversed = true WHERE tenant_id = inv.tenant_id AND invoice_id = inv.id;
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (inv.branch_id, 'SupplierInvoiceReversed', 'supplier_invoice', inv.id, jsonb_build_object('invoice_id', inv.id));
  ELSIF p_kind = 'payment' THEN
    SELECT * INTO pm FROM public.supplier_payments x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: payment not found' USING ERRCODE = 'P0002';
    END IF;
    IF pm.state <> 'live' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: payment reversed' USING ERRCODE = '55000';
    END IF;
    PERFORM 1 FROM public.supplier_invoices i WHERE i.tenant_id = pm.tenant_id
       AND i.id IN (SELECT x.invoice_id FROM public.supplier_payment_allocations x WHERE x.tenant_id = pm.tenant_id AND x.payment_id = pm.id AND NOT x.reversed) ORDER BY i.id FOR UPDATE;
    FOR v_x IN SELECT x.id, x.invoice_id, x.amount FROM public.supplier_payment_allocations x WHERE x.tenant_id = pm.tenant_id AND x.payment_id = pm.id AND NOT x.reversed ORDER BY x.invoice_id, x.id LOOP
      UPDATE public.supplier_payment_allocations SET reversed = true WHERE tenant_id = pm.tenant_id AND id = v_x.id;
      UPDATE public.supplier_invoices SET paid_amount = paid_amount - v_x.amount, state = 'open' WHERE tenant_id = pm.tenant_id AND id = v_x.invoice_id;
    END LOOP;
    UPDATE public.supplier_payments SET state = 'reversed', allocated_amount = 0, reversed_at = clock_timestamp(), reversed_by = a.staff_id, reverse_reason = btrim(p_reason)
     WHERE tenant_id = pm.tenant_id AND id = pm.id;
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (pm.branch_id, 'SupplierPaymentReversed', 'supplier_payment', pm.id, jsonb_build_object('payment_id', pm.id));
  ELSIF p_kind = 'credit_refund' THEN -- 0256
    SELECT x.credit_note_id INTO v_x FROM public.supplier_credit_refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: refund not found' USING ERRCODE = 'P0002';
    END IF;
    PERFORM 1 FROM public.supplier_credit_notes x WHERE x.tenant_id = a.tenant_id AND x.id = v_x.credit_note_id FOR UPDATE; -- the note first, as the receipt of a refund does
    SELECT * INTO rf FROM public.supplier_credit_refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
    IF rf.state <> 'live' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund reversed' USING ERRCODE = '55000';
    END IF;
    UPDATE public.supplier_credit_refunds SET state = 'reversed', reversed_at = clock_timestamp(), reversed_by = a.staff_id, reverse_reason = btrim(p_reason)
     WHERE tenant_id = rf.tenant_id AND id = rf.id;
    UPDATE public.supplier_credit_notes SET available_amount = available_amount + rf.amount WHERE tenant_id = rf.tenant_id AND id = rf.credit_note_id;
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (rf.branch_id, 'SupplierCreditRefundReversed', 'supplier_credit_note', rf.credit_note_id, jsonb_build_object('refund_id', rf.id));
  ELSE
    SELECT * INTO c FROM public.supplier_credit_notes x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: credit note not found' USING ERRCODE = 'P0002';
    END IF;
    IF c.state <> 'live' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: credit note reversed' USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM public.supplier_credit_refunds x WHERE x.tenant_id = c.tenant_id AND x.credit_note_id = c.id AND x.state = 'live') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: credit_refunded' USING ERRCODE = '55000'; -- 0256: the money received is taken back first
    END IF;
    PERFORM 1 FROM public.supplier_invoices i WHERE i.tenant_id = c.tenant_id
       AND i.id IN (SELECT x.invoice_id FROM public.supplier_credit_applications x WHERE x.tenant_id = c.tenant_id AND x.credit_note_id = c.id AND NOT x.reversed) ORDER BY i.id FOR UPDATE;
    FOR v_x IN SELECT x.id, x.invoice_id, x.amount FROM public.supplier_credit_applications x WHERE x.tenant_id = c.tenant_id AND x.credit_note_id = c.id AND NOT x.reversed ORDER BY x.invoice_id, x.id LOOP
      UPDATE public.supplier_credit_applications SET reversed = true WHERE tenant_id = c.tenant_id AND id = v_x.id;
      UPDATE public.supplier_invoices SET credited_amount = credited_amount - v_x.amount, state = 'open' WHERE tenant_id = c.tenant_id AND id = v_x.invoice_id;
    END LOOP;
    UPDATE public.supplier_credit_notes SET state = 'reversed', available_amount = 0, reversed_at = clock_timestamp(), reversed_by = a.staff_id, reverse_reason = btrim(p_reason)
     WHERE tenant_id = c.tenant_id AND id = c.id;
    -- 0256: its return waits for the right note again
    UPDATE public.supplier_credit_expectations SET state = 'expected', credit_note_id = NULL, closed_by = NULL, closed_as = NULL, closed_at = NULL
     WHERE tenant_id = c.tenant_id AND return_id = c.return_id AND state = 'received' AND credit_note_id = c.id;
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (c.branch_id, 'SupplierCreditReversed', 'supplier_credit_note', c.id, jsonb_build_object('credit_note_id', c.id));
  END IF;
  PERFORM public.audit_append('money_correction', 'supplier_' || p_kind, p_id, 'success', 'supplier_' || p_kind || '_reversed');
END
$$;--> statement-breakpoint
-- ledger_rule_reversal (from 0232_product_bill.sql): a credit note taken back mirrors its own entry too
CREATE OR REPLACE FUNCTION public.ledger_rule_reversal(p_tenant uuid, p_type text, p_id uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  o record;
  v_last uuid;
  iv public.invoices;
  si public.supplier_invoices;
  cn public.supplier_credit_notes;
BEGIN
  IF p_type = 'InvoiceVoided' THEN
    SELECT * INTO iv FROM public.invoices x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    -- the originals first, from their facts: a consultation fee charged on this invoice, any allocation to its lines
    PERFORM public.ledger_rule_consultation_charged(p_tenant, l.id, NULL) FROM public.invoice_lines l
      WHERE l.tenant_id = p_tenant AND l.invoice_id = iv.id ORDER BY l.id;
    PERFORM public.ledger_rule_payment_allocated(p_tenant, a.id, NULL)
       FROM public.payment_allocations a JOIN public.invoice_lines l ON l.tenant_id = a.tenant_id AND l.id = a.invoice_line_id
      WHERE a.tenant_id = p_tenant AND l.invoice_id = iv.id ORDER BY a.id;
    -- S7-DIFF = A: a line of this invoice delivered (before the void) by a counted single treatment — its (execution, line) performance entry,
    -- valued at this line, is posted from the facts first, then mirrored below. Same line match as ledger_rule_treatment_finished.
    PERFORM public.ledger_rule_treatment_line(p_tenant, x.id, l.id, NULL)
       FROM public.invoice_lines l JOIN public.treatment_executions x ON x.tenant_id = l.tenant_id AND x.visit_id = iv.visit_id
      WHERE l.tenant_id = p_tenant AND l.invoice_id = iv.id AND NOT iv.consultation AND l.substitution_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)
        AND x.state = 'finished' AND x.counted AND x.finished_at <= iv.voided_at AND NOT public.package_execution_covered(p_tenant, x.id)
        AND (l.plan_item_id = x.plan_item_id OR l.plan_item_id IS NULL AND l.item_id = public.package_plan_service(x.tenant_id, x.plan_item_id)
                                                AND NOT public.addition_of_visit(x.tenant_id, x.visit_id, x.plan_item_id))
      ORDER BY l.id, x.id;
  -- T-105 G-Q4 S1 >>
    -- a linked line of this invoice whose selection product was handed over before the void: its coordinated entry, valued at this line,
    -- from the facts first, then mirrored below at voided_at (the re-billed line posts its own once)
    PERFORM public.ledger_rule_product_line(p_tenant, d.id, l.id, 'product_handed:' || d.id || ':' || l.id, NULL)
       FROM public.invoice_lines l JOIN public.dispensings d ON d.tenant_id = l.tenant_id AND (d.selection_item_id = l.selection_item_id OR d.id = l.dispensing_id)
      WHERE l.tenant_id = p_tenant AND l.invoice_id = iv.id AND d.state = 'handed' AND d.handed_at <= iv.voided_at
      ORDER BY l.id, d.id;
    FOR o IN SELECT e.id FROM public.journal_entries e
              WHERE e.tenant_id = p_tenant AND e.kind = 'auto' AND e.source_kind = 'dispensing' AND e.posting_key ~ '^product_handed:[0-9a-f-]{36}:[0-9a-f-]{36}$'
                AND right(e.posting_key, 36)::uuid IN (SELECT l.id FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.invoice_id = p_id)
              ORDER BY e.posted_at, e.id LOOP
      v_last := coalesce(public.ledger_mirror(p_tenant, o.id, 'invoice_voided:' || o.id, 'InvoiceVoided', 'invoice', p_id, p_event,
                                              public.tax_local_date(p_tenant, iv.voided_at, iv.branch_id), 'Invoice dibatalkan'), v_last);
    END LOOP;
  -- T-105 G-Q4 S1 <<
    FOR o IN SELECT e.id, e.posting_key FROM public.journal_entries e
              WHERE e.tenant_id = p_tenant AND e.kind = 'auto' AND (
                    e.source_kind = 'payment_allocation' AND e.source_id IN (SELECT a.id FROM public.payment_allocations a JOIN public.invoice_lines l ON l.tenant_id = a.tenant_id AND l.id = a.invoice_line_id
                                                                            WHERE a.tenant_id = p_tenant AND l.invoice_id = p_id)
                 OR e.source_kind = 'invoice_line' AND e.source_id IN (SELECT l.id FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.invoice_id = p_id)
                 OR e.source_kind = 'treatment_execution' AND e.posting_key ~ '^treatment_finished:[0-9a-f-]{36}:[0-9a-f-]{36}$'
                    AND right(e.posting_key, 36)::uuid IN (SELECT l.id FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.invoice_id = p_id))
              ORDER BY e.posted_at, e.id LOOP
      v_last := coalesce(public.ledger_mirror(p_tenant, o.id, 'invoice_voided:' || o.id, 'InvoiceVoided', 'invoice', p_id, p_event,
                                              public.tax_local_date(p_tenant, iv.voided_at, iv.branch_id), 'Invoice dibatalkan'), v_last);
    END LOOP;
    RETURN v_last;
  ELSIF p_type = 'SupplierInvoiceReversed' THEN
    SELECT * INTO si FROM public.supplier_invoices x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    PERFORM public.ledger_rule_supplier_invoice(p_tenant, si.id, NULL);
    RETURN public.ledger_mirror(p_tenant, (SELECT e.id FROM public.journal_entries e WHERE e.tenant_id = p_tenant AND e.posting_key = 'supplier_invoice:' || si.id),
      'supplier_invoice_reversed:' || si.id, 'SupplierInvoiceReversed', 'supplier_invoice', si.id, p_event,
      public.tax_local_date(p_tenant, si.reversed_at, si.branch_id), 'Tagihan pemasok dibatalkan');
  ELSIF p_type = 'SupplierCreditReversed' THEN
    SELECT * INTO cn FROM public.supplier_credit_notes x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    PERFORM public.ledger_rule_supplier_credit_note(p_tenant, cn.id, NULL); -- 0256: the note's own entry, then its applications
    v_last := public.ledger_mirror(p_tenant, (SELECT e.id FROM public.journal_entries e WHERE e.tenant_id = p_tenant AND e.posting_key = 'supplier_credit_noted:' || cn.id),
      'supplier_credit_note_reversed:' || cn.id, 'SupplierCreditReversed', 'supplier_credit_note', cn.id, p_event,
      public.tax_local_date(p_tenant, cn.reversed_at, cn.branch_id), 'Nota kredit pemasok dibatalkan');
    PERFORM public.ledger_rule_supplier_credit(p_tenant, cn.id, NULL, NULL);
    FOR o IN SELECT e.id FROM public.journal_entries e JOIN public.supplier_credit_applications x ON x.tenant_id = e.tenant_id AND e.posting_key = 'supplier_credit_applied:' || x.id
              WHERE e.tenant_id = p_tenant AND x.credit_note_id = cn.id ORDER BY e.id LOOP
      v_last := coalesce(public.ledger_mirror(p_tenant, o.id, 'supplier_credit_reversed:' || o.id, 'SupplierCreditReversed', 'supplier_credit_note', cn.id, p_event,
                                              public.tax_local_date(p_tenant, cn.reversed_at, cn.branch_id), 'Nota kredit pemasok dibatalkan'), v_last);
    END LOOP;
    RETURN v_last;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
-- ── 4. A product handed over without a bill ────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.handover_cost(p_tenant uuid, p_dispensing uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT -coalesce((SELECT sum(mv.value) FROM public.stock_movements m JOIN public.stock_movement_values mv ON mv.tenant_id = m.tenant_id AND mv.movement_id = m.id
                     WHERE m.tenant_id = p_tenant AND m.source_kind = 'dispensing' AND m.source_id = p_dispensing AND m.kind = 'dispense'), 0)::bigint
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.handover_cost(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- Still open: a selection product handed over, on no live bill by its own link (as ledger_handover_exceptions counts it) and not settled.
CREATE FUNCTION public.handover_open(p_tenant uuid, p_dispensing uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.id = p_dispensing AND d.state = 'handed' AND d.selection_item_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                     WHERE l.tenant_id = d.tenant_id AND (l.selection_item_id = d.selection_item_id OR l.dispensing_id = d.id) AND i.state = 'issued')
    AND NOT public.dispensing_covered(d.tenant_id, d.id)) -- inside a package or a treatment: its cost is booked already
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.handover_open(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- The bill lines a hand-over may be attached to: issued, the same patient and product, linked to nothing and used by no other settlement.
CREATE FUNCTION public.handover_lines(p_tenant uuid, p_dispensing uuid) RETURNS TABLE (line_id uuid, number text, issued_at timestamptz, quantity integer)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT l.id, i.number, i.issued_at, l.quantity
    FROM public.dispensings d JOIN public.selection_items si ON si.tenant_id = d.tenant_id AND si.id = d.selection_item_id
    JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
    JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.item_id = cv.item_id JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
   WHERE d.tenant_id = p_tenant AND d.id = p_dispensing AND i.state = 'issued' AND i.patient_id IS NOT NULL
     AND public.patient_canonical(i.tenant_id, i.patient_id) = public.patient_canonical(d.tenant_id, d.patient_id)
     AND l.selection_item_id IS NULL AND l.dispensing_id IS NULL AND NOT public.line_undone(l)
     AND NOT EXISTS (SELECT 1 FROM public.dispensings o WHERE o.tenant_id = l.tenant_id AND o.invoice_line_id = l.id)
     AND NOT EXISTS (SELECT 1 FROM public.handover_settlements s WHERE s.tenant_id = l.tenant_id AND s.invoice_line_id = l.id AND s.state IN ('pending','posted'))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.handover_lines(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.handover_settle(p_key text, p_dispensing uuid, p_cause text, p_note text, p_line uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['finance']);
  d public.dispensings;
  v_id uuid := public.uuid_generate_v7();
  v_note text := btrim(coalesce(p_note, ''));
  v_cost bigint;
  v_approval uuid;
BEGIN
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR coalesce(p_cause, '') NOT IN ('billed_unlinked','never_billed','partial_unit','free_or_lost') OR length(v_note) NOT BETWEEN 10 AND 500
     OR p_cause = 'billed_unlinked' AND p_line IS NULL OR p_cause IN ('never_billed','free_or_lost') AND p_line IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: settlement' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO d FROM public.dispensings x WHERE x.tenant_id = a.tenant_id AND x.id = p_dispensing FOR UPDATE;
  IF d.id IS NULL OR d.state <> 'handed' OR d.selection_item_id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: hand-over not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.handover_settlements s WHERE s.tenant_id = d.tenant_id AND s.dispensing_id = d.id AND s.state IN ('pending','posted')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_settled' USING ERRCODE = '55000';
  END IF;
  IF NOT public.handover_open(d.tenant_id, d.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_billed' USING ERRCODE = '55000';
  END IF;
  IF p_cause = 'never_billed' AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = d.tenant_id AND v.id = d.visit_id AND v.closed_at IS NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_open' USING ERRCODE = '55000'; -- it can still be billed normally
  END IF;
  IF p_cause = 'partial_unit' AND d.quantity = trunc(d.quantity) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: whole_units' USING ERRCODE = '22023';
  END IF;
  IF p_line IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.handover_lines(d.tenant_id, d.id) l WHERE l.line_id = p_line) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: bill_line' USING ERRCODE = '22023';
  END IF;
  v_cost := public.handover_cost(d.tenant_id, d.id);
  IF p_cause = 'free_or_lost' THEN
    v_approval := public.approval_request('handover_settlement', 'handover_settlement', v_id, v_note, d.branch_id, v_cost);
  END IF;
  BEGIN
    INSERT INTO public.handover_settlements (id, tenant_id, branch_id, dispensing_id, cause, note, invoice_line_id, cost, state, approval_id, command_key, requested_by, closed_at)
    VALUES (v_id, d.tenant_id, d.branch_id, d.id, p_cause, v_note, p_line, v_cost, CASE WHEN v_approval IS NULL THEN 'posted' ELSE 'pending' END, v_approval, p_key, a.staff_id,
            CASE WHEN v_approval IS NULL THEN clock_timestamp() END);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a settlement with this key exists' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('money_correction', 'handover_settlement', v_id, 'success', CASE WHEN v_approval IS NULL THEN 'handover_settled' ELSE 'handover_settlement_requested' END);
  IF v_approval IS NULL THEN
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (d.branch_id, 'HandoverSettled', 'handover_settlement', v_id, jsonb_build_object('settlement_id', v_id));
  END IF;
  RETURN jsonb_build_object('settlement_id', v_id, 'approval_id', v_approval, 'state', CASE WHEN v_approval IS NULL THEN 'posted' ELSE 'pending' END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.handover_settle(text, uuid, text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.handover_settle(text, uuid, text, text, uuid) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.handover_settlement_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  s public.handover_settlements;
BEGIN
  IF NEW.type <> 'handover_settlement' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO s FROM public.handover_settlements x WHERE x.tenant_id = NEW.tenant_id AND x.approval_id = NEW.id AND x.state = 'pending' FOR UPDATE;
  IF s.id IS NULL THEN
    RETURN NULL;
  END IF;
  IF NEW.state = 'approved' AND NOT public.handover_open(s.tenant_id, s.dispensing_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_billed' USING ERRCODE = '55000'; -- billed while it waited: its cost is posted with the bill
  END IF;
  UPDATE public.handover_settlements SET state = CASE NEW.state WHEN 'approved' THEN 'posted' ELSE NEW.state END, closed_at = clock_timestamp() WHERE tenant_id = s.tenant_id AND id = s.id;
  IF NEW.state = 'approved' THEN
    PERFORM public.audit_append('money_correction', 'handover_settlement', s.id, 'success', 'handover_settled');
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (s.branch_id, 'HandoverSettled', 'handover_settlement', s.id, jsonb_build_object('settlement_id', s.id));
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.handover_settlement_sync() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER approvals_handover_settlement_sync AFTER UPDATE OF state ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.handover_settlement_sync();--> statement-breakpoint
ALTER TABLE public.approvals ENABLE ALWAYS TRIGGER approvals_handover_settlement_sync;--> statement-breakpoint

-- Only the cost, never a sale by guessing: sold but not linked, or a part of a unit, is cost of goods sold; given free or lost is waste.
CREATE FUNCTION public.ledger_rule_handover_settled(p_tenant uuid, p_settlement uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  s public.handover_settlements;
BEGIN
  SELECT * INTO s FROM public.handover_settlements x WHERE x.tenant_id = p_tenant AND x.id = p_settlement;
  IF s.id IS NULL OR s.state <> 'posted' THEN
    RETURN NULL;
  END IF;
  RETURN public.ledger_post(p_tenant, 'auto', 'handover_settled:' || s.id, 'HandoverSettled', 'dispensing', s.dispensing_id, p_event, public.tax_local_date(p_tenant, s.closed_at, s.branch_id),
    jsonb_build_array(public.jl(CASE s.cause WHEN 'free_or_lost' THEN 'waste_expense' ELSE 'cogs' END, s.branch_id, s.cost, 0), public.jl('inventory', s.branch_id, 0, s.cost)), NULL, NULL, NULL);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_handover_settled(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- ledger_rule_product_line (from 0232_product_bill.sql): the cost of a settled hand-over is booked once
CREATE OR REPLACE FUNCTION public.ledger_rule_product_line(p_tenant uuid, p_dispensing uuid, p_line uuid, p_key text, p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  d public.dispensings;
  l public.invoice_lines;
  v_net bigint;
  v_cogs bigint;
  v_vat bigint;
BEGIN
  SELECT * INTO d FROM public.dispensings x WHERE x.tenant_id = p_tenant AND x.id = p_dispensing;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = p_line;
  IF d.id IS NULL OR l.id IS NULL OR d.state <> 'handed' OR public.discount_pending(p_tenant, l.id) THEN
    RETURN NULL;
  END IF;
  v_cogs := -coalesce((SELECT sum(mv.value) FROM public.stock_movements m JOIN public.stock_movement_values mv ON mv.tenant_id = m.tenant_id AND mv.movement_id = m.id
                        WHERE m.tenant_id = p_tenant AND m.source_kind = 'dispensing' AND m.source_id = d.id AND m.kind = 'dispense'), 0);
  IF EXISTS (SELECT 1 FROM public.handover_settlements s WHERE s.tenant_id = p_tenant AND s.dispensing_id = d.id AND s.state = 'posted') THEN
    v_cogs := 0; -- 0256: its cost was booked when finance settled the hand-over; a later bill brings the sale only
  END IF;
  v_net := (SELECT s.net FROM public.line_group_state(p_tenant, l.id, d.id, CASE WHEN l.dispensing_id = d.id THEN ceil(d.quantity) ELSE d.quantity END, d.handed_at) s);
  -- r8 G-VAT-S1: the VAT first recognised by this hand-over (line_delivery of this dispensing) is credited here; the payment carries the rest
  v_vat := coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.object_kind = 'line' AND v.object_id = l.id
                       AND v.cause = 'line_delivery' AND v.source_id = d.id), 0);
  RETURN public.ledger_post(p_tenant, 'auto', p_key, 'ProductHandedOver', 'dispensing', d.id, p_event,
    public.tax_local_date(p_tenant, d.handed_at, d.branch_id),
    jsonb_build_array(public.jl('liability_paid_not_delivered', d.branch_id, v_net + v_vat, 0), public.jl('revenue_product', d.branch_id, 0, v_net),
                      public.jl('vat_payable', d.branch_id, 0, v_vat),
                      public.jl('cogs', d.branch_id, v_cogs, 0), public.jl('inventory', d.branch_id, 0, v_cogs)), NULL, NULL, NULL);
END
$function$;--> statement-breakpoint
-- ledger_handover_exceptions (from 0124_selection_link.sql): a settled hand-over left the open list
CREATE OR REPLACE FUNCTION public.ledger_handover_exceptions(p_from date, p_to date, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']);
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  IF p_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch' USING ERRCODE = 'P0002';
  END IF;
  RETURN (
    WITH h AS (
      SELECT (si.quantity <> trunc(si.quantity)) AS fractional
        FROM public.dispensings d JOIN public.selection_items si ON si.tenant_id = d.tenant_id AND si.id = d.selection_item_id
       WHERE d.tenant_id = a.tenant_id AND d.state = 'handed' -- the inner join on selection_items keeps visit selection rows only
         AND (p_branch IS NULL OR d.branch_id = p_branch)
         AND public.tax_local_date(d.tenant_id, d.handed_at, d.branch_id) BETWEEN p_from AND p_to
         AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                          WHERE l.tenant_id = d.tenant_id AND l.selection_item_id = d.selection_item_id AND i.state = 'issued')
         AND NOT EXISTS (SELECT 1 FROM public.handover_settlements s WHERE s.tenant_id = d.tenant_id AND s.dispensing_id = d.id AND s.state = 'posted')
         AND public.handover_open(d.tenant_id, d.id)) -- 0256
    SELECT jsonb_build_object('from', p_from, 'to', p_to, 'branch_id', p_branch, 'as_of', clock_timestamp(),
      'fractional', (SELECT count(*) FROM h WHERE fractional), 'unlinked', (SELECT count(*) FROM h WHERE NOT fractional)));
END
$$;--> statement-breakpoint
-- The list behind the count: what is still open (with the bill lines it may be attached to) and what was settled. No patient name: the branch, the day,
-- the product and the bill number identify it.
CREATE FUNCTION public.ledger_handover_list(p_from date, p_to date, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']);
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  IF p_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch' USING ERRCODE = 'P0002';
  END IF;
  RETURN (
    WITH h AS (
      SELECT d.id, d.branch_id, d.visit_id, d.handed_at, d.quantity, cv.name, s.state AS settlement, s.cause, s.note, s.cost, s.closed_at, s.requested_by, s.invoice_line_id
        FROM public.dispensings d JOIN public.selection_items si ON si.tenant_id = d.tenant_id AND si.id = d.selection_item_id
        JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
        LEFT JOIN public.handover_settlements s ON s.tenant_id = d.tenant_id AND s.dispensing_id = d.id AND s.state IN ('pending','posted')
       WHERE d.tenant_id = a.tenant_id AND d.state = 'handed' AND (p_branch IS NULL OR d.branch_id = p_branch)
         AND public.tax_local_date(d.tenant_id, d.handed_at, d.branch_id) BETWEEN p_from AND p_to
         AND (s.id IS NOT NULL OR public.handover_open(d.tenant_id, d.id)))
    SELECT jsonb_build_object('can_settle', a.role = 'finance',
      'open', coalesce((SELECT jsonb_agg(jsonb_build_object('dispensing_id', h.id, 'branch_id', h.branch_id, 'handed_at', h.handed_at, 'name', h.name, 'quantity', h.quantity,
                          'fractional', h.quantity <> trunc(h.quantity), 'cost', public.handover_cost(a.tenant_id, h.id), 'waiting', h.settlement IS NOT NULL,
                          'visit_open', EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.id = h.visit_id AND v.closed_at IS NULL),
                          'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('line_id', l.line_id, 'number', l.number, 'issued_at', l.issued_at, 'quantity', l.quantity) ORDER BY l.issued_at, l.line_id)
                                               FROM public.handover_lines(a.tenant_id, h.id) l), '[]'::jsonb)) ORDER BY h.handed_at, h.id)
                          FROM h WHERE h.settlement IS DISTINCT FROM 'posted'), '[]'::jsonb),
      'settled', coalesce((SELECT jsonb_agg(jsonb_build_object('dispensing_id', h.id, 'branch_id', h.branch_id, 'handed_at', h.handed_at, 'name', h.name, 'quantity', h.quantity, 'cost', h.cost,
                             'cause', h.cause, 'note', h.note, 'settled_at', h.closed_at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = h.requested_by),
                             'number', (SELECT i.number FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                         WHERE l.tenant_id = a.tenant_id AND l.id = h.invoice_line_id)) ORDER BY h.closed_at DESC, h.id)
                             FROM h WHERE h.settlement = 'posted'), '[]'::jsonb)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_handover_list(date, date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ledger_handover_list(date, date, uuid) TO clinic_app;--> statement-breakpoint
-- ── 5. Supplier VAT ────────────────────────────────────────────────────────────────────────────────────────────
-- supplier_invoice_record (from 0084_payables.sql): the supplier's VAT; without a credit it is part of the cost (ledger_rule_supplier_invoice books what is above the goods as price difference)
CREATE OR REPLACE FUNCTION public.supplier_invoice_record(p_key text, p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.payables_actor(ARRAY['purchasing','finance'], p_branch);
  s public.suppliers;
  v_date date := public.payables_date(p ->> 'invoice_date');
  v_due date;
  v_id uuid;
  v_r public.supplier_receipts;
  v_l jsonb;
  v_total bigint := 0;
  v_tax jsonb := p -> 'tax'; -- 0256: {amount, included, number?, date?}; added under the lines unless their prices include it
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'supplier_id' - 'number' - 'invoice_date' - 'due_date' - 'lines' - 'tax' <> '{}'::jsonb
     OR coalesce(p ->> 'number', '') !~ '^[A-Za-z0-9][A-Za-z0-9./ -]{0,39}$' OR v_date IS NULL
     OR p ? 'due_date' AND public.payables_date(p ->> 'due_date') IS NULL
     OR jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'lines') NOT BETWEEN 1 AND 200
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR x - 'receipt_id' - 'amount' <> '{}'::jsonb
                  OR coalesce(x ->> 'receipt_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  OR x ? 'amount' AND (jsonb_typeof(x -> 'amount') <> 'number' OR (x ->> 'amount') !~ '^[0-9]{1,18}$'))
     OR (SELECT count(DISTINCT x ->> 'receipt_id') <> count(*) FROM jsonb_array_elements(p -> 'lines') x) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: invoice' USING ERRCODE = '22023';
  END IF;
  IF v_tax IS NOT NULL AND (jsonb_typeof(v_tax) <> 'object' OR v_tax - 'amount' - 'included' - 'number' - 'date' <> '{}'::jsonb OR jsonb_typeof(v_tax -> 'included') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(v_tax -> 'amount') IS DISTINCT FROM 'number' OR (v_tax ->> 'amount') !~ '^[1-9][0-9]{0,12}$' OR (v_tax ->> 'amount')::bigint > 1000000000000
     OR (v_tax ? 'number') <> (v_tax ? 'date') OR v_tax ? 'number' AND (coalesce(v_tax ->> 'number', '') !~ '^[0-9][0-9.-]{12,29}$' OR public.payables_date(v_tax ->> 'date') IS NULL)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tax' USING ERRCODE = '22023';
  END IF;
  BEGIN
    SELECT * INTO s FROM public.suppliers x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'supplier_id')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: supplier' USING ERRCODE = '22023';
  END;
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: supplier not found' USING ERRCODE = 'P0002';
  END IF;
  v_due := coalesce(public.payables_date(p ->> 'due_date'), v_date + s.payment_terms_days);
  IF v_due < v_date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: due date' USING ERRCODE = '22023';
  END IF;
  -- A duplicate number (per supplier, ignoring case) is refused by supplier_invoices_number_key (handler below).
  -- Lock order: the receipts by id, then the (new) invoice. Lines are validated and totalled before the invoice is
  -- written (its total is frozen once inserted).
  PERFORM 1 FROM public.supplier_receipts r WHERE r.tenant_id = a.tenant_id
     AND r.id IN (SELECT (x ->> 'receipt_id')::uuid FROM jsonb_array_elements(p -> 'lines') x) ORDER BY r.id FOR UPDATE;
  FOR v_l IN SELECT x FROM jsonb_array_elements(p -> 'lines') x ORDER BY x ->> 'receipt_id' LOOP
    SELECT * INTO v_r FROM public.supplier_receipts r WHERE r.tenant_id = a.tenant_id AND r.id = (v_l ->> 'receipt_id')::uuid;
    IF v_r.id IS NULL OR v_r.branch_id <> a.branch_id OR v_r.supplier_id <> s.id THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: receipt not found' USING ERRCODE = 'P0002';
    END IF;
    IF EXISTS (SELECT 1 FROM public.supplier_invoice_lines l WHERE l.tenant_id = a.tenant_id AND l.receipt_id = v_r.id AND NOT l.reversed) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: receipt_already_invoiced' USING ERRCODE = '55000';
    END IF;
    v_total := v_total + coalesce((v_l ->> 'amount')::bigint, public.payables_grni(v_r));
  END LOOP;
  IF v_tax IS NOT NULL THEN
    IF (v_tax ->> 'amount')::bigint >= v_total THEN -- VAT is a part of the goods' price, never as much as it
      RAISE EXCEPTION 'ERR_INVALID_INPUT: tax' USING ERRCODE = '22023';
    END IF;
    v_total := v_total + CASE WHEN (v_tax ->> 'included')::boolean THEN 0 ELSE (v_tax ->> 'amount')::bigint END;
  END IF;
  IF v_total <= 0 OR v_total > 1000000000000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: an invoice totals above zero' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.supplier_invoices (tenant_id, branch_id, supplier_id, kind, number, invoice_date, due_date, total, command_key, recorded_by, recorded_as)
    VALUES (a.tenant_id, a.branch_id, s.id, 'purchase', btrim(p ->> 'number'), v_date::text, v_due::text, v_total, p_key, a.staff_id, a.role)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    IF EXISTS (SELECT 1 FROM public.supplier_invoices i WHERE i.tenant_id = a.tenant_id AND i.command_key = p_key) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: an invoice with this key exists' USING ERRCODE = '23505';
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: duplicate_invoice_number' USING ERRCODE = '55000';
  END;
  INSERT INTO public.supplier_invoice_lines (tenant_id, branch_id, invoice_id, receipt_id, grni_amount, amount)
  SELECT a.tenant_id, a.branch_id, v_id, r.id, public.payables_grni(r), coalesce((x ->> 'amount')::bigint, public.payables_grni(r))
    FROM jsonb_array_elements(p -> 'lines') x JOIN public.supplier_receipts r ON r.tenant_id = a.tenant_id AND r.id = (x ->> 'receipt_id')::uuid
   ORDER BY r.id;
  IF v_tax IS NOT NULL THEN
    INSERT INTO public.supplier_invoice_taxes (tenant_id, branch_id, invoice_id, amount, included, tax_invoice_number, tax_invoice_date)
    VALUES (a.tenant_id, a.branch_id, v_id, (v_tax ->> 'amount')::bigint, (v_tax ->> 'included')::boolean, v_tax ->> 'number', (v_tax ->> 'date')::date);
  END IF;
  PERFORM public.audit_append('money_correction', 'supplier_invoice', v_id, 'success', 'supplier_invoice_recorded');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.branch_id, 'SupplierInvoiceRecorded', 'supplier_invoice', v_id, jsonb_build_object('invoice_id', v_id));
  RETURN v_id;
END
$$;--> statement-breakpoint
-- supplier_invoices_total_check (from 0100_expenses.sql): and the VAT added under them
CREATE OR REPLACE FUNCTION public.supplier_invoices_total_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  i public.supplier_invoices;
BEGIN
  -- a deferred trigger sees the row as inserted: read the invoice as it is at commit
  SELECT * INTO i FROM public.supplier_invoices x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.id;
  IF i.kind = 'expense' THEN
    IF EXISTS (SELECT 1 FROM public.supplier_invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id)
       OR NOT EXISTS (SELECT 1 FROM public.expenses e WHERE e.tenant_id = i.tenant_id AND e.id = i.expense_id AND e.funding = 'unpaid'
                        AND e.branch_id = i.branch_id AND e.supplier_id = i.supplier_id AND e.amount = i.total) THEN
      RAISE EXCEPTION 'an expense invoice totals its unpaid expense' USING ERRCODE = '42501';
    END IF;
  ELSIF i.total <> coalesce((SELECT sum(l.amount) FROM public.supplier_invoice_lines l WHERE l.tenant_id = NEW.tenant_id AND l.invoice_id = NEW.id), 0)
                 + coalesce((SELECT x.amount FROM public.supplier_invoice_taxes x WHERE x.tenant_id = NEW.tenant_id AND x.invoice_id = NEW.id AND NOT x.included), 0) THEN
    RAISE EXCEPTION 'an invoice totals its lines' USING ERRCODE = '42501';
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
-- An invoice whose VAT was credited is corrected on the VAT side first.
CREATE FUNCTION public.supplier_invoices_vat_credited() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.state = 'reversed' AND OLD.state <> 'reversed'
     AND coalesce((SELECT sum(c.amount) FROM public.vat_input_credits c WHERE c.tenant_id = NEW.tenant_id AND c.supplier_invoice_id = NEW.id), 0) <> 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: input_vat_credited' USING ERRCODE = '55000';
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_invoices_vat_credited() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER supplier_invoices_vat_credited AFTER UPDATE OF state ON public.supplier_invoices FOR EACH ROW EXECUTE FUNCTION public.supplier_invoices_vat_credited();--> statement-breakpoint
ALTER TABLE public.supplier_invoices ENABLE ALWAYS TRIGGER supplier_invoices_vat_credited;--> statement-breakpoint
-- vat_fact_record (from 0121_subledgers.sql): an input credit may name its supplier invoice, and has an event for its posting
CREATE OR REPLACE FUNCTION public.vat_fact_record(p_table text, p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['finance'], NULL);
  v_input boolean := p_table = 'vat_input_credits';
  v_date_key text := CASE WHEN v_input THEN 'effective_on' ELSE 'paid_on' END;
  v_ref_key text := CASE WHEN v_input THEN 'evidence_ref' ELSE 'ntpn' END;
  v_period text := p ->> 'tax_period';
  v_amount bigint;
  v_date date;
  v_ref text := btrim(coalesce(p ->> v_ref_key, ''));
  v_reason text := NULLIF(btrim(coalesce(p ->> 'reason', '')), '');
  v_id uuid;
  v_same boolean;
  v_total bigint;
  v_end timestamptz;
  v_invoice uuid; -- 0256: the supplier invoice an input credit belongs to
  si public.supplier_invoices;
  sx public.supplier_invoice_taxes;
  v_ref_max integer := CASE WHEN p_table = 'vat_input_credits' THEN 80 ELSE 40 END;
BEGIN
  IF NOT public.tenant_capability('configuration') AND NOT public.tenant_capability('cashier') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: VAT facts are not available now' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'tax_period' - 'amount' - v_date_key - v_ref_key - 'reason' - (CASE WHEN v_input THEN 'supplier_invoice_id' ELSE 'reason' END) <> '{}'::jsonb
     OR p ? 'supplier_invoice_id' AND coalesce(p ->> 'supplier_invoice_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR coalesce(v_period, '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
     OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^-?[0-9]{1,13}$'
     OR coalesce(p ->> v_date_key, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     OR length(v_ref) NOT BETWEEN 1 AND v_ref_max THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: vat_fact' USING ERRCODE = '22023';
  END IF;
  v_amount := (p ->> 'amount')::bigint;
  v_invoice := CASE WHEN v_input THEN (p ->> 'supplier_invoice_id')::uuid END;
  BEGIN
    v_date := (p ->> v_date_key)::date;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END;
  -- replay: the same key with the same content returns its row; another content is a conflict
  IF v_input THEN
    SELECT x.id, (x.tax_period, x.amount, x.effective_on, x.evidence_ref, x.reason, x.supplier_invoice_id) IS NOT DISTINCT FROM (v_period, v_amount, v_date, v_ref, v_reason, v_invoice)
      INTO v_id, v_same FROM public.vat_input_credits x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  ELSE
    SELECT x.id, (x.tax_period, x.amount, x.paid_on, x.ntpn, x.reason) IS NOT DISTINCT FROM (v_period, v_amount, v_date, v_ref, v_reason)
      INTO v_id, v_same FROM public.vat_payments x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  END IF;
  IF v_id IS NOT NULL THEN
    IF NOT v_same THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a VAT fact with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN v_id;
  END IF;
  IF v_amount = 0 OR abs(v_amount) > 1000000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: amount' USING ERRCODE = '22023';
  END IF;
  IF (v_amount < 0) <> (v_reason IS NOT NULL) OR v_reason IS NOT NULL AND length(v_reason) NOT BETWEEN 10 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  -- the period is a whole month not after this one; the date not in the future and not before the period's first day
  IF (v_period || '-01')::date > date_trunc('month', public.safety_today(a.tenant_id, NULL))::date
     OR v_date > public.safety_today(a.tenant_id, NULL) OR v_date < (v_period || '-01')::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  -- PKP at the end of the tax period (the tax-profile history decides, not today's flag)
  v_end := least(clock_timestamp(), (((v_period || '-01')::date + interval '1 month')::timestamp AT TIME ZONE 'Asia/Jakarta') - interval '1 microsecond');
  IF NOT public.tax_pkp_at(a.tenant_id, v_end, NULL) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: not_pkp' USING ERRCODE = '55000';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('vat_facts:' || a.tenant_id::text, 0));
  IF v_invoice IS NOT NULL THEN
    SELECT * INTO si FROM public.supplier_invoices x WHERE x.tenant_id = a.tenant_id AND x.id = v_invoice FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
    END IF;
    SELECT * INTO sx FROM public.supplier_invoice_taxes x WHERE x.tenant_id = a.tenant_id AND x.invoice_id = v_invoice;
    -- a credit needs a valid tax invoice dated after the registration (rulebook 96); the total never leaves 0 .. its VAT
    IF si.state = 'reversed' OR sx.tax_invoice_number IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: no_tax_invoice' USING ERRCODE = '22023';
    END IF;
    IF NOT public.tax_pkp_at(a.tenant_id, least(clock_timestamp(), ((sx.tax_invoice_date + 1)::timestamp AT TIME ZONE 'Asia/Jakarta') - interval '1 microsecond'), NULL) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_invoice_before_pkp' USING ERRCODE = '22023';
    END IF;
    IF v_date < sx.tax_invoice_date THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: before_tax_invoice' USING ERRCODE = '22023';
    END IF;
    IF v_amount + coalesce((SELECT sum(x.amount) FROM public.vat_input_credits x WHERE x.tenant_id = a.tenant_id AND x.supplier_invoice_id = v_invoice), 0) NOT BETWEEN 0 AND sx.amount THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: above_invoice_vat' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF v_input THEN
    v_total := (SELECT coalesce(sum(x.amount), 0) FROM public.vat_input_credits x WHERE x.tenant_id = a.tenant_id AND x.tax_period = v_period);
  ELSE
    v_total := (SELECT coalesce(sum(x.amount), 0) FROM public.vat_payments x WHERE x.tenant_id = a.tenant_id AND x.tax_period = v_period);
  END IF;
  IF v_total + v_amount < 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: below_zero' USING ERRCODE = '22023';
  END IF;
  IF v_input THEN
    INSERT INTO public.vat_input_credits (tenant_id, tax_period, amount, effective_on, evidence_ref, reason, command_key, recorded_by, recorded_as, supplier_invoice_id)
    VALUES (a.tenant_id, v_period, v_amount, v_date, v_ref, v_reason, p_key, a.staff_id, a.role, v_invoice) RETURNING id INTO v_id;
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (si.branch_id, 'VatInputCredited', 'vat_input_credit', v_id, jsonb_build_object('credit_id', v_id));
    PERFORM public.audit_append('money_correction', 'vat_input_credit', v_id, 'success', 'vat_input_credited');
  ELSE
    INSERT INTO public.vat_payments (tenant_id, tax_period, amount, paid_on, ntpn, reason, command_key, recorded_by, recorded_as)
    VALUES (a.tenant_id, v_period, v_amount, v_date, v_ref, v_reason, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
    PERFORM public.audit_append('money_correction', 'vat_payment', v_id, 'success', 'vat_paid');
  END IF;
  RETURN v_id;
END
$$;--> statement-breakpoint
-- Supplier VAT stands in cost until finance records it as a credit; then it moves to vat_input (a correction moves it back). At the branch of the invoice.
CREATE FUNCTION public.ledger_rule_vat_input(p_tenant uuid, p_credit uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.vat_input_credits;
  v_branch uuid;
BEGIN
  SELECT * INTO c FROM public.vat_input_credits x WHERE x.tenant_id = p_tenant AND x.id = p_credit;
  IF c.id IS NULL THEN
    RETURN NULL;
  END IF;
  v_branch := (SELECT i.branch_id FROM public.supplier_invoices i WHERE i.tenant_id = p_tenant AND i.id = c.supplier_invoice_id);
  RETURN public.ledger_post(p_tenant, 'auto', 'vat_input:' || c.id, 'VatInputCredited', 'vat_input_credit', c.id, p_event, c.effective_on,
    jsonb_build_array(public.jl('vat_input', v_branch, greatest(c.amount, 0), greatest(-c.amount, 0)),
                      public.jl('purchase_price_variance', v_branch, greatest(-c.amount, 0), greatest(c.amount, 0))), NULL, NULL, NULL);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_vat_input(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- payable_get (from 0234_purchasing_rules.sql): the supplier's VAT and what of it was credited
CREATE OR REPLACE FUNCTION public.payable_get(p_invoice uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
    'tax', (SELECT jsonb_build_object('amount', x.amount, 'included', x.included, 'number', x.tax_invoice_number, 'date', x.tax_invoice_date,
                     'credited', coalesce((SELECT sum(c.amount) FROM public.vat_input_credits c WHERE c.tenant_id = x.tenant_id AND c.supplier_invoice_id = x.invoice_id), 0),
                     'can_credit', a.role = 'finance' AND i.state <> 'reversed' AND x.tax_invoice_number IS NOT NULL
                       AND public.tax_pkp_at(x.tenant_id, least(clock_timestamp(), ((x.tax_invoice_date + 1)::timestamp AT TIME ZONE 'Asia/Jakarta') - interval '1 microsecond'), NULL))
              FROM public.supplier_invoice_taxes x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id), -- 0256
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('receipt_id', r.id, 'goods_receipt_id', CASE WHEN r.source_kind = 'goods_receipt' THEN r.source_id END, 'item', lb.name, 'unit', it.unit, 'batch_no', b.batch_no,
                          'quantity', r.quantity, 'grni', l.grni_amount, 'amount', l.amount, 'received_at', r.received_at) ORDER BY lb.name, r.id)
                         FROM public.supplier_invoice_lines l JOIN public.supplier_receipts r ON r.tenant_id = l.tenant_id AND r.id = l.receipt_id JOIN public.stock_batches b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id
                         JOIN public.stock_items it ON it.tenant_id = b.tenant_id AND it.id = b.item_id CROSS JOIN LATERAL public.stock_item_label(it.tenant_id, it.catalog_item_id) lb
                        WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), '[]'::jsonb),
    'papers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'file_name', x.file_name, 'uploaded_at', x.uploaded_at) ORDER BY x.uploaded_at, x.id) FROM public.supplier_invoice_papers x
                          WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- payable_overview (from 0234_purchasing_rules.sql): write-offs that wait or are done, and money back from suppliers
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
                     'uncosted', e.uncosted, 'created_at', e.created_at,
                     'write_off_waiting', EXISTS (SELECT 1 FROM public.supplier_write_off_requests w WHERE w.tenant_id = e.tenant_id AND w.return_id = e.return_id AND w.state = 'pending')) ORDER BY e.created_at, e.id)
                     FROM public.supplier_credit_expectations e JOIN public.suppliers s ON s.tenant_id = e.tenant_id AND s.id = e.supplier_id
                    WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.state = 'expected'), '[]'::jsonb),
    -- 0256: written off, and no credit came since: a late note is recorded on the same return
    'written_off', coalesce((SELECT jsonb_agg(jsonb_build_object('return_id', e.return_id, 'supplier_id', e.supplier_id, 'supplier_name', s.name, 'amount', e.amount, 'created_at', e.created_at,
                     'closed_at', e.closed_at, 'reason', e.closed_reason) ORDER BY e.closed_at DESC, e.id)
                     FROM public.supplier_credit_expectations e JOIN public.suppliers s ON s.tenant_id = e.tenant_id AND s.id = e.supplier_id
                    WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.state = 'written_off'
                      AND NOT EXISTS (SELECT 1 FROM public.supplier_credit_notes n WHERE n.tenant_id = e.tenant_id AND n.return_id = e.return_id AND n.state = 'live')), '[]'::jsonb),
    'credit_refunds', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'supplier_name', s.name, 'number', n.number, 'amount', r.amount, 'received_on', r.received_on, 'reference', r.reference, 'state', r.state)
                       ORDER BY r.received_on DESC, r.id)
                     FROM public.supplier_credit_refunds r JOIN public.suppliers s ON s.tenant_id = r.tenant_id AND s.id = r.supplier_id
                     JOIN public.supplier_credit_notes n ON n.tenant_id = r.tenant_id AND n.id = r.credit_note_id
                    WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND r.recorded_at > clock_timestamp() - interval '90 days'), '[]'::jsonb),
    'balances', coalesce((SELECT jsonb_agg(public.supplier_balance_json(a.tenant_id, a.branch_id, s.id) ORDER BY lower(s.name), s.id)
                     FROM public.suppliers s WHERE s.tenant_id = a.tenant_id
                      AND (EXISTS (SELECT 1 FROM public.supplier_invoices i WHERE i.tenant_id = s.tenant_id AND i.branch_id = a.branch_id AND i.supplier_id = s.id AND i.state <> 'reversed')
                           OR EXISTS (SELECT 1 FROM public.supplier_payments pm WHERE pm.tenant_id = s.tenant_id AND pm.branch_id = a.branch_id AND pm.supplier_id = s.id AND pm.state = 'live')
                           OR EXISTS (SELECT 1 FROM public.supplier_credit_notes c WHERE c.tenant_id = s.tenant_id AND c.branch_id = a.branch_id AND c.supplier_id = s.id))), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- subledger_movements (from 0249_refund_rules.sql): money back from a supplier, and a balance used at another branch
CREATE OR REPLACE FUNCTION public.subledger_movements(p_tenant uuid, p_ledgers text[] DEFAULT NULL)
RETURNS TABLE (ledger text, term text, day date, at timestamptz, branch_id uuid, dim text, amount bigint, source_kind text, source_id uuid,
               object_kind text, object_id uuid, incomplete boolean)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp SET jit = off SET plan_cache_mode = force_custom_plan AS $$
#variable_conflict use_column
DECLARE
  -- which ledgers to read: a constant to the plan (force_custom_plan), so an arm that is not asked for is not planned or run
  g_cash boolean := p_ledgers IS NULL OR p_ledgers && ARRAY['cash_bank','gateway_clearing'];
  g_pnd boolean := p_ledgers IS NULL OR 'paid_not_delivered' = ANY (p_ledgers);
  g_rcv boolean := p_ledgers IS NULL OR 'receivables' = ANY (p_ledgers);
  g_bal boolean := p_ledgers IS NULL OR 'patient_balance' = ANY (p_ledgers);
  g_pkg boolean := p_ledgers IS NULL OR 'package_liability' = ANY (p_ledgers);
  g_ib boolean := p_ledgers IS NULL OR 'inter_branch' = ANY (p_ledgers);
  g_dp boolean := p_ledgers IS NULL OR 'booking_dp' = ANY (p_ledgers);
  g_com boolean := p_ledgers IS NULL OR 'commission_payable' = ANY (p_ledgers);
  g_vat boolean := p_ledgers IS NULL OR 'vat' = ANY (p_ledgers);
BEGIN
RETURN QUERY
WITH
cut AS (SELECT coalesce((SELECT c.cutover_at FROM public.vat_cutovers c WHERE c.tenant_id = p_tenant), '-infinity'::timestamptz) AS at),
-- Include opening packages (invoice_id IS NULL, is_pkp_at_issue = false) so redemption/substitution/close
-- lifecycle movements reduce package_liability without synthesizing an invoice settlement (r3 P1 #4).
pkl AS (SELECT pk.*, coalesce(i.is_pkp_at_issue, false) AS is_pkp_at_issue FROM public.packages pk LEFT JOIN public.invoices i ON i.tenant_id = pk.tenant_id AND i.id = pk.invoice_id WHERE pk.tenant_id = p_tenant),
-- an invoice line's owner: the package of its own line, the package of its substitution (difference line), or none (ordinary)
own AS (
  SELECT l.id AS line_id, l.branch_id, l.line_total, l.vat_amount, l.quantity, l.item_id, l.plan_item_id, l.substitution_id, l.invoice_id,
         coalesce(p1.id, p2.id) AS package_id, p1.id IS NOT NULL AS package_line, u.session_id AS diff_session, l.created_at
    FROM public.invoice_lines l
    LEFT JOIN pkl p1 ON p1.invoice_line_id = l.id
    LEFT JOIN public.package_substitutions u ON u.tenant_id = l.tenant_id AND u.id = l.substitution_id
    LEFT JOIN pkl p2 ON p2.id = u.package_id
   WHERE l.tenant_id = p_tenant),
-- the difference lines alone (few): a redeemed session reads these, not every invoice line
dl AS MATERIALIZED (SELECT o.* FROM own o WHERE o.diff_session IS NOT NULL),
alloc AS (SELECT a.* FROM public.payment_allocations a WHERE a.tenant_id = p_tenant AND NOT a.is_simulated),
-- seam events from the tenant's cutover on (an event inside the cutover transaction itself is in that object's residue)
ev AS (SELECT e.* FROM public.vat_events e WHERE e.tenant_id = p_tenant AND e.effective_at >= (SELECT at FROM cut)),
res AS (SELECT o.object_kind, o.object_id FROM public.vat_cutover_openings o WHERE o.tenant_id = p_tenant),
-- a pre-cutover interrupted move (S3 unrecorded) reconstructed only where provable FROM THE PRE-CUTOVER SNAPSHOT (Sol r2 #1: never from later
-- facts, so a later interruption or deposit decision cannot change it): the only interruption of that line before the cutover, the line
-- carrying no deposit applied before the cutover, by the writer's formula over the dated recognition (vat_portion) and reversals (paid
-- refunds) up to it (Sol r1 P1-3); otherwise its VAT stays in the line's residue. A move from the cutover on is S3 (never reconstructed).
intr AS (
  SELECT b.id AS entry_id, b.source_id AS execution_id, b.created_at, b.branch_id, b.amount, x.line_id, x.line_total,
         CASE WHEN b.created_at >= (SELECT at FROM cut) OR x.line_id IS NULL OR x.line_total = 0 OR x.n_moves <> 1 OR x.dp THEN NULL
              ELSE least(x.rec - x.rev, div(x.rec * b.amount, x.line_total)) END AS vat_rev -- 0235 (HYG-AUDIT-110): cut as the writer cuts (0121)
    FROM public.balance_entries b
    LEFT JOIN LATERAL (
      SELECT o.line_id, o.line_total,
             coalesce((SELECT sum(a.vat_portion) FROM public.payment_allocations a WHERE a.tenant_id = p_tenant AND NOT a.is_simulated AND a.invoice_line_id = o.line_id AND a.created_at <= b.created_at), 0) AS rec,
             coalesce((SELECT sum(r.vat_reversed) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = o.line_id AND r.state = 'paid' AND r.paid_at <= b.created_at), 0) AS rev,
             -- interruptions moved from THIS line before the cutover (the same line resolution for each execution)
             (SELECT count(*) FROM public.balance_entries b2 JOIN public.treatment_executions e2 ON e2.tenant_id = b2.tenant_id AND e2.id = b2.source_id
                JOIN public.plan_items t2 ON t2.tenant_id = e2.tenant_id AND t2.id = e2.plan_item_id
               WHERE b2.tenant_id = p_tenant AND b2.kind = 'from_interrupted_treatment' AND b2.created_at < (SELECT at FROM cut)
                 AND EXISTS (SELECT 1 FROM public.invoices i2 WHERE i2.tenant_id = p_tenant AND i2.id = o.invoice_id AND i2.visit_id = e2.visit_id)
                 AND (o.plan_item_id = e2.plan_item_id OR o.plan_item_id IS NULL AND o.item_id = public.package_plan_service(e2.tenant_id, e2.plan_item_id))) AS n_moves,
             EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.applied_line_id = o.line_id AND d.state = 'applied'
                       AND d.decided_at < (SELECT at FROM cut)) AS dp
        FROM public.treatment_executions e JOIN public.invoices i ON i.tenant_id = p_tenant AND i.visit_id = e.visit_id AND i.state = 'issued'
        JOIN LATERAL (SELECT l.id AS line_id, l.line_total, l.invoice_id, l.plan_item_id, l.item_id, l.created_at FROM public.invoice_lines l
                       WHERE l.tenant_id = p_tenant AND l.invoice_id = i.id AND l.substitution_id IS NULL
                         AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)) o ON true
       WHERE e.tenant_id = p_tenant AND e.id = b.source_id
         AND (o.plan_item_id = e.plan_item_id OR o.plan_item_id IS NULL AND o.item_id = public.package_plan_service(e.tenant_id, e.plan_item_id))
       ORDER BY (o.plan_item_id IS NOT NULL) DESC, o.created_at, o.line_id LIMIT 1) x ON true
   WHERE b.tenant_id = p_tenant AND b.kind = 'from_interrupted_treatment'),
-- VAT movements of every canonical object (the VAT ledger and the liabilities' VAT components)
vatm AS (
  SELECT CASE WHEN a.booking_deposit_id IS NOT NULL THEN 'dp_vat' ELSE 'payment_vat' END AS term, a.created_at AS at, a.branch_id, a.vat_portion AS amount,
         'payment_allocation'::text AS sk, a.id AS sid,
         CASE WHEN a.booking_deposit_id IS NOT NULL THEN 'deposit' WHEN o.package_line THEN 'package' ELSE 'line' END AS ok,
         coalesce(a.booking_deposit_id, CASE WHEN o.package_line THEN o.package_id ELSE o.line_id END) AS oid, NULL::uuid AS src, NULL::uuid AS dbr
    FROM alloc a LEFT JOIN own o ON o.line_id = a.invoice_line_id WHERE a.vat_portion > 0
  UNION ALL
  SELECT 'dp_reversal', d.decided_at, d.branch_id, -d.vat_amount, 'booking_deposit', d.id, 'deposit', d.id, NULL, NULL
    FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.state IN ('moved_to_balance','refunded') AND d.vat_amount > 0
  UNION ALL
  SELECT CASE WHEN r.delivered THEN 'refund_reversal_delivered' ELSE 'refund_reversal' END, r.paid_at, r.branch_id, -r.vat_reversed, 'refund', r.id, 'line', r.invoice_line_id, NULL, NULL
    FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND r.vat_reversed > 0
  UNION ALL
  SELECT 'interrupted', x.created_at, x.branch_id, -x.vat_rev, 'balance_entry', x.entry_id, 'line', x.line_id, NULL, NULL
    FROM intr x WHERE x.created_at < (SELECT at FROM cut) AND x.vat_rev > 0
  UNION ALL
  -- 0211: the VAT of a session stays at the branch that recognised it (the seller), as in the journal; dbr: the branch whose day an attribution
  -- (the performing one) and the reversal of a swap (the deciding one) fall on
  SELECT e.cause, e.effective_at, CASE WHEN e.object_kind = 'session' THEN coalesce(p.sold_branch_id, e.branch_id) ELSE e.branch_id END, e.delta, 'vat_event', e.id,
         e.object_kind, e.object_id, e.source_id, coalesce(s.redeemed_branch_id, u.branch_id)
    FROM ev e
    LEFT JOIN public.package_sessions s ON e.cause = 'session_attribution' AND s.tenant_id = p_tenant AND s.id = e.source_id
    LEFT JOIN pkl p ON p.id = s.package_id
    LEFT JOIN public.package_substitutions u ON e.cause = 'package_sync_reversal' AND u.tenant_id = p_tenant AND u.package_id = e.object_id
                                            AND u.state = 'approved' AND u.difference < 0 AND u.decided_at = e.effective_at
  UNION ALL
  SELECT 'cutover_residue', o.cutover_at, o.branch_id, o.amount, 'vat_cutover_opening', o.id, o.object_kind, o.object_id, NULL, NULL
    FROM public.vat_cutover_openings o WHERE o.tenant_id = p_tenant),
-- which liability a VAT object's movement belongs to: an ordinary line → paid-not-delivered; the package object and a difference line of a
-- package → package liability; a session's VAT is delivered VAT (out of any liability); a deposit is carried net already (vat_base)
vobj AS (
  SELECT v.*, CASE WHEN v.ok IN ('deposit','session') OR v.term = 'refund_reversal_delivered' THEN NULL
                   WHEN v.ok = 'package' OR o.package_id IS NOT NULL THEN 'package_liability'
                   ELSE 'paid_not_delivered' END AS liab,
         -- 0211: a difference line's component sits with its money, at the branch that billed it (a close reverses its VAT at the seller)
         CASE WHEN v.ok = 'line' AND o.package_id IS NOT NULL THEN o.branch_id ELSE v.branch_id END AS lbr,
         CASE v.ok WHEN 'package' THEN v.oid WHEN 'session' THEN s.package_id WHEN 'line' THEN o.package_id END AS pkg,
         v.at < (SELECT at FROM cut) AND v.sk <> 'vat_cutover_opening' AND r.object_id IS NOT NULL AS inc
    FROM vatm v LEFT JOIN own o ON o.line_id = v.oid
    LEFT JOIN public.package_sessions s ON v.ok = 'session' AND s.tenant_id = p_tenant AND s.id = v.oid
    LEFT JOIN res r ON r.object_kind = v.ok AND r.object_id = v.oid),
-- patient balance: FIFO consumption of credits by debits per account (owner D-B2): overlap of cumulative intervals over seq.
-- opening_reversal matches its original opening credit's branch directly outside ordinary FIFO, and reversed opening credits
-- are excluded from the ordinary FIFO credit pool so later debits never consume them (r3 P1 #3).
be_all_cr AS (SELECT b.* FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.amount > 0),
be AS (SELECT b.*, sum(abs(b.amount)) FILTER (WHERE b.amount > 0) OVER w AS c_hi, sum(abs(b.amount)) FILTER (WHERE b.amount < 0) OVER w AS d_hi
         FROM public.balance_entries b
        WHERE b.tenant_id = p_tenant
          AND b.kind <> 'opening_reversal'
          AND NOT (
            b.kind = 'opening_balance'
            AND EXISTS (
              SELECT 1 FROM public.balance_entries rev
               WHERE rev.tenant_id = b.tenant_id
                 AND rev.account_id = b.account_id
                 AND rev.kind = 'opening_reversal'
                 AND rev.source_kind = 'import_opening_fact'
                 AND rev.source_id = b.source_id
            )
          )
       WINDOW w AS (PARTITION BY b.account_id ORDER BY b.seq ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)),
cr AS (SELECT be.*, be.c_hi - be.amount AS c_lo FROM be WHERE be.amount > 0),
db AS (SELECT be.*, be.d_hi + be.amount AS d_lo FROM be WHERE be.amount < 0),
fifo AS (SELECT db.id AS debit_id, db.kind, db.created_at, cr.branch_id AS origin_branch, cr.id AS credit_id, db.account_id,
                least(cr.c_hi, db.d_hi) - greatest(cr.c_lo, db.d_lo) AS amt
           FROM db JOIN cr ON cr.account_id = db.account_id AND cr.c_lo < db.d_hi AND db.d_lo < cr.c_hi),
-- package liability, money (its VAT component comes from vobj: the package object — payment VAT, S1b/S5b attribution to a delivered session,
-- S4/S5 reversals, residue — and difference lines): settlements of the own line and difference lines (gross); a redemption takes the
-- session's allocated value (a PKP-at-issue package's session VAT leaves through the attribution; a non-PKP-at-issue session's VAT is first
-- due at delivery, S1, inside that value) plus the dearer difference line's remaining net of its VAT position; a cheaper substitution moves
-- its gross difference to balance (its VAT reversal is S5, now or later); a difference line refunded (undelivered); the close moves the gross
-- 0211: every row at the branch where the money sits (the selling branch; a difference line's own branch) and dated by the branch whose fact it is
-- (day_branch), as the journal posts it.
-- what a performed session takes of its difference lines, per branch that billed them: paid less refunded up to the delivery, net of the line's
-- VAT position, which leaves with the delivery (its VAT movements stay subtracted in the VAT component)
dv AS (
  SELECT o.diff_session AS session_id, o.branch_id,
         sum(coalesce((SELECT sum(a.amount) FROM alloc a WHERE a.invoice_line_id = o.line_id AND a.created_at <= s.redeemed_at), 0)
             - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = o.line_id AND r.state = 'paid' AND r.paid_at <= s.redeemed_at), 0)
             - coalesce((SELECT sum(v.amount) FROM vobj v WHERE v.ok = 'line' AND v.oid = o.line_id AND v.at <= s.redeemed_at), 0)) AS amount
    FROM dl o JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = o.diff_session WHERE s.state = 'redeemed' GROUP BY o.diff_session, o.branch_id),
-- what a close moved of the unused difference lines billed at another branch than the seller: gross, and the VAT it reversed of them
dc AS (
  SELECT p.id AS package_id, p.sold_branch_id, p.closed_at, o.branch_id,
         sum(l.moved_to_balance - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = l.id AND r.state = 'paid'), 0)) AS gross,
         -sum(coalesce((SELECT sum(e.delta) FROM public.vat_events e WHERE e.tenant_id = p_tenant AND e.object_kind = 'line' AND e.object_id = l.id
                           AND e.cause = 'package_close_line' AND e.source_id = p.id), 0)) AS vat
    FROM dl o JOIN pkl p ON p.id = o.package_id AND p.closed_at IS NOT NULL AND p.sold_branch_id <> o.branch_id
    JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = o.diff_session AND s.state = 'closed'
    JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = o.line_id GROUP BY p.id, p.sold_branch_id, p.closed_at, o.branch_id),
pkg_gross AS (
  SELECT o.package_id, 'settlement'::text AS term, a.created_at AS at, a.branch_id, a.branch_id AS day_branch, a.amount AS amount, 'payment_allocation'::text AS sk, a.id AS sid
    FROM alloc a JOIN own o ON o.line_id = a.invoice_line_id WHERE o.package_id IS NOT NULL
  UNION ALL
  SELECT s.package_id, 'redemption', s.redeemed_at, p.sold_branch_id, s.redeemed_branch_id,
         -(s.allocated_value + coalesce((SELECT sum(d.amount) FROM dv d WHERE d.session_id = s.id AND d.branch_id = p.sold_branch_id), 0)), 'package_session', s.id
    FROM public.package_sessions s JOIN pkl p ON p.id = s.package_id WHERE s.tenant_id = p_tenant AND s.state IN ('redeemed','reversed')
  UNION ALL
  SELECT r.package_id, 'session_reversed', r.decided_at, p.sold_branch_id, r.branch_id, r.amount, 'package_session', r.session_id
    FROM public.package_session_reversals r JOIN pkl p ON p.id = r.package_id WHERE r.tenant_id = p_tenant AND r.state = 'approved'
  UNION ALL
  SELECT r.package_id, 'session_reversed_balance', r.decided_at, p.sold_branch_id, r.branch_id, -r.amount, 'package_session', r.session_id
    FROM public.package_session_reversals r JOIN pkl p ON p.id = r.package_id WHERE r.tenant_id = p_tenant AND r.state = 'approved' AND r.balance_entry_id IS NOT NULL
  UNION ALL
  SELECT p.id, 'restore', p.created_at, p.sold_branch_id, p.sold_branch_id, p.price, 'package', p.id FROM pkl p WHERE p.restored_from_id IS NOT NULL
  UNION ALL
  SELECT s.package_id, 'redemption', s.redeemed_at, d.branch_id, s.redeemed_branch_id, -d.amount, 'package_session', s.id
    FROM dv d JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = d.session_id JOIN pkl p ON p.id = s.package_id AND p.sold_branch_id <> d.branch_id
  UNION ALL
  SELECT u.package_id, 'substitution', u.decided_at, p.sold_branch_id, u.branch_id, u.difference, 'package_substitution', u.id
    FROM public.package_substitutions u JOIN pkl p ON p.id = u.package_id WHERE u.tenant_id = p_tenant AND u.state = 'approved' AND u.difference < 0
  UNION ALL
  SELECT o.package_id, 'refund', r.paid_at, r.branch_id, r.branch_id, -r.amount, 'refund', r.id
    FROM public.refunds r JOIN own o ON o.line_id = r.invoice_line_id
   WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND NOT r.delivered AND o.package_id IS NOT NULL
  UNION ALL
  SELECT p.id, 'close', p.closed_at, p.sold_branch_id, p.sold_branch_id,
         -coalesce((SELECT sum(b.amount) FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.source_kind = 'package' AND b.source_id = p.id
                     AND b.kind IN ('from_expiry','from_cancel')), 0)
         + coalesce((SELECT sum(c.gross) FROM dc c WHERE c.package_id = p.id), 0),
         'package', p.id
    FROM pkl p WHERE p.closed_at IS NOT NULL
  UNION ALL
  SELECT c.package_id, 'close', c.closed_at, c.branch_id, c.sold_branch_id, -c.gross, 'package', c.package_id FROM dc c),
-- every row (day NULL = the local day of (at, branch_id), filled in below) (ledger, term, day, at, branch_id, dim, amount, source_kind, source_id, object_kind, object_id, incomplete)
m (ledger, term, day, at, branch_id, dim, amount, source_kind, source_id, object_kind, object_id, incomplete) AS (
-- ── cash / bank (dim: cash, petty_cash, bank) and gateway clearing (dim: the method) ──
SELECT CASE WHEN y.method IN ('cash','transfer') THEN 'cash_bank' ELSE 'gateway_clearing' END, 'receipt',
       NULL::date, y.received_at, y.branch_id,
       CASE y.method WHEN 'cash' THEN 'cash' WHEN 'transfer' THEN 'bank' ELSE y.method END, y.amount, 'payment', y.id, NULL::text, NULL::uuid, false
  FROM public.payments y WHERE g_cash AND y.tenant_id = p_tenant AND NOT y.is_simulated AND y.method <> 'balance'
UNION ALL
SELECT CASE WHEN d.refund_method = 'edc' THEN 'gateway_clearing' ELSE 'cash_bank' END, 'refund_dp', NULL,
       d.decided_at, d.branch_id, CASE d.refund_method WHEN 'cash' THEN 'cash' WHEN 'transfer' THEN 'bank' ELSE d.refund_method END, -d.amount,
       'booking_deposit', d.id, NULL, NULL, false
  FROM public.booking_deposits d WHERE g_cash AND d.tenant_id = p_tenant AND d.state = 'refunded'
UNION ALL
SELECT 'cash_bank', 'refund', NULL, r.paid_at, r.branch_id,
       x.dim, x.amount, 'refund', r.id, NULL, NULL, false
  FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id
 -- P05: a split refund leaves in two parts
 CROSS JOIN LATERAL (SELECT CASE r.paid_method WHEN 'cash' THEN 'cash' ELSE 'bank' END AS dim, b.amount + CASE WHEN r.paid_method = 'split' THEN r.paid_cash ELSE 0 END AS amount
                     UNION ALL SELECT 'cash', -r.paid_cash WHERE r.paid_method = 'split') x
 WHERE g_cash AND r.tenant_id = p_tenant AND r.state = 'paid'
UNION ALL
SELECT 'cash_bank', 'commission_paid', NULL, pb.paid_at, NULL,
       CASE pb.paid_method WHEN 'cash' THEN 'cash' ELSE 'bank' END, -sum(l.net_payable)::bigint, 'payout_batch', pb.id, NULL, NULL, false
  FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
 WHERE g_cash AND pb.tenant_id = p_tenant AND pb.state = 'paid' GROUP BY pb.id, pb.paid_at, pb.paid_method HAVING sum(l.net_payable) > 0
UNION ALL
SELECT 'cash_bank', 'expense', x.business_date, x.recorded_at, x.branch_id, CASE x.funding WHEN 'bank' THEN 'bank' ELSE x.funding END, -x.amount, 'expense', x.id, NULL, NULL, false
  FROM public.expenses x WHERE g_cash AND x.tenant_id = p_tenant AND x.funding IN ('petty_cash','cash','bank')
UNION ALL
SELECT 'cash_bank', 'expense_reversed', NULL, x.reversed_at, x.branch_id,
       CASE x.funding WHEN 'bank' THEN 'bank' ELSE x.funding END, x.amount, 'expense', x.id, NULL, NULL, false
  FROM public.expenses x WHERE g_cash AND x.tenant_id = p_tenant AND x.funding IN ('petty_cash','cash','bank') AND x.reversed_at IS NOT NULL
UNION ALL
SELECT 'cash_bank', 'supplier_payment', x.paid_on::date, x.recorded_at, x.branch_id, CASE x.method WHEN 'cash' THEN 'cash' ELSE 'bank' END, -x.amount,
       'supplier_payment', x.id, NULL, NULL, false
  FROM public.supplier_payments x WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'supplier_payment_reversed', NULL, x.reversed_at, x.branch_id,
       CASE x.method WHEN 'cash' THEN 'cash' ELSE 'bank' END, x.amount, 'supplier_payment', x.id, NULL, NULL, false
  FROM public.supplier_payments x WHERE g_cash AND x.tenant_id = p_tenant AND x.reversed_at IS NOT NULL
-- 0256: a supplier paid a credit back into the bank
UNION ALL
SELECT 'cash_bank', 'supplier_refund', x.received_on, x.recorded_at, x.branch_id, 'bank', x.amount, 'supplier_credit_refund', x.id, NULL, NULL, false
  FROM public.supplier_credit_refunds x WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'supplier_refund_reversed', NULL, x.reversed_at, x.branch_id, 'bank', -x.amount, 'supplier_credit_refund', x.id, NULL, NULL, false
  FROM public.supplier_credit_refunds x WHERE g_cash AND x.tenant_id = p_tenant AND x.reversed_at IS NOT NULL
-- 0174 (HYG-AUDIT-37): a Setoran QRIS/EDC clears its gross from Kliring gateway (dim = method) and puts what was received in the bank
UNION ALL
SELECT 'gateway_clearing', 'gateway_settlement', g.settled_on, g.recorded_at, g.branch_id, g.method, -g.gross, 'gateway_settlement', g.id, NULL, NULL, false
  FROM public.gateway_settlements g WHERE g_cash AND g.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'gateway_settlement', g.settled_on, g.recorded_at, g.branch_id, 'bank', g.received, 'gateway_settlement', g.id, NULL, NULL, false
  FROM public.gateway_settlements g WHERE g_cash AND g.tenant_id = p_tenant
-- ── paid-not-delivered (ordinary lines): money in gross, delivery at the contractual net (line total − its VAT, frozen at issue; plan r5
-- §2.1), and the VAT component of the line objects (vobj) ──
UNION ALL
SELECT 'paid_not_delivered', 'settlement', NULL, a.created_at, a.branch_id, NULL, a.amount, 'payment_allocation', a.id, 'line', o.line_id, false
  FROM alloc a JOIN own o ON o.line_id = a.invoice_line_id WHERE g_pnd AND o.package_id IS NULL
UNION ALL
SELECT 'paid_not_delivered', 'dp_applied', NULL, d.decided_at, d.branch_id, NULL, d.amount, 'booking_deposit', d.id, 'line', d.applied_line_id, false
  FROM public.booking_deposits d WHERE g_pnd AND d.tenant_id = p_tenant AND d.state = 'applied'
UNION ALL
SELECT 'paid_not_delivered', 'receivable_convert', NULL, rv.created_at, rv.branch_id, NULL, rl.amount, 'receivable', rv.id, 'line', rl.invoice_line_id, false
  FROM public.receivables rv JOIN public.receivable_lines rl ON rl.tenant_id = rv.tenant_id AND rl.receivable_id = rv.id WHERE g_pnd AND rv.tenant_id = p_tenant
UNION ALL
SELECT 'paid_not_delivered', 'performance', NULL, x.at, x.branch_id, NULL, x.amount, x.source_kind, x.source_id, 'line', x.line_id, false
  FROM public.subledger_performance(p_tenant) x WHERE g_pnd
UNION ALL
SELECT 'paid_not_delivered', 'refund', NULL, r.paid_at, r.branch_id, NULL, -r.amount, 'refund', r.id, 'line', r.invoice_line_id, false
  FROM public.refunds r JOIN own o ON o.line_id = r.invoice_line_id
 WHERE g_pnd AND r.tenant_id = p_tenant AND r.state = 'paid' AND NOT r.delivered AND o.package_id IS NULL
UNION ALL
SELECT 'paid_not_delivered', 'interrupted', NULL, x.created_at, x.branch_id, NULL, -x.amount, 'balance_entry', x.entry_id, 'line', x.line_id, false
  FROM intr x WHERE g_pnd
-- the VAT component of both net liabilities: every VAT-object movement, with the opposite sign, in its owning liability
UNION ALL
SELECT v.liab, 'vat_' || v.term, CASE WHEN coalesce(v.dbr, v.branch_id) <> v.lbr THEN public.tax_local_date(p_tenant, v.at, coalesce(v.dbr, v.branch_id)) END,
       v.at, v.lbr, NULL, -v.amount, v.sk, v.sid,
       CASE WHEN v.liab = 'package_liability' THEN 'package' ELSE v.ok END, CASE WHEN v.liab = 'package_liability' THEN v.pkg ELSE v.oid END, v.inc
  FROM vobj v WHERE (g_pnd OR g_pkg) AND v.liab IS NOT NULL
-- ── receivables (gross) ──
UNION ALL
SELECT 'receivables', 'created', NULL, rv.created_at, rv.branch_id, NULL, rv.amount, 'receivable', rv.id, 'receivable', rv.id, false
  FROM public.receivables rv WHERE g_rcv AND rv.tenant_id = p_tenant
UNION ALL
SELECT 'receivables', 'collected', NULL, c.received_at, c.branch_id, NULL, -c.amount, 'receivable_collection', c.id, 'receivable', c.receivable_id, false
  FROM public.receivable_collections c WHERE g_rcv AND c.tenant_id = p_tenant
UNION ALL
SELECT 'receivables', 'written_off', NULL, w.created_at, w.branch_id, NULL, -w.amount, 'write_off', w.id, 'receivable', w.receivable_id, false
  FROM public.write_offs w WHERE g_rcv AND w.tenant_id = p_tenant
-- ── patient balance (gross): credits at their own branch; ordinary debits FIFO against live credits (D-B2);
-- opening_reversal debits matched directly to their original opening credit branch (r3 P1 #3) ──
UNION ALL
SELECT 'patient_balance', b.kind, NULL, b.created_at, b.branch_id, NULL, b.amount,
       'balance_entry', b.id, 'balance_account', b.account_id, false
  FROM be_all_cr b WHERE g_bal
UNION ALL
SELECT 'patient_balance', f.kind, NULL, f.created_at, f.origin_branch, f.credit_id::text, -f.amt,
       'balance_entry', f.debit_id, 'balance_account', f.account_id, false
  FROM fifo f WHERE g_bal AND f.amt > 0
UNION ALL
SELECT 'patient_balance', b.kind, NULL, b.created_at, b.branch_id, NULL, b.amount,
       'balance_entry', b.id, 'balance_account', b.account_id, false
  FROM public.balance_entries b WHERE g_bal AND b.tenant_id = p_tenant AND b.kind = 'opening_reversal'

-- ── package liability (gross money; its VAT component above) and inter-branch clearing ──
UNION ALL
SELECT 'package_liability', x.term, CASE WHEN x.day_branch <> x.branch_id THEN public.tax_local_date(p_tenant, x.at, x.day_branch) END, x.at, x.branch_id, NULL, x.amount, x.sk, x.sid, 'package', p.id, false
  FROM pkg_gross x JOIN pkl p ON p.id = x.package_id WHERE g_pkg
UNION ALL
-- inter-branch: value that leaves the branch where it sits (f, credit) for the branch that earns it or holds it next (t). A redemption takes the
-- session's value from the seller and its difference from the branch that billed it to the performing branch, with each attribution of
-- package-object VAT to that session (S1b at the redemption, S5b later) at its own time. 0211: a cheaper swap decided at another branch, the
-- unused difference of another branch at a close, and a difference refunded after its session cross the same way.
SELECT 'inter_branch', x.term, CASE WHEN x.day_branch <> z.br THEN public.tax_local_date(p_tenant, x.at, x.day_branch) END, x.at, z.br, NULL, z.sign * x.amount, x.sk, x.sid,
       'package', x.package_id, false
  FROM (SELECT g.term, g.package_id, g.branch_id AS f, g.day_branch AS t, g.day_branch, g.at, -g.amount AS amount, g.sk, g.sid
          FROM pkg_gross g WHERE g.term IN ('redemption','substitution','session_reversed')
        UNION ALL
        SELECT 'redemption', v.pkg, v.branch_id, v.dbr, v.dbr, v.at, v.amount, v.sk, v.sid FROM vobj v WHERE v.ok = 'package' AND v.term = 'session_attribution'
        UNION ALL
        SELECT 'close', c.package_id, c.branch_id, c.sold_branch_id, c.sold_branch_id, c.closed_at, c.gross - c.vat, 'package', c.package_id FROM dc c
        UNION ALL
        SELECT 'refund', o.package_id, s.redeemed_branch_id, r.branch_id, r.branch_id, r.paid_at, r.amount - r.vat_reversed, 'refund', r.id
          FROM public.refunds r JOIN dl o ON o.line_id = r.invoice_line_id JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = o.diff_session
         WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND r.delivered) x
 CROSS JOIN LATERAL (VALUES (x.f, 1), (x.t, -1)) z(br, sign)
 WHERE g_ib AND x.f <> x.t
-- 0256 (rulebook 75): a balance used or paid out at another branch than the one it was paid in at
UNION ALL
SELECT 'inter_branch', 'balance_used', NULL, f.created_at, z.br, NULL, z.sign * f.amt, 'balance_entry', f.debit_id, 'balance_account', f.account_id, false
  FROM fifo f JOIN public.balance_entries e ON e.tenant_id = p_tenant AND e.id = f.debit_id
 CROSS JOIN LATERAL (VALUES (f.origin_branch, 1), (e.branch_id, -1)) z(br, sign)
 WHERE g_ib AND f.kind IN ('use','cash_refund') AND f.amt > 0 AND f.origin_branch <> e.branch_id
   AND public.tax_local_date(p_tenant, f.created_at, e.branch_id) >= public.ledger_rule_since('balance_branches')
-- ── booking DP (net) ──
UNION ALL
SELECT 'booking_dp', 'received', NULL, d.received_at, d.branch_id, NULL, d.vat_base, 'booking_deposit', d.id, 'deposit', d.id, false
  FROM public.booking_deposits d WHERE g_dp AND d.tenant_id = p_tenant
UNION ALL
SELECT 'booking_dp', CASE d.state WHEN 'moved_to_balance' THEN 'moved' ELSE d.state END, NULL, d.decided_at,
       d.branch_id, NULL, -d.vat_base, 'booking_deposit', d.id, 'deposit', d.id, false
  FROM public.booking_deposits d WHERE g_dp AND d.tenant_id = p_tenant AND d.state <> 'held'
-- ── commission payable (per recipient, dim = staff id) ──
UNION ALL
SELECT 'commission_payable', 'accrued', NULL, e.accrued_at, e.branch_id, e.staff_id::text, e.amount,
       'commission_entitlement', e.id, 'staff', e.staff_id, false
  FROM public.commission_entitlements e WHERE g_com AND e.tenant_id = p_tenant AND e.amount <> 0
UNION ALL
SELECT 'commission_payable', 'adjusted', NULL, x.adjusted_at, x.branch_id, x.staff_id::text, x.amount,
       'commission_adjustment', x.id, 'staff', x.staff_id, false
  FROM public.commission_adjustments x WHERE g_com AND x.tenant_id = p_tenant
UNION ALL
SELECT 'commission_payable', 'paid', NULL, pb.paid_at, NULL, l.staff_id::text, -l.net_payable,
       'payout_batch', pb.id, 'staff', l.staff_id, false
  FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
 WHERE g_com AND pb.tenant_id = p_tenant AND pb.state = 'paid' AND l.net_payable > 0

-- ── VAT payable: the signed position of the canonical objects, plus the finance facts (D-A1) ──
UNION ALL
SELECT 'vat', v.term, CASE WHEN v.dbr <> v.branch_id THEN public.tax_local_date(p_tenant, v.at, v.dbr) END, v.at, v.branch_id, NULL, v.amount, v.sk, v.sid, v.ok, v.oid, v.inc FROM vobj v WHERE g_vat
UNION ALL
SELECT 'vat', 'input_credited', c.effective_on, c.recorded_at, NULL, c.tax_period, -c.amount, 'vat_input_credit', c.id, NULL, NULL, false
  FROM public.vat_input_credits c WHERE g_vat AND c.tenant_id = p_tenant
UNION ALL
SELECT 'vat', 'paid', p.paid_on, p.recorded_at, NULL, p.tax_period, -p.amount, 'vat_payment', p.id, NULL, NULL, false
  FROM public.vat_payments p WHERE g_vat AND p.tenant_id = p_tenant
-- ── opening-data import adjustments (T-128, PR-85, DATA-58, DEC-133) ──
UNION ALL
SELECT 'package_liability', 'opening_import', f.effective_date, f.created_at, f.branch_id, NULL, f.amount_idr,
       'import_opening_fact', f.id, 'package', f.entity_id, false
  FROM public.import_opening_facts f WHERE g_pkg AND f.tenant_id = p_tenant AND f.fact_kind = 'package'
UNION ALL
SELECT 'package_liability', 'opening_import_reversed', f.effective_date, f.reversed_at, f.branch_id, NULL, -f.amount_idr,
       'import_opening_fact', f.id, 'package', f.entity_id, false
  FROM public.import_opening_facts f WHERE g_pkg AND f.tenant_id = p_tenant AND f.fact_kind = 'package' AND f.reversed_at IS NOT NULL
UNION ALL
SELECT 'receivables', 'opening_import_reversed', NULL, rv.created_at, rv.branch_id, NULL, -rv.amount,
       'receivable', rv.id, 'receivable', rv.id, false
  FROM public.receivables rv WHERE g_rcv AND rv.tenant_id = p_tenant AND rv.is_opening AND rv.state = 'opening_reversed'
)
-- the local day of (at, branch_id) unless the row has its own date: tax_local_date's rule (0086), joined once instead of called per row
SELECT m.ledger, m.term::text, coalesce(m.day, (m.at AT TIME ZONE coalesce(b.timezone, z.tz))::date), m.at, m.branch_id, m.dim, m.amount::bigint, m.source_kind, m.source_id,
       m.object_kind, m.object_id, m.incomplete
  FROM m LEFT JOIN public.branches b ON b.tenant_id = p_tenant AND b.id = m.branch_id
 CROSS JOIN (SELECT coalesce((SELECT f.timezone FROM public.branches f WHERE f.tenant_id = p_tenant ORDER BY f.created_at, f.id LIMIT 1), 'Asia/Jakarta') AS tz) z
 WHERE m.amount <> 0 AND (p_ledgers IS NULL OR m.ledger = ANY (p_ledgers));
END
$$;--> statement-breakpoint
-- One balance debit whose money was paid in at other branches, oldest credit first (the order of subledger_movements): that part of the debt leaves the
-- branch that received the money, and passes to the branch that used it through inter_branch_clearing. Beside the entry that booked the use; once.
CREATE FUNCTION public.ledger_rule_balance_crossed(p_tenant uuid, p_entry uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b public.balance_entries;
  v_day date;
  v_lines jsonb;
  v_sum bigint;
BEGIN
  SELECT * INTO b FROM public.balance_entries x WHERE x.tenant_id = p_tenant AND x.id = p_entry;
  v_day := public.tax_local_date(p_tenant, b.created_at, b.branch_id);
  IF b.id IS NULL OR b.kind NOT IN ('use','cash_refund') OR v_day < public.ledger_rule_since('balance_branches') THEN
    RETURN NULL;
  END IF;
  WITH be AS (
    SELECT x.* FROM public.balance_entries x WHERE x.tenant_id = p_tenant AND x.account_id = b.account_id AND x.kind <> 'opening_reversal'
       AND NOT (x.kind = 'opening_balance' AND EXISTS (SELECT 1 FROM public.balance_entries r WHERE r.tenant_id = x.tenant_id AND r.account_id = x.account_id
                                                          AND r.kind = 'opening_reversal' AND r.source_kind = 'import_opening_fact' AND r.source_id = x.source_id))),
  spent AS (SELECT coalesce(-sum(be.amount), 0) AS v FROM be WHERE be.amount < 0 AND be.seq < b.seq),
  cr AS (SELECT be.branch_id, be.amount, sum(be.amount) OVER (ORDER BY be.seq) AS hi FROM be WHERE be.amount > 0),
  origin AS (SELECT cr.branch_id, sum(least(cr.hi, spent.v - b.amount) - greatest(cr.hi - cr.amount, spent.v))::bigint AS amount
               FROM cr, spent WHERE cr.branch_id <> b.branch_id AND cr.hi > spent.v AND cr.hi - cr.amount < spent.v - b.amount GROUP BY cr.branch_id)
  SELECT jsonb_agg(l.j ORDER BY o.branch_id, l.n), sum(o.amount) FILTER (WHERE l.n = 1) INTO v_lines, v_sum FROM origin o CROSS JOIN LATERAL (VALUES
    (1, public.jl('liability_patient_balance', o.branch_id, o.amount, 0)), (2, public.jl('inter_branch_clearing', o.branch_id, 0, o.amount))) l(n, j);
  IF v_lines IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN public.ledger_post(p_tenant, 'auto', 'balance_crossed:' || b.id, 'BalanceUsedElsewhere', 'balance_entry', b.id, p_event, v_day,
    v_lines || jsonb_build_array(public.jl('inter_branch_clearing', b.branch_id, v_sum, 0), public.jl('liability_patient_balance', b.branch_id, 0, v_sum)), NULL, NULL, NULL);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_balance_crossed(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- ledger_rule_payment_allocated (from 0211_package_ledger_branches.sql): a balance paid in at another branch
CREATE OR REPLACE FUNCTION public.ledger_rule_payment_allocated(p_tenant uuid, p_alloc uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a public.payment_allocations;
  y public.payments;
  v_pkg uuid;
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.payment_allocations x WHERE x.tenant_id = p_tenant AND x.id = p_alloc;
  IF a.id IS NULL OR a.is_simulated OR a.invoice_line_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO y FROM public.payments x WHERE x.tenant_id = p_tenant AND x.id = a.payment_id;
  SELECT pk.id INTO v_pkg FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.invoice_line_id = a.invoice_line_id;
  v_id := public.ledger_post(p_tenant, 'auto', 'payment_allocated:' || a.id, 'PaymentAllocated', 'payment_allocation', a.id, p_event,
    public.tax_local_date(p_tenant, a.created_at, a.branch_id),
    jsonb_build_array(public.jl(public.ledger_tender(y.method), a.branch_id, a.amount, 0),
                      public.jl(CASE WHEN v_pkg IS NOT NULL THEN 'liability_packages' ELSE 'liability_paid_not_delivered' END, a.branch_id, 0, a.amount - a.vat_portion),
                      public.jl('vat_payable', a.branch_id, 0, a.vat_portion)), NULL, NULL, NULL);
  IF y.method = 'balance' THEN -- 0256 (rulebook 75)
    PERFORM public.ledger_rule_balance_crossed(p_tenant, (SELECT b.id FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.payment_id = a.payment_id), p_event);
  END IF;
  -- 0211: a payment of a package can give VAT back at once (package_sync_vat)
  IF v_pkg IS NOT NULL THEN
    PERFORM public.ledger_rule_package_vat(p_tenant, v_pkg, p_event);
  END IF;
  RETURN v_id;
END
$$;--> statement-breakpoint
-- ledger_rule_receivable_collected (from 0123_ledger.sql): a balance paid in at another branch
CREATE OR REPLACE FUNCTION public.ledger_rule_receivable_collected(p_tenant uuid, p_payment uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a public.payment_allocations;
BEGIN
  SELECT * INTO a FROM public.payment_allocations x WHERE x.tenant_id = p_tenant AND x.payment_id = p_payment AND x.receivable_id IS NOT NULL;
  IF a.id IS NULL OR a.is_simulated THEN
    RETURN NULL;
  END IF;
  IF a.method = 'balance' THEN -- 0256 (rulebook 75)
    PERFORM public.ledger_rule_balance_crossed(p_tenant, (SELECT b.id FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.payment_id = a.payment_id), p_event);
  END IF;
  RETURN public.ledger_post(p_tenant, 'auto', 'receivable_collected:' || a.id, 'ReceivableCollected', 'payment_allocation', a.id, p_event,
    public.tax_local_date(p_tenant, a.created_at, a.branch_id),
    jsonb_build_array(public.jl(public.ledger_tender(a.method), a.branch_id, a.amount, 0), public.jl('patient_receivable', a.branch_id, 0, a.amount)), NULL, NULL, NULL);
END
$$;--> statement-breakpoint
-- ledger_rule_refund_paid (from 0249_refund_rules.sql): a balance paid in at another branch
CREATE OR REPLACE FUNCTION public.ledger_rule_refund_paid(p_tenant uuid, p_refund uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r public.refunds;
  b public.balance_entries;
BEGIN
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = p_tenant AND x.id = p_refund;
  IF r.id IS NULL OR r.state <> 'paid' OR r.destination <> 'cash' OR r.cash_entry_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO b FROM public.balance_entries x WHERE x.tenant_id = p_tenant AND x.id = r.cash_entry_id;
  PERFORM public.ledger_rule_balance_crossed(p_tenant, b.id, p_event); -- 0256 (rulebook 75)
  RETURN public.ledger_post(p_tenant, 'auto', 'refund_paid:' || r.id, 'RefundPaid', 'refund', r.id, p_event,
    public.tax_local_date(p_tenant, r.paid_at, r.branch_id),
    jsonb_build_array(public.jl('liability_patient_balance', r.branch_id, -b.amount, 0))
    || CASE WHEN r.paid_method = 'split' THEN jsonb_build_array(public.jl(public.ledger_tender('cash'), r.branch_id, 0, r.paid_cash), public.jl(public.ledger_tender('transfer'), r.branch_id, 0, -b.amount - r.paid_cash))
            ELSE jsonb_build_array(public.jl(public.ledger_tender(coalesce(r.paid_method, 'cash')), r.branch_id, 0, -b.amount)) END, NULL, NULL, NULL);
END
$$;--> statement-breakpoint
-- ── The posting map and its events ─────────────────────────────────────────────────────────────────────────────
-- ledger_post_event (from 0253_pharmacy_groups_repeats.sql): the events of this migration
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
    -- 0256 (P12)
    WHEN 'SupplierCreditWrittenOff' THEN public.ledger_rule_supplier_write_off(e.tenant_id, (p ->> 'return_id')::uuid, e.id)
    WHEN 'SupplierCreditNoteRecorded' THEN public.ledger_rule_supplier_credit_note(e.tenant_id, (p ->> 'credit_note_id')::uuid, e.id)
    WHEN 'SupplierCreditRefunded' THEN public.ledger_rule_supplier_credit_refund(e.tenant_id, (p ->> 'refund_id')::uuid, false, e.id)
    WHEN 'SupplierCreditRefundReversed' THEN public.ledger_rule_supplier_credit_refund(e.tenant_id, (p ->> 'refund_id')::uuid, true, e.id)
    WHEN 'HandoverSettled' THEN public.ledger_rule_handover_settled(e.tenant_id, (p ->> 'settlement_id')::uuid, e.id)
    WHEN 'VatInputCredited' THEN public.ledger_rule_vat_input(e.tenant_id, (p ->> 'credit_id')::uuid, e.id)
    ELSE NULL END;
END
$function$;--> statement-breakpoint
UPDATE public.event_consumers SET event_types = (SELECT array_agg(DISTINCT x) FROM unnest(event_types || ARRAY['SupplierCreditWrittenOff','SupplierCreditNoteRecorded','SupplierCreditRefunded',
  'SupplierCreditRefundReversed','HandoverSettled','VatInputCredited']) AS x) WHERE name = 'ledger.posting';--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_map_version() RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT 'draft-11-2026-12-24-p12'::text $$;--> statement-breakpoint
INSERT INTO public.compliance_config_versions (tenant_id, kind, version)
SELECT t.id, 'posting_map', public.ledger_map_version() FROM public.tenants t
ON CONFLICT (tenant_id, kind) DO UPDATE SET version = EXCLUDED.version;--> statement-breakpoint
-- ledger_journal_export (from 0189_ledger_commission_fixes.sql): entries of the earlier map versions stay in the file
CREATE OR REPLACE FUNCTION public.ledger_journal_export(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['finance']);
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ledger_period:' || a.tenant_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.domain_events de
      LEFT JOIN public.event_receipts er
        ON er.tenant_id = de.tenant_id AND er.event_id = de.id AND er.consumer = 'ledger.posting'
     WHERE de.tenant_id = a.tenant_id
       AND de.type IN ('OpeningImportApplied', 'OpeningImportReversed')
       AND (er.id IS NULL OR er.done_at IS NULL)
  ) THEN
    PERFORM public.audit_append('export', 'journal', NULL, 'denied', 'posting_incomplete');
    RETURN jsonb_build_object('refused', 'posting_incomplete');
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  -- a refusal RETURNS its reason (no raise) so the denied audit row commits with it
  PERFORM public.feature_gate_lock('journal_export');
  IF NOT public.feature_gate_open('journal_export') THEN
    PERFORM public.audit_append('export', 'journal', NULL, 'denied', 'posting_map_unsigned');
    RETURN jsonb_build_object('refused', 'posting_map_unsigned');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ledger_activations x WHERE x.tenant_id = a.tenant_id AND x.map_version = public.ledger_map_version()) THEN
    PERFORM public.audit_append('export', 'journal', NULL, 'denied', 'ledger_not_activated');
    RETURN jsonb_build_object('refused', 'ledger_not_activated');
  END IF;
  PERFORM public.audit_append('export', 'journal', NULL, 'success', 'journal_exported');
  RETURN jsonb_build_object('rows', coalesce((SELECT jsonb_agg(jsonb_build_object('date', public.ledger_booked_date(e.business_date, e.period, e.original_period), 'business_date', e.business_date, 'branch', b.code, 'account', c.key, 'debit', l.debit, 'credit', l.credit, 'reference', e.posting_key)
                                    ORDER BY public.ledger_booked_date(e.business_date, e.period, e.original_period), e.id, l.id)
                     FROM public.journal_entries e JOIN public.journal_lines l ON l.tenant_id = e.tenant_id AND l.entry_id = e.id
                     JOIN public.ledger_accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id
                     LEFT JOIN public.branches b ON b.tenant_id = l.tenant_id AND b.id = l.branch_id
                    WHERE e.tenant_id = a.tenant_id AND public.ledger_booked_date(e.business_date, e.period, e.original_period) BETWEEN p_from AND p_to
                      AND (e.kind <> 'auto' OR e.map_version IN (public.ledger_map_version(), 'draft-11-2026-11-19', 'draft-11-2026-11-26-t128'))), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- approval_subject (from 0255_commission_earned.sql): the two new requests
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
      -- 0250: also a payout of the balance (no bill), a refund to the balance that counts as a discount, and one the clinic caused
      SELECT jsonb_build_object('refund_id', r.id, 'number', i.number, 'item', cv.name, 'line_total', l.line_total, 'type', r.kind, 'cause', r.cause, 'destination', r.destination,
               -- the patient's money left on this item (as refund_request counts its room), or in the balance for a payout; other waiting refunds taken off
               'held', CASE WHEN r.kind = 'balance' THEN coalesce((SELECT b.balance FROM public.balance_accounts b WHERE b.tenant_id = r.tenant_id AND b.patient_id = r.patient_id), 0)
                              - coalesce((SELECT sum(o.amount) FROM public.refunds o WHERE o.tenant_id = r.tenant_id AND o.patient_id = r.patient_id AND o.kind = 'balance'
                                                                                        AND o.state IN ('requested','approved') AND o.id <> r.id), 0)
                            ELSE public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id) + CASE WHEN r.state IN ('requested','approved') THEN r.amount ELSE 0 END END,
               -- how it leaves while it is still open: money, of it cash; what this item was given away before (its discount and earlier goodwill)
               'money', g.money, 'cash', g.cash, 'given', CASE WHEN r.kind = 'goodwill' THEN public.line_given_away(l.tenant_id, l.id, r.id) END,
               'returned', r.returned_quantity, 'goods_left', r.goods_left)
        INTO v FROM public.refunds r LEFT JOIN public.invoices i ON i.tenant_id = r.tenant_id AND i.id = r.invoice_id
        LEFT JOIN public.invoice_lines l ON l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id
        LEFT JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
        LEFT JOIN LATERAL public.refund_legs(r.tenant_id, r.patient_id, r.invoice_line_id, r.amount, r.cause) g ON r.state IN ('requested','approved') AND r.destination = 'cash' AND r.cause IS NOT NULL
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
    WHEN 'commission_performer_correction' THEN -- 0255
      SELECT jsonb_build_object('treatment', cv.name, 'finished_at', e.finished_at, 'before', o.display_name, 'after', n.display_name, 'patient_id', w.patient_id, 'number', i.number, 'invoice_id', i.id)
        INTO v FROM public.commission_performer_corrections c JOIN public.treatment_executions e ON e.tenant_id = c.tenant_id AND e.id = c.execution_id
        JOIN public.visits w ON w.tenant_id = e.tenant_id AND w.id = e.visit_id
        LEFT JOIN public.invoice_lines l ON l.tenant_id = e.tenant_id AND l.id = public.commission_execution_line(e.tenant_id, e.id)
        LEFT JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
        JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        JOIN public.staff o ON o.tenant_id = c.tenant_id AND o.id = c.from_staff_id JOIN public.staff n ON n.tenant_id = c.tenant_id AND n.id = c.to_staff_id
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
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
    WHEN 'patient_merge_shortage' THEN -- P19: who is short after a merge was undone, and who used it
      SELECT jsonb_build_object('patient_id', s.patient_id, 'patient', p.full_name, 'mrn', p.mrn, 'used_by', q.full_name, 'used_by_mrn', q.mrn, 'amount', s.amount, 'undone_at', m.undone_at,
               'moved', coalesce((SELECT sum(b.amount) FROM public.balance_entries b WHERE b.tenant_id = m.tenant_id AND b.kind = 'merge_undo_in' AND b.source_kind = 'patient_merge' AND b.source_id = m.id), 0))
        INTO v FROM public.patient_merge_shortages s JOIN public.patient_merges m ON m.tenant_id = s.tenant_id AND m.id = s.merge_id
        JOIN public.patients p ON p.tenant_id = s.tenant_id AND p.id = s.patient_id
        JOIN public.patients q ON q.tenant_id = s.tenant_id AND q.id = CASE WHEN s.patient_id = m.merged_id THEN m.survivor_id ELSE m.merged_id END
       WHERE s.tenant_id = ap.tenant_id AND s.id = ap.subject_id AND s.approval_id = ap.id;
    WHEN 'letter_correction' THEN
      SELECT jsonb_build_object('letter_id', c.letter_id) INTO v FROM public.medical_letter_corrections c
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    WHEN 'supplier_write_off_request' THEN -- 0256
      SELECT jsonb_build_object('return_id', w.return_id, 'supplier', s.name, 'amount', w.amount, 'returned_at', t.returned_at, 'name', lb.name, 'unit', i.unit, 'quantity', t.quantity,
               'uncosted', e.uncosted, 'request_state', w.state, 'credited', e.state = 'received')
        INTO v FROM public.supplier_write_off_requests w JOIN public.suppliers s ON s.tenant_id = w.tenant_id AND s.id = w.supplier_id
        JOIN public.supplier_returns t ON t.tenant_id = w.tenant_id AND t.id = w.return_id JOIN public.supplier_credit_expectations e ON e.tenant_id = w.tenant_id AND e.return_id = w.return_id
        JOIN public.stock_batches b ON b.tenant_id = t.tenant_id AND b.id = t.batch_id JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE w.tenant_id = ap.tenant_id AND w.id = ap.subject_id AND w.approval_id = ap.id;
    WHEN 'handover_settlement' THEN -- 0256: no patient
      SELECT jsonb_build_object('name', cv.name, 'quantity', d.quantity, 'handed_at', d.handed_at, 'cost', h.cost, 'request_state', h.state)
        INTO v FROM public.handover_settlements h JOIN public.dispensings d ON d.tenant_id = h.tenant_id AND d.id = h.dispensing_id
        JOIN public.selection_items si ON si.tenant_id = d.tenant_id AND si.id = d.selection_item_id JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
       WHERE h.tenant_id = ap.tenant_id AND h.id = ap.subject_id AND h.approval_id = ap.id;
    ELSE
      RETURN NULL;
  END CASE;
  RETURN v || jsonb_build_object('kind', ap.subject_kind);
END
$$;--> statement-breakpoint
