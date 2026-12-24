-- 0329_pharmacy_making_and_opening: q-pharma (DECIDED-q-pharma.md P3, P8, P10, P11). REVIEW_REQUIRED (R3: medicine_compound asks for the SIPA of the pharmacist).
-- Expand-only: empty columns, one relaxed check, new bodies. Preparations, items and vials of before keep their dates and hours.
-- The days per form are house rules after Kemenkes articles 3101 and 3147 and general USP practice; the hours of a toxin after the shortest leaflet found (Neuronox).
-- No regulation read gives a number, and no pharmacist or authority approved them.
ALTER TABLE "medicine_compoundings" ADD COLUMN "form" text;--> statement-breakpoint
ALTER TABLE "medicine_compoundings" ADD COLUMN "use_by_reason" text;--> statement-breakpoint
ALTER TABLE "medicine_compoundings" ADD CONSTRAINT "medicine_compoundings_form_check" CHECK (("medicine_compoundings"."form" is null or "medicine_compoundings"."form" in ('setengah_padat','salep_tanpa_air','kering','cair','cair_pengawet'))
      and ("medicine_compoundings"."use_by_reason" is null or length(btrim("medicine_compoundings"."use_by_reason")) between 3 and 200));--> statement-breakpoint
ALTER TABLE "stock_items" ADD COLUMN "opened_use_source" text;--> statement-breakpoint
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_opened_use_source_check" CHECK ("stock_items"."opened_use_source" is null or length(btrim("stock_items"."opened_use_source")) between 5 and 200);--> statement-breakpoint
-- P11: a vial may also be opened where it is used
ALTER TABLE "opened_vials" DROP CONSTRAINT "opened_vials_check";--> statement-breakpoint
ALTER TABLE "opened_vials" ADD CONSTRAINT "opened_vials_check" CHECK ("opened_vials"."remaining" between 0 and 100000 and scale("opened_vials"."remaining") <= 4 and "opened_vials"."use_by" > "opened_vials"."opened_at"
      and "opened_vials"."state" in ('open','finished','lapsed') and (("opened_vials"."state" = 'open') = ("opened_vials"."closed_at" is null))
      and "opened_vials"."opened_as" in ('pharmacist','doctor','nurse','therapist'));--> statement-breakpoint
-- P8: days a compounded medicine is good for, per form: what is filled in, and the most that is accepted (above the first number only with a reason). The one place to change them.
CREATE FUNCTION public.compounding_days() RETURNS TABLE (form text, proposal integer, maximum integer)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  VALUES ('setengah_padat', 30, 35), ('salep_tanpa_air', 30, 90), ('kering', 90, 180), ('cair', 7, 14), ('cair_pengawet', 30, 35)
$$;--> statement-breakpoint
-- P10: hours an opened toxin vial may be used: what needs no source, and the most any leaflet found allows
CREATE FUNCTION public.toxin_hours(OUT proposal integer, OUT maximum integer)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT 4, 24 $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.compounding_days(), public.toxin_hours() FROM PUBLIC;--> statement-breakpoint
-- compounding_options: from 0253. P8: the days per form.
CREATE OR REPLACE FUNCTION public.compounding_options(p_dispensing uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist']);
  d public.dispensings;
BEGIN
  SELECT * INTO d FROM public.dispensings x WHERE x.tenant_id = a.tenant_id AND x.id = p_dispensing;
  IF NOT FOUND OR d.branch_id <> a.branch_id OR NOT public.pharmacy_readable(d.tenant_id, d.branch_id) OR NOT public.dispensing_compounded(d) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: dispensing not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('today', public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp()), 'wait_days', public.compounding_wait_days(d.external_use),
    'supply_days', d.supply_days, 'forms', (SELECT jsonb_agg(jsonb_build_object('form', f.form, 'proposal', f.proposal, 'maximum', f.maximum)) FROM public.compounding_days() f),
    'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id', sb.id, 'depot_id', h.depot_id, 'depot', dp.name, 'item', public.pharmacy_item_name(sb.tenant_id, sb.item_id), 'batch_no', sb.batch_no,
                                            'expiry', sb.expiry, 'held', h.quantity) ORDER BY sb.item_id, sb.expiry, sb.id, h.depot_id)
                           FROM public.batch_holdings h JOIN public.stock_batches sb ON sb.tenant_id = h.tenant_id AND sb.id = h.batch_id
                           JOIN public.stock_items si ON si.tenant_id = sb.tenant_id AND si.id = sb.item_id AND si.active
                           JOIN public.depots dp ON dp.tenant_id = h.tenant_id AND dp.id = h.depot_id AND dp.active
                          WHERE h.tenant_id = a.tenant_id AND h.branch_id = a.branch_id AND h.quantity > 0 AND public.stock_unfit_reason(sb) IS NULL
                            AND NOT public.pharmacy_special(si.tenant_id, si.catalog_item_id) AND public.stock_item_group(si.tenant_id, si.id) IS DISTINCT FROM 'compounded'), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- medicine_compound: from 0266. P3: a pharmacist with a SIPA of this branch (from the start date). P8: the form, its longest use-by, and the reason above the proposal.
CREATE OR REPLACE FUNCTION public.medicine_compound(p_key text, p_dispensing uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  v_id uuid := public.uuid_generate_v7();
  v_today date := public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp());
  v_use_by date;
  v_block text;
  v_why text := NULLIF(btrim(coalesce(p ->> 'use_by_reason', '')), '');
  f record;
  v_depot uuid;
  v_batch uuid;
  v_out jsonb := '[]'::jsonb;
  g record;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'use_by' - 'storage' - 'ingredients' - 'form' - 'use_by_reason' <> '{}'::jsonb
     OR coalesce(p ->> 'use_by', '') !~ '^\d{4}-\d{2}-\d{2}$' OR coalesce(p ->> 'storage', '') NOT IN ('ruang','sejuk','dingin')
     OR jsonb_typeof(p -> 'ingredients') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'ingredients') NOT BETWEEN 1 AND 20
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'ingredients') x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR coalesce(x ->> 'quantity', '') !~ '^\d{1,7}(\.\d{1,4})?$' OR (x ->> 'quantity')::numeric <= 0
                  OR NOT CASE WHEN x ? 'batch_id' THEN x - 'batch_id' - 'depot_id' - 'quantity' = '{}'::jsonb AND coalesce(x ->> 'batch_id', '') ~ '^[0-9a-fA-F-]{36}$' AND coalesce(x ->> 'depot_id', '') ~ '^[0-9a-fA-F-]{36}$'
                              ELSE x - 'name' - 'quantity' - 'unit' = '{}'::jsonb AND length(btrim(coalesce(x ->> 'name', ''))) BETWEEN 2 AND 120 AND length(btrim(coalesce(x ->> 'unit', ''))) BETWEEN 1 AND 20 END) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: compounding' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO f FROM public.compounding_days() x WHERE x.form = p ->> 'form';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: compounding_form' USING ERRCODE = '22023';
  END IF;
  IF length(v_why) NOT BETWEEN 3 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_by_reason' USING ERRCODE = '22023';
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
  IF public.pharmacy_rules_on(d.tenant_id, d.branch_id, clock_timestamp()) AND public.pharmacist_sipa(d.tenant_id, a.staff_id, d.branch_id, v_today) IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: %', CASE WHEN public.branch_pharmacist(d.tenant_id, d.branch_id, true) THEN 'sipa_missing' ELSE 'no_pharmacist_here' END USING ERRCODE = '42501';
  END IF;
  -- long enough for the days of use, never past what this form keeps; a supply that lasts longer is made in parts
  IF d.supply_days > f.maximum THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: days_over_form' USING ERRCODE = '22023';
  ELSIF f.form = 'cair' AND p ->> 'storage' <> 'dingin' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: fridge_needed' USING ERRCODE = '22023';
  ELSIF v_use_by <= v_today OR v_use_by < v_today + coalesce(d.supply_days, 0) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_by' USING ERRCODE = '22023';
  ELSIF v_use_by > v_today + f.maximum THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_by_over_form' USING ERRCODE = '22023';
  ELSIF v_use_by > v_today + f.proposal AND v_why IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_by_reason' USING ERRCODE = '22023';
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
    INSERT INTO public.medicine_compoundings (id, tenant_id, branch_id, dispensing_id, item_id, batch_id, depot_id, quantity, use_by, storage, ingredients, command_key, by, "as", form, use_by_reason)
    VALUES (v_id, d.tenant_id, d.branch_id, d.id, d.stock_item_id, v_batch, v_depot, d.quantity, v_use_by, p ->> 'storage', v_out, p_key, a.staff_id, a.role, f.form, v_why);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'medicine_compounded');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (d.branch_id, 'MedicineCompounded', 'medicine_compounding', v_id, jsonb_build_object('compounding_id', v_id));
  RETURN v_id;
END
$$;--> statement-breakpoint
-- pharmacy_dispensing_get: from 0328. P8: form and reason of the preparation.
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
    'receiver', CASE WHEN d.received_by_name IS NOT NULL THEN jsonb_build_object('name', d.received_by_name, 'relation', d.received_by_relation) END,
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
-- stock_item_save: from 0314. P10: the hours of an opened toxin vial need their source above four, never pass 24, and only the pharmacist sets the longer time. Unchanged hours stay.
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
  v_source text := NULLIF(btrim(coalesce(p ->> 'opened_use_source', '')), '');
  v_asked boolean;
  t record := public.toxin_hours();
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
  IF length(v_source) NOT BETWEEN 5 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: opened_use_source' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO i FROM public.stock_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item FOR UPDATE;
  v_source := CASE WHEN p ? 'opened_use_source' THEN v_source ELSE i.opened_use_source END;
  v_asked := coalesce(v_toxin, i.toxin, false) AND (i.id IS NULL OR NOT i.toxin OR v_hours IS DISTINCT FROM i.opened_use_hours OR v_source IS DISTINCT FROM i.opened_use_source);
  IF v_asked AND v_hours > t.maximum THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: toxin_hours' USING ERRCODE = '22023';
  ELSIF v_asked AND v_hours > t.proposal AND a.role <> 'pharmacist' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: toxin_pharmacist' USING ERRCODE = '42501';
  ELSIF v_asked AND v_hours > t.proposal AND v_source IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: toxin_source' USING ERRCODE = '22023';
  END IF;
  IF p_item IS NULL THEN
    v_cat := NULLIF(p ->> 'catalog_item_id', '')::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = a.tenant_id AND ci.id = v_cat AND ci.kind IN ('material','product')
                     AND EXISTS (SELECT 1 FROM public.catalog_versions cv WHERE cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active')) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: catalog item not found' USING ERRCODE = 'P0002';
    END IF;
    BEGIN
      INSERT INTO public.stock_items (tenant_id, catalog_item_id, unit, vial_size, opened_use_hours, storage, registration_no, high_value, active, created_by, updated_by,
                                      purchase_unit, pack_size, toxin, patient_use, opened_use_source)
      VALUES (a.tenant_id, v_cat, btrim(p ->> 'unit'), v_vial, v_hours, coalesce(p ->> 'storage', 'ruang'), NULLIF(btrim(p ->> 'registration_no'), ''),
              coalesce(v_high, false), coalesce((p ->> 'active')::boolean, true), a.staff_id, a.staff_id,
              NULLIF(btrim(p ->> 'purchase_unit'), ''), v_pack, coalesce(v_toxin, false), NULLIF(p ->> 'patient_use', ''), v_source)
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
      UPDATE public.stock_items SET unit = btrim(p ->> 'unit'), vial_size = v_vial, opened_use_hours = v_hours, opened_use_source = v_source, storage = coalesce(p ->> 'storage', 'ruang'),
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
-- stock_item_get: from 0217. P10: the source of the hours.
CREATE OR REPLACE FUNCTION public.stock_item_get(p_item uuid, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
  i public.stock_items;
  lb record;
  v_next uuid;
BEGIN
  SELECT * INTO i FROM public.stock_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  lb := public.stock_item_label(i.tenant_id, i.catalog_item_id);
  BEGIN
    SELECT f.batch_id INTO v_next FROM public.stock_fefo(a.tenant_id, v_branch, i.id, 0.0001) f LIMIT 1;
  EXCEPTION WHEN SQLSTATE 'P0422' THEN
    v_next := NULL;
  END;
  RETURN jsonb_build_object('id', i.id, 'catalog_item_id', i.catalog_item_id, 'code', lb.code, 'name', lb.name, 'kind', lb.kind, 'unit', i.unit,
    'vial_size', i.vial_size, 'opened_use_hours', i.opened_use_hours, 'opened_use_source', i.opened_use_source, 'storage', i.storage, 'registration_no', i.registration_no,
    'high_value', i.high_value, 'active', i.active, 'toxin', i.toxin, 'patient_use', i.patient_use, 'purchase_unit', i.purchase_unit, 'pack_size', i.pack_size,
    'marks', coalesce((SELECT jsonb_agg(jsonb_build_object('mark', m.mark, 'active', m.active, 'reason', m.reason, 'at', m.at,
                                'by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = m.tenant_id AND s.id = m.by)) ORDER BY m.at DESC, m.id DESC)
                         FROM (SELECT * FROM public.stock_item_marks x WHERE x.tenant_id = i.tenant_id AND x.item_id = i.id ORDER BY x.at DESC, x.id DESC LIMIT 10) m), '[]'::jsonb), 'branch_id', v_branch, 'next_batch_id', v_next,
    'level', (SELECT jsonb_build_object('min_qty', l.min_qty, 'target_qty', l.target_qty) FROM public.stock_levels l
               WHERE l.tenant_id = i.tenant_id AND l.branch_id = v_branch AND l.item_id = i.id),
    'batches', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', b.id, 'batch_no', b.batch_no, 'expiry', b.expiry, 'quantity', b.quantity, 'state', b.state,
               'hold_reason', b.hold_reason, 'received_at', b.received_at, 'unfit', public.stock_unfit_reason(b), 'fit_quantity', public.stock_fit_qty(b),
               'vial', (SELECT jsonb_build_object('id', v.id, 'remaining', v.remaining, 'opened_at', v.opened_at, 'use_by', v.use_by,
                                                  'lapsed', public.stock_vial_unfit(v) IS NOT NULL)
                          FROM public.opened_vials v WHERE v.tenant_id = b.tenant_id AND v.batch_id = b.id AND v.state = 'open' ORDER BY v.use_by, v.id LIMIT 1),
               'vials', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'depot_id', v.depot_id, 'remaining', v.remaining, 'opened_at', v.opened_at,
                                                    'use_by', v.use_by, 'lapsed', public.stock_vial_unfit(v) IS NOT NULL) ORDER BY v.use_by, v.id)
                                  FROM public.opened_vials v WHERE v.tenant_id = b.tenant_id AND v.batch_id = b.id AND v.state = 'open'), '[]'::jsonb),
               'holdings', coalesce((SELECT jsonb_agg(jsonb_build_object('depot_id', h.depot_id, 'quantity', h.quantity) ORDER BY h.depot_id)
                                     FROM public.batch_holdings h WHERE h.tenant_id = b.tenant_id AND h.batch_id = b.id AND h.quantity > 0), '[]'::jsonb))
             ORDER BY b.expiry, b.received_at, b.id)
        FROM public.stock_batches b WHERE b.tenant_id = i.tenant_id AND b.branch_id = v_branch AND b.item_id = i.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- P11: a sealed vial of which only a part was used in the room is now an opened one. p_sealed: how much came from sealed stock; counted from the start of the treatment.
CREATE FUNCTION public.material_vial_opened(p_tenant uuid, p_batch uuid, p_depot uuid, p_sealed numeric, p_at timestamptz, p_by uuid, p_as text) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b public.stock_batches;
  i public.stock_items;
  v_left numeric := (SELECT h.quantity FROM public.batch_holdings h WHERE h.tenant_id = p_tenant AND h.depot_id = p_depot AND h.batch_id = p_batch);
  v_id uuid;
BEGIN
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = p_tenant AND x.id = p_batch;
  SELECT * INTO i FROM public.stock_items x WHERE x.tenant_id = p_tenant AND x.id = b.item_id;
  IF i.vial_size IS NULL OR i.opened_use_hours IS NULL OR coalesce(p_sealed, 0) <= 0 OR coalesce(v_left, 0) <= 0 OR p_sealed % i.vial_size = 0
     OR EXISTS (SELECT 1 FROM public.opened_vials v WHERE v.tenant_id = p_tenant AND v.batch_id = p_batch AND v.depot_id = p_depot AND v.state = 'open') THEN
    RETURN; -- no vial, used whole, nothing left, or an older vial still stands open (it is wasted first)
  END IF;
  INSERT INTO public.opened_vials (tenant_id, branch_id, batch_id, depot_id, opened_by, opened_as, opened_at, use_by, remaining)
  VALUES (p_tenant, b.branch_id, b.id, p_depot, p_by, p_as, p_at, p_at + make_interval(hours => i.opened_use_hours), least(i.vial_size - p_sealed % i.vial_size, v_left)) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'opened_vial', v_id, 'success', 'stock_vial_opened');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_vial_opened(uuid, uuid, uuid, numeric, timestamptz, uuid, text) FROM PUBLIC;--> statement-breakpoint
-- material_consume: from 0305. P11: part of a sealed vial used in the room opens its record in the same transaction.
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
  v_x record;
  v_al record;
  v_qty numeric;
  v_batch uuid;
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
    PERFORM 1 FROM public.material_lines_checked(a.tenant_id, r.id, p -> 'lines', true);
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
      SELECT * INTO v_x FROM public.material_lines_checked(a.tenant_id, r.id, p -> 'lines', true) z WHERE z.request_line_id = v_l.id;
      v_found := FOUND;
    END IF;
    -- T-063 fix: never read a field of an unassigned record (a CASE evaluates it on a fresh connection: "record v_x is not
    -- assigned yet" when lines are omitted).
    IF v_found THEN
      v_batch := v_x.batch_id;
      v_qty := v_x.quantity;
    ELSE
      v_batch := NULL;
      v_qty := (SELECT coalesce(sum(g.free), 0) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id);
    END IF;
    IF v_l.material_class = 'bulk' THEN
      IF v_batch IS NOT NULL THEN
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
      IF v_l.material_class = 'precise' AND v_batch IS NULL AND (SELECT count(*) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id AND g.free > 0) > 1
         AND v_qty <> (SELECT sum(g.free) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: a precise line names its batch' USING ERRCODE = '22023';
      END IF;
      FOR v_al IN SELECT * FROM public.material_allocate(a.tenant_id, r.id, v_l.id, v_batch, v_qty) LOOP
        INSERT INTO public.material_consumption_lines (tenant_id, branch_id, request_id, consumption_id, request_line_id, item_id, batch_id, quantity, class_used, estimated)
        VALUES (a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, v_al.batch_id, v_al.take, v_l.material_class, false);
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
                       AND (x.material_request_id = r.id OR x.plan_item_id = r.plan_item_id)), clock_timestamp());
  IF EXISTS (SELECT 1 FROM (SELECT c.batch_id, sum(c.quantity) q FROM public.material_consumption_lines c
                             WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id IS NOT NULL GROUP BY c.batch_id) c
               JOIN public.opened_vials v ON v.tenant_id = a.tenant_id AND v.batch_id = c.batch_id AND v.depot_id = r.room_depot_id AND v.state = 'open'
               JOIN public.batch_holdings h ON h.tenant_id = v.tenant_id AND h.batch_id = v.batch_id AND h.depot_id = v.depot_id
              WHERE v.use_by <= v_at AND h.quantity >= c.q AND h.quantity - v.remaining < c.q
                AND NOT EXISTS (SELECT 1 FROM public.stock_disposals d WHERE d.tenant_id = v.tenant_id AND d.vial_id = v.id AND d.state = 'pending_approval')) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: vial_lapsed' USING ERRCODE = 'P0422';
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
$function$;
