-- 0654_products_again: golive-2
-- Minta Produk Lagi (Halaman Pasien): she asks for a product of the clinic she had before and picks it up and pays at a branch. A request like the others of
-- 0507 (kind produk): no bill, no price held, no stock moved, nothing sent. The desk answers whether it is there; the sale is an ordinary one at the cashier.
-- Offered: what was handed to her in the last 180 days, a cosmetic by its notification number (stock_item_refillable: never a medicine or a device), that the
-- counter of that branch may sell without a prescription today, not recalled. The database decides it again when she sends.
ALTER TABLE public.patient_page_requests ADD COLUMN items jsonb;--> statement-breakpoint
ALTER TABLE public.patient_page_requests DROP CONSTRAINT patient_page_requests_check;--> statement-breakpoint
ALTER TABLE public.patient_page_requests ADD CONSTRAINT "patient_page_requests_check" CHECK ("patient_page_requests"."kind" in ('pindah','batal','tanya','keluhan','datang','produk') and ("patient_page_requests"."kind" in ('pindah','batal')) = ("patient_page_requests"."appointment_id" is not null)
      and ("patient_page_requests"."wish_part" is null or "patient_page_requests"."wish_part" in ('pagi','siang','sore')) and ("patient_page_requests"."kind" = 'pindah' or "patient_page_requests"."wish_part" is null) and ("patient_page_requests"."kind" in ('pindah','produk') or "patient_page_requests"."wish_on" is null)
      and ("patient_page_requests"."note" is null or length(btrim("patient_page_requests"."note")) between 3 and 500) and ("patient_page_requests"."kind" in ('pindah','batal','datang','produk') or "patient_page_requests"."note" is not null)
      and ("patient_page_requests"."kind" = 'produk') = ("patient_page_requests"."items" is not null) and ("patient_page_requests"."items" is null or jsonb_typeof("patient_page_requests"."items") = 'array' and jsonb_array_length("patient_page_requests"."items") between 1 and 10)
      and num_nonnulls("patient_page_requests"."done_at", "patient_page_requests"."done_by", "patient_page_requests"."done_as") in (0, 3) and ("patient_page_requests"."answer" is null or "patient_page_requests"."done_at" is not null and length(btrim("patient_page_requests"."answer")) between 3 and 500)
      and "patient_page_requests"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$');--> statement-breakpoint
CREATE FUNCTION public.patient_page_again(p_tenant uuid, p_people uuid[], p_now timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH had AS (
    SELECT si AS item, max(d.handed_at) AS at, (array_agg(d.branch_id ORDER BY d.handed_at DESC, d.id DESC))[1] AS branch_id
      FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
     WHERE d.tenant_id = p_tenant AND d.patient_id = ANY (p_people) AND d.state = 'handed' AND d.handed_at > p_now - interval '180 days'
     GROUP BY si),
  ok AS (
    SELECT h.*, cv.name, ci.id AS catalog_id, ci.code FROM had h
      JOIN public.catalog_items ci ON ci.tenant_id = p_tenant AND ci.id = (h.item).catalog_item_id AND ci.kind = 'product'
      JOIN public.catalog_versions cv ON cv.tenant_id = p_tenant AND cv.item_id = ci.id AND cv.state = 'active'
     WHERE (h.item).active AND public.stock_item_refillable(h.item) AND NOT public.pharmacy_special(p_tenant, ci.id)
       AND ((h.item).registration_until IS NULL OR (h.item).registration_until >= public.registration_today())
       AND coalesce(public.routine_product(p_tenant, p_people, (h.item).id, public.registration_today()) ->> 'stopped', '') NOT IN ('recalled','stopped')),
  -- the branch that served her last stands first; another one only while it is on the clinic's site
  place AS (
    SELECT b.id, b.name, b.address, (SELECT max(h.at) FROM had h WHERE h.branch_id = b.id) AS at FROM public.branches b
     WHERE b.tenant_id = p_tenant AND (b.publish_until IS NULL OR b.publish_until > p_now) AND (b.publish_from <= p_now OR EXISTS (SELECT 1 FROM had h WHERE h.branch_id = b.id))),
  offer AS (
    SELECT p.id, p.name, p.address, p.at, (SELECT jsonb_agg(jsonb_build_object('item_id', o.catalog_id, 'code', o.code, 'name', o.name, 'price', x.price) ORDER BY lower(o.name), o.catalog_id)
        FROM ok o CROSS JOIN LATERAL (SELECT public.catalog_branch_price_then(p_tenant, o.catalog_id, p.id, p_now) AS price) x
       WHERE x.price > 0 AND NOT public.stock_item_needs_rx(p_tenant, p.id, (o.item).id, p_now)
         AND NOT (public.pharmacy_rules_on(p_tenant, p.id, p_now) AND public.stock_item_incomplete(o.item) IS NOT NULL)) AS items
      FROM place p)
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'address', address, 'items', items) ORDER BY at DESC NULLS LAST, lower(name), id) FILTER (WHERE items IS NOT NULL), '[]'::jsonb) FROM offer
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_again(uuid, uuid[], timestamptz) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_page_content(p_tenant uuid, p_patient uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_people uuid[] := public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient));
  v_can_write boolean := public.tenant_capability('existing_appointment');
BEGIN
  RETURN jsonb_build_object(
    'name', (SELECT p.full_name FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = p_patient),
    'female', (SELECT p.sex = 'female' FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = p_patient),
    'can_write', v_can_write,
    'appointments', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at) FROM (
      SELECT ap.starts_at AS at, jsonb_build_object('id', ap.id, 'starts_at', ap.starts_at, 'timezone', b.timezone, 'service', v.name, 'branch', b.name, 'address', b.address, 'map_url', b.map_url,
               'state', ap.state, 'hold_until', ap.hold_until, 'can', public.patient_page_can(ap, p_now),
               'limit_hours', (public.deposit_setting(ap.branch_id, p_now)).cutoff_hours,
               'deposit', (SELECT jsonb_build_object('amount', d.amount, 'result', CASE WHEN EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.state = 'waiting') THEN 'waiting'
                             ELSE (public.deposit_change_result(ap, d, false, 'patient_online')).result END)
                             FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.state = 'held'),
               'asked', (SELECT r.kind FROM public.patient_page_requests r WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.done_at IS NULL ORDER BY r.created_at DESC LIMIT 1),
               'before', (SELECT jsonb_build_object('text', nullif(btrim(coalesce(v.before_text, '')), ''), 'days', v.before_days))) AS j
        FROM public.appointments ap JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
        JOIN public.catalog_versions v ON v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id
       WHERE ap.tenant_id = p_tenant AND ap.patient_id = ANY (v_people) AND ap.state IN ('held','booked','confirmed') AND public.appointment_live(ap) AND ap.ends_at > p_now
       ORDER BY ap.starts_at LIMIT 10) x), '[]'::jsonb),
    'packages', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'left', s.n, 'until', public.package_last_day(pk)) ORDER BY pk.validity_end, pk.id)
        FROM public.packages pk JOIN public.catalog_versions cv ON cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
        CROSS JOIN LATERAL (SELECT count(*) AS n FROM public.package_sessions y WHERE y.tenant_id = pk.tenant_id AND y.package_id = pk.id AND y.state IN ('available','reserved')) s
       WHERE pk.tenant_id = p_tenant AND pk.patient_id = ANY (v_people) AND pk.state = 'active' AND s.n > 0 AND public.package_ends_at(pk) > p_now), '[]'::jsonb),
    -- the plan as the patient got it: names, how often and the week a stage begins; not what the doctor calls the condition
    'plan', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'stage', t.stage, 'qty', t.qty, 'kind', it.kind,
               'done', (SELECT count(*) FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.plan_item_id = t.id AND e.state = 'finished' AND e.counted),
               'from', CASE WHEN d.w ? t.stage::text THEN (c.created_at AT TIME ZONE b.timezone)::date + 7 * (d.w ->> t.stage::text)::integer END) ORDER BY c.created_at, t.stage, t.created_at, t.id)
        FROM public.care_plans c JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
        JOIN public.examinations ex ON ex.tenant_id = c.tenant_id AND ex.id = c.created_exam_id AND ex.state = 'signed'
        JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
        JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
        LEFT JOIN LATERAL (SELECT pd.stage_weeks AS w FROM public.plan_details pd WHERE pd.tenant_id = c.tenant_id AND pd.plan_id = c.id ORDER BY pd.recorded_at DESC, pd.id DESC LIMIT 1) d ON true
       WHERE c.tenant_id = p_tenant AND c.patient_id = ANY (v_people) AND c.state = 'active' AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id) AND NOT public.plan_item_silent(t.tenant_id, t.id)), '[]'::jsonb),
    -- what she was handed in the last half year, the newest of each product: the words of its label
    'products', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at DESC, x.name) FROM (
      SELECT DISTINCT ON (d.stock_item_id) d.handed_at AS at, cv.name, jsonb_build_object('name', cv.name, 'on', public.stock_local_date(d.tenant_id, d.branch_id, d.handed_at), 'use', coalesce(pi.signa, nullif(btrim(coalesce(si.patient_use, '')), '')),
               'external', public.dispensing_external(d), 'compounded', m.id IS NOT NULL, 'storage', coalesce(m.storage, si.storage),
               'until', coalesce(m.use_by, (SELECT min(b.expiry) FROM public.dispensing_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id))) AS j
        FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
        JOIN LATERAL (SELECT c.name FROM public.catalog_versions c WHERE c.tenant_id = si.tenant_id AND c.item_id = si.catalog_item_id ORDER BY c.state = 'active' DESC, c.version DESC LIMIT 1) cv ON true
        LEFT JOIN public.prescription_items pi ON pi.tenant_id = d.tenant_id AND pi.id = d.prescription_item_id
        LEFT JOIN LATERAL public.dispensing_compounding(d) m ON true
       WHERE d.tenant_id = p_tenant AND d.patient_id = ANY (v_people) AND d.state = 'handed' AND d.handed_at > p_now - interval '180 days'
       ORDER BY d.stock_item_id, d.handed_at DESC) x), '[]'::jsonb),
    -- what she may ask for again, by the branch where she picks it up (0654)
    'again', CASE WHEN v_can_write THEN public.patient_page_again(p_tenant, v_people, p_now) ELSE '[]'::jsonb END,
    -- Rutinitas di Rumah (CF-7)
    'routine', public.routine_for_page(p_tenant, v_people, public.stock_local_date(p_tenant, (SELECT p.registered_branch_id FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = p_patient), p_now)),
    'aftercare', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at DESC, x.name) FROM (
      SELECT DISTINCT ON (cv.item_id) v.checked_in_at AS at, cv.name, jsonb_build_object('name', cv.name, 'aftercare', cv.aftercare_text, 'on', (v.checked_in_at AT TIME ZONE b.timezone)::date) AS j
        FROM public.aftercare_notices n JOIN public.visits v ON v.tenant_id = n.tenant_id AND v.id = n.visit_id JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
        CROSS JOIN LATERAL unnest(n.catalog_version_ids) i(v) JOIN public.catalog_versions cv ON cv.tenant_id = n.tenant_id AND cv.id = i.v
       WHERE n.tenant_id = p_tenant AND n.patient_id = ANY (v_people) AND v.checked_in_at > p_now - interval '90 days'
       ORDER BY cv.item_id, v.checked_in_at DESC) x), '[]'::jsonb),
    'receipts', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at DESC) FROM (
      SELECT r.issued_at AS at, jsonb_build_object('id', r.id, 'number', r.number, 'total', r.total, 'at', r.issued_at, 'timezone', b.timezone, 'branch', b.name, 'body', r.body, 'void', i.state = 'void') AS j
        FROM public.receipts r JOIN public.invoices i ON i.tenant_id = r.tenant_id AND i.id = r.invoice_id JOIN public.branches b ON b.tenant_id = r.tenant_id AND b.id = r.branch_id
       WHERE r.tenant_id = p_tenant AND i.patient_id = ANY (v_people) ORDER BY r.issued_at DESC LIMIT 10) x), '[]'::jsonb),
    'answers', (SELECT jsonb_build_object('answers', a.answers, 'at', a.created_at, 'checked', a.checked_at IS NOT NULL) FROM public.patient_previsit_answers a WHERE a.tenant_id = p_tenant AND a.patient_id = ANY (v_people) ORDER BY a.created_at DESC, a.id DESC LIMIT 1),
    'requests', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at DESC) FROM (
      SELECT r.created_at AS at, jsonb_build_object('id', r.id, 'kind', r.kind, 'note', r.note, 'wish_on', r.wish_on, 'wish_part', r.wish_part, 'at', r.created_at, 'done', r.done_at IS NOT NULL, 'answer', r.answer, 'items', r.items, 'branch', CASE WHEN r.kind = 'produk' THEN (SELECT b.name FROM public.branches b WHERE b.tenant_id = r.tenant_id AND b.id = r.branch_id) END) AS j
        FROM public.patient_page_requests r WHERE r.tenant_id = p_tenant AND r.patient_id = ANY (v_people) AND (r.done_at IS NULL OR r.done_at > p_now - interval '30 days') ORDER BY r.created_at DESC LIMIT 10) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE FUNCTION public.patient_page_reorder(p_token_hash text, p_session_hash text, p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record := public.patient_page_writer(p_token_hash, p_session_hash);
  v_people uuid[] := public.patient_cluster(g.tenant_id, public.patient_canonical(g.tenant_id, g.patient_id)); -- a merged record is the same person
  v_branch uuid;
  v_on date;
  v_note text;
  v_here jsonb;
  v_items jsonb;
  r public.patient_page_requests;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - '{branch_id,items,wish_on,note}'::text[] <> '{}'::jsonb OR jsonb_typeof(p -> 'items') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: request' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p -> 'items') NOT BETWEEN 1 AND 10
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'items') e(j) WHERE jsonb_typeof(e.j) <> 'object' OR coalesce(e.j ->> 'item_id', '') !~* '^[0-9a-f-]{36}$' OR coalesce(e.j ->> 'quantity', '') !~ '^[1-5]$')
     OR (SELECT count(*) <> count(DISTINCT lower(e.j ->> 'item_id')) FROM jsonb_array_elements(p -> 'items') e(j)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: items' USING ERRCODE = '22023';
  END IF;
  v_branch := (p ->> 'branch_id')::uuid;
  v_on := (p ->> 'wish_on')::date;
  v_note := nullif(btrim(coalesce(p ->> 'note', '')), '');
  IF length(v_note) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM public.patient_page_requests x WHERE x.tenant_id = g.tenant_id AND x.command_key = p_key AND x.patient_id = ANY (v_people);
  IF r.id IS NOT NULL THEN -- the same press again: one request
    IF r.kind <> 'produk' OR r.branch_id IS DISTINCT FROM v_branch OR r.wish_on IS DISTINCT FROM v_on OR r.note IS DISTINCT FROM v_note
       OR (SELECT jsonb_object_agg(i.j ->> 'item_id', (i.j ->> 'quantity')::integer) FROM jsonb_array_elements(r.items) i(j))
          IS DISTINCT FROM (SELECT jsonb_object_agg(lower(e.j ->> 'item_id'), (e.j ->> 'quantity')::integer) FROM jsonb_array_elements(p -> 'items') e(j)) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: sent_before' USING ERRCODE = '55000';
    END IF;
    RETURN r.id;
  END IF;
  SELECT b.j INTO v_here FROM jsonb_array_elements(public.patient_page_again(g.tenant_id, v_people, clock_timestamp())) b(j)
   WHERE b.j ->> 'id' = v_branch::text;
  -- in the words of the clinic's own catalogue; an item that is not offered there now drops out and the whole is refused
  SELECT jsonb_agg(jsonb_build_object('item_id', o.j ->> 'item_id', 'code', o.j ->> 'code', 'name', o.j ->> 'name', 'quantity', (e.j ->> 'quantity')::integer) ORDER BY o.n) INTO v_items
    FROM jsonb_array_elements(v_here -> 'items') WITH ORDINALITY o(j, n) JOIN jsonb_array_elements(p -> 'items') e(j) ON lower(e.j ->> 'item_id') = o.j ->> 'item_id';
  IF coalesce(jsonb_array_length(v_items), 0) <> jsonb_array_length(p -> 'items') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_gone' USING ERRCODE = '55000';
  END IF;
  IF v_on IS NOT NULL AND v_on NOT BETWEEN public.safety_today(g.tenant_id, v_branch) AND public.safety_today(g.tenant_id, v_branch) + 30 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: wish_on' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.patient_page_requests x WHERE x.tenant_id = g.tenant_id AND x.patient_id = ANY (v_people) AND x.kind = 'produk' AND x.done_at IS NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_waiting' USING ERRCODE = '55000';
  END IF;
  IF (SELECT count(*) FROM public.patient_page_requests x WHERE x.tenant_id = g.tenant_id AND x.patient_id = ANY (v_people) AND (x.done_at IS NULL OR x.created_at > clock_timestamp() - interval '1 hour')) >= 5 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: too_many' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.patient_page_requests (tenant_id, branch_id, patient_id, kind, wish_on, note, items, command_key)
  VALUES (g.tenant_id, v_branch, g.patient_id, 'produk', v_on, v_note, v_items, p_key) RETURNING id INTO v_id;
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
  SELECT g.tenant_id, 'patient_page_request', x, v_branch, 'patient_page_request', v_id FROM unnest(ARRAY['fo_cashier','central_cs','manager']) x;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_reorder(text, text, text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_reorder(text, text, text, jsonb) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_page_request_list(p_done boolean, p_appointment uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('fo_cashier','central_cs','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read what patients asked' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(x.j ORDER BY x.o) FROM (
    SELECT row_number() OVER (ORDER BY CASE WHEN p_done THEN r.done_at END DESC, r.created_at) AS o, jsonb_build_object('id', r.id, 'kind', r.kind, 'at', r.created_at, 'branch', b.name, 'timezone', b.timezone, 'patient_id', pt.id, 'patient_name', pt.full_name,
             'patient_mrn', pt.mrn, 'wish_on', r.wish_on, 'wish_part', r.wish_part, 'note', r.note, 'appointment_id', r.appointment_id, 'starts_at', ap.starts_at, 'service', cv.name, 'appointment_open', ap.state IN ('booked','confirmed'),
             'done_at', r.done_at, 'done_by', s.display_name, 'answer', r.answer, 'items', r.items) AS j
      FROM public.patient_page_requests r JOIN public.branches b ON b.tenant_id = r.tenant_id AND b.id = r.branch_id
      JOIN public.patients pt ON pt.tenant_id = r.tenant_id AND pt.id = public.patient_canonical(r.tenant_id, r.patient_id)
      LEFT JOIN public.appointments ap ON ap.tenant_id = r.tenant_id AND ap.id = r.appointment_id
      LEFT JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
      LEFT JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.done_by
     WHERE r.tenant_id = a.tenant_id AND (r.done_at IS NOT NULL) = coalesce(p_done, false) AND (a.role = 'central_cs' OR r.branch_id = a.branch_id) AND (p_appointment IS NULL OR r.appointment_id = p_appointment)
     ORDER BY CASE WHEN p_done THEN r.done_at END DESC, r.created_at LIMIT 200) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_page_request_done(p_request uuid, p_answer text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  r public.patient_page_requests;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('fo_cashier','central_cs','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not answer what patients asked' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM public.patient_page_requests x WHERE x.tenant_id = a.tenant_id AND x.id = p_request AND (a.role = 'central_cs' OR x.branch_id = a.branch_id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: request not found' USING ERRCODE = 'P0002';
  ELSIF r.done_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: done_already' USING ERRCODE = '55000';
  END IF;
  IF p_answer IS NOT NULL AND btrim(p_answer) <> '' AND length(btrim(p_answer)) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: answer' USING ERRCODE = '22023';
  END IF;
  IF r.kind = 'produk' AND btrim(coalesce(p_answer, '')) = '' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: answer_needed' USING ERRCODE = '22023'; -- she comes for it only when she knows that it is there
  END IF;
  UPDATE public.patient_page_requests SET done_at = clock_timestamp(), done_by = a.staff_id, done_as = a.role, answer = nullif(btrim(coalesce(p_answer, '')), '') WHERE tenant_id = r.tenant_id AND id = r.id;
  PERFORM public.notification_settle(r.tenant_id, r.id, '{patient_page_request}', true);
  PERFORM public.audit_append('settings_change', 'patient_page_request', r.id, 'success', 'patient_request_done');
END
$$;--> statement-breakpoint
-- the cashier opens Jual Cepat with what she asked for: the patient and the products of one request of the own branch
CREATE FUNCTION public.patient_page_request_sale(p_request uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('fo_cashier','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not sell what patients asked for' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT jsonb_build_object('patient', jsonb_build_object('id', pt.id, 'name', pt.full_name, 'mrn', pt.mrn), 'items', r.items)
    FROM public.patient_page_requests r JOIN public.patients pt ON pt.tenant_id = r.tenant_id AND pt.id = public.patient_canonical(r.tenant_id, r.patient_id)
   WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND r.id = p_request AND r.kind = 'produk');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_request_sale(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_request_sale(uuid) TO clinic_app;
