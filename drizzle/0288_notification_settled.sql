-- 0288_notification_settled: d-clinic
-- The bell counted every notice nobody had marked by hand: 306 "intake siap diperiksa" for a doctor with two patients waiting. A notice that asks for one step now
-- leaves the bell by itself when that step is done, for everyone it was sent to. It stays in the list "Semua"; who marked a notice by hand is kept as before.
-- Notices that tell something without a step of their own (a decision on a request, an expiry date) still wait for Tandai Selesai.
-- New functions only, no function is replaced. Expand only: one empty column, filled for the notices whose step is already done.

ALTER TABLE public.notifications ADD COLUMN settled_at timestamptz;--> statement-breakpoint
CREATE INDEX notifications_waiting_idx ON public.notifications USING btree (tenant_id, recipient_role, branch_id) WHERE acknowledged_at IS NULL AND settled_at IS NULL;--> statement-breakpoint
CREATE INDEX notifications_subject_open_idx ON public.notifications USING btree (tenant_id, subject_id) WHERE acknowledged_at IS NULL;--> statement-breakpoint

-- p_done false: the step is asked again (a complaint that is opened again), so the notice counts again.
CREATE FUNCTION public.notification_settle(p_tenant uuid, p_subject uuid, p_types text[], p_done boolean) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  UPDATE public.notifications SET settled_at = CASE WHEN p_done THEN clock_timestamp() END
   WHERE tenant_id = p_tenant AND subject_id = p_subject AND type = ANY (p_types) AND acknowledged_at IS NULL AND (settled_at IS NULL) = p_done
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.notification_settle(uuid, uuid, text[], boolean) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.notifications_settled_by_subject() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'visits' THEN
    IF NEW.doctor IN ('in_progress','done') OR NEW.closed_at IS NOT NULL THEN -- one doctor has taken the patient
      PERFORM public.notification_settle(NEW.tenant_id, NEW.id, '{intake_ready}', true);
    END IF;
    IF NEW.doctor = 'done' OR NEW.closed_at IS NOT NULL THEN
      PERFORM public.notification_settle(NEW.tenant_id, NEW.id, '{exam_handed_over}', true);
    END IF;
    IF NEW.closed_at IS NOT NULL THEN
      PERFORM public.notification_settle(NEW.tenant_id, NEW.id, '{supervisor_chosen}', true);
    END IF;
  ELSIF TG_TABLE_NAME = 'intake_verifications' THEN
    PERFORM public.notification_settle(f.tenant_id, f.visit_id, '{allergy_reported}', true)
       FROM public.intake_facts f
      WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.fact_id AND f.visit_id IS NOT NULL AND f.intake_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.intake_facts o WHERE o.tenant_id = f.tenant_id AND o.visit_id = f.visit_id AND o.kind = 'allergy' AND o.intake_id IS NULL
                         AND NOT EXISTS (SELECT 1 FROM public.intake_verifications w WHERE w.tenant_id = o.tenant_id AND w.fact_id = o.id));
  ELSIF TG_TABLE_NAME = 'clinical_requests' THEN
    PERFORM public.notification_settle(NEW.tenant_id, NEW.id, '{clinical_request_pending}', NEW.state <> 'pending');
  ELSIF TG_TABLE_NAME = 'complaint_tasks' THEN
    PERFORM public.notification_settle(NEW.tenant_id, NEW.id, '{complaint_klinis,complaint_layanan}', NEW.state <> 'open'); -- somebody took it
    PERFORM public.notification_settle(NEW.tenant_id, NEW.id, '{complaint_overdue}', NEW.state = 'resolved');
  ELSIF TG_TABLE_NAME = 'control_visit_requests' THEN
    PERFORM public.notification_settle(NEW.tenant_id, NEW.id, '{control_asked}', NEW.closed_at IS NOT NULL);
  ELSIF TG_TABLE_NAME = 'followup_calls' THEN
    PERFORM public.notification_settle(NEW.tenant_id, NEW.id, '{followup_unreached}', NEW.state <> 'waiting_doctor');
  ELSIF TG_TABLE_NAME = 'clinical_incidents' THEN
    PERFORM public.notification_settle(NEW.tenant_id, NEW.id, '{incident_reported}', NEW.state <> 'reported');
  ELSIF TG_TABLE_NAME = 'stock_alerts' THEN
    PERFORM public.notification_settle(NEW.tenant_id, NEW.id, '{stock_low,stock_empty,stock_near_expiry,stock_vial_lapsed}', NEW.resolved_at IS NOT NULL);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.notifications_settled_by_subject() FROM PUBLIC;--> statement-breakpoint

CREATE TRIGGER visits_settle_notices AFTER UPDATE OF doctor, closed_at ON public.visits FOR EACH ROW WHEN (OLD.doctor IS DISTINCT FROM NEW.doctor OR OLD.closed_at IS DISTINCT FROM NEW.closed_at) EXECUTE FUNCTION public.notifications_settled_by_subject();--> statement-breakpoint
CREATE TRIGGER intake_verifications_settle_notices AFTER INSERT ON public.intake_verifications FOR EACH ROW EXECUTE FUNCTION public.notifications_settled_by_subject();--> statement-breakpoint
CREATE TRIGGER clinical_requests_settle_notices AFTER UPDATE OF state ON public.clinical_requests FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.notifications_settled_by_subject();--> statement-breakpoint
CREATE TRIGGER complaint_tasks_settle_notices AFTER UPDATE OF state ON public.complaint_tasks FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.notifications_settled_by_subject();--> statement-breakpoint
CREATE TRIGGER control_visit_requests_settle_notices AFTER UPDATE OF closed_at ON public.control_visit_requests FOR EACH ROW WHEN (OLD.closed_at IS DISTINCT FROM NEW.closed_at) EXECUTE FUNCTION public.notifications_settled_by_subject();--> statement-breakpoint
CREATE TRIGGER followup_calls_settle_notices AFTER UPDATE OF state ON public.followup_calls FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.notifications_settled_by_subject();--> statement-breakpoint
CREATE TRIGGER clinical_incidents_settle_notices AFTER UPDATE OF state ON public.clinical_incidents FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.notifications_settled_by_subject();--> statement-breakpoint
CREATE TRIGGER stock_alerts_settle_notices AFTER UPDATE OF resolved_at ON public.stock_alerts FOR EACH ROW WHEN (OLD.resolved_at IS DISTINCT FROM NEW.resolved_at) EXECUTE FUNCTION public.notifications_settled_by_subject();--> statement-breakpoint

-- The notices whose step was done before this migration.
UPDATE public.notifications n SET settled_at = now()
 WHERE n.acknowledged_at IS NULL AND (
   EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = n.tenant_id AND v.id = n.subject_id AND (
         n.type = 'intake_ready' AND (v.doctor IN ('in_progress','done') OR v.closed_at IS NOT NULL)
      OR n.type = 'exam_handed_over' AND (v.doctor = 'done' OR v.closed_at IS NOT NULL)
      OR n.type = 'supervisor_chosen' AND v.closed_at IS NOT NULL
      OR n.type = 'allergy_reported' AND NOT EXISTS (SELECT 1 FROM public.intake_facts o WHERE o.tenant_id = v.tenant_id AND o.visit_id = v.id AND o.kind = 'allergy' AND o.intake_id IS NULL
                         AND NOT EXISTS (SELECT 1 FROM public.intake_verifications w WHERE w.tenant_id = o.tenant_id AND w.fact_id = o.id))))
   OR n.type = 'clinical_request_pending' AND EXISTS (SELECT 1 FROM public.clinical_requests x WHERE x.tenant_id = n.tenant_id AND x.id = n.subject_id AND x.state <> 'pending')
   OR n.type IN ('complaint_klinis','complaint_layanan') AND EXISTS (SELECT 1 FROM public.complaint_tasks x WHERE x.tenant_id = n.tenant_id AND x.id = n.subject_id AND x.state <> 'open')
   OR n.type = 'complaint_overdue' AND EXISTS (SELECT 1 FROM public.complaint_tasks x WHERE x.tenant_id = n.tenant_id AND x.id = n.subject_id AND x.state = 'resolved')
   OR n.type = 'control_asked' AND EXISTS (SELECT 1 FROM public.control_visit_requests x WHERE x.tenant_id = n.tenant_id AND x.id = n.subject_id AND x.closed_at IS NOT NULL)
   OR n.type = 'followup_unreached' AND EXISTS (SELECT 1 FROM public.followup_calls x WHERE x.tenant_id = n.tenant_id AND x.id = n.subject_id AND x.state <> 'waiting_doctor')
   OR n.type = 'incident_reported' AND EXISTS (SELECT 1 FROM public.clinical_incidents x WHERE x.tenant_id = n.tenant_id AND x.id = n.subject_id AND x.state <> 'reported')
   OR n.type IN ('stock_low','stock_empty','stock_near_expiry','stock_vial_lapsed') AND EXISTS (SELECT 1 FROM public.stock_alerts x WHERE x.tenant_id = n.tenant_id AND x.id = n.subject_id AND x.resolved_at IS NOT NULL));
