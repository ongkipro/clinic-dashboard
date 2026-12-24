-- 0296_outside_review_cash: r-cash
-- Money: REVIEW_REQUIRED. Expand-only: functions only, no table, no row changed. Repairs of the outside review of the cashier (REVIEW-r-cash.md of the working notes).
-- A package or an addition named in capital letters got past the checks that compare ids as text; one waiting product could be billed by its choice and by itself. A listed product or one without a stock item, added at the cashier to the first bill after the choice, was billed and never handed over. Newest body before this: 0284.
CREATE OR REPLACE FUNCTION public.invoice_issue(p_key text, p_invoice uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  v_dp_moved bigint := 0;
  a record := public.kasir_actor();
  i public.invoices;
  v_at timestamptz := clock_timestamp();
  v_l jsonb;
  v_pkp boolean;
  v_number text;
  l record;
  v_stock uuid;
  v_addition boolean;
  t public.plan_items;
  v_package boolean;
  v_subst boolean;
  u public.package_substitutions;
  dep public.booking_deposits;
  pv public.promo_code_versions;
  v_line uuid;
  v_patient uuid;
  v_lid uuid;
  v_vid uuid;
  v_pid uuid;
  v_dsc bigint;
  v_pl uuid[] := '{}';
  v_pv uuid[] := '{}';
  v_pp uuid[] := '{}';
  -- T-105 G-Q4 S1 >>
  v_sel jsonb; -- each line's selection row id (NULL when none), in line order
  v_n integer := 0;
  v_dsp jsonb; -- P03: each line's dispensing id, as v_sel
  v_ord integer;
  v_later boolean := false;
  v_added uuid[] := '{}'; -- items on this bill that no waiting product of the visit has
  dq public.dispensings;
  x_item record;
  v_why jsonb; -- P06: each line's reason, note, original line and fee, in line order
  v_w jsonb;
  v_lst jsonb; -- 0284: each line's price of a printed list and its note, in line order
  -- T-105 G-Q4 S1 <<
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice FOR UPDATE;
  IF i.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice %', i.state USING ERRCODE = '55000';
  END IF;
  IF i.consultation THEN -- T-079: a consultation invoice is issued only by the consultation definers
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: consultation_invoice' USING ERRCODE = '55000';
  END IF;
  -- T-105 G-Q4 S1 >>
  -- a line may name its visit selection row (validated below); the old shape check then sees the line without it
  IF jsonb_typeof(p) = 'object' AND jsonb_typeof(p -> 'lines') = 'array' THEN
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) = 'object' AND x ? 'selection_item_id'
                 AND coalesce(x ->> 'selection_item_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END IF;
    v_sel := (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' THEN lower(x ->> 'selection_item_id') END ORDER BY o) FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o));
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) = 'object' AND x ? 'dispensing_id' AND (x ? 'selection_item_id'
                 OR coalesce(x ->> 'dispensing_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END IF;
    v_dsp := (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' THEN lower(x ->> 'dispensing_id') END ORDER BY o) FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o));
    -- P06 (rulebook 39): a manual discount says why; the reasons are a fixed list, a touch-up names the paid line it repeats
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) = 'object' AND (
                 x ? 'discount_reason' AND (jsonb_typeof(x -> 'discount_reason') <> 'string' OR public.discount_reason_label(x ->> 'discount_reason') IS NULL)
                 OR x ? 'discount_note' AND (jsonb_typeof(x -> 'discount_note') <> 'string' OR length(btrim(x ->> 'discount_note')) NOT BETWEEN 3 AND 200)
                 OR x ? 'waive_fee' AND (jsonb_typeof(x -> 'waive_fee') <> 'boolean' OR coalesce(x ->> 'discount_reason', '') NOT IN ('hadiah','staf'))
                 OR x ? 'original_line_id' AND (coalesce(x ->> 'discount_reason', '') <> 'touch_up'
                      OR coalesce(x ->> 'original_line_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')
                 OR (x ? 'discount_note' OR x ? 'waive_fee') AND NOT x ? 'discount_reason')) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END IF;
    v_why := (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' AND x ? 'discount_reason' THEN jsonb_build_object('reason', x ->> 'discount_reason', 'note', btrim(x ->> 'discount_note'),
                                 'original', x ->> 'original_line_id', 'fee', coalesce((x ->> 'waive_fee')::boolean, false)) END ORDER BY o)
                FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o));
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) = 'object' AND (x ? 'listed_price' OR x ? 'listed_note') AND (
                 jsonb_typeof(x -> 'listed_price') IS DISTINCT FROM 'number' OR (x ->> 'listed_price') !~ '^[1-9]\d{0,12}$'
                 OR jsonb_typeof(x -> 'listed_note') IS DISTINCT FROM 'string' OR length(btrim(x ->> 'listed_note')) NOT BETWEEN 3 AND 200)) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END IF;
    v_lst := (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' AND x ? 'listed_price' THEN jsonb_build_object('price', x -> 'listed_price', 'note', btrim(x ->> 'listed_note')) END ORDER BY o)
                FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o));
    p := jsonb_set(p, '{lines}', (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' THEN (x - 'listed_price' - 'listed_note' - 'selection_item_id' - 'dispensing_id' - 'discount_reason' - 'discount_note' - 'original_line_id' - 'waive_fee')
                                      || coalesce((SELECT jsonb_object_agg(e.key, lower(e.value #>> '{}')) FROM jsonb_each(x) e WHERE e.key IN ('item_id','plan_item_id','substitution_id') AND jsonb_typeof(e.value) = 'string'), '{}'::jsonb) -- one spelling of an id
                                      ELSE x END ORDER BY o)
                                    FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o)));
  END IF;
  -- T-105 G-Q4 S1 <<
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'lines' <> '{}'::jsonb OR jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p -> 'lines') NOT BETWEEN 1 AND 100
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR x - 'item_id' - 'quantity' - 'discount' - 'plan_item_id' - 'substitution_id' - 'promo_code' <> '{}'::jsonb
                  OR x ? 'promo_code' AND (jsonb_typeof(x -> 'promo_code') IS DISTINCT FROM 'string' OR length(btrim(x ->> 'promo_code')) NOT BETWEEN 3 AND 32)
                  OR x ? 'substitution_id' AND coalesce(x ->> 'substitution_id', '') !~ '^[0-9a-fA-F-]{36}$'
                  OR x ? 'plan_item_id' AND coalesce(x ->> 'plan_item_id', '') !~ '^[0-9a-fA-F-]{36}$'
                  OR jsonb_typeof(x -> 'quantity') IS DISTINCT FROM 'number' OR (x ->> 'quantity') !~ '^\d{1,5}$'
                  OR x ? 'discount' AND (jsonb_typeof(x -> 'discount') IS DISTINCT FROM 'number' OR (x ->> 'discount') !~ '^\d{1,13}$')
                  OR coalesce(x ->> 'item_id', '') !~ '^[0-9a-fA-F-]{36}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
  END IF;
  -- T-074 (PR-15, P1-3): an addition invoice has only addition lines (each naming its plan item), on a visit invoice.
  v_addition := EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE x ? 'plan_item_id');
  IF v_addition AND EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE NOT x ? 'plan_item_id') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: mixed_addition_lines' USING ERRCODE = '22023';
  END IF;
  IF v_addition AND i.visit_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: addition_on_visit_only' USING ERRCODE = '22023';
  END IF;
  IF v_addition AND (SELECT count(DISTINCT x ->> 'plan_item_id') FROM jsonb_array_elements(p -> 'lines') x) <> jsonb_array_length(p -> 'lines') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: an addition is billed once' USING ERRCODE = '22023';
  END IF;
  -- T-076 (PR-20, r1 F6, r2 F3): a package invoice is one package line (quantity 1) for the patient with no visit and no
  -- counter; a substitution invoice is one difference line; neither mixes with other lines.
  v_package := EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x JOIN public.catalog_items ci ON ci.tenant_id = i.tenant_id AND ci.id::text = x ->> 'item_id'
                        WHERE ci.kind = 'package');
  v_subst := EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE x ? 'substitution_id');
  IF (v_package OR v_subst) AND (jsonb_array_length(p -> 'lines') <> 1 OR v_addition OR v_package AND v_subst)
     OR v_package AND (i.visit_id IS NOT NULL OR i.counter OR i.patient_id IS NULL OR (p -> 'lines' -> 0 ->> 'quantity')::integer <> 1)
     OR v_subst AND (i.counter OR i.patient_id IS NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: package_invoice' USING ERRCODE = '22023';
  END IF;
  IF v_subst THEN
    SELECT * INTO u FROM public.package_substitutions x WHERE x.tenant_id = i.tenant_id AND x.id = (p -> 'lines' -> 0 ->> 'substitution_id')::uuid FOR UPDATE;
    IF u.id IS NULL OR u.state <> 'approved' OR u.difference <= 0
       OR NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = u.tenant_id AND pk.id = u.package_id AND pk.state = 'active'
                        AND public.patient_canonical(pk.tenant_id, pk.patient_id) = public.patient_canonical(i.tenant_id, i.patient_id))
       OR EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices x ON x.tenant_id = il.tenant_id AND x.id = il.invoice_id
                   WHERE il.tenant_id = u.tenant_id AND il.substitution_id = u.id AND x.state = 'issued') THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: substitution not found' USING ERRCODE = 'P0002';
    END IF;
    IF (p -> 'lines' -> 0 ->> 'item_id')::uuid IS DISTINCT FROM u.new_service_item_id OR p -> 'lines' -> 0 ? 'discount' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: substitution_line' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF i.visit_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id AND v.closed_at IS NOT NULL) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
    END IF;
    -- P03 (rulebook 26): after the bill of the choice, one more bill holds products only, or a treatment whose money went back in full before it was given.
    v_later := NOT v_addition AND NOT v_subst AND public.visit_choice_billed(i.tenant_id, i.visit_id);
    IF v_later AND EXISTS (SELECT 1 FROM (SELECT (x ->> 'item_id')::uuid AS item, sum((x ->> 'quantity')::integer) AS n FROM jsonb_array_elements(p -> 'lines') x GROUP BY 1) y
                             JOIN public.catalog_items ci ON ci.tenant_id = i.tenant_id AND ci.id = y.item AND ci.kind <> 'product'
                            WHERE y.n > public.visit_rebill_units(i.tenant_id, i.visit_id, y.item)) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_already_invoiced' USING ERRCODE = '55000';
    END IF;
  END IF;
  -- Each addition line: an approved addition of this visit (not removed, not in the selection), the same catalog item
  -- and quantity as its plan item, not already on an issued invoice (under the visit lock).
  FOR v_l IN SELECT x FROM jsonb_array_elements(p -> 'lines') x WHERE v_addition LOOP
    SELECT * INTO t FROM public.plan_items x WHERE x.tenant_id = i.tenant_id AND x.id = (v_l ->> 'plan_item_id')::uuid;
    IF t.id IS NULL OR NOT public.addition_of_visit(i.tenant_id, i.visit_id, t.id) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: addition not found' USING ERRCODE = 'P0002';
    END IF;
    IF (v_l ->> 'item_id')::uuid IS DISTINCT FROM (SELECT cv.item_id FROM public.catalog_versions cv WHERE cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id)
       OR (v_l ->> 'quantity')::integer <> t.qty THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: addition_item_or_quantity' USING ERRCODE = '22023';
    END IF;
    IF (public.addition_line(i.tenant_id, i.visit_id, t.id)).id IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: addition_already_invoiced' USING ERRCODE = '55000';
    END IF;
  END LOOP;
  -- T-105 G-Q4 S1 >>
  -- A line may name the visit selection row (a product) it bills: only on an ordinary visit invoice (not counter, addition,
  -- substitution or package); the row is of this tenant, branch and visit, a product, of this catalog item, with exactly this
  -- quantity (a fractional row quantity never equals an integer line quantity: not linkable, no rounding), named once per invoice
  -- and not on another live (issued) line. Serialized by the visit lock taken above.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(v_sel, '[]'::jsonb)) z WHERE z IS NOT NULL) THEN
    IF i.visit_id IS NULL OR i.counter OR v_addition OR v_subst OR v_package THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: selection_link' USING ERRCODE = '22023';
    END IF;
    IF (SELECT count(z) <> count(DISTINCT z) FROM jsonb_array_elements_text(v_sel) z) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: selection_link_repeated' USING ERRCODE = '22023';
    END IF;
    FOR v_l, v_n IN SELECT x, o FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o) WHERE (v_sel ->> (o - 1)::integer) IS NOT NULL LOOP
      IF NOT EXISTS (SELECT 1 FROM public.selection_items si
                      WHERE si.tenant_id = i.tenant_id AND si.branch_id = i.branch_id AND si.visit_id = i.visit_id
                        AND si.id = (v_sel ->> (v_n - 1))::uuid AND si.kind = 'product') THEN
        RAISE EXCEPTION 'ERR_NOT_FOUND: selection item not found' USING ERRCODE = 'P0002';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
                      WHERE si.tenant_id = i.tenant_id AND si.id = (v_sel ->> (v_n - 1))::uuid
                        AND cv.item_id = (v_l ->> 'item_id')::uuid AND si.quantity = (v_l ->> 'quantity')::numeric) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: selection_item_or_quantity' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices x ON x.tenant_id = il.tenant_id AND x.id = il.invoice_id
                  WHERE il.tenant_id = i.tenant_id AND il.selection_item_id = (v_sel ->> (v_n - 1))::uuid AND x.state = 'issued') THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: selection_already_invoiced' USING ERRCODE = '55000';
      END IF;
      -- P03: the same answers as for a line that names the dispensing itself (a page opened before a mark, a cancel or another bill)
      SELECT * INTO dq FROM public.dispensings x WHERE x.tenant_id = i.tenant_id AND x.selection_item_id = (v_sel ->> (v_n - 1))::uuid AND x.queued_at >= public.product_gate_from();
      IF dq.state = 'cancelled' THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_cancelled' USING ERRCODE = '55000';
      ELSIF EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = dq.tenant_id AND n.dispensing_id = dq.id AND n.ended_at IS NULL) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_declined' USING ERRCODE = '55000';
      ELSIF dq.id IS NOT NULL AND public.product_units_open(dq) < ceil(dq.quantity) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_already_invoiced' USING ERRCODE = '55000';
      END IF;
    END LOOP;
  END IF;
  -- T-105 G-Q4 S1 <<
  -- P03: a line may name one waiting (or, after a safety release, handed) dispensing of the visit: its item, all of its whole units, still unbilled and not declined.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(v_dsp, '[]'::jsonb)) z WHERE z IS NOT NULL) THEN
    IF i.visit_id IS NULL OR i.counter OR v_addition OR v_subst OR v_package THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: selection_link' USING ERRCODE = '22023';
    END IF;
    IF (SELECT count(z) <> count(DISTINCT z) FROM jsonb_array_elements_text(v_dsp) z) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: selection_link_repeated' USING ERRCODE = '22023';
    END IF;
    FOR v_l, v_ord IN SELECT x, o FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o) WHERE (v_dsp ->> (o - 1)::integer) IS NOT NULL ORDER BY o LOOP
      SELECT * INTO dq FROM public.dispensings x WHERE x.tenant_id = i.tenant_id AND x.id = (v_dsp ->> (v_ord - 1))::uuid AND x.visit_id = i.visit_id;
      IF dq.id IS NULL OR dq.queued_at < public.product_gate_from() THEN
        RAISE EXCEPTION 'ERR_NOT_FOUND: product not found' USING ERRCODE = 'P0002';
      END IF;
      IF dq.state = 'cancelled' OR public.dispensing_covered(dq.tenant_id, dq.id) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_cancelled' USING ERRCODE = '55000';
      END IF;
      IF EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = dq.tenant_id AND n.dispensing_id = dq.id AND n.ended_at IS NULL) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_declined' USING ERRCODE = '55000';
      END IF;
      IF coalesce(v_sel, '[]'::jsonb) ? dq.selection_item_id::text THEN -- another line of this bill already bills it by its choice
        RAISE EXCEPTION 'ERR_INVALID_INPUT: selection_link_repeated' USING ERRCODE = '22023';
      END IF;
      IF public.product_units_open(dq) < ceil(dq.quantity) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_already_invoiced' USING ERRCODE = '55000';
      END IF;
      IF (v_l ->> 'quantity')::integer <> ceil(dq.quantity) OR NOT EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = dq.tenant_id AND si.id = dq.stock_item_id
                                                                             AND si.catalog_item_id = (v_l ->> 'item_id')::uuid) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: product_item_or_quantity' USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END IF;
  -- P03: a product line that names nothing pays at most what still waits of that item; an item nothing waits for is new, and opens its own dispensing below (on
  -- the first bill once the choice is confirmed). Only a first bill for products queued before the start keeps the old rule.
  IF i.visit_id IS NOT NULL AND NOT v_addition AND NOT v_subst THEN
    FOR x_item IN SELECT y.item, y.n, w.n AS waiting, w.gated
                    FROM (SELECT (x ->> 'item_id')::uuid AS item, sum((x ->> 'quantity')::integer) AS n
                            FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY z(x, o)
                           WHERE (v_sel ->> (o - 1)::integer) IS NULL AND (v_dsp ->> (o - 1)::integer) IS NULL GROUP BY 1) y
                    JOIN public.catalog_items ci ON ci.tenant_id = i.tenant_id AND ci.id = y.item AND ci.kind = 'product'
                    CROSS JOIN LATERAL (SELECT coalesce(sum(public.product_units_open(d)), 0) AS n, coalesce(bool_or(d.queued_at >= public.product_gate_from()), false) AS gated
                                          FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id AND si.catalog_item_id = y.item
                                         WHERE d.tenant_id = i.tenant_id AND d.visit_id = i.visit_id AND d.state <> 'cancelled'
                                           AND NOT EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = d.tenant_id AND n.dispensing_id = d.id AND n.ended_at IS NULL)
                                           AND NOT coalesce(v_dsp, '[]'::jsonb) ? d.id::text AND NOT coalesce(v_sel, '[]'::jsonb) ? coalesce(d.selection_item_id::text, '')) w LOOP
      IF x_item.waiting > 0 THEN
        IF (v_later OR x_item.gated) AND x_item.n > x_item.waiting THEN
          RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_waiting' USING ERRCODE = '55000';
        END IF;
      ELSIF v_later OR EXISTS (SELECT 1 FROM public.selections s WHERE s.tenant_id = i.tenant_id AND s.visit_id = i.visit_id) THEN
        IF public.pharmacy_special(i.tenant_id, x_item.item) THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
        ELSIF NOT EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = i.tenant_id AND si.catalog_item_id = x_item.item AND si.active) THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: product_without_stock_item' USING ERRCODE = '22023';
        END IF;
        v_added := v_added || x_item.item;
      END IF;
    END LOOP;
  END IF;
  -- 0215 (PR-20, B-15): what a reserved session of this visit pays is not billed. An addition by its plan item; an ordinary line by its service: never more units than
  -- the patient chose and no session covers. Without a confirmed choice, a service with a free reserved session is not billed at all: which item it pays is open.
  IF v_addition AND EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x JOIN public.visit_session_cover(i.tenant_id, i.visit_id) c ON c.plan_item_id = (x ->> 'plan_item_id')::uuid)
     OR i.visit_id IS NOT NULL AND NOT v_addition AND NOT v_subst AND NOT v_package AND EXISTS (
       SELECT 1 FROM (SELECT (x ->> 'item_id')::uuid AS item, sum((x ->> 'quantity')::integer) AS billed FROM jsonb_array_elements(p -> 'lines') x GROUP BY 1) y
         CROSS JOIN LATERAL (SELECT count(*) AS n FROM public.visit_session_cover(i.tenant_id, i.visit_id) c WHERE c.service_item_id = y.item AND c.selection_item_id IS NOT NULL) c
         CROSS JOIN LATERAL (SELECT coalesce(sum(ceil(si.quantity)), 0) AS n FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
                              WHERE si.tenant_id = i.tenant_id AND si.visit_id = i.visit_id AND si.kind = 'service' AND cv.item_id = y.item) q
        WHERE c.n > 0 AND y.billed > q.n - c.n
           OR NOT EXISTS (SELECT 1 FROM public.selections s WHERE s.tenant_id = i.tenant_id AND s.visit_id = i.visit_id)
              AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = i.tenant_id AND s.reserved_visit_id = i.visit_id AND s.service_item_id = y.item
                             AND s.state = 'reserved' AND s.reserved_execution_id IS NULL)) THEN
    -- P06: a treatment marked as linked care is not billed either; the session is named first
    IF EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = i.tenant_id AND f.visit_id = i.visit_id AND f.withdrawn_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = i.tenant_id AND s.reserved_visit_id = i.visit_id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: free_care' USING ERRCODE = '55000';
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: session_reserved' USING ERRCODE = '55000';
  END IF;
  -- T-079 (r1 P1-1): while the fee rule is active (SET-6 set) the consultation item has one path, the consultation definers.
  IF public.consultation_fee_amount(v_at) IS NOT NULL
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE public.consultation_item_is(i.tenant_id, (x ->> 'item_id')::uuid)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: consultation_item' USING ERRCODE = '22023';
  END IF;
  IF i.counter AND EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x
                             LEFT JOIN public.catalog_items ci ON ci.tenant_id = i.tenant_id AND ci.id = (x ->> 'item_id')::uuid
                            WHERE ci.kind IS DISTINCT FROM 'product') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: counter_products_only' USING ERRCODE = '22023';
  END IF;
  -- T-081 (PR-77, BILL-36): a line may carry a promo code (never with a manual discount, a substitution or the consultation fee,
  -- which never reaches here). Resolution refuses not_found, inactive, outside_period, branch, item (r1 P1-4 A).
  v_patient := CASE WHEN i.patient_id IS NOT NULL THEN public.patient_canonical(i.tenant_id, i.patient_id) END;
  FOR v_l, v_ord IN SELECT x, o FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o) ORDER BY o LOOP
    pv := NULL;
    IF v_l ? 'promo_code' THEN
      pv := public.promo_resolve(i.tenant_id, v_l ->> 'promo_code', (v_l ->> 'item_id')::uuid, i.branch_id, v_patient, v_at);
    END IF;
    v_w := NULLIF(v_why -> (v_ord - 1), 'null'::jsonb);
    IF coalesce((v_l ->> 'discount')::bigint, 0) = 0 THEN
      v_w := NULL; -- a reason without a discount says nothing
    ELSIF v_w IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: discount_reason' USING ERRCODE = '22023';
    ELSIF v_w ->> 'reason' = 'lain' AND v_w ->> 'note' IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: discount_note' USING ERRCODE = '22023';
    ELSIF v_w ->> 'reason' = 'touch_up' AND v_w ->> 'original' IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: discount_original' USING ERRCODE = '22023';
    ELSIF v_w ->> 'original' IS NOT NULL AND (v_patient IS NULL OR NOT public.touch_up_original(i.tenant_id, (v_w ->> 'original')::uuid, v_patient)) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: original line not found' USING ERRCODE = 'P0002';
    END IF;
    PERFORM pg_catalog.set_config('app.listed_price', coalesce(v_lst -> (v_ord - 1) ->> 'price', ''), true);
    v_line := public.invoice_line_snapshot(i, (v_l ->> 'item_id')::uuid, (v_l ->> 'quantity')::integer, coalesce((v_l ->> 'discount')::bigint, 0), v_at,
                                       (v_l ->> 'plan_item_id')::uuid, (v_l ->> 'substitution_id')::uuid, a.role, pv,
                                       CASE WHEN v_w IS NOT NULL THEN public.discount_reason_text(i.tenant_id, v_w ->> 'reason', v_w ->> 'note', (v_w ->> 'original')::uuid, (v_w ->> 'fee')::boolean) END);
    IF public.app_listed_price() IS NOT NULL THEN
      INSERT INTO public.line_listed_prices (tenant_id, branch_id, invoice_line_id, listed_price, system_price, note, created_by, created_as)
      VALUES (i.tenant_id, i.branch_id, v_line, public.app_listed_price(), public.visit_item_price(i.tenant_id, i.visit_id, (v_l ->> 'item_id')::uuid, public.catalog_branch_price((v_l ->> 'item_id')::uuid, i.branch_id, v_at)),
              v_lst -> (v_ord - 1) ->> 'note', a.staff_id, a.role);
      PERFORM public.audit_append('money_correction', 'invoice_line', v_line, 'success', 'listed_price_charged');
      PERFORM pg_catalog.set_config('app.listed_price', '', true);
    END IF;
    IF v_w IS NOT NULL THEN
      INSERT INTO public.line_discount_reasons (tenant_id, branch_id, invoice_line_id, reason, note, original_line_id, waives_fee, created_by, created_as)
      VALUES (i.tenant_id, i.branch_id, v_line, v_w ->> 'reason', v_w ->> 'note', (v_w ->> 'original')::uuid, (v_w ->> 'fee')::boolean, a.staff_id, a.role);
      IF v_w ->> 'reason' NOT IN ('touch_up','hadiah','staf') AND EXISTS (SELECT 1 FROM public.invoice_lines x LEFT JOIN public.approvals ap ON ap.tenant_id = x.tenant_id AND ap.id = x.discount_approval_id
                  WHERE x.tenant_id = i.tenant_id AND x.id = v_line AND greatest(x.discount, coalesce(ap.amount_rupiah, 0)) >= x.unit_price * x.quantity) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: discount_reason_full' USING ERRCODE = '22023'; -- free work has three reasons only
      END IF;
    END IF;
  -- T-105 G-Q4 S1 >>
    -- P03: by the line's own ordinal, for both links
    IF coalesce(v_sel ->> (v_ord - 1), v_dsp ->> (v_ord - 1)) IS NOT NULL THEN
      PERFORM pg_catalog.set_config('app.selection_link', v_line::text, true);
      UPDATE public.invoice_lines SET selection_item_id = (v_sel ->> (v_ord - 1))::uuid, dispensing_id = (v_dsp ->> (v_ord - 1))::uuid WHERE tenant_id = i.tenant_id AND id = v_line;
      PERFORM pg_catalog.set_config('app.selection_link', '', true);
    END IF;
  -- T-105 G-Q4 S1 <<
    -- P03 (rulebook 26): a medicine is never a gift. Free for a complaint goes through dispensing_release; a price of Rp0 is a price nobody filled in.
    IF EXISTS (SELECT 1 FROM public.invoice_lines x LEFT JOIN public.approvals ap ON ap.tenant_id = x.tenant_id AND ap.id = x.discount_approval_id
                WHERE x.tenant_id = i.tenant_id AND x.id = v_line AND greatest(x.discount, coalesce(ap.amount_rupiah, 0)) >= x.unit_price * x.quantity
                  AND (public.item_is_medicine(x.tenant_id, x.item_id)
                       OR EXISTS (SELECT 1 FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id AND si.catalog_item_id = x.item_id
                                   WHERE d.tenant_id = i.tenant_id AND d.visit_id = i.visit_id AND d.prescription_item_id IS NOT NULL AND d.queued_at >= public.product_gate_from()))) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: medicine_free' USING ERRCODE = '22023';
    END IF;
    IF pv.id IS NOT NULL THEN
      v_pl := v_pl || v_line; v_pv := v_pv || pv.id; v_pp := v_pp || pv.promo_id;
    END IF;
  END LOOP;
  -- The atomic quota (Done-when), one line at a time in (promo_id, line) order (no deadlock between invoices with several codes):
  -- take a use (the only exhausted check on the write path), insert the line's usage, then under the code row count the
  -- canonical patient's live uses including this one (r1 P1-4 B, r2 P3).
  FOR v_lid, v_vid, v_pid, v_dsc IN SELECT x.line_id, x.version_id, x.promo_id, pl.discount FROM unnest(v_pl, v_pv, v_pp) x(line_id, version_id, promo_id)
              JOIN public.invoice_lines pl ON pl.tenant_id = i.tenant_id AND pl.id = x.line_id ORDER BY x.promo_id, x.line_id LOOP
    PERFORM public.promo_take(i.tenant_id, v_pid);
    INSERT INTO public.promo_usages (tenant_id, branch_id, promo_id, version_id, invoice_id, invoice_line_id, patient_id, discount)
    VALUES (i.tenant_id, i.branch_id, v_pid, v_vid, i.id, v_lid, v_patient, v_dsc);
    IF EXISTS (SELECT 1 FROM public.promo_code_versions pcv WHERE pcv.tenant_id = i.tenant_id AND pcv.id = v_vid AND pcv.per_patient_limit IS NOT NULL
                 AND ((SELECT count(*) FROM public.promo_usages pu WHERE pu.tenant_id = i.tenant_id AND pu.promo_id = v_pid
                        AND pu.state IN ('reserved','consumed') AND public.patient_canonical(pu.tenant_id, pu.patient_id) = v_patient) > pcv.per_patient_limit)) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_patient_limit' USING ERRCODE = '55000';
    END IF;
  END LOOP;
  v_pkp := public.tax_pkp_at(i.tenant_id, v_at, i.branch_id);
  v_number := public.kasir_next_number(i.tenant_id, i.branch_id, 'INV');
  UPDATE public.invoices SET state = 'issued', issued_at = v_at, issued_by = a.staff_id, issued_as = a.role, is_pkp_at_issue = v_pkp, number = v_number
   WHERE tenant_id = i.tenant_id AND id = i.id;
  IF i.counter THEN
    FOR l IN SELECT x.* FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id ORDER BY x.created_at, x.id LOOP
      IF public.pharmacy_special(i.tenant_id, l.item_id) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
      END IF;
      SELECT si.id INTO v_stock FROM public.stock_items si WHERE si.tenant_id = i.tenant_id AND si.catalog_item_id = l.item_id AND si.active;
      IF v_stock IS NULL THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: product_without_stock_item' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.dispensings (tenant_id, branch_id, visit_id, patient_id, invoice_line_id, stock_item_id, quantity)
      VALUES (i.tenant_id, i.branch_id, NULL, i.patient_id, l.id, v_stock, l.quantity);
    END LOOP;
  END IF;
  -- P03: a product the visit had not asked for before: its own dispensing, handed over when this bill is paid (as Jual Cepat).
  IF cardinality(v_added) > 0 THEN
    INSERT INTO public.dispensings (tenant_id, branch_id, visit_id, patient_id, invoice_line_id, stock_item_id, quantity)
    SELECT i.tenant_id, i.branch_id, NULL, i.patient_id, x.id, si.id, x.quantity
      FROM public.invoice_lines x JOIN public.stock_items si ON si.tenant_id = x.tenant_id AND si.catalog_item_id = x.item_id AND si.active
     WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND x.item_id = ANY (v_added) AND x.selection_item_id IS NULL AND x.dispensing_id IS NULL
       AND NOT public.pharmacy_special(x.tenant_id, x.item_id) ORDER BY x.created_at, x.id;
  END IF;
  -- T-080: a package line whose discount waits for approval opens its package at the decision (discount_sync); the issue-time
  -- checks still run now so a decision cannot fail on them.
  IF v_package AND EXISTS (SELECT 1 FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND public.discount_pending(x.tenant_id, x.id)) THEN
    PERFORM public.package_check_open(i, v_at);
  ELSIF v_package THEN
    PERFORM public.package_open(i, a.staff_id, a.role, v_at);
  END IF;
  -- T-077 (scenario 6e): an ordinary visit invoice receives the held DP of the visit's appointment on its booked item's line.
  IF i.visit_id IS NOT NULL AND NOT v_addition AND NOT v_subst THEN
    SELECT dd.* INTO dep FROM public.booking_deposits dd JOIN public.visits vv ON vv.tenant_id = dd.tenant_id AND vv.appointment_id = dd.appointment_id
     WHERE dd.tenant_id = i.tenant_id AND vv.id = i.visit_id AND dd.state = 'held' FOR UPDATE OF dd;
    IF dep.id IS NOT NULL THEN
      SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = i.tenant_id AND x.id = i.id;
      IF public.deposit_apply_do(i, dep, a.staff_id, a.role) IS NULL THEN -- P07 (rulebook 1): less left on the booked line than the DP
        v_dp_moved := public.deposit_to_bill(i, dep, a.staff_id, a.role);
      END IF;
    END IF;
  END IF;
  -- HYG-023 A-12 >>
  PERFORM public.vat_line_deliver(dl.tenant_id, dl.id, dt.qty, dl.quantity, dx.finished_at, dx.id)
     FROM public.invoice_lines dl JOIN public.plan_items dt ON dt.tenant_id = dl.tenant_id AND dt.id = dl.plan_item_id
     CROSS JOIN LATERAL (SELECT e2.id, e2.finished_at FROM public.treatment_executions e2
                          WHERE e2.tenant_id = dl.tenant_id AND e2.visit_id = i.visit_id AND e2.plan_item_id = dl.plan_item_id AND e2.state = 'finished'
                            AND e2.counted AND NOT public.package_execution_covered(e2.tenant_id, e2.id)
                          ORDER BY e2.finished_at, e2.id LIMIT 1) dx
    WHERE v_addition AND dl.tenant_id = i.tenant_id AND dl.invoice_id = i.id;
  -- HYG-023 A-12 <<
  -- T-105 r8 G-VAT-S1 >>
  -- a linked line whose selection product was already handed over (hand-over → invoice): VAT recognised at the hand-over (r8 G-VAT-S1)
  PERFORM public.vat_line_deliver(dl.tenant_id, dl.id, ceil(dd.quantity)::bigint, dl.quantity, dd.handed_at, dd.id)
     FROM public.invoice_lines dl JOIN public.dispensings dd ON dd.tenant_id = dl.tenant_id AND dd.state = 'handed'
      AND (dd.id = dl.dispensing_id OR dd.selection_item_id = dl.selection_item_id AND dd.quantity = trunc(dd.quantity))
    WHERE dl.tenant_id = i.tenant_id AND dl.invoice_id = i.id;
  -- T-105 r8 G-VAT-S1 <<
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (i.branch_id, 'InvoiceIssued', 'invoice', i.id, jsonb_build_object('invoice_id', i.id, 'branch_id', i.branch_id));
  PERFORM public.audit_append('settings_change', 'invoice', i.id, 'success', 'invoice_issued');
  RETURN jsonb_build_object('deposit_moved', v_dp_moved, 'invoice_id', i.id, 'issued_at', v_at, 'is_pkp_at_issue', v_pkp, 'number', v_number,
    'total', (SELECT sum(x.line_total) FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id),
    'discount_pending', (SELECT count(*) FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND public.discount_pending(x.tenant_id, x.id)),
    'promo_lines', (SELECT count(*) FROM public.promo_usages pu WHERE pu.tenant_id = i.tenant_id AND pu.invoice_id = i.id));
END
$function$;--> statement-breakpoint
-- A product the patient does not take no longer uses up the paid line of the same product she does take. Newest body before this: 0232.
CREATE OR REPLACE FUNCTION public.product_units_open(d dispensings)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  v_need integer := ceil(d.quantity);
  v_line uuid;
  v_group uuid[];
  l public.invoice_lines;
  v_handed numeric;
  v_before numeric;
  v_no uuid[]; -- the dispensings of this visit the patient does not take
BEGIN
  IF d.visit_id IS NULL OR d.state = 'cancelled' OR public.dispensing_covered(d.tenant_id, d.id) OR public.dispensing_exact_line(d) IS NOT NULL THEN
    RETURN 0;
  END IF;
  SELECT y.id INTO v_line FROM public.invoice_lines y JOIN public.invoices i ON i.tenant_id = y.tenant_id AND i.id = y.invoice_id
   WHERE i.tenant_id = d.tenant_id AND i.visit_id = d.visit_id AND i.state = 'issued' AND NOT i.consultation AND y.dispensing_id IS NULL AND y.selection_item_id IS NULL
     AND public.dispensing_billed_by(d, y) ORDER BY y.created_at, y.id LIMIT 1;
  IF v_line IS NULL THEN
    RETURN v_need;
  END IF;
  SELECT * INTO l FROM public.invoice_lines y WHERE y.tenant_id = d.tenant_id AND y.id = v_line;
  v_group := public.line_group(d.tenant_id, v_line);
  v_no := ARRAY(SELECT n.dispensing_id FROM public.product_declines n WHERE n.tenant_id = d.tenant_id AND n.visit_id = d.visit_id AND n.ended_at IS NULL);
  SELECT coalesce(sum(ceil(x.quantity)) FILTER (WHERE x.state = 'handed'), 0),
         coalesce(sum(ceil(x.quantity)) FILTER (WHERE x.id <> d.id AND (x.state = 'handed' AND (d.state <> 'handed' OR (x.handed_at, x.id) < (d.handed_at, d.id))
                                                                        OR x.state <> 'handed' AND d.state <> 'handed' AND (x.id = ANY (v_no), x.queued_at, x.id) < (d.id = ANY (v_no), d.queued_at, d.id))), 0)
    INTO v_handed, v_before
    FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.visit_id = d.visit_id AND x.state <> 'cancelled' AND public.dispensing_billed_by(x, l);
  RETURN greatest(0, least(v_need, v_need - (public.line_units_left(d.tenant_id, v_group, v_handed, 'infinity', false) + v_handed - v_before)));
END
$function$;--> statement-breakpoint
-- What waits for its money is counted before a second refund is called undelivered; a key of a payout is a conflict. Newest body before this: 0252.
CREATE OR REPLACE FUNCTION public.refund_request(p_key text, p_line uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record := public.kasir_actor();
  l public.invoice_lines;
  i public.invoices;
  r public.refunds;
  v_dest text;
  v_amount bigint;
  v_room bigint;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
  v_delivered boolean;
  v_qty integer;
  v_handed numeric;
  s record;
  v_fee public.consultation_fees;
  c public.refunds;
  v_cause text;
  v_kind text;
  v_complaint uuid;
  v_agreed boolean;
  v_units numeric;
  v_ask boolean;
  g record;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'amount' - 'destination' - 'reason' - 'returned_quantity' - 'cause' - 'complaint_id' - 'patient_agreed' - 'goods_left' - 'account' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,12}$'
     OR coalesce(p ->> 'destination', 'balance') NOT IN ('balance','cash') OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500
     OR p ? 'returned_quantity' AND (jsonb_typeof(p -> 'returned_quantity') IS DISTINCT FROM 'number' OR (p ->> 'returned_quantity') !~ '^[1-9]\d{0,4}$')
     OR coalesce(p ->> 'cause', 'patient') NOT IN ('clinic','doctor','patient') OR p ? 'complaint_id' AND coalesce(p ->> 'complaint_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
     OR p ? 'patient_agreed' AND jsonb_typeof(p -> 'patient_agreed') <> 'boolean' OR p ? 'goods_left' AND (jsonb_typeof(p -> 'goods_left') <> 'boolean' OR NOT p ? 'returned_quantity') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund' USING ERRCODE = '22023';
  END IF;
  v_dest := coalesce(p ->> 'destination', 'balance');
  v_amount := (p ->> 'amount')::bigint;
  v_qty := (p ->> 'returned_quantity')::integer;
  v_cause := coalesce(p ->> 'cause', 'patient'); -- P05 (rulebook 24): not said, then it is the patient's own choice, the strictest reading
  v_agreed := (p ->> 'patient_agreed')::boolean;
  -- Replay: the same key returns its refund.
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF r.id IS NOT NULL THEN
    IF r.invoice_line_id IS DISTINCT FROM p_line OR r.amount <> v_amount OR r.destination <> v_dest OR coalesce(r.cause, v_cause) <> v_cause THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a refund with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('refund_id', r.id, 'state', r.state, 'approval_id', r.approval_id,
                              'fee_deducted', coalesce((SELECT f.deducted FROM public.consultation_fees f WHERE f.tenant_id = r.tenant_id AND f.recharge_refund_id = r.id), 0));
  END IF;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.id = p_line;
  SELECT x.* INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = l.invoice_id;
  IF l.id IS NULL OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: line not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT x.* INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = l.invoice_id FOR UPDATE;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.id = p_line FOR UPDATE;
  IF i.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice %', i.state USING ERRCODE = '55000';
  END IF;
  IF i.patient_id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice_without_patient' USING ERRCODE = '55000';
  END IF;
  IF i.consultation THEN -- T-079 (r1 P1-3): a consultation fee is never refunded
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: consultation_line' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: package_line' USING ERRCODE = '55000';
  END IF;
  -- Before line_unpaid: a converted remainder is never paid on the line, so that check would always answer first.
  IF l.receivable_amount > 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: line_on_receivable' USING ERRCODE = '55000';
  END IF;
  IF l.line_total - l.cancelled_amount - public.kasir_line_paid(l.tenant_id, l.id) > 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: line_unpaid' USING ERRCODE = '55000';
  END IF;
  -- P05 (rulebook 28): what the clinic did not deliver goes to balance only when the patient said yes to that
  IF v_dest = 'balance' AND v_cause <> 'patient' AND v_agreed IS NOT TRUE THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patient_agreed' USING ERRCODE = '22023';
  END IF;
  IF p ? 'complaint_id' THEN -- P05 (rulebook 30 C): a clinical complaint of this patient with a finding
    SELECT t.id INTO v_complaint FROM public.complaint_tasks t WHERE t.tenant_id = a.tenant_id AND t.id = (p ->> 'complaint_id')::uuid AND public.complaint_found(t)
       AND t.patient_id = ANY (public.patient_cluster(i.tenant_id, public.patient_canonical(i.tenant_id, i.patient_id)));
    IF v_complaint IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: complaint not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  -- T-079 (r1 P2-3): a pending cash refund on this line that, with this balance refund, would complete the full refund and
  -- be absorbed whole by the re-charge is failed, releasing its room (else it stays approved and refund_pay refuses it).
  IF v_dest = 'balance' AND v_cause = 'patient' THEN
    FOR c IN SELECT x.* FROM public.refunds x WHERE x.tenant_id = l.tenant_id AND x.invoice_line_id = l.id AND x.destination = 'cash'
               AND coalesce(x.cause, 'patient') = 'patient' -- the fee is never taken from a refund the clinic or doctor caused
               AND x.state IN ('requested','approved') ORDER BY x.id FOR UPDATE LOOP
      v_fee := public.consultation_recharge_due(c.tenant_id, l.id, v_amount + c.amount);
      IF v_fee.id IS NOT NULL AND v_fee.fee_amount >= c.amount THEN
        UPDATE public.refunds SET state = 'failed', failure_code = 'absorbed_by_fee' WHERE tenant_id = c.tenant_id AND id = c.id;
        PERFORM public.audit_append('money_correction', 'refund', c.id, 'success', 'refund_absorbed_by_fee');
      END IF;
    END LOOP;
  END IF;
  v_room := public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id);
  IF v_amount > v_room THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_above_paid' USING ERRCODE = '55000';
  END IF;
  IF v_dest = 'cash' AND (SELECT x.money FROM public.refund_legs(l.tenant_id, i.patient_id, l.id, v_amount, v_cause) x) <= 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paid_from_balance' USING ERRCODE = '55000';
  END IF;
  v_fee := NULL;
  IF v_dest = 'cash' AND v_cause = 'patient' THEN -- T-079 (plan §7.5): a cash refund the re-charge would absorb whole is a refund to balance
    v_fee := public.consultation_recharge_due(l.tenant_id, l.id, v_amount);
    IF v_fee.id IS NOT NULL AND v_fee.fee_amount >= v_amount THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_absorbed_by_fee' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF v_dest = 'cash' AND a.role = 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: an owner refunds to balance; a cash refund is requested by staff' USING ERRCODE = '42501';
  END IF;
  -- 0188: per unit. Goods that come back were delivered; other money comes out of the undelivered units first, and only what they cannot hold is
  -- a refund of something delivered (it reverses revenue).
  -- A refund that still waits already holds the undelivered units it was asked for.
  v_delivered := v_qty IS NOT NULL OR v_amount > (SELECT x.gross_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x)
                   - (SELECT coalesce(sum(y.amount), 0) FROM public.refunds y WHERE y.tenant_id = l.tenant_id AND y.invoice_line_id = ANY (public.line_group(l.tenant_id, l.id))
                         AND y.state IN ('requested','approved') AND NOT y.delivered)
                 OR public.difference_delivered(l.tenant_id, l.id); -- 0211: the difference of a performed package session
  IF v_qty IS NOT NULL THEN
    -- not more than was handed over and not returned yet, nor than this line sold (unlinked lines of one product share their hand-overs)
    v_handed := least((SELECT coalesce(sum(x.quantity), 0) FROM public.dispensings d JOIN public.dispensing_lines x ON x.tenant_id = d.tenant_id AND x.dispensing_id = d.id
                        WHERE d.tenant_id = l.tenant_id AND d.state = 'handed' AND (d.invoice_line_id = l.id OR d.visit_id = i.visit_id) AND public.dispensing_billed_by(d, l))
                      - (SELECT coalesce(sum(y.returned_quantity), 0) FROM public.refunds y WHERE y.tenant_id = l.tenant_id
                          AND y.invoice_line_id = ANY (public.line_group(l.tenant_id, l.id)) AND y.state IN ('requested','approved','paid')),
                      l.quantity - (SELECT coalesce(sum(y.returned_quantity), 0) FROM public.refunds y WHERE y.tenant_id = l.tenant_id AND y.invoice_line_id = l.id
                                     AND y.state IN ('requested','approved','paid')));
    IF v_qty > v_handed THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: returned_quantity' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- P05 (rulebook 30): A = whole units that were not delivered, or goods that came back; B = part of a price, or work already done; C = harm, with its complaint
  v_units := CASE WHEN v_qty IS NOT NULL THEN v_qty ELSE round(v_amount::numeric * l.quantity / l.line_total) END;
  v_kind := CASE WHEN v_complaint IS NOT NULL THEN 'harm'
                 WHEN v_qty IS NOT NULL THEN CASE WHEN v_amount <= ceil(l.line_total::numeric * v_qty / l.quantity) THEN 'returned' ELSE 'goodwill' END
                 WHEN NOT v_delivered AND (v_amount = v_room OR v_units >= 1 AND v_amount BETWEEN floor(l.line_total::numeric * v_units / l.quantity) AND ceil(l.line_total::numeric * v_units / l.quantity))
                 THEN 'undelivered' ELSE 'goodwill' END;
  v_ask := v_dest = 'cash' OR v_kind = 'harm' AND a.role <> 'owner'
           OR v_kind = 'goodwill' AND NOT coalesce((SELECT public.discount_within_limit(a.role, v.price, v.given + v_amount, clock_timestamp()) FROM public.line_left_value(l.tenant_id, l.id, NULL) v), false);
  IF p ? 'account' AND v_dest <> 'cash' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: account' USING ERRCODE = '22023';
  END IF;
  IF v_ask THEN
    v_approval := public.approval_request('refund_exception', 'refund', v_id, btrim(p ->> 'reason'), i.branch_id, v_amount);
  END IF;
  r := NULL;
  r.id := v_id; r.tenant_id := a.tenant_id; r.branch_id := i.branch_id; r.patient_id := public.patient_canonical(i.tenant_id, i.patient_id);
  r.invoice_id := i.id; r.invoice_line_id := l.id; r.amount := v_amount; r.destination := v_dest; r.state := 'requested'; r.delivered := v_delivered; r.vat_reversed := 0;
  r.returned_quantity := v_qty; r.reason := btrim(p ->> 'reason'); r.approval_id := v_approval; r.requested_by := a.staff_id; r.requested_as := a.role;
  r.requested_at := clock_timestamp(); r.command_key := p_key; r.cause := v_cause; r.kind := v_kind; r.complaint_id := v_complaint; r.patient_agreed := v_agreed;
  r.goods_left := CASE WHEN v_qty IS NOT NULL THEN coalesce((p ->> 'goods_left')::boolean, true) END;
  IF v_ask THEN
    SELECT 0::bigint AS o_vat, NULL::uuid AS o_credit, NULL::uuid AS o_cash, 0::bigint AS o_deducted INTO s;
  ELSE
    SELECT * INTO s FROM public.refund_settle(r, a.staff_id, a.role, NULL);
    r.state := 'paid'; r.vat_reversed := s.o_vat; r.balance_entry_id := s.o_credit; r.paid_by := a.staff_id; r.paid_as := a.role; r.paid_at := clock_timestamp();
  END IF;
  INSERT INTO public.refunds SELECT (r).*;
  PERFORM public.refund_account_record(a.tenant_id, i.branch_id, v_id, p -> 'account', a.staff_id, a.role);
  PERFORM public.audit_append('money_correction', 'refund', v_id, 'success', CASE WHEN NOT v_ask THEN 'refund_to_balance' WHEN v_dest = 'cash' THEN 'refund_cash_requested' ELSE 'refund_requested' END);
  RETURN jsonb_build_object('refund_id', v_id, 'state', r.state, 'approval_id', v_approval, 'kind', v_kind, 'fee_deducted', coalesce(s.o_deducted, 0));
END
$function$;--> statement-breakpoint
-- A treatment done while the refund waited: the refund reverses revenue, as refund_pay already did. Newest body before this: 0249.
CREATE OR REPLACE FUNCTION public.refund_exception_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  r public.refunds;
  s record;
  l public.invoice_lines;
BEGIN
  IF NEW.type <> 'refund_exception' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = NEW.tenant_id AND x.approval_id = NEW.id FOR UPDATE;
  IF NEW.state IN ('approved','rejected') AND NEW.decided_as = 'manager'
     AND NOT (CASE WHEN r.id IS NULL THEN public.refund_manager_may_decide(clock_timestamp()) ELSE public.refund_manager_may(r, clock_timestamp()) END) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner may decide this refund' USING ERRCODE = '42501';
  END IF;
  IF r.id IS NULL OR r.state <> 'requested' THEN
    RETURN NULL;
  END IF;
  IF NEW.state = 'approved' AND r.destination = 'balance' THEN -- P05: a goodwill or harm refund to balance needs no second step
    SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_line_id FOR UPDATE;
    r.delivered := r.delivered OR r.amount > (SELECT x.gross_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x) OR public.difference_delivered(l.tenant_id, l.id);
    SELECT * INTO s FROM public.refund_settle(r, NEW.decided_by, NEW.decided_as, NULL);
    UPDATE public.refunds SET state = 'paid', delivered = r.delivered, vat_reversed = s.o_vat, balance_entry_id = s.o_credit, paid_by = NEW.decided_by, paid_as = NEW.decided_as, paid_at = clock_timestamp()
     WHERE tenant_id = r.tenant_id AND id = r.id;
    PERFORM public.audit_append('money_correction', 'refund', r.id, 'success', 'refund_to_balance');
  ELSIF NEW.state = 'approved' THEN
    UPDATE public.refunds SET state = 'approved' WHERE tenant_id = r.tenant_id AND id = r.id;
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (r.tenant_id, r.branch_id, 'RefundApproved', 'refund', r.id, NEW.decided_by, NEW.decided_as, jsonb_build_object('refund_id', r.id, 'approval_id', NEW.id));
  ELSE
    UPDATE public.refunds SET state = 'failed', failure_code = NEW.state WHERE tenant_id = r.tenant_id AND id = r.id;
  END IF;
  RETURN NULL;
END
$function$;--> statement-breakpoint
-- Change put into a drawer before its shift is opened by hand is expected in it, whatever amount is typed. Newest body before this: 0282.
CREATE OR REPLACE FUNCTION public.cash_shift_base(p_tenant uuid, p_shift uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT CASE WHEN h.id IS NULL AND NOT s.auto_opened THEN greatest(s.opening_float,
                public.cash_drawer_fills(s.tenant_id, s.branch_id, s.cashier_id, public.cash_drawer_since(s.tenant_id, s.branch_id, s.cashier_id, s.opened_at), s.opened_at))
              ELSE coalesce(h.float_left, 0) + public.cash_drawer_fills(s.tenant_id, s.branch_id, s.cashier_id, public.cash_drawer_since(s.tenant_id, s.branch_id, s.cashier_id, s.opened_at), s.opened_at) END
    FROM public.cash_shifts s LEFT JOIN public.cash_shift_handovers h ON h.tenant_id = s.tenant_id AND (h.id = s.float_from OR h.into_shift_id = s.id)
   WHERE s.tenant_id = p_tenant AND s.id = p_shift
$function$;--> statement-breakpoint
-- The second count cannot be sent empty; a difference above the limit that still waits asks for the second person too; money that no count of the next shift holds is not left behind. Newest body before this: 0282.
CREATE OR REPLACE FUNCTION public.cash_shift_hand_over(p_key text, p_shift uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record := public.kasir_actor();
  s public.cash_shifts;
  c public.cash_shift_counts;
  h public.cash_shift_handovers;
  v_bank bigint; v_petty bigint; v_to uuid; v_note text; v_id uuid; v_day date; v_into uuid; x_next public.cash_shifts;
BEGIN
  IF a.role = 'finance' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the cashier, a manager of the branch or the owner divides the cash' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift FOR UPDATE;
  IF s.id IS NULL OR NOT public.cash_shift_readable(s.tenant_id, s.branch_id, s.cashier_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'to_bank' - 'to_petty' - 'received_by' - 'note' - 'counted_again' <> '{}'::jsonb OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,120}$'
     OR coalesce(p ->> 'to_bank', '') !~ '^[0-9]{1,12}$' OR coalesce(p ->> 'to_petty', '') !~ '^[0-9]{1,12}$' OR p ? 'counted_again' AND coalesce(p ->> 'counted_again', '') !~ '^[0-9]{1,12}$'
     OR p ? 'received_by' AND (p ->> 'received_by') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: amounts' USING ERRCODE = '22023';
  END IF;
  v_bank := (p ->> 'to_bank')::bigint; v_petty := (p ->> 'to_petty')::bigint; v_to := (p ->> 'received_by')::uuid; v_note := NULLIF(btrim(coalesce(p ->> 'note', '')), '');
  SELECT * INTO h FROM public.cash_shift_handovers x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF h.id IS NOT NULL THEN
    IF (h.shift_id, h.to_bank, h.to_petty, h.received_by, h.note) IS DISTINCT FROM (s.id, v_bank, v_petty, v_to, v_note) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a hand-over with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN h.id;
  END IF;
  IF EXISTS (SELECT 1 FROM public.cash_shift_handovers x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: handed_over' USING ERRCODE = '55000';
  END IF;
  IF s.state NOT IN ('closed','pending_approval') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_counted' USING ERRCODE = '55000';
  END IF;
  -- 0282: the cash of before the start date is in the opening entry of the books; no start date: nothing is divided
  IF (public.tax_local_date(s.tenant_id, s.closed_at, s.branch_id) >= public.ledger_rule_since('cash_drawer')) IS NOT TRUE THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: before_start' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO c FROM public.cash_shift_counts x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id ORDER BY x.seq DESC LIMIT 1;
  -- a difference above the limit is counted by a second person before the cash is divided (rulebook 38)
  IF greatest(abs(c.counted_cash - c.expected_cash), coalesce((SELECT ap.amount_rupiah FROM public.approvals ap WHERE ap.tenant_id = c.tenant_id AND ap.id = c.approval_id), 0)) > c.threshold THEN
    IF c.counted_by = a.staff_id THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: second_person' USING ERRCODE = '42501';
    ELSIF NOT p ? 'counted_again' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: counted_again' USING ERRCODE = '22023';
    ELSIF (p ->> 'counted_again')::bigint <> c.counted_cash THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: second_count_differs' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF v_bank + v_petty > c.counted_cash THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: above_count' USING ERRCODE = '22023';
  END IF;
  IF v_bank + v_petty > 0 AND v_to IS NULL OR v_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.cash_receivers(s.tenant_id, s.branch_id) r WHERE r.id = v_to) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: received_by' USING ERRCODE = '22023';
  END IF;
  IF length(v_note) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  -- that cashier's next shift began before the money was divided: what stays belongs to it while it is not settled; once it is counted, only what its float
  -- did not hold can still have left
  SELECT * INTO x_next FROM public.cash_shifts x WHERE x.tenant_id = s.tenant_id AND x.branch_id = s.branch_id AND x.cashier_id = s.cashier_id AND x.id <> s.id AND x.opened_at >= s.closed_at
   ORDER BY x.opened_at, x.id LIMIT 1;
  IF x_next.id IS NOT NULL AND x_next.float_from IS NULL THEN
    IF x_next.state IN ('open','recount') AND NOT EXISTS (SELECT 1 FROM public.cash_shift_handovers y WHERE y.tenant_id = s.tenant_id AND y.into_shift_id = x_next.id) THEN
      v_into := x_next.id;
    ELSIF v_bank + v_petty > greatest(c.counted_cash - x_next.opening_float, 0) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: next_counted' USING ERRCODE = '22023';
    ELSIF c.counted_cash - v_bank - v_petty > x_next.opening_float
          + greatest(0, (SELECT y.counted_cash - y.expected_cash FROM public.cash_shift_counts y WHERE y.tenant_id = s.tenant_id AND y.shift_id = x_next.id ORDER BY y.seq DESC LIMIT 1)) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: next_without' USING ERRCODE = '22023'; -- neither its float nor its surplus holds what is said to have stayed
    END IF;
  END IF;
  INSERT INTO public.cash_shift_handovers (tenant_id, branch_id, shift_id, count_id, counted, float_left, to_bank, to_petty, received_by, into_shift_id, note, command_key, handed_by, handed_as)
  VALUES (s.tenant_id, s.branch_id, s.id, c.id, c.counted_cash, c.counted_cash - v_bank - v_petty, v_bank, v_petty, v_to, v_into, v_note, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  v_day := public.safety_today(s.tenant_id, s.branch_id);
  IF v_bank > 0 THEN
    PERFORM public.cash_move_add(s.tenant_id, s.branch_id, 'drawer', 'transit', v_bank, v_day, s.id, NULL, '{}'::jsonb, NULL, p_key || ':bank', a.staff_id, a.role);
  END IF;
  IF v_petty > 0 THEN
    PERFORM public.cash_move_add(s.tenant_id, s.branch_id, 'drawer', 'petty_cash', v_petty, v_day, s.id, NULL, '{}'::jsonb, NULL, p_key || ':petty', a.staff_id, a.role);
  END IF;
  PERFORM public.audit_append('money_correction', 'cash_shift', s.id, 'success', 'cash_shift_handed_over');
  RETURN v_id;
END
$function$;--> statement-breakpoint
-- The page asks for the second person whenever the hand-over will. Newest body before this: 0282.
CREATE OR REPLACE FUNCTION public.cash_shift_cash(p_shift uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record := public.kasir_reader(NULL);
  s public.cash_shifts;
  c public.cash_shift_counts;
  f public.cash_shift_handovers;
  v_added bigint;
  v_since timestamptz;
  v_can boolean;
BEGIN
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) AND (a.role <> 'fo_cashier' OR x.cashier_id = a.staff_id);
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO c FROM public.cash_shift_counts x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id ORDER BY x.seq DESC LIMIT 1;
  SELECT * INTO f FROM public.cash_shift_handovers x WHERE x.tenant_id = s.tenant_id AND x.id = s.float_from;
  v_since := public.cash_drawer_since(s.tenant_id, s.branch_id, s.cashier_id, s.opened_at);
  v_added := CASE WHEN f.id IS NOT NULL THEN public.cash_drawer_fills(s.tenant_id, s.branch_id, s.cashier_id, v_since, s.opened_at) ELSE 0 END;
  v_can := s.state IN ('closed','pending_approval') AND (public.tax_local_date(s.tenant_id, s.closed_at, s.branch_id) >= public.ledger_rule_since('cash_drawer')) IS TRUE AND (s.cashier_id = a.staff_id AND a.role <> 'finance' OR a.role IN ('manager','owner'))
           AND NOT EXISTS (SELECT 1 FROM public.cash_shift_handovers x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id);
  RETURN jsonb_build_object('counted', CASE WHEN s.state IN ('closed','pending_approval') THEN c.counted_cash END, 'can_hand_over', v_can,
    'needs_second', coalesce(v_can AND greatest(abs(c.counted_cash - c.expected_cash), coalesce((SELECT ap.amount_rupiah FROM public.approvals ap WHERE ap.tenant_id = c.tenant_id AND ap.id = c.approval_id), 0)) > c.threshold, false), 'counted_by_me', coalesce(c.counted_by = a.staff_id, false),
    'explain_only', public.cash_shift_explain_only(s.tenant_id, s.id),
    'handover', (SELECT jsonb_build_object('float_left', h.float_left, 'to_bank', h.to_bank, 'to_petty', h.to_petty, 'note', CASE WHEN a.role = 'auditor' THEN NULL ELSE h.note END, 'handed_at', h.handed_at,
                          'handed_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = h.tenant_id AND st.id = h.handed_by),
                          'received_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = h.tenant_id AND st.id = h.received_by))
                   FROM public.cash_shift_handovers h WHERE h.tenant_id = s.tenant_id AND h.shift_id = s.id),
    'float', CASE WHEN f.id IS NOT NULL THEN jsonb_build_object('left', f.float_left, 'added', v_added, 'opening', s.opening_float, 'difference', s.opening_float - f.float_left - v_added,
                          'from_shift', CASE WHEN public.cash_shift_readable(s.tenant_id, s.branch_id, (SELECT x.cashier_id FROM public.cash_shifts x WHERE x.tenant_id = s.tenant_id AND x.id = f.shift_id)) THEN f.shift_id END,
                          'from_cashier', (SELECT st.display_name FROM public.cash_shifts x JOIN public.staff st ON st.tenant_id = x.tenant_id AND st.id = x.cashier_id WHERE x.tenant_id = s.tenant_id AND x.id = f.shift_id)) END,
    'filled', public.cash_drawer_fills(s.tenant_id, s.branch_id, s.cashier_id, CASE WHEN s.auto_opened AND f.id IS NULL THEN v_since ELSE s.opened_at END, coalesce(s.closed_at, 'infinity')),
    'late_float', coalesce((SELECT h.float_left FROM public.cash_shift_handovers h WHERE h.tenant_id = s.tenant_id AND h.into_shift_id = s.id), 0),
    'receivers', CASE WHEN v_can THEN (SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY r.name, r.id) FROM public.cash_receivers(s.tenant_id, s.branch_id) r) ELSE '[]'::jsonb END,
    'dp_tomorrow', CASE WHEN s.state = 'closed' THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(jsonb_build_object('patient', public.kasir_patient_json(d.tenant_id, d.patient_id, a.role = 'auditor'), 'starts_at', ap.starts_at, 'amount', d.amount) ORDER BY ap.starts_at, d.id)
        FROM public.booking_deposits d JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
       WHERE d.tenant_id = s.tenant_id AND d.branch_id = s.branch_id AND d.state = 'held' AND ap.state IN ('booked','confirmed','no_show') AND ap.starts_at < clock_timestamp()
         AND ap.starts_at > clock_timestamp() - interval '2 days'
         AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = ap.tenant_id AND v.appointment_id = ap.id)), '[]'::jsonb) END);
END
$function$;--> statement-breakpoint
-- A key used to take a move back never answers for a new move. Newest body before this: 0282.
CREATE OR REPLACE FUNCTION public.cash_move_record(p_key text, p_branch uuid, p jsonb, p_content bytea DEFAULT NULL::bytea)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record := public.cash_office(p_branch, true);
  m public.cash_moves;
  v_from text; v_to text; v_amount bigint; v_day date; v_ref text; v_of uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'kind' - 'amount' - 'date' - 'reference' - 'note' - 'drawer_of' - 'receipt_file_name' - 'receipt_media_type' - 'receipt_size' - 'receipt_sha256' <> '{}'::jsonb
     OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,120}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: move' USING ERRCODE = '22023';
  END IF;
  SELECT x.f, x.t INTO v_from, v_to FROM (VALUES ('fill','bank','petty_cash'), ('fill_transit','transit','petty_cash'), ('drawer','petty_cash','drawer'), ('deposit','transit','bank'), ('return','petty_cash','bank')) x(k, f, t)
   WHERE x.k = p ->> 'kind';
  IF v_from IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9][0-9]{0,11}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: amount' USING ERRCODE = '22023';
  END IF;
  v_amount := (p ->> 'amount')::bigint;
  BEGIN
    v_day := (p ->> 'date')::date;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    v_day := NULL;
  END;
  -- money moves were not kept before the start date
  IF v_day IS NULL OR (p ->> 'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR v_day > public.safety_today(a.tenant_id, a.branch_id) OR (v_day >= public.ledger_rule_since('cash_drawer')) IS NOT TRUE THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END IF;
  -- 0282: whose drawer the change goes into; a shift in use or the next one of that person counts it
  IF v_to = 'drawer' THEN
    v_of := (SELECT r.id FROM public.cash_receivers(a.tenant_id, a.branch_id) r WHERE r.id::text = lower(p ->> 'drawer_of'));
  END IF;
  IF (v_to = 'drawer') IS DISTINCT FROM (v_of IS NOT NULL) OR p ? 'drawer_of' AND v_of IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: drawer_of' USING ERRCODE = '22023';
  END IF;
  v_ref := NULLIF(btrim(coalesce(p ->> 'reference', '')), '');
  PERFORM pg_advisory_xact_lock(hashtextextended('cash_moves:' || a.branch_id::text, 0));
  SELECT * INTO m FROM public.cash_moves x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF m.id IS NOT NULL THEN
    IF m.reversal_of IS NOT NULL OR (m.branch_id, m.from_place, m.to_place, m.amount, m.moved_on, m.reference, m.drawer_of) IS DISTINCT FROM (a.branch_id, v_from, v_to, v_amount, v_day, v_ref, v_of) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a move with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN m.id;
  END IF;
  IF length(v_ref) NOT BETWEEN 3 AND 80 OR v_to = 'bank' AND v_ref IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reference' USING ERRCODE = '22023';
  END IF;
  IF length(NULLIF(btrim(coalesce(p ->> 'note', '')), '')) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  IF v_to = 'bank' AND p_content IS NULL
     OR p_content IS NOT NULL AND (public.media_sniff(p_content) IS DISTINCT FROM p ->> 'receipt_media_type' OR encode(sha256(p_content), 'hex') IS DISTINCT FROM p ->> 'receipt_sha256'
          OR octet_length(p_content)::text IS DISTINCT FROM p ->> 'receipt_size' OR octet_length(p_content) > 5242880 OR coalesce(p ->> 'receipt_file_name', '') = '') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
  END IF;
  IF v_from = 'transit' AND v_amount > public.cash_transit_open(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: above_transit' USING ERRCODE = '22023';
  END IF;
  IF v_from = 'petty_cash' AND v_amount > public.petty_cash_book(a.tenant_id, a.branch_id) THEN -- a box cannot give more than it holds; not started: unknown
    RAISE EXCEPTION 'ERR_INVALID_INPUT: above_petty' USING ERRCODE = '22023';
  END IF;
  m.id := public.cash_move_add(a.tenant_id, a.branch_id, v_from, v_to, v_amount, v_day, NULL, NULL, p, p_content, p_key, a.staff_id, a.role);
  PERFORM public.audit_append('money_correction', 'cash_move', m.id, 'success', 'cash_moved');
  RETURN m.id;
END
$function$;--> statement-breakpoint
-- Taking back a fill leaves no less than nothing in the petty cash box. Newest body before this: 0282.
CREATE OR REPLACE FUNCTION public.cash_move_reverse(p_key text, p_move uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record := public.kasir_actor();
  m public.cash_moves;
  r public.cash_moves;
BEGIN
  IF a.role = 'fo_cashier' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not use petty cash' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM public.cash_moves x WHERE x.tenant_id = a.tenant_id AND x.id = p_move AND (a.branch_id IS NULL OR x.branch_id = a.branch_id);
  IF m.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: move not found' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,120}$' OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('cash_moves:' || m.branch_id::text, 0));
  SELECT * INTO r FROM public.cash_moves x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF r.id IS NOT NULL THEN
    IF r.reversal_of IS DISTINCT FROM m.id THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a move with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN r.id;
  END IF;
  IF m.shift_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: of_a_shift' USING ERRCODE = '55000';
  END IF;
  IF m.reversal_of IS NOT NULL OR EXISTS (SELECT 1 FROM public.cash_moves x WHERE x.tenant_id = m.tenant_id AND x.reversal_of = m.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: reversed' USING ERRCODE = '55000';
  END IF;
  IF m.recorded_at <= public.cash_drawer_since(m.tenant_id, m.branch_id, m.drawer_of, 'infinity') THEN -- 0282: that shift was counted with it; its difference is decided there
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: drawer_counted' USING ERRCODE = '55000';
  END IF;
  IF m.to_place = 'petty_cash' AND m.amount > public.petty_cash_book(m.tenant_id, m.branch_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: above_petty' USING ERRCODE = '22023';
  END IF;
  r.id := public.cash_move_add(m.tenant_id, m.branch_id, m.to_place, m.from_place, m.amount, greatest(m.moved_on, public.safety_today(m.tenant_id, m.branch_id)), NULL, m.id,
    jsonb_build_object('reference', m.reference, 'note', p_reason, 'drawer_of', m.drawer_of), NULL, p_key, a.staff_id, a.role);
  PERFORM public.audit_append('money_correction', 'cash_move', m.id, 'success', 'cash_move_reversed');
  RETURN r.id;
END
$function$;
