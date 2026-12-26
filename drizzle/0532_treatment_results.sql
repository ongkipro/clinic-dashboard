-- PF-5 (PR-95, K7): the results of the treatments of a period, once, cut four ways. treatment_result_facts holds every amount with the treatment (execution) it
-- belongs to; report_treatment_results adds the same facts per treatment, performer, room or devices, so the four totals are equal by construction. An amount that no
-- treatment names stands in its own row (key null).
--   * performer: the one the signed record names now (treatment_performer_of). Commission stays with the treatment, the assistant's part included.
--   * devices: the lines that no later line corrects. A treatment with two devices is one row "A + B", so it is counted once.
--   * minutes: from Mulai to Selesai, at most four hours a treatment (a treatment somebody forgot to finish).
--   * report_products: handed products with their price before tax, discount and purchase cost. report_device_payback (owner, finance): what the treatments of a device with
--     a price have left since the first one; a treatment with two devices is shared equally.
--   * report_treatments keeps its answer and now reads the same facts.
-- Expand only: new readers, one function replaced from 0347. Rollback: restore that body, drop the new ones. Money figures: REVIEW_REQUIRED.
CREATE FUNCTION public.treatment_result_facts(p_tenant uuid, p_from date, p_to date, p_branch uuid)
RETURNS TABLE (execution_id uuid, item_id uuid, done integer, minutes integer, value bigint, material bigint, commission bigint, uncosted integer, estimated integer)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp SET jit = off AS $$
  WITH bt AS (SELECT b.id, b.timezone AS tz FROM public.branches b WHERE b.tenant_id = p_tenant AND (p_branch IS NULL OR b.id = p_branch)),
  w AS (SELECT (p_from - 1)::timestamp AT TIME ZONE 'UTC' AS lo, (p_to + 2)::timestamp AT TIME ZONE 'UTC' AS hi),
  f AS (
    SELECT e.id AS execution_id, NULL::uuid AS item_id, 1 AS done, round(least(greatest(extract(epoch FROM e.finished_at - e.started_at) / 60, 0), 240))::integer AS minutes, 0::bigint AS value, 0::bigint AS material, 0::bigint AS commission, 0 AS uncosted, 0 AS estimated
      FROM w, public.treatment_executions e JOIN bt ON bt.id = e.branch_id
     WHERE e.tenant_id = p_tenant AND e.state = 'finished' AND e.counted AND e.finished_at >= w.lo AND e.finished_at < w.hi AND (e.finished_at AT TIME ZONE bt.tz)::date BETWEEN p_from AND p_to
    UNION ALL
    -- a session taken back keeps the treatment it had been redeemed for
    SELECT CASE WHEN k.source_kind = 'treatment_execution' THEN k.source_id ELSE coalesce(s.reserved_execution_id, s.returned_execution_ids[cardinality(s.returned_execution_ids)]) END,
           s.service_item_id, 0, 0, k.amount, 0, 0, 0, 0
      FROM public.kpi_k2_facts(p_tenant, p_from, p_to) k JOIN bt ON bt.id = k.branch_id
      LEFT JOIN public.package_sessions s ON k.source_kind <> 'treatment_execution' AND s.tenant_id = p_tenant AND s.id = k.source_id WHERE k.dim IN ('treatment','session')
    UNION ALL
    SELECT x.id, r.item_id, 0, 0, 0, v.value, 0, (v.uncosted_qty <> 0)::integer, 0
      FROM w, public.stock_movements m JOIN bt ON bt.id = m.branch_id
      JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
      JOIN public.material_consumptions c ON c.tenant_id = m.tenant_id AND c.id = m.source_id
      CROSS JOIN LATERAL (SELECT q.id, q.visit_id, q.plan_item_id, cv.item_id FROM public.material_requests q LEFT JOIN public.plan_items t ON t.tenant_id = q.tenant_id AND t.id = q.plan_item_id
                            LEFT JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id WHERE q.tenant_id = c.tenant_id AND q.id = c.request_id) r
      LEFT JOIN LATERAL (SELECT e.id FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = r.visit_id AND e.plan_item_id = r.plan_item_id
                          ORDER BY (e.material_request_id = r.id) DESC NULLS LAST, e.started_at DESC LIMIT 1) x ON true
     WHERE m.tenant_id = p_tenant AND m.kind = 'consume' AND m.source_kind = 'material_consumption' AND m.created_at >= w.lo AND m.created_at < w.hi
       AND (m.created_at AT TIME ZONE bt.tz)::date BETWEEN p_from AND p_to
    UNION ALL
    SELECT x.id, r.item_id, 0, 0, 0, 0, 0, 0, 1
      FROM w, public.material_consumption_lines n JOIN public.material_consumptions c ON c.tenant_id = n.tenant_id AND c.id = n.consumption_id JOIN bt ON bt.id = c.branch_id
      CROSS JOIN LATERAL (SELECT q.id, q.visit_id, q.plan_item_id, cv.item_id FROM public.material_requests q LEFT JOIN public.plan_items t ON t.tenant_id = q.tenant_id AND t.id = q.plan_item_id
                            LEFT JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id WHERE q.tenant_id = c.tenant_id AND q.id = c.request_id) r
      LEFT JOIN LATERAL (SELECT e.id FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = r.visit_id AND e.plan_item_id = r.plan_item_id
                          ORDER BY (e.material_request_id = r.id) DESC NULLS LAST, e.started_at DESC LIMIT 1) x ON true
     WHERE n.tenant_id = p_tenant AND n.estimated AND c.consumed_at >= w.lo AND c.consumed_at < w.hi AND (c.consumed_at AT TIME ZONE bt.tz)::date BETWEEN p_from AND p_to
    UNION ALL
    SELECT CASE WHEN c.source_kind = 'treatment_execution' THEN c.source_id END, NULL, 0, 0, 0, 0, -y.amount, 0, 0
      FROM w CROSS JOIN LATERAL (
            SELECT e.contribution_id, e.branch_id, e.accrued_at AS at, e.amount FROM public.commission_entitlements e WHERE e.tenant_id = p_tenant AND e.accrued_at >= w.lo AND e.accrued_at < w.hi
            UNION ALL
            SELECT e.contribution_id, x.branch_id, x.adjusted_at, x.amount FROM public.commission_adjustments x JOIN public.commission_entitlements e ON e.tenant_id = x.tenant_id AND e.id = x.entitlement_id
             WHERE x.tenant_id = p_tenant AND x.adjusted_at >= w.lo AND x.adjusted_at < w.hi) y
      JOIN bt ON bt.id = y.branch_id JOIN public.commission_contributions c ON c.tenant_id = p_tenant AND c.id = y.contribution_id AND c.contribution_type IN ('performer','assistant')
     WHERE (y.at AT TIME ZONE bt.tz)::date BETWEEN p_from AND p_to)
  SELECT f.execution_id, coalesce(cv.item_id, f.item_id), f.done, f.minutes, f.value, f.material, f.commission, f.uncosted, f.estimated
    FROM f LEFT JOIN public.treatment_executions e ON e.tenant_id = p_tenant AND e.id = f.execution_id
    LEFT JOIN public.plan_items t ON t.tenant_id = p_tenant AND t.id = e.plan_item_id LEFT JOIN public.catalog_versions cv ON cv.tenant_id = p_tenant AND cv.id = t.catalog_version_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_result_facts(uuid, date, date, uuid) FROM PUBLIC;--> statement-breakpoint

-- report_treatments (from 0347): the same answer from the shared facts
CREATE OR REPLACE FUNCTION public.report_treatments(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','finance','auditor'], p_branch);
  t uuid := a.tenant_id;
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN (
    WITH f AS (SELECT * FROM public.treatment_result_facts(t, p_from, p_to, a.branch_id)),
    g AS (SELECT f.item_id, sum(f.done)::integer AS done, sum(f.value)::bigint AS value, sum(f.material)::bigint AS material, sum(f.commission)::bigint AS commission,
                 sum(f.uncosted)::integer AS uncosted, sum(f.estimated)::integer AS estimated FROM f GROUP BY f.item_id)
    SELECT jsonb_build_object('from', p_from, 'to', p_to, 'branch_id', a.branch_id, 'rows', coalesce(jsonb_agg(jsonb_build_object('item_id', g.item_id,
             'name', (SELECT v.name FROM public.catalog_versions v WHERE v.tenant_id = t AND v.item_id = g.item_id AND v.state IN ('active','superseded') ORDER BY v.version DESC LIMIT 1),
             'done', g.done, 'value', g.value, 'material', g.material, 'commission', g.commission, 'uncosted', g.uncosted, 'estimated', g.estimated)
             ORDER BY g.item_id IS NULL, g.value DESC, g.done DESC, g.item_id), '[]'::jsonb))
      FROM g WHERE g.done <> 0 OR g.value <> 0 OR g.material <> 0 OR g.commission <> 0 OR g.uncosted <> 0 OR g.estimated <> 0);
END
$$;--> statement-breakpoint

-- p_by: service, performer, room or device.
CREATE FUNCTION public.report_treatment_results(p_from date, p_to date, p_branch uuid, p_by text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','finance','auditor'], p_branch);
  t uuid := a.tenant_id;
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  IF coalesce(p_by, '') NOT IN ('service','performer','room','device') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: by' USING ERRCODE = '22023';
  END IF;
  RETURN (
    WITH f AS MATERIALIZED (SELECT * FROM public.treatment_result_facts(t, p_from, p_to, a.branch_id)),
    x AS (SELECT e.id, e.room_id, CASE WHEN p_by = 'performer' THEN public.treatment_performer_of(t, e.id) END AS performer
            FROM (SELECT DISTINCT f.execution_id FROM f) d JOIN public.treatment_executions e ON e.tenant_id = t AND e.id = d.execution_id),
    dv AS (SELECT u.execution_id, string_agg(u.device_id::text, ',' ORDER BY u.label, u.device_id) AS key, string_agg(u.label, ' + ' ORDER BY u.label, u.device_id) AS name
             FROM (SELECT DISTINCT l.execution_id, l.device_id, b.label FROM public.treatment_device_lines l JOIN x ON x.id = l.execution_id JOIN public.branch_devices b ON b.tenant_id = t AND b.id = l.device_id
                    WHERE p_by = 'device' AND l.tenant_id = t AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)) u GROUP BY 1),
    g AS (SELECT CASE p_by WHEN 'service' THEN f.item_id::text WHEN 'performer' THEN x.performer::text WHEN 'room' THEN x.room_id::text ELSE dv.key END AS key, min(dv.name) AS device,
                 sum(f.done)::integer AS done, sum(f.minutes)::integer AS minutes, sum(f.value)::bigint AS value, sum(f.material)::bigint AS material, sum(f.commission)::bigint AS commission,
                 sum(f.uncosted)::integer AS uncosted, sum(f.estimated)::integer AS estimated
            FROM f LEFT JOIN x ON x.id = f.execution_id LEFT JOIN dv ON dv.execution_id = f.execution_id GROUP BY 1)
    SELECT coalesce(jsonb_agg(jsonb_build_object('key', g.key, 'branch', CASE WHEN p_by = 'room' AND a.branch_id IS NULL THEN (SELECT b.name FROM public.rooms r JOIN public.branches b ON b.tenant_id = t AND b.id = r.branch_id WHERE r.tenant_id = t AND r.id = g.key::uuid) END,
             'name', CASE p_by WHEN 'service' THEN (SELECT v.name FROM public.catalog_versions v WHERE v.tenant_id = t AND v.item_id = g.key::uuid AND v.state IN ('active','superseded') ORDER BY v.version DESC LIMIT 1)
                               WHEN 'performer' THEN (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t AND s.id = g.key::uuid)
                               WHEN 'room' THEN (SELECT r.name FROM public.rooms r WHERE r.tenant_id = t AND r.id = g.key::uuid) ELSE g.device END,
             'done', g.done, 'minutes', g.minutes, 'value', g.value, 'material', g.material, 'commission', g.commission, 'uncosted', g.uncosted, 'estimated', g.estimated)
             ORDER BY g.key IS NULL, g.value DESC, g.done DESC, g.key), '[]'::jsonb)
      FROM g WHERE g.done <> 0 OR g.value <> 0 OR g.material <> 0 OR g.commission <> 0 OR g.uncosted <> 0 OR g.estimated <> 0);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.report_treatment_results(date, date, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.report_treatment_results(date, date, uuid, text) TO clinic_app;--> statement-breakpoint

-- Products handed over in the period (K2, the same day and value), the discount of their line in proportion, and what they cost when they left the stock.
CREATE FUNCTION public.report_products(p_from date, p_to date, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','finance','auditor'], p_branch);
  t uuid := a.tenant_id;
  v_lo timestamptz := (p_from - 1)::timestamp AT TIME ZONE 'UTC';
  v_hi timestamptz := (p_to + 2)::timestamp AT TIME ZONE 'UTC';
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN (
    WITH d AS MATERIALIZED (SELECT d.id, d.stock_item_id, d.quantity FROM public.dispensings d JOIN public.branches b ON b.tenant_id = t AND b.id = d.branch_id
             WHERE d.tenant_id = t AND d.state = 'handed' AND d.handed_at >= v_lo AND d.handed_at < v_hi AND (a.branch_id IS NULL OR d.branch_id = a.branch_id) AND (d.handed_at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to),
    f AS (
      SELECT d.stock_item_id, d.quantity, 0::bigint AS value, 0::bigint AS discount, 0::bigint AS cost, 0 AS uncosted FROM d
      UNION ALL
      SELECT d.stock_item_id, 0, -p.amount, floor(l.discount::numeric * least(d.quantity, l.quantity) / l.quantity)::bigint, 0, 0
        FROM public.subledger_performance(t, v_lo, v_hi) p JOIN d ON d.id = p.source_id AND p.source_kind = 'dispensing' JOIN public.invoice_lines l ON l.tenant_id = t AND l.id = p.line_id
      UNION ALL
      SELECT d.stock_item_id, 0, 0, 0, -v.value, (v.uncosted_qty <> 0)::integer
        FROM d JOIN public.stock_movements m ON m.tenant_id = t AND m.kind = 'dispense' AND m.source_kind = 'dispensing' AND m.source_id = d.id JOIN public.stock_movement_values v ON v.tenant_id = t AND v.movement_id = m.id),
    g AS (SELECT i.catalog_item_id AS item_id, min(i.unit) AS unit, sum(f.quantity) AS sold, sum(f.value)::bigint AS value, sum(f.discount)::bigint AS discount, sum(f.cost)::bigint AS cost, sum(f.uncosted)::integer AS uncosted
            FROM f JOIN public.stock_items i ON i.tenant_id = t AND i.id = f.stock_item_id GROUP BY 1)
    SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', g.item_id, 'unit', g.unit, 'sold', g.sold, 'value', g.value, 'discount', g.discount, 'cost', g.cost, 'uncosted', g.uncosted,
             'name', (SELECT v.name FROM public.catalog_versions v WHERE v.tenant_id = t AND v.item_id = g.item_id AND v.state IN ('active','superseded') ORDER BY v.version DESC LIMIT 1)) ORDER BY g.value DESC, g.item_id), '[]'::jsonb)
      FROM g);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.report_products(date, date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.report_products(date, date, uuid) TO clinic_app;--> statement-breakpoint

-- Balik modal: every device in use with a purchase price, and what its treatments have left (value less material less commission) since its first recorded treatment.
CREATE FUNCTION public.report_device_payback(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','finance'], p_branch);
  t uuid := a.tenant_id;
  v_from date;
BEGIN
  SELECT min((l.recorded_at AT TIME ZONE 'UTC')::date) - 1 INTO v_from FROM public.treatment_device_lines l JOIN public.device_prices p ON p.tenant_id = l.tenant_id AND p.device_id = l.device_id WHERE l.tenant_id = t;
  RETURN (
    WITH pr AS (SELECT d.id, d.label, b.name AS branch, c.bought_on, p.price FROM public.branch_devices d JOIN public.branches b ON b.tenant_id = t AND b.id = d.branch_id LEFT JOIN public.device_cards c ON c.tenant_id = t AND c.device_id = d.id
             CROSS JOIN LATERAL (SELECT x.price FROM public.device_prices x WHERE x.tenant_id = t AND x.device_id = d.id ORDER BY x.set_at DESC, x.id DESC LIMIT 1) p
            WHERE d.tenant_id = t AND d.is_active AND p.price IS NOT NULL AND (a.branch_id IS NULL OR d.branch_id = a.branch_id)),
    ln AS (SELECT DISTINCT l.execution_id, l.device_id FROM public.treatment_device_lines l WHERE l.tenant_id = t AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)),
    sh AS (SELECT ln.execution_id, ln.device_id, count(*) OVER (PARTITION BY ln.execution_id) AS n, row_number() OVER (PARTITION BY ln.execution_id ORDER BY ln.device_id) AS i FROM ln),
    e AS (SELECT f.execution_id, sum(f.done)::integer AS done, sum(f.value + f.material + f.commission)::bigint AS rest, sum(f.uncosted)::integer AS uncosted
            FROM public.treatment_result_facts(t, v_from, (clock_timestamp() AT TIME ZONE 'UTC')::date + 1, NULL) f WHERE v_from IS NOT NULL AND f.execution_id IS NOT NULL GROUP BY 1),
    r AS (SELECT sh.device_id, sum(e.done)::integer AS done, sum(div(e.rest, sh.n) + CASE WHEN sh.i = 1 THEN e.rest - div(e.rest, sh.n) * sh.n ELSE 0 END)::bigint AS rest, sum(e.uncosted)::integer AS uncosted FROM sh JOIN e ON e.execution_id = sh.execution_id GROUP BY 1)
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', pr.id, 'label', pr.label, 'branch', pr.branch, 'bought_on', pr.bought_on, 'price', pr.price, 'done', coalesce(r.done, 0), 'rest', coalesce(r.rest, 0), 'uncosted', coalesce(r.uncosted, 0))
             ORDER BY pr.branch, lower(pr.label), pr.id), '[]'::jsonb) FROM pr LEFT JOIN r ON r.device_id = pr.id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.report_device_payback(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.report_device_payback(uuid) TO clinic_app;
