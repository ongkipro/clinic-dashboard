-- 0538_payment_machines: wmoney (MF-7)
-- MF-7, R3 money, REVIEW_REQUIRED. Expand-only, no function replaced. The EDC machines and QRIS stickers of a branch, and the providers that pay out later, with their usual days and fee.
-- The machine of a payment, the slip total of a machine at the end of a shift and the machine of a payout stand beside the money rows; none of them changes an amount.
-- No machine entered: everything as before.
CREATE TABLE public.payment_machines (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  kind text NOT NULL,
  branch_id uuid,
  name text NOT NULL,
  bank text,
  usual_days smallint,
  fee_percent numeric(5,2),
  active boolean DEFAULT true NOT NULL,
  command_key text NOT NULL,
  created_by uuid NOT NULL,
  created_as text NOT NULL,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  updated_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT payment_machines_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT payment_machines_command_key UNIQUE (tenant_id, command_key),
  -- an EDC machine and a QRIS sticker stand at a branch; a paylater and a voucher platform pay out for the clinic
  CONSTRAINT payment_machines_check CHECK (kind IN ('edc','qris','paylater','voucher') AND (kind IN ('edc','qris')) = (branch_id IS NOT NULL) AND name = btrim(name) AND length(name) BETWEEN 2 AND 40
    AND (bank IS NULL OR kind IN ('edc','qris') AND bank = btrim(bank) AND length(bank) BETWEEN 2 AND 40) AND (usual_days IS NULL OR usual_days BETWEEN 0 AND 90) AND (fee_percent IS NULL OR fee_percent BETWEEN 0 AND 50)
    AND created_as IN ('owner','finance','manager') AND command_key ~ '^[A-Za-z0-9_.:-]{8,120}$')
);--> statement-breakpoint
ALTER TABLE public.payment_machines ADD CONSTRAINT payment_machines_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.payment_machines ADD CONSTRAINT payment_machines_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.payment_machines ADD CONSTRAINT payment_machines_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.payment_machines ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY payment_machines_read ON public.payment_machines FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND CASE WHEN branch_id IS NULL THEN public.stock_member_now(tenant_id) AND public.app_role_in(ARRAY['owner','finance','auditor','manager','fo_cashier']) ELSE public.kasir_readable(tenant_id, branch_id) END);--> statement-breakpoint
GRANT SELECT ON public.payment_machines TO clinic_app;--> statement-breakpoint
CREATE POLICY payment_machines_operator_read ON public.payment_machines FOR SELECT TO clinic_operator USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.payment_machines', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.payment_machines TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.payment_machines', 'tenant-ledger', 'cashier', '{owner,finance,auditor,manager,fo_cashier}', 'payment_machine_add, payment_machine_set', 'The branch where the machine stands; NULL for a provider of the whole clinic. Names no patient');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.payment_machines', 'never');--> statement-breakpoint
CREATE TRIGGER payment_machines_no_truncate BEFORE TRUNCATE ON public.payment_machines FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.payment_machines ENABLE ALWAYS TRIGGER payment_machines_no_truncate;--> statement-breakpoint
CREATE UNIQUE INDEX payment_machines_name_key ON public.payment_machines USING btree (tenant_id, kind, coalesce(branch_id, tenant_id), upper(name));--> statement-breakpoint
CREATE TABLE public.payment_machine_uses (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  payment_id uuid NOT NULL,
  machine_id uuid NOT NULL,
  chosen_by uuid NOT NULL,
  chosen_as text NOT NULL,
  chosen_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT payment_machine_uses_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT payment_machine_uses_check CHECK (chosen_as IN ('owner','finance','manager','fo_cashier'))
);--> statement-breakpoint
ALTER TABLE public.payment_machine_uses ADD CONSTRAINT payment_machine_uses_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.payment_machine_uses ADD CONSTRAINT payment_machine_uses_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.payment_machine_uses ADD CONSTRAINT payment_machine_uses_payment_fk FOREIGN KEY (tenant_id, payment_id) REFERENCES public.payments(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.payment_machine_uses ADD CONSTRAINT payment_machine_uses_machine_fk FOREIGN KEY (tenant_id, machine_id) REFERENCES public.payment_machines(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.payment_machine_uses ADD CONSTRAINT payment_machine_uses_chosen_by_fk FOREIGN KEY (tenant_id, chosen_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.payment_machine_uses ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY payment_machine_uses_read ON public.payment_machine_uses FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.kasir_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.payment_machine_uses TO clinic_app;--> statement-breakpoint
CREATE POLICY payment_machine_uses_operator_read ON public.payment_machine_uses FOR SELECT TO clinic_operator USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.payment_machine_uses', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.payment_machine_uses TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.payment_machine_uses', 'branch-scoped', 'cashier', '{owner,finance,auditor,manager,fo_cashier}', 'payment_machine_choose', 'The branch of the payment. A later row takes the place of an earlier one');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.payment_machine_uses', 'never');--> statement-breakpoint
CREATE TRIGGER payment_machine_uses_no_truncate BEFORE TRUNCATE ON public.payment_machine_uses FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.payment_machine_uses ENABLE ALWAYS TRIGGER payment_machine_uses_no_truncate;--> statement-breakpoint
CREATE TRIGGER payment_machine_uses_append_only BEFORE UPDATE OR DELETE ON public.payment_machine_uses FOR EACH ROW EXECUTE FUNCTION public.subledger_append_only();--> statement-breakpoint
ALTER TABLE public.payment_machine_uses ENABLE ALWAYS TRIGGER payment_machine_uses_append_only;--> statement-breakpoint
CREATE INDEX payment_machine_uses_payment_idx ON public.payment_machine_uses USING btree (tenant_id, payment_id, chosen_at DESC);--> statement-breakpoint
CREATE TABLE public.shift_machine_slips (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  shift_id uuid NOT NULL,
  machine_id uuid NOT NULL,
  slip_total bigint NOT NULL,
  expected bigint NOT NULL,
  reason text,
  command_key text NOT NULL,
  noted_by uuid NOT NULL,
  noted_as text NOT NULL,
  noted_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT shift_machine_slips_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT shift_machine_slips_command_key UNIQUE (tenant_id, command_key, machine_id),
  CONSTRAINT shift_machine_slips_check CHECK (slip_total BETWEEN 0 AND 1000000000000 AND (slip_total = expected OR reason IS NOT NULL) AND (reason IS NULL OR length(btrim(reason)) BETWEEN 3 AND 300)
    AND noted_as IN ('manager','fo_cashier','owner') AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$')
);--> statement-breakpoint
ALTER TABLE public.shift_machine_slips ADD CONSTRAINT shift_machine_slips_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.shift_machine_slips ADD CONSTRAINT shift_machine_slips_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.shift_machine_slips ADD CONSTRAINT shift_machine_slips_shift_fk FOREIGN KEY (tenant_id, shift_id) REFERENCES public.cash_shifts(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.shift_machine_slips ADD CONSTRAINT shift_machine_slips_machine_fk FOREIGN KEY (tenant_id, machine_id) REFERENCES public.payment_machines(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.shift_machine_slips ADD CONSTRAINT shift_machine_slips_noted_by_fk FOREIGN KEY (tenant_id, noted_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.shift_machine_slips ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY shift_machine_slips_read ON public.shift_machine_slips FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.kasir_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.shift_machine_slips TO clinic_app;--> statement-breakpoint
CREATE POLICY shift_machine_slips_operator_read ON public.shift_machine_slips FOR SELECT TO clinic_operator USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.shift_machine_slips', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.shift_machine_slips TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.shift_machine_slips', 'branch-scoped', 'cashier', '{owner,finance,auditor,manager,fo_cashier}', 'shift_machine_slips_save', 'The branch of the shift. A later row takes the place of an earlier one');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.shift_machine_slips', 'never');--> statement-breakpoint
CREATE TRIGGER shift_machine_slips_no_truncate BEFORE TRUNCATE ON public.shift_machine_slips FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.shift_machine_slips ENABLE ALWAYS TRIGGER shift_machine_slips_no_truncate;--> statement-breakpoint
CREATE TRIGGER shift_machine_slips_append_only BEFORE UPDATE OR DELETE ON public.shift_machine_slips FOR EACH ROW EXECUTE FUNCTION public.subledger_append_only();--> statement-breakpoint
ALTER TABLE public.shift_machine_slips ENABLE ALWAYS TRIGGER shift_machine_slips_append_only;--> statement-breakpoint
CREATE INDEX shift_machine_slips_shift_idx ON public.shift_machine_slips USING btree (tenant_id, shift_id, machine_id, noted_at DESC);--> statement-breakpoint
CREATE TABLE public.gateway_settlement_machines (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  settlement_id uuid NOT NULL,
  machine_id uuid NOT NULL,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT gateway_settlement_machines_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT gateway_settlement_machines_settlement_key UNIQUE (tenant_id, settlement_id)
);--> statement-breakpoint
ALTER TABLE public.gateway_settlement_machines ADD CONSTRAINT gateway_settlement_machines_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.gateway_settlement_machines ADD CONSTRAINT gateway_settlement_machines_settlement_fk FOREIGN KEY (tenant_id, settlement_id) REFERENCES public.gateway_settlements(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.gateway_settlement_machines ADD CONSTRAINT gateway_settlement_machines_machine_fk FOREIGN KEY (tenant_id, machine_id) REFERENCES public.payment_machines(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.gateway_settlement_machines ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY gateway_settlement_machines_read ON public.gateway_settlement_machines FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.subledger_readable(tenant_id));--> statement-breakpoint
GRANT SELECT ON public.gateway_settlement_machines TO clinic_app;--> statement-breakpoint
CREATE POLICY gateway_settlement_machines_operator_read ON public.gateway_settlement_machines FOR SELECT TO clinic_operator USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.gateway_settlement_machines', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.gateway_settlement_machines TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.gateway_settlement_machines', 'tenant-ledger', 'accounting', '{owner,finance,auditor}', 'gateway_settlement_record_for', 'The branch of the payout. One row per payout');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.gateway_settlement_machines', 'never');--> statement-breakpoint
CREATE TRIGGER gateway_settlement_machines_no_truncate BEFORE TRUNCATE ON public.gateway_settlement_machines FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.gateway_settlement_machines ENABLE ALWAYS TRIGGER gateway_settlement_machines_no_truncate;--> statement-breakpoint
CREATE TRIGGER gateway_settlement_machines_append_only BEFORE UPDATE OR DELETE ON public.gateway_settlement_machines FOR EACH ROW EXECUTE FUNCTION public.subledger_append_only();--> statement-breakpoint
ALTER TABLE public.gateway_settlement_machines ENABLE ALWAYS TRIGGER gateway_settlement_machines_append_only;--> statement-breakpoint
CREATE FUNCTION public.payment_machines_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- the usual days, the usual fee and whether it is in use change; what the machine is does not
  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) - 'active' - 'usual_days' - 'fee_percent' - 'updated_at' = to_jsonb(OLD) - 'active' - 'usual_days' - 'fee_percent' - 'updated_at' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'a payment machine keeps its name' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
CREATE TRIGGER payment_machines_guard BEFORE UPDATE OR DELETE ON public.payment_machines FOR EACH ROW EXECUTE FUNCTION public.payment_machines_guard();--> statement-breakpoint
ALTER TABLE public.payment_machines ENABLE ALWAYS TRIGGER payment_machines_guard;--> statement-breakpoint
CREATE FUNCTION public.payment_machine_add(p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_id uuid;
  v_kind text := p ->> 'kind';
  v_branch uuid;
  v_name text := regexp_replace(btrim(coalesce(p ->> 'name', '')), '\s+', ' ', 'g');
  v_bank text := nullif(regexp_replace(btrim(coalesce(p ->> 'bank', '')), '\s+', ' ', 'g'), '');
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','finance','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not keep the machines' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('configuration') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: configuration is not available now' USING ERRCODE = '42501';
  END IF;
  SELECT x.id INTO v_id FROM public.payment_machines x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,120}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'kind' - 'branch_id' - 'name' - 'bank' - 'usual_days' - 'fee_percent' <> '{}'::jsonb
     OR coalesce(v_kind, '') NOT IN ('edc','qris','paylater','voucher') OR length(v_name) NOT BETWEEN 2 AND 40 OR v_bank IS NOT NULL AND (length(v_bank) NOT BETWEEN 2 AND 40 OR v_kind NOT IN ('edc','qris'))
     OR (v_kind IN ('edc','qris')) <> (coalesce(p ->> 'branch_id', '') ~ '^[0-9a-fA-F-]{36}$') OR (p ? 'usual_days' AND jsonb_typeof(p -> 'usual_days') <> 'null' AND (jsonb_typeof(p -> 'usual_days') <> 'number' OR (p ->> 'usual_days') !~ '^([0-9]|[1-8][0-9]|90)$'))
     OR (p ? 'fee_percent' AND jsonb_typeof(p -> 'fee_percent') <> 'null' AND (jsonb_typeof(p -> 'fee_percent') <> 'number' OR (p ->> 'fee_percent') !~ '^\d{1,2}(\.\d{1,2})?$' OR (p ->> 'fee_percent')::numeric > 50)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: machine' USING ERRCODE = '22023';
  END IF;
  IF v_kind IN ('edc','qris') THEN
    v_branch := (p ->> 'branch_id')::uuid;
    IF a.role = 'manager' AND v_branch IS DISTINCT FROM a.branch_id OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
    END IF;
  ELSIF a.role = 'manager' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a provider is of the whole clinic' USING ERRCODE = '42501';
  ELSIF v_kind = 'paylater' AND v_name <> ALL (public.paylater_providers()) OR v_kind = 'voucher' AND NOT EXISTS (SELECT 1 FROM public.voucher_platforms v WHERE v.tenant_id = a.tenant_id AND v.name = v_name) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: provider not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.payment_machines x WHERE x.tenant_id = a.tenant_id AND x.kind = v_kind AND x.branch_id IS NOT DISTINCT FROM v_branch AND upper(x.name) = upper(v_name)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: machine_exists' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.payment_machines (tenant_id, kind, branch_id, name, bank, usual_days, fee_percent, command_key, created_by, created_as)
  VALUES (a.tenant_id, v_kind, v_branch, v_name, v_bank, (p ->> 'usual_days')::smallint, (p ->> 'fee_percent')::numeric, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'payment_machine', v_id, 'success', 'payment_machine_added');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payment_machine_add(text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.payment_machine_add(text, jsonb) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.payment_machine_set(p_machine uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  m public.payment_machines;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','finance','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not keep the machines' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('configuration') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: configuration is not available now' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM public.payment_machines x WHERE x.tenant_id = a.tenant_id AND x.id = p_machine FOR UPDATE;
  IF m.id IS NULL OR a.role = 'manager' AND m.branch_id IS DISTINCT FROM a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: machine not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'usual_days' - 'fee_percent' - 'active' <> '{}'::jsonb OR p ? 'active' AND jsonb_typeof(p -> 'active') <> 'boolean' OR (p ? 'usual_days' AND jsonb_typeof(p -> 'usual_days') <> 'null' AND (jsonb_typeof(p -> 'usual_days') <> 'number' OR (p ->> 'usual_days') !~ '^([0-9]|[1-8][0-9]|90)$'))
     OR (p ? 'fee_percent' AND jsonb_typeof(p -> 'fee_percent') <> 'null' AND (jsonb_typeof(p -> 'fee_percent') <> 'number' OR (p ->> 'fee_percent') !~ '^\d{1,2}(\.\d{1,2})?$' OR (p ->> 'fee_percent')::numeric > 50)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: machine' USING ERRCODE = '22023';
  END IF;
  UPDATE public.payment_machines x SET usual_days = CASE WHEN p ? 'usual_days' THEN (p ->> 'usual_days')::smallint ELSE x.usual_days END, fee_percent = CASE WHEN p ? 'fee_percent' THEN (p ->> 'fee_percent')::numeric ELSE x.fee_percent END,
         active = coalesce((p ->> 'active')::boolean, x.active), updated_at = clock_timestamp() WHERE x.tenant_id = m.tenant_id AND x.id = m.id;
  PERFORM public.audit_append('settings_change', 'payment_machine', m.id, 'success', 'payment_machine_changed');
  RETURN m.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payment_machine_set(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.payment_machine_set(uuid, jsonb) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.payment_machines_list(p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'branch_id', m.branch_id, 'branch', b.name, 'name', m.name, 'bank', m.bank, 'usual_days', m.usual_days, 'fee_percent', m.fee_percent, 'active', m.active)
             ORDER BY b.name NULLS LAST, m.kind, m.active DESC, m.name) FROM public.payment_machines m LEFT JOIN public.branches b ON b.tenant_id = m.tenant_id AND b.id = m.branch_id
            WHERE m.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR m.branch_id IS NULL OR m.branch_id = a.branch_id)), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payment_machines_list(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.payment_machines_list(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.payment_machine_of(p_tenant uuid, p_payment uuid, p_method text, p_provider text) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- by a payment of payments_now: a method that was corrected no longer has the machine of the other kind; a payment taken back is on the machine of the first
  SELECT CASE WHEN p_method IN ('paylater','voucher') THEN (SELECT m.id FROM public.payment_machines m WHERE m.tenant_id = p_tenant AND m.kind = p_method AND upper(m.name) = upper(p_provider))
              WHEN p_method IN ('edc','qris_manual') THEN (SELECT m.id FROM public.payment_machine_uses u JOIN public.payment_machines m ON m.tenant_id = u.tenant_id AND m.id = u.machine_id
                 WHERE u.tenant_id = p_tenant AND u.payment_id = coalesce((SELECT y.reverses_payment_id FROM public.payments y WHERE y.tenant_id = p_tenant AND y.id = p_payment), p_payment)
                   AND m.kind = CASE p_method WHEN 'edc' THEN 'edc' ELSE 'qris' END ORDER BY u.chosen_at DESC, u.id DESC LIMIT 1) END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payment_machine_of(uuid, uuid, text, text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.payment_machine_choose(p_receipt uuid, p jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  x record;
  y record;
  m public.payment_machines;
  n integer := 0;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'array' OR jsonb_array_length(p) NOT BETWEEN 1 AND 12
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p) e WHERE jsonb_typeof(e) <> 'object' OR e - 'seq' - 'machine_id' <> '{}'::jsonb OR coalesce(e ->> 'seq', '') !~ '^[1-6]$' OR coalesce(e ->> 'machine_id', '') !~ '^[0-9a-fA-F-]{36}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: machine' USING ERRCODE = '22023';
  END IF;
  FOR x IN SELECT (e ->> 'seq')::integer AS seq, (e ->> 'machine_id')::uuid AS machine_id FROM jsonb_array_elements(p) e LOOP
    SELECT q.id, q.branch_id, q.method, q.details, s.cashier_id, s.state INTO y FROM public.payments_now q LEFT JOIN public.cash_shifts s ON s.tenant_id = q.tenant_id AND s.id = q.shift_id
     WHERE q.tenant_id = a.tenant_id AND q.receipt_id = p_receipt AND q.seq = x.seq AND q.reverses_payment_id IS NULL AND (a.branch_id IS NULL OR q.branch_id = a.branch_id);
    IF y.id IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: payment not found' USING ERRCODE = 'P0002';
    END IF;
    -- the desk says it for the own shift until that is closed; afterwards the manager, finance or the owner
    IF a.role = 'fo_cashier' AND (y.cashier_id IS DISTINCT FROM a.staff_id OR y.state = 'closed') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: not your open shift' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO m FROM public.payment_machines k WHERE k.tenant_id = a.tenant_id AND k.id = x.machine_id AND k.branch_id = y.branch_id AND k.kind = CASE y.method WHEN 'edc' THEN 'edc' WHEN 'qris_manual' THEN 'qris' END;
    IF m.id IS NULL OR NOT m.active AND m.id IS DISTINCT FROM public.payment_machine_of(a.tenant_id, y.id, y.method, NULL) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: machine not found' USING ERRCODE = 'P0002';
    END IF;
    IF m.id IS DISTINCT FROM public.payment_machine_of(a.tenant_id, y.id, y.method, NULL) THEN -- the same again is no new row
      INSERT INTO public.payment_machine_uses (tenant_id, branch_id, payment_id, machine_id, chosen_by, chosen_as) VALUES (a.tenant_id, y.branch_id, y.id, m.id, a.staff_id, a.role);
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payment_machine_choose(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.payment_machine_choose(uuid, jsonb) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.shift_machine_sums(p_tenant uuid, p_shift uuid) RETURNS TABLE(machine_id uuid, payments integer, amount bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT z.m, (count(*) FILTER (WHERE z.amount > 0) - count(*) FILTER (WHERE z.amount < 0))::integer, sum(z.amount)::bigint
    FROM (SELECT public.payment_machine_of(y.tenant_id, y.id, y.method, NULL) AS m, y.amount FROM public.payments_now y WHERE y.tenant_id = p_tenant AND y.shift_id = p_shift AND NOT y.is_simulated AND y.method IN ('edc','qris_manual')) z GROUP BY z.m
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.shift_machine_sums(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.shift_machines(p_shift uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  s public.cash_shifts;
  v_day date;
BEGIN
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) AND (a.role <> 'fo_cashier' OR x.cashier_id = a.staff_id);
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  v_day := public.tax_local_date(s.tenant_id, s.opened_at, s.branch_id);
  RETURN jsonb_build_object(
    'can_note', s.cashier_id = a.staff_id AND a.role NOT IN ('finance','auditor') OR a.role = 'manager',
    'can_choose', a.role IN ('owner','manager','finance') OR a.role = 'fo_cashier' AND s.state <> 'closed',
    'machines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'name', m.name, 'bank', m.bank, 'active', m.active, 'payments', coalesce(z.payments, 0), 'amount', coalesce(z.amount, 0),
         -- the same machine in the hands of another shift of this day: its slip may hold both
         'others', coalesce((SELECT sum(o.amount) FROM public.cash_shifts os CROSS JOIN LATERAL public.shift_machine_sums(os.tenant_id, os.id) o
                              WHERE os.tenant_id = s.tenant_id AND os.branch_id = s.branch_id AND os.id <> s.id AND public.tax_local_date(os.tenant_id, os.opened_at, os.branch_id) = v_day AND o.machine_id = m.id), 0),
         'slip', (SELECT jsonb_build_object('total', l.slip_total, 'expected', l.expected, 'reason', CASE WHEN a.role <> 'auditor' THEN l.reason END, 'at', l.noted_at, 'by', st.display_name)
                    FROM public.shift_machine_slips l JOIN public.staff st ON st.tenant_id = l.tenant_id AND st.id = l.noted_by
                   WHERE l.tenant_id = s.tenant_id AND l.shift_id = s.id AND l.machine_id = m.id ORDER BY l.noted_at DESC, l.id DESC LIMIT 1)) ORDER BY m.kind, m.name)
       FROM public.payment_machines m LEFT JOIN public.shift_machine_sums(s.tenant_id, s.id) z ON z.machine_id = m.id
      WHERE m.tenant_id = s.tenant_id AND m.branch_id = s.branch_id AND (m.active OR z.machine_id IS NOT NULL)), '[]'::jsonb),
    'unnamed', coalesce((SELECT jsonb_agg(jsonb_build_object('receipt_id', y.receipt_id, 'seq', y.seq, 'method', y.method, 'amount', y.amount, 'at', y.received_at, 'bank', y.details ->> 'bank',
                                   'number', (SELECT r.number FROM public.receipts r WHERE r.tenant_id = y.tenant_id AND r.id = y.receipt_id)) ORDER BY y.received_at, y.id)
                           FROM public.payments_now y WHERE y.tenant_id = s.tenant_id AND y.shift_id = s.id AND NOT y.is_simulated AND y.method IN ('edc','qris_manual') AND y.reverses_payment_id IS NULL
                            AND NOT public.payment_is_cancelled(y.tenant_id, y.id) AND public.payment_machine_of(y.tenant_id, y.id, y.method, NULL) IS NULL
                            AND EXISTS (SELECT 1 FROM public.payment_machines k WHERE k.tenant_id = y.tenant_id AND k.branch_id = y.branch_id AND k.active AND k.kind = CASE y.method WHEN 'edc' THEN 'edc' ELSE 'qris' END)), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.shift_machines(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.shift_machines(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.shift_machine_slips_save(p_key text, p_shift uuid, p jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  s public.cash_shifts;
  x record;
  v_expected bigint;
  n integer := 0;
BEGIN
  SELECT count(*) INTO n FROM public.shift_machine_slips l WHERE l.tenant_id = a.tenant_id AND l.command_key = p_key;
  IF n > 0 THEN
    RETURN n;
  END IF;
  SELECT * INTO s FROM public.cash_shifts q WHERE q.tenant_id = a.tenant_id AND q.id = p_shift FOR UPDATE;
  IF s.id IS NULL OR NOT public.cash_shift_readable(s.tenant_id, s.branch_id, s.cashier_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  IF a.role NOT IN ('manager','fo_cashier','owner') OR NOT (s.cashier_id = a.staff_id OR a.role = 'manager' AND a.branch_id = s.branch_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the cashier or a manager of the branch notes the slips' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'array' OR jsonb_array_length(p) NOT BETWEEN 1 AND 40
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p) e WHERE jsonb_typeof(e) <> 'object' OR e - 'machine_id' - 'slip_total' - 'reason' <> '{}'::jsonb OR coalesce(e ->> 'machine_id', '') !~ '^[0-9a-fA-F-]{36}$'
                   OR jsonb_typeof(e -> 'slip_total') IS DISTINCT FROM 'number' OR (e ->> 'slip_total') !~ '^\d{1,12}$' OR length(btrim(coalesce(e ->> 'reason', ''))) > 300)
     OR (SELECT count(*) <> count(DISTINCT lower(e ->> 'machine_id')) FROM jsonb_array_elements(p) e) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: slip' USING ERRCODE = '22023';
  END IF;
  FOR x IN SELECT (e ->> 'machine_id')::uuid AS machine_id, (e ->> 'slip_total')::bigint AS total, nullif(btrim(coalesce(e ->> 'reason', '')), '') AS reason FROM jsonb_array_elements(p) e LOOP
    IF NOT EXISTS (SELECT 1 FROM public.payment_machines m WHERE m.tenant_id = s.tenant_id AND m.id = x.machine_id AND m.branch_id = s.branch_id) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: machine not found' USING ERRCODE = 'P0002';
    END IF;
    v_expected := coalesce((SELECT z.amount FROM public.shift_machine_sums(s.tenant_id, s.id) z WHERE z.machine_id = x.machine_id), 0);
    IF x.total <> v_expected AND length(coalesce(x.reason, '')) < 3 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: slip_reason' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.shift_machine_slips (tenant_id, branch_id, shift_id, machine_id, slip_total, expected, reason, command_key, noted_by, noted_as)
    VALUES (s.tenant_id, s.branch_id, s.id, x.machine_id, x.total, v_expected, CASE WHEN length(x.reason) >= 3 THEN x.reason END, p_key, a.staff_id, a.role);
    n := n + 1;
  END LOOP;
  RETURN n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.shift_machine_slips_save(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.shift_machine_slips_save(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.branch_day_machines(p_branch uuid, p_day date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
BEGIN
  IF a.branch_id IS NULL OR p_day IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  -- per machine: what the shifts that opened on this day took, and how far their slips were off. missing: shifts that took something and noted no slip
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('name', m.name, 'kind', m.kind, 'amount', t.amount, 'n', t.n, 'difference', t.difference, 'missing', t.missing) ORDER BY m.kind, m.name)
     FROM (SELECT z.machine_id, sum(z.amount)::bigint AS amount, sum(z.payments)::integer AS n, sum(l.slip_total - l.expected)::bigint AS difference, (count(*) FILTER (WHERE l.id IS NULL AND z.amount <> 0))::integer AS missing
             FROM public.cash_shifts s CROSS JOIN LATERAL (SELECT coalesce(q.machine_id, k.id) AS machine_id, coalesce(q.amount, 0) AS amount, coalesce(q.payments, 0) AS payments
                       FROM (SELECT * FROM public.shift_machine_sums(s.tenant_id, s.id) r WHERE r.machine_id IS NOT NULL) q
                       FULL JOIN (SELECT DISTINCT i.machine_id AS id FROM public.shift_machine_slips i WHERE i.tenant_id = s.tenant_id AND i.shift_id = s.id) k ON k.id = q.machine_id) z
             LEFT JOIN LATERAL (SELECT * FROM public.shift_machine_slips i WHERE i.tenant_id = s.tenant_id AND i.shift_id = s.id AND i.machine_id = z.machine_id ORDER BY i.noted_at DESC, i.id DESC LIMIT 1) l ON true
            WHERE s.tenant_id = a.tenant_id AND s.branch_id = a.branch_id AND s.opened_at >= p_day::timestamp AT TIME ZONE (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id) AND s.opened_at < (p_day + 1)::timestamp AT TIME ZONE (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id)
            GROUP BY z.machine_id) t JOIN public.payment_machines m ON m.tenant_id = a.tenant_id AND m.id = t.machine_id), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_day_machines(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_day_machines(uuid, date) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.clearing_open_rows(p_tenant uuid) RETURNS TABLE(branch_id uuid, method text, machine_id uuid, day date, open bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- what the providers still have to pay, per day of payment. A payout with its machine clears the oldest days of that machine; one without it, and what went back
  -- through a provider, first clears payments without a machine, then the oldest of the others.
  WITH p AS (SELECT z.branch_id, z.method, z.machine, z.day, sum(z.amount)::bigint AS amount FROM (
               SELECT y.branch_id, y.method, public.payment_machine_of(y.tenant_id, y.id, y.method, y.details ->> 'provider') AS machine, public.tax_local_date(y.tenant_id, coalesce(f.received_at, y.received_at), y.branch_id) AS day, y.amount
                 FROM public.payments_now y LEFT JOIN public.payments f ON f.tenant_id = y.tenant_id AND f.id = y.reverses_payment_id
                WHERE y.tenant_id = p_tenant AND NOT y.is_simulated AND y.method IN ('edc','qris','qris_manual','va','payment_link','paylater','voucher')) z GROUP BY 1, 2, 3, 4),
       g AS (SELECT x.branch_id, x.method, k.machine_id AS machine, sum(x.gross)::bigint AS gross FROM public.gateway_settlements_now x
               LEFT JOIN public.gateway_settlement_machines k ON k.tenant_id = x.tenant_id AND k.settlement_id = x.id WHERE x.tenant_id = p_tenant GROUP BY 1, 2, 3),
       u AS (SELECT z.branch_id, z.method, sum(z.amount)::bigint AS amount FROM (
               SELECT g.branch_id, g.method, g.gross AS amount FROM g WHERE g.machine IS NULL
               UNION ALL SELECT d.branch_id, d.refund_method, d.amount FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.state = 'refunded' AND d.refund_method = 'edc'
               UNION ALL SELECT r.branch_id, r.paid_method, -b.amount FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id
                          WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND r.paid_method IN ('paylater','voucher')) z GROUP BY 1, 2),
       a AS (SELECT p.*, sum(p.amount) OVER (PARTITION BY p.branch_id, p.method, p.machine ORDER BY p.day) - coalesce(g.gross, 0) AS run
               FROM p LEFT JOIN g ON g.branch_id = p.branch_id AND g.method = p.method AND g.machine = p.machine),
       b AS (SELECT a.*, greatest(0, least(a.amount, a.run)) AS rest FROM a),
       c AS (SELECT b.*, sum(b.rest) OVER (PARTITION BY b.branch_id, b.method ORDER BY (b.machine IS NOT NULL), b.day, b.machine) - coalesce(u.amount, 0) AS run2 FROM b LEFT JOIN u ON u.branch_id = b.branch_id AND u.method = b.method)
  SELECT c.branch_id, c.method, c.machine, c.day, greatest(0, least(c.rest, c.run2))::bigint FROM c WHERE least(c.rest, c.run2) > 0
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clearing_open_rows(uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.clearing_open_days(p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['owner','finance','auditor'], p_branch);
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', o.branch_id, 'method', o.method, 'machine_id', o.machine_id, 'day', o.day, 'amount', o.open, 'age', public.tax_local_date(a.tenant_id, clock_timestamp(), o.branch_id) - o.day,
                'late', coalesce(public.tax_local_date(a.tenant_id, clock_timestamp(), o.branch_id) - o.day > m.usual_days, false)) ORDER BY o.day, o.method, m.name NULLS FIRST, o.branch_id)
     FROM public.clearing_open_rows(a.tenant_id) o LEFT JOIN public.payment_machines m ON m.tenant_id = a.tenant_id AND m.id = o.machine_id WHERE p_branch IS NULL OR o.branch_id = p_branch), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clearing_open_days(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.clearing_open_days(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.gateway_settlement_record_for(p_key text, p jsonb, p_machine uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['finance'], NULL);
  m public.payment_machines;
  v_id uuid;
BEGIN
  SELECT * INTO m FROM public.payment_machines x WHERE x.tenant_id = a.tenant_id AND x.id = p_machine;
  IF m.id IS NULL OR m.kind IS DISTINCT FROM replace(p ->> 'method', 'qris_manual', 'qris') OR p ->> 'method' = 'qris' OR m.branch_id IS NOT NULL AND m.branch_id::text IS DISTINCT FROM lower(p ->> 'branch_id') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: machine not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('gateway_settlements:' || a.tenant_id::text, 0)); -- the lock of gateway_settlement_record, taken before the open amount is read
  IF NOT EXISTS (SELECT 1 FROM public.gateway_settlements x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key)
     AND jsonb_typeof(p -> 'gross') = 'number' AND (p ->> 'gross')::numeric > coalesce((SELECT sum(o.open) FROM public.clearing_open_rows(a.tenant_id) o WHERE o.branch_id::text = lower(p ->> 'branch_id') AND o.method = p ->> 'method' AND o.machine_id = m.id), 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: machine_above_open' USING ERRCODE = '55000';
  END IF;
  v_id := public.gateway_settlement_record(p_key, p);
  INSERT INTO public.gateway_settlement_machines (tenant_id, settlement_id, machine_id) VALUES (a.tenant_id, v_id, m.id) ON CONFLICT (tenant_id, settlement_id) DO NOTHING;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.gateway_settlement_record_for(text, jsonb, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.gateway_settlement_record_for(text, jsonb, uuid) TO clinic_app;
