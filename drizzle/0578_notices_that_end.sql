-- 0578_notices_that_end: rshell
-- AU-people-settings-6: the bell stood at 30 to 50 for the front desk, the manager, the facility head and the pharmacist, so nobody read it. Two causes. A notice that asks
-- for a step stayed when the step was done (leave, transfer difference, repaired device, unpaid addition, waiting list, instalment, temperature, papers and permits: 0288
-- ended eleven kinds only), and a notice that only tells something ("Permintaan Anda disetujui") counted as work until somebody closed it, for everybody.
--   1. notification_types.news: tells something, asks for nothing. It does not count in the bell. It is read per person (notifications.read_by), so a notice to a role never
--      disappears for the others; a notice to one person has ended when that person has opened it. This changes on purpose what 0288 chose for these kinds.
--   2. notice_done: ONE place that says when the step of a kind is done. The triggers below only ask it again when the subject changed; the worker asks once a day, for what
--      ends by the calendar.
-- AU-growth-vendor-8: a proposal for the reminders (automation_scenario_drafts) tells the owner and Admin Pusat, a treatment text of the site that waits for its clinical
-- check tells the facility head and the owner; both end with the decision.
-- Expand only: two columns with a default, new functions and triggers; notification_ack is replaced (body of 0048 plus the part for news). Risk: access.

ALTER TABLE public.notification_types ADD COLUMN news boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE public.notifications ADD COLUMN read_by uuid[] NOT NULL DEFAULT '{}';--> statement-breakpoint
CREATE INDEX notifications_type_open_idx ON public.notifications USING btree (tenant_id, type) WHERE acknowledged_at IS NULL AND settled_at IS NULL;--> statement-breakpoint

INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('automation_proposed', 'Usulan pengingat dan aftercare menunggu keputusan', '{owner,admin_pusat}', '{automation_draft}', false),
  ('site_text_waiting', 'Teks perawatan di situs menunggu pemeriksaan klinis', '{owner,facility_head}', '{catalog_item}', false);--> statement-breakpoint

UPDATE public.notification_types SET news = true WHERE key IN (
  'attendance_corrected', 'clinic_renamed', 'clinical_request_approved', 'clinical_values_changed', 'commission_answered', 'commission_paid', 'device_arrived',
  'goods_request_answered', 'interval_rule_changed', 'medicine_refused', 'pay_paid', 'referral_voucher_back', 'request_approved', 'request_declined', 'session_reversal_done',
  'site_domain_active', 'site_domain_ended', 'staff_joined_by_admin_invite', 'stock_mark_removed', 'stock_use_first', 'tenant_lifecycle');--> statement-breakpoint

-- The registry itself is platform-only; the screens need the keys.
CREATE FUNCTION public.notification_news() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(array_agg(key ORDER BY key), '{}') FROM public.notification_types WHERE news
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.notification_news() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.notification_news() TO clinic_app;--> statement-breakpoint

-- One news notice (p_id), or all of them raised up to p_until ("Tandai semua dibaca": what came in since the page was drawn stays). Only news, only what this person may
-- see now, only for this person. Work is never closed here.
CREATE FUNCTION public.notification_read(p_id uuid, p_until timestamptz) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := public.app_tenant_id();
  v_staff uuid := public.app_staff_id();
  v_n integer;
BEGIN
  IF v_tenant IS NULL OR v_staff IS NULL OR public.app_acting_role() IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: reading needs a staff context' USING ERRCODE = '42501';
  END IF;
  IF (p_id IS NULL) = (p_until IS NULL) THEN
    RAISE EXCEPTION 'name one notice or a time' USING ERRCODE = '22023'; -- programming error
  END IF;
  UPDATE public.notifications n SET read_by = n.read_by || v_staff, settled_at = CASE WHEN n.recipient_staff_id IS NOT NULL THEN clock_timestamp() END
   WHERE n.tenant_id = v_tenant AND n.acknowledged_at IS NULL AND n.settled_at IS NULL AND n.type = ANY (public.notification_news())
     AND (n.id = p_id OR n.created_at <= p_until) AND NOT (v_staff = ANY (n.read_by))
     AND public.notification_visible(n.recipient_role, n.recipient_staff_id, n.branch_id);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.notification_read(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.notification_read(uuid, timestamptz) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.notification_ack(p_notification uuid) RETURNS timestamptz
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := public.app_tenant_id();
  v_staff uuid := public.app_staff_id();
  v_role text := public.app_acting_role();
  n public.notifications;
BEGIN
  IF v_tenant IS NULL OR v_staff IS NULL OR v_role IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: acknowledging needs a staff context' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO n FROM public.notifications WHERE tenant_id = v_tenant AND id = p_notification FOR UPDATE;
  IF NOT FOUND OR public.notification_visible(n.recipient_role, n.recipient_staff_id, n.branch_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: notification not found' USING ERRCODE = 'P0002';
  END IF;
  -- The staff member must really hold the acting role in an active membership.
  IF NOT EXISTS (SELECT 1 FROM public.staff s
                   JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                   JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role = v_role
                  WHERE s.tenant_id = v_tenant AND s.id = v_staff
                    AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: bound context is not an active membership with that role' USING ERRCODE = '42501';
  END IF;
  IF n.acknowledged_at IS NOT NULL THEN
    RETURN n.acknowledged_at;
  END IF;
  -- News is read by one person; it never ends for the others who got it.
  IF n.type = ANY (public.notification_news()) THEN
    PERFORM public.notification_read(n.id, NULL);
    RETURN now();
  END IF;
  UPDATE public.notifications
     SET acknowledged_by = v_staff, acknowledged_as = v_role, acknowledged_at = now(),
         acknowledged_name = (SELECT display_name FROM public.staff WHERE tenant_id = v_tenant AND id = v_staff)
   WHERE tenant_id = v_tenant AND id = p_notification
   RETURNING acknowledged_at INTO n.acknowledged_at;
  RETURN n.acknowledged_at;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.notification_ack(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.notification_ack(uuid) TO clinic_app;--> statement-breakpoint

-- A treatment text that is meant for the site and may not stand there yet: nobody checked it, or the service got a new version since (situs/labels.ts textState).
CREATE FUNCTION public.site_text_waits(w public.public_web_fields) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT w.published AND EXISTS (SELECT 1 FROM public.catalog_versions v WHERE v.tenant_id = w.tenant_id AND v.item_id = w.item_id AND v.state = 'active' AND v.version IS DISTINCT FROM w.clinical_reviewed_version)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_text_waits(public.public_web_fields) FROM PUBLIC;--> statement-breakpoint

-- How many wait, for the homes of the two who decide.
CREATE FUNCTION public.site_texts_waiting() RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF public.app_tenant_id() IS NULL OR public.app_role_in(ARRAY['owner','facility_head']) IS NOT TRUE THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only who checks the texts of the site' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT count(*) FROM public.public_web_fields w WHERE w.tenant_id = public.app_tenant_id() AND public.site_text_waits(w))::integer;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_texts_waiting() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_texts_waiting() TO clinic_app;--> statement-breakpoint

-- Is the step this notice asked for done? NULL: this kind has no rule here (it ends by its own function, or by hand).
CREATE FUNCTION public.notice_done(n public.notifications) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t uuid := n.tenant_id;
  s uuid := n.subject_id;
  v_today date := CASE WHEN n.branch_id IS NULL THEN (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date ELSE public.safety_today(n.tenant_id, n.branch_id) END;
BEGIN
  RETURN CASE n.type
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
    WHEN 'room_time_over' THEN NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t AND e.visit_id = s AND e.state IN ('started','paused') AND e.stage IN ('anesthesia','recovery') AND e.stage_started_at <= n.created_at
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

CREATE FUNCTION public.transfer_differences_decided(p_tenant uuid, p_transfer uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.depot_transfer_differences f CROSS JOIN LATERAL public.transfer_difference_left(f) o WHERE f.tenant_id = p_tenant AND f.transfer_id = p_transfer AND o.quantity > 0)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_differences_decided(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- Ends the open notices of these kinds whose step is done. p_subject and p_branch narrow it (NULL: all of the clinic). p_again: the step can come back on the SAME matter (a refused
-- decision, a payment that was cancelled), and then the notice counts again.
CREATE FUNCTION public.notices_end(p_tenant uuid, p_types text[], p_subject uuid, p_branch uuid, p_again boolean) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_n integer;
BEGIN
  UPDATE public.notifications n SET settled_at = clock_timestamp()
   WHERE n.tenant_id = p_tenant AND n.type = ANY (p_types) AND n.acknowledged_at IS NULL AND n.settled_at IS NULL
     AND (p_subject IS NULL OR n.subject_id = p_subject) AND (p_branch IS NULL OR n.branch_id = p_branch) AND public.notice_done(n);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF p_again AND p_subject IS NOT NULL THEN
    UPDATE public.notifications n SET settled_at = NULL
     WHERE n.tenant_id = p_tenant AND n.type = ANY (p_types) AND n.acknowledged_at IS NULL AND n.settled_at IS NOT NULL AND n.subject_id = p_subject AND NOT public.notice_done(n);
  END IF;
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.notices_end(uuid, text[], uuid, uuid, boolean) FROM PUBLIC;--> statement-breakpoint

-- Trigger arguments: the kinds; the column that names the subject ('' = every open notice of these kinds, at the branch of the row where it has one); 'again'.
CREATE FUNCTION public.notices_recheck() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r jsonb := to_jsonb(NEW);
BEGIN
  IF TG_ARGV[1] = '' THEN
    PERFORM public.notices_end(NEW.tenant_id, TG_ARGV[0]::text[], NULL, (r ->> 'branch_id')::uuid, false);
  ELSIF r ->> TG_ARGV[1] IS NOT NULL THEN
    PERFORM public.notices_end(NEW.tenant_id, TG_ARGV[0]::text[], (r ->> TG_ARGV[1])::uuid, NULL, TG_NARGS > 2);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.notices_recheck() FROM PUBLIC;--> statement-breakpoint

-- Money: what a payment, a visit that ends or a changed receivable means for an unpaid addition and a late instalment.
CREATE FUNCTION public.notices_recheck_money() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'payment_allocations' THEN
    PERFORM public.notices_end(l.tenant_id, '{addition_unpaid_finished}', l.plan_item_id, NULL, true) FROM public.invoice_lines l WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.invoice_line_id AND l.plan_item_id IS NOT NULL;
    PERFORM public.notices_end(x.tenant_id, '{instalment_due}', x.id, NULL, true) FROM public.instalment_schedules x JOIN public.packages p ON p.tenant_id = x.tenant_id AND p.id = x.package_id
      WHERE x.tenant_id = NEW.tenant_id AND p.invoice_line_id = NEW.invoice_line_id;
  ELSIF TG_TABLE_NAME = 'receivables' THEN
    PERFORM public.notices_end(x.tenant_id, '{instalment_due}', x.id, NULL, true) FROM public.instalment_schedules x WHERE x.tenant_id = NEW.tenant_id AND x.receivable_id = NEW.id;
  ELSE -- visits: the patient has left, what was owed is a receivable now
    PERFORM public.notices_end(e.tenant_id, '{addition_unpaid_finished}', e.plan_item_id, NULL, false) FROM public.treatment_executions e WHERE e.tenant_id = NEW.tenant_id AND e.visit_id = NEW.id AND e.counted;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.notices_recheck_money() FROM PUBLIC;--> statement-breakpoint

CREATE TRIGGER leave_requests_notices AFTER UPDATE OF state ON public.leave_requests FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.notices_recheck('{leave_requested}', 'id');--> statement-breakpoint
CREATE TRIGGER commission_questions_notices AFTER UPDATE OF state ON public.commission_questions FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.notices_recheck('{commission_question}', 'id');--> statement-breakpoint
CREATE TRIGGER staff_credentials_notices AFTER INSERT OR UPDATE OF state ON public.staff_credentials FOR EACH ROW WHEN (NEW.state <> 'pending') EXECUTE FUNCTION public.notices_recheck('{credential_expiry}', '');--> statement-breakpoint
CREATE TRIGGER staff_competence_letters_notices AFTER INSERT ON public.staff_competence_letters FOR EACH ROW EXECUTE FUNCTION public.notices_recheck('{competence_letter_due}', '');--> statement-breakpoint
CREATE TRIGGER treatment_delegations_notices AFTER INSERT OR UPDATE OF revoked_at ON public.treatment_delegations FOR EACH ROW EXECUTE FUNCTION public.notices_recheck('{delegation_due}', '');--> statement-breakpoint
CREATE TRIGGER branch_papers_notices AFTER INSERT ON public.branch_papers FOR EACH ROW EXECUTE FUNCTION public.notices_recheck('{branch_paper_expiry}', '');--> statement-breakpoint
CREATE TRIGGER waitlist_entries_notices AFTER UPDATE OF state ON public.waitlist_entries FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.notices_recheck('{waitlist_offer}', 'id');--> statement-breakpoint
CREATE TRIGGER prescription_pickups_notices AFTER UPDATE OF state ON public.prescription_pickups FOR EACH ROW WHEN (OLD.state = 'doctor' AND NEW.state <> 'doctor') EXECUTE FUNCTION public.notices_recheck('{pickup_doctor}', '');--> statement-breakpoint
CREATE TRIGGER treatment_marks_notices AFTER INSERT ON public.treatment_marks FOR EACH ROW WHEN (NEW.kind IN ('wait_doctor','target')) EXECUTE FUNCTION public.notices_recheck('{room_needs_doctor,room_time_over}', 'visit_id');--> statement-breakpoint
CREATE TRIGGER treatment_executions_notices AFTER UPDATE OF state, stage, stage_started_at ON public.treatment_executions FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state OR OLD.stage IS DISTINCT FROM NEW.stage) EXECUTE FUNCTION public.notices_recheck('{room_time_over}', 'visit_id');--> statement-breakpoint
CREATE TRIGGER visits_room_notices AFTER UPDATE OF closed_at ON public.visits FOR EACH ROW WHEN (OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL) EXECUTE FUNCTION public.notices_recheck('{room_needs_doctor,room_time_over}', 'id');--> statement-breakpoint
CREATE TRIGGER visits_money_notices AFTER UPDATE OF closed_at ON public.visits FOR EACH ROW WHEN (OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL) EXECUTE FUNCTION public.notices_recheck_money();--> statement-breakpoint
CREATE TRIGGER clinical_incident_reports_notices AFTER UPDATE OF sent_on, withdrawn_at ON public.clinical_incident_reports FOR EACH ROW EXECUTE FUNCTION public.notices_recheck('{incident_report_due,incident_report_line}', 'incident_id');--> statement-breakpoint
-- After payment_allocations_instalment_paid (names are called in the order of the alphabet), which ends a schedule that is paid.
CREATE TRIGGER payment_allocations_notices AFTER INSERT ON public.payment_allocations FOR EACH ROW EXECUTE FUNCTION public.notices_recheck_money();--> statement-breakpoint
CREATE TRIGGER receivables_notices AFTER UPDATE OF collected_amount, state ON public.receivables FOR EACH ROW WHEN (OLD.collected_amount IS DISTINCT FROM NEW.collected_amount OR OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.notices_recheck_money();--> statement-breakpoint
CREATE TRIGGER instalment_schedules_notices AFTER UPDATE OF state ON public.instalment_schedules FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.notices_recheck('{instalment_due}', 'id');--> statement-breakpoint
CREATE TRIGGER refunds_notices AFTER INSERT OR UPDATE OF state ON public.refunds FOR EACH ROW EXECUTE FUNCTION public.notices_recheck('{medicine_stopped}', 'invoice_id', 'again');--> statement-breakpoint
CREATE TRIGGER packages_notices AFTER UPDATE OF state ON public.packages FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.notices_recheck('{package_ending}', 'id');--> statement-breakpoint
CREATE TRIGGER package_extensions_notices AFTER INSERT ON public.package_extensions FOR EACH ROW EXECUTE FUNCTION public.notices_recheck('{package_ending}', 'package_id');--> statement-breakpoint
CREATE TRIGGER package_sessions_notices AFTER UPDATE OF state ON public.package_sessions FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state AND NEW.state NOT IN ('available','reserved')) EXECUTE FUNCTION public.notices_recheck('{package_ending}', 'package_id');--> statement-breakpoint
CREATE TRIGGER package_session_reversals_notices AFTER UPDATE OF state ON public.package_session_reversals FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.notices_recheck('{session_reversal_asked,session_reversal_confirmed}', 'session_id');--> statement-breakpoint
CREATE TRIGGER supplier_accounts_notices AFTER UPDATE OF state ON public.supplier_accounts FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.notices_recheck('{supplier_account_check}', 'supplier_id');--> statement-breakpoint
-- At the end of the transaction: the audit row of the vendor commands comes before the notice (lock order, 0289).
CREATE CONSTRAINT TRIGGER vendor_invoices_notices AFTER UPDATE OF state ON public.vendor_invoices DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.notices_recheck('{vendor_invoice_reminder,vendor_slip_missing}', 'id');--> statement-breakpoint
CREATE TRIGGER depot_transfer_decisions_notices AFTER INSERT OR UPDATE OF state ON public.depot_transfer_decisions FOR EACH ROW EXECUTE FUNCTION public.notices_recheck('{transfer_difference,transfer_difference_special,transfer_difference_late}', 'transfer_id', 'again');--> statement-breakpoint
CREATE TRIGGER device_reports_notices AFTER UPDATE OF closed_at ON public.device_reports FOR EACH ROW WHEN (NEW.closed_at IS NOT NULL) EXECUTE FUNCTION public.notices_recheck('{device_problem}', 'device_id');--> statement-breakpoint
CREATE TRIGGER device_heads_notices AFTER UPDATE OF removed_at ON public.device_heads FOR EACH ROW WHEN (NEW.removed_at IS NOT NULL) EXECUTE FUNCTION public.notices_recheck('{device_head_low}', 'device_id');--> statement-breakpoint
CREATE TRIGGER device_cards_notices AFTER UPDATE OF warranty_until ON public.device_cards FOR EACH ROW WHEN (OLD.warranty_until IS DISTINCT FROM NEW.warranty_until) EXECUTE FUNCTION public.notices_recheck('{device_warranty_ending}', 'device_id');--> statement-breakpoint
CREATE TRIGGER device_schedules_notices AFTER UPDATE OF next_due_on, active ON public.device_schedules FOR EACH ROW EXECUTE FUNCTION public.notices_recheck('{logbook_calibration_due,logbook_maintenance_due}', 'id');--> statement-breakpoint
CREATE TRIGGER logbook_entries_notices AFTER INSERT ON public.logbook_entries FOR EACH ROW WHEN (NEW.kind IN ('temperature','emergency_kit','waste_stored')) EXECUTE FUNCTION public.notices_recheck('{temperature_out,kit_opened,kit_problem,waste_near_limit}', '');--> statement-breakpoint
CREATE TRIGGER waste_handover_items_notices AFTER INSERT ON public.waste_handover_items FOR EACH ROW EXECUTE FUNCTION public.notices_recheck('{waste_near_limit}', 'stored_id');--> statement-breakpoint

-- AU-growth-vendor-8: who decides is told.
CREATE FUNCTION public.automation_proposed_tell() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.notifications (tenant_id, type, recipient_role, subject_kind, subject_id, raised_by)
  SELECT NEW.tenant_id, 'automation_proposed', r, 'automation_draft', NEW.id, NEW.proposed_by FROM unnest(ARRAY['owner','admin_pusat']) r;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.automation_proposed_tell() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER automation_scenario_drafts_tell AFTER INSERT ON public.automation_scenario_drafts FOR EACH ROW WHEN (NEW.state = 'pending') EXECUTE FUNCTION public.automation_proposed_tell();--> statement-breakpoint
CREATE TRIGGER automation_scenario_drafts_notices AFTER UPDATE OF state ON public.automation_scenario_drafts FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.notices_recheck('{automation_proposed}', 'id');--> statement-breakpoint

-- One open notice for a treatment and a role, however often the text is saved; the role that saved it is not told by itself.
CREATE FUNCTION public.site_text_tell() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.notifications (tenant_id, type, recipient_role, subject_kind, subject_id, raised_by)
  SELECT w.tenant_id, 'site_text_waiting', r, 'catalog_item', w.item_id, public.app_staff_id() FROM public.public_web_fields w CROSS JOIN unnest(ARRAY['facility_head','owner']) r
   WHERE w.tenant_id = NEW.tenant_id AND w.item_id = NEW.item_id AND public.site_text_waits(w) AND r IS DISTINCT FROM public.app_acting_role()
     AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.tenant_id = w.tenant_id AND n.type = 'site_text_waiting' AND n.subject_id = w.item_id AND n.recipient_role = r
                        AND n.acknowledged_at IS NULL AND n.settled_at IS NULL);
  PERFORM public.notices_end(NEW.tenant_id, '{site_text_waiting}', NEW.item_id, NULL, false);
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_text_tell() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER public_web_fields_tell AFTER INSERT OR UPDATE ON public.public_web_fields FOR EACH ROW EXECUTE FUNCTION public.site_text_tell();--> statement-breakpoint
-- At the end of the transaction, for the lock order as well.
CREATE CONSTRAINT TRIGGER catalog_versions_site_text AFTER INSERT OR UPDATE OF state ON public.catalog_versions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.state = 'active') EXECUTE FUNCTION public.site_text_tell();--> statement-breakpoint

-- What ends by the calendar (a warranty that is over, a schedule that was moved, a slip that came in), and news to a role that is older than 30 days: nobody reads it any more,
-- and it stays under Semua. Once a day.
CREATE FUNCTION public.notices_end_tenant(p_tenant uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_n integer;
  v_old integer;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'notices_end_tenant runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  v_n := public.notices_end(p_tenant, (SELECT array_agg(key) FROM public.notification_types WHERE NOT news), NULL, NULL, false);
  UPDATE public.notifications SET settled_at = clock_timestamp()
   WHERE tenant_id = p_tenant AND acknowledged_at IS NULL AND settled_at IS NULL AND type = ANY (public.notification_news()) AND created_at < clock_timestamp() - interval '30 days';
  GET DIAGNOSTICS v_old = ROW_COUNT;
  RETURN v_n + v_old;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.notices_end_tenant(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.notices_end_tenant(uuid) TO clinic_app;--> statement-breakpoint

-- What is already done, and what already waits.
UPDATE public.notifications n SET settled_at = now() WHERE n.acknowledged_at IS NULL AND n.settled_at IS NULL AND public.notice_done(n);--> statement-breakpoint
INSERT INTO public.notifications (tenant_id, type, recipient_role, subject_kind, subject_id, raised_by, created_at)
SELECT d.tenant_id, 'automation_proposed', r, 'automation_draft', d.id, d.proposed_by, d.proposed_at FROM public.automation_scenario_drafts d CROSS JOIN unnest(ARRAY['owner','admin_pusat']) r WHERE d.state = 'pending';--> statement-breakpoint
INSERT INTO public.notifications (tenant_id, type, recipient_role, subject_kind, subject_id, raised_by, created_at)
SELECT w.tenant_id, 'site_text_waiting', r, 'catalog_item', w.item_id, w.updated_by, w.updated_at FROM public.public_web_fields w CROSS JOIN unnest(ARRAY['facility_head','owner']) r WHERE public.site_text_waits(w);
