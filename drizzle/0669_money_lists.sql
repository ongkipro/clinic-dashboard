-- Wave 39 lane uang: true totals and pagination for Tagihan Terbuka (kasir_open_bills), Belum Dijadwalkan (package_unscheduled),
-- and per-person commission batch breakdown (commission_batch_items).
-- Expand-only: kasir_queue and commission_batch_get stay intact; package_unscheduled gains the `ending` key and orders by urgency first.

CREATE FUNCTION public.kasir_open_bills(p_branch uuid, p_page integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  b public.branches;
BEGIN
  IF p_page IS NULL OR p_page NOT BETWEEN 1 AND 9999 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: page' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND (x.id = a.branch_id OR a.branch_id IS NULL) ORDER BY x.name, x.id LIMIT 1;
  RETURN (
    WITH w AS MATERIALIZED (
      SELECT o.id, o.issued_at, sum(greatest(0, l.line_total - l.cancelled_amount - l.receivable_amount - coalesce(p.amount, 0) - coalesce(d.amount, 0)))::bigint AS rest
        FROM public.invoices o JOIN public.invoice_lines l ON l.tenant_id = o.tenant_id AND l.invoice_id = o.id
        LEFT JOIN (SELECT y.invoice_line_id, sum(y.amount) AS amount FROM public.payment_allocations y
                    WHERE y.tenant_id = a.tenant_id AND NOT y.is_simulated AND y.invoice_line_id IS NOT NULL GROUP BY y.invoice_line_id) p ON p.invoice_line_id = l.id
        LEFT JOIN (SELECT y.applied_line_id, sum(y.amount) AS amount FROM public.booking_deposits y
                    WHERE y.tenant_id = a.tenant_id AND y.state = 'applied' AND y.applied_line_id IS NOT NULL GROUP BY y.applied_line_id) d ON d.applied_line_id = l.id
       WHERE o.tenant_id = a.tenant_id AND o.branch_id = b.id AND o.state = 'issued'
       GROUP BY o.id, o.issued_at
      HAVING sum(greatest(0, l.line_total - l.cancelled_amount - l.receivable_amount - coalesce(p.amount, 0) - coalesce(d.amount, 0))) > 0),
    g AS MATERIALIZED (SELECT count(*)::integer AS n, coalesce(sum(w.rest), 0)::bigint AS owed, least(p_page, greatest(1, ceil(count(*) / 200.0)::integer)) AS pg FROM w),
    s AS MATERIALIZED (SELECT w.id FROM w ORDER BY w.issued_at, w.id LIMIT 200 OFFSET ((SELECT g.pg FROM g) - 1) * 200)
    SELECT jsonb_build_object('branch', jsonb_build_object('id', b.id, 'name', b.name), 'role', a.role, 'total', g.n, 'owed', g.owed, 'page', g.pg,
      'rows', coalesce((SELECT jsonb_agg(public.kasir_invoice_row(i, a.role = 'auditor') ORDER BY i.issued_at, i.id) FROM public.invoices i
                         WHERE i.tenant_id = a.tenant_id AND i.id IN (SELECT s.id FROM s)), '[]'::jsonb)) FROM g);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.kasir_open_bills(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.kasir_open_bills(uuid, integer) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.package_unscheduled() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
BEGIN
  IF NOT a.role = ANY (ARRAY['owner','manager','fo_cashier','central_cs','bc']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read packages without an appointment' USING ERRCODE = '42501';
  END IF;
  IF a.role NOT IN ('owner','central_cs') AND a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: an active branch is needed' USING ERRCODE = '42501';
  END IF;
  RETURN (
    WITH w AS MATERIALIZED (
      SELECT pk.id, pk.patient_id, pk.sold_branch_id, cv.name, b.name AS branch, public.package_last_day(pk) AS last_day, public.package_due_on(pk) AS due_on,
             (clock_timestamp() AT TIME ZONE b.timezone)::date AS today, s.left_n, (s.last_at AT TIME ZONE b.timezone)::date AS last_on,
             public.package_step(pk) = 'not_started' AS not_started
        FROM public.packages pk JOIN public.branches b ON b.tenant_id = pk.tenant_id AND b.id = pk.sold_branch_id
        JOIN public.catalog_versions cv ON cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
        CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE x.state = 'available') AS left_n, max(x.redeemed_at) FILTER (WHERE x.state = 'redeemed') AS last_at
                              FROM public.package_sessions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id) s
       WHERE pk.tenant_id = a.tenant_id AND pk.state = 'active' AND (a.role IN ('owner','central_cs') OR pk.sold_branch_id = a.branch_id) AND public.package_waits(pk, clock_timestamp()))
    SELECT jsonb_build_object('total', (SELECT count(*) FROM w), 'due', (SELECT count(*) FROM w WHERE w.due_on <= w.today),
      'ending', (SELECT count(*) FROM w WHERE w.due_on > w.last_day), 'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', x.id, 'patient', public.kasir_patient_json(a.tenant_id, x.patient_id, false), 'branch_id', x.sold_branch_id, 'branch', x.branch, 'name', x.name,
                         'left', x.left_n, 'last_on', x.last_on, 'last_day', x.last_day, 'due_on', x.due_on, 'due', x.due_on <= x.today, 'not_started', x.not_started)
                         ORDER BY (x.due_on > x.last_day) DESC, (x.due_on <= x.today) DESC, x.due_on, x.id)
        FROM (SELECT * FROM w ORDER BY (w.due_on > w.last_day) DESC, (w.due_on <= w.today) DESC, w.due_on, w.id LIMIT 200) x), '[]'::jsonb)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_unscheduled() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_unscheduled() TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.commission_batch_items(p_batch uuid, p_staff uuid, p_page integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_reader();
  b public.payout_batches;
  v_line jsonb;
BEGIN
  IF a.role NOT IN ('owner','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read commission batches' USING ERRCODE = '42501';
  END IF;
  IF p_page IS NULL OR p_page NOT BETWEEN 1 AND 9999 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: page' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  -- the same figures as the row of commission_batch_get: a draft as it stands now, else as submitted. lowered and recovered are null before 0269.
  IF b.state = 'draft' THEN
    SELECT jsonb_build_object('gross', sum(q.earned)::bigint, 'adjustments', -sum(q.lowered + q.debt_new)::bigint, 'carry_forward_in', sum(q.debt_in)::bigint, 'net_payable', sum(q.paid)::bigint,
             'carry_forward_out', sum(q.debt_in + q.debt_new - q.recovered)::bigint, 'lowered', sum(q.lowered)::bigint, 'recovered', sum(q.recovered)::bigint)
      INTO v_line FROM public.commission_batch_split(b.tenant_id, b.id) q WHERE q.staff_id = p_staff HAVING count(*) > 0;
  ELSE
    SELECT jsonb_build_object('gross', l.gross, 'adjustments', l.adjustments, 'carry_forward_in', l.carry_forward_in, 'net_payable', l.net_payable, 'carry_forward_out', l.carry_forward_out, 'lowered', l.lowered, 'recovered', l.recovered)
      INTO v_line FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.staff_id = p_staff;
  END IF;
  IF v_line IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: person not in this batch' USING ERRCODE = 'P0002';
  END IF;
  RETURN (
    WITH src AS MATERIALIZED (
      SELECT q.entitlement_id, q.adjustment_id, q.amount, q.part FROM public.commission_batch_candidates(b.tenant_id, b.id) q WHERE b.state = 'draft' AND q.staff_id = p_staff
      UNION ALL
      SELECT i.entitlement_id, i.adjustment_id, i.amount, CASE WHEN i.entitlement_id IS NOT NULL THEN 'earned'
               WHEN EXISTS (SELECT 1 FROM public.commission_adjustments x JOIN public.payout_batch_items e ON e.tenant_id = x.tenant_id AND e.batch_id = b.id AND e.entitlement_id = x.entitlement_id
                             WHERE x.tenant_id = i.tenant_id AND x.id = i.adjustment_id) THEN 'lowered' ELSE 'debt' END
        FROM public.payout_batch_items i WHERE b.state <> 'draft' AND i.tenant_id = b.tenant_id AND i.batch_id = b.id AND i.staff_id = p_staff),
    r AS MATERIALIZED (
      SELECT coalesce(s.entitlement_id, s.adjustment_id) AS id, s.part, s.amount, coalesce(x.adjusted_at, e.accrued_at) AS at, x.cause, CASE WHEN x.id IS NULL THEN e.basis END AS basis,
             coalesce(x.branch_id, e.branch_id) AS branch_id, c.contribution_type, c.invoice_line_id, c.source_id, c.rule_version_id
        FROM src s LEFT JOIN public.commission_adjustments x ON x.tenant_id = b.tenant_id AND x.id = s.adjustment_id
        JOIN public.commission_entitlements e ON e.tenant_id = b.tenant_id AND e.id = coalesce(s.entitlement_id, x.entitlement_id)
        JOIN public.commission_contributions c ON c.tenant_id = b.tenant_id AND c.id = e.contribution_id),
    g AS MATERIALIZED (SELECT count(*)::integer AS n, least(p_page, greatest(1, ceil(count(*) / 50.0)::integer)) AS pg FROM r),
    z AS MATERIALIZED (SELECT r.*, CASE r.part WHEN 'earned' THEN 1 WHEN 'lowered' THEN 2 ELSE 3 END AS o FROM r ORDER BY o, r.at, r.id LIMIT 50 OFFSET ((SELECT g.pg FROM g) - 1) * 50)
    SELECT jsonb_build_object('role', a.role, 'batch', jsonb_build_object('id', b.id, 'period', b.period_key, 'state', b.state),
      'staff', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = b.tenant_id AND st.id = p_staff), 'line', v_line, 'total', g.n, 'page', g.pg,
      'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', z.id, 'part', z.part, 'at', z.at, 'type', z.contribution_type, 'amount', z.amount, 'basis', z.basis, 'cause', z.cause,
          'branch', br.name, 'timezone', br.timezone, 'item', coalesce(cv.name, tv.name), 'invoice', CASE WHEN inv.id IS NOT NULL THEN jsonb_build_object('id', inv.id, 'number', inv.number) END,
          'mrn', public.kasir_patient_json(b.tenant_id, coalesce(inv.patient_id, v.patient_id), a.role = 'auditor') ->> 'mrn', -- the number only, never a name
          'rule', CASE WHEN z.part = 'earned' THEN (SELECT jsonb_build_object('kind', rv.kind, 'basis_points', rv.basis_points, 'fixed_amount', rv.fixed_amount)
                                                      FROM public.commission_rule_versions rv WHERE rv.tenant_id = b.tenant_id AND rv.id = z.rule_version_id) END) ORDER BY z.o, z.at, z.id)
        FROM z JOIN public.branches br ON br.tenant_id = b.tenant_id AND br.id = z.branch_id
        LEFT JOIN public.invoice_lines l ON l.tenant_id = b.tenant_id AND l.id = z.invoice_line_id
        LEFT JOIN public.invoices inv ON inv.tenant_id = l.tenant_id AND inv.id = l.invoice_id
        LEFT JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
        -- a session of an imported package has no bill (0255): the treatment itself
        LEFT JOIN public.treatment_executions te ON z.invoice_line_id IS NULL AND te.tenant_id = b.tenant_id AND te.id = z.source_id
        LEFT JOIN public.visits v ON v.tenant_id = te.tenant_id AND v.id = te.visit_id
        LEFT JOIN public.plan_items pi ON pi.tenant_id = te.tenant_id AND pi.id = te.plan_item_id
        LEFT JOIN public.catalog_versions tv ON tv.tenant_id = pi.tenant_id AND tv.id = pi.catalog_version_id), '[]'::jsonb)) FROM g);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_batch_items(uuid, uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.commission_batch_items(uuid, uuid, integer) TO clinic_app;
