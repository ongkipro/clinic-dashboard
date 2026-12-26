-- 0464_expense_waiting_rule_start: u-close-money (MW-4, MW-8). Expand-only; R3 money, REVIEW_REQUIRED.
-- expenses_unposted (new): what of the expenses on the Biaya page the ledger does not have yet, so the page can say why the two totals differ. Same reader
-- and filters as expenses_list; a cancelled expense whose reversal still waits counts back.
-- commission_rule_create (from 0347), commission_rule_version (from 0216): a start before today is refused; commission already counted keeps its rule.
CREATE FUNCTION public.expenses_unposted(p_branch uuid, p_from date, p_to date, p_category uuid DEFAULT NULL, p_funding text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.expense_reader(p_branch);
BEGIN
  RETURN (SELECT jsonb_build_object('count', count(DISTINCT e.id), 'amount', coalesce(sum(CASE d.type WHEN 'ExpenseRecorded' THEN e.amount ELSE -e.amount END), 0))
    FROM public.event_receipts r
    JOIN public.domain_events d ON d.tenant_id = r.tenant_id AND d.id = r.event_id AND d.type IN ('ExpenseRecorded','ExpenseReversed')
    JOIN public.expenses e ON e.tenant_id = d.tenant_id AND e.id = (d.payload ->> 'expense_id')::uuid
   WHERE r.tenant_id = a.tenant_id AND r.consumer = 'ledger.posting' AND r.done_at IS NULL AND e.business_date BETWEEN p_from AND p_to
     AND (a.branch_id IS NULL OR e.branch_id = a.branch_id) AND (p_category IS NULL OR e.category_id = p_category) AND (p_funding IS NULL OR e.funding = p_funding));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.expenses_unposted(uuid, date, date, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.expenses_unposted(uuid, date, date, uuid, text) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_rule_create(p_key text, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
     OR coalesce(p ->> 'contribution_type', '') NOT IN ('closing_bc','guiding_bc','new_patient','performer','assistant')
     OR coalesce(p ->> 'kind', '') NOT IN ('percent','fixed') OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$'
     OR p ? 'role' AND (p ->> 'role') = 'owner' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: rule' USING ERRCODE = '22023';
  END IF;
  IF (p ->> 'effective_from')::timestamptz < (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date::timestamp AT TIME ZONE 'Asia/Jakarta' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start_past' USING ERRCODE = '22023';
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
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_rule_version(p_key text, p_rule uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  IF (p ->> 'effective_from')::timestamptz < (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date::timestamp AT TIME ZONE 'Asia/Jakarta' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start_past' USING ERRCODE = '22023';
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
$function$;
