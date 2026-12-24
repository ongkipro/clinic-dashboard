-- 0340_branch_targets: q-market
-- Target cabang (q-market-6): the owner sets one amount per branch and month; "Penjualan setelah diskon, tanpa PPN" is K3 of dashboard_kpi (0313), read from there, not
-- worked out again. The progress says what is left and how much that is per day the branch is still open this month, today included. Only the owner and the manager of
-- that branch read it; no ranking, no commission from it. A new amount replaces the old one, the old one stays; a month that is over keeps its target.
-- Rollback: the older image never calls these; the table keeps its rows.
CREATE TABLE "branch_targets" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"month" text NOT NULL,
	"amount" bigint NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"superseded_at" timestamp with time zone,
	"set_by" uuid NOT NULL,
	"set_as" text NOT NULL,
	"set_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"command_key" text NOT NULL,
	CONSTRAINT "branch_targets_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "branch_targets_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "branch_targets_check" CHECK ("branch_targets"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "branch_targets"."amount" between 1 and 1000000000000
      and "branch_targets"."month" ~ '^\d{4}-(0[1-9]|1[0-2])$' and "branch_targets"."set_as" = 'owner'
      and "branch_targets"."state" in ('active','superseded') and (("branch_targets"."state" = 'superseded') = ("branch_targets"."superseded_at" is not null)))
);
--> statement-breakpoint
ALTER TABLE "branch_targets" ADD CONSTRAINT "branch_targets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_targets" ADD CONSTRAINT "branch_targets_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_targets" ADD CONSTRAINT "branch_targets_set_by_fk" FOREIGN KEY ("tenant_id","set_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "branch_targets_one_active" ON "branch_targets" USING btree ("tenant_id","branch_id","month") WHERE "branch_targets"."state" = 'active';--> statement-breakpoint
ALTER TABLE public.branch_targets ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY branch_targets_read ON public.branch_targets FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.stock_member_now(tenant_id) AND (public.app_acting_role() = 'owner' OR public.app_acting_role() = 'manager' AND public.app_branch_allowed(branch_id)));--> statement-breakpoint
GRANT SELECT (id, tenant_id, branch_id, month, amount, state, superseded_at, set_by, set_as, set_at, command_key) ON public.branch_targets TO clinic_app;--> statement-breakpoint
CREATE POLICY branch_targets_operator_read ON public.branch_targets FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.branch_targets', tenant_id, id));--> statement-breakpoint
GRANT SELECT (id, tenant_id, branch_id, month, amount, state, superseded_at, set_by, set_as, set_at, command_key) ON public.branch_targets TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER branch_targets_no_truncate BEFORE TRUNCATE ON public.branch_targets FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.branch_targets ENABLE ALWAYS TRIGGER branch_targets_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.branch_targets', 'tenant-ledger', 'commission', '{owner,manager}', 'branch_target_set (src/modules/commission/targets)', 'the branch the target is for (a manager reads its own branch)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.branch_targets', 'money_total');--> statement-breakpoint

CREATE FUNCTION public.branch_targets_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'branch targets are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'active' THEN
      RAISE EXCEPTION 'a branch target is set active' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'state' - 'superseded_at') IS DISTINCT FROM (to_jsonb(OLD) - 'state' - 'superseded_at')
     OR NOT (OLD.state = 'active' AND NEW.state = 'superseded' AND NEW.superseded_at IS NOT NULL) THEN
    RAISE EXCEPTION 'a branch target keeps its value; only active → superseded' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_targets_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER branch_targets_guard BEFORE INSERT OR UPDATE OR DELETE ON public.branch_targets FOR EACH ROW EXECUTE FUNCTION public.branch_targets_guard();--> statement-breakpoint
ALTER TABLE public.branch_targets ENABLE ALWAYS TRIGGER branch_targets_guard;--> statement-breakpoint

CREATE FUNCTION public.branch_target_set(p_key text, p_branch uuid, p_month text, p_amount bigint) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  t public.branch_targets;
  v_id uuid;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.tenant_actor_lock() x;
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner sets a branch target' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('configuration') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: configuration is not available now' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR coalesce(p_month, '') !~ '^\d{4}-(0[1-9]|1[0-2])$' OR coalesce(p_amount, 0) NOT BETWEEN 1 AND 1000000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch_target' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = p_branch;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO t FROM public.branch_targets x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF t.id IS NOT NULL THEN
    IF (t.branch_id, t.month, t.amount) IS DISTINCT FROM (p_branch, p_month, p_amount) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a target with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN t.id;
  END IF;
  IF p_month < to_char(clock_timestamp() AT TIME ZONE b.timezone, 'YYYY-MM') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: month_over' USING ERRCODE = '55000';
  END IF;
  UPDATE public.branch_targets SET state = 'superseded', superseded_at = clock_timestamp() WHERE tenant_id = a.tenant_id AND branch_id = p_branch AND month = p_month AND state = 'active';
  INSERT INTO public.branch_targets (tenant_id, branch_id, month, amount, set_by, set_as, command_key) VALUES (a.tenant_id, p_branch, p_month, p_amount, a.staff_id, a.role, p_key) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'branch_target', v_id, 'success', 'branch_target_set');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_target_set(text, uuid, text, bigint) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_target_set(text, uuid, text, bigint) TO clinic_app;--> statement-breakpoint

-- Days in [p_from, p_to] with opening hours and no closure for the whole day; a day closed for some hours still counts. NULL: the branch has no opening hours yet.
CREATE FUNCTION public.branch_open_days(p_tenant uuid, p_branch uuid, p_from date, p_to date) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.branch_hours h WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch) THEN
    (SELECT count(*)::int FROM generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d
      WHERE EXISTS (SELECT 1 FROM public.branch_hours h WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch AND h.weekday = extract(dow FROM d))
        AND NOT EXISTS (SELECT 1 FROM public.branch_closures c WHERE c.tenant_id = p_tenant AND c.branch_id = p_branch AND c.closed_on = d::date AND c.from_time IS NULL)) END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_open_days(uuid, uuid, date, date) FROM PUBLIC;--> statement-breakpoint

-- One row per branch the reader may see: the owner all or one, a manager the active branch. `actual` is K3 as dashboard_kpi gives it to this same reader.
CREATE FUNCTION public.branch_target_progress(p_month text DEFAULT NULL, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','manager'], p_branch);
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
  v_month text := coalesce(p_month, to_char(clock_timestamp() AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM'));
  v_from date;
  v_to date;
  k jsonb := '{}';
BEGIN
  IF v_month !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  v_from := to_date(v_month || '-01', 'YYYY-MM-DD');
  v_to := (v_from + interval '1 month' - interval '1 day')::date;
  IF v_from <= v_today THEN
    k := public.dashboard_kpi('k3', v_from, least(v_to, v_today), a.branch_id, false) -> 'by_branch';
  END IF;
  RETURN jsonb_build_object('month', v_month, 'can_set', a.role = 'owner' AND v_to >= v_today, 'over', v_to < v_today, 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('branch_id', x.id, 'name', x.name, 'target', x.amount, 'actual', x.actual, 'remaining', greatest(0, x.amount - x.actual), 'days_left', x.days,
             -- rounded up, so the days together reach the target
             'per_day', CASE WHEN x.amount > x.actual AND x.days > 0 THEN ceil((x.amount - x.actual)::numeric / x.days)::bigint END) ORDER BY x.name, x.id)
      FROM (SELECT b.id, b.name, t.amount, coalesce((SELECT sum(e.value::bigint) FROM jsonb_each_text(coalesce(k -> b.id::text, '{}'::jsonb)) e), 0)::bigint AS actual,
                   CASE WHEN v_to >= v_today THEN public.branch_open_days(b.tenant_id, b.id, greatest(v_from, v_today), v_to) ELSE 0 END AS days
              FROM public.branches b LEFT JOIN public.branch_targets t ON t.tenant_id = b.tenant_id AND t.branch_id = b.id AND t.month = v_month AND t.state = 'active'
             WHERE b.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR b.id = a.branch_id)) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_target_progress(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_target_progress(text, uuid) TO clinic_app;
