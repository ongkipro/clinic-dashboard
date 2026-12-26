-- 0349_income_tax_proposal: q-tax
-- T1, T1b (DECIDED-q-tax.md; PMK 168/2023 Pasal 12, 15, 16; UU PPh Pasal 17(1)a): PPh 21 on commission.
-- - For somebody who is not an employee the app proposes the tax: Pasal 17 on half of the gross of the month (every payment of that month together, never
--   the year). Finance may raise the gross (what the patient paid for the doctor) and may type another tax; base, proposal and rule stay with the batch.
-- - Working status 'company' (paid through an own PT or CV): no proposal. Employees: no proposal, the payroll person knows the amount.
-- - Rates are rows with a start date (income_tax_rates): a new rule is a new set, old batches keep theirs.
-- - payout_tax_corrections: a wrong amount on a paid batch is corrected by an entry (who, why, how the difference was settled), posted to Utang PPh 21.
-- - commission_tax_due: what was withheld for the month before, until the return is due (15th and 20th, moved past a weekend).
-- Expand only. Nothing changes for a batch already paid. REVIEW_REQUIRED (R3, money and tax).
CREATE TABLE "income_tax_rates" (
	"rule_version" text NOT NULL,
	"effective_from" date NOT NULL,
	"percent" integer NOT NULL,
	"up_to" bigint,
	"base_percent" integer NOT NULL,
	"source" text NOT NULL,
	CONSTRAINT "income_tax_rates_pk" PRIMARY KEY("rule_version","percent"),
	CONSTRAINT "income_tax_rates_check" CHECK ("income_tax_rates"."percent" between 1 and 100 and "income_tax_rates"."base_percent" between 1 and 100 and ("income_tax_rates"."up_to" is null or "income_tax_rates"."up_to" > 0) and length("income_tax_rates"."source") between 3 and 300)
);--> statement-breakpoint
INSERT INTO public.income_tax_rates (rule_version, effective_from, percent, up_to, base_percent, source)
SELECT 'PMK168-2023', DATE '2024-01-01', x.p, x.u, 50, 'PMK 168/2023 Pasal 12(2), 15, 16(2)-(3); UU PPh Pasal 17(1)a' FROM (VALUES (5, 60000000::bigint), (15, 250000000), (25, 500000000), (30, 5000000000), (35, NULL)) x(p, u);--> statement-breakpoint
ALTER TABLE public.income_tax_rates ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY income_tax_rates_read ON public.income_tax_rates FOR SELECT TO clinic_app USING (public.app_tenant_id() IS NOT NULL);--> statement-breakpoint
GRANT SELECT ON public.income_tax_rates TO clinic_app;--> statement-breakpoint
CREATE TRIGGER income_tax_rates_immutable BEFORE UPDATE OR DELETE ON public.income_tax_rates FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.income_tax_rates ENABLE ALWAYS TRIGGER income_tax_rates_immutable;--> statement-breakpoint
CREATE TRIGGER income_tax_rates_no_truncate BEFORE TRUNCATE ON public.income_tax_rates FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.income_tax_rates ENABLE ALWAYS TRIGGER income_tax_rates_no_truncate;--> statement-breakpoint
ALTER TABLE public.staff_employments DROP CONSTRAINT staff_employments_check;--> statement-breakpoint
-- widened: 'company' (paid through an own PT or CV; the invoice of that company is outside PPh 21)
ALTER TABLE public.staff_employments ADD CONSTRAINT staff_employments_check CHECK (status IN ('permanent','non_permanent','independent','company') AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$');--> statement-breakpoint
-- staff_employment_set (from 0278): the new status
CREATE OR REPLACE FUNCTION public.staff_employment_set(p_key text, p_staff uuid, p_status text, p_from date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.tenant_actor_lock();
  v_id uuid;
BEGIN
  IF a.role NOT IN ('owner','admin_pusat') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not record a working status' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = p_staff) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.staff_admin_may_touch(a.tenant_id, a.role, p_staff) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: this staff member is managed by the owner' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR coalesce(p_status, '') NOT IN ('permanent','non_permanent','independent','company') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: employment_status' USING ERRCODE = '22023';
  END IF;
  IF p_from IS NULL OR p_from < DATE '1980-01-01' OR p_from > public.tax_local_date(a.tenant_id, clock_timestamp(), NULL) + 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: employment_from' USING ERRCODE = '22023';
  END IF;
  SELECT e.id INTO v_id FROM public.staff_employments e WHERE e.tenant_id = a.tenant_id AND e.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id; -- replay
  END IF;
  INSERT INTO public.staff_employments (tenant_id, staff_id, status, effective_from, recorded_by, command_key) VALUES (a.tenant_id, p_staff, p_status, p_from, a.staff_id, p_key) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'staff_employment', v_id, 'success', 'staff_employment_set');
  RETURN v_id;
END
$function$;--> statement-breakpoint
ALTER TABLE public.payout_batch_taxes ADD COLUMN "employment" text, ADD COLUMN "tax_base" bigint, ADD COLUMN "proposed" bigint, ADD COLUMN "rule_version" text, ADD COLUMN "tax_month" text;--> statement-breakpoint
ALTER TABLE public.payout_batch_taxes ADD CONSTRAINT payout_batch_taxes_basis_check CHECK (("payout_batch_taxes"."tax_base" is null) = ("payout_batch_taxes"."proposed" is null) and ("payout_batch_taxes"."tax_base" is null) = ("payout_batch_taxes"."rule_version" is null)
      and ("payout_batch_taxes"."tax_base" is null or "payout_batch_taxes"."employment" = 'independent' and "payout_batch_taxes"."tax_base" between 0 and 1000000000000 and "payout_batch_taxes"."proposed" between 0 and "payout_batch_taxes"."tax_base")
      and ("payout_batch_taxes"."tax_month" is null or "payout_batch_taxes"."tax_month" ~ '^\d{4}-(0[1-9]|1[0-2])$'));--> statement-breakpoint
GRANT SELECT (employment, rule_version, tax_month) ON public.payout_batch_taxes TO clinic_operator;--> statement-breakpoint
CREATE TABLE "payout_tax_corrections" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"seq" bigint NOT NULL GENERATED ALWAYS AS IDENTITY,
	"tenant_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"withheld_after" bigint NOT NULL,
	"method" text NOT NULL,
	"reason" text NOT NULL,
	"corrected_by" uuid NOT NULL,
	"corrected_as" text NOT NULL,
	"corrected_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"command_key" text NOT NULL,
	CONSTRAINT "payout_tax_corrections_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "payout_tax_corrections_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "payout_tax_corrections_check" CHECK ("payout_tax_corrections"."amount" <> 0 and "payout_tax_corrections"."withheld_after" between 0 and 1000000000000 and "payout_tax_corrections"."withheld_after" >= "payout_tax_corrections"."amount"
      and "payout_tax_corrections"."method" in ('transfer','petty_cash','salary','clinic') and ("payout_tax_corrections"."method" <> 'clinic' or "payout_tax_corrections"."amount" > 0)
      and length("payout_tax_corrections"."reason") between 3 and 300 and "payout_tax_corrections"."corrected_as" = 'finance' and "payout_tax_corrections"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);--> statement-breakpoint
ALTER TABLE "payout_tax_corrections" ADD CONSTRAINT "payout_tax_corrections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_tax_corrections" ADD CONSTRAINT "payout_tax_corrections_line_fk" FOREIGN KEY ("tenant_id","batch_id","staff_id") REFERENCES "public"."payout_batch_lines"("tenant_id","batch_id","staff_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_tax_corrections" ADD CONSTRAINT "payout_tax_corrections_by_fk" FOREIGN KEY ("tenant_id","corrected_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payout_tax_corrections_batch_idx" ON "payout_tax_corrections" USING btree ("tenant_id","batch_id","staff_id","seq");--> statement-breakpoint
ALTER TABLE public.payout_tax_corrections ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY payout_tax_corrections_read ON public.payout_tax_corrections FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.commission_readable(tenant_id, staff_id));--> statement-breakpoint
CREATE POLICY payout_tax_corrections_operator_read ON public.payout_tax_corrections FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.payout_tax_corrections', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.payout_tax_corrections TO clinic_app;--> statement-breakpoint
GRANT SELECT (id, seq, tenant_id, batch_id, staff_id, method, corrected_by, corrected_as, corrected_at) ON public.payout_tax_corrections TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER payout_tax_corrections_insert_only BEFORE UPDATE OR DELETE ON public.payout_tax_corrections FOR EACH ROW EXECUTE FUNCTION public.commission_insert_only();--> statement-breakpoint
ALTER TABLE public.payout_tax_corrections ENABLE ALWAYS TRIGGER payout_tax_corrections_insert_only;--> statement-breakpoint
CREATE TRIGGER payout_tax_corrections_no_truncate BEFORE TRUNCATE ON public.payout_tax_corrections FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.payout_tax_corrections ENABLE ALWAYS TRIGGER payout_tax_corrections_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.income_tax_rates', 'platform', 'commission', '{owner,finance,auditor}', 'migrations (one set of rows per tax rule and start date)', 'none'),
  ('public.payout_tax_corrections', 'tenant-ledger', 'commission', '{owner,finance,auditor,manager,bc,doctor,nurse,therapist,fo_cashier,central_cs,pharmacist}', 'commission_tax_correct (0349)', 'none (tenant-wide; the recipient reads its own rows)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.payout_tax_corrections', 'personal');--> statement-breakpoint
-- The tax on a gross of one month: the rates in force on that day over base_percent of it, step by step, whole rupiah.
CREATE FUNCTION public.income_tax_on(p_gross bigint, p_on date) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH r AS (
    SELECT x.percent, x.up_to, div(p_gross::numeric * x.base_percent, 100) AS base, coalesce(lag(x.up_to) OVER (ORDER BY x.percent), 0) AS low FROM public.income_tax_rates x
     WHERE x.rule_version = (SELECT y.rule_version FROM public.income_tax_rates y WHERE y.effective_from <= p_on ORDER BY y.effective_from DESC, y.rule_version DESC LIMIT 1))
  SELECT coalesce(div(sum((least(r.base, coalesce(r.up_to, r.base)) - r.low) * r.percent), 100), 0)::bigint FROM r WHERE r.base > r.low
$$;--> statement-breakpoint
-- The tax month of a batch: the month it was approved in (approval comes before the payment). NULL while it waits.
CREATE FUNCTION public.payout_tax_month(p_tenant uuid, p_batch uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT to_char(public.tax_local_date(p_tenant, ap.decided_at, NULL), 'YYYY-MM') FROM public.payout_batches b JOIN public.approvals ap ON ap.tenant_id = b.tenant_id AND ap.id = b.approval_id AND ap.state = 'approved'
   WHERE b.tenant_id = p_tenant AND b.id = p_batch
$$;--> statement-breakpoint
-- One row per person of a batch: status, commission earned (less corrections made before the payment, not less an old debt), and the gross of earlier
-- payments of the same tax month.
CREATE FUNCTION public.payout_tax_people(p_tenant uuid, p_batch uuid) RETURNS TABLE(staff_id uuid, employment text, earned bigint, net bigint, gross_before bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT l.staff_id, public.staff_employment_at(l.tenant_id, l.staff_id, public.tax_local_date(l.tenant_id, b.period_end, NULL) - 1, coalesce(b.paid_at, clock_timestamp())), l.gross - coalesce(l.lowered, 0), l.net_payable,
         coalesce((SELECT sum(x.tax_base) FROM public.payout_batch_taxes x WHERE x.tenant_id = l.tenant_id AND x.staff_id = l.staff_id AND x.batch_id <> l.batch_id AND x.tax_month = public.payout_tax_month(p_tenant, p_batch)), 0)::bigint
    FROM public.payout_batch_lines l JOIN public.payout_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id WHERE l.tenant_id = p_tenant AND l.batch_id = p_batch
$$;--> statement-breakpoint
-- What the payment page needs to show a proposal and its calculation (owner, finance, auditor; an approved batch while tax is recorded).
CREATE FUNCTION public.commission_tax_sheet(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_reader();
  b public.payout_batches;
  v_month text;
  v_on date;
BEGIN
  IF a.role NOT IN ('owner','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read commission batches' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch AND x.state = 'approved';
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  v_month := public.payout_tax_month(a.tenant_id, b.id);
  v_on := (v_month || '-01')::date;
  RETURN jsonb_build_object('month', v_month, 'approved_on', (SELECT public.tax_local_date(a.tenant_id, ap.decided_at, NULL) FROM public.approvals ap WHERE ap.tenant_id = a.tenant_id AND ap.id = b.approval_id),
    'rule', (SELECT jsonb_build_object('version', r.rule_version, 'from', min(r.effective_from), 'base_percent', min(r.base_percent), 'source', min(r.source), 'steps', jsonb_agg(jsonb_build_object('percent', r.percent, 'up_to', r.up_to) ORDER BY r.percent))
               FROM public.income_tax_rates r WHERE r.rule_version = (SELECT y.rule_version FROM public.income_tax_rates y WHERE y.effective_from <= v_on ORDER BY y.effective_from DESC, y.rule_version DESC LIMIT 1) GROUP BY r.rule_version),
    'people', coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', p.staff_id, 'staff', s.display_name, 'employment', p.employment, 'earned', p.earned, 'net', p.net, 'gross_before', p.gross_before,
                'proposed', CASE WHEN p.employment = 'independent' THEN public.income_tax_on(p.gross_before + p.earned, v_on) - public.income_tax_on(p.gross_before, v_on) END) ORDER BY s.display_name, p.staff_id)
              FROM public.payout_tax_people(a.tenant_id, b.id) p JOIN public.staff s ON s.tenant_id = a.tenant_id AND s.id = p.staff_id WHERE p.net > 0 OR p.employment = 'independent' AND p.earned > 0), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- commission_batch_pay (from 0322) with the gross per person; the version without it stays for a server of the release before
CREATE OR REPLACE FUNCTION public.commission_batch_pay(p_batch uuid, p_method text, p_taxes jsonb, p_bases jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_batch_actor(ARRAY['finance']);
  b public.payout_batches;
  v_taxes jsonb := coalesce(p_taxes, '{}'::jsonb);
  v_bases jsonb := coalesce(p_bases, '{}'::jsonb);
  v_month text;
BEGIN
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(v_taxes) <> 'object' OR jsonb_typeof(v_bases) <> 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_amount' USING ERRCODE = '22023';
  END IF;
  IF b.state = 'approved' THEN
    PERFORM public.feature_gate_lock('commission_tax_withheld');
    IF public.feature_gate_open('commission_tax_withheld') THEN
      IF EXISTS (SELECT 1 FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.net_payable > 0 AND NOT v_taxes ? l.staff_id::text) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_missing' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_each_text(v_taxes) t LEFT JOIN public.payout_batch_lines l ON l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.staff_id::text = t.key AND l.net_payable > 0
                  WHERE l.id IS NULL OR coalesce(t.value, '') !~ '^(0|[1-9][0-9]{0,12})$') THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_amount' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_each_text(v_taxes) t JOIN public.payout_batch_lines l ON l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.staff_id::text = t.key WHERE t.value::bigint > l.net_payable) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_above_pay' USING ERRCODE = '22023'; -- 0349: said by its own name, never cut
      END IF;
      -- 0349: the gross of somebody who is not an employee, never less than the commission; for anybody else there is none
      IF EXISTS (SELECT 1 FROM jsonb_each_text(v_bases) t LEFT JOIN public.payout_tax_people(b.tenant_id, b.id) p ON p.staff_id::text = t.key AND p.net > 0
                  WHERE CASE WHEN p.staff_id IS NULL OR p.employment IS DISTINCT FROM 'independent' OR coalesce(t.value, '') !~ '^(0|[1-9][0-9]{0,11})$' THEN true ELSE t.value::bigint < p.earned END) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_base' USING ERRCODE = '22023';
      END IF;
      v_month := public.payout_tax_month(b.tenant_id, b.id);
      INSERT INTO public.payout_batch_taxes (tenant_id, batch_id, staff_id, withheld, entered_by, employment, tax_month, tax_base, proposed, rule_version)
      SELECT b.tenant_id, b.id, p.staff_id, (v_taxes ->> p.staff_id::text)::bigint, a.staff_id, p.employment, v_month, z.base,
             CASE WHEN z.base IS NOT NULL THEN public.income_tax_on(p.gross_before + z.base, (v_month || '-01')::date) - public.income_tax_on(p.gross_before, (v_month || '-01')::date) END,
             CASE WHEN z.base IS NOT NULL THEN (SELECT y.rule_version FROM public.income_tax_rates y WHERE y.effective_from <= (v_month || '-01')::date ORDER BY y.effective_from DESC, y.rule_version DESC LIMIT 1) END
        FROM public.payout_tax_people(b.tenant_id, b.id) p CROSS JOIN LATERAL (SELECT CASE WHEN p.employment = 'independent' THEN coalesce((v_bases ->> p.staff_id::text)::bigint, p.earned) END AS base) z
       WHERE v_taxes ? p.staff_id::text;
    ELSIF v_taxes <> '{}'::jsonb THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tax_off' USING ERRCODE = '55000';
    END IF;
  ELSIF b.state = 'paid' THEN -- 0322: a second click is answered only for the tax that was recorded
    IF (SELECT coalesce(jsonb_object_agg(t.key, t.value), '{}'::jsonb) FROM jsonb_each_text(v_taxes) t)
         <> (SELECT coalesce(jsonb_object_agg(x.staff_id::text, x.withheld::text), '{}'::jsonb) FROM public.payout_batch_taxes x WHERE x.tenant_id = b.tenant_id AND x.batch_id = b.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_paid' USING ERRCODE = '55000';
    END IF;
  ELSIF v_taxes <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_approved' USING ERRCODE = '55000';
  END IF;
  PERFORM public.commission_batch_mark_paid(p_batch, p_method);
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_batch_pay(uuid, text, jsonb, jsonb) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_batch_pay(p_batch uuid, p_method text, p_taxes jsonb) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.commission_batch_pay(p_batch, p_method, p_taxes, NULL::jsonb)
$$;--> statement-breakpoint
-- What stands as withheld today: the amount of the payment and its corrections.
CREATE FUNCTION public.payout_tax_now(p_tenant uuid, p_batch uuid, p_staff uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (coalesce((SELECT x.withheld FROM public.payout_batch_taxes x WHERE x.tenant_id = p_tenant AND x.batch_id = p_batch AND x.staff_id = p_staff), 0)
        + coalesce((SELECT sum(c.amount) FROM public.payout_tax_corrections c WHERE c.tenant_id = p_tenant AND c.batch_id = p_batch AND c.staff_id = p_staff), 0))::bigint
$$;--> statement-breakpoint
-- The right amount of tax of one person of a paid batch. seen: the amount the page showed. method: how the difference was settled with the person, or 'clinic'
-- (the clinic pays what was withheld too little). The first amount and every entry stay.
CREATE FUNCTION public.commission_tax_correct(p_key text, p_batch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_batch_actor(ARRAY['finance']);
  b public.payout_batches;
  l public.payout_batch_lines;
  v_id uuid;
  v_now bigint;
  v_new bigint;
  v_reason text := btrim(coalesce(p ->> 'reason', ''));
BEGIN
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'staff_id' - 'withheld' - 'seen' - 'method' - 'reason' <> '{}'::jsonb
     OR coalesce(p ->> 'withheld', '') !~ '^(0|[1-9][0-9]{0,11})$' OR coalesce(p ->> 'seen', '') !~ '^(0|[1-9][0-9]{0,11})$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_right' USING ERRCODE = '22023';
  END IF;
  SELECT x.id INTO v_id FROM public.payout_tax_corrections x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id; -- replay
  END IF;
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  SELECT * INTO l FROM public.payout_batch_lines x WHERE x.tenant_id = a.tenant_id AND x.batch_id = b.id AND x.staff_id::text = p ->> 'staff_id';
  IF l.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: slip not found' USING ERRCODE = 'P0002';
  END IF;
  IF b.state <> 'paid' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tax_not_paid' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.payout_batch_taxes x WHERE x.tenant_id = b.tenant_id AND x.batch_id = b.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tax_never' USING ERRCODE = '55000'; -- paid before tax was recorded with a payment
  END IF;
  v_new := (p ->> 'withheld')::bigint;
  v_now := public.payout_tax_now(b.tenant_id, b.id, l.staff_id);
  IF v_now <> (p ->> 'seen')::bigint THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tax_changed' USING ERRCODE = '55000';
  END IF;
  IF v_new = v_now OR v_new > greatest(l.gross - coalesce(l.lowered, 0), (SELECT x.tax_base FROM public.payout_batch_taxes x WHERE x.tenant_id = b.tenant_id AND x.batch_id = b.id AND x.staff_id = l.staff_id)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_right' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p ->> 'method', '') NOT IN ('transfer','petty_cash','salary','clinic') OR p ->> 'method' = 'clinic' AND v_new < v_now THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_method' USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_reason' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.payout_tax_corrections (tenant_id, batch_id, staff_id, amount, withheld_after, method, reason, corrected_by, corrected_as, command_key)
  VALUES (b.tenant_id, b.id, l.staff_id, v_new - v_now, v_new, p ->> 'method', v_reason, a.staff_id, a.role, p_key) RETURNING id INTO v_id;
  INSERT INTO public.domain_events (tenant_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (b.tenant_id, 'CommissionTaxCorrected', 'payout_batch', b.id, jsonb_build_object('correction_id', v_id));
  PERFORM public.audit_append('money_correction', 'payout_batch', b.id, 'success', 'commission_tax_corrected');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- A correction over the branches that paid the person (or, when nothing was paid out, that owed the commission); a batch from before 0269 has no branches.
CREATE FUNCTION public.payout_tax_correction_parts(p_tenant uuid, p_id uuid DEFAULT NULL) RETURNS TABLE(id uuid, batch_id uuid, corrected_at timestamptz, method text, branch_id uuid, amount bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH c AS (SELECT * FROM public.payout_tax_corrections x WHERE x.tenant_id = p_tenant AND (p_id IS NULL OR x.id = p_id)),
  w AS (SELECT c.id AS cid, q.branch_id AS b, CASE WHEN sum(q.paid) OVER (PARTITION BY c.id) > 0 THEN q.paid ELSE q.earned END AS v
          FROM c JOIN public.payout_batch_branches q ON q.tenant_id = p_tenant AND q.batch_id = c.batch_id AND q.staff_id = c.staff_id),
  z AS (SELECT w.*, sum(w.v) OVER (PARTITION BY w.cid ORDER BY w.b) AS hi, sum(w.v) OVER (PARTITION BY w.cid) AS net FROM w WHERE w.v > 0)
  SELECT c.id, c.batch_id, c.corrected_at, c.method, z.b, CASE WHEN z.cid IS NULL THEN c.amount ELSE div(c.amount * z.hi, z.net) - div(c.amount * (z.hi - z.v), z.net) END::bigint FROM c LEFT JOIN z ON z.cid = c.id
$$;--> statement-breakpoint
-- The difference in the books: Utang PPh 21 against the money of the person, the pay, or the cost of the clinic.
CREATE FUNCTION public.ledger_rule_commission_tax(p_tenant uuid, p_id uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k record;
BEGIN
  SELECT min(x.batch_id::text)::uuid AS batch, min(x.corrected_at) AS at,
         jsonb_agg(public.jl(CASE x.method WHEN 'transfer' THEN 'bank' WHEN 'petty_cash' THEN 'petty_cash' WHEN 'salary' THEN 'wages_payable' ELSE 'commission_expense' END, x.branch_id, greatest(x.amount, 0), greatest(-x.amount, 0)) ORDER BY x.branch_id)
         || jsonb_agg(public.jl('income_tax_payable', x.branch_id, greatest(-x.amount, 0), greatest(x.amount, 0)) ORDER BY x.branch_id) AS lines
    INTO k FROM public.payout_tax_correction_parts(p_tenant, p_id) x WHERE x.amount <> 0;
  IF k.lines IS NULL THEN RETURN NULL; END IF;
  RETURN public.ledger_post(p_tenant, 'auto', 'commission_tax:' || p_id, 'CommissionTaxCorrected', 'payout_batch', k.batch, p_event, public.tax_local_date(p_tenant, k.at, NULL), k.lines, NULL, NULL, NULL);
END
$$;--> statement-breakpoint
-- ledger_post_event (from 0339): one more event
CREATE OR REPLACE FUNCTION public.ledger_post_event(p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  e public.domain_events;
  p jsonb;
BEGIN
  SELECT * INTO e FROM public.domain_events x WHERE x.id = p_event;
  IF e.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: event' USING ERRCODE = 'P0002';
  END IF;
  -- a bound caller (the consumer binds the event's tenant) may only post its own tenant's events
  IF public.app_tenant_id() IS DISTINCT FROM e.tenant_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: event of another tenant' USING ERRCODE = '42501';
  END IF;
  p := e.payload;
  RETURN CASE e.type
    WHEN 'PaymentAllocated' THEN public.ledger_rule_payment_allocated(e.tenant_id, (p ->> 'allocation_id')::uuid, e.id)
    WHEN 'TreatmentFinished' THEN public.ledger_rule_treatment_finished(e.tenant_id, (p ->> 'execution_id')::uuid, e.id)
    WHEN 'SessionRedeemed' THEN public.ledger_rule_session_redeemed(e.tenant_id, (p ->> 'session_id')::uuid, e.id)
    WHEN 'ConsultationFeeCharged' THEN public.ledger_rule_consultation_charged(e.tenant_id, (p ->> 'invoice_line_id')::uuid, e.id)
    WHEN 'MedicationDispensed' THEN public.ledger_rule_product_handed(e.tenant_id, (p ->> 'dispensing_id')::uuid, e.id) -- P03
    WHEN 'MedicineCompounded' THEN public.ledger_rule_stock(e.tenant_id, 'compounding', (p ->> 'compounding_id')::uuid, 'consume', e.id) -- 0253 (P17)
    WHEN 'StockSampled' THEN public.ledger_rule_stock(e.tenant_id, 'stock_sample', (p ->> 'sample_id')::uuid, 'waste', e.id) -- P03 (0233)
    WHEN 'ProductHandedOver' THEN public.ledger_rule_product_handed(e.tenant_id, (p ->> 'dispensing_id')::uuid, e.id)
    WHEN 'BalanceToppedUp' THEN public.ledger_rule_balance_topped_up(e.tenant_id, (p ->> 'entry_id')::uuid, e.id)
    WHEN 'BalanceMoved' THEN public.ledger_rule_balance_moved(e.tenant_id, (p ->> 'entry_id')::uuid, e.id)
    WHEN 'CommissionTaxCorrected' THEN public.ledger_rule_commission_tax(e.tenant_id, (p ->> 'correction_id')::uuid, e.id) -- 0349 (T1b)
    WHEN 'BalanceVatMoved' THEN public.ledger_rule_balance_vat(e.tenant_id, (p ->> 'move_id')::uuid, e.id) -- 0339 (T8)
    WHEN 'ReceivableCreated' THEN public.ledger_rule_receivable_created(e.tenant_id, (p ->> 'receivable_id')::uuid, e.id)
    WHEN 'ReceivableCollected' THEN public.ledger_rule_receivable_collected(e.tenant_id, (p ->> 'payment_id')::uuid, e.id)
    WHEN 'ReceivableWrittenOff' THEN public.ledger_rule_receivable_written_off(e.tenant_id, (p ->> 'write_off_id')::uuid, e.id)
    WHEN 'BookingDepositReceived' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'received', e.id)
    WHEN 'BookingDepositApplied' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'applied', e.id)
    WHEN 'BookingDepositForfeited' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'forfeited', e.id)
    WHEN 'BookingDepositRefunded' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'refunded', e.id)
    WHEN 'RefundPaid' THEN public.ledger_rule_refund_paid(e.tenant_id, (p ->> 'refund_id')::uuid, e.id)
    WHEN 'ProductReturned' THEN public.ledger_rule_product_returned(e.tenant_id, (p ->> 'refund_id')::uuid, e.id)
    WHEN 'StockConsumed' THEN public.ledger_rule_stock(e.tenant_id, 'material_consumption', (p ->> 'consumption_id')::uuid, 'consume', e.id)
    WHEN 'StockWasted' THEN coalesce(public.ledger_rule_stock(e.tenant_id, 'material_waste', (p ->> 'waste_id')::uuid, 'waste', e.id),
                                     public.ledger_rule_stock(e.tenant_id, 'material_return', (p ->> 'return_id')::uuid, 'waste', e.id))
    -- 0147 (E2-04): a pharmacy disposal, Dr waste_expense / Cr inventory at the value of its `waste` movements.
    WHEN 'StockDisposed' THEN public.ledger_rule_stock(e.tenant_id, 'stock_disposal', (p ->> 'disposal_id')::uuid, 'waste', e.id)
    -- 0150 (HYG-AUDIT-7): a receipt outside the PO path, Dr inventory / Cr grni or opening equity at its movement value.
    WHEN 'StockReceived' THEN public.ledger_rule_stock_received(e.tenant_id, (p ->> 'batch_id')::uuid, e.id)
    -- 0171 (HYG-AUDIT-21): a stock-count variance, net per count: shortage Dr waste_expense / Cr inventory, surplus the reverse.
    WHEN 'StockAdjusted' THEN public.ledger_rule_stock_adjusted(e.tenant_id, (p ->> 'count_id')::uuid, e.id)
    WHEN 'CommissionAccrued' THEN public.ledger_rule_commission(e.tenant_id, 'accrued', (p ->> 'entitlement_id')::uuid, e.id)
    WHEN 'CommissionAdjusted' THEN public.ledger_rule_commission(e.tenant_id, 'adjusted', (p ->> 'adjustment_id')::uuid, e.id)
    WHEN 'CommissionPaid' THEN public.ledger_rule_commission(e.tenant_id, 'paid', (p ->> 'batch_id')::uuid, e.id)
    WHEN 'StockTransferred' THEN public.ledger_rule_stock_transferred(e.tenant_id, (p ->> 'transfer_id')::uuid, p ->> 'state', e.id)
    WHEN 'GoodsReceived' THEN public.ledger_rule_goods_received(e.tenant_id, (p ->> 'receipt_id')::uuid, e.id)
    WHEN 'GoodsReceiptReversed' THEN public.ledger_rule_goods_receipt_reversed(e.tenant_id, (p ->> 'receipt_id')::uuid, e.id) -- N09 (0234)
    WHEN 'SupplierInvoiceRecorded' THEN public.ledger_rule_supplier_invoice(e.tenant_id, (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'ExpenseRecorded' THEN public.ledger_rule_expense(e.tenant_id, (p ->> 'expense_id')::uuid, false, e.id)
    WHEN 'ExpenseReversed' THEN public.ledger_rule_expense(e.tenant_id, (p ->> 'expense_id')::uuid, true, e.id)
    WHEN 'SupplierPaymentAllocated' THEN public.ledger_rule_supplier_payment(e.tenant_id, (p ->> 'payment_id')::uuid, (p ->> 'invoice_id')::uuid, false, e.id)
    WHEN 'SupplierPaymentReversed' THEN public.ledger_rule_supplier_payment(e.tenant_id, (p ->> 'payment_id')::uuid, NULL, true, e.id)
    WHEN 'SupplierReturned' THEN public.ledger_rule_supplier_returned(e.tenant_id, (p ->> 'return_id')::uuid, e.id)
    WHEN 'SupplierCreditApplied' THEN public.ledger_rule_supplier_credit(e.tenant_id, (p ->> 'credit_note_id')::uuid, (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'InvoiceVoided' THEN public.ledger_rule_reversal(e.tenant_id, 'InvoiceVoided', (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'SupplierInvoiceReversed' THEN public.ledger_rule_reversal(e.tenant_id, 'SupplierInvoiceReversed', (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'SupplierCreditReversed' THEN public.ledger_rule_reversal(e.tenant_id, 'SupplierCreditReversed', (p ->> 'credit_note_id')::uuid, e.id)
    WHEN 'InvoiceIssued' THEN public.ledger_wake_visit(e.tenant_id,
      (SELECT i.visit_id FROM public.invoices i WHERE i.tenant_id = e.tenant_id AND i.id = (p ->> 'invoice_id')::uuid))
    WHEN 'ApprovalDecided' THEN CASE WHEN p ->> 'approval_type' IN ('cash_shift_variance','petty_cash_variance') THEN -- P13
      CASE WHEN p ->> 'outcome' = 'approved' THEN public.ledger_rule_cash_difference(e.tenant_id, p ->> 'subject_kind', (p ->> 'subject_id')::uuid, e.id) END
      WHEN p ->> 'approval_type' = 'manual_discount' AND p ->> 'subject_kind' = 'invoice_line' THEN
      public.ledger_wake_visit(e.tenant_id, (SELECT i.visit_id FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                              WHERE l.tenant_id = e.tenant_id AND l.id = (p ->> 'subject_id')::uuid)) END
    WHEN 'OpeningImportApplied' THEN public.ledger_rule_opening_import(e.tenant_id, (p ->> 'fact_id')::uuid, e.id)
    WHEN 'OpeningImportReversed' THEN public.ledger_rule_opening_import_reversed(e.tenant_id, (p ->> 'fact_id')::uuid, e.id)
    -- 0174 (HYG-AUDIT-37): Setoran QRIS/EDC, Dr bank (received) + merchant fee expense (fee) / Cr gateway clearing (gross).
    WHEN 'GatewaySettlementReceived' THEN (SELECT public.ledger_rule_gateway_settlement(e.tenant_id, g.id, g.branch_id, g.settled_on, g.gross, g.fee, e.id)
                                             FROM public.gateway_settlements g WHERE g.tenant_id = e.tenant_id AND g.id = (p ->> 'settlement_id')::uuid)
    -- 0207: a package close that moved no money still reverses the VAT of what was never delivered.
    WHEN 'PackageExpired' THEN public.ledger_rule_package_closed(e.tenant_id, (p ->> 'package_id')::uuid, e.id)
    WHEN 'PackageCancelled' THEN public.ledger_rule_package_closed(e.tenant_id, (p ->> 'package_id')::uuid, e.id)
    -- P18: a restored package, and a counted session corrected
    WHEN 'PackageRestored' THEN public.ledger_rule_package_restored(e.tenant_id, (p ->> 'package_id')::uuid, e.id)
    WHEN 'SessionReversed' THEN public.ledger_rule_session_reversed(e.tenant_id, (p ->> 'reversal_id')::uuid, e.id)
    -- 0256 (P12)
    WHEN 'SupplierCreditWrittenOff' THEN public.ledger_rule_supplier_write_off(e.tenant_id, (p ->> 'return_id')::uuid, e.id)
    WHEN 'SupplierCreditNoteRecorded' THEN public.ledger_rule_supplier_credit_note(e.tenant_id, (p ->> 'credit_note_id')::uuid, e.id)
    WHEN 'SupplierCreditRefunded' THEN public.ledger_rule_supplier_credit_refund(e.tenant_id, (p ->> 'refund_id')::uuid, false, e.id)
    WHEN 'SupplierCreditRefundReversed' THEN public.ledger_rule_supplier_credit_refund(e.tenant_id, (p ->> 'refund_id')::uuid, true, e.id)
    WHEN 'HandoverSettled' THEN public.ledger_rule_handover_settled(e.tenant_id, (p ->> 'settlement_id')::uuid, e.id)
    WHEN 'VatInputCredited' THEN public.ledger_rule_vat_input(e.tenant_id, (p ->> 'credit_id')::uuid, e.id)
    WHEN 'CashMoved' THEN public.ledger_rule_cash_move(e.tenant_id, (p ->> 'move_id')::uuid, e.id) -- P13
    WHEN 'StaffDebtDecided' THEN public.ledger_rule_staff_debt(e.tenant_id, (p ->> 'decision_id')::uuid, e.id) -- P11
    ELSE NULL END;
END
$function$;--> statement-breakpoint
-- subledger_movements (from 0339): money of a tax correction in cash and bank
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
    FROM alloc a LEFT JOIN own o ON o.line_id = a.invoice_line_id WHERE a.vat_portion > 0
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
SELECT CASE WHEN d.refund_method = 'edc' THEN 'gateway_clearing' ELSE 'cash_bank' END, 'refund_dp', NULL,
       d.decided_at, d.branch_id, CASE d.refund_method WHEN 'cash' THEN 'cash' WHEN 'transfer' THEN 'bank' ELSE d.refund_method END, -d.amount,
       'booking_deposit', d.id, NULL, NULL, false
  FROM public.booking_deposits d WHERE g_cash AND d.tenant_id = p_tenant AND d.state = 'refunded'
UNION ALL
SELECT CASE x.dim WHEN 'paylater' THEN 'gateway_clearing' ELSE 'cash_bank' END, 'refund', NULL, r.paid_at, r.branch_id,
       x.dim, x.amount, 'refund', r.id, NULL, NULL, false
  FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id
 -- P05: a split refund leaves in two parts
 CROSS JOIN LATERAL (SELECT CASE r.paid_method WHEN 'cash' THEN 'cash' WHEN 'paylater' THEN 'paylater' ELSE 'bank' END AS dim, b.amount + CASE WHEN r.paid_method = 'split' THEN r.paid_cash ELSE 0 END AS amount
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
UPDATE public.event_consumers SET event_types = (SELECT array_agg(DISTINCT x) FROM unnest(event_types || ARRAY['CommissionTaxCorrected']) AS x) WHERE name = 'ledger.posting';--> statement-breakpoint
-- commission_batch_get (from 0278): corrections of the tax
CREATE OR REPLACE FUNCTION public.commission_batch_get(p_batch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_reader();
  b public.payout_batches;
BEGIN
  IF a.role NOT IN ('owner','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read commission batches' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('role', a.role,
    'batch', jsonb_build_object('id', b.id, 'period', b.period_key, 'period_start', b.period_start, 'period_end', b.period_end, 'closing_day', b.closing_day,
      'state', b.state, 'approval_id', b.approval_id, 'submitted_at', b.submitted_at, 'paid_at', b.paid_at, 'paid_method', b.paid_method, 'pay_on', b.pay_on,
      'submitted_by_me', b.submitted_by = a.staff_id, 'open_period', b.period_end > clock_timestamp(),
      'approval_state', (SELECT ap.state FROM public.approvals ap WHERE ap.tenant_id = b.tenant_id AND ap.id = b.approval_id)),
    -- 0278: the days it may be paid on and what was read (draft); whether tax is recorded with the payment
    'window', CASE WHEN b.state = 'draft' THEN (SELECT to_jsonb(w) FROM public.commission_pay_window(b.tenant_id, b.id) w) END,
    'seen', CASE WHEN b.state = 'draft' THEN public.commission_batch_seen(b.tenant_id, b.id) END,
    'tax_on', b.state <> 'paid' AND public.feature_gate_open('commission_tax_withheld'),
    'can_submit', a.role = 'finance' AND b.state = 'draft' AND b.period_end <= clock_timestamp(),
    'can_approve', a.role = 'owner' AND b.state = 'pending_approval',
    'can_pay', a.role = 'finance' AND b.state = 'approved',
    'can_correct_tax', a.role = 'finance' AND b.state = 'paid' AND EXISTS (SELECT 1 FROM public.payout_batch_taxes x WHERE x.tenant_id = b.tenant_id AND x.batch_id = b.id), -- 0349
    'tax_corrections', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'staff', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.staff_id), 'amount', x.amount, 'withheld_after', x.withheld_after,
                 'method', x.method, 'reason', x.reason, 'on', public.tax_local_date(x.tenant_id, x.corrected_at, NULL), 'by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.corrected_by)) ORDER BY x.seq DESC)
               FROM public.payout_tax_corrections x WHERE x.tenant_id = b.tenant_id AND x.batch_id = b.id), '[]'::jsonb),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', l.staff_id, 'staff', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = l.tenant_id AND st.id = l.staff_id),
                 'gross', l.gross, 'adjustments', l.adjustments, 'carry_forward_in', l.carry_forward_in, 'net_payable', l.net_payable, 'carry_forward_out', l.carry_forward_out,
                 'lowered', l.lowered, 'recovered', l.recovered, 'set_off', l.set_off, 'withheld', (SELECT x.withheld FROM public.payout_batch_taxes x WHERE x.tenant_id = l.tenant_id AND x.batch_id = l.batch_id AND x.staff_id = l.staff_id), 'tax_corrected', (SELECT sum(x.amount) FROM public.payout_tax_corrections x WHERE x.tenant_id = l.tenant_id AND x.batch_id = l.batch_id AND x.staff_id = l.staff_id),
                 'types', (SELECT coalesce(jsonb_agg(DISTINCT c.contribution_type), '[]'::jsonb) FROM public.payout_batch_items i
                             LEFT JOIN public.commission_entitlements e ON e.tenant_id = i.tenant_id AND e.id = i.entitlement_id
                             LEFT JOIN public.commission_adjustments x ON x.tenant_id = i.tenant_id AND x.id = i.adjustment_id
                             LEFT JOIN public.commission_entitlements e2 ON e2.tenant_id = x.tenant_id AND e2.id = x.entitlement_id
                             JOIN public.commission_contributions c ON c.tenant_id = i.tenant_id AND c.id = coalesce(e.contribution_id, e2.contribution_id)
                            WHERE i.tenant_id = l.tenant_id AND i.batch_id = l.batch_id AND i.staff_id = l.staff_id)) ORDER BY l.net_payable DESC, l.staff_id)
               FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id), '[]'::jsonb),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('branch', br.name, 'earned', z.e, 'lowered', z.l, 'recovered', z.r, 'paid', z.p, 'between', z.e - z.l - z.r - z.p) ORDER BY br.name)
               FROM (SELECT q.branch_id, sum(q.earned)::bigint e, sum(q.lowered)::bigint l, sum(q.recovered)::bigint r, sum(q.paid)::bigint p FROM public.payout_batch_branches q
                      WHERE q.tenant_id = b.tenant_id AND q.batch_id = b.id GROUP BY q.branch_id) z JOIN public.branches br ON br.tenant_id = b.tenant_id AND br.id = z.branch_id), '[]'::jsonb),
    'preview', CASE WHEN b.state = 'draft' THEN coalesce((
               WITH k AS MATERIALIZED (SELECT q.staff_id, e.contribution_id FROM public.commission_batch_candidates(b.tenant_id, b.id) q LEFT JOIN public.commission_adjustments x ON x.tenant_id = b.tenant_id AND x.id = q.adjustment_id
                                         JOIN public.commission_entitlements e ON e.tenant_id = b.tenant_id AND e.id = coalesce(q.entitlement_id, x.entitlement_id))
               SELECT jsonb_agg(jsonb_build_object('staff_id', z.staff_id, 'staff', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = b.tenant_id AND st.id = z.staff_id),
                 'gross', z.g, 'adjustments', -(z.l + z.n), 'carry_forward_in', z.c, 'net_payable', z.p, 'carry_forward_out', z.c + z.n - z.r, 'lowered', z.l, 'recovered', z.r, 'set_off', z.o,
                 'types', (SELECT coalesce(jsonb_agg(DISTINCT c.contribution_type), '[]'::jsonb) FROM k -- 0274: a draft names what was earned, as the batch does
                             JOIN public.commission_contributions c ON c.tenant_id = b.tenant_id AND c.id = k.contribution_id WHERE k.staff_id = z.staff_id)) ORDER BY z.p DESC, z.staff_id)
               FROM (SELECT q.staff_id, sum(q.earned)::bigint g, sum(q.lowered)::bigint l, sum(q.debt_new)::bigint n, sum(q.debt_in)::bigint c, sum(q.paid)::bigint p, sum(q.recovered)::bigint r, max(q.set_off) o
                       FROM public.commission_batch_split(b.tenant_id, b.id) q GROUP BY q.staff_id) z), '[]'::jsonb) ELSE '[]'::jsonb END);
END
$function$;--> statement-breakpoint
-- commission_batch_file (from 0278): gross for the tax, corrections and the tax month
CREATE OR REPLACE FUNCTION public.commission_batch_file(p_batch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_reader();
  b public.payout_batches;
BEGIN
  IF a.role NOT IN ('owner','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not export commission' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch AND x.state <> 'draft';
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('export', 'payout_batch', p_batch, 'success', 'commission_export');
  RETURN jsonb_build_object('period', b.period_key, 'paid_on', public.tax_local_date(a.tenant_id, b.paid_at, NULL), 'paid_method', b.paid_method,
    'approved_on', (SELECT public.tax_local_date(a.tenant_id, ap.decided_at, NULL) FROM public.approvals ap WHERE ap.tenant_id = a.tenant_id AND ap.id = b.approval_id AND ap.state = 'approved'),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', l.staff_id, 'staff_name', st.display_name, 'gross', l.gross, 'adjustments', l.adjustments, 'carry_forward_in', l.carry_forward_in,
        'net_payable', l.net_payable, 'carry_forward_out', l.carry_forward_out, 'lowered', l.lowered, 'recovered', l.recovered, 'debt', l.carry_forward_in - l.adjustments - l.lowered,
        'withheld', (SELECT x.withheld FROM public.payout_batch_taxes x WHERE x.tenant_id = l.tenant_id AND x.batch_id = l.batch_id AND x.staff_id = l.staff_id), 'tax_corrected', (SELECT sum(x.amount) FROM public.payout_tax_corrections x WHERE x.tenant_id = l.tenant_id AND x.batch_id = l.batch_id AND x.staff_id = l.staff_id),
        'tax_base', (SELECT x.tax_base FROM public.payout_batch_taxes x WHERE x.tenant_id = l.tenant_id AND x.batch_id = l.batch_id AND x.staff_id = l.staff_id), 'tax_month', public.payout_tax_month(l.tenant_id, l.batch_id),
        'employment', public.staff_employment_at(l.tenant_id, l.staff_id, public.tax_local_date(l.tenant_id, b.period_end, NULL) - 1, coalesce(b.paid_at, clock_timestamp())),
        'recovered_months', coalesce((SELECT jsonb_agg(jsonb_build_object('month', m.month, 'amount', m.amount) ORDER BY m.month) FROM public.commission_recovery_months(l.tenant_id, l.staff_id) m WHERE m.batch_id = l.batch_id), '[]'::jsonb))
        ORDER BY st.display_name, l.staff_id)
      FROM public.payout_batch_lines l JOIN public.staff st ON st.tenant_id = l.tenant_id AND st.id = l.staff_id WHERE l.tenant_id = a.tenant_id AND l.batch_id = b.id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
-- commission_mine: corrections of the tax
CREATE OR REPLACE FUNCTION public.commission_mine(p_month text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_reader();
  v_from timestamptz;
  v_to timestamptz;
BEGIN
  IF coalesce(p_month, '') !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: month' USING ERRCODE = '22023';
  END IF;
  v_from := to_date(p_month || '-01', 'YYYY-MM-DD')::timestamp AT TIME ZONE 'Asia/Jakarta';
  v_to := (to_date(p_month || '-01', 'YYYY-MM-DD') + interval '1 month')::timestamp AT TIME ZONE 'Asia/Jakarta';
  RETURN jsonb_build_object('role', a.role, 'month', p_month,
    'rows', public.commission_rows_json(a.tenant_id, a.staff_id, v_from, v_to),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id', b.id, 'pay_on', b.pay_on, 'withheld', (SELECT x.withheld FROM public.payout_batch_taxes x WHERE x.tenant_id = l.tenant_id AND x.batch_id = l.batch_id AND x.staff_id = l.staff_id), 'tax_corrected', (SELECT sum(x.amount) FROM public.payout_tax_corrections x WHERE x.tenant_id = l.tenant_id AND x.batch_id = l.batch_id AND x.staff_id = l.staff_id), 'period', b.period_key, 'state', b.state, 'gross', l.gross, 'adjustments', l.adjustments,
                 'carry_forward_in', l.carry_forward_in, 'net_payable', l.net_payable, 'carry_forward_out', l.carry_forward_out, 'lowered', l.lowered, 'recovered', l.recovered, 'set_off', l.set_off, 'paid_at', b.paid_at) ORDER BY b.period_start DESC)
               FROM public.payout_batch_lines l JOIN public.payout_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
              WHERE l.tenant_id = a.tenant_id AND l.staff_id = a.staff_id), '[]'::jsonb),
    'debt', coalesce((SELECT sum(d.amount) FROM public.commission_debt(a.tenant_id, a.staff_id) d), 0)
      -- 0274: and what was taken back of paid commission since the last batch
      - coalesce((SELECT sum(x.amount) FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id AND x.staff_id = a.staff_id AND public.commission_entitlement_paid(x.tenant_id, x.entitlement_id)
                   AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = x.tenant_id AND i.adjustment_id = x.id)), 0),
    'receivables', coalesce((SELECT jsonb_agg(jsonb_build_object('amount', r.amount, 'state', r.state)) FROM public.staff_commission_receivables r
                              WHERE r.tenant_id = a.tenant_id AND r.staff_id = a.staff_id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
-- commission_slip (from 0278): each correction as its own line
CREATE OR REPLACE FUNCTION public.commission_slip(p_batch uuid, p_staff uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_reader();
  b public.payout_batches;
  l public.payout_batch_lines;
  v_staff uuid := coalesce(p_staff, a.staff_id);
BEGIN
  IF v_staff = a.staff_id OR a.role IN ('owner','finance','auditor') THEN
    SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch AND x.state = 'paid';
    SELECT * INTO l FROM public.payout_batch_lines x WHERE x.tenant_id = a.tenant_id AND x.batch_id = b.id AND x.staff_id = v_staff;
  END IF;
  IF l.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: slip not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = a.tenant_id),
    'staff', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = v_staff),
    'printed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id), 'printed_at', clock_timestamp(),
    'timezone', coalesce((SELECT x.timezone FROM public.branches x WHERE x.tenant_id = a.tenant_id ORDER BY x.created_at, x.id LIMIT 1), 'Asia/Jakarta'),
    'period', b.period_key, 'period_start', b.period_start, 'period_end', b.period_end, 'paid_on', public.tax_local_date(a.tenant_id, b.paid_at, NULL), 'paid_method', b.paid_method,
    'gross', l.gross, 'adjustments', l.adjustments, 'carry_forward_in', l.carry_forward_in, 'net_payable', l.net_payable, 'carry_forward_out', l.carry_forward_out, 'lowered', l.lowered, 'recovered', l.recovered,
    'withheld', (SELECT x.withheld FROM public.payout_batch_taxes x WHERE x.tenant_id = a.tenant_id AND x.batch_id = b.id AND x.staff_id = v_staff),
    'tax_corrections', coalesce((SELECT jsonb_agg(jsonb_build_object('on', public.tax_local_date(x.tenant_id, x.corrected_at, NULL), 'amount', x.amount, 'method', x.method) ORDER BY x.seq)
        FROM public.payout_tax_corrections x WHERE x.tenant_id = a.tenant_id AND x.batch_id = b.id AND x.staff_id = v_staff), '[]'::jsonb),
    'types', coalesce((SELECT jsonb_agg(jsonb_build_object('type', z.t, 'count', z.n, 'amount', z.v) ORDER BY z.t) FROM (
        SELECT c.contribution_type AS t, count(*) AS n, sum(e.amount)::bigint AS v FROM public.payout_batch_items i JOIN public.commission_entitlements e ON e.tenant_id = i.tenant_id AND e.id = i.entitlement_id
          JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
         WHERE i.tenant_id = a.tenant_id AND i.batch_id = b.id AND i.staff_id = v_staff GROUP BY 1) z), '[]'::jsonb),
    'recovered_months', coalesce((SELECT jsonb_agg(jsonb_build_object('month', m.month, 'amount', m.amount) ORDER BY m.month) FROM public.commission_recovery_months(a.tenant_id, v_staff) m WHERE m.batch_id = b.id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
-- A due day, moved past Saturday and Sunday (a national holiday is said in words: the app keeps no list of them).
CREATE FUNCTION public.tax_due_day(p_month text, p_day integer) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT d + CASE extract(isodow FROM d)::integer WHEN 6 THEN 2 WHEN 7 THEN 1 ELSE 0 END FROM (SELECT ((p_month || '-01')::date + interval '1 month')::date + p_day - 1 AS d) x
$$;--> statement-breakpoint
-- PPh 21 withheld from commission in the month before, from the first of the month until the return is due. NULL: nothing withheld, or past the date.
CREATE FUNCTION public.commission_tax_due() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_reader();
  v_today date;
  v_month text;
  v_sum bigint;
BEGIN
  IF a.role NOT IN ('owner','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read commission batches' USING ERRCODE = '42501';
  END IF;
  v_today := public.tax_local_date(a.tenant_id, clock_timestamp(), NULL);
  v_month := to_char(date_trunc('month', v_today) - interval '1 day', 'YYYY-MM');
  SELECT sum(public.payout_tax_now(x.tenant_id, x.batch_id, x.staff_id)) INTO v_sum FROM public.payout_batch_taxes x WHERE x.tenant_id = a.tenant_id AND x.tax_month = v_month;
  IF coalesce(v_sum, 0) = 0 OR v_today > public.tax_due_day(v_month, 20) THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object('month', v_month, 'amount', v_sum, 'deposit_by', public.tax_due_day(v_month, 15), 'return_by', public.tax_due_day(v_month, 20), 'deposit_late', v_today > public.tax_due_day(v_month, 15));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.income_tax_on(bigint, date) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payout_tax_month(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payout_tax_people(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payout_tax_now(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.payout_tax_correction_parts(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_commission_tax(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tax_due_day(text, integer) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_tax_sheet(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.commission_tax_sheet(uuid) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_tax_correct(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.commission_tax_correct(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_tax_due() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.commission_tax_due() TO clinic_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.commission_batch_pay(uuid, text, jsonb, jsonb) TO clinic_app;
