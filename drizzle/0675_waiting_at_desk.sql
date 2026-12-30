-- 0675_waiting_at_desk: a request that keeps a patient or a cashier waiting tells the person who decides at once (wave 40, PIM-01).
-- Six kinds of approval hold up the desk. Until now nobody was told: the event ApprovalRequested has no reader. One notice per request, to the manager of the branch when
-- that manager may decide it and is not the only one who asked, otherwise to the owner. It ends with the decision, with the withdrawal, or with the day.
-- Expand only: one kind of notice, one trigger function, two triggers, one more line in notice_done, one reader for the bill. No table and no signature changes; the former app shows the notice too.
-- Risk: R3 (approvals), REVIEW_REQUIRED.

INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('approval_waiting_now', 'Pasien atau kasir menunggu persetujuan', '{manager,owner}', '{approval}', false);--> statement-breakpoint

-- Whether a manager may decide depends on the amount, the day and the count, and the discount line and the cash count are written after approval_request in the same
-- transaction: so this runs at the commit. Without a bound clinic the manager functions answer false and the owner is told. IDs only: no amount, name or reason.
CREATE FUNCTION public.approval_waiting_ring() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a public.approvals;
  v_manager boolean;
BEGIN
  SELECT * INTO a FROM public.approvals x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.id AND x.state = 'pending';
  IF NOT FOUND THEN -- decided or withdrawn before the commit
    RETURN NULL;
  END IF;
  v_manager := CASE a.type
    WHEN 'manual_discount' THEN public.approval_manager_decides_discount(a.id)
    WHEN 'invoice_void' THEN public.approval_manager_decides_void(a.id)
    WHEN 'refund_exception' THEN public.approval_manager_decides_refund(a.id)
    WHEN 'cash_shift_variance' THEN public.approval_manager_decides_shift(a.id)
    WHEN 'payment_method_correction' THEN true
    WHEN 'payment_cancel' THEN true
    ELSE false END
    AND EXISTS (SELECT 1 FROM public.staff_branches sb
                  JOIN public.staff_roles r ON r.tenant_id = sb.tenant_id AND r.id = sb.staff_role_id AND r.role = 'manager'
                  JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.staff_id
                  JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                 WHERE sb.tenant_id = a.tenant_id AND sb.branch_id = a.branch_id AND s.id <> a.requested_by
                   AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()));
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
  VALUES (a.tenant_id, 'approval_waiting_now', CASE WHEN v_manager THEN 'manager' ELSE 'owner' END, a.branch_id, 'approval', a.id, a.requested_by);
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.approval_waiting_ring() FROM PUBLIC;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER approvals_ring_desk AFTER INSERT ON public.approvals DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.type IN ('manual_discount', 'invoice_void', 'payment_method_correction', 'payment_cancel', 'refund_exception', 'cash_shift_variance'))
  EXECUTE FUNCTION public.approval_waiting_ring();--> statement-breakpoint

-- 0674 body (its room_time_over: a drip still waits on its target in 'procedure') with the first two lines of the CASE.
CREATE OR REPLACE FUNCTION public.notice_done(n public.notifications) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t uuid := n.tenant_id;
  s uuid := n.subject_id;
  v_today date := CASE WHEN n.branch_id IS NULL THEN (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date ELSE public.safety_today(n.tenant_id, n.branch_id) END;
BEGIN
  RETURN CASE n.type
    -- The desk (0675). After the day of the request nobody stands at the desk any more; the request itself stays in Persetujuan.
    WHEN 'approval_waiting_now' THEN NOT EXISTS (SELECT 1 FROM public.approvals x WHERE x.tenant_id = t AND x.id = s AND x.state = 'pending')
      OR (n.created_at AT TIME ZONE coalesce((SELECT b.timezone FROM public.branches b WHERE b.tenant_id = t AND b.id = n.branch_id), 'Asia/Jakarta'))::date < v_today
    -- People
    WHEN 'leave_requested' THEN NOT EXISTS (SELECT 1 FROM public.leave_requests x WHERE x.tenant_id = t AND x.id = s AND x.state = 'pending')
    WHEN 'commission_question' THEN NOT EXISTS (SELECT 1 FROM public.commission_questions x WHERE x.tenant_id = t AND x.id = s AND x.state <> 'answered')
    WHEN 'credential_expiry' THEN EXISTS (SELECT 1 FROM public.staff_credentials x WHERE x.tenant_id = t AND (x.id = s AND x.state IN ('rejected','suspended','revoked') OR x.replaces = s AND x.state IN ('verified','suspended','revoked')))
    WHEN 'competence_letter_due' THEN EXISTS (SELECT 1 FROM public.staff_competence_letters l JOIN public.staff_competence_letters x ON x.tenant_id = l.tenant_id AND x.staff_id = l.staff_id AND (x.recorded_at, x.id) > (l.recorded_at, l.id)
                                               WHERE l.tenant_id = t AND l.id = s)
    WHEN 'delegation_due' THEN NOT EXISTS (SELECT 1 FROM public.treatment_delegations d WHERE d.tenant_id = t AND d.id = s AND d.revoked_at IS NULL
                                              AND NOT EXISTS (SELECT 1 FROM public.treatment_delegations x WHERE x.tenant_id = d.tenant_id AND x.branch_id = d.branch_id AND x.staff_id = d.staff_id AND x.category = d.category
                                                                 AND x.revoked_at IS NULL AND x.valid_until > d.valid_until))
    WHEN 'branch_paper_expiry' THEN EXISTS (SELECT 1 FROM public.branch_papers p JOIN public.branch_papers x ON x.tenant_id = p.tenant_id AND x.branch_id = p.branch_id AND x.kind = p.kind
                                                AND lower(x.title) IS NOT DISTINCT FROM lower(p.title) AND (x.recorded_at, x.id) > (p.recorded_at, p.id) WHERE p.tenant_id = t AND p.id = s)
    -- Patients and the room
    WHEN 'waitlist_offer' THEN NOT EXISTS (SELECT 1 FROM public.waitlist_entries x WHERE x.tenant_id = t AND x.id = s AND x.state = 'offered')
    WHEN 'pickup_doctor' THEN NOT EXISTS (SELECT 1 FROM public.prescription_pickups x JOIN public.prescriptions r ON r.tenant_id = x.tenant_id AND r.id = x.prescription_id WHERE x.tenant_id = t AND r.visit_id = s AND x.state = 'doctor')
    WHEN 'room_needs_doctor' THEN EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = t AND v.id = s AND v.closed_at IS NOT NULL)
      OR EXISTS (SELECT 1 FROM public.treatment_marks x WHERE x.tenant_id = t AND x.visit_id = s AND x.kind = 'wait_doctor' AND NOT x.is_on AND x.set_at > n.created_at)
    WHEN 'room_time_over' THEN NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t AND e.visit_id = s AND e.state IN ('started','paused') AND CASE WHEN e.stage IN ('anesthesia','recovery') THEN e.stage_started_at WHEN e.stage = 'procedure' THEN public.treatment_infusion_since(e) END <= n.created_at
                                              AND NOT EXISTS (SELECT 1 FROM public.treatment_marks x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id AND x.kind = 'target' AND x.set_at > n.created_at))
    WHEN 'incident_report_due' THEN NOT EXISTS (SELECT 1 FROM public.clinical_incident_reports x WHERE x.tenant_id = t AND x.incident_id = s AND x.sent_on IS NULL AND x.withdrawn_at IS NULL)
    WHEN 'incident_report_line' THEN NOT EXISTS (SELECT 1 FROM public.clinical_incident_reports x WHERE x.tenant_id = t AND x.incident_id = s AND x.channel IN ('bpom_obat','bpom_kosmetik','kemenkes_alat') AND x.sent_on IS NULL AND x.withdrawn_at IS NULL)
    -- Money
    WHEN 'addition_unpaid_finished' THEN NOT EXISTS (SELECT 1 FROM public.treatment_executions e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
                                              WHERE e.tenant_id = t AND e.plan_item_id = s AND e.counted AND v.closed_at IS NULL AND NOT public.addition_paid(t, e.visit_id, s) AND NOT public.package_execution_covered(t, e.id))
    WHEN 'instalment_due' THEN NOT EXISTS (SELECT 1 FROM public.instalment_schedules x WHERE x.tenant_id = t AND x.id = s AND x.state = 'active'
                                              AND public.instalment_target_paid(t, x.package_id, x.receivable_id) - x.base_paid
                                                  < (SELECT sum(r.amount) FROM public.instalment_rows r WHERE r.tenant_id = t AND r.schedule_id = s AND r.seq <= (SELECT max(y.seq) FROM public.instalment_rows y WHERE y.tenant_id = t AND y.schedule_id = s AND y.reminded_on IS NOT NULL)))
    WHEN 'medicine_stopped' THEN EXISTS (SELECT 1 FROM public.refunds x WHERE x.tenant_id = t AND x.invoice_id = s AND x.requested_at >= n.created_at AND x.state <> 'failed')
    WHEN 'package_ending' THEN NOT EXISTS (SELECT 1 FROM public.packages x WHERE x.tenant_id = t AND x.id = s AND x.state = 'active'
                                              AND EXISTS (SELECT 1 FROM public.package_sessions y WHERE y.tenant_id = t AND y.package_id = s AND y.state IN ('available','reserved'))
                                              AND NOT EXISTS (SELECT 1 FROM public.package_extensions y WHERE y.tenant_id = t AND y.package_id = s AND y.kind <> 'restore' AND y.created_at > n.created_at))
    WHEN 'session_reversal_asked' THEN NOT EXISTS (SELECT 1 FROM public.package_session_reversals x WHERE x.tenant_id = t AND x.session_id = s AND x.state = 'requested')
    WHEN 'session_reversal_confirmed' THEN NOT EXISTS (SELECT 1 FROM public.package_session_reversals x WHERE x.tenant_id = t AND x.session_id = s AND x.state = 'confirmed')
    WHEN 'supplier_account_check' THEN NOT EXISTS (SELECT 1 FROM public.supplier_accounts x WHERE x.tenant_id = t AND x.supplier_id = s AND x.state = 'waiting')
    WHEN 'vendor_invoice_reminder' THEN NOT EXISTS (SELECT 1 FROM public.vendor_invoices x WHERE x.tenant_id = t AND x.id = s AND x.state = 'issued')
    WHEN 'vendor_slip_missing' THEN NOT EXISTS (SELECT 1 FROM public.vendor_invoices x WHERE x.tenant_id = t AND x.id = s AND x.state = 'issued' AND (public.vendor_withholding_now(x.id, v_today)).lapsed)
    -- Goods and devices
    WHEN 'transfer_difference' THEN public.transfer_differences_decided(t, s)
    WHEN 'transfer_difference_special' THEN public.transfer_differences_decided(t, s)
    WHEN 'transfer_difference_late' THEN public.transfer_differences_decided(t, s)
    WHEN 'device_problem' THEN NOT EXISTS (SELECT 1 FROM public.device_reports x WHERE x.tenant_id = t AND x.device_id = s AND x.closed_at IS NULL)
    WHEN 'device_head_low' THEN NOT EXISTS (SELECT 1 FROM public.device_heads x WHERE x.tenant_id = t AND x.device_id = s AND x.removed_at IS NULL AND public.device_head_low(x))
    WHEN 'device_warranty_ending' THEN NOT EXISTS (SELECT 1 FROM public.device_cards x WHERE x.tenant_id = t AND x.device_id = s AND x.warranty_until = x.warranty_told AND x.warranty_until >= v_today)
    WHEN 'logbook_calibration_due' THEN NOT EXISTS (SELECT 1 FROM public.device_schedules x WHERE x.tenant_id = t AND x.id = s AND x.active AND x.next_due_on <= v_today)
    WHEN 'logbook_maintenance_due' THEN NOT EXISTS (SELECT 1 FROM public.device_schedules x WHERE x.tenant_id = t AND x.id = s AND x.active AND x.next_due_on <= v_today)
    -- Logbook: a later reading of the same place inside its limits (a correction counts as one); a kit without an open problem; waste that was taken.
    WHEN 'temperature_out' THEN EXISTS (SELECT 1 FROM public.logbook_entries e JOIN public.logbook_entries x ON x.tenant_id = e.tenant_id AND x.kind = 'temperature' AND x.place_id = e.place_id AND x.recorded_at > e.recorded_at AND x.performed_on >= e.performed_on AND NOT x.out_of_range
                                                AND NOT EXISTS (SELECT 1 FROM public.logbook_entries c WHERE c.tenant_id = x.tenant_id AND c.corrects = x.id) WHERE e.tenant_id = t AND e.id = s)
    WHEN 'kit_opened' THEN public.safety_kit_state(t, n.branch_id, v_today) -> 'problems' = '[]'::jsonb
    WHEN 'kit_problem' THEN public.safety_kit_state(t, n.branch_id, v_today) -> 'problems' = '[]'::jsonb
    WHEN 'waste_near_limit' THEN NOT public.waste_open(t, s)
    -- Site and reminders
    WHEN 'automation_proposed' THEN NOT EXISTS (SELECT 1 FROM public.automation_scenario_drafts x WHERE x.tenant_id = t AND x.id = s AND x.state = 'pending')
    WHEN 'site_text_waiting' THEN NOT EXISTS (SELECT 1 FROM public.public_web_fields x WHERE x.tenant_id = t AND x.item_id = s AND public.site_text_waits(x))
  END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.notice_done(public.notifications) FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER approvals_notice_end AFTER UPDATE OF state ON public.approvals FOR EACH ROW WHEN (OLD.state = 'pending' AND NEW.state <> 'pending')
  EXECUTE FUNCTION public.notices_recheck('{approval_waiting_now}', 'id');--> statement-breakpoint

-- What waits on one bill, for its page: the lines whose discount waits and the request to cancel the bill. invoice_lines is closed to the cashier and the manager
-- (invoice_readable) and approvals_read hides the request of a colleague, so whoever may open the bill hears that it waits and who decides; the id and the time only
-- when approvals_read would show the row. Never a reason or a name.
CREATE FUNCTION public.kasir_waiting(p_invoice uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  i public.invoices;
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('line', w.line, 'mine', ap.requested_by = a.staff_id,
                                        'approval_id', CASE WHEN a.role IN ('owner','manager') OR ap.requested_by = a.staff_id THEN ap.id END,
                                        'requested_at', CASE WHEN a.role IN ('owner','manager') OR ap.requested_by = a.staff_id THEN ap.requested_at END,
                                        'manager_decides', CASE WHEN w.line IS NULL THEN public.approval_manager_decides_void(ap.id) ELSE public.approval_manager_decides_discount(ap.id) END)
                     ORDER BY ap.requested_at, ap.id)
      FROM (SELECT l.id AS line, l.discount_approval_id AS approval FROM public.invoice_lines l
             WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.discount_approval_id IS NOT NULL
            UNION ALL
            SELECT NULL, x.id FROM public.approvals x WHERE x.tenant_id = i.tenant_id AND x.type = 'invoice_void' AND x.subject_id = i.id) w
      JOIN public.approvals ap ON ap.tenant_id = i.tenant_id AND ap.id = w.approval AND ap.state = 'pending'), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.kasir_waiting(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.kasir_waiting(uuid) TO clinic_app;--> statement-breakpoint

-- What already waits since this morning. No clinic is bound here, so these few go to the owner; older ones tell nobody.
INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
SELECT a.tenant_id, 'approval_waiting_now', 'owner', a.branch_id, 'approval', a.id, a.requested_by
  FROM public.approvals a LEFT JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = a.branch_id
 WHERE a.state = 'pending' AND a.type IN ('manual_discount', 'invoice_void', 'payment_method_correction', 'payment_cancel', 'refund_exception', 'cash_shift_variance')
   AND (a.requested_at AT TIME ZONE coalesce(b.timezone, 'Asia/Jakarta'))::date = (clock_timestamp() AT TIME ZONE coalesce(b.timezone, 'Asia/Jakarta'))::date;
