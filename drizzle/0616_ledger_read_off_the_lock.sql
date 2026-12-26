-- 0616_ledger_read_off_the_lock: prollforward. Expand-only; R3 money, REVIEW_REQUIRED.
-- Two commands held the lock of the clinic (staff_access) while the cashier waited: the sub-ledger roll-forward of Ringkasan Keuangan (seconds; minutes while
-- the tables have no statistics) and the daily package expiry (every overdue package in one transaction). No figure and no rule changes.
-- (1) The difference line of a changed session was looked for in every bill line of the clinic, once per package.
CREATE INDEX invoice_lines_substitution_idx ON public.invoice_lines USING btree (tenant_id, substitution_id) WHERE substitution_id IS NOT NULL;
--> statement-breakpoint
-- (2) 0600; same rows. OFFSET 0 and IS TRUE below keep a lookup on its key: without statistics the planner read the whole table once per row.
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
          CROSS JOIN LATERAL (SELECT x.id, x.tenant_id FROM public.invoices x WHERE x.tenant_id = e.tenant_id AND x.visit_id = e.visit_id AND x.state = 'issued' AND NOT x.consultation OFFSET 0) i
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
        (SELECT DISTINCT ON (d.id) d.id, d.branch_id, d.handed_at, CASE WHEN l.dispensing_id = d.id THEN ceil(d.quantity) ELSE d.quantity END, l.id, l.line_total, l.vat_amount, l.quantity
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
          ORDER BY d.id, (l.dispensing_id IS NOT NULL AND (l.line_total = 0 OR l.cancelled_amount + l.moved_to_balance < l.line_total)) DESC, (l.dispensing_id IS NOT NULL) DESC, (l.selection_item_id = d.selection_item_id) DESC NULLS LAST, (l.selection_item_id IS NULL) DESC, l.created_at, l.id)) x
  LEFT JOIN rf ON rf.line_id = x.line_id
UNION ALL
SELECT c.at, f.branch_id, -(l.line_total - l.vat_amount), 'consultation_fee', f.id, l.id
  FROM public.consultation_fees f JOIN public.invoice_lines l ON l.tenant_id = f.tenant_id AND l.id = f.fee_line_id
 CROSS JOIN LATERAL (SELECT CASE WHEN f.state = 'recharged' THEN f.recharged_at ELSE f.decided_at END AS at) c
 WHERE f.tenant_id = p_tenant AND f.state IN ('charged','recharged') AND c.at >= p_from AND (c.at < p_to OR p_to = 'infinity');
END
$function$;
--> statement-breakpoint
-- 0600; same rows: what was summed by reading a CTE from start to end for each row is summed once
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
             (SELECT count(*) FROM public.invoices i2 JOIN public.treatment_executions e2 ON e2.tenant_id = i2.tenant_id AND e2.visit_id = i2.visit_id
                JOIN public.plan_items t2 ON t2.tenant_id = e2.tenant_id AND t2.id = e2.plan_item_id
                JOIN public.balance_entries b2 ON b2.tenant_id = e2.tenant_id AND b2.source_id = e2.id AND (b2.kind = 'from_interrupted_treatment') IS TRUE -- IS TRUE: by its source, not every one
               WHERE i2.tenant_id = p_tenant AND i2.id = o.invoice_id AND b2.created_at < (SELECT at FROM cut)
                 AND (o.plan_item_id = coalesce(e2.unit_item_id, e2.plan_item_id) OR o.plan_item_id IS NULL AND e2.unit_item_id IS NULL AND o.item_id = coalesce(e2.unit_service_id, public.package_plan_service(e2.tenant_id, e2.plan_item_id)))) AS n_moves,
             EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.applied_line_id = o.line_id AND d.state = 'applied'
                       AND d.decided_at < (SELECT at FROM cut)) AS dp
        FROM public.treatment_executions e JOIN public.invoices i ON i.tenant_id = p_tenant AND i.visit_id = e.visit_id AND i.state = 'issued'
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
SELECT 'paid_not_delivered', 'performance', NULL, x.at, x.branch_id, NULL, x.amount, x.source_kind, x.source_id, 'line', x.line_id, false
  FROM public.subledger_performance(p_tenant) x WHERE g_pnd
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
-- (3) The actor of a sub-ledger reader without the writers' lock: subledger_actor (0121) on approval_actor, as dashboard_actor since 0186 (DEC-220).
CREATE FUNCTION public.subledger_reader(p_roles text[], p_branch uuid, OUT tenant_id uuid, OUT staff_id uuid, OUT role text)
 LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT a.tenant_id, a.staff_id, a.role INTO tenant_id, staff_id, role FROM public.approval_actor() a;
  IF NOT role = ANY (p_roles) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the sub-ledgers' USING ERRCODE = '42501';
  END IF;
  IF p_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = subledger_reader.tenant_id AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.subledger_reader(text[], uuid) FROM PUBLIC;
--> statement-breakpoint
-- 0478 + no lock, no temporary tables. The lock kept a payment from landing between the movements and the checks they are compared with. A STABLE function gives
-- the same: every statement in it, and in what it calls, reads the snapshot of the one statement that called it. So it must stay STABLE, and call nothing VOLATILE.
CREATE OR REPLACE FUNCTION public.subledger_rollforward(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  a record := public.subledger_reader(ARRAY['owner','finance','auditor'], p_branch);
  v_tz text; -- the tenant's own time zone (its earliest branch, as tax_local_date): rows without a branch, tenant-wide facts
  v_end timestamptz; -- the end of p_to there
  v_ends jsonb; -- the end of p_to at each branch: a row is inside the period by its own branch's local day, like its movement
  v_first timestamptz; -- the earliest and the latest of these ends
  v_last timestamptz;
  v_cut timestamptz;
  v_ledgers jsonb;
  v_checks jsonb;
  v_pkp_ever boolean;
  v_periods jsonb;
  v_expiring bigint;
  v_staff jsonb;
  v_split boolean := coalesce(p_to >= public.kpi_definition_since('k17'), false);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  v_tz := coalesce((SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id ORDER BY b.created_at, b.id LIMIT 1), 'Asia/Jakarta');
  v_end := ((p_to + 1)::timestamp AT TIME ZONE v_tz);
  SELECT coalesce(jsonb_object_agg(b.id, (p_to + 1)::timestamp AT TIME ZONE b.timezone), '{}'::jsonb),
         least(v_end, min((p_to + 1)::timestamp AT TIME ZONE b.timezone)), greatest(v_end, max((p_to + 1)::timestamp AT TIME ZONE b.timezone))
    INTO v_ends, v_first, v_last FROM public.branches b WHERE b.tenant_id = a.tenant_id;
  v_cut := (SELECT c.cutover_at FROM public.vat_cutovers c WHERE c.tenant_id = a.tenant_id);
  -- 0187: the movements up to p_to summed per (ledger, term, branch, part, object, before / in the period); the object only where a check
  -- below compares one, the part only where it is shown; split_spend: a patient-balance spend between the first and the last branch
  -- midnight of p_to. sl_res: the last pre-cutover residue day of each ledger, of every day.
  WITH m AS MATERIALIZED (
         SELECT m.ledger, m.term, m.branch_id, m.day < p_from AS early, m.day <= p_to AS upto, (m.ledger = 'patient_balance' AND m.amount < 0 AND m.term <> 'opening_reversal' AND m.at >= v_first AND m.at < v_last) AS split_spend, sum(m.amount)::bigint AS amount,
                CASE WHEN m.ledger IN ('cash_bank','gateway_clearing','commission_payable','staff_receivable') THEN m.dim END AS dim,
                CASE WHEN m.ledger IN ('patient_balance','booking_dp','receivables','package_liability') THEN m.object_id END AS object_id,
                max(m.day) FILTER (WHERE m.source_kind = 'vat_cutover_opening') AS res
           FROM (SELECT x.day, x.at, x.branch_id, x.dim, x.source_kind, x.object_id, z.* FROM public.subledger_movements(a.tenant_id) x
                  -- P11: before its day a staff debt was a negative part of commission owed
                  CROSS JOIN LATERAL (SELECT CASE WHEN v_split OR x.ledger <> 'staff_receivable' THEN x.ledger ELSE 'commission_payable' END AS ledger,
                                             CASE WHEN v_split OR x.ledger NOT IN ('staff_receivable','commission_payable') THEN x.term WHEN x.term IN ('taken_back','moved') THEN 'adjusted' WHEN x.term = 'recovered' THEN 'paid' ELSE x.term END AS term,
                                             CASE WHEN v_split OR x.ledger <> 'staff_receivable' THEN x.amount ELSE -x.amount END AS amount) z
                  WHERE v_split OR x.term <> 'decided_before') m WHERE p_branch IS NULL OR m.branch_id = p_branch
          GROUP BY m.ledger, m.term, m.branch_id, m.day < p_from, m.day <= p_to, (m.ledger = 'patient_balance' AND m.amount < 0 AND m.term <> 'opening_reversal' AND m.at >= v_first AND m.at < v_last),
                   CASE WHEN m.ledger IN ('cash_bank','gateway_clearing','commission_payable','staff_receivable') THEN m.dim END,
                   CASE WHEN m.ledger IN ('patient_balance','booking_dp','receivables','package_liability') THEN m.object_id END),
       sl_res AS MATERIALIZED (SELECT m.ledger, max(m.res) AS day FROM m WHERE m.res IS NOT NULL GROUP BY m.ledger),
       sl_sum AS MATERIALIZED (SELECT m.ledger, m.term, m.branch_id, m.dim, m.object_id, m.early, m.split_spend, m.amount FROM m WHERE m.upto)
  SELECT (SELECT coalesce(jsonb_object_agg(l.ledger, jsonb_build_object(
           'opening', l.opening, 'closing', l.closing,
           -- (D-C1 / Panel 2 R1) a ledger whose objects carry a pre-cutover residue claims an opening / closing only once every residue row of
           -- the view is inside it — by each row's OWN local date (its object's branch time zone; Sol r2 #2); without a residue every date is
           -- exact
           'closing_complete', NOT (l.res_last IS NOT NULL AND l.res_last > p_to), 'opening_complete', NOT (l.res_last IS NOT NULL AND l.res_last >= p_from),
           'known_before_cutover', CASE WHEN l.res_last IS NOT NULL AND l.res_last > p_to THEN l.closing END,
           'terms', coalesce((SELECT jsonb_object_agg(t.term, t.amount) FROM (SELECT m.term, sum(m.amount)::bigint amount FROM sl_sum m
                                                                            WHERE m.ledger = l.ledger AND NOT m.early GROUP BY m.term) t), '{}'::jsonb),
           'by_dim', coalesce((SELECT jsonb_object_agg(t.dim, t.amount) FROM (SELECT m.dim, sum(m.amount)::bigint amount FROM sl_sum m
                                                                             WHERE m.ledger = l.ledger AND m.dim IS NOT NULL AND l.ledger IN ('cash_bank','gateway_clearing','commission_payable','staff_receivable')
                                                                             GROUP BY m.dim) t), '{}'::jsonb),
           'by_branch', coalesce((SELECT jsonb_object_agg(coalesce(t.branch_id::text, '-'), t.amount) FROM (SELECT m.branch_id, sum(m.amount)::bigint amount FROM sl_sum m
                                                                               WHERE m.ledger = l.ledger GROUP BY m.branch_id) t), '{}'::jsonb))), '{}'::jsonb)
    FROM (SELECT x.ledger, coalesce(sum(m.amount) FILTER (WHERE m.early), 0)::bigint opening, coalesce(sum(m.amount), 0)::bigint closing,
                 (SELECT z.day FROM sl_res z WHERE z.ledger = x.ledger) res_last
            FROM unnest(ARRAY['cash_bank','gateway_clearing','paid_not_delivered','receivables','patient_balance','package_liability','inter_branch',
                              'booking_dp','commission_payable','vat'] || CASE WHEN v_split THEN ARRAY['staff_receivable'] ELSE '{}'::text[] END) x(ledger)
            LEFT JOIN sl_sum m ON m.ledger = x.ledger GROUP BY x.ledger) l),
  -- independent checks at p_to (plan r5 §2.5); each comparator returns its mismatches
  jsonb_build_object(
    -- stored historical stock: per patient balance_after of the last entry ≤ p_to vs the per-account ledger sum (tenant-wide: a balance has
    -- no stored origin split). Between the first and the last branch midnight only some branches' entries are inside: each is added by its
    -- own branch's day, and a spend by the reader's split (it is dated at the branches its money came from). One time zone: no such entry.
    'patient_balance', CASE WHEN p_branch IS NULL THEN (SELECT jsonb_build_object('level', 'stored_stock', 'expected', coalesce(sum(st.v), 0)::bigint,
        'mismatches', count(*) FILTER (WHERE st.v <> coalesce(lg.v, 0)))
        FROM (SELECT ac.account_id, (coalesce(la.balance_after, 0) + coalesce(wi.v, 0) + coalesce(sp.v, 0))::bigint v
                FROM (SELECT DISTINCT b.account_id FROM public.balance_entries b WHERE b.tenant_id = a.tenant_id AND b.created_at < v_last) ac
                LEFT JOIN (SELECT DISTINCT ON (b.account_id) b.account_id, b.balance_after FROM public.balance_entries b WHERE b.tenant_id = a.tenant_id AND b.created_at < v_first
                            ORDER BY b.account_id, b.seq DESC) la ON la.account_id = ac.account_id
                LEFT JOIN (SELECT b.account_id, sum(b.amount) v FROM public.balance_entries b
                            WHERE b.tenant_id = a.tenant_id AND b.created_at >= v_first AND b.created_at < v_last AND (b.amount > 0 OR b.kind = 'opening_reversal')
                              AND b.created_at < coalesce((v_ends ->> b.branch_id::text)::timestamptz, v_end) GROUP BY b.account_id) wi ON wi.account_id = ac.account_id
                LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM sl_sum m WHERE m.split_spend GROUP BY m.object_id) sp ON sp.object_id = ac.account_id) st
        LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM sl_sum m WHERE m.ledger = 'patient_balance' GROUP BY m.object_id) lg ON lg.object_id = st.account_id)
      ELSE jsonb_build_object('level', 'identity') END,
    -- stored historical stock: Σ vat_base of deposits received ≤ p_to and undecided or decided after; per deposit vs the ledger
    'booking_dp', CASE WHEN p_branch IS NULL THEN (SELECT jsonb_build_object('level', 'stored_stock', 'expected', coalesce(sum(CASE WHEN d.decided_at IS NULL OR d.decided_at >= coalesce((v_ends ->> d.branch_id::text)::timestamptz, v_end) THEN d.vat_base ELSE 0 END), 0)::bigint,
        'mismatches', count(*) FILTER (WHERE (CASE WHEN d.decided_at IS NULL OR d.decided_at >= coalesce((v_ends ->> d.branch_id::text)::timestamptz, v_end) THEN d.vat_base ELSE 0 END)
                                              <> coalesce(lg.v, 0)))
        FROM public.booking_deposits d LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM sl_sum m WHERE m.ledger = 'booking_dp' GROUP BY m.object_id) lg ON lg.object_id = d.id WHERE d.tenant_id = a.tenant_id AND d.received_at < coalesce((v_ends ->> d.branch_id::text)::timestamptz, v_end))
      ELSE jsonb_build_object('level', 'identity') END,
    -- object level: per receivable, amount − collections ≤ p_to − write-offs ≤ p_to vs its ledger movements; plus today's stored columns
    'receivables', (SELECT jsonb_build_object('level', 'object', 'expected', coalesce(sum(o.v), 0)::bigint,
        'mismatches', count(*) FILTER (WHERE o.v <> coalesce(lg.v, 0)),
        'stored_now', CASE WHEN v_first > clock_timestamp() THEN coalesce(sum(o.stored), 0)::bigint END,
        'stored_mismatches', CASE WHEN v_first > clock_timestamp() THEN count(*) FILTER (WHERE o.stored <> o.v) END)
        FROM (SELECT r.id, x.amount - r.collected_amount - r.written_off_amount stored,
                     CASE WHEN r.created_at < coalesce((v_ends ->> r.branch_id::text)::timestamptz, v_end) THEN x.amount ELSE 0 END
                              - coalesce((SELECT sum(c.amount) FROM public.receivable_collections c WHERE c.tenant_id = r.tenant_id AND c.receivable_id = r.id AND c.received_at < coalesce((v_ends ->> c.branch_id::text)::timestamptz, v_end)), 0)
                              - coalesce((SELECT sum(w.amount) FROM public.write_offs w WHERE w.tenant_id = r.tenant_id AND w.receivable_id = r.id AND w.created_at < coalesce((v_ends ->> w.branch_id::text)::timestamptz, v_end)), 0) v
                FROM public.receivables r
               -- 0207: an opening receivable whose import was rolled back is worth nothing from its own day on, as its two movements say
               CROSS JOIN LATERAL (SELECT CASE WHEN r.state = 'opening_reversed' THEN 0 ELSE r.amount END AS amount) x
               WHERE r.tenant_id = a.tenant_id AND r.created_at < v_last AND (p_branch IS NULL OR r.branch_id = p_branch)) o
        LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM sl_sum m WHERE m.ledger = 'receivables' GROUP BY m.object_id) lg ON lg.object_id = o.id),
    -- object level, every package (open and closed; tenant-wide), against the STORED package state — independent of the seam events and the
    -- movement reader: closed → 0; open → (paid − moved to balance) on the own line, net of the package object's stored VAT position (PKP at
    -- issue: line recognised − package reversed − what redeemed sessions hold), less the allocated value of redeemed sessions, plus every
    -- difference line of an unredeemed session (paid − moved to balance − its stored VAT position). Stored columns are today's state, so the
    -- comparison runs when the report ends today or later (like the receivables' stored check); an incomplete (residue) package is skipped.
    'package_liability', CASE WHEN p_branch IS NOT NULL OR v_first <= clock_timestamp()
      THEN jsonb_build_object('level', 'object', 'ran', false, 'reason', CASE WHEN p_branch IS NOT NULL THEN 'branch_view' ELSE 'historical' END) ELSE
      (SELECT jsonb_build_object('level', 'object', 'ran', true, 'checked', count(*) FILTER (WHERE NOT k.inc), 'mismatches', count(*) FILTER (WHERE NOT k.inc AND k.ledger_v <> k.expect_v),
        'incomplete', count(*) FILTER (WHERE k.inc),
        'mismatched', coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'ledger', k.ledger_v, 'expected', k.expect_v)) FILTER (WHERE NOT k.inc AND k.ledger_v <> k.expect_v), '[]'::jsonb))
        FROM (SELECT p.id,
                     coalesce(lg.v, 0) ledger_v,
                     EXISTS (SELECT 1 FROM public.vat_cutover_openings o WHERE o.tenant_id = p.tenant_id AND (o.object_kind = 'package' AND o.object_id = p.id
                               OR o.object_kind = 'line' AND o.object_id IN (SELECT l2.id FROM public.invoice_lines l2 JOIN public.package_substitutions u2 ON u2.tenant_id = l2.tenant_id AND u2.id = l2.substitution_id WHERE u2.tenant_id = p.tenant_id AND u2.package_id = p.id))) inc,
                     CASE WHEN p.state <> 'active' THEN 0 ELSE
                       public.package_paid(p)
                       - CASE WHEN i.is_pkp_at_issue THEN l.vat_recognised_amount - p.vat_reversed_amount
                                 - coalesce((SELECT sum(ss.vat_recognised_amount) FROM public.package_sessions ss WHERE ss.tenant_id = p.tenant_id AND ss.package_id = p.id AND ss.state = 'redeemed'), 0)
                              ELSE 0 END
                       - coalesce((SELECT sum(ss.allocated_value) FROM public.package_sessions ss WHERE ss.tenant_id = p.tenant_id AND ss.package_id = p.id AND ss.state = 'redeemed'), 0)
                       + coalesce((SELECT sum(public.kasir_line_paid(dl.tenant_id, dl.id) - dl.moved_to_balance - (dl.vat_recognised_amount - dl.vat_reversed_amount))
                                     FROM public.invoice_lines dl JOIN public.package_substitutions u ON u.tenant_id = dl.tenant_id AND u.id = dl.substitution_id
                                     JOIN public.package_sessions ss ON ss.tenant_id = u.tenant_id AND ss.id = u.session_id
                                    WHERE u.tenant_id = p.tenant_id AND u.package_id = p.id AND ss.state <> 'redeemed'), 0) END expect_v
                FROM public.packages p CROSS JOIN LATERAL (SELECT x.vat_recognised_amount FROM public.invoice_lines x WHERE x.tenant_id = p.tenant_id AND x.id = p.invoice_line_id OFFSET 0) l
                CROSS JOIN LATERAL (SELECT x.is_pkp_at_issue FROM public.invoices x WHERE x.tenant_id = p.tenant_id AND x.id = p.invoice_id OFFSET 0) i
                LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM sl_sum m WHERE m.ledger = 'package_liability' GROUP BY m.object_id) lg ON lg.object_id = p.id
               WHERE p.tenant_id = a.tenant_id) k) END,
    -- object level per recipient: the ledger per staff vs Σ entitlements + adjustments − Σ paid lines ≤ p_to; and at each paid batch the
    -- batch line's carry-forward identity (net − carry out = gross + adjustments − carry in) and the carry-in equal to the previous paid
    -- line's carry-out
    'commission_payable', (SELECT jsonb_build_object('level', 'object', 'checked', count(*),
        'mismatches', count(*) FILTER (WHERE r.ledger_v <> r.expect_v),
        'carry_forward_mismatches', (SELECT count(*) FROM public.payout_batch_lines bl JOIN public.payout_batches pb ON pb.tenant_id = bl.tenant_id AND pb.id = bl.batch_id
              WHERE bl.tenant_id = a.tenant_id AND pb.state = 'paid' AND pb.paid_at < v_end
                AND (bl.net_payable - bl.carry_forward_out <> bl.gross + bl.adjustments - bl.carry_forward_in
                     -- the writer's carry-in (commission_carry_in, 0102): the latest earlier batch line of the staff member, whatever that batch's
                     -- state, unless its remainder had become a staff receivable when this batch was submitted (B-21)
                     -- P11: what every line submitted before it left open, less what the owner had decided by then
                     OR bl.recovered IS NOT NULL AND bl.carry_forward_in <> coalesce((SELECT sum(pl.carry_forward_out - pl.carry_forward_in) FROM public.payout_batch_lines pl JOIN public.payout_batches pp ON pp.tenant_id = pl.tenant_id AND pp.id = pl.batch_id
                                                                                       WHERE pl.tenant_id = bl.tenant_id AND pl.staff_id = bl.staff_id AND pp.submitted_at < pb.submitted_at), 0)
                                                                         - coalesce((SELECT sum(de.amount) FROM public.staff_debt_entries de WHERE de.tenant_id = bl.tenant_id AND de.staff_id = bl.staff_id AND de.decided_at < pb.submitted_at), 0)
                                                                         - coalesce((SELECT sum(sr.amount) FROM public.staff_commission_receivables sr WHERE sr.tenant_id = bl.tenant_id AND sr.staff_id = bl.staff_id AND sr.state <> 'open' AND sr.closed_as IS NULL AND sr.decided_at < pb.submitted_at), 0)
                     OR bl.recovered IS NULL AND bl.carry_forward_in <> coalesce((SELECT CASE WHEN EXISTS (SELECT 1 FROM public.staff_commission_receivables sr
                                                                                   WHERE sr.tenant_id = pl.tenant_id AND sr.source_batch_line_id = pl.id
                                                                                     AND sr.created_at <= pb.submitted_at)
                                                                     THEN 0 ELSE pl.carry_forward_out END
                                                          FROM public.payout_batch_lines pl JOIN public.payout_batches pp ON pp.tenant_id = pl.tenant_id AND pp.id = pl.batch_id
                                                          WHERE pl.tenant_id = bl.tenant_id AND pl.staff_id = bl.staff_id AND pp.period_start < pb.period_start
                                                          ORDER BY pp.period_start DESC LIMIT 1), 0))))
        FROM (SELECT st.staff_id,
                     coalesce((SELECT sum(m.amount) FROM sl_sum m WHERE m.ledger = 'commission_payable' AND m.dim = st.staff_id::text), 0)
                       - coalesce((SELECT sum(m.amount) FROM sl_sum m WHERE m.ledger = 'staff_receivable' AND m.dim = st.staff_id::text), 0) ledger_v,
                     coalesce((SELECT sum(e.amount) FROM public.commission_entitlements e WHERE e.tenant_id = a.tenant_id AND e.staff_id = st.staff_id AND e.accrued_at < coalesce((v_ends ->> e.branch_id::text)::timestamptz, v_end)
                                AND (p_branch IS NULL OR e.branch_id = p_branch)), 0)
                     + coalesce((SELECT sum(x.amount) FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id AND x.staff_id = st.staff_id AND x.adjusted_at < coalesce((v_ends ->> x.branch_id::text)::timestamptz, v_end)
                                AND (p_branch IS NULL OR x.branch_id = p_branch)), 0)
                     - CASE WHEN p_branch IS NULL THEN coalesce((SELECT sum(bl.net_payable) FROM public.payout_batch_lines bl JOIN public.payout_batches pb ON pb.tenant_id = bl.tenant_id AND pb.id = bl.batch_id
                                WHERE bl.tenant_id = a.tenant_id AND bl.staff_id = st.staff_id AND pb.state = 'paid' AND pb.paid_at < v_end), 0)
                            ELSE coalesce((SELECT sum(bb.earned - bb.lowered - bb.recovered) FROM public.payout_batch_branches bb JOIN public.payout_batches pb ON pb.tenant_id = bb.tenant_id AND pb.id = bb.batch_id
                                            WHERE bb.tenant_id = a.tenant_id AND bb.staff_id = st.staff_id AND bb.branch_id = p_branch AND pb.state = 'paid' AND pb.paid_at < v_end), 0) END
                     -- P11: what the owner decided (collected or waived) is no longer owed back
                     + coalesce((SELECT sum(de.amount) FROM public.staff_debt_entries de WHERE de.tenant_id = a.tenant_id AND de.staff_id = st.staff_id AND (p_branch IS NULL OR de.branch_id = p_branch)
                                  AND coalesce(de.received_on, public.tax_local_date(a.tenant_id, de.decided_at, NULL)) <= p_to), 0)
                     + CASE WHEN v_split AND p_branch IS NULL THEN coalesce((SELECT sum(sr.amount) FROM public.staff_commission_receivables sr WHERE sr.tenant_id = a.tenant_id AND sr.staff_id = st.staff_id AND sr.state <> 'open'
                                  AND sr.closed_as IS NULL AND sr.decided_at < v_end), 0) ELSE 0 END expect_v
                FROM (SELECT DISTINCT e.staff_id FROM public.commission_entitlements e WHERE e.tenant_id = a.tenant_id
                      UNION SELECT DISTINCT x.staff_id FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id) st) r),
    -- identity + cross-ledger invariant: every real receipt by method equals its allocations by target plus what is unallocated, and the
    -- inter-branch clearing nets to zero tenant-wide
    'receipts', (SELECT jsonb_build_object('level', 'identity', 'received', coalesce(sum(y.amount), 0)::bigint,
        'allocated', coalesce(sum(coalesce(al.s, 0)), 0)::bigint,
        'unallocated', coalesce(sum(y.amount - coalesce(al.s, 0)), 0)::bigint,
        'mismatches', count(*) FILTER (WHERE coalesce(al.s, 0) > y.amount),
        'ledger_mismatch', coalesce(sum(y.amount) FILTER (WHERE y.method <> 'balance'), 0)
                           <> coalesce((SELECT sum(m.amount) FROM sl_sum m WHERE m.ledger IN ('cash_bank','gateway_clearing') AND m.term = 'receipt'), 0))
        FROM public.payments y LEFT JOIN LATERAL (SELECT sum(x.amount) s FROM public.payment_allocations x WHERE x.tenant_id = y.tenant_id AND x.payment_id = y.id) al ON true
       WHERE y.tenant_id = a.tenant_id AND NOT y.is_simulated AND y.received_at < coalesce((v_ends ->> y.branch_id::text)::timestamptz, v_end) AND (p_branch IS NULL OR y.branch_id = p_branch)),
    'inter_branch', jsonb_build_object('level', 'identity', 'expected', 0),
    'cash_bank', jsonb_build_object('level', 'identity'), 'gateway_clearing', jsonb_build_object('level', 'identity'),
    'paid_not_delivered', jsonb_build_object('level', 'identity'), 'vat', jsonb_build_object('level', 'identity'))
    -- P11: per person, corrections of paid commission that no paid batch holds yet, plus what the paid lines left open, less the decisions
    || CASE WHEN v_split AND p_branch IS NULL AND v_first > clock_timestamp() THEN jsonb_build_object('staff_receivable', (SELECT jsonb_build_object('level', 'object', 'checked', count(*), 'mismatches', count(*) FILTER (WHERE r.ledger_v <> r.expect_v))
        FROM (SELECT coalesce((SELECT sum(m.amount) FROM sl_sum m WHERE m.ledger = 'staff_receivable' AND m.dim = st.staff_id::text), 0) ledger_v,
                     coalesce((SELECT -sum(x.amount) FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id AND x.staff_id = st.staff_id AND (x.after_payout OR public.commission_entitlement_paid(x.tenant_id, x.entitlement_id))
                                AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i JOIN public.payout_batches pb ON pb.tenant_id = i.tenant_id AND pb.id = i.batch_id AND pb.state = 'paid' WHERE i.tenant_id = x.tenant_id AND i.adjustment_id = x.id)), 0)
                     + coalesce((SELECT sum(bl.carry_forward_out - bl.carry_forward_in) FROM public.payout_batch_lines bl JOIN public.payout_batches pb ON pb.tenant_id = bl.tenant_id AND pb.id = bl.batch_id AND pb.state = 'paid'
                                  WHERE bl.tenant_id = a.tenant_id AND bl.staff_id = st.staff_id), 0)
                     - coalesce((SELECT sum(de.amount) FROM public.staff_debt_entries de WHERE de.tenant_id = a.tenant_id AND de.staff_id = st.staff_id), 0)
                     - coalesce((SELECT sum(sr.amount) FROM public.staff_commission_receivables sr WHERE sr.tenant_id = a.tenant_id AND sr.staff_id = st.staff_id AND sr.state <> 'open' AND sr.closed_as IS NULL), 0) expect_v
                FROM (SELECT DISTINCT x.staff_id FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id) st) r)) ELSE '{}'::jsonb END,
    -- the expiry slice of K5 (dashboard_kpi k5, packages_expiring_30) from the same movements, so a page that shows both reads the sub-ledger once
    (SELECT coalesce(sum(m.amount), 0)::bigint FROM sl_sum m CROSS JOIN LATERAL (SELECT x.state, x.validity_end, x.sold_branch_id FROM public.packages x WHERE x.tenant_id = a.tenant_id AND x.id = m.object_id OFFSET 0) pk
        WHERE m.ledger = 'package_liability' AND pk.state = 'active'
          AND public.tax_local_date(a.tenant_id, pk.validity_end, pk.sold_branch_id) > p_to AND public.tax_local_date(a.tenant_id, pk.validity_end, pk.sold_branch_id) <= p_to + 30),
    coalesce((SELECT jsonb_object_agg(s.id, s.display_name) FROM public.staff s WHERE s.tenant_id = a.tenant_id
                 AND s.id::text IN (SELECT m.dim FROM sl_sum m WHERE m.ledger IN ('commission_payable','staff_receivable'))), '{}'::jsonb)
    INTO v_ledgers, v_checks, v_expiring, v_staff;
  -- VAT state: PKP at any time up to p_to, completeness against the cutover, and the D-A facts recorded per PKP month of the period
  v_pkp_ever := EXISTS (SELECT 1 FROM public.tax_profile_changes c WHERE c.tenant_id = a.tenant_id AND c.is_pkp AND c.changed_at < v_end);
  SELECT coalesce(jsonb_agg(jsonb_build_object('period', m.p, 'pkp', public.tax_pkp_at(a.tenant_id, least(v_end, ((m.p || '-01')::date + interval '1 month')::timestamp AT TIME ZONE v_tz) - interval '1 microsecond', NULL),
            'input_recorded', EXISTS (SELECT 1 FROM public.vat_input_credits c WHERE c.tenant_id = a.tenant_id AND c.tax_period = m.p),
            'paid_recorded', EXISTS (SELECT 1 FROM public.vat_payments x WHERE x.tenant_id = a.tenant_id AND x.tax_period = m.p)) ORDER BY m.p), '[]'::jsonb)
    INTO v_periods
    FROM (SELECT DISTINCT to_char(g, 'YYYY-MM') p FROM generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g) m;
  RETURN jsonb_build_object('role', a.role, 'from', p_from, 'to', p_to, 'branch_id', p_branch, 'can_record_vat', a.role = 'finance',
    'can_export', a.role IN ('owner','finance'),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'code', b.code) ORDER BY b.name) FROM public.branches b WHERE b.tenant_id = a.tenant_id), '[]'::jsonb),
    'ledgers', v_ledgers, 'checks', v_checks,
    'packages_expiring_30', v_expiring,
    'vat', jsonb_build_object('pkp_ever', v_pkp_ever, 'cutover_at', v_cut,
      -- the VAT closing / opening is claimed only when it includes no undatable pre-cutover movement (per-object residue rule, Panel 2 R1)
      'closing_complete', (v_ledgers -> 'vat' ->> 'closing_complete')::boolean, 'opening_complete', (v_ledgers -> 'vat' ->> 'opening_complete')::boolean,
      'periods', v_periods,
      'input_credits', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'period', c.tax_period, 'amount', c.amount, 'effective_on', c.effective_on,
                                   'evidence_ref', c.evidence_ref, 'reason', c.reason, 'recorded_at', c.recorded_at) ORDER BY c.recorded_at DESC)
                                 FROM public.vat_input_credits c WHERE c.tenant_id = a.tenant_id AND c.effective_on BETWEEN p_from AND p_to), '[]'::jsonb),
      'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'period', x.tax_period, 'amount', x.amount, 'paid_on', x.paid_on,
                              'ntpn', x.ntpn, 'reason', x.reason, 'recorded_at', x.recorded_at) ORDER BY x.recorded_at DESC)
                            FROM public.vat_payments x WHERE x.tenant_id = a.tenant_id AND x.paid_on BETWEEN p_from AND p_to), '[]'::jsonb)),
    'staff', v_staff,
    'aging', CASE WHEN v_end > clock_timestamp() THEN (SELECT jsonb_build_object(
        'd0_30', coalesce(sum(o) FILTER (WHERE age <= 30), 0), 'd31_60', coalesce(sum(o) FILTER (WHERE age BETWEEN 31 AND 60), 0),
        'd61_90', coalesce(sum(o) FILTER (WHERE age BETWEEN 61 AND 90), 0), 'd90', coalesce(sum(o) FILTER (WHERE age > 90), 0))
        FROM (SELECT r.amount - r.collected_amount - r.written_off_amount o, (p_to - public.tax_local_date(r.tenant_id, r.created_at, r.branch_id)) age
                FROM public.receivables r WHERE r.tenant_id = a.tenant_id AND r.state = 'open' AND (p_branch IS NULL OR r.branch_id = p_branch)) x) END);
END
$function$;
--> statement-breakpoint
-- (4) 0121; same lines, by their own key
CREATE OR REPLACE FUNCTION public.package_close_do(pk public.packages, p_state text, p_reason text, p_staff uuid, p_role text, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_sub_move bigint;
  v_sub_vat bigint;
  l public.invoice_lines;
  v_paid bigint;
  v_redeemed bigint;
  v_unused bigint;
  v_remainder bigint;
  v_redeemed_vat bigint;
  sl record;
  v_sub_paid bigint;
  v_event uuid;
  v_fee public.consultation_fees;
  v_rev_before bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM public.package_sessions s JOIN public.treatment_executions e ON e.tenant_id = s.tenant_id AND e.id = s.reserved_execution_id
              WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'reserved' AND e.state IN ('started','paused')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: session_in_treatment' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = pk.tenant_id AND x.id = pk.invoice_line_id FOR UPDATE;
  PERFORM 1 FROM public.package_sessions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id ORDER BY x.seq FOR UPDATE;
  PERFORM public.package_sync_vat(pk.tenant_id, pk.id, p_at);
  SELECT x.vat_reversed_amount INTO v_rev_before FROM public.packages x WHERE x.tenant_id = pk.tenant_id AND x.id = pk.id;
  v_paid := public.package_paid(pk);
  SELECT coalesce(sum(s.allocated_value), 0), coalesce(sum(s.vat_recognised_amount), 0) INTO v_redeemed, v_redeemed_vat
    FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'redeemed';
  v_unused := greatest(0, v_paid - v_redeemed);
  v_remainder := greatest(0, l.line_total - l.cancelled_amount - public.kasir_line_paid(l.tenant_id, l.id));
  -- Unredeemed sessions' substitution difference lines: unpaid remainder cancelled, real money paid moved with the rest.
  v_sub_paid := 0;
  FOR sl IN SELECT x.* FROM (SELECT d.id FROM -- the sessions of this package, their changes, the lines of those: each by its key, never the bill lines of the clinic
                              (SELECT s.id FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state <> 'redeemed' OFFSET 0) s
                              CROSS JOIN LATERAL (SELECT u.id FROM public.package_substitutions u WHERE u.tenant_id = pk.tenant_id AND u.session_id = s.id AND u.package_id = pk.id OFFSET 0) u
                              CROSS JOIN LATERAL (SELECT y.id FROM public.invoice_lines y WHERE y.tenant_id = pk.tenant_id AND y.substitution_id = u.id OFFSET 0) d OFFSET 0) k
              JOIN public.invoice_lines x ON x.tenant_id = pk.tenant_id AND x.id = k.id
             WHERE (SELECT i.state FROM public.invoices i WHERE i.tenant_id = x.tenant_id AND i.id = x.invoice_id) = 'issued' ORDER BY x.id FOR UPDATE OF x LOOP
    -- T-078 (r1 #4): only the value not already moved (a refund) nor reserved by a pending cash refund; VAT in proportion.
    v_sub_move := greatest(0, public.kasir_line_paid(sl.tenant_id, sl.id) - sl.moved_to_balance - public.refund_reserved(sl.tenant_id, sl.id));
    v_sub_vat := least(sl.vat_recognised_amount - sl.vat_reversed_amount,
                       CASE WHEN sl.line_total = 0 THEN 0 ELSE (sl.vat_recognised_amount * v_sub_move) / sl.line_total END);
    UPDATE public.invoice_lines SET cancelled_amount = greatest(0, sl.line_total - public.kasir_line_paid(sl.tenant_id, sl.id)),
           moved_to_balance = sl.moved_to_balance + v_sub_move,
           vat_reversed_amount = sl.vat_reversed_amount + v_sub_vat,
           vat_reversed_at = CASE WHEN sl.vat_reversed_amount + v_sub_vat > 0 THEN coalesce(sl.vat_reversed_at, p_at) END
     WHERE tenant_id = sl.tenant_id AND id = sl.id;
    IF v_sub_vat > 0 THEN
      INSERT INTO public.vat_events (tenant_id, branch_id, object_kind, object_id, delta, effective_at, cause, source_id)
      VALUES (sl.tenant_id, pk.sold_branch_id, 'line', sl.id, -v_sub_vat, p_at, 'package_close_line', pk.id);
    END IF;
    v_sub_paid := v_sub_paid + v_sub_move;
  END LOOP;
  UPDATE public.package_sessions SET state = 'closed', reserved_visit_id = NULL, reserved_execution_id = NULL, beneficiary_patient_id = NULL, version = version + 1
   WHERE tenant_id = pk.tenant_id AND package_id = pk.id AND state IN ('available','reserved');
  IF v_remainder > 0 THEN
    UPDATE public.invoice_lines SET cancelled_amount = v_remainder WHERE tenant_id = l.tenant_id AND id = l.id;
  END IF;
  -- T-081 (BILL-36, r1 P1-2): nothing paid → the line is removed (released; a void has already released its uses as void before
  -- calling here, so the release below is then a no-op); paid → settled
  -- (consumed), and an unredeemed paid package cancelled is the purchase refunded in full (released).
  IF public.kasir_line_paid(l.tenant_id, l.id) = 0 THEN
    PERFORM public.promo_release(l.tenant_id, l.id, 'reserved', 'removed');
  ELSE
    PERFORM public.promo_usage_sync(l.tenant_id, l.id);
    IF p_state = 'cancelled' AND p_reason IS DISTINCT FROM 'invoice_void' AND v_redeemed = 0 THEN
      PERFORM public.promo_release(l.tenant_id, l.id, 'consumed', 'refunded_full');
    END IF;
  END IF;
  UPDATE public.payment_charges SET state = 'cancelled' WHERE tenant_id = pk.tenant_id AND invoice_id = pk.invoice_id AND state = 'pending';
  UPDATE public.packages SET state = p_state, closed_at = p_at, closed_by = p_staff, closed_as = p_role, close_reason = p_reason,
         paid_unused_moved = v_unused + v_sub_paid, remainder_cancelled = v_remainder,
         vat_reversed_amount = greatest(vat_reversed_amount, l.vat_recognised_amount - v_redeemed_vat),
         vat_reversed_at = CASE WHEN greatest(vat_reversed_amount, l.vat_recognised_amount - v_redeemed_vat) > 0 THEN coalesce(vat_reversed_at, p_at) END
   WHERE tenant_id = pk.tenant_id AND id = pk.id;
  IF greatest(v_rev_before, l.vat_recognised_amount - v_redeemed_vat) - v_rev_before > 0 THEN
    INSERT INTO public.vat_events (tenant_id, branch_id, object_kind, object_id, delta, effective_at, cause, source_id)
    VALUES (pk.tenant_id, pk.sold_branch_id, 'package', pk.id, -(greatest(v_rev_before, l.vat_recognised_amount - v_redeemed_vat) - v_rev_before), p_at, 'package_close_package', pk.id);
  END IF;
  IF v_unused + v_sub_paid > 0 THEN
    PERFORM public.balance_post(pk.tenant_id, pk.patient_id, pk.sold_branch_id, CASE WHEN p_state = 'expired' THEN 'from_expiry' ELSE 'from_cancel' END,
                                v_unused + v_sub_paid, jsonb_build_object('source_kind', 'package', 'source_id', pk.id), 'package_close:' || pk.id::text, p_staff, p_role);
  END IF;
  -- T-079 (PR-12, r1 P1-2): a package cancelled (not by an invoice void) with nothing redeemed is a refund of the purchase.
  IF p_state = 'cancelled' AND p_reason IS DISTINCT FROM 'invoice_void' AND v_redeemed = 0 THEN
    PERFORM public.consultation_controls_cancel(pk.tenant_id, pk.invoice_line_id, NULL);
    v_fee := public.consultation_recharge_due(pk.tenant_id, pk.invoice_line_id, NULL);
    IF v_fee.id IS NOT NULL THEN
      PERFORM 1 FROM public.visits x WHERE x.tenant_id = v_fee.tenant_id AND x.id = v_fee.visit_id FOR UPDATE;
      PERFORM public.consultation_recharge(v_fee, 'package', pk.id, v_unused + v_sub_paid, p_staff, p_role);
    END IF;
  END IF;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (pk.tenant_id, pk.sold_branch_id, CASE WHEN p_state = 'expired' THEN 'PackageExpired' ELSE 'PackageCancelled' END, 'package', pk.id, p_staff, p_role,
          jsonb_build_object('package_id', pk.id, 'patient_id', pk.patient_id))
  RETURNING id INTO v_event;
  RETURN jsonb_build_object('package_id', pk.id, 'state', p_state, 'to_balance', v_unused + v_sub_paid, 'cancelled', v_remainder);
END
$$;
--> statement-breakpoint
-- (5) What keeps an overdue package open (0297), in one place: asked before the lock to choose, and again after it.
CREATE FUNCTION public.package_expiry_held(pk public.packages) RETURNS boolean
 LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id
                    AND ((SELECT e.state FROM public.treatment_executions e WHERE e.tenant_id = s.tenant_id AND e.id = s.reserved_execution_id) IN ('started','paused')
                      -- a session reserved on a visit that opened in time keeps the package until that visit closes
                      OR s.state = 'reserved' AND (SELECT v.closed_at IS NULL AND v.checked_in_at < public.package_ends_at(pk) FROM public.visits v WHERE v.tenant_id = s.tenant_id AND v.id = s.reserved_visit_id)))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_expiry_held(public.packages) FROM PUBLIC;
--> statement-breakpoint
-- One portion of the scan of 0297: the caller commits between two, so the clinic's lock is free again. n: closed; more: call again.
CREATE FUNCTION public.package_expiry_scan_tenant(p_tenant uuid, p_today date, p_limit integer, OUT n integer, OUT more boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '15s'
AS $function$
DECLARE
  c record;
  pk public.packages;
  v_seen integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the expiry scan runs unbound' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 THEN RAISE EXCEPTION 'ERR_INVALID_INPUT: limit' USING ERRCODE = '22023'; END IF;
  n := 0;
  -- in order of their end; what is held is left out before the count, so a full portion always means that there may be more, and each next one goes further
  FOR c IN SELECT o.tenant_id, o.id, o.due FROM (
           SELECT x.tenant_id, x.id, x AS pk, coalesce((p_today + 1)::timestamp AT TIME ZONE b.timezone, clock_timestamp()) AS due FROM public.packages x JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.sold_branch_id
            WHERE x.tenant_id = p_tenant AND x.state = 'active'
              AND x.validity_end <= coalesce((p_today + 1)::timestamp AT TIME ZONE b.timezone, clock_timestamp())
            ORDER BY x.validity_end, x.id OFFSET 0) o
            WHERE public.package_ends_at(o.pk) <= o.due -- the last day is over
              AND NOT public.package_expiry_held(o.pk) LIMIT p_limit LOOP
    v_seen := v_seen + 1;
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || c.tenant_id::text, 0));
    SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = c.tenant_id AND x.id = c.id FOR UPDATE;
    CONTINUE WHEN pk.state <> 'active' OR public.package_ends_at(pk) > c.due -- extended while this waited
      OR public.package_expiry_held(pk);
    PERFORM public.package_close_do(pk, 'expired', 'validity_end', pk.created_by, pk.created_as, clock_timestamp());
    PERFORM public.package_audit_service(pk.tenant_id, 'money_correction', 'package', pk.id, 'success', 'package_expired');
    n := n + 1;
  END LOOP;
  more := v_seen = p_limit;
  IF more THEN RETURN; END IF; -- the notices once, after the last portion
  -- 0225: the manager of the selling branch hears once that a package with unused sessions ends within 14 days (again after an extension)
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
  SELECT w.tenant_id, 'package_ending', 'manager', w.sold_branch_id, 'package', w.id
    FROM public.packages w JOIN public.branches b ON b.tenant_id = w.tenant_id AND b.id = w.sold_branch_id
    JOIN public.tenants_registry t ON t.id = w.tenant_id AND t.lifecycle_state IN ('onboarding','live','suspended')
   WHERE w.tenant_id = p_tenant AND w.state = 'active' AND w.validity_end < coalesce((p_today + 1)::timestamp AT TIME ZONE b.timezone, clock_timestamp()) + interval '16 days'
     AND public.package_last_day(w) BETWEEN coalesce(p_today, (clock_timestamp() AT TIME ZONE b.timezone)::date) AND coalesce(p_today, (clock_timestamp() AT TIME ZONE b.timezone)::date) + 14
     AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = w.tenant_id AND s.package_id = w.id AND s.state IN ('available','reserved'))
     AND NOT EXISTS (SELECT 1 FROM public.notifications e WHERE e.tenant_id = w.tenant_id AND e.type = 'package_ending' AND e.subject_id = w.id
                        AND e.created_at > coalesce((SELECT max(x.created_at) FROM public.package_extensions x WHERE x.tenant_id = w.tenant_id AND x.package_id = w.id AND x.kind <> 'restore'), '-infinity'));
END
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_expiry_scan_tenant(uuid, date, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_expiry_scan_tenant(uuid, date, integer) TO clinic_app;
--> statement-breakpoint
-- the whole clinic in one transaction, for the application before this one
CREATE OR REPLACE FUNCTION public.package_expiry_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '15s'
AS $function$
DECLARE
  r record;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the expiry scan runs unbound' USING ERRCODE = '42501';
  END IF;
  LOOP
    SELECT x.n, x.more INTO r FROM public.package_expiry_scan_tenant(p_tenant, p_today, 1000) x;
    v_n := v_n + r.n;
    EXIT WHEN NOT r.more;
  END LOOP;
  RETURN v_n;
END
$function$;
