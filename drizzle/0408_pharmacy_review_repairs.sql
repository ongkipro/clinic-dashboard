-- 0408_pharmacy_review_repairs: q-pharma. Repairs after the outside review of 0328 to 0330 (REVIEW-q-pharma.md). New bodies and two helpers; no table and no row is changed.
-- The newest answer about allergies counts, and a correction by the doctor is the answer: 'recorded', 'unknown' (the newest is "Tidak tahu"), 'none' or 'ask' (never asked).
CREATE FUNCTION public.patient_allergy_answer(p_tenant uuid, p_patient uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_patient IS NULL THEN 'ask' WHEN jsonb_array_length(public.exam_cautions(p_tenant, p_patient)) > 0 THEN 'recorded'
              ELSE coalesce((SELECT CASE WHEN lower(btrim(coalesce(w.corrected_value, f.value))) = 'tidak tahu' THEN 'unknown' ELSE 'none' END
                      FROM public.intake_facts f LEFT JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id
                      LEFT JOIN LATERAL (SELECT x.corrected_value FROM public.intake_verifications x WHERE x.tenant_id = f.tenant_id AND x.fact_id = f.id ORDER BY x.verified_at DESC, x.id DESC LIMIT 1) w ON true
                     WHERE f.tenant_id = p_tenant AND f.kind = 'allergy' AND (f.intake_id IS NULL OR i.state = 'sent')
                       AND f.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
                     ORDER BY coalesce(i.sent_at, f.created_at) DESC, f.id DESC LIMIT 1), 'ask') END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dispensing_allergy_state(d public.dispensings) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT public.patient_allergy_answer(d.tenant_id, d.patient_id) $$;--> statement-breakpoint
-- P3: the number of a medicine counts beside the group here too: without a group obat bebas (terbatas) went out without the SIPA
CREATE OR REPLACE FUNCTION public.dispensing_sipa_needed(d public.dispensings) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.dispensing_medicine(d) OR coalesce((SELECT public.registration_group(si.registration_no) IN ('prescription','otc') FROM public.stock_items si WHERE si.tenant_id = d.tenant_id AND si.id = d.stock_item_id), false)
$$;--> statement-breakpoint
-- P18: products belong to the clinic, not to a branch. The responsible person of a branch without a pharmacist names what no pharmacist of the clinic named, and
-- never a medicine, a vial, a toxin or something injected. When no pharmacist is left anywhere, also what a former one called a cosmetic or a device.
CREATE FUNCTION public.stock_item_head_names(si public.stock_items, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT NOT public.branch_pharmacist(si.tenant_id, p_branch, false) AND NOT coalesce(si.toxin, false) AND si.vial_size IS NULL
     AND coalesce(public.registration_group(si.registration_no) IN ('cosmetic','device'), true)
     AND NOT EXISTS (SELECT 1 FROM (SELECT y.* FROM public.stock_item_profiles y WHERE y.tenant_id = si.tenant_id AND y.item_id = si.id ORDER BY y.at DESC, y.id DESC LIMIT 1) x
                      WHERE x.product_group NOT IN ('cosmetic','device') OR x.injectable
                         OR x."as" = 'pharmacist' AND EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = si.tenant_id AND public.branch_pharmacist(b.tenant_id, b.id, false)))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_allergy_answer(uuid, uuid), public.stock_item_head_names(public.stock_items, uuid) FROM PUBLIC;--> statement-breakpoint
-- stock_item_profile_set: from 0328.
CREATE OR REPLACE FUNCTION public.stock_item_profile_set(p_key text, p_item uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','facility_head'], 'configuration', NULL);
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
  IF a.role = 'facility_head' AND (v_group NOT IN ('cosmetic','device') OR v_inj OR NOT public.stock_item_head_names(si, (SELECT l.branch_id FROM public.tenant_actor_lock() l))) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: pharmacist_decides' USING ERRCODE = '42501';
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
-- stock_item_profile_list: from 0388. head_names: whether the responsible person may name it.
CREATE OR REPLACE FUNCTION public.stock_item_profile_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role <> 'facility_head' THEN
    a := public.stock_reader();
  END IF;
  RETURN jsonb_build_object('role', a.role,
    'ended_stop', (SELECT jsonb_build_object('active', c.active, 'at', c.at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.by))
                     FROM public.registration_end_choices c WHERE c.tenant_id = a.tenant_id ORDER BY c.at DESC, c.id DESC LIMIT 1),
    'start', (SELECT jsonb_build_object('starts_on', r.starts_on, 'active', r.active, 'at', r.at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.by))
                FROM public.pharmacy_rule_starts r WHERE r.tenant_id = a.tenant_id ORDER BY r.at DESC, r.id DESC LIMIT 1),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'pharmacist', public.branch_pharmacist(b.tenant_id, b.id, false), 'sipa', public.branch_pharmacist(b.tenant_id, b.id, true),
                                    'cosmetics', public.cosmetic_handover_on(b.tenant_id, b.id), 'at', c.at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.by)) ORDER BY b.name, b.id)
                            FROM public.branches b LEFT JOIN LATERAL (SELECT x.* FROM public.cosmetic_handover_choices x WHERE x.tenant_id = b.tenant_id AND x.branch_id = b.id ORDER BY x.at DESC, x.id DESC LIMIT 1) c ON true
                           WHERE b.tenant_id = a.tenant_id AND (a.role NOT IN ('manager','pharmacist','facility_head') OR b.id = a.branch_id)), '[]'::jsonb),
    'rows', coalesce((SELECT jsonb_agg(x.j ORDER BY (x.j ->> 'incomplete') IS NULL, lower(x.j ->> 'name'), x.j ->> 'item_id')
                        FROM (SELECT public.stock_item_profile_json(si) || CASE WHEN a.role = 'facility_head' THEN jsonb_build_object('head_names', public.stock_item_head_names(si, a.branch_id)) ELSE '{}'::jsonb END j FROM public.stock_items si JOIN public.catalog_items ci ON ci.tenant_id = si.tenant_id AND ci.id = si.catalog_item_id AND ci.kind = 'product'
                               WHERE si.tenant_id = a.tenant_id AND si.active) x), '[]'::jsonb));
END
$function$;--> statement-breakpoint
-- pharmacy_dispensing_get: from 0329. The same answer about allergies for the pharmacist.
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
-- prescription_pickup_get: from 0266.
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
    'allergy_history', (CASE public.patient_allergy_answer(pi.tenant_id, (SELECT r.patient_id FROM public.prescriptions r WHERE r.tenant_id = pi.tenant_id AND r.id = pi.prescription_id)) WHEN 'ask' THEN 'never' WHEN 'unknown' THEN 'unknown' ELSE 'asked' END),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'quantity', d.quantity, 'handed_at', d.handed_at, 'supply_days', d.supply_days,
                                   'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.handed_by)) ORDER BY d.handed_at DESC, d.id DESC)
                           FROM public.dispensings d WHERE d.tenant_id = pi.tenant_id AND d.prescription_item_id = pi.id AND d.state = 'handed'), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- material_consume: from 0329. Without a started treatment the vial opens at the moment of this use, not after it: the next patient was not warned.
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
