-- 0356_payment_method_corrections: g-money (need "Koreksi metode pembayaran", 24 Dec 2026). Expand-only; R3 money, REVIEW_REQUIRED.
-- A cashier who recorded QRIS for cash asks for the right METHOD while the shift is open; another person approves. The payment, its receipt and its
-- journal entry stay: payment_method_corrections is a new linked record, payments_now is the payment with the method that counts, and every reader of a
-- method takes it from there. Never an amount (allocation, commission, VAT), never Saldo, paylater or a payment through the online port.
-- Provisional rule (no Indonesian rule on it was found): same shift, still open, asked by the cashier of that shift, owner or manager approves.
CREATE TABLE "payment_method_corrections" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"shift_id" uuid NOT NULL,
	"method_from" text NOT NULL,
	"method_to" text NOT NULL,
	"details" jsonb,
	"amount" bigint NOT NULL,
	"reason" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"approval_id" uuid NOT NULL,
	"command_key" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_as" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "payment_method_corrections_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "payment_method_corrections_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "payment_method_corrections_approval_key" UNIQUE("tenant_id","approval_id"),
	CONSTRAINT "payment_method_corrections_check" CHECK ("payment_method_corrections"."method_from" in ('cash','edc','transfer','qris_manual') and "payment_method_corrections"."method_to" in ('cash','edc','transfer','qris_manual')
      and "payment_method_corrections"."method_from" <> "payment_method_corrections"."method_to" and "payment_method_corrections"."amount" between 1 and 1000000000000 and length("payment_method_corrections"."reason") between 3 and 500
      and "payment_method_corrections"."state" in ('pending','approved','rejected','cancelled','replaced') and ("payment_method_corrections"."state" = 'pending') = ("payment_method_corrections"."decided_at" is null)
      and "payment_method_corrections"."requested_as" in ('owner','manager','fo_cashier','finance') and ("payment_method_corrections"."details" is null or jsonb_typeof("payment_method_corrections"."details") = 'object')
      and ("payment_method_corrections"."method_to" <> 'qris_manual' or coalesce("payment_method_corrections"."details" ->> 'reference', '') ~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$')
      and "payment_method_corrections"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
ALTER TABLE "payment_method_corrections" ADD CONSTRAINT "payment_method_corrections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_method_corrections" ADD CONSTRAINT "payment_method_corrections_payment_fk" FOREIGN KEY ("tenant_id","branch_id","payment_id") REFERENCES "public"."payments"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_method_corrections" ADD CONSTRAINT "payment_method_corrections_receipt_fk" FOREIGN KEY ("tenant_id","branch_id","receipt_id") REFERENCES "public"."receipts"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_method_corrections" ADD CONSTRAINT "payment_method_corrections_shift_fk" FOREIGN KEY ("tenant_id","branch_id","shift_id") REFERENCES "public"."cash_shifts"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_method_corrections" ADD CONSTRAINT "payment_method_corrections_approval_fk" FOREIGN KEY ("tenant_id","approval_id") REFERENCES "public"."approvals"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_method_corrections" ADD CONSTRAINT "payment_method_corrections_requested_by_fk" FOREIGN KEY ("tenant_id","requested_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_method_corrections_live_key" ON "payment_method_corrections" USING btree ("tenant_id","payment_id") WHERE "payment_method_corrections"."state" = 'approved';--> statement-breakpoint
CREATE UNIQUE INDEX "payment_method_corrections_pending_key" ON "payment_method_corrections" USING btree ("tenant_id","payment_id") WHERE "payment_method_corrections"."state" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "payment_method_corrections_qris_key" ON "payment_method_corrections" USING btree ("tenant_id",upper("payment_method_corrections"."details" ->> 'reference')) WHERE "payment_method_corrections"."method_to" = 'qris_manual' and "payment_method_corrections"."state" in ('pending','approved');--> statement-breakpoint
CREATE INDEX "payment_method_corrections_shift_idx" ON "payment_method_corrections" USING btree ("tenant_id","shift_id");--> statement-breakpoint
CREATE INDEX "payment_method_corrections_receipt_idx" ON "payment_method_corrections" USING btree ("tenant_id","receipt_id");--> statement-breakpoint
ALTER TABLE public.payment_method_corrections ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY payment_method_corrections_read ON public.payment_method_corrections FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.kasir_readable(tenant_id, branch_id));--> statement-breakpoint
CREATE POLICY payment_method_corrections_operator_read ON public.payment_method_corrections FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.payment_method_corrections', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.payment_method_corrections TO clinic_app;--> statement-breakpoint
GRANT SELECT (id, tenant_id, branch_id, payment_id, receipt_id, shift_id, method_from, method_to, amount, state, approval_id, requested_by, requested_as, requested_at, decided_at) ON public.payment_method_corrections TO clinic_operator;--> statement-breakpoint
CREATE FUNCTION public.payment_corrections_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'method corrections are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'pending' OR NOT EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = NEW.tenant_id AND y.id = NEW.payment_id AND y.receipt_id = NEW.receipt_id AND y.shift_id = NEW.shift_id
         AND y.amount = NEW.amount AND y.received_by = NEW.requested_by AND y.charge_id IS NULL AND NOT y.is_simulated)
       OR NOT EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = NEW.tenant_id AND ap.id = NEW.approval_id AND ap.type = 'payment_method_correction'
         AND ap.subject_kind = 'payment_method_correction' AND ap.subject_id = NEW.id AND ap.state = 'pending' AND ap.amount_rupiah = NEW.amount AND ap.requested_by = NEW.requested_by) THEN
      RAISE EXCEPTION 'a method correction copies its payment and carries its own pending approval' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['state','decided_at']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['state','decided_at'])
     OR NOT (OLD.state = 'pending' AND NEW.state IN ('approved','rejected','cancelled') OR OLD.state = 'approved' AND NEW.state = 'replaced' AND NEW.decided_at = OLD.decided_at) THEN
    RAISE EXCEPTION 'a method correction keeps its content; it is decided once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payment_corrections_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER payment_method_corrections_guard BEFORE INSERT OR UPDATE OR DELETE ON public.payment_method_corrections FOR EACH ROW EXECUTE FUNCTION public.payment_corrections_guard();--> statement-breakpoint
ALTER TABLE public.payment_method_corrections ENABLE ALWAYS TRIGGER payment_method_corrections_guard;--> statement-breakpoint
CREATE TRIGGER payment_method_corrections_no_truncate BEFORE TRUNCATE ON public.payment_method_corrections FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.payment_method_corrections ENABLE ALWAYS TRIGGER payment_method_corrections_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.payment_method_corrections', 'tenant-ledger', 'cashier', '{owner,finance,auditor,manager,fo_cashier}', 'payment_method_correct, payment_correction_sync (0356)', 'the branch of the payment');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.payment_method_corrections', 'personal');--> statement-breakpoint
INSERT INTO public.approval_types (key, label, requester_roles, approver_roles, owner_self) VALUES
  ('payment_method_correction', 'Koreksi metode pembayaran', '{fo_cashier,manager,owner,finance}', '{owner,manager}', false);--> statement-breakpoint
UPDATE public.event_consumers SET event_types = (SELECT array_agg(DISTINCT x) FROM unnest(event_types || ARRAY['PaymentMethodCorrected']) AS x) WHERE name = 'ledger.posting';--> statement-breakpoint
-- A payment with the method that counts now. security_invoker: it gives nobody a row of payments they could not read (only definers use it).
CREATE VIEW public.payments_now WITH (security_invoker = true) AS
  SELECT y.id, y.tenant_id, y.branch_id, y.receipt_id, y.seq, y.invoice_id, y.patient_id, coalesce(c.method_to, y.method) AS method, y.amount,
         CASE WHEN c.id IS NULL THEN y.change_given END AS change_given, CASE WHEN c.id IS NULL THEN y.details ELSE c.details END AS details,
         y.environment, y.is_simulated, y.received_by, y.received_at, y.charge_id, y.shift_id, y.method AS first_method, c.id AS correction_id, c.decided_at AS corrected_at
    FROM public.payments y LEFT JOIN public.payment_method_corrections c ON c.tenant_id = y.tenant_id AND c.payment_id = y.id AND c.state = 'approved';--> statement-breakpoint
REVOKE ALL ON public.payments_now FROM PUBLIC, clinic_app, clinic_operator;--> statement-breakpoint
-- The method a booking DP counts as: that of its one payment (an imported DP has none).
CREATE FUNCTION public.deposit_method_now(p_tenant uuid, p_receipt uuid, p_method text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT y.method FROM public.payments_now y WHERE y.tenant_id = p_tenant AND y.receipt_id = p_receipt LIMIT 1), p_method)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_method_now(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_shift_expected(p_tenant uuid, p_shift uuid, OUT method text, OUT payments integer, OUT received bigint, OUT paid_out bigint, OUT expected bigint)
 RETURNS SETOF record
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH s AS (SELECT * FROM public.cash_shifts x WHERE x.tenant_id = p_tenant AND x.id = p_shift),
  recv AS (
    SELECT y.method, count(*)::integer AS n, sum(y.amount)::bigint AS amt FROM public.payments_now y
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
$function$--> statement-breakpoint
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
    'correction_pending', (SELECT count(*) FROM public.payment_method_corrections c WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id AND c.state = 'pending'),
    'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', y.id, 'method', y.method, 'first_method', CASE WHEN y.method <> y.first_method THEN y.first_method END, 'amount', CASE WHEN NOT (v_blind AND y.method = 'cash') THEN y.amount END, 'received_at', y.received_at,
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
$function$--> statement-breakpoint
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
  IF EXISTS (SELECT 1 FROM public.payment_method_corrections c WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id AND c.state = 'pending') THEN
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
$function$--> statement-breakpoint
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
                                    'payments', (SELECT jsonb_agg(jsonb_build_object('seq', y.seq, 'method', y.method, 'first_method', CASE WHEN y.method <> y.first_method THEN y.first_method END, 'amount', y.amount, 'change', y.change_given, 'instalment_months', y.details ->> 'instalment_months', 'provider', CASE WHEN y.method = 'paylater' THEN y.details ->> 'provider' END) ORDER BY y.seq)
                                                   FROM public.payments_now y WHERE y.tenant_id = r.tenant_id AND y.receipt_id = r.id)) ORDER BY r.issued_at, r.id)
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
$function$--> statement-breakpoint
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
                   FROM public.payments_now y WHERE y.tenant_id = r.tenant_id AND y.receipt_id = r.id));
END
$function$--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.kpi_k1_facts(p_tenant uuid, p_from date DEFAULT '-infinity'::date, p_to date DEFAULT 'infinity'::date)
 RETURNS TABLE(branch_id uuid, day date, dim text, amount bigint, source_kind text, source_id uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
AS $function$
  -- w: 0186's coarse instants (kpi_k2_facts); the exact local day decides below
  WITH w AS (SELECT CASE WHEN isfinite(p_from) THEN (p_from - 1)::timestamp AT TIME ZONE 'UTC' ELSE '-infinity' END AS lo,
                    CASE WHEN isfinite(p_to) THEN (p_to + 2)::timestamp AT TIME ZONE 'UTC' ELSE 'infinity' END AS hi)
  SELECT x.branch_id, x.day, x.dim, x.amount, x.source_kind, x.source_id FROM (
    SELECT y.branch_id, (y.received_at AT TIME ZONE b.timezone)::date AS day, y.method AS dim, y.amount, 'payment' AS source_kind, y.id AS source_id
      FROM w JOIN public.payments_now y ON y.tenant_id = p_tenant AND y.received_at >= w.lo AND y.received_at <= w.hi AND NOT y.is_simulated AND y.method <> 'balance'
      JOIN public.branches b ON b.tenant_id = y.tenant_id AND b.id = y.branch_id
    UNION ALL
    SELECT r.branch_id, public.tax_local_date(p_tenant, r.paid_at, r.branch_id), 'cash_refund', e.amount, 'refund', r.id
      FROM w JOIN public.refunds r ON r.tenant_id = p_tenant AND r.state = 'paid' AND r.paid_at >= w.lo AND r.paid_at <= w.hi
      JOIN public.balance_entries e ON e.tenant_id = r.tenant_id AND e.id = r.cash_entry_id
    UNION ALL
    SELECT d.branch_id, public.tax_local_date(p_tenant, d.decided_at, d.branch_id), 'dp_refund', -d.amount, 'booking_deposit', d.id
      FROM w JOIN public.booking_deposits d ON d.tenant_id = p_tenant AND d.state = 'refunded' AND d.decided_at >= w.lo AND d.decided_at <= w.hi) x
   WHERE x.day BETWEEN p_from AND p_to
$function$--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.report_k23(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','finance','auditor'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN (
    WITH sh AS (SELECT s.id, s.branch_id, s.cashier_id, s.opened_at, s.closed_at, public.tax_local_date(a.tenant_id, s.opened_at, s.branch_id) AS day
                  FROM public.cash_shifts s WHERE s.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR s.branch_id = a.branch_id)),
         inv AS (SELECT f.invoice_id, f.branch_id, f.day, f.state, f.amount,
                        (SELECT s.id FROM public.cash_shifts s WHERE s.tenant_id = a.tenant_id AND s.branch_id = f.branch_id AND s.cashier_id = f.issued_by
                            AND f.at >= s.opened_at AND (s.closed_at IS NULL OR f.at <= s.closed_at) ORDER BY s.opened_at DESC LIMIT 1) AS shift_id
                   FROM public.report_sale_facts(a.tenant_id) f
                  WHERE f.kind = 'invoice' AND f.day BETWEEN p_from AND p_to AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)),
         pay AS (SELECT y.branch_id, public.tax_local_date(a.tenant_id, y.received_at, y.branch_id) AS day, y.shift_id, y.amount, y.method, y.is_simulated
                   FROM public.payments_now y WHERE y.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR y.branch_id = a.branch_id)),
         -- 0252: a split refund is two facts, the cash of the drawer and the transfer (no shift)
         ref AS (SELECT r.branch_id, public.tax_local_date(a.tenant_id, r.paid_at, r.branch_id) AS day, x.shift_id, x.amount
                   FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id
                  CROSS JOIN LATERAL (SELECT r.shift_id, CASE WHEN r.paid_method = 'split' THEN r.paid_cash ELSE -b.amount END::bigint AS amount
                                      UNION ALL SELECT NULL, (-b.amount - r.paid_cash)::bigint WHERE r.paid_method = 'split') x
                  WHERE r.tenant_id = a.tenant_id AND r.state = 'paid' AND (a.branch_id IS NULL OR r.branch_id = a.branch_id)
                 UNION ALL
                 -- refunded booking DPs, on the K1 basis of dashboard_kpi (0126 k1: − amount by decided_at, the deposit's branch), in the shift
                 -- booking_deposits_shift stamped (a cash refund); any other refund method has no shift → Tanpa shift (R3 161ff9b9 F2)
                 SELECT d.branch_id, public.tax_local_date(a.tenant_id, d.decided_at, d.branch_id), d.shift_id, d.amount
                   FROM public.booking_deposits d
                  WHERE d.tenant_id = a.tenant_id AND d.state = 'refunded' AND (a.branch_id IS NULL OR d.branch_id = a.branch_id))
    SELECT jsonb_build_object('kpi', 'k23', 'from', p_from, 'to', p_to, 'branch_id', a.branch_id, 'as_of', clock_timestamp(),
      -- a shift opened in the period, or an earlier-opened (overnight) shift an in-period fact belongs to (R3 161ff9b9 F1); each once
      'shifts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', sh.id, 'branch_id', sh.branch_id, 'day', sh.day) ORDER BY sh.day, sh.id)
                            FROM sh WHERE sh.day BETWEEN p_from AND p_to
                               OR sh.id IN (SELECT inv.shift_id FROM inv UNION SELECT pay.shift_id FROM pay WHERE pay.day BETWEEN p_from AND p_to
                                            UNION SELECT ref.shift_id FROM ref WHERE ref.day BETWEEN p_from AND p_to)), '[]'::jsonb),
      'invoices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', inv.invoice_id, 'branch_id', inv.branch_id, 'day', inv.day, 'state', inv.state,
                                                               'shift_id', inv.shift_id, 'sale_value', inv.amount) ORDER BY inv.day, inv.invoice_id) FROM inv), '[]'::jsonb),
      'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', pay.branch_id, 'day', pay.day, 'shift_id', pay.shift_id, 'amount', pay.amount,
                                                               'method', pay.method, 'simulated', pay.is_simulated) ORDER BY pay.day, pay.shift_id)
                              FROM pay WHERE pay.day BETWEEN p_from AND p_to), '[]'::jsonb),
      'cash_refunds', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', ref.branch_id, 'day', ref.day, 'shift_id', ref.shift_id, 'amount', ref.amount)
                                                 ORDER BY ref.day, ref.shift_id) FROM ref WHERE ref.day BETWEEN p_from AND p_to), '[]'::jsonb)));
END
$function$--> statement-breakpoint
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
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', g.id, 'branch_id', g.branch_id, 'method', g.method, 'day', g.settled_on, 'gross', g.gross, 'received', g.received, 'fee', g.fee, 'reference', g.reference)
                        ORDER BY g.settled_on DESC, g.recorded_at DESC, g.id DESC) FROM public.gateway_settlements g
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
          UNION ALL SELECT g.branch_id, g.method, -g.gross FROM public.gateway_settlements g WHERE g.tenant_id = a.tenant_id) z
         WHERE p_branch IS NULL OR z.branch_id = p_branch GROUP BY z.branch_id, z.method HAVING sum(z.amount) > 0) o JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = o.branch_id), '[]'::jsonb));
END
$function$--> statement-breakpoint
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
  IF EXISTS (SELECT 1 FROM public.gateway_settlements x WHERE x.tenant_id = a.tenant_id AND upper(btrim(x.reference)) = upper(v_ref)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: duplicate_reference' USING ERRCODE = '22023';
  END IF;
  -- the open clearing of (branch, method) as of the settlement day: the sub-ledger's own gateway_clearing terms
  v_open := coalesce((SELECT sum(y.amount) FROM public.payments_now y WHERE y.tenant_id = a.tenant_id AND y.branch_id = v_branch AND y.method = v_method
                        AND NOT y.is_simulated AND public.tax_local_date(a.tenant_id, y.received_at, y.branch_id) <= v_date), 0)
          - coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.branch_id = v_branch AND d.state = 'refunded'
                        AND d.refund_method = v_method AND public.tax_local_date(a.tenant_id, d.decided_at, d.branch_id) <= v_date), 0)
          + CASE WHEN v_method = 'paylater' THEN coalesce((SELECT sum(z.amount) FROM (SELECT r.branch_id, r.paid_at, b.amount FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id WHERE r.tenant_id = a.tenant_id AND r.state = 'paid' AND r.paid_method = 'paylater') z WHERE z.branch_id = v_branch AND public.tax_local_date(a.tenant_id, z.paid_at, z.branch_id) <= v_date), 0) ELSE 0 END -- q-market-4: the entry is negative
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
$function$--> statement-breakpoint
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
             - coalesce((SELECT sum(g.gross) FROM public.gateway_settlements g WHERE g.tenant_id = a.tenant_id AND g.branch_id = (d ->> 'branch_id')::uuid AND g.method = d ->> 'method'), 0) AS month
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
$function$--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.subledger_export(p_kind text, p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid, p_staff uuid DEFAULT NULL::uuid)
 RETURNS TABLE(c1 text, c2 text, c3 text, c4 text, c5 text, c6 text, c7 text, c8 text, c9 text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.subledger_actor(ARRAY['owner','finance'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  IF p_kind IS NULL OR p_kind NOT IN ('cash_bank','gateway_clearing','paid_not_delivered','receivables','patient_balance','package_liability','inter_branch',
                                       'booking_dp','commission_payable','staff_receivable','vat','payments','invoice_lines','commissions','stock') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  IF p_staff IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = p_staff) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('export', 'subledger', NULL, 'success', 'subledger_export_' || CASE WHEN p_kind IN ('payments','invoice_lines','commissions','stock') THEN p_kind ELSE 'ledger' END);
  IF p_kind = 'payments' THEN
    RETURN QUERY SELECT 'tanggal', 'cabang', 'metode', 'jumlah', 'nomor_struk', 'id_pembayaran', 'id_invoice', 'lingkungan', ''
    UNION ALL (SELECT public.tax_local_date(y.tenant_id, y.received_at, y.branch_id)::text, b.code, y.method, y.amount::text, r.number, y.id::text, y.invoice_id::text, y.environment, ''
      FROM public.payments_now y JOIN public.branches b ON b.tenant_id = y.tenant_id AND b.id = y.branch_id JOIN public.receipts r ON r.tenant_id = y.tenant_id AND r.id = y.receipt_id
     WHERE y.tenant_id = a.tenant_id AND NOT y.is_simulated AND public.tax_local_date(y.tenant_id, y.received_at, y.branch_id) BETWEEN p_from AND p_to
       AND (p_branch IS NULL OR y.branch_id = p_branch) ORDER BY y.received_at, y.id);
  ELSIF p_kind = 'invoice_lines' THEN
    RETURN QUERY SELECT 'tanggal_terbit', 'cabang', 'nomor_invoice', 'id_baris', 'kategori_pajak', 'jumlah', 'dpp', 'ppn', 'status_invoice'
    UNION ALL (SELECT public.tax_local_date(i.tenant_id, i.issued_at, i.branch_id)::text, b.code, i.number, l.id::text, l.tax_category, l.line_total::text,
                      l.vat_base::text, l.vat_amount::text, i.state
      FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id JOIN public.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id
     WHERE l.tenant_id = a.tenant_id AND i.issued_at IS NOT NULL AND public.tax_local_date(i.tenant_id, i.issued_at, i.branch_id) BETWEEN p_from AND p_to
       AND (p_branch IS NULL OR i.branch_id = p_branch) ORDER BY i.issued_at, l.id);
  ELSIF p_kind = 'commissions' THEN
    RETURN QUERY SELECT 'tanggal', 'id_penerima', 'nama_penerima', 'jenis', 'jumlah', 'cabang', 'id_sumber', '', ''
    UNION ALL (SELECT m.day::text, m.dim, s.display_name, m.term, (CASE m.ledger WHEN 'staff_receivable' THEN -m.amount ELSE m.amount END)::text, b.code, m.source_id::text, '', ''
      FROM public.subledger_movements(a.tenant_id) m JOIN public.staff s ON s.tenant_id = a.tenant_id AND s.id::text = m.dim
      LEFT JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = m.branch_id
     WHERE m.ledger IN ('commission_payable','staff_receivable') AND m.day BETWEEN p_from AND p_to AND (p_staff IS NULL OR m.dim = p_staff::text)
       AND (p_branch IS NULL OR m.branch_id = p_branch) ORDER BY s.display_name, m.dim, m.at, m.source_id)
    UNION ALL (SELECT 'total', m.dim, s.display_name, 'total', sum(CASE m.ledger WHEN 'staff_receivable' THEN -m.amount ELSE m.amount END)::bigint::text, '', '', '', ''
      FROM public.subledger_movements(a.tenant_id) m JOIN public.staff s ON s.tenant_id = a.tenant_id AND s.id::text = m.dim
     WHERE m.ledger IN ('commission_payable','staff_receivable') AND m.day BETWEEN p_from AND p_to AND (p_staff IS NULL OR m.dim = p_staff::text) AND (p_branch IS NULL OR m.branch_id = p_branch)
     GROUP BY m.dim, s.display_name ORDER BY s.display_name, m.dim);
  ELSIF p_kind = 'stock' THEN
    RETURN QUERY SELECT 'tanggal', 'cabang', 'id_item_stok', 'id_batch', 'jenis', 'jumlah', 'saldo_setelah', 'sumber', 'id_sumber'
    UNION ALL (SELECT public.tax_local_date(sm.tenant_id, sm.created_at, sm.branch_id)::text, b.code, sm.item_id::text, sm.batch_id::text, sm.kind, sm.quantity::text,
                      sm.balance_after::text, sm.source_kind, sm.source_id::text
      FROM public.stock_movements sm JOIN public.branches b ON b.tenant_id = sm.tenant_id AND b.id = sm.branch_id
     WHERE sm.tenant_id = a.tenant_id AND public.tax_local_date(sm.tenant_id, sm.created_at, sm.branch_id) BETWEEN p_from AND p_to
       AND (p_branch IS NULL OR sm.branch_id = p_branch) ORDER BY sm.created_at, sm.seq);
  ELSE
    RETURN QUERY SELECT 'tanggal', 'cabang', 'buku', 'pos', 'jumlah', 'dimensi', 'sumber', 'id_sumber', 'objek'
    UNION ALL (SELECT m.day::text, b.code, m.ledger, m.term, m.amount::text, m.dim, m.source_kind, m.source_id::text, m.object_kind || ':' || m.object_id::text
      FROM public.subledger_movements(a.tenant_id) m LEFT JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = m.branch_id
     WHERE m.ledger = p_kind AND m.day BETWEEN p_from AND p_to AND (p_branch IS NULL OR m.branch_id = p_branch) ORDER BY m.at, m.source_id);
  END IF;
END
$function$--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.export_snapshot_read(p_export uuid, p_gen integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_tenant uuid := public.app_tenant_id();
  x public.tenant_exports;
  v_state text;
  v_legal text;
BEGIN
  IF v_tenant IS NULL OR public.app_staff_id() IS NOT NULL OR public.app_acting_role() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: export_snapshot_read requires staffless roleless tenant context' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO x FROM public.tenant_exports e WHERE e.tenant_id = v_tenant AND e.id = p_export;
  IF NOT FOUND OR x.state <> 'running' OR x.generation <> p_gen OR x.lease_until IS NULL OR x.lease_until <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: lease_lost' USING ERRCODE = '55000';
  END IF;
  SELECT r.lifecycle_state INTO v_state FROM public.tenants_registry r WHERE r.id = v_tenant;
  IF v_state IS NULL OR v_state NOT IN ('live','suspended','exit') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tenant_%', coalesce(v_state, 'unknown') USING ERRCODE = '55000';
  END IF;
  SELECT t.legal_name INTO v_legal FROM public.tenants t WHERE t.id = v_tenant;

  RETURN jsonb_build_object(
    'tenant', jsonb_build_object('id', v_tenant, 'legal_name', coalesce(v_legal, '')),
    'tenant_keys', coalesce((
      SELECT jsonb_agg(jsonb_build_object('version', k.version, 'wrapped', k.wrapped) ORDER BY k.version ASC)
        FROM public.tenant_data_keys k WHERE k.tenant_id = v_tenant
    ), '[]'::jsonb),
    'patients', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'mrn', p.mrn, 'full_name', p.full_name, 'birth_date', p.birth_date, 'sex', p.sex,
        'identity_type', p.identity_type, 'identity_enc', p.identity_enc, 'religion', p.religion,
        'occupation', p.occupation, 'education', p.education, 'marital_status', p.marital_status,
        'address', p.address, 'ihs_patient_id', p.ihs_patient_id, 'registered_branch_id', p.registered_branch_id,
        'created_at', p.created_at,
        'phone', (SELECT cp.value FROM public.contact_points cp WHERE cp.tenant_id = p.tenant_id AND cp.patient_id = p.id AND cp.is_primary LIMIT 1)
      ) ORDER BY p.id ASC)
      FROM public.patients p WHERE p.tenant_id = v_tenant
    ), '[]'::jsonb),
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', v.id, 'branch_id', v.branch_id, 'branch_name', b.name, 'patient_id', v.patient_id,
        'kind', v.kind, 'checked_in_at', v.checked_in_at, 'closed_at', v.closed_at, 'purpose', v.purpose -- 0280
      ) ORDER BY v.checked_in_at ASC, v.id ASC)
      FROM public.visits v JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
      WHERE v.tenant_id = v_tenant
    ), '[]'::jsonb),
    'record_versions', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', rv.id, 'branch_id', rv.branch_id, 'branch_name', b.name, 'examination_id', rv.examination_id,
        'visit_id', e.visit_id, 'patient_id', e.patient_id, 'version', rv.version, 'kind', rv.kind,
        'author_name', st.display_name, 'signed_at', e.signed_at, 'created_at', rv.created_at, 'content', rv.content
      ) ORDER BY rv.created_at ASC, rv.id ASC)
      FROM public.record_versions rv
      JOIN public.examinations e ON e.tenant_id = rv.tenant_id AND e.id = rv.examination_id
      JOIN public.branches b ON b.tenant_id = rv.tenant_id AND b.id = rv.branch_id
      JOIN public.staff st ON st.tenant_id = rv.tenant_id AND st.id = rv.created_by
      WHERE rv.tenant_id = v_tenant
    ), '[]'::jsonb),
    -- HYG-AUDIT-55 (0169): the signed addenda, the only late clinical entry (Pasal 30(6)); exported with the records.
    'record_addenda', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ad.id, 'branch_id', ad.branch_id, 'branch_name', b.name, 'examination_id', ad.examination_id,
        'visit_id', e.visit_id, 'patient_id', e.patient_id, 'seq', ad.seq, 'base_version_id', ad.base_version_id,
        'body', ad.body, 'reason', ad.reason, 'content_hash', ad.content_hash, 'author_name', st.display_name,
        'created_as', ad.created_as, 'created_at', ad.created_at
      ) ORDER BY ad.created_at ASC, ad.id ASC)
      FROM public.record_addenda ad
      JOIN public.examinations e ON e.tenant_id = ad.tenant_id AND e.id = ad.examination_id
      JOIN public.branches b ON b.tenant_id = ad.tenant_id AND b.id = ad.branch_id
      JOIN public.staff st ON st.tenant_id = ad.tenant_id AND st.id = ad.created_by
      WHERE ad.tenant_id = v_tenant
    ), '[]'::jsonb),
    -- 0242: every finished treatment with the signed notes of the person who gave the care; exported with the records.
    'treatments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'execution_id', te.id, 'branch_id', te.branch_id, 'patient_id', tv.patient_id, 'visit_id', te.visit_id, 'treatment', cv.name, 'outcome', te.outcome,
        'started_at', te.started_at, 'finished_at', te.finished_at,
        'performer', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = te.tenant_id AND st.id = public.treatment_performer_of(te.tenant_id, te.id)),
        'note_version', tn.version, 'note_kind', tn.kind, 'note', tn.body, 'reason', tn.reason, 'signed_as', tn.signed_as, 'signed_at', tn.signed_at, 'content_hash', tn.content_hash,
        'signed_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = tn.tenant_id AND st.id = tn.signed_by)
      ) ORDER BY te.finished_at ASC, te.id ASC, tn.version ASC)
      FROM public.treatment_executions te
      JOIN public.visits tv ON tv.tenant_id = te.tenant_id AND tv.id = te.visit_id
      JOIN public.plan_items ti ON ti.tenant_id = te.tenant_id AND ti.id = te.plan_item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = ti.tenant_id AND cv.id = ti.catalog_version_id
      LEFT JOIN public.treatment_notes tn ON tn.tenant_id = te.tenant_id AND tn.execution_id = te.id AND tn.signed_at IS NOT NULL
      WHERE te.tenant_id = v_tenant AND te.state = 'finished'
    ), '[]'::jsonb),
    -- 0280: what each finished treatment used, as recorded: one row per material and batch. Bulk material is an estimate and has no batch.
    'treatment_materials', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'execution_id', te.id, 'branch_id', te.branch_id, 'patient_id', tv.patient_id, 'visit_id', te.visit_id, 'material', it.name, 'unit', it.unit,
        'amount', ml.quantity, 'batch_no', sb.batch_no, 'expiry', sb.expiry, 'estimated', ml.estimated
      ) ORDER BY te.finished_at ASC, te.id ASC, it.name ASC, sb.expiry ASC, ml.id ASC)
      FROM public.treatment_executions te
      JOIN public.visits tv ON tv.tenant_id = te.tenant_id AND tv.id = te.visit_id
      -- the rule of treatment_requests (0081), joined once for the whole clinic
      JOIN public.material_requests mr ON mr.tenant_id = te.tenant_id AND mr.branch_id = te.branch_id AND mr.visit_id = te.visit_id AND mr.state <> 'cancelled'
       AND (mr.id = te.material_request_id OR mr.plan_item_id = te.plan_item_id)
       AND NOT EXISTS (SELECT 1 FROM public.treatment_executions o WHERE o.tenant_id = mr.tenant_id AND o.material_request_id = mr.id AND o.id <> te.id)
      JOIN public.material_consumption_lines ml ON ml.tenant_id = mr.tenant_id AND ml.request_id = mr.id AND ml.quantity > 0
      JOIN (SELECT si.id, si.unit, lb.name FROM public.stock_items si CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
             WHERE si.tenant_id = v_tenant) it ON it.id = ml.item_id
      LEFT JOIN public.stock_batches sb ON sb.tenant_id = ml.tenant_id AND sb.id = ml.batch_id
      WHERE te.tenant_id = v_tenant AND te.state = 'finished'
    ), '[]'::jsonb),
    'media', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id, 'patient_id', m.patient_id, 'content_type', m.content_type, 'sha256', m.sha256,
        'content_b64', encode(bl.content, 'base64')
      ) ORDER BY m.created_at ASC, m.id ASC)
      FROM public.clinical_media m
      JOIN public.clinical_media_blobs bl ON bl.tenant_id = m.tenant_id AND bl.sha256 = m.sha256
      WHERE m.tenant_id = v_tenant AND m.removed_at IS NULL
    ), '[]'::jsonb),
    'invoices', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'branch_id', i.branch_id, 'patient_id', i.patient_id, 'visit_id', i.visit_id,
        'number', i.number, 'state', i.state, 'issued_at', i.issued_at, 'created_at', i.created_at
      ) ORDER BY i.created_at ASC, i.id ASC)
      FROM public.invoices i WHERE i.tenant_id = v_tenant
    ), '[]'::jsonb),
    'invoice_lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', l.id, 'invoice_id', l.invoice_id, 'item_id', l.item_id, 'quantity', l.quantity,
        'unit_price', l.unit_price, 'discount', l.discount, 'line_total', l.line_total,
        'tax_category', l.tax_category, 'vat_base', l.vat_base, 'vat_amount', l.vat_amount, 'created_at', l.created_at
      ) ORDER BY l.created_at ASC, l.id ASC)
      FROM public.invoice_lines l WHERE l.tenant_id = v_tenant
    ), '[]'::jsonb),
    'payments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', y.id, 'branch_id', y.branch_id, 'invoice_id', y.invoice_id, 'patient_id', y.patient_id,
        'method', y.method, 'amount', y.amount, 'is_simulated', y.is_simulated, 'received_at', y.received_at
      ) ORDER BY y.received_at ASC, y.id ASC)
      FROM public.payments_now y WHERE y.tenant_id = v_tenant
    ), '[]'::jsonb),
    'packages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pk.id, 'sold_branch_id', pk.sold_branch_id, 'patient_id', pk.patient_id, 'invoice_id', pk.invoice_id,
        'item_id', pk.item_id, 'price', pk.price, 'state', pk.state, 'validity_end', pk.validity_end, 'created_at', pk.created_at
      ) ORDER BY pk.created_at ASC, pk.id ASC)
      FROM public.packages pk WHERE pk.tenant_id = v_tenant
    ), '[]'::jsonb),
    'balance_entries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', be.id, 'account_id', be.account_id, 'patient_id', ba.patient_id, 'branch_id', be.branch_id,
        'kind', be.kind, 'amount', be.amount, 'balance_after', be.balance_after, 'created_at', be.created_at
      ) ORDER BY be.seq ASC, be.id ASC)
      FROM public.balance_entries be
      JOIN public.balance_accounts ba ON ba.tenant_id = be.tenant_id AND ba.id = be.account_id
      WHERE be.tenant_id = v_tenant
    ), '[]'::jsonb),
    'receivables', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', rc.id, 'branch_id', rc.branch_id, 'patient_id', rc.patient_id, 'visit_id', rc.visit_id,
        'amount', rc.amount, 'collected_amount', rc.collected_amount, 'written_off_amount', rc.written_off_amount,
        'state', rc.state, 'created_at', rc.created_at
      ) ORDER BY rc.created_at ASC, rc.id ASC)
      FROM public.receivables rc WHERE rc.tenant_id = v_tenant
    ), '[]'::jsonb),
    'journal_entries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', je.id, 'kind', je.kind, 'event', je.event, 'source_kind', je.source_kind,
        'source_id', je.source_id, 'business_date', je.business_date, 'period', je.period, 'posted_at', je.posted_at
      ) ORDER BY je.posted_at ASC, je.id ASC)
      FROM public.journal_entries je WHERE je.tenant_id = v_tenant
    ), '[]'::jsonb),
    'journal_lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', jl.id, 'entry_id', jl.entry_id, 'account_id', jl.account_id, 'branch_id', jl.branch_id,
        'debit', jl.debit, 'credit', jl.credit
      ) ORDER BY jl.id ASC)
      FROM public.journal_lines jl WHERE jl.tenant_id = v_tenant
    ), '[]'::jsonb),
    'leads', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ld.id, 'branch_id', ld.branch_id, 'source', ld.source, 'patient_id', ld.patient_id,
        'contact_name_enc', ld.contact_name_enc, 'contact_phone', ld.contact_phone, 'stage', ld.stage, 'created_at', ld.created_at
      ) ORDER BY ld.created_at ASC, ld.id ASC)
      FROM public.leads ld WHERE ld.tenant_id = v_tenant
    ), '[]'::jsonb),
    'conversations', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', cv.id, 'branch_id', cv.branch_id, 'patient_id', cv.patient_id, 'contact_wa_id', cv.contact_wa_id,
        'contact_name_enc', cv.contact_name_enc, 'state', cv.state, 'last_inbound_at', cv.last_inbound_at, 'created_at', cv.created_at
      ) ORDER BY cv.created_at ASC, cv.id ASC)
      FROM public.conversations cv WHERE cv.tenant_id = v_tenant
    ), '[]'::jsonb),
    'messages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ms.id, 'conversation_id', ms.conversation_id, 'direction', ms.direction, 'kind', ms.kind,
        'body_enc', ms.body_enc, 'status', ms.status, 'created_at', ms.created_at
      ) ORDER BY ms.created_at ASC, ms.id ASC)
      FROM public.messages ms WHERE ms.tenant_id = v_tenant
    ), '[]'::jsonb)
  );
END
$function$--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_payment_due(p_tenant uuid, p_invoice uuid)
 RETURNS TABLE(line_id uuid, code text, pay_method text, pay_bank text, amount bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH u AS (
    SELECT v.id AS version_id, c.code, v.pay_method, v.pay_bank, (array_agg(l.id ORDER BY l.id))[1] AS line_id, v.min_spend, coalesce(v.min_spend, 0) - sum(l.discount) AS floor,
           sum(greatest(0, l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id))) AS left_over
      FROM public.promo_usages x JOIN public.promo_code_versions v ON v.tenant_id = x.tenant_id AND v.id = x.version_id AND v.pay_method IS NOT NULL
      JOIN public.promo_codes c ON c.tenant_id = v.tenant_id AND c.id = v.promo_id
      JOIN public.invoice_lines l ON l.tenant_id = x.tenant_id AND l.id = x.invoice_line_id
     WHERE x.tenant_id = p_tenant AND x.invoice_id = p_invoice AND x.state = 'reserved'
     GROUP BY v.id, c.code, v.pay_method, v.pay_bank, v.min_spend)
  SELECT u.line_id, u.code, u.pay_method, u.pay_bank, greatest(CASE WHEN u.min_spend IS NULL THEN u.left_over ELSE u.floor END, 1)::bigint FROM u
   WHERE NOT EXISTS (SELECT 1 FROM public.payments_now y WHERE y.tenant_id = p_tenant AND y.invoice_id = p_invoice AND NOT y.is_simulated
                        AND public.promo_pays_with(y.method, y.details, u.pay_method, u.pay_bank) AND y.amount >= u.floor)
$function$--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_origin(p_tenant uuid, p_patient uuid, OUT cash bigint, OUT uses jsonb)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
      c := coalesce((SELECT sum(al.amount) FROM public.payment_allocations al JOIN public.payments_now y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id
                     WHERE al.tenant_id = p_tenant AND al.top_up_id = e.source_id AND y.method = 'cash'), 0);
    ELSIF e.kind = 'dp_transfer' THEN
      c := coalesce((SELECT CASE public.deposit_method_now(d.tenant_id, d.receipt_id, d.method) WHEN 'cash' THEN e.amount
                                          WHEN 'balance' THEN (uses ->> (SELECT py.id FROM public.payments py WHERE py.tenant_id = d.tenant_id AND py.receipt_id = d.receipt_id LIMIT 1)::text)::bigint END
                       FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.id = e.source_id), 0);
    ELSIF e.kind = 'from_refund' OR e.amount > 0 AND e.source_kind = 'package' THEN
      v_line := CASE WHEN e.kind = 'from_refund' THEN (SELECT r.invoice_line_id FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.id = e.source_id)
                     ELSE (SELECT pk.invoice_line_id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.id = e.source_id) END;
      SELECT * INTO s FROM public.line_paid_parts(p_tenant, v_line, uses);
      s.total := s.total - (SELECT coalesce(sum(y.amount), 0) FROM public.refunds y WHERE y.tenant_id = p_tenant AND y.invoice_line_id = v_line AND y.by_paylater AND y.state <> 'failed'); -- q-market-4
      IF s.total > 0 AND NOT (e.kind = 'from_refund' AND coalesce((SELECT r.by_paylater FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.id = e.source_id), false)) THEN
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
$function$--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.line_paid_parts(p_tenant uuid, p_line uuid, p_uses jsonb, OUT total bigint, OUT cash bigint, OUT balance bigint, OUT traced bigint)
 RETURNS record
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT coalesce(sum(x.amount), 0)::bigint, coalesce(sum(x.amount) FILTER (WHERE x.method = 'cash'), 0)::bigint, coalesce(sum(x.amount) FILTER (WHERE x.method = 'balance'), 0)::bigint,
         coalesce(sum(floor(x.amount * coalesce((p_uses ->> x.payment::text)::numeric, 0) / x.paid)) FILTER (WHERE x.method = 'balance'), 0)::bigint
    FROM (SELECT al.amount, py.method, al.payment_id AS payment, py.amount AS paid
            FROM public.payment_allocations al JOIN public.payments_now py ON py.tenant_id = al.tenant_id AND py.id = al.payment_id
           WHERE al.tenant_id = p_tenant AND al.invoice_line_id = p_line AND al.receivable_id IS NULL AND NOT al.is_simulated
          UNION ALL
          SELECT d.amount, public.deposit_method_now(d.tenant_id, d.receipt_id, d.method), (SELECT py.id FROM public.payments py WHERE py.tenant_id = d.tenant_id AND py.receipt_id = d.receipt_id LIMIT 1), d.amount
            FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.applied_line_id = p_line AND d.state = 'applied') x
$function$--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.refund_line_options(p_invoice uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
             SELECT y.method, al.amount FROM public.payment_allocations al JOIN public.payments_now y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id WHERE al.tenant_id = l.tenant_id AND al.invoice_line_id = l.id AND al.receivable_id IS NULL AND NOT al.is_simulated
             UNION ALL SELECT public.deposit_method_now(d.tenant_id, d.receipt_id, d.method), d.amount FROM public.booking_deposits d WHERE d.tenant_id = l.tenant_id AND d.applied_line_id = l.id AND d.state = 'applied') z GROUP BY z.method) m),
        'paylater', public.line_paylater_left(l.tenant_id, l.id),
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
$function$--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.deposit_refund_clinic(p_key text, p_deposit uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  IF d.is_opening THEN -- before the appointment: it may have none yet
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: opening_to_balance' USING ERRCODE = '55000';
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
  IF p ->> 'method' = 'cash' AND public.deposit_method_now(d.tenant_id, d.receipt_id, d.method) <> 'cash' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_paid_in_cash' USING ERRCODE = '55000';
  END IF;
  IF p ->> 'method' = 'edc' AND public.deposit_method_now(d.tenant_id, d.receipt_id, d.method) <> 'edc' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_paid_by_card' USING ERRCODE = '55000';
  END IF;
  IF ap.state IN ('booked','confirmed') THEN
    PERFORM public.appointment_release(ap);
    UPDATE public.appointments SET state = 'cancelled', cancel_cause = coalesce(p ->> 'cause', 'clinic'), state_reason = btrim(p ->> 'reason'), state_changed_at = clock_timestamp(), state_changed_by = a.staff_id
     WHERE tenant_id = ap.tenant_id AND id = ap.id;
    PERFORM public.appointment_changed(ap, 'AppointmentCancelled', 'appointment_cancelled_clinic', '{}'::jsonb);
  ELSIF ap.state <> 'cancelled' AND NOT EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.state = 'waiting') THEN -- P07: or the patient still chooses (stopped, moved)
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  PERFORM public.deposit_decide(d, 'refunded', 'clinic_refund', a.staff_id, a.role, p ->> 'method', p -> 'details', p ->> 'reason');
  PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'booking_deposit_refunded');
  PERFORM public.audit_append('money_correction', 'appointment', ap.id, 'success', 'clinic_cause'); -- review M1: the cause, on the appointment (state_reason above when it cancels here)
  RETURN jsonb_build_object('deposit_id', d.id, 'state', 'refunded');
END
$function$--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.deposit_desk(p_branch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_reader(p_branch);
  v_mask boolean := a.role = 'auditor';
BEGIN
  RETURN jsonb_build_object('role', a.role, 'staff_id', a.staff_id, 'deposits', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', d.id, 'branch_id', d.branch_id, 'patient', public.kasir_patient_json(d.tenant_id, d.patient_id, v_mask), 'amount', d.amount, 'method', public.deposit_method_now(d.tenant_id, d.receipt_id, d.method),
             'service', cv.name, 'starts_at', ap.starts_at, 'appointment_id', d.appointment_id, 'visit_id', v.id, 'received_at', d.received_at, 'group', g.name,
             'cause', c.cause, 'since', coalesce(c.confirmed_at, c.opened_at, d.received_at),
             'claimable', CASE WHEN g.name IN ('waiting','balance') THEN public.deposit_claimable(d) END,
             'refund_id', r.id, 'refund_state', r.state, 'asked_at', r.requested_at, 'due_at', r.requested_at + interval '7 days', 'refund_amount', r.amount,
             'forfeits', d.forfeits, 'care', CASE WHEN g.name = 'stuck' THEN public.visit_has_care(d.tenant_id, v.id) END) ORDER BY coalesce(r.requested_at, c.opened_at, ap.starts_at, d.received_at), d.id)
      FROM public.booking_deposits d
      LEFT JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
      LEFT JOIN public.catalog_versions cv ON cv.tenant_id = d.tenant_id AND cv.id = d.catalog_version_id
      LEFT JOIN public.visits v ON v.tenant_id = d.tenant_id AND v.appointment_id = d.appointment_id
      LEFT JOIN public.deposit_claims c ON c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.state <> 'closed'
      LEFT JOIN public.refunds r ON r.tenant_id = c.tenant_id AND r.id = c.refund_id AND r.state IN ('requested','approved')
      CROSS JOIN LATERAL (SELECT CASE WHEN r.id IS NOT NULL THEN 'asked' WHEN c.state = 'waiting' THEN 'waiting' WHEN c.state = 'unconfirmed' THEN 'unconfirmed'
             WHEN c.state = 'balance' THEN 'balance' WHEN d.state <> 'held' THEN NULL WHEN d.appointment_id IS NULL THEN 'imported'
             WHEN v.id IS NOT NULL AND v.closed_at IS NULL THEN 'arrived' WHEN v.id IS NOT NULL THEN 'stuck'
             -- rulebook 44: she did not come and nobody decided by closing
             WHEN ap.state IN ('booked','confirmed') AND (ap.starts_at AT TIME ZONE (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id))::date
                    < (clock_timestamp() AT TIME ZONE (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id))::date THEN 'missed' END AS name) g
     WHERE d.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR d.branch_id = a.branch_id) AND g.name IS NOT NULL
       AND (g.name <> 'balance' OR public.deposit_claimable(d) > 0
             AND NOT EXISTS (SELECT 1 FROM public.refunds pr WHERE pr.tenant_id = c.tenant_id AND pr.id = c.refund_id AND pr.state = 'paid'))), '[]'::jsonb),
    'forfeited', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'branch_id', d.branch_id, 'patient', public.kasir_patient_json(d.tenant_id, d.patient_id, v_mask), 'amount', d.amount,
             'service', cv.name, 'starts_at', ap.starts_at, 'at', d.decided_at, 'code', d.decision_code, 'by', s.display_name, 'mine', d.decided_by = a.staff_id) ORDER BY d.decided_at DESC, d.id)
      FROM public.booking_deposits d JOIN public.staff s ON s.tenant_id = d.tenant_id AND s.id = d.decided_by
      LEFT JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
      LEFT JOIN public.catalog_versions cv ON cv.tenant_id = d.tenant_id AND cv.id = d.catalog_version_id
     WHERE d.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR d.branch_id = a.branch_id) AND d.state = 'forfeited' AND d.decided_at > clock_timestamp() - interval '12 months'
       AND NOT EXISTS (SELECT 1 FROM public.deposit_corrections x WHERE x.tenant_id = d.tenant_id AND x.deposit_id = d.id)), '[]'::jsonb),
    'corrections', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'branch_id', x.branch_id, 'patient', public.kasir_patient_json(d.tenant_id, d.patient_id, v_mask), 'amount', x.amount,
             'kind', x.kind, 'reason', CASE WHEN v_mask THEN NULL ELSE x.reason END, 'at', x.decided_at, 'by', s.display_name, 'reversed_at', x.reversed_at) ORDER BY x.decided_at DESC, x.id)
      FROM public.deposit_corrections x JOIN public.booking_deposits d ON d.tenant_id = x.tenant_id AND d.id = x.deposit_id JOIN public.staff s ON s.tenant_id = x.tenant_id AND s.id = x.decided_by
     WHERE x.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) AND x.decided_at > clock_timestamp() - interval '12 months'), '[]'::jsonb));
END
$function$--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.audit_unusual_rows(t uuid, p_from date, p_to date, p_branch uuid)
 RETURNS TABLE(kind text, id uuid, at timestamp with time zone, branch_id uuid, amount bigint, by_id uuid, by_role text, ok_id uuid, ok_role text, reason text, marks text[], subject text, subject_id uuid, small boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
AS $function$
  WITH w AS (SELECT (p_from - 1)::timestamp AT TIME ZONE 'UTC' AS lo, (p_to + 2)::timestamp AT TIME ZONE 'UTC' AS hi),
  x AS (
    SELECT 'manual_discount' AS kind, l.id, i.issued_at AS at, l.branch_id, l.discount AS amount, coalesce(ap.requested_by, i.issued_by) AS by_id, coalesce(ap.requested_as, i.issued_as) AS by_role,
           ap.decided_by AS ok_id, ap.decided_as AS ok_role, coalesce(ap.request_reason, ap.decision_reason,
             (SELECT public.discount_reason_text(t, dr.reason, dr.note, dr.original_line_id, dr.waives_fee) FROM public.line_discount_reasons dr WHERE dr.tenant_id = t AND dr.invoice_line_id = l.id)) AS reason,
           CASE WHEN l.discount = l.unit_price * l.quantity THEN ARRAY['free'] WHEN l.discount * 2 >= l.unit_price * l.quantity THEN ARRAY['half'] ELSE '{}' END AS marks, 'invoice' AS subject, i.id AS subject_id, false AS small
      FROM w, public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id LEFT JOIN public.approvals ap ON ap.tenant_id = l.tenant_id AND ap.id = l.discount_approval_id
     WHERE i.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi AND l.discount_kind = 'manual' AND l.discount > 0
    UNION ALL
    -- the lower price of a printed list (0284): nobody approved it, so the owner sees what was charged less
    SELECT 'listed_price', x.id, i.issued_at, x.branch_id, (x.system_price - x.listed_price) * l.quantity, x.created_by, x.created_as, NULL, NULL, x.note, '{}', 'invoice', i.id, false
      FROM w, public.line_listed_prices x JOIN public.invoice_lines l ON l.tenant_id = x.tenant_id AND l.id = x.invoice_line_id JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
     WHERE x.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi
    UNION ALL
    -- billed at Rp0 without a discount: worth its catalog price. One made free by a discount or a promo code is listed as that, with the mark 'free'
    SELECT 'free_treatment', l.id, i.issued_at, l.branch_id, (cv.normal_price * l.quantity)::bigint, i.issued_by, i.issued_as, NULL, NULL, NULL, '{}', 'invoice', i.id, false
      FROM w, public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
     WHERE i.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi AND ci.kind = 'service' AND l.line_total = 0 AND l.discount_kind IS NULL AND l.substitution_id IS NULL
    UNION ALL
    -- started without a bill for a complaint or an incident (P06); it needed no approval
    SELECT 'free_treatment', f.id, e.started_at, f.branch_id, f.value, f.marked_by, f.marked_as, NULL, NULL, NULL, ARRAY['care'], 'visit', f.visit_id, false
      FROM w, public.visit_free_items f JOIN public.treatment_executions e ON e.tenant_id = f.tenant_id AND e.visit_id = f.visit_id AND e.plan_item_id = f.plan_item_id
     WHERE f.tenant_id = t AND f.withdrawn_at IS NULL AND e.started_at >= w.lo AND e.started_at < w.hi
    UNION ALL
    SELECT 'void', i.id, i.voided_at, i.branch_id, (SELECT coalesce(sum(l.line_total), 0)::bigint FROM public.invoice_lines l WHERE l.tenant_id = t AND l.invoice_id = i.id),
           ap.requested_by, ap.requested_as, ap.decided_by, ap.decided_as, ap.request_reason, '{}', 'invoice', i.id, false
      FROM w, public.invoices i LEFT JOIN public.approvals ap ON ap.tenant_id = i.tenant_id AND ap.id = i.void_approval_id
     WHERE i.tenant_id = t AND i.state = 'void' AND i.voided_at >= w.lo AND i.voided_at < w.hi
    UNION ALL
    SELECT 'refund', r.id, r.paid_at, r.branch_id, r.amount, r.requested_by, r.requested_as, ap.decided_by, ap.decided_as, r.reason,
           CASE WHEN r.delivered THEN ARRAY['delivered'] ELSE '{}'::text[] END
           -- another method than the bill was paid with; money that came from the patient's balance names none
           || CASE WHEN r.cause IS NULL AND r.paid_method IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.payment_allocations pa JOIN public.payments_now y ON y.tenant_id = pa.tenant_id AND y.id = pa.payment_id WHERE pa.tenant_id = t AND pa.invoice_line_id = r.invoice_line_id AND NOT pa.is_simulated AND y.method = r.paid_method)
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
    -- medicine out of the pharmacy before its bill was paid (0232). The reason can be clinical, so only its kind is told
    SELECT 'medicine_unpaid', r.id, r.released_at, r.branch_id,
           coalesce((SELECT sum(l.line_total)::bigint FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued' WHERE l.tenant_id = t AND l.dispensing_id = r.dispensing_id),
                    (SELECT (ceil(d.quantity) * coalesce((SELECT bp.price FROM public.branch_prices bp WHERE bp.tenant_id = t AND bp.branch_id = r.branch_id AND bp.item_id = si.catalog_item_id AND bp.state = 'active' AND bp.effective_from <= r.released_at
                                                           ORDER BY bp.effective_from DESC LIMIT 1), cv.normal_price))::bigint
                       FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
                       JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.item_id = si.catalog_item_id AND cv.state = 'active' WHERE d.tenant_id = t AND d.id = r.dispensing_id)),
           r.released_by, r.released_as, NULL, NULL, NULL, ARRAY[CASE r.kind WHEN 'safety' THEN 'safety' ELSE 'complaint' END], NULL, NULL, false
      FROM w, public.dispensing_releases r WHERE r.tenant_id = t AND r.released_at >= w.lo AND r.released_at < w.hi
    UNION ALL
    -- money an owner decided about their own work, because nobody else was left (N3, 51)
    SELECT 'own_decision', d.id, coalesce(d.closed_at, d.decided_at), d.branch_id, CASE WHEN d.lost_uncosted = 0 THEN d.lost_value END, d.decided_by, d.decided_as, ap.decided_by, ap.decided_as, d.reason, ARRAY['transfer'], 'transfer', d.transfer_id, false
      FROM w, public.depot_transfer_decisions d JOIN public.depot_transfers tr ON tr.tenant_id = d.tenant_id AND tr.id = d.transfer_id LEFT JOIN public.approvals ap ON ap.tenant_id = d.tenant_id AND ap.id = d.approval_id
     WHERE d.tenant_id = t AND d.kind = 'decide' AND d.lost > 0 AND d.state = 'posted' AND coalesce(ap.decided_by, d.decided_by) IN (tr.created_by, tr.closed_by)
       AND coalesce(d.closed_at, d.decided_at) >= w.lo AND coalesce(d.closed_at, d.decided_at) < w.hi
    UNION ALL
    SELECT 'own_decision', s.id, ap.decided_at, s.branch_id, s.amount, ap.requested_by, ap.requested_as, ap.decided_by, ap.decided_as, ap.decision_reason, ARRAY['merge'], NULL, NULL, false
      FROM w, public.patient_merge_shortages s JOIN public.approvals ap ON ap.tenant_id = s.tenant_id AND ap.id = s.approval_id
     WHERE s.tenant_id = t AND ap.state IN ('approved','rejected') AND ap.requested_by = ap.decided_by AND ap.decided_at >= w.lo AND ap.decided_at < w.hi
    UNION ALL
    SELECT 'deposit_exception', d.id, d.decided_at, d.branch_id, d.amount, coalesce(c.confirmed_by, d.decided_by), coalesce(c.confirmed_as, d.decided_as), NULL, NULL, coalesce(c.reason, d.decision_note, ap.state_reason),
           ARRAY[CASE WHEN coalesce(c.cause, ap.cancel_cause) = 'doctor' THEN 'doctor' ELSE 'clinic' END], NULL, NULL, false
      FROM w, public.booking_deposits d JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
      LEFT JOIN public.deposit_claims c ON c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.confirmed_at IS NOT NULL
     WHERE d.tenant_id = t AND d.decision_code IN ('clinic_cancel','clinic_refund','visit_stopped') AND c.cause IS DISTINCT FROM 'declined' AND d.decided_at >= w.lo AND d.decided_at < w.hi
    UNION ALL
    SELECT 'deposit_exception', x.id, x.decided_at, x.branch_id, x.amount, x.decided_by, x.decided_as, NULL, NULL, x.reason, ARRAY['corrected'], NULL, NULL, false
      FROM w, public.deposit_corrections x WHERE x.tenant_id = t AND x.decided_at >= w.lo AND x.decided_at < w.hi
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
    SELECT 'promo', u.id, u.consumed_at, u.branch_id, u.discount, i.issued_by, i.issued_as,
           -- q-market-5: who gave the voucher stands where the approver stands
           (SELECT pc.created_by FROM public.promo_codes pc WHERE pc.tenant_id = t AND pc.id = u.promo_id AND pc.patient_id IS NOT NULL), (SELECT pc.created_as FROM public.promo_codes pc WHERE pc.tenant_id = t AND pc.id = u.promo_id AND pc.patient_id IS NOT NULL),
           (SELECT CASE WHEN pc.patient_id IS NULL THEN 'Kode ' || pc.code ELSE 'Voucher pasien ' || pc.code || ': ' || public.voucher_reason_text(pc.voucher_reason, pc.voucher_note) END FROM public.promo_codes pc WHERE pc.tenant_id = t AND pc.id = u.promo_id),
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
$function$--> statement-breakpoint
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
$function$--> statement-breakpoint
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
$function$--> statement-breakpoint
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
               'money', g.money, 'cash', g.cash, 'given', CASE WHEN r.kind = 'goodwill' THEN public.line_given_away(l.tenant_id, l.id, r.id) END,
               'returned', r.returned_quantity, 'goods_left', r.goods_left)
        INTO v FROM public.refunds r LEFT JOIN public.invoices i ON i.tenant_id = r.tenant_id AND i.id = r.invoice_id
        LEFT JOIN public.invoice_lines l ON l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id
        LEFT JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
        LEFT JOIN LATERAL (SELECT CASE WHEN r.by_paylater THEN r.amount ELSE x.money END AS money, CASE WHEN r.by_paylater THEN 0 ELSE x.cash END AS cash
                             FROM public.refund_legs(r.tenant_id, r.patient_id, r.invoice_line_id, r.amount, r.cause) x) g ON r.state IN ('requested','approved') AND r.destination = 'cash' AND r.cause IS NOT NULL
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
$function$--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payments_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  c public.payment_charges;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  IF (NEW.method IN ('qris','va','payment_link')) <> (NEW.charge_id IS NOT NULL) OR NEW.webhook_event_id IS NOT NULL AND NEW.charge_id IS NULL THEN
    RAISE EXCEPTION 'a port payment names its charge; no other does' USING ERRCODE = '42501';
  END IF;
  -- 0356: a QRIS reference that a method correction holds pays once too; same constraint name, so the callers say the same thing
  IF NEW.method = 'qris_manual' AND EXISTS (SELECT 1 FROM public.payment_method_corrections c WHERE c.tenant_id = NEW.tenant_id AND c.method_to = 'qris_manual' AND c.state IN ('pending','approved')
       AND upper(c.details ->> 'reference') = upper(NEW.details ->> 'reference')) THEN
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
       OR (NEW.method IN ('cash','edc','transfer') AND EXISTS (SELECT 1 FROM public.balance_top_ups u WHERE u.tenant_id = NEW.tenant_id AND u.receipt_id = NEW.receipt_id
                        AND u.branch_id = NEW.branch_id AND u.patient_id = NEW.patient_id AND u.amount = NEW.amount))::int
        + (NEW.method IN ('cash','edc','transfer','qris_manual','balance') AND EXISTS (SELECT 1 FROM public.booking_deposits u WHERE u.tenant_id = NEW.tenant_id AND u.receipt_id = NEW.receipt_id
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
$function$--> statement-breakpoint
-- Why this payment's method cannot be corrected (NULL: it can). p_to NULL asks about the payment alone. The same answer at the request, at the decision and on the page.
CREATE FUNCTION public.payment_correction_blocker(p_tenant uuid, p_payment uuid, p_to text, p_details jsonb) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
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
     - coalesce((SELECT sum(g.gross) FROM public.gateway_settlements g WHERE g.tenant_id = y.tenant_id AND g.branch_id = y.branch_id AND g.method = y.method), 0) THEN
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
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payment_correction_blocker(uuid, uuid, text, jsonb) FROM PUBLIC;--> statement-breakpoint
-- Ajukan Koreksi Metode: the cashier who took the payment, while that shift is open. Same key: same answer.
CREATE FUNCTION public.payment_method_correct(p_key text, p_payment uuid, p jsonb) RETURNS uuid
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
  IF v_block IN ('online','method_fixed','shift_not_open','refunded','settled','drawer_short') THEN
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
REVOKE ALL ON FUNCTION public.payment_method_correct(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.payment_method_correct(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint
-- The payments of one receipt for the correction page: what may be corrected, why not, what waits, what was decided.
CREATE FUNCTION public.payment_correction_sheet(p_receipt uuid) RETURNS jsonb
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
      FROM public.payments_now y WHERE y.tenant_id = r.tenant_id AND y.receipt_id = r.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payment_correction_sheet(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.payment_correction_sheet(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.payment_correction_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.payment_method_corrections;
  v_block text;
BEGIN
  IF NEW.type <> 'payment_method_correction' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO c FROM public.payment_method_corrections x WHERE x.tenant_id = NEW.tenant_id AND x.approval_id = NEW.id;
  IF c.id IS NULL THEN
    RETURN NULL;
  END IF;
  PERFORM 1 FROM public.cash_shifts s WHERE s.tenant_id = c.tenant_id AND s.id = c.shift_id FOR UPDATE;
  IF NEW.state = 'approved' THEN
    v_block := CASE WHEN (SELECT y.method FROM public.payments_now y WHERE y.tenant_id = c.tenant_id AND y.id = c.payment_id) <> c.method_from THEN 'method'
                    ELSE public.payment_correction_blocker(c.tenant_id, c.payment_id, c.method_to, c.details) END;
    IF v_block IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_%', v_block USING ERRCODE = '55000';
    END IF;
    UPDATE public.payment_method_corrections SET state = 'replaced' WHERE tenant_id = c.tenant_id AND payment_id = c.payment_id AND state = 'approved';
  END IF;
  UPDATE public.payment_method_corrections SET state = NEW.state, decided_at = clock_timestamp() WHERE tenant_id = c.tenant_id AND id = c.id;
  IF NEW.state = 'approved' THEN
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (c.branch_id, 'PaymentMethodCorrected', 'payment', c.payment_id, jsonb_build_object('payment_id', c.payment_id, 'correction_id', c.id));
    PERFORM public.audit_append('money_correction', 'payment', c.payment_id, 'success', 'method_corrected');
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payment_correction_sync() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER approvals_payment_correction_sync AFTER UPDATE OF state ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.payment_correction_sync();--> statement-breakpoint
ALTER TABLE public.approvals ENABLE ALWAYS TRIGGER approvals_payment_correction_sync;--> statement-breakpoint
-- Dr the account the money really came to / Cr the one it was posted on. EDC to QRIS stays in one account (Kliring), so it posts nothing.
CREATE FUNCTION public.ledger_rule_method_corrected(p_tenant uuid, p_correction uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.payment_method_corrections;
BEGIN
  SELECT * INTO c FROM public.payment_method_corrections x WHERE x.tenant_id = p_tenant AND x.id = p_correction AND x.state IN ('approved','replaced');
  IF c.id IS NULL OR public.ledger_tender(c.method_from) = public.ledger_tender(c.method_to) THEN
    RETURN NULL;
  END IF;
  RETURN public.ledger_post(p_tenant, 'auto', 'method_corrected:' || c.id, 'PaymentMethodCorrected', 'payment_method_correction', c.id, p_event, public.tax_local_date(p_tenant, c.decided_at, c.branch_id),
    jsonb_build_array(public.jl(public.ledger_tender(c.method_to), c.branch_id, c.amount, 0), public.jl(public.ledger_tender(c.method_from), c.branch_id, 0, c.amount)), NULL, NULL, NULL);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_method_corrected(uuid, uuid, uuid) FROM PUBLIC;
