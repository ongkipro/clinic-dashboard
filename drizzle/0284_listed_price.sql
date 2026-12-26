-- 0284_listed_price: b-cash-5 (P09, second pass; rulebook BILLING-PRICE-CHANGE, second check). REVIEW_REQUIRED (money, lawyer).
-- A price list in the clinic that still shows the old price binds the clinic (Permendag 35/2013 pasal 7 ayat 2: of two prices the lowest counts). The front office
-- charges it as a correction of the price: no discount, no limit, no approval. Only a price this branch really had, that ended at most 90 days ago (own choice)
-- and is lower than today's; always with a note, kept beside today's price, and in the owner's list of unusual activity. Expand-only. Bills made before keep
-- their lines.
CREATE TABLE "line_listed_prices" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"invoice_line_id" uuid NOT NULL,
	"listed_price" bigint NOT NULL,
	"system_price" bigint NOT NULL,
	"note" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_as" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "line_listed_prices_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "line_listed_prices_line_key" UNIQUE("tenant_id","invoice_line_id"),
	CONSTRAINT "line_listed_prices_check" CHECK ("line_listed_prices"."listed_price" >= 1 and "line_listed_prices"."listed_price" < "line_listed_prices"."system_price"
      and length(btrim("line_listed_prices"."note")) between 3 and 200 and "line_listed_prices"."created_as" in ('owner','manager','fo_cashier','finance'))
);--> statement-breakpoint
ALTER TABLE "line_listed_prices" ADD CONSTRAINT "line_listed_prices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "line_listed_prices" ADD CONSTRAINT "line_listed_prices_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "line_listed_prices" ADD CONSTRAINT "line_listed_prices_line_fk" FOREIGN KEY ("tenant_id","invoice_line_id") REFERENCES "public"."invoice_lines"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "line_listed_prices" ADD CONSTRAINT "line_listed_prices_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.line_listed_prices ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY line_listed_prices_read ON public.line_listed_prices FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.receivable_readable(tenant_id, branch_id));--> statement-breakpoint
CREATE POLICY line_listed_prices_operator_read ON public.line_listed_prices FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.line_listed_prices', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.line_listed_prices TO clinic_app, clinic_operator;--> statement-breakpoint
CREATE TRIGGER line_listed_prices_no_truncate BEFORE TRUNCATE ON public.line_listed_prices FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.line_listed_prices ENABLE ALWAYS TRIGGER line_listed_prices_no_truncate;--> statement-breakpoint
CREATE TRIGGER line_listed_prices_immutable BEFORE UPDATE OR DELETE ON public.line_listed_prices FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.line_listed_prices ENABLE ALWAYS TRIGGER line_listed_prices_immutable;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.line_listed_prices', 'tenant-ledger', 'cashier', '{owner,finance,auditor,manager,fo_cashier}', 'invoice_issue (src/modules/cashier/kasir)', 'the invoice''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.line_listed_prices', 'personal');--> statement-breakpoint

-- The lower prices an item had at a branch that ended in the 90 days before p_at, each with the last moment it was in force; the newest first.
CREATE FUNCTION public.catalog_former_prices(p_tenant uuid, p_item uuid, p_branch uuid, p_at timestamptz) RETURNS TABLE (price bigint, until timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH c AS (
    SELECT p_at - interval '90 days' AS at
    UNION SELECT coalesce(v.decided_at, v.created_at) FROM public.catalog_versions v
           WHERE v.tenant_id = p_tenant AND v.item_id = p_item AND v.state IN ('active','superseded') AND coalesce(v.decided_at, v.created_at) > p_at - interval '90 days' AND coalesce(v.decided_at, v.created_at) <= p_at
    UNION SELECT bp.effective_from FROM public.branch_prices bp
           WHERE bp.tenant_id = p_tenant AND bp.branch_id = p_branch AND bp.item_id = p_item AND bp.state = 'active' AND bp.effective_from > p_at - interval '90 days' AND bp.effective_from <= p_at),
  s AS (SELECT public.catalog_branch_price_then(p_tenant, p_item, p_branch, c.at) AS price, lead(c.at) OVER (ORDER BY c.at) AS until FROM c)
  SELECT s.price, max(s.until) FROM s
   WHERE s.until IS NOT NULL AND s.price >= 1 AND s.price < public.catalog_branch_price_then(p_tenant, p_item, p_branch, p_at)
   GROUP BY s.price ORDER BY max(s.until) DESC, s.price
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.catalog_former_prices(uuid, uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- What the bill form offers per item. The readers of the Kasir; packages are not sold at an old list price here.
CREATE FUNCTION public.kasir_former_prices(p_branch uuid, p_items uuid[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_items IS NULL OR cardinality(p_items) > 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: items' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((SELECT jsonb_object_agg(x.id, x.prices) FROM (
    SELECT i.id, (SELECT jsonb_agg(jsonb_build_object('price', f.price, 'until', f.until) ORDER BY f.until DESC, f.price) FROM public.catalog_former_prices(a.tenant_id, i.id, a.branch_id, clock_timestamp()) f) AS prices
      FROM public.catalog_items i WHERE i.tenant_id = a.tenant_id AND i.id = ANY (p_items) AND i.kind IN ('service','product')) x WHERE x.prices IS NOT NULL), '{}'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.kasir_former_prices(uuid, uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.kasir_former_prices(uuid, uuid[]) TO clinic_app;--> statement-breakpoint
-- The price of the list for the one line invoice_issue is making (transaction-local, as app.selection_link). invoice_line_snapshot checks it against the history.
CREATE FUNCTION public.app_listed_price() RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT NULLIF(current_setting('app.listed_price', true), '')::bigint
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_listed_price() FROM PUBLIC;--> statement-breakpoint
-- invoice_line_snapshot: 0279 body with the price of a printed list
CREATE OR REPLACE FUNCTION public.invoice_line_snapshot(p_invoice invoices, p_item uuid, p_quantity integer, p_discount bigint, p_at timestamp with time zone, p_plan_item uuid, p_substitution uuid, p_role text, p_promo promo_code_versions, p_why text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v public.catalog_versions;
  v_price bigint;
  v_total bigint;
  v_pkp boolean;
  v_split record;
  v_id uuid;
  u public.package_substitutions;
  v_kind text;
  v_approval uuid;
  v_disc bigint := p_discount;
BEGIN
  IF p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 10000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: quantity' USING ERRCODE = '22023';
  END IF;
  SELECT x.* INTO v FROM public.catalog_versions x JOIN public.catalog_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
   WHERE x.tenant_id = p_invoice.tenant_id AND x.item_id = p_item AND x.state = 'active' AND i.kind <> 'material';
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: item not found' USING ERRCODE = 'P0002';
  END IF;
  v_price := public.visit_item_price(p_invoice.tenant_id, p_invoice.visit_id, p_item, public.catalog_branch_price(p_item, p_invoice.branch_id, p_at)); -- P09
  -- T-076 (r2 F3): a substitution difference line is priced at the approved difference (never from the request).
  IF p_substitution IS NOT NULL THEN
    SELECT * INTO u FROM public.package_substitutions x WHERE x.tenant_id = p_invoice.tenant_id AND x.id = p_substitution;
    IF u.id IS NULL OR u.state <> 'approved' OR u.difference <= 0 OR u.new_service_item_id <> p_item OR p_quantity <> 1 OR p_discount <> 0 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: substitution_line' USING ERRCODE = '22023';
    END IF;
    v_price := u.difference;
  END IF;
  IF v_price IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: item not found' USING ERRCODE = 'P0002';
  END IF;
  IF public.app_listed_price() IS NOT NULL THEN -- 0284 (rulebook 45): the lower price of a list that still hangs in the clinic
    IF p_discount <> 0 OR p_promo.id IS NOT NULL OR p_substitution IS NOT NULL
       OR EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = p_invoice.tenant_id AND ci.id = p_item AND ci.kind = 'package') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: listed_price_alone' USING ERRCODE = '22023';
    END IF;
    IF public.app_listed_price() >= v_price
       OR NOT EXISTS (SELECT 1 FROM public.catalog_former_prices(p_invoice.tenant_id, p_item, p_invoice.branch_id, p_at) f WHERE f.price = public.app_listed_price()) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: listed_price' USING ERRCODE = '22023';
    END IF;
    v_price := public.app_listed_price();
  END IF;
  IF p_discount IS NULL OR p_discount < 0 OR p_discount > v_price * p_quantity THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: discount' USING ERRCODE = '22023';
  END IF;
  -- T-081 (PR-77, BILL-28): a promo line is pre-approved — its version's discount, kind 'promo', no manual limit, no approval.
  -- One discount per line (r1 P2-7): at least 1, and below the gross on a package line (packages_check price ≥ 1).
  IF p_promo.id IS NOT NULL THEN
    IF p_discount <> 0 OR p_substitution IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_and_discount' USING ERRCODE = '22023';
    END IF;
    v_disc := public.promo_discount(p_promo, v_price * p_quantity);
    IF v_disc IS NULL OR v_disc < 1 OR v_disc >= v_price * p_quantity
       AND EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = p_invoice.tenant_id AND ci.id = p_item AND ci.kind = 'package') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: discount' USING ERRCODE = '22023';
    END IF;
    v_kind := 'promo';
  END IF;
  -- T-080 (PR-72): within the role's SET-12 limit the discount applies now; over it, the line waits at full price for an
  -- approval of the requested amount (the approval's subject is the line id generated here).
  IF p_discount > 0 THEN
    IF p_discount = v_price * p_quantity AND EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = p_invoice.tenant_id AND ci.id = p_item AND ci.kind = 'package') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: discount' USING ERRCODE = '22023';
    END IF;
    v_kind := 'manual';
    v_id := public.uuid_generate_v7();
    -- P06: the whole price is never given within a limit; only the owner gives it at once
    IF p_role <> 'owner' AND p_discount = v_price * p_quantity OR NOT public.discount_within_limit(p_role, v_price * p_quantity, p_discount, p_at) THEN
      v_disc := 0;  -- the approval is requested after every check and the VAT gate lock (r1 P2-5b)
    END IF;
  END IF;
  v_total := v_price * p_quantity - v_disc;
  v_pkp := public.tax_pkp_at(p_invoice.tenant_id, p_at, p_invoice.branch_id);
  IF v_pkp AND v.tax_category IN ('taxable_service','taxable_goods') THEN
    PERFORM public.feature_gate_lock('vat_on_invoices');
    IF NOT public.feature_gate_open('vat_on_invoices') THEN
      RAISE EXCEPTION 'ERR_GATE_CLOSED: vat_on_invoices' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF v_kind = 'manual' AND v_disc = 0 THEN
    v_approval := public.approval_request('manual_discount', 'invoice_line', v_id, p_why, p_invoice.branch_id, p_discount);
  END IF;
  SELECT * INTO v_split FROM public.tax_vat_split(v_total, v.tax_category, v_pkp);
  PERFORM public.catalog_version_reference(v.id);
  INSERT INTO public.invoice_lines (id, tenant_id, branch_id, invoice_id, item_id, catalog_version_id, quantity, unit_price, discount, line_total,
                                    tax_category, tax_basis, vat_base, vat_amount, plan_item_id, substitution_id, discount_kind, discount_approval_id)
  VALUES (coalesce(v_id, public.uuid_generate_v7()), p_invoice.tenant_id, p_invoice.branch_id, p_invoice.id, p_item, v.id, p_quantity, v_price, v_disc, v_total,
          v.tax_category, v.tax_basis, v_split.base, v_split.vat, p_plan_item, p_substitution, v_kind, v_approval)
  RETURNING id INTO v_id;
  RETURN v_id;
END
$$;--> statement-breakpoint

-- invoice_issue: 0262 body; a line may name the lower price of a printed list, with its note
CREATE OR REPLACE FUNCTION public.invoice_issue(p_key text, p_invoice uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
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
    p := jsonb_set(p, '{lines}', (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' THEN x - 'listed_price' - 'listed_note' - 'selection_item_id' - 'dispensing_id' - 'discount_reason' - 'discount_note' - 'original_line_id' - 'waive_fee' ELSE x END ORDER BY o)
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
        IF v_later AND public.pharmacy_special(i.tenant_id, x_item.item) THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
        ELSIF v_later AND NOT EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = i.tenant_id AND si.catalog_item_id = x_item.item AND si.active) THEN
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
$$;--> statement-breakpoint

-- audit_unusual_rows: 0272 body with the price of a printed list
CREATE OR REPLACE FUNCTION public.audit_unusual_rows(t uuid, p_from date, p_to date, p_branch uuid)
RETURNS TABLE (kind text, id uuid, at timestamptz, branch_id uuid, amount bigint, by_id uuid, by_role text, ok_id uuid, ok_role text, reason text, marks text[], subject text, subject_id uuid, small boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp SET jit = off AS $$
  WITH w AS (SELECT (p_from - 1)::timestamp AT TIME ZONE 'UTC' AS lo, (p_to + 2)::timestamp AT TIME ZONE 'UTC' AS hi),
  x AS (
    SELECT 'manual_discount' AS kind, l.id, i.issued_at AS at, l.branch_id, l.discount AS amount, coalesce(ap.requested_by, i.issued_by) AS by_id, coalesce(ap.requested_as, i.issued_as) AS by_role,
           ap.decided_by AS ok_id, ap.decided_as AS ok_role, coalesce(ap.request_reason, ap.decision_reason,
             (SELECT public.discount_reason_text(t, dr.reason, dr.note, dr.original_line_id, dr.waives_fee) FROM public.line_discount_reasons dr WHERE dr.tenant_id = t AND dr.invoice_line_id = l.id)) AS reason,
           CASE WHEN l.discount = l.unit_price * l.quantity THEN ARRAY['free'] WHEN l.discount * 2 >= l.unit_price * l.quantity THEN ARRAY['half'] ELSE '{}' END AS marks, 'invoice' AS subject, i.id AS subject_id, false AS small
      FROM w, public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id LEFT JOIN public.approvals ap ON ap.tenant_id = l.tenant_id AND ap.id = l.discount_approval_id
     WHERE i.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi AND l.discount_kind = 'manual' AND l.discount > 0
    UNION ALL
    -- the lower price of a printed list (0284): nobody approved it, so the owner sees what was charged less
    SELECT 'listed_price', x.id, i.issued_at, x.branch_id, (x.system_price - x.listed_price) * l.quantity, x.created_by, x.created_as, NULL, NULL, x.note, '{}', 'invoice', i.id, false
      FROM w, public.line_listed_prices x JOIN public.invoice_lines l ON l.tenant_id = x.tenant_id AND l.id = x.invoice_line_id JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
     WHERE x.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi
    UNION ALL
    -- billed at Rp0 without a discount: worth its catalog price. One made free by a discount or a promo code is listed as that, with the mark 'free'
    SELECT 'free_treatment', l.id, i.issued_at, l.branch_id, (cv.normal_price * l.quantity)::bigint, i.issued_by, i.issued_as, NULL, NULL, NULL, '{}', 'invoice', i.id, false
      FROM w, public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
     WHERE i.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi AND ci.kind = 'service' AND l.line_total = 0 AND l.discount_kind IS NULL AND l.substitution_id IS NULL
    UNION ALL
    -- started without a bill for a complaint or an incident (P06); it needed no approval
    SELECT 'free_treatment', f.id, e.started_at, f.branch_id, f.value, f.marked_by, f.marked_as, NULL, NULL, NULL, ARRAY['care'], 'visit', f.visit_id, false
      FROM w, public.visit_free_items f JOIN public.treatment_executions e ON e.tenant_id = f.tenant_id AND e.visit_id = f.visit_id AND e.plan_item_id = f.plan_item_id
     WHERE f.tenant_id = t AND f.withdrawn_at IS NULL AND e.started_at >= w.lo AND e.started_at < w.hi
    UNION ALL
    SELECT 'void', i.id, i.voided_at, i.branch_id, (SELECT coalesce(sum(l.line_total), 0)::bigint FROM public.invoice_lines l WHERE l.tenant_id = t AND l.invoice_id = i.id),
           ap.requested_by, ap.requested_as, ap.decided_by, ap.decided_as, ap.request_reason, '{}', 'invoice', i.id, false
      FROM w, public.invoices i LEFT JOIN public.approvals ap ON ap.tenant_id = i.tenant_id AND ap.id = i.void_approval_id
     WHERE i.tenant_id = t AND i.state = 'void' AND i.voided_at >= w.lo AND i.voided_at < w.hi
    UNION ALL
    SELECT 'refund', r.id, r.paid_at, r.branch_id, r.amount, r.requested_by, r.requested_as, ap.decided_by, ap.decided_as, r.reason,
           CASE WHEN r.delivered THEN ARRAY['delivered'] ELSE '{}'::text[] END
           -- another method than the bill was paid with; money that came from the patient's balance names none
           || CASE WHEN r.cause IS NULL AND r.paid_method IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.payment_allocations pa WHERE pa.tenant_id = t AND pa.invoice_line_id = r.invoice_line_id AND NOT pa.is_simulated AND pa.method = r.paid_method)
                    AND EXISTS (SELECT 1 FROM public.payment_allocations pa WHERE pa.tenant_id = t AND pa.invoice_line_id = r.invoice_line_id AND NOT pa.is_simulated) THEN ARRAY['other_method'] ELSE '{}'::text[] END, 'refund', r.id, false
      FROM w, public.refunds r LEFT JOIN public.approvals ap ON ap.tenant_id = r.tenant_id AND ap.id = r.approval_id
     WHERE r.tenant_id = t AND r.state = 'paid' AND r.kind IS DISTINCT FROM 'balance' AND r.paid_at >= w.lo AND r.paid_at < w.hi
    UNION ALL
    SELECT 'balance_payout', r.id, r.paid_at, r.branch_id, r.amount, r.requested_by, r.requested_as, ap.decided_by, ap.decided_as, r.reason, '{}', 'refund', r.id, false
      FROM w, public.refunds r LEFT JOIN public.approvals ap ON ap.tenant_id = r.tenant_id AND ap.id = r.approval_id
     WHERE r.tenant_id = t AND r.state = 'paid' AND r.kind = 'balance' AND r.paid_at >= w.lo AND r.paid_at < w.hi
    UNION ALL
    SELECT 'balance_payout', b.id, b.created_at, b.branch_id, -b.amount, b.created_by, b.created_as, NULL, NULL, b.reason, '{}', NULL, NULL, false
      FROM w, public.balance_entries b
     WHERE b.tenant_id = t AND b.kind = 'cash_refund' AND b.created_at >= w.lo AND b.created_at < w.hi
       AND NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = t AND r.cash_entry_id = b.id)
    UNION ALL
    SELECT 'write_off', o.id, o.created_at, o.branch_id, o.amount, o.requested_by, NULL, o.approved_by, NULL, o.reason, '{}', 'receivable', o.receivable_id, false
      FROM w, public.write_offs o WHERE o.tenant_id = t AND o.created_at >= w.lo AND o.created_at < w.hi
    UNION ALL
    SELECT 'stock_variance', m.id, m.created_at, m.branch_id, CASE WHEN v.uncosted_qty = 0 THEN abs(v.value) END, c.started_by, c.started_as, ap.decided_by, ap.decided_as, c.reason,
           ARRAY[CASE WHEN m.quantity < 0 THEN 'short' ELSE 'surplus' END], 'stock_count', c.id, false
      FROM w, public.stock_movements m JOIN public.stock_counts c ON c.tenant_id = m.tenant_id AND c.id = m.source_id
      JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
     WHERE m.tenant_id = t AND m.kind = 'adjust' AND m.source_kind = 'stock_count' AND m.created_at >= w.lo AND m.created_at < w.hi
    UNION ALL
    SELECT 'released_unpaid', r.id, r.released_at, r.branch_id,
           coalesce((SELECT l.line_total FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued' WHERE l.tenant_id = t AND l.plan_item_id = r.plan_item_id ORDER BY l.created_at, l.id LIMIT 1),
                    (SELECT p.qty * coalesce((SELECT bp.price FROM public.branch_prices bp WHERE bp.tenant_id = t AND bp.branch_id = r.branch_id AND bp.item_id = cv.item_id AND bp.state = 'active' AND bp.effective_from <= r.released_at
                                               ORDER BY bp.effective_from DESC LIMIT 1), cv.normal_price)
                       FROM public.plan_items p JOIN public.catalog_versions cv ON cv.tenant_id = p.tenant_id AND cv.id = p.catalog_version_id WHERE p.tenant_id = t AND p.id = r.plan_item_id)),
           r.released_by, r.released_as, r.authorized_by, NULL, NULL, '{}', 'visit', r.visit_id, false
      FROM w, public.addition_releases r WHERE r.tenant_id = t AND r.released_at >= w.lo AND r.released_at < w.hi
    UNION ALL
    SELECT 'deposit_exception', d.id, d.decided_at, d.branch_id, d.amount, coalesce(c.confirmed_by, d.decided_by), coalesce(c.confirmed_as, d.decided_as), NULL, NULL, coalesce(c.reason, d.decision_note, ap.state_reason),
           ARRAY[CASE WHEN coalesce(c.cause, ap.cancel_cause) = 'doctor' THEN 'doctor' ELSE 'clinic' END], NULL, NULL, false
      FROM w, public.booking_deposits d JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
      LEFT JOIN public.deposit_claims c ON c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.confirmed_at IS NOT NULL
     WHERE d.tenant_id = t AND d.decision_code IN ('clinic_cancel','clinic_refund','visit_stopped') AND c.cause IS DISTINCT FROM 'declined' AND d.decided_at >= w.lo AND d.decided_at < w.hi
    UNION ALL
    SELECT 'deposit_exception', x.id, x.decided_at, x.branch_id, x.amount, x.decided_by, x.decided_as, NULL, NULL, x.reason, ARRAY['corrected'], NULL, NULL, false
      FROM w, public.deposit_corrections x WHERE x.tenant_id = t AND x.decided_at >= w.lo AND x.decided_at < w.hi
    UNION ALL
    -- the count a shift was settled with, or its last one. A blind first count (0197) is replaced by the one after it, but the difference the reviewer decides
    -- (amount_rupiah) keeps the larger one: a recount that fits does not take the first difference off this list. small: within SET-13, only in the totals
    SELECT 'cash_difference', c.id, c.counted_at, c.branch_id, d.amount, c.counted_by, c.counted_as, CASE WHEN ap.state = 'approved' THEN ap.decided_by END, CASE WHEN ap.state = 'approved' THEN ap.decided_as END, c.reason,
           CASE WHEN c.counted_cash < c.expected_cash THEN ARRAY['short'] WHEN c.counted_cash > c.expected_cash THEN ARRAY['surplus'] ELSE '{}'::text[] END
           || CASE WHEN d.amount > abs(c.counted_cash - c.expected_cash) THEN ARRAY['recounted'] ELSE '{}'::text[] END
           || CASE WHEN ap.state = 'rejected' THEN ARRAY['rejected'] ELSE '{}'::text[] END, 'shift', c.shift_id, d.amount <= c.threshold
      FROM w, public.cash_shift_counts c LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
      CROSS JOIN LATERAL (SELECT greatest(abs(c.counted_cash - c.expected_cash), coalesce(ap.amount_rupiah, 0)) AS amount) d
     WHERE c.tenant_id = t AND d.amount > 0 AND c.counted_at >= w.lo AND c.counted_at < w.hi
       AND NOT EXISTS (SELECT 1 FROM public.cash_shift_counts n WHERE n.tenant_id = t AND n.shift_id = c.shift_id AND n.seq > c.seq)
    UNION ALL
    SELECT 'promo', u.id, u.consumed_at, u.branch_id, u.discount, i.issued_by, i.issued_as, NULL, NULL, (SELECT 'Kode ' || pc.code FROM public.promo_codes pc WHERE pc.tenant_id = t AND pc.id = u.promo_id),
           CASE WHEN EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = t AND l.id = u.invoice_line_id AND l.line_total = 0) THEN ARRAY['free'] ELSE '{}' END, 'invoice', i.id, false
      FROM w, public.promo_usages u JOIN public.invoices i ON i.tenant_id = u.tenant_id AND i.id = u.invoice_id
     WHERE u.tenant_id = t AND u.state = 'consumed' AND u.consumed_at >= w.lo AND u.consumed_at < w.hi
    UNION ALL
    SELECT 'sample', s.id, s.recorded_at, s.branch_id, (SELECT CASE WHEN bool_and(v.uncosted_qty = 0) THEN abs(sum(v.value))::bigint END FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
                                                          WHERE m.tenant_id = t AND m.source_kind = 'stock_sample' AND m.source_id = s.id),
           s.recorded_by, s.recorded_as, NULL, NULL, s.note, '{}', NULL, NULL, false
      FROM w, public.stock_samples s WHERE s.tenant_id = t AND s.recorded_at >= w.lo AND s.recorded_at < w.hi
    UNION ALL
    -- visit_close refuses a visit with unbilled work, so what is left unbilled is still open the day after
    SELECT 'unbilled_visit', v.id, v.checked_in_at, v.branch_id, NULL, v.checked_in_by, NULL, NULL, NULL, NULL, '{}', 'visit', v.id, false
      FROM w, public.visits v
     WHERE v.tenant_id = t AND v.closed_at IS NULL AND v.checked_in_at >= w.lo AND v.checked_in_at < w.hi AND public.tax_local_date(t, v.checked_in_at, v.branch_id) < public.tax_local_date(t, clock_timestamp(), v.branch_id)
       AND (public.treatment_unbilled_counted(v) OR public.addition_unbilled_counted(t, v.id) OR public.product_unbilled(t, v.id, true)))
  SELECT x.kind, x.id, x.at, x.branch_id, x.amount, x.by_id, x.by_role, x.ok_id, x.ok_role, x.reason, x.marks, x.subject, x.subject_id, x.small
    FROM x WHERE (p_branch IS NULL OR x.branch_id = p_branch) AND public.tax_local_date(t, x.at, x.branch_id) BETWEEN p_from AND p_to
$$;
