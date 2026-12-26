-- 0347_assistant_commission: q-day
-- Question 66 (RULEBOOK 64, COMMISSION-ASSISTANT): the assistant of a finished and fully paid treatment may earn a fixed amount, on top of the performer's.
-- Off until the clinic's owner activates a rule for it: without one nothing is written and nothing changes. Sales from the start date of the rule.
-- A wrongly named assistant is corrected in the record, signed as the performer correction (0255); the commission follows, and what was paid already
-- is taken back in the next batch. No second approval: the same person names the assistant at the start, and the owner approves every batch.
-- Expand only: one wider check, one new table, new functions, replaced bodies. Money: REVIEW_REQUIRED (R3).
ALTER TABLE public.commission_contributions DROP CONSTRAINT commission_contributions_check;--> statement-breakpoint
ALTER TABLE public.commission_contributions ADD CONSTRAINT commission_contributions_check CHECK ("commission_contributions"."contribution_type" in ('closing_bc','guiding_bc','new_patient','performer','assistant') and "commission_contributions"."source_kind" in ('invoice_line','treatment_execution','examination')
      and (("commission_contributions"."contribution_type" in ('performer','assistant')) = ("commission_contributions"."source_kind" <> 'invoice_line'))
      and ("commission_contributions"."contribution_type" <> 'assistant' or "commission_contributions"."source_kind" = 'treatment_execution')
      and ("commission_contributions"."source_kind" = 'treatment_execution' or "commission_contributions"."invoice_line_id" is not null)
      and ("commission_contributions"."source_kind" <> 'invoice_line' or "commission_contributions"."source_id" = "commission_contributions"."invoice_line_id"));--> statement-breakpoint
-- Append-only. to_staff_id empty: nobody assisted.
CREATE TABLE "treatment_assistant_corrections" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"from_staff_id" uuid,
	"to_staff_id" uuid,
	"reason" text NOT NULL,
	"signed_by" uuid NOT NULL,
	"signed_as" text NOT NULL,
	"signed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"content_hash" text NOT NULL,
	"command_key" text NOT NULL,
	CONSTRAINT "treatment_assistant_corrections_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "treatment_assistant_corrections_seq_key" UNIQUE("tenant_id","execution_id","seq"),
	CONSTRAINT "treatment_assistant_corrections_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "treatment_assistant_corrections_check" CHECK ("seq" >= 1 and "from_staff_id" is distinct from "to_staff_id"
      and length(btrim("reason")) between 3 and 500 and "signed_as" in ('doctor','nurse','therapist') and "command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);--> statement-breakpoint
ALTER TABLE "treatment_assistant_corrections" ADD CONSTRAINT "treatment_assistant_corrections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_assistant_corrections" ADD CONSTRAINT "treatment_assistant_corrections_execution_fk" FOREIGN KEY ("tenant_id","branch_id","visit_id","execution_id") REFERENCES "public"."treatment_executions"("tenant_id","branch_id","visit_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_assistant_corrections" ADD CONSTRAINT "treatment_assistant_corrections_from_fk" FOREIGN KEY ("tenant_id","from_staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_assistant_corrections" ADD CONSTRAINT "treatment_assistant_corrections_to_fk" FOREIGN KEY ("tenant_id","to_staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_assistant_corrections" ADD CONSTRAINT "treatment_assistant_corrections_by_fk" FOREIGN KEY ("tenant_id","signed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.treatment_assistant_corrections', 'tenant-shared', 'treatment', '{}', 'treatment_assistant_correct (src/modules/treatment)', 'as the treatment');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.treatment_assistant_corrections', 'never');--> statement-breakpoint
ALTER TABLE public.treatment_assistant_corrections ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER treatment_assistant_corrections_immutable BEFORE UPDATE OR DELETE ON public.treatment_assistant_corrections FOR EACH ROW EXECUTE FUNCTION public.commission_insert_only();--> statement-breakpoint
ALTER TABLE public.treatment_assistant_corrections ENABLE ALWAYS TRIGGER treatment_assistant_corrections_immutable;--> statement-breakpoint
CREATE TRIGGER treatment_assistant_corrections_no_truncate BEFORE TRUNCATE ON public.treatment_assistant_corrections FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.treatment_assistant_corrections ENABLE ALWAYS TRIGGER treatment_assistant_corrections_no_truncate;--> statement-breakpoint
-- who assisted, as the record says now: the last signed correction, else the name given at the start
CREATE FUNCTION public.treatment_assistant_of(p_tenant uuid, p_execution uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN c.id IS NOT NULL THEN c.to_staff_id ELSE e.assisting_staff_id END
    FROM public.treatment_executions e
    LEFT JOIN LATERAL (SELECT x.id, x.to_staff_id FROM public.treatment_assistant_corrections x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id ORDER BY x.seq DESC LIMIT 1) c ON true
   WHERE e.tenant_id = p_tenant AND e.id = p_execution
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_assistant_of(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- who earns as the assistant: nobody earns twice for one treatment, so not the person the performer's commission goes to
CREATE FUNCTION public.commission_assistant_of(p_tenant uuid, p_execution uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.id FROM (SELECT public.treatment_assistant_of(p_tenant, p_execution) AS id) x
   WHERE x.id IS DISTINCT FROM public.commission_performer_of(p_tenant, p_execution) AND x.id IS DISTINCT FROM public.treatment_performer_of(p_tenant, p_execution)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_assistant_of(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- commission_kind_pays: 0255_commission_earned.sql body; the assistant: a fixed amount only
CREATE OR REPLACE FUNCTION public.commission_kind_pays(p_type text, p_kind text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(p_type IN ('closing_bc','guiding_bc','new_patient','performer') AND p_kind IN ('percent','fixed') OR p_type = 'assistant' AND p_kind = 'fixed', false)
$$;--> statement-breakpoint
-- commission_staff_role: 0102_commission.sql body; the assistant is a clinical role as the performer
CREATE OR REPLACE FUNCTION public.commission_staff_role(p_tenant uuid, p_staff uuid, p_type text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT r.role FROM public.staff_roles r
   WHERE r.tenant_id = p_tenant AND r.staff_id = p_staff AND r.role <> 'owner'
   ORDER BY CASE WHEN p_type IN ('closing_bc','guiding_bc') AND r.role = 'bc' THEN 0
                 WHEN p_type IN ('performer','assistant') AND r.role IN ('doctor','nurse','therapist') THEN 0
                 WHEN p_type = 'new_patient' AND r.role IN ('fo_cashier','central_cs','bc') THEN 0 ELSE 1 END, r.role
   LIMIT 1
$$;--> statement-breakpoint
-- commission_item_scopes: 0102_commission.sql body; an item that pays its performer may pay the assistant too
CREATE OR REPLACE FUNCTION public.commission_item_scopes(p_tenant uuid, p_version uuid) RETURNS text[]
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN 'performer' = ANY (z.s) THEN z.s || 'assistant'::text ELSE z.s END FROM (SELECT CASE WHEN cardinality(cv.commission_scope) > 0 THEN cv.commission_scope
              WHEN ci.kind = 'service' THEN ARRAY['closing_bc','guiding_bc','new_patient','performer']
              ELSE ARRAY['closing_bc','guiding_bc','new_patient'] END AS s
    FROM public.catalog_versions cv JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
   WHERE cv.tenant_id = p_tenant AND cv.id = p_version) z
$$;--> statement-breakpoint
-- commission_rule_create: 0216_commission_kinds_that_pay.sql body; the fifth kind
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
     OR coalesce(p ->> 'contribution_type', '') NOT IN ('closing_bc','guiding_bc','new_patient','performer','assistant')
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
-- commission_execution_sync: 0255_commission_earned.sql body; the assistant beside the performer
CREATE OR REPLACE FUNCTION public.commission_execution_sync(p_tenant uuid, p_execution uuid, p_cause text, p_fact_kind text, p_fact uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.treatment_executions;
  l public.invoice_lines;
  m record;
  c record;
  v_staff uuid;
  v_assistant uuid;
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
  v_assistant := public.commission_assistant_of(p_tenant, e.id);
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
    IF v_new THEN
      PERFORM public.commission_contribution(p_tenant, e.branch_id, v_assistant, 'assistant', 'treatment_execution', e.id, l.id, v_issued);
    END IF;
  END IF;
  FOR c IN SELECT cc.id, cc.staff_id, cc.contribution_type, cc.rule_version_id, v.kind, v.fixed_amount FROM public.commission_contributions cc
             JOIN public.commission_rule_versions v ON v.tenant_id = cc.tenant_id AND v.id = cc.rule_version_id
            WHERE cc.tenant_id = p_tenant AND cc.source_kind = 'treatment_execution' AND cc.source_id = e.id ORDER BY (cc.staff_id = v_staff), cc.id LOOP
    PERFORM public.commission_settle(p_tenant, c.id,
      CASE WHEN NOT v_earns OR c.staff_id IS DISTINCT FROM CASE c.contribution_type WHEN 'assistant' THEN v_assistant ELSE v_staff END THEN 0
           WHEN c.contribution_type = 'assistant' THEN least(c.fixed_amount, v_value) -- on top of the performer's
           WHEN v_new THEN public.commission_performer_amount(p_tenant, c.rule_version_id, v_value, public.commission_line_sales(p_tenant, l.id), m.kept_net)
           WHEN c.kind = 'fixed' THEN c.fixed_amount ELSE 0 END,
      CASE WHEN c.kind = 'percent' THEN v_value ELSE 0 END, p_cause, p_fact_kind, p_fact, 'execution', e.id);
  END LOOP;
END
$$;--> statement-breakpoint
-- commission_session_sync: 0293_commission_review.sql body; the assistant beside the performer
CREATE OR REPLACE FUNCTION public.commission_session_sync(p_tenant uuid, p_session uuid, p_cause text, p_fact_kind text, p_fact uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  s public.package_sessions;
  e public.treatment_executions;
  pk public.packages;
  m record;
  c record;
  v_at timestamptz;
  v_new boolean;
  v_staff uuid;
  v_assistant uuid;
  v_value bigint;
  v_sales bigint;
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
  v_assistant := public.commission_assistant_of(p_tenant, e.id);
  v_value := s.vat_base + coalesce((SELECT sum(x.kept_net) FROM public.package_substitutions u JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.substitution_id = u.id
                                      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
                                      CROSS JOIN LATERAL public.commission_line_money(l.tenant_id, l.id) x WHERE u.tenant_id = p_tenant AND u.session_id = s.id), 0)::bigint;
  SELECT * INTO m FROM public.commission_line_money(p_tenant, pk.invoice_line_id);
  -- 0293: the session's share of the sales commission of its package, and what was paid on its difference line
  v_sales := CASE WHEN m.kept_net > 0 THEN round(s.vat_base::numeric * public.commission_line_sales(p_tenant, pk.invoice_line_id) / m.kept_net) ELSE 0 END
    + coalesce((SELECT sum(public.commission_line_sales(l.tenant_id, l.id)) FROM public.package_substitutions u JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.substitution_id = u.id
                 WHERE u.tenant_id = p_tenant AND u.session_id = s.id), 0);
  PERFORM public.commission_contribution(p_tenant, coalesce(s.redeemed_branch_id, e.branch_id), v_staff, 'performer', 'treatment_execution', e.id, pk.invoice_line_id, v_at);
  IF v_new THEN
    PERFORM public.commission_contribution(p_tenant, coalesce(s.redeemed_branch_id, e.branch_id), v_assistant, 'assistant', 'treatment_execution', e.id, pk.invoice_line_id, v_at);
  END IF;
  FOR c IN SELECT cc.id, cc.staff_id, cc.contribution_type, cc.rule_version_id, v.kind, v.fixed_amount FROM public.commission_contributions cc
             JOIN public.commission_rule_versions v ON v.tenant_id = cc.tenant_id AND v.id = cc.rule_version_id
            WHERE cc.tenant_id = p_tenant AND cc.source_kind = 'treatment_execution' AND cc.source_id = e.id ORDER BY (cc.staff_id = v_staff), cc.id LOOP
    PERFORM public.commission_settle(p_tenant, c.id,
      CASE WHEN c.staff_id IS DISTINCT FROM CASE c.contribution_type WHEN 'assistant' THEN v_assistant ELSE v_staff END THEN 0
           WHEN c.contribution_type = 'assistant' THEN least(c.fixed_amount, v_value) -- on top of the performer's
           WHEN v_new THEN public.commission_performer_amount(p_tenant, c.rule_version_id, v_value, v_sales, v_value)
           WHEN c.kind = 'fixed' THEN c.fixed_amount ELSE 0 END,
      CASE WHEN c.kind = 'percent' THEN v_value ELSE 0 END, p_cause, p_fact_kind, p_fact, 'session', s.id);
  END LOOP;
END
$function$;--> statement-breakpoint
-- staff_open_instalments: 0304_commission_review_2.sql body; what the assistant can still earn
CREATE OR REPLACE FUNCTION public.staff_open_instalments(p_tenant uuid, p_staff uuid)
 RETURNS TABLE(invoice_id uuid, number text, branch_id uuid, unpaid bigint, may_earn bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH l AS MATERIALIZED (
    SELECT x.id, x.invoice_id, x.catalog_version_id, x.quantity, x.vat_base, round(x.vat_base::numeric * (x.line_total - x.cancelled_amount) / x.line_total)::bigint AS kept, i.number, i.branch_id, i.issued_at, i.visit_id, coalesce(i.consultation, false) AS consultation, o.v AS unpaid
      FROM public.invoice_lines x JOIN public.invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id AND i.state = 'issued'
      LEFT JOIN (SELECT a.invoice_line_id, sum(a.amount) AS v FROM public.payment_allocations a WHERE a.tenant_id = p_tenant AND a.invoice_line_id IS NOT NULL AND NOT a.is_simulated GROUP BY 1) p ON p.invoice_line_id = x.id
     CROSS JOIN LATERAL (SELECT x.line_total - x.cancelled_amount - public.kasir_line_paid(x.tenant_id, x.id)
             - coalesce((SELECT sum(public.commission_collected_share(rl.tenant_id, rl.receivable_id, rl.invoice_line_id)) FROM public.receivable_lines rl WHERE rl.tenant_id = x.tenant_id AND rl.invoice_line_id = x.id), 0) AS v) o
     WHERE x.tenant_id = p_tenant AND x.line_total - x.cancelled_amount > coalesce(p.v, 0) AND o.v > 0
       AND NOT EXISTS (SELECT 1 FROM public.receivable_lines rl JOIN public.write_offs w ON w.tenant_id = rl.tenant_id AND w.receivable_id = rl.receivable_id WHERE rl.tenant_id = x.tenant_id AND rl.invoice_line_id = x.id)
       AND NOT EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = x.tenant_id AND (d.id = x.dispensing_id OR d.invoice_line_id = x.id) AND d.prescription_item_id IS NOT NULL)), -- P03: earns nothing
  -- what this person did on them: sold or guided, brought the patient in, treated, examined
  y AS (
    SELECT l.id AS line, z.t, 'invoice_line' AS sk, l.id AS sid, l.catalog_version_id AS cv, l.kept AS value -- 0304: kept
      FROM l LEFT JOIN public.commission_sale_attributions sa ON sa.tenant_id = p_tenant AND sa.invoice_id = l.invoice_id AND sa.state = 'active'
     CROSS JOIN LATERAL (VALUES ('closing_bc', sa.closing_bc_staff_id), ('guiding_bc', sa.guiding_bc_staff_id), ('new_patient', CASE WHEN l.visit_id IS NOT NULL THEN public.commission_new_patient_staff(p_tenant, l.invoice_id) END)) z(t, st)
     WHERE z.st = p_staff
    UNION ALL
    SELECT l.id, 'performer', 'treatment_execution', x.execution_id, coalesce(t.catalog_version_id, l.catalog_version_id), least(round(l.vat_base::numeric * least(x.qty, l.quantity) / l.quantity), round(l.kept::numeric * x.qty / (SELECT sum(q.qty) FROM public.commission_line_executions(p_tenant, l.id) q)))::bigint
      FROM l CROSS JOIN LATERAL public.commission_line_executions(p_tenant, l.id) x JOIN public.treatment_executions e ON e.tenant_id = p_tenant AND e.id = x.execution_id
      LEFT JOIN public.plan_items t ON t.tenant_id = p_tenant AND t.id = e.plan_item_id
     WHERE public.commission_performer_of(p_tenant, x.execution_id) = p_staff
    UNION ALL
    SELECT l.id, 'assistant', 'treatment_execution', x.execution_id, coalesce(t.catalog_version_id, l.catalog_version_id), least(round(l.vat_base::numeric * least(x.qty, l.quantity) / l.quantity), round(l.kept::numeric * x.qty / (SELECT sum(q.qty) FROM public.commission_line_executions(p_tenant, l.id) q)))::bigint
      FROM l CROSS JOIN LATERAL public.commission_line_executions(p_tenant, l.id) x JOIN public.treatment_executions e ON e.tenant_id = p_tenant AND e.id = x.execution_id
      LEFT JOIN public.plan_items t ON t.tenant_id = p_tenant AND t.id = e.plan_item_id
     WHERE public.commission_assistant_of(p_tenant, x.execution_id) = p_staff
    UNION ALL
    SELECT l.id, 'performer', 'examination', ex.id, l.catalog_version_id, l.kept
      FROM l CROSS JOIN LATERAL (SELECT q.id, q.author_id FROM public.examinations q WHERE q.tenant_id = p_tenant AND q.visit_id = l.visit_id AND q.state = 'signed' ORDER BY q.signed_at, q.id LIMIT 1) ex
     WHERE l.consultation AND ex.author_id = p_staff),
  w AS (
    SELECT y.line, sum(greatest(0, CASE WHEN y.t = 'performer' THEN public.commission_performer_amount(p_tenant, v.id, y.value, 0, 0)
                                        WHEN y.t = 'assistant' THEN least(v.fixed_amount, y.value)
                                        WHEN v.kind = 'percent' THEN (y.value * v.basis_points + 5000) / 10000 ELSE round(v.fixed_amount::numeric * l.quantity * l.kept / greatest(l.vat_base, 1)) END - coalesce(public.commission_net(p_tenant, c.id), 0))) AS v
      FROM y JOIN l ON l.id = y.line JOIN public.catalog_versions cv ON cv.tenant_id = p_tenant AND cv.id = y.cv
      LEFT JOIN public.commission_contributions c ON c.tenant_id = p_tenant AND c.staff_id = p_staff AND c.contribution_type = y.t AND c.source_kind = y.sk AND c.source_id = y.sid
      JOIN public.commission_rule_versions v ON v.tenant_id = p_tenant AND v.id = coalesce(c.rule_version_id, CASE WHEN y.t = ANY (public.commission_item_scopes(p_tenant, y.cv))
             THEN public.commission_rule_at(p_tenant, y.t, p_staff, public.commission_staff_role(p_tenant, p_staff, y.t), cv.item_id, cv.category, l.consultation, l.issued_at) END)
     WHERE c.id IS NULL OR NOT c.blocked
     GROUP BY y.line)
  SELECT l.invoice_id, l.number, l.branch_id, sum(l.unpaid)::bigint, sum(w.v)::bigint FROM l JOIN w ON w.line = l.id WHERE w.v > 0 GROUP BY l.invoice_id, l.number, l.branch_id
$function$;--> statement-breakpoint
-- commission_rule_simulate: 0304_commission_review_2.sql body; the assistant
CREATE OR REPLACE FUNCTION public.commission_rule_simulate(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
                                                              (3, 'new_patient', 'registrar_staff_id'), (4, 'performer', 'performer_staff_id'), (5, 'assistant', 'assistant_staff_id')) x(n, type, k)
            WHERE p ? x.k ORDER BY x.n LOOP
    IF a.role = 'manager' AND t.staff IS NOT NULL AND NOT public.staff_manager_visible(t.staff) THEN -- 0304
      RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
    END IF;
    CONTINUE WHEN NOT t.type = ANY (public.commission_item_scopes(a.tenant_id, v_version));
    v_rule := public.commission_rule_at(a.tenant_id, t.type, t.staff, public.commission_staff_role(a.tenant_id, t.staff, t.type), v_item, v_cat, v_cat IS NOT DISTINCT FROM 'consultation', v_at); -- 0304
    SELECT * INTO rv FROM public.commission_rule_versions x WHERE x.tenant_id = a.tenant_id AND x.id = v_rule;
    IF t.type = 'guiding_bc' AND public.commission_left_at(a.tenant_id, t.staff, v_at) THEN -- 0304: as commission_invoice_issued
      rv := NULL; v_rule := NULL;
    END IF;
    IF rv.id IS NULL OR public.commission_staff_role(a.tenant_id, t.staff, t.type) IS NULL THEN
      v_ask := 0; v_amount := 0;
    ELSIF t.type = 'performer' THEN
      v_ask := CASE rv.kind WHEN 'fixed' THEN rv.fixed_amount ELSE (round(v_base::numeric / v_qty)::bigint * rv.basis_points + 5000) / 10000 END;
      v_amount := public.commission_performer_amount(a.tenant_id, rv.id, round(v_base::numeric / v_qty)::bigint, v_sales, v_base);
      v_asked := v_asked + v_ask * v_qty;
    ELSIF t.type = 'assistant' THEN
      v_ask := rv.fixed_amount;
      v_amount := least(v_ask, round(v_base::numeric / v_qty)::bigint);
      v_asked := v_asked + v_ask * v_qty;
    ELSE
      v_ask := CASE rv.kind WHEN 'fixed' THEN rv.fixed_amount * v_qty ELSE (v_base * rv.basis_points + 5000) / 10000 END;
      v_amount := least(v_ask, v_base);
      v_sales := v_sales + v_amount;
      v_asked := v_asked + v_ask;
    END IF;
    v_out := v_out || jsonb_build_object('type', t.type, 'staff_id', t.staff, 'rule_version_id', v_rule,
      'kind', rv.kind, 'basis_points', rv.basis_points, 'fixed_amount', rv.fixed_amount, 'pays', rv.id IS NOT NULL AND public.commission_staff_role(a.tenant_id, t.staff, t.type) IS NOT NULL AND public.commission_kind_pays(t.type, rv.kind), 'amount', v_amount);
  END LOOP;
  RETURN jsonb_build_object('basis', v_base, 'quantity', v_qty, 'contributions', v_out, 'over', v_asked > v_base);
END
$function$;--> statement-breakpoint
-- dashboard_kpi: 0313_supplier_debt_after_refund.sql body; the assistant's commission is a cost of the treatment as the performer's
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
    -- 0313: the unpaid part of an item taken off a bill, by the day it was taken off, as in report_sale_facts (its paid part is the refund below)
    SELECT l.branch_id, public.tax_local_date(t, k.taken_at, l.branch_id), 'cancelled_remainder',
           -((k.cancelled_amount * (l.line_total - l.vat_amount)) / l.line_total), true, 'invoice_line_take_off', k.id, NULL, NULL
      FROM public.invoice_line_take_offs k JOIN public.invoice_lines l ON l.tenant_id = k.tenant_id AND l.id = k.invoice_line_id
      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
     WHERE k.tenant_id = t AND k.cancelled_amount > 0 AND l.line_total > 0 AND k.taken_at >= v_lo AND k.taken_at < v_hi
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
     WHERE e.tenant_id = t AND e.accrued_at >= v_lo AND e.accrued_at < v_hi AND c.contribution_type IN ('performer','assistant')
    UNION ALL
    SELECT x.branch_id, public.tax_local_date(t, x.adjusted_at, x.branch_id), 'performer_commission', -x.amount, true, 'commission_adjustment', x.id, NULL, NULL
      FROM public.commission_adjustments x JOIN public.commission_entitlements e ON e.tenant_id = x.tenant_id AND e.id = x.entitlement_id
      JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
     WHERE x.tenant_id = t AND x.adjusted_at >= v_lo AND x.adjusted_at < v_hi AND c.contribution_type IN ('performer','assistant');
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
        SELECT 'late_cancel' WHERE ap.state = 'cancelled' AND ap.cancel_cause IS NULL
            AND NOT EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.decision_code = 'visited_not_served') UNION ALL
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
-- report_treatments: 0300_schedule_review_repairs.sql body; the assistant's commission is a cost of the treatment as the performer's
CREATE OR REPLACE FUNCTION public.report_treatments(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','finance','auditor'], p_branch);
  t uuid := a.tenant_id;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  v_lo := (p_from - 1)::timestamp AT TIME ZONE 'UTC';
  v_hi := (p_to + 2)::timestamp AT TIME ZONE 'UTC';
  RETURN (
    WITH bt AS (SELECT b.id, b.timezone AS tz FROM public.branches b WHERE b.tenant_id = t AND (a.branch_id IS NULL OR b.id = a.branch_id)),
    f AS (
      SELECT public.package_plan_service(t, e.plan_item_id) AS item_id, 1 AS done, 0::bigint AS value, 0::bigint AS material, 0::bigint AS commission, 0 AS uncosted, 0 AS estimated
        FROM public.treatment_executions e JOIN bt ON bt.id = e.branch_id
       WHERE e.tenant_id = t AND e.state = 'finished' AND e.counted AND e.finished_at >= v_lo AND e.finished_at < v_hi AND (e.finished_at AT TIME ZONE bt.tz)::date BETWEEN p_from AND p_to
      UNION ALL
      SELECT CASE WHEN k.source_kind = 'treatment_execution' THEN (SELECT public.package_plan_service(t, e.plan_item_id) FROM public.treatment_executions e WHERE e.tenant_id = t AND e.id = k.source_id)
                  ELSE (SELECT s.service_item_id FROM public.package_sessions s WHERE s.tenant_id = t AND s.id = k.source_id) END, 0, k.amount, 0, 0, 0, 0
        FROM public.kpi_k2_facts(t, p_from, p_to) k JOIN bt ON bt.id = k.branch_id WHERE k.dim IN ('treatment','session')
      UNION ALL
      SELECT public.package_plan_service(t, r.plan_item_id), 0, 0, v.value, 0, (v.uncosted_qty <> 0)::integer, 0
        FROM public.stock_movements m JOIN bt ON bt.id = m.branch_id
        JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
        JOIN public.material_consumptions c ON c.tenant_id = m.tenant_id AND c.id = m.source_id
        JOIN public.material_requests r ON r.tenant_id = c.tenant_id AND r.id = c.request_id
       WHERE m.tenant_id = t AND m.kind = 'consume' AND m.source_kind = 'material_consumption' AND m.created_at >= v_lo AND m.created_at < v_hi
         AND (m.created_at AT TIME ZONE bt.tz)::date BETWEEN p_from AND p_to
      UNION ALL
      SELECT public.package_plan_service(t, r.plan_item_id), 0, 0, 0, 0, 0, 1
        FROM public.material_consumption_lines x JOIN public.material_consumptions c ON c.tenant_id = x.tenant_id AND c.id = x.consumption_id JOIN bt ON bt.id = c.branch_id
        JOIN public.material_requests r ON r.tenant_id = c.tenant_id AND r.id = c.request_id
       WHERE x.tenant_id = t AND x.estimated AND c.consumed_at >= v_lo AND c.consumed_at < v_hi AND (c.consumed_at AT TIME ZONE bt.tz)::date BETWEEN p_from AND p_to
      UNION ALL
      SELECT CASE WHEN c.source_kind = 'treatment_execution' THEN (SELECT public.package_plan_service(t, e.plan_item_id) FROM public.treatment_executions e WHERE e.tenant_id = t AND e.id = c.source_id) END,
             0, 0, 0, -y.amount, 0, 0
        FROM (SELECT e.contribution_id, e.branch_id, e.accrued_at AS at, e.amount FROM public.commission_entitlements e WHERE e.tenant_id = t AND e.accrued_at >= v_lo AND e.accrued_at < v_hi
              UNION ALL
              SELECT e.contribution_id, x.branch_id, x.adjusted_at, x.amount FROM public.commission_adjustments x JOIN public.commission_entitlements e ON e.tenant_id = x.tenant_id AND e.id = x.entitlement_id
               WHERE x.tenant_id = t AND x.adjusted_at >= v_lo AND x.adjusted_at < v_hi) y
        JOIN bt ON bt.id = y.branch_id JOIN public.commission_contributions c ON c.tenant_id = t AND c.id = y.contribution_id AND c.contribution_type IN ('performer','assistant')
       WHERE (y.at AT TIME ZONE bt.tz)::date BETWEEN p_from AND p_to),
    g AS (SELECT f.item_id, sum(f.done)::integer AS done, sum(f.value)::bigint AS value, sum(f.material)::bigint AS material, sum(f.commission)::bigint AS commission,
                 sum(f.uncosted)::integer AS uncosted, sum(f.estimated)::integer AS estimated FROM f GROUP BY f.item_id)
    SELECT jsonb_build_object('from', p_from, 'to', p_to, 'branch_id', a.branch_id, 'rows', coalesce(jsonb_agg(jsonb_build_object('item_id', g.item_id,
             'name', (SELECT v.name FROM public.catalog_versions v WHERE v.tenant_id = t AND v.item_id = g.item_id AND v.state IN ('active','superseded') ORDER BY v.version DESC LIMIT 1),
             'done', g.done, 'value', g.value, 'material', g.material, 'commission', g.commission, 'uncosted', g.uncosted, 'estimated', g.estimated)
             ORDER BY g.item_id IS NULL, g.value DESC, g.done DESC, g.item_id), '[]'::jsonb))
      FROM g WHERE g.done <> 0 OR g.value <> 0 OR g.material <> 0 OR g.commission <> 0 OR g.uncosted <> 0 OR g.estimated <> 0);
END
$$;--> statement-breakpoint
-- As treatment_performer_correct (0255): signed by the performer the record names, or the supervising doctor. p_staff empty: nobody assisted.
CREATE FUNCTION public.treatment_assistant_correct(p_key text, p_execution uuid, p_staff uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  v_performer uuid := public.treatment_performer_of(e.tenant_id, e.id);
  v_now uuid := public.treatment_assistant_of(e.tenant_id, e.id);
  v_reason text := public.safety_text(jsonb_build_object('reason', p_reason), 'reason', 3, 500, true);
  v_id uuid;
BEGIN
  SELECT x.id INTO v_id FROM public.treatment_assistant_corrections x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF e.state <> 'finished' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_finished' USING ERRCODE = '55000';
  END IF;
  IF a.staff_id IS DISTINCT FROM v_performer AND a.staff_id IS DISTINCT FROM e.supervisor_staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: performer_only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                   JOIN public.auth_user u ON u.id = m.account_id AND u.two_factor_enabled WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: second_factor_required' USING ERRCODE = '42501';
  END IF;
  IF p_staff IS NOT DISTINCT FROM v_now THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: same_assistant' USING ERRCODE = '22023';
  END IF;
  IF p_staff IS NOT NULL AND (p_staff = v_performer
     OR NOT EXISTS (SELECT 1 FROM unnest(ARRAY['doctor','nurse','therapist']) r(role) WHERE public.consent_staff_role(e.tenant_id, p_staff, e.branch_id, r.role))) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: assistant' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.treatment_assistant_corrections (tenant_id, branch_id, visit_id, execution_id, seq, from_staff_id, to_staff_id, reason, signed_by, signed_as, content_hash, command_key)
  VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, 1 + (SELECT count(*) FROM public.treatment_assistant_corrections c WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id),
          v_now, p_staff, v_reason, a.staff_id, a.role,
          public.record_hash(jsonb_build_object('execution_id', e.id, 'assistant_from', v_now, 'assistant_to', p_staff, 'reason', v_reason, 'signed_by', a.staff_id, 'signed_as', a.role)), p_key)
  RETURNING id INTO v_id;
  PERFORM public.audit_append('sign', 'treatment_execution', e.id, 'success', 'treatment_assistant_corrected');
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || e.tenant_id::text, 0)); -- as the performer correction, when the commission moves
  IF EXISTS (SELECT 1 FROM public.commission_contributions c WHERE c.tenant_id = e.tenant_id AND c.source_kind = 'treatment_execution' AND c.source_id = e.id AND c.contribution_type = 'assistant')
     OR EXISTS (SELECT 1 FROM public.commission_rules r WHERE r.tenant_id = e.tenant_id AND r.contribution_type = 'assistant') THEN
    PERFORM public.commission_execution_sync(e.tenant_id, e.id, 'performer_correction', 'performer_correction', v_id);
    PERFORM public.commission_session_sync(e.tenant_id, s.id, 'performer_correction', 'performer_correction', v_id)
       FROM public.package_sessions s WHERE s.tenant_id = e.tenant_id AND s.reserved_execution_id = e.id AND s.state = 'redeemed';
  END IF;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_assistant_correct(text, uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_assistant_correct(text, uuid, uuid, text) TO clinic_app;--> statement-breakpoint
-- treatment_performer_choices: 0255_commission_earned.sql body; and who assisted, for the correction of the assistant
CREATE OR REPLACE FUNCTION public.treatment_performer_choices(p_visit uuid) RETURNS jsonb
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
  RETURN jsonb_build_object('treatments', v_mine,
    'assistants', coalesce((SELECT jsonb_object_agg(k.id, public.treatment_assistant_of(a.tenant_id, k.id::uuid)) FROM jsonb_object_keys(v_mine) k(id)), '{}'::jsonb), 'people', CASE WHEN v_mine = '{}'::jsonb THEN '[]'::jsonb ELSE coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id) FROM public.staff s
     WHERE s.tenant_id = v.tenant_id AND EXISTS (SELECT 1 FROM unnest(ARRAY['doctor','nurse','therapist']) r(role) WHERE public.consent_staff_role(v.tenant_id, s.id, v.branch_id, r.role))), '[]'::jsonb) END);
END
$$;--> statement-breakpoint
-- treatment_record_json: 0281_control_record_repairs.sql body; the assistant as corrected
CREATE OR REPLACE FUNCTION public.treatment_record_json(e public.treatment_executions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('execution_id', e.id, 'visit_id', e.visit_id, 'plan_item_id', e.plan_item_id, 'name', cv.name, 'started_at', e.started_at, 'finished_at', e.finished_at,
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = e.tenant_id AND b.id = e.branch_id), 'outcome', e.outcome, 'stop_reason', e.stop_reason,
    'room', (SELECT r.name FROM public.rooms r WHERE r.tenant_id = e.tenant_id AND r.id = e.room_id),
    'performer', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = public.treatment_performer_of(e.tenant_id, e.id)),
    'assistant', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = public.treatment_assistant_of(e.tenant_id, e.id)),
    'supervisor', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.supervisor_staff_id),
    'materials', coalesce((SELECT jsonb_agg(jsonb_build_object('name', lb.name, 'unit', si.unit, 'amount', g.consumed, 'batch_no', b.batch_no, 'expiry', g.expiry) ORDER BY lb.name, g.expiry, b.batch_no, g.batch_id)
        FROM public.treatment_requests(e) q CROSS JOIN LATERAL public.material_batch_ledger(q.tenant_id, q.id) g
        JOIN public.stock_batches b ON b.tenant_id = q.tenant_id AND b.id = g.batch_id JOIN public.stock_items si ON si.tenant_id = b.tenant_id AND si.id = b.item_id
        CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb WHERE g.consumed > 0), '[]'::jsonb)
      -- 0281: bulk material is written down as an estimate and has no batch
      || coalesce((SELECT jsonb_agg(jsonb_build_object('name', lb.name, 'unit', si.unit, 'amount', ml.quantity, 'batch_no', NULL, 'expiry', NULL, 'estimated', true) ORDER BY lb.name, ml.id)
        FROM public.treatment_requests(e) q JOIN public.material_consumption_lines ml ON ml.tenant_id = q.tenant_id AND ml.request_id = q.id AND ml.estimated AND ml.quantity > 0
        JOIN public.stock_items si ON si.tenant_id = ml.tenant_id AND si.id = ml.item_id
        CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb), '[]'::jsonb),
    'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('device', d.label, 'area', l.area, 'settings', l.settings) ORDER BY l.recorded_at, l.id)
        FROM public.treatment_device_lines l JOIN public.branch_devices d ON d.tenant_id = l.tenant_id AND d.id = l.device_id
       WHERE l.tenant_id = e.tenant_id AND l.execution_id = e.id AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)), '[]'::jsonb))
    || coalesce((SELECT jsonb_build_object('performer_change', jsonb_build_object('from', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.from_staff_id), 'reason', c.reason,
                          'signed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.signed_by), 'signed_as', c.signed_as, 'signed_at', c.signed_at))
                   FROM public.treatment_performer_corrections c WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id ORDER BY c.seq DESC LIMIT 1), '{}'::jsonb) -- 0255
    || coalesce((SELECT jsonb_build_object('assistant_change', jsonb_build_object('from', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.from_staff_id), 'reason', c.reason,
                          'signed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.signed_by), 'signed_as', c.signed_as, 'signed_at', c.signed_at))
                   FROM public.treatment_assistant_corrections c WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id ORDER BY c.seq DESC LIMIT 1), '{}'::jsonb)
    FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
   WHERE t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
$$;
