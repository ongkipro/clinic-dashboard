-- 0598_label_before_hand_over: rgoods
-- A medicine nobody had answered "dioles atau diminum" for could be handed over with "Etiket benar dan sudah ditempel" ticked, although no label could exist. The hand-over
-- also read the raw box: a cosmetic queued before 0557 and a label printed before a corrected answer passed. With that tick (the seven checks) the database now asks for the answer and for a
-- printed label of that same kind (dispensing_external, dispensing_use_open of 0557). Without the tick the reason is written, as before.
-- Body of 0548 with these conditions. Rights unchanged. Expand only: no table, nothing stored changes. Rollback: the older image goes on working; it shows the general text of a refusal.

CREATE OR REPLACE FUNCTION public.dispense_hand_over(p_key text, p_dispensing uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist','fo_cashier','doctor']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  ck constant text[] := public.dispensing_checks(d);
  v_made public.medicine_compoundings;
  v_note text := NULLIF(btrim(coalesce(p ->> 'exception_note', '')), '');
  v_block text;
  v_label text;
  v_l record;
BEGIN
  IF a.role <> 'pharmacist' THEN
    PERFORM public.cosmetic_handover_assert(d, a.role);
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'checks' - 'exception_note' - 'batches' - 'receiver' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'checks') IS DISTINCT FROM 'object'
     OR (SELECT count(*) FROM jsonb_object_keys(p -> 'checks') k) <> cardinality(ck)
     OR EXISTS (SELECT 1 FROM unnest(ck) c WHERE jsonb_typeof(p -> 'checks' -> c) IS DISTINCT FROM 'boolean')
     OR p ? 'batches' AND (jsonb_typeof(p -> 'batches') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'batches') NOT BETWEEN 1 AND 20) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the seven checks' USING ERRCODE = '22023';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) NOT BETWEEN 3 AND 500
     OR (EXISTS (SELECT 1 FROM unnest(ck) c WHERE p -> 'checks' -> c = 'false'::jsonb)) <> (v_note IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: checks_incomplete' USING ERRCODE = '22023';
  END IF;
  -- 0328: an exception or another batch than the first to expire is the pharmacist's to decide
  IF a.role <> 'pharmacist' AND (v_note IS NOT NULL OR p ? 'batches') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: pharmacist_hands_over' USING ERRCODE = '42501';
  END IF;
  IF p ? 'receiver' AND (jsonb_typeof(p -> 'receiver') IS DISTINCT FROM 'object' OR (p -> 'receiver') - 'name' - 'relation' - 'reference' <> '{}'::jsonb
       OR length(btrim(coalesce(p -> 'receiver' ->> 'name', ''))) NOT BETWEEN 2 AND 120
       OR coalesce(p -> 'receiver' ->> 'relation', '') NOT IN ('pasangan','orang_tua','anak','keluarga','pendamping','kurir')
       OR p -> 'receiver' ? 'reference' AND (p -> 'receiver' ->> 'relation' <> 'kurir' OR length(btrim(coalesce(p -> 'receiver' ->> 'reference', ''))) NOT BETWEEN 3 AND 60)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receiver' USING ERRCODE = '22023';
  END IF;
  IF d.state <> 'prepared' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  v_block := public.dispensing_blocker(d);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  END IF;
  -- GW-6: what a courier takes is paid; let out before payment it goes to the patient or her family, at the counter
  IF p -> 'receiver' ->> 'relation' = 'kurir' AND EXISTS (SELECT 1 FROM public.dispensing_releases r WHERE r.tenant_id = d.tenant_id AND r.dispensing_id = d.id AND r.kind = 'safety') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: courier_unpaid' USING ERRCODE = '55000';
  END IF;
  -- 0253 (STOCK-06): from the clinic's own start date a medicine leaves only with the days it lasts
  IF d.supply_days IS NULL AND public.dispensing_medicine(d) AND public.pharmacy_rules_on(d.tenant_id, d.branch_id, d.queued_at) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: days_missing' USING ERRCODE = '55000';
  END IF;
  IF a.role = 'pharmacist' AND public.dispensing_sipa_needed(d) AND public.pharmacy_rules_on(d.tenant_id, d.branch_id, clock_timestamp())
     AND public.pharmacist_sipa(d.tenant_id, a.staff_id, d.branch_id, public.stock_local_date(d.tenant_id, d.branch_id, clock_timestamp())) IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: %', CASE WHEN public.branch_pharmacist(d.tenant_id, d.branch_id, true) THEN 'sipa_missing' ELSE 'no_pharmacist_here' END USING ERRCODE = '42501';
  END IF;
  IF public.dispensing_compounded(d) THEN -- STOCK-21
    v_made := public.dispensing_compounding(d);
    IF v_made.id IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN EXISTS (SELECT 1 FROM public.medicine_compoundings c WHERE c.tenant_id = d.tenant_id AND c.dispensing_id = d.id) THEN 'compound_too_old' ELSE 'not_compounded' END
        USING ERRCODE = '55000';
    ELSIF NOT EXISTS (SELECT 1 FROM public.labels l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id AND l.last_printed_at >= v_made.at) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: label_not_printed' USING ERRCODE = '55000';
    END IF;
  END IF;
  -- 0598: "Etiket benar dan sudah ditempel" (the seven checks) is only said of a label that exists and says what is known now; left unticked it asks for the reason, as before.
  -- A cosmetic sold without a prescription has four checks: there the tick is about the item, its number and its date, and no label is asked; one that was printed has to be right.
  IF p -> 'checks' -> 'label' = 'true'::jsonb THEN
    SELECT l.kind INTO v_label FROM public.labels l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id;
    IF cardinality(ck) = 7 AND public.dispensing_use_open(d) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: use_required' USING ERRCODE = '22023';
    ELSIF v_label IS NULL AND (cardinality(ck) = 7 OR d.external_use) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: label_not_printed' USING ERRCODE = '55000';
    ELSIF (v_label = 'external_use') <> public.dispensing_external(d) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: label_other_kind' USING ERRCODE = '55000';
    END IF;
  END IF;
  -- The batches: the pharmacist's (each fit in the depot, summing to the quantity) or FEFO; aggregated per batch.
  BEGIN
    IF p ? 'batches' THEN
      IF (SELECT count(DISTINCT x ->> 'batch_id') <> count(*) OR sum((x ->> 'quantity')::numeric) <> d.quantity
            OR bool_or(NOT ((x ->> 'quantity')::numeric > 0 AND scale((x ->> 'quantity')::numeric) <= 4))
            OR bool_or(NOT EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id AND b.branch_id = d.branch_id
                                    AND b.id = (x ->> 'batch_id')::uuid AND b.item_id = d.stock_item_id))
            FROM jsonb_array_elements(p -> 'batches') x) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: batches' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.dispensing_lines (tenant_id, branch_id, dispensing_id, batch_id, quantity)
      SELECT d.tenant_id, d.branch_id, d.id, (x ->> 'batch_id')::uuid, (x ->> 'quantity')::numeric FROM jsonb_array_elements(p -> 'batches') x;
    ELSE
      INSERT INTO public.dispensing_lines (tenant_id, branch_id, dispensing_id, batch_id, quantity)
      SELECT d.tenant_id, d.branch_id, d.id, f.batch_id, sum(f.take) FROM public.dispensing_batches(d, d.depot_id) f GROUP BY f.batch_id;
    END IF;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: batches' USING ERRCODE = '22023';
  END;
  -- 0253: no hand-over from a batch that ends before the medicine does, nor of a compounded medicine from another preparation
  IF EXISTS (SELECT 1 FROM public.dispensing_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
              WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id AND (b.expiry < public.dispensing_until(d) OR v_made.batch_id <> b.id
                   OR EXISTS (SELECT 1 FROM public.medicine_compoundings c WHERE c.tenant_id = b.tenant_id AND c.batch_id = b.id AND c.dispensing_id <> d.id AND (public.stock_making_of(b)).id IS NULL))) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: batch_too_short' USING ERRCODE = 'P0422';
  END IF;
  -- Lock the batches then the depot's holdings in id order (lock order), re-assert fitness, move.
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id
     AND b.id IN (SELECT l.batch_id FROM public.dispensing_lines l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id) ORDER BY b.id FOR UPDATE;
  PERFORM 1 FROM public.batch_holdings h WHERE h.tenant_id = d.tenant_id AND h.depot_id = d.depot_id
     AND h.batch_id IN (SELECT l.batch_id FROM public.dispensing_lines l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id) ORDER BY h.id FOR UPDATE;
  FOR v_l IN SELECT * FROM public.dispensing_lines l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id ORDER BY l.batch_id LOOP
    PERFORM public.stock_assert_fit_depot(d.tenant_id, v_l.batch_id, d.depot_id, v_l.quantity);
    PERFORM public.material_vial_take(d.tenant_id, v_l.batch_id, d.depot_id,
      least(v_l.quantity, coalesce((SELECT v.remaining FROM public.opened_vials v WHERE v.tenant_id = d.tenant_id AND v.batch_id = v_l.batch_id AND v.depot_id = d.depot_id
                                     AND v.state = 'open' AND public.stock_vial_unfit(v) IS NULL), 0)));
    PERFORM public.stock_move_depot(d.tenant_id, v_l.batch_id, d.depot_id, 'dispense', -v_l.quantity, NULL, 'dispensing', d.id, a.staff_id, a.role, NULL);
  END LOOP;
  BEGIN
    UPDATE public.dispensings SET state = 'handed', handed_at = clock_timestamp(), handed_by = a.staff_id, hand_key = p_key, checks = p -> 'checks', exception_note = v_note,
           received_by_name = btrim(p -> 'receiver' ->> 'name'), received_by_relation = p -> 'receiver' ->> 'relation',
           received_reference = btrim(p -> 'receiver' ->> 'reference')
     WHERE tenant_id = d.tenant_id AND id = d.id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a handover with this key exists' USING ERRCODE = '23505';
  END;
  -- T-105 r8 G-VAT-S1 >>
  -- a visit selection product handed over: its exact linked live line recognises the delivered share's VAT now (BILL-6 earlier of payment
  -- or delivery; HYG-023 mechanism). Already paid → 0 more (the payment recognised it). Unlinked / fractional / counter / prescription: none.
  PERFORM public.vat_line_deliver(dl.tenant_id, dl.id, greatest(ceil(d.quantity), (SELECT sum(ceil(x.quantity)) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.state = 'handed' AND (x.invoice_line_id = dl.id OR x.id = dl.dispensing_id OR x.selection_item_id = dl.selection_item_id)))::bigint, dl.quantity, clock_timestamp(), d.id)
     FROM public.invoice_lines dl JOIN public.invoices di ON di.tenant_id = dl.tenant_id AND di.id = dl.invoice_id AND di.state = 'issued'
    WHERE dl.tenant_id = d.tenant_id AND (dl.id = public.dispensing_exact_line(d) AND dl.dispensing_id = d.id
       OR d.selection_item_id IS NOT NULL AND d.quantity = trunc(d.quantity) AND dl.selection_item_id = d.selection_item_id
       OR d.part > 1 AND dl.id = d.invoice_line_id); -- 0253: a later part, over all the parts handed so far
  -- T-105 r8 G-VAT-S1 <<
  IF d.visit_id IS NOT NULL THEN
    PERFORM public.pharmacy_visit_steps(d.tenant_id, d.visit_id);
  END IF;
  PERFORM public.audit_append('sign', 'dispensing', d.id, 'success', 'dispensing_handed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (d.branch_id, CASE WHEN d.prescription_item_id IS NOT NULL THEN 'MedicationDispensed' ELSE 'ProductHandedOver' END, 'dispensing', d.id,
          jsonb_strip_nulls(jsonb_build_object('dispensing_id', d.id, 'visit_id', d.visit_id, 'invoice_line_id', d.invoice_line_id)));
END
$function$;
