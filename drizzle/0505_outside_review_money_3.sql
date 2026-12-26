-- 0505_outside_review_money_3: emoney
-- Outside review of the money pages (REVIEW-e-money.md): bodies only.
-- kasir_visit_lines (on 0279): a stopped medicine names its bill line, so the paid bill gives back that one and not another line of the same medicine.
CREATE OR REPLACE FUNCTION public.kasir_visit_lines(p_visit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  v public.visits;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND v.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  -- each row's id for a product a line can link exactly (integer quantity), and whether a live line bills it, in the row order of 'lines'
  RETURN jsonb_build_object('visit_id', v.id, 'branch_id', v.branch_id, 'closed', v.closed_at IS NOT NULL,
      'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, a.role = 'auditor'),
      -- the live bill of the choice itself, however old; never the consultation fee, an addition or a substitution
      'issued', (SELECT public.kasir_invoice_row(i, a.role = 'auditor') FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued'
                    AND public.invoice_is_choice(i.tenant_id, i.id) ORDER BY i.issued_at, i.id LIMIT 1),
      'later', coalesce((SELECT jsonb_agg(public.kasir_invoice_row(i, a.role = 'auditor') ORDER BY i.issued_at, i.id)
                           FROM (SELECT x.*, row_number() OVER (PARTITION BY public.invoice_is_choice(x.tenant_id, x.id) ORDER BY x.issued_at, x.id) AS n, public.invoice_is_choice(x.tenant_id, x.id) AS choice
                                   FROM public.invoices x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.state = 'issued' AND public.invoice_is_ordinary(x.tenant_id, x.id)) y
                           JOIN public.invoices i ON i.tenant_id = y.tenant_id AND i.id = y.id
                          WHERE NOT y.choice OR y.n > 1), '[]'::jsonb),
      'products', public.visit_products_json(v.tenant_id, v.id),
      'rebill', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', x.item_id, 'units', x.n, 'price', public.visit_item_price(v.tenant_id, v.id, x.item_id, public.catalog_branch_price(x.item_id, v.branch_id, clock_timestamp())),
                                   'name', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.item_id = x.item_id
                                             ORDER BY (cv.state = 'active') DESC, cv.version DESC LIMIT 1)) ORDER BY x.item_id)
                            FROM (SELECT y.item_id, CASE y.kind WHEN 'product' THEN public.visit_rebill_product_units(v.tenant_id, v.id, y.item_id) ELSE public.visit_rebill_units(v.tenant_id, v.id, y.item_id) END AS n
                                    FROM (SELECT DISTINCT l.item_id, ci.kind FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                            JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id AND ci.kind IN ('service','product')
                                           WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND l.dispensing_id IS NULL AND public.line_undone(l)) y) x
                           WHERE x.n > 0), '[]'::jsonb),
      'stopped', coalesce((SELECT jsonb_agg(jsonb_build_object('invoice_id', l.invoice_id, 'line_id', l.id, 'name', public.pharmacy_item_name(d.tenant_id, d.stock_item_id) ->> 'name',
                                    'paid', public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance) ORDER BY d.cancelled_at, d.id)
                             FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id
                              AND l.id = public.dispensing_exact_line(d) AND l.line_total - l.cancelled_amount - l.moved_to_balance > 0
                            WHERE d.tenant_id = v.tenant_id AND d.visit_id = v.id AND d.state = 'cancelled'), '[]'::jsonb),
      'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', cv.item_id, 'name', cv.name, 'kind', si.kind, 'quantity', ceil(si.quantity)::integer,
                                   'price', public.visit_item_price(v.tenant_id, v.id, cv.item_id, public.catalog_branch_price(cv.item_id, v.branch_id, clock_timestamp())),
                                   'price_today', public.catalog_branch_price(cv.item_id, v.branch_id, clock_timestamp()),
                                   'selection_item_id', CASE WHEN si.kind = 'product' AND si.quantity = trunc(si.quantity) THEN si.id END,
                                   'billed', EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices x ON x.tenant_id = il.tenant_id AND x.id = il.invoice_id
                                                      WHERE il.tenant_id = si.tenant_id AND il.selection_item_id = si.id AND x.state = 'issued'),
                                   'session', EXISTS (SELECT 1 FROM public.visit_session_cover(si.tenant_id, si.visit_id) c WHERE c.selection_item_id = si.id AND c.session_id IS NOT NULL),
                                   'free', EXISTS (SELECT 1 FROM public.visit_session_cover(si.tenant_id, si.visit_id) c WHERE c.selection_item_id = si.id AND c.session_id IS NULL),
                                   'dropped', public.selection_item_dropped(si)) ORDER BY si.id)
                           FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
                          WHERE si.tenant_id = v.tenant_id AND si.visit_id = v.id), '[]'::jsonb));
END
$$;
