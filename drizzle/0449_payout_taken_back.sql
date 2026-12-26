-- 0449_payout_taken_back: u-close-money (MW-1). Expand-only; R3 money, REVIEW_REQUIRED.
-- Finance takes back a QRIS, EDC or paylater payout that was typed wrong. The first row stays; gateway_settlement_reversals is a linked record with the
-- reason, gateway_settlements_now is the payouts that count, and the open clearing, the desk, the month check and the method correction read that.
-- Both rows stand on the bank day of the payout, so the day nets to zero in the books and in the sub-ledger. Refused when the month in which the payout was
-- booked is locked: what was locked is never moved. The same bank reference may be recorded again afterwards (reference_no counts the attempts).
CREATE TABLE "gateway_settlement_reversals" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"settlement_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"command_key" text NOT NULL,
	"reversed_by" uuid NOT NULL,
	"reversed_as" text NOT NULL,
	"reversed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "gateway_settlement_reversals_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "gateway_settlement_reversals_settlement_key" UNIQUE("tenant_id","settlement_id"),
	CONSTRAINT "gateway_settlement_reversals_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "gateway_settlement_reversals_check" CHECK (length(btrim("gateway_settlement_reversals"."reason")) between 3 and 300 and "gateway_settlement_reversals"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "gateway_settlement_reversals"."reversed_as" = 'finance')
);--> statement-breakpoint
ALTER TABLE "gateway_settlements" ADD CONSTRAINT "gateway_settlements_branch_id_key" UNIQUE("tenant_id","branch_id","id");--> statement-breakpoint
ALTER TABLE "gateway_settlement_reversals" ADD CONSTRAINT "gateway_settlement_reversals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_settlement_reversals" ADD CONSTRAINT "gateway_settlement_reversals_settlement_fk" FOREIGN KEY ("tenant_id","branch_id","settlement_id") REFERENCES "public"."gateway_settlements"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_settlement_reversals" ADD CONSTRAINT "gateway_settlement_reversals_reversed_by_fk" FOREIGN KEY ("tenant_id","reversed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE TRIGGER gateway_settlement_reversals_append_only BEFORE UPDATE OR DELETE ON public.gateway_settlement_reversals FOR EACH ROW EXECUTE FUNCTION public.subledger_append_only();--> statement-breakpoint
ALTER TABLE public.gateway_settlement_reversals ENABLE ALWAYS TRIGGER gateway_settlement_reversals_append_only;--> statement-breakpoint
CREATE TRIGGER gateway_settlement_reversals_no_truncate BEFORE TRUNCATE ON public.gateway_settlement_reversals FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.gateway_settlement_reversals ENABLE ALWAYS TRIGGER gateway_settlement_reversals_no_truncate;--> statement-breakpoint
ALTER TABLE public.gateway_settlement_reversals ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY gateway_settlement_reversals_read ON public.gateway_settlement_reversals FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.subledger_readable(tenant_id));--> statement-breakpoint
CREATE POLICY gateway_settlement_reversals_operator_read ON public.gateway_settlement_reversals FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.gateway_settlement_reversals', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.gateway_settlement_reversals TO clinic_app;--> statement-breakpoint
GRANT SELECT (id, tenant_id, branch_id, settlement_id, command_key, reversed_by, reversed_as, reversed_at) ON public.gateway_settlement_reversals TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.gateway_settlement_reversals', 'tenant-ledger', 'accounting', '{owner,finance,auditor}', 'gateway_settlement_reverse (src/modules/accounting/subledgers)', 'the branch of the payout taken back');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.gateway_settlement_reversals', 'money_total');--> statement-breakpoint
UPDATE public.event_consumers SET event_types = (SELECT array_agg(DISTINCT x) FROM unnest(event_types || ARRAY['GatewaySettlementReversed']) AS x) WHERE name = 'ledger.posting';--> statement-breakpoint
-- one live row per bank reference, as before; a reference whose rows were all taken back is free for the next attempt
ALTER TABLE "gateway_settlements" ADD COLUMN "reference_no" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
DROP INDEX "gateway_settlements_reference_key";--> statement-breakpoint
CREATE UNIQUE INDEX "gateway_settlements_reference_key" ON "gateway_settlements" USING btree ("tenant_id",upper(btrim("reference")),"reference_no");--> statement-breakpoint
CREATE VIEW public.gateway_settlements_now WITH (security_invoker = true) AS
  SELECT g.* FROM public.gateway_settlements g
   WHERE NOT EXISTS (SELECT 1 FROM public.gateway_settlement_reversals x WHERE x.tenant_id = g.tenant_id AND x.settlement_id = g.id);--> statement-breakpoint
REVOKE ALL ON public.gateway_settlements_now FROM PUBLIC, clinic_app, clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics)
SELECT 'public.gateway_settlements_now', policy_kind, owning_module, reader_roles, 'none (view)', branch_semantics FROM public.scope_map WHERE table_name = 'public.gateway_settlements';--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.gateway_settlements_now', 'never');--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.gateway_settlement_record(p_key text, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
     OR coalesce(v_method, '') NOT IN ('edc','qris','qris_manual','va','payment_link','paylater')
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
  IF EXISTS (SELECT 1 FROM public.gateway_settlements_now x WHERE x.tenant_id = a.tenant_id AND upper(btrim(x.reference)) = upper(v_ref)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: duplicate_reference' USING ERRCODE = '22023';
  END IF;
  -- the open clearing of (branch, method) as of the settlement day: the sub-ledger's own gateway_clearing terms
  v_open := coalesce((SELECT sum(y.amount) FROM public.payments_now y WHERE y.tenant_id = a.tenant_id AND y.branch_id = v_branch AND y.method = v_method
                        AND NOT y.is_simulated AND public.tax_local_date(a.tenant_id, y.received_at, y.branch_id) <= v_date), 0)
          - coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.branch_id = v_branch AND d.state = 'refunded'
                        AND d.refund_method = v_method AND public.tax_local_date(a.tenant_id, d.decided_at, d.branch_id) <= v_date), 0)
          + CASE WHEN v_method = 'paylater' THEN coalesce((SELECT sum(z.amount) FROM (SELECT r.branch_id, r.paid_at, b.amount FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id WHERE r.tenant_id = a.tenant_id AND r.state = 'paid' AND r.paid_method = 'paylater') z WHERE z.branch_id = v_branch AND public.tax_local_date(a.tenant_id, z.paid_at, z.branch_id) <= v_date), 0) ELSE 0 END -- q-market-4: the entry is negative
          - coalesce((SELECT sum(x.gross) FROM public.gateway_settlements_now x WHERE x.tenant_id = a.tenant_id AND x.branch_id = v_branch AND x.method = v_method), 0);
  -- and what is open now: money that went back after that day is not paid out any more
  v_open := least(v_open, coalesce((SELECT sum(y.amount) FROM public.payments_now y WHERE y.tenant_id = a.tenant_id AND y.branch_id = v_branch AND y.method = v_method
                        AND NOT y.is_simulated), 0)
          - coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.branch_id = v_branch AND d.state = 'refunded'
                        AND d.refund_method = v_method), 0)
          + CASE WHEN v_method = 'paylater' THEN coalesce((SELECT sum(z.amount) FROM (SELECT r.branch_id, r.paid_at, b.amount FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id WHERE r.tenant_id = a.tenant_id AND r.state = 'paid' AND r.paid_method = 'paylater') z WHERE z.branch_id = v_branch), 0) ELSE 0 END
          - coalesce((SELECT sum(x.gross) FROM public.gateway_settlements_now x WHERE x.tenant_id = a.tenant_id AND x.branch_id = v_branch AND x.method = v_method), 0));
  IF v_gross > v_open THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: above_open_clearing' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.gateway_settlements (tenant_id, branch_id, method, settled_on, gross, received, reference, command_key, recorded_by, recorded_as, reference_no)
  VALUES (a.tenant_id, v_branch, v_method, v_date, v_gross, v_received, v_ref, p_key, a.staff_id, a.role,
          (SELECT count(*) + 1 FROM public.gateway_settlements x WHERE x.tenant_id = a.tenant_id AND upper(btrim(x.reference)) = upper(v_ref))) RETURNING id INTO v_id;
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v_branch, 'GatewaySettlementReceived', 'gateway_settlement', v_id, jsonb_build_object('settlement_id', v_id));
  PERFORM public.audit_append('money_correction', 'gateway_settlement', v_id, 'success', 'gateway_settlement_recorded');
  RETURN v_id;
END
$function$;--> statement-breakpoint
-- the month in which the payout was booked is locked (a late payout of a locked month was booked in the next open one)
CREATE FUNCTION public.gateway_settlement_locked(p_tenant uuid, p_settlement uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.journal_entries e JOIN public.ledger_periods l ON l.tenant_id = e.tenant_id AND l.period = e.period
                  WHERE e.tenant_id = p_tenant AND e.posting_key = 'gateway_settlement:' || p_settlement)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.gateway_settlement_locked(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.gateway_settlement_desk(p_from date, p_to date, p_branch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.subledger_actor(ARRAY['owner','finance','auditor'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', g.id, 'branch_id', g.branch_id, 'method', g.method, 'day', g.settled_on, 'gross', g.gross, 'received', g.received, 'fee', g.fee, 'reference', g.reference, 'reversed_at', x.reversed_at, 'reverse_reason', x.reason, 'reversed_by', st.display_name,
                                                              'locked', x.id IS NULL AND public.gateway_settlement_locked(g.tenant_id, g.id))
                        ORDER BY g.settled_on DESC, g.recorded_at DESC, g.id DESC) FROM public.gateway_settlements g
                       LEFT JOIN public.gateway_settlement_reversals x ON x.tenant_id = g.tenant_id AND x.settlement_id = g.id LEFT JOIN public.staff st ON st.tenant_id = x.tenant_id AND st.id = x.reversed_by
                       WHERE g.tenant_id = a.tenant_id AND (p_branch IS NULL OR g.branch_id = p_branch) AND g.settled_on BETWEEN p_from AND p_to), '[]'::jsonb),
    -- q-market-3, 4: what was paid in the period by card instalment and per paylater provider, to compare with the statement
    'split', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', q.branch_id, 'method', q.method, 'label', q.label, 'count', q.n, 'amount', q.amount) ORDER BY q.method, q.label, q.branch_id)
                         FROM (SELECT y.branch_id, y.method, CASE y.method WHEN 'edc' THEN y.details ->> 'instalment_months' ELSE y.details ->> 'provider' END AS label, count(*)::int AS n, sum(y.amount)::bigint AS amount
                                 FROM public.payments_now y WHERE y.tenant_id = a.tenant_id AND (p_branch IS NULL OR y.branch_id = p_branch) AND NOT y.is_simulated
                                  AND (y.method = 'paylater' OR y.method = 'edc' AND y.details ? 'instalment_months')
                                  AND public.tax_local_date(a.tenant_id, y.received_at, y.branch_id) BETWEEN p_from AND p_to GROUP BY 1, 2, 3) q), '[]'::jsonb),
    'open', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', o.branch_id, 'method', o.method, 'amount', o.amount) ORDER BY b.name, o.method) FROM (
        SELECT z.branch_id, z.method, sum(z.amount)::bigint AS amount FROM (
          SELECT y.branch_id, y.method, y.amount FROM public.payments_now y WHERE y.tenant_id = a.tenant_id AND NOT y.is_simulated AND y.method IN ('edc','qris','qris_manual','va','payment_link','paylater')
          UNION ALL SELECT d.branch_id, d.refund_method, -d.amount FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.state = 'refunded' AND d.refund_method = 'edc'
          UNION ALL SELECT z.branch_id, 'paylater', z.amount FROM (SELECT r.branch_id, r.paid_at, b.amount FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id WHERE r.tenant_id = a.tenant_id AND r.state = 'paid' AND r.paid_method = 'paylater') z
          UNION ALL SELECT g.branch_id, g.method, -g.gross FROM public.gateway_settlements_now g WHERE g.tenant_id = a.tenant_id) z
         WHERE p_branch IS NULL OR z.branch_id = p_branch GROUP BY z.branch_id, z.method HAVING sum(z.amount) > 0) o JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = o.branch_id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE FUNCTION public.gateway_settlement_reverse(p_key text, p_settlement uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['finance'], NULL);
  g public.gateway_settlements;
  x public.gateway_settlement_reversals;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_id uuid;
BEGIN
  IF NOT public.tenant_capability('configuration') AND NOT public.tenant_capability('cashier') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: settlements are not available now' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_settlement IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: settlement' USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  -- the lock of ledger_period_lock first (the month stays as this reads it), then the lock of gateway_settlement_record (the open clearing)
  PERFORM pg_advisory_xact_lock(hashtextextended('ledger_period:' || a.tenant_id::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('gateway_settlements:' || a.tenant_id::text, 0));
  SELECT * INTO x FROM public.gateway_settlement_reversals y WHERE y.tenant_id = a.tenant_id AND y.command_key = p_key;
  IF x.id IS NOT NULL THEN
    IF (x.settlement_id, x.reason) IS DISTINCT FROM (p_settlement, v_reason) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a reversal with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN x.id;
  END IF;
  SELECT * INTO g FROM public.gateway_settlements y WHERE y.tenant_id = a.tenant_id AND y.id = p_settlement;
  IF g.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: settlement not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.gateway_settlement_reversals y WHERE y.tenant_id = a.tenant_id AND y.settlement_id = g.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: settlement_reversed' USING ERRCODE = '55000';
  END IF;
  IF public.gateway_settlement_locked(a.tenant_id, g.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: settlement_month_locked' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.gateway_settlement_reversals (tenant_id, branch_id, settlement_id, reason, command_key, reversed_by, reversed_as)
  VALUES (a.tenant_id, g.branch_id, g.id, v_reason, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (g.branch_id, 'GatewaySettlementReversed', 'gateway_settlement', g.id, jsonb_build_object('settlement_id', g.id));
  PERFORM public.audit_append('money_correction', 'gateway_settlement', g.id, 'success', 'gateway_settlement_reversed');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.gateway_settlement_reverse(text, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.gateway_settlement_reverse(text, uuid, text) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.ledger_rule_gateway_settlement_reversed(p_tenant uuid, p_settlement uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g public.gateway_settlements;
BEGIN
  SELECT y.* INTO g FROM public.gateway_settlements y JOIN public.gateway_settlement_reversals x ON x.tenant_id = y.tenant_id AND x.settlement_id = y.id
   WHERE y.tenant_id = p_tenant AND y.id = p_settlement;
  IF g.id IS NULL THEN
    RETURN NULL;
  END IF;
  -- the payout itself first, from its fact, whichever event is consumed first
  PERFORM public.ledger_rule_gateway_settlement(p_tenant, g.id, g.branch_id, g.settled_on, g.gross, g.fee, NULL);
  RETURN public.ledger_mirror(p_tenant, (SELECT e.id FROM public.journal_entries e WHERE e.tenant_id = p_tenant AND e.posting_key = 'gateway_settlement:' || g.id),
    'gateway_settlement_reversed:' || g.id, 'GatewaySettlementReversed', 'gateway_settlement', g.id, p_event, g.settled_on, 'Setoran QRIS/EDC dibatalkan');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_gateway_settlement_reversed(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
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
    WHEN 'PaymentMethodCorrected' THEN public.ledger_rule_method_corrected(e.tenant_id, (p ->> 'correction_id')::uuid, e.id) -- 0356
    WHEN 'TreatmentFinished' THEN public.ledger_rule_treatment_finished(e.tenant_id, (p ->> 'execution_id')::uuid, e.id)
    WHEN 'SessionRedeemed' THEN public.ledger_rule_session_redeemed(e.tenant_id, (p ->> 'session_id')::uuid, e.id)
    WHEN 'ConsultationFeeCharged' THEN public.ledger_rule_consultation_charged(e.tenant_id, (p ->> 'invoice_line_id')::uuid, e.id)
    WHEN 'MedicationDispensed' THEN public.ledger_rule_product_handed(e.tenant_id, (p ->> 'dispensing_id')::uuid, e.id) -- P03
    WHEN 'MedicineCompounded' THEN public.ledger_rule_stock(e.tenant_id, 'compounding', (p ->> 'compounding_id')::uuid, 'consume', e.id) -- 0253 (P17)
    WHEN 'StockSampled' THEN public.ledger_rule_stock(e.tenant_id, 'stock_sample', (p ->> 'sample_id')::uuid, 'waste', e.id) -- P03 (0233)
    WHEN 'StockTakenOut' THEN public.ledger_rule_stock(e.tenant_id, 'stock_out', (p ->> 'out_id')::uuid, 'waste', e.id) -- g-goods
    WHEN 'ProductHandedOver' THEN public.ledger_rule_product_handed(e.tenant_id, (p ->> 'dispensing_id')::uuid, e.id)
    WHEN 'BalanceToppedUp' THEN public.ledger_rule_balance_topped_up(e.tenant_id, (p ->> 'entry_id')::uuid, e.id)
    WHEN 'BalanceMoved' THEN public.ledger_rule_balance_moved(e.tenant_id, (p ->> 'entry_id')::uuid, e.id)
    WHEN 'CommissionTaxCorrected' THEN public.ledger_rule_commission_tax(e.tenant_id, (p ->> 'correction_id')::uuid, e.id) -- 0349 (T1b)
    WHEN 'BalanceVatMoved' THEN public.ledger_rule_balance_vat(e.tenant_id, (p ->> 'move_id')::uuid, e.id) -- 0339 (T8)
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
    WHEN 'ApprovalDecided' THEN CASE WHEN p ->> 'approval_type' IN ('cash_shift_variance','petty_cash_variance') THEN -- P13
      CASE WHEN p ->> 'outcome' = 'approved' THEN public.ledger_rule_cash_difference(e.tenant_id, p ->> 'subject_kind', (p ->> 'subject_id')::uuid, e.id) END
      WHEN p ->> 'approval_type' = 'manual_discount' AND p ->> 'subject_kind' = 'invoice_line' THEN
      public.ledger_wake_visit(e.tenant_id, (SELECT i.visit_id FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                              WHERE l.tenant_id = e.tenant_id AND l.id = (p ->> 'subject_id')::uuid)) END
    WHEN 'OpeningImportApplied' THEN public.ledger_rule_opening_import(e.tenant_id, (p ->> 'fact_id')::uuid, e.id)
    WHEN 'OpeningImportReversed' THEN public.ledger_rule_opening_import_reversed(e.tenant_id, (p ->> 'fact_id')::uuid, e.id)
    -- 0174 (HYG-AUDIT-37): Setoran QRIS/EDC, Dr bank (received) + merchant fee expense (fee) / Cr gateway clearing (gross).
    WHEN 'GatewaySettlementReceived' THEN (SELECT public.ledger_rule_gateway_settlement(e.tenant_id, g.id, g.branch_id, g.settled_on, g.gross, g.fee, e.id)
                                             FROM public.gateway_settlements g WHERE g.tenant_id = e.tenant_id AND g.id = (p ->> 'settlement_id')::uuid)
    WHEN 'GatewaySettlementReversed' THEN public.ledger_rule_gateway_settlement_reversed(e.tenant_id, (p ->> 'settlement_id')::uuid, e.id) -- u-close-money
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
    WHEN 'CashMoved' THEN public.ledger_rule_cash_move(e.tenant_id, (p ->> 'move_id')::uuid, e.id) -- P13
    WHEN 'StaffDebtDecided' THEN public.ledger_rule_staff_debt(e.tenant_id, (p ->> 'decision_id')::uuid, e.id) -- P11
    ELSE NULL END;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_event_day(p_tenant uuid, p_event uuid)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE e.type
    WHEN 'GatewaySettlementReceived' THEN (SELECT x.settled_on FROM public.gateway_settlements x WHERE x.tenant_id = e.tenant_id AND x.id = (e.payload ->> 'settlement_id')::uuid)
    WHEN 'GatewaySettlementReversed' THEN (SELECT x.settled_on FROM public.gateway_settlements x WHERE x.tenant_id = e.tenant_id AND x.id = (e.payload ->> 'settlement_id')::uuid)
    WHEN 'ExpenseRecorded' THEN (SELECT x.business_date FROM public.expenses x WHERE x.tenant_id = e.tenant_id AND x.id = (e.payload ->> 'expense_id')::uuid)
    WHEN 'CashMoved' THEN (SELECT x.moved_on FROM public.cash_moves x WHERE x.tenant_id = e.tenant_id AND x.id = (e.payload ->> 'move_id')::uuid)
    WHEN 'VatInputCredited' THEN (SELECT x.effective_on FROM public.vat_input_credits x WHERE x.tenant_id = e.tenant_id AND x.id = (e.payload ->> 'credit_id')::uuid)
    WHEN 'SupplierCreditRefunded' THEN (SELECT x.received_on FROM public.supplier_credit_refunds x WHERE x.tenant_id = e.tenant_id AND x.id = (e.payload ->> 'refund_id')::uuid)
    WHEN 'StaffDebtDecided' THEN (SELECT min(x.received_on) FROM public.staff_debt_entries x WHERE x.tenant_id = e.tenant_id AND x.decision_id = (e.payload ->> 'decision_id')::uuid)
    WHEN 'InvoiceIssued' THEN public.ledger_visit_day(e.tenant_id, (SELECT i.visit_id FROM public.invoices i WHERE i.tenant_id = e.tenant_id AND i.id = (e.payload ->> 'invoice_id')::uuid))
    WHEN 'ApprovalDecided' THEN CASE e.payload ->> 'approval_type'
      WHEN 'cash_shift_variance' THEN (SELECT public.tax_local_date(s.tenant_id, s.closed_at, s.branch_id) FROM public.cash_shift_counts c JOIN public.cash_shifts s ON s.tenant_id = c.tenant_id AND s.id = c.shift_id
                                        WHERE c.tenant_id = e.tenant_id AND c.id = (e.payload ->> 'subject_id')::uuid AND e.payload ->> 'outcome' = 'approved')
      WHEN 'petty_cash_variance' THEN (SELECT public.tax_local_date(c.tenant_id, c.counted_at, c.branch_id) FROM public.petty_cash_counts c WHERE c.tenant_id = e.tenant_id AND c.id = (e.payload ->> 'subject_id')::uuid AND e.payload ->> 'outcome' = 'approved')
      WHEN 'manual_discount' THEN public.ledger_visit_day(e.tenant_id, (SELECT i.visit_id FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                                                         WHERE l.tenant_id = e.tenant_id AND l.id = (e.payload ->> 'subject_id')::uuid)) END
    END FROM public.domain_events e WHERE e.tenant_id = p_tenant AND e.id = p_event
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_close_check(p_period text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance']);
  v_from date; v_end date; v_cut timestamptz;
  v_desk jsonb; v_batches jsonb; v_bank jsonb; v_hand jsonb;
  v_receipts jsonb := '[]'::jsonb;
  b record; o jsonb;
BEGIN
  IF coalesce(p_period, '') !~ '^2[0-9]{3}-(0[1-9]|1[0-2])$' OR p_period >= to_char(public.tax_local_date(a.tenant_id, clock_timestamp(), NULL), 'YYYY-MM') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  v_from := to_date(p_period || '-01', 'YYYY-MM-DD');
  v_end := (v_from + interval '1 month - 1 day')::date;
  v_cut := (public.commission_period(a.tenant_id, p_period)).period_end;
  v_desk := public.gateway_settlement_desk(v_from, v_end, NULL) -> 'open';
  v_batches := public.commission_batches_list();
  v_bank := public.bank_compare(p_period);
  v_hand := public.ledger_handover_exceptions(v_from, v_end, NULL);
  FOR b IN SELECT x.id, x.name FROM public.branches x WHERE x.tenant_id = a.tenant_id ORDER BY x.name, x.id LOOP
    o := public.payable_overview(b.id) -> 'uninvoiced';
    v_receipts := v_receipts || coalesce((
      SELECT jsonb_build_array(jsonb_build_object('branch_id', b.id, 'branch', b.name, 'count', count(*), 'amount', sum((u ->> 'grni')::bigint), 'listed', jsonb_array_length(o)))
        FROM jsonb_array_elements(o) u WHERE public.tax_local_date(a.tenant_id, (u ->> 'received_at')::timestamptz, b.id) <= v_end HAVING count(*) > 0), '[]'::jsonb);
  END LOOP;
  RETURN jsonb_build_object('role', a.role, 'period', p_period, 'status', public.ledger_status_json(a.tenant_id), 'blockers', to_jsonb(public.ledger_close_blockers()),
    'before_start', coalesce(p_period < to_char(public.ledger_starts_on(a.tenant_id), 'YYYY-MM'), false),
    'locked', (SELECT jsonb_build_object('at', x.locked_at, 'by', st.display_name) FROM public.ledger_periods x LEFT JOIN public.staff st ON st.tenant_id = x.tenant_id AND st.id = x.locked_by
                WHERE x.tenant_id = a.tenant_id AND x.period = p_period),
    'waiting', public.ledger_waiting(a.tenant_id, v_end),
    -- an imported opening balance stops every lock until it is posted, whatever its day (0141)
    'import_waiting', EXISTS (SELECT 1 FROM public.domain_events de LEFT JOIN public.event_receipts er ON er.tenant_id = de.tenant_id AND er.event_id = de.id AND er.consumer = 'ledger.posting'
                               WHERE de.tenant_id = a.tenant_id AND de.type IN ('OpeningImportApplied','OpeningImportReversed') AND (er.id IS NULL OR er.done_at IS NULL)),
    'shifts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'branch', br.name, 'cashier', st.display_name, 'state', s.state, 'day', public.tax_local_date(s.tenant_id, s.opened_at, s.branch_id)) ORDER BY s.opened_at, s.id)
                 FROM public.ledger_unsettled_shifts(a.tenant_id, v_end) s JOIN public.branches br ON br.tenant_id = s.tenant_id AND br.id = s.branch_id
                 JOIN public.staff st ON st.tenant_id = s.tenant_id AND st.id = s.cashier_id), '[]'::jsonb),
    'petty', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', c.branch_id, 'branch', br.name, 'day', public.tax_local_date(c.tenant_id, c.counted_at, c.branch_id)) ORDER BY br.name, c.id)
                 FROM public.petty_cash_counts c JOIN public.branches br ON br.tenant_id = c.tenant_id AND br.id = c.branch_id
                WHERE c.tenant_id = a.tenant_id AND c.state = 'pending' AND public.tax_local_date(c.tenant_id, c.counted_at, c.branch_id) <= v_end), '[]'::jsonb),
    -- a payout pays the oldest payments first, so what the month still waits for is its payments less every payout recorded until today
    'payouts', coalesce((SELECT jsonb_agg(jsonb_build_object('branch', br.name, 'method', q.method, 'amount', least(q.month, q.listed), 'listed', q.listed) ORDER BY br.name, q.method) FROM (
        SELECT (d ->> 'branch_id')::uuid AS branch_id, d ->> 'method' AS method, (d ->> 'amount')::bigint AS listed,
               coalesce((SELECT sum(y.amount) FROM public.payments_now y WHERE y.tenant_id = a.tenant_id AND NOT y.is_simulated AND y.branch_id = (d ->> 'branch_id')::uuid AND y.method = d ->> 'method'
                           AND public.tax_local_date(y.tenant_id, y.received_at, y.branch_id) <= v_end), 0)
             - coalesce((SELECT sum(z.amount) FROM public.booking_deposits z WHERE z.tenant_id = a.tenant_id AND z.state = 'refunded' AND z.refund_method = 'edc' AND d ->> 'method' = 'edc'
                           AND z.branch_id = (d ->> 'branch_id')::uuid AND public.tax_local_date(z.tenant_id, z.decided_at, z.branch_id) <= v_end), 0)
             - coalesce((SELECT sum(g.gross) FROM public.gateway_settlements_now g WHERE g.tenant_id = a.tenant_id AND g.branch_id = (d ->> 'branch_id')::uuid AND g.method = d ->> 'method'), 0) AS month
          FROM jsonb_array_elements(v_desk) d) q
        JOIN public.branches br ON br.tenant_id = a.tenant_id AND br.id = q.branch_id WHERE q.month > 0), '[]'::jsonb),
    'receipts', v_receipts,
    'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x -> 'id', 'period', x -> 'period', 'state', x -> 'state', 'net_payable', x -> 'net_payable', 'pay_on', x -> 'pay_on') ORDER BY x ->> 'period')
                 FROM jsonb_array_elements(v_batches -> 'batches') x WHERE x ->> 'state' <> 'paid' AND x ->> 'period' <= p_period), '[]'::jsonb),
    -- commission in no batch, while the month has none yet: what the month's batch would take (commission_batch_candidates), beside what Rekap Komisi shows
    'unbatched', CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(v_batches -> 'batches') x WHERE x ->> 'period' = p_period) THEN 0 ELSE
        coalesce((SELECT sum(e.amount) FROM public.commission_entitlements e WHERE e.tenant_id = a.tenant_id AND e.accrued_at < v_cut
                    AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = e.tenant_id AND i.entitlement_id = e.id)), 0)
      + coalesce((SELECT sum(x.amount) FROM public.commission_adjustments x JOIN public.commission_entitlements e ON e.tenant_id = x.tenant_id AND e.id = x.entitlement_id
                   WHERE x.tenant_id = a.tenant_id AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = x.tenant_id AND i.adjustment_id = x.id)
                     AND CASE WHEN EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = e.tenant_id AND i.entitlement_id = e.id) THEN x.adjusted_at ELSE e.accrued_at END < v_cut), 0) END,
    'unbatched_listed', (v_batches -> 'unbatched' ->> 'gross')::bigint + (v_batches -> 'unbatched' ->> 'adjustments')::bigint,
    'handovers', (v_hand ->> 'fractional')::integer + (v_hand ->> 'unlinked')::integer,
    'bank', jsonb_build_object('accounts', jsonb_array_length(v_bank -> 'accounts'),
      'missing', (SELECT count(*) FROM jsonb_array_elements(v_bank -> 'accounts') x WHERE x ->> 'balance' IS NULL), 'difference', v_bank -> 'difference'));
END
$function$;--> statement-breakpoint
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
  IF y.charge_id IS NOT NULL OR y.is_simulated THEN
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
                  AND (d.state = 'refunded' OR EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = d.tenant_id AND r.invoice_line_id = d.applied_line_id AND r.state <> 'failed')))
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
    ELSIF EXISTS (SELECT 1 FROM public.payments x WHERE x.tenant_id = p_tenant AND x.id <> y.id AND x.method = 'qris_manual' AND upper(x.details ->> 'reference') = upper(p_details ->> 'reference'))
       OR EXISTS (SELECT 1 FROM public.payment_method_corrections c WHERE c.tenant_id = p_tenant AND c.payment_id <> y.id AND c.method_to = 'qris_manual' AND c.state IN ('pending','approved')
                     AND upper(c.details ->> 'reference') = upper(p_details ->> 'reference')) THEN
      RETURN 'qris_reference_used';
    END IF;
  END IF;
  -- a promo code given for one way of paying (0327) does not survive another way
  IF EXISTS (SELECT 1 FROM public.promo_usages u JOIN public.promo_code_versions v ON v.tenant_id = u.tenant_id AND v.id = u.version_id AND v.pay_method IS NOT NULL
              WHERE u.tenant_id = p_tenant AND u.invoice_id = y.invoice_id AND u.state <> 'released'
                AND public.promo_pays_with(y.method, y.details, v.pay_method, v.pay_bank) AND NOT public.promo_pays_with(p_to, p_details, v.pay_method, v.pay_bank)) THEN
    RETURN 'promo_method';
  END IF;
  RETURN NULL;
END
$function$;--> statement-breakpoint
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
$function$;
