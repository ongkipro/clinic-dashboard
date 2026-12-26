-- 0508_day_recap_handover: wmoney
-- MF-3. Rekap Harian: the day of one branch in totals, from the same facts as the reports (K1, K2, K3, K10, K12), so both say the same to the rupiah; no patient.
-- Whoever may still count an open drawer of the branch reads no cash, no sum of money and no sales until it is counted (the rule of 0197).
-- Operan Shift: short notes from shift to shift, kept until someone marks them done, beside the open matters the system knows itself.
CREATE TABLE public.shift_notes (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  body text NOT NULL,
  for_staff_id uuid,
  state text DEFAULT 'open' NOT NULL,
  read_by uuid[] DEFAULT '{}'::uuid[] NOT NULL,
  command_key text NOT NULL,
  created_by uuid NOT NULL,
  created_as text NOT NULL,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  done_by uuid,
  done_at timestamptz,
  CONSTRAINT shift_notes_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT shift_notes_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT shift_notes_check CHECK (length(btrim(body)) BETWEEN 3 AND 300 AND state IN ('open','done') AND (state = 'done') = (done_at IS NOT NULL) AND (done_at IS NULL) = (done_by IS NULL)
    AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND created_as IN ('owner','manager','fo_cashier') AND cardinality(read_by) <= 200)
);--> statement-breakpoint
ALTER TABLE public.shift_notes ADD CONSTRAINT shift_notes_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.shift_notes ADD CONSTRAINT shift_notes_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.shift_notes ADD CONSTRAINT shift_notes_for_fk FOREIGN KEY (tenant_id, for_staff_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.shift_notes ADD CONSTRAINT shift_notes_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.shift_notes ADD CONSTRAINT shift_notes_done_fk FOREIGN KEY (tenant_id, done_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX shift_notes_branch_idx ON public.shift_notes USING btree (tenant_id, branch_id, state, created_at);--> statement-breakpoint
ALTER TABLE public.shift_notes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY shift_notes_read ON public.shift_notes FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.kasir_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.shift_notes TO clinic_app;--> statement-breakpoint
CREATE POLICY shift_notes_operator_read ON public.shift_notes FOR SELECT TO clinic_operator USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.shift_notes', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.shift_notes TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.shift_notes', 'branch-scoped', 'cashier', '{owner,finance,auditor,manager,fo_cashier}', 'shift_note_add, shift_note_read, shift_note_done', 'The branch of the shift. No patient; the text is free, so the form says to leave names out');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.shift_notes', 'never');--> statement-breakpoint
CREATE TRIGGER shift_notes_no_truncate BEFORE TRUNCATE ON public.shift_notes FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.shift_notes ENABLE ALWAYS TRIGGER shift_notes_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.shift_notes_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- the text and its writer never change; "dibaca" only grows, "selesai" is said once
  IF TG_OP = 'DELETE' OR to_jsonb(NEW) - 'state' - 'read_by' - 'done_by' - 'done_at' <> to_jsonb(OLD) - 'state' - 'read_by' - 'done_by' - 'done_at'
     OR NOT NEW.read_by @> OLD.read_by OR OLD.state = 'done' THEN
    RAISE EXCEPTION 'shift notes keep what was written' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER shift_notes_guard BEFORE UPDATE OR DELETE ON public.shift_notes FOR EACH ROW EXECUTE FUNCTION public.shift_notes_guard();--> statement-breakpoint
ALTER TABLE public.shift_notes ENABLE ALWAYS TRIGGER shift_notes_guard;--> statement-breakpoint
-- Who writes notes: the cashier and the manager of the branch, and the owner at a branch.
CREATE FUNCTION public.shift_note_actor(p_branch uuid, OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT r.tenant_id, r.staff_id, r.role, r.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.kasir_reader(p_branch) r;
  IF role NOT IN ('owner','manager','fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not write shift notes' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('cashier') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: shift notes are not available now' USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.shift_note_actor(uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.shift_note_add(p_key text, p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.shift_note_actor(p_branch);
  v_id uuid;
  v_for uuid;
BEGIN
  SELECT n.id INTO v_id FROM public.shift_notes n WHERE n.tenant_id = a.tenant_id AND n.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF a.branch_id IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'body' - 'for_staff_id' <> '{}'::jsonb OR length(btrim(coalesce(p ->> 'body', ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: shift_note' USING ERRCODE = '22023';
  END IF;
  v_for := (p ->> 'for_staff_id')::uuid;
  IF v_for IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.shift_note_people(a.tenant_id, a.branch_id) x WHERE x.id = v_for) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: shift_note_for' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.shift_notes (tenant_id, branch_id, body, for_staff_id, command_key, created_by, created_as)
  VALUES (a.tenant_id, a.branch_id, btrim(p ->> 'body'), v_for, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.shift_note_add(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.shift_note_add(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint
-- "Sudah dibaca": every open note of the branch the reader has not marked yet. A second press changes nothing.
CREATE FUNCTION public.shift_note_read(p_branch uuid, p_ids uuid[]) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.shift_note_actor(p_branch);
  n integer;
BEGIN
  UPDATE public.shift_notes SET read_by = read_by || a.staff_id
   WHERE tenant_id = a.tenant_id AND branch_id = a.branch_id AND id = ANY (p_ids) AND state = 'open' AND NOT a.staff_id = ANY (read_by);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.shift_note_read(uuid, uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.shift_note_read(uuid, uuid[]) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.shift_note_done(p_note uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.shift_note_actor(NULL);
  n public.shift_notes;
BEGIN
  SELECT * INTO n FROM public.shift_notes x WHERE x.tenant_id = a.tenant_id AND x.id = p_note AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) FOR UPDATE;
  IF n.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift note not found' USING ERRCODE = 'P0002';
  END IF;
  IF n.state = 'open' THEN
    UPDATE public.shift_notes SET state = 'done', done_by = a.staff_id, done_at = clock_timestamp() WHERE tenant_id = n.tenant_id AND id = n.id;
  END IF;
  RETURN n.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.shift_note_done(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.shift_note_done(uuid) TO clinic_app;--> statement-breakpoint
-- Who a note may be for: the people who stand at the desk of this branch.
CREATE FUNCTION public.shift_note_people(p_tenant uuid, p_branch uuid) RETURNS TABLE (id uuid, name text, role text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT s.id, s.display_name, min(r.role) FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
    JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role IN ('fo_cashier','manager')
    JOIN public.staff_branches b ON b.tenant_id = s.tenant_id AND b.staff_role_id = r.id AND b.branch_id = p_branch
   WHERE s.tenant_id = p_tenant GROUP BY s.id, s.display_name
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.shift_note_people(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- The finished visits of a branch without a bill; the rule of cash_shift_unbilled (0232), which now reads it here.
CREATE FUNCTION public.branch_unbilled_visits(p_tenant uuid, p_branch uuid) RETURNS TABLE (id uuid, patient_id uuid, checked_in_at timestamptz, why text)
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.id, x.patient_id, x.checked_in_at, x.why
    FROM (SELECT v.id, v.patient_id, v.checked_in_at,
                 CASE WHEN public.treatment_unbilled_counted(v)
                        THEN CASE WHEN v.selection = 'done' THEN 'treatment' ELSE 'unselected' END
                      WHEN public.addition_unbilled_counted(v.tenant_id, v.id) THEN 'addition'
                      -- per unit, as in the queue: two of one service and one session leave one to bill
                      WHEN NOT public.visit_choice_billed(v.tenant_id, v.id) AND v.selection = 'done' AND EXISTS (SELECT 1 FROM public.selection_items si WHERE si.tenant_id = v.tenant_id AND si.visit_id = v.id)
                           AND NOT public.visit_selection_covered(v.tenant_id, v.id) AND NOT public.visit_choice_dropped(v.tenant_id, v.id) THEN 'selection'
                      WHEN public.product_unbilled(v.tenant_id, v.id, false) THEN 'product'
                      WHEN f.on AND v.doctor = 'done' AND public.consultation_visit(v.tenant_id, v.id)
                           AND NOT EXISTS (SELECT 1 FROM public.consultation_fees f WHERE f.tenant_id = v.tenant_id AND f.visit_id = v.id)
                           AND public.consultation_live_invoice(v.tenant_id, v.id) IS NULL
                           AND cardinality(public.consultation_qualifying_lines(v, clock_timestamp())) = 0 AND NOT public.package_on_visit(v.tenant_id, v.id) THEN 'consultation' END AS why
            FROM (SELECT public.consultation_fee_amount(clock_timestamp()) IS NOT NULL AS on) f CROSS JOIN public.visits v
           WHERE v.tenant_id = p_tenant AND v.branch_id = p_branch AND v.closed_at IS NULL AND v.doctor <> 'in_progress' AND v.treatment <> 'in_progress') x
   WHERE x.why IS NOT NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_unbilled_visits(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_shift_unbilled(p_shift uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  s public.cash_shifts;
BEGIN
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift
     AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) AND (a.role <> 'fo_cashier' OR x.cashier_id = a.staff_id);
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  IF s.state = 'closed' THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('visit_id', x.id, 'checked_in_at', x.checked_in_at, 'why', x.why,
                            'patient', public.kasir_patient_json(s.tenant_id, x.patient_id, a.role = 'auditor'),
                            'draft_id', (SELECT i.id FROM public.invoices i WHERE i.tenant_id = s.tenant_id AND i.visit_id = x.id AND i.state = 'draft' ORDER BY i.created_at DESC LIMIT 1))
                            ORDER BY x.checked_in_at, x.id)
      FROM public.branch_unbilled_visits(s.tenant_id, s.branch_id) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
-- What the next shift finds: the notes, and what the system itself knows is still open. Counts only.
CREATE FUNCTION public.shift_handover(p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  v_now timestamptz := clock_timestamp();
  v_tz text;
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id;
  RETURN jsonb_build_object('branch_id', a.branch_id, 'staff_id', a.staff_id, 'can_write', a.role IN ('owner','manager','fo_cashier'),
    'people', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'role', p.role) ORDER BY p.name, p.id) FROM public.shift_note_people(a.tenant_id, a.branch_id) p), '[]'::jsonb),
    -- open notes, and those finished in the last two days so the writer sees it was done
    'notes', coalesce((SELECT jsonb_agg(jsonb_build_object('id', n.id, 'body', n.body, 'state', n.state, 'created_at', n.created_at, 'by', w.display_name, 'mine', n.created_by = a.staff_id,
                                 'for', f.display_name, 'for_me', n.for_staff_id = a.staff_id, 'read', a.staff_id = ANY (n.read_by) OR n.created_by = a.staff_id,
                                 'readers', coalesce((SELECT jsonb_agg(s.display_name ORDER BY s.display_name) FROM public.staff s WHERE s.tenant_id = n.tenant_id AND s.id = ANY (n.read_by) AND s.id <> n.created_by), '[]'::jsonb),
                                 'done_by', d.display_name, 'done_at', n.done_at) ORDER BY n.state DESC, n.created_at DESC, n.id)
                         FROM public.shift_notes n JOIN public.staff w ON w.tenant_id = n.tenant_id AND w.id = n.created_by
                         LEFT JOIN public.staff f ON f.tenant_id = n.tenant_id AND f.id = n.for_staff_id LEFT JOIN public.staff d ON d.tenant_id = n.tenant_id AND d.id = n.done_by
                        WHERE n.tenant_id = a.tenant_id AND n.branch_id = a.branch_id AND (n.state = 'open' OR n.done_at > v_now - interval '2 days')), '[]'::jsonb),
    'matters', jsonb_build_object(
      'open_bills', (SELECT count(*) FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.branch_id = a.branch_id AND i.state = 'issued' AND public.kasir_outstanding(i.tenant_id, i.id) > 0),
      'unbilled', (SELECT count(*) FROM public.branch_unbilled_visits(a.tenant_id, a.branch_id)),
      'to_hand', (SELECT count(*) FROM public.dispensings d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.state IN ('queued','prepared')),
      'corrections', (SELECT count(*) FROM public.payment_method_corrections c JOIN public.cash_shifts s ON s.tenant_id = c.tenant_id AND s.id = c.shift_id WHERE c.tenant_id = a.tenant_id AND s.branch_id = a.branch_id AND c.state = 'pending')
        + (SELECT count(*) FROM public.payment_cancellations c JOIN public.cash_shifts s ON s.tenant_id = c.tenant_id AND s.id = c.shift_id WHERE c.tenant_id = a.tenant_id AND s.branch_id = a.branch_id AND c.state = 'pending'),
      'recount', (SELECT count(*) FROM public.cash_shifts s WHERE s.tenant_id = a.tenant_id AND s.branch_id = a.branch_id AND s.state = 'recount' AND (a.role <> 'fo_cashier' OR s.cashier_id = a.staff_id)),
      'unconfirmed_tomorrow', (SELECT count(*) FROM public.appointments p WHERE p.tenant_id = a.tenant_id AND p.branch_id = a.branch_id AND p.state = 'booked'
                                  AND p.starts_at >= ((v_now AT TIME ZONE v_tz)::date + 1)::timestamp AT TIME ZONE v_tz AND p.starts_at < ((v_now AT TIME ZONE v_tz)::date + 2)::timestamp AT TIME ZONE v_tz)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.shift_handover(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.shift_handover(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.branch_day_recap(p_branch uuid, p_day date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  b public.branches;
  v_now timestamptz := clock_timestamp();
  v_today date;
  v_day date;
  v_lo timestamptz;
  v_hi timestamptz;
  v_blind boolean;
  v_target bigint;
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = a.branch_id;
  v_today := (v_now AT TIME ZONE b.timezone)::date;
  v_day := coalesce(p_day, v_today);
  -- the desk sends the recap of today or of the days just behind it; the past belongs to the reports
  IF v_day > v_today OR a.role = 'fo_cashier' AND v_day < v_today - 7 OR v_day < v_today - 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: day' USING ERRCODE = '22023';
  END IF;
  v_lo := v_day::timestamp AT TIME ZONE b.timezone;
  v_hi := (v_day + 1)::timestamp AT TIME ZONE b.timezone;
  v_blind := a.role IN ('manager','fo_cashier') AND EXISTS (SELECT 1 FROM public.cash_shifts s WHERE s.tenant_id = a.tenant_id AND s.branch_id = a.branch_id AND s.state = 'open' AND s.opened_at < v_hi);
  SELECT t.amount INTO v_target FROM public.branch_targets t WHERE t.tenant_id = a.tenant_id AND t.branch_id = a.branch_id AND t.month = to_char(v_day, 'YYYY-MM') AND t.state = 'active';
  RETURN (
    WITH k1 AS MATERIALIZED (SELECT f.dim, f.amount FROM public.kpi_k1_facts(a.tenant_id, v_day, v_day) f WHERE f.branch_id = a.branch_id),
         k2 AS MATERIALIZED (SELECT f.dim, f.amount FROM public.kpi_k2_facts(a.tenant_id, v_day, v_day) f WHERE f.branch_id = a.branch_id),
         pay AS MATERIALIZED (SELECT y.id, y.method, y.amount, y.receipt_id, y.invoice_id FROM public.payments_now y WHERE y.tenant_id = a.tenant_id AND y.branch_id = a.branch_id AND y.received_at >= v_lo AND y.received_at < v_hi AND NOT y.is_simulated),
         ex AS MATERIALIZED (SELECT e.id, e.performer_staff_id, public.package_plan_service(e.tenant_id, e.plan_item_id) AS item FROM public.treatment_executions e
                WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.state = 'finished' AND e.counted AND e.finished_at >= v_lo AND e.finished_at < v_hi),
         hand AS MATERIALIZED (SELECT d.quantity, si.catalog_item_id AS item, public.item_is_medicine(d.tenant_id, si.catalog_item_id) AS medicine FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
                WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.state = 'handed' AND d.handed_at >= v_lo AND d.handed_at < v_hi),
         came AS MATERIALIZED (SELECT v.id, v.checked_in_at, public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)) AS who FROM public.visits v
                WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi),
         sh AS (SELECT s.*, st.display_name AS cashier, (SELECT c.counted_cash - c.expected_cash FROM public.cash_shift_counts c WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id ORDER BY c.seq DESC LIMIT 1) AS variance
                  FROM public.cash_shifts s JOIN public.staff st ON st.tenant_id = s.tenant_id AND st.id = s.cashier_id
                 WHERE s.tenant_id = a.tenant_id AND s.branch_id = a.branch_id AND s.opened_at < v_hi AND (s.closed_at IS NULL OR s.closed_at >= v_lo) AND (s.state = 'open' OR s.opened_at >= v_lo OR s.closed_at < v_hi)),
         sold AS (SELECT CASE f.kind WHEN 'invoice' THEN f.amount ELSE -f.amount END AS amount, f.day FROM public.report_sale_facts_between(a.tenant_id, date_trunc('month', v_day)::date, v_day) f WHERE f.branch_id = a.branch_id)
    SELECT jsonb_build_object('branch', jsonb_build_object('id', b.id, 'name', b.name), 'day', v_day, 'today', v_day = v_today, 'as_of', v_now, 'timezone', b.timezone, 'role', a.role, 'blind', v_blind,
      'money', coalesce((SELECT jsonb_agg(jsonb_build_object('method', m.dim, 'n', m.n, 'amount', CASE WHEN NOT (v_blind AND m.dim = 'cash') THEN m.amount END) ORDER BY m.dim)
                           FROM (SELECT k1.dim, count(*) FILTER (WHERE k1.amount > 0) - count(*) FILTER (WHERE k1.amount < 0) AS n, sum(k1.amount) AS amount FROM k1 WHERE k1.dim NOT IN ('cash_refund','dp_refund') GROUP BY k1.dim) m), '[]'::jsonb),
      'refunds', CASE WHEN NOT v_blind THEN (SELECT coalesce(sum(-k1.amount), 0) FROM k1 WHERE k1.dim IN ('cash_refund','dp_refund')) END,
      'received', CASE WHEN NOT v_blind THEN (SELECT coalesce(sum(k1.amount), 0) FROM k1) END,
      -- part of the money received that is no sale: put into Saldo, or a DP for a booking
      'top_ups', CASE WHEN NOT v_blind THEN (SELECT coalesce(sum(pay.amount), 0) FROM pay WHERE pay.method <> 'balance' AND EXISTS (SELECT 1 FROM public.payment_allocations x WHERE x.tenant_id = a.tenant_id AND x.payment_id = pay.id AND x.top_up_id IS NOT NULL)) END,
      'deposits_in', CASE WHEN NOT v_blind THEN (SELECT coalesce(sum(pay.amount), 0) FROM pay WHERE pay.method <> 'balance' AND EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.receipt_id = pay.receipt_id)) END,
      'balance_used', (SELECT coalesce(sum(pay.amount), 0) FROM pay WHERE pay.method = 'balance'),
      'deposits_used', (SELECT coalesce(sum(d.amount), 0) FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.state = 'applied' AND d.decided_at >= v_lo AND d.decided_at < v_hi),
      'sales', CASE WHEN NOT v_blind THEN (SELECT coalesce(sum(sold.amount), 0) FROM sold WHERE sold.day = v_day) END,
      'delivered', (SELECT coalesce(sum(k2.amount), 0) FROM k2),
      'patients', (SELECT jsonb_build_object('new', count(*) FILTER (WHERE f.first), 'returning', count(*) FILTER (WHERE NOT f.first))
                     FROM (SELECT NOT EXISTS (SELECT 1 FROM public.visits o WHERE o.tenant_id = a.tenant_id AND o.patient_id = ANY (came.who) AND (o.checked_in_at, o.id) < (came.checked_in_at, came.id)) AS first FROM came) f),
      'no_show', (SELECT count(*) FROM public.appointments p WHERE p.tenant_id = a.tenant_id AND p.branch_id = a.branch_id AND p.starts_at >= v_lo AND p.starts_at < v_hi AND p.state = 'no_show'),
      'late_cancel', (SELECT count(*) FROM public.appointments p WHERE p.tenant_id = a.tenant_id AND p.branch_id = a.branch_id AND p.starts_at >= v_lo AND p.starts_at < v_hi AND p.state = 'cancelled' AND p.cancel_cause IS NULL
                         AND p.state_changed_at > p.starts_at - interval '24 hours'
                         AND NOT EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = p.tenant_id AND d.appointment_id = p.id AND d.decision_code = 'visited_not_served')),
      'treatments', coalesce((SELECT jsonb_agg(jsonb_build_object('name', t.name, 'n', t.n) ORDER BY t.n DESC, t.name) FROM (
                         SELECT cv.name, count(*) AS n FROM ex JOIN public.catalog_versions cv ON cv.tenant_id = a.tenant_id AND cv.item_id = ex.item AND cv.state = 'active' GROUP BY cv.name) t), '[]'::jsonb),
      'treatments_done', (SELECT count(*) FROM ex),
      'products', coalesce((SELECT jsonb_agg(jsonb_build_object('name', t.name, 'n', t.n) ORDER BY t.n DESC, t.name) FROM (
                         SELECT cv.name, trim_scale(sum(hand.quantity)) AS n FROM hand JOIN public.catalog_versions cv ON cv.tenant_id = a.tenant_id AND cv.item_id = hand.item AND cv.state = 'active' WHERE NOT hand.medicine GROUP BY cv.name) t), '[]'::jsonb),
      'medicines_handed', (SELECT count(*) FROM hand WHERE hand.medicine),
      'staff', coalesce((SELECT jsonb_agg(jsonb_build_object('name', t.name, 'role', t.role, 'n', t.n) ORDER BY t.role, t.n DESC, t.name) FROM (
                         SELECT st.display_name AS name, coalesce((SELECT min(r.role) FROM public.staff_roles r WHERE r.tenant_id = st.tenant_id AND r.staff_id = st.id AND r.role IN ('doctor','therapist','nurse')), 'nurse') AS role, count(*) AS n
                           FROM ex JOIN public.staff st ON st.tenant_id = a.tenant_id AND st.id = ex.performer_staff_id GROUP BY st.id, st.tenant_id, st.display_name) t), '[]'::jsonb),
      'open_bills', (SELECT jsonb_build_object('n', count(*), 'total', coalesce(sum(o.left), 0)) FROM (SELECT public.kasir_outstanding(i.tenant_id, i.id) AS left FROM public.invoices i
                       WHERE i.tenant_id = a.tenant_id AND i.branch_id = a.branch_id AND i.state = 'issued') o WHERE o.left > 0),
      'visits_inside', (SELECT count(*) FROM came JOIN public.visits v ON v.tenant_id = a.tenant_id AND v.id = came.id WHERE v.closed_at IS NULL),
      'target', CASE WHEN v_target IS NOT NULL AND a.role <> 'fo_cashier' AND NOT v_blind THEN jsonb_build_object('amount', v_target, 'reached', (SELECT coalesce(sum(sold.amount), 0) FROM sold)) END,
      'shifts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', sh.id, 'cashier', sh.cashier, 'state', sh.state, 'opened_at', sh.opened_at, 'closed_at', sh.closed_at,
                                  'variance', CASE WHEN sh.state <> 'open' AND (a.role <> 'fo_cashier' OR sh.cashier_id = a.staff_id) THEN sh.variance END) ORDER BY sh.opened_at, sh.id) FROM sh), '[]'::jsonb)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_day_recap(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_day_recap(uuid, date) TO clinic_app;
