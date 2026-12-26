-- 0623_branch_left_money: rcheckoffice (AU-people-settings-16). Tutup Cabang said nothing about refunds that wait and about cash that is still written down at the branch.
-- Body of 0588 with two more rows: refunds stop the closing (as a held deposit does), cash is told. Rollback: the body of 0588.
CREATE OR REPLACE FUNCTION public.branch_left(p_tenant uuid, p_branch uuid) RETURNS TABLE (kind text, n integer, later integer, stops boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH b AS (SELECT * FROM public.branches x WHERE x.tenant_id = p_tenant AND x.id = p_branch)
  SELECT 'appointments', count(*)::int, (count(*) FILTER (WHERE (q.starts_at AT TIME ZONE b.timezone)::date > b.closes_on))::int, true
    FROM b JOIN public.appointments q ON q.tenant_id = p_tenant AND q.branch_id = p_branch WHERE q.state IN ('booked','confirmed') OR q.state = 'held' AND q.hold_until > clock_timestamp()
  UNION ALL SELECT 'visits', count(*)::int, 0, true FROM public.visits q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.closed_at IS NULL
  UNION ALL SELECT 'cash', count(*)::int, 0, true FROM public.cash_shifts q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.state <> 'closed'
  UNION ALL SELECT 'stock', count(DISTINCT q.item_id)::int, 0, true FROM public.stock_batches q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.quantity > 0
  UNION ALL SELECT 'transfers', count(*)::int, 0, true FROM public.depot_transfers q WHERE q.tenant_id = p_tenant AND q.kind = 'inter' AND q.state = 'sent' AND p_branch IN (q.from_branch_id, q.to_branch_id)
  UNION ALL SELECT 'orders', count(*)::int, 0, true FROM public.purchase_orders q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.state IN ('draft','sent','partially_received')
  UNION ALL SELECT 'deposits', count(*)::int, 0, true FROM public.booking_deposits q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.state = 'held'
  -- 0623: money a patient still waits for, as a held deposit
  UNION ALL SELECT 'refunds', count(*)::int, 0, true FROM public.refunds q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.state IN ('requested','approved')
  -- 0623: places where cash is still written down: the petty cash, money on its way to the bank, a float nobody took over. Told only: the office can still bank the first two afterwards.
  UNION ALL SELECT 'money', (CASE WHEN public.petty_cash_book(p_tenant, p_branch) > 0 THEN 1 ELSE 0 END + CASE WHEN public.cash_transit_open(p_tenant, p_branch) > 0 THEN 1 ELSE 0 END
      + (SELECT count(*) FROM public.cash_shift_handovers h JOIN public.cash_shifts s ON s.tenant_id = h.tenant_id AND s.id = h.shift_id
          WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch AND h.float_left > 0 AND h.into_shift_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM public.cash_shifts x WHERE x.tenant_id = h.tenant_id AND x.float_from = h.id)
            AND NOT EXISTS (SELECT 1 FROM public.cash_shifts x WHERE x.tenant_id = s.tenant_id AND x.branch_id = s.branch_id AND x.cashier_id = s.cashier_id AND x.id <> s.id AND x.opened_at >= s.closed_at)))::int, 0, false
  UNION ALL SELECT 'waitlist', count(*)::int, 0, false FROM public.waitlist_entries q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.state IN ('waiting','offered')
  UNION ALL SELECT 'receivables', count(*)::int, 0, false FROM public.receivables q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.amount > q.collected_amount + q.written_off_amount AND q.state <> 'opening_reversed'
  UNION ALL SELECT 'staff', count(DISTINCT s.id)::int, 0, false FROM public.staff_branches q JOIN public.staff s ON s.tenant_id = q.tenant_id AND s.id = q.staff_id
      JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
     WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch
$$;
