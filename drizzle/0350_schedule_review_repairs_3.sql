-- 0350_schedule_review_repairs_3: r-schedule
-- The outside review of 0317 itself. 0317 is in the commit of 2026-12-24 09:44 with its first form, so the later form of three bodies stands here.
-- Expand-only: three functions replaced, nothing added; owner, grants, volatility, security and search_path stay.
-- 1. booking_hold_desk (0317 body): a newer note whose money is not in the books yet brought settled notes back on the list, and one payout could be asked for twice.
-- A payment belongs to one note and a payout to one promise (or to as many as its sum covers), the newest it can belong to first; a note without its own leaves
-- the older ones alone: "short" is how many of the notes up to this one have none, and it grows only at such a note.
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
        WHEN NOT EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = ap.tenant_id AND y.patient_id = ANY (public.patient_cluster(ap.tenant_id, pt.id)) AND y.received_at >= ap.created_at AND upper(y.details ->> 'reference') = upper(n.reference))
          AND (SELECT x.short > greatest(0, x.before) FROM (SELECT w.id, w.short, max(w.short) OVER (ORDER BY w.k ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS before
                 FROM (SELECT o.id, row_number() OVER late AS k, row_number() OVER late - (SELECT count(*) FROM public.payments y WHERE y.tenant_id = ap.tenant_id AND y.patient_id = ANY (public.patient_cluster(ap.tenant_id, pt.id)) AND y.received_at >= h.hold_until
                                AND y.amount = n.amount AND y.invoice_id IS NULL AND y.method IN ('transfer','edc','qris_manual')
                                AND NOT EXISTS (SELECT 1 FROM public.booking_hold_notes z WHERE z.tenant_id = n.tenant_id AND z.kind = 'late_money' AND upper(z.reference) = upper(y.details ->> 'reference'))) AS short
                         FROM public.booking_hold_notes o JOIN public.appointments h ON h.tenant_id = o.tenant_id AND h.id = o.appointment_id
                        WHERE o.tenant_id = n.tenant_id AND o.kind = 'late_money' AND o.amount = n.amount AND h.patient_id = ANY (public.patient_cluster(ap.tenant_id, pt.id))
                          AND NOT EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = h.tenant_id AND y.patient_id = ANY (public.patient_cluster(ap.tenant_id, pt.id)) AND y.received_at >= h.created_at AND upper(y.details ->> 'reference') = upper(o.reference))
                       WINDOW late AS (ORDER BY h.hold_until DESC, o.id DESC)) w) x WHERE x.id = n.id) THEN 'receive'
        WHEN n.outcome = 'refund' AND (SELECT x.short > greatest(0, x.before) AND x.paid < x.promised FROM (SELECT w.*, max(w.short) OVER (ORDER BY w.k ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS before
                 FROM (SELECT o.id, row_number() OVER late AS k, row_number() OVER late - r.n AS short, r.paid, sum(o.amount) OVER late AS promised
                         FROM public.booking_hold_notes o JOIN public.appointments h ON h.tenant_id = o.tenant_id AND h.id = o.appointment_id
                        CROSS JOIN LATERAL (SELECT count(*) AS n, coalesce(sum(f.amount), 0) AS paid FROM public.refunds f WHERE f.tenant_id = ap.tenant_id AND f.patient_id = ANY (public.patient_cluster(ap.tenant_id, pt.id))
                                               AND f.kind = 'balance' AND f.state <> 'failed' AND f.requested_at >= o.recorded_at) r
                        WHERE o.tenant_id = n.tenant_id AND o.kind = 'late_money' AND o.outcome = 'refund' AND h.patient_id = ANY (public.patient_cluster(ap.tenant_id, pt.id))
                       WINDOW late AS (ORDER BY o.recorded_at DESC, o.id DESC)) w) x WHERE x.id = n.id) THEN 'refund' END AS step) s
     WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch AND ap.state = 'held' AND ap.hold_until <= clock_timestamp()
       AND (n.id IS NOT NULL OR ap.hold_until > clock_timestamp() - interval '180 days') AND s.step IS NOT NULL), '[]'::jsonb);
END
$$;--> statement-breakpoint
-- 2. appointment_reschedule (0317 body): "any performer" at the booked time was refused or not by the order of the pick. At the same time another performer is named.
CREATE OR REPLACE FUNCTION public.appointment_reschedule(p_appointment uuid, p_start timestamptz, p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  b public.branches;
  v public.catalog_versions;
  v_end timestamptz;
  p record;
  v_new uuid := public.uuid_generate_v7();
  x uuid;
BEGIN
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches WHERE tenant_id = ap.tenant_id AND id = ap.branch_id;
  -- the present version of the booked service (DEPOSIT-13); a version that was replaced can be moved, a service no longer offered here cannot
  SELECT n.* INTO v FROM public.catalog_versions c JOIN public.catalog_versions n ON n.tenant_id = c.tenant_id AND n.item_id = c.item_id AND n.state = 'active'
   WHERE c.tenant_id = ap.tenant_id AND c.id = ap.catalog_version_id AND n.treatment_min IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.branch_services bs WHERE bs.tenant_id = n.tenant_id AND bs.branch_id = ap.branch_id AND bs.item_id = n.item_id);
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: service_gone' USING ERRCODE = '55000';
  END IF;
  IF p_start IS NULL OR p_start < clock_timestamp() - interval '1 minute' OR p_start > clock_timestamp() + interval '366 days'
     OR extract(epoch FROM (p_start AT TIME ZONE b.timezone)::time) % 900 <> 0 OR p_start = ap.starts_at AND (p_staff IS NULL OR p_staff = ap.performer_staff_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start' USING ERRCODE = '22023';
  END IF;
  v_end := p_start + make_interval(mins => public.booking_minutes(v));
  PERFORM public.appointment_release(ap);
  IF EXISTS (SELECT 1 FROM public.appointments o WHERE o.tenant_id = ap.tenant_id AND o.patient_id = ANY (public.patient_cluster(ap.tenant_id, public.patient_canonical(ap.tenant_id, ap.patient_id))) AND o.id <> ap.id
              AND public.appointment_live(o) AND public.appointment_expected(o) < v_end AND p_start < public.appointment_expected(o) + (o.ends_at - o.starts_at)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_overlap' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO p FROM public.booking_pick(ap.tenant_id, ap.branch_id, v.id, p_start, v_end, p_staff);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.appointments (id, tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state,
                                   channel, source, campaign, note, created_by, created_as)
  VALUES (v_new, ap.tenant_id, ap.branch_id, ap.patient_id, v.id, p.staff_id, p_start, v_end, 'booked',
          ap.channel, ap.source, ap.campaign, ap.note, public.app_staff_id(), public.app_acting_role());
  BEGIN
    INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
    VALUES (ap.tenant_id, ap.branch_id, v_new, 'staff', p.staff_id, p_start, v_end);
    FOREACH x IN ARRAY p.rooms LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
      VALUES (ap.tenant_id, ap.branch_id, v_new, 'room', x, p_start, v_end);
    END LOOP;
    FOREACH x IN ARRAY p.devices LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
      VALUES (ap.tenant_id, ap.branch_id, v_new, 'device', x, p_start, v_end);
    END LOOP;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END;
  PERFORM public.catalog_version_reference(v.id);
  UPDATE public.appointments SET state = 'rescheduled', rescheduled_to = v_new, state_changed_at = clock_timestamp(), state_changed_by = public.app_staff_id()
   WHERE tenant_id = ap.tenant_id AND id = ap.id;
  PERFORM public.deposit_on_patient_change(ap, 'patient_reschedule', false); -- T-077: the new appointment carries no DP
  PERFORM public.appointment_changed(ap, 'AppointmentRescheduled', 'appointment_rescheduled', jsonb_build_object('new_appointment_id', v_new));
  RETURN jsonb_build_object('appointment_id', v_new, 'starts_at', p_start, 'ends_at', v_end, 'staff_id', p.staff_id,
                            'rooms', to_jsonb(p.rooms), 'devices', to_jsonb(p.devices));
END
$$;--> statement-breakpoint
-- 3. staff_work_items (0317 body): a treatment that has begun asked for any clinical role; now the roles of its service count, as for a booking.
CREATE OR REPLACE FUNCTION public.staff_work_items(p_tenant uuid, p_staff uuid, p_minus_role text, p_minus_branch uuid)
 RETURNS TABLE(kind text, id uuid, branch_id uuid, patient_id uuid, starts_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT 'appointment', ap.id, ap.branch_id, ap.patient_id, ap.starts_at FROM public.appointments ap
   WHERE ap.tenant_id = p_tenant AND ap.performer_staff_id = p_staff AND ap.state <> 'arrived' AND public.appointment_live(ap) AND public.appointment_expected(ap) + (ap.ends_at - ap.starts_at) > clock_timestamp()
     AND NOT public.appointment_staffed(ap, p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'waiting', v.id, v.branch_id, v.patient_id, v.checked_in_at FROM public.visits v
    JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
   WHERE v.tenant_id = p_tenant AND v.closed_at IS NULL
     AND (v.checked_in_at AT TIME ZONE b.timezone)::date = (clock_timestamp() AT TIME ZONE b.timezone)::date
     AND (EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = v.tenant_id AND ap.id = v.appointment_id AND ap.performer_staff_id = p_staff
                     AND NOT public.appointment_staffed(ap, p_minus_role, p_minus_branch))
            AND (v.doctor IN ('not_started','in_progress') OR v.treatment IN ('not_started','in_progress'))
          OR EXISTS (SELECT 1 FROM public.treatment_executions e JOIN public.plan_items i ON i.tenant_id = e.tenant_id AND i.id = e.plan_item_id
                      WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.performer_staff_id = p_staff AND e.finished_at IS NULL
                        AND NOT public.staff_works_at(p_tenant, p_staff, v.branch_id, coalesce((SELECT array_agg(DISTINCT r.role) FROM public.service_staff_eligibility s
                              CROSS JOIN LATERAL unnest(CASE WHEN s.role IS NOT NULL THEN ARRAY[s.role] WHEN s.staff_id = p_staff THEN ARRAY['doctor','nurse','therapist'] ELSE '{}' END) r(role)
                             WHERE s.tenant_id = i.tenant_id AND s.version_id = i.catalog_version_id AND s.mode IN ('performs','supervised')), ARRAY['doctor','nurse','therapist']),
                              clock_timestamp(), p_minus_role, p_minus_branch)))
  UNION ALL
  SELECT 'exam', e.id, e.branch_id, e.patient_id, e.created_at FROM public.examinations e
   WHERE e.tenant_id = p_tenant AND e.author_id = p_staff AND e.state = 'draft'
     AND NOT public.staff_works_at(p_tenant, p_staff, e.branch_id, ARRAY['doctor'], 'infinity', p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'chat', c.id, c.branch_id, c.patient_id, c.last_inbound_at FROM public.conversations c
   WHERE c.tenant_id = p_tenant AND c.assignee_staff_id = p_staff AND c.state = 'open'
     AND NOT public.staff_works_at(p_tenant, p_staff, c.branch_id, ARRAY['central_cs','manager','fo_cashier','bc'], 'infinity', p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'lead', l.id, l.branch_id, l.patient_id, l.created_at FROM public.leads l
   WHERE l.tenant_id = p_tenant AND l.assignee_staff_id = p_staff AND l.stage NOT IN ('converted','lost')
     AND NOT public.staff_works_at(p_tenant, p_staff, l.branch_id, ARRAY['central_cs','bc','manager'], 'infinity', p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'followup', f.id, f.branch_id, f.patient_id, f.created_at FROM public.followups f
   WHERE f.tenant_id = p_tenant AND f.assignee_staff_id = p_staff AND f.state = 'open'
     AND NOT public.staff_works_at(p_tenant, p_staff, f.branch_id, CASE WHEN f.role_queue = 'bc' THEN ARRAY['bc'] ELSE ARRAY['central_cs','manager'] END, 'infinity', p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'cash', s.id, s.branch_id, NULL, s.opened_at FROM public.cash_shifts s
   WHERE s.tenant_id = p_tenant AND s.cashier_id = p_staff AND s.state IN ('open','recount')
     AND NOT public.staff_works_at(p_tenant, p_staff, s.branch_id, ARRAY[s.cashier_role], 'infinity', p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'plan', cp.id, cp.branch_id, cp.patient_id, g.effective_from FROM public.guiding_bc_assignments g
    JOIN public.care_plans cp ON cp.tenant_id = g.tenant_id AND cp.id = g.care_plan_id AND cp.state = 'active'
   WHERE g.tenant_id = p_tenant AND g.staff_id = p_staff AND g.state = 'active'
     AND NOT public.staff_works_at(p_tenant, p_staff, cp.branch_id, ARRAY['bc'], 'infinity', p_minus_role, p_minus_branch)
$function$;
