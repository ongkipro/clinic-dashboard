-- VF-5, after the first walk on a full clinic: the counter sells packages (Paket & Saldo) and products without tying the bill to the visit, so a friend who came and
-- bought a package was never a "first paid visit". Such a bill now counts for the visit of the same day, and a package also for the first visit after it was sold.
-- A bill without any visit (a product fetched or sent) still counts for nothing.
-- Changed here: patient_kept_visit (on 0528) and patient_first_paid_visit (on 0490): the inviter is chosen before that, and the report counts it as paid.
-- Expand only: one new function, two bodies. Rollback: put the two bodies of 0528 and 0490 back.

-- The visit a bill belongs to: its own, or for a bill without one the visit it was sold on or for. NULL: none.
CREATE FUNCTION public.invoice_visit(i public.invoices) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(i.visit_id, (
    SELECT v.id FROM public.visits v
     WHERE v.tenant_id = i.tenant_id AND v.patient_id = ANY (public.patient_cluster(i.tenant_id, public.patient_canonical(i.tenant_id, i.patient_id)))
       AND v.checked_in_at >= date_trunc('day', i.issued_at AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta'
       AND (v.checked_in_at < (date_trunc('day', i.issued_at AT TIME ZONE 'Asia/Jakarta') + interval '1 day') AT TIME ZONE 'Asia/Jakarta'
            OR EXISTS (SELECT 1 FROM public.packages p JOIN public.invoice_lines l ON l.tenant_id = p.tenant_id AND l.id = p.invoice_line_id
                        WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id))
     ORDER BY v.checked_in_at, v.id LIMIT 1))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.invoice_visit(public.invoices) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.patient_kept_visit(p_tenant uuid, p_patient uuid, p_done boolean) RETURNS TABLE (branch_id uuid, visit_id uuid, paid_at timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- a package may be paid long before the first visit: the later of the two is when it became a paid visit
  SELECT i.branch_id, v.id, greatest(x.at, v.checked_in_at) FROM public.invoices i JOIN public.visits v ON v.tenant_id = i.tenant_id AND v.id = public.invoice_visit(i)
    CROSS JOIN LATERAL (
      SELECT coalesce((SELECT sum(y.amount) FROM public.payments y WHERE y.tenant_id = i.tenant_id AND y.invoice_id = i.id AND NOT y.is_simulated), 0)
           + coalesce((SELECT sum(d.amount) FROM public.booking_deposits d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = d.applied_line_id
                        WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND d.state = 'applied'), 0)
           - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = i.tenant_id AND r.invoice_id = i.id AND r.state = 'paid'), 0) AS kept,
             coalesce((SELECT max(y.received_at) FROM public.payments y WHERE y.tenant_id = i.tenant_id AND y.invoice_id = i.id AND NOT y.is_simulated AND y.reverses_payment_id IS NULL), i.issued_at) AS at) x
   WHERE i.tenant_id = p_tenant AND i.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient))) AND i.state = 'issued' AND x.kept > 0
     AND (NOT p_done OR v.closed_at IS NOT NULL OR v.checked_in_at < date_trunc('day', clock_timestamp() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')
   ORDER BY 3, i.id LIMIT 1
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.patient_first_paid_visit(p_tenant uuid, p_patient uuid) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT min(greatest(x.at, v.checked_in_at)) FROM (
    SELECT public.invoice_visit(i) AS visit_id, y.received_at AS at FROM public.invoices i JOIN public.payments y ON y.tenant_id = i.tenant_id AND y.invoice_id = i.id AND NOT y.is_simulated AND y.reverses_payment_id IS NULL AND NOT public.payment_is_cancelled(y.tenant_id, y.id)
     WHERE i.tenant_id = p_tenant AND i.patient_id = ANY (public.patient_cluster(p_tenant, p_patient)) AND i.state = 'issued'
    UNION ALL -- the DP that paid the bill
    SELECT public.invoice_visit(i), i.issued_at FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
      JOIN public.booking_deposits d ON d.tenant_id = l.tenant_id AND d.applied_line_id = l.id AND d.state = 'applied'
     WHERE i.tenant_id = p_tenant AND i.patient_id = ANY (public.patient_cluster(p_tenant, p_patient)) AND i.state = 'issued') x
    JOIN public.visits v ON v.tenant_id = p_tenant AND v.id = x.visit_id
$$;
