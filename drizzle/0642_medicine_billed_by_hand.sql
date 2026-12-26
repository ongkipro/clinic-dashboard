-- 0642_medicine_billed_by_hand: a prescription medicine whose bill line does not name it. The cashier's command now names it (issueKasirInvoice); what still stands
-- without its name (billed before the prescription, or in parts) counted as finished work, the journal waited for a name, and finance could not give one: Produk
-- Belum Ditagih held products of the patient's choice only. Now it holds the medicine too, with the same rules: finance names the line, the sale and the cost follow once.
-- A pick-up, a repeat and Jual Cepat have a bill line of their own and never come here.
CREATE OR REPLACE FUNCTION public.handover_open(p_tenant uuid, p_dispensing uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.id = p_dispensing AND d.state = 'handed' AND (d.selection_item_id IS NOT NULL OR d.prescription_item_id IS NOT NULL AND d.invoice_line_id IS NULL)
    -- the lines of this product by their key, then the bill of each
    AND NOT EXISTS (SELECT 1 FROM (SELECT l.invoice_id FROM public.invoice_lines l WHERE l.tenant_id = d.tenant_id AND l.selection_item_id = d.selection_item_id
                                   UNION ALL SELECT l.invoice_id FROM public.invoice_lines l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id OFFSET 0) x
                     WHERE (SELECT i.state FROM public.invoices i WHERE i.tenant_id = d.tenant_id AND i.id = x.invoice_id) = 'issued')
    AND NOT public.dispensing_covered(d.tenant_id, d.id)) -- inside a package or a treatment: its cost is booked already
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.handover_lines(p_tenant uuid, p_dispensing uuid) RETURNS TABLE (line_id uuid, number text, issued_at timestamptz, quantity integer)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT l.id, i.number, i.issued_at, l.quantity
    FROM public.dispensings d LEFT JOIN public.selection_items si ON si.tenant_id = d.tenant_id AND si.id = d.selection_item_id
    LEFT JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
    JOIN public.stock_items st ON st.tenant_id = d.tenant_id AND st.id = d.stock_item_id
    JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.item_id = coalesce(cv.item_id, st.catalog_item_id) JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
   WHERE d.tenant_id = p_tenant AND d.id = p_dispensing AND i.state = 'issued' AND i.patient_id IS NOT NULL
     AND public.patient_canonical(i.tenant_id, i.patient_id) = public.patient_canonical(d.tenant_id, d.patient_id)
     AND l.selection_item_id IS NULL AND l.dispensing_id IS NULL AND NOT public.line_undone(l)
     AND NOT EXISTS (SELECT 1 FROM public.dispensings o WHERE o.tenant_id = l.tenant_id AND o.invoice_line_id = l.id)
     AND NOT EXISTS (SELECT 1 FROM public.handover_settlements s WHERE s.tenant_id = l.tenant_id AND s.invoice_line_id = l.id AND s.state IN ('pending','posted'))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.handover_settle(p_key text, p_dispensing uuid, p_cause text, p_note text, p_line uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['finance']);
  d public.dispensings;
  v_id uuid := public.uuid_generate_v7();
  v_note text := btrim(coalesce(p_note, ''));
  v_cost bigint;
  v_approval uuid;
BEGIN
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR coalesce(p_cause, '') NOT IN ('billed_unlinked','never_billed','partial_unit','free_or_lost') OR length(v_note) NOT BETWEEN 10 AND 500
     OR p_cause = 'billed_unlinked' AND p_line IS NULL OR p_cause IN ('never_billed','free_or_lost') AND p_line IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: settlement' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO d FROM public.dispensings x WHERE x.tenant_id = a.tenant_id AND x.id = p_dispensing FOR UPDATE;
  IF d.id IS NULL OR d.state <> 'handed' OR d.selection_item_id IS NULL AND (d.prescription_item_id IS NULL OR d.invoice_line_id IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: hand-over not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.handover_settlements s WHERE s.tenant_id = d.tenant_id AND s.dispensing_id = d.id AND s.state IN ('pending','posted')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_settled' USING ERRCODE = '55000';
  END IF;
  IF NOT public.handover_open(d.tenant_id, d.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_billed' USING ERRCODE = '55000';
  END IF;
  IF p_cause = 'never_billed' AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = d.tenant_id AND v.id = d.visit_id AND v.closed_at IS NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_open' USING ERRCODE = '55000'; -- it can still be billed normally
  END IF;
  IF p_cause = 'partial_unit' AND d.quantity = trunc(d.quantity) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: whole_units' USING ERRCODE = '22023';
  END IF;
  IF p_line IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.handover_lines(d.tenant_id, d.id) l WHERE l.line_id = p_line) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: bill_line' USING ERRCODE = '22023';
  END IF;
  v_cost := public.handover_cost(d.tenant_id, d.id);
  IF p_cause = 'free_or_lost' THEN
    v_approval := public.approval_request('handover_settlement', 'handover_settlement', v_id, v_note, d.branch_id, v_cost);
  END IF;
  BEGIN
    INSERT INTO public.handover_settlements (id, tenant_id, branch_id, dispensing_id, cause, note, invoice_line_id, cost, state, approval_id, command_key, requested_by, closed_at)
    VALUES (v_id, d.tenant_id, d.branch_id, d.id, p_cause, v_note, p_line, v_cost, CASE WHEN v_approval IS NULL THEN 'posted' ELSE 'pending' END, v_approval, p_key, a.staff_id,
            CASE WHEN v_approval IS NULL THEN clock_timestamp() END);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a settlement with this key exists' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('money_correction', 'handover_settlement', v_id, 'success', CASE WHEN v_approval IS NULL THEN 'handover_settled' ELSE 'handover_settlement_requested' END);
  IF v_approval IS NULL THEN
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (d.branch_id, 'HandoverSettled', 'handover_settlement', v_id, jsonb_build_object('settlement_id', v_id));
  END IF;
  RETURN jsonb_build_object('settlement_id', v_id, 'approval_id', v_approval, 'state', CASE WHEN v_approval IS NULL THEN 'posted' ELSE 'pending' END);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_handover_list(p_from date, p_to date, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']);
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  IF p_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch' USING ERRCODE = 'P0002';
  END IF;
  RETURN (
    WITH h AS (
      SELECT d.id, d.branch_id, d.visit_id, d.handed_at, d.quantity, coalesce(cv.name, public.pharmacy_item_name(d.tenant_id, d.stock_item_id) ->> 'name') AS name, s.state AS settlement, s.cause, s.note, s.cost, s.closed_at, s.requested_by, s.invoice_line_id
        FROM public.dispensings d LEFT JOIN public.selection_items si ON si.tenant_id = d.tenant_id AND si.id = d.selection_item_id
        LEFT JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
        LEFT JOIN public.handover_settlements s ON s.tenant_id = d.tenant_id AND s.dispensing_id = d.id AND s.state IN ('pending','posted')
       WHERE d.tenant_id = a.tenant_id AND d.state = 'handed' AND (p_branch IS NULL OR d.branch_id = p_branch)
         AND public.tax_local_date(d.tenant_id, d.handed_at, d.branch_id) BETWEEN p_from AND p_to
         AND (s.id IS NOT NULL OR public.handover_open(d.tenant_id, d.id)))
    SELECT jsonb_build_object('can_settle', a.role = 'finance',
      'open', coalesce((SELECT jsonb_agg(jsonb_build_object('dispensing_id', h.id, 'branch_id', h.branch_id, 'handed_at', h.handed_at, 'name', h.name, 'quantity', h.quantity,
                          'fractional', h.quantity <> trunc(h.quantity), 'cost', public.handover_cost(a.tenant_id, h.id), 'waiting', h.settlement IS NOT NULL,
                          'visit_open', EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.id = h.visit_id AND v.closed_at IS NULL),
                          'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('line_id', l.line_id, 'number', l.number, 'issued_at', l.issued_at, 'quantity', l.quantity) ORDER BY l.issued_at, l.line_id)
                                               FROM public.handover_lines(a.tenant_id, h.id) l), '[]'::jsonb)) ORDER BY h.handed_at, h.id)
                          FROM h WHERE h.settlement IS DISTINCT FROM 'posted'), '[]'::jsonb),
      'settled', coalesce((SELECT jsonb_agg(jsonb_build_object('dispensing_id', h.id, 'branch_id', h.branch_id, 'handed_at', h.handed_at, 'name', h.name, 'quantity', h.quantity, 'cost', h.cost,
                             'cause', h.cause, 'note', h.note, 'settled_at', h.closed_at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = h.requested_by),
                             'number', (SELECT i.number FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                         WHERE l.tenant_id = a.tenant_id AND l.id = h.invoice_line_id)) ORDER BY h.closed_at DESC, h.id)
                             FROM h WHERE h.settlement = 'posted'), '[]'::jsonb)));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_handover_exceptions(p_from date, p_to date, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']);
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  IF p_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch' USING ERRCODE = 'P0002';
  END IF;
  RETURN (
    WITH h AS (
      SELECT (coalesce(si.quantity, d.quantity) <> trunc(coalesce(si.quantity, d.quantity))) AS fractional
        FROM public.dispensings d LEFT JOIN public.selection_items si ON si.tenant_id = d.tenant_id AND si.id = d.selection_item_id
       WHERE d.tenant_id = a.tenant_id AND d.state = 'handed' -- handover_open keeps the products and medicines of a visit
         AND (p_branch IS NULL OR d.branch_id = p_branch)
         AND public.tax_local_date(d.tenant_id, d.handed_at, d.branch_id) BETWEEN p_from AND p_to
         AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                          WHERE l.tenant_id = d.tenant_id AND l.selection_item_id = d.selection_item_id AND i.state = 'issued')
         AND NOT EXISTS (SELECT 1 FROM public.handover_settlements s WHERE s.tenant_id = d.tenant_id AND s.dispensing_id = d.id AND s.state = 'posted')
         AND public.handover_open(d.tenant_id, d.id)) -- 0256
    SELECT jsonb_build_object('from', p_from, 'to', p_to, 'branch_id', p_branch, 'as_of', clock_timestamp(),
      'fractional', (SELECT count(*) FROM h WHERE fractional), 'unlinked', (SELECT count(*) FROM h WHERE NOT fractional)));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_opening_differences(p_tenant uuid)
 RETURNS TABLE(account text, journal bigint, detail bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH j AS (
    SELECT c.key, coalesce(sum(l.debit - l.credit), 0)::bigint AS v FROM public.ledger_accounts c
      LEFT JOIN public.journal_lines l ON l.tenant_id = c.tenant_id AND l.account_id = c.id
     WHERE c.tenant_id = p_tenant AND c.key IN ('inventory','grni','accounts_payable','supplier_receivable','supplier_advance') GROUP BY c.key),
  d (key, v) AS (
    SELECT 'inventory', coalesce((SELECT sum(mv.value) FROM public.stock_movement_values mv WHERE mv.tenant_id = p_tenant), 0)
      - coalesce((SELECT sum(mv.value) FROM public.depot_transfers t JOIN public.stock_movements x ON x.tenant_id = t.tenant_id AND x.source_kind = 'depot_transfer' AND x.source_id = t.id AND x.kind = 'transfer_out'
                    JOIN public.stock_movement_values mv ON mv.tenant_id = x.tenant_id AND mv.movement_id = x.id WHERE t.tenant_id = p_tenant AND t.state = 'sent'), 0)
      + coalesce((SELECT sum(f.value) FROM public.depot_transfer_differences f WHERE f.tenant_id = p_tenant
                    AND NOT EXISTS (SELECT 1 FROM public.depot_transfer_decisions q WHERE q.tenant_id = f.tenant_id AND q.transfer_id = f.transfer_id AND q.state = 'posted')), 0)
      + coalesce((SELECT sum(public.handover_cost(p_tenant, h.id)) FROM public.dispensings h WHERE h.tenant_id = p_tenant AND h.state = 'handed'
                    AND public.handover_open(p_tenant, h.id)
                    AND NOT EXISTS (SELECT 1 FROM public.handover_settlements s WHERE s.tenant_id = h.tenant_id AND s.dispensing_id = h.id AND s.state = 'posted')), 0)
    UNION ALL
    SELECT 'grni', -coalesce((SELECT sum(public.payables_grni(r)) FROM public.supplier_receipts r WHERE r.tenant_id = p_tenant AND NOT public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id)
                    AND NOT EXISTS (SELECT 1 FROM public.supplier_invoice_lines l WHERE l.tenant_id = r.tenant_id AND l.receipt_id = r.id AND NOT l.reversed)), 0)
    UNION ALL
    SELECT 'accounts_payable', -coalesce((SELECT sum(i.total - i.paid_amount - i.credited_amount) FROM public.supplier_invoices i WHERE i.tenant_id = p_tenant AND i.state = 'open'), 0)
    UNION ALL
    SELECT 'supplier_receivable', coalesce((SELECT sum(x.amount) FROM public.supplier_credit_expectations x WHERE x.tenant_id = p_tenant AND x.state = 'expected'), 0)
      + coalesce((SELECT sum(c.available_amount) FROM public.supplier_credit_notes c WHERE c.tenant_id = p_tenant AND c.state = 'live'), 0)
    UNION ALL
    SELECT 'supplier_advance', coalesce((SELECT sum(public.supplier_advance_left(pm)) FROM public.supplier_payments pm WHERE pm.tenant_id = p_tenant AND pm.advance_amount > 0), 0))
  SELECT j.key, j.v, d.v::bigint FROM j JOIN d ON d.key = j.key WHERE j.v <> d.v
$function$;
