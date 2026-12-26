-- P12, the official start of the books, and the tax figures beside them (rulebook 77, 95, 97). Expand only.
-- 1. ledger_activate: the owner, from the first day of a month, once; only after the accountant signed the posting map AND the opening entry
--    (gates journal_export and ledger_opening), with no posting waiting and the opening equal to the detailed lists. Nothing here activates by itself.
-- 2. From then on the reports read only the opening entry and the journals of the official months; earlier months are closed and stay a preview.
-- 3. A month cannot be locked while a posting of it still waits.
-- 4. Turnover of the book year with one figure finance adds for the months before this software; the 12-month warning stays as it was.
-- 5. Coretax: the export also waits for the adviser's answer on the retail treatment and the month; the VAT of the bills and of the VAT records of a
--    month stand side by side; a bill with its own tax invoice is left out.
ALTER TABLE "ledger_activations" ADD COLUMN "starts_on" date, ADD COLUMN "activated_by" uuid, ADD COLUMN "opening_draft_id" uuid, ADD COLUMN "command_key" text;--> statement-breakpoint

CREATE TABLE "ledger_opening_drafts" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY,
	"tenant_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"lines" jsonb NOT NULL,
	"digest" text NOT NULL,
	"source_note" text NOT NULL,
	"command_key" text NOT NULL,
	"prepared_by" uuid NOT NULL,
	"prepared_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "ledger_opening_drafts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "ledger_opening_drafts_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "ledger_opening_drafts_check" CHECK (extract(day from "ledger_opening_drafts"."starts_on") = 1 and jsonb_typeof("ledger_opening_drafts"."lines") = 'array'
      and "ledger_opening_drafts"."digest" ~ '^[0-9a-f]{64}$' and length(btrim("ledger_opening_drafts"."source_note")) between 10 and 500
      and "ledger_opening_drafts"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);--> statement-breakpoint
CREATE TABLE "tax_turnover_openings" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY,
	"tenant_id" uuid NOT NULL,
	"book_year" integer NOT NULL,
	"amount" bigint NOT NULL,
	"source_note" text NOT NULL,
	"command_key" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "tax_turnover_openings_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "tax_turnover_openings_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "tax_turnover_openings_check" CHECK ("tax_turnover_openings"."book_year" between 2020 and 2100 and "tax_turnover_openings"."amount" between 0 and 1000000000000
      and length(btrim("tax_turnover_openings"."source_note")) between 5 and 500 and "tax_turnover_openings"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);--> statement-breakpoint
CREATE TABLE "invoice_tax_documents" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"number" text NOT NULL,
	"issued_on" date NOT NULL,
	"command_key" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"removed_by" uuid,
	"removed_at" timestamp with time zone,
	"removed_reason" text,
	CONSTRAINT "invoice_tax_documents_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "invoice_tax_documents_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "invoice_tax_documents_check" CHECK ("invoice_tax_documents"."number" ~ '^[0-9]{16,17}$' and "invoice_tax_documents"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and ("invoice_tax_documents"."removed_at" is null) = ("invoice_tax_documents"."removed_by" is null) and ("invoice_tax_documents"."removed_at" is null) = ("invoice_tax_documents"."removed_reason" is null)
      and ("invoice_tax_documents"."removed_reason" is null or length(btrim("invoice_tax_documents"."removed_reason")) between 5 and 500))
);--> statement-breakpoint
ALTER TABLE "ledger_opening_drafts" ADD CONSTRAINT "ledger_opening_drafts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_turnover_openings" ADD CONSTRAINT "tax_turnover_openings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_tax_documents" ADD CONSTRAINT "invoice_tax_documents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_opening_drafts" ADD CONSTRAINT "ledger_opening_drafts_prepared_by_fk" FOREIGN KEY ("tenant_id","prepared_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_turnover_openings" ADD CONSTRAINT "tax_turnover_openings_recorded_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_tax_documents" ADD CONSTRAINT "invoice_tax_documents_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "public"."invoices"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_tax_documents" ADD CONSTRAINT "invoice_tax_documents_recorded_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_tax_documents" ADD CONSTRAINT "invoice_tax_documents_removed_by_fk" FOREIGN KEY ("tenant_id","removed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_activations" ADD CONSTRAINT "ledger_activations_activated_by_fk" FOREIGN KEY ("tenant_id","activated_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_activations" ADD CONSTRAINT "ledger_activations_opening_draft_fk" FOREIGN KEY ("tenant_id","opening_draft_id") REFERENCES "public"."ledger_opening_drafts"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_activations" ADD CONSTRAINT "ledger_activations_start_check" CHECK (("ledger_activations"."starts_on" is null or extract(day from "ledger_activations"."starts_on") = 1)
      and ("ledger_activations"."starts_on" is null) = ("ledger_activations"."activated_by" is null) and ("ledger_activations"."starts_on" is null) = ("ledger_activations"."opening_draft_id" is null)
      and ("ledger_activations"."starts_on" is null) = ("ledger_activations"."command_key" is null));--> statement-breakpoint
CREATE INDEX "ledger_opening_drafts_latest_idx" ON "ledger_opening_drafts" USING btree ("tenant_id","seq" DESC);--> statement-breakpoint
CREATE INDEX "tax_turnover_openings_latest_idx" ON "tax_turnover_openings" USING btree ("tenant_id","book_year","seq" DESC);--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_tax_documents_live_key" ON "invoice_tax_documents" USING btree ("tenant_id","invoice_id") WHERE "invoice_tax_documents"."removed_at" is null;--> statement-breakpoint

ALTER TABLE public.ledger_opening_drafts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY ledger_opening_drafts_read ON public.ledger_opening_drafts FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.ledger_readable(tenant_id));--> statement-breakpoint
GRANT SELECT ON public.ledger_opening_drafts TO clinic_app;--> statement-breakpoint
CREATE POLICY ledger_opening_drafts_operator_read ON public.ledger_opening_drafts FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.ledger_opening_drafts', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.ledger_opening_drafts TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER ledger_opening_drafts_no_truncate BEFORE TRUNCATE ON public.ledger_opening_drafts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.ledger_opening_drafts ENABLE ALWAYS TRIGGER ledger_opening_drafts_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.ledger_opening_drafts', 'tenant-ledger', 'accounting', '{owner,finance,auditor}', 'ledger_opening_save (src/modules/accounting/start)', 'none (the opening entry of the tenant)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.ledger_opening_drafts', 'money_total');--> statement-breakpoint
CREATE TRIGGER ledger_opening_drafts_append_only BEFORE UPDATE OR DELETE ON public.ledger_opening_drafts FOR EACH ROW EXECUTE FUNCTION public.subledger_append_only();--> statement-breakpoint
ALTER TABLE public.ledger_opening_drafts ENABLE ALWAYS TRIGGER ledger_opening_drafts_append_only;--> statement-breakpoint
ALTER TABLE public.tax_turnover_openings ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tax_turnover_openings_read ON public.tax_turnover_openings FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.ledger_readable(tenant_id));--> statement-breakpoint
GRANT SELECT ON public.tax_turnover_openings TO clinic_app;--> statement-breakpoint
CREATE POLICY tax_turnover_openings_operator_read ON public.tax_turnover_openings FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.tax_turnover_openings', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.tax_turnover_openings TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER tax_turnover_openings_no_truncate BEFORE TRUNCATE ON public.tax_turnover_openings FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.tax_turnover_openings ENABLE ALWAYS TRIGGER tax_turnover_openings_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.tax_turnover_openings', 'tenant-ledger', 'tax', '{owner,finance,auditor}', 'tax_turnover_opening_record (src/modules/tax)', 'none (tenant book year)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.tax_turnover_openings', 'money_total');--> statement-breakpoint
CREATE TRIGGER tax_turnover_openings_append_only BEFORE UPDATE OR DELETE ON public.tax_turnover_openings FOR EACH ROW EXECUTE FUNCTION public.subledger_append_only();--> statement-breakpoint
ALTER TABLE public.tax_turnover_openings ENABLE ALWAYS TRIGGER tax_turnover_openings_append_only;--> statement-breakpoint
ALTER TABLE public.invoice_tax_documents ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY invoice_tax_documents_read ON public.invoice_tax_documents FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.ledger_readable(tenant_id));--> statement-breakpoint
GRANT SELECT ON public.invoice_tax_documents TO clinic_app;--> statement-breakpoint
CREATE POLICY invoice_tax_documents_operator_read ON public.invoice_tax_documents FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.invoice_tax_documents', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.invoice_tax_documents TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER invoice_tax_documents_no_truncate BEFORE TRUNCATE ON public.invoice_tax_documents FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.invoice_tax_documents ENABLE ALWAYS TRIGGER invoice_tax_documents_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.invoice_tax_documents', 'tenant-ledger', 'accounting', '{owner,finance,auditor}', 'invoice_tax_document_record / _remove (src/modules/accounting/coretax)', 'none (tenant tax month)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.invoice_tax_documents', 'money_total');--> statement-breakpoint
CREATE FUNCTION public.invoice_tax_documents_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.removed_at IS NOT NULL OR NEW.removed_at IS NULL
     OR (to_jsonb(NEW) - 'removed_at' - 'removed_by' - 'removed_reason') IS DISTINCT FROM (to_jsonb(OLD) - 'removed_at' - 'removed_by' - 'removed_reason') THEN
    RAISE EXCEPTION 'a recorded tax invoice is only taken back once, with a reason' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.invoice_tax_documents_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER invoice_tax_documents_guard BEFORE UPDATE OR DELETE ON public.invoice_tax_documents FOR EACH ROW EXECUTE FUNCTION public.invoice_tax_documents_guard();--> statement-breakpoint
ALTER TABLE public.invoice_tax_documents ENABLE ALWAYS TRIGGER invoice_tax_documents_guard;--> statement-breakpoint

INSERT INTO public.compliance_obligations (key, scope, label, area, config_kind, valid_months) VALUES
  ('ledger_opening_signoff', 'tenant', 'Persetujuan akuntan: jurnal saldo awal pembukuan', 'tax', 'ledger_opening', NULL),
  ('coretax_retail_advice', 'tenant', 'Jawaban konsultan pajak: penjualan digunggung dan masa pajaknya', 'tax', NULL, 12);--> statement-breakpoint
INSERT INTO public.feature_gates (key, obligation_key) VALUES ('ledger_opening', 'ledger_opening_signoff'), ('coretax_export', 'coretax_retail_advice');--> statement-breakpoint
-- compliance_config_version (from 0030_compliance_rules.sql): the accountant signs one opening entry, by its digest
CREATE OR REPLACE FUNCTION public.compliance_config_version(p_tenant uuid, p_config_kind text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_config_kind = 'residency_locations' THEN
    RETURN (SELECT encode(sha256(convert_to(storage_locations::text, 'UTF8')), 'hex') FROM public.vendor_profile WHERE id = 1);
  END IF;
  IF p_config_kind IN ('posting_map','ledger_opening') THEN
    RETURN (SELECT version FROM public.compliance_config_versions WHERE tenant_id IS NOT DISTINCT FROM p_tenant AND kind = p_config_kind);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint

-- ── The start of the books ─────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.ledger_starts_on(p_tenant uuid) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.starts_on FROM public.ledger_activations x WHERE x.tenant_id = p_tenant
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_starts_on(uuid) FROM PUBLIC;--> statement-breakpoint
-- An entry of the official books: booked from the start on, and not a preview of an earlier fact (that fact is inside the opening entry).
CREATE FUNCTION public.ledger_official(e public.journal_entries, p_start date, p_activated timestamptz) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.ledger_booked_date(e.business_date, e.period, e.original_period) >= p_start
     AND NOT (e.original_period < to_char(p_start, 'YYYY-MM') AND e.posted_at <= p_activated)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_official(public.journal_entries, date, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- Postings that still wait, of events up to the end of p_through (NULL = all).
CREATE FUNCTION public.ledger_waiting(p_tenant uuid, p_through date) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT count(*)::integer FROM public.event_receipts r JOIN public.domain_events e ON e.tenant_id = r.tenant_id AND e.id = r.event_id
   WHERE r.tenant_id = p_tenant AND r.consumer = 'ledger.posting' AND r.done_at IS NULL
     AND (p_through IS NULL OR public.tax_local_date(p_tenant, e.occurred_at, e.branch_id) <= p_through)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_waiting(uuid, date) FROM PUBLIC;--> statement-breakpoint
-- The accounts whose opening comes from the detailed lists; finance never types them.
CREATE FUNCTION public.ledger_opening_controlled(p_account text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_account IN ('liability_patient_balance','liability_packages','liability_booking_dp','liability_paid_not_delivered','patient_receivable','commission_payable','staff_receivable',
                       'vat_payable','vat_input','gateway_clearing','inter_branch_clearing','inventory','grni','accounts_payable','supplier_receivable')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_opening_controlled(text) FROM PUBLIC;--> statement-breakpoint
-- Those openings on the evening before p_start, debit positive: patient debts, receivables, commission, VAT and clearing from the sub-ledgers; stock and
-- suppliers from their journals, which ledger_opening_differences holds against the lists.
CREATE FUNCTION public.ledger_opening_facts(p_tenant uuid, p_start date) RETURNS TABLE (account text, branch_id uuid, amount bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH s AS (
    SELECT CASE m.ledger WHEN 'patient_balance' THEN 'liability_patient_balance' WHEN 'package_liability' THEN 'liability_packages' WHEN 'booking_dp' THEN 'liability_booking_dp'
                         WHEN 'paid_not_delivered' THEN 'liability_paid_not_delivered' WHEN 'receivables' THEN 'patient_receivable' WHEN 'gateway_clearing' THEN 'gateway_clearing'
                         WHEN 'inter_branch' THEN 'inter_branch_clearing' WHEN 'vat' THEN CASE WHEN m.term = 'input_credited' THEN 'vat_input' ELSE 'vat_payable' END
                         WHEN 'commission_payable' THEN CASE WHEN x.after_payout THEN 'staff_receivable' ELSE 'commission_payable' END END AS account,
           m.branch_id, CASE WHEN m.ledger IN ('receivables','gateway_clearing') THEN m.amount WHEN m.ledger = 'inter_branch' THEN -m.amount ELSE -m.amount END AS amount
      FROM public.subledger_movements(p_tenant, ARRAY['patient_balance','package_liability','booking_dp','paid_not_delivered','receivables','gateway_clearing','inter_branch','vat','commission_payable']) m
      LEFT JOIN public.commission_adjustments x ON m.ledger = 'commission_payable' AND m.term = 'adjusted' AND x.tenant_id = p_tenant AND x.id = m.source_id
     WHERE m.day < p_start
    UNION ALL
    SELECT c.key, l.branch_id, l.debit - l.credit
      FROM public.journal_lines l JOIN public.journal_entries e ON e.tenant_id = l.tenant_id AND e.id = l.entry_id
      JOIN public.ledger_accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id
     WHERE l.tenant_id = p_tenant AND e.business_date < p_start AND c.key IN ('inventory','grni','accounts_payable','supplier_receivable'))
  SELECT s.account, s.branch_id, sum(s.amount)::bigint FROM s GROUP BY 1, 2 HAVING sum(s.amount) <> 0
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_opening_facts(uuid, date) FROM PUBLIC;--> statement-breakpoint
-- Stock and suppliers now: the journals against the lists. Goods on the way, transfer differences not decided and products handed over without a bill
-- are no longer on the shelf and not yet out of the books.
CREATE FUNCTION public.ledger_opening_differences(p_tenant uuid) RETURNS TABLE (account text, journal bigint, detail bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH j AS (
    SELECT c.key, coalesce(sum(l.debit - l.credit), 0)::bigint AS v FROM public.ledger_accounts c
      LEFT JOIN public.journal_lines l ON l.tenant_id = c.tenant_id AND l.account_id = c.id
     WHERE c.tenant_id = p_tenant AND c.key IN ('inventory','grni','accounts_payable','supplier_receivable') GROUP BY c.key),
  d (key, v) AS (
    SELECT 'inventory', coalesce((SELECT sum(mv.value) FROM public.stock_movement_values mv WHERE mv.tenant_id = p_tenant), 0)
      - coalesce((SELECT sum(mv.value) FROM public.depot_transfers t JOIN public.stock_movements x ON x.tenant_id = t.tenant_id AND x.source_kind = 'depot_transfer' AND x.source_id = t.id AND x.kind = 'transfer_out'
                    JOIN public.stock_movement_values mv ON mv.tenant_id = x.tenant_id AND mv.movement_id = x.id WHERE t.tenant_id = p_tenant AND t.state = 'sent'), 0)
      + coalesce((SELECT sum(f.value) FROM public.depot_transfer_differences f WHERE f.tenant_id = p_tenant
                    AND NOT EXISTS (SELECT 1 FROM public.depot_transfer_decisions q WHERE q.tenant_id = f.tenant_id AND q.transfer_id = f.transfer_id AND q.state = 'posted')), 0)
      + coalesce((SELECT sum(public.handover_cost(p_tenant, h.id)) FROM public.dispensings h WHERE h.tenant_id = p_tenant AND h.state = 'handed' AND h.selection_item_id IS NOT NULL
                    AND public.handover_open(p_tenant, h.id)
                    AND NOT EXISTS (SELECT 1 FROM public.handover_settlements s WHERE s.tenant_id = h.tenant_id AND s.dispensing_id = h.id AND s.state = 'posted')), 0)
    UNION ALL
    SELECT 'grni', -coalesce((SELECT sum(public.payables_grni(r)) FROM public.supplier_receipts r WHERE r.tenant_id = p_tenant AND NOT public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id)
                    AND NOT EXISTS (SELECT 1 FROM public.supplier_invoice_lines l WHERE l.tenant_id = r.tenant_id AND l.receipt_id = r.id AND NOT l.reversed)), 0)
    UNION ALL
    SELECT 'accounts_payable', -coalesce((SELECT sum(i.total - i.paid_amount - i.credited_amount) FROM public.supplier_invoices i WHERE i.tenant_id = p_tenant AND i.state = 'open'), 0)
    UNION ALL
    SELECT 'supplier_receivable', coalesce((SELECT sum(x.amount) FROM public.supplier_credit_expectations x WHERE x.tenant_id = p_tenant AND x.state = 'expected'), 0)
      + coalesce((SELECT sum(c.available_amount) FROM public.supplier_credit_notes c WHERE c.tenant_id = p_tenant AND c.state = 'live'), 0))
  SELECT j.key, j.v, d.v::bigint FROM j JOIN d ON d.key = j.key WHERE j.v <> d.v
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_opening_differences(uuid) FROM PUBLIC;--> statement-breakpoint
-- The opening entry: the lists, what finance typed for the other accounts, and the clinic's own capital as the balancing line of each branch.
CREATE FUNCTION public.ledger_opening_lines(p_tenant uuid, p_start date, p_own jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH own AS (SELECT l ->> 'account' AS account, NULLIF(l ->> 'branch_id', '')::uuid AS branch_id, sum((l ->> 'amount')::bigint) AS amount
                 FROM jsonb_array_elements(p_own) l GROUP BY 1, 2),
  x AS (SELECT f.account, f.branch_id, f.amount, false AS own FROM public.ledger_opening_facts(p_tenant, p_start) f UNION ALL SELECT own.account, own.branch_id, own.amount, true FROM own),
  z AS (SELECT * FROM x UNION ALL SELECT 'opening_balance_equity', x.branch_id, -sum(x.amount), false FROM x GROUP BY x.branch_id)
  SELECT coalesce(jsonb_agg(jsonb_build_object('account', z.account, 'branch_id', z.branch_id, 'amount', z.amount::bigint, 'own', z.own) ORDER BY z.account, z.branch_id NULLS FIRST), '[]'::jsonb)
    FROM z WHERE z.amount <> 0
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_opening_lines(uuid, date, jsonb) FROM PUBLIC;--> statement-breakpoint
-- Everything that still stands between a start date and the official books, as facts for the page and refusals for the command.
CREATE FUNCTION public.ledger_start_block(p_tenant uuid, p_start date, p_draft public.ledger_opening_drafts) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_today date := public.tax_local_date(p_tenant, clock_timestamp(), NULL);
BEGIN
  IF p_start IS NULL OR extract(day FROM p_start) <> 1 OR p_start > v_today OR p_start < (date_trunc('month', v_today) - interval '11 months')::date THEN RETURN 'start_date'; END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_periods x WHERE x.tenant_id = p_tenant AND x.period >= to_char(p_start, 'YYYY-MM')) THEN RETURN 'period_locked'; END IF;
  IF EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.tenant_id = p_tenant AND e.kind = 'auto' AND e.map_version <> public.ledger_map_version()
               AND public.ledger_booked_date(e.business_date, e.period, e.original_period) >= p_start) THEN RETURN 'old_map'; END IF;
  IF public.ledger_waiting(p_tenant, NULL) > 0 THEN RETURN 'postings_waiting'; END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_opening_differences(p_tenant)) THEN RETURN 'lists_differ'; END IF;
  IF NOT public.feature_gate_open('journal_export') THEN RETURN 'map_unsigned'; END IF;
  IF p_draft.id IS NULL OR p_draft.starts_on <> p_start THEN RETURN 'no_opening'; END IF;
  IF p_draft.lines IS DISTINCT FROM public.ledger_opening_lines(p_tenant, p_start, coalesce((SELECT jsonb_agg(l) FROM jsonb_array_elements(p_draft.lines) l WHERE (l ->> 'own')::boolean), '[]'::jsonb)) THEN
    RETURN 'opening_changed';
  END IF;
  IF NOT public.feature_gate_open('ledger_opening') THEN RETURN 'opening_unsigned'; END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_start_block(uuid, date, public.ledger_opening_drafts) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.ledger_start_get(p_start date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']);
  x public.ledger_activations;
  d public.ledger_opening_drafts;
  v_start date;
  v_lines jsonb;
BEGIN
  SELECT * INTO x FROM public.ledger_activations y WHERE y.tenant_id = a.tenant_id;
  SELECT * INTO d FROM public.ledger_opening_drafts y WHERE y.tenant_id = a.tenant_id AND (x.opening_draft_id IS NULL OR y.id = x.opening_draft_id) ORDER BY y.seq DESC LIMIT 1;
  v_start := coalesce(x.starts_on, p_start, d.starts_on, date_trunc('month', public.tax_local_date(a.tenant_id, clock_timestamp(), NULL))::date);
  IF extract(day FROM v_start) <> 1 OR v_start > clock_timestamp()::date + 1 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start_date' USING ERRCODE = '22023';
  END IF;
  v_lines := CASE WHEN x.starts_on IS NOT NULL THEN d.lines
                  ELSE public.ledger_opening_lines(a.tenant_id, v_start, CASE WHEN d.starts_on = v_start THEN (SELECT coalesce(jsonb_agg(l), '[]'::jsonb) FROM jsonb_array_elements(d.lines) l WHERE (l ->> 'own')::boolean) ELSE '[]'::jsonb END) END;
  RETURN jsonb_build_object('role', a.role, 'status', public.ledger_status_json(a.tenant_id), 'starts_on', v_start,
    'block', CASE WHEN x.id IS NULL THEN public.ledger_start_block(a.tenant_id, v_start, d) END,
    'map_signed', public.feature_gate_open('journal_export'), 'opening_signed', d.id IS NOT NULL AND public.feature_gate_open('ledger_opening'),
    'waiting', public.ledger_waiting(a.tenant_id, NULL),
    'differences', coalesce((SELECT jsonb_agg(jsonb_build_object('account', f.account, 'label', c.label, 'journal', f.journal, 'detail', f.detail) ORDER BY c.label)
                               FROM public.ledger_opening_differences(a.tenant_id) f JOIN public.ledger_accounts c ON c.tenant_id = a.tenant_id AND c.key = f.account), '[]'::jsonb),
    'lines', coalesce((SELECT jsonb_agg(l || jsonb_build_object('label', c.label, 'class', c.class) ORDER BY c.class, c.label, l ->> 'branch_id')
                         FROM jsonb_array_elements(v_lines) l JOIN public.ledger_accounts c ON c.tenant_id = a.tenant_id AND c.key = l ->> 'account'), '[]'::jsonb),
    'accounts', (SELECT jsonb_agg(jsonb_build_object('key', c.key, 'label', c.label, 'class', c.class) ORDER BY c.class, c.label) FROM public.ledger_accounts c
                  WHERE c.tenant_id = a.tenant_id AND c.class IN ('asset','liability','equity') AND NOT public.ledger_opening_controlled(c.key) AND c.key <> 'opening_balance_equity'),
    'draft', CASE WHEN d.id IS NOT NULL THEN jsonb_build_object('id', d.id, 'starts_on', d.starts_on, 'source_note', d.source_note, 'prepared_at', d.prepared_at,
                'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.prepared_by)) END,
    'activated', CASE WHEN x.starts_on IS NOT NULL THEN jsonb_build_object('at', x.activated_at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.activated_by)) END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_start_get(date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ledger_start_get(date) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.ledger_opening_save(p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['finance']);
  v_start date;
  v_lines jsonb;
  v_digest text;
  v_id uuid;
  x jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ledger_period:' || a.tenant_id::text, 0));
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'starts_on' - 'source' - 'lines' <> '{}'::jsonb
     OR coalesce(p ->> 'starts_on', '') !~ '^[0-9]{4}-[0-9]{2}-01$' OR length(btrim(coalesce(p ->> 'source', ''))) NOT BETWEEN 10 AND 500
     OR jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'lines') > 60 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: opening' USING ERRCODE = '22023';
  END IF;
  SELECT y.id INTO v_id FROM public.ledger_opening_drafts y WHERE y.tenant_id = a.tenant_id AND y.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id; -- replay
  END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_activations y WHERE y.tenant_id = a.tenant_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_active' USING ERRCODE = '55000';
  END IF;
  BEGIN
    v_start := (p ->> 'starts_on')::date;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start_date' USING ERRCODE = '22023';
  END;
  IF v_start > public.tax_local_date(a.tenant_id, clock_timestamp(), NULL) OR v_start < (date_trunc('month', clock_timestamp()) - interval '11 months')::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start_date' USING ERRCODE = '22023';
  END IF;
  FOR x IN SELECT l FROM jsonb_array_elements(p -> 'lines') l LOOP
    IF jsonb_typeof(x) IS DISTINCT FROM 'object' OR x - 'account' - 'branch_id' - 'amount' <> '{}'::jsonb OR coalesce(x ->> 'amount', '') !~ '^-?[1-9][0-9]{0,12}$'
       OR public.ledger_opening_controlled(x ->> 'account') OR x ->> 'account' = 'opening_balance_equity'
       OR NOT EXISTS (SELECT 1 FROM public.ledger_accounts c WHERE c.tenant_id = a.tenant_id AND c.key = x ->> 'account' AND c.class IN ('asset','liability','equity'))
       OR x ->> 'branch_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id::text = x ->> 'branch_id') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: opening_line' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  v_lines := public.ledger_opening_lines(a.tenant_id, v_start, p -> 'lines');
  IF jsonb_array_length(v_lines) < 2 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: opening_empty' USING ERRCODE = '22023';
  END IF;
  v_digest := encode(sha256(convert_to(v_start::text || v_lines::text, 'UTF8')), 'hex');
  INSERT INTO public.ledger_opening_drafts (tenant_id, starts_on, lines, digest, source_note, command_key, prepared_by)
  VALUES (a.tenant_id, v_start, v_lines, v_digest, btrim(p ->> 'source'), p_key, a.staff_id) RETURNING id INTO v_id;
  -- the accountant's approval binds to these exact figures: a changed opening needs a new one
  INSERT INTO public.compliance_config_versions (tenant_id, kind, version) VALUES (a.tenant_id, 'ledger_opening', v_digest)
    ON CONFLICT (tenant_id, kind) DO UPDATE SET version = EXCLUDED.version, changed_at = now();
  PERFORM public.audit_append('money_correction', 'ledger_opening', v_id, 'success', 'ledger_opening_saved');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_opening_save(text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ledger_opening_save(text, jsonb) TO clinic_app;--> statement-breakpoint
-- The owner starts the official books, once. The opening entry is posted on the first day; the months before it are closed.
CREATE FUNCTION public.ledger_activate(p_key text, p_draft uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['owner']);
  x public.ledger_activations;
  d public.ledger_opening_drafts;
  v_block text;
  v_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ledger_period:' || a.tenant_id::text, 0));
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_draft IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: activation' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO x FROM public.ledger_activations y WHERE y.tenant_id = a.tenant_id;
  IF x.command_key = p_key THEN
    RETURN x.id; -- replay
  END IF;
  IF x.id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_active' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO d FROM public.ledger_opening_drafts y WHERE y.tenant_id = a.tenant_id ORDER BY y.seq DESC LIMIT 1;
  IF d.id IS DISTINCT FROM p_draft THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: opening_changed' USING ERRCODE = '55000';
  END IF;
  -- the approvals are read under their locks: none is withdrawn between this check and the start
  PERFORM public.feature_gate_lock('journal_export');
  PERFORM public.feature_gate_lock('ledger_opening');
  v_block := public.ledger_start_block(a.tenant_id, d.starts_on, d);
  IF v_block IN ('map_unsigned','opening_unsigned') THEN
    RAISE EXCEPTION 'ERR_GATE_CLOSED: %', v_block USING ERRCODE = '42501';
  ELSIF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.ledger_activations (tenant_id, map_version, starts_on, activated_by, opening_draft_id, command_key)
  VALUES (a.tenant_id, public.ledger_map_version(), d.starts_on, a.staff_id, d.id, p_key) RETURNING id INTO v_id;
  PERFORM public.ledger_post(a.tenant_id, 'manual', 'ledger_opening:' || d.id, 'LedgerOpened', 'ledger_opening', d.id, NULL, d.starts_on,
    (SELECT jsonb_agg(public.jl(l ->> 'account', (l ->> 'branch_id')::uuid, greatest((l ->> 'amount')::bigint, 0), greatest(-(l ->> 'amount')::bigint, 0))) FROM jsonb_array_elements(d.lines) l),
    'Saldo awal: ' || left(d.source_note, 480), a.staff_id, NULL);
  PERFORM public.audit_append('settings_change', 'ledger_activation', v_id, 'success', 'ledger_activated');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_activate(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ledger_activate(text, uuid) TO clinic_app;--> statement-breakpoint

-- ledger_status_json (from 0123_ledger.sql): official from starts_on; a later posting map needs a new signature, not a second start
CREATE OR REPLACE FUNCTION public.ledger_status_json(p_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('state', CASE WHEN EXISTS (SELECT 1 FROM public.ledger_activations x WHERE x.tenant_id = p_tenant AND (x.starts_on IS NOT NULL OR x.map_version = public.ledger_map_version()))
                                          THEN 'active' ELSE 'preview' END,
    'map_version', public.ledger_map_version(),
    'map_signed', public.feature_gate_open('journal_export'),
    'activated', EXISTS (SELECT 1 FROM public.ledger_activations x WHERE x.tenant_id = p_tenant AND (x.starts_on IS NOT NULL OR x.map_version = public.ledger_map_version())),
    'starts_on', public.ledger_starts_on(p_tenant),
    'locked_periods', coalesce((SELECT jsonb_agg(x.period ORDER BY x.period) FROM public.ledger_periods x WHERE x.tenant_id = p_tenant), '[]'::jsonb))
$$;--> statement-breakpoint
-- ledger_open_period (from 0123_ledger.sql): nothing posts before the official start
CREATE OR REPLACE FUNCTION public.ledger_open_period(p_tenant uuid, p_date date) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v date := greatest(date_trunc('month', p_date)::date, public.ledger_starts_on(p_tenant)); -- the months before the official start are closed
BEGIN
  WHILE EXISTS (SELECT 1 FROM public.ledger_periods p WHERE p.tenant_id = p_tenant AND p.period = to_char(v, 'YYYY-MM')) LOOP
    v := (v + interval '1 month')::date;
  END LOOP;
  RETURN to_char(v, 'YYYY-MM');
END
$$;--> statement-breakpoint
-- ledger_period_lock (from 0141_opening_import.sql): no lock while a posting of the month waits
CREATE OR REPLACE FUNCTION public.ledger_period_lock(p_key text, p_period text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['finance']);
  v_id uuid;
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
    RAISE EXCEPTION 'ERR_POSTING_INCOMPLETE: pending opening import postings' USING ERRCODE = '55000';
  END IF;
  IF p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR coalesce(p_period, '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  SELECT x.id INTO v_id FROM public.ledger_periods x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF p_period >= to_char(public.tax_local_date(a.tenant_id, clock_timestamp(), NULL), 'YYYY-MM') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: period_open' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ledger_periods x WHERE x.tenant_id = a.tenant_id AND x.period = p_period) OR p_period < to_char(public.ledger_starts_on(a.tenant_id), 'YYYY-MM') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: period_locked' USING ERRCODE = '55000';
  END IF;
  -- rulebook 77: the one thing that stops a lock is a posting of that month still waiting
  IF public.ledger_waiting(a.tenant_id, (to_date(p_period || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date) > 0 THEN
    RAISE EXCEPTION 'ERR_POSTING_INCOMPLETE: postings_waiting' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.ledger_periods (tenant_id, period, locked_by, command_key) VALUES (a.tenant_id, p_period, a.staff_id, p_key) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'ledger_period', v_id, 'success', 'period_locked');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- ledger_manual_post (from 0123_ledger.sql): the closed months before the start; a correction of the opening entry
CREATE OR REPLACE FUNCTION public.ledger_manual_post(p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['finance']);
  v_date date;
  v_start date := public.ledger_starts_on(a.tenant_id);
  v_opening boolean := coalesce((p ->> 'opening')::boolean, false);
  v_id uuid;
  x jsonb;
BEGIN
  IF p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'date' - 'memo' - 'lines' - 'opening' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'lines') NOT BETWEEN 2 AND 20
     OR coalesce(p ->> 'date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR length(btrim(coalesce(p ->> 'memo', ''))) NOT BETWEEN 10 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: manual journal' USING ERRCODE = '22023';
  END IF;
  SELECT e.id INTO v_id FROM public.journal_entries e WHERE e.tenant_id = a.tenant_id AND e.posting_key = 'manual:' || p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id; -- replay
  END IF;
  BEGIN
    v_date := (p ->> 'date')::date;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END;
  -- a correction of the opening entry stands on the first official day, until that month is locked
  IF v_opening AND v_date IS DISTINCT FROM v_start THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: opening_date' USING ERRCODE = '22023';
  END IF;
  IF v_date < v_start OR EXISTS (SELECT 1 FROM public.ledger_periods x WHERE x.tenant_id = a.tenant_id AND x.period = to_char(v_date, 'YYYY-MM')) THEN
    RAISE EXCEPTION 'ERR_PERIOD_LOCKED: %', to_char(v_date, 'YYYY-MM') USING ERRCODE = '55000';
  END IF;
  FOR x IN SELECT l FROM jsonb_array_elements(p -> 'lines') l LOOP
    IF jsonb_typeof(x) IS DISTINCT FROM 'object' OR x - 'account' - 'branch_id' - 'debit' - 'credit' <> '{}'::jsonb
       OR NOT EXISTS (SELECT 1 FROM public.ledger_accounts c WHERE c.tenant_id = a.tenant_id AND c.key = x ->> 'account')
       OR coalesce(x ->> 'debit', '0') !~ '^[0-9]{1,13}$' OR coalesce(x ->> 'credit', '0') !~ '^[0-9]{1,13}$'
       OR ((coalesce(x ->> 'debit', '0'))::bigint = 0) = ((coalesce(x ->> 'credit', '0'))::bigint = 0)
       OR x ? 'branch_id' AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id::text = x ->> 'branch_id') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: line' USING ERRCODE = '22023';
    END IF;
    IF v_opening AND (public.ledger_opening_controlled(x ->> 'account') OR NOT EXISTS (SELECT 1 FROM public.ledger_accounts c WHERE c.tenant_id = a.tenant_id AND c.key = x ->> 'account' AND c.class IN ('asset','liability','equity'))) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: opening_line' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF (SELECT sum((coalesce(l ->> 'debit', '0'))::bigint) <> sum((coalesce(l ->> 'credit', '0'))::bigint) FROM jsonb_array_elements(p -> 'lines') l) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: unbalanced' USING ERRCODE = '22023';
  END IF;
  v_id := public.ledger_post(a.tenant_id, 'manual', 'manual:' || p_key, CASE WHEN v_opening THEN 'LedgerOpeningCorrected' ELSE 'ManualJournalPosted' END, CASE WHEN v_opening THEN 'ledger_opening' ELSE 'manual_journal' END, public.uuid_generate_v7(), NULL, v_date,
    (SELECT jsonb_agg(public.jl(l ->> 'account', NULLIF(l ->> 'branch_id', '')::uuid, (coalesce(l ->> 'debit', '0'))::bigint, (coalesce(l ->> 'credit', '0'))::bigint))
       FROM jsonb_array_elements(p -> 'lines') l), btrim(p ->> 'memo'), a.staff_id, NULL);
  PERFORM public.audit_append('money_correction', 'journal_entry', v_id, 'success', 'manual_journal_posted');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- ledger_report (from 0123_ledger.sql): the official months never carry a preview
CREATE OR REPLACE FUNCTION public.ledger_report(p_from date, p_to date, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']);
  s public.ledger_activations;
  v_from date := p_from;
  v_official boolean;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  IF p_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch' USING ERRCODE = 'P0002';
  END IF;
  -- 0261 (rulebook 77): a period that reaches the official months shows them alone, from the opening entry on; an earlier one stays a preview
  SELECT * INTO s FROM public.ledger_activations x WHERE x.tenant_id = a.tenant_id;
  v_official := coalesce(p_to >= s.starts_on, false);
  IF v_official THEN v_from := greatest(p_from, s.starts_on); END IF;
  RETURN (
    WITH ln AS (
      SELECT l.*, c.key, c.label, c.class, CASE WHEN e.source_kind = 'ledger_opening' THEN s.starts_on - 1 ELSE public.ledger_booked_date(e.business_date, e.period, e.original_period) END d
        FROM public.journal_lines l JOIN public.journal_entries e ON e.tenant_id = l.tenant_id AND e.id = l.entry_id
        JOIN public.ledger_accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id
       WHERE l.tenant_id = a.tenant_id AND public.ledger_booked_date(e.business_date, e.period, e.original_period) <= p_to
         AND (NOT v_official OR public.ledger_official(e, s.starts_on, s.activated_at))
         AND (p_branch IS NULL OR l.branch_id = p_branch)),
    tb AS (
      SELECT key, label, class,
             sum(CASE WHEN d < v_from THEN debit - credit ELSE 0 END)::bigint opening,
             sum(CASE WHEN d >= v_from THEN debit ELSE 0 END)::bigint debit,
             sum(CASE WHEN d >= v_from THEN credit ELSE 0 END)::bigint credit,
             sum(debit - credit)::bigint closing
        FROM ln GROUP BY key, label, class),
    -- Cash flow by counter class (r9, review 94a7a512 #1): value-preserving, per entry. The entry's net cash movement (cash, petty cash, bank,
    -- clearing lines in scope) is attributed to the classes of its non-cash lines on the opposite side (credit side for an inflow, debit side
    -- for an outflow): one class gets all; mixed classes share it exactly by their opposite-side amounts, integer, largest remainder (ties by
    -- class name). So the class amounts sum to the net cash movement. A cash-to-cash transfer (no non-cash line) attributes nothing.
    cash_e AS (
      SELECT x.entry_id, sum(x.debit - x.credit)::bigint net FROM ln x
       WHERE x.d >= v_from AND x.key IN ('cash_shift','petty_cash','bank','gateway_clearing') GROUP BY x.entry_id HAVING sum(x.debit - x.credit) <> 0),
    cnt AS (
      SELECT ce.entry_id, ce.net, c2.class, sum(CASE WHEN ce.net > 0 THEN l2.credit ELSE l2.debit END)::bigint w
        FROM cash_e ce JOIN public.journal_lines l2 ON l2.tenant_id = a.tenant_id AND l2.entry_id = ce.entry_id
        JOIN public.ledger_accounts c2 ON c2.tenant_id = l2.tenant_id AND c2.id = l2.account_id
       WHERE c2.key NOT IN ('cash_shift','petty_cash','bank','gateway_clearing')
       GROUP BY ce.entry_id, ce.net, c2.class HAVING sum(CASE WHEN ce.net > 0 THEN l2.credit ELSE l2.debit END) > 0),
    -- Exact integer arithmetic (r10, review dbe45699): a line may be up to Rp1,000,000,000,000, so |net| × weight can exceed bigint — the
    -- product is numeric and split with integer div / mod (no floating point, no fractional division); only the bounded results (a share
    -- ≤ |net|, a remainder < the total weight) are cast back to bigint.
    shares AS (
      SELECT entry_id, net, class, w, sum(w::numeric) OVER (PARTITION BY entry_id) tw FROM cnt),
    parts AS (
      SELECT entry_id, net, class, div(abs(net)::numeric * w::numeric, tw)::bigint base, mod(abs(net)::numeric * w::numeric, tw) rem FROM shares),
    ranked AS (
      SELECT p.*, row_number() OVER (PARTITION BY entry_id ORDER BY rem DESC, class) rk,
             abs(net) - (sum(base::numeric) OVER (PARTITION BY entry_id))::bigint left_over
        FROM parts p),
    cash AS (
      SELECT class, sum(sign(net) * (base + CASE WHEN rk <= left_over THEN 1 ELSE 0 END))::bigint amount FROM ranked GROUP BY class)
    SELECT jsonb_build_object(
      'status', public.ledger_status_json(a.tenant_id), 'from', v_from, 'official', v_official OR s.id IS NOT NULL AND s.starts_on IS NULL, 'to', p_to, 'branch_id', p_branch,
      'trial_balance', coalesce((SELECT jsonb_agg(jsonb_build_object('key', key, 'label', label, 'class', class, 'opening', opening, 'debit', debit, 'credit', credit,
                                                                     'closing', closing) ORDER BY class, key) FROM tb), '[]'::jsonb),
      'income', coalesce((SELECT jsonb_agg(jsonb_build_object('key', key, 'label', label, 'class', class, 'amount', CASE WHEN class = 'revenue' THEN credit - debit ELSE debit - credit END)
                                           ORDER BY class DESC, key) FROM tb WHERE class IN ('revenue','expense') AND (debit <> 0 OR credit <> 0)), '[]'::jsonb),
      'net_income', coalesce((SELECT sum(CASE WHEN class = 'revenue' THEN credit - debit ELSE debit - credit END * CASE WHEN class = 'revenue' THEN 1 ELSE -1 END)
                                FROM tb WHERE class IN ('revenue','expense')), 0),
      'balance_sheet', coalesce((SELECT jsonb_agg(jsonb_build_object('key', key, 'label', label, 'class', class,
                                                                     'amount', CASE WHEN class = 'asset' THEN closing ELSE -closing END) ORDER BY class, key)
                                   FROM tb WHERE class IN ('asset','liability','equity') AND closing <> 0), '[]'::jsonb),
      'retained', coalesce((SELECT -sum(closing) FROM tb WHERE class IN ('revenue','expense')), 0),
      'cash_flow', coalesce((SELECT jsonb_object_agg(class, amount) FROM cash), '{}'::jsonb),
      'balanced', coalesce((SELECT sum(closing) = 0 FROM tb), true)));
END
$$;--> statement-breakpoint
-- ledger_journal (from 0123_ledger.sql): which entries are official
CREATE OR REPLACE FUNCTION public.ledger_journal(p_from date, p_to date, p_branch uuid, p_before timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']);
  s public.ledger_activations;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM public.ledger_activations x WHERE x.tenant_id = a.tenant_id;
  RETURN jsonb_build_object('status', public.ledger_status_json(a.tenant_id), 'entries', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'event', e.event, 'business_date', e.business_date, 'period', e.period,
                                        'original_period', e.original_period, 'map_version', e.map_version, 'memo', e.memo, 'posted_at', e.posted_at, 'official', e.official,
                                        'reverses_entry_id', e.reverses_entry_id,
                                        'lines', (SELECT jsonb_agg(jsonb_build_object('account', c.key, 'label', c.label, 'branch_id', l.branch_id, 'debit', l.debit, 'credit', l.credit) ORDER BY l.id)
                                                    FROM public.journal_lines l JOIN public.ledger_accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id
                                                   WHERE l.tenant_id = e.tenant_id AND l.entry_id = e.id)) ORDER BY e.posted_at DESC, e.id DESC)
      FROM (SELECT x.*, CASE WHEN s.starts_on IS NOT NULL THEN public.ledger_official(x, s.starts_on, s.activated_at) ELSE s.id IS NOT NULL END AS official FROM public.journal_entries x WHERE x.tenant_id = a.tenant_id
              AND public.ledger_booked_date(x.business_date, x.period, x.original_period) BETWEEN p_from AND p_to
              AND (p_before IS NULL OR x.posted_at < p_before)
              AND (p_branch IS NULL OR EXISTS (SELECT 1 FROM public.journal_lines l WHERE l.tenant_id = x.tenant_id AND l.entry_id = x.id AND l.branch_id = p_branch))
            ORDER BY x.posted_at DESC, x.id DESC LIMIT 200) e), '[]'::jsonb),
    'accounts', (SELECT jsonb_agg(jsonb_build_object('key', c.key, 'label', c.label, 'class', c.class) ORDER BY c.class, c.key) FROM public.ledger_accounts c WHERE c.tenant_id = a.tenant_id));
END
$$;--> statement-breakpoint
-- ledger_journal_export (from 0256_ledger_postings.sql): the official months only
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
                      AND (e.kind <> 'auto' OR e.map_version IN (public.ledger_map_version(), 'draft-11-2026-11-19', 'draft-11-2026-11-26-t128'))), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- ── Turnover of the book year (rulebook 95) ────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.tax_turnover_opening_record(p_key text, p_amount bigint, p_source text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['finance']);
  v_year integer := extract(year FROM public.tax_local_date(a.tenant_id, clock_timestamp(), NULL));
  r public.tax_turnover_openings;
BEGIN
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_amount IS NULL OR p_amount NOT BETWEEN 0 AND 1000000000000 OR length(btrim(coalesce(p_source, ''))) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: turnover' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM public.tax_turnover_openings x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF r.id IS NOT NULL THEN
    IF (r.amount, r.source_note) IS DISTINCT FROM (p_amount, btrim(p_source)) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a turnover figure with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN r.id;
  END IF;
  INSERT INTO public.tax_turnover_openings (tenant_id, book_year, amount, source_note, command_key, recorded_by)
  VALUES (a.tenant_id, v_year, p_amount, btrim(p_source), p_key, a.staff_id) RETURNING * INTO r;
  PERFORM public.audit_append('settings_change', 'tax_turnover_opening', r.id, 'success', 'tax_turnover_opening_recorded');
  RETURN r.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tax_turnover_opening_record(text, bigint, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.tax_turnover_opening_record(text, bigint, text) TO clinic_app;--> statement-breakpoint
-- The bills of one book year (January to December, provisional) up to p_as_of, and the day of the first bill in this software.
CREATE FUNCTION public.tax_turnover_year(p_tenant uuid, p_as_of date) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(l.line_total), 0)::bigint
    FROM public.invoices i JOIN public.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id
    JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
   WHERE i.tenant_id = p_tenant AND i.state = 'issued' AND i.issued_at >= date_trunc('year', p_as_of)::timestamp AT TIME ZONE 'Asia/Jayapura'
     AND (i.issued_at AT TIME ZONE b.timezone)::date BETWEEN date_trunc('year', p_as_of)::date AND p_as_of
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tax_turnover_year(uuid, date) FROM PUBLIC;--> statement-breakpoint
-- tax_profile_get (from 0086_tax_invoice.sql): the book year, the day the data starts, and the figure finance added
CREATE OR REPLACE FUNCTION public.tax_profile_get() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  t public.tenants;
  v_today date;
  v_turnover bigint;
  v_year bigint;
  y public.tax_turnover_openings;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','finance','admin_pusat','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the tax profile' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO t FROM public.tenants x WHERE x.id = a.tenant_id;
  v_today := public.tax_local_date(a.tenant_id, clock_timestamp(), NULL);
  v_turnover := public.tax_turnover_12m(a.tenant_id, v_today);
  v_year := public.tax_turnover_year(a.tenant_id, v_today);
  SELECT * INTO y FROM public.tax_turnover_openings x WHERE x.tenant_id = a.tenant_id AND x.book_year = extract(year FROM v_today) ORDER BY x.seq DESC LIMIT 1;
  RETURN jsonb_build_object(
    'npwp', t.npwp, 'is_pkp', t.is_pkp, 'pkp_effective_from', t.pkp_effective_from,
    'pkp_now', public.tax_pkp_at(a.tenant_id, clock_timestamp(), NULL),
    'vat_gate_open', public.feature_gate_open('vat_on_invoices'),
    'can_change', a.role = 'owner',
    'turnover_12m', v_turnover, 'as_of', v_today,
    'warning', CASE WHEN t.is_pkp THEN 'none' WHEN v_turnover >= 4800000000 THEN 'over' WHEN v_turnover >= 4000000000 THEN 'near' ELSE 'none' END,
    -- 0261 (rulebook 95): the duty follows the book year; the 12-month figure warns earlier. Sales outside this software are only what finance added.
    'book_year', extract(year FROM v_today)::integer, 'turnover_year', v_year + coalesce(y.amount, 0),
    'turnover_opening', CASE WHEN y.id IS NOT NULL THEN jsonb_build_object('amount', y.amount, 'source', y.source_note, 'at', y.recorded_at,
                          'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = y.tenant_id AND s.id = y.recorded_by)) END,
    'data_since', (SELECT min(public.tax_local_date(i.tenant_id, i.issued_at, i.branch_id)) FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.issued_at IS NOT NULL),
    'year_over', NOT t.is_pkp AND v_year + coalesce(y.amount, 0) > 4800000000, 'can_add_turnover', a.role = 'finance',
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'npwp', c.npwp, 'is_pkp', c.is_pkp, 'pkp_effective_from', c.pkp_effective_from,
                                   'reason', c.reason, 'changed_at', c.changed_at, 'changed_by', s.display_name) ORDER BY c.changed_at DESC, c.id DESC)
                           FROM (SELECT * FROM public.tax_profile_changes x WHERE x.tenant_id = a.tenant_id ORDER BY x.changed_at DESC, x.id DESC LIMIT 50) c
                           JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.changed_by), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- ── Coretax (rulebook 97) ──────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.invoice_tax_document_record(p_key text, p_invoice_number text, p_number text, p_issued_on date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['finance']);
  i public.invoices;
  r public.invoice_tax_documents;
BEGIN
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR coalesce(p_number, '') !~ '^[0-9]{16,17}$' OR length(btrim(coalesce(p_invoice_number, ''))) NOT BETWEEN 1 AND 80
     OR p_issued_on IS NULL OR p_issued_on > public.tax_local_date(a.tenant_id, clock_timestamp(), NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_document' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.number = btrim(p_invoice_number) AND x.issued_at IS NOT NULL;
  IF i.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO r FROM public.invoice_tax_documents x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF r.id IS NOT NULL THEN
    IF (r.invoice_id, r.number, r.issued_on) IS DISTINCT FROM (i.id, p_number, p_issued_on) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a tax document with this key exists' USING ERRCODE = '23505';
    END IF;
  ELSE
    IF p_issued_on < public.tax_local_date(i.tenant_id, i.issued_at, i.branch_id) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_document' USING ERRCODE = '22023';
    END IF;
    IF NOT i.is_pkp_at_issue OR i.state <> 'issued' THEN
      RAISE EXCEPTION 'ERR_NOT_AVAILABLE: no_vat_bill' USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM public.invoice_tax_documents x WHERE x.tenant_id = a.tenant_id AND x.invoice_id = i.id AND x.removed_at IS NULL) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: document_exists' USING ERRCODE = '55000';
    END IF;
    INSERT INTO public.invoice_tax_documents (tenant_id, invoice_id, number, issued_on, command_key, recorded_by) VALUES (a.tenant_id, i.id, p_number, p_issued_on, p_key, a.staff_id) RETURNING * INTO r;
    PERFORM public.audit_append('settings_change', 'invoice_tax_document', r.id, 'success', 'invoice_tax_document_recorded');
  END IF;
  RETURN jsonb_build_object('id', r.id, 'exported', EXISTS (SELECT 1 FROM public.coretax_exports e WHERE e.tenant_id = a.tenant_id AND e.doc_kind = 'retail'
    AND e.period = to_char(public.tax_local_date(i.tenant_id, i.issued_at, i.branch_id), 'YYYY-MM') AND e.exported_at < r.recorded_at));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.invoice_tax_document_record(text, text, text, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.invoice_tax_document_record(text, text, text, date) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.invoice_tax_document_remove(p_id uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['finance']);
  r public.invoice_tax_documents;
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM public.invoice_tax_documents x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
  IF r.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: tax_document' USING ERRCODE = 'P0002';
  END IF;
  IF r.removed_at IS NOT NULL THEN
    RETURN r.id; -- already taken back
  END IF;
  UPDATE public.invoice_tax_documents SET removed_at = clock_timestamp(), removed_by = a.staff_id, removed_reason = btrim(p_reason) WHERE id = r.id;
  PERFORM public.audit_append('settings_change', 'invoice_tax_document', r.id, 'success', 'invoice_tax_document_removed');
  RETURN r.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.invoice_tax_document_remove(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.invoice_tax_document_remove(uuid, text) TO clinic_app;--> statement-breakpoint
-- coretax_lines (from 0125_coretax.sql): a bill with its own tax invoice is not reported twice
CREATE OR REPLACE FUNCTION public.coretax_lines(p_tenant uuid, p_period text)
RETURNS TABLE (line_id uuid, invoice_id uuid, serial bigint, info text, issue_date date, void_period text, void_date date, kind text, name text,
               tax_category text, quantity integer, unit_price bigint, discount bigint, line_total bigint, vat_base bigint, vat_amount bigint, pending boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH l AS (
    SELECT x.*, i.number, i.issued_at, i.voided_at, i.branch_id AS ibranch, c.kind, v.name,
           public.tax_local_date(i.tenant_id, i.issued_at, i.branch_id) AS d
      FROM public.invoice_lines x
      JOIN public.invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id
      JOIN public.catalog_items c ON c.tenant_id = x.tenant_id AND c.id = x.item_id
      JOIN public.catalog_versions v ON v.tenant_id = x.tenant_id AND v.id = x.catalog_version_id
     WHERE x.tenant_id = p_tenant AND i.is_pkp_at_issue AND i.issued_at IS NOT NULL)
  SELECT z.* FROM (
  SELECT l.id, l.invoice_id,
         replace(p_period, '-', '')::bigint * 1000000 + row_number() OVER (ORDER BY l.issued_at, l.invoice_id, l.created_at, l.id),
         l.number || '/' || row_number() OVER (PARTITION BY l.invoice_id ORDER BY l.created_at, l.id),
         l.d,
         CASE WHEN l.voided_at IS NOT NULL THEN to_char(public.tax_local_date(l.tenant_id, l.voided_at, l.ibranch), 'YYYY-MM') END,
         CASE WHEN l.voided_at IS NOT NULL THEN public.tax_local_date(l.tenant_id, l.voided_at, l.ibranch) END,
         l.kind, l.name, l.tax_category, l.quantity, l.unit_price, l.discount, l.line_total, l.vat_base, l.vat_amount,
         public.discount_pending(l.tenant_id, l.id)
    FROM l WHERE to_char(l.d, 'YYYY-MM') = p_period) z
  -- a bill with its own tax invoice is left out; the numbers of the others stay as they were
   WHERE NOT EXISTS (SELECT 1 FROM public.invoice_tax_documents t WHERE t.tenant_id = p_tenant AND t.invoice_id = z.invoice_id AND t.removed_at IS NULL)
$$;--> statement-breakpoint
-- coretax_doc_retur (from 0125_coretax.sql): the same for its returns
CREATE OR REPLACE FUNCTION public.coretax_doc_retur(p_tenant uuid, p_tin text, p_period text, OUT n bigint, OUT base numeric, OUT vat numeric, OUT doc text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH r AS (
    SELECT f.id, f.amount, f.vat_reversed, f.paid_at, i.number, public.tax_local_date(f.tenant_id, f.paid_at, f.branch_id) AS d
      FROM public.refunds f JOIN public.invoices i ON i.tenant_id = f.tenant_id AND i.id = f.invoice_id
     WHERE f.tenant_id = p_tenant AND f.state = 'paid' AND f.vat_reversed > 0 AND i.is_pkp_at_issue
       AND NOT EXISTS (SELECT 1 FROM public.invoice_tax_documents t WHERE t.tenant_id = i.tenant_id AND t.invoice_id = i.id AND t.removed_at IS NULL))
  SELECT count(*), coalesce(sum(r.amount - r.vat_reversed), 0), coalesce(sum(r.vat_reversed), 0),
         CASE WHEN count(*) > 0 THEN
           '<?xml version="1.0" encoding="utf-8"?>' || E'\n' || xmlelement(name "OutputSpecialDocReturn",
             xmlattributes('schema.xsd' AS "xsi:noNamespaceSchemaLocation", 'http://www.w3.org/2001/XMLSchema-instance' AS "xmlns:xsi"),
             xmlelement(name "TIN", p_tin),
             xmlelement(name "OutputReturnDataList", xmlagg(xmlelement(name "OutputReturnData",
               xmlelement(name "DocumentNumber", r.number),
               xmlelement(name "ReturnDocumentNumber", 'RTR-' || r.id::text),
               xmlelement(name "TransactionType", '01'),
               xmlelement(name "DocumentType", '1'),
               xmlelement(name "TransactionDetail", '01'),
               xmlelement(name "TransactionDocument", '01'),
               xmlelement(name "DocumentDate", to_char(r.d, 'DD-MM-YYYY')),
               xmlelement(name "BuyerTIN", '0000000000000000'),
               xmlelement(name "BuyerTaxpayerName", 'Konsumen Akhir'),
               xmlelement(name "BuyerAddress", '-'),
               xmlelement(name "ReturnTaxBase", r.amount - r.vat_reversed),
               xmlelement(name "ReturnVAT", r.vat_reversed),
               xmlelement(name "ReturnSTLG", 0)) ORDER BY r.paid_at, r.id)))::text || E'\n' END
    FROM r WHERE to_char(r.d, 'YYYY-MM') = p_period
$$;--> statement-breakpoint
-- coretax_status (from 0125_coretax.sql): both months of the VAT, and the bills with their own tax invoice
CREATE OR REPLACE FUNCTION public.coretax_status(p_period text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']);
  t public.tenants;
  v_block text;
  v_tin text;
  rt record; rr record; rp record;
  v_own jsonb;
  v_own_vat numeric;
  v_recorded numeric;
BEGIN
  IF p_period IS NULL OR p_period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO t FROM public.tenants x WHERE x.id = a.tenant_id;
  v_block := public.coretax_block(a.tenant_id, p_period);
  v_tin := coalesce(public.coretax_tin(t.npwp), '0000000000000000');
  SELECT * INTO rt FROM public.coretax_doc_retail(a.tenant_id, v_tin, p_period);
  SELECT * INTO rr FROM public.coretax_doc_retur(a.tenant_id, v_tin, p_period);
  SELECT * INTO rp FROM public.coretax_doc_pembatalan(a.tenant_id, v_tin, p_period);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'invoice', q.invoice, 'number', q.number, 'issued_on', q.issued_on, 'vat', q.vat) ORDER BY q.issued_on DESC, q.id), '[]'::jsonb), coalesce(sum(q.vat), 0)
    INTO v_own, v_own_vat
    FROM (SELECT d.id, i.number AS invoice, d.number, d.issued_on, coalesce((SELECT sum(l.vat_amount) FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), 0) AS vat
            FROM public.invoice_tax_documents d JOIN public.invoices i ON i.tenant_id = d.tenant_id AND i.id = d.invoice_id
           WHERE d.tenant_id = a.tenant_id AND d.removed_at IS NULL AND i.state = 'issued'
             AND to_char(public.tax_local_date(i.tenant_id, i.issued_at, i.branch_id), 'YYYY-MM') = p_period) q;
  SELECT coalesce(sum(m.amount), 0) INTO v_recorded FROM public.subledger_movements(a.tenant_id, ARRAY['vat']) m
   WHERE m.term NOT IN ('input_credited','paid') AND to_char(m.day, 'YYYY-MM') = p_period;
  RETURN jsonb_build_object(
    -- 0261 (rulebook 97): the month of the bill and the month of the payment side by side, until the adviser names one
    'own_documents', v_own, 'can_mark', a.role = 'finance',
    'months', CASE WHEN public.coretax_in_bounds(rt.n, rt.base, rt.vat) AND public.coretax_in_bounds(rr.n, rr.base, rr.vat)
                   THEN jsonb_build_object('billed', rt.vat + v_own_vat - rr.vat, 'recorded', v_recorded, 'difference', rt.vat + v_own_vat - rr.vat - v_recorded) END,
    'period', p_period, 'role', a.role, 'is_pkp', t.is_pkp, 'pkp_effective_from', t.pkp_effective_from, 'npwp_set', t.npwp IS NOT NULL,
    'gate_open', public.feature_gate_open('coretax_export'),
    'missing', coalesce((SELECT jsonb_agg(m.label ORDER BY m.obligation_key) FROM public.feature_gate_missing('coretax_export') m), '[]'::jsonb),
    'block', v_block,
    'docs', jsonb_build_object(
      'retail', CASE WHEN public.coretax_in_bounds(rt.n, rt.base, rt.vat)
                     THEN jsonb_build_object('n', rt.n, 'base', rt.base, 'vat', rt.vat, 'pending', rt.pending, 'mismatch', rt.mismatch, 'bounds_exceeded', false)
                     ELSE jsonb_build_object('n', 0, 'base', 0, 'vat', 0, 'pending', 0, 'mismatch', 0, 'bounds_exceeded', true) END,
      'faktur', jsonb_build_object('n', 0, 'base', 0, 'vat', 0, 'bounds_exceeded', false),
      'retur', CASE WHEN public.coretax_in_bounds(rr.n, rr.base, rr.vat) THEN jsonb_build_object('n', rr.n, 'base', rr.base, 'vat', rr.vat, 'bounds_exceeded', false)
                    ELSE jsonb_build_object('n', 0, 'base', 0, 'vat', 0, 'bounds_exceeded', true) END,
      'pembatalan', CASE WHEN public.coretax_in_bounds(rp.n, rp.base, rp.vat) THEN jsonb_build_object('n', rp.n, 'base', rp.base, 'vat', rp.vat, 'bounds_exceeded', false)
                         ELSE jsonb_build_object('n', 0, 'base', 0, 'vat', 0, 'bounds_exceeded', true) END),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('period', e.period, 'kind', e.doc_kind, 'sha256', e.sha256, 'rows', e.row_count, 'base', e.tax_base_total,
                                                           'vat', e.vat_total, 'by', s.display_name, 'at', e.exported_at) ORDER BY e.exported_at DESC, e.id DESC)
                           FROM (SELECT * FROM public.coretax_exports x WHERE x.tenant_id = a.tenant_id ORDER BY x.exported_at DESC, x.id DESC LIMIT 20) e
                           JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = e.exported_by), '[]'::jsonb));
END
$$;
