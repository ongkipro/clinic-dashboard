-- 0269_commission_recovery: c-com-2
-- P11 (rulebook 58, 66, 78, 79, 80, 105; the switched-off part of 56): what a person owes back is taken from at most half of what a batch earns them, the
-- payout clears commission owed and staff debt per branch, the owner's decision on a debt is posted, and K17 is unpaid commission only.
-- Expand only. Batches submitted before it keep their lines (recovered IS NULL) and are read without a branch.

-- ── What a line took, and per branch ──
ALTER TABLE "payout_batch_lines" ADD COLUMN "lowered" bigint;--> statement-breakpoint
ALTER TABLE "payout_batch_lines" ADD COLUMN "recovered" bigint;--> statement-breakpoint
ALTER TABLE "payout_batch_lines" ADD COLUMN "set_off" bigint;--> statement-breakpoint
ALTER TABLE "payout_batch_lines" DROP CONSTRAINT "payout_batch_lines_check";--> statement-breakpoint
-- The half is part of the table: set_off is the same money coming back (rule 56), the rest never takes more than half of what is left.
ALTER TABLE "payout_batch_lines" ADD CONSTRAINT "payout_batch_lines_check" CHECK ("payout_batch_lines"."gross" >= 0 and "payout_batch_lines"."adjustments" <= 0 and "payout_batch_lines"."carry_forward_in" >= 0 and "payout_batch_lines"."net_payable" >= 0 and "payout_batch_lines"."carry_forward_out" >= 0
      and "payout_batch_lines"."net_payable" - "payout_batch_lines"."carry_forward_out" = "payout_batch_lines"."gross" + "payout_batch_lines"."adjustments" - "payout_batch_lines"."carry_forward_in"
      and num_nonnulls("payout_batch_lines"."lowered", "payout_batch_lines"."recovered", "payout_batch_lines"."set_off") in (0, 3)
      and case when "payout_batch_lines"."recovered" is null then "payout_batch_lines"."net_payable" = 0 or "payout_batch_lines"."carry_forward_out" = 0
               else "payout_batch_lines"."lowered" between 0 and "payout_batch_lines"."gross" and "payout_batch_lines"."set_off" between 0 and "payout_batch_lines"."recovered"
                    and "payout_batch_lines"."net_payable" = "payout_batch_lines"."gross" - "payout_batch_lines"."lowered" - "payout_batch_lines"."recovered"
                    and 2 * ("payout_batch_lines"."recovered" - "payout_batch_lines"."set_off") <= "payout_batch_lines"."gross" - "payout_batch_lines"."lowered" - "payout_batch_lines"."set_off" end);--> statement-breakpoint
CREATE TABLE "payout_batch_branches" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"earned" bigint NOT NULL,
	"lowered" bigint NOT NULL,
	"lowered_debt" bigint NOT NULL,
	"debt_in" bigint NOT NULL,
	"debt_new" bigint NOT NULL,
	"recovered" bigint NOT NULL,
	"paid" bigint NOT NULL,
	CONSTRAINT "payout_batch_branches_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "payout_batch_branches_key" UNIQUE("tenant_id","batch_id","staff_id","branch_id"),
	CONSTRAINT "payout_batch_branches_check" CHECK ("payout_batch_branches"."lowered" between 0 and "payout_batch_branches"."earned" and "payout_batch_branches"."lowered_debt" between 0 and "payout_batch_branches"."lowered"
      and "payout_batch_branches"."debt_in" >= 0 and "payout_batch_branches"."debt_new" >= 0 and "payout_batch_branches"."recovered" between 0 and "payout_batch_branches"."debt_in" + "payout_batch_branches"."debt_new"
      and "payout_batch_branches"."paid" between 0 and "payout_batch_branches"."earned" - "payout_batch_branches"."lowered")
);
--> statement-breakpoint
CREATE TABLE "staff_debt_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"receivable_id" uuid NOT NULL,
	"decision_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount" bigint NOT NULL,
	"method" text,
	"received_on" date,
	"reference" text,
	"reason" text,
	"decided_by" uuid NOT NULL,
	"decided_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"command_key" text NOT NULL,
	CONSTRAINT "staff_debt_entries_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "staff_debt_entries_command_key" UNIQUE("tenant_id","command_key","kind","branch_id"),
	CONSTRAINT "staff_debt_entries_check" CHECK ("staff_debt_entries"."amount" between 1 and 1000000000000 and "staff_debt_entries"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and case "staff_debt_entries"."kind" when 'collected' then coalesce("staff_debt_entries"."method" in ('transfer','petty_cash','salary'), false) and num_nonnulls("staff_debt_entries"."received_on", "staff_debt_entries"."reference") = 2 and length(btrim("staff_debt_entries"."reference")) between 1 and 40
               when 'waived' then num_nonnulls("staff_debt_entries"."method", "staff_debt_entries"."received_on", "staff_debt_entries"."reference") = 0 and coalesce(length(btrim("staff_debt_entries"."reason")) between 3 and 500, false) else false end)
);
--> statement-breakpoint
ALTER TABLE "staff_commission_receivables" ADD COLUMN "closed_as" text;--> statement-breakpoint
ALTER TABLE "staff_commission_receivables" ADD CONSTRAINT "staff_commission_receivables_closed_check" CHECK ("staff_commission_receivables"."closed_as" is null or "staff_commission_receivables"."state" <> 'open' and "staff_commission_receivables"."closed_as" in ('decided','recovered'));--> statement-breakpoint
ALTER TABLE "payout_batch_branches" ADD CONSTRAINT "payout_batch_branches_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_batch_branches" ADD CONSTRAINT "payout_batch_branches_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."payout_batches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_batch_branches" ADD CONSTRAINT "payout_batch_branches_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_batch_branches" ADD CONSTRAINT "payout_batch_branches_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_debt_entries" ADD CONSTRAINT "staff_debt_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_debt_entries" ADD CONSTRAINT "staff_debt_entries_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_debt_entries" ADD CONSTRAINT "staff_debt_entries_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_debt_entries" ADD CONSTRAINT "staff_debt_entries_receivable_fk" FOREIGN KEY ("tenant_id","receivable_id") REFERENCES "public"."staff_commission_receivables"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_debt_entries" ADD CONSTRAINT "staff_debt_entries_decided_by_fk" FOREIGN KEY ("tenant_id","decided_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payout_batch_branches_staff_idx" ON "payout_batch_branches" USING btree ("tenant_id","staff_id");--> statement-breakpoint
CREATE INDEX "staff_debt_entries_staff_idx" ON "staff_debt_entries" USING btree ("tenant_id","staff_id");--> statement-breakpoint
GRANT SELECT ("closed_as") ON public.staff_commission_receivables TO clinic_app, clinic_operator;--> statement-breakpoint
ALTER TABLE public.payout_batch_branches ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY payout_batch_branches_read ON public.payout_batch_branches FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.commission_readable(tenant_id, staff_id));--> statement-breakpoint
GRANT SELECT ON public.payout_batch_branches TO clinic_app;--> statement-breakpoint
CREATE POLICY payout_batch_branches_operator_read ON public.payout_batch_branches FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.payout_batch_branches', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.payout_batch_branches TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER payout_batch_branches_insert_only BEFORE UPDATE OR DELETE ON public.payout_batch_branches FOR EACH ROW EXECUTE FUNCTION public.payout_batch_children_guard();--> statement-breakpoint
ALTER TABLE public.payout_batch_branches ENABLE ALWAYS TRIGGER payout_batch_branches_insert_only;--> statement-breakpoint
CREATE TRIGGER payout_batch_branches_no_truncate BEFORE TRUNCATE ON public.payout_batch_branches FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.payout_batch_branches ENABLE ALWAYS TRIGGER payout_batch_branches_no_truncate;--> statement-breakpoint
ALTER TABLE public.staff_debt_entries ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY staff_debt_entries_read ON public.staff_debt_entries FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.commission_readable(tenant_id, staff_id));--> statement-breakpoint
GRANT SELECT (id, tenant_id, branch_id, staff_id, receivable_id, decision_id, kind, amount, method, received_on, reference, decided_by, decided_at) ON public.staff_debt_entries TO clinic_app;--> statement-breakpoint
CREATE POLICY staff_debt_entries_operator_read ON public.staff_debt_entries FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.staff_debt_entries', tenant_id, id));--> statement-breakpoint
GRANT SELECT (id, tenant_id, branch_id, staff_id, receivable_id, decision_id, kind, amount, method, received_on, decided_by, decided_at) ON public.staff_debt_entries TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER staff_debt_entries_insert_only BEFORE UPDATE OR DELETE ON public.staff_debt_entries FOR EACH ROW EXECUTE FUNCTION public.commission_insert_only();--> statement-breakpoint
ALTER TABLE public.staff_debt_entries ENABLE ALWAYS TRIGGER staff_debt_entries_insert_only;--> statement-breakpoint
CREATE TRIGGER staff_debt_entries_no_truncate BEFORE TRUNCATE ON public.staff_debt_entries FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.staff_debt_entries ENABLE ALWAYS TRIGGER staff_debt_entries_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.payout_batch_branches', 'tenant-ledger', 'commission', '{owner,finance,auditor,manager,bc,doctor,nurse,therapist,fo_cashier,central_cs,pharmacist}', 'commission_batch_submit (src/modules/commission)', 'the branch that earned or took back; the recipient reads its own rows'),
  ('public.staff_debt_entries', 'tenant-ledger', 'commission', '{owner,finance,auditor,manager,bc,doctor,nurse,therapist,fo_cashier,central_cs,pharmacist}', 'staff_debt_decide (src/modules/commission)', 'the branch of the debt; the recipient reads its own rows');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.payout_batch_branches', 'money_total'), ('public.staff_debt_entries', 'personal');--> statement-breakpoint
-- Rule 56, second check: switched off until a lawyer's written answer is recorded in Kepatuhan.
INSERT INTO public.compliance_obligations (key, scope, label, area, config_kind, valid_months) VALUES
  ('commission_same_money_advice', 'tenant', 'Jawaban ahli hukum: komisi dari uang yang sama diperhitungkan penuh', 'legal', NULL, 12);--> statement-breakpoint
INSERT INTO public.feature_gates (key, obligation_key) VALUES ('commission_same_money', 'commission_same_money_advice');--> statement-breakpoint

-- ── Paid or not: only an earning in a batch with state 'paid' makes a debt ──
CREATE FUNCTION public.commission_entitlement_paid(p_tenant uuid, p_entitlement uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.payout_batch_items bi JOIN public.payout_batches b ON b.tenant_id = bi.tenant_id AND b.id = bi.batch_id
                  WHERE bi.tenant_id = p_tenant AND bi.entitlement_id = p_entitlement AND b.state = 'paid')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_entitlement_paid(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- commission_reduce (from 0102_commission.sql): a debt only once the earning was paid; until then a correction lowers what is still owed
CREATE OR REPLACE FUNCTION public.commission_reduce(p_tenant uuid, p_contribution uuid, p_amount bigint, p_cause text, p_fact_kind text, p_fact uuid) RETURNS bigint
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e record;
  v_left bigint := p_amount;
  v_take bigint;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN 0;
  END IF;
  FOR e IN SELECT x.id, x.branch_id, x.staff_id,
                  x.amount + coalesce((SELECT sum(a.amount) FROM public.commission_adjustments a WHERE a.tenant_id = x.tenant_id AND a.entitlement_id = x.id), 0) AS remaining
             FROM public.commission_entitlements x
            WHERE x.tenant_id = p_tenant AND x.contribution_id = p_contribution
            ORDER BY x.accrued_at DESC, x.id DESC LOOP
    EXIT WHEN v_left <= 0;
    CONTINUE WHEN e.remaining <= 0;
    v_take := least(v_left, e.remaining);
    INSERT INTO public.commission_adjustments (tenant_id, branch_id, entitlement_id, staff_id, amount, cause, fact_kind, fact_id, after_payout)
    VALUES (p_tenant, e.branch_id, e.id, e.staff_id, -v_take, p_cause, p_fact_kind, p_fact, public.commission_entitlement_paid(p_tenant, e.id))
    ON CONFLICT (tenant_id, entitlement_id, fact_kind, fact_id) DO NOTHING;
    IF FOUND THEN
      v_left := v_left - v_take;
    END IF;
  END LOOP;
  RETURN p_amount - v_left;
END
$$;--> statement-breakpoint

-- ── What a person still owes, per branch: taken back, less recovered, less what the owner decided ──
-- Lines from before this migration have no branch, so their open rest lies at the branches of the corrections they held, the largest first.
CREATE FUNCTION public.commission_debt(p_tenant uuid, p_staff uuid) RETURNS TABLE (branch_id uuid, amount bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH old AS (
    SELECT greatest(0, coalesce((SELECT sum(l.carry_forward_out - l.carry_forward_in) FROM public.payout_batch_lines l WHERE l.tenant_id = p_tenant AND l.staff_id = p_staff AND l.recovered IS NULL), 0)
      - coalesce((SELECT sum(r.amount) FROM public.staff_commission_receivables r WHERE r.tenant_id = p_tenant AND r.staff_id = p_staff AND r.state <> 'open' AND r.closed_as IS NULL), 0)) AS v),
  back AS (
    SELECT x.branch_id AS br, -sum(x.amount) AS v FROM public.payout_batch_items i
      JOIN public.payout_batch_lines l ON l.tenant_id = i.tenant_id AND l.batch_id = i.batch_id AND l.staff_id = i.staff_id AND l.recovered IS NULL
      JOIN public.commission_adjustments x ON x.tenant_id = i.tenant_id AND x.id = i.adjustment_id
     WHERE i.tenant_id = p_tenant AND i.staff_id = p_staff
       AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items e WHERE e.tenant_id = i.tenant_id AND e.batch_id = i.batch_id AND e.entitlement_id = x.entitlement_id)
     GROUP BY x.branch_id),
  q (br, v) AS (
    SELECT k.br, greatest(0, least(k.v, old.v - (k.hi - k.v))) FROM (SELECT back.*, sum(back.v) OVER (ORDER BY back.v DESC, back.br) AS hi FROM back) k, old
    UNION ALL
    SELECT b.branch_id, b.debt_new - b.recovered FROM public.payout_batch_branches b WHERE b.tenant_id = p_tenant AND b.staff_id = p_staff
    UNION ALL
    SELECT e.branch_id, -e.amount FROM public.staff_debt_entries e WHERE e.tenant_id = p_tenant AND e.staff_id = p_staff)
  SELECT q.br, sum(q.v)::bigint FROM q GROUP BY q.br HAVING sum(q.v) > 0
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_debt(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- commission_carry_in (from 0102): the debt a batch starts with. An open case no longer leaves the batches (rule 66): only a decision or a recovery ends it.
CREATE OR REPLACE FUNCTION public.commission_carry_in(p_tenant uuid, p_staff uuid, p_before timestamptz) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT sum(d.amount) FROM public.commission_debt(p_tenant, p_staff) d), 0)::bigint
$$;--> statement-breakpoint

-- ── What a batch holds. One source for the submit and for the preview of a draft ──
-- earned: not yet in a batch. lowered: a correction of an earning of this same batch, whenever it was made. debt: a correction of an earning that was paid.
-- A correction of an earning in another batch that is approved and not yet paid waits.
CREATE FUNCTION public.commission_batch_candidates(p_tenant uuid, p_batch uuid)
RETURNS TABLE (staff_id uuid, branch_id uuid, entitlement_id uuid, adjustment_id uuid, amount bigint, part text, booked_as_debt boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH b AS (SELECT x.period_end FROM public.payout_batches x WHERE x.tenant_id = p_tenant AND x.id = p_batch),
  e AS (SELECT y.* FROM public.commission_entitlements y, b WHERE y.tenant_id = p_tenant AND y.accrued_at < b.period_end AND y.amount > 0
           AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = y.tenant_id AND i.entitlement_id = y.id))
  SELECT e.staff_id, e.branch_id, e.id, NULL::uuid, e.amount, 'earned', false FROM e
  UNION ALL
  SELECT x.staff_id, x.branch_id, NULL, x.id, x.amount, CASE WHEN e.id IS NOT NULL THEN 'lowered' ELSE 'debt' END, x.after_payout
    FROM public.commission_adjustments x CROSS JOIN b LEFT JOIN e ON e.id = x.entitlement_id
   WHERE x.tenant_id = p_tenant AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = x.tenant_id AND i.adjustment_id = x.id)
     AND (e.id IS NOT NULL OR x.adjusted_at < b.period_end AND public.commission_entitlement_paid(x.tenant_id, x.entitlement_id))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_batch_candidates(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- Rule 56: commission on money that came back to a patient's balance and was spent again for the same staff member. Per patient the smaller of what was
-- taken back and what was earned again from the balance, less what earlier batches already saw.
-- lazy: per patient, not per rupiah of the balance; trace the balance entries when the lawyer's answer asks for it.
CREATE FUNCTION public.commission_same_money(p_tenant uuid, p_staff uuid, p_batch uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH it AS (
    SELECT c.entitlement_id, c.adjustment_id, true AS now FROM public.commission_batch_candidates(p_tenant, p_batch) c WHERE c.staff_id = p_staff AND c.part <> 'lowered'
    UNION ALL
    SELECT i.entitlement_id, i.adjustment_id, false FROM public.payout_batch_items i WHERE i.tenant_id = p_tenant AND i.staff_id = p_staff
       AND (i.entitlement_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.commission_adjustments x WHERE x.tenant_id = i.tenant_id AND x.id = i.adjustment_id
              AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items e WHERE e.tenant_id = i.tenant_id AND e.batch_id = i.batch_id AND e.entitlement_id = x.entitlement_id)))),
  k AS (
    SELECT it.now, public.patient_canonical(p_tenant, inv.patient_id) AS patient, x.adjusted_at, e.accrued_at,
           CASE WHEN x.id IS NOT NULL THEN -x.amount ELSE 0 END AS back,
           CASE WHEN x.id IS NULL THEN floor(e.amount::numeric * coalesce((SELECT sum(a.amount) FROM public.payment_allocations a WHERE a.tenant_id = p_tenant AND a.invoice_line_id = l.id AND a.method = 'balance' AND NOT a.is_simulated), 0)
                                             / nullif((SELECT sum(a.amount) FROM public.payment_allocations a WHERE a.tenant_id = p_tenant AND a.invoice_line_id = l.id AND NOT a.is_simulated), 0)) ELSE 0 END AS again
      FROM it LEFT JOIN public.commission_adjustments x ON x.tenant_id = p_tenant AND x.id = it.adjustment_id AND x.cause IN ('refund','interrupted','package_close','substitution','session_reversal')
      JOIN public.commission_entitlements e ON e.tenant_id = p_tenant AND e.id = coalesce(it.entitlement_id, x.entitlement_id)
      JOIN public.commission_contributions c ON c.tenant_id = p_tenant AND c.id = e.contribution_id
      JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = c.invoice_line_id
      JOIN public.invoices inv ON inv.tenant_id = p_tenant AND inv.id = l.invoice_id AND inv.patient_id IS NOT NULL),
  f AS (SELECT k.*, min(k.adjusted_at) OVER (PARTITION BY k.patient) AS since FROM k),
  s AS (SELECT f.patient, sum(f.back) AS back, sum(f.back) FILTER (WHERE NOT f.now) AS back0, sum(f.again) FILTER (WHERE f.accrued_at > f.since) AS again,
               sum(f.again) FILTER (WHERE f.accrued_at > f.since AND NOT f.now) AS again0 FROM f GROUP BY f.patient)
  SELECT coalesce(sum(least(s.back, coalesce(s.again, 0)) - least(coalesce(s.back0, 0), coalesce(s.again0, 0))), 0)::bigint FROM s
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_same_money(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- Per person and branch. The half is fixed here (rule 58: no setting). A debt is met at its own branch first; what that branch did not earn comes from the
-- person's other branches, so earned - lowered - recovered - paid is what one branch paid for another (inter-branch clearing) and sums to zero.
CREATE FUNCTION public.commission_batch_split(p_tenant uuid, p_batch uuid)
RETURNS TABLE (staff_id uuid, branch_id uuid, earned bigint, lowered bigint, lowered_debt bigint, debt_in bigint, debt_new bigint, recovered bigint, paid bigint, set_off bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH c AS (
    SELECT x.staff_id AS st, x.branch_id AS br, coalesce(sum(x.amount) FILTER (WHERE x.part = 'earned'), 0) AS earned, coalesce(-sum(x.amount) FILTER (WHERE x.part = 'lowered'), 0) AS lowered,
           coalesce(-sum(x.amount) FILTER (WHERE x.part = 'lowered' AND x.booked_as_debt), 0) AS lowered_debt, coalesce(-sum(x.amount) FILTER (WHERE x.part = 'debt'), 0) AS debt_new
      FROM public.commission_batch_candidates(p_tenant, p_batch) x GROUP BY 1, 2),
  p AS (SELECT c.st FROM c UNION SELECT l.staff_id FROM public.payout_batch_lines l WHERE l.tenant_id = p_tenant AND l.carry_forward_out > 0),
  d AS (SELECT p.st, q.branch_id AS br, q.amount FROM p CROSS JOIN LATERAL public.commission_debt(p_tenant, p.st) q),
  m AS (SELECT st, br, coalesce(c.earned, 0) AS earned, coalesce(c.lowered, 0) AS lowered, coalesce(c.lowered_debt, 0) AS lowered_debt, coalesce(d.amount, 0) AS debt_in, coalesce(c.debt_new, 0) AS debt_new,
               coalesce(c.earned, 0) - coalesce(c.lowered, 0) AS e, coalesce(d.amount, 0) + coalesce(c.debt_new, 0) AS o FROM c FULL JOIN d USING (st, br)),
  s AS (SELECT m.st, sum(m.e) AS e, sum(m.o) AS o FROM m GROUP BY m.st),
  t AS (SELECT s.*, CASE WHEN s.o > 0 AND public.feature_gate_open('commission_same_money') THEN least(s.e, s.o, public.commission_same_money(p_tenant, s.st, p_batch)) ELSE 0 END AS so FROM s),
  r AS (SELECT t.st, t.so, t.so + least(t.o - t.so, floor((t.e - t.so) / 2)) AS v FROM t),
  own AS (SELECT m.*, r.so, r.v, greatest(0, least(m.e, m.o, r.v - coalesce(sum(least(m.e, m.o)) OVER (PARTITION BY m.st ORDER BY m.br ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0))) AS self FROM m JOIN r USING (st)),
  rest AS (SELECT own.*, own.v - sum(own.self) OVER (PARTITION BY own.st) AS more,
                  coalesce(sum(own.o - own.self) OVER w, 0) AS o_before, coalesce(sum(own.e - own.self) OVER w, 0) AS e_before
             FROM own WINDOW w AS (PARTITION BY own.st ORDER BY own.br ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING))
  SELECT z.st, z.br, z.earned::bigint, z.lowered::bigint, z.lowered_debt::bigint, z.debt_in::bigint, z.debt_new::bigint,
         (z.self + greatest(0, least(z.o - z.self, z.more - z.o_before)))::bigint,
         (z.e - z.self - greatest(0, least(z.e - z.self, z.more - z.e_before)))::bigint, z.so::bigint
    FROM rest z
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_batch_split(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- commission_batch_submit (from 0163_sweep_klinis_p2.sql): the split of commission_batch_split, one line per person and one row per branch
CREATE OR REPLACE FUNCTION public.commission_batch_submit(p_batch uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_batch_actor(ARRAY['finance']);
  b public.payout_batches;
  v_approval uuid;
  v_total bigint;
BEGIN
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF b.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_draft' USING ERRCODE = '55000';
  END IF;
  IF b.period_end > clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: period_open' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.payout_batches x WHERE x.tenant_id = b.tenant_id AND x.period_start < b.period_start AND x.state IN ('draft','pending_approval')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: earlier_batch_open' USING ERRCODE = '55000';
  END IF;
  -- a draft never holds items or lines (they go with a rejection), so the batch always materializes afresh at submit. One statement: every part reads the
  -- books as they were before it.
  WITH z AS MATERIALIZED (SELECT * FROM public.commission_batch_split(b.tenant_id, b.id)),
  l AS (INSERT INTO public.payout_batch_lines (tenant_id, batch_id, staff_id, gross, adjustments, carry_forward_in, net_payable, carry_forward_out, lowered, recovered, set_off)
        SELECT b.tenant_id, b.id, z.staff_id, sum(z.earned), -sum(z.lowered + z.debt_new), sum(z.debt_in), sum(z.paid), sum(z.debt_in + z.debt_new - z.recovered),
               sum(z.lowered), sum(z.recovered), max(z.set_off) FROM z GROUP BY z.staff_id),
  i AS (INSERT INTO public.payout_batch_items (tenant_id, batch_id, staff_id, entitlement_id, adjustment_id, amount)
        SELECT b.tenant_id, b.id, c.staff_id, c.entitlement_id, c.adjustment_id, c.amount FROM public.commission_batch_candidates(b.tenant_id, b.id) c)
  INSERT INTO public.payout_batch_branches (tenant_id, batch_id, staff_id, branch_id, earned, lowered, lowered_debt, debt_in, debt_new, recovered, paid)
  SELECT b.tenant_id, b.id, z.staff_id, z.branch_id, z.earned, z.lowered, z.lowered_debt, z.debt_in, z.debt_new, z.recovered, z.paid FROM z;
  SELECT coalesce(sum(l.net_payable), 0)::bigint INTO v_total FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id;
  v_approval := public.approval_request('commission_batch', 'payout_batch', b.id, 'Batch komisi ' || b.period_key, NULL, NULLIF(v_total, 0));
  UPDATE public.payout_batches SET state = 'pending_approval', approval_id = v_approval, submitted_by = a.staff_id, submitted_at = clock_timestamp()
   WHERE tenant_id = b.tenant_id AND id = b.id;
  RETURN v_approval;
END
$$;--> statement-breakpoint
-- commission_batch_sync (from 0102_commission.sql): a rejected batch lets its branch rows go before its lines
CREATE OR REPLACE FUNCTION public.commission_batch_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.type <> 'commission_batch' OR NEW.subject_kind <> 'payout_batch' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  IF NEW.state = 'approved' THEN
    UPDATE public.payout_batches SET state = 'approved' WHERE tenant_id = NEW.tenant_id AND id = NEW.subject_id AND state = 'pending_approval';
    IF FOUND THEN
      INSERT INTO public.domain_events (tenant_id, type, aggregate_kind, aggregate_id, payload)
      VALUES (NEW.tenant_id, 'PayoutBatchApproved', 'payout_batch', NEW.subject_id, jsonb_build_object('batch_id', NEW.subject_id, 'approval_id', NEW.id));
    END IF;
  ELSE
    -- rejected or cancelled (r2 P2-3): back to draft, and only then its items and lines go, so a resubmit materializes afresh
    UPDATE public.payout_batches SET state = 'draft', submitted_at = NULL, submitted_by = NULL
     WHERE tenant_id = NEW.tenant_id AND id = NEW.subject_id AND state = 'pending_approval';
    IF FOUND THEN
      DELETE FROM public.payout_batch_items WHERE tenant_id = NEW.tenant_id AND batch_id = NEW.subject_id;
      DELETE FROM public.payout_batch_branches WHERE tenant_id = NEW.tenant_id AND batch_id = NEW.subject_id;
      DELETE FROM public.payout_batch_lines WHERE tenant_id = NEW.tenant_id AND batch_id = NEW.subject_id;
    END IF;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint

-- ── The money of a paid batch, for the ledger, the sub-ledgers and K17 ──
-- payable: commission owed cleared; debt: staff debt cleared; money: paid out; between: what the branch paid for another branch of the same person.
-- 'paid' is the batch itself (a line from before this migration has no branch); 'late' a correction made between submit and payment: the money left whole, so
-- it turns from less commission owed into a debt. If the batch is rejected nothing turns, and the correction lowers the next one.
CREATE FUNCTION public.commission_payout_moves(p_tenant uuid, p_batch uuid DEFAULT NULL)
RETURNS TABLE (batch_id uuid, paid_at timestamptz, paid_method text, staff_id uuid, branch_id uuid, part text, payable bigint, debt bigint, money bigint, between_branches bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH b AS (SELECT x.id, x.paid_at, x.paid_method FROM public.payout_batches x WHERE x.tenant_id = p_tenant AND x.state = 'paid' AND (p_batch IS NULL OR x.id = p_batch))
  SELECT b.id, b.paid_at, b.paid_method, z.staff_id, z.branch_id, 'paid', z.earned - z.lowered + z.lowered_debt, z.recovered + z.lowered_debt, z.paid, z.earned - z.lowered - z.recovered - z.paid
    FROM b JOIN public.payout_batch_branches z ON z.tenant_id = p_tenant AND z.batch_id = b.id
  UNION ALL
  SELECT b.id, b.paid_at, b.paid_method, l.staff_id, NULL, 'paid', l.gross + k.v, l.gross + k.v - l.net_payable, l.net_payable, 0
    FROM b JOIN public.payout_batch_lines l ON l.tenant_id = p_tenant AND l.batch_id = b.id AND l.recovered IS NULL
   CROSS JOIN LATERAL (SELECT coalesce(sum(x.amount), 0)::bigint AS v FROM public.payout_batch_items i JOIN public.commission_adjustments x ON x.tenant_id = i.tenant_id AND x.id = i.adjustment_id AND NOT x.after_payout
                        WHERE i.tenant_id = p_tenant AND i.batch_id = b.id AND i.staff_id = l.staff_id) k
  UNION ALL
  SELECT b.id, b.paid_at, b.paid_method, x.staff_id, x.branch_id, 'late', x.amount, x.amount, 0, 0
    FROM b JOIN public.payout_batch_items i ON i.tenant_id = p_tenant AND i.batch_id = b.id AND i.entitlement_id IS NOT NULL
    JOIN public.commission_adjustments x ON x.tenant_id = p_tenant AND x.entitlement_id = i.entitlement_id AND NOT x.after_payout
   WHERE NOT EXISTS (SELECT 1 FROM public.payout_batch_items y WHERE y.tenant_id = p_tenant AND y.batch_id = b.id AND y.adjustment_id = x.id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_payout_moves(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- ── A person who left ──
-- commission_exit_receivables (from 0102): one open case per person, for what they still owe after the last paid batch; later batches keep lowering it, and
-- one that brings it to nothing closes it.
CREATE OR REPLACE FUNCTION public.commission_exit_receivables(p_tenant uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.staff_commission_receivables r SET state = 'settled', closed_as = 'recovered', decision_reason = 'Lunas dari potongan komisi', decided_at = clock_timestamp()
   WHERE r.tenant_id = p_tenant AND r.state = 'open' AND NOT EXISTS (SELECT 1 FROM public.commission_debt(r.tenant_id, r.staff_id))
     AND NOT EXISTS (SELECT 1 FROM public.payout_batch_lines l JOIN public.payout_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id AND b.state <> 'paid'
                      WHERE l.tenant_id = r.tenant_id AND l.staff_id = r.staff_id);
  INSERT INTO public.staff_commission_receivables (tenant_id, staff_id, source_batch_line_id, amount)
  SELECT l.tenant_id, l.staff_id, l.id, d.amount
    FROM public.payout_batch_lines l
    JOIN public.payout_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id AND b.state = 'paid'
    JOIN public.staff s ON s.tenant_id = l.tenant_id AND s.id = l.staff_id
    JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
   CROSS JOIN LATERAL (SELECT sum(q.amount)::bigint AS amount FROM public.commission_debt(l.tenant_id, l.staff_id) q) d
   WHERE l.tenant_id = p_tenant AND l.carry_forward_out > 0 AND d.amount > 0 AND m.effective_to IS NOT NULL AND m.effective_to <= clock_timestamp()
     AND b.period_start = (SELECT max(b2.period_start) FROM public.payout_batch_lines l2 JOIN public.payout_batches b2 ON b2.tenant_id = l2.tenant_id AND b2.id = l2.batch_id
                            WHERE l2.tenant_id = l.tenant_id AND l2.staff_id = l.staff_id)
     AND NOT EXISTS (SELECT 1 FROM public.staff_commission_receivables r WHERE r.tenant_id = l.tenant_id AND r.staff_id = l.staff_id AND r.state = 'open')
  ON CONFLICT (tenant_id, source_batch_line_id) DO NOTHING;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.commission_left_at(p_tenant uuid, p_staff uuid, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                  WHERE s.tenant_id = p_tenant AND s.id = p_staff AND m.effective_to IS NOT NULL AND m.effective_to <= p_at)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_left_at(uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- commission_guiding_at (from 0102): the plan's guiding BC of that moment; nobody when that person had left by then (rule 66), until a new one is named.
CREATE OR REPLACE FUNCTION public.commission_guiding_at(p_tenant uuid, p_patient uuid, p_at timestamptz) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN public.commission_left_at(p_tenant, x.staff_id, p_at) THEN NULL ELSE x.staff_id END FROM (
  SELECT g.staff_id FROM public.guiding_bc_assignments g
    JOIN public.care_plans cp ON cp.tenant_id = g.tenant_id AND cp.id = g.care_plan_id
   WHERE g.tenant_id = p_tenant AND g.state IN ('active','superseded') AND cp.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
     AND g.effective_from <= p_at AND (g.effective_to IS NULL OR g.effective_to > p_at)
   ORDER BY cp.created_at DESC, g.effective_from DESC
   LIMIT 1) x
$$;--> statement-breakpoint
-- commission_invoice_issued (from 0102_commission.sql): the guiding BC named on the selection is also nobody when that person has left
CREATE OR REPLACE FUNCTION public.commission_invoice_issued() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  sel public.selections;
  v_guiding uuid;
BEGIN
  IF OLD.state = 'draft' AND NEW.state = 'issued' AND NOT NEW.counter THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
    IF NEW.visit_id IS NOT NULL THEN
      SELECT * INTO sel FROM public.selections s WHERE s.tenant_id = NEW.tenant_id AND s.visit_id = NEW.visit_id;
    END IF;
    v_guiding := coalesce(CASE WHEN NEW.patient_id IS NOT NULL THEN public.commission_guiding_at(NEW.tenant_id, NEW.patient_id, NEW.issued_at) END,
                          CASE WHEN NOT public.commission_left_at(NEW.tenant_id, sel.guiding_bc_staff_id, NEW.issued_at) THEN sel.guiding_bc_staff_id END);
    INSERT INTO public.commission_sale_attributions (tenant_id, branch_id, invoice_id, closing_bc_staff_id, guiding_bc_staff_id, state, source)
    VALUES (NEW.tenant_id, NEW.branch_id, NEW.id, sel.closing_bc_staff_id, v_guiding, 'active', 'selection');
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint

-- What a person can still earn on bills they closed or guide and the patient has not fully paid. No patient on it.
CREATE FUNCTION public.staff_open_instalments(p_tenant uuid, p_staff uuid) RETURNS TABLE (invoice_id uuid, number text, branch_id uuid, unpaid bigint, may_earn bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT i.id, i.number, i.branch_id, sum(o.v)::bigint, sum(w.v)::bigint
    FROM public.commission_sale_attributions sa JOIN public.invoices i ON i.tenant_id = sa.tenant_id AND i.id = sa.invoice_id AND i.state = 'issued'
    JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
    JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
   CROSS JOIN LATERAL (SELECT l.line_total - l.cancelled_amount - public.kasir_line_paid(l.tenant_id, l.id)
           - coalesce((SELECT sum(public.commission_collected_share(rl.tenant_id, rl.receivable_id, rl.invoice_line_id)) FROM public.receivable_lines rl WHERE rl.tenant_id = l.tenant_id AND rl.invoice_line_id = l.id), 0) AS v) o
   CROSS JOIN LATERAL (
     SELECT sum(greatest(0, CASE v.kind WHEN 'percent' THEN (l.vat_base * v.basis_points + 5000) / 10000 ELSE round(v.fixed_amount * l.quantity) END
                              - coalesce((SELECT sum(public.commission_net(c.tenant_id, c.id)) FROM public.commission_contributions c WHERE c.tenant_id = p_tenant AND c.invoice_line_id = l.id AND c.staff_id = p_staff AND c.contribution_type = y.t), 0))) AS v
       FROM (VALUES ('closing_bc', sa.closing_bc_staff_id), ('guiding_bc', sa.guiding_bc_staff_id)) y(t, st)
       JOIN public.commission_rule_versions v ON v.tenant_id = p_tenant AND y.t = ANY (public.commission_item_scopes(p_tenant, l.catalog_version_id))
        AND v.id = public.commission_rule_at(p_tenant, y.t, p_staff, public.commission_staff_role(p_tenant, p_staff, y.t), cv.item_id, cv.category, coalesce(i.consultation, false), i.issued_at)
      WHERE y.st = p_staff) w
   WHERE sa.tenant_id = p_tenant AND sa.state = 'active' AND p_staff IN (sa.closing_bc_staff_id, sa.guiding_bc_staff_id) AND o.v > 0 AND w.v > 0
     AND NOT EXISTS (SELECT 1 FROM public.receivable_lines rl JOIN public.write_offs x ON x.tenant_id = rl.tenant_id AND x.receivable_id = rl.receivable_id WHERE rl.tenant_id = l.tenant_id AND rl.invoice_line_id = l.id)
   GROUP BY i.id, i.number, i.branch_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_open_instalments(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- A batch that already counts with this person's debt is still on its way: deciding now would take the same money twice.
CREATE FUNCTION public.staff_debt_waiting(p_tenant uuid, p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.payout_batch_lines l JOIN public.payout_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id AND b.state IN ('pending_approval','approved')
                  WHERE l.tenant_id = p_tenant AND l.staff_id = p_staff)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_debt_waiting(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- Piutang staf, one person (owner, finance, auditor; the auditor without the free text).
CREATE FUNCTION public.staff_debt_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_reader();
  r public.staff_commission_receivables;
BEGIN
  IF a.role NOT IN ('owner','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read staff debts' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM public.staff_commission_receivables x WHERE x.tenant_id = a.tenant_id AND x.id = p_id;
  IF r.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: receivable not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'id', r.id, 'state', r.state, 'closed_as', r.closed_as, 'amount', r.amount, 'created_at', r.created_at, 'decided_at', r.decided_at,
    'staff', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.staff_id),
    'left_at', (SELECT m.effective_to FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id WHERE s.tenant_id = r.tenant_id AND s.id = r.staff_id),
    'today', public.tax_local_date(r.tenant_id, clock_timestamp(), NULL), 'since', public.staff_debt_since(r),
    'waiting', public.staff_debt_waiting(r.tenant_id, r.staff_id), 'can_decide', a.role = 'owner' AND r.state = 'open',
    'debt', CASE WHEN r.state = 'open' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('branch', b.name, 'amount', d.amount) ORDER BY b.name)
               FROM public.commission_debt(r.tenant_id, r.staff_id) d JOIN public.branches b ON b.tenant_id = r.tenant_id AND b.id = d.branch_id), '[]'::jsonb) ELSE '[]'::jsonb END,
    'instalments', CASE WHEN r.state = 'open' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('invoice', o.number, 'branch', b.name, 'unpaid', o.unpaid, 'may_earn', o.may_earn) ORDER BY o.number)
               FROM public.staff_open_instalments(r.tenant_id, r.staff_id) o JOIN public.branches b ON b.tenant_id = r.tenant_id AND b.id = o.branch_id), '[]'::jsonb) ELSE '[]'::jsonb END,
    'reason', CASE WHEN a.role = 'auditor' THEN NULL ELSE r.decision_reason END,
    'entries', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', e.kind, 'amount', e.amount, 'branch', b.name, 'method', e.method, 'received_on', e.received_on, 'reference', e.reference,
                 'reason', CASE WHEN a.role = 'auditor' THEN NULL ELSE e.reason END, 'decided_at', e.decided_at,
                 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.decided_by)) ORDER BY e.decided_at DESC, e.kind, b.name)
               FROM public.staff_debt_entries e JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id WHERE e.tenant_id = r.tenant_id AND e.receivable_id = r.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- The first day of the month whose batch made the case: money for it was not received before.
CREATE FUNCTION public.staff_debt_since(r public.staff_commission_receivables) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.tax_local_date(r.tenant_id, b.period_start, NULL) FROM public.payout_batch_lines l JOIN public.payout_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
   WHERE l.tenant_id = r.tenant_id AND l.id = r.source_batch_line_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_debt_since(public.staff_commission_receivables) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_debt_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_debt_get(uuid) TO clinic_app;--> statement-breakpoint
-- The owner's decision (rule 79): collected plus waived is the whole debt; less only while the person can still earn on an unpaid bill.
-- p: {collected, waived, method?: transfer|petty_cash|salary, received_on?, reference?, reason?}. 'salary' says the clinic's payroll took it: this software
-- takes nothing from a salary itself.
CREATE FUNCTION public.staff_debt_decide(p_key text, p_id uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_batch_actor(ARRAY['owner']);
  r public.staff_commission_receivables;
  v_id uuid;
  v_in bigint;
  v_out bigint;
  v_debt bigint;
  v_on date;
  v_reason text := NULLIF(btrim(coalesce(p ->> 'reason', '')), '');
  v_ref text := NULLIF(btrim(coalesce(p ->> 'reference', '')), '');
BEGIN
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'collected' - 'waived' - 'method' - 'received_on' - 'reference' - 'reason' <> '{}'::jsonb
     OR coalesce(p ->> 'collected', '') !~ '^(0|[1-9][0-9]{0,12})$' OR coalesce(p ->> 'waived', '') !~ '^(0|[1-9][0-9]{0,12})$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: debt_amounts' USING ERRCODE = '22023';
  END IF;
  SELECT e.decision_id INTO v_id FROM public.staff_debt_entries e WHERE e.tenant_id = a.tenant_id AND e.command_key = p_key LIMIT 1;
  IF v_id IS NOT NULL THEN
    RETURN v_id; -- replay
  END IF;
  SELECT * INTO r FROM public.staff_commission_receivables x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
  IF r.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: receivable not found' USING ERRCODE = 'P0002';
  END IF;
  IF r.state <> 'open' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: decided' USING ERRCODE = '55000';
  END IF;
  v_in := (p ->> 'collected')::bigint;
  v_out := (p ->> 'waived')::bigint;
  IF v_in + v_out = 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: debt_amounts' USING ERRCODE = '22023';
  END IF;
  IF v_out > 0 AND coalesce(length(v_reason), 0) NOT BETWEEN 3 AND 500 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision' USING ERRCODE = '22023';
  END IF;
  IF v_in > 0 THEN
    IF coalesce(p ->> 'method', '') NOT IN ('transfer','petty_cash','salary') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: debt_method' USING ERRCODE = '22023';
    END IF;
    IF coalesce(v_ref, '') !~ '^[A-Za-z0-9][A-Za-z0-9./ -]{0,39}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: debt_reference' USING ERRCODE = '22023';
    END IF;
    BEGIN
      v_on := CASE WHEN coalesce(p ->> 'received_on', '') ~ '^\d{4}-\d{2}-\d{2}$' THEN (p ->> 'received_on')::date END;
    EXCEPTION WHEN OTHERS THEN
      v_on := NULL;
    END;
    IF v_on IS NULL OR v_on > public.tax_local_date(a.tenant_id, clock_timestamp(), NULL) OR v_on < public.staff_debt_since(r) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: debt_date' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF public.staff_debt_waiting(a.tenant_id, r.staff_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: batch_waiting' USING ERRCODE = '55000';
  END IF;
  v_debt := coalesce((SELECT sum(d.amount) FROM public.commission_debt(a.tenant_id, r.staff_id) d), 0);
  IF v_in + v_out > v_debt THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: above_debt' USING ERRCODE = '55000';
  END IF;
  IF v_in + v_out < v_debt AND NOT EXISTS (SELECT 1 FROM public.staff_open_instalments(a.tenant_id, r.staff_id)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: rest_open' USING ERRCODE = '55000';
  END IF;
  v_id := public.uuid_generate_v7();
  INSERT INTO public.staff_debt_entries (tenant_id, branch_id, staff_id, receivable_id, decision_id, kind, amount, method, received_on, reference, reason, decided_by, command_key)
  SELECT a.tenant_id, z.branch_id, r.staff_id, r.id, v_id, k.kind, least(z.hi, k.hi) - greatest(z.hi - z.amount, k.lo),
         CASE WHEN k.kind = 'collected' THEN p ->> 'method' END, CASE WHEN k.kind = 'collected' THEN v_on END, CASE WHEN k.kind = 'collected' THEN v_ref END, v_reason, a.staff_id, p_key
    FROM (SELECT d.branch_id, d.amount, sum(d.amount) OVER (ORDER BY d.amount DESC, d.branch_id) AS hi FROM public.commission_debt(a.tenant_id, r.staff_id) d) z
    JOIN (VALUES ('collected', 0::bigint, v_in), ('waived', v_in, v_in + v_out)) k(kind, lo, hi) ON least(z.hi, k.hi) > greatest(z.hi - z.amount, k.lo);
  IF v_in + v_out = v_debt THEN
    UPDATE public.staff_commission_receivables SET closed_as = 'decided', decided_by = a.staff_id, decided_at = clock_timestamp(),
           state = CASE WHEN EXISTS (SELECT 1 FROM public.staff_debt_entries e WHERE e.tenant_id = r.tenant_id AND e.receivable_id = r.id AND e.kind = 'collected') THEN 'settled' ELSE 'waived' END,
           decision_reason = coalesce(v_reason, 'Diterima, bukti ' || v_ref)
     WHERE tenant_id = r.tenant_id AND id = r.id;
  END IF;
  INSERT INTO public.domain_events (tenant_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.tenant_id, 'StaffDebtDecided', 'staff_commission_receivable', r.id, jsonb_build_object('decision_id', v_id));
  PERFORM public.audit_append('money_correction', 'staff_commission_receivable', r.id, 'success', 'staff_debt_decided');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_debt_decide(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_debt_decide(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint
-- staff_commission_receivable_decide (from 0102): the earlier call. Written off stays possible; "settled" says nothing about the money, so it is refused.
CREATE OR REPLACE FUNCTION public.staff_commission_receivable_decide(p_id uuid, p_state text, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_batch_actor(ARRAY['owner']);
BEGIN
  IF p_state IS DISTINCT FROM 'waived' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: debt_method' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.staff_commission_receivables r WHERE r.tenant_id = a.tenant_id AND r.id = p_id AND r.state <> 'open') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: decided' USING ERRCODE = '55000';
  END IF;
  PERFORM public.staff_debt_decide('receivable:' || p_id, p_id, jsonb_build_object('collected', 0, 'reason', p_reason,
    'waived', coalesce((SELECT sum(d.amount) FROM public.staff_commission_receivables r CROSS JOIN LATERAL public.commission_debt(r.tenant_id, r.staff_id) d WHERE r.tenant_id = a.tenant_id AND r.id = p_id), 1)));
END
$$;--> statement-breakpoint

-- ── The books ──
-- ledger_seed_accounts (from 0123_ledger.sql): salary to pay, lowered when a debt was taken from it
CREATE OR REPLACE FUNCTION public.ledger_seed_accounts(p_tenant uuid) RETURNS void
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO public.ledger_accounts (tenant_id, key, label, class, system)
  SELECT p_tenant, x.k, x.l, x.c, 'system' FROM (VALUES
    ('cash_shift', 'Kas (shift)', 'asset'), ('petty_cash', 'Kas kecil', 'asset'), ('bank', 'Bank', 'asset'),
    ('gateway_clearing', 'Kliring gateway', 'asset'), ('patient_receivable', 'Piutang pasien', 'asset'),
    ('staff_receivable', 'Piutang staf', 'asset'), ('supplier_receivable', 'Piutang pemasok (nota kredit)', 'asset'),
    ('inventory', 'Persediaan', 'asset'), ('vat_input', 'PPN masukan', 'asset'), ('inter_branch_clearing', 'Kliring antarcabang', 'asset'),
    ('liability_paid_not_delivered', 'Kewajiban kontrak — dibayar belum diberikan', 'liability'),
    ('liability_packages', 'Kewajiban kontrak — paket', 'liability'),
    ('liability_patient_balance', 'Kewajiban kontrak — saldo pasien', 'liability'),
    ('liability_booking_dp', 'Kewajiban kontrak — DP booking', 'liability'),
    ('vat_payable', 'PPN keluaran terutang', 'liability'), ('commission_payable', 'Utang komisi', 'liability'),
    ('wages_payable', 'Utang gaji', 'liability'),
    ('grni', 'Barang diterima belum ditagih', 'liability'), ('accounts_payable', 'Utang usaha', 'liability'),
    ('opening_balance_equity', 'Ekuitas saldo awal', 'equity'),
    ('revenue_treatment', 'Pendapatan tindakan', 'revenue'), ('revenue_product', 'Pendapatan produk', 'revenue'),
    ('revenue_consultation', 'Pendapatan konsultasi', 'revenue'), ('other_income', 'Pendapatan lain-lain', 'revenue'),
    ('cogs', 'Harga pokok penjualan', 'expense'), ('materials_cost', 'Biaya bahan', 'expense'), ('waste_expense', 'Biaya bahan terbuang', 'expense'),
    ('bad_debt_expense', 'Beban piutang tak tertagih', 'expense'), ('merchant_fee_expense', 'Beban biaya merchant', 'expense'),
    ('commission_expense', 'Beban komisi', 'expense'), ('purchase_price_variance', 'Selisih harga pembelian', 'expense'),
    ('branch_expense', 'Beban operasional cabang', 'expense')
  ) AS x(k, l, c)
  ON CONFLICT (tenant_id, key) DO NOTHING
$$;--> statement-breakpoint
SELECT public.ledger_seed_accounts(t.id) FROM public.tenants t;--> statement-breakpoint
-- ledger_rule_commission (from 0123_ledger.sql): the payout clears both accounts, per branch
CREATE OR REPLACE FUNCTION public.ledger_rule_commission(p_tenant uuid, p_kind text, p_id uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.commission_entitlements;
  x public.commission_adjustments;
  b public.payout_batches;
  v jsonb;
BEGIN
  IF p_kind = 'accrued' THEN
    SELECT * INTO e FROM public.commission_entitlements y WHERE y.tenant_id = p_tenant AND y.id = p_id;
    IF e.id IS NULL OR e.amount = 0 THEN RETURN NULL; END IF;
    RETURN public.ledger_post(p_tenant, 'auto', 'commission_accrued:' || e.id, 'CommissionAccrued', 'commission_entitlement', e.id, p_event,
      public.tax_local_date(p_tenant, e.accrued_at, e.branch_id),
      jsonb_build_array(public.jl('commission_expense', e.branch_id, e.amount, 0), public.jl('commission_payable', e.branch_id, 0, e.amount)), NULL, NULL, NULL);
  ELSIF p_kind = 'adjusted' THEN
    SELECT * INTO x FROM public.commission_adjustments y WHERE y.tenant_id = p_tenant AND y.id = p_id;
    IF x.id IS NULL OR x.amount = 0 THEN RETURN NULL; END IF;
    RETURN public.ledger_post(p_tenant, 'auto', 'commission_adjusted:' || x.id, 'CommissionAdjusted', 'commission_adjustment', x.id, p_event,
      public.tax_local_date(p_tenant, x.adjusted_at, x.branch_id),
      jsonb_build_array(public.jl(CASE WHEN x.after_payout THEN 'staff_receivable' ELSE 'commission_payable' END, x.branch_id, -x.amount, 0),
                        public.jl('commission_expense', x.branch_id, 0, -x.amount)), NULL, NULL, NULL);
  ELSIF p_kind = 'paid' THEN
    SELECT * INTO b FROM public.payout_batches y WHERE y.tenant_id = p_tenant AND y.id = p_id;
    IF b.id IS NULL OR b.state <> 'paid' THEN RETURN NULL; END IF;
    -- per branch: commission owed and staff debt cleared, the money that left, and what one branch paid for another. Posted also when nothing was paid out.
    SELECT jsonb_agg(k.j) INTO v FROM (
      SELECT q.j FROM (SELECT m.branch_id, sum(m.payable) AS payable, sum(m.debt) AS debt, sum(m.money) AS money, sum(m.between_branches) AS between_branches
                         FROM public.commission_payout_moves(p_tenant, b.id) m GROUP BY m.branch_id) s
       CROSS JOIN LATERAL (VALUES
         (1, public.jl('commission_payable', s.branch_id, greatest(s.payable, 0)::bigint, greatest(-s.payable, 0)::bigint)),
         (2, public.jl('staff_receivable', s.branch_id, greatest(-s.debt, 0)::bigint, greatest(s.debt, 0)::bigint)),
         (3, public.jl(public.ledger_tender(b.paid_method), s.branch_id, 0, s.money::bigint)),
         (4, public.jl('inter_branch_clearing', s.branch_id, greatest(-s.between_branches, 0)::bigint, greatest(s.between_branches, 0)::bigint))) q(n, j)
       ORDER BY s.branch_id, q.n) k;
    IF v IS NULL THEN RETURN NULL; END IF;
    RETURN public.ledger_post(p_tenant, 'auto', 'commission_paid:' || b.id, 'CommissionPaid', 'payout_batch', b.id, p_event,
      public.tax_local_date(p_tenant, b.paid_at, NULL), v, NULL, NULL, NULL);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
-- The owner's decision: money in the bank or petty cash, or less salary to pay; what is waived is commission cost again.
CREATE FUNCTION public.ledger_rule_staff_debt(p_tenant uuid, p_decision uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k record;
  v_id uuid;
BEGIN
  FOR k IN SELECT e.kind, min(e.receivable_id::text)::uuid AS receivable, coalesce(min(e.received_on), public.tax_local_date(p_tenant, min(e.decided_at), NULL)) AS day,
                  jsonb_agg(public.jl(CASE e.method WHEN 'transfer' THEN 'bank' WHEN 'petty_cash' THEN 'petty_cash' WHEN 'salary' THEN 'wages_payable' ELSE 'commission_expense' END, e.branch_id, e.amount, 0) ORDER BY e.branch_id)
                  || jsonb_agg(public.jl('staff_receivable', e.branch_id, 0, e.amount) ORDER BY e.branch_id) AS lines
             FROM public.staff_debt_entries e WHERE e.tenant_id = p_tenant AND e.decision_id = p_decision GROUP BY e.kind ORDER BY e.kind LOOP
    v_id := public.ledger_post(p_tenant, 'auto', 'staff_debt_' || k.kind || ':' || p_decision, 'StaffDebtDecided', 'staff_commission_receivable', k.receivable, p_event, k.day, k.lines, NULL, NULL, NULL);
  END LOOP;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_staff_debt(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- ledger_post_event (from 0256_ledger_postings.sql): the decision on a staff debt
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
    WHEN 'ApprovalDecided' THEN CASE WHEN p ->> 'approval_type' = 'manual_discount' AND p ->> 'subject_kind' = 'invoice_line' THEN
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
    WHEN 'StaffDebtDecided' THEN public.ledger_rule_staff_debt(e.tenant_id, (p ->> 'decision_id')::uuid, e.id) -- P11
    ELSE NULL END;
END
$function$;--> statement-breakpoint
UPDATE public.event_consumers SET event_types = (SELECT array_agg(DISTINCT x) FROM unnest(event_types || ARRAY['StaffDebtDecided']) AS x) WHERE name = 'ledger.posting';--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_map_version() RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT 'draft-11-2026-12-24-p11'::text $$;--> statement-breakpoint
INSERT INTO public.compliance_config_versions (tenant_id, kind, version)
SELECT t.id, 'posting_map', public.ledger_map_version() FROM public.tenants t
ON CONFLICT (tenant_id, kind) DO UPDATE SET version = EXCLUDED.version;--> statement-breakpoint
-- ledger_journal_export (from 0261_ledger_start.sql): entries of the map version before this one stay in the file
CREATE OR REPLACE FUNCTION public.ledger_journal_export(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['finance']);
  s public.ledger_activations;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ledger_period:' || a.tenant_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.domain_events de
      LEFT JOIN public.event_receipts er
        ON er.tenant_id = de.tenant_id AND er.event_id = de.id AND er.consumer = 'ledger.posting'
     WHERE de.tenant_id = a.tenant_id
       AND de.type IN ('OpeningImportApplied', 'OpeningImportReversed')
       AND (er.id IS NULL OR er.done_at IS NULL)
  ) THEN
    PERFORM public.audit_append('export', 'journal', NULL, 'denied', 'posting_incomplete');
    RETURN jsonb_build_object('refused', 'posting_incomplete');
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  -- a refusal RETURNS its reason (no raise) so the denied audit row commits with it
  PERFORM public.feature_gate_lock('journal_export');
  IF NOT public.feature_gate_open('journal_export') THEN
    PERFORM public.audit_append('export', 'journal', NULL, 'denied', 'posting_map_unsigned');
    RETURN jsonb_build_object('refused', 'posting_map_unsigned');
  END IF;
  SELECT * INTO s FROM public.ledger_activations x WHERE x.tenant_id = a.tenant_id AND (x.starts_on IS NOT NULL OR x.map_version = public.ledger_map_version());
  IF s.id IS NULL OR p_to < s.starts_on THEN
    PERFORM public.audit_append('export', 'journal', NULL, 'denied', 'ledger_not_activated');
    RETURN jsonb_build_object('refused', 'ledger_not_activated');
  END IF;
  PERFORM public.audit_append('export', 'journal', NULL, 'success', 'journal_exported');
  RETURN jsonb_build_object('rows', coalesce((SELECT jsonb_agg(jsonb_build_object('date', public.ledger_booked_date(e.business_date, e.period, e.original_period), 'business_date', e.business_date, 'branch', b.code, 'account', c.key, 'debit', l.debit, 'credit', l.credit, 'reference', e.posting_key)
                                    ORDER BY public.ledger_booked_date(e.business_date, e.period, e.original_period), e.id, l.id)
                     FROM public.journal_entries e JOIN public.journal_lines l ON l.tenant_id = e.tenant_id AND l.entry_id = e.id
                     JOIN public.ledger_accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id
                     LEFT JOIN public.branches b ON b.tenant_id = l.tenant_id AND b.id = l.branch_id
                    WHERE e.tenant_id = a.tenant_id AND public.ledger_booked_date(e.business_date, e.period, e.original_period) BETWEEN p_from AND p_to
                      AND (s.starts_on IS NULL OR public.ledger_official(e, s.starts_on, s.activated_at))
                      AND (e.kind <> 'auto' OR e.map_version IN (public.ledger_map_version(), 'draft-11-2026-11-19', 'draft-11-2026-11-26-t128', 'draft-11-2026-12-24-p12'))), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- ledger_rule_since (from 0256_ledger_postings.sql): the day from which commission owed and staff debt are two ledgers
CREATE OR REPLACE FUNCTION public.ledger_rule_since(p_rule text) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_rule IN ('deposit_forfeit_net','supplier_credit','balance_branches','commission_split') THEN DATE '2026-12-24' END
$$;--> statement-breakpoint
-- subledger_movements (from 0256_ledger_postings.sql): commission owed and staff debt apart, paid commission by branch, the decision on a debt
CREATE OR REPLACE FUNCTION public.subledger_movements(p_tenant uuid, p_ledgers text[] DEFAULT NULL)
RETURNS TABLE (ledger text, term text, day date, at timestamptz, branch_id uuid, dim text, amount bigint, source_kind text, source_id uuid,
               object_kind text, object_id uuid, incomplete boolean)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp SET jit = off SET plan_cache_mode = force_custom_plan AS $$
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
  SELECT v.*, CASE WHEN v.ok IN ('deposit','session') OR v.term = 'refund_reversal_delivered' THEN NULL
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
SELECT 'cash_bank', 'refund', NULL, r.paid_at, r.branch_id,
       x.dim, x.amount, 'refund', r.id, NULL, NULL, false
  FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id
 -- P05: a split refund leaves in two parts
 CROSS JOIN LATERAL (SELECT CASE r.paid_method WHEN 'cash' THEN 'cash' ELSE 'bank' END AS dim, b.amount + CASE WHEN r.paid_method = 'split' THEN r.paid_cash ELSE 0 END AS amount
                     UNION ALL SELECT 'cash', -r.paid_cash WHERE r.paid_method = 'split') x
 WHERE g_cash AND r.tenant_id = p_tenant AND r.state = 'paid'
UNION ALL
SELECT 'cash_bank', 'commission_paid', NULL, pb.paid_at, NULL,
       CASE pb.paid_method WHEN 'cash' THEN 'cash' ELSE 'bank' END, -sum(l.net_payable)::bigint, 'payout_batch', pb.id, NULL, NULL, false
  FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
 WHERE g_cash AND NOT v_split AND pb.tenant_id = p_tenant AND pb.state = 'paid' GROUP BY pb.id, pb.paid_at, pb.paid_method HAVING sum(l.net_payable) > 0
UNION ALL
SELECT 'cash_bank', 'commission_paid', p.on_day, p.paid_at, p.branch_id, CASE p.paid_method WHEN 'cash' THEN 'cash' ELSE 'bank' END, -sum(p.money)::bigint, 'payout_batch', p.batch_id, NULL, NULL, false
  FROM pay p WHERE g_cash GROUP BY p.batch_id, p.on_day, p.paid_at, p.paid_method, p.branch_id HAVING sum(p.money) > 0
UNION ALL
SELECT 'cash_bank', 'staff_debt_collected', x.received_on, x.decided_at, x.branch_id, CASE x.method WHEN 'transfer' THEN 'bank' ELSE x.method END, x.amount, 'staff_debt_entry', x.id, NULL, NULL, false
  FROM public.staff_debt_entries x WHERE g_cash AND v_split AND x.tenant_id = p_tenant AND x.kind = 'collected' AND x.method <> 'salary'
UNION ALL
SELECT 'cash_bank', 'expense', x.business_date, x.recorded_at, x.branch_id, CASE x.funding WHEN 'bank' THEN 'bank' ELSE x.funding END, -x.amount, 'expense', x.id, NULL, NULL, false
  FROM public.expenses x WHERE g_cash AND x.tenant_id = p_tenant AND x.funding IN ('petty_cash','cash','bank')
UNION ALL
SELECT 'cash_bank', 'expense_reversed', NULL, x.reversed_at, x.branch_id,
       CASE x.funding WHEN 'bank' THEN 'bank' ELSE x.funding END, x.amount, 'expense', x.id, NULL, NULL, false
  FROM public.expenses x WHERE g_cash AND x.tenant_id = p_tenant AND x.funding IN ('petty_cash','cash','bank') AND x.reversed_at IS NOT NULL
UNION ALL
SELECT 'cash_bank', 'supplier_payment', x.paid_on::date, x.recorded_at, x.branch_id, CASE x.method WHEN 'cash' THEN 'cash' ELSE 'bank' END, -x.amount,
       'supplier_payment', x.id, NULL, NULL, false
  FROM public.supplier_payments x WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'supplier_payment_reversed', NULL, x.reversed_at, x.branch_id,
       CASE x.method WHEN 'cash' THEN 'cash' ELSE 'bank' END, x.amount, 'supplier_payment', x.id, NULL, NULL, false
  FROM public.supplier_payments x WHERE g_cash AND x.tenant_id = p_tenant AND x.reversed_at IS NOT NULL
-- 0256: a supplier paid a credit back into the bank
UNION ALL
SELECT 'cash_bank', 'supplier_refund', x.received_on, x.recorded_at, x.branch_id, 'bank', x.amount, 'supplier_credit_refund', x.id, NULL, NULL, false
  FROM public.supplier_credit_refunds x WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'supplier_refund_reversed', NULL, x.reversed_at, x.branch_id, 'bank', -x.amount, 'supplier_credit_refund', x.id, NULL, NULL, false
  FROM public.supplier_credit_refunds x WHERE g_cash AND x.tenant_id = p_tenant AND x.reversed_at IS NOT NULL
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
 WHERE g_ib AND f.kind IN ('use','cash_refund') AND f.amt > 0 AND f.origin_branch <> e.branch_id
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
$$;--> statement-breakpoint
-- ledger_opening_facts (from 0261_ledger_start.sql): staff debt from its own ledger
CREATE OR REPLACE FUNCTION public.ledger_opening_facts(p_tenant uuid, p_start date) RETURNS TABLE (account text, branch_id uuid, amount bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH s AS (
    SELECT CASE m.ledger WHEN 'patient_balance' THEN 'liability_patient_balance' WHEN 'package_liability' THEN 'liability_packages' WHEN 'booking_dp' THEN 'liability_booking_dp'
                         WHEN 'paid_not_delivered' THEN 'liability_paid_not_delivered' WHEN 'receivables' THEN 'patient_receivable' WHEN 'gateway_clearing' THEN 'gateway_clearing'
                         WHEN 'inter_branch' THEN 'inter_branch_clearing' WHEN 'vat' THEN CASE WHEN m.term = 'input_credited' THEN 'vat_input' ELSE 'vat_payable' END
                         WHEN 'commission_payable' THEN 'commission_payable' WHEN 'staff_receivable' THEN 'staff_receivable' END AS account,
           m.branch_id, CASE WHEN m.ledger IN ('receivables','gateway_clearing','staff_receivable') THEN m.amount WHEN m.ledger = 'inter_branch' THEN -m.amount ELSE -m.amount END AS amount
      FROM public.subledger_movements(p_tenant, ARRAY['patient_balance','package_liability','booking_dp','paid_not_delivered','receivables','gateway_clearing','inter_branch','vat','commission_payable','staff_receivable']) m
     WHERE m.day < p_start
    UNION ALL
    SELECT c.key, l.branch_id, l.debit - l.credit
      FROM public.journal_lines l JOIN public.journal_entries e ON e.tenant_id = l.tenant_id AND e.id = l.entry_id
      JOIN public.ledger_accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id
     WHERE l.tenant_id = p_tenant AND e.business_date < p_start AND c.key IN ('inventory','grni','accounts_payable','supplier_receivable'))
  SELECT s.account, s.branch_id, sum(s.amount)::bigint FROM s GROUP BY 1, 2 HAVING sum(s.amount) <> 0
$$;--> statement-breakpoint
-- subledger_rollforward (from 0207_ledger_close_and_refund.sql): staff debt as its own ledger from kpi_definition_since on; an earlier period reads as it did
CREATE OR REPLACE FUNCTION public.subledger_rollforward(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['owner','finance','auditor'], p_branch);
  v_tz text; -- the tenant's own time zone (its earliest branch, as tax_local_date): rows without a branch, tenant-wide facts
  v_end timestamptz; -- the end of p_to there
  v_ends jsonb; -- the end of p_to at each branch: a row is inside the period by its own branch's local day, like its movement
  v_first timestamptz; -- the earliest and the latest of these ends
  v_last timestamptz;
  v_cut timestamptz;
  v_ledgers jsonb;
  v_checks jsonb;
  v_pkp_ever boolean;
  v_periods jsonb;
  v_split boolean := coalesce(p_to >= public.kpi_definition_since('k17'), false);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  v_tz := coalesce((SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id ORDER BY b.created_at, b.id LIMIT 1), 'Asia/Jakarta');
  v_end := ((p_to + 1)::timestamp AT TIME ZONE v_tz);
  SELECT coalesce(jsonb_object_agg(b.id, (p_to + 1)::timestamp AT TIME ZONE b.timezone), '{}'::jsonb),
         least(v_end, min((p_to + 1)::timestamp AT TIME ZONE b.timezone)), greatest(v_end, max((p_to + 1)::timestamp AT TIME ZONE b.timezone))
    INTO v_ends, v_first, v_last FROM public.branches b WHERE b.tenant_id = a.tenant_id;
  v_cut := (SELECT c.cutover_at FROM public.vat_cutovers c WHERE c.tenant_id = a.tenant_id);
  -- 0187: the movements up to p_to summed per (ledger, term, branch, part, object, before / in the period); the object only where a check
  -- below compares one, the part only where it is shown; split_spend: a patient-balance spend between the first and the last branch
  -- midnight of p_to. sl_res: the last pre-cutover residue day of each ledger, of every day.
  CREATE TEMP TABLE IF NOT EXISTS pg_temp.sl_sum (ledger text, term text, branch_id uuid, dim text, object_id uuid, early boolean, split_spend boolean, amount bigint) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS pg_temp.sl_res (ledger text, day date) ON COMMIT DROP;
  TRUNCATE pg_temp.sl_sum;
  TRUNCATE pg_temp.sl_res;
  WITH m AS MATERIALIZED (
         SELECT m.ledger, m.term, m.branch_id, m.day < p_from AS early, m.day <= p_to AS upto, (m.ledger = 'patient_balance' AND m.amount < 0 AND m.term <> 'opening_reversal' AND m.at >= v_first AND m.at < v_last) AS split_spend, sum(m.amount)::bigint AS amount,
                CASE WHEN m.ledger IN ('cash_bank','gateway_clearing','commission_payable','staff_receivable') THEN m.dim END AS dim,
                CASE WHEN m.ledger IN ('patient_balance','booking_dp','receivables','package_liability') THEN m.object_id END AS object_id,
                max(m.day) FILTER (WHERE m.source_kind = 'vat_cutover_opening') AS res
           FROM (SELECT x.day, x.at, x.branch_id, x.dim, x.source_kind, x.object_id, z.* FROM public.subledger_movements(a.tenant_id) x
                  -- P11: before its day a staff debt was a negative part of commission owed
                  CROSS JOIN LATERAL (SELECT CASE WHEN v_split OR x.ledger <> 'staff_receivable' THEN x.ledger ELSE 'commission_payable' END AS ledger,
                                             CASE WHEN v_split OR x.ledger NOT IN ('staff_receivable','commission_payable') THEN x.term WHEN x.term IN ('taken_back','moved') THEN 'adjusted' WHEN x.term = 'recovered' THEN 'paid' ELSE x.term END AS term,
                                             CASE WHEN v_split OR x.ledger <> 'staff_receivable' THEN x.amount ELSE -x.amount END AS amount) z
                  WHERE v_split OR x.term <> 'decided_before') m WHERE p_branch IS NULL OR m.branch_id = p_branch
          GROUP BY m.ledger, m.term, m.branch_id, m.day < p_from, m.day <= p_to, (m.ledger = 'patient_balance' AND m.amount < 0 AND m.term <> 'opening_reversal' AND m.at >= v_first AND m.at < v_last),
                   CASE WHEN m.ledger IN ('cash_bank','gateway_clearing','commission_payable','staff_receivable') THEN m.dim END,
                   CASE WHEN m.ledger IN ('patient_balance','booking_dp','receivables','package_liability') THEN m.object_id END),
       z AS (INSERT INTO pg_temp.sl_res SELECT m.ledger, max(m.res) FROM m WHERE m.res IS NOT NULL GROUP BY m.ledger)
  INSERT INTO pg_temp.sl_sum SELECT m.ledger, m.term, m.branch_id, m.dim, m.object_id, m.early, m.split_spend, m.amount FROM m WHERE m.upto;
  SELECT coalesce(jsonb_object_agg(l.ledger, jsonb_build_object(
           'opening', l.opening, 'closing', l.closing,
           -- (D-C1 / Panel 2 R1) a ledger whose objects carry a pre-cutover residue claims an opening / closing only once every residue row of
           -- the view is inside it — by each row's OWN local date (its object's branch time zone; Sol r2 #2); without a residue every date is
           -- exact
           'closing_complete', NOT (l.res_last IS NOT NULL AND l.res_last > p_to), 'opening_complete', NOT (l.res_last IS NOT NULL AND l.res_last >= p_from),
           'known_before_cutover', CASE WHEN l.res_last IS NOT NULL AND l.res_last > p_to THEN l.closing END,
           'terms', coalesce((SELECT jsonb_object_agg(t.term, t.amount) FROM (SELECT m.term, sum(m.amount)::bigint amount FROM pg_temp.sl_sum m
                                                                            WHERE m.ledger = l.ledger AND NOT m.early GROUP BY m.term) t), '{}'::jsonb),
           'by_dim', coalesce((SELECT jsonb_object_agg(t.dim, t.amount) FROM (SELECT m.dim, sum(m.amount)::bigint amount FROM pg_temp.sl_sum m
                                                                             WHERE m.ledger = l.ledger AND m.dim IS NOT NULL AND l.ledger IN ('cash_bank','gateway_clearing','commission_payable','staff_receivable')
                                                                             GROUP BY m.dim) t), '{}'::jsonb),
           'by_branch', coalesce((SELECT jsonb_object_agg(coalesce(t.branch_id::text, '-'), t.amount) FROM (SELECT m.branch_id, sum(m.amount)::bigint amount FROM pg_temp.sl_sum m
                                                                               WHERE m.ledger = l.ledger GROUP BY m.branch_id) t), '{}'::jsonb))), '{}'::jsonb)
    INTO v_ledgers
    FROM (SELECT x.ledger, coalesce(sum(m.amount) FILTER (WHERE m.early), 0)::bigint opening, coalesce(sum(m.amount), 0)::bigint closing,
                 (SELECT z.day FROM pg_temp.sl_res z WHERE z.ledger = x.ledger) res_last
            FROM unnest(ARRAY['cash_bank','gateway_clearing','paid_not_delivered','receivables','patient_balance','package_liability','inter_branch',
                              'booking_dp','commission_payable','vat'] || CASE WHEN v_split THEN ARRAY['staff_receivable'] ELSE '{}'::text[] END) x(ledger)
            LEFT JOIN pg_temp.sl_sum m ON m.ledger = x.ledger GROUP BY x.ledger) l;
  -- independent checks at p_to (plan r5 §2.5); each comparator returns its mismatches
  v_checks := jsonb_build_object(
    -- stored historical stock: per patient balance_after of the last entry ≤ p_to vs the per-account ledger sum (tenant-wide: a balance has
    -- no stored origin split). Between the first and the last branch midnight only some branches' entries are inside: each is added by its
    -- own branch's day, and a spend by the reader's split (it is dated at the branches its money came from). One time zone: no such entry.
    'patient_balance', CASE WHEN p_branch IS NULL THEN (SELECT jsonb_build_object('level', 'stored_stock', 'expected', coalesce(sum(st.v), 0)::bigint,
        'mismatches', count(*) FILTER (WHERE st.v <> coalesce(lg.v, 0)))
        FROM (SELECT ac.account_id, (coalesce(la.balance_after, 0) + coalesce(wi.v, 0) + coalesce(sp.v, 0))::bigint v
                FROM (SELECT DISTINCT b.account_id FROM public.balance_entries b WHERE b.tenant_id = a.tenant_id AND b.created_at < v_last) ac
                LEFT JOIN (SELECT DISTINCT ON (b.account_id) b.account_id, b.balance_after FROM public.balance_entries b WHERE b.tenant_id = a.tenant_id AND b.created_at < v_first
                            ORDER BY b.account_id, b.seq DESC) la ON la.account_id = ac.account_id
                LEFT JOIN (SELECT b.account_id, sum(b.amount) v FROM public.balance_entries b
                            WHERE b.tenant_id = a.tenant_id AND b.created_at >= v_first AND b.created_at < v_last AND (b.amount > 0 OR b.kind = 'opening_reversal')
                              AND b.created_at < coalesce((v_ends ->> b.branch_id::text)::timestamptz, v_end) GROUP BY b.account_id) wi ON wi.account_id = ac.account_id
                LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM pg_temp.sl_sum m WHERE m.split_spend GROUP BY m.object_id) sp ON sp.object_id = ac.account_id) st
        LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM pg_temp.sl_sum m WHERE m.ledger = 'patient_balance' GROUP BY m.object_id) lg ON lg.object_id = st.account_id)
      ELSE jsonb_build_object('level', 'identity') END,
    -- stored historical stock: Σ vat_base of deposits received ≤ p_to and undecided or decided after; per deposit vs the ledger
    'booking_dp', CASE WHEN p_branch IS NULL THEN (SELECT jsonb_build_object('level', 'stored_stock', 'expected', coalesce(sum(CASE WHEN d.decided_at IS NULL OR d.decided_at >= coalesce((v_ends ->> d.branch_id::text)::timestamptz, v_end) THEN d.vat_base ELSE 0 END), 0)::bigint,
        'mismatches', count(*) FILTER (WHERE (CASE WHEN d.decided_at IS NULL OR d.decided_at >= coalesce((v_ends ->> d.branch_id::text)::timestamptz, v_end) THEN d.vat_base ELSE 0 END)
                                              <> coalesce(lg.v, 0)))
        FROM public.booking_deposits d LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM pg_temp.sl_sum m WHERE m.ledger = 'booking_dp' GROUP BY m.object_id) lg ON lg.object_id = d.id WHERE d.tenant_id = a.tenant_id AND d.received_at < coalesce((v_ends ->> d.branch_id::text)::timestamptz, v_end))
      ELSE jsonb_build_object('level', 'identity') END,
    -- object level: per receivable, amount − collections ≤ p_to − write-offs ≤ p_to vs its ledger movements; plus today's stored columns
    'receivables', (SELECT jsonb_build_object('level', 'object', 'expected', coalesce(sum(o.v), 0)::bigint,
        'mismatches', count(*) FILTER (WHERE o.v <> coalesce(lg.v, 0)),
        'stored_now', CASE WHEN v_first > clock_timestamp() THEN coalesce(sum(o.stored), 0)::bigint END,
        'stored_mismatches', CASE WHEN v_first > clock_timestamp() THEN count(*) FILTER (WHERE o.stored <> o.v) END)
        FROM (SELECT r.id, x.amount - r.collected_amount - r.written_off_amount stored,
                     CASE WHEN r.created_at < coalesce((v_ends ->> r.branch_id::text)::timestamptz, v_end) THEN x.amount ELSE 0 END
                              - coalesce((SELECT sum(c.amount) FROM public.receivable_collections c WHERE c.tenant_id = r.tenant_id AND c.receivable_id = r.id AND c.received_at < coalesce((v_ends ->> c.branch_id::text)::timestamptz, v_end)), 0)
                              - coalesce((SELECT sum(w.amount) FROM public.write_offs w WHERE w.tenant_id = r.tenant_id AND w.receivable_id = r.id AND w.created_at < coalesce((v_ends ->> w.branch_id::text)::timestamptz, v_end)), 0) v
                FROM public.receivables r
               -- 0207: an opening receivable whose import was rolled back is worth nothing from its own day on, as its two movements say
               CROSS JOIN LATERAL (SELECT CASE WHEN r.state = 'opening_reversed' THEN 0 ELSE r.amount END AS amount) x
               WHERE r.tenant_id = a.tenant_id AND r.created_at < v_last AND (p_branch IS NULL OR r.branch_id = p_branch)) o
        LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM pg_temp.sl_sum m WHERE m.ledger = 'receivables' GROUP BY m.object_id) lg ON lg.object_id = o.id),
    -- object level, every package (open and closed; tenant-wide), against the STORED package state — independent of the seam events and the
    -- movement reader: closed → 0; open → (paid − moved to balance) on the own line, net of the package object's stored VAT position (PKP at
    -- issue: line recognised − package reversed − what redeemed sessions hold), less the allocated value of redeemed sessions, plus every
    -- difference line of an unredeemed session (paid − moved to balance − its stored VAT position). Stored columns are today's state, so the
    -- comparison runs when the report ends today or later (like the receivables' stored check); an incomplete (residue) package is skipped.
    'package_liability', CASE WHEN p_branch IS NOT NULL OR v_first <= clock_timestamp()
      THEN jsonb_build_object('level', 'object', 'ran', false, 'reason', CASE WHEN p_branch IS NOT NULL THEN 'branch_view' ELSE 'historical' END) ELSE
      (SELECT jsonb_build_object('level', 'object', 'ran', true, 'checked', count(*) FILTER (WHERE NOT k.inc), 'mismatches', count(*) FILTER (WHERE NOT k.inc AND k.ledger_v <> k.expect_v),
        'incomplete', count(*) FILTER (WHERE k.inc),
        'mismatched', coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'ledger', k.ledger_v, 'expected', k.expect_v)) FILTER (WHERE NOT k.inc AND k.ledger_v <> k.expect_v), '[]'::jsonb))
        FROM (SELECT p.id,
                     coalesce(lg.v, 0) ledger_v,
                     EXISTS (SELECT 1 FROM public.vat_cutover_openings o WHERE o.tenant_id = p.tenant_id AND (o.object_kind = 'package' AND o.object_id = p.id
                               OR o.object_kind = 'line' AND o.object_id IN (SELECT l2.id FROM public.invoice_lines l2 JOIN public.package_substitutions u2 ON u2.tenant_id = l2.tenant_id AND u2.id = l2.substitution_id WHERE u2.package_id = p.id))) inc,
                     CASE WHEN p.state <> 'active' THEN 0 ELSE
                       public.package_paid(p)
                       - CASE WHEN i.is_pkp_at_issue THEN l.vat_recognised_amount - p.vat_reversed_amount
                                 - coalesce((SELECT sum(ss.vat_recognised_amount) FROM public.package_sessions ss WHERE ss.tenant_id = p.tenant_id AND ss.package_id = p.id AND ss.state = 'redeemed'), 0)
                              ELSE 0 END
                       - coalesce((SELECT sum(ss.allocated_value) FROM public.package_sessions ss WHERE ss.tenant_id = p.tenant_id AND ss.package_id = p.id AND ss.state = 'redeemed'), 0)
                       + coalesce((SELECT sum(public.kasir_line_paid(dl.tenant_id, dl.id) - dl.moved_to_balance - (dl.vat_recognised_amount - dl.vat_reversed_amount))
                                     FROM public.invoice_lines dl JOIN public.package_substitutions u ON u.tenant_id = dl.tenant_id AND u.id = dl.substitution_id
                                     JOIN public.package_sessions ss ON ss.tenant_id = u.tenant_id AND ss.id = u.session_id
                                    WHERE u.package_id = p.id AND ss.state <> 'redeemed'), 0) END expect_v
                FROM public.packages p JOIN public.invoice_lines l ON l.tenant_id = p.tenant_id AND l.id = p.invoice_line_id
                JOIN public.invoices i ON i.tenant_id = p.tenant_id AND i.id = p.invoice_id
                LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM pg_temp.sl_sum m WHERE m.ledger = 'package_liability' GROUP BY m.object_id) lg ON lg.object_id = p.id
               WHERE p.tenant_id = a.tenant_id) k) END,
    -- object level per recipient: the ledger per staff vs Σ entitlements + adjustments − Σ paid lines ≤ p_to; and at each paid batch the
    -- batch line's carry-forward identity (net − carry out = gross + adjustments − carry in) and the carry-in equal to the previous paid
    -- line's carry-out
    'commission_payable', (SELECT jsonb_build_object('level', 'object', 'checked', count(*),
        'mismatches', count(*) FILTER (WHERE r.ledger_v <> r.expect_v),
        'carry_forward_mismatches', (SELECT count(*) FROM public.payout_batch_lines bl JOIN public.payout_batches pb ON pb.tenant_id = bl.tenant_id AND pb.id = bl.batch_id
              WHERE bl.tenant_id = a.tenant_id AND pb.state = 'paid' AND pb.paid_at < v_end
                AND (bl.net_payable - bl.carry_forward_out <> bl.gross + bl.adjustments - bl.carry_forward_in
                     -- the writer's carry-in (commission_carry_in, 0102): the latest earlier batch line of the staff member, whatever that batch's
                     -- state, unless its remainder had become a staff receivable when this batch was submitted (B-21)
                     -- P11: what every line submitted before it left open, less what the owner had decided by then
                     OR bl.recovered IS NOT NULL AND bl.carry_forward_in <> coalesce((SELECT sum(pl.carry_forward_out - pl.carry_forward_in) FROM public.payout_batch_lines pl JOIN public.payout_batches pp ON pp.tenant_id = pl.tenant_id AND pp.id = pl.batch_id
                                                                                       WHERE pl.tenant_id = bl.tenant_id AND pl.staff_id = bl.staff_id AND pp.submitted_at < pb.submitted_at), 0)
                                                                         - coalesce((SELECT sum(de.amount) FROM public.staff_debt_entries de WHERE de.tenant_id = bl.tenant_id AND de.staff_id = bl.staff_id AND de.decided_at < pb.submitted_at), 0)
                                                                         - coalesce((SELECT sum(sr.amount) FROM public.staff_commission_receivables sr WHERE sr.tenant_id = bl.tenant_id AND sr.staff_id = bl.staff_id AND sr.state <> 'open' AND sr.closed_as IS NULL AND sr.decided_at < pb.submitted_at), 0)
                     OR bl.recovered IS NULL AND bl.carry_forward_in <> coalesce((SELECT CASE WHEN EXISTS (SELECT 1 FROM public.staff_commission_receivables sr
                                                                                   WHERE sr.tenant_id = pl.tenant_id AND sr.source_batch_line_id = pl.id
                                                                                     AND sr.created_at <= pb.submitted_at)
                                                                     THEN 0 ELSE pl.carry_forward_out END
                                                          FROM public.payout_batch_lines pl JOIN public.payout_batches pp ON pp.tenant_id = pl.tenant_id AND pp.id = pl.batch_id
                                                          WHERE pl.tenant_id = bl.tenant_id AND pl.staff_id = bl.staff_id AND pp.period_start < pb.period_start
                                                          ORDER BY pp.period_start DESC LIMIT 1), 0))))
        FROM (SELECT st.staff_id,
                     coalesce((SELECT sum(m.amount) FROM pg_temp.sl_sum m WHERE m.ledger = 'commission_payable' AND m.dim = st.staff_id::text), 0)
                       - coalesce((SELECT sum(m.amount) FROM pg_temp.sl_sum m WHERE m.ledger = 'staff_receivable' AND m.dim = st.staff_id::text), 0) ledger_v,
                     coalesce((SELECT sum(e.amount) FROM public.commission_entitlements e WHERE e.tenant_id = a.tenant_id AND e.staff_id = st.staff_id AND e.accrued_at < coalesce((v_ends ->> e.branch_id::text)::timestamptz, v_end)
                                AND (p_branch IS NULL OR e.branch_id = p_branch)), 0)
                     + coalesce((SELECT sum(x.amount) FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id AND x.staff_id = st.staff_id AND x.adjusted_at < coalesce((v_ends ->> x.branch_id::text)::timestamptz, v_end)
                                AND (p_branch IS NULL OR x.branch_id = p_branch)), 0)
                     - CASE WHEN p_branch IS NULL THEN coalesce((SELECT sum(bl.net_payable) FROM public.payout_batch_lines bl JOIN public.payout_batches pb ON pb.tenant_id = bl.tenant_id AND pb.id = bl.batch_id
                                WHERE bl.tenant_id = a.tenant_id AND bl.staff_id = st.staff_id AND pb.state = 'paid' AND pb.paid_at < v_end), 0)
                            ELSE coalesce((SELECT sum(bb.earned - bb.lowered - bb.recovered) FROM public.payout_batch_branches bb JOIN public.payout_batches pb ON pb.tenant_id = bb.tenant_id AND pb.id = bb.batch_id
                                            WHERE bb.tenant_id = a.tenant_id AND bb.staff_id = st.staff_id AND bb.branch_id = p_branch AND pb.state = 'paid' AND pb.paid_at < v_end), 0) END
                     -- P11: what the owner decided (collected or waived) is no longer owed back
                     + coalesce((SELECT sum(de.amount) FROM public.staff_debt_entries de WHERE de.tenant_id = a.tenant_id AND de.staff_id = st.staff_id AND (p_branch IS NULL OR de.branch_id = p_branch)
                                  AND coalesce(de.received_on, public.tax_local_date(a.tenant_id, de.decided_at, NULL)) <= p_to), 0)
                     + CASE WHEN v_split AND p_branch IS NULL THEN coalesce((SELECT sum(sr.amount) FROM public.staff_commission_receivables sr WHERE sr.tenant_id = a.tenant_id AND sr.staff_id = st.staff_id AND sr.state <> 'open'
                                  AND sr.closed_as IS NULL AND sr.decided_at < v_end), 0) ELSE 0 END expect_v
                FROM (SELECT DISTINCT e.staff_id FROM public.commission_entitlements e WHERE e.tenant_id = a.tenant_id
                      UNION SELECT DISTINCT x.staff_id FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id) st) r),
    -- identity + cross-ledger invariant: every real receipt by method equals its allocations by target plus what is unallocated, and the
    -- inter-branch clearing nets to zero tenant-wide
    'receipts', (SELECT jsonb_build_object('level', 'identity', 'received', coalesce(sum(y.amount), 0)::bigint,
        'allocated', coalesce(sum(coalesce(al.s, 0)), 0)::bigint,
        'unallocated', coalesce(sum(y.amount - coalesce(al.s, 0)), 0)::bigint,
        'mismatches', count(*) FILTER (WHERE coalesce(al.s, 0) > y.amount),
        'ledger_mismatch', coalesce(sum(y.amount) FILTER (WHERE y.method <> 'balance'), 0)
                           <> coalesce((SELECT sum(m.amount) FROM pg_temp.sl_sum m WHERE m.ledger IN ('cash_bank','gateway_clearing') AND m.term = 'receipt'), 0))
        FROM public.payments y LEFT JOIN (SELECT x.payment_id, sum(x.amount) s FROM public.payment_allocations x WHERE x.tenant_id = a.tenant_id GROUP BY x.payment_id) al ON al.payment_id = y.id
       WHERE y.tenant_id = a.tenant_id AND NOT y.is_simulated AND y.received_at < coalesce((v_ends ->> y.branch_id::text)::timestamptz, v_end) AND (p_branch IS NULL OR y.branch_id = p_branch)),
    'inter_branch', jsonb_build_object('level', 'identity', 'expected', 0),
    'cash_bank', jsonb_build_object('level', 'identity'), 'gateway_clearing', jsonb_build_object('level', 'identity'),
    'paid_not_delivered', jsonb_build_object('level', 'identity'), 'vat', jsonb_build_object('level', 'identity'))
    -- P11: per person, corrections of paid commission that no paid batch holds yet, plus what the paid lines left open, less the decisions
    || CASE WHEN v_split AND p_branch IS NULL AND v_first > clock_timestamp() THEN jsonb_build_object('staff_receivable', (SELECT jsonb_build_object('level', 'object', 'checked', count(*), 'mismatches', count(*) FILTER (WHERE r.ledger_v <> r.expect_v))
        FROM (SELECT coalesce((SELECT sum(m.amount) FROM pg_temp.sl_sum m WHERE m.ledger = 'staff_receivable' AND m.dim = st.staff_id::text), 0) ledger_v,
                     coalesce((SELECT -sum(x.amount) FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id AND x.staff_id = st.staff_id AND (x.after_payout OR public.commission_entitlement_paid(x.tenant_id, x.entitlement_id))
                                AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i JOIN public.payout_batches pb ON pb.tenant_id = i.tenant_id AND pb.id = i.batch_id AND pb.state = 'paid' WHERE i.tenant_id = x.tenant_id AND i.adjustment_id = x.id)), 0)
                     + coalesce((SELECT sum(bl.carry_forward_out - bl.carry_forward_in) FROM public.payout_batch_lines bl JOIN public.payout_batches pb ON pb.tenant_id = bl.tenant_id AND pb.id = bl.batch_id AND pb.state = 'paid'
                                  WHERE bl.tenant_id = a.tenant_id AND bl.staff_id = st.staff_id), 0)
                     - coalesce((SELECT sum(de.amount) FROM public.staff_debt_entries de WHERE de.tenant_id = a.tenant_id AND de.staff_id = st.staff_id), 0)
                     - coalesce((SELECT sum(sr.amount) FROM public.staff_commission_receivables sr WHERE sr.tenant_id = a.tenant_id AND sr.staff_id = st.staff_id AND sr.state <> 'open' AND sr.closed_as IS NULL), 0) expect_v
                FROM (SELECT DISTINCT x.staff_id FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id) st) r)) ELSE '{}'::jsonb END;
  -- VAT state: PKP at any time up to p_to, completeness against the cutover, and the D-A facts recorded per PKP month of the period
  v_pkp_ever := EXISTS (SELECT 1 FROM public.tax_profile_changes c WHERE c.tenant_id = a.tenant_id AND c.is_pkp AND c.changed_at < v_end);
  SELECT coalesce(jsonb_agg(jsonb_build_object('period', m.p, 'pkp', public.tax_pkp_at(a.tenant_id, least(v_end, ((m.p || '-01')::date + interval '1 month')::timestamp AT TIME ZONE v_tz) - interval '1 microsecond', NULL),
            'input_recorded', EXISTS (SELECT 1 FROM public.vat_input_credits c WHERE c.tenant_id = a.tenant_id AND c.tax_period = m.p),
            'paid_recorded', EXISTS (SELECT 1 FROM public.vat_payments x WHERE x.tenant_id = a.tenant_id AND x.tax_period = m.p)) ORDER BY m.p), '[]'::jsonb)
    INTO v_periods
    FROM (SELECT DISTINCT to_char(g, 'YYYY-MM') p FROM generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g) m;
  RETURN jsonb_build_object('role', a.role, 'from', p_from, 'to', p_to, 'branch_id', p_branch, 'can_record_vat', a.role = 'finance',
    'can_export', a.role IN ('owner','finance'),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'code', b.code) ORDER BY b.name) FROM public.branches b WHERE b.tenant_id = a.tenant_id), '[]'::jsonb),
    'ledgers', v_ledgers, 'checks', v_checks,
    'vat', jsonb_build_object('pkp_ever', v_pkp_ever, 'cutover_at', v_cut,
      -- the VAT closing / opening is claimed only when it includes no undatable pre-cutover movement (per-object residue rule, Panel 2 R1)
      'closing_complete', (v_ledgers -> 'vat' ->> 'closing_complete')::boolean, 'opening_complete', (v_ledgers -> 'vat' ->> 'opening_complete')::boolean,
      'periods', v_periods,
      'input_credits', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'period', c.tax_period, 'amount', c.amount, 'effective_on', c.effective_on,
                                   'evidence_ref', c.evidence_ref, 'reason', c.reason, 'recorded_at', c.recorded_at) ORDER BY c.recorded_at DESC)
                                 FROM public.vat_input_credits c WHERE c.tenant_id = a.tenant_id AND c.effective_on BETWEEN p_from AND p_to), '[]'::jsonb),
      'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'period', x.tax_period, 'amount', x.amount, 'paid_on', x.paid_on,
                              'ntpn', x.ntpn, 'reason', x.reason, 'recorded_at', x.recorded_at) ORDER BY x.recorded_at DESC)
                            FROM public.vat_payments x WHERE x.tenant_id = a.tenant_id AND x.paid_on BETWEEN p_from AND p_to), '[]'::jsonb)),
    'staff', coalesce((SELECT jsonb_object_agg(s.id, s.display_name) FROM public.staff s WHERE s.tenant_id = a.tenant_id
                         AND s.id::text IN (SELECT m.dim FROM pg_temp.sl_sum m WHERE m.ledger IN ('commission_payable','staff_receivable'))), '{}'::jsonb),
    'aging', CASE WHEN v_end > clock_timestamp() THEN (SELECT jsonb_build_object(
        'd0_30', coalesce(sum(o) FILTER (WHERE age <= 30), 0), 'd31_60', coalesce(sum(o) FILTER (WHERE age BETWEEN 31 AND 60), 0),
        'd61_90', coalesce(sum(o) FILTER (WHERE age BETWEEN 61 AND 90), 0), 'd90', coalesce(sum(o) FILTER (WHERE age > 90), 0))
        FROM (SELECT r.amount - r.collected_amount - r.written_off_amount o, (p_to - public.tax_local_date(r.tenant_id, r.created_at, r.branch_id)) age
                FROM public.receivables r WHERE r.tenant_id = a.tenant_id AND r.state = 'open' AND (p_branch IS NULL OR r.branch_id = p_branch)) x) END);
END
$$;--> statement-breakpoint
-- subledger_export (from 0121_subledgers.sql): staff debt as a ledger; the commission list keeps every correction, a debt with a minus sign, so a total stays earned less taken back less paid
CREATE OR REPLACE FUNCTION public.subledger_export(p_kind text, p_from date, p_to date, p_branch uuid DEFAULT NULL, p_staff uuid DEFAULT NULL)
RETURNS TABLE (c1 text, c2 text, c3 text, c4 text, c5 text, c6 text, c7 text, c8 text, c9 text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['owner','finance'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  IF p_kind IS NULL OR p_kind NOT IN ('cash_bank','gateway_clearing','paid_not_delivered','receivables','patient_balance','package_liability','inter_branch',
                                       'booking_dp','commission_payable','staff_receivable','vat','payments','invoice_lines','commissions','stock') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  IF p_staff IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = p_staff) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('export', 'subledger', NULL, 'success', 'subledger_export_' || CASE WHEN p_kind IN ('payments','invoice_lines','commissions','stock') THEN p_kind ELSE 'ledger' END);
  IF p_kind = 'payments' THEN
    RETURN QUERY SELECT 'tanggal', 'cabang', 'metode', 'jumlah', 'nomor_struk', 'id_pembayaran', 'id_invoice', 'lingkungan', ''
    UNION ALL (SELECT public.tax_local_date(y.tenant_id, y.received_at, y.branch_id)::text, b.code, y.method, y.amount::text, r.number, y.id::text, y.invoice_id::text, y.environment, ''
      FROM public.payments y JOIN public.branches b ON b.tenant_id = y.tenant_id AND b.id = y.branch_id JOIN public.receipts r ON r.tenant_id = y.tenant_id AND r.id = y.receipt_id
     WHERE y.tenant_id = a.tenant_id AND NOT y.is_simulated AND public.tax_local_date(y.tenant_id, y.received_at, y.branch_id) BETWEEN p_from AND p_to
       AND (p_branch IS NULL OR y.branch_id = p_branch) ORDER BY y.received_at, y.id);
  ELSIF p_kind = 'invoice_lines' THEN
    RETURN QUERY SELECT 'tanggal_terbit', 'cabang', 'nomor_invoice', 'id_baris', 'kategori_pajak', 'jumlah', 'dpp', 'ppn', 'status_invoice'
    UNION ALL (SELECT public.tax_local_date(i.tenant_id, i.issued_at, i.branch_id)::text, b.code, i.number, l.id::text, l.tax_category, l.line_total::text,
                      l.vat_base::text, l.vat_amount::text, i.state
      FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id JOIN public.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id
     WHERE l.tenant_id = a.tenant_id AND i.issued_at IS NOT NULL AND public.tax_local_date(i.tenant_id, i.issued_at, i.branch_id) BETWEEN p_from AND p_to
       AND (p_branch IS NULL OR i.branch_id = p_branch) ORDER BY i.issued_at, l.id);
  ELSIF p_kind = 'commissions' THEN
    RETURN QUERY SELECT 'tanggal', 'id_penerima', 'nama_penerima', 'jenis', 'jumlah', 'cabang', 'id_sumber', '', ''
    UNION ALL (SELECT m.day::text, m.dim, s.display_name, m.term, (CASE m.ledger WHEN 'staff_receivable' THEN -m.amount ELSE m.amount END)::text, b.code, m.source_id::text, '', ''
      FROM public.subledger_movements(a.tenant_id) m JOIN public.staff s ON s.tenant_id = a.tenant_id AND s.id::text = m.dim
      LEFT JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = m.branch_id
     WHERE m.ledger IN ('commission_payable','staff_receivable') AND m.day BETWEEN p_from AND p_to AND (p_staff IS NULL OR m.dim = p_staff::text)
       AND (p_branch IS NULL OR m.branch_id = p_branch) ORDER BY s.display_name, m.dim, m.at, m.source_id)
    UNION ALL (SELECT 'total', m.dim, s.display_name, 'total', sum(CASE m.ledger WHEN 'staff_receivable' THEN -m.amount ELSE m.amount END)::bigint::text, '', '', '', ''
      FROM public.subledger_movements(a.tenant_id) m JOIN public.staff s ON s.tenant_id = a.tenant_id AND s.id::text = m.dim
     WHERE m.ledger IN ('commission_payable','staff_receivable') AND m.day BETWEEN p_from AND p_to AND (p_staff IS NULL OR m.dim = p_staff::text) AND (p_branch IS NULL OR m.branch_id = p_branch)
     GROUP BY m.dim, s.display_name ORDER BY s.display_name, m.dim);
  ELSIF p_kind = 'stock' THEN
    RETURN QUERY SELECT 'tanggal', 'cabang', 'id_item_stok', 'id_batch', 'jenis', 'jumlah', 'saldo_setelah', 'sumber', 'id_sumber'
    UNION ALL (SELECT public.tax_local_date(sm.tenant_id, sm.created_at, sm.branch_id)::text, b.code, sm.item_id::text, sm.batch_id::text, sm.kind, sm.quantity::text,
                      sm.balance_after::text, sm.source_kind, sm.source_id::text
      FROM public.stock_movements sm JOIN public.branches b ON b.tenant_id = sm.tenant_id AND b.id = sm.branch_id
     WHERE sm.tenant_id = a.tenant_id AND public.tax_local_date(sm.tenant_id, sm.created_at, sm.branch_id) BETWEEN p_from AND p_to
       AND (p_branch IS NULL OR sm.branch_id = p_branch) ORDER BY sm.created_at, sm.seq);
  ELSE
    RETURN QUERY SELECT 'tanggal', 'cabang', 'buku', 'pos', 'jumlah', 'dimensi', 'sumber', 'id_sumber', 'objek'
    UNION ALL (SELECT m.day::text, b.code, m.ledger, m.term, m.amount::text, m.dim, m.source_kind, m.source_id::text, m.object_kind || ':' || m.object_id::text
      FROM public.subledger_movements(a.tenant_id) m LEFT JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = m.branch_id
     WHERE m.ledger = p_kind AND m.day BETWEEN p_from AND p_to AND (p_branch IS NULL OR m.branch_id = p_branch) ORDER BY m.at, m.source_id);
  END IF;
END
$$;--> statement-breakpoint

-- ── The readers ──
-- kpi_definition_since (from 0235_report_definitions.sql): K17 is unpaid commission only
CREATE OR REPLACE FUNCTION public.kpi_definition_since(p_kpi text) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_kpi IN ('k4','k12','k17') THEN DATE '2026-12-24' END
$$;--> statement-breakpoint
-- dashboard_kpi (from 0252_refund_rules_repairs.sql): K17 is unpaid commission only, with the staff debt beside it, from kpi_definition_since on
CREATE OR REPLACE FUNCTION public.dashboard_kpi(p_kpi text, p_from date, p_to date, p_branch uuid DEFAULT NULL, p_detail boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  -- 07 "Dashboards": owner, admin pusat, manager (own branch), finance full; auditor read; marketing K13; purchasing and pharmacist K18;
  -- central CS K13 (PR-33e). K5 keeps the sub-ledger readers' roles (owner, finance, auditor).
  v_roles text[] := CASE p_kpi
    WHEN 'k5' THEN ARRAY['owner','finance','auditor']
    WHEN 'k13' THEN ARRAY['owner','admin_pusat','manager','finance','auditor','central_cs','marketing']
    WHEN 'k14' THEN ARRAY['owner','admin_pusat','manager','finance','auditor','central_cs','marketing']
    WHEN 'k18' THEN ARRAY['owner','admin_pusat','manager','finance','auditor','purchasing','pharmacist']
    ELSE ARRAY['owner','admin_pusat','manager','finance','auditor'] END;
  a record;
  t uuid;
  v_now timestamptz := clock_timestamp();
  v_extra jsonb;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  IF p_kpi IS NULL OR p_kpi NOT IN ('k1','k2','k3','k4','k5','k6','k7','k8','k9','k10','k11','k12','k13','k14','k15','k16','k17','k18') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kpi' USING ERRCODE = '22023';
  END IF;
  a := public.dashboard_actor(v_roles, p_branch);
  t := a.tenant_id;
  PERFORM public.subledger_period_ok(p_from, p_to);
  -- every instant whose local day can be in [p_from, p_to] in any time zone (0186, kpi_k2_facts): an index range; the exact local day decides below
  v_lo := (p_from - 1)::timestamp AT TIME ZONE 'UTC';
  v_hi := (p_to + 2)::timestamp AT TIME ZONE 'UTC';
  CREATE TEMP TABLE IF NOT EXISTS pg_temp.dash_f (branch_id uuid, day date, dim text, amount bigint, money boolean, source_kind text, source_id uuid,
                                                  grp1 text, grp2 text, refs jsonb) ON COMMIT DROP;
  TRUNCATE pg_temp.dash_f;

  -- K1 Uang masuk: payments received (not simulated, not balance usage) − cash refunds (the cash entry of a paid refund, a refunded DP);
  -- by payment / refund local date, branch where paid
  IF p_kpi = 'k1' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT f.branch_id, f.day, f.dim, f.amount, true, f.source_kind, f.source_id, NULL, NULL FROM public.kpi_k1_facts(t, p_from, p_to) f;
  END IF;

  -- K2 Layanan selesai (and the K2 part of K7): the delivered net value the sub-ledger already derives at performance (a counted single
  -- treatment's line, a handed product's line, a charged consultation fee; T-104) + redeemed package sessions at their VAT-exclusive
  -- allocated value (BILL-7), by performance local date, executing branch.
  -- 0186: only the performances of [p_from, p_to] are read (subledger_performance).
  IF p_kpi IN ('k2','k7') THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT f.branch_id, f.day, f.dim, f.amount, true, f.source_kind, f.source_id, NULL, NULL FROM public.kpi_k2_facts(t, p_from, p_to) f;
  END IF;

  -- K3 Penjualan: lines of issued invoices after discount, excl. VAT (frozen at issue), by issue local date, selling branch; − the cancelled
  -- unpaid package remainder (net share) in the month of the close; − refunded sale value (net of reversed VAT) in the month of the refund.
  -- A voided invoice is excluded entirely.
  IF p_kpi = 'k3' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, (i.issued_at AT TIME ZONE b.timezone)::date, CASE WHEN pk.id IS NULL THEN 'line' ELSE 'package' END,
           l.line_total - l.vat_amount, true, 'invoice_line', l.id, NULL, NULL
      FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
      JOIN public.branches b ON b.tenant_id = l.tenant_id AND b.id = l.branch_id
      LEFT JOIN public.packages pk ON pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id
     WHERE l.tenant_id = t AND i.issued_at >= v_lo AND i.issued_at < v_hi
    UNION ALL
    SELECT pk.sold_branch_id, public.tax_local_date(t, pk.closed_at, pk.sold_branch_id), 'cancelled_remainder',
           -((pk.remainder_cancelled * (l.line_total - l.vat_amount)) / l.line_total), true, 'package', pk.id, NULL, NULL
      FROM public.packages pk JOIN public.invoice_lines l ON l.tenant_id = pk.tenant_id AND l.id = pk.invoice_line_id
      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
     WHERE pk.tenant_id = t AND pk.remainder_cancelled > 0 AND l.line_total > 0 AND pk.closed_at >= v_lo AND pk.closed_at < v_hi
    UNION ALL
    SELECT l.branch_id, public.tax_local_date(t, r.paid_at, l.branch_id), 'refund', -(r.amount - r.vat_reversed), true, 'refund', r.id, NULL, NULL
      FROM public.refunds r JOIN public.invoice_lines l ON l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id
      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
     WHERE r.tenant_id = t AND r.state = 'paid' AND r.paid_at >= v_lo AND r.paid_at < v_hi;
  END IF;

  -- K4 Piutang at p_to (Panel 2 decision 1 (b)): open patient receivables (amount − collections − write-offs up to p_to), aged from
  -- the oldest bill they hold (0235, LEDGER-33; an opening balance from its own date; receivables.created_at for a p_to before kpi_definition_since); plus the unpaid part of lines on issued invoices of visits closed by p_to, aged from invoices.issued_at.
  -- Unpaid package remainders and in-progress visits are excluded. dim = aging bucket (0-30, 31-60, 61-90, >90 days at p_to); branch of the
  -- invoice / receivable. r3 (review 3ba1bf52 F2; Sol 2026-11-20): every subtraction is a DATED fact up to p_to, so a later fact never
  -- changes an earlier report — real allocations (created_at), applied deposits (decided_at), conversions (the receivable's created_at), and
  -- a cancellation by its writer's dated fact. One writer of a closed visit line's cancelled_amount (0121 interrupted_to_balance,
  -- addition branch) posts balance_entries 'from_interrupted_treatment' with source = the execution of the line's plan item on this visit;
  -- its created_at dates the cancellation (package_close_do cancels a package line or a substitution difference line, neither a visit line).
  -- 0252: Batalkan Item (invoice_line_take_off) is the second writer; each take-off is dated by its own taken_at, several may stand on one line.
  -- A cancelled_amount no dated fact explains is never valued: K4 is then incomplete (no total, no aging; extra.undated_cancellations).
  IF p_kpi = 'k4' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH lc AS (
      SELECT l.id AS line_id, l.cancelled_amount,
             (SELECT min(b.created_at) FROM public.treatment_executions e
                JOIN public.balance_entries b ON b.tenant_id = e.tenant_id AND b.kind = 'from_interrupted_treatment' AND b.source_kind = 'treatment_execution' AND b.source_id = e.id
               WHERE e.tenant_id = l.tenant_id AND e.visit_id = i.visit_id AND e.plan_item_id = l.plan_item_id) AS cancelled_at
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
       WHERE l.tenant_id = t AND l.cancelled_amount > 0 AND l.plan_item_id IS NOT NULL AND i.visit_id IS NOT NULL),
    -- 0187: `at <= p_to` in a branch is `at` before the end of p_to there; each subtraction is summed once per line / receivable
    bt AS (SELECT b.id, b.timezone AS tz, (p_to + 1)::timestamp AT TIME ZONE b.timezone AS till FROM public.branches b WHERE b.tenant_id = t),
    tk AS (SELECT k.invoice_line_id AS id, sum(k.cancelled_amount) AS s, coalesce(sum(k.cancelled_amount) FILTER (WHERE k.taken_at < b.till), 0) AS till
             FROM public.invoice_line_take_offs k JOIN bt b ON b.id = k.branch_id WHERE k.tenant_id = t GROUP BY 1),
    rv AS (SELECT r.id, r.branch_id, r.created_at, r.amount, b.tz,
                  CASE WHEN p_to >= public.kpi_definition_since('k4') THEN
                    CASE WHEN r.is_opening THEN (SELECT min(f.effective_date) FROM public.import_opening_facts f WHERE f.tenant_id = r.tenant_id AND f.entity_id = r.id)
                         ELSE (SELECT min((i.issued_at AT TIME ZONE b.tz)::date) FROM public.receivable_lines rl JOIN public.invoice_lines il ON il.tenant_id = rl.tenant_id AND il.id = rl.invoice_line_id
                                 JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id WHERE rl.tenant_id = r.tenant_id AND rl.receivable_id = r.id) END END AS billed
             FROM public.receivables r JOIN bt b ON b.id = r.branch_id WHERE r.tenant_id = t AND r.created_at < b.till AND r.state <> 'opening_reversed'), -- 0245: a debt of an import that was undone was never owed, as in the receivables ledger
    co AS (SELECT c.receivable_id AS id, sum(c.amount) AS s FROM public.receivable_collections c JOIN bt b ON b.id = c.branch_id
            WHERE c.tenant_id = t AND c.received_at < b.till GROUP BY 1),
    wo AS (SELECT w.receivable_id AS id, sum(w.amount) AS s FROM public.write_offs w JOIN bt b ON b.id = w.branch_id
            WHERE w.tenant_id = t AND w.created_at < b.till GROUP BY 1),
    pd AS (SELECT pa.invoice_line_id AS id, sum(pa.amount) AS s FROM public.payment_allocations pa JOIN bt b ON b.id = pa.branch_id
            WHERE pa.tenant_id = t AND pa.invoice_line_id IS NOT NULL AND NOT pa.is_simulated AND pa.created_at < b.till GROUP BY 1),
    dp AS (SELECT d.applied_line_id AS id, sum(d.amount) AS s FROM public.booking_deposits d JOIN bt b ON b.id = d.branch_id
            WHERE d.tenant_id = t AND d.applied_line_id IS NOT NULL AND d.state = 'applied' AND d.decided_at < b.till GROUP BY 1),
    rc AS (SELECT rl.invoice_line_id AS id, sum(rl.amount) AS s FROM public.receivable_lines rl JOIN rv ON rv.id = rl.receivable_id WHERE rl.tenant_id = t GROUP BY 1),
    x AS (
      SELECT rv.branch_id, least(rv.billed, (rv.created_at AT TIME ZONE rv.tz)::date) AS day, 'receivable'::text AS sk, rv.id AS sid,
             rv.amount - coalesce(co.s, 0) - coalesce(wo.s, 0) AS owed
        FROM rv LEFT JOIN co ON co.id = rv.id LEFT JOIN wo ON wo.id = rv.id
      UNION ALL
      SELECT l.branch_id, (i.issued_at AT TIME ZONE lb.tz)::date, CASE WHEN l.cancelled_amount > coalesce(tk.s, 0) AND lc.cancelled_at IS NULL THEN 'undated' ELSE 'invoice_line' END, l.id,
             l.line_total - coalesce(tk.till, 0) - CASE WHEN lc.cancelled_at < lb.till THEN l.cancelled_amount - coalesce(tk.s, 0) ELSE 0 END - coalesce(pd.s, 0) - coalesce(dp.s, 0) - coalesce(rc.s, 0)
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
        JOIN public.visits v ON v.tenant_id = i.tenant_id AND v.id = i.visit_id
        JOIN bt vb ON vb.id = v.branch_id AND v.closed_at < vb.till
        JOIN bt lb ON lb.id = l.branch_id
        LEFT JOIN lc ON lc.line_id = l.id LEFT JOIN tk ON tk.id = l.id LEFT JOIN pd ON pd.id = l.id LEFT JOIN dp ON dp.id = l.id LEFT JOIN rc ON rc.id = l.id
       WHERE l.tenant_id = t
         AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id))
    SELECT x.branch_id, x.day, CASE WHEN x.sk = 'undated' THEN 'undated' WHEN p_to - x.day <= 30 THEN '0-30' WHEN p_to - x.day <= 60 THEN '31-60' WHEN p_to - x.day <= 90 THEN '61-90' ELSE '>90' END,
           x.owed, true, x.sk, x.sid, NULL, NULL, NULL::jsonb
      FROM x WHERE x.owed > 0 OR x.sk = 'undated';
  END IF;

  -- K5 Kewajiban prabayar at p_to: paid-not-delivered + package liability + patient balance + booking DP, from the T-104 sub-ledger
  -- movements up to p_to (branch view = where the liability arose); expiry slice: the package liability of packages whose validity ends
  -- within 30 days after p_to; `incomplete` rows count movements inside a pre-cutover residue (the roll-forward's completeness rule).
  IF p_kpi = 'k5' THEN
    -- 0187: only these four ledgers are computed; without p_detail one row per (branch, ledger, package), dated p_to, is kept
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH m AS MATERIALIZED (
      SELECT x.* FROM public.subledger_movements(t, ARRAY['paid_not_delivered','package_liability','patient_balance','booking_dp']) x WHERE x.day <= p_to)
    SELECT m.branch_id, m.day, m.ledger, m.amount, true, m.source_kind, m.source_id, m.object_kind, m.object_id::text, NULL::jsonb FROM m WHERE p_detail
    UNION ALL
    SELECT m.branch_id, p_to, m.ledger, sum(m.amount)::bigint, true, NULL, NULL, m.object_kind, CASE WHEN m.ledger = 'package_liability' THEN m.object_id END::text, NULL
      FROM m WHERE NOT p_detail GROUP BY m.branch_id, m.ledger, m.object_kind, CASE WHEN m.ledger = 'package_liability' THEN m.object_id END
    UNION ALL
    SELECT m.branch_id, m.day, 'incomplete', 1, false, m.source_kind, m.source_id, NULL, NULL, NULL FROM m WHERE m.incomplete;
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT f.branch_id, f.day, 'packages_expiring_30', f.amount, false, f.source_kind, f.source_id, f.grp1, f.grp2
      FROM pg_temp.dash_f f JOIN public.packages pk ON pk.tenant_id = t AND pk.id = f.grp2::uuid
     WHERE f.dim = 'package_liability' AND f.grp1 = 'package' AND pk.state = 'active'
       AND public.tax_local_date(t, pk.validity_end, pk.sold_branch_id) > p_to AND public.tax_local_date(t, pk.validity_end, pk.sold_branch_id) <= p_to + 30;
  END IF;

  -- K6 Paket kedaluwarsa ke saldo: paid-unused value moved to balance at expiry, by close local date, selling branch
  IF p_kpi = 'k6' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT pk.sold_branch_id, public.tax_local_date(t, pk.closed_at, pk.sold_branch_id), 'expired_to_balance', pk.paid_unused_moved, true, 'package', pk.id, NULL, NULL
      FROM public.packages pk WHERE pk.tenant_id = t AND pk.state = 'expired' AND pk.paid_unused_moved > 0 AND pk.closed_at >= v_lo AND pk.closed_at < v_hi;
  END IF;

  -- K7 Kontribusi = K2 − material cost − product cost (moving-average movement values) − performer commission (entitlements and their
  -- adjustments), executing branch. Flags (counts, not money): `estimasi` = a bulk-estimated consumption line (0079), `uncosted` = a
  -- movement valued without a known cost (A-13: "biaya belum lengkap"), never shown as zero cost.
  IF p_kpi = 'k7' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT m.branch_id, public.tax_local_date(t, m.created_at, m.branch_id), CASE m.kind WHEN 'consume' THEN 'material_cost' ELSE 'product_cost' END,
           v.value, true, 'stock_movement', m.id, NULL, NULL
      FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
     WHERE m.tenant_id = t AND m.created_at >= v_lo AND m.created_at < v_hi AND (m.kind = 'consume' AND m.source_kind = 'material_consumption' OR m.kind = 'dispense' AND m.source_kind = 'dispensing')
    UNION ALL
    SELECT m.branch_id, public.tax_local_date(t, m.created_at, m.branch_id), 'uncosted', 1, false, 'stock_movement', m.id, NULL, NULL
      FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
     WHERE m.tenant_id = t AND m.created_at >= v_lo AND m.created_at < v_hi AND v.uncosted_qty <> 0
       AND (m.kind = 'consume' AND m.source_kind = 'material_consumption' OR m.kind = 'dispense' AND m.source_kind = 'dispensing')
    UNION ALL
    SELECT c.branch_id, public.tax_local_date(t, c.consumed_at, c.branch_id), 'estimasi', 1, false, 'material_consumption_line', x.id, NULL, NULL
      FROM public.material_consumption_lines x JOIN public.material_consumptions c ON c.tenant_id = x.tenant_id AND c.id = x.consumption_id
     WHERE x.tenant_id = t AND x.estimated AND c.consumed_at >= v_lo AND c.consumed_at < v_hi
    UNION ALL
    SELECT e.branch_id, public.tax_local_date(t, e.accrued_at, e.branch_id), 'performer_commission', -e.amount, true, 'commission_entitlement', e.id, NULL, NULL
      FROM public.commission_entitlements e JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
     WHERE e.tenant_id = t AND e.accrued_at >= v_lo AND e.accrued_at < v_hi AND c.contribution_type = 'performer'
    UNION ALL
    SELECT x.branch_id, public.tax_local_date(t, x.adjusted_at, x.branch_id), 'performer_commission', -x.amount, true, 'commission_adjustment', x.id, NULL, NULL
      FROM public.commission_adjustments x JOIN public.commission_entitlements e ON e.tenant_id = x.tenant_id AND e.id = x.entitlement_id
      JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
     WHERE x.tenant_id = t AND x.adjusted_at >= v_lo AND x.adjusted_at < v_hi AND c.contribution_type = 'performer';
  END IF;

  -- K8 Konsultasi jadi pembelian: consultation visits (a consultation-fee decision exists) and those waived by a qualifying purchase on
  -- that visit (BILL-4); visit check-in local date, visit branch
  IF p_kpi = 'k8' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT v.branch_id, public.tax_local_date(t, v.checked_in_at, v.branch_id), d.dim, 1, false, 'visit', v.id, NULL, NULL
      FROM public.consultation_fees f JOIN public.visits v ON v.tenant_id = f.tenant_id AND v.id = f.visit_id
      CROSS JOIN LATERAL (SELECT 'consultation' UNION ALL SELECT 'purchase' WHERE f.state = 'waived' AND f.waiver = 'purchase') d(dim)
     WHERE f.tenant_id = t AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi;
  END IF;

  -- K9 Rencana dipilih: plan items recommended (not removed) by recommendation local date, plan item branch; count and value (the branch
  -- price effective at the recommendation, else the version's normal price, × quantity); selected = on a confirmed selection within
  -- 30 / 60 / 90 days
  IF p_kpi = 'k9' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    WITH r AS (
      SELECT p.id, p.branch_id, public.tax_local_date(t, p.created_at, p.branch_id) AS day,
             p.qty * coalesce((SELECT bp.price FROM public.branch_prices bp WHERE bp.tenant_id = p.tenant_id AND bp.branch_id = p.branch_id AND bp.item_id = cv.item_id
                                  AND bp.state = 'active' AND bp.effective_from <= p.created_at ORDER BY bp.effective_from DESC LIMIT 1), cv.normal_price) AS value,
             (SELECT min(public.tax_local_date(t, s.confirmed_at, p.branch_id)) FROM public.selection_items si
                JOIN public.selections s ON s.tenant_id = si.tenant_id AND s.id = si.selection_id AND s.confirmed_at IS NOT NULL
               WHERE si.tenant_id = p.tenant_id AND si.plan_item_id = p.id) AS sel_day
        FROM public.plan_items p JOIN public.catalog_versions cv ON cv.tenant_id = p.tenant_id AND cv.id = p.catalog_version_id
       WHERE p.tenant_id = t AND p.created_at >= v_lo AND p.created_at < v_hi AND p.removed_at IS NULL)
    SELECT r.branch_id, r.day, d.dim, d.amount, false, 'plan_item', r.id, NULL, NULL
      FROM r CROSS JOIN LATERAL (
        SELECT 'recommended_count', 1::bigint UNION ALL SELECT 'recommended_value', r.value
        UNION ALL SELECT 'selected_' || w || '_count', 1 FROM unnest(ARRAY[30,60,90]) w WHERE r.sel_day IS NOT NULL AND r.sel_day - r.day <= w
        UNION ALL SELECT 'selected_' || w || '_value', r.value FROM unnest(ARRAY[30,60,90]) w WHERE r.sel_day IS NOT NULL AND r.sel_day - r.day <= w) d(dim, amount);
  END IF;

  -- K10 / K11: visits of the canonical patient (merges followed); the first visit in the tenant is "new". K11: new patients of the period
  -- with a completed (closed) later visit within the SET-22 second-visit window in force at the first visit (D-06), first-visit branch.
  IF p_kpi IN ('k10','k11') THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    -- 0187: only the patients with a visit in the window, with every visit of theirs (the merged records too): the first visit and the
    -- earliest completed later day decide
    WITH p AS (SELECT DISTINCT public.patient_canonical(t, x.patient_id) AS cp FROM (
                 SELECT DISTINCT y.patient_id FROM public.visits y JOIN public.branches b ON b.tenant_id = y.tenant_id AND b.id = y.branch_id
                  WHERE y.tenant_id = t AND y.checked_in_at >= v_lo AND y.checked_in_at < v_hi AND (y.checked_in_at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to) x),
         r AS (SELECT p.cp, p.cp AS pid FROM p WHERE public.patient_canonical(t, p.cp) = p.cp
               UNION ALL
               SELECT p.cp, m.merged_id FROM p JOIN public.patient_merges m ON m.tenant_id = t AND m.survivor_id = p.cp AND m.undone_at IS NULL),
         v AS (SELECT x.id, x.branch_id, x.checked_in_at, x.closed_at, (x.checked_in_at AT TIME ZONE b.timezone)::date AS day, r.cp
                 FROM r JOIN public.visits x ON x.tenant_id = t AND x.patient_id = r.pid JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id),
         o AS (SELECT v.*, row_number() OVER (PARTITION BY v.cp ORDER BY v.checked_in_at, v.id) AS n FROM v),
         s AS (SELECT o.cp, min(o.day) AS day FROM o WHERE o.n > 1 AND o.closed_at IS NOT NULL GROUP BY o.cp)
    SELECT o.branch_id, o.day, CASE WHEN o.n = 1 THEN 'new' ELSE 'returning' END, 1, false, 'visit', o.id, NULL, NULL FROM o WHERE p_kpi = 'k10' AND o.day BETWEEN p_from AND p_to
    UNION ALL
    SELECT o.branch_id, o.day, d.dim, 1, false, 'visit', o.id, NULL, NULL
      FROM o LEFT JOIN s ON s.cp = o.cp CROSS JOIN LATERAL (
        SELECT 'new' UNION ALL
        SELECT 'second_visit' WHERE s.day - o.day <= coalesce((public.setting_value_at('SET-22', NULL, o.checked_in_at) ->> 'kunjungan_kedua')::integer, 60)) d(dim)
     WHERE p_kpi = 'k11' AND o.n = 1 AND o.day BETWEEN p_from AND p_to;
  END IF;

  -- K12 Tidak datang / batal < 24 jam (Panel 2 decision 2 (b)): appointments by start local date, booking branch. Numerator = no_show + a
  -- cancel less than 24 hours before the start (fixed KPI window, not SET-10). Denominator = the appointments that stayed on the book: not
  -- rescheduled, not cancelled 24 hours or more before the start, not an expired hold (held).
  -- 0235 (rulebook 20, amends DEC-121): an appointment the clinic cancelled is in neither, at any time before the start; it is its own dim, clinic_cause
  -- (Kendala klinik) or doctor_decision (Keputusan dokter). A cancellation without a stored cause counts as before.
  IF p_kpi = 'k12' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT ap.branch_id, public.tax_local_date(t, ap.starts_at, ap.branch_id), d.dim, 1, false, 'appointment', ap.id, NULL, NULL
      FROM public.appointments ap CROSS JOIN LATERAL (
        SELECT 'booked' WHERE ap.cancel_cause IS NULL UNION ALL
        SELECT 'no_show' WHERE ap.state = 'no_show' UNION ALL
        SELECT 'late_cancel' WHERE ap.state = 'cancelled' AND ap.cancel_cause IS NULL UNION ALL
        SELECT CASE ap.cancel_cause WHEN 'doctor' THEN 'doctor_decision' ELSE 'clinic_cause' END WHERE ap.cancel_cause IS NOT NULL) d(dim)
     WHERE ap.tenant_id = t AND ap.starts_at >= v_lo AND ap.starts_at < v_hi AND ap.state NOT IN ('rescheduled','held')
       AND NOT (ap.state = 'cancelled' AND ap.cancel_cause IS NULL AND ap.state_changed_at <= ap.starts_at - interval '24 hours');
  END IF;

  -- K14 Respons lead (Panel 2 decision 3 (a)): leads created inside the branch's opening hours (branch_is_open: weekly hours minus
  -- closures), by creation local date, lead branch; minutes to first response. Median and both on-time shares in `extra`: within 15 minutes
  -- (Appendix A literal) and within SET-20 (tenant SLA at creation). A lead without a branch or a response yet is counted as unanswered.
  -- r3 (review 3ba1bf52 F7) / r4 (re-review 3dcdb005 #2): amount = elapsed MICROSECONDS internally (timestamptz precision, lossless), so
  -- the thresholds compare exactly (<= 900 s, <= SET-20 × 60 s) and the median is taken before rounding; the public unit of the K14 amounts
  -- (by_dim / by_branch / rows) stays SECONDS (fraction kept), converted once at serialization; minutes only for display.
  IF p_kpi = 'k14' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, public.tax_local_date(t, l.created_at, l.branch_id), CASE WHEN l.first_response_at IS NULL THEN 'unanswered' ELSE 'answered' END,
           CASE WHEN l.first_response_at IS NULL THEN NULL ELSE (extract(epoch FROM l.first_response_at - l.created_at) * 1000000)::bigint END, false, 'lead', l.id,
           coalesce((public.setting_value_at('SET-20', NULL, l.created_at))::text, '15'), NULL
      FROM public.leads l WHERE l.tenant_id = t AND l.created_at >= v_lo AND l.created_at < v_hi AND l.branch_id IS NOT NULL AND public.branch_is_open(l.branch_id, l.created_at);
  END IF;

  -- K15 Utilisasi performer (Panel 2 decision 4 (b)): per performer and branch-local day, the union of booked intervals (appointments not
  -- cancelled, rescheduled, no-show or an expired hold) and executed intervals (finished counted executions), clipped to the day, ÷ rostered
  -- work minutes less breaks, leave dates excluded (target_scorecard's roster rule, 0103). Rows: dim `covered` / `rostered` minutes, grp1 =
  -- performer staff id. lazy: interval union in SQL per performer-day; a range_agg (PG14+) rewrite if it shows up in a measured read.
  -- r3 (review 3ba1bf52 F4/F6) / r4 (re-review 3dcdb005 #1): the roster is the branch's PERFORMERS only — a staff member for whom
  -- booking_eligible (0061: a role row without a named `assists` demotion, or a named performs / supervised row within the delegation
  -- floor) holds for at least one service version IN EFFECT on the shift's local date (from its activation, coalesce(decided_at,
  -- created_at), until the next active version's) of an item the branch offers (branch_services, the booking rule's offer; it keeps
  -- no history, so today's offer — lazy: a dated offer table if branch menus start changing mid-period). Idle eligible staff count; a
  -- staff member who only assists, a cashier or a manager is not performer capacity. Each row keeps its normalized minutes once;
  -- the contributing appointments / executions / shifts ride along as non-additive `refs` metadata.
  IF p_kpi = 'k15' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH perf AS (
      SELECT DISTINCT s.branch_id, s.staff_id, s.shift_date FROM public.staff_shifts s
        JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id
       WHERE s.tenant_id = t AND s.shift_date BETWEEN p_from AND p_to
         AND EXISTS (SELECT 1 FROM public.branch_services bs
                       JOIN public.catalog_items i ON i.tenant_id = bs.tenant_id AND i.id = bs.item_id AND i.kind = 'service'
                       JOIN public.catalog_versions v ON v.tenant_id = bs.tenant_id AND v.item_id = bs.item_id AND v.state IN ('active','superseded')
                      WHERE bs.tenant_id = t AND bs.branch_id = s.branch_id
                        AND coalesce(v.decided_at, v.created_at) < ((s.shift_date + 1)::timestamp AT TIME ZONE b.timezone)
                        AND NOT EXISTS (SELECT 1 FROM public.catalog_versions nx
                                         WHERE nx.tenant_id = v.tenant_id AND nx.item_id = v.item_id AND nx.version > v.version AND nx.state IN ('active','superseded')
                                           AND coalesce(nx.decided_at, nx.created_at) <= (s.shift_date::timestamp AT TIME ZONE b.timezone))
                        AND public.booking_eligible(t, s.branch_id, v.id, v.category, s.staff_id))),
    iv AS (
      SELECT ap.branch_id, ap.performer_staff_id AS staff, ap.starts_at AS s, ap.ends_at AS e, 'appointment'::text AS sk, ap.id AS sid
        FROM public.appointments ap WHERE ap.tenant_id = t AND ap.starts_at < v_hi AND ap.ends_at >= v_lo AND ap.state IN ('booked','confirmed','arrived')
      UNION ALL
      SELECT e.branch_id, e.performer_staff_id, e.started_at, e.finished_at, 'treatment_execution', e.id
        FROM public.treatment_executions e WHERE e.tenant_id = t AND e.state = 'finished' AND e.counted AND e.finished_at > e.started_at
         AND e.started_at < v_hi AND e.finished_at >= v_lo),
    dd AS (
      SELECT iv.branch_id, iv.staff, iv.sk, iv.sid, d::date AS day,
             greatest(iv.s, (d::date)::timestamp AT TIME ZONE b.timezone) AS s,
             least(iv.e, ((d::date) + 1)::timestamp AT TIME ZONE b.timezone) AS e
        FROM iv JOIN public.branches b ON b.tenant_id = t AND b.id = iv.branch_id
        CROSS JOIN LATERAL generate_series((iv.s AT TIME ZONE b.timezone)::date, ((iv.e - interval '1 microsecond') AT TIME ZONE b.timezone)::date, interval '1 day') d
       WHERE (iv.s AT TIME ZONE b.timezone)::date <= p_to AND ((iv.e - interval '1 microsecond') AT TIME ZONE b.timezone)::date >= p_from),
    ord AS (SELECT dd.*, max(dd.e) OVER (PARTITION BY dd.branch_id, dd.staff, dd.day ORDER BY dd.s, dd.e ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prev_e FROM dd),
    grp AS (SELECT ord.*, sum(CASE WHEN ord.prev_e IS NULL OR ord.s > ord.prev_e THEN 1 ELSE 0 END)
                            OVER (PARTITION BY ord.branch_id, ord.staff, ord.day ORDER BY ord.s, ord.e ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS g FROM ord),
    merged AS (SELECT grp.branch_id, grp.staff, grp.day, min(grp.s) AS s, max(grp.e) AS e FROM grp GROUP BY grp.branch_id, grp.staff, grp.day, grp.g)
    SELECT m.branch_id, m.day, 'covered', (sum(extract(epoch FROM m.e - m.s)) / 60)::bigint, false, 'performer_day', NULL::uuid, m.staff::text, NULL::text,
           (SELECT jsonb_agg(DISTINCT jsonb_build_object('source_kind', d.sk, 'source_id', d.sid)) FROM dd d
             WHERE d.branch_id = m.branch_id AND d.staff = m.staff AND d.day = m.day)
      FROM merged m GROUP BY m.branch_id, m.day, m.staff
    UNION ALL
    SELECT s.branch_id, s.shift_date, 'rostered',
           sum(CASE WHEN s.kind = 'work' THEN 1 ELSE -1 END
               * (extract(epoch FROM public.roster_instant(s.shift_date, s.ends, b.timezone) - public.roster_instant(s.shift_date, s.starts, b.timezone)))::bigint / 60)::bigint,
           false, 'performer_day', NULL::uuid, s.staff_id::text, NULL::text,
           jsonb_agg(jsonb_build_object('source_kind', 'staff_shift', 'source_id', s.id) ORDER BY s.starts, s.id)
      FROM public.staff_shifts s JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id
      JOIN perf ON perf.branch_id = s.branch_id AND perf.staff_id = s.staff_id AND perf.shift_date = s.shift_date
     WHERE s.tenant_id = t
       AND NOT EXISTS (SELECT 1 FROM public.staff_leave lv WHERE lv.tenant_id = s.tenant_id AND lv.staff_id = s.staff_id AND lv.cancelled_at IS NULL
                         AND s.shift_date BETWEEN lv.from_date AND lv.to_date)
     GROUP BY s.branch_id, s.shift_date, s.staff_id;
  END IF;

  -- K13 Konversi lead: leads by creation local date, lead branch; stages reached (booked, arrived, paid = converted); group 1 = source,
  -- group 2 = assignee staff id
  IF p_kpi = 'k13' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, public.tax_local_date(t, l.created_at, l.branch_id), d.dim, 1, false, 'lead', l.id, l.source, l.assignee_staff_id::text
      FROM public.leads l CROSS JOIN LATERAL (
        SELECT 'lead' UNION ALL SELECT 'booked' WHERE l.booked_at IS NOT NULL UNION ALL SELECT 'arrived' WHERE l.arrived_at IS NOT NULL
        UNION ALL SELECT 'paid' WHERE l.converted_at IS NOT NULL) d(dim)
     WHERE l.tenant_id = t AND l.created_at >= v_lo AND l.created_at < v_hi;
  END IF;

  -- K16 Lampiran produk: visits with a finished counted treatment, and those with a product line on an issued invoice of the visit
  IF p_kpi = 'k16' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT v.branch_id, public.tax_local_date(t, v.checked_in_at, v.branch_id), d.dim, 1, false, 'visit', v.id, NULL, NULL
      FROM public.visits v CROSS JOIN LATERAL (
        SELECT 'treatment_visit' UNION ALL
        SELECT 'with_product' WHERE EXISTS (
          SELECT 1 FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
            JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id
           WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND ci.kind = 'product')) d(dim)
     WHERE v.tenant_id = t AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi
       AND EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id
                                         AND e.state = 'finished' AND e.counted);
  END IF;

  -- K17 Komisi terutang (Panel 2 decision 5 (a); r3 review 3ba1bf52 F3, Sol 2026-11-20): owed at p_to from DATED movements, the
  -- commission_payable roll-forward (0121): entitlements (accrued_at) + adjustments (adjusted_at) + the net actually paid, signed negative,
  -- dated payout_batches.paid_at (payout_batch_lines.net_payable — carry-forward and staff receivables already inside the batch line, never
  -- subtracted again). dims accrued / adjusted / paid_net are money and sum to the owed total. The batches' CURRENT workflow state is not
  -- history (a rejection deletes a batch's items, 0102), so it is reported apart in extra.current_workflow (gross rupiah as of now,
  -- informational, never part of owed). grp1 = staff id, grp2 = contribution type (paid_net: '-', a batch line has none).
  IF p_kpi = 'k17' THEN
    -- 0187: refs carries the state of the row's batch now (extra.current_workflow). Without p_detail one row per (branch, part, staff, type,
    -- batch state) is kept, dated p_to for the period and the day before p_from for everything earlier.
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH x AS (
      SELECT e.branch_id, (e.accrued_at AT TIME ZONE b.timezone)::date AS day, 'accrued' AS dim, e.amount, 'commission_entitlement' AS sk, e.id AS sid,
             e.staff_id, c.contribution_type AS ct, pb.state
        FROM public.commission_entitlements e JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
        JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
        LEFT JOIN public.payout_batch_items bi ON bi.tenant_id = e.tenant_id AND bi.entitlement_id = e.id
        LEFT JOIN public.payout_batches pb ON pb.tenant_id = bi.tenant_id AND pb.id = bi.batch_id
       WHERE e.tenant_id = t AND e.amount <> 0 AND e.accrued_at < v_hi
      UNION ALL
      SELECT ad.branch_id, (ad.adjusted_at AT TIME ZONE b.timezone)::date, CASE WHEN ad.after_payout AND p_to >= public.kpi_definition_since('k17') THEN 'taken_back' ELSE 'adjusted' END, ad.amount, 'commission_adjustment', ad.id, ad.staff_id, c.contribution_type, pb.state
        FROM public.commission_adjustments ad JOIN public.commission_entitlements e ON e.tenant_id = ad.tenant_id AND e.id = ad.entitlement_id
        JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
        JOIN public.branches b ON b.tenant_id = ad.tenant_id AND b.id = ad.branch_id
        LEFT JOIN public.payout_batch_items bi ON bi.tenant_id = ad.tenant_id AND bi.adjustment_id = ad.id
        LEFT JOIN public.payout_batches pb ON pb.tenant_id = bi.tenant_id AND pb.id = bi.batch_id
       WHERE ad.tenant_id = t AND ad.amount <> 0 AND ad.adjusted_at < v_hi
      UNION ALL
      SELECT NULL::uuid, public.tax_local_date(t, pb.paid_at, NULL), 'paid_net', -l.net_payable, 'payout_batch', pb.id, l.staff_id, NULL, NULL
        FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
       WHERE pb.tenant_id = t AND pb.state = 'paid' AND l.net_payable > 0 AND (p_to >= public.kpi_definition_since('k17')) IS NOT TRUE
      UNION ALL -- P11 (rulebook 105): what the paid batches cleared of commission owed, what turned into a debt, and the staff debts
      SELECT m.branch_id, m.day, CASE WHEN m.ledger = 'staff_receivable' THEN 'staff_debt' WHEN m.term = 'moved' THEN 'moved' ELSE 'paid_net' END, m.amount, m.source_kind, m.source_id, m.object_id, NULL, NULL
        FROM public.subledger_movements(t, ARRAY['commission_payable','staff_receivable']) m
       WHERE p_to >= public.kpi_definition_since('k17') AND (m.ledger = 'staff_receivable' OR m.term IN ('paid','moved')))
    SELECT x.branch_id, x.day, x.dim, x.amount, true, x.sk, x.sid, x.staff_id::text, x.ct, to_jsonb(x.state) FROM x WHERE p_detail AND x.day <= p_to
    UNION ALL
    SELECT x.branch_id, CASE WHEN x.day >= p_from THEN p_to ELSE p_from - 1 END, x.dim, sum(x.amount)::bigint, true, NULL, NULL, x.staff_id::text, x.ct, to_jsonb(x.state)
      FROM x WHERE NOT p_detail AND x.day <= p_to GROUP BY x.branch_id, CASE WHEN x.day >= p_from THEN p_to ELSE p_from - 1 END, x.dim, x.staff_id, x.ct, x.state;
  END IF;

  -- K18 Risiko stok: now (dated p_to) — items whose fit quantity is below the branch minimum; fit batches expiring within the branch's
  -- SET-27 warning days; and, in the period, count lines with a variance on applied counts (by close local date)
  IF p_kpi = 'k18' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, p_to, 'below_min', 1, false, 'stock_item', l.item_id, NULL, NULL
      FROM public.stock_levels l
     WHERE l.tenant_id = t AND l.min_qty IS NOT NULL
       AND coalesce((SELECT sum(public.stock_fit_qty(b, v_now)) FROM public.stock_batches b
                      WHERE b.tenant_id = l.tenant_id AND b.branch_id = l.branch_id AND b.item_id = l.item_id), 0) < l.min_qty
    UNION ALL
    SELECT b.branch_id, p_to, 'expiring', 1, false, 'stock_batch', b.id, NULL, NULL
      FROM public.stock_batches b
     WHERE b.tenant_id = t AND b.quantity > 0 AND public.stock_unfit_reason(b, v_now) IS NULL
       AND b.expiry <= public.stock_local_date(t, b.branch_id, v_now)
                       + public.stock_expiry_days(t, b.branch_id, v_now)
    UNION ALL
    SELECT x.branch_id, public.tax_local_date(t, c.closed_at, c.branch_id), 'variance', 1, false, 'stock_count_line', x.id, NULL, CASE WHEN x.counted_qty < x.system_qty THEN 'short' ELSE 'surplus' END
      FROM public.stock_count_lines x JOIN public.stock_counts c ON c.tenant_id = x.tenant_id AND c.id = x.count_id
     WHERE x.tenant_id = t AND c.state = 'applied' AND c.closed_at >= v_lo AND c.closed_at < v_hi AND x.counted_qty IS NOT NULL AND x.counted_qty <> x.system_qty;
  END IF;

  -- the period (K4, K5 and K17 rows are a stock at p_to; K18's current rows are dated p_to) and the branch view
  IF p_kpi = 'k17' THEN  -- earned in the period: gross + adjustments with their date inside it (target_scorecard's commission_net)
    v_extra := jsonb_build_object('earned_net', (SELECT coalesce(sum(f.amount), 0)::bigint FROM pg_temp.dash_f f WHERE f.day BETWEEN p_from AND p_to
                                                   AND f.dim IN ('accrued','adjusted','taken_back') AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)),
      -- informational: gross rupiah of the entitlements / adjustments up to p_to by their batch's state NOW (not history; not owed)
      'current_workflow', (SELECT jsonb_build_object('as_of', v_now,
          'accrued', coalesce(sum(f.amount) FILTER (WHERE f.refs IS NULL OR f.refs #>> '{}' = 'draft'), 0)::bigint,
          'pending_approval', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'pending_approval'), 0)::bigint,
          'approved', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'approved'), 0)::bigint,
          'paid', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'paid'), 0)::bigint)
        FROM pg_temp.dash_f f
       WHERE f.dim IN ('accrued','adjusted','taken_back') AND f.day <= p_to AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)));
    IF p_to >= public.kpi_definition_since('k17') THEN
      v_extra := v_extra || (SELECT jsonb_build_object('since', public.kpi_definition_since('k17'), 'staff_debt', coalesce(sum(x.s), 0)::bigint,
          'staff_debt_by_staff', coalesce(jsonb_object_agg(x.g, x.s) FILTER (WHERE x.s <> 0), '{}'::jsonb))
        FROM (SELECT f.grp1 g, sum(f.amount)::bigint s FROM pg_temp.dash_f f WHERE f.dim = 'staff_debt' AND f.day <= p_to AND (a.branch_id IS NULL OR f.branch_id = a.branch_id) GROUP BY f.grp1) x);
      DELETE FROM pg_temp.dash_f f WHERE f.dim IN ('staff_debt','taken_back'); -- never part of commission owed
      UPDATE pg_temp.dash_f SET dim = 'adjusted' WHERE dim = 'moved';
    END IF;
  END IF;
  DELETE FROM pg_temp.dash_f f WHERE NOT (f.day BETWEEN p_from AND p_to OR p_kpi IN ('k4','k5','k17') AND f.day <= p_to)
                                  OR a.branch_id IS NOT NULL AND f.branch_id IS DISTINCT FROM a.branch_id;
  IF p_kpi = 'k14' THEN
    v_extra := (SELECT jsonb_build_object('leads', count(*), 'answered', count(f.amount),
                  'median_minutes', round((percentile_cont(0.5) WITHIN GROUP (ORDER BY f.amount) FILTER (WHERE f.amount IS NOT NULL) / 60000000.0)::numeric, 1),
                  'within_15m', count(*) FILTER (WHERE f.amount <= 900000000), 'within_sla', count(*) FILTER (WHERE f.amount <= f.grp1::bigint * 60000000),
                  'sla_minutes', (public.setting_value_at('SET-20', NULL, v_now))::integer)
                  FROM pg_temp.dash_f f)
              -- r4 (#3): within_sla is per lead against the SET-20 in effect at its entry; sla_mix says which thresholds the count mixes
              -- (sla_minutes is today's setting only, never the label of the historical count)
              || jsonb_build_object('sla_mix', coalesce((SELECT jsonb_agg(jsonb_build_object('minutes', x.m, 'leads', x.n, 'within', x.w) ORDER BY x.m) FROM (
                   SELECT f.grp1::integer m, count(*) n, count(*) FILTER (WHERE f.amount <= f.grp1::bigint * 60000000) w FROM pg_temp.dash_f f GROUP BY 1) x), '[]'::jsonb));
  ELSIF p_kpi = 'k15' THEN
    v_extra := (SELECT jsonb_build_object('covered_minutes', coalesce(sum(f.amount) FILTER (WHERE f.dim = 'covered'), 0)::bigint,
                  'rostered_minutes', coalesce(sum(f.amount) FILTER (WHERE f.dim = 'rostered'), 0)::bigint) FROM pg_temp.dash_f f);
  ELSIF p_kpi = 'k4' THEN
    v_extra := jsonb_build_object('undated_cancellations', (SELECT count(*) FROM pg_temp.dash_f f WHERE f.dim = 'undated'),
                                  'complete', NOT EXISTS (SELECT 1 FROM pg_temp.dash_f f WHERE f.dim = 'undated'))
               || CASE WHEN p_to >= public.kpi_definition_since('k4') THEN jsonb_build_object('since', public.kpi_definition_since('k4')) ELSE '{}'::jsonb END;
    IF EXISTS (SELECT 1 FROM pg_temp.dash_f f WHERE f.dim = 'undated') THEN TRUNCATE pg_temp.dash_f; END IF;  -- never a partial total or aging
  ELSIF p_kpi = 'k12' THEN
    v_extra := (SELECT jsonb_build_object('booked', count(*) FILTER (WHERE f.dim = 'booked'), 'failed', count(*) FILTER (WHERE f.dim IN ('no_show','late_cancel')),
                  'clinic_cause', count(*) FILTER (WHERE f.dim = 'clinic_cause'), 'doctor_decision', count(*) FILTER (WHERE f.dim = 'doctor_decision'),
                  'since', public.kpi_definition_since('k12')) FROM pg_temp.dash_f f);
  ELSIF p_kpi = 'k18' THEN  -- 0235 (LEDGER-11): shortages and surpluses apart, per branch too
    v_extra := (SELECT jsonb_build_object('short', count(*) FILTER (WHERE f.grp2 = 'short'), 'surplus', count(*) FILTER (WHERE f.grp2 = 'surplus'),
                  'by_branch', coalesce((SELECT jsonb_object_agg(y.branch_id, jsonb_build_object('short', y.s, 'surplus', y.p)) FROM (
                     SELECT g.branch_id, count(*) FILTER (WHERE g.grp2 = 'short') s, count(*) FILTER (WHERE g.grp2 = 'surplus') p FROM pg_temp.dash_f g WHERE g.dim = 'variance' GROUP BY g.branch_id) y), '{}'::jsonb))
                  FROM pg_temp.dash_f f WHERE f.dim = 'variance');
    IF a.role IN ('owner','finance','purchasing','manager','admin_pusat','auditor') THEN  -- at average cost, for the roles that read stock value; uncosted: movements without a known cost
      v_extra := v_extra || (SELECT jsonb_build_object('short_value', coalesce(-sum(v.value) FILTER (WHERE m.quantity < 0), 0)::bigint, 'surplus_value', coalesce(sum(v.value) FILTER (WHERE m.quantity > 0), 0)::bigint,
                    'uncosted', count(*) FILTER (WHERE v.uncosted_qty <> 0))
                    FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
                   WHERE m.tenant_id = t AND m.kind = 'adjust' AND m.source_kind = 'stock_count' AND m.created_at >= v_lo AND m.created_at < v_hi AND (a.branch_id IS NULL OR m.branch_id = a.branch_id)
                     AND public.tax_local_date(t, m.created_at, m.branch_id) BETWEEN p_from AND p_to);
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'kpi', p_kpi, 'from', p_from, 'to', p_to, 'branch_id', a.branch_id, 'as_of', v_now, 'extra', v_extra,
    'total', (SELECT sum(f.amount) FILTER (WHERE f.money) FROM pg_temp.dash_f f),
    'by_dim', coalesce((SELECT jsonb_object_agg(x.dim, x.s) FROM (SELECT f.dim, CASE WHEN p_kpi = 'k14' THEN trim_scale(sum(f.amount) / 1000000.0) ELSE sum(f.amount) END s FROM pg_temp.dash_f f GROUP BY f.dim) x), '{}'::jsonb),
    'by_branch', coalesce((SELECT jsonb_object_agg(y.k, y.d) FROM (
        SELECT coalesce(x.branch_id::text, '-') k, jsonb_object_agg(x.dim, x.s) d
          FROM (SELECT f.branch_id, f.dim, CASE WHEN p_kpi = 'k14' THEN trim_scale(sum(f.amount) / 1000000.0) ELSE sum(f.amount) END s FROM pg_temp.dash_f f GROUP BY f.branch_id, f.dim) x GROUP BY x.branch_id) y), '{}'::jsonb),
    'by_grp1', coalesce((SELECT jsonb_object_agg(y.k, y.d) FROM (
        SELECT x.grp1 k, jsonb_object_agg(x.dim, x.s) d
          FROM (SELECT f.grp1, f.dim, sum(f.amount)::bigint s FROM pg_temp.dash_f f WHERE f.grp1 IS NOT NULL AND p_kpi IN ('k13','k15','k17') GROUP BY f.grp1, f.dim) x GROUP BY x.grp1) y), '{}'::jsonb),
    'by_grp2', coalesce((SELECT jsonb_object_agg(y.k, y.d) FROM (
        SELECT x.grp2 k, jsonb_object_agg(x.dim, x.s) d
          FROM (SELECT coalesce(f.grp2, '-') grp2, f.dim, sum(f.amount)::bigint s FROM pg_temp.dash_f f WHERE p_kpi IN ('k13','k17') GROUP BY 1, f.dim) x GROUP BY x.grp2) y), '{}'::jsonb),
    'rows', CASE WHEN p_detail THEN coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', f.branch_id, 'day', f.day, 'dim', f.dim, 'amount', CASE WHEN p_kpi = 'k14' THEN trim_scale(f.amount / 1000000.0) ELSE f.amount END,
                                                                                  'source_kind', f.source_kind, 'source_id', f.source_id)
                                                          || CASE WHEN p_kpi = 'k15' THEN jsonb_build_object('grp1', f.grp1, 'refs', coalesce(f.refs, '[]'::jsonb)) ELSE '{}'::jsonb END
                                                        ORDER BY f.day, f.dim, f.grp1, f.source_id, f.source_kind, f.branch_id, f.amount, f.grp2) FROM pg_temp.dash_f f), '[]'::jsonb) END);
END
$$;--> statement-breakpoint
-- commission_batches_list (from 0102_commission.sql): what is still open of a debt, and how it ended
CREATE OR REPLACE FUNCTION public.commission_batches_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_reader();
BEGIN
  IF a.role NOT IN ('owner','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read commission batches' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'staff_id', a.staff_id,
    'can_open', a.role = 'finance', 'can_pay', a.role = 'finance', 'can_approve', a.role = 'owner',
    'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'period', b.period_key, 'period_start', b.period_start, 'period_end', b.period_end,
                 'closing_day', b.closing_day, 'state', b.state, 'approval_id', b.approval_id, 'submitted_at', b.submitted_at, 'paid_at', b.paid_at, 'paid_method', b.paid_method,
                 'submitted_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = b.tenant_id AND st.id = b.submitted_by),
                 'recipients', (SELECT count(*) FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id),
                 'net_payable', (SELECT coalesce(sum(l.net_payable), 0) FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id),
                 'open_period', b.period_end > clock_timestamp()) ORDER BY b.period_start DESC)
               FROM public.payout_batches b WHERE b.tenant_id = a.tenant_id), '[]'::jsonb),
    -- commission accrued and not yet in a batch (the coming batch)
    'unbatched', jsonb_build_object(
      'gross', coalesce((SELECT sum(e.amount) FROM public.commission_entitlements e WHERE e.tenant_id = a.tenant_id
                          AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = e.tenant_id AND i.entitlement_id = e.id)), 0),
      'adjustments', coalesce((SELECT sum(x.amount) FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id
                          AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = x.tenant_id AND i.adjustment_id = x.id)), 0)),
    'receivables', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'staff', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = r.tenant_id AND st.id = r.staff_id),
                 'amount', r.amount, 'open', CASE WHEN r.state = 'open' THEN coalesce((SELECT sum(d.amount) FROM public.commission_debt(r.tenant_id, r.staff_id) d), 0) ELSE 0 END, 'closed_as', r.closed_as,
                 'state', r.state, 'decided_at', r.decided_at,
                 'decision_reason', CASE WHEN a.role = 'auditor' THEN NULL ELSE r.decision_reason END) ORDER BY r.created_at DESC)
               FROM public.staff_commission_receivables r WHERE r.tenant_id = a.tenant_id), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- commission_batch_get (from 0102_commission.sql): what each line took, its branches, and a draft worked out as it stands now (preview)
CREATE OR REPLACE FUNCTION public.commission_batch_get(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
      'state', b.state, 'approval_id', b.approval_id, 'submitted_at', b.submitted_at, 'paid_at', b.paid_at, 'paid_method', b.paid_method,
      'submitted_by_me', b.submitted_by = a.staff_id, 'open_period', b.period_end > clock_timestamp(),
      'approval_state', (SELECT ap.state FROM public.approvals ap WHERE ap.tenant_id = b.tenant_id AND ap.id = b.approval_id)),
    'can_submit', a.role = 'finance' AND b.state = 'draft' AND b.period_end <= clock_timestamp(),
    'can_approve', a.role = 'owner' AND b.state = 'pending_approval',
    'can_pay', a.role = 'finance' AND b.state = 'approved',
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', l.staff_id, 'staff', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = l.tenant_id AND st.id = l.staff_id),
                 'gross', l.gross, 'adjustments', l.adjustments, 'carry_forward_in', l.carry_forward_in, 'net_payable', l.net_payable, 'carry_forward_out', l.carry_forward_out,
                 'lowered', l.lowered, 'recovered', l.recovered, 'set_off', l.set_off,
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
    'preview', CASE WHEN b.state = 'draft' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', z.staff_id, 'staff', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = b.tenant_id AND st.id = z.staff_id),
                 'gross', z.g, 'adjustments', -(z.l + z.n), 'carry_forward_in', z.c, 'net_payable', z.p, 'carry_forward_out', z.c + z.n - z.r, 'lowered', z.l, 'recovered', z.r, 'set_off', z.o, 'types', '[]'::jsonb) ORDER BY z.p DESC, z.staff_id)
               FROM (SELECT q.staff_id, sum(q.earned)::bigint g, sum(q.lowered)::bigint l, sum(q.debt_new)::bigint n, sum(q.debt_in)::bigint c, sum(q.paid)::bigint p, sum(q.recovered)::bigint r, max(q.set_off) o
                       FROM public.commission_batch_split(b.tenant_id, b.id) q GROUP BY q.staff_id) z), '[]'::jsonb) ELSE '[]'::jsonb END);
END
$$;--> statement-breakpoint
-- commission_mine (from 0102_commission.sql): what each batch lowered and recovered, and what is still open
CREATE OR REPLACE FUNCTION public.commission_mine(p_month text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('period', b.period_key, 'state', b.state, 'gross', l.gross, 'adjustments', l.adjustments,
                 'carry_forward_in', l.carry_forward_in, 'net_payable', l.net_payable, 'carry_forward_out', l.carry_forward_out, 'lowered', l.lowered, 'recovered', l.recovered, 'set_off', l.set_off, 'paid_at', b.paid_at) ORDER BY b.period_start DESC)
               FROM public.payout_batch_lines l JOIN public.payout_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
              WHERE l.tenant_id = a.tenant_id AND l.staff_id = a.staff_id), '[]'::jsonb),
    'debt', coalesce((SELECT sum(d.amount) FROM public.commission_debt(a.tenant_id, a.staff_id) d), 0),
    'receivables', coalesce((SELECT jsonb_agg(jsonb_build_object('amount', r.amount, 'state', r.state)) FROM public.staff_commission_receivables r
                              WHERE r.tenant_id = a.tenant_id AND r.staff_id = a.staff_id), '[]'::jsonb));
END
$$;
