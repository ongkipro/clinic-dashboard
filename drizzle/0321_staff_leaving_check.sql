-- 0321_staff_leaving_check: b-start-3 (check of N06 and P28)
-- 1. The manager's notice "Pekerjaan staf yang berhenti perlu dialihkan" (staff_left, 0241) asks for one step, but stayed in the bell after all of the work
--    was handed over. It now settles by itself as the other notices of that kind do (0288), branch by branch.
-- 2. Janji Terdampak named a performer only after they had left, not for an announced last working day or a lost role.
-- One new trigger function, one replaced reader (booking_resources_down, last body 0201). Expand only. REVIEW_REQUIRED (R3, access).

-- The person named by TG_ARGV[0] in the old row had one piece of work less. One index probe when there is no open notice about them.
-- While a last working day is only planned the notice stays: new work can still come in their name.
CREATE FUNCTION public.staff_left_settled() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_staff uuid := (to_jsonb(OLD) ->> TG_ARGV[0])::uuid;
BEGIN
  UPDATE public.notifications n SET settled_at = clock_timestamp()
   WHERE n.tenant_id = OLD.tenant_id AND n.subject_id = v_staff AND n.type = 'staff_left' AND n.acknowledged_at IS NULL AND n.settled_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                      WHERE s.tenant_id = n.tenant_id AND s.id = v_staff AND m.effective_to > clock_timestamp())
     AND NOT EXISTS (SELECT 1 FROM public.staff_work_items(n.tenant_id, v_staff, NULL, NULL) w WHERE w.branch_id IS NOT DISTINCT FROM n.branch_id);
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_left_settled() FROM PUBLIC;--> statement-breakpoint

CREATE TRIGGER appointments_staff_left_settled AFTER UPDATE OF performer_staff_id, state ON public.appointments FOR EACH ROW
  WHEN (OLD.performer_staff_id IS DISTINCT FROM NEW.performer_staff_id OR OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.staff_left_settled('performer_staff_id');--> statement-breakpoint
CREATE TRIGGER conversations_staff_left_settled AFTER UPDATE OF assignee_staff_id, state ON public.conversations FOR EACH ROW
  WHEN (OLD.assignee_staff_id IS NOT NULL AND (OLD.assignee_staff_id IS DISTINCT FROM NEW.assignee_staff_id OR OLD.state IS DISTINCT FROM NEW.state)) EXECUTE FUNCTION public.staff_left_settled('assignee_staff_id');--> statement-breakpoint
CREATE TRIGGER leads_staff_left_settled AFTER UPDATE OF assignee_staff_id, stage ON public.leads FOR EACH ROW
  WHEN (OLD.assignee_staff_id IS NOT NULL AND (OLD.assignee_staff_id IS DISTINCT FROM NEW.assignee_staff_id OR OLD.stage IS DISTINCT FROM NEW.stage)) EXECUTE FUNCTION public.staff_left_settled('assignee_staff_id');--> statement-breakpoint
CREATE TRIGGER followups_staff_left_settled AFTER UPDATE OF assignee_staff_id, state ON public.followups FOR EACH ROW
  WHEN (OLD.assignee_staff_id IS NOT NULL AND (OLD.assignee_staff_id IS DISTINCT FROM NEW.assignee_staff_id OR OLD.state IS DISTINCT FROM NEW.state)) EXECUTE FUNCTION public.staff_left_settled('assignee_staff_id');--> statement-breakpoint
CREATE TRIGGER cash_shifts_staff_left_settled AFTER UPDATE OF state ON public.cash_shifts FOR EACH ROW
  WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.staff_left_settled('cashier_id');--> statement-breakpoint
CREATE TRIGGER examinations_staff_left_settled AFTER UPDATE OF author_id, state ON public.examinations FOR EACH ROW
  WHEN (OLD.author_id IS DISTINCT FROM NEW.author_id OR OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.staff_left_settled('author_id');--> statement-breakpoint
CREATE TRIGGER guiding_bc_assignments_staff_left_settled AFTER UPDATE OF state ON public.guiding_bc_assignments FOR EACH ROW
  WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.staff_left_settled('staff_id');--> statement-breakpoint

-- booking_resources_down: 0201 body. The staff part asks per appointment, with the test of the mark "Petugas perlu diganti" (appointment_staffed, 0306).
CREATE OR REPLACE FUNCTION public.booking_resources_down(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not book' USING ERRCODE = '42501';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  RETURN coalesce((
    WITH down AS (
      SELECT 'room' AS kind, x.id, x.name, 'inactive' AS cause FROM public.rooms x
       WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch AND NOT x.is_active
      UNION ALL
      SELECT 'device', x.id, x.label, CASE WHEN x.is_active THEN 'out_of_service' ELSE 'inactive' END FROM public.branch_devices x
       WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch
         AND (NOT x.is_active OR 'out_of_service' = (
               SELECT e.result FROM public.logbook_entries e
                WHERE e.tenant_id = x.tenant_id AND e.branch_id = x.branch_id AND e.device_id = x.id AND e.kind IN ('calibration','maintenance')
                  AND NOT EXISTS (SELECT 1 FROM public.logbook_entries c WHERE c.tenant_id = e.tenant_id AND c.corrects = e.id)
                ORDER BY e.performed_on DESC, e.recorded_at DESC, e.id DESC LIMIT 1))
      UNION ALL
      SELECT 'staff', x.id, x.display_name, 'left' FROM public.staff x WHERE x.tenant_id = a.tenant_id
    ), held AS (
      SELECT w.kind, w.id, w.name, w.cause, count(*)::int AS n, min(ap.starts_at) AS first_at, max(ap.starts_at) AS last_at
        FROM down w
        JOIN public.resource_reservations r ON r.tenant_id = a.tenant_id AND r.branch_id = p_branch AND r.kind = w.kind AND r.resource_id = w.id AND r.active
        JOIN public.appointments ap ON ap.tenant_id = r.tenant_id AND ap.branch_id = r.branch_id AND ap.id = r.appointment_id
       WHERE public.appointment_live(ap) AND ap.ends_at > clock_timestamp()
         AND (w.kind <> 'staff' OR NOT public.appointment_staffed(ap, NULL, NULL))
       GROUP BY w.kind, w.id, w.name, w.cause
    )
    SELECT jsonb_agg(jsonb_build_object('kind', x.kind, 'id', x.id, 'name', x.name, 'cause', x.cause, 'count', x.n, 'first_at', x.first_at, 'last_at', x.last_at)
                     ORDER BY x.first_at, x.name) FROM held x), '[]'::jsonb);
END
$$;
