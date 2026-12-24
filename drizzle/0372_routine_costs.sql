-- 0372_routine_costs: x-b-management
-- Biaya Rutin and Uang Keluar 30 Hari (management feature 2 of 24 December). R3 money, REVIEW_REQUIRED.
-- A routine cost says which cost comes back every month: category, branch, usual amount, day of the month, first and optional last month. It books nothing. A person
-- confirms one month with the amount that was paid; expense_record (0100) books it as every other expense, with its receipt, petty cash and supplier rules. One month
-- counts once: routine_cost_months has one row per cost, month and attempt, and a second attempt exists only after the expense of the first was reversed.
-- cash_out_read lists what goes out up to 30 days ahead: open routine months, open supplier invoices by due date, approved and unpaid commission batches, and the last
-- typed bank balances. No income is forecast and no wage is worked out. Expand only: two tables, ten functions; nothing is replaced.
-- Rollback: the older image never calls them; expenses that were booked stay ordinary expenses.
CREATE TABLE public.routine_costs (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	category_id uuid NOT NULL,
	name text NOT NULL,
	amount bigint NOT NULL,
	day_of_month smallint NOT NULL,
	first_month text NOT NULL,
	last_month text,
	version integer DEFAULT 1 NOT NULL,
	command_key text NOT NULL,
	created_by uuid NOT NULL,
	created_as text NOT NULL,
	created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	updated_by uuid NOT NULL,
	updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT routine_costs_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT routine_costs_command_key UNIQUE (tenant_id, command_key),
	CONSTRAINT routine_costs_check CHECK (length(btrim(name)) BETWEEN 3 AND 120 AND amount BETWEEN 1 AND 1000000000000 AND day_of_month BETWEEN 1 AND 31 AND version >= 1
      AND first_month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' AND (last_month IS NULL OR last_month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$')
      AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND created_as IN ('owner','finance','manager')),
	CONSTRAINT routine_costs_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT routine_costs_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
	CONSTRAINT routine_costs_category_fk FOREIGN KEY (tenant_id, category_id) REFERENCES public.expense_categories(tenant_id, id) ON DELETE restrict,
	CONSTRAINT routine_costs_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT routine_costs_updated_by_fk FOREIGN KEY (tenant_id, updated_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE TABLE public.routine_cost_months (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	cost_id uuid NOT NULL,
	month text NOT NULL,
	attempt smallint NOT NULL,
	expense_id uuid,
	skip_reason text,
	command_key text NOT NULL,
	recorded_by uuid NOT NULL,
	recorded_as text NOT NULL,
	recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT routine_cost_months_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT routine_cost_months_once_key UNIQUE (tenant_id, cost_id, month, attempt),
	CONSTRAINT routine_cost_months_expense_key UNIQUE (tenant_id, expense_id),
	CONSTRAINT routine_cost_months_command_key UNIQUE (tenant_id, command_key),
	CONSTRAINT routine_cost_months_check CHECK (month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' AND attempt BETWEEN 1 AND 100 AND num_nonnulls(expense_id, skip_reason) = 1
      AND (skip_reason IS NULL OR length(btrim(skip_reason)) BETWEEN 3 AND 200) AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND recorded_as IN ('owner','finance','manager')),
	CONSTRAINT routine_cost_months_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT routine_cost_months_cost_fk FOREIGN KEY (tenant_id, cost_id) REFERENCES public.routine_costs(tenant_id, id) ON DELETE restrict,
	CONSTRAINT routine_cost_months_expense_fk FOREIGN KEY (tenant_id, expense_id) REFERENCES public.expenses(tenant_id, id) ON DELETE restrict,
	CONSTRAINT routine_cost_months_recorded_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX routine_costs_branch_idx ON public.routine_costs USING btree (tenant_id, branch_id);--> statement-breakpoint
-- No grant and no policy: only the functions below read and write them.
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.routine_costs', 'tenant-shared', 'cashier', '{}', 'routine_cost_save (src/modules/expenses)', 'the branch of the cost'),
  ('public.routine_cost_months', 'tenant-shared', 'cashier', '{}', 'routine_cost_confirm, routine_cost_skip (src/modules/expenses)', 'the branch of the cost');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.routine_costs', 'never'), ('public.routine_cost_months', 'never');--> statement-breakpoint
ALTER TABLE public.routine_costs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.routine_cost_months ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER routine_costs_no_truncate BEFORE TRUNCATE ON public.routine_costs FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.routine_costs ENABLE ALWAYS TRIGGER routine_costs_no_truncate;--> statement-breakpoint
CREATE TRIGGER routine_cost_months_no_truncate BEFORE TRUNCATE ON public.routine_cost_months FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.routine_cost_months ENABLE ALWAYS TRIGGER routine_cost_months_no_truncate;--> statement-breakpoint

-- A cost keeps its branch and its first month and is never deleted (it gets a last month); what happened to a month is never changed.
CREATE FUNCTION public.routine_costs_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' OR TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'routine_cost_months' THEN
    RAISE EXCEPTION '% rows are never changed or deleted', TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND to_jsonb(NEW) - ARRAY['category_id','name','amount','day_of_month','last_month','version','updated_by','updated_at']
       IS DISTINCT FROM to_jsonb(OLD) - ARRAY['category_id','name','amount','day_of_month','last_month','version','updated_by','updated_at'] THEN
    RAISE EXCEPTION 'a routine cost keeps its branch and first month' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.routine_costs_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER routine_costs_guard BEFORE INSERT OR UPDATE OR DELETE ON public.routine_costs FOR EACH ROW EXECUTE FUNCTION public.routine_costs_guard();--> statement-breakpoint
ALTER TABLE public.routine_costs ENABLE ALWAYS TRIGGER routine_costs_guard;--> statement-breakpoint
CREATE TRIGGER routine_cost_months_guard BEFORE INSERT OR UPDATE OR DELETE ON public.routine_cost_months FOR EACH ROW EXECUTE FUNCTION public.routine_costs_guard();--> statement-breakpoint
ALTER TABLE public.routine_cost_months ENABLE ALWAYS TRIGGER routine_cost_months_guard;--> statement-breakpoint

-- The due day of a month; a month that is shorter ends on its last day.
CREATE FUNCTION public.routine_due_on(p_month text, p_day integer) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT least(make_date(left(p_month, 4)::int, right(p_month, 2)::int, 1) + (p_day - 1), (make_date(left(p_month, 4)::int, right(p_month, 2)::int, 1) + interval '1 month - 1 day')::date)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.routine_due_on(text, integer) FROM PUBLIC;--> statement-breakpoint

-- The months of a cost that wait for a person, up to p_until: not skipped, and without an expense that still stands.
CREATE FUNCTION public.routine_open_months(p_tenant uuid, p_cost uuid, p_until date) RETURNS TABLE (month text, due_on date)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.month, public.routine_due_on(m.month, c.day_of_month)
    FROM public.routine_costs c
    CROSS JOIN LATERAL (SELECT to_char(g, 'YYYY-MM') AS month FROM generate_series(to_date(c.first_month || '-01', 'YYYY-MM-DD')::timestamp,
                          least(p_until, CASE WHEN c.last_month IS NULL THEN p_until ELSE to_date(c.last_month || '-01', 'YYYY-MM-DD') END)::timestamp, interval '1 month') g) m
   WHERE c.tenant_id = p_tenant AND c.id = p_cost AND public.routine_due_on(m.month, c.day_of_month) <= p_until
     AND NOT EXISTS (SELECT 1 FROM public.routine_cost_months x LEFT JOIN public.expenses e ON e.tenant_id = x.tenant_id AND e.id = x.expense_id
                      WHERE x.tenant_id = c.tenant_id AND x.cost_id = c.id AND x.month = m.month AND (x.skip_reason IS NOT NULL OR e.state = 'recorded'))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.routine_open_months(uuid, uuid, date) FROM PUBLIC;--> statement-breakpoint

-- Add or change a routine cost: owner and finance at any branch, a manager at the active one (as expense_record).
-- p: {category_id, name, amount, day, last_month?} with first_month for a new one, {id, version} for a change.
CREATE FUNCTION public.routine_cost_save(p_key text, p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.payables_actor(ARRAY['owner','finance','manager'], p_branch);
  c public.routine_costs;
  v_id uuid;
  v_first text;
  v_last text := nullif(p ->> 'last_month', '');
  v_now date := date_trunc('month', public.safety_today(a.tenant_id, a.branch_id))::date;
BEGIN
  SELECT x.id INTO v_id FROM public.routine_costs x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'id' - 'version' - 'category_id' - 'name' - 'amount' - 'day' - 'first_month' - 'last_month' <> '{}'::jsonb
     OR length(btrim(coalesce(p ->> 'name', ''))) NOT BETWEEN 3 AND 120 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: name' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^\d{1,13}$' OR (p ->> 'amount')::bigint NOT BETWEEN 1 AND 1000000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: amount' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p -> 'day') IS DISTINCT FROM 'number' OR (p ->> 'day') !~ '^\d{1,2}$' OR (p ->> 'day')::int NOT BETWEEN 1 AND 31 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: day' USING ERRCODE = '22023';
  END IF;
  IF p ? 'id' THEN
    SELECT x.* INTO c FROM public.routine_costs x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id::text = p ->> 'id' FOR UPDATE;
    IF c.id IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: routine cost not found' USING ERRCODE = 'P0002';
    END IF;
    IF c.version::text IS DISTINCT FROM p ->> 'version' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: routine_changed' USING ERRCODE = '55000';
    END IF;
    v_first := c.first_month;
  ELSE
    v_first := p ->> 'first_month';
    -- last month at the earliest: older costs are ordinary expenses with their own dates
    IF coalesce(v_first, '') !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' OR to_date(v_first || '-01', 'YYYY-MM-DD') NOT BETWEEN (v_now - interval '1 month')::date AND (v_now + interval '12 months')::date THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: first_month' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- the month before the first one stops a cost that was a mistake
  IF v_last IS NOT NULL AND (v_last !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' OR v_last < to_char(to_date(v_first || '-01', 'YYYY-MM-DD') - 1, 'YYYY-MM')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: last_month' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.expense_categories x WHERE x.tenant_id = a.tenant_id AND x.id::text = p ->> 'category_id' AND (x.active OR x.id = c.category_id)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: category not found' USING ERRCODE = 'P0002';
  END IF;
  IF c.id IS NULL THEN
    INSERT INTO public.routine_costs (tenant_id, branch_id, category_id, name, amount, day_of_month, first_month, last_month, command_key, created_by, created_as, updated_by)
    VALUES (a.tenant_id, a.branch_id, (p ->> 'category_id')::uuid, btrim(p ->> 'name'), (p ->> 'amount')::bigint, (p ->> 'day')::smallint, v_first, v_last, p_key, a.staff_id, a.role, a.staff_id)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.routine_costs SET category_id = (p ->> 'category_id')::uuid, name = btrim(p ->> 'name'), amount = (p ->> 'amount')::bigint, day_of_month = (p ->> 'day')::smallint,
           last_month = v_last, version = version + 1, updated_by = a.staff_id, updated_at = clock_timestamp()
     WHERE tenant_id = a.tenant_id AND id = c.id;
    v_id := c.id;
  END IF;
  PERFORM public.audit_append('settings_change', 'routine_cost', v_id, 'success', 'routine_cost_saved');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.routine_cost_save(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.routine_cost_save(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- One open month of a cost of this branch, locked; from seven days before its due day. Returns the attempt it will be.
CREATE FUNCTION public.routine_month_take(p_tenant uuid, p_branch uuid, p_cost uuid, p_month text) RETURNS smallint
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.routine_costs;
  v_today date := public.safety_today(p_tenant, p_branch);
BEGIN
  SELECT x.* INTO c FROM public.routine_costs x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.id = p_cost FOR UPDATE;
  IF c.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: routine cost not found' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(p_month, '') !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' OR p_month < c.first_month OR p_month > c.last_month THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: month' USING ERRCODE = '22023';
  END IF;
  IF public.routine_due_on(p_month, c.day_of_month) > v_today + 7 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: month_early' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.routine_open_months(p_tenant, c.id, v_today + 7) m WHERE m.month = p_month) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: month_done' USING ERRCODE = '55000';
  END IF;
  RETURN (SELECT count(*) + 1 FROM public.routine_cost_months x WHERE x.tenant_id = p_tenant AND x.cost_id = c.id AND x.month = p_month);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.routine_month_take(uuid, uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint

-- Catat Biaya of one month: expense_record books it with the category of the cost and the amount the person typed; every rule of an expense holds. p: as expense_record
-- without category_id. Returns the expense.
CREATE FUNCTION public.routine_cost_confirm(p_key text, p_branch uuid, p_cost uuid, p_month text, p jsonb, p_receipt bytea DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.payables_actor(ARRAY['owner','finance','manager'], p_branch);
  v_expense uuid;
  v_attempt smallint;
BEGIN
  SELECT x.expense_id INTO v_expense FROM public.routine_cost_months x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_expense IS NOT NULL THEN
    RETURN v_expense;
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p ? 'category_id' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: expense' USING ERRCODE = '22023';
  END IF;
  v_attempt := public.routine_month_take(a.tenant_id, a.branch_id, p_cost, p_month);
  v_expense := public.expense_record(encode(sha256(convert_to('routine:' || p_key, 'UTF8')), 'hex'), a.branch_id,
    p || jsonb_build_object('category_id', (SELECT c.category_id FROM public.routine_costs c WHERE c.tenant_id = a.tenant_id AND c.id = p_cost)), p_receipt);
  INSERT INTO public.routine_cost_months (tenant_id, cost_id, month, attempt, expense_id, command_key, recorded_by, recorded_as)
  VALUES (a.tenant_id, p_cost, p_month, v_attempt, v_expense, p_key, a.staff_id, a.role);
  RETURN v_expense;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.routine_cost_confirm(text, uuid, uuid, text, jsonb, bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.routine_cost_confirm(text, uuid, uuid, text, jsonb, bytea) TO clinic_app;--> statement-breakpoint

-- This month has no cost, or it was already recorded as an ordinary expense: with a reason, and it no longer waits.
CREATE FUNCTION public.routine_cost_skip(p_key text, p_branch uuid, p_cost uuid, p_month text, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.payables_actor(ARRAY['owner','finance','manager'], p_branch);
  v_id uuid;
  v_attempt smallint;
BEGIN
  SELECT x.id INTO v_id FROM public.routine_cost_months x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  v_attempt := public.routine_month_take(a.tenant_id, a.branch_id, p_cost, p_month);
  INSERT INTO public.routine_cost_months (tenant_id, cost_id, month, attempt, skip_reason, command_key, recorded_by, recorded_as)
  VALUES (a.tenant_id, p_cost, p_month, v_attempt, btrim(p_reason), p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'routine_cost', p_cost, 'success', 'routine_cost_skipped');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.routine_cost_skip(text, uuid, uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.routine_cost_skip(text, uuid, uuid, text, text) TO clinic_app;--> statement-breakpoint

-- Who reads: the rule of expense_reader (0100) without its lock, as the readers of 0365: Ringkasan Keuangan asks it too and only looks.
CREATE FUNCTION public.routine_reader(p_branch uuid, OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_branch uuid;
BEGIN
  SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, v_branch FROM public.approval_actor() a;
  IF role IS NULL OR role NOT IN ('owner','finance','auditor','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read expenses' USING ERRCODE = '42501';
  END IF;
  branch_id := p_branch;
  IF role = 'manager' THEN
    IF v_branch IS NULL OR p_branch IS NOT NULL AND p_branch <> v_branch THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: not your active branch' USING ERRCODE = '42501';
    END IF;
    branch_id := v_branch;
  ELSIF p_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = routine_reader.tenant_id AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.routine_reader(uuid) FROM PUBLIC;--> statement-breakpoint

-- The page of Biaya Rutin, for the readers of expenses (owner, finance, auditor; a manager at the active branch): every cost with its open months up to 30 days ahead
-- and what happened to its newest twelve months.
CREATE FUNCTION public.routine_costs_list(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.routine_reader(p_branch);
BEGIN
  RETURN jsonb_build_object('role', a.role, 'branch_id', a.branch_id, 'can_write', a.role IN ('owner','finance','manager'), 'today', (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date,
    'categories', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) ORDER BY c.name) FROM public.expense_categories c WHERE c.tenant_id = a.tenant_id AND c.active), '[]'::jsonb),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name) FROM public.branches b WHERE b.tenant_id = a.tenant_id AND (a.role <> 'manager' OR b.id = a.branch_id)), '[]'::jsonb),
    'costs', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'branch', jsonb_build_object('id', b.id, 'name', b.name), 'category', jsonb_build_object('id', g.id, 'name', g.name),
        'name', c.name, 'amount', c.amount, 'day', c.day_of_month, 'first_month', c.first_month, 'last_month', c.last_month, 'version', c.version, 'today', public.safety_today(c.tenant_id, c.branch_id),
        'open', coalesce((SELECT jsonb_agg(jsonb_build_object('month', m.month, 'due_on', m.due_on) ORDER BY m.month)
                           FROM public.routine_open_months(c.tenant_id, c.id, public.safety_today(c.tenant_id, c.branch_id) + 30) m), '[]'::jsonb),
        'done', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('month', x.month, 'expense_id', x.expense_id, 'amount', e.amount, 'reversed', e.state = 'reversed', 'skip_reason', x.skip_reason, 'at', x.recorded_at,
                            'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.recorded_by), 'as', x.recorded_as)) ORDER BY x.month DESC, x.attempt DESC)
                           FROM (SELECT * FROM public.routine_cost_months y WHERE y.tenant_id = c.tenant_id AND y.cost_id = c.id ORDER BY y.month DESC, y.attempt DESC LIMIT 12) x
                           LEFT JOIN public.expenses e ON e.tenant_id = x.tenant_id AND e.id = x.expense_id), '[]'::jsonb)) ORDER BY c.day_of_month, lower(c.name), c.id)
      FROM public.routine_costs c JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id JOIN public.expense_categories g ON g.tenant_id = c.tenant_id AND g.id = c.category_id
     WHERE c.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR c.branch_id = a.branch_id)), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.routine_costs_list(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.routine_costs_list(uuid) TO clinic_app;--> statement-breakpoint

-- Uang Keluar 30 Hari: what is known to go out until 30 days from today, late ones included, one row each. Commission and bank balances are clinic-wide, so they are
-- null for one branch and for a manager. The bank balance is the last month-end balance a person typed (0273), never read from a bank.
CREATE FUNCTION public.cash_out_read(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.routine_reader(p_branch);
  v_today date := CASE WHEN a.branch_id IS NULL THEN (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date ELSE public.safety_today(a.tenant_id, a.branch_id) END;
BEGIN
  RETURN jsonb_build_object('role', a.role, 'branch_id', a.branch_id, 'today', v_today, 'until', v_today + 30,
    'routine', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'branch', b.name, 'month', m.month, 'due_on', m.due_on, 'amount', c.amount) ORDER BY m.due_on, c.name, c.id)
        FROM public.routine_costs c JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id CROSS JOIN LATERAL public.routine_open_months(c.tenant_id, c.id, v_today + 30) m
       WHERE c.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR c.branch_id = a.branch_id)), '[]'::jsonb),
    'invoices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'name', s.name, 'number', i.number, 'branch', b.name, 'due_on', i.due_date, 'amount', i.total - i.paid_amount - i.credited_amount) ORDER BY i.due_date, i.id)
        FROM public.supplier_invoices i JOIN public.suppliers s ON s.tenant_id = i.tenant_id AND s.id = i.supplier_id JOIN public.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id
       WHERE i.tenant_id = a.tenant_id AND i.state = 'open' AND (a.branch_id IS NULL OR i.branch_id = a.branch_id) AND i.due_date::date <= v_today + 30), '[]'::jsonb),
    'commission', CASE WHEN a.branch_id IS NULL THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'period', p.period_key, 'due_on', p.pay_on,
          'amount', (SELECT coalesce(sum(l.net_payable), 0) FROM public.payout_batch_lines l WHERE l.tenant_id = p.tenant_id AND l.batch_id = p.id)) ORDER BY p.pay_on, p.period_key)
        FROM public.payout_batches p WHERE p.tenant_id = a.tenant_id AND p.state = 'approved' AND (p.pay_on IS NULL OR p.pay_on <= v_today + 30)), '[]'::jsonb) END,
    'bank', CASE WHEN a.branch_id IS NULL THEN (SELECT jsonb_build_object('accounts', count(*), 'typed', count(t.balance), 'balance', sum(t.balance), 'oldest', min(t.month), 'newest', max(t.month))
        FROM public.bank_accounts x LEFT JOIN LATERAL (SELECT y.balance, y.month FROM public.bank_statement_balances y WHERE y.tenant_id = x.tenant_id AND y.account_id = x.id ORDER BY y.month DESC, y.seq DESC LIMIT 1) t ON true
       WHERE x.tenant_id = a.tenant_id AND x.closed_at IS NULL) END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_out_read(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cash_out_read(uuid) TO clinic_app;
