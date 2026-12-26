-- 0490_cancel_payment: u-build-money (MF-1). Expand-only; R3 money, REVIEW_REQUIRED.
-- Batalkan Pembayaran: a receipt that should not have been taken (wrong bill, wrong amount, the patient changes her mind at the counter) is taken back while the shift
-- that took it is open. The cashier who took it asks with a reason, another person approves. Nothing is erased: every payment of the receipt gets a linked payment with
-- the amount below zero (payments.reverses_payment_id), with allocations and VAT below zero, in the same shift and with the method that counts now. Every reader that
-- adds up money therefore nets to zero, the bill is open again, the journal gets its mirror, commission and VAT go back by their own rules, and the receipt stays,
-- marked cancelled. Refused once something was given for the money, the money went on, or the drawer was counted: then it is a refund.
CREATE TABLE "payment_cancellations" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"shift_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"reason" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"approval_id" uuid NOT NULL,
	"command_key" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_as" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "payment_cancellations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "payment_cancellations_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "payment_cancellations_approval_key" UNIQUE("tenant_id","approval_id"),
	CONSTRAINT "payment_cancellations_check" CHECK ("payment_cancellations"."amount" between 1 and 6000000000000 and length("payment_cancellations"."reason") between 3 and 500
      and "payment_cancellations"."state" in ('pending','approved','rejected','cancelled') and ("payment_cancellations"."state" = 'pending') = ("payment_cancellations"."decided_at" is null)
      and "payment_cancellations"."requested_as" in ('owner','manager','fo_cashier','finance') and "payment_cancellations"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);--> statement-breakpoint
ALTER TABLE "payment_cancellations" ADD CONSTRAINT "payment_cancellations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_cancellations" ADD CONSTRAINT "payment_cancellations_receipt_fk" FOREIGN KEY ("tenant_id","branch_id","receipt_id") REFERENCES "public"."receipts"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_cancellations" ADD CONSTRAINT "payment_cancellations_invoice_fk" FOREIGN KEY ("tenant_id","branch_id","invoice_id") REFERENCES "public"."invoices"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_cancellations" ADD CONSTRAINT "payment_cancellations_shift_fk" FOREIGN KEY ("tenant_id","branch_id","shift_id") REFERENCES "public"."cash_shifts"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_cancellations" ADD CONSTRAINT "payment_cancellations_approval_fk" FOREIGN KEY ("tenant_id","approval_id") REFERENCES "public"."approvals"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_cancellations" ADD CONSTRAINT "payment_cancellations_requested_by_fk" FOREIGN KEY ("tenant_id","requested_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_cancellations_live_key" ON "payment_cancellations" USING btree ("tenant_id","receipt_id") WHERE "payment_cancellations"."state" in ('pending','approved');--> statement-breakpoint
CREATE INDEX "payment_cancellations_shift_idx" ON "payment_cancellations" USING btree ("tenant_id","shift_id");--> statement-breakpoint
ALTER TABLE public.payment_cancellations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY payment_cancellations_read ON public.payment_cancellations FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.kasir_readable(tenant_id, branch_id));--> statement-breakpoint
CREATE POLICY payment_cancellations_operator_read ON public.payment_cancellations FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.payment_cancellations', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.payment_cancellations TO clinic_app;--> statement-breakpoint
GRANT SELECT (id, tenant_id, branch_id, receipt_id, invoice_id, shift_id, amount, state, approval_id, requested_by, requested_as, requested_at, decided_at) ON public.payment_cancellations TO clinic_operator;--> statement-breakpoint
CREATE FUNCTION public.payment_cancellations_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payment cancellations are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'pending' OR NOT EXISTS (SELECT 1 FROM public.receipts r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.receipt_id AND r.invoice_id = NEW.invoice_id AND r.total = NEW.amount AND NOT r.is_simulated)
       OR EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = NEW.tenant_id AND y.receipt_id = NEW.receipt_id AND (y.shift_id, y.received_by) IS DISTINCT FROM (NEW.shift_id, NEW.requested_by))
       OR NOT EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = NEW.tenant_id AND ap.id = NEW.approval_id AND ap.type = 'payment_cancel'
         AND ap.subject_kind = 'payment_cancellation' AND ap.subject_id = NEW.id AND ap.state = 'pending' AND ap.amount_rupiah = NEW.amount AND ap.requested_by = NEW.requested_by) THEN
      RAISE EXCEPTION 'a cancellation copies its receipt and carries its own pending approval' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['state','decided_at']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['state','decided_at']) OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RAISE EXCEPTION 'a cancellation keeps its content; it is decided once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payment_cancellations_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER payment_cancellations_guard BEFORE INSERT OR UPDATE OR DELETE ON public.payment_cancellations FOR EACH ROW EXECUTE FUNCTION public.payment_cancellations_guard();--> statement-breakpoint
ALTER TABLE public.payment_cancellations ENABLE ALWAYS TRIGGER payment_cancellations_guard;--> statement-breakpoint
CREATE TRIGGER payment_cancellations_no_truncate BEFORE TRUNCATE ON public.payment_cancellations FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.payment_cancellations ENABLE ALWAYS TRIGGER payment_cancellations_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.payment_cancellations', 'tenant-ledger', 'cashier', '{owner,finance,auditor,manager,fo_cashier}', 'payment_cancel_ask, payment_cancel_sync (0490)', 'the branch of the receipt');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.payment_cancellations', 'personal');--> statement-breakpoint
INSERT INTO public.approval_types (key, label, requester_roles, approver_roles, owner_self) VALUES
  ('payment_cancel', 'Batalkan pembayaran', '{fo_cashier,manager,owner,finance}', '{owner,manager}', false);--> statement-breakpoint
-- ── the linked payment below zero ──
ALTER TABLE public.payments ADD COLUMN reverses_payment_id uuid, ADD COLUMN reference_use smallint NOT NULL DEFAULT 1;--> statement-breakpoint
ALTER TABLE public.payments ADD CONSTRAINT payments_reverses_fk FOREIGN KEY (tenant_id, branch_id, reverses_payment_id) REFERENCES public.payments(tenant_id, branch_id, id) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX payments_reverses_key ON public.payments (tenant_id, reverses_payment_id) WHERE reverses_payment_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE public.payments DROP CONSTRAINT payments_check, ADD CONSTRAINT payments_check CHECK (((seq >= 1) AND (seq <= 6) OR (reverses_payment_id IS NOT NULL) AND (seq >= 7) AND (seq <= 12)) AND (method = ANY (ARRAY['cash'::text, 'edc'::text, 'transfer'::text, 'qris'::text, 'qris_manual'::text, 'va'::text, 'payment_link'::text, 'balance'::text, 'paylater'::text])) AND (environment = ANY (ARRAY['production'::text, 'staging'::text, 'demo'::text, 'local'::text]))
  AND CASE WHEN reverses_payment_id IS NULL THEN amount BETWEEN 1 AND 1000000000000 AND (method = 'cash') = (cash_tendered IS NOT NULL) ELSE amount BETWEEN -1000000000000 AND -1 AND seq >= 7 AND cash_tendered IS NULL AND details IS NULL AND charge_id IS NULL AND NOT is_simulated END
  AND num_nonnulls(cash_tendered, change_given) IN (0, 2) AND (cash_tendered IS NULL OR cash_tendered BETWEEN amount AND 1000000000000 AND change_given = cash_tendered - amount)
  AND (details IS NULL OR jsonb_typeof(details) = 'object') AND (provider IS NULL OR length(provider) BETWEEN 1 AND 40) AND (provider_account IS NULL OR length(provider_account) BETWEEN 1 AND 80)
  AND (received_as = ANY (ARRAY['owner'::text, 'manager'::text, 'fo_cashier'::text, 'finance'::text])) AND reference_use BETWEEN 1 AND 1000);--> statement-breakpoint
ALTER TABLE public.payments DROP CONSTRAINT payments_qris_manual_check, ADD CONSTRAINT payments_qris_manual_check CHECK (method <> 'qris_manual' OR reverses_payment_id IS NOT NULL
  OR coalesce(details ->> 'reference', '') ~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$' AND coalesce(details - 'reference' = '{}'::jsonb, false) AND charge_id IS NULL AND NOT is_simulated);--> statement-breakpoint
ALTER TABLE public.payments DROP CONSTRAINT payments_paylater_check, ADD CONSTRAINT payments_paylater_check CHECK (method <> 'paylater' OR reverses_payment_id IS NOT NULL OR length(coalesce(details ->> 'provider', '')) BETWEEN 2 AND 40
  AND coalesce(details ->> 'reference', '') ~ '^[A-Za-z0-9][A-Za-z0-9_./-]{3,59}$' AND coalesce(details - 'provider' - 'reference' = '{}'::jsonb, false) AND charge_id IS NULL AND NOT is_simulated);--> statement-breakpoint
-- a reference pays once; the reference of a cancelled payment may pay once more (the money did come, only the bill was wrong): reference_use counts it
DROP INDEX public.payments_qris_manual_reference_key;--> statement-breakpoint
CREATE UNIQUE INDEX payments_qris_manual_reference_key ON public.payments (tenant_id, upper(details ->> 'reference'), reference_use) WHERE method = 'qris_manual' AND reverses_payment_id IS NULL;--> statement-breakpoint
DROP INDEX public.payments_paylater_reference_key;--> statement-breakpoint
CREATE UNIQUE INDEX payments_paylater_reference_key ON public.payments (tenant_id, upper(details ->> 'provider'), upper(details ->> 'reference'), reference_use) WHERE method = 'paylater' AND reverses_payment_id IS NULL;--> statement-breakpoint
ALTER TABLE public.payment_allocations DROP CONSTRAINT payment_allocations_check, ADD CONSTRAINT payment_allocations_check CHECK (num_nonnulls(invoice_line_id, top_up_id, booking_deposit_id, receivable_id) = 1
  AND (amount BETWEEN 1 AND 1000000000000 AND vat_portion BETWEEN 0 AND amount OR amount BETWEEN -1000000000000 AND -1 AND vat_portion BETWEEN amount AND 0 AND invoice_line_id IS NOT NULL)
  AND (method = ANY (ARRAY['cash'::text, 'edc'::text, 'transfer'::text, 'qris'::text, 'qris_manual'::text, 'va'::text, 'payment_link'::text, 'balance'::text, 'paylater'::text])) AND (environment = ANY (ARRAY['production'::text, 'staging'::text, 'demo'::text, 'local'::text])));--> statement-breakpoint
CREATE OR REPLACE VIEW public.payments_now WITH (security_invoker = true) AS
  SELECT y.id, y.tenant_id, y.branch_id, y.receipt_id, y.seq, y.invoice_id, y.patient_id, coalesce(c.method_to, y.method) AS method, y.amount,
         CASE WHEN c.id IS NULL THEN y.change_given END AS change_given, CASE WHEN c.id IS NULL THEN y.details ELSE c.details END AS details,
         y.environment, y.is_simulated, y.received_by, y.received_at, y.charge_id, y.shift_id, y.method AS first_method, c.id AS correction_id, c.decided_at AS corrected_at, y.reverses_payment_id
    FROM public.payments y LEFT JOIN public.payment_method_corrections c ON c.tenant_id = y.tenant_id AND c.payment_id = y.id AND c.state = 'approved';--> statement-breakpoint
CREATE FUNCTION public.payment_is_cancelled(p_tenant uuid, p_payment uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.payments r WHERE r.tenant_id = p_tenant AND r.reverses_payment_id = p_payment)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payment_is_cancelled(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payments_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  c public.payment_charges;
  o public.payments_now;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  -- 0490: the payment that takes another one back: the same receipt, bill, patient and cashier, the method that counts now, the amount below zero, under an approved cancellation
  IF NEW.reverses_payment_id IS NOT NULL THEN
    SELECT * INTO o FROM public.payments_now x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.reverses_payment_id;
    IF o.id IS NULL OR o.reverses_payment_id IS NOT NULL OR (NEW.branch_id, NEW.receipt_id, NEW.invoice_id, NEW.patient_id, NEW.method, NEW.amount, NEW.seq, NEW.environment, NEW.is_simulated, NEW.received_by)
         IS DISTINCT FROM (o.branch_id, o.receipt_id, o.invoice_id, o.patient_id, o.method, -o.amount, (o.seq + 6)::smallint, o.environment, o.is_simulated, o.received_by) OR NEW.reference_use <> 1
       OR NOT EXISTS (SELECT 1 FROM public.payment_cancellations x WHERE x.tenant_id = NEW.tenant_id AND x.receipt_id = NEW.receipt_id AND x.state = 'approved') THEN
      RAISE EXCEPTION 'a payment is taken back as it was, by an approved cancellation' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.method IN ('qris_manual','paylater') THEN
    NEW.reference_use := 1 + (SELECT count(*) FROM public.payments y WHERE y.tenant_id = NEW.tenant_id AND y.method = NEW.method AND upper(y.details ->> 'reference') = upper(NEW.details ->> 'reference')
      AND upper(y.details ->> 'provider') IS NOT DISTINCT FROM upper(NEW.details ->> 'provider') AND public.payment_is_cancelled(y.tenant_id, y.id));
  END IF;
  IF (NEW.method IN ('qris','va','payment_link')) <> (NEW.charge_id IS NOT NULL) OR NEW.webhook_event_id IS NOT NULL AND NEW.charge_id IS NULL THEN
    RAISE EXCEPTION 'a port payment names its charge; no other does' USING ERRCODE = '42501';
  END IF;
  -- 0356: a QRIS reference that a method correction holds pays once too; same constraint name, so the callers say the same thing
  IF NEW.method = 'qris_manual' AND EXISTS (SELECT 1 FROM public.payment_method_corrections mc WHERE mc.tenant_id = NEW.tenant_id AND mc.method_to = 'qris_manual' AND mc.state IN ('pending','approved')
       AND upper(mc.details ->> 'reference') = upper(NEW.details ->> 'reference') AND NOT public.payment_is_cancelled(mc.tenant_id, mc.payment_id)) THEN
    RAISE EXCEPTION 'QRIS reference held by a method correction' USING ERRCODE = '23505', CONSTRAINT = 'payments_qris_manual_reference_key';
  END IF;
  IF NEW.method = 'balance' AND (NEW.patient_id IS NULL OR NEW.is_simulated) THEN
    RAISE EXCEPTION 'a balance payment has a patient and is never simulated' USING ERRCODE = '42501';
  END IF;
  IF NEW.charge_id IS NOT NULL THEN
    SELECT * INTO c FROM public.payment_charges x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.charge_id;
    IF c.id IS NULL OR c.invoice_id <> NEW.invoice_id OR c.channel <> NEW.method
       OR (c.provider, c.provider_account, c.environment, c.is_simulated) IS DISTINCT FROM (NEW.provider, NEW.provider_account, NEW.environment, NEW.is_simulated) THEN
      RAISE EXCEPTION 'a port payment copies its charge' USING ERRCODE = '42501';
    END IF;
  END IF;
  -- T-076 (r3 3), T-077 (P1-3): a payment with no invoice is an Isi Saldo or a booking DP: cash, EDC or transfer, a patient, real, no
  -- charge, exactly one of its top-up or its deposit.
  IF NEW.invoice_id IS NULL THEN
    -- T-078 (r1 #3): exactly one of a top-up, a held deposit or a receivable collection (balance only for a collection).
    IF NEW.patient_id IS NULL OR NEW.is_simulated OR NEW.charge_id IS NOT NULL
       OR (NEW.method IN ('cash','edc','transfer','qris_manual','paylater') AND EXISTS (SELECT 1 FROM public.balance_top_ups u WHERE u.tenant_id = NEW.tenant_id AND u.receipt_id = NEW.receipt_id
                        AND u.branch_id = NEW.branch_id AND u.patient_id = NEW.patient_id AND u.amount = NEW.amount))::int
        + (NEW.method IN ('cash','edc','transfer','qris_manual','balance') AND EXISTS (SELECT 1 FROM public.booking_deposits u WHERE u.tenant_id = NEW.tenant_id AND u.receipt_id = NEW.receipt_id
                        AND u.branch_id = NEW.branch_id AND u.patient_id = NEW.patient_id AND u.amount = NEW.amount AND u.method = NEW.method AND u.state = 'held'))::int
        + (NEW.method IN ('cash','edc','transfer','balance','qris_manual','paylater') AND EXISTS (SELECT 1 FROM public.receivable_collections u JOIN public.receivables rc ON rc.tenant_id = u.tenant_id
                        AND rc.id = u.receivable_id WHERE u.tenant_id = NEW.tenant_id AND u.receipt_id = NEW.receipt_id AND u.branch_id = NEW.branch_id
                        AND public.patient_canonical(rc.tenant_id, rc.patient_id) = public.patient_canonical(NEW.tenant_id, NEW.patient_id)
                        AND u.amount = NEW.amount AND u.method = NEW.method))::int <> 1
       OR NOT EXISTS (SELECT 1 FROM public.receipts r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.receipt_id AND r.invoice_id IS NULL AND r.branch_id = NEW.branch_id
                        AND NOT r.is_simulated) THEN
      RAISE EXCEPTION 'a payment with no invoice is a balance top-up, a booking deposit or a receivable collection' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id
                   AND (i.state = 'issued' OR i.state = 'void' AND NEW.charge_id IS NOT NULL)
                   AND i.patient_id IS NOT DISTINCT FROM NEW.patient_id)
     OR NOT EXISTS (SELECT 1 FROM public.receipts r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.receipt_id AND r.invoice_id IS NOT DISTINCT FROM NEW.invoice_id AND r.branch_id = NEW.branch_id
                      AND r.is_simulated = NEW.is_simulated) THEN
    RAISE EXCEPTION 'a payment is for an issued invoice, its patient and its receipt' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payment_allocations_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  p public.payments;
  l public.invoice_lines;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  SELECT * INTO p FROM public.payments x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.payment_id;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.invoice_line_id;
  -- 0490: what a cancelled payment gave to a line goes back to the rupiah, its VAT too
  IF NEW.amount < 0 THEN
    IF p.reverses_payment_id IS NULL OR (NEW.method, NEW.is_simulated) IS DISTINCT FROM (p.method, p.is_simulated)
       OR NOT EXISTS (SELECT 1 FROM public.payment_allocations o WHERE o.tenant_id = NEW.tenant_id AND o.payment_id = p.reverses_payment_id AND o.invoice_line_id = NEW.invoice_line_id
                         AND o.amount = -NEW.amount AND o.vat_portion = -NEW.vat_portion AND o.branch_id = NEW.branch_id) THEN
      RAISE EXCEPTION 'an allocation is taken back as it was' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- T-078: a receivable allocation: the payment of a collection receipt of this receivable, no invoice, real, no VAT portion, the
  -- collection's amount; one allocation per payment (partial unique index); never above the open amount.
  IF NEW.receivable_id IS NOT NULL THEN
    IF p.id IS NULL OR p.invoice_id IS NOT NULL OR NEW.is_simulated OR NEW.vat_portion <> 0 OR p.amount <> NEW.amount
       OR NOT EXISTS (SELECT 1 FROM public.receivable_collections c JOIN public.receivables r ON r.tenant_id = c.tenant_id AND r.id = c.receivable_id
                       WHERE c.tenant_id = NEW.tenant_id AND c.receipt_id = p.receipt_id AND c.receivable_id = NEW.receivable_id AND c.amount = NEW.amount
                         AND c.method = p.method AND r.state = 'open' AND NEW.amount <= r.amount - r.collected_amount - r.written_off_amount)
       OR (NEW.method, NEW.provider, NEW.provider_account, NEW.environment, NEW.is_simulated) IS DISTINCT FROM (p.method, p.provider, p.provider_account, p.environment, p.is_simulated) THEN
      RAISE EXCEPTION 'a receivable allocation names its collection' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- T-077: a deposit allocation names its deposit (the payment of its receipt, the same amount, its VAT); no line; one per deposit.
  IF NEW.booking_deposit_id IS NOT NULL THEN
    IF p.id IS NULL OR p.invoice_id IS NOT NULL
       OR EXISTS (SELECT 1 FROM public.payment_allocations a WHERE a.tenant_id = NEW.tenant_id AND (a.payment_id = NEW.payment_id OR a.booking_deposit_id = NEW.booking_deposit_id))
       OR NOT EXISTS (SELECT 1 FROM public.booking_deposits u WHERE u.tenant_id = NEW.tenant_id AND u.id = NEW.booking_deposit_id AND u.state = 'held'
         AND u.receipt_id = p.receipt_id AND u.amount = p.amount AND u.amount = NEW.amount AND u.vat_amount = NEW.vat_portion AND u.method = p.method)
       OR NEW.is_simulated
       OR (NEW.method, NEW.provider, NEW.provider_account, NEW.environment, NEW.is_simulated) IS DISTINCT FROM (p.method, p.provider, p.provider_account, p.environment, p.is_simulated) THEN
      RAISE EXCEPTION 'a deposit allocation names its deposit' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- T-076: a top-up allocation names its top-up (the payment of its receipt, the same amount); no line.
  IF NEW.top_up_id IS NOT NULL THEN
    IF p.id IS NULL OR p.invoice_id IS NOT NULL
       OR EXISTS (SELECT 1 FROM public.payment_allocations a WHERE a.tenant_id = NEW.tenant_id AND (a.payment_id = NEW.payment_id OR a.top_up_id = NEW.top_up_id))
       OR NOT EXISTS (SELECT 1 FROM public.balance_top_ups u WHERE u.tenant_id = NEW.tenant_id AND u.id = NEW.top_up_id
         AND u.receipt_id = p.receipt_id AND u.amount = p.amount AND u.amount = NEW.amount) OR NEW.vat_portion <> 0 OR NEW.is_simulated
       OR (NEW.method, NEW.provider, NEW.provider_account, NEW.environment, NEW.is_simulated) IS DISTINCT FROM (p.method, p.provider, p.provider_account, p.environment, p.is_simulated) THEN
      RAISE EXCEPTION 'a top-up allocation names its top-up' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF p.id IS NULL OR l.id IS NULL OR l.invoice_id <> p.invoice_id
     OR (NEW.method, NEW.provider, NEW.provider_account, NEW.environment, NEW.is_simulated)
        IS DISTINCT FROM (p.method, p.provider, p.provider_account, p.environment, p.is_simulated)
     OR (SELECT coalesce(sum(a.amount), 0) FROM public.payment_allocations a WHERE a.tenant_id = NEW.tenant_id AND a.invoice_line_id = NEW.invoice_line_id
          AND a.is_simulated = NEW.is_simulated) + NEW.amount
        + (SELECT coalesce(sum(d.amount), 0) FROM public.booking_deposits d WHERE d.tenant_id = NEW.tenant_id AND d.applied_line_id = NEW.invoice_line_id AND d.state = 'applied')
        > l.line_total - l.cancelled_amount - l.receivable_amount
     OR public.discount_pending(l.tenant_id, l.id) -- T-080: never on a pending discount line
     OR (SELECT coalesce(sum(a.amount), 0) FROM public.payment_allocations a WHERE a.tenant_id = NEW.tenant_id AND a.payment_id = NEW.payment_id) + NEW.amount > p.amount THEN
    RAISE EXCEPTION 'an allocation stays within its payment and its line' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.invoice_lines_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'invoice lines are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
  -- T-105 G-Q4 S1 >>
    IF NEW.selection_item_id IS NOT NULL OR NEW.dispensing_id IS NOT NULL THEN
      RAISE EXCEPTION 'a selection link is set by invoice_issue only' USING ERRCODE = '42501';
    END IF;
  -- T-105 G-Q4 S1 <<
    IF NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id AND i.state = 'draft') THEN
      RAISE EXCEPTION 'lines are added to a draft invoice only' USING ERRCODE = '42501';
    END IF;
    IF NEW.plan_item_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id
                                                     AND i.visit_id IS NOT NULL AND NOT i.counter) THEN
      RAISE EXCEPTION 'an addition line is on a visit invoice' USING ERRCODE = '42501';
    END IF;
    IF NEW.discount_approval_id IS NOT NULL AND (NEW.discount <> 0 OR NOT EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = NEW.tenant_id
         AND ap.id = NEW.discount_approval_id AND ap.type = 'manual_discount' AND ap.subject_kind = 'invoice_line' AND ap.subject_id = NEW.id AND ap.state = 'pending'
         AND ap.amount_rupiah BETWEEN 1 AND NEW.unit_price * NEW.quantity)) THEN
      RAISE EXCEPTION 'a requested discount opens at full price with its own pending approval' USING ERRCODE = '42501';
    END IF;
    IF NEW.discount_kind = 'promo' AND (NEW.discount < 1 OR NEW.discount_approval_id IS NOT NULL OR NEW.substitution_id IS NOT NULL) THEN -- T-081
      RAISE EXCEPTION 'a promo line opens with its discount and no approval' USING ERRCODE = '42501';
    END IF;
    IF NEW.cancelled_amount <> 0 OR NEW.moved_to_balance <> 0 OR NEW.vat_reversed_amount <> 0 OR NEW.receivable_amount <> 0 THEN
      RAISE EXCEPTION 'a line opens with nothing cancelled or moved' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- T-105 G-Q4 S1 >>
  -- the link is set once, from NULL, while the invoice is still a draft (inside invoice_issue, before it is issued); then immutable
  IF (NEW.selection_item_id, NEW.dispensing_id) IS DISTINCT FROM (OLD.selection_item_id, OLD.dispensing_id) AND NOT (
       OLD.selection_item_id IS NULL AND OLD.dispensing_id IS NULL AND public.app_selection_link() = NEW.id::text
       AND EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id AND i.state = 'draft')) THEN
    RAISE EXCEPTION 'an invoice line selection link is set once by invoice_issue' USING ERRCODE = '42501';
  END IF;
  -- T-105 G-Q4 S1 <<
  -- q-market-2: promo_take_off puts the full price back, once, before any payment; a DP already on the line stays on it
  IF OLD.discount_kind = 'promo' AND NEW.discount_kind IS NULL AND public.app_promo_take_off() = OLD.id::text THEN
    IF to_jsonb(NEW) - ARRAY['discount','discount_kind','line_total','vat_base','vat_amount'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['discount','discount_kind','line_total','vat_base','vat_amount']
       OR NEW.discount <> 0 OR NEW.line_total <> OLD.unit_price * OLD.quantity OR OLD.cancelled_amount <> 0 OR OLD.moved_to_balance <> 0 OR OLD.receivable_amount <> 0 OR OLD.vat_reversed_amount <> 0
       OR OLD.tax_document_ref IS NOT NULL OR EXISTS (SELECT 1 FROM public.payment_allocations a WHERE a.tenant_id = OLD.tenant_id AND a.invoice_line_id = OLD.id)
       OR NOT EXISTS (SELECT 1 FROM public.invoices iv, public.tax_vat_split(NEW.line_total, OLD.tax_category, iv.is_pkp_at_issue) s
                                                             WHERE iv.tenant_id = OLD.tenant_id AND iv.id = OLD.invoice_id AND iv.state = 'issued' AND s.base = NEW.vat_base AND s.vat = NEW.vat_amount) THEN
      RAISE EXCEPTION 'an invoice line is frozen' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.invoice_id, NEW.item_id, NEW.catalog_version_id, NEW.quantity, NEW.unit_price,
      NEW.tax_category, NEW.tax_basis, NEW.created_at, NEW.plan_item_id, NEW.substitution_id, NEW.discount_kind, NEW.discount_approval_id)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.invoice_id, OLD.item_id, OLD.catalog_version_id, OLD.quantity, OLD.unit_price,
      OLD.tax_category, OLD.tax_basis, OLD.created_at, OLD.plan_item_id, OLD.substitution_id, OLD.discount_kind, OLD.discount_approval_id)
     -- T-080: discount, total and VAT change once, from 0 to the approved amount, on an untouched line
     OR (NEW.discount, NEW.line_total, NEW.vat_base, NEW.vat_amount) IS DISTINCT FROM (OLD.discount, OLD.line_total, OLD.vat_base, OLD.vat_amount)
        AND NOT coalesce(OLD.discount = 0 AND OLD.discount_approval_id IS NOT NULL AND OLD.vat_recognised_amount = 0 AND OLD.cancelled_amount = 0
                 AND OLD.moved_to_balance = 0 AND OLD.receivable_amount = 0 AND OLD.tax_document_ref IS NULL AND public.kasir_line_paid(OLD.tenant_id, OLD.id) = 0
                 AND NEW.line_total = OLD.unit_price * OLD.quantity - NEW.discount
                 AND (NEW.vat_base, NEW.vat_amount) = (SELECT s.base, s.vat FROM public.invoices iv, public.tax_vat_split(NEW.line_total, OLD.tax_category, iv.is_pkp_at_issue) s
                                                        WHERE iv.tenant_id = OLD.tenant_id AND iv.id = OLD.invoice_id)
                 AND NEW.discount = (SELECT ap.amount_rupiah FROM public.approvals ap WHERE ap.tenant_id = OLD.tenant_id AND ap.id = OLD.discount_approval_id AND ap.state = 'approved')
                 AND NOT EXISTS (SELECT 1 FROM public.payment_allocations a WHERE a.tenant_id = OLD.tenant_id AND a.invoice_line_id = OLD.id), false)
        -- (coalesce: no approved approval → the subquery is NULL, and a NULL here must refuse, not pass)
     OR NEW.cancelled_amount < OLD.cancelled_amount -- units may be taken off one after another, never put back
     OR NEW.moved_to_balance < OLD.moved_to_balance OR NEW.moved_to_balance > public.kasir_line_paid(NEW.tenant_id, NEW.id)
     -- T-078: the receivable remainder is set once, from 0, within the unpaid remainder at that moment.
     OR OLD.receivable_amount <> 0 AND NEW.receivable_amount <> OLD.receivable_amount
     OR OLD.receivable_amount = 0 AND NEW.receivable_amount > NEW.line_total - NEW.cancelled_amount - public.kasir_line_paid(NEW.tenant_id, NEW.id)
     OR NEW.vat_reversed_amount < OLD.vat_reversed_amount
     -- 0490: VAT of a cancelled payment goes back with it, never below what the line's payments and DP still carry
     OR NEW.vat_recognised_amount < OLD.vat_recognised_amount
        AND NOT (NEW.vat_recognised_amount = coalesce((SELECT sum(a.vat_portion) FROM public.payment_allocations a WHERE a.tenant_id = OLD.tenant_id AND a.invoice_line_id = OLD.id AND NOT a.is_simulated), 0)
                   + coalesce((SELECT sum(d.vat_amount) FROM public.booking_deposits d WHERE d.tenant_id = OLD.tenant_id AND d.applied_line_id = OLD.id AND d.state = 'applied'), 0)
                 AND EXISTS (SELECT 1 FROM public.payment_allocations a WHERE a.tenant_id = OLD.tenant_id AND a.invoice_line_id = OLD.id AND a.amount < 0))
     OR OLD.vat_recognised_at IS NOT NULL AND NEW.vat_recognised_at IS DISTINCT FROM OLD.vat_recognised_at AND NEW.vat_recognised_amount = OLD.vat_recognised_amount
     OR OLD.tax_document_ref IS NOT NULL AND NEW.tax_document_ref IS DISTINCT FROM OLD.tax_document_ref THEN
    RAISE EXCEPTION 'an invoice line is frozen' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_usages_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'promo usages are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'reserved' OR NOT EXISTS (
         SELECT 1 FROM public.invoice_lines l JOIN public.promo_code_versions v ON v.tenant_id = l.tenant_id AND v.id = NEW.version_id
          WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.invoice_line_id AND l.invoice_id = NEW.invoice_id AND l.branch_id = NEW.branch_id
            AND l.discount_kind = 'promo' AND l.discount = NEW.discount AND v.promo_id = NEW.promo_id) THEN
      RAISE EXCEPTION 'a promo usage opens reserved on its promo line' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.promo_id, NEW.version_id, NEW.invoice_id, NEW.invoice_line_id, NEW.patient_id, NEW.discount, NEW.reserved_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.promo_id, OLD.version_id, OLD.invoice_id, OLD.invoice_line_id, OLD.patient_id, OLD.discount, OLD.reserved_at)
     OR NOT (NEW.state = OLD.state AND (NEW.consumed_at, NEW.released_at, NEW.release_code) IS NOT DISTINCT FROM (OLD.consumed_at, OLD.released_at, OLD.release_code)
             OR OLD.state = 'reserved' AND NEW.state = 'consumed'
             -- 0490: the payment that used it was cancelled and the line is open again
             OR OLD.state = 'consumed' AND NEW.state = 'reserved' AND NEW.consumed_at IS NULL AND EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
                  WHERE al.tenant_id = OLD.tenant_id AND al.invoice_line_id = OLD.invoice_line_id AND al.amount < 0 AND public.kasir_line_paid(l.tenant_id, l.id) + l.receivable_amount < l.line_total - l.cancelled_amount)
             OR OLD.state = 'reserved' AND NEW.state = 'released' AND NEW.release_code IN ('void','removed')
             OR OLD.state = 'consumed' AND NEW.state = 'released' AND NEW.release_code = 'refunded_full' AND NEW.consumed_at = OLD.consumed_at) THEN
    RAISE EXCEPTION 'a promo usage moves reserved → consumed → released (full refund) or reserved → released (void, removal)' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.tender_reference_refusal(p_tenant uuid, p_method text, p_details jsonb) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_method = 'qris_manual' AND (jsonb_typeof(p_details) IS DISTINCT FROM 'object' OR p_details - 'reference' <> '{}'::jsonb
                                       OR coalesce(p_details ->> 'reference', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$') THEN 'qris_reference'
    WHEN p_method = 'qris_manual' AND EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.method = 'qris_manual' AND upper(y.details ->> 'reference') = upper(p_details ->> 'reference') AND NOT public.payment_is_cancelled(y.tenant_id, y.id))
      THEN 'qris_reference_used'
    WHEN p_method = 'paylater' AND EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.method = 'paylater' AND upper(y.details ->> 'provider') = upper(p_details ->> 'provider')
                                             AND upper(y.details ->> 'reference') = upper(p_details ->> 'reference') AND NOT public.payment_is_cancelled(y.tenant_id, y.id)) THEN 'paylater_reference_used' END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payment_receive(p_key text, p_invoice uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  i public.invoices;
  v_at timestamptz := clock_timestamp();
  v_t jsonb;
  v_sum bigint := 0;
  v_r jsonb;
  v_con text;
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice FOR UPDATE;
  IF i.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice %', i.state USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = i.tenant_id AND ap.type = 'invoice_void' AND ap.subject_id = i.id AND ap.state = 'pending') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: void_pending' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'tenders' <> '{}'::jsonb OR jsonb_typeof(p -> 'tenders') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p -> 'tenders') NOT BETWEEN 1 AND 6
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t
                 WHERE jsonb_typeof(t) IS DISTINCT FROM 'object' OR t - 'method' - 'amount' - 'cash_tendered' - 'details' <> '{}'::jsonb
                    OR coalesce(t ->> 'method', '') NOT IN ('cash','edc','transfer','qris','qris_manual','va','payment_link','balance','paylater')
                    OR jsonb_typeof(t -> 'amount') IS DISTINCT FROM 'number' OR (t ->> 'amount') !~ '^[1-9]\d{0,12}$'
                    OR (t ->> 'method' = 'cash') <> (t ? 'cash_tendered')
                    OR t ? 'cash_tendered' AND (jsonb_typeof(t -> 'cash_tendered') IS DISTINCT FROM 'number' OR (t ->> 'cash_tendered') !~ '^[1-9]\d{0,12}$'
                                                 OR (t ->> 'cash_tendered')::bigint < (t ->> 'amount')::bigint)
                    OR t ? 'details' AND (t ->> 'method' NOT IN ('edc','transfer','qris_manual','paylater') OR jsonb_typeof(t -> 'details') IS DISTINCT FROM 'object'
                                          OR (t -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' - 'instalment_months' - 'provider' <> '{}'::jsonb
                                          OR EXISTS (SELECT 1 FROM jsonb_each(t -> 'details') d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)))
     OR (SELECT count(*) FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'cash') > 1
     OR (SELECT count(*) FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'balance') > 1 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tenders' USING ERRCODE = '22023';
  END IF;
  -- HYG-AUDIT-35: a manual QRIS tender carries only its reference (the RRN or transaction id from the merchant app), required.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'qris_manual'
               AND (jsonb_typeof(t -> 'details') IS DISTINCT FROM 'object' OR (t -> 'details') - 'reference' <> '{}'::jsonb
                    OR coalesce(t #>> '{details,reference}', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference' USING ERRCODE = '22023';
  END IF;
  -- One reference pays once per tenant (case-insensitive): not twice in this Terima, not again after an earlier one. The unique
  -- index payments_qris_manual_reference_key settles a race (mapped below).
  IF (SELECT count(*) - count(DISTINCT upper(t #>> '{details,reference}')) FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'qris_manual') > 0
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t JOIN public.payments y
                  ON y.tenant_id = a.tenant_id AND y.method = 'qris_manual' AND upper(y.details ->> 'reference') = upper(t #>> '{details,reference}') AND NOT public.payment_is_cancelled(y.tenant_id, y.id)
                 WHERE t ->> 'method' = 'qris_manual') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference_used' USING ERRCODE = '22023';
  END IF;
  -- q-market-3, 4: a card instalment, and a paylater with its provider and a reference that pays once (payments_paylater_reference_key settles a race)
  SELECT public.tender_refusal(t ->> 'method', t -> 'details') INTO v_con FROM jsonb_array_elements(p -> 'tenders') t WHERE public.tender_refusal(t ->> 'method', t -> 'details') IS NOT NULL LIMIT 1;
  IF v_con IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: %', v_con USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'paylater' GROUP BY t #>> '{details,provider}', upper(t #>> '{details,reference}') HAVING count(*) > 1)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t JOIN public.payments y ON y.tenant_id = a.tenant_id AND y.method = 'paylater'
                   AND upper(y.details ->> 'provider') = upper(t #>> '{details,provider}') AND upper(y.details ->> 'reference') = upper(t #>> '{details,reference}') AND NOT public.payment_is_cancelled(y.tenant_id, y.id)
                 WHERE t ->> 'method' = 'paylater') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: paylater_reference_used' USING ERRCODE = '22023';
  END IF;
  FOR v_t IN SELECT t FROM jsonb_array_elements(p -> 'tenders') t LOOP
    IF v_t ->> 'method' IN ('qris','va','payment_link') THEN
      RAISE EXCEPTION 'ERR_NOT_AVAILABLE: payment_port' USING ERRCODE = '55000';
    ELSIF NOT public.kasir_method_enabled(v_t ->> 'method', v_at) THEN
      RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
    ELSIF v_t ->> 'method' = 'balance' AND i.patient_id IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_AVAILABLE: balance' USING ERRCODE = '55000';
    END IF;
    v_sum := v_sum + (v_t ->> 'amount')::bigint;
  END LOOP;
  -- Lines in id order, locked; the outstanding is read under the lock.
  PERFORM 1 FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id ORDER BY l.id FOR UPDATE;
  IF public.kasir_payable(i.tenant_id, i.id) = 0 AND public.kasir_outstanding(i.tenant_id, i.id) > 0 THEN -- T-080
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: discount_pending' USING ERRCODE = '55000';
  END IF;
  IF v_sum > public.kasir_payable(i.tenant_id, i.id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: overpayment' USING ERRCODE = '22023';
  END IF;
  PERFORM public.promo_payment_check(i.tenant_id, i.id, p -> 'tenders'); -- q-market-2: a code that asks for its own payment
  IF EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = i.tenant_id AND pk.invoice_id = i.id AND public.kasir_line_paid(pk.tenant_id, pk.invoice_line_id) = 0
               AND v_sum < pk.min_dp) THEN
    RAISE EXCEPTION 'ERR_MIN_DP_NOT_MET: min_dp' USING ERRCODE = 'P0422';
  END IF;
  BEGIN
    v_r := public.kasir_record_payment(i, p_key, p -> 'tenders', NULL, a.staff_id, a.role, v_at);
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_con = CONSTRAINT_NAME;
    IF v_con = 'payments_qris_manual_reference_key' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference_used' USING ERRCODE = '22023';
    ELSIF v_con = 'payments_paylater_reference_key' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: paylater_reference_used' USING ERRCODE = '22023';
    END IF;
    RAISE;
  END;
  PERFORM public.audit_append('money_correction', 'receipt', (v_r ->> 'receipt_id')::uuid, 'success', 'payment_received');
  RETURN jsonb_build_object('receipt_id', v_r -> 'receipt_id', 'number', v_r -> 'number', 'paid', v_r -> 'paid', 'change', v_r -> 'change',
    'outstanding', public.kasir_outstanding(i.tenant_id, i.id));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payment_correction_blocker(p_tenant uuid, p_payment uuid, p_to text, p_details jsonb)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  y public.payments_now;
  v_at timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO y FROM public.payments_now x WHERE x.tenant_id = p_tenant AND x.id = p_payment;
  IF y.reverses_payment_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.payment_cancellations x WHERE x.tenant_id = p_tenant AND x.receipt_id = y.receipt_id AND x.state IN ('pending','approved')) THEN
    RETURN 'cancelled'; -- 0490
  ELSIF y.charge_id IS NOT NULL OR y.is_simulated THEN
    RETURN 'online';
  ELSIF y.method NOT IN ('cash','edc','transfer','qris_manual') THEN
    RETURN 'method_fixed';
  ELSIF NOT EXISTS (SELECT 1 FROM public.cash_shifts s WHERE s.tenant_id = y.tenant_id AND s.id = y.shift_id AND s.state = 'open') THEN
    RETURN 'shift_not_open';
  END IF;
  -- money of this payment went back, or is asked back, by the way it was recorded
  IF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.refunds r ON r.tenant_id = al.tenant_id AND r.invoice_line_id = al.invoice_line_id AND r.state <> 'failed'
              WHERE al.tenant_id = y.tenant_id AND al.payment_id = y.id)
     OR EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = y.tenant_id AND d.receipt_id = y.receipt_id
                  AND (d.state = 'refunded' OR EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = d.tenant_id AND r.invoice_line_id = d.applied_line_id AND r.state <> 'failed')
                    -- moved to the balance and asked back from there
                    OR d.state = 'moved_to_balance' AND EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = d.tenant_id AND r.kind = 'balance' AND r.state <> 'failed' AND r.requested_at >= y.received_at
                         AND r.patient_id = ANY (public.patient_cluster(d.tenant_id, public.patient_canonical(d.tenant_id, y.patient_id))))))
     OR EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.refunds r ON r.tenant_id = al.tenant_id AND r.kind = 'balance' AND r.state <> 'failed' AND r.requested_at >= y.received_at
                  AND r.patient_id = ANY (public.patient_cluster(y.tenant_id, public.patient_canonical(y.tenant_id, y.patient_id)))
                 WHERE al.tenant_id = y.tenant_id AND al.payment_id = y.id AND al.top_up_id IS NOT NULL) THEN
    RETURN 'refunded';
  END IF;
  -- a payout already took it (the terms of gateway_settlement_record)
  IF y.method IN ('edc','qris_manual') AND y.amount >
       coalesce((SELECT sum(x.amount) FROM public.payments_now x WHERE x.tenant_id = y.tenant_id AND x.branch_id = y.branch_id AND x.method = y.method AND NOT x.is_simulated), 0)
     - coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = y.tenant_id AND d.branch_id = y.branch_id AND d.state = 'refunded' AND d.refund_method = y.method), 0)
     - coalesce((SELECT sum(g.gross) FROM public.gateway_settlements_now g WHERE g.tenant_id = y.tenant_id AND g.branch_id = y.branch_id AND g.method = y.method), 0) THEN
    RETURN 'settled';
  END IF;
  IF y.method = 'cash' AND y.amount > (SELECT e.expected FROM public.cash_shift_expected(y.tenant_id, y.shift_id) e WHERE e.method = 'cash') THEN
    RETURN 'drawer_short';
  END IF;
  IF p_to IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_to NOT IN ('cash','edc','transfer','qris_manual') OR p_to = y.method THEN
    RETURN 'method';
  ELSIF NOT public.kasir_method_enabled(p_to, v_at) THEN
    RETURN 'method_disabled';
  ELSIF p_details IS NOT NULL AND (p_to = 'cash' OR jsonb_typeof(p_details) <> 'object' OR p_details - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' - 'instalment_months' <> '{}'::jsonb
          OR EXISTS (SELECT 1 FROM jsonb_each(p_details) d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)) THEN
    RETURN 'details';
  ELSIF public.tender_refusal(p_to, p_details) IS NOT NULL THEN
    RETURN public.tender_refusal(p_to, p_details);
  END IF;
  IF p_to = 'qris_manual' THEN
    IF coalesce(p_details ->> 'reference', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$' OR p_details - 'reference' <> '{}'::jsonb THEN
      RETURN 'qris_reference';
    ELSIF EXISTS (SELECT 1 FROM public.payments_now x WHERE x.tenant_id = p_tenant AND x.id <> y.id AND x.method = 'qris_manual' AND upper(x.details ->> 'reference') = upper(p_details ->> 'reference') AND NOT public.payment_is_cancelled(x.tenant_id, x.id))
       OR EXISTS (SELECT 1 FROM public.payment_method_corrections c WHERE c.tenant_id = p_tenant AND c.payment_id <> y.id AND c.method_to = 'qris_manual' AND c.state IN ('pending','approved')
                     AND upper(c.details ->> 'reference') = upper(p_details ->> 'reference')) THEN
      RETURN 'qris_reference_used';
    END IF;
  END IF;
  -- a promo code given for one way of paying (0327) does not survive another way
  IF EXISTS (SELECT 1 FROM public.promo_usages u JOIN public.promo_code_versions v ON v.tenant_id = u.tenant_id AND v.id = u.version_id AND v.pay_method IS NOT NULL
              WHERE u.tenant_id = p_tenant AND u.invoice_id = coalesce(y.invoice_id, (SELECT o.invoice_id FROM public.receipts o WHERE o.tenant_id = p_tenant AND o.id = public.receipt_elsewhere(p_tenant, y.receipt_id))) AND u.state <> 'released'
                AND public.promo_pays_with(y.method, y.details, v.pay_method, v.pay_bank) AND NOT public.promo_pays_with(p_to, p_details, v.pay_method, v.pay_bank)) THEN
    RETURN 'promo_method';
  END IF;
  RETURN NULL;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payment_method_correct(p_key text, p_payment uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  y public.payments_now;
  c public.payment_method_corrections;
  v_id uuid := public.uuid_generate_v7();
  v_to text := p ->> 'method';
  v_details jsonb := NULLIF(p -> 'details', '{}'::jsonb);
  v_reason text := btrim(coalesce(p ->> 'reason', ''));
  v_block text;
  v_approval uuid;
BEGIN
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'details' - 'reason' <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: correction' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO y FROM public.payments_now x WHERE x.tenant_id = a.tenant_id AND x.id = p_payment;
  IF y.id IS NULL OR a.branch_id IS NOT NULL AND y.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: payment not found' USING ERRCODE = 'P0002';
  END IF;
  IF y.received_by <> a.staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the cashier who took this payment' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.payment_method_corrections x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF c.id IS NOT NULL THEN
    IF (c.payment_id, c.method_to, c.details, c.reason) IS DISTINCT FROM (p_payment, v_to, v_details, v_reason) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a correction with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN c.id;
  END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: correction_reason' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.cash_shifts s WHERE s.tenant_id = a.tenant_id AND s.id = y.shift_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.payment_method_corrections x WHERE x.tenant_id = a.tenant_id AND x.payment_id = y.id AND x.state = 'pending') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_pending' USING ERRCODE = '55000';
  END IF;
  v_block := public.payment_correction_blocker(a.tenant_id, y.id, coalesce(v_to, ''), v_details);
  IF v_block IN ('cancelled','online','method_fixed','shift_not_open','refunded','settled','drawer_short') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  ELSIF v_block = 'method_disabled' THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  ELSIF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: %', v_block USING ERRCODE = '22023';
  END IF;
  v_approval := public.approval_request('payment_method_correction', 'payment_method_correction', v_id, v_reason, y.branch_id, y.amount);
  INSERT INTO public.payment_method_corrections (id, tenant_id, branch_id, payment_id, receipt_id, shift_id, method_from, method_to, details, amount, reason, approval_id, command_key, requested_by, requested_as)
  VALUES (v_id, a.tenant_id, y.branch_id, y.id, y.receipt_id, y.shift_id, y.method, v_to, v_details, y.amount, v_reason, v_approval, p_key, a.staff_id, a.role);
  PERFORM public.audit_append('money_correction', 'payment', y.id, 'success', 'method_correction_asked');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- why a receipt cannot be taken back (NULL: it can). One answer for the page, the request and the approval.
CREATE FUNCTION public.payment_cancel_blocker(p_tenant uuid, p_receipt uuid) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r public.receipts;
  i public.invoices;
  v_shift uuid;
BEGIN
  SELECT * INTO r FROM public.receipts x WHERE x.tenant_id = p_tenant AND x.id = p_receipt;
  IF r.invoice_id IS NULL THEN
    RETURN CASE WHEN EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.receipt_id = r.id) THEN 'is_deposit'
                WHEN EXISTS (SELECT 1 FROM public.balance_top_ups d WHERE d.tenant_id = p_tenant AND d.receipt_id = r.id) THEN 'is_top_up' ELSE 'is_receivable' END;
  ELSIF r.is_simulated OR EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.charge_id IS NOT NULL) THEN
    RETURN 'online';
  ELSIF EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.reverses_payment_id IS NOT NULL) THEN
    RETURN 'cancelled';
  ELSIF EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.method = 'balance') THEN
    RETURN 'from_balance'; -- its money came from Saldo: the refund puts it back there
  END IF;
  SELECT y.shift_id INTO v_shift FROM public.payments y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id ORDER BY y.seq LIMIT 1;
  IF NOT EXISTS (SELECT 1 FROM public.cash_shifts s WHERE s.tenant_id = p_tenant AND s.id = v_shift AND s.state = 'open') THEN
    RETURN 'shift_not_open';
  ELSIF EXISTS (SELECT 1 FROM public.payment_method_corrections c WHERE c.tenant_id = p_tenant AND c.receipt_id = r.id AND c.state = 'pending') THEN
    RETURN 'correction_pending';
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = p_tenant AND x.id = r.invoice_id;
  IF i.state <> 'issued' THEN
    RETURN 'invoice_not_issued';
  END IF;
  IF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.refunds f ON f.tenant_id = al.tenant_id AND f.invoice_line_id = al.invoice_line_id AND f.state <> 'failed'
              WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id)
     OR EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
              WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND (l.moved_to_balance > 0 OR l.vat_reversed_amount > 0)) THEN
    RETURN 'refunded';
  END IF;
  -- something was given for this money
  IF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.packages pk ON pk.tenant_id = al.tenant_id AND pk.invoice_line_id = al.invoice_line_id
              WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id
                AND (pk.state <> 'active' OR EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state <> 'available')))
     OR EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
                 JOIN public.package_substitutions u ON u.tenant_id = l.tenant_id AND u.id = l.substitution_id JOIN public.package_sessions s ON s.tenant_id = u.tenant_id AND s.id = u.session_id
              WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND (s.reserved_execution_id IS NOT NULL OR s.state = 'redeemed')) THEN
    RETURN 'session_used';
  ELSIF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
                  JOIN public.dispensings d ON d.tenant_id = l.tenant_id AND (d.invoice_line_id = l.id OR d.id = l.dispensing_id OR d.selection_item_id = l.selection_item_id) AND d.state = 'handed'
                 WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id) THEN
    RETURN 'goods_handed';
  ELSIF i.visit_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
                  JOIN public.treatment_executions x ON x.tenant_id = l.tenant_id AND x.visit_id = i.visit_id
                 WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND NOT i.consultation AND l.substitution_id IS NULL AND NOT public.package_execution_covered(x.tenant_id, x.id)
                   AND (l.plan_item_id = x.plan_item_id OR l.plan_item_id IS NULL AND l.item_id = public.package_plan_service(x.tenant_id, x.plan_item_id))) THEN
    RETURN 'treatment_started';
  ELSIF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
                 WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND (l.tax_document_ref IS NOT NULL OR i.consultation AND l.vat_amount > 0 OR NOT public.commission_line_earns(l.tenant_id, l.id))) THEN
    RETURN 'needs_refund'; -- a tax invoice was made for it, or tax or commission follows a rule that only a refund takes back
  END IF;
  -- the money went on: a payout already took it (the terms of gateway_settlement_record), or the drawer does not hold it
  IF EXISTS (SELECT 1 FROM (SELECT y.branch_id, y.method, sum(y.amount) AS amount FROM public.payments_now y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.method IN ('edc','qris_manual','paylater') GROUP BY 1, 2) z
              WHERE z.amount > coalesce((SELECT sum(x.amount) FROM public.payments_now x WHERE x.tenant_id = p_tenant AND x.branch_id = z.branch_id AND x.method = z.method AND NOT x.is_simulated), 0)
                - coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.branch_id = z.branch_id AND d.state = 'refunded' AND d.refund_method = z.method), 0)
                - coalesce((SELECT sum(g.gross) FROM public.gateway_settlements_now g WHERE g.tenant_id = p_tenant AND g.branch_id = z.branch_id AND g.method = z.method), 0)) THEN
    RETURN 'settled';
  ELSIF coalesce((SELECT sum(y.amount) FROM public.payments_now y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.method = 'cash'), 0)
          > coalesce((SELECT e.expected FROM public.cash_shift_expected(p_tenant, v_shift) e WHERE e.method = 'cash'), 0) THEN
    RETURN 'drawer_short';
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payment_cancel_blocker(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.payment_cancel_ask(p_key text, p_receipt uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  r public.receipts;
  y public.payments;
  c public.payment_cancellations;
  v_id uuid := public.uuid_generate_v7();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_block text;
  v_approval uuid;
BEGIN
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: cancellation' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM public.receipts x WHERE x.tenant_id = a.tenant_id AND x.id = p_receipt;
  IF r.id IS NULL OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: receipt not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO y FROM public.payments x WHERE x.tenant_id = a.tenant_id AND x.receipt_id = r.id ORDER BY x.seq LIMIT 1;
  IF y.received_by <> a.staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the cashier who took this payment' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.payment_cancellations x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF c.id IS NOT NULL THEN
    IF (c.receipt_id, c.reason) IS DISTINCT FROM (p_receipt, v_reason) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a cancellation with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN c.id;
  END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: cancel_reason' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.cash_shifts s WHERE s.tenant_id = a.tenant_id AND s.id = y.shift_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.payment_cancellations x WHERE x.tenant_id = a.tenant_id AND x.receipt_id = r.id AND x.state = 'pending') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: cancel_pending' USING ERRCODE = '55000';
  END IF;
  v_block := public.payment_cancel_blocker(a.tenant_id, r.id);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  END IF;
  v_approval := public.approval_request('payment_cancel', 'payment_cancellation', v_id, v_reason, r.branch_id, r.total);
  INSERT INTO public.payment_cancellations (id, tenant_id, branch_id, receipt_id, invoice_id, shift_id, amount, reason, approval_id, command_key, requested_by, requested_as)
  VALUES (v_id, a.tenant_id, r.branch_id, r.id, r.invoice_id, y.shift_id, r.total, v_reason, v_approval, p_key, a.staff_id, a.role);
  PERFORM public.audit_append('money_correction', 'receipt', r.id, 'success', 'payment_cancel_asked');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payment_cancel_ask(text, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.payment_cancel_ask(text, uuid, text) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.payment_cancel_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.payment_cancellations;
  y public.payments_now;
  al public.payment_allocations;
  v_block text;
  v_at timestamptz := clock_timestamp();
  v_payment uuid;
  v_alloc uuid;
  v_visit uuid;
BEGIN
  IF NEW.type <> 'payment_cancel' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO c FROM public.payment_cancellations x WHERE x.tenant_id = NEW.tenant_id AND x.approval_id = NEW.id;
  IF c.id IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM 1 FROM public.cash_shifts s WHERE s.tenant_id = c.tenant_id AND s.id = c.shift_id FOR UPDATE;
  SELECT i.visit_id INTO v_visit FROM public.invoices i WHERE i.tenant_id = c.tenant_id AND i.id = c.invoice_id FOR UPDATE;
  IF NEW.state = 'approved' THEN
    v_block := public.payment_cancel_blocker(c.tenant_id, c.receipt_id);
    IF v_block IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: cancel_%', v_block USING ERRCODE = '55000';
    END IF;
  END IF;
  UPDATE public.payment_cancellations SET state = NEW.state, decided_at = v_at WHERE tenant_id = c.tenant_id AND id = c.id;
  IF NEW.state <> 'approved' THEN
    RETURN NULL;
  END IF;
  FOR y IN SELECT * FROM public.payments_now x WHERE x.tenant_id = c.tenant_id AND x.receipt_id = c.receipt_id AND x.reverses_payment_id IS NULL ORDER BY x.seq DESC LOOP
    INSERT INTO public.payments (tenant_id, branch_id, receipt_id, seq, invoice_id, patient_id, method, amount, environment, is_simulated, reverses_payment_id, received_by, received_as, received_at)
    VALUES (y.tenant_id, y.branch_id, y.receipt_id, y.seq + 6, y.invoice_id, y.patient_id, y.method, -y.amount, y.environment, false, y.id, c.requested_by, c.requested_as, v_at) RETURNING id INTO v_payment;
    FOR al IN SELECT * FROM public.payment_allocations x WHERE x.tenant_id = y.tenant_id AND x.payment_id = y.id ORDER BY x.invoice_line_id LOOP
      INSERT INTO public.payment_allocations (tenant_id, branch_id, payment_id, invoice_line_id, amount, vat_portion, method, environment, is_simulated)
      VALUES (al.tenant_id, al.branch_id, v_payment, al.invoice_line_id, -al.amount, -al.vat_portion, y.method, al.environment, false) RETURNING id INTO v_alloc;
      IF al.vat_portion > 0 THEN
        UPDATE public.invoice_lines SET vat_recognised_amount = vat_recognised_amount - al.vat_portion, vat_recognised_at = CASE WHEN vat_recognised_amount > al.vat_portion THEN vat_recognised_at END
         WHERE tenant_id = al.tenant_id AND id = al.invoice_line_id;
      END IF;
      UPDATE public.promo_usages u SET state = 'reserved', consumed_at = NULL FROM public.invoice_lines l
       WHERE u.tenant_id = al.tenant_id AND u.invoice_line_id = al.invoice_line_id AND u.state = 'consumed' AND l.tenant_id = u.tenant_id AND l.id = u.invoice_line_id
         AND public.kasir_line_paid(l.tenant_id, l.id) + l.receivable_amount < l.line_total - l.cancelled_amount;
      INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
      VALUES (al.branch_id, 'PaymentAllocated', 'payment_allocation', v_alloc, jsonb_build_object('allocation_id', v_alloc, 'payment_id', v_payment));
    END LOOP;
  END LOOP;
  PERFORM public.package_sync_vat(pk.tenant_id, pk.id, v_at) FROM public.packages pk WHERE pk.tenant_id = c.tenant_id AND pk.invoice_id = c.invoice_id;
  PERFORM public.kasir_visit_payment(c.tenant_id, v_visit);
  PERFORM public.audit_append('money_correction', 'receipt', c.receipt_id, 'success', 'payment_cancelled');
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payment_cancel_sync() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER approvals_payment_cancel_sync AFTER UPDATE OF state ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.payment_cancel_sync();--> statement-breakpoint
ALTER TABLE public.approvals ENABLE ALWAYS TRIGGER approvals_payment_cancel_sync;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_allocation_accrue() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_line uuid;
BEGIN
  IF NEW.is_simulated THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  IF NEW.amount < 0 THEN -- 0490: a cancelled payment takes back what it earned, for sellers and performers alike
    PERFORM public.commission_line_sync(NEW.tenant_id, NEW.invoice_line_id, 'payment_cancelled', 'allocation', NEW.id);
  ELSIF NEW.invoice_line_id IS NOT NULL THEN
    PERFORM public.commission_accrue_line(NEW.tenant_id, NEW.invoice_line_id, 'allocation', NEW.id);
    PERFORM public.commission_accrue_line_performers(NEW.tenant_id, NEW.invoice_line_id);
  ELSIF NEW.receivable_id IS NOT NULL THEN
    FOR v_line IN SELECT rl.invoice_line_id FROM public.receivable_lines rl
                   WHERE rl.tenant_id = NEW.tenant_id AND rl.receivable_id = NEW.receivable_id ORDER BY rl.invoice_line_id LOOP
      PERFORM public.commission_accrue_line(NEW.tenant_id, v_line, 'collection', NEW.id);
      PERFORM public.commission_accrue_line_performers(NEW.tenant_id, v_line);
    END LOOP;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
ALTER TABLE public.commission_adjustments DROP CONSTRAINT commission_adjustments_check, ADD CONSTRAINT commission_adjustments_check CHECK (amount BETWEEN -1000000000000 AND -1
  AND cause IN ('refund','interrupted','package_close','substitution','write_off','attribution','session_reversal','patient_merge','performer_correction','payment_cancelled')
  AND fact_kind IN ('allocation','deposit','collection','execution','session','examination','attribution','refund','invoice_line','package','package_session','write_off','package_session_reversal','patient_merge','performer_correction'));--> statement-breakpoint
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
    CASE WHEN a.amount < 0 THEN -- 0490: a cancelled payment, line for line the other way
      jsonb_build_array(public.jl(CASE WHEN v_pkg IS NOT NULL THEN 'liability_packages' ELSE 'liability_paid_not_delivered' END, a.branch_id, a.vat_portion - a.amount, 0),
                        public.jl('vat_payable', a.branch_id, -a.vat_portion, 0), public.jl(public.ledger_tender(y.method), a.branch_id, 0, -a.amount)) ELSE
    jsonb_build_array(public.jl(public.ledger_tender(y.method), a.branch_id, a.amount, 0),
                      public.jl(CASE WHEN v_pkg IS NOT NULL THEN 'liability_packages' ELSE 'liability_paid_not_delivered' END, a.branch_id, 0, a.amount - a.vat_portion),
                      public.jl('vat_payable', a.branch_id, 0, a.vat_portion)) END, CASE WHEN a.amount < 0 THEN 'Pembayaran dibatalkan' END, NULL, NULL);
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
CREATE OR REPLACE FUNCTION public.subledger_movements(p_tenant uuid, p_ledgers text[] DEFAULT NULL::text[])
 RETURNS TABLE(ledger text, term text, day date, at timestamp with time zone, branch_id uuid, dim text, amount bigint, source_kind text, source_id uuid, object_kind text, object_id uuid, incomplete boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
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
  -- P11: two ledgers since that rule; the comparison with the bodies before it runs without the day (tests/accounting/ledger-rewrite.ts)
  v_split boolean := public.ledger_rule_since('commission_split') IS NOT NULL;
  -- P13: cash that is not patient money is petty cash from this day; NULL (the comparison above) = never
  v_drawer date := public.ledger_rule_since('cash_drawer');
  g_debt boolean := v_split AND (p_ledgers IS NULL OR 'staff_receivable' = ANY (p_ledgers));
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
    FROM alloc a LEFT JOIN own o ON o.line_id = a.invoice_line_id WHERE a.vat_portion <> 0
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
  SELECT v.*, CASE WHEN v.ok IN ('deposit','session','balance') OR v.term = 'refund_reversal_delivered' THEN NULL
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
-- P11: what each paid batch cleared, paid and moved between branches
pay AS MATERIALIZED (SELECT p.*, public.tax_local_date(p_tenant, p.paid_at, NULL) AS on_day FROM public.commission_payout_moves(p_tenant) p WHERE v_split AND (g_cash OR g_ib OR g_com OR g_debt)),
-- every row (day NULL = the local day of (at, branch_id), filled in below) (ledger, term, day, at, branch_id, dim, amount, source_kind, source_id, object_kind, object_id, incomplete)
m (ledger, term, day, at, branch_id, dim, amount, source_kind, source_id, object_kind, object_id, incomplete) AS (
-- ── cash / bank (dim: cash, petty_cash, bank) and gateway clearing (dim: the method) ──
SELECT CASE WHEN y.method IN ('cash','transfer') THEN 'cash_bank' ELSE 'gateway_clearing' END, 'receipt',
       NULL::date, y.received_at, y.branch_id,
       CASE y.method WHEN 'cash' THEN 'cash' WHEN 'transfer' THEN 'bank' ELSE y.method END, y.amount, 'payment', y.id, NULL::text, NULL::uuid, false
  FROM public.payments y WHERE g_cash AND y.tenant_id = p_tenant AND NOT y.is_simulated AND y.method <> 'balance'
UNION ALL
-- 0356: a payment method corrected after approval moves the money on the day it was approved; the first receipt row stays
SELECT CASE WHEN x.method IN ('cash','transfer') THEN 'cash_bank' ELSE 'gateway_clearing' END, 'method_corrected', NULL, c.decided_at, c.branch_id,
       CASE x.method WHEN 'cash' THEN 'cash' WHEN 'transfer' THEN 'bank' ELSE x.method END, x.amount, 'payment_method_correction', c.id, NULL, NULL, false
  FROM public.payment_method_corrections c CROSS JOIN LATERAL (VALUES (c.method_from, -c.amount), (c.method_to, c.amount)) x(method, amount)
 WHERE g_cash AND c.tenant_id = p_tenant AND c.state IN ('approved','replaced')
UNION ALL
SELECT CASE WHEN d.refund_method = 'edc' THEN 'gateway_clearing' ELSE 'cash_bank' END, 'refund_dp', NULL,
       d.decided_at, d.branch_id, CASE d.refund_method WHEN 'cash' THEN 'cash' WHEN 'transfer' THEN 'bank' ELSE d.refund_method END, -d.amount,
       'booking_deposit', d.id, NULL, NULL, false
  FROM public.booking_deposits d WHERE g_cash AND d.tenant_id = p_tenant AND d.state = 'refunded'
UNION ALL
SELECT CASE x.dim WHEN 'paylater' THEN 'gateway_clearing' ELSE 'cash_bank' END, 'refund', NULL, r.paid_at, r.branch_id,
       x.dim, x.amount, 'refund', r.id, NULL, NULL, false
  FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id
 -- P05: a split refund leaves in two parts
 CROSS JOIN LATERAL (SELECT CASE r.paid_method WHEN 'cash' THEN 'cash' WHEN 'paylater' THEN 'paylater' ELSE 'bank' END AS dim, b.amount + CASE WHEN r.paid_method = 'split' THEN r.paid_cash ELSE 0 END AS amount
                     UNION ALL SELECT 'cash', -r.paid_cash WHERE r.paid_method = 'split') x
 WHERE g_cash AND r.tenant_id = p_tenant AND r.state = 'paid'
UNION ALL
SELECT 'cash_bank', 'commission_paid', NULL, pb.paid_at, NULL,
       CASE pb.paid_method WHEN 'cash' THEN 'cash' ELSE 'bank' END, -sum(l.net_payable)::bigint, 'payout_batch', pb.id, NULL, NULL, false
  FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
 WHERE g_cash AND NOT v_split AND pb.tenant_id = p_tenant AND pb.state = 'paid' GROUP BY pb.id, pb.paid_at, pb.paid_method HAVING sum(l.net_payable) > 0
UNION ALL
SELECT 'cash_bank', 'commission_paid', p.on_day, p.paid_at, p.branch_id, CASE WHEN p.paid_method = 'cash' THEN CASE WHEN p.on_day >= v_drawer THEN 'petty_cash' ELSE 'cash' END ELSE 'bank' END, -sum(p.money)::bigint, 'payout_batch', p.batch_id, NULL, NULL, false
  FROM pay p WHERE g_cash GROUP BY p.batch_id, p.on_day, p.paid_at, p.paid_method, p.branch_id HAVING sum(p.money) > 0
UNION ALL
SELECT 'cash_bank', 'commission_tax_corrected', NULL, x.corrected_at, x.branch_id, CASE x.method WHEN 'transfer' THEN 'bank' ELSE x.method END, x.amount, 'payout_tax_correction', x.id, NULL, NULL, false
  FROM public.payout_tax_correction_parts(p_tenant) x WHERE g_cash AND v_split AND x.method IN ('transfer','petty_cash') AND x.amount <> 0
UNION ALL
SELECT 'cash_bank', 'staff_debt_collected', x.received_on, x.decided_at, x.branch_id, CASE x.method WHEN 'transfer' THEN 'bank' ELSE x.method END, x.amount, 'staff_debt_entry', x.id, NULL, NULL, false
  FROM public.staff_debt_entries x WHERE g_cash AND v_split AND x.tenant_id = p_tenant AND x.kind = 'collected' AND x.method <> 'salary'
UNION ALL
SELECT 'cash_bank', 'expense', x.business_date, x.recorded_at, x.branch_id, CASE WHEN x.funding = 'cash' AND x.business_date >= v_drawer THEN 'petty_cash' ELSE x.funding END, -x.amount, 'expense', x.id, NULL, NULL, false
  FROM public.expenses x WHERE g_cash AND x.tenant_id = p_tenant AND x.funding IN ('petty_cash','cash','bank')
UNION ALL
SELECT 'cash_bank', 'expense_reversed', NULL, x.reversed_at, x.branch_id,
       CASE WHEN x.funding = 'cash' AND x.business_date >= v_drawer THEN 'petty_cash' ELSE x.funding END, x.amount, 'expense', x.id, NULL, NULL, false
  FROM public.expenses x WHERE g_cash AND x.tenant_id = p_tenant AND x.funding IN ('petty_cash','cash','bank') AND x.reversed_at IS NOT NULL
UNION ALL
SELECT 'cash_bank', 'supplier_payment', x.paid_on::date, x.recorded_at, x.branch_id, CASE WHEN x.method = 'cash' THEN CASE WHEN public.tax_local_date(p_tenant, x.recorded_at, x.branch_id) >= v_drawer THEN 'petty_cash' ELSE 'cash' END ELSE 'bank' END, -x.amount,
       'supplier_payment', x.id, NULL, NULL, false
  FROM public.supplier_payments x WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'supplier_payment_reversed', NULL, x.reversed_at, x.branch_id,
       CASE WHEN x.method = 'cash' THEN CASE WHEN public.tax_local_date(p_tenant, x.recorded_at, x.branch_id) >= v_drawer THEN 'petty_cash' ELSE 'cash' END ELSE 'bank' END, x.amount, 'supplier_payment', x.id, NULL, NULL, false
  FROM public.supplier_payments x WHERE g_cash AND x.tenant_id = p_tenant AND x.reversed_at IS NOT NULL
-- 0256: a supplier paid a credit back into the bank
UNION ALL
SELECT 'cash_bank', 'supplier_refund', x.received_on, x.recorded_at, x.branch_id, 'bank', x.amount, 'supplier_credit_refund', x.id, NULL, NULL, false
  FROM public.supplier_credit_refunds x WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'supplier_refund_reversed', NULL, x.reversed_at, x.branch_id, 'bank', -x.amount, 'supplier_credit_refund', x.id, NULL, NULL, false
  FROM public.supplier_credit_refunds x WHERE g_cash AND x.tenant_id = p_tenant AND x.reversed_at IS NOT NULL
-- P13: money moved between the drawer, petty cash, the way to the bank and the bank; approved differences
UNION ALL
SELECT 'cash_bank', 'cash_moved', x.moved_on, x.recorded_at, x.branch_id, CASE z.place WHEN 'drawer' THEN 'cash' ELSE z.place END, z.sign * x.amount, 'cash_move', x.id, NULL, NULL, false
  FROM public.cash_moves x CROSS JOIN LATERAL (VALUES (x.from_place, -1), (x.to_place, 1)) z(place, sign) WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'cash_difference', public.tax_local_date(p_tenant, s.closed_at, s.branch_id), ap.decided_at, c.branch_id, 'cash', c.counted_cash - c.expected_cash, 'cash_shift_count', c.id, NULL, NULL, false
  FROM public.cash_shift_counts c JOIN public.cash_shifts s ON s.tenant_id = c.tenant_id AND s.id = c.shift_id JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id AND ap.state = 'approved'
 WHERE g_cash AND c.tenant_id = p_tenant AND public.tax_local_date(p_tenant, s.closed_at, s.branch_id) >= v_drawer
UNION ALL
SELECT 'cash_bank', 'petty_difference', public.tax_local_date(p_tenant, c.counted_at, c.branch_id), c.closed_at, c.branch_id, 'petty_cash', c.counted - c.book, 'petty_cash_count', c.id, NULL, NULL, false
  FROM public.petty_cash_counts c WHERE g_cash AND c.tenant_id = p_tenant AND c.state = 'approved'
-- 0174 (HYG-AUDIT-37): a Setoran QRIS/EDC clears its gross from Kliring gateway (dim = method) and puts what was received in the bank
UNION ALL
SELECT 'gateway_clearing', 'gateway_settlement', g.settled_on, g.recorded_at, g.branch_id, g.method, -g.gross, 'gateway_settlement', g.id, NULL, NULL, false
  FROM public.gateway_settlements g WHERE g_cash AND g.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'gateway_settlement', g.settled_on, g.recorded_at, g.branch_id, 'bank', g.received, 'gateway_settlement', g.id, NULL, NULL, false
  FROM public.gateway_settlements g WHERE g_cash AND g.tenant_id = p_tenant
-- u-close-money: a payout taken back, on the day of the payout; the first row stays
UNION ALL
SELECT z.ledger, 'gateway_settlement_reversed', g.settled_on, x.reversed_at, g.branch_id, z.dim, z.amount, 'gateway_settlement_reversal', x.id, NULL, NULL, false
  FROM public.gateway_settlement_reversals x JOIN public.gateway_settlements g ON g.tenant_id = x.tenant_id AND g.id = x.settlement_id
 CROSS JOIN LATERAL (VALUES ('gateway_clearing', g.method, g.gross), ('cash_bank', 'bank', -g.received)) z(ledger, dim, amount) WHERE g_cash AND x.tenant_id = p_tenant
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
 WHERE g_ib AND f.kind IN ('use','cash_refund','to_package_restore','dp_correction_undo') AND f.amt > 0 AND f.origin_branch <> e.branch_id
   AND public.tax_local_date(p_tenant, f.created_at, e.branch_id) >= public.ledger_rule_since('balance_branches')
-- P11 (rulebook 80): a branch that paid for another branch of the same person
UNION ALL
SELECT 'inter_branch', 'commission_paid', p.on_day, p.paid_at, p.branch_id, NULL, sum(p.between_branches)::bigint, 'payout_batch', p.batch_id, NULL, NULL, false
  FROM pay p WHERE g_ib GROUP BY p.batch_id, p.on_day, p.paid_at, p.branch_id HAVING sum(p.between_branches) <> 0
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
  FROM public.commission_adjustments x WHERE g_com AND x.tenant_id = p_tenant AND NOT (v_split AND x.after_payout)
UNION ALL
SELECT 'commission_payable', 'paid', NULL, pb.paid_at, NULL, l.staff_id::text, -l.net_payable,
       'payout_batch', pb.id, 'staff', l.staff_id, false
  FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
 WHERE g_com AND NOT v_split AND pb.tenant_id = p_tenant AND pb.state = 'paid' AND l.net_payable > 0
UNION ALL
SELECT 'commission_payable', CASE p.part WHEN 'late' THEN 'moved' ELSE 'paid' END, p.on_day, p.paid_at, p.branch_id, p.staff_id::text, -sum(p.payable)::bigint, 'payout_batch', p.batch_id, 'staff', p.staff_id, false
  FROM pay p WHERE g_com GROUP BY p.batch_id, p.part, p.on_day, p.paid_at, p.branch_id, p.staff_id HAVING sum(p.payable) <> 0
-- ── staff debt (P11; per person, dim = staff id): paid commission taken back, less what batches recovered and the owner decided ──
UNION ALL
SELECT 'staff_receivable', 'taken_back', NULL, x.adjusted_at, x.branch_id, x.staff_id::text, -x.amount, 'commission_adjustment', x.id, 'staff', x.staff_id, false
  FROM public.commission_adjustments x WHERE g_debt AND x.tenant_id = p_tenant AND x.after_payout
UNION ALL
SELECT 'staff_receivable', CASE p.part WHEN 'late' THEN 'moved' ELSE 'recovered' END, p.on_day, p.paid_at, p.branch_id, p.staff_id::text, -sum(p.debt)::bigint, 'payout_batch', p.batch_id, 'staff', p.staff_id, false
  FROM pay p WHERE g_debt GROUP BY p.batch_id, p.part, p.on_day, p.paid_at, p.branch_id, p.staff_id HAVING sum(p.debt) <> 0
UNION ALL
SELECT 'staff_receivable', x.kind, coalesce(x.received_on, public.tax_local_date(p_tenant, x.decided_at, NULL)), x.decided_at, x.branch_id, x.staff_id::text, -x.amount, 'staff_debt_entry', x.id, 'staff', x.staff_id, false
  FROM public.staff_debt_entries x WHERE g_debt AND x.tenant_id = p_tenant
UNION ALL -- decided before P11: no posting, no branch
SELECT 'staff_receivable', 'decided_before', NULL, r.decided_at, NULL, r.staff_id::text, -r.amount, 'staff_commission_receivable', r.id, 'staff', r.staff_id, false
  FROM public.staff_commission_receivables r WHERE g_debt AND r.tenant_id = p_tenant AND r.state <> 'open' AND r.closed_as IS NULL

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
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_shift_expected(p_tenant uuid, p_shift uuid, OUT method text, OUT payments integer, OUT received bigint, OUT paid_out bigint, OUT expected bigint)
 RETURNS SETOF record
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH s AS (SELECT * FROM public.cash_shifts x WHERE x.tenant_id = p_tenant AND x.id = p_shift),
  recv AS (
    SELECT y.method, (count(*) FILTER (WHERE y.amount > 0) - count(*) FILTER (WHERE y.amount < 0))::integer AS n, sum(y.amount)::bigint AS amt FROM public.payments_now y
     WHERE y.tenant_id = p_tenant AND y.shift_id = p_shift AND NOT y.is_simulated GROUP BY y.method),
  outs AS (
    SELECT coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.shift_id = p_shift), 0)
         + coalesce((SELECT sum(coalesce(r.paid_cash, r.amount)) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.shift_id = p_shift), 0) AS amt),
  methods AS (SELECT 'cash'::text AS m UNION SELECT recv.method FROM recv)
  SELECT m.m, coalesce(recv.n, 0), coalesce(recv.amt, 0)::bigint,
         CASE WHEN m.m = 'cash' THEN (SELECT amt FROM outs)::bigint ELSE 0::bigint END,
         CASE WHEN m.m = 'cash' THEN public.cash_shift_base(p_tenant, p_shift)
           + (SELECT public.cash_drawer_fills(s.tenant_id, s.branch_id, s.cashier_id, s.opened_at, coalesce(s.closed_at, 'infinity')) FROM s) -- change put in during the shift
           + coalesce(recv.amt, 0) - (SELECT amt FROM outs) ELSE coalesce(recv.amt, 0) END::bigint
    FROM methods m LEFT JOIN recv ON recv.method = m.m
   ORDER BY m.m
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_shift_submit(p_key text, p_shift uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  s public.cash_shifts;
  v_at timestamptz := clock_timestamp();
  v_count uuid;
  v_seq integer;
  v_exp bigint;
  v_counted bigint;
  v_amount bigint; -- the difference a reviewer decides
  v_threshold bigint;
  v_approval uuid;
  v_first boolean;
  v_reason text;
BEGIN
  SELECT x.id INTO v_count FROM public.cash_shift_counts x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_count IS NOT NULL THEN
    RETURN v_count;
  END IF;
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift FOR UPDATE;
  IF s.id IS NULL OR NOT public.cash_shift_readable(s.tenant_id, s.branch_id, s.cashier_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT (s.cashier_id = a.staff_id OR a.role = 'manager' AND a.branch_id = s.branch_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the cashier or a manager of the branch counts this shift' USING ERRCODE = '42501';
  END IF;
  v_first := s.state = 'open';
  IF s.state = 'pending_approval' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: shift_pending' USING ERRCODE = '55000';
  ELSIF s.state = 'closed' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: shift_closed' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'counted_cash' - 'reason' - 'first' <> '{}'::jsonb OR jsonb_typeof(p -> 'counted_cash') IS DISTINCT FROM 'number'
     OR (p ->> 'counted_cash') !~ '^\d{1,12}$' OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: counted_cash' USING ERRCODE = '22023';
  END IF;
  IF p ? 'first' AND (p -> 'first') <> 'true'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: first' USING ERRCODE = '22023';
  END IF;
  -- 0197: a count typed blind (first) is never taken as a correction of a count already stored by someone else or in another tab.
  IF p ? 'first' AND NOT v_first THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: shift_counted' USING ERRCODE = '55000';
  END IF;
  -- 0356: the method of a payment in this shift is still being decided, and with it what the drawer should hold. The cashier may withdraw the request.
  IF EXISTS (SELECT 1 FROM public.payment_method_corrections c WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id AND c.state = 'pending')
     OR EXISTS (SELECT 1 FROM public.payment_cancellations c WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id AND c.state = 'pending') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_pending' USING ERRCODE = '55000';
  END IF;
  v_counted := (p ->> 'counted_cash')::bigint;
  v_reason := NULLIF(btrim(coalesce(p ->> 'reason', '')), '');
  IF v_counted <> public.cash_shift_explain_only(s.tenant_id, s.id) THEN -- P13
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: explain_only' USING ERRCODE = '55000';
  END IF;
  SELECT e.expected INTO v_exp FROM public.cash_shift_expected(s.tenant_id, s.id) e WHERE e.method = 'cash';
  v_amount := greatest(abs(v_counted - v_exp), coalesce(public.cash_shift_undecided(s.tenant_id, s.id), 0));
  -- 0197: the shape of a reason is checked whether or not the count differs, and a missing reason refuses a correction only. A refusal
  -- that depended on the difference would tell the cashier, before any count is stored, that the typed amount is wrong.
  IF length(v_reason) NOT BETWEEN 3 AND 500 OR v_reason IS NULL AND v_amount > 0 AND NOT v_first THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  v_threshold := (public.setting_value_at('SET-13', s.branch_id, v_at) #>> '{}')::bigint;
  v_seq := coalesce((SELECT max(c.seq) FROM public.cash_shift_counts c WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id), 0) + 1;
  v_count := public.uuid_generate_v7();
  IF v_amount > 0 AND v_reason IS NOT NULL THEN
    v_approval := public.approval_request('cash_shift_variance', 'cash_shift_count', v_count, v_reason, s.branch_id, v_amount);
  END IF;
  INSERT INTO public.cash_shift_counts (id, tenant_id, branch_id, shift_id, seq, counted_cash, expected_cash, reason, threshold, approval_id,
                                        command_key, counted_by, counted_as, counted_at)
  VALUES (v_count, s.tenant_id, s.branch_id, s.id, v_seq, v_counted, v_exp, v_reason, v_threshold, v_approval,
          p_key, a.staff_id, a.role, v_at);
  INSERT INTO public.cash_shift_count_lines (tenant_id, branch_id, count_id, method, payments, received, paid_out, expected, counted)
  SELECT s.tenant_id, s.branch_id, v_count, e.method, e.payments, e.received, e.paid_out, e.expected, CASE WHEN e.method = 'cash' THEN v_counted END
    FROM public.cash_shift_expected(s.tenant_id, s.id) e;
  -- 0197: a first count with a difference and no reason leaves the shift in recount: later payments open the next shift, the expectation
  -- is shown, and the shift closes once a reviewer approved the count that follows it.
  UPDATE public.cash_shifts SET state = CASE WHEN v_amount = 0 THEN 'closed' WHEN v_approval IS NULL THEN 'recount' ELSE 'pending_approval' END,
         closed_at = coalesce(closed_at, v_at), settled_at = CASE WHEN v_amount = 0 THEN v_at END
   WHERE tenant_id = s.tenant_id AND id = s.id;
  IF v_first THEN
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (s.branch_id, 'ShiftClosed', 'cash_shift', s.id, jsonb_build_object('shift_id', s.id, 'count_id', v_count,
            'variance', v_counted <> v_exp, 'escalated', abs(v_counted - v_exp) > v_threshold));
  END IF;
  PERFORM public.audit_append('money_correction', 'cash_shift', s.id, 'success', 'cash_shift_counted');
  RETURN v_count;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_shift_get(p_shift uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_reader(NULL);
  s public.cash_shifts;
  v_mask boolean := a.role = 'auditor';
  v_until timestamptz;
  v_out bigint;
  v_blind boolean;
BEGIN
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift
     AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) AND (a.role <> 'fo_cashier' OR x.cashier_id = a.staff_id);
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  -- 0197: whoever may count this drawer reads no cash figure of it until a count is stored (state open = no count yet).
  v_blind := s.state = 'open' AND (s.cashier_id = a.staff_id OR a.role = 'manager');
  v_until := coalesce(s.closed_at, clock_timestamp());
  SELECT e.paid_out INTO v_out FROM public.cash_shift_expected(s.tenant_id, s.id) e WHERE e.method = 'cash';
  RETURN jsonb_build_object('role', a.role, 'staff_id', a.staff_id,
    'shift', jsonb_build_object('id', s.id, 'branch', (SELECT jsonb_build_object('id', b.id, 'name', b.name) FROM public.branches b WHERE b.tenant_id = s.tenant_id AND b.id = s.branch_id),
      'cashier', (SELECT jsonb_build_object('id', st.id, 'name', st.display_name) FROM public.staff st WHERE st.tenant_id = s.tenant_id AND st.id = s.cashier_id),
      'state', s.state, 'auto_opened', s.auto_opened, 'opening_float', s.opening_float, 'opened_at', s.opened_at, 'closed_at', s.closed_at, 'settled_at', s.settled_at),
    'blind', v_blind,
    'can_count', s.state IN ('open','recount') AND (s.cashier_id = a.staff_id AND a.role NOT IN ('finance','auditor') OR a.role = 'manager'),
    'undecided', public.cash_shift_undecided(s.tenant_id, s.id),
    'manager_decides', NOT coalesce((SELECT coalesce(ap.amount_rupiah, abs(c.counted_cash - c.expected_cash)) > c.threshold
                                      FROM public.cash_shift_counts c LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
                                     WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id ORDER BY c.seq DESC LIMIT 1), false),
    'threshold', (public.setting_value_at('SET-13', s.branch_id, clock_timestamp()) #>> '{}')::bigint,
    'expected', CASE WHEN s.state IN ('open','recount') THEN
        coalesce((SELECT jsonb_agg(jsonb_build_object('method', e.method, 'payments', e.payments,
                                     'received', CASE WHEN NOT (v_blind AND e.method = 'cash') THEN e.received END,
                                     'paid_out', CASE WHEN NOT (v_blind AND e.method = 'cash') THEN e.paid_out END,
                                     'expected', CASE WHEN NOT (v_blind AND e.method = 'cash') THEN e.expected END)
                                   ORDER BY e.method) FROM public.cash_shift_expected(s.tenant_id, s.id) e), '[]'::jsonb)
      ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('method', l.method, 'payments', l.payments, 'received', l.received, 'paid_out', l.paid_out,
                                   'expected', l.expected, 'counted', l.counted) ORDER BY l.method)
                      FROM public.cash_shift_count_lines l
                     WHERE l.tenant_id = s.tenant_id AND l.count_id = (SELECT c.id FROM public.cash_shift_counts c WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id
                                                                       ORDER BY c.seq DESC LIMIT 1)), '[]'::jsonb) END,
    'counts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'seq', c.seq, 'counted_cash', c.counted_cash, 'expected_cash', c.expected_cash,
                         'variance', c.counted_cash - c.expected_cash, 'threshold', c.threshold, 'escalated', coalesce(ap.amount_rupiah, abs(c.counted_cash - c.expected_cash)) > c.threshold,
                         'reason', CASE WHEN v_mask THEN NULL ELSE c.reason END, 'counted_at', c.counted_at, 'counted_as', c.counted_as,
                         'counted_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = c.tenant_id AND st.id = c.counted_by),
                         'approval', CASE WHEN ap.id IS NULL THEN NULL ELSE jsonb_build_object('id', ap.id, 'state', ap.state, 'decided_as', ap.decided_as,
                                       'decided_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = ap.tenant_id AND st.id = ap.decided_by),
                                       'decision_reason', CASE WHEN v_mask THEN NULL ELSE ap.decision_reason END) END) ORDER BY c.seq)
                        FROM public.cash_shift_counts c LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
                       WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id), '[]'::jsonb),
    'correction_pending', (SELECT count(*) FROM public.payment_method_corrections c WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id AND c.state = 'pending')
      + (SELECT count(*) FROM public.payment_cancellations c WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id AND c.state = 'pending'),
    'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', y.id, 'cancelled', y.reverses_payment_id IS NOT NULL, 'method', y.method, 'first_method', CASE WHEN y.method <> y.first_method THEN y.first_method END, 'amount', CASE WHEN NOT (v_blind AND y.method = 'cash') THEN y.amount END, 'received_at', y.received_at,
                           'receipt_id', y.receipt_id, 'invoice_id', y.invoice_id, 'reference', coalesce(y.details ->> 'reference', y.details ->> 'trace', y.details ->> 'approval_code'),
                           'patient', public.kasir_patient_json(y.tenant_id, y.patient_id, v_mask)) ORDER BY y.received_at, y.id)
                          FROM public.payments_now y WHERE y.tenant_id = s.tenant_id AND y.shift_id = s.id), '[]'::jsonb),
    -- money received and sales of the shift give the cash away by subtraction, so they wait for the count too
    'k23', CASE WHEN v_blind THEN jsonb_build_object('received', NULL, 'sales', NULL) ELSE jsonb_build_object(
      'received', coalesce((SELECT sum(y.amount) FROM public.payments y WHERE y.tenant_id = s.tenant_id AND y.shift_id = s.id AND y.method <> 'balance'), 0) - coalesce(v_out, 0),
      -- r1 P2-2 (impl review r1 P2-1): the excl.-VAT value less the cancelled share; an auto-opened shift (opened by the payment of an
      -- invoice issued just before) also counts the invoices it took payment for, issued after that cashier's previous close.
      'sales', coalesce((SELECT sum(CASE WHEN l.cancelled_amount = 0 THEN l.vat_base
                                         ELSE (public.tax_vat_split(l.line_total - l.cancelled_amount, l.tax_category, i.is_pkp_at_issue)).base END)
                           FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
                          WHERE i.tenant_id = s.tenant_id AND i.branch_id = s.branch_id AND i.issued_by = s.cashier_id AND i.state = 'issued'
                            AND i.issued_at <= v_until
                            AND (i.issued_at >= s.opened_at
                                 OR s.auto_opened
                                    AND EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = i.tenant_id AND y.shift_id = s.id AND y.invoice_id = i.id)
                                    AND i.issued_at > coalesce((SELECT max(ps.closed_at) FROM public.cash_shifts ps
                                                                 WHERE ps.tenant_id = s.tenant_id AND ps.branch_id = s.branch_id AND ps.cashier_id = s.cashier_id
                                                                   AND ps.id <> s.id AND ps.closed_at <= s.opened_at), '-infinity'::timestamptz))), 0)) END,
    'open_tagihan', (SELECT jsonb_build_object('count', count(*), 'total', coalesce(sum(public.kasir_outstanding(i.tenant_id, i.id)), 0))
                       FROM public.invoices i WHERE i.tenant_id = s.tenant_id AND i.branch_id = s.branch_id AND i.state = 'issued'
                        AND public.kasir_outstanding(i.tenant_id, i.id) > 0));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.receipt_get(p_receipt uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  r public.receipts;
  v_body text;
  pt public.patients;
BEGIN
  SELECT * INTO r FROM public.receipts x WHERE x.tenant_id = a.tenant_id AND x.id = p_receipt;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: receipt not found' USING ERRCODE = 'P0002';
  END IF;
  v_body := r.body;
  IF a.role = 'auditor' THEN
    SELECT p.* INTO pt FROM public.patients p WHERE p.tenant_id = r.tenant_id AND p.id = public.patient_canonical(r.tenant_id,
      coalesce((SELECT i.patient_id FROM public.invoices i WHERE i.tenant_id = r.tenant_id AND i.id = r.invoice_id),
               (SELECT u.patient_id FROM public.balance_top_ups u WHERE u.tenant_id = r.tenant_id AND u.receipt_id = r.id),
               (SELECT u.patient_id FROM public.booking_deposits u WHERE u.tenant_id = r.tenant_id AND u.receipt_id = r.id),
               (SELECT rc.patient_id FROM public.receivable_collections u JOIN public.receivables rc ON rc.tenant_id = u.tenant_id AND rc.id = u.receivable_id
                 WHERE u.tenant_id = r.tenant_id AND u.receipt_id = r.id)));
    IF pt.id IS NOT NULL THEN
      v_body := replace(replace(v_body, pt.full_name, '***'), pt.mrn, '***' || right(pt.mrn, 3));
    END IF;
  END IF;
  RETURN jsonb_build_object('id', r.id, 'number', r.number, 'invoice_id', r.invoice_id, 'total', r.total, 'paper', r.paper, 'body', v_body, 'issued_at', r.issued_at,
    'is_simulated', r.is_simulated,
    'payments', (SELECT jsonb_agg(jsonb_build_object('seq', y.seq, 'method', y.method, 'first_method', CASE WHEN y.method <> y.first_method THEN y.first_method END, 'corrected_at', CASE WHEN y.method <> y.first_method THEN y.corrected_at END, 'amount', y.amount, 'change', y.change_given) ORDER BY y.seq)
                   FROM public.payments_now y WHERE y.tenant_id = r.tenant_id AND y.receipt_id = r.id AND y.reverses_payment_id IS NULL),
    -- 0490
    'cancel', (SELECT jsonb_build_object('state', c.state, 'requested_at', c.requested_at, 'decided_at', c.decided_at, 'approval_id', c.approval_id, 'mine', c.requested_by = a.staff_id AND a.role <> 'auditor',
                 'reason', CASE WHEN a.role <> 'auditor' THEN c.reason END, 'decision_reason', CASE WHEN a.role <> 'auditor' THEN ap.decision_reason END,
                 'decided_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = ap.tenant_id AND st.id = ap.decided_by))
               FROM public.payment_cancellations c JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
              WHERE c.tenant_id = r.tenant_id AND c.receipt_id = r.id ORDER BY c.requested_at DESC, c.id DESC LIMIT 1),
    'cancel_blocked', public.payment_cancel_blocker(r.tenant_id, r.id),
    'taken_by', (SELECT jsonb_build_object('name', st.display_name, 'mine', st.id = a.staff_id AND a.role <> 'auditor') FROM public.staff st WHERE st.tenant_id = r.tenant_id AND st.id = r.issued_by));
END
$function$;--> statement-breakpoint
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
                                                 WHERE pu.tenant_id = l.tenant_id AND pu.invoice_line_id = l.id AND pu.release_code IS DISTINCT FROM 'removed'),
                                 'line_total', l.line_total, 'tax_category', l.tax_category, 'vat_amount', l.vat_amount,
                                 'vat_recognised', l.vat_recognised_amount, 'paid', public.kasir_line_paid(l.tenant_id, l.id), 'plan_item_id', l.plan_item_id,
                                 'dispensing', (SELECT jsonb_build_object('id', d.id, 'state', d.state) FROM public.dispensings d WHERE d.tenant_id = l.tenant_id AND d.invoice_line_id = l.id
                                                 ORDER BY (d.state IN ('queued','prepared')) DESC, d.part DESC LIMIT 1))
                                 ORDER BY l.created_at, l.id)
                         FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
                        WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), '[]'::jsonb),
    'receipts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'number', r.number, 'total', r.total, 'issued_at', r.issued_at, 'is_simulated', r.is_simulated,
                                    'cancelled', EXISTS (SELECT 1 FROM public.payment_cancellations x WHERE x.tenant_id = r.tenant_id AND x.receipt_id = r.id AND x.state = 'approved'),
                                    'payments', (SELECT jsonb_agg(jsonb_build_object('seq', y.seq, 'method', y.method, 'first_method', CASE WHEN y.method <> y.first_method THEN y.first_method END, 'amount', y.amount, 'change', y.change_given, 'instalment_months', y.details ->> 'instalment_months', 'provider', CASE WHEN y.method = 'paylater' THEN y.details ->> 'provider' END) ORDER BY y.seq)
                                                   FROM public.payments_now y WHERE y.tenant_id = r.tenant_id AND y.receipt_id = r.id AND y.reverses_payment_id IS NULL)) ORDER BY r.issued_at, r.id)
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
            CASE WHEN NOT public.kasir_method_enabled('balance', v_at) THEN 'method_disabled' WHEN i.patient_id IS NULL OR v_bal = 0 THEN 'balance' END),
        (9, 'paylater', public.kasir_method_enabled('paylater', v_at), NULL)) m(o, k, ok, why)
      WHERE (m.k <> 'paylater' OR m.ok) AND NOT (v_prod_mock AND m.k IN ('qris','va','payment_link')) AND NOT (m.k = 'va' AND NOT (v_port AND 'va' = ANY (coalesce(c.channels, '{}'))))),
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
CREATE OR REPLACE FUNCTION public.payment_correction_sheet(p_receipt uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  r public.receipts;
  v_at timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO r FROM public.receipts x WHERE x.tenant_id = a.tenant_id AND x.id = p_receipt;
  IF r.id IS NULL OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: receipt not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('receipt_id', r.id, 'number', r.number, 'issued_at', r.issued_at,
    'methods', (SELECT coalesce(jsonb_agg(m.k ORDER BY m.o), '[]'::jsonb) FROM (VALUES (1, 'cash'), (2, 'qris_manual'), (3, 'edc'), (4, 'transfer')) m(o, k) WHERE public.kasir_method_enabled(m.k, v_at)),
    'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', y.id, 'method', y.method, 'amount', y.amount, 'shift_id', y.shift_id, 'mine', y.received_by = a.staff_id AND a.role <> 'auditor',
        'cashier', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = y.tenant_id AND st.id = y.received_by),
        'blocked', public.payment_correction_blocker(y.tenant_id, y.id, NULL, NULL),
        'corrections', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'state', c.state, 'from', c.method_from, 'to', c.method_to, 'requested_at', c.requested_at, 'approval_id', c.approval_id,
              'reason', CASE WHEN a.role <> 'auditor' THEN c.reason END, 'decided_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = ap.tenant_id AND st.id = ap.decided_by),
              'decision_reason', CASE WHEN a.role <> 'auditor' THEN ap.decision_reason END) ORDER BY c.requested_at DESC, c.id DESC)
            FROM public.payment_method_corrections c JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id WHERE c.tenant_id = y.tenant_id AND c.payment_id = y.id), '[]'::jsonb)) ORDER BY y.seq)
      FROM public.payments_now y WHERE y.tenant_id = r.tenant_id AND y.receipt_id = r.id AND y.reverses_payment_id IS NULL), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.invoice_void_request(p_invoice uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  i public.invoices;
  v_id uuid;
BEGIN
  IF a.role NOT IN ('fo_cashier','manager','finance') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not request a void' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice FOR UPDATE;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF i.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice %', i.state USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.payment_allocations x JOIN public.payments y ON y.tenant_id = x.tenant_id AND y.id = x.payment_id
              WHERE y.tenant_id = i.tenant_id AND y.invoice_id = i.id AND y.reverses_payment_id IS NULL AND NOT public.payment_is_cancelled(y.tenant_id, y.id))
     OR EXISTS (SELECT 1 FROM public.booking_deposits d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = d.applied_line_id
                 WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND d.state = 'applied')
     OR EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.receivable_amount > 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice_paid' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND public.discount_pending(l.tenant_id, l.id)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: discount_pending' USING ERRCODE = '55000'; -- T-080: withdraw the discount first
  END IF;
  v_id := public.approval_request('invoice_void', 'invoice', i.id, btrim(p_reason), i.branch_id,
    (SELECT sum(l.line_total) FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id)::bigint);
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.invoice_void_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  i public.invoices;
BEGIN
  IF NEW.type <> 'invoice_void' OR NEW.subject_kind <> 'invoice' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO i FROM public.invoices WHERE tenant_id = NEW.tenant_id AND id = NEW.subject_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF NEW.state IN ('approved','rejected') AND NEW.decided_as = 'manager' AND NOT public.kasir_manager_may_void(i.tenant_id, i.id, clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner may decide this void' USING ERRCODE = '42501';
  END IF;
  IF NEW.state <> 'approved' THEN
    RETURN NULL;
  END IF;
  IF i.state <> 'issued' OR EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = i.tenant_id AND y.invoice_id = i.id AND y.reverses_payment_id IS NULL AND NOT public.payment_is_cancelled(y.tenant_id, y.id))
     OR EXISTS (SELECT 1 FROM public.booking_deposits d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = d.applied_line_id
                 WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND d.state = 'applied')
     OR EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.receivable_amount > 0)
     OR EXISTS (SELECT 1 FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id
                 WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND d.state = 'handed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice_paid' USING ERRCODE = '55000';
  END IF;
  UPDATE public.invoices SET state = 'void', void_approval_id = NEW.id, voided_at = clock_timestamp() WHERE tenant_id = i.tenant_id AND id = i.id;
  -- HYG-023 A-12 >>
  DECLARE
    v_void_at timestamptz := (SELECT x.voided_at FROM public.invoices x WHERE x.tenant_id = i.tenant_id AND x.id = i.id);
    vl record;
  BEGIN
    FOR vl IN SELECT l.id, l.branch_id, l.vat_recognised_amount - l.vat_reversed_amount AS rev FROM public.invoice_lines l
               WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.vat_recognised_amount - l.vat_reversed_amount > 0 ORDER BY l.id FOR UPDATE LOOP
      UPDATE public.invoice_lines SET vat_reversed_amount = vat_recognised_amount, vat_reversed_at = coalesce(vat_reversed_at, v_void_at)
       WHERE tenant_id = i.tenant_id AND id = vl.id;
      INSERT INTO public.vat_events (tenant_id, branch_id, object_kind, object_id, delta, effective_at, cause, source_id)
      VALUES (i.tenant_id, vl.branch_id, 'line', vl.id, -vl.rev,
              greatest(v_void_at, coalesce((SELECT c.cutover_at FROM public.vat_cutovers c WHERE c.tenant_id = i.tenant_id), v_void_at)), 'line_void', NEW.id);
    END LOOP;
  END;
  -- HYG-023 A-12 <<
  -- T-081 (BILL-36): the void releases the invoice's reserved promo uses.
  PERFORM public.promo_release(l.tenant_id, l.id, 'reserved', 'void') FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id ORDER BY l.id;
  -- T-076: the package of a voided (unpaid) package invoice is cancelled with its sessions.
  PERFORM public.package_close_do(pk, 'cancelled', 'invoice_void', NEW.decided_by, NEW.decided_as, clock_timestamp())
     FROM public.packages pk WHERE pk.tenant_id = i.tenant_id AND pk.invoice_id = i.id AND pk.state = 'active';
  -- T-073 (r1 P1-4): a pending port charge of the invoice is cancelled (a late paid webhook then waits for the balance).
  UPDATE public.payment_charges SET state = 'cancelled' WHERE tenant_id = i.tenant_id AND invoice_id = i.id AND state = 'pending';
  UPDATE public.dispensings d SET state = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = NEW.decided_by, cancel_reason = 'Invoice dibatalkan'
    FROM public.invoice_lines l
   WHERE d.tenant_id = i.tenant_id AND l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id AND l.invoice_id = i.id AND d.state IN ('queued','prepared');
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (i.branch_id, 'InvoiceVoided', 'invoice', i.id, jsonb_build_object('invoice_id', i.id, 'approval_id', NEW.id));
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_first_paid_visit(p_tenant uuid, p_patient uuid) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT min(x.at) FROM (
    SELECT y.received_at AS at FROM public.invoices i JOIN public.payments y ON y.tenant_id = i.tenant_id AND y.invoice_id = i.id AND NOT y.is_simulated AND y.reverses_payment_id IS NULL AND NOT public.payment_is_cancelled(y.tenant_id, y.id)
     WHERE i.tenant_id = p_tenant AND i.patient_id = ANY (public.patient_cluster(p_tenant, p_patient)) AND i.visit_id IS NOT NULL AND i.state = 'issued'
    UNION ALL -- the DP that paid the bill
    SELECT i.issued_at FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
      JOIN public.booking_deposits d ON d.tenant_id = l.tenant_id AND d.applied_line_id = l.id AND d.state = 'applied'
     WHERE i.tenant_id = p_tenant AND i.patient_id = ANY (public.patient_cluster(p_tenant, p_patient)) AND i.visit_id IS NOT NULL AND i.state = 'issued') x
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.approval_subject(p_approval uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
               'money', g.money, 'cash', g.cash, 'fee', g.fee, 'given', CASE WHEN r.kind = 'goodwill' THEN public.line_given_away(l.tenant_id, l.id, r.id) END,
               'returned', r.returned_quantity, 'goods_left', r.goods_left)
        INTO v FROM public.refunds r LEFT JOIN public.invoices i ON i.tenant_id = r.tenant_id AND i.id = r.invoice_id
        LEFT JOIN public.invoice_lines l ON l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id
        LEFT JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
        LEFT JOIN LATERAL (SELECT y.fee, y.money, least(y.cash, y.money) AS cash -- the consultation fee that comes back stays here, as refund_get says
                             FROM public.refund_legs(r.tenant_id, r.patient_id, r.invoice_line_id, r.amount, r.cause) x
                             CROSS JOIN LATERAL (SELECT CASE WHEN r.invoice_line_id IS NOT NULL AND r.cause = 'patient'
                                                             THEN least(coalesce((public.consultation_recharge_due(r.tenant_id, r.invoice_line_id, r.amount)).fee_amount, 0), r.amount) ELSE 0 END AS fee) f
                             CROSS JOIN LATERAL (SELECT f.fee, greatest(0, least(CASE WHEN r.by_paylater THEN r.amount ELSE x.money END, r.amount - f.fee)) AS money,
                                                        CASE WHEN r.by_paylater THEN 0 ELSE x.cash END AS cash) y) g ON r.state IN ('requested','approved') AND r.destination = 'cash' AND r.cause IS NOT NULL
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
    WHEN 'payment_method_correction' THEN -- 0356
      SELECT jsonb_build_object('receipt_id', c.receipt_id, 'number', r.number, 'shift_id', c.shift_id, 'received_at', y.received_at, 'amount', c.amount, 'from', c.method_from, 'to', c.method_to,
               'reference', coalesce(c.details ->> 'reference', c.details ->> 'trace', c.details ->> 'approval_code'), 'request_state', c.state,
               'cashier', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = c.tenant_id AND st.id = c.requested_by))
        INTO v FROM public.payment_method_corrections c JOIN public.payments y ON y.tenant_id = c.tenant_id AND y.id = c.payment_id JOIN public.receipts r ON r.tenant_id = c.tenant_id AND r.id = c.receipt_id
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    WHEN 'payment_cancellation' THEN -- 0490
      SELECT jsonb_build_object('receipt_id', c.receipt_id, 'number', r.number, 'bill', i.number, 'received_at', r.issued_at, 'amount', c.amount, 'request_state', c.state,
               'tenders', (SELECT jsonb_agg(jsonb_build_object('method', y.method, 'amount', y.amount) ORDER BY y.seq) FROM public.payments_now y WHERE y.tenant_id = c.tenant_id AND y.receipt_id = c.receipt_id AND y.reverses_payment_id IS NULL),
               'cashier', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = c.tenant_id AND st.id = c.requested_by))
        INTO v FROM public.payment_cancellations c JOIN public.receipts r ON r.tenant_id = c.tenant_id AND r.id = c.receipt_id JOIN public.invoices i ON i.tenant_id = c.tenant_id AND i.id = c.invoice_id
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    WHEN 'petty_cash_count' THEN -- P13
      SELECT jsonb_build_object('branch_id', c.branch_id, 'branch', b.name, 'counted', c.counted, 'book', c.book, 'counted_at', c.counted_at, 'threshold', c.threshold,
               'counter', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = c.tenant_id AND st.id = c.counted_by))
        INTO v FROM public.petty_cash_counts c JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    WHEN 'payout_batch' THEN
      SELECT jsonb_build_object('batch_id', b.id, 'period', b.period_key, 'recipients', count(l.id), 'gross', coalesce(sum(l.gross), 0),
               'adjustments', coalesce(sum(l.adjustments), 0), 'net', coalesce(sum(l.net_payable), 0), 'pay_on', b.pay_on,
               'previous', (SELECT jsonb_build_object('period', p.period_key, 'net', (SELECT coalesce(sum(pl.net_payable), 0) FROM public.payout_batch_lines pl WHERE pl.tenant_id = p.tenant_id AND pl.batch_id = p.id))
                              FROM public.payout_batches p WHERE p.tenant_id = b.tenant_id AND p.period_key < b.period_key AND p.state IN ('approved','paid')
                             ORDER BY p.period_key DESC LIMIT 1))
        INTO v FROM public.payout_batches b LEFT JOIN public.payout_batch_lines l ON l.tenant_id = b.tenant_id AND l.batch_id = b.id
       WHERE b.tenant_id = ap.tenant_id AND b.id = ap.subject_id GROUP BY b.tenant_id, b.id, b.period_key, b.pay_on;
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
$function$;
