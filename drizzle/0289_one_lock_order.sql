-- 0289_one_lock_order: d-locks (page reads and writes failed with 40P01). REVIEW_REQUIRED (tenancy, audit). Expand-only: four functions, no table, no row changed.
-- One order in a transaction of a clinic: staff_access:<tenant>, then rows and the other keyed locks, then audit:<tenant> (ARCHITECTURE.md, "Lock order").
-- Newest bodies before this: audit_append 0048, booking_expire_holds 0061, real_patient_gate_assert 0133,
-- tenant_owner_invite_accept 0048. tests/db/lock-order.test.ts holds the order.

-- audit_append: 0048 body; takes staff_access before the audit lock. A transaction that wrote its access entry first held the audit lock while a later
-- reader in it (tenant_actor_lock) waited for staff_access, and a writer held them the other way round. The check after the wait and the hash chain are as before.
CREATE OR REPLACE FUNCTION public.audit_append(p_action text, p_object_kind text, p_object_id uuid, p_outcome text, p_reason_code text DEFAULT NULL::text, p_reason text DEFAULT NULL::text, p_correlation_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_tenant uuid := NULLIF(current_setting('app.tenant_id', true), '')::uuid;
  v_staff uuid := NULLIF(current_setting('app.staff_id', true), '')::uuid;
  v_role text := public.app_acting_role();
  v_branch uuid := NULLIF(current_setting('app.active_branch_id', true), '')::uuid;
  v_account uuid;
  v_membership uuid;
  v_prev text;
  v_seq bigint;
  v_row public.audit_events;
BEGIN
  IF v_tenant IS NULL OR v_staff IS NULL OR v_role IS NULL THEN
    RAISE EXCEPTION 'audit_append needs a bound tenant context with one acting role'
      USING ERRCODE = '42501';
  END IF;
  -- Level 3 roles act at one branch: the row must say which, so branch-scoped reviewers
  -- (facility head, records officer) see it (IAM-6, IAM-8).
  IF v_branch IS NULL
     AND v_role NOT IN ('owner','admin_pusat','finance','central_cs','marketing','purchasing','auditor') THEN
    RAISE EXCEPTION 'a Level 3 acting role must bind an active branch before acting'
      USING ERRCODE = '42501';
  END IF;
  -- The bound staff must hold the acting role in an active membership of this tenant
  -- (same rule as org_actions), and the branch must be in that role's scope.
  SELECT m.account_id, m.id INTO v_account, v_membership
    FROM public.staff s
    JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
    JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role = v_role
   WHERE s.tenant_id = v_tenant AND s.id = v_staff
     AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
     AND (v_branch IS NULL
          OR r.role IN ('owner','admin_pusat','finance','central_cs','marketing','purchasing','auditor')
             AND EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = v_tenant AND b.id = v_branch)
          OR EXISTS (SELECT 1 FROM public.staff_branches b
                      WHERE b.tenant_id = v_tenant AND b.staff_role_id = r.id AND b.branch_id = v_branch));
  IF v_membership IS NULL THEN
    RAISE EXCEPTION 'bound context is not an active membership with that role and branch'
      USING ERRCODE = '42501';
  END IF;

  -- 0289: staff_access first (no wait when this transaction has it), then the audit lock: one order for the whole clinic.
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_tenant::text, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('audit:' || v_tenant::text, 0));
  -- HYG-008a (R1-H2): the same rule again after both locks, on the wall clock: a caller whose
  -- membership, acting role or branch scope ended while it waited (the changing transaction holds
  -- this lock) is refused.
  IF NOT EXISTS (SELECT 1
    FROM public.staff s
    JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
    JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role = v_role
   WHERE s.tenant_id = v_tenant AND s.id = v_staff
     AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
     AND (v_branch IS NULL
          OR r.role IN ('owner','admin_pusat','finance','central_cs','marketing','purchasing','auditor')
             AND EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = v_tenant AND b.id = v_branch)
          OR EXISTS (SELECT 1 FROM public.staff_branches b
                      WHERE b.tenant_id = v_tenant AND b.staff_role_id = r.id AND b.branch_id = v_branch))) THEN
    RAISE EXCEPTION 'bound context ended while waiting for the audit lock'
      USING ERRCODE = '42501';
  END IF;
  SELECT e.hash, e.seq INTO v_prev, v_seq
    FROM public.audit_events e WHERE e.tenant_id = v_tenant ORDER BY e.seq DESC LIMIT 1;

  v_row := ROW(
    public.uuid_generate_v7(), v_tenant, coalesce(v_seq, 0) + 1, clock_timestamp(),
    v_account, v_membership, v_staff, v_role, v_branch, NULL, NULL, NULL, p_correlation_id,
    p_action, p_object_kind, p_object_id, p_outcome, p_reason_code, p_reason,
    coalesce(v_prev, repeat('0', 64)), repeat('0', 64))::public.audit_events;
  v_row.hash := encode(public.digest(v_row.prev_hash || public.audit_canonical(v_row), 'sha256'), 'hex');

  INSERT INTO public.audit_events SELECT v_row.*;
  RETURN v_row.id;
END
$function$;
--> statement-breakpoint
-- booking_expire_holds: 0061 statement. Its UPDATE locks the rows and only then the guard of resource_reservations takes staff_access; a visitor looking at free
-- times (public_booking_slots) met a booking at the front desk there. No lock when nothing has expired.
CREATE OR REPLACE FUNCTION public.booking_expire_holds(p_tenant uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.resource_reservations r JOIN public.appointments ap ON ap.tenant_id = r.tenant_id AND ap.branch_id = r.branch_id AND ap.id = r.appointment_id
                  WHERE r.tenant_id = p_tenant AND r.active AND ap.state = 'held' AND ap.hold_until <= clock_timestamp()) THEN
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  UPDATE public.resource_reservations r SET active = false
    FROM public.appointments ap
   WHERE r.tenant_id = p_tenant AND r.active AND ap.tenant_id = r.tenant_id AND ap.branch_id = r.branch_id AND ap.id = r.appointment_id
     AND ap.state = 'held' AND ap.hold_until <= clock_timestamp();
END
$function$;
--> statement-breakpoint
-- real_patient_gate_assert: 0133 body; staff_access before the evidence rows it shares and the booking rows its callers lock.
CREATE OR REPLACE FUNCTION public.real_patient_gate_assert(p_tenant uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  b text[];
BEGIN
  IF p_tenant IS NULL OR p_tenant IS DISTINCT FROM public.app_tenant_id() THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: tenant_mismatch' USING ERRCODE = '42501';
  END IF;
  -- 0289: before the rows below and before every row the caller locks next. Online booking came here without it.
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  IF NOT public.residency_is_production() THEN
    RETURN;
  END IF;

  -- Deterministic lock order after caller's tenant_actor_lock.
  PERFORM 1 FROM public.vendor_profile WHERE id = 1 FOR SHARE;
  PERFORM 1 FROM public.residency_attestations WHERE id = 1 FOR SHARE;
  PERFORM public.feature_gate_lock('real_patient_go_live');

  -- Re-verify wall-clock actor authority after lock wait (reentrant on already-held staff_access lock).
  IF public.app_staff_id() IS NOT NULL THEN
    PERFORM public.tenant_actor_lock();
  END IF;

  b := public.real_patient_gate(p_tenant);
  IF cardinality(b) > 0 THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: real_patient_gate:%', b[1] USING ERRCODE = '42501';
  END IF;
END
$function$;
--> statement-breakpoint
-- tenant_owner_invite_accept: 0048 body; staff_access before the invitation row.
CREATE OR REPLACE FUNCTION public.tenant_owner_invite_accept(p_token_hash text, p_account uuid)
 RETURNS TABLE(tenant_id uuid, staff_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  o public.tenant_owner_invitations;
  v_tenant uuid;
  v_email text;
  v_membership uuid;
  v_staff uuid;
  v_role uuid;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: accept runs outside a tenant context' USING ERRCODE = '42501';
  END IF;
  -- 0289: staff_access before the invitation row (an Owner role given at the same time closes the open invitations under that lock). It is also the lock
  -- of every staff/role change in the tenant (DEC-031): an Owner joining at the same time is seen.
  SELECT x.tenant_id INTO v_tenant FROM public.tenant_owner_invitations x WHERE x.token_hash = p_token_hash;
  IF v_tenant IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_tenant::text, 0));
  END IF;
  SELECT * INTO o FROM public.tenant_owner_invitations WHERE token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND OR o.state <> 'issued' OR o.expires_at <= now() THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invitation not valid' USING ERRCODE = 'P0002';
  END IF;
  -- HYG-008a (R1-L1): the expiry is judged again after the waits, on the wall clock.
  IF o.expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invitation not valid' USING ERRCODE = 'P0002';
  END IF;
  IF public.tenant_has_role(o.tenant_id, 'owner') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invitation not valid' USING ERRCODE = 'P0002';
  END IF;
  SELECT email INTO v_email FROM public.auth_user WHERE id = p_account;
  IF NOT FOUND OR lower(v_email) <> o.email THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the invitation is for another email' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.memberships m WHERE m.tenant_id = o.tenant_id AND m.account_id = p_account) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already a member' USING ERRCODE = '55000';
  END IF;
  UPDATE public.tenant_owner_invitations SET state = 'accepted', accepted_account = p_account, closed_at = now() WHERE id = o.id;
  INSERT INTO public.memberships (tenant_id, account_id) VALUES (o.tenant_id, p_account) RETURNING id INTO v_membership;
  INSERT INTO public.staff (tenant_id, membership_id, display_name) VALUES (o.tenant_id, v_membership, o.display_name) RETURNING id INTO v_staff;
  INSERT INTO public.staff_roles (tenant_id, staff_id, role) VALUES (o.tenant_id, v_staff, 'owner') RETURNING id INTO v_role;
  PERFORM set_config('app.tenant_id', o.tenant_id::text, true),
          set_config('app.staff_id', v_staff::text, true),
          set_config('app.roles', 'owner', true),
          set_config('app.active_branch_id', '', true);
  PERFORM public.audit_append('settings_change', 'staff_role', v_role, 'success', 'first_owner_joined');
  PERFORM set_config('app.tenant_id', '', true), set_config('app.staff_id', '', true),
          set_config('app.roles', '', true), set_config('app.active_branch_id', '', true);
  PERFORM public.vendor_log(NULL, NULL, NULL, 'owner_invite_accepted', o.tenant_id, o.id, 'success', NULL, NULL);
  RETURN QUERY SELECT o.tenant_id, v_staff;
END
$function$;
