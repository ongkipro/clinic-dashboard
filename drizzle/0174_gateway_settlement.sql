-- Wave 19 lane w19-settlement (R3, money; HYG-AUDIT-37 (a), PR-24, PR-25, PR-26; spec 11 :133 GatewaySettlementReceived; SET-14 MDR
-- ditanggung klinik, spec 19 :306; DEC-150 manual QRIS).
--
-- Kliring gateway (gateway_clearing) is debited by every EDC, QRIS, manual-QRIS, VA and payment-link receipt (ledger_tender, 0123) but
-- nothing ever credited it: ledger_rule_gateway_settlement (0123, G-SETTLE) had no intake. This adds the finance-only "Setoran QRIS/EDC":
--
-- (1) gateway_settlements: one row per payout the bank shows from the acquirer, per branch and per method: settled_on (the bank date),
--     gross (the receipts this payout clears from Kliring gateway), received (what landed in the bank), fee = gross − received (the MDR, a
--     generated column; the clinic bears it, SET-14), the bank / acquirer reference. Integer rupiah. Insert-only (append-only and
--     no-truncate triggers like the T-104 facts), RLS read = the sub-ledger readers (owner, finance, auditor). A wrong row is never edited:
--     a correction is a manual journal (ledger_manual_post) — no reversal command is built (YAGNI until a pilot needs one).
-- (2) gateway_settlement_record(key, p): finance only (subledger_actor: the actor lock first; a branch of another tenant is not found),
--     the tenant capability as the VAT facts, keyed (the same key with the same content replays its row, another content is
--     ERR_IDEMPOTENCY_CONFLICT). Refuses: received ≤ 0 or > gross (fee < 0; the posting rule also refuses fee ≥ gross), a future date, a
--     method that never clears through the gateway, a bank reference already
--     recorded in the tenant (any method, any branch), and gross above the open clearing of
--     (branch, method) as of settled_on — receipts up to that day minus EDC DP refunds up to that day minus every earlier settlement, the
--     same terms the sub-ledger uses (serialised per tenant). Emits GatewaySettlementReceived {settlement_id} (ids only) and audits.
-- (3) ledger_post_event (latest body 0171) gains GatewaySettlementReceived → ledger_rule_gateway_settlement (0123, unchanged): Dr Bank
--     (received) + Dr Beban biaya merchant (fee) / Cr Kliring gateway (gross), branch dimension, business date settled_on, keyed
--     gateway_settlement:<id>. The ledger.posting consumer subscribes to the type.
-- (4) subledger_movements (latest body 0141) gains two terms so Kewajiban and the roll-forward clear too: gateway_clearing
--     'gateway_settlement' −gross (dim = method) and cash_bank 'gateway_settlement' +received (dim = bank). Nothing else changes.

CREATE TABLE "gateway_settlements" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"method" text NOT NULL,
	"settled_on" date NOT NULL,
	"gross" bigint NOT NULL,
	"received" bigint NOT NULL,
	"fee" bigint GENERATED ALWAYS AS ("gross" - "received") STORED NOT NULL,
	"reference" text NOT NULL,
	"command_key" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_as" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "gateway_settlements_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "gateway_settlements_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "gateway_settlements_check" CHECK ("gateway_settlements"."method" in ('edc','qris','qris_manual','va','payment_link')
      and "gateway_settlements"."gross" between 1 and 1000000000000 and "gateway_settlements"."received" between 1 and "gateway_settlements"."gross"
      and length(btrim("gateway_settlements"."reference")) between 3 and 80 and "gateway_settlements"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and "gateway_settlements"."recorded_as" = 'finance')
);
--> statement-breakpoint
ALTER TABLE "gateway_settlements" ADD CONSTRAINT "gateway_settlements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_settlements" ADD CONSTRAINT "gateway_settlements_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_settlements" ADD CONSTRAINT "gateway_settlements_recorded_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "gateway_settlements_reference_key" ON "gateway_settlements" USING btree ("tenant_id",upper(btrim("reference")));--> statement-breakpoint
CREATE INDEX "gateway_settlements_branch_idx" ON "gateway_settlements" USING btree ("tenant_id","branch_id","method");--> statement-breakpoint

CREATE TRIGGER gateway_settlements_append_only BEFORE UPDATE OR DELETE ON public.gateway_settlements FOR EACH ROW EXECUTE FUNCTION public.subledger_append_only();--> statement-breakpoint
ALTER TABLE public.gateway_settlements ENABLE ALWAYS TRIGGER gateway_settlements_append_only;--> statement-breakpoint
CREATE TRIGGER gateway_settlements_no_truncate BEFORE TRUNCATE ON public.gateway_settlements FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.gateway_settlements ENABLE ALWAYS TRIGGER gateway_settlements_no_truncate;--> statement-breakpoint
ALTER TABLE public.gateway_settlements ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY gateway_settlements_read ON public.gateway_settlements FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.subledger_readable(tenant_id));--> statement-breakpoint
GRANT SELECT ON public.gateway_settlements TO clinic_app;--> statement-breakpoint
CREATE POLICY gateway_settlements_operator_read ON public.gateway_settlements FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.gateway_settlements', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.gateway_settlements TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.gateway_settlements', 'tenant-ledger', 'accounting', '{owner,finance,auditor}', 'gateway_settlement_record (src/modules/accounting/subledgers)', 'the branch whose gateway receipts the payout clears');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.gateway_settlements', 'money_total');--> statement-breakpoint

-- Setoran QRIS/EDC. p: {branch_id, method, settled_on, gross, received, reference}.
CREATE FUNCTION public.gateway_settlement_record(p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['finance'], NULL);
  v_branch uuid;
  v_method text := p ->> 'method';
  v_ref text := btrim(coalesce(p ->> 'reference', ''));
  v_date date;
  v_gross bigint;
  v_received bigint;
  v_id uuid;
  v_same boolean;
  v_open bigint;
BEGIN
  IF NOT public.tenant_capability('configuration') AND NOT public.tenant_capability('cashier') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: settlements are not available now' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$'
     OR p - 'branch_id' - 'method' - 'settled_on' - 'gross' - 'received' - 'reference' <> '{}'::jsonb
     OR coalesce(v_method, '') NOT IN ('edc','qris','qris_manual','va','payment_link')
     OR jsonb_typeof(p -> 'gross') IS DISTINCT FROM 'number' OR (p ->> 'gross') !~ '^[0-9]{1,13}$'
     OR jsonb_typeof(p -> 'received') IS DISTINCT FROM 'number' OR (p ->> 'received') !~ '^[0-9]{1,13}$'
     OR coalesce(p ->> 'settled_on', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     OR length(v_ref) NOT BETWEEN 3 AND 80 OR coalesce(p ->> 'branch_id', '') !~ '^[0-9a-fA-F-]{36}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: settlement' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_branch := (p ->> 'branch_id')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END;
  -- a branch of another tenant is the same not-found as a missing one (TEN-1)
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  v_gross := (p ->> 'gross')::bigint;
  v_received := (p ->> 'received')::bigint;
  BEGIN
    v_date := (p ->> 'settled_on')::date;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END;
  -- replay: the same key with the same content returns its row; another content is a conflict
  SELECT x.id, (x.branch_id, x.method, x.settled_on, x.gross, x.received, x.reference) IS NOT DISTINCT FROM (v_branch, v_method, v_date, v_gross, v_received, v_ref)
    INTO v_id, v_same FROM public.gateway_settlements x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    IF NOT v_same THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a settlement with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN v_id;
  END IF;
  IF v_gross < 1 OR v_gross > 1000000000000 OR v_received < 1 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: amount' USING ERRCODE = '22023';
  END IF;
  IF v_received > v_gross THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: received_above_gross' USING ERRCODE = '22023';
  END IF;
  IF v_date > public.safety_today(a.tenant_id, v_branch) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('gateway_settlements:' || a.tenant_id::text, 0));
  IF EXISTS (SELECT 1 FROM public.gateway_settlements x WHERE x.tenant_id = a.tenant_id AND upper(btrim(x.reference)) = upper(v_ref)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: duplicate_reference' USING ERRCODE = '22023';
  END IF;
  -- the open clearing of (branch, method) as of the settlement day: the sub-ledger's own gateway_clearing terms
  v_open := coalesce((SELECT sum(y.amount) FROM public.payments y WHERE y.tenant_id = a.tenant_id AND y.branch_id = v_branch AND y.method = v_method
                        AND NOT y.is_simulated AND public.tax_local_date(a.tenant_id, y.received_at, y.branch_id) <= v_date), 0)
          - coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.branch_id = v_branch AND d.state = 'refunded'
                        AND d.refund_method = v_method AND public.tax_local_date(a.tenant_id, d.decided_at, d.branch_id) <= v_date), 0)
          - coalesce((SELECT sum(x.gross) FROM public.gateway_settlements x WHERE x.tenant_id = a.tenant_id AND x.branch_id = v_branch AND x.method = v_method), 0);
  IF v_gross > v_open THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: above_open_clearing' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.gateway_settlements (tenant_id, branch_id, method, settled_on, gross, received, reference, command_key, recorded_by, recorded_as)
  VALUES (a.tenant_id, v_branch, v_method, v_date, v_gross, v_received, v_ref, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v_branch, 'GatewaySettlementReceived', 'gateway_settlement', v_id, jsonb_build_object('settlement_id', v_id));
  PERFORM public.audit_append('money_correction', 'gateway_settlement', v_id, 'success', 'gateway_settlement_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.gateway_settlement_record(text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.gateway_settlement_record(text, jsonb) TO clinic_app;--> statement-breakpoint

-- (3) The posting entry point, re-created from 0171 with one added branch (GatewaySettlementReceived); every other line unchanged.
CREATE OR REPLACE FUNCTION public.ledger_post_event(p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
    ELSE NULL END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_post_event(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ledger_post_event(uuid) TO clinic_app;--> statement-breakpoint

-- The ledger.posting consumer is subscribed by event type (as 0150 / 0171): add GatewaySettlementReceived.
UPDATE public.event_consumers
   SET event_types = (SELECT array_agg(DISTINCT x) FROM unnest(event_types || ARRAY['GatewaySettlementReceived']) AS x)
 WHERE name = 'ledger.posting';--> statement-breakpoint

-- (4) The sub-ledger movements, re-created from 0141 with the two gateway_settlement terms added (above the paid-not-delivered block).
CREATE OR REPLACE FUNCTION public.subledger_movements(p_tenant uuid)
RETURNS TABLE (ledger text, term text, day date, at timestamptz, branch_id uuid, dim text, amount bigint, source_kind text, source_id uuid,
               object_kind text, object_id uuid, incomplete boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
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
              ELSE least(x.rec - x.rev, (x.rec * b.amount) / x.line_total) END AS vat_rev
    FROM public.balance_entries b
    LEFT JOIN LATERAL (
      SELECT o.line_id, o.line_total,
             coalesce((SELECT sum(a.vat_portion) FROM alloc a WHERE a.invoice_line_id = o.line_id AND a.created_at <= b.created_at), 0) AS rec,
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
        JOIN own o ON o.invoice_id = i.id AND o.package_id IS NULL AND o.substitution_id IS NULL
       WHERE e.tenant_id = p_tenant AND e.id = b.source_id
         AND (o.plan_item_id = e.plan_item_id OR o.plan_item_id IS NULL AND o.item_id = public.package_plan_service(e.tenant_id, e.plan_item_id))
       ORDER BY (o.plan_item_id IS NOT NULL) DESC, o.created_at, o.line_id LIMIT 1) x ON true
   WHERE b.tenant_id = p_tenant AND b.kind = 'from_interrupted_treatment'),
-- VAT movements of every canonical object (the VAT ledger and the liabilities' VAT components)
vatm AS (
  SELECT CASE WHEN a.booking_deposit_id IS NOT NULL THEN 'dp_vat' ELSE 'payment_vat' END AS term, a.created_at AS at, a.branch_id, a.vat_portion AS amount,
         'payment_allocation'::text AS sk, a.id AS sid,
         CASE WHEN a.booking_deposit_id IS NOT NULL THEN 'deposit' WHEN o.package_line THEN 'package' ELSE 'line' END AS ok,
         coalesce(a.booking_deposit_id, CASE WHEN o.package_line THEN o.package_id ELSE o.line_id END) AS oid, NULL::uuid AS src
    FROM alloc a LEFT JOIN own o ON o.line_id = a.invoice_line_id WHERE a.vat_portion > 0
  UNION ALL
  SELECT 'dp_reversal', d.decided_at, d.branch_id, -d.vat_amount, 'booking_deposit', d.id, 'deposit', d.id, NULL
    FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.state IN ('moved_to_balance','refunded') AND d.vat_amount > 0
  UNION ALL
  SELECT CASE WHEN r.delivered THEN 'refund_reversal_delivered' ELSE 'refund_reversal' END, r.paid_at, r.branch_id, -r.vat_reversed, 'refund', r.id, 'line', r.invoice_line_id, NULL
    FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND r.vat_reversed > 0
  UNION ALL
  SELECT 'interrupted', x.created_at, x.branch_id, -x.vat_rev, 'balance_entry', x.entry_id, 'line', x.line_id, NULL
    FROM intr x WHERE x.created_at < (SELECT at FROM cut) AND x.vat_rev > 0
  UNION ALL
  SELECT e.cause, e.effective_at, e.branch_id, e.delta, 'vat_event', e.id, e.object_kind, e.object_id, e.source_id FROM ev e
  UNION ALL
  SELECT 'cutover_residue', o.cutover_at, o.branch_id, o.amount, 'vat_cutover_opening', o.id, o.object_kind, o.object_id, NULL
    FROM public.vat_cutover_openings o WHERE o.tenant_id = p_tenant),
-- which liability a VAT object's movement belongs to: an ordinary line → paid-not-delivered; the package object and a difference line of a
-- package → package liability; a session's VAT is delivered VAT (out of any liability); a deposit is carried net already (vat_base)
vobj AS (
  SELECT v.*, CASE WHEN v.ok IN ('deposit','session') OR v.term = 'refund_reversal_delivered' THEN NULL
                   WHEN v.ok = 'package' THEN 'package_liability'
                   WHEN (SELECT o.package_id FROM own o WHERE o.line_id = v.oid) IS NOT NULL THEN 'package_liability'
                   ELSE 'paid_not_delivered' END AS liab,
         CASE WHEN v.ok = 'package' THEN v.oid WHEN v.ok = 'session' THEN (SELECT s.package_id FROM public.package_sessions s WHERE s.tenant_id = p_tenant AND s.id = v.oid)
              WHEN v.ok = 'line' THEN (SELECT o.package_id FROM own o WHERE o.line_id = v.oid) END AS pkg,
         v.at < (SELECT at FROM cut) AND v.sk <> 'vat_cutover_opening' AND EXISTS (SELECT 1 FROM res r WHERE r.object_kind = v.ok AND r.object_id = v.oid) AS inc
    FROM vatm v),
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
pkg_gross AS (
  SELECT o.package_id, 'settlement'::text AS term, a.created_at AS at, a.amount AS amount, 'payment_allocation'::text AS sk, a.id AS sid
    FROM alloc a JOIN own o ON o.line_id = a.invoice_line_id WHERE o.package_id IS NOT NULL
  UNION ALL
  SELECT s.package_id, 'redemption', s.redeemed_at,
         -(s.allocated_value
           + coalesce((SELECT sum(a.amount) FROM alloc a JOIN own o ON o.line_id = a.invoice_line_id WHERE o.diff_session = s.id AND a.created_at <= s.redeemed_at), 0)
           - coalesce((SELECT sum(r.amount) FROM public.refunds r JOIN own o ON o.line_id = r.invoice_line_id
                        WHERE r.tenant_id = p_tenant AND o.diff_session = s.id AND r.state = 'paid' AND r.paid_at <= s.redeemed_at), 0)
           -- the difference line's VAT position leaves with the delivery (its VAT movements stay subtracted in the VAT component)
           - coalesce((SELECT sum(v.amount) FROM vobj v JOIN own o ON o.line_id = v.oid WHERE v.ok = 'line' AND o.diff_session = s.id AND v.at <= s.redeemed_at), 0)),
         'package_session', s.id
    FROM public.package_sessions s JOIN pkl p ON p.id = s.package_id WHERE s.tenant_id = p_tenant AND s.state = 'redeemed'
  UNION ALL
  SELECT u.package_id, 'substitution', u.decided_at, u.difference, 'package_substitution', u.id
    FROM public.package_substitutions u JOIN pkl p ON p.id = u.package_id WHERE u.tenant_id = p_tenant AND u.state = 'approved' AND u.difference < 0
  UNION ALL
  SELECT o.package_id, 'refund', r.paid_at, -r.amount, 'refund', r.id
    FROM public.refunds r JOIN own o ON o.line_id = r.invoice_line_id
   WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND NOT r.delivered AND o.package_id IS NOT NULL
  UNION ALL
  SELECT p.id, 'close', p.closed_at,
         -coalesce((SELECT sum(b.amount) FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.source_kind = 'package' AND b.source_id = p.id
                     AND b.kind IN ('from_expiry','from_cancel')), 0),
         'package', p.id
    FROM pkl p WHERE p.closed_at IS NOT NULL),
-- the delivered ordinary line of a counted single treatment (the commission performer's line rule, 0102)
exe AS (
  SELECT e.id, e.branch_id, e.finished_at, t.qty, l.line_id, l.line_total, l.vat_amount, l.quantity
    FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
    CROSS JOIN LATERAL (
      SELECT o.* FROM own o JOIN public.invoices i ON i.tenant_id = p_tenant AND i.id = o.invoice_id
       WHERE i.visit_id = e.visit_id AND i.state = 'issued' AND o.substitution_id IS NULL AND o.package_id IS NULL AND NOT i.consultation
         AND (o.plan_item_id = e.plan_item_id OR o.plan_item_id IS NULL AND o.item_id = public.package_plan_service(e.tenant_id, e.plan_item_id)
                                                 AND NOT public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id))
       ORDER BY (o.plan_item_id IS NOT NULL) DESC, o.created_at, o.line_id LIMIT 1) l
   WHERE e.tenant_id = p_tenant AND e.state = 'finished' AND e.counted AND NOT public.package_execution_covered(e.tenant_id, e.id)),
-- a handed product: its counter line, or the visit's line of that catalog item
disp AS (
  SELECT d.id, d.branch_id, d.handed_at, d.quantity, l.line_id, l.line_total, l.vat_amount, l.quantity AS line_qty
    FROM public.dispensings d
    LEFT JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
    CROSS JOIN LATERAL (
      SELECT o.* FROM own o LEFT JOIN public.invoices i ON i.tenant_id = p_tenant AND i.id = o.invoice_id
       WHERE o.line_id = d.invoice_line_id
          OR d.invoice_line_id IS NULL AND i.visit_id = d.visit_id AND i.state = 'issued' AND o.item_id = si.catalog_item_id
             AND o.plan_item_id IS NULL AND o.substitution_id IS NULL AND o.package_id IS NULL
       ORDER BY (o.line_id = d.invoice_line_id) DESC, o.created_at, o.line_id LIMIT 1) l
   WHERE d.tenant_id = p_tenant AND d.state = 'handed'),
-- every row (ledger, term, day, at, branch_id, dim, amount, source_kind, source_id, object_kind, object_id, incomplete)
m (ledger, term, day, at, branch_id, dim, amount, source_kind, source_id, object_kind, object_id, incomplete) AS (
-- ── cash / bank (dim: cash, petty_cash, bank) and gateway clearing (dim: the method) ──
SELECT CASE WHEN y.method IN ('cash','transfer') THEN 'cash_bank' ELSE 'gateway_clearing' END, 'receipt',
       public.tax_local_date(p_tenant, y.received_at, y.branch_id), y.received_at, y.branch_id,
       CASE y.method WHEN 'cash' THEN 'cash' WHEN 'transfer' THEN 'bank' ELSE y.method END, y.amount, 'payment', y.id, NULL::text, NULL::uuid, false
  FROM public.payments y WHERE y.tenant_id = p_tenant AND NOT y.is_simulated AND y.method <> 'balance'
UNION ALL
SELECT CASE WHEN d.refund_method = 'edc' THEN 'gateway_clearing' ELSE 'cash_bank' END, 'refund_dp', public.tax_local_date(p_tenant, d.decided_at, d.branch_id),
       d.decided_at, d.branch_id, CASE d.refund_method WHEN 'cash' THEN 'cash' WHEN 'transfer' THEN 'bank' ELSE d.refund_method END, -d.amount,
       'booking_deposit', d.id, NULL, NULL, false
  FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.state = 'refunded'
UNION ALL
SELECT 'cash_bank', 'refund', public.tax_local_date(p_tenant, r.paid_at, r.branch_id), r.paid_at, r.branch_id,
       CASE r.paid_method WHEN 'cash' THEN 'cash' ELSE 'bank' END, b.amount, 'refund', r.id, NULL, NULL, false
  FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id
 WHERE r.tenant_id = p_tenant AND r.state = 'paid'
UNION ALL
SELECT 'cash_bank', 'commission_paid', public.tax_local_date(p_tenant, pb.paid_at, NULL), pb.paid_at, NULL,
       CASE pb.paid_method WHEN 'cash' THEN 'cash' ELSE 'bank' END, -sum(l.net_payable)::bigint, 'payout_batch', pb.id, NULL, NULL, false
  FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
 WHERE pb.tenant_id = p_tenant AND pb.state = 'paid' GROUP BY pb.id, pb.paid_at, pb.paid_method HAVING sum(l.net_payable) > 0
UNION ALL
SELECT 'cash_bank', 'expense', x.business_date, x.recorded_at, x.branch_id, CASE x.funding WHEN 'bank' THEN 'bank' ELSE x.funding END, -x.amount, 'expense', x.id, NULL, NULL, false
  FROM public.expenses x WHERE x.tenant_id = p_tenant AND x.funding IN ('petty_cash','cash','bank')
UNION ALL
SELECT 'cash_bank', 'expense_reversed', public.tax_local_date(p_tenant, x.reversed_at, x.branch_id), x.reversed_at, x.branch_id,
       CASE x.funding WHEN 'bank' THEN 'bank' ELSE x.funding END, x.amount, 'expense', x.id, NULL, NULL, false
  FROM public.expenses x WHERE x.tenant_id = p_tenant AND x.funding IN ('petty_cash','cash','bank') AND x.reversed_at IS NOT NULL
UNION ALL
SELECT 'cash_bank', 'supplier_payment', x.paid_on::date, x.recorded_at, x.branch_id, CASE x.method WHEN 'cash' THEN 'cash' ELSE 'bank' END, -x.amount,
       'supplier_payment', x.id, NULL, NULL, false
  FROM public.supplier_payments x WHERE x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'supplier_payment_reversed', public.tax_local_date(p_tenant, x.reversed_at, x.branch_id), x.reversed_at, x.branch_id,
       CASE x.method WHEN 'cash' THEN 'cash' ELSE 'bank' END, x.amount, 'supplier_payment', x.id, NULL, NULL, false
  FROM public.supplier_payments x WHERE x.tenant_id = p_tenant AND x.reversed_at IS NOT NULL
-- 0174 (HYG-AUDIT-37): a Setoran QRIS/EDC clears its gross from Kliring gateway (dim = method) and puts what was received in the bank
UNION ALL
SELECT 'gateway_clearing', 'gateway_settlement', g.settled_on, g.recorded_at, g.branch_id, g.method, -g.gross, 'gateway_settlement', g.id, NULL, NULL, false
  FROM public.gateway_settlements g WHERE g.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'gateway_settlement', g.settled_on, g.recorded_at, g.branch_id, 'bank', g.received, 'gateway_settlement', g.id, NULL, NULL, false
  FROM public.gateway_settlements g WHERE g.tenant_id = p_tenant
-- ── paid-not-delivered (ordinary lines): money in gross, delivery at the contractual net (line total − its VAT, frozen at issue; plan r5
-- §2.1), and the VAT component of the line objects (vobj) ──
UNION ALL
SELECT 'paid_not_delivered', 'settlement', public.tax_local_date(p_tenant, a.created_at, a.branch_id), a.created_at, a.branch_id, NULL, a.amount, 'payment_allocation', a.id, 'line', o.line_id, false
  FROM alloc a JOIN own o ON o.line_id = a.invoice_line_id WHERE o.package_id IS NULL
UNION ALL
SELECT 'paid_not_delivered', 'dp_applied', public.tax_local_date(p_tenant, d.decided_at, d.branch_id), d.decided_at, d.branch_id, NULL, d.amount, 'booking_deposit', d.id, 'line', d.applied_line_id, false
  FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.state = 'applied'
UNION ALL
SELECT 'paid_not_delivered', 'receivable_convert', public.tax_local_date(p_tenant, rv.created_at, rv.branch_id), rv.created_at, rv.branch_id, NULL, rl.amount, 'receivable', rv.id, 'line', rl.invoice_line_id, false
  FROM public.receivables rv JOIN public.receivable_lines rl ON rl.tenant_id = rv.tenant_id AND rl.receivable_id = rv.id WHERE rv.tenant_id = p_tenant
UNION ALL
SELECT 'paid_not_delivered', 'performance', public.tax_local_date(p_tenant, x.finished_at, x.branch_id), x.finished_at, x.branch_id, NULL, -(((x.line_total - x.vat_amount) * x.qty) / x.quantity), 'treatment_execution', x.id, 'line', x.line_id, false
  FROM exe x
UNION ALL
SELECT 'paid_not_delivered', 'performance', public.tax_local_date(p_tenant, x.handed_at, x.branch_id), x.handed_at, x.branch_id, NULL, -floor(((x.line_total - x.vat_amount) * x.quantity) / x.line_qty)::bigint, 'dispensing', x.id, 'line', x.line_id, false
  FROM disp x
UNION ALL
SELECT 'paid_not_delivered', 'performance', public.tax_local_date(p_tenant, CASE WHEN f.state = 'recharged' THEN f.recharged_at ELSE f.decided_at END, f.branch_id),
       CASE WHEN f.state = 'recharged' THEN f.recharged_at ELSE f.decided_at END, f.branch_id, NULL, -(o.line_total - o.vat_amount), 'consultation_fee', f.id, 'line', o.line_id, false
  FROM public.consultation_fees f JOIN own o ON o.line_id = f.fee_line_id WHERE f.tenant_id = p_tenant AND f.state IN ('charged','recharged')
UNION ALL
SELECT 'paid_not_delivered', 'refund', public.tax_local_date(p_tenant, r.paid_at, r.branch_id), r.paid_at, r.branch_id, NULL, -r.amount, 'refund', r.id, 'line', r.invoice_line_id, false
  FROM public.refunds r JOIN own o ON o.line_id = r.invoice_line_id
 WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND NOT r.delivered AND o.package_id IS NULL
UNION ALL
SELECT 'paid_not_delivered', 'interrupted', public.tax_local_date(p_tenant, x.created_at, x.branch_id), x.created_at, x.branch_id, NULL, -x.amount, 'balance_entry', x.entry_id, 'line', x.line_id, false
  FROM intr x
-- the VAT component of both net liabilities: every VAT-object movement, with the opposite sign, in its owning liability
UNION ALL
SELECT v.liab, 'vat_' || v.term, public.tax_local_date(p_tenant, v.at, v.branch_id), v.at, v.branch_id, NULL, -v.amount, v.sk, v.sid,
       CASE WHEN v.liab = 'package_liability' THEN 'package' ELSE v.ok END, CASE WHEN v.liab = 'package_liability' THEN v.pkg ELSE v.oid END, v.inc
  FROM vobj v WHERE v.liab IS NOT NULL
-- ── receivables (gross) ──
UNION ALL
SELECT 'receivables', 'created', public.tax_local_date(p_tenant, rv.created_at, rv.branch_id), rv.created_at, rv.branch_id, NULL, rv.amount, 'receivable', rv.id, 'receivable', rv.id, false
  FROM public.receivables rv WHERE rv.tenant_id = p_tenant
UNION ALL
SELECT 'receivables', 'collected', public.tax_local_date(p_tenant, c.received_at, c.branch_id), c.received_at, c.branch_id, NULL, -c.amount, 'receivable_collection', c.id, 'receivable', c.receivable_id, false
  FROM public.receivable_collections c WHERE c.tenant_id = p_tenant
UNION ALL
SELECT 'receivables', 'written_off', public.tax_local_date(p_tenant, w.created_at, w.branch_id), w.created_at, w.branch_id, NULL, -w.amount, 'write_off', w.id, 'receivable', w.receivable_id, false
  FROM public.write_offs w WHERE w.tenant_id = p_tenant
-- ── patient balance (gross): credits at their own branch; ordinary debits FIFO against live credits (D-B2);
-- opening_reversal debits matched directly to their original opening credit branch (r3 P1 #3) ──
UNION ALL
SELECT 'patient_balance', b.kind, public.tax_local_date(p_tenant, b.created_at, b.branch_id), b.created_at, b.branch_id, NULL, b.amount,
       'balance_entry', b.id, 'balance_account', b.account_id, false
  FROM be_all_cr b
UNION ALL
SELECT 'patient_balance', f.kind, public.tax_local_date(p_tenant, f.created_at, f.origin_branch), f.created_at, f.origin_branch, f.credit_id::text, -f.amt,
       'balance_entry', f.debit_id, 'balance_account', f.account_id, false
  FROM fifo f WHERE f.amt > 0
UNION ALL
SELECT 'patient_balance', b.kind, public.tax_local_date(p_tenant, b.created_at, b.branch_id), b.created_at, b.branch_id, NULL, b.amount,
       'balance_entry', b.id, 'balance_account', b.account_id, false
  FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.kind = 'opening_reversal'

-- ── package liability (gross money; its VAT component above) and inter-branch clearing ──
UNION ALL
SELECT 'package_liability', x.term, public.tax_local_date(p_tenant, x.at, p.sold_branch_id), x.at, p.sold_branch_id, NULL, x.amount, x.sk, x.sid, 'package', p.id, false
  FROM pkg_gross x JOIN pkl p ON p.id = x.package_id
UNION ALL
-- inter-branch: the liability value a redemption takes moves from the selling branch to the executing branch — its money term at the
-- redemption, and each attribution of package-object VAT to that session (S1b at the redemption, S5b later) at its own time
SELECT 'inter_branch', 'redemption', public.tax_local_date(p_tenant, x.at, b.br), x.at, b.br, NULL, b.sign * x.amount, x.sk, x.sid, 'package', p.id, false
  FROM (SELECT g.sid AS session_id, g.at, -g.amount AS amount, 'package_session'::text AS sk, g.sid FROM pkg_gross g WHERE g.term = 'redemption'
        UNION ALL
        SELECT v.src, v.at, v.amount, v.sk, v.sid FROM vobj v WHERE v.ok = 'package' AND v.term = 'session_attribution') x
  JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = x.session_id JOIN pkl p ON p.id = s.package_id
  CROSS JOIN LATERAL (VALUES (p.sold_branch_id, 1), (s.redeemed_branch_id, -1)) b(br, sign)
 WHERE s.redeemed_branch_id <> p.sold_branch_id
-- ── booking DP (net) ──
UNION ALL
SELECT 'booking_dp', 'received', public.tax_local_date(p_tenant, d.received_at, d.branch_id), d.received_at, d.branch_id, NULL, d.vat_base, 'booking_deposit', d.id, 'deposit', d.id, false
  FROM public.booking_deposits d WHERE d.tenant_id = p_tenant
UNION ALL
SELECT 'booking_dp', CASE d.state WHEN 'moved_to_balance' THEN 'moved' ELSE d.state END, public.tax_local_date(p_tenant, d.decided_at, d.branch_id), d.decided_at,
       d.branch_id, NULL, -d.vat_base, 'booking_deposit', d.id, 'deposit', d.id, false
  FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.state <> 'held'
-- ── commission payable (per recipient, dim = staff id) ──
UNION ALL
SELECT 'commission_payable', 'accrued', public.tax_local_date(p_tenant, e.accrued_at, e.branch_id), e.accrued_at, e.branch_id, e.staff_id::text, e.amount,
       'commission_entitlement', e.id, 'staff', e.staff_id, false
  FROM public.commission_entitlements e WHERE e.tenant_id = p_tenant AND e.amount <> 0
UNION ALL
SELECT 'commission_payable', 'adjusted', public.tax_local_date(p_tenant, x.adjusted_at, x.branch_id), x.adjusted_at, x.branch_id, x.staff_id::text, x.amount,
       'commission_adjustment', x.id, 'staff', x.staff_id, false
  FROM public.commission_adjustments x WHERE x.tenant_id = p_tenant
UNION ALL
SELECT 'commission_payable', 'paid', public.tax_local_date(p_tenant, pb.paid_at, NULL), pb.paid_at, NULL, l.staff_id::text, -l.net_payable,
       'payout_batch', pb.id, 'staff', l.staff_id, false
  FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
 WHERE pb.tenant_id = p_tenant AND pb.state = 'paid' AND l.net_payable > 0

-- ── VAT payable: the signed position of the canonical objects, plus the finance facts (D-A1) ──
UNION ALL
SELECT 'vat', v.term, public.tax_local_date(p_tenant, v.at, v.branch_id), v.at, v.branch_id, NULL, v.amount, v.sk, v.sid, v.ok, v.oid, v.inc FROM vobj v
UNION ALL
SELECT 'vat', 'input_credited', c.effective_on, c.recorded_at, NULL, c.tax_period, -c.amount, 'vat_input_credit', c.id, NULL, NULL, false
  FROM public.vat_input_credits c WHERE c.tenant_id = p_tenant
UNION ALL
SELECT 'vat', 'paid', p.paid_on, p.recorded_at, NULL, p.tax_period, -p.amount, 'vat_payment', p.id, NULL, NULL, false
  FROM public.vat_payments p WHERE p.tenant_id = p_tenant
-- ── opening-data import adjustments (T-128, PR-85, DATA-58, DEC-133) ──
UNION ALL
SELECT 'package_liability', 'opening_import', f.effective_date, f.created_at, f.branch_id, NULL, f.amount_idr,
       'import_opening_fact', f.id, 'package', f.entity_id, false
  FROM public.import_opening_facts f WHERE f.tenant_id = p_tenant AND f.fact_kind = 'package'
UNION ALL
SELECT 'package_liability', 'opening_import_reversed', f.effective_date, f.reversed_at, f.branch_id, NULL, -f.amount_idr,
       'import_opening_fact', f.id, 'package', f.entity_id, false
  FROM public.import_opening_facts f WHERE f.tenant_id = p_tenant AND f.fact_kind = 'package' AND f.reversed_at IS NOT NULL
UNION ALL
SELECT 'receivables', 'opening_import_reversed', public.tax_local_date(p_tenant, rv.created_at, rv.branch_id), rv.created_at, rv.branch_id, NULL, -rv.amount,
       'receivable', rv.id, 'receivable', rv.id, false
  FROM public.receivables rv WHERE rv.tenant_id = p_tenant AND rv.is_opening AND rv.state = 'opening_reversed'
)
SELECT m.* FROM m WHERE m.amount <> 0
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.subledger_movements(uuid) FROM PUBLIC;
