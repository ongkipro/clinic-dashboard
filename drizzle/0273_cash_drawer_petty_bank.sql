-- 0273_cash_drawer_petty_bank: c-led-2 (P13 with N10 points 1, 2, 3, 6 and 7; rulebook 38, 85, 86). R3 money. Every rule applies from
-- ledger_rule_since('cash_drawer') on; journals already posted are never changed. Provisional until the accountant confirms (FUTURE-CHANGES.md); the
-- posting map gets a new version, so an older sign-off no longer covers it.
-- 1. The difference of a shift is booked once, when a reviewer approved it, on the closing day: a shortage is a branch cost, a surplus other income.
-- 2. The counted cash is divided: what stays as the next float, what goes to the bank and to petty cash, with the receiver's name. Money for the bank
--    is on its way (cash_transit) until the slip is recorded. The next shift starts from what was left; a different amount is shown.
-- 3. The drawer holds patient money only: expenses, supplier payments and commission paid in cash come from petty cash.
-- 4. Petty cash per branch: first count, filling, count; a difference waits for another person. Month-end bank balances are typed, never read.
CREATE TABLE public.cash_shift_handovers (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	shift_id uuid NOT NULL,
	count_id uuid NOT NULL,
	counted bigint NOT NULL,
	float_left bigint NOT NULL,
	to_bank bigint NOT NULL,
	to_petty bigint NOT NULL,
	received_by uuid,
	into_shift_id uuid,
	note text,
	command_key text NOT NULL,
	handed_by uuid NOT NULL,
	handed_as text NOT NULL,
	handed_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT cash_shift_handovers_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT cash_shift_handovers_command_key UNIQUE (tenant_id, command_key),
	CONSTRAINT cash_shift_handovers_shift_key UNIQUE (tenant_id, shift_id),
	CONSTRAINT cash_shift_handovers_check CHECK (float_left >= 0 AND to_bank >= 0 AND to_petty >= 0 AND counted <= 1000000000000 AND counted = float_left + to_bank + to_petty
      AND (to_bank + to_petty = 0 OR received_by IS NOT NULL) AND (into_shift_id IS NULL OR into_shift_id <> shift_id)
      AND (note IS NULL OR length(btrim(note)) BETWEEN 3 AND 300) AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND handed_as IN ('owner','manager','fo_cashier')),
	CONSTRAINT cash_shift_handovers_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT cash_shift_handovers_shift_fk FOREIGN KEY (tenant_id, branch_id, shift_id) REFERENCES public.cash_shifts(tenant_id, branch_id, id) ON DELETE restrict,
	CONSTRAINT cash_shift_handovers_count_fk FOREIGN KEY (tenant_id, branch_id, count_id) REFERENCES public.cash_shift_counts(tenant_id, branch_id, id) ON DELETE restrict,
	CONSTRAINT cash_shift_handovers_into_fk FOREIGN KEY (tenant_id, branch_id, into_shift_id) REFERENCES public.cash_shifts(tenant_id, branch_id, id) ON DELETE restrict,
	CONSTRAINT cash_shift_handovers_received_by_fk FOREIGN KEY (tenant_id, received_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT cash_shift_handovers_handed_by_fk FOREIGN KEY (tenant_id, handed_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE UNIQUE INDEX cash_shift_handovers_into_key ON public.cash_shift_handovers USING btree (tenant_id, into_shift_id) WHERE into_shift_id IS NOT NULL;--> statement-breakpoint
CREATE TABLE public.cash_moves (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	from_place text NOT NULL,
	to_place text NOT NULL,
	amount bigint NOT NULL,
	moved_on date NOT NULL,
	shift_id uuid,
	reversal_of uuid,
	reference text,
	note text,
	receipt_file_name text,
	receipt_media_type text,
	receipt_size integer,
	receipt_sha256 text,
	receipt_content bytea,
	command_key text NOT NULL,
	recorded_by uuid NOT NULL,
	recorded_as text NOT NULL,
	recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT cash_moves_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT cash_moves_command_key UNIQUE (tenant_id, command_key),
	CONSTRAINT cash_moves_check CHECK (amount BETWEEN 1 AND 1000000000000 AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND recorded_as IN ('owner','finance','manager','fo_cashier')
      AND (CASE WHEN shift_id IS NOT NULL THEN reversal_of IS NULL AND from_place = 'drawer' AND to_place IN ('transit','petty_cash')
                WHEN reversal_of IS NOT NULL THEN (to_place, from_place) IN (('bank','petty_cash'),('transit','petty_cash'),('petty_cash','drawer'),('transit','bank'),('petty_cash','bank')) AND note IS NOT NULL
                ELSE (from_place, to_place) IN (('bank','petty_cash'),('transit','petty_cash'),('petty_cash','drawer'),('transit','bank'),('petty_cash','bank'))
                     AND (to_place <> 'bank' OR reference IS NOT NULL AND receipt_content IS NOT NULL) END)
      AND (reference IS NULL OR length(btrim(reference)) BETWEEN 3 AND 80) AND (note IS NULL OR length(btrim(note)) BETWEEN 3 AND 300)
      AND num_nonnulls(receipt_file_name, receipt_media_type, receipt_size, receipt_sha256, receipt_content) IN (0, 5)
      AND (receipt_media_type IS NULL OR receipt_media_type IN ('application/pdf','image/png','image/jpeg')) AND (receipt_size IS NULL OR receipt_size BETWEEN 1 AND 5242880)
      AND (receipt_file_name IS NULL OR length(receipt_file_name) BETWEEN 1 AND 200) AND (receipt_sha256 IS NULL OR receipt_sha256 ~ '^[0-9a-f]{64}$')),
	CONSTRAINT cash_moves_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT cash_moves_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
	CONSTRAINT cash_moves_shift_fk FOREIGN KEY (tenant_id, branch_id, shift_id) REFERENCES public.cash_shifts(tenant_id, branch_id, id) ON DELETE restrict,
	CONSTRAINT cash_moves_reversal_fk FOREIGN KEY (tenant_id, reversal_of) REFERENCES public.cash_moves(tenant_id, id) ON DELETE restrict,
	CONSTRAINT cash_moves_recorded_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE UNIQUE INDEX cash_moves_reversal_key ON public.cash_moves USING btree (tenant_id, reversal_of) WHERE reversal_of IS NOT NULL;--> statement-breakpoint
CREATE INDEX cash_moves_branch_idx ON public.cash_moves USING btree (tenant_id, branch_id, moved_on);--> statement-breakpoint
CREATE TABLE public.petty_cash_counts (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	counted bigint NOT NULL,
	book bigint,
	reason text,
	threshold bigint,
	state text NOT NULL,
	approval_id uuid,
	command_key text NOT NULL,
	counted_by uuid NOT NULL,
	counted_as text NOT NULL,
	counted_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	closed_at timestamp with time zone,
	CONSTRAINT petty_cash_counts_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT petty_cash_counts_command_key UNIQUE (tenant_id, command_key),
	CONSTRAINT petty_cash_counts_approval_key UNIQUE (tenant_id, approval_id),
	CONSTRAINT petty_cash_counts_check CHECK (counted BETWEEN 0 AND 1000000000000 AND state IN ('start','matched','pending','approved','rejected','cancelled') AND (state = 'start') = (book IS NULL)
      AND (state = 'pending') = (closed_at IS NULL) AND (state <> 'matched' OR counted = book)
      AND (state IN ('start','matched') OR approval_id IS NOT NULL AND counted <> book AND length(btrim(coalesce(reason, ''))) BETWEEN 3 AND 500 AND threshold >= 0)
      AND (state NOT IN ('start','matched') OR approval_id IS NULL) AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND counted_as IN ('owner','finance','manager')),
	CONSTRAINT petty_cash_counts_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT petty_cash_counts_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
	CONSTRAINT petty_cash_counts_approval_fk FOREIGN KEY (tenant_id, approval_id) REFERENCES public.approvals(tenant_id, id) ON DELETE restrict,
	CONSTRAINT petty_cash_counts_counted_by_fk FOREIGN KEY (tenant_id, counted_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE UNIQUE INDEX petty_cash_counts_start_key ON public.petty_cash_counts USING btree (tenant_id, branch_id) WHERE state = 'start';--> statement-breakpoint
CREATE UNIQUE INDEX petty_cash_counts_pending_key ON public.petty_cash_counts USING btree (tenant_id, branch_id) WHERE state = 'pending';--> statement-breakpoint
CREATE TABLE public.bank_accounts (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	name text NOT NULL,
	last4 text NOT NULL,
	command_key text NOT NULL,
	created_by uuid NOT NULL,
	created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	closed_by uuid,
	closed_at timestamp with time zone,
	CONSTRAINT bank_accounts_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT bank_accounts_command_key UNIQUE (tenant_id, command_key),
	CONSTRAINT bank_accounts_check CHECK (length(btrim(name)) BETWEEN 3 AND 60 AND last4 ~ '^[0-9]{4}$' AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND (closed_at IS NULL) = (closed_by IS NULL)),
	CONSTRAINT bank_accounts_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT bank_accounts_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT bank_accounts_closed_by_fk FOREIGN KEY (tenant_id, closed_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE TABLE public.bank_statement_balances (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	account_id uuid NOT NULL,
	month text NOT NULL,
	seq smallint NOT NULL,
	balance bigint NOT NULL,
	note text,
	command_key text NOT NULL,
	recorded_by uuid NOT NULL,
	recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT bank_statement_balances_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT bank_statement_balances_command_key UNIQUE (tenant_id, command_key),
	CONSTRAINT bank_statement_balances_seq_key UNIQUE (tenant_id, account_id, month, seq),
	CONSTRAINT bank_statement_balances_check CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND seq BETWEEN 1 AND 100 AND balance BETWEEN 0 AND 1000000000000000
      AND (seq = 1 OR note IS NOT NULL) AND (note IS NULL OR length(btrim(note)) BETWEEN 3 AND 300) AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$'),
	CONSTRAINT bank_statement_balances_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT bank_statement_balances_account_fk FOREIGN KEY (tenant_id, account_id) REFERENCES public.bank_accounts(tenant_id, id) ON DELETE restrict,
	CONSTRAINT bank_statement_balances_recorded_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
ALTER TABLE public.cash_shifts ADD COLUMN float_from uuid;--> statement-breakpoint
ALTER TABLE public.cash_shifts ADD CONSTRAINT cash_shifts_float_from_fk FOREIGN KEY (tenant_id, float_from) REFERENCES public.cash_shift_handovers(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE UNIQUE INDEX cash_shifts_float_from_key ON public.cash_shifts USING btree (tenant_id, float_from) WHERE float_from IS NOT NULL;--> statement-breakpoint
GRANT SELECT (float_from) ON public.cash_shifts TO clinic_app, clinic_operator;--> statement-breakpoint
-- a shift that opened by itself takes over what the shift before it left in the drawer
ALTER TABLE public.cash_shifts DROP CONSTRAINT cash_shifts_check;--> statement-breakpoint
ALTER TABLE public.cash_shifts ADD CONSTRAINT cash_shifts_check CHECK (state IN ('open','pending_approval','recount','closed') AND opening_float BETWEEN 0 AND 1000000000000
      AND (auto_opened OR open_key ~ '^[A-Za-z0-9_.:-]{8,128}$') AND cashier_role IN ('owner','manager','fo_cashier','finance') AND opened_as = cashier_role AND opened_by = cashier_id
      AND (auto_opened = false OR opening_float = 0 OR float_from IS NOT NULL) AND (state = 'open') = (closed_at IS NULL) AND (state = 'closed') = (settled_at IS NOT NULL));--> statement-breakpoint
ALTER TABLE public.cash_shift_handovers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY cash_shift_handovers_read ON public.cash_shift_handovers FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND EXISTS (SELECT 1 FROM public.cash_shifts s WHERE s.tenant_id = cash_shift_handovers.tenant_id AND s.id = cash_shift_handovers.shift_id AND public.cash_shift_readable(s.tenant_id, s.branch_id, s.cashier_id)));--> statement-breakpoint
CREATE POLICY cash_shift_handovers_operator_read ON public.cash_shift_handovers FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.cash_shift_handovers', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.cash_shift_handovers TO clinic_app, clinic_operator;--> statement-breakpoint
CREATE TRIGGER cash_shift_handovers_no_truncate BEFORE TRUNCATE ON public.cash_shift_handovers FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.cash_shift_handovers ENABLE ALWAYS TRIGGER cash_shift_handovers_no_truncate;--> statement-breakpoint
CREATE TRIGGER cash_shift_handovers_append_only BEFORE UPDATE OR DELETE ON public.cash_shift_handovers FOR EACH ROW EXECUTE FUNCTION public.subledger_append_only();--> statement-breakpoint
ALTER TABLE public.cash_shift_handovers ENABLE ALWAYS TRIGGER cash_shift_handovers_append_only;--> statement-breakpoint
ALTER TABLE public.cash_moves ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY cash_moves_read ON public.cash_moves FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.cash_shift_readable(tenant_id, branch_id, NULL));--> statement-breakpoint
CREATE POLICY cash_moves_operator_read ON public.cash_moves FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.cash_moves', tenant_id, id));--> statement-breakpoint
GRANT SELECT (id, tenant_id, branch_id, from_place, to_place, amount, moved_on, shift_id, reversal_of, reference, note, receipt_file_name, receipt_media_type, receipt_size, receipt_sha256, command_key, recorded_by, recorded_as, recorded_at) ON public.cash_moves TO clinic_app, clinic_operator;--> statement-breakpoint
CREATE TRIGGER cash_moves_no_truncate BEFORE TRUNCATE ON public.cash_moves FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.cash_moves ENABLE ALWAYS TRIGGER cash_moves_no_truncate;--> statement-breakpoint
CREATE TRIGGER cash_moves_append_only BEFORE UPDATE OR DELETE ON public.cash_moves FOR EACH ROW EXECUTE FUNCTION public.subledger_append_only();--> statement-breakpoint
ALTER TABLE public.cash_moves ENABLE ALWAYS TRIGGER cash_moves_append_only;--> statement-breakpoint
ALTER TABLE public.petty_cash_counts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY petty_cash_counts_read ON public.petty_cash_counts FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.cash_shift_readable(tenant_id, branch_id, NULL));--> statement-breakpoint
CREATE POLICY petty_cash_counts_operator_read ON public.petty_cash_counts FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.petty_cash_counts', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.petty_cash_counts TO clinic_app, clinic_operator;--> statement-breakpoint
CREATE TRIGGER petty_cash_counts_no_truncate BEFORE TRUNCATE ON public.petty_cash_counts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.petty_cash_counts ENABLE ALWAYS TRIGGER petty_cash_counts_no_truncate;--> statement-breakpoint
ALTER TABLE public.bank_accounts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY bank_accounts_read ON public.bank_accounts FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.subledger_readable(tenant_id));--> statement-breakpoint
CREATE POLICY bank_accounts_operator_read ON public.bank_accounts FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.bank_accounts', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.bank_accounts TO clinic_app, clinic_operator;--> statement-breakpoint
CREATE TRIGGER bank_accounts_no_truncate BEFORE TRUNCATE ON public.bank_accounts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.bank_accounts ENABLE ALWAYS TRIGGER bank_accounts_no_truncate;--> statement-breakpoint
ALTER TABLE public.bank_statement_balances ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY bank_statement_balances_read ON public.bank_statement_balances FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.subledger_readable(tenant_id));--> statement-breakpoint
CREATE POLICY bank_statement_balances_operator_read ON public.bank_statement_balances FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.bank_statement_balances', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.bank_statement_balances TO clinic_app, clinic_operator;--> statement-breakpoint
CREATE TRIGGER bank_statement_balances_no_truncate BEFORE TRUNCATE ON public.bank_statement_balances FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.bank_statement_balances ENABLE ALWAYS TRIGGER bank_statement_balances_no_truncate;--> statement-breakpoint
CREATE TRIGGER bank_statement_balances_append_only BEFORE UPDATE OR DELETE ON public.bank_statement_balances FOR EACH ROW EXECUTE FUNCTION public.subledger_append_only();--> statement-breakpoint
ALTER TABLE public.bank_statement_balances ENABLE ALWAYS TRIGGER bank_statement_balances_append_only;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.cash_shift_handovers', 'tenant-ledger', 'cashier', '{owner,finance,auditor,manager,fo_cashier}', 'cash_shift_hand_over (src/modules/accounting/cash)', 'the branch of the shift; a cashier reads its own shifts'),
  ('public.cash_moves', 'tenant-ledger', 'accounting', '{owner,finance,auditor,manager}', 'cash definers (src/modules/accounting/cash)', 'the branch of the drawer or petty cash'),
  ('public.petty_cash_counts', 'tenant-ledger', 'accounting', '{owner,finance,auditor,manager}', 'petty_cash_count (src/modules/accounting/cash)', 'the branch of the petty cash'),
  ('public.bank_accounts', 'tenant-ledger', 'accounting', '{owner,finance,auditor}', 'bank definers (src/modules/accounting/cash)', 'the clinic, no branch'),
  ('public.bank_statement_balances', 'tenant-ledger', 'accounting', '{owner,finance,auditor}', 'bank definers (src/modules/accounting/cash)', 'the clinic, no branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.cash_shift_handovers', 'money_total'), ('public.cash_moves', 'money_total'), ('public.petty_cash_counts', 'money_total'), ('public.bank_accounts', 'money_total'), ('public.bank_statement_balances', 'money_total');--> statement-breakpoint
INSERT INTO public.approval_types (key, label, requester_roles, approver_roles, owner_self) VALUES
  ('petty_cash_variance', 'Selisih kas kecil', '{manager,owner,finance}', '{owner,manager}', false);--> statement-breakpoint
-- ── the rule, the map, the accounts ──
CREATE OR REPLACE FUNCTION public.ledger_rule_since(p_rule text)
 RETURNS date
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE WHEN p_rule IN ('deposit_forfeit_net','supplier_credit','balance_branches','commission_split','cash_drawer') THEN DATE '2026-12-24' END
$function$
;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_map_version()
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$ SELECT 'draft-11-2026-12-24-p13'::text $function$
;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_seed_accounts(p_tenant uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  INSERT INTO public.ledger_accounts (tenant_id, key, label, class, system)
  SELECT p_tenant, x.k, x.l, x.c, 'system' FROM (VALUES
    ('cash_shift', 'Kas (shift)', 'asset'), ('petty_cash', 'Kas kecil', 'asset'), ('cash_transit', 'Uang dalam perjalanan ke bank', 'asset'), ('bank', 'Bank', 'asset'),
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
$function$
;--> statement-breakpoint
SELECT public.ledger_seed_accounts(t.id) FROM public.tenants t;--> statement-breakpoint
-- where cash that is not patient money comes from: the drawer before the start date, petty cash since (rulebook 86)
CREATE FUNCTION public.ledger_cash_out(p_method text, p_day date) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_method = 'cash' AND p_day >= public.ledger_rule_since('cash_drawer') THEN 'petty_cash' ELSE public.ledger_tender(p_method) END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_cash_out(text, date) FROM PUBLIC;--> statement-breakpoint
-- the cash account an earlier journal used: what is taken back returns there
CREATE FUNCTION public.ledger_paid_from(p_tenant uuid, p_key text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT a.key FROM public.journal_entries j JOIN public.journal_lines l ON l.tenant_id = j.tenant_id AND l.entry_id = j.id JOIN public.ledger_accounts a ON a.tenant_id = l.tenant_id AND a.id = l.account_id
   WHERE j.tenant_id = p_tenant AND j.posting_key = p_key AND l.credit > 0 AND a.key IN ('cash_shift','petty_cash','bank') LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_paid_from(uuid, text) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_rule_expense(p_tenant uuid, p_expense uuid, p_reversed boolean, p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  e public.expenses;
  v_credit text;
  v_id uuid;
BEGIN
  SELECT * INTO e FROM public.expenses x WHERE x.tenant_id = p_tenant AND x.id = p_expense;
  IF e.id IS NULL OR p_reversed AND e.state <> 'reversed' THEN
    RETURN NULL;
  END IF;
  v_credit := CASE e.funding WHEN 'unpaid' THEN 'accounts_payable' ELSE public.ledger_cash_out(e.funding, e.business_date) END; -- P13: 'cash' is petty cash from the start date
  -- the recognition posts from the fact whichever event is consumed first
  v_id := public.ledger_post(p_tenant, 'auto', 'expense:' || e.id, 'ExpenseRecorded', 'expense', e.id, CASE WHEN NOT p_reversed THEN p_event END, e.business_date,
    jsonb_build_array(public.jl('branch_expense', e.branch_id, e.amount, 0), public.jl(v_credit, e.branch_id, 0, e.amount)), NULL, NULL, NULL);
  IF NOT p_reversed THEN
    RETURN v_id;
  END IF;
  v_credit := coalesce(public.ledger_paid_from(p_tenant, 'expense:' || e.id), v_credit);
  RETURN public.ledger_post(p_tenant, 'reversal', 'expense_reversed:' || e.id, 'ExpenseReversed', 'expense', e.id, p_event,
    public.tax_local_date(p_tenant, e.reversed_at, e.branch_id),
    jsonb_build_array(public.jl(v_credit, e.branch_id, e.amount, 0), public.jl('branch_expense', e.branch_id, 0, e.amount)), 'Biaya dibatalkan', NULL,
    (SELECT j.id FROM public.journal_entries j WHERE j.tenant_id = p_tenant AND j.posting_key = 'expense:' || e.id));
END
$function$
;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_rule_supplier_payment(p_tenant uuid, p_payment uuid, p_invoice uuid, p_reversed boolean, p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  pm public.supplier_payments;
  x public.supplier_payment_allocations;
  v_last uuid;
  v_id uuid;
  v_paid text;
BEGIN
  SELECT * INTO pm FROM public.supplier_payments y WHERE y.tenant_id = p_tenant AND y.id = p_payment;
  IF pm.id IS NULL THEN
    RETURN NULL;
  END IF;
  v_paid := public.ledger_cash_out(pm.method, public.tax_local_date(p_tenant, pm.recorded_at, pm.branch_id)); -- P13: one place for the whole payment
  FOR x IN SELECT * FROM public.supplier_payment_allocations y WHERE y.tenant_id = p_tenant AND y.payment_id = pm.id
             AND (p_invoice IS NULL OR y.invoice_id = p_invoice) ORDER BY y.allocated_at, y.id LOOP
    -- each allocation posts from the fact whichever event is consumed first
    v_id := public.ledger_post(p_tenant, 'auto', 'supplier_payment_allocated:' || x.id, 'SupplierPaymentAllocated', 'supplier_payment_allocation', x.id,
      CASE WHEN NOT p_reversed THEN p_event END, public.tax_local_date(p_tenant, x.allocated_at, x.branch_id),
      jsonb_build_array(public.jl('accounts_payable', x.branch_id, x.amount, 0), public.jl(v_paid, x.branch_id, 0, x.amount)), NULL, NULL, NULL);
    IF NOT p_reversed THEN
      v_last := coalesce(v_id, v_last);
    ELSIF x.reversed THEN
      v_last := coalesce(public.ledger_post(p_tenant, 'reversal', 'supplier_payment_reversed:' || x.id, 'SupplierPaymentReversed', 'supplier_payment_allocation', x.id, p_event,
        public.tax_local_date(p_tenant, pm.reversed_at, x.branch_id),
        jsonb_build_array(public.jl(coalesce(public.ledger_paid_from(p_tenant, 'supplier_payment_allocated:' || x.id), v_paid), x.branch_id, x.amount, 0), public.jl('accounts_payable', x.branch_id, 0, x.amount)), 'Pembayaran pemasok dibatalkan', NULL,
        (SELECT j.id FROM public.journal_entries j WHERE j.tenant_id = p_tenant AND j.posting_key = 'supplier_payment_allocated:' || x.id)), v_last);
    END IF;
  END LOOP;
  RETURN v_last;
END
$function$
;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_rule_commission(p_tenant uuid, p_kind text, p_id uuid, p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
         (3, public.jl(public.ledger_cash_out(b.paid_method, public.tax_local_date(p_tenant, b.paid_at, NULL)), s.branch_id, 0, s.money::bigint)),
         (4, public.jl('inter_branch_clearing', s.branch_id, greatest(-s.between_branches, 0)::bigint, greatest(s.between_branches, 0)::bigint))) q(n, j)
       ORDER BY s.branch_id, q.n) k;
    IF v IS NULL THEN RETURN NULL; END IF;
    RETURN public.ledger_post(p_tenant, 'auto', 'commission_paid:' || b.id, 'CommissionPaid', 'payout_batch', b.id, p_event,
      public.tax_local_date(p_tenant, b.paid_at, NULL), v, NULL, NULL, NULL);
  END IF;
  RETURN NULL;
END
$function$
;--> statement-breakpoint
CREATE FUNCTION public.ledger_rule_cash_move(p_tenant uuid, p_move uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  m public.cash_moves;
BEGIN
  SELECT * INTO m FROM public.cash_moves x WHERE x.tenant_id = p_tenant AND x.id = p_move;
  IF m.id IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN public.ledger_post(p_tenant, CASE WHEN m.reversal_of IS NULL THEN 'auto' ELSE 'reversal' END, 'cash_move:' || m.id, 'CashMoved', 'cash_move', m.id, p_event, m.moved_on,
    jsonb_build_array(public.jl(CASE m.to_place WHEN 'drawer' THEN 'cash_shift' WHEN 'transit' THEN 'cash_transit' ELSE m.to_place END, m.branch_id, m.amount, 0),
                      public.jl(CASE m.from_place WHEN 'drawer' THEN 'cash_shift' WHEN 'transit' THEN 'cash_transit' ELSE m.from_place END, m.branch_id, 0, m.amount)),
    CASE WHEN m.reversal_of IS NOT NULL THEN 'Pemindahan kas dibatalkan' END, NULL,
    (SELECT j.id FROM public.journal_entries j WHERE j.tenant_id = p_tenant AND j.posting_key = 'cash_move:' || m.reversal_of));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_cash_move(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- an approved difference: a shortage is a cost of the branch, a surplus other income (rulebook 85); one entry per shift, whatever was counted before
CREATE FUNCTION public.ledger_rule_cash_difference(p_tenant uuid, p_kind text, p_count uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v record;
BEGIN
  IF p_kind = 'cash_shift_count' THEN
    SELECT 'cash_shift' AS account, 'cash_difference:' || c.shift_id AS key, c.branch_id, public.tax_local_date(c.tenant_id, s.closed_at, c.branch_id) AS day, c.counted_cash - c.expected_cash AS diff
      INTO v FROM public.cash_shift_counts c JOIN public.cash_shifts s ON s.tenant_id = c.tenant_id AND s.id = c.shift_id
      JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id AND ap.state = 'approved'
     WHERE c.tenant_id = p_tenant AND c.id = p_count;
  ELSE
    SELECT 'petty_cash' AS account, 'petty_cash_difference:' || c.id AS key, c.branch_id, public.tax_local_date(c.tenant_id, c.counted_at, c.branch_id) AS day, c.counted - c.book AS diff
      INTO v FROM public.petty_cash_counts c WHERE c.tenant_id = p_tenant AND c.id = p_count AND c.state = 'approved';
  END IF;
  IF v.key IS NULL OR v.diff = 0 OR (v.day >= public.ledger_rule_since('cash_drawer')) IS NOT TRUE THEN
    RETURN NULL;
  END IF;
  RETURN public.ledger_post(p_tenant, 'auto', v.key, 'CashDifferenceApproved', p_kind, p_count, p_event, v.day,
    CASE WHEN v.diff < 0 THEN jsonb_build_array(public.jl('branch_expense', v.branch_id, -v.diff, 0), public.jl(v.account, v.branch_id, 0, -v.diff))
         ELSE jsonb_build_array(public.jl(v.account, v.branch_id, v.diff, 0), public.jl('other_income', v.branch_id, 0, v.diff)) END,
    CASE WHEN p_kind = 'cash_shift_count' THEN 'Selisih kas shift' ELSE 'Selisih kas kecil' END, NULL, NULL);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_cash_difference(uuid, text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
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
$function$
;--> statement-breakpoint
UPDATE public.event_consumers SET event_types = (SELECT array_agg(DISTINCT x) FROM unnest(event_types || ARRAY['CashMoved','ApprovalDecided']) AS x) WHERE name = 'ledger.posting';--> statement-breakpoint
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
SELECT 'cash_bank', 'commission_paid', p.on_day, p.paid_at, p.branch_id, CASE WHEN p.paid_method = 'cash' THEN CASE WHEN p.on_day >= v_drawer THEN 'petty_cash' ELSE 'cash' END ELSE 'bank' END, -sum(p.money)::bigint, 'payout_batch', p.batch_id, NULL, NULL, false
  FROM pay p WHERE g_cash GROUP BY p.batch_id, p.on_day, p.paid_at, p.paid_method, p.branch_id HAVING sum(p.money) > 0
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
$function$
;--> statement-breakpoint
-- ── the shift: what was left, what the next one starts with ──
-- the drawer money that waits for the next shift: of this cashier's last shift, else of the only other shift that left some; `added` came from petty cash since
CREATE FUNCTION public.cash_float_waiting(p_tenant uuid, p_branch uuid, p_staff uuid, OUT handover_id uuid, OUT left_amount bigint, OUT added bigint, OUT from_staff uuid) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  WITH w AS (
    SELECT h.id, h.float_left, h.handed_at, s.cashier_id FROM public.cash_shift_handovers h JOIN public.cash_shifts s ON s.tenant_id = h.tenant_id AND s.id = h.shift_id
     WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch AND h.into_shift_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.cash_shifts x WHERE x.tenant_id = h.tenant_id AND x.float_from = h.id)
       AND NOT EXISTS (SELECT 1 FROM public.cash_shifts x WHERE x.tenant_id = s.tenant_id AND x.branch_id = s.branch_id AND x.cashier_id = s.cashier_id AND x.id <> s.id AND x.opened_at >= s.closed_at))
  SELECT w.id, w.float_left, w.cashier_id,
         coalesce((SELECT sum(CASE WHEN m.reversal_of IS NULL THEN m.amount ELSE -m.amount END) FROM public.cash_moves m
                    WHERE m.tenant_id = p_tenant AND m.branch_id = p_branch AND m.recorded_at > w.handed_at AND (m.from_place, m.to_place) IN (('petty_cash','drawer'),('drawer','petty_cash')) AND m.shift_id IS NULL), 0)
    INTO handover_id, left_amount, from_staff, added
    FROM w WHERE w.cashier_id = p_staff OR (SELECT count(*) FROM w) = 1 ORDER BY w.cashier_id = p_staff DESC, w.handed_at DESC LIMIT 1;
  added := greatest(coalesce(added, 0), -coalesce(left_amount, 0));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_float_waiting(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_shift_for(p_tenant uuid, p_branch uuid, p_staff uuid, p_role text, p_at timestamp with time zone, p_auto boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_id uuid;
  w record;
BEGIN
  SELECT s.id INTO v_id FROM public.cash_shifts s
   WHERE s.tenant_id = p_tenant AND s.branch_id = p_branch AND s.cashier_id = p_staff AND s.state = 'open';
  IF v_id IS NULL AND p_auto THEN
    SELECT * INTO w FROM public.cash_float_waiting(p_tenant, p_branch, p_staff); -- P13
    INSERT INTO public.cash_shifts (tenant_id, branch_id, cashier_id, cashier_role, state, opening_float, auto_opened, open_key, opened_by, opened_as, opened_at, float_from)
    VALUES (p_tenant, p_branch, p_staff, p_role, 'open', coalesce(w.left_amount + w.added, 0), true, 'auto-' || replace(public.uuid_generate_v7()::text, '-', ''), p_staff, p_role, p_at, w.handover_id)
    RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END
$function$
;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_shift_open(p_key text, p_branch uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  v_branch uuid;
  v_id uuid;
BEGIN
  SELECT x.id INTO v_id FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.open_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  v_branch := coalesce(a.branch_id, p_branch);
  IF a.branch_id IS NOT NULL AND p_branch IS NOT NULL AND p_branch <> a.branch_id
     OR v_branch IS NULL OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'opening_float' <> '{}'::jsonb OR jsonb_typeof(p -> 'opening_float') IS DISTINCT FROM 'number'
     OR (p ->> 'opening_float') !~ '^\d{1,10}$' OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: opening_float' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.branch_id = v_branch AND x.cashier_id = a.staff_id AND x.state = 'open') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: shift_open' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.cash_shifts (tenant_id, branch_id, cashier_id, cashier_role, state, opening_float, auto_opened, open_key, opened_by, opened_as, opened_at, float_from)
  VALUES (a.tenant_id, v_branch, a.staff_id, a.role, 'open', (p ->> 'opening_float')::bigint, false, p_key, a.staff_id, a.role, clock_timestamp(),
          (SELECT w.handover_id FROM public.cash_float_waiting(a.tenant_id, v_branch, a.staff_id) w)) -- P13
  RETURNING id INTO v_id;
  PERFORM public.audit_append('money_correction', 'cash_shift', v_id, 'success', 'cash_shift_opened');
  RETURN v_id;
END
$function$
;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_shifts_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'cash shifts are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'open' OR NEW.closed_at IS NOT NULL OR NEW.settled_at IS NOT NULL THEN
      RAISE EXCEPTION 'a shift opens open' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.cashier_id, NEW.cashier_role, NEW.opening_float, NEW.auto_opened, NEW.open_key, NEW.opened_by, NEW.opened_as, NEW.opened_at, NEW.float_from)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.cashier_id, OLD.cashier_role, OLD.opening_float, OLD.auto_opened, OLD.open_key, OLD.opened_by, OLD.opened_as, OLD.opened_at, OLD.float_from)
     OR NOT (OLD.state = 'open' AND NEW.state IN ('pending_approval','recount','closed') -- 0197: recount after a first count with a difference
             OR OLD.state = 'pending_approval' AND NEW.state IN ('closed','recount')
             OR OLD.state = 'recount' AND NEW.state IN ('pending_approval','closed'))
     OR OLD.closed_at IS NOT NULL AND NEW.closed_at IS DISTINCT FROM OLD.closed_at THEN
    RAISE EXCEPTION 'a shift keeps its identity and moves forward only' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$

;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_shift_expected(p_tenant uuid, p_shift uuid, OUT method text, OUT payments integer, OUT received bigint, OUT paid_out bigint, OUT expected bigint)
 RETURNS SETOF record
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH s AS (SELECT * FROM public.cash_shifts x WHERE x.tenant_id = p_tenant AND x.id = p_shift),
  recv AS (
    SELECT y.method, count(*)::integer AS n, sum(y.amount)::bigint AS amt FROM public.payments y
     WHERE y.tenant_id = p_tenant AND y.shift_id = p_shift AND NOT y.is_simulated GROUP BY y.method),
  outs AS (
    SELECT coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.shift_id = p_shift), 0)
         + coalesce((SELECT sum(coalesce(r.paid_cash, r.amount)) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.shift_id = p_shift), 0) AS amt),
  methods AS (SELECT 'cash'::text AS m UNION SELECT recv.method FROM recv)
  SELECT m.m, coalesce(recv.n, 0), coalesce(recv.amt, 0)::bigint,
         CASE WHEN m.m = 'cash' THEN (SELECT amt FROM outs)::bigint ELSE 0::bigint END,
         CASE WHEN m.m = 'cash' THEN (SELECT s.opening_float FROM s)
           + coalesce((SELECT h.float_left FROM public.cash_shift_handovers h WHERE h.tenant_id = p_tenant AND h.into_shift_id = p_shift), 0) -- P13: left in the drawer after this shift had opened by itself
           + coalesce(recv.amt, 0) - (SELECT amt FROM outs) ELSE coalesce(recv.amt, 0) END::bigint
    FROM methods m LEFT JOIN recv ON recv.method = m.m
   ORDER BY m.m
$function$
;--> statement-breakpoint
-- the amount a rejected count must keep: the money was handed over, or that cashier's next shift opened (rulebook 38); NULL = count again
CREATE FUNCTION public.cash_shift_explain_only(p_tenant uuid, p_shift uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.counted_cash FROM public.cash_shifts s
    JOIN LATERAL (SELECT x.* FROM public.cash_shift_counts x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id ORDER BY x.seq DESC LIMIT 1) c ON true
    JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id AND ap.state = 'rejected'
   WHERE s.tenant_id = p_tenant AND s.id = p_shift AND s.state = 'recount'
     AND (EXISTS (SELECT 1 FROM public.cash_shift_handovers h WHERE h.tenant_id = s.tenant_id AND h.shift_id = s.id)
          OR EXISTS (SELECT 1 FROM public.cash_shifts x WHERE x.tenant_id = s.tenant_id AND x.branch_id = s.branch_id AND x.cashier_id = s.cashier_id AND x.id <> s.id AND x.opened_at >= s.closed_at))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_shift_explain_only(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cash_shift_submit(p_key text, p_shift uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  s public.cash_shifts;
  v_at timestamptz := clock_timestamp();
  v_count uuid;
  v_seq integer;
  v_exp bigint;
  v_counted bigint;
  v_amount bigint; -- the difference a reviewer decides
  v_threshold bigint;
  v_approval uuid;
  v_first boolean;
  v_reason text;
BEGIN
  SELECT x.id INTO v_count FROM public.cash_shift_counts x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_count IS NOT NULL THEN
    RETURN v_count;
  END IF;
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift FOR UPDATE;
  IF s.id IS NULL OR NOT public.cash_shift_readable(s.tenant_id, s.branch_id, s.cashier_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT (s.cashier_id = a.staff_id OR a.role = 'manager' AND a.branch_id = s.branch_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the cashier or a manager of the branch counts this shift' USING ERRCODE = '42501';
  END IF;
  v_first := s.state = 'open';
  IF s.state = 'pending_approval' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: shift_pending' USING ERRCODE = '55000';
  ELSIF s.state = 'closed' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: shift_closed' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'counted_cash' - 'reason' - 'first' <> '{}'::jsonb OR jsonb_typeof(p -> 'counted_cash') IS DISTINCT FROM 'number'
     OR (p ->> 'counted_cash') !~ '^\d{1,12}$' OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: counted_cash' USING ERRCODE = '22023';
  END IF;
  IF p ? 'first' AND (p -> 'first') <> 'true'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: first' USING ERRCODE = '22023';
  END IF;
  -- 0197: a count typed blind (first) is never taken as a correction of a count already stored by someone else or in another tab.
  IF p ? 'first' AND NOT v_first THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: shift_counted' USING ERRCODE = '55000';
  END IF;
  v_counted := (p ->> 'counted_cash')::bigint;
  v_reason := NULLIF(btrim(coalesce(p ->> 'reason', '')), '');
  IF v_counted <> public.cash_shift_explain_only(s.tenant_id, s.id) THEN -- P13
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: explain_only' USING ERRCODE = '55000';
  END IF;
  SELECT e.expected INTO v_exp FROM public.cash_shift_expected(s.tenant_id, s.id) e WHERE e.method = 'cash';
  v_amount := greatest(abs(v_counted - v_exp), coalesce(public.cash_shift_undecided(s.tenant_id, s.id), 0));
  -- 0197: the shape of a reason is checked whether or not the count differs, and a missing reason refuses a correction only. A refusal
  -- that depended on the difference would tell the cashier, before any count is stored, that the typed amount is wrong.
  IF length(v_reason) NOT BETWEEN 3 AND 500 OR v_reason IS NULL AND v_amount > 0 AND NOT v_first THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  v_threshold := (public.setting_value_at('SET-13', s.branch_id, v_at) #>> '{}')::bigint;
  v_seq := coalesce((SELECT max(c.seq) FROM public.cash_shift_counts c WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id), 0) + 1;
  v_count := public.uuid_generate_v7();
  IF v_amount > 0 AND v_reason IS NOT NULL THEN
    v_approval := public.approval_request('cash_shift_variance', 'cash_shift_count', v_count, v_reason, s.branch_id, v_amount);
  END IF;
  INSERT INTO public.cash_shift_counts (id, tenant_id, branch_id, shift_id, seq, counted_cash, expected_cash, reason, threshold, approval_id,
                                        command_key, counted_by, counted_as, counted_at)
  VALUES (v_count, s.tenant_id, s.branch_id, s.id, v_seq, v_counted, v_exp, v_reason, v_threshold, v_approval,
          p_key, a.staff_id, a.role, v_at);
  INSERT INTO public.cash_shift_count_lines (tenant_id, branch_id, count_id, method, payments, received, paid_out, expected, counted)
  SELECT s.tenant_id, s.branch_id, v_count, e.method, e.payments, e.received, e.paid_out, e.expected, CASE WHEN e.method = 'cash' THEN v_counted END
    FROM public.cash_shift_expected(s.tenant_id, s.id) e;
  -- 0197: a first count with a difference and no reason leaves the shift in recount: later payments open the next shift, the expectation
  -- is shown, and the shift closes once a reviewer approved the count that follows it.
  UPDATE public.cash_shifts SET state = CASE WHEN v_amount = 0 THEN 'closed' WHEN v_approval IS NULL THEN 'recount' ELSE 'pending_approval' END,
         closed_at = coalesce(closed_at, v_at), settled_at = CASE WHEN v_amount = 0 THEN v_at END
   WHERE tenant_id = s.tenant_id AND id = s.id;
  IF v_first THEN
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (s.branch_id, 'ShiftClosed', 'cash_shift', s.id, jsonb_build_object('shift_id', s.id, 'count_id', v_count,
            'variance', v_counted <> v_exp, 'escalated', abs(v_counted - v_exp) > v_threshold));
  END IF;
  PERFORM public.audit_append('money_correction', 'cash_shift', s.id, 'success', 'cash_shift_counted');
  RETURN v_count;
END
$function$
;--> statement-breakpoint
CREATE FUNCTION public.cash_move_add(p_tenant uuid, p_branch uuid, p_from text, p_to text, p_amount bigint, p_day date, p_shift uuid, p_reversal uuid, p jsonb, p_content bytea, p_key text, p_staff uuid, p_role text) RETURNS uuid
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.cash_moves (tenant_id, branch_id, from_place, to_place, amount, moved_on, shift_id, reversal_of, reference, note, receipt_file_name, receipt_media_type, receipt_size, receipt_sha256,
                                 receipt_content, command_key, recorded_by, recorded_as)
  VALUES (p_tenant, p_branch, p_from, p_to, p_amount, p_day, p_shift, p_reversal, NULLIF(btrim(p ->> 'reference'), ''), NULLIF(btrim(p ->> 'note'), ''), p ->> 'receipt_file_name', p ->> 'receipt_media_type',
          (p ->> 'receipt_size')::integer, p ->> 'receipt_sha256', p_content, p_key, p_staff, p_role)
  RETURNING id INTO v_id;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (p_tenant, p_branch, 'CashMoved', 'cash_move', v_id, jsonb_build_object('move_id', v_id));
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_move_add(uuid, uuid, text, text, bigint, date, uuid, uuid, jsonb, bytea, text, uuid, text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.cash_receivers(p_tenant uuid, p_branch uuid) RETURNS TABLE(id uuid, name text, roles text[])
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT s.id, s.display_name, array_agg(DISTINCT r.role ORDER BY r.role) FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
    JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id
   WHERE s.tenant_id = p_tenant AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
     AND (r.role IN ('owner','finance') OR r.role IN ('manager','fo_cashier')
          AND EXISTS (SELECT 1 FROM public.staff_branches b WHERE b.tenant_id = s.tenant_id AND b.staff_role_id = r.id AND b.branch_id = p_branch))
   GROUP BY s.id, s.display_name
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_receivers(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.cash_shift_hand_over(p_key text, p_shift uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  s public.cash_shifts;
  c public.cash_shift_counts;
  h public.cash_shift_handovers;
  v_bank bigint; v_petty bigint; v_to uuid; v_note text; v_id uuid; v_day date; v_into uuid;
BEGIN
  IF a.role = 'finance' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the cashier, a manager of the branch or the owner divides the cash' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift FOR UPDATE;
  IF s.id IS NULL OR NOT public.cash_shift_readable(s.tenant_id, s.branch_id, s.cashier_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'to_bank' - 'to_petty' - 'received_by' - 'note' - 'counted_again' <> '{}'::jsonb OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,120}$'
     OR coalesce(p ->> 'to_bank', '') !~ '^[0-9]{1,12}$' OR coalesce(p ->> 'to_petty', '') !~ '^[0-9]{1,12}$' OR p ? 'counted_again' AND (p ->> 'counted_again') !~ '^[0-9]{1,12}$'
     OR p ? 'received_by' AND (p ->> 'received_by') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: amounts' USING ERRCODE = '22023';
  END IF;
  v_bank := (p ->> 'to_bank')::bigint; v_petty := (p ->> 'to_petty')::bigint; v_to := (p ->> 'received_by')::uuid; v_note := NULLIF(btrim(coalesce(p ->> 'note', '')), '');
  SELECT * INTO h FROM public.cash_shift_handovers x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF h.id IS NOT NULL THEN
    IF (h.shift_id, h.to_bank, h.to_petty, h.received_by, h.note) IS DISTINCT FROM (s.id, v_bank, v_petty, v_to, v_note) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a hand-over with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN h.id;
  END IF;
  IF EXISTS (SELECT 1 FROM public.cash_shift_handovers x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: handed_over' USING ERRCODE = '55000';
  END IF;
  IF s.state NOT IN ('closed','pending_approval') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_counted' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO c FROM public.cash_shift_counts x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id ORDER BY x.seq DESC LIMIT 1;
  -- a difference above the limit is counted by a second person before the cash is divided (rulebook 38)
  IF abs(c.counted_cash - c.expected_cash) > c.threshold THEN
    IF c.counted_by = a.staff_id THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: second_person' USING ERRCODE = '42501';
    ELSIF NOT p ? 'counted_again' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: counted_again' USING ERRCODE = '22023';
    ELSIF (p ->> 'counted_again')::bigint <> c.counted_cash THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: second_count_differs' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF v_bank + v_petty > c.counted_cash THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: above_count' USING ERRCODE = '22023';
  END IF;
  IF v_bank + v_petty > 0 AND v_to IS NULL OR v_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.cash_receivers(s.tenant_id, s.branch_id) r WHERE r.id = v_to) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: received_by' USING ERRCODE = '22023';
  END IF;
  IF length(v_note) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  -- that cashier's next shift opened by itself before the money was divided: what stays in the drawer belongs to it
  SELECT x.id INTO v_into FROM public.cash_shifts x WHERE x.tenant_id = s.tenant_id AND x.branch_id = s.branch_id AND x.cashier_id = s.cashier_id AND x.state = 'open' AND x.auto_opened AND x.float_from IS NULL
     AND x.id <> s.id AND x.opened_at >= s.closed_at AND NOT EXISTS (SELECT 1 FROM public.cash_shift_handovers y WHERE y.tenant_id = x.tenant_id AND y.into_shift_id = x.id);
  INSERT INTO public.cash_shift_handovers (tenant_id, branch_id, shift_id, count_id, counted, float_left, to_bank, to_petty, received_by, into_shift_id, note, command_key, handed_by, handed_as)
  VALUES (s.tenant_id, s.branch_id, s.id, c.id, c.counted_cash, c.counted_cash - v_bank - v_petty, v_bank, v_petty, v_to, v_into, v_note, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  v_day := public.safety_today(s.tenant_id, s.branch_id);
  IF v_bank > 0 THEN
    PERFORM public.cash_move_add(s.tenant_id, s.branch_id, 'drawer', 'transit', v_bank, v_day, s.id, NULL, '{}'::jsonb, NULL, p_key || ':bank', a.staff_id, a.role);
  END IF;
  IF v_petty > 0 THEN
    PERFORM public.cash_move_add(s.tenant_id, s.branch_id, 'drawer', 'petty_cash', v_petty, v_day, s.id, NULL, '{}'::jsonb, NULL, p_key || ':petty', a.staff_id, a.role);
  END IF;
  PERFORM public.audit_append('money_correction', 'cash_shift', s.id, 'success', 'cash_shift_handed_over');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_shift_hand_over(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cash_shift_hand_over(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint
-- the cash of one shift around its count: where it went, what the next one starts with, and the DPs that are decided tomorrow (rulebook 44)
CREATE FUNCTION public.cash_shift_cash(p_shift uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  s public.cash_shifts;
  c public.cash_shift_counts;
  f public.cash_shift_handovers;
  v_added bigint;
  v_can boolean;
BEGIN
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) AND (a.role <> 'fo_cashier' OR x.cashier_id = a.staff_id);
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO c FROM public.cash_shift_counts x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id ORDER BY x.seq DESC LIMIT 1;
  SELECT * INTO f FROM public.cash_shift_handovers x WHERE x.tenant_id = s.tenant_id AND x.id = s.float_from;
  v_added := coalesce((SELECT sum(CASE WHEN m.reversal_of IS NULL THEN m.amount ELSE -m.amount END) FROM public.cash_moves m
                        WHERE f.id IS NOT NULL AND m.tenant_id = s.tenant_id AND m.branch_id = s.branch_id AND m.recorded_at > f.handed_at AND m.recorded_at <= s.opened_at
                          AND (m.from_place, m.to_place) IN (('petty_cash','drawer'),('drawer','petty_cash')) AND m.shift_id IS NULL), 0);
  v_can := s.state IN ('closed','pending_approval') AND (s.cashier_id = a.staff_id AND a.role <> 'finance' OR a.role IN ('manager','owner'))
           AND NOT EXISTS (SELECT 1 FROM public.cash_shift_handovers x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id);
  RETURN jsonb_build_object('counted', CASE WHEN s.state IN ('closed','pending_approval') THEN c.counted_cash END, 'can_hand_over', v_can,
    'needs_second', coalesce(v_can AND abs(c.counted_cash - c.expected_cash) > c.threshold, false), 'counted_by_me', coalesce(c.counted_by = a.staff_id, false),
    'explain_only', public.cash_shift_explain_only(s.tenant_id, s.id),
    'handover', (SELECT jsonb_build_object('float_left', h.float_left, 'to_bank', h.to_bank, 'to_petty', h.to_petty, 'note', CASE WHEN a.role = 'auditor' THEN NULL ELSE h.note END, 'handed_at', h.handed_at,
                          'handed_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = h.tenant_id AND st.id = h.handed_by),
                          'received_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = h.tenant_id AND st.id = h.received_by))
                   FROM public.cash_shift_handovers h WHERE h.tenant_id = s.tenant_id AND h.shift_id = s.id),
    'float', CASE WHEN f.id IS NOT NULL THEN jsonb_build_object('left', f.float_left, 'added', v_added, 'opening', s.opening_float, 'difference', s.opening_float - f.float_left - v_added,
                          'from_shift', CASE WHEN public.cash_shift_readable(s.tenant_id, s.branch_id, (SELECT x.cashier_id FROM public.cash_shifts x WHERE x.tenant_id = s.tenant_id AND x.id = f.shift_id)) THEN f.shift_id END,
                          'from_cashier', (SELECT st.display_name FROM public.cash_shifts x JOIN public.staff st ON st.tenant_id = x.tenant_id AND st.id = x.cashier_id WHERE x.tenant_id = s.tenant_id AND x.id = f.shift_id)) END,
    'late_float', coalesce((SELECT h.float_left FROM public.cash_shift_handovers h WHERE h.tenant_id = s.tenant_id AND h.into_shift_id = s.id), 0),
    'receivers', CASE WHEN v_can THEN (SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY r.name, r.id) FROM public.cash_receivers(s.tenant_id, s.branch_id) r) ELSE '[]'::jsonb END,
    'dp_tomorrow', CASE WHEN s.state = 'closed' THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(jsonb_build_object('patient', public.kasir_patient_json(d.tenant_id, d.patient_id, a.role = 'auditor'), 'starts_at', ap.starts_at, 'amount', d.amount) ORDER BY ap.starts_at, d.id)
        FROM public.booking_deposits d JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
       WHERE d.tenant_id = s.tenant_id AND d.branch_id = s.branch_id AND d.state = 'held' AND ap.state IN ('booked','confirmed','no_show') AND ap.starts_at < clock_timestamp()
         AND ap.starts_at > clock_timestamp() - interval '2 days'
         AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = ap.tenant_id AND v.appointment_id = ap.id)), '[]'::jsonb) END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_shift_cash(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cash_shift_cash(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.cash_shift_float(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', b.id, 'left', w.left_amount, 'added', w.added, 'from_cashier', st.display_name) ORDER BY b.name, b.id)
    FROM public.branches b CROSS JOIN LATERAL public.cash_float_waiting(b.tenant_id, b.id, a.staff_id) w LEFT JOIN public.staff st ON st.tenant_id = b.tenant_id AND st.id = w.from_staff
   WHERE b.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR b.id = a.branch_id) AND w.handover_id IS NOT NULL), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_shift_float(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cash_shift_float(uuid) TO clinic_app;--> statement-breakpoint
-- ── petty cash per branch ──
CREATE FUNCTION public.cash_office(p_branch uuid, p_write boolean, OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid) RETURNS record
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_write THEN
    SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.kasir_actor() a;
  ELSE
    SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.kasir_reader(NULL) a;
  END IF;
  IF role = 'fo_cashier' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not use petty cash' USING ERRCODE = '42501';
  END IF;
  IF p_branch IS NOT NULL AND branch_id IS DISTINCT FROM p_branch AND (branch_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = cash_office.tenant_id AND b.id = p_branch))
     OR p_write AND coalesce(branch_id, p_branch) IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  branch_id := coalesce(branch_id, p_branch);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_office(uuid, boolean) FROM PUBLIC;--> statement-breakpoint
-- lazy: reads the clinic's whole cash list; when that grows slow, keep a running balance per count
CREATE FUNCTION public.petty_cash_book(p_tenant uuid, p_branch uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.counted + coalesce((SELECT sum(m.amount) FROM public.subledger_movements(p_tenant, ARRAY['cash_bank']) m
                               WHERE m.ledger = 'cash_bank' AND m.dim = 'petty_cash' AND m.branch_id = p_branch AND m.at > c.counted_at), 0)::bigint
    FROM public.petty_cash_counts c WHERE c.tenant_id = p_tenant AND c.branch_id = p_branch AND c.state = 'start'
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.petty_cash_book(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.cash_transit_open(p_tenant uuid, p_branch uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(CASE WHEN m.to_place = 'transit' THEN m.amount ELSE -m.amount END), 0)::bigint FROM public.cash_moves m
   WHERE m.tenant_id = p_tenant AND m.branch_id = p_branch AND 'transit' IN (m.from_place, m.to_place)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_transit_open(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.cash_move_record(p_key text, p_branch uuid, p jsonb, p_content bytea DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.cash_office(p_branch, true);
  m public.cash_moves;
  v_from text; v_to text; v_amount bigint; v_day date; v_ref text;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'kind' - 'amount' - 'date' - 'reference' - 'note' - 'receipt_file_name' - 'receipt_media_type' - 'receipt_size' - 'receipt_sha256' <> '{}'::jsonb
     OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,120}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: move' USING ERRCODE = '22023';
  END IF;
  SELECT x.f, x.t INTO v_from, v_to FROM (VALUES ('fill','bank','petty_cash'), ('fill_transit','transit','petty_cash'), ('drawer','petty_cash','drawer'), ('deposit','transit','bank'), ('return','petty_cash','bank')) x(k, f, t)
   WHERE x.k = p ->> 'kind';
  IF v_from IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9][0-9]{0,11}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: amount' USING ERRCODE = '22023';
  END IF;
  v_amount := (p ->> 'amount')::bigint;
  BEGIN
    v_day := (p ->> 'date')::date;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    v_day := NULL;
  END;
  -- money moves were not kept before the start date
  IF v_day IS NULL OR (p ->> 'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR v_day > public.safety_today(a.tenant_id, a.branch_id) OR v_day < public.ledger_rule_since('cash_drawer') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END IF;
  v_ref := NULLIF(btrim(coalesce(p ->> 'reference', '')), '');
  PERFORM pg_advisory_xact_lock(hashtextextended('cash_moves:' || a.branch_id::text, 0));
  SELECT * INTO m FROM public.cash_moves x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF m.id IS NOT NULL THEN
    IF (m.branch_id, m.from_place, m.to_place, m.amount, m.moved_on, m.reference) IS DISTINCT FROM (a.branch_id, v_from, v_to, v_amount, v_day, v_ref) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a move with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN m.id;
  END IF;
  IF length(v_ref) NOT BETWEEN 3 AND 80 OR v_to = 'bank' AND v_ref IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reference' USING ERRCODE = '22023';
  END IF;
  IF length(NULLIF(btrim(coalesce(p ->> 'note', '')), '')) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  IF v_to = 'bank' AND p_content IS NULL
     OR p_content IS NOT NULL AND (public.media_sniff(p_content) IS DISTINCT FROM p ->> 'receipt_media_type' OR encode(sha256(p_content), 'hex') IS DISTINCT FROM p ->> 'receipt_sha256'
          OR octet_length(p_content)::text IS DISTINCT FROM p ->> 'receipt_size' OR octet_length(p_content) > 5242880 OR coalesce(p ->> 'receipt_file_name', '') = '') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receipt' USING ERRCODE = '22023';
  END IF;
  IF v_from = 'transit' AND v_amount > public.cash_transit_open(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: above_transit' USING ERRCODE = '22023';
  END IF;
  m.id := public.cash_move_add(a.tenant_id, a.branch_id, v_from, v_to, v_amount, v_day, NULL, NULL, p, p_content, p_key, a.staff_id, a.role);
  PERFORM public.audit_append('money_correction', 'cash_move', m.id, 'success', 'cash_moved');
  RETURN m.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_move_record(text, uuid, jsonb, bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cash_move_record(text, uuid, jsonb, bytea) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.cash_move_reverse(p_key text, p_move uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  m public.cash_moves;
  r public.cash_moves;
BEGIN
  IF a.role = 'fo_cashier' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not use petty cash' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM public.cash_moves x WHERE x.tenant_id = a.tenant_id AND x.id = p_move AND (a.branch_id IS NULL OR x.branch_id = a.branch_id);
  IF m.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: move not found' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,120}$' OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('cash_moves:' || m.branch_id::text, 0));
  SELECT * INTO r FROM public.cash_moves x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF r.id IS NOT NULL THEN
    IF r.reversal_of IS DISTINCT FROM m.id THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a move with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN r.id;
  END IF;
  IF m.shift_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: of_a_shift' USING ERRCODE = '55000';
  END IF;
  IF m.reversal_of IS NOT NULL OR EXISTS (SELECT 1 FROM public.cash_moves x WHERE x.tenant_id = m.tenant_id AND x.reversal_of = m.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: reversed' USING ERRCODE = '55000';
  END IF;
  r.id := public.cash_move_add(m.tenant_id, m.branch_id, m.to_place, m.from_place, m.amount, greatest(m.moved_on, public.safety_today(m.tenant_id, m.branch_id)), NULL, m.id,
    jsonb_build_object('reference', m.reference, 'note', p_reason), NULL, p_key, a.staff_id, a.role);
  PERFORM public.audit_append('money_correction', 'cash_move', m.id, 'success', 'cash_move_reversed');
  RETURN r.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_move_reverse(text, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cash_move_reverse(text, uuid, text) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.cash_move_receipt(p_move uuid, OUT file_name text, OUT media_type text, OUT content bytea) RETURNS record
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.cash_office(NULL, false);
  m public.cash_moves;
BEGIN
  SELECT * INTO m FROM public.cash_moves x WHERE x.tenant_id = a.tenant_id AND x.id = p_move AND (a.branch_id IS NULL OR x.branch_id = a.branch_id);
  IF m.id IS NULL OR m.receipt_content IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: receipt not found' USING ERRCODE = 'P0002';
  END IF;
  file_name := m.receipt_file_name; media_type := m.receipt_media_type; content := m.receipt_content;
  PERFORM public.audit_append('export', 'cash_move', m.id, 'success', 'cash_move_receipt_read');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_move_receipt(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cash_move_receipt(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.petty_cash_counts_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'petty cash counts are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state NOT IN ('start','matched','pending') OR NEW.approval_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = NEW.tenant_id AND ap.id = NEW.approval_id
         AND ap.type = 'petty_cash_variance' AND ap.subject_kind = 'petty_cash_count' AND ap.subject_id = NEW.id AND ap.state = 'pending' AND ap.amount_rupiah = abs(NEW.counted - NEW.book)) THEN
      RAISE EXCEPTION 'a petty cash count with a difference carries its own pending approval' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - ARRAY['state','closed_at']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['state','closed_at']) OR OLD.state <> 'pending' OR NEW.state NOT IN ('approved','rejected','cancelled') THEN
    RAISE EXCEPTION 'a petty cash count keeps its content; it is decided once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.petty_cash_counts_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER petty_cash_counts_guard BEFORE INSERT OR UPDATE OR DELETE ON public.petty_cash_counts FOR EACH ROW EXECUTE FUNCTION public.petty_cash_counts_guard();--> statement-breakpoint
ALTER TABLE public.petty_cash_counts ENABLE ALWAYS TRIGGER petty_cash_counts_guard;--> statement-breakpoint
CREATE FUNCTION public.bank_accounts_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR (to_jsonb(NEW) - ARRAY['closed_by','closed_at']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['closed_by','closed_at']) OR OLD.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a bank account keeps its name and is closed once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.bank_accounts_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER bank_accounts_guard BEFORE UPDATE OR DELETE ON public.bank_accounts FOR EACH ROW EXECUTE FUNCTION public.bank_accounts_guard();--> statement-breakpoint
ALTER TABLE public.bank_accounts ENABLE ALWAYS TRIGGER bank_accounts_guard;--> statement-breakpoint
CREATE FUNCTION public.petty_cash_count(p_key text, p_branch uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.cash_office(p_branch, true);
  c public.petty_cash_counts;
  v_counted bigint; v_book bigint; v_reason text; v_start boolean; v_id uuid := public.uuid_generate_v7(); v_approval uuid; v_threshold bigint;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'counted' - 'reason' - 'start' <> '{}'::jsonb OR jsonb_typeof(p -> 'counted') IS DISTINCT FROM 'number' OR (p ->> 'counted') !~ '^[0-9]{1,12}$'
     OR p ? 'start' AND (p -> 'start') <> 'true'::jsonb OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,120}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: counted' USING ERRCODE = '22023';
  END IF;
  v_counted := (p ->> 'counted')::bigint; v_reason := NULLIF(btrim(coalesce(p ->> 'reason', '')), ''); v_start := p ? 'start';
  PERFORM pg_advisory_xact_lock(hashtextextended('cash_moves:' || a.branch_id::text, 0));
  SELECT * INTO c FROM public.petty_cash_counts x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF c.id IS NOT NULL THEN
    IF (c.branch_id, c.counted, c.book IS NULL) IS DISTINCT FROM (a.branch_id, v_counted, v_start) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a count with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('count_id', c.id, 'state', c.state, 'approval_id', c.approval_id);
  END IF;
  v_book := public.petty_cash_book(a.tenant_id, a.branch_id);
  IF v_start AND v_book IS NOT NULL OR NOT v_start AND v_book IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN v_start THEN 'started' ELSE 'not_started' END USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.petty_cash_counts x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.state = 'pending') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: count_pending' USING ERRCODE = '55000';
  END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 500 OR v_counted <> v_book AND v_reason IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF v_counted <> v_book THEN
    v_threshold := (public.setting_value_at('SET-13', a.branch_id, clock_timestamp()) #>> '{}')::bigint;
    v_approval := public.approval_request('petty_cash_variance', 'petty_cash_count', v_id, v_reason, a.branch_id, abs(v_counted - v_book));
  END IF;
  INSERT INTO public.petty_cash_counts (id, tenant_id, branch_id, counted, book, reason, threshold, state, approval_id, command_key, counted_by, counted_as, closed_at)
  VALUES (v_id, a.tenant_id, a.branch_id, v_counted, v_book, v_reason, v_threshold, CASE WHEN v_start THEN 'start' WHEN v_approval IS NULL THEN 'matched' ELSE 'pending' END, v_approval, p_key, a.staff_id, a.role,
          CASE WHEN v_approval IS NULL THEN clock_timestamp() END) RETURNING * INTO c;
  PERFORM public.audit_append('money_correction', 'petty_cash_count', c.id, 'success', 'petty_cash_counted');
  RETURN jsonb_build_object('count_id', c.id, 'state', c.state, 'approval_id', c.approval_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.petty_cash_count(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.petty_cash_count(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.petty_cash_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.petty_cash_counts;
BEGIN
  IF NEW.type <> 'petty_cash_variance' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO c FROM public.petty_cash_counts x WHERE x.tenant_id = NEW.tenant_id AND x.approval_id = NEW.id AND x.state = 'pending' FOR UPDATE;
  IF c.id IS NULL THEN
    RETURN NULL;
  END IF;
  IF NEW.state IN ('approved','rejected') AND NEW.decided_as = 'manager' AND NEW.amount_rupiah > c.threshold THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner may decide this variance' USING ERRCODE = '42501';
  END IF;
  UPDATE public.petty_cash_counts SET state = NEW.state, closed_at = clock_timestamp() WHERE tenant_id = c.tenant_id AND id = c.id;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.petty_cash_sync() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER approvals_petty_cash_sync AFTER UPDATE OF state ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.petty_cash_sync();--> statement-breakpoint
ALTER TABLE public.approvals ENABLE ALWAYS TRIGGER approvals_petty_cash_sync;--> statement-breakpoint
CREATE FUNCTION public.approval_manager_decides_petty(p_approval uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT ap.amount_rupiah <= c.threshold FROM public.approvals ap JOIN public.petty_cash_counts c ON c.tenant_id = ap.tenant_id AND c.approval_id = ap.id
                    WHERE ap.tenant_id = public.app_tenant_id() AND ap.id = p_approval AND ap.type = 'petty_cash_variance'), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.approval_manager_decides_petty(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.approval_manager_decides_petty(uuid) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.approval_subject(p_approval uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
    WHEN 'petty_cash_count' THEN -- P13
      SELECT jsonb_build_object('branch_id', c.branch_id, 'branch', b.name, 'counted', c.counted, 'book', c.book, 'counted_at', c.counted_at, 'threshold', c.threshold,
               'counter', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = c.tenant_id AND st.id = c.counted_by))
        INTO v FROM public.petty_cash_counts c JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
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
    WHEN 'supplier_write_off_request' THEN -- 0256
      SELECT jsonb_build_object('return_id', w.return_id, 'supplier', s.name, 'amount', w.amount, 'returned_at', t.returned_at, 'name', lb.name, 'unit', i.unit, 'quantity', t.quantity,
               'uncosted', e.uncosted, 'request_state', w.state, 'credited', e.state = 'received')
        INTO v FROM public.supplier_write_off_requests w JOIN public.suppliers s ON s.tenant_id = w.tenant_id AND s.id = w.supplier_id
        JOIN public.supplier_returns t ON t.tenant_id = w.tenant_id AND t.id = w.return_id JOIN public.supplier_credit_expectations e ON e.tenant_id = w.tenant_id AND e.return_id = w.return_id
        JOIN public.stock_batches b ON b.tenant_id = t.tenant_id AND b.id = t.batch_id JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE w.tenant_id = ap.tenant_id AND w.id = ap.subject_id AND w.approval_id = ap.id;
    WHEN 'handover_settlement' THEN -- 0256: no patient
      SELECT jsonb_build_object('name', cv.name, 'quantity', d.quantity, 'handed_at', d.handed_at, 'cost', h.cost, 'request_state', h.state)
        INTO v FROM public.handover_settlements h JOIN public.dispensings d ON d.tenant_id = h.tenant_id AND d.id = h.dispensing_id
        JOIN public.selection_items si ON si.tenant_id = d.tenant_id AND si.id = d.selection_item_id JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
       WHERE h.tenant_id = ap.tenant_id AND h.id = ap.subject_id AND h.approval_id = ap.id;
    ELSE
      RETURN NULL;
  END CASE;
  RETURN v || jsonb_build_object('kind', ap.subject_kind);
END
$function$
;--> statement-breakpoint
CREATE FUNCTION public.petty_cash_get(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.cash_office(p_branch, false);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN (WITH m AS MATERIALIZED (SELECT x.* FROM public.subledger_movements(a.tenant_id, ARRAY['cash_bank']) x
                   WHERE x.ledger = 'cash_bank' AND x.dim = 'petty_cash' AND (a.branch_id IS NULL OR x.branch_id = a.branch_id)),
    st AS (SELECT c.branch_id, c.counted, c.counted_at FROM public.petty_cash_counts c WHERE c.tenant_id = a.tenant_id AND c.state = 'start')
  SELECT jsonb_build_object('role', a.role, 'staff_id', a.staff_id, 'can_write', a.role IN ('owner','finance','manager') AND public.tenant_capability('cashier'),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'start', CASE WHEN st.branch_id IS NOT NULL THEN jsonb_build_object('amount', st.counted, 'at', st.counted_at) END,
          'book', st.counted + coalesce((SELECT sum(m.amount) FROM m WHERE m.branch_id = b.id AND m.at > st.counted_at), 0), 'transit', public.cash_transit_open(b.tenant_id, b.id),
          'last_count', (SELECT max(c.counted_at) FROM public.petty_cash_counts c WHERE c.tenant_id = b.tenant_id AND c.branch_id = b.id AND c.state <> 'cancelled'),
          'pending', (SELECT jsonb_build_object('counted', c.counted, 'book', c.book, 'approval_id', c.approval_id) FROM public.petty_cash_counts c WHERE c.tenant_id = b.tenant_id AND c.branch_id = b.id AND c.state = 'pending'))
          ORDER BY b.name, b.id) FROM public.branches b LEFT JOIN st ON st.branch_id = b.id WHERE b.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR b.id = a.branch_id)), '[]'::jsonb),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', m.branch_id, 'day', m.day, 'at', m.at, 'term', m.term, 'amount', m.amount, 'source_kind', m.source_kind, 'source_id', m.source_id,
          'label', CASE m.source_kind WHEN 'expense' THEN (SELECT k.name || ': ' || e.description FROM public.expenses e JOIN public.expense_categories k ON k.tenant_id = e.tenant_id AND k.id = e.category_id WHERE e.tenant_id = a.tenant_id AND e.id = m.source_id)
                                      WHEN 'supplier_payment' THEN (SELECT s.name FROM public.supplier_payments p JOIN public.suppliers s ON s.tenant_id = p.tenant_id AND s.id = p.supplier_id WHERE p.tenant_id = a.tenant_id AND p.id = m.source_id)
                                      WHEN 'cash_move' THEN (SELECT CASE WHEN m.amount > 0 THEN v.from_place ELSE v.to_place END FROM public.cash_moves v WHERE v.tenant_id = a.tenant_id AND v.id = m.source_id) END)
          ORDER BY m.at DESC, m.source_id DESC) FROM m WHERE m.day BETWEEN p_from AND p_to), '[]'::jsonb),
    'moves', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'branch_id', v.branch_id, 'from', v.from_place, 'to', v.to_place, 'amount', v.amount, 'day', v.moved_on, 'at', v.recorded_at, 'reference', v.reference,
          'note', CASE WHEN a.role <> 'auditor' THEN v.note END, 'has_receipt', v.receipt_size IS NOT NULL, 'shift_id', v.shift_id, 'reversal_of', v.reversal_of,
          'reversed', EXISTS (SELECT 1 FROM public.cash_moves r WHERE r.tenant_id = v.tenant_id AND r.reversal_of = v.id),
          'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = v.tenant_id AND s.id = v.recorded_by),
          'received_by', (SELECT s.display_name FROM public.cash_shift_handovers h JOIN public.staff s ON s.tenant_id = h.tenant_id AND s.id = h.received_by WHERE h.tenant_id = v.tenant_id AND h.shift_id = v.shift_id))
          ORDER BY v.recorded_at DESC, v.id DESC) FROM public.cash_moves v WHERE v.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR v.branch_id = a.branch_id) AND v.moved_on BETWEEN p_from AND p_to), '[]'::jsonb),
    'counts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'branch_id', c.branch_id, 'counted', c.counted, 'book', c.book, 'state', c.state, 'at', c.counted_at,
          'reason', CASE WHEN a.role <> 'auditor' THEN c.reason END, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.counted_by)) ORDER BY c.counted_at DESC, c.id DESC)
          FROM public.petty_cash_counts c WHERE c.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR c.branch_id = a.branch_id)
           AND public.tax_local_date(c.tenant_id, c.counted_at, c.branch_id) BETWEEN p_from AND p_to), '[]'::jsonb)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.petty_cash_get(uuid, date, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.petty_cash_get(uuid, date, date) TO clinic_app;--> statement-breakpoint
-- ── the bank: typed month-end balances beside the books ──
CREATE FUNCTION public.bank_account_save(p_key text, p_name text, p_last4 text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['finance'], NULL);
  x public.bank_accounts;
BEGIN
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR length(btrim(coalesce(p_name, ''))) NOT BETWEEN 3 AND 60 OR coalesce(p_last4, '') !~ '^[0-9]{4}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: account' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO x FROM public.bank_accounts y WHERE y.tenant_id = a.tenant_id AND y.command_key = p_key;
  IF x.id IS NOT NULL THEN
    IF (x.name, x.last4) IS DISTINCT FROM (btrim(p_name), p_last4) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: an account with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN x.id;
  END IF;
  INSERT INTO public.bank_accounts (tenant_id, name, last4, command_key, created_by) VALUES (a.tenant_id, btrim(p_name), p_last4, p_key, a.staff_id) RETURNING * INTO x;
  PERFORM public.audit_append('settings_change', 'bank_account', x.id, 'success', 'bank_account_added');
  RETURN x.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.bank_account_save(text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.bank_account_save(text, text, text) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.bank_account_close(p_account uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['finance'], NULL);
  x public.bank_accounts;
BEGIN
  SELECT * INTO x FROM public.bank_accounts y WHERE y.tenant_id = a.tenant_id AND y.id = p_account FOR UPDATE;
  IF x.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: account not found' USING ERRCODE = 'P0002';
  END IF;
  IF x.closed_at IS NOT NULL THEN
    RETURN;
  END IF;
  UPDATE public.bank_accounts SET closed_by = a.staff_id, closed_at = clock_timestamp() WHERE tenant_id = x.tenant_id AND id = x.id;
  PERFORM public.audit_append('settings_change', 'bank_account', x.id, 'success', 'bank_account_closed');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.bank_account_close(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.bank_account_close(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.bank_balance_record(p_key text, p_account uuid, p_month text, p_balance bigint, p_note text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['finance'], NULL);
  x public.bank_accounts;
  b public.bank_statement_balances;
  v_seq integer;
BEGIN
  SELECT * INTO x FROM public.bank_accounts y WHERE y.tenant_id = a.tenant_id AND y.id = p_account FOR UPDATE;
  IF x.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: account not found' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_balance IS NULL OR p_balance NOT BETWEEN 0 AND 1000000000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: balance' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM public.bank_statement_balances y WHERE y.tenant_id = a.tenant_id AND y.command_key = p_key;
  IF b.id IS NOT NULL THEN
    IF (b.account_id, b.month, b.balance) IS DISTINCT FROM (x.id, p_month, p_balance) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a balance with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN b.id;
  END IF;
  -- a statement balance belongs to a month that is over
  IF coalesce(p_month, '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR p_month >= to_char(public.tax_local_date(a.tenant_id, clock_timestamp(), NULL), 'YYYY-MM') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: month' USING ERRCODE = '22023';
  END IF;
  IF x.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: account_closed' USING ERRCODE = '55000';
  END IF;
  v_seq := coalesce((SELECT max(y.seq) FROM public.bank_statement_balances y WHERE y.tenant_id = a.tenant_id AND y.account_id = x.id AND y.month = p_month), 0) + 1;
  IF length(NULLIF(btrim(coalesce(p_note, '')), '')) NOT BETWEEN 3 AND 300 OR v_seq > 1 AND NULLIF(btrim(coalesce(p_note, '')), '') IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.bank_statement_balances (tenant_id, account_id, month, seq, balance, note, command_key, recorded_by)
  VALUES (a.tenant_id, x.id, p_month, v_seq, p_balance, NULLIF(btrim(coalesce(p_note, '')), ''), p_key, a.staff_id) RETURNING * INTO b;
  PERFORM public.audit_append('money_correction', 'bank_account', x.id, 'success', 'bank_balance_recorded');
  RETURN b.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.bank_balance_record(text, uuid, text, bigint, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.bank_balance_record(text, uuid, text, bigint, text) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.ledger_account_at(p_tenant uuid, p_account text, p_day date) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(l.debit - l.credit), 0)::bigint FROM public.ledger_accounts c JOIN public.journal_lines l ON l.tenant_id = c.tenant_id AND l.account_id = c.id
    JOIN public.journal_entries e ON e.tenant_id = l.tenant_id AND e.id = l.entry_id LEFT JOIN public.ledger_activations s ON s.tenant_id = c.tenant_id
   WHERE c.tenant_id = p_tenant AND c.key = p_account AND public.ledger_booked_date(e.business_date, e.period, e.original_period) <= p_day
     AND (s.starts_on IS NULL OR public.ledger_official(e, s.starts_on, s.activated_at))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_account_at(uuid, text, date) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.bank_compare(p_month text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['owner','finance','auditor'], NULL);
  v_end date; v_before date; v_prev text; v_starts date := public.ledger_starts_on(a.tenant_id);
BEGIN
  IF coalesce(p_month, '') !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: month' USING ERRCODE = '22023';
  END IF;
  v_before := to_date(p_month || '-01', 'YYYY-MM-DD') - 1; v_prev := to_char(v_before, 'YYYY-MM');
  v_end := (to_date(p_month || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date;
  RETURN (WITH acc AS (
      SELECT x.id, x.name, x.last4, x.closed_at, b.balance, b.recorded_at, b.seq, b.note, st.display_name AS by, q.balance AS before
        FROM public.bank_accounts x
        LEFT JOIN LATERAL (SELECT y.* FROM public.bank_statement_balances y WHERE y.tenant_id = x.tenant_id AND y.account_id = x.id AND y.month = p_month ORDER BY y.seq DESC LIMIT 1) b ON true
        LEFT JOIN LATERAL (SELECT y.balance FROM public.bank_statement_balances y WHERE y.tenant_id = x.tenant_id AND y.account_id = x.id AND y.month = v_prev ORDER BY y.seq DESC LIMIT 1) q ON true
        LEFT JOIN public.staff st ON st.tenant_id = x.tenant_id AND st.id = b.recorded_by
       WHERE x.tenant_id = a.tenant_id AND (x.closed_at IS NULL OR public.tax_local_date(x.tenant_id, x.closed_at, NULL) > v_end OR b.id IS NOT NULL)),
    f AS (SELECT CASE WHEN count(*) > 0 AND count(*) = count(acc.balance) THEN sum(acc.balance)::bigint END AS typed,
                 CASE WHEN count(*) > 0 AND count(*) = count(acc.before) THEN sum(acc.before)::bigint END AS before,
                 CASE WHEN v_starts IS NULL OR v_starts <= v_end THEN public.ledger_account_at(a.tenant_id, 'bank', v_end) END AS book,
                 CASE WHEN v_starts IS NULL OR v_starts <= v_before THEN public.ledger_account_at(a.tenant_id, 'bank', v_before) END AS book_before FROM acc)
  SELECT jsonb_build_object('role', a.role, 'month', p_month, 'official', v_starts IS NOT NULL AND v_starts <= v_end, 'typed', f.typed, 'book', f.book, 'difference', f.typed - f.book,
    'typed_change', f.typed - f.before, 'book_change', f.book - f.book_before, 'transit', public.ledger_account_at(a.tenant_id, 'cash_transit', v_end), 'gateway', public.ledger_account_at(a.tenant_id, 'gateway_clearing', v_end),
    'waiting', public.ledger_waiting(a.tenant_id, v_end),
    'accounts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', acc.id, 'name', acc.name, 'last4', acc.last4, 'closed', acc.closed_at IS NOT NULL, 'balance', acc.balance, 'before', acc.before, 'recorded_at', acc.recorded_at,
        'by', acc.by, 'versions', coalesce(acc.seq, 0), 'note', CASE WHEN a.role <> 'auditor' THEN acc.note END) ORDER BY acc.name, acc.id) FROM acc), '[]'::jsonb)) FROM f);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.bank_compare(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.bank_compare(text) TO clinic_app;--> statement-breakpoint
-- N10 point 2: recorded payouts of a period, and what a provider still has to pay per branch and method (the rule of gateway_settlement_record, as of today)
CREATE FUNCTION public.gateway_settlement_desk(p_from date, p_to date, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['owner','finance','auditor'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', g.id, 'branch_id', g.branch_id, 'method', g.method, 'day', g.settled_on, 'gross', g.gross, 'received', g.received, 'fee', g.fee, 'reference', g.reference)
                        ORDER BY g.settled_on DESC, g.recorded_at DESC, g.id DESC) FROM public.gateway_settlements g
                       WHERE g.tenant_id = a.tenant_id AND (p_branch IS NULL OR g.branch_id = p_branch) AND g.settled_on BETWEEN p_from AND p_to), '[]'::jsonb),
    'open', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', o.branch_id, 'method', o.method, 'amount', o.amount) ORDER BY b.name, o.method) FROM (
        SELECT z.branch_id, z.method, sum(z.amount)::bigint AS amount FROM (
          SELECT y.branch_id, y.method, y.amount FROM public.payments y WHERE y.tenant_id = a.tenant_id AND NOT y.is_simulated AND y.method IN ('edc','qris','qris_manual','va','payment_link')
          UNION ALL SELECT d.branch_id, d.refund_method, -d.amount FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.state = 'refunded' AND d.refund_method = 'edc'
          UNION ALL SELECT g.branch_id, g.method, -g.gross FROM public.gateway_settlements g WHERE g.tenant_id = a.tenant_id) z
         WHERE p_branch IS NULL OR z.branch_id = p_branch GROUP BY z.branch_id, z.method HAVING sum(z.amount) > 0) o JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = o.branch_id), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.gateway_settlement_desk(date, date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.gateway_settlement_desk(date, date, uuid) TO clinic_app;--> statement-breakpoint
-- N10 point 6: the stock file with names; subledger_export('stock') stays as it is for the image before this one
CREATE FUNCTION public.stock_journal_export(p_from date, p_to date, p_branch uuid) RETURNS SETOF text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['owner','finance'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  PERFORM public.audit_append('export', 'subledger', NULL, 'success', 'subledger_export_stock');
  RETURN QUERY SELECT ARRAY['tanggal','cabang','kode_barang','nama_barang','satuan','nomor_batch','kedaluwarsa','jenis','jumlah','nilai','sisa_batch','sumber','id_barang','id_batch','id_sumber'];
  RETURN QUERY SELECT ARRAY[public.tax_local_date(m.tenant_id, m.created_at, m.branch_id)::text, b.code, lb.code, lb.name, i.unit, t.batch_no, t.expiry::text,
      CASE m.kind WHEN 'receive' THEN 'Terima' WHEN 'adjust' THEN 'Penyesuaian' WHEN 'issue' THEN 'Keluar ke ruang' WHEN 'consume' THEN 'Dipakai' WHEN 'return' THEN 'Kembali' WHEN 'waste' THEN 'Terbuang'
                  WHEN 'transfer_out' THEN 'Transfer keluar' WHEN 'transfer_in' THEN 'Transfer masuk' WHEN 'supplier_return' THEN 'Retur pemasok' WHEN 'dispense' THEN 'Diserahkan' ELSE m.kind END,
      trim_scale(m.quantity)::text, CASE WHEN v.uncosted_qty IS DISTINCT FROM v.quantity THEN v.value::text END, trim_scale(m.balance_after)::text,
      CASE m.source_kind WHEN 'supplier_receipt' THEN 'Penerimaan dari pemasok' WHEN 'goods_receipt' THEN 'Penerimaan dari pemasok' WHEN 'stock_count' THEN 'Hitung stok' WHEN 'material_consumption' THEN 'Bahan tindakan'
                         WHEN 'stock_disposal' THEN 'Pemusnahan' WHEN 'stock_sample' THEN 'Contoh atau tester' WHEN 'material_return' THEN 'Pengembalian bahan' WHEN 'material_waste' THEN 'Bahan terbuang'
                         WHEN 'manual' THEN 'Catatan manual' ELSE replace(m.source_kind, '_', ' ') END,
      m.item_id::text, m.batch_id::text, m.source_id::text]
    FROM public.stock_movements m JOIN public.branches b ON b.tenant_id = m.tenant_id AND b.id = m.branch_id JOIN public.stock_items i ON i.tenant_id = m.tenant_id AND i.id = m.item_id
    JOIN public.stock_batches t ON t.tenant_id = m.tenant_id AND t.id = m.batch_id CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
    LEFT JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
   WHERE m.tenant_id = a.tenant_id AND public.tax_local_date(m.tenant_id, m.created_at, m.branch_id) BETWEEN p_from AND p_to AND (p_branch IS NULL OR m.branch_id = p_branch) ORDER BY m.created_at, m.seq;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_journal_export(date, date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_journal_export(date, date, uuid) TO clinic_app;
