-- 0244_purchasing_rules_repairs: b-stock-2
-- Review of 0234 (N09, P14). Expand-only: four new helpers; twelve functions replaced from their last bodies (0080 stock_costs_guard, 0083 supplier_get, 0221
-- dashboard_home, 0234 the others), each with its owner, grants and search path. Rows recorded before keep their result.
-- A plan that had not started when a newer one was set is replaced by it; what already held keeps its days.
CREATE FUNCTION public.purchasing_rule_live(s public.purchasing_rule_starts, p_at timestamptz) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT s.set_at <= p_at AND NOT EXISTS (SELECT 1 FROM public.purchasing_rule_starts n WHERE n.tenant_id = s.tenant_id AND n.branch_id = s.branch_id AND n.set_at <= p_at
     AND (n.set_at, n.id) > (s.set_at, s.id) AND s.starts_on > public.stock_local_date(n.tenant_id, n.branch_id, n.set_at))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.purchasing_rule_live(public.purchasing_rule_starts, timestamptz) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.purchasing_rules_on(p_tenant uuid, p_branch uuid, p_at timestamptz) RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT s.active FROM public.purchasing_rule_starts s WHERE s.tenant_id = p_tenant AND s.branch_id = p_branch AND public.purchasing_rule_live(s, p_at)
                      AND s.starts_on <= public.stock_local_date(p_tenant, p_branch, p_at) ORDER BY s.starts_on DESC, s.set_at DESC, s.id DESC LIMIT 1), false)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.receiving_facts(p_branch uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  -- what the forms of one branch need to know before they are sent
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
  v_now timestamptz := clock_timestamp();
  v_today date := public.stock_local_date(a.tenant_id, v_branch, v_now);
BEGIN
  RETURN jsonb_build_object('rules_on', public.purchasing_rules_on(a.tenant_id, v_branch, v_now), 'today', v_today, 'near_days', public.stock_expiry_days(a.tenant_id, v_branch, v_now),
    'next', (SELECT jsonb_build_object('starts_on', s.starts_on, 'active', s.active) FROM public.purchasing_rule_starts s WHERE s.tenant_id = a.tenant_id AND s.branch_id = v_branch AND s.starts_on > v_today AND public.purchasing_rule_live(s, v_now)
              ORDER BY s.set_at DESC, s.id DESC LIMIT 1),
    'can_start', a.role IN ('owner','pharmacist'), 'can_end', a.role = 'owner',
    'confirmer', a.role = 'pharmacist' AND public.receiving_confirmer(a.tenant_id, a.staff_id, v_branch, v_today),
    'sipa', a.role = 'pharmacist' AND public.pharmacist_sipa(a.tenant_id, a.staff_id, v_branch, v_today) IS NOT NULL,
    'medicine', coalesce((SELECT jsonb_agg(i.id) FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.active AND public.stock_item_medicine(i)), '[]'::jsonb),
    'cold', coalesce((SELECT jsonb_agg(i.id) FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.active AND i.storage = 'dingin'), '[]'::jsonb),
    'unlicensed', coalesce((SELECT jsonb_agg(s.id) FROM public.suppliers s WHERE s.tenant_id = a.tenant_id AND NOT public.supplier_licensed(s.tenant_id, s.id, v_today)), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.purchasing_rules_set(p_key text, p_branch uuid, p_starts date, p_active boolean) RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  -- from today or later; the pharmacist of the branch or the owner starts the rules, only the owner ends them
  a record := public.stock_actor(CASE WHEN p_active THEN ARRAY['owner','pharmacist'] ELSE ARRAY['owner'] END, 'configuration', p_branch);
  v_id uuid;
BEGIN
  IF a.branch_id IS NULL OR p_active IS NULL OR p_starts IS NULL OR NOT isfinite(p_starts) OR p_starts < public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp())
     OR p_starts > public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp()) + 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: starts_on' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id FOR NO KEY UPDATE; -- one plan at a time
  IF a.role <> 'owner' AND EXISTS (SELECT 1 FROM public.purchasing_rule_starts s WHERE s.tenant_id = a.tenant_id AND s.branch_id = a.branch_id AND s.active AND s.starts_on < p_starts
                                      AND s.starts_on > public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp()) AND public.purchasing_rule_live(s, clock_timestamp())) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: rules_planned' USING ERRCODE = '55000'; -- later than planned = not holding for a while: the owner's to decide
  END IF;
  INSERT INTO public.purchasing_rule_starts (tenant_id, branch_id, starts_on, active, command_key, set_by, set_as)
  VALUES (a.tenant_id, a.branch_id, p_starts, p_active, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'purchasing_rule_start', v_id, 'success', CASE WHEN p_active THEN 'purchasing_rules_started' ELSE 'purchasing_rules_ended' END);
  RETURN v_id;
END
$$;--> statement-breakpoint
-- "Pembelian Tunai" is closed to medicine only, also for a receipt that is prepared.
CREATE OR REPLACE FUNCTION public.goods_receipt_prepare_check(p_tenant uuid, p_branch uuid, p jsonb, p_po uuid) RETURNS void LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  -- what goods_receipt_record would refuse, told to the one who prepares instead of to the pharmacist later
  po public.purchase_orders;
  v_today date := public.stock_local_date(p_tenant, p_branch, clock_timestamp());
  x jsonb;
BEGIN
  IF p - 'supplier_id' - 'po_id' - 'depot_id' - 'delivery_note' - 'lines' <> '{}'::jsonb OR p ? 'po_id' AND p_po IS NULL
     OR p ? 'delivery_note' AND coalesce(p ->> 'delivery_note', '') !~ '^[A-Za-z0-9][A-Za-z0-9./ -]{0,39}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.tenant_id = p_tenant AND s.id::text = p ->> 'supplier_id' AND s.active) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: supplier not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_po IS NOT NULL THEN
    po := public.po_locked(p_tenant, p_branch, p_po);
    IF po.state NOT IN ('sent','partially_received') OR po.supplier_id::text <> p ->> 'supplier_id' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: purchase order %', po.state USING ERRCODE = '55000';
    END IF;
  END IF;
  FOR x IN SELECT l FROM jsonb_array_elements(p -> 'lines') l LOOP
    IF jsonb_typeof(x) <> 'object' OR x - 'item_id' - 'batch_no' - 'expiry' - 'quantity' - 'unit_cost' <> '{}'::jsonb OR coalesce(x ->> 'batch_no', '') !~ '^[A-Za-z0-9][A-Za-z0-9./-]{0,39}$'
       OR NOT (CASE WHEN coalesce(x ->> 'quantity', '') ~ '^[0-9]{1,10}([.][0-9]{1,4})?$' THEN (x ->> 'quantity')::numeric BETWEEN 0.0001 AND 1000000000 ELSE false END)
       OR (p_po IS NULL OR x ? 'unit_cost') AND NOT (CASE WHEN jsonb_typeof(x -> 'unit_cost') = 'number' AND x ->> 'unit_cost' ~ '^[0-9]{1,10}$' THEN (x ->> 'unit_cost')::bigint <= 1000000000 ELSE false END) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
    END IF;
    IF public.payables_date(x ->> 'expiry') IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: expiry_missing' USING ERRCODE = '22023';
    END IF;
    IF public.payables_date(x ->> 'expiry') <= v_today THEN
      RAISE EXCEPTION 'ERR_STOCK_UNFIT: expired' USING ERRCODE = 'P0422';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = p_tenant AND i.id::text = x ->> 'item_id' AND i.active) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
    END IF;
  END LOOP;
  IF public.supplier_cash(p_tenant, (p ->> 'supplier_id')::uuid)
     AND EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = p_tenant AND i.id::text IN (SELECT l ->> 'item_id' FROM jsonb_array_elements(p -> 'lines') l) AND public.stock_item_medicine(i)) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: cash_medicine' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = p_tenant AND i.id::text IN (SELECT l ->> 'item_id' FROM jsonb_array_elements(p -> 'lines') l) AND public.pharmacy_special(i.tenant_id, i.catalog_item_id)) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: special_item' USING ERRCODE = 'P0422';
  END IF;
  IF EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = p_tenant AND i.id::text IN (SELECT l ->> 'item_id' FROM jsonb_array_elements(p -> 'lines') l) AND public.stock_item_medicine(i))
     AND NOT public.supplier_licensed(p_tenant, (p ->> 'supplier_id')::uuid, v_today) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: supplier_unlicensed' USING ERRCODE = '42501';
  END IF;
  IF p_po IS NOT NULL AND EXISTS (SELECT 1 FROM (SELECT l ->> 'item_id' AS item, sum((l ->> 'quantity')::numeric) AS q FROM jsonb_array_elements(p -> 'lines') l GROUP BY 1) s
              WHERE NOT EXISTS (SELECT 1 FROM public.purchase_order_lines pl WHERE pl.tenant_id = p_tenant AND pl.po_id = p_po AND pl.active AND pl.item_id::text = s.item AND pl.received_qty + s.q <= pl.ordered_qty)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: more_than_ordered' USING ERRCODE = '22023';
  END IF;
END
$$;--> statement-breakpoint
-- An amount no ledger holds is a refusal with a reason, not a fault.
CREATE OR REPLACE FUNCTION public.goods_receipt_submit(p_key text, p_branch uuid, p jsonb) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  -- Terima Barang. p: goods_receipt_record's payload + check {checked, temperature, mismatch} + draft_id (the prepared receipt a pharmacist confirms).
  -- Purchasing with medicine, or with an order of their own, only prepares: the pharmacist's confirmation puts it into stock (STOCK-33).
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', p_branch);
  v_body jsonb := p - 'check' - 'draft_id';
  v_check jsonb := coalesce(p -> 'check', '{}'::jsonb);
  v_rules boolean;
  v_med boolean;
  v_cold boolean;
  v_temp numeric;
  v_po uuid;
  d public.goods_receipt_drafts;
  v_id uuid;
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'lines') NOT BETWEEN 1 AND 100
     OR jsonb_typeof(v_check) <> 'object' OR v_check - 'checked' - 'temperature' - 'mismatch' <> '{}'::jsonb
     OR v_check ? 'checked' AND jsonb_typeof(v_check -> 'checked') <> 'boolean'
     OR v_check ? 'temperature' AND coalesce(v_check ->> 'temperature', '') !~ '^-?[0-9]{1,2}([.][0-9])?$'
     OR v_check ? 'mismatch' AND length(btrim(coalesce(v_check ->> 'mismatch', ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
  END IF;
  v_temp := (v_check ->> 'temperature')::numeric;
  IF v_temp NOT BETWEEN -80 AND 60 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
  END IF;
  v_rules := public.purchasing_rules_on(a.tenant_id, a.branch_id, clock_timestamp());
  SELECT coalesce(bool_or(public.stock_item_medicine(i)), false), coalesce(bool_or(public.stock_item_medicine(i) AND i.storage = 'dingin'), false) INTO v_med, v_cold
    FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id::text IN (SELECT x ->> 'item_id' FROM jsonb_array_elements(p -> 'lines') x);
  v_po := CASE WHEN coalesce(p ->> 'po_id', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (p ->> 'po_id')::uuid END;
  IF v_rules AND a.role = 'purchasing' AND (v_med OR EXISTS (SELECT 1 FROM public.purchase_orders o WHERE o.tenant_id = a.tenant_id AND o.id = v_po AND o.created_by = a.staff_id)) THEN
    PERFORM public.goods_receipt_prepare_check(a.tenant_id, a.branch_id, v_body, v_po);
    BEGIN
      INSERT INTO public.goods_receipt_drafts (tenant_id, branch_id, supplier_id, po_id, receipt, checks, command_key, prepared_by)
      VALUES (a.tenant_id, a.branch_id, (p ->> 'supplier_id')::uuid, v_po, v_body, v_check, p_key, a.staff_id) RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      IF EXISTS (SELECT 1 FROM public.goods_receipt_drafts x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key) THEN
        RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a prepared receipt with this key exists' USING ERRCODE = '23505';
      END IF;
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: draft_waiting' USING ERRCODE = '55000';
    END;
    PERFORM public.audit_append('settings_change', 'goods_receipt_draft', v_id, 'success', 'goods_receipt_prepared');
    RETURN jsonb_build_object('draft_id', v_id);
  END IF;
  IF v_rules AND v_med THEN
    IF v_check -> 'checked' IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: goods_unchecked' USING ERRCODE = '22023';
    END IF;
    IF v_cold AND v_temp IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: arrival_temperature' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF p ? 'draft_id' THEN
    SELECT * INTO d FROM public.goods_receipt_drafts x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id::text = p ->> 'draft_id' FOR UPDATE;
    IF NOT FOUND OR a.role <> 'pharmacist' THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: prepared receipt not found' USING ERRCODE = 'P0002';
    END IF;
    IF d.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: draft_closed' USING ERRCODE = '55000';
    END IF;
    IF d.po_id IS DISTINCT FROM v_po OR d.supplier_id::text IS DISTINCT FROM p ->> 'supplier_id' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
    END IF;
    -- the pharmacist does not see prices: a line without one takes the price that was prepared for its item
    SELECT jsonb_set(v_body, '{lines}', jsonb_agg(CASE WHEN x ? 'unit_cost' OR c.cost IS NULL THEN x ELSE x || jsonb_build_object('unit_cost', c.cost) END)) INTO v_body
      FROM jsonb_array_elements(p -> 'lines') x
      LEFT JOIN LATERAL (SELECT y -> 'unit_cost' AS cost FROM jsonb_array_elements(d.receipt -> 'lines') y WHERE y ->> 'item_id' = x ->> 'item_id' AND y ? 'unit_cost' LIMIT 1) c ON true;
  END IF;
  IF (SELECT sum(CASE WHEN x ->> 'quantity' ~ '^[0-9]{1,10}([.][0-9]{1,4})?$' AND x ->> 'unit_cost' ~ '^[0-9]{1,10}$' THEN (x ->> 'quantity')::numeric * (x ->> 'unit_cost')::numeric END)
        FROM jsonb_array_elements(v_body -> 'lines') x) > 1000000000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt_amount' USING ERRCODE = '22023';
  END IF;
  v_id := public.goods_receipt_record(p_key, p_branch, v_body);
  IF v_check <> '{}'::jsonb THEN
    INSERT INTO public.goods_receipt_checks (tenant_id, branch_id, receipt_id, checked, temperature, mismatch, recorded_by)
    VALUES (a.tenant_id, a.branch_id, v_id, coalesce((v_check ->> 'checked')::boolean, false), v_temp, btrim(v_check ->> 'mismatch'), a.staff_id);
  END IF;
  IF d.id IS NOT NULL THEN
    UPDATE public.goods_receipt_drafts SET receipt_id = v_id, closed_by = a.staff_id, closed_at = clock_timestamp() WHERE tenant_id = d.tenant_id AND id = d.id;
  END IF;
  RETURN jsonb_build_object('receipt_id', v_id);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.supplier_receive(p_key text, p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', p_branch);
  v_supplier uuid;
  v_id uuid;
  v_batch uuid;
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_supplier := NULLIF(p ->> 'supplier_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: supplier' USING ERRCODE = '22023';
  END;
  -- STOCK-33: the check of medicine and its temperature is asked in Terima Barang
  IF a.role = 'pharmacist' AND public.purchasing_rules_on(a.tenant_id, a.branch_id, clock_timestamp())
     AND (SELECT public.stock_item_medicine(i) FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id::text = p ->> 'item_id') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: goods_unchecked' USING ERRCODE = '22023';
  END IF;
  v_id := public.supplier_receive_into(a.tenant_id, a.staff_id, a.role, a.branch_id, v_supplier, p, 'supplier_receipt', NULL, p_key);
  SELECT r.batch_id INTO v_batch FROM public.supplier_receipts r WHERE r.tenant_id = a.tenant_id AND r.id = v_id;
  PERFORM public.audit_append('settings_change', 'supplier_receipt', v_id, 'success', 'supplier_received');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.branch_id, 'StockReceived', 'stock_batch', v_batch, jsonb_build_object('batch_id', v_batch, 'reason', p ->> 'reason'));
  -- at or above SET-43 the owner looks at it before its invoice is paid; whatever its reason, goods of a supplier are owed (opening stock has no supplier)
  PERFORM public.receipt_review_open(a.tenant_id, a.branch_id, v_supplier, 'supplier_receipt', v_id, a.staff_id, NULL);
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.receipt_review_block(p_tenant uuid, p_source uuid) RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- why goods without an order may not be paid yet: the newest request, unless one of them was approved
  SELECT CASE v.state WHEN 'pending' THEN 'owner_review_pending' WHEN 'cancelled' THEN 'owner_review_cancelled' ELSE 'owner_review_refused' END
    FROM public.goods_receipt_reviews v WHERE v.tenant_id = p_tenant AND v.source_id = p_source
     AND NOT EXISTS (SELECT 1 FROM public.goods_receipt_reviews ok WHERE ok.tenant_id = v.tenant_id AND ok.source_id = v.source_id AND ok.state = 'approved')
   ORDER BY v.requested_at DESC, v.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.receipt_review_block(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payable_block(p_tenant uuid, p_invoice uuid) RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- why finance may not pay this invoice yet: a receipt on it needs the owner and no request of it was approved
  SELECT b.why FROM public.supplier_invoice_lines l JOIN public.supplier_receipts r ON r.tenant_id = l.tenant_id AND r.id = l.receipt_id
    CROSS JOIN LATERAL (SELECT public.receipt_review_block(r.tenant_id, r.source_id) AS why) b
   WHERE l.tenant_id = p_tenant AND l.invoice_id = p_invoice AND NOT l.reversed AND b.why IS NOT NULL
   ORDER BY b.why = 'owner_review_refused' DESC, b.why LIMIT 1
$$;--> statement-breakpoint
-- The advance payment is held up by the goods, not only by their invoice.
CREATE FUNCTION public.supplier_advance_block(p_tenant uuid, p_branch uuid, p_supplier uuid) RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- why this supplier gets no money in advance at this branch: goods the owner did not approve are on an open invoice, or here and not invoiced yet
  SELECT x.why FROM (
    SELECT public.payable_block(i.tenant_id, i.id) AS why FROM public.supplier_invoices i
     WHERE i.tenant_id = p_tenant AND i.branch_id = p_branch AND i.supplier_id = p_supplier AND i.state = 'open'
    UNION ALL
    SELECT public.receipt_review_block(r.tenant_id, r.source_id) FROM public.goods_receipt_reviews v
      JOIN public.supplier_receipts r ON r.tenant_id = v.tenant_id AND r.source_kind = v.source_kind AND r.source_id = v.source_id
     WHERE v.tenant_id = p_tenant AND v.branch_id = p_branch AND v.supplier_id = p_supplier AND NOT public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id)
       AND NOT EXISTS (SELECT 1 FROM public.supplier_invoice_lines l WHERE l.tenant_id = r.tenant_id AND l.receipt_id = r.id AND NOT l.reversed)
       AND public.supplier_batch_open(r.tenant_id, r.branch_id, r.supplier_id, r.batch_id) > 0) x
   WHERE x.why IS NOT NULL ORDER BY x.why = 'owner_review_refused' DESC, x.why LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_advance_block(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payables_allocate_many(pm public.supplier_payments, p_targets jsonb, p_key text) RETURNS bigint
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_t record;
  v_got bigint;
  v_total bigint := 0;
BEGIN
  IF p_targets IS NOT NULL THEN
    IF jsonb_typeof(p_targets) IS DISTINCT FROM 'array' OR jsonb_array_length(p_targets) NOT BETWEEN 1 AND 50
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_targets) x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR x - 'invoice_id' - 'amount' <> '{}'::jsonb
                    OR coalesce(x ->> 'invoice_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                    OR x ? 'amount' AND public.payables_money(x -> 'amount') IS NULL)
       OR (SELECT count(DISTINCT x ->> 'invoice_id') <> count(*) FROM jsonb_array_elements(p_targets) x) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: allocations' USING ERRCODE = '22023';
    END IF;
    PERFORM 1 FROM public.supplier_invoices i WHERE i.tenant_id = pm.tenant_id
       AND i.id IN (SELECT (x ->> 'invoice_id')::uuid FROM jsonb_array_elements(p_targets) x) ORDER BY i.id FOR UPDATE;
    FOR v_t IN SELECT (x ->> 'invoice_id')::uuid AS invoice_id, public.payables_money(x -> 'amount') AS amount
                 FROM jsonb_array_elements(p_targets) x ORDER BY (x ->> 'invoice_id') LOOP
      EXIT WHEN (SELECT x.amount - x.allocated_amount FROM public.supplier_payments x WHERE x.tenant_id = pm.tenant_id AND x.id = pm.id) = 0;
      v_got := public.payables_allocate(pm, v_t.invoice_id, v_t.amount, encode(sha256(convert_to(p_key || ':' || v_t.invoice_id::text, 'UTF8')), 'hex'));
      IF v_got = 0 THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: nothing_outstanding' USING ERRCODE = '55000';
      END IF;
      v_total := v_total + v_got;
    END LOOP;
  ELSE
    PERFORM 1 FROM public.supplier_invoices i WHERE i.tenant_id = pm.tenant_id AND i.branch_id = pm.branch_id AND i.supplier_id = pm.supplier_id
       AND i.state = 'open' ORDER BY i.id FOR UPDATE;
    FOR v_t IN SELECT i.id AS invoice_id FROM public.supplier_invoices i
                WHERE i.tenant_id = pm.tenant_id AND i.branch_id = pm.branch_id AND i.supplier_id = pm.supplier_id AND i.state = 'open'
                  AND public.payable_block(i.tenant_id, i.id) IS NULL -- 0234
                ORDER BY i.due_date, i.invoice_date, i.id LOOP
      EXIT WHEN (SELECT x.amount - x.allocated_amount FROM public.supplier_payments x WHERE x.tenant_id = pm.tenant_id AND x.id = pm.id) = 0;
      v_total := v_total + public.payables_allocate(pm, v_t.invoice_id, NULL, encode(sha256(convert_to(p_key || ':' || v_t.invoice_id::text, 'UTF8')), 'hex'));
    END LOOP;
  END IF;
  -- 0234: a new payment that covers less than its amount while goods of this supplier wait for the owner would pay them in advance
  IF pm.recorded_at >= transaction_timestamp() AND (SELECT x.amount > x.allocated_amount FROM public.supplier_payments x WHERE x.tenant_id = pm.tenant_id AND x.id = pm.id)
     AND public.supplier_advance_block(pm.tenant_id, pm.branch_id, pm.supplier_id) IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: %', public.supplier_advance_block(pm.tenant_id, pm.branch_id, pm.supplier_id) USING ERRCODE = '42501';
  END IF;
  RETURN v_total;
END
$$;--> statement-breakpoint
-- The last price is used for goods that come in without one: a wrong receipt does not leave its own behind. The guard of the cost row accepts
-- that one price, for the movement of a correction only.
CREATE FUNCTION public.stock_cost_before_receipt(p_movement uuid) RETURNS numeric LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- the unit cost of the item before the receipt that this correction takes back; null = it had none
  SELECT round(p.value_after::numeric / (p.quantity_after - p.uncosted_after), 4)
    FROM public.stock_movements c JOIN public.stock_movement_values p ON p.tenant_id = c.tenant_id AND p.branch_id = c.branch_id AND p.item_id = c.item_id
   WHERE c.id = p_movement AND c.source_kind = 'receipt_correction' AND p.quantity_after > p.uncosted_after
     AND p.seq < (SELECT min(m.seq) FROM public.stock_movements m WHERE m.tenant_id = c.tenant_id AND m.source_kind = 'supplier_receipt' AND m.source_id = c.source_id)
   ORDER BY p.seq DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_cost_before_receipt(uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_costs_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v public.stock_movement_values;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'stock costs are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF (NEW.quantity, NEW.value, NEW.uncosted_quantity) IS DISTINCT FROM (0::numeric, 0::bigint, 0::numeric) OR NEW.last_unit_cost IS NOT NULL OR NEW.last_seq IS NOT NULL THEN
      RAISE EXCEPTION 'a cost row opens at zero' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO v FROM public.stock_movement_values x WHERE x.tenant_id = NEW.tenant_id AND x.branch_id = NEW.branch_id AND x.item_id = NEW.item_id
   ORDER BY x.seq DESC LIMIT 1;
  IF NOT FOUND OR (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.item_id) IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.item_id)
     OR NEW.last_seq IS DISTINCT FROM v.seq OR OLD.last_seq IS NOT DISTINCT FROM v.seq
     OR (NEW.quantity, NEW.value, NEW.uncosted_quantity) IS DISTINCT FROM (v.quantity_after, v.value_after, v.uncosted_after)
     OR (OLD.quantity, OLD.value, OLD.uncosted_quantity) IS DISTINCT FROM (v.quantity_after - v.quantity, v.value_after - v.value, v.uncosted_after - v.uncosted_qty)
     OR NEW.quantity <> coalesce((SELECT sum(b.quantity) FROM public.stock_batches b WHERE b.tenant_id = NEW.tenant_id AND b.branch_id = NEW.branch_id AND b.item_id = NEW.item_id), 0)
     OR NEW.last_unit_cost IS DISTINCT FROM (CASE WHEN NEW.quantity > NEW.uncosted_quantity THEN round(NEW.value::numeric / (NEW.quantity - NEW.uncosted_quantity), 4)
          WHEN EXISTS (SELECT 1 FROM public.stock_movements m WHERE m.tenant_id = v.tenant_id AND m.id = v.movement_id AND m.source_kind = 'receipt_correction') THEN public.stock_cost_before_receipt(v.movement_id)
          ELSE OLD.last_unit_cost END) THEN
    RAISE EXCEPTION 'a cost row changes only by its newest movement value' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_movements_value() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.stock_costs;
  mo record;
  v_value bigint;
  v_unc numeric;
  v_unit numeric;
  v_costed numeric;
  v_costed_out numeric;
  v_qa numeric;
  v_va bigint;
  v_ua numeric;
BEGIN
  INSERT INTO public.stock_costs (tenant_id, branch_id, item_id) VALUES (NEW.tenant_id, NEW.branch_id, NEW.item_id)
    ON CONFLICT (tenant_id, branch_id, item_id) DO NOTHING;
  SELECT * INTO c FROM public.stock_costs x WHERE x.tenant_id = NEW.tenant_id AND x.branch_id = NEW.branch_id AND x.item_id = NEW.item_id FOR UPDATE;
  IF NEW.leg = 'in' THEN
    SELECT mv.value, mv.uncosted_qty, mv.unit_cost INTO mo
      FROM public.stock_movements m
      JOIN public.stock_batches bo ON bo.tenant_id = m.tenant_id AND bo.id = m.batch_id
      JOIN public.stock_batches bi ON bi.tenant_id = NEW.tenant_id AND bi.id = NEW.batch_id
      JOIN public.stock_movement_values mv ON mv.tenant_id = m.tenant_id AND mv.movement_id = m.id
     WHERE m.tenant_id = NEW.tenant_id AND m.source_kind = NEW.source_kind AND m.source_id = NEW.source_id AND m.leg = 'out'
       AND m.kind = CASE WHEN NEW.kind = 'transfer_in' THEN 'transfer_out' ELSE NEW.kind END AND m.quantity = -NEW.quantity
       AND bo.item_id = bi.item_id AND bo.batch_no = bi.batch_no AND bo.expiry = bi.expiry;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'an in leg follows its valued out leg' USING ERRCODE = '42501';
    END IF;
    v_value := -mo.value;
    v_unc := -mo.uncosted_qty;
    v_unit := mo.unit_cost;
  ELSIF NEW.source_kind = 'receipt_correction' THEN
    -- 0234: a reversed receipt leaves at the value it came in with, never more than what is left
    v_costed := c.quantity - c.uncosted_quantity;
    v_costed_out := least(-NEW.quantity, v_costed);
    v_value := -CASE WHEN v_costed_out = v_costed THEN c.value
                     ELSE least(c.value, coalesce((SELECT mv.value FROM public.stock_movements m JOIN public.stock_movement_values mv ON mv.tenant_id = m.tenant_id AND mv.movement_id = m.id
                                                    WHERE m.tenant_id = NEW.tenant_id AND m.source_kind = 'supplier_receipt' AND m.source_id = NEW.source_id AND m.batch_id = NEW.batch_id), 0)) END;
    v_unc := -(-NEW.quantity - v_costed_out);
    v_unit := CASE WHEN v_costed_out > 0 THEN round(-v_value::numeric / v_costed_out, 4) END;
  ELSIF NEW.quantity < 0 THEN
    v_costed := c.quantity - c.uncosted_quantity;
    v_costed_out := least(-NEW.quantity, v_costed);
    v_value := CASE WHEN v_costed_out = 0 THEN 0
                    WHEN v_costed_out = v_costed THEN -c.value
                    ELSE -round(c.value::numeric * v_costed_out / v_costed)::bigint END;
    v_unc := -(-NEW.quantity - v_costed_out);
    v_unit := CASE WHEN v_costed > 0 THEN round(c.value::numeric / v_costed, 4) END;
  ELSE
    v_unit := (SELECT rc.unit_cost FROM public.stock_receipt_costs rc
                WHERE NEW.kind = 'receive' AND rc.tenant_id = NEW.tenant_id AND rc.source_kind = NEW.source_kind AND rc.source_id = NEW.source_id AND rc.item_id = NEW.item_id);
    v_unit := coalesce(v_unit, c.last_unit_cost);
    v_value := CASE WHEN v_unit IS NULL THEN 0 ELSE round(NEW.quantity * v_unit)::bigint END;
    v_unc := CASE WHEN v_unit IS NULL THEN NEW.quantity ELSE 0 END;
  END IF;
  v_qa := c.quantity + NEW.quantity;
  v_va := c.value + v_value;
  v_ua := c.uncosted_quantity + v_unc;
  INSERT INTO public.stock_movement_values (tenant_id, branch_id, item_id, movement_id, seq, quantity, value, uncosted_qty, unit_cost,
                                            quantity_after, value_after, uncosted_after)
  VALUES (NEW.tenant_id, NEW.branch_id, NEW.item_id, NEW.id, NEW.seq, NEW.quantity, v_value, v_unc, v_unit, v_qa, v_va, v_ua);
  UPDATE public.stock_costs SET quantity = v_qa, value = v_va, uncosted_quantity = v_ua, last_seq = NEW.seq,
         last_unit_cost = CASE WHEN v_qa > v_ua THEN round(v_va::numeric / (v_qa - v_ua), 4)
                               WHEN NEW.source_kind = 'receipt_correction' THEN public.stock_cost_before_receipt(NEW.id)
                               ELSE last_unit_cost END
   WHERE tenant_id = c.tenant_id AND id = c.id;
  RETURN NULL;
END
$$;--> statement-breakpoint
-- Readers: a corrected receipt is marked or left out.
CREATE OR REPLACE FUNCTION public.supplier_get(p_supplier uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  s public.suppliers;
BEGIN
  SELECT * INTO s FROM public.suppliers x WHERE x.tenant_id = a.tenant_id AND x.id = p_supplier;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: supplier not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('id', s.id, 'name', s.name, 'npwp', s.npwp, 'contact_name', s.contact_name, 'phone', s.phone, 'email', s.email, 'address', s.address,
    'payment_terms_days', s.payment_terms_days, 'active', s.active,
    'receipts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'branch_id', r.branch_id, 'batch_id', r.batch_id, 'batch_no', b.batch_no, 'expiry', b.expiry,
                            'item', lb.name, 'unit', i.unit, 'quantity', r.quantity, 'delivery_note', r.delivery_note, 'received_at', r.received_at, 'reversed', public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id),
                            'unit_cost', CASE WHEN public.stock_cost_readable(r.tenant_id, r.branch_id) THEN r.unit_cost END) ORDER BY r.received_at DESC, r.id)
                            FROM public.supplier_receipts r JOIN public.stock_batches b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id
                            JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
                            CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
                           WHERE r.tenant_id = s.tenant_id AND r.supplier_id = s.id AND public.stock_readable(r.tenant_id, r.branch_id)), '[]'::jsonb),
    'returns', coalesce((SELECT jsonb_agg(public.supplier_return_json(r) ORDER BY r.returned_at DESC, r.id)
                           FROM public.supplier_returns r WHERE r.tenant_id = s.tenant_id AND r.supplier_id = s.id AND public.stock_readable(r.tenant_id, r.branch_id)), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dashboard_home(p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['facility_head','marketing','pharmacist','purchasing','auditor','owner'], p_branch);
  t uuid := a.tenant_id;
  bid uuid := a.branch_id;
  v_now timestamptz := clock_timestamp();
  v_today date := public.tax_local_date(a.tenant_id, clock_timestamp(), a.branch_id);
  v_month date := date_trunc('month', public.tax_local_date(a.tenant_id, clock_timestamp(), a.branch_id))::date;
  v_k13 jsonb;
  v_k14 jsonb;
BEGIN
  IF a.role = 'facility_head' THEN
    RETURN jsonb_build_object('home', 'klinis', 'branch_id', bid, 'today', v_today,
      'complaints_open', (SELECT count(*) FROM public.complaint_tasks c WHERE c.tenant_id = t AND c.branch_id = bid AND c.kind = 'klinis' AND c.state <> 'resolved'),
      'corrections_pending', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'requested_at', r.requested_at, 'requested_by', s.display_name) ORDER BY r.requested_at)
          FROM public.record_corrections r JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.requested_by
         WHERE r.tenant_id = t AND r.branch_id = bid AND r.state = 'pending'), '[]'::jsonb),
      -- verified STR/SIP of staff of this branch expiring within 60 days (the 0068 alert thresholds 60/30/7)
      'credentials_expiring', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'staff', s.display_name, 'kind', c.kind, 'expires_on', c.expires_on) ORDER BY c.expires_on, c.id)
          FROM public.staff_credentials c JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.staff_id
         WHERE c.tenant_id = t AND c.state = 'verified' AND c.expires_on IS NOT NULL AND c.expires_on <= v_today + 60
           -- r3 (review 3ba1bf52 F1; 0068 credential_readable): a branch permit (SIP/SIPP/SIPA) of THIS branch only; a branch-independent STR when
           -- its holder holds a clinical role at this branch
           AND (c.branch_id = bid
                OR c.branch_id IS NULL AND EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = c.tenant_id AND sb.staff_id = c.staff_id AND sb.branch_id = bid
                                                     AND sb.role IN ('doctor','nurse','therapist','pharmacist','facility_head')))), '[]'::jsonb),
      'satusehat_rejected', (SELECT count(*) FROM public.satusehat_links l WHERE l.tenant_id = t AND l.branch_id = bid AND l.status IN ('failed','exception')),
      'incidents_open', (SELECT count(*) FROM public.clinical_incidents i WHERE i.tenant_id = t AND i.branch_id = bid AND i.state <> 'closed'));
  ELSIF a.role = 'marketing' THEN
    -- r3 (review 3ba1bf52 F5; 19 :40, UX-60): source (K13) and response (K14) for the stated month-to-date window, read through
    -- dashboard_kpi itself (same actor, same branch view) so the home never diverges from the KPI
    v_k13 := public.dashboard_kpi('k13', v_month, v_today, bid, false);
    v_k14 := public.dashboard_kpi('k14', v_month, v_today, bid, false);
    RETURN jsonb_build_object('home', 'marketing', 'branch_id', bid, 'today', v_today, 'month_from', v_month,
      'window', jsonb_build_object('from', v_month, 'to', v_today),
      'k13', jsonb_build_object('lead', coalesce((v_k13 -> 'by_dim' ->> 'lead')::bigint, 0), 'booked', coalesce((v_k13 -> 'by_dim' ->> 'booked')::bigint, 0),
                                'arrived', coalesce((v_k13 -> 'by_dim' ->> 'arrived')::bigint, 0), 'paid', coalesce((v_k13 -> 'by_dim' ->> 'paid')::bigint, 0),
                                'by_source', v_k13 -> 'by_grp1'),
      'k14', v_k14 -> 'extra',
      'leads_by_stage', coalesce((SELECT jsonb_object_agg(x.stage, x.n) FROM (SELECT l.stage, count(*) n FROM public.leads l
          WHERE l.tenant_id = t AND (bid IS NULL OR l.branch_id = bid) GROUP BY l.stage) x), '{}'::jsonb),
      -- promo code performance this month: uses and discount value per code (K25 itself is T-116)
      'promo_this_month', coalesce((SELECT jsonb_agg(jsonb_build_object('code', x.code, 'uses', x.n, 'discount', x.d) ORDER BY x.code) FROM (
          SELECT c.code, count(*) n, sum(u.discount)::bigint d FROM public.promo_usages u JOIN public.promo_codes c ON c.tenant_id = u.tenant_id AND c.id = u.promo_id
           WHERE u.tenant_id = t AND u.state = 'consumed' AND (bid IS NULL OR u.branch_id = bid)
             AND public.tax_local_date(t, u.consumed_at, u.branch_id) >= v_month GROUP BY c.code) x), '[]'::jsonb),
      -- dormant: canonical patients whose last visit is older than the SET-22 dormant days but within 12 months (K21's population)
      'dormant_patients', (SELECT count(*) FROM (SELECT public.patient_canonical(t, v.patient_id) cp, max(v.checked_in_at) last_at
          FROM public.visits v WHERE v.tenant_id = t AND (bid IS NULL OR v.branch_id = bid) GROUP BY 1) x
         WHERE x.last_at < v_now - make_interval(days => coalesce((public.setting_value_at('SET-22', NULL, v_now) ->> 'tidak_datang')::integer, 90))
           AND x.last_at >= v_now - interval '12 months'),
      'surveys_this_month', (SELECT jsonb_build_object('count', count(*), 'average', round(avg(s.score), 2), 'low', count(*) FILTER (WHERE s.score <= 2))
          FROM public.surveys s WHERE s.tenant_id = t AND (bid IS NULL OR s.branch_id = bid) AND public.tax_local_date(t, s.recorded_at, s.branch_id) >= v_month));
  ELSIF a.role = 'pharmacist' THEN
    RETURN jsonb_build_object('home', 'apotek', 'branch_id', bid, 'today', v_today,
      'to_prepare', (SELECT count(*) FROM public.dispensings d WHERE d.tenant_id = t AND d.branch_id = bid AND d.state = 'queued'),
      'to_hand_over', (SELECT count(*) FROM public.dispensings d WHERE d.tenant_id = t AND d.branch_id = bid AND d.state = 'prepared'),
      -- 0212: material returns waiting for the pharmacist: the rows of material_return_list (0199)
      'returns_waiting', (SELECT count(*) FROM public.material_returns m WHERE m.tenant_id = t AND m.branch_id = bid AND m.state = 'pending'),
      'near_expiry', (SELECT count(*) FROM public.stock_batches b WHERE b.tenant_id = t AND b.branch_id = bid AND b.quantity > 0
                        AND public.stock_unfit_reason(b, v_now) IS NULL
                        AND b.expiry <= v_today + public.stock_expiry_days(t, bid, v_now)),
      -- opened vials still open: lapsed (use-by passed) and due within 24 hours
      'vials_lapsed', (SELECT count(*) FROM public.opened_vials v WHERE v.tenant_id = t AND v.branch_id = bid AND v.state = 'open' AND v.use_by <= v_now),
      'vials_due_24h', (SELECT count(*) FROM public.opened_vials v WHERE v.tenant_id = t AND v.branch_id = bid AND v.state = 'open'
                          AND v.use_by > v_now AND v.use_by <= v_now + interval '24 hours'),
      'po_received_today', (SELECT count(*) FROM public.goods_receipts g WHERE g.tenant_id = t AND g.branch_id = bid AND public.tax_local_date(t, g.received_at, g.branch_id) = v_today
          AND NOT public.goods_receipt_reversed(g.tenant_id, 'goods_receipt', g.id)),
      'batches_held', (SELECT jsonb_build_object('quarantined', count(*) FILTER (WHERE b.state IN ('quarantined','temperature_excursion')), 'recalled', count(*) FILTER (WHERE b.state = 'recalled'))
          FROM public.stock_batches b WHERE b.tenant_id = t AND b.branch_id = bid AND b.quantity > 0 AND b.state <> 'active'));
  ELSIF a.role = 'purchasing' THEN
    RETURN jsonb_build_object('home', 'pembelian', 'branch_id', bid, 'today', v_today,
      'below_min_by_branch', coalesce((SELECT jsonb_object_agg(x.branch_id, x.n) FROM (
          SELECT l.branch_id, count(*) n FROM public.stock_levels l
           WHERE l.tenant_id = t AND (bid IS NULL OR l.branch_id = bid) AND l.min_qty IS NOT NULL
             AND coalesce((SELECT sum(public.stock_fit_qty(b, v_now)) FROM public.stock_batches b
                            WHERE b.tenant_id = l.tenant_id AND b.branch_id = l.branch_id AND b.item_id = l.item_id), 0) < l.min_qty
           GROUP BY l.branch_id) x), '{}'::jsonb),
      'po_open', (SELECT count(*) FROM public.purchase_orders p WHERE p.tenant_id = t AND (bid IS NULL OR p.branch_id = bid) AND p.state IN ('sent','partially_received')),
      -- open supplier invoices due within 7 days (or overdue): count and outstanding
      'payables_due', (SELECT jsonb_build_object('count', count(*), 'outstanding', coalesce(sum(i.total - i.paid_amount - i.credited_amount), 0)::bigint)
          FROM public.supplier_invoices i WHERE i.tenant_id = t AND (bid IS NULL OR i.branch_id = bid) AND i.state = 'open'
           AND public.payables_date(i.due_date) <= v_today + 7));
  ELSE -- auditor, owner: Ringkasan Audit for this month (Panel 2: existing facts only, no score or table)
    RETURN jsonb_build_object('home', 'audit', 'branch_id', bid, 'today', v_today, 'month_from', v_month,
      'manual_discounts', (SELECT jsonb_build_object('count', count(*), 'discount', coalesce(sum(l.discount), 0)::bigint)
          FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state IN ('issued','void')
         WHERE l.tenant_id = t AND l.discount_kind = 'manual' AND (bid IS NULL OR l.branch_id = bid) AND public.tax_local_date(t, i.issued_at, i.branch_id) >= v_month),
      'voids', (SELECT jsonb_build_object('count', count(*)) FROM public.invoices i
         WHERE i.tenant_id = t AND i.state = 'void' AND (bid IS NULL OR i.branch_id = bid) AND public.tax_local_date(t, i.voided_at, i.branch_id) >= v_month),
      -- the latest count of each shift counted this month with a difference
      'cash_variance', (SELECT jsonb_build_object('count', count(*), 'absolute', coalesce(sum(abs(x.counted_cash - x.expected_cash)), 0)::bigint) FROM (
          SELECT DISTINCT ON (c.shift_id) c.* FROM public.cash_shift_counts c WHERE c.tenant_id = t AND (bid IS NULL OR c.branch_id = bid)
             AND public.tax_local_date(t, c.counted_at, c.branch_id) >= v_month ORDER BY c.shift_id, c.seq DESC) x WHERE x.counted_cash <> x.expected_cash),
      'stock_variance', (SELECT jsonb_build_object('counts', count(DISTINCT c.id), 'lines', count(*)) FROM public.stock_count_lines x
          JOIN public.stock_counts c ON c.tenant_id = x.tenant_id AND c.id = x.count_id
         WHERE x.tenant_id = t AND (bid IS NULL OR x.branch_id = bid) AND c.state IN ('pending_approval','applied') AND x.counted_qty IS NOT NULL
           AND x.counted_qty <> x.system_qty AND public.tax_local_date(t, coalesce(c.closed_at, c.submitted_at), c.branch_id) >= v_month),
      'write_offs', (SELECT jsonb_build_object('count', count(*), 'amount', coalesce(sum(w.amount), 0)::bigint) FROM public.write_offs w
         WHERE w.tenant_id = t AND (bid IS NULL OR w.branch_id = bid) AND public.tax_local_date(t, w.created_at, w.branch_id) >= v_month));
  END IF;
END
$$;
