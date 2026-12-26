-- 0639_k2_as_the_books: what the clinic counts as finished work (K2) and what the journal books as revenue are the same work on the same day.
-- 1. A dearer swap: the paid difference is earned with the session it belongs to. The journal booked it (ledger_rule_treatment_finished), K2 did not.
-- 2. A consultation fee is earned when it is charged (11: "Performance: consultation charged"; ConsultationFeeCharged books it then). K2 waited for
--    the close of the visit, so an open visit showed a difference and a close on another day moved the amount to that day.
-- 3. A product billed by hand, without its link, and handed over: K2 counted it, and no entry ever came, not even after finance named the bill line
--    on Produk Belum Ditagih (0256 books the cost only). Now that line brings the sale. Nothing is inferred by the journal (DEC-119): a person names the
--    line. Settled as never billed, free, lost or a part of a unit without a line, it is no sale and K2 leaves it out.
--    A line is one sale: never more units than it billed, never for two hand-overs.
-- 4. A treatment or product bill voided after the work, on a later day: the journal keeps the entry of the day of the work and mirrors it on the day of the
--    void; K2 forgot the bill, so both days showed a difference. K2 now has both days. Billed again, the new line stands on the day of the work, in both.
-- 5. "Which bill line did this work earn at a moment" is asked in one place: treatment_sale_line and dispensing_sale_line. The journal asks it when the work is
--    booked and when a bill is voided, K2 for the days of a voided bill. A bill voided takes back only what it had: not a treatment that another bill holds.
-- The line one treatment earns, among the bills in force at p_at: its own line, then a line of the same service.
CREATE FUNCTION public.treatment_sale_line(e public.treatment_executions, p_at timestamp with time zone DEFAULT 'infinity') RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT l.id FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
   WHERE i.tenant_id = e.tenant_id AND i.visit_id = coalesce(e.bill_visit_id, e.visit_id) AND NOT i.consultation AND l.substitution_id IS NULL
     AND (i.state = 'issued' OR i.state = 'void' AND i.voided_at >= p_at) AND i.issued_at <= p_at
     AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)
     AND (l.plan_item_id = coalesce(e.unit_item_id, e.plan_item_id) OR l.plan_item_id IS NULL AND e.unit_item_id IS NULL AND l.item_id = coalesce(e.unit_service_id, public.package_plan_service(e.tenant_id, e.plan_item_id))
                                              AND NOT public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id))
   ORDER BY (l.plan_item_id IS NOT NULL) DESC, l.created_at, l.id LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_sale_line(public.treatment_executions, timestamp with time zone) FROM PUBLIC;--> statement-breakpoint
-- The line one hand-over earns, among the bills of its own visit in force at p_at: the one finance named, then the first that names the product itself, as K2 reads them. A line given
-- back in full steps aside for a new bill. A line finance named on another bill of the patient (another visit, or none) is no sale of this visit: the settlement books its cost only.
CREATE FUNCTION public.dispensing_sale_line(d public.dispensings, p_at timestamp with time zone DEFAULT 'infinity') RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH n AS (SELECT l.id, l.created_at, EXISTS (SELECT 1 FROM public.handover_settlements s WHERE s.tenant_id = d.tenant_id AND s.dispensing_id = d.id
                                                                               AND s.invoice_line_id = l.id AND s.state = 'posted') AS named, public.line_undone(l) AS undone
               FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
              WHERE l.tenant_id = d.tenant_id AND i.visit_id = d.visit_id AND (i.state = 'issued' OR i.state = 'void' AND i.voided_at >= p_at) AND i.issued_at <= p_at
                AND (l.dispensing_id = d.id OR l.selection_item_id = d.selection_item_id
                     OR l.id IN (SELECT s.invoice_line_id FROM public.handover_settlements s WHERE s.tenant_id = d.tenant_id AND s.dispensing_id = d.id AND s.state = 'posted')))
  SELECT n.id FROM n WHERE n.named OR NOT n.undone ORDER BY n.undone, n.named DESC, n.created_at, n.id LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_sale_line(public.dispensings, timestamp with time zone) FROM PUBLIC;--> statement-breakpoint
-- Work given on a bill that was voided on a later day: what it earned on its own day, and the same taken back on the day of the void, as ledger_rule_reversal
-- books them (the same line, the same value). On one day the two leave nothing and are not told. Read from the bills, never from the journal, so a lost
-- mirror stays a difference.
CREATE FUNCTION public.performance_voided(p_tenant uuid, p_from timestamp with time zone, p_to timestamp with time zone)
RETURNS TABLE (branch_id uuid, day date, amount bigint, source_kind text, source_id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp SET jit = off AS $$
  WITH v AS MATERIALIZED (
    SELECT x.id, x.visit_id, x.voided_at, public.tax_local_date(p_tenant, x.voided_at, x.branch_id) AS day
      FROM public.branches b CROSS JOIN LATERAL (SELECT i.* FROM public.invoices i WHERE i.tenant_id = b.tenant_id AND i.branch_id = b.id AND i.state = 'void' OFFSET 0) x
     WHERE b.tenant_id = p_tenant AND x.voided_at >= p_from AND x.visit_id IS NOT NULL AND x.issued_at IS NOT NULL AND NOT x.consultation),
  g AS (
    SELECT e.branch_id, public.tax_local_date(p_tenant, e.finished_at, e.branch_id) AS day, v.day AS void_day, 'treatment_execution' AS source_kind, e.id AS source_id,
           (SELECT s.net FROM public.line_group_state(p_tenant, l.id, e.id, t.qty, e.finished_at) s) AS net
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
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.performance_voided(uuid, timestamp with time zone, timestamp with time zone) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.kpi_k2_facts(p_tenant uuid, p_from date DEFAULT '-infinity', p_to date DEFAULT 'infinity')
RETURNS TABLE (branch_id uuid, day date, dim text, amount bigint, source_kind text, source_id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp SET jit = off AS $$
  -- w: every instant whose local day can be in [p_from, p_to] in any time zone (UTC-12 to UTC+14); the exact local day decides below
  WITH w AS (SELECT CASE WHEN isfinite(p_from) THEN (p_from - 1)::timestamp AT TIME ZONE 'UTC' ELSE '-infinity' END AS lo,
                    CASE WHEN isfinite(p_to) THEN (p_to + 2)::timestamp AT TIME ZONE 'UTC' ELSE 'infinity' END AS hi)
  SELECT x.branch_id, x.day, x.dim, x.amount, x.source_kind, x.source_id FROM (
    SELECT m.branch_id, (m.at AT TIME ZONE b.timezone)::date AS day,
           CASE m.source_kind WHEN 'treatment_execution' THEN 'treatment' WHEN 'dispensing' THEN 'product' ELSE 'consultation' END AS dim,
           -m.amount AS amount, m.source_kind, m.source_id
      FROM w CROSS JOIN LATERAL public.subledger_performance(p_tenant, w.lo, w.hi) m
      JOIN public.branches b ON b.tenant_id = p_tenant AND b.id = m.branch_id WHERE m.amount <> 0
    UNION ALL
    SELECT m.branch_id, m.day, CASE m.source_kind WHEN 'dispensing' THEN 'product' ELSE 'treatment' END, m.amount, m.source_kind, m.source_id
      FROM w CROSS JOIN LATERAL public.performance_voided(p_tenant, w.lo, w.hi) m
    UNION ALL
    SELECT s.redeemed_branch_id, public.tax_local_date(p_tenant, s.redeemed_at, s.redeemed_branch_id), 'session', s.vat_base, 'package_session', s.id
      FROM w JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.state IN ('redeemed','reversed') AND s.redeemed_at >= w.lo AND s.redeemed_at <= w.hi
    UNION ALL
    -- 0639: the difference of a dearer swap, as ledger_rule_treatment_finished books it: what was paid of it until the treatment, less what went back, without VAT
    SELECT e.branch_id, public.tax_local_date(p_tenant, e.finished_at, e.branch_id), 'session', sum(p.net - f.net)::bigint, 'treatment_execution', e.id
      FROM w JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.state = 'redeemed' AND s.redeemed_at >= w.lo AND s.redeemed_at <= w.hi
      JOIN public.package_substitutions u ON u.tenant_id = s.tenant_id AND u.session_id = s.id
      JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.substitution_id = u.id
      JOIN public.treatment_executions e ON e.tenant_id = s.tenant_id AND e.id = s.reserved_execution_id AND e.state = 'finished' AND e.counted
     CROSS JOIN LATERAL (SELECT coalesce(sum(a.amount - a.vat_portion), 0) AS net FROM public.payment_allocations a
                          WHERE a.tenant_id = l.tenant_id AND a.invoice_line_id = l.id AND NOT a.is_simulated AND a.created_at <= e.finished_at) p
     CROSS JOIN LATERAL (SELECT coalesce(sum(r.amount - r.vat_reversed), 0) AS net FROM public.refunds r
                          WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state = 'paid' AND r.paid_at <= e.finished_at) f
     GROUP BY e.id, e.branch_id, e.finished_at HAVING sum(p.net - f.net) <> 0
    UNION ALL
    SELECT s.redeemed_branch_id, public.tax_local_date(p_tenant, s.reversed_at, s.redeemed_branch_id), 'session', -s.vat_base, 'package_session_reversed', s.id
      FROM w JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.reversed_at IS NOT NULL AND s.reversed_at >= w.lo AND s.reversed_at <= w.hi) x
   WHERE x.day BETWEEN p_from AND p_to
$$;--> statement-breakpoint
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
SELECT x.finished_at, x.branch_id, -CASE WHEN rf.line_id IS NULL THEN ((x.line_total - x.vat_amount) * x.qty) / x.quantity ELSE (SELECT s.net FROM public.line_group_state(p_tenant, x.line_id, x.id, x.qty, x.finished_at) s) END,
       'treatment_execution', x.id, x.line_id
  FROM (SELECT DISTINCT ON (e.id) e.id, e.branch_id, e.finished_at, t.qty, l.id AS line_id, l.line_total, l.vat_amount, l.quantity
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
SELECT x.handed_at, x.branch_id, -CASE WHEN rf.line_id IS NULL THEN floor(((x.line_total - x.vat_amount) * x.quantity) / x.line_qty)::bigint ELSE (SELECT s.net FROM public.line_group_state(p_tenant, x.line_id, x.id, x.quantity, x.handed_at) s) END,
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
-- 0639 (from 0622): the line by treatment_sale_line
CREATE OR REPLACE FUNCTION public.ledger_rule_treatment_finished(p_tenant uuid, p_execution uuid, p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  e public.treatment_executions;
  v_line uuid;
  d record;
  v_net bigint := 0;
  v_lines jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.id = p_execution;
  IF e.id IS NULL OR e.state <> 'finished' OR NOT e.counted THEN
    RETURN NULL;
  END IF;
  IF public.package_execution_covered(p_tenant, e.id) THEN
    -- A package session's performance is SessionRedeemed's. Scenario 12a's dearer substitution (fixture S12a-J3, PENDING A-02 — the split is
    -- the fixture's draft proposal): the difference line paid up to the delivery moves from paid-not-delivered to revenue here, so the
    -- session value plus the difference is recognised once. Draft only (G-PENDING).
    -- 0207: less what was refunded of that line up to the delivery, net of the VAT each refund reversed (as subledger_movements reads the
    -- redemption, and line_group_state an ordinary line). A later refund is not part of this delivery.
    -- 0211: the money sits at the branch that billed the difference; performed elsewhere, it crosses through clearing, as SessionRedeemed does.
    FOR d IN SELECT il.branch_id, sum(p.net - f.net)::bigint AS net
               FROM public.package_sessions s
               JOIN public.package_substitutions u ON u.tenant_id = s.tenant_id AND u.session_id = s.id
               JOIN public.invoice_lines il ON il.tenant_id = u.tenant_id AND il.substitution_id = u.id
              CROSS JOIN LATERAL (SELECT coalesce(sum(a.amount - a.vat_portion), 0) AS net FROM public.payment_allocations a
                                   WHERE a.tenant_id = il.tenant_id AND a.invoice_line_id = il.id AND NOT a.is_simulated AND a.created_at <= e.finished_at) p
              CROSS JOIN LATERAL (SELECT coalesce(sum(r.amount - r.vat_reversed), 0) AS net FROM public.refunds r
                                   WHERE r.tenant_id = il.tenant_id AND r.invoice_line_id = il.id AND r.state = 'paid' AND r.paid_at <= e.finished_at) f
              WHERE s.tenant_id = p_tenant AND s.reserved_execution_id = e.id AND s.state = 'redeemed'
              GROUP BY il.branch_id HAVING sum(p.net - f.net) <> 0 ORDER BY il.branch_id LOOP
      v_net := v_net + d.net;
      -- below zero only by the rupiah that VAT rounding of part refunds leaves payable
      v_lines := v_lines || public.jl('liability_paid_not_delivered', d.branch_id, greatest(d.net, 0), greatest(-d.net, 0));
      IF d.branch_id <> e.branch_id THEN
        v_lines := v_lines || public.jl('inter_branch_clearing', d.branch_id, greatest(-d.net, 0), greatest(d.net, 0))
                           || public.jl('inter_branch_clearing', e.branch_id, greatest(d.net, 0), greatest(-d.net, 0));
      END IF;
    END LOOP;
    RETURN public.ledger_post(p_tenant, 'auto', 'treatment_finished:' || e.id, 'TreatmentFinished', 'treatment_execution', e.id, p_event,
      public.tax_local_date(p_tenant, e.finished_at, e.branch_id),
      v_lines || public.jl('revenue_treatment', e.branch_id, greatest(-v_net, 0), greatest(v_net, 0)),
      'PENDING A-02 (12a difference line, draft)', NULL, NULL);
  END IF;
  v_line := public.treatment_sale_line(e); -- 0639
  IF v_line IS NULL THEN
    -- not final yet: an addition performed before its line is issued (a visit cannot close with an unbilled performed addition, PR-15); a
    -- line whose manual discount waits for its decision waits in ledger_rule_treatment_line. Woken by InvoiceIssued / ApprovalDecided.
    RETURN NULL;
  END IF;
  RETURN public.ledger_rule_treatment_line(p_tenant, e.id, v_line, p_event);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_rule_product_handed(p_tenant uuid, p_dispensing uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  d public.dispensings;
  v_line uuid;
  v_cost bigint;
BEGIN
  SELECT * INTO d FROM public.dispensings x WHERE x.tenant_id = p_tenant AND x.id = p_dispensing;
  IF d.id IS NULL OR d.state <> 'handed' THEN
    RETURN NULL;
  END IF;
  IF d.invoice_line_id IS NOT NULL THEN
    RETURN public.ledger_rule_product_line(p_tenant, d.id, d.invoice_line_id, 'product_handed:' || d.id, p_event);
  END IF;
  IF public.dispensing_covered(p_tenant, d.id) THEN -- provisional until the accountant confirms: Dr materials_cost / Cr inventory, no revenue
    v_cost := -coalesce((SELECT sum(mv.value) FROM public.stock_movements m JOIN public.stock_movement_values mv ON mv.tenant_id = m.tenant_id AND mv.movement_id = m.id
                          WHERE m.tenant_id = p_tenant AND m.source_kind = 'dispensing' AND m.source_id = d.id AND m.kind = 'dispense'), 0);
    IF v_cost = 0 THEN
      RETURN NULL;
    END IF;
    RETURN public.ledger_post(p_tenant, 'auto', 'product_covered:' || d.id, 'MedicationDispensed', 'dispensing', d.id, p_event, public.tax_local_date(p_tenant, d.handed_at, d.branch_id),
      jsonb_build_array(public.jl('materials_cost', d.branch_id, v_cost, 0), public.jl('inventory', d.branch_id, 0, v_cost)), NULL, NULL, NULL);
  END IF;
  v_line := public.dispensing_sale_line(d); -- 0639: the one rule, as subledger_performance
  IF v_line IS NULL THEN
    RETURN NULL; -- not billed on a linked line (yet): woken by InvoiceIssued, or by HandoverSettled when finance names the line
  END IF;
  RETURN public.ledger_rule_product_line(p_tenant, d.id, v_line, 'product_handed:' || d.id || ':' || v_line, p_event);
END
$$;--> statement-breakpoint
-- 0639: a line billed by hand sells the units it billed, also when more were handed over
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
  IF EXISTS (SELECT 1 FROM public.handover_settlements s WHERE s.tenant_id = p_tenant AND s.dispensing_id = d.id AND s.state = 'posted') THEN
    v_cogs := 0; -- 0256: its cost was booked when finance settled the hand-over; a later bill brings the sale only
  END IF;
  v_net := (SELECT s.net FROM public.line_group_state(p_tenant, l.id, d.id, CASE WHEN l.dispensing_id = d.id THEN ceil(d.quantity) WHEN d.invoice_line_id IS NULL THEN least(d.quantity, l.quantity) ELSE d.quantity END, d.handed_at) s);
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
CREATE OR REPLACE FUNCTION public.ledger_rule_handover_settled(p_tenant uuid, p_settlement uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  s public.handover_settlements;
BEGIN
  SELECT * INTO s FROM public.handover_settlements x WHERE x.tenant_id = p_tenant AND x.id = p_settlement;
  IF s.id IS NULL OR s.state <> 'posted' THEN
    RETURN NULL;
  END IF;
  PERFORM public.ledger_rule_product_handed(p_tenant, s.dispensing_id, p_event); -- 0639: the sale of the line finance named, on the day of the hand-over
  RETURN public.ledger_post(p_tenant, 'auto', 'handover_settled:' || s.id, 'HandoverSettled', 'dispensing', s.dispensing_id, p_event, public.tax_local_date(p_tenant, s.closed_at, s.branch_id),
    jsonb_build_array(public.jl(CASE s.cause WHEN 'free_or_lost' THEN 'waste_expense' ELSE 'cogs' END, s.branch_id, s.cost, 0), public.jl('inventory', s.branch_id, 0, s.cost)), NULL, NULL, NULL);
END
$$;--> statement-breakpoint
-- 0639 (from 0622): a voided bill
CREATE OR REPLACE FUNCTION public.ledger_rule_reversal(p_tenant uuid, p_type text, p_id uuid, p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  o record;
  v_last uuid;
  iv public.invoices;
  si public.supplier_invoices;
  cn public.supplier_credit_notes;
BEGIN
  IF p_type = 'InvoiceVoided' THEN
    SELECT * INTO iv FROM public.invoices x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    -- the originals first, from their facts: a consultation fee charged on this invoice, any allocation to its lines
    PERFORM public.ledger_rule_consultation_charged(p_tenant, l.id, NULL) FROM public.invoice_lines l
      WHERE l.tenant_id = p_tenant AND l.invoice_id = iv.id ORDER BY l.id;
    PERFORM public.ledger_rule_payment_allocated(p_tenant, a.id, NULL)
       FROM public.payment_allocations a JOIN public.invoice_lines l ON l.tenant_id = a.tenant_id AND l.id = a.invoice_line_id
      WHERE a.tenant_id = p_tenant AND l.invoice_id = iv.id ORDER BY a.id;
    -- S7-DIFF = A, T-105 G-Q4 S1, 0639: the work this bill held when it was voided, valued at its line: the entry first, from the facts, then its mirror below
    PERFORM public.ledger_rule_treatment_line(p_tenant, e.id, x.line_id, NULL)
       FROM public.treatment_executions e CROSS JOIN LATERAL (SELECT public.treatment_sale_line(e, iv.voided_at) AS line_id) x
      WHERE e.tenant_id = p_tenant AND coalesce(e.bill_visit_id, e.visit_id) = iv.visit_id AND e.state = 'finished' AND e.counted AND e.finished_at <= iv.voided_at
        AND NOT public.package_execution_covered(p_tenant, e.id) AND EXISTS (SELECT 1 FROM public.invoice_lines y WHERE y.tenant_id = p_tenant AND y.id = x.line_id AND y.invoice_id = iv.id)
      ORDER BY e.id;
    PERFORM public.ledger_rule_product_line(p_tenant, d.id, x.line_id, 'product_handed:' || d.id || ':' || x.line_id, NULL)
       FROM public.dispensings d CROSS JOIN LATERAL (SELECT public.dispensing_sale_line(d, iv.voided_at) AS line_id) x
      WHERE d.tenant_id = p_tenant AND d.visit_id = iv.visit_id AND d.state = 'handed' AND d.handed_at <= iv.voided_at
        AND EXISTS (SELECT 1 FROM public.invoice_lines y WHERE y.tenant_id = p_tenant AND y.id = x.line_id AND y.invoice_id = iv.id)
      ORDER BY d.id;
    FOR o IN SELECT e.id FROM public.journal_entries e
              WHERE e.tenant_id = p_tenant AND e.kind = 'auto' AND e.source_kind = 'dispensing' AND e.posting_key ~ '^product_handed:[0-9a-f-]{36}:[0-9a-f-]{36}$'
                AND right(e.posting_key, 36)::uuid IN (SELECT l.id FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.invoice_id = p_id)
              ORDER BY e.posted_at, e.id LOOP
      v_last := coalesce(public.ledger_mirror(p_tenant, o.id, 'invoice_voided:' || o.id, 'InvoiceVoided', 'invoice', p_id, p_event,
                                              public.tax_local_date(p_tenant, iv.voided_at, iv.branch_id), 'Invoice dibatalkan'), v_last);
    END LOOP;
    FOR o IN SELECT e.id, e.posting_key FROM public.journal_entries e
              WHERE e.tenant_id = p_tenant AND e.kind = 'auto' AND (
                    e.source_kind = 'payment_allocation' AND e.source_id IN (SELECT a.id FROM public.payment_allocations a JOIN public.invoice_lines l ON l.tenant_id = a.tenant_id AND l.id = a.invoice_line_id
                                                                            WHERE a.tenant_id = p_tenant AND l.invoice_id = p_id)
                 OR e.source_kind = 'invoice_line' AND e.source_id IN (SELECT l.id FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.invoice_id = p_id)
                 OR e.source_kind = 'treatment_execution' AND e.posting_key ~ '^treatment_finished:[0-9a-f-]{36}:[0-9a-f-]{36}$'
                    AND right(e.posting_key, 36)::uuid IN (SELECT l.id FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.invoice_id = p_id))
              ORDER BY e.posted_at, e.id LOOP
      v_last := coalesce(public.ledger_mirror(p_tenant, o.id, 'invoice_voided:' || o.id, 'InvoiceVoided', 'invoice', p_id, p_event,
                                              public.tax_local_date(p_tenant, iv.voided_at, iv.branch_id), 'Invoice dibatalkan'), v_last);
    END LOOP;
    -- 0639: another bill of the visit that was issued before the void may hold the sale now; its own event came while the voided line still had it
    v_last := coalesce(public.ledger_wake_visit(p_tenant, iv.visit_id), v_last);
    RETURN v_last;
  ELSIF p_type = 'SupplierInvoiceReversed' THEN
    SELECT * INTO si FROM public.supplier_invoices x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    PERFORM public.ledger_rule_supplier_invoice(p_tenant, si.id, NULL);
    RETURN public.ledger_mirror(p_tenant, (SELECT e.id FROM public.journal_entries e WHERE e.tenant_id = p_tenant AND e.posting_key = 'supplier_invoice:' || si.id),
      'supplier_invoice_reversed:' || si.id, 'SupplierInvoiceReversed', 'supplier_invoice', si.id, p_event,
      public.tax_local_date(p_tenant, si.reversed_at, si.branch_id), 'Tagihan pemasok dibatalkan');
  ELSIF p_type = 'SupplierCreditReversed' THEN
    SELECT * INTO cn FROM public.supplier_credit_notes x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    PERFORM public.ledger_rule_supplier_credit_note(p_tenant, cn.id, NULL); -- 0256: the note's own entry, then its applications
    v_last := public.ledger_mirror(p_tenant, (SELECT e.id FROM public.journal_entries e WHERE e.tenant_id = p_tenant AND e.posting_key = 'supplier_credit_noted:' || cn.id),
      'supplier_credit_note_reversed:' || cn.id, 'SupplierCreditReversed', 'supplier_credit_note', cn.id, p_event,
      public.tax_local_date(p_tenant, cn.reversed_at, cn.branch_id), 'Nota kredit pemasok dibatalkan');
    PERFORM public.ledger_rule_supplier_credit(p_tenant, cn.id, NULL, NULL);
    FOR o IN SELECT e.id FROM public.journal_entries e JOIN public.supplier_credit_applications x ON x.tenant_id = e.tenant_id AND e.posting_key = 'supplier_credit_applied:' || x.id
              WHERE e.tenant_id = p_tenant AND x.credit_note_id = cn.id ORDER BY e.id LOOP
      v_last := coalesce(public.ledger_mirror(p_tenant, o.id, 'supplier_credit_reversed:' || o.id, 'SupplierCreditReversed', 'supplier_credit_note', cn.id, p_event,
                                              public.tax_local_date(p_tenant, cn.reversed_at, cn.branch_id), 'Nota kredit pemasok dibatalkan'), v_last);
    END LOOP;
    RETURN v_last;
  END IF;
  RETURN NULL;
END
$function$;--> statement-breakpoint
-- the hand-overs settled on a bill line before this: told once more, so the sale follows (the cost keeps its one entry, by its key)
INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, payload)
SELECT s.tenant_id, s.branch_id, 'HandoverSettled', 'handover_settlement', s.id, jsonb_build_object('settlement_id', s.id)
  FROM public.handover_settlements s WHERE s.state = 'posted' AND s.invoice_line_id IS NOT NULL;
