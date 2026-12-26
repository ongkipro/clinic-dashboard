-- 0558_recall_all_branches: q-goods (AU-goods-1). A recall held one batch row, that is one branch: the other branches went on using the same batch and nobody there was told.
-- Now it holds the batch in every branch of the clinic at once (same item, number and expiry; copies made when a patient brought goods back included) and tells the pharmacist and the manager there.
-- Closed as well: receiving or counting it in at a branch that never had it, releasing a held copy, starting a treatment with units that already lie in the room. Destruction and the return to the
-- supplier stay possible, the return now also for units that came from another branch. Expand-only: one empty column, one notice type, replaced and new functions, no row changes.
ALTER TABLE public.stock_batch_holds ADD COLUMN recall_branch_id uuid;--> statement-breakpoint
ALTER TABLE public.stock_batch_holds ADD CONSTRAINT stock_batch_holds_recall_branch_fk FOREIGN KEY (tenant_id, recall_branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
COMMENT ON COLUMN public.stock_batch_holds.recall_branch_id IS 'The branch where a recall was pressed (0558); null for every other hold and for older rows.';--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('stock_recalled', 'Batch ditarik oleh cabang lain. Simpan terpisah, jangan dipakai atau dijual', '{pharmacist,manager}', '{stock_item}', false);--> statement-breakpoint
-- The same batch in all branches of the clinic, itself included. Upper and lower case of the number do not matter. A batch made when a patient brought goods back carries its own number
-- (returned_from), so it is found through the batch it came from, also after that copy went to another branch.
CREATE FUNCTION public.stock_batch_twins(p_tenant uuid, p_item uuid, p_batch_no text, p_expiry date) RETURNS SETOF public.stock_batches
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH root AS (
    SELECT coalesce((SELECT o.batch_no FROM public.stock_batches c JOIN public.stock_batches o ON o.tenant_id = c.tenant_id AND o.id = c.returned_from
                      WHERE c.tenant_id = p_tenant AND c.item_id = p_item AND c.expiry = p_expiry AND upper(c.batch_no) = upper(p_batch_no) ORDER BY o.id LIMIT 1), p_batch_no) AS no),
  nos AS (
    SELECT upper(no) AS no FROM root
    UNION SELECT upper(c.batch_no) FROM root, public.stock_batches o JOIN public.stock_batches c ON c.tenant_id = o.tenant_id AND c.returned_from = o.id
           WHERE o.tenant_id = p_tenant AND o.item_id = p_item AND o.expiry = p_expiry AND upper(o.batch_no) = upper(root.no))
  SELECT x.* FROM public.stock_batches x WHERE x.tenant_id = p_tenant AND x.item_id = p_item AND x.expiry = p_expiry AND upper(x.batch_no) IN (SELECT no FROM nos)
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_batch_recall_all(p_tenant uuid, p_staff uuid, p_role text, p_branch uuid, p_batch uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b public.stock_batches;
  x public.stock_batches;
  v_ids uuid[];
  v_told uuid[] := '{}';
BEGIN
  SELECT * INTO b FROM public.stock_batches y WHERE y.tenant_id = p_tenant AND y.id = p_batch;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  v_ids := ARRAY(SELECT y.id FROM public.stock_batch_twins(p_tenant, b.item_id, b.batch_no, b.expiry) y ORDER BY y.id);
  PERFORM 1 FROM public.stock_batches y WHERE y.tenant_id = p_tenant AND y.id = ANY (v_ids) ORDER BY y.id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM public.stock_batches y WHERE y.tenant_id = p_tenant AND y.id = ANY (v_ids) AND y.state <> 'recalled') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: batch already recalled' USING ERRCODE = '55000';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: state or reason' USING ERRCODE = '22023';
  END IF;
  FOR x IN SELECT * FROM public.stock_batches y WHERE y.tenant_id = p_tenant AND y.id = ANY (v_ids) AND y.state <> 'recalled' ORDER BY y.id LOOP
    INSERT INTO public.stock_batch_holds (tenant_id, branch_id, batch_id, from_state, to_state, reason, by, "as", recall_branch_id)
    VALUES (x.tenant_id, x.branch_id, x.id, x.state, 'recalled', btrim(p_reason), p_staff, p_role, p_branch);
    UPDATE public.stock_batches SET state = 'recalled', hold_reason = btrim(p_reason), held_by = p_staff, held_at = clock_timestamp() WHERE tenant_id = x.tenant_id AND id = x.id;
    PERFORM public.audit_append('settings_change', 'stock_batch', x.id, 'success', 'stock_batch_recalled');
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (x.branch_id, 'StockBatchHeld', 'stock_batch', x.id, jsonb_build_object('batch_id', x.id, 'state', 'recalled'));
    IF x.branch_id <> p_branch AND NOT x.branch_id = ANY (v_told) THEN
      v_told := v_told || x.branch_id;
      INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
      SELECT x.tenant_id, 'stock_recalled', r, x.branch_id, 'stock_item', x.item_id, p_staff FROM unnest(ARRAY['pharmacist','manager']) r;
    END IF;
  END LOOP;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_batch_hold(p_batch uuid, p_state text, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
BEGIN
  IF p_state = 'recalled' THEN -- 0558: in every branch, whichever branch keeps the batch that was named
    PERFORM public.stock_batch_recall_all(a.tenant_id, a.staff_id, a.role, a.branch_id, p_batch, p_reason);
  ELSE
    PERFORM public.stock_batch_state_set(a.tenant_id, a.staff_id, a.role, a.branch_id, p_batch, p_state, p_reason, false);
  END IF;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_batch_state_set(p_tenant uuid, p_staff uuid, p_role text, p_branch uuid, p_batch uuid, p_state text, p_reason text, p_evidence boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  b public.stock_batches;
  v_hold uuid;
BEGIN
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = p_tenant AND x.id = p_batch FOR UPDATE;
  IF NOT FOUND OR b.branch_id <> p_branch THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_state IS NULL OR p_state NOT IN ('quarantined','temperature_excursion','recalled','active') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: state or reason' USING ERRCODE = '22023';
  END IF;
  IF b.state = 'recalled' OR b.state = p_state OR b.state <> 'active' AND p_state NOT IN ('active','recalled') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: batch already %', b.state USING ERRCODE = '55000';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: state or reason' USING ERRCODE = '22023';
  END IF;
  IF p_state = 'active' AND NOT p_evidence THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: release_evidence' USING ERRCODE = '22023';
  END IF;
  IF p_state = 'active' AND EXISTS (SELECT 1 FROM public.stock_disposals x WHERE x.tenant_id = b.tenant_id AND x.batch_id = b.id AND x.vial_id IS NULL AND x.state = 'pending_approval') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a disposal of this batch is waiting for approval' USING ERRCODE = '55000';
  END IF;
  -- 0558: a copy of a recalled batch (a patient brought it back, an older recall of one branch) never comes back to use
  IF p_state = 'active' AND EXISTS (SELECT 1 FROM public.stock_batch_twins(b.tenant_id, b.item_id, b.batch_no, b.expiry) t WHERE t.state = 'recalled') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: recalled_elsewhere' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.stock_batch_holds (tenant_id, branch_id, batch_id, from_state, to_state, reason, by, "as")
  VALUES (b.tenant_id, b.branch_id, b.id, b.state, p_state, btrim(p_reason), p_staff, p_role) RETURNING id INTO v_hold;
  UPDATE public.stock_batches
     SET state = p_state,
         hold_reason = CASE WHEN p_state = 'active' THEN NULL ELSE btrim(p_reason) END,
         held_by = CASE WHEN p_state = 'active' THEN NULL ELSE p_staff END,
         held_at = CASE WHEN p_state = 'active' THEN NULL ELSE clock_timestamp() END
   WHERE tenant_id = b.tenant_id AND id = b.id;
  PERFORM public.audit_append('settings_change', 'stock_batch', b.id, 'success', 'stock_batch_' || p_state);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (b.branch_id, 'StockBatchHeld', 'stock_batch', b.id, jsonb_build_object('batch_id', b.id, 'state', p_state));
  RETURN v_hold;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_receive_into(p_tenant uuid, p_staff uuid, p_role text, p_branch uuid, p jsonb, p_source_kind text, p_source uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  i public.stock_items;
  v_expiry date;
  v_qty numeric;
  v_reason text := p ->> 'reason';
  v_batch uuid;
  v_depot uuid;
BEGIN
  BEGIN
    v_expiry := (p ->> 'expiry')::date;
    v_qty := (p ->> 'quantity')::numeric;
    v_depot := coalesce(NULLIF(p ->> 'depot_id', '')::uuid, public.depot_default(p_tenant, p_branch));
  EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: expiry or quantity' USING ERRCODE = '22023';
  END;
  IF NOT EXISTS (SELECT 1 FROM public.depots d WHERE d.tenant_id = p_tenant AND d.branch_id = p_branch AND d.id = v_depot AND d.active) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: depot not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO i FROM public.stock_items x WHERE x.tenant_id = p_tenant AND x.id = NULLIF(p ->> 'item_id', '')::uuid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT i.active THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the item is inactive' USING ERRCODE = '55000';
  END IF;
  IF v_expiry IS NULL OR NOT isfinite(v_expiry) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: a batch without expiry cannot be received' USING ERRCODE = '22023';
  END IF;
  IF v_expiry <= public.stock_local_date(p_tenant, p_branch, clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: expired' USING ERRCODE = 'P0422';
  END IF;
  IF v_qty IS NULL OR NOT (v_qty > 0 AND v_qty <= 1000000000 AND scale(v_qty) <= 4) OR v_reason NOT IN ('stok_awal','penerimaan') OR v_reason IS NULL
     OR coalesce(p ->> 'batch_no', '') !~ '^[A-Za-z0-9][A-Za-z0-9./-]{0,39}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: batch, quantity or reason' USING ERRCODE = '22023';
  END IF;
  -- 0171 (HYG-AUDIT-20): a Penerimaan always has its supplier (supplier_receive_into, source 'supplier_receipt'); without one only
  -- stok_awal (opening stock, Cr opening equity) is received, so no receipt credits GRNI that no supplier invoice can clear.
  IF v_reason = 'penerimaan' AND p_source_kind = 'stock_receipt' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: supplier_required' USING ERRCODE = '22023';
  END IF;
  SELECT b.id INTO v_batch FROM public.stock_batches b
   WHERE b.tenant_id = p_tenant AND b.branch_id = p_branch AND b.item_id = i.id AND b.batch_no = p ->> 'batch_no' AND b.expiry = v_expiry FOR UPDATE;
  -- 0558: recalled in any branch of the clinic, also when this branch never had it
  IF EXISTS (SELECT 1 FROM public.stock_batch_twins(p_tenant, i.id, p ->> 'batch_no', v_expiry) t WHERE t.state = 'recalled') THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: recalled' USING ERRCODE = 'P0422';
  END IF;
  IF v_batch IS NULL THEN
    INSERT INTO public.stock_batches (tenant_id, branch_id, item_id, batch_no, expiry, quantity)
    VALUES (p_tenant, p_branch, i.id, p ->> 'batch_no', v_expiry, 0) RETURNING id INTO v_batch;
  END IF;
  PERFORM public.stock_move_depot(p_tenant, v_batch, v_depot, 'receive', v_qty, v_reason, p_source_kind, p_source, p_staff, p_role, NULL);
  RETURN v_batch;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_count_add_batch(p_count uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  IF NOT v_known AND a.role <> 'pharmacist' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: only a pharmacist adds a batch of unknown source' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.stock_batch_twins(a.tenant_id, v_item, p ->> 'batch_no', v_expiry) t WHERE t.state = 'recalled') THEN -- 0558: in any branch
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: recalled' USING ERRCODE = 'P0422';
  END IF;
  SELECT * INTO b FROM public.stock_batches x
   WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.item_id = v_item AND x.batch_no = p ->> 'batch_no' AND x.expiry = v_expiry FOR UPDATE;
  IF FOUND THEN
    IF EXISTS (SELECT 1 FROM public.batch_holdings h WHERE h.tenant_id = b.tenant_id AND h.batch_id = b.id AND h.depot_id = v_depot AND h.quantity > 0)
       OR EXISTS (SELECT 1 FROM public.stock_count_lines l JOIN public.stock_counts o ON o.tenant_id = l.tenant_id AND o.id = l.count_id
                   WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.depot_id = v_depot AND o.state IN ('draft','pending_approval')) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the batch is already on the shelf list' USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM public.stock_movements m WHERE m.tenant_id = b.tenant_id AND m.batch_id = b.id AND m.depot_id = v_depot AND m.created_at > c.started_at) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the found batch moved' USING ERRCODE = '55000';
    END IF;
  ELSE
    INSERT INTO public.stock_batches (tenant_id, branch_id, item_id, batch_no, expiry, quantity)
    VALUES (a.tenant_id, a.branch_id, v_item, p ->> 'batch_no', v_expiry, 0) RETURNING * INTO b;
  END IF;
  IF NOT v_known AND b.state = 'active' THEN
      INSERT INTO public.stock_batch_holds (tenant_id, branch_id, batch_id, from_state, to_state, reason, by, "as")
      VALUES (b.tenant_id, b.branch_id, b.id, 'active', 'quarantined', 'Asal barang temuan belum diketahui', a.staff_id, a.role);
      UPDATE public.stock_batches SET state = 'quarantined', hold_reason = 'Asal barang temuan belum diketahui', held_by = a.staff_id, held_at = clock_timestamp()
       WHERE tenant_id = b.tenant_id AND id = b.id;
  END IF;
  INSERT INTO public.stock_count_lines (tenant_id, branch_id, count_id, item_id, batch_id, depot_id, system_qty, counted_qty, counted_at, counted_by, counters)
  VALUES (a.tenant_id, a.branch_id, c.id, v_item, b.id, v_depot, 0, v_qty, clock_timestamp(), a.staff_id, ARRAY[a.staff_id]) RETURNING id INTO v_line;
  INSERT INTO public.stock_count_line_notes (tenant_id, branch_id, count_id, line_id, note, by, "as")
  VALUES (a.tenant_id, a.branch_id, c.id, v_line, v_note, a.staff_id, a.role);
  PERFORM public.audit_append('settings_change', 'stock_count', c.id, 'success', 'stock_count_found');
  RETURN v_line;
END
$function$;--> statement-breakpoint
-- Since when a batch is recalled: itself, or a batch it was made from (0548). Null: it is not.
CREATE FUNCTION public.stock_recalled_at(b public.stock_batches) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN b.state = 'recalled' THEN b.held_at
    ELSE (SELECT min(i.held_at) FROM public.stock_making_of(b) m JOIN public.stock_making_lines l ON l.tenant_id = m.tenant_id AND l.making_id = m.id
            JOIN public.stock_batches i ON i.tenant_id = l.tenant_id AND i.id = l.batch_id WHERE i.state = 'recalled') END
$$;--> statement-breakpoint
-- Units of a material request that lie in the room, are not used yet, and belong to a batch that was recalled at p_at.
CREATE FUNCTION public.material_recalled(p_tenant uuid, p_request uuid, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.material_batch_ledger(p_tenant, p_request) g JOIN public.stock_batches b ON b.tenant_id = p_tenant AND b.id = g.batch_id
                  WHERE g.free > 0 AND public.stock_recalled_at(b) <= p_at)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_start(p_key text, p_visit uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.treatment_actor();
  v public.visits := public.treatment_visit_locked(a.tenant_id, a.branch_id, p_visit);
  r public.material_requests;
  v_item uuid;
  v_performer uuid;
  v_assistant uuid;
  v_supervisor uuid;
  v_room uuid;
  v_request uuid;
  g jsonb;
  b jsonb;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR (p -> 'identity_confirmed') IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: confirm the patient''s identity' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_item := NULLIF(p ->> 'plan_item_id', '')::uuid;
    v_performer := NULLIF(p ->> 'performer_id', '')::uuid;
    v_assistant := NULLIF(p ->> 'assistant_id', '')::uuid;
    v_supervisor := NULLIF(p ->> 'supervisor_id', '')::uuid;
    v_room := NULLIF(p ->> 'room_id', '')::uuid;
    v_request := NULLIF(p ->> 'material_request_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start' USING ERRCODE = '22023';
  END;
  IF v_item IS NULL OR v_performer IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: plan item and performer' USING ERRCODE = '22023';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the visit is closed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.plan_item_id = v_item) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: this item was already started on this visit' USING ERRCODE = '55000';
  END IF;
  -- People (P2-3): the assistant a room role of the branch ≠ performer; a supervisor a credentialed doctor ≠ performer.
  IF v_assistant IS NOT NULL AND (v_assistant = v_performer OR NOT (public.consent_staff_role(v.tenant_id, v_assistant, v.branch_id, 'doctor')
       OR public.consent_staff_role(v.tenant_id, v_assistant, v.branch_id, 'nurse') OR public.consent_staff_role(v.tenant_id, v_assistant, v.branch_id, 'therapist'))) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: assistant' USING ERRCODE = '22023';
  END IF;
  IF v_supervisor IS NOT NULL AND (v_supervisor = v_performer OR NOT public.consent_staff_role(v.tenant_id, v_supervisor, v.branch_id, 'doctor')
       OR NOT public.credential_valid(v_supervisor, v.branch_id, clock_timestamp())) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: supervisor' USING ERRCODE = '22023';
  END IF;
  -- The material request (P1-1): issued, unconsumed, of this visit, for this item or none, not linked elsewhere.
  IF v_request IS NOT NULL THEN
    SELECT * INTO r FROM public.material_requests x WHERE x.tenant_id = v.tenant_id AND x.id = v_request FOR UPDATE;
    IF NOT FOUND OR r.branch_id <> v.branch_id OR r.visit_id <> v.id OR (r.plan_item_id IS NOT NULL AND r.plan_item_id <> v_item) OR r.state <> 'issued'
       OR EXISTS (SELECT 1 FROM public.material_consumptions c WHERE c.tenant_id = r.tenant_id AND c.request_id = r.id)
       OR EXISTS (SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = r.tenant_id AND x.material_request_id = r.id) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: material request' USING ERRCODE = '22023';
    END IF;
    v_room := coalesce(v_room, (SELECT d.room_id FROM public.depots d WHERE d.tenant_id = r.tenant_id AND d.id = r.room_depot_id));
  END IF;
  IF v_room IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.rooms x WHERE x.tenant_id = v.tenant_id AND x.branch_id = v.branch_id AND x.id = v_room AND x.kind = 'treatment' AND x.is_active) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: room' USING ERRCODE = '22023';
  END IF;
  -- 0558: material that is in the room for this item and was recalled goes back first; a treatment that is under way is finished and recorded as it was done
  IF EXISTS (SELECT 1 FROM public.material_requests x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.state = 'issued' AND (x.id = v_request OR x.plan_item_id = v_item)
                AND public.material_recalled(x.tenant_id, x.id, clock_timestamp())) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: recalled_in_room' USING ERRCODE = 'P0422';
  END IF;
  -- The gate (0073) for this item, performer and supervisor; payment by the per-item rule (0188 treatment_payment_blocker:
  -- the item paid and not refunded, a package session, a free redo; an addition released or paid).
  g := public.treatment_start_check(v.id, ARRAY[v_item], v_performer, v_supervisor);
  b := g -> 'blockers';
  IF NOT public.treatment_item_listed(v, v_item) THEN -- 0242: a package, or a product handed over, left out or declined, from an old screen
    b := b || to_jsonb('not_in_room'::text);
  END IF;
  IF public.treatment_payment_blocker(v, v_item) IS NOT NULL THEN
    b := b || to_jsonb(public.treatment_payment_blocker(v, v_item));
  END IF;
  IF jsonb_array_length(b) > 0 THEN
    RAISE EXCEPTION 'ERR_START_BLOCKED: %', (SELECT string_agg(x, ',') FROM jsonb_array_elements_text(b) x) USING ERRCODE = 'P0422';
  END IF;
  BEGIN
    INSERT INTO public.treatment_executions (tenant_id, branch_id, visit_id, plan_item_id, room_id, material_request_id, performer_staff_id, assisting_staff_id,
                                             supervisor_staff_id, identity_confirmed, started_by, started_as, start_command_key)
    VALUES (v.tenant_id, v.branch_id, v.id, v_item, v_room, v_request, v_performer, v_assistant, v_supervisor, true, a.staff_id, a.role, p_key)
    RETURNING id INTO v_id;
    INSERT INTO public.treatment_execution_events (tenant_id, branch_id, visit_id, execution_id, kind, command_key, by, "as")
    VALUES (v.tenant_id, v.branch_id, v.id, v_id, 'start', p_key, a.staff_id, a.role);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a start with this key exists' USING ERRCODE = '23505';
  END;
  UPDATE public.visits SET treatment = 'in_progress' WHERE tenant_id = v.tenant_id AND id = v.id;
  PERFORM public.audit_append('sign', 'treatment_execution', v_id, 'success', 'treatment_started');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v.branch_id, 'TreatmentStarted', 'treatment_execution', v_id,
          jsonb_build_object('execution_id', v_id, 'visit_id', v.id, 'plan_item_id', v_item, 'performer_id', v_performer));
  RETURN v_id;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.material_consume(p_key text, p_request uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.material_actor(ARRAY['doctor','nurse','therapist']);
  r public.material_requests := public.material_request_locked(a.tenant_id, a.branch_id, p_request);
  v_id uuid;
  v_l record;
  v_al record;
  v_qty numeric;
  v_batches uuid[];
  v_takes numeric[];
  v_found boolean;
  v_at timestamptz;
  v_use text;
  v_open numeric;
  v_vial uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: consumption' USING ERRCODE = '22023';
  END IF;
  IF r.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: request %', r.state USING ERRCODE = '55000';
  END IF;
  IF p ? 'lines' THEN
    -- One line may be used from several batches: then every row names its batch, each batch once. The other rules are those of material_lines_checked.
    IF EXISTS (SELECT 1 FROM public.material_payload_lines(a.tenant_id, r.id, p -> 'lines') x
                WHERE x.request_line_id IS NULL OR x.quantity IS NULL OR scale(x.quantity) > 4 OR x.quantity > 1000000000 OR x.quantity < 0)
       OR EXISTS (SELECT 1 FROM public.material_payload_lines(a.tenant_id, r.id, p -> 'lines') x
                   GROUP BY x.request_line_id HAVING count(*) > 1 AND count(DISTINCT x.batch_id) < count(*)) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END IF;
  END IF;
  BEGIN
    INSERT INTO public.material_consumptions (tenant_id, branch_id, request_id, command_key, consumed_by, consumed_as)
    VALUES (a.tenant_id, r.branch_id, r.id, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    IF EXISTS (SELECT 1 FROM public.material_consumptions c WHERE c.tenant_id = a.tenant_id AND c.request_id = r.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the request was already consumed' USING ERRCODE = '55000';
    END IF;
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a consumption with this key exists' USING ERRCODE = '23505';
  END;
  FOR v_l IN SELECT * FROM public.material_request_lines y WHERE y.tenant_id = r.tenant_id AND y.request_id = r.id ORDER BY y.id LOOP
    v_found := false;
    IF p ? 'lines' THEN
      SELECT array_agg(z.batch_id ORDER BY z.batch_id), array_agg(z.quantity ORDER BY z.batch_id), sum(z.quantity) INTO v_batches, v_takes, v_qty
        FROM public.material_payload_lines(a.tenant_id, r.id, p -> 'lines') z WHERE z.request_line_id = v_l.id;
      v_found := v_takes IS NOT NULL;
    END IF;
    IF NOT v_found THEN
      v_qty := (SELECT coalesce(sum(g.free), 0) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id);
      v_batches := ARRAY[NULL::uuid];
      v_takes := ARRAY[v_qty];
    END IF;
    IF v_l.material_class = 'bulk' THEN
      IF v_batches[1] IS NOT NULL THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: a bulk line names no batch' USING ERRCODE = '22023';
      END IF;
      -- Impl review ce8d7903 P1: a bulk line handed to the room count must still hold its whole issue (no return or
      -- waste on it, pending or decided), and the estimate cannot exceed what is open on the line.
      IF v_qty > 0 AND (EXISTS (SELECT 1 FROM public.material_return_lines r0 WHERE r0.tenant_id = a.tenant_id AND r0.request_line_id = v_l.id)
                        OR EXISTS (SELECT 1 FROM public.material_waste_lines w0 WHERE w0.tenant_id = a.tenant_id AND w0.request_line_id = v_l.id)) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a returned or wasted bulk line cannot be consumed' USING ERRCODE = '55000';
      END IF;
      IF v_qty > (SELECT coalesce(sum(g.free), 0) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id) THEN
        RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: more than was issued and is still open on the line' USING ERRCODE = 'P0422';
      END IF;
      INSERT INTO public.material_consumption_lines (tenant_id, branch_id, request_id, consumption_id, request_line_id, item_id, batch_id, quantity, class_used, estimated)
      VALUES (a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, NULL, v_qty, 'bulk', true);
    ELSIF v_qty = 0 THEN
      INSERT INTO public.material_consumption_lines (tenant_id, branch_id, request_id, consumption_id, request_line_id, item_id, batch_id, quantity, class_used, estimated)
      VALUES (a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, NULL, 0, v_l.material_class, false);
    ELSE
      IF v_l.material_class = 'precise' AND v_batches[1] IS NULL AND (SELECT count(*) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id AND g.free > 0) > 1
         AND v_qty <> (SELECT sum(g.free) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: a precise line names its batch' USING ERRCODE = '22023';
      END IF;
      FOR i IN 1 .. cardinality(v_takes) LOOP
        FOR v_al IN SELECT * FROM public.material_allocate(a.tenant_id, r.id, v_l.id, v_batches[i], v_takes[i]) LOOP
          INSERT INTO public.material_consumption_lines (tenant_id, branch_id, request_id, consumption_id, request_line_id, item_id, batch_id, quantity, class_used, estimated)
          VALUES (a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, v_al.batch_id, v_al.take, v_l.material_class, false);
        END LOOP;
      END LOOP;
    END IF;
  END LOOP;
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = a.tenant_id
     AND b.id IN (SELECT c.batch_id FROM public.material_consumption_lines c WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id) ORDER BY b.id FOR UPDATE;
  PERFORM 1 FROM public.batch_holdings h WHERE h.tenant_id = a.tenant_id AND h.depot_id = r.room_depot_id
     AND h.batch_id IN (SELECT c.batch_id FROM public.material_consumption_lines c WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id) ORDER BY h.id FOR UPDATE;
  -- 0190: what is used beyond the sealed stock came from the open vial, which must have been within its use-by when the treatment started.
  -- A vial whose disposal waits is refused by material_vial_take; its decision cannot commit in between (tenant_actor_lock: one command per
  -- tenant at a time).
  v_at := coalesce((SELECT max(x.started_at) FROM public.treatment_executions x WHERE x.tenant_id = r.tenant_id AND x.visit_id = r.visit_id
                       AND (x.material_request_id = r.id OR x.plan_item_id = r.plan_item_id)),
                   (SELECT c.consumed_at FROM public.material_consumptions c WHERE c.tenant_id = a.tenant_id AND c.id = v_id));
  IF EXISTS (SELECT 1 FROM (SELECT c.batch_id, sum(c.quantity) q FROM public.material_consumption_lines c
                             WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id IS NOT NULL GROUP BY c.batch_id) c
               JOIN public.opened_vials v ON v.tenant_id = a.tenant_id AND v.batch_id = c.batch_id AND v.depot_id = r.room_depot_id AND v.state = 'open'
               JOIN public.batch_holdings h ON h.tenant_id = v.tenant_id AND h.batch_id = v.batch_id AND h.depot_id = v.depot_id
              WHERE v.use_by <= v_at AND h.quantity >= c.q AND h.quantity - v.remaining < c.q
                AND NOT EXISTS (SELECT 1 FROM public.stock_disposals d WHERE d.tenant_id = v.tenant_id AND d.vial_id = v.id AND d.state = 'pending_approval')) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: vial_lapsed' USING ERRCODE = 'P0422';
  END IF;
  -- 0558: recalled before the treatment began (without a treatment: before now). One that was under way keeps its true record, so the patient is found.
  IF EXISTS (SELECT 1 FROM public.material_consumption_lines c JOIN public.stock_batches b ON b.tenant_id = c.tenant_id AND b.id = c.batch_id
              WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.quantity > 0 AND public.stock_recalled_at(b) <= v_at) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: recalled_in_room' USING ERRCODE = 'P0422';
  END IF;
  -- 0217 (STOCK-07): this use takes from an opened vial (material_vial_take empties the open vial first) that another patient already had.
  v_use := (SELECT max(s.patient_use) FROM public.material_vial_shared(a.tenant_id, r.id) s
             WHERE NOT (s.patient_use = 'one' AND s.reason)
               AND EXISTS (SELECT 1 FROM public.material_consumption_lines c WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id = s.batch_id AND c.quantity > 0));
  IF v_use IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: %', CASE v_use WHEN 'tool' THEN 'tool_second_patient' ELSE 'vial_second_patient' END USING ERRCODE = 'P0422';
  END IF;
  FOR v_al IN SELECT c.batch_id, sum(c.quantity) q FROM public.material_consumption_lines c
             WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id IS NOT NULL GROUP BY c.batch_id ORDER BY c.batch_id LOOP
    v_vial := NULL;
    SELECT v.id, v.remaining INTO v_vial, v_open FROM public.opened_vials v WHERE v.tenant_id = a.tenant_id AND v.batch_id = v_al.batch_id AND v.depot_id = r.room_depot_id AND v.state = 'open';
    PERFORM public.material_vial_take(a.tenant_id, v_al.batch_id, r.room_depot_id, v_al.q);
    v_open := CASE WHEN v_vial IS NULL THEN 0 ELSE v_open - (SELECT v.remaining FROM public.opened_vials v WHERE v.tenant_id = a.tenant_id AND v.id = v_vial) END;
    PERFORM public.stock_move_depot(a.tenant_id, v_al.batch_id, r.room_depot_id, 'consume', -v_al.q, NULL, 'material_consumption', v_id, a.staff_id, a.role, NULL);
    PERFORM public.material_vial_opened(a.tenant_id, v_al.batch_id, r.room_depot_id, v_al.q - v_open, v_at, a.staff_id, a.role);
  END LOOP;
  PERFORM public.material_request_settle(a.tenant_id, r.id);
  PERFORM public.audit_append('settings_change', 'material_request', r.id, 'success', 'material_consumed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (r.branch_id, 'StockConsumed', 'material_request', r.id, jsonb_build_object('request_id', r.id, 'consumption_id', v_id));
  RETURN v_id;
END
$function$;--> statement-breakpoint
-- 0558: a recalled batch goes back to the supplier who delivered it to any branch of the clinic, up to what that supplier delivered in all and did not get back yet; a transfer brought it here,
-- and a recalled batch can not be sent on. Every other batch keeps the rule of its own branch.
CREATE OR REPLACE FUNCTION public.supplier_batch_open(p_tenant uuid, p_branch uuid, p_supplier uuid, p_batch uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH b AS (SELECT * FROM public.stock_batches x WHERE x.tenant_id = p_tenant AND x.id = p_batch),
  ids AS (SELECT t.id, t.branch_id FROM b CROSS JOIN LATERAL public.stock_batch_twins(b.tenant_id, b.item_id, b.batch_no, b.expiry) t WHERE b.state = 'recalled' AND b.branch_id = p_branch
          UNION SELECT p_batch, p_branch)
  SELECT coalesce((SELECT sum(r.quantity) FROM ids JOIN public.supplier_receipts r ON r.tenant_id = p_tenant AND r.branch_id = ids.branch_id AND r.batch_id = ids.id
                    WHERE r.supplier_id = p_supplier AND NOT public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id)), 0) -- 0234
       - coalesce((SELECT sum(x.quantity) FROM ids JOIN public.supplier_returns x ON x.tenant_id = p_tenant AND x.branch_id = ids.branch_id AND x.batch_id = ids.id
                    WHERE x.supplier_id = p_supplier), 0)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.supplier_batches(p_supplier uuid, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.tenant_id = a.tenant_id AND s.id = p_supplier) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: supplier or branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('batch_id', b.id, 'batch_no', b.batch_no, 'expiry', b.expiry, 'state', b.state, 'item', lb.name, 'unit', i.unit,
             'open', public.supplier_batch_open(b.tenant_id, v_branch, p_supplier, b.id),
             'depots', coalesce((SELECT jsonb_agg(jsonb_build_object('depot_id', d.id, 'name', d.name, 'sealed', public.supplier_depot_sealed(b.tenant_id, d.id, b.id))
                                   ORDER BY d.is_default DESC, d.name, d.id)
                                  FROM public.depots d WHERE d.tenant_id = b.tenant_id AND d.branch_id = v_branch AND d.active
                                   AND public.supplier_depot_sealed(b.tenant_id, d.id, b.id) > 0), '[]'::jsonb))
             ORDER BY b.expiry, b.batch_no, b.id)
      FROM public.stock_batches b JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
      CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
     WHERE b.tenant_id = a.tenant_id AND b.branch_id = v_branch
       AND (EXISTS (SELECT 1 FROM public.supplier_receipts r WHERE r.tenant_id = b.tenant_id AND r.branch_id = v_branch AND r.supplier_id = p_supplier AND r.batch_id = b.id)
            OR b.state = 'recalled' AND EXISTS (SELECT 1 FROM public.stock_batch_twins(b.tenant_id, b.item_id, b.batch_no, b.expiry) t -- 0558
                 JOIN public.supplier_receipts r ON r.tenant_id = t.tenant_id AND r.batch_id = t.id WHERE r.supplier_id = p_supplier))),
    '[]'::jsonb);
END
$$;--> statement-breakpoint
-- Where else this batch lies, one row per other branch (number and state, never a patient or a price), and `near`: the same number with another expiry, which a recall leaves alone.
CREATE FUNCTION public.stock_batch_elsewhere(b public.stock_batches) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('branch', y.name, 'quantity', y.q, 'state', y.s) ORDER BY y.name) FROM (
                  SELECT br.name, sum(t.quantity) AS q, CASE WHEN bool_and(t.state = 'recalled') THEN 'recalled' WHEN bool_or(t.state = 'active') THEN 'active' ELSE 'quarantined' END AS s
                    FROM public.stock_batch_twins(b.tenant_id, b.item_id, b.batch_no, b.expiry) t JOIN public.branches br ON br.tenant_id = t.tenant_id AND br.id = t.branch_id
                   WHERE t.branch_id <> b.branch_id GROUP BY br.id, br.name) y), '[]'::jsonb),
    'near', coalesce((SELECT jsonb_agg(jsonb_build_object('branch', br.name, 'quantity', x.quantity, 'expiry', x.expiry) ORDER BY br.name, x.expiry)
                        FROM public.stock_batches x JOIN public.branches br ON br.tenant_id = x.tenant_id AND br.id = x.branch_id
                       WHERE x.tenant_id = b.tenant_id AND x.item_id = b.item_id AND x.expiry <> b.expiry AND upper(x.batch_no) = upper(b.batch_no) AND x.state <> 'recalled' AND x.quantity > 0), '[]'::jsonb))
$$;--> statement-breakpoint
-- For the item page: what a recall of each batch of the active branch would touch.
CREATE FUNCTION public.stock_recall_reach(p_item uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
BEGIN
  IF a.role <> 'pharmacist' OR a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the pharmacist recalls' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_object_agg(b.id, public.stock_batch_elsewhere(b)) FROM public.stock_batches b WHERE b.tenant_id = a.tenant_id AND b.branch_id = a.branch_id AND b.item_id = p_item), '{}'::jsonb);
END
$$;--> statement-breakpoint
-- 0558: the batches of all branches. One row per batch of the active branch, with where else it lies; a batch that only other branches have is one row, marked `here` false.
CREATE OR REPLACE FUNCTION public.stock_recall_list(p_query text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist','facility_head']);
  v_q text := lower(btrim(coalesce(p_query, '')));
BEGIN
  IF length(v_q) > 80 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: query' USING ERRCODE = '22023';
  END IF;
  -- Without a query: what is recalled anywhere, or held in this branch. With one: any batch by batch number or product name.
  RETURN jsonb_build_object('today', public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp()), 'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'rows', coalesce((
      WITH hit AS MATERIALIZED (
        SELECT b.id, b.branch_id, b.item_id, b.batch_no, b.expiry
          FROM public.stock_batches b JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
         WHERE b.tenant_id = a.tenant_id
           AND CASE WHEN v_q = '' THEN b.state = 'recalled' OR b.state <> 'active' AND b.branch_id = a.branch_id ELSE strpos(lower(b.batch_no), v_q) > 0 OR strpos(lower(lb.name), v_q) > 0 END),
      shown AS (
        SELECT h.id FROM hit h WHERE h.branch_id = a.branch_id
        UNION SELECT r.id FROM hit h CROSS JOIN LATERAL (SELECT t.id FROM public.stock_batch_twins(a.tenant_id, h.item_id, h.batch_no, h.expiry) t
                                                          ORDER BY (t.branch_id = a.branch_id) DESC, (t.returned_from IS NULL) DESC, t.id LIMIT 1) r
               WHERE h.branch_id <> a.branch_id)
      SELECT jsonb_agg(j ORDER BY o, e, id) FROM (
      SELECT CASE b.state WHEN 'recalled' THEN 0 WHEN 'active' THEN 2 ELSE 1 END AS o, b.expiry AS e, b.id,
             jsonb_build_object('id', b.id, 'name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry, 'state', b.state, 'quantity', b.quantity,
               'here', b.branch_id = a.branch_id, 'branch', br.name, 'elsewhere', w.j -> 'branches', 'near', w.j -> 'near',
               'hold', (SELECT jsonb_build_object('reason', h.reason, 'at', h.at, 'from', (SELECT f.name FROM public.branches f WHERE f.tenant_id = h.tenant_id AND f.id = h.recall_branch_id AND f.id <> h.branch_id))
                          FROM public.stock_batch_holds h WHERE b.state <> 'active' AND h.tenant_id = b.tenant_id AND h.batch_id = b.id ORDER BY h.at DESC, h.id DESC LIMIT 1),
               -- the letter is one for the clinic: the newest of any branch; when it went back and the note belong to this branch
               'letter', CASE WHEN b.state = 'recalled' THEN (SELECT jsonb_build_object('class', l.recall_class, 'letter_no', l.letter_no, 'letter_date', l.letter_date, 'return_by', l.return_by,
                                   'returned_on', m.returned_on, 'note', m.note, 'contact_by', t.contact_by, 'outer_by', t.outer_by)
                                 FROM (SELECT x.* FROM public.stock_batch_twins(b.tenant_id, b.item_id, b.batch_no, b.expiry) s JOIN public.stock_recall_letters x ON x.tenant_id = s.tenant_id AND x.batch_id = s.id
                                        ORDER BY x.at DESC, x.id DESC LIMIT 1) l
                                 LEFT JOIN LATERAL (SELECT x.returned_on, x.note FROM public.stock_recall_letters x WHERE x.tenant_id = b.tenant_id AND x.batch_id = b.id ORDER BY x.at DESC, x.id DESC LIMIT 1) m ON true
                                CROSS JOIN LATERAL public.recall_times(l.recall_class, public.stock_local_date(b.tenant_id, b.branch_id, b.held_at), l.letter_date) t) END) AS j
        FROM shown JOIN public.stock_batches b ON b.tenant_id = a.tenant_id AND b.id = shown.id JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
        JOIN public.branches br ON br.tenant_id = b.tenant_id AND br.id = b.branch_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb CROSS JOIN LATERAL (SELECT public.stock_batch_elsewhere(b) AS j) w
       ORDER BY 1, 2, 3 LIMIT 101) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_batch_twins(uuid, uuid, text, date), public.stock_batch_recall_all(uuid, uuid, text, uuid, uuid, text), public.stock_recalled_at(public.stock_batches),
  public.material_recalled(uuid, uuid, timestamptz), public.stock_batch_elsewhere(public.stock_batches), public.stock_recall_reach(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_recall_reach(uuid) TO clinic_app;
