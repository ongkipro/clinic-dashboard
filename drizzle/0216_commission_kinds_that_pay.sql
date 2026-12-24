-- 0216_commission_kinds_that_pay (b-cash-1, P01; RULES-BUILD no. 49 COMMISSION-FIXED-OR-PERCENT and no. 62 COMMISSION-FREE-REDO).
-- (1) A rule may only hold a value that is paid today. The accrual pays the sales types (closing BC, guiding BC, new patient) a
--     percentage and the performer (treatment, consultation) an amount; the other pairs were saved, shown as in force and paid Rp0.
--     commission_kind_pays says which pairs pay, once; the rule commands and the activation of an older draft refuse the others with
--     kind_not_paid; the simulator answers Rp0 and pays = false for an older rule of such a pair. Stored rules are not touched.
--     When the missing accruals are built (P10), commission_kind_pays is the one function to replace.
-- (2) A line of Rp0 (a free repeat, a 100 % promo) is not a fully paid line: it pays the performer no fixed amount. It holds for lines
--     issued from the moment this migration ran (commission_zero_line_from); an earlier line keeps the result it had, also when it is
--     read again by a reversal. A package treatment is accrued at redemption and is not judged here.
-- Expand only: no table, column or row changes; signatures, owner, grants and search_path as before.
CREATE FUNCTION public.commission_kind_pays(p_type text, p_kind text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(CASE WHEN p_type = 'performer' THEN p_kind = 'fixed' WHEN p_type IN ('closing_bc','guiding_bc','new_patient') THEN p_kind = 'percent' END, false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_kind_pays(text, text) FROM PUBLIC;--> statement-breakpoint
-- The start of rule (2), written once with the instant the migration ran.
DO $do$
BEGIN
  EXECUTE format($f$CREATE FUNCTION public.commission_zero_line_from() RETURNS timestamptz
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT to_timestamp(%s) $$$f$, extract(epoch FROM clock_timestamp()));
END
$do$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_zero_line_from() FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_line_fully_paid(p_tenant uuid, p_line uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT public.kasir_line_paid(l.tenant_id, l.id)
                        + coalesce((SELECT sum(public.commission_collected_share(rl.tenant_id, rl.receivable_id, rl.invoice_line_id))
                                     FROM public.receivable_lines rl WHERE rl.tenant_id = l.tenant_id AND rl.invoice_line_id = l.id), 0) >= l.line_total
                   AND l.cancelled_amount = 0 AND l.moved_to_balance = 0
                   AND (l.line_total > 0 OR EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                                       AND i.issued_at < public.commission_zero_line_from()))
                   AND NOT EXISTS (SELECT 1 FROM public.receivable_lines rl JOIN public.write_offs w ON w.tenant_id = rl.tenant_id AND w.receivable_id = rl.receivable_id
                                    WHERE rl.tenant_id = l.tenant_id AND rl.invoice_line_id = l.id)
              FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.id = p_line), false)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_rule_create(p_key text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_rule_actor(ARRAY['owner','finance']);
  v_rule uuid;
  v_version uuid;
BEGIN
  SELECT r.id INTO v_rule FROM public.commission_rules r WHERE r.tenant_id = a.tenant_id AND r.command_key = p_key;
  IF v_rule IS NOT NULL THEN
    SELECT v.id INTO v_version FROM public.commission_rule_versions v WHERE v.tenant_id = a.tenant_id AND v.rule_id = v_rule AND v.version = 1;
    RETURN jsonb_build_object('rule_id', v_rule, 'version_id', v_version);
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'contribution_type' - 'role' - 'staff_id' - 'catalog_item_id' - 'category' - 'priority' - 'name' - 'kind' - 'basis_points'
          - 'fixed_amount' - 'effective_from' <> '{}'::jsonb
     OR coalesce(p ->> 'contribution_type', '') NOT IN ('closing_bc','guiding_bc','new_patient','performer')
     OR coalesce(p ->> 'kind', '') NOT IN ('percent','fixed') OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$'
     OR p ? 'role' AND (p ->> 'role') = 'owner' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: rule' USING ERRCODE = '22023';
  END IF;
  IF NOT public.commission_kind_pays(p ->> 'contribution_type', p ->> 'kind') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind_not_paid' USING ERRCODE = '22023';
  END IF;
  IF p ? 'staff_id' AND NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = (p ->> 'staff_id')::uuid) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  IF p ? 'catalog_item_id' AND NOT EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = a.tenant_id AND ci.id = (p ->> 'catalog_item_id')::uuid) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: item not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.commission_rules (tenant_id, contribution_type, role, staff_id, catalog_item_id, category, priority, name, created_by, created_as, command_key)
  VALUES (a.tenant_id, p ->> 'contribution_type', p ->> 'role', (p ->> 'staff_id')::uuid, (p ->> 'catalog_item_id')::uuid, p ->> 'category',
          coalesce((p ->> 'priority')::smallint, 0), btrim(p ->> 'name'), a.staff_id, a.role, p_key)
  RETURNING id INTO v_rule;
  INSERT INTO public.commission_rule_versions (tenant_id, rule_id, version, kind, basis_points, fixed_amount, effective_from, prepared_by, prepared_as, command_key)
  VALUES (a.tenant_id, v_rule, 1, p ->> 'kind', (p ->> 'basis_points')::integer, (p ->> 'fixed_amount')::bigint,
          coalesce((p ->> 'effective_from')::timestamptz, clock_timestamp()), a.staff_id, a.role, 'v1:' || p_key)
  RETURNING id INTO v_version;
  PERFORM public.audit_append('settings_change', 'commission_rule', v_rule, 'success', 'commission_rule_prepared');
  RETURN jsonb_build_object('rule_id', v_rule, 'version_id', v_version);
EXCEPTION WHEN invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format OR check_violation THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: rule' USING ERRCODE = '22023';
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_rule_version(p_key text, p_rule uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_rule_actor(ARRAY['owner','finance']);
  v_id uuid;
BEGIN
  SELECT v.id INTO v_id FROM public.commission_rule_versions v WHERE v.tenant_id = a.tenant_id AND v.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.commission_rules r WHERE r.tenant_id = a.tenant_id AND r.id = p_rule) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: rule not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'kind' - 'basis_points' - 'fixed_amount' - 'effective_from' <> '{}'::jsonb
     OR coalesce(p ->> 'kind', '') NOT IN ('percent','fixed') OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: rule' USING ERRCODE = '22023';
  END IF;
  IF NOT public.commission_kind_pays((SELECT r.contribution_type FROM public.commission_rules r WHERE r.tenant_id = a.tenant_id AND r.id = p_rule), p ->> 'kind') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind_not_paid' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.commission_rule_versions (tenant_id, rule_id, version, kind, basis_points, fixed_amount, effective_from, prepared_by, prepared_as, command_key)
  SELECT a.tenant_id, p_rule, coalesce(max(v.version), 0) + 1, p ->> 'kind', (p ->> 'basis_points')::integer, (p ->> 'fixed_amount')::bigint,
         coalesce((p ->> 'effective_from')::timestamptz, clock_timestamp()), a.staff_id, a.role, p_key
    FROM public.commission_rule_versions v WHERE v.tenant_id = a.tenant_id AND v.rule_id = p_rule
  RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'commission_rule', p_rule, 'success', 'commission_rule_prepared');
  RETURN v_id;
EXCEPTION WHEN invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format OR check_violation THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: rule' USING ERRCODE = '22023';
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_rule_decide(p_version uuid, p_action text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_rule_actor(ARRAY['owner']);
  v public.commission_rule_versions;
BEGIN
  SELECT * INTO v FROM public.commission_rule_versions x WHERE x.tenant_id = a.tenant_id AND x.id = p_version FOR UPDATE;
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: rule version not found' USING ERRCODE = 'P0002';
  END IF;
  IF v.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_draft' USING ERRCODE = '55000';
  END IF;
  IF p_action = 'cancel' THEN
    UPDATE public.commission_rule_versions SET state = 'cancelled', ended_at = clock_timestamp() WHERE tenant_id = v.tenant_id AND id = v.id;
  ELSIF p_action = 'activate' THEN
    IF NOT public.commission_kind_pays((SELECT r.contribution_type FROM public.commission_rules r WHERE r.tenant_id = v.tenant_id AND r.id = v.rule_id), v.kind) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: kind_not_paid' USING ERRCODE = '22023';
    END IF;
    UPDATE public.commission_rule_versions SET state = 'superseded', ended_at = greatest(v.effective_from, effective_from)
     WHERE tenant_id = v.tenant_id AND rule_id = v.rule_id AND state = 'active';
    UPDATE public.commission_rule_versions SET state = 'active', activated_by = a.staff_id, activated_at = clock_timestamp()
     WHERE tenant_id = v.tenant_id AND id = v.id;
  ELSE
    RAISE EXCEPTION 'ERR_INVALID_INPUT: action' USING ERRCODE = '22023';
  END IF;
  PERFORM public.audit_append('settings_change', 'commission_rule', v.rule_id, 'success', 'commission_rule_' || p_action);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_rule_simulate(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_reader();
  v_item uuid;
  v_version uuid;
  v_price bigint;
  v_at timestamptz;
  v_base bigint;
  v_cat text;
  v_tax text;
  v_out jsonb := '[]'::jsonb;
  t record;
  v_rule uuid;
  rv public.commission_rule_versions;
BEGIN
  IF a.role NOT IN ('owner','finance','manager','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not simulate commission' USING ERRCODE = '42501';
  END IF;
  BEGIN
    v_item := (p ->> 'item_id')::uuid;
    v_price := (p ->> 'price')::bigint;
    v_at := coalesce((p ->> 'at')::timestamptz, clock_timestamp());
  EXCEPTION WHEN invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: simulation' USING ERRCODE = '22023';
  END;
  IF v_item IS NULL OR v_price IS NULL OR v_price NOT BETWEEN 1 AND 1000000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: simulation' USING ERRCODE = '22023';
  END IF;
  SELECT cv.id, cv.category, cv.tax_category INTO v_version, v_cat, v_tax FROM public.catalog_versions cv
   WHERE cv.tenant_id = a.tenant_id AND cv.item_id = v_item AND cv.state = 'active' ORDER BY cv.version DESC LIMIT 1;
  IF v_version IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: item not found' USING ERRCODE = 'P0002';
  END IF;
  v_base := (public.tax_vat_split(v_price, v_tax, coalesce(public.tax_pkp_at(a.tenant_id, v_at, NULL), false))).base;
  FOR t IN SELECT x.type, (p ->> x.k)::uuid AS staff FROM (VALUES ('closing_bc', 'closing_bc_staff_id'), ('guiding_bc', 'guiding_bc_staff_id'),
                                                              ('new_patient', 'registrar_staff_id'), ('performer', 'performer_staff_id')) x(type, k)
            WHERE p ? x.k LOOP
    CONTINUE WHEN NOT t.type = ANY (public.commission_item_scopes(a.tenant_id, v_version));
    v_rule := public.commission_rule_at(a.tenant_id, t.type, t.staff, public.commission_staff_role(a.tenant_id, t.staff, t.type), v_item, v_cat, false, v_at);
    SELECT * INTO rv FROM public.commission_rule_versions x WHERE x.tenant_id = a.tenant_id AND x.id = v_rule;
    v_out := v_out || jsonb_build_object('type', t.type, 'staff_id', t.staff, 'rule_version_id', v_rule,
      'kind', rv.kind, 'basis_points', rv.basis_points, 'fixed_amount', rv.fixed_amount,
      'pays', rv.id IS NOT NULL AND public.commission_kind_pays(t.type, rv.kind),
      'amount', CASE WHEN rv.id IS NULL OR NOT public.commission_kind_pays(t.type, rv.kind) THEN 0 WHEN rv.kind = 'fixed' THEN rv.fixed_amount ELSE (v_base * rv.basis_points + 5000) / 10000 END);
  END LOOP;
  RETURN jsonb_build_object('basis', v_base, 'contributions', v_out);
END
$$;
