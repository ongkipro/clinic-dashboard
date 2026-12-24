-- 0314_outside_review_stock_3: r-stock. Expand-only: replaced functions only, no row changes, no new rights. Second look of the outside review of stock and purchasing; belongs after 0295 and 0305.
-- A correction only spoils the states that held its receipt: a state after an earlier correction stays usable, one that held goods taken back later does not.
CREATE OR REPLACE FUNCTION public.stock_cost_before_receipt(p_movement uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  -- the unit cost of the item before the receipt that this correction takes back; null = it had none
  SELECT round(p.value_after::numeric / (p.quantity_after - p.uncosted_after), 4)
    FROM public.stock_movements c JOIN public.stock_movement_values p ON p.tenant_id = c.tenant_id AND p.branch_id = c.branch_id AND p.item_id = c.item_id
   WHERE c.id = p_movement AND c.source_kind = 'receipt_correction' AND p.quantity_after > p.uncosted_after
     AND p.seq < (SELECT min(m.seq) FROM public.stock_movements m WHERE m.tenant_id = c.tenant_id AND m.source_kind = 'supplier_receipt' AND m.item_id = c.item_id
                    AND m.source_id IN (SELECT o.id FROM public.supplier_receipts r JOIN public.supplier_receipts o ON o.tenant_id = r.tenant_id AND o.source_kind = r.source_kind AND o.source_id = r.source_id
                                         WHERE r.tenant_id = c.tenant_id AND r.id = c.source_id))
     -- not a state that held a receipt which was taken back after it
     AND NOT EXISTS (SELECT 1 FROM public.stock_movements k JOIN public.stock_movements m ON m.tenant_id = k.tenant_id AND m.batch_id = k.batch_id AND m.source_kind = 'supplier_receipt' AND m.source_id = k.source_id
                      WHERE k.tenant_id = p.tenant_id AND k.branch_id = p.branch_id AND k.item_id = p.item_id AND k.source_kind = 'receipt_correction' AND k.seq > p.seq AND m.seq <= p.seq)
   ORDER BY p.seq DESC LIMIT 1
$function$;--> statement-breakpoint
-- Refused goods hold up payment in advance until as much of their batch went back since they came; approved goods of the same batch do not count.
CREATE OR REPLACE FUNCTION public.supplier_advance_block(p_tenant uuid, p_branch uuid, p_supplier uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  -- why this supplier gets no money in advance at this branch: goods the owner did not approve are on an open invoice, or still here
  SELECT x.why FROM (
    SELECT public.payable_block(i.tenant_id, i.id) AS why FROM public.supplier_invoices i
     WHERE i.tenant_id = p_tenant AND i.branch_id = p_branch AND i.supplier_id = p_supplier AND i.state = 'open'
    UNION ALL
    SELECT public.receipt_review_block(r.tenant_id, r.source_id) FROM public.goods_receipt_reviews v
      JOIN public.supplier_receipts r ON r.tenant_id = v.tenant_id AND r.source_kind = v.source_kind AND r.source_id = v.source_id
     WHERE v.tenant_id = p_tenant AND v.branch_id = p_branch AND v.supplier_id = p_supplier AND NOT public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id)
       -- more refused goods of the batch came since this receipt than went back
       AND (SELECT sum(o.quantity) FROM public.supplier_receipts o WHERE o.tenant_id = r.tenant_id AND o.branch_id = r.branch_id AND o.supplier_id = r.supplier_id AND o.batch_id = r.batch_id
               AND o.received_at >= r.received_at AND NOT public.goods_receipt_reversed(o.tenant_id, o.source_kind, o.source_id) AND public.receipt_review_block(o.tenant_id, o.source_id) IS NOT NULL)
           > coalesce((SELECT sum(t.quantity) FROM public.supplier_returns t WHERE t.tenant_id = r.tenant_id AND t.branch_id = r.branch_id AND t.supplier_id = r.supplier_id AND t.batch_id = r.batch_id
               AND t.returned_at >= r.received_at), 0)) x
   WHERE x.why IS NOT NULL ORDER BY x.why = 'owner_review_refused' DESC, x.why LIMIT 1
$function$;--> statement-breakpoint
-- On an invoice the owner did not approve, the credit of returned goods settles at most the invoice's own part for that batch.
CREATE OR REPLACE FUNCTION public.supplier_credit_apply(p_key text, p_credit_note uuid, p_invoice uuid, p_amount bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.stock_actor(ARRAY['finance'], 'operations', NULL); -- the actor lock first (review 2665ab81 P1-1)
  c public.supplier_credit_notes;
  inv public.supplier_invoices;
  v_take bigint;
  v_why text;
  v_cap numeric;
BEGIN
  IF p_amount IS NOT NULL AND NOT (p_amount BETWEEN 1 AND 1000000000000000000) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: amount' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO c FROM public.supplier_credit_notes x WHERE x.tenant_id = a.tenant_id AND x.id = p_credit_note FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: credit note not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO inv FROM public.supplier_invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice FOR UPDATE;
  IF NOT FOUND OR inv.branch_id <> c.branch_id OR inv.supplier_id <> c.supplier_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  v_why := public.payable_block(inv.tenant_id, inv.id);
  IF v_why IS NOT NULL THEN
    -- the unapproved lines of the returned batch that came before the return, with their share of the tax, less what credit of that batch already settled here
    SELECT ceil(inv.total * sum(l.amount) FILTER (WHERE r.batch_id = x.batch_id AND x.returned_at >= r.received_at AND public.receipt_review_block(r.tenant_id, r.source_id) IS NOT NULL) / NULLIF(sum(l.amount), 0))
           - coalesce((SELECT sum(o.amount) FROM public.supplier_credit_applications o JOIN public.supplier_credit_notes n ON n.tenant_id = o.tenant_id AND n.id = o.credit_note_id
                         JOIN public.supplier_returns z ON z.tenant_id = n.tenant_id AND z.id = n.return_id
                        WHERE o.tenant_id = inv.tenant_id AND o.invoice_id = inv.id AND NOT o.reversed AND z.batch_id = x.batch_id), 0) INTO v_cap
      FROM public.supplier_returns x JOIN public.supplier_invoice_lines l ON l.tenant_id = x.tenant_id AND l.invoice_id = inv.id AND NOT l.reversed
      JOIN public.supplier_receipts r ON r.tenant_id = l.tenant_id AND r.id = l.receipt_id
     WHERE x.tenant_id = c.tenant_id AND x.id = c.return_id GROUP BY x.batch_id;
    IF coalesce(v_cap, 0) <= 0 THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: %', v_why USING ERRCODE = '42501';
    END IF;
  END IF;
  v_take := least(coalesce(p_amount, c.available_amount), CASE WHEN c.state = 'live' THEN c.available_amount ELSE 0 END,
                  CASE WHEN inv.state = 'open' THEN inv.total - inv.paid_amount - inv.credited_amount ELSE 0 END, coalesce(v_cap, inv.total));
  IF v_take <= 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: nothing_to_apply' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.supplier_credit_applications (tenant_id, branch_id, supplier_id, credit_note_id, invoice_id, amount, command_key, applied_by)
    VALUES (c.tenant_id, c.branch_id, c.supplier_id, c.id, inv.id, v_take, p_key, a.staff_id);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: an application with this key exists' USING ERRCODE = '23505';
  END;
  UPDATE public.supplier_invoices SET credited_amount = credited_amount + v_take,
         state = CASE WHEN paid_amount + credited_amount + v_take = total THEN 'paid' ELSE 'open' END
   WHERE tenant_id = inv.tenant_id AND id = inv.id;
  UPDATE public.supplier_credit_notes SET available_amount = available_amount - v_take WHERE tenant_id = c.tenant_id AND id = c.id;
  PERFORM public.audit_append('money_correction', 'supplier_credit_note', c.id, 'success', 'supplier_credit_applied');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (c.branch_id, 'SupplierCreditApplied', 'supplier_credit_note', c.id, jsonb_build_object('credit_note_id', c.id, 'invoice_id', inv.id));
  RETURN v_take;
END
$function$;--> statement-breakpoint
-- A line without a price takes the price of its own prepared line, also when its batch number was corrected; a prepared line without a price leaves it to the order.
CREATE OR REPLACE FUNCTION public.goods_receipt_submit(p_key text, p_branch uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  -- Terima Barang. p: goods_receipt_record's payload + check {checked, temperature, mismatch} + draft_id (the prepared receipt a pharmacist confirms).
  -- Purchasing with medicine, or with an order of their own, only prepares: the pharmacist's confirmation puts it into stock (STOCK-33).
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', p_branch);
  v_body jsonb;
  v_check jsonb := coalesce(p -> 'check', '{}'::jsonb);
  v_rules boolean;
  v_med boolean;
  v_cold boolean;
  v_temp numeric;
  v_po uuid;
  d public.goods_receipt_drafts;
  v_id uuid;
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'lines') NOT BETWEEN 1 AND 100
     OR NULLIF(p ->> 'po_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE coalesce(x ->> 'item_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
     OR jsonb_typeof(v_check) <> 'object' OR v_check - 'checked' - 'temperature' - 'mismatch' <> '{}'::jsonb
     OR v_check ? 'checked' AND jsonb_typeof(v_check -> 'checked') <> 'boolean'
     OR v_check ? 'temperature' AND coalesce(v_check ->> 'temperature', '') !~ '^-?[0-9]{1,2}([.][0-9])?$'
     OR v_check ? 'mismatch' AND length(btrim(coalesce(v_check ->> 'mismatch', ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
  END IF;
  v_body := p - 'check' - 'draft_id';
  v_temp := (v_check ->> 'temperature')::numeric;
  IF v_temp NOT BETWEEN -80 AND 60 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
  END IF;
  v_rules := public.purchasing_rules_on(a.tenant_id, a.branch_id, clock_timestamp());
  SELECT coalesce(bool_or(public.stock_item_medicine(i)), false), coalesce(bool_or(public.stock_item_medicine(i) AND i.storage = 'dingin'), false) INTO v_med, v_cold
    FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id::text IN (SELECT x ->> 'item_id' FROM jsonb_array_elements(p -> 'lines') x);
  v_po := CASE WHEN coalesce(p ->> 'po_id', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (p ->> 'po_id')::uuid END;
  IF v_rules AND a.role = 'purchasing' AND (v_med OR EXISTS (SELECT 1 FROM public.purchase_orders o WHERE o.tenant_id = a.tenant_id AND o.id = v_po AND o.created_by = a.staff_id)) THEN
    PERFORM public.goods_receipt_prepare_check(a.tenant_id, a.branch_id, v_body, v_po);
    BEGIN
      INSERT INTO public.goods_receipt_drafts (tenant_id, branch_id, supplier_id, po_id, receipt, checks, command_key, prepared_by)
      VALUES (a.tenant_id, a.branch_id, (p ->> 'supplier_id')::uuid, v_po, v_body, v_check, p_key, a.staff_id) RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      IF EXISTS (SELECT 1 FROM public.goods_receipt_drafts x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key) THEN
        RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a prepared receipt with this key exists' USING ERRCODE = '23505';
      END IF;
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: draft_waiting' USING ERRCODE = '55000';
    END;
    PERFORM public.audit_append('settings_change', 'goods_receipt_draft', v_id, 'success', 'goods_receipt_prepared');
    RETURN jsonb_build_object('draft_id', v_id);
  END IF;
  IF v_rules AND v_med THEN
    IF v_check -> 'checked' IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: goods_unchecked' USING ERRCODE = '22023';
    END IF;
    IF v_cold AND v_temp IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: arrival_temperature' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF p ? 'draft_id' THEN
    SELECT * INTO d FROM public.goods_receipt_drafts x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id::text = p ->> 'draft_id' FOR UPDATE;
    IF NOT FOUND OR a.role <> 'pharmacist' THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: prepared receipt not found' USING ERRCODE = 'P0002';
    END IF;
    IF d.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: draft_closed' USING ERRCODE = '55000';
    END IF;
    IF d.po_id IS DISTINCT FROM v_po OR d.supplier_id::text IS DISTINCT FROM p ->> 'supplier_id' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
    END IF;
    -- the pharmacist does not see prices: a line takes the price of its prepared line, whatever price it was sent with. With another batch number: a line whose
    -- batch nobody names, then the same place in the form (sorted as goods_receipt_draft_json does) when no line was added or left out, then expiry and quantity
    SELECT jsonb_set(v_body, '{lines}', jsonb_agg(CASE WHEN c.place IS NULL THEN x ELSE jsonb_strip_nulls((x - 'unit_cost') || jsonb_build_object('unit_cost', c.cost)) END ORDER BY i)) INTO v_body
      FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY AS n(x, i)
      LEFT JOIN LATERAL (SELECT o.y -> 'unit_cost' AS cost, o.place
                           FROM (SELECT z.y, row_number() OVER (ORDER BY lb.name, z.y ->> 'batch_no', z.j) AS place FROM jsonb_array_elements(d.receipt -> 'lines') WITH ORDINALITY AS z(y, j)
                                   JOIN public.stock_items it ON it.tenant_id = d.tenant_id AND it.id::text = z.y ->> 'item_id' CROSS JOIN LATERAL public.stock_item_label(it.tenant_id, it.catalog_item_id) lb) o
                          WHERE o.y ->> 'item_id' = x ->> 'item_id'
                          ORDER BY (o.y ->> 'batch_no', o.y ->> 'expiry') IS NOT DISTINCT FROM (x ->> 'batch_no', x ->> 'expiry') DESC, o.y ->> 'batch_no' IS NOT DISTINCT FROM x ->> 'batch_no' DESC,
                                   EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') w WHERE w ->> 'item_id' = o.y ->> 'item_id' AND w ->> 'batch_no' = o.y ->> 'batch_no'),
                                   (jsonb_array_length(p -> 'lines') = jsonb_array_length(d.receipt -> 'lines') AND o.place = i) DESC,
                                   o.y ->> 'expiry' IS NOT DISTINCT FROM x ->> 'expiry' DESC, o.y ->> 'quantity' IS NOT DISTINCT FROM x ->> 'quantity' DESC, o.place = i DESC, o.place LIMIT 1) c ON true;
  END IF;
  IF (SELECT sum(CASE WHEN x ->> 'quantity' ~ '^[0-9]{1,10}([.][0-9]{1,4})?$' AND x ->> 'unit_cost' ~ '^[0-9]{1,10}$' THEN (x ->> 'quantity')::numeric * (x ->> 'unit_cost')::numeric END)
        FROM jsonb_array_elements(v_body -> 'lines') x) > 1000000000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt_amount' USING ERRCODE = '22023';
  END IF;
  v_id := public.goods_receipt_record(p_key, p_branch, v_body);
  IF v_check <> '{}'::jsonb THEN
    INSERT INTO public.goods_receipt_checks (tenant_id, branch_id, receipt_id, checked, temperature, mismatch, recorded_by)
    VALUES (a.tenant_id, a.branch_id, v_id, coalesce((v_check ->> 'checked')::boolean, false), v_temp, btrim(v_check ->> 'mismatch'), a.staff_id);
  END IF;
  IF d.id IS NOT NULL THEN
    UPDATE public.goods_receipt_drafts SET receipt_id = v_id, closed_by = a.staff_id, closed_at = clock_timestamp() WHERE tenant_id = d.tenant_id AND id = d.id;
  END IF;
  RETURN jsonb_build_object('receipt_id', v_id);
END
$function$;--> statement-breakpoint
-- A disposal is decided, also refused, only by who may approve it; goods that became fit while it waited are not destroyed.
CREATE OR REPLACE FUNCTION public.stock_disposal_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  d public.stock_disposals;
BEGIN
  IF NEW.type <> 'disposal' OR NEW.subject_kind <> 'stock_disposal' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO d FROM public.stock_disposals WHERE tenant_id = NEW.tenant_id AND approval_id = NEW.id AND state = 'pending_approval' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF NEW.state IN ('approved','rejected') THEN
    IF d.level = 'owner' AND NEW.decided_as <> 'owner' THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: the owner approves this disposal' USING ERRCODE = '42501';
    END IF;
    IF NEW.decided_by = d.witness_id THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: the witness cannot approve the disposal' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF NEW.state = 'approved' THEN
    IF EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id AND b.id = d.batch_id AND public.stock_unfit_reason(b) IS NULL)
       AND (d.vial_id IS NULL OR d.cause IN ('recalled','quarantined','temperature_excursion')
                                 AND EXISTS (SELECT 1 FROM public.opened_vials v WHERE v.tenant_id = d.tenant_id AND v.id = d.vial_id AND v.use_by > clock_timestamp())) THEN
      RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: the batch is fit again' USING ERRCODE = 'P0422';
    END IF;
    UPDATE public.stock_disposals SET state = 'posted', closed_at = clock_timestamp() WHERE tenant_id = d.tenant_id AND id = d.id RETURNING * INTO d;
    PERFORM public.stock_disposal_post(d, NEW.decided_by, NEW.decided_as);
  ELSIF NEW.state IN ('rejected','cancelled') THEN
    UPDATE public.stock_disposals SET state = NEW.state, closed_at = clock_timestamp() WHERE tenant_id = d.tenant_id AND id = d.id;
  END IF;
  RETURN NULL;
END
$function$;--> statement-breakpoint
-- Only a pharmacist changes the registration number so that a medicine stops being one, or gives a number to a product found without one on the pack.
CREATE OR REPLACE FUNCTION public.stock_item_save(p_item uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  o public.stock_items;
  n public.stock_items;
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
    o := i;
    o.toxin := false; -- the mark must not cover a changed number: it can be taken off later
    n := o;
    n.registration_no := NULLIF(btrim(p ->> 'registration_no'), '');
    IF a.role <> 'pharmacist' AND n.registration_no IS DISTINCT FROM i.registration_no
       AND (public.stock_item_medicine(o) AND NOT public.stock_item_medicine(n)
            OR coalesce(btrim(i.registration_no), '') = '' AND (SELECT x.no_pack_number FROM public.stock_item_profiles x WHERE x.tenant_id = i.tenant_id AND x.item_id = i.id ORDER BY x.at DESC, x.id DESC LIMIT 1)) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: pharmacist_number' USING ERRCODE = '42501';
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
$function$;--> statement-breakpoint
-- What an issue takes from the opened vial of the store stays an opened vial in the room, with its opening and use-by time (rules 149 and 165). One vial of a batch is open per
-- room: with another fit one there, the record goes on with the earlier times.
CREATE OR REPLACE FUNCTION public.material_issue(p_key text, p_request uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.material_actor(ARRAY['pharmacist']);
  r public.material_requests := public.material_request_locked(a.tenant_id, a.branch_id, p_request);
  s public.depots;
  v_id uuid;
  v_l record;
  v_pk record;
  v_qty numeric;
  v_src public.opened_vials;
  v_room public.opened_vials;
  v_part numeric;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR (p ? 'lines' AND jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: issue' USING ERRCODE = '22023';
  END IF;
  IF r.state <> 'open' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: request %', r.state USING ERRCODE = '55000';
  END IF;
  SELECT * INTO s FROM public.depots d WHERE d.tenant_id = a.tenant_id AND d.branch_id = r.branch_id AND d.id = NULLIF(p ->> 'from_depot_id', '')::uuid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: depot not found' USING ERRCODE = 'P0002';
  END IF;
  IF s.kind = 'ruang' OR NOT s.active THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: source depot' USING ERRCODE = '22023';
  END IF;
  IF p ? 'lines' AND (SELECT count(DISTINCT x ->> 'item_id') <> count(*) FROM jsonb_array_elements(p -> 'lines') x) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
  END IF;
  IF p ? 'lines' AND EXISTS (
       SELECT 1 FROM jsonb_array_elements(p -> 'lines') x
        WHERE NOT EXISTS (SELECT 1 FROM public.material_request_lines rq WHERE rq.tenant_id = r.tenant_id AND rq.request_id = r.id AND rq.item_id::text = x ->> 'item_id')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.material_issues (tenant_id, branch_id, request_id, from_depot_id, command_key, issued_by, issued_as)
    VALUES (a.tenant_id, r.branch_id, r.id, s.id, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: an issue with this key exists' USING ERRCODE = '23505';
  END;
  FOR v_l IN SELECT * FROM public.material_request_lines x WHERE x.tenant_id = r.tenant_id AND x.request_id = r.id ORDER BY x.id LOOP
    BEGIN
      v_qty := coalesce((SELECT (x ->> 'quantity')::numeric FROM jsonb_array_elements(p -> 'lines') x WHERE x ->> 'item_id' = v_l.item_id::text LIMIT 1), v_l.requested_qty);
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END;
    IF v_qty IS NULL OR NOT (v_qty > 0 AND v_qty <= v_l.requested_qty AND scale(v_qty) <= 4) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: an issued quantity is above zero and at most the requested' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.material_issue_lines (tenant_id, branch_id, request_id, issue_id, request_line_id, item_id, batch_id, quantity)
    SELECT a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, f.batch_id, sum(f.take)
      FROM public.stock_fefo_depot(a.tenant_id, s.id, v_l.item_id, v_qty) f GROUP BY f.batch_id;
  END LOOP;
  -- Lock the batches then the source and room holdings in id order before the legs (lock order).
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = a.tenant_id
     AND b.id IN (SELECT il.batch_id FROM public.material_issue_lines il WHERE il.tenant_id = a.tenant_id AND il.issue_id = v_id) ORDER BY b.id FOR UPDATE;
  PERFORM 1 FROM public.batch_holdings h WHERE h.tenant_id = a.tenant_id AND h.depot_id IN (s.id, r.room_depot_id)
     AND h.batch_id IN (SELECT il.batch_id FROM public.material_issue_lines il WHERE il.tenant_id = a.tenant_id AND il.issue_id = v_id) ORDER BY h.id FOR UPDATE;
  FOR v_pk IN SELECT * FROM public.material_issue_lines il WHERE il.tenant_id = a.tenant_id AND il.issue_id = v_id ORDER BY il.batch_id LOOP
    -- The fit open vial of the source depot is taken first by FEFO (tier 1): run it down by what it gave.
    SELECT * INTO v_src FROM public.opened_vials v WHERE v.tenant_id = a.tenant_id AND v.batch_id = v_pk.batch_id AND v.depot_id = s.id
       AND v.state = 'open' AND public.stock_vial_unfit(v) IS NULL;
    v_part := least(v_pk.quantity, coalesce(v_src.remaining, 0));
    PERFORM public.material_vial_take(a.tenant_id, v_pk.batch_id, s.id, v_part);
    PERFORM public.stock_move_depot(a.tenant_id, v_pk.batch_id, s.id, 'issue', -v_pk.quantity, NULL, 'material_issue', v_id, a.staff_id, a.role, 'out');
    PERFORM public.stock_move_depot(a.tenant_id, v_pk.batch_id, r.room_depot_id, 'issue', v_pk.quantity, NULL, 'material_issue', v_id, a.staff_id, a.role, 'in');
    IF v_part > 0 THEN
      SELECT * INTO v_room FROM public.opened_vials v WHERE v.tenant_id = a.tenant_id AND v.batch_id = v_pk.batch_id AND v.depot_id = r.room_depot_id AND v.state = 'open' FOR UPDATE;
      IF v_room.id IS NOT NULL THEN
        IF public.stock_vial_unfit(v_room) IS NOT NULL THEN
          RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a lapsed vial is open' USING ERRCODE = '55000';
        END IF;
        UPDATE public.opened_vials SET remaining = 0, state = 'finished', closed_at = clock_timestamp() WHERE tenant_id = v_room.tenant_id AND id = v_room.id;
      END IF;
      INSERT INTO public.opened_vials (tenant_id, branch_id, batch_id, depot_id, opened_by, opened_as, opened_at, use_by, remaining)
      VALUES (a.tenant_id, r.branch_id, v_pk.batch_id, r.room_depot_id, v_src.opened_by, v_src.opened_as, least(v_src.opened_at, v_room.opened_at), least(v_src.use_by, v_room.use_by),
              v_part + coalesce(v_room.remaining, 0));
    END IF;
  END LOOP;
  UPDATE public.material_requests SET state = 'issued' WHERE tenant_id = r.tenant_id AND id = r.id;
  PERFORM public.audit_append('settings_change', 'material_request', r.id, 'success', 'material_issued');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (r.branch_id, 'StockIssued', 'material_request', r.id, jsonb_build_object('request_id', r.id, 'issue_id', v_id));
  RETURN v_id;
END
$function$;
