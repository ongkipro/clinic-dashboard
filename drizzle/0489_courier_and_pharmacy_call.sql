-- 0489_courier_and_pharmacy_call: wgoods (GW-6). A paid product leaves with a courier: his name and the parcel number stay with the hand-over. The pharmacist calls who waits, to the pharmacy room only.
ALTER TABLE public.dispensings ADD COLUMN received_reference text;--> statement-breakpoint
ALTER TABLE public.dispensings DROP CONSTRAINT dispensings_receiver_check;--> statement-breakpoint
ALTER TABLE public.dispensings ADD CONSTRAINT dispensings_receiver_check CHECK ((received_by_name IS NULL) = (received_by_relation IS NULL)
      AND (received_by_name IS NULL OR state = 'handed' AND length(btrim(received_by_name)) BETWEEN 2 AND 120
           AND received_by_relation IN ('pasangan','orang_tua','anak','keluarga','pendamping','kurir'))
      AND (received_reference IS NULL OR received_by_relation IS NOT DISTINCT FROM 'kurir' AND length(btrim(received_reference)) BETWEEN 3 AND 60));--> statement-breakpoint
-- dispense_hand_over: from 0328, with the courier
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
  IF d.external_use AND p -> 'checks' -> 'label' = 'true'::jsonb
     AND NOT EXISTS (SELECT 1 FROM public.labels l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id AND l.kind = 'external_use') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: label_not_printed' USING ERRCODE = '55000';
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
                   OR EXISTS (SELECT 1 FROM public.medicine_compoundings c WHERE c.tenant_id = b.tenant_id AND c.batch_id = b.id AND c.dispensing_id <> d.id))) THEN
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
$function$;--> statement-breakpoint
-- pharmacy_dispensing_get: from 0408, with the parcel number and today's parcel of the same patient
CREATE OR REPLACE FUNCTION public.pharmacy_dispensing_get(p_dispensing uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist','doctor','facility_head','records_officer']);
  d public.dispensings;
  pi public.prescription_items;
  rx public.prescriptions;
BEGIN
  SELECT * INTO d FROM public.dispensings x WHERE x.tenant_id = a.tenant_id AND x.id = p_dispensing;
  IF NOT FOUND OR d.branch_id <> a.branch_id OR NOT public.pharmacy_readable(d.tenant_id, d.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: dispensing not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pi FROM public.prescription_items x WHERE x.tenant_id = d.tenant_id AND x.id = d.prescription_item_id;
  SELECT * INTO rx FROM public.prescriptions x WHERE x.tenant_id = d.tenant_id AND x.id = pi.prescription_id;
  PERFORM public.audit_append('clinical_read', 'dispensing', d.id, 'success', 'dispensing_viewed');
  RETURN public.pharmacy_dispensing_row(d) || jsonb_build_object(
    'class', (SELECT public.registration_class(si.registration_no) FROM public.stock_items si WHERE si.tenant_id = d.tenant_id AND si.id = d.stock_item_id),
    -- P3: null = fine or not asked; 'own' the reader has no SIPA here today, 'branch' nobody has. sipa_stops: the start date has passed, so the hand-over is refused
    'sipa', CASE WHEN a.role = 'pharmacist' AND d.state IN ('queued','prepared') AND public.dispensing_sipa_needed(d)
                  AND public.pharmacist_sipa(d.tenant_id, a.staff_id, d.branch_id, public.stock_local_date(d.tenant_id, d.branch_id, clock_timestamp())) IS NULL
                 THEN CASE WHEN public.branch_pharmacist(d.tenant_id, d.branch_id, true) THEN 'own' ELSE 'branch' END END,
    'sipa_stops', public.pharmacy_rules_on(d.tenant_id, d.branch_id, clock_timestamp()),
    'receiver', CASE WHEN d.received_by_name IS NOT NULL THEN jsonb_build_object('name', d.received_by_name, 'relation', d.received_by_relation, 'reference', d.received_reference) END,
    -- GW-6: the parcel of today for the same patient, so its next item is not typed again
    'parcel', CASE WHEN d.state = 'prepared' THEN (SELECT jsonb_build_object('name', o.received_by_name, 'relation', o.received_by_relation, 'reference', o.received_reference) FROM public.dispensings o
        WHERE o.tenant_id = d.tenant_id AND o.branch_id = d.branch_id AND o.patient_id = d.patient_id AND o.state = 'handed' AND o.received_by_relation = 'kurir'
          AND public.stock_local_date(o.tenant_id, o.branch_id, o.handed_at) = public.stock_local_date(d.tenant_id, d.branch_id, clock_timestamp()) ORDER BY o.handed_at DESC LIMIT 1) END,
    'birth_date', (SELECT pt.birth_date FROM public.patients pt WHERE pt.tenant_id = d.tenant_id AND pt.id = d.patient_id),
    'cautions', public.exam_cautions(d.tenant_id, d.patient_id),
    -- never: no answer anywhere; unknown: only "Tidak tahu"; asked: an answer (an allergy, or that there is none)
    'allergy_history', (CASE public.patient_allergy_answer(d.tenant_id, d.patient_id) WHEN 'ask' THEN 'never' WHEN 'unknown' THEN 'unknown' ELSE 'asked' END),
    'prescription', CASE WHEN rx.id IS NOT NULL THEN jsonb_build_object('id', rx.id, 'state', rx.state, 'is_acute', rx.is_acute, 'signed_at', rx.signed_at,
      'valid_until', rx.valid_until, 'prescriber', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = rx.tenant_id AND s.id = rx.prescriber_staff_id),
      'signa', pi.signa, 'kfa_code', pi.kfa_code, 'item_id', pi.id, 'quantity', pi.quantity, 'repeats', pi.repeats, 'supply_days', pi.supply_days,
      'handed', (SELECT coalesce(sum(x.quantity), 0) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.prescription_item_id = pi.id AND x.state = 'handed')) END,
    'compounding', (SELECT jsonb_build_object('batch_no', b.batch_no, 'use_by', m.use_by, 'storage', m.storage, 'at', m.at, 'quantity', m.quantity, 'ingredients', m.ingredients, 'form', m.form, 'use_by_reason', m.use_by_reason,
                              'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = m.tenant_id AND s.id = m.by), 'hand_by', public.stock_local_date(m.tenant_id, m.branch_id, m.at) + public.compounding_wait_days(d.external_use))
                      FROM public.dispensing_compounding(d) m JOIN public.stock_batches b ON b.tenant_id = m.tenant_id AND b.id = m.batch_id),
    'compounding_old', d.state IN ('queued','prepared') AND (public.dispensing_compounding(d)).id IS NULL
      AND EXISTS (SELECT 1 FROM public.medicine_compoundings m WHERE m.tenant_id = d.tenant_id AND m.dispensing_id = d.id),
    'splits', coalesce((SELECT jsonb_agg(jsonb_build_object('at', s.at, 'before', s.quantity_before, 'now', s.quantity_now, 'paid', s.rest_dispensing_id IS NOT NULL) ORDER BY s.at, s.id)
                          FROM public.dispensing_splits s WHERE s.tenant_id = d.tenant_id AND s.dispensing_id = d.id), '[]'::jsonb),
    'checks', d.checks, 'exception_note', d.exception_note, 'cancel_reason', d.cancel_reason,
    'handed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.handed_by),
    'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id', l.batch_id, 'batch_no', b.batch_no, 'expiry', b.expiry, 'quantity', l.quantity) ORDER BY b.expiry, l.batch_id)
                           FROM public.dispensing_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
                          WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
-- Panggil ke Apotek: the visit's own ticket of today, from the counter where something of hers is ready. queue_call stays the front office's: any room.
CREATE FUNCTION public.pharmacy_call(p_visit uuid, p_room uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  t public.queue_tickets;
BEGIN
  SELECT * INTO t FROM public.queue_tickets x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.visit_id = p_visit
     AND x.queue_date = public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp()) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: no_ticket_today' USING ERRCODE = 'P0002';
  END IF;
  IF t.state = 'done' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: ticket_done' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.rooms r WHERE r.tenant_id = t.tenant_id AND r.branch_id = t.branch_id AND r.id = p_room AND r.is_active AND r.kind = 'pharmacy') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: pharmacy_room_only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = t.tenant_id AND d.visit_id = t.visit_id AND d.state = 'prepared') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: nothing_ready' USING ERRCODE = '55000';
  END IF;
  UPDATE public.queue_tickets SET state = 'called', called_at = clock_timestamp(), called_by = a.staff_id, room_id = p_room WHERE tenant_id = t.tenant_id AND id = t.id;
  PERFORM public.queue_changed('queue_ticket', t.id, 'queue_called');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pharmacy_call(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pharmacy_call(uuid, uuid) TO clinic_app;--> statement-breakpoint
-- The numbers of today with something ready, and the pharmacy rooms to call them to.
CREATE FUNCTION public.pharmacy_call_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist']);
BEGIN
  IF NOT public.pharmacy_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'rooms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY r.name) FROM public.rooms r
                        WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND r.is_active AND r.kind = 'pharmacy'), '[]'::jsonb),
    'tickets', coalesce((SELECT jsonb_agg(jsonb_build_object('visit_id', t.visit_id, 'number', public.queue_number(t),
                                 'called_at', CASE WHEN r.kind = 'pharmacy' THEN t.called_at END) ORDER BY t.seq)
                           FROM public.queue_tickets t LEFT JOIN public.rooms r ON r.tenant_id = t.tenant_id AND r.id = t.room_id
                          WHERE t.tenant_id = a.tenant_id AND t.branch_id = a.branch_id AND t.state <> 'done'
                            AND t.queue_date = public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp())
                            AND EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = t.tenant_id AND d.visit_id = t.visit_id AND d.state = 'prepared')), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pharmacy_call_list() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pharmacy_call_list() TO clinic_app;--> statement-breakpoint
-- stock_free_list: from 0485, with the name: the front office does not read the catalogue versions
CREATE OR REPLACE FUNCTION public.stock_free_list(p_branch uuid, p_items uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
-- p_items: catalogue items. An item without a stock item is left out: nothing is known about it.
DECLARE
  a record;
  v_branch uuid;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','manager','fo_cashier','finance','auditor','doctor','bc','nurse','therapist','pharmacist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read what is in stock' USING ERRCODE = '42501';
  END IF;
  v_branch := CASE WHEN a.role IN ('owner','finance','auditor') THEN coalesce(p_branch, a.branch_id) ELSE a.branch_id END;
  IF coalesce(cardinality(p_items), 0) > 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: items' USING ERRCODE = '22023';
  END IF;
  IF v_branch IS NULL OR p_branch IS DISTINCT FROM v_branch AND p_branch IS NOT NULL OR NOT public.app_branch_allowed(v_branch)
     OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_object_agg(si.catalog_item_id, jsonb_build_object('free', public.stock_free(si.tenant_id, v_branch, si.id), 'unit', si.unit,
      'name', (SELECT v.name FROM public.catalog_versions v WHERE v.tenant_id = si.tenant_id AND v.item_id = si.catalog_item_id AND v.state = 'active')))
    FROM public.stock_items si WHERE si.tenant_id = a.tenant_id AND si.catalog_item_id = ANY (p_items)), '{}'::jsonb);
END
$$;
