-- 0586_prep_list_open_only: rgoods
-- AU-goods-7: Siapkan listed a treatment that was already finished as if its material still had to be prepared (the visit stays open until it is closed). A finished
-- treatment without a request leaves the list; one whose request still waits stays, because the room or the pharmacist has to end that request.
-- Body of 0232 with that one condition. Rights unchanged.

CREATE OR REPLACE FUNCTION public.pharmacy_prep_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist']);
  b public.branches;
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = a.branch_id;
  IF NOT FOUND OR NOT public.pharmacy_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('now', clock_timestamp(), 'branch_name', b.name,
    'treatments', coalesce((
      SELECT jsonb_agg(jsonb_build_object('selection_item_id', i.id, 'patient', public.pharmacy_patient_json(i.tenant_id, i.visit_id),
               'name', cv.name, 'catalog_version_id', cv.id, 'quantity', i.quantity,
               'room_depot', (SELECT jsonb_build_object('id', d.id, 'name', d.name) FROM public.depots d
                               WHERE d.tenant_id = i.tenant_id AND d.id = coalesce(r.room_depot_id, public.pharmacy_room_depot(v.tenant_id, v.branch_id, v.appointment_id))),
               'request', CASE WHEN r.id IS NOT NULL THEN jsonb_build_object('id', r.id, 'state', r.state) END,
               'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('row_index', l.row_index, 'material', l.material, 'recipe_qty', l.recipe_qty, 'recipe_unit', l.unit,
                                    'item', CASE WHEN l.stock_item_id IS NOT NULL THEN public.pharmacy_item_name(i.tenant_id, l.stock_item_id) END, 'quantity', l.quantity)
                                    ORDER BY l.row_index)
                                   FROM public.pharmacy_recipe_lines(i.tenant_id, i.catalog_version_id, i.quantity) l), '[]'::jsonb),
               'blocker', CASE
                 WHEN r.id IS NOT NULL THEN NULL
                 WHEN v.payment IN ('in_progress','blocked') AND NOT public.visit_owes_products_only(v) THEN 'payment_unpaid'
                 WHEN jsonb_array_length(cv.material_formula) = 0 THEN 'no_recipe'
                 WHEN EXISTS (SELECT 1 FROM public.pharmacy_recipe_lines(i.tenant_id, i.catalog_version_id, i.quantity) l WHERE l.stock_item_id IS NULL) THEN 'recipe_unmapped'
                 WHEN public.pharmacy_room_depot(v.tenant_id, v.branch_id, v.appointment_id) IS NULL THEN 'room_depot_missing' END)
             ORDER BY v.checked_in_at, i.id)
        FROM public.selection_items i
        JOIN public.visits v ON v.tenant_id = i.tenant_id AND v.id = i.visit_id AND v.closed_at IS NULL
        JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id
        LEFT JOIN public.material_requests r ON r.tenant_id = i.tenant_id AND r.id = i.material_request_id
       WHERE i.tenant_id = a.tenant_id AND i.branch_id = a.branch_id AND i.kind = 'service'
         AND (r.state = 'open' OR r.id IS NULL AND NOT EXISTS (
               SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = i.tenant_id AND x.visit_id = i.visit_id AND x.plan_item_id = i.plan_item_id AND x.state = 'finished'))), '[]'::jsonb),
    'products', coalesce((
      SELECT jsonb_agg(public.pharmacy_dispensing_row(d) ORDER BY d.queued_at, d.id)
        FROM public.dispensings d LEFT JOIN public.visits v ON v.tenant_id = d.tenant_id AND v.id = d.visit_id
       WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.state = 'queued' AND v.closed_at IS NULL), '[]'::jsonb), -- no visit row (a counter sale) reads as open
    'unsigned', coalesce((
      SELECT jsonb_agg(jsonb_build_object('prescription_id', rx.id, 'patient', public.pharmacy_patient_json(rx.tenant_id, rx.visit_id),
               'prescriber', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = rx.tenant_id AND s.id = rx.prescriber_staff_id),
               'items', (SELECT count(*) FROM public.prescription_items pi WHERE pi.tenant_id = rx.tenant_id AND pi.prescription_id = rx.id AND pi.removed_at IS NULL),
               'blocker', 'prescription_unsigned') ORDER BY rx.created_at, rx.id)
        FROM public.prescriptions rx JOIN public.visits v ON v.tenant_id = rx.tenant_id AND v.id = rx.visit_id AND v.closed_at IS NULL
       WHERE rx.tenant_id = a.tenant_id AND rx.branch_id = a.branch_id AND rx.state = 'draft'
         AND EXISTS (SELECT 1 FROM public.prescription_items pi WHERE pi.tenant_id = rx.tenant_id AND pi.prescription_id = rx.id AND pi.removed_at IS NULL)), '[]'::jsonb),
    'stock_items', coalesce((SELECT jsonb_agg(public.pharmacy_item_name(si.tenant_id, si.id) ORDER BY si.id)
                               FROM public.stock_items si WHERE si.tenant_id = a.tenant_id AND si.active), '[]'::jsonb),
    'depots', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'kind', d.kind) ORDER BY d.kind, d.name, d.id)
                          FROM public.depots d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.active), '[]'::jsonb));
END
$$;
