-- 0363_free_list_testers: q-tax
-- T14: testers and a consultation fee given away join the list of a PKP. Platform tables are no longer read by the app directly.
CREATE OR REPLACE FUNCTION public.tax_free_list(p_period text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']);
  v_from date;
  v_to date;
BEGIN
  -- T14 (PMK 11/2025 Pasal 2 a and b, PER-11/PJ/2025 Pasal 54): what the clinic gave away in a month as a PKP. Information only: nothing is posted here.
  IF p_period IS NULL OR p_period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  v_from := (p_period || '-01')::date;
  v_to := (v_from + interval '1 month')::date - 1;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'at', x.at, 'branch', b.name, 'item', x.item, 'kind', x.kind, 'quantity', x.quantity, 'unit', x.unit, 'reason', x.reason, 'note', x.note,
                            'price', x.price, 'cost', c.cost, 'uncosted', c.uncosted, 'invoice_id', x.invoice_id, 'invoice', x.number) ORDER BY x.at, x.id)
    FROM (
      SELECT l.id, l.tenant_id, l.branch_id, i.issued_at AS at, cv.name AS item, ci.kind, l.quantity::numeric AS quantity, NULL::text AS unit, coalesce(r.reason, CASE l.discount_kind WHEN 'promo' THEN 'promo' ELSE 'lain' END) AS reason,
             r.note, l.discount AS price, i.id AS invoice_id, i.number, i.visit_id, l.plan_item_id, l.dispensing_id, NULL::uuid AS sample_id
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued' AND i.is_pkp_at_issue
        JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
        LEFT JOIN public.line_discount_reasons r ON r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id
       WHERE l.tenant_id = a.tenant_id AND l.discount > 0 AND l.line_total = 0 AND i.issued_at >= v_from - 1 AND i.issued_at < v_to + 2
      UNION ALL
      SELECT f.id, f.tenant_id, f.branch_id, e.started_at, cv.name, ci.kind, 1, NULL, 'perawatan', NULL, f.value, NULL, NULL, f.visit_id, f.plan_item_id, NULL, NULL
        FROM public.visit_free_items f JOIN public.treatment_executions e ON e.tenant_id = f.tenant_id AND e.visit_id = f.visit_id AND e.plan_item_id = f.plan_item_id
        JOIN public.plan_items t ON t.tenant_id = f.tenant_id AND t.id = f.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
       WHERE f.tenant_id = a.tenant_id AND f.withdrawn_at IS NULL AND e.started_at >= v_from - 1 AND e.started_at < v_to + 2 AND public.tax_pkp_at(f.tenant_id, e.started_at, f.branch_id)
      UNION ALL
      -- a consultation fee given away together with a gift; one that is free because of a purchase, a package session or a check-up belongs to that sale and is not listed
      SELECT DISTINCT ON (c.id) c.id, c.tenant_id, c.branch_id, c.decided_at, 'Biaya konsultasi', 'service', 1, NULL, r.reason, r.note, public.consultation_fee_amount(c.decided_at), i.id, i.number, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid
        FROM public.consultation_fees c JOIN public.invoices i ON i.tenant_id = c.tenant_id AND i.visit_id = c.visit_id AND i.state = 'issued' JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
        JOIN public.line_discount_reasons r ON r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.waives_fee
       WHERE c.tenant_id = a.tenant_id AND c.state = 'waived' AND c.waiver = 'free_work' AND l.line_total = 0 AND c.decided_at >= v_from - 1 AND c.decided_at < v_to + 2 AND public.tax_pkp_at(c.tenant_id, c.decided_at, c.branch_id)
      UNION ALL
      -- testers and sachets, also those the clinic uses itself: the same base (PMK 11/2025 Pasal 2 a and b)
      SELECT s.id, s.tenant_id, s.branch_id, s.recorded_at, public.pharmacy_item_name(s.tenant_id, s.item_id) ->> 'name', ci.kind, s.quantity, k.unit, 'sampel', s.note, NULL, NULL, NULL, NULL, NULL, NULL, s.id
        FROM public.stock_samples s JOIN public.stock_items k ON k.tenant_id = s.tenant_id AND k.id = s.item_id JOIN public.catalog_items ci ON ci.tenant_id = k.tenant_id AND ci.id = k.catalog_item_id
       WHERE s.tenant_id = a.tenant_id AND s.recorded_at >= v_from - 1 AND s.recorded_at < v_to + 2 AND public.tax_pkp_at(s.tenant_id, s.recorded_at, s.branch_id)) x
    JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id
    -- known cost: the goods handed over, or the materials used at the treatment; wages are not in it. Null when no stock movement carries a value yet.
    LEFT JOIN LATERAL (
      SELECT -sum(v.value) AS cost, bool_or(v.uncosted_qty <> 0) AS uncosted
        FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
       WHERE m.tenant_id = x.tenant_id AND (m.source_kind = 'dispensing' AND m.source_id = x.dispensing_id OR m.source_kind = 'stock_sample' AND m.source_id = x.sample_id
          OR m.source_kind = 'material_consumption' AND x.dispensing_id IS NULL AND m.source_id IN (
               SELECT y.id FROM public.material_consumptions y JOIN public.material_requests q ON q.tenant_id = y.tenant_id AND q.id = y.request_id
                WHERE q.tenant_id = x.tenant_id AND q.visit_id = x.visit_id AND q.plan_item_id = x.plan_item_id))) c ON true
   WHERE (x.at AT TIME ZONE b.timezone)::date BETWEEN v_from AND v_to), '[]'::jsonb);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_vat_summary() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']); -- also refuses a membership that ended a moment ago
  v_tenant uuid := a.tenant_id;
BEGIN
  RETURN (SELECT jsonb_build_object('on', public.balance_vat_on(v_tenant), 'can_decide', public.app_role_in(ARRAY['owner','finance']),
    'value', coalesce(sum(m.value), 0), 'vat', coalesce(sum(m.vat), 0),
    'pending', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'at', p.created_at, 'branch', b.name, 'value', -p.value, 'vat', -p.vat, 'bill', i.number, 'kind', e.kind) ORDER BY p.seq)
       FROM public.balance_vat_moves p JOIN public.branches b ON b.tenant_id = p.tenant_id AND b.id = p.branch_id JOIN public.balance_entries e ON e.tenant_id = p.tenant_id AND e.id = p.entry_id
       LEFT JOIN public.payments y ON y.tenant_id = e.tenant_id AND y.id = e.payment_id LEFT JOIN public.invoices i ON i.tenant_id = y.tenant_id AND i.id = y.invoice_id
      WHERE p.tenant_id = v_tenant AND p.kind = 'exempt' AND p.vat < 0 AND NOT EXISTS (SELECT 1 FROM public.balance_vat_moves s WHERE s.tenant_id = p.tenant_id AND s.settles_id = p.id)), '[]'::jsonb),
    'decided', coalesce((SELECT jsonb_agg(d.j) FROM (SELECT jsonb_build_object('id', s.id, 'at', s.created_at, 'decision', s.kind, 'vat', -s.vat, 'reason', s.reason, 'by', f.display_name) AS j
       FROM public.balance_vat_moves s JOIN public.staff f ON f.tenant_id = s.tenant_id AND f.id = s.decided_by WHERE s.tenant_id = v_tenant AND s.kind IN ('lowered','cost') ORDER BY s.seq DESC LIMIT 20) d), '[]'::jsonb))
    FROM public.balance_vat_moves m WHERE m.tenant_id = v_tenant AND m.kind NOT IN ('lowered','cost'));
END
$$;--> statement-breakpoint
-- The newest researched proposal per obligation the reader may see; the table itself is a platform table and closed to the app.
CREATE FUNCTION public.compliance_proposal_latest() RETURNS TABLE (obligation_key text, version integer, title text, researched_on date, body jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT DISTINCT ON (p.obligation_key) p.obligation_key, p.version, p.title, p.researched_on, p.body FROM public.compliance_proposals p
   WHERE public.compliance_may_read(p.obligation_key) ORDER BY p.obligation_key, p.version DESC
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.compliance_proposal_latest() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.compliance_proposal_latest() TO clinic_app;--> statement-breakpoint
REVOKE SELECT ON public.compliance_proposals FROM clinic_app;--> statement-breakpoint
REVOKE SELECT ON public.income_tax_rates FROM clinic_app;
