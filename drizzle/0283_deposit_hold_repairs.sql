-- 0283_deposit_hold_repairs: b-cash-5 (P08, second pass; rulebook DEPOSIT-06, 11, 12, 16 and 18). REVIEW_REQUIRED (money). Expand-only: four functions, no table, no row changed.
-- A patient who says before the start that she comes later counts as late; a DP whose terms have no forfeit is not forfeited by a manager either; money that
-- came after the deadline stays in the list until it is in the books; a booking made again that runs out as well is listed.

-- appointment_no_room: 0277 body; the whole booked day, also before the start (she calls at 09.40 for 10.00)
CREATE OR REPLACE FUNCTION public.appointment_no_room(p_appointment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  b public.branches;
  d public.booking_deposits;
BEGIN
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.branch_id;
  IF (clock_timestamp() AT TIME ZONE b.timezone)::date <> (ap.starts_at AT TIME ZONE b.timezone)::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_today' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id AND x.state = 'held' FOR UPDATE;
  IF d.id IS NULL THEN -- without a DP the ordinary cancellation does it
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_deposit' USING ERRCODE = '55000';
  END IF;
  IF public.appointment_visited(ap) IS NOT NULL THEN -- P07: she was treated that day; the owner or the manager decides
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visited_here' USING ERRCODE = '55000';
  END IF;
  PERFORM public.appointment_release(ap);
  IF EXISTS (SELECT 1 FROM public.appointment_free_later(ap)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: still_room' USING ERRCODE = '55000';
  END IF;
  PERFORM public.appointment_late_note(ap, 'no_room', NULL);
  UPDATE public.appointments SET state = 'cancelled', state_reason = 'Terlambat, tidak ada tempat lagi hari ini', state_changed_at = clock_timestamp(), state_changed_by = public.app_staff_id()
   WHERE tenant_id = ap.tenant_id AND id = ap.id;
  PERFORM public.deposit_decide(d, 'moved_to_balance', 'late_no_room', public.app_staff_id(), public.app_acting_role(), NULL, NULL);
  PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'deposit_to_balance');
  PERFORM public.appointment_changed(ap, 'AppointmentCancelled', 'appointment_late_no_room', '{}'::jsonb);
  RETURN jsonb_build_object('appointment_id', ap.id, 'amount', d.amount);
END
$$;--> statement-breakpoint

-- deposit_settle: 0272 body; no forfeit against the terms of the DP
CREATE OR REPLACE FUNCTION public.deposit_settle(p_deposit uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  d public.booking_deposits;
  v public.visits;
  c public.deposit_claims;
  v_note text := NULLIF(btrim(coalesce(p ->> 'reason', '')), '');
  v_paid bigint := 0;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'outcome' - 'reason' <> '{}'::jsonb OR coalesce(p ->> 'outcome', '') NOT IN ('balance','forfeit') OR length(v_note) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: settle' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.id = p_deposit AND (a.branch_id IS NULL OR x.branch_id = a.branch_id);
  IF d.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: deposit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = d.tenant_id AND x.appointment_id = d.appointment_id FOR UPDATE;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = d.tenant_id AND x.id = d.id FOR UPDATE;
  SELECT * INTO c FROM public.deposit_claims x WHERE x.tenant_id = d.tenant_id AND x.deposit_id = d.id;
  IF d.state <> 'held' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: deposit_decided' USING ERRCODE = '55000';
  END IF;
  IF c.state = 'waiting' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_chooses' USING ERRCODE = '55000';
  END IF;
  IF d.appointment_id IS NULL THEN
    IF a.role NOT IN ('owner','manager') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: manager_settles' USING ERRCODE = '42501';
    END IF;
    IF p ->> 'outcome' <> 'balance' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: opening_kept' USING ERRCODE = '22023';
    END IF;
    PERFORM public.deposit_decide(d, 'moved_to_balance', 'opening_to_balance', a.staff_id, a.role, NULL, NULL, v_note);
  ELSIF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_arrived' USING ERRCODE = '55000';
  ELSIF v.closed_at IS NULL THEN
    IF p ->> 'outcome' <> 'balance' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_open' USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
                WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND public.discount_pending(l.tenant_id, l.id)
                  AND l.item_id = (SELECT cv.item_id FROM public.catalog_versions cv WHERE cv.tenant_id = d.tenant_id AND cv.id = d.catalog_version_id)) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: discount_pending' USING ERRCODE = '55000';
    END IF;
    PERFORM public.deposit_decide(d, 'moved_to_balance', 'arrived_not_billed', a.staff_id, a.role, NULL, NULL, v_note);
    v_paid := public.deposit_pay_bills(v.tenant_id, v.id, d, a.staff_id, a.role);
  ELSE
    IF a.role NOT IN ('owner','manager') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: manager_settles' USING ERRCODE = '42501';
    END IF;
    IF v_note IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
    END IF;
    IF p ->> 'outcome' = 'forfeit' AND (d.is_opening OR c.state <> 'closed' OR c.confirmed_at IS NOT NULL OR public.visit_has_care(v.tenant_id, v.id)) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_was_seen' USING ERRCODE = '55000';
    END IF;
    IF p ->> 'outcome' = 'forfeit' AND NOT d.forfeits THEN -- DEPOSIT-16 and 18: she was told her DP is never lost
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_forfeit' USING ERRCODE = '55000';
    END IF;
    PERFORM public.deposit_decide(d, CASE p ->> 'outcome' WHEN 'forfeit' THEN 'forfeited' ELSE 'moved_to_balance' END,
      CASE p ->> 'outcome' WHEN 'forfeit' THEN 'arrived_without_care' ELSE 'arrived_not_billed' END, a.staff_id, a.role, NULL, NULL, v_note);
  END IF;
  PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', CASE p ->> 'outcome' WHEN 'forfeit' THEN 'deposit_forfeited_by_manager' ELSE 'deposit_to_balance' END);
  RETURN jsonb_build_object('deposit_id', d.id, 'amount', d.amount, 'paid', v_paid);
END
$$;--> statement-breakpoint

-- deposit_desk: 0277 body; says whether the terms of a DP have a forfeit
CREATE OR REPLACE FUNCTION public.deposit_desk(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  v_mask boolean := a.role = 'auditor';
BEGIN
  RETURN jsonb_build_object('role', a.role, 'staff_id', a.staff_id, 'deposits', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', d.id, 'branch_id', d.branch_id, 'patient', public.kasir_patient_json(d.tenant_id, d.patient_id, v_mask), 'amount', d.amount, 'method', d.method,
             'service', cv.name, 'starts_at', ap.starts_at, 'appointment_id', d.appointment_id, 'visit_id', v.id, 'received_at', d.received_at, 'group', g.name,
             'cause', c.cause, 'since', coalesce(c.confirmed_at, c.opened_at, d.received_at),
             'claimable', CASE WHEN g.name IN ('waiting','balance') THEN public.deposit_claimable(d) END,
             'refund_id', r.id, 'refund_state', r.state, 'asked_at', r.requested_at, 'due_at', r.requested_at + interval '7 days', 'refund_amount', r.amount,
             'forfeits', d.forfeits, 'care', CASE WHEN g.name = 'stuck' THEN public.visit_has_care(d.tenant_id, v.id) END) ORDER BY coalesce(r.requested_at, c.opened_at, ap.starts_at, d.received_at), d.id)
      FROM public.booking_deposits d
      LEFT JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
      LEFT JOIN public.catalog_versions cv ON cv.tenant_id = d.tenant_id AND cv.id = d.catalog_version_id
      LEFT JOIN public.visits v ON v.tenant_id = d.tenant_id AND v.appointment_id = d.appointment_id
      LEFT JOIN public.deposit_claims c ON c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.state <> 'closed'
      LEFT JOIN public.refunds r ON r.tenant_id = c.tenant_id AND r.id = c.refund_id AND r.state IN ('requested','approved')
      CROSS JOIN LATERAL (SELECT CASE WHEN r.id IS NOT NULL THEN 'asked' WHEN c.state = 'waiting' THEN 'waiting' WHEN c.state = 'unconfirmed' THEN 'unconfirmed'
             WHEN c.state = 'balance' THEN 'balance' WHEN d.state <> 'held' THEN NULL WHEN d.appointment_id IS NULL THEN 'imported'
             WHEN v.id IS NOT NULL AND v.closed_at IS NULL THEN 'arrived' WHEN v.id IS NOT NULL THEN 'stuck'
             -- rulebook 44: she did not come and nobody decided by closing
             WHEN ap.state IN ('booked','confirmed') AND (ap.starts_at AT TIME ZONE (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id))::date
                    < (clock_timestamp() AT TIME ZONE (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id))::date THEN 'missed' END AS name) g
     WHERE d.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR d.branch_id = a.branch_id) AND g.name IS NOT NULL
       AND (g.name <> 'balance' OR public.deposit_claimable(d) > 0
             AND NOT EXISTS (SELECT 1 FROM public.refunds pr WHERE pr.tenant_id = c.tenant_id AND pr.id = c.refund_id AND pr.state = 'paid'))), '[]'::jsonb),
    'forfeited', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'branch_id', d.branch_id, 'patient', public.kasir_patient_json(d.tenant_id, d.patient_id, v_mask), 'amount', d.amount,
             'service', cv.name, 'starts_at', ap.starts_at, 'at', d.decided_at, 'code', d.decision_code, 'by', s.display_name, 'mine', d.decided_by = a.staff_id) ORDER BY d.decided_at DESC, d.id)
      FROM public.booking_deposits d JOIN public.staff s ON s.tenant_id = d.tenant_id AND s.id = d.decided_by
      LEFT JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
      LEFT JOIN public.catalog_versions cv ON cv.tenant_id = d.tenant_id AND cv.id = d.catalog_version_id
     WHERE d.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR d.branch_id = a.branch_id) AND d.state = 'forfeited' AND d.decided_at > clock_timestamp() - interval '12 months'
       AND NOT EXISTS (SELECT 1 FROM public.deposit_corrections x WHERE x.tenant_id = d.tenant_id AND x.deposit_id = d.id)), '[]'::jsonb),
    'corrections', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'branch_id', x.branch_id, 'patient', public.kasir_patient_json(d.tenant_id, d.patient_id, v_mask), 'amount', x.amount,
             'kind', x.kind, 'reason', CASE WHEN v_mask THEN NULL ELSE x.reason END, 'at', x.decided_at, 'by', s.display_name, 'reversed_at', x.reversed_at) ORDER BY x.decided_at DESC, x.id)
      FROM public.deposit_corrections x JOIN public.booking_deposits d ON d.tenant_id = x.tenant_id AND d.id = x.deposit_id JOIN public.staff s ON s.tenant_id = x.tenant_id AND s.id = x.decided_by
     WHERE x.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) AND x.decided_at > clock_timestamp() - interval '12 months'), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- booking_hold_desk: 0277 body and two more: a booking made again that ran out as well, and late money until it is in the books. step: 'lapsed' (nobody did
-- anything), 'receive' (noted, no payment entered yet), 'refund' (entered, the promised refund is not asked for yet). The money is found by its reference, or as
-- a payment of the same sum without a bill, not in cash, since the deadline. lazy: one payment ends two notes of one patient with the same sum.
CREATE OR REPLACE FUNCTION public.booking_hold_desk(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
BEGIN
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not change appointments' USING ERRCODE = '42501';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', ap.id, 'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'service_name', v.name, 'starts_at', ap.starts_at, 'ends_at', ap.ends_at,
                                      'hold_until', ap.hold_until, 'amount', v.booking_dp_amount, 'step', s.step, 'late_amount', n.amount, 'reference', n.reference, 'outcome', n.outcome) ORDER BY ap.starts_at, ap.id)
      FROM public.appointments ap JOIN public.patients pt ON pt.tenant_id = ap.tenant_id AND pt.id = public.patient_canonical(ap.tenant_id, ap.patient_id)
      JOIN public.catalog_versions v ON v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id
      LEFT JOIN public.booking_hold_notes n ON n.tenant_id = ap.tenant_id AND n.appointment_id = ap.id AND n.kind = 'late_money'
      CROSS JOIN LATERAL (SELECT CASE
        WHEN n.id IS NULL THEN CASE WHEN ap.hold_until > clock_timestamp() - interval '14 days'
          AND (ap.channel = 'online' OR EXISTS (SELECT 1 FROM public.booking_hold_notes o WHERE o.tenant_id = ap.tenant_id AND o.new_appointment_id = ap.id))
          AND NOT EXISTS (SELECT 1 FROM public.booking_hold_notes o WHERE o.tenant_id = ap.tenant_id AND o.appointment_id = ap.id AND o.kind IN ('ended','rebooked')) THEN 'lapsed' END
        WHEN n.recorded_at <= clock_timestamp() - interval '90 days' THEN NULL
        WHEN NOT EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = ap.tenant_id AND y.patient_id = ANY (public.patient_cluster(ap.tenant_id, pt.id)) AND y.received_at >= ap.created_at
                            AND (upper(y.details ->> 'reference') = upper(n.reference)
                                 OR y.amount = n.amount AND y.invoice_id IS NULL AND y.method IN ('transfer','edc','qris_manual') AND y.received_at >= ap.hold_until)) THEN 'receive'
        WHEN n.outcome = 'refund' AND NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = ap.tenant_id AND r.patient_id = ANY (public.patient_cluster(ap.tenant_id, pt.id))
                            AND r.kind = 'balance' AND r.state <> 'failed' AND r.requested_at >= n.recorded_at) THEN 'refund' END AS step) s
     WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch AND ap.state = 'held' AND ap.hold_until <= clock_timestamp()
       AND ap.hold_until > clock_timestamp() - interval '180 days' AND s.step IS NOT NULL), '[]'::jsonb);
END
$$;
