-- 0556_cash_out_of_the_drawer: q-money (AU-money-1)
-- Cash given back (refund, payout of a balance, DP) was booked out of the drawer of whoever recorded it, also when that drawer was opened by the same press with Rp0:
-- the shift then expected less than nothing, and the owner had to approve a difference that never was. Now cash only leaves a drawer that holds it.
-- One shift per cashier, opened by itself (DEC-098), stays. Changed: the two triggers that stamp the shift of cash going out, refunds_shift (on 0249) and
-- booking_deposits_shift (on 0101), so every way of paying back passes them; cash_move_reverse (on 0296): change taken back after it was given to a patient.
-- New: cash_drawer_give (those two), cash_drawer_holds (the forms offer Tunai only when it can be paid).
-- Expand only; shifts from before keep what they say. Rollback: put the three bodies back and drop the two functions.

-- The shift the cash leaves, opened when there is none; refused, and nothing opened, when it holds less. Runs before the row is stored, so the amount is not in it yet.
CREATE FUNCTION public.cash_drawer_give(p_tenant uuid, p_branch uuid, p_staff uuid, p_role text, p_at timestamptz, p_amount bigint) RETURNS uuid
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid := public.cash_shift_for(p_tenant, p_branch, p_staff, p_role, p_at, true);
BEGIN
  PERFORM 1 FROM public.cash_shifts s WHERE s.tenant_id = p_tenant AND s.id = v_id FOR UPDATE;
  IF p_amount > coalesce((SELECT e.expected FROM public.cash_shift_expected(p_tenant, v_id) e WHERE e.method = 'cash'), 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: drawer_short' USING ERRCODE = '55000';
  END IF;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_drawer_give(uuid, uuid, uuid, text, timestamptz, bigint) FROM PUBLIC;--> statement-breakpoint

-- Does the reader's own drawer at that branch hold this much? Without an open shift: what the next one would start with (cash_shift_for). Never the amount: the count is blind (0197).
CREATE FUNCTION public.cash_drawer_holds(p_branch uuid, p_amount bigint) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  v_id uuid;
  w record;
BEGIN
  IF a.role = 'auditor' OR a.branch_id IS NULL THEN
    RETURN false;
  END IF;
  v_id := public.cash_shift_for(a.tenant_id, a.branch_id, a.staff_id, a.role, clock_timestamp(), false);
  IF v_id IS NOT NULL THEN
    RETURN p_amount <= coalesce((SELECT e.expected FROM public.cash_shift_expected(a.tenant_id, v_id) e WHERE e.method = 'cash'), 0);
  END IF;
  SELECT * INTO w FROM public.cash_float_waiting(a.tenant_id, a.branch_id, a.staff_id);
  RETURN p_amount <= CASE WHEN w.from_staff = a.staff_id OR a.role = 'fo_cashier' THEN coalesce(w.left_amount, 0) ELSE 0 END + coalesce(w.added, 0);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_drawer_holds(uuid, bigint) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cash_drawer_holds(uuid, bigint) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.refunds_shift() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.shift_id IS NOT NULL THEN
      RAISE EXCEPTION 'a refund''s cash-out shift is stamped, never supplied' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.shift_id IS NOT NULL OR OLD.state = 'paid' THEN
    IF NEW.shift_id IS DISTINCT FROM OLD.shift_id THEN
      RAISE EXCEPTION 'a refund''s cash-out shift never changes' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.shift_id IS NOT NULL THEN
    RAISE EXCEPTION 'a refund''s cash-out shift is stamped, never supplied' USING ERRCODE = '42501';
  END IF;
  IF NEW.state = 'paid' AND NEW.destination = 'cash' AND NEW.paid_method IN ('cash','split') THEN
    NEW.shift_id := public.cash_drawer_give(NEW.tenant_id, NEW.branch_id, NEW.paid_by, NEW.paid_as, NEW.paid_at, coalesce(NEW.paid_cash, NEW.amount));
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.booking_deposits_shift() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.shift_id IS NOT NULL THEN
      RAISE EXCEPTION 'a deposit''s cash-out shift is stamped, never supplied' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.shift_id IS NOT NULL OR OLD.state = 'refunded' THEN
    IF NEW.shift_id IS DISTINCT FROM OLD.shift_id THEN
      RAISE EXCEPTION 'a deposit''s cash-out shift never changes' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.shift_id IS NOT NULL THEN
    RAISE EXCEPTION 'a deposit''s cash-out shift is stamped, never supplied' USING ERRCODE = '42501';
  END IF;
  IF NEW.state = 'refunded' AND NEW.refund_method = 'cash' THEN
    NEW.shift_id := public.cash_drawer_give(NEW.tenant_id, NEW.branch_id, NEW.decided_by, NEW.decided_as, NEW.decided_at, NEW.amount);
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_move_reverse(p_key text, p_move uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record := public.kasir_actor();
  m public.cash_moves;
  r public.cash_moves;
BEGIN
  IF a.role = 'fo_cashier' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not use petty cash' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM public.cash_moves x WHERE x.tenant_id = a.tenant_id AND x.id = p_move AND (a.branch_id IS NULL OR x.branch_id = a.branch_id);
  IF m.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: move not found' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,120}$' OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('cash_moves:' || m.branch_id::text, 0));
  SELECT * INTO r FROM public.cash_moves x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF r.id IS NOT NULL THEN
    IF r.reversal_of IS DISTINCT FROM m.id THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a move with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN r.id;
  END IF;
  IF m.shift_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: of_a_shift' USING ERRCODE = '55000';
  END IF;
  IF m.reversal_of IS NOT NULL OR EXISTS (SELECT 1 FROM public.cash_moves x WHERE x.tenant_id = m.tenant_id AND x.reversal_of = m.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: reversed' USING ERRCODE = '55000';
  END IF;
  IF m.recorded_at <= public.cash_drawer_since(m.tenant_id, m.branch_id, m.drawer_of, 'infinity') THEN -- 0282: that shift was counted with it; its difference is decided there
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: drawer_counted' USING ERRCODE = '55000';
  END IF;
  IF m.to_place = 'petty_cash' AND m.amount > public.petty_cash_book(m.tenant_id, m.branch_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: above_petty' USING ERRCODE = '22023';
  END IF;
  r.id := public.cash_move_add(m.tenant_id, m.branch_id, m.to_place, m.from_place, m.amount, greatest(m.moved_on, public.safety_today(m.tenant_id, m.branch_id)), NULL, m.id,
    jsonb_build_object('reference', m.reference, 'note', p_reason, 'drawer_of', m.drawer_of), NULL, p_key, a.staff_id, a.role);
  -- 0556: the change was already given to a patient, so the drawer cannot give it back
  IF m.to_place = 'drawer' AND EXISTS (SELECT 1 FROM public.cash_shifts s CROSS JOIN LATERAL public.cash_shift_expected(s.tenant_id, s.id) e
                                        WHERE s.tenant_id = m.tenant_id AND s.branch_id = m.branch_id AND s.cashier_id = m.drawer_of AND s.state = 'open' AND e.method = 'cash' AND e.expected < 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: drawer_short' USING ERRCODE = '55000';
  END IF;
  PERFORM public.audit_append('money_correction', 'cash_move', m.id, 'success', 'cash_move_reversed');
  RETURN r.id;
END
$function$;
