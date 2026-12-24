-- 0282_cash_drawer_repairs: c-led-2 (repairs of 0273). R3 money, provisional like 0273 (FUTURE-CHANGES.md).
-- 1. Change from petty cash goes into the drawer of a named person: it counts for that person's shift in use, or for the next one. 0273 counted it for no
--    shift in use (a false surplus, booked as income) and for every waiting shift of the branch.
-- 2. A shift is measured against what was left in the drawer, not against the float typed at the start: money missing between two shifts is the difference of
--    the new shift, so somebody decides it and the books follow (rulebook 38, 85).
-- 3. A float is taken over by its own cashier, or by a colleague who says so at Buka Kasir or receives a payment as cashier; not by a manager with one payment.
-- 4. Yesterday's cash divided after the next shift began leaves the expectation of that shift; money already in a closed next count is not divided again.
-- 5. A request taken back after the money was divided keeps its amount. A shift closed before the start date is not divided.
-- 6. Not more than its balance leaves petty cash. Counted money nobody divided is listed. Change is not taken back from a drawer already counted.
-- 7. The stock file names every source in Indonesian.
ALTER TABLE public.cash_moves ADD COLUMN drawer_of uuid;--> statement-breakpoint
ALTER TABLE public.cash_moves ADD CONSTRAINT cash_moves_drawer_of_fk FOREIGN KEY (tenant_id, drawer_of) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.cash_moves ADD CONSTRAINT cash_moves_drawer_of_check CHECK (drawer_of IS NULL OR shift_id IS NULL AND (from_place, to_place) IN (('petty_cash','drawer'),('drawer','petty_cash')));--> statement-breakpoint
GRANT SELECT (drawer_of) ON public.cash_moves TO clinic_app, clinic_operator;--> statement-breakpoint
-- change put into (or taken back from) one person's drawer after p_from, up to and including p_to
CREATE FUNCTION public.cash_drawer_fills(p_tenant uuid, p_branch uuid, p_staff uuid, p_from timestamptz, p_to timestamptz) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(CASE WHEN m.to_place = 'drawer' THEN m.amount ELSE -m.amount END), 0)::bigint FROM public.cash_moves m
   WHERE m.tenant_id = p_tenant AND m.branch_id = p_branch AND m.drawer_of = p_staff AND m.recorded_at > p_from AND m.recorded_at <= p_to
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_drawer_fills(uuid, uuid, uuid, timestamptz, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- when this person's shift before p_before was counted: change put into the drawer since then belongs to the shift after it
CREATE FUNCTION public.cash_drawer_since(p_tenant uuid, p_branch uuid, p_staff uuid, p_before timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(max(x.closed_at), '-infinity'::timestamptz) FROM public.cash_shifts x
   WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.cashier_id = p_staff AND x.opened_at < p_before
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_drawer_since(uuid, uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- what lay in the drawer when the shift began: what was left there (taken over, or divided after this shift had begun) with the change added since; without a
-- hand-over the float as typed, which holds that change already
CREATE FUNCTION public.cash_shift_base(p_tenant uuid, p_shift uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN h.id IS NULL AND NOT s.auto_opened THEN s.opening_float
              ELSE coalesce(h.float_left, 0) + public.cash_drawer_fills(s.tenant_id, s.branch_id, s.cashier_id, public.cash_drawer_since(s.tenant_id, s.branch_id, s.cashier_id, s.opened_at), s.opened_at) END
    FROM public.cash_shifts s LEFT JOIN public.cash_shift_handovers h ON h.tenant_id = s.tenant_id AND (h.id = s.float_from OR h.into_shift_id = s.id)
   WHERE s.tenant_id = p_tenant AND s.id = p_shift
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_shift_base(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- `added`: change put into this person's own drawer since the last count
CREATE OR REPLACE FUNCTION public.cash_float_waiting(p_tenant uuid, p_branch uuid, p_staff uuid, OUT handover_id uuid, OUT left_amount bigint, OUT added bigint, OUT from_staff uuid) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  WITH w AS (
    SELECT h.id, h.float_left, h.handed_at, s.cashier_id FROM public.cash_shift_handovers h JOIN public.cash_shifts s ON s.tenant_id = h.tenant_id AND s.id = h.shift_id
     WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch AND h.into_shift_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.cash_shifts x WHERE x.tenant_id = h.tenant_id AND x.float_from = h.id)
       AND NOT EXISTS (SELECT 1 FROM public.cash_shifts x WHERE x.tenant_id = s.tenant_id AND x.branch_id = s.branch_id AND x.cashier_id = s.cashier_id AND x.id <> s.id AND x.opened_at >= s.closed_at))
  SELECT w.id, w.float_left, w.cashier_id INTO handover_id, left_amount, from_staff
    FROM w WHERE w.cashier_id = p_staff OR w.float_left > 0 AND (SELECT count(*) FROM w o WHERE o.float_left > 0 AND o.cashier_id <> p_staff) = 1
            AND NOT EXISTS (SELECT 1 FROM public.cash_shifts x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.cashier_id = p_staff AND x.closed_at = public.cash_drawer_since(p_tenant, p_branch, p_staff, 'infinity')
                             AND NOT EXISTS (SELECT 1 FROM public.cash_shift_handovers y WHERE y.tenant_id = x.tenant_id AND y.shift_id = x.id)
                             AND EXISTS (SELECT 1 FROM public.cash_shift_counts y WHERE y.tenant_id = x.tenant_id AND y.shift_id = x.id AND y.counted_cash > 0)) -- own counted money still lies in an own drawer
    ORDER BY w.cashier_id = p_staff DESC, w.handed_at DESC LIMIT 1;
  added := public.cash_drawer_fills(p_tenant, p_branch, p_staff, public.cash_drawer_since(p_tenant, p_branch, p_staff, 'infinity'), 'infinity');
  added := greatest(coalesce(added, 0), -coalesce(left_amount, 0));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_shift_for(p_tenant uuid, p_branch uuid, p_staff uuid, p_role text, p_at timestamp with time zone, p_auto boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_id uuid;
  w record;
BEGIN
  SELECT s.id INTO v_id FROM public.cash_shifts s
   WHERE s.tenant_id = p_tenant AND s.branch_id = p_branch AND s.cashier_id = p_staff AND s.state = 'open';
  IF v_id IS NULL AND p_auto THEN
    SELECT * INTO w FROM public.cash_float_waiting(p_tenant, p_branch, p_staff); -- P13
    IF w.from_staff <> p_staff AND p_role <> 'fo_cashier' THEN -- a colleague's float is taken over by the next cashier, not by whoever receives one payment
      w.handover_id := NULL;
    END IF;
    INSERT INTO public.cash_shifts (tenant_id, branch_id, cashier_id, cashier_role, state, opening_float, auto_opened, open_key, opened_by, opened_as, opened_at, float_from)
    VALUES (p_tenant, p_branch, p_staff, p_role, 'open', CASE WHEN w.handover_id IS NOT NULL THEN w.left_amount + w.added ELSE 0 END, true, 'auto-' || replace(public.uuid_generate_v7()::text, '-', ''), p_staff, p_role, p_at, w.handover_id)
    RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_shift_open(p_key text, p_branch uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  v_branch uuid;
  v_id uuid;
BEGIN
  SELECT x.id INTO v_id FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.open_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  v_branch := coalesce(a.branch_id, p_branch);
  IF a.branch_id IS NOT NULL AND p_branch IS NOT NULL AND p_branch <> a.branch_id
     OR v_branch IS NULL OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'opening_float' - 'take_over' <> '{}'::jsonb OR p ? 'take_over' AND jsonb_typeof(p -> 'take_over') <> 'boolean' OR jsonb_typeof(p -> 'opening_float') IS DISTINCT FROM 'number'
     OR (p ->> 'opening_float') !~ '^\d{1,10}$' OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: opening_float' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.branch_id = v_branch AND x.cashier_id = a.staff_id AND x.state = 'open') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: shift_open' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.cash_shifts (tenant_id, branch_id, cashier_id, cashier_role, state, opening_float, auto_opened, open_key, opened_by, opened_as, opened_at, float_from)
  VALUES (a.tenant_id, v_branch, a.staff_id, a.role, 'open', (p ->> 'opening_float')::bigint, false, p_key, a.staff_id, a.role, clock_timestamp(),
          (SELECT w.handover_id FROM public.cash_float_waiting(a.tenant_id, v_branch, a.staff_id) w WHERE w.from_staff = a.staff_id OR p -> 'take_over' = 'true'::jsonb)) -- P13
  RETURNING id INTO v_id;
  PERFORM public.audit_append('money_correction', 'cash_shift', v_id, 'success', 'cash_shift_opened');
  RETURN v_id;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_shift_expected(p_tenant uuid, p_shift uuid, OUT method text, OUT payments integer, OUT received bigint, OUT paid_out bigint, OUT expected bigint)
 RETURNS SETOF record
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH s AS (SELECT * FROM public.cash_shifts x WHERE x.tenant_id = p_tenant AND x.id = p_shift),
  recv AS (
    SELECT y.method, count(*)::integer AS n, sum(y.amount)::bigint AS amt FROM public.payments y
     WHERE y.tenant_id = p_tenant AND y.shift_id = p_shift AND NOT y.is_simulated GROUP BY y.method),
  outs AS (
    SELECT coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.shift_id = p_shift), 0)
         + coalesce((SELECT sum(coalesce(r.paid_cash, r.amount)) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.shift_id = p_shift), 0) AS amt),
  methods AS (SELECT 'cash'::text AS m UNION SELECT recv.method FROM recv)
  SELECT m.m, coalesce(recv.n, 0), coalesce(recv.amt, 0)::bigint,
         CASE WHEN m.m = 'cash' THEN (SELECT amt FROM outs)::bigint ELSE 0::bigint END,
         CASE WHEN m.m = 'cash' THEN public.cash_shift_base(p_tenant, p_shift)
           + (SELECT public.cash_drawer_fills(s.tenant_id, s.branch_id, s.cashier_id, s.opened_at, coalesce(s.closed_at, 'infinity')) FROM s) -- change put in during the shift
           + coalesce(recv.amt, 0) - (SELECT amt FROM outs) ELSE coalesce(recv.amt, 0) END::bigint
    FROM methods m LEFT JOIN recv ON recv.method = m.m
   ORDER BY m.m
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_shift_explain_only(p_tenant uuid, p_shift uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.counted_cash FROM public.cash_shifts s
    JOIN LATERAL (SELECT x.* FROM public.cash_shift_counts x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id ORDER BY x.seq DESC LIMIT 1) c ON true
    JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id AND ap.state IN ('rejected','cancelled')
   WHERE s.tenant_id = p_tenant AND s.id = p_shift AND s.state = 'recount'
     AND (EXISTS (SELECT 1 FROM public.cash_shift_handovers h WHERE h.tenant_id = s.tenant_id AND h.shift_id = s.id)
          OR EXISTS (SELECT 1 FROM public.cash_shifts x WHERE x.tenant_id = s.tenant_id AND x.branch_id = s.branch_id AND x.cashier_id = s.cashier_id AND x.id <> s.id AND x.opened_at >= s.closed_at))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_move_add(p_tenant uuid, p_branch uuid, p_from text, p_to text, p_amount bigint, p_day date, p_shift uuid, p_reversal uuid, p jsonb, p_content bytea, p_key text, p_staff uuid, p_role text) RETURNS uuid
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.cash_moves (tenant_id, branch_id, from_place, to_place, amount, moved_on, shift_id, reversal_of, reference, note, receipt_file_name, receipt_media_type, receipt_size, receipt_sha256,
                                 receipt_content, command_key, recorded_by, recorded_as, drawer_of)
  VALUES (p_tenant, p_branch, p_from, p_to, p_amount, p_day, p_shift, p_reversal, NULLIF(btrim(p ->> 'reference'), ''), NULLIF(btrim(p ->> 'note'), ''), p ->> 'receipt_file_name', p ->> 'receipt_media_type',
          (p ->> 'receipt_size')::integer, p ->> 'receipt_sha256', p_content, p_key, p_staff, p_role, (p ->> 'drawer_of')::uuid)
  RETURNING id INTO v_id;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (p_tenant, p_branch, 'CashMoved', 'cash_move', v_id, jsonb_build_object('move_id', v_id));
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_shift_hand_over(p_key text, p_shift uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  s public.cash_shifts;
  c public.cash_shift_counts;
  h public.cash_shift_handovers;
  v_bank bigint; v_petty bigint; v_to uuid; v_note text; v_id uuid; v_day date; v_into uuid; x_next public.cash_shifts;
BEGIN
  IF a.role = 'finance' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the cashier, a manager of the branch or the owner divides the cash' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift FOR UPDATE;
  IF s.id IS NULL OR NOT public.cash_shift_readable(s.tenant_id, s.branch_id, s.cashier_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'to_bank' - 'to_petty' - 'received_by' - 'note' - 'counted_again' <> '{}'::jsonb OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,120}$'
     OR coalesce(p ->> 'to_bank', '') !~ '^[0-9]{1,12}$' OR coalesce(p ->> 'to_petty', '') !~ '^[0-9]{1,12}$' OR p ? 'counted_again' AND (p ->> 'counted_again') !~ '^[0-9]{1,12}$'
     OR p ? 'received_by' AND (p ->> 'received_by') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: amounts' USING ERRCODE = '22023';
  END IF;
  v_bank := (p ->> 'to_bank')::bigint; v_petty := (p ->> 'to_petty')::bigint; v_to := (p ->> 'received_by')::uuid; v_note := NULLIF(btrim(coalesce(p ->> 'note', '')), '');
  SELECT * INTO h FROM public.cash_shift_handovers x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF h.id IS NOT NULL THEN
    IF (h.shift_id, h.to_bank, h.to_petty, h.received_by, h.note) IS DISTINCT FROM (s.id, v_bank, v_petty, v_to, v_note) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a hand-over with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN h.id;
  END IF;
  IF EXISTS (SELECT 1 FROM public.cash_shift_handovers x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: handed_over' USING ERRCODE = '55000';
  END IF;
  IF s.state NOT IN ('closed','pending_approval') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_counted' USING ERRCODE = '55000';
  END IF;
  -- 0282: the cash of before the start date is in the opening entry of the books; no start date: nothing is divided
  IF (public.tax_local_date(s.tenant_id, s.closed_at, s.branch_id) >= public.ledger_rule_since('cash_drawer')) IS NOT TRUE THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: before_start' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO c FROM public.cash_shift_counts x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id ORDER BY x.seq DESC LIMIT 1;
  -- a difference above the limit is counted by a second person before the cash is divided (rulebook 38)
  IF abs(c.counted_cash - c.expected_cash) > c.threshold THEN
    IF c.counted_by = a.staff_id THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: second_person' USING ERRCODE = '42501';
    ELSIF NOT p ? 'counted_again' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: counted_again' USING ERRCODE = '22023';
    ELSIF (p ->> 'counted_again')::bigint <> c.counted_cash THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: second_count_differs' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF v_bank + v_petty > c.counted_cash THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: above_count' USING ERRCODE = '22023';
  END IF;
  IF v_bank + v_petty > 0 AND v_to IS NULL OR v_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.cash_receivers(s.tenant_id, s.branch_id) r WHERE r.id = v_to) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: received_by' USING ERRCODE = '22023';
  END IF;
  IF length(v_note) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  -- that cashier's next shift began before the money was divided: what stays belongs to it while it is not settled; once it is counted, only what its float
  -- did not hold can still have left
  SELECT * INTO x_next FROM public.cash_shifts x WHERE x.tenant_id = s.tenant_id AND x.branch_id = s.branch_id AND x.cashier_id = s.cashier_id AND x.id <> s.id AND x.opened_at >= s.closed_at
   ORDER BY x.opened_at, x.id LIMIT 1;
  IF x_next.id IS NOT NULL AND x_next.float_from IS NULL THEN
    IF x_next.state IN ('open','recount') AND NOT EXISTS (SELECT 1 FROM public.cash_shift_handovers y WHERE y.tenant_id = s.tenant_id AND y.into_shift_id = x_next.id) THEN
      v_into := x_next.id;
    ELSIF v_bank + v_petty > greatest(c.counted_cash - x_next.opening_float, 0) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: next_counted' USING ERRCODE = '22023';
    END IF;
  END IF;
  INSERT INTO public.cash_shift_handovers (tenant_id, branch_id, shift_id, count_id, counted, float_left, to_bank, to_petty, received_by, into_shift_id, note, command_key, handed_by, handed_as)
  VALUES (s.tenant_id, s.branch_id, s.id, c.id, c.counted_cash, c.counted_cash - v_bank - v_petty, v_bank, v_petty, v_to, v_into, v_note, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  v_day := public.safety_today(s.tenant_id, s.branch_id);
  IF v_bank > 0 THEN
    PERFORM public.cash_move_add(s.tenant_id, s.branch_id, 'drawer', 'transit', v_bank, v_day, s.id, NULL, '{}'::jsonb, NULL, p_key || ':bank', a.staff_id, a.role);
  END IF;
  IF v_petty > 0 THEN
    PERFORM public.cash_move_add(s.tenant_id, s.branch_id, 'drawer', 'petty_cash', v_petty, v_day, s.id, NULL, '{}'::jsonb, NULL, p_key || ':petty', a.staff_id, a.role);
  END IF;
  PERFORM public.audit_append('money_correction', 'cash_shift', s.id, 'success', 'cash_shift_handed_over');
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_shift_cash(p_shift uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  s public.cash_shifts;
  c public.cash_shift_counts;
  f public.cash_shift_handovers;
  v_added bigint;
  v_since timestamptz;
  v_can boolean;
BEGIN
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) AND (a.role <> 'fo_cashier' OR x.cashier_id = a.staff_id);
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO c FROM public.cash_shift_counts x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id ORDER BY x.seq DESC LIMIT 1;
  SELECT * INTO f FROM public.cash_shift_handovers x WHERE x.tenant_id = s.tenant_id AND x.id = s.float_from;
  v_since := public.cash_drawer_since(s.tenant_id, s.branch_id, s.cashier_id, s.opened_at);
  v_added := CASE WHEN f.id IS NOT NULL THEN public.cash_drawer_fills(s.tenant_id, s.branch_id, s.cashier_id, v_since, s.opened_at) ELSE 0 END;
  v_can := s.state IN ('closed','pending_approval') AND (public.tax_local_date(s.tenant_id, s.closed_at, s.branch_id) >= public.ledger_rule_since('cash_drawer')) IS TRUE AND (s.cashier_id = a.staff_id AND a.role <> 'finance' OR a.role IN ('manager','owner'))
           AND NOT EXISTS (SELECT 1 FROM public.cash_shift_handovers x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id);
  RETURN jsonb_build_object('counted', CASE WHEN s.state IN ('closed','pending_approval') THEN c.counted_cash END, 'can_hand_over', v_can,
    'needs_second', coalesce(v_can AND abs(c.counted_cash - c.expected_cash) > c.threshold, false), 'counted_by_me', coalesce(c.counted_by = a.staff_id, false),
    'explain_only', public.cash_shift_explain_only(s.tenant_id, s.id),
    'handover', (SELECT jsonb_build_object('float_left', h.float_left, 'to_bank', h.to_bank, 'to_petty', h.to_petty, 'note', CASE WHEN a.role = 'auditor' THEN NULL ELSE h.note END, 'handed_at', h.handed_at,
                          'handed_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = h.tenant_id AND st.id = h.handed_by),
                          'received_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = h.tenant_id AND st.id = h.received_by))
                   FROM public.cash_shift_handovers h WHERE h.tenant_id = s.tenant_id AND h.shift_id = s.id),
    'float', CASE WHEN f.id IS NOT NULL THEN jsonb_build_object('left', f.float_left, 'added', v_added, 'opening', s.opening_float, 'difference', s.opening_float - f.float_left - v_added,
                          'from_shift', CASE WHEN public.cash_shift_readable(s.tenant_id, s.branch_id, (SELECT x.cashier_id FROM public.cash_shifts x WHERE x.tenant_id = s.tenant_id AND x.id = f.shift_id)) THEN f.shift_id END,
                          'from_cashier', (SELECT st.display_name FROM public.cash_shifts x JOIN public.staff st ON st.tenant_id = x.tenant_id AND st.id = x.cashier_id WHERE x.tenant_id = s.tenant_id AND x.id = f.shift_id)) END,
    'filled', public.cash_drawer_fills(s.tenant_id, s.branch_id, s.cashier_id, CASE WHEN s.auto_opened AND f.id IS NULL THEN v_since ELSE s.opened_at END, coalesce(s.closed_at, 'infinity')),
    'late_float', coalesce((SELECT h.float_left FROM public.cash_shift_handovers h WHERE h.tenant_id = s.tenant_id AND h.into_shift_id = s.id), 0),
    'receivers', CASE WHEN v_can THEN (SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY r.name, r.id) FROM public.cash_receivers(s.tenant_id, s.branch_id) r) ELSE '[]'::jsonb END,
    'dp_tomorrow', CASE WHEN s.state = 'closed' THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(jsonb_build_object('patient', public.kasir_patient_json(d.tenant_id, d.patient_id, a.role = 'auditor'), 'starts_at', ap.starts_at, 'amount', d.amount) ORDER BY ap.starts_at, d.id)
        FROM public.booking_deposits d JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
       WHERE d.tenant_id = s.tenant_id AND d.branch_id = s.branch_id AND d.state = 'held' AND ap.state IN ('booked','confirmed','no_show') AND ap.starts_at < clock_timestamp()
         AND ap.starts_at > clock_timestamp() - interval '2 days'
         AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = ap.tenant_id AND v.appointment_id = ap.id)), '[]'::jsonb) END);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_shift_float(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', b.id, 'left', coalesce(w.left_amount, 0), 'added', w.added, 'from_cashier', st.display_name, 'own', w.from_staff IS NOT DISTINCT FROM a.staff_id OR w.from_staff IS NULL) ORDER BY b.name, b.id)
    FROM public.branches b CROSS JOIN LATERAL public.cash_float_waiting(b.tenant_id, b.id, a.staff_id) w LEFT JOIN public.staff st ON st.tenant_id = b.tenant_id AND st.id = w.from_staff
   WHERE b.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR b.id = a.branch_id) AND (w.handover_id IS NOT NULL OR w.added > 0)), '[]'::jsonb);
END
$$;--> statement-breakpoint
-- counted cash nobody divided yet, for who may divide it; left out when the next shift took all of it over as its float and was counted
CREATE FUNCTION public.cash_shift_undivided(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
BEGIN
  IF a.role NOT IN ('owner','manager','fo_cashier') THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'branch', q.branch, 'cashier', q.cashier, 'closed_at', q.closed_at, 'counted', q.counted_cash) ORDER BY q.closed_at DESC, q.id) FROM (
    SELECT s.id, b.name AS branch, st.display_name AS cashier, s.closed_at, c.counted_cash
      FROM public.cash_shifts s JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id JOIN public.staff st ON st.tenant_id = s.tenant_id AND st.id = s.cashier_id
      JOIN LATERAL (SELECT y.counted_cash FROM public.cash_shift_counts y WHERE y.tenant_id = s.tenant_id AND y.shift_id = s.id ORDER BY y.seq DESC LIMIT 1) c ON c.counted_cash > 0
      LEFT JOIN LATERAL (SELECT x.* FROM public.cash_shifts x WHERE x.tenant_id = s.tenant_id AND x.branch_id = s.branch_id AND x.cashier_id = s.cashier_id AND x.id <> s.id AND x.opened_at >= s.closed_at
                          ORDER BY x.opened_at, x.id LIMIT 1) n ON true
     WHERE s.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR s.branch_id = a.branch_id) AND (a.role <> 'fo_cashier' OR s.cashier_id = a.staff_id) AND s.state IN ('closed','pending_approval')
       AND public.tax_local_date(s.tenant_id, s.closed_at, s.branch_id) >= public.ledger_rule_since('cash_drawer')
       AND NOT EXISTS (SELECT 1 FROM public.cash_shift_handovers h WHERE h.tenant_id = s.tenant_id AND h.shift_id = s.id)
       AND (n.id IS NULL OR n.state IN ('open','recount') OR n.float_from IS NOT NULL OR n.opening_float < c.counted_cash)
     ORDER BY s.closed_at DESC, s.id LIMIT 10) q), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_shift_undivided(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cash_shift_undivided(uuid) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_move_record(p_key text, p_branch uuid, p jsonb, p_content bytea DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.cash_office(p_branch, true);
  m public.cash_moves;
  v_from text; v_to text; v_amount bigint; v_day date; v_ref text; v_of uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'kind' - 'amount' - 'date' - 'reference' - 'note' - 'drawer_of' - 'receipt_file_name' - 'receipt_media_type' - 'receipt_size' - 'receipt_sha256' <> '{}'::jsonb
     OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,120}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: move' USING ERRCODE = '22023';
  END IF;
  SELECT x.f, x.t INTO v_from, v_to FROM (VALUES ('fill','bank','petty_cash'), ('fill_transit','transit','petty_cash'), ('drawer','petty_cash','drawer'), ('deposit','transit','bank'), ('return','petty_cash','bank')) x(k, f, t)
   WHERE x.k = p ->> 'kind';
  IF v_from IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9][0-9]{0,11}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: amount' USING ERRCODE = '22023';
  END IF;
  v_amount := (p ->> 'amount')::bigint;
  BEGIN
    v_day := (p ->> 'date')::date;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    v_day := NULL;
  END;
  -- money moves were not kept before the start date
  IF v_day IS NULL OR (p ->> 'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR v_day > public.safety_today(a.tenant_id, a.branch_id) OR (v_day >= public.ledger_rule_since('cash_drawer')) IS NOT TRUE THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END IF;
  -- 0282: whose drawer the change goes into; a shift in use or the next one of that person counts it
  IF v_to = 'drawer' THEN
    v_of := (SELECT r.id FROM public.cash_receivers(a.tenant_id, a.branch_id) r WHERE r.id::text = lower(p ->> 'drawer_of'));
  END IF;
  IF (v_to = 'drawer') IS DISTINCT FROM (v_of IS NOT NULL) OR p ? 'drawer_of' AND v_of IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: drawer_of' USING ERRCODE = '22023';
  END IF;
  v_ref := NULLIF(btrim(coalesce(p ->> 'reference', '')), '');
  PERFORM pg_advisory_xact_lock(hashtextextended('cash_moves:' || a.branch_id::text, 0));
  SELECT * INTO m FROM public.cash_moves x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF m.id IS NOT NULL THEN
    IF (m.branch_id, m.from_place, m.to_place, m.amount, m.moved_on, m.reference, m.drawer_of) IS DISTINCT FROM (a.branch_id, v_from, v_to, v_amount, v_day, v_ref, v_of) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a move with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN m.id;
  END IF;
  IF length(v_ref) NOT BETWEEN 3 AND 80 OR v_to = 'bank' AND v_ref IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reference' USING ERRCODE = '22023';
  END IF;
  IF length(NULLIF(btrim(coalesce(p ->> 'note', '')), '')) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  IF v_to = 'bank' AND p_content IS NULL
     OR p_content IS NOT NULL AND (public.media_sniff(p_content) IS DISTINCT FROM p ->> 'receipt_media_type' OR encode(sha256(p_content), 'hex') IS DISTINCT FROM p ->> 'receipt_sha256'
          OR octet_length(p_content)::text IS DISTINCT FROM p ->> 'receipt_size' OR octet_length(p_content) > 5242880 OR coalesce(p ->> 'receipt_file_name', '') = '') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
  END IF;
  IF v_from = 'transit' AND v_amount > public.cash_transit_open(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: above_transit' USING ERRCODE = '22023';
  END IF;
  IF v_from = 'petty_cash' AND v_amount > public.petty_cash_book(a.tenant_id, a.branch_id) THEN -- a box cannot give more than it holds; not started: unknown
    RAISE EXCEPTION 'ERR_INVALID_INPUT: above_petty' USING ERRCODE = '22023';
  END IF;
  m.id := public.cash_move_add(a.tenant_id, a.branch_id, v_from, v_to, v_amount, v_day, NULL, NULL, p, p_content, p_key, a.staff_id, a.role);
  PERFORM public.audit_append('money_correction', 'cash_move', m.id, 'success', 'cash_moved');
  RETURN m.id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_move_reverse(p_key text, p_move uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
  r.id := public.cash_move_add(m.tenant_id, m.branch_id, m.to_place, m.from_place, m.amount, greatest(m.moved_on, public.safety_today(m.tenant_id, m.branch_id)), NULL, m.id,
    jsonb_build_object('reference', m.reference, 'note', p_reason, 'drawer_of', m.drawer_of), NULL, p_key, a.staff_id, a.role);
  PERFORM public.audit_append('money_correction', 'cash_move', m.id, 'success', 'cash_move_reversed');
  RETURN r.id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.petty_cash_get(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.cash_office(p_branch, false);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN (WITH m AS MATERIALIZED (SELECT x.* FROM public.subledger_movements(a.tenant_id, ARRAY['cash_bank']) x
                   WHERE x.ledger = 'cash_bank' AND x.dim = 'petty_cash' AND (a.branch_id IS NULL OR x.branch_id = a.branch_id)),
    st AS (SELECT c.branch_id, c.counted, c.counted_at FROM public.petty_cash_counts c WHERE c.tenant_id = a.tenant_id AND c.state = 'start')
  SELECT jsonb_build_object('role', a.role, 'staff_id', a.staff_id, 'can_write', a.role IN ('owner','finance','manager') AND public.tenant_capability('cashier'),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'start', CASE WHEN st.branch_id IS NOT NULL THEN jsonb_build_object('amount', st.counted, 'at', st.counted_at) END,
          'book', st.counted + coalesce((SELECT sum(m.amount) FROM m WHERE m.branch_id = b.id AND m.at > st.counted_at), 0), 'transit', public.cash_transit_open(b.tenant_id, b.id),
          'last_count', (SELECT max(c.counted_at) FROM public.petty_cash_counts c WHERE c.tenant_id = b.tenant_id AND c.branch_id = b.id AND c.state <> 'cancelled'),
          'drawers', CASE WHEN a.role <> 'auditor' THEN (SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'open', EXISTS (SELECT 1 FROM public.cash_shifts x WHERE x.tenant_id = b.tenant_id
                               AND x.branch_id = b.id AND x.cashier_id = r.id AND x.state = 'open')) ORDER BY r.name, r.id) FROM public.cash_receivers(b.tenant_id, b.id) r) ELSE '[]'::jsonb END,
          'pending', (SELECT jsonb_build_object('counted', c.counted, 'book', c.book, 'approval_id', c.approval_id) FROM public.petty_cash_counts c WHERE c.tenant_id = b.tenant_id AND c.branch_id = b.id AND c.state = 'pending'))
          ORDER BY b.name, b.id) FROM public.branches b LEFT JOIN st ON st.branch_id = b.id WHERE b.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR b.id = a.branch_id)), '[]'::jsonb),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', m.branch_id, 'day', m.day, 'at', m.at, 'term', m.term, 'amount', m.amount, 'source_kind', m.source_kind, 'source_id', m.source_id,
          'label', CASE m.source_kind WHEN 'expense' THEN (SELECT k.name || ': ' || e.description FROM public.expenses e JOIN public.expense_categories k ON k.tenant_id = e.tenant_id AND k.id = e.category_id WHERE e.tenant_id = a.tenant_id AND e.id = m.source_id)
                                      WHEN 'supplier_payment' THEN (SELECT s.name FROM public.supplier_payments p JOIN public.suppliers s ON s.tenant_id = p.tenant_id AND s.id = p.supplier_id WHERE p.tenant_id = a.tenant_id AND p.id = m.source_id)
                                      WHEN 'cash_move' THEN (SELECT CASE WHEN m.amount > 0 THEN v.from_place ELSE v.to_place END FROM public.cash_moves v WHERE v.tenant_id = a.tenant_id AND v.id = m.source_id) END)
          ORDER BY m.at DESC, m.source_id DESC) FROM m WHERE m.day BETWEEN p_from AND p_to), '[]'::jsonb),
    'moves', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'branch_id', v.branch_id, 'from', v.from_place, 'to', v.to_place, 'amount', v.amount, 'day', v.moved_on, 'at', v.recorded_at, 'reference', v.reference,
          'note', CASE WHEN a.role <> 'auditor' THEN v.note END, 'has_receipt', v.receipt_size IS NOT NULL, 'shift_id', v.shift_id, 'reversal_of', v.reversal_of,
          'reversed', EXISTS (SELECT 1 FROM public.cash_moves r WHERE r.tenant_id = v.tenant_id AND r.reversal_of = v.id),
          'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = v.tenant_id AND s.id = v.recorded_by),
          'drawer_of', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = v.tenant_id AND s.id = v.drawer_of),
          'received_by', (SELECT s.display_name FROM public.cash_shift_handovers h JOIN public.staff s ON s.tenant_id = h.tenant_id AND s.id = h.received_by WHERE h.tenant_id = v.tenant_id AND h.shift_id = v.shift_id))
          ORDER BY v.recorded_at DESC, v.id DESC) FROM public.cash_moves v WHERE v.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR v.branch_id = a.branch_id) AND v.moved_on BETWEEN p_from AND p_to), '[]'::jsonb),
    'counts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'branch_id', c.branch_id, 'counted', c.counted, 'book', c.book, 'state', c.state, 'at', c.counted_at,
          'reason', CASE WHEN a.role <> 'auditor' THEN c.reason END, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.counted_by)) ORDER BY c.counted_at DESC, c.id DESC)
          FROM public.petty_cash_counts c WHERE c.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR c.branch_id = a.branch_id)
           AND public.tax_local_date(c.tenant_id, c.counted_at, c.branch_id) BETWEEN p_from AND p_to), '[]'::jsonb)));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_journal_export(p_from date, p_to date, p_branch uuid) RETURNS SETOF text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['owner','finance'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  PERFORM public.audit_append('export', 'subledger', NULL, 'success', 'subledger_export_stock');
  RETURN QUERY SELECT ARRAY['tanggal','cabang','kode_barang','nama_barang','satuan','nomor_batch','kedaluwarsa','jenis','jumlah','nilai','sisa_batch','sumber','id_barang','id_batch','id_sumber'];
  RETURN QUERY SELECT ARRAY[public.tax_local_date(m.tenant_id, m.created_at, m.branch_id)::text, b.code, lb.code, lb.name, i.unit, t.batch_no, t.expiry::text,
      CASE m.kind WHEN 'receive' THEN 'Terima' WHEN 'adjust' THEN 'Penyesuaian' WHEN 'issue' THEN 'Keluar ke ruang' WHEN 'consume' THEN 'Dipakai' WHEN 'return' THEN 'Kembali' WHEN 'waste' THEN 'Terbuang'
                  WHEN 'transfer_out' THEN 'Transfer keluar' WHEN 'transfer_in' THEN 'Transfer masuk' WHEN 'supplier_return' THEN 'Retur pemasok' WHEN 'dispense' THEN 'Diserahkan' ELSE m.kind END,
      trim_scale(m.quantity)::text, CASE WHEN v.uncosted_qty IS DISTINCT FROM v.quantity THEN v.value::text END, trim_scale(m.balance_after)::text,
      CASE m.source_kind WHEN 'supplier_receipt' THEN 'Penerimaan dari pemasok' WHEN 'goods_receipt' THEN 'Penerimaan dari pemasok' WHEN 'stock_count' THEN 'Hitung stok' WHEN 'material_consumption' THEN 'Bahan tindakan'
                         WHEN 'stock_disposal' THEN 'Pemusnahan' WHEN 'stock_sample' THEN 'Contoh atau tester' WHEN 'material_return' THEN 'Pengembalian bahan' WHEN 'material_waste' THEN 'Bahan terbuang'
                         WHEN 'manual' THEN 'Catatan manual' WHEN 'compounding' THEN 'Racikan' WHEN 'dispensing' THEN 'Penyerahan obat atau produk' WHEN 'refund' THEN 'Barang kembali dari refund'
                         WHEN 'depot_transfer' THEN 'Transfer antar gudang' WHEN 'transfer_decision' THEN 'Keputusan selisih transfer' WHEN 'vial_lapsed' THEN 'Vial lewat batas pakai' WHEN 'supplier_return' THEN 'Retur ke pemasok' ELSE replace(m.source_kind, '_', ' ') END,
      m.item_id::text, m.batch_id::text, m.source_id::text]
    FROM public.stock_movements m JOIN public.branches b ON b.tenant_id = m.tenant_id AND b.id = m.branch_id JOIN public.stock_items i ON i.tenant_id = m.tenant_id AND i.id = m.item_id
    JOIN public.stock_batches t ON t.tenant_id = m.tenant_id AND t.id = m.batch_id CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
    LEFT JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
   WHERE m.tenant_id = a.tenant_id AND public.tax_local_date(m.tenant_id, m.created_at, m.branch_id) BETWEEN p_from AND p_to AND (p_branch IS NULL OR m.branch_id = p_branch) ORDER BY m.created_at, m.seq;
END
$$;
