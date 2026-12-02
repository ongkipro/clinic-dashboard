-- DEC-145 (1) (owner 2026-12-02; docs/spec/07 IAM-8, IAM-9; REVIEW-W4-org L1): the facility head (Penanggung Jawab Klinik)
-- is a role scoped to a branch set, so the identity read policies scope it exactly as 0151 scopes the manager. Only the
-- facility head changes:
--   * staff_manager_visible (0151, its only definition) now answers for 'manager' and 'facility_head': a member holding a
--     role at one of the acting role's branches (app_branch_allowed, set from staff_branches for that role, IAM-9), or a
--     member holding a Level 2 role (every branch of the tenant). Same body otherwise; same SECURITY DEFINER, search_path,
--     volatility, grants; boolean only; every other role still gets false.
--   * staff_read, staff_roles_read, staff_branches_read, memberships_read, org_actions_read and role_requests_read (0151,
--     their latest definitions) drop 'facility_head' from the tenant-wide list; owner and admin_pusat keep tenant-wide reads,
--     every member keeps their own rows, requesters and subjects keep their own requests, and the tenant predicate stays.
--   * commission_rules_list (0151) is unchanged: it refuses the facility head before the helper is read.
-- The definer readers that serve the facility head (approvals, audit, credentials, rosters) run as the table owner and are
-- unaffected, as in 0151; a facility head holding every branch of the tenant reads every member, as before.
CREATE OR REPLACE FUNCTION public.staff_manager_visible(p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(public.app_role_in(ARRAY['manager','facility_head']) AND (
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
         AND (public.app_role_in(ARRAY['owner','admin_pusat'])
              OR id = public.app_staff_id()
              OR public.staff_manager_visible(id)));--> statement-breakpoint

DROP POLICY staff_roles_read ON public.staff_roles;--> statement-breakpoint
CREATE POLICY staff_roles_read ON public.staff_roles FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id()
         AND (public.app_role_in(ARRAY['owner','admin_pusat'])
              OR staff_id = public.app_staff_id()
              OR public.staff_manager_visible(staff_id)));--> statement-breakpoint

DROP POLICY staff_branches_read ON public.staff_branches;--> statement-breakpoint
CREATE POLICY staff_branches_read ON public.staff_branches FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id()
         AND (public.app_role_in(ARRAY['owner','admin_pusat'])
              OR staff_id = public.app_staff_id()
              OR public.staff_manager_visible(staff_id)));--> statement-breakpoint

DROP POLICY memberships_read ON public.memberships;--> statement-breakpoint
CREATE POLICY memberships_read ON public.memberships FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id()
         AND (public.app_role_in(ARRAY['owner','admin_pusat'])
              OR id = (SELECT s.membership_id FROM public.staff s
                        WHERE s.tenant_id = memberships.tenant_id AND s.id = public.app_staff_id())
              OR public.app_role_in(ARRAY['manager','facility_head'])
                 AND EXISTS (SELECT 1 FROM public.staff s
                              WHERE s.tenant_id = memberships.tenant_id AND s.membership_id = memberships.id
                                AND public.staff_manager_visible(s.id))));--> statement-breakpoint

DROP POLICY org_actions_read ON public.org_actions;--> statement-breakpoint
CREATE POLICY org_actions_read ON public.org_actions FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id()
         AND (public.app_role_in(ARRAY['owner','admin_pusat'])
              OR staff_id = public.app_staff_id()
              OR public.staff_manager_visible(staff_id)));--> statement-breakpoint

DROP POLICY role_requests_read ON public.role_requests;--> statement-breakpoint
CREATE POLICY role_requests_read ON public.role_requests FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id()
         AND (public.app_role_in(ARRAY['owner','admin_pusat'])
              OR requested_by = public.app_staff_id() OR staff_id = public.app_staff_id()
              OR public.staff_manager_visible(staff_id)));--> statement-breakpoint

UPDATE public.scope_map SET branch_semantics = 'manager, facility head: staff_manager_visible (a role at an allowed branch, or a Level 2 role)'
 WHERE table_name IN ('public.staff','public.staff_roles','public.staff_branches','public.memberships','public.role_requests');--> statement-breakpoint
UPDATE public.scope_map SET branch_semantics = 'active branch of the action; manager, facility head: staff_manager_visible(staff_id)'
 WHERE table_name = 'public.org_actions';
