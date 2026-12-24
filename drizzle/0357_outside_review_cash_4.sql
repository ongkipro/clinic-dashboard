-- 0357_outside_review_cash_4: r-cash
-- Repairs of proven findings of the outside review (REVIEW-r-cash.md, "Second look"). The failing sequences are in tests/cashier/review-cash-3.test.ts.
-- - line_group_state, subledger_performance: two lines of one service on a visit at different prices: every delivery took the price of the first line, so
--   the revenue was not the money paid. From this migration on each delivered unit takes the price of its own line, oldest line first.
-- - interrupted_to_balance: after one of them was done, a stopped one gave back the price of the line that was already used up.
-- - refund_request, refund_manager_may: goodwill inside the manager's limit, then most of the goods returned or the undelivered rest refunded: what was
--   given away on the units that stay passed the limit and nobody was asked.
-- - kasir_receipt_body: items taken off the bill stayed in the total, the VAT and "already paid"; a debt was in no line; commas became full stops, also in names;
--   a text of the clinic with one of the two part-payment fields lost the other one.
-- - import_opening_deposit_match, booking_deposits_guard, import_opening_deposit_options: a DP of the old system could not be linked once the price of the booked service had changed.
-- Bodies started from 0353, 0352, 0316, 0266, 0262, 0121. Expand only. REVIEW_REQUIRED (R3, money).
-- The moment this migration ran: deliveries before it keep the price they were posted with.
DO $do$ BEGIN
  EXECUTE format('CREATE FUNCTION public.line_price_cutover() RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $f$ SELECT %L::timestamptz $f$',
                 to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') || '+00');
END $do$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.line_price_cutover() FROM PUBLIC;--> statement-breakpoint
-- The price of units p_from .. p_from + p_units of a group of lines, read oldest line first; units taken off a line before p_at are not on it any more.
CREATE FUNCTION public.line_units_price(p_tenant uuid, p_lines uuid[], p_from numeric, p_units numeric, p_at timestamptz, OUT net bigint, OUT gross bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH o AS (SELECT l.line_total, l.vat_amount, l.quantity, s.ord,
                    greatest(0, l.quantity - coalesce((SELECT sum(t.quantity) FROM public.invoice_line_take_offs t WHERE t.tenant_id = l.tenant_id AND t.invoice_line_id = l.id AND t.taken_at <= p_at), 0)) AS units
               FROM unnest(p_lines) WITH ORDINALITY s(id, ord) JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = s.id),
       w AS (SELECT o.*, coalesce(sum(o.units) OVER (ORDER BY o.ord ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS start FROM o),
       x AS (SELECT w.*, greatest(0, least(w.start + w.units, p_from + p_units) - greatest(w.start, p_from)) AS n FROM w)
  SELECT coalesce(sum(floor((x.line_total - x.vat_amount) * x.n / x.quantity)), 0)::bigint, coalesce(sum(floor(x.line_total * x.n / x.quantity)), 0)::bigint FROM x
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.line_units_price(uuid, uuid[], numeric, numeric, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- Goodwill was measured against the units she kept at that time. When p_units more go back for p_amount and some stay, is it above the manager's limit
-- for what stays? p_except: refunds that do not count (the one asked about, or those that will be closed).
CREATE FUNCTION public.goodwill_outgrown(p_tenant uuid, p_line uuid, p_amount bigint, p_units numeric, p_except uuid[], p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT g.goodwill > 0 AND g.units + p_units < l.quantity - o.units
                          AND NOT public.discount_within_limit('manager', floor(l.unit_price::numeric * l.quantity * k.kept / l.line_total)::bigint,
                                                               (ceil(l.discount::numeric * k.kept / l.line_total) + g.goodwill)::bigint, p_at)
    FROM public.invoice_lines l
   CROSS JOIN LATERAL (SELECT coalesce(sum(t.quantity), 0) AS units FROM public.invoice_line_take_offs t WHERE t.tenant_id = l.tenant_id AND t.invoice_line_id = l.id) o
   CROSS JOIN LATERAL (SELECT coalesce(sum(r.amount) FILTER (WHERE r.kind = 'goodwill'), 0) AS goodwill,
                              coalesce(sum(r.amount) FILTER (WHERE r.kind IN ('undelivered','returned')), 0) AS back,
                              coalesce(sum(CASE r.kind WHEN 'returned' THEN r.returned_quantity WHEN 'undelivered' THEN round(r.amount::numeric * l.quantity / l.line_total) END), 0) AS units
                         FROM public.refunds r WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state <> 'failed' AND r.id <> ALL (p_except)
                          AND NOT EXISTS (SELECT 1 FROM public.invoice_line_take_offs t WHERE t.tenant_id = r.tenant_id AND t.refund_id = r.id)) g
   CROSS JOIN LATERAL (SELECT greatest(0, l.line_total - l.cancelled_amount - g.back - p_amount) AS kept) k
   WHERE l.tenant_id = p_tenant AND l.id = p_line AND l.line_total > 0), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.goodwill_outgrown(uuid, uuid, bigint, numeric, uuid[], timestamptz) FROM PUBLIC;--> statement-breakpoint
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
  x record;
BEGIN
  SELECT y.* INTO l FROM public.invoice_lines y WHERE y.tenant_id = p_tenant AND y.id = g[1];
  SELECT i.visit_id INTO v_visit FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.id = l.invoice_id;
  SELECT sum(y.line_total - y.vat_amount - y.cancelled_amount), sum(y.line_total - y.cancelled_amount) INTO v_net, v_gross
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
  IF units_left <= 0 AND cardinality(g) > 1 THEN -- with nothing left to deliver nothing is undelivered (deliveries before line_price_cutover all took the price of the first line)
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
CREATE OR REPLACE FUNCTION public.subledger_performance(p_tenant uuid, p_from timestamp with time zone DEFAULT '-infinity'::timestamp with time zone, p_to timestamp with time zone DEFAULT 'infinity'::timestamp with time zone)
 RETURNS TABLE(at timestamp with time zone, branch_id uuid, amount bigint, source_kind text, source_id uuid, line_id uuid)
 LANGUAGE plpgsql
 STABLE
 SET search_path = pg_catalog, pg_temp
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
#variable_conflict use_column
BEGIN
RETURN QUERY
WITH rf AS MATERIALIZED (SELECT DISTINCT unnest(public.line_group(p_tenant, r.invoice_line_id)) AS line_id FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND NOT r.delivered
  UNION SELECT d.invoice_line_id FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.part > 1 AND d.invoice_line_id IS NOT NULL -- 0266: parts
  UNION SELECT unnest(m.ids) FROM (SELECT array_agg(l.id) AS ids FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id -- 0357: one service, different prices
     WHERE i.tenant_id = p_tenant AND i.state = 'issued' AND NOT i.consultation AND i.visit_id IS NOT NULL
       AND l.plan_item_id IS NULL AND l.selection_item_id IS NULL AND l.dispensing_id IS NULL AND l.substitution_id IS NULL
     GROUP BY i.visit_id, l.item_id
    HAVING count(*) > 1 AND (min((l.line_total - l.vat_amount)::numeric / l.quantity) <> max((l.line_total - l.vat_amount)::numeric / l.quantity) OR min(l.line_total::numeric / l.quantity) <> max(l.line_total::numeric / l.quantity))) m)
-- the delivered ordinary line of a counted single treatment (the commission performer's line rule, 0102): the visit's line of the plan item,
-- else its unlinked line of the same service unless the item was an approved addition; never a package line or a covered execution
-- 0188: net of a refund paid before the delivery (line_group_state), asked only for a line whose group has one
SELECT x.finished_at, x.branch_id, -CASE WHEN rf.line_id IS NULL THEN ((x.line_total - x.vat_amount) * x.qty) / x.quantity ELSE (SELECT s.net FROM public.line_group_state(p_tenant, x.line_id, x.id, x.qty, x.finished_at) s) END,
       'treatment_execution', x.id, x.line_id
  FROM (SELECT DISTINCT ON (e.id) e.id, e.branch_id, e.finished_at, t.qty, l.id AS line_id, l.line_total, l.vat_amount, l.quantity
          FROM public.treatment_executions e
          JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
          LEFT JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
          JOIN public.invoices i ON i.tenant_id = e.tenant_id AND i.visit_id = e.visit_id AND i.state = 'issued' AND NOT i.consultation
          JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.substitution_id IS NULL
           AND (l.plan_item_id = e.plan_item_id OR l.plan_item_id IS NULL AND l.item_id = cv.item_id
                                                   AND NOT (t.request_id IS NOT NULL AND public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id)))
         WHERE e.tenant_id = p_tenant AND e.state = 'finished' AND e.counted AND e.finished_at >= p_from AND e.finished_at <= p_to AND (e.finished_at < p_to OR p_to = 'infinity')
           AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)
           AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = e.tenant_id AND f.visit_id = e.visit_id AND f.plan_item_id = e.plan_item_id AND f.withdrawn_at IS NULL) -- P06: linked care delivers no line
           -- package_execution_covered (0091), as two joins: the function's OR over an array reads every session per execution
           AND NOT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = e.tenant_id AND s.reserved_execution_id = e.id)
           AND NOT EXISTS (SELECT 1 FROM (SELECT unnest(s.returned_execution_ids) AS id FROM public.package_sessions s
                                           WHERE s.tenant_id = p_tenant AND cardinality(s.returned_execution_ids) > 0) r WHERE r.id = e.id)
         ORDER BY e.id, (l.plan_item_id IS NOT NULL) DESC, l.created_at, l.id) x
  LEFT JOIN rf ON rf.line_id = x.line_id
UNION ALL
-- a handed product: its counter line, or the visit's line of that catalog item (0188: the line linked to its selection row first, as its journal)
SELECT x.handed_at, x.branch_id, -CASE WHEN rf.line_id IS NULL THEN floor(((x.line_total - x.vat_amount) * x.quantity) / x.line_qty)::bigint ELSE (SELECT s.net FROM public.line_group_state(p_tenant, x.line_id, x.id, x.quantity, x.handed_at) s) END,
       'dispensing', x.id, x.line_id
  FROM (SELECT d.id, d.branch_id, d.handed_at, d.quantity, l.id AS line_id, l.line_total, l.vat_amount, l.quantity AS line_qty
          FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id
         WHERE d.tenant_id = p_tenant AND d.state = 'handed' AND d.handed_at >= p_from AND d.handed_at <= p_to AND (d.handed_at < p_to OR p_to = 'infinity')
        UNION ALL
        (SELECT DISTINCT ON (d.id) d.id, d.branch_id, d.handed_at, CASE WHEN l.dispensing_id = d.id THEN ceil(d.quantity) ELSE d.quantity END, l.id, l.line_total, l.vat_amount, l.quantity
           FROM public.dispensings d
           JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
           JOIN public.invoices i ON i.tenant_id = d.tenant_id AND i.visit_id = d.visit_id AND i.state = 'issued'
           JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.item_id = si.catalog_item_id
            AND l.plan_item_id IS NULL AND l.substitution_id IS NULL AND (l.dispensing_id IS NULL OR l.dispensing_id = d.id)
            AND (coalesce(l.dispensing_id = d.id OR l.selection_item_id = d.selection_item_id, false) -- 0253: a paid rest hangs on the same line
                 OR NOT EXISTS (SELECT 1 FROM public.dispensings od WHERE od.tenant_id = l.tenant_id AND od.invoice_line_id = l.id))
          WHERE d.tenant_id = p_tenant AND d.state = 'handed' AND d.invoice_line_id IS NULL AND d.handed_at >= p_from AND d.handed_at <= p_to AND (d.handed_at < p_to OR p_to = 'infinity')
            AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)
            AND NOT EXISTS (SELECT 1 FROM public.dispensing_releases dr WHERE dr.tenant_id = d.tenant_id AND dr.dispensing_id = d.id AND dr.kind = 'complaint')
          ORDER BY d.id, (l.dispensing_id IS NOT NULL AND (l.line_total = 0 OR l.cancelled_amount + l.moved_to_balance < l.line_total)) DESC, (l.dispensing_id IS NOT NULL) DESC, (l.selection_item_id = d.selection_item_id) DESC NULLS LAST, (l.selection_item_id IS NULL) DESC, l.created_at, l.id)) x
  LEFT JOIN rf ON rf.line_id = x.line_id
UNION ALL
-- a charged (or recharged) consultation fee
SELECT c.at, f.branch_id, -(l.line_total - l.vat_amount), 'consultation_fee', f.id, l.id
  FROM public.consultation_fees f JOIN public.invoice_lines l ON l.tenant_id = f.tenant_id AND l.id = f.fee_line_id
 CROSS JOIN LATERAL (SELECT CASE WHEN f.state = 'recharged' THEN f.recharged_at ELSE f.decided_at END AS at) c
 WHERE f.tenant_id = p_tenant AND f.state IN ('charged','recharged') AND c.at >= p_from AND (c.at < p_to OR p_to = 'infinity');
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
       AND x.item_id = v_service AND public.kasir_line_paid(x.tenant_id, x.id) >= x.line_total
       AND public.kasir_line_paid(x.tenant_id, x.id) - x.moved_to_balance - public.refund_reserved(x.tenant_id, x.id) >= (x.line_total * t.qty) / x.quantity
     -- of lines at different prices the one whose unit is the next: a treatment that was done used up the units before it
     ORDER BY (x.line_total * t.qty) / x.quantity = (SELECT u.gross FROM public.line_group_state(x.tenant_id, x.id, NULL, NULL, 'infinity') s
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
CREATE OR REPLACE FUNCTION public.refund_manager_may(r refunds, p_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path = pg_catalog, pg_temp
AS $function$
  -- P07 (rulebook 2 and 3): the money of a DP the clinic owes back is the owner's or the branch manager's to confirm
  -- 0357: also when a return leaves goodwill above the manager's limit on what stays
  SELECT EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = r.tenant_id AND c.refund_id = r.id) OR r.kind IS DISTINCT FROM 'harm' AND (r.destination = 'balance' OR public.refund_manager_may_decide(p_at))
     AND (r.kind IS DISTINCT FROM 'goodwill' OR coalesce((SELECT public.discount_within_limit('manager', v.price, v.given + r.amount, p_at) FROM public.line_left_value(r.tenant_id, r.invoice_line_id, r.id) v), false))
     AND (coalesce(r.kind NOT IN ('undelivered','returned'), true)
          OR NOT public.goodwill_outgrown(r.tenant_id, r.invoice_line_id, r.amount,
                   CASE r.kind WHEN 'returned' THEN r.returned_quantity ELSE (SELECT round(r.amount::numeric * l.quantity / nullif(l.line_total, 0)) FROM public.invoice_lines l WHERE l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id) END,
                   ARRAY[r.id], p_at))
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
CREATE OR REPLACE FUNCTION public.import_opening_deposit_match(p_deposit_id uuid, p_appointment_id uuid, p_check jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record;
  v_dp public.booking_deposits%ROWTYPE;
  v_ap public.appointments%ROWTYPE;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner', 'manager', 'fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role cannot match opening deposit' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_dp FROM public.booking_deposits
   WHERE tenant_id = a.tenant_id AND id = p_deposit_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: booking deposit not found' USING ERRCODE = 'P0002';
  END IF;
  IF a.branch_id IS NOT NULL AND v_dp.branch_id IS DISTINCT FROM a.branch_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: branch scope mismatch' USING ERRCODE = '42501';
  END IF;
  IF NOT v_dp.is_opening OR v_dp.state <> 'held' OR v_dp.appointment_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: opening deposit is already matched or decided' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_ap FROM public.appointments
   WHERE tenant_id = a.tenant_id AND id = p_appointment_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_ap.branch_id IS DISTINCT FROM v_dp.branch_id
     OR public.patient_canonical(v_ap.tenant_id, v_ap.patient_id) IS DISTINCT FROM public.patient_canonical(v_dp.tenant_id, v_dp.patient_id)
     OR v_ap.state NOT IN ('booked', 'confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: appointment does not match opening deposit scope' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.booking_deposits o WHERE o.tenant_id = a.tenant_id AND o.appointment_id = v_ap.id) THEN -- one DP per appointment
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the appointment already has a deposit' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.catalog_versions cv
      JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
     WHERE cv.tenant_id = a.tenant_id AND cv.id = v_ap.catalog_version_id AND cv.state IN ('active','superseded') AND ci.kind = 'service'
  ) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: active catalog service version required' USING ERRCODE = 'P0002';
  END IF;

  -- P07 (rulebook 14): front office links only what matches the old list in name, phone and amount; otherwise the owner or the branch manager
  IF a.role = 'fo_cashier' THEN
    IF jsonb_typeof(p_check) IS DISTINCT FROM 'object' OR p_check - 'name' - 'phone' - 'amount' <> '{}'::jsonb OR length(btrim(coalesce(p_check ->> 'name', ''))) < 2
       OR public.patient_phone_norm(p_check ->> 'phone') IS NULL OR coalesce(p_check ->> 'amount', '') !~ '^[1-9][0-9]{0,11}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: match_details' USING ERRCODE = '22023';
    END IF;
    IF (p_check ->> 'amount')::bigint <> v_dp.amount OR NOT EXISTS (
         SELECT 1 FROM public.patients pt JOIN public.contact_points cp ON cp.tenant_id = pt.tenant_id AND cp.patient_id = pt.id AND cp.kind = 'phone' AND cp.value = public.patient_phone_norm(p_check ->> 'phone')
          WHERE pt.tenant_id = v_dp.tenant_id AND pt.id = ANY (public.patient_cluster(v_dp.tenant_id, public.patient_canonical(v_dp.tenant_id, v_dp.patient_id)))
            AND lower(regexp_replace(btrim(pt.full_name), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(p_check ->> 'name'), '\s+', ' ', 'g'))) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: match_manager' USING ERRCODE = '42501';
    END IF;
  END IF;
  UPDATE public.booking_deposits
     SET appointment_id = v_ap.id,
         catalog_version_id = v_ap.catalog_version_id
   WHERE tenant_id = a.tenant_id AND id = v_dp.id;

  PERFORM public.audit_append('settings_change', 'booking_deposit', v_dp.id, 'success', 'opening_deposit_matched');
  RETURN jsonb_build_object(
    'depositId', v_dp.id,
    'appointmentId', v_ap.id,
    'catalogVersionId', v_ap.catalog_version_id
  );
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.booking_deposits_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path = pg_catalog, pg_temp
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'booking deposits are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_opening THEN
      IF NEW.state <> 'held' OR NEW.vat_amount <> 0 OR NEW.vat_recognised_amount <> 0
         OR NEW.opening_batch_id IS NULL OR NOT EXISTS (
           SELECT 1 FROM public.import_batches b
            WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.opening_batch_id AND b.state = 'applying'
         ) THEN
        RAISE EXCEPTION 'an opening deposit opens held inside an applying import batch' USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.state <> 'held' OR NEW.vat_recognised_amount <> NEW.vat_amount
       OR NOT EXISTS (SELECT 1 FROM public.receipts r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.receipt_id AND r.invoice_id IS NULL
                        AND r.branch_id = NEW.branch_id AND NOT r.is_simulated AND r.total = NEW.amount)
       OR NOT EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = NEW.tenant_id AND ap.id = NEW.appointment_id AND ap.branch_id = NEW.branch_id
                        AND ap.catalog_version_id = NEW.catalog_version_id AND public.patient_canonical(ap.tenant_id, ap.patient_id) = NEW.patient_id) THEN
      RAISE EXCEPTION 'a deposit is taken held, for its appointment, with its own receipt' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- P19: a merge undo gives it back to the second person, exactly as patient_merge_moves says
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id AND public.patient_merge_moved('booking_deposit', to_jsonb(OLD), to_jsonb(NEW)) THEN
    RETURN NEW;
  END IF;
  -- P07: the VAT of a forfeited DP leaves with its correction and comes back when the correction is taken back; nothing else changes
  IF OLD.state = 'forfeited' AND to_jsonb(NEW) - 'vat_recognised_amount' = to_jsonb(OLD) - 'vat_recognised_amount' AND EXISTS (
       SELECT 1 FROM public.deposit_corrections c WHERE c.tenant_id = OLD.tenant_id AND c.deposit_id = OLD.id
          AND (OLD.vat_recognised_amount, NEW.vat_recognised_amount) = (CASE WHEN c.reversed_at IS NULL THEN c.vat_amount ELSE 0 END, CASE WHEN c.reversed_at IS NULL THEN 0 ELSE c.vat_amount END)) THEN
    RETURN NEW;
  END IF;
  -- One-time appointment match for a held opening deposit (r4 P1 #1): verifies tenant, branch, patient, and active service catalog version,
  -- allowing NULL -> NOT NULL on (appointment_id, catalog_version_id) while every other column stays immutable.
  IF OLD.is_opening AND OLD.state = 'held' AND NEW.state = 'held'
     AND OLD.appointment_id IS NULL AND OLD.catalog_version_id IS NULL
     AND NEW.appointment_id IS NOT NULL AND NEW.catalog_version_id IS NOT NULL
     AND (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.patient_id, NEW.receipt_id, NEW.method, NEW.amount,
          NEW.tax_category, NEW.is_pkp_at_receipt, NEW.vat_base, NEW.vat_amount, NEW.vat_recognised_amount,
          NEW.cutoff_hours, NEW.forfeits, NEW.command_key, NEW.received_by, NEW.received_as, NEW.received_at, NEW.is_opening,
          NEW.opening_batch_id, NEW.decided_at, NEW.decided_by, NEW.decided_as, NEW.decision_code,
          NEW.applied_line_id, NEW.refund_method, NEW.refund_details)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.patient_id, OLD.receipt_id, OLD.method, OLD.amount,
          OLD.tax_category, OLD.is_pkp_at_receipt, OLD.vat_base, OLD.vat_amount, OLD.vat_recognised_amount,
          OLD.cutoff_hours, OLD.forfeits, OLD.command_key, OLD.received_by, OLD.received_as, OLD.received_at, OLD.is_opening,
          OLD.opening_batch_id, OLD.decided_at, OLD.decided_by, OLD.decided_as, OLD.decision_code,
          OLD.applied_line_id, OLD.refund_method, OLD.refund_details)
     AND EXISTS (
       SELECT 1 FROM public.appointments ap
         JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = NEW.catalog_version_id
         JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
        WHERE ap.tenant_id = NEW.tenant_id
          AND ap.id = NEW.appointment_id
          AND ap.branch_id = NEW.branch_id
          AND ap.catalog_version_id = NEW.catalog_version_id
          AND public.patient_canonical(ap.tenant_id, ap.patient_id) = public.patient_canonical(NEW.tenant_id, NEW.patient_id)
          AND cv.state IN ('active','superseded')
          AND ci.kind = 'service'
     ) THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.appointment_id, NEW.patient_id, NEW.catalog_version_id, NEW.receipt_id, NEW.method, NEW.amount,
      NEW.tax_category, NEW.is_pkp_at_receipt, NEW.vat_base, NEW.vat_amount, NEW.cutoff_hours, NEW.forfeits, NEW.command_key, NEW.received_by, NEW.received_as, NEW.received_at, NEW.is_opening, NEW.opening_batch_id)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.appointment_id, OLD.patient_id, OLD.catalog_version_id, OLD.receipt_id, OLD.method, OLD.amount,
      OLD.tax_category, OLD.is_pkp_at_receipt, OLD.vat_base, OLD.vat_amount, OLD.cutoff_hours, OLD.forfeits, OLD.command_key, OLD.received_by, OLD.received_as, OLD.received_at, OLD.is_opening, OLD.opening_batch_id)
     OR OLD.state <> 'held' OR NEW.state = 'held'
     OR NEW.state = 'forfeited' AND NEW.vat_recognised_amount <> OLD.vat_recognised_amount
     OR NEW.state IN ('moved_to_balance','refunded','applied','opening_reversed') AND NEW.vat_recognised_amount <> 0 THEN
    RAISE EXCEPTION 'a deposit is decided once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.import_opening_deposit_options(p_patient uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role IS NULL OR a.role NOT IN ('owner','manager','fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role cannot match opening deposit' USING ERRCODE = '42501';
  END IF;
  IF a.role <> 'owner' AND a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: an active branch is needed' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'branch_id', d.branch_id, 'amount', d.amount, 'received_at', d.received_at,
      'appointments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ap.id, 'starts_at', ap.starts_at, 'service', cv.name) ORDER BY ap.starts_at, ap.id)
           FROM public.appointments ap JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
           JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id AND ci.kind = 'service'
          WHERE ap.tenant_id = d.tenant_id AND ap.branch_id = d.branch_id AND ap.state IN ('booked','confirmed') AND cv.state IN ('active','superseded')
            AND public.patient_canonical(ap.tenant_id, ap.patient_id) = public.patient_canonical(a.tenant_id, p_patient)
            AND NOT EXISTS (SELECT 1 FROM public.booking_deposits o WHERE o.tenant_id = ap.tenant_id AND o.appointment_id = ap.id)), '[]'::jsonb)) ORDER BY d.received_at, d.id)
    FROM public.booking_deposits d
   WHERE d.tenant_id = a.tenant_id AND d.is_opening AND d.state = 'held' AND d.appointment_id IS NULL AND (a.branch_id IS NULL OR d.branch_id = a.branch_id)
     AND public.patient_canonical(d.tenant_id, d.patient_id) = public.patient_canonical(a.tenant_id, p_patient)), '[]'::jsonb);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.kasir_receipt_body(i invoices, p_number text, p_at timestamp with time zone, p_tenders jsonb, OUT body text, OUT paper text, OUT template_version_id uuid)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  b public.branches;
  tv public.document_template_versions;
  vi jsonb := public.vendor_identity();
  v_lines text;
  v_methods text;
  v_vals jsonb;
  rp text;
  v_subtotal bigint;
  v_discount bigint;
  v_total bigint;
  v_vat bigint;
  v_cashier text;
  v_patient public.patients;
  v_now bigint;
  v_before bigint;
  v_left bigint;
  v_part boolean;
  v_off bigint; -- 0357: cancelled or taken off this bill
  v_off_paid bigint; -- the part of it that had been paid and left the bill
  v_debt bigint;
  v_pkp boolean := coalesce(i.is_pkp_at_issue, false);
  v_address text := (SELECT t.tax_address FROM public.tenants t WHERE t.id = i.tenant_id);
  v_npwp text := (SELECT t.npwp FROM public.tenants t WHERE t.id = i.tenant_id);
  fmt CONSTANT text := 'FM999G999G999G999';
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = i.tenant_id AND x.id = i.branch_id;
  -- 0352 (T6, PER-11/PJ/2025 Pasal 52): the receipt of a PKP is also its tax invoice for a consumer; a package is an advance payment, an exempt line says so
  SELECT string_agg(CASE WHEN v_pkp AND ci.kind = 'package' THEN 'Pembayaran di muka untuk ' ELSE '' END || cv.name || ' × ' || l.quantity || '  Rp' || replace(to_char(l.line_total, fmt), ',', '.')
                    || CASE WHEN v_pkp AND l.tax_category = 'exempt_medical' THEN E'\nPPN dibebaskan (PP 49/2022)' ELSE '' END, E'\n' ORDER BY l.created_at, l.id)
    INTO v_lines FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
    JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
   WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  SELECT coalesce(sum(l.unit_price * l.quantity), 0), coalesce(sum(l.discount), 0), coalesce(sum(l.line_total - l.cancelled_amount - o.moved), 0), coalesce(sum(l.vat_amount - round(l.vat_amount::numeric * (l.cancelled_amount + o.moved) / greatest(1, l.line_total))), 0),
         coalesce(sum(l.cancelled_amount + o.moved), 0), coalesce(sum(o.moved), 0), coalesce(sum(l.receivable_amount), 0)
    INTO v_subtotal, v_discount, v_total, v_vat, v_off, v_off_paid, v_debt FROM public.invoice_lines l
   CROSS JOIN LATERAL (SELECT coalesce(sum(r.amount), 0)::bigint AS moved FROM public.refunds r WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state = 'paid' AND r.command_key LIKE 'take\_off:%') o -- the refund of a take-off, there before the money covers the other items
   WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  SELECT string_agg(CASE t ->> 'method' WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN public.tender_words('edc', t -> 'details') WHEN 'paylater' THEN public.tender_words('paylater', t -> 'details') WHEN 'transfer' THEN 'Transfer' WHEN 'qris' THEN 'QRIS' WHEN 'qris_manual' THEN 'QRIS (Ref ' || (t #>> '{details,reference}') || ')' WHEN 'va' THEN 'Virtual Account' WHEN 'payment_link' THEN 'Link Bayar' WHEN 'balance' THEN 'Saldo' ELSE t ->> 'method' END
                    || ' Rp' || replace(to_char((t ->> 'amount')::bigint, fmt), ',', '.'), ', ')
    INTO v_methods FROM jsonb_array_elements(p_tenders) t;
  SELECT coalesce(sum((t ->> 'amount')::bigint), 0) INTO v_now FROM jsonb_array_elements(p_tenders) t;
  rp := 'Rp' || to_char(v_now, fmt);
  SELECT coalesce(sum(public.kasir_line_paid(l.tenant_id, l.id)), 0) INTO v_before FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  v_left := greatest(0, public.kasir_outstanding(i.tenant_id, i.id) - v_now);
  v_before := greatest(0, v_before - v_off_paid);
  v_part := v_before > 0 OR v_left > 0;
  SELECT pt.* INTO v_patient FROM public.patients pt WHERE pt.tenant_id = i.tenant_id AND pt.id = public.patient_canonical(i.tenant_id, i.patient_id);
  v_cashier := coalesce((SELECT s.display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = public.app_staff_id()), 'Pembayaran online');
  v_vals := jsonb_build_object(
    'klinik.nama', (SELECT t.legal_name FROM public.tenants t WHERE t.id = i.tenant_id),
    'klinik.npwp', v_npwp, 'klinik.alamat_pajak', v_address,
    'cabang.nama', b.name, 'cabang.alamat', b.address,
    'tanggal', to_char((p_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI'),
    'struk.nomor', p_number, 'struk.baris', v_lines, 'struk.total', replace(rp, ',', '.'), 'struk.metode_bayar', v_methods,
    'struk.subtotal', replace('Rp' || to_char(v_subtotal, fmt), ',', '.'),
    'struk.diskon', replace('Rp' || to_char(v_discount, fmt), ',', '.'),
    'struk.total_tagihan', replace('Rp' || to_char(v_total, fmt), ',', '.'),
    'struk.ppn', CASE WHEN v_vat > 0 THEN replace('Harga termasuk PPN Rp' || to_char(v_vat, fmt), ',', '.') END,
    'struk.dibatalkan', replace('Rp' || to_char(v_off, fmt), ',', '.'),
    'struk.piutang', replace('Rp' || to_char(v_debt, fmt), ',', '.'),
    'struk.dibayar_sebelumnya', replace('Rp' || to_char(v_before, fmt), ',', '.'),
    'struk.sisa_tagihan', replace('Rp' || to_char(v_left, fmt), ',', '.'),
    'kasir.nama', v_cashier,
    'pasien.nama', v_patient.full_name,
    'pasien.no_rm', v_patient.mrn,
    'vendor.nama', coalesce(vi ->> 'legal_name', '') || CASE WHEN vi -> 'placeholders' ? 'legal_name' THEN ' (contoh, belum diisi)' ELSE '' END);
  SELECT v.* INTO tv FROM public.document_template_versions v JOIN public.document_templates t ON t.tenant_id = v.tenant_id AND t.id = v.template_id
   WHERE v.tenant_id = i.tenant_id AND v.kind = 'receipt' AND v.state = 'active' AND t.state = 'active'
   ORDER BY v.created_at DESC, v.id DESC LIMIT 1;
  IF tv.id IS NOT NULL THEN
    body := tv.body || CASE WHEN v_part AND (position('{{struk.dibayar_sebelumnya}}' IN tv.body) = 0 OR position('{{struk.sisa_tagihan}}' IN tv.body) = 0) THEN E'\n' ELSE '' END
                    || CASE WHEN v_part AND position('{{struk.dibayar_sebelumnya}}' IN tv.body) = 0 THEN E'\nSudah dibayar sebelumnya {{struk.dibayar_sebelumnya}}' ELSE '' END
                    || CASE WHEN v_part AND position('{{struk.sisa_tagihan}}' IN tv.body) = 0 THEN E'\nSisa tagihan {{struk.sisa_tagihan}}' ELSE '' END;
    paper := tv.paper;
    template_version_id := tv.id;
    UPDATE public.document_template_versions SET used_at = clock_timestamp() WHERE tenant_id = tv.tenant_id AND id = tv.id AND used_at IS NULL;
  ELSE
    body := E'{{klinik.nama}}\n{{cabang.nama}} · {{cabang.alamat}}\nNPWP {{klinik.npwp}}\n\nStruk {{struk.nomor}}\n{{tanggal}}\n'
              || CASE WHEN v_patient.id IS NOT NULL THEN E'Pasien {{pasien.nama}} · {{pasien.no_rm}}\n' ELSE '' END
              || E'Kasir {{kasir.nama}}\n\n{{struk.baris}}\n\nSubtotal {{struk.subtotal}}\n'
              || CASE WHEN v_discount > 0 THEN E'Diskon {{struk.diskon}}\n' ELSE '' END
              || E'Total tagihan {{struk.total_tagihan}}\n{{struk.ppn}}\n\n'
              || CASE WHEN v_part THEN E'Sudah dibayar sebelumnya {{struk.dibayar_sebelumnya}}\n' ELSE '' END
              || CASE WHEN v_part THEN 'Dibayar sekarang' ELSE 'Total dibayar' END || E' {{struk.total}}\n{{struk.metode_bayar}}'
              || CASE WHEN v_part THEN E'\nSisa tagihan {{struk.sisa_tagihan}}' ELSE '' END;
    paper := '80mm';
  END IF;
  IF v_off > 0 THEN -- above the total, in the clinic's own text, too
    body := CASE WHEN position('{{struk.total_tagihan}}' IN body) = 0 THEN body || E'\nItem dibatalkan {{struk.dibatalkan}}'
                 ELSE regexp_replace(body, '(^|\n)([^\n]*\{\{struk\.total_tagihan\}\})', E'\\1Item dibatalkan {{struk.dibatalkan}}\n\\2') END;
  END IF;
  IF v_debt > 0 THEN
    body := body || E'\nDicatat sebagai piutang {{struk.piutang}}';
  END IF;
  IF NOT v_pkp OR v_address IS NULL THEN
    body := public.receipt_drop_field(body, 'klinik.alamat_pajak');
  ELSIF position('{{klinik.alamat_pajak}}' IN body) = 0 THEN -- a text written before 0352: the address goes under the line with the NPWP
    body := regexp_replace(body, '(^|\n)([^\n]*\{\{klinik\.npwp\}\}[^\n]*)', E'\\1\\2\nAlamat PT {{klinik.alamat_pajak}}');
  END IF;
  IF v_vat = 0 THEN
    body := public.receipt_drop_field(body, 'struk.ppn');
  ELSIF position('{{struk.ppn}}' IN body) = 0 THEN
    body := body || E'\n\n{{struk.ppn}}';
  END IF;
  body := public.template_fill(body, v_vals);
END
$function$;
