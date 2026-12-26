-- Rank 13 of the menu plan (PR-44, PR-54; 19 §2.16): the person who asks learns the decision. No table changes, no writer is replaced.
--   1. Two notification types: request_approved and request_declined. Personal (recipient_staff_id): the proposer sees them in whatever
--      role they work in now; recipient_roles only satisfies the registry (the requester roles of the four sources).
--   2. One AFTER UPDATE trigger function on the four tables that hold a request with a proposer and a decider: approvals (every
--      approval type, also ones added later), clinical_requests, role_requests, package_substitutions. A trigger, not new bodies of the
--      deciding functions: they are several per table (approval_decide, setting_draft_decide, role_owner_confirm, a lapse by the worker, ...).
--      Told once, when the request ends: approved, or rejected/declined. Not told: a cancelled request (the proposer's own act, or the sibling
--      review of a rejected catalog draft, whose rejection is told), a decision by the proposer, and an Owner grant that still waits for
--      its recipient (awaiting_confirmation is not the end).
--   3. own_requests: "Permintaan Saya", the caller's own requests over the four sources, whatever role they act in. Own rows only
--      (requested_by = the bound staff member), so it needs no branch rule: it shows a person what they asked for themselves.
--      Clinical limits stay: a clinical request returns no reason, dose or patient (0076: a BC never reads them; the page opens
--      Permintaan Klinis for the roles that may), a session swap returns no reason text (0091 does not grant it to clinic_app).
--   4. branch_home_today and own_overdue_complaints (rank 15): what the manager's and the CS's home count, without the tenant's staff_access
--      lock (DEC-220): the pages' own readers take it until the transaction ends, so a home built on them would hold up every writer.
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('request_approved', 'Permintaan Anda disetujui', '{owner,admin_pusat,manager,fo_cashier,bc,doctor,nurse,therapist,pharmacist,finance,purchasing}',
   '{approval,clinical_request,role_request,package_substitution}', false),
  ('request_declined', 'Permintaan Anda ditolak', '{owner,admin_pusat,manager,fo_cashier,bc,doctor,nurse,therapist,pharmacist,finance,purchasing}',
   '{approval,clinical_request,role_request,package_substitution}', false);--> statement-breakpoint

-- TG_ARGV[0] = the subject kind. Runs inside the decision's transaction: no decision without its notice, no notice without its decision.
CREATE FUNCTION public.request_tell_proposer() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_actor uuid := public.app_staff_id(); -- null for the worker (a lapsed Owner grant)
BEGIN
  IF NEW.requested_by IS DISTINCT FROM v_actor THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
    VALUES (NEW.tenant_id, CASE NEW.state WHEN 'approved' THEN 'request_approved' ELSE 'request_declined' END, NEW.requested_by,
            (to_jsonb(NEW) ->> 'branch_id')::uuid, TG_ARGV[0], NEW.id, v_actor); -- role_requests has no branch
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.request_tell_proposer() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER approvals_tell_proposer AFTER UPDATE OF state ON public.approvals FOR EACH ROW
  WHEN (OLD.state = 'pending' AND NEW.state IN ('approved','rejected')) EXECUTE FUNCTION public.request_tell_proposer('approval');--> statement-breakpoint
CREATE TRIGGER clinical_requests_tell_proposer AFTER UPDATE OF state ON public.clinical_requests FOR EACH ROW
  WHEN (OLD.state = 'pending' AND NEW.state IN ('approved','declined')) EXECUTE FUNCTION public.request_tell_proposer('clinical_request');--> statement-breakpoint
CREATE TRIGGER role_requests_tell_proposer AFTER UPDATE OF state ON public.role_requests FOR EACH ROW
  WHEN (OLD.state IN ('pending','awaiting_confirmation') AND NEW.state IN ('approved','rejected')) EXECUTE FUNCTION public.request_tell_proposer('role_request');--> statement-breakpoint
CREATE TRIGGER package_substitutions_tell_proposer AFTER UPDATE OF state ON public.package_substitutions FOR EACH ROW
  WHEN (OLD.state = 'pending' AND NEW.state IN ('approved','declined')) EXECUTE FUNCTION public.request_tell_proposer('package_substitution');--> statement-breakpoint

-- p_state: 'pending' (still waiting), 'decided', or null for both; p_ids: only these requests (a notification's subject, one detail page).
-- Newest first by the last thing that happened. `state` is one vocabulary: pending, confirming (an Owner grant waiting for its recipient),
-- approved, declined, cancelled. `about` names the thing asked for where the proposer chose it from a list: a setting key, a catalog
-- item, a role with its person, the two services of a swap; for a request about money, the bill (two alike on one day are told apart). An Owner's own recorded decision (owner_self) was never a request.
CREATE FUNCTION public.own_requests(p_state text DEFAULT NULL, p_ids uuid[] DEFAULT NULL, p_limit integer DEFAULT 100)
RETURNS TABLE (id uuid, source text, kind text, state text, requested_at timestamptz, requested_as text, branch_id uuid, branch_name text,
               decided_at timestamptz, decided_as text, decider_name text, reason text, decision_reason text, amount bigint, about jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor(); -- an active member in the bound role and branch, on the wall clock
  IF p_state IS NOT NULL AND p_state NOT IN ('pending','decided') OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 201 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: own requests' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  WITH mine AS (
    SELECT x.id, 'approval'::text AS source, x.type AS kind, CASE x.state WHEN 'rejected' THEN 'declined' ELSE x.state END AS state,
           x.requested_at, x.requested_as, x.branch_id, x.decided_at, x.decided_as, x.decided_by, x.request_reason AS reason, x.decision_reason,
           x.amount_rupiah AS amount, x.subject_id
      FROM public.approvals x WHERE x.tenant_id = a.tenant_id AND x.requested_by = a.staff_id AND NOT x.owner_self
    UNION ALL
    SELECT x.id, 'clinical_request', x.kind, x.state, x.requested_at, x.requested_as, x.branch_id, x.decided_at, x.decided_as, x.decided_by, NULL, NULL, NULL, NULL
      FROM public.clinical_requests x WHERE x.tenant_id = a.tenant_id AND x.requested_by = a.staff_id
    UNION ALL
    SELECT x.id, 'role_request', x.change, CASE x.state WHEN 'rejected' THEN 'declined' WHEN 'awaiting_confirmation' THEN 'confirming' ELSE x.state END,
           x.created_at, x.requested_as, NULL, CASE WHEN k.known OR x.state = 'approved' THEN coalesce(x.confirmed_at, x.decided_at) END, CASE WHEN k.known THEN 'owner' END,
           CASE WHEN k.known THEN x.decided_by END, NULL, NULL, NULL, NULL
      FROM public.role_requests x
           -- who decided, only where the row says it: an Owner grant that ended declined was refused by an Owner or by its recipient
           -- (role_owner_confirm keeps decided_by and decided_at of the grant and records no time of the refusal), and the proposer's own
           -- hand on a grant is not a decision about it (its acceptance has a time, confirmed_at)
           CROSS JOIN LATERAL (SELECT x.decided_by <> x.requested_by AND x.state <> 'awaiting_confirmation' AND NOT (x.role = 'owner' AND x.state = 'rejected') AS known) k
     WHERE x.tenant_id = a.tenant_id AND x.requested_by = a.staff_id
    UNION ALL
    SELECT x.id, 'package_substitution', 'package_substitution', x.state, x.created_at, x.requested_as, x.branch_id, x.decided_at, x.decided_as, x.decided_by,
           NULL, NULL, x.difference, NULL
      FROM public.package_substitutions x WHERE x.tenant_id = a.tenant_id AND x.requested_by = a.staff_id
  ), picked AS (
    SELECT m.* FROM mine m
     WHERE (p_ids IS NULL OR m.id = ANY (p_ids))
       AND (p_state IS NULL OR (p_state = 'pending') = (m.state IN ('pending','confirming')))
     ORDER BY coalesce(m.decided_at, m.requested_at) DESC, m.id DESC LIMIT p_limit
  )
  SELECT m.id, m.source, m.kind, m.state, m.requested_at, m.requested_as, m.branch_id, b.name, m.decided_at, m.decided_as, d.display_name,
         m.reason, m.decision_reason, m.amount,
         CASE m.source
           WHEN 'approval' THEN (SELECT CASE
                 WHEN m.kind IN ('setting_change_owner','setting_change_fh') THEN (SELECT jsonb_build_object('setting', s.key) FROM public.setting_versions s
                                                                                    WHERE s.tenant_id = a.tenant_id AND s.id = m.subject_id)
                 WHEN m.kind IN ('catalog_clinical_review','catalog_materials_review') THEN (SELECT jsonb_build_object('item', v.name) FROM public.catalog_versions v
                                                                                              WHERE v.tenant_id = a.tenant_id AND v.id = m.subject_id)
                 WHEN m.kind IN ('invoice_void','manual_discount','refund_exception') THEN (SELECT jsonb_build_object('invoice_id', i.id, 'invoice', i.number)
                   FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.id = CASE m.kind WHEN 'invoice_void' THEN m.subject_id
                     WHEN 'manual_discount' THEN (SELECT l.invoice_id FROM public.invoice_lines l WHERE l.tenant_id = a.tenant_id AND l.id = m.subject_id)
                     ELSE (SELECT f.invoice_id FROM public.refunds f WHERE f.tenant_id = a.tenant_id AND f.id = m.subject_id) END)
                 WHEN m.kind = 'write_off' THEN (SELECT jsonb_build_object('receivable_id', r.id, 'invoice',
                     (SELECT string_agg(DISTINCT i.number, ', ') FROM public.receivable_lines rl
                        JOIN public.invoice_lines l ON l.tenant_id = rl.tenant_id AND l.id = rl.invoice_line_id
                        JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                       WHERE rl.tenant_id = r.tenant_id AND rl.receivable_id = r.id))
                   FROM public.receivables r WHERE r.tenant_id = a.tenant_id AND r.id = m.subject_id) END)
           WHEN 'role_request' THEN (SELECT jsonb_build_object('role', r.role, 'person', s.display_name) FROM public.role_requests r
                                       JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.staff_id WHERE r.tenant_id = a.tenant_id AND r.id = m.id)
           WHEN 'package_substitution' THEN (SELECT jsonb_build_object('patient_id', pk.patient_id,
                 'from', (SELECT v.name FROM public.catalog_versions v WHERE v.tenant_id = u.tenant_id AND v.item_id = u.old_service_item_id AND v.state = 'active'),
                 'to', (SELECT v.name FROM public.catalog_versions v WHERE v.tenant_id = u.tenant_id AND v.item_id = u.new_service_item_id AND v.state = 'active'))
                FROM public.package_substitutions u JOIN public.packages pk ON pk.tenant_id = u.tenant_id AND pk.id = u.package_id
               WHERE u.tenant_id = a.tenant_id AND u.id = m.id)
         END
    FROM picked m
    LEFT JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = m.branch_id
    LEFT JOIN public.staff d ON d.tenant_id = a.tenant_id AND d.id = m.decided_by
   ORDER BY coalesce(m.decided_at, m.requested_at) DESC, m.id DESC;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.own_requests(text, uuid[], integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.own_requests(text, uuid[], integer) TO clinic_app;--> statement-breakpoint

-- The manager's home (UX-21): the counted parts of one branch, each with the rule of the page it opens (tests/reporting/home-readers.test.ts
-- compares them): cash_shift_list, complaint_list (service, not resolved, past due_at), kasir_queue 'open' (kasir_outstanding > 0, written as
-- one statement: some line still owes), kasir_addition_queue (one per visit), piutang_get. dashboard_actor (0186): the actor on the wall clock,
-- no lock; only a manager, only at the active branch. The system amount of an open shift is never returned (the cashier counts first).
-- overdue_complaints is null while the tenant may not read clinical data (complaint_reader refuses then).
CREATE FUNCTION public.branch_home_today(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['manager'], p_branch);
  v_now timestamptz := clock_timestamp();
BEGIN
  RETURN jsonb_build_object(
    'today', (SELECT to_char(v_now AT TIME ZONE b.timezone, 'YYYY-MM-DD') FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'open_shifts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'cashier', st.display_name, 'openedAt', s.opened_at, 'openingFloat', s.opening_float) ORDER BY s.opened_at DESC)
        FROM public.cash_shifts s JOIN public.staff st ON st.tenant_id = s.tenant_id AND st.id = s.cashier_id
       WHERE s.tenant_id = a.tenant_id AND s.branch_id = a.branch_id AND s.state = 'open'), '[]'::jsonb),
    'waiting_shifts', (SELECT count(*) FROM public.cash_shifts s WHERE s.tenant_id = a.tenant_id AND s.branch_id = a.branch_id AND s.state = 'pending_approval'),
    'recount_shifts', (SELECT count(*) FROM public.cash_shifts s WHERE s.tenant_id = a.tenant_id AND s.branch_id = a.branch_id AND s.state = 'recount'),
    'last_shift', (SELECT jsonb_build_object('id', s.id, 'cashier', st.display_name, 'closedAt', s.closed_at, 'variance', c.variance)
        FROM public.cash_shifts s JOIN public.staff st ON st.tenant_id = s.tenant_id AND st.id = s.cashier_id
        JOIN LATERAL (SELECT x.counted_cash - x.expected_cash AS variance FROM public.cash_shift_counts x
                       WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id ORDER BY x.seq DESC LIMIT 1) c ON true
       WHERE s.tenant_id = a.tenant_id AND s.branch_id = a.branch_id AND s.state = 'closed' ORDER BY s.closed_at DESC LIMIT 1),
    'overdue_complaints', CASE WHEN public.tenant_capability('clinical_read') THEN (SELECT count(*) FROM public.complaint_tasks t
       WHERE t.tenant_id = a.tenant_id AND t.branch_id = a.branch_id AND t.kind = 'layanan' AND t.state <> 'resolved' AND t.due_at < v_now) END,
    'open_bills', (SELECT count(*) FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.branch_id = a.branch_id AND i.state = 'issued'
       AND EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id
                    AND l.line_total - l.cancelled_amount - l.receivable_amount
                        > coalesce((SELECT sum(p.amount) FROM public.payment_allocations p WHERE p.tenant_id = l.tenant_id AND p.invoice_line_id = l.id AND NOT p.is_simulated), 0)
                          + coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = l.tenant_id AND d.applied_line_id = l.id AND d.state = 'applied'), 0))),
    'unbilled_additions', (SELECT count(DISTINCT v.id) FROM public.visits v
        JOIN public.clinical_requests q ON q.tenant_id = v.tenant_id AND q.visit_id = v.id
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.closed_at IS NULL AND q.added_item_id IS NOT NULL
         AND public.addition_of_visit(v.tenant_id, v.id, q.added_item_id) AND (public.addition_line(v.tenant_id, v.id, q.added_item_id)).id IS NULL),
    'open_receivables', (SELECT count(*) FROM public.receivables r WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND r.state = 'open'));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_home_today(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_home_today(uuid) TO clinic_app;--> statement-breakpoint

-- The CS home (UX-36): how many complaints this person reported are past their target, as Keluhan > Laporan Saya marks them (complaint_list for
-- a role that handles none: flagged_by = the caller, at the active branch when one is chosen). Null while clinical data may not be read.
CREATE FUNCTION public.own_overdue_complaints() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
BEGIN
  IF a.role <> 'central_cs' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the CS home counts its own reports' USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN public.tenant_capability('clinical_read') THEN (SELECT count(*) FROM public.complaint_tasks t
     WHERE t.tenant_id = a.tenant_id AND t.flagged_by = a.staff_id AND t.state <> 'resolved' AND t.due_at < clock_timestamp()
       AND public.app_branch_allowed(t.branch_id) AND (a.branch_id IS NULL OR t.branch_id = a.branch_id)) END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.own_overdue_complaints() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.own_overdue_complaints() TO clinic_app;
