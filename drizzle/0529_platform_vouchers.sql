-- 0529_platform_vouchers: wmoney (MF-6)
-- MF-6, R3 money, REVIEW_REQUIRED. Expand-only. Voucher Platform: a patient paid a platform (Traveloka, Shopee, ...) and shows a code. The code pays at Kasir as the way "voucher",
-- on the pattern of paylater (0336): it waits in Kliring until finance records the payout with its fee, and it goes back only through the platform. An offer names the treatment and the
-- price there; that price is a promo code of its own that asks for this way of paying, so the bill gets it without a discount typed by hand and "one discount per line" holds.
-- Off until the owner switches a platform on.
ALTER TABLE public.payments DROP CONSTRAINT payments_check, ADD CONSTRAINT payments_check CHECK ((seq BETWEEN 1 AND 6 OR reverses_payment_id IS NOT NULL AND seq BETWEEN 7 AND 12) AND method = ANY (ARRAY['cash','edc','transfer','qris','qris_manual','va','payment_link','balance','paylater','voucher']) AND environment IN ('production','staging','demo','local')
  AND CASE WHEN reverses_payment_id IS NULL THEN amount BETWEEN 1 AND 1000000000000 AND (method = 'cash') = (cash_tendered IS NOT NULL)
           ELSE amount BETWEEN -1000000000000 AND -1 AND seq >= 7 AND cash_tendered IS NULL AND details IS NULL AND charge_id IS NULL AND NOT is_simulated END
  AND num_nonnulls(cash_tendered, change_given) IN (0, 2) AND (cash_tendered IS NULL OR cash_tendered >= amount AND cash_tendered <= 1000000000000 AND change_given = cash_tendered - amount)
  AND (details IS NULL OR jsonb_typeof(details) = 'object') AND (provider IS NULL OR length(provider) BETWEEN 1 AND 40) AND (provider_account IS NULL OR length(provider_account) BETWEEN 1 AND 80)
  AND received_as IN ('owner','manager','fo_cashier','finance') AND reference_use BETWEEN 1 AND 1000);--> statement-breakpoint
ALTER TABLE public.payment_allocations DROP CONSTRAINT payment_allocations_check, ADD CONSTRAINT payment_allocations_check CHECK (num_nonnulls(invoice_line_id, top_up_id, booking_deposit_id, receivable_id) = 1
  AND (amount BETWEEN 1 AND 1000000000000 AND vat_portion BETWEEN 0 AND amount OR amount BETWEEN -1000000000000 AND -1 AND vat_portion BETWEEN amount AND 0 AND invoice_line_id IS NOT NULL)
  AND method = ANY (ARRAY['cash','edc','transfer','qris','qris_manual','va','payment_link','balance','paylater','voucher']) AND environment IN ('production','staging','demo','local'));--> statement-breakpoint
ALTER TABLE public.cash_shift_count_lines DROP CONSTRAINT cash_shift_count_lines_check, ADD CONSTRAINT cash_shift_count_lines_check CHECK (method = ANY (ARRAY['cash','edc','transfer','qris','qris_manual','va','payment_link','balance','paylater','voucher']) AND payments >= 0 AND received >= 0 AND paid_out >= 0 AND (method = 'cash' OR paid_out = 0) AND (method = 'cash') = (counted IS NOT NULL));--> statement-breakpoint
ALTER TABLE public.gateway_settlements DROP CONSTRAINT gateway_settlements_check, ADD CONSTRAINT gateway_settlements_check CHECK (method IN ('edc','qris','qris_manual','va','payment_link','paylater','voucher') AND gross BETWEEN 1 AND 1000000000000 AND received BETWEEN 1 AND gross
  AND length(btrim(reference)) BETWEEN 3 AND 80 AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND recorded_as = 'finance');--> statement-breakpoint
ALTER TABLE public.payments ADD CONSTRAINT payments_voucher_check CHECK (method <> 'voucher' OR reverses_payment_id IS NOT NULL OR length(coalesce(details ->> 'provider', '')) BETWEEN 2 AND 30
  AND coalesce(details ->> 'reference', '') ~ '^[A-Za-z0-9][A-Za-z0-9_./-]{3,59}$' AND coalesce(details - 'provider' - 'reference' = '{}'::jsonb, false) AND charge_id IS NULL AND NOT is_simulated);--> statement-breakpoint
CREATE UNIQUE INDEX payments_voucher_reference_key ON public.payments (tenant_id, upper(details ->> 'provider'), upper(details ->> 'reference'), reference_use) WHERE method = 'voucher' AND reverses_payment_id IS NULL;--> statement-breakpoint
ALTER TABLE public.refunds DROP CONSTRAINT refunds_check, ADD CONSTRAINT refunds_check CHECK (amount BETWEEN 1 AND 1000000000000 AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND (pay_key IS NULL OR pay_key ~ '^[A-Za-z0-9_.:-]{8,128}$')
  AND destination IN ('balance','cash') AND state IN ('requested','approved','paid','failed') AND vat_reversed BETWEEN 0 AND amount AND (returned_quantity IS NULL OR returned_quantity BETWEEN 1 AND 10000)
  AND length(btrim(reason)) BETWEEN 3 AND 500 AND requested_as IN ('owner','manager','fo_cashier','finance') AND (cause IS NULL OR cause IN ('clinic','doctor','patient'))
  AND (cause IS NULL) = (kind IS NULL) AND (kind IS NULL OR kind IN ('undelivered','returned','goodwill','harm','balance')) AND coalesce(kind = 'harm', false) = (complaint_id IS NOT NULL)
  AND coalesce(kind = 'balance', false) = (invoice_line_id IS NULL) AND (invoice_id IS NULL) = (invoice_line_id IS NULL)
  AND (kind IS DISTINCT FROM 'balance' OR destination = 'cash' AND returned_quantity IS NULL AND NOT delivered AND vat_reversed = 0)
  AND (goods_left IS NULL OR returned_quantity IS NOT NULL) AND (destination = 'balance' OR approval_id IS NOT NULL) AND (approval_id IS NOT NULL OR state = 'paid')
  AND (destination = 'cash' OR state <> 'approved') AND (cause IS NOT NULL OR (destination = 'cash') = (approval_id IS NOT NULL)) AND (state = 'paid') = (paid_at IS NOT NULL)
  AND (state = 'paid' AND kind IS DISTINCT FROM 'balance') = (balance_entry_id IS NOT NULL) AND (state = 'paid' AND destination = 'cash') = (cash_entry_id IS NOT NULL)
  AND (state = 'paid' AND destination = 'cash') = (paid_method IS NOT NULL) AND (paid_method IS NULL OR paid_method IN ('cash','transfer','paylater','voucher') OR paid_method = 'split' AND cause IS NOT NULL)
  AND (cause IS NOT NULL AND paid_method IS NOT NULL) = (paid_cash IS NOT NULL)
  AND (paid_cash IS NULL OR paid_cash >= 0 AND paid_cash <= amount AND (paid_method IN ('transfer','paylater','voucher')) = (paid_cash = 0))
  AND (paid_details IS NULL OR paid_method IN ('transfer','split','paylater','voucher') AND jsonb_typeof(paid_details) = 'object')
  AND (state = 'failed') = (failure_code IS NOT NULL) AND (failure_code IS NULL OR failure_code ~ '^[a-z_]{3,40}$') AND (paid_as IS NULL OR paid_as IN ('owner','manager','fo_cashier','finance')));--> statement-breakpoint
ALTER TABLE public.refunds DROP CONSTRAINT refunds_paylater_check, ADD CONSTRAINT refunds_paylater_check CHECK (paid_method IS NULL OR (paid_method IN ('paylater','voucher')) = coalesce(by_paylater, false));--> statement-breakpoint
ALTER TABLE public.promo_code_versions DROP CONSTRAINT promo_code_versions_terms_check, ADD CONSTRAINT promo_code_versions_terms_check CHECK ((min_spend IS NULL OR min_spend BETWEEN 1 AND 1000000000000) AND (pay_method IS NULL OR pay_method IN ('edc','qris','voucher')) AND (pay_bank IS NULL OR pay_method IN ('edc','voucher') AND length(btrim(pay_bank)) BETWEEN 2 AND 40) AND (pay_method IS DISTINCT FROM 'voucher' OR pay_bank IS NOT NULL));--> statement-breakpoint
CREATE TABLE public.voucher_platforms (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  name text NOT NULL,
  active boolean DEFAULT true NOT NULL,
  command_key text NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT voucher_platforms_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT voucher_platforms_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT voucher_platforms_check CHECK (name = btrim(name) AND length(name) BETWEEN 2 AND 30 AND command_key ~ '^[A-Za-z0-9_.:-]{8,120}$')
);--> statement-breakpoint
CREATE UNIQUE INDEX voucher_platforms_name_key ON public.voucher_platforms USING btree (tenant_id, upper(name));--> statement-breakpoint
ALTER TABLE public.promo_codes ADD COLUMN platform_id uuid;--> statement-breakpoint
ALTER TABLE public.promo_codes ADD CONSTRAINT promo_codes_platform_fk FOREIGN KEY (tenant_id, platform_id) REFERENCES public.voucher_platforms(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.promo_codes ADD CONSTRAINT promo_codes_platform_check CHECK (platform_id IS NULL OR patient_id IS NULL AND NOT member);--> statement-breakpoint
CREATE TABLE public.platform_offers (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  platform_id uuid NOT NULL,
  promo_id uuid NOT NULL,
  name text NOT NULL,
  item_id uuid NOT NULL,
  price bigint NOT NULL,
  active boolean DEFAULT true NOT NULL,
  ended_by uuid,
  ended_at timestamptz,
  command_key text NOT NULL,
  created_by uuid NOT NULL,
  created_as text NOT NULL,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT platform_offers_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT platform_offers_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT platform_offers_promo_key UNIQUE (tenant_id, promo_id),
  CONSTRAINT platform_offers_check CHECK (length(btrim(name)) BETWEEN 3 AND 120 AND price BETWEEN 1 AND 1000000000000 AND active = (ended_at IS NULL) AND active = (ended_by IS NULL)
    AND created_as IN ('owner','admin_pusat','marketing') AND command_key ~ '^[A-Za-z0-9_.:-]{8,120}$')
);--> statement-breakpoint
ALTER TABLE public.voucher_platforms ADD CONSTRAINT voucher_platforms_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.voucher_platforms ADD CONSTRAINT voucher_platforms_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.platform_offers ADD CONSTRAINT platform_offers_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.platform_offers ADD CONSTRAINT platform_offers_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.platform_offers ADD CONSTRAINT platform_offers_platform_fk FOREIGN KEY (tenant_id, platform_id) REFERENCES public.voucher_platforms(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.platform_offers ADD CONSTRAINT platform_offers_promo_fk FOREIGN KEY (tenant_id, promo_id) REFERENCES public.promo_codes(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.platform_offers ADD CONSTRAINT platform_offers_item_fk FOREIGN KEY (tenant_id, item_id) REFERENCES public.catalog_items(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.platform_offers ADD CONSTRAINT platform_offers_ended_by_fk FOREIGN KEY (tenant_id, ended_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX platform_offers_platform_idx ON public.platform_offers USING btree (tenant_id, platform_id);--> statement-breakpoint
ALTER TABLE public.voucher_platforms ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY voucher_platforms_read ON public.voucher_platforms FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.stock_member_now(tenant_id) AND public.app_role_in(ARRAY['owner','admin_pusat','marketing','finance','auditor','manager','fo_cashier']));--> statement-breakpoint
GRANT SELECT ON public.voucher_platforms TO clinic_app;--> statement-breakpoint
CREATE POLICY voucher_platforms_operator_read ON public.voucher_platforms FOR SELECT TO clinic_operator USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.voucher_platforms', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.voucher_platforms TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics)
SELECT 'public.voucher_platforms', s.policy_kind, s.owning_module, s.reader_roles, 'voucher_platform_add, voucher_platform_switch', 'Clinic-wide: a platform holds at every branch'
  FROM public.scope_map s WHERE s.table_name = 'public.promo_codes';--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.voucher_platforms', 'never');--> statement-breakpoint
CREATE TRIGGER voucher_platforms_no_truncate BEFORE TRUNCATE ON public.voucher_platforms FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.voucher_platforms ENABLE ALWAYS TRIGGER voucher_platforms_no_truncate;--> statement-breakpoint
ALTER TABLE public.platform_offers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY platform_offers_read ON public.platform_offers FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.stock_member_now(tenant_id) AND public.app_role_in(ARRAY['owner','admin_pusat','marketing','finance','auditor','manager','fo_cashier']));--> statement-breakpoint
GRANT SELECT ON public.platform_offers TO clinic_app;--> statement-breakpoint
CREATE POLICY platform_offers_operator_read ON public.platform_offers FOR SELECT TO clinic_operator USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.platform_offers', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.platform_offers TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics)
SELECT 'public.platform_offers', s.policy_kind, s.owning_module, s.reader_roles, 'platform_offer_create, platform_offer_end', 'Clinic-wide: an offer holds at every branch. Names no patient'
  FROM public.scope_map s WHERE s.table_name = 'public.promo_codes';--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.platform_offers', 'never');--> statement-breakpoint
CREATE TRIGGER platform_offers_no_truncate BEFORE TRUNCATE ON public.platform_offers FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.platform_offers ENABLE ALWAYS TRIGGER platform_offers_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.voucher_rows_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- a platform is switched on and off; an offer only ends
  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) - 'active' - 'ended_at' - 'ended_by' = to_jsonb(OLD) - 'active' - 'ended_at' - 'ended_by' AND (TG_TABLE_NAME = 'voucher_platforms' OR OLD.active AND NOT NEW.active) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a platform and an offer keep their terms' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
CREATE TRIGGER voucher_platforms_guard BEFORE UPDATE OR DELETE ON public.voucher_platforms FOR EACH ROW EXECUTE FUNCTION public.voucher_rows_guard();--> statement-breakpoint
ALTER TABLE public.voucher_platforms ENABLE ALWAYS TRIGGER voucher_platforms_guard;--> statement-breakpoint
CREATE TRIGGER platform_offers_guard BEFORE UPDATE OR DELETE ON public.platform_offers FOR EACH ROW EXECUTE FUNCTION public.voucher_rows_guard();--> statement-breakpoint
ALTER TABLE public.platform_offers ENABLE ALWAYS TRIGGER platform_offers_guard;--> statement-breakpoint
CREATE FUNCTION public.voucher_platform_add(p_key text, p_name text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.voucher_platforms;
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner switches a platform' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('configuration') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: configuration is not available now' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.voucher_platforms x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v.id IS NOT NULL THEN
    RETURN v.id;
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,120}$' OR v_name !~ '^[A-Za-z0-9][A-Za-z0-9 .&+-]{1,29}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: platform_name' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.voucher_platforms x WHERE x.tenant_id = a.tenant_id AND upper(x.name) = upper(v_name)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: platform_exists' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.voucher_platforms (tenant_id, name, command_key, created_by) VALUES (a.tenant_id, v_name, p_key, a.staff_id) RETURNING * INTO v;
  PERFORM public.audit_append('settings_change', 'voucher_platform', v.id, 'success', 'voucher_platform_on');
  RETURN v.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.voucher_platform_add(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.voucher_platform_add(text, text) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.voucher_platform_switch(p_platform uuid, p_active boolean) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.voucher_platforms;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner switches a platform' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('configuration') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: configuration is not available now' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.voucher_platforms x WHERE x.tenant_id = a.tenant_id AND x.id = p_platform FOR UPDATE;
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: platform not found' USING ERRCODE = 'P0002';
  END IF;
  IF v.active <> coalesce(p_active, v.active) THEN
    UPDATE public.voucher_platforms SET active = p_active WHERE tenant_id = v.tenant_id AND id = v.id;
    PERFORM public.audit_append('settings_change', 'voucher_platform', v.id, 'success', CASE WHEN p_active THEN 'voucher_platform_on' ELSE 'voucher_platform_off' END);
  END IF;
  RETURN coalesce(p_active, v.active);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.voucher_platform_switch(uuid, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.voucher_platform_switch(uuid, boolean) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.platform_offer_create(p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.promo_actor();
  v public.voucher_platforms;
  v_id uuid;
  v_promo uuid;
  v_item uuid;
  v_code text;
BEGIN
  SELECT x.id INTO v_id FROM public.platform_offers x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'platform_id' - 'name' - 'item_id' - 'price' <> '{}'::jsonb OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,120}$'
     OR length(btrim(coalesce(p ->> 'name', ''))) NOT BETWEEN 3 AND 120 OR jsonb_typeof(p -> 'price') IS DISTINCT FROM 'number' OR (p ->> 'price') !~ '^[1-9]\d{0,11}$'
     OR coalesce(p ->> 'platform_id', '') !~ '^[0-9a-fA-F-]{36}$' OR coalesce(p ->> 'item_id', '') !~ '^[0-9a-fA-F-]{36}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: platform_offer' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v FROM public.voucher_platforms x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'platform_id')::uuid FOR UPDATE;
  v_item := (p ->> 'item_id')::uuid;
  IF v.id IS NULL OR NOT EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = a.tenant_id AND ci.id = v_item AND ci.kind IN ('service','package')) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: platform or treatment' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.platform_offers x WHERE x.tenant_id = a.tenant_id AND x.platform_id = v.id AND x.item_id = v_item AND x.price = (p ->> 'price')::bigint AND x.active) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: platform_offer_exists' USING ERRCODE = '55000';
  END IF;
  LOOP -- readable on the bill: V-TRAVELOKA-3F2A
    v_code := 'V-' || left(coalesce(nullif(regexp_replace(upper(v.name), '[^A-Z0-9]', '', 'g'), ''), 'PLATFORM'), 12) || '-' || upper(substr(md5(public.uuid_generate_v7()::text || random()::text), 1, 5));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.promo_codes c WHERE c.tenant_id = a.tenant_id AND c.code = v_code);
  END LOOP;
  INSERT INTO public.promo_codes (tenant_id, code, quota, platform_id, command_key, created_by, created_as) VALUES (a.tenant_id, v_code, 1000000, v.id, p_key || ':offer', a.staff_id, a.role) RETURNING id INTO v_promo;
  INSERT INTO public.promo_code_versions (tenant_id, promo_id, version, valid_from, valid_to, discount_kind, discount_value, item_ids, branch_ids, pay_method, pay_bank, command_key, created_by, created_as)
  VALUES (a.tenant_id, v_promo, 1, (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date - 1, '2099-12-31', 'price', (p ->> 'price')::bigint, ARRAY[v_item], '{}', 'voucher', v.name, p_key || ':o1', a.staff_id, a.role);
  INSERT INTO public.platform_offers (tenant_id, platform_id, promo_id, name, item_id, price, command_key, created_by, created_as)
  VALUES (a.tenant_id, v.id, v_promo, btrim(p ->> 'name'), v_item, (p ->> 'price')::bigint, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'promo_code', v_promo, 'success', 'platform_offer_created');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.platform_offer_create(text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.platform_offer_create(text, jsonb) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.platform_offer_end(p_offer uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.promo_actor();
  o public.platform_offers;
BEGIN
  SELECT * INTO o FROM public.platform_offers x WHERE x.tenant_id = a.tenant_id AND x.id = p_offer FOR UPDATE;
  IF o.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: offer not found' USING ERRCODE = 'P0002';
  END IF;
  IF o.active THEN -- pressed twice stays one
    UPDATE public.platform_offers SET active = false, ended_at = clock_timestamp(), ended_by = a.staff_id WHERE tenant_id = o.tenant_id AND id = o.id;
    UPDATE public.promo_codes SET active = false WHERE tenant_id = o.tenant_id AND id = o.promo_id;
    PERFORM public.audit_append('settings_change', 'promo_code', o.promo_id, 'success', 'platform_offer_ended');
  END IF;
  RETURN o.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.platform_offer_end(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.platform_offer_end(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.voucher_platforms_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','marketing','manager','finance','fo_cashier','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read platforms' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'active', v.active,
      'offers', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'item_id', f.item_id, 'price', f.price, 'active', f.active, 'code', c.code,
                        'item', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = f.tenant_id AND cv.item_id = f.item_id AND cv.state = 'active' ORDER BY cv.version DESC LIMIT 1),
                        'used', (SELECT count(*) FROM public.promo_usages u WHERE u.tenant_id = f.tenant_id AND u.promo_id = f.promo_id AND u.state = 'consumed')) ORDER BY f.active DESC, f.name, f.id), '[]'::jsonb)
                   FROM public.platform_offers f JOIN public.promo_codes c ON c.tenant_id = f.tenant_id AND c.id = f.promo_id WHERE f.tenant_id = v.tenant_id AND f.platform_id = v.id)) ORDER BY v.active DESC, v.name)
    FROM public.voucher_platforms v WHERE v.tenant_id = a.tenant_id), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.voucher_platforms_list() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.voucher_platforms_list() TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.voucher_lines(p_tenant uuid, p_invoice uuid, p_platform text) RETURNS TABLE(id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- the items of this bill whose price is the one of that platform
  SELECT u.invoice_line_id FROM public.promo_usages u JOIN public.promo_codes c ON c.tenant_id = u.tenant_id AND c.id = u.promo_id JOIN public.voucher_platforms v ON v.tenant_id = c.tenant_id AND v.id = c.platform_id
   WHERE u.tenant_id = p_tenant AND u.invoice_id = p_invoice AND u.state IN ('reserved','consumed') AND upper(v.name) = upper(p_platform)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.voucher_lines(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.voucher_bill_refusal(p_tenant uuid, p_invoice uuid, p_tenders jsonb) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- NULL = fine. A voucher pays the item of its offer and no other one; without an offer on the bill it pays like any other way.
  WITH t AS (SELECT upper(x #>> '{details,provider}') AS platform, sum((x ->> 'amount')::bigint) AS amount FROM jsonb_array_elements(p_tenders) x WHERE x ->> 'method' = 'voucher' GROUP BY 1)
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM t) THEN NULL
    WHEN EXISTS (SELECT 1 FROM t WHERE NOT EXISTS (SELECT 1 FROM public.voucher_platforms v WHERE v.tenant_id = p_tenant AND upper(v.name) = t.platform AND v.active)) THEN 'voucher_platform'
    -- the way back of one item is one provider
    WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(p_tenders) x WHERE x ->> 'method' = 'paylater')
      OR EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.invoice_id = p_invoice AND y.method = 'paylater' AND NOT public.payment_is_cancelled(y.tenant_id, y.id)) THEN 'voucher_with_paylater'
    WHEN EXISTS (SELECT 1 FROM t JOIN LATERAL (SELECT sum(greatest(0, l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id))) AS room
                   FROM public.voucher_lines(p_tenant, p_invoice, t.platform) k JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = k.id) o ON o.room IS NOT NULL WHERE t.amount > o.room) THEN 'voucher_amount' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.voucher_bill_refusal(uuid, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.provider_method(p_tenant uuid, p_line uuid, p_patient uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- by which provider money goes back (refunds.by_paylater): the platform of a voucher, or a paylater. One item never has both (voucher_bill_refusal).
  -- lazy: Saldo that holds the money of both says paylater; split it per entry when a clinic meets that
  SELECT CASE WHEN p_line IS NOT NULL THEN CASE WHEN EXISTS (SELECT 1 FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.invoice_line_id = p_line AND al.method = 'voucher') THEN 'voucher' ELSE 'paylater' END
              WHEN EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.method = 'paylater' AND NOT y.is_simulated
                             AND y.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))) THEN 'paylater' ELSE 'voucher' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.provider_method(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.kasir_method_enabled(p_method text, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_method = 'voucher' THEN EXISTS (SELECT 1 FROM public.voucher_platforms v WHERE v.tenant_id = public.app_tenant_id() AND v.active) ELSE coalesce((public.setting_value_at('SET-14', NULL, p_at) -> 'metode') ?
    CASE p_method WHEN 'cash' THEN 'tunai' WHEN 'edc' THEN 'edc' WHEN 'transfer' THEN 'transfer' WHEN 'qris' THEN 'qris' WHEN 'qris_manual' THEN 'qris' WHEN 'balance' THEN 'saldo' WHEN 'paylater' THEN 'paylater' ELSE '-' END, false) END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.tender_reference_refusal(p_tenant uuid, p_method text, p_details jsonb) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_method = 'qris_manual' AND (jsonb_typeof(p_details) IS DISTINCT FROM 'object' OR p_details - 'reference' <> '{}'::jsonb
                                       OR coalesce(p_details ->> 'reference', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$') THEN 'qris_reference'
    WHEN p_method = 'qris_manual' AND EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.method = 'qris_manual' AND upper(y.details ->> 'reference') = upper(p_details ->> 'reference') AND NOT public.payment_is_cancelled(y.tenant_id, y.id))
      THEN 'qris_reference_used'
    WHEN p_method = 'paylater' AND EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.method = 'paylater' AND upper(y.details ->> 'provider') = upper(p_details ->> 'provider')
                                             AND upper(y.details ->> 'reference') = upper(p_details ->> 'reference') AND NOT public.payment_is_cancelled(y.tenant_id, y.id)) THEN 'paylater_reference_used'
    WHEN p_method = 'voucher' AND EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.method = 'voucher' AND upper(y.details ->> 'provider') = upper(p_details ->> 'provider')
                                             AND upper(y.details ->> 'reference') = upper(p_details ->> 'reference') AND NOT public.payment_is_cancelled(y.tenant_id, y.id)) THEN 'voucher_used' END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.tender_refusal(p_method text, p_details jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_method = 'paylater' AND coalesce(p_details ->> 'provider', '') <> ALL (public.paylater_providers()) THEN 'paylater_provider'
    WHEN p_method = 'paylater' AND (coalesce(p_details ->> 'reference', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{3,59}$' OR p_details - 'provider' - 'reference' <> '{}'::jsonb) THEN 'paylater_reference'
    WHEN p_method = 'voucher' AND length(coalesce(p_details ->> 'provider', '')) NOT BETWEEN 2 AND 30 THEN 'voucher_platform'
    WHEN p_method = 'voucher' AND (coalesce(p_details ->> 'reference', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{3,59}$' OR p_details - 'provider' - 'reference' <> '{}'::jsonb) THEN 'voucher_code'
    WHEN p_method NOT IN ('paylater','voucher') AND coalesce(p_details ? 'provider', false) THEN 'paylater_provider'
    WHEN coalesce(p_details ? 'instalment_months', false) AND (p_method <> 'edc' OR p_details ->> 'card_type' IS DISTINCT FROM 'Kredit'
         OR (p_details ->> 'instalment_months') <> ALL (public.card_instalment_months())) THEN 'card_instalment' END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.tender_words(p_method text, p_details jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_method WHEN 'edc' THEN 'EDC' || coalesce(' cicilan kartu ' || (p_details ->> 'instalment_months') || ' bulan', '')
                       WHEN 'paylater' THEN 'Paylater ' || (p_details ->> 'provider') || ' (Ref ' || (p_details ->> 'reference') || ')'
                       WHEN 'voucher' THEN 'Voucher ' || (p_details ->> 'provider') || ' (Kode ' || (p_details ->> 'reference') || ')' END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_pays_with(p_method text, p_details jsonb, p_want text, p_bank text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_want WHEN 'edc' THEN p_method = 'edc' AND (p_bank IS NULL OR public.promo_bank_key(p_details ->> 'bank') = public.promo_bank_key(p_bank))
                     WHEN 'qris' THEN p_method IN ('qris','qris_manual') WHEN 'voucher' THEN p_method = 'voucher' AND upper(p_details ->> 'provider') = upper(p_bank) ELSE false END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_payment_check(p_tenant uuid, p_invoice uuid, p_tenders jsonb) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.promo_lost(p_tenant, p_invoice)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_lost' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.promo_payment_due(p_tenant, p_invoice) d
              WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_tenders) t WHERE public.promo_pays_with(t ->> 'method', t -> 'details', d.pay_method, d.pay_bank)
                                   AND (t ->> 'amount')::bigint >= d.amount)
                -- two vouchers of one platform pay two items together
                AND NOT (d.pay_method = 'voucher' AND (SELECT coalesce(sum((t ->> 'amount')::bigint), 0) FROM jsonb_array_elements(p_tenders) t WHERE public.promo_pays_with(t ->> 'method', t -> 'details', d.pay_method, d.pay_bank)) >= d.amount)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_payment' USING ERRCODE = '55000';
  END IF;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payment_receive(p_key text, p_invoice uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  i public.invoices;
  v_at timestamptz := clock_timestamp();
  v_t jsonb;
  v_sum bigint := 0;
  v_r jsonb;
  v_con text;
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice FOR UPDATE;
  IF i.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice %', i.state USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = i.tenant_id AND ap.type = 'invoice_void' AND ap.subject_id = i.id AND ap.state = 'pending') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: void_pending' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'tenders' <> '{}'::jsonb OR jsonb_typeof(p -> 'tenders') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p -> 'tenders') NOT BETWEEN 1 AND 6
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t
                 WHERE jsonb_typeof(t) IS DISTINCT FROM 'object' OR t - 'method' - 'amount' - 'cash_tendered' - 'details' <> '{}'::jsonb
                    OR coalesce(t ->> 'method', '') NOT IN ('cash','edc','transfer','qris','qris_manual','va','payment_link','balance','paylater','voucher')
                    OR jsonb_typeof(t -> 'amount') IS DISTINCT FROM 'number' OR (t ->> 'amount') !~ '^[1-9]\d{0,12}$'
                    OR (t ->> 'method' = 'cash') <> (t ? 'cash_tendered')
                    OR t ? 'cash_tendered' AND (jsonb_typeof(t -> 'cash_tendered') IS DISTINCT FROM 'number' OR (t ->> 'cash_tendered') !~ '^[1-9]\d{0,12}$'
                                                 OR (t ->> 'cash_tendered')::bigint < (t ->> 'amount')::bigint)
                    OR t ? 'details' AND (t ->> 'method' NOT IN ('edc','transfer','qris_manual','paylater','voucher') OR jsonb_typeof(t -> 'details') IS DISTINCT FROM 'object'
                                          OR (t -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' - 'instalment_months' - 'provider' <> '{}'::jsonb
                                          OR EXISTS (SELECT 1 FROM jsonb_each(t -> 'details') d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)))
     OR (SELECT count(*) FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'cash') > 1
     OR (SELECT count(*) FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'balance') > 1 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tenders' USING ERRCODE = '22023';
  END IF;
  -- HYG-AUDIT-35: a manual QRIS tender carries only its reference (the RRN or transaction id from the merchant app), required.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'qris_manual'
               AND (jsonb_typeof(t -> 'details') IS DISTINCT FROM 'object' OR (t -> 'details') - 'reference' <> '{}'::jsonb
                    OR coalesce(t #>> '{details,reference}', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference' USING ERRCODE = '22023';
  END IF;
  -- One reference pays once per tenant (case-insensitive): not twice in this Terima, not again after an earlier one. The unique
  -- index payments_qris_manual_reference_key settles a race (mapped below).
  IF (SELECT count(*) - count(DISTINCT upper(t #>> '{details,reference}')) FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'qris_manual') > 0
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t JOIN public.payments y
                  ON y.tenant_id = a.tenant_id AND y.method = 'qris_manual' AND upper(y.details ->> 'reference') = upper(t #>> '{details,reference}') AND NOT public.payment_is_cancelled(y.tenant_id, y.id)
                 WHERE t ->> 'method' = 'qris_manual') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference_used' USING ERRCODE = '22023';
  END IF;
  -- q-market-3, 4: a card instalment, and a paylater with its provider and a reference that pays once (payments_paylater_reference_key settles a race)
  SELECT public.tender_refusal(t ->> 'method', t -> 'details') INTO v_con FROM jsonb_array_elements(p -> 'tenders') t WHERE public.tender_refusal(t ->> 'method', t -> 'details') IS NOT NULL LIMIT 1;
  IF v_con IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: %', v_con USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'paylater' GROUP BY t #>> '{details,provider}', upper(t #>> '{details,reference}') HAVING count(*) > 1)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t JOIN public.payments y ON y.tenant_id = a.tenant_id AND y.method = 'paylater'
                   AND upper(y.details ->> 'provider') = upper(t #>> '{details,provider}') AND upper(y.details ->> 'reference') = upper(t #>> '{details,reference}') AND NOT public.payment_is_cancelled(y.tenant_id, y.id)
                 WHERE t ->> 'method' = 'paylater') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: paylater_reference_used' USING ERRCODE = '22023';
  END IF;
  -- MF-6: a voucher code pays once per platform (payments_voucher_reference_key settles a race)
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'voucher' GROUP BY upper(t #>> '{details,provider}'), upper(t #>> '{details,reference}') HAVING count(*) > 1)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'voucher' AND public.tender_reference_refusal(a.tenant_id, 'voucher', t -> 'details') IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher_used' USING ERRCODE = '22023';
  END IF;
  FOR v_t IN SELECT t FROM jsonb_array_elements(p -> 'tenders') t LOOP
    IF v_t ->> 'method' IN ('qris','va','payment_link') THEN
      RAISE EXCEPTION 'ERR_NOT_AVAILABLE: payment_port' USING ERRCODE = '55000';
    ELSIF NOT public.kasir_method_enabled(v_t ->> 'method', v_at) THEN
      RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
    ELSIF v_t ->> 'method' = 'balance' AND i.patient_id IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_AVAILABLE: balance' USING ERRCODE = '55000';
    END IF;
    v_sum := v_sum + (v_t ->> 'amount')::bigint;
  END LOOP;
  -- Lines in id order, locked; the outstanding is read under the lock.
  PERFORM 1 FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id ORDER BY l.id FOR UPDATE;
  IF public.kasir_payable(i.tenant_id, i.id) = 0 AND public.kasir_outstanding(i.tenant_id, i.id) > 0 THEN -- T-080
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: discount_pending' USING ERRCODE = '55000';
  END IF;
  IF v_sum > public.kasir_payable(i.tenant_id, i.id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: overpayment' USING ERRCODE = '22023';
  END IF;
  v_con := public.voucher_bill_refusal(i.tenant_id, i.id, p -> 'tenders');
  IF v_con IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: %', v_con USING ERRCODE = '22023';
  END IF;
  PERFORM public.promo_payment_check(i.tenant_id, i.id, p -> 'tenders'); -- q-market-2: a code that asks for its own payment
  IF EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = i.tenant_id AND pk.invoice_id = i.id AND public.kasir_line_paid(pk.tenant_id, pk.invoice_line_id) = 0
               AND v_sum < pk.min_dp) THEN
    RAISE EXCEPTION 'ERR_MIN_DP_NOT_MET: min_dp' USING ERRCODE = 'P0422';
  END IF;
  BEGIN
    v_r := public.kasir_record_payment(i, p_key, p -> 'tenders', NULL, a.staff_id, a.role, v_at);
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_con = CONSTRAINT_NAME;
    IF v_con = 'payments_qris_manual_reference_key' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference_used' USING ERRCODE = '22023';
    ELSIF v_con = 'payments_paylater_reference_key' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: paylater_reference_used' USING ERRCODE = '22023';
    ELSIF v_con = 'payments_voucher_reference_key' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher_used' USING ERRCODE = '22023';
    END IF;
    RAISE;
  END;
  PERFORM public.audit_append('money_correction', 'receipt', (v_r ->> 'receipt_id')::uuid, 'success', 'payment_received');
  RETURN jsonb_build_object('receipt_id', v_r -> 'receipt_id', 'number', v_r -> 'number', 'paid', v_r -> 'paid', 'change', v_r -> 'change',
    'outstanding', public.kasir_outstanding(i.tenant_id, i.id));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payments_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  c public.payment_charges;
  o public.payments_now;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  -- 0490: the payment that takes another one back: the same receipt, bill, patient and cashier, the method that counts now, the amount below zero, under an approved cancellation
  IF NEW.reverses_payment_id IS NOT NULL THEN
    SELECT * INTO o FROM public.payments_now x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.reverses_payment_id;
    IF o.id IS NULL OR o.reverses_payment_id IS NOT NULL OR (NEW.branch_id, NEW.receipt_id, NEW.invoice_id, NEW.patient_id, NEW.method, NEW.amount, NEW.seq, NEW.environment, NEW.is_simulated, NEW.received_by)
         IS DISTINCT FROM (o.branch_id, o.receipt_id, o.invoice_id, o.patient_id, o.method, -o.amount, (o.seq + 6)::smallint, o.environment, o.is_simulated, o.received_by) OR NEW.reference_use <> 1
       OR NOT EXISTS (SELECT 1 FROM public.payment_cancellations x WHERE x.tenant_id = NEW.tenant_id AND x.receipt_id = NEW.receipt_id AND x.state = 'approved') THEN
      RAISE EXCEPTION 'a payment is taken back as it was, by an approved cancellation' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.method IN ('qris_manual','paylater','voucher') THEN
    NEW.reference_use := 1 + (SELECT count(*) FROM public.payments y WHERE y.tenant_id = NEW.tenant_id AND y.method = NEW.method AND upper(y.details ->> 'reference') = upper(NEW.details ->> 'reference')
      AND upper(y.details ->> 'provider') IS NOT DISTINCT FROM upper(NEW.details ->> 'provider') AND public.payment_is_cancelled(y.tenant_id, y.id));
  END IF;
  IF (NEW.method IN ('qris','va','payment_link')) <> (NEW.charge_id IS NOT NULL) OR NEW.webhook_event_id IS NOT NULL AND NEW.charge_id IS NULL THEN
    RAISE EXCEPTION 'a port payment names its charge; no other does' USING ERRCODE = '42501';
  END IF;
  -- 0356: a QRIS reference that a method correction holds pays once too; same constraint name, so the callers say the same thing
  IF NEW.method = 'qris_manual' AND EXISTS (SELECT 1 FROM public.payment_method_corrections mc WHERE mc.tenant_id = NEW.tenant_id AND mc.method_to = 'qris_manual' AND mc.state IN ('pending','approved')
       AND upper(mc.details ->> 'reference') = upper(NEW.details ->> 'reference') AND NOT public.payment_is_cancelled(mc.tenant_id, mc.payment_id)) THEN
    RAISE EXCEPTION 'QRIS reference held by a method correction' USING ERRCODE = '23505', CONSTRAINT = 'payments_qris_manual_reference_key';
  END IF;
  IF NEW.method = 'balance' AND (NEW.patient_id IS NULL OR NEW.is_simulated) THEN
    RAISE EXCEPTION 'a balance payment has a patient and is never simulated' USING ERRCODE = '42501';
  END IF;
  IF NEW.charge_id IS NOT NULL THEN
    SELECT * INTO c FROM public.payment_charges x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.charge_id;
    IF c.id IS NULL OR c.invoice_id <> NEW.invoice_id OR c.channel <> NEW.method
       OR (c.provider, c.provider_account, c.environment, c.is_simulated) IS DISTINCT FROM (NEW.provider, NEW.provider_account, NEW.environment, NEW.is_simulated) THEN
      RAISE EXCEPTION 'a port payment copies its charge' USING ERRCODE = '42501';
    END IF;
  END IF;
  -- T-076 (r3 3), T-077 (P1-3): a payment with no invoice is an Isi Saldo or a booking DP: cash, EDC or transfer, a patient, real, no
  -- charge, exactly one of its top-up or its deposit.
  IF NEW.invoice_id IS NULL THEN
    -- T-078 (r1 #3): exactly one of a top-up, a held deposit or a receivable collection (balance only for a collection).
    IF NEW.patient_id IS NULL OR NEW.is_simulated OR NEW.charge_id IS NOT NULL
       OR (NEW.method IN ('cash','edc','transfer','qris_manual','paylater') AND EXISTS (SELECT 1 FROM public.balance_top_ups u WHERE u.tenant_id = NEW.tenant_id AND u.receipt_id = NEW.receipt_id
                        AND u.branch_id = NEW.branch_id AND u.patient_id = NEW.patient_id AND u.amount = NEW.amount))::int
        + (NEW.method IN ('cash','edc','transfer','qris_manual','balance') AND EXISTS (SELECT 1 FROM public.booking_deposits u WHERE u.tenant_id = NEW.tenant_id AND u.receipt_id = NEW.receipt_id
                        AND u.branch_id = NEW.branch_id AND u.patient_id = NEW.patient_id AND u.amount = NEW.amount AND u.method = NEW.method AND u.state = 'held'))::int
        + (NEW.method IN ('cash','edc','transfer','balance','qris_manual','paylater') AND EXISTS (SELECT 1 FROM public.receivable_collections u JOIN public.receivables rc ON rc.tenant_id = u.tenant_id
                        AND rc.id = u.receivable_id WHERE u.tenant_id = NEW.tenant_id AND u.receipt_id = NEW.receipt_id AND u.branch_id = NEW.branch_id
                        AND public.patient_canonical(rc.tenant_id, rc.patient_id) = public.patient_canonical(NEW.tenant_id, NEW.patient_id)
                        AND u.amount = NEW.amount AND u.method = NEW.method))::int <> 1
       OR NOT EXISTS (SELECT 1 FROM public.receipts r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.receipt_id AND r.invoice_id IS NULL AND r.branch_id = NEW.branch_id
                        AND NOT r.is_simulated) THEN
      RAISE EXCEPTION 'a payment with no invoice is a balance top-up, a booking deposit or a receivable collection' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id
                   AND (i.state = 'issued' OR i.state = 'void' AND NEW.charge_id IS NOT NULL)
                   AND i.patient_id IS NOT DISTINCT FROM NEW.patient_id)
     OR NOT EXISTS (SELECT 1 FROM public.receipts r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.receipt_id AND r.invoice_id IS NOT DISTINCT FROM NEW.invoice_id AND r.branch_id = NEW.branch_id
                      AND r.is_simulated = NEW.is_simulated) THEN
    RAISE EXCEPTION 'a payment is for an issued invoice, its patient and its receipt' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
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
      FOR v_alloc IN SELECT * FROM public.kasir_allocate(v_take, v_ids, v_room) LOOP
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
CREATE OR REPLACE FUNCTION public.kasir_receipt_body(i invoices, p_number text, p_at timestamp with time zone, p_tenders jsonb, OUT body text, OUT paper text, OUT template_version_id uuid)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  b public.branches;
  tv public.document_template_versions;
  vi jsonb := public.vendor_identity();
  v_lines text;
  v_methods text;
  v_vals jsonb;
  rp text;
  v_subtotal bigint;
  v_discount bigint;
  v_total bigint;
  v_vat bigint;
  v_cashier text;
  v_patient public.patients;
  v_now bigint;
  v_before bigint;
  v_left bigint;
  v_part boolean;
  v_off bigint; -- 0357: cancelled or taken off this bill
  v_off_paid bigint; -- the part of it that had been paid and left the bill
  v_debt bigint;
  v_pkp boolean := coalesce(i.is_pkp_at_issue, false);
  v_address text := (SELECT t.tax_address FROM public.tenants t WHERE t.id = i.tenant_id);
  v_npwp text := (SELECT t.npwp FROM public.tenants t WHERE t.id = i.tenant_id);
  fmt CONSTANT text := 'FM999G999G999G999';
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = i.tenant_id AND x.id = i.branch_id;
  -- 0352 (T6, PER-11/PJ/2025 Pasal 52): the receipt of a PKP is also its tax invoice for a consumer; a package is an advance payment, an exempt line says so
  SELECT string_agg(CASE WHEN v_pkp AND ci.kind = 'package' THEN 'Pembayaran di muka untuk ' ELSE '' END || cv.name || ' × ' || l.quantity || '  Rp' || replace(to_char(l.line_total, fmt), ',', '.')
                    || CASE WHEN v_pkp AND l.tax_category = 'exempt_medical' THEN E'\nPPN dibebaskan (PP 49/2022)' ELSE '' END, E'\n' ORDER BY l.created_at, l.id)
    INTO v_lines FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
    JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
   WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  SELECT coalesce(sum(l.unit_price * l.quantity), 0), coalesce(sum(l.discount), 0), coalesce(sum(l.line_total - l.cancelled_amount - o.moved), 0), coalesce(sum(l.vat_amount - round(l.vat_amount::numeric * (l.cancelled_amount + o.moved) / greatest(1, l.line_total))), 0),
         coalesce(sum(l.cancelled_amount + o.moved), 0), coalesce(sum(o.moved), 0), coalesce(sum(l.receivable_amount), 0)
    INTO v_subtotal, v_discount, v_total, v_vat, v_off, v_off_paid, v_debt FROM public.invoice_lines l
   CROSS JOIN LATERAL (SELECT coalesce(sum(r.amount), 0)::bigint AS moved FROM public.refunds r WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state = 'paid' AND r.command_key LIKE 'take\_off:%') o -- the refund of a take-off, there before the money covers the other items
   WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  SELECT string_agg(CASE t ->> 'method' WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN public.tender_words('edc', t -> 'details') WHEN 'paylater' THEN public.tender_words('paylater', t -> 'details') WHEN 'voucher' THEN public.tender_words('voucher', t -> 'details') WHEN 'transfer' THEN 'Transfer' WHEN 'qris' THEN 'QRIS' WHEN 'qris_manual' THEN 'QRIS (Ref ' || (t #>> '{details,reference}') || ')' WHEN 'va' THEN 'Virtual Account' WHEN 'payment_link' THEN 'Link Bayar' WHEN 'balance' THEN 'Saldo' ELSE t ->> 'method' END
                    || ' Rp' || replace(to_char((t ->> 'amount')::bigint, fmt), ',', '.'), ', ')
    INTO v_methods FROM jsonb_array_elements(p_tenders) t;
  SELECT coalesce(sum((t ->> 'amount')::bigint), 0) INTO v_now FROM jsonb_array_elements(p_tenders) t;
  rp := 'Rp' || to_char(v_now, fmt);
  SELECT coalesce(sum(public.kasir_line_paid(l.tenant_id, l.id)), 0) INTO v_before FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  v_left := greatest(0, public.kasir_outstanding(i.tenant_id, i.id) - v_now);
  v_before := greatest(0, v_before - v_off_paid);
  v_part := v_before > 0 OR v_left > 0;
  SELECT pt.* INTO v_patient FROM public.patients pt WHERE pt.tenant_id = i.tenant_id AND pt.id = public.patient_canonical(i.tenant_id, i.patient_id);
  v_cashier := coalesce((SELECT s.display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = public.app_staff_id()), 'Pembayaran online');
  v_vals := jsonb_build_object(
    'klinik.nama', (SELECT t.legal_name FROM public.tenants t WHERE t.id = i.tenant_id),
    'klinik.npwp', v_npwp, 'klinik.alamat_pajak', v_address,
    'cabang.nama', b.name, 'cabang.alamat', b.address,
    'tanggal', to_char((p_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI'),
    'struk.nomor', p_number, 'struk.baris', v_lines, 'struk.total', replace(rp, ',', '.'), 'struk.metode_bayar', v_methods,
    'struk.subtotal', replace('Rp' || to_char(v_subtotal, fmt), ',', '.'),
    'struk.diskon', replace('Rp' || to_char(v_discount, fmt), ',', '.'),
    'struk.total_tagihan', replace('Rp' || to_char(v_total, fmt), ',', '.'),
    'struk.ppn', CASE WHEN v_vat > 0 THEN replace('Harga termasuk PPN Rp' || to_char(v_vat, fmt), ',', '.') END,
    'struk.dibatalkan', replace('Rp' || to_char(v_off, fmt), ',', '.'),
    'struk.piutang', replace('Rp' || to_char(v_debt, fmt), ',', '.'),
    'struk.dibayar_sebelumnya', replace('Rp' || to_char(v_before, fmt), ',', '.'),
    'struk.sisa_tagihan', replace('Rp' || to_char(v_left, fmt), ',', '.'),
    'kasir.nama', v_cashier,
    'pasien.nama', v_patient.full_name,
    'pasien.no_rm', v_patient.mrn,
    'vendor.nama', coalesce(vi ->> 'legal_name', '') || CASE WHEN vi -> 'placeholders' ? 'legal_name' THEN ' (contoh, belum diisi)' ELSE '' END);
  SELECT v.* INTO tv FROM public.document_template_versions v JOIN public.document_templates t ON t.tenant_id = v.tenant_id AND t.id = v.template_id
   WHERE v.tenant_id = i.tenant_id AND v.kind = 'receipt' AND v.state = 'active' AND t.state = 'active'
   ORDER BY v.created_at DESC, v.id DESC LIMIT 1;
  IF tv.id IS NOT NULL THEN
    body := tv.body || CASE WHEN v_part AND (position('{{struk.dibayar_sebelumnya}}' IN tv.body) = 0 OR position('{{struk.sisa_tagihan}}' IN tv.body) = 0) THEN E'\n' ELSE '' END
                    || CASE WHEN v_part AND position('{{struk.dibayar_sebelumnya}}' IN tv.body) = 0 THEN E'\nSudah dibayar sebelumnya {{struk.dibayar_sebelumnya}}' ELSE '' END
                    || CASE WHEN v_part AND position('{{struk.sisa_tagihan}}' IN tv.body) = 0 THEN E'\nSisa tagihan {{struk.sisa_tagihan}}' ELSE '' END;
    paper := tv.paper;
    template_version_id := tv.id;
    UPDATE public.document_template_versions SET used_at = clock_timestamp() WHERE tenant_id = tv.tenant_id AND id = tv.id AND used_at IS NULL;
  ELSE
    body := E'{{klinik.nama}}\n{{cabang.nama}} · {{cabang.alamat}}\nNPWP {{klinik.npwp}}\n\nStruk {{struk.nomor}}\n{{tanggal}}\n'
              || CASE WHEN v_patient.id IS NOT NULL THEN E'Pasien {{pasien.nama}} · {{pasien.no_rm}}\n' ELSE '' END
              || E'Kasir {{kasir.nama}}\n\n{{struk.baris}}\n\nSubtotal {{struk.subtotal}}\n'
              || CASE WHEN v_discount > 0 THEN E'Diskon {{struk.diskon}}\n' ELSE '' END
              || E'Total tagihan {{struk.total_tagihan}}\n{{struk.ppn}}\n\n'
              || CASE WHEN v_part THEN E'Sudah dibayar sebelumnya {{struk.dibayar_sebelumnya}}\n' ELSE '' END
              || CASE WHEN v_part THEN 'Dibayar sekarang' ELSE 'Total dibayar' END || E' {{struk.total}}\n{{struk.metode_bayar}}'
              || CASE WHEN v_part THEN E'\nSisa tagihan {{struk.sisa_tagihan}}' ELSE '' END;
    paper := '80mm';
  END IF;
  IF v_off > 0 THEN -- above the total, in the clinic's own text, too
    body := CASE WHEN position('{{struk.total_tagihan}}' IN body) = 0 THEN body || E'\nItem dibatalkan {{struk.dibatalkan}}'
                 ELSE regexp_replace(body, '(^|\n)([^\n]*\{\{struk\.total_tagihan\}\})', E'\\1Item dibatalkan {{struk.dibatalkan}}\n\\2') END;
  END IF;
  IF v_debt > 0 THEN
    body := body || E'\nDicatat sebagai piutang {{struk.piutang}}';
  END IF;
  IF NOT v_pkp OR v_address IS NULL THEN
    body := public.receipt_drop_field(body, 'klinik.alamat_pajak');
  ELSIF position('{{klinik.alamat_pajak}}' IN body) = 0 THEN -- a text written before 0352: the address goes under the line with the NPWP
    body := regexp_replace(body, '(^|\n)([^\n]*\{\{klinik\.npwp\}\}[^\n]*)', E'\\1\\2\nAlamat PT {{klinik.alamat_pajak}}');
  END IF;
  IF v_vat = 0 THEN
    body := public.receipt_drop_field(body, 'struk.ppn');
  ELSIF position('{{struk.ppn}}' IN body) = 0 THEN
    body := body || E'\n\n{{struk.ppn}}';
  END IF;
  body := public.template_fill(body, v_vals);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.kasir_invoice_get(p_invoice uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  i public.invoices;
  v_mask boolean := a.role = 'auditor';
  v_at timestamptz := clock_timestamp();
  c public.payment_port_configs;
  v_port boolean;
  v_prod_mock boolean;
  v_bal bigint;
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  v_bal := CASE WHEN i.patient_id IS NULL THEN 0 ELSE public.balance_of(i.tenant_id, i.patient_id) END;
  c := public.payment_port_of(i.tenant_id);
  v_port := public.payment_port_usable(c);
  -- BILL-29, scenario PR-68: a production tenant whose port is the mock is not offered QRIS, VA or link at all.
  v_prod_mock := c.id IS NOT NULL AND c.provider = 'mock' AND public.payment_deploy_env() = 'production';
  RETURN public.kasir_invoice_row(i, v_mask) || jsonb_build_object(
    'branch', (SELECT jsonb_build_object('id', b.id, 'name', b.name) FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id),
    'is_pkp_at_issue', i.is_pkp_at_issue, 'patient_balance', CASE WHEN v_mask OR i.patient_id IS NULL THEN NULL ELSE v_bal END, 'voided_at', i.voided_at, 'role', a.role,
    'can_pay', a.role IN ('owner','manager','fo_cashier','finance'),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'name', cv.name, 'quantity', l.quantity, 'unit_price', l.unit_price,
                                 'discount', l.discount, 'discount_kind', l.discount_kind,
                                 'discount_requested', (SELECT ap.amount_rupiah FROM public.approvals ap WHERE ap.tenant_id = l.tenant_id AND ap.id = l.discount_approval_id AND ap.state = 'pending'),
                                 'promo_code', (SELECT pc.code FROM public.promo_usages pu JOIN public.promo_codes pc ON pc.tenant_id = pu.tenant_id AND pc.id = pu.promo_id
                                                 WHERE pu.tenant_id = l.tenant_id AND pu.invoice_line_id = l.id AND pu.release_code IS DISTINCT FROM 'removed'),
                                 'line_total', l.line_total, 'tax_category', l.tax_category, 'vat_amount', l.vat_amount,
                                 'vat_recognised', l.vat_recognised_amount, 'paid', public.kasir_line_paid(l.tenant_id, l.id), 'plan_item_id', l.plan_item_id,
                                 'dispensing', (SELECT jsonb_build_object('id', d.id, 'state', d.state) FROM public.dispensings d WHERE d.tenant_id = l.tenant_id AND d.invoice_line_id = l.id
                                                 ORDER BY (d.state IN ('queued','prepared')) DESC, d.part DESC LIMIT 1))
                                 ORDER BY l.created_at, l.id)
                         FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
                        WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), '[]'::jsonb),
    'receipts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'number', r.number, 'total', r.total, 'issued_at', r.issued_at, 'is_simulated', r.is_simulated,
                                    'cancelled', EXISTS (SELECT 1 FROM public.payment_cancellations x WHERE x.tenant_id = r.tenant_id AND x.receipt_id = r.id AND x.state = 'approved'),
                                    'payments', (SELECT jsonb_agg(jsonb_build_object('seq', y.seq, 'method', y.method, 'first_method', CASE WHEN y.method <> y.first_method THEN y.first_method END, 'amount', y.amount, 'change', y.change_given, 'instalment_months', y.details ->> 'instalment_months', 'provider', CASE WHEN y.method IN ('paylater','voucher') THEN y.details ->> 'provider' END) ORDER BY y.seq)
                                                   FROM public.payments_now y WHERE y.tenant_id = r.tenant_id AND y.receipt_id = r.id AND y.reverses_payment_id IS NULL)) ORDER BY r.issued_at, r.id)
                            FROM public.receipts r WHERE r.tenant_id = i.tenant_id AND r.invoice_id = i.id), '[]'::jsonb),
    -- QRIS, VA and link: available through a usable port with the channel (QRIS also enabled in SET-14); VA listed only
    -- for a provisioned port that has it (r2 F-4); none of them in production with the mock. HYG-AUDIT-35: manual QRIS (a static sticker,
    -- confirmed in the merchant app, no port) follows the SET-14 QRIS switch and is offered with or without a port.
    'tenders', (SELECT jsonb_agg(jsonb_build_object('method', m.k, 'available', m.ok, 'blocked', m.why) ORDER BY m.o) FROM (VALUES
        (1, 'cash', public.kasir_method_enabled('cash', v_at), CASE WHEN NOT public.kasir_method_enabled('cash', v_at) THEN 'method_disabled' END),
        (2, 'qris', v_port AND 'qris' = ANY (c.channels) AND public.kasir_method_enabled('qris', v_at),
            CASE WHEN NOT v_port OR NOT 'qris' = ANY (coalesce(c.channels, '{}')) THEN 'payment_port' WHEN NOT public.kasir_method_enabled('qris', v_at) THEN 'method_disabled' END),
        (3, 'qris_manual', public.kasir_method_enabled('qris_manual', v_at), CASE WHEN NOT public.kasir_method_enabled('qris_manual', v_at) THEN 'method_disabled' END),
        (4, 'edc', public.kasir_method_enabled('edc', v_at), CASE WHEN NOT public.kasir_method_enabled('edc', v_at) THEN 'method_disabled' END),
        (5, 'transfer', public.kasir_method_enabled('transfer', v_at), CASE WHEN NOT public.kasir_method_enabled('transfer', v_at) THEN 'method_disabled' END),
        (6, 'va', v_port AND 'va' = ANY (c.channels), NULL),
        (7, 'payment_link', v_port AND 'payment_link' = ANY (coalesce(c.channels, '{}')), CASE WHEN NOT (v_port AND 'payment_link' = ANY (coalesce(c.channels, '{}'))) THEN 'payment_port' END),
        (8, 'balance', i.patient_id IS NOT NULL AND v_bal > 0 AND public.kasir_method_enabled('balance', v_at),
            CASE WHEN NOT public.kasir_method_enabled('balance', v_at) THEN 'method_disabled' WHEN i.patient_id IS NULL OR v_bal = 0 THEN 'balance' END),
        (9, 'paylater', public.kasir_method_enabled('paylater', v_at), NULL),
        (10, 'voucher', public.kasir_method_enabled('voucher', v_at), NULL)) m(o, k, ok, why)
      WHERE (m.k NOT IN ('paylater','voucher') OR m.ok) AND NOT (v_prod_mock AND m.k IN ('qris','va','payment_link')) AND NOT (m.k = 'va' AND NOT (v_port AND 'va' = ANY (coalesce(c.channels, '{}'))))),
    'port', CASE WHEN v_port THEN jsonb_build_object('provider', c.provider, 'simulated', c.provider = 'mock') END,
    'charges', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'channel', x.channel, 'amount', x.amount, 'state', x.state, 'order_ref', x.order_ref,
                                   'expires_at', x.expires_at, 'is_simulated', x.is_simulated, 'review_flag', x.review_flag, 'balance_pending', x.balance_pending,
                                   'receipt_id', x.receipt_id) ORDER BY x.created_at DESC, x.id)
                           FROM public.payment_charges x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id), '[]'::jsonb),
    'void', (SELECT jsonb_build_object('approval_id', ap.id, 'state', ap.state, 'requested_at', ap.requested_at,
                                       'reason', CASE WHEN v_mask THEN NULL ELSE ap.request_reason END)
               FROM public.approvals ap WHERE ap.tenant_id = i.tenant_id AND ap.type = 'invoice_void' AND ap.subject_id = i.id
              ORDER BY ap.requested_at DESC LIMIT 1));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payment_cancel_blocker(p_tenant uuid, p_receipt uuid) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r public.receipts;
  i public.invoices;
  v_shift uuid;
BEGIN
  SELECT * INTO r FROM public.receipts x WHERE x.tenant_id = p_tenant AND x.id = p_receipt;
  IF r.invoice_id IS NULL THEN
    RETURN CASE WHEN EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.receipt_id = r.id) THEN 'is_deposit'
                WHEN EXISTS (SELECT 1 FROM public.balance_top_ups d WHERE d.tenant_id = p_tenant AND d.receipt_id = r.id) THEN 'is_top_up' ELSE 'is_receivable' END;
  ELSIF r.is_simulated OR EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.charge_id IS NOT NULL) THEN
    RETURN 'online';
  ELSIF EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.reverses_payment_id IS NOT NULL) THEN
    RETURN 'cancelled';
  ELSIF EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.method = 'balance') THEN
    RETURN 'from_balance'; -- its money came from Saldo: the refund puts it back there
  END IF;
  SELECT y.shift_id INTO v_shift FROM public.payments y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id ORDER BY y.seq LIMIT 1;
  IF NOT EXISTS (SELECT 1 FROM public.cash_shifts s WHERE s.tenant_id = p_tenant AND s.id = v_shift AND s.state = 'open') THEN
    RETURN 'shift_not_open';
  ELSIF EXISTS (SELECT 1 FROM public.payment_method_corrections c WHERE c.tenant_id = p_tenant AND c.receipt_id = r.id AND c.state = 'pending') THEN
    RETURN 'correction_pending';
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = p_tenant AND x.id = r.invoice_id;
  IF i.state <> 'issued' THEN
    RETURN 'invoice_not_issued';
  END IF;
  IF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.refunds f ON f.tenant_id = al.tenant_id AND f.invoice_line_id = al.invoice_line_id AND f.state <> 'failed'
              WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id)
     OR EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
              WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND (l.moved_to_balance > 0 OR l.vat_reversed_amount > 0)) THEN
    RETURN 'refunded';
  END IF;
  -- something was given for this money
  IF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.packages pk ON pk.tenant_id = al.tenant_id AND pk.invoice_line_id = al.invoice_line_id
              WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id
                AND (pk.state <> 'active' OR EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state <> 'available')))
     OR EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
                 JOIN public.package_substitutions u ON u.tenant_id = l.tenant_id AND u.id = l.substitution_id JOIN public.package_sessions s ON s.tenant_id = u.tenant_id AND s.id = u.session_id
              WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND (s.reserved_execution_id IS NOT NULL OR s.state = 'redeemed')) THEN
    RETURN 'session_used';
  ELSIF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
                  JOIN public.dispensings d ON d.tenant_id = l.tenant_id AND (d.invoice_line_id = l.id OR d.visit_id = i.visit_id) AND d.state = 'handed' AND public.dispensing_billed_by(d, l)
                 WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id) THEN
    RETURN 'goods_handed';
  ELSIF i.visit_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
                  JOIN public.treatment_executions x ON x.tenant_id = l.tenant_id AND x.visit_id = i.visit_id
                 WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND NOT i.consultation AND l.substitution_id IS NULL AND NOT public.package_execution_covered(x.tenant_id, x.id)
                   AND (l.plan_item_id = x.plan_item_id OR l.plan_item_id IS NULL AND l.item_id = public.package_plan_service(x.tenant_id, x.plan_item_id))) THEN
    RETURN 'treatment_started';
  ELSIF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
                 WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND (l.tax_document_ref IS NOT NULL OR i.consultation AND l.vat_amount > 0 OR NOT public.commission_line_earns(l.tenant_id, l.id))) THEN
    RETURN 'needs_refund'; -- a tax invoice was made for it, or tax or commission follows a rule that only a refund takes back
  END IF;
  -- the money went on: a payout already took it (the terms of gateway_settlement_record), or the drawer does not hold it
  IF EXISTS (SELECT 1 FROM (SELECT y.branch_id, y.method, sum(y.amount) AS amount FROM public.payments_now y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.method IN ('edc','qris_manual','paylater','voucher') GROUP BY 1, 2) z
              WHERE z.amount > coalesce((SELECT sum(x.amount) FROM public.payments_now x WHERE x.tenant_id = p_tenant AND x.branch_id = z.branch_id AND x.method = z.method AND NOT x.is_simulated), 0)
                - coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.branch_id = z.branch_id AND d.state = 'refunded' AND d.refund_method = z.method), 0)
                - coalesce((SELECT sum(g.gross) FROM public.gateway_settlements_now g WHERE g.tenant_id = p_tenant AND g.branch_id = z.branch_id AND g.method = z.method), 0)) THEN
    RETURN 'settled';
  ELSIF coalesce((SELECT sum(y.amount) FROM public.payments_now y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.method = 'cash'), 0)
          > coalesce((SELECT e.expected FROM public.cash_shift_expected(p_tenant, v_shift) e WHERE e.method = 'cash'), 0) THEN
    RETURN 'drawer_short';
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_origin(p_tenant uuid, p_patient uuid, OUT cash bigint, OUT uses jsonb)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  e record;
  s record;
  v_line uuid;
  v_moved jsonb := '{}';
  m numeric;
  c bigint;
  v_later bigint;
BEGIN
  cash := 0;
  uses := '{}';
  -- Every entry in its order. Unknown origin is not cash; what is used takes the cash first, so the drawer never pays money that came by bank.
  FOR e IN SELECT b.* FROM public.balance_entries b JOIN public.balance_accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
            WHERE b.tenant_id = p_tenant AND a.patient_id = public.patient_canonical(p_tenant, p_patient) ORDER BY b.seq LOOP
    c := 0;
    IF e.kind = 'top_up' THEN
      c := coalesce((SELECT sum(al.amount) FROM public.payment_allocations al JOIN public.payments_now y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id
                     WHERE al.tenant_id = p_tenant AND al.top_up_id = e.source_id AND y.method = 'cash'), 0);
    ELSIF e.kind = 'dp_transfer' THEN
      c := coalesce((SELECT CASE public.deposit_method_now(d.tenant_id, d.receipt_id, d.method) WHEN 'cash' THEN e.amount
                                          WHEN 'balance' THEN (uses ->> (SELECT py.id FROM public.payments py WHERE py.tenant_id = d.tenant_id AND py.receipt_id = d.receipt_id LIMIT 1)::text)::bigint END
                       FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.id = e.source_id), 0);
    ELSIF e.kind = 'from_refund' OR e.amount > 0 AND e.source_kind = 'package' THEN
      v_line := CASE WHEN e.kind = 'from_refund' THEN (SELECT r.invoice_line_id FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.id = e.source_id)
                     ELSE (SELECT pk.invoice_line_id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.id = e.source_id) END;
      SELECT * INTO s FROM public.line_paid_parts(p_tenant, v_line, uses);
      -- q-market-4: paylater money is not cash; of a package it comes to the balance first (balance_paylater_left)
      v_later := (SELECT coalesce(sum(al.amount), 0) FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.invoice_line_id = v_line AND al.method IN ('paylater','voucher') AND NOT al.is_simulated);
      s.total := s.total - v_later;
      v_later := CASE WHEN e.kind = 'from_refund' THEN 0 ELSE v_later END;
      IF s.total > 0 AND NOT (e.kind = 'from_refund' AND coalesce((SELECT r.by_paylater FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.id = e.source_id), false)) THEN
        m := coalesce((v_moved ->> v_line::text)::numeric, 0);
        c := greatest(0, floor((s.cash + s.traced) * greatest(0, least(s.total, m + e.amount - v_later)) / s.total) - floor((s.cash + s.traced) * greatest(0, least(s.total, m - v_later)) / s.total));
        v_moved := v_moved || jsonb_build_object(v_line::text, m + e.amount);
      END IF;
    ELSIF e.kind = 'use' THEN
      c := least(cash, -e.amount);
      uses := uses || jsonb_build_object(e.payment_id::text, c);
      c := -c;
    ELSIF e.kind = 'cash_refund' THEN
      c := -coalesce((SELECT coalesce(r.paid_cash, CASE WHEN r.paid_method = 'cash' THEN -e.amount ELSE 0 END) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.cash_entry_id = e.id), 0);
    ELSIF e.amount < 0 THEN
      c := e.amount;
    END IF;
    cash := least(greatest(0, cash + c), e.balance_after);
  END LOOP;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_paylater_left(p_tenant uuid, p_patient uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_patient uuid := public.patient_canonical(p_tenant, p_patient);
  e record;
  v_left bigint := 0;
  v_moved jsonb := '{}'; -- per package or line: what already came in from it
  v_from uuid;
  v_cap bigint;
  v_in bigint;
BEGIN
  -- most patients never paid with a paylater
  IF NOT EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.method IN ('paylater','voucher') AND NOT y.is_simulated) THEN
    RETURN 0;
  END IF;
  FOR e IN SELECT b.* FROM public.balance_entries b JOIN public.balance_accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
            WHERE b.tenant_id = p_tenant AND a.patient_id = v_patient ORDER BY b.seq LOOP
    v_from := NULL;
    v_cap := 0;
    IF e.source_kind IN ('package','package_substitution','package_session') THEN
      v_from := CASE e.source_kind WHEN 'package' THEN e.source_id WHEN 'package_session' THEN (SELECT s.package_id FROM public.package_sessions s WHERE s.tenant_id = p_tenant AND s.id = e.source_id)
                                  ELSE (SELECT u.package_id FROM public.package_substitutions u WHERE u.tenant_id = p_tenant AND u.id = e.source_id) END;
      -- a package the clinic brought back was paid with the money of the one before it
      v_from := coalesce((SELECT pk.restored_from_id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.id = v_from), v_from);
      v_cap := coalesce((SELECT sum(public.line_paylater_open(p_tenant, x.id)) FROM (
                 SELECT pk.invoice_line_id AS id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.id = v_from AND pk.invoice_line_id IS NOT NULL
                 UNION SELECT l.id FROM public.package_substitutions u JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.substitution_id = u.id
                        WHERE u.tenant_id = p_tenant AND u.package_id IN (SELECT pk.id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND v_from IN (pk.id, pk.restored_from_id))) x), 0);
    ELSIF e.source_kind = 'treatment_execution' THEN -- the line that interrupted_to_balance took it from
      SELECT l.id, public.line_paylater_open(p_tenant, l.id) INTO v_from, v_cap
        FROM public.treatment_executions t JOIN public.invoices i ON i.tenant_id = t.tenant_id AND i.visit_id = t.visit_id AND i.state = 'issued'
        JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
       WHERE t.tenant_id = p_tenant AND t.id = e.source_id AND l.moved_to_balance > (SELECT coalesce(sum(r.amount), 0) FROM public.refunds r WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state = 'paid')
         AND (l.plan_item_id = t.plan_item_id OR l.plan_item_id IS NULL AND l.item_id = public.package_plan_service(p_tenant, t.plan_item_id))
       ORDER BY (l.plan_item_id IS NOT NULL) DESC,
             greatest(0, public.line_paylater_open(p_tenant, l.id) - coalesce((v_moved ->> l.id::text)::bigint, 0)) DESC, -- the second stopped treatment came from the other line
             2 DESC, l.id LIMIT 1;
    END IF;
    IF v_from IS NOT NULL THEN
      v_in := coalesce((v_moved ->> v_from::text)::bigint, 0);
      v_cap := CASE WHEN e.amount > 0 THEN least(e.amount, greatest(0, coalesce(v_cap, 0) - v_in)) ELSE -least(-e.amount, v_in) END; -- below nothing: the package was restored
      v_moved := v_moved || jsonb_build_object(v_from::text, v_in + v_cap);
      v_left := v_left + v_cap;
    ELSIF e.kind = 'top_up' THEN -- u-close-money: Isi Saldo by paylater
      v_left := v_left + coalesce((SELECT sum(al.amount) FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.top_up_id = e.source_id AND al.method IN ('paylater','voucher')), 0);
    ELSIF e.kind = 'cash_refund' AND EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.cash_entry_id = e.id AND r.kind = 'balance' AND r.by_paylater) THEN
      v_left := v_left + e.amount;
    END IF;
    v_left := least(greatest(0, v_left), e.balance_after);
  END LOOP;
  RETURN greatest(0, v_left - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.patient_id = v_patient AND r.kind = 'balance'
                                           AND r.by_paylater AND r.state IN ('requested','approved')), 0));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_payout_request(p_key text, p_patient uuid, p_branch uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  r public.refunds;
  v_branch uuid := coalesce(a.branch_id, p_branch);
BEGIN
  IF p_key IS NULL OR p_key LIKE 'take\_off%' OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'amount' - 'cause' - 'reason' - 'account' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,11}$' OR coalesce(p ->> 'cause', '') NOT IN ('clinic','doctor','patient')
     OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: payout' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF r.id IS NOT NULL THEN
    IF r.kind IS DISTINCT FROM 'balance' OR r.patient_id <> public.patient_canonical(a.tenant_id, p_patient) OR r.amount <> (p ->> 'amount')::bigint THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a refund with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('refund_id', r.id, 'state', r.state, 'approval_id', r.approval_id);
  END IF;
  IF a.branch_id IS NOT NULL AND p_branch IS NOT NULL AND p_branch <> a.branch_id OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: another branch' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients pt WHERE pt.tenant_id = a.tenant_id AND pt.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  -- a provider takes a paylater refund off the payout of the branch that took the payment: asked at another one, both branches would wait for the wrong amount
  -- lazy: paylater money of two branches on one balance is not split, either branch may ask it back; keep the branch per entry when that happens
  IF public.balance_paylater_left(a.tenant_id, p_patient) > 0
     AND NOT EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = a.tenant_id AND y.branch_id = v_branch AND y.method IN ('paylater','voucher') AND NOT y.is_simulated AND public.payment_fed_balance(y.tenant_id, y.id)
                        AND y.patient_id = ANY (public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient)))) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paylater_other_branch' USING ERRCODE = '55000';
  END IF;
  RETURN public.balance_payout_do(a.tenant_id, a.staff_id, a.role, v_branch, p_patient, p_key, (p ->> 'amount')::bigint, p ->> 'cause', btrim(p ->> 'reason'), p -> 'account');
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.line_paylater_open(p_tenant uuid, p_line uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- paid by paylater on this line and not asked back on the line itself
  SELECT greatest(0, coalesce((SELECT sum(al.amount) FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.invoice_line_id = p_line AND al.method IN ('paylater','voucher') AND NOT al.is_simulated), 0)
                   - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = p_line AND r.by_paylater AND r.state <> 'failed'), 0))::bigint
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.refund_legs(p_tenant uuid, p_patient uuid, p_line uuid, p_amount bigint, p_cause text, OUT money bigint, OUT cash bigint) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  s record;
  v_from numeric;
  v_to numeric;
  v_origin record;
BEGIN
  SELECT * INTO v_origin FROM public.balance_origin(p_tenant, p_patient);
  IF p_line IS NULL THEN
    money := p_amount;
    cash := least(p_amount, v_origin.cash);
    RETURN;
  END IF;
  SELECT * INTO s FROM public.line_paid_parts(p_tenant, p_line, v_origin.uses);
  -- q-market-4: the paylater part has its own way back, asked or not; what follows shares out the other money
  s.total := s.total - (SELECT coalesce(sum(al.amount), 0) FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.invoice_line_id = p_line AND al.method IN ('paylater','voucher') AND NOT al.is_simulated);
  v_from := greatest(0, (SELECT l.moved_to_balance FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.id = p_line)
                      - (SELECT coalesce(sum(y.amount), 0) FROM public.refunds y WHERE y.tenant_id = p_tenant AND y.invoice_line_id = p_line AND y.by_paylater AND y.state = 'paid')
                      - (public.line_paylater_open(p_tenant, p_line) - public.line_paylater_left(p_tenant, p_line)));
  v_to := least(s.total, v_from + p_amount);
  IF s.total <= 0 THEN
    money := 0;
    cash := 0;
  ELSIF p_cause = 'patient' THEN
    money := p_amount - (floor(s.balance * v_to / s.total) - floor(s.balance * v_from / s.total));
    cash := floor(s.cash * v_to / s.total) - floor(s.cash * v_from / s.total);
  ELSE
    money := p_amount;
    cash := floor((s.cash + s.traced) * v_to / s.total) - floor((s.cash + s.traced) * v_from / s.total);
  END IF;
  cash := least(cash, money);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_payout_options(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  v_patient uuid := public.patient_canonical(a.tenant_id, p_patient);
  v_balance bigint;
  v_open bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.patients pt WHERE pt.tenant_id = a.tenant_id AND pt.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_balance := coalesce((SELECT x.balance FROM public.balance_accounts x WHERE x.tenant_id = a.tenant_id AND x.patient_id = v_patient), 0);
  v_open := coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = a.tenant_id AND r.patient_id = v_patient AND r.kind = 'balance' AND r.state IN ('requested','approved')), 0);
  RETURN jsonb_build_object('patient', public.kasir_patient_json(a.tenant_id, v_patient, a.role = 'auditor'), 'role', a.role, 'balance', v_balance, 'waiting', v_open,
    'room', greatest(0, v_balance - v_open), 'provider_method', public.provider_method(a.tenant_id, NULL, v_patient), 'paylater', least(greatest(0, v_balance - v_open), public.balance_paylater_left(a.tenant_id, v_patient)), 'cash', (SELECT least(o.cash, v_balance) FROM public.balance_origin(a.tenant_id, v_patient) o),
    'requests', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'amount', r.amount, 'state', r.state, 'requested_at', r.requested_at) ORDER BY r.requested_at DESC)
                            FROM public.refunds r WHERE r.tenant_id = a.tenant_id AND r.patient_id = v_patient AND r.kind = 'balance' AND r.state IN ('requested','approved')
                             AND (a.branch_id IS NULL OR r.branch_id = a.branch_id)), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.refund_get(p_refund uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  r public.refunds;
  g record;
  f public.consultation_fees;
  v_open boolean;
BEGIN
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_refund;
  IF r.id IS NULL OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: refund not found' USING ERRCODE = 'P0002';
  END IF;
  v_open := r.state IN ('requested','approved') AND r.destination = 'cash' AND r.cause IS NOT NULL;
  IF v_open THEN
    SELECT * INTO g FROM public.refund_legs(r.tenant_id, r.patient_id, r.invoice_line_id, r.amount, r.cause);
    IF r.by_paylater THEN
      g.money := r.amount; g.cash := 0;
    END IF;
    IF r.invoice_line_id IS NOT NULL AND r.cause = 'patient' THEN
      f := public.consultation_recharge_due(r.tenant_id, r.invoice_line_id, r.amount);
    END IF;
    g.money := greatest(0, least(g.money, r.amount - least(coalesce(f.fee_amount, 0), r.amount)));
    g.cash := least(g.cash, g.money);
  ELSE
    SELECT -b.amount AS money, r.paid_cash AS cash INTO g FROM public.balance_entries b WHERE b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id;
  END IF;
  RETURN jsonb_build_object('id', r.id, 'branch_id', r.branch_id, 'patient', public.kasir_patient_json(r.tenant_id, r.patient_id, a.role = 'auditor'),
    'invoice_id', r.invoice_id, 'invoice', (SELECT i.number FROM public.invoices i WHERE i.tenant_id = r.tenant_id AND i.id = r.invoice_id),
    'item', (SELECT cv.name FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id WHERE l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id),
    'amount', r.amount, 'destination', r.destination, 'state', r.state, 'cause', r.cause, 'kind', r.kind, 'returned_quantity', r.returned_quantity, 'goods_left', r.goods_left,
    'reason', CASE WHEN a.role = 'auditor' THEN NULL ELSE r.reason END, 'approval_id', r.approval_id, 'requested_at', r.requested_at, 'paid_at', r.paid_at, 'failure_code', r.failure_code,
    'paid_method', r.paid_method, 'by_paylater', coalesce(r.by_paylater, false), 'provider_method', CASE WHEN r.by_paylater THEN public.provider_method(r.tenant_id, r.invoice_line_id, r.patient_id) END, 'money', g.money, 'cash', g.cash, 'fee', CASE WHEN v_open THEN least(coalesce(f.fee_amount, 0), r.amount) END,
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = r.tenant_id AND b.id = r.branch_id),
    'account', (SELECT jsonb_build_object('bank', c.bank, 'last4', c.last4) || CASE WHEN a.role IN ('owner','manager','finance') THEN jsonb_build_object('holder', c.holder, 'number', c.number) ELSE '{}'::jsonb END
                  FROM public.refund_accounts c WHERE c.tenant_id = r.tenant_id AND c.refund_id = r.id AND a.role <> 'auditor'));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.refund_pay(p_key text, p_refund uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  r public.refunds;
  i public.invoices;
  s record;
  v_fee public.consultation_fees;
  l public.invoice_lines;
  g record;
  v_cash bigint;
  v_way text := p ->> 'method'; -- MF-6: what goes back through a provider names the platform or the paylater
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'details' <> '{}'::jsonb OR coalesce(p ->> 'method', '') NOT IN ('cash','transfer','split','paylater','voucher')
     OR p ? 'details' AND (p ->> 'method' NOT IN ('transfer','split','paylater','voucher') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'bank' - 'reference' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') x WHERE jsonb_typeof(x.value) <> 'string' OR length(x.value #>> '{}') NOT BETWEEN 1 AND 60))
     OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund_pay' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_refund;
  IF r.id IS NULL OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: refund not found' USING ERRCODE = 'P0002';
  END IF;
  IF r.state = 'paid' AND r.pay_key = p_key THEN
    RETURN jsonb_build_object('refund_id', r.id, 'state', r.state,
                              'fee_deducted', coalesce((SELECT f.deducted FROM public.consultation_fees f WHERE f.tenant_id = r.tenant_id AND f.recharge_refund_id = r.id), 0));
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_id;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_refund FOR UPDATE;
  IF r.state <> 'approved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund %', r.state USING ERRCODE = '55000';
  END IF;
  -- T-079 (plan §7.5): a sibling refund to balance may since have made this one absorb the whole re-charge.
  IF r.invoice_line_id IS NOT NULL AND coalesce(r.cause, 'patient') = 'patient' THEN
    v_fee := public.consultation_recharge_due(r.tenant_id, r.invoice_line_id, r.amount);
  END IF;
  IF v_fee.id IS NOT NULL AND v_fee.fee_amount >= r.amount THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_absorbed_by_fee' USING ERRCODE = '55000';
  END IF;
  IF r.cause IS NULL AND p ->> 'method' = 'split' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund_pay' USING ERRCODE = '22023';
  END IF;
  -- q-market-4: back through the provider, with its reference; no other money goes that way
  IF coalesce(r.by_paylater, false) <> (p ->> 'method' IN ('paylater','voucher')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN r.by_paylater THEN 'paylater_back' ELSE 'not_paid_by_paylater' END USING ERRCODE = '55000';
  END IF;
  IF r.by_paylater THEN
    IF coalesce(p #>> '{details,reference}', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{3,59}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: paylater_reference' USING ERRCODE = '22023';
    END IF;
    v_cash := 0;
    v_way := public.provider_method(r.tenant_id, r.invoice_line_id, r.patient_id);
  ELSIF r.cause IS NOT NULL THEN -- P05 (rulebook 28, 32): only money that came in cash leaves in cash; the rest goes by transfer
    SELECT * INTO g FROM public.refund_legs(r.tenant_id, r.patient_id, r.invoice_line_id, r.amount, r.cause);
    g.money := least(g.money, r.amount - least(coalesce(v_fee.fee_amount, 0), r.amount));
    g.cash := least(g.cash, g.money);
    IF g.money <= 0 THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paid_from_balance' USING ERRCODE = '55000';
    END IF;
    IF p ->> 'method' = 'cash' AND g.cash < g.money THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN g.cash > 0 THEN 'cash_part_only' ELSE 'not_paid_in_cash' END USING ERRCODE = '55000';
    END IF;
    IF p ->> 'method' = 'split' AND (g.cash <= 0 OR g.cash >= g.money) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_split' USING ERRCODE = '55000';
    END IF;
    v_cash := CASE p ->> 'method' WHEN 'transfer' THEN 0 ELSE g.cash END;
  END IF;
  IF NOT coalesce(r.by_paylater, false) AND NOT public.kasir_method_enabled(CASE p ->> 'method' WHEN 'split' THEN 'cash' ELSE p ->> 'method' END, clock_timestamp())
     OR p ->> 'method' = 'split' AND NOT public.kasir_method_enabled('transfer', clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  END IF;
  -- 0188: the treatment may have been performed since the request; what the refund reverses (liability or revenue) follows the delivery now.
  IF r.invoice_line_id IS NOT NULL THEN
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_line_id FOR UPDATE;
  r.delivered := r.delivered OR r.amount > (SELECT x.gross_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x)
                 OR public.difference_delivered(l.tenant_id, l.id); -- 0211: the difference of a performed package session
  END IF;
  SELECT * INTO s FROM public.refund_settle(r, a.staff_id, a.role, v_way);
  UPDATE public.refunds SET state = 'paid', delivered = r.delivered, vat_reversed = s.o_vat, balance_entry_id = s.o_credit, cash_entry_id = s.o_cash, paid_method = v_way, paid_cash = v_cash,
         paid_details = p -> 'details', paid_by = a.staff_id, paid_as = a.role, paid_at = clock_timestamp(), pay_key = p_key
   WHERE tenant_id = r.tenant_id AND id = r.id;
  PERFORM public.audit_append('money_correction', 'refund', r.id, 'success', CASE WHEN r.kind = 'balance' THEN 'balance_paid_out' ELSE 'refund_cash_paid' END);
  RETURN jsonb_build_object('refund_id', r.id, 'state', 'paid', 'fee_deducted', coalesce(s.o_deducted, 0));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.subledger_movements(p_tenant uuid, p_ledgers text[] DEFAULT NULL::text[])
 RETURNS TABLE(ledger text, term text, day date, at timestamp with time zone, branch_id uuid, dim text, amount bigint, source_kind text, source_id uuid, object_kind text, object_id uuid, incomplete boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
#variable_conflict use_column
DECLARE
  -- which ledgers to read: a constant to the plan (force_custom_plan), so an arm that is not asked for is not planned or run
  g_cash boolean := p_ledgers IS NULL OR p_ledgers && ARRAY['cash_bank','gateway_clearing'];
  g_pnd boolean := p_ledgers IS NULL OR 'paid_not_delivered' = ANY (p_ledgers);
  g_rcv boolean := p_ledgers IS NULL OR 'receivables' = ANY (p_ledgers);
  g_bal boolean := p_ledgers IS NULL OR 'patient_balance' = ANY (p_ledgers);
  g_pkg boolean := p_ledgers IS NULL OR 'package_liability' = ANY (p_ledgers);
  g_ib boolean := p_ledgers IS NULL OR 'inter_branch' = ANY (p_ledgers);
  g_dp boolean := p_ledgers IS NULL OR 'booking_dp' = ANY (p_ledgers);
  g_com boolean := p_ledgers IS NULL OR 'commission_payable' = ANY (p_ledgers);
  g_vat boolean := p_ledgers IS NULL OR 'vat' = ANY (p_ledgers);
  -- P11: two ledgers since that rule; the comparison with the bodies before it runs without the day (tests/accounting/ledger-rewrite.ts)
  v_split boolean := public.ledger_rule_since('commission_split') IS NOT NULL;
  -- P13: cash that is not patient money is petty cash from this day; NULL (the comparison above) = never
  v_drawer date := public.ledger_rule_since('cash_drawer');
  g_debt boolean := v_split AND (p_ledgers IS NULL OR 'staff_receivable' = ANY (p_ledgers));
BEGIN
RETURN QUERY
WITH
cut AS (SELECT coalesce((SELECT c.cutover_at FROM public.vat_cutovers c WHERE c.tenant_id = p_tenant), '-infinity'::timestamptz) AS at),
-- Include opening packages (invoice_id IS NULL, is_pkp_at_issue = false) so redemption/substitution/close
-- lifecycle movements reduce package_liability without synthesizing an invoice settlement (r3 P1 #4).
pkl AS (SELECT pk.*, coalesce(i.is_pkp_at_issue, false) AS is_pkp_at_issue FROM public.packages pk LEFT JOIN public.invoices i ON i.tenant_id = pk.tenant_id AND i.id = pk.invoice_id WHERE pk.tenant_id = p_tenant),
-- an invoice line's owner: the package of its own line, the package of its substitution (difference line), or none (ordinary)
own AS (
  SELECT l.id AS line_id, l.branch_id, l.line_total, l.vat_amount, l.quantity, l.item_id, l.plan_item_id, l.substitution_id, l.invoice_id,
         coalesce(p1.id, p2.id) AS package_id, p1.id IS NOT NULL AS package_line, u.session_id AS diff_session, l.created_at
    FROM public.invoice_lines l
    LEFT JOIN pkl p1 ON p1.invoice_line_id = l.id
    LEFT JOIN public.package_substitutions u ON u.tenant_id = l.tenant_id AND u.id = l.substitution_id
    LEFT JOIN pkl p2 ON p2.id = u.package_id
   WHERE l.tenant_id = p_tenant),
-- the difference lines alone (few): a redeemed session reads these, not every invoice line
dl AS MATERIALIZED (SELECT o.* FROM own o WHERE o.diff_session IS NOT NULL),
alloc AS (SELECT a.* FROM public.payment_allocations a WHERE a.tenant_id = p_tenant AND NOT a.is_simulated),
-- seam events from the tenant's cutover on (an event inside the cutover transaction itself is in that object's residue)
ev AS (SELECT e.* FROM public.vat_events e WHERE e.tenant_id = p_tenant AND e.effective_at >= (SELECT at FROM cut)),
res AS (SELECT o.object_kind, o.object_id FROM public.vat_cutover_openings o WHERE o.tenant_id = p_tenant),
-- a pre-cutover interrupted move (S3 unrecorded) reconstructed only where provable FROM THE PRE-CUTOVER SNAPSHOT (Sol r2 #1: never from later
-- facts, so a later interruption or deposit decision cannot change it): the only interruption of that line before the cutover, the line
-- carrying no deposit applied before the cutover, by the writer's formula over the dated recognition (vat_portion) and reversals (paid
-- refunds) up to it (Sol r1 P1-3); otherwise its VAT stays in the line's residue. A move from the cutover on is S3 (never reconstructed).
intr AS (
  SELECT b.id AS entry_id, b.source_id AS execution_id, b.created_at, b.branch_id, b.amount, x.line_id, x.line_total,
         CASE WHEN b.created_at >= (SELECT at FROM cut) OR x.line_id IS NULL OR x.line_total = 0 OR x.n_moves <> 1 OR x.dp THEN NULL
              ELSE least(x.rec - x.rev, div(x.rec * b.amount, x.line_total)) END AS vat_rev -- 0235 (HYG-AUDIT-110): cut as the writer cuts (0121)
    FROM public.balance_entries b
    LEFT JOIN LATERAL (
      SELECT o.line_id, o.line_total,
             coalesce((SELECT sum(a.vat_portion) FROM public.payment_allocations a WHERE a.tenant_id = p_tenant AND NOT a.is_simulated AND a.invoice_line_id = o.line_id AND a.created_at <= b.created_at), 0) AS rec,
             coalesce((SELECT sum(r.vat_reversed) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = o.line_id AND r.state = 'paid' AND r.paid_at <= b.created_at), 0) AS rev,
             -- interruptions moved from THIS line before the cutover (the same line resolution for each execution)
             (SELECT count(*) FROM public.balance_entries b2 JOIN public.treatment_executions e2 ON e2.tenant_id = b2.tenant_id AND e2.id = b2.source_id
                JOIN public.plan_items t2 ON t2.tenant_id = e2.tenant_id AND t2.id = e2.plan_item_id
               WHERE b2.tenant_id = p_tenant AND b2.kind = 'from_interrupted_treatment' AND b2.created_at < (SELECT at FROM cut)
                 AND EXISTS (SELECT 1 FROM public.invoices i2 WHERE i2.tenant_id = p_tenant AND i2.id = o.invoice_id AND i2.visit_id = e2.visit_id)
                 AND (o.plan_item_id = e2.plan_item_id OR o.plan_item_id IS NULL AND o.item_id = public.package_plan_service(e2.tenant_id, e2.plan_item_id))) AS n_moves,
             EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.applied_line_id = o.line_id AND d.state = 'applied'
                       AND d.decided_at < (SELECT at FROM cut)) AS dp
        FROM public.treatment_executions e JOIN public.invoices i ON i.tenant_id = p_tenant AND i.visit_id = e.visit_id AND i.state = 'issued'
        JOIN LATERAL (SELECT l.id AS line_id, l.line_total, l.invoice_id, l.plan_item_id, l.item_id, l.created_at FROM public.invoice_lines l
                       WHERE l.tenant_id = p_tenant AND l.invoice_id = i.id AND l.substitution_id IS NULL
                         AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)) o ON true
       WHERE e.tenant_id = p_tenant AND e.id = b.source_id
         AND (o.plan_item_id = e.plan_item_id OR o.plan_item_id IS NULL AND o.item_id = public.package_plan_service(e.tenant_id, e.plan_item_id))
       ORDER BY (o.plan_item_id IS NOT NULL) DESC, o.created_at, o.line_id LIMIT 1) x ON true
   WHERE b.tenant_id = p_tenant AND b.kind = 'from_interrupted_treatment'),
-- VAT movements of every canonical object (the VAT ledger and the liabilities' VAT components)
vatm AS (
  SELECT CASE WHEN a.booking_deposit_id IS NOT NULL THEN 'dp_vat' ELSE 'payment_vat' END AS term, a.created_at AS at, a.branch_id, a.vat_portion AS amount,
         'payment_allocation'::text AS sk, a.id AS sid,
         CASE WHEN a.booking_deposit_id IS NOT NULL THEN 'deposit' WHEN o.package_line THEN 'package' ELSE 'line' END AS ok,
         coalesce(a.booking_deposit_id, CASE WHEN o.package_line THEN o.package_id ELSE o.line_id END) AS oid, NULL::uuid AS src, NULL::uuid AS dbr
    FROM alloc a LEFT JOIN own o ON o.line_id = a.invoice_line_id WHERE a.vat_portion <> 0
  UNION ALL
  SELECT 'dp_reversal', d.decided_at, d.branch_id, -d.vat_amount, 'booking_deposit', d.id, 'deposit', d.id, NULL, NULL
    FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.state IN ('moved_to_balance','refunded') AND d.vat_amount > 0
  UNION ALL
  SELECT CASE WHEN r.delivered THEN 'refund_reversal_delivered' ELSE 'refund_reversal' END, r.paid_at, r.branch_id, -r.vat_reversed, 'refund', r.id, 'line', r.invoice_line_id, NULL, NULL
    FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND r.vat_reversed > 0
  UNION ALL
  SELECT 'interrupted', x.created_at, x.branch_id, -x.vat_rev, 'balance_entry', x.entry_id, 'line', x.line_id, NULL, NULL
    FROM intr x WHERE x.created_at < (SELECT at FROM cut) AND x.vat_rev > 0
  UNION ALL
  -- 0211: the VAT of a session stays at the branch that recognised it (the seller), as in the journal; dbr: the branch whose day an attribution
  -- (the performing one) and the reversal of a swap (the deciding one) fall on
  SELECT e.cause, e.effective_at, CASE WHEN e.object_kind = 'session' THEN coalesce(p.sold_branch_id, e.branch_id) ELSE e.branch_id END, e.delta, 'vat_event', e.id,
         e.object_kind, e.object_id, e.source_id, coalesce(s.redeemed_branch_id, u.branch_id)
    FROM ev e
    LEFT JOIN public.package_sessions s ON e.cause = 'session_attribution' AND s.tenant_id = p_tenant AND s.id = e.source_id
    LEFT JOIN pkl p ON p.id = s.package_id
    LEFT JOIN public.package_substitutions u ON e.cause = 'package_sync_reversal' AND u.tenant_id = p_tenant AND u.package_id = e.object_id
                                            AND u.state = 'approved' AND u.difference < 0 AND u.decided_at = e.effective_at
  UNION ALL
  SELECT 'cutover_residue', o.cutover_at, o.branch_id, o.amount, 'vat_cutover_opening', o.id, o.object_kind, o.object_id, NULL, NULL
    FROM public.vat_cutover_openings o WHERE o.tenant_id = p_tenant),
-- which liability a VAT object's movement belongs to: an ordinary line → paid-not-delivered; the package object and a difference line of a
-- package → package liability; a session's VAT is delivered VAT (out of any liability); a deposit is carried net already (vat_base)
vobj AS (
  SELECT v.*, CASE WHEN v.ok IN ('deposit','session','balance') OR v.term = 'refund_reversal_delivered' THEN NULL
                   WHEN v.ok = 'package' OR o.package_id IS NOT NULL THEN 'package_liability'
                   ELSE 'paid_not_delivered' END AS liab,
         -- 0211: a difference line's component sits with its money, at the branch that billed it (a close reverses its VAT at the seller)
         CASE WHEN v.ok = 'line' AND o.package_id IS NOT NULL THEN o.branch_id ELSE v.branch_id END AS lbr,
         CASE v.ok WHEN 'package' THEN v.oid WHEN 'session' THEN s.package_id WHEN 'line' THEN o.package_id END AS pkg,
         v.at < (SELECT at FROM cut) AND v.sk <> 'vat_cutover_opening' AND r.object_id IS NOT NULL AS inc
    FROM vatm v LEFT JOIN own o ON o.line_id = v.oid
    LEFT JOIN public.package_sessions s ON v.ok = 'session' AND s.tenant_id = p_tenant AND s.id = v.oid
    LEFT JOIN res r ON r.object_kind = v.ok AND r.object_id = v.oid),
-- patient balance: FIFO consumption of credits by debits per account (owner D-B2): overlap of cumulative intervals over seq.
-- opening_reversal matches its original opening credit's branch directly outside ordinary FIFO, and reversed opening credits
-- are excluded from the ordinary FIFO credit pool so later debits never consume them (r3 P1 #3).
be_all_cr AS (SELECT b.* FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.amount > 0),
be AS (SELECT b.*, sum(abs(b.amount)) FILTER (WHERE b.amount > 0) OVER w AS c_hi, sum(abs(b.amount)) FILTER (WHERE b.amount < 0) OVER w AS d_hi
         FROM public.balance_entries b
        WHERE b.tenant_id = p_tenant
          AND b.kind <> 'opening_reversal'
          AND NOT (
            b.kind = 'opening_balance'
            AND EXISTS (
              SELECT 1 FROM public.balance_entries rev
               WHERE rev.tenant_id = b.tenant_id
                 AND rev.account_id = b.account_id
                 AND rev.kind = 'opening_reversal'
                 AND rev.source_kind = 'import_opening_fact'
                 AND rev.source_id = b.source_id
            )
          )
       WINDOW w AS (PARTITION BY b.account_id ORDER BY b.seq ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)),
cr AS (SELECT be.*, be.c_hi - be.amount AS c_lo FROM be WHERE be.amount > 0),
db AS (SELECT be.*, be.d_hi + be.amount AS d_lo FROM be WHERE be.amount < 0),
fifo AS (SELECT db.id AS debit_id, db.kind, db.created_at, cr.branch_id AS origin_branch, cr.id AS credit_id, db.account_id,
                least(cr.c_hi, db.d_hi) - greatest(cr.c_lo, db.d_lo) AS amt
           FROM db JOIN cr ON cr.account_id = db.account_id AND cr.c_lo < db.d_hi AND db.d_lo < cr.c_hi),
-- package liability, money (its VAT component comes from vobj: the package object — payment VAT, S1b/S5b attribution to a delivered session,
-- S4/S5 reversals, residue — and difference lines): settlements of the own line and difference lines (gross); a redemption takes the
-- session's allocated value (a PKP-at-issue package's session VAT leaves through the attribution; a non-PKP-at-issue session's VAT is first
-- due at delivery, S1, inside that value) plus the dearer difference line's remaining net of its VAT position; a cheaper substitution moves
-- its gross difference to balance (its VAT reversal is S5, now or later); a difference line refunded (undelivered); the close moves the gross
-- 0211: every row at the branch where the money sits (the selling branch; a difference line's own branch) and dated by the branch whose fact it is
-- (day_branch), as the journal posts it.
-- what a performed session takes of its difference lines, per branch that billed them: paid less refunded up to the delivery, net of the line's
-- VAT position, which leaves with the delivery (its VAT movements stay subtracted in the VAT component)
dv AS (
  SELECT o.diff_session AS session_id, o.branch_id,
         sum(coalesce((SELECT sum(a.amount) FROM alloc a WHERE a.invoice_line_id = o.line_id AND a.created_at <= s.redeemed_at), 0)
             - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = o.line_id AND r.state = 'paid' AND r.paid_at <= s.redeemed_at), 0)
             - coalesce((SELECT sum(v.amount) FROM vobj v WHERE v.ok = 'line' AND v.oid = o.line_id AND v.at <= s.redeemed_at), 0)) AS amount
    FROM dl o JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = o.diff_session WHERE s.state = 'redeemed' GROUP BY o.diff_session, o.branch_id),
-- what a close moved of the unused difference lines billed at another branch than the seller: gross, and the VAT it reversed of them
dc AS (
  SELECT p.id AS package_id, p.sold_branch_id, p.closed_at, o.branch_id,
         sum(l.moved_to_balance - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = l.id AND r.state = 'paid'), 0)) AS gross,
         -sum(coalesce((SELECT sum(e.delta) FROM public.vat_events e WHERE e.tenant_id = p_tenant AND e.object_kind = 'line' AND e.object_id = l.id
                           AND e.cause = 'package_close_line' AND e.source_id = p.id), 0)) AS vat
    FROM dl o JOIN pkl p ON p.id = o.package_id AND p.closed_at IS NOT NULL AND p.sold_branch_id <> o.branch_id
    JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = o.diff_session AND s.state = 'closed'
    JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = o.line_id GROUP BY p.id, p.sold_branch_id, p.closed_at, o.branch_id),
pkg_gross AS (
  SELECT o.package_id, 'settlement'::text AS term, a.created_at AS at, a.branch_id, a.branch_id AS day_branch, a.amount AS amount, 'payment_allocation'::text AS sk, a.id AS sid
    FROM alloc a JOIN own o ON o.line_id = a.invoice_line_id WHERE o.package_id IS NOT NULL
  UNION ALL
  SELECT s.package_id, 'redemption', s.redeemed_at, p.sold_branch_id, s.redeemed_branch_id,
         -(s.allocated_value + coalesce((SELECT sum(d.amount) FROM dv d WHERE d.session_id = s.id AND d.branch_id = p.sold_branch_id), 0)), 'package_session', s.id
    FROM public.package_sessions s JOIN pkl p ON p.id = s.package_id WHERE s.tenant_id = p_tenant AND s.state IN ('redeemed','reversed')
  UNION ALL
  SELECT r.package_id, 'session_reversed', r.decided_at, p.sold_branch_id, r.branch_id, r.amount, 'package_session', r.session_id
    FROM public.package_session_reversals r JOIN pkl p ON p.id = r.package_id WHERE r.tenant_id = p_tenant AND r.state = 'approved'
  UNION ALL
  SELECT r.package_id, 'session_reversed_balance', r.decided_at, p.sold_branch_id, r.branch_id, -r.amount, 'package_session', r.session_id
    FROM public.package_session_reversals r JOIN pkl p ON p.id = r.package_id WHERE r.tenant_id = p_tenant AND r.state = 'approved' AND r.balance_entry_id IS NOT NULL
  UNION ALL
  SELECT p.id, 'restore', p.created_at, p.sold_branch_id, p.sold_branch_id, p.price, 'package', p.id FROM pkl p WHERE p.restored_from_id IS NOT NULL
  UNION ALL
  SELECT s.package_id, 'redemption', s.redeemed_at, d.branch_id, s.redeemed_branch_id, -d.amount, 'package_session', s.id
    FROM dv d JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = d.session_id JOIN pkl p ON p.id = s.package_id AND p.sold_branch_id <> d.branch_id
  UNION ALL
  SELECT u.package_id, 'substitution', u.decided_at, p.sold_branch_id, u.branch_id, u.difference, 'package_substitution', u.id
    FROM public.package_substitutions u JOIN pkl p ON p.id = u.package_id WHERE u.tenant_id = p_tenant AND u.state = 'approved' AND u.difference < 0
  UNION ALL
  SELECT o.package_id, 'refund', r.paid_at, r.branch_id, r.branch_id, -r.amount, 'refund', r.id
    FROM public.refunds r JOIN own o ON o.line_id = r.invoice_line_id
   WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND NOT r.delivered AND o.package_id IS NOT NULL
  UNION ALL
  SELECT p.id, 'close', p.closed_at, p.sold_branch_id, p.sold_branch_id,
         -coalesce((SELECT sum(b.amount) FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.source_kind = 'package' AND b.source_id = p.id
                     AND b.kind IN ('from_expiry','from_cancel')), 0)
         + coalesce((SELECT sum(c.gross) FROM dc c WHERE c.package_id = p.id), 0),
         'package', p.id
    FROM pkl p WHERE p.closed_at IS NOT NULL
  UNION ALL
  SELECT c.package_id, 'close', c.closed_at, c.branch_id, c.sold_branch_id, -c.gross, 'package', c.package_id FROM dc c),
-- P11: what each paid batch cleared, paid and moved between branches
pay AS MATERIALIZED (SELECT p.*, public.tax_local_date(p_tenant, p.paid_at, NULL) AS on_day FROM public.commission_payout_moves(p_tenant) p WHERE v_split AND (g_cash OR g_ib OR g_com OR g_debt)),
-- every row (day NULL = the local day of (at, branch_id), filled in below) (ledger, term, day, at, branch_id, dim, amount, source_kind, source_id, object_kind, object_id, incomplete)
m (ledger, term, day, at, branch_id, dim, amount, source_kind, source_id, object_kind, object_id, incomplete) AS (
-- ── cash / bank (dim: cash, petty_cash, bank) and gateway clearing (dim: the method) ──
SELECT CASE WHEN y.method IN ('cash','transfer') THEN 'cash_bank' ELSE 'gateway_clearing' END, 'receipt',
       NULL::date, y.received_at, y.branch_id,
       CASE y.method WHEN 'cash' THEN 'cash' WHEN 'transfer' THEN 'bank' ELSE y.method END, y.amount, 'payment', y.id, NULL::text, NULL::uuid, false
  FROM public.payments y WHERE g_cash AND y.tenant_id = p_tenant AND NOT y.is_simulated AND y.method <> 'balance'
UNION ALL
-- 0356: a payment method corrected after approval moves the money on the day it was approved; the first receipt row stays
SELECT CASE WHEN x.method IN ('cash','transfer') THEN 'cash_bank' ELSE 'gateway_clearing' END, 'method_corrected', NULL, c.decided_at, c.branch_id,
       CASE x.method WHEN 'cash' THEN 'cash' WHEN 'transfer' THEN 'bank' ELSE x.method END, x.amount, 'payment_method_correction', c.id, NULL, NULL, false
  FROM public.payment_method_corrections c CROSS JOIN LATERAL (VALUES (c.method_from, -c.amount), (c.method_to, c.amount)) x(method, amount)
 WHERE g_cash AND c.tenant_id = p_tenant AND c.state IN ('approved','replaced')
UNION ALL
SELECT CASE WHEN d.refund_method = 'edc' THEN 'gateway_clearing' ELSE 'cash_bank' END, 'refund_dp', NULL,
       d.decided_at, d.branch_id, CASE d.refund_method WHEN 'cash' THEN 'cash' WHEN 'transfer' THEN 'bank' ELSE d.refund_method END, -d.amount,
       'booking_deposit', d.id, NULL, NULL, false
  FROM public.booking_deposits d WHERE g_cash AND d.tenant_id = p_tenant AND d.state = 'refunded'
UNION ALL
SELECT CASE WHEN x.dim IN ('paylater','voucher') THEN 'gateway_clearing' ELSE 'cash_bank' END, 'refund', NULL, r.paid_at, r.branch_id,
       x.dim, x.amount, 'refund', r.id, NULL, NULL, false
  FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id
 -- P05: a split refund leaves in two parts
 CROSS JOIN LATERAL (SELECT CASE r.paid_method WHEN 'cash' THEN 'cash' WHEN 'paylater' THEN 'paylater' WHEN 'voucher' THEN 'voucher' ELSE 'bank' END AS dim, b.amount + CASE WHEN r.paid_method = 'split' THEN r.paid_cash ELSE 0 END AS amount
                     UNION ALL SELECT 'cash', -r.paid_cash WHERE r.paid_method = 'split') x
 WHERE g_cash AND r.tenant_id = p_tenant AND r.state = 'paid'
UNION ALL
SELECT 'cash_bank', 'commission_paid', NULL, pb.paid_at, NULL,
       CASE pb.paid_method WHEN 'cash' THEN 'cash' ELSE 'bank' END, -sum(l.net_payable)::bigint, 'payout_batch', pb.id, NULL, NULL, false
  FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
 WHERE g_cash AND NOT v_split AND pb.tenant_id = p_tenant AND pb.state = 'paid' GROUP BY pb.id, pb.paid_at, pb.paid_method HAVING sum(l.net_payable) > 0
UNION ALL
SELECT 'cash_bank', 'commission_paid', p.on_day, p.paid_at, p.branch_id, CASE WHEN p.paid_method = 'cash' THEN CASE WHEN p.on_day >= v_drawer THEN 'petty_cash' ELSE 'cash' END ELSE 'bank' END, -sum(p.money)::bigint, 'payout_batch', p.batch_id, NULL, NULL, false
  FROM pay p WHERE g_cash GROUP BY p.batch_id, p.on_day, p.paid_at, p.paid_method, p.branch_id HAVING sum(p.money) > 0
UNION ALL
-- 0500: a pay sheet paid, without the commission of its batch (that is the row above)
SELECT 'cash_bank', 'pay_sheet_paid', q.on_day, ps.paid_at, c.branch_id, CASE WHEN ps.paid_method = 'cash' THEN CASE WHEN q.on_day >= v_drawer THEN 'petty_cash' ELSE 'cash' END ELSE 'bank' END, -(c.seat + c.items - c.tax), 'pay_sheet', ps.id, NULL, NULL, false
  FROM public.pay_sheets ps CROSS JOIN LATERAL (SELECT public.tax_local_date(p_tenant, ps.paid_at, NULL) AS on_day) q CROSS JOIN LATERAL public.pay_cost_rows(p_tenant, ps.period_key) c
 WHERE g_cash AND ps.tenant_id = p_tenant AND ps.state = 'paid' AND c.seat + c.items - c.tax <> 0
UNION ALL
SELECT 'cash_bank', 'commission_tax_corrected', NULL, x.corrected_at, x.branch_id, CASE x.method WHEN 'transfer' THEN 'bank' ELSE x.method END, x.amount, 'payout_tax_correction', x.id, NULL, NULL, false
  FROM public.payout_tax_correction_parts(p_tenant) x WHERE g_cash AND v_split AND x.method IN ('transfer','petty_cash') AND x.amount <> 0
UNION ALL
SELECT 'cash_bank', 'staff_debt_collected', x.received_on, x.decided_at, x.branch_id, CASE x.method WHEN 'transfer' THEN 'bank' ELSE x.method END, x.amount, 'staff_debt_entry', x.id, NULL, NULL, false
  FROM public.staff_debt_entries x WHERE g_cash AND v_split AND x.tenant_id = p_tenant AND x.kind = 'collected' AND x.method <> 'salary'
UNION ALL
SELECT 'cash_bank', 'expense', x.business_date, x.recorded_at, x.branch_id, CASE WHEN x.funding = 'cash' AND x.business_date >= v_drawer THEN 'petty_cash' ELSE x.funding END, -x.amount, 'expense', x.id, NULL, NULL, false
  FROM public.expenses x WHERE g_cash AND x.tenant_id = p_tenant AND x.funding IN ('petty_cash','cash','bank')
UNION ALL
SELECT 'cash_bank', 'expense_reversed', NULL, x.reversed_at, x.branch_id,
       CASE WHEN x.funding = 'cash' AND x.business_date >= v_drawer THEN 'petty_cash' ELSE x.funding END, x.amount, 'expense', x.id, NULL, NULL, false
  FROM public.expenses x WHERE g_cash AND x.tenant_id = p_tenant AND x.funding IN ('petty_cash','cash','bank') AND x.reversed_at IS NOT NULL
UNION ALL
SELECT 'cash_bank', 'supplier_payment', x.paid_on::date, x.recorded_at, x.branch_id, CASE WHEN x.method = 'cash' THEN CASE WHEN public.tax_local_date(p_tenant, x.recorded_at, x.branch_id) >= v_drawer THEN 'petty_cash' ELSE 'cash' END ELSE 'bank' END, -x.amount,
       'supplier_payment', x.id, NULL, NULL, false
  FROM public.supplier_payments x WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'supplier_payment_reversed', NULL, x.reversed_at, x.branch_id,
       CASE WHEN x.method = 'cash' THEN CASE WHEN public.tax_local_date(p_tenant, x.recorded_at, x.branch_id) >= v_drawer THEN 'petty_cash' ELSE 'cash' END ELSE 'bank' END, x.amount, 'supplier_payment', x.id, NULL, NULL, false
  FROM public.supplier_payments x WHERE g_cash AND x.tenant_id = p_tenant AND x.reversed_at IS NOT NULL
-- 0256: a supplier paid a credit back into the bank
UNION ALL
SELECT 'cash_bank', 'supplier_refund', x.received_on, x.recorded_at, x.branch_id, 'bank', x.amount, 'supplier_credit_refund', x.id, NULL, NULL, false
  FROM public.supplier_credit_refunds x WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'supplier_refund_reversed', NULL, x.reversed_at, x.branch_id, 'bank', -x.amount, 'supplier_credit_refund', x.id, NULL, NULL, false
  FROM public.supplier_credit_refunds x WHERE g_cash AND x.tenant_id = p_tenant AND x.reversed_at IS NOT NULL
-- P13: money moved between the drawer, petty cash, the way to the bank and the bank; approved differences
UNION ALL
SELECT 'cash_bank', 'cash_moved', x.moved_on, x.recorded_at, x.branch_id, CASE z.place WHEN 'drawer' THEN 'cash' ELSE z.place END, z.sign * x.amount, 'cash_move', x.id, NULL, NULL, false
  FROM public.cash_moves x CROSS JOIN LATERAL (VALUES (x.from_place, -1), (x.to_place, 1)) z(place, sign) WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'cash_difference', public.tax_local_date(p_tenant, s.closed_at, s.branch_id), ap.decided_at, c.branch_id, 'cash', c.counted_cash - c.expected_cash, 'cash_shift_count', c.id, NULL, NULL, false
  FROM public.cash_shift_counts c JOIN public.cash_shifts s ON s.tenant_id = c.tenant_id AND s.id = c.shift_id JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id AND ap.state = 'approved'
 WHERE g_cash AND c.tenant_id = p_tenant AND public.tax_local_date(p_tenant, s.closed_at, s.branch_id) >= v_drawer
UNION ALL
SELECT 'cash_bank', 'petty_difference', public.tax_local_date(p_tenant, c.counted_at, c.branch_id), c.closed_at, c.branch_id, 'petty_cash', c.counted - c.book, 'petty_cash_count', c.id, NULL, NULL, false
  FROM public.petty_cash_counts c WHERE g_cash AND c.tenant_id = p_tenant AND c.state = 'approved'
-- 0174 (HYG-AUDIT-37): a Setoran QRIS/EDC clears its gross from Kliring gateway (dim = method) and puts what was received in the bank
UNION ALL
SELECT 'gateway_clearing', 'gateway_settlement', g.settled_on, g.recorded_at, g.branch_id, g.method, -g.gross, 'gateway_settlement', g.id, NULL, NULL, false
  FROM public.gateway_settlements g WHERE g_cash AND g.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'gateway_settlement', g.settled_on, g.recorded_at, g.branch_id, 'bank', g.received, 'gateway_settlement', g.id, NULL, NULL, false
  FROM public.gateway_settlements g WHERE g_cash AND g.tenant_id = p_tenant
-- u-close-money: a payout taken back, on the day of the payout; the first row stays
UNION ALL
SELECT z.ledger, 'gateway_settlement_reversed', g.settled_on, x.reversed_at, g.branch_id, z.dim, z.amount, 'gateway_settlement_reversal', x.id, NULL, NULL, false
  FROM public.gateway_settlement_reversals x JOIN public.gateway_settlements g ON g.tenant_id = x.tenant_id AND g.id = x.settlement_id
 CROSS JOIN LATERAL (VALUES ('gateway_clearing', g.method, g.gross), ('cash_bank', 'bank', -g.received)) z(ledger, dim, amount) WHERE g_cash AND x.tenant_id = p_tenant
-- ── paid-not-delivered (ordinary lines): money in gross, delivery at the contractual net (line total − its VAT, frozen at issue; plan r5
-- §2.1), and the VAT component of the line objects (vobj) ──
UNION ALL
SELECT 'paid_not_delivered', 'settlement', NULL, a.created_at, a.branch_id, NULL, a.amount, 'payment_allocation', a.id, 'line', o.line_id, false
  FROM alloc a JOIN own o ON o.line_id = a.invoice_line_id WHERE g_pnd AND o.package_id IS NULL
UNION ALL
SELECT 'paid_not_delivered', 'dp_applied', NULL, d.decided_at, d.branch_id, NULL, d.amount, 'booking_deposit', d.id, 'line', d.applied_line_id, false
  FROM public.booking_deposits d WHERE g_pnd AND d.tenant_id = p_tenant AND d.state = 'applied'
UNION ALL
SELECT 'paid_not_delivered', 'receivable_convert', NULL, rv.created_at, rv.branch_id, NULL, rl.amount, 'receivable', rv.id, 'line', rl.invoice_line_id, false
  FROM public.receivables rv JOIN public.receivable_lines rl ON rl.tenant_id = rv.tenant_id AND rl.receivable_id = rv.id WHERE g_pnd AND rv.tenant_id = p_tenant
UNION ALL
SELECT 'paid_not_delivered', 'performance', NULL, x.at, x.branch_id, NULL, x.amount, x.source_kind, x.source_id, 'line', x.line_id, false
  FROM public.subledger_performance(p_tenant) x WHERE g_pnd
UNION ALL
SELECT 'paid_not_delivered', 'refund', NULL, r.paid_at, r.branch_id, NULL, -r.amount, 'refund', r.id, 'line', r.invoice_line_id, false
  FROM public.refunds r JOIN own o ON o.line_id = r.invoice_line_id
 WHERE g_pnd AND r.tenant_id = p_tenant AND r.state = 'paid' AND NOT r.delivered AND o.package_id IS NULL
UNION ALL
SELECT 'paid_not_delivered', 'interrupted', NULL, x.created_at, x.branch_id, NULL, -x.amount, 'balance_entry', x.entry_id, 'line', x.line_id, false
  FROM intr x WHERE g_pnd
-- the VAT component of both net liabilities: every VAT-object movement, with the opposite sign, in its owning liability
UNION ALL
SELECT v.liab, 'vat_' || v.term, CASE WHEN coalesce(v.dbr, v.branch_id) <> v.lbr THEN public.tax_local_date(p_tenant, v.at, coalesce(v.dbr, v.branch_id)) END,
       v.at, v.lbr, NULL, -v.amount, v.sk, v.sid,
       CASE WHEN v.liab = 'package_liability' THEN 'package' ELSE v.ok END, CASE WHEN v.liab = 'package_liability' THEN v.pkg ELSE v.oid END, v.inc
  FROM vobj v WHERE (g_pnd OR g_pkg) AND v.liab IS NOT NULL
-- ── receivables (gross) ──
UNION ALL
SELECT 'receivables', 'created', NULL, rv.created_at, rv.branch_id, NULL, rv.amount, 'receivable', rv.id, 'receivable', rv.id, false
  FROM public.receivables rv WHERE g_rcv AND rv.tenant_id = p_tenant
UNION ALL
SELECT 'receivables', 'collected', NULL, c.received_at, c.branch_id, NULL, -c.amount, 'receivable_collection', c.id, 'receivable', c.receivable_id, false
  FROM public.receivable_collections c WHERE g_rcv AND c.tenant_id = p_tenant
UNION ALL
SELECT 'receivables', 'written_off', NULL, w.created_at, w.branch_id, NULL, -w.amount, 'write_off', w.id, 'receivable', w.receivable_id, false
  FROM public.write_offs w WHERE g_rcv AND w.tenant_id = p_tenant
-- ── patient balance (gross): credits at their own branch; ordinary debits FIFO against live credits (D-B2);
-- opening_reversal debits matched directly to their original opening credit branch (r3 P1 #3) ──
UNION ALL
SELECT 'patient_balance', b.kind, NULL, b.created_at, b.branch_id, NULL, b.amount,
       'balance_entry', b.id, 'balance_account', b.account_id, false
  FROM be_all_cr b WHERE g_bal
UNION ALL
SELECT 'patient_balance', f.kind, NULL, f.created_at, f.origin_branch, f.credit_id::text, -f.amt,
       'balance_entry', f.debit_id, 'balance_account', f.account_id, false
  FROM fifo f WHERE g_bal AND f.amt > 0
UNION ALL
SELECT 'patient_balance', b.kind, NULL, b.created_at, b.branch_id, NULL, b.amount,
       'balance_entry', b.id, 'balance_account', b.account_id, false
  FROM public.balance_entries b WHERE g_bal AND b.tenant_id = p_tenant AND b.kind = 'opening_reversal'

-- ── package liability (gross money; its VAT component above) and inter-branch clearing ──
UNION ALL
SELECT 'package_liability', x.term, CASE WHEN x.day_branch <> x.branch_id THEN public.tax_local_date(p_tenant, x.at, x.day_branch) END, x.at, x.branch_id, NULL, x.amount, x.sk, x.sid, 'package', p.id, false
  FROM pkg_gross x JOIN pkl p ON p.id = x.package_id WHERE g_pkg
UNION ALL
-- inter-branch: value that leaves the branch where it sits (f, credit) for the branch that earns it or holds it next (t). A redemption takes the
-- session's value from the seller and its difference from the branch that billed it to the performing branch, with each attribution of
-- package-object VAT to that session (S1b at the redemption, S5b later) at its own time. 0211: a cheaper swap decided at another branch, the
-- unused difference of another branch at a close, and a difference refunded after its session cross the same way.
SELECT 'inter_branch', x.term, CASE WHEN x.day_branch <> z.br THEN public.tax_local_date(p_tenant, x.at, x.day_branch) END, x.at, z.br, NULL, z.sign * x.amount, x.sk, x.sid,
       'package', x.package_id, false
  FROM (SELECT g.term, g.package_id, g.branch_id AS f, g.day_branch AS t, g.day_branch, g.at, -g.amount AS amount, g.sk, g.sid
          FROM pkg_gross g WHERE g.term IN ('redemption','substitution','session_reversed')
        UNION ALL
        SELECT 'redemption', v.pkg, v.branch_id, v.dbr, v.dbr, v.at, v.amount, v.sk, v.sid FROM vobj v WHERE v.ok = 'package' AND v.term = 'session_attribution'
        UNION ALL
        SELECT 'close', c.package_id, c.branch_id, c.sold_branch_id, c.sold_branch_id, c.closed_at, c.gross - c.vat, 'package', c.package_id FROM dc c
        UNION ALL
        SELECT 'refund', o.package_id, s.redeemed_branch_id, r.branch_id, r.branch_id, r.paid_at, r.amount - r.vat_reversed, 'refund', r.id
          FROM public.refunds r JOIN dl o ON o.line_id = r.invoice_line_id JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = o.diff_session
         WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND r.delivered) x
 CROSS JOIN LATERAL (VALUES (x.f, 1), (x.t, -1)) z(br, sign)
 WHERE g_ib AND x.f <> x.t
-- 0256 (rulebook 75): a balance used or paid out at another branch than the one it was paid in at
UNION ALL
SELECT 'inter_branch', 'balance_used', NULL, f.created_at, z.br, NULL, z.sign * f.amt, 'balance_entry', f.debit_id, 'balance_account', f.account_id, false
  FROM fifo f JOIN public.balance_entries e ON e.tenant_id = p_tenant AND e.id = f.debit_id
 CROSS JOIN LATERAL (VALUES (f.origin_branch, 1), (e.branch_id, -1)) z(br, sign)
 WHERE g_ib AND f.kind IN ('use','cash_refund','to_package_restore','dp_correction_undo') AND f.amt > 0 AND f.origin_branch <> e.branch_id
   AND public.tax_local_date(p_tenant, f.created_at, e.branch_id) >= public.ledger_rule_since('balance_branches')
-- P11 (rulebook 80): a branch that paid for another branch of the same person
UNION ALL
SELECT 'inter_branch', 'commission_paid', p.on_day, p.paid_at, p.branch_id, NULL, sum(p.between_branches)::bigint, 'payout_batch', p.batch_id, NULL, NULL, false
  FROM pay p WHERE g_ib GROUP BY p.batch_id, p.on_day, p.paid_at, p.branch_id HAVING sum(p.between_branches) <> 0
-- ── booking DP (net) ──
UNION ALL
SELECT 'booking_dp', 'received', NULL, d.received_at, d.branch_id, NULL, d.vat_base, 'booking_deposit', d.id, 'deposit', d.id, false
  FROM public.booking_deposits d WHERE g_dp AND d.tenant_id = p_tenant
UNION ALL
SELECT 'booking_dp', CASE d.state WHEN 'moved_to_balance' THEN 'moved' ELSE d.state END, NULL, d.decided_at,
       d.branch_id, NULL, -d.vat_base, 'booking_deposit', d.id, 'deposit', d.id, false
  FROM public.booking_deposits d WHERE g_dp AND d.tenant_id = p_tenant AND d.state <> 'held'
-- ── commission payable (per recipient, dim = staff id) ──
UNION ALL
SELECT 'commission_payable', 'accrued', NULL, e.accrued_at, e.branch_id, e.staff_id::text, e.amount,
       'commission_entitlement', e.id, 'staff', e.staff_id, false
  FROM public.commission_entitlements e WHERE g_com AND e.tenant_id = p_tenant AND e.amount <> 0
UNION ALL
SELECT 'commission_payable', 'adjusted', NULL, x.adjusted_at, x.branch_id, x.staff_id::text, x.amount,
       'commission_adjustment', x.id, 'staff', x.staff_id, false
  FROM public.commission_adjustments x WHERE g_com AND x.tenant_id = p_tenant AND NOT (v_split AND x.after_payout)
UNION ALL
SELECT 'commission_payable', 'paid', NULL, pb.paid_at, NULL, l.staff_id::text, -l.net_payable,
       'payout_batch', pb.id, 'staff', l.staff_id, false
  FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
 WHERE g_com AND NOT v_split AND pb.tenant_id = p_tenant AND pb.state = 'paid' AND l.net_payable > 0
UNION ALL
SELECT 'commission_payable', CASE p.part WHEN 'late' THEN 'moved' ELSE 'paid' END, p.on_day, p.paid_at, p.branch_id, p.staff_id::text, -sum(p.payable)::bigint, 'payout_batch', p.batch_id, 'staff', p.staff_id, false
  FROM pay p WHERE g_com GROUP BY p.batch_id, p.part, p.on_day, p.paid_at, p.branch_id, p.staff_id HAVING sum(p.payable) <> 0
-- ── staff debt (P11; per person, dim = staff id): paid commission taken back, less what batches recovered and the owner decided ──
UNION ALL
SELECT 'staff_receivable', 'taken_back', NULL, x.adjusted_at, x.branch_id, x.staff_id::text, -x.amount, 'commission_adjustment', x.id, 'staff', x.staff_id, false
  FROM public.commission_adjustments x WHERE g_debt AND x.tenant_id = p_tenant AND x.after_payout
UNION ALL
SELECT 'staff_receivable', CASE p.part WHEN 'late' THEN 'moved' ELSE 'recovered' END, p.on_day, p.paid_at, p.branch_id, p.staff_id::text, -sum(p.debt)::bigint, 'payout_batch', p.batch_id, 'staff', p.staff_id, false
  FROM pay p WHERE g_debt GROUP BY p.batch_id, p.part, p.on_day, p.paid_at, p.branch_id, p.staff_id HAVING sum(p.debt) <> 0
UNION ALL
SELECT 'staff_receivable', x.kind, coalesce(x.received_on, public.tax_local_date(p_tenant, x.decided_at, NULL)), x.decided_at, x.branch_id, x.staff_id::text, -x.amount, 'staff_debt_entry', x.id, 'staff', x.staff_id, false
  FROM public.staff_debt_entries x WHERE g_debt AND x.tenant_id = p_tenant
UNION ALL -- decided before P11: no posting, no branch
SELECT 'staff_receivable', 'decided_before', NULL, r.decided_at, NULL, r.staff_id::text, -r.amount, 'staff_commission_receivable', r.id, 'staff', r.staff_id, false
  FROM public.staff_commission_receivables r WHERE g_debt AND r.tenant_id = p_tenant AND r.state <> 'open' AND r.closed_as IS NULL

-- ── VAT payable: the signed position of the canonical objects, plus the finance facts (D-A1) ──
UNION ALL
SELECT 'vat', v.term, CASE WHEN v.dbr <> v.branch_id THEN public.tax_local_date(p_tenant, v.at, v.dbr) END, v.at, v.branch_id, NULL, v.amount, v.sk, v.sid, v.ok, v.oid, v.inc FROM vobj v WHERE g_vat
UNION ALL
SELECT 'vat', 'input_credited', c.effective_on, c.recorded_at, NULL, c.tax_period, -c.amount, 'vat_input_credit', c.id, NULL, NULL, false
  FROM public.vat_input_credits c WHERE g_vat AND c.tenant_id = p_tenant
UNION ALL
SELECT 'vat', 'paid', p.paid_on, p.recorded_at, NULL, p.tax_period, -p.amount, 'vat_payment', p.id, NULL, NULL, false
  FROM public.vat_payments p WHERE g_vat AND p.tenant_id = p_tenant
-- ── opening-data import adjustments (T-128, PR-85, DATA-58, DEC-133) ──
UNION ALL
SELECT 'package_liability', 'opening_import', f.effective_date, f.created_at, f.branch_id, NULL, f.amount_idr,
       'import_opening_fact', f.id, 'package', f.entity_id, false
  FROM public.import_opening_facts f WHERE g_pkg AND f.tenant_id = p_tenant AND f.fact_kind = 'package'
UNION ALL
SELECT 'package_liability', 'opening_import_reversed', f.effective_date, f.reversed_at, f.branch_id, NULL, -f.amount_idr,
       'import_opening_fact', f.id, 'package', f.entity_id, false
  FROM public.import_opening_facts f WHERE g_pkg AND f.tenant_id = p_tenant AND f.fact_kind = 'package' AND f.reversed_at IS NOT NULL
UNION ALL
SELECT 'receivables', 'opening_import_reversed', NULL, rv.created_at, rv.branch_id, NULL, -rv.amount,
       'receivable', rv.id, 'receivable', rv.id, false
  FROM public.receivables rv WHERE g_rcv AND rv.tenant_id = p_tenant AND rv.is_opening AND rv.state = 'opening_reversed'
)
-- the local day of (at, branch_id) unless the row has its own date: tax_local_date's rule (0086), joined once instead of called per row
SELECT m.ledger, m.term::text, coalesce(m.day, (m.at AT TIME ZONE coalesce(b.timezone, z.tz))::date), m.at, m.branch_id, m.dim, m.amount::bigint, m.source_kind, m.source_id,
       m.object_kind, m.object_id, m.incomplete
  FROM m LEFT JOIN public.branches b ON b.tenant_id = p_tenant AND b.id = m.branch_id
 CROSS JOIN (SELECT coalesce((SELECT f.timezone FROM public.branches f WHERE f.tenant_id = p_tenant ORDER BY f.created_at, f.id LIMIT 1), 'Asia/Jakarta') AS tz) z
 WHERE m.amount <> 0 AND (p_ledgers IS NULL OR m.ledger = ANY (p_ledgers));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.gateway_settlement_desk(p_from date, p_to date, p_branch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.subledger_actor(ARRAY['owner','finance','auditor'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', g.id, 'branch_id', g.branch_id, 'method', g.method, 'day', g.settled_on, 'gross', g.gross, 'received', g.received, 'fee', g.fee, 'reference', g.reference, 'reversed_at', x.reversed_at, 'reverse_reason', x.reason, 'reversed_by', st.display_name,
                                                              'locked', x.id IS NULL AND public.gateway_settlement_locked(g.tenant_id, g.id))
                        ORDER BY g.settled_on DESC, g.recorded_at DESC, g.id DESC) FROM public.gateway_settlements g
                       LEFT JOIN public.gateway_settlement_reversals x ON x.tenant_id = g.tenant_id AND x.settlement_id = g.id LEFT JOIN public.staff st ON st.tenant_id = x.tenant_id AND st.id = x.reversed_by
                       WHERE g.tenant_id = a.tenant_id AND (p_branch IS NULL OR g.branch_id = p_branch) AND g.settled_on BETWEEN p_from AND p_to), '[]'::jsonb),
    -- q-market-3, 4: what was paid in the period by card instalment and per paylater provider, to compare with the statement
    'split', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', q.branch_id, 'method', q.method, 'label', q.label, 'count', q.n, 'amount', q.amount) ORDER BY q.method, q.label, q.branch_id)
                         FROM (SELECT y.branch_id, y.method, CASE y.method WHEN 'edc' THEN y.details ->> 'instalment_months' ELSE y.details ->> 'provider' END AS label, count(*)::int AS n, sum(y.amount)::bigint AS amount
                                 FROM public.payments_now y WHERE y.tenant_id = a.tenant_id AND (p_branch IS NULL OR y.branch_id = p_branch) AND NOT y.is_simulated
                                  AND (y.method IN ('paylater','voucher') OR y.method = 'edc' AND y.details ? 'instalment_months')
                                  AND public.tax_local_date(a.tenant_id, y.received_at, y.branch_id) BETWEEN p_from AND p_to GROUP BY 1, 2, 3) q), '[]'::jsonb),
    'open', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', o.branch_id, 'method', o.method, 'amount', o.amount) ORDER BY b.name, o.method) FROM (
        SELECT z.branch_id, z.method, sum(z.amount)::bigint AS amount FROM (
          SELECT y.branch_id, y.method, y.amount FROM public.payments_now y WHERE y.tenant_id = a.tenant_id AND NOT y.is_simulated AND y.method IN ('edc','qris','qris_manual','va','payment_link','paylater','voucher')
          UNION ALL SELECT d.branch_id, d.refund_method, -d.amount FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.state = 'refunded' AND d.refund_method = 'edc'
          UNION ALL SELECT z.branch_id, z.paid_method, z.amount FROM (SELECT r.branch_id, r.paid_at, r.paid_method, b.amount FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id WHERE r.tenant_id = a.tenant_id AND r.state = 'paid' AND r.paid_method IN ('paylater','voucher')) z
          UNION ALL SELECT g.branch_id, g.method, -g.gross FROM public.gateway_settlements_now g WHERE g.tenant_id = a.tenant_id) z
         WHERE p_branch IS NULL OR z.branch_id = p_branch GROUP BY z.branch_id, z.method HAVING sum(z.amount) > 0) o JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = o.branch_id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.gateway_settlement_record(p_key text, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.subledger_actor(ARRAY['finance'], NULL);
  v_branch uuid;
  v_method text := p ->> 'method';
  v_ref text := btrim(coalesce(p ->> 'reference', ''));
  v_date date;
  v_gross bigint;
  v_received bigint;
  v_id uuid;
  v_same boolean;
  v_open bigint;
BEGIN
  IF NOT public.tenant_capability('configuration') AND NOT public.tenant_capability('cashier') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: settlements are not available now' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$'
     OR p - 'branch_id' - 'method' - 'settled_on' - 'gross' - 'received' - 'reference' <> '{}'::jsonb
     OR coalesce(v_method, '') NOT IN ('edc','qris','qris_manual','va','payment_link','paylater','voucher')
     OR jsonb_typeof(p -> 'gross') IS DISTINCT FROM 'number' OR (p ->> 'gross') !~ '^[0-9]{1,13}$'
     OR jsonb_typeof(p -> 'received') IS DISTINCT FROM 'number' OR (p ->> 'received') !~ '^[0-9]{1,13}$'
     OR coalesce(p ->> 'settled_on', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     OR length(v_ref) NOT BETWEEN 3 AND 80 OR coalesce(p ->> 'branch_id', '') !~ '^[0-9a-fA-F-]{36}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: settlement' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_branch := (p ->> 'branch_id')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END;
  -- a branch of another tenant is the same not-found as a missing one (TEN-1)
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  v_gross := (p ->> 'gross')::bigint;
  v_received := (p ->> 'received')::bigint;
  BEGIN
    v_date := (p ->> 'settled_on')::date;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END;
  -- replay: the same key with the same content returns its row; another content is a conflict
  SELECT x.id, (x.branch_id, x.method, x.settled_on, x.gross, x.received, x.reference) IS NOT DISTINCT FROM (v_branch, v_method, v_date, v_gross, v_received, v_ref)
    INTO v_id, v_same FROM public.gateway_settlements x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    IF NOT v_same THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a settlement with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN v_id;
  END IF;
  IF v_gross < 1 OR v_gross > 1000000000000 OR v_received < 1 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: amount' USING ERRCODE = '22023';
  END IF;
  IF v_received > v_gross THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: received_above_gross' USING ERRCODE = '22023';
  END IF;
  IF v_date > public.safety_today(a.tenant_id, v_branch) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('gateway_settlements:' || a.tenant_id::text, 0));
  IF EXISTS (SELECT 1 FROM public.gateway_settlements_now x WHERE x.tenant_id = a.tenant_id AND upper(btrim(x.reference)) = upper(v_ref)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: duplicate_reference' USING ERRCODE = '22023';
  END IF;
  -- the open clearing of (branch, method) as of the settlement day: the sub-ledger's own gateway_clearing terms
  v_open := coalesce((SELECT sum(y.amount) FROM public.payments_now y WHERE y.tenant_id = a.tenant_id AND y.branch_id = v_branch AND y.method = v_method
                        AND NOT y.is_simulated AND public.tax_local_date(a.tenant_id, y.received_at, y.branch_id) <= v_date), 0)
          - coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.branch_id = v_branch AND d.state = 'refunded'
                        AND d.refund_method = v_method AND public.tax_local_date(a.tenant_id, d.decided_at, d.branch_id) <= v_date), 0)
          + CASE WHEN v_method IN ('paylater','voucher') THEN coalesce((SELECT sum(z.amount) FROM (SELECT r.branch_id, r.paid_at, b.amount FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id WHERE r.tenant_id = a.tenant_id AND r.state = 'paid' AND r.paid_method = v_method) z WHERE z.branch_id = v_branch AND public.tax_local_date(a.tenant_id, z.paid_at, z.branch_id) <= v_date), 0) ELSE 0 END -- q-market-4: the entry is negative
          - coalesce((SELECT sum(x.gross) FROM public.gateway_settlements_now x WHERE x.tenant_id = a.tenant_id AND x.branch_id = v_branch AND x.method = v_method), 0);
  -- and what is open now: money that went back after that day is not paid out any more
  v_open := least(v_open, coalesce((SELECT sum(y.amount) FROM public.payments_now y WHERE y.tenant_id = a.tenant_id AND y.branch_id = v_branch AND y.method = v_method
                        AND NOT y.is_simulated), 0)
          - coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.branch_id = v_branch AND d.state = 'refunded'
                        AND d.refund_method = v_method), 0)
          + CASE WHEN v_method IN ('paylater','voucher') THEN coalesce((SELECT sum(z.amount) FROM (SELECT r.branch_id, r.paid_at, b.amount FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id WHERE r.tenant_id = a.tenant_id AND r.state = 'paid' AND r.paid_method = v_method) z WHERE z.branch_id = v_branch), 0) ELSE 0 END
          - coalesce((SELECT sum(x.gross) FROM public.gateway_settlements_now x WHERE x.tenant_id = a.tenant_id AND x.branch_id = v_branch AND x.method = v_method), 0));
  IF v_gross > v_open THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: above_open_clearing' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.gateway_settlements (tenant_id, branch_id, method, settled_on, gross, received, reference, command_key, recorded_by, recorded_as, reference_no)
  VALUES (a.tenant_id, v_branch, v_method, v_date, v_gross, v_received, v_ref, p_key, a.staff_id, a.role,
          (SELECT count(*) + 1 FROM public.gateway_settlements x WHERE x.tenant_id = a.tenant_id AND upper(btrim(x.reference)) = upper(v_ref))) RETURNING id INTO v_id;
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v_branch, 'GatewaySettlementReceived', 'gateway_settlement', v_id, jsonb_build_object('settlement_id', v_id));
  PERFORM public.audit_append('money_correction', 'gateway_settlement', v_id, 'success', 'gateway_settlement_recorded');
  RETURN v_id;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_version_insert(p_tenant uuid, p_promo uuid, p_key text, p jsonb, p_staff uuid, p_role text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid;
  v_items uuid[];
  v_branches uuid[];
  v_with uuid[];
  v_days smallint[];
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'valid_from' - 'valid_to' - 'discount_kind' - 'discount_value' - 'max_discount' - 'item_ids' - 'branch_ids' - 'per_patient_limit' - 'min_spend' - 'pay_method' - 'pay_bank' - 'birthday_month' - 'on_days' - 'from_time' - 'to_time' - 'first_time' - 'with_item_ids' - 'min_items' <> '{}'::jsonb
     OR coalesce(p ->> 'valid_from', '') !~ '^\d{4}-\d{2}-\d{2}$' OR coalesce(p ->> 'valid_to', '') !~ '^\d{4}-\d{2}-\d{2}$'
     OR coalesce(p ->> 'discount_kind', '') NOT IN ('percent','rupiah','price')
     OR jsonb_typeof(p -> 'discount_value') IS DISTINCT FROM 'number' OR (p ->> 'discount_value') !~ '^\d{1,13}$'
     OR p ? 'max_discount' AND jsonb_typeof(p -> 'max_discount') <> 'null' AND (jsonb_typeof(p -> 'max_discount') <> 'number' OR (p ->> 'max_discount') !~ '^\d{1,13}$')
     OR p ? 'per_patient_limit' AND jsonb_typeof(p -> 'per_patient_limit') <> 'null' AND (jsonb_typeof(p -> 'per_patient_limit') <> 'number' OR (p ->> 'per_patient_limit') !~ '^\d{1,4}$')
     OR p ? 'min_spend' AND jsonb_typeof(p -> 'min_spend') <> 'null' AND (jsonb_typeof(p -> 'min_spend') <> 'number' OR (p ->> 'min_spend') !~ '^\d{1,13}$')
     OR p ? 'pay_method' AND jsonb_typeof(p -> 'pay_method') NOT IN ('null','string') OR p ? 'pay_bank' AND jsonb_typeof(p -> 'pay_bank') NOT IN ('null','string')
     OR p ? 'birthday_month' AND jsonb_typeof(p -> 'birthday_month') <> 'boolean'
     OR p ? 'on_days' AND (jsonb_typeof(p -> 'on_days') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'on_days') > 7 OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> 'on_days') x WHERE x !~ '^[1-7]$'))
     OR coalesce(p ->> 'from_time', '09:00') !~ '^([01]\d|2[0-3]):[0-5]\d$' OR coalesce(p ->> 'to_time', '09:00') !~ '^([01]\d|2[0-3]):[0-5]\d$'
     OR p ? 'first_time' AND jsonb_typeof(p -> 'first_time') <> 'boolean'
     OR p ? 'min_items' AND jsonb_typeof(p -> 'min_items') <> 'null' AND (jsonb_typeof(p -> 'min_items') <> 'number' OR (p ->> 'min_items') !~ '^\d{1,2}$')
     OR p ? 'with_item_ids' AND (jsonb_typeof(p -> 'with_item_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'with_item_ids') > 200
                              OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> 'with_item_ids') x WHERE x !~ '^[0-9a-fA-F-]{36}$'))
     OR jsonb_typeof(p -> 'item_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'item_ids') NOT BETWEEN 1 AND 200
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> 'item_ids') x WHERE x !~ '^[0-9a-fA-F-]{36}$')
     OR p ? 'branch_ids' AND (jsonb_typeof(p -> 'branch_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'branch_ids') > 50
                              OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> 'branch_ids') x WHERE x !~ '^[0-9a-fA-F-]{36}$')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_terms' USING ERRCODE = '22023';
  END IF;
  IF p ->> 'pay_method' = 'voucher' THEN -- MF-6: only platform_offer_create makes these
    RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_terms' USING ERRCODE = '22023';
  END IF;
  v_items := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(p -> 'item_ids') x);
  v_branches := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(p -> 'branch_ids', '[]'::jsonb)) x);
  v_with := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(p -> 'with_item_ids', '[]'::jsonb)) x);
  v_days := ARRAY(SELECT DISTINCT x::smallint FROM jsonb_array_elements_text(coalesce(p -> 'on_days', '[]'::jsonb)) x ORDER BY 1);
  IF cardinality(v_days) = 7 THEN
    v_days := '{}'; -- every day is no condition
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_items || v_with) x WHERE NOT EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = p_tenant AND ci.id = x AND ci.kind <> 'material'))
     OR EXISTS (SELECT 1 FROM unnest(v_branches) x WHERE NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = x)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: promo item or branch' USING ERRCODE = 'P0002';
  END IF;
  -- a package is always its own bill, so a term about the rest of the bill could never be met
  IF (cardinality(v_with) > 0 OR p ->> 'min_items' IS NOT NULL) AND EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = p_tenant AND ci.id = ANY (v_items || v_with) AND ci.kind = 'package') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_package_alone' USING ERRCODE = '22023';
  END IF;
  -- Peraturan BPOM 7/2026 Pasal 35 to 37: no promotion of a medicine. Versions from before this rule keep their items.
  IF EXISTS (SELECT 1 FROM unnest(v_items || v_with) x WHERE public.item_is_medicine(p_tenant, x)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_medicine' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.promo_code_versions (tenant_id, promo_id, version, valid_from, valid_to, discount_kind, discount_value, max_discount, item_ids, branch_ids,
                                            per_patient_limit, min_spend, pay_method, pay_bank, birthday_month, on_days, from_time, to_time, first_time, with_item_ids, min_items, command_key, created_by, created_as)
    VALUES (p_tenant, p_promo, 1 + coalesce((SELECT max(x.version) FROM public.promo_code_versions x WHERE x.tenant_id = p_tenant AND x.promo_id = p_promo), 0),
            (p ->> 'valid_from')::date, (p ->> 'valid_to')::date, p ->> 'discount_kind', (p ->> 'discount_value')::bigint,
            NULLIF(p ->> 'max_discount', '')::bigint, v_items, v_branches, NULLIF(p ->> 'per_patient_limit', '')::smallint,
            (p ->> 'min_spend')::bigint, p ->> 'pay_method', btrim(p ->> 'pay_bank'), coalesce((p ->> 'birthday_month')::boolean, false),
            v_days, (p ->> 'from_time')::time, (p ->> 'to_time')::time, coalesce((p ->> 'first_time')::boolean, false), v_with, (p ->> 'min_items')::smallint, p_key, p_staff, p_role)
    RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation OR datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_terms' USING ERRCODE = '22023';
  END;
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_codes_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'promo codes are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.patient_id IS NULL AND NEW.code LIKE 'VCR-%' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_code_reserved' USING ERRCODE = '22023'; -- q-market-5: these are the vouchers of one patient
    END IF;
    IF NEW.used <> 0 OR NOT NEW.active THEN
      RAISE EXCEPTION 'a promo code opens active and unused' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.member AND (NEW.quota <> OLD.quota OR NOT NEW.active) THEN
    RAISE EXCEPTION 'the code of a member level runs as long as its members' USING ERRCODE = '42501'; -- MF-5
  END IF;
  IF NEW.member IS DISTINCT FROM OLD.member OR NEW.platform_id IS DISTINCT FROM OLD.platform_id OR (NEW.patient_id, NEW.voucher_reason, NEW.voucher_note, NEW.referral_id) IS DISTINCT FROM (OLD.patient_id, OLD.voucher_reason, OLD.voucher_note, OLD.referral_id)
     OR OLD.patient_id IS NOT NULL AND (NEW.quota <> 1 OR NEW.active AND NOT OLD.active)
     OR (NEW.id, NEW.tenant_id, NEW.code, NEW.command_key, NEW.created_by, NEW.created_as, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.code, OLD.command_key, OLD.created_by, OLD.created_as, OLD.created_at)
     OR abs(NEW.used - OLD.used) > 1 THEN
    RAISE EXCEPTION 'a promo code keeps its identity; its use moves one at a time' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_code_version(p_key text, p_promo uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.promo_actor();
  v_id uuid;
BEGIN
  SELECT x.id INTO v_id FROM public.promo_code_versions x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: promo' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.promo_codes x WHERE x.tenant_id = a.tenant_id AND x.id = p_promo AND x.patient_id IS NULL AND NOT x.member AND x.platform_id IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: promo' USING ERRCODE = 'P0002';
  END IF;
  v_id := public.promo_version_insert(a.tenant_id, p_promo, p_key, p, a.staff_id, a.role);
  PERFORM public.audit_append('settings_change', 'promo_code', p_promo, 'success', 'promo_code_versioned');
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_code_set(p_promo uuid, p_active boolean, p_quota integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.promo_actor();
  c public.promo_codes;
BEGIN
  SELECT * INTO c FROM public.promo_codes x WHERE x.tenant_id = a.tenant_id AND x.id = p_promo AND x.patient_id IS NULL AND NOT x.member AND x.platform_id IS NULL FOR UPDATE;
  IF c.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: promo' USING ERRCODE = 'P0002';
  END IF;
  IF p_quota IS NOT NULL AND (p_quota NOT BETWEEN 1 AND 1000000) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: quota' USING ERRCODE = '22023';
  END IF;
  IF p_quota IS NOT NULL AND p_quota < c.used THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: quota_below_used' USING ERRCODE = '22023';
  END IF;
  IF (coalesce(p_active, c.active), coalesce(p_quota, c.quota)) = (c.active, c.quota) THEN
    RETURN;
  END IF;
  UPDATE public.promo_codes SET active = coalesce(p_active, active), quota = coalesce(p_quota, quota) WHERE tenant_id = c.tenant_id AND id = c.id;
  PERFORM public.audit_append('settings_change', 'promo_code', c.id, 'success', 'promo_code_changed');
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_codes_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','marketing','finance','auditor','manager','fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read promo codes' USING ERRCODE = '42501';
  END IF;
  IF NOT (public.tenant_capability('configuration') OR public.tenant_capability('cashier')) THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: promo codes are not available now' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'quota', c.quota, 'used', c.used, 'active', c.active,
      'versions', (SELECT jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'valid_from', v.valid_from, 'valid_to', v.valid_to,
                          'discount_kind', v.discount_kind, 'discount_value', v.discount_value, 'max_discount', v.max_discount,
                          'item_ids', v.item_ids, 'branch_ids', v.branch_ids, 'per_patient_limit', v.per_patient_limit,
                          'min_spend', v.min_spend, 'pay_method', v.pay_method, 'pay_bank', v.pay_bank, 'birthday_month', v.birthday_month,
                          'on_days', v.on_days, 'from_time', to_char(v.from_time, 'HH24:MI'), 'to_time', to_char(v.to_time, 'HH24:MI'), 'first_time', v.first_time, 'min_items', v.min_items, 'with_item_ids', v.with_item_ids,
                          'with_items', (SELECT jsonb_agg(cv.name ORDER BY cv.name) FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.item_id = ANY (v.with_item_ids) AND cv.state = 'active'),
                          'reserved', (SELECT count(*) FROM public.promo_usages u WHERE u.tenant_id = v.tenant_id AND u.version_id = v.id AND u.state = 'reserved'),
                          'consumed', (SELECT count(*) FROM public.promo_usages u WHERE u.tenant_id = v.tenant_id AND u.version_id = v.id AND u.state = 'consumed'),
                          'released', (SELECT count(*) FROM public.promo_usages u WHERE u.tenant_id = v.tenant_id AND u.version_id = v.id AND u.state = 'released'),
                          'discount_given', (SELECT coalesce(sum(u.discount), 0) FROM public.promo_usages u WHERE u.tenant_id = v.tenant_id AND u.version_id = v.id AND u.state = 'consumed'))
                          ORDER BY v.version DESC)
                     FROM public.promo_code_versions v WHERE v.tenant_id = c.tenant_id AND v.promo_id = c.id))
      ORDER BY c.code) FROM public.promo_codes c WHERE c.tenant_id = a.tenant_id AND c.patient_id IS NULL AND NOT c.member AND c.platform_id IS NULL), '[]'::jsonb);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_resolve(p_tenant uuid, p_code text, p_item uuid, p_branch uuid, p_patient uuid, p_at timestamptz) RETURNS public.promo_code_versions
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.promo_codes;
  v public.promo_code_versions;
  v_day date := public.promo_branch_date(p_tenant, p_branch, p_at);
BEGIN
  SELECT * INTO c FROM public.promo_codes x WHERE x.tenant_id = p_tenant AND x.code = upper(btrim(coalesce(p_code, '')));
  IF c.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: promo' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v FROM public.promo_code_versions x WHERE x.tenant_id = c.tenant_id AND x.promo_id = c.id ORDER BY x.version DESC LIMIT 1;
  IF NOT c.active OR c.platform_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.voucher_platforms x WHERE x.tenant_id = c.tenant_id AND x.id = c.platform_id AND x.active) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_inactive' USING ERRCODE = '55000';
  END IF;
  IF v_day NOT BETWEEN v.valid_from AND v.valid_to THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_outside_period' USING ERRCODE = '55000';
  END IF;
  IF NOT public.promo_runs_now(v, p_branch, p_at) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_hours' USING ERRCODE = '55000';
  END IF;
  IF cardinality(v.branch_ids) > 0 AND NOT p_branch = ANY (v.branch_ids) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_branch' USING ERRCODE = '55000';
  END IF;
  IF c.patient_id IS NOT NULL THEN -- q-market-5
    IF p_patient IS NULL OR NOT public.voucher_for_patient(p_tenant, c.patient_id, p_patient) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: voucher_patient' USING ERRCODE = '55000';
    END IF;
    IF public.item_is_medicine(p_tenant, p_item) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: voucher_medicine' USING ERRCODE = '55000';
    END IF;
  ELSIF c.member THEN -- MF-5: only for who is a member of this level on that day; no item named means every treatment
    IF p_patient IS NULL OR NOT EXISTS (SELECT 1 FROM public.member_now(p_tenant, p_patient, v_day) m JOIN public.member_levels l ON l.tenant_id = m.tenant_id AND l.id = m.level_id WHERE l.promo_id = c.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_member' USING ERRCODE = '55000';
    END IF;
    IF NOT (p_item = ANY (v.item_ids) OR cardinality(v.item_ids) = 0 AND EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = p_tenant AND ci.id = p_item AND ci.kind = 'service')) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_item' USING ERRCODE = '55000';
    END IF;
  ELSIF NOT p_item = ANY (v.item_ids) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_item' USING ERRCODE = '55000';
  END IF;
  IF v.per_patient_limit IS NOT NULL AND p_patient IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_patient_limit' USING ERRCODE = '55000';
  END IF;
  IF v.first_time AND p_patient IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_first_unknown' USING ERRCODE = '55000';
  ELSIF v.first_time AND public.promo_had_before(p_tenant, p_patient, p_item) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_first' USING ERRCODE = '55000';
  END IF;
  RETURN v;
END
$$;--> statement-breakpoint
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
      'with_item_ids', v.with_item_ids, 'with_items', (SELECT jsonb_agg(cv.name ORDER BY cv.name) FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.item_id = ANY (v.with_item_ids) AND cv.state = 'active'),
      'item_ids', CASE WHEN c.member AND cardinality(v.item_ids) = 0 THEN (SELECT coalesce(jsonb_agg(ci.id), '[]'::jsonb) FROM public.catalog_items ci WHERE ci.tenant_id = c.tenant_id AND ci.kind = 'service')
                       WHEN c.patient_id IS NULL THEN to_jsonb(v.item_ids)
                       ELSE (SELECT coalesce(jsonb_agg(ci.id), '[]'::jsonb) FROM public.catalog_items ci WHERE ci.tenant_id = c.tenant_id AND ci.kind <> 'material' AND NOT public.item_is_medicine(ci.tenant_id, ci.id)) END,
      'items', (SELECT jsonb_agg(cv.name ORDER BY cv.name) FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.item_id = ANY (v.item_ids) AND cv.state = 'active'),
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
     AND (cardinality(v.branch_ids) = 0 OR p_branch = ANY (v.branch_ids))), '[]'::jsonb);
END
$$;
