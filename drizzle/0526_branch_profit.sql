-- PF-4 (PR-59, PR-79): Laba per Cabang. What each branch kept per month over twelve months, read from the journal and from nothing else, so every column is the
-- ledger to the rupiah.
--   * expense_categories.meaning: the clinic's own category says once what it stands for in this report: 'salary' (Gaji), 'rent' (Sewa), 'clinic' (a cost of the
--     whole clinic, as advertising or software, shown beside the branches and never divided over them). The booking of an expense does not change.
--   * branch_profit: owner, finance and auditor. The months and the choice of official or preview entries are those of ledger_report (0261).
--   * pay_people: who only has a commission in a batch that was already paid apart is not a person of the sheet (the approval counted them).
-- Expand only: one nullable column, three functions replaced from their newest bodies, one new reader. Rollback: restore those bodies; the column stays unread.
-- Money, migration: REVIEW_REQUIRED.
ALTER TABLE "expense_categories" ADD COLUMN "meaning" text;--> statement-breakpoint
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_meaning_check" CHECK ("expense_categories"."meaning" is null or "expense_categories"."meaning" in ('salary','rent','clinic'));--> statement-breakpoint

-- expense_category_save (from 0100): the category may carry its meaning ('' takes it away)
CREATE OR REPLACE FUNCTION public.expense_category_save(p_id uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','finance') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not manage expense categories' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('configuration') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: configuration is not available now' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'name' - 'active' - 'meaning' <> '{}'::jsonb
     OR length(btrim(coalesce(p ->> 'name', ''))) NOT BETWEEN 2 AND 60
     OR p ? 'active' AND jsonb_typeof(p -> 'active') IS DISTINCT FROM 'boolean'
     OR p ? 'meaning' AND coalesce(p ->> 'meaning', '?') NOT IN ('', 'salary', 'rent', 'clinic') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: category' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.expense_categories c WHERE c.tenant_id = a.tenant_id AND lower(c.name) = lower(btrim(p ->> 'name'))
               AND c.id IS DISTINCT FROM p_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: category_name_taken' USING ERRCODE = '55000';
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.expense_categories (tenant_id, name, active, meaning, created_by, updated_by)
    VALUES (a.tenant_id, btrim(p ->> 'name'), coalesce((p ->> 'active')::boolean, true), NULLIF(p ->> 'meaning', ''), a.staff_id, a.staff_id) RETURNING id INTO v_id;
  ELSE
    UPDATE public.expense_categories SET name = btrim(p ->> 'name'), active = coalesce((p ->> 'active')::boolean, active),
           meaning = CASE WHEN p ? 'meaning' THEN NULLIF(p ->> 'meaning', '') ELSE meaning END, updated_by = a.staff_id,
           updated_at = clock_timestamp()
     WHERE tenant_id = a.tenant_id AND id = p_id RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: category not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  PERFORM public.audit_append('settings_change', 'expense_category', v_id, 'success', 'expense_category_saved');
  RETURN v_id;
END
$$;--> statement-breakpoint

-- expenses_list (from 0318): a category says its meaning
CREATE OR REPLACE FUNCTION public.expenses_list(p_branch uuid, p_from date, p_to date, p_category uuid DEFAULT NULL, p_funding text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.expense_reader(p_branch);
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 OR p_funding IS NOT NULL AND p_funding NOT IN ('petty_cash','cash','bank','unpaid') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'branch_id', a.branch_id,
    'can_record', a.role IN ('owner','finance','manager'), 'can_reverse', a.role IN ('owner','finance'), 'can_categories', a.role IN ('owner','finance'),
    'categories', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'active', c.active, 'meaning', c.meaning) ORDER BY c.name)
                             FROM public.expense_categories c WHERE c.tenant_id = a.tenant_id), '[]'::jsonb),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name) FROM public.branches b
                           WHERE b.tenant_id = a.tenant_id AND (a.role <> 'manager' OR b.id = a.branch_id)), '[]'::jsonb),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'business_date', e.business_date, 'branch', jsonb_build_object('id', b.id, 'name', b.name),
                        'category', jsonb_build_object('id', c.id, 'name', c.name), 'description', e.description, 'funding', e.funding, 'amount', e.amount,
                        'state', e.state, 'has_receipt', e.receipt_content IS NOT NULL, 'receipt_file_name', e.receipt_file_name, 'receipt_media_type', e.receipt_media_type,
                        'supplier', CASE WHEN s.id IS NULL THEN NULL ELSE jsonb_build_object('id', s.id, 'name', s.name) END,
                        'payable', CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object('invoice_id', i.id, 'number', i.number, 'state', i.state,
                                      'due_date', i.due_date, 'paid', i.paid_amount, 'credited', i.credited_amount) END,
                        'recorded_at', e.recorded_at, 'recorded_as', e.recorded_as,
                        'recorded_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = e.tenant_id AND st.id = e.recorded_by))
                        ORDER BY e.business_date DESC, e.recorded_at DESC)
                       FROM public.expenses e
                       JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
                       JOIN public.expense_categories c ON c.tenant_id = e.tenant_id AND c.id = e.category_id
                       LEFT JOIN public.suppliers s ON s.tenant_id = e.tenant_id AND s.id = e.supplier_id
                       LEFT JOIN public.supplier_invoices i ON i.tenant_id = e.tenant_id AND i.expense_id = e.id
                      WHERE e.tenant_id = a.tenant_id AND e.business_date BETWEEN p_from AND p_to
                        AND (a.branch_id IS NULL OR e.branch_id = a.branch_id)
                        AND (p_category IS NULL OR e.category_id = p_category) AND (p_funding IS NULL OR e.funding = p_funding)), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- pay_people (from 0500): without who only has a commission that was already paid apart
CREATE OR REPLACE FUNCTION public.pay_people(p_tenant uuid, p_key text, p_staff uuid)
RETURNS TABLE (staff_id uuid, shifts integer, seat bigint, seat_paid bigint, correction bigint, bonus bigint, addition bigint, deduction bigint, tax bigint, earned bigint, commission bigint, withheld bigint, total bigint, typed boolean, waits boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH sh AS (SELECT s.id, s.state, s.batch_apart FROM public.pay_sheets s WHERE s.tenant_id = p_tenant AND s.period_key = p_key),
  b AS (SELECT x.id, x.state, CASE WHEN (SELECT sh.state FROM sh) <> 'draft' THEN (SELECT sh.batch_apart FROM sh) ELSE x.state = 'paid' END AS apart FROM public.payout_batches x WHERE x.tenant_id = p_tenant AND x.id = public.pay_batch(p_tenant, p_key)),
  seats AS (
    SELECT x.for_period, x.staff_id, x.shifts, x.seat, x.paid FROM public.pay_seats x JOIN sh ON sh.id = x.sheet_id AND sh.state <> 'draft' WHERE x.tenant_id = p_tenant AND (p_staff IS NULL OR x.staff_id = p_staff)
    UNION ALL
    SELECT x.for_period, x.staff_id, x.shifts, x.seat, x.paid FROM public.pay_seat_rows(p_tenant, CASE WHEN EXISTS (SELECT 1 FROM sh WHERE sh.state <> 'draft') THEN NULL ELSE p_key END, p_staff) x
  ), s AS (
    SELECT seats.staff_id, sum(seats.shifts) FILTER (WHERE seats.for_period = p_key)::integer AS n, sum(seats.seat) FILTER (WHERE seats.for_period = p_key)::bigint AS seat,
           sum(seats.paid) FILTER (WHERE seats.for_period = p_key)::bigint AS paid, sum(seats.paid) FILTER (WHERE seats.for_period <> p_key)::bigint AS fix FROM seats GROUP BY 1
  ), i AS (
    SELECT x.staff_id, coalesce(sum(x.amount) FILTER (WHERE x.kind = 'bonus'), 0)::bigint AS bonus, coalesce(sum(x.amount) FILTER (WHERE x.kind = 'addition'), 0)::bigint AS addition,
           coalesce(sum(x.amount) FILTER (WHERE x.kind = 'deduction'), 0)::bigint AS deduction, coalesce(sum(x.amount) FILTER (WHERE x.kind = 'tax'), 0)::bigint AS tax
      FROM public.pay_items x JOIN sh ON sh.id = x.sheet_id WHERE x.tenant_id = p_tenant AND x.voided_at IS NULL AND (p_staff IS NULL OR x.staff_id = p_staff) GROUP BY 1
  ), l AS (
    SELECT y.staff_id, y.gross - coalesce(y.lowered, 0) AS earned, y.net_payable, b.apart, (SELECT t.withheld FROM public.payout_batch_taxes t WHERE t.tenant_id = y.tenant_id AND t.batch_id = y.batch_id AND t.staff_id = y.staff_id) AS withheld
      FROM public.payout_batch_lines y JOIN b ON b.id = y.batch_id AND b.state IN ('approved','paid') WHERE y.tenant_id = p_tenant AND (p_staff IS NULL OR y.staff_id = p_staff)
  ), z AS (
    SELECT k.staff_id, coalesce(s.n, 0) AS n, coalesce(s.seat, 0) AS seat, coalesce(s.paid, 0) AS paid, coalesce(s.fix, 0) AS fix, coalesce(i.bonus, 0) AS bonus, coalesce(i.addition, 0) AS addition,
           coalesce(i.deduction, 0) AS deduction, coalesce(i.tax, 0) AS tax, coalesce(l.earned, 0) AS earned, coalesce(l.net_payable, 0) AS net, coalesce(l.withheld, 0) AS withheld, i.staff_id IS NOT NULL AS typed, coalesce(l.apart, false) AS apart,
           coalesce(s.paid, 0) + coalesce(s.fix, 0) + coalesce(i.bonus, 0) + coalesce(i.addition, 0) - coalesce(i.deduction, 0) - coalesce(i.tax, 0) + CASE WHEN l.apart THEN 0 ELSE coalesce(l.net_payable, 0) - coalesce(l.withheld, 0) END AS total
      FROM (SELECT s.staff_id FROM s UNION SELECT i.staff_id FROM i UNION SELECT l.staff_id FROM l) k
      LEFT JOIN s ON s.staff_id = k.staff_id LEFT JOIN i ON i.staff_id = k.staff_id LEFT JOIN l ON l.staff_id = k.staff_id
  )
  SELECT z.staff_id, z.n, z.seat, z.paid, z.fix, z.bonus, z.addition, z.deduction, z.tax, z.earned, z.net, z.withheld, z.total, z.typed, z.total < 0 AND NOT z.typed FROM z
   WHERE z.n <> 0 OR z.seat <> 0 OR z.paid <> 0 OR z.fix <> 0 OR z.typed OR (z.earned <> 0 OR z.net <> 0) AND NOT z.apart
$$;--> statement-breakpoint

-- The twelve months that end with p_to ('YYYY-MM'), one row per month, branch and kind. Income counts up, a cost counts up as a cost.
CREATE FUNCTION public.branch_profit(p_to text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
  s public.ledger_activations;
  v_from date;
  v_to date;
BEGIN
  IF a.role NOT IN ('owner','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the result of a branch' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_to, '') !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  v_to := (to_date(p_to || '-01', 'YYYY-MM-DD') + interval '1 month' - interval '1 day')::date;
  v_from := (to_date(p_to || '-01', 'YYYY-MM-DD') - interval '11 months')::date;
  SELECT * INTO s FROM public.ledger_activations x WHERE x.tenant_id = a.tenant_id;
  RETURN (
    WITH ln AS (
      SELECT to_char(public.ledger_booked_date(e.business_date, e.period, e.original_period), 'YYYY-MM') AS month, l.branch_id, c.key, c.label, c.class,
             CASE WHEN c.class = 'revenue' THEN l.credit - l.debit ELSE l.debit - l.credit END AS amount,
             CASE WHEN c.key = 'branch_expense' AND e.source_kind = 'expense' THEN e.source_id END AS expense_id
        FROM public.journal_entries e
        JOIN public.journal_lines l ON l.tenant_id = e.tenant_id AND l.entry_id = e.id
        JOIN public.ledger_accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id AND c.class IN ('revenue','expense')
       WHERE e.tenant_id = a.tenant_id AND public.ledger_booked_date(e.business_date, e.period, e.original_period) BETWEEN v_from AND v_to
         -- a month from the official start on shows the official entries alone, an earlier one stays a preview: ledger_report of that month
         AND (s.starts_on IS NULL OR public.ledger_booked_date(e.business_date, e.period, e.original_period) < s.starts_on OR public.ledger_official(e, s.starts_on, s.activated_at))),
    named AS (
      SELECT ln.month, ln.branch_id, ln.amount,
             CASE WHEN ln.key IN ('revenue_treatment','revenue_consultation') THEN 'treatment'
                  WHEN ln.key = 'revenue_product' THEN 'product'
                  WHEN ln.class = 'revenue' THEN 'other_income'
                  WHEN ln.key IN ('materials_cost','waste_expense') THEN 'materials'
                  WHEN ln.key IN ('cogs','purchase_price_variance') THEN 'goods'
                  WHEN ln.key = 'commission_expense' THEN 'commission'
                  WHEN ln.key = 'staff_pay_expense' THEN 'pay'
                  WHEN g.id IS NOT NULL THEN coalesce(g.meaning, 'category')
                  ELSE 'account' END AS kind,
             CASE WHEN g.id IS NOT NULL THEN g.name WHEN ln.key = 'branch_expense' THEN 'Selisih kas dan jurnal manual' ELSE ln.label END AS name
        FROM ln LEFT JOIN public.expenses x ON x.tenant_id = a.tenant_id AND x.id = ln.expense_id
        LEFT JOIN public.expense_categories g ON g.tenant_id = x.tenant_id AND g.id = x.category_id),
    sums AS (
      SELECT n.month, n.branch_id, n.kind, CASE WHEN n.kind IN ('category','clinic','account') THEN n.name END AS name, sum(n.amount)::bigint AS amount
        FROM named n GROUP BY 1, 2, 3, 4 HAVING sum(n.amount) <> 0)
    SELECT jsonb_build_object('from', to_char(v_from, 'YYYY-MM'), 'to', p_to, 'starts_on', s.starts_on,
      'closed', coalesce((SELECT jsonb_agg(p.period ORDER BY p.period) FROM public.ledger_periods p WHERE p.tenant_id = a.tenant_id AND p.period BETWEEN to_char(v_from, 'YYYY-MM') AND p_to), '[]'::jsonb),
      'meanings', coalesce((SELECT jsonb_agg(DISTINCT g.meaning) FROM public.expense_categories g WHERE g.tenant_id = a.tenant_id AND g.meaning IS NOT NULL), '[]'::jsonb),
      'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id) FROM public.branches b WHERE b.tenant_id = a.tenant_id), '[]'::jsonb),
      'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('month', x.month, 'branch', x.branch_id, 'kind', x.kind, 'name', x.name, 'amount', x.amount) ORDER BY x.month, x.kind, x.name) FROM sums x), '[]'::jsonb)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_profit(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_profit(text) TO clinic_app;
