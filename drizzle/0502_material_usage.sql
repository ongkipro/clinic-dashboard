-- 0502_material_usage: wgoods (GF-4). Pemakaian Bahan: what the treatments of a branch used against their recipe, thrown away and worth; read from the stock movements themselves. A question about the recipe, not a ranking of people.
-- Who reads: the readers of stock; the pharmacist without the values (as stock_cost_reader). Nurse and therapist do not read it.
CREATE FUNCTION public.material_usage_reader(p_branch uuid, OUT tenant_id uuid, OUT role text, OUT branch_id uuid, OUT money boolean)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
BEGIN
  tenant_id := a.tenant_id; role := a.role; money := a.role <> 'pharmacist';
  branch_id := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
  IF NOT public.stock_readable(tenant_id, branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
END
$$;--> statement-breakpoint
-- One row per item of a treatment that was done: used and thrown away are the movements of its requests, so their sum is the sum of the movements. Goods that went back to stock
-- never left it for good and are not in here. Bulk goods have no movement of their own: their estimate stands apart until the room count.
-- A "case" is a treatment of one visit (its plan item); its extra requests (Bahan Tambahan) count with it. Its standard is the recipe times the chosen quantity.
CREATE FUNCTION public.material_usage_rows(p_tenant uuid, p_branch uuid, p_from date, p_to date)
RETURNS TABLE(visit_id uuid, plan_item_id uuid, request_id uuid, catalog_version_id uuid, times numeric, item_id uuid, standard numeric, used numeric, wasted numeric, estimated numeric, value bigint, uncosted numeric, last_at timestamp with time zone)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH w AS (SELECT p_from::timestamp AT TIME ZONE b.timezone AS lo, (p_to + 1)::timestamp AT TIME ZONE b.timezone AS hi FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = p_branch),
  moves AS (
    SELECT coalesce(c.request_id, x.request_id, y.request_id) AS request_id, m.item_id, CASE WHEN m.kind = 'consume' THEN -m.quantity ELSE 0 END AS used, CASE WHEN m.kind = 'waste' THEN -m.quantity ELSE 0 END AS wasted, 0::numeric AS estimated,
           abs(coalesce(v.value, 0)) AS value, abs(coalesce(v.uncosted_qty, 0)) AS uncosted, m.created_at AS at
      FROM w, public.stock_movements m
      LEFT JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
      LEFT JOIN public.material_consumptions c ON m.source_kind = 'material_consumption' AND c.tenant_id = m.tenant_id AND c.id = m.source_id
      LEFT JOIN public.material_wastes x ON m.source_kind = 'material_waste' AND x.tenant_id = m.tenant_id AND x.id = m.source_id
      LEFT JOIN public.material_returns y ON m.source_kind = 'material_return' AND y.tenant_id = m.tenant_id AND y.id = m.source_id
     WHERE m.tenant_id = p_tenant AND m.branch_id = p_branch AND m.created_at >= w.lo AND m.created_at < w.hi
       AND (m.kind = 'consume' AND m.source_kind = 'material_consumption' OR m.kind = 'waste' AND m.source_kind IN ('material_waste','material_return'))
    UNION ALL
    SELECT l.request_id, l.item_id, 0, 0, l.quantity, 0, 0, c.consumed_at FROM w, public.material_consumption_lines l JOIN public.material_consumptions c ON c.tenant_id = l.tenant_id AND c.id = l.consumption_id
     WHERE l.tenant_id = p_tenant AND l.branch_id = p_branch AND l.estimated AND l.quantity > 0 AND c.consumed_at >= w.lo AND c.consumed_at < w.hi),
  req AS (
    SELECT r.id, r.visit_id, coalesce(r.plan_item_id, s.plan_item_id, (SELECT e.plan_item_id FROM public.treatment_executions e WHERE e.tenant_id = r.tenant_id AND e.material_request_id = r.id ORDER BY e.started_at LIMIT 1)) AS plan_item_id, s.catalog_version_id, s.quantity
      FROM public.material_requests r LEFT JOIN public.selection_items s ON s.tenant_id = r.tenant_id AND s.material_request_id = r.id
     WHERE r.tenant_id = p_tenant AND r.id IN (SELECT m.request_id FROM moves m)),
  one AS (
    SELECT req.visit_id, req.plan_item_id, CASE WHEN req.plan_item_id IS NULL THEN req.id END AS request_id, max(coalesce(req.catalog_version_id, p.catalog_version_id)::text)::uuid AS version,
           coalesce(max(req.quantity), max((SELECT max(s.quantity) FROM public.selection_items s WHERE s.tenant_id = p_tenant AND s.visit_id = req.visit_id AND s.plan_item_id = req.plan_item_id)), 1) AS times, array_agg(req.id) AS requests
      FROM req LEFT JOIN public.plan_items p ON p.tenant_id = p_tenant AND p.id = req.plan_item_id GROUP BY 1, 2, 3),
  used AS (
    SELECT o.visit_id, o.plan_item_id, o.request_id, o.version, o.times, m.item_id, sum(m.used) AS used, sum(m.wasted) AS wasted, sum(m.estimated) AS estimated, sum(m.value) AS value, sum(m.uncosted) AS uncosted, max(m.at) AS at
      FROM one o JOIN moves m ON m.request_id = ANY (o.requests) GROUP BY 1, 2, 3, 4, 5, 6),
  recipe AS (
    SELECT o.visit_id, o.plan_item_id, o.request_id, o.version, o.times, l.stock_item_id AS item_id, sum(l.quantity) AS standard, (SELECT max(u.at) FROM used u WHERE (u.visit_id, u.plan_item_id, u.request_id) IS NOT DISTINCT FROM (o.visit_id, o.plan_item_id, o.request_id)) AS at
      FROM one o CROSS JOIN LATERAL public.pharmacy_recipe_lines(p_tenant, o.version, o.times) l WHERE l.stock_item_id IS NOT NULL GROUP BY 1, 2, 3, 4, 5, 6)
  SELECT coalesce(u.visit_id, r.visit_id), coalesce(u.plan_item_id, r.plan_item_id), coalesce(u.request_id, r.request_id), coalesce(u.version, r.version), coalesce(u.times, r.times), coalesce(u.item_id, r.item_id),
         r.standard, coalesce(u.used, 0), coalesce(u.wasted, 0), coalesce(u.estimated, 0), coalesce(u.value, 0)::bigint, coalesce(u.uncosted, 0), coalesce(u.at, r.at)
    FROM used u FULL JOIN recipe r ON r.visit_id = u.visit_id AND r.item_id = u.item_id AND coalesce(r.plan_item_id, r.request_id) = coalesce(u.plan_item_id, u.request_id)
$$;--> statement-breakpoint
CREATE FUNCTION public.material_usage_report(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_usage_reader(p_branch);
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('money', a.money,
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('service_id', g.service_id, 'service', g.service, 'item_id', g.item_id, 'item', lb.name, 'unit', i.unit, 'bulk', i.material_class = 'bulk',
          'times', g.times, 'cases', g.cases, 'standard', g.standard, 'used', g.used, 'wasted', g.wasted, 'estimated', g.estimated, 'uncosted', g.uncosted > 0, 'value', CASE WHEN a.money THEN g.value END,
          -- the middle of what one treatment really took; proposed only from five treatments on, and only where the recipe is linked to this item
          'median', CASE WHEN g.cases >= 5 THEN round(g.median::numeric, 4) END, 'recipe', CASE WHEN g.cases >= 5 AND g.median > 0 THEN (
              SELECT jsonb_build_object('row', m.row_index, 'now', (cv.material_formula -> m.row_index ->> 'qty')::numeric, 'unit', cv.material_formula -> m.row_index ->> 'unit', 'proposed', round(g.median::numeric / m.quantity * (cv.material_formula -> m.row_index ->> 'qty')::numeric, 3))
                FROM public.catalog_versions cv JOIN public.pharmacy_recipe_items m ON m.tenant_id = cv.tenant_id AND m.catalog_version_id = cv.id AND m.stock_item_id = g.item_id AND m.quantity > 0
               WHERE cv.tenant_id = a.tenant_id AND cv.item_id = g.service_id AND cv.state = 'active' ORDER BY m.row_index LIMIT 1) END)
        ORDER BY g.service NULLS LAST, lb.name, g.item_id)
      FROM (SELECT cv.item_id AS service_id, max(cv.name) AS service, r.item_id, sum(r.times) AS times, count(*) AS cases, CASE WHEN bool_or(r.standard IS NOT NULL) THEN sum(coalesce(r.standard, 0)) END AS standard, sum(r.used) AS used, sum(r.wasted) AS wasted,
                   sum(r.estimated) AS estimated, sum(r.value) AS value, sum(r.uncosted) AS uncosted, percentile_cont(0.5) WITHIN GROUP (ORDER BY ((r.used + r.estimated) / r.times)::double precision) AS median
              FROM public.material_usage_rows(a.tenant_id, a.branch_id, p_from, p_to) r LEFT JOIN public.catalog_versions cv ON cv.tenant_id = a.tenant_id AND cv.id = r.catalog_version_id GROUP BY cv.item_id, r.item_id) g
      JOIN public.stock_items i ON i.tenant_id = a.tenant_id AND i.id = g.item_id CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb), '[]'::jsonb),
    'bare', coalesce((SELECT jsonb_agg(jsonb_build_object('service_id', x.item_id, 'service', x.name, 'times', x.n) ORDER BY x.n DESC, x.name) FROM (
        SELECT cv.item_id, max(cv.name) AS name, count(*) AS n FROM public.treatment_executions e JOIN public.plan_items p ON p.tenant_id = e.tenant_id AND p.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = p.tenant_id AND cv.id = p.catalog_version_id
          JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
         WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.state = 'finished' AND e.finished_at >= p_from::timestamp AT TIME ZONE b.timezone AND e.finished_at < (p_to + 1)::timestamp AT TIME ZONE b.timezone
           AND NOT EXISTS (SELECT 1 FROM public.catalog_versions n WHERE n.tenant_id = cv.tenant_id AND n.item_id = cv.item_id AND n.state = 'active' AND jsonb_array_length(n.material_formula) > 0) GROUP BY cv.item_id) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- The treatments behind one row: when, who did it, what it took. No patient.
CREATE FUNCTION public.material_usage_cases(p_branch uuid, p_from date, p_to date, p_service uuid, p_item uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_usage_reader(p_branch);
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  RETURN (SELECT jsonb_build_object('item', lb.name, 'unit', i.unit, 'service', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = a.tenant_id AND cv.item_id = p_service ORDER BY cv.version DESC LIMIT 1), 'money', a.money,
     'cases', coalesce((SELECT jsonb_agg(jsonb_build_object('at', r.last_at, 'performer', (SELECT string_agg(DISTINCT s.display_name, ', ') FROM public.treatment_executions e JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = e.performer_staff_id
                          WHERE e.tenant_id = a.tenant_id AND e.visit_id = r.visit_id AND e.plan_item_id = r.plan_item_id),
                        'times', r.times, 'standard', r.standard, 'used', r.used, 'wasted', r.wasted, 'estimated', r.estimated, 'value', CASE WHEN a.money THEN r.value END) ORDER BY r.last_at DESC, r.visit_id)
                      FROM public.material_usage_rows(a.tenant_id, a.branch_id, p_from, p_to) r LEFT JOIN public.catalog_versions cv ON cv.tenant_id = a.tenant_id AND cv.id = r.catalog_version_id
                     WHERE r.item_id = p_item AND cv.item_id IS NOT DISTINCT FROM p_service), '[]'::jsonb))
     FROM public.stock_items i CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb WHERE i.tenant_id = a.tenant_id AND i.id = p_item);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_usage_reader(uuid), public.material_usage_rows(uuid, uuid, date, date), public.material_usage_report(uuid, date, date), public.material_usage_cases(uuid, date, date, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.material_usage_report(uuid, date, date), public.material_usage_cases(uuid, date, date, uuid, uuid) TO clinic_app;
