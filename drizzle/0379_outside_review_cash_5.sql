-- 0379_outside_review_cash_5: r-cash
-- Repairs of proven findings of the outside review of 0353 and 0357 (REVIEW-r-cash.md, packet 3). The failing sequences are in tests/cashier/review-cash-3.test.ts.
-- - line_units_left, treatment_line_units_at: a unit refunded at its price rounded down (Rp33.333 of three for Rp100.000) stayed on the line as a unit: a third
--   treatment could start, and the revenue of the others was too low.
-- - line_left_value, goodwill_outgrown: money that went to the balance with a stopped treatment, or with an item taken off, still counted as paid by the patient,
--   so the manager's limit was too wide; a line of which nothing is left was still asked.
-- - line_group_state: the VAT inside a cancelled part was taken off the revenue; after a refund the rest of a group at different prices was called delivered.
-- - interrupted_to_balance: gave back a line of another treatment, or one already used; refused a line of which a part had been taken off.
-- - refund_exception_sync: a manager approved a refund asked as not delivered although the treatment was done meanwhile, above his limit.
-- Bodies started from 0378, 0252, 0357, 0353. Expand only. REVIEW_REQUIRED (R3, money).
CREATE OR REPLACE FUNCTION public.line_units_left(p_tenant uuid, p_lines uuid[], p_taken numeric, p_at timestamp with time zone, p_pending boolean, p_line uuid DEFAULT NULL::uuid, p_amount bigint DEFAULT 0, p_delivered boolean DEFAULT false)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path = pg_catalog, pg_temp
AS $function$
#variable_conflict use_column
DECLARE
  v_new boolean := p_at >= public.line_price_cutover(); -- a unit given back at its price rounded down is gone; deliveries posted before keep their value
BEGIN
  RETURN (
  SELECT coalesce(sum(x.quantity - x.und), 0) - p_taken - greatest(0, coalesce(sum(x.al - x.und), 0) - p_taken)
    FROM (SELECT l.quantity,
                 CASE WHEN l.line_total = 0 THEN 0 WHEN v_new THEN l.quantity - CASE WHEN (l.line_total - l.cancelled_amount - r.und) <= 0 THEN 0 WHEN (l.line_total - l.cancelled_amount - r.und) >= l.line_total THEN l.quantity ELSE floor(((l.line_total - l.cancelled_amount - r.und) - 1)::numeric * l.quantity / l.line_total) + 1 END
                      ELSE l.quantity - ceil(greatest(0, l.line_total - l.cancelled_amount - r.und)::numeric * l.quantity / l.line_total) END AS und,
                 CASE WHEN l.line_total = 0 THEN 0 WHEN v_new THEN l.quantity - CASE WHEN (l.line_total - l.cancelled_amount - r.al) <= 0 THEN 0 WHEN (l.line_total - l.cancelled_amount - r.al) >= l.line_total THEN l.quantity ELSE floor(((l.line_total - l.cancelled_amount - r.al) - 1)::numeric * l.quantity / l.line_total) + 1 END
                      ELSE l.quantity - ceil(greatest(0, l.line_total - l.cancelled_amount - r.al)::numeric * l.quantity / l.line_total) END AS al
            FROM public.invoice_lines l
           CROSS JOIN LATERAL (SELECT coalesce(sum(f.amount) FILTER (WHERE NOT f.delivered), 0) + CASE WHEN l.id = p_line AND NOT p_delivered THEN p_amount ELSE 0 END AS und,
                                      coalesce(sum(f.amount), 0) + CASE WHEN l.id = p_line THEN p_amount ELSE 0 END AS al
                                 FROM public.refunds f WHERE f.tenant_id = p_tenant AND f.invoice_line_id = l.id
                                  AND (f.state = 'paid' AND f.paid_at <= p_at OR p_pending AND f.state IN ('requested','approved'))) r
           WHERE l.tenant_id = p_tenant AND l.id = ANY (p_lines)) x
  );
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_line_units_at(p_tenant uuid, p_lines uuid[], p_taken numeric, p_at timestamp with time zone)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path = pg_catalog, pg_temp
AS $function$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT coalesce(sum(CASE WHEN l.line_total = 0 THEN l.quantity ELSE CASE WHEN (l.line_total - l.cancelled_amount - r.back) <= 0 THEN 0 WHEN (l.line_total - l.cancelled_amount - r.back) >= l.line_total THEN l.quantity ELSE floor(((l.line_total - l.cancelled_amount - r.back) - 1)::numeric * l.quantity / l.line_total) + 1 END END), 0) - p_taken
    FROM public.invoice_lines l
   CROSS JOIN LATERAL (SELECT coalesce(sum(f.amount), 0) AS back FROM public.refunds f
                        WHERE f.tenant_id = l.tenant_id AND f.invoice_line_id = l.id AND NOT f.delivered AND f.state IN ('requested','approved','paid') AND f.requested_at <= p_at) r
   WHERE l.tenant_id = p_tenant AND l.id = ANY (p_lines)
  );
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.line_left_value(p_tenant uuid, p_line uuid, p_except uuid, OUT price bigint, OUT given bigint)
 RETURNS record
 LANGUAGE sql
 STABLE
 SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT floor(l.unit_price::numeric * l.quantity * x.kept / nullif(l.line_total, 0))::bigint,
         (ceil(l.discount::numeric * x.kept / nullif(l.line_total, 0)) + public.line_given_away(l.tenant_id, l.id, p_except) - l.discount)::bigint
    FROM public.invoice_lines l
   CROSS JOIN LATERAL (SELECT greatest(0, l.line_total - l.cancelled_amount - coalesce(sum(r.amount), 0)
                                 - greatest(0, l.moved_to_balance - (SELECT coalesce(sum(p.amount), 0) FROM public.refunds p WHERE p.tenant_id = l.tenant_id AND p.invoice_line_id = l.id AND p.state = 'paid'))) AS kept /* the last part: a stopped treatment */ FROM public.refunds r
                        WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state <> 'failed' AND r.id IS DISTINCT FROM p_except
                          AND (r.kind IN ('undelivered','returned') OR r.kind IS NULL AND (NOT r.delivered OR r.returned_quantity IS NOT NULL))) x
   WHERE l.tenant_id = p_tenant AND l.id = p_line
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.goodwill_outgrown(p_tenant uuid, p_line uuid, p_amount bigint, p_units numeric, p_except uuid[], p_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT coalesce((SELECT g.goodwill > 0 AND g.units + p_units < l.quantity - o.units - m.units
                          -- something stays: money of hers, or a unit she had
                          AND (k.kept > g.goodwill OR (SELECT x.units_taken FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x) > m.units)
                          AND NOT public.discount_within_limit('manager', floor(l.unit_price::numeric * l.quantity * k.kept / l.line_total)::bigint,
                                                               (ceil(l.discount::numeric * k.kept / l.line_total) + g.goodwill)::bigint, p_at)
    FROM public.invoice_lines l
   CROSS JOIN LATERAL (SELECT coalesce(sum(t.quantity), 0) AS units FROM public.invoice_line_take_offs t WHERE t.tenant_id = l.tenant_id AND t.invoice_line_id = l.id) o
   CROSS JOIN LATERAL (SELECT coalesce(sum(r.amount) FILTER (WHERE r.kind = 'goodwill'), 0) AS goodwill,
                              coalesce(sum(r.amount) FILTER (WHERE r.kind IN ('undelivered','returned')), 0) AS back,
                              coalesce(sum(CASE r.kind WHEN 'returned' THEN r.returned_quantity WHEN 'undelivered' THEN round(r.amount::numeric * l.quantity / l.line_total) END)
                                         FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.invoice_line_take_offs t WHERE t.tenant_id = r.tenant_id AND t.refund_id = r.id)), 0) AS units
                         FROM public.refunds r WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state <> 'failed' AND r.id <> ALL (p_except)) g
   CROSS JOIN LATERAL (SELECT y.amount, round(y.amount::numeric * l.quantity / l.line_total) AS units -- stopped treatments whose money went to the balance
                         FROM (SELECT greatest(0, l.moved_to_balance - coalesce(sum(p.amount), 0)) AS amount FROM public.refunds p WHERE p.tenant_id = l.tenant_id AND p.invoice_line_id = l.id AND p.state = 'paid') y) m
   CROSS JOIN LATERAL (SELECT greatest(0, l.line_total - l.cancelled_amount - g.back - m.amount - p_amount) AS kept) k
   WHERE l.tenant_id = p_tenant AND l.id = p_line AND l.line_total > 0), false)
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.line_group_state(p_tenant uuid, p_line uuid, p_ref uuid, p_qty numeric, p_at timestamp with time zone, OUT net bigint, OUT gross_left bigint, OUT units_left numeric, OUT units_taken numeric)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  g uuid[] := public.line_group(p_tenant, p_line);
  l public.invoice_lines;
  v_visit uuid;
  v_net numeric;
  v_gross numeric;
  v_units numeric;
  v_refunded boolean := false;
  -- lines of one service at different prices: each unit takes the price of its own line, oldest first
  v_mixed boolean := cardinality(g) > 1 AND (SELECT count(DISTINCT (y.line_total - y.vat_amount)::numeric / y.quantity) > 1 OR count(DISTINCT y.line_total::numeric / y.quantity) > 1
                                               FROM public.invoice_lines y WHERE y.tenant_id = p_tenant AND y.id = ANY (g));
  p record;
  v_first boolean := false; -- a delivery took the price of the first line though the prices differ
  x record;
BEGIN
  SELECT y.* INTO l FROM public.invoice_lines y WHERE y.tenant_id = p_tenant AND y.id = g[1];
  SELECT i.visit_id INTO v_visit FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.id = l.invoice_id;
  SELECT sum(y.line_total - y.vat_amount - y.cancelled_amount + round(y.vat_amount::numeric * y.cancelled_amount / greatest(1, y.line_total))), sum(y.line_total - y.cancelled_amount) INTO v_net, v_gross
    FROM public.invoice_lines y WHERE y.tenant_id = p_tenant AND y.id = ANY (g);
  units_taken := 0;
  FOR x IN
    SELECT * FROM (
      SELECT 'delivery' AS kind, e.finished_at AS at, e.id, t.qty::numeric AS qty, public.treatment_item_units(p_tenant, e.visit_id, t.id) AS units, 0::bigint AS amount, 0::bigint AS vat
        FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
       WHERE e.tenant_id = p_tenant AND e.visit_id = v_visit AND e.state = 'finished' AND e.counted AND public.execution_billed_by(e, l)
      UNION ALL
      SELECT 'delivery', d.handed_at, d.id, CASE WHEN l.dispensing_id = d.id THEN ceil(d.quantity) ELSE d.quantity END, ceil(d.quantity), 0, 0 FROM public.dispensings d
       WHERE d.tenant_id = p_tenant AND (d.invoice_line_id = l.id OR d.visit_id = v_visit) AND d.state = 'handed' AND public.dispensing_billed_by(d, l)
      UNION ALL
      SELECT 'refund', r.paid_at, r.id, 0, 0, r.amount, r.vat_reversed FROM public.refunds r
       WHERE r.tenant_id = p_tenant AND r.invoice_line_id = ANY (g) AND r.state = 'paid' AND NOT r.delivered
      UNION ALL
      SELECT 'moved', b.created_at, b.id, 0, public.treatment_item_units(p_tenant, e.visit_id, e.plan_item_id), b.amount,
             -coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.cause = 'interrupted' AND v.source_id = e.id), 0)::bigint
        FROM public.treatment_executions e JOIN public.balance_entries b ON b.tenant_id = e.tenant_id AND b.source_kind = 'treatment_execution' AND b.source_id = e.id
       WHERE e.tenant_id = p_tenant AND e.visit_id = v_visit AND public.execution_billed_by(e, l)) y
     WHERE p_ref IS NULL OR y.id <> p_ref AND (y.at, y.id) < (p_at, p_ref)
     ORDER BY y.at, y.id
  LOOP
    IF x.kind = 'delivery' THEN
      IF v_refunded AND x.at >= public.refund_net_cutover() THEN
        v_units := public.line_units_left(p_tenant, g, units_taken, x.at, false);
        IF x.units >= v_units THEN
          v_net := 0; v_gross := 0;
        ELSE
          v_net := v_net - floor(v_net * x.units / v_units); v_gross := v_gross - floor(v_gross * x.units / v_units);
        END IF;
      ELSIF v_mixed AND x.at >= public.line_price_cutover() THEN
        p := public.line_units_price(p_tenant, g, units_taken, ceil(x.qty), x.at);
        v_net := greatest(0, v_net - floor(p.net * x.qty / ceil(x.qty))); v_gross := greatest(0, v_gross - floor(p.gross * x.qty / ceil(x.qty)));
      ELSE
        v_first := v_first OR v_mixed;
        v_net := greatest(0, v_net - floor((l.line_total - l.vat_amount) * x.qty / l.quantity)); v_gross := greatest(0, v_gross - floor(l.line_total * x.qty / l.quantity));
      END IF;
    ELSE
      v_refunded := v_refunded OR x.kind = 'refund';
      v_net := greatest(0, v_net - (x.amount - x.vat)); v_gross := greatest(0, v_gross - x.amount);
    END IF;
    units_taken := units_taken + x.units;
  END LOOP;
  gross_left := v_gross;
  units_left := greatest(0, public.line_units_left(p_tenant, g, units_taken, p_at, false));
  IF units_left <= 0 AND v_first THEN -- with nothing left to deliver nothing is undelivered (deliveries before line_price_cutover all took the price of the first line)
    gross_left := 0;
  END IF;
  net := CASE WHEN p_qty IS NULL THEN NULL
              WHEN NOT v_refunded AND ceil(p_qty) >= units_left AND EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.invoice_line_id = l.id AND d.part > 1) THEN v_net
              WHEN NOT v_refunded AND v_mixed AND p_qty > 0 AND p_at >= public.line_price_cutover()
                THEN floor((SELECT u.net FROM public.line_units_price(p_tenant, g, units_taken, ceil(p_qty), p_at) u) * p_qty / ceil(p_qty))
              WHEN NOT v_refunded OR p_at < public.refund_net_cutover() THEN floor(((l.line_total - l.vat_amount) * p_qty) / l.quantity)
              WHEN ceil(p_qty) >= units_left THEN v_net ELSE floor(v_net * ceil(p_qty) / units_left) END;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.interrupted_to_balance(p_key text, p_execution uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record := public.package_actor(ARRAY['fo_cashier','manager','owner']);
  e public.treatment_executions;
  v public.visits;
  t public.plan_items;
  l public.invoice_lines;
  v_amount bigint;
  v_vat bigint;
  v_service uuid;
  v_entry uuid;
BEGIN
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = a.tenant_id AND x.id = p_execution;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = e.visit_id AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) FOR UPDATE;
  IF e.id IS NULL OR v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: execution not found' USING ERRCODE = 'P0002';
  END IF;
  -- Replay: the entry this execution already moved.
  SELECT x.id INTO v_entry FROM public.balance_entries x WHERE x.tenant_id = e.tenant_id AND x.source_kind = 'treatment_execution' AND x.source_id = e.id;
  IF v_entry IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_moved' USING ERRCODE = '55000';
  END IF;
  IF e.state <> 'finished' OR e.outcome NOT IN ('medical_stop','clinic_stop') OR public.package_execution_covered(e.tenant_id, e.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_movable' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO t FROM public.plan_items x WHERE x.tenant_id = e.tenant_id AND x.id = e.plan_item_id;
  IF public.addition_of_visit(e.tenant_id, v.id, t.id) THEN
    l := public.addition_line(e.tenant_id, v.id, t.id);
    SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = e.tenant_id AND x.id = l.id FOR UPDATE;
    IF l.id IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_movable' USING ERRCODE = '55000';
    END IF;
    v_amount := public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id);
    UPDATE public.invoice_lines SET cancelled_amount = greatest(0, l.line_total - public.kasir_line_paid(l.tenant_id, l.id))
     WHERE tenant_id = l.tenant_id AND id = l.id AND cancelled_amount = 0;
    PERFORM public.promo_usage_sync(l.tenant_id, l.id); -- T-081 (r1 P1-1): the cancelled remainder settles a partly paid line
  ELSE
    v_service := public.package_plan_service(e.tenant_id, t.id);
    SELECT x.* INTO l FROM public.invoice_lines x JOIN public.invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id
     WHERE x.tenant_id = e.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND public.invoice_is_ordinary(i.tenant_id, i.id)
       AND x.item_id = v_service AND public.execution_billed_by(e, x) AND public.kasir_line_paid(x.tenant_id, x.id) >= x.line_total - x.cancelled_amount
       AND (x.line_total * t.qty) / x.quantity <= (SELECT s.gross_left FROM public.line_group_state(x.tenant_id, x.id, NULL, NULL, 'infinity') s) -- not what a treatment that was done used up
       AND public.kasir_line_paid(x.tenant_id, x.id) - x.moved_to_balance - public.refund_reserved(x.tenant_id, x.id) >= (x.line_total * t.qty) / x.quantity
     -- of lines at different prices the one whose unit is the next: a treatment that was done used up the units before it
     ORDER BY (x.plan_item_id IS NOT NULL) DESC, (x.line_total * t.qty) / x.quantity = (SELECT u.gross FROM public.line_group_state(x.tenant_id, x.id, NULL, NULL, 'infinity') s
                                                      CROSS JOIN LATERAL public.line_units_price(x.tenant_id, public.line_group(x.tenant_id, x.id), s.units_taken, t.qty, 'infinity') u) DESC,
              x.created_at, x.id LIMIT 1 FOR UPDATE OF x;
    IF l.id IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_movable' USING ERRCODE = '55000';
    END IF;
    v_amount := (l.line_total * t.qty) / l.quantity;
  END IF;
  IF v_amount IS NULL OR v_amount <= 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_movable' USING ERRCODE = '55000';
  END IF;
  v_vat := CASE WHEN l.line_total = 0 THEN 0 ELSE (l.vat_recognised_amount * v_amount) / l.line_total END;
  IF least(l.vat_recognised_amount, l.vat_reversed_amount + v_vat) - l.vat_reversed_amount > 0 THEN
    INSERT INTO public.vat_events (tenant_id, branch_id, object_kind, object_id, delta, effective_at, cause, source_id)
    VALUES (l.tenant_id, v.branch_id, 'line', l.id, -(least(l.vat_recognised_amount, l.vat_reversed_amount + v_vat) - l.vat_reversed_amount), clock_timestamp(), 'interrupted', e.id);
  END IF;
  UPDATE public.invoice_lines SET moved_to_balance = moved_to_balance + v_amount,
         vat_reversed_amount = least(vat_recognised_amount, vat_reversed_amount + v_vat),
         vat_reversed_at = CASE WHEN least(vat_recognised_amount, vat_reversed_amount + v_vat) > 0 THEN coalesce(vat_reversed_at, clock_timestamp()) END
   WHERE tenant_id = l.tenant_id AND id = l.id;
  v_entry := public.balance_post(e.tenant_id, v.patient_id, v.branch_id, 'from_interrupted_treatment', v_amount,
                                 jsonb_build_object('source_kind', 'treatment_execution', 'source_id', e.id), p_key, a.staff_id, a.role);
  IF e.outcome = 'clinic_stop' AND NOT EXISTS (
       SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = e.tenant_id AND x.visit_id = v.id AND x.id <> e.id AND x.outcome = 'clinic_stop'
          AND NOT public.package_execution_covered(x.tenant_id, x.id)
          AND NOT EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = x.tenant_id AND b.source_kind = 'treatment_execution' AND b.source_id = x.id)) THEN
    UPDATE public.visits SET blocker = NULL WHERE tenant_id = v.tenant_id AND id = v.id AND closed_at IS NULL AND blocker IS NOT NULL;
  END IF;
  PERFORM public.kasir_visit_payment(v.tenant_id, v.id);
  PERFORM public.audit_append('money_correction', 'treatment_execution', e.id, 'success', 'interrupted_to_balance');
  RETURN jsonb_build_object('entry_id', v_entry, 'amount', v_amount);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.refund_exception_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  r public.refunds;
  s record;
  l public.invoice_lines;
  m public.refunds; -- what the manager's right is measured on
BEGIN
  IF NEW.type <> 'refund_exception' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = NEW.tenant_id AND x.approval_id = NEW.id FOR UPDATE;
  m := r;
  IF NEW.state = 'approved' AND r.kind = 'undelivered' AND r.state = 'requested' AND r.amount > (SELECT x.gross_left FROM public.line_group_state(r.tenant_id, r.invoice_line_id, NULL, NULL, 'infinity') x) THEN
    m.kind := 'goodwill'; -- done or handed over while it waited: the money is given away now
  END IF;
  IF NEW.state IN ('approved','rejected') AND NEW.decided_as = 'manager'
     AND NOT (CASE WHEN r.id IS NULL THEN public.refund_manager_may_decide(clock_timestamp()) ELSE public.refund_manager_may(m, clock_timestamp()) END) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner may decide this refund' USING ERRCODE = '42501';
  END IF;
  IF r.id IS NULL OR r.state <> 'requested' THEN
    RETURN NULL;
  END IF;
  IF NEW.state = 'approved' AND r.destination = 'balance' THEN -- P05: a goodwill or harm refund to balance needs no second step
    SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_line_id FOR UPDATE;
    IF coalesce(r.cause, 'patient') = 'patient' THEN
      PERFORM public.refund_absorb(r.tenant_id, public.refund_absorbed(r.tenant_id, l.id, r.amount));
    END IF;
    r.delivered := r.delivered OR r.amount > (SELECT x.gross_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x) OR public.difference_delivered(l.tenant_id, l.id);
    SELECT * INTO s FROM public.refund_settle(r, NEW.decided_by, NEW.decided_as, NULL);
    UPDATE public.refunds SET state = 'paid', delivered = r.delivered, vat_reversed = s.o_vat, balance_entry_id = s.o_credit, paid_by = NEW.decided_by, paid_as = NEW.decided_as, paid_at = clock_timestamp()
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
$function$;
