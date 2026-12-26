-- 0517_member_program: wmoney (MF-5)
-- MF-5, R3 money, REVIEW_REQUIRED. Expand-only. Program Member: a level names a deposit, a percent, a number of days and the treatments. Jadi Member takes the deposit through the
-- ordinary Isi Saldo and opens the period; the deposit stays ordinary Saldo, so the books do not change. The percent is a promo code of its own, only for who is a member that day,
-- so the rule "one discount per line", the snapshots and the reports of discounts hold as they are. Saldo paid out to the patient ends the membership.
-- Off until the owner makes a level. The terms of a level never change; other terms are a new level, and an ended level keeps the members it has.
ALTER TABLE public.promo_codes ADD COLUMN member boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE public.promo_codes ADD CONSTRAINT promo_codes_member_check CHECK (NOT member OR patient_id IS NULL AND created_as = 'owner');--> statement-breakpoint
ALTER TABLE public.promo_code_versions DROP CONSTRAINT promo_code_versions_check;--> statement-breakpoint
ALTER TABLE public.promo_code_versions ADD CONSTRAINT promo_code_versions_check CHECK (version BETWEEN 1 AND 1000 AND valid_from <= valid_to AND discount_kind IN ('percent','rupiah','price')
  AND (discount_kind = 'percent' AND discount_value BETWEEN 1 AND 100 OR discount_kind IN ('rupiah','price') AND discount_value BETWEEN 1 AND 1000000000000)
  AND (discount_kind <> 'price' OR max_discount IS NULL)
  AND (max_discount IS NULL OR max_discount BETWEEN 1 AND 1000000000000) AND cardinality(item_ids) <= 200 AND cardinality(branch_ids) <= 50
  AND (per_patient_limit IS NULL OR per_patient_limit BETWEEN 1 AND 1000) AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$'
  AND (cap_pct IS NULL OR cap_pct BETWEEN 1 AND 100)
  AND (cardinality(item_ids) >= 1 AND created_as IN ('owner','admin_pusat','marketing') OR cardinality(item_ids) = 0 AND discount_kind = 'rupiah' AND version = 1 AND created_as IN ('owner','manager')
       OR cardinality(item_ids) = 0 AND discount_kind = 'percent' AND version = 1 AND created_as = 'owner'));--> statement-breakpoint
CREATE TABLE public.member_levels (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  promo_id uuid NOT NULL,
  name text NOT NULL,
  deposit bigint NOT NULL,
  days integer NOT NULL,
  active boolean DEFAULT true NOT NULL,
  ended_by uuid,
  ended_at timestamptz,
  command_key text NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT member_levels_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT member_levels_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT member_levels_promo_key UNIQUE (tenant_id, promo_id),
  CONSTRAINT member_levels_check CHECK (length(btrim(name)) BETWEEN 2 AND 40 AND deposit BETWEEN 1 AND 1000000000000 AND days BETWEEN 1 AND 1095
    AND active = (ended_at IS NULL) AND active = (ended_by IS NULL) AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$')
);--> statement-breakpoint
ALTER TABLE public.member_levels ADD CONSTRAINT member_levels_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.member_levels ADD CONSTRAINT member_levels_promo_fk FOREIGN KEY (tenant_id, promo_id) REFERENCES public.promo_codes(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.member_levels ADD CONSTRAINT member_levels_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.member_levels ADD CONSTRAINT member_levels_ended_by_fk FOREIGN KEY (tenant_id, ended_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE UNIQUE INDEX member_levels_name_key ON public.member_levels USING btree (tenant_id, lower(btrim(name))) WHERE active;--> statement-breakpoint
CREATE TABLE public.patient_members (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  level_id uuid NOT NULL,
  top_up_id uuid NOT NULL,
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  ended_at timestamptz,
  ended_cause text,
  joined_by uuid NOT NULL,
  joined_as text NOT NULL,
  joined_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT patient_members_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT patient_members_top_up_key UNIQUE (tenant_id, top_up_id),
  CONSTRAINT patient_members_check CHECK (starts_on <= ends_on AND (ended_at IS NULL) = (ended_cause IS NULL) AND (ended_cause IS NULL OR ended_cause IN ('cash_out','replaced')))
);--> statement-breakpoint
ALTER TABLE public.patient_members ADD CONSTRAINT patient_members_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.patient_members ADD CONSTRAINT patient_members_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.patient_members ADD CONSTRAINT patient_members_patient_fk FOREIGN KEY (tenant_id, patient_id) REFERENCES public.patients(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.patient_members ADD CONSTRAINT patient_members_level_fk FOREIGN KEY (tenant_id, level_id) REFERENCES public.member_levels(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.patient_members ADD CONSTRAINT patient_members_top_up_fk FOREIGN KEY (tenant_id, top_up_id) REFERENCES public.balance_top_ups(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.patient_members ADD CONSTRAINT patient_members_joined_by_fk FOREIGN KEY (tenant_id, joined_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX patient_members_patient_idx ON public.patient_members USING btree (tenant_id, patient_id, ends_on);--> statement-breakpoint
CREATE INDEX patient_members_level_idx ON public.patient_members USING btree (tenant_id, level_id, ends_on);--> statement-breakpoint
ALTER TABLE public.member_levels ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY member_levels_read ON public.member_levels FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.stock_member_now(tenant_id) AND public.app_role_in(ARRAY['owner','admin_pusat','marketing','finance','auditor','manager','fo_cashier']));--> statement-breakpoint
GRANT SELECT ON public.member_levels TO clinic_app;--> statement-breakpoint
CREATE POLICY member_levels_operator_read ON public.member_levels FOR SELECT TO clinic_operator USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.member_levels', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.member_levels TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics)
SELECT 'public.member_levels', s.policy_kind, s.owning_module, s.reader_roles, 'member_level_create, member_level_end', 'Clinic-wide: a level holds at every branch. Names no patient'
  FROM public.scope_map s WHERE s.table_name = 'public.promo_codes';--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.member_levels', 'never');--> statement-breakpoint
CREATE TRIGGER member_levels_no_truncate BEFORE TRUNCATE ON public.member_levels FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.member_levels ENABLE ALWAYS TRIGGER member_levels_no_truncate;--> statement-breakpoint
ALTER TABLE public.patient_members ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY patient_members_read ON public.patient_members FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.stock_member_now(tenant_id) AND public.app_role_in(ARRAY['owner','manager','finance','fo_cashier','auditor']));--> statement-breakpoint
GRANT SELECT ON public.patient_members TO clinic_app;--> statement-breakpoint
CREATE POLICY patient_members_operator_read ON public.patient_members FOR SELECT TO clinic_operator USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.patient_members', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.patient_members TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics)
SELECT 'public.patient_members', s.policy_kind, s.owning_module, s.reader_roles, 'member_join, member_cash_out', 'The branch that took the deposit; the membership itself holds at every branch'
  FROM public.scope_map s WHERE s.table_name = 'public.balance_top_ups';--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.patient_members', 'never');--> statement-breakpoint
CREATE TRIGGER patient_members_no_truncate BEFORE TRUNCATE ON public.patient_members FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.patient_members ENABLE ALWAYS TRIGGER patient_members_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.member_rows_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL
     AND to_jsonb(NEW) - 'ended_at' - 'ended_by' - 'ended_cause' - 'active' = to_jsonb(OLD) - 'ended_at' - 'ended_by' - 'ended_cause' - 'active' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a level and a membership keep their terms; they only end' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
CREATE TRIGGER member_levels_guard BEFORE UPDATE OR DELETE ON public.member_levels FOR EACH ROW EXECUTE FUNCTION public.member_rows_guard();--> statement-breakpoint
ALTER TABLE public.member_levels ENABLE ALWAYS TRIGGER member_levels_guard;--> statement-breakpoint
CREATE TRIGGER patient_members_guard BEFORE UPDATE OR DELETE ON public.patient_members FOR EACH ROW EXECUTE FUNCTION public.member_rows_guard();--> statement-breakpoint
ALTER TABLE public.patient_members ENABLE ALWAYS TRIGGER patient_members_guard;--> statement-breakpoint
CREATE FUNCTION public.member_now(p_tenant uuid, p_patient uuid, p_day date) RETURNS SETOF public.patient_members
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- the membership that runs on this day, at most one: another level ends the one before it, the same level continues after it
  SELECT m.* FROM public.patient_members m WHERE m.tenant_id = p_tenant AND m.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
     AND m.ended_at IS NULL AND p_day BETWEEN m.starts_on AND m.ends_on ORDER BY m.ends_on DESC, m.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.member_now(uuid, uuid, date) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.member_level_json(p_level public.member_levels) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', p_level.id, 'name', p_level.name, 'deposit', p_level.deposit, 'days', p_level.days, 'percent', v.discount_value, 'active', p_level.active,
    'items', (SELECT coalesce(jsonb_agg(cv.name ORDER BY cv.name), '[]'::jsonb) FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.item_id = ANY (v.item_ids) AND cv.state = 'active'))
    FROM public.promo_code_versions v WHERE v.tenant_id = p_level.tenant_id AND v.promo_id = p_level.promo_id AND v.version = 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.member_level_json(public.member_levels) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.member_level_create(p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_id uuid;
  v_promo uuid;
  v_name text := regexp_replace(btrim(coalesce(p ->> 'name', '')), '\s+', ' ', 'g');
  v_code text;
  v_items uuid[];
  n integer := 1;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner makes a member level' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('configuration') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: configuration is not available now' USING ERRCODE = '42501';
  END IF;
  SELECT x.id INTO v_id FROM public.member_levels x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'name' - 'deposit' - 'percent' - 'days' - 'item_ids' <> '{}'::jsonb OR length(v_name) NOT BETWEEN 2 AND 40 OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,120}$'
     OR jsonb_typeof(p -> 'deposit') IS DISTINCT FROM 'number' OR (p ->> 'deposit') !~ '^[1-9]\d{0,11}$' OR jsonb_typeof(p -> 'percent') IS DISTINCT FROM 'number' OR (p ->> 'percent') !~ '^[1-9]\d?$'
     OR jsonb_typeof(p -> 'days') IS DISTINCT FROM 'number' OR (p ->> 'days') !~ '^[1-9]\d{0,3}$' OR (p ->> 'days')::integer > 1095
     OR jsonb_typeof(coalesce(p -> 'item_ids', '[]'::jsonb)) <> 'array' OR jsonb_array_length(coalesce(p -> 'item_ids', '[]'::jsonb)) > 200
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(p -> 'item_ids', '[]'::jsonb)) x WHERE x !~ '^[0-9a-fA-F-]{36}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: member_level' USING ERRCODE = '22023';
  END IF;
  v_items := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(p -> 'item_ids', '[]'::jsonb)) x);
  IF EXISTS (SELECT 1 FROM unnest(v_items) x WHERE NOT EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = a.tenant_id AND ci.id = x AND ci.kind = 'service')) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: treatment not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.member_levels x WHERE x.tenant_id = a.tenant_id AND x.active AND lower(btrim(x.name)) = lower(v_name)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: member_level_name' USING ERRCODE = '55000';
  END IF;
  -- the word on the bill line and in the discount reports: MEMBER-GOLD, and MEMBER-GOLD-2 for the next Gold
  v_code := 'MEMBER-' || coalesce(NULLIF(left(btrim(regexp_replace(upper(v_name), '[^A-Z0-9]+', '-', 'g'), '-'), 20), ''), 'LEVEL');
  WHILE EXISTS (SELECT 1 FROM public.promo_codes c WHERE c.tenant_id = a.tenant_id AND c.code = v_code || CASE WHEN n > 1 THEN '-' || n ELSE '' END) LOOP
    n := n + 1;
  END LOOP;
  INSERT INTO public.promo_codes (tenant_id, code, quota, member, command_key, created_by, created_as)
  VALUES (a.tenant_id, v_code || CASE WHEN n > 1 THEN '-' || n ELSE '' END, 1000000, true, p_key || ':member', a.staff_id, a.role) RETURNING id INTO v_promo;
  INSERT INTO public.promo_code_versions (tenant_id, promo_id, version, valid_from, valid_to, discount_kind, discount_value, item_ids, branch_ids, command_key, created_by, created_as)
  VALUES (a.tenant_id, v_promo, 1, (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date - 1, '2099-12-31', 'percent', (p ->> 'percent')::bigint, v_items, '{}', p_key || ':m1', a.staff_id, a.role);
  INSERT INTO public.member_levels (tenant_id, promo_id, name, deposit, days, command_key, created_by) VALUES (a.tenant_id, v_promo, v_name, (p ->> 'deposit')::bigint, (p ->> 'days')::integer, p_key, a.staff_id) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'promo_code', v_promo, 'success', 'member_level_created');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.member_level_create(text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.member_level_create(text, jsonb) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.member_level_end(p_level uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  l public.member_levels;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner ends a member level' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO l FROM public.member_levels x WHERE x.tenant_id = a.tenant_id AND x.id = p_level FOR UPDATE;
  IF l.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: level not found' USING ERRCODE = 'P0002';
  END IF;
  IF l.active THEN -- pressed twice stays one
    UPDATE public.member_levels SET active = false, ended_at = clock_timestamp(), ended_by = a.staff_id WHERE tenant_id = l.tenant_id AND id = l.id;
    PERFORM public.audit_append('settings_change', 'promo_code', l.promo_id, 'success', 'member_level_ended');
  END IF;
  RETURN l.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.member_level_end(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.member_level_end(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.member_levels_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','marketing','manager','finance','fo_cashier','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read member levels' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(public.member_level_json(l) || jsonb_build_object('created_at', l.created_at,
      'members', (SELECT count(*) FROM public.patient_members m WHERE m.tenant_id = l.tenant_id AND m.level_id = l.id AND m.ended_at IS NULL AND v_today BETWEEN m.starts_on AND m.ends_on),
      'ending', (SELECT count(*) FROM public.patient_members m WHERE m.tenant_id = l.tenant_id AND m.level_id = l.id AND m.ended_at IS NULL AND m.ends_on BETWEEN v_today AND v_today + 14
                    AND NOT EXISTS (SELECT 1 FROM public.patient_members k WHERE k.tenant_id = m.tenant_id AND k.patient_id = m.patient_id AND k.ended_at IS NULL AND k.starts_on > m.starts_on)),
      'joined', (SELECT count(*) FROM public.patient_members m WHERE m.tenant_id = l.tenant_id AND m.level_id = l.id),
      'discount', (SELECT coalesce(sum(u.discount), 0) FROM public.promo_usages u WHERE u.tenant_id = l.tenant_id AND u.promo_id = l.promo_id AND u.state = 'consumed')) ORDER BY l.active DESC, l.deposit, l.id)
    FROM public.member_levels l WHERE l.tenant_id = a.tenant_id), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.member_levels_list() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.member_levels_list() TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.patient_member(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_patient uuid;
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','manager','finance','fo_cashier','auditor','bc','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read a membership' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_patient := public.patient_canonical(a.tenant_id, p_patient);
  v_today := public.promo_branch_date(a.tenant_id, coalesce(a.branch_id, (SELECT x.registered_branch_id FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = v_patient)), clock_timestamp());
  RETURN jsonb_build_object('today', v_today,
    'levels', coalesce((SELECT jsonb_agg(public.member_level_json(l) ORDER BY l.deposit, l.id) FROM public.member_levels l WHERE l.tenant_id = a.tenant_id AND l.active), '[]'::jsonb),
    'periods', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'level_id', l.id, 'name', l.name, 'percent', v.discount_value, 'deposit', t.amount, 'starts_on', m.starts_on, 'ends_on', m.ends_on, 'ended_at', m.ended_at, 'ended_cause', m.ended_cause,
          'receipt_id', t.receipt_id, 'branch', b.name,
          'state', CASE WHEN m.ended_at IS NOT NULL THEN 'ended' WHEN v_today < m.starts_on THEN 'next' WHEN v_today > m.ends_on THEN 'over' ELSE 'now' END) ORDER BY m.starts_on DESC, m.id DESC)
        FROM public.patient_members m JOIN public.member_levels l ON l.tenant_id = m.tenant_id AND l.id = m.level_id JOIN public.balance_top_ups t ON t.tenant_id = m.tenant_id AND t.id = m.top_up_id
        JOIN public.branches b ON b.tenant_id = m.tenant_id AND b.id = m.branch_id JOIN public.promo_code_versions v ON v.tenant_id = l.tenant_id AND v.promo_id = l.promo_id AND v.version = 1
       WHERE m.tenant_id = a.tenant_id AND m.patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient))), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_member(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_member(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.member_join(p_key text, p_patient uuid, p_branch uuid, p_level uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  l public.member_levels;
  v_patient uuid;
  v_out jsonb;
  v_branch uuid;
  v_today date;
  v_from date;
  m public.patient_members;
  v_word text;
BEGIN
  SELECT * INTO l FROM public.member_levels x WHERE x.tenant_id = a.tenant_id AND x.id = p_level FOR SHARE;
  SELECT public.patient_canonical(x.tenant_id, x.id) INTO v_patient FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient;
  IF l.id IS NULL OR v_patient IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: level or patient not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT l.active THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: member_level_ended' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^\d{1,13}$' OR (p ->> 'amount')::bigint < l.deposit THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: member_deposit' USING ERRCODE = '22023';
  END IF;
  -- one period ahead is enough: a second press with a new form must not take the deposit twice
  IF EXISTS (SELECT 1 FROM public.patient_members x WHERE x.tenant_id = a.tenant_id AND x.patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient)) AND x.ended_at IS NULL
                AND x.starts_on > (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date AND x.level_id = l.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: member_already_renewed' USING ERRCODE = '55000';
  END IF;
  v_word := 'Deposit Member ' || l.name || '  Rp' || replace(to_char((p ->> 'amount')::bigint, 'FM999G999G999G999'), ',', '.') || E'\nMasuk ke Saldo pasien.';
  v_out := public.balance_top_up_do(p_key, v_patient, p_branch, p, v_word);
  SELECT t.branch_id INTO v_branch FROM public.balance_top_ups t WHERE t.tenant_id = a.tenant_id AND t.id = (v_out ->> 'top_up_id')::uuid;
  v_today := public.promo_branch_date(a.tenant_id, v_branch, clock_timestamp());
  v_from := v_today;
  FOR m IN SELECT x.* FROM public.patient_members x WHERE x.tenant_id = a.tenant_id AND x.patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient)) AND x.ended_at IS NULL AND x.ends_on >= v_today FOR UPDATE LOOP
    IF m.level_id = l.id THEN
      v_from := greatest(v_from, m.ends_on + 1);
    ELSE
      UPDATE public.patient_members SET ended_at = clock_timestamp(), ended_cause = 'replaced' WHERE tenant_id = m.tenant_id AND id = m.id;
    END IF;
  END LOOP;
  INSERT INTO public.patient_members (tenant_id, branch_id, patient_id, level_id, top_up_id, starts_on, ends_on, joined_by, joined_as)
  VALUES (a.tenant_id, v_branch, v_patient, l.id, (v_out ->> 'top_up_id')::uuid, v_from, v_from + l.days - 1, a.staff_id, a.role);
  RETURN v_out || jsonb_build_object('starts_on', v_from, 'ends_on', v_from + l.days - 1);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.member_join(text, uuid, uuid, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.member_join(text, uuid, uuid, uuid, jsonb) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.member_cash_out() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- the deposit is what the percent was given for: Saldo handed back to the patient ends the membership, at every branch
  UPDATE public.patient_members m SET ended_at = clock_timestamp(), ended_cause = 'cash_out'
    FROM public.balance_accounts b
   WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.account_id AND m.tenant_id = NEW.tenant_id AND m.ended_at IS NULL AND m.ends_on >= (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date
     AND m.patient_id = ANY (public.patient_cluster(b.tenant_id, public.patient_canonical(b.tenant_id, b.patient_id)));
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER balance_entries_member_cash_out AFTER INSERT ON public.balance_entries FOR EACH ROW WHEN (NEW.kind = 'cash_refund' AND NEW.amount < 0) EXECUTE FUNCTION public.member_cash_out();--> statement-breakpoint
ALTER TABLE public.balance_entries ENABLE ALWAYS TRIGGER balance_entries_member_cash_out;--> statement-breakpoint
ALTER TABLE public.followups DROP CONSTRAINT followups_check;--> statement-breakpoint
ALTER TABLE public.followups ADD CONSTRAINT followups_check CHECK (((state = ANY (ARRAY['open'::text, 'done'::text, 'dismissed'::text])) AND ((((((((((((rule_code = 'control_due'::text) AND (source_kind = 'consultation_control'::text) AND (role_queue = 'bc'::text)) OR ((rule_code = 'package_stage'::text) AND (source_kind = 'package'::text) AND (role_queue = 'bc'::text))) OR ((rule_code = 'package_expiry'::text) AND (source_kind = 'package'::text) AND (role_queue = 'bc'::text))) OR ((rule_code = 'instalment_locked'::text) AND (source_kind = 'instalment_row'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'receivable'::text) AND (source_kind = 'receivable'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'plan_unselected'::text) AND (source_kind = 'care_plan'::text) AND (role_queue = 'bc'::text))) OR ((rule_code = 'no_show'::text) AND (source_kind = 'appointment'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'dormant'::text) AND (source_kind = 'patient'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'reschedule_request'::text) AND (source_kind = 'appointment'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'survey_low'::text) AND (source_kind = 'survey'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'recall'::text) AND (source_kind = 'treatment_execution'::text) AND (role_queue = 'bc'::text)) OR ((rule_code = 'product_refill'::text) AND (source_kind = 'dispensing'::text) AND (role_queue = 'bc'::text)) OR ((rule_code = 'product_refill'::text) AND (source_kind = 'dispensing'::text) AND (role_queue = 'cs'::text)) OR ((rule_code = 'member_end'::text) AND (source_kind = 'patient_member'::text) AND (role_queue = 'cs'::text))) AND (step ~ '^[a-z0-9_]{1,40}$'::text) AND ((snooze_count >= 0) AND (snooze_count <= 50)) AND (due_on >= original_due_on) AND ((assignee_staff_id IS NULL) = (assigned_at IS NULL)) AND ((state = 'open'::text) = (closed_at IS NULL)) AND ((state = 'open'::text) = (outcome IS NULL)) AND ((closed_by IS NULL) = (closed_as IS NULL)) AND ((outcome_note IS NULL) OR ((length(btrim(outcome_note)) >= 3) AND (length(btrim(outcome_note)) <= 500))) AND ((state <> 'done'::text) OR ((outcome = ANY (ARRAY['dihubungi'::text, 'jadwal_dibuat'::text, 'sudah_bayar'::text, 'tidak_tertarik'::text, 'tidak_merespons'::text, 'lainnya'::text])) AND (closed_by IS NOT NULL) AND ((outcome <> 'lainnya'::text) OR (outcome_note IS NOT NULL)))) AND ((state <> 'dismissed'::text) OR ((outcome = 'diganti'::text) AND (closed_by IS NULL)) OR ((outcome = 'dilewati'::text) AND (closed_by IS NOT NULL) AND (outcome_note IS NOT NULL)))));--> statement-breakpoint
CREATE FUNCTION public.member_ends_unrenewed(p_tenant uuid, p_member uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.patient_members m WHERE m.tenant_id = p_tenant AND m.id = p_member AND m.ended_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.patient_members k WHERE k.tenant_id = m.tenant_id AND k.id <> m.id AND k.ended_at IS NULL AND k.starts_on > m.starts_on
                       AND k.patient_id = ANY (public.patient_cluster(m.tenant_id, public.patient_canonical(m.tenant_id, m.patient_id)))))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.member_ends_unrenewed(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.member_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET lock_timeout = '15s' SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c record;
  v_now timestamptz := clock_timestamp();
  v_today date;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'member_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenants_registry tr WHERE tr.id = p_tenant AND tr.lifecycle_state IN ('onboarding','live','suspended')) THEN
    RETURN 0;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  -- renewed, replaced or cashed out: nobody has to be asked any more
  UPDATE public.followups f SET state = 'dismissed', outcome = 'diganti', closed_at = v_now, updated_at = v_now
   WHERE f.tenant_id = p_tenant AND f.rule_code = 'member_end' AND f.state = 'open' AND NOT public.member_ends_unrenewed(p_tenant, f.source_id);
  FOR c IN SELECT m.id, m.branch_id, m.patient_id, m.ends_on FROM public.patient_members m JOIN public.member_levels l ON l.tenant_id = m.tenant_id AND l.id = m.level_id
            WHERE m.tenant_id = p_tenant AND m.ended_at IS NULL AND public.member_ends_unrenewed(p_tenant, m.id) LOOP
    v_today := coalesce(p_today, public.followup_branch_today(p_tenant, c.branch_id, v_now));
    CONTINUE WHEN v_today < c.ends_on - 14 OR v_today > c.ends_on;
    v_n := v_n + public.followup_create(p_tenant, c.branch_id, c.patient_id, 'member_end', 'patient_member', c.id, 'd14', 'cs', NULL, greatest(c.ends_on - 14, v_today), v_now);
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.member_scan_tenant(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.member_scan_tenant(uuid, date) TO clinic_app;--> statement-breakpoint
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
  IF NEW.member IS DISTINCT FROM OLD.member OR (NEW.patient_id, NEW.voucher_reason, NEW.voucher_note, NEW.referral_id) IS DISTINCT FROM (OLD.patient_id, OLD.voucher_reason, OLD.voucher_note, OLD.referral_id)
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
  PERFORM 1 FROM public.promo_codes x WHERE x.tenant_id = a.tenant_id AND x.id = p_promo AND x.patient_id IS NULL AND NOT x.member FOR UPDATE;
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
  SELECT * INTO c FROM public.promo_codes x WHERE x.tenant_id = a.tenant_id AND x.id = p_promo AND x.patient_id IS NULL AND NOT x.member FOR UPDATE;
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
      ORDER BY c.code) FROM public.promo_codes c WHERE c.tenant_id = a.tenant_id AND c.patient_id IS NULL AND NOT c.member), '[]'::jsonb);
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
  IF NOT c.active THEN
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
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('voucher', c.patient_id IS NOT NULL, 'member', (SELECT l.name FROM public.member_levels l WHERE l.tenant_id = c.tenant_id AND l.promo_id = c.id), 'cap_pct', v.cap_pct, 'code', c.code, 'left', c.quota - c.used, 'valid_to', CASE WHEN c.member THEN (SELECT m.ends_on FROM public.member_now(a.tenant_id, v_patient, public.promo_branch_date(a.tenant_id, p_branch, v_at)) m) ELSE v.valid_to END, 'discount_kind', v.discount_kind, 'discount_value', v.discount_value,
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
     AND c.active AND c.used < c.quota AND public.promo_branch_date(a.tenant_id, p_branch, v_at) BETWEEN v.valid_from AND v.valid_to
     AND (cardinality(v.branch_ids) = 0 OR p_branch = ANY (v.branch_ids))), '[]'::jsonb);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.followup_list(p_filter text, p_scope text, p_rule text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record;
  v_now timestamptz;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.approval_actor() x;
  IF a.role NOT IN ('owner','central_cs','manager','bc','finance','marketing','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read follow-ups' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_filter, 'open') NOT IN ('all','open','due_today','overdue','done','dismissed') OR coalesce(p_scope, 'all') NOT IN ('all','mine','unassigned')
     OR p_rule IS NOT NULL AND p_rule NOT IN ('control_due','package_stage','package_expiry','instalment_locked','receivable','plan_unselected','no_show','dormant','reschedule_request','survey_low','recall','product_refill','member_end') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: filter' USING ERRCODE = '22023';
  END IF;
  v_now := clock_timestamp();
  RETURN jsonb_build_object('role', a.role, 'can_write', a.role IN ('central_cs','manager','bc'), 'now', v_now,
    'followups', coalesce((SELECT jsonb_agg(public.followup_json(f, a.role, public.followup_branch_today(f.tenant_id, f.branch_id, v_now)) ORDER BY f.due_on, f.id)
      FROM (SELECT * FROM public.followups f
             WHERE f.tenant_id = a.tenant_id AND public.followups_readable(f.tenant_id, f.branch_id, f.rule_code, f.role_queue, f.assignee_staff_id)
               AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)
               AND (p_rule IS NULL OR f.rule_code = p_rule)
               AND (f.rule_code <> 'recall' OR coalesce(p_filter, 'open') NOT IN ('open','due_today','overdue') OR NOT EXISTS (
                     SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = f.tenant_id AND ap.state IN ('booked','confirmed') AND ap.starts_at > v_now
                        AND ap.patient_id = ANY (public.patient_cluster(f.tenant_id, public.patient_canonical(f.tenant_id, f.patient_id)))))
               AND CASE coalesce(p_filter, 'open')
                     WHEN 'all' THEN true WHEN 'done' THEN f.state = 'done' WHEN 'dismissed' THEN f.state = 'dismissed'
                     WHEN 'open' THEN f.state = 'open'
                     WHEN 'due_today' THEN f.state = 'open' AND f.due_on = public.followup_branch_today(f.tenant_id, f.branch_id, v_now)
                     ELSE f.state = 'open' AND f.due_on < public.followup_branch_today(f.tenant_id, f.branch_id, v_now) END
               AND CASE coalesce(p_scope, 'all') WHEN 'mine' THEN f.assignee_staff_id = a.staff_id WHEN 'unassigned' THEN f.assignee_staff_id IS NULL ELSE true END
             ORDER BY f.due_on, f.id LIMIT 200) f), '[]'::jsonb));
END
$$;
