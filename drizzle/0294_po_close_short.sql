-- 0294_po_close_short: d-goods
-- Tutup PO: a supplier that will not send the rest leaves a purchase order "partially received" for good, so it stays among the open orders of
-- every home page. The order is closed with a reason: state 'received' with closed_short_*. A reversed receipt opens it again (0234) and clears them.
ALTER TABLE public.purchase_orders
  ADD COLUMN closed_short_at timestamp with time zone,
  ADD COLUMN closed_short_by uuid,
  ADD COLUMN closed_short_reason text;
--> statement-breakpoint
ALTER TABLE public.purchase_orders ADD CONSTRAINT purchase_orders_closed_short_check CHECK (
  (closed_short_at IS NULL) = (closed_short_by IS NULL) AND (closed_short_at IS NULL) = (closed_short_reason IS NULL)
  AND (closed_short_at IS NULL OR state = 'received') AND (closed_short_reason IS NULL OR length(btrim(closed_short_reason)) BETWEEN 3 AND 300));
--> statement-breakpoint
ALTER TABLE public.purchase_orders ADD CONSTRAINT purchase_orders_closed_short_by_fk FOREIGN KEY (tenant_id, closed_short_by) REFERENCES public.staff (tenant_id, id) ON DELETE RESTRICT;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.purchase_orders_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_back boolean := false;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'purchase orders are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'draft' THEN
      RAISE EXCEPTION 'a purchase order opens as a draft' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- 0234: a reversed receipt opens the order again, to exactly what its lines say
  v_back := OLD.state IN ('partially_received','received') AND NEW.state IN ('sent','partially_received')
    AND EXISTS (SELECT 1 FROM public.goods_receipts g JOIN public.goods_receipt_reversals x ON x.tenant_id = g.tenant_id AND x.receipt_id = g.id WHERE g.tenant_id = NEW.tenant_id AND g.po_id = NEW.id)
    AND (NEW.state = 'partially_received') = EXISTS (SELECT 1 FROM public.purchase_order_lines l WHERE l.tenant_id = NEW.tenant_id AND l.po_id = NEW.id AND l.received_qty > 0)
    AND EXISTS (SELECT 1 FROM public.purchase_order_lines l WHERE l.tenant_id = NEW.tenant_id AND l.po_id = NEW.id AND l.active AND l.received_qty < l.ordered_qty);
  -- 0294: closed short only when a partly received order is closed; open again, it is not closed any more
  IF NEW.state <> 'received' THEN
    NEW.closed_short_at := NULL; NEW.closed_short_by := NULL; NEW.closed_short_reason := NULL;
  ELSIF (NEW.closed_short_at, NEW.closed_short_by, NEW.closed_short_reason) IS DISTINCT FROM (OLD.closed_short_at, OLD.closed_short_by, OLD.closed_short_reason)
     AND (OLD.state <> 'partially_received' OR NOT EXISTS (SELECT 1 FROM public.purchase_order_lines l WHERE l.tenant_id = NEW.tenant_id AND l.po_id = NEW.id AND l.active AND l.received_qty < l.ordered_qty)) THEN
    RAISE EXCEPTION 'only a partly received purchase order is closed short' USING ERRCODE = '42501';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.supplier_id, NEW.number, NEW.command_key, NEW.created_at, NEW.created_by)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.supplier_id, OLD.number, OLD.command_key, OLD.created_at, OLD.created_by)
     OR OLD.state = 'cancelled' OR OLD.state = 'received' AND NOT v_back
     OR OLD.state <> 'draft' AND (NEW.expected_date, NEW.note) IS DISTINCT FROM (OLD.expected_date, OLD.note)
     OR NOT (OLD.state = 'draft' AND NEW.state IN ('draft','sent','cancelled')
             OR OLD.state IN ('sent','partially_received') AND NEW.state IN ('partially_received','received')
             OR OLD.state = 'sent' AND NEW.state = 'cancelled' OR v_back)
     OR NEW.state = 'cancelled' AND EXISTS (SELECT 1 FROM public.purchase_order_lines l WHERE l.tenant_id = NEW.tenant_id AND l.po_id = NEW.id AND l.received_qty > 0) THEN
    RAISE EXCEPTION 'a purchase order moves draft → sent → received, or is cancelled before any receipt' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.po_transition(p_po uuid, p_action text, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  -- the actor lock first, before any row is read (review 2665ab81 P1-1); a manager's PO of another branch is not found
  a record := public.stock_actor(ARRAY['purchasing','admin_pusat','owner','manager'], 'operations', NULL);
  po public.purchase_orders := public.po_locked(a.tenant_id, a.branch_id, p_po);
BEGIN
  IF p_action = 'send' THEN
    IF po.state <> 'draft' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: purchase order %', po.state USING ERRCODE = '55000';
    END IF;
    UPDATE public.purchase_orders SET state = 'sent', sent_at = clock_timestamp() WHERE tenant_id = po.tenant_id AND id = po.id;
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (po.branch_id, 'PurchaseOrderSent', 'purchase_order', po.id, jsonb_build_object('purchase_order_id', po.id));
  ELSIF p_action = 'cancel' THEN
    IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
    END IF;
    IF po.state NOT IN ('draft','sent') OR EXISTS (SELECT 1 FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id AND l.received_qty > 0) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: purchase order %', po.state USING ERRCODE = '55000';
    END IF;
    UPDATE public.purchase_orders SET state = 'cancelled', cancelled_at = clock_timestamp(), cancel_reason = btrim(p_reason) WHERE tenant_id = po.tenant_id AND id = po.id;
  ELSIF p_action = 'close' THEN
    IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
    END IF;
    -- a prepared receipt still waits for the pharmacist: it is confirmed or closed first
    IF EXISTS (SELECT 1 FROM public.goods_receipt_drafts d WHERE d.tenant_id = po.tenant_id AND d.po_id = po.id AND d.closed_at IS NULL) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: receipt_waits' USING ERRCODE = '55000';
    END IF;
    IF po.state <> 'partially_received' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: purchase order %', po.state USING ERRCODE = '55000';
    END IF;
    UPDATE public.purchase_orders SET state = 'received', closed_short_at = clock_timestamp(), closed_short_by = a.staff_id, closed_short_reason = btrim(p_reason)
     WHERE tenant_id = po.tenant_id AND id = po.id;
  ELSE
    RAISE EXCEPTION 'ERR_INVALID_INPUT: action' USING ERRCODE = '22023';
  END IF;
  PERFORM public.audit_append('settings_change', 'purchase_order', po.id, 'success', 'po_' || p_action);
END
$function$;
--> statement-breakpoint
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
                    'active', l.active, 'unit_price', CASE WHEN public.stock_cost_readable(po.tenant_id, po.branch_id) THEN l.unit_price END) ORDER BY lb.name, l.id)
             FROM public.purchase_order_lines l JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
             CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
            WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id), '[]'::jsonb)) ELSE '{}'::jsonb END
$function$;
