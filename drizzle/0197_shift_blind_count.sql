-- Shift close (PLAN rank 2; PR-19, BILL-18; owner decision 2026-12-23: the cashier counts the cash before the system amount is shown).
-- (1) Blind first count. cash_shift_get sends no cash figure of an open shift to a reader who may count it (its cashier, a manager of the
--     branch). cash_shift_submit stores the first count whatever it is: equal closes the shift as before; a difference without a reason
--     leaves it in recount with that count kept (insert-only), and only then is the expectation readable. BILL-18: any non-zero variance
--     goes to Persetujuan, so the count that follows always needs a reason and an approval, also when it equals the amount now shown; the
--     request carries the larger of the two differences (SET-13 decides who approves). Once a reviewer decided, 0101 applies unchanged.
--     Limit: only the shift's own reader is blind. A branch manager still reads money received per shift in Laporan Operasional
--     (report_k23, 0130) and the cashier each receipt; both are figures those roles need during the day.
-- (2) cash_shift_unbilled: the open visits of the shift's branch that finished a step to be billed and have no tagihan. It only names them;
--     closing is never blocked by it.
-- Re-created from their newest definition (0101), the same signature, definer, search_path and grants: cash_shifts_guard,
-- cash_shift_counts_guard, cash_shift_submit, cash_shift_sync, approval_manager_decides_shift, cash_shift_list, cash_shift_get. The expectation (cash_shift_expected, DEC-097) is untouched.
-- The check is only widened: every existing count still satisfies it.
ALTER TABLE "cash_shift_counts" DROP CONSTRAINT "cash_shift_counts_check";--> statement-breakpoint
ALTER TABLE "cash_shift_counts" ADD CONSTRAINT "cash_shift_counts_check" CHECK ("cash_shift_counts"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "cash_shift_counts"."seq" between 1 and 100 and "cash_shift_counts"."counted_cash" between 0 and 1000000000000
      and "cash_shift_counts"."threshold" >= 0 and (("cash_shift_counts"."approval_id" is null and "cash_shift_counts"."counted_cash" = "cash_shift_counts"."expected_cash")
      or ("cash_shift_counts"."approval_id" is not null and "cash_shift_counts"."reason" is not null and length(btrim("cash_shift_counts"."reason")) between 3 and 500)
      or ("cash_shift_counts"."seq" = 1 and "cash_shift_counts"."approval_id" is null and "cash_shift_counts"."reason" is null))
      and "cash_shift_counts"."counted_as" in ('owner','manager','fo_cashier','finance'));--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.cash_shifts_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'cash shifts are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'open' OR NEW.closed_at IS NOT NULL OR NEW.settled_at IS NOT NULL THEN
      RAISE EXCEPTION 'a shift opens open' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.cashier_id, NEW.cashier_role, NEW.opening_float, NEW.auto_opened, NEW.open_key, NEW.opened_by, NEW.opened_as, NEW.opened_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.cashier_id, OLD.cashier_role, OLD.opening_float, OLD.auto_opened, OLD.open_key, OLD.opened_by, OLD.opened_as, OLD.opened_at)
     OR NOT (OLD.state = 'open' AND NEW.state IN ('pending_approval','recount','closed') -- 0197: recount after a first count with a difference
             OR OLD.state = 'pending_approval' AND NEW.state IN ('closed','recount')
             OR OLD.state = 'recount' AND NEW.state IN ('pending_approval','closed'))
     OR OLD.closed_at IS NOT NULL AND NEW.closed_at IS DISTINCT FROM OLD.closed_at THEN
    RAISE EXCEPTION 'a shift keeps its identity and moves forward only' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- The largest difference of a shift's counts that no reviewer has seen: a first count stored without an approval, until a later count of the
-- shift is approved or rejected (a request its own requester cancels does not count). NULL: nothing waits.
CREATE FUNCTION public.cash_shift_undecided(p_tenant uuid, p_shift uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT max(abs(c.counted_cash - c.expected_cash)) FROM public.cash_shift_counts c
   WHERE c.tenant_id = p_tenant AND c.shift_id = p_shift AND c.approval_id IS NULL AND c.counted_cash <> c.expected_cash
     AND NOT EXISTS (SELECT 1 FROM public.cash_shift_counts d JOIN public.approvals ap ON ap.tenant_id = d.tenant_id AND ap.id = d.approval_id
                      WHERE d.tenant_id = c.tenant_id AND d.shift_id = c.shift_id AND ap.state IN ('approved','rejected'))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_shift_undecided(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.cash_shift_counts_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_amount bigint;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'shift counts are insert-only' USING ERRCODE = '42501';
  END IF;
  -- 0197 (blind first count): only a shift's first count, taken while the shift is open, may differ without a reason and an approval;
  -- it records what was counted before the expected amount was shown. The next count carries that difference to a reviewer.
  IF NEW.approval_id IS NULL AND NEW.counted_cash <> NEW.expected_cash AND NEW.seq = 1 AND NEW.reason IS NULL
     AND EXISTS (SELECT 1 FROM public.cash_shifts s WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.shift_id AND s.state = 'open') THEN
    RETURN NEW;
  END IF;
  v_amount := greatest(abs(NEW.counted_cash - NEW.expected_cash), coalesce(public.cash_shift_undecided(NEW.tenant_id, NEW.shift_id), 0));
  IF (NEW.approval_id IS NULL) <> (v_amount = 0)
     OR NEW.approval_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = NEW.tenant_id AND ap.id = NEW.approval_id AND ap.type = 'cash_shift_variance'
          AND ap.subject_kind = 'cash_shift_count' AND ap.subject_id = NEW.id AND ap.state = 'pending'
          AND ap.amount_rupiah = v_amount) THEN
    RAISE EXCEPTION 'a count with a variance carries its own pending approval' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.cash_shift_submit(p_key text, p_shift uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  s public.cash_shifts;
  v_at timestamptz := clock_timestamp();
  v_count uuid;
  v_seq integer;
  v_exp bigint;
  v_counted bigint;
  v_amount bigint; -- the difference a reviewer decides
  v_threshold bigint;
  v_approval uuid;
  v_first boolean;
  v_reason text;
BEGIN
  SELECT x.id INTO v_count FROM public.cash_shift_counts x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_count IS NOT NULL THEN
    RETURN v_count;
  END IF;
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift FOR UPDATE;
  IF s.id IS NULL OR NOT public.cash_shift_readable(s.tenant_id, s.branch_id, s.cashier_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT (s.cashier_id = a.staff_id OR a.role = 'manager' AND a.branch_id = s.branch_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the cashier or a manager of the branch counts this shift' USING ERRCODE = '42501';
  END IF;
  v_first := s.state = 'open';
  IF s.state = 'pending_approval' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: shift_pending' USING ERRCODE = '55000';
  ELSIF s.state = 'closed' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: shift_closed' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'counted_cash' - 'reason' - 'first' <> '{}'::jsonb OR jsonb_typeof(p -> 'counted_cash') IS DISTINCT FROM 'number'
     OR (p ->> 'counted_cash') !~ '^\d{1,12}$' OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: counted_cash' USING ERRCODE = '22023';
  END IF;
  IF p ? 'first' AND (p -> 'first') <> 'true'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: first' USING ERRCODE = '22023';
  END IF;
  -- 0197: a count typed blind (first) is never taken as a correction of a count already stored by someone else or in another tab.
  IF p ? 'first' AND NOT v_first THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: shift_counted' USING ERRCODE = '55000';
  END IF;
  v_counted := (p ->> 'counted_cash')::bigint;
  v_reason := NULLIF(btrim(coalesce(p ->> 'reason', '')), '');
  SELECT e.expected INTO v_exp FROM public.cash_shift_expected(s.tenant_id, s.id) e WHERE e.method = 'cash';
  v_amount := greatest(abs(v_counted - v_exp), coalesce(public.cash_shift_undecided(s.tenant_id, s.id), 0));
  -- 0197: the shape of a reason is checked whether or not the count differs, and a missing reason refuses a correction only. A refusal
  -- that depended on the difference would tell the cashier, before any count is stored, that the typed amount is wrong.
  IF length(v_reason) NOT BETWEEN 3 AND 500 OR v_reason IS NULL AND v_amount > 0 AND NOT v_first THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  v_threshold := (public.setting_value_at('SET-13', s.branch_id, v_at) #>> '{}')::bigint;
  v_seq := coalesce((SELECT max(c.seq) FROM public.cash_shift_counts c WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id), 0) + 1;
  v_count := public.uuid_generate_v7();
  IF v_amount > 0 AND v_reason IS NOT NULL THEN
    v_approval := public.approval_request('cash_shift_variance', 'cash_shift_count', v_count, v_reason, s.branch_id, v_amount);
  END IF;
  INSERT INTO public.cash_shift_counts (id, tenant_id, branch_id, shift_id, seq, counted_cash, expected_cash, reason, threshold, approval_id,
                                        command_key, counted_by, counted_as, counted_at)
  VALUES (v_count, s.tenant_id, s.branch_id, s.id, v_seq, v_counted, v_exp, v_reason, v_threshold, v_approval,
          p_key, a.staff_id, a.role, v_at);
  INSERT INTO public.cash_shift_count_lines (tenant_id, branch_id, count_id, method, payments, received, paid_out, expected, counted)
  SELECT s.tenant_id, s.branch_id, v_count, e.method, e.payments, e.received, e.paid_out, e.expected, CASE WHEN e.method = 'cash' THEN v_counted END
    FROM public.cash_shift_expected(s.tenant_id, s.id) e;
  -- 0197: a first count with a difference and no reason leaves the shift in recount: later payments open the next shift, the expectation
  -- is shown, and the shift closes once a reviewer approved the count that follows it.
  UPDATE public.cash_shifts SET state = CASE WHEN v_amount = 0 THEN 'closed' WHEN v_approval IS NULL THEN 'recount' ELSE 'pending_approval' END,
         closed_at = coalesce(closed_at, v_at), settled_at = CASE WHEN v_amount = 0 THEN v_at END
   WHERE tenant_id = s.tenant_id AND id = s.id;
  IF v_first THEN
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (s.branch_id, 'ShiftClosed', 'cash_shift', s.id, jsonb_build_object('shift_id', s.id, 'count_id', v_count,
            'variance', v_counted <> v_exp, 'escalated', abs(v_counted - v_exp) > v_threshold));
  END IF;
  PERFORM public.audit_append('money_correction', 'cash_shift', s.id, 'success', 'cash_shift_counted');
  RETURN v_count;
END
$$;--> statement-breakpoint

-- Who decides follows the amount of the request (SET-13, frozen on the count): the same figure as the count's own difference unless a first
-- count nobody reviewed was larger. Every request made before 0197 holds exactly its count's difference, so nothing waiting is rerouted.
CREATE OR REPLACE FUNCTION public.cash_shift_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.cash_shift_counts;
  s public.cash_shifts;
BEGIN
  IF NEW.type <> 'cash_shift_variance' OR NEW.subject_kind <> 'cash_shift_count' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO c FROM public.cash_shift_counts x WHERE x.tenant_id = NEW.tenant_id AND x.approval_id = NEW.id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = c.tenant_id AND x.id = c.shift_id FOR UPDATE;
  IF s.state <> 'pending_approval' OR c.seq <> (SELECT max(y.seq) FROM public.cash_shift_counts y WHERE y.tenant_id = c.tenant_id AND y.shift_id = c.shift_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: shift_not_waiting' USING ERRCODE = '55000';
  END IF;
  IF NEW.state IN ('approved','rejected') AND NEW.decided_as = 'manager' AND NEW.amount_rupiah > c.threshold THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner may decide this variance' USING ERRCODE = '42501';
  END IF;
  IF NEW.state = 'approved' THEN
    UPDATE public.cash_shifts SET state = 'closed', settled_at = clock_timestamp() WHERE tenant_id = s.tenant_id AND id = s.id;
  ELSE
    UPDATE public.cash_shifts SET state = 'recount' WHERE tenant_id = s.tenant_id AND id = s.id;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.approval_manager_decides_shift(p_approval uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT ap.amount_rupiah <= c.threshold
                     FROM public.approvals ap JOIN public.cash_shift_counts c ON c.tenant_id = ap.tenant_id AND c.approval_id = ap.id
                    WHERE ap.tenant_id = public.app_tenant_id() AND ap.id = p_approval AND ap.type = 'cash_shift_variance'), false)
$$;--> statement-breakpoint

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
                                       WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id ORDER BY c.seq DESC LIMIT 1))
                        ORDER BY s.opened_at DESC)
                       FROM public.cash_shifts s
                       JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id
                       JOIN public.staff st ON st.tenant_id = s.tenant_id AND st.id = s.cashier_id
                      WHERE s.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR s.branch_id = a.branch_id)
                        AND (a.role <> 'fo_cashier' OR s.cashier_id = a.staff_id)
                        AND (p_state IS NULL OR s.state = p_state)), '[]'::jsonb));
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.cash_shift_get(p_shift uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  s public.cash_shifts;
  v_mask boolean := a.role = 'auditor';
  v_until timestamptz;
  v_out bigint;
  v_blind boolean;
BEGIN
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift
     AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) AND (a.role <> 'fo_cashier' OR x.cashier_id = a.staff_id);
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  -- 0197: whoever may count this drawer reads no cash figure of it until a count is stored (state open = no count yet).
  v_blind := s.state = 'open' AND (s.cashier_id = a.staff_id OR a.role = 'manager');
  v_until := coalesce(s.closed_at, clock_timestamp());
  SELECT e.paid_out INTO v_out FROM public.cash_shift_expected(s.tenant_id, s.id) e WHERE e.method = 'cash';
  RETURN jsonb_build_object('role', a.role, 'staff_id', a.staff_id,
    'shift', jsonb_build_object('id', s.id, 'branch', (SELECT jsonb_build_object('id', b.id, 'name', b.name) FROM public.branches b WHERE b.tenant_id = s.tenant_id AND b.id = s.branch_id),
      'cashier', (SELECT jsonb_build_object('id', st.id, 'name', st.display_name) FROM public.staff st WHERE st.tenant_id = s.tenant_id AND st.id = s.cashier_id),
      'state', s.state, 'auto_opened', s.auto_opened, 'opening_float', s.opening_float, 'opened_at', s.opened_at, 'closed_at', s.closed_at, 'settled_at', s.settled_at),
    'blind', v_blind,
    'can_count', s.state IN ('open','recount') AND (s.cashier_id = a.staff_id OR a.role = 'manager'),
    'undecided', public.cash_shift_undecided(s.tenant_id, s.id),
    'manager_decides', NOT coalesce((SELECT coalesce(ap.amount_rupiah, abs(c.counted_cash - c.expected_cash)) > c.threshold
                                      FROM public.cash_shift_counts c LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
                                     WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id ORDER BY c.seq DESC LIMIT 1), false),
    'threshold', (public.setting_value_at('SET-13', s.branch_id, clock_timestamp()) #>> '{}')::bigint,
    'expected', CASE WHEN s.state IN ('open','recount') THEN
        coalesce((SELECT jsonb_agg(jsonb_build_object('method', e.method, 'payments', e.payments,
                                     'received', CASE WHEN NOT (v_blind AND e.method = 'cash') THEN e.received END,
                                     'paid_out', CASE WHEN NOT (v_blind AND e.method = 'cash') THEN e.paid_out END,
                                     'expected', CASE WHEN NOT (v_blind AND e.method = 'cash') THEN e.expected END)
                                   ORDER BY e.method) FROM public.cash_shift_expected(s.tenant_id, s.id) e), '[]'::jsonb)
      ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('method', l.method, 'payments', l.payments, 'received', l.received, 'paid_out', l.paid_out,
                                   'expected', l.expected, 'counted', l.counted) ORDER BY l.method)
                      FROM public.cash_shift_count_lines l
                     WHERE l.tenant_id = s.tenant_id AND l.count_id = (SELECT c.id FROM public.cash_shift_counts c WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id
                                                                       ORDER BY c.seq DESC LIMIT 1)), '[]'::jsonb) END,
    'counts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'seq', c.seq, 'counted_cash', c.counted_cash, 'expected_cash', c.expected_cash,
                         'variance', c.counted_cash - c.expected_cash, 'threshold', c.threshold, 'escalated', coalesce(ap.amount_rupiah, abs(c.counted_cash - c.expected_cash)) > c.threshold,
                         'reason', CASE WHEN v_mask THEN NULL ELSE c.reason END, 'counted_at', c.counted_at, 'counted_as', c.counted_as,
                         'counted_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = c.tenant_id AND st.id = c.counted_by),
                         'approval', CASE WHEN ap.id IS NULL THEN NULL ELSE jsonb_build_object('id', ap.id, 'state', ap.state, 'decided_as', ap.decided_as,
                                       'decided_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = ap.tenant_id AND st.id = ap.decided_by),
                                       'decision_reason', CASE WHEN v_mask THEN NULL ELSE ap.decision_reason END) END) ORDER BY c.seq)
                        FROM public.cash_shift_counts c LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
                       WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id), '[]'::jsonb),
    'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', y.id, 'method', y.method, 'amount', CASE WHEN NOT (v_blind AND y.method = 'cash') THEN y.amount END, 'received_at', y.received_at,
                           'receipt_id', y.receipt_id, 'invoice_id', y.invoice_id, 'reference', coalesce(y.details ->> 'reference', y.details ->> 'trace', y.details ->> 'approval_code'),
                           'patient', public.kasir_patient_json(y.tenant_id, y.patient_id, v_mask)) ORDER BY y.received_at, y.id)
                          FROM public.payments y WHERE y.tenant_id = s.tenant_id AND y.shift_id = s.id), '[]'::jsonb),
    -- money received and sales of the shift give the cash away by subtraction, so they wait for the count too
    'k23', CASE WHEN v_blind THEN jsonb_build_object('received', NULL, 'sales', NULL) ELSE jsonb_build_object(
      'received', coalesce((SELECT sum(y.amount) FROM public.payments y WHERE y.tenant_id = s.tenant_id AND y.shift_id = s.id AND y.method <> 'balance'), 0) - coalesce(v_out, 0),
      -- r1 P2-2 (impl review r1 P2-1): the excl.-VAT value less the cancelled share; an auto-opened shift (opened by the payment of an
      -- invoice issued just before) also counts the invoices it took payment for, issued after that cashier's previous close.
      'sales', coalesce((SELECT sum(CASE WHEN l.cancelled_amount = 0 THEN l.vat_base
                                         ELSE (public.tax_vat_split(l.line_total - l.cancelled_amount, l.tax_category, i.is_pkp_at_issue)).base END)
                           FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
                          WHERE i.tenant_id = s.tenant_id AND i.branch_id = s.branch_id AND i.issued_by = s.cashier_id AND i.state = 'issued'
                            AND i.issued_at <= v_until
                            AND (i.issued_at >= s.opened_at
                                 OR s.auto_opened
                                    AND EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = i.tenant_id AND y.shift_id = s.id AND y.invoice_id = i.id)
                                    AND i.issued_at > coalesce((SELECT max(ps.closed_at) FROM public.cash_shifts ps
                                                                 WHERE ps.tenant_id = s.tenant_id AND ps.branch_id = s.branch_id AND ps.cashier_id = s.cashier_id
                                                                   AND ps.id <> s.id AND ps.closed_at <= s.opened_at), '-infinity'::timestamptz))), 0)) END,
    'open_tagihan', (SELECT jsonb_build_object('count', count(*), 'total', coalesce(sum(public.kasir_outstanding(i.tenant_id, i.id)), 0))
                       FROM public.invoices i WHERE i.tenant_id = s.tenant_id AND i.branch_id = s.branch_id AND i.state = 'issued'
                        AND public.kasir_outstanding(i.tenant_id, i.id) > 0));
END
$$;--> statement-breakpoint

-- The open visits of a shift's branch with something finished and no tagihan, oldest first, for a shift not closed yet. Read by whoever
-- reads the shift (cash_shift_get's rule; the auditor's patients masked). 'why' is the first that holds:
--   treatment    a counted treatment that no bill, package session or earlier payment covers (treatment_unbilled_counted, 0188, the rule visit_close applies)
--                ('unselected' while the patient's selection is not confirmed: Buat Tagihan takes its lines from the selection)
--   addition     a performed Tindakan Tambahan without its line (addition_unbilled_counted, the rule visit_close applies)
--   selection    a confirmed selection without a tagihan (kasir_queue 'ready') holding an item no package session of the visit covers
--   consultation a finished consultation that owes the fee (kasir_queue 'consultation_due')
-- A closed visit is not listed: it can no longer be billed, and visit_close refuses to close one whose treatment or addition can still be
-- billed (unbilled_treatment, 0188; unbilled_addition, 0089). 0188 must therefore be applied before this list is relied on.
CREATE FUNCTION public.cash_shift_unbilled(p_shift uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  s public.cash_shifts;
  v_fee boolean;
BEGIN
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift
     AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) AND (a.role <> 'fo_cashier' OR x.cashier_id = a.staff_id);
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  IF s.state = 'closed' THEN
    RETURN '[]'::jsonb;
  END IF;
  v_fee := public.consultation_fee_amount(clock_timestamp()) IS NOT NULL;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('visit_id', x.id, 'checked_in_at', x.checked_in_at, 'why', x.why,
                            'patient', public.kasir_patient_json(x.tenant_id, x.patient_id, a.role = 'auditor'),
                            'draft_id', (SELECT i.id FROM public.invoices i WHERE i.tenant_id = x.tenant_id AND i.visit_id = x.id AND i.state = 'draft' ORDER BY i.created_at DESC LIMIT 1))
                            ORDER BY x.checked_in_at, x.id)
      FROM (SELECT v.id, v.tenant_id, v.patient_id, v.checked_in_at,
                   CASE WHEN public.treatment_unbilled_counted(v)
                          THEN CASE WHEN v.selection = 'done' THEN 'treatment' ELSE 'unselected' END
                        WHEN public.addition_unbilled_counted(v.tenant_id, v.id) THEN 'addition'
                        WHEN NOT b.billed AND v.selection = 'done' AND EXISTS (
                               SELECT 1 FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
                                WHERE si.tenant_id = v.tenant_id AND si.visit_id = v.id
                                  AND NOT EXISTS (SELECT 1 FROM public.package_sessions ps WHERE ps.tenant_id = v.tenant_id AND ps.reserved_visit_id = v.id
                                                     AND ps.service_item_id = cv.item_id)) THEN 'selection'
                        WHEN v_fee AND v.doctor = 'done' AND public.consultation_visit(v.tenant_id, v.id)
                             AND NOT EXISTS (SELECT 1 FROM public.consultation_fees f WHERE f.tenant_id = v.tenant_id AND f.visit_id = v.id)
                             AND public.consultation_live_invoice(v.tenant_id, v.id) IS NULL
                             AND cardinality(public.consultation_qualifying_lines(v, clock_timestamp())) = 0 AND NOT public.package_on_visit(v.tenant_id, v.id) THEN 'consultation' END AS why
              FROM public.visits v
              CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued') AS billed) b
             WHERE v.tenant_id = s.tenant_id AND v.branch_id = s.branch_id AND v.closed_at IS NULL AND v.doctor <> 'in_progress' AND v.treatment <> 'in_progress'
             ) x
     WHERE x.why IS NOT NULL), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_shift_unbilled(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cash_shift_unbilled(uuid) TO clinic_app;
