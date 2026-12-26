-- 0470_expense_debt_and_checks: ugoods
-- Work-day walk A4, F03 and F08.
-- F03: DEC-097 (4): an operating expense is not read by Admin Pusat or purchasing. An unpaid expense is also a supplier invoice of kind `expense`, and Utang
-- showed it to both, with its amount and payment. Purchase invoices stay as they were (DEC-077 (8), DEC-076).
-- payable_overview and payable_get from 0256, supplier_balance_json from 0313, dashboard_home from 0317 (payables_due only), dispensing_checks from 0253.
-- A payment that settled expenses alone is an expense too; one that also paid a purchase, or still has money left, is a payment to the supplier.
CREATE FUNCTION public.supplier_payment_readable(p_tenant uuid, p_branch uuid, p_payment uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_tenant = public.app_tenant_id() AND (public.expense_readable(p_tenant, p_branch)
    OR NOT EXISTS (SELECT 1 FROM public.supplier_payment_allocations x JOIN public.supplier_invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id
                    WHERE x.tenant_id = p_tenant AND x.payment_id = p_payment AND i.kind = 'expense')
    OR EXISTS (SELECT 1 FROM public.supplier_payment_allocations x JOIN public.supplier_invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id
                WHERE x.tenant_id = p_tenant AND x.payment_id = p_payment AND i.kind = 'purchase')
    OR EXISTS (SELECT 1 FROM public.supplier_payments pm WHERE pm.tenant_id = p_tenant AND pm.id = p_payment AND pm.state = 'live' AND pm.allocated_amount < pm.amount))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_payment_readable(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.supplier_payment_readable(uuid, uuid, uuid) TO clinic_app;--> statement-breakpoint
ALTER POLICY supplier_invoices_read ON public.supplier_invoices USING (tenant_id = public.app_tenant_id() AND public.stock_cost_readable(tenant_id, branch_id) AND (kind = 'purchase' OR public.expense_readable(tenant_id, branch_id)));--> statement-breakpoint
ALTER POLICY supplier_payments_read ON public.supplier_payments USING (tenant_id = public.app_tenant_id() AND public.stock_cost_readable(tenant_id, branch_id) AND public.supplier_payment_readable(tenant_id, branch_id, id));--> statement-breakpoint
-- These follow their invoice, which its own policy shows or hides.
ALTER POLICY supplier_payment_allocations_read ON public.supplier_payment_allocations USING (tenant_id = public.app_tenant_id() AND public.stock_cost_readable(tenant_id, branch_id) AND EXISTS (SELECT 1 FROM public.supplier_invoices i WHERE i.tenant_id = supplier_payment_allocations.tenant_id AND i.id = supplier_payment_allocations.invoice_id));--> statement-breakpoint
ALTER POLICY supplier_credit_applications_read ON public.supplier_credit_applications USING (tenant_id = public.app_tenant_id() AND public.stock_cost_readable(tenant_id, branch_id) AND EXISTS (SELECT 1 FROM public.supplier_invoices i WHERE i.tenant_id = supplier_credit_applications.tenant_id AND i.id = supplier_credit_applications.invoice_id));--> statement-breakpoint
ALTER POLICY supplier_invoice_taxes_read ON public.supplier_invoice_taxes USING (tenant_id = public.app_tenant_id() AND public.stock_cost_readable(tenant_id, branch_id) AND EXISTS (SELECT 1 FROM public.supplier_invoices i WHERE i.tenant_id = supplier_invoice_taxes.tenant_id AND i.id = supplier_invoice_taxes.invoice_id));--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.supplier_balance_json(p_tenant uuid, p_branch uuid, p_supplier uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH may AS (SELECT public.expense_readable(p_tenant, p_branch) all_kinds),
       inv AS (SELECT coalesce(sum(i.total), 0) t FROM public.supplier_invoices i
                WHERE i.tenant_id = p_tenant AND i.branch_id = p_branch AND i.supplier_id = p_supplier AND i.state <> 'reversed' AND (i.kind = 'purchase' OR (SELECT all_kinds FROM may))),
       -- what settled an expense, for a reader who does not see expenses
       hid AS (SELECT coalesce(sum(i.paid_amount), 0) paid, coalesce(sum(i.credited_amount), 0) credited FROM public.supplier_invoices i
                WHERE i.tenant_id = p_tenant AND i.branch_id = p_branch AND i.supplier_id = p_supplier AND i.state <> 'reversed' AND i.kind = 'expense' AND NOT (SELECT all_kinds FROM may)),
       pay AS (SELECT coalesce(sum(pm.amount), 0) - (SELECT paid FROM hid) amount, coalesce(sum(pm.allocated_amount), 0) - (SELECT paid FROM hid) allocated FROM public.supplier_payments pm
                WHERE pm.tenant_id = p_tenant AND pm.branch_id = p_branch AND pm.supplier_id = p_supplier AND pm.state = 'live'),
       cr AS (SELECT coalesce(sum(c.amount - c.available_amount), 0) - (SELECT credited FROM hid) applied, coalesce(sum(c.available_amount), 0) available FROM public.supplier_credit_notes c
                WHERE c.tenant_id = p_tenant AND c.branch_id = p_branch AND c.supplier_id = p_supplier AND c.state = 'live'),
       -- money the supplier paid back used up its note and paid no invoice
       back AS (SELECT coalesce(sum(r.amount), 0) amount FROM public.supplier_credit_refunds r
                WHERE r.tenant_id = p_tenant AND r.branch_id = p_branch AND r.supplier_id = p_supplier AND r.state = 'live')
  SELECT jsonb_build_object('supplier_id', p_supplier, 'supplier_name', (SELECT s.name FROM public.suppliers s WHERE s.tenant_id = p_tenant AND s.id = p_supplier),
           'invoiced_total', inv.t, 'allocated_payments', pay.allocated, 'unallocated_payments', pay.amount - pay.allocated, 'applied_credits', cr.applied - back.amount,
           'available_credits', cr.available, 'open_payable', inv.t - pay.allocated - cr.applied + back.amount, 'net_balance', inv.t - pay.amount - cr.applied + back.amount)
    FROM inv, pay, cr, back
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payable_overview(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
                    WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND NOT public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id) -- 0234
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
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payable_get(p_invoice uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  -- one invoice whatever its age or state (payable_overview keeps closed ones 90 days)
  a record := public.stock_reader();
  i public.supplier_invoices;
  v_today date;
BEGIN
  SELECT * INTO i FROM public.supplier_invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND OR NOT public.stock_cost_readable(i.tenant_id, i.branch_id) OR i.kind = 'expense' AND NOT public.expense_readable(i.tenant_id, i.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := public.stock_local_date(i.tenant_id, i.branch_id, clock_timestamp());
  RETURN jsonb_build_object('today', v_today, 'branch', (SELECT jsonb_build_object('id', b.id, 'name', b.name) FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id),
    'invoice', jsonb_build_object('id', i.id, 'supplier_id', i.supplier_id, 'supplier_name', (SELECT s.name FROM public.suppliers s WHERE s.tenant_id = i.tenant_id AND s.id = i.supplier_id), 'number', i.number, 'kind', i.kind,
      'invoice_date', i.invoice_date, 'due_date', i.due_date, 'total', i.total, 'paid', i.paid_amount, 'credited', i.credited_amount,
      'outstanding', CASE WHEN i.state = 'open' THEN i.total - i.paid_amount - i.credited_amount ELSE 0 END, 'state', i.state, 'overdue', i.state = 'open' AND i.due_date::date < v_today,
      'variance', (SELECT sum(l.amount - l.grni_amount) FROM public.supplier_invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id),
      'blocked', CASE WHEN i.state = 'open' THEN public.payable_block(i.tenant_id, i.id) END),
    'reverse_reason', i.reverse_reason,
    'tax', (SELECT jsonb_build_object('amount', x.amount, 'included', x.included, 'number', x.tax_invoice_number, 'date', x.tax_invoice_date,
                     'credited', coalesce((SELECT sum(c.amount) FROM public.vat_input_credits c WHERE c.tenant_id = x.tenant_id AND c.supplier_invoice_id = x.invoice_id), 0),
                     'can_credit', a.role = 'finance' AND i.state <> 'reversed' AND x.tax_invoice_number IS NOT NULL
                       AND public.tax_pkp_at(x.tenant_id, least(clock_timestamp(), ((x.tax_invoice_date + 1)::timestamp AT TIME ZONE 'Asia/Jakarta') - interval '1 microsecond'), NULL))
              FROM public.supplier_invoice_taxes x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id), -- 0256
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('receipt_id', r.id, 'goods_receipt_id', CASE WHEN r.source_kind = 'goods_receipt' THEN r.source_id END, 'item', lb.name, 'unit', it.unit, 'batch_no', b.batch_no,
                          'quantity', r.quantity, 'grni', l.grni_amount, 'amount', l.amount, 'received_at', r.received_at) ORDER BY lb.name, r.id)
                         FROM public.supplier_invoice_lines l JOIN public.supplier_receipts r ON r.tenant_id = l.tenant_id AND r.id = l.receipt_id JOIN public.stock_batches b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id
                         JOIN public.stock_items it ON it.tenant_id = b.tenant_id AND it.id = b.item_id CROSS JOIN LATERAL public.stock_item_label(it.tenant_id, it.catalog_item_id) lb
                        WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), '[]'::jsonb),
    'papers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'file_name', x.file_name, 'uploaded_at', x.uploaded_at) ORDER BY x.uploaded_at, x.id) FROM public.supplier_invoice_papers x
                          WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dashboard_home(p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['facility_head','marketing','pharmacist','purchasing','auditor','owner'], p_branch);
  t uuid := a.tenant_id;
  bid uuid := a.branch_id;
  v_now timestamptz := clock_timestamp();
  v_today date := public.tax_local_date(a.tenant_id, v_now, a.branch_id);
  v_month date := date_trunc('month', v_today)::date;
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
         WHERE c.tenant_id = t AND c.state = 'verified' AND c.expires_on IS NOT NULL AND c.expires_on <= v_today + 60 AND public.credential_holder_ok(c.tenant_id, c.staff_id, c.branch_id)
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
          FROM public.supplier_invoices i WHERE i.tenant_id = t AND (bid IS NULL OR i.branch_id = bid) AND i.state = 'open' AND (i.kind = 'purchase' OR public.expense_readable(i.tenant_id, i.branch_id))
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
$$;--> statement-breakpoint
-- F08: a product sold without a prescription whose group nobody chose yet, but whose number is a cosmetic notification, asks the four checks of a cosmetic: the
-- other two are about a prescription and a doctor's answer that do not exist, so they could only be ticked falsely. No number or another number: all seven.
CREATE OR REPLACE FUNCTION public.dispensing_checks(d public.dispensings) RETURNS text[]
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN d.prescription_item_id IS NULL AND coalesce(public.stock_item_group(d.tenant_id, d.stock_item_id, d.queued_at),
                     (SELECT public.registration_group(si.registration_no) FROM public.stock_items si WHERE si.tenant_id = d.tenant_id AND si.id = d.stock_item_id)) = 'cosmetic'
              THEN ARRAY['identity','allergy','label','counselling']
              ELSE ARRAY['identity','validity','dose','allergy','clarification','label','counselling'] END
$$;
