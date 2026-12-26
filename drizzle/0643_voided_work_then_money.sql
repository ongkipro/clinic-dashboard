-- 0643_voided_work_then_money: Rekonsiliasi (recon_report, through kpi_k2_facts) could stand still for 30 to 90 s in a small clinic. performance_voided, from 0641: the same
-- rows, the money asked last. Its filter on the money named no voided bill, so the planner was free to apply it before the bill joined: 128 treatments with 107 bill
-- lines were 13,696 calls of line_group_state. That took statistics of a moment when the tables were nearly empty (autovacuum in a clinic just opened). No index and no
-- setting helps: the order is written down now.
CREATE OR REPLACE FUNCTION public.performance_voided(p_tenant uuid, p_from timestamp with time zone, p_to timestamp with time zone)
RETURNS TABLE (branch_id uuid, day date, amount bigint, source_kind text, source_id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp SET jit = off AS $$
  WITH v AS MATERIALIZED (
    SELECT x.id, x.visit_id, x.voided_at, public.tax_local_date(p_tenant, x.voided_at, x.branch_id) AS day
      FROM public.branches b CROSS JOIN LATERAL (SELECT i.* FROM public.invoices i WHERE i.tenant_id = b.tenant_id AND i.branch_id = b.id AND i.state = 'void' OFFSET 0) x
     WHERE b.tenant_id = p_tenant AND x.voided_at >= p_from AND x.visit_id IS NOT NULL AND x.issued_at IS NOT NULL AND NOT x.consultation),
  -- first the work of the voided bills, then the money of each: asked inside the joins, line_group_state could be asked for every treatment with every bill line
  g AS MATERIALIZED (
    SELECT e.branch_id, public.tax_local_date(p_tenant, e.finished_at, e.branch_id) AS day, v.day AS void_day, 'treatment_execution' AS source_kind, e.id AS source_id,
           l.id AS line_id, coalesce(e.units, t.qty)::numeric AS qty, e.finished_at AS at
      FROM v JOIN public.treatment_executions e ON e.tenant_id = p_tenant AND coalesce(e.bill_visit_id, e.visit_id) = v.visit_id AND e.state = 'finished' AND e.counted
                                                AND e.finished_at <= v.voided_at AND e.finished_at <= p_to AND NOT public.package_execution_covered(p_tenant, e.id)
      JOIN public.plan_items t ON t.tenant_id = p_tenant AND t.id = e.plan_item_id
      JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = public.treatment_sale_line(e, v.voided_at) AND l.invoice_id = v.id
    UNION ALL
    SELECT d.branch_id, public.tax_local_date(p_tenant, d.handed_at, d.branch_id), v.day, 'dispensing', d.id,
           l.id, CASE WHEN l.dispensing_id = d.id THEN ceil(d.quantity) ELSE least(d.quantity, l.quantity) END, d.handed_at
      FROM v JOIN public.dispensings d ON d.tenant_id = p_tenant AND d.visit_id = v.visit_id AND d.state = 'handed' AND d.handed_at <= v.voided_at AND d.handed_at <= p_to
      JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = public.dispensing_sale_line(d, v.voided_at) AND l.invoice_id = v.id)
  SELECT n.branch_id, x.day, x.sign * n.net, n.source_kind, n.source_id
    FROM (SELECT g.*, (SELECT s.net FROM public.line_group_state(p_tenant, g.line_id, g.source_id, g.qty, g.at) s) AS net FROM g WHERE g.day <> g.void_day OFFSET 0) n
   CROSS JOIN LATERAL (VALUES (n.day, 1), (n.void_day, -1)) x(day, sign) WHERE n.net <> 0
$$;
