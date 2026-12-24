-- 0230_count_review: b-stock-1
-- Repairs found in the review of 0217 (STOCK-08, STOCK-11 to STOCK-13).
--   1. A blind count also stays hidden in Persetujuan and in the list of counts, from everyone who counted a line (approval_subject, stock_count_list).
--   2. A line remembers everyone who counted it, not only the last one; none of them decides the count. A refusal is a decision too: it would show
--      the counter the system quantity before a second try.
--   3. A found batch needs a real expiry date; the reason of a mark is checked before it is written; a shorter expiry term tells no batch twice.
-- Replaced from their newest body (fn-history), the same signature, definer, search_path and grants: see the claims of b-stock-1.
ALTER TABLE "stock_count_lines" ADD COLUMN "counters" uuid[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
-- Whoever counted a line of this count, also when somebody else corrected it later. Lines from before this migration know their last counter only.
CREATE FUNCTION public.stock_count_counter(p_tenant uuid, p_count uuid, p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.stock_count_lines l WHERE l.tenant_id = p_tenant AND l.count_id = p_count AND (l.counted_by = p_staff OR p_staff = ANY (l.counters)))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_count_counter(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_count_hidden(c public.stock_counts, p_staff uuid, p_role text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.blind AND (c.state = 'draft' OR c.state IN ('pending_approval','cancelled') AND (
    p_role = 'pharmacist' OR p_staff = c.started_by
    OR public.stock_count_counter(c.tenant_id, c.id, p_staff)
    OR EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = c.tenant_id AND ap.id = c.approval_id AND ap.requested_by = p_staff)))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_count_record(p_count uuid, p_line uuid, p_counted numeric) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','manager'], 'operations', NULL);
  c public.stock_counts := public.stock_count_locked(a.tenant_id, a.branch_id, p_count);
BEGIN
  IF c.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: count submitted' USING ERRCODE = '55000';
  END IF;
  IF p_counted IS NULL OR NOT (p_counted >= 0 AND p_counted <= 1000000000 AND scale(p_counted) <= 4) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: counted quantity' USING ERRCODE = '22023';
  END IF;
  UPDATE public.stock_count_lines SET counted_qty = p_counted, counted_at = clock_timestamp(), counted_by = a.staff_id,
         counters = CASE WHEN a.staff_id = ANY (counters) THEN counters ELSE counters || a.staff_id END
   WHERE tenant_id = c.tenant_id AND count_id = c.id AND id = p_line;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: line not found' USING ERRCODE = 'P0002';
  END IF;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_count_add_batch(p_count uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','manager'], 'operations', NULL);
  c public.stock_counts := public.stock_count_locked(a.tenant_id, a.branch_id, p_count);
  b public.stock_batches;
  v_item uuid;
  v_depot uuid;
  v_expiry date;
  v_qty numeric;
  v_note text := btrim(coalesce(p ->> 'note', ''));
  v_known boolean := coalesce(p ->> 'source_known', '') = 'true';
  v_line uuid;
BEGIN
  IF c.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: count submitted' USING ERRCODE = '55000';
  END IF;
  BEGIN
    v_item := NULLIF(p ->> 'item_id', '')::uuid;
    v_depot := coalesce(NULLIF(p ->> 'depot_id', '')::uuid, public.depot_default(a.tenant_id, a.branch_id));
    v_expiry := NULLIF(p ->> 'expiry', '')::date;
    v_qty := NULLIF(p ->> 'counted', '')::numeric;
  EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: found batch' USING ERRCODE = '22023';
  END;
  IF v_expiry IS NULL OR NOT isfinite(v_expiry) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: found stock needs a readable expiry' USING ERRCODE = '22023';
  END IF;
  IF v_qty IS NULL OR NOT (v_qty > 0 AND v_qty <= 1000000000 AND scale(v_qty) <= 4) OR coalesce(p ->> 'batch_no', '') !~ '^[A-Za-z0-9][A-Za-z0-9./-]{0,39}$'
     OR length(v_note) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: found batch' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id = v_item) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.depots d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.id = v_depot AND d.active) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: depot not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO b FROM public.stock_batches x
   WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.item_id = v_item AND x.batch_no = p ->> 'batch_no' AND x.expiry = v_expiry FOR UPDATE;
  IF FOUND THEN
    IF b.state = 'recalled' THEN
      RAISE EXCEPTION 'ERR_STOCK_UNFIT: recalled' USING ERRCODE = 'P0422';
    END IF;
    IF EXISTS (SELECT 1 FROM public.batch_holdings h WHERE h.tenant_id = b.tenant_id AND h.batch_id = b.id AND h.depot_id = v_depot AND h.quantity > 0)
       OR EXISTS (SELECT 1 FROM public.stock_count_lines l JOIN public.stock_counts o ON o.tenant_id = l.tenant_id AND o.id = l.count_id
                   WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.depot_id = v_depot AND o.state IN ('draft','pending_approval')) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the batch is already on the shelf list' USING ERRCODE = '55000';
    END IF;
  ELSE
    IF NOT v_known AND a.role <> 'pharmacist' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: only a pharmacist adds a batch of unknown source' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.stock_batches (tenant_id, branch_id, item_id, batch_no, expiry, quantity)
    VALUES (a.tenant_id, a.branch_id, v_item, p ->> 'batch_no', v_expiry, 0) RETURNING * INTO b;
    IF NOT v_known THEN
      INSERT INTO public.stock_batch_holds (tenant_id, branch_id, batch_id, from_state, to_state, reason, by, "as")
      VALUES (b.tenant_id, b.branch_id, b.id, 'active', 'quarantined', 'Asal barang temuan belum diketahui', a.staff_id, a.role);
      UPDATE public.stock_batches SET state = 'quarantined', hold_reason = 'Asal barang temuan belum diketahui', held_by = a.staff_id, held_at = clock_timestamp()
       WHERE tenant_id = b.tenant_id AND id = b.id;
    END IF;
  END IF;
  INSERT INTO public.stock_count_lines (tenant_id, branch_id, count_id, item_id, batch_id, depot_id, system_qty, counted_qty, counted_at, counted_by, counters)
  VALUES (a.tenant_id, a.branch_id, c.id, v_item, b.id, v_depot, 0, v_qty, clock_timestamp(), a.staff_id, ARRAY[a.staff_id]) RETURNING id INTO v_line;
  INSERT INTO public.stock_count_line_notes (tenant_id, branch_id, count_id, line_id, note, by, "as")
  VALUES (a.tenant_id, a.branch_id, c.id, v_line, v_note, a.staff_id, a.role);
  PERFORM public.audit_append('settings_change', 'stock_count', c.id, 'success', 'stock_count_found');
  RETURN v_line;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_count_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.stock_counts;
BEGIN
  IF NEW.type <> 'stock_adjustment' OR NEW.subject_kind <> 'stock_count' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO c FROM public.stock_counts WHERE tenant_id = NEW.tenant_id AND approval_id = NEW.id AND state = 'pending_approval' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  -- 0217 (STOCK-13): whoever counted a line never decides the count.
  IF NEW.state IN ('approved','rejected') AND public.stock_count_counter(c.tenant_id, c.id, NEW.decided_by) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a counter does not decide the count' USING ERRCODE = '42501';
  END IF;
  IF NEW.state = 'approved' THEN
    PERFORM public.stock_count_check_unmoved(c);
    UPDATE public.stock_counts SET state = 'applied', closed_at = clock_timestamp() WHERE tenant_id = c.tenant_id AND id = c.id RETURNING * INTO c;
    PERFORM public.stock_count_apply(c, NEW.decided_by, NEW.decided_as);
  ELSIF NEW.state IN ('rejected','cancelled') THEN
    UPDATE public.stock_counts SET state = NEW.state, closed_at = clock_timestamp() WHERE tenant_id = c.tenant_id AND id = c.id;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_count_report(p_count uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  c public.stock_counts;
  v_to timestamptz;
BEGIN
  SELECT * INTO c FROM public.stock_counts x WHERE x.tenant_id = a.tenant_id AND x.id = p_count;
  IF NOT FOUND OR NOT public.stock_readable(c.tenant_id, c.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: count not found' USING ERRCODE = 'P0002';
  END IF;
  IF c.state IN ('draft','cancelled') OR public.stock_count_hidden(c, a.staff_id, a.role) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the count waits for its decision' USING ERRCODE = '55000';
  END IF;
  v_to := coalesce(c.closed_at, clock_timestamp());
  RETURN jsonb_build_object('id', c.id, 'state', c.state, 'blind', c.blind, 'reason', c.reason, 'threshold_pct', c.threshold_pct, 'wait_codes', to_jsonb(c.wait_codes),
    'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = c.tenant_id),
    'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = c.tenant_id AND b.id = c.branch_id),
    'started_at', c.started_at, 'submitted_at', c.submitted_at, 'closed_at', c.closed_at,
    'started_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.started_by),
    'counted_by', coalesce((SELECT jsonb_agg(DISTINCT s.display_name) FROM public.stock_count_lines l JOIN public.staff s ON s.tenant_id = l.tenant_id AND (s.id = l.counted_by OR s.id = ANY (l.counters))
                             WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id), '[]'::jsonb),
    'decided_by', (SELECT s.display_name FROM public.approvals ap JOIN public.staff s ON s.tenant_id = ap.tenant_id AND s.id = ap.decided_by WHERE ap.tenant_id = c.tenant_id AND ap.id = c.approval_id),
    'decided_at', (SELECT ap.decided_at FROM public.approvals ap WHERE ap.tenant_id = c.tenant_id AND ap.id = c.approval_id),
    'lines_total', (SELECT count(*) FROM public.stock_count_lines l WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id),
    'lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', l.id, 'name', lb.name, 'unit', i.unit, 'toxin', i.toxin, 'high_value', i.high_value, 'batch_no', b.batch_no, 'expiry', b.expiry,
               'depot', (SELECT d.name FROM public.depots d WHERE d.tenant_id = l.tenant_id AND d.id = l.depot_id),
               'system_qty', l.system_qty, 'counted_qty', l.counted_qty, 'difference', l.counted_qty - l.system_qty,
               'note', n.note, 'note_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = l.tenant_id AND s.id = n.by)) ORDER BY lb.name, b.expiry, l.id)
        FROM public.stock_count_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
        JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
        LEFT JOIN LATERAL (SELECT x.note, x.by FROM public.stock_count_line_notes x WHERE x.tenant_id = l.tenant_id AND x.line_id = l.id ORDER BY x.at DESC, x.id DESC LIMIT 1) n ON true
       WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id AND l.counted_qty <> l.system_qty), '[]'::jsonb),
    'shortage_from', public.stock_local_date(c.tenant_id, c.branch_id, v_to - interval '3 months'),
    'shortage_to', public.stock_local_date(c.tenant_id, c.branch_id, v_to),
    'shortages', coalesce((
      SELECT jsonb_agg(jsonb_build_object('item_id', x.item_id, 'name', lb.name, 'unit', i.unit, 'quantity', x.q, 'counts', x.n) ORDER BY lb.name, x.item_id)
        FROM (SELECT l.item_id, sum(l.system_qty - l.counted_qty) AS q, count(DISTINCT k.id) AS n
                FROM public.stock_counts k JOIN public.stock_count_lines l ON l.tenant_id = k.tenant_id AND l.count_id = k.id
               WHERE k.tenant_id = c.tenant_id AND k.branch_id = c.branch_id AND k.state = 'applied' AND l.counted_qty < l.system_qty
                 AND k.closed_at > v_to - interval '3 months' AND k.closed_at <= v_to
               GROUP BY l.item_id) x
        JOIN public.stock_items i ON i.tenant_id = c.tenant_id AND i.id = x.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_count_list(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
BEGIN
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', c.id, 'state', c.state, 'blind', c.blind, 'started_at', c.started_at, 'started_as', c.started_as,
             'started_by_name', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = c.tenant_id AND st.id = c.started_by),
             'lines', (SELECT count(*) FROM public.stock_count_lines l WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id),
             'counted', (SELECT count(*) FROM public.stock_count_lines l WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id AND l.counted_qty IS NOT NULL),
             'hidden', h.hidden, 'exceeds', CASE WHEN NOT h.hidden THEN c.exceeds END, 'approval_id', c.approval_id, 'submitted_at', c.submitted_at, 'closed_at', c.closed_at) ORDER BY c.started_at DESC, c.id)
      FROM public.stock_counts c CROSS JOIN LATERAL (SELECT public.stock_count_hidden(c, a.staff_id, a.role) AS hidden) h
     WHERE c.tenant_id = a.tenant_id AND c.branch_id = v_branch
       AND (c.state IN ('draft','pending_approval') OR c.started_at > clock_timestamp() - interval '60 days')), '[]'::jsonb);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.approval_subject(p_approval uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  ap public.approvals;
  v_at timestamptz;
  v jsonb;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT x.* INTO ap FROM public.approvals x JOIN public.approval_types t ON t.key = x.type
   WHERE x.tenant_id = a.tenant_id AND x.id = p_approval
     AND (x.requested_by = a.staff_id
          OR a.role = ANY (t.approver_roles)
             AND (a.role = 'owner' OR public.app_branch_allowed(x.branch_id) OR a.role = 'facility_head' AND public.approval_is_tenant_setting_draft(x.tenant_id, x.id)));
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  CASE ap.subject_kind
    WHEN 'purchase_order_request' THEN
      -- as asked, never the draft of today; `previous` is the last one the owner decided (one withdrawn by an edit was never decided);
      -- prices for cost readers only, so not for its requester in another role or at another branch
      SELECT jsonb_build_object('po_id', po.id, 'number', po.number, 'supplier', s.name, 'expected_date', r.expected_date, 'note', r.note, 'po_state', po.state,
               'amount', r.amount, 'owner_from', r.owner_from, 'request_state', r.state,
               'lines', (SELECT jsonb_agg(l || jsonb_build_object('name', lb.name, 'unit', i.unit) ORDER BY lb.name, i.id)
                           FROM jsonb_array_elements(r.lines) l JOIN public.stock_items i ON i.tenant_id = r.tenant_id AND i.id = (l ->> 'item_id')::uuid
                           CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb),
               'previous', (SELECT jsonb_build_object('state', p.state, 'amount', p.amount, 'expected_date', p.expected_date, 'note', p.note,
                                     'lines', (SELECT jsonb_agg(l || jsonb_build_object('name', lb.name, 'unit', i.unit) ORDER BY lb.name, i.id)
                                                 FROM jsonb_array_elements(p.lines) l JOIN public.stock_items i ON i.tenant_id = p.tenant_id AND i.id = (l ->> 'item_id')::uuid
                                                 CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb))
                              FROM public.purchase_order_requests p WHERE p.tenant_id = r.tenant_id AND p.po_id = r.po_id AND p.state IN ('superseded','rejected')
                               AND (p.requested_at, p.id) < (r.requested_at, r.id)
                             ORDER BY p.requested_at DESC, p.id DESC LIMIT 1))
        INTO v FROM public.purchase_order_requests r JOIN public.purchase_orders po ON po.tenant_id = r.tenant_id AND po.id = r.po_id
        JOIN public.suppliers s ON s.tenant_id = po.tenant_id AND s.id = po.supplier_id
       WHERE r.tenant_id = ap.tenant_id AND r.id = ap.subject_id AND r.approval_id = ap.id AND public.stock_cost_readable(r.tenant_id, r.branch_id);
    WHEN 'stock_count' THEN
      -- the blind count of stock_count_get: `hidden` for whoever counted, no line and no difference then; `counter` never decides it
      -- valued as a disposal is (0165): the last unit cost of the item at the branch; the value for cost readers only (stock_cost_readable)
      SELECT jsonb_build_object('count_id', c.id, 'started_at', c.started_at, 'threshold_pct', c.threshold_pct, 'total', count(l.id), 'blind', c.blind, 'hidden', h.hidden,
               'counter', public.stock_count_counter(c.tenant_id, c.id, a.staff_id),
               'lines', CASE WHEN h.hidden THEN '[]'::jsonb ELSE coalesce(jsonb_agg(jsonb_build_object('name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry, 'depot', dp.name,
                          'system_qty', l.system_qty, 'counted_qty', l.counted_qty, 'uncosted', sc.last_unit_cost IS NULL,
                          'value', CASE WHEN public.stock_cost_readable(c.tenant_id, c.branch_id) THEN round((l.counted_qty - l.system_qty) * sc.last_unit_cost)::bigint END)
                          ORDER BY lb.name, b.expiry, l.id) FILTER (WHERE l.counted_qty <> l.system_qty), '[]'::jsonb) END)
        INTO v FROM public.stock_counts c CROSS JOIN LATERAL (SELECT public.stock_count_hidden(c, a.staff_id, a.role) AS hidden) h
        JOIN public.stock_count_lines l ON l.tenant_id = c.tenant_id AND l.count_id = c.id
        JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
        LEFT JOIN public.depots dp ON dp.tenant_id = l.tenant_id AND dp.id = l.depot_id
        LEFT JOIN public.stock_costs sc ON sc.tenant_id = c.tenant_id AND sc.branch_id = c.branch_id AND sc.item_id = l.item_id
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id GROUP BY c.tenant_id, c.id, c.blind, c.started_at, c.threshold_pct, h.hidden;
    WHEN 'stock_disposal' THEN
      SELECT jsonb_build_object('item_id', d.item_id, 'name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry, 'quantity', d.quantity,
               'batch_qty', b.quantity, 'cause', d.cause, 'vial', d.vial_id IS NOT NULL, 'owner_level', d.level = 'owner',
               'uncosted', NOT EXISTS (SELECT 1 FROM public.stock_costs sc WHERE sc.tenant_id = d.tenant_id AND sc.branch_id = d.branch_id AND sc.item_id = d.item_id AND sc.last_unit_cost IS NOT NULL),
               'witness', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.witness_id),
               'depot', (SELECT dp.name FROM public.depots dp WHERE dp.tenant_id = d.tenant_id AND dp.id = d.depot_id))
        INTO v FROM public.stock_disposals d JOIN public.stock_batches b ON b.tenant_id = d.tenant_id AND b.id = d.batch_id
        JOIN public.stock_items i ON i.tenant_id = d.tenant_id AND i.id = d.item_id CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE d.tenant_id = ap.tenant_id AND d.id = ap.subject_id AND d.approval_id = ap.id;
    WHEN 'invoice' THEN
      SELECT jsonb_build_object('invoice_id', i.id, 'number', i.number, 'issued_at', i.issued_at, 'items', count(l.id), 'total', coalesce(sum(l.line_total), 0),
               'paid', coalesce(sum(public.kasir_line_paid(l.tenant_id, l.id)), 0))
        INTO v FROM public.invoices i LEFT JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
       WHERE i.tenant_id = ap.tenant_id AND i.id = ap.subject_id GROUP BY i.id, i.number, i.issued_at;
    WHEN 'invoice_line' THEN
      SELECT jsonb_build_object('invoice_id', i.id, 'number', i.number, 'item', cv.name, 'quantity', l.quantity, 'gross', l.unit_price * l.quantity)
        INTO v FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
        JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
       WHERE l.tenant_id = ap.tenant_id AND l.id = ap.subject_id AND l.discount_approval_id = ap.id;
    WHEN 'refund' THEN
      SELECT jsonb_build_object('refund_id', r.id, 'number', i.number, 'item', cv.name, 'line_total', l.line_total,
               -- the patient's money left on this item, other waiting refunds taken off (as refund_request counts its room)
               'held', public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id) + CASE WHEN r.state IN ('requested','approved') THEN r.amount ELSE 0 END)
        INTO v FROM public.refunds r JOIN public.invoices i ON i.tenant_id = r.tenant_id AND i.id = r.invoice_id
        JOIN public.invoice_lines l ON l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id
        JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
       WHERE r.tenant_id = ap.tenant_id AND r.id = ap.subject_id AND r.approval_id = ap.id;
    WHEN 'receivable' THEN
      SELECT jsonb_build_object('receivable_id', r.id, 'amount', r.amount, 'collected', r.collected_amount, 'created_at', r.created_at)
        INTO v FROM public.receivables r WHERE r.tenant_id = ap.tenant_id AND r.id = ap.subject_id;
    WHEN 'cash_shift_count' THEN
      SELECT jsonb_build_object('shift_id', c.shift_id, 'opened_at', s.opened_at, 'counted', c.counted_cash, 'expected', c.expected_cash, 'threshold', c.threshold,
               -- 0197: the shift's first, blind count when it differed and this request came with the recount
               'first', (SELECT f.counted_cash FROM public.cash_shift_counts f WHERE f.tenant_id = c.tenant_id AND f.shift_id = c.shift_id AND f.seq = 1 AND f.approval_id IS NULL AND f.id <> c.id AND f.counted_cash <> f.expected_cash),
               'cashier', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = s.tenant_id AND st.id = s.cashier_id))
        INTO v FROM public.cash_shift_counts c JOIN public.cash_shifts s ON s.tenant_id = c.tenant_id AND s.id = c.shift_id
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    WHEN 'payout_batch' THEN
      SELECT jsonb_build_object('batch_id', b.id, 'period', b.period_key, 'recipients', count(l.id), 'gross', coalesce(sum(l.gross), 0),
               'adjustments', coalesce(sum(l.adjustments), 0), 'net', coalesce(sum(l.net_payable), 0),
               'previous', (SELECT jsonb_build_object('period', p.period_key, 'net', (SELECT coalesce(sum(pl.net_payable), 0) FROM public.payout_batch_lines pl WHERE pl.tenant_id = p.tenant_id AND pl.batch_id = p.id))
                              FROM public.payout_batches p WHERE p.tenant_id = b.tenant_id AND p.period_key < b.period_key AND p.state IN ('approved','paid')
                             ORDER BY p.period_key DESC LIMIT 1))
        INTO v FROM public.payout_batches b LEFT JOIN public.payout_batch_lines l ON l.tenant_id = b.tenant_id AND l.batch_id = b.id
       WHERE b.tenant_id = ap.tenant_id AND b.id = ap.subject_id GROUP BY b.tenant_id, b.id, b.period_key;
    WHEN 'commission_sale_attribution' THEN
      SELECT jsonb_build_object('invoice_id', i.id, 'number', i.number, 'closing', cn.display_name, 'guiding', gn.display_name, 'closing_before', co.display_name, 'guiding_before', go.display_name)
        INTO v FROM public.commission_sale_attributions n JOIN public.invoices i ON i.tenant_id = n.tenant_id AND i.id = n.invoice_id
        LEFT JOIN LATERAL (SELECT * FROM public.commission_sale_attributions o WHERE o.tenant_id = n.tenant_id AND o.invoice_id = n.invoice_id AND o.id <> n.id
                              AND (n.state = 'pending_approval' AND o.state = 'active' OR n.state <> 'pending_approval' AND o.state IN ('active','superseded') AND o.attributed_at < n.attributed_at)
                            ORDER BY o.attributed_at DESC, o.id DESC LIMIT 1) o ON true
        LEFT JOIN public.staff cn ON cn.tenant_id = n.tenant_id AND cn.id = n.closing_bc_staff_id LEFT JOIN public.staff gn ON gn.tenant_id = n.tenant_id AND gn.id = n.guiding_bc_staff_id
        LEFT JOIN public.staff co ON co.tenant_id = n.tenant_id AND co.id = o.closing_bc_staff_id LEFT JOIN public.staff go ON go.tenant_id = n.tenant_id AND go.id = o.guiding_bc_staff_id
       WHERE n.tenant_id = ap.tenant_id AND n.id = ap.subject_id AND n.approval_id = ap.id;
    WHEN 'guiding_bc_assignment' THEN
      SELECT jsonb_build_object('patient_id', cp.patient_id, 'guiding', gn.display_name, 'guiding_before', go.display_name)
        INTO v FROM public.guiding_bc_assignments n JOIN public.care_plans cp ON cp.tenant_id = n.tenant_id AND cp.id = n.care_plan_id
        LEFT JOIN LATERAL (SELECT * FROM public.guiding_bc_assignments o WHERE o.tenant_id = n.tenant_id AND o.care_plan_id = n.care_plan_id AND o.id <> n.id
                              AND (n.state = 'pending_approval' AND o.state = 'active' OR n.state <> 'pending_approval' AND o.state IN ('active','superseded') AND o.assigned_at < n.assigned_at)
                            ORDER BY o.assigned_at DESC, o.id DESC LIMIT 1) o ON true
        LEFT JOIN public.staff gn ON gn.tenant_id = n.tenant_id AND gn.id = n.staff_id LEFT JOIN public.staff go ON go.tenant_id = n.tenant_id AND go.id = o.staff_id
       WHERE n.tenant_id = ap.tenant_id AND n.id = ap.subject_id AND n.approval_id = ap.id;
    WHEN 'setting_version' THEN
      SELECT CASE WHEN x.state IN ('active','superseded') THEN x.effective_from - interval '1 microsecond' ELSE coalesce(ap.decided_at, clock_timestamp()) END
        INTO v_at FROM public.setting_versions x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.subject_id;
      SELECT jsonb_build_object('key', x.key, 'branch_id', x.branch_id, 'value', x.value, 'before', public.setting_value_at(x.key, x.branch_id, v_at))
        INTO v FROM public.setting_versions x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.subject_id AND x.approval_id = ap.id;
    WHEN 'letter_correction' THEN
      SELECT jsonb_build_object('letter_id', c.letter_id) INTO v FROM public.medical_letter_corrections c
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    ELSE
      RETURN NULL;
  END CASE;
  RETURN v || jsonb_build_object('kind', ap.subject_kind);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_item_save(p_item uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing','admin_pusat'], 'configuration', NULL);
  i public.stock_items;
  v_cat uuid;
  v_id uuid;
  v_vial numeric;
  v_hours integer;
  v_pack numeric;
  v_toxin boolean;
  v_high boolean;
  v_why text := NULLIF(btrim(p ->> 'mark_reason'), '');
  v_m record;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: item' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_vial := NULLIF(p ->> 'vial_size', '')::numeric;
    v_hours := NULLIF(p ->> 'opened_use_hours', '')::integer;
    v_pack := NULLIF(p ->> 'pack_size', '')::numeric;
    v_toxin := (p ->> 'toxin')::boolean;
    v_high := (p ->> 'high_value')::boolean;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: vial' USING ERRCODE = '22023';
  END;
  -- the check of stock_item_marks, before anything is written (a removal without any reason is refused below)
  IF v_why IS NOT NULL AND length(v_why) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: mark_reason' USING ERRCODE = '22023';
  END IF;
  IF p_item IS NULL THEN
    v_cat := NULLIF(p ->> 'catalog_item_id', '')::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = a.tenant_id AND ci.id = v_cat AND ci.kind IN ('material','product')
                     AND EXISTS (SELECT 1 FROM public.catalog_versions cv WHERE cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active')) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: catalog item not found' USING ERRCODE = 'P0002';
    END IF;
    BEGIN
      INSERT INTO public.stock_items (tenant_id, catalog_item_id, unit, vial_size, opened_use_hours, storage, registration_no, high_value, active, created_by, updated_by,
                                      purchase_unit, pack_size, toxin, patient_use)
      VALUES (a.tenant_id, v_cat, btrim(p ->> 'unit'), v_vial, v_hours, coalesce(p ->> 'storage', 'ruang'), NULLIF(btrim(p ->> 'registration_no'), ''),
              coalesce(v_high, false), coalesce((p ->> 'active')::boolean, true), a.staff_id, a.staff_id,
              NULLIF(btrim(p ->> 'purchase_unit'), ''), v_pack, coalesce(v_toxin, false), NULLIF(p ->> 'patient_use', ''))
      RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: the catalog item already has a stock item' USING ERRCODE = '23505';
              WHEN check_violation OR not_null_violation OR invalid_text_representation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: item' USING ERRCODE = '22023';
    END;
    PERFORM public.audit_append('settings_change', 'stock_item', v_id, 'success', 'stock_item_created');
  ELSE
    SELECT * INTO i FROM public.stock_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
    END IF;
    -- 0217: a key the caller does not send keeps its value. A mark is only removed with a reason (STOCK-12).
    v_toxin := coalesce(v_toxin, i.toxin);
    v_high := coalesce(v_high, i.high_value);
    IF (i.toxin AND NOT v_toxin OR i.high_value AND NOT v_high) AND length(coalesce(v_why, '')) NOT BETWEEN 3 AND 300 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: mark_reason' USING ERRCODE = '22023';
    END IF;
    BEGIN
      UPDATE public.stock_items SET unit = btrim(p ->> 'unit'), vial_size = v_vial, opened_use_hours = v_hours, storage = coalesce(p ->> 'storage', 'ruang'),
             registration_no = NULLIF(btrim(p ->> 'registration_no'), ''), high_value = v_high, toxin = v_toxin,
             purchase_unit = CASE WHEN p ? 'purchase_unit' THEN NULLIF(btrim(p ->> 'purchase_unit'), '') ELSE i.purchase_unit END,
             pack_size = CASE WHEN p ? 'pack_size' THEN v_pack ELSE i.pack_size END,
             patient_use = CASE WHEN p ? 'patient_use' THEN NULLIF(p ->> 'patient_use', '') ELSE i.patient_use END,
             active = coalesce((p ->> 'active')::boolean, true), updated_by = a.staff_id, updated_at = clock_timestamp()
       WHERE tenant_id = i.tenant_id AND id = i.id;
    EXCEPTION WHEN check_violation OR not_null_violation OR invalid_text_representation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: item' USING ERRCODE = '22023';
    END;
    v_id := i.id;
    PERFORM public.audit_append('settings_change', 'stock_item', v_id, 'success', 'stock_item_updated');
  END IF;
  -- 0217 (STOCK-12): the history of the two marks; a removal is told to the manager of every branch (an item belongs to the clinic).
  FOR v_m IN SELECT x.mark, x.now_on FROM (VALUES ('toxin', coalesce(i.toxin, false), coalesce(v_toxin, false)), ('high_value', coalesce(i.high_value, false), coalesce(v_high, false))) x(mark, was_on, now_on)
              WHERE x.was_on <> x.now_on LOOP
    INSERT INTO public.stock_item_marks (tenant_id, item_id, mark, active, reason, by, "as")
    VALUES (a.tenant_id, v_id, v_m.mark, v_m.now_on, v_why, a.staff_id, a.role);
    IF NOT v_m.now_on THEN
      PERFORM public.audit_append('settings_change', 'stock_item', v_id, 'success', 'stock_mark_removed');
      INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
      SELECT a.tenant_id, 'stock_mark_removed', 'manager', b.id, 'stock_item', v_id FROM public.branches b WHERE b.tenant_id = a.tenant_id;
    END IF;
  END LOOP;
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_alert_scan_tenant(p_tenant uuid, p_at timestamptz DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_at timestamptz;
  v_sent integer := 0;
  f record;
  v_id uuid;
  v_low uuid;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'stock_alert_scan_tenant runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenants_registry r WHERE r.id = p_tenant AND r.lifecycle_state IN ('onboarding','live','suspended')) THEN
    RETURN 0;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  v_at := coalesce(p_at, clock_timestamp()); -- after the lock: a scan that waited sees the stock of now
  UPDATE public.stock_alerts x SET resolved_at = v_at
   WHERE x.tenant_id = p_tenant AND x.kind = 'low' AND x.resolved_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.stock_alert_facts(p_tenant, v_at) l WHERE l.kind = 'low' AND l.branch_id = x.branch_id AND l.item_id = x.item_id);
  UPDATE public.stock_alerts x SET resolved_at = v_at
   WHERE x.tenant_id = p_tenant AND x.kind = 'empty' AND x.resolved_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.stock_alert_facts(p_tenant, v_at) l WHERE l.kind = 'low' AND l.branch_id = x.branch_id AND l.item_id = x.item_id AND l.quantity = 0);
  FOR f IN SELECT * FROM public.stock_alert_facts(p_tenant, v_at) x ORDER BY x.kind, x.branch_id, x.item_id, x.batch_id, x.vial_id LOOP
    CONTINUE WHEN f.kind = 'near_expiry' AND EXISTS (
      SELECT 1 FROM public.stock_alerts o WHERE o.tenant_id = p_tenant AND o.kind = 'near_expiry' AND o.batch_id = f.batch_id AND (o.threshold_days <= f.threshold_days OR f.threshold_days > 90 AND o.threshold_days > 90)); -- the first step is told once, whatever term it had
    v_id := NULL;
    INSERT INTO public.stock_alerts (tenant_id, branch_id, kind, item_id, batch_id, vial_id, threshold_qty, threshold_days, alerted_at)
    VALUES (p_tenant, f.branch_id, f.kind, f.item_id, f.batch_id, f.vial_id, f.threshold_qty, f.threshold_days, v_at)
    ON CONFLICT DO NOTHING RETURNING id INTO v_id;
    v_low := v_id;
    IF f.kind = 'low' AND f.quantity = 0 THEN
      -- 0217 (STOCK-10): one more message at zero; an item first seen at zero gets this one instead of the low one, not both.
      v_id := NULL;
      INSERT INTO public.stock_alerts (tenant_id, branch_id, kind, item_id, threshold_qty, alerted_at)
      VALUES (p_tenant, f.branch_id, 'empty', f.item_id, f.threshold_qty, v_at)
      ON CONFLICT DO NOTHING RETURNING id INTO v_id;
      f.kind := CASE WHEN v_id IS NULL THEN 'low' ELSE 'empty' END;
      v_id := coalesce(v_id, v_low);
    END IF;
    CONTINUE WHEN v_id IS NULL;
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
    SELECT p_tenant, t.key, r.role, f.branch_id, 'stock_alert', v_id
      FROM public.notification_types t CROSS JOIN LATERAL (
             SELECT unnest(t.recipient_roles) AS role
             UNION -- 0217 (STOCK-10): the manager too on a day without a pharmacist
             SELECT 'manager' WHERE NOT public.stock_pharmacist_there(p_tenant, f.branch_id, v_at)) AS r
     WHERE t.key = CASE f.kind WHEN 'vial_lapsed' THEN 'stock_vial_lapsed' ELSE 'stock_' || f.kind END;
    v_sent := v_sent + 1;
  END LOOP;
  RETURN v_sent;
END
$$;
