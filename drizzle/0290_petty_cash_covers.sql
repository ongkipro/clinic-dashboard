-- 0290_petty_cash_covers: d-money
-- Money: REVIEW_REQUIRED. Expand-only: two functions, two triggers, no row changed.
-- A petty cash box cannot give more than it holds (0273, cash_move_record: above_petty). An expense or a supplier payment in cash comes from the same box and was
-- accepted above its balance, so the box stood below zero. A branch that has not started its petty cash has no known balance: nothing is refused there.
-- A repeated command answers before the insert, so it is never refused by what the box holds later.
CREATE FUNCTION public.petty_cash_covers() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('cash_moves:' || NEW.branch_id::text, 0));
  IF NEW.amount > public.petty_cash_book(NEW.tenant_id, NEW.branch_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: above_petty' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.petty_cash_covers() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER expenses_petty_cash_covers BEFORE INSERT ON public.expenses FOR EACH ROW WHEN (NEW.funding = 'petty_cash' OR NEW.funding = 'cash' AND NEW.business_date >= public.ledger_rule_since('cash_drawer')) EXECUTE FUNCTION public.petty_cash_covers();--> statement-breakpoint
CREATE TRIGGER supplier_payments_petty_cash_covers BEFORE INSERT ON public.supplier_payments FOR EACH ROW WHEN (NEW.method = 'cash') EXECUTE FUNCTION public.petty_cash_covers();--> statement-breakpoint
-- The shift list for the roles that read every branch says the difference of the last count, so it is found without opening each shift. A till role and the
-- manager, who may count a drawer again, are not told here, and nobody is while the drawer still has to be counted (0197, counting blind). Newest body before this: 0197.
CREATE OR REPLACE FUNCTION public.cash_shift_list(p_branch uuid, p_state text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
BEGIN
  IF p_state IS NOT NULL AND p_state NOT IN ('open','pending_approval','recount','closed') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: state' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'branch_id', a.branch_id, 'staff_id', a.staff_id,
    'can_open', a.role IN ('owner','manager','fo_cashier','finance'),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name) FROM public.branches b
                           WHERE b.tenant_id = a.tenant_id AND (a.role NOT IN ('manager','fo_cashier') OR b.id = a.branch_id)), '[]'::jsonb),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'branch', jsonb_build_object('id', b.id, 'name', b.name),
                        'cashier', jsonb_build_object('id', st.id, 'name', st.display_name), 'state', s.state, 'auto_opened', s.auto_opened,
                        'opening_float', s.opening_float, 'opened_at', s.opened_at, 'closed_at', s.closed_at, 'settled_at', s.settled_at,
                        'escalated', (SELECT coalesce(ap.amount_rupiah, abs(c.counted_cash - c.expected_cash)) > c.threshold
                                        FROM public.cash_shift_counts c LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
                                       WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id ORDER BY c.seq DESC LIMIT 1),
                        'difference', CASE WHEN a.role IN ('owner','finance','auditor') AND s.state IN ('pending_approval','closed') THEN (SELECT c.counted_cash - c.expected_cash FROM public.cash_shift_counts c
                                       WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id ORDER BY c.seq DESC LIMIT 1) END)
                        ORDER BY s.opened_at DESC)
                       FROM public.cash_shifts s
                       JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id
                       JOIN public.staff st ON st.tenant_id = s.tenant_id AND st.id = s.cashier_id
                      WHERE s.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR s.branch_id = a.branch_id)
                        AND (a.role <> 'fo_cashier' OR s.cashier_id = a.staff_id)
                        AND (p_state IS NULL OR s.state = p_state)), '[]'::jsonb));
END
$$;
