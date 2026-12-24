-- 0418_outside_review_cash_7: r-cash
-- 0403 refused every product without a stock item on a visit bill made before the choice. A clinic that is still setting up its stock sells those on a first
-- bill, as before 0403, so only a product of the special list is refused there; after the choice both are refused (0296). Body from 0403. Expand only.
CREATE OR REPLACE FUNCTION public.invoice_issue(p_key text, p_invoice uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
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
      ELSIF public.pharmacy_special(i.tenant_id, x_item.item) THEN -- before the choice too: nobody can hand it over
        RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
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
$function$;
