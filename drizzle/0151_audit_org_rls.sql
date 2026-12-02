-- HYG-AUDIT-6 (PR-91; HYG-AUDIT-2 settings review m7; 19 §2.10 "manager (view own branch)", E2-05). The 0013 read
-- policies on the identity tables let every Staff & invitations reader (07: owner, admin_pusat, manager, facility_head)
-- read every row of the tenant; only the Staf loader narrowed the manager. The rule moves into the database.
-- Unchanged: the tenant predicate; Owner, Admin Pusat and Facility head keep tenant-wide reads (narrowing the facility
-- head is an open owner question, REVIEW-W4-org L1); every member keeps their own rows; every other role reads nothing
-- more than before.
-- Manager (Level 3, scoped by app.allowed_branch_ids, IAM-9) reads a staff member's identity rows (staff, staff_roles,
-- staff_branches, memberships, org_actions, role requests about them) only when staff_manager_visible(staff) holds:
--   * the member holds a role at one of the manager's branches (staff_branches + app_branch_allowed: the same
--     branch-membership test as staff_targets_readable 0103 and org_actions 0009), or
--   * the member holds a role outside the Level 3 set (staff_branches_level3_check, 0006): IAM-9 gives Level 2 roles
--     every branch of the tenant, so they belong to the manager's branch too (approvers and deciders stay named). A
--     future Level 2 role is visible by default. The Staf list still leaves them out (E2-05 presentation, page-data.ts).
--   A member of other branches only, or with no role at all, is not readable.
-- The helper is SECURITY DEFINER so the staff_roles / staff_branches policies can test their own table without
-- policy recursion; it reads only rows of app_tenant_id(), answers false for every role but manager, and returns a
-- boolean only. Definer functions run as the table owner and are unaffected by these policies; the invoker helpers
-- clinic_app executes (*_readable, stock_member_now, staff_targets_readable, credential_readable) read the caller's own
-- rows or filter by app_branch_allowed, which the manager's visible rows still satisfy.
CREATE FUNCTION public.staff_manager_visible(p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(public.app_role_in(ARRAY['manager']) AND (
           EXISTS (SELECT 1 FROM public.staff_branches b
                    WHERE b.tenant_id = public.app_tenant_id() AND b.staff_id = p_staff AND public.app_branch_allowed(b.branch_id))
        OR EXISTS (SELECT 1 FROM public.staff_roles r
                    WHERE r.tenant_id = public.app_tenant_id() AND r.staff_id = p_staff
                      AND r.role NOT IN ('manager','facility_head','records_officer','fo_cashier','bc','doctor','nurse','therapist','pharmacist'))), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_manager_visible(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_manager_visible(uuid) TO clinic_app;--> statement-breakpoint

DROP POLICY staff_read ON public.staff;--> statement-breakpoint
CREATE POLICY staff_read ON public.staff FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id()
         AND (public.app_role_in(ARRAY['owner','admin_pusat','facility_head'])
              OR id = public.app_staff_id()
              OR public.staff_manager_visible(id)));--> statement-breakpoint

DROP POLICY staff_roles_read ON public.staff_roles;--> statement-breakpoint
CREATE POLICY staff_roles_read ON public.staff_roles FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id()
         AND (public.app_role_in(ARRAY['owner','admin_pusat','facility_head'])
              OR staff_id = public.app_staff_id()
              OR public.staff_manager_visible(staff_id)));--> statement-breakpoint

DROP POLICY staff_branches_read ON public.staff_branches;--> statement-breakpoint
CREATE POLICY staff_branches_read ON public.staff_branches FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id()
         AND (public.app_role_in(ARRAY['owner','admin_pusat','facility_head'])
              OR staff_id = public.app_staff_id()
              OR public.staff_manager_visible(staff_id)));--> statement-breakpoint

DROP POLICY memberships_read ON public.memberships;--> statement-breakpoint
CREATE POLICY memberships_read ON public.memberships FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id()
         AND (public.app_role_in(ARRAY['owner','admin_pusat','facility_head'])
              OR id = (SELECT s.membership_id FROM public.staff s
                        WHERE s.tenant_id = memberships.tenant_id AND s.id = public.app_staff_id())
              OR public.app_role_in(ARRAY['manager'])
                 AND EXISTS (SELECT 1 FROM public.staff s
                              WHERE s.tenant_id = memberships.tenant_id AND s.membership_id = memberships.id
                                AND public.staff_manager_visible(s.id))));--> statement-breakpoint

DROP POLICY org_actions_read ON public.org_actions;--> statement-breakpoint
CREATE POLICY org_actions_read ON public.org_actions FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id()
         AND (public.app_role_in(ARRAY['owner','admin_pusat','facility_head'])
              OR staff_id = public.app_staff_id()
              OR public.staff_manager_visible(staff_id)));--> statement-breakpoint

DROP POLICY role_requests_read ON public.role_requests;--> statement-breakpoint
CREATE POLICY role_requests_read ON public.role_requests FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id()
         AND (public.app_role_in(ARRAY['owner','admin_pusat','facility_head'])
              OR requested_by = public.app_staff_id() OR staff_id = public.app_staff_id()
              OR public.staff_manager_visible(staff_id)));--> statement-breakpoint

UPDATE public.scope_map SET branch_semantics = 'manager: staff_manager_visible (a role at an allowed branch, or a Level 2 role)'
 WHERE table_name IN ('public.staff','public.staff_roles','public.staff_branches','public.memberships','public.role_requests');--> statement-breakpoint
UPDATE public.scope_map SET branch_semantics = 'active branch of the action; manager: staff_manager_visible(staff_id)'
 WHERE table_name = 'public.org_actions';--> statement-breakpoint

-- commission_rules_list (0102, its only definition): body unchanged except the rules filter. A manager no longer reads a
-- staff-scoped rule (the member's name and pay rate) for a member outside their branches; role-, category- and
-- item-scoped rules are tenant-wide and stay. Owner, finance and auditor unchanged. Same volatility, definer,
-- search_path, role check and grants.
CREATE OR REPLACE FUNCTION public.commission_rules_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_reader();
BEGIN
  IF a.role NOT IN ('owner','finance','manager','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read commission rules' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'can_prepare', a.role IN ('owner','finance'), 'can_activate', a.role = 'owner',
    'rules', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'contribution_type', r.contribution_type, 'role', r.role, 'category', r.category,
                 'priority', r.priority,
                 'staff', (SELECT jsonb_build_object('id', st.id, 'name', st.display_name) FROM public.staff st WHERE st.tenant_id = r.tenant_id AND st.id = r.staff_id),
                 'item', (SELECT jsonb_build_object('id', ci.id, 'code', ci.code) FROM public.catalog_items ci WHERE ci.tenant_id = r.tenant_id AND ci.id = r.catalog_item_id),
                 'versions', (SELECT jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'kind', v.kind, 'basis_points', v.basis_points, 'fixed_amount', v.fixed_amount,
                                'effective_from', v.effective_from, 'state', v.state, 'ended_at', v.ended_at,
                                'in_force', v.state IN ('active','superseded') AND v.effective_from <= clock_timestamp() AND (v.ended_at IS NULL OR v.ended_at > clock_timestamp()),
                                'ended', v.ended_at IS NOT NULL AND v.ended_at <= clock_timestamp(),
                                'prepared_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = v.tenant_id AND st.id = v.prepared_by)) ORDER BY v.version DESC)
                                FROM public.commission_rule_versions v WHERE v.tenant_id = r.tenant_id AND v.rule_id = r.id)) ORDER BY r.contribution_type, r.priority DESC, r.created_at)
               FROM public.commission_rules r WHERE r.tenant_id = a.tenant_id
                AND (a.role <> 'manager' OR r.staff_id IS NULL OR public.staff_manager_visible(r.staff_id))), '[]'::jsonb),
    'staff', CASE WHEN a.role IN ('owner','finance') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', st.id, 'name', st.display_name) ORDER BY st.display_name)
               FROM public.staff st WHERE st.tenant_id = a.tenant_id AND EXISTS (SELECT 1 FROM public.staff_roles sr WHERE sr.tenant_id = st.tenant_id AND sr.staff_id = st.id AND sr.role <> 'owner')), '[]'::jsonb) ELSE '[]'::jsonb END,
    -- the catalog items in force (an item-scoped rule; the simulator): finance and the auditor do not read the catalog directly
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.item_id, 'name', x.name) ORDER BY x.name, x.item_id)
               FROM (SELECT DISTINCT ON (cv.item_id) cv.item_id, cv.name FROM public.catalog_versions cv
                      WHERE cv.tenant_id = a.tenant_id AND cv.state = 'active' ORDER BY cv.item_id, cv.version DESC) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_rules_list() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.commission_rules_list() TO clinic_app;
