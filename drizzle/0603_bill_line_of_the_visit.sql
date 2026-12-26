-- 0603_bill_line_of_the_visit: phangcheck
-- The line a treatment is billed on: the lines of its own visit first, then the question about each. The planner that knew nothing of the tables (a database restored from a dump) went over
-- every bill line of the clinic instead, three times per finished treatment and per collected debt, under the lock of the clinic: 1.5 s with 91,000 lines. Same answer; body of 0600.
CREATE OR REPLACE FUNCTION public.commission_execution_line(p_tenant uuid, p_execution uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT l.id FROM public.treatment_executions e
   -- OFFSET 0: the bills of this visit, then the lines of each of them, then the question about each line
   CROSS JOIN LATERAL (SELECT x.id, x.issued_at FROM public.invoices x WHERE x.tenant_id = e.tenant_id AND x.visit_id = e.visit_id AND x.state = 'issued' AND NOT x.consultation OFFSET 0) i
   CROSS JOIN LATERAL (SELECT x.id, x.plan_item_id, x.item_id, x.substitution_id FROM public.invoice_lines x WHERE x.tenant_id = e.tenant_id AND x.invoice_id = i.id OFFSET 0) l
   WHERE e.tenant_id = p_tenant AND e.id = p_execution AND l.substitution_id IS NULL
     AND (l.plan_item_id = coalesce(e.unit_item_id, e.plan_item_id) OR l.plan_item_id IS NULL AND e.unit_item_id IS NULL AND l.item_id = coalesce(e.unit_service_id, public.package_plan_service(e.tenant_id, e.plan_item_id))
                                             AND NOT public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id))
   ORDER BY (l.plan_item_id IS NOT NULL) DESC, i.issued_at, l.id LIMIT 1
$$;--> statement-breakpoint
-- The number after 9999 of one branch in one month was cut to four digits (10000 became 1000), a number that exists: from then on no payment or bill went through until the next month.
CREATE OR REPLACE FUNCTION public.kasir_next_number(p_tenant uuid, p_branch uuid, p_prefix text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_stem text;
  v_n integer;
BEGIN
  SELECT p_prefix || '-' || b.code || '-' || to_char(public.tax_local_date(p_tenant, clock_timestamp(), p_branch), 'YYYYMM') || '-'
    INTO v_stem FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = p_branch;
  IF p_prefix = 'INV' THEN
    SELECT coalesce(max(substr(i.number, length(v_stem) + 1)::integer), 0) + 1 INTO v_n
      FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.branch_id = p_branch AND i.number LIKE v_stem || '%';
  ELSE
    SELECT coalesce(max(substr(r.number, length(v_stem) + 1)::integer), 0) + 1 INTO v_n
      FROM public.receipts r WHERE r.tenant_id = p_tenant AND r.branch_id = p_branch AND r.number LIKE v_stem || '%';
  END IF;
  RETURN v_stem || lpad(v_n::text, greatest(4, length(v_n::text)), '0');
END
$function$;
