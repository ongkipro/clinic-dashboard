-- 0410_market_review_repairs: q-market
-- Repairs after the outside review of 0327, 0336, 0340, 0342 and 0358 (REVIEW-q-market.md). Expand-only: two new helpers, the rest replaces bodies.

-- ── 1. Promo terms: what one payment has to reach. ──

CREATE OR REPLACE FUNCTION public.promo_bank_key(p_bank text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  -- 'PT Bank BCA', 'bank bca' and 'B.C.A' are one bank
  SELECT replace(regexp_replace(btrim(regexp_replace(upper(coalesce(p_bank, '')), '[^A-Z0-9]+', ' ', 'g')), '^((PT|BANK) )+', ''), ' ', '')
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.promo_bill_gross(p_tenant uuid, p_invoice uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(l.unit_price * l.quantity), 0)::bigint FROM public.invoice_lines l
   WHERE l.tenant_id = p_tenant AND l.invoice_id = p_invoice AND (l.cancelled_amount = 0 OR l.cancelled_amount < l.line_total) AND NOT public.item_is_medicine(l.tenant_id, l.item_id)
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.promo_payment_due(p_tenant uuid, p_invoice uuid)
 RETURNS TABLE(line_id uuid, code text, pay_method text, pay_bank text, amount bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH bill AS (
    SELECT -- what payments can bring in: open now, and what they brought already
           (SELECT coalesce(sum(greatest(0, l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id))), 0) FROM public.invoice_lines l
             WHERE l.tenant_id = p_tenant AND l.invoice_id = p_invoice)
         + (SELECT coalesce(sum(y.amount), 0) FROM public.payments_now y WHERE y.tenant_id = p_tenant AND y.invoice_id = p_invoice AND NOT y.is_simulated) AS whole,
           (SELECT coalesce(sum(l.line_total - l.cancelled_amount), 0) FROM public.invoice_lines l
             WHERE l.tenant_id = p_tenant AND l.invoice_id = p_invoice AND NOT public.item_is_medicine(l.tenant_id, l.item_id)) AS net,
           public.promo_bill_gross(p_tenant, p_invoice) AS gross),
  u AS (
    SELECT v.id AS version_id, c.code, v.pay_method, v.pay_bank, (array_agg(l.id ORDER BY l.id))[1] AS line_id, v.min_spend,
           sum(greatest(0, l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id))) AS left_over
      FROM public.promo_usages x JOIN public.promo_code_versions v ON v.tenant_id = x.tenant_id AND v.id = x.version_id AND v.pay_method IS NOT NULL
      JOIN public.promo_codes c ON c.tenant_id = v.tenant_id AND c.id = v.promo_id
      JOIN public.invoice_lines l ON l.tenant_id = x.tenant_id AND l.id = x.invoice_line_id
     WHERE x.tenant_id = p_tenant AND x.invoice_id = p_invoice AND x.state = 'reserved'
     GROUP BY v.id, c.code, v.pay_method, v.pay_bank, v.min_spend),
  n AS (
    -- The minimum counts before the discount, the payment comes after it: the same share of the minimum as the bill keeps of its price, never more than the bill.
    -- Without a minimum: the rest of all items whose code asks for this way of paying, so one payment does not answer for two codes.
    SELECT u.*, CASE WHEN u.min_spend IS NOT NULL THEN least(bill.whole, ceil(u.min_spend * least(1, bill.net / greatest(bill.gross, 1))))
                     ELSE sum(u.left_over) FILTER (WHERE u.min_spend IS NULL) OVER (PARTITION BY u.pay_method, public.promo_bank_key(u.pay_bank)) END AS needed
      FROM u CROSS JOIN bill)
  SELECT n.line_id, n.code, n.pay_method, n.pay_bank, n.needed::bigint FROM n
   WHERE n.needed > 0
     AND NOT EXISTS (SELECT 1 FROM public.payments_now y WHERE y.tenant_id = p_tenant AND y.invoice_id = p_invoice AND NOT y.is_simulated
                        AND public.promo_pays_with(y.method, y.details, n.pay_method, n.pay_bank) AND (n.min_spend IS NULL OR y.amount >= n.needed))
$function$;--> statement-breakpoint


-- ── 2. Paylater money: the part that went to the balance is not on the line any more; a restored package keeps the way it was paid. ──

CREATE FUNCTION public.line_paylater_open(p_tenant uuid, p_line uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- paid by paylater on this line and not asked back on the line itself
  SELECT greatest(0, coalesce((SELECT sum(al.amount) FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.invoice_line_id = p_line AND al.method = 'paylater' AND NOT al.is_simulated), 0)
                   - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = p_line AND r.by_paylater AND r.state <> 'failed'), 0))::bigint
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION public.line_paylater_open(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.line_paylater_rest(p_tenant uuid, p_line uuid, p_settled bigint) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- Less what left the line without a refund (stopped treatment, closed package): balance_paylater_left follows that, paylater money first.
  -- p_settled: a refund that already moved the line and is not written yet.
  SELECT greatest(0, public.line_paylater_open(p_tenant, p_line) - greatest(0, coalesce((SELECT l.moved_to_balance FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.id = p_line), 0)
           - p_settled - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = p_line AND r.state = 'paid'), 0)))::bigint
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION public.line_paylater_rest(uuid, uuid, bigint) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.line_paylater_left(p_tenant uuid, p_line uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT public.line_paylater_rest(p_tenant, p_line, 0) $$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.balance_paylater_left(p_tenant uuid, p_patient uuid) RETURNS bigint
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_patient uuid := public.patient_canonical(p_tenant, p_patient);
  e record;
  v_left bigint := 0;
  v_moved jsonb := '{}'; -- per package or line: what already came in from it
  v_from uuid;
  v_cap bigint;
  v_in bigint;
BEGIN
  -- most patients never paid with a paylater
  IF NOT EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.method = 'paylater' AND NOT y.is_simulated) THEN
    RETURN 0;
  END IF;
  FOR e IN SELECT b.* FROM public.balance_entries b JOIN public.balance_accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
            WHERE b.tenant_id = p_tenant AND a.patient_id = v_patient ORDER BY b.seq LOOP
    v_from := NULL;
    v_cap := 0;
    IF e.source_kind IN ('package','package_substitution','package_session') THEN
      v_from := CASE e.source_kind WHEN 'package' THEN e.source_id WHEN 'package_session' THEN (SELECT s.package_id FROM public.package_sessions s WHERE s.tenant_id = p_tenant AND s.id = e.source_id)
                                  ELSE (SELECT u.package_id FROM public.package_substitutions u WHERE u.tenant_id = p_tenant AND u.id = e.source_id) END;
      -- a package the clinic brought back was paid with the money of the one before it
      v_from := coalesce((SELECT pk.restored_from_id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.id = v_from), v_from);
      v_cap := coalesce((SELECT sum(public.line_paylater_open(p_tenant, x.id)) FROM (
                 SELECT pk.invoice_line_id AS id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.id = v_from AND pk.invoice_line_id IS NOT NULL
                 UNION SELECT l.id FROM public.package_substitutions u JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.substitution_id = u.id
                        WHERE u.tenant_id = p_tenant AND u.package_id IN (SELECT pk.id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND v_from IN (pk.id, pk.restored_from_id))) x), 0);
    ELSIF e.source_kind = 'treatment_execution' THEN -- the line that interrupted_to_balance took it from
      SELECT l.id, public.line_paylater_open(p_tenant, l.id) INTO v_from, v_cap
        FROM public.treatment_executions t JOIN public.invoices i ON i.tenant_id = t.tenant_id AND i.visit_id = t.visit_id AND i.state = 'issued'
        JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
       WHERE t.tenant_id = p_tenant AND t.id = e.source_id AND l.moved_to_balance > (SELECT coalesce(sum(r.amount), 0) FROM public.refunds r WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state = 'paid')
         AND (l.plan_item_id = t.plan_item_id OR l.plan_item_id IS NULL AND l.item_id = public.package_plan_service(p_tenant, t.plan_item_id))
       ORDER BY (l.plan_item_id IS NOT NULL) DESC, 2 DESC, l.id LIMIT 1;
    END IF;
    IF v_from IS NOT NULL THEN
      v_in := coalesce((v_moved ->> v_from::text)::bigint, 0);
      v_cap := CASE WHEN e.amount > 0 THEN least(e.amount, greatest(0, coalesce(v_cap, 0) - v_in)) ELSE -least(-e.amount, v_in) END; -- below nothing: the package was restored
      v_moved := v_moved || jsonb_build_object(v_from::text, v_in + v_cap);
      v_left := v_left + v_cap;
    ELSIF e.kind = 'cash_refund' AND EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.cash_entry_id = e.id AND r.kind = 'balance' AND r.by_paylater) THEN
      v_left := v_left + e.amount;
    END IF;
    v_left := least(greatest(0, v_left), e.balance_after);
  END LOOP;
  RETURN greatest(0, v_left - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.patient_id = v_patient AND r.kind = 'balance'
                                           AND r.by_paylater AND r.state IN ('requested','approved')), 0));
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.refunds_paylater() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_left bigint;
BEGIN
  NEW.by_paylater := NULL;
  IF NEW.command_key LIKE 'take\_off%' OR NEW.invoice_line_id IS NULL AND NEW.kind IS DISTINCT FROM 'balance' THEN -- Batalkan Item: money of that item, which invoice_line_take_off decides
    RETURN NEW;
  END IF;
  -- a DP the patient asks back (deposit_choose) is never paylater money
  IF NEW.invoice_line_id IS NULL AND EXISTS (
       SELECT 1 FROM public.deposit_claims c JOIN public.booking_deposits d ON d.tenant_id = c.tenant_id AND d.id = c.deposit_id
         LEFT JOIN public.refunds r ON r.tenant_id = c.tenant_id AND r.id = c.refund_id
        WHERE c.tenant_id = NEW.tenant_id AND public.patient_canonical(d.tenant_id, d.patient_id) = NEW.patient_id AND d.state = 'moved_to_balance'
          AND (r.id IS NULL OR r.state = 'failed') AND public.deposit_claimable(d) = NEW.amount)
     -- and only while the balance holds that much other money
     AND NEW.amount <= (SELECT b.balance FROM public.balance_accounts b WHERE b.tenant_id = NEW.tenant_id AND b.patient_id = NEW.patient_id)
                     - (SELECT coalesce(sum(r.amount), 0) FROM public.refunds r WHERE r.tenant_id = NEW.tenant_id AND r.patient_id = NEW.patient_id AND r.kind = 'balance' AND r.state IN ('requested','approved'))
                     - public.balance_paylater_left(NEW.tenant_id, NEW.patient_id) THEN
    RETURN NEW;
  END IF;
  v_left := CASE WHEN NEW.invoice_line_id IS NULL THEN public.balance_paylater_left(NEW.tenant_id, NEW.patient_id) -- Cairkan Saldo
                 ELSE public.line_paylater_rest(NEW.tenant_id, NEW.invoice_line_id, CASE WHEN NEW.state = 'paid' THEN NEW.amount ELSE 0 END) END;
  IF v_left = 0 THEN
    RETURN NEW;
  END IF;
  IF NEW.destination <> 'cash' THEN
    -- the consultation fee takes it whole (rulebook 24): nothing goes back, and nothing stays on the balance
    IF NEW.invoice_line_id IS NOT NULL AND coalesce(NEW.cause, 'patient') = 'patient'
       AND (EXISTS (SELECT 1 FROM public.consultation_fees f WHERE f.tenant_id = NEW.tenant_id AND f.recharge_refund_id = NEW.id AND f.deducted >= NEW.amount)
            OR NEW.state = 'requested' AND (public.consultation_recharge_due(NEW.tenant_id, NEW.invoice_line_id, NEW.amount)).fee_amount >= NEW.amount) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paylater_not_to_balance' USING ERRCODE = '55000';
  END IF;
  IF NEW.amount > v_left THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN NEW.invoice_line_id IS NULL THEN 'paylater_saldo_first' ELSE 'paylater_first' END USING ERRCODE = '55000';
  END IF;
  NEW.by_paylater := true;
  RETURN NEW;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.refund_legs(p_tenant uuid, p_patient uuid, p_line uuid, p_amount bigint, p_cause text, OUT money bigint, OUT cash bigint) RETURNS record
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
  -- q-market-4: the paylater part has its own way back, asked or not; what follows shares out the other money
  s.total := s.total - (SELECT coalesce(sum(al.amount), 0) FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.invoice_line_id = p_line AND al.method = 'paylater' AND NOT al.is_simulated);
  v_from := greatest(0, (SELECT l.moved_to_balance FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.id = p_line)
                      - (SELECT coalesce(sum(y.amount), 0) FROM public.refunds y WHERE y.tenant_id = p_tenant AND y.invoice_line_id = p_line AND y.by_paylater AND y.state = 'paid')
                      - (public.line_paylater_open(p_tenant, p_line) - public.line_paylater_left(p_tenant, p_line)));
  v_to := least(s.total, v_from + p_amount);
  IF s.total <= 0 THEN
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
  v_later bigint;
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
      -- q-market-4: paylater money is not cash; of a package it comes to the balance first (balance_paylater_left)
      v_later := (SELECT coalesce(sum(al.amount), 0) FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.invoice_line_id = v_line AND al.method = 'paylater' AND NOT al.is_simulated);
      s.total := s.total - v_later;
      v_later := CASE WHEN e.kind = 'from_refund' THEN 0 ELSE v_later END;
      IF s.total > 0 AND NOT (e.kind = 'from_refund' AND coalesce((SELECT r.by_paylater FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.id = e.source_id), false)) THEN
        m := coalesce((v_moved ->> v_line::text)::numeric, 0);
        c := greatest(0, floor((s.cash + s.traced) * greatest(0, least(s.total, m + e.amount - v_later)) / s.total) - floor((s.cash + s.traced) * greatest(0, least(s.total, m - v_later)) / s.total));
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
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.refund_request(p_key text, p_line uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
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
  v_abs uuid[] := '{}'; -- waiting money refunds the consultation fee takes whole once this refund to balance is paid
  v_abs_sum bigint := 0;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'amount' - 'destination' - 'reason' - 'returned_quantity' - 'cause' - 'complaint_id' - 'patient_agreed' - 'goods_left' - 'account' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,12}$'
     OR coalesce(p ->> 'destination', 'balance') NOT IN ('balance','cash') OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500
     OR p ? 'returned_quantity' AND (jsonb_typeof(p -> 'returned_quantity') IS DISTINCT FROM 'number' OR (p ->> 'returned_quantity') !~ '^[1-9]\d{0,4}$')
     OR coalesce(p ->> 'cause', 'patient') NOT IN ('clinic','doctor','patient') OR p ? 'complaint_id' AND coalesce(p ->> 'complaint_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
     OR p ? 'patient_agreed' AND jsonb_typeof(p -> 'patient_agreed') <> 'boolean' OR p ? 'goods_left' AND (jsonb_typeof(p -> 'goods_left') <> 'boolean' OR NOT p ? 'returned_quantity') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund' USING ERRCODE = '22023';
  END IF;
  IF p_key LIKE 'take\_off%' THEN -- the keys of Batalkan Item, which refunds_paylater trusts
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
    IF r.invoice_line_id IS DISTINCT FROM p_line OR r.amount <> v_amount OR r.destination <> v_dest OR coalesce(r.cause, v_cause) <> v_cause THEN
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
  -- be absorbed whole by the re-charge gives its room to this one. It is failed when this one is paid (below, or at its approval), never by a request.
  IF v_dest = 'balance' AND v_cause = 'patient' THEN
    v_abs := public.refund_absorbed(l.tenant_id, l.id, v_amount);
    v_abs_sum := coalesce((SELECT sum(x.amount) FROM public.refunds x WHERE x.tenant_id = l.tenant_id AND x.id = ANY (v_abs)), 0);
  END IF;
  v_room := public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id) + v_abs_sum;
  IF v_amount > v_room THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_above_paid' USING ERRCODE = '55000';
  END IF;
  IF v_dest = 'cash' AND public.line_paylater_left(l.tenant_id, l.id) = 0 AND (SELECT x.money FROM public.refund_legs(l.tenant_id, i.patient_id, l.id, v_amount, v_cause) x) <= 0 THEN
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
  -- A refund that still waits already holds the undelivered units it was asked for.
  v_delivered := v_qty IS NOT NULL OR v_amount > (SELECT x.gross_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x)
                   - (SELECT coalesce(sum(y.amount), 0) FROM public.refunds y WHERE y.tenant_id = l.tenant_id AND y.invoice_line_id = ANY (public.line_group(l.tenant_id, l.id))
                         AND y.state IN ('requested','approved') AND NOT y.delivered AND y.id <> ALL (v_abs))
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
                 WHEN NOT v_delivered AND (v_amount = v_room AND public.refund_reserved(l.tenant_id, l.id) = v_abs_sum -- the rest of the line, with no other part waiting
                                              OR v_units >= 1 AND v_amount BETWEEN floor(l.line_total::numeric * v_units / l.quantity) AND ceil(l.line_total::numeric * v_units / l.quantity))
                 THEN 'undelivered' ELSE 'goodwill' END;
  v_ask := v_dest = 'cash' OR v_kind = 'harm' AND a.role <> 'owner'
           OR v_kind = 'goodwill' AND NOT coalesce((SELECT public.discount_within_limit(a.role, v.price, v.given + v_amount, clock_timestamp()) FROM public.line_left_value(l.tenant_id, l.id, v_abs[1]) v), false);
  -- 0357: goodwill was measured against more units than stay after this one
  IF NOT v_ask AND a.role <> 'owner' AND v_kind IN ('undelivered','returned') THEN
    v_ask := public.goodwill_outgrown(l.tenant_id, l.id, v_amount, v_units, v_abs, clock_timestamp());
  END IF;
  IF NOT v_ask THEN
    PERFORM public.refund_absorb(l.tenant_id, v_abs);
  ELSIF v_amount > v_room - v_abs_sum THEN -- it only waits: the other refund keeps its room
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_above_paid' USING ERRCODE = '55000';
  END IF;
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

CREATE OR REPLACE FUNCTION public.balance_payout_request(p_key text, p_patient uuid, p_branch uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  r public.refunds;
  v_branch uuid := coalesce(a.branch_id, p_branch);
BEGIN
  IF p_key IS NULL OR p_key LIKE 'take\_off%' OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'amount' - 'cause' - 'reason' - 'account' <> '{}'::jsonb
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
  -- and what is open now: money that went back after that day is not paid out any more
  v_open := least(v_open, coalesce((SELECT sum(y.amount) FROM public.payments_now y WHERE y.tenant_id = a.tenant_id AND y.branch_id = v_branch AND y.method = v_method
                        AND NOT y.is_simulated), 0)
          - coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.branch_id = v_branch AND d.state = 'refunded'
                        AND d.refund_method = v_method), 0)
          + CASE WHEN v_method = 'paylater' THEN coalesce((SELECT sum(z.amount) FROM (SELECT r.branch_id, r.paid_at, b.amount FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id WHERE r.tenant_id = a.tenant_id AND r.state = 'paid' AND r.paid_method = 'paylater') z WHERE z.branch_id = v_branch), 0) ELSE 0 END
          - coalesce((SELECT sum(x.gross) FROM public.gateway_settlements x WHERE x.tenant_id = a.tenant_id AND x.branch_id = v_branch AND x.method = v_method), 0));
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
$function$;--> statement-breakpoint


-- ── 3. Vouchers and Diajak oleh: one thank-you per friend, never for oneself, and a visit paid by its DP is a paid visit. ──

CREATE OR REPLACE FUNCTION public.patient_first_paid_visit(p_tenant uuid, p_patient uuid) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT min(x.at) FROM (
    SELECT y.received_at AS at FROM public.invoices i JOIN public.payments y ON y.tenant_id = i.tenant_id AND y.invoice_id = i.id AND NOT y.is_simulated
     WHERE i.tenant_id = p_tenant AND i.patient_id = ANY (public.patient_cluster(p_tenant, p_patient)) AND i.visit_id IS NOT NULL AND i.state = 'issued'
    UNION ALL -- the DP that paid the bill
    SELECT i.issued_at FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
      JOIN public.booking_deposits d ON d.tenant_id = l.tenant_id AND d.applied_line_id = l.id AND d.state = 'applied'
     WHERE i.tenant_id = p_tenant AND i.patient_id = ANY (public.patient_cluster(p_tenant, p_patient)) AND i.visit_id IS NOT NULL AND i.state = 'issued') x
$$;--> statement-breakpoint

CREATE FUNCTION public.referral_thanked(p_tenant uuid, p_friend uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- one thank-you per friend, whichever record (lead, patient, a merged number) it was given on
  SELECT EXISTS (SELECT 1 FROM public.promo_codes c JOIN public.patient_referrals r ON r.tenant_id = c.tenant_id AND r.id = c.referral_id
                  WHERE c.tenant_id = p_tenant AND c.active AND public.referral_patient(r) = public.patient_canonical(p_tenant, p_friend))
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION public.referral_thanked(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.referral_record(p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  r public.patient_referrals;
  l public.leads;
  v_patient uuid;
  v_inviter uuid;
  v_know boolean;
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','manager','fo_cashier','central_cs','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not record a referral' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('new_booking') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: referrals are not available now' USING ERRCODE = '42501';
  END IF;
  SELECT x.id INTO v_id FROM public.patient_referrals x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'patient_id' - 'lead_id' - 'inviter_id' - 'may_know' <> '{}'::jsonb
     OR num_nonnulls(p ->> 'patient_id', p ->> 'lead_id') <> 1 OR coalesce(jsonb_typeof(p -> 'may_know'), 'null') NOT IN ('null','boolean')
     OR EXISTS (SELECT 1 FROM jsonb_each_text(p - 'may_know') e WHERE e.value IS NOT NULL AND e.value !~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: referral' USING ERRCODE = '22023';
  END IF;
  v_know := coalesce((p ->> 'may_know')::boolean, false);
  IF p ->> 'lead_id' IS NOT NULL THEN
    SELECT * INTO l FROM public.leads x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'lead_id')::uuid FOR UPDATE;
    IF l.id IS NULL OR a.role NOT IN ('central_cs','bc','manager') OR a.branch_id IS NOT NULL AND l.branch_id IS NOT NULL AND l.branch_id <> a.branch_id THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: lead not found' USING ERRCODE = 'P0002';
    END IF;
    IF l.source <> 'referral' OR l.lost_reason IS NOT DISTINCT FROM 'minta_dihapus' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: referral_source' USING ERRCODE = '22023';
    END IF;
    v_patient := public.patient_canonical(a.tenant_id, l.patient_id);
    SELECT * INTO r FROM public.patient_referrals x WHERE x.tenant_id = a.tenant_id AND x.state = 'active' AND (x.lead_id = l.id OR public.referral_patient(x) = v_patient)
     ORDER BY (x.patient_id IS NULL), x.recorded_at DESC LIMIT 1;
  ELSE
    IF a.role = 'bc' THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: role may not record a referral' USING ERRCODE = '42501';
    END IF;
    PERFORM 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'patient_id')::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
    END IF;
    v_patient := public.patient_canonical(a.tenant_id, (p ->> 'patient_id')::uuid);
    -- the one written on the patient, else the one on the lead they came from
    SELECT * INTO r FROM public.patient_referrals x WHERE x.tenant_id = a.tenant_id AND x.state = 'active' AND public.referral_patient(x) = v_patient ORDER BY (x.patient_id IS NULL), x.recorded_at DESC LIMIT 1;
  END IF;
  IF p ->> 'inviter_id' IS NOT NULL THEN
    PERFORM 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'inviter_id')::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: inviter not found' USING ERRCODE = 'P0002';
    END IF;
    v_inviter := public.patient_canonical(a.tenant_id, (p ->> 'inviter_id')::uuid);
  END IF;
  IF v_inviter IS NOT DISTINCT FROM v_patient AND v_patient IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: referral_self' USING ERRCODE = '22023';
  END IF;
  IF r.id IS NOT NULL AND (EXISTS (SELECT 1 FROM public.promo_codes c WHERE c.tenant_id = a.tenant_id AND c.referral_id = r.id AND c.active) OR public.referral_thanked(a.tenant_id, v_patient)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: referral_thanked' USING ERRCODE = '55000';
  END IF;
  IF v_inviter IS DISTINCT FROM public.patient_canonical(a.tenant_id, r.inviter_id) AND v_inviter IS NOT NULL AND v_patient IS NOT NULL AND public.patient_first_paid_visit(a.tenant_id, v_patient) IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: referral_not_new' USING ERRCODE = '55000';
  END IF;
  IF r.id IS NOT NULL THEN
    IF v_inviter = public.patient_canonical(a.tenant_id, r.inviter_id) AND v_know = r.may_know THEN
      RETURN r.id;
    END IF;
    UPDATE public.patient_referrals SET state = 'superseded', superseded_at = clock_timestamp() WHERE tenant_id = r.tenant_id AND state = 'active'
       AND (id = r.id OR lead_id = l.id OR public.referral_patient(patient_referrals) = v_patient); -- a person has one, also after a merge
  END IF;
  IF v_inviter IS NULL THEN
    IF r.id IS NOT NULL THEN
      PERFORM public.audit_append('settings_change', 'patient_referral', r.id, 'success', 'referral_removed');
    END IF;
    RETURN r.id;
  END IF;
  INSERT INTO public.patient_referrals (tenant_id, branch_id, patient_id, lead_id, inviter_id, may_know, recorded_by, recorded_as, command_key)
  VALUES (a.tenant_id, a.branch_id, CASE WHEN l.id IS NULL THEN v_patient END, l.id, v_inviter, v_know, a.staff_id, a.role, p_key) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'patient_referral', v_id, 'success', 'referral_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.referral_of(p_patient uuid, p_lead uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  l public.leads;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','manager','fo_cashier','central_cs','bc') OR a.role = 'bc' AND p_lead IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read a referral' USING ERRCODE = '42501';
  END IF;
  IF p_lead IS NOT NULL THEN
    SELECT * INTO l FROM public.leads x WHERE x.tenant_id = a.tenant_id AND x.id = p_lead;
    IF l.id IS NULL OR a.role NOT IN ('central_cs','bc','manager') OR a.branch_id IS NOT NULL AND l.branch_id IS NOT NULL AND l.branch_id <> a.branch_id THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: lead not found' USING ERRCODE = 'P0002';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN (SELECT jsonb_build_object('id', r.id, 'inviter_id', x.id, 'name', x.full_name, 'mrn', x.mrn, 'may_know', r.may_know, 'recorded_at', r.recorded_at)
            FROM public.patient_referrals r JOIN public.patients x ON x.tenant_id = r.tenant_id AND x.id = public.patient_canonical(r.tenant_id, r.inviter_id)
           WHERE r.tenant_id = a.tenant_id AND r.state = 'active' AND (CASE WHEN p_lead IS NOT NULL THEN r.lead_id = p_lead OR public.referral_patient(r) = public.patient_canonical(a.tenant_id, l.patient_id) ELSE public.referral_patient(r) = public.patient_canonical(a.tenant_id, p_patient) END)
           ORDER BY (r.patient_id IS NULL), r.recorded_at DESC LIMIT 1);
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.referral_counts(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','marketing'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN (SELECT jsonb_build_object('brought', count(DISTINCT coalesce(x.patient, x.lead_id)), 'paid', count(DISTINCT x.patient) FILTER (WHERE public.patient_first_paid_visit(a.tenant_id, x.patient) IS NOT NULL))
            FROM (SELECT public.referral_patient(r) AS patient, r.lead_id FROM public.patient_referrals r
                   WHERE r.tenant_id = a.tenant_id AND r.state = 'active' AND public.referral_patient(r) IS DISTINCT FROM public.patient_canonical(r.tenant_id, r.inviter_id) AND (a.branch_id IS NULL OR r.branch_id = a.branch_id)
                     AND public.tax_local_date(a.tenant_id, r.recorded_at, r.branch_id) BETWEEN p_from AND p_to) x);
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.voucher_give(p_key text, p_patient uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  c public.promo_codes;
  r public.patient_referrals;
  v_patient uuid;
  v_branches uuid[];
  v_amount bigint;
  v_min bigint;
  v_cap smallint;
  v_set jsonb;
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
  v_to date;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  v_set := public.setting_value_at('SET-12', NULL, clock_timestamp()); -- after the lock: a limit changed a moment ago holds
  IF a.role NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not give a voucher' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('cashier') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the cashier is not available now' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.promo_codes x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF c.id IS NOT NULL THEN
    RETURN jsonb_build_object('voucher_id', c.id, 'code', c.code);
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,120}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'amount' - 'reason' - 'note' - 'valid_to' - 'branch_ids' - 'min_spend' - 'referral_id' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^\d{1,13}$'
     OR coalesce(jsonb_typeof(p -> 'min_spend'), 'null') <> 'null' AND (jsonb_typeof(p -> 'min_spend') <> 'number' OR (p ->> 'min_spend') !~ '^\d{1,13}$')
     OR coalesce(p ->> 'valid_to', '') !~ '^\d{4}-\d{2}-\d{2}$' OR coalesce(jsonb_typeof(p -> 'branch_ids'), 'array') <> 'array'
     OR coalesce(p ->> 'referral_id', '00000000-0000-0000-0000-000000000000') !~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(p -> 'branch_ids', '[]'::jsonb)) x WHERE x !~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher' USING ERRCODE = '22023';
  END IF;
  v_amount := (p ->> 'amount')::bigint;
  v_min := (p ->> 'min_spend')::bigint;
  BEGIN
    v_to := (p ->> 'valid_to')::date;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher_date' USING ERRCODE = '22023';
  END;
  IF v_to NOT BETWEEN v_today AND v_today + 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher_date' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p ->> 'reason', '') NOT IN ('maaf','ulang_tahun','terima_kasih','ajak_teman','lain') OR p ->> 'reason' = 'lain' AND length(btrim(coalesce(p ->> 'note', ''))) < 3 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher_reason' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_patient := public.patient_canonical(a.tenant_id, p_patient);
  v_branches := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(p -> 'branch_ids', '[]'::jsonb)) x);
  IF EXISTS (SELECT 1 FROM unnest(v_branches) x WHERE NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = x)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  -- rule 39 holds when it is given too: a manager gives within SET-12 and at the own branch; above it the owner gives
  IF a.role = 'manager' THEN
    v_cap := least(coalesce((v_set ->> 'manajer_persen')::int, 10), 100);
    IF v_cap < 1 OR v_amount > coalesce((v_set ->> 'manajer_rupiah')::bigint, 500000) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: voucher_limit' USING ERRCODE = '42501';
    END IF;
    v_branches := ARRAY[a.branch_id];
  END IF;
  IF (p ->> 'reason' = 'ajak_teman') IS DISTINCT FROM (p ->> 'referral_id' IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher_reason' USING ERRCODE = '22023';
  END IF;
  IF p ->> 'referral_id' IS NOT NULL THEN
    SELECT * INTO r FROM public.patient_referrals x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'referral_id')::uuid AND x.state = 'active' FOR UPDATE;
    IF r.id IS NULL OR public.patient_canonical(a.tenant_id, r.inviter_id) <> v_patient OR public.referral_patient(r) = v_patient THEN -- a merge can make both one person
      RAISE EXCEPTION 'ERR_NOT_FOUND: referral not found' USING ERRCODE = 'P0002';
    END IF;
    IF NOT r.may_know OR public.patient_first_paid_visit(a.tenant_id, public.referral_patient(r)) IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: referral_not_ready' USING ERRCODE = '55000';
    END IF;
    IF public.referral_thanked(a.tenant_id, public.referral_patient(r)) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: referral_thanked' USING ERRCODE = '55000';
    END IF;
  END IF;
  BEGIN
    INSERT INTO public.promo_codes (tenant_id, code, quota, command_key, created_by, created_as, patient_id, voucher_reason, voucher_note, referral_id)
    VALUES (a.tenant_id, 'VCR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)), 1, p_key, a.staff_id, a.role, v_patient, p ->> 'reason', NULLIF(btrim(coalesce(p ->> 'note', '')), ''), r.id)
    RETURNING * INTO c;
    INSERT INTO public.promo_code_versions (tenant_id, promo_id, version, valid_from, valid_to, discount_kind, discount_value, item_ids, branch_ids, min_spend, cap_pct, command_key, created_by, created_as)
    VALUES (a.tenant_id, c.id, 1, v_today, v_to, 'rupiah', v_amount, '{}', v_branches, v_min, v_cap, p_key || ':v1', a.staff_id, a.role);
  EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'patient_voucher', c.id, 'success', 'voucher_given');
  RETURN jsonb_build_object('voucher_id', c.id, 'code', c.code);
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.patient_vouchers(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_patient uuid;
  v_set jsonb := public.setting_value_at('SET-12', NULL, clock_timestamp());
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','manager','fo_cashier','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read vouchers' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_patient := public.patient_canonical(a.tenant_id, p_patient);
  RETURN jsonb_build_object('can_give', a.role IN ('owner','manager'), 'today', v_today,
    'limit', CASE WHEN a.role = 'manager' THEN jsonb_build_object('rupiah', coalesce((v_set ->> 'manajer_rupiah')::bigint, 500000), 'percent', coalesce((v_set ->> 'manajer_persen')::int, 10)) END,
    -- a text may only be sent to who agreed to promo messages; otherwise it is printed at the counter
    'may_send', public.promo_allowed(a.tenant_id, v_patient),
    'branches', CASE WHEN a.role = 'owner' THEN (SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id) FROM public.branches b WHERE b.tenant_id = a.tenant_id) ELSE '[]'::jsonb END,
    'friends', CASE WHEN a.role IN ('owner','manager') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('referral_id', r.id, 'name', f.full_name, 'mrn', f.mrn) ORDER BY r.recorded_at, r.id)
        FROM public.patient_referrals r JOIN public.patients f ON f.tenant_id = r.tenant_id AND f.id = public.referral_patient(r)
       WHERE r.tenant_id = a.tenant_id AND r.state = 'active' AND r.may_know AND r.inviter_id = ANY (public.patient_cluster(a.tenant_id, v_patient))
         AND public.patient_first_paid_visit(r.tenant_id, f.id) IS NOT NULL
         AND f.id <> v_patient AND NOT public.referral_thanked(r.tenant_id, f.id)
         AND NOT EXISTS (SELECT 1 FROM public.patient_referrals o WHERE o.tenant_id = r.tenant_id AND o.state = 'active' AND o.may_know AND o.id < r.id
                            AND o.inviter_id = ANY (public.patient_cluster(a.tenant_id, v_patient)) AND public.referral_patient(o) = f.id)), '[]'::jsonb) ELSE '[]'::jsonb END,
    'vouchers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'amount', v.discount_value, 'cap_pct', v.cap_pct, 'min_spend', v.min_spend, 'valid_to', v.valid_to,
          'reason', public.voucher_reason_text(c.voucher_reason, c.voucher_note), 'given_by', s.display_name, 'given_at', c.created_at,
          'branches', coalesce((SELECT jsonb_agg(b.name ORDER BY b.name) FROM public.branches b WHERE b.tenant_id = v.tenant_id AND b.id = ANY (v.branch_ids)), '[]'::jsonb),
          'state', CASE WHEN c.used > 0 THEN 'used' WHEN NOT c.active THEN 'withdrawn' WHEN v.valid_to < v_today THEN 'expired' ELSE 'active' END,
          'can_withdraw', c.used = 0 AND c.active AND (a.role = 'owner' OR a.role = 'manager' AND c.created_as = 'manager' AND a.branch_id = ANY (v.branch_ids))) ORDER BY c.created_at DESC, c.id DESC)
        FROM public.promo_codes c JOIN public.promo_code_versions v ON v.tenant_id = c.tenant_id AND v.promo_id = c.id JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.created_by
       WHERE c.tenant_id = a.tenant_id AND c.patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient))), '[]'::jsonb));
END
$$;
