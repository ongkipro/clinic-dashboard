-- HYG-AUDIT-44 wave 30 (lane w30-b-guidingbc): the manager replaces a plan's guiding BC (PR-23, BILL-15 "reassignment recorded",
-- PR-44 "guiding-BC reassignment", DEC-099 (2)). Expand-only: two new functions; nothing existing changes.
--
-- Decided (HYG-AUDIT-44, 2026-12-04): keep the attribution_correction requester set {fo_cashier, manager, finance} (0022; widening it
-- to bc would also let a BC request sale-attribution corrections); the BC sees the current guiding BC and asks the manager; the manager
-- replaces it from a host on the patient's active plan with a required reason, through the existing approval (owner or another
-- manager decides; requester <> approver, TD-51). guiding_bc_assign (0102) and the approval sync trigger are reused unchanged, so the
-- FO/cashier keeps its command-level authority (0022, DEC-099 (2)); this host is the manager's only.
--
-- (1) guiding_bc_manage_plans(patient): the "BC Pendamping" card on Profil Pasien for a manager of the active branch. Per active care
--     plan of the patient's merge cluster at that branch: the active guiding BC (id, name) and a pending replacement (name), plus the
--     BCs of the branch (active memberships) to choose from. A manager reads no guiding_bc_assignments row under RLS
--     (commission_readable: owner, finance, auditor, the recipient), hence the definer. No amounts, no clinical content beyond the plan
--     title. The non-locking approval_actor (as guiding_bc_plans, 0163): the profile calls it after patient_get took the audit lock.
-- (2) guiding_bc_replace(key, plan, staff, reason): the manager-only entry. Refuses every other role (ERR_FORBIDDEN), replays a used key
--     through guiding_bc_assign, needs an active guiding BC that differs from the chosen one (a first assignment stays on
--     guiding_bc_assign, Pendampingan), no pending replacement and a 3–500 character reason, then delegates to guiding_bc_assign, which opens the
--     attribution_correction approval (branch, plan state and not_a_bc checks there). The approval decides (commission_attribution_sync).

-- (1)
CREATE FUNCTION public.guiding_bc_manage_plans(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_canon uuid;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role IS DISTINCT FROM 'manager' OR a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not replace the guiding BC' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_canon := public.patient_canonical(a.tenant_id, p_patient);
  RETURN jsonb_build_object(
    'plans', coalesce((
      SELECT jsonb_agg(jsonb_build_object('plan_id', cp.id, 'title', cp.title,
               'active', (SELECT jsonb_build_object('id', s.id, 'name', s.display_name)
                            FROM public.guiding_bc_assignments g JOIN public.staff s ON s.tenant_id = g.tenant_id AND s.id = g.staff_id
                           WHERE g.tenant_id = cp.tenant_id AND g.care_plan_id = cp.id AND g.state = 'active'),
               'pending', (SELECT jsonb_build_object('name', s.display_name)
                             FROM public.guiding_bc_assignments g JOIN public.staff s ON s.tenant_id = g.tenant_id AND s.id = g.staff_id
                            WHERE g.tenant_id = cp.tenant_id AND g.care_plan_id = cp.id AND g.state = 'pending_approval'))
               ORDER BY cp.created_at, cp.id)
        FROM public.care_plans cp
       WHERE cp.tenant_id = a.tenant_id AND cp.state = 'active' AND cp.branch_id = a.branch_id
         AND cp.patient_id = ANY (public.patient_cluster(a.tenant_id, v_canon))), '[]'::jsonb),
    'bcs', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) ORDER BY x.name, x.id) FROM (
        SELECT DISTINCT s.id, s.display_name AS name FROM public.staff s
          JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
          JOIN public.staff_branches sb ON sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = a.branch_id AND sb.role = 'bc'
         WHERE s.tenant_id = a.tenant_id AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.guiding_bc_manage_plans(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.guiding_bc_manage_plans(uuid) TO clinic_app;--> statement-breakpoint

-- (2)
CREATE FUNCTION public.guiding_bc_replace(p_key text, p_care_plan uuid, p_staff uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_active uuid;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role IS DISTINCT FROM 'manager' OR a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not replace the guiding BC' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.guiding_bc_assignments x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key) THEN
    RETURN public.guiding_bc_assign(p_key, p_care_plan, p_staff, p_reason);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.care_plans cp WHERE cp.tenant_id = a.tenant_id AND cp.id = p_care_plan AND cp.branch_id = a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: care plan not found' USING ERRCODE = 'P0002';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT g.staff_id INTO v_active FROM public.guiding_bc_assignments g WHERE g.tenant_id = a.tenant_id AND g.care_plan_id = p_care_plan AND g.state = 'active';
  IF v_active IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_active' USING ERRCODE = '55000';
  END IF;
  IF v_active = p_staff THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: same_bc' USING ERRCODE = '22023';
  END IF;
  -- The same choice the card offers: a BC of this branch with a current membership (guiding_bc_assign alone accepts any staff
  -- holding a bc role, including one who left or works at another branch).
  IF NOT EXISTS (SELECT 1 FROM public.staff s
                   JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                   JOIN public.staff_branches sb ON sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = a.branch_id AND sb.role = 'bc'
                  WHERE s.tenant_id = a.tenant_id AND s.id = p_staff
                    AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_a_bc' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.guiding_bc_assignments g WHERE g.tenant_id = a.tenant_id AND g.care_plan_id = p_care_plan AND g.state = 'pending_approval') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pending' USING ERRCODE = '55000';
  END IF;
  RETURN public.guiding_bc_assign(p_key, p_care_plan, p_staff, p_reason);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.guiding_bc_replace(text, uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.guiding_bc_replace(text, uuid, uuid, text) TO clinic_app;
