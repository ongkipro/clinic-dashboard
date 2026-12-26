-- 0266 (c-care-1, second pass over P17): repairs of 0253. No new table, column or grant; every body starts from 0253, its newest.
-- the hold of a product without a number on its pack ends with the number, as the screen says; it no longer waits for a second mark
CREATE OR REPLACE FUNCTION public.stock_unfit_reason(b stock_batches, p_at timestamp with time zone DEFAULT clock_timestamp())
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE WHEN b.state = 'recalled' THEN 'recalled'
              WHEN b.state = 'quarantined' THEN 'quarantined'
              WHEN b.state = 'temperature_excursion' THEN 'temperature_excursion'
              WHEN b.expiry <= public.stock_local_date(b.tenant_id, b.branch_id, p_at) THEN 'expired'
              -- 0253 (STOCK-20): the pharmacist found no registration number on the pack: held until one is known
              WHEN (SELECT x.no_pack_number AND NOT EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = b.tenant_id AND i.id = b.item_id AND btrim(coalesce(i.registration_no, '')) <> '') FROM public.stock_item_profiles x WHERE x.tenant_id = b.tenant_id AND x.item_id = b.item_id ORDER BY x.at DESC, x.id DESC LIMIT 1) THEN 'quarantined' END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_item_profile_json(si public.stock_items) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('item_id', si.id, 'code', lb.code, 'name', lb.name, 'kind', lb.kind, 'unit', si.unit, 'registration_no', si.registration_no,
      'suggested', public.registration_group(si.registration_no), 'incomplete', public.stock_item_incomplete(si), 'group', x.product_group, 'injectable', coalesce(x.injectable, false),
      'counts_injectable', coalesce(x.injectable, false) OR si.toxin OR si.high_value OR si.vial_size IS NOT NULL, 'no_pack_number', coalesce(x.no_pack_number, false) AND btrim(coalesce(si.registration_no, '')) = '',
      'maker', x.maker, 'form', x.form, 'strength', x.strength, 'pack_content', x.pack_content, 'at', x.at,
      'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = si.tenant_id AND s.id = x.by))
    FROM public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
    LEFT JOIN LATERAL (SELECT y.* FROM public.stock_item_profiles y WHERE y.tenant_id = si.tenant_id AND y.item_id = si.id ORDER BY y.at DESC, y.id DESC LIMIT 1) x ON true
$$;--> statement-breakpoint
-- a product that still holds a preparation of the pharmacy keeps its group: else the left-over cream of one patient could be sold
CREATE OR REPLACE FUNCTION public.stock_item_profile_set(p_key text, p_item uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'configuration', NULL);
  si public.stock_items;
  v_group text := p ->> 'group';
  v_inj boolean;
  v_none boolean;
  v_number text;
  v_id uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'group' - 'injectable' - 'no_pack_number' - 'maker' - 'form' - 'strength' - 'pack_content' <> '{}'::jsonb
     OR v_group IS NULL OR v_group NOT IN ('prescription','otc','cosmetic','device','compounded')
     OR p ? 'injectable' AND jsonb_typeof(p -> 'injectable') <> 'boolean' OR p ? 'no_pack_number' AND jsonb_typeof(p -> 'no_pack_number') <> 'boolean'
     OR length(btrim(coalesce(p ->> 'maker', 'xx'))) NOT BETWEEN 2 AND 120 OR length(btrim(coalesce(p ->> 'form', 'xx'))) NOT BETWEEN 2 AND 60
     OR length(btrim(coalesce(p ->> 'strength', 'x'))) NOT BETWEEN 1 AND 60 OR length(btrim(coalesce(p ->> 'pack_content', 'x'))) NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: profile' USING ERRCODE = '22023';
  END IF;
  v_inj := coalesce((p ->> 'injectable')::boolean, false);
  v_none := coalesce((p ->> 'no_pack_number')::boolean, false);
  SELECT * INTO si FROM public.stock_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  v_number := NULLIF(btrim(coalesce(si.registration_no, '')), '');
  IF v_group = 'cosmetic' AND (v_inj OR si.toxin OR si.vial_size IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: cosmetic_injectable' USING ERRCODE = '22023';
  END IF;
  IF v_none AND (v_number IS NOT NULL OR v_group = 'compounded') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: number_present' USING ERRCODE = '22023';
  END IF;
  IF v_group = 'compounded' AND v_number IS NOT NULL OR public.registration_group(v_number) <> v_group THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: group_number_mismatch' USING ERRCODE = '22023';
  END IF;
  IF v_group = 'compounded' AND public.stock_item_group(si.tenant_id, si.id) IS DISTINCT FROM 'compounded'
     AND EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id = si.tenant_id AND b.item_id = si.id AND b.quantity > 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: compounded_has_stock' USING ERRCODE = '55000';
  END IF;
  IF v_group <> 'compounded' AND public.stock_item_group(si.tenant_id, si.id) = 'compounded'
     AND EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id = si.tenant_id AND b.item_id = si.id AND b.quantity > 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: compounded_left' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.stock_item_profiles (tenant_id, item_id, product_group, injectable, no_pack_number, maker, form, strength, pack_content, command_key, by, "as")
    VALUES (a.tenant_id, si.id, v_group, v_inj, v_none, btrim(p ->> 'maker'), btrim(p ->> 'form'), btrim(p ->> 'strength'), btrim(p ->> 'pack_content'), p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'stock_item', si.id, 'success', 'stock_item_profile_set');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- goods a patient brings back get a batch of their own, held at once (0249): also a compounded medicine
CREATE OR REPLACE FUNCTION public.stock_batches_compounded_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.returned_from IS NULL AND public.stock_item_group(NEW.tenant_id, NEW.item_id) = 'compounded' AND coalesce(current_setting('app.compounding', true), '') <> NEW.item_id::text THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: compounded_only_here' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- STOCK-06: a cosmetic or a device stays one on a prescription; its days warn, they never stop the hand-over
CREATE OR REPLACE FUNCTION public.dispensing_medicine(d public.dispensings) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(public.stock_item_group(d.tenant_id, d.stock_item_id, d.queued_at) IN ('prescription','otc','compounded'), d.prescription_item_id IS NOT NULL)
$$;--> statement-breakpoint
-- STOCK-21: while it waits, only a preparation that may still be handed over counts: inside its waiting days and good for all the days of use. Else it is made again.
CREATE OR REPLACE FUNCTION public.dispensing_compounding(d public.dispensings) RETURNS public.medicine_compoundings
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.* FROM public.medicine_compoundings c JOIN public.stock_batches b ON b.tenant_id = c.tenant_id AND b.id = c.batch_id
   WHERE c.tenant_id = d.tenant_id AND c.dispensing_id = d.id AND (b.quantity > 0 AND public.stock_unfit_reason(b) IS NULL AND (public.dispensing_until(d) IS NULL OR b.expiry >= public.dispensing_until(d))
            AND public.stock_local_date(c.tenant_id, c.branch_id, clock_timestamp()) <= public.stock_local_date(c.tenant_id, c.branch_id, c.at) + public.compounding_wait_days(d.external_use) OR d.state IN ('handed','cancelled')) ORDER BY c.at DESC, c.id DESC LIMIT 1
$$;--> statement-breakpoint
-- dispense_hand_over: the label must be printed after the medicine was made; a preparation that ran out of its days is said as such
CREATE OR REPLACE FUNCTION public.dispense_hand_over(p_key text, p_dispensing uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  ck constant text[] := public.dispensing_checks(d);
  v_made public.medicine_compoundings;
  v_note text := NULLIF(btrim(coalesce(p ->> 'exception_note', '')), '');
  v_block text;
  v_l record;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'checks' - 'exception_note' - 'batches' <> '{}'::jsonb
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
  IF d.state <> 'prepared' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  v_block := public.dispensing_blocker(d);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  END IF;
  -- 0253 (STOCK-06): from the clinic's own start date a medicine leaves only with the days it lasts
  IF d.supply_days IS NULL AND public.dispensing_medicine(d) AND public.pharmacy_rules_on(d.tenant_id, d.branch_id, d.queued_at) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: days_missing' USING ERRCODE = '55000';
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
              WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id AND (b.expiry < public.dispensing_until(d) OR v_made.batch_id <> b.id)) THEN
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
    UPDATE public.dispensings SET state = 'handed', handed_at = clock_timestamp(), handed_by = a.staff_id, hand_key = p_key, checks = p -> 'checks', exception_note = v_note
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
-- the auditor reads the cashier masked (0087): a name beside a medicine is not for that role
CREATE OR REPLACE FUNCTION public.prescription_pickup_waiting(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
BEGIN
  IF a.role = 'auditor' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read a prescription' USING ERRCODE = '42501';
  END IF;
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', k.id, 'patient_id', pt.id, 'patient', pt.full_name, 'mrn', pt.mrn, 'name', cv.name, 'quantity', k.quantity, 'kind', k.kind,
                            'price', public.catalog_branch_price(si.catalog_item_id, k.branch_id, clock_timestamp()), 'requested_at', k.requested_at) ORDER BY k.requested_at, k.id)
                     FROM public.prescription_pickups k JOIN public.prescription_items pi ON pi.tenant_id = k.tenant_id AND pi.id = k.prescription_item_id
                     JOIN public.prescriptions rx ON rx.tenant_id = k.tenant_id AND rx.id = k.prescription_id
                     JOIN public.patients pt ON pt.tenant_id = rx.tenant_id AND pt.id = public.patient_canonical(rx.tenant_id, rx.patient_id)
                     JOIN public.stock_items si ON si.tenant_id = pi.tenant_id AND si.id = pi.stock_item_id
                     JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.item_id = si.catalog_item_id AND cv.state = 'active'
                    WHERE k.tenant_id = a.tenant_id AND k.branch_id = a.branch_id AND k.state = 'waiting' AND rx.valid_until > clock_timestamp()), '[]'::jsonb);
END
$$;--> statement-breakpoint
-- has_visit: a repeat or a paid rest hangs on a bill, so nothing of a visit can be opened from it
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
    'has_visit', d.visit_id IS NOT NULL, 'part', d.part, 'supply_days', d.supply_days, 'group', public.stock_item_group(d.tenant_id, d.stock_item_id, d.queued_at), 'checks_needed', to_jsonb(public.dispensing_checks(d)),
    'days_needed', d.supply_days IS NULL AND d.state IN ('queued','prepared') AND public.dispensing_medicine(d) AND public.pharmacy_rules_on(d.tenant_id, d.branch_id, d.queued_at),
    'compounded', public.dispensing_compounded(d),
    'label', (SELECT jsonb_build_object('kind', l.kind, 'print_count', l.print_count, 'last_printed_at', l.last_printed_at)
                FROM public.labels l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id));
END
$function$;--> statement-breakpoint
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
    'birth_date', (SELECT pt.birth_date FROM public.patients pt WHERE pt.tenant_id = d.tenant_id AND pt.id = d.patient_id),
    'cautions', public.exam_cautions(d.tenant_id, d.patient_id),
    -- never: no answer anywhere; unknown: only "Tidak tahu"; asked: an answer (an allergy, or that there is none)
    'allergy_history', (SELECT CASE WHEN bool_or(lower(btrim(f.value)) <> 'tidak tahu') THEN 'asked' WHEN count(*) > 0 THEN 'unknown' ELSE 'never' END
                          FROM public.intake_facts f LEFT JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id
                         WHERE f.tenant_id = d.tenant_id AND f.kind = 'allergy' AND (f.intake_id IS NULL OR i.state = 'sent')
                           AND f.patient_id = ANY (public.patient_cluster(d.tenant_id, public.patient_canonical(d.tenant_id, d.patient_id)))),
    'prescription', CASE WHEN rx.id IS NOT NULL THEN jsonb_build_object('id', rx.id, 'state', rx.state, 'is_acute', rx.is_acute, 'signed_at', rx.signed_at,
      'valid_until', rx.valid_until, 'prescriber', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = rx.tenant_id AND s.id = rx.prescriber_staff_id),
      'signa', pi.signa, 'kfa_code', pi.kfa_code, 'item_id', pi.id, 'quantity', pi.quantity, 'repeats', pi.repeats, 'supply_days', pi.supply_days,
      'handed', (SELECT coalesce(sum(x.quantity), 0) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.prescription_item_id = pi.id AND x.state = 'handed')) END,
    'compounding', (SELECT jsonb_build_object('batch_no', b.batch_no, 'use_by', m.use_by, 'storage', m.storage, 'at', m.at, 'quantity', m.quantity, 'ingredients', m.ingredients,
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
-- a medicine that was billed and then cancelled is not billed again while that bill still holds units nobody got
CREATE OR REPLACE FUNCTION public.prescription_item_state(pi public.prescription_items, OUT handed numeric, OUT round_no integer, OUT kind text, OUT left_qty numeric, OUT parts integer,
  OUT part_limit integer, OUT normal_from date, OUT last_at timestamptz, OUT blocker text) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  rx public.prescriptions;
  v_in numeric;
  v_pct integer;
  x record;
BEGIN
  SELECT * INTO rx FROM public.prescriptions r WHERE r.tenant_id = pi.tenant_id AND r.id = pi.prescription_id;
  part_limit := coalesce((rx.set48_snapshot ->> 'sebagian')::integer, 4);
  v_pct := coalesce((rx.set48_snapshot ->> 'jeda')::integer, 75);
  SELECT coalesce(sum(d.quantity), 0), max(d.handed_at) INTO handed, last_at FROM public.dispensings d WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'handed';
  round_no := floor(handed / pi.quantity);
  v_in := handed - round_no * pi.quantity;
  kind := CASE WHEN v_in > 0 OR handed = 0 THEN 'rest' ELSE 'repeat' END;
  left_qty := CASE WHEN handed >= pi.quantity * (pi.repeats + 1) THEN 0 ELSE pi.quantity - v_in END;
  SELECT count(*) INTO parts FROM (SELECT sum(d.quantity) OVER (ORDER BY d.handed_at, d.id) AS upto FROM public.dispensings d
                                    WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'handed') y WHERE y.upto > round_no * pi.quantity;
  IF kind = 'repeat' AND left_qty > 0 THEN
    -- the last full round: counted from its first hand-over over all its days, and never before 75% of the last part
    SELECT min(y.day) AS first_day, max(y.day) AS last_day, sum(y.supply_days) AS days, (array_agg(y.supply_days ORDER BY y.handed_at DESC, y.id DESC))[1] AS last_days INTO x
      FROM (SELECT d.id, d.handed_at, d.supply_days, public.stock_local_date(d.tenant_id, d.branch_id, d.handed_at) AS day, sum(d.quantity) OVER (ORDER BY d.handed_at, d.id) AS upto
              FROM public.dispensings d WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'handed') y WHERE y.upto > (round_no - 1) * pi.quantity;
    normal_from := greatest(x.first_day + ceil(x.days * v_pct / 100.0)::integer, x.last_day + ceil(x.last_days * v_pct / 100.0)::integer);
  END IF;
  blocker := CASE WHEN rx.state <> 'signed' OR pi.removed_at IS NOT NULL THEN 'prescription_unsigned'
                  WHEN EXISTS (SELECT 1 FROM public.prescription_copies c WHERE c.tenant_id = rx.tenant_id AND c.prescription_id = rx.id AND c.purpose = 'beli_lain') THEN 'copy_closed'
                  WHEN left_qty <= 0 THEN 'all_taken'
                  WHEN rx.valid_until <= clock_timestamp() THEN 'prescription_expired'
                  WHEN EXISTS (SELECT 1 FROM public.prescription_pickups k WHERE k.tenant_id = pi.tenant_id AND k.prescription_item_id = pi.id AND k.state = 'doctor') THEN 'ask_doctor'
                  WHEN EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state IN ('queued','prepared'))
                    OR EXISTS (SELECT 1 FROM public.prescription_pickups k WHERE k.tenant_id = pi.tenant_id AND k.prescription_item_id = pi.id AND k.state = 'waiting') THEN 'still_waiting'
                  WHEN EXISTS (SELECT 1 FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = coalesce(d.invoice_line_id, public.dispensing_exact_line(d))
                                 JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
                                WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'cancelled'
                                  AND (public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity')).units_left > 0) THEN 'refund_first'
                  WHEN left_qty <> trunc(left_qty) THEN 'broken_quantity' END;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.prescription_pickup_list(p_query text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist']);
  v_q text := lower(NULLIF(btrim(coalesce(p_query, '')), ''));
BEGIN
  IF NOT public.pharmacy_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  IF length(v_q) > 80 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: query' USING ERRCODE = '22023';
  END IF;
  RETURN (SELECT jsonb_build_object('total', count(*), 'rows', coalesce(jsonb_agg(y.j ORDER BY y.o) FILTER (WHERE y.o <= 200), '[]'::jsonb)) FROM (
    SELECT x.j, row_number() OVER (ORDER BY (x.j -> 'pickup') = 'null'::jsonb, x.j ->> 'valid_until', x.j ->> 'item_id') AS o FROM (
      SELECT public.prescription_pickup_row(i) AS j FROM public.prescriptions rx JOIN public.prescription_items i ON i.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL
        JOIN public.patients pt ON pt.tenant_id = rx.tenant_id AND pt.id = public.patient_canonical(rx.tenant_id, rx.patient_id)
       WHERE rx.tenant_id = a.tenant_id AND rx.branch_id = a.branch_id AND rx.state = 'signed' AND rx.valid_until > clock_timestamp()
         AND (v_q IS NULL OR strpos(lower(pt.full_name), v_q) > 0 OR strpos(lower(pt.mrn), v_q) > 0)
         AND (SELECT coalesce(sum(d.quantity), 0) FROM public.dispensings d WHERE d.tenant_id = i.tenant_id AND d.prescription_item_id = i.id AND d.state = 'handed') < i.quantity * (i.repeats + 1)
      OFFSET 0) x -- one evaluation of the row
     WHERE coalesce(x.j ->> 'blocker', 'refund_first') = 'refund_first' OR x.j -> 'pickup' <> 'null'::jsonb) y);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.prescription_pickup_get(p_item uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist']);
  pi public.prescription_items;
BEGIN
  SELECT * INTO pi FROM public.prescription_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item AND x.removed_at IS NULL;
  IF NOT FOUND OR pi.branch_id <> a.branch_id OR NOT public.pharmacy_readable(pi.tenant_id, pi.branch_id)
     OR NOT EXISTS (SELECT 1 FROM public.prescriptions r WHERE r.tenant_id = pi.tenant_id AND r.id = pi.prescription_id AND r.state = 'signed') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: prescription not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'prescription', pi.prescription_id, 'success', 'prescription_viewed');
  RETURN public.prescription_pickup_row(pi) || jsonb_build_object(
    'cautions', public.exam_cautions(pi.tenant_id, (SELECT r.patient_id FROM public.prescriptions r WHERE r.tenant_id = pi.tenant_id AND r.id = pi.prescription_id)),
    'allergy_history', (SELECT CASE WHEN bool_or(lower(btrim(f.value)) <> 'tidak tahu') THEN 'asked' WHEN count(*) > 0 THEN 'unknown' ELSE 'never' END -- as pharmacy_dispensing_get
                          FROM public.intake_facts f LEFT JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id
                         WHERE f.tenant_id = pi.tenant_id AND f.kind = 'allergy' AND (f.intake_id IS NULL OR i.state = 'sent')
                           AND f.patient_id = ANY (public.patient_cluster(pi.tenant_id, public.patient_canonical(pi.tenant_id, (SELECT r.patient_id FROM public.prescriptions r WHERE r.tenant_id = pi.tenant_id AND r.id = pi.prescription_id))))),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'quantity', d.quantity, 'handed_at', d.handed_at, 'supply_days', d.supply_days,
                                   'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.handed_by)) ORDER BY d.handed_at DESC, d.id DESC)
                           FROM public.dispensings d WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'handed'), '[]'::jsonb));
END
$$;--> statement-breakpoint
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
  PERFORM public.audit_append('settings_change', 'prescription', pi.prescription_id, 'success', CASE WHEN v_doctor THEN 'prescription_pickup_doctor' ELSE 'prescription_pickup_requested' END);
  RETURN jsonb_build_object('id', v_id, 'state', CASE WHEN v_doctor THEN 'doctor' ELSE 'waiting' END);
END
$$;--> statement-breakpoint
-- dispensing_split: not what the patient does not take; a product without a prescription is split once it is paid
CREATE OR REPLACE FUNCTION public.dispensing_split(p_key text, p_dispensing uuid, p_quantity numeric) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  pi public.prescription_items;
  s record;
  v_line uuid;
  v_block text;
  v_done integer;
  v_limit integer;
  v_rest uuid;
  v_days integer;
  v_id uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_quantity IS NULL OR p_quantity <> trunc(p_quantity) OR d.quantity <> trunc(d.quantity) OR NOT (p_quantity > 0 AND p_quantity < d.quantity) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: split_quantity' USING ERRCODE = '22023';
  END IF;
  IF d.state NOT IN ('queued','prepared') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  IF (public.dispensing_compounding(d)).id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_made' USING ERRCODE = '55000';
  END IF;
  v_line := coalesce(d.invoice_line_id, public.dispensing_exact_line(d));
  IF d.prescription_item_id IS NOT NULL THEN
    SELECT * INTO pi FROM public.prescription_items x WHERE x.tenant_id = d.tenant_id AND x.id = d.prescription_item_id;
    SELECT * INTO s FROM public.prescription_item_state(pi);
    v_done := s.parts; v_limit := s.part_limit;
  ELSE
    SELECT count(*) INTO v_done FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.state = 'handed' AND x.invoice_line_id = v_line;
    v_done := v_done + CASE WHEN d.part > 1 AND NOT EXISTS (SELECT 1 FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.invoice_line_id = v_line AND x.part = 1) THEN 1 ELSE 0 END;
    v_limit := coalesce((public.setting_value_at('SET-48', NULL, clock_timestamp()) ->> 'sebagian')::integer, 4);
  END IF;
  -- this part and at least one more after it
  IF v_done + 2 > v_limit THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: last_part' USING ERRCODE = '55000';
  END IF;
  v_days := ceil(d.supply_days * p_quantity / d.quantity);
  IF v_line IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = d.tenant_id AND n.dispensing_id = d.id AND n.ended_at IS NULL) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_taken' USING ERRCODE = '55000';
    ELSIF d.prescription_item_id IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: split_after_payment' USING ERRCODE = '55000';
    END IF;
    IF d.prescription_item_id IS NULL OR public.product_units_open(d) < d.quantity THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: split_not_possible' USING ERRCODE = '55000';
    END IF;
    UPDATE public.dispensings SET quantity = p_quantity, supply_days = v_days WHERE tenant_id = d.tenant_id AND id = d.id;
  ELSE
    v_block := public.dispensing_blocker(d);
    IF v_block IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
    END IF;
    UPDATE public.dispensings SET quantity = p_quantity, supply_days = v_days WHERE tenant_id = d.tenant_id AND id = d.id;
    INSERT INTO public.dispensings (tenant_id, branch_id, visit_id, patient_id, invoice_line_id, prescription_item_id, stock_item_id, quantity, external_use, supply_days, part)
    SELECT d.tenant_id, d.branch_id, NULL, i.patient_id, l.id, d.prescription_item_id, d.stock_item_id, d.quantity - p_quantity, d.external_use, CASE WHEN d.supply_days IS NOT NULL THEN greatest(1, d.supply_days - v_days) END,
           1 + coalesce((SELECT max(x.part) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.invoice_line_id = l.id), 1)
      FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id WHERE l.tenant_id = d.tenant_id AND l.id = v_line
    RETURNING id INTO v_rest;
  END IF;
  BEGIN
    INSERT INTO public.dispensing_splits (tenant_id, branch_id, dispensing_id, rest_dispensing_id, quantity_before, quantity_now, command_key, by, "as")
    VALUES (d.tenant_id, d.branch_id, d.id, v_rest, d.quantity, p_quantity, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'dispensing_split');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- prescription_copy_make: a bill made at the same moment wins: the rest is not closed under it
CREATE OR REPLACE FUNCTION public.prescription_copy_make(p_key text, p_dispensing uuid, p_purpose text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  rx public.prescriptions;
  d public.dispensings;
  v_one uuid;
  v_id uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_purpose IS NULL OR p_purpose NOT IN ('arsip','beli_lain') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: purpose' USING ERRCODE = '22023';
  END IF;
  SELECT r.* INTO rx FROM public.dispensings x JOIN public.prescription_items i ON i.tenant_id = x.tenant_id AND i.id = x.prescription_item_id
    JOIN public.prescriptions r ON r.tenant_id = i.tenant_id AND r.id = i.prescription_id WHERE x.tenant_id = a.tenant_id AND x.id = p_dispensing AND x.branch_id = a.branch_id;
  IF NOT FOUND OR rx.signed_at IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: prescription not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_purpose = 'beli_lain' THEN
    FOR v_one IN SELECT x.id FROM public.dispensings x JOIN public.prescription_items i ON i.tenant_id = x.tenant_id AND i.id = x.prescription_item_id
                  WHERE x.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND x.state IN ('queued','prepared') ORDER BY x.id LOOP
      d := public.dispensing_locked(a.tenant_id, a.branch_id, v_one);
      CONTINUE WHEN d.state NOT IN ('queued','prepared');
      IF d.invoice_line_id IS NOT NULL OR public.product_units_open(d) < ceil(d.quantity) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paid_waiting' USING ERRCODE = '55000';
      END IF;
      UPDATE public.dispensings SET state = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = a.staff_id, cancel_reason = 'Dibeli di tempat lain' WHERE tenant_id = d.tenant_id AND id = d.id;
      PERFORM public.pharmacy_visit_steps(d.tenant_id, d.visit_id);
    END LOOP;
    PERFORM 1 FROM public.prescriptions r WHERE r.tenant_id = rx.tenant_id AND r.id = rx.id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public.dispensings x JOIN public.prescription_items i ON i.tenant_id = x.tenant_id AND i.id = x.prescription_item_id
                WHERE x.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND x.state IN ('queued','prepared')) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paid_waiting' USING ERRCODE = '55000';
    END IF;
    UPDATE public.prescription_pickups SET state = 'cancelled', closed_by = a.staff_id, closed_at = clock_timestamp(), close_reason = 'Dibeli di tempat lain'
     WHERE tenant_id = rx.tenant_id AND prescription_id = rx.id AND state = 'waiting';
  END IF;
  BEGIN
    INSERT INTO public.prescription_copies (tenant_id, branch_id, prescription_id, purpose, command_key, by, "as")
    VALUES (rx.tenant_id, rx.branch_id, rx.id, p_purpose, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'prescription', rx.id, 'success', CASE WHEN p_purpose = 'beli_lain' THEN 'prescription_copy_elsewhere' ELSE 'prescription_copy_archive' END);
  RETURN v_id;
END
$$;--> statement-breakpoint
-- medicine_compound: never good for longer than an ingredient; made again for a hand-over that already stands ready
CREATE OR REPLACE FUNCTION public.medicine_compound(p_key text, p_dispensing uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  v_id uuid := public.uuid_generate_v7();
  v_today date := public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp());
  v_use_by date;
  v_block text;
  v_depot uuid;
  v_batch uuid;
  v_out jsonb := '[]'::jsonb;
  g record;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'use_by' - 'storage' - 'ingredients' <> '{}'::jsonb
     OR coalesce(p ->> 'use_by', '') !~ '^\d{4}-\d{2}-\d{2}$' OR coalesce(p ->> 'storage', '') NOT IN ('ruang','sejuk','dingin')
     OR jsonb_typeof(p -> 'ingredients') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'ingredients') NOT BETWEEN 1 AND 20
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'ingredients') x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR coalesce(x ->> 'quantity', '') !~ '^\d{1,7}(\.\d{1,4})?$' OR (x ->> 'quantity')::numeric <= 0
                  OR NOT CASE WHEN x ? 'batch_id' THEN x - 'batch_id' - 'depot_id' - 'quantity' = '{}'::jsonb AND coalesce(x ->> 'batch_id', '') ~ '^[0-9a-fA-F-]{36}$' AND coalesce(x ->> 'depot_id', '') ~ '^[0-9a-fA-F-]{36}$'
                              ELSE x - 'name' - 'quantity' - 'unit' = '{}'::jsonb AND length(btrim(coalesce(x ->> 'name', ''))) BETWEEN 2 AND 120 AND length(btrim(coalesce(x ->> 'unit', ''))) BETWEEN 1 AND 20 END) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: compounding' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_use_by := (p ->> 'use_by')::date;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_by' USING ERRCODE = '22023';
  END;
  IF (SELECT count(*) FILTER (WHERE x ? 'batch_id') <> count(DISTINCT (lower(x ->> 'batch_id'), lower(x ->> 'depot_id'))) FILTER (WHERE x ? 'batch_id') FROM jsonb_array_elements(p -> 'ingredients') x) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: ingredient_repeated' USING ERRCODE = '22023';
  END IF;
  IF NOT public.dispensing_compounded(d) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_a_compounded_product' USING ERRCODE = '22023';
  END IF;
  IF d.state NOT IN ('queued','prepared') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  v_block := public.dispensing_blocker(d);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  END IF;
  IF (public.dispensing_compounding(d)).id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_made' USING ERRCODE = '55000';
  END IF;
  -- long enough for the days of use; at most 180 days (provisional: the pharmacist decides per form)
  IF v_use_by <= v_today OR v_use_by > v_today + 180 OR v_use_by < v_today + coalesce(d.supply_days, 0) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_by' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id AND b.id IN (SELECT (x ->> 'batch_id')::uuid FROM jsonb_array_elements(p -> 'ingredients') x WHERE x ? 'batch_id') ORDER BY b.id FOR UPDATE;
  PERFORM 1 FROM public.batch_holdings h WHERE h.tenant_id = d.tenant_id AND h.batch_id IN (SELECT (x ->> 'batch_id')::uuid FROM jsonb_array_elements(p -> 'ingredients') x WHERE x ? 'batch_id') ORDER BY h.id FOR UPDATE;
  FOR g IN SELECT x.v, (x.v ->> 'batch_id')::uuid AS batch, (x.v ->> 'depot_id')::uuid AS depot, (x.v ->> 'quantity')::numeric AS q, b.id, b.batch_no, b.branch_id, si.id AS item, si.unit, si.catalog_item_id, lb.name, b.expiry
             FROM jsonb_array_elements(p -> 'ingredients') WITH ORDINALITY x(v, o) LEFT JOIN public.stock_batches b ON b.tenant_id = d.tenant_id AND b.id::text = lower(x.v ->> 'batch_id')
             LEFT JOIN public.stock_items si ON si.tenant_id = b.tenant_id AND si.id = b.item_id LEFT JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb ON true ORDER BY x.o LOOP
    IF g.v ? 'batch_id' THEN
      IF g.id IS NULL OR g.branch_id <> d.branch_id OR NOT EXISTS (SELECT 1 FROM public.depots x WHERE x.tenant_id = d.tenant_id AND x.branch_id = d.branch_id AND x.id = g.depot AND x.active) THEN
        RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
      END IF;
      IF public.pharmacy_special(d.tenant_id, g.catalog_item_id) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
      END IF;
      IF public.stock_item_group(d.tenant_id, g.item) = 'compounded' THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: ingredient_compounded' USING ERRCODE = '22023';
      END IF;
      IF g.expiry < v_use_by THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: use_by' USING ERRCODE = '22023';
      END IF;
      PERFORM public.stock_assert_fit_depot(d.tenant_id, g.batch, g.depot, g.q);
      PERFORM public.material_vial_take(d.tenant_id, g.batch, g.depot, least(g.q, coalesce((SELECT v.remaining FROM public.opened_vials v WHERE v.tenant_id = d.tenant_id AND v.batch_id = g.batch
                                                                                             AND v.depot_id = g.depot AND v.state = 'open' AND public.stock_vial_unfit(v) IS NULL), 0)));
      PERFORM public.stock_move_depot(d.tenant_id, g.batch, g.depot, 'consume', -g.q, NULL, 'compounding', v_id, a.staff_id, a.role, NULL);
      v_out := v_out || jsonb_build_object('name', g.name, 'quantity', g.q, 'unit', g.unit, 'batch_id', g.batch, 'batch_no', g.batch_no);
    ELSE
      v_out := v_out || jsonb_build_object('name', btrim(g.v ->> 'name'), 'quantity', g.q, 'unit', btrim(g.v ->> 'unit'));
    END IF;
  END LOOP;
  v_depot := coalesce(d.depot_id, (SELECT x.id FROM public.depots x WHERE x.tenant_id = d.tenant_id AND x.branch_id = d.branch_id AND x.kind = 'apotek' AND x.active ORDER BY x.created_at, x.id LIMIT 1),
                      public.depot_default(d.tenant_id, d.branch_id));
  PERFORM pg_catalog.set_config('app.compounding', d.stock_item_id::text, true);
  INSERT INTO public.stock_batches (tenant_id, branch_id, item_id, batch_no, expiry, quantity)
  VALUES (d.tenant_id, d.branch_id, d.stock_item_id, 'RC' || to_char(v_today, 'YYMMDD') || '-' || upper(right(replace(v_id::text, '-', ''), 6)), v_use_by, 0) RETURNING id INTO v_batch;
  PERFORM pg_catalog.set_config('app.compounding', '', true);
  -- provisional until the accountant confirms: the ingredients are the cost (materials_cost), so the made medicine enters stock at nothing and is not counted twice
  INSERT INTO public.stock_receipt_costs (tenant_id, branch_id, item_id, source_kind, source_id, unit_cost, created_by, created_as)
  VALUES (d.tenant_id, d.branch_id, d.stock_item_id, 'compounding', v_id, 0, a.staff_id, a.role);
  PERFORM public.stock_move_depot(d.tenant_id, v_batch, v_depot, 'receive', d.quantity, 'Racikan', 'compounding', v_id, a.staff_id, a.role, NULL);
  BEGIN
    INSERT INTO public.medicine_compoundings (id, tenant_id, branch_id, dispensing_id, item_id, batch_id, depot_id, quantity, use_by, storage, ingredients, command_key, by, "as")
    VALUES (v_id, d.tenant_id, d.branch_id, d.id, d.stock_item_id, v_batch, v_depot, d.quantity, v_use_by, p ->> 'storage', v_out, p_key, a.staff_id, a.role);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'medicine_compounded');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (d.branch_id, 'MedicineCompounded', 'medicine_compounding', v_id, jsonb_build_object('compounding_id', v_id));
  RETURN v_id;
END
$$;--> statement-breakpoint
-- a line handed over in parts: the last part takes what the earlier parts left, so the parts add up to the line (0253 rounded each part down)
CREATE OR REPLACE FUNCTION public.line_group_state(p_tenant uuid, p_line uuid, p_ref uuid, p_qty numeric, p_at timestamptz,
                                        OUT net bigint, OUT gross_left bigint, OUT units_left numeric, OUT units_taken numeric)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g uuid[] := public.line_group(p_tenant, p_line);
  l public.invoice_lines;
  v_visit uuid;
  v_net numeric;
  v_gross numeric;
  v_units numeric;
  v_refunded boolean := false;
  x record;
BEGIN
  SELECT y.* INTO l FROM public.invoice_lines y WHERE y.tenant_id = p_tenant AND y.id = g[1];
  SELECT i.visit_id INTO v_visit FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.id = l.invoice_id;
  SELECT sum(y.line_total - y.vat_amount - y.cancelled_amount), sum(y.line_total - y.cancelled_amount) INTO v_net, v_gross
    FROM public.invoice_lines y WHERE y.tenant_id = p_tenant AND y.id = ANY (g);
  units_taken := 0;
  FOR x IN
    SELECT * FROM (
      SELECT 'delivery' AS kind, e.finished_at AS at, e.id, t.qty::numeric AS qty, public.treatment_item_units(p_tenant, e.visit_id, t.id) AS units, 0::bigint AS amount, 0::bigint AS vat
        FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
       WHERE e.tenant_id = p_tenant AND e.visit_id = v_visit AND e.state = 'finished' AND e.counted AND public.execution_billed_by(e, l)
      UNION ALL
      SELECT 'delivery', d.handed_at, d.id, CASE WHEN l.dispensing_id = d.id THEN ceil(d.quantity) ELSE d.quantity END, ceil(d.quantity), 0, 0 FROM public.dispensings d
       WHERE d.tenant_id = p_tenant AND (d.invoice_line_id = l.id OR d.visit_id = v_visit) AND d.state = 'handed' AND public.dispensing_billed_by(d, l)
      UNION ALL
      SELECT 'refund', r.paid_at, r.id, 0, 0, r.amount, r.vat_reversed FROM public.refunds r
       WHERE r.tenant_id = p_tenant AND r.invoice_line_id = ANY (g) AND r.state = 'paid' AND NOT r.delivered
      UNION ALL
      SELECT 'moved', b.created_at, b.id, 0, public.treatment_item_units(p_tenant, e.visit_id, e.plan_item_id), b.amount,
             -coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.cause = 'interrupted' AND v.source_id = e.id), 0)::bigint
        FROM public.treatment_executions e JOIN public.balance_entries b ON b.tenant_id = e.tenant_id AND b.source_kind = 'treatment_execution' AND b.source_id = e.id
       WHERE e.tenant_id = p_tenant AND e.visit_id = v_visit AND public.execution_billed_by(e, l)) y
     WHERE p_ref IS NULL OR y.id <> p_ref AND (y.at, y.id) < (p_at, p_ref)
     ORDER BY y.at, y.id
  LOOP
    IF x.kind = 'delivery' THEN
      IF v_refunded AND x.at >= public.refund_net_cutover() THEN
        v_units := public.line_units_left(p_tenant, g, units_taken, x.at, false);
        IF x.units >= v_units THEN
          v_net := 0; v_gross := 0;
        ELSE
          v_net := v_net - floor(v_net * x.units / v_units); v_gross := v_gross - floor(v_gross * x.units / v_units);
        END IF;
      ELSE
        v_net := greatest(0, v_net - floor((l.line_total - l.vat_amount) * x.qty / l.quantity)); v_gross := greatest(0, v_gross - floor(l.line_total * x.qty / l.quantity));
      END IF;
    ELSE
      v_refunded := v_refunded OR x.kind = 'refund';
      v_net := greatest(0, v_net - (x.amount - x.vat)); v_gross := greatest(0, v_gross - x.amount);
    END IF;
    units_taken := units_taken + x.units;
  END LOOP;
  gross_left := v_gross;
  units_left := greatest(0, public.line_units_left(p_tenant, g, units_taken, p_at, false));
  net := CASE WHEN p_qty IS NULL THEN NULL
              WHEN NOT v_refunded AND ceil(p_qty) >= units_left AND EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.invoice_line_id = l.id AND d.part > 1) THEN v_net
              WHEN NOT v_refunded OR p_at < public.refund_net_cutover() THEN floor(((l.line_total - l.vat_amount) * p_qty) / l.quantity)
              WHEN ceil(p_qty) >= units_left THEN v_net ELSE floor(v_net * ceil(p_qty) / units_left) END;
END
$$;--> statement-breakpoint
-- subledger_performance (body of 0259, b-cash-4): a line handed over in parts is read as its journal, through line_group_state
CREATE OR REPLACE FUNCTION public.subledger_performance(p_tenant uuid, p_from timestamp with time zone DEFAULT '-infinity'::timestamp with time zone, p_to timestamp with time zone DEFAULT 'infinity'::timestamp with time zone)
 RETURNS TABLE(at timestamp with time zone, branch_id uuid, amount bigint, source_kind text, source_id uuid, line_id uuid)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $$
#variable_conflict use_column
BEGIN
RETURN QUERY
WITH rf AS MATERIALIZED (SELECT DISTINCT unnest(public.line_group(p_tenant, r.invoice_line_id)) AS line_id FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND NOT r.delivered
  UNION SELECT d.invoice_line_id FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.part > 1 AND d.invoice_line_id IS NOT NULL) -- 0266: parts
-- the delivered ordinary line of a counted single treatment (the commission performer's line rule, 0102): the visit's line of the plan item,
-- else its unlinked line of the same service unless the item was an approved addition; never a package line or a covered execution
-- 0188: net of a refund paid before the delivery (line_group_state), asked only for a line whose group has one
SELECT x.finished_at, x.branch_id, -CASE WHEN rf.line_id IS NULL THEN ((x.line_total - x.vat_amount) * x.qty) / x.quantity ELSE (SELECT s.net FROM public.line_group_state(p_tenant, x.line_id, x.id, x.qty, x.finished_at) s) END,
       'treatment_execution', x.id, x.line_id
  FROM (SELECT DISTINCT ON (e.id) e.id, e.branch_id, e.finished_at, t.qty, l.id AS line_id, l.line_total, l.vat_amount, l.quantity
          FROM public.treatment_executions e
          JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
          LEFT JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
          JOIN public.invoices i ON i.tenant_id = e.tenant_id AND i.visit_id = e.visit_id AND i.state = 'issued' AND NOT i.consultation
          JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.substitution_id IS NULL
           AND (l.plan_item_id = e.plan_item_id OR l.plan_item_id IS NULL AND l.item_id = cv.item_id
                                                   AND NOT (t.request_id IS NOT NULL AND public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id)))
         WHERE e.tenant_id = p_tenant AND e.state = 'finished' AND e.counted AND e.finished_at >= p_from AND e.finished_at <= p_to AND (e.finished_at < p_to OR p_to = 'infinity')
           AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)
           AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = e.tenant_id AND f.visit_id = e.visit_id AND f.plan_item_id = e.plan_item_id AND f.withdrawn_at IS NULL) -- P06: linked care delivers no line
           -- package_execution_covered (0091), as two joins: the function's OR over an array reads every session per execution
           AND NOT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = e.tenant_id AND s.reserved_execution_id = e.id)
           AND NOT EXISTS (SELECT 1 FROM (SELECT unnest(s.returned_execution_ids) AS id FROM public.package_sessions s
                                           WHERE s.tenant_id = p_tenant AND cardinality(s.returned_execution_ids) > 0) r WHERE r.id = e.id)
         ORDER BY e.id, (l.plan_item_id IS NOT NULL) DESC, l.created_at, l.id) x
  LEFT JOIN rf ON rf.line_id = x.line_id
UNION ALL
-- a handed product: its counter line, or the visit's line of that catalog item (0188: the line linked to its selection row first, as its journal)
SELECT x.handed_at, x.branch_id, -CASE WHEN rf.line_id IS NULL THEN floor(((x.line_total - x.vat_amount) * x.quantity) / x.line_qty)::bigint ELSE (SELECT s.net FROM public.line_group_state(p_tenant, x.line_id, x.id, x.quantity, x.handed_at) s) END,
       'dispensing', x.id, x.line_id
  FROM (SELECT d.id, d.branch_id, d.handed_at, d.quantity, l.id AS line_id, l.line_total, l.vat_amount, l.quantity AS line_qty
          FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id
         WHERE d.tenant_id = p_tenant AND d.state = 'handed' AND d.handed_at >= p_from AND d.handed_at <= p_to AND (d.handed_at < p_to OR p_to = 'infinity')
        UNION ALL
        (SELECT DISTINCT ON (d.id) d.id, d.branch_id, d.handed_at, CASE WHEN l.dispensing_id = d.id THEN ceil(d.quantity) ELSE d.quantity END, l.id, l.line_total, l.vat_amount, l.quantity
           FROM public.dispensings d
           JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
           JOIN public.invoices i ON i.tenant_id = d.tenant_id AND i.visit_id = d.visit_id AND i.state = 'issued'
           JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.item_id = si.catalog_item_id
            AND l.plan_item_id IS NULL AND l.substitution_id IS NULL AND (l.dispensing_id IS NULL OR l.dispensing_id = d.id)
            AND (coalesce(l.dispensing_id = d.id OR l.selection_item_id = d.selection_item_id, false) -- 0253: a paid rest hangs on the same line
                 OR NOT EXISTS (SELECT 1 FROM public.dispensings od WHERE od.tenant_id = l.tenant_id AND od.invoice_line_id = l.id))
          WHERE d.tenant_id = p_tenant AND d.state = 'handed' AND d.invoice_line_id IS NULL AND d.handed_at >= p_from AND d.handed_at <= p_to AND (d.handed_at < p_to OR p_to = 'infinity')
            AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)
            AND NOT EXISTS (SELECT 1 FROM public.dispensing_releases dr WHERE dr.tenant_id = d.tenant_id AND dr.dispensing_id = d.id AND dr.kind = 'complaint')
          ORDER BY d.id, (l.dispensing_id IS NOT NULL AND (l.line_total = 0 OR l.cancelled_amount + l.moved_to_balance < l.line_total)) DESC, (l.dispensing_id IS NOT NULL) DESC, (l.selection_item_id = d.selection_item_id) DESC NULLS LAST, (l.selection_item_id IS NULL) DESC, l.created_at, l.id)) x
  LEFT JOIN rf ON rf.line_id = x.line_id
UNION ALL
-- a charged (or recharged) consultation fee
SELECT c.at, f.branch_id, -(l.line_total - l.vat_amount), 'consultation_fee', f.id, l.id
  FROM public.consultation_fees f JOIN public.invoice_lines l ON l.tenant_id = f.tenant_id AND l.id = f.fee_line_id
 CROSS JOIN LATERAL (SELECT CASE WHEN f.state = 'recharged' THEN f.recharged_at ELSE f.decided_at END AS at) c
 WHERE f.tenant_id = p_tenant AND f.state IN ('charged','recharged') AND c.at >= p_from AND (c.at < p_to OR p_to = 'infinity');
END
$$;
