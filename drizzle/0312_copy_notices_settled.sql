-- 0312_copy_notices_settled: d-lead
-- Notices of a record copy (0228) stayed in the bell of every doctor, records officer and facility head of the branch after the copy was checked, and in the
-- privacy officer's after the request was closed: 0288 settles a notice whose step is done, but these two types came with none. New function and triggers only.
CREATE FUNCTION public.record_copy_notices_settled() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'record_copy_tasks' THEN -- moved: the move tells the new branch after this; checked; or the check is asked again
    PERFORM public.notification_settle(NEW.tenant_id, NEW.id, '{record_copy_wanted}', NEW.branch_id <> OLD.branch_id OR NEW.approved_at IS NOT NULL);
  ELSE
    PERFORM public.notification_settle(NEW.tenant_id, NEW.id, '{record_copy_checked}', true);
    PERFORM public.notification_settle(t.tenant_id, t.id, '{record_copy_wanted}', true) FROM public.record_copy_tasks t WHERE t.tenant_id = NEW.tenant_id AND t.request_id = NEW.id;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_notices_settled() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER record_copy_tasks_settle_notices AFTER UPDATE OF approved_at, branch_id ON public.record_copy_tasks FOR EACH ROW
  WHEN (OLD.approved_at IS DISTINCT FROM NEW.approved_at OR OLD.branch_id IS DISTINCT FROM NEW.branch_id) EXECUTE FUNCTION public.record_copy_notices_settled();--> statement-breakpoint
CREATE TRIGGER data_subject_requests_settle_notices AFTER UPDATE OF state ON public.data_subject_requests FOR EACH ROW
  WHEN (NEW.state = 'closed' AND OLD.state <> 'closed') EXECUTE FUNCTION public.record_copy_notices_settled();--> statement-breakpoint
-- The notices whose step was done before this migration.
UPDATE public.notifications n SET settled_at = now()
 WHERE n.acknowledged_at IS NULL AND n.settled_at IS NULL AND (
   n.type = 'record_copy_wanted' AND EXISTS (SELECT 1 FROM public.record_copy_tasks t JOIN public.data_subject_requests r ON r.tenant_id = t.tenant_id AND r.id = t.request_id
     WHERE t.tenant_id = n.tenant_id AND t.id = n.subject_id AND (t.approved_at IS NOT NULL OR r.state = 'closed' OR t.branch_id IS DISTINCT FROM n.branch_id))
   OR n.type = 'record_copy_checked' AND EXISTS (SELECT 1 FROM public.data_subject_requests r WHERE r.tenant_id = n.tenant_id AND r.id = n.subject_id AND r.state = 'closed'));
