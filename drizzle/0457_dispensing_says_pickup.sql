-- 0457_dispensing_says_pickup: w_rest
-- The preparation list says whether a medicine without a visit is the rest or a repeat of a prescription; it said "repeat" for both. Body of 0266 and one
-- field, read only; owner and rights stay. REVIEW_REQUIRED (clinical read).
CREATE OR REPLACE FUNCTION public.pharmacy_dispensing_row(d dispensings)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_depot uuid := coalesce(d.depot_id, public.dispensing_depot(d));
  v_hint jsonb;
  v_short boolean := false;
BEGIN
  v_hint := CASE WHEN d.state IN ('queued','prepared') THEN public.dispensing_hint(d, v_depot) END;
  IF v_hint IS NULL AND d.state IN ('queued','prepared') AND public.dispensing_until(d) IS NOT NULL THEN
    v_short := public.pharmacy_fefo_hint(d.tenant_id, v_depot, d.stock_item_id, d.quantity) IS NOT NULL;
  END IF;
  RETURN jsonb_build_object('id', d.id, 'state', d.state,
    'source', CASE WHEN d.prescription_item_id IS NOT NULL THEN 'prescription' WHEN d.selection_item_id IS NOT NULL THEN 'selection' ELSE 'counter' END,
    'declined', (SELECT jsonb_build_object('units', n.units, 'cause', n.cause) FROM public.product_declines n
                  WHERE n.tenant_id = d.tenant_id AND n.dispensing_id = d.id AND n.ended_at IS NULL AND d.state IN ('queued','prepared')),
    'release', (SELECT r.kind FROM public.dispensing_releases r WHERE r.tenant_id = d.tenant_id AND r.dispensing_id = d.id),
    'patient', public.pharmacy_dispensing_patient(d), 'item', public.pharmacy_item_name(d.tenant_id, d.stock_item_id),
    'quantity', d.quantity, 'external_use', d.external_use, 'queued_at', d.queued_at, 'prepared_at', d.prepared_at, 'handed_at', d.handed_at,
    'depot', (SELECT jsonb_build_object('id', x.id, 'name', x.name, 'kind', x.kind) FROM public.depots x WHERE x.tenant_id = d.tenant_id AND x.id = v_depot),
    'suggestion', v_hint,
    'blocker', coalesce(public.dispensing_blocker(d), CASE WHEN d.state IN ('queued','prepared') AND v_hint IS NULL
                                                       THEN CASE WHEN public.dispensing_compounded(d) THEN 'not_compounded' WHEN v_short THEN 'batch_too_short' ELSE 'stock_unavailable' END END),
    -- why it is here without a visit: the rest or a repeat of a prescription, as the bill line says it was asked for (0253)
    'pickup', (SELECT k.kind FROM public.prescription_pickups k WHERE k.tenant_id = d.tenant_id AND k.invoice_line_id = d.invoice_line_id AND k.state = 'billed' LIMIT 1),
    'has_visit', d.visit_id IS NOT NULL, 'part', d.part, 'supply_days', d.supply_days, 'group', public.stock_item_group(d.tenant_id, d.stock_item_id, d.queued_at), 'checks_needed', to_jsonb(public.dispensing_checks(d)),
    'days_needed', d.supply_days IS NULL AND d.state IN ('queued','prepared') AND public.dispensing_medicine(d) AND public.pharmacy_rules_on(d.tenant_id, d.branch_id, d.queued_at),
    'compounded', public.dispensing_compounded(d),
    'label', (SELECT jsonb_build_object('kind', l.kind, 'print_count', l.print_count, 'last_printed_at', l.last_printed_at)
                FROM public.labels l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id));
END
$function$;
