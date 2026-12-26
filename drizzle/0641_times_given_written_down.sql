-- 0641_times_given_written_down (REVIEW_REQUIRED): how many times of a plan line one treatment gives is written on the treatment at its start.
-- 1. A patient chose and paid 3 times of a laser. One treatment counted as all 3, so the second and third visit were refused as not paid.
-- 2. A patient paid 1 of 3 and got 1. The journal, K2, the commission base and the move of a stopped treatment to the balance read the 3 of the plan:
--    1.200.000 was paid and 3.600.000 booked as revenue.
-- A course (laser, peeling, facial, infusion, ...) gives one time per visit. Filler, toxin and threads are sold by the amount: what was chosen goes in at one visit, unless the
-- doctor wrote a dose on the line, then its number counts times too. A line of one time takes what was chosen too, and an
-- addition asked for during the visit is for that visit, whole. Without a category: a course.
-- Expand only. units is null on older treatments; nothing of them is deployed.
ALTER TABLE public.treatment_executions ADD COLUMN units integer;
--> statement-breakpoint
ALTER TABLE public.treatment_executions ADD CONSTRAINT treatment_executions_units_check CHECK (units >= 1);
--> statement-breakpoint
ALTER TABLE public.visit_free_items ADD COLUMN units integer; -- the times that are free, written with their value at the mark; the start gives these. null: from before
--> statement-breakpoint
ALTER TABLE public.visit_free_items ADD CONSTRAINT visit_free_items_units_check CHECK (units >= 1);
--> statement-breakpoint
CREATE FUNCTION public.plan_item_one_a_visit(p_tenant uuid, p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                   JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id AND it.kind = 'service'
                  WHERE t.tenant_id = p_tenant AND t.id = p_item AND t.qty > 1 AND (coalesce(cv.category, '') NOT IN ('filler','toxin','threads') OR t.dose_micro IS NOT NULL))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.plan_item_one_a_visit(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_item_units(p_tenant uuid, p_visit uuid, p_item uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  -- written down at the start (1 on a package session); before it, what was chosen for this visit, but one time of a course; an addition of today is wanted whole
  n numeric := (SELECT e.units FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id = p_item);
  v public.visits;
  t public.plan_items;
  l public.invoice_lines;
  k uuid[];
  v_added boolean;
  v_today numeric;
  v_chosen numeric;
  v_used numeric;
  v_own numeric;
BEGIN
  n := coalesce(n, (SELECT f.units FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = p_item AND f.withdrawn_at IS NULL));
  IF n IS NOT NULL THEN RETURN n; END IF;
  SELECT * INTO t FROM public.plan_items x WHERE x.tenant_id = p_tenant AND x.id = p_item;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = p_tenant AND x.id = p_visit;
  IF v.id IS NULL THEN RETURN t.qty; END IF;
  v_added := public.addition_of_visit(p_tenant, p_visit, p_item);
  IF NOT v_added THEN
    IF public.plan_item_one_a_visit(p_tenant, p_item) THEN RETURN 1; END IF;
    v_today := (SELECT ceil(s.quantity) FROM public.selection_items s WHERE s.tenant_id = p_tenant AND s.visit_id = p_visit AND s.plan_item_id = p_item AND NOT public.selection_item_dropped(s) ORDER BY s.id DESC LIMIT 1);
  END IF;
  IF v_today = 1 OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id = p_item) THEN
    RETURN coalesce(v_today, t.qty); -- started before 0641: what follows asks about started treatments and would come back here
  END IF;
  -- nothing chosen today: what was chosen before, of the line and the lines it replaced, less what was given or went to the balance; without a choice, or on a changed line, no more than the plan has left
  k := (public.treatment_item_chain(p_tenant, p_item)).items;
  SELECT coalesce(sum(e.units) FILTER (WHERE NOT public.package_execution_covered(p_tenant, e.id)), 0), t.qty - coalesce(sum(e.units) FILTER (WHERE e.state <> 'finished' OR e.counted), 0) INTO v_used, n
    FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.plan_item_id = ANY (k)
     AND (e.state <> 'finished' OR e.counted OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.source_kind = 'treatment_execution' AND b.source_id = e.id));
  v_chosen := NULLIF(greatest(0, coalesce((SELECT sum(ceil(s.quantity)) FROM public.selection_items s JOIN public.visits w ON w.tenant_id = s.tenant_id AND w.id = s.visit_id AND w.checked_in_at <= v.checked_in_at
                                            WHERE s.tenant_id = p_tenant AND s.plan_item_id = ANY (k) AND NOT public.selection_item_dropped(s)), 0) - v_used), 0);
  n := coalesce(v_today, greatest(1, least(v_chosen, CASE WHEN v_chosen IS NULL OR cardinality(k) > 1 THEN n END)));
  IF n > 1 THEN
    -- and, chosen today or not, no more than ONE bill still pays: the line of an addition, else a bill that pays all of it, else in the order of treatment_lending_visit; when none does, the start is refused
    l := public.treatment_own_line(p_tenant, p_visit, p_item);
    v_own := CASE WHEN l.id IS NOT NULL THEN public.line_units_left(p_tenant, ARRAY[l.id], v_used, 'infinity', true) END;
    IF v_own > 0 THEN RETURN least(n, v_own); END IF;
    IF v_added THEN RETURN n; END IF;
    n := least(n, (SELECT q.units FROM (
      SELECT x.id, x.checked_in_at, public.line_units_left(p_tenant, u.paid_lines, u.taken, 'infinity', true) AS units,
             EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = p_tenant AND s.visit_id = x.id AND s.plan_item_id = ANY (k) AND NOT public.selection_item_dropped(s)) AS chosen
        FROM public.visits x CROSS JOIN LATERAL public.treatment_visit_units(p_tenant, x.id, ARRAY[public.treatment_unit_service(p_tenant, p_visit, p_item, NULL)]) u
       WHERE x.tenant_id = p_tenant AND x.patient_id = ANY ((SELECT public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, v.patient_id)))::uuid[])
         AND (x.id = v.id OR x.checked_in_at < v.checked_in_at AND public.treatment_item_elsewhere(v, k))) q
     WHERE q.units > 0 ORDER BY q.units >= n DESC, q.chosen DESC, q.id = p_visit DESC, q.checked_in_at, q.id LIMIT 1));
  END IF;
  RETURN n;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_execution_unit()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v public.visits;
  u record;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.visit_id;
  SELECT * INTO u FROM public.treatment_unit_from(v, NEW.plan_item_id);
  NEW.unit_service_id := u.unit_service_id;
  NEW.unit_item_id := u.unit_item_id;
  NEW.bill_visit_id := u.bill_visit_id; -- written here only
  NEW.units := CASE WHEN (public.package_covering_session(v.tenant_id, v.id, NEW.plan_item_id)).id IS NOT NULL THEN 1
                    ELSE public.treatment_item_units(v.tenant_id, v.id, NEW.plan_item_id) END; -- what the payment check of this start asked for
  RETURN NEW;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_executions_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  st constant text[] := ARRAY['preparation','anesthesia','procedure','recovery'];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'treatment executions are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'started' OR NEW.stage <> 'preparation' OR NEW.outcome IS NOT NULL
       OR NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = NEW.tenant_id AND v.branch_id = NEW.branch_id AND v.id = NEW.visit_id AND v.closed_at IS NULL) THEN
      RAISE EXCEPTION 'an execution opens started on an open visit' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- 0622: treatment_lent_repair names the earlier bill of a treatment given before that was written down; once, and nothing else changes (counted is generated: not computed yet here)
  IF current_setting('app.treatment_lent', true) = OLD.id::text AND OLD.bill_visit_id IS NULL AND NEW.bill_visit_id IS NOT NULL
     AND (OLD.unit_service_id IS NULL OR NEW.unit_service_id = OLD.unit_service_id) AND (OLD.unit_item_id IS NULL OR NEW.unit_item_id = OLD.unit_item_id)
     AND to_jsonb(NEW) - '{bill_visit_id,unit_service_id,unit_item_id,counted}'::text[] = to_jsonb(OLD) - '{bill_visit_id,unit_service_id,unit_item_id,counted}'::text[] THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.visit_id, NEW.plan_item_id, NEW.room_id, NEW.material_request_id, NEW.performer_staff_id,
      NEW.assisting_staff_id, NEW.supervisor_staff_id, NEW.identity_confirmed, NEW.started_at, NEW.started_by, NEW.started_as, NEW.start_command_key, NEW.unit_service_id, NEW.unit_item_id, NEW.bill_visit_id, NEW.units)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.visit_id, OLD.plan_item_id, OLD.room_id, OLD.material_request_id, OLD.performer_staff_id,
      OLD.assisting_staff_id, OLD.supervisor_staff_id, OLD.identity_confirmed, OLD.started_at, OLD.started_by, OLD.started_as, OLD.start_command_key, OLD.unit_service_id, OLD.unit_item_id, OLD.bill_visit_id, OLD.units)
     OR OLD.state = 'finished'
     OR array_position(st, NEW.stage) < array_position(st, OLD.stage)
     OR NOT (OLD.state = 'started' AND NEW.state IN ('started','paused','finished') OR OLD.state = 'paused' AND NEW.state IN ('started','finished'))
     OR NEW.stage <> OLD.stage AND (OLD.state <> 'started' OR NEW.state <> 'started') THEN
    RAISE EXCEPTION 'an execution only moves forward and closes once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_item_elsewhere(v public.visits, p_items uuid[]) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- p_items: one line and the lines it replaced. Times of it are still to be given; one that was stopped took none, its unit of the bill went to the balance
  RETURN (SELECT max(t.qty) FROM public.plan_items t WHERE t.tenant_id = v.tenant_id AND t.id = ANY (p_items))
         > (SELECT coalesce(sum(public.treatment_item_units(e.tenant_id, e.visit_id, e.plan_item_id)), 0) FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.plan_item_id = ANY (p_items) AND e.visit_id <> v.id
                       AND (e.state <> 'finished' OR e.counted))
    AND (EXISTS (SELECT 1 FROM public.plan_items t JOIN public.examinations e ON e.tenant_id = t.tenant_id AND e.id = t.examination_id
                  WHERE t.tenant_id = v.tenant_id AND t.id = ANY (p_items) AND e.visit_id <> v.id)
      OR EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = v.tenant_id AND s.plan_item_id = ANY (p_items) AND s.visit_id <> v.id)
      OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.plan_item_id = ANY (p_items) AND e.visit_id <> v.id));
END
$$;
--> statement-breakpoint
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
  v_lines jsonb;
BEGIN
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.id = p_execution;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = p_line;
  IF e.id IS NULL OR l.id IS NULL OR e.state <> 'finished' OR NOT e.counted OR public.discount_pending(p_tenant, l.id) THEN
    RETURN NULL;
  END IF;
  v_qty := (SELECT coalesce(e.units, t.qty) FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.id = e.plan_item_id);
  v_net := (SELECT s.net FROM public.line_group_state(p_tenant, l.id, e.id, v_qty, e.finished_at) s);
  v_vat := coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.object_kind = 'line' AND v.object_id = l.id
                       AND v.cause = 'line_delivery' AND v.source_id = e.id), 0);
  v_lines := jsonb_build_array(public.jl('liability_paid_not_delivered', l.branch_id, v_net + v_vat, 0),
                               public.jl(public.ledger_revenue(p_tenant, l.item_id, false), e.branch_id, 0, v_net),
                               public.jl('vat_payable', l.branch_id, 0, v_vat));
  IF l.branch_id <> e.branch_id THEN -- 0622: paid at another branch, on an earlier visit: the money sits there and crosses through clearing, as SessionRedeemed (0211)
    v_lines := v_lines || public.jl('inter_branch_clearing', l.branch_id, 0, v_net) || public.jl('inter_branch_clearing', e.branch_id, v_net, 0);
  END IF;
  RETURN public.ledger_post(p_tenant, 'auto', 'treatment_finished:' || e.id || ':' || l.id, 'TreatmentFinished', 'treatment_execution', e.id, p_event,
    public.tax_local_date(p_tenant, e.finished_at, e.branch_id),
    v_lines, NULL, NULL, NULL);
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_line_executions(p_tenant uuid, p_line uuid)
 RETURNS TABLE(execution_id uuid, qty numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT e.id, coalesce(e.units, t.qty)::numeric
    FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
    CROSS JOIN LATERAL (SELECT x.* FROM public.treatment_executions x WHERE x.tenant_id = i.tenant_id AND coalesce(x.bill_visit_id, x.visit_id) = i.visit_id AND x.state = 'finished' AND x.counted OFFSET 0) e -- OFFSET 0: the treatments this bill paid first, then the two questions about each
    JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
   WHERE l.tenant_id = p_tenant AND l.id = p_line AND NOT i.consultation AND public.commission_execution_line(e.tenant_id, e.id) = l.id
     AND NOT public.package_execution_covered(e.tenant_id, e.id)
   ORDER BY e.id
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.refund_worked_branches(p_tenant uuid, p_refund uuid) RETURNS TABLE(branch_id uuid, amount bigint)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  r public.refunds;
  l public.invoice_lines;
  g uuid[];
  e record;
  v_visit uuid;
  x record;
  v_used jsonb := '{}'; -- what the refunds so far took of each treatment
  v_left bigint;
  v_take bigint;
BEGIN
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = p_tenant AND x.id = p_refund;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = r.invoice_line_id;
  v_visit := (SELECT i.visit_id FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.id = l.invoice_id);
  IF NOT EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.bill_visit_id = v_visit AND x.branch_id <> l.branch_id) THEN
    RETURN; -- nothing of that visit's bills was given at another branch
  END IF;
  g := public.line_group(p_tenant, l.id);
  -- the refunds of the line and of its other lines of the same service one after the other, each on the treatments given by its own day, the newest first
  FOR x IN SELECT y.id, y.paid_at, y.amount - y.vat_reversed - coalesce(y.unused_amount - y.unused_vat, 0) AS net FROM public.refunds y
            WHERE y.tenant_id = p_tenant AND y.invoice_line_id = ANY (g) AND y.state = 'paid' AND y.delivered AND (y.paid_at, y.id) <= (r.paid_at, r.id) ORDER BY y.paid_at, y.id LOOP
    v_left := x.net;
    FOR e IN SELECT d.id, d.branch_id, (public.line_group_state(p_tenant, l.id, d.id, coalesce(d.units, t.qty), d.finished_at)).net - coalesce((v_used ->> d.id::text)::bigint, 0) AS open
               FROM public.treatment_executions d JOIN public.plan_items t ON t.tenant_id = d.tenant_id AND t.id = d.plan_item_id
              WHERE d.tenant_id = p_tenant AND coalesce(d.bill_visit_id, d.visit_id) = v_visit AND d.state = 'finished' AND d.counted AND d.finished_at <= x.paid_at AND public.execution_billed_by(d, l)
              ORDER BY d.finished_at DESC, d.id DESC LOOP
      v_take := least(v_left, greatest(0, e.open));
      v_left := v_left - v_take;
      v_used := jsonb_set(v_used, ARRAY[e.id::text], to_jsonb(coalesce((v_used ->> e.id::text)::bigint, 0) + v_take));
      IF x.id = r.id AND v_take > 0 AND e.branch_id <> l.branch_id THEN
        branch_id := e.branch_id;
        amount := v_take;
        RETURN NEXT;
      END IF;
    END LOOP;
  END LOOP;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.interrupted_to_balance(p_key text, p_execution uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.package_actor(ARRAY['fo_cashier','manager','owner']);
  e public.treatment_executions;
  v public.visits;
  t public.plan_items;
  l public.invoice_lines;
  v_amount bigint;
  v_vat bigint;
  g uuid[];
  v_units numeric;
  v_code text;
  v_entry uuid;
BEGIN
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = a.tenant_id AND x.id = p_execution;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = e.visit_id AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) FOR UPDATE;
  IF e.id IS NULL OR v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: execution not found' USING ERRCODE = 'P0002';
  END IF;
  IF e.bill_visit_id IS NOT NULL THEN -- 0622: its money is on the bill of an earlier visit
    PERFORM 1 FROM public.visits x WHERE x.tenant_id = e.tenant_id AND x.id = e.bill_visit_id FOR UPDATE;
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
    v_units := coalesce(e.units, t.qty);
    g := (SELECT public.line_group(x.tenant_id, x.id) FROM public.invoice_lines x JOIN public.invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id
           WHERE x.tenant_id = e.tenant_id AND i.visit_id = coalesce(e.bill_visit_id, e.visit_id) AND i.state = 'issued' AND public.invoice_is_ordinary(i.tenant_id, i.id) AND public.execution_billed_by(e, x) LIMIT 1);
    -- 0634: only the plain case moves, at the price of the next units, on one line that has the room. In every other case a refund on the line gives the money back; what stands in the way of that is said first
    SELECT u.gross, CASE WHEN s.gross_left <= 0 THEN 'not_movable'
                         WHEN bool_or(public.refund_reserved(x.tenant_id, x.id) > 0) THEN 'refund_first'
                         WHEN public.line_group_unpaid(e.tenant_id, g) > 0 THEN 'refund_bill_open'
                         WHEN bool_or(x.receivable_amount > 0) THEN 'not_movable' -- on credit: no refund either (line_on_receivable)
                         WHEN s.units_left < v_units OR NOT public.line_group_one_price(e.tenant_id, g)
                              OR EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = e.tenant_id AND r.invoice_line_id = ANY (g) AND r.state = 'paid') THEN 'move_by_refund' END
      INTO v_amount, v_code
      FROM public.invoice_lines x CROSS JOIN public.line_group_state(e.tenant_id, g[1], NULL, NULL, 'infinity') s CROSS JOIN LATERAL public.line_units_price(e.tenant_id, g, s.units_taken, v_units, 'infinity') u
     WHERE x.tenant_id = e.tenant_id AND x.id = ANY (g) GROUP BY u.gross, s.gross_left, s.units_left;
    IF v_amount > 0 AND v_code IS NULL THEN
      SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = e.tenant_id AND x.id = ANY (g) AND x.line_total - x.cancelled_amount - x.moved_to_balance >= v_amount ORDER BY x.created_at, x.id LIMIT 1 FOR UPDATE;
      v_code := CASE WHEN l.id IS NULL THEN 'move_by_refund' END; -- several units (filler) billed on more than one line
    END IF;
    IF v_code IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_code USING ERRCODE = '55000';
    END IF;
  END IF;
  IF v_amount IS NULL OR v_amount <= 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_movable' USING ERRCODE = '55000';
  END IF;
  v_vat := CASE WHEN l.line_total = 0 THEN 0 ELSE (l.vat_recognised_amount * v_amount) / l.line_total END;
  IF l.vat_recognised_amount > 0 AND public.kasir_line_paid(l.tenant_id, l.id) >= l.line_total THEN -- the last money held for the service goes: with exactly its VAT, as refund_settle
    v_vat := (SELECT CASE WHEN v_amount = x.gross_left - public.line_group_unpaid(l.tenant_id, public.line_group(l.tenant_id, l.id)) THEN greatest(0, public.line_group_vat(l.tenant_id, public.line_group(l.tenant_id, l.id), x.gross_left - x.net)) ELSE v_vat END
                FROM public.line_group_state(l.tenant_id, l.id, NULL, 'Infinity', 'infinity') x);
  END IF;
  IF least(l.vat_recognised_amount, l.vat_reversed_amount + v_vat) - l.vat_reversed_amount > 0 THEN
    INSERT INTO public.vat_events (tenant_id, branch_id, object_kind, object_id, delta, effective_at, cause, source_id)
    VALUES (l.tenant_id, l.branch_id, 'line', l.id, -(least(l.vat_recognised_amount, l.vat_reversed_amount + v_vat) - l.vat_reversed_amount), clock_timestamp(), 'interrupted', e.id);
  END IF;
  UPDATE public.invoice_lines SET moved_to_balance = moved_to_balance + v_amount,
         vat_reversed_amount = least(vat_recognised_amount, vat_reversed_amount + v_vat),
         vat_reversed_at = CASE WHEN least(vat_recognised_amount, vat_reversed_amount + v_vat) > 0 THEN coalesce(vat_reversed_at, clock_timestamp()) END
   WHERE tenant_id = l.tenant_id AND id = l.id;
  v_entry := public.balance_post(e.tenant_id, v.patient_id, l.branch_id, 'from_interrupted_treatment', v_amount,
                                 jsonb_build_object('source_kind', 'treatment_execution', 'source_id', e.id), p_key, a.staff_id, a.role);
  IF e.outcome = 'clinic_stop' AND NOT EXISTS (
       SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = e.tenant_id AND x.visit_id = v.id AND x.id <> e.id AND x.outcome = 'clinic_stop'
          AND NOT public.package_execution_covered(x.tenant_id, x.id)
          AND NOT EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = x.tenant_id AND b.source_kind = 'treatment_execution' AND b.source_id = x.id)) THEN
    UPDATE public.visits SET blocker = NULL WHERE tenant_id = v.tenant_id AND id = v.id AND closed_at IS NULL AND blocker IS NOT NULL;
  END IF;
  PERFORM public.kasir_visit_payment(v.tenant_id, v.id);
  PERFORM public.kasir_visit_payment(v.tenant_id, e.bill_visit_id);
  PERFORM public.audit_append('money_correction', 'treatment_execution', e.id, 'success', 'interrupted_to_balance');
  RETURN jsonb_build_object('entry_id', v_entry, 'amount', v_amount);
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.subledger_performance(p_tenant uuid, p_from timestamp with time zone DEFAULT '-infinity'::timestamp with time zone, p_to timestamp with time zone DEFAULT 'infinity'::timestamp with time zone)
 RETURNS TABLE(at timestamp with time zone, branch_id uuid, amount bigint, source_kind text, source_id uuid, line_id uuid)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
#variable_conflict use_column
BEGIN
RETURN QUERY
WITH rf AS MATERIALIZED (SELECT DISTINCT unnest(public.line_group(p_tenant, r.invoice_line_id)) AS line_id FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND (NOT r.delivered OR r.unused_amount > 0)
  UNION SELECT d.invoice_line_id FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.part > 1 AND d.invoice_line_id IS NOT NULL -- 0266: parts
  UNION SELECT unnest(m.ids) FROM (SELECT array_agg(l.id) AS ids FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id -- 0357: one service, different prices
     WHERE i.tenant_id = p_tenant AND i.state = 'issued' AND NOT i.consultation AND i.visit_id IS NOT NULL
       AND (l.plan_item_id IS NULL AND l.selection_item_id IS NULL AND l.dispensing_id IS NULL AND l.substitution_id IS NULL) IS TRUE -- the lines of this bill, by its key
     GROUP BY i.visit_id, l.item_id
    HAVING count(*) > 1 AND (min((l.line_total - l.vat_amount)::numeric / l.quantity) <> max((l.line_total - l.vat_amount)::numeric / l.quantity) OR min(l.line_total::numeric / l.quantity) <> max(l.line_total::numeric / l.quantity))) m)
SELECT x.finished_at, x.branch_id, -CASE WHEN rf.line_id IS NULL AND (x.line_total - x.vat_amount) % x.quantity = 0 THEN ((x.line_total - x.vat_amount) * x.qty) / x.quantity ELSE (SELECT s.net FROM public.line_group_state(p_tenant, x.line_id, x.id, x.qty, x.finished_at) s) END,
       'treatment_execution', x.id, x.line_id
  FROM (SELECT DISTINCT ON (e.id) e.id, e.branch_id, e.finished_at, coalesce(e.units, t.qty) AS qty, l.id AS line_id, l.line_total, l.vat_amount, l.quantity
          FROM public.treatment_executions e
          -- from the treatment to its plan item, the bills of its visit and their lines, each by its key
          CROSS JOIN LATERAL (SELECT x.qty, x.request_id, x.catalog_version_id FROM public.plan_items x WHERE x.tenant_id = e.tenant_id AND x.id = e.plan_item_id OFFSET 0) t
          LEFT JOIN public.catalog_versions cv ON cv.tenant_id = p_tenant AND cv.id = t.catalog_version_id
          CROSS JOIN LATERAL (SELECT x.id, x.tenant_id FROM public.invoices x WHERE x.tenant_id = e.tenant_id AND x.visit_id = coalesce(e.bill_visit_id, e.visit_id) AND x.state = 'issued' AND NOT x.consultation OFFSET 0) i
          JOIN LATERAL (SELECT x.* FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND x.substitution_id IS NULL OFFSET 0) l ON true
           AND (l.plan_item_id = coalesce(e.unit_item_id, e.plan_item_id) OR l.plan_item_id IS NULL AND e.unit_item_id IS NULL AND l.item_id = coalesce(e.unit_service_id, cv.item_id)
                                                   AND NOT (t.request_id IS NOT NULL AND public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id)))
         WHERE e.tenant_id = p_tenant AND e.state = 'finished' AND e.counted AND e.finished_at >= p_from AND e.finished_at <= p_to AND (e.finished_at < p_to OR p_to = 'infinity')
           AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)
           AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = e.tenant_id AND f.visit_id = e.visit_id AND f.plan_item_id = e.plan_item_id AND f.withdrawn_at IS NULL OFFSET 0) -- P06: linked care delivers no line
           -- package_execution_covered (0091), as two joins: the function's OR over an array reads every session per execution
           AND NOT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = e.tenant_id AND s.reserved_execution_id = e.id)
           AND NOT EXISTS (SELECT 1 FROM (SELECT unnest(s.returned_execution_ids) AS id FROM public.package_sessions s
                                           WHERE s.tenant_id = p_tenant AND cardinality(s.returned_execution_ids) > 0) r WHERE r.id = e.id)
         ORDER BY e.id, (l.plan_item_id IS NOT NULL) DESC, l.created_at, l.id) x
  LEFT JOIN rf ON rf.line_id = x.line_id
UNION ALL
SELECT x.handed_at, x.branch_id, -CASE WHEN rf.line_id IS NULL AND (x.line_total - x.vat_amount) % x.line_qty = 0 THEN floor(((x.line_total - x.vat_amount) * x.quantity) / x.line_qty)::bigint ELSE (SELECT s.net FROM public.line_group_state(p_tenant, x.line_id, x.id, x.quantity, x.handed_at) s) END,
       'dispensing', x.id, x.line_id
  FROM (SELECT d.id, d.branch_id, d.handed_at, d.quantity, l.id AS line_id, l.line_total, l.vat_amount, l.quantity AS line_qty
          FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id
         WHERE d.tenant_id = p_tenant AND d.state = 'handed' AND d.handed_at >= p_from AND d.handed_at <= p_to AND (d.handed_at < p_to OR p_to = 'infinity')
        UNION ALL
        (SELECT DISTINCT ON (d.id) d.id, d.branch_id, d.handed_at, CASE WHEN l.dispensing_id = d.id THEN ceil(d.quantity) ELSE least(d.quantity, l.quantity) END, l.id, l.line_total, l.vat_amount, l.quantity
           FROM public.dispensings d
           JOIN LATERAL (SELECT k.catalog_item_id FROM public.stock_items k WHERE k.tenant_id = d.tenant_id AND k.id = d.stock_item_id OFFSET 0) si ON true
           CROSS JOIN LATERAL (SELECT x.id, x.tenant_id FROM public.invoices x WHERE x.tenant_id = d.tenant_id AND x.visit_id = d.visit_id AND x.state = 'issued' OFFSET 0) i
           JOIN LATERAL (SELECT x.* FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND (x.plan_item_id IS NULL) IS TRUE AND x.substitution_id IS NULL OFFSET 0) l ON l.item_id = si.catalog_item_id
            AND (l.dispensing_id IS NULL OR l.dispensing_id = d.id) -- IS TRUE: the lines of this bill, not every line without a plan item
            AND (coalesce(l.dispensing_id = d.id OR l.selection_item_id = d.selection_item_id, false) -- 0253: a paid rest hangs on the same line
                 OR NOT EXISTS (SELECT 1 FROM public.dispensings od WHERE od.tenant_id = l.tenant_id AND od.invoice_line_id = l.id))
          WHERE d.tenant_id = p_tenant AND d.state = 'handed' AND d.invoice_line_id IS NULL AND d.handed_at >= p_from AND d.handed_at <= p_to AND (d.handed_at < p_to OR p_to = 'infinity')
            AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)
            AND NOT EXISTS (SELECT 1 FROM public.dispensing_releases dr WHERE dr.tenant_id = d.tenant_id AND dr.dispensing_id = d.id AND dr.kind = 'complaint' OFFSET 0)
            -- 0639: settled by finance: the one line the journal takes, else none. Not settled: the line that names it, else a line billed by hand, as long as it
            -- still has units for this hand-over and no other one was settled on it
            AND CASE WHEN EXISTS (SELECT 1 FROM public.handover_settlements hs WHERE hs.tenant_id = d.tenant_id AND hs.dispensing_id = d.id AND hs.state = 'posted') THEN l.id = public.dispensing_sale_line(d)
                     WHEN l.dispensing_id = d.id OR l.selection_item_id = d.selection_item_id THEN true
                     ELSE NOT EXISTS (SELECT 1 FROM public.handover_settlements hs WHERE hs.tenant_id = l.tenant_id AND hs.invoice_line_id = l.id AND hs.state = 'posted')
                          -- the first of them has it; only a later one is counted out, unit by unit
                          AND (NOT EXISTS (SELECT 1 FROM public.dispensings e WHERE e.tenant_id = d.tenant_id AND e.visit_id = d.visit_id AND e.stock_item_id = d.stock_item_id AND e.state = 'handed'
                                              AND (e.handed_at, e.id) < (d.handed_at, d.id))
                               OR public.product_units_open(d) < ceil(d.quantity)) END
          ORDER BY d.id, (l.dispensing_id IS NOT NULL AND (l.line_total = 0 OR l.cancelled_amount + l.moved_to_balance < l.line_total)) DESC, (l.dispensing_id IS NOT NULL) DESC, (l.selection_item_id = d.selection_item_id) DESC NULLS LAST, (l.selection_item_id IS NULL) DESC, l.created_at, l.id)) x
  LEFT JOIN rf ON rf.line_id = x.line_id
UNION ALL
-- 0639: earned when charged, as ConsultationFeeCharged books it; its decision (consultation_fees) follows at the close of the visit. A bill voided keeps
-- its day and is taken back on the day of the void, as its mirror is
SELECT i.at, i.branch_id, i.sign * (l.line_total - l.vat_amount), 'consultation_fee', coalesce(f.id, l.id), l.id
  FROM public.branches b
 CROSS JOIN LATERAL (SELECT x.id, x.tenant_id, x.branch_id, x.issued_at AS at, -1 AS sign FROM public.invoices x
                      WHERE x.tenant_id = b.tenant_id AND x.branch_id = b.id AND x.state IN ('issued','void') AND x.consultation AND x.issued_at >= p_from AND (x.issued_at < p_to OR p_to = 'infinity')
                     UNION ALL
                     SELECT x.id, x.tenant_id, x.branch_id, x.voided_at, 1 FROM public.invoices x
                      WHERE x.tenant_id = b.tenant_id AND x.branch_id = b.id AND x.state = 'void' AND x.consultation AND x.issued_at IS NOT NULL AND x.voided_at >= p_from AND (x.voided_at < p_to OR p_to = 'infinity')) i
  JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
  LEFT JOIN public.consultation_fees f ON f.tenant_id = l.tenant_id AND f.fee_line_id = l.id
 WHERE b.tenant_id = p_tenant;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.performance_voided(p_tenant uuid, p_from timestamp with time zone, p_to timestamp with time zone)
RETURNS TABLE (branch_id uuid, day date, amount bigint, source_kind text, source_id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp SET jit = off AS $$
  WITH v AS MATERIALIZED (
    SELECT x.id, x.visit_id, x.voided_at, public.tax_local_date(p_tenant, x.voided_at, x.branch_id) AS day
      FROM public.branches b CROSS JOIN LATERAL (SELECT i.* FROM public.invoices i WHERE i.tenant_id = b.tenant_id AND i.branch_id = b.id AND i.state = 'void' OFFSET 0) x
     WHERE b.tenant_id = p_tenant AND x.voided_at >= p_from AND x.visit_id IS NOT NULL AND x.issued_at IS NOT NULL AND NOT x.consultation),
  g AS (
    SELECT e.branch_id, public.tax_local_date(p_tenant, e.finished_at, e.branch_id) AS day, v.day AS void_day, 'treatment_execution' AS source_kind, e.id AS source_id,
           (SELECT s.net FROM public.line_group_state(p_tenant, l.id, e.id, coalesce(e.units, t.qty), e.finished_at) s) AS net
      FROM v JOIN public.treatment_executions e ON e.tenant_id = p_tenant AND coalesce(e.bill_visit_id, e.visit_id) = v.visit_id AND e.state = 'finished' AND e.counted
                                                AND e.finished_at <= v.voided_at AND e.finished_at <= p_to AND NOT public.package_execution_covered(p_tenant, e.id)
      JOIN public.plan_items t ON t.tenant_id = p_tenant AND t.id = e.plan_item_id
      JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = public.treatment_sale_line(e, v.voided_at) AND l.invoice_id = v.id
    UNION ALL
    SELECT d.branch_id, public.tax_local_date(p_tenant, d.handed_at, d.branch_id), v.day, 'dispensing', d.id,
           (SELECT s.net FROM public.line_group_state(p_tenant, l.id, d.id, CASE WHEN l.dispensing_id = d.id THEN ceil(d.quantity) ELSE least(d.quantity, l.quantity) END, d.handed_at) s)
      FROM v JOIN public.dispensings d ON d.tenant_id = p_tenant AND d.visit_id = v.visit_id AND d.state = 'handed' AND d.handed_at <= v.voided_at AND d.handed_at <= p_to
      JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = public.dispensing_sale_line(d, v.voided_at) AND l.invoice_id = v.id)
  SELECT g.branch_id, x.day, x.sign * g.net, g.source_kind, g.source_id
    FROM g CROSS JOIN LATERAL (VALUES (g.day, 1), (g.void_day, -1)) x(day, sign) WHERE g.day <> g.void_day AND g.net <> 0
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.line_group_state(p_tenant uuid, p_line uuid, p_ref uuid, p_qty numeric, p_at timestamp with time zone, OUT net bigint, OUT gross_left bigint, OUT units_left numeric, OUT units_taken numeric)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_all uuid[] := public.line_group(p_tenant, p_line);
  -- a line billed after money of another line of the group went back comes in on its day: it changes nothing about what was given before it
  g uuid[] := ARRAY(SELECT y.id FROM unnest(v_all) WITH ORDINALITY o(id, ord) JOIN public.invoice_lines y ON y.tenant_id = p_tenant AND y.id = o.id
                     WHERE NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = ANY (v_all) AND r.invoice_line_id <> y.id AND r.state = 'paid'
                                                                                        AND (NOT r.delivered OR r.unused_amount > 0) AND r.paid_at < y.created_at) ORDER BY o.ord);
  l public.invoice_lines;
  v_visit uuid;
  v_net numeric;
  v_gross numeric;
  v_left numeric;
  v_share boolean := false; -- after a refund, or a move at another price than that of the next units, each unit takes its share of the money left; before it, its price, oldest line first
  p record;
  x record;
BEGIN
  SELECT y.* INTO l FROM public.invoice_lines y WHERE y.tenant_id = p_tenant AND y.id = g[1];
  SELECT i.visit_id INTO v_visit FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.id = l.invoice_id;
  SELECT sum(y.line_total - y.vat_amount - y.cancelled_amount + round(y.vat_amount::numeric * y.cancelled_amount / greatest(1, y.line_total))), sum(y.line_total - y.cancelled_amount) INTO v_net, v_gross
    FROM public.invoice_lines y WHERE y.tenant_id = p_tenant AND y.id = ANY (g);
  units_taken := 0;
  v_left := (public.line_units_counted(p_tenant, g, 0, '-infinity', NULL, NULL, 0)).units;
  FOR x IN
    SELECT * FROM (
      SELECT 'delivery' AS kind, e.finished_at AS at, e.id, coalesce(e.units, t.qty)::numeric AS qty, public.treatment_item_units(p_tenant, e.visit_id, t.id) AS units, 0::bigint AS amount, 0::bigint AS vat
        FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
       WHERE e.tenant_id = p_tenant AND coalesce(e.bill_visit_id, e.visit_id) = v_visit AND e.state = 'finished' AND e.counted AND public.execution_billed_by(e, l)
      UNION ALL
      SELECT 'delivery', d.handed_at, d.id, CASE WHEN l.dispensing_id = d.id THEN ceil(d.quantity) ELSE d.quantity END, ceil(d.quantity), 0, 0 FROM public.dispensings d
       WHERE d.tenant_id = p_tenant AND (d.invoice_line_id = l.id OR d.visit_id = v_visit) AND d.state = 'handed' AND public.dispensing_billed_by(d, l)
         -- finance named another hand-over for this line: it is not the sale of this one
         AND (cardinality(v_all) > 1 OR NOT EXISTS (SELECT 1 FROM public.handover_settlements hs WHERE hs.tenant_id = p_tenant AND hs.invoice_line_id = l.id AND hs.state = 'posted' AND hs.dispensing_id <> d.id))
      UNION ALL
      SELECT 'refund', r.paid_at, r.id, 0, 0, CASE WHEN r.delivered THEN r.unused_amount ELSE r.amount END, CASE WHEN r.delivered THEN r.unused_vat ELSE r.vat_reversed END FROM public.refunds r
       WHERE r.tenant_id = p_tenant AND r.invoice_line_id = ANY (v_all) AND r.state = 'paid' AND (NOT r.delivered OR r.unused_amount > 0)
      UNION ALL
      SELECT 'bill', y.created_at, y.id, 0, 0, y.line_total - y.cancelled_amount, y.vat_amount - round(y.vat_amount::numeric * y.cancelled_amount / greatest(1, y.line_total))::bigint FROM public.invoice_lines y
       WHERE y.tenant_id = p_tenant AND y.id = ANY (v_all) AND y.id <> ALL (g)
      UNION ALL
      SELECT 'moved', b.created_at, b.id, 0, public.treatment_item_units(p_tenant, e.visit_id, e.plan_item_id), b.amount,
             -coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.cause = 'interrupted' AND v.source_id = e.id), 0)::bigint
        FROM public.treatment_executions e JOIN public.balance_entries b ON b.tenant_id = e.tenant_id AND b.source_kind = 'treatment_execution' AND b.source_id = e.id
       WHERE e.tenant_id = p_tenant AND coalesce(e.bill_visit_id, e.visit_id) = v_visit AND public.execution_billed_by(e, l)) y
     WHERE p_ref IS NULL OR y.id <> p_ref AND (y.at, y.id) < (p_at, p_ref)
     ORDER BY y.at, y.id
  LOOP
    p := public.line_units_price(p_tenant, g, units_taken, CASE WHEN x.kind = 'delivery' THEN ceil(x.qty) ELSE x.units END, x.at);
    IF x.kind = 'delivery' AND v_share THEN
      v_net := CASE WHEN x.units >= v_left THEN 0 ELSE v_net - floor(v_net * x.units / v_left) END;
      v_gross := CASE WHEN x.units >= v_left THEN 0 ELSE v_gross - floor(v_gross * x.units / v_left) END;
    ELSIF x.kind = 'delivery' THEN
      v_net := greatest(0, v_net - floor(p.net * x.qty / ceil(x.qty))); v_gross := greatest(0, v_gross - floor(p.gross * x.qty / ceil(x.qty)));
    ELSIF x.kind = 'bill' THEN
      g := g || x.id; v_net := v_net + x.amount - x.vat; v_gross := v_gross + x.amount;
    ELSE
      v_share := v_share OR x.kind = 'refund' OR x.amount <> p.gross;
      v_net := greatest(0, v_net - (x.amount - x.vat)); v_gross := greatest(0, v_gross - x.amount);
    END IF;
    units_taken := units_taken + x.units;
    v_left := CASE x.kind WHEN 'delivery' THEN greatest(0, v_left - x.units) WHEN 'bill' THEN greatest(0, v_left) + (public.line_units_counted(p_tenant, ARRAY[x.id], 0, '-infinity', NULL, NULL, 0)).units
                          ELSE least(v_left - x.units, (public.line_units_counted(p_tenant, g, units_taken, x.at, v_gross, NULL, 0)).units) END;
  END LOOP;
  gross_left := v_gross;
  units_left := greatest(0, v_left);
  net := CASE WHEN p_qty IS NULL THEN NULL
              WHEN p_qty = 'Infinity' THEN CASE WHEN gross_left > 0 THEN v_net ELSE 0 END
              WHEN ceil(p_qty) >= units_left AND (v_share OR EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.invoice_line_id = l.id AND d.part > 1)) THEN v_net
              WHEN v_share THEN floor(v_net * ceil(p_qty) / units_left)
              WHEN p_qty > 0 THEN floor((SELECT u.net FROM public.line_units_price(p_tenant, g, units_taken, ceil(p_qty), p_at) u) * p_qty / ceil(p_qty)) ELSE 0 END;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_get(p_visit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  pt public.patients;
  b public.branches;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pt FROM public.patients x WHERE x.tenant_id = v.tenant_id AND x.id = public.patient_canonical(v.tenant_id, v.patient_id);
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = v.tenant_id AND x.id = v.branch_id;
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'treatment_viewed');
  RETURN jsonb_build_object('now', clock_timestamp(),
    'visit', jsonb_build_object('id', v.id, 'closed', v.closed_at IS NOT NULL, 'blocker', v.blocker,
                                'steps', jsonb_build_object('intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'consent', v.consent, 'payment', v.payment,
                                                            'preparation', v.preparation, 'treatment', v.treatment, 'dispensing', v.dispensing)),
    'patient', jsonb_build_object('id', pt.id, 'name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date),
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'name', cv.name, 'kind', ci.kind, 'stage', t.stage, 'qty', t.qty, 'today', CASE WHEN (public.package_covering_session(v.tenant_id, v.id, t.id)).id IS NOT NULL THEN 1 ELSE public.treatment_item_units(v.tenant_id, v.id, t.id) END,
               'blockers', to_jsonb(public.treatment_item_blockers(v, t.id)),
               'performers', coalesce((
                 SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'mode', m.mode,
                          'credential_ok', public.performer_credential_valid(v.tenant_id, s.id, v.branch_id, t.catalog_version_id, clock_timestamp())) ORDER BY s.display_name, s.id)
                   FROM public.staff s
                   CROSS JOIN LATERAL (SELECT public.consent_mode(v.tenant_id, v.branch_id, s.id, t.catalog_version_id) AS mode) m
                  WHERE s.tenant_id = v.tenant_id AND m.mode IN ('performs','supervised')), '[]'::jsonb),
               'execution', (SELECT to_jsonb(e) - 'tenant_id' - 'start_command_key' - 'finish_command_key' || jsonb_build_object('performer_staff_id', public.treatment_performer_of(e.tenant_id, e.id))
                               FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))
             ORDER BY t.stage, cv.name, t.id)
        -- the OR below spans two tables, so treatment_item_listed was asked about every plan item of the clinic. The items of this patient and of this visit first (OFFSET 0), then the same terms.
        FROM (SELECT x.* FROM public.plan_items x WHERE x.tenant_id = v.tenant_id AND x.id = ANY (ARRAY(
                SELECT y.id FROM public.care_plans z JOIN public.plan_items y ON y.tenant_id = z.tenant_id AND y.plan_id = z.id
                 WHERE z.tenant_id = v.tenant_id AND z.patient_id = ANY ((SELECT public.patient_cluster(v.tenant_id, pt.id))::uuid[])
                UNION SELECT e.plan_item_id FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id)) OFFSET 0) t
        JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
        JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
       WHERE t.tenant_id = v.tenant_id AND (t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY ((SELECT public.patient_cluster(v.tenant_id, pt.id))::uuid[]) AND public.treatment_item_listed(v, t.id)
             OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))), '[]'::jsonb),
    'assigned', (SELECT jsonb_build_object('room_id', r.room_id, 'staff_id', r.staff_id) FROM public.visit_room_now(v.tenant_id, v.id) r WHERE r.id IS NOT NULL), -- 0238
    'supervisors', coalesce((
      SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s
       WHERE s.tenant_id = v.tenant_id AND public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'doctor')
         AND public.credential_valid(s.id, v.branch_id, clock_timestamp())), '[]'::jsonb),
    'assistants', coalesce((
      SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s
       WHERE s.tenant_id = v.tenant_id AND (public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'doctor')
             OR public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'nurse') OR public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'therapist'))), '[]'::jsonb),
    'rooms', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY r.name, r.id)
        FROM public.rooms r WHERE r.tenant_id = v.tenant_id AND r.branch_id = v.branch_id AND r.kind = 'treatment' AND r.is_active), '[]'::jsonb),
    'material_requests', coalesce((
      SELECT jsonb_agg(public.material_request_json(r) ORDER BY r.requested_at, r.id)
        FROM public.material_requests r WHERE r.tenant_id = v.tenant_id AND r.branch_id = v.branch_id AND r.visit_id = v.id), '[]'::jsonb),
    'room_depots', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'room_id', d.room_id) ORDER BY d.name, d.id)
        FROM public.depots d WHERE d.tenant_id = v.tenant_id AND d.branch_id = v.branch_id AND d.kind = 'ruang' AND d.active), '[]'::jsonb),
    'stock_items', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', i.id, 'code', lb.code, 'name', lb.name, 'unit', i.unit, 'class', i.material_class) ORDER BY lb.name, i.id)
        FROM public.stock_items i CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE i.tenant_id = v.tenant_id AND i.active), '[]'::jsonb),
    'open_vials', coalesce((
      SELECT jsonb_agg(jsonb_build_object('batch_id', o.batch_id, 'depot_id', o.depot_id, 'remaining', o.remaining, 'use_by', o.use_by,
               'lapsed', public.stock_vial_unfit(o) IS NOT NULL, 'item_name', lb.name, 'unit', si.unit, 'batch_no', sb.batch_no,
               'disposal_pending', EXISTS (SELECT 1 FROM public.stock_disposals sd WHERE sd.tenant_id = o.tenant_id AND sd.vial_id = o.id AND sd.state = 'pending_approval')) ORDER BY o.use_by, o.id)
        FROM public.opened_vials o JOIN public.depots d ON d.tenant_id = o.tenant_id AND d.id = o.depot_id AND d.kind = 'ruang'
        JOIN public.stock_batches sb ON sb.tenant_id = o.tenant_id AND sb.id = o.batch_id
        JOIN public.stock_items si ON si.tenant_id = sb.tenant_id AND si.id = sb.item_id
        CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
       WHERE o.tenant_id = v.tenant_id AND o.branch_id = v.branch_id AND o.state = 'open'
         AND o.batch_id IN (SELECT il.batch_id FROM public.material_issue_lines il WHERE il.tenant_id = v.tenant_id
                              AND il.request_id IN (SELECT r.id FROM public.material_requests r WHERE r.tenant_id = v.tenant_id AND r.visit_id = v.id))), '[]'::jsonb));
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.exam_plans_json(p_tenant uuid, p_patient uuid, p_branch uuid, p_full boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'state', c.state, 'created_at', c.created_at)
           || CASE WHEN p_full THEN jsonb_build_object('condition', c.condition, 'created_exam_id', c.created_exam_id) ELSE '{}'::jsonb END
           || jsonb_build_object('items', coalesce((
                SELECT jsonb_agg(x.j ORDER BY x.stage, x.created_at, x.id) FROM (
                  SELECT t.stage, t.created_at, t.id, jsonb_build_object('id', t.id, 'stage', t.stage, 'item_id', it.id, 'version_id', cv.id,
                           'name', cv.name, 'kind', it.kind, 'qty', t.qty, 'unit_price', pr.price, 'line_total', t.qty * pr.price)
                         || CASE WHEN p_full THEN jsonb_strip_nulls(jsonb_build_object('dose_micro', t.dose_micro, 'dose_unit', t.dose_unit, 'note', t.note, 'examination_id', t.examination_id)) ELSE '{}'::jsonb END
                         || CASE WHEN public.consent_refused(t.tenant_id, t.plan_id, t.id) THEN '{"refused": true}'::jsonb ELSE '{}'::jsonb END
                         || CASE WHEN public.contraindication_held(t.tenant_id, t.id) THEN '{"held": true}'::jsonb ELSE '{}'::jsonb END
                         || CASE WHEN it.kind = 'product' AND EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = it.tenant_id AND si.catalog_item_id = it.id AND si.active
                                                                         AND public.stock_item_needs_rx(si.tenant_id, p_branch, si.id, clock_timestamp())) THEN '{"rx": true}'::jsonb ELSE '{}'::jsonb END
                         || CASE WHEN public.plan_item_one_a_visit(t.tenant_id, t.id) THEN '{"once": true}'::jsonb ELSE '{}'::jsonb END AS j
                    FROM public.plan_items t
                    JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                    JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
                    CROSS JOIN LATERAL (SELECT public.catalog_branch_price(it.id, p_branch) AS price) pr
                   WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL) x), '[]'::jsonb))
           ORDER BY c.created_at, c.id), '[]'::jsonb)
    FROM public.care_plans c
   WHERE c.tenant_id = p_tenant AND c.state = 'active'
     AND c.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_unit_from(v public.visits, p_item uuid, OUT unit_service_id uuid, OUT unit_item_id uuid, OUT bill_visit_id uuid) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  l public.invoice_lines;
  v_other uuid;
  v_service uuid;
BEGIN
  -- on a package session, free, or an addition with a bill of its own: no unit of the visit's bill
  IF (public.package_covering_session(v.tenant_id, v.id, p_item)).id IS NOT NULL OR public.addition_of_visit(v.tenant_id, v.id, p_item)
     OR EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = v.tenant_id AND f.visit_id = v.id AND f.plan_item_id = p_item AND f.withdrawn_at IS NULL) THEN
    RETURN;
  END IF;
  l := public.treatment_own_line(v.tenant_id, v.id, p_item);
  -- a line of its own first (an addition), under the same condition as treatment_payment_blocker: what a refund that waits leaves is enough for this treatment
  IF l.id IS NOT NULL AND public.kasir_line_paid(l.tenant_id, l.id) >= l.line_total - l.cancelled_amount
     AND public.line_units_left(v.tenant_id, ARRAY[l.id],
           (SELECT coalesce(sum(public.treatment_item_units(e.tenant_id, e.visit_id, e.plan_item_id)), 0)
              FROM public.treatment_item_chain(v.tenant_id, p_item) k JOIN public.treatment_executions e ON e.tenant_id = v.tenant_id AND e.plan_item_id = ANY (k.items)
             WHERE NOT public.package_execution_covered(e.tenant_id, e.id)
               AND (e.state <> 'finished' OR e.counted OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = e.tenant_id AND b.source_kind = 'treatment_execution' AND b.source_id = e.id))),
           'infinity', true) >= public.treatment_item_units(v.tenant_id, v.id, p_item) THEN
    unit_item_id := l.plan_item_id;
    bill_visit_id := (SELECT NULLIF(i.visit_id, v.id) FROM public.invoices i WHERE i.tenant_id = l.tenant_id AND i.id = l.invoice_id);
  ELSE
    v_service := public.treatment_unit_service(v.tenant_id, v.id, p_item, NULL);
    -- a treatment given before took the last unit of that service and is read as another one now (a session came since): this one delivers the unit that is left
    v_other := (WITH g AS (SELECT coalesce(e.unit_service_id, public.package_plan_service(e.tenant_id, e.plan_item_id)) AS written, public.treatment_unit_service(e.tenant_id, e.visit_id, e.plan_item_id, NULL) AS read,
                                  public.treatment_item_units(e.tenant_id, e.visit_id, e.plan_item_id) AS units
                             FROM public.treatment_executions e
                            WHERE e.tenant_id = v.tenant_id AND coalesce(e.bill_visit_id, e.visit_id) = v.id AND e.unit_item_id IS NULL AND NOT public.package_execution_covered(e.tenant_id, e.id) AND NOT public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id)
                              AND (e.state <> 'finished' OR e.counted OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = e.tenant_id AND b.source_kind = 'treatment_execution' AND b.source_id = e.id))),
                     o AS (SELECT s.service, (public.treatment_visit_units(v.tenant_id, v.id, ARRAY[s.service])).billed - coalesce((SELECT sum(g.units) FROM g WHERE g.written = s.service), 0) AS open
                             FROM (SELECT v_service AS service UNION SELECT g.read FROM g WHERE g.read <> g.written) s)
                SELECT o.service FROM o WHERE o.open > 0 AND NOT EXISTS (SELECT 1 FROM o x WHERE x.service = v_service AND x.open > 0) ORDER BY o.service LIMIT 1);
    unit_service_id := coalesce(v_other, v_service);
    IF v_other IS NULL AND unit_service_id IS NOT NULL THEN
      bill_visit_id := public.treatment_lending_visit(v, p_item, unit_service_id);
    END IF;
  END IF;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.free_care_mark(p_key text, p_visit uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record := public.treatment_actor();
  v public.visits := public.treatment_visit_locked(a.tenant_id, a.branch_id, p_visit);
  f public.visit_free_items;
  v_item uuid;
  v_complaint uuid;
  v_incident uuid;
  v_cluster uuid[];
  v_id uuid;
  v_units integer;
  c_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
BEGIN
  IF a.role NOT IN ('doctor','nurse') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a doctor or a nurse marks free care' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'plan_item_id' - 'complaint_id' - 'incident_id' <> '{}'::jsonb OR coalesce(p ->> 'plan_item_id', '') !~ c_uuid
     OR (p ? 'complaint_id') = (p ? 'incident_id') OR coalesce(p ->> 'complaint_id', p ->> 'incident_id', '') !~ c_uuid OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: free_care' USING ERRCODE = '22023';
  END IF;
  v_item := (p ->> 'plan_item_id')::uuid;
  SELECT * INTO f FROM public.visit_free_items x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF f.id IS NOT NULL THEN
    IF f.visit_id <> v.id OR f.plan_item_id <> v_item THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: free care with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN f.id;
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.plan_items t JOIN public.care_plans tp ON tp.tenant_id = t.tenant_id AND tp.id = t.plan_id
                   JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id AND ci.kind = 'service'
                  WHERE t.tenant_id = v.tenant_id AND t.id = v_item AND t.removed_at IS NULL AND public.patient_canonical(tp.tenant_id, tp.patient_id) = public.patient_canonical(v.tenant_id, v.patient_id)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: treatment not found' USING ERRCODE = 'P0002';
  END IF;
  v_cluster := public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id));
  SELECT c.id INTO v_complaint FROM public.complaint_tasks c WHERE c.tenant_id = v.tenant_id AND c.branch_id = v.branch_id AND c.id = (p ->> 'complaint_id')::uuid
     AND c.kind = 'klinis' AND c.patient_id = ANY (v_cluster);
  SELECT c.id INTO v_incident FROM public.clinical_incidents c WHERE c.tenant_id = v.tenant_id AND c.branch_id = v.branch_id AND c.id = (p ->> 'incident_id')::uuid
     AND c.patient_id = ANY (v_cluster);
  IF v_complaint IS NULL AND v_incident IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: complaint not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = v_item) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_started' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visit_free_items x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.plan_item_id = v_item AND x.withdrawn_at IS NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_free' USING ERRCODE = '55000';
  END IF;
  -- the times that are free: one of a course, else what was chosen today or the whole line; no more than what was not given, is not under way and not marked free on another open visit
  PERFORM 1 FROM public.plan_items t WHERE t.tenant_id = v.tenant_id AND t.id = v_item FOR UPDATE; -- a mark or a start at another branch at the same moment ends first
  v_units := (SELECT least((public.plan_item_times_left(t)).times, CASE WHEN public.plan_item_one_a_visit(t.tenant_id, t.id) AND NOT public.addition_of_visit(t.tenant_id, v.id, t.id) THEN 1
                ELSE (SELECT ceil(s.quantity) FROM public.selection_items s WHERE s.tenant_id = t.tenant_id AND s.visit_id = v.id AND s.plan_item_id = t.id AND NOT public.selection_item_dropped(s) ORDER BY s.id DESC LIMIT 1) END)
                FROM public.plan_items t WHERE t.tenant_id = v.tenant_id AND t.id = v_item);
  IF v_units <= 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: nothing_left' USING ERRCODE = '55000';
  END IF;
  -- billed on this visit, or paid earlier: the money goes back first, by a refund
  IF EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = v.tenant_id AND NOT public.line_undone(l) AND l.id = (public.treatment_own_line(v.tenant_id, v.id, v_item)).id)
     -- the visit's lines of the service: only units no other treatment took yet
     OR NOT public.addition_of_visit(v.tenant_id, v.id, v_item)
        AND (SELECT public.line_units_left(v.tenant_id, u.lines, u.taken, 'infinity', false)
               FROM public.treatment_visit_units(v.tenant_id, v.id, ARRAY[public.treatment_billed_service(v.tenant_id, v_item)]) u) > 0
     -- chosen on another visit of the patient whose bill still holds a unit of it
     OR EXISTS (SELECT 1 FROM public.selection_items s JOIN public.visits x ON x.tenant_id = s.tenant_id AND x.id = s.visit_id AND x.id <> v.id AND x.patient_id = ANY (v_cluster)
                  CROSS JOIN LATERAL public.treatment_visit_units(v.tenant_id, x.id, ARRAY[public.treatment_billed_service(v.tenant_id, s.plan_item_id)]) u
                 WHERE s.tenant_id = v.tenant_id AND s.plan_item_id = ANY ((public.treatment_item_chain(v.tenant_id, v_item)).items) AND NOT public.selection_item_dropped(s)
                   AND public.line_units_left(v.tenant_id, u.lines, u.taken, 'infinity', false) > 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_billed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visit_session_cover(v.tenant_id, v.id) c WHERE c.plan_item_id = v_item AND c.session_id IS NOT NULL)
     OR (public.package_covering_session(v.tenant_id, v.id, v_item)).id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: session_reserved' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.visit_free_items (tenant_id, branch_id, visit_id, plan_item_id, complaint_id, incident_id, units, value, command_key, marked_by, marked_as)
  VALUES (v.tenant_id, v.branch_id, v.id, v_item, v_complaint, v_incident, v_units,
          (public.catalog_branch_price(public.treatment_billed_service(v.tenant_id, v_item), v.branch_id, clock_timestamp()) * v_units)::bigint, p_key, a.staff_id, a.role)
  RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'visit', v.id, 'success', 'free_care_marked');
  RETURN v_id;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_lending_visit(v public.visits, p_item uuid, p_service uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k record;
  u record;
  w record;
  v_units numeric := public.treatment_item_units(v.tenant_id, v.id, p_item);
  v_own boolean;
  v_left numeric := 0;
  v_short numeric := 0; -- what earlier visits took beyond their own bill, from a bill nobody wrote down
  v_lenders integer := 0;
  v_visit uuid;
  v_rank integer;
BEGIN
  SELECT * INTO k FROM public.treatment_item_chain(v.tenant_id, p_item);
  IF p_service IS NULL OR NOT public.treatment_item_elsewhere(v, k.items) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO u FROM public.treatment_visit_units(v.tenant_id, v.id, ARRAY[p_service]);
  v_own := public.line_units_left(v.tenant_id, u.lines, u.taken, 'infinity', true) >= v_units;
  IF v_own AND EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = v.tenant_id AND s.visit_id = v.id AND s.plan_item_id = ANY (k.items) AND NOT public.selection_item_dropped(s)) THEN
    RETURN NULL;
  END IF;
  FOR w IN SELECT x.id, CASE WHEN EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = v.tenant_id AND s.visit_id = x.id AND s.plan_item_id = ANY (k.items) AND NOT public.selection_item_dropped(s)) THEN 1
                             WHEN EXISTS (SELECT 1 FROM public.plan_items t JOIN public.examinations e ON e.tenant_id = t.tenant_id AND e.id = t.examination_id
                                           WHERE t.tenant_id = v.tenant_id AND t.id = ANY (k.items) AND e.visit_id = x.id) THEN 2 ELSE 3 END AS rank
             FROM public.visits x WHERE x.tenant_id = v.tenant_id AND x.id <> v.id AND x.checked_in_at < v.checked_in_at
              AND x.patient_id = ANY ((SELECT public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))::uuid[])
            ORDER BY 2, x.checked_in_at, x.id LOOP
    SELECT * INTO u FROM public.treatment_visit_units(v.tenant_id, w.id, ARRAY[p_service]);
    v_short := v_short + greatest(0, u.taken - u.billed);
    IF public.line_units_left(v.tenant_id, u.paid_lines, u.taken, 'infinity', true) > 0 THEN
      v_left := v_left + public.line_units_left(v.tenant_id, u.paid_lines, u.taken, 'infinity', true);
      v_lenders := v_lenders + 1;
      IF v_visit IS NULL AND public.line_units_left(v.tenant_id, u.paid_lines, u.taken, 'infinity', true) >= v_units THEN
        v_visit := w.id;
        v_rank := w.rank;
      END IF;
    END IF;
  END LOOP;
  RETURN CASE WHEN v_own AND coalesce(v_rank, 9) > 1 THEN NULL
              WHEN v_short > 0 AND (v_lenders > 1 OR v_left - v_short < v_units) THEN NULL
              ELSE v_visit END;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_payment_blocker(v visits, p_item uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_addition boolean;
  v_released boolean;
  v_need numeric := public.treatment_item_units(v.tenant_id, v.id, p_item);
  v_taken numeric;
  l public.invoice_lines;
BEGIN
  IF EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = v.tenant_id AND f.visit_id = v.id AND f.plan_item_id = p_item AND f.withdrawn_at IS NULL) THEN
    RETURN NULL; -- P06 (rulebook 23): care for a problem the clinic caused never waits for money
  END IF;
  IF v.payment = 'blocked' THEN
    RETURN 'payment_unpaid';
  END IF;
  IF (public.package_covering_session(v.tenant_id, v.id, p_item)).id IS NOT NULL THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued'
               AND public.invoice_is_ordinary(i.tenant_id, i.id) AND public.kasir_outstanding(i.tenant_id, i.id) > 0
               AND EXISTS (SELECT 1 FROM public.invoice_lines sl JOIN public.catalog_items ci ON ci.tenant_id = sl.tenant_id AND ci.id = sl.item_id AND ci.kind <> 'product'
                            WHERE sl.tenant_id = i.tenant_id AND sl.invoice_id = i.id))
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
      RETURN CASE WHEN public.line_units_left(v.tenant_id, ARRAY[l.id], v_taken, 'infinity', false) > 0 THEN 'refund_pending' ELSE 'refunded' END;
    END IF;
  ELSIF v_addition THEN
    RETURN CASE WHEN NOT v_released THEN 'payment_unpaid' END;
  END IF;
  RETURN CASE WHEN public.treatment_units_left(v, p_item, 'free') >= v_need THEN NULL
              WHEN public.treatment_units_left(v, p_item, 'kept') >= v_need
                OR l.id IS NOT NULL AND public.line_units_left(v.tenant_id, ARRAY[l.id], v_taken, 'infinity', true) <= 0 AND public.line_units_left(v.tenant_id, ARRAY[l.id], v_taken, 'infinity', false) > 0
                   AND public.kasir_line_paid(l.tenant_id, l.id) >= l.line_total - l.cancelled_amount THEN 'refund_pending' -- an addition on a later visit: all that is left is asked back
              WHEN EXISTS (SELECT 1 FROM public.treatment_item_chain(v.tenant_id, p_item) k CROSS JOIN LATERAL public.treatment_visit_units(v.tenant_id, v.id, k.services) u WHERE u.billed > 0)
                   AND public.treatment_units_left(v, p_item, 'billed') >= v_need THEN 'refunded'
              ELSE 'payment_unpaid' END;
END
$$;
--> statement-breakpoint
-- care that is marked free is not billed too: the mark may stand on a visit of another branch, which the bill of this visit does not read (the same visit: invoice_issue)
CREATE FUNCTION public.invoice_lines_free_care() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM 1 FROM public.plan_items t WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.plan_item_id FOR KEY SHARE; -- free_care_mark at the same moment ends first
  IF (SELECT (public.plan_item_times_left(t)).free FROM public.plan_items t WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.plan_item_id) > 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: free_care' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.invoice_lines_free_care() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER invoice_lines_free_care BEFORE INSERT ON public.invoice_lines FOR EACH ROW WHEN (NEW.plan_item_id IS NOT NULL) EXECUTE FUNCTION public.invoice_lines_free_care();
--> statement-breakpoint
ALTER TABLE public.invoice_lines ENABLE ALWAYS TRIGGER invoice_lines_free_care;
