-- 0318_commission_rule_end: d-money
-- (1) commission_rule_decide (latest body 0216) gains the action 'end' (Akhiri Aturan, owner only): a rule in force or scheduled could only be replaced by
--     another value, never stopped. And 'activate' refuses a rule whose scope and priority equal those of another active rule: commission_rule_at then
--     chose by version number, while the page showed both as in force.
-- (2) expenses_list (latest body 0100) also returns who recorded the expense by name; the page could only show the role.
-- No table, grant or signature changes.

CREATE OR REPLACE FUNCTION public.commission_rule_decide(p_version uuid, p_action text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_rule_actor(ARRAY['owner']);
  v public.commission_rule_versions;
BEGIN
  SELECT * INTO v FROM public.commission_rule_versions x WHERE x.tenant_id = a.tenant_id AND x.id = p_version FOR UPDATE;
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: rule version not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_action = 'end' THEN -- 0318: an activated value stops now; one that has not started never starts. What was earned before keeps its value.
    IF v.state <> 'active' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_active' USING ERRCODE = '55000';
    END IF;
    UPDATE public.commission_rule_versions SET state = 'superseded', ended_at = greatest(clock_timestamp(), v.effective_from) WHERE tenant_id = v.tenant_id AND id = v.id;
    PERFORM public.audit_append('settings_change', 'commission_rule', v.rule_id, 'success', 'commission_rule_end');
    RETURN;
  END IF;
  IF v.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_draft' USING ERRCODE = '55000';
  END IF;
  IF p_action = 'cancel' THEN
    UPDATE public.commission_rule_versions SET state = 'cancelled', ended_at = clock_timestamp() WHERE tenant_id = v.tenant_id AND id = v.id;
  ELSIF p_action = 'activate' THEN
    IF NOT public.commission_kind_pays((SELECT r.contribution_type FROM public.commission_rules r WHERE r.tenant_id = v.tenant_id AND r.id = v.rule_id), v.kind) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: kind_not_paid' USING ERRCODE = '22023';
    END IF;
    -- 0318: two rules for the same sale and the same priority would leave the choice to their version numbers, which nobody sees
    IF EXISTS (SELECT 1 FROM public.commission_rules r JOIN public.commission_rules o ON o.tenant_id = r.tenant_id AND o.id <> r.id
                 AND (o.contribution_type, o.role, o.staff_id, o.catalog_item_id, o.category, o.priority)
                     IS NOT DISTINCT FROM (r.contribution_type, r.role, r.staff_id, r.catalog_item_id, r.category, r.priority)
                 JOIN public.commission_rule_versions ov ON ov.tenant_id = o.tenant_id AND ov.rule_id = o.id AND ov.state = 'active'
                WHERE r.tenant_id = v.tenant_id AND r.id = v.rule_id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: same_scope' USING ERRCODE = '55000';
    END IF;
    UPDATE public.commission_rule_versions SET state = 'superseded', ended_at = greatest(v.effective_from, effective_from)
     WHERE tenant_id = v.tenant_id AND rule_id = v.rule_id AND state = 'active';
    UPDATE public.commission_rule_versions SET state = 'active', activated_by = a.staff_id, activated_at = clock_timestamp()
     WHERE tenant_id = v.tenant_id AND id = v.id;
  ELSE
    RAISE EXCEPTION 'ERR_INVALID_INPUT: action' USING ERRCODE = '22023';
  END IF;
  PERFORM public.audit_append('settings_change', 'commission_rule', v.rule_id, 'success', 'commission_rule_' || p_action);
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.expenses_list(p_branch uuid, p_from date, p_to date, p_category uuid DEFAULT NULL, p_funding text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.expense_reader(p_branch);
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 OR p_funding IS NOT NULL AND p_funding NOT IN ('petty_cash','cash','bank','unpaid') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'branch_id', a.branch_id,
    'can_record', a.role IN ('owner','finance','manager'), 'can_reverse', a.role IN ('owner','finance'), 'can_categories', a.role IN ('owner','finance'),
    'categories', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'active', c.active) ORDER BY c.name)
                             FROM public.expense_categories c WHERE c.tenant_id = a.tenant_id), '[]'::jsonb),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name) FROM public.branches b
                           WHERE b.tenant_id = a.tenant_id AND (a.role <> 'manager' OR b.id = a.branch_id)), '[]'::jsonb),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'business_date', e.business_date, 'branch', jsonb_build_object('id', b.id, 'name', b.name),
                        'category', jsonb_build_object('id', c.id, 'name', c.name), 'description', e.description, 'funding', e.funding, 'amount', e.amount,
                        'state', e.state, 'has_receipt', e.receipt_content IS NOT NULL, 'receipt_file_name', e.receipt_file_name, 'receipt_media_type', e.receipt_media_type,
                        'supplier', CASE WHEN s.id IS NULL THEN NULL ELSE jsonb_build_object('id', s.id, 'name', s.name) END,
                        'payable', CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object('invoice_id', i.id, 'number', i.number, 'state', i.state,
                                      'due_date', i.due_date, 'paid', i.paid_amount, 'credited', i.credited_amount) END,
                        'recorded_at', e.recorded_at, 'recorded_as', e.recorded_as,
                        'recorded_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = e.tenant_id AND st.id = e.recorded_by))
                        ORDER BY e.business_date DESC, e.recorded_at DESC)
                       FROM public.expenses e
                       JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
                       JOIN public.expense_categories c ON c.tenant_id = e.tenant_id AND c.id = e.category_id
                       LEFT JOIN public.suppliers s ON s.tenant_id = e.tenant_id AND s.id = e.supplier_id
                       LEFT JOIN public.supplier_invoices i ON i.tenant_id = e.tenant_id AND i.expense_id = e.id
                      WHERE e.tenant_id = a.tenant_id AND e.business_date BETWEEN p_from AND p_to
                        AND (a.branch_id IS NULL OR e.branch_id = a.branch_id)
                        AND (p_category IS NULL OR e.category_id = p_category) AND (p_funding IS NULL OR e.funding = p_funding)), '[]'::jsonb));
END
$$;--> statement-breakpoint
