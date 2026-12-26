-- HYG-AUDIT-114 (R3): refunds, the start gate, hand-over, visit close and the last collection of a receivable follow the money.
-- Rules already decided: BILL-1 (the initial treatment is paid before it starts), BILL-3 (a released addition), BILL-14 (a medical or clinic stop is
-- redone free or moved to balance), BILL-21 / DEC-090 (2)(3) (a pending cash refund blocks the hand-over; an undelivered line's dispensing is
-- cancelled), BILL-27 (revenue only on performance), DEC-083 (5) (the not_started tightening left open). Functions only: no table, column, grant or
-- row changes. Units are counted, never guessed from one line: a refund, a delivery and a waiting dispensing are compared with what the bill still holds.
-- What was delivered before this migration keeps the revenue its journal already posted (refund_net_cutover). Each function starts from its newest definition; subledger_performance from 0187 (HYG-AUDIT-109), whose body gives the 0186 rows.

-- ── 1. which invoice line bills a dispensing ──
-- The counter line by its id; a visit line linked to a selection row bills exactly that row's dispensing (DEC-119); an unlinked visit line bills the
-- visit's dispensings of its catalog item that no other issued line bills by link (a visit line and a prescription can only be matched by item).
CREATE FUNCTION public.dispensing_billed_by(d public.dispensings, l public.invoice_lines) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN d.tenant_id <> l.tenant_id THEN false
    WHEN d.invoice_line_id IS NOT NULL THEN d.invoice_line_id = l.id
    WHEN l.selection_item_id IS NOT NULL THEN l.selection_item_id IS NOT DISTINCT FROM d.selection_item_id
    ELSE l.plan_item_id IS NULL AND l.substitution_id IS NULL
     AND EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.visit_id = d.visit_id)
     AND EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = d.tenant_id AND si.id = d.stock_item_id AND si.catalog_item_id = l.item_id)
     AND NOT EXISTS (SELECT 1 FROM public.invoice_lines o JOIN public.invoices oi ON oi.tenant_id = o.tenant_id AND oi.id = o.invoice_id
                      WHERE o.tenant_id = d.tenant_id AND oi.visit_id = d.visit_id AND oi.state = 'issued' AND o.selection_item_id = d.selection_item_id) END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_billed_by(public.dispensings, public.invoice_lines) FROM PUBLIC;--> statement-breakpoint
-- The moment this migration ran: deliveries before it were posted without the refund rule and keep that value; correcting them is the accountant's.
DO $do$ BEGIN
  EXECUTE format('CREATE FUNCTION public.refund_net_cutover() RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $f$ SELECT %L::timestamptz $f$',
                 to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') || '+00');
END $do$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.refund_net_cutover() FROM PUBLIC;--> statement-breakpoint
-- The lines that bill the same units: a linked, addition or counter line is its own group; the unlinked ordinary lines of one catalog item on one
-- visit cannot be told apart (two facials are two lines), so they are read together, oldest first.
CREATE FUNCTION public.line_group(p_tenant uuid, p_line uuid) RETURNS uuid[]
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN l.plan_item_id IS NOT NULL OR l.selection_item_id IS NOT NULL OR l.substitution_id IS NOT NULL OR i.visit_id IS NULL OR i.consultation OR i.state <> 'issued'
              THEN ARRAY[l.id]
              ELSE ARRAY(SELECT o.id FROM public.invoices oi JOIN public.invoice_lines o ON o.tenant_id = oi.tenant_id AND o.invoice_id = oi.id
                          WHERE oi.tenant_id = p_tenant AND oi.visit_id = i.visit_id AND oi.state = 'issued' AND NOT oi.consultation AND o.item_id = l.item_id
                            AND o.plan_item_id IS NULL AND o.selection_item_id IS NULL AND o.substitution_id IS NULL ORDER BY o.created_at, o.id) END
    FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
   WHERE l.tenant_id = p_tenant AND l.id = p_line
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.line_group(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- Whether a visit line bills an execution of that visit: its own addition line, else an ordinary line of the service, never for an execution a
-- package session covers, an addition, or an item with its own line.
CREATE FUNCTION public.execution_billed_by(e public.treatment_executions, l public.invoice_lines) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN l.plan_item_id IS NOT NULL THEN l.plan_item_id = e.plan_item_id
    ELSE l.selection_item_id IS NULL AND l.substitution_id IS NULL AND l.item_id = public.package_plan_service(e.tenant_id, e.plan_item_id)
     AND NOT public.package_execution_covered(e.tenant_id, e.id) AND NOT public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id)
     AND (public.addition_line(e.tenant_id, e.visit_id, e.plan_item_id)).id IS NULL END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.execution_billed_by(public.treatment_executions, public.invoice_lines) FROM PUBLIC;--> statement-breakpoint
-- The units an execution of the item takes on a visit: the quantity chosen for it, else the plan's.
CREATE FUNCTION public.treatment_item_units(p_tenant uuid, p_visit uuid, p_item uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT ceil(s.quantity) FROM public.selection_items s WHERE s.tenant_id = p_tenant AND s.plan_item_id = p_item
                    ORDER BY (s.visit_id = p_visit) DESC, s.id DESC LIMIT 1),
                  (SELECT t.qty FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.id = p_item))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_item_units(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- The units of these lines still owed to the patient after p_taken units were delivered (or moved to balance after a stop). A refund takes a unit
-- once it reaches a whole unit's price (a smaller one is goodwill); one of delivered goods takes only what exceeds the delivered units. Negative:
-- more was delivered than billed. p_pending also counts requested cash refunds; p_line / p_amount / p_delivered add one refund being settled.
CREATE FUNCTION public.line_units_left(p_tenant uuid, p_lines uuid[], p_taken numeric, p_at timestamptz, p_pending boolean,
                                       p_line uuid DEFAULT NULL, p_amount bigint DEFAULT 0, p_delivered boolean DEFAULT false) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(x.quantity - x.und), 0) - p_taken - greatest(0, coalesce(sum(x.al - x.und), 0) - p_taken)
    FROM (SELECT l.quantity,
                 CASE WHEN l.line_total = 0 THEN 0 ELSE l.quantity - ceil(greatest(0, l.line_total - l.cancelled_amount - r.und)::numeric * l.quantity / l.line_total) END AS und,
                 CASE WHEN l.line_total = 0 THEN 0 ELSE l.quantity - ceil(greatest(0, l.line_total - l.cancelled_amount - r.al)::numeric * l.quantity / l.line_total) END AS al
            FROM public.invoice_lines l
           CROSS JOIN LATERAL (SELECT coalesce(sum(f.amount) FILTER (WHERE NOT f.delivered), 0) + CASE WHEN l.id = p_line AND NOT p_delivered THEN p_amount ELSE 0 END AS und,
                                      coalesce(sum(f.amount), 0) + CASE WHEN l.id = p_line THEN p_amount ELSE 0 END AS al
                                 FROM public.refunds f WHERE f.tenant_id = p_tenant AND f.invoice_line_id = l.id
                                  AND (f.state = 'paid' AND f.paid_at <= p_at OR p_pending AND f.state IN ('requested','approved'))) r
           WHERE l.tenant_id = p_tenant AND l.id = ANY (p_lines)) x
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.line_units_left(uuid, uuid[], numeric, timestamptz, boolean, uuid, bigint, boolean) FROM PUBLIC;--> statement-breakpoint
-- A line's group read event by event (deliveries, refunds out of the undelivered part, stopped treatments moved to balance) up to p_at / p_ref:
--   net        what a delivery of p_qty units then recognises without VAT (BILL-27). No refund before it, or a delivery older than the migration:
--              the unit share, as before 0188; after a refund: the rest of the value spread over the units still owed
--   gross_left the money of undelivered units still in the liability; units_left the units still owed; units_taken those delivered or moved
CREATE FUNCTION public.line_group_state(p_tenant uuid, p_line uuid, p_ref uuid, p_qty numeric, p_at timestamptz,
                                        OUT net bigint, OUT gross_left bigint, OUT units_left numeric, OUT units_taken numeric)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g uuid[] := public.line_group(p_tenant, p_line);
  l public.invoice_lines;
  v_visit uuid;
  v_net numeric;
  v_gross numeric;
  v_units numeric;
  v_refunded boolean := false;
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
      SELECT 'delivery', d.handed_at, d.id, d.quantity, ceil(d.quantity), 0, 0 FROM public.dispensings d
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
  net := CASE WHEN p_qty IS NULL THEN NULL
              WHEN NOT v_refunded OR p_at < public.refund_net_cutover() THEN floor(((l.line_total - l.vat_amount) * p_qty) / l.quantity)
              WHEN ceil(p_qty) >= units_left THEN v_net ELSE floor(v_net * ceil(p_qty) / units_left) END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.line_group_state(uuid, uuid, uuid, numeric, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- Whether any unit of the line was delivered (the refund screen, the receivable conversion). What one refund takes out is decided by refund_request.
CREATE OR REPLACE FUNCTION public.refund_line_delivered(l invoice_lines, i invoices)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT i.consultation -- T-079 (r1 P1-3): the consultation has been performed (11:119)
      OR EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = l.tenant_id AND (d.invoice_line_id = l.id OR d.visit_id = i.visit_id)
                    AND d.state = 'handed' AND public.dispensing_billed_by(d, l))
      OR i.visit_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.treatment_executions e
                                             WHERE e.tenant_id = l.tenant_id AND e.visit_id = i.visit_id AND e.state = 'finished' AND e.counted
                                               AND public.execution_billed_by(e, l))
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dispensing_blocker(d dispensings)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT coalesce(public.pharmacy_rx_blocker(d),
    CASE WHEN d.visit_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = d.tenant_id AND v.id = d.visit_id AND v.payment IN ('in_progress','blocked'))
              OR d.visit_id IS NULL AND EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                                  WHERE l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id
                                                    AND (i.state <> 'issued' OR public.kasir_outstanding(i.tenant_id, i.id) > 0))
         THEN 'payment_unpaid' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = d.tenant_id AND si.id = d.stock_item_id AND public.pharmacy_special(si.tenant_id, si.catalog_item_id))
         THEN 'special_item' END,
    -- T-078 (r1 #4): a product whose line has a pending refund is not handed over.
    -- 0188: a visit product too, through its linked or matching line; and none once refunds left no unit to hand over.
    (SELECT CASE WHEN x.pending THEN 'refund_pending'
                 WHEN x.refunded AND (SELECT s.units_left FROM public.line_group_state(d.tenant_id, x.line, NULL, NULL, 'infinity') s) <= 0 THEN 'refunded' END
       FROM (SELECT bool_or(public.refund_reserved(l.tenant_id, l.id) > 0) AS pending, bool_or(l.moved_to_balance > 0) AS refunded, (array_agg(l.id))[1] AS line
               FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
              WHERE l.tenant_id = d.tenant_id AND i.state = 'issued' AND (l.id = d.invoice_line_id OR i.visit_id = d.visit_id) AND public.dispensing_billed_by(d, l)) x))
$function$;--> statement-breakpoint
-- ── 2. refunds: delivery decided when the money leaves; an undelivered visit product cancelled; returns to the batch they came from ──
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
    IF NOT (NEW.destination = 'balance' AND NEW.state = 'paid' OR NEW.destination = 'cash' AND NEW.state = 'requested')
       OR NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                       WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.invoice_line_id AND i.id = NEW.invoice_id AND i.branch_id = NEW.branch_id
                         AND i.state = 'issued' AND NOT i.consultation AND public.patient_canonical(i.tenant_id, i.patient_id) = NEW.patient_id)
       OR NEW.destination = 'cash' AND NOT EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = NEW.tenant_id AND ap.id = NEW.approval_id
                                                    AND ap.type = 'refund_exception' AND ap.subject_kind = 'refund' AND ap.subject_id = NEW.id
                                                    AND ap.state = 'pending' AND ap.amount_rupiah = NEW.amount) THEN
      RAISE EXCEPTION 'a refund is taken from its issued line, with its own approval when in cash' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.patient_id, NEW.invoice_id, NEW.invoice_line_id, NEW.amount, NEW.destination,
      NEW.returned_quantity, NEW.reason, NEW.approval_id, NEW.requested_by, NEW.requested_as, NEW.requested_at, NEW.command_key)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.patient_id, OLD.invoice_id, OLD.invoice_line_id, OLD.amount, OLD.destination,
      OLD.returned_quantity, OLD.reason, OLD.approval_id, OLD.requested_by, OLD.requested_as, OLD.requested_at, OLD.command_key)
     -- 0188: delivered is read again when the refund is paid (the treatment may have been performed while it waited): false to true, once.
     OR NEW.delivered IS DISTINCT FROM OLD.delivered AND NOT (NEW.delivered AND OLD.state = 'approved' AND NEW.state = 'paid')
     OR NOT (OLD.state = 'requested' AND NEW.state IN ('approved','failed') OR OLD.state = 'approved' AND NEW.state IN ('paid','failed'))
     OR NEW.state <> 'paid' AND (NEW.balance_entry_id, NEW.cash_entry_id, NEW.paid_by, NEW.pay_key) IS DISTINCT FROM (OLD.balance_entry_id, OLD.cash_entry_id, OLD.paid_by, OLD.pay_key) THEN
    RAISE EXCEPTION 'a cash refund moves requested, approved, paid or failed once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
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
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'amount' - 'destination' - 'reason' - 'returned_quantity' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,12}$'
     OR coalesce(p ->> 'destination', 'balance') NOT IN ('balance','cash') OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500
     OR p ? 'returned_quantity' AND (jsonb_typeof(p -> 'returned_quantity') IS DISTINCT FROM 'number' OR (p ->> 'returned_quantity') !~ '^[1-9]\d{0,4}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund' USING ERRCODE = '22023';
  END IF;
  v_dest := coalesce(p ->> 'destination', 'balance');
  v_amount := (p ->> 'amount')::bigint;
  v_qty := (p ->> 'returned_quantity')::integer;
  -- Replay: the same key returns its refund.
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF r.id IS NOT NULL THEN
    IF r.invoice_line_id <> p_line OR r.amount <> v_amount OR r.destination <> v_dest THEN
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
  -- T-079 (r1 P2-3): a pending cash refund on this line that, with this balance refund, would complete the full refund and
  -- be absorbed whole by the re-charge is failed, releasing its room (else it stays approved and refund_pay refuses it).
  IF v_dest = 'balance' THEN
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
  IF v_dest = 'cash' THEN -- T-079 (plan §7.5): a cash refund the re-charge would absorb whole is a refund to balance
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
  v_delivered := v_qty IS NOT NULL OR v_amount > (SELECT x.gross_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x);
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
  IF v_dest = 'cash' THEN
    v_approval := public.approval_request('refund_exception', 'refund', v_id, btrim(p ->> 'reason'), i.branch_id, v_amount);
  END IF;
  r := ROW(v_id, a.tenant_id, i.branch_id, public.patient_canonical(i.tenant_id, i.patient_id), i.id, l.id, v_amount, v_dest, 'requested', v_delivered, 0, v_qty,
           btrim(p ->> 'reason'), v_approval, NULL, NULL, NULL, NULL, NULL, a.staff_id, a.role, clock_timestamp(), NULL, NULL, NULL, p_key, NULL, NULL)::public.refunds; -- T-085: + shift_id (stamped at payment)
  IF v_dest = 'balance' THEN
    SELECT * INTO s FROM public.refund_settle(r, a.staff_id, a.role, NULL);
  ELSE
    SELECT 0::bigint AS o_vat, NULL::uuid AS o_credit, NULL::uuid AS o_cash, 0::bigint AS o_deducted INTO s;
  END IF;
  INSERT INTO public.refunds (id, tenant_id, branch_id, patient_id, invoice_id, invoice_line_id, amount, destination, state, delivered, vat_reversed, returned_quantity,
                              reason, approval_id, balance_entry_id, paid_by, paid_as, paid_at, requested_by, requested_as, command_key)
  VALUES (v_id, a.tenant_id, i.branch_id, r.patient_id, i.id, l.id, v_amount, v_dest, CASE WHEN v_dest = 'balance' THEN 'paid' ELSE 'requested' END,
          v_delivered, coalesce(s.o_vat, 0), v_qty, btrim(p ->> 'reason'), v_approval, s.o_credit,
          CASE WHEN v_dest = 'balance' THEN a.staff_id END, CASE WHEN v_dest = 'balance' THEN a.role END, CASE WHEN v_dest = 'balance' THEN clock_timestamp() END,
          a.staff_id, a.role, p_key);
  PERFORM public.audit_append('money_correction', 'refund', v_id, 'success', CASE WHEN v_dest = 'balance' THEN 'refund_to_balance' ELSE 'refund_cash_requested' END);
  RETURN jsonb_build_object('refund_id', v_id, 'state', CASE WHEN v_dest = 'balance' THEN 'paid' ELSE 'requested' END, 'approval_id', v_approval,
                            'fee_deducted', coalesce(s.o_deducted, 0));
END
$function$;--> statement-breakpoint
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
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'details' <> '{}'::jsonb OR coalesce(p ->> 'method', '') NOT IN ('cash','transfer')
     OR p ? 'details' AND (p ->> 'method' <> 'transfer' OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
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
  v_fee := public.consultation_recharge_due(r.tenant_id, r.invoice_line_id, r.amount);
  IF v_fee.id IS NOT NULL AND v_fee.fee_amount >= r.amount THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_absorbed_by_fee' USING ERRCODE = '55000';
  END IF;
  IF NOT public.kasir_method_enabled(p ->> 'method', clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  END IF;
  -- 0188: the treatment may have been performed since the request; what the refund reverses (liability or revenue) follows the delivery now.
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_line_id FOR UPDATE;
  r.delivered := r.delivered OR r.amount > (SELECT x.gross_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x);
  SELECT * INTO s FROM public.refund_settle(r, a.staff_id, a.role, p ->> 'method');
  UPDATE public.refunds SET state = 'paid', delivered = r.delivered, vat_reversed = s.o_vat, balance_entry_id = s.o_credit, cash_entry_id = s.o_cash, paid_method = p ->> 'method',
         paid_details = p -> 'details', paid_by = a.staff_id, paid_as = a.role, paid_at = clock_timestamp(), pay_key = p_key
   WHERE tenant_id = r.tenant_id AND id = r.id;
  PERFORM public.audit_append('money_correction', 'refund', r.id, 'success', 'refund_cash_paid');
  RETURN jsonb_build_object('refund_id', r.id, 'state', 'paid', 'fee_deducted', coalesce(s.o_deducted, 0));
END
$function$;--> statement-breakpoint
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
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_id;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_line_id FOR UPDATE;
  v_vat := least(l.vat_recognised_amount - l.vat_reversed_amount, CASE WHEN l.line_total = 0 THEN 0 ELSE (l.vat_recognised_amount * r.amount) / l.line_total END);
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
    v_fee := public.consultation_recharge_due(r.tenant_id, l.id, r.amount);
  IF v_fee.id IS NOT NULL THEN
    o_deducted := public.consultation_recharge(v_fee, 'refund', r.id, r.amount, p_staff, p_role);
  END IF;
  IF r.destination = 'cash' AND r.amount - o_deducted > 0 THEN
    o_cash := public.balance_post(r.tenant_id, r.patient_id, r.branch_id, 'cash_refund', -(r.amount - o_deducted),
                                  jsonb_build_object('source_kind', 'refund', 'source_id', r.id), 'cash_refund:' || r.id::text, p_staff, p_role);
  END IF;
  -- The returned product (scenario 15 J2): back to its dispensed batches and depot, newest batch last.
  IF r.returned_quantity IS NOT NULL THEN
    v_left := r.returned_quantity;
    -- 0188: less what earlier refunds of this line (or of its group) already returned to that batch and depot.
    FOR dl IN SELECT (array_agg(d.id ORDER BY d.handed_at, x.id))[1] AS disp, d.depot_id, x.batch_id,
                     sum(x.quantity) - coalesce((SELECT sum(m.quantity) FROM public.stock_movements m JOIN public.refunds e ON e.tenant_id = m.tenant_id AND e.id = m.source_id
                                                  WHERE m.tenant_id = r.tenant_id AND m.source_kind = 'refund' AND m.kind = 'return' AND m.batch_id = x.batch_id
                                                    AND m.depot_id = d.depot_id AND e.invoice_line_id = ANY (v_group)), 0) AS quantity
                FROM public.dispensings d JOIN public.dispensing_lines x ON x.tenant_id = d.tenant_id AND x.dispensing_id = d.id
               WHERE d.tenant_id = r.tenant_id AND d.state = 'handed' AND (d.invoice_line_id = l.id OR d.visit_id = i.visit_id) AND public.dispensing_billed_by(d, l)
               GROUP BY d.depot_id, x.batch_id ORDER BY min(d.handed_at), (array_agg(x.id ORDER BY d.handed_at, x.id))[1] LOOP
      EXIT WHEN v_left <= 0;
      CONTINUE WHEN dl.quantity <= 0;
      v_q := least(v_left, dl.quantity);
      PERFORM public.stock_move_depot(r.tenant_id, dl.batch_id, dl.depot_id, 'return', v_q, NULL, 'refund', r.id, p_staff, p_role, NULL);
      v_left := v_left - v_q;
      v_disp := dl.disp;
    END LOOP;
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (r.tenant_id, r.branch_id, 'ProductReturned', 'refund', r.id, p_staff, p_role, jsonb_build_object('refund_id', r.id, 'dispensing_id', v_disp));
  END IF;
  -- DEC-090 (3): what the refund takes back undelivered is not handed over any more (0188: a visit product's too). Unit by unit: a goodwill refund
  -- keeps the dispensings, one of two units leaves the other waiting. An unlinked line bills by catalog item, so what no line could be linked to (a
  -- prescription, a fractional row) goes first; the newest first.
  SELECT x.units_left, x.units_taken INTO g FROM public.line_group_state(r.tenant_id, r.invoice_line_id, NULL, NULL, 'infinity') x;
  v_left := g.units_left - greatest(0, public.line_units_left(r.tenant_id, v_group, g.units_taken, 'infinity', false, r.invoice_line_id, r.amount, r.delivered));
  IF v_left > 0 THEN
    FOR dl IN SELECT d.id, d.quantity FROM public.dispensings d
               WHERE d.tenant_id = r.tenant_id AND d.state IN ('queued','prepared') AND (d.invoice_line_id = l.id OR d.visit_id = i.visit_id) AND public.dispensing_billed_by(d, l)
               ORDER BY (d.prescription_item_id IS NOT NULL OR d.quantity <> trunc(d.quantity)) DESC, d.queued_at DESC, d.id DESC FOR UPDATE OF d LOOP
      EXIT WHEN v_left <= 0;
      IF dl.quantity > v_left THEN
        UPDATE public.dispensings SET quantity = quantity - v_left WHERE tenant_id = r.tenant_id AND id = dl.id;
      ELSE
        UPDATE public.dispensings SET state = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = p_staff, cancel_reason = 'Dikembalikan ke pasien'
         WHERE tenant_id = r.tenant_id AND id = dl.id;
      END IF;
      v_left := v_left - ceil(dl.quantity);
    END LOOP;
    IF i.visit_id IS NOT NULL THEN
      PERFORM public.pharmacy_visit_steps(i.tenant_id, i.visit_id);
    END IF;
  END IF;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (r.tenant_id, r.branch_id, 'RefundPaid', 'refund', r.id, p_staff, p_role,
          jsonb_build_object('refund_id', r.id, 'destination', r.destination) || CASE WHEN p_method IS NOT NULL THEN jsonb_build_object('method', p_method) ELSE '{}'::jsonb END);
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
END
$function$;--> statement-breakpoint
-- A waiting dispensing may lose units to a refund (re-created from 0087 with one block).
CREATE OR REPLACE FUNCTION public.dispensings_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'dispensings are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'queued' OR NEW.prepared_at IS NOT NULL
       OR NEW.visit_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = NEW.tenant_id AND v.branch_id = NEW.branch_id AND v.id = NEW.visit_id AND v.closed_at IS NULL)
       OR NEW.visit_id IS NULL AND NOT EXISTS (
            SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
             WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.invoice_line_id AND i.branch_id = NEW.branch_id AND i.counter AND i.state = 'issued'
               AND i.patient_id IS NOT DISTINCT FROM NEW.patient_id) THEN
      RAISE EXCEPTION 'a dispensing opens queued on an open visit or an issued counter sale' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- 0188: a refund of some of the units lowers a waiting dispensing; nothing else changes with it, and it never grows.
  IF OLD.state IN ('queued','prepared') AND NEW.quantity > 0 AND NEW.quantity < OLD.quantity AND to_jsonb(NEW) - 'quantity' = to_jsonb(OLD) - 'quantity' THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.visit_id, NEW.patient_id, NEW.selection_item_id, NEW.prescription_item_id, NEW.invoice_line_id, NEW.stock_item_id, NEW.quantity,
      NEW.external_use, NEW.queued_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.visit_id, OLD.patient_id, OLD.selection_item_id, OLD.prescription_item_id, OLD.invoice_line_id, OLD.stock_item_id, OLD.quantity,
      OLD.external_use, OLD.queued_at)
     OR OLD.state IN ('handed','cancelled')
     OR NOT (OLD.state = 'queued' AND NEW.state IN ('prepared','cancelled') OR OLD.state = 'prepared' AND NEW.state IN ('handed','cancelled'))
     OR OLD.prepared_at IS NOT NULL AND (NEW.prepared_at, NEW.prepared_by, NEW.prepare_key, NEW.depot_id) IS DISTINCT FROM (OLD.prepared_at, OLD.prepared_by, OLD.prepare_key, OLD.depot_id) THEN
    RAISE EXCEPTION 'a dispensing moves queued → prepared → handed or cancelled, once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- ── 3. revenue on performance is net of what an earlier refund took out of the line (line_group_state, BILL-27) ──
CREATE OR REPLACE FUNCTION public.ledger_rule_treatment_line(p_tenant uuid, p_execution uuid, p_line uuid, p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  e public.treatment_executions;
  l public.invoice_lines;
  v_qty numeric;
  v_net bigint;
  v_vat bigint;
BEGIN
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.id = p_execution;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = p_line;
  IF e.id IS NULL OR l.id IS NULL OR e.state <> 'finished' OR NOT e.counted OR public.discount_pending(p_tenant, l.id) THEN
    RETURN NULL;
  END IF;
  v_qty := (SELECT t.qty FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.id = e.plan_item_id);
  v_net := (SELECT s.net FROM public.line_group_state(p_tenant, l.id, e.id, v_qty, e.finished_at) s);
  v_vat := coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.object_kind = 'line' AND v.object_id = l.id
                       AND v.cause = 'line_delivery' AND v.source_id = e.id), 0);
  RETURN public.ledger_post(p_tenant, 'auto', 'treatment_finished:' || e.id || ':' || l.id, 'TreatmentFinished', 'treatment_execution', e.id, p_event,
    public.tax_local_date(p_tenant, e.finished_at, e.branch_id),
    jsonb_build_array(public.jl('liability_paid_not_delivered', e.branch_id, v_net + v_vat, 0),
                      public.jl(public.ledger_revenue(p_tenant, l.item_id, false), e.branch_id, 0, v_net),
                      public.jl('vat_payable', e.branch_id, 0, v_vat)), NULL, NULL, NULL);
END
$function$;--> statement-breakpoint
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
  v_net := (SELECT s.net FROM public.line_group_state(p_tenant, l.id, d.id, d.quantity, d.handed_at) s);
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
CREATE OR REPLACE FUNCTION public.subledger_performance(p_tenant uuid, p_from timestamptz DEFAULT '-infinity', p_to timestamptz DEFAULT 'infinity')
RETURNS TABLE (at timestamptz, branch_id uuid, amount bigint, source_kind text, source_id uuid, line_id uuid)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp SET jit = off SET plan_cache_mode = force_custom_plan AS $$
#variable_conflict use_column
BEGIN
RETURN QUERY
WITH rf AS MATERIALIZED (SELECT DISTINCT unnest(public.line_group(p_tenant, r.invoice_line_id)) AS line_id FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND NOT r.delivered)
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
        (SELECT DISTINCT ON (d.id) d.id, d.branch_id, d.handed_at, d.quantity, l.id, l.line_total, l.vat_amount, l.quantity
           FROM public.dispensings d
           JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
           JOIN public.invoices i ON i.tenant_id = d.tenant_id AND i.visit_id = d.visit_id AND i.state = 'issued'
           JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.item_id = si.catalog_item_id
            AND l.plan_item_id IS NULL AND l.substitution_id IS NULL
          WHERE d.tenant_id = p_tenant AND d.state = 'handed' AND d.invoice_line_id IS NULL AND d.handed_at >= p_from AND d.handed_at <= p_to AND (d.handed_at < p_to OR p_to = 'infinity')
            AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)
          ORDER BY d.id, (l.selection_item_id = d.selection_item_id) DESC NULLS LAST, (l.selection_item_id IS NULL) DESC, l.created_at, l.id)) x
  LEFT JOIN rf ON rf.line_id = x.line_id
UNION ALL
-- a charged (or recharged) consultation fee
SELECT c.at, f.branch_id, -(l.line_total - l.vat_amount), 'consultation_fee', f.id, l.id
  FROM public.consultation_fees f JOIN public.invoice_lines l ON l.tenant_id = f.tenant_id AND l.id = f.fee_line_id
 CROSS JOIN LATERAL (SELECT CASE WHEN f.state = 'recharged' THEN f.recharged_at ELSE f.decided_at END AS at) c
 WHERE f.tenant_id = p_tenant AND f.state IN ('charged','recharged') AND c.at >= p_from AND (c.at < p_to OR p_to = 'infinity');
END
$$;--> statement-breakpoint
-- ── 4. the start gate: a treatment starts only against money that is still there ──
-- The item and the items an approved plan change replaced (clinical_request_decide): a bill may still name the replaced service.
CREATE FUNCTION public.treatment_item_chain(p_tenant uuid, p_item uuid, OUT items uuid[], OUT services uuid[])
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH RECURSIVE c AS (
    SELECT t.id, t.plan_id, t.request_id, t.catalog_version_id FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.id = p_item
    UNION ALL
    SELECT o.id, o.plan_id, o.request_id, o.catalog_version_id FROM c JOIN public.plan_items o
        ON o.tenant_id = p_tenant AND o.plan_id = c.plan_id AND o.removed_by_request_id = c.request_id)
  SELECT array_agg(c.id), array_agg(DISTINCT cv.item_id) FROM c JOIN public.catalog_versions cv ON cv.tenant_id = p_tenant AND cv.id = c.catalog_version_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_item_chain(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- The service an item was chosen (and so billed) as: its own, or that of the item an approved change replaced after the selection.
CREATE FUNCTION public.treatment_billed_service(p_tenant uuid, p_item uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.package_plan_service(p_tenant, coalesce(
    (SELECT s.plan_item_id FROM public.treatment_item_chain(p_tenant, p_item) k JOIN public.selection_items s ON s.tenant_id = p_tenant AND s.plan_item_id = ANY (k.items)
      ORDER BY (s.plan_item_id = p_item) DESC, s.id DESC LIMIT 1), p_item))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_billed_service(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- An issued addition line of the item, or of the item it replaced; this visit's first.
CREATE FUNCTION public.treatment_own_line(p_tenant uuid, p_visit uuid, p_item uuid) RETURNS public.invoice_lines
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT l.* FROM public.treatment_item_chain(p_tenant, p_item) k JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.plan_item_id = ANY (k.items)
    JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
   WHERE i.state = 'issued' ORDER BY (i.visit_id = p_visit) DESC, l.created_at, l.id LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_own_line(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- The ordinary lines of these services on a visit against the treatments that took from them. billed: units on issued ordinary lines; taken: units of
-- treatments running, counted, or stopped and moved to balance (an uncounted stop keeps its unit, BILL-14; package sessions, additions and items with
-- their own line take none); taken_new: those started since this migration; lines / paid_lines: the lines, and those with nothing left to pay.
CREATE FUNCTION public.treatment_visit_units(p_tenant uuid, p_visit uuid, p_services uuid[],
                                             OUT billed numeric, OUT taken numeric, OUT taken_new numeric, OUT lines uuid[], OUT paid_lines uuid[], OUT unpaid numeric)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH l AS (SELECT il.id, il.quantity, il.line_total - il.cancelled_amount - il.receivable_amount - public.kasir_line_paid(il.tenant_id, il.id) <= 0 AS paid
               FROM public.invoices i JOIN public.invoice_lines il ON il.tenant_id = i.tenant_id AND il.invoice_id = i.id
              WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND NOT i.consultation AND il.item_id = ANY (p_services)
                AND il.plan_item_id IS NULL AND il.substitution_id IS NULL),
  e AS (SELECT public.treatment_item_units(p_tenant, p_visit, x.plan_item_id) AS units, x.started_at FROM public.treatment_executions x
         WHERE x.tenant_id = p_tenant AND x.visit_id = p_visit AND public.treatment_billed_service(p_tenant, x.plan_item_id) = ANY (p_services)
           AND (x.state <> 'finished' OR x.counted OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.source_kind = 'treatment_execution' AND b.source_id = x.id))
           AND NOT public.package_execution_covered(p_tenant, x.id) AND NOT public.addition_of_visit(p_tenant, p_visit, x.plan_item_id)
           AND (public.treatment_own_line(p_tenant, p_visit, x.plan_item_id)).id IS NULL)
  SELECT (SELECT coalesce(sum(l.quantity), 0) FROM l), (SELECT coalesce(sum(e.units), 0) FROM e),
         (SELECT coalesce(sum(e.units) FILTER (WHERE e.started_at >= public.refund_net_cutover()), 0) FROM e),
         (SELECT coalesce(array_agg(l.id), '{}') FROM l), (SELECT coalesce(array_agg(l.id) FILTER (WHERE l.paid), '{}') FROM l),
         (SELECT coalesce(sum(l.quantity) FILTER (WHERE NOT l.paid), 0) FROM l)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_visit_units(uuid, uuid, uuid[]) FROM PUBLIC;--> statement-breakpoint
-- The units the patient's ordinary bills still hold for an item on this visit; negative: more was performed than billed. p_mode: billed (refunds
-- ignored), kept (after paid refunds), free (also after pending cash refunds). The visit's own bill first. An item that began on another visit
-- (examined, chosen, billed or started there) and was not performed there may also use what those visits left: a free redo after a medical or clinic
-- stop (BILL-14, PR-14), or a treatment paid but not started that day. A unit serves once: what another visit performed beyond its own bill is
-- taken off.
CREATE FUNCTION public.treatment_units_left(v public.visits, p_item uuid, p_mode text) RETURNS numeric
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k record;
  o record;
  w record;
  u record;
  v_left numeric := 0;
  v_early numeric := 0;
  v_late numeric := 0;
  v_others numeric;
  v_related boolean;
BEGIN
  SELECT * INTO k FROM public.treatment_item_chain(v.tenant_id, p_item);
  SELECT * INTO o FROM public.treatment_visit_units(v.tenant_id, v.id, k.services);
  FOR w IN SELECT DISTINCT x.id, x.checked_in_at < v.checked_in_at AS early FROM public.examinations e JOIN public.visits x ON x.tenant_id = e.tenant_id AND x.id = e.visit_id
            WHERE e.tenant_id = v.tenant_id AND x.id <> v.id
              AND e.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id))) LOOP
    SELECT * INTO u FROM public.treatment_visit_units(v.tenant_id, w.id, k.services);
    -- an unpaid line lends nothing to another visit; its own visit's treatments are counted against it first
    v_left := v_left + greatest(0, CASE WHEN p_mode = 'billed' THEN u.billed - u.unpaid - greatest(0, u.taken - u.unpaid)
                                        ELSE public.line_units_left(v.tenant_id, u.paid_lines, greatest(0, u.taken - u.unpaid), 'infinity', p_mode = 'free') END);
    IF w.early THEN
      v_early := v_early + greatest(0, u.taken_new - u.billed);
    ELSE
      v_late := v_late + greatest(0, u.taken_new - u.billed);
    END IF;
  END LOOP;
  v_others := greatest(0, v_left - v_early) - v_late;
  v_related := NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.plan_item_id = ANY (k.items) AND e.visit_id <> v.id
                             AND (e.state <> 'finished' OR e.counted OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = e.tenant_id
                                    AND b.source_kind = 'treatment_execution' AND b.source_id = e.id)))
    AND (EXISTS (SELECT 1 FROM public.plan_items t JOIN public.examinations e ON e.tenant_id = t.tenant_id AND e.id = t.examination_id
                  WHERE t.tenant_id = v.tenant_id AND t.id = ANY (k.items) AND e.visit_id <> v.id)
      OR EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = v.tenant_id AND s.plan_item_id = ANY (k.items) AND s.visit_id <> v.id)
      OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.plan_item_id = ANY (k.items) AND e.visit_id <> v.id));
  IF NOT v_related THEN -- its own bill only, less this visit's treatments that no earlier bill holds
    o.taken := greatest(0, o.taken - greatest(0, v_others));
    v_others := least(0, v_others);
  END IF;
  RETURN v_others + CASE WHEN p_mode = 'billed' THEN o.billed - o.taken ELSE public.line_units_left(v.tenant_id, o.lines, o.taken, 'infinity', p_mode = 'free') END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_units_left(public.visits, uuid, text) FROM PUBLIC;--> statement-breakpoint
-- Why the item may not start for money reasons, or NULL (BILL-1, BILL-3, BILL-8, BILL-14, DEC-085 (3)):
--   payment_unpaid   an unpaid bill, or an item no paid line, reserved package session, release or earlier payment covers
--   refund_pending   its line's money waits in a cash refund (DEC-090 (2)); refunded: it was given back
CREATE FUNCTION public.treatment_payment_blocker(v public.visits, p_item uuid) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_addition boolean;
  v_released boolean;
  v_need numeric := public.treatment_item_units(v.tenant_id, v.id, p_item);
  v_taken numeric;
  l public.invoice_lines;
BEGIN
  IF v.payment = 'blocked' THEN
    RETURN 'payment_unpaid';
  END IF;
  IF (public.package_covering_session(v.tenant_id, v.id, p_item)).id IS NOT NULL THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued'
               AND public.invoice_is_ordinary(i.tenant_id, i.id) AND public.kasir_outstanding(i.tenant_id, i.id) > 0)
     OR v.payment = 'in_progress' AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued')
        AND NOT public.addition_unbilled_counted(v.tenant_id, v.id) THEN
    RETURN 'payment_unpaid';
  END IF;
  v_addition := public.addition_of_visit(v.tenant_id, v.id, p_item);
  v_released := v_addition AND EXISTS (SELECT 1 FROM public.addition_releases r WHERE r.tenant_id = v.tenant_id AND r.visit_id = v.id AND r.plan_item_id = p_item);
  -- An addition is judged by its own line only, on a later visit too (BILL-14): never by another line of the same service.
  l := public.treatment_own_line(v.tenant_id, v.id, p_item);
  IF l.id IS NOT NULL THEN
    v_taken := (SELECT coalesce(sum(public.treatment_item_units(e.tenant_id, e.visit_id, e.plan_item_id)), 0)
                  FROM public.treatment_item_chain(v.tenant_id, p_item) k JOIN public.treatment_executions e ON e.plan_item_id = ANY (k.items)
                 WHERE e.tenant_id = v.tenant_id AND NOT public.package_execution_covered(e.tenant_id, e.id)
                   AND (e.state <> 'finished' OR e.counted OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = e.tenant_id
                          AND b.source_kind = 'treatment_execution' AND b.source_id = e.id)));
    IF public.line_units_left(v.tenant_id, ARRAY[l.id], v_taken, 'infinity', true) >= v_need THEN
      IF v_released OR public.kasir_line_paid(l.tenant_id, l.id) >= l.line_total - l.cancelled_amount THEN
        RETURN NULL;
      ELSIF v_addition THEN
        RETURN 'payment_unpaid';
      END IF;
    ELSIF v_addition THEN
      RETURN CASE WHEN public.line_units_left(v.tenant_id, ARRAY[l.id], v_taken, 'infinity', false) >= v_need THEN 'refund_pending' ELSE 'refunded' END;
    END IF;
  ELSIF v_addition THEN
    RETURN CASE WHEN NOT v_released THEN 'payment_unpaid' END;
  END IF;
  RETURN CASE WHEN public.treatment_units_left(v, p_item, 'free') >= v_need THEN NULL
              WHEN public.treatment_units_left(v, p_item, 'kept') >= v_need THEN 'refund_pending'
              WHEN EXISTS (SELECT 1 FROM public.treatment_item_chain(v.tenant_id, p_item) k CROSS JOIN LATERAL public.treatment_visit_units(v.tenant_id, v.id, k.services) u WHERE u.billed > 0)
                   AND public.treatment_units_left(v, p_item, 'billed') >= v_need THEN 'refunded'
              ELSE 'payment_unpaid' END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_payment_blocker(public.visits, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_payment_unpaid(v public.visits, p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.treatment_payment_blocker(v, p_item) IS NOT NULL
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_item_blockers(v visits, p_item uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  b text[] := '{}';
  e public.examinations;
  t public.plan_items;
  k public.procedure_consents;
BEGIN
  SELECT * INTO t FROM public.plan_items x WHERE x.tenant_id = v.tenant_id AND x.id = p_item;
  b := array_remove(ARRAY[public.treatment_payment_blocker(v, p_item)], NULL);
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id;
  IF e.id IS NULL OR e.state <> 'signed' THEN b := b || 'examination_unsigned'::text; END IF;
  IF EXISTS (SELECT 1 FROM public.contraindication_reviews r WHERE r.tenant_id = v.tenant_id AND r.examination_id = e.id AND r.plan_item_id = t.id AND r.decision = 'blocked')
     OR EXISTS (SELECT 1 FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.id = t.catalog_version_id AND NULLIF(btrim(cv.contraindications), '') IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM public.contraindication_reviews r WHERE r.tenant_id = v.tenant_id AND r.examination_id = e.id AND r.plan_item_id = t.id AND r.decision = 'cleared') THEN
    b := b || 'contraindication_unresolved'::text;
  END IF;
  SELECT * INTO k FROM public.procedure_consents x WHERE x.tenant_id = v.tenant_id AND x.plan_id = t.plan_id AND x.state = 'active';
  IF k.id IS NULL THEN
    b := b || 'consent_missing'::text;
  ELSIF public.consent_state(v.tenant_id, t.plan_id) <> 'active' THEN
    b := b || 'consent_mismatch'::text;
  END IF;
  RETURN b;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_start(p_key text, p_visit uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.treatment_actor();
  v public.visits := public.treatment_visit_locked(a.tenant_id, a.branch_id, p_visit);
  r public.material_requests;
  v_item uuid;
  v_performer uuid;
  v_assistant uuid;
  v_supervisor uuid;
  v_room uuid;
  v_request uuid;
  g jsonb;
  b jsonb;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR (p -> 'identity_confirmed') IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: confirm the patient''s identity' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_item := NULLIF(p ->> 'plan_item_id', '')::uuid;
    v_performer := NULLIF(p ->> 'performer_id', '')::uuid;
    v_assistant := NULLIF(p ->> 'assistant_id', '')::uuid;
    v_supervisor := NULLIF(p ->> 'supervisor_id', '')::uuid;
    v_room := NULLIF(p ->> 'room_id', '')::uuid;
    v_request := NULLIF(p ->> 'material_request_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start' USING ERRCODE = '22023';
  END;
  IF v_item IS NULL OR v_performer IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: plan item and performer' USING ERRCODE = '22023';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the visit is closed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.plan_item_id = v_item) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: this item was already started on this visit' USING ERRCODE = '55000';
  END IF;
  -- People (P2-3): the assistant a room role of the branch ≠ performer; a supervisor a credentialed doctor ≠ performer.
  IF v_assistant IS NOT NULL AND (v_assistant = v_performer OR NOT (public.consent_staff_role(v.tenant_id, v_assistant, v.branch_id, 'doctor')
       OR public.consent_staff_role(v.tenant_id, v_assistant, v.branch_id, 'nurse') OR public.consent_staff_role(v.tenant_id, v_assistant, v.branch_id, 'therapist'))) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: assistant' USING ERRCODE = '22023';
  END IF;
  IF v_supervisor IS NOT NULL AND (v_supervisor = v_performer OR NOT public.consent_staff_role(v.tenant_id, v_supervisor, v.branch_id, 'doctor')
       OR NOT public.credential_valid(v_supervisor, v.branch_id, clock_timestamp())) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: supervisor' USING ERRCODE = '22023';
  END IF;
  -- The material request (P1-1): issued, unconsumed, of this visit, for this item or none, not linked elsewhere.
  IF v_request IS NOT NULL THEN
    SELECT * INTO r FROM public.material_requests x WHERE x.tenant_id = v.tenant_id AND x.id = v_request FOR UPDATE;
    IF NOT FOUND OR r.branch_id <> v.branch_id OR r.visit_id <> v.id OR (r.plan_item_id IS NOT NULL AND r.plan_item_id <> v_item) OR r.state <> 'issued'
       OR EXISTS (SELECT 1 FROM public.material_consumptions c WHERE c.tenant_id = r.tenant_id AND c.request_id = r.id)
       OR EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = r.tenant_id AND x.material_request_id = r.id) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: material request' USING ERRCODE = '22023';
    END IF;
    v_room := coalesce(v_room, (SELECT d.room_id FROM public.depots d WHERE d.tenant_id = r.tenant_id AND d.id = r.room_depot_id));
  END IF;
  IF v_room IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.rooms x WHERE x.tenant_id = v.tenant_id AND x.branch_id = v.branch_id AND x.id = v_room AND x.kind = 'treatment' AND x.is_active) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: room' USING ERRCODE = '22023';
  END IF;
  -- The gate (0073) for this item, performer and supervisor; payment by the per-item rule (0188 treatment_payment_blocker:
  -- the item paid and not refunded, a package session, a free redo; an addition released or paid).
  g := public.treatment_start_check(v.id, ARRAY[v_item], v_performer, v_supervisor);
  b := g -> 'blockers';
  IF public.treatment_payment_blocker(v, v_item) IS NOT NULL THEN
    b := b || to_jsonb(public.treatment_payment_blocker(v, v_item));
  END IF;
  IF jsonb_array_length(b) > 0 THEN
    RAISE EXCEPTION 'ERR_START_BLOCKED: %', (SELECT string_agg(x, ',') FROM jsonb_array_elements_text(b) x) USING ERRCODE = 'P0422';
  END IF;
  BEGIN
    INSERT INTO public.treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, room_id, material_request_id, performer_staff_id, assisting_staff_id,
                                             supervisor_staff_id, identity_confirmed, started_by, started_as, start_command_key)
    VALUES (v.tenant_id, v.branch_id, v.id, v_item, v_room, v_request, v_performer, v_assistant, v_supervisor, true, a.staff_id, a.role, p_key)
    RETURNING id INTO v_id;
    INSERT INTO public.treatment_execution_events (tenant_id, branch_id, visit_id, execution_id, kind, command_key, by, "as")
    VALUES (v.tenant_id, v.branch_id, v.id, v_id, 'start', p_key, a.staff_id, a.role);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a start with this key exists' USING ERRCODE = '23505';
  END;
  UPDATE public.visits SET treatment = 'in_progress' WHERE tenant_id = v.tenant_id AND id = v.id;
  PERFORM public.audit_append('sign', 'treatment_execution', v_id, 'success', 'treatment_started');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v.branch_id, 'TreatmentStarted', 'treatment_execution', v_id,
          jsonb_build_object('execution_id', v_id, 'visit_id', v.id, 'plan_item_id', v_item, 'performer_id', v_performer));
  RETURN v_id;
END
$function$;--> statement-breakpoint
-- ── 5. closing: a performed treatment is billed, covered or prepaid ──
-- A counted initial treatment of the visit that no bill, package session or earlier payment covers (an addition: addition_unbilled_counted). Billed
-- units, not paid ones: money given back after the performance leaves nothing to bill. Only while the cashier can still issue the visit's initial bill
-- (one per visit, DEC-085 (4)): a visit whose bill is issued closes as before 0188, never stuck on a bill nobody can make.
CREATE FUNCTION public.treatment_unbilled_counted(v public.visits) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND public.invoice_is_ordinary(i.tenant_id, i.id))
     AND EXISTS (SELECT 1 FROM public.treatment_executions e
    WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND e.counted
      AND NOT public.package_execution_covered(e.tenant_id, e.id) AND NOT public.addition_of_visit(e.tenant_id, v.id, e.plan_item_id)
      AND (public.treatment_own_line(e.tenant_id, v.id, e.plan_item_id)).id IS NULL
      AND public.treatment_units_left(v, e.plan_item_id, 'billed') < 0)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_unbilled_counted(public.visits) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.visit_close(p_visit uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.visit_actor();
  v public.visits;
BEGIN
  SELECT * INTO v FROM public.visits WHERE tenant_id = a.tenant_id AND id = p_visit FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, v.branch_id);
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_closed' USING ERRCODE = '55000';
  END IF;
  IF public.addition_unbilled_counted(v.tenant_id, v.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: unbilled_addition' USING ERRCODE = '55000';
  END IF;
  IF public.treatment_unbilled_counted(v) THEN -- 0188 (BILL-1)
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: unbilled_treatment' USING ERRCODE = '55000';
  END IF;
  IF v.payment IN ('in_progress','blocked') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: unpaid_bill' USING ERRCODE = '55000';
  END IF;
  IF v.dispensing IN ('in_progress','blocked') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pending_dispensing' USING ERRCODE = '55000';
  END IF;
  IF v.treatment IN ('in_progress','blocked') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pending_treatment' USING ERRCODE = '55000';
  END IF;
  -- T-079 (PR-12, 17:341): the consultation fee is decided before the visit closes (may refuse consultation_fee_due).
  PERFORM public.consultation_fee_on_close(v, a.staff_id, a.role);
  IF v.appointment_id IS NOT NULL THEN
    UPDATE public.resource_reservations SET active = false
     WHERE tenant_id = v.tenant_id AND branch_id = v.branch_id AND appointment_id = v.appointment_id AND active;
  END IF;
  -- HYG-AUDIT-2 (0144): a step still not started when the visit closes did not apply to it; it closes as not_needed in
  -- the same statement (a closed visit is final), so the board never shows a finished visit as unpaid or waiting.
  UPDATE public.visits SET closed_at = clock_timestamp(), closed_by = a.staff_id,
         intake = CASE WHEN intake = 'not_started' THEN 'not_needed' ELSE intake END,
         doctor = CASE WHEN doctor = 'not_started' THEN 'not_needed' ELSE doctor END,
         selection = CASE WHEN selection = 'not_started' THEN 'not_needed' ELSE selection END,
         consent = CASE WHEN consent = 'not_started' THEN 'not_needed' ELSE consent END,
         payment = CASE WHEN payment = 'not_started' THEN 'not_needed' ELSE payment END,
         preparation = CASE WHEN preparation = 'not_started' THEN 'not_needed' ELSE preparation END,
         treatment = CASE WHEN treatment = 'not_started' THEN 'not_needed' ELSE treatment END,
         dispensing = CASE WHEN dispensing = 'not_started' THEN 'not_needed' ELSE dispensing END
   WHERE tenant_id = v.tenant_id AND id = v.id
  RETURNING * INTO v;
  UPDATE public.queue_tickets SET state = 'done' WHERE tenant_id = v.tenant_id AND visit_id = v.id AND state <> 'done'; -- T-048
  PERFORM public.visit_changed(v, 'VisitClosed', 'visit_closed');
END
$function$;--> statement-breakpoint
-- ── 6. the last collection of a receivable withdraws its pending write-off request ──
CREATE OR REPLACE FUNCTION public.receivable_collect(p_key text, p_receivable uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  r public.receivables;
  b public.branches;
  v_at timestamptz := clock_timestamp();
  v_amount bigint;
  v_open bigint;
  v_number text;
  v_receipt uuid;
  v_pay uuid;
  v_body text;
  v_method text;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'amount' - 'cash_tendered' - 'details' <> '{}'::jsonb
     OR coalesce(p ->> 'method', '') NOT IN ('cash','edc','transfer','balance') OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,12}$'
     OR (p ->> 'method' = 'cash') <> (p ? 'cash_tendered')
     OR p ? 'cash_tendered' AND (jsonb_typeof(p -> 'cash_tendered') IS DISTINCT FROM 'number' OR (p ->> 'cash_tendered') !~ '^[1-9]\d{0,12}$'
                                   OR (p ->> 'cash_tendered')::bigint < (p ->> 'amount')::bigint)
     OR p ? 'details' AND (p ->> 'method' NOT IN ('edc','transfer') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: collect' USING ERRCODE = '22023';
  END IF;
  v_method := p ->> 'method';
  v_amount := (p ->> 'amount')::bigint;
  SELECT * INTO r FROM public.receivables x WHERE x.tenant_id = a.tenant_id AND x.id = p_receivable FOR UPDATE;
  IF r.id IS NULL OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: receivable not found' USING ERRCODE = 'P0002';
  END IF;
  IF r.state <> 'open' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: receivable %', r.state USING ERRCODE = '55000';
  END IF;
  v_open := r.amount - r.collected_amount - r.written_off_amount;
  IF v_amount > v_open THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: overpayment' USING ERRCODE = '22023';
  END IF;
  IF NOT public.kasir_method_enabled(v_method, v_at) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = r.tenant_id AND x.id = coalesce(a.branch_id, r.branch_id);
  v_number := public.kasir_next_number(r.tenant_id, b.id, 'KW');
  v_body := (SELECT t.legal_name FROM public.tenants t WHERE t.id = r.tenant_id) || E'\n' || b.name || coalesce(' · ' || b.address, '') || E'\n\nStruk ' || v_number
            || E'\n' || to_char((v_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI')
            || E'\n\nPelunasan piutang pasien ' || (SELECT pt.mrn FROM public.patients pt WHERE pt.tenant_id = r.tenant_id AND pt.id = r.patient_id)
            || E'\n\nTotal dibayar Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\nSisa piutang Rp' || replace(to_char(v_open - v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n' || CASE v_method WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN 'EDC' WHEN 'transfer' THEN 'Transfer' ELSE 'Saldo' END
            || ' Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.');
  BEGIN
    INSERT INTO public.receipts (tenant_id, branch_id, invoice_id, number, total, body, paper, is_simulated, command_key, issued_by, issued_as, issued_at)
    VALUES (r.tenant_id, b.id, NULL, v_number, v_amount, v_body, '80mm', false, p_key, a.staff_id, a.role, v_at)
    RETURNING id INTO v_receipt;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a receipt with this key exists' USING ERRCODE = '23505';
  END;
  INSERT INTO public.receivable_collections (tenant_id, branch_id, receivable_id, receipt_id, method, amount, command_key, received_by, received_as, received_at)
  VALUES (r.tenant_id, b.id, r.id, v_receipt, v_method, v_amount, p_key, a.staff_id, a.role, v_at);
  INSERT INTO public.payments (tenant_id, branch_id, receipt_id, seq, invoice_id, patient_id, method, amount, cash_tendered, change_given, details,
                               environment, is_simulated, received_by, received_as, received_at)
  VALUES (r.tenant_id, b.id, v_receipt, 1, NULL, r.patient_id, v_method, v_amount, (p ->> 'cash_tendered')::bigint,
          CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount END, p -> 'details', 'production', false, a.staff_id, a.role, v_at)
  RETURNING id INTO v_pay;
  IF v_method = 'balance' THEN
    PERFORM public.balance_post(r.tenant_id, r.patient_id, b.id, 'use', -v_amount, jsonb_build_object('payment_id', v_pay), 'use:' || v_pay::text, a.staff_id, a.role);
  END IF;
  INSERT INTO public.payment_allocations (tenant_id, branch_id, payment_id, receivable_id, amount, vat_portion, method, environment, is_simulated)
  VALUES (r.tenant_id, b.id, v_pay, r.id, v_amount, 0, v_method, 'production', false);
  -- 0188: nothing is left to write off, so the pending request is withdrawn (write_off_sync clears the link) before the state changes.
  IF v_amount = v_open AND r.write_off_approval_id IS NOT NULL THEN
    UPDATE public.approvals SET state = 'cancelled', decided_by = a.staff_id, decided_as = a.role, decided_at = clock_timestamp(), decision_reason = 'Piutang lunas dibayar pasien'
     WHERE tenant_id = r.tenant_id AND id = r.write_off_approval_id AND state = 'pending';
    IF FOUND THEN
      PERFORM public.audit_append('approval', 'approval', r.write_off_approval_id, 'success', 'approval_cancelled');
      INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
      VALUES (r.tenant_id, r.branch_id, 'ApprovalDecided', 'approval', r.write_off_approval_id, a.staff_id, a.role,
              jsonb_build_object('approval_type', 'write_off', 'outcome', 'cancelled', 'subject_kind', 'receivable', 'subject_id', r.id));
    END IF;
  END IF;
  UPDATE public.receivables SET collected_amount = collected_amount + v_amount,
         state = CASE WHEN collected_amount + v_amount = amount THEN 'collected' ELSE 'open' END
   WHERE tenant_id = r.tenant_id AND id = r.id;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (r.tenant_id, b.id, 'PaymentReceived', 'payment', v_pay, a.staff_id, a.role, jsonb_build_object('payment_id', v_pay, 'receivable_id', r.id)),
         (r.tenant_id, b.id, 'ReceivableCollected', 'receivable', r.id, a.staff_id, a.role, jsonb_build_object('receivable_id', r.id, 'payment_id', v_pay));
  PERFORM public.audit_append('money_correction', 'receivable', r.id, 'success', 'receivable_collected');
  RETURN jsonb_build_object('receipt_id', v_receipt, 'number', v_number, 'open', v_open - v_amount,
                            'change', CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount ELSE 0 END);
END
$function$;--> statement-breakpoint
-- ── 7. an imported opening deposit: the choices the match screen offers, and a confirmed appointment, after a merge too ──
CREATE OR REPLACE FUNCTION public.import_opening_deposit_match(p_deposit_id uuid, p_appointment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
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
     OR v_ap.state NOT IN ('held', 'booked', 'confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: appointment does not match opening deposit scope' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.booking_deposits o WHERE o.tenant_id = a.tenant_id AND o.appointment_id = v_ap.id) THEN -- one DP per appointment
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the appointment already has a deposit' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.catalog_versions cv
      JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
     WHERE cv.tenant_id = a.tenant_id AND cv.id = v_ap.catalog_version_id AND cv.state = 'active' AND ci.kind = 'service'
  ) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: active catalog service version required' USING ERRCODE = 'P0002';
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
 SET search_path TO 'pg_catalog', 'pg_temp'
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
  -- One-time appointment match for a held opening deposit (r4 P1 #1): verifies tenant, branch, patient, and active service catalog version,
  -- allowing NULL -> NOT NULL on (appointment_id, catalog_version_id) while every other column stays immutable.
  IF OLD.is_opening AND OLD.state = 'held' AND NEW.state = 'held'
     AND OLD.appointment_id IS NULL AND OLD.catalog_version_id IS NULL
     AND NEW.appointment_id IS NOT NULL AND NEW.catalog_version_id IS NOT NULL
     AND (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.patient_id, NEW.receipt_id, NEW.method, NEW.amount,
          NEW.tax_category, NEW.is_pkp_at_receipt, NEW.vat_base, NEW.vat_amount, NEW.vat_recognised_amount,
          NEW.cutoff_hours, NEW.command_key, NEW.received_by, NEW.received_as, NEW.received_at, NEW.is_opening,
          NEW.opening_batch_id, NEW.decided_at, NEW.decided_by, NEW.decided_as, NEW.decision_code,
          NEW.applied_line_id, NEW.refund_method, NEW.refund_details)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.patient_id, OLD.receipt_id, OLD.method, OLD.amount,
          OLD.tax_category, OLD.is_pkp_at_receipt, OLD.vat_base, OLD.vat_amount, OLD.vat_recognised_amount,
          OLD.cutoff_hours, OLD.command_key, OLD.received_by, OLD.received_as, OLD.received_at, OLD.is_opening,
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
          AND cv.state = 'active'
          AND ci.kind = 'service'
     ) THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.appointment_id, NEW.patient_id, NEW.catalog_version_id, NEW.receipt_id, NEW.method, NEW.amount,
      NEW.tax_category, NEW.is_pkp_at_receipt, NEW.vat_base, NEW.vat_amount, NEW.cutoff_hours, NEW.command_key, NEW.received_by, NEW.received_as, NEW.received_at, NEW.is_opening, NEW.opening_batch_id)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.appointment_id, OLD.patient_id, OLD.catalog_version_id, OLD.receipt_id, OLD.method, OLD.amount,
      OLD.tax_category, OLD.is_pkp_at_receipt, OLD.vat_base, OLD.vat_amount, OLD.cutoff_hours, OLD.command_key, OLD.received_by, OLD.received_as, OLD.received_at, OLD.is_opening, OLD.opening_batch_id)
     OR OLD.state <> 'held' OR NEW.state = 'held'
     OR NEW.state = 'forfeited' AND NEW.vat_recognised_amount <> OLD.vat_recognised_amount
     OR NEW.state IN ('moved_to_balance','refunded','applied','opening_reversed') AND NEW.vat_recognised_amount <> 0 THEN
    RAISE EXCEPTION 'a deposit is decided once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
-- The patient's imported deposits without an appointment, each with the appointments import_opening_deposit_match accepts (same roles, branch rule).
CREATE FUNCTION public.import_opening_deposit_options(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
          WHERE ap.tenant_id = d.tenant_id AND ap.branch_id = d.branch_id AND ap.state IN ('held','booked','confirmed') AND cv.state = 'active'
            AND public.patient_canonical(ap.tenant_id, ap.patient_id) = public.patient_canonical(a.tenant_id, p_patient)
            AND NOT EXISTS (SELECT 1 FROM public.booking_deposits o WHERE o.tenant_id = ap.tenant_id AND o.appointment_id = ap.id)), '[]'::jsonb)) ORDER BY d.received_at, d.id)
    FROM public.booking_deposits d
   WHERE d.tenant_id = a.tenant_id AND d.is_opening AND d.state = 'held' AND d.appointment_id IS NULL AND (a.branch_id IS NULL OR d.branch_id = a.branch_id)
     AND public.patient_canonical(d.tenant_id, d.patient_id) = public.patient_canonical(a.tenant_id, p_patient)), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.import_opening_deposit_options(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.import_opening_deposit_options(uuid) TO clinic_app;
