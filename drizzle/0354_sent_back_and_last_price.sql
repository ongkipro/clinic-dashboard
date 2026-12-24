-- 0354_sent_back_and_last_price: d-goods
-- 1. A patient who comes for the rest or a repeat and has something new (allergy, pregnancy, side effects) is sent back to the doctor, but no doctor heard
--    of it. The prescriber now gets a notice that opens the visit of the prescription; the answer itself stands there and never in the notice.
-- 2. The order form shows what an item cost the last time it was received in the branch.
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('pickup_doctor', 'Pasien resep berlanjut perlu bertemu dokter', '{doctor}', '{visit}', false);
--> statement-breakpoint
-- prescription_pickup_request (from 0266): the notice
CREATE OR REPLACE FUNCTION public.prescription_pickup_request(p_key text, p_item uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  pi public.prescription_items;
  s record;
  v_qty numeric;
  v_reason text := NULLIF(btrim(coalesce(p ->> 'early_reason', '')), '');
  v_early boolean;
  v_doctor boolean;
  v_id uuid;
  v_to uuid;
  v_visit uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'quantity' - 'changed' - 'early_reason' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'changed') IS DISTINCT FROM 'object' OR (p -> 'changed') - 'allergy' - 'pregnancy' - 'side_effects' <> '{}'::jsonb
     OR EXISTS (SELECT 1 FROM unnest(ARRAY['allergy','pregnancy','side_effects']) k WHERE jsonb_typeof(p -> 'changed' -> k) IS DISTINCT FROM 'boolean')
     OR coalesce(p ->> 'quantity', '') !~ '^\d{1,5}$' OR v_reason IS NOT NULL AND length(v_reason) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: pickup' USING ERRCODE = '22023';
  END IF;
  v_qty := (p ->> 'quantity')::numeric;
  -- one request of a prescription at a time
  PERFORM 1 FROM public.prescriptions r JOIN public.prescription_items x ON x.tenant_id = r.tenant_id AND x.prescription_id = r.id
    WHERE x.tenant_id = a.tenant_id AND x.id = p_item FOR UPDATE OF r;
  SELECT * INTO pi FROM public.prescription_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item;
  IF NOT FOUND OR pi.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: prescription not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO s FROM public.prescription_item_state(pi);
  IF s.blocker IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', s.blocker USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = pi.tenant_id AND si.id = pi.stock_item_id AND public.pharmacy_special(si.tenant_id, si.catalog_item_id)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
  END IF;
  IF v_qty NOT BETWEEN 1 AND least(s.left_qty, 10000) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: pickup_quantity' USING ERRCODE = '22023';
  END IF;
  IF v_qty < s.left_qty AND s.parts + 2 > s.part_limit THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: last_part' USING ERRCODE = '55000';
  END IF;
  v_early := s.kind = 'repeat' AND s.normal_from > public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp());
  v_doctor := EXISTS (SELECT 1 FROM jsonb_each(p -> 'changed') c WHERE c.value = 'true'::jsonb);
  IF v_early AND v_reason IS NULL AND NOT v_doctor THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: early_reason' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.prescription_pickups (tenant_id, branch_id, prescription_id, prescription_item_id, kind, quantity, changed, early_from, early_reason, state, command_key, requested_by)
    VALUES (pi.tenant_id, pi.branch_id, pi.prescription_id, pi.id, s.kind, v_qty, p -> 'changed', CASE WHEN v_early AND v_reason IS NOT NULL THEN s.normal_from END, CASE WHEN v_early THEN v_reason END,
            CASE WHEN v_doctor THEN 'doctor' ELSE 'waiting' END, p_key, a.staff_id) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  IF v_doctor THEN
    -- the doctor who wrote it, while they still work here; else every doctor of the branch
    SELECT CASE WHEN public.staff_works_at(r.tenant_id, r.prescriber_staff_id, r.branch_id, ARRAY['doctor'], clock_timestamp(), NULL, NULL) THEN r.prescriber_staff_id END, r.visit_id INTO v_to, v_visit
      FROM public.prescriptions r WHERE r.tenant_id = pi.tenant_id AND r.id = pi.prescription_id;
    INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
    VALUES (pi.tenant_id, 'pickup_doctor', CASE WHEN v_to IS NULL THEN 'doctor' END, v_to, pi.branch_id, 'visit', v_visit, a.staff_id);
  END IF;
  PERFORM public.audit_append('settings_change', 'prescription', pi.prescription_id, 'success', CASE WHEN v_doctor THEN 'prescription_pickup_doctor' ELSE 'prescription_pickup_requested' END);
  RETURN jsonb_build_object('id', v_id, 'state', CASE WHEN v_doctor THEN 'doctor' ELSE 'waiting' END);
END
$$;
--> statement-breakpoint
-- What the patient said when the pharmacist sent them back, per medicine: for who may read the prescription.
CREATE FUNCTION public.prescription_sent_back(p_items uuid[]) RETURNS TABLE (item_id uuid, at timestamptz, changed jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT DISTINCT ON (k.prescription_item_id) k.prescription_item_id, k.requested_at, k.changed FROM public.prescription_pickups k
   WHERE k.tenant_id = public.app_tenant_id() AND k.prescription_item_id = ANY (p_items) AND k.state = 'doctor' AND public.pharmacy_readable(k.tenant_id, k.branch_id)
   ORDER BY k.prescription_item_id, k.requested_at DESC, k.id DESC
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.prescription_sent_back(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.prescription_sent_back(uuid[]) TO clinic_app;
--> statement-breakpoint
-- The last receipt from a supplier that was not corrected, per item. Only who may read stock value.
CREATE FUNCTION public.po_last_prices(p_branch uuid) RETURNS TABLE (item_id uuid, unit_price bigint, supplier_id uuid, supplier_name text, received_on date)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_cost_reader(p_branch);
BEGIN
  RETURN QUERY SELECT DISTINCT ON (b.item_id) b.item_id, r.unit_cost, r.supplier_id, s.name, public.stock_local_date(r.tenant_id, r.branch_id, r.received_at)
    FROM public.supplier_receipts r JOIN public.stock_batches b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id JOIN public.suppliers s ON s.tenant_id = r.tenant_id AND s.id = r.supplier_id
   WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND NOT public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id)
   ORDER BY b.item_id, r.received_at DESC, r.id DESC;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.po_last_prices(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.po_last_prices(uuid) TO clinic_app;
