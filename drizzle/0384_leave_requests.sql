-- 0384_leave_requests: g-lead
-- Leave asked by the person themselves (need 7 of 24 December, PR-48): "Ajukan Cuti atau Izin" on Jadwal Saya, decided on Jadwal Praktik. A request blocks nothing and
-- moves nothing; Setujui runs leave_add (0341) with every refusal it has, so a leave over booked appointments is still refused. Nobody decides their own request.
-- One request is for one branch, as a leave is. The note is read by those who read a leave (Owner, Admin Pusat, the manager of the branch, the person): no medical detail is asked.
-- The answer reaches the person through request_tell_proposer (0200) and Permintaan Saya (own_requests, on top of 0200: one more source).
-- Expand only: one table, four functions, one notice type. Rollback: the older image never calls them and shows no such request.
CREATE TABLE public.leave_requests (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	kind text NOT NULL,
	from_date date NOT NULL,
	to_date date NOT NULL,
	note text,
	state text DEFAULT 'pending' NOT NULL,
	requested_by uuid NOT NULL,
	requested_as text NOT NULL,
	requested_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	decided_by uuid,
	decided_as text,
	decided_at timestamp with time zone,
	decision_reason text,
	leave_id uuid,
	CONSTRAINT leave_requests_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT leave_requests_check CHECK (kind IN ('leave','sick','absent') AND from_date <= to_date AND to_date - from_date <= 366 AND (note IS NULL OR length(btrim(note)) BETWEEN 3 AND 300)
      AND state IN ('pending','approved','declined','cancelled') AND num_nonnulls(decided_by, decided_as, decided_at) = CASE state WHEN 'pending' THEN 0 ELSE 3 END
      AND (state = 'approved') = (leave_id IS NOT NULL) AND (state = 'declined') = (decision_reason IS NOT NULL) AND (decision_reason IS NULL OR length(btrim(decision_reason)) BETWEEN 3 AND 500)),
	CONSTRAINT leave_requests_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT leave_requests_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
	CONSTRAINT leave_requests_requested_by_fk FOREIGN KEY (tenant_id, requested_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT leave_requests_decided_by_fk FOREIGN KEY (tenant_id, decided_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT leave_requests_leave_fk FOREIGN KEY (tenant_id, leave_id) REFERENCES public.staff_leave(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX leave_requests_branch_idx ON public.leave_requests USING btree (tenant_id, branch_id, state, from_date);--> statement-breakpoint
CREATE INDEX leave_requests_person_idx ON public.leave_requests USING btree (tenant_id, requested_by, requested_at DESC);--> statement-breakpoint
-- No grant and no policy: only the functions below read and write it.
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.leave_requests', 'tenant-shared', 'scheduling', '{}', 'leave_request_send, leave_request_withdraw, leave_request_decide (src/modules/scheduling/rosters)', 'branch of the leave');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.leave_requests', 'never');--> statement-breakpoint
ALTER TABLE public.leave_requests ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER leave_requests_no_truncate BEFORE TRUNCATE ON public.leave_requests FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.leave_requests ENABLE ALWAYS TRIGGER leave_requests_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.leave_requests_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a leave request is never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'pending' THEN
      RAISE EXCEPTION 'a leave request starts open' USING ERRCODE = '42501';
    END IF;
  ELSIF OLD.state <> 'pending' OR NEW.state = 'pending' OR (NEW.state = 'cancelled') IS DISTINCT FROM (NEW.decided_by = NEW.requested_by)
     OR to_jsonb(NEW) - ARRAY['state','decided_by','decided_as','decided_at','decision_reason','leave_id'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['state','decided_by','decided_as','decided_at','decision_reason','leave_id'] THEN
    RAISE EXCEPTION 'a leave request is answered once, by someone else, and keeps what was asked' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.leave_requests_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER leave_requests_guard BEFORE INSERT OR UPDATE OR DELETE ON public.leave_requests FOR EACH ROW EXECUTE FUNCTION public.leave_requests_guard();--> statement-breakpoint
ALTER TABLE public.leave_requests ENABLE ALWAYS TRIGGER leave_requests_guard;--> statement-breakpoint
CREATE TRIGGER leave_requests_tell_proposer AFTER UPDATE OF state ON public.leave_requests FOR EACH ROW
  WHEN (OLD.state = 'pending' AND NEW.state IN ('approved','declined')) EXECUTE FUNCTION public.request_tell_proposer('leave_request');--> statement-breakpoint
UPDATE public.notification_types SET subject_kinds = array_append(subject_kinds, 'leave_request')
 WHERE key IN ('request_approved','request_declined') AND NOT 'leave_request' = ANY (subject_kinds);--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('leave_requested', 'Staf mengajukan cuti atau izin', '{owner,admin_pusat,manager}', '{leave_request}', false);--> statement-breakpoint

-- Anyone who works at the branch asks for themselves, in whatever role they act now. The manager of the branch is told; Owner and Admin Pusat too when no other manager can answer.
CREATE FUNCTION public.leave_request_send(p_branch uuid, p_kind text, p_from date, p_to date, p_note text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_note text := NULLIF(btrim(coalesce(p_note, '')), '');
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF p_branch IS NULL OR NOT public.roster_staff_at(a.tenant_id, a.staff_id, p_branch) THEN -- another clinic's branch reads the same
    RAISE EXCEPTION 'ERR_NOT_FOUND: not_your_branch' USING ERRCODE = 'P0002';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('leave','sick','absent') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: dates' USING ERRCODE = '22023';
  END IF;
  IF p_from < public.roster_today(a.tenant_id, p_branch) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: leave_past' USING ERRCODE = '22023';
  END IF;
  IF length(v_note) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.staff_leave x WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch AND x.staff_id = a.staff_id
                AND x.cancelled_at IS NULL AND x.from_date <= p_to AND x.to_date >= p_from) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: leave_overlap' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.leave_requests x WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch AND x.requested_by = a.staff_id
                AND x.state = 'pending' AND x.from_date <= p_to AND x.to_date >= p_from) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: leave_request_open' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.leave_requests (tenant_id, branch_id, kind, from_date, to_date, note, requested_by, requested_as)
  VALUES (a.tenant_id, p_branch, p_kind, p_from, p_to, v_note, a.staff_id, a.role) RETURNING id INTO v_id;
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
  SELECT a.tenant_id, 'leave_requested', r.role, p_branch, 'leave_request', v_id, a.staff_id
    FROM (SELECT EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = a.tenant_id AND sb.branch_id = p_branch AND sb.role = 'manager'
                            AND sb.staff_id <> a.staff_id AND public.roster_staff_at(a.tenant_id, sb.staff_id, p_branch)) AS managed) m
    JOIN LATERAL unnest(CASE WHEN m.managed THEN ARRAY['manager'] ELSE ARRAY['owner','admin_pusat'] END) AS r(role) ON true;
  PERFORM public.audit_append('settings_change', 'leave_request', v_id, 'success', 'leave_requested');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.leave_request_send(uuid, text, date, date, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.leave_request_send(uuid, text, date, date, text) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.leave_request_withdraw(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  q public.leave_requests;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  SELECT * INTO q FROM public.leave_requests WHERE tenant_id = a.tenant_id AND id = p_id AND requested_by = a.staff_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: leave_request' USING ERRCODE = 'P0002';
  END IF;
  IF q.state <> 'pending' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: leave_request_answered' USING ERRCODE = '55000';
  END IF;
  UPDATE public.leave_requests SET state = 'cancelled', decided_by = a.staff_id, decided_as = a.role, decided_at = clock_timestamp() WHERE tenant_id = a.tenant_id AND id = p_id;
  PERFORM public.audit_append('settings_change', 'leave_request', p_id, 'success', 'leave_request_withdrawn');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.leave_request_withdraw(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.leave_request_withdraw(uuid) TO clinic_app;--> statement-breakpoint

-- Setujui: the leave of leave_add, in the same transaction, so a refusal there (booked appointments, a leave already recorded, a day that has passed) leaves the request open.
CREATE FUNCTION public.leave_request_decide(p_id uuid, p_approve boolean, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  q public.leave_requests;
  v_leave uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','admin_pusat','manager') THEN -- as leave_return: nothing is learned about which ids exist
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not change schedules' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO q FROM public.leave_requests WHERE tenant_id = a.tenant_id AND id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: leave_request' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.branch_authorize(a.tenant_id, a.staff_id, a.role, q.branch_id, true);
  SELECT * INTO q FROM public.leave_requests WHERE tenant_id = a.tenant_id AND id = p_id FOR UPDATE;
  IF q.requested_by = a.staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: own_leave_request' USING ERRCODE = '42501';
  END IF;
  IF q.state <> 'pending' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: leave_request_answered' USING ERRCODE = '55000';
  END IF;
  IF p_approve IS NULL OR NOT p_approve AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF p_approve THEN
    v_leave := public.leave_add(q.branch_id, q.requested_by, q.kind, q.from_date, q.to_date, coalesce(q.note, 'Diajukan sendiri oleh staf'));
  END IF;
  UPDATE public.leave_requests SET state = CASE WHEN p_approve THEN 'approved' ELSE 'declined' END, decided_by = a.staff_id, decided_as = a.role, decided_at = clock_timestamp(),
         decision_reason = CASE WHEN p_approve THEN NULL ELSE btrim(p_reason) END, leave_id = v_leave
   WHERE tenant_id = a.tenant_id AND id = p_id;
  PERFORM public.audit_append('approval', 'leave_request', p_id, 'success', CASE WHEN p_approve THEN 'leave_request_approved' ELSE 'leave_request_declined' END);
  RETURN v_leave;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.leave_request_decide(uuid, boolean, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.leave_request_decide(uuid, boolean, text) TO clinic_app;--> statement-breakpoint

-- The open requests of one branch for those who decide, with the live appointments each one touches (the rule of leave_add). `own`: this person may not answer it.
CREATE FUNCTION public.leave_request_list(p_branch uuid)
RETURNS TABLE (id uuid, staff_id uuid, staff_name text, requested_as text, kind text, from_date text, to_date text, note text, requested_at timestamptz, appointments integer, own boolean, past boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not change schedules' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_branch) OR a.role = 'manager' AND NOT EXISTS (
       SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = a.tenant_id AND sb.staff_id = a.staff_id AND sb.role = 'manager' AND sb.branch_id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN QUERY
  SELECT q.id, q.requested_by, s.display_name, q.requested_as, q.kind, to_char(q.from_date, 'YYYY-MM-DD'), to_char(q.to_date, 'YYYY-MM-DD'), q.note, q.requested_at,
         (SELECT count(*)::integer FROM public.appointments ap WHERE ap.tenant_id = q.tenant_id AND ap.branch_id = q.branch_id AND ap.performer_staff_id = q.requested_by
             AND public.appointment_live(ap) AND ap.ends_at > clock_timestamp() AND (ap.starts_at AT TIME ZONE b.timezone)::date BETWEEN q.from_date AND q.to_date),
         q.requested_by = a.staff_id, q.from_date < public.roster_today(q.tenant_id, q.branch_id)
    FROM public.leave_requests q
    JOIN public.staff s ON s.tenant_id = q.tenant_id AND s.id = q.requested_by
    JOIN public.branches b ON b.tenant_id = q.tenant_id AND b.id = q.branch_id
   WHERE q.tenant_id = a.tenant_id AND q.branch_id = p_branch AND q.state = 'pending'
   ORDER BY q.from_date, q.requested_at LIMIT 100;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.leave_request_list(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.leave_request_list(uuid) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.own_requests(p_state text DEFAULT NULL, p_ids uuid[] DEFAULT NULL, p_limit integer DEFAULT 100)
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
    UNION ALL
    SELECT x.id, 'leave_request', x.kind, x.state, x.requested_at, x.requested_as, x.branch_id, x.decided_at, x.decided_as, x.decided_by, x.note, x.decision_reason, NULL, NULL
      FROM public.leave_requests x WHERE x.tenant_id = a.tenant_id AND x.requested_by = a.staff_id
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
           WHEN 'leave_request' THEN (SELECT jsonb_build_object('leave_from', to_char(q.from_date, 'YYYY-MM-DD'), 'leave_to', to_char(q.to_date, 'YYYY-MM-DD'))
                FROM public.leave_requests q WHERE q.tenant_id = a.tenant_id AND q.id = m.id)
         END
    FROM picked m
    LEFT JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = m.branch_id
    LEFT JOIN public.staff d ON d.tenant_id = a.tenant_id AND d.id = m.decided_by
   ORDER BY coalesce(m.decided_at, m.requested_at) DESC, m.id DESC;
END
$$;
