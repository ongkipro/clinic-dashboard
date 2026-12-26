-- 0634_outside_review_g: latervisit. Expand-only; R3 money, REVIEW_REQUIRED. What held of the outside reviews of 0632, 0633 and of the earlier forms of this file (REVIEW-batch-1225-g.md
-- in the working notes). The lines of one service on one visit share their units (line_group). Four rules keep the rare situations away, so that no formula has to know them:
--   A. one refund of a line group waits at a time;   B. a refund is asked when all its bills are received, at different prices on the line that has the units;
--   C. after a refund a new bill of the same service or product comes when nothing of the old ones is left to give and no refund waits;
--   D. a refund leaves what a treatment under way will use, and while it waits a treatment starts only on what the refund leaves, at different prices none does (line_units_left).
-- refunds_alone holds A, B and D, balance_moves_alone A, B and D for the money of a stopped treatment, invoice_lines_rebill C; every command that writes these rows has the lock of the clinic
-- (tenant_actor_lock). None of them stops a payment, a finish, a stop, a refusal, a withdrawal or the voiding of a bill. No clinic is live: rows of before get today's figures, no
-- moment of change is kept. line_group_state, which replays the group with these helpers, stands in 0641.
-- How many of p_units units, which cost p_worth together, the money p_held still pays. Half a unit is hers; less than Rp100, or a tenth of a cheap price, is rounding and no unit.
CREATE FUNCTION public.units_paid(p_units numeric, p_worth numeric, p_held numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_units <= 0 OR p_worth <= 0 OR p_held >= p_worth THEN p_units ELSE greatest(0, ceil((p_held - least(99, p_worth / p_units / 10)) * p_units / p_worth)) END
$$;
--> statement-breakpoint
-- The price of the p_units units after the first p_from: oldest line first. Counted from the start of the line, so a price that does not divide leaves nothing: the last units take the rest.
CREATE OR REPLACE FUNCTION public.line_units_price(p_tenant uuid, p_lines uuid[], p_from numeric, p_units numeric, p_at timestamptz, OUT net bigint, OUT gross bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH o AS (SELECT l.line_total, l.line_total - l.vat_amount AS net, l.quantity, s.ord,
                    greatest(0, l.quantity - coalesce((SELECT sum(t.quantity) FROM public.invoice_line_take_offs t WHERE t.tenant_id = l.tenant_id AND t.invoice_line_id = l.id AND t.taken_at <= p_at), 0)) AS units
               FROM unnest(p_lines) WITH ORDINALITY s(id, ord) JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = s.id),
       w AS (SELECT o.*, coalesce(sum(o.units) OVER (ORDER BY o.ord ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS start FROM o),
       x AS (SELECT w.*, greatest(0, least(w.units, p_from - w.start)) AS a, greatest(0, least(w.units, p_from + p_units - w.start)) AS b FROM w)
  SELECT coalesce(sum(floor(x.net * x.b / x.quantity) - floor(x.net * x.a / x.quantity)), 0)::bigint, coalesce(sum(floor(x.line_total * x.b / x.quantity) - floor(x.line_total * x.a / x.quantity)), 0)::bigint FROM x
$$;
--> statement-breakpoint
-- Do these lines have one price for a unit? Rp1 apart by a price that does not divide is one; a free one beside a paid one is not.
CREATE FUNCTION public.line_group_one_price(p_tenant uuid, p_lines uuid[]) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(max(floor(l.line_total::numeric / l.quantity)) <= min(ceil(l.line_total::numeric / l.quantity)), true) FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.id = ANY (p_lines)
$$;
--> statement-breakpoint
-- The units of these lines that no refund took by p_at (p_line, p_amount: one more, that waits, as if it were paid) and no treatment used; of a refund for something given only what it took of the
-- money held. p_held: and that this money still pays, the cheapest first, so that no unit is lost while money for it is there; those free of charge stay. Each refund is counted on its own line:
-- refunds_alone lets none stand on a line whose units are used while a unit at another price is left. own, other: what can still be asked on p_line, and on the
-- other lines, for the units left there: their price, no more than what stays of the line after its refunds and the units given (can). Of p_line itself
-- moved_to_balance does not count: refund_settle has raised it already when a refund is written down as paid at once.
CREATE FUNCTION public.line_units_counted(p_tenant uuid, p_lines uuid[], p_taken numeric, p_at timestamptz, p_held numeric, p_line uuid, p_amount bigint, OUT units numeric, OUT own numeric, OUT other numeric)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_held IS NULL OR coalesce(sum(z.kept), 0) <= p_taken THEN coalesce(sum(z.kept), 0) - p_taken ELSE sum(public.units_paid(z.n, z.n * z.price, p_held - z.before)) END,
         coalesce(sum(z.can) FILTER (WHERE z.id = p_line), 0), coalesce(sum(z.can) FILTER (WHERE z.id <> p_line), 0)
    FROM (SELECT x.*, ceil(greatest(0, least(x.n * x.price, x.stays - (x.kept - x.n) * x.price, CASE WHEN x.id <> p_line THEN x.room END))) AS can,
                 coalesce(sum(x.n * x.price) OVER (ORDER BY x.price, x.ord ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before
            FROM (SELECT y.*, greatest(0, least(y.kept, sum(y.kept) OVER (ORDER BY y.ord) - p_taken)) AS n -- not used yet, oldest first
                    FROM (SELECT s.ord, l.id, l.line_total::numeric / l.quantity AS price, l.line_total - l.cancelled_amount - l.moved_to_balance AS room, m.stays, public.units_paid(l.quantity, l.line_total, m.stays) AS kept
                            FROM unnest(p_lines) WITH ORDINALITY s(id, ord) JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = s.id
                           CROSS JOIN LATERAL (SELECT l.line_total - l.cancelled_amount - CASE WHEN l.id = p_line THEN p_amount ELSE 0 END - coalesce(sum(CASE WHEN f.delivered THEN f.unused_amount ELSE f.amount END), 0) AS stays
                                                 FROM public.refunds f WHERE f.tenant_id = p_tenant AND f.invoice_line_id = l.id AND f.state = 'paid' AND f.paid_at <= p_at) m) y) x) z
$$;
--> statement-breakpoint
-- What of the bills of these lines the clinic has not received (0: all of it came in). Money put on a receivable counts as received: it is in the liability. line_group_state counts a unit at its
-- price from the day it is billed; a refund may only take money that came in.
CREATE FUNCTION public.line_group_unpaid(p_tenant uuid, p_lines uuid[]) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(greatest(0, l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id))), 0)::bigint
    FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.id = ANY (p_lines)
$$;
--> statement-breakpoint
-- How much of a refund comes out of money held for units not given. After a complaint (harm) the money is for what was given: first all that was earned on it and not given back, and only the rest from the units
-- she still has. Before, a complaint about session 1 took session 2 away from her.
CREATE OR REPLACE FUNCTION public.refund_unused(r public.refunds, OUT amount bigint, OUT vat bigint)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record;
  v_vat bigint := r.vat_reversed;
  v_harm boolean := coalesce(r.kind = 'harm', false) AND r.returned_quantity IS NULL AND r.invoice_line_id IS NOT NULL;
  v_ids uuid[];
  v_given bigint := 0;
BEGIN
  amount := 0;
  vat := 0;
  IF r.unused_amount IS NOT NULL THEN
    amount := r.unused_amount; vat := r.unused_vat;
  ELSIF NOT r.delivered AND (NOT v_harm OR r.state = 'paid') THEN
    amount := r.amount; vat := v_vat;
  ELSIF r.invoice_line_id IS NOT NULL AND NOT public.difference_delivered(r.tenant_id, r.invoice_line_id) THEN
    SELECT s.gross_left, s.net INTO g FROM public.line_group_state(r.tenant_id, r.invoice_line_id, NULL, 'Infinity', 'infinity') s;
    IF v_harm THEN
      v_ids := public.line_group(r.tenant_id, r.invoice_line_id);
      SELECT greatest(0, sum(l.line_total - l.cancelled_amount) - g.gross_left - (SELECT coalesce(sum(y.amount), 0) FROM public.refunds y WHERE y.tenant_id = r.tenant_id AND y.invoice_line_id = ANY (v_ids) AND y.state = 'paid' AND y.id <> r.id)
               - (SELECT coalesce(sum(b.amount), 0) FROM public.invoice_lines l1 JOIN public.invoices i ON i.tenant_id = l1.tenant_id AND i.id = l1.invoice_id
                    JOIN public.treatment_executions e ON e.tenant_id = i.tenant_id AND coalesce(e.bill_visit_id, e.visit_id) = i.visit_id AND public.execution_billed_by(e, l1)
                    JOIN public.balance_entries b ON b.tenant_id = e.tenant_id AND b.source_kind = 'treatment_execution' AND b.source_id = e.id WHERE l1.tenant_id = r.tenant_id AND l1.id = v_ids[1])) INTO v_given
        FROM public.invoice_lines l WHERE l.tenant_id = r.tenant_id AND l.id = ANY (v_ids);
    END IF;
    amount := greatest(0, least(r.amount - v_given - coalesce((SELECT ceil(l.line_total::numeric * r.returned_quantity / l.quantity)::bigint FROM public.invoice_lines l
                                                      WHERE l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id AND r.returned_quantity IS NOT NULL), 0),
                                g.gross_left - (SELECT coalesce(sum(y.amount), 0) FROM public.refunds y WHERE y.tenant_id = r.tenant_id AND y.invoice_line_id = ANY (public.line_group(r.tenant_id, r.invoice_line_id))
                                                   AND y.state IN ('requested','approved') AND NOT y.delivered AND y.id <> r.id)));
    vat := greatest(v_vat - (r.amount - amount), least(v_vat, amount, CASE WHEN amount = g.gross_left THEN g.gross_left - g.net ELSE floor(v_vat::numeric * amount / r.amount)::bigint END));
  END IF;
END
$$;
--> statement-breakpoint
-- What the next p_units of a line group will take of the money when they are given: their price, or after a refund their share (as line_group_state counts them).
CREATE FUNCTION public.line_group_take(p_tenant uuid, p_line uuid, p_units numeric) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_units <= 0 THEN 0
              WHEN NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = ANY (public.line_group(p_tenant, p_line)) AND r.state = 'paid' AND (NOT r.delivered OR r.unused_amount > 0))
                THEN (public.line_units_price(p_tenant, public.line_group(p_tenant, p_line), s.units_taken, p_units, 'infinity')).gross
              WHEN p_units >= s.units_left THEN s.gross_left ELSE floor(s.gross_left * p_units / s.units_left)::bigint END
    FROM public.line_group_state(p_tenant, p_line, NULL, NULL, 'infinity') s
$$;
--> statement-breakpoint
-- The one place that says how many units are left: those counted on the lines, and no more than the money of their group still pays. p_pending (may a treatment start?): only units that the
-- refund that waits leaves, at different prices none; when it is refused or withdrawn they are free again. A part of a price holds no unit: the patient is not sent home for it. p_line and what follows it: no longer read.
CREATE OR REPLACE FUNCTION public.line_units_left(p_tenant uuid, p_lines uuid[], p_taken numeric, p_at timestamp with time zone, p_pending boolean, p_line uuid DEFAULT NULL::uuid, p_amount bigint DEFAULT 0, p_delivered boolean DEFAULT false)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  v_free numeric := (public.line_units_counted(p_tenant, p_lines, p_taken, p_at, NULL, NULL, 0)).units;
  v_group numeric := 0;
  v_use bigint; -- what the refund that waits will take of the money held
  g record;
  r public.refunds;
  s record;
BEGIN
  IF v_free <= 0 OR NOT EXISTS (SELECT 1 FROM unnest(p_lines) i(id) CROSS JOIN LATERAL unnest(public.line_group(p_tenant, i.id)) o(id) JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = o.id
                                 WHERE l.moved_to_balance > 0 OR EXISTS (SELECT 1 FROM public.refunds f WHERE f.tenant_id = p_tenant AND f.invoice_line_id = l.id AND f.state <> 'failed')) THEN
    RETURN v_free;
  END IF;
  FOR g IN SELECT DISTINCT public.line_group(p_tenant, i.id) AS ids FROM unnest(p_lines) i(id) LOOP
    s := public.line_group_state(p_tenant, g.ids[1], NULL, NULL, 'infinity');
    SELECT f.* INTO r FROM public.refunds f WHERE p_pending AND f.tenant_id = p_tenant AND f.invoice_line_id = ANY (g.ids) AND f.state IN ('requested','approved') ORDER BY f.requested_at LIMIT 1;
    IF r.id IS NOT NULL AND NOT public.line_group_one_price(p_tenant, g.ids) THEN
      s.units_left := 0; -- which unit goes, and what the next one costs, is known when the refund is decided
    ELSIF r.id IS NOT NULL THEN
      v_use := (public.refund_unused(r)).amount;
      IF v_use > 0 THEN
        s.units_left := least(s.units_left, (public.line_units_counted(p_tenant, g.ids, s.units_taken, 'infinity', s.gross_left - public.line_group_unpaid(p_tenant, g.ids) - v_use, r.invoice_line_id, v_use)).units);
      END IF;
    END IF;
    v_group := v_group + s.units_taken + s.units_left;
  END LOOP;
  RETURN least(v_free, v_group - p_taken);
END
$function$;
--> statement-breakpoint
-- Had these lines a unit for a treatment that started at p_at? What was asked back before it is gone, waiting or paid: of units, and what a refund for something given takes of the money held.
-- Below zero: treatments beyond the bill; there only refunds of units count.
CREATE OR REPLACE FUNCTION public.treatment_line_units_at(p_tenant uuid, p_lines uuid[], p_taken numeric, p_at timestamp with time zone)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT CASE WHEN coalesce(sum(x.a), 0) > p_taken THEN greatest(0, sum(x.b) - p_taken) ELSE coalesce(sum(x.a), 0) - p_taken END
    FROM (SELECT public.units_paid(l.quantity, l.line_total, l.line_total - l.cancelled_amount - r.units) AS a, public.units_paid(l.quantity, l.line_total, l.line_total - l.cancelled_amount - r.units - r.given) AS b
            FROM public.invoice_lines l
           CROSS JOIN LATERAL (SELECT coalesce(sum(u.amount) FILTER (WHERE NOT f.delivered), 0) AS units, coalesce(sum(u.amount) FILTER (WHERE f.delivered), 0) AS given
                                 FROM public.refunds f CROSS JOIN LATERAL public.refund_unused(f) u
                                WHERE f.tenant_id = l.tenant_id AND f.invoice_line_id = l.id AND f.state <> 'failed' AND f.requested_at <= p_at) r
           WHERE l.tenant_id = p_tenant AND l.id = ANY (p_lines)) x
$function$;
--> statement-breakpoint
-- The VAT in the money held for these lines: p_vat, that of the units left, less what is not payable yet because its bill is not paid.
CREATE FUNCTION public.line_group_vat(p_tenant uuid, p_lines uuid[], p_vat bigint) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_vat - coalesce(sum(l.vat_amount - l.vat_recognised_amount), 0)::bigint FROM public.invoice_lines l
   WHERE l.tenant_id = p_tenant AND l.id = ANY (p_lines) AND l.vat_amount > l.vat_recognised_amount AND public.line_group_unpaid(p_tenant, ARRAY[l.id]) > 0
$$;
--> statement-breakpoint
-- Refunds of before 0249 have no kind, and the units of refunds were rounded one by one: each could let a refund pass without the approval it needs.
CREATE OR REPLACE FUNCTION public.goodwill_outgrown(p_tenant uuid, p_line uuid, p_amount bigint, p_units numeric, p_except uuid[], p_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT coalesce((SELECT g.goodwill > 0 AND g.units + h.units + p_units < l.quantity - o.units - m.units
                          -- something stays: money of hers, or a unit she had
                          AND (k.kept > g.goodwill OR (SELECT x.units_taken FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x) > m.units)
                          AND NOT public.discount_within_limit('manager', floor(l.unit_price::numeric * l.quantity * k.kept / l.line_total)::bigint,
                                                               (ceil(l.discount::numeric * k.kept / l.line_total) + g.goodwill)::bigint, p_at)
    FROM public.invoice_lines l
   CROSS JOIN LATERAL (SELECT coalesce(sum(t.quantity), 0) AS units FROM public.invoice_line_take_offs t WHERE t.tenant_id = l.tenant_id AND t.invoice_line_id = l.id) o
   CROSS JOIN LATERAL (SELECT coalesce(sum(r.amount - coalesce(r.unused_amount, 0)) FILTER (WHERE r.kind = 'goodwill'), 0) AS goodwill,
                              coalesce(sum(CASE WHEN r.kind IN ('undelivered','returned') THEN r.amount ELSE r.unused_amount END), 0) AS back,
                              coalesce(sum(r.returned_quantity) FILTER (WHERE r.kind = 'returned'), 0) AS units,
                              coalesce(sum(CASE WHEN r.delivered THEN r.unused_amount ELSE r.amount END)
                                         FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.invoice_line_take_offs t WHERE t.tenant_id = r.tenant_id AND t.refund_id = r.id)), 0) AS unused
                         FROM public.refunds r
                        WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state <> 'failed' AND r.id <> ALL (p_except)) g
   -- the whole units that went with money of units not given, over all refunds: two halves are one unit, half a unit is still hers (as line_units_left counts)
   CROSS JOIN LATERAL (SELECT l.quantity - public.units_paid(l.quantity, l.line_total, l.line_total - g.unused) AS units) h
   CROSS JOIN LATERAL (SELECT y.amount, round(y.amount::numeric * l.quantity / l.line_total) AS units -- stopped treatments whose money went to the balance
                         FROM (SELECT greatest(0, l.moved_to_balance - coalesce(sum(p.amount), 0)) AS amount FROM public.refunds p WHERE p.tenant_id = l.tenant_id AND p.invoice_line_id = l.id AND p.state = 'paid') y) m
   CROSS JOIN LATERAL (SELECT greatest(0, l.line_total - l.cancelled_amount - g.back - m.amount - p_amount) AS kept) k
   WHERE l.tenant_id = p_tenant AND l.id = p_line AND l.line_total > 0), false)
$function$;
--> statement-breakpoint
-- The VAT of a refund. Rounded per refund, a line that went back in two parts kept one rupiah of VAT payable for good, and revenue or the liability stood one rupiah short.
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
  u record;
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
  r.delivered := r.delivered OR coalesce(r.kind = 'harm', false) AND (public.refund_unused(r)).amount < r.amount;
  -- P05 (rulebook 28): read before the line moves; an older refund pays out everything
  v_money := CASE WHEN r.by_paylater THEN r.amount WHEN r.destination = 'cash' AND r.cause IS NOT NULL THEN (SELECT x.money FROM public.refund_legs(r.tenant_id, r.patient_id, r.invoice_line_id, r.amount, r.cause) x) ELSE r.amount END;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_id;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_line_id FOR UPDATE;
  -- P05: of what is left of the line; rounded on all that went back so far, so the last part takes the last rupiah
  v_vat := greatest(0, CASE WHEN l.moved_to_balance + r.amount >= l.line_total - l.cancelled_amount THEN l.vat_recognised_amount
                            ELSE floor(l.vat_recognised_amount::numeric * (l.moved_to_balance + r.amount) / (l.line_total - l.cancelled_amount))::bigint END - l.vat_reversed_amount);
  IF l.vat_amount > 0 AND l.moved_to_balance + r.amount < l.line_total - l.cancelled_amount THEN -- the last money held for the service goes: with exactly its VAT
    SELECT x.gross_left, x.net INTO g FROM public.line_group_state(r.tenant_id, l.id, NULL, 'Infinity', 'infinity') x;
    IF g.gross_left > 0 AND (public.refund_unused(r)).amount = g.gross_left - public.line_group_unpaid(r.tenant_id, v_group) THEN
      g.net := least(l.vat_recognised_amount - l.vat_reversed_amount, greatest(0, public.line_group_vat(r.tenant_id, v_group, g.gross_left - g.net)));
      v_vat := CASE WHEN r.delivered THEN greatest(v_vat, g.net) ELSE g.net END; -- delivered: and that of what was given
    END IF;
  END IF;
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
  SELECT x.units_left, x.units_taken, x.gross_left INTO g FROM public.line_group_state(r.tenant_id, r.invoice_line_id, NULL, NULL, 'infinity') x;
  SELECT * INTO u FROM public.refund_unused(r);
  PERFORM public.line_dispensings_drop(l, i, g.units_left - greatest(0, (public.line_units_counted(r.tenant_id, v_group, g.units_taken, 'infinity', g.gross_left - u.amount, r.invoice_line_id, u.amount)).units),
                                       'refund:' || r.id::text, p_staff, p_role);
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (r.tenant_id, r.branch_id, 'RefundPaid', 'refund', r.id, p_staff, p_role,
          jsonb_build_object('refund_id', r.id, 'destination', r.destination) || CASE WHEN p_method IS NOT NULL THEN jsonb_build_object('method', p_method) ELSE '{}'::jsonb END);
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
END
$function$;
--> statement-breakpoint
-- How many units the treatments of this line group take that are under way.
CREATE FUNCTION public.line_group_busy(p_tenant uuid, p_line uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT sum(public.treatment_item_units(e.tenant_id, e.visit_id, e.plan_item_id)) FROM public.invoices i
           JOIN public.treatment_executions e ON e.tenant_id = i.tenant_id AND coalesce(e.bill_visit_id, e.visit_id) = i.visit_id
          WHERE i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND e.state <> 'finished' AND public.execution_billed_by(e, l)), 0)
    FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.id = p_line
$$;
--> statement-breakpoint
-- Rules A, B and D, by what the refund takes of the money held.
CREATE FUNCTION public.refunds_alone() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g uuid[] := public.line_group(NEW.tenant_id, NEW.invoice_line_id);
  v_unpaid bigint;
  v_busy numeric; -- units under way
  r public.refunds := NEW;
  v_amount bigint;
  s record;
  c record;
  v_one boolean := public.line_group_one_price(NEW.tenant_id, g);
  v_code text;
BEGIN
  IF NEW.invoice_line_id IS NULL OR TG_OP = 'INSERT' AND NEW.command_key LIKE 'take\_off%' -- Batalkan Item: an item of a bill that is not paid yet, with its own rules (line_take_off_blocker)
     OR TG_OP = 'UPDATE' AND (NEW.state NOT IN ('approved','paid') OR NEW.state = OLD.state) THEN
    RETURN NEW;
  END IF;
  r.state := 'requested'; -- as it would be paid now
  v_amount := (public.refund_unused(r)).amount;
  IF NEW.kind = 'harm' AND (TG_OP = 'INSERT' OR NEW.state = 'paid') AND v_amount < NEW.amount THEN
    NEW.delivered := true;
  END IF;
  v_unpaid := public.line_group_unpaid(NEW.tenant_id, g);
  v_busy := public.line_group_busy(NEW.tenant_id, g[1]);
  s := public.line_group_state(NEW.tenant_id, g[1], NULL, NULL, 'infinity');
  c := public.line_units_counted(NEW.tenant_id, g, s.units_taken, 'infinity', NULL, NEW.invoice_line_id, 0);
  v_code := CASE
    WHEN TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM public.refunds o WHERE o.tenant_id = NEW.tenant_id AND o.invoice_line_id = ANY (g) AND o.state IN ('requested','approved')) THEN 'refund_first'
    WHEN TG_OP = 'UPDATE' AND NEW.kind = 'undelivered' AND public.difference_delivered(NEW.tenant_id, NEW.invoice_line_id) THEN 'refund_given_since' -- the package session was given while it waited
    WHEN v_unpaid > 0 AND (TG_OP = 'INSERT' OR v_amount > s.gross_left - v_unpaid) THEN 'refund_bill_open'
    -- at different prices nobody can say which units go when the money of other lines is asked on this one: it is asked there, or as money for what was given (harm).
    -- Decided and paid too: the units of this line may have been given while it waited; it is refused or withdrawn then
    WHEN v_amount > c.own AND c.other > 0 AND NOT v_one THEN 'refund_other_line'
    -- while it waited a treatment started only on what it leaves (line_units_left), at different prices none: the same measure decides here, so what was let start never stops it
    WHEN v_busy > 0 AND CASE WHEN TG_OP = 'UPDATE' AND v_one THEN public.line_units_left(NEW.tenant_id, g, s.units_taken, 'infinity', true) < v_busy
                             ELSE v_amount > s.gross_left - public.line_group_take(NEW.tenant_id, g[1], v_busy)
                                  OR (public.line_units_counted(NEW.tenant_id, g, s.units_taken, 'infinity', s.gross_left - v_amount, NEW.invoice_line_id, v_amount)).units < v_busy END THEN 'refund_under_way' END;
  IF v_code IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_code USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER refunds_alone BEFORE INSERT OR UPDATE OF state ON public.refunds FOR EACH ROW EXECUTE FUNCTION public.refunds_alone();
--> statement-breakpoint
ALTER TABLE public.refunds ENABLE ALWAYS TRIGGER refunds_alone;
--> statement-breakpoint
-- Rules A, B and D for the money of a stopped treatment that goes to the balance (interrupted_to_balance): never above the money held, less what a treatment under way will use.
CREATE FUNCTION public.balance_moves_alone() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g uuid[] := (SELECT public.line_group(l.tenant_id, l.id) FROM public.treatment_executions e JOIN public.invoices i ON i.tenant_id = e.tenant_id AND i.visit_id = coalesce(e.bill_visit_id, e.visit_id) AND i.state = 'issued'
                 JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.source_id AND l.moved_to_balance > 0 AND public.execution_billed_by(e, l) LIMIT 1);
  v_unpaid bigint := public.line_group_unpaid(NEW.tenant_id, g);
  v_busy numeric := public.line_group_busy(NEW.tenant_id, g[1]);
  v_code text := CASE
    WHEN EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = NEW.tenant_id AND r.invoice_line_id = ANY (g) AND r.state IN ('requested','approved')) THEN 'refund_first'
    WHEN NEW.amount > (public.line_group_state(NEW.tenant_id, g[1], NULL, NULL, 'infinity')).gross_left - v_unpaid - public.line_group_take(NEW.tenant_id, g[1], v_busy)
      THEN CASE WHEN v_busy > 0 THEN 'refund_under_way' WHEN v_unpaid > 0 THEN 'refund_bill_open' ELSE 'not_movable' END END;
BEGIN
  IF v_code IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_code USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER balance_moves_alone BEFORE INSERT ON public.balance_entries FOR EACH ROW WHEN (NEW.source_kind = 'treatment_execution') EXECUTE FUNCTION public.balance_moves_alone();
--> statement-breakpoint
ALTER TABLE public.balance_entries ENABLE ALWAYS TRIGGER balance_moves_alone;
--> statement-breakpoint
-- Rule C. A first bill, and a second one of a product no money of which went back, are free as before.
CREATE FUNCTION public.invoice_lines_rebill() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g uuid[] := (SELECT public.line_group(o.tenant_id, o.id) FROM public.invoices i JOIN public.invoices oi ON oi.tenant_id = i.tenant_id AND oi.visit_id = i.visit_id AND oi.state = 'issued' AND NOT oi.consultation
                 JOIN public.invoice_lines o ON o.tenant_id = oi.tenant_id AND o.invoice_id = oi.id AND o.item_id = NEW.item_id AND o.plan_item_id IS NULL AND o.selection_item_id IS NULL AND o.dispensing_id IS NULL
                      AND o.substitution_id IS NULL AND NOT public.line_owned(o.tenant_id, o.id)
                WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id AND NOT i.consultation LIMIT 1);
BEGIN
  IF g IS NULL THEN
    RETURN NEW;
  END IF;
  NEW.created_at := clock_timestamp(); -- not the start of a transaction that waited for the lock: it comes after the refunds and treatments it waited for
  IF EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = NEW.tenant_id AND r.invoice_line_id = ANY (g) AND r.state IN ('requested','approved')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: rebill_refund_first' USING ERRCODE = '55000';
  ELSIF EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = NEW.tenant_id AND r.invoice_line_id = ANY (g) AND r.state = 'paid' AND (NOT r.delivered OR r.unused_amount > 0))
        AND (public.line_group_state(NEW.tenant_id, g[1], NULL, NULL, 'infinity')).units_left > 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: rebill_units_left' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER invoice_lines_rebill BEFORE INSERT ON public.invoice_lines FOR EACH ROW WHEN (NEW.plan_item_id IS NULL AND NEW.selection_item_id IS NULL AND NEW.dispensing_id IS NULL AND NEW.substitution_id IS NULL)
  EXECUTE FUNCTION public.invoice_lines_rebill();
--> statement-breakpoint
ALTER TABLE public.invoice_lines ENABLE ALWAYS TRIGGER invoice_lines_rebill;
--> statement-breakpoint
-- Helpers of the functions above: nobody asks them directly. (0003 takes the right away from everyone for new functions; said here once more, as the other files do.)
DO $do$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT p.oid FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('units_paid','line_group_one_price','line_units_counted','line_group_unpaid','line_group_take','line_group_vat','line_group_busy','refunds_alone','balance_moves_alone','invoice_lines_rebill') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $do$;
