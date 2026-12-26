-- 0478_money_pages_once: u-close-money (MW-5). Expand-only; R3 money, REVIEW_REQUIRED.
-- MW-5: Ringkasan Owner and Ringkasan Keuangan read the same past several times per page. Nothing is stored and no figure changes (DEC-121 stands):
-- one reader answers what several calls answered. Expand only: no signature changes, the readers of the older application keep their answers.
-- report_sale_facts of one period: the four sources by an index range instead of the whole history
CREATE FUNCTION public.report_sale_facts_between(p_tenant uuid, p_from date, p_to date)
 RETURNS TABLE(kind text, invoice_id uuid, branch_id uuid, patient_id uuid, day date, at timestamp with time zone, issued_by uuid, state text, amount bigint, why text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  -- w: the coarse instants of kpi_k2_facts (0186), an index range; the exact local day decides below
  WITH w AS (SELECT CASE WHEN isfinite(p_from) THEN (p_from - 1)::timestamp AT TIME ZONE 'UTC' ELSE '-infinity' END AS lo,
                    CASE WHEN isfinite(p_to) THEN (p_to + 2)::timestamp AT TIME ZONE 'UTC' ELSE 'infinity' END AS hi)
  SELECT x.* FROM (
  -- one row per invoice (issued or void) with its sale value at issue (void → 0: excluded entirely, as K3)
  SELECT 'invoice', i.id, i.branch_id, public.patient_canonical(p_tenant, i.patient_id), public.tax_local_date(p_tenant, i.issued_at, i.branch_id),
         i.issued_at, i.issued_by, i.state,
         CASE WHEN i.state = 'issued' THEN coalesce((SELECT sum(l.line_total - l.vat_amount) FROM public.invoice_lines l
                                                   WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), 0) ELSE 0 END::bigint, NULL::text
    FROM w JOIN public.invoices i ON i.tenant_id = p_tenant AND i.state IN ('issued','void') AND i.issued_at >= w.lo AND i.issued_at <= w.hi
  UNION ALL
  SELECT 'reduction', i.id, l.branch_id, public.patient_canonical(p_tenant, i.patient_id), public.tax_local_date(p_tenant, r.paid_at, l.branch_id),
         r.paid_at, NULL, NULL, (r.amount - r.vat_reversed)::bigint, 'refund'
    FROM public.refunds r JOIN public.invoice_lines l ON l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id
    JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
   CROSS JOIN w WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND r.paid_at >= w.lo AND r.paid_at <= w.hi
  UNION ALL
  -- P05: the unpaid part of an item taken off the bill was never sold (its paid part is the refund above); the reason keeps the word the older application reads
  SELECT 'reduction', i.id, l.branch_id, public.patient_canonical(p_tenant, i.patient_id), public.tax_local_date(p_tenant, t.taken_at, l.branch_id),
         t.taken_at, NULL, NULL, ((t.cancelled_amount * (l.line_total - l.vat_amount)) / l.line_total)::bigint, 'cancelled_unpaid_package'
    FROM public.invoice_line_take_offs t JOIN public.invoice_lines l ON l.tenant_id = t.tenant_id AND l.id = t.invoice_line_id
    JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
   CROSS JOIN w WHERE t.tenant_id = p_tenant AND l.line_total > 0 AND t.taken_at >= w.lo AND t.taken_at <= w.hi
  UNION ALL
  SELECT 'reduction', i.id, pk.sold_branch_id, public.patient_canonical(p_tenant, i.patient_id), public.tax_local_date(p_tenant, pk.closed_at, pk.sold_branch_id),
         pk.closed_at, NULL, NULL, ((pk.remainder_cancelled * (l.line_total - l.vat_amount)) / l.line_total)::bigint, 'cancelled_unpaid_package'
    FROM public.packages pk JOIN public.invoice_lines l ON l.tenant_id = pk.tenant_id AND l.id = pk.invoice_line_id
    JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
   CROSS JOIN w WHERE pk.tenant_id = p_tenant AND pk.remainder_cancelled > 0 AND l.line_total > 0 AND pk.closed_at >= w.lo AND pk.closed_at <= w.hi) x(kind, invoice_id, branch_id, patient_id, day, at, issued_by, state, amount, why)
   WHERE x.day BETWEEN p_from AND p_to
$function$
;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.report_sale_facts_between(uuid, date, date) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.report_sale_facts(p_tenant uuid)
 RETURNS TABLE(kind text, invoice_id uuid, branch_id uuid, patient_id uuid, day date, at timestamp with time zone, issued_by uuid, state text, amount bigint, why text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT * FROM public.report_sale_facts_between(p_tenant, '-infinity', 'infinity')
$function$
;--> statement-breakpoint
-- 0130 + the period handed to the facts
CREATE OR REPLACE FUNCTION public.report_k20(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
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
    WITH f AS (SELECT * FROM public.report_sale_facts_between(a.tenant_id, p_from, p_to) x
                WHERE (a.branch_id IS NULL OR x.branch_id = a.branch_id))
    SELECT jsonb_build_object('kpi', 'k20', 'from', p_from, 'to', p_to, 'branch_id', a.branch_id, 'as_of', clock_timestamp(),
      'invoices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.invoice_id, 'branch_id', f.branch_id, 'day', f.day, 'state', f.state, 'sale_value', f.amount)
                                             ORDER BY f.day, f.invoice_id) FROM f WHERE f.kind = 'invoice'), '[]'::jsonb),
      'reductions', coalesce((SELECT jsonb_agg(jsonb_build_object('invoice_id', f.invoice_id, 'branch_id', f.branch_id, 'day', f.day, 'amount', f.amount, 'why', f.why)
                                               ORDER BY f.day, f.invoice_id) FROM f WHERE f.kind = 'reduction'), '[]'::jsonb)));
END
$function$
;--> statement-breakpoint
-- 0269 + packages_expiring_30
CREATE OR REPLACE FUNCTION public.subledger_rollforward(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
AS $function$
DECLARE
  a record := public.subledger_actor(ARRAY['owner','finance','auditor'], p_branch);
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
  CREATE TEMP TABLE IF NOT EXISTS pg_temp.sl_sum (ledger text, term text, branch_id uuid, dim text, object_id uuid, early boolean, split_spend boolean, amount bigint) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS pg_temp.sl_res (ledger text, day date) ON COMMIT DROP;
  TRUNCATE pg_temp.sl_sum;
  TRUNCATE pg_temp.sl_res;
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
       z AS (INSERT INTO pg_temp.sl_res SELECT m.ledger, max(m.res) FROM m WHERE m.res IS NOT NULL GROUP BY m.ledger)
  INSERT INTO pg_temp.sl_sum SELECT m.ledger, m.term, m.branch_id, m.dim, m.object_id, m.early, m.split_spend, m.amount FROM m WHERE m.upto;
  SELECT coalesce(jsonb_object_agg(l.ledger, jsonb_build_object(
           'opening', l.opening, 'closing', l.closing,
           -- (D-C1 / Panel 2 R1) a ledger whose objects carry a pre-cutover residue claims an opening / closing only once every residue row of
           -- the view is inside it — by each row's OWN local date (its object's branch time zone; Sol r2 #2); without a residue every date is
           -- exact
           'closing_complete', NOT (l.res_last IS NOT NULL AND l.res_last > p_to), 'opening_complete', NOT (l.res_last IS NOT NULL AND l.res_last >= p_from),
           'known_before_cutover', CASE WHEN l.res_last IS NOT NULL AND l.res_last > p_to THEN l.closing END,
           'terms', coalesce((SELECT jsonb_object_agg(t.term, t.amount) FROM (SELECT m.term, sum(m.amount)::bigint amount FROM pg_temp.sl_sum m
                                                                            WHERE m.ledger = l.ledger AND NOT m.early GROUP BY m.term) t), '{}'::jsonb),
           'by_dim', coalesce((SELECT jsonb_object_agg(t.dim, t.amount) FROM (SELECT m.dim, sum(m.amount)::bigint amount FROM pg_temp.sl_sum m
                                                                             WHERE m.ledger = l.ledger AND m.dim IS NOT NULL AND l.ledger IN ('cash_bank','gateway_clearing','commission_payable','staff_receivable')
                                                                             GROUP BY m.dim) t), '{}'::jsonb),
           'by_branch', coalesce((SELECT jsonb_object_agg(coalesce(t.branch_id::text, '-'), t.amount) FROM (SELECT m.branch_id, sum(m.amount)::bigint amount FROM pg_temp.sl_sum m
                                                                               WHERE m.ledger = l.ledger GROUP BY m.branch_id) t), '{}'::jsonb))), '{}'::jsonb)
    INTO v_ledgers
    FROM (SELECT x.ledger, coalesce(sum(m.amount) FILTER (WHERE m.early), 0)::bigint opening, coalesce(sum(m.amount), 0)::bigint closing,
                 (SELECT z.day FROM pg_temp.sl_res z WHERE z.ledger = x.ledger) res_last
            FROM unnest(ARRAY['cash_bank','gateway_clearing','paid_not_delivered','receivables','patient_balance','package_liability','inter_branch',
                              'booking_dp','commission_payable','vat'] || CASE WHEN v_split THEN ARRAY['staff_receivable'] ELSE '{}'::text[] END) x(ledger)
            LEFT JOIN pg_temp.sl_sum m ON m.ledger = x.ledger GROUP BY x.ledger) l;
  -- independent checks at p_to (plan r5 §2.5); each comparator returns its mismatches
  v_checks := jsonb_build_object(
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
                LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM pg_temp.sl_sum m WHERE m.split_spend GROUP BY m.object_id) sp ON sp.object_id = ac.account_id) st
        LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM pg_temp.sl_sum m WHERE m.ledger = 'patient_balance' GROUP BY m.object_id) lg ON lg.object_id = st.account_id)
      ELSE jsonb_build_object('level', 'identity') END,
    -- stored historical stock: Σ vat_base of deposits received ≤ p_to and undecided or decided after; per deposit vs the ledger
    'booking_dp', CASE WHEN p_branch IS NULL THEN (SELECT jsonb_build_object('level', 'stored_stock', 'expected', coalesce(sum(CASE WHEN d.decided_at IS NULL OR d.decided_at >= coalesce((v_ends ->> d.branch_id::text)::timestamptz, v_end) THEN d.vat_base ELSE 0 END), 0)::bigint,
        'mismatches', count(*) FILTER (WHERE (CASE WHEN d.decided_at IS NULL OR d.decided_at >= coalesce((v_ends ->> d.branch_id::text)::timestamptz, v_end) THEN d.vat_base ELSE 0 END)
                                              <> coalesce(lg.v, 0)))
        FROM public.booking_deposits d LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM pg_temp.sl_sum m WHERE m.ledger = 'booking_dp' GROUP BY m.object_id) lg ON lg.object_id = d.id WHERE d.tenant_id = a.tenant_id AND d.received_at < coalesce((v_ends ->> d.branch_id::text)::timestamptz, v_end))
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
        LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM pg_temp.sl_sum m WHERE m.ledger = 'receivables' GROUP BY m.object_id) lg ON lg.object_id = o.id),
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
                               OR o.object_kind = 'line' AND o.object_id IN (SELECT l2.id FROM public.invoice_lines l2 JOIN public.package_substitutions u2 ON u2.tenant_id = l2.tenant_id AND u2.id = l2.substitution_id WHERE u2.package_id = p.id))) inc,
                     CASE WHEN p.state <> 'active' THEN 0 ELSE
                       public.package_paid(p)
                       - CASE WHEN i.is_pkp_at_issue THEN l.vat_recognised_amount - p.vat_reversed_amount
                                 - coalesce((SELECT sum(ss.vat_recognised_amount) FROM public.package_sessions ss WHERE ss.tenant_id = p.tenant_id AND ss.package_id = p.id AND ss.state = 'redeemed'), 0)
                              ELSE 0 END
                       - coalesce((SELECT sum(ss.allocated_value) FROM public.package_sessions ss WHERE ss.tenant_id = p.tenant_id AND ss.package_id = p.id AND ss.state = 'redeemed'), 0)
                       + coalesce((SELECT sum(public.kasir_line_paid(dl.tenant_id, dl.id) - dl.moved_to_balance - (dl.vat_recognised_amount - dl.vat_reversed_amount))
                                     FROM public.invoice_lines dl JOIN public.package_substitutions u ON u.tenant_id = dl.tenant_id AND u.id = dl.substitution_id
                                     JOIN public.package_sessions ss ON ss.tenant_id = u.tenant_id AND ss.id = u.session_id
                                    WHERE u.package_id = p.id AND ss.state <> 'redeemed'), 0) END expect_v
                FROM public.packages p JOIN public.invoice_lines l ON l.tenant_id = p.tenant_id AND l.id = p.invoice_line_id
                JOIN public.invoices i ON i.tenant_id = p.tenant_id AND i.id = p.invoice_id
                LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM pg_temp.sl_sum m WHERE m.ledger = 'package_liability' GROUP BY m.object_id) lg ON lg.object_id = p.id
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
                     coalesce((SELECT sum(m.amount) FROM pg_temp.sl_sum m WHERE m.ledger = 'commission_payable' AND m.dim = st.staff_id::text), 0)
                       - coalesce((SELECT sum(m.amount) FROM pg_temp.sl_sum m WHERE m.ledger = 'staff_receivable' AND m.dim = st.staff_id::text), 0) ledger_v,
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
                           <> coalesce((SELECT sum(m.amount) FROM pg_temp.sl_sum m WHERE m.ledger IN ('cash_bank','gateway_clearing') AND m.term = 'receipt'), 0))
        FROM public.payments y LEFT JOIN (SELECT x.payment_id, sum(x.amount) s FROM public.payment_allocations x WHERE x.tenant_id = a.tenant_id GROUP BY x.payment_id) al ON al.payment_id = y.id
       WHERE y.tenant_id = a.tenant_id AND NOT y.is_simulated AND y.received_at < coalesce((v_ends ->> y.branch_id::text)::timestamptz, v_end) AND (p_branch IS NULL OR y.branch_id = p_branch)),
    'inter_branch', jsonb_build_object('level', 'identity', 'expected', 0),
    'cash_bank', jsonb_build_object('level', 'identity'), 'gateway_clearing', jsonb_build_object('level', 'identity'),
    'paid_not_delivered', jsonb_build_object('level', 'identity'), 'vat', jsonb_build_object('level', 'identity'))
    -- P11: per person, corrections of paid commission that no paid batch holds yet, plus what the paid lines left open, less the decisions
    || CASE WHEN v_split AND p_branch IS NULL AND v_first > clock_timestamp() THEN jsonb_build_object('staff_receivable', (SELECT jsonb_build_object('level', 'object', 'checked', count(*), 'mismatches', count(*) FILTER (WHERE r.ledger_v <> r.expect_v))
        FROM (SELECT coalesce((SELECT sum(m.amount) FROM pg_temp.sl_sum m WHERE m.ledger = 'staff_receivable' AND m.dim = st.staff_id::text), 0) ledger_v,
                     coalesce((SELECT -sum(x.amount) FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id AND x.staff_id = st.staff_id AND (x.after_payout OR public.commission_entitlement_paid(x.tenant_id, x.entitlement_id))
                                AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i JOIN public.payout_batches pb ON pb.tenant_id = i.tenant_id AND pb.id = i.batch_id AND pb.state = 'paid' WHERE i.tenant_id = x.tenant_id AND i.adjustment_id = x.id)), 0)
                     + coalesce((SELECT sum(bl.carry_forward_out - bl.carry_forward_in) FROM public.payout_batch_lines bl JOIN public.payout_batches pb ON pb.tenant_id = bl.tenant_id AND pb.id = bl.batch_id AND pb.state = 'paid'
                                  WHERE bl.tenant_id = a.tenant_id AND bl.staff_id = st.staff_id), 0)
                     - coalesce((SELECT sum(de.amount) FROM public.staff_debt_entries de WHERE de.tenant_id = a.tenant_id AND de.staff_id = st.staff_id), 0)
                     - coalesce((SELECT sum(sr.amount) FROM public.staff_commission_receivables sr WHERE sr.tenant_id = a.tenant_id AND sr.staff_id = st.staff_id AND sr.state <> 'open' AND sr.closed_as IS NULL), 0) expect_v
                FROM (SELECT DISTINCT x.staff_id FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id) st) r)) ELSE '{}'::jsonb END;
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
    -- the expiry slice of K5 (dashboard_kpi k5, packages_expiring_30) from the same movements, so a page that shows both reads the sub-ledger once
    'packages_expiring_30', (SELECT coalesce(sum(m.amount), 0)::bigint FROM pg_temp.sl_sum m JOIN public.packages pk ON pk.tenant_id = a.tenant_id AND pk.id = m.object_id
        WHERE m.ledger = 'package_liability' AND pk.state = 'active'
          AND public.tax_local_date(a.tenant_id, pk.validity_end, pk.sold_branch_id) > p_to AND public.tax_local_date(a.tenant_id, pk.validity_end, pk.sold_branch_id) <= p_to + 30),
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
    'staff', coalesce((SELECT jsonb_object_agg(s.id, s.display_name) FROM public.staff s WHERE s.tenant_id = a.tenant_id
                         AND s.id::text IN (SELECT m.dim FROM pg_temp.sl_sum m WHERE m.ledger IN ('commission_payable','staff_receivable'))), '{}'::jsonb),
    'aging', CASE WHEN v_end > clock_timestamp() THEN (SELECT jsonb_build_object(
        'd0_30', coalesce(sum(o) FILTER (WHERE age <= 30), 0), 'd31_60', coalesce(sum(o) FILTER (WHERE age BETWEEN 31 AND 60), 0),
        'd61_90', coalesce(sum(o) FILTER (WHERE age BETWEEN 61 AND 90), 0), 'd90', coalesce(sum(o) FILTER (WHERE age > 90), 0))
        FROM (SELECT r.amount - r.collected_amount - r.written_off_amount o, (p_to - public.tax_local_date(r.tenant_id, r.created_at, r.branch_id)) age
                FROM public.receivables r WHERE r.tenant_id = a.tenant_id AND r.state = 'open' AND (p_branch IS NULL OR r.branch_id = p_branch)) x) END);
END
$function$
;--> statement-breakpoint
-- K1 or K2 for each week of a trend, in one read; per week the total, by_dim and by_branch of dashboard_kpi
CREATE FUNCTION public.dashboard_kpi_weeks(p_kpi text, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
AS $function$
DECLARE
  -- the roles of dashboard_kpi for K1 and K2; a branch role gets its own branch
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','finance','auditor'], NULL);
BEGIN
  IF p_kpi IS NULL OR p_kpi NOT IN ('k1','k2') THEN RAISE EXCEPTION 'ERR_INVALID_INPUT: kpi' USING ERRCODE = '22023'; END IF;
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN (
    WITH f AS MATERIALIZED (
           SELECT (x.day - p_from) / 7 AS wk, x.branch_id, x.dim, sum(x.amount)::bigint AS amount
             FROM (SELECT k.branch_id, k.day, k.dim, k.amount FROM public.kpi_k1_facts(a.tenant_id, p_from, p_to) k WHERE p_kpi = 'k1'
                   UNION ALL
                   SELECT k.branch_id, k.day, k.dim, k.amount FROM public.kpi_k2_facts(a.tenant_id, p_from, p_to) k WHERE p_kpi = 'k2') x
            WHERE a.branch_id IS NULL OR x.branch_id = a.branch_id GROUP BY 1, 2, 3)
    SELECT jsonb_agg(jsonb_build_object('from', p_from + g.wk * 7, 'to', least(p_from + g.wk * 7 + 6, p_to),
             'total', (SELECT sum(f.amount) FROM f WHERE f.wk = g.wk),
             'by_dim', coalesce((SELECT jsonb_object_agg(d.dim, d.s) FROM (SELECT f.dim, sum(f.amount) s FROM f WHERE f.wk = g.wk GROUP BY f.dim) d), '{}'::jsonb),
             'by_branch', coalesce((SELECT jsonb_object_agg(b.k, b.d) FROM (SELECT coalesce(f.branch_id::text, '-') k, jsonb_object_agg(f.dim, f.amount) d
                                                                             FROM f WHERE f.wk = g.wk GROUP BY f.branch_id) b), '{}'::jsonb)) ORDER BY g.wk)
      FROM generate_series(0, (p_to - p_from) / 7) g(wk));
END
$function$
;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dashboard_kpi_weeks(text, date, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.dashboard_kpi_weeks(text, date, date) TO clinic_app;
