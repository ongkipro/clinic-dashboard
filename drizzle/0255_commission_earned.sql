-- 0255_commission_earned: c-com-1
-- P10 (RULEBOOK 49 COMMISSION-FIXED-OR-PERCENT, 52 MISSED-BC, 53 NEW-PATIENT, 54 IMPORTED-PATIENT, 55 PACKAGE-SESSION, 57 PARTIAL-REFUND-PERFORMER,
-- 60 SUBSTITUTE-PERFORMER, 70 CLINICAL-ETHICS). Expand-only. REVIEW_REQUIRED (money, medical record).
--
-- 1. What a person has earned on a bill line is one number that follows from the line as it stands: commission_line_sync compares it with
--    what stands in the books and writes the difference, a new entitlement or an adjustment. Asked twice, it writes nothing the second time.
--    Sales: a percentage of the net money kept; an amount once the line is fully paid, times the quantity, in proportion to the money kept.
--    Performer: the amount while some money stays with the clinic, or a percentage of the net value of that treatment; never more than what
--    is left after the sales commission. A returned part of the price no longer takes the whole amount back.
-- 2. It holds for bills issued from the moment this migration ran (commission_earned_from) and for sessions of imported packages done since
--    then. An older bill keeps the rules and the results it had.
-- 3. Forgotten BC: at once only by somebody else, on the day of the sale, before a batch holds it, with a reason once money was received;
--    otherwise a request (attribution_correction). A wrong performer: first a signed correction in the medical record
--    (treatment_performer_corrections), then the same request (commission_performer_corrections).
-- 4. Clinical roles and medicine: only the lists for a warning (commission_rule_cautions). Nothing is blocked before doctor and lawyer answer.
DO $do$
BEGIN
  EXECUTE format($f$CREATE FUNCTION public.commission_earned_from() RETURNS timestamptz
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT to_timestamp(%s) $$$f$, extract(epoch FROM clock_timestamp()));
END
$do$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_earned_from() FROM PUBLIC;--> statement-breakpoint

-- Both forms pay for every type.
CREATE OR REPLACE FUNCTION public.commission_kind_pays(p_type text, p_kind text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(p_type IN ('closing_bc','guiding_bc','new_patient','performer') AND p_kind IN ('percent','fixed'), false)
$$;--> statement-breakpoint

-- A session of an imported package has no bill line; the facts that can raise or lower an amount are now the same on both sides.
ALTER TABLE "commission_contributions" ALTER COLUMN "invoice_line_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "commission_contributions" DROP CONSTRAINT "commission_contributions_check";--> statement-breakpoint
ALTER TABLE "commission_contributions" ADD CONSTRAINT "commission_contributions_check" CHECK ("commission_contributions"."contribution_type" in ('closing_bc','guiding_bc','new_patient','performer') and "commission_contributions"."source_kind" in ('invoice_line','treatment_execution','examination')
      and (("commission_contributions"."contribution_type" = 'performer') = ("commission_contributions"."source_kind" <> 'invoice_line'))
      and ("commission_contributions"."source_kind" = 'treatment_execution' or "commission_contributions"."invoice_line_id" is not null)
      and ("commission_contributions"."source_kind" <> 'invoice_line' or "commission_contributions"."source_id" = "commission_contributions"."invoice_line_id"));--> statement-breakpoint
ALTER TABLE "commission_entitlements" DROP CONSTRAINT "commission_entitlements_check";--> statement-breakpoint
ALTER TABLE "commission_entitlements" ADD CONSTRAINT "commission_entitlements_check" CHECK ("commission_entitlements"."amount" between 0 and 1000000000000 and "commission_entitlements"."basis" >= 0
      and "commission_entitlements"."fact_kind" in ('allocation','deposit','collection','execution','session','examination','attribution','refund','invoice_line','package','package_session','write_off','package_session_reversal','patient_merge','performer_correction'));--> statement-breakpoint
ALTER TABLE "commission_adjustments" DROP CONSTRAINT "commission_adjustments_check";--> statement-breakpoint
ALTER TABLE "commission_adjustments" ADD CONSTRAINT "commission_adjustments_check" CHECK ("commission_adjustments"."amount" between -1000000000000 and -1 and "commission_adjustments"."cause" in ('refund','interrupted','package_close','substitution','write_off','attribution','session_reversal','patient_merge','performer_correction')
      and "commission_adjustments"."fact_kind" in ('allocation','deposit','collection','execution','session','examination','attribution','refund','invoice_line','package','package_session','write_off','package_session_reversal','patient_merge','performer_correction'));--> statement-breakpoint

-- ── Who did the treatment: the record, and the commission that follows it ──
CREATE TABLE "treatment_performer_corrections" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"from_staff_id" uuid NOT NULL,
	"to_staff_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"signed_by" uuid NOT NULL,
	"signed_as" text NOT NULL,
	"signed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"content_hash" text NOT NULL,
	"command_key" text NOT NULL,
	CONSTRAINT "treatment_performer_corrections_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "treatment_performer_corrections_seq_key" UNIQUE("tenant_id","execution_id","seq"),
	CONSTRAINT "treatment_performer_corrections_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "treatment_performer_corrections_check" CHECK ("treatment_performer_corrections"."seq" >= 1 and "treatment_performer_corrections"."from_staff_id" <> "treatment_performer_corrections"."to_staff_id"
      and length(btrim("treatment_performer_corrections"."reason")) between 3 and 500 and "treatment_performer_corrections"."signed_as" in ('doctor','nurse','therapist') and "treatment_performer_corrections"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
CREATE TABLE "commission_performer_corrections" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"from_staff_id" uuid NOT NULL,
	"to_staff_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"state" text DEFAULT 'pending_approval' NOT NULL,
	"approval_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_as" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"ended_at" timestamp with time zone,
	"command_key" text NOT NULL,
	CONSTRAINT "commission_performer_corrections_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "commission_performer_corrections_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "commission_performer_corrections_check" CHECK ("commission_performer_corrections"."state" in ('pending_approval','active','superseded','rejected') and "commission_performer_corrections"."from_staff_id" <> "commission_performer_corrections"."to_staff_id"
      and length(btrim("commission_performer_corrections"."reason")) between 3 and 500 and (("commission_performer_corrections"."state" in ('superseded','rejected')) = ("commission_performer_corrections"."ended_at" is not null))
      and "commission_performer_corrections"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
ALTER TABLE "treatment_performer_corrections" ADD CONSTRAINT "treatment_performer_corrections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_performer_corrections" ADD CONSTRAINT "treatment_performer_corrections_execution_fk" FOREIGN KEY ("tenant_id","branch_id","visit_id","execution_id") REFERENCES "public"."treatment_executions"("tenant_id","branch_id","visit_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_performer_corrections" ADD CONSTRAINT "treatment_performer_corrections_from_fk" FOREIGN KEY ("tenant_id","from_staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_performer_corrections" ADD CONSTRAINT "treatment_performer_corrections_to_fk" FOREIGN KEY ("tenant_id","to_staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_performer_corrections" ADD CONSTRAINT "treatment_performer_corrections_by_fk" FOREIGN KEY ("tenant_id","signed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_performer_corrections" ADD CONSTRAINT "commission_performer_corrections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_performer_corrections" ADD CONSTRAINT "commission_performer_corrections_execution_fk" FOREIGN KEY ("tenant_id","execution_id") REFERENCES "public"."treatment_executions"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_performer_corrections" ADD CONSTRAINT "commission_performer_corrections_from_fk" FOREIGN KEY ("tenant_id","from_staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_performer_corrections" ADD CONSTRAINT "commission_performer_corrections_to_fk" FOREIGN KEY ("tenant_id","to_staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_performer_corrections" ADD CONSTRAINT "commission_performer_corrections_approval_fk" FOREIGN KEY ("tenant_id","approval_id") REFERENCES "public"."approvals"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_performer_corrections" ADD CONSTRAINT "commission_performer_corrections_by_fk" FOREIGN KEY ("tenant_id","requested_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commission_performer_corrections_one_active" ON "commission_performer_corrections" USING btree ("tenant_id","execution_id") WHERE "commission_performer_corrections"."state" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "commission_performer_corrections_one_pending" ON "commission_performer_corrections" USING btree ("tenant_id","execution_id") WHERE "commission_performer_corrections"."state" = 'pending_approval';--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.treatment_performer_corrections', 'tenant-shared', 'treatment', '{}', 'treatment_performer_correct (src/modules/treatment)', 'as the treatment'),
  ('public.commission_performer_corrections', 'tenant-shared', 'commission', '{}', 'commission_performer_correct (src/modules/commission)', 'as the treatment');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.treatment_performer_corrections', 'never'), ('public.commission_performer_corrections', 'never');--> statement-breakpoint
ALTER TABLE public.treatment_performer_corrections ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.commission_performer_corrections ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER treatment_performer_corrections_immutable BEFORE UPDATE OR DELETE ON public.treatment_performer_corrections FOR EACH ROW EXECUTE FUNCTION public.commission_insert_only();--> statement-breakpoint
ALTER TABLE public.treatment_performer_corrections ENABLE ALWAYS TRIGGER treatment_performer_corrections_immutable;--> statement-breakpoint
CREATE TRIGGER treatment_performer_corrections_no_truncate BEFORE TRUNCATE ON public.treatment_performer_corrections FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.treatment_performer_corrections ENABLE ALWAYS TRIGGER treatment_performer_corrections_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.commission_performer_corrections_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR (to_jsonb(NEW) - 'state' - 'ended_at') IS DISTINCT FROM (to_jsonb(OLD) - 'state' - 'ended_at')
     OR NOT (OLD.state = 'pending_approval' AND NEW.state IN ('active','rejected') OR OLD.state = 'active' AND NEW.state = 'superseded') THEN
    RAISE EXCEPTION 'a performer correction keeps its content and moves forward only' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_performer_corrections_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER commission_performer_corrections_guard BEFORE UPDATE OR DELETE ON public.commission_performer_corrections FOR EACH ROW EXECUTE FUNCTION public.commission_performer_corrections_guard();--> statement-breakpoint
ALTER TABLE public.commission_performer_corrections ENABLE ALWAYS TRIGGER commission_performer_corrections_guard;--> statement-breakpoint
CREATE TRIGGER commission_performer_corrections_no_truncate BEFORE TRUNCATE ON public.commission_performer_corrections FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.commission_performer_corrections ENABLE ALWAYS TRIGGER commission_performer_corrections_no_truncate;--> statement-breakpoint

-- Who the medical record names now, and whose commission it is now.
CREATE FUNCTION public.treatment_performer_of(p_tenant uuid, p_execution uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT c.to_staff_id FROM public.treatment_performer_corrections c WHERE c.tenant_id = p_tenant AND c.execution_id = p_execution ORDER BY c.seq DESC LIMIT 1),
                  (SELECT e.performer_staff_id FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.id = p_execution))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_performer_of(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.commission_performer_of(p_tenant uuid, p_execution uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT c.to_staff_id FROM public.commission_performer_corrections c WHERE c.tenant_id = p_tenant AND c.execution_id = p_execution AND c.state = 'active'),
                  (SELECT e.performer_staff_id FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.id = p_execution))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_performer_of(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- ── What was earned, as one number per person and source ──
CREATE FUNCTION public.commission_line_earns(p_tenant uuid, p_line uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT i.issued_at >= public.commission_earned_from() FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                    WHERE l.tenant_id = p_tenant AND l.id = p_line), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_line_earns(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- The money of a line: is what is still asked for paid (nothing written off), its net price, and the net money that stays with the clinic.
-- A package line keeps the value of its sessions while it is open and only what was done once it is closed.
CREATE FUNCTION public.commission_line_money(p_tenant uuid, p_line uuid, OUT settled boolean, OUT full_net bigint, OUT kept_net bigint)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l public.invoice_lines;
  pk public.packages;
  v_paid bigint;
  v_gone bigint;
BEGIN
  settled := false; full_net := 0; kept_net := 0;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = p_line;
  IF l.id IS NULL THEN
    RETURN;
  END IF;
  SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = p_tenant AND x.invoice_line_id = l.id;
  v_paid := public.kasir_line_paid(l.tenant_id, l.id);
  full_net := l.vat_base;
  settled := l.line_total > 0
    AND v_paid + coalesce((SELECT sum(public.commission_collected_share(rl.tenant_id, rl.receivable_id, rl.invoice_line_id)) FROM public.receivable_lines rl
                            WHERE rl.tenant_id = l.tenant_id AND rl.invoice_line_id = l.id), 0) >= l.line_total - l.cancelled_amount
    AND NOT EXISTS (SELECT 1 FROM public.receivable_lines rl JOIN public.write_offs w ON w.tenant_id = rl.tenant_id AND w.receivable_id = rl.receivable_id
                     WHERE rl.tenant_id = l.tenant_id AND rl.invoice_line_id = l.id);
  IF pk.id IS NULL THEN
    v_gone := l.moved_to_balance - l.vat_reversed_amount;
  ELSIF pk.state = 'active' THEN
    v_gone := l.moved_to_balance - l.vat_reversed_amount
      + greatest(0, l.vat_base - (SELECT coalesce(sum(s.vat_base), 0) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state <> 'reversed'))::bigint;
  ELSE
    v_gone := (v_paid - (SELECT coalesce(sum(s.allocated_value), 0) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'redeemed')
                - pk.vat_reversed_amount)::bigint;
  END IF;
  kept_net := greatest(0, public.commission_line_basis(l.tenant_id, l.id) - greatest(0, v_gone));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_line_money(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- What stands in the books for one contribution; and bringing it to p_target. p_first: the fact of a first accrual (the treatment itself).
CREATE FUNCTION public.commission_net(p_tenant uuid, p_contribution uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(e.amount + coalesce((SELECT sum(a.amount) FROM public.commission_adjustments a WHERE a.tenant_id = e.tenant_id AND a.entitlement_id = e.id), 0)), 0)::bigint
    FROM public.commission_entitlements e WHERE e.tenant_id = p_tenant AND e.contribution_id = p_contribution
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_net(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.commission_settle(p_tenant uuid, p_contribution uuid, p_target bigint, p_basis bigint, p_cause text, p_fact_kind text, p_fact uuid,
  p_first_kind text DEFAULT NULL, p_first uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.commission_contributions;
  v_net bigint := public.commission_net(p_tenant, p_contribution);
  v_first boolean;
BEGIN
  SELECT * INTO c FROM public.commission_contributions x WHERE x.tenant_id = p_tenant AND x.id = p_contribution;
  IF c.id IS NULL OR c.blocked OR p_target IS NULL OR p_target = v_net THEN
    RETURN;
  ELSIF p_target < v_net THEN
    PERFORM public.commission_reduce(p_tenant, c.id, v_net - p_target, p_cause, p_fact_kind, p_fact);
    RETURN;
  END IF;
  v_first := p_first IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.commission_entitlements e WHERE e.tenant_id = p_tenant AND e.contribution_id = c.id);
  INSERT INTO public.commission_entitlements (tenant_id, branch_id, contribution_id, staff_id, amount, basis, fact_kind, fact_id)
  VALUES (p_tenant, c.branch_id, c.id, c.staff_id, p_target - v_net, p_basis, CASE WHEN v_first THEN p_first_kind ELSE p_fact_kind END, CASE WHEN v_first THEN p_first ELSE p_fact END)
  ON CONFLICT (tenant_id, contribution_id, fact_kind, fact_id) DO NOTHING;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_settle(uuid, uuid, bigint, bigint, text, text, uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint

-- Rules 53 and 54: who earns the new-patient commission of a bill. Only the first visit of the person, all merged records together; nobody when
-- one of the records came with the opening import; else whoever made the oldest record (NULL: she registered online).
CREATE FUNCTION public.commission_new_patient_staff(p_tenant uuid, p_invoice uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (SELECT p.created_by FROM public.patients p WHERE p.tenant_id = i.tenant_id AND p.id = ANY (k.ids) ORDER BY p.created_at, p.id LIMIT 1)
    FROM public.invoices i JOIN public.visits w ON w.tenant_id = i.tenant_id AND w.id = i.visit_id
    CROSS JOIN LATERAL (SELECT public.patient_cluster(i.tenant_id, public.patient_canonical(i.tenant_id, i.patient_id)) AS ids) k
   WHERE i.tenant_id = p_tenant AND i.id = p_invoice AND i.patient_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id <> w.id AND v.patient_id = ANY (k.ids) AND v.checked_in_at < w.checked_in_at)
     AND NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = i.tenant_id AND p.id = ANY (k.ids) AND p.opening_batch_id IS NOT NULL)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_new_patient_staff(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- The bill line of a treatment (as commission_accrue_execution chose it), and the treatments of a line that count, with their units.
CREATE FUNCTION public.commission_execution_line(p_tenant uuid, p_execution uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT l.id FROM public.treatment_executions e JOIN public.invoices i ON i.tenant_id = e.tenant_id AND i.visit_id = e.visit_id AND i.state = 'issued' AND NOT i.consultation
    JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.substitution_id IS NULL
   WHERE e.tenant_id = p_tenant AND e.id = p_execution
     AND (l.plan_item_id = e.plan_item_id OR l.plan_item_id IS NULL AND l.item_id = public.package_plan_service(e.tenant_id, e.plan_item_id)
                                             AND NOT public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id))
   ORDER BY (l.plan_item_id IS NOT NULL) DESC, i.issued_at, l.id LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_execution_line(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.commission_line_executions(p_tenant uuid, p_line uuid) RETURNS TABLE (execution_id uuid, qty numeric)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT e.id, CASE WHEN l.plan_item_id IS NOT NULL THEN l.quantity ELSE t.qty END::numeric
    FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
    JOIN public.treatment_executions e ON e.tenant_id = i.tenant_id AND e.visit_id = i.visit_id AND e.state = 'finished' AND e.counted
    JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
   WHERE l.tenant_id = p_tenant AND l.id = p_line AND NOT i.consultation AND public.commission_execution_line(e.tenant_id, e.id) = l.id
     AND NOT public.package_execution_covered(e.tenant_id, e.id)
   ORDER BY e.id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_line_executions(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- The net sales commission that stands on a line.
CREATE FUNCTION public.commission_line_sales(p_tenant uuid, p_line uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(public.commission_net(c.tenant_id, c.id)), 0)::bigint FROM public.commission_contributions c
   WHERE c.tenant_id = p_tenant AND c.invoice_line_id = p_line AND c.source_kind = 'invoice_line'
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_line_sales(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- What a performer earns on a treatment worth p_value (net), of which p_sales in p_kept is already sales commission.
CREATE FUNCTION public.commission_performer_amount(p_tenant uuid, p_version uuid, p_value bigint, p_sales bigint, p_kept bigint) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT greatest(0, least(CASE v.kind WHEN 'fixed' THEN v.fixed_amount ELSE (p_value * v.basis_points + 5000) / 10000 END,
                           p_value - CASE WHEN p_kept > 0 THEN round(p_value::numeric * p_sales / p_kept)::bigint ELSE 0 END))::bigint
    FROM public.commission_rule_versions v WHERE v.tenant_id = p_tenant AND v.id = p_version
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_performer_amount(uuid, uuid, bigint, bigint, bigint) FROM PUBLIC;--> statement-breakpoint

-- One treatment (single or addition). p_only: this treatment alone; else every treatment of its line, because they share the money.
CREATE FUNCTION public.commission_execution_sync(p_tenant uuid, p_execution uuid, p_cause text, p_fact_kind text, p_fact uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.treatment_executions;
  l public.invoice_lines;
  m record;
  c record;
  v_staff uuid;
  v_issued timestamptz;
  v_new boolean;
  v_earns boolean;
  v_value bigint := 0;
  v_done numeric;
  v_qty numeric;
BEGIN
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.id = p_execution;
  IF e.id IS NULL OR e.state <> 'finished' OR NOT e.counted OR public.package_execution_covered(p_tenant, e.id) THEN
    RETURN;
  END IF;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = public.commission_execution_line(p_tenant, e.id);
  IF l.id IS NULL THEN
    RETURN;
  END IF;
  SELECT i.issued_at, i.issued_at >= public.commission_earned_from() INTO v_issued, v_new FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.id = l.invoice_id;
  v_staff := public.commission_performer_of(p_tenant, e.id);
  SELECT * INTO m FROM public.commission_line_money(p_tenant, l.id);
  IF v_new THEN
    SELECT sum(x.qty), sum(x.qty) FILTER (WHERE x.execution_id = e.id) INTO v_done, v_qty FROM public.commission_line_executions(p_tenant, l.id) x;
    -- its share of the price, and of the money kept: money that went back for units not done leaves the done ones whole
    v_value := least(round(m.full_net::numeric * least(v_qty, l.quantity) / l.quantity), round(m.kept_net::numeric * v_qty / v_done))::bigint;
    v_earns := m.settled AND v_value > 0;
  ELSE
    v_earns := public.commission_line_fully_paid(p_tenant, l.id);
  END IF;
  IF v_earns THEN
    PERFORM public.commission_contribution(p_tenant, e.branch_id, v_staff, 'performer', 'treatment_execution', e.id, l.id, v_issued);
  END IF;
  FOR c IN SELECT cc.id, cc.staff_id, cc.rule_version_id, v.kind, v.fixed_amount FROM public.commission_contributions cc
             JOIN public.commission_rule_versions v ON v.tenant_id = cc.tenant_id AND v.id = cc.rule_version_id
            WHERE cc.tenant_id = p_tenant AND cc.source_kind = 'treatment_execution' AND cc.source_id = e.id ORDER BY (cc.staff_id = v_staff), cc.id LOOP
    PERFORM public.commission_settle(p_tenant, c.id,
      CASE WHEN NOT v_earns OR c.staff_id <> v_staff THEN 0
           WHEN v_new THEN public.commission_performer_amount(p_tenant, c.rule_version_id, v_value, public.commission_line_sales(p_tenant, l.id), m.kept_net)
           WHEN c.kind = 'fixed' THEN c.fixed_amount ELSE 0 END,
      CASE WHEN c.kind = 'percent' THEN v_value ELSE 0 END, p_cause, p_fact_kind, p_fact, 'execution', e.id);
  END LOOP;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_execution_sync(uuid, uuid, text, text, uuid) FROM PUBLIC;--> statement-breakpoint

-- The author of the signed examination, on the paid consultation line.
CREATE FUNCTION public.commission_consultation_sync(p_tenant uuid, p_line uuid, p_cause text, p_fact_kind text, p_fact uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  i public.invoices;
  ex record;
  m record;
  c record;
  v_new boolean;
  v_earns boolean;
BEGIN
  SELECT x.* INTO i FROM public.invoices x JOIN public.invoice_lines l ON l.tenant_id = x.tenant_id AND l.invoice_id = x.id WHERE l.tenant_id = p_tenant AND l.id = p_line;
  IF i.id IS NULL OR NOT i.consultation OR i.state <> 'issued' OR i.visit_id IS NULL THEN
    RETURN;
  END IF;
  SELECT e.id, e.branch_id, e.author_id INTO ex FROM public.examinations e
   WHERE e.tenant_id = p_tenant AND e.visit_id = i.visit_id AND e.state = 'signed' ORDER BY e.signed_at, e.id LIMIT 1;
  IF ex.id IS NULL THEN
    RETURN;
  END IF;
  v_new := i.issued_at >= public.commission_earned_from();
  SELECT * INTO m FROM public.commission_line_money(p_tenant, p_line);
  v_earns := CASE WHEN v_new THEN m.settled AND m.kept_net > 0 ELSE public.commission_line_fully_paid(p_tenant, p_line) END;
  IF v_earns THEN
    PERFORM public.commission_contribution(p_tenant, ex.branch_id, ex.author_id, 'performer', 'examination', ex.id, p_line, i.issued_at);
  END IF;
  FOR c IN SELECT cc.id, cc.rule_version_id, v.kind, v.fixed_amount FROM public.commission_contributions cc JOIN public.commission_rule_versions v ON v.tenant_id = cc.tenant_id AND v.id = cc.rule_version_id
            WHERE cc.tenant_id = p_tenant AND cc.source_kind = 'examination' AND cc.source_id = ex.id AND cc.invoice_line_id = p_line ORDER BY cc.id LOOP
    PERFORM public.commission_settle(p_tenant, c.id,
      CASE WHEN NOT v_earns THEN 0 WHEN v_new THEN public.commission_performer_amount(p_tenant, c.rule_version_id, m.kept_net, public.commission_line_sales(p_tenant, p_line), m.kept_net)
           WHEN c.kind = 'fixed' THEN c.fixed_amount ELSE 0 END,
      CASE WHEN c.kind = 'percent' THEN m.kept_net ELSE 0 END, p_cause, p_fact_kind, p_fact, 'examination', ex.id);
  END LOOP;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_consultation_sync(uuid, uuid, text, text, uuid) FROM PUBLIC;--> statement-breakpoint

-- A counted package session: the net value of that session with the paid difference of a dearer treatment. An imported package has no bill, so
-- the rule is the one in force when the session was done (rule 55).
CREATE FUNCTION public.commission_session_sync(p_tenant uuid, p_session uuid, p_cause text, p_fact_kind text, p_fact uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  s public.package_sessions;
  e public.treatment_executions;
  pk public.packages;
  m record;
  c record;
  v_at timestamptz;
  v_new boolean;
  v_staff uuid;
  v_value bigint;
BEGIN
  SELECT * INTO s FROM public.package_sessions x WHERE x.tenant_id = p_tenant AND x.id = p_session;
  IF s.id IS NULL OR s.state <> 'redeemed' OR s.reserved_execution_id IS NULL THEN
    RETURN;
  END IF;
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.id = s.reserved_execution_id;
  SELECT o.* INTO pk FROM public.packages x JOIN public.packages o ON o.tenant_id = x.tenant_id AND o.id = coalesce(x.restored_from_id, x.id)
   WHERE x.tenant_id = p_tenant AND x.id = s.package_id;
  IF pk.invoice_line_id IS NULL THEN
    v_at := s.redeemed_at;
    IF NOT pk.is_opening OR v_at < public.commission_earned_from() THEN
      RETURN;
    END IF;
  ELSE
    SELECT i.issued_at INTO v_at FROM public.invoices i WHERE i.tenant_id = pk.tenant_id AND i.id = pk.invoice_id;
  END IF;
  v_new := v_at >= public.commission_earned_from();
  v_staff := public.commission_performer_of(p_tenant, e.id);
  v_value := s.vat_base + coalesce((SELECT sum(x.kept_net) FROM public.package_substitutions u JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.substitution_id = u.id
                                      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
                                      CROSS JOIN LATERAL public.commission_line_money(l.tenant_id, l.id) x WHERE u.tenant_id = p_tenant AND u.session_id = s.id), 0)::bigint;
  SELECT * INTO m FROM public.commission_line_money(p_tenant, pk.invoice_line_id);
  PERFORM public.commission_contribution(p_tenant, coalesce(s.redeemed_branch_id, e.branch_id), v_staff, 'performer', 'treatment_execution', e.id, pk.invoice_line_id, v_at);
  FOR c IN SELECT cc.id, cc.staff_id, cc.rule_version_id, v.kind, v.fixed_amount FROM public.commission_contributions cc
             JOIN public.commission_rule_versions v ON v.tenant_id = cc.tenant_id AND v.id = cc.rule_version_id
            WHERE cc.tenant_id = p_tenant AND cc.source_kind = 'treatment_execution' AND cc.source_id = e.id ORDER BY (cc.staff_id = v_staff), cc.id LOOP
    PERFORM public.commission_settle(p_tenant, c.id,
      CASE WHEN c.staff_id <> v_staff THEN 0
           WHEN v_new THEN public.commission_performer_amount(p_tenant, c.rule_version_id, v_value, public.commission_line_sales(p_tenant, pk.invoice_line_id), m.kept_net)
           WHEN c.kind = 'fixed' THEN c.fixed_amount ELSE 0 END,
      CASE WHEN c.kind = 'percent' THEN v_value ELSE 0 END, p_cause, p_fact_kind, p_fact, 'session', s.id);
  END LOOP;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_session_sync(uuid, uuid, text, text, uuid) FROM PUBLIC;--> statement-breakpoint

-- Every performer whose money comes from a line. The difference line of a dearer treatment belongs to its session.
CREATE FUNCTION public.commission_performers_sync(p_tenant uuid, p_line uuid, p_cause text, p_fact_kind text, p_fact uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid;
BEGIN
  PERFORM public.commission_consultation_sync(p_tenant, p_line, p_cause, p_fact_kind, p_fact);
  FOR v_id IN SELECT x.execution_id FROM public.commission_line_executions(p_tenant, p_line) x LOOP
    PERFORM public.commission_execution_sync(p_tenant, v_id, p_cause, p_fact_kind, p_fact);
  END LOOP;
  IF public.commission_line_earns(p_tenant, p_line) THEN
    FOR v_id IN SELECT u.session_id FROM public.invoice_lines l JOIN public.package_substitutions u ON u.tenant_id = l.tenant_id AND u.id = l.substitution_id
                 WHERE l.tenant_id = p_tenant AND l.id = p_line LOOP
      PERFORM public.commission_session_sync(p_tenant, v_id, p_cause, p_fact_kind, p_fact);
    END LOOP;
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_performers_sync(uuid, uuid, text, text, uuid) FROM PUBLIC;--> statement-breakpoint

-- One line: closing, guiding and new patient, then the performers, who come after them.
CREATE FUNCTION public.commission_line_sync(p_tenant uuid, p_line uuid, p_cause text, p_fact_kind text, p_fact uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l public.invoice_lines;
  i public.invoices;
  sa public.commission_sale_attributions;
  m record;
  c record;
  v_new_patient uuid;
  v_basis bigint;
  v_target bigint;
BEGIN
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = p_line;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = p_tenant AND x.id = l.invoice_id;
  IF i.id IS NULL THEN
    RETURN;
  END IF;
  SELECT * INTO sa FROM public.commission_sale_attributions x WHERE x.tenant_id = p_tenant AND x.invoice_id = i.id AND x.state = 'active';
  SELECT * INTO m FROM public.commission_line_money(p_tenant, p_line);
  v_basis := public.commission_line_basis(p_tenant, p_line);
  v_new_patient := public.commission_new_patient_staff(p_tenant, i.id);
  FOR c IN SELECT cc.id, cc.staff_id, cc.contribution_type, v.kind, v.fixed_amount, v.basis_points FROM public.commission_contributions cc
             JOIN public.commission_rule_versions v ON v.tenant_id = cc.tenant_id AND v.id = cc.rule_version_id
            WHERE cc.tenant_id = p_tenant AND cc.invoice_line_id = p_line AND cc.source_kind = 'invoice_line' ORDER BY cc.id LOOP
    v_target := CASE
      WHEN c.staff_id IS DISTINCT FROM CASE c.contribution_type WHEN 'closing_bc' THEN sa.closing_bc_staff_id WHEN 'guiding_bc' THEN sa.guiding_bc_staff_id ELSE v_new_patient END THEN 0
      WHEN c.kind = 'percent' THEN (m.kept_net * c.basis_points + 5000) / 10000
      WHEN l.substitution_id IS NOT NULL OR NOT m.settled OR m.full_net = 0 THEN 0 -- the difference of a dearer session is part of the package: no second amount
      ELSE least(m.kept_net, round(c.fixed_amount::numeric * l.quantity * least(m.kept_net, m.full_net) / m.full_net)) END::bigint;
    IF i.state = 'issued' OR v_target < public.commission_net(p_tenant, c.id) THEN
      PERFORM public.commission_settle(p_tenant, c.id, v_target, CASE WHEN c.kind = 'percent' THEN v_basis ELSE 0 END, p_cause, p_fact_kind, p_fact);
    END IF;
  END LOOP;
  PERFORM public.commission_performers_sync(p_tenant, p_line, p_cause, p_fact_kind, p_fact);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_line_sync(uuid, uuid, text, text, uuid) FROM PUBLIC;--> statement-breakpoint
-- The people of a line get their contribution at its first money (the rule of the sale is fixed there), then the line is brought up to date.
CREATE FUNCTION public.commission_line_earn(p_tenant uuid, p_line uuid, p_fact_kind text, p_fact uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  i public.invoices;
  sa public.commission_sale_attributions;
BEGIN
  SELECT x.* INTO i FROM public.invoices x JOIN public.invoice_lines l ON l.tenant_id = x.tenant_id AND l.invoice_id = x.id WHERE l.tenant_id = p_tenant AND l.id = p_line;
  SELECT * INTO sa FROM public.commission_sale_attributions x WHERE x.tenant_id = p_tenant AND x.invoice_id = i.id AND x.state = 'active';
  IF public.commission_line_basis(p_tenant, p_line) > 0 THEN
    PERFORM public.commission_contribution(p_tenant, i.sold_branch_id, sa.closing_bc_staff_id, 'closing_bc', 'invoice_line', p_line, p_line, i.issued_at);
    PERFORM public.commission_contribution(p_tenant, i.sold_branch_id, sa.guiding_bc_staff_id, 'guiding_bc', 'invoice_line', p_line, p_line, i.issued_at);
    PERFORM public.commission_contribution(p_tenant, i.sold_branch_id, public.commission_new_patient_staff(p_tenant, i.id), 'new_patient', 'invoice_line', p_line, p_line, i.issued_at);
  END IF;
  PERFORM public.commission_line_sync(p_tenant, p_line, 'attribution', p_fact_kind, p_fact);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_line_earn(uuid, uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint

-- ── The existing entry points, now over the functions above ──
CREATE OR REPLACE FUNCTION public.commission_accrue_execution(p_tenant uuid, p_execution uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid;
BEGIN
  -- the treatments of one line share its money, so the others are read again with this one
  FOR v_id IN SELECT x.execution_id FROM public.commission_line_executions(p_tenant, public.commission_execution_line(p_tenant, p_execution)) x LOOP
    PERFORM public.commission_execution_sync(p_tenant, v_id, 'refund', 'execution', p_execution);
  END LOOP;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_accrue_consultation(p_tenant uuid, p_line uuid) RETURNS void
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.commission_consultation_sync(p_tenant, p_line, 'refund', 'invoice_line', p_line)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_accrue_line_performers(p_tenant uuid, p_line uuid) RETURNS void
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.commission_performers_sync(p_tenant, p_line, 'refund', 'invoice_line', p_line)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_line_performers_reverse(p_tenant uuid, p_line uuid, p_cause text, p_fact_kind text, p_fact uuid) RETURNS void
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.commission_performers_sync(p_tenant, p_line, p_cause, p_fact_kind, p_fact)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_line_moved(p_tenant uuid, p_line uuid, p_cum_moved bigint, p_cause text, p_fact_kind text, p_fact uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c record;
  v_target bigint;
  v_net bigint;
BEGIN
  IF public.commission_line_earns(p_tenant, p_line) THEN -- 0255: read from the line itself, not from p_cum_moved
    PERFORM public.commission_line_sync(p_tenant, p_line, p_cause, p_fact_kind, p_fact);
    RETURN;
  END IF;
  FOR c IN SELECT cc.id, v.basis_points,
                  (SELECT coalesce(max(e.basis), 0) FROM public.commission_entitlements e WHERE e.tenant_id = cc.tenant_id AND e.contribution_id = cc.id) AS basis,
                  (SELECT coalesce(sum(e.amount), 0) FROM public.commission_entitlements e WHERE e.tenant_id = cc.tenant_id AND e.contribution_id = cc.id)
                + (SELECT coalesce(sum(a.amount), 0) FROM public.commission_adjustments a JOIN public.commission_entitlements e
                     ON e.tenant_id = a.tenant_id AND e.id = a.entitlement_id WHERE a.tenant_id = cc.tenant_id AND e.contribution_id = cc.id) AS net
             FROM public.commission_contributions cc
             JOIN public.commission_rule_versions v ON v.tenant_id = cc.tenant_id AND v.id = cc.rule_version_id
            WHERE cc.tenant_id = p_tenant AND cc.invoice_line_id = p_line AND cc.source_kind = 'invoice_line' AND v.kind = 'percent'
            ORDER BY cc.id LOOP
    v_target := (greatest(c.basis - p_cum_moved, 0) * c.basis_points + 5000) / 10000;
    v_net := c.net;
    IF v_net > v_target THEN
      PERFORM public.commission_reduce(p_tenant, c.id, v_net - v_target, p_cause, p_fact_kind, p_fact);
    END IF;
  END LOOP;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_line_moved_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_cause text;
  v_new boolean := public.commission_line_earns(NEW.tenant_id, NEW.id);
BEGIN
  IF NEW.moved_to_balance > OLD.moved_to_balance OR v_new AND NEW.cancelled_amount <> OLD.cancelled_amount THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
    -- 0255: a package being closed cancels its unpaid rest first; its commission is read once, when the package itself is closed
    IF v_new AND EXISTS (SELECT 1 FROM public.packages p JOIN public.package_sessions s ON s.tenant_id = p.tenant_id AND s.package_id = p.id AND s.state = 'closed'
                          WHERE p.tenant_id = NEW.tenant_id AND p.invoice_line_id = NEW.id AND p.state = 'active') THEN
      RETURN NULL;
    END IF;
    -- the cause (review r1 P3-1): interrupted_to_balance updates the line before it posts the from_interrupted_treatment entry, so an
    -- unmoved medical/clinic stop on the line's visit marks the move as interrupted; a refund (any other move) stays 'refund' 
    v_cause := CASE WHEN NEW.substitution_id IS NULL AND EXISTS (
                      SELECT 1 FROM public.invoices i JOIN public.treatment_executions e ON e.tenant_id = i.tenant_id AND e.visit_id = i.visit_id
                       WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id AND e.state = 'finished' AND e.outcome IN ('medical_stop','clinic_stop')
                         AND NOT public.package_execution_covered(e.tenant_id, e.id)
                         AND NOT EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = e.tenant_id AND b.source_kind = 'treatment_execution' AND b.source_id = e.id)
                         AND NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = NEW.tenant_id AND r.invoice_line_id = NEW.id AND r.state IN ('requested','approved')))
                    THEN 'interrupted' ELSE 'refund' END;
    PERFORM public.commission_line_moved(NEW.tenant_id, NEW.id, NEW.moved_to_balance - NEW.vat_reversed_amount, v_cause, 'invoice_line',
                                         public.uuid_generate_v7());
    IF NOT v_new THEN
      PERFORM public.commission_line_performers_reverse(NEW.tenant_id, NEW.id, v_cause, 'invoice_line', NEW.id);
    END IF;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
DROP TRIGGER invoice_lines_commission_moved ON public.invoice_lines;--> statement-breakpoint
CREATE TRIGGER invoice_lines_commission_moved AFTER UPDATE OF moved_to_balance, cancelled_amount ON public.invoice_lines FOR EACH ROW EXECUTE FUNCTION public.commission_line_moved_trigger();--> statement-breakpoint
ALTER TABLE public.invoice_lines ENABLE ALWAYS TRIGGER invoice_lines_commission_moved;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_package_closed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- 0255: also with nothing left to move, because the unpaid rest no longer counts and an amount may now be earned
  IF OLD.state = 'active' AND NEW.state IN ('expired','cancelled') AND NEW.invoice_line_id IS NOT NULL
     AND (NEW.paid_unused_moved > 0 OR public.commission_line_earns(NEW.tenant_id, NEW.invoice_line_id)) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
    -- cumulative net moved off the package line: what was paid on it less what was redeemed (this includes the earlier cheaper-substitution
    -- moves and excludes the substitution difference lines, which adjust their own lines through moved_to_balance), less the VAT reversed
    PERFORM public.commission_line_moved(NEW.tenant_id, NEW.invoice_line_id,
      greatest(0, public.kasir_line_paid(NEW.tenant_id, NEW.invoice_line_id)
                  - (SELECT coalesce(sum(s.allocated_value), 0) FROM public.package_sessions s WHERE s.tenant_id = NEW.tenant_id AND s.package_id = NEW.id AND s.state = 'redeemed')
                  - NEW.vat_reversed_amount)::bigint,
      'package_close', 'package', NEW.id);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_session_accrue() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.state <> 'redeemed' AND NEW.state = 'redeemed' AND NEW.reserved_execution_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
    PERFORM public.commission_session_sync(NEW.tenant_id, NEW.id, 'refund', 'session', NEW.id);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint

-- Rule 53: two records of one person are merged, or a merge is undone: the new-patient commission is read again for the bills since the start.
CREATE FUNCTION public.commission_patient_merged() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_line uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.undone_at IS NOT DISTINCT FROM OLD.undone_at THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  FOR v_line IN SELECT DISTINCT c.invoice_line_id FROM public.commission_contributions c JOIN public.invoice_lines l ON l.tenant_id = c.tenant_id AND l.id = c.invoice_line_id
                  JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                 WHERE c.tenant_id = NEW.tenant_id AND c.contribution_type = 'new_patient' AND i.issued_at >= public.commission_earned_from()
                   AND i.patient_id = ANY (public.patient_cluster(NEW.tenant_id, NEW.survivor_id) || NEW.merged_id) ORDER BY 1 LOOP
    PERFORM public.commission_line_sync(NEW.tenant_id, v_line, 'patient_merge', 'patient_merge', NEW.id);
  END LOOP;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_patient_merged() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER patient_merges_commission AFTER INSERT OR UPDATE OF undone_at ON public.patient_merges FOR EACH ROW EXECUTE FUNCTION public.commission_patient_merged();--> statement-breakpoint
ALTER TABLE public.patient_merges ENABLE ALWAYS TRIGGER patient_merges_commission;--> statement-breakpoint

-- ── Rule 52: a forgotten BC, and a wrong one ──
CREATE OR REPLACE FUNCTION public.commission_attribute_sale(p_key text, p_invoice uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_attribution_actor();
  i public.invoices;
  cur public.commission_sale_attributions;
  v_id uuid;
  v_closing uuid;
  v_guiding uuid;
  v_approval uuid;
  v_zone text;
  v_named uuid[];
  v_reason text;
BEGIN
  SELECT x.id, x.state INTO v_id, cur.state FROM public.commission_sale_attributions x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN jsonb_build_object('attribution_id', v_id, 'state', cur.state);
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice FOR UPDATE;
  IF i.id IS NULL OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id OR i.counter THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice_not_issued' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'closing_bc_staff_id' - 'guiding_bc_staff_id' - 'reason' <> '{}'::jsonb
     OR NOT (p ? 'closing_bc_staff_id' OR p ? 'guiding_bc_staff_id') OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: attribution' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO cur FROM public.commission_sale_attributions x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND x.state = 'active' FOR UPDATE;
  v_closing := coalesce((p ->> 'closing_bc_staff_id')::uuid, cur.closing_bc_staff_id);
  v_guiding := coalesce((p ->> 'guiding_bc_staff_id')::uuid, cur.guiding_bc_staff_id);
  IF EXISTS (SELECT 1 FROM unnest(ARRAY[v_closing, v_guiding]) s(id) WHERE s.id IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = i.tenant_id AND r.staff_id = s.id AND r.role = 'bc')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_a_bc' USING ERRCODE = '22023';
  END IF;
  v_reason := NULLIF(btrim(coalesce(p ->> 'reason', '')), '');
  -- the people who get something they did not have
  v_named := array_remove(ARRAY[CASE WHEN v_closing IS DISTINCT FROM cur.closing_bc_staff_id THEN v_closing END, CASE WHEN v_guiding IS DISTINCT FROM cur.guiding_bc_staff_id THEN v_guiding END], NULL);
  v_zone := (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id);
  IF (cur.closing_bc_staff_id IS NULL OR cur.closing_bc_staff_id = v_closing) AND (cur.guiding_bc_staff_id IS NULL OR cur.guiding_bc_staff_id = v_guiding)
     -- 0255: filled in at once only by somebody else, on the day of the sale, before a batch that was sent in holds commission of this bill
     AND (cardinality(v_named) = 0 OR NOT a.staff_id = ANY (v_named)
          AND (clock_timestamp() AT TIME ZONE v_zone)::date = (i.issued_at AT TIME ZONE v_zone)::date
          AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.commission_contributions c ON c.tenant_id = l.tenant_id AND c.invoice_line_id = l.id
                            JOIN public.commission_entitlements e ON e.tenant_id = c.tenant_id AND e.contribution_id = c.id
                           WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND public.commission_entitlement_sealed(e.tenant_id, e.id))) THEN
    -- naming the BC is part of the sale until money is received; after that somebody forgot, and says why
    IF length(coalesce(v_reason, 'sale')) NOT BETWEEN 3 AND 500 OR v_reason IS NULL AND cardinality(v_named) > 0
         AND EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND public.commission_line_basis(l.tenant_id, l.id) > 0) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: fill_reason' USING ERRCODE = '22023';
    END IF;
    IF cur.id IS NOT NULL THEN
      UPDATE public.commission_sale_attributions SET state = 'superseded', ended_at = clock_timestamp() WHERE tenant_id = cur.tenant_id AND id = cur.id;
    END IF;
    INSERT INTO public.commission_sale_attributions (tenant_id, branch_id, invoice_id, closing_bc_staff_id, guiding_bc_staff_id, state, source, reason,
                                                     attributed_by, attributed_as, command_key)
    VALUES (i.tenant_id, i.branch_id, i.id, v_closing, v_guiding, 'active', 'command', v_reason, a.staff_id, a.role, p_key)
    RETURNING id INTO v_id;
    PERFORM public.commission_attribution_reconcile(i.tenant_id, i.id, a.staff_id, a.role);
    PERFORM public.audit_append('money_correction', 'commission_attribution', v_id, 'success', 'commission_attributed');
    RETURN jsonb_build_object('attribution_id', v_id, 'state', 'active');
  END IF;
  -- a correction: a pending row the approval activates (its id is the approval subject)
  IF length(coalesce(v_reason, '')) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF NOT a.role = ANY (SELECT unnest(t.requester_roles) FROM public.approval_types t WHERE t.key = 'attribution_correction') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: attribution_request' USING ERRCODE = '42501'; -- 0022, 0182: cashier, manager or finance asks
  END IF;
  v_id := public.uuid_generate_v7();
  v_approval := public.approval_request('attribution_correction', 'commission_sale_attribution', v_id, v_reason, i.branch_id, NULL);
  INSERT INTO public.commission_sale_attributions (id, tenant_id, branch_id, invoice_id, closing_bc_staff_id, guiding_bc_staff_id, state, source, approval_id,
                                                   reason, attributed_by, attributed_as, command_key)
  VALUES (v_id, i.tenant_id, i.branch_id, i.id, v_closing, v_guiding, 'pending_approval', 'correction', v_approval, v_reason, a.staff_id, a.role, p_key);
  RETURN jsonb_build_object('attribution_id', v_id, 'state', 'pending_approval');
EXCEPTION WHEN invalid_text_representation THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: attribution' USING ERRCODE = '22023';
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_attribution_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  sa public.commission_sale_attributions;
  ga public.guiding_bc_assignments;
  pc public.commission_performer_corrections;
BEGIN
  IF NEW.type <> 'attribution_correction' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  IF NEW.subject_kind = 'commission_sale_attribution' THEN
    SELECT * INTO sa FROM public.commission_sale_attributions x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.subject_id AND x.state = 'pending_approval' FOR UPDATE;
    IF sa.id IS NULL THEN
      RETURN NULL;
    END IF;
    IF NEW.state = 'approved' THEN
      UPDATE public.commission_sale_attributions SET state = 'superseded', ended_at = clock_timestamp()
       WHERE tenant_id = sa.tenant_id AND invoice_id = sa.invoice_id AND state = 'active';
      UPDATE public.commission_sale_attributions SET state = 'active' WHERE tenant_id = sa.tenant_id AND id = sa.id;
      PERFORM public.commission_attribution_reconcile(sa.tenant_id, sa.invoice_id, NEW.decided_by, NEW.decided_as);
    ELSE
      UPDATE public.commission_sale_attributions SET state = 'rejected', ended_at = clock_timestamp() WHERE tenant_id = sa.tenant_id AND id = sa.id;
    END IF;
  ELSIF NEW.subject_kind = 'guiding_bc_assignment' THEN
    SELECT * INTO ga FROM public.guiding_bc_assignments x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.subject_id AND x.state = 'pending_approval' FOR UPDATE;
    IF ga.id IS NULL THEN
      RETURN NULL;
    END IF;
    IF NEW.state = 'approved' THEN
      UPDATE public.guiding_bc_assignments SET state = 'superseded', effective_to = coalesce(effective_to, clock_timestamp())
       WHERE tenant_id = ga.tenant_id AND care_plan_id = ga.care_plan_id AND state = 'active';
      UPDATE public.guiding_bc_assignments SET state = 'active' WHERE tenant_id = ga.tenant_id AND id = ga.id;
    ELSE
      UPDATE public.guiding_bc_assignments SET state = 'rejected', effective_to = clock_timestamp() WHERE tenant_id = ga.tenant_id AND id = ga.id;
    END IF;
  ELSIF NEW.subject_kind = 'commission_performer_correction' THEN -- 0255 (rule 60)
    SELECT * INTO pc FROM public.commission_performer_corrections x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.subject_id AND x.state = 'pending_approval' FOR UPDATE;
    IF pc.id IS NULL THEN
      RETURN NULL;
    END IF;
    IF NEW.state <> 'approved' THEN
      UPDATE public.commission_performer_corrections SET state = 'rejected', ended_at = clock_timestamp() WHERE tenant_id = pc.tenant_id AND id = pc.id;
      RETURN NULL;
    END IF;
    IF public.treatment_performer_of(pc.tenant_id, pc.execution_id) <> pc.to_staff_id THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: record_differs' USING ERRCODE = '55000';
    END IF;
    UPDATE public.commission_performer_corrections SET state = 'superseded', ended_at = clock_timestamp() WHERE tenant_id = pc.tenant_id AND execution_id = pc.execution_id AND state = 'active';
    UPDATE public.commission_performer_corrections SET state = 'active' WHERE tenant_id = pc.tenant_id AND id = pc.id;
    PERFORM public.commission_execution_sync(pc.tenant_id, pc.execution_id, 'performer_correction', 'performer_correction', pc.id);
    PERFORM public.commission_session_sync(pc.tenant_id, s.id, 'performer_correction', 'performer_correction', pc.id)
       FROM public.package_sessions s WHERE s.tenant_id = pc.tenant_id AND s.reserved_execution_id = pc.execution_id AND s.state = 'redeemed';
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint

-- ── Rule 60: the medical record names who did it. Signed by the person it names now, or by the supervising doctor of that treatment. ──
CREATE FUNCTION public.treatment_performer_correct(p_key text, p_execution uuid, p_staff uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  v_now uuid := public.treatment_performer_of(e.tenant_id, e.id);
  v_reason text := public.safety_text(jsonb_build_object('reason', p_reason), 'reason', 3, 500, true);
  v_id uuid;
BEGIN
  IF e.state <> 'finished' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_finished' USING ERRCODE = '55000';
  END IF;
  IF a.staff_id IS DISTINCT FROM v_now AND a.staff_id IS DISTINCT FROM e.supervisor_staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: performer_only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                   JOIN public.auth_user u ON u.id = m.account_id AND u.two_factor_enabled WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: second_factor_required' USING ERRCODE = '42501';
  END IF;
  IF p_staff IS NULL OR p_staff = v_now THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: same_performer' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM unnest(ARRAY['doctor','nurse','therapist']) r(role) WHERE public.consent_staff_role(e.tenant_id, p_staff, e.branch_id, r.role)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: performer' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.treatment_performer_corrections (tenant_id, branch_id, visit_id, execution_id, seq, from_staff_id, to_staff_id, reason, signed_by, signed_as, content_hash, command_key)
  VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, 1 + (SELECT count(*) FROM public.treatment_performer_corrections c WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id),
          v_now, p_staff, v_reason, a.staff_id, a.role,
          public.record_hash(jsonb_build_object('execution_id', e.id, 'from', v_now, 'to', p_staff, 'reason', v_reason, 'signed_by', a.staff_id, 'signed_as', a.role)), p_key)
  RETURNING id INTO v_id;
  PERFORM public.audit_append('sign', 'treatment_execution', e.id, 'success', 'treatment_performer_corrected');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_performer_correct(text, uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_performer_correct(text, uuid, uuid, text) TO clinic_app;--> statement-breakpoint
-- The finished treatments of a visit this person may correct, and the people of the branch to choose from.
CREATE FUNCTION public.treatment_performer_choices(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  v_mine jsonb;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  v_mine := coalesce((SELECT jsonb_object_agg(e.id, x.now) FROM public.treatment_executions e CROSS JOIN LATERAL (SELECT public.treatment_performer_of(e.tenant_id, e.id) AS now) x
                       WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND a.staff_id IN (x.now, e.supervisor_staff_id)), '{}'::jsonb);
  RETURN jsonb_build_object('treatments', v_mine, 'people', CASE WHEN v_mine = '{}'::jsonb THEN '[]'::jsonb ELSE coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id) FROM public.staff s
     WHERE s.tenant_id = v.tenant_id AND EXISTS (SELECT 1 FROM unnest(ARRAY['doctor','nurse','therapist']) r(role) WHERE public.consent_staff_role(v.tenant_id, s.id, v.branch_id, r.role))), '[]'::jsonb) END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_performer_choices(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_performer_choices(uuid) TO clinic_app;--> statement-breakpoint

-- ── The commission follows the record, by request ──
CREATE FUNCTION public.commission_performer_actor(OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.tenant_actor_lock() a;
  IF role IS NULL OR role NOT IN ('manager','fo_cashier','finance') OR role IN ('manager','fo_cashier') AND branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not correct the performer of a commission' USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_performer_actor() FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.commission_performer_correct(p_key text, p_execution uuid, p_staff uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_performer_actor();
  e public.treatment_executions;
  o public.commission_performer_corrections;
  v_now uuid;
  v_id uuid;
  v_approval uuid;
  v_reason text := NULLIF(btrim(coalesce(p_reason, '')), '');
BEGIN
  SELECT * INTO o FROM public.commission_performer_corrections x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF o.id IS NOT NULL THEN
    RETURN jsonb_build_object('correction_id', o.id, 'state', o.state);
  END IF;
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = a.tenant_id AND x.id = p_execution FOR UPDATE;
  IF e.id IS NULL OR a.branch_id IS NOT NULL AND e.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: treatment not found' USING ERRCODE = 'P0002';
  END IF;
  IF length(coalesce(v_reason, '')) NOT BETWEEN 3 AND 500 OR p_staff IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF e.state <> 'finished' OR NOT e.counted OR EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = e.tenant_id AND s.reserved_execution_id = e.id AND s.state = 'reversed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_counted' USING ERRCODE = '55000';
  END IF;
  IF public.treatment_performer_of(e.tenant_id, e.id) <> p_staff THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: record_differs' USING ERRCODE = '55000'; -- the medical record is corrected first
  END IF;
  v_now := public.commission_performer_of(e.tenant_id, e.id);
  IF v_now = p_staff THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: same_performer' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.commission_performer_corrections x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id AND x.state = 'pending_approval') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pending' USING ERRCODE = '55000';
  END IF;
  v_id := public.uuid_generate_v7();
  v_approval := public.approval_request('attribution_correction', 'commission_performer_correction', v_id, v_reason, e.branch_id, NULL);
  INSERT INTO public.commission_performer_corrections (id, tenant_id, branch_id, execution_id, from_staff_id, to_staff_id, reason, approval_id, requested_by, requested_as, command_key)
  VALUES (v_id, e.tenant_id, e.branch_id, e.id, v_now, p_staff, v_reason, v_approval, a.staff_id, a.role, p_key);
  RETURN jsonb_build_object('correction_id', v_id, 'state', 'pending_approval');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_performer_correct(text, uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.commission_performer_correct(text, uuid, uuid, text) TO clinic_app;--> statement-breakpoint
-- The treatments whose commission stands on somebody the medical record no longer names, with a waiting request. No patient.
CREATE FUNCTION public.commission_performer_tasks() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_performer_actor();
BEGIN
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('execution_id', e.id, 'treatment', cv.name, 'finished_at', e.finished_at, 'timezone', b.timezone, 'branch', b.name,
             'invoice', (SELECT i.number FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                          WHERE l.tenant_id = e.tenant_id AND l.id = public.commission_execution_line(e.tenant_id, e.id)),
             'from', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = x.pays),
             'to', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = x.record), 'to_id', x.record,
             'pending', EXISTS (SELECT 1 FROM public.commission_performer_corrections q WHERE q.tenant_id = e.tenant_id AND q.execution_id = e.id AND q.state = 'pending_approval')) ORDER BY e.finished_at DESC, e.id)
      FROM (SELECT DISTINCT c.execution_id FROM public.treatment_performer_corrections c WHERE c.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR c.branch_id = a.branch_id)) k
      JOIN public.treatment_executions e ON e.tenant_id = a.tenant_id AND e.id = k.execution_id AND e.state = 'finished' AND e.counted
      CROSS JOIN LATERAL (SELECT public.treatment_performer_of(e.tenant_id, e.id) AS record, public.commission_performer_of(e.tenant_id, e.id) AS pays) x
      JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
      JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
     WHERE x.record <> x.pays AND NOT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = e.tenant_id AND s.reserved_execution_id = e.id AND s.state = 'reversed')), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_performer_tasks() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.commission_performer_tasks() TO clinic_app;--> statement-breakpoint

-- ── Rule 70: what the warnings need. Who holds a clinical role, and which items are medicine. ──
CREATE FUNCTION public.commission_rule_cautions() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_reader();
BEGIN
  IF a.role NOT IN ('owner','finance','manager','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read commission rules' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'clinical_staff', coalesce((SELECT jsonb_agg(DISTINCT r.staff_id) FROM public.staff_roles r WHERE r.tenant_id = a.tenant_id AND r.role IN ('doctor','nurse','therapist','pharmacist')
                                 AND (a.role <> 'manager' OR public.staff_manager_visible(r.staff_id))), '[]'::jsonb),
    'medicine_items', coalesce((SELECT jsonb_agg(DISTINCT si.catalog_item_id) FROM public.stock_items si WHERE si.tenant_id = a.tenant_id AND si.catalog_item_id IS NOT NULL AND public.stock_item_medicine(si)), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_rule_cautions() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.commission_rule_cautions() TO clinic_app;--> statement-breakpoint

-- The simulator: the same formulas as the accrual, for a sale of p.quantity units at p.price each, paid in full, one treatment done.
CREATE OR REPLACE FUNCTION public.commission_rule_simulate(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_reader();
  v_item uuid;
  v_version uuid;
  v_price bigint;
  v_qty integer;
  v_at timestamptz;
  v_base bigint;
  v_cat text;
  v_tax text;
  v_out jsonb := '[]'::jsonb;
  t record;
  v_rule uuid;
  rv public.commission_rule_versions;
  v_asked bigint := 0;
  v_ask bigint;
  v_sales bigint := 0;
  v_amount bigint;
BEGIN
  IF a.role NOT IN ('owner','finance','manager','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not simulate commission' USING ERRCODE = '42501';
  END IF;
  BEGIN
    v_item := (p ->> 'item_id')::uuid;
    v_price := (p ->> 'price')::bigint;
    v_qty := coalesce((p ->> 'quantity')::integer, 1);
    v_at := coalesce((p ->> 'at')::timestamptz, clock_timestamp());
  EXCEPTION WHEN invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: simulation' USING ERRCODE = '22023';
  END;
  IF v_item IS NULL OR v_price IS NULL OR v_price NOT BETWEEN 1 AND 1000000000000 OR v_qty NOT BETWEEN 1 AND 10000 OR v_price * v_qty > 1000000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: simulation' USING ERRCODE = '22023';
  END IF;
  SELECT cv.id, cv.category, cv.tax_category INTO v_version, v_cat, v_tax FROM public.catalog_versions cv
   WHERE cv.tenant_id = a.tenant_id AND cv.item_id = v_item AND cv.state = 'active' ORDER BY cv.version DESC LIMIT 1;
  IF v_version IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: item not found' USING ERRCODE = 'P0002';
  END IF;
  v_base := (public.tax_vat_split(v_price * v_qty, v_tax, coalesce(public.tax_pkp_at(a.tenant_id, v_at, NULL), false))).base;
  FOR t IN SELECT x.type, (p ->> x.k)::uuid AS staff FROM (VALUES (1, 'closing_bc', 'closing_bc_staff_id'), (2, 'guiding_bc', 'guiding_bc_staff_id'),
                                                              (3, 'new_patient', 'registrar_staff_id'), (4, 'performer', 'performer_staff_id')) x(n, type, k)
            WHERE p ? x.k ORDER BY x.n LOOP
    CONTINUE WHEN NOT t.type = ANY (public.commission_item_scopes(a.tenant_id, v_version));
    v_rule := public.commission_rule_at(a.tenant_id, t.type, t.staff, public.commission_staff_role(a.tenant_id, t.staff, t.type), v_item, v_cat, false, v_at);
    SELECT * INTO rv FROM public.commission_rule_versions x WHERE x.tenant_id = a.tenant_id AND x.id = v_rule;
    IF rv.id IS NULL OR public.commission_staff_role(a.tenant_id, t.staff, t.type) IS NULL THEN
      v_ask := 0; v_amount := 0;
    ELSIF t.type = 'performer' THEN
      v_ask := CASE rv.kind WHEN 'fixed' THEN rv.fixed_amount ELSE (round(v_base::numeric / v_qty)::bigint * rv.basis_points + 5000) / 10000 END;
      v_amount := public.commission_performer_amount(a.tenant_id, rv.id, round(v_base::numeric / v_qty)::bigint, v_sales, v_base);
      v_asked := v_asked + v_ask * v_qty;
    ELSE
      v_ask := CASE rv.kind WHEN 'fixed' THEN rv.fixed_amount * v_qty ELSE (v_base * rv.basis_points + 5000) / 10000 END;
      v_amount := least(v_ask, v_base);
      v_sales := v_sales + v_amount;
      v_asked := v_asked + v_ask;
    END IF;
    v_out := v_out || jsonb_build_object('type', t.type, 'staff_id', t.staff, 'rule_version_id', v_rule,
      'kind', rv.kind, 'basis_points', rv.basis_points, 'fixed_amount', rv.fixed_amount, 'pays', rv.id IS NOT NULL AND public.commission_kind_pays(t.type, rv.kind), 'amount', v_amount);
  END LOOP;
  RETURN jsonb_build_object('basis', v_base, 'quantity', v_qty, 'contributions', v_out, 'over', v_asked > v_base);
END
$$;--> statement-breakpoint

-- ── Readers that name the performer or the item ──
CREATE OR REPLACE FUNCTION public.commission_rows_json(p_tenant uuid, p_staff uuid, p_from timestamptz, p_to timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(r ORDER BY r ->> 'at', r ->> 'id'), '[]'::jsonb) FROM (
    SELECT jsonb_build_object('id', e.id, 'kind', 'entitlement', 'at', e.accrued_at, 'type', c.contribution_type, 'amount', e.amount, 'basis', e.basis,
             'item', coalesce((SELECT cv.name FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
                       WHERE l.tenant_id = c.tenant_id AND l.id = c.invoice_line_id),
                      -- 0255: a session of an imported package has no bill; the treatment itself
                      (SELECT cv.name FROM public.treatment_executions te JOIN public.plan_items t ON t.tenant_id = te.tenant_id AND t.id = te.plan_item_id
                         JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id WHERE te.tenant_id = c.tenant_id AND te.id = c.source_id AND c.invoice_line_id IS NULL)),
             'invoice', (SELECT i.number FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                          WHERE l.tenant_id = c.tenant_id AND l.id = c.invoice_line_id),
             'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = e.tenant_id AND b.id = e.branch_id),
             'rule', (SELECT jsonb_build_object('kind', v.kind, 'basis_points', v.basis_points, 'fixed_amount', v.fixed_amount, 'version', v.version)
                        FROM public.commission_rule_versions v WHERE v.tenant_id = c.tenant_id AND v.id = c.rule_version_id)) r
      FROM public.commission_entitlements e JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
     WHERE e.tenant_id = p_tenant AND e.staff_id = p_staff AND e.accrued_at >= p_from AND e.accrued_at < p_to
    UNION ALL
    SELECT jsonb_build_object('id', x.id, 'kind', 'adjustment', 'at', x.adjusted_at, 'type', c.contribution_type, 'amount', x.amount, 'cause', x.cause,
             'after_payout', x.after_payout,
             'item', coalesce((SELECT cv.name FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
                       WHERE l.tenant_id = c.tenant_id AND l.id = c.invoice_line_id),
                      -- 0255: a session of an imported package has no bill; the treatment itself
                      (SELECT cv.name FROM public.treatment_executions te JOIN public.plan_items t ON t.tenant_id = te.tenant_id AND t.id = te.plan_item_id
                         JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id WHERE te.tenant_id = c.tenant_id AND te.id = c.source_id AND c.invoice_line_id IS NULL)),
             'invoice', (SELECT i.number FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                          WHERE l.tenant_id = c.tenant_id AND l.id = c.invoice_line_id),
             'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = x.tenant_id AND b.id = x.branch_id))
      FROM public.commission_adjustments x JOIN public.commission_entitlements e ON e.tenant_id = x.tenant_id AND e.id = x.entitlement_id
      JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
     WHERE x.tenant_id = p_tenant AND x.staff_id = p_staff AND x.adjusted_at >= p_from AND x.adjusted_at < p_to) s(r)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_record_json(e public.treatment_executions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('execution_id', e.id, 'visit_id', e.visit_id, 'plan_item_id', e.plan_item_id, 'name', cv.name, 'started_at', e.started_at, 'finished_at', e.finished_at,
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = e.tenant_id AND b.id = e.branch_id), 'outcome', e.outcome, 'stop_reason', e.stop_reason,
    'room', (SELECT r.name FROM public.rooms r WHERE r.tenant_id = e.tenant_id AND r.id = e.room_id),
    'performer', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = public.treatment_performer_of(e.tenant_id, e.id)),
    'assistant', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.assisting_staff_id),
    'supervisor', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.supervisor_staff_id),
    'materials', coalesce((SELECT jsonb_agg(jsonb_build_object('name', lb.name, 'unit', si.unit, 'amount', g.consumed, 'batch_no', b.batch_no, 'expiry', g.expiry) ORDER BY lb.name, g.expiry, b.batch_no, g.batch_id)
        FROM public.treatment_requests(e) q CROSS JOIN LATERAL public.material_batch_ledger(q.tenant_id, q.id) g
        JOIN public.stock_batches b ON b.tenant_id = q.tenant_id AND b.id = g.batch_id JOIN public.stock_items si ON si.tenant_id = b.tenant_id AND si.id = b.item_id
        CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb WHERE g.consumed > 0), '[]'::jsonb),
    'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('device', d.label, 'area', l.area, 'settings', l.settings) ORDER BY l.recorded_at, l.id)
        FROM public.treatment_device_lines l JOIN public.branch_devices d ON d.tenant_id = l.tenant_id AND d.id = l.device_id
       WHERE l.tenant_id = e.tenant_id AND l.execution_id = e.id AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)), '[]'::jsonb))
    || coalesce((SELECT jsonb_build_object('performer_change', jsonb_build_object('from', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.from_staff_id), 'reason', c.reason,
                          'signed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.signed_by), 'signed_as', c.signed_as, 'signed_at', c.signed_at))
                   FROM public.treatment_performer_corrections c WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id ORDER BY c.seq DESC LIMIT 1), '{}'::jsonb) -- 0255
    FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
   WHERE t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.record_copy_data(p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.record_copy_actor();
  q public.record_copy_requests;
  pt public.patients;
BEGIN
  SELECT * INTO q FROM public.record_copy_requests x WHERE x.tenant_id = a.tenant_id AND x.id = p_request;
  IF NOT FOUND OR q.branch_id <> a.branch_id OR q.requested_by <> a.staff_id AND NOT EXISTS (
       SELECT 1 FROM public.record_copy_tasks t JOIN public.data_subject_requests r ON r.tenant_id = t.tenant_id AND r.id = t.request_id
         JOIN LATERAL public.record_copy_task_copy(t) c ON c.id = q.id
        WHERE t.tenant_id = a.tenant_id AND t.branch_id = a.branch_id
          AND (t.approved_at IS NULL AND r.state <> 'closed' OR t.approved_at > clock_timestamp() - interval '30 days')) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: copy request not found' USING ERRCODE = 'P0002';
  END IF;
  -- The content is read now: after a later signature it would not be what stands in the file.
  IF q.requested_by <> a.staff_id AND public.record_copy_outdated(q) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: copy_outdated' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = q.tenant_id AND id = q.patient_id;
  PERFORM public.audit_append('export', 'record_copy_request', q.id, 'success', 'record_copy_rendered');
  RETURN jsonb_build_object(
    'request_id', q.id, 'requested_at', q.requested_at,
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = q.tenant_id AND b.id = q.branch_id),
    'patient', jsonb_build_object('name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date),
    'scope', jsonb_build_object('all_branches', q.all_branches, 'consented_on', q.consented_on, 'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = q.tenant_id AND b.id = q.branch_id)),
    'clinic', (SELECT legal_name FROM public.tenants WHERE id = q.tenant_id),
    'records', coalesce((SELECT jsonb_agg(jsonb_build_object(
                 'checked_in_at', v.checked_in_at, 'branch_name', b.name, 'timezone', b.timezone,
                 'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.author_id),
                 'signed_at', e.signed_at, 'signed_as', e.signed_as,
                 'signer_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.signed_by),
                 'signer_sip', (SELECT c.number FROM public.staff_credentials c
                                 WHERE c.tenant_id = e.tenant_id AND c.staff_id = e.signed_by AND c.kind = 'sip' AND c.state = 'verified'
                                   AND c.branch_id = e.branch_id AND c.valid_from <= (e.signed_at AT TIME ZONE b.timezone)::date
                                   AND (c.expires_on IS NULL OR c.expires_on >= (e.signed_at AT TIME ZONE b.timezone)::date)
                                 ORDER BY c.valid_from DESC, c.id LIMIT 1),
                 'version', cur.version, 'version_at', cur.created_at, 'version_hash', cur.content_hash,
                 'content', cur.content - 'marks' - 'verifications',
                 'treatments', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'outcome', x.outcome, 'finished_at', x.finished_at,
                                                 'performer', (SELECT display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = public.treatment_performer_of(x.tenant_id, x.id)),
                                                 'notes', coalesce((SELECT jsonb_agg(jsonb_build_object('version', n.version, 'kind', n.kind, 'body', n.body, 'reason', n.reason, 'signed_at', n.signed_at,
                                                               'signed_as', n.signed_as, 'content_hash', n.content_hash, 'signed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = n.tenant_id AND s.id = n.signed_by)) ORDER BY n.version)
                                                             FROM public.treatment_notes n WHERE n.tenant_id = x.tenant_id AND n.execution_id = x.id AND n.signed_at IS NOT NULL), '[]'::jsonb))
                                                 ORDER BY x.finished_at, x.id)
                                          FROM public.treatment_executions x
                                          JOIN public.plan_items pi ON pi.tenant_id = x.tenant_id AND pi.id = x.plan_item_id
                                          JOIN public.catalog_versions cv ON cv.tenant_id = pi.tenant_id AND cv.id = pi.catalog_version_id
                                         WHERE x.tenant_id = e.tenant_id AND x.visit_id = e.visit_id AND x.state = 'finished'), '[]'::jsonb),
                 'prescriptions', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'quantity', i.quantity, 'signa', i.signa, 'external_use', i.external_use)
                                                    ORDER BY i.added_at, i.id)
                                             FROM public.prescriptions p
                                             JOIN public.prescription_items i ON i.tenant_id = p.tenant_id AND i.prescription_id = p.id AND i.removed_at IS NULL
                                             JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id
                                            WHERE p.tenant_id = e.tenant_id AND p.visit_id = e.visit_id AND p.state = 'signed'), '[]'::jsonb),
                 'addenda', public.record_addenda_json(e.tenant_id, e.id))
                 ORDER BY e.signed_at, e.id)
               FROM public.record_copy_scoped(q) e
               CROSS JOIN LATERAL public.record_current(e.tenant_id, e.id) cur
               JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
               JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.export_snapshot_read(p_export uuid, p_gen integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := public.app_tenant_id();
  x public.tenant_exports;
  v_state text;
  v_legal text;
BEGIN
  IF v_tenant IS NULL OR public.app_staff_id() IS NOT NULL OR public.app_acting_role() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: export_snapshot_read requires staffless roleless tenant context' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO x FROM public.tenant_exports e WHERE e.tenant_id = v_tenant AND e.id = p_export;
  IF NOT FOUND OR x.state <> 'running' OR x.generation <> p_gen OR x.lease_until IS NULL OR x.lease_until <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: lease_lost' USING ERRCODE = '55000';
  END IF;
  SELECT r.lifecycle_state INTO v_state FROM public.tenants_registry r WHERE r.id = v_tenant;
  IF v_state IS NULL OR v_state NOT IN ('live','suspended','exit') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tenant_%', coalesce(v_state, 'unknown') USING ERRCODE = '55000';
  END IF;
  SELECT t.legal_name INTO v_legal FROM public.tenants t WHERE t.id = v_tenant;

  RETURN jsonb_build_object(
    'tenant', jsonb_build_object('id', v_tenant, 'legal_name', coalesce(v_legal, '')),
    'tenant_keys', coalesce((
      SELECT jsonb_agg(jsonb_build_object('version', k.version, 'wrapped', k.wrapped) ORDER BY k.version ASC)
        FROM public.tenant_data_keys k WHERE k.tenant_id = v_tenant
    ), '[]'::jsonb),
    'patients', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'mrn', p.mrn, 'full_name', p.full_name, 'birth_date', p.birth_date, 'sex', p.sex,
        'identity_type', p.identity_type, 'identity_enc', p.identity_enc, 'religion', p.religion,
        'occupation', p.occupation, 'education', p.education, 'marital_status', p.marital_status,
        'address', p.address, 'ihs_patient_id', p.ihs_patient_id, 'registered_branch_id', p.registered_branch_id,
        'created_at', p.created_at,
        'phone', (SELECT cp.value FROM public.contact_points cp WHERE cp.tenant_id = p.tenant_id AND cp.patient_id = p.id AND cp.is_primary LIMIT 1)
      ) ORDER BY p.id ASC)
      FROM public.patients p WHERE p.tenant_id = v_tenant
    ), '[]'::jsonb),
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', v.id, 'branch_id', v.branch_id, 'branch_name', b.name, 'patient_id', v.patient_id,
        'kind', v.kind, 'checked_in_at', v.checked_in_at, 'closed_at', v.closed_at
      ) ORDER BY v.checked_in_at ASC, v.id ASC)
      FROM public.visits v JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
      WHERE v.tenant_id = v_tenant
    ), '[]'::jsonb),
    'record_versions', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', rv.id, 'branch_id', rv.branch_id, 'branch_name', b.name, 'examination_id', rv.examination_id,
        'visit_id', e.visit_id, 'patient_id', e.patient_id, 'version', rv.version, 'kind', rv.kind,
        'author_name', st.display_name, 'signed_at', e.signed_at, 'created_at', rv.created_at, 'content', rv.content
      ) ORDER BY rv.created_at ASC, rv.id ASC)
      FROM public.record_versions rv
      JOIN public.examinations e ON e.tenant_id = rv.tenant_id AND e.id = rv.examination_id
      JOIN public.branches b ON b.tenant_id = rv.tenant_id AND b.id = rv.branch_id
      JOIN public.staff st ON st.tenant_id = rv.tenant_id AND st.id = rv.created_by
      WHERE rv.tenant_id = v_tenant
    ), '[]'::jsonb),
    -- HYG-AUDIT-55 (0169): the signed addenda, the only late clinical entry (Pasal 30(6)); exported with the records.
    'record_addenda', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ad.id, 'branch_id', ad.branch_id, 'branch_name', b.name, 'examination_id', ad.examination_id,
        'visit_id', e.visit_id, 'patient_id', e.patient_id, 'seq', ad.seq, 'base_version_id', ad.base_version_id,
        'body', ad.body, 'reason', ad.reason, 'content_hash', ad.content_hash, 'author_name', st.display_name,
        'created_as', ad.created_as, 'created_at', ad.created_at
      ) ORDER BY ad.created_at ASC, ad.id ASC)
      FROM public.record_addenda ad
      JOIN public.examinations e ON e.tenant_id = ad.tenant_id AND e.id = ad.examination_id
      JOIN public.branches b ON b.tenant_id = ad.tenant_id AND b.id = ad.branch_id
      JOIN public.staff st ON st.tenant_id = ad.tenant_id AND st.id = ad.created_by
      WHERE ad.tenant_id = v_tenant
    ), '[]'::jsonb),
    -- 0242: every finished treatment with the signed notes of the person who gave the care; exported with the records.
    'treatments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'execution_id', te.id, 'branch_id', te.branch_id, 'patient_id', tv.patient_id, 'visit_id', te.visit_id, 'treatment', cv.name, 'outcome', te.outcome,
        'started_at', te.started_at, 'finished_at', te.finished_at,
        'performer', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = te.tenant_id AND st.id = public.treatment_performer_of(te.tenant_id, te.id)),
        'note_version', tn.version, 'note_kind', tn.kind, 'note', tn.body, 'reason', tn.reason, 'signed_as', tn.signed_as, 'signed_at', tn.signed_at, 'content_hash', tn.content_hash,
        'signed_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = tn.tenant_id AND st.id = tn.signed_by)
      ) ORDER BY te.finished_at ASC, te.id ASC, tn.version ASC)
      FROM public.treatment_executions te
      JOIN public.visits tv ON tv.tenant_id = te.tenant_id AND tv.id = te.visit_id
      JOIN public.plan_items ti ON ti.tenant_id = te.tenant_id AND ti.id = te.plan_item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = ti.tenant_id AND cv.id = ti.catalog_version_id
      LEFT JOIN public.treatment_notes tn ON tn.tenant_id = te.tenant_id AND tn.execution_id = te.id AND tn.signed_at IS NOT NULL
      WHERE te.tenant_id = v_tenant AND te.state = 'finished'
    ), '[]'::jsonb),
    'media', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id, 'patient_id', m.patient_id, 'content_type', m.content_type, 'sha256', m.sha256,
        'content_b64', encode(bl.content, 'base64')
      ) ORDER BY m.created_at ASC, m.id ASC)
      FROM public.clinical_media m
      JOIN public.clinical_media_blobs bl ON bl.tenant_id = m.tenant_id AND bl.sha256 = m.sha256
      WHERE m.tenant_id = v_tenant AND m.removed_at IS NULL
    ), '[]'::jsonb),
    'invoices', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'branch_id', i.branch_id, 'patient_id', i.patient_id, 'visit_id', i.visit_id,
        'number', i.number, 'state', i.state, 'issued_at', i.issued_at, 'created_at', i.created_at
      ) ORDER BY i.created_at ASC, i.id ASC)
      FROM public.invoices i WHERE i.tenant_id = v_tenant
    ), '[]'::jsonb),
    'invoice_lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', l.id, 'invoice_id', l.invoice_id, 'item_id', l.item_id, 'quantity', l.quantity,
        'unit_price', l.unit_price, 'discount', l.discount, 'line_total', l.line_total,
        'tax_category', l.tax_category, 'vat_base', l.vat_base, 'vat_amount', l.vat_amount, 'created_at', l.created_at
      ) ORDER BY l.created_at ASC, l.id ASC)
      FROM public.invoice_lines l WHERE l.tenant_id = v_tenant
    ), '[]'::jsonb),
    'payments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', y.id, 'branch_id', y.branch_id, 'invoice_id', y.invoice_id, 'patient_id', y.patient_id,
        'method', y.method, 'amount', y.amount, 'is_simulated', y.is_simulated, 'received_at', y.received_at
      ) ORDER BY y.received_at ASC, y.id ASC)
      FROM public.payments y WHERE y.tenant_id = v_tenant
    ), '[]'::jsonb),
    'packages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pk.id, 'sold_branch_id', pk.sold_branch_id, 'patient_id', pk.patient_id, 'invoice_id', pk.invoice_id,
        'item_id', pk.item_id, 'price', pk.price, 'state', pk.state, 'validity_end', pk.validity_end, 'created_at', pk.created_at
      ) ORDER BY pk.created_at ASC, pk.id ASC)
      FROM public.packages pk WHERE pk.tenant_id = v_tenant
    ), '[]'::jsonb),
    'balance_entries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', be.id, 'account_id', be.account_id, 'patient_id', ba.patient_id, 'branch_id', be.branch_id,
        'kind', be.kind, 'amount', be.amount, 'balance_after', be.balance_after, 'created_at', be.created_at
      ) ORDER BY be.seq ASC, be.id ASC)
      FROM public.balance_entries be
      JOIN public.balance_accounts ba ON ba.tenant_id = be.tenant_id AND ba.id = be.account_id
      WHERE be.tenant_id = v_tenant
    ), '[]'::jsonb),
    'receivables', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', rc.id, 'branch_id', rc.branch_id, 'patient_id', rc.patient_id, 'visit_id', rc.visit_id,
        'amount', rc.amount, 'collected_amount', rc.collected_amount, 'written_off_amount', rc.written_off_amount,
        'state', rc.state, 'created_at', rc.created_at
      ) ORDER BY rc.created_at ASC, rc.id ASC)
      FROM public.receivables rc WHERE rc.tenant_id = v_tenant
    ), '[]'::jsonb),
    'journal_entries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', je.id, 'kind', je.kind, 'event', je.event, 'source_kind', je.source_kind,
        'source_id', je.source_id, 'business_date', je.business_date, 'period', je.period, 'posted_at', je.posted_at
      ) ORDER BY je.posted_at ASC, je.id ASC)
      FROM public.journal_entries je WHERE je.tenant_id = v_tenant
    ), '[]'::jsonb),
    'journal_lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', jl.id, 'entry_id', jl.entry_id, 'account_id', jl.account_id, 'branch_id', jl.branch_id,
        'debit', jl.debit, 'credit', jl.credit
      ) ORDER BY jl.id ASC)
      FROM public.journal_lines jl WHERE jl.tenant_id = v_tenant
    ), '[]'::jsonb),
    'leads', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ld.id, 'branch_id', ld.branch_id, 'source', ld.source, 'patient_id', ld.patient_id,
        'contact_name_enc', ld.contact_name_enc, 'contact_phone', ld.contact_phone, 'stage', ld.stage, 'created_at', ld.created_at
      ) ORDER BY ld.created_at ASC, ld.id ASC)
      FROM public.leads ld WHERE ld.tenant_id = v_tenant
    ), '[]'::jsonb),
    'conversations', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', cv.id, 'branch_id', cv.branch_id, 'patient_id', cv.patient_id, 'contact_wa_id', cv.contact_wa_id,
        'contact_name_enc', cv.contact_name_enc, 'state', cv.state, 'last_inbound_at', cv.last_inbound_at, 'created_at', cv.created_at
      ) ORDER BY cv.created_at ASC, cv.id ASC)
      FROM public.conversations cv WHERE cv.tenant_id = v_tenant
    ), '[]'::jsonb),
    'messages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ms.id, 'conversation_id', ms.conversation_id, 'direction', ms.direction, 'kind', ms.kind,
        'body_enc', ms.body_enc, 'status', ms.status, 'created_at', ms.created_at
      ) ORDER BY ms.created_at ASC, ms.id ASC)
      FROM public.messages ms WHERE ms.tenant_id = v_tenant
    ), '[]'::jsonb)
  );
END
$$;--> statement-breakpoint

-- ── Shared functions: one branch each ──
CREATE OR REPLACE FUNCTION public.commission_accrue_line(p_tenant uuid, p_line uuid, p_fact_kind text, p_fact uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  l public.invoice_lines;
  i public.invoices;
  sa public.commission_sale_attributions;
  v_basis bigint;
  v_registrar uuid;
  v_contribution uuid;
BEGIN
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = p_line;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = p_tenant AND x.id = l.invoice_id;
  IF i.id IS NULL OR i.state <> 'issued' THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.receivable_lines rl JOIN public.write_offs w ON w.tenant_id = rl.tenant_id AND w.receivable_id = rl.receivable_id
              WHERE rl.tenant_id = p_tenant AND rl.invoice_line_id = p_line) THEN
    RETURN; -- BILL-23: no commission on a written-off item
  END IF;
  IF EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = p_tenant AND (d.id = l.dispensing_id OR d.invoice_line_id = l.id) AND d.prescription_item_id IS NOT NULL) THEN
    RETURN; -- P03: provisional until the responsible doctor and a lawyer confirm; to pay it, take this check out in a new migration
  END IF;
  IF i.issued_at >= public.commission_earned_from() THEN -- 0255
    PERFORM public.commission_line_earn(p_tenant, p_line, p_fact_kind, p_fact);
    RETURN;
  END IF;
  v_basis := public.commission_line_basis(p_tenant, p_line);
  SELECT * INTO sa FROM public.commission_sale_attributions x WHERE x.tenant_id = p_tenant AND x.invoice_id = i.id AND x.state = 'active';
  v_contribution := public.commission_contribution(p_tenant, i.sold_branch_id, sa.closing_bc_staff_id, 'closing_bc', 'invoice_line', l.id, l.id, i.issued_at);
  PERFORM public.commission_accrue_percent(p_tenant, v_contribution, v_basis, p_fact_kind, p_fact);
  v_contribution := public.commission_contribution(p_tenant, i.sold_branch_id, sa.guiding_bc_staff_id, 'guiding_bc', 'invoice_line', l.id, l.id, i.issued_at);
  PERFORM public.commission_accrue_percent(p_tenant, v_contribution, v_basis, p_fact_kind, p_fact);
  IF i.visit_id IS NOT NULL AND i.patient_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.visits v WHERE v.tenant_id = p_tenant AND v.id <> i.visit_id
          AND v.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, i.patient_id)))
          AND v.checked_in_at < (SELECT v2.checked_in_at FROM public.visits v2 WHERE v2.tenant_id = p_tenant AND v2.id = i.visit_id)) THEN
    SELECT p.created_by INTO v_registrar FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = public.patient_canonical(p_tenant, i.patient_id);
    v_contribution := public.commission_contribution(p_tenant, i.sold_branch_id, v_registrar, 'new_patient', 'invoice_line', l.id, l.id, i.issued_at);
    PERFORM public.commission_accrue_percent(p_tenant, v_contribution, v_basis, p_fact_kind, p_fact);
  END IF;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.approval_subject(p_approval uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  ap public.approvals;
  v_at timestamptz;
  v jsonb;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT x.* INTO ap FROM public.approvals x JOIN public.approval_types t ON t.key = x.type
   WHERE x.tenant_id = a.tenant_id AND x.id = p_approval
     AND (x.requested_by = a.staff_id
          OR a.role = ANY (t.approver_roles)
             AND (a.role = 'owner' OR public.app_branch_allowed(x.branch_id) OR a.role = 'facility_head' AND public.approval_is_tenant_setting_draft(x.tenant_id, x.id)));
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  CASE ap.subject_kind
    WHEN 'purchase_order_request' THEN
      -- as asked, never the draft of today; `previous` is the last one the owner decided (one withdrawn by an edit was never decided);
      -- prices for cost readers only, so not for its requester in another role or at another branch
      SELECT jsonb_build_object('po_id', po.id, 'number', po.number, 'supplier', s.name, 'expected_date', r.expected_date, 'note', r.note, 'po_state', po.state,
               'amount', r.amount, 'owner_from', r.owner_from, 'request_state', r.state,
               'lines', (SELECT jsonb_agg(l || jsonb_build_object('name', lb.name, 'unit', i.unit) ORDER BY lb.name, i.id)
                           FROM jsonb_array_elements(r.lines) l JOIN public.stock_items i ON i.tenant_id = r.tenant_id AND i.id = (l ->> 'item_id')::uuid
                           CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb),
               'previous', (SELECT jsonb_build_object('state', p.state, 'amount', p.amount, 'expected_date', p.expected_date, 'note', p.note,
                                     'lines', (SELECT jsonb_agg(l || jsonb_build_object('name', lb.name, 'unit', i.unit) ORDER BY lb.name, i.id)
                                                 FROM jsonb_array_elements(p.lines) l JOIN public.stock_items i ON i.tenant_id = p.tenant_id AND i.id = (l ->> 'item_id')::uuid
                                                 CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb))
                              FROM public.purchase_order_requests p WHERE p.tenant_id = r.tenant_id AND p.po_id = r.po_id AND p.state IN ('superseded','rejected')
                               AND (p.requested_at, p.id) < (r.requested_at, r.id)
                             ORDER BY p.requested_at DESC, p.id DESC LIMIT 1))
        INTO v FROM public.purchase_order_requests r JOIN public.purchase_orders po ON po.tenant_id = r.tenant_id AND po.id = r.po_id
        JOIN public.suppliers s ON s.tenant_id = po.tenant_id AND s.id = po.supplier_id
       WHERE r.tenant_id = ap.tenant_id AND r.id = ap.subject_id AND r.approval_id = ap.id AND public.stock_cost_readable(r.tenant_id, r.branch_id);
    WHEN 'goods_receipt_review' THEN -- 0234: goods that came without an order, at their cost
      SELECT jsonb_build_object('receipt_id', CASE WHEN r.source_kind = 'goods_receipt' THEN r.source_id END, 'supplier', s.name, 'amount', r.amount, 'owner_from', r.owner_from,
               'request_state', r.state, 'received_at', min(x.received_at), 'delivery_note', min(x.delivery_note), 'reversed', public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id),
               'week_total', w.total, 'week_entries', w.entries,
               'lines', jsonb_agg(jsonb_build_object('name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry, 'quantity', x.quantity, 'unit_price', x.unit_cost) ORDER BY lb.name, x.id))
        INTO v FROM public.goods_receipt_reviews r JOIN public.suppliers s ON s.tenant_id = r.tenant_id AND s.id = r.supplier_id
        JOIN public.supplier_receipts x ON x.tenant_id = r.tenant_id AND x.source_kind = r.source_kind AND x.source_id = r.source_id
        JOIN public.stock_batches b ON b.tenant_id = x.tenant_id AND b.id = x.batch_id JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
        CROSS JOIN LATERAL public.supplier_week(r.tenant_id, r.branch_id, r.supplier_id, r.requested_at) w
       WHERE r.tenant_id = ap.tenant_id AND r.id = ap.subject_id AND r.approval_id = ap.id AND public.stock_cost_readable(r.tenant_id, r.branch_id)
       GROUP BY r.id, r.tenant_id, r.source_kind, r.source_id, r.amount, r.owner_from, r.state, s.name, w.total, w.entries;
    WHEN 'stock_count' THEN
      -- the blind count of stock_count_get: `hidden` for whoever counted, no line and no difference then; `counter` never decides it
      -- valued as a disposal is (0165): the last unit cost of the item at the branch; the value for cost readers only (stock_cost_readable)
      SELECT jsonb_build_object('count_id', c.id, 'started_at', c.started_at, 'threshold_pct', c.threshold_pct, 'total', count(l.id), 'blind', c.blind, 'hidden', h.hidden,
               'counter', public.stock_count_counter(c.tenant_id, c.id, a.staff_id),
               'lines', CASE WHEN h.hidden THEN '[]'::jsonb ELSE coalesce(jsonb_agg(jsonb_build_object('name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry, 'depot', dp.name,
                          'system_qty', l.system_qty, 'counted_qty', l.counted_qty, 'uncosted', sc.last_unit_cost IS NULL,
                          'value', CASE WHEN public.stock_cost_readable(c.tenant_id, c.branch_id) THEN round((l.counted_qty - l.system_qty) * sc.last_unit_cost)::bigint END)
                          ORDER BY lb.name, b.expiry, l.id) FILTER (WHERE l.counted_qty <> l.system_qty), '[]'::jsonb) END)
        INTO v FROM public.stock_counts c CROSS JOIN LATERAL (SELECT public.stock_count_hidden(c, a.staff_id, a.role) AS hidden) h
        JOIN public.stock_count_lines l ON l.tenant_id = c.tenant_id AND l.count_id = c.id
        JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
        LEFT JOIN public.depots dp ON dp.tenant_id = l.tenant_id AND dp.id = l.depot_id
        LEFT JOIN public.stock_costs sc ON sc.tenant_id = c.tenant_id AND sc.branch_id = c.branch_id AND sc.item_id = l.item_id
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id GROUP BY c.tenant_id, c.id, c.blind, c.started_at, c.threshold_pct, h.hidden;
    WHEN 'stock_disposal' THEN
      SELECT jsonb_build_object('item_id', d.item_id, 'name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry, 'quantity', d.quantity,
               'batch_qty', b.quantity, 'cause', d.cause, 'vial', d.vial_id IS NOT NULL, 'owner_level', d.level = 'owner',
               'uncosted', NOT EXISTS (SELECT 1 FROM public.stock_costs sc WHERE sc.tenant_id = d.tenant_id AND sc.branch_id = d.branch_id AND sc.item_id = d.item_id AND sc.last_unit_cost IS NOT NULL),
               'witness', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.witness_id),
               'depot', (SELECT dp.name FROM public.depots dp WHERE dp.tenant_id = d.tenant_id AND dp.id = d.depot_id))
        INTO v FROM public.stock_disposals d JOIN public.stock_batches b ON b.tenant_id = d.tenant_id AND b.id = d.batch_id
        JOIN public.stock_items i ON i.tenant_id = d.tenant_id AND i.id = d.item_id CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE d.tenant_id = ap.tenant_id AND d.id = ap.subject_id AND d.approval_id = ap.id;
    WHEN 'invoice' THEN
      SELECT jsonb_build_object('invoice_id', i.id, 'number', i.number, 'issued_at', i.issued_at, 'items', count(l.id), 'total', coalesce(sum(l.line_total), 0),
               'paid', coalesce(sum(public.kasir_line_paid(l.tenant_id, l.id)), 0))
        INTO v FROM public.invoices i LEFT JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
       WHERE i.tenant_id = ap.tenant_id AND i.id = ap.subject_id GROUP BY i.id, i.number, i.issued_at;
    WHEN 'invoice_line' THEN
      SELECT jsonb_build_object('invoice_id', i.id, 'number', i.number, 'item', cv.name, 'quantity', l.quantity, 'gross', l.unit_price * l.quantity)
        INTO v FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
        JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
       WHERE l.tenant_id = ap.tenant_id AND l.id = ap.subject_id AND l.discount_approval_id = ap.id;
    WHEN 'refund' THEN
      -- 0250: also a payout of the balance (no bill), a refund to the balance that counts as a discount, and one the clinic caused
      SELECT jsonb_build_object('refund_id', r.id, 'number', i.number, 'item', cv.name, 'line_total', l.line_total, 'type', r.kind, 'cause', r.cause, 'destination', r.destination,
               -- the patient's money left on this item (as refund_request counts its room), or in the balance for a payout; other waiting refunds taken off
               'held', CASE WHEN r.kind = 'balance' THEN coalesce((SELECT b.balance FROM public.balance_accounts b WHERE b.tenant_id = r.tenant_id AND b.patient_id = r.patient_id), 0)
                              - coalesce((SELECT sum(o.amount) FROM public.refunds o WHERE o.tenant_id = r.tenant_id AND o.patient_id = r.patient_id AND o.kind = 'balance'
                                                                                        AND o.state IN ('requested','approved') AND o.id <> r.id), 0)
                            ELSE public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id) + CASE WHEN r.state IN ('requested','approved') THEN r.amount ELSE 0 END END,
               -- how it leaves while it is still open: money, of it cash; what this item was given away before (its discount and earlier goodwill)
               'money', g.money, 'cash', g.cash, 'given', CASE WHEN r.kind = 'goodwill' THEN public.line_given_away(l.tenant_id, l.id, r.id) END,
               'returned', r.returned_quantity, 'goods_left', r.goods_left)
        INTO v FROM public.refunds r LEFT JOIN public.invoices i ON i.tenant_id = r.tenant_id AND i.id = r.invoice_id
        LEFT JOIN public.invoice_lines l ON l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id
        LEFT JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
        LEFT JOIN LATERAL public.refund_legs(r.tenant_id, r.patient_id, r.invoice_line_id, r.amount, r.cause) g ON r.state IN ('requested','approved') AND r.destination = 'cash' AND r.cause IS NOT NULL
       WHERE r.tenant_id = ap.tenant_id AND r.id = ap.subject_id AND r.approval_id = ap.id;
    WHEN 'receivable' THEN
      SELECT jsonb_build_object('receivable_id', r.id, 'amount', r.amount, 'collected', r.collected_amount, 'created_at', r.created_at)
        INTO v FROM public.receivables r WHERE r.tenant_id = ap.tenant_id AND r.id = ap.subject_id;
    WHEN 'cash_shift_count' THEN
      SELECT jsonb_build_object('shift_id', c.shift_id, 'opened_at', s.opened_at, 'counted', c.counted_cash, 'expected', c.expected_cash, 'threshold', c.threshold,
               -- 0197: the shift's first, blind count when it differed and this request came with the recount
               'first', (SELECT f.counted_cash FROM public.cash_shift_counts f WHERE f.tenant_id = c.tenant_id AND f.shift_id = c.shift_id AND f.seq = 1 AND f.approval_id IS NULL AND f.id <> c.id AND f.counted_cash <> f.expected_cash),
               'cashier', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = s.tenant_id AND st.id = s.cashier_id))
        INTO v FROM public.cash_shift_counts c JOIN public.cash_shifts s ON s.tenant_id = c.tenant_id AND s.id = c.shift_id
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    WHEN 'payout_batch' THEN
      SELECT jsonb_build_object('batch_id', b.id, 'period', b.period_key, 'recipients', count(l.id), 'gross', coalesce(sum(l.gross), 0),
               'adjustments', coalesce(sum(l.adjustments), 0), 'net', coalesce(sum(l.net_payable), 0),
               'previous', (SELECT jsonb_build_object('period', p.period_key, 'net', (SELECT coalesce(sum(pl.net_payable), 0) FROM public.payout_batch_lines pl WHERE pl.tenant_id = p.tenant_id AND pl.batch_id = p.id))
                              FROM public.payout_batches p WHERE p.tenant_id = b.tenant_id AND p.period_key < b.period_key AND p.state IN ('approved','paid')
                             ORDER BY p.period_key DESC LIMIT 1))
        INTO v FROM public.payout_batches b LEFT JOIN public.payout_batch_lines l ON l.tenant_id = b.tenant_id AND l.batch_id = b.id
       WHERE b.tenant_id = ap.tenant_id AND b.id = ap.subject_id GROUP BY b.tenant_id, b.id, b.period_key;
    WHEN 'commission_sale_attribution' THEN
      SELECT jsonb_build_object('invoice_id', i.id, 'number', i.number, 'closing', cn.display_name, 'guiding', gn.display_name, 'closing_before', co.display_name, 'guiding_before', go.display_name)
        INTO v FROM public.commission_sale_attributions n JOIN public.invoices i ON i.tenant_id = n.tenant_id AND i.id = n.invoice_id
        LEFT JOIN LATERAL (SELECT * FROM public.commission_sale_attributions o WHERE o.tenant_id = n.tenant_id AND o.invoice_id = n.invoice_id AND o.id <> n.id
                              AND (n.state = 'pending_approval' AND o.state = 'active' OR n.state <> 'pending_approval' AND o.state IN ('active','superseded') AND o.attributed_at < n.attributed_at)
                            ORDER BY o.attributed_at DESC, o.id DESC LIMIT 1) o ON true
        LEFT JOIN public.staff cn ON cn.tenant_id = n.tenant_id AND cn.id = n.closing_bc_staff_id LEFT JOIN public.staff gn ON gn.tenant_id = n.tenant_id AND gn.id = n.guiding_bc_staff_id
        LEFT JOIN public.staff co ON co.tenant_id = n.tenant_id AND co.id = o.closing_bc_staff_id LEFT JOIN public.staff go ON go.tenant_id = n.tenant_id AND go.id = o.guiding_bc_staff_id
       WHERE n.tenant_id = ap.tenant_id AND n.id = ap.subject_id AND n.approval_id = ap.id;
    WHEN 'commission_performer_correction' THEN -- 0255
      SELECT jsonb_build_object('treatment', cv.name, 'finished_at', e.finished_at, 'before', o.display_name, 'after', n.display_name, 'patient_id', w.patient_id, 'number', i.number, 'invoice_id', i.id)
        INTO v FROM public.commission_performer_corrections c JOIN public.treatment_executions e ON e.tenant_id = c.tenant_id AND e.id = c.execution_id
        JOIN public.visits w ON w.tenant_id = e.tenant_id AND w.id = e.visit_id
        LEFT JOIN public.invoice_lines l ON l.tenant_id = e.tenant_id AND l.id = public.commission_execution_line(e.tenant_id, e.id)
        LEFT JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
        JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        JOIN public.staff o ON o.tenant_id = c.tenant_id AND o.id = c.from_staff_id JOIN public.staff n ON n.tenant_id = c.tenant_id AND n.id = c.to_staff_id
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    WHEN 'guiding_bc_assignment' THEN
      SELECT jsonb_build_object('patient_id', cp.patient_id, 'guiding', gn.display_name, 'guiding_before', go.display_name)
        INTO v FROM public.guiding_bc_assignments n JOIN public.care_plans cp ON cp.tenant_id = n.tenant_id AND cp.id = n.care_plan_id
        LEFT JOIN LATERAL (SELECT * FROM public.guiding_bc_assignments o WHERE o.tenant_id = n.tenant_id AND o.care_plan_id = n.care_plan_id AND o.id <> n.id
                              AND (n.state = 'pending_approval' AND o.state = 'active' OR n.state <> 'pending_approval' AND o.state IN ('active','superseded') AND o.assigned_at < n.assigned_at)
                            ORDER BY o.assigned_at DESC, o.id DESC LIMIT 1) o ON true
        LEFT JOIN public.staff gn ON gn.tenant_id = n.tenant_id AND gn.id = n.staff_id LEFT JOIN public.staff go ON go.tenant_id = n.tenant_id AND go.id = o.staff_id
       WHERE n.tenant_id = ap.tenant_id AND n.id = ap.subject_id AND n.approval_id = ap.id;
    WHEN 'setting_version' THEN
      SELECT CASE WHEN x.state IN ('active','superseded') THEN x.effective_from - interval '1 microsecond' ELSE coalesce(ap.decided_at, clock_timestamp()) END
        INTO v_at FROM public.setting_versions x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.subject_id;
      SELECT jsonb_build_object('key', x.key, 'branch_id', x.branch_id, 'value', x.value, 'before', public.setting_value_at(x.key, x.branch_id, v_at))
        INTO v FROM public.setting_versions x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.subject_id AND x.approval_id = ap.id;
    WHEN 'transfer_decision' THEN -- 0247: the loss of a transfer as its manager asked it
      SELECT jsonb_build_object('transfer_id', d.transfer_id, 'from_branch', bf.name, 'to_branch', bt.name, 'name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry,
               'difference', f.kind, 'sent', l.quantity, 'short', f.quantity, 'lost', d.lost, 'found_from', d.found_from, 'found_to', d.found_to,
               'owner_level', d.level = 'owner', 'special', f.special, 'uncosted', d.lost_uncosted > 0, 'request_state', d.state)
        INTO v FROM public.depot_transfer_decisions d JOIN public.depot_transfer_differences f ON f.tenant_id = d.tenant_id AND f.id = d.difference_id
        JOIN public.depot_transfer_lines l ON l.tenant_id = f.tenant_id AND l.id = f.line_id JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.source_batch_id
        JOIN public.branches bf ON bf.tenant_id = l.tenant_id AND bf.id = l.from_branch_id JOIN public.branches bt ON bt.tenant_id = l.tenant_id AND bt.id = l.to_branch_id
        JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE d.tenant_id = ap.tenant_id AND d.id = ap.subject_id AND d.approval_id = ap.id;
    WHEN 'patient_merge_shortage' THEN -- P19: who is short after a merge was undone, and who used it
      SELECT jsonb_build_object('patient_id', s.patient_id, 'patient', p.full_name, 'mrn', p.mrn, 'used_by', q.full_name, 'used_by_mrn', q.mrn, 'amount', s.amount, 'undone_at', m.undone_at,
               'moved', coalesce((SELECT sum(b.amount) FROM public.balance_entries b WHERE b.tenant_id = m.tenant_id AND b.kind = 'merge_undo_in' AND b.source_kind = 'patient_merge' AND b.source_id = m.id), 0))
        INTO v FROM public.patient_merge_shortages s JOIN public.patient_merges m ON m.tenant_id = s.tenant_id AND m.id = s.merge_id
        JOIN public.patients p ON p.tenant_id = s.tenant_id AND p.id = s.patient_id
        JOIN public.patients q ON q.tenant_id = s.tenant_id AND q.id = CASE WHEN s.patient_id = m.merged_id THEN m.survivor_id ELSE m.merged_id END
       WHERE s.tenant_id = ap.tenant_id AND s.id = ap.subject_id AND s.approval_id = ap.id;
    WHEN 'letter_correction' THEN
      SELECT jsonb_build_object('letter_id', c.letter_id) INTO v FROM public.medical_letter_corrections c
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    ELSE
      RETURN NULL;
  END CASE;
  RETURN v || jsonb_build_object('kind', ap.subject_kind);
END
$$;
