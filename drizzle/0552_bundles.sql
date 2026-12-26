-- 0552_bundles: wmoney (MF-8)
-- MF-8, R3 money and stock, REVIEW_REQUIRED. Expand-only. Bundel: a package may also hold cosmetics (never a medicine). At the sale the price is divided by normal price: the products become lines of
-- their own on the package bill, so Serahkan, stock, PPN and refund work per part as for any product. A bundle takes no extra discount or promo code. The first payment goes to the treatments.
-- Newest bodies with only these changes: package_contents_carry, package_contents_get, invoice_line_snapshot, invoice_issue, package_check_open, package_open, kasir_record_payment, payment_charge_create, dispensings_guard.
CREATE TABLE public.package_products (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  package_version_id uuid NOT NULL,
  seq smallint NOT NULL,
  item_id uuid NOT NULL,
  quantity smallint NOT NULL,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT package_products_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT package_products_seq_key UNIQUE (tenant_id, package_version_id, seq),
  CONSTRAINT package_products_item_key UNIQUE (tenant_id, package_version_id, item_id),
  CONSTRAINT package_products_check CHECK (seq BETWEEN 1 AND 10 AND quantity BETWEEN 1 AND 20)
);--> statement-breakpoint
ALTER TABLE public.package_products ADD CONSTRAINT package_products_version_fk FOREIGN KEY (tenant_id, package_version_id) REFERENCES public.catalog_versions(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.package_products ADD CONSTRAINT package_products_item_fk FOREIGN KEY (tenant_id, item_id) REFERENCES public.catalog_items(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.package_products ADD CONSTRAINT package_products_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.package_products ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY package_products_read ON public.package_products FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.package_contents_readable(tenant_id));--> statement-breakpoint
GRANT SELECT ON public.package_products TO clinic_app;--> statement-breakpoint
CREATE POLICY package_products_operator_read ON public.package_products FOR SELECT TO clinic_operator USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.package_products', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.package_products TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.package_products', 'tenant-shared', 'cashier', '{owner,admin_pusat,manager,fo_cashier,finance,auditor}', 'package_products_set', 'none (catalog configuration)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.package_products', 'config');--> statement-breakpoint
CREATE FUNCTION public.package_products_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- a sold version keeps its contents
  IF EXISTS (SELECT 1 FROM public.catalog_versions v WHERE v.tenant_id = coalesce(NEW.tenant_id, OLD.tenant_id) AND v.id = coalesce(NEW.package_version_id, OLD.package_version_id) AND v.referenced_at IS NOT NULL) OR TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'the contents of a sold package do not change' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce(NEW, OLD);
END
$$;--> statement-breakpoint
CREATE TRIGGER package_products_guard BEFORE INSERT OR UPDATE OR DELETE ON public.package_products FOR EACH ROW EXECUTE FUNCTION public.package_products_guard();--> statement-breakpoint
ALTER TABLE public.package_products ENABLE ALWAYS TRIGGER package_products_guard;--> statement-breakpoint
CREATE TRIGGER package_products_no_truncate BEFORE TRUNCATE ON public.package_products FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.package_products ENABLE ALWAYS TRIGGER package_products_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.package_products_set(p_version uuid, p jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','admin_pusat') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not edit package contents' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'array' OR jsonb_array_length(p) > 10
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p) x WHERE jsonb_typeof(x) <> 'object' OR x - 'item_id' - 'quantity' <> '{}'::jsonb OR coalesce(x ->> 'item_id', '') !~ '^[0-9a-fA-F-]{36}$'
                  OR jsonb_typeof(x -> 'quantity') IS DISTINCT FROM 'number' OR (x ->> 'quantity') !~ '^([1-9]|1[0-9]|20)$')
     OR (SELECT count(*) <> count(DISTINCT lower(x ->> 'item_id')) FROM jsonb_array_elements(p) x) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: contents' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.catalog_versions v JOIN public.catalog_items i ON i.tenant_id = v.tenant_id AND i.id = v.item_id WHERE v.tenant_id = a.tenant_id AND v.id = p_version AND i.kind = 'package') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: package version not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.catalog_versions v WHERE v.tenant_id = a.tenant_id AND v.id = p_version AND v.referenced_at IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: package_sold' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p) x LEFT JOIN public.catalog_items i ON i.tenant_id = a.tenant_id AND i.id = (x ->> 'item_id')::uuid WHERE i.kind IS DISTINCT FROM 'product') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: product not found' USING ERRCODE = 'P0002';
  END IF;
  -- a medicine is chosen by a doctor or pharmacist for one patient, never sold in a bundle
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p) x WHERE public.item_is_medicine(a.tenant_id, (x ->> 'item_id')::uuid)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: bundle_medicine' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p) x WHERE NOT EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = a.tenant_id AND si.catalog_item_id = (x ->> 'item_id')::uuid AND si.active)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: product_without_stock_item' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.package_products WHERE tenant_id = a.tenant_id AND package_version_id = p_version;
  INSERT INTO public.package_products (tenant_id, package_version_id, seq, item_id, quantity)
  SELECT a.tenant_id, p_version, o, (x ->> 'item_id')::uuid, (x ->> 'quantity')::integer FROM jsonb_array_elements(p) WITH ORDINALITY y(x, o);
  PERFORM public.audit_append('settings_change', 'catalog_version', p_version, 'success', 'package_products_set');
  RETURN jsonb_array_length(p);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_products_set(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_products_set(uuid, jsonb) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.package_product_choices() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not edit package contents' USING ERRCODE = '42501';
  END IF;
  -- the products a bundle may hold: on sale, kept in stock, no medicine
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'name', v.name) ORDER BY v.name, i.id) FROM public.catalog_items i
            JOIN public.catalog_versions v ON v.tenant_id = i.tenant_id AND v.item_id = i.id AND v.state = 'active'
           WHERE i.tenant_id = a.tenant_id AND i.kind = 'product' AND NOT public.item_is_medicine(i.tenant_id, i.id)
             AND EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = i.tenant_id AND si.catalog_item_id = i.id AND si.active)), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_product_choices() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_product_choices() TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.bundle_goods(p_tenant uuid, p_version uuid, p_branch uuid, p_price bigint, p_at timestamptz) RETURNS TABLE(item_id uuid, quantity integer, unit bigint, seq smallint)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_all numeric;
BEGIN
  -- the part of a bundle price that belongs to each product: by normal price, in whole rupiah per piece; what is left over stays with the treatments
  IF NOT EXISTS (SELECT 1 FROM public.package_products g WHERE g.tenant_id = p_tenant AND g.package_version_id = p_version) THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.package_products g WHERE g.tenant_id = p_tenant AND g.package_version_id = p_version AND coalesce(public.catalog_branch_price(g.item_id, p_branch, p_at), 0) < 1) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: package_product_price' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.package_contents c WHERE c.tenant_id = p_tenant AND c.package_version_id = p_version AND coalesce(public.catalog_branch_price(c.service_item_id, p_branch, p_at), 0) < 1) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: package_service_price' USING ERRCODE = '22023';
  END IF;
  SELECT (SELECT coalesce(sum(public.catalog_branch_price(c.service_item_id, p_branch, p_at)::numeric * c.count), 0) FROM public.package_contents c WHERE c.tenant_id = p_tenant AND c.package_version_id = p_version)
       + (SELECT sum(public.catalog_branch_price(g.item_id, p_branch, p_at)::numeric * g.quantity) FROM public.package_products g WHERE g.tenant_id = p_tenant AND g.package_version_id = p_version) INTO v_all;
  RETURN QUERY SELECT g.item_id, g.quantity::integer, greatest(1, floor(p_price * public.catalog_branch_price(g.item_id, p_branch, p_at)::numeric / v_all))::bigint, g.seq
                 FROM public.package_products g WHERE g.tenant_id = p_tenant AND g.package_version_id = p_version ORDER BY g.seq;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.bundle_goods(uuid, uuid, uuid, bigint, timestamptz) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.bundle_lines_add(i public.invoices, p_line uuid, p_at timestamptz) RETURNS integer
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l public.invoice_lines;
  g record;
  v public.catalog_versions;
  v_pkp boolean := public.tax_pkp_at(i.tenant_id, p_at, i.branch_id);
  v_split record;
  n integer := 0;
BEGIN
  -- each product of a bundle is a line of its own on the same bill: handed over, taxed and refunded as any product
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.id = p_line;
  FOR g IN SELECT * FROM public.bundle_goods(i.tenant_id, l.catalog_version_id, i.branch_id, public.catalog_branch_price(l.item_id, i.branch_id, p_at), p_at) q ORDER BY q.seq LOOP
    SELECT * INTO v FROM public.catalog_versions x WHERE x.tenant_id = i.tenant_id AND x.item_id = g.item_id AND x.state = 'active';
    IF v.id IS NULL OR public.item_is_medicine(i.tenant_id, g.item_id) OR NOT EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = i.tenant_id AND si.catalog_item_id = g.item_id AND si.active) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: bundle_product_gone' USING ERRCODE = '55000';
    END IF;
    IF v_pkp AND v.tax_category IN ('taxable_service','taxable_goods') THEN
      PERFORM public.feature_gate_lock('vat_on_invoices');
      IF NOT public.feature_gate_open('vat_on_invoices') THEN
        RAISE EXCEPTION 'ERR_GATE_CLOSED: vat_on_invoices' USING ERRCODE = '42501';
      END IF;
    END IF;
    SELECT * INTO v_split FROM public.tax_vat_split(g.unit * g.quantity, v.tax_category, v_pkp);
    PERFORM public.catalog_version_reference(v.id);
    INSERT INTO public.invoice_lines (tenant_id, branch_id, invoice_id, item_id, catalog_version_id, quantity, unit_price, discount, line_total, tax_category, tax_basis, vat_base, vat_amount)
    VALUES (i.tenant_id, i.branch_id, i.id, g.item_id, v.id, g.quantity, g.unit, 0, g.unit * g.quantity, v.tax_category, v.tax_basis, v_split.base, v_split.vat);
    n := n + 1;
  END LOOP;
  RETURN n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.bundle_lines_add(public.invoices, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.kasir_allocate_bill(p_tenant uuid, p_amount bigint, p_lines uuid[], p_room bigint[]) RETURNS TABLE(line_id uuid, amount bigint)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k integer;
  v_first bigint;
BEGIN
  -- a bundle pays its treatments first, so the first payment opens the sessions it was asked for; its products leave once their own part is paid
  SELECT o INTO k FROM unnest(p_lines) WITH ORDINALITY y(x, o) JOIN public.packages pk ON pk.tenant_id = p_tenant AND pk.invoice_line_id = y.x ORDER BY o LIMIT 1;
  IF k IS NULL OR cardinality(p_lines) = 1 THEN
    RETURN QUERY SELECT q.line_id, q.amount FROM public.kasir_allocate(p_amount, p_lines, p_room) q;
    RETURN;
  END IF;
  v_first := least(p_amount, p_room[k]);
  line_id := p_lines[k]; amount := v_first;
  RETURN NEXT;
  RETURN QUERY SELECT q.line_id, q.amount FROM public.kasir_allocate(p_amount - v_first, p_lines[1:k-1] || p_lines[k+1:], p_room[1:k-1] || p_room[k+1:]) q;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.kasir_allocate_bill(uuid, bigint, uuid[], bigint[]) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.invoice_has_package(p_tenant uuid, p_invoice uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id WHERE l.tenant_id = p_tenant AND l.invoice_id = p_invoice AND ci.kind = 'package')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.invoice_has_package(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.package_contents_carry() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prev uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.catalog_items i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.item_id AND i.kind = 'package') THEN
    RETURN NULL;
  END IF;
  SELECT v.id INTO v_prev FROM public.catalog_versions v WHERE v.tenant_id = NEW.tenant_id AND v.item_id = NEW.item_id AND v.id <> NEW.id
   ORDER BY v.version DESC LIMIT 1;
  IF v_prev IS NOT NULL THEN
    INSERT INTO public.package_contents (tenant_id, package_version_id, seq, service_item_id, count)
    SELECT c.tenant_id, NEW.id, c.seq, c.service_item_id, c.count FROM public.package_contents c WHERE c.tenant_id = NEW.tenant_id AND c.package_version_id = v_prev;
    INSERT INTO public.package_products (tenant_id, package_version_id, seq, item_id, quantity)
    SELECT g.tenant_id, NEW.id, g.seq, g.item_id, g.quantity FROM public.package_products g WHERE g.tenant_id = NEW.tenant_id AND g.package_version_id = v_prev;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.package_contents_get(p_version uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','finance','auditor','manager','fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read package contents' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.catalog_versions v JOIN public.catalog_items i ON i.tenant_id = v.tenant_id AND i.id = v.item_id
                  WHERE v.tenant_id = a.tenant_id AND v.id = p_version AND i.kind = 'package') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: package version not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('version_id', p_version, 'sold', EXISTS (SELECT 1 FROM public.catalog_versions v WHERE v.tenant_id = a.tenant_id AND v.id = p_version AND v.referenced_at IS NOT NULL),
    'can_edit', a.role IN ('owner','admin_pusat'),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('seq', c.seq, 'service_item_id', c.service_item_id, 'service', sv.name, 'count', c.count) ORDER BY c.seq)
                        FROM public.package_contents c
                        LEFT JOIN public.catalog_versions sv ON sv.tenant_id = c.tenant_id AND sv.item_id = c.service_item_id AND sv.state = 'active'
                       WHERE c.tenant_id = a.tenant_id AND c.package_version_id = p_version), '[]'::jsonb),
    'products', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', g.item_id, 'name', pv.name, 'quantity', g.quantity) ORDER BY g.seq) FROM public.package_products g
                            LEFT JOIN public.catalog_versions pv ON pv.tenant_id = g.tenant_id AND pv.item_id = g.item_id AND pv.state = 'active'
                           WHERE g.tenant_id = a.tenant_id AND g.package_version_id = p_version), '[]'::jsonb));
END
$function$;--> statement-breakpoint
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
  -- MF-8: a bundle has its price already; the part of its products goes to lines of their own (bundle_lines_add)
  IF EXISTS (SELECT 1 FROM public.package_products g WHERE g.tenant_id = p_invoice.tenant_id AND g.package_version_id = v.id) THEN
    IF p_discount <> 0 OR p_promo.id IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: bundle_discount' USING ERRCODE = '22023';
    END IF;
    v_price := v_price - (SELECT coalesce(sum(g.unit * g.quantity), 0)::bigint FROM public.bundle_goods(p_invoice.tenant_id, v.id, p_invoice.branch_id, v_price, p_at) g);
    IF v_price < 1 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: package_empty' USING ERRCODE = '22023';
    END IF;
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
    v_disc := public.promo_line_discount(p_promo, v_price * p_quantity, p_quantity);
    IF p_promo.discount_kind = 'price' AND v_disc < 1 THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_price_higher' USING ERRCODE = '55000';
    END IF;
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
                 OR x ? 'waive_fee' AND (jsonb_typeof(x -> 'waive_fee') <> 'boolean' OR coalesce(x ->> 'discount_reason', '') NOT IN ('hadiah','staf','konten'))
                 OR x ? 'person_code' AND (jsonb_typeof(x -> 'person_code') <> 'string' OR upper(btrim(x ->> 'person_code')) !~ '^[A-Z0-9-]{3,32}$' OR coalesce(x ->> 'discount_reason', '') <> 'konten')
                 OR x ? 'original_line_id' AND (coalesce(x ->> 'discount_reason', '') <> 'touch_up'
                      OR coalesce(x ->> 'original_line_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')
                 OR (x ? 'discount_note' OR x ? 'waive_fee') AND NOT x ? 'discount_reason')) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END IF;
    v_why := (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' AND x ? 'discount_reason' THEN jsonb_build_object('reason', x ->> 'discount_reason', 'note', btrim(x ->> 'discount_note'),
                                 'original', x ->> 'original_line_id', 'fee', coalesce((x ->> 'waive_fee')::boolean, false), 'code', upper(btrim(x ->> 'person_code'))) END ORDER BY o)
                FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o));
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) = 'object' AND (x ? 'listed_price' OR x ? 'listed_note') AND (
                 jsonb_typeof(x -> 'listed_price') IS DISTINCT FROM 'number' OR (x ->> 'listed_price') !~ '^[1-9]\d{0,12}$'
                 OR jsonb_typeof(x -> 'listed_note') IS DISTINCT FROM 'string' OR length(btrim(x ->> 'listed_note')) NOT BETWEEN 3 AND 200)) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END IF;
    v_lst := (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' AND x ? 'listed_price' THEN jsonb_build_object('price', x -> 'listed_price', 'note', btrim(x ->> 'listed_note')) END ORDER BY o)
                FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o));
    p := jsonb_set(p, '{lines}', (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' THEN (x - 'listed_price' - 'listed_note' - 'selection_item_id' - 'dispensing_id' - 'discount_reason' - 'discount_note' - 'original_line_id' - 'waive_fee' - 'person_code')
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
    ELSIF v_w ->> 'code' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.promo_codes c WHERE c.tenant_id = i.tenant_id AND c.code = v_w ->> 'code' AND c.patient_id IS NULL) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: person_code' USING ERRCODE = '22023';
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
      INSERT INTO public.line_discount_reasons (tenant_id, branch_id, invoice_line_id, reason, note, original_line_id, waives_fee, promo_id, created_by, created_as)
      VALUES (i.tenant_id, i.branch_id, v_line, v_w ->> 'reason', v_w ->> 'note', (v_w ->> 'original')::uuid, (v_w ->> 'fee')::boolean,
              (SELECT c.id FROM public.promo_codes c WHERE c.tenant_id = i.tenant_id AND c.code = v_w ->> 'code'), a.staff_id, a.role);
      IF v_w ->> 'reason' NOT IN ('touch_up','hadiah','staf','konten') AND EXISTS (SELECT 1 FROM public.invoice_lines x LEFT JOIN public.approvals ap ON ap.tenant_id = x.tenant_id AND ap.id = x.discount_approval_id
                  WHERE x.tenant_id = i.tenant_id AND x.id = v_line AND greatest(x.discount, coalesce(ap.amount_rupiah, 0)) >= x.unit_price * x.quantity) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: discount_reason_full' USING ERRCODE = '22023'; -- free work has four reasons only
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
  IF v_package THEN -- MF-8: the products of a bundle, while the bill is still a draft
    PERFORM public.bundle_lines_add(i, (SELECT x.id FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id), v_at);
  END IF;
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
  -- MF-8: a product of a bundle waits at Serahkan until its part is paid, as Jual Cepat
  IF v_package THEN
    INSERT INTO public.dispensings (tenant_id, branch_id, visit_id, patient_id, invoice_line_id, stock_item_id, quantity)
    SELECT i.tenant_id, i.branch_id, NULL, i.patient_id, x.id, si.id, x.quantity
      FROM public.invoice_lines x JOIN public.catalog_items ci ON ci.tenant_id = x.tenant_id AND ci.id = x.item_id AND ci.kind = 'product'
      JOIN public.stock_items si ON si.tenant_id = x.tenant_id AND si.catalog_item_id = x.item_id AND si.active
     WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id ORDER BY x.created_at, x.id;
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
CREATE OR REPLACE FUNCTION public.package_check_open(i public.invoices, p_at timestamptz) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l public.invoice_lines;
  c record;
  v_price bigint;
  v_n integer := 0;
BEGIN
  SELECT x.* INTO l FROM public.invoice_lines x JOIN public.catalog_items ci ON ci.tenant_id = x.tenant_id AND ci.id = x.item_id AND ci.kind = 'package' WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id; -- MF-8: a bundle has product lines beside it
  FOR c IN SELECT pc.* FROM public.package_contents pc WHERE pc.tenant_id = l.tenant_id AND pc.package_version_id = l.catalog_version_id ORDER BY pc.seq LOOP
    v_price := public.catalog_branch_price(c.service_item_id, i.branch_id, p_at);
    IF v_price IS NULL OR v_price < 1 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: package_service_price' USING ERRCODE = '22023';
    END IF;
    v_n := v_n + c.count;
  END LOOP;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: package_empty' USING ERRCODE = '22023';
  END IF;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.package_open(i public.invoices, p_staff uuid, p_role text, p_at timestamptz) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l public.invoice_lines;
  cv public.catalog_versions;
  v_services uuid[] := '{}';
  v_weights bigint[] := '{}';
  v_alloc bigint[];
  v_vat bigint[];
  c record;
  k integer;
  v_price bigint;
  v_set9 jsonb := public.setting_value_at('SET-9', NULL, p_at);
  v_pct integer;
  v_inst boolean;
  v_min bigint;
  v_days integer;
  v_id uuid;
  sv public.catalog_versions;
BEGIN
  SELECT x.* INTO l FROM public.invoice_lines x JOIN public.catalog_items ci ON ci.tenant_id = x.tenant_id AND ci.id = x.item_id AND ci.kind = 'package' WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id; -- MF-8: a bundle has product lines beside it
  SELECT * INTO cv FROM public.catalog_versions x WHERE x.tenant_id = l.tenant_id AND x.id = l.catalog_version_id;
  FOR c IN SELECT pc.* FROM public.package_contents pc WHERE pc.tenant_id = cv.tenant_id AND pc.package_version_id = cv.id ORDER BY pc.seq LOOP
    v_price := public.catalog_branch_price(c.service_item_id, i.branch_id, p_at);
    IF v_price IS NULL OR v_price < 1 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: package_service_price' USING ERRCODE = '22023';
    END IF;
    FOR k IN 1..c.count LOOP
      v_services := v_services || c.service_item_id;
      v_weights := v_weights || v_price;
    END LOOP;
  END LOOP;
  IF cardinality(v_services) = 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: package_empty' USING ERRCODE = '22023';
  END IF;
  v_alloc := public.package_allocate(l.line_total, v_weights);
  v_vat := CASE WHEN l.vat_amount = 0 THEN array_fill(0::bigint, ARRAY[cardinality(v_alloc)])
                ELSE public.package_allocate(l.vat_amount, (SELECT array_agg(greatest(x, 1) ORDER BY o) FROM unnest(v_alloc) WITH ORDINALITY t(x, o))) END;
  v_pct := coalesce(cv.min_dp_pct, (v_set9 ->> 'dp_minimum')::integer, 0);
  v_inst := cv.installments_allowed OR coalesce((v_set9 ->> 'cicilan')::boolean, true);
  v_min := CASE WHEN NOT v_inst THEN l.line_total ELSE least(l.line_total, greatest(v_alloc[1], ((SELECT sum(x.line_total) FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id)::bigint * v_pct + 99) / 100, 1)) END;
  v_days := coalesce(cv.validity_days, (public.setting_value_at('SET-8', NULL, p_at) #>> '{}')::integer, 365);
  INSERT INTO public.packages (tenant_id, sold_branch_id, patient_id, invoice_id, invoice_line_id, item_id, catalog_version_id, price, min_dp, validity_end,
                               created_by, created_as, sharing_allowed)
  VALUES (i.tenant_id, i.branch_id, public.patient_canonical(i.tenant_id, i.patient_id), i.id, l.id, l.item_id, l.catalog_version_id, l.line_total, v_min,
          p_at + make_interval(days => v_days), p_staff, p_role,
          public.package_sharing_at(i.tenant_id, l.item_id, p_at)) -- T-082: the template's switch at the sale instant
  RETURNING id INTO v_id;
  FOR k IN 1..cardinality(v_services) LOOP
    SELECT x.* INTO sv FROM public.catalog_versions x WHERE x.tenant_id = i.tenant_id AND x.item_id = v_services[k] AND x.state = 'active';
    INSERT INTO public.package_sessions (tenant_id, package_id, seq, service_item_id, allocated_value, tax_category, tax_basis, vat_base, vat_amount)
    VALUES (i.tenant_id, v_id, k, v_services[k], v_alloc[k], coalesce(sv.tax_category, l.tax_category), coalesce(sv.tax_basis, l.tax_basis),
            v_alloc[k] - least(v_vat[k], v_alloc[k]), least(v_vat[k], v_alloc[k]));
  END LOOP;
  -- The sale is InvoiceIssued (TD-7 has no package-sold event).
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.kasir_record_payment(i public.invoices, p_key text, p_tenders jsonb, p_port jsonb, p_staff uuid, p_role text, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_t jsonb;
  v_seq integer := 0;
  v_sum bigint := 0;
  v_change bigint := 0;
  v_allocated bigint := 0;
  v_receipt uuid;
  v_number text;
  v_payment uuid;
  v_ids uuid[];
  v_room bigint[];
  v_alloc record;
  v_line public.invoice_lines;
  v_paid bigint;
  v_target bigint;
  v_portion bigint;
  v_alloc_id uuid;
  v_sim boolean := coalesce((p_port ->> 'is_simulated')::boolean, false);
  v_env text := coalesce(p_port ->> 'environment', 'production');
  v_charge uuid := (p_port ->> 'charge_id')::uuid;
  v_take bigint;
  rb record;
BEGIN
  SELECT sum((t ->> 'amount')::bigint) INTO v_sum FROM jsonb_array_elements(p_tenders) t;
  v_number := public.kasir_next_number(i.tenant_id, i.branch_id, 'KW');
  SELECT * INTO rb FROM public.kasir_receipt_body(i, v_number, p_at, p_tenders);
  BEGIN
    INSERT INTO public.receipts (tenant_id, branch_id, invoice_id, number, total, body, paper, template_version_id, is_simulated, command_key, issued_by, issued_as, issued_at)
    VALUES (i.tenant_id, i.branch_id, i.id, v_number, v_sum, CASE WHEN v_sim THEN E'SIMULASI\n' || rb.body ELSE rb.body END, rb.paper, rb.template_version_id,
            v_sim, p_key, p_staff, p_role, p_at)
    RETURNING id INTO v_receipt;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a receipt with this key exists' USING ERRCODE = '23505';
  END;
  -- MF-6: a voucher first, so its item is still open for it
  FOR v_t IN SELECT x.t FROM jsonb_array_elements(p_tenders) WITH ORDINALITY x(t, n) ORDER BY (x.t ->> 'method' = 'voucher') DESC, x.n LOOP
    v_seq := v_seq + 1;
    IF v_t ? 'cash_tendered' THEN
      v_change := (v_t ->> 'cash_tendered')::bigint - (v_t ->> 'amount')::bigint;
    END IF;
    INSERT INTO public.payments (tenant_id, branch_id, receipt_id, seq, invoice_id, patient_id, method, amount, cash_tendered, change_given, details,
                                 provider, provider_account, environment, is_simulated, charge_id, webhook_event_id, received_by, received_as, received_at)
    VALUES (i.tenant_id, i.branch_id, v_receipt, v_seq, i.id, i.patient_id, v_t ->> 'method', (v_t ->> 'amount')::bigint,
            (v_t ->> 'cash_tendered')::bigint, CASE WHEN v_t ? 'cash_tendered' THEN (v_t ->> 'cash_tendered')::bigint - (v_t ->> 'amount')::bigint END,
            v_t -> 'details', p_port ->> 'provider', p_port ->> 'provider_account', v_env, v_sim, v_charge, (p_port ->> 'webhook_event_id')::uuid,
            p_staff, p_role, p_at)
    RETURNING id INTO v_payment;
    -- T-075 (PR-21): a balance tender spends the patient's balance (never below 0; leaf lock after the lines).
    IF v_t ->> 'method' = 'balance' THEN
      PERFORM public.balance_post(i.tenant_id, i.patient_id, i.branch_id, 'use', -(v_t ->> 'amount')::bigint, jsonb_build_object('payment_id', v_payment),
                                  'use:' || v_payment::text, p_staff, p_role);
    END IF;
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (i.tenant_id, i.branch_id, 'PaymentReceived', 'payment', v_payment, p_staff, p_role, jsonb_build_object('payment_id', v_payment, 'invoice_id', i.id));
    -- The target lines and their room now (after the previous tenders of this receipt).
    IF v_charge IS NULL THEN
      SELECT array_agg(l.id ORDER BY l.id), array_agg(l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id) ORDER BY l.id)
        INTO v_ids, v_room FROM public.invoice_lines l
       WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id) > 0 AND NOT public.discount_pending(l.tenant_id, l.id)
         AND (v_t ->> 'method' <> 'voucher' OR NOT EXISTS (SELECT 1 FROM public.voucher_lines(i.tenant_id, i.id, v_t #>> '{details,provider}'))
              OR l.id IN (SELECT k.id FROM public.voucher_lines(i.tenant_id, i.id, v_t #>> '{details,provider}') k));
    ELSE
      SELECT array_agg(cl.invoice_line_id ORDER BY cl.invoice_line_id), array_agg(least(cl.amount, public.payment_line_room(i.tenant_id, cl.invoice_line_id, v_sim)) ORDER BY cl.invoice_line_id)
        INTO v_ids, v_room FROM public.payment_charge_lines cl
       WHERE cl.tenant_id = i.tenant_id AND cl.charge_id = v_charge AND public.payment_line_room(i.tenant_id, cl.invoice_line_id, v_sim) > 0;
    END IF;
    -- A port payment may meet less room than it carries (paid after cash, after a void): allocate what fits.
    v_take := least((v_t ->> 'amount')::bigint, coalesce((SELECT sum(x) FROM unnest(v_room) x), 0));
    IF v_take > 0 THEN
      FOR v_alloc IN SELECT * FROM public.kasir_allocate_bill(i.tenant_id, v_take, v_ids, v_room) LOOP
        SELECT * INTO v_line FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.id = v_alloc.line_id;
        v_portion := 0;
        IF NOT v_sim THEN
          v_paid := public.kasir_line_paid(i.tenant_id, v_line.id) + v_alloc.amount;
          v_target := CASE WHEN v_line.vat_amount = 0 THEN 0
                           ELSE floor((v_line.vat_amount::numeric * v_paid::numeric * 2 + v_line.line_total::numeric) / (2 * v_line.line_total::numeric))::bigint END;
          v_portion := greatest(0, v_target - v_line.vat_recognised_amount);
        END IF;
        INSERT INTO public.payment_allocations (tenant_id, branch_id, payment_id, invoice_line_id, amount, vat_portion, method, provider, provider_account, environment, is_simulated)
        VALUES (i.tenant_id, i.branch_id, v_payment, v_line.id, v_alloc.amount, v_portion, v_t ->> 'method', p_port ->> 'provider', p_port ->> 'provider_account', v_env, v_sim)
        RETURNING id INTO v_alloc_id;
        IF v_portion > 0 THEN
          UPDATE public.invoice_lines SET vat_recognised_amount = vat_recognised_amount + v_portion, vat_recognised_at = coalesce(vat_recognised_at, p_at)
           WHERE tenant_id = i.tenant_id AND id = v_line.id;
        END IF;
        IF NOT v_sim THEN
          PERFORM public.promo_usage_sync(i.tenant_id, v_line.id); -- T-081: a settled promo line consumes its use
        END IF;
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
        VALUES (i.tenant_id, i.branch_id, 'PaymentAllocated', 'payment_allocation', v_alloc_id, p_staff, p_role, jsonb_build_object('allocation_id', v_alloc_id, 'payment_id', v_payment));
        v_allocated := v_allocated + v_alloc.amount;
      END LOOP;
    END IF;
  END LOOP;
  -- T-076: a package's sessions take their share of the VAT recognised at payment (r2 F4).
  PERFORM public.package_sync_vat(pk.tenant_id, pk.id, p_at) FROM public.packages pk WHERE pk.tenant_id = i.tenant_id AND pk.invoice_id = i.id;
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
  RETURN jsonb_build_object('receipt_id', v_receipt, 'number', v_number, 'paid', v_sum, 'change', v_change, 'allocated', v_allocated);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payment_charge_create(p_key text, p_invoice uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  i public.invoices;
  c public.payment_port_configs;
  ch public.payment_charges;
  v_out bigint;
  v_amount bigint;
  v_ids uuid[];
  v_room bigint[];
  v_alloc record;
  v_hours integer;
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice FOR UPDATE;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'channel' - 'amount' <> '{}'::jsonb OR coalesce(p ->> 'channel', '') NOT IN ('qris','va','payment_link')
     OR p ? 'amount' AND (jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,12}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: charge' USING ERRCODE = '22023';
  END IF;
  c := public.payment_port_of(i.tenant_id);
  IF NOT public.payment_port_usable(c) OR NOT (p ->> 'channel') = ANY (c.channels) OR p ->> 'channel' = 'qris' AND NOT public.kasir_method_enabled('qris', clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: payment_port' USING ERRCODE = '55000';
  END IF;
  -- A replay of the same key, or a pending charge of the invoice: return it (no second charge).
  SELECT * INTO ch FROM public.payment_charges x WHERE x.tenant_id = i.tenant_id AND (x.command_key = p_key OR x.invoice_id = i.id AND x.state = 'pending')
   ORDER BY (x.command_key = p_key) DESC LIMIT 1;
  IF ch.id IS NOT NULL THEN
    IF ch.invoice_id <> i.id THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a charge with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('charge_id', ch.id, 'order_ref', ch.order_ref, 'external_id', ch.external_id, 'amount', ch.amount, 'expires_at', ch.expires_at,
      'channel', ch.channel, 'is_simulated', ch.is_simulated, 'state', ch.state, 'reused', true);
  END IF;
  IF i.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice %', i.state USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = i.tenant_id AND ap.type = 'invoice_void' AND ap.subject_id = i.id AND ap.state = 'pending') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: void_pending' USING ERRCODE = '55000';
  END IF;
  PERFORM 1 FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id ORDER BY l.id FOR UPDATE;
  v_out := public.kasir_payable(i.tenant_id, i.id); -- T-080: a pending discount line is not payable yet
  IF v_out = 0 AND public.kasir_outstanding(i.tenant_id, i.id) > 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: discount_pending' USING ERRCODE = '55000';
  END IF;
  v_amount := coalesce((p ->> 'amount')::bigint, v_out);
  IF v_amount < 1 OR v_amount > v_out THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: overpayment' USING ERRCODE = '22023';
  END IF;
  PERFORM public.promo_payment_check(i.tenant_id, i.id, jsonb_build_array(jsonb_build_object('method', p ->> 'channel', 'amount', v_amount))); -- q-market-2
  IF EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = i.tenant_id AND pk.invoice_id = i.id AND public.kasir_line_paid(pk.tenant_id, pk.invoice_line_id) = 0
               AND v_amount < pk.min_dp) THEN
    RAISE EXCEPTION 'ERR_MIN_DP_NOT_MET: min_dp' USING ERRCODE = 'P0422';
  END IF;
  v_hours := coalesce((public.setting_value_at('SET-14', NULL, clock_timestamp()) ->> 'link_jam')::integer, 24);
  INSERT INTO public.payment_charges (tenant_id, branch_id, invoice_id, config_id, provider, provider_account, environment, channel, amount, description,
                                      order_ref, external_id, expires_at, is_simulated, command_key, created_by, created_as)
  VALUES (i.tenant_id, i.branch_id, i.id, c.id, c.provider, c.provider_account, c.environment, p ->> 'channel', v_amount,
          public.payment_description(i.tenant_id, i.id), c.order_prefix || '-' || replace(public.uuid_generate_v7()::text, '-', ''),
          'mock_' || replace(public.uuid_generate_v7()::text, '-', ''), clock_timestamp() + make_interval(hours => v_hours), c.provider = 'mock',
          p_key, a.staff_id, a.role)
  RETURNING * INTO ch;
  SELECT array_agg(l.id ORDER BY l.id), array_agg(l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id) ORDER BY l.id)
    INTO v_ids, v_room FROM public.invoice_lines l
   WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id) > 0 AND NOT public.discount_pending(l.tenant_id, l.id);
  FOR v_alloc IN SELECT * FROM public.kasir_allocate_bill(i.tenant_id, v_amount, v_ids, v_room) LOOP
    INSERT INTO public.payment_charge_lines (tenant_id, branch_id, charge_id, invoice_line_id, amount) VALUES (i.tenant_id, i.branch_id, ch.id, v_alloc.line_id, v_alloc.amount);
  END LOOP;
  IF ch.is_simulated THEN
    INSERT INTO public.payment_mock_states (tenant_id, branch_id, charge_id, amount) VALUES (ch.tenant_id, ch.branch_id, ch.id, ch.amount);
  END IF;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (i.tenant_id, i.branch_id, 'PaymentChargeCreated', 'payment_charge', ch.id, a.staff_id, a.role, jsonb_build_object('charge_id', ch.id, 'invoice_id', i.id));
  PERFORM public.audit_append('money_correction', 'payment_charge', ch.id, 'success', 'payment_charge_created');
  RETURN jsonb_build_object('charge_id', ch.id, 'order_ref', ch.order_ref, 'external_id', ch.external_id, 'amount', ch.amount, 'expires_at', ch.expires_at,
    'channel', ch.channel, 'is_simulated', ch.is_simulated, 'state', ch.state, 'reused', false);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dispensings_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  k public.prescription_pickups;
  pi public.prescription_items;
  si public.stock_items;
  v_ids text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'dispensings are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'queued' OR NEW.prepared_at IS NOT NULL
       OR NEW.visit_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = NEW.tenant_id AND v.branch_id = NEW.branch_id AND v.id = NEW.visit_id AND v.closed_at IS NULL)
       OR NEW.visit_id IS NULL AND NOT EXISTS (
            SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
             WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.invoice_line_id AND i.branch_id = NEW.branch_id AND (i.counter OR i.visit_id IS NOT NULL OR public.invoice_has_package(l.tenant_id, i.id)) AND i.state = 'issued'
               AND i.patient_id IS NOT DISTINCT FROM NEW.patient_id) THEN
      RAISE EXCEPTION 'a dispensing opens queued on an open visit or an issued counter sale' USING ERRCODE = '42501';
    END IF;
    -- 0253: the first row of a sale without a visit. Billed from a pick-up it carries its prescription; anything else may not be a medicine that needs one, nor
    -- (from the clinic's own start date) a product without a group or a number.
    IF NEW.visit_id IS NULL AND NEW.part = 1 THEN
      v_ids := NULLIF(current_setting('app.rx_pickup', true), '');
      IF v_ids IS NOT NULL THEN
        SELECT x.* INTO k FROM public.prescription_pickups x JOIN public.prescription_items y ON y.tenant_id = x.tenant_id AND y.id = x.prescription_item_id
          JOIN public.prescriptions r ON r.tenant_id = x.tenant_id AND r.id = x.prescription_id
         WHERE x.tenant_id = NEW.tenant_id AND x.branch_id = NEW.branch_id AND x.id = ANY (v_ids::uuid[]) AND x.state = 'waiting' AND y.stock_item_id = NEW.stock_item_id AND x.quantity = NEW.quantity
           AND public.patient_canonical(r.tenant_id, r.patient_id) = public.patient_canonical(NEW.tenant_id, NEW.patient_id) ORDER BY x.id LIMIT 1 FOR UPDATE OF x;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pickup_closed' USING ERRCODE = '55000';
        END IF;
        SELECT * INTO pi FROM public.prescription_items x WHERE x.tenant_id = k.tenant_id AND x.id = k.prescription_item_id;
        NEW.prescription_item_id := pi.id;
        NEW.external_use := pi.external_use;
        NEW.supply_days := ceil(pi.supply_days * k.quantity / pi.quantity);
        UPDATE public.prescription_pickups SET state = 'billed', invoice_line_id = NEW.invoice_line_id, closed_by = (SELECT i.issued_by FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id
               AND l.invoice_id = i.id WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.invoice_line_id), closed_at = clock_timestamp() WHERE tenant_id = k.tenant_id AND id = k.id;
      ELSIF NEW.prescription_item_id IS NOT NULL THEN
        RAISE EXCEPTION 'a repeat is billed from its pick-up' USING ERRCODE = '42501';
      ELSE
        SELECT * INTO si FROM public.stock_items x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.stock_item_id;
        IF public.stock_item_needs_rx(si.tenant_id, NEW.branch_id, si.id, NEW.queued_at) THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: needs_prescription' USING ERRCODE = '22023';
        ELSIF public.pharmacy_rules_on(NEW.tenant_id, NEW.branch_id, NEW.queued_at) AND public.stock_item_incomplete(si) IS NOT NULL THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: product_incomplete' USING ERRCODE = '22023';
        END IF;
      END IF;
    -- 0328: a product chosen in a visit without a prescription; before, it was billed and paid first and refused at the hand-over
    ELSIF NEW.visit_id IS NOT NULL AND NEW.part = 1 AND NEW.prescription_item_id IS NULL AND public.stock_item_needs_rx(NEW.tenant_id, NEW.branch_id, NEW.stock_item_id, NEW.queued_at) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: needs_prescription' USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
  END IF;
  -- 0188: a refund of some of the units lowers a waiting dispensing; nothing else changes with it, and it never grows.
  -- 0253: so does a hand-over split in parts; the pharmacist fills in the days it lasts.
  IF OLD.state IN ('queued','prepared') AND NEW.quantity > 0 AND NEW.quantity <= OLD.quantity AND to_jsonb(NEW) <> to_jsonb(OLD)
     AND to_jsonb(NEW) - 'quantity' - 'supply_days' = to_jsonb(OLD) - 'quantity' - 'supply_days' THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.visit_id, NEW.patient_id, NEW.selection_item_id, NEW.prescription_item_id, NEW.invoice_line_id, NEW.stock_item_id, NEW.quantity,
      NEW.external_use, NEW.queued_at, NEW.part, NEW.supply_days)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.visit_id, OLD.patient_id, OLD.selection_item_id, OLD.prescription_item_id, OLD.invoice_line_id, OLD.stock_item_id, OLD.quantity,
      OLD.external_use, OLD.queued_at, OLD.part, OLD.supply_days)
     OR OLD.state IN ('handed','cancelled')
     OR NOT (OLD.state = 'queued' AND NEW.state IN ('prepared','cancelled') OR OLD.state = 'prepared' AND NEW.state IN ('handed','cancelled'))
     OR OLD.prepared_at IS NOT NULL AND (NEW.prepared_at, NEW.prepared_by, NEW.prepare_key, NEW.depot_id) IS DISTINCT FROM (OLD.prepared_at, OLD.prepared_by, OLD.prepare_key, OLD.depot_id) THEN
    RAISE EXCEPTION 'a dispensing moves queued → prepared → handed or cancelled, once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
