-- P02 and P05 (rulebook 24, 28 to 32): take an undelivered item off a part-paid bill, pay out a patient's balance, pay a DP from the balance, and the refund
-- rules (cause, kind, way out, returned goods). Expand-only. A refund written before this migration has no cause and keeps the rules it started with.

-- ── refunds: cause, kind, the cash leg; a payout of balance is a refund without a bill line ──────────────────────────────────────────────────────────
ALTER TABLE public.refunds ALTER COLUMN invoice_id DROP NOT NULL;--> statement-breakpoint
ALTER TABLE public.refunds ALTER COLUMN invoice_line_id DROP NOT NULL;--> statement-breakpoint
ALTER TABLE public.refunds ADD COLUMN "cause" text;--> statement-breakpoint
ALTER TABLE public.refunds ADD COLUMN "kind" text;--> statement-breakpoint
ALTER TABLE public.refunds ADD COLUMN "complaint_id" uuid;--> statement-breakpoint
ALTER TABLE public.refunds ADD COLUMN "patient_agreed" boolean;--> statement-breakpoint
ALTER TABLE public.refunds ADD COLUMN "goods_left" boolean;--> statement-breakpoint
ALTER TABLE public.refunds ADD COLUMN "paid_cash" bigint;--> statement-breakpoint
ALTER TABLE public.refunds ADD CONSTRAINT refunds_complaint_fk FOREIGN KEY (tenant_id, complaint_id) REFERENCES public.complaint_tasks (tenant_id, id) ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE public.refunds DROP CONSTRAINT refunds_check;--> statement-breakpoint
ALTER TABLE public.refunds ADD CONSTRAINT refunds_check CHECK (amount BETWEEN 1 AND 1000000000000 AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND (pay_key IS NULL OR pay_key ~ '^[A-Za-z0-9_.:-]{8,128}$')
  AND destination IN ('balance','cash') AND state IN ('requested','approved','paid','failed') AND vat_reversed BETWEEN 0 AND amount
  AND (returned_quantity IS NULL OR returned_quantity BETWEEN 1 AND 10000)
  AND length(btrim(reason)) BETWEEN 3 AND 500 AND requested_as IN ('owner','manager','fo_cashier','finance')
  AND (cause IS NULL OR cause IN ('clinic','doctor','patient')) AND (cause IS NULL) = (kind IS NULL)
  AND (kind IS NULL OR kind IN ('undelivered','returned','goodwill','harm','balance'))
  AND coalesce(kind = 'harm', false) = (complaint_id IS NOT NULL)
  AND coalesce(kind = 'balance', false) = (invoice_line_id IS NULL) AND (invoice_id IS NULL) = (invoice_line_id IS NULL)
  AND (kind IS DISTINCT FROM 'balance' OR destination = 'cash' AND returned_quantity IS NULL AND NOT delivered AND vat_reversed = 0)
  AND (goods_left IS NULL OR returned_quantity IS NOT NULL)
  AND (destination = 'balance' OR approval_id IS NOT NULL) AND (approval_id IS NOT NULL OR state = 'paid') AND (destination = 'cash' OR state <> 'approved')
  AND (cause IS NOT NULL OR (destination = 'cash') = (approval_id IS NOT NULL))
  AND (state = 'paid') = (paid_at IS NOT NULL) AND (state = 'paid' AND kind IS DISTINCT FROM 'balance') = (balance_entry_id IS NOT NULL)
  AND (state = 'paid' AND destination = 'cash') = (cash_entry_id IS NOT NULL)
  AND (state = 'paid' AND destination = 'cash') = (paid_method IS NOT NULL)
  AND (paid_method IS NULL OR paid_method IN ('cash','transfer') OR paid_method = 'split' AND cause IS NOT NULL)
  AND (cause IS NOT NULL AND paid_method IS NOT NULL) = (paid_cash IS NOT NULL)
  AND (paid_cash IS NULL OR paid_cash BETWEEN 0 AND amount AND (paid_method = 'transfer') = (paid_cash = 0))
  AND (paid_details IS NULL OR paid_method IN ('transfer','split') AND jsonb_typeof(paid_details) = 'object')
  AND (state = 'failed') = (failure_code IS NOT NULL) AND (failure_code IS NULL OR failure_code ~ '^[a-z_]{3,40}$')
  AND (paid_as IS NULL OR paid_as IN ('owner','manager','fo_cashier','finance')));--> statement-breakpoint
GRANT SELECT (cause, kind, complaint_id, patient_agreed, goods_left, paid_cash) ON public.refunds TO clinic_app;--> statement-breakpoint
GRANT SELECT (cause, kind, complaint_id, patient_agreed, goods_left, paid_cash) ON public.refunds TO clinic_operator;--> statement-breakpoint

-- ── The bank account a refund is transferred to: the number stays until the transfer is recorded, then only its last four digits ─────────────────────
CREATE TABLE "refund_accounts" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"refund_id" uuid NOT NULL,
	"bank" text NOT NULL,
	"holder" text NOT NULL,
	"number" text,
	"last4" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_as" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"cleared_at" timestamp with time zone,
	CONSTRAINT "refund_accounts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "refund_accounts_refund_key" UNIQUE("tenant_id","refund_id"),
	CONSTRAINT "refund_accounts_check" CHECK (length(btrim("refund_accounts"."bank")) between 2 and 60 and length(btrim("refund_accounts"."holder")) between 2 and 100
      and ("refund_accounts"."number" is null or "refund_accounts"."number" ~ '^[0-9]{5,30}$') and "refund_accounts"."last4" ~ '^[0-9]{4}$'
      and ("refund_accounts"."number" is null) = ("refund_accounts"."cleared_at" is not null)
      and "refund_accounts"."recorded_as" in ('owner','manager','fo_cashier','finance'))
);
--> statement-breakpoint
ALTER TABLE "refund_accounts" ADD CONSTRAINT "refund_accounts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_accounts" ADD CONSTRAINT "refund_accounts_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_accounts" ADD CONSTRAINT "refund_accounts_refund_fk" FOREIGN KEY ("tenant_id","refund_id") REFERENCES "public"."refunds"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_accounts" ADD CONSTRAINT "refund_accounts_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

-- ── An item taken off an issued, part-paid bill ─────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE "invoice_line_take_offs" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"invoice_line_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"cancelled_amount" bigint NOT NULL,
	"moved_amount" bigint NOT NULL,
	"covered_amount" bigint NOT NULL,
	"refund_id" uuid,
	"payout_id" uuid,
	"receipt_id" uuid,
	"cause" text NOT NULL,
	"reason" text NOT NULL,
	"command_key" text NOT NULL,
	"taken_by" uuid NOT NULL,
	"taken_as" text NOT NULL,
	"taken_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "invoice_line_take_offs_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "invoice_line_take_offs_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "invoice_line_take_offs_check" CHECK ("invoice_line_take_offs"."quantity" between 1 and 10000 and "invoice_line_take_offs"."cancelled_amount" >= 1 and "invoice_line_take_offs"."moved_amount" >= 0
      and "invoice_line_take_offs"."covered_amount" between 0 and "invoice_line_take_offs"."moved_amount"
      and ("invoice_line_take_offs"."moved_amount" > 0) = ("invoice_line_take_offs"."refund_id" is not null) and ("invoice_line_take_offs"."covered_amount" > 0) = ("invoice_line_take_offs"."receipt_id" is not null)
      and "invoice_line_take_offs"."cause" in ('clinic','doctor','patient') and length(btrim("invoice_line_take_offs"."reason")) between 3 and 500
      and "invoice_line_take_offs"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "invoice_line_take_offs"."taken_as" in ('owner','manager','fo_cashier','finance'))
);
--> statement-breakpoint
ALTER TABLE "invoice_line_take_offs" ADD CONSTRAINT "invoice_line_take_offs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line_take_offs" ADD CONSTRAINT "invoice_line_take_offs_invoice_fk" FOREIGN KEY ("tenant_id","branch_id","invoice_id") REFERENCES "public"."invoices"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line_take_offs" ADD CONSTRAINT "invoice_line_take_offs_line_fk" FOREIGN KEY ("tenant_id","invoice_line_id") REFERENCES "public"."invoice_lines"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line_take_offs" ADD CONSTRAINT "invoice_line_take_offs_refund_fk" FOREIGN KEY ("tenant_id","refund_id") REFERENCES "public"."refunds"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line_take_offs" ADD CONSTRAINT "invoice_line_take_offs_payout_fk" FOREIGN KEY ("tenant_id","payout_id") REFERENCES "public"."refunds"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line_take_offs" ADD CONSTRAINT "invoice_line_take_offs_receipt_fk" FOREIGN KEY ("tenant_id","receipt_id") REFERENCES "public"."receipts"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_line_take_offs" ADD CONSTRAINT "invoice_line_take_offs_by_fk" FOREIGN KEY ("tenant_id","taken_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoice_line_take_offs_line_idx" ON "invoice_line_take_offs" USING btree ("tenant_id","invoice_line_id");--> statement-breakpoint
CREATE INDEX "invoice_line_take_offs_at_idx" ON "invoice_line_take_offs" USING btree ("tenant_id","taken_at");--> statement-breakpoint

ALTER TABLE public.refund_accounts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY refund_accounts_read ON public.refund_accounts FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.receivable_readable(tenant_id, branch_id));--> statement-breakpoint
-- never the number, the holder or the bank: refund_get gives them to the roles that transfer
GRANT SELECT (id, tenant_id, branch_id, refund_id, last4, recorded_by, recorded_as, recorded_at, cleared_at) ON public.refund_accounts TO clinic_app;--> statement-breakpoint
ALTER TABLE public.invoice_line_take_offs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY invoice_line_take_offs_read ON public.invoice_line_take_offs FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.receivable_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.invoice_line_take_offs TO clinic_app;--> statement-breakpoint
CREATE POLICY invoice_line_take_offs_operator_read ON public.invoice_line_take_offs FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.invoice_line_take_offs', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.invoice_line_take_offs TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER refund_accounts_no_truncate BEFORE TRUNCATE ON public.refund_accounts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.refund_accounts ENABLE ALWAYS TRIGGER refund_accounts_no_truncate;--> statement-breakpoint
CREATE TRIGGER invoice_line_take_offs_no_truncate BEFORE TRUNCATE ON public.invoice_line_take_offs FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.invoice_line_take_offs ENABLE ALWAYS TRIGGER invoice_line_take_offs_no_truncate;--> statement-breakpoint
CREATE TRIGGER invoice_line_take_offs_immutable BEFORE UPDATE OR DELETE ON public.invoice_line_take_offs FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.invoice_line_take_offs ENABLE ALWAYS TRIGGER invoice_line_take_offs_immutable;--> statement-breakpoint
CREATE FUNCTION public.refund_accounts_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'UPDATE' AND NOT (OLD.number IS NOT NULL AND NEW.number IS NULL AND NEW.cleared_at IS NOT NULL
       AND to_jsonb(NEW) - 'number' - 'cleared_at' = to_jsonb(OLD) - 'number' - 'cleared_at') THEN
    RAISE EXCEPTION 'a refund account only loses its number once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.refund_accounts_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER refund_accounts_guard BEFORE UPDATE OR DELETE ON public.refund_accounts FOR EACH ROW EXECUTE FUNCTION public.refund_accounts_guard();--> statement-breakpoint
ALTER TABLE public.refund_accounts ENABLE ALWAYS TRIGGER refund_accounts_guard;--> statement-breakpoint
CREATE FUNCTION public.refund_accounts_clear() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.refund_accounts SET number = NULL, cleared_at = clock_timestamp() WHERE tenant_id = NEW.tenant_id AND refund_id = NEW.id AND number IS NOT NULL;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.refund_accounts_clear() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER refunds_account_clear AFTER UPDATE ON public.refunds FOR EACH ROW WHEN (NEW.state IN ('paid','failed') AND OLD.state IS DISTINCT FROM NEW.state)
  EXECUTE FUNCTION public.refund_accounts_clear();--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.refund_accounts', 'tenant-ledger', 'cashier', '{owner,finance,auditor,manager,fo_cashier}', 'refund definers (src/modules/cashier/refunds)', 'the refund''s branch'),
  ('public.invoice_line_take_offs', 'tenant-ledger', 'cashier', '{owner,finance,auditor,manager,fo_cashier}', 'refund definers (src/modules/cashier/refunds)', 'the invoice''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.refund_accounts', 'never'), ('public.invoice_line_take_offs', 'personal');--> statement-breakpoint

-- ── Goods a patient brought back stand in a batch of their own, held; never in the batch that is sold ───────────────────────────────────────────────
ALTER TABLE public.stock_batches ADD COLUMN "returned_from" uuid;--> statement-breakpoint
ALTER TABLE public.stock_batches ADD COLUMN "returned_left" boolean;--> statement-breakpoint
ALTER TABLE public.stock_batches ADD CONSTRAINT stock_batches_returned_fk FOREIGN KEY (tenant_id, returned_from) REFERENCES public.stock_batches (tenant_id, id) ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE public.stock_batches ADD CONSTRAINT stock_batches_returned_check CHECK ((returned_from IS NULL) = (returned_left IS NULL));--> statement-breakpoint
ALTER TABLE public.stock_batch_holds DROP CONSTRAINT stock_batch_holds_check;--> statement-breakpoint
ALTER TABLE public.stock_batch_holds ADD CONSTRAINT stock_batch_holds_check CHECK (from_state IN ('active','quarantined','temperature_excursion','recalled')
  AND to_state IN ('active','quarantined','temperature_excursion','recalled') AND from_state <> to_state
  -- the hold a returned item gets with its refund is written by who settles the refund
  AND ("as" = 'pharmacist' OR to_state = 'quarantined' AND "as" IN ('owner','manager','fo_cashier','finance')) AND length(btrim(reason)) BETWEEN 3 AND 300);--> statement-breakpoint
CREATE FUNCTION public.stock_batches_returned_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (NEW.returned_from, NEW.returned_left) IS DISTINCT FROM (OLD.returned_from, OLD.returned_left) THEN
    RAISE EXCEPTION 'a returned batch keeps its origin' USING ERRCODE = '42501';
  END IF;
  IF NEW.state = 'active' AND OLD.state <> 'active' AND NEW.returned_left THEN -- rulebook 31: goods that left the clinic are never sold again
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: returned_goods' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_batches_returned_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER stock_batches_returned_guard BEFORE UPDATE ON public.stock_batches FOR EACH ROW EXECUTE FUNCTION public.stock_batches_returned_guard();--> statement-breakpoint
ALTER TABLE public.stock_batches ENABLE ALWAYS TRIGGER stock_batches_returned_guard;--> statement-breakpoint

-- ── A DP may be paid from the patient's balance ─────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.booking_deposits DROP CONSTRAINT booking_deposits_check;--> statement-breakpoint
ALTER TABLE public.booking_deposits ADD CONSTRAINT booking_deposits_check CHECK ((((amount >= 1) AND (amount <= '1000000000000'::bigint)) AND (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$'::text) AND (method = ANY (ARRAY['cash'::text, 'edc'::text, 'transfer'::text, 'balance'::text])) AND (state = ANY (ARRAY['held'::text, 'applied'::text, 'moved_to_balance'::text, 'forfeited'::text, 'refunded'::text, 'opening_reversed'::text])) AND (tax_category = ANY (ARRAY['exempt_medical'::text, 'taxable_service'::text, 'taxable_goods'::text, 'non_object'::text])) AND (vat_base >= 0) AND (vat_amount >= 0) AND ((vat_base + vat_amount) = amount) AND (is_pkp_at_receipt OR (vat_amount = 0)) AND ((vat_recognised_amount >= 0) AND (vat_recognised_amount <= vat_amount)) AND ((cutoff_hours >= 0) AND (cutoff_hours <= 72)) AND (received_as = ANY (ARRAY['owner'::text, 'manager'::text, 'fo_cashier'::text, 'finance'::text])) AND ((state = 'held'::text) = (decided_at IS NULL)) AND ((state = 'held'::text) = (decided_by IS NULL)) AND ((state = 'applied'::text) = (applied_line_id IS NOT NULL)) AND ((state = 'refunded'::text) = (refund_method IS NOT NULL)) AND ((refund_method IS NULL) OR (refund_method = ANY (ARRAY['cash'::text, 'edc'::text, 'transfer'::text]))) AND ((refund_details IS NULL) OR ((refund_method = ANY (ARRAY['edc'::text, 'transfer'::text])) AND (jsonb_typeof(refund_details) = 'object'::text))) AND ((state = 'held'::text) OR (decision_code ~ '^[a-z][a-z_]{2,40}$'::text)) AND ((decided_as IS NULL) OR (decided_as = ANY (ARRAY['owner'::text, 'admin_pusat'::text, 'manager'::text, 'fo_cashier'::text, 'central_cs'::text, 'finance'::text]))) AND (((NOT is_opening) AND (appointment_id IS NOT NULL) AND (catalog_version_id IS NOT NULL) AND (receipt_id IS NOT NULL) AND (opening_batch_id IS NULL) AND (state <> 'opening_reversed'::text)) OR (is_opening AND (receipt_id IS NULL) AND (opening_batch_id IS NOT NULL)))));--> statement-breakpoint

-- ── Where the money of a line and of a balance came from (rulebook 28, 32). uses: payment id → how much of a balance payment was once cash ──────────────
CREATE FUNCTION public.line_paid_parts(p_tenant uuid, p_line uuid, p_uses jsonb, OUT total bigint, OUT cash bigint, OUT balance bigint, OUT traced bigint) RETURNS record
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(x.amount), 0)::bigint, coalesce(sum(x.amount) FILTER (WHERE x.method = 'cash'), 0)::bigint, coalesce(sum(x.amount) FILTER (WHERE x.method = 'balance'), 0)::bigint,
         coalesce(sum(floor(x.amount * coalesce((p_uses ->> x.payment::text)::numeric, 0) / x.paid)) FILTER (WHERE x.method = 'balance'), 0)::bigint
    FROM (SELECT al.amount, al.method, al.payment_id AS payment, py.amount AS paid
            FROM public.payment_allocations al JOIN public.payments py ON py.tenant_id = al.tenant_id AND py.id = al.payment_id
           WHERE al.tenant_id = p_tenant AND al.invoice_line_id = p_line AND al.receivable_id IS NULL AND NOT al.is_simulated
          UNION ALL
          SELECT d.amount, d.method, (SELECT py.id FROM public.payments py WHERE py.tenant_id = d.tenant_id AND py.receipt_id = d.receipt_id LIMIT 1), d.amount
            FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.applied_line_id = p_line AND d.state = 'applied') x
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.line_paid_parts(uuid, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.balance_origin(p_tenant uuid, p_patient uuid, OUT cash bigint, OUT uses jsonb) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e record;
  s record;
  v_line uuid;
  v_moved jsonb := '{}';
  m numeric;
  c bigint;
BEGIN
  cash := 0;
  uses := '{}';
  -- Every entry in its order. Unknown origin is not cash; what is used takes the cash first, so the drawer never pays money that came by bank.
  FOR e IN SELECT b.* FROM public.balance_entries b JOIN public.balance_accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
            WHERE b.tenant_id = p_tenant AND a.patient_id = public.patient_canonical(p_tenant, p_patient) ORDER BY b.seq LOOP
    c := 0;
    IF e.kind = 'top_up' THEN
      c := coalesce((SELECT sum(al.amount) FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.top_up_id = e.source_id AND al.method = 'cash'), 0);
    ELSIF e.kind = 'dp_transfer' THEN
      c := coalesce((SELECT CASE d.method WHEN 'cash' THEN e.amount
                                          WHEN 'balance' THEN (uses ->> (SELECT py.id FROM public.payments py WHERE py.tenant_id = d.tenant_id AND py.receipt_id = d.receipt_id LIMIT 1)::text)::bigint END
                       FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.id = e.source_id), 0);
    ELSIF e.kind = 'from_refund' OR e.amount > 0 AND e.source_kind = 'package' THEN
      v_line := CASE WHEN e.kind = 'from_refund' THEN (SELECT r.invoice_line_id FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.id = e.source_id)
                     ELSE (SELECT pk.invoice_line_id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.id = e.source_id) END;
      SELECT * INTO s FROM public.line_paid_parts(p_tenant, v_line, uses);
      IF s.total > 0 THEN
        m := coalesce((v_moved ->> v_line::text)::numeric, 0);
        c := greatest(0, floor((s.cash + s.traced) * least(s.total, m + e.amount) / s.total) - floor((s.cash + s.traced) * least(s.total, m) / s.total));
        v_moved := v_moved || jsonb_build_object(v_line::text, m + e.amount);
      END IF;
    ELSIF e.kind = 'use' THEN
      c := least(cash, -e.amount);
      uses := uses || jsonb_build_object(e.payment_id::text, c);
      c := -c;
    ELSIF e.kind = 'cash_refund' THEN
      c := -coalesce((SELECT coalesce(r.paid_cash, CASE WHEN r.paid_method = 'cash' THEN -e.amount ELSE 0 END) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.cash_entry_id = e.id), 0);
    ELSIF e.amount < 0 THEN
      c := e.amount;
    END IF;
    cash := least(greatest(0, cash + c), e.balance_after);
  END LOOP;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.balance_origin(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- What of a refund may leave as money, and how much of it in cash. The part paid from balance stays there when the patient changed her mind; when the clinic
-- or the doctor caused it, it may leave too and follows the origin of that balance. No line: the balance itself is paid out.
CREATE FUNCTION public.refund_legs(p_tenant uuid, p_patient uuid, p_line uuid, p_amount bigint, p_cause text, OUT money bigint, OUT cash bigint) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  s record;
  v_from numeric;
  v_to numeric;
  v_origin record;
BEGIN
  SELECT * INTO v_origin FROM public.balance_origin(p_tenant, p_patient);
  IF p_line IS NULL THEN
    money := p_amount;
    cash := least(p_amount, v_origin.cash);
    RETURN;
  END IF;
  SELECT * INTO s FROM public.line_paid_parts(p_tenant, p_line, v_origin.uses);
  v_from := (SELECT l.moved_to_balance FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.id = p_line);
  v_to := least(s.total, v_from + p_amount);
  IF s.total = 0 THEN
    money := 0;
    cash := 0;
  ELSIF p_cause = 'patient' THEN
    money := p_amount - (floor(s.balance * v_to / s.total) - floor(s.balance * v_from / s.total));
    cash := floor(s.cash * v_to / s.total) - floor(s.cash * v_from / s.total);
  ELSE
    money := p_amount;
    cash := floor((s.cash + s.traced) * v_to / s.total) - floor((s.cash + s.traced) * v_from / s.total);
  END IF;
  cash := least(cash, money);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.refund_legs(uuid, uuid, uuid, bigint, text) FROM PUBLIC;--> statement-breakpoint

-- ── The price of what was given away on a line: its discount and every goodwill refund (rulebook 30 B) ────────────────────────────────────────────────
CREATE FUNCTION public.line_given_away(p_tenant uuid, p_line uuid, p_except uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (l.discount + coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state <> 'failed' AND r.id IS DISTINCT FROM p_except
                                    AND (r.kind = 'goodwill' OR r.kind IS NULL AND r.delivered AND r.returned_quantity IS NULL)), 0))::bigint
    FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.id = p_line
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.line_given_away(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- May a manager decide this request? Harm: the owner. Money out: SET-11. Goodwill: within the manager's part of SET-12, on the total given away.
CREATE FUNCTION public.refund_manager_may(r public.refunds, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT r.kind IS DISTINCT FROM 'harm' AND (r.destination = 'balance' OR public.refund_manager_may_decide(p_at))
     AND (r.kind IS DISTINCT FROM 'goodwill' OR public.discount_within_limit('manager', (SELECT l.unit_price * l.quantity FROM public.invoice_lines l WHERE l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id)::bigint,
                                                                             public.line_given_away(r.tenant_id, r.invoice_line_id, r.id) + r.amount, p_at))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.refund_manager_may(public.refunds, timestamptz) FROM PUBLIC;--> statement-breakpoint

-- ── The consultation fee follows the patient's own choice only (rulebook 24): what the clinic or the doctor took back still counts as the purchase ──────
CREATE FUNCTION public.consultation_line_given_up(p_tenant uuid, p_line uuid, p_extra_line uuid, p_extra_amount bigint) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.invoice_line_id = p_line)
    THEN public.consultation_line_refunded(p_tenant, p_line, p_extra_line, p_extra_amount)
    ELSE coalesce((SELECT x.gone > 0 AND x.gone >= l.line_total - (l.cancelled_amount - x.off)
                     FROM public.invoice_lines l
                    CROSS JOIN LATERAL (SELECT coalesce(sum(t.cancelled_amount), 0) AS off FROM public.invoice_line_take_offs t
                                         WHERE t.tenant_id = l.tenant_id AND t.invoice_line_id = l.id AND t.cause = 'patient') o
                    CROSS JOIN LATERAL (SELECT o.off, o.off + coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state = 'paid'
                                                                          AND coalesce(r.cause, 'patient') = 'patient'), 0)
                                               + CASE WHEN l.id IS NOT DISTINCT FROM p_extra_line THEN coalesce(p_extra_amount, 0) ELSE 0 END AS gone) x
                    WHERE l.tenant_id = p_tenant AND l.id = p_line), false)
  END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consultation_line_given_up(uuid, uuid, uuid, bigint) FROM PUBLIC;--> statement-breakpoint

-- What a bill line gives back undelivered is not handed over any more. Unit by unit; what no line could be linked to goes first, the newest first (0188, 0232).
CREATE FUNCTION public.line_dispensings_drop(l public.invoice_lines, i public.invoices, p_units numeric, p_key text, p_staff uuid, p_role text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  dl record;
  v_left numeric := p_units;
BEGIN
  IF v_left <= 0 THEN
    RETURN;
  END IF;
  FOR dl IN SELECT d.id, d.quantity FROM public.dispensings d
             WHERE d.tenant_id = l.tenant_id AND d.state IN ('queued','prepared') AND (d.invoice_line_id = l.id OR d.visit_id = i.visit_id) AND public.dispensing_billed_by(d, l)
             ORDER BY (d.prescription_item_id IS NOT NULL OR d.quantity <> trunc(d.quantity)) DESC, d.queued_at DESC, d.id DESC FOR UPDATE OF d LOOP
    EXIT WHEN v_left <= 0;
    IF dl.quantity > v_left THEN -- P03: whole units, as they were billed: one of the two units of 1.5 leaves 1, not 0.5
      UPDATE public.dispensings SET quantity = ceil(quantity) - v_left WHERE tenant_id = l.tenant_id AND id = dl.id;
    ELSIF l.dispensing_id = dl.id THEN
      INSERT INTO public.product_declines (tenant_id, branch_id, visit_id, dispensing_id, units, cause, command_key, declined_by, declined_as)
      VALUES (l.tenant_id, i.branch_id, i.visit_id, dl.id, ceil(dl.quantity), 'refunded', p_key, p_staff, p_role) ON CONFLICT DO NOTHING;
    ELSE
      UPDATE public.dispensings SET state = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = p_staff, cancel_reason = 'Dikembalikan ke pasien'
       WHERE tenant_id = l.tenant_id AND id = dl.id;
    END IF;
    v_left := v_left - ceil(dl.quantity);
  END LOOP;
  IF i.visit_id IS NOT NULL THEN
    PERFORM public.pharmacy_visit_steps(i.tenant_id, i.visit_id);
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.line_dispensings_drop(public.invoice_lines, public.invoices, numeric, text, uuid, text) FROM PUBLIC;--> statement-breakpoint
-- The account a transfer goes to: { bank, holder, number }.
CREATE FUNCTION public.refund_account_record(p_tenant uuid, p_branch uuid, p_refund uuid, p jsonb, p_staff uuid, p_role text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_no text := regexp_replace(coalesce(p ->> 'number', ''), '[ .-]', '', 'g');
BEGIN
  IF p IS NULL THEN
    RETURN;
  END IF;
  IF jsonb_typeof(p) <> 'object' OR p - 'bank' - 'holder' - 'number' <> '{}'::jsonb OR length(btrim(coalesce(p ->> 'bank', ''))) NOT BETWEEN 2 AND 60
     OR length(btrim(coalesce(p ->> 'holder', ''))) NOT BETWEEN 2 AND 100 OR v_no !~ '^[0-9]{5,30}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: account' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.refund_accounts (tenant_id, branch_id, refund_id, bank, holder, number, last4, recorded_by, recorded_as)
  VALUES (p_tenant, p_branch, p_refund, btrim(p ->> 'bank'), btrim(p ->> 'holder'), v_no, right(v_no, 4), p_staff, p_role);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.refund_account_record(uuid, uuid, uuid, jsonb, uuid, text) FROM PUBLIC;--> statement-breakpoint
-- Harm (rulebook 30 C): a clinical complaint with a finding, that is closed by a doctor or the facility head, or written down as an incident.
CREATE FUNCTION public.complaint_found(t public.complaint_tasks) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT t.kind = 'klinis' AND (coalesce(t.state = 'resolved' AND t.resolved_as IN ('doctor','facility_head'), false)
                                OR EXISTS (SELECT 1 FROM public.clinical_incidents c WHERE c.tenant_id = t.tenant_id AND c.complaint_id = t.id))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_found(public.complaint_tasks) FROM PUBLIC;--> statement-breakpoint
-- invoice_lines_guard (from 0232_product_bill.sql): the cancelled part only grows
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
     OR NEW.vat_recognised_amount < OLD.vat_recognised_amount
     OR OLD.vat_recognised_at IS NOT NULL AND NEW.vat_recognised_at IS DISTINCT FROM OLD.vat_recognised_at AND NEW.vat_recognised_amount = OLD.vat_recognised_amount
     OR OLD.tax_document_ref IS NOT NULL AND NEW.tax_document_ref IS DISTINCT FROM OLD.tax_document_ref THEN
    RAISE EXCEPTION 'an invoice line is frozen' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- payments_guard (from 0094_receivables.sql): a DP may be paid from the balance
CREATE OR REPLACE FUNCTION public.payments_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.payment_charges;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  IF (NEW.method IN ('qris','va','payment_link')) <> (NEW.charge_id IS NOT NULL) OR NEW.webhook_event_id IS NOT NULL AND NEW.charge_id IS NULL THEN
    RAISE EXCEPTION 'a port payment names its charge; no other does' USING ERRCODE = '42501';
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
       OR (NEW.method IN ('cash','edc','transfer') AND EXISTS (SELECT 1 FROM public.balance_top_ups u WHERE u.tenant_id = NEW.tenant_id AND u.receipt_id = NEW.receipt_id
                        AND u.branch_id = NEW.branch_id AND u.patient_id = NEW.patient_id AND u.amount = NEW.amount))::int
        + (NEW.method IN ('cash','edc','transfer','balance') AND EXISTS (SELECT 1 FROM public.booking_deposits u WHERE u.tenant_id = NEW.tenant_id AND u.receipt_id = NEW.receipt_id
                        AND u.branch_id = NEW.branch_id AND u.patient_id = NEW.patient_id AND u.amount = NEW.amount AND u.method = NEW.method AND u.state = 'held'))::int
        + (NEW.method IN ('cash','edc','transfer','balance') AND EXISTS (SELECT 1 FROM public.receivable_collections u JOIN public.receivables rc ON rc.tenant_id = u.tenant_id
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
$$;--> statement-breakpoint
-- consultation_recharge_due (from 0095_consultation.sql): only what the patient gave up herself
CREATE OR REPLACE FUNCTION public.consultation_recharge_due(p_tenant uuid, p_line uuid, p_amount bigint) RETURNS public.consultation_fees
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT f.* FROM public.consultation_fees f
   WHERE f.tenant_id = p_tenant AND f.state = 'waived' AND f.waiver = 'purchase'
     AND EXISTS (SELECT 1 FROM public.consultation_fee_purchases fp WHERE fp.tenant_id = f.tenant_id AND fp.fee_id = f.id AND fp.invoice_line_id = p_line)
     AND NOT EXISTS (SELECT 1 FROM public.consultation_fee_purchases fp WHERE fp.tenant_id = f.tenant_id AND fp.fee_id = f.id
                       AND NOT public.consultation_line_given_up(fp.tenant_id, fp.invoice_line_id, p_line, p_amount))
   LIMIT 1
$$;--> statement-breakpoint
-- consultation_qualifying_lines (from 0095_consultation.sql): a purchase the clinic took back still waives the fee
CREATE OR REPLACE FUNCTION public.consultation_qualifying_lines(v public.visits, p_at timestamptz) RETURNS uuid[]
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(array_agg(x.id ORDER BY x.id), '{}') FROM (
    SELECT l.id FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
     WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND NOT i.consultation AND l.line_total > 0
       AND NOT EXISTS (SELECT 1 FROM public.invoice_lines s WHERE s.tenant_id = i.tenant_id AND s.invoice_id = i.id AND s.substitution_id IS NOT NULL)
       AND NOT public.consultation_line_given_up(l.tenant_id, l.id, NULL, NULL)
    UNION
    SELECT l.id FROM public.packages pk JOIN public.invoice_lines l ON l.tenant_id = pk.tenant_id AND l.id = pk.invoice_line_id
      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
     WHERE pk.tenant_id = v.tenant_id AND pk.state = 'active' AND public.package_paid(pk) > 0 AND i.branch_id = v.branch_id AND i.state = 'issued'
       AND public.patient_canonical(pk.tenant_id, pk.patient_id) = public.patient_canonical(v.tenant_id, v.patient_id)
       AND i.issued_at >= v.checked_in_at AND i.issued_at <= coalesce(v.closed_at, p_at)
       AND NOT EXISTS (SELECT 1 FROM public.consultation_fee_purchases fp JOIN public.consultation_fees f ON f.tenant_id = fp.tenant_id AND f.id = fp.fee_id
                        WHERE fp.tenant_id = l.tenant_id AND fp.invoice_line_id = l.id AND f.visit_id <> v.id)
  ) x
$$;--> statement-breakpoint
-- refund_settle (from 0232_product_bill.sql): P05: way out, fee by cause, returned goods held apart; P02: a payout of balance
CREATE OR REPLACE FUNCTION public.refund_settle(r refunds, p_staff uuid, p_role text, p_method text, OUT o_vat bigint, OUT o_credit uuid, OUT o_cash uuid, OUT o_deducted bigint)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  l public.invoice_lines;
  i public.invoices;
  v_vat bigint;
  dl record;
  v_left numeric;
  v_q numeric;
  v_disp uuid;
  v_fee public.consultation_fees;
  v_group uuid[] := public.line_group(r.tenant_id, r.invoice_line_id);
  g record;
  v_money bigint;
  v_new uuid;
BEGIN
  IF r.kind = 'balance' THEN -- P02 (rulebook 32): the balance itself is paid out; no line, no credit
    o_vat := 0;
    o_deducted := 0;
    o_cash := public.balance_post(r.tenant_id, r.patient_id, r.branch_id, 'cash_refund', -r.amount, jsonb_build_object('source_kind', 'refund', 'source_id', r.id),
                                  'cash_refund:' || r.id::text, p_staff, p_role);
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (r.tenant_id, r.branch_id, 'RefundPaid', 'refund', r.id, p_staff, p_role, jsonb_build_object('refund_id', r.id, 'destination', r.destination, 'method', p_method));
    RETURN;
  END IF;
  -- P05 (rulebook 28): read before the line moves; an older refund pays out everything
  v_money := CASE WHEN r.destination = 'cash' AND r.cause IS NOT NULL THEN (SELECT x.money FROM public.refund_legs(r.tenant_id, r.patient_id, r.invoice_line_id, r.amount, r.cause) x) ELSE r.amount END;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_id;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_line_id FOR UPDATE;
  v_vat := least(l.vat_recognised_amount - l.vat_reversed_amount, CASE WHEN l.line_total = 0 THEN 0 ELSE (l.vat_recognised_amount * r.amount) / greatest(1, l.line_total - l.cancelled_amount) END); -- P05: of what is left of the line
  UPDATE public.invoice_lines SET moved_to_balance = moved_to_balance + r.amount,
         vat_reversed_amount = vat_reversed_amount + v_vat,
         vat_reversed_at = CASE WHEN vat_reversed_amount + v_vat > 0 THEN coalesce(vat_reversed_at, clock_timestamp()) END
   WHERE tenant_id = l.tenant_id AND id = l.id;
  o_vat := v_vat;
  -- T-081 (BILL-36): a refund of the full line value (cash or balance; this one included) releases its promo use; a partial
  -- refund keeps it consumed.
  IF l.line_total - l.cancelled_amount > 0 AND (SELECT coalesce(sum(x.amount), 0) FROM public.refunds x WHERE x.tenant_id = l.tenant_id AND x.invoice_line_id = l.id
                                                  AND x.state = 'paid' AND x.id <> r.id) + r.amount >= l.line_total - l.cancelled_amount THEN
    PERFORM public.promo_release(l.tenant_id, l.id, 'consumed', 'refunded_full');
  END IF;
  o_credit := public.balance_post(r.tenant_id, r.patient_id, r.branch_id, 'from_refund', r.amount,
                                  jsonb_build_object('source_kind', 'refund', 'source_id', r.id), 'refund:' || r.id::text, p_staff, p_role);
  -- T-079 (PR-12, BILL-21, 4c): the last qualifying purchase refunded re-charges the waived fee from this refund, paid from the
  -- balance before any cash leaves; the source's controls are cancelled. A cash refund pays out the rest.
  o_deducted := 0;
  PERFORM public.consultation_controls_cancel(r.tenant_id, l.id, r.amount);
  -- P05 (rulebook 24): only when the patient changed her mind
  IF coalesce(r.cause, 'patient') = 'patient' THEN
    v_fee := public.consultation_recharge_due(r.tenant_id, l.id, r.amount);
  END IF;
  IF v_fee.id IS NOT NULL THEN
    o_deducted := public.consultation_recharge(v_fee, 'refund', r.id, r.amount, p_staff, p_role);
  END IF;
  v_money := least(v_money, r.amount - o_deducted);
  IF r.destination = 'cash' AND v_money > 0 THEN
    o_cash := public.balance_post(r.tenant_id, r.patient_id, r.branch_id, 'cash_refund', -v_money,
                                  jsonb_build_object('source_kind', 'refund', 'source_id', r.id), 'cash_refund:' || r.id::text, p_staff, p_role);
  END IF;
  -- The returned product (scenario 15 J2): back to its dispensed batches and depot, newest batch last.
  IF r.returned_quantity IS NOT NULL THEN
    v_left := r.returned_quantity;
    -- 0188: less what earlier refunds of this line (or of its group) already returned to that batch and depot.
    FOR dl IN SELECT (array_agg(d.id ORDER BY d.handed_at, x.id))[1] AS disp, d.depot_id, x.batch_id,
                     sum(x.quantity) - coalesce((SELECT sum(m.quantity) FROM public.stock_movements m JOIN public.refunds e ON e.tenant_id = m.tenant_id AND e.id = m.source_id
                                                  JOIN public.stock_batches mb ON mb.tenant_id = m.tenant_id AND mb.id = m.batch_id
                                                  WHERE m.tenant_id = r.tenant_id AND m.source_kind = 'refund' AND m.kind = 'return' AND coalesce(mb.returned_from, mb.id) = x.batch_id
                                                    AND m.depot_id = d.depot_id AND e.invoice_line_id = ANY (v_group)), 0) AS quantity
                FROM public.dispensings d JOIN public.dispensing_lines x ON x.tenant_id = d.tenant_id AND x.dispensing_id = d.id
               WHERE d.tenant_id = r.tenant_id AND d.state = 'handed' AND (d.invoice_line_id = l.id OR d.visit_id = i.visit_id) AND public.dispensing_billed_by(d, l)
               GROUP BY d.depot_id, x.batch_id ORDER BY min(d.handed_at), (array_agg(x.id ORDER BY d.handed_at, x.id))[1] LOOP
      EXIT WHEN v_left <= 0;
      CONTINUE WHEN dl.quantity <= 0;
      v_q := least(v_left, dl.quantity);
      IF r.cause IS NULL THEN
        PERFORM public.stock_move_depot(r.tenant_id, dl.batch_id, dl.depot_id, 'return', v_q, NULL, 'refund', r.id, p_staff, p_role, NULL);
      ELSE -- P05 (rulebook 31): a batch of its own, held at once; the batch that is sold does not change
        SELECT nb.id INTO v_new FROM public.stock_batches nb WHERE nb.tenant_id = r.tenant_id AND nb.returned_from = dl.batch_id AND nb.batch_no LIKE '%-R' || upper(left(md5(r.id::text), 8));
        IF v_new IS NULL THEN
          INSERT INTO public.stock_batches (tenant_id, branch_id, item_id, batch_no, expiry, quantity, returned_from, returned_left)
          SELECT ob.tenant_id, ob.branch_id, ob.item_id, left(ob.batch_no, 28) || '-R' || upper(left(md5(r.id::text), 8)), ob.expiry, 0, ob.id, coalesce(r.goods_left, true)
            FROM public.stock_batches ob WHERE ob.tenant_id = r.tenant_id AND ob.id = dl.batch_id
          RETURNING id INTO v_new;
          PERFORM public.stock_move_depot(r.tenant_id, v_new, dl.depot_id, 'return', v_q, NULL, 'refund', r.id, p_staff, p_role, NULL);
          INSERT INTO public.stock_batch_holds (tenant_id, branch_id, batch_id, from_state, to_state, reason, by, "as")
          VALUES (r.tenant_id, r.branch_id, v_new, 'active', 'quarantined', 'Dikembalikan pasien', p_staff, p_role);
          UPDATE public.stock_batches SET state = 'quarantined', hold_reason = 'Dikembalikan pasien', held_by = p_staff, held_at = clock_timestamp()
           WHERE tenant_id = r.tenant_id AND id = v_new;
        ELSE
          PERFORM public.stock_move_depot(r.tenant_id, v_new, dl.depot_id, 'return', v_q, NULL, 'refund', r.id, p_staff, p_role, NULL);
        END IF;
      END IF;
      v_left := v_left - v_q;
      v_disp := dl.disp;
    END LOOP;
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (r.tenant_id, r.branch_id, 'ProductReturned', 'refund', r.id, p_staff, p_role, jsonb_build_object('refund_id', r.id, 'dispensing_id', v_disp));
  END IF;
  -- DEC-090 (3): what the refund takes back undelivered is not handed over any more (0188: a visit product's too).
  SELECT x.units_left, x.units_taken INTO g FROM public.line_group_state(r.tenant_id, r.invoice_line_id, NULL, NULL, 'infinity') x;
  PERFORM public.line_dispensings_drop(l, i, g.units_left - greatest(0, public.line_units_left(r.tenant_id, v_group, g.units_taken, 'infinity', false, r.invoice_line_id, r.amount, r.delivered)),
                                       'refund:' || r.id::text, p_staff, p_role);
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (r.tenant_id, r.branch_id, 'RefundPaid', 'refund', r.id, p_staff, p_role,
          jsonb_build_object('refund_id', r.id, 'destination', r.destination) || CASE WHEN p_method IS NOT NULL THEN jsonb_build_object('method', p_method) ELSE '{}'::jsonb END);
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
END
$function$;--> statement-breakpoint
-- refund_request (from 0211): the cause is asked, the kind decides who may give it, the approver's limit counts everything given away on the line
CREATE OR REPLACE FUNCTION public.refund_request(p_key text, p_line uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  l public.invoice_lines;
  i public.invoices;
  r public.refunds;
  v_dest text;
  v_amount bigint;
  v_room bigint;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
  v_delivered boolean;
  v_qty integer;
  v_handed numeric;
  s record;
  v_fee public.consultation_fees;
  c public.refunds;
  v_cause text;
  v_kind text;
  v_complaint uuid;
  v_agreed boolean;
  v_units numeric;
  v_ask boolean;
  g record;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'amount' - 'destination' - 'reason' - 'returned_quantity' - 'cause' - 'complaint_id' - 'patient_agreed' - 'goods_left' - 'account' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,12}$'
     OR coalesce(p ->> 'destination', 'balance') NOT IN ('balance','cash') OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500
     OR p ? 'returned_quantity' AND (jsonb_typeof(p -> 'returned_quantity') IS DISTINCT FROM 'number' OR (p ->> 'returned_quantity') !~ '^[1-9]\d{0,4}$')
     OR coalesce(p ->> 'cause', 'patient') NOT IN ('clinic','doctor','patient') OR p ? 'complaint_id' AND coalesce(p ->> 'complaint_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
     OR p ? 'patient_agreed' AND jsonb_typeof(p -> 'patient_agreed') <> 'boolean' OR p ? 'goods_left' AND (jsonb_typeof(p -> 'goods_left') <> 'boolean' OR NOT p ? 'returned_quantity') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund' USING ERRCODE = '22023';
  END IF;
  v_dest := coalesce(p ->> 'destination', 'balance');
  v_amount := (p ->> 'amount')::bigint;
  v_qty := (p ->> 'returned_quantity')::integer;
  v_cause := coalesce(p ->> 'cause', 'patient'); -- P05 (rulebook 24): not said, then it is the patient's own choice, the strictest reading
  v_agreed := (p ->> 'patient_agreed')::boolean;
  -- Replay: the same key returns its refund.
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF r.id IS NOT NULL THEN
    IF r.invoice_line_id <> p_line OR r.amount <> v_amount OR r.destination <> v_dest OR coalesce(r.cause, v_cause) <> v_cause THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a refund with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('refund_id', r.id, 'state', r.state, 'approval_id', r.approval_id,
                              'fee_deducted', coalesce((SELECT f.deducted FROM public.consultation_fees f WHERE f.tenant_id = r.tenant_id AND f.recharge_refund_id = r.id), 0));
  END IF;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.id = p_line;
  SELECT x.* INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = l.invoice_id;
  IF l.id IS NULL OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: line not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT x.* INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = l.invoice_id FOR UPDATE;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.id = p_line FOR UPDATE;
  IF i.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice %', i.state USING ERRCODE = '55000';
  END IF;
  IF i.patient_id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice_without_patient' USING ERRCODE = '55000';
  END IF;
  IF i.consultation THEN -- T-079 (r1 P1-3): a consultation fee is never refunded
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: consultation_line' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: package_line' USING ERRCODE = '55000';
  END IF;
  -- Before line_unpaid: a converted remainder is never paid on the line, so that check would always answer first.
  IF l.receivable_amount > 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: line_on_receivable' USING ERRCODE = '55000';
  END IF;
  IF l.line_total - l.cancelled_amount - public.kasir_line_paid(l.tenant_id, l.id) > 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: line_unpaid' USING ERRCODE = '55000';
  END IF;
  -- P05 (rulebook 28): what the clinic did not deliver goes to balance only when the patient said yes to that
  IF v_dest = 'balance' AND v_cause <> 'patient' AND v_agreed IS NOT TRUE THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patient_agreed' USING ERRCODE = '22023';
  END IF;
  IF p ? 'complaint_id' THEN -- P05 (rulebook 30 C): a clinical complaint of this patient with a finding
    SELECT t.id INTO v_complaint FROM public.complaint_tasks t WHERE t.tenant_id = a.tenant_id AND t.id = (p ->> 'complaint_id')::uuid AND public.complaint_found(t)
       AND t.patient_id = ANY (public.patient_cluster(i.tenant_id, public.patient_canonical(i.tenant_id, i.patient_id)));
    IF v_complaint IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: complaint not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  -- T-079 (r1 P2-3): a pending cash refund on this line that, with this balance refund, would complete the full refund and
  -- be absorbed whole by the re-charge is failed, releasing its room (else it stays approved and refund_pay refuses it).
  IF v_dest = 'balance' AND v_cause = 'patient' THEN
    FOR c IN SELECT x.* FROM public.refunds x WHERE x.tenant_id = l.tenant_id AND x.invoice_line_id = l.id AND x.destination = 'cash'
               AND x.state IN ('requested','approved') ORDER BY x.id FOR UPDATE LOOP
      v_fee := public.consultation_recharge_due(c.tenant_id, l.id, v_amount + c.amount);
      IF v_fee.id IS NOT NULL AND v_fee.fee_amount >= c.amount THEN
        UPDATE public.refunds SET state = 'failed', failure_code = 'absorbed_by_fee' WHERE tenant_id = c.tenant_id AND id = c.id;
        PERFORM public.audit_append('money_correction', 'refund', c.id, 'success', 'refund_absorbed_by_fee');
      END IF;
    END LOOP;
  END IF;
  v_room := public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id);
  IF v_amount > v_room THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_above_paid' USING ERRCODE = '55000';
  END IF;
  IF v_dest = 'cash' AND (SELECT x.money FROM public.refund_legs(l.tenant_id, i.patient_id, l.id, v_amount, v_cause) x) <= 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paid_from_balance' USING ERRCODE = '55000';
  END IF;
  v_fee := NULL;
  IF v_dest = 'cash' AND v_cause = 'patient' THEN -- T-079 (plan §7.5): a cash refund the re-charge would absorb whole is a refund to balance
    v_fee := public.consultation_recharge_due(l.tenant_id, l.id, v_amount);
    IF v_fee.id IS NOT NULL AND v_fee.fee_amount >= v_amount THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_absorbed_by_fee' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF v_dest = 'cash' AND a.role = 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: an owner refunds to balance; a cash refund is requested by staff' USING ERRCODE = '42501';
  END IF;
  -- 0188: per unit. Goods that come back were delivered; other money comes out of the undelivered units first, and only what they cannot hold is
  -- a refund of something delivered (it reverses revenue).
  v_delivered := v_qty IS NOT NULL OR v_amount > (SELECT x.gross_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x)
                 OR public.difference_delivered(l.tenant_id, l.id); -- 0211: the difference of a performed package session
  IF v_qty IS NOT NULL THEN
    -- not more than was handed over and not returned yet, nor than this line sold (unlinked lines of one product share their hand-overs)
    v_handed := least((SELECT coalesce(sum(x.quantity), 0) FROM public.dispensings d JOIN public.dispensing_lines x ON x.tenant_id = d.tenant_id AND x.dispensing_id = d.id
                        WHERE d.tenant_id = l.tenant_id AND d.state = 'handed' AND (d.invoice_line_id = l.id OR d.visit_id = i.visit_id) AND public.dispensing_billed_by(d, l))
                      - (SELECT coalesce(sum(y.returned_quantity), 0) FROM public.refunds y WHERE y.tenant_id = l.tenant_id
                          AND y.invoice_line_id = ANY (public.line_group(l.tenant_id, l.id)) AND y.state IN ('requested','approved','paid')),
                      l.quantity - (SELECT coalesce(sum(y.returned_quantity), 0) FROM public.refunds y WHERE y.tenant_id = l.tenant_id AND y.invoice_line_id = l.id
                                     AND y.state IN ('requested','approved','paid')));
    IF v_qty > v_handed THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: returned_quantity' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- P05 (rulebook 30): A = whole units that were not delivered, or goods that came back; B = part of a price, or work already done; C = harm, with its complaint
  v_units := CASE WHEN v_qty IS NOT NULL THEN v_qty ELSE round(v_amount::numeric * l.quantity / l.line_total) END;
  v_kind := CASE WHEN v_complaint IS NOT NULL THEN 'harm'
                 WHEN v_qty IS NOT NULL THEN CASE WHEN v_amount <= ceil(l.line_total::numeric * v_qty / l.quantity) THEN 'returned' ELSE 'goodwill' END
                 WHEN NOT v_delivered AND (v_amount = v_room OR v_units >= 1 AND v_amount BETWEEN floor(l.line_total::numeric * v_units / l.quantity) AND ceil(l.line_total::numeric * v_units / l.quantity))
                 THEN 'undelivered' ELSE 'goodwill' END;
  v_ask := v_dest = 'cash' OR v_kind = 'harm' AND a.role <> 'owner'
           OR v_kind = 'goodwill' AND NOT public.discount_within_limit(a.role, (l.unit_price * l.quantity)::bigint, public.line_given_away(l.tenant_id, l.id, NULL) + v_amount, clock_timestamp());
  IF p ? 'account' AND v_dest <> 'cash' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: account' USING ERRCODE = '22023';
  END IF;
  IF v_ask THEN
    v_approval := public.approval_request('refund_exception', 'refund', v_id, btrim(p ->> 'reason'), i.branch_id, v_amount);
  END IF;
  r := NULL;
  r.id := v_id; r.tenant_id := a.tenant_id; r.branch_id := i.branch_id; r.patient_id := public.patient_canonical(i.tenant_id, i.patient_id);
  r.invoice_id := i.id; r.invoice_line_id := l.id; r.amount := v_amount; r.destination := v_dest; r.state := 'requested'; r.delivered := v_delivered; r.vat_reversed := 0;
  r.returned_quantity := v_qty; r.reason := btrim(p ->> 'reason'); r.approval_id := v_approval; r.requested_by := a.staff_id; r.requested_as := a.role;
  r.requested_at := clock_timestamp(); r.command_key := p_key; r.cause := v_cause; r.kind := v_kind; r.complaint_id := v_complaint; r.patient_agreed := v_agreed;
  r.goods_left := CASE WHEN v_qty IS NOT NULL THEN coalesce((p ->> 'goods_left')::boolean, true) END;
  IF v_ask THEN
    SELECT 0::bigint AS o_vat, NULL::uuid AS o_credit, NULL::uuid AS o_cash, 0::bigint AS o_deducted INTO s;
  ELSE
    SELECT * INTO s FROM public.refund_settle(r, a.staff_id, a.role, NULL);
    r.state := 'paid'; r.vat_reversed := s.o_vat; r.balance_entry_id := s.o_credit; r.paid_by := a.staff_id; r.paid_as := a.role; r.paid_at := clock_timestamp();
  END IF;
  INSERT INTO public.refunds SELECT (r).*;
  PERFORM public.refund_account_record(a.tenant_id, i.branch_id, v_id, p -> 'account', a.staff_id, a.role);
  PERFORM public.audit_append('money_correction', 'refund', v_id, 'success', CASE WHEN NOT v_ask THEN 'refund_to_balance' WHEN v_dest = 'cash' THEN 'refund_cash_requested' ELSE 'refund_requested' END);
  RETURN jsonb_build_object('refund_id', v_id, 'state', r.state, 'approval_id', v_approval, 'kind', v_kind, 'fee_deducted', coalesce(s.o_deducted, 0));
END
$function$;--> statement-breakpoint
-- refund_pay (from 0211_package_ledger_branches.sql): the way the money leaves follows the way it came; also pays out a balance
CREATE OR REPLACE FUNCTION public.refund_pay(p_key text, p_refund uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  r public.refunds;
  i public.invoices;
  s record;
  v_fee public.consultation_fees;
  l public.invoice_lines;
  g record;
  v_cash bigint;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'details' <> '{}'::jsonb OR coalesce(p ->> 'method', '') NOT IN ('cash','transfer','split')
     OR p ? 'details' AND (p ->> 'method' NOT IN ('transfer','split') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'bank' - 'reference' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') x WHERE jsonb_typeof(x.value) <> 'string' OR length(x.value #>> '{}') NOT BETWEEN 1 AND 60))
     OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund_pay' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_refund;
  IF r.id IS NULL OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: refund not found' USING ERRCODE = 'P0002';
  END IF;
  IF r.state = 'paid' AND r.pay_key = p_key THEN
    RETURN jsonb_build_object('refund_id', r.id, 'state', r.state,
                              'fee_deducted', coalesce((SELECT f.deducted FROM public.consultation_fees f WHERE f.tenant_id = r.tenant_id AND f.recharge_refund_id = r.id), 0));
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_id;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_refund FOR UPDATE;
  IF r.state <> 'approved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund %', r.state USING ERRCODE = '55000';
  END IF;
  -- T-079 (plan §7.5): a sibling refund to balance may since have made this one absorb the whole re-charge.
  IF r.invoice_line_id IS NOT NULL AND coalesce(r.cause, 'patient') = 'patient' THEN
    v_fee := public.consultation_recharge_due(r.tenant_id, r.invoice_line_id, r.amount);
  END IF;
  IF v_fee.id IS NOT NULL AND v_fee.fee_amount >= r.amount THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_absorbed_by_fee' USING ERRCODE = '55000';
  END IF;
  IF r.cause IS NULL AND p ->> 'method' = 'split' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund_pay' USING ERRCODE = '22023';
  END IF;
  IF r.cause IS NOT NULL THEN -- P05 (rulebook 28, 32): only money that came in cash leaves in cash; the rest goes by transfer
    SELECT * INTO g FROM public.refund_legs(r.tenant_id, r.patient_id, r.invoice_line_id, r.amount, r.cause);
    g.money := least(g.money, r.amount - least(coalesce(v_fee.fee_amount, 0), r.amount));
    g.cash := least(g.cash, g.money);
    IF g.money <= 0 THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paid_from_balance' USING ERRCODE = '55000';
    END IF;
    IF p ->> 'method' = 'cash' AND g.cash < g.money THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN g.cash > 0 THEN 'cash_part_only' ELSE 'not_paid_in_cash' END USING ERRCODE = '55000';
    END IF;
    IF p ->> 'method' = 'split' AND (g.cash <= 0 OR g.cash >= g.money) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_split' USING ERRCODE = '55000';
    END IF;
    v_cash := CASE p ->> 'method' WHEN 'transfer' THEN 0 ELSE g.cash END;
  END IF;
  IF NOT public.kasir_method_enabled(CASE p ->> 'method' WHEN 'split' THEN 'cash' ELSE p ->> 'method' END, clock_timestamp())
     OR p ->> 'method' = 'split' AND NOT public.kasir_method_enabled('transfer', clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  END IF;
  -- 0188: the treatment may have been performed since the request; what the refund reverses (liability or revenue) follows the delivery now.
  IF r.invoice_line_id IS NOT NULL THEN
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_line_id FOR UPDATE;
  r.delivered := r.delivered OR r.amount > (SELECT x.gross_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x)
                 OR public.difference_delivered(l.tenant_id, l.id); -- 0211: the difference of a performed package session
  END IF;
  SELECT * INTO s FROM public.refund_settle(r, a.staff_id, a.role, p ->> 'method');
  UPDATE public.refunds SET state = 'paid', delivered = r.delivered, vat_reversed = s.o_vat, balance_entry_id = s.o_credit, cash_entry_id = s.o_cash, paid_method = p ->> 'method', paid_cash = v_cash,
         paid_details = p -> 'details', paid_by = a.staff_id, paid_as = a.role, paid_at = clock_timestamp(), pay_key = p_key
   WHERE tenant_id = r.tenant_id AND id = r.id;
  PERFORM public.audit_append('money_correction', 'refund', r.id, 'success', CASE WHEN r.kind = 'balance' THEN 'balance_paid_out' ELSE 'refund_cash_paid' END);
  RETURN jsonb_build_object('refund_id', r.id, 'state', 'paid', 'fee_deducted', coalesce(s.o_deducted, 0));
END
$function$;--> statement-breakpoint
-- refunds_guard (from 0188_refund_follows_money.sql): an approved refund to balance, and a payout of balance
CREATE OR REPLACE FUNCTION public.refunds_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'refunds are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT (NEW.approval_id IS NULL AND NEW.destination = 'balance' AND NEW.state = 'paid' OR NEW.approval_id IS NOT NULL AND NEW.state = 'requested')
       OR NEW.kind = 'balance' AND NOT EXISTS (SELECT 1 FROM public.balance_accounts ba WHERE ba.tenant_id = NEW.tenant_id AND ba.patient_id = NEW.patient_id)
       OR NEW.kind IS DISTINCT FROM 'balance' AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                       WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.invoice_line_id AND i.id = NEW.invoice_id AND i.branch_id = NEW.branch_id
                         AND i.state = 'issued' AND NOT i.consultation AND public.patient_canonical(i.tenant_id, i.patient_id) = NEW.patient_id)
       OR NEW.approval_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = NEW.tenant_id AND ap.id = NEW.approval_id
                                                    AND ap.type = 'refund_exception' AND ap.subject_kind = 'refund' AND ap.subject_id = NEW.id
                                                    AND ap.state = 'pending' AND ap.amount_rupiah = NEW.amount) THEN
      RAISE EXCEPTION 'a refund is taken from its issued line, with its own approval when in cash' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.patient_id, NEW.invoice_id, NEW.invoice_line_id, NEW.amount, NEW.destination,
      NEW.returned_quantity, NEW.reason, NEW.approval_id, NEW.requested_by, NEW.requested_as, NEW.requested_at, NEW.command_key, NEW.cause, NEW.kind, NEW.complaint_id, NEW.patient_agreed, NEW.goods_left)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.patient_id, OLD.invoice_id, OLD.invoice_line_id, OLD.amount, OLD.destination,
      OLD.returned_quantity, OLD.reason, OLD.approval_id, OLD.requested_by, OLD.requested_as, OLD.requested_at, OLD.command_key, OLD.cause, OLD.kind, OLD.complaint_id, OLD.patient_agreed, OLD.goods_left)
     -- 0188: delivered is read again when the refund is paid (the treatment may have been performed while it waited): false to true, once.
     OR NEW.delivered IS DISTINCT FROM OLD.delivered AND NOT (NEW.delivered AND OLD.state IN ('requested','approved') AND NEW.state = 'paid')
     OR NOT (OLD.state = 'requested' AND (NEW.state IN ('approved','failed') OR NEW.state = 'paid' AND NEW.destination = 'balance') -- approved to balance: settled at once
             OR OLD.state = 'approved' AND NEW.state IN ('paid','failed'))
     OR NEW.state <> 'paid' AND (NEW.balance_entry_id, NEW.cash_entry_id, NEW.paid_by, NEW.pay_key) IS DISTINCT FROM (OLD.balance_entry_id, OLD.cash_entry_id, OLD.paid_by, OLD.pay_key) THEN
    RAISE EXCEPTION 'a cash refund moves requested, approved, paid or failed once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
-- refund_exception_sync (from 0094_receivables.sql): who may decide follows the kind; an approved refund to balance settles at once
CREATE OR REPLACE FUNCTION public.refund_exception_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r public.refunds;
  s record;
BEGIN
  IF NEW.type <> 'refund_exception' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = NEW.tenant_id AND x.approval_id = NEW.id FOR UPDATE;
  IF NEW.state IN ('approved','rejected') AND NEW.decided_as = 'manager'
     AND NOT (CASE WHEN r.id IS NULL THEN public.refund_manager_may_decide(clock_timestamp()) ELSE public.refund_manager_may(r, clock_timestamp()) END) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner may decide this refund' USING ERRCODE = '42501';
  END IF;
  IF r.id IS NULL OR r.state <> 'requested' THEN
    RETURN NULL;
  END IF;
  IF NEW.state = 'approved' AND r.destination = 'balance' THEN -- P05: a goodwill or harm refund to balance needs no second step
    SELECT * INTO s FROM public.refund_settle(r, NEW.decided_by, NEW.decided_as, NULL);
    UPDATE public.refunds SET state = 'paid', vat_reversed = s.o_vat, balance_entry_id = s.o_credit, paid_by = NEW.decided_by, paid_as = NEW.decided_as, paid_at = clock_timestamp()
     WHERE tenant_id = r.tenant_id AND id = r.id;
    PERFORM public.audit_append('money_correction', 'refund', r.id, 'success', 'refund_to_balance');
  ELSIF NEW.state = 'approved' THEN
    UPDATE public.refunds SET state = 'approved' WHERE tenant_id = r.tenant_id AND id = r.id;
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (r.tenant_id, r.branch_id, 'RefundApproved', 'refund', r.id, NEW.decided_by, NEW.decided_as, jsonb_build_object('refund_id', r.id, 'approval_id', NEW.id));
  ELSE
    UPDATE public.refunds SET state = 'failed', failure_code = NEW.state WHERE tenant_id = r.tenant_id AND id = r.id;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
-- approval_manager_decides_refund (from 0094_receivables.sql): the same rule for the page
CREATE OR REPLACE FUNCTION public.approval_manager_decides_refund(p_approval uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT coalesce((SELECT public.refund_manager_may(r, clock_timestamp()) FROM public.refunds r WHERE r.tenant_id = ap.tenant_id AND r.approval_id = ap.id), public.refund_manager_may_decide(clock_timestamp()))
                     FROM public.approvals ap WHERE ap.tenant_id = public.app_tenant_id() AND ap.id = p_approval AND ap.type = 'refund_exception'), false)
$$;--> statement-breakpoint
-- refunds_shift (from 0101_cash_shifts.sql): the cash part of a split
CREATE OR REPLACE FUNCTION public.refunds_shift() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.shift_id IS NOT NULL THEN
      RAISE EXCEPTION 'a refund''s cash-out shift is stamped, never supplied' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.shift_id IS NOT NULL OR OLD.state = 'paid' THEN
    IF NEW.shift_id IS DISTINCT FROM OLD.shift_id THEN
      RAISE EXCEPTION 'a refund''s cash-out shift never changes' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.shift_id IS NOT NULL THEN
    RAISE EXCEPTION 'a refund''s cash-out shift is stamped, never supplied' USING ERRCODE = '42501';
  END IF;
  IF NEW.state = 'paid' AND NEW.destination = 'cash' AND NEW.paid_method IN ('cash','split') THEN
    NEW.shift_id := public.cash_shift_for(NEW.tenant_id, NEW.branch_id, NEW.paid_by, NEW.paid_as, NEW.paid_at, true);
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- cash_shift_expected (from 0101_cash_shifts.sql): only what left the drawer; an older refund as before
CREATE OR REPLACE FUNCTION public.cash_shift_expected(p_tenant uuid, p_shift uuid,
  OUT method text, OUT payments integer, OUT received bigint, OUT paid_out bigint, OUT expected bigint)
RETURNS SETOF record
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH s AS (SELECT * FROM public.cash_shifts x WHERE x.tenant_id = p_tenant AND x.id = p_shift),
  recv AS (
    SELECT y.method, count(*)::integer AS n, sum(y.amount)::bigint AS amt FROM public.payments y
     WHERE y.tenant_id = p_tenant AND y.shift_id = p_shift AND NOT y.is_simulated GROUP BY y.method),
  outs AS (
    SELECT coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.shift_id = p_shift), 0)
         + coalesce((SELECT sum(coalesce(r.paid_cash, r.amount)) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.shift_id = p_shift), 0) AS amt),
  methods AS (SELECT 'cash'::text AS m UNION SELECT recv.method FROM recv)
  SELECT m.m, coalesce(recv.n, 0), coalesce(recv.amt, 0)::bigint,
         CASE WHEN m.m = 'cash' THEN (SELECT amt FROM outs)::bigint ELSE 0::bigint END,
         CASE WHEN m.m = 'cash' THEN (SELECT s.opening_float FROM s) + coalesce(recv.amt, 0) - (SELECT amt FROM outs) ELSE coalesce(recv.amt, 0) END::bigint
    FROM methods m LEFT JOIN recv ON recv.method = m.m
   ORDER BY m.m
$$;--> statement-breakpoint
-- subledger_movements (from 0235_report_definitions.sql): a refund in two parts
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
-- ledger_rule_refund_paid (from 0123_ledger.sql): a refund in two parts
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
  RETURN public.ledger_post(p_tenant, 'auto', 'refund_paid:' || r.id, 'RefundPaid', 'refund', r.id, p_event,
    public.tax_local_date(p_tenant, r.paid_at, r.branch_id),
    jsonb_build_array(public.jl('liability_patient_balance', r.branch_id, -b.amount, 0))
    || CASE WHEN r.paid_method = 'split' THEN jsonb_build_array(public.jl(public.ledger_tender('cash'), r.branch_id, 0, r.paid_cash), public.jl(public.ledger_tender('transfer'), r.branch_id, 0, -b.amount - r.paid_cash))
            ELSE jsonb_build_array(public.jl(public.ledger_tender(coalesce(r.paid_method, 'cash')), r.branch_id, 0, -b.amount)) END, NULL, NULL, NULL);
END
$$;--> statement-breakpoint
-- audit_unusual_rows (from 0245_report_repairs.sql): a payout of balance with who asked and who approved
CREATE OR REPLACE FUNCTION public.audit_unusual_rows(t uuid, p_from date, p_to date, p_branch uuid)
RETURNS TABLE (kind text, id uuid, at timestamptz, branch_id uuid, amount bigint, by_id uuid, by_role text, ok_id uuid, ok_role text, reason text, marks text[], subject text, subject_id uuid, small boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp SET jit = off AS $$
  WITH w AS (SELECT (p_from - 1)::timestamp AT TIME ZONE 'UTC' AS lo, (p_to + 2)::timestamp AT TIME ZONE 'UTC' AS hi),
  x AS (
    SELECT 'manual_discount' AS kind, l.id, i.issued_at AS at, l.branch_id, l.discount AS amount, coalesce(ap.requested_by, i.issued_by) AS by_id, coalesce(ap.requested_as, i.issued_as) AS by_role,
           ap.decided_by AS ok_id, ap.decided_as AS ok_role, coalesce(ap.request_reason, ap.decision_reason) AS reason,
           CASE WHEN l.discount = l.unit_price * l.quantity THEN ARRAY['free'] WHEN l.discount * 2 >= l.unit_price * l.quantity THEN ARRAY['half'] ELSE '{}' END AS marks, 'invoice' AS subject, i.id AS subject_id, false AS small
      FROM w, public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id LEFT JOIN public.approvals ap ON ap.tenant_id = l.tenant_id AND ap.id = l.discount_approval_id
     WHERE i.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi AND l.discount_kind = 'manual' AND l.discount > 0
    UNION ALL
    -- billed at Rp0 without a discount: worth its catalog price. One made free by a discount or a promo code is listed as that, with the mark 'free'
    SELECT 'free_treatment', l.id, i.issued_at, l.branch_id, (cv.normal_price * l.quantity)::bigint, i.issued_by, i.issued_as, NULL, NULL, NULL, '{}', 'invoice', i.id, false
      FROM w, public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
     WHERE i.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi AND ci.kind = 'service' AND l.line_total = 0 AND l.discount_kind IS NULL AND l.substitution_id IS NULL
    UNION ALL
    SELECT 'void', i.id, i.voided_at, i.branch_id, (SELECT coalesce(sum(l.line_total), 0)::bigint FROM public.invoice_lines l WHERE l.tenant_id = t AND l.invoice_id = i.id),
           ap.requested_by, ap.requested_as, ap.decided_by, ap.decided_as, ap.request_reason, '{}', 'invoice', i.id, false
      FROM w, public.invoices i LEFT JOIN public.approvals ap ON ap.tenant_id = i.tenant_id AND ap.id = i.void_approval_id
     WHERE i.tenant_id = t AND i.state = 'void' AND i.voided_at >= w.lo AND i.voided_at < w.hi
    UNION ALL
    SELECT 'refund', r.id, r.paid_at, r.branch_id, r.amount, r.requested_by, r.requested_as, ap.decided_by, ap.decided_as, r.reason,
           CASE WHEN r.delivered THEN ARRAY['delivered'] ELSE '{}'::text[] END
           -- another method than the bill was paid with; money that came from the patient's balance names none
           || CASE WHEN r.cause IS NULL AND r.paid_method IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.payment_allocations pa WHERE pa.tenant_id = t AND pa.invoice_line_id = r.invoice_line_id AND NOT pa.is_simulated AND pa.method = r.paid_method)
                    AND EXISTS (SELECT 1 FROM public.payment_allocations pa WHERE pa.tenant_id = t AND pa.invoice_line_id = r.invoice_line_id AND NOT pa.is_simulated) THEN ARRAY['other_method'] ELSE '{}'::text[] END, 'refund', r.id, false
      FROM w, public.refunds r LEFT JOIN public.approvals ap ON ap.tenant_id = r.tenant_id AND ap.id = r.approval_id
     WHERE r.tenant_id = t AND r.state = 'paid' AND r.kind IS DISTINCT FROM 'balance' AND r.paid_at >= w.lo AND r.paid_at < w.hi
    UNION ALL
    SELECT 'balance_payout', r.id, r.paid_at, r.branch_id, r.amount, r.requested_by, r.requested_as, ap.decided_by, ap.decided_as, r.reason, '{}', 'refund', r.id, false
      FROM w, public.refunds r LEFT JOIN public.approvals ap ON ap.tenant_id = r.tenant_id AND ap.id = r.approval_id
     WHERE r.tenant_id = t AND r.state = 'paid' AND r.kind = 'balance' AND r.paid_at >= w.lo AND r.paid_at < w.hi
    UNION ALL
    SELECT 'balance_payout', b.id, b.created_at, b.branch_id, -b.amount, b.created_by, b.created_as, NULL, NULL, b.reason, '{}', NULL, NULL, false
      FROM w, public.balance_entries b
     WHERE b.tenant_id = t AND b.kind = 'cash_refund' AND b.created_at >= w.lo AND b.created_at < w.hi
       AND NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = t AND r.cash_entry_id = b.id)
    UNION ALL
    SELECT 'write_off', o.id, o.created_at, o.branch_id, o.amount, o.requested_by, NULL, o.approved_by, NULL, o.reason, '{}', 'receivable', o.receivable_id, false
      FROM w, public.write_offs o WHERE o.tenant_id = t AND o.created_at >= w.lo AND o.created_at < w.hi
    UNION ALL
    SELECT 'stock_variance', m.id, m.created_at, m.branch_id, CASE WHEN v.uncosted_qty = 0 THEN abs(v.value) END, c.started_by, c.started_as, ap.decided_by, ap.decided_as, c.reason,
           ARRAY[CASE WHEN m.quantity < 0 THEN 'short' ELSE 'surplus' END], 'stock_count', c.id, false
      FROM w, public.stock_movements m JOIN public.stock_counts c ON c.tenant_id = m.tenant_id AND c.id = m.source_id
      JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
     WHERE m.tenant_id = t AND m.kind = 'adjust' AND m.source_kind = 'stock_count' AND m.created_at >= w.lo AND m.created_at < w.hi
    UNION ALL
    SELECT 'released_unpaid', r.id, r.released_at, r.branch_id,
           coalesce((SELECT l.line_total FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued' WHERE l.tenant_id = t AND l.plan_item_id = r.plan_item_id ORDER BY l.created_at, l.id LIMIT 1),
                    (SELECT p.qty * coalesce((SELECT bp.price FROM public.branch_prices bp WHERE bp.tenant_id = t AND bp.branch_id = r.branch_id AND bp.item_id = cv.item_id AND bp.state = 'active' AND bp.effective_from <= r.released_at
                                               ORDER BY bp.effective_from DESC LIMIT 1), cv.normal_price)
                       FROM public.plan_items p JOIN public.catalog_versions cv ON cv.tenant_id = p.tenant_id AND cv.id = p.catalog_version_id WHERE p.tenant_id = t AND p.id = r.plan_item_id)),
           r.released_by, r.released_as, r.authorized_by, NULL, NULL, '{}', 'visit', r.visit_id, false
      FROM w, public.addition_releases r WHERE r.tenant_id = t AND r.released_at >= w.lo AND r.released_at < w.hi
    UNION ALL
    SELECT 'deposit_exception', d.id, d.decided_at, d.branch_id, d.amount, d.decided_by, d.decided_as, NULL, NULL, ap.state_reason,
           ARRAY[CASE WHEN ap.cancel_cause = 'doctor' THEN 'doctor' ELSE 'clinic' END], NULL, NULL, false
      FROM w, public.booking_deposits d JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
     WHERE d.tenant_id = t AND d.decision_code IN ('clinic_cancel','clinic_refund') AND d.decided_at >= w.lo AND d.decided_at < w.hi
    UNION ALL
    -- the count a shift was settled with, or its last one. A blind first count (0197) is replaced by the one after it, but the difference the reviewer decides
    -- (amount_rupiah) keeps the larger one: a recount that fits does not take the first difference off this list. small: within SET-13, only in the totals
    SELECT 'cash_difference', c.id, c.counted_at, c.branch_id, d.amount, c.counted_by, c.counted_as, CASE WHEN ap.state = 'approved' THEN ap.decided_by END, CASE WHEN ap.state = 'approved' THEN ap.decided_as END, c.reason,
           CASE WHEN c.counted_cash < c.expected_cash THEN ARRAY['short'] WHEN c.counted_cash > c.expected_cash THEN ARRAY['surplus'] ELSE '{}'::text[] END
           || CASE WHEN d.amount > abs(c.counted_cash - c.expected_cash) THEN ARRAY['recounted'] ELSE '{}'::text[] END
           || CASE WHEN ap.state = 'rejected' THEN ARRAY['rejected'] ELSE '{}'::text[] END, 'shift', c.shift_id, d.amount <= c.threshold
      FROM w, public.cash_shift_counts c LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
      CROSS JOIN LATERAL (SELECT greatest(abs(c.counted_cash - c.expected_cash), coalesce(ap.amount_rupiah, 0)) AS amount) d
     WHERE c.tenant_id = t AND d.amount > 0 AND c.counted_at >= w.lo AND c.counted_at < w.hi
       AND NOT EXISTS (SELECT 1 FROM public.cash_shift_counts n WHERE n.tenant_id = t AND n.shift_id = c.shift_id AND n.seq > c.seq)
    UNION ALL
    SELECT 'promo', u.id, u.consumed_at, u.branch_id, u.discount, i.issued_by, i.issued_as, NULL, NULL, (SELECT 'Kode ' || pc.code FROM public.promo_codes pc WHERE pc.tenant_id = t AND pc.id = u.promo_id),
           CASE WHEN EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = t AND l.id = u.invoice_line_id AND l.line_total = 0) THEN ARRAY['free'] ELSE '{}' END, 'invoice', i.id, false
      FROM w, public.promo_usages u JOIN public.invoices i ON i.tenant_id = u.tenant_id AND i.id = u.invoice_id
     WHERE u.tenant_id = t AND u.state = 'consumed' AND u.consumed_at >= w.lo AND u.consumed_at < w.hi
    UNION ALL
    SELECT 'sample', s.id, s.recorded_at, s.branch_id, (SELECT CASE WHEN bool_and(v.uncosted_qty = 0) THEN abs(sum(v.value))::bigint END FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
                                                          WHERE m.tenant_id = t AND m.source_kind = 'stock_sample' AND m.source_id = s.id),
           s.recorded_by, s.recorded_as, NULL, NULL, s.note, '{}', NULL, NULL, false
      FROM w, public.stock_samples s WHERE s.tenant_id = t AND s.recorded_at >= w.lo AND s.recorded_at < w.hi
    UNION ALL
    -- visit_close refuses a visit with unbilled work, so what is left unbilled is still open the day after
    SELECT 'unbilled_visit', v.id, v.checked_in_at, v.branch_id, NULL, v.checked_in_by, NULL, NULL, NULL, NULL, '{}', 'visit', v.id, false
      FROM w, public.visits v
     WHERE v.tenant_id = t AND v.closed_at IS NULL AND v.checked_in_at >= w.lo AND v.checked_in_at < w.hi AND public.tax_local_date(t, v.checked_in_at, v.branch_id) < public.tax_local_date(t, clock_timestamp(), v.branch_id)
       AND (public.treatment_unbilled_counted(v) OR public.addition_unbilled_counted(t, v.id) OR public.product_unbilled(t, v.id, true)))
  SELECT x.kind, x.id, x.at, x.branch_id, x.amount, x.by_id, x.by_role, x.ok_id, x.ok_role, x.reason, x.marks, x.subject, x.subject_id, x.small
    FROM x WHERE (p_branch IS NULL OR x.branch_id = p_branch) AND public.tax_local_date(t, x.at, x.branch_id) BETWEEN p_from AND p_to
$$;--> statement-breakpoint
-- piutang_get (from 0245_report_repairs.sql): cause and kind of a refund; a payout of balance
CREATE OR REPLACE FUNCTION public.piutang_get(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  v_mask boolean := a.role = 'auditor';
BEGIN
  RETURN jsonb_build_object(
    'role', a.role,
    'receivables', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'branch_id', r.branch_id, 'patient', public.kasir_patient_json(r.tenant_id, r.patient_id, v_mask), 'visit_id', r.visit_id,
        'amount', r.amount, 'collected', r.collected_amount, 'written_off', r.written_off_amount, 'open', r.amount - r.collected_amount - r.written_off_amount,
        'state', r.state, 'write_off_pending', r.write_off_approval_id IS NOT NULL, 'created_at', r.created_at,
        'billed_on', g.billed_on, 'age_days', g.age,
        'bucket', CASE WHEN g.age <= 30 THEN '0-30' WHEN g.age <= 60 THEN '31-60' WHEN g.age <= 90 THEN '61-90' ELSE '>90' END,
        'collector', (SELECT st.display_name FROM public.receivable_lines rl JOIN public.invoice_lines il ON il.tenant_id = rl.tenant_id AND il.id = rl.invoice_line_id
                        JOIN public.addition_releases ar ON ar.tenant_id = il.tenant_id AND ar.plan_item_id = il.plan_item_id
                        JOIN public.staff st ON st.tenant_id = ar.tenant_id AND st.id = ar.collector_staff_id
                       WHERE rl.tenant_id = r.tenant_id AND rl.receivable_id = r.id LIMIT 1),
        'created_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = r.tenant_id AND st.id = r.created_by),
        -- Asal tagihan: the converted lines (read here: a branch reader may not read invoice lines or catalog versions directly).
        'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'amount', rl.amount) ORDER BY rl.id)
                             FROM public.receivable_lines rl JOIN public.invoice_lines il ON il.tenant_id = rl.tenant_id AND il.id = rl.invoice_line_id
                             JOIN public.catalog_versions cv ON cv.tenant_id = il.tenant_id AND cv.id = il.catalog_version_id
                            WHERE rl.tenant_id = r.tenant_id AND rl.receivable_id = r.id), '[]'::jsonb))
      ORDER BY r.state = 'open' DESC, r.created_at)
      FROM public.receivables r JOIN public.branches b ON b.tenant_id = r.tenant_id AND b.id = r.branch_id
      -- 0245: the age counts from the oldest bill the debt holds, the rule K4 has since 0235 (rulebook 102); an opening balance from its own date
      CROSS JOIN LATERAL (SELECT least((r.created_at AT TIME ZONE b.timezone)::date,
             CASE WHEN r.is_opening THEN (SELECT min(f.effective_date) FROM public.import_opening_facts f WHERE f.tenant_id = r.tenant_id AND f.entity_id = r.id)
                  ELSE (SELECT min((i.issued_at AT TIME ZONE b.timezone)::date) FROM public.receivable_lines rl JOIN public.invoice_lines il ON il.tenant_id = rl.tenant_id AND il.id = rl.invoice_line_id
                          JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id WHERE rl.tenant_id = r.tenant_id AND rl.receivable_id = r.id) END) AS billed_on) y
      CROSS JOIN LATERAL (SELECT y.billed_on, (clock_timestamp() AT TIME ZONE b.timezone)::date - y.billed_on AS age) g
     WHERE r.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR r.branch_id = a.branch_id)), '[]'::jsonb),
    'refunds', coalesce((SELECT jsonb_agg(x ORDER BY x ->> 'requested_at' DESC) FROM (
        SELECT jsonb_build_object('id', f.id, 'kind', CASE WHEN f.kind = 'balance' THEN 'payout' ELSE 'line' END, 'cause', f.cause, 'type', f.kind, 'patient', public.kasir_patient_json(f.tenant_id, f.patient_id, v_mask),
          'invoice_id', f.invoice_id, 'amount', f.amount, 'destination', f.destination, 'state', f.state, 'delivered', f.delivered,
          'reason', CASE WHEN v_mask THEN NULL ELSE f.reason END, 'approval_id', f.approval_id, 'requested_at', f.requested_at, 'paid_at', f.paid_at) AS x
          FROM public.refunds f WHERE f.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)
        UNION ALL
        SELECT jsonb_build_object('id', d.id, 'kind', 'deposit', 'patient', public.kasir_patient_json(d.tenant_id, d.patient_id, v_mask),
          'invoice_id', NULL, 'amount', d.amount, 'destination', 'cash', 'state', 'paid', 'delivered', false, 'reason', NULL, 'approval_id', NULL,
          'requested_at', d.decided_at, 'paid_at', d.decided_at)
          FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.state = 'refunded' AND (a.branch_id IS NULL OR d.branch_id = a.branch_id)) s), '[]'::jsonb),
    'convertible', coalesce((SELECT jsonb_agg(jsonb_build_object('visit_id', v.id, 'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, v_mask),
        'amount', (SELECT sum(l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id))
                     FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                    WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued'
                      AND l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id) > 0 AND public.refund_line_delivered(l, i))))
      FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.closed_at IS NULL AND (a.branch_id IS NULL OR v.branch_id = a.branch_id)
        AND EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                     WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued'
                       AND l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id) > 0 AND public.refund_line_delivered(l, i))), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- report_sale_facts (from 0130_report_readers.sql): the unpaid part of an item taken off a bill
CREATE OR REPLACE FUNCTION public.report_sale_facts(p_tenant uuid) RETURNS TABLE (kind text, invoice_id uuid, branch_id uuid, patient_id uuid, day date,
  at timestamptz, issued_by uuid, state text, amount bigint, why text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- one row per invoice (issued or void) with its sale value at issue (void → 0: excluded entirely, as K3)
  SELECT 'invoice', i.id, i.branch_id, public.patient_canonical(p_tenant, i.patient_id), public.tax_local_date(p_tenant, i.issued_at, i.branch_id),
         i.issued_at, i.issued_by, i.state,
         CASE WHEN i.state = 'issued' THEN coalesce((SELECT sum(l.line_total - l.vat_amount) FROM public.invoice_lines l
                                                   WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), 0) ELSE 0 END::bigint, NULL::text
    FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.state IN ('issued','void')
  UNION ALL
  SELECT 'reduction', i.id, l.branch_id, public.patient_canonical(p_tenant, i.patient_id), public.tax_local_date(p_tenant, r.paid_at, l.branch_id),
         r.paid_at, NULL, NULL, (r.amount - r.vat_reversed)::bigint, 'refund'
    FROM public.refunds r JOIN public.invoice_lines l ON l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id
    JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
   WHERE r.tenant_id = p_tenant AND r.state = 'paid'
  UNION ALL
  -- P05: the unpaid part of an item taken off the bill was never sold (its paid part is the refund above); the reason keeps the word the older application reads
  SELECT 'reduction', i.id, l.branch_id, public.patient_canonical(p_tenant, i.patient_id), public.tax_local_date(p_tenant, t.taken_at, l.branch_id),
         t.taken_at, NULL, NULL, ((t.cancelled_amount * (l.line_total - l.vat_amount)) / l.line_total)::bigint, 'cancelled_unpaid_package'
    FROM public.invoice_line_take_offs t JOIN public.invoice_lines l ON l.tenant_id = t.tenant_id AND l.id = t.invoice_line_id
    JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
   WHERE t.tenant_id = p_tenant AND l.line_total > 0
  UNION ALL
  SELECT 'reduction', i.id, pk.sold_branch_id, public.patient_canonical(p_tenant, i.patient_id), public.tax_local_date(p_tenant, pk.closed_at, pk.sold_branch_id),
         pk.closed_at, NULL, NULL, ((pk.remainder_cancelled * (l.line_total - l.vat_amount)) / l.line_total)::bigint, 'cancelled_unpaid_package'
    FROM public.packages pk JOIN public.invoice_lines l ON l.tenant_id = pk.tenant_id AND l.id = pk.invoice_line_id
    JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
   WHERE pk.tenant_id = p_tenant AND pk.remainder_cancelled > 0 AND l.line_total > 0
$$;--> statement-breakpoint
-- refund_line_options (from 0210_cashier_readers.sql): what the refund form and the take-off form need
CREATE OR REPLACE FUNCTION public.refund_line_options(p_invoice uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  i public.invoices;
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF i.id IS NULL OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('invoice_id', i.id, 'number', i.number, 'state', i.state,
    'patient', public.kasir_patient_json(i.tenant_id, i.patient_id, a.role = 'auditor'),
    -- a clinical complaint with a finding: its day only, never what it says
    'complaints', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'at', c.created_at) ORDER BY c.created_at DESC) FROM public.complaint_tasks c
                             WHERE c.tenant_id = i.tenant_id AND i.patient_id IS NOT NULL AND public.complaint_found(c) AND a.role <> 'auditor'
                               AND c.patient_id = ANY (public.patient_cluster(i.tenant_id, public.patient_canonical(i.tenant_id, i.patient_id)))), '[]'::jsonb),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'name', ci.name, 'line_total', l.line_total,
        'kind', (SELECT it.kind FROM public.catalog_items it WHERE it.tenant_id = l.tenant_id AND it.id = l.item_id), 'quantity', l.quantity, 'unit_price', l.unit_price,
        'substitution', l.substitution_id IS NOT NULL,
        'room', greatest(0, public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id)),
        'delivered', public.refund_line_delivered(l, i),
        -- P05: how it was paid, what was given away on it, the consultation fee that comes back when the patient changes her mind, and what may be taken off
        'paid', public.kasir_line_paid(l.tenant_id, l.id), 'cancelled', l.cancelled_amount, 'moved', l.moved_to_balance,
        'given', public.line_given_away(l.tenant_id, l.id, NULL),
        'methods', (SELECT coalesce(jsonb_object_agg(m.method, m.amount), '{}'::jsonb) FROM (SELECT z.method, sum(z.amount) AS amount FROM (
             SELECT al.method, al.amount FROM public.payment_allocations al WHERE al.tenant_id = l.tenant_id AND al.invoice_line_id = l.id AND al.receivable_id IS NULL AND NOT al.is_simulated
             UNION ALL SELECT d.method, d.amount FROM public.booking_deposits d WHERE d.tenant_id = l.tenant_id AND d.applied_line_id = l.id AND d.state = 'applied') z GROUP BY z.method) m),
        'last_paid_at', (SELECT max(al.created_at) FROM public.payment_allocations al WHERE al.tenant_id = l.tenant_id AND al.invoice_line_id = l.id AND NOT al.is_simulated),
        'fee', coalesce((public.consultation_recharge_due(l.tenant_id, l.id, greatest(0, public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id)))).fee_amount, 0),
        'units_left', (SELECT least(x.units_left, public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false)) FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x),
        'take_off', public.line_take_off_blocker(l, i),
        'blocked', CASE WHEN i.state <> 'issued' THEN 'invoice_not_issued' WHEN i.patient_id IS NULL THEN 'invoice_without_patient'
                        WHEN i.consultation THEN 'consultation_line'
                        WHEN EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id) THEN 'package_line'
                        WHEN l.receivable_amount > 0 THEN 'line_on_receivable'
                        WHEN l.line_total - l.cancelled_amount - public.kasir_line_paid(l.tenant_id, l.id) > 0 THEN 'line_unpaid'
                        WHEN public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id) <= 0 THEN 'nothing_to_refund' END)
      ORDER BY l.created_at, l.id)
      FROM public.invoice_lines l JOIN public.catalog_versions ci ON ci.tenant_id = l.tenant_id AND ci.id = l.catalog_version_id
     WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- deposit_receive (from 0148_audit_cashier.sql): a DP may be paid from the balance
CREATE OR REPLACE FUNCTION public.deposit_receive(p_key text, p_appointment uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  ap public.appointments;
  v public.catalog_versions;
  b public.branches;
  s record;
  v_at timestamptz;
  v_pkp boolean;
  v_split record;
  v_amount bigint;
  v_number text;
  v_receipt uuid;
  v_pay uuid;
  v_id uuid;
  v_patient uuid;
  v_body text;
BEGIN
  -- Roles: kasir_actor admits owner, manager, FO/cashier and finance only (mutation run 1: a second check here was redundant).
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'cash_tendered' - 'details' <> '{}'::jsonb
     OR coalesce(p ->> 'method', '') NOT IN ('cash','edc','transfer','balance')
     OR (p ->> 'method' = 'cash') <> (p ? 'cash_tendered')
     OR p ? 'cash_tendered' AND (jsonb_typeof(p -> 'cash_tendered') IS DISTINCT FROM 'number' OR (p ->> 'cash_tendered') !~ '^[1-9]\d{0,12}$')
     OR p ? 'details' AND (p ->> 'method' NOT IN ('edc','transfer') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: deposit' USING ERRCODE = '22023';
  END IF;
  PERFORM public.booking_expire_holds(a.tenant_id);
  SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = a.tenant_id AND x.id = p_appointment FOR UPDATE;
  IF ap.id IS NULL OR a.branch_id IS NOT NULL AND ap.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  -- Idempotent replay: the same key on the same appointment returns the deposit.
  SELECT x.id INTO v_id FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.id = v_id AND x.appointment_id = ap.id) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a deposit with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN (SELECT jsonb_build_object('deposit_id', x.id, 'receipt_id', x.receipt_id, 'number', r.number, 'amount', x.amount, 'change', 0, 'replayed', true)
              FROM public.booking_deposits x JOIN public.receipts r ON r.tenant_id = x.tenant_id AND r.id = x.receipt_id WHERE x.tenant_id = a.tenant_id AND x.id = v_id);
  END IF;
  IF ap.state NOT IN ('held','booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF ap.state = 'held' AND ap.hold_until <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: hold_expired' USING ERRCODE = '55000';
  END IF;
  IF ap.state = 'held' AND NOT public.tenant_capability('new_booking') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant does not take new bookings now' USING ERRCODE = '42501';
  END IF;
  -- T-120 ARCH-10 >>
  IF ap.state = 'held' AND ap.channel = 'online' THEN
    PERFORM public.real_patient_gate_assert(a.tenant_id);
  END IF;
  -- T-120 ARCH-10 <<
  IF EXISTS (SELECT 1 FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.appointment_id = ap.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: deposit_exists' USING ERRCODE = '55000';
  END IF;
  v_at := clock_timestamp();
  SELECT * INTO v FROM public.catalog_versions x WHERE x.tenant_id = a.tenant_id AND x.id = ap.catalog_version_id;
  SELECT * INTO s FROM public.deposit_setting(ap.branch_id, v_at);
  IF NOT s.enabled OR NOT v.booking_dp_enabled THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: deposit_off' USING ERRCODE = '55000';
  END IF;
  IF NOT public.kasir_method_enabled(p ->> 'method', v_at) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  END IF;
  v_amount := v.booking_dp_amount;
  IF p ? 'cash_tendered' AND (p ->> 'cash_tendered')::bigint < v_amount THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: cash_tendered' USING ERRCODE = '22023';
  END IF;
  v_pkp := public.tax_pkp_at(a.tenant_id, v_at, ap.branch_id);
  IF v_pkp AND v.tax_category IN ('taxable_service','taxable_goods') THEN
    PERFORM public.feature_gate_lock('vat_on_invoices');
    IF NOT public.feature_gate_open('vat_on_invoices') THEN
      RAISE EXCEPTION 'ERR_GATE_CLOSED: vat_on_invoices' USING ERRCODE = '42501';
    END IF;
  END IF;
  SELECT * INTO v_split FROM public.tax_vat_split(v_amount, v.tax_category, v_pkp);
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = ap.branch_id;
  v_patient := public.patient_canonical(a.tenant_id, ap.patient_id);
  IF ap.state = 'held' THEN
    UPDATE public.appointments SET state = 'booked', hold_until = NULL WHERE tenant_id = ap.tenant_id AND id = ap.id;
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (a.tenant_id, ap.branch_id, 'AppointmentBooked', 'appointment', ap.id, a.staff_id, a.role, jsonb_build_object('appointment_id', ap.id, 'branch_id', ap.branch_id,
            'patient_id', ap.patient_id, 'catalog_version_id', ap.catalog_version_id, 'performer_staff_id', ap.performer_staff_id, 'channel', ap.channel));
  END IF;
  v_number := public.kasir_next_number(a.tenant_id, b.id, 'KW');
  v_body := (SELECT t.legal_name FROM public.tenants t WHERE t.id = a.tenant_id) || E'\n' || b.name || coalesce(' · ' || b.address, '') || E'\n\nStruk ' || v_number
            || E'\n' || to_char((v_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI')
            || E'\n' || public.kasir_kw_header(a.tenant_id, v_patient, a.staff_id)
            || E'\n\nDP booking ' || v.name || '  Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\nJadwal ' || to_char((ap.starts_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI')
            || E'\n\nSubtotal Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || CASE WHEN v_split.vat > 0 THEN E'\nTermasuk PPN Rp' || replace(to_char(v_split.vat, 'FM999G999G999G999'), ',', '.') ELSE E'\nTanpa PPN' END
            || E'\n\nTotal dibayar Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n' || CASE p ->> 'method' WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN 'EDC' WHEN 'balance' THEN 'Saldo pasien' ELSE 'Transfer' END || ' Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.');
  BEGIN
    INSERT INTO public.receipts (tenant_id, branch_id, invoice_id, number, total, body, paper, is_simulated, command_key, issued_by, issued_as, issued_at)
    VALUES (a.tenant_id, b.id, NULL, v_number, v_amount, v_body, '80mm', false, p_key, a.staff_id, a.role, v_at)
    RETURNING id INTO v_receipt;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a receipt with this key exists' USING ERRCODE = '23505';
  END;
  INSERT INTO public.booking_deposits (tenant_id, branch_id, appointment_id, patient_id, catalog_version_id, receipt_id, method, amount, tax_category,
                                       is_pkp_at_receipt, vat_base, vat_amount, vat_recognised_amount, cutoff_hours, command_key, received_by, received_as, received_at)
  VALUES (a.tenant_id, b.id, ap.id, v_patient, v.id, v_receipt, p ->> 'method', v_amount, v.tax_category, v_pkp, v_split.base, v_split.vat, v_split.vat,
          s.cutoff_hours, p_key, a.staff_id, a.role, v_at)
  RETURNING id INTO v_id;
  INSERT INTO public.payments (tenant_id, branch_id, receipt_id, seq, invoice_id, patient_id, method, amount, cash_tendered, change_given, details,
                               environment, is_simulated, received_by, received_as, received_at)
  VALUES (a.tenant_id, b.id, v_receipt, 1, NULL, v_patient, p ->> 'method', v_amount, (p ->> 'cash_tendered')::bigint,
          CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount END, p -> 'details', 'production', false, a.staff_id, a.role, v_at)
  RETURNING id INTO v_pay;
  IF p ->> 'method' = 'balance' THEN -- P02: from the patient's balance, never below zero
    PERFORM public.balance_post(a.tenant_id, v_patient, b.id, 'use', -v_amount, jsonb_build_object('payment_id', v_pay), 'use:' || v_pay::text, a.staff_id, a.role);
  END IF;
  INSERT INTO public.payment_allocations (tenant_id, branch_id, payment_id, booking_deposit_id, amount, vat_portion, method, environment, is_simulated)
  VALUES (a.tenant_id, b.id, v_pay, v_id, v_amount, v_split.vat, p ->> 'method', 'production', false);
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (a.tenant_id, b.id, 'PaymentReceived', 'payment', v_pay, a.staff_id, a.role, jsonb_build_object('payment_id', v_pay, 'deposit_id', v_id)),
         (a.tenant_id, b.id, 'BookingDepositReceived', 'booking_deposit', v_id, a.staff_id, a.role, jsonb_build_object('deposit_id', v_id, 'appointment_id', ap.id, 'payment_id', v_pay));
  PERFORM public.audit_append('money_correction', 'booking_deposit', v_id, 'success', 'booking_deposit_received');
  RETURN jsonb_build_object('deposit_id', v_id, 'receipt_id', v_receipt, 'number', v_number, 'amount', v_amount,
                            'change', CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount ELSE 0 END, 'replayed', false);
END
$$;--> statement-breakpoint
-- deposit_refund_clinic (from 0235_report_definitions.sql): the way out follows the way in
CREATE OR REPLACE FUNCTION public.deposit_refund_clinic(p_key text, p_deposit uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  d public.booking_deposits;
  ap public.appointments;
BEGIN
  -- Roles: kasir_actor (owner, manager, FO/cashier, finance) and appointment_open below (no finance), narrowed by the
  -- clinic_cause check below to owner and manager (HYG-AUDIT-22 review M1, DEC-146).
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'reason' - 'details' - 'cause' <> '{}'::jsonb OR coalesce(p ->> 'cause', 'clinic') NOT IN ('clinic','doctor') OR coalesce(p ->> 'method', '') NOT IN ('cash','edc','transfer')
     OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500
     OR p ? 'details' AND (p ->> 'method' NOT IN ('edc','transfer') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'bank' - 'reference' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') x WHERE jsonb_typeof(x.value) <> 'string' OR length(x.value #>> '{}') NOT BETWEEN 1 AND 60))
     OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund' USING ERRCODE = '22023';
  END IF;
  -- HYG-AUDIT-22 review M1 (DEC-146, revisable): a clinic-caused cash refund is the owner's or a branch manager's (before: also
  -- FO/cashier), checked before any row is read.
  IF a.role NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: clinic_cause' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.id = p_deposit;
  IF d.id IS NULL OR a.branch_id IS NOT NULL AND d.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: deposit not found' USING ERRCODE = 'P0002';
  END IF;
  -- A replay of the same key is answered by the command layer (runCommand) before this runs; a second refund is a conflict.
  ap := public.appointment_open(d.appointment_id);
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.id = p_deposit FOR UPDATE;
  IF d.state <> 'held' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: deposit_decided' USING ERRCODE = '55000';
  END IF;
  -- P05 (rulebook 28): back the way it came. A DP paid from the balance goes back there (Batalkan oleh klinik moves it).
  IF d.method = 'balance' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paid_from_balance' USING ERRCODE = '55000';
  END IF;
  IF p ->> 'method' = 'cash' AND d.method <> 'cash' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_paid_in_cash' USING ERRCODE = '55000';
  END IF;
  IF p ->> 'method' = 'edc' AND d.method <> 'edc' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_paid_by_card' USING ERRCODE = '55000';
  END IF;
  IF ap.state IN ('booked','confirmed') THEN
    PERFORM public.appointment_release(ap);
    UPDATE public.appointments SET state = 'cancelled', cancel_cause = coalesce(p ->> 'cause', 'clinic'), state_reason = btrim(p ->> 'reason'), state_changed_at = clock_timestamp(), state_changed_by = a.staff_id
     WHERE tenant_id = ap.tenant_id AND id = ap.id;
    PERFORM public.appointment_changed(ap, 'AppointmentCancelled', 'appointment_cancelled_clinic', '{}'::jsonb);
  ELSIF ap.state <> 'cancelled' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  PERFORM public.deposit_decide(d, 'refunded', 'clinic_refund', a.staff_id, a.role, p ->> 'method', p -> 'details');
  PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'booking_deposit_refunded');
  PERFORM public.audit_append('money_correction', 'appointment', ap.id, 'success', 'clinic_cause'); -- review M1: the cause, on the appointment (state_reason above when it cancels here)
  RETURN jsonb_build_object('deposit_id', d.id, 'state', 'refunded');
END
$$;--> statement-breakpoint

-- ── An item that was not performed or handed over leaves a part-paid bill (rulebook 30) ─────────────────────────────────────────────────────────────
-- Why this line cannot be taken off; NULL: it can.
CREATE FUNCTION public.line_take_off_blocker(l public.invoice_lines, i public.invoices) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN i.state <> 'issued' THEN 'invoice_not_issued' WHEN i.patient_id IS NULL THEN 'invoice_without_patient' WHEN i.consultation THEN 'consultation_line'
              WHEN l.substitution_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id) THEN 'package_line'
              WHEN l.receivable_amount > 0 THEN 'line_on_receivable' WHEN public.discount_pending(l.tenant_id, l.id) THEN 'discount_pending'
              WHEN EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = i.tenant_id AND ap.type = 'invoice_void' AND ap.subject_id = i.id AND ap.state = 'pending') THEN 'void_pending'
              WHEN EXISTS (SELECT 1 FROM public.payment_charges c WHERE c.tenant_id = i.tenant_id AND c.invoice_id = i.id AND c.state = 'pending') THEN 'charge_pending'
              WHEN public.refund_reserved(l.tenant_id, l.id) > 0 THEN 'refund_pending'
              WHEN l.line_total - l.cancelled_amount - public.kasir_line_paid(l.tenant_id, l.id) <= 0 THEN 'line_paid'
              WHEN (SELECT x.units_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x) < 1 THEN 'delivered'
              WHEN i.visit_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = l.tenant_id AND e.visit_id = i.visit_id AND e.state <> 'finished'
                                                        AND public.execution_billed_by(e, l)) THEN 'treatment_running' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.line_take_off_blocker(public.invoice_lines, public.invoices) FROM PUBLIC;--> statement-breakpoint
-- p: { quantity, cause, reason, destination?, patient_agreed?, account? }. The unpaid part of these units is cancelled; what was paid on them goes to the patient's
-- balance, first covers the other items of this bill, and what is left stays there or, on request, is paid out after an approval.
CREATE FUNCTION public.invoice_line_take_off(p_key text, p_line uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  l public.invoice_lines;
  i public.invoices;
  t public.invoice_line_take_offs;
  r public.refunds;
  s record;
  v_block text;
  v_qty integer;
  v_cause text := p ->> 'cause';
  v_dest text := coalesce(p ->> 'destination', 'balance');
  v_reason text := btrim(coalesce(p ->> 'reason', ''));
  v_left numeric;
  v_group numeric;
  v_rem bigint;
  v_value bigint;
  v_unpaid bigint;
  v_cancel bigint;
  v_excess bigint;
  v_cover bigint := 0;
  v_rest bigint := 0;
  v_receipt jsonb;
  v_payout jsonb;
  v_id uuid := public.uuid_generate_v7();
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'quantity' - 'cause' - 'reason' - 'destination' - 'patient_agreed' - 'account' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'quantity') IS DISTINCT FROM 'number' OR (p ->> 'quantity') !~ '^[1-9]\d{0,3}$' OR coalesce(v_cause, '') NOT IN ('clinic','doctor','patient')
     OR v_dest NOT IN ('balance','cash') OR length(v_reason) NOT BETWEEN 3 AND 500 OR p ? 'patient_agreed' AND jsonb_typeof(p -> 'patient_agreed') <> 'boolean'
     OR p ? 'account' AND v_dest <> 'cash' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: take_off' USING ERRCODE = '22023';
  END IF;
  v_qty := (p ->> 'quantity')::integer;
  SELECT * INTO t FROM public.invoice_line_take_offs x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF t.id IS NOT NULL THEN
    IF t.invoice_line_id <> p_line OR t.quantity <> v_qty OR t.cause <> v_cause THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a take-off with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('take_off_id', t.id, 'cancelled', t.cancelled_amount, 'moved', t.moved_amount, 'covered', t.covered_amount, 'refund_id', t.refund_id, 'payout_id', t.payout_id);
  END IF;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.id = p_line;
  SELECT x.* INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = l.invoice_id;
  IF l.id IS NULL OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: line not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT x.* INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = l.invoice_id FOR UPDATE;
  PERFORM 1 FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.invoice_id = i.id ORDER BY x.id FOR UPDATE;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.id = p_line;
  v_block := public.line_take_off_blocker(l, i);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  END IF;
  v_left := public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false);
  v_group := (SELECT x.units_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x);
  IF v_qty > least(v_left, v_group) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: quantity_left' USING ERRCODE = '55000';
  END IF;
  -- The value of these units; the units that stay keep their value rounded down, so the line counts them whole.
  v_rem := l.line_total - l.cancelled_amount - l.moved_to_balance;
  v_value := CASE WHEN v_qty = v_left THEN v_rem ELSE greatest(0, v_rem - floor(l.line_total::numeric * (v_left - v_qty) / l.quantity)) END;
  v_unpaid := l.line_total - l.cancelled_amount - public.kasir_line_paid(l.tenant_id, l.id);
  v_cancel := least(v_value, v_unpaid);
  v_excess := v_value - v_cancel;
  IF v_cancel <= 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: line_paid' USING ERRCODE = '55000';
  END IF;
  UPDATE public.invoice_lines SET cancelled_amount = cancelled_amount + v_cancel WHERE tenant_id = l.tenant_id AND id = l.id RETURNING * INTO l;
  PERFORM public.line_dispensings_drop(l, i, v_group - (SELECT x.units_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x), 'take_off:' || v_id::text, a.staff_id, a.role);
  IF v_excess > 0 THEN
    r.id := public.uuid_generate_v7(); r.tenant_id := a.tenant_id; r.branch_id := i.branch_id; r.patient_id := public.patient_canonical(i.tenant_id, i.patient_id);
    r.invoice_id := i.id; r.invoice_line_id := l.id; r.amount := v_excess; r.destination := 'balance'; r.delivered := false; r.vat_reversed := 0; r.reason := v_reason;
    r.requested_by := a.staff_id; r.requested_as := a.role; r.requested_at := clock_timestamp(); r.command_key := 'take_off:' || v_id::text; r.cause := v_cause; r.kind := 'undelivered';
    r.patient_agreed := (p ->> 'patient_agreed')::boolean;
    SELECT * INTO s FROM public.refund_settle(r, a.staff_id, a.role, NULL);
    r.state := 'paid'; r.vat_reversed := s.o_vat; r.balance_entry_id := s.o_credit; r.paid_by := a.staff_id; r.paid_as := a.role; r.paid_at := clock_timestamp();
    INSERT INTO public.refunds SELECT (r).*;
    v_rest := v_excess - coalesce(s.o_deducted, 0);
    v_cover := least(v_rest, public.kasir_payable(i.tenant_id, i.id));
    IF v_cover > 0 THEN
      v_receipt := public.kasir_record_payment(i, 'take_off_pay:' || v_id::text, jsonb_build_array(jsonb_build_object('method', 'balance', 'amount', v_cover)), NULL, a.staff_id, a.role, clock_timestamp());
    END IF;
    v_rest := v_rest - v_cover;
  ELSIF l.line_total - l.cancelled_amount <= 0 THEN
    PERFORM public.promo_release(l.tenant_id, l.id, 'reserved', 'refunded_full');
  END IF;
  PERFORM public.promo_usage_sync(l.tenant_id, l.id);
  IF v_rest > 0 AND v_dest = 'balance' AND v_cause <> 'patient' AND (p ->> 'patient_agreed')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patient_agreed' USING ERRCODE = '22023';
  END IF;
  IF v_rest > 0 AND v_dest = 'cash' THEN
    v_payout := public.balance_payout_do(a.tenant_id, a.staff_id, a.role, i.branch_id, i.patient_id, 'take_off_out:' || v_id::text, v_rest, v_cause, v_reason, p -> 'account');
  END IF;
  INSERT INTO public.invoice_line_take_offs (id, tenant_id, branch_id, invoice_id, invoice_line_id, quantity, cancelled_amount, moved_amount, covered_amount, refund_id, payout_id, receipt_id,
                                             cause, reason, command_key, taken_by, taken_as)
  VALUES (v_id, a.tenant_id, i.branch_id, i.id, l.id, v_qty, v_cancel, v_excess, v_cover, CASE WHEN v_excess > 0 THEN r.id END, (v_payout ->> 'refund_id')::uuid, (v_receipt ->> 'receipt_id')::uuid,
          v_cause, v_reason, p_key, a.staff_id, a.role);
  PERFORM public.audit_append('money_correction', 'invoice_line', l.id, 'success', 'invoice_line_taken_off');
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
  RETURN jsonb_build_object('take_off_id', v_id, 'cancelled', v_cancel, 'moved', v_excess, 'covered', v_cover, 'refund_id', CASE WHEN v_excess > 0 THEN r.id END, 'payout_id', v_payout ->> 'refund_id');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.invoice_line_take_off(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.invoice_line_take_off(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- ── Pencairan saldo (rulebook 32): asked by one person, approved by another (SET-11), then paid out ─────────────────────────────────────────────────
CREATE FUNCTION public.balance_payout_do(p_tenant uuid, p_staff uuid, p_role text, p_branch uuid, p_patient uuid, p_key text, p_amount bigint, p_cause text, p_reason text, p_account jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_patient uuid := public.patient_canonical(p_tenant, p_patient);
  acc public.balance_accounts;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
BEGIN
  IF p_role = 'owner' THEN -- the owner approves; a second person asks
    RAISE EXCEPTION 'ERR_FORBIDDEN: owner_payout' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO acc FROM public.balance_accounts x WHERE x.tenant_id = p_tenant AND x.patient_id = v_patient FOR UPDATE;
  IF p_amount > coalesce(acc.balance, 0) - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.patient_id = v_patient AND r.kind = 'balance' AND r.state IN ('requested','approved')), 0) THEN
    RAISE EXCEPTION 'ERR_BALANCE_INSUFFICIENT: above_balance' USING ERRCODE = '55000';
  END IF;
  v_approval := public.approval_request('refund_exception', 'refund', v_id, p_reason, p_branch, p_amount);
  INSERT INTO public.refunds (id, tenant_id, branch_id, patient_id, amount, destination, state, delivered, reason, approval_id, requested_by, requested_as, command_key, cause, kind)
  VALUES (v_id, p_tenant, p_branch, v_patient, p_amount, 'cash', 'requested', false, p_reason, v_approval, p_staff, p_role, p_key, p_cause, 'balance');
  PERFORM public.refund_account_record(p_tenant, p_branch, v_id, p_account, p_staff, p_role);
  PERFORM public.audit_append('money_correction', 'refund', v_id, 'success', 'balance_payout_requested');
  RETURN jsonb_build_object('refund_id', v_id, 'state', 'requested', 'approval_id', v_approval);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.balance_payout_do(uuid, uuid, text, uuid, uuid, text, bigint, text, text, jsonb) FROM PUBLIC;--> statement-breakpoint
-- p: { amount, cause, reason, account? }
CREATE FUNCTION public.balance_payout_request(p_key text, p_patient uuid, p_branch uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  r public.refunds;
  v_branch uuid := coalesce(a.branch_id, p_branch);
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'amount' - 'cause' - 'reason' - 'account' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,11}$' OR coalesce(p ->> 'cause', '') NOT IN ('clinic','doctor','patient')
     OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: payout' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF r.id IS NOT NULL THEN
    IF r.kind IS DISTINCT FROM 'balance' OR r.patient_id <> public.patient_canonical(a.tenant_id, p_patient) OR r.amount <> (p ->> 'amount')::bigint THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a refund with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('refund_id', r.id, 'state', r.state, 'approval_id', r.approval_id);
  END IF;
  IF a.branch_id IS NOT NULL AND p_branch IS NOT NULL AND p_branch <> a.branch_id OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: another branch' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients pt WHERE pt.tenant_id = a.tenant_id AND pt.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN public.balance_payout_do(a.tenant_id, a.staff_id, a.role, v_branch, p_patient, p_key, (p ->> 'amount')::bigint, p ->> 'cause', btrim(p ->> 'reason'), p -> 'account');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.balance_payout_request(text, uuid, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.balance_payout_request(text, uuid, uuid, jsonb) TO clinic_app;--> statement-breakpoint
-- An approved refund or payout nobody has paid yet is taken back; a waiting one is withdrawn in Persetujuan.
CREATE FUNCTION public.refund_withdraw(p_refund uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  r public.refunds;
BEGIN
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_refund FOR UPDATE;
  IF r.id IS NULL OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: refund not found' USING ERRCODE = 'P0002';
  END IF;
  IF r.state = 'failed' AND r.failure_code = 'withdrawn' THEN
    RETURN jsonb_build_object('refund_id', r.id, 'state', r.state);
  END IF;
  IF r.state <> 'approved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund %', r.state USING ERRCODE = '55000';
  END IF;
  UPDATE public.refunds SET state = 'failed', failure_code = 'withdrawn' WHERE tenant_id = r.tenant_id AND id = r.id;
  PERFORM public.audit_append('money_correction', 'refund', r.id, 'success', 'refund_withdrawn');
  RETURN jsonb_build_object('refund_id', r.id, 'state', 'failed');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.refund_withdraw(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.refund_withdraw(uuid) TO clinic_app;--> statement-breakpoint
-- One refund for its page: how much leaves as money and how much of it may be cash, the account (whole number only for who transfers), the fee that is taken off.
CREATE FUNCTION public.refund_get(p_refund uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  r public.refunds;
  g record;
  f public.consultation_fees;
  v_open boolean;
BEGIN
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_refund;
  IF r.id IS NULL OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: refund not found' USING ERRCODE = 'P0002';
  END IF;
  v_open := r.state IN ('requested','approved') AND r.destination = 'cash' AND r.cause IS NOT NULL;
  IF v_open THEN
    SELECT * INTO g FROM public.refund_legs(r.tenant_id, r.patient_id, r.invoice_line_id, r.amount, r.cause);
    IF r.invoice_line_id IS NOT NULL AND r.cause = 'patient' THEN
      f := public.consultation_recharge_due(r.tenant_id, r.invoice_line_id, r.amount);
    END IF;
    g.money := greatest(0, least(g.money, r.amount - least(coalesce(f.fee_amount, 0), r.amount)));
    g.cash := least(g.cash, g.money);
  ELSE
    SELECT -b.amount AS money, r.paid_cash AS cash INTO g FROM public.balance_entries b WHERE b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id;
  END IF;
  RETURN jsonb_build_object('id', r.id, 'branch_id', r.branch_id, 'patient', public.kasir_patient_json(r.tenant_id, r.patient_id, a.role = 'auditor'),
    'invoice_id', r.invoice_id, 'invoice', (SELECT i.number FROM public.invoices i WHERE i.tenant_id = r.tenant_id AND i.id = r.invoice_id),
    'item', (SELECT cv.name FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id WHERE l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id),
    'amount', r.amount, 'destination', r.destination, 'state', r.state, 'cause', r.cause, 'kind', r.kind, 'returned_quantity', r.returned_quantity, 'goods_left', r.goods_left,
    'reason', CASE WHEN a.role = 'auditor' THEN NULL ELSE r.reason END, 'approval_id', r.approval_id, 'requested_at', r.requested_at, 'paid_at', r.paid_at, 'failure_code', r.failure_code,
    'paid_method', r.paid_method, 'money', g.money, 'cash', g.cash, 'fee', CASE WHEN v_open THEN least(coalesce(f.fee_amount, 0), r.amount) END,
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = r.tenant_id AND b.id = r.branch_id),
    'account', (SELECT jsonb_build_object('bank', c.bank, 'last4', c.last4) || CASE WHEN a.role IN ('owner','manager','finance') THEN jsonb_build_object('holder', c.holder, 'number', c.number) ELSE '{}'::jsonb END
                  FROM public.refund_accounts c WHERE c.tenant_id = r.tenant_id AND c.refund_id = r.id AND a.role <> 'auditor'));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.refund_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.refund_get(uuid) TO clinic_app;--> statement-breakpoint
-- What of a patient's balance may be paid out, how much of it in cash, and the requests that are still open.
CREATE FUNCTION public.balance_payout_options(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  v_patient uuid := public.patient_canonical(a.tenant_id, p_patient);
  v_balance bigint;
  v_open bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.patients pt WHERE pt.tenant_id = a.tenant_id AND pt.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_balance := coalesce((SELECT x.balance FROM public.balance_accounts x WHERE x.tenant_id = a.tenant_id AND x.patient_id = v_patient), 0);
  v_open := coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = a.tenant_id AND r.patient_id = v_patient AND r.kind = 'balance' AND r.state IN ('requested','approved')), 0);
  RETURN jsonb_build_object('patient', public.kasir_patient_json(a.tenant_id, v_patient, a.role = 'auditor'), 'role', a.role, 'balance', v_balance, 'waiting', v_open,
    'room', greatest(0, v_balance - v_open), 'cash', (SELECT least(o.cash, v_balance) FROM public.balance_origin(a.tenant_id, v_patient) o),
    'requests', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'amount', r.amount, 'state', r.state, 'requested_at', r.requested_at) ORDER BY r.requested_at DESC)
                            FROM public.refunds r WHERE r.tenant_id = a.tenant_id AND r.patient_id = v_patient AND r.kind = 'balance' AND r.state IN ('requested','approved')
                             AND (a.branch_id IS NULL OR r.branch_id = a.branch_id)), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.balance_payout_options(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.balance_payout_options(uuid) TO clinic_app;
