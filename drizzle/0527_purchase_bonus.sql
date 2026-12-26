-- 0527_purchase_bonus: wgoods (GW-4). Two things a supplier does every week that the clinic could not write down as they are.
--   * Bonus: goods that come free with an order (10 + 1). A line of a receipt with a PO says so: own batch and expiry, Rp0, not counted as ordered or received
--     against the order, never on an invoice. The item need not be on the PO. A bonus medicine that is not on the signed order waits in quarantine as any other.
--   * A discount per order line, in percent or in rupiah per unit: unit_price stays the net price (all reports, the ledger and the signature keep reading it),
--     list_price and the discount say how it came about. No discount over a whole invoice.
-- Expand only: four nullable or defaulted columns; functions replaced from their newest bodies with the same signature and grants. Money, migration: REVIEW_REQUIRED.
-- Rollback: restore the bodies; the columns stay unread.
ALTER TABLE public.supplier_receipts ADD COLUMN bonus boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE public.supplier_receipts ADD CONSTRAINT supplier_receipts_bonus CHECK (NOT bonus OR unit_cost = 0 AND source_kind = 'goods_receipt');--> statement-breakpoint
GRANT SELECT (bonus) ON public.supplier_receipts TO clinic_app;--> statement-breakpoint
ALTER TABLE public.purchase_order_lines ADD COLUMN list_price bigint, ADD COLUMN discount_pct numeric, ADD COLUMN discount_rp bigint;--> statement-breakpoint
ALTER TABLE public.purchase_order_lines ADD CONSTRAINT purchase_order_lines_discount CHECK (
  list_price IS NULL AND discount_pct IS NULL AND discount_rp IS NULL
  OR list_price IS NOT NULL AND list_price BETWEEN 1 AND 1000000000 AND (discount_pct IS NULL) <> (discount_rp IS NULL)
     AND (discount_pct IS NULL OR discount_pct > 0 AND discount_pct <= 100 AND scale(discount_pct) <= 2 AND unit_price = round(list_price * (100 - discount_pct) / 100))
     AND (discount_rp IS NULL OR discount_rp BETWEEN 1 AND list_price AND unit_price = list_price - discount_rp));--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.purchase_order_lines_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_state text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'purchase order lines are never deleted' USING ERRCODE = '42501';
  END IF;
  SELECT po.state INTO v_state FROM public.purchase_orders po WHERE po.tenant_id = NEW.tenant_id AND po.id = NEW.po_id AND po.branch_id = NEW.branch_id;
  IF v_state IS NULL THEN
    RAISE EXCEPTION 'a line belongs to a purchase order of its branch' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF v_state <> 'draft' OR NEW.received_qty <> 0 OR NOT NEW.active THEN
      RAISE EXCEPTION 'lines are added to a draft' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.po_id, NEW.item_id) IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.po_id, OLD.item_id)
     OR v_state = 'draft' AND NEW.received_qty <> OLD.received_qty
     OR v_state <> 'draft' AND ((NEW.ordered_qty, NEW.unit_price, NEW.active, NEW.list_price, NEW.discount_pct, NEW.discount_rp) IS DISTINCT FROM (OLD.ordered_qty, OLD.unit_price, OLD.active, OLD.list_price, OLD.discount_pct, OLD.discount_rp)
                                OR NEW.received_qty < OLD.received_qty AND NEW.received_qty <> public.po_received(NEW.tenant_id, NEW.po_id, NEW.item_id) -- 0234: down only to what its live receipts say
                                OR NOT OLD.active OR v_state NOT IN ('sent','partially_received') AND NOT (v_state = 'received' AND NEW.received_qty < OLD.received_qty)) THEN
    RAISE EXCEPTION 'a line is edited on a draft; afterwards only received grows' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.po_save(p_key text, p_po uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  po public.purchase_orders;
  v_branch uuid;
  v_supplier uuid;
  v_id uuid;
  v_l jsonb;
  v_item uuid;
  v_qty numeric;
  v_price bigint;
  v_list bigint; -- 0527: the price before the discount of the line; null = no discount
  v_pct numeric;
  v_off bigint;
BEGIN
  BEGIN
    v_branch := NULLIF(p ->> 'branch_id', '')::uuid;
    v_supplier := NULLIF(p ->> 'supplier_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: purchase order' USING ERRCODE = '22023';
  END;
  a := public.stock_actor(ARRAY['purchasing','admin_pusat','owner','manager'], 'operations', v_branch);
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'supplier_id' - 'branch_id' - 'expected_date' - 'note' - 'lines' - 'version' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'lines') NOT BETWEEN 1 AND 100
     OR p ? 'expected_date' AND public.payables_date(p ->> 'expected_date') IS NULL
     OR p ? 'note' AND length(btrim(coalesce(p ->> 'note', ''))) NOT BETWEEN 1 AND 300
     OR (SELECT count(DISTINCT x ->> 'item_id') <> count(*) FROM jsonb_array_elements(p -> 'lines') x) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: purchase order' USING ERRCODE = '22023';
  END IF;
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.tenant_id = a.tenant_id AND s.id = v_supplier AND s.active) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: supplier not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_po IS NULL THEN
    BEGIN
      INSERT INTO public.purchase_orders (tenant_id, branch_id, supplier_id, number, expected_date, note, command_key, created_by)
      VALUES (a.tenant_id, a.branch_id, v_supplier, public.po_next_number(a.tenant_id, a.branch_id), p ->> 'expected_date', NULLIF(btrim(p ->> 'note'), ''), p_key, a.staff_id)
      RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a purchase order with this key exists' USING ERRCODE = '23505';
    END;
  ELSE
    SELECT * INTO po FROM public.purchase_orders x WHERE x.tenant_id = a.tenant_id AND x.id = p_po FOR UPDATE;
    IF NOT FOUND OR po.branch_id <> a.branch_id THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: purchase order not found' USING ERRCODE = 'P0002';
    END IF;
    IF po.state <> 'draft' OR po.supplier_id <> v_supplier THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: purchase order %', po.state USING ERRCODE = '55000';
    END IF;
    IF p ? 'version' AND p ->> 'version' IS DISTINCT FROM public.po_version(po.tenant_id, po.id) THEN -- 0234: somebody saved it meanwhile
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: po_changed' USING ERRCODE = '55000';
    END IF;
    UPDATE public.purchase_orders SET expected_date = p ->> 'expected_date', note = NULLIF(btrim(p ->> 'note'), '') WHERE tenant_id = po.tenant_id AND id = po.id;
    v_id := po.id;
  END IF;
  FOR v_l IN SELECT x FROM jsonb_array_elements(p -> 'lines') x ORDER BY x ->> 'item_id' LOOP
    BEGIN
      v_item := (v_l ->> 'item_id')::uuid;
      v_qty := (v_l ->> 'quantity')::numeric;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: line' USING ERRCODE = '22023';
    END;
    v_price := CASE WHEN jsonb_typeof(v_l -> 'unit_price') = 'number' AND (v_l ->> 'unit_price') ~ '^[0-9]{1,10}$' AND (v_l ->> 'unit_price')::bigint <= 1000000000
                    THEN (v_l ->> 'unit_price')::bigint END;
    IF jsonb_typeof(v_l) IS DISTINCT FROM 'object' OR v_l - 'item_id' - 'quantity' - 'unit_price' - 'discount_pct' - 'discount_rp' <> '{}'::jsonb
       OR v_qty IS NULL OR NOT (v_qty BETWEEN 0.0001 AND 1000000000 AND scale(v_qty) <= 4) OR v_price IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: line' USING ERRCODE = '22023';
    END IF;
    v_list := NULL; v_pct := NULL; v_off := NULL;
    IF v_l ? 'discount_pct' OR v_l ? 'discount_rp' THEN
      IF v_l ? 'discount_pct' AND v_l ? 'discount_rp' OR v_price = 0
         OR v_l ? 'discount_pct' AND NOT (CASE WHEN coalesce(v_l ->> 'discount_pct', '') ~ '^[0-9]{1,3}([.][0-9]{1,2})?$' THEN (v_l ->> 'discount_pct')::numeric > 0 AND (v_l ->> 'discount_pct')::numeric <= 100 ELSE false END)
         OR v_l ? 'discount_rp' AND NOT (CASE WHEN jsonb_typeof(v_l -> 'discount_rp') = 'number' AND v_l ->> 'discount_rp' ~ '^[0-9]{1,10}$' THEN (v_l ->> 'discount_rp')::bigint BETWEEN 1 AND v_price ELSE false END) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: line_discount' USING ERRCODE = '22023';
      END IF;
      v_list := v_price;
      v_pct := (v_l ->> 'discount_pct')::numeric;
      v_off := (v_l ->> 'discount_rp')::bigint;
      v_price := CASE WHEN v_pct IS NOT NULL THEN round(v_list * (100 - v_pct) / 100)::bigint ELSE v_list - v_off END;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id = v_item AND i.active) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO public.purchase_order_lines (tenant_id, branch_id, po_id, item_id, ordered_qty, unit_price, list_price, discount_pct, discount_rp)
    VALUES (a.tenant_id, a.branch_id, v_id, v_item, v_qty, v_price, v_list, v_pct, v_off)
    ON CONFLICT (tenant_id, po_id, item_id) DO UPDATE SET ordered_qty = EXCLUDED.ordered_qty, unit_price = EXCLUDED.unit_price, active = true, list_price = EXCLUDED.list_price, discount_pct = EXCLUDED.discount_pct, discount_rp = EXCLUDED.discount_rp;
  END LOOP;
  UPDATE public.purchase_order_lines SET active = false
   WHERE tenant_id = a.tenant_id AND po_id = v_id AND active AND item_id::text NOT IN (SELECT x ->> 'item_id' FROM jsonb_array_elements(p -> 'lines') x);
  PERFORM public.audit_append('settings_change', 'purchase_order', v_id, 'success', CASE WHEN p_po IS NULL THEN 'po_created' ELSE 'po_updated' END);
  RETURN v_id;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.po_json(po purchase_orders, p_lines boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT jsonb_build_object('id', po.id, 'number', po.number, 'branch_id', po.branch_id, 'supplier_id', po.supplier_id,
           'supplier_name', (SELECT s.name FROM public.suppliers s WHERE s.tenant_id = po.tenant_id AND s.id = po.supplier_id),
           'state', po.state, 'expected_date', po.expected_date, 'note', po.note, 'created_at', po.created_at, 'sent_at', po.sent_at, 'cancel_reason', po.cancel_reason, 'closed_short_reason', po.closed_short_reason,
           'total', CASE WHEN public.stock_cost_readable(po.tenant_id, po.branch_id)
                         THEN (SELECT sum(round(l.ordered_qty * l.unit_price))::bigint FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id AND l.active) END)
      || CASE WHEN p_lines THEN jsonb_build_object('lines', coalesce((
           SELECT jsonb_agg(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'name', lb.name, 'unit', i.unit, 'ordered', l.ordered_qty, 'received', l.received_qty,
                    'active', l.active, 'unit_price', CASE WHEN public.stock_cost_readable(po.tenant_id, po.branch_id) THEN l.unit_price END,
                    'list_price', CASE WHEN public.stock_cost_readable(po.tenant_id, po.branch_id) THEN l.list_price END, 'discount_pct', CASE WHEN public.stock_cost_readable(po.tenant_id, po.branch_id) THEN l.discount_pct END,
                    'discount_rp', CASE WHEN public.stock_cost_readable(po.tenant_id, po.branch_id) THEN l.discount_rp END) ORDER BY lb.name, l.id)
             FROM public.purchase_order_lines l JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
             CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
            WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id), '[]'::jsonb)) ELSE '{}'::jsonb END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.po_received(p_tenant uuid, p_po uuid, p_item uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT coalesce(sum(r.quantity), 0) FROM public.goods_receipts g JOIN public.supplier_receipts r ON r.tenant_id = g.tenant_id AND r.source_kind = 'goods_receipt' AND r.source_id = g.id
    JOIN public.stock_batches b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id
   WHERE g.tenant_id = p_tenant AND g.po_id = p_po AND b.item_id = p_item AND NOT r.bonus AND NOT public.goods_receipt_reversed(g.tenant_id, 'goods_receipt', g.id)
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.supplier_receive_into(p_tenant uuid, p_staff uuid, p_role text, p_branch uuid, p_supplier uuid, p jsonb, p_source_kind text, p_source uuid, p_key text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_id uuid := public.uuid_generate_v7();
  v_item uuid;
  v_batch uuid;
  v_qty numeric;
  s public.suppliers;
BEGIN
  SELECT * INTO s FROM public.suppliers x WHERE x.tenant_id = p_tenant AND x.id = p_supplier;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: supplier not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT s.active THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the supplier is inactive' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(p -> 'unit_cost') IS DISTINCT FROM 'number' OR (p ->> 'unit_cost') !~ '^[0-9]{1,10}$'
     OR (p ->> 'unit_cost')::bigint > 1000000000
     OR p ? 'delivery_note' AND coalesce(p ->> 'delivery_note', '') !~ '^[A-Za-z0-9][A-Za-z0-9./ -]{0,39}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: unit cost or delivery note' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_item := NULLIF(p ->> 'item_id', '')::uuid;
    v_qty := (p ->> 'quantity')::numeric;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: item or quantity' USING ERRCODE = '22023';
  END;
  IF NOT EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = p_tenant AND i.id = v_item) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.stock_receipt_costs (tenant_id, branch_id, item_id, source_kind, source_id, unit_cost, created_by, created_as)
  VALUES (p_tenant, p_branch, v_item, 'supplier_receipt', v_id, (p ->> 'unit_cost')::bigint, p_staff, p_role);
  v_batch := public.stock_receive_into(p_tenant, p_staff, p_role, p_branch, p - 'unit_cost' - 'delivery_note' - 'supplier_id' - CASE WHEN p_source_kind = 'goods_receipt' THEN 'bonus' ELSE '' END, 'supplier_receipt', v_id);
  BEGIN
    INSERT INTO public.supplier_receipts (id, tenant_id, branch_id, supplier_id, batch_id, quantity, unit_cost, delivery_note, source_kind, source_id, command_key,
                                          received_by, received_as, bonus)
    VALUES (v_id, p_tenant, p_branch, p_supplier, v_batch, v_qty, (p ->> 'unit_cost')::bigint, p ->> 'delivery_note', p_source_kind, coalesce(p_source, v_id), p_key,
            p_staff, p_role, p_source_kind = 'goods_receipt' AND coalesce((p ->> 'bonus')::boolean, false));
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a receipt with this key exists' USING ERRCODE = '23505';
  END;
  RETURN v_id;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.goods_receipt_record(p_key text, p_branch uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', p_branch);
  v_id uuid := public.uuid_generate_v7();
  v_supplier uuid;
  v_po uuid;
  v_depot uuid;
  po public.purchase_orders;
  v_l jsonb;
  v_pl public.purchase_order_lines;
  v_cost jsonb;
  v_sum record;
  v_free boolean;
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'supplier_id' - 'po_id' - 'depot_id' - 'delivery_note' - 'lines' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'lines') NOT BETWEEN 1 AND 100
     OR p ? 'delivery_note' AND coalesce(p ->> 'delivery_note', '') !~ '^[A-Za-z0-9][A-Za-z0-9./ -]{0,39}$'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object'
                  OR x - 'item_id' - 'batch_no' - 'expiry' - 'quantity' - 'unit_cost' - 'bonus' <> '{}'::jsonb OR x ? 'bonus' AND jsonb_typeof(x -> 'bonus') <> 'boolean') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE coalesce(x ->> 'expiry', '') = '') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: expiry_missing' USING ERRCODE = '22023';
  END IF;
  -- Every line's quantity bounded before any PO line is counted (review 2665ab81 P3).
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x
              WHERE CASE WHEN coalesce(x ->> 'quantity', '') ~ '^\d{1,10}(\.\d{1,4})?$' THEN (x ->> 'quantity')::numeric NOT BETWEEN 0.0001 AND 1000000000 ELSE true END) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: quantity' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE (x ->> 'bonus')::boolean AND (NULLIF(p ->> 'po_id', '') IS NULL OR x ? 'unit_cost')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: bonus_without_po' USING ERRCODE = '22023'; -- 0527: free goods come with an order, and cost nothing
  END IF;
  BEGIN
    v_supplier := (p ->> 'supplier_id')::uuid;
    v_po := NULLIF(p ->> 'po_id', '')::uuid;
    v_depot := coalesce(NULLIF(p ->> 'depot_id', '')::uuid, public.depot_default(a.tenant_id, a.branch_id));
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
  END;
  IF NOT EXISTS (SELECT 1 FROM public.depots d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.id = v_depot AND d.active) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: depot not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_po IS NOT NULL THEN
    po := public.po_locked(a.tenant_id, a.branch_id, v_po);
    IF po.state NOT IN ('sent','partially_received') OR po.supplier_id IS DISTINCT FROM v_supplier THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: purchase order %', po.state USING ERRCODE = '55000';
    END IF;
    PERFORM 1 FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id ORDER BY l.id FOR UPDATE;
    BEGIN
      FOR v_sum IN SELECT (x ->> 'item_id')::uuid AS item, sum((x ->> 'quantity')::numeric) AS q FROM jsonb_array_elements(p -> 'lines') x WHERE NOT coalesce((x ->> 'bonus')::boolean, false) GROUP BY 1 LOOP
        SELECT * INTO v_pl FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id AND l.item_id = v_sum.item AND l.active;
        IF v_pl.id IS NULL THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: item_not_ordered' USING ERRCODE = '22023';
        END IF;
        IF v_sum.q IS NULL OR v_pl.received_qty + v_sum.q > v_pl.ordered_qty THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: more_than_ordered' USING ERRCODE = '22023';
        END IF;
        UPDATE public.purchase_order_lines SET received_qty = received_qty + v_sum.q WHERE tenant_id = v_pl.tenant_id AND id = v_pl.id;
      END LOOP;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
    END;
  END IF;
  BEGIN
    INSERT INTO public.goods_receipts (id, tenant_id, branch_id, supplier_id, po_id, depot_id, delivery_note, command_key, received_by, received_as)
    VALUES (v_id, a.tenant_id, a.branch_id, v_supplier, v_po, v_depot, p ->> 'delivery_note', p_key, a.staff_id, a.role);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a receipt with this key exists' USING ERRCODE = '23505';
            WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: supplier not found' USING ERRCODE = 'P0002';
  END;
  FOR v_l IN SELECT x FROM jsonb_array_elements(p -> 'lines') x ORDER BY x ->> 'item_id', x ->> 'batch_no', x ->> 'expiry', coalesce((x ->> 'bonus')::boolean, false) LOOP
    v_free := coalesce((v_l ->> 'bonus')::boolean, false);
    v_cost := CASE WHEN v_free THEN to_jsonb(0) ELSE coalesce(v_l -> 'unit_cost', CASE WHEN v_po IS NOT NULL THEN to_jsonb((SELECT l.unit_price FROM public.purchase_order_lines l
                                                   WHERE l.tenant_id = a.tenant_id AND l.po_id = v_po AND l.item_id::text = v_l ->> 'item_id')) END) END;
    PERFORM public.supplier_receive_into(a.tenant_id, a.staff_id, a.role, a.branch_id, v_supplier,
      jsonb_build_object('item_id', v_l -> 'item_id', 'batch_no', v_l -> 'batch_no', 'expiry', v_l -> 'expiry', 'quantity', v_l -> 'quantity',
                         'reason', 'penerimaan', 'unit_cost', v_cost, 'depot_id', v_depot, 'bonus', v_free)
      || CASE WHEN p ? 'delivery_note' THEN jsonb_build_object('delivery_note', p -> 'delivery_note') ELSE '{}'::jsonb END,
      'goods_receipt', v_id, NULL);
  END LOOP;
  IF v_po IS NOT NULL THEN
    UPDATE public.purchase_orders SET state = CASE WHEN NOT EXISTS (SELECT 1 FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id
                                                                       AND l.active AND l.received_qty < l.ordered_qty) THEN 'received' ELSE 'partially_received' END
     WHERE tenant_id = po.tenant_id AND id = po.id
       AND EXISTS (SELECT 1 FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id AND l.received_qty > 0); -- a bonus alone leaves the order waiting
  ELSE
    PERFORM public.receipt_review_open(a.tenant_id, a.branch_id, v_supplier, 'goods_receipt', v_id, a.staff_id, NULL); -- 0234
  END IF;
  PERFORM public.audit_append('settings_change', 'goods_receipt', v_id, 'success', 'goods_received');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.branch_id, 'GoodsReceived', 'goods_receipt', v_id,
          jsonb_build_object('receipt_id', v_id) || CASE WHEN v_po IS NOT NULL THEN jsonb_build_object('purchase_order_id', v_po) ELSE '{}'::jsonb END);
  RETURN v_id;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.goods_receipt_reverse(p_key text, p_receipt uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', NULL);
  g public.goods_receipts;
  po public.purchase_orders;
  r public.supplier_receipts;
  v_block text;
  v_mov uuid;
  v_value bigint := 0;
  v_grni bigint := 0;
  v_id uuid := public.uuid_generate_v7();
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO g FROM public.goods_receipts x WHERE x.tenant_id = a.tenant_id AND x.id = p_receipt AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: receipt not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT (a.role = 'pharmacist' AND public.receiving_confirmer(g.tenant_id, a.staff_id, g.branch_id, public.stock_local_date(g.tenant_id, g.branch_id, clock_timestamp())))
     AND public.purchasing_rules_on(g.tenant_id, g.branch_id, clock_timestamp())
     AND EXISTS (SELECT 1 FROM public.supplier_receipts x JOIN public.stock_batches b ON b.tenant_id = x.tenant_id AND b.id = x.batch_id JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
                  WHERE x.tenant_id = g.tenant_id AND x.source_kind = 'goods_receipt' AND x.source_id = g.id AND public.stock_item_medicine(i)) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: %', CASE WHEN a.role = 'pharmacist' THEN 'confirmer_paper' ELSE 'pharmacist_confirms' END USING ERRCODE = '42501';
  END IF;
  -- lock order of goods_receipt_record: order, its lines, then receipts and batches by id
  IF g.po_id IS NOT NULL THEN
    po := public.po_locked(g.tenant_id, g.branch_id, g.po_id);
    PERFORM 1 FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id ORDER BY l.id FOR UPDATE;
  END IF;
  PERFORM 1 FROM public.supplier_receipts x WHERE x.tenant_id = g.tenant_id AND x.source_kind = 'goods_receipt' AND x.source_id = g.id ORDER BY x.id FOR UPDATE;
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = g.tenant_id AND b.id IN (SELECT x.batch_id FROM public.supplier_receipts x WHERE x.tenant_id = g.tenant_id AND x.source_id = g.id) ORDER BY b.id FOR UPDATE;
  v_block := public.goods_receipt_blocker(g);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  END IF;
  FOR r IN SELECT * FROM public.supplier_receipts x WHERE x.tenant_id = g.tenant_id AND x.source_kind = 'goods_receipt' AND x.source_id = g.id ORDER BY x.id DESC LOOP
    v_mov := public.stock_move_depot(r.tenant_id, r.batch_id, g.depot_id, 'adjust', -r.quantity, 'Koreksi penerimaan: ' || btrim(p_reason), 'receipt_correction', r.id, a.staff_id, a.role, NULL);
    v_value := v_value - (SELECT mv.value FROM public.stock_movement_values mv WHERE mv.tenant_id = r.tenant_id AND mv.movement_id = v_mov);
    v_grni := v_grni + public.payables_grni(r);
  END LOOP;
  INSERT INTO public.goods_receipt_reversals (id, tenant_id, branch_id, receipt_id, value, grni, reason, command_key, reversed_by, reversed_as)
  VALUES (v_id, g.tenant_id, g.branch_id, g.id, v_value, v_grni, btrim(p_reason), p_key, a.staff_id, a.role);
  IF g.po_id IS NOT NULL THEN
    UPDATE public.purchase_order_lines l SET received_qty = public.po_received(l.tenant_id, l.po_id, l.item_id)
     WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id AND l.active AND l.received_qty <> public.po_received(l.tenant_id, l.po_id, l.item_id);
    UPDATE public.purchase_orders SET state = CASE WHEN EXISTS (SELECT 1 FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id AND l.received_qty > 0) THEN 'partially_received' ELSE 'sent' END
     WHERE tenant_id = po.tenant_id AND id = po.id AND state IN ('partially_received','received'); -- 0527: a receipt of only a bonus never moved the order
  END IF;
  -- a request still waiting for the owner has nothing left to decide
  UPDATE public.approvals SET state = 'cancelled', decided_by = a.staff_id, decided_as = a.role, decided_at = clock_timestamp()
   WHERE tenant_id = g.tenant_id AND state = 'pending' AND id IN (SELECT v.approval_id FROM public.goods_receipt_reviews v WHERE v.tenant_id = g.tenant_id AND v.source_id = g.id AND v.state = 'pending');
  PERFORM public.audit_append('settings_change', 'goods_receipt', g.id, 'success', 'goods_receipt_reversed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (g.branch_id, 'GoodsReceiptReversed', 'goods_receipt', g.id, jsonb_build_object('receipt_id', g.id));
  RETURN v_id;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.goods_receipt_prepare_check(p_tenant uuid, p_branch uuid, p jsonb, p_po uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
    IF jsonb_typeof(x) <> 'object' OR x - 'item_id' - 'batch_no' - 'expiry' - 'quantity' - 'unit_cost' - 'bonus' <> '{}'::jsonb OR x ? 'bonus' AND jsonb_typeof(x -> 'bonus') <> 'boolean' OR coalesce(x ->> 'batch_no', '') !~ '^[A-Za-z0-9][A-Za-z0-9./-]{0,39}$'
       OR NOT (CASE WHEN coalesce(x ->> 'quantity', '') ~ '^[0-9]{1,10}([.][0-9]{1,4})?$' THEN (x ->> 'quantity')::numeric BETWEEN 0.0001 AND 1000000000 ELSE false END)
       OR (p_po IS NULL OR x ? 'unit_cost') AND NOT (CASE WHEN jsonb_typeof(x -> 'unit_cost') = 'number' AND x ->> 'unit_cost' ~ '^[0-9]{1,10}$' THEN (x ->> 'unit_cost')::bigint <= 1000000000 ELSE false END) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
    END IF;
    IF (x ->> 'bonus')::boolean AND (p_po IS NULL OR x ? 'unit_cost') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: bonus_without_po' USING ERRCODE = '22023';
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
  IF p_po IS NOT NULL AND EXISTS (SELECT 1 FROM (SELECT l ->> 'item_id' AS item, sum((l ->> 'quantity')::numeric) AS q FROM jsonb_array_elements(p -> 'lines') l WHERE NOT coalesce((l ->> 'bonus')::boolean, false) GROUP BY 1) s
              WHERE NOT EXISTS (SELECT 1 FROM public.purchase_order_lines pl WHERE pl.tenant_id = p_tenant AND pl.po_id = p_po AND pl.active AND pl.item_id::text = s.item AND pl.received_qty + s.q <= pl.ordered_qty)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: more_than_ordered' USING ERRCODE = '22023';
  END IF;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.goods_receipt_submit(p_key text, p_branch uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  -- Terima Barang. p: goods_receipt_record's payload + check {checked, temperature, mismatch} + draft_id (the prepared receipt a pharmacist confirms).
  -- Purchasing with medicine, or with an order of their own, only prepares: the pharmacist's confirmation puts it into stock (STOCK-33).
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', p_branch);
  v_body jsonb;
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
     OR NULLIF(p ->> 'po_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE coalesce(x ->> 'item_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
     OR jsonb_typeof(v_check) <> 'object' OR v_check - 'checked' - 'temperature' - 'mismatch' <> '{}'::jsonb
     OR v_check ? 'checked' AND jsonb_typeof(v_check -> 'checked') <> 'boolean'
     OR v_check ? 'temperature' AND coalesce(v_check ->> 'temperature', '') !~ '^-?[0-9]{1,2}([.][0-9])?$'
     OR v_check ? 'mismatch' AND length(btrim(coalesce(v_check ->> 'mismatch', ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
  END IF;
  v_body := p - 'check' - 'draft_id';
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
    -- the pharmacist does not see prices: a line takes the price of its prepared line, whatever price it was sent with. With another batch number: a line whose
    -- batch nobody names, then the same place in the form (sorted as goods_receipt_draft_json does) when no line was added or left out, then expiry and quantity
    SELECT jsonb_set(v_body, '{lines}', jsonb_agg(CASE WHEN c.place IS NULL THEN x ELSE jsonb_strip_nulls((x - 'unit_cost') || jsonb_build_object('unit_cost', c.cost)) END ORDER BY i)) INTO v_body
      FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY AS n(x, i)
      LEFT JOIN LATERAL (SELECT o.y -> 'unit_cost' AS cost, o.place
                           FROM (SELECT z.y, row_number() OVER (ORDER BY lb.name, z.y ->> 'batch_no', z.j) AS place FROM jsonb_array_elements(d.receipt -> 'lines') WITH ORDINALITY AS z(y, j)
                                   JOIN public.stock_items it ON it.tenant_id = d.tenant_id AND it.id::text = z.y ->> 'item_id' CROSS JOIN LATERAL public.stock_item_label(it.tenant_id, it.catalog_item_id) lb) o
                          WHERE o.y ->> 'item_id' = x ->> 'item_id' AND coalesce(o.y -> 'bonus', 'false'::jsonb) = coalesce(x -> 'bonus', 'false'::jsonb) -- 0527: free goods have no price to take over
                          ORDER BY (o.y ->> 'batch_no', o.y ->> 'expiry') IS NOT DISTINCT FROM (x ->> 'batch_no', x ->> 'expiry') DESC, o.y ->> 'batch_no' IS NOT DISTINCT FROM x ->> 'batch_no' DESC,
                                   EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') w WHERE w ->> 'item_id' = o.y ->> 'item_id' AND w ->> 'batch_no' = o.y ->> 'batch_no'),
                                   (jsonb_array_length(p -> 'lines') = jsonb_array_length(d.receipt -> 'lines') AND o.place = i) DESC,
                                   o.y ->> 'expiry' IS NOT DISTINCT FROM x ->> 'expiry' DESC, o.y ->> 'quantity' IS NOT DISTINCT FROM x ->> 'quantity' DESC, o.place = i DESC, o.place LIMIT 1) c ON true;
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
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.goods_receipt_draft_json(d goods_receipt_drafts)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT jsonb_build_object('id', d.id, 'branch_id', d.branch_id, 'supplier_id', d.supplier_id, 'supplier_name', (SELECT s.name FROM public.suppliers s WHERE s.tenant_id = d.tenant_id AND s.id = d.supplier_id),
    'po_id', d.po_id, 'po_number', (SELECT po.number FROM public.purchase_orders po WHERE po.tenant_id = d.tenant_id AND po.id = d.po_id), 'delivery_note', d.receipt ->> 'delivery_note',
    'prepared_at', d.prepared_at, 'prepared_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.prepared_by), 'checks', d.checks,
    'state', CASE WHEN d.closed_at IS NULL THEN 'waiting' WHEN d.receipt_id IS NULL THEN 'returned' ELSE 'confirmed' END, 'close_reason', d.close_reason,
    'lines', (SELECT jsonb_agg(jsonb_build_object('item_id', i.id, 'name', lb.name, 'unit', i.unit, 'batch_no', x ->> 'batch_no', 'expiry', x ->> 'expiry', 'quantity', (x ->> 'quantity')::numeric, 'bonus', coalesce((x ->> 'bonus')::boolean, false)) ORDER BY lb.name, x ->> 'batch_no')
                FROM jsonb_array_elements(d.receipt -> 'lines') x JOIN public.stock_items i ON i.tenant_id = d.tenant_id AND i.id::text = x ->> 'item_id' CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb))
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.goods_receipt_json(g goods_receipts)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT jsonb_build_object('id', g.id, 'branch_id', g.branch_id, 'supplier_id', g.supplier_id,
           'supplier_name', (SELECT s.name FROM public.suppliers s WHERE s.tenant_id = g.tenant_id AND s.id = g.supplier_id),
           'po_id', g.po_id, 'po_number', (SELECT po.number FROM public.purchase_orders po WHERE po.tenant_id = g.tenant_id AND po.id = g.po_id),
           'depot_id', g.depot_id, 'delivery_note', g.delivery_note, 'received_at', g.received_at, 'received_as', g.received_as,
           'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('receipt_id', r.id, 'batch_id', r.batch_id, 'batch_no', b.batch_no, 'expiry', b.expiry, 'item', lb.name,
                                'unit', i.unit, 'quantity', r.quantity, 'bonus', r.bonus,
                                'unit_cost', CASE WHEN public.stock_cost_readable(g.tenant_id, g.branch_id) THEN r.unit_cost END,
                                'grni', CASE WHEN public.stock_cost_readable(g.tenant_id, g.branch_id) THEN public.payables_grni(r) END,
                                'invoiced', EXISTS (SELECT 1 FROM public.supplier_invoice_lines l WHERE l.tenant_id = r.tenant_id AND l.receipt_id = r.id AND NOT l.reversed))
                                ORDER BY lb.name, b.batch_no, r.id)
                               FROM public.supplier_receipts r JOIN public.stock_batches b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id
                               JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
                               CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
                              WHERE r.tenant_id = g.tenant_id AND r.source_kind = 'goods_receipt' AND r.source_id = g.id), '[]'::jsonb),
           -- 0234
           'received_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = g.tenant_id AND s.id = g.received_by),
           'checks', (SELECT jsonb_build_object('checked', c.checked, 'temperature', c.temperature, 'mismatch', c.mismatch) FROM public.goods_receipt_checks c WHERE c.tenant_id = g.tenant_id AND c.receipt_id = g.id),
           'reversed', (SELECT jsonb_build_object('at', x.reversed_at, 'reason', x.reason, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.reversed_by))
                          FROM public.goods_receipt_reversals x WHERE x.tenant_id = g.tenant_id AND x.receipt_id = g.id),
           'review', (SELECT jsonb_build_object('state', v.state, 'approval_id', v.approval_id, 'reason', ap.decision_reason) FROM public.goods_receipt_reviews v
                        JOIN public.approvals ap ON ap.tenant_id = v.tenant_id AND ap.id = v.approval_id
                       WHERE v.tenant_id = g.tenant_id AND v.source_id = g.id ORDER BY v.requested_at DESC, v.id DESC LIMIT 1))
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payable_overview(p_branch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.stock_cost_reader(p_branch);
  v_today date := public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp());
BEGIN
  RETURN jsonb_build_object('branch_id', a.branch_id, 'today', v_today,
    'invoices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'supplier_id', i.supplier_id, 'supplier_name', s.name, 'number', i.number, 'kind', i.kind,
                     'invoice_date', i.invoice_date, 'due_date', i.due_date, 'total', i.total, 'paid', i.paid_amount, 'credited', i.credited_amount,
                     'outstanding', CASE WHEN i.state = 'open' THEN i.total - i.paid_amount - i.credited_amount ELSE 0 END, 'state', i.state,
                     'overdue', i.state = 'open' AND i.due_date::date < v_today,
                     'variance', (SELECT sum(l.amount - l.grni_amount) FROM public.supplier_invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id),
                     'blocked', CASE WHEN i.state = 'open' THEN public.payable_block(i.tenant_id, i.id) END) -- 0234
                     ORDER BY (i.state = 'open') DESC, i.due_date, i.id)
                     FROM public.supplier_invoices i JOIN public.suppliers s ON s.tenant_id = i.tenant_id AND s.id = i.supplier_id
                    WHERE i.tenant_id = a.tenant_id AND i.branch_id = a.branch_id AND (i.kind = 'purchase' OR public.expense_readable(i.tenant_id, i.branch_id))
                      AND (i.state = 'open' OR i.recorded_at > clock_timestamp() - interval '90 days')), '[]'::jsonb),
    'uninvoiced', coalesce((SELECT jsonb_agg(jsonb_build_object('receipt_id', r.id, 'supplier_id', r.supplier_id, 'supplier_name', s.name, 'item', lb.name, 'unit', it.unit,
                     'batch_no', b.batch_no, 'quantity', r.quantity, 'unit_cost', r.unit_cost, 'grni', public.payables_grni(r), 'received_at', r.received_at,
                     'delivery_note', r.delivery_note) ORDER BY s.name, r.received_at, r.id)
                     FROM public.supplier_receipts r JOIN public.suppliers s ON s.tenant_id = r.tenant_id AND s.id = r.supplier_id
                     JOIN public.stock_batches b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id
                     JOIN public.stock_items it ON it.tenant_id = b.tenant_id AND it.id = b.item_id
                     CROSS JOIN LATERAL public.stock_item_label(it.tenant_id, it.catalog_item_id) lb
                    WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND NOT r.bonus AND NOT public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id) -- 0234
                      AND NOT EXISTS (SELECT 1 FROM public.supplier_invoice_lines l WHERE l.tenant_id = r.tenant_id AND l.receipt_id = r.id AND NOT l.reversed)), '[]'::jsonb),
    'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', pm.id, 'supplier_id', pm.supplier_id, 'supplier_name', s.name, 'amount', pm.amount,
                     'unallocated', CASE WHEN pm.state = 'live' THEN pm.amount - pm.allocated_amount ELSE 0 END, 'method', pm.method, 'paid_on', pm.paid_on,
                     'reference', pm.reference, 'state', pm.state) ORDER BY pm.paid_on DESC, pm.id)
                     FROM public.supplier_payments pm JOIN public.suppliers s ON s.tenant_id = pm.tenant_id AND s.id = pm.supplier_id
                    WHERE pm.tenant_id = a.tenant_id AND pm.branch_id = a.branch_id AND public.supplier_payment_readable(pm.tenant_id, pm.branch_id, pm.id)
                      AND (pm.state = 'live' AND pm.allocated_amount < pm.amount OR pm.recorded_at > clock_timestamp() - interval '90 days')), '[]'::jsonb),
    'credit_notes', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'supplier_id', c.supplier_id, 'supplier_name', s.name, 'number', c.number, 'amount', c.amount,
                     'available', c.available_amount, 'source', c.source_kind, 'issued_on', c.issued_on, 'state', c.state) ORDER BY c.issued_on DESC, c.id)
                     FROM public.supplier_credit_notes c JOIN public.suppliers s ON s.tenant_id = c.tenant_id AND s.id = c.supplier_id
                    WHERE c.tenant_id = a.tenant_id AND c.branch_id = a.branch_id
                      AND (c.state = 'live' AND c.available_amount > 0 OR c.recorded_at > clock_timestamp() - interval '90 days')), '[]'::jsonb),
    'expected_credits', coalesce((SELECT jsonb_agg(jsonb_build_object('return_id', e.return_id, 'supplier_id', e.supplier_id, 'supplier_name', s.name, 'amount', e.amount,
                     'uncosted', e.uncosted, 'created_at', e.created_at,
                     'write_off_waiting', EXISTS (SELECT 1 FROM public.supplier_write_off_requests w WHERE w.tenant_id = e.tenant_id AND w.return_id = e.return_id AND w.state = 'pending')) ORDER BY e.created_at, e.id)
                     FROM public.supplier_credit_expectations e JOIN public.suppliers s ON s.tenant_id = e.tenant_id AND s.id = e.supplier_id
                    WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.state = 'expected'), '[]'::jsonb),
    -- 0256: written off, and no credit came since: a late note is recorded on the same return
    'written_off', coalesce((SELECT jsonb_agg(jsonb_build_object('return_id', e.return_id, 'supplier_id', e.supplier_id, 'supplier_name', s.name, 'amount', e.amount, 'created_at', e.created_at,
                     'closed_at', e.closed_at, 'reason', e.closed_reason) ORDER BY e.closed_at DESC, e.id)
                     FROM public.supplier_credit_expectations e JOIN public.suppliers s ON s.tenant_id = e.tenant_id AND s.id = e.supplier_id
                    WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.state = 'written_off'
                      AND NOT EXISTS (SELECT 1 FROM public.supplier_credit_notes n WHERE n.tenant_id = e.tenant_id AND n.return_id = e.return_id AND n.state = 'live')), '[]'::jsonb),
    'credit_refunds', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'supplier_name', s.name, 'number', n.number, 'amount', r.amount, 'received_on', r.received_on, 'reference', r.reference, 'state', r.state)
                       ORDER BY r.received_on DESC, r.id)
                     FROM public.supplier_credit_refunds r JOIN public.suppliers s ON s.tenant_id = r.tenant_id AND s.id = r.supplier_id
                     JOIN public.supplier_credit_notes n ON n.tenant_id = r.tenant_id AND n.id = r.credit_note_id
                    WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND r.recorded_at > clock_timestamp() - interval '90 days'), '[]'::jsonb),
    'balances', coalesce((SELECT jsonb_agg(public.supplier_balance_json(a.tenant_id, a.branch_id, s.id) ORDER BY lower(s.name), s.id)
                     FROM public.suppliers s WHERE s.tenant_id = a.tenant_id
                      AND (EXISTS (SELECT 1 FROM public.supplier_invoices i WHERE i.tenant_id = s.tenant_id AND i.branch_id = a.branch_id AND i.supplier_id = s.id AND i.state <> 'reversed' AND (i.kind = 'purchase' OR public.expense_readable(i.tenant_id, i.branch_id)))
                           OR EXISTS (SELECT 1 FROM public.supplier_payments pm WHERE pm.tenant_id = s.tenant_id AND pm.branch_id = a.branch_id AND pm.supplier_id = s.id AND pm.state = 'live' AND public.supplier_payment_readable(pm.tenant_id, pm.branch_id, pm.id))
                           OR EXISTS (SELECT 1 FROM public.supplier_credit_notes c WHERE c.tenant_id = s.tenant_id AND c.branch_id = a.branch_id AND c.supplier_id = s.id))), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.supplier_invoice_record(p_key text, p_branch uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.payables_actor(ARRAY['purchasing','finance'], p_branch);
  s public.suppliers;
  v_date date := public.payables_date(p ->> 'invoice_date');
  v_due date;
  v_id uuid;
  v_r public.supplier_receipts;
  v_l jsonb;
  v_total numeric := 0;
  v_tax jsonb := p -> 'tax'; -- 0256: {amount, included, number?, date?}; added under the lines unless their prices include it
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'supplier_id' - 'number' - 'invoice_date' - 'due_date' - 'lines' - 'tax' <> '{}'::jsonb
     OR coalesce(p ->> 'number', '') !~ '^[A-Za-z0-9][A-Za-z0-9./ -]{0,39}$' OR v_date IS NULL
     OR p ? 'due_date' AND public.payables_date(p ->> 'due_date') IS NULL
     OR jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'lines') NOT BETWEEN 1 AND 200
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR x - 'receipt_id' - 'amount' <> '{}'::jsonb
                  OR coalesce(x ->> 'receipt_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  OR x ? 'amount' AND (jsonb_typeof(x -> 'amount') <> 'number' OR (x ->> 'amount') !~ '^[0-9]{1,18}$'))
     OR (SELECT count(DISTINCT x ->> 'receipt_id') <> count(*) FROM jsonb_array_elements(p -> 'lines') x) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: invoice' USING ERRCODE = '22023';
  END IF;
  IF v_tax IS NOT NULL AND (jsonb_typeof(v_tax) <> 'object' OR v_tax - 'amount' - 'included' - 'number' - 'date' <> '{}'::jsonb OR jsonb_typeof(v_tax -> 'included') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(v_tax -> 'amount') IS DISTINCT FROM 'number' OR (v_tax ->> 'amount') !~ '^[1-9][0-9]{0,12}$' OR (v_tax ->> 'amount')::bigint > 1000000000000
     OR (v_tax ? 'number') <> (v_tax ? 'date') OR v_tax ? 'number' AND (coalesce(v_tax ->> 'number', '') !~ '^[0-9][0-9.-]{12,29}$' OR public.payables_date(v_tax ->> 'date') IS NULL)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tax' USING ERRCODE = '22023';
  END IF;
  BEGIN
    SELECT * INTO s FROM public.suppliers x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'supplier_id')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: supplier' USING ERRCODE = '22023';
  END;
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: supplier not found' USING ERRCODE = 'P0002';
  END IF;
  v_due := coalesce(public.payables_date(p ->> 'due_date'), v_date + s.payment_terms_days);
  IF v_due < v_date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: due date' USING ERRCODE = '22023';
  END IF;
  -- A duplicate number (per supplier, ignoring case) is refused by supplier_invoices_number_key (handler below).
  -- Lock order: the receipts by id, then the (new) invoice. Lines are validated and totalled before the invoice is
  -- written (its total is frozen once inserted).
  PERFORM 1 FROM public.supplier_receipts r WHERE r.tenant_id = a.tenant_id
     AND r.id IN (SELECT (x ->> 'receipt_id')::uuid FROM jsonb_array_elements(p -> 'lines') x) ORDER BY r.id FOR UPDATE;
  FOR v_l IN SELECT x FROM jsonb_array_elements(p -> 'lines') x ORDER BY x ->> 'receipt_id' LOOP
    SELECT * INTO v_r FROM public.supplier_receipts r WHERE r.tenant_id = a.tenant_id AND r.id = (v_l ->> 'receipt_id')::uuid;
    IF v_r.id IS NULL OR v_r.branch_id <> a.branch_id OR v_r.supplier_id <> s.id THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: receipt not found' USING ERRCODE = 'P0002';
    END IF;
    IF EXISTS (SELECT 1 FROM public.supplier_invoice_lines l WHERE l.tenant_id = a.tenant_id AND l.receipt_id = v_r.id AND NOT l.reversed) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: receipt_already_invoiced' USING ERRCODE = '55000';
    END IF;
    IF v_r.bonus THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: bonus_not_invoiced' USING ERRCODE = '22023'; -- 0527
    END IF;
    v_total := v_total + coalesce((v_l ->> 'amount')::bigint, public.payables_grni(v_r));
  END LOOP;
  IF v_tax IS NOT NULL THEN
    IF (v_tax ->> 'amount')::bigint >= v_total THEN -- VAT is a part of the goods' price, never as much as it
      RAISE EXCEPTION 'ERR_INVALID_INPUT: tax' USING ERRCODE = '22023';
    END IF;
    v_total := v_total + CASE WHEN (v_tax ->> 'included')::boolean THEN 0 ELSE (v_tax ->> 'amount')::bigint END;
  END IF;
  IF v_total <= 0 OR v_total > 1000000000000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: an invoice totals above zero' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.supplier_invoices (tenant_id, branch_id, supplier_id, kind, number, invoice_date, due_date, total, command_key, recorded_by, recorded_as)
    VALUES (a.tenant_id, a.branch_id, s.id, 'purchase', btrim(p ->> 'number'), v_date::text, v_due::text, v_total, p_key, a.staff_id, a.role)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    IF EXISTS (SELECT 1 FROM public.supplier_invoices i WHERE i.tenant_id = a.tenant_id AND i.command_key = p_key) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: an invoice with this key exists' USING ERRCODE = '23505';
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: duplicate_invoice_number' USING ERRCODE = '55000';
  END;
  INSERT INTO public.supplier_invoice_lines (tenant_id, branch_id, invoice_id, receipt_id, grni_amount, amount)
  SELECT a.tenant_id, a.branch_id, v_id, r.id, public.payables_grni(r), coalesce((x ->> 'amount')::bigint, public.payables_grni(r))
    FROM jsonb_array_elements(p -> 'lines') x JOIN public.supplier_receipts r ON r.tenant_id = a.tenant_id AND r.id = (x ->> 'receipt_id')::uuid
   ORDER BY r.id;
  IF v_tax IS NOT NULL THEN
    INSERT INTO public.supplier_invoice_taxes (tenant_id, branch_id, invoice_id, amount, included, tax_invoice_number, tax_invoice_date)
    VALUES (a.tenant_id, a.branch_id, v_id, (v_tax ->> 'amount')::bigint, (v_tax ->> 'included')::boolean, v_tax ->> 'number', (v_tax ->> 'date')::date);
  END IF;
  PERFORM public.audit_append('money_correction', 'supplier_invoice', v_id, 'success', 'supplier_invoice_recorded');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.branch_id, 'SupplierInvoiceRecorded', 'supplier_invoice', v_id, jsonb_build_object('invoice_id', v_id));
  RETURN v_id;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.po_last_prices(p_branch uuid)
 RETURNS TABLE(item_id uuid, unit_price bigint, supplier_id uuid, supplier_name text, received_on date)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.stock_cost_reader(p_branch);
BEGIN
  RETURN QUERY SELECT DISTINCT ON (b.item_id) b.item_id, r.unit_cost, r.supplier_id, s.name, public.stock_local_date(r.tenant_id, r.branch_id, r.received_at)
    FROM public.supplier_receipts r JOIN public.stock_batches b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id JOIN public.suppliers s ON s.tenant_id = r.tenant_id AND s.id = r.supplier_id
   WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND NOT r.bonus AND NOT public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id)
   ORDER BY b.item_id, r.received_at DESC, r.id DESC;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.supplier_receipts_rules()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_on date := public.stock_local_date(NEW.tenant_id, NEW.branch_id, NEW.received_at);
  v_rules boolean := public.purchasing_rules_on(NEW.tenant_id, NEW.branch_id, NEW.received_at);
  v_med boolean := (SELECT public.stock_item_medicine(i) FROM public.stock_batches b JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
                     WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.batch_id);
  po public.purchase_orders;
BEGIN
  IF v_med AND public.supplier_cash(NEW.tenant_id, NEW.supplier_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: cash_medicine' USING ERRCODE = '42501';
  END IF;
  IF NOT v_rules THEN
    RETURN NEW;
  END IF;
  IF NEW.source_kind = 'goods_receipt' THEN
    SELECT p.* INTO po FROM public.goods_receipts g JOIN public.purchase_orders p ON p.tenant_id = g.tenant_id AND p.id = g.po_id WHERE g.tenant_id = NEW.tenant_id AND g.id = NEW.source_id;
  END IF;
  IF NOT v_med THEN
    IF po.created_by = NEW.received_by THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: orderer_receives' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.received_as <> 'pharmacist' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: pharmacist_confirms' USING ERRCODE = '42501';
  END IF;
  IF NOT public.receiving_confirmer(NEW.tenant_id, NEW.received_by, NEW.branch_id, v_on) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: confirmer_paper' USING ERRCODE = '42501';
  END IF;
  IF NOT public.supplier_licensed(NEW.tenant_id, NEW.supplier_id, v_on) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: supplier_unlicensed' USING ERRCODE = '42501';
  END IF;
  IF (po.id IS NULL OR NOT public.po_signed(po.tenant_id, po.id)
      OR NEW.bonus AND NOT EXISTS (SELECT 1 FROM public.purchase_order_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.item_id = l.item_id WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id AND l.active AND b.id = NEW.batch_id)) -- 0527: a free medicine that is not on the signed order
     AND EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.batch_id AND b.state = 'active') THEN
    PERFORM public.stock_batch_hold(NEW.batch_id, 'quarantined', 'Diterima tanpa surat pesanan yang ditandatangani Apoteker. Periksa asal barangnya dulu.');
  END IF;
  RETURN NEW;
END
$function$;
