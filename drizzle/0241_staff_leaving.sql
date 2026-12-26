-- 0241_staff_leaving: b-start-3
-- P28 (ACCESS-26): someone leaves, loses a role or a branch. Access ends at once and is never refused for open work. The work that stays in their
-- name is read live (staff_work_items), so there is no task table to keep in step: the list empties itself as the work is given to others. The
-- manager of each branch gets one notification, not one per kind. Nothing is cancelled by the system. Expand-only: new functions, one
-- notification type, five replaced functions (last bodies: 0026 staff_end_membership, staff_role_remove, staff_branch_set; 0060
-- staff_available; 0062 appointments_guard). The invitation drafts of the software company (0044) lose their grants at the end of this file.

INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('staff_left', 'Pekerjaan staf yang berhenti perlu dialihkan', '{manager}', '{staff}', false);--> statement-breakpoint

-- ── Who still works where ────────────────────────────────────────────────────────────────────────────────────────
-- Does this person hold one of the roles at the branch at p_at? 'infinity' asks for someone who stays: an announced leave already answers no.
-- p_minus_role / p_minus_branch: the answer as if that role (at that branch) were already taken away; '*' = the whole membership.
CREATE FUNCTION public.staff_works_at(p_tenant uuid, p_staff uuid, p_branch uuid, p_roles text[], p_at timestamptz, p_minus_role text, p_minus_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_minus_role IS DISTINCT FROM '*' AND EXISTS (
    SELECT 1 FROM public.staff s
      JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
      JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role = ANY (p_roles)
     WHERE s.tenant_id = p_tenant AND s.id = p_staff
       AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > greatest(p_at, clock_timestamp()))
       AND (r.role IN ('owner','admin_pusat','finance','central_cs','marketing','purchasing','auditor') AND p_minus_role IS DISTINCT FROM r.role
            OR EXISTS (SELECT 1 FROM public.staff_branches sb
                        WHERE sb.tenant_id = r.tenant_id AND sb.staff_role_id = r.id AND (p_branch IS NULL OR sb.branch_id = p_branch)
                          AND NOT (p_minus_role IS NOT DISTINCT FROM r.role AND (p_minus_branch IS NULL OR sb.branch_id = p_minus_branch)))))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_works_at(uuid, uuid, uuid, text[], timestamptz, text, uuid) FROM PUBLIC;--> statement-breakpoint

-- The open work in someone's name that they no longer do there. kind: appointment (booked, later than now) · waiting (their patient is in the
-- clinic today) · exam (unsigned) · chat · lead · followup · cash (a shift not closed) · plan (a care plan they guide).
CREATE FUNCTION public.staff_work_items(p_tenant uuid, p_staff uuid, p_minus_role text, p_minus_branch uuid)
RETURNS TABLE (kind text, id uuid, branch_id uuid, patient_id uuid, starts_at timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'appointment', ap.id, ap.branch_id, ap.patient_id, ap.starts_at FROM public.appointments ap
   WHERE ap.tenant_id = p_tenant AND ap.performer_staff_id = p_staff AND ap.state <> 'arrived' AND public.appointment_live(ap) AND ap.ends_at > clock_timestamp()
     AND NOT public.staff_works_at(p_tenant, p_staff, ap.branch_id, ARRAY['doctor','nurse','therapist'], ap.starts_at, p_minus_role, p_minus_branch)
  UNION ALL
  SELECT 'waiting', v.id, v.branch_id, v.patient_id, v.checked_in_at FROM public.visits v
    JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
   WHERE v.tenant_id = p_tenant AND v.closed_at IS NULL
     AND (v.checked_in_at AT TIME ZONE b.timezone)::date = (clock_timestamp() AT TIME ZONE b.timezone)::date
     AND (EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = v.tenant_id AND ap.id = v.appointment_id AND ap.performer_staff_id = p_staff)
            AND (v.doctor IN ('not_started','in_progress') OR v.treatment IN ('not_started','in_progress'))
          OR EXISTS (SELECT 1 FROM public.treatment_executions e
                      WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.performer_staff_id = p_staff AND e.finished_at IS NULL))
     AND NOT public.staff_works_at(p_tenant, p_staff, v.branch_id, ARRAY['doctor','nurse','therapist'], clock_timestamp(), p_minus_role, p_minus_branch)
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
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_work_items(uuid, uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint

-- One notification per branch with open work, to its manager; without a manager there (or for chats without a branch), to the person who ended the
-- access. None while an unread one for the same person and branch waits. p_always: an announced leave tells every branch of the person.
-- Counting must never hold an end of access back, so a failure here is a warning, not a refusal.
CREATE FUNCTION public.staff_left_notify(p_tenant uuid, p_staff uuid, p_by uuid, p_always boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b record;
  v_manager boolean;
BEGIN
  FOR b IN SELECT DISTINCT w.branch_id FROM public.staff_work_items(p_tenant, p_staff, NULL, NULL) w
           UNION SELECT sb.branch_id FROM public.staff_branches sb WHERE p_always AND sb.tenant_id = p_tenant AND sb.staff_id = p_staff LOOP
    v_manager := b.branch_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.staff_branches sb
        JOIN public.staff s ON s.tenant_id = sb.tenant_id AND s.id = sb.staff_id
        JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
       WHERE sb.tenant_id = p_tenant AND sb.branch_id = b.branch_id AND sb.role = 'manager' AND sb.staff_id <> p_staff
         AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()));
    INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
    SELECT p_tenant, 'staff_left', CASE WHEN v_manager THEN 'manager' END, CASE WHEN NOT v_manager THEN p_by END, b.branch_id, 'staff', p_staff, p_by
     WHERE NOT EXISTS (SELECT 1 FROM public.notifications n
                        WHERE n.tenant_id = p_tenant AND n.type = 'staff_left' AND n.subject_id = p_staff AND n.branch_id IS NOT DISTINCT FROM b.branch_id
                          AND n.acknowledged_at IS NULL);
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'staff_left_notify: %', SQLSTATE;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_left_notify(uuid, uuid, uuid, boolean) FROM PUBLIC;--> statement-breakpoint

-- ── Ending access: the bodies of 0026, plus the notification ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.staff_end_membership(p_staff uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_membership uuid;
BEGIN
  SELECT * INTO a FROM public.staff_admin_lock();
  v_membership := public.staff_target(a.tenant_id, a.staff_id, p_staff);
  IF NOT public.staff_admin_may_touch(a.tenant_id, a.role, p_staff) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: this staff member is managed by the owner' USING ERRCODE = '42501';
  END IF;
  -- clock_timestamp: after a lock wait, now() (the transaction start) may lie before this
  -- membership's start; greatest() keeps effective_to after effective_from.
  UPDATE public.memberships SET effective_to = greatest(clock_timestamp(), effective_from + interval '1 microsecond')
   WHERE tenant_id = a.tenant_id AND id = v_membership AND (effective_to IS NULL OR effective_to > clock_timestamp());
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: membership already ended' USING ERRCODE = '55000';
  END IF;
  PERFORM public.staff_duties_end(a.tenant_id, p_staff, a.staff_id);
  PERFORM public.staff_invitations_recheck(a.tenant_id, p_staff);
  PERFORM public.audit_append('settings_change', 'membership_revocation',
    public.staff_revoke(a.tenant_id, v_membership, NULL, 'membership_ended', a.staff_id), 'success', 'membership_ended');
  PERFORM public.staff_left_notify(a.tenant_id, p_staff, a.staff_id, false);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.staff_role_remove(p_staff uuid, p_role text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_membership uuid;
  v_role_id uuid;
BEGIN
  SELECT * INTO a FROM public.staff_admin_lock();
  v_membership := public.staff_target(a.tenant_id, a.staff_id, p_staff);
  IF a.role = 'admin_pusat' AND p_role NOT IN ('manager','fo_cashier','bc','doctor','nurse','therapist','pharmacist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: removing this role needs the owner' USING ERRCODE = '42501';
  END IF;
  IF NOT public.staff_admin_may_touch(a.tenant_id, a.role, p_staff) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: this staff member is managed by the owner' USING ERRCODE = '42501';
  END IF;
  SELECT id INTO v_role_id FROM public.staff_roles WHERE tenant_id = a.tenant_id AND staff_id = p_staff AND role = p_role;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: role not held' USING ERRCODE = 'P0002';
  END IF;
  DELETE FROM public.staff_branches WHERE tenant_id = a.tenant_id AND staff_role_id = v_role_id;
  DELETE FROM public.staff_roles WHERE tenant_id = a.tenant_id AND id = v_role_id;
  PERFORM public.audit_append('settings_change', 'membership_revocation',
    public.staff_revoke(a.tenant_id, v_membership, NULL, 'role_removed', a.staff_id, p_role), 'success', 'role_removed');
  -- IAM-13: duties exist only on an Owner or Admin Pusat; they end with the last such role.
  IF NOT EXISTS (SELECT 1 FROM public.staff_roles WHERE tenant_id = a.tenant_id AND staff_id = p_staff AND role IN ('owner','admin_pusat')) THEN
    PERFORM public.staff_duties_end(a.tenant_id, p_staff, a.staff_id);
  END IF;
  PERFORM public.staff_invitations_recheck(a.tenant_id, p_staff);
  PERFORM public.staff_left_notify(a.tenant_id, p_staff, a.staff_id, false);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.staff_branch_set(p_staff uuid, p_role text, p_branch uuid, p_assigned boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_membership uuid;
  v_role_id uuid;
  v_row uuid;
BEGIN
  SELECT * INTO a FROM public.staff_admin_lock();
  v_membership := public.staff_target(a.tenant_id, a.staff_id, p_staff);
  IF NOT public.staff_admin_may_touch(a.tenant_id, a.role, p_staff) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: this staff member is managed by the owner' USING ERRCODE = '42501';
  END IF;
  SELECT id INTO v_role_id FROM public.staff_roles
   WHERE tenant_id = a.tenant_id AND staff_id = p_staff AND role = p_role
     AND p_role IN ('manager','facility_head','records_officer','fo_cashier','bc','doctor','nurse','therapist','pharmacist');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch role not held' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE tenant_id = a.tenant_id AND id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_assigned THEN
    INSERT INTO public.staff_branches (tenant_id, staff_role_id, staff_id, role, branch_id)
    VALUES (a.tenant_id, v_role_id, p_staff, p_role, p_branch) ON CONFLICT DO NOTHING RETURNING id INTO v_row;
    IF v_row IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: branch already assigned' USING ERRCODE = '55000';
    END IF;
    PERFORM public.audit_append('settings_change', 'staff_branch', v_row, 'success', 'branch_assigned');
  ELSE
    DELETE FROM public.staff_branches WHERE tenant_id = a.tenant_id AND staff_role_id = v_role_id AND branch_id = p_branch;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: branch not assigned' USING ERRCODE = 'P0002';
    END IF;
    PERFORM public.audit_append('settings_change', 'membership_revocation',
      public.staff_revoke(a.tenant_id, v_membership, NULL, 'branch_removed', a.staff_id, p_role, p_branch), 'success', 'branch_removed');
    PERFORM public.staff_left_notify(a.tenant_id, p_staff, a.staff_id, false);
  END IF;
END
$$;--> statement-breakpoint

-- An announced leave: access lasts until the end of the last working day at the clinic (the latest of the person's branches). Every access check
-- compares effective_to with the clock, so nothing has to run on that day. An Owner or Admin Pusat is ended on the day itself, because their
-- duties and the invitations they sent end with them.
CREATE FUNCTION public.staff_end_membership_on(p_staff uuid, p_last_day date) RETURNS timestamptz
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_membership uuid;
  v_end timestamptz;
BEGIN
  SELECT * INTO a FROM public.staff_admin_lock();
  v_membership := public.staff_target(a.tenant_id, a.staff_id, p_staff);
  IF NOT public.staff_admin_may_touch(a.tenant_id, a.role, p_staff)
     OR EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = a.tenant_id AND r.staff_id = p_staff AND r.role IN ('owner','admin_pusat')) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a last day is not planned for this staff member' USING ERRCODE = '42501';
  END IF;
  SELECT max((p_last_day + 1)::timestamp AT TIME ZONE b.timezone) INTO v_end FROM public.branches b
   WHERE b.tenant_id = a.tenant_id AND (EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = b.tenant_id AND sb.staff_id = p_staff AND sb.branch_id = b.id)
      OR NOT EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = b.tenant_id AND sb.staff_id = p_staff));
  v_end := coalesce(v_end, (p_last_day + 1)::timestamp AT TIME ZONE 'Asia/Jakarta');
  IF v_end IS NULL OR v_end <= clock_timestamp() OR v_end > clock_timestamp() + interval '367 days' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: last_day' USING ERRCODE = '22023';
  END IF;
  UPDATE public.memberships SET effective_to = v_end
   WHERE tenant_id = a.tenant_id AND id = v_membership AND (effective_to IS NULL OR effective_to > clock_timestamp());
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: membership already ended' USING ERRCODE = '55000';
  END IF;
  PERFORM public.audit_append('settings_change', 'staff', p_staff, 'success', 'membership_end_planned');
  PERFORM public.staff_left_notify(a.tenant_id, p_staff, a.staff_id, true);
  RETURN v_end;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_end_membership_on(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_end_membership_on(uuid, date) TO clinic_app;--> statement-breakpoint

-- The person stays after all: only while the announced day has not passed.
CREATE FUNCTION public.staff_end_membership_withdraw(p_staff uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_membership uuid;
BEGIN
  SELECT * INTO a FROM public.staff_admin_lock();
  v_membership := public.staff_target(a.tenant_id, a.staff_id, p_staff);
  IF NOT public.staff_admin_may_touch(a.tenant_id, a.role, p_staff) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: this staff member is managed by the owner' USING ERRCODE = '42501';
  END IF;
  UPDATE public.memberships SET effective_to = NULL WHERE tenant_id = a.tenant_id AND id = v_membership AND effective_to > clock_timestamp();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no planned last day' USING ERRCODE = '55000';
  END IF;
  PERFORM public.audit_append('settings_change', 'staff', p_staff, 'success', 'membership_end_withdrawn');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_end_membership_withdraw(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_end_membership_withdraw(uuid) TO clinic_app;--> statement-breakpoint

-- ── Readers ──────────────────────────────────────────────────────────────────────────────────────────────────────
-- The confirm step (Owner, Admin Pusat): how much work would be left, per branch and kind. Counts only. p_role NULL: the whole membership.
CREATE FUNCTION public.staff_leaving_counts(p_staff uuid, p_role text, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.staff_admin();
  IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = p_staff) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('branch_id', x.branch_id, 'branch', b.name, 'timezone', b.timezone, 'kind', x.kind, 'count', x.n, 'first_at', x.first_at) ORDER BY b.name NULLS LAST, x.kind)
      FROM (SELECT w.branch_id, w.kind, count(*)::int AS n, min(w.starts_at) AS first_at
              FROM public.staff_work_items(a.tenant_id, p_staff, coalesce(p_role, '*'), p_branch) w GROUP BY w.branch_id, w.kind) x
      LEFT JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = x.branch_id), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_leaving_counts(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_leaving_counts(uuid, text, uuid) TO clinic_app;--> statement-breakpoint

-- Who may work the list of one branch: its manager, Owner and Admin Pusat. A manager is told nothing about a person their branch has no part in.
CREATE FUNCTION public.staff_left_branch(p_tenant uuid, p_actor uuid, p_role text, p_staff uuid, p_branch uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_branch uuid := p_branch;
BEGIN
  IF p_role NOT IN ('owner','admin_pusat','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not hand work over' USING ERRCODE = '42501';
  END IF;
  IF v_branch IS NULL AND p_role = 'manager' THEN
    v_branch := NULLIF(current_setting('app.active_branch_id', true), '')::uuid;
  ELSIF v_branch IS NULL THEN
    v_branch := coalesce((SELECT w.branch_id FROM public.staff_work_items(p_tenant, p_staff, NULL, NULL) w WHERE w.branch_id IS NOT NULL ORDER BY w.kind = 'appointment' DESC, w.starts_at LIMIT 1),
                         (SELECT sb.branch_id FROM public.staff_branches sb WHERE sb.tenant_id = p_tenant AND sb.staff_id = p_staff ORDER BY sb.created_at LIMIT 1),
                         (SELECT b.id FROM public.branches b WHERE b.tenant_id = p_tenant ORDER BY b.created_at, b.id LIMIT 1));
  END IF;
  PERFORM public.booking_branch(p_tenant, p_actor, p_role, v_branch);
  IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.tenant_id = p_tenant AND s.id = p_staff)
     OR p_role = 'manager' AND NOT EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = p_tenant AND sb.staff_id = p_staff AND sb.branch_id = v_branch)
        AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.tenant_id = p_tenant AND n.type = 'staff_left' AND n.subject_id = p_staff AND n.branch_id = v_branch)
        AND NOT EXISTS (SELECT 1 FROM public.staff_work_items(p_tenant, p_staff, NULL, NULL) w WHERE w.branch_id = v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_branch;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_left_branch(uuid, uuid, text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- The list behind the notification: patients of today and the next two days first, then the rest. Names and times, no clinical content;
-- unsigned examinations, chats, leads and follow-ups are counts. Owner and Admin Pusat also see the chats that have no branch.
CREATE FUNCTION public.staff_left_work(p_staff uuid, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  v_wide boolean;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  v_wide := a.role IN ('owner','admin_pusat');
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = public.staff_left_branch(a.tenant_id, a.staff_id, a.role, p_staff, p_branch);
  RETURN (
    WITH w AS MATERIALIZED (SELECT * FROM public.staff_work_items(a.tenant_id, p_staff, NULL, NULL)),
         mine AS (SELECT * FROM w WHERE w.branch_id = b.id OR v_wide AND w.branch_id IS NULL)
    SELECT jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'last_at', m.effective_to, 'now', clock_timestamp(),
      'branch', jsonb_build_object('id', b.id, 'name', b.name, 'timezone', b.timezone), 'today', to_char(clock_timestamp() AT TIME ZONE b.timezone, 'YYYY-MM-DD'),
      'branches', CASE WHEN v_wide THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) ORDER BY o.name)
                    FROM public.branches o WHERE o.tenant_id = a.tenant_id AND (o.id = b.id OR EXISTS (SELECT 1 FROM w WHERE w.branch_id = o.id))), '[]'::jsonb) ELSE '[]'::jsonb END,
      'counts', coalesce((SELECT jsonb_object_agg(k.kind, k.n) FROM (SELECT mine.kind, count(*)::int AS n FROM mine GROUP BY mine.kind) k), '{}'::jsonb),
      'appointments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'starts_at', x.starts_at, 'ends_at', x.ends_at, 'state', x.state, 'patient_id', x.patient_id,
                        'patient_name', x.full_name, 'patient_mrn', x.mrn, 'service', x.name, 'soon', x.soon) ORDER BY x.starts_at, x.id)
          FROM (SELECT ap.id, ap.starts_at, ap.ends_at, ap.state, pt.id AS patient_id, pt.full_name, pt.mrn, cv.name,
                       (ap.starts_at AT TIME ZONE b.timezone)::date <= (clock_timestamp() AT TIME ZONE b.timezone)::date + 2 AS soon
                  FROM mine JOIN public.appointments ap ON ap.tenant_id = a.tenant_id AND ap.id = mine.id
                  JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = public.patient_canonical(a.tenant_id, ap.patient_id)
                  JOIN public.catalog_versions cv ON cv.tenant_id = a.tenant_id AND cv.id = ap.catalog_version_id
                 WHERE mine.kind = 'appointment' ORDER BY ap.starts_at, ap.id LIMIT 200) x), '[]'::jsonb),
      'waiting', coalesce((SELECT jsonb_agg(jsonb_build_object('id', mine.id, 'at', mine.starts_at, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn) ORDER BY mine.starts_at, mine.id)
          FROM mine JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = public.patient_canonical(a.tenant_id, mine.patient_id) WHERE mine.kind = 'waiting'), '[]'::jsonb),
      'cash', coalesce((SELECT jsonb_agg(jsonb_build_object('id', mine.id, 'at', mine.starts_at) ORDER BY mine.starts_at, mine.id) FROM mine WHERE mine.kind = 'cash'), '[]'::jsonb),
      'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('patient_id', x.id, 'patient_name', x.full_name, 'patient_mrn', x.mrn, 'plans', x.n) ORDER BY x.full_name, x.id)
          FROM (SELECT pt.id, pt.full_name, pt.mrn, count(*)::int AS n FROM mine
                  JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = public.patient_canonical(a.tenant_id, mine.patient_id)
                 WHERE mine.kind = 'plan' GROUP BY pt.id, pt.full_name, pt.mrn ORDER BY pt.full_name, pt.id LIMIT 200) x), '[]'::jsonb))
      FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
     WHERE s.tenant_id = a.tenant_id AND s.id = p_staff);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_left_work(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_left_work(uuid, uuid) TO clinic_app;--> statement-breakpoint

-- Chats, leads or follow-ups of that person go back to the shared list, where the next colleague takes them. Nothing is closed.
CREATE FUNCTION public.staff_left_release(p_staff uuid, p_branch uuid, p_kind text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_branch uuid;
  v_ids uuid[];
  v_now timestamptz;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.tenant_actor_lock() x;
  v_branch := public.staff_left_branch(a.tenant_id, a.staff_id, a.role, p_staff, p_branch);
  IF coalesce(p_kind, '') NOT IN ('chat','lead','followup') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot change this now' USING ERRCODE = '42501';
  END IF;
  SELECT array_agg(w.id) INTO v_ids FROM public.staff_work_items(a.tenant_id, p_staff, NULL, NULL) w
   WHERE w.kind = p_kind AND (w.branch_id = v_branch OR a.role IN ('owner','admin_pusat') AND w.branch_id IS NULL);
  IF v_ids IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: nothing_left' USING ERRCODE = '55000';
  END IF;
  v_now := clock_timestamp();
  IF p_kind = 'chat' THEN
    UPDATE public.conversations SET assignee_staff_id = NULL, assigned_at = NULL, updated_at = v_now WHERE tenant_id = a.tenant_id AND id = ANY (v_ids);
  ELSIF p_kind = 'lead' THEN
    UPDATE public.leads SET assignee_staff_id = NULL, assigned_at = NULL, updated_at = v_now WHERE tenant_id = a.tenant_id AND id = ANY (v_ids);
  ELSE
    UPDATE public.followups SET assignee_staff_id = NULL, assigned_at = NULL, updated_at = v_now WHERE tenant_id = a.tenant_id AND id = ANY (v_ids);
  END IF;
  PERFORM public.audit_append('settings_change', 'staff', p_staff, 'success', 'staff_work_released');
  RETURN cardinality(v_ids);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_left_release(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_left_release(uuid, uuid, text) TO clinic_app;--> statement-breakpoint

-- ── Appointments: "petugas perlu diganti" ────────────────────────────────────────────────────────────────────────
-- The live appointments of a branch and days whose performer no longer works there at that time, for the readers of the calendar (0061).
CREATE FUNCTION public.appointments_unstaffed(p_branch uuid, p_from date, p_to date) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc','doctor','nurse','therapist']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the calendar' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 62 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: range' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((
    SELECT array_agg(ap.id ORDER BY ap.starts_at, ap.id) FROM public.appointments ap
     WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch AND ap.starts_at >= p_from::timestamp AT TIME ZONE b.timezone AND ap.starts_at < (p_to + 1)::timestamp AT TIME ZONE b.timezone
       AND ap.state <> 'arrived' AND public.appointment_live(ap) AND ap.ends_at > clock_timestamp()
       AND NOT public.staff_works_at(ap.tenant_id, ap.performer_staff_id, ap.branch_id, ARRAY['doctor','nurse','therapist'], ap.starts_at, NULL, NULL)), '{}');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointments_unstaffed(uuid, date, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.appointments_unstaffed(uuid, date, date) TO clinic_app;--> statement-breakpoint

-- Who can take such an appointment over at the same time: able to perform the service there, on the roster and free.
CREATE FUNCTION public.appointment_staff_options(p_appointment uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  ap public.appointments;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not change appointments' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = a.tenant_id AND x.id = p_appointment;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, ap.branch_id);
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
      FROM public.staff s JOIN public.catalog_versions v ON v.tenant_id = s.tenant_id AND v.id = ap.catalog_version_id
     WHERE s.tenant_id = a.tenant_id AND s.id <> ap.performer_staff_id
       AND public.booking_eligible(a.tenant_id, ap.branch_id, v.id, v.category, s.id)
       AND public.staff_available(s.id, ap.branch_id, ap.starts_at, ap.ends_at)
       AND NOT public.booking_busy(a.tenant_id, 'staff', s.id, ap.starts_at, ap.ends_at)), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_staff_options(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.appointment_staff_options(uuid) TO clinic_app;--> statement-breakpoint

-- Another performer for the same appointment: the patient keeps the time, the state and the DP. Only when the first one no longer works there.
CREATE FUNCTION public.appointment_replace_staff(p_appointment uuid, p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  p record;
  r record;
BEGIN
  IF ap.state NOT IN ('booked','confirmed') OR ap.ends_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF public.staff_works_at(ap.tenant_id, ap.performer_staff_id, ap.branch_id, ARRAY['doctor','nurse','therapist'], ap.starts_at, NULL, NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: still_works_here' USING ERRCODE = '55000';
  END IF;
  IF p_staff IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: staff' USING ERRCODE = '22023';
  END IF;
  PERFORM public.appointment_release(ap);
  SELECT * INTO p FROM public.booking_pick(ap.tenant_id, ap.branch_id, ap.catalog_version_id, ap.starts_at, ap.ends_at, p_staff);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END IF;
  UPDATE public.appointments SET performer_staff_id = p.staff_id WHERE tenant_id = ap.tenant_id AND id = ap.id;
  BEGIN
    FOR r IN SELECT 'staff' AS kind, p.staff_id AS id UNION ALL SELECT 'room', unnest(p.rooms) UNION ALL SELECT 'device', unnest(p.devices) LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
      VALUES (ap.tenant_id, ap.branch_id, ap.id, r.kind, r.id, ap.starts_at, ap.ends_at);
    END LOOP;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END;
  PERFORM public.appointment_changed(ap, 'AppointmentStaffReplaced', 'appointment_staff_replaced', jsonb_build_object('from_staff_id', ap.performer_staff_id, 'to_staff_id', p.staff_id));
  RETURN jsonb_build_object('appointment_id', ap.id, 'staff_id', p.staff_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_replace_staff(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.appointment_replace_staff(uuid, uuid) TO clinic_app;--> statement-breakpoint

-- 0060 + the announced last day; 0062 + the one change of performer above.
CREATE OR REPLACE FUNCTION public.staff_available(p_staff uuid, p_branch uuid, p_from timestamptz, p_until timestamptz) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((
    SELECT p_staff IS NOT NULL AND p_from IS NOT NULL AND p_until IS NOT NULL AND p_until > p_from
       AND public.branch_is_open(p_branch, p_from, p_until)
       AND public.roster_staff_at(b.tenant_id, p_staff, b.id)
       -- an announced leave (staff_end_membership_on): no slot after the last working day
       AND EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                    WHERE s.tenant_id = b.tenant_id AND s.id = p_staff AND (m.effective_to IS NULL OR m.effective_to >= p_until))
       AND EXISTS (SELECT 1 FROM public.staff_shifts w
                    WHERE w.tenant_id = b.tenant_id AND w.branch_id = b.id AND w.staff_id = p_staff AND w.kind = 'work'
                      AND w.shift_date = (p_from AT TIME ZONE b.timezone)::date
                      AND public.roster_instant(w.shift_date, w.starts, b.timezone) <= p_from
                      AND p_until <= public.roster_instant(w.shift_date, w.ends, b.timezone))
       AND NOT EXISTS (SELECT 1 FROM public.staff_shifts br
                        WHERE br.tenant_id = b.tenant_id AND br.branch_id = b.id AND br.staff_id = p_staff AND br.kind = 'break'
                          AND br.shift_date = (p_from AT TIME ZONE b.timezone)::date
                          AND public.roster_instant(br.shift_date, br.starts, b.timezone) < p_until
                          AND p_from < public.roster_instant(br.shift_date, br.ends, b.timezone))
       AND NOT EXISTS (SELECT 1 FROM public.staff_leave l
                        WHERE l.tenant_id = b.tenant_id AND l.branch_id = b.id AND l.staff_id = p_staff AND l.cancelled_at IS NULL
                          AND (p_from AT TIME ZONE b.timezone)::date BETWEEN l.from_date AND l.to_date)
      FROM public.branches b
     WHERE b.tenant_id = public.app_tenant_id() AND b.id = p_branch AND public.app_staff_id() IS NOT NULL), false)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.appointments_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r public.appointments := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || r.tenant_id::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'appointments are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- T-045: an appointment is created held or booked; the later states come from the writers.
    IF NEW.state NOT IN ('held','booked') THEN
      RAISE EXCEPTION 'an appointment is created held or booked' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- appointment_replace_staff: another performer for a scheduled appointment whose performer no longer works at the branch at that time;
  -- nothing else changes, and the reservations were released first.
  IF NEW.performer_staff_id IS DISTINCT FROM OLD.performer_staff_id AND OLD.state IN ('booked','confirmed')
     AND to_jsonb(NEW) - 'performer_staff_id' = to_jsonb(OLD) - 'performer_staff_id'
     AND NOT public.staff_works_at(OLD.tenant_id, OLD.performer_staff_id, OLD.branch_id, ARRAY['doctor','nurse','therapist'], OLD.starts_at, NULL, NULL)
     AND NOT EXISTS (SELECT 1 FROM public.resource_reservations rr
                      WHERE rr.tenant_id = NEW.tenant_id AND rr.branch_id = NEW.branch_id AND rr.appointment_id = NEW.id AND rr.active) THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.patient_id, NEW.catalog_version_id, NEW.performer_staff_id, NEW.starts_at, NEW.ends_at,
      NEW.channel, NEW.source, NEW.campaign, NEW.note, NEW.created_by, NEW.created_as, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.patient_id, OLD.catalog_version_id, OLD.performer_staff_id, OLD.starts_at, OLD.ends_at,
      OLD.channel, OLD.source, OLD.campaign, OLD.note, OLD.created_by, OLD.created_as, OLD.created_at) THEN
    RAISE EXCEPTION 'an appointment keeps its patient, service, performer, time and source' USING ERRCODE = '42501';
  END IF;
  -- T-045 (PR-83, DEC-055): held → booked; booked → confirmed; booked|confirmed → cancelled, no-show,
  -- rescheduled or arrived (T-047). A releasing state needs its reservations released first.
  IF NOT (OLD.state = 'held' AND NEW.state = 'booked' AND NEW.hold_until IS NULL
          OR OLD.state = 'booked' AND NEW.state = 'confirmed'
          OR OLD.state IN ('booked','confirmed') AND NEW.state IN ('cancelled','no_show','rescheduled','arrived')) THEN
    RAISE EXCEPTION 'the only change to an appointment here is confirming a hold' USING ERRCODE = '42501';
  END IF;
  IF NEW.state IN ('cancelled','no_show','rescheduled') AND EXISTS (
       SELECT 1 FROM public.resource_reservations rr
        WHERE rr.tenant_id = NEW.tenant_id AND rr.branch_id = NEW.branch_id AND rr.appointment_id = NEW.id AND rr.active) THEN
    RAISE EXCEPTION 'release the reservations before leaving the schedule' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- ── The software company does not prepare staff invitations ──────────────────────────────────────────────────────
-- Never reached by a page: the clinic invites its own staff (staff_invite). The grant loses that kind, nobody may call the three functions, and
-- the table with its history stays.
CREATE OR REPLACE FUNCTION public.onboarding_grant_kinds() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY['branches','catalog','imports','branding','templates']
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.vendor_console_onboarding_invite(text, text, uuid, text, text, text[], uuid[]) FROM clinic_vendor;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.onboarding_draft_confirm(uuid, text) FROM clinic_app;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.onboarding_draft_decline(uuid) FROM clinic_app;
