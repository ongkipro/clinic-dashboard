-- 0503_stock_run_out: wgoods (GF-5). Akan Habis: how fast an item of a branch goes, how long what is there lasts, what the next 14 days of appointments need, and a proposed minimum and target. A proposal is only that: a person accepts it.
ALTER TABLE public.suppliers ADD COLUMN delivery_weeks integer;--> statement-breakpoint
ALTER TABLE public.suppliers ADD COLUMN return_days integer;--> statement-breakpoint
ALTER TABLE public.suppliers ADD CONSTRAINT suppliers_supply_check CHECK ((delivery_weeks IS NULL OR delivery_weeks BETWEEN 1 AND 26) AND (return_days IS NULL OR return_days BETWEEN 1 AND 730));--> statement-breakpoint
COMMENT ON COLUMN public.suppliers.delivery_weeks IS 'weeks from the order to the goods; NULL: not known (the proposal counts one week and says so)';--> statement-breakpoint
COMMENT ON COLUMN public.suppliers.return_days IS 'the supplier takes goods back until this many days before their expiry; NULL: no such agreement known (GF-8)';--> statement-breakpoint
-- Beside supplier_save, which replaces every field it knows: an older page that saves the contact never clears these two.
CREATE FUNCTION public.supplier_supply_set(p_supplier uuid, p_delivery_weeks integer, p_return_days integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['purchasing','admin_pusat','owner'], 'configuration', NULL);
BEGIN
  BEGIN
    UPDATE public.suppliers SET delivery_weeks = p_delivery_weeks, return_days = p_return_days, updated_by = a.staff_id, updated_at = clock_timestamp() WHERE tenant_id = a.tenant_id AND id = p_supplier;
  EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: supplier' USING ERRCODE = '22023';
  END;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: supplier not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('settings_change', 'supplier', p_supplier, 'success', 'supplier_updated');
END
$$;--> statement-breakpoint
-- Use of the last 90 days: handed to patients (less what came back with a refund), used in treatments (bulk goods by their estimate), taken for the clinic. Not thrown away, not moved to
-- another branch, not a count. An item that came later than 90 days ago is counted from its first movement at the branch; under 28 days nothing is proposed.
CREATE FUNCTION public.stock_use_rates(p_tenant uuid, p_branch uuid, p_at timestamp with time zone) RETURNS TABLE(item_id uuid, used numeric, days integer, weekly numeric)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH u AS (
    SELECT m.item_id, sum(-m.quantity) AS q FROM public.stock_movements m
     WHERE m.tenant_id = p_tenant AND m.branch_id = p_branch AND m.created_at > p_at - interval '90 days' AND m.created_at <= p_at
       AND (m.kind IN ('dispense','consume') OR m.kind = 'return' AND m.source_kind = 'refund'
            OR m.kind = 'waste' AND EXISTS (SELECT 1 FROM public.stock_outs o WHERE o.tenant_id = m.tenant_id AND o.id = m.source_id AND o.reason = 'clinic_use')) GROUP BY m.item_id
    UNION ALL
    SELECT l.item_id, sum(l.quantity) FROM public.material_consumption_lines l JOIN public.material_consumptions c ON c.tenant_id = l.tenant_id AND c.id = l.consumption_id
     WHERE l.tenant_id = p_tenant AND l.branch_id = p_branch AND l.estimated AND c.consumed_at > p_at - interval '90 days' AND c.consumed_at <= p_at GROUP BY l.item_id),
  t AS (SELECT u.item_id, sum(u.q) AS q FROM u GROUP BY u.item_id HAVING sum(u.q) > 0)
  SELECT t.item_id, t.q, f.days, round(t.q * 7 / f.days, 4)
    FROM t CROSS JOIN LATERAL (SELECT greatest(1, least(90, ceil(extract(epoch FROM p_at - min(m.created_at)) / 86400)))::integer AS days FROM public.stock_movements m
                                WHERE m.tenant_id = p_tenant AND m.branch_id = p_branch AND m.item_id = t.item_id) f
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_run_out(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
  v_now timestamptz := clock_timestamp();
BEGIN
  IF NOT public.stock_readable(a.tenant_id, v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN (WITH rates AS MATERIALIZED (SELECT * FROM public.stock_use_rates(a.tenant_id, v_branch, v_now)),
    -- the next 14 days, soonest first: what each appointment takes by the recipe of its service, and what was asked before it
    need AS MATERIALIZED (
      SELECT p.id, p.starts_at, cv.name AS service, l.item_id, l.q, sum(l.q) OVER (PARTITION BY l.item_id ORDER BY p.starts_at, p.id) AS upto
        FROM public.appointments p JOIN public.catalog_versions cv ON cv.tenant_id = p.tenant_id AND cv.id = p.catalog_version_id
        CROSS JOIN LATERAL (SELECT x.stock_item_id AS item_id, sum(x.quantity) AS q FROM public.pharmacy_recipe_lines(p.tenant_id, coalesce((SELECT n.id FROM public.catalog_versions n WHERE n.tenant_id = cv.tenant_id AND n.item_id = cv.item_id AND n.state = 'active'), cv.id), 1) x
                             WHERE x.stock_item_id IS NOT NULL GROUP BY x.stock_item_id) l
       WHERE p.tenant_id = a.tenant_id AND p.branch_id = v_branch AND p.state IN ('booked','confirmed') AND p.starts_at > v_now AND p.starts_at <= v_now + interval '14 days'),
    rows AS MATERIALIZED (
      SELECT i.id, lb.name, i.unit, public.stock_free(a.tenant_id, v_branch, i.id) AS free, r.weekly, coalesce(r.days, 0) AS days, (SELECT max(n.upto) FROM need n WHERE n.item_id = i.id) AS need,
             lv.min_qty, lv.target_qty, s.name AS supplier, s.delivery_weeks,
             CASE WHEN r.days >= 28 THEN ceil(r.weekly * (coalesce(s.delivery_weeks, 1) + 1)) END AS min_new, CASE WHEN r.days >= 28 THEN ceil(r.weekly * (coalesce(s.delivery_weeks, 1) + 5)) END AS target_new
        FROM public.stock_items i CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
        LEFT JOIN rates r ON r.item_id = i.id
        LEFT JOIN public.stock_levels lv ON lv.tenant_id = i.tenant_id AND lv.branch_id = v_branch AND lv.item_id = i.id
        LEFT JOIN LATERAL (SELECT u.name, u.delivery_weeks FROM public.supplier_receipts c JOIN public.stock_batches b ON b.tenant_id = c.tenant_id AND b.id = c.batch_id JOIN public.suppliers u ON u.tenant_id = c.tenant_id AND u.id = c.supplier_id
                            WHERE c.tenant_id = i.tenant_id AND b.item_id = i.id AND NOT public.goods_receipt_reversed(c.tenant_id, c.source_kind, c.source_id) ORDER BY c.received_at DESC, c.id DESC LIMIT 1) s ON true
       WHERE i.tenant_id = a.tenant_id AND i.active AND (r.item_id IS NOT NULL OR EXISTS (SELECT 1 FROM need n WHERE n.item_id = i.id)))
    SELECT jsonb_build_object('role', a.role, 'branch_id', v_branch, 'may_set', a.role IN ('pharmacist','purchasing'),
      'items', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', x.id, 'name', x.name, 'unit', x.unit, 'free', x.free, 'weekly', x.weekly, 'days', x.days, 'lasts', CASE WHEN x.weekly > 0 THEN floor(x.free * 7 / x.weekly) END, 'need', x.need,
                                  'min', x.min_qty, 'target', x.target_qty, 'supplier', x.supplier, 'delivery_weeks', x.delivery_weeks, 'min_new', x.min_new, 'target_new', x.target_new)
                                  ORDER BY (x.need > x.free) DESC NULLS LAST, CASE WHEN x.weekly > 0 THEN x.free / x.weekly END NULLS LAST, x.name, x.id) FROM rows x), '[]'::jsonb),
      'appointments', coalesce((SELECT jsonb_agg(z.o ORDER BY z.starts_at, z.id) FROM (
          SELECT n.id, n.starts_at, jsonb_build_object('starts_at', n.starts_at, 'service', n.service, 'lacks', jsonb_agg(jsonb_build_object('item_id', x.id, 'name', x.name, 'unit', x.unit, 'quantity', least(n.q, n.upto - x.free)) ORDER BY x.name)) AS o
            FROM need n JOIN rows x ON x.id = n.item_id WHERE n.upto > x.free GROUP BY n.id, n.starts_at, n.service) z), '[]'::jsonb)));
END
$$;--> statement-breakpoint
-- Several limits at once: all or none, each through stock_level_set with its roles, limits and audit.
CREATE FUNCTION public.stock_levels_set(p_branch uuid, p_lines jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l record;
  n integer := 0;
BEGIN
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
  END IF;
  FOR l IN SELECT * FROM jsonb_to_recordset(p_lines) AS x(item_id uuid, min_qty numeric, target_qty numeric) ORDER BY 1 LOOP
    PERFORM public.stock_level_set(p_branch, l.item_id, l.min_qty, l.target_qty);
    n := n + 1;
  END LOOP;
  RETURN n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_supply_set(uuid, integer, integer), public.stock_use_rates(uuid, uuid, timestamptz), public.stock_run_out(uuid), public.stock_levels_set(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.supplier_supply_set(uuid, integer, integer), public.stock_run_out(uuid), public.stock_levels_set(uuid, jsonb) TO clinic_app;
