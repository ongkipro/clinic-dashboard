-- 0664_package_sale_stop: stop selling a package template and resume selling it, with who, when and why;
-- refuse any new sale, plan item, clinical request, package choice or promo code naming a stopped package;
-- omit stopped items from cashier package options, promo item pickers and promo offers.
-- Expand-only: one new table, five new functions, five insert triggers, three reader functions replaced from their newest bodies.
-- No existing data needs backfilling: no row for a package means it is on sale.

CREATE TABLE public.package_sale_switches (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  item_id uuid NOT NULL,
  version integer NOT NULL,
  on_sale boolean NOT NULL,
  reason text NOT NULL,
  changed_by uuid NOT NULL,
  changed_as text NOT NULL,
  changed_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT package_sale_switches_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT package_sale_switches_version_key UNIQUE (tenant_id, item_id, version),
  CONSTRAINT package_sale_switches_check CHECK (version >= 1 AND length(btrim(reason)) BETWEEN 3 AND 200 AND changed_as IN ('owner','admin_pusat','manager'))
);--> statement-breakpoint
ALTER TABLE public.package_sale_switches ADD CONSTRAINT package_sale_switches_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.package_sale_switches ADD CONSTRAINT package_sale_switches_item_fk FOREIGN KEY (tenant_id, item_id) REFERENCES public.catalog_items(tenant_id, id) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.package_sale_switches ADD CONSTRAINT package_sale_switches_changed_by_fk FOREIGN KEY (tenant_id, changed_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.package_sale_switches ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.package_sale_switches FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.package_sale_switches', 'tenant-shared', 'cashier', '{}', 'package_sale_set (src/modules/packages/on-sale)', 'none (catalog configuration)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES
  ('public.package_sale_switches', 'never');--> statement-breakpoint
CREATE TRIGGER package_sale_switches_no_truncate BEFORE TRUNCATE ON public.package_sale_switches FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.package_sale_switches ENABLE ALWAYS TRIGGER package_sale_switches_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.package_sale_switches_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'the package sale switch is insert-only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.catalog_items i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.item_id AND i.kind = 'package')
     OR NEW.version <> 1 + coalesce((SELECT max(x.version) FROM public.package_sale_switches x WHERE x.tenant_id = NEW.tenant_id AND x.item_id = NEW.item_id), 0) THEN
    RAISE EXCEPTION 'a package sale change is the next version of a package template' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_sale_switches_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER package_sale_switches_guard BEFORE INSERT OR UPDATE OR DELETE ON public.package_sale_switches FOR EACH ROW EXECUTE FUNCTION public.package_sale_switches_guard();--> statement-breakpoint
ALTER TABLE public.package_sale_switches ENABLE ALWAYS TRIGGER package_sale_switches_guard;--> statement-breakpoint

CREATE FUNCTION public.package_sale_stopped(p_tenant uuid, p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT NOT s.on_sale FROM public.package_sale_switches s
                    WHERE s.tenant_id = p_tenant AND s.item_id = p_item
                    ORDER BY s.version DESC LIMIT 1), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_sale_stopped(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.catalog_item_stopped(p_tenant uuid, p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.package_sale_stopped(p_tenant, p_item)
      OR EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = p_tenant AND si.catalog_item_id = p_item AND NOT si.active)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.catalog_item_stopped(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.catalog_stopped() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_detail boolean;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  v_detail := a.role IN ('owner','admin_pusat','manager');
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'item_id', ci.id,
      'version_id', cv.id,
      'kind', ci.kind,
      'since', CASE WHEN v_detail AND ci.kind = 'package' THEN sw.changed_at END,
      'by_name', CASE WHEN v_detail AND ci.kind = 'package' THEN st.display_name END,
      'reason', CASE WHEN v_detail AND ci.kind = 'package' THEN sw.reason END
    ) ORDER BY ci.id)
    FROM public.catalog_items ci
    LEFT JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
    LEFT JOIN LATERAL (
      SELECT s.changed_at, s.changed_by, s.reason
        FROM public.package_sale_switches s
       WHERE s.tenant_id = ci.tenant_id AND s.item_id = ci.id
       ORDER BY s.version DESC LIMIT 1
    ) sw ON ci.kind = 'package'
    LEFT JOIN public.staff st ON st.tenant_id = ci.tenant_id AND st.id = sw.changed_by
   WHERE ci.tenant_id = a.tenant_id AND public.catalog_item_stopped(ci.tenant_id, ci.id)
  ), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.catalog_stopped() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.catalog_stopped() TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.package_sale_set(p_item uuid, p_on_sale boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_now boolean;
  v_version integer;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','admin_pusat','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not change what is sold' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('configuration') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: configuration is not available now' USING ERRCODE = '42501';
  END IF;
  IF p_on_sale IS NULL OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: sale_reason' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.catalog_items i WHERE i.tenant_id = a.tenant_id AND i.id = p_item AND i.kind = 'package') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: package not found' USING ERRCODE = 'P0002';
  END IF;
  v_now := NOT public.package_sale_stopped(a.tenant_id, p_item);
  IF v_now = p_on_sale THEN
    RETURN jsonb_build_object('on_sale', p_on_sale, 'changed', false);
  END IF;
  -- also while the platform is switched off: switching it on again would sell a stopped package there
  IF NOT p_on_sale AND EXISTS (SELECT 1 FROM public.platform_offers o WHERE o.tenant_id = a.tenant_id AND o.item_id = p_item AND o.active) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: package_on_platform' USING ERRCODE = '55000';
  END IF;
  v_version := 1 + coalesce((SELECT max(x.version) FROM public.package_sale_switches x WHERE x.tenant_id = a.tenant_id AND x.item_id = p_item), 0);
  INSERT INTO public.package_sale_switches (tenant_id, item_id, version, on_sale, reason, changed_by, changed_as)
  VALUES (a.tenant_id, p_item, v_version, p_on_sale, btrim(p_reason), a.staff_id, a.role);
  PERFORM public.audit_append('settings_change', 'catalog_item', p_item, 'success',
    CASE WHEN p_on_sale THEN 'package_sale_resumed' ELSE 'package_sale_stopped' END);
  RETURN jsonb_build_object('on_sale', p_on_sale, 'changed', true, 'version', v_version);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_sale_set(uuid, boolean, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_sale_set(uuid, boolean, text) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.package_sale_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_items uuid[];
BEGIN
  IF TG_TABLE_NAME = 'promo_code_versions' THEN
    v_items := NEW.item_ids || NEW.with_item_ids;
  ELSIF TG_TABLE_NAME IN ('invoice_lines', 'visit_package_choices') THEN
    v_items := ARRAY[NEW.item_id];
  ELSIF TG_TABLE_NAME IN ('plan_items', 'clinical_requests') THEN
    SELECT ARRAY[cv.item_id] INTO v_items
      FROM public.catalog_versions cv
     WHERE cv.tenant_id = NEW.tenant_id AND cv.id = NEW.catalog_version_id;
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(coalesce(v_items, '{}'::uuid[])) x WHERE public.package_sale_stopped(NEW.tenant_id, x)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: package_not_sold_now' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_sale_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER invoice_lines_package_sale BEFORE INSERT ON public.invoice_lines FOR EACH ROW EXECUTE FUNCTION public.package_sale_guard();--> statement-breakpoint
ALTER TABLE public.invoice_lines ENABLE ALWAYS TRIGGER invoice_lines_package_sale;--> statement-breakpoint
CREATE TRIGGER plan_items_package_sale BEFORE INSERT ON public.plan_items FOR EACH ROW EXECUTE FUNCTION public.package_sale_guard();--> statement-breakpoint
ALTER TABLE public.plan_items ENABLE ALWAYS TRIGGER plan_items_package_sale;--> statement-breakpoint
CREATE TRIGGER clinical_requests_package_sale BEFORE INSERT ON public.clinical_requests FOR EACH ROW EXECUTE FUNCTION public.package_sale_guard();--> statement-breakpoint
ALTER TABLE public.clinical_requests ENABLE ALWAYS TRIGGER clinical_requests_package_sale;--> statement-breakpoint
CREATE TRIGGER visit_package_choices_package_sale BEFORE INSERT ON public.visit_package_choices FOR EACH ROW EXECUTE FUNCTION public.package_sale_guard();--> statement-breakpoint
ALTER TABLE public.visit_package_choices ENABLE ALWAYS TRIGGER visit_package_choices_package_sale;--> statement-breakpoint
CREATE TRIGGER promo_code_versions_package_sale BEFORE INSERT ON public.promo_code_versions FOR EACH ROW EXECUTE FUNCTION public.package_sale_guard();--> statement-breakpoint
ALTER TABLE public.promo_code_versions ENABLE ALWAYS TRIGGER promo_code_versions_package_sale;--> statement-breakpoint

-- kasir_patient_sale_options: newest body from 0277_deposit_hold_terms.sql:638; omit stopped packages.
CREATE OR REPLACE FUNCTION public.kasir_patient_sale_options(p_branch uuid, p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  v_patient uuid;
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT public.patient_canonical(p.tenant_id, p.id) INTO v_patient FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient;
  IF v_patient IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'packages', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', i.id, 'name', v.name, 'price', public.catalog_branch_price(i.id, a.branch_id, clock_timestamp()))
                                           ORDER BY v.name, i.id)
        FROM public.catalog_items i JOIN public.catalog_versions v ON v.tenant_id = i.tenant_id AND v.item_id = i.id AND v.state = 'active'
       WHERE i.tenant_id = a.tenant_id AND i.kind = 'package' AND NOT public.package_sale_stopped(i.tenant_id, i.id)), '[]'::jsonb),
    'dp_due', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ap.id, 'starts_at', ap.starts_at, 'name', v.name, 'amount', v.booking_dp_amount) ORDER BY ap.starts_at, ap.id)
        FROM public.appointments ap JOIN public.catalog_versions v ON v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id
       WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = a.branch_id AND public.patient_canonical(ap.tenant_id, ap.patient_id) = v_patient
         AND ap.state IN ('held','booked','confirmed') AND (ap.state <> 'held' OR ap.hold_until > clock_timestamp()) AND public.appointment_deposit_asked(ap, v)
         AND (public.deposit_setting(a.branch_id, clock_timestamp())).enabled
         AND NOT EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id)), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- promo_items: newest body from 0327_promo_terms.sql:736; omit stopped items.
CREATE OR REPLACE FUNCTION public.promo_items() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('owner','admin_pusat','marketing') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not manage promo codes' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', ci.id, 'name', cv.name, 'kind', ci.kind) ORDER BY cv.name, ci.id)
                     FROM public.catalog_items ci JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
                    WHERE ci.tenant_id = a.tenant_id AND ci.kind IN ('service','product','package') AND NOT public.item_is_medicine(ci.tenant_id, ci.id)
                      AND NOT public.catalog_item_stopped(ci.tenant_id, ci.id)), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- promo_offers: newest body from 0529_platform_vouchers.sql:2023; omit stopped item names, and codes whose named items, or whose items for the same bill, are all stopped.
CREATE OR REPLACE FUNCTION public.promo_offers(p_branch uuid, p_patient uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_patient uuid;
  v_at timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('owner','admin_pusat','marketing','manager','finance','fo_cashier','central_cs','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read promo codes' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_patient IS NOT NULL THEN
    IF NOT a.role IN ('owner','manager','finance','fo_cashier') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the cashier' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
    END IF;
    v_patient := public.patient_canonical(a.tenant_id, p_patient);
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('voucher', c.patient_id IS NOT NULL, 'member', (SELECT l.name FROM public.member_levels l WHERE l.tenant_id = c.tenant_id AND l.promo_id = c.id), 'platform', (SELECT x.name FROM public.voucher_platforms x WHERE x.tenant_id = c.tenant_id AND x.id = c.platform_id), 'offer', (SELECT x.name FROM public.platform_offers x WHERE x.tenant_id = c.tenant_id AND x.promo_id = c.id), 'cap_pct', v.cap_pct, 'code', c.code, 'left', c.quota - c.used, 'valid_to', CASE WHEN c.member THEN (SELECT m.ends_on FROM public.member_now(a.tenant_id, v_patient, public.promo_branch_date(a.tenant_id, p_branch, v_at)) m) ELSE v.valid_to END, 'discount_kind', v.discount_kind, 'discount_value', v.discount_value,
      'max_discount', v.max_discount, 'per_patient_limit', v.per_patient_limit, 'min_spend', v.min_spend, 'pay_method', v.pay_method, 'pay_bank', v.pay_bank, 'birthday_month', v.birthday_month,
      'on_days', v.on_days, 'from_time', to_char(v.from_time, 'HH24:MI'), 'to_time', to_char(v.to_time, 'HH24:MI'), 'runs_now', public.promo_runs_now(v, p_branch, v_at), 'first_time', v.first_time, 'min_items', v.min_items,
      'had', CASE WHEN v.first_time AND v_patient IS NOT NULL THEN (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM unnest(v.item_ids) x WHERE public.promo_had_before(a.tenant_id, v_patient, x)) END,
      'with_item_ids', v.with_item_ids, 'with_items', (SELECT jsonb_agg(cv.name ORDER BY cv.name) FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.item_id = ANY (v.with_item_ids) AND cv.state = 'active' AND NOT public.catalog_item_stopped(cv.tenant_id, cv.item_id)),
      'item_ids', CASE WHEN c.member AND cardinality(v.item_ids) = 0 THEN (SELECT coalesce(jsonb_agg(ci.id), '[]'::jsonb) FROM public.catalog_items ci WHERE ci.tenant_id = c.tenant_id AND ci.kind = 'service')
                       WHEN c.patient_id IS NULL THEN to_jsonb(v.item_ids)
                       ELSE (SELECT coalesce(jsonb_agg(ci.id), '[]'::jsonb) FROM public.catalog_items ci WHERE ci.tenant_id = c.tenant_id AND ci.kind <> 'material' AND NOT public.item_is_medicine(ci.tenant_id, ci.id)) END,
      'items', (SELECT jsonb_agg(cv.name ORDER BY cv.name) FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.item_id = ANY (v.item_ids) AND cv.state = 'active' AND NOT public.catalog_item_stopped(cv.tenant_id, cv.item_id)),
      'refusal', CASE WHEN v_patient IS NULL THEN NULL
                      WHEN v.per_patient_limit IS NOT NULL AND (SELECT count(*) FROM public.promo_usages u WHERE u.tenant_id = c.tenant_id AND u.promo_id = c.id AND u.state IN ('reserved','consumed')
                             AND public.patient_canonical(u.tenant_id, u.patient_id) = v_patient) >= v.per_patient_limit THEN 'promo_patient_limit'
                      WHEN v.birthday_month THEN public.promo_birthday_refusal(a.tenant_id, v_patient, p_branch, v_at) END) ORDER BY c.member DESC, (c.patient_id IS NULL), v.valid_to, c.code)
    FROM public.promo_codes c
    CROSS JOIN LATERAL (SELECT x.* FROM public.promo_code_versions x WHERE x.tenant_id = c.tenant_id AND x.promo_id = c.id ORDER BY x.version DESC LIMIT 1) v
   WHERE c.tenant_id = a.tenant_id AND (c.patient_id IS NULL OR v_patient IS NOT NULL AND public.voucher_for_patient(c.tenant_id, c.patient_id, v_patient))
     AND (NOT c.member OR v_patient IS NOT NULL AND EXISTS (SELECT 1 FROM public.member_now(a.tenant_id, v_patient, public.promo_branch_date(a.tenant_id, p_branch, v_at)) m JOIN public.member_levels l ON l.tenant_id = m.tenant_id AND l.id = m.level_id WHERE l.promo_id = c.id))
     AND (c.platform_id IS NULL OR EXISTS (SELECT 1 FROM public.voucher_platforms x WHERE x.tenant_id = c.tenant_id AND x.id = c.platform_id AND x.active))
     AND c.active AND c.used < c.quota AND public.promo_branch_date(a.tenant_id, p_branch, v_at) BETWEEN v.valid_from AND v.valid_to
     AND (cardinality(v.branch_ids) = 0 OR p_branch = ANY (v.branch_ids))
     AND (cardinality(v.item_ids) = 0 OR EXISTS (SELECT 1 FROM unnest(v.item_ids) x WHERE NOT public.catalog_item_stopped(c.tenant_id, x)))
     AND (cardinality(v.with_item_ids) = 0 OR EXISTS (SELECT 1 FROM unnest(v.with_item_ids) x WHERE NOT public.catalog_item_stopped(c.tenant_id, x)))), '[]'::jsonb);
END
$$;
