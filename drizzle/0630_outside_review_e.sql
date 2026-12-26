-- 0630_outside_review_e: latervisit. Expand-only; R3 money, REVIEW_REQUIRED. What held of the outside review of 0622 (REVIEW-batch-1225-e.md in the working notes).
-- line_worked_branch and treatment_without_bill (0622) have no caller any more; expand-only, so a later contract step drops them.
-- The number of units a treatment took is read from the choice on its own visit, else from the newest one. A treatment on the bill of an earlier visit has no choice of its
-- own, so buying the item again in another number later changed what it had taken.
CREATE OR REPLACE FUNCTION public.treatment_item_units(p_tenant uuid, p_visit uuid, p_item uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN (
  SELECT coalesce((SELECT ceil(s.quantity) FROM public.selection_items s WHERE s.tenant_id = p_tenant AND s.plan_item_id = p_item
                      -- bought again on a later visit: that choice says nothing about a treatment that had started before it
                      AND (s.visit_id = p_visit OR NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id = p_item AND e.id < s.id))
                    ORDER BY (s.visit_id = p_visit) DESC, s.id DESC LIMIT 1),
                  (SELECT t.qty FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.id = p_item))
  );
END
$function$;
--> statement-breakpoint
-- A treatment may be chosen and paid on a visit without an examination (the plan of an earlier one). That visit was not among those that lend a paid unit, so the paid
-- treatment was refused on the next visit. Every visit of the patient counts now, here and where the lending visit is named.
CREATE OR REPLACE FUNCTION public.treatment_units_left(v visits, p_item uuid, p_mode text)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  k record;
  o record;
  w record;
  u record;
  v_left numeric := 0;
  v_early numeric := 0;
  v_late numeric := 0;
  v_others numeric;
  v_took numeric;
  v_related boolean;
  v_unit uuid;
BEGIN
  SELECT * INTO k FROM public.treatment_item_chain(v.tenant_id, p_item);
  -- a changed item uses the units of the service it was billed as, never those of an item that was chosen as its other service
  v_unit := public.treatment_unit_service(v.tenant_id, v.id, p_item, NULL);
  IF v_unit IS NOT NULL THEN
    k.services := ARRAY[v_unit];
  END IF;
  SELECT * INTO o FROM public.treatment_visit_units(v.tenant_id, v.id, k.services);
  FOR w IN SELECT x.id, x.checked_in_at < v.checked_in_at AS early FROM public.visits x
            WHERE x.tenant_id = v.tenant_id AND x.id <> v.id
              AND x.patient_id = ANY ((SELECT public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))::uuid[]) LOOP
    SELECT * INTO u FROM public.treatment_visit_units(v.tenant_id, w.id, k.services);
    -- only an earlier visit lends a paid unit: a later one, open at another branch, would spend it a second time
    -- an unpaid line lends nothing to another visit, nor does it free a unit that visit has used (0320)
    v_left := v_left + CASE WHEN w.early OR p_mode = 'billed' THEN 1 ELSE 0 END * greatest(0, CASE WHEN p_mode = 'billed' THEN u.billed - u.unpaid - u.taken
                                        ELSE public.line_units_left(v.tenant_id, u.paid_lines, u.taken, 'infinity', p_mode = 'free') END);
    -- what that visit took beyond its own bill, as that bill stood at its last start
    v_took := greatest(0, CASE WHEN p_mode = 'billed' THEN u.taken_new - u.billed
                               ELSE 0 - public.treatment_line_units_at(v.tenant_id, u.lines, u.taken_new, (SELECT coalesce(max(e.started_at), 'infinity') FROM public.treatment_executions e
                                                                                                            WHERE e.tenant_id = v.tenant_id AND coalesce(e.bill_visit_id, e.visit_id) = w.id)) END);
    IF w.early THEN
      v_early := v_early + v_took;
    ELSE
      v_late := v_late + v_took;
    END IF;
  END LOOP;
  v_others := greatest(0, v_left - v_early) - v_late;
  v_related := public.treatment_item_elsewhere(v, k.items);
  IF NOT v_related THEN -- its own bill only, less this visit's treatments of an earlier plan, which an earlier bill holds
    o.taken := greatest(0, o.taken - least(greatest(0, v_others),
      (SELECT coalesce(sum(public.treatment_item_units(e.tenant_id, e.visit_id, e.plan_item_id)), 0) FROM public.treatment_executions e
        WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.bill_visit_id IS NULL AND public.treatment_unit_service(e.tenant_id, e.visit_id, e.plan_item_id, public.package_plan_service(e.tenant_id, e.plan_item_id)) = ANY (k.services)
          AND (EXISTS (SELECT 1 FROM public.treatment_item_chain(e.tenant_id, e.plan_item_id) c JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = ANY (c.items)
                         JOIN public.examinations x ON x.tenant_id = t.tenant_id AND x.id = t.examination_id WHERE x.visit_id <> v.id)
               OR EXISTS (SELECT 1 FROM public.treatment_item_chain(e.tenant_id, e.plan_item_id) c JOIN public.selection_items s ON s.tenant_id = e.tenant_id AND s.plan_item_id = ANY (c.items)
                           WHERE s.visit_id <> v.id)))));
    v_others := least(0, v_others);
  END IF;
  RETURN v_others + CASE WHEN p_mode = 'billed' THEN o.billed - o.taken ELSE public.line_units_left(v.tenant_id, o.lines, o.taken, 'infinity', p_mode = 'free') END;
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
  IF v_own AND EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = v.tenant_id AND s.visit_id = v.id AND s.plan_item_id = ANY (k.items)) THEN
    RETURN NULL;
  END IF;
  FOR w IN SELECT x.id, CASE WHEN EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = v.tenant_id AND s.visit_id = x.id AND s.plan_item_id = ANY (k.items)) THEN 1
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
-- What a refund after the work takes back from each other branch that gave a treatment of the line (0622 took one branch, the last one, for the whole amount).
-- The newest treatment first, each up to what it earned, after what earlier refunds of the line, or of its other lines of the same service, took back.
-- lazy: an earlier refund is counted off the newest treatment of today, not of its own day; only a unit given at another branch between two refunds tells them apart.
CREATE FUNCTION public.refund_worked_branches(p_tenant uuid, p_refund uuid) RETURNS TABLE(branch_id uuid, amount bigint)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  r public.refunds;
  l public.invoice_lines;
  g uuid[];
  e record;
  v_visit uuid;
  v_skip bigint;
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
  v_left := r.amount - r.vat_reversed;
  v_skip := (SELECT coalesce(sum(x.amount - x.vat_reversed), 0) FROM public.refunds x
              WHERE x.tenant_id = p_tenant AND x.invoice_line_id = ANY (g) AND x.state = 'paid' AND x.delivered AND (x.paid_at, x.id) < (r.paid_at, r.id));
  FOR e IN SELECT x.branch_id, (public.line_group_state(p_tenant, l.id, x.id, t.qty, x.finished_at)).net AS net, row_number() OVER (ORDER BY x.finished_at, x.id) = 1 AS oldest
             FROM public.treatment_executions x JOIN public.plan_items t ON t.tenant_id = x.tenant_id AND t.id = x.plan_item_id
            WHERE x.tenant_id = p_tenant AND coalesce(x.bill_visit_id, x.visit_id) = v_visit AND x.state = 'finished' AND x.counted AND x.finished_at <= r.paid_at AND public.execution_billed_by(x, l)
            ORDER BY x.finished_at DESC, x.id DESC LOOP
    v_take := CASE WHEN e.oldest THEN v_left ELSE least(v_left, greatest(0, e.net - v_skip)) END;
    v_skip := greatest(0, v_skip - e.net);
    v_left := v_left - v_take;
    IF v_take > 0 AND e.branch_id <> l.branch_id THEN
      branch_id := e.branch_id;
      amount := v_take;
      RETURN NEXT;
    END IF;
  END LOOP;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_rule_balance_moved(p_tenant uuid, p_entry uuid, p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  b public.balance_entries;
  v_src text;
  v_vat bigint := 0;
  v_rev text;
  r public.refunds;
  v_dp public.booking_deposits;
  v_lines jsonb := '[]'::jsonb;
  v_diff bigint := 0;
  v_net bigint;
  dl record;
  -- 0211: the branch of the source account and of the VAT when it is not the balance's, and what crosses through clearing
  v_src_branch uuid;
  v_vat_branch uuid;
  v_cross bigint;
  v_pkg uuid;
BEGIN
  SELECT * INTO b FROM public.balance_entries x WHERE x.tenant_id = p_tenant AND x.id = p_entry;
  -- P19: what the clinic puts back after a wrong merge is its own cost (provisional: the accountant names the account)
  IF b.kind = 'merge_restore' THEN
    RETURN public.ledger_post(p_tenant, 'auto', 'balance_moved:' || b.id, 'BalanceMoved', 'balance_entry', b.id, p_event, public.tax_local_date(p_tenant, b.created_at, b.branch_id),
      jsonb_build_array(public.jl('branch_expense', b.branch_id, b.amount, 0), public.jl('liability_patient_balance', b.branch_id, 0, b.amount)), NULL, NULL, NULL);
  END IF;
  -- P07 (rulebook 8 and 19): a corrected forfeit takes back the income it was booked as, on the day of the correction, never on the old date. Before the day
  -- the VAT stayed payable the whole amount was income, so no VAT line then. Taken back: the same lines turned round.
  IF b.kind IN ('dp_transfer','dp_correction_undo') THEN
    SELECT x.* INTO v_dp FROM public.booking_deposits x WHERE x.tenant_id = p_tenant AND x.id = b.source_id;
    IF v_dp.state = 'forfeited' THEN
      v_vat := CASE WHEN public.tax_local_date(p_tenant, v_dp.decided_at, v_dp.branch_id) >= public.ledger_rule_since('deposit_forfeit_net') THEN v_dp.vat_amount ELSE 0 END;
      v_net := abs(b.amount) - v_vat;
      PERFORM public.ledger_rule_balance_crossed(p_tenant, b.id, p_event); -- a correction taken back; nothing for one made
      RETURN public.ledger_post(p_tenant, 'auto', 'balance_moved:' || b.id, 'BalanceMoved', 'balance_entry', b.id, p_event, public.tax_local_date(p_tenant, b.created_at, b.branch_id),
        CASE WHEN b.amount > 0
          THEN jsonb_build_array(public.jl('other_income', b.branch_id, v_net, 0), public.jl('vat_payable', b.branch_id, v_vat, 0), public.jl('liability_patient_balance', b.branch_id, 0, b.amount))
          ELSE jsonb_build_array(public.jl('liability_patient_balance', b.branch_id, -b.amount, 0), public.jl('other_income', b.branch_id, 0, v_net), public.jl('vat_payable', b.branch_id, 0, v_vat)) END,
        'PENDING A-10 / Q-05 (draft)', NULL, NULL);
    END IF;
  END IF;
  IF b.id IS NULL OR b.kind NOT IN ('from_expiry','from_cancel','from_interrupted_treatment','from_substitution','from_refund','dp_transfer') THEN
    RETURN NULL;
  END IF;
  v_src_branch := b.branch_id;
  v_vat_branch := b.branch_id;
  IF b.kind IN ('from_expiry','from_cancel') THEN
    v_src := 'liability_packages';
    v_vat := -coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.source_id = b.source_id
                          AND v.cause IN ('package_close_line','package_close_package')), 0);
    -- The paid difference lines of its unredeemed dearer substitutions were credited to paid-not-delivered (PaymentAllocated, S12a-J2), so
    -- what the close moved of them leaves that account, at the line's branch. What the close moved = everything moved off the line less
    -- its own refunds (a refund posts by itself, before or after the close); the line's reversed VAT is its package_close_line event.
    FOR dl IN SELECT l.branch_id, sum(l.moved_to_balance - f.refunded + e.delta)::bigint AS net
               FROM public.package_substitutions u
               JOIN public.package_sessions s ON s.tenant_id = u.tenant_id AND s.id = u.session_id AND s.state = 'closed'
               JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.substitution_id = u.id
              CROSS JOIN LATERAL (SELECT coalesce(sum(x.amount), 0) AS refunded FROM public.refunds x
                                   WHERE x.tenant_id = l.tenant_id AND x.invoice_line_id = l.id AND x.state = 'paid') f
              CROSS JOIN LATERAL (SELECT coalesce(sum(v.delta), 0) AS delta FROM public.vat_events v
                                   WHERE v.tenant_id = l.tenant_id AND v.object_kind = 'line' AND v.object_id = l.id
                                     AND v.cause = 'package_close_line' AND v.source_id = u.package_id) e
              WHERE u.tenant_id = p_tenant AND u.package_id = b.source_id
              GROUP BY l.branch_id HAVING sum(l.moved_to_balance - f.refunded + e.delta) > 0 ORDER BY l.branch_id LOOP
      v_diff := v_diff + dl.net;
      v_lines := v_lines || public.jl('liability_paid_not_delivered', dl.branch_id, dl.net, 0);
      IF dl.branch_id <> b.branch_id THEN
        -- billed at another branch than the one that sold the package: balanced clearing in the same entry, as SessionRedeemed
        v_lines := v_lines || public.jl('inter_branch_clearing', dl.branch_id, 0, dl.net) || public.jl('inter_branch_clearing', b.branch_id, dl.net, 0);
      END IF;
    END LOOP;
  ELSIF b.kind = 'from_substitution' THEN
    v_src := 'liability_packages';
    v_vat := -coalesce((SELECT sum(v.delta) FROM public.vat_events v JOIN public.package_substitutions u ON u.tenant_id = v.tenant_id AND u.id = b.source_id
                         WHERE v.tenant_id = p_tenant AND v.object_kind = 'package' AND v.object_id = u.package_id AND v.cause = 'package_sync_reversal'
                           AND v.effective_at = u.decided_at), 0);
    -- 0211: the package's money and its VAT sit at the branch that sold it, the balance at the branch that decided the swap
    SELECT pk.id, pk.sold_branch_id, pk.sold_branch_id INTO v_pkg, v_src_branch, v_vat_branch FROM public.package_substitutions u
      JOIN public.packages pk ON pk.tenant_id = u.tenant_id AND pk.id = u.package_id WHERE u.tenant_id = p_tenant AND u.id = b.source_id;
  ELSIF b.kind = 'from_interrupted_treatment' THEN
    v_src := 'liability_paid_not_delivered';
    v_vat := -coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.cause = 'interrupted' AND v.source_id = b.source_id), 0);
  ELSIF b.kind = 'dp_transfer' THEN
    v_src := 'liability_booking_dp';
    v_vat := coalesce((SELECT d.vat_amount FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.id = b.source_id), 0);
  ELSE
    SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = p_tenant AND x.id = b.source_id;
    v_vat := r.vat_reversed;
    IF r.delivered THEN
      v_src := public.ledger_revenue(p_tenant, (SELECT l.item_id FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.id = r.invoice_line_id), false);
      -- 0211: the difference of a package session was earned by the branch that performed it, not by the one that billed it
      v_src_branch := coalesce((SELECT s.redeemed_branch_id FROM public.invoice_lines l
                                  JOIN public.package_substitutions u ON u.tenant_id = l.tenant_id AND u.id = l.substitution_id
                                  JOIN public.package_sessions s ON s.tenant_id = u.tenant_id AND s.id = u.session_id
                                 WHERE l.tenant_id = p_tenant AND l.id = r.invoice_line_id), b.branch_id);
      -- 0622: so was a treatment of this bill given at another branch: each gives back its own part, balanced through clearing in the same entry
      FOR dl IN SELECT w.branch_id, sum(w.amount)::bigint AS net FROM public.refund_worked_branches(p_tenant, r.id) w WHERE w.branch_id <> b.branch_id GROUP BY 1 ORDER BY 1 LOOP
        v_diff := v_diff + dl.net;
        v_lines := v_lines || public.jl(v_src, dl.branch_id, dl.net, 0) || public.jl('inter_branch_clearing', dl.branch_id, 0, dl.net) || public.jl('inter_branch_clearing', b.branch_id, dl.net, 0);
      END LOOP;
    ELSE
      v_src := 'liability_paid_not_delivered';
    END IF;
  END IF;
  -- Below zero when the close reverses more VAT than the money left in the package itself (a session swapped to a cheaper service keeps its
  -- VAT in the pool until the close): redemptions took more net than payments put in, so package liability is credited back to zero.
  v_net := b.amount - v_vat - v_diff;
  v_cross := CASE WHEN v_src_branch <> b.branch_id THEN v_net ELSE 0 END + CASE WHEN v_vat_branch <> b.branch_id THEN v_vat ELSE 0 END;
  IF v_cross <> 0 THEN
    v_lines := v_lines || public.jl('inter_branch_clearing', v_src_branch, 0, v_cross) || public.jl('inter_branch_clearing', b.branch_id, v_cross, 0);
  END IF;
  IF v_pkg IS NOT NULL THEN -- a swap from before 0211 has its VAT on another instant than its decision
    PERFORM public.ledger_rule_package_vat(p_tenant, v_pkg, p_event);
  END IF;
  RETURN public.ledger_post(p_tenant, 'auto', 'balance_moved:' || b.id, 'BalanceMoved', 'balance_entry', b.id, p_event,
    public.tax_local_date(p_tenant, b.created_at, b.branch_id),
    v_lines || jsonb_build_array(public.jl(v_src, v_src_branch, greatest(v_net, 0), greatest(-v_net, 0)), public.jl('vat_payable', v_vat_branch, v_vat, 0),
                      public.jl('liability_patient_balance', b.branch_id, 0, b.amount)), NULL, NULL, NULL);
END
$function$;
--> statement-breakpoint
-- The same parts in the sub-ledger. A performance names the first line of its service; a refund on another line of that service was not seen.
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
pkl AS NOT MATERIALIZED (SELECT pk.*, coalesce(i.is_pkp_at_issue, false) AS is_pkp_at_issue FROM public.packages pk LEFT JOIN public.invoices i ON i.tenant_id = pk.tenant_id AND i.id = pk.invoice_id WHERE pk.tenant_id = p_tenant),
own AS NOT MATERIALIZED (
  SELECT l.id AS line_id, l.branch_id, l.line_total, l.vat_amount, l.quantity, l.item_id, l.plan_item_id, l.substitution_id, l.invoice_id,
         coalesce(p1.id, p2.id) AS package_id, p1.id IS NOT NULL AS package_line, u.session_id AS diff_session, l.created_at
    FROM public.invoice_lines l
    LEFT JOIN pkl p1 ON p1.invoice_line_id = l.id
    LEFT JOIN public.package_substitutions u ON u.tenant_id = l.tenant_id AND u.id = l.substitution_id
    LEFT JOIN pkl p2 ON p2.id = u.package_id
   WHERE l.tenant_id = p_tenant),
-- pkl, own and alloc are read through the keys of their tables, never scanned once per row of something else
dl AS MATERIALIZED (
  SELECT l.id AS line_id, l.branch_id, l.line_total, l.vat_amount, l.quantity, l.item_id, l.plan_item_id, l.substitution_id, l.invoice_id,
         coalesce(p1.id, u.package_id) AS package_id, p1.id IS NOT NULL AS package_line, u.session_id AS diff_session, l.created_at
    FROM (SELECT x.* FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.substitution_id IS NOT NULL OFFSET 0) l
   CROSS JOIN LATERAL (SELECT x.package_id, x.session_id FROM public.package_substitutions x WHERE x.tenant_id = p_tenant AND x.id = l.substitution_id OFFSET 0) u
    LEFT JOIN LATERAL (SELECT x.id FROM public.packages x WHERE x.tenant_id = p_tenant AND x.invoice_line_id = l.id OFFSET 0) p1 ON true),
alloc AS NOT MATERIALIZED (SELECT a.* FROM public.payment_allocations a WHERE a.tenant_id = p_tenant AND NOT a.is_simulated),
ao AS MATERIALIZED (
  SELECT a.id, a.created_at, a.branch_id, a.amount, a.vat_portion, a.booking_deposit_id, l.id AS line_id, coalesce(p1.id, u.package_id) AS package_id, p1.id IS NOT NULL AS package_line
    FROM alloc a
    LEFT JOIN LATERAL (SELECT x.id, x.substitution_id FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = a.invoice_line_id OFFSET 0) l ON true
    LEFT JOIN LATERAL (SELECT x.id FROM public.packages x WHERE x.tenant_id = p_tenant AND x.invoice_line_id = l.id OFFSET 0) p1 ON true
    LEFT JOIN LATERAL (SELECT x.package_id FROM public.package_substitutions x WHERE x.tenant_id = p_tenant AND x.id = l.substitution_id OFFSET 0) u ON l.substitution_id IS NOT NULL),
ev AS (SELECT e.* FROM public.vat_events e WHERE e.tenant_id = p_tenant AND e.effective_at >= (SELECT at FROM cut)),
res AS (SELECT o.object_kind, o.object_id FROM public.vat_cutover_openings o WHERE o.tenant_id = p_tenant),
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
             (SELECT count(*) FROM public.invoices i2 JOIN public.treatment_executions e2 ON e2.tenant_id = i2.tenant_id AND coalesce(e2.bill_visit_id, e2.visit_id) = i2.visit_id
                JOIN public.plan_items t2 ON t2.tenant_id = e2.tenant_id AND t2.id = e2.plan_item_id
                JOIN public.balance_entries b2 ON b2.tenant_id = e2.tenant_id AND b2.source_id = e2.id AND (b2.kind = 'from_interrupted_treatment') IS TRUE -- IS TRUE: by its source, not every one
               WHERE i2.tenant_id = p_tenant AND i2.id = o.invoice_id AND b2.created_at < (SELECT at FROM cut)
                 AND (o.plan_item_id = coalesce(e2.unit_item_id, e2.plan_item_id) OR o.plan_item_id IS NULL AND e2.unit_item_id IS NULL AND o.item_id = coalesce(e2.unit_service_id, public.package_plan_service(e2.tenant_id, e2.plan_item_id)))) AS n_moves,
             EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.applied_line_id = o.line_id AND d.state = 'applied'
                       AND d.decided_at < (SELECT at FROM cut)) AS dp
        FROM public.treatment_executions e JOIN public.invoices i ON i.tenant_id = p_tenant AND i.visit_id = coalesce(e.bill_visit_id, e.visit_id) AND i.state = 'issued'
        JOIN LATERAL (SELECT l.id AS line_id, l.line_total, l.invoice_id, l.plan_item_id, l.item_id, l.created_at FROM public.invoice_lines l
                       WHERE l.tenant_id = p_tenant AND l.invoice_id = i.id AND l.substitution_id IS NULL
                         AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)) o ON true
       WHERE e.tenant_id = p_tenant AND e.id = b.source_id
         AND (o.plan_item_id = coalesce(e.unit_item_id, e.plan_item_id) OR o.plan_item_id IS NULL AND e.unit_item_id IS NULL AND o.item_id = coalesce(e.unit_service_id, public.package_plan_service(e.tenant_id, e.plan_item_id)))
       ORDER BY (o.plan_item_id IS NOT NULL) DESC, o.created_at, o.line_id LIMIT 1) x ON true
   WHERE b.tenant_id = p_tenant AND b.kind = 'from_interrupted_treatment'),
vatm AS (
  SELECT CASE WHEN a.booking_deposit_id IS NOT NULL THEN 'dp_vat' ELSE 'payment_vat' END AS term, a.created_at AS at, a.branch_id, a.vat_portion AS amount,
         'payment_allocation'::text AS sk, a.id AS sid,
         CASE WHEN a.booking_deposit_id IS NOT NULL THEN 'deposit' WHEN a.package_line THEN 'package' ELSE 'line' END AS ok,
         coalesce(a.booking_deposit_id, CASE WHEN a.package_line THEN a.package_id ELSE a.line_id END) AS oid, NULL::uuid AS src, NULL::uuid AS dbr
    FROM ao a WHERE a.vat_portion <> 0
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
    LEFT JOIN LATERAL (SELECT x.branch_id FROM public.package_substitutions x WHERE e.cause = 'package_sync_reversal' AND x.tenant_id = p_tenant AND x.package_id = e.object_id
                          AND x.state = 'approved' AND x.difference < 0 AND x.decided_at = e.effective_at OFFSET 0) u ON true
  UNION ALL
  SELECT 'cutover_residue', o.cutover_at, o.branch_id, o.amount, 'vat_cutover_opening', o.id, o.object_kind, o.object_id, NULL, NULL
    FROM public.vat_cutover_openings o WHERE o.tenant_id = p_tenant),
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
-- paid less refunded of each difference line up to its session; the VAT of those lines is summed once and looked up by its key
dvat AS MATERIALIZED (SELECT coalesce(jsonb_object_agg(x.oid, x.moves), '{}'::jsonb) AS by_line
           FROM (SELECT v.oid, jsonb_agg(jsonb_build_array(v.at, v.amount)) AS moves FROM vobj v WHERE v.ok = 'line' AND v.pkg IS NOT NULL GROUP BY v.oid) x),
dv AS (
  SELECT o.diff_session AS session_id, o.branch_id,
         sum(coalesce((SELECT sum(a.amount) FROM alloc a WHERE a.invoice_line_id = o.line_id AND a.created_at <= s.redeemed_at), 0)
             - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = o.line_id AND r.state = 'paid' AND r.paid_at <= s.redeemed_at), 0)
             - coalesce((SELECT sum((v.x ->> 1)::numeric) FROM jsonb_array_elements((SELECT d.by_line FROM dvat d) -> o.line_id::text) v(x) WHERE (v.x ->> 0)::timestamptz <= s.redeemed_at), 0)) AS amount
    FROM dl o CROSS JOIN LATERAL (SELECT x.redeemed_at, x.state FROM public.package_sessions x WHERE x.tenant_id = p_tenant AND x.id = o.diff_session OFFSET 0) s WHERE s.state = 'redeemed' GROUP BY o.diff_session, o.branch_id),
dvs AS MATERIALIZED (SELECT coalesce(jsonb_object_agg(d.session_id || ':' || d.branch_id, d.amount), '{}'::jsonb) AS of FROM dv d),
dc AS (
  SELECT p.id AS package_id, p.sold_branch_id, p.closed_at, o.branch_id,
         sum(l.moved_to_balance - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = l.id AND r.state = 'paid'), 0)) AS gross,
         -sum(coalesce((SELECT sum(e.delta) FROM public.vat_events e WHERE e.tenant_id = p_tenant AND e.object_kind = 'line' AND e.object_id = l.id
                           AND e.cause = 'package_close_line' AND e.source_id = p.id), 0)) AS vat
    FROM dl o JOIN pkl p ON p.id = o.package_id AND p.closed_at IS NOT NULL AND p.sold_branch_id <> o.branch_id
    JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = o.diff_session AND s.state = 'closed'
    JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = o.line_id GROUP BY p.id, p.sold_branch_id, p.closed_at, o.branch_id),
dcs AS MATERIALIZED (SELECT coalesce(jsonb_object_agg(x.package_id, x.gross), '{}'::jsonb) AS of FROM (SELECT c.package_id, sum(c.gross) AS gross FROM dc c GROUP BY c.package_id) x),
pkg_gross AS (
  SELECT a.package_id, 'settlement'::text AS term, a.created_at AS at, a.branch_id, a.branch_id AS day_branch, a.amount AS amount, 'payment_allocation'::text AS sk, a.id AS sid
    FROM ao a WHERE a.package_id IS NOT NULL
  UNION ALL
  SELECT s.package_id, 'redemption', s.redeemed_at, p.sold_branch_id, s.redeemed_branch_id,
         -(s.allocated_value + coalesce(((SELECT d.of FROM dvs d) ->> (s.id || ':' || p.sold_branch_id))::numeric, 0)), 'package_session', s.id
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
         + coalesce(((SELECT c.of FROM dcs c) ->> p.id::text)::numeric, 0),
         'package', p.id
    FROM pkl p WHERE p.closed_at IS NOT NULL
  UNION ALL
  SELECT c.package_id, 'close', c.closed_at, c.branch_id, c.sold_branch_id, -c.gross, 'package', c.package_id FROM dc c),
-- 0622: treatments given at another branch than the one whose bill paid them (an earlier visit): the money leaves the branch that holds it
away AS MATERIALIZED (SELECT e.id, e.branch_id AS work, w.branch_id AS paid_at, w.id AS bill_visit FROM (SELECT x.* FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.bill_visit_id IS NOT NULL OFFSET 0) e
          CROSS JOIN LATERAL (SELECT x.id, x.branch_id FROM public.visits x WHERE x.tenant_id = p_tenant AND x.id = e.bill_visit_id OFFSET 0) w WHERE w.branch_id <> e.branch_id),
perf AS MATERIALIZED (SELECT x.*, a.work, a.paid_at, a.id IS NOT NULL AS crossed FROM public.subledger_performance(p_tenant) x LEFT JOIN away a ON a.id = x.source_id WHERE g_pnd OR g_ib AND (SELECT count(*) FROM away) > 0),
pay AS MATERIALIZED (SELECT p.*, public.tax_local_date(p_tenant, p.paid_at, NULL) AS on_day FROM public.commission_payout_moves(p_tenant) p WHERE v_split AND (g_cash OR g_ib OR g_com OR g_debt)),
m (ledger, term, day, at, branch_id, dim, amount, source_kind, source_id, object_kind, object_id, incomplete) AS (
SELECT CASE WHEN y.method IN ('cash','transfer') THEN 'cash_bank' ELSE 'gateway_clearing' END, 'receipt',
       NULL::date, y.received_at, y.branch_id,
       CASE y.method WHEN 'cash' THEN 'cash' WHEN 'transfer' THEN 'bank' ELSE y.method END, y.amount, 'payment', y.id, NULL::text, NULL::uuid, false
  FROM public.payments y WHERE g_cash AND y.tenant_id = p_tenant AND NOT y.is_simulated AND y.method <> 'balance'
UNION ALL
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
SELECT CASE WHEN x.dim IN ('paylater','voucher') THEN 'gateway_clearing' ELSE 'cash_bank' END, 'refund', NULL, r.paid_at, r.branch_id,
       x.dim, x.amount, 'refund', r.id, NULL, NULL, false
  FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id
 -- P05: a split refund leaves in two parts
 CROSS JOIN LATERAL (SELECT CASE r.paid_method WHEN 'cash' THEN 'cash' WHEN 'paylater' THEN 'paylater' WHEN 'voucher' THEN 'voucher' ELSE 'bank' END AS dim, b.amount + CASE WHEN r.paid_method = 'split' THEN r.paid_cash ELSE 0 END AS amount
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
SELECT 'cash_bank', 'pay_sheet_paid', q.on_day, ps.paid_at, c.branch_id, CASE WHEN ps.paid_method = 'cash' THEN CASE WHEN q.on_day >= v_drawer THEN 'petty_cash' ELSE 'cash' END ELSE 'bank' END, -(c.seat + c.items - c.tax), 'pay_sheet', ps.id, NULL, NULL, false
  FROM public.pay_sheets ps CROSS JOIN LATERAL (SELECT public.tax_local_date(p_tenant, ps.paid_at, NULL) AS on_day) q CROSS JOIN LATERAL public.pay_cost_rows(p_tenant, ps.period_key) c
 WHERE g_cash AND ps.tenant_id = p_tenant AND ps.state = 'paid' AND c.seat + c.items - c.tax <> 0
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
UNION ALL
SELECT 'cash_bank', 'supplier_refund', x.received_on, x.recorded_at, x.branch_id, 'bank', x.amount, 'supplier_credit_refund', x.id, NULL, NULL, false
  FROM public.supplier_credit_refunds x WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'supplier_refund_reversed', NULL, x.reversed_at, x.branch_id, 'bank', -x.amount, 'supplier_credit_refund', x.id, NULL, NULL, false
  FROM public.supplier_credit_refunds x WHERE g_cash AND x.tenant_id = p_tenant AND x.reversed_at IS NOT NULL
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
UNION ALL
SELECT 'gateway_clearing', 'gateway_settlement', g.settled_on, g.recorded_at, g.branch_id, g.method, -g.gross, 'gateway_settlement', g.id, NULL, NULL, false
  FROM public.gateway_settlements g WHERE g_cash AND g.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'gateway_settlement', g.settled_on, g.recorded_at, g.branch_id, 'bank', g.received, 'gateway_settlement', g.id, NULL, NULL, false
  FROM public.gateway_settlements g WHERE g_cash AND g.tenant_id = p_tenant
UNION ALL
SELECT z.ledger, 'gateway_settlement_reversed', g.settled_on, x.reversed_at, g.branch_id, z.dim, z.amount, 'gateway_settlement_reversal', x.id, NULL, NULL, false
  FROM public.gateway_settlement_reversals x JOIN public.gateway_settlements g ON g.tenant_id = x.tenant_id AND g.id = x.settlement_id
 CROSS JOIN LATERAL (VALUES ('gateway_clearing', g.method, g.gross), ('cash_bank', 'bank', -g.received)) z(ledger, dim, amount) WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'paid_not_delivered', 'settlement', NULL, a.created_at, a.branch_id, NULL, a.amount, 'payment_allocation', a.id, 'line', a.line_id, false
  FROM ao a WHERE g_pnd AND a.line_id IS NOT NULL AND a.package_id IS NULL
UNION ALL
SELECT 'paid_not_delivered', 'dp_applied', NULL, d.decided_at, d.branch_id, NULL, d.amount, 'booking_deposit', d.id, 'line', d.applied_line_id, false
  FROM public.booking_deposits d WHERE g_pnd AND d.tenant_id = p_tenant AND d.state = 'applied'
UNION ALL
SELECT 'paid_not_delivered', 'receivable_convert', NULL, rv.created_at, rv.branch_id, NULL, rl.amount, 'receivable', rv.id, 'line', rl.invoice_line_id, false
  FROM public.receivables rv JOIN public.receivable_lines rl ON rl.tenant_id = rv.tenant_id AND rl.receivable_id = rv.id WHERE g_pnd AND rv.tenant_id = p_tenant
UNION ALL
SELECT 'paid_not_delivered', 'performance', CASE WHEN x.crossed THEN public.tax_local_date(p_tenant, x.at, x.work) END, x.at, coalesce(x.paid_at, x.branch_id), NULL, x.amount, x.source_kind, x.source_id, 'line', x.line_id, false
  FROM perf x WHERE g_pnd
UNION ALL
SELECT 'paid_not_delivered', 'refund', NULL, r.paid_at, r.branch_id, NULL, -r.amount, 'refund', r.id, 'line', r.invoice_line_id, false
  FROM public.refunds r JOIN own o ON o.line_id = r.invoice_line_id
 WHERE g_pnd AND r.tenant_id = p_tenant AND r.state = 'paid' AND NOT r.delivered AND o.package_id IS NULL
UNION ALL
SELECT 'paid_not_delivered', 'interrupted', NULL, x.created_at, x.branch_id, NULL, -x.amount, 'balance_entry', x.entry_id, 'line', x.line_id, false
  FROM intr x WHERE g_pnd
UNION ALL
SELECT v.liab, 'vat_' || v.term, CASE WHEN coalesce(v.dbr, v.branch_id) <> v.lbr THEN public.tax_local_date(p_tenant, v.at, coalesce(v.dbr, v.branch_id)) END,
       v.at, v.lbr, NULL, -v.amount, v.sk, v.sid,
       CASE WHEN v.liab = 'package_liability' THEN 'package' ELSE v.ok END, CASE WHEN v.liab = 'package_liability' THEN v.pkg ELSE v.oid END, v.inc
  FROM vobj v WHERE (g_pnd OR g_pkg) AND v.liab IS NOT NULL
UNION ALL
SELECT 'receivables', 'created', NULL, rv.created_at, rv.branch_id, NULL, rv.amount, 'receivable', rv.id, 'receivable', rv.id, false
  FROM public.receivables rv WHERE g_rcv AND rv.tenant_id = p_tenant
UNION ALL
SELECT 'receivables', 'collected', NULL, c.received_at, c.branch_id, NULL, -c.amount, 'receivable_collection', c.id, 'receivable', c.receivable_id, false
  FROM public.receivable_collections c WHERE g_rcv AND c.tenant_id = p_tenant
UNION ALL
SELECT 'receivables', 'written_off', NULL, w.created_at, w.branch_id, NULL, -w.amount, 'write_off', w.id, 'receivable', w.receivable_id, false
  FROM public.write_offs w WHERE g_rcv AND w.tenant_id = p_tenant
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

UNION ALL
SELECT 'package_liability', x.term, CASE WHEN x.day_branch <> x.branch_id THEN public.tax_local_date(p_tenant, x.at, x.day_branch) END, x.at, x.branch_id, NULL, x.amount, x.sk, x.sid, 'package', p.id, false
  FROM pkg_gross x JOIN pkl p ON p.id = x.package_id WHERE g_pkg
UNION ALL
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
          FROM public.refunds r JOIN LATERAL (SELECT * FROM own w WHERE w.line_id = r.invoice_line_id OFFSET 0) o ON o.diff_session IS NOT NULL JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = o.diff_session
         WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND r.delivered) x
 CROSS JOIN LATERAL (VALUES (x.f, 1), (x.t, -1)) z(br, sign)
 WHERE g_ib AND x.f <> x.t
UNION ALL -- 0622: a treatment of an earlier visit's bill, given at another branch, and what was given back of it afterwards
SELECT 'inter_branch', x.term, CASE WHEN x.day_branch <> z.br THEN public.tax_local_date(p_tenant, x.at, x.day_branch) END, x.at, z.br, NULL, z.sign * x.amount, x.sk, x.sid, 'line', x.line_id, false
  FROM (SELECT 'performance'::text AS term, p.paid_at AS f, p.work AS t, p.work AS day_branch, p.at, -p.amount AS amount, p.source_kind AS sk, p.source_id AS sid, p.line_id FROM perf p WHERE p.crossed
        UNION ALL
        SELECT 'refund', w.br, r.branch_id, r.branch_id, r.paid_at, w.amount, 'refund', r.id, r.invoice_line_id
          FROM (SELECT DISTINCT y.id AS line_id FROM perf p CROSS JOIN LATERAL unnest(public.line_group(p_tenant, p.line_id)) y(id) WHERE p.crossed) c JOIN public.refunds r ON r.tenant_id = p_tenant AND r.invoice_line_id = c.line_id AND r.state = 'paid' AND r.delivered
         CROSS JOIN LATERAL (SELECT b.branch_id AS br, sum(b.amount)::bigint AS amount FROM public.refund_worked_branches(p_tenant, r.id) b GROUP BY 1) w) x
 CROSS JOIN LATERAL (VALUES (x.f, 1), (x.t, -1)) z(br, sign)
 WHERE g_ib AND x.f <> x.t
UNION ALL
SELECT 'inter_branch', 'balance_used', NULL, f.created_at, z.br, NULL, z.sign * f.amt, 'balance_entry', f.debit_id, 'balance_account', f.account_id, false
  FROM fifo f JOIN public.balance_entries e ON e.tenant_id = p_tenant AND e.id = f.debit_id
 CROSS JOIN LATERAL (VALUES (f.origin_branch, 1), (e.branch_id, -1)) z(br, sign)
 WHERE g_ib AND f.kind IN ('use','cash_refund','to_package_restore','dp_correction_undo') AND f.amt > 0 AND f.origin_branch <> e.branch_id
   AND public.tax_local_date(p_tenant, f.created_at, e.branch_id) >= public.ledger_rule_since('balance_branches')
UNION ALL
SELECT 'inter_branch', 'commission_paid', p.on_day, p.paid_at, p.branch_id, NULL, sum(p.between_branches)::bigint, 'payout_batch', p.batch_id, NULL, NULL, false
  FROM pay p WHERE g_ib GROUP BY p.batch_id, p.on_day, p.paid_at, p.branch_id HAVING sum(p.between_branches) <> 0
UNION ALL
SELECT 'booking_dp', 'received', NULL, d.received_at, d.branch_id, NULL, d.vat_base, 'booking_deposit', d.id, 'deposit', d.id, false
  FROM public.booking_deposits d WHERE g_dp AND d.tenant_id = p_tenant
UNION ALL
SELECT 'booking_dp', CASE d.state WHEN 'moved_to_balance' THEN 'moved' ELSE d.state END, NULL, d.decided_at,
       d.branch_id, NULL, -d.vat_base, 'booking_deposit', d.id, 'deposit', d.id, false
  FROM public.booking_deposits d WHERE g_dp AND d.tenant_id = p_tenant AND d.state <> 'held'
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

UNION ALL
SELECT 'vat', v.term, CASE WHEN v.dbr <> v.branch_id THEN public.tax_local_date(p_tenant, v.at, v.dbr) END, v.at, v.branch_id, NULL, v.amount, v.sk, v.sid, v.ok, v.oid, v.inc FROM vobj v WHERE g_vat
UNION ALL
SELECT 'vat', 'input_credited', c.effective_on, c.recorded_at, NULL, c.tax_period, -c.amount, 'vat_input_credit', c.id, NULL, NULL, false
  FROM public.vat_input_credits c WHERE g_vat AND c.tenant_id = p_tenant
UNION ALL
SELECT 'vat', 'paid', p.paid_on, p.recorded_at, NULL, p.tax_period, -p.amount, 'vat_payment', p.id, NULL, NULL, false
  FROM public.vat_payments p WHERE g_vat AND p.tenant_id = p_tenant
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
SELECT m.ledger, m.term::text, coalesce(m.day, (m.at AT TIME ZONE coalesce(b.timezone, z.tz))::date), m.at, m.branch_id, m.dim, m.amount::bigint, m.source_kind, m.source_id,
       m.object_kind, m.object_id, m.incomplete
  FROM m LEFT JOIN public.branches b ON b.tenant_id = p_tenant AND b.id = m.branch_id
 CROSS JOIN (SELECT coalesce((SELECT f.timezone FROM public.branches f WHERE f.tenant_id = p_tenant ORDER BY f.created_at, f.id LIMIT 1), 'Asia/Jakarta') AS tz) z
 WHERE m.amount <> 0 AND (p_ledgers IS NULL OR m.ledger = ANY (p_ledgers));
END
$function$;
--> statement-breakpoint
-- A stop of one treatment named the refund of every other line of that bill an interruption in the commission history (the amounts were right).
CREATE OR REPLACE FUNCTION public.commission_line_moved_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_cause text;
  v_new boolean := public.commission_line_earns(NEW.tenant_id, NEW.id);
BEGIN
  IF NEW.moved_to_balance > OLD.moved_to_balance OR v_new AND NEW.cancelled_amount <> OLD.cancelled_amount THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
    -- 0255: a package being closed cancels its unpaid rest first; its commission is read once, when the package itself is closed
    IF v_new AND EXISTS (SELECT 1 FROM public.packages p JOIN public.package_sessions s ON s.tenant_id = p.tenant_id AND s.package_id = p.id AND s.state = 'closed'
                          WHERE p.tenant_id = NEW.tenant_id AND p.invoice_line_id = NEW.id AND p.state = 'active') THEN
      RETURN NULL;
    END IF;
    -- the cause (review r1 P3-1): interrupted_to_balance updates the line before it posts the from_interrupted_treatment entry, so an
    -- unmoved medical/clinic stop of a treatment of this line marks the move as interrupted; a refund (any other move) stays 'refund' 
    v_cause := CASE WHEN NEW.substitution_id IS NULL AND EXISTS (
                      SELECT 1 FROM public.invoices i JOIN public.treatment_executions e ON e.tenant_id = i.tenant_id AND coalesce(e.bill_visit_id, e.visit_id) = i.visit_id
                       WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id AND e.state = 'finished' AND e.outcome IN ('medical_stop','clinic_stop')
                         AND public.execution_billed_by(e, NEW)
                         AND NOT public.package_execution_covered(e.tenant_id, e.id)
                         AND NOT EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = e.tenant_id AND b.source_kind = 'treatment_execution' AND b.source_id = e.id)
                         AND NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = NEW.tenant_id AND r.invoice_line_id = NEW.id AND r.state IN ('requested','approved')))
                    THEN 'interrupted' ELSE 'refund' END;
    PERFORM public.commission_line_moved(NEW.tenant_id, NEW.id, NEW.moved_to_balance - NEW.vat_reversed_amount, v_cause, 'invoice_line',
                                         public.uuid_generate_v7());
    IF NOT v_new THEN
      PERFORM public.commission_line_performers_reverse(NEW.tenant_id, NEW.id, v_cause, 'invoice_line', NEW.id);
    END IF;
  END IF;
  RETURN NULL;
END
$function$;
--> statement-breakpoint
-- Treatments of a period that no bill paid, for the reconciliation page: as treatment_without_bill answered per treatment. In a function of its own, because
-- recon_report forces a new plan for every query below it (plan_cache_mode), also for the small functions asked once per treatment: 3 s instead of 0.6 s on 42,000.
CREATE FUNCTION public.treatments_unbilled(p_tenant uuid, p_from date, p_to date) RETURNS TABLE(branch_id uuid, day date)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp SET jit = off SET plan_cache_mode = auto AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT e.branch_id, e.day FROM (
    SELECT x.id, x.tenant_id, x.visit_id, x.plan_item_id, x.branch_id, public.tax_local_date(x.tenant_id, x.finished_at, x.branch_id) AS day
      FROM public.treatment_executions x -- the line first: most stop there
     WHERE x.tenant_id = p_tenant AND x.state = 'finished' AND x.counted
       AND x.finished_at >= (p_from - 1)::timestamp AT TIME ZONE 'UTC' AND x.finished_at < (p_to + 2)::timestamp AT TIME ZONE 'UTC'
       AND public.commission_execution_line(x.tenant_id, x.id) IS NULL OFFSET 0) e
   WHERE e.day BETWEEN p_from AND p_to
     -- on a package session, linked care (P06), or an addition that waits for its own bill: each has its own place
     AND NOT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = p_tenant AND s.reserved_execution_id = e.id)
     AND NOT EXISTS (SELECT 1 FROM (SELECT unnest(s.returned_execution_ids) AS id FROM public.package_sessions s WHERE s.tenant_id = p_tenant AND cardinality(s.returned_execution_ids) > 0) r WHERE r.id = e.id)
     AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = e.visit_id AND f.plan_item_id = e.plan_item_id AND f.withdrawn_at IS NULL)
     AND NOT public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id);
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatments_unbilled(uuid, date, date) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.recon_report(p_from date, p_to date, p_branch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  a record := public.ledger_reader(ARRAY['owner','finance','auditor']);
  t uuid := a.tenant_id;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  IF p_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = t AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch' USING ERRCODE = 'P0002';
  END IF;
  v_lo := (p_from - 1)::timestamp AT TIME ZONE 'UTC';  -- 0186's coarse instants; the exact local day decides below
  v_hi := (p_to + 2)::timestamp AT TIME ZONE 'UTC';
  RETURN (
    WITH
    br AS (SELECT b.id, b.name FROM public.branches b WHERE b.tenant_id = t AND (p_branch IS NULL OR b.id = p_branch)),
    -- the payments of the window; their operational reference is the receipt number
    pay AS (SELECT y.id, y.branch_id, y.method, y.amount, y.is_simulated, public.tax_local_date(t, y.received_at, y.branch_id) AS day, r.number AS label
              FROM public.payments y JOIN public.receipts r ON r.tenant_id = y.tenant_id AND r.id = y.receipt_id
             WHERE y.tenant_id = t AND y.received_at >= v_lo AND y.received_at < v_hi),
    facts AS (
      -- K1 (dashboard_kpi k1 rows): payments received, not simulated, not balance usage; − cash refunds; − refunded booking DPs
      SELECT 'k1'::text AS metric, 'payment'::text AS kind, p.id, p.label, p.day, p.branch_id, p.amount
        FROM pay p WHERE NOT p.is_simulated AND p.method <> 'balance'
      UNION ALL
      SELECT 'k1', 'refund', r.id, r.id::text, public.tax_local_date(t, r.paid_at, r.branch_id), r.branch_id, b.amount
        FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id
       WHERE r.tenant_id = t AND r.state = 'paid' AND r.paid_at >= v_lo AND r.paid_at < v_hi
      UNION ALL
      SELECT 'k1', 'booking_deposit', d.id, d.id::text, public.tax_local_date(t, d.decided_at, d.branch_id), d.branch_id, -d.amount
        FROM public.booking_deposits d WHERE d.tenant_id = t AND d.state = 'refunded' AND d.decided_at >= v_lo AND d.decided_at < v_hi
      UNION ALL
      -- K2 (dashboard_kpi k2 rows): delivered net value at performance + redeemed package sessions (executing branch)
      SELECT 'k2', f.source_kind, f.source_id, f.source_id::text, f.day, f.branch_id, f.amount FROM public.kpi_k2_facts(t, p_from, p_to) f
      UNION ALL
      -- receivables: created (+), collected (−, its payment), written off (−)
      SELECT 'receivables', 'receivable', rv.id, rv.id::text, public.tax_local_date(t, rv.created_at, rv.branch_id), rv.branch_id, rv.amount
        FROM public.receivables rv WHERE rv.tenant_id = t AND NOT rv.is_opening AND rv.created_at >= v_lo AND rv.created_at < v_hi
      UNION ALL
      SELECT 'receivables', 'payment', p.id, p.label, p.day, p.branch_id, -al.amount
        FROM public.payment_allocations al JOIN pay p ON p.id = al.payment_id
       WHERE al.tenant_id = t AND al.receivable_id IS NOT NULL AND NOT al.is_simulated
      UNION ALL
      SELECT 'receivables', 'write_off', w.id, w.id::text, public.tax_local_date(t, w.created_at, w.branch_id), w.branch_id, -w.amount
        FROM public.write_offs w WHERE w.tenant_id = t AND w.created_at >= v_lo AND w.created_at < v_hi),
    -- each journal line of the tenant with its account and the source document; a reversal (ledger_mirror) keeps the document of the
    -- entry it reverses, so a voided fact nets on its own reference instead of appearing as two unrelated orphans
    jl AS (
      SELECT e.id AS entry_id, coalesce(o.source_kind, e.source_kind) AS source_kind, coalesce(o.source_id, e.source_id) AS source_id,
             e.business_date, e.period, e.original_period, l.branch_id, c.key AS account, l.debit, l.credit
        FROM public.journal_entries e JOIN public.journal_lines l ON l.tenant_id = e.tenant_id AND l.entry_id = e.id
        JOIN public.ledger_accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id
        LEFT JOIN public.journal_entries o ON o.tenant_id = e.tenant_id AND o.id = e.reverses_entry_id
       WHERE e.tenant_id = t AND e.business_date BETWEEN p_from AND p_to),
    -- the operational document behind a ledger source
    src AS (
      SELECT j.*,
             CASE WHEN j.source_kind = 'payment_allocation' THEN (SELECT al.payment_id FROM public.payment_allocations al WHERE al.tenant_id = t AND al.id = j.source_id)
                  WHEN j.source_kind = 'balance_entry' THEN (SELECT al.payment_id FROM public.balance_entries b JOIN public.payment_allocations al
                                                                ON al.tenant_id = b.tenant_id AND al.top_up_id = b.source_id
                                                             WHERE b.tenant_id = t AND b.id = j.source_id AND b.kind = 'top_up')
                  WHEN j.source_kind = 'booking_deposit' THEN (SELECT al.payment_id FROM public.payment_allocations al
                                                               WHERE al.tenant_id = t AND al.booking_deposit_id = j.source_id)
             END AS payment_id
        FROM jl j),
    posts AS (
      -- K1 on the tender accounts (debit − credit): a received DP / top-up / allocation is its payment; a refunded DP is the deposit
      SELECT 'k1'::text AS metric,
             CASE WHEN s.source_kind = 'booking_deposit' AND s.credit > 0 THEN 'booking_deposit' WHEN s.payment_id IS NOT NULL THEN 'payment' ELSE s.source_kind END AS kind,
             CASE WHEN s.source_kind = 'booking_deposit' AND s.credit > 0 THEN s.source_id ELSE coalesce(s.payment_id, s.source_id) END AS id,
             s.entry_id, s.business_date, s.period, s.original_period, s.branch_id, s.debit - s.credit AS amount
        FROM src s WHERE s.account IN ('cash_shift','bank','gateway_clearing','petty_cash')
         -- patient money only (the K1 sources); expenses, supplier payments, commission payouts and gateway settlements move tender
         -- accounts too but are not K1 facts, so they are out of this reconciliation rather than false orphans
         AND s.source_kind IN ('payment_allocation','balance_entry','booking_deposit','refund')
      UNION ALL
      -- a consultation fee posts on its invoice line (ConsultationFeeCharged); the operational fact is the fee
      SELECT 'k2', CASE WHEN s.source_kind = 'invoice_line' THEN 'consultation_fee' ELSE s.source_kind END,
             CASE WHEN s.source_kind = 'invoice_line' THEN coalesce((SELECT f.id FROM public.consultation_fees f WHERE f.tenant_id = t AND f.fee_line_id = s.source_id), s.source_id)
                  ELSE s.source_id END,
             s.entry_id, s.business_date, s.period, s.original_period, s.branch_id, s.credit - s.debit
        FROM src s WHERE s.account IN ('revenue_treatment','revenue_product','revenue_consultation')
         -- the K2 sources (performance, redemption, hand-over, consultation fee); revenue from balance moves (a delivered refund) is not a K2 fact
         AND s.source_kind IN ('treatment_execution','package_session','dispensing','invoice_line')
      UNION ALL
      SELECT 'receivables', CASE WHEN s.payment_id IS NOT NULL THEN 'payment' ELSE s.source_kind END, coalesce(s.payment_id, s.source_id),
             s.entry_id, s.business_date, s.period, s.original_period, s.branch_id, s.debit - s.credit
        FROM src s WHERE s.account = 'patient_receivable' AND s.source_kind IN ('receivable','payment_allocation','write_off')),
    -- one posting per (metric, document, entry, day, branch): a multi-allocation receipt is aggregated per payment before matching
    postg AS (SELECT p.metric, p.kind, p.id, p.entry_id, p.business_date, p.period, p.original_period, p.branch_id, sum(p.amount)::bigint AS amount
                FROM posts p GROUP BY 1, 2, 3, 4, 5, 6, 7, 8 HAVING sum(p.amount) <> 0),
    -- open ledger.posting receipts, mapped to the same document reference
    pend AS (
      SELECT er.event_id, ev.type AS event,
             CASE ev.type WHEN 'PaymentAllocated' THEN 'payment' WHEN 'ReceivableCollected' THEN 'payment' WHEN 'BalanceToppedUp' THEN 'payment'
                          WHEN 'BookingDepositReceived' THEN 'payment' WHEN 'BookingDepositRefunded' THEN 'booking_deposit' WHEN 'RefundPaid' THEN 'refund'
                          WHEN 'TreatmentFinished' THEN 'treatment_execution' WHEN 'SessionRedeemed' THEN 'package_session' WHEN 'ProductHandedOver' THEN 'dispensing' WHEN 'MedicationDispensed' THEN 'dispensing'
                          WHEN 'ConsultationFeeCharged' THEN 'consultation_fee' WHEN 'ReceivableCreated' THEN 'receivable' WHEN 'ReceivableWrittenOff' THEN 'write_off' END AS kind,
             CASE ev.type WHEN 'PaymentAllocated' THEN (ev.payload ->> 'payment_id')::uuid WHEN 'ReceivableCollected' THEN (ev.payload ->> 'payment_id')::uuid
                          WHEN 'BalanceToppedUp' THEN (SELECT al.payment_id FROM public.balance_entries b JOIN public.payment_allocations al
                                                         ON al.tenant_id = b.tenant_id AND al.top_up_id = b.source_id
                                                      WHERE b.tenant_id = t AND b.id = (ev.payload ->> 'entry_id')::uuid)
                          WHEN 'BookingDepositReceived' THEN (SELECT al.payment_id FROM public.payment_allocations al
                                                              WHERE al.tenant_id = t AND al.booking_deposit_id = (ev.payload ->> 'deposit_id')::uuid)
                          WHEN 'BookingDepositRefunded' THEN (ev.payload ->> 'deposit_id')::uuid WHEN 'RefundPaid' THEN (ev.payload ->> 'refund_id')::uuid
                          WHEN 'TreatmentFinished' THEN (ev.payload ->> 'execution_id')::uuid WHEN 'SessionRedeemed' THEN (ev.payload ->> 'session_id')::uuid
                          WHEN 'ProductHandedOver' THEN (ev.payload ->> 'dispensing_id')::uuid WHEN 'MedicationDispensed' THEN (ev.payload ->> 'dispensing_id')::uuid WHEN 'ReceivableCreated' THEN (ev.payload ->> 'receivable_id')::uuid
                          WHEN 'ReceivableWrittenOff' THEN (ev.payload ->> 'write_off_id')::uuid
                          WHEN 'ConsultationFeeCharged' THEN (SELECT f.id FROM public.consultation_fees f
                                                              WHERE f.tenant_id = t AND f.fee_line_id = (ev.payload ->> 'invoice_line_id')::uuid) END AS id
        FROM public.event_receipts er JOIN public.domain_events ev ON ev.tenant_id = er.tenant_id AND ev.id = er.event_id
       WHERE er.tenant_id = t AND er.consumer = 'ledger.posting' AND er.done_at IS NULL)
    -- the label of a reference: a payment's receipt number (of any day); any other document its id
    SELECT jsonb_build_object(
      'from', p_from, 'to', p_to, 'branch_id', p_branch, 'as_of', clock_timestamp(),
      'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id) FROM br b), '[]'::jsonb),
      'facts', coalesce((SELECT jsonb_agg(jsonb_build_object('metric', f.metric, 'ref', jsonb_build_object('kind', f.kind, 'id', f.id, 'label', f.label),
                                                           'day', f.day, 'branch_id', f.branch_id, 'amount', f.amount) ORDER BY f.day, f.metric, f.kind, f.id)
                           FROM facts f WHERE f.day BETWEEN p_from AND p_to AND f.amount <> 0 AND f.branch_id IN (SELECT b.id FROM br b)), '[]'::jsonb),
      'postings', coalesce((SELECT jsonb_agg(jsonb_build_object('metric', p.metric,
                                                              'ref', jsonb_build_object('kind', p.kind, 'id', p.id, 'label', coalesce((SELECT n.number FROM public.payments y JOIN public.receipts n ON n.tenant_id = y.tenant_id AND n.id = y.receipt_id WHERE y.tenant_id = t AND y.id = p.id), p.id::text)),
                                                              'entry_id', p.entry_id, 'business_day', p.business_date, 'period', p.period,
                                                              'original_period', p.original_period, 'branch_id', p.branch_id, 'amount', p.amount)
                                             ORDER BY p.business_date, p.metric, p.kind, p.id, p.entry_id)
                              FROM postg p WHERE p.branch_id IN (SELECT b.id FROM br b)), '[]'::jsonb),
      'pending', coalesce((SELECT jsonb_agg(jsonb_build_object('event_id', x.event_id, 'event', x.event,
                                                             'ref', jsonb_build_object('kind', x.kind, 'id', x.id, 'label', coalesce((SELECT n.number FROM public.payments y JOIN public.receipts n ON n.tenant_id = y.tenant_id AND n.id = y.receipt_id WHERE y.tenant_id = t AND y.id = x.id), x.id::text)))
                                            ORDER BY x.event_id)
                             FROM pend x WHERE x.kind IS NOT NULL AND x.id IS NOT NULL), '[]'::jsonb),
      -- inter-branch clearing: the legs of the selected branches only (no other branch's amount is exposed) ...
      'clearing', coalesce((SELECT jsonb_agg(jsonb_build_object('day', c.business_date, 'branch_id', c.branch_id, 'amount', c.amount) ORDER BY c.business_date, c.branch_id)
                              FROM (SELECT j.business_date, j.branch_id, sum(j.debit - j.credit)::bigint AS amount FROM jl j
                                     WHERE j.account = 'inter_branch_clearing' GROUP BY 1, 2) c
                             WHERE c.branch_id IN (SELECT b.id FROM br b)), '[]'::jsonb),
      -- ... and the tenant-wide net per day, which is what must be zero (R3 7adf39f6 F1). Only for a day the selected branches have a leg
      -- on, or a day that does not net to zero (a tenant-wide difference): a balanced day of other branches adds nothing to show.
      'clearing_net', coalesce((SELECT jsonb_agg(jsonb_build_object('day', n.business_date, 'amount', n.amount) ORDER BY n.business_date)
                                  FROM (SELECT j.business_date, sum(j.debit - j.credit)::bigint AS amount,
                                               bool_or(j.branch_id IN (SELECT b.id FROM br b)) AS shown
                                          FROM jl j WHERE j.account = 'inter_branch_clearing' GROUP BY 1) n
                                 WHERE n.shown OR n.amount <> 0), '[]'::jsonb),
      -- G-Q4 U1–U4 exception counts per branch (the 0124 hand-over rule; never valued on either side)
      'handover', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', h.branch_id, 'fractional', h.fractional, 'unlinked', h.unlinked) ORDER BY h.branch_id)
                              FROM (SELECT d.branch_id, count(*) FILTER (WHERE si.quantity <> trunc(si.quantity)) AS fractional,
                                           count(*) FILTER (WHERE si.quantity = trunc(si.quantity)) AS unlinked
                                      FROM public.dispensings d JOIN public.selection_items si ON si.tenant_id = d.tenant_id AND si.id = d.selection_item_id
                                     WHERE d.tenant_id = t AND d.state = 'handed' AND d.handed_at >= v_lo AND d.handed_at < v_hi AND d.branch_id IN (SELECT b.id FROM br b)
                                       AND public.tax_local_date(d.tenant_id, d.handed_at, d.branch_id) BETWEEN p_from AND p_to
                                       AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                                        WHERE l.tenant_id = d.tenant_id AND l.selection_item_id = d.selection_item_id AND i.state = 'issued')
                                       AND NOT EXISTS (SELECT 1 FROM public.handover_settlements s WHERE s.tenant_id = d.tenant_id AND s.dispensing_id = d.id AND s.state = 'posted')
                                       AND public.handover_open(d.tenant_id, d.id) -- 0270: as ledger_handover_exceptions since 0256
                                     GROUP BY d.branch_id) h), '[]'::jsonb),
      -- 0622: treatments given in the period that no bill paid (a treatment of an earlier visit's bill that could not be told, or never billed): a count and their days, no value
      'unbilled', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', u.branch_id, 'treatments', u.n, 'days', u.days) ORDER BY u.branch_id)
                              FROM (SELECT e.branch_id, count(*) AS n, jsonb_agg(DISTINCT e.day) AS days FROM public.treatments_unbilled(t, p_from, p_to) e
                                     WHERE e.branch_id IN (SELECT b.id FROM br b) GROUP BY e.branch_id
                                   ) u), '[]'::jsonb),
      'unavailable', '[]'::jsonb));
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.refund_worked_branches(uuid, uuid) FROM PUBLIC;
