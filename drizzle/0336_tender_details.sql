-- 0336_tender_details: q-market
-- Two things a card or paylater payment says about itself. q-market-3: "Cicilan kartu" 3, 6 or 12 months on a credit card in the EDC. The whole amount
-- counts as paid today, the bank carries the credit; the detail is for the receipt, Mutasi and Setoran. q-market-4: the tender "Paylater" for a bill,
-- with its provider and a reference that pays once. It waits in Kliring gateway until finance records the payout, and a refund of it goes back
-- through the provider, never in cash and never to Saldo. Off until the owner switches it on in SET-14.
-- Expand only: wider checks, one nullable column, nothing that existed is refused. Rollback: the older image never sends either detail; what was
-- recorded stays readable.

-- ── 1. The lists, one place each. Another month or provider is one value here (and in src/modules/cashier/kasir/tender.ts). ──
CREATE FUNCTION public.card_instalment_months() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT ARRAY['3','6','12'] $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.card_instalment_months() FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.paylater_providers() RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT ARRAY['Indodana','Kredivo','Atome','Akulaku'] $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.paylater_providers() FROM PUBLIC;--> statement-breakpoint
-- NULL = the details fit the tender; else the reason of the refusal.
CREATE FUNCTION public.tender_refusal(p_method text, p_details jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_method = 'paylater' AND coalesce(p_details ->> 'provider', '') <> ALL (public.paylater_providers()) THEN 'paylater_provider'
    WHEN p_method = 'paylater' AND (coalesce(p_details ->> 'reference', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{3,59}$' OR p_details - 'provider' - 'reference' <> '{}'::jsonb) THEN 'paylater_reference'
    WHEN p_method <> 'paylater' AND coalesce(p_details ? 'provider', false) THEN 'paylater_provider'
    WHEN coalesce(p_details ? 'instalment_months', false) AND (p_method <> 'edc' OR p_details ->> 'card_type' IS DISTINCT FROM 'Kredit'
         OR (p_details ->> 'instalment_months') <> ALL (public.card_instalment_months())) THEN 'card_instalment' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tender_refusal(text, jsonb) FROM PUBLIC;--> statement-breakpoint
-- "EDC", "EDC cicilan kartu 6 bulan", "Paylater Indodana (Ref 123)": the same words on every receipt.
CREATE FUNCTION public.tender_words(p_method text, p_details jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_method WHEN 'edc' THEN 'EDC' || coalesce(' cicilan kartu ' || (p_details ->> 'instalment_months') || ' bulan', '')
                       WHEN 'paylater' THEN 'Paylater ' || (p_details ->> 'provider') || ' (Ref ' || (p_details ->> 'reference') || ')' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tender_words(text, jsonb) FROM PUBLIC;--> statement-breakpoint

-- ── 2. The tables. ──
ALTER TABLE public.payments DROP CONSTRAINT payments_check, ADD CONSTRAINT payments_check CHECK ((((seq >= 1) AND (seq <= 6)) AND (method = ANY (ARRAY['cash'::text, 'edc'::text, 'transfer'::text, 'qris'::text, 'qris_manual'::text, 'va'::text, 'payment_link'::text, 'balance'::text, 'paylater'::text])) AND (environment = ANY (ARRAY['production'::text, 'staging'::text, 'demo'::text, 'local'::text])) AND ((amount >= 1) AND (amount <= '1000000000000'::bigint)) AND ((method = 'cash'::text) = (cash_tendered IS NOT NULL)) AND (num_nonnulls(cash_tendered, change_given) = ANY (ARRAY[0, 2])) AND ((cash_tendered IS NULL) OR (((cash_tendered >= amount) AND (cash_tendered <= '1000000000000'::bigint)) AND (change_given = (cash_tendered - amount)))) AND ((details IS NULL) OR (jsonb_typeof(details) = 'object'::text)) AND ((provider IS NULL) OR ((length(provider) >= 1) AND (length(provider) <= 40))) AND ((provider_account IS NULL) OR ((length(provider_account) >= 1) AND (length(provider_account) <= 80))) AND (received_as = ANY (ARRAY['owner'::text, 'manager'::text, 'fo_cashier'::text, 'finance'::text]))));--> statement-breakpoint
ALTER TABLE public.payment_allocations DROP CONSTRAINT payment_allocations_check, ADD CONSTRAINT payment_allocations_check CHECK (((num_nonnulls(invoice_line_id, top_up_id, booking_deposit_id, receivable_id) = 1) AND ((amount >= 1) AND (amount <= '1000000000000'::bigint)) AND ((vat_portion >= 0) AND (vat_portion <= amount)) AND (method = ANY (ARRAY['cash'::text, 'edc'::text, 'transfer'::text, 'qris'::text, 'qris_manual'::text, 'va'::text, 'payment_link'::text, 'balance'::text, 'paylater'::text])) AND (environment = ANY (ARRAY['production'::text, 'staging'::text, 'demo'::text, 'local'::text]))));--> statement-breakpoint
ALTER TABLE public.cash_shift_count_lines DROP CONSTRAINT cash_shift_count_lines_check, ADD CONSTRAINT cash_shift_count_lines_check CHECK (((method = ANY (ARRAY['cash'::text, 'edc'::text, 'transfer'::text, 'qris'::text, 'qris_manual'::text, 'va'::text, 'payment_link'::text, 'balance'::text, 'paylater'::text])) AND (payments >= 0) AND (received >= 0) AND (paid_out >= 0) AND ((method = 'cash'::text) OR (paid_out = 0)) AND ((method = 'cash'::text) = (counted IS NOT NULL))));--> statement-breakpoint
ALTER TABLE public.gateway_settlements DROP CONSTRAINT gateway_settlements_check, ADD CONSTRAINT gateway_settlements_check CHECK (((method = ANY (ARRAY['edc'::text, 'qris'::text, 'qris_manual'::text, 'va'::text, 'payment_link'::text, 'paylater'::text])) AND ((gross >= 1) AND (gross <= '1000000000000'::bigint)) AND ((received >= 1) AND (received <= gross)) AND ((length(btrim(reference)) >= 3) AND (length(btrim(reference)) <= 80)) AND (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$'::text) AND (recorded_as = 'finance'::text)));--> statement-breakpoint
ALTER TABLE public.payments ADD CONSTRAINT payments_paylater_check CHECK (method <> 'paylater' OR length(coalesce(details ->> 'provider', '')) BETWEEN 2 AND 40
  AND coalesce(details ->> 'reference', '') ~ '^[A-Za-z0-9][A-Za-z0-9_./-]{3,59}$' AND coalesce(details - 'provider' - 'reference' = '{}'::jsonb, false) AND charge_id IS NULL AND NOT is_simulated);--> statement-breakpoint
ALTER TABLE public.payments ADD CONSTRAINT payments_instalment_check CHECK (NOT coalesce(details ? 'instalment_months', false)
  OR method = 'edc' AND coalesce(details ->> 'instalment_months', '') ~ '^[1-9][0-9]?$' AND coalesce(details ->> 'card_type', '') = 'Kredit');--> statement-breakpoint
CREATE UNIQUE INDEX payments_paylater_reference_key ON public.payments (tenant_id, upper(details ->> 'provider'), upper(details ->> 'reference')) WHERE method = 'paylater';--> statement-breakpoint
ALTER TABLE public.refunds ADD COLUMN by_paylater boolean;--> statement-breakpoint
ALTER TABLE public.refunds DROP CONSTRAINT refunds_check, ADD CONSTRAINT refunds_check CHECK ((((amount >= 1) AND (amount <= '1000000000000'::bigint)) AND (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$'::text) AND ((pay_key IS NULL) OR (pay_key ~ '^[A-Za-z0-9_.:-]{8,128}$'::text)) AND (destination = ANY (ARRAY['balance'::text, 'cash'::text])) AND (state = ANY (ARRAY['requested'::text, 'approved'::text, 'paid'::text, 'failed'::text])) AND ((vat_reversed >= 0) AND (vat_reversed <= amount)) AND ((returned_quantity IS NULL) OR ((returned_quantity >= 1) AND (returned_quantity <= 10000))) AND ((length(btrim(reason)) >= 3) AND (length(btrim(reason)) <= 500)) AND (requested_as = ANY (ARRAY['owner'::text, 'manager'::text, 'fo_cashier'::text, 'finance'::text])) AND ((cause IS NULL) OR (cause = ANY (ARRAY['clinic'::text, 'doctor'::text, 'patient'::text]))) AND ((cause IS NULL) = (kind IS NULL)) AND ((kind IS NULL) OR (kind = ANY (ARRAY['undelivered'::text, 'returned'::text, 'goodwill'::text, 'harm'::text, 'balance'::text]))) AND (COALESCE((kind = 'harm'::text), false) = (complaint_id IS NOT NULL)) AND (COALESCE((kind = 'balance'::text), false) = (invoice_line_id IS NULL)) AND ((invoice_id IS NULL) = (invoice_line_id IS NULL)) AND ((kind IS DISTINCT FROM 'balance'::text) OR ((destination = 'cash'::text) AND (returned_quantity IS NULL) AND (NOT delivered) AND (vat_reversed = 0))) AND ((goods_left IS NULL) OR (returned_quantity IS NOT NULL)) AND ((destination = 'balance'::text) OR (approval_id IS NOT NULL)) AND ((approval_id IS NOT NULL) OR (state = 'paid'::text)) AND ((destination = 'cash'::text) OR (state <> 'approved'::text)) AND ((cause IS NOT NULL) OR ((destination = 'cash'::text) = (approval_id IS NOT NULL))) AND ((state = 'paid'::text) = (paid_at IS NOT NULL)) AND (((state = 'paid'::text) AND (kind IS DISTINCT FROM 'balance'::text)) = (balance_entry_id IS NOT NULL)) AND (((state = 'paid'::text) AND (destination = 'cash'::text)) = (cash_entry_id IS NOT NULL)) AND (((state = 'paid'::text) AND (destination = 'cash'::text)) = (paid_method IS NOT NULL)) AND ((paid_method IS NULL) OR (paid_method = ANY (ARRAY['cash'::text, 'transfer'::text, 'paylater'::text])) OR ((paid_method = 'split'::text) AND (cause IS NOT NULL))) AND (((cause IS NOT NULL) AND (paid_method IS NOT NULL)) = (paid_cash IS NOT NULL)) AND ((paid_cash IS NULL) OR (((paid_cash >= 0) AND (paid_cash <= amount)) AND ((paid_method = ANY (ARRAY['transfer'::text, 'paylater'::text])) = (paid_cash = 0)))) AND ((paid_details IS NULL) OR ((paid_method = ANY (ARRAY['transfer'::text, 'split'::text, 'paylater'::text])) AND (jsonb_typeof(paid_details) = 'object'::text))) AND ((state = 'failed'::text) = (failure_code IS NOT NULL)) AND ((failure_code IS NULL) OR (failure_code ~ '^[a-z_]{3,40}$'::text)) AND ((paid_as IS NULL) OR (paid_as = ANY (ARRAY['owner'::text, 'manager'::text, 'fo_cashier'::text, 'finance'::text])))));--> statement-breakpoint
ALTER TABLE public.refunds ADD CONSTRAINT refunds_paylater_check CHECK (paid_method IS NULL OR (paid_method = 'paylater') = coalesce(by_paylater, false));--> statement-breakpoint
-- SET-14: the sixth method may be chosen; the default stays five, so it is off until the owner switches it on.
UPDATE public.setting_defs SET spec = jsonb_set(jsonb_set(spec, '{f,0,s,max}', '6'::jsonb), '{f,0,s,of,of}', (spec #> '{f,0,s,of,of}') || '[{"v":"paylater","l":"Paylater"}]'::jsonb)
 WHERE key = 'SET-14' AND spec #>> '{f,0,k}' = 'metode' AND NOT spec #> '{f,0,s,of,of}' @> '[{"v":"paylater"}]'::jsonb;--> statement-breakpoint

-- ── 3. Refund: the money of a paylater goes back through the provider, before any other money of that line. ──
CREATE FUNCTION public.line_paylater_left(p_tenant uuid, p_line uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT greatest(0, coalesce((SELECT sum(al.amount) FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.invoice_line_id = p_line AND al.method = 'paylater' AND NOT al.is_simulated), 0)
                   - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = p_line AND r.by_paylater AND r.state <> 'failed'), 0))::bigint
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.line_paylater_left(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- Every way a refund is written passes here (Ajukan Refund, Batalkan Item).
CREATE FUNCTION public.refunds_paylater() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_left bigint;
BEGIN
  NEW.by_paylater := NULL;
  IF NEW.invoice_line_id IS NULL OR NEW.command_key LIKE 'take_off:%' THEN -- Batalkan Item: it covers the rest of the same bill (invoice_line_take_off decides)
    RETURN NEW;
  END IF;
  v_left := public.line_paylater_left(NEW.tenant_id, NEW.invoice_line_id);
  IF v_left = 0 THEN
    RETURN NEW;
  END IF;
  IF NEW.destination <> 'cash' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paylater_not_to_balance' USING ERRCODE = '55000';
  END IF;
  IF NEW.amount > v_left THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paylater_first' USING ERRCODE = '55000';
  END IF;
  NEW.by_paylater := true;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.refunds_paylater() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER refunds_paylater BEFORE INSERT ON public.refunds FOR EACH ROW EXECUTE FUNCTION public.refunds_paylater();--> statement-breakpoint
ALTER TABLE public.refunds ENABLE ALWAYS TRIGGER refunds_paylater;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.refund_legs(p_tenant uuid, p_patient uuid, p_line uuid, p_amount bigint, p_cause text, OUT money bigint, OUT cash bigint) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  s record;
  v_from numeric;
  v_to numeric;
  v_origin record;
BEGIN
  SELECT * INTO v_origin FROM public.balance_origin(p_tenant, p_patient);
  IF p_line IS NULL THEN
    money := p_amount;
    cash := least(p_amount, v_origin.cash);
    RETURN;
  END IF;
  SELECT * INTO s FROM public.line_paid_parts(p_tenant, p_line, v_origin.uses);
  s.total := s.total - (SELECT coalesce(sum(y.amount), 0) FROM public.refunds y WHERE y.tenant_id = p_tenant AND y.invoice_line_id = p_line AND y.by_paylater AND y.state <> 'failed'); -- q-market-4
  v_from := (SELECT l.moved_to_balance FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.id = p_line) - (SELECT coalesce(sum(y.amount), 0) FROM public.refunds y WHERE y.tenant_id = p_tenant AND y.invoice_line_id = p_line AND y.by_paylater AND y.state = 'paid');
  v_to := least(s.total, v_from + p_amount);
  IF s.total <= 0 THEN
    money := 0;
    cash := 0;
  ELSIF p_cause = 'patient' THEN
    money := p_amount - (floor(s.balance * v_to / s.total) - floor(s.balance * v_from / s.total));
    cash := floor(s.cash * v_to / s.total) - floor(s.cash * v_from / s.total);
  ELSE
    money := p_amount;
    cash := floor((s.cash + s.traced) * v_to / s.total) - floor((s.cash + s.traced) * v_from / s.total);
  END IF;
  cash := least(cash, money);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_origin(p_tenant uuid, p_patient uuid, OUT cash bigint, OUT uses jsonb) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e record;
  s record;
  v_line uuid;
  v_moved jsonb := '{}';
  m numeric;
  c bigint;
BEGIN
  cash := 0;
  uses := '{}';
  -- Every entry in its order. Unknown origin is not cash; what is used takes the cash first, so the drawer never pays money that came by bank.
  FOR e IN SELECT b.* FROM public.balance_entries b JOIN public.balance_accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
            WHERE b.tenant_id = p_tenant AND a.patient_id = public.patient_canonical(p_tenant, p_patient) ORDER BY b.seq LOOP
    c := 0;
    IF e.kind = 'top_up' THEN
      c := coalesce((SELECT sum(al.amount) FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.top_up_id = e.source_id AND al.method = 'cash'), 0);
    ELSIF e.kind = 'dp_transfer' THEN
      c := coalesce((SELECT CASE d.method WHEN 'cash' THEN e.amount
                                          WHEN 'balance' THEN (uses ->> (SELECT py.id FROM public.payments py WHERE py.tenant_id = d.tenant_id AND py.receipt_id = d.receipt_id LIMIT 1)::text)::bigint END
                       FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.id = e.source_id), 0);
    ELSIF e.kind = 'from_refund' OR e.amount > 0 AND e.source_kind = 'package' THEN
      v_line := CASE WHEN e.kind = 'from_refund' THEN (SELECT r.invoice_line_id FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.id = e.source_id)
                     ELSE (SELECT pk.invoice_line_id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.id = e.source_id) END;
      SELECT * INTO s FROM public.line_paid_parts(p_tenant, v_line, uses);
      s.total := s.total - (SELECT coalesce(sum(y.amount), 0) FROM public.refunds y WHERE y.tenant_id = p_tenant AND y.invoice_line_id = v_line AND y.by_paylater AND y.state <> 'failed'); -- q-market-4
      IF s.total > 0 AND NOT (e.kind = 'from_refund' AND coalesce((SELECT r.by_paylater FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.id = e.source_id), false)) THEN
        m := coalesce((v_moved ->> v_line::text)::numeric, 0);
        c := greatest(0, floor((s.cash + s.traced) * least(s.total, m + e.amount) / s.total) - floor((s.cash + s.traced) * least(s.total, m) / s.total));
        v_moved := v_moved || jsonb_build_object(v_line::text, m + e.amount);
      END IF;
    ELSIF e.kind = 'use' THEN
      c := least(cash, -e.amount);
      uses := uses || jsonb_build_object(e.payment_id::text, c);
      c := -c;
    ELSIF e.kind = 'cash_refund' THEN
      c := -coalesce((SELECT coalesce(r.paid_cash, CASE WHEN r.paid_method = 'cash' THEN -e.amount ELSE 0 END) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.cash_entry_id = e.id), 0);
    ELSIF e.amount < 0 THEN
      c := e.amount;
    END IF;
    cash := least(greatest(0, cash + c), e.balance_after);
  END LOOP;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.refund_line_options(p_invoice uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  i public.invoices;
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF i.id IS NULL OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('invoice_id', i.id, 'number', i.number, 'state', i.state,
    'patient', public.kasir_patient_json(i.tenant_id, i.patient_id, a.role = 'auditor'),
    -- a clinical complaint with a finding: its day only, never what it says
    'complaints', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'at', c.created_at) ORDER BY c.created_at DESC) FROM public.complaint_tasks c
                             WHERE c.tenant_id = i.tenant_id AND i.patient_id IS NOT NULL AND public.complaint_found(c) AND a.role <> 'auditor'
                               AND c.patient_id = ANY (public.patient_cluster(i.tenant_id, public.patient_canonical(i.tenant_id, i.patient_id)))), '[]'::jsonb),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'name', ci.name, 'line_total', l.line_total,
        'kind', (SELECT it.kind FROM public.catalog_items it WHERE it.tenant_id = l.tenant_id AND it.id = l.item_id), 'quantity', l.quantity, 'unit_price', l.unit_price,
        'substitution', l.substitution_id IS NOT NULL,
        'room', greatest(0, public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id)),
        'delivered', public.refund_line_delivered(l, i),
        -- P05: how it was paid, what was given away on it, the consultation fee that comes back when the patient changes her mind, and what may be taken off
        'paid', public.kasir_line_paid(l.tenant_id, l.id), 'cancelled', l.cancelled_amount, 'moved', l.moved_to_balance,
        'given', public.line_given_away(l.tenant_id, l.id, NULL),
        'methods', (SELECT coalesce(jsonb_object_agg(m.method, m.amount), '{}'::jsonb) FROM (SELECT z.method, sum(z.amount) AS amount FROM (
             SELECT al.method, al.amount FROM public.payment_allocations al WHERE al.tenant_id = l.tenant_id AND al.invoice_line_id = l.id AND al.receivable_id IS NULL AND NOT al.is_simulated
             UNION ALL SELECT d.method, d.amount FROM public.booking_deposits d WHERE d.tenant_id = l.tenant_id AND d.applied_line_id = l.id AND d.state = 'applied') z GROUP BY z.method) m),
        'paylater', public.line_paylater_left(l.tenant_id, l.id),
        'last_paid_at', (SELECT max(al.created_at) FROM public.payment_allocations al WHERE al.tenant_id = l.tenant_id AND al.invoice_line_id = l.id AND NOT al.is_simulated),
        'fee', coalesce((public.consultation_recharge_due(l.tenant_id, l.id, greatest(0, public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id)))).fee_amount, 0),
        'units_left', (SELECT least(x.units_left, public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false)) FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x),
        'take_off', public.line_take_off_blocker(l, i),
        'blocked', CASE WHEN i.state <> 'issued' THEN 'invoice_not_issued' WHEN i.patient_id IS NULL THEN 'invoice_without_patient'
                        WHEN i.consultation THEN 'consultation_line'
                        WHEN EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id) THEN 'package_line'
                        WHEN l.receivable_amount > 0 THEN 'line_on_receivable'
                        WHEN l.line_total - l.cancelled_amount - public.kasir_line_paid(l.tenant_id, l.id) > 0 THEN 'line_unpaid'
                        WHEN public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id) <= 0 THEN 'nothing_to_refund' END)
      ORDER BY l.created_at, l.id)
      FROM public.invoice_lines l JOIN public.catalog_versions ci ON ci.tenant_id = l.tenant_id AND ci.id = l.catalog_version_id
     WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.invoice_line_take_off(p_key text, p_line uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  l public.invoice_lines;
  i public.invoices;
  t public.invoice_line_take_offs;
  r public.refunds;
  s record;
  v_block text;
  v_qty integer;
  v_cause text := p ->> 'cause';
  v_dest text := coalesce(p ->> 'destination', 'balance');
  v_reason text := btrim(coalesce(p ->> 'reason', ''));
  v_left numeric;
  v_group numeric;
  v_rem bigint;
  v_value bigint;
  v_unpaid bigint;
  v_cancel bigint;
  v_excess bigint;
  v_cover bigint := 0;
  v_rest bigint := 0;
  v_receipt jsonb;
  v_payout jsonb;
  v_id uuid := public.uuid_generate_v7();
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'quantity' - 'cause' - 'reason' - 'destination' - 'patient_agreed' - 'account' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'quantity') IS DISTINCT FROM 'number' OR (p ->> 'quantity') !~ '^[1-9]\d{0,3}$' OR coalesce(v_cause, '') NOT IN ('clinic','doctor','patient')
     OR v_dest NOT IN ('balance','cash') OR length(v_reason) NOT BETWEEN 3 AND 500 OR p ? 'patient_agreed' AND jsonb_typeof(p -> 'patient_agreed') <> 'boolean'
     OR p ? 'account' AND v_dest <> 'cash' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: take_off' USING ERRCODE = '22023';
  END IF;
  v_qty := (p ->> 'quantity')::integer;
  SELECT * INTO t FROM public.invoice_line_take_offs x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF t.id IS NOT NULL THEN
    IF t.invoice_line_id <> p_line OR t.quantity <> v_qty OR t.cause <> v_cause THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a take-off with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('take_off_id', t.id, 'cancelled', t.cancelled_amount, 'moved', t.moved_amount, 'covered', t.covered_amount, 'refund_id', t.refund_id, 'payout_id', t.payout_id);
  END IF;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.id = p_line;
  SELECT x.* INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = l.invoice_id;
  IF l.id IS NULL OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: line not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT x.* INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = l.invoice_id FOR UPDATE;
  PERFORM 1 FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.invoice_id = i.id ORDER BY x.id FOR UPDATE;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.id = p_line;
  v_block := public.line_take_off_blocker(l, i);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  END IF;
  v_left := public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false);
  v_group := (SELECT x.units_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x);
  IF v_qty > least(v_left, v_group) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: quantity_left' USING ERRCODE = '55000';
  END IF;
  -- The value of these units; the units that stay keep their value rounded down, so the line counts them whole.
  v_rem := l.line_total - l.cancelled_amount - l.moved_to_balance;
  v_value := CASE WHEN v_qty = v_left THEN v_rem ELSE greatest(0, v_rem - floor(l.line_total::numeric * (v_left - v_qty) / l.quantity)) END;
  v_unpaid := l.line_total - l.cancelled_amount - public.kasir_line_paid(l.tenant_id, l.id);
  v_cancel := least(v_value, v_unpaid);
  v_excess := v_value - v_cancel;
  IF v_cancel <= 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: line_paid' USING ERRCODE = '55000';
  END IF;
  UPDATE public.invoice_lines SET cancelled_amount = cancelled_amount + v_cancel WHERE tenant_id = l.tenant_id AND id = l.id RETURNING * INTO l;
  PERFORM public.line_dispensings_drop(l, i, v_group - (SELECT x.units_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x), 'take_off:' || v_id::text, a.staff_id, a.role);
  IF v_excess > 0 THEN
    r.id := public.uuid_generate_v7(); r.tenant_id := a.tenant_id; r.branch_id := i.branch_id; r.patient_id := public.patient_canonical(i.tenant_id, i.patient_id);
    r.invoice_id := i.id; r.invoice_line_id := l.id; r.amount := v_excess; r.destination := 'balance'; r.delivered := false; r.vat_reversed := 0; r.reason := v_reason;
    r.requested_by := a.staff_id; r.requested_as := a.role; r.requested_at := clock_timestamp(); r.command_key := 'take_off:' || v_id::text; r.cause := v_cause; r.kind := 'undelivered';
    r.patient_agreed := (p ->> 'patient_agreed')::boolean;
    SELECT * INTO s FROM public.refund_settle(r, a.staff_id, a.role, NULL);
    r.state := 'paid'; r.vat_reversed := s.o_vat; r.balance_entry_id := s.o_credit; r.paid_by := a.staff_id; r.paid_as := a.role; r.paid_at := clock_timestamp();
    INSERT INTO public.refunds SELECT (r).*;
    v_rest := v_excess - coalesce(s.o_deducted, 0);
    v_cover := least(v_rest, public.kasir_payable(i.tenant_id, i.id));
    IF v_cover > 0 THEN
      v_receipt := public.kasir_record_payment(i, 'take_off_pay:' || v_id::text, jsonb_build_array(jsonb_build_object('method', 'balance', 'amount', v_cover)), NULL, a.staff_id, a.role, clock_timestamp());
    END IF;
    v_rest := v_rest - v_cover;
    IF v_rest > 0 AND public.line_paylater_left(l.tenant_id, l.id) > 0 THEN -- q-market-4: it may pay the rest of this bill, never become balance or cash
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paylater_take_off' USING ERRCODE = '55000';
    END IF;
  ELSIF l.line_total - l.cancelled_amount <= 0 THEN
    PERFORM public.promo_release(l.tenant_id, l.id, 'reserved', 'refunded_full');
  END IF;
  PERFORM public.promo_usage_sync(l.tenant_id, l.id);
  IF v_rest > 0 AND v_dest = 'balance' AND v_cause <> 'patient' AND (p ->> 'patient_agreed')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patient_agreed' USING ERRCODE = '22023';
  END IF;
  IF v_rest > 0 AND v_dest = 'cash' THEN
    v_payout := public.balance_payout_do(a.tenant_id, a.staff_id, a.role, i.branch_id, i.patient_id, 'take_off_out:' || v_id::text, v_rest, v_cause, v_reason, p -> 'account');
  END IF;
  INSERT INTO public.invoice_line_take_offs (id, tenant_id, branch_id, invoice_id, invoice_line_id, quantity, cancelled_amount, moved_amount, covered_amount, refund_id, payout_id, receipt_id,
                                             cause, reason, command_key, taken_by, taken_as)
  VALUES (v_id, a.tenant_id, i.branch_id, i.id, l.id, v_qty, v_cancel, v_excess, v_cover, CASE WHEN v_excess > 0 THEN r.id END, (v_payout ->> 'refund_id')::uuid, (v_receipt ->> 'receipt_id')::uuid,
          v_cause, v_reason, p_key, a.staff_id, a.role);
  PERFORM public.audit_append('money_correction', 'invoice_line', l.id, 'success', 'invoice_line_taken_off');
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
  RETURN jsonb_build_object('take_off_id', v_id, 'cancelled', v_cancel, 'moved', v_excess, 'covered', v_cover, 'refund_id', CASE WHEN v_excess > 0 THEN r.id END, 'payout_id', v_payout ->> 'refund_id');
END
$$;--> statement-breakpoint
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
        LEFT JOIN LATERAL (SELECT CASE WHEN r.by_paylater THEN r.amount ELSE x.money END AS money, CASE WHEN r.by_paylater THEN 0 ELSE x.cash END AS cash
                             FROM public.refund_legs(r.tenant_id, r.patient_id, r.invoice_line_id, r.amount, r.cause) x) g ON r.state IN ('requested','approved') AND r.destination = 'cash' AND r.cause IS NOT NULL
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
               'adjustments', coalesce(sum(l.adjustments), 0), 'net', coalesce(sum(l.net_payable), 0), 'pay_on', b.pay_on,
               'previous', (SELECT jsonb_build_object('period', p.period_key, 'net', (SELECT coalesce(sum(pl.net_payable), 0) FROM public.payout_batch_lines pl WHERE pl.tenant_id = p.tenant_id AND pl.batch_id = p.id))
                              FROM public.payout_batches p WHERE p.tenant_id = b.tenant_id AND p.period_key < b.period_key AND p.state IN ('approved','paid')
                             ORDER BY p.period_key DESC LIMIT 1))
        INTO v FROM public.payout_batches b LEFT JOIN public.payout_batch_lines l ON l.tenant_id = b.tenant_id AND l.batch_id = b.id
       WHERE b.tenant_id = ap.tenant_id AND b.id = ap.subject_id GROUP BY b.tenant_id, b.id, b.period_key, b.pay_on;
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
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.refund_settle(r refunds, p_staff uuid, p_role text, p_method text, OUT o_vat bigint, OUT o_credit uuid, OUT o_cash uuid, OUT o_deducted bigint)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  l public.invoice_lines;
  i public.invoices;
  v_vat bigint;
  dl record;
  v_left numeric;
  v_q numeric;
  v_disp uuid;
  v_fee public.consultation_fees;
  v_group uuid[] := public.line_group(r.tenant_id, r.invoice_line_id);
  g record;
  v_money bigint;
  v_new uuid;
BEGIN
  IF r.kind = 'balance' THEN -- P02 (rulebook 32): the balance itself is paid out; no line, no credit
    o_vat := 0;
    o_deducted := 0;
    o_cash := public.balance_post(r.tenant_id, r.patient_id, r.branch_id, 'cash_refund', -r.amount, jsonb_build_object('source_kind', 'refund', 'source_id', r.id),
                                  'cash_refund:' || r.id::text, p_staff, p_role);
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (r.tenant_id, r.branch_id, 'RefundPaid', 'refund', r.id, p_staff, p_role, jsonb_build_object('refund_id', r.id, 'destination', r.destination, 'method', p_method));
    RETURN;
  END IF;
  -- P05 (rulebook 28): read before the line moves; an older refund pays out everything
  v_money := CASE WHEN r.by_paylater THEN r.amount WHEN r.destination = 'cash' AND r.cause IS NOT NULL THEN (SELECT x.money FROM public.refund_legs(r.tenant_id, r.patient_id, r.invoice_line_id, r.amount, r.cause) x) ELSE r.amount END;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_id;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_line_id FOR UPDATE;
  v_vat := least(l.vat_recognised_amount - l.vat_reversed_amount, CASE WHEN l.line_total = 0 THEN 0 ELSE (l.vat_recognised_amount * r.amount) / greatest(1, l.line_total - l.cancelled_amount) END); -- P05: of what is left of the line
  UPDATE public.invoice_lines SET moved_to_balance = moved_to_balance + r.amount,
         vat_reversed_amount = vat_reversed_amount + v_vat,
         vat_reversed_at = CASE WHEN vat_reversed_amount + v_vat > 0 THEN coalesce(vat_reversed_at, clock_timestamp()) END
   WHERE tenant_id = l.tenant_id AND id = l.id;
  o_vat := v_vat;
  -- T-081 (BILL-36): a refund of the full line value (cash or balance; this one included) releases its promo use; a partial
  -- refund keeps it consumed.
  IF l.line_total - l.cancelled_amount > 0 AND (SELECT coalesce(sum(x.amount), 0) FROM public.refunds x WHERE x.tenant_id = l.tenant_id AND x.invoice_line_id = l.id
                                                  AND x.state = 'paid' AND x.id <> r.id) + r.amount >= l.line_total - l.cancelled_amount THEN
    PERFORM public.promo_release(l.tenant_id, l.id, 'consumed', 'refunded_full');
  END IF;
  o_credit := public.balance_post(r.tenant_id, r.patient_id, r.branch_id, 'from_refund', r.amount,
                                  jsonb_build_object('source_kind', 'refund', 'source_id', r.id), 'refund:' || r.id::text, p_staff, p_role);
  -- T-079 (PR-12, BILL-21, 4c): the last qualifying purchase refunded re-charges the waived fee from this refund, paid from the
  -- balance before any cash leaves; the source's controls are cancelled. A cash refund pays out the rest.
  o_deducted := 0;
  PERFORM public.consultation_controls_cancel(r.tenant_id, l.id, r.amount);
  -- P05 (rulebook 24): only when the patient changed her mind
  IF coalesce(r.cause, 'patient') = 'patient' THEN
    v_fee := public.consultation_recharge_due(r.tenant_id, l.id, r.amount);
  END IF;
  IF v_fee.id IS NOT NULL THEN
    o_deducted := public.consultation_recharge(v_fee, 'refund', r.id, r.amount, p_staff, p_role);
  END IF;
  v_money := least(v_money, r.amount - o_deducted);
  IF r.destination = 'cash' AND v_money > 0 THEN
    o_cash := public.balance_post(r.tenant_id, r.patient_id, r.branch_id, 'cash_refund', -v_money,
                                  jsonb_build_object('source_kind', 'refund', 'source_id', r.id), 'cash_refund:' || r.id::text, p_staff, p_role);
  END IF;
  -- The returned product (scenario 15 J2): back to its dispensed batches and depot, newest batch last.
  IF r.returned_quantity IS NOT NULL THEN
    v_left := r.returned_quantity;
    -- 0188: less what earlier refunds of this line (or of its group) already returned to that batch and depot.
    FOR dl IN SELECT (array_agg(d.id ORDER BY d.handed_at, x.id))[1] AS disp, d.depot_id, x.batch_id,
                     sum(x.quantity) - coalesce((SELECT sum(m.quantity) FROM public.stock_movements m JOIN public.refunds e ON e.tenant_id = m.tenant_id AND e.id = m.source_id
                                                  JOIN public.stock_batches mb ON mb.tenant_id = m.tenant_id AND mb.id = m.batch_id
                                                  WHERE m.tenant_id = r.tenant_id AND m.source_kind = 'refund' AND m.kind = 'return' AND coalesce(mb.returned_from, mb.id) = x.batch_id
                                                    AND m.depot_id = d.depot_id AND e.invoice_line_id = ANY (v_group)), 0) AS quantity
                FROM public.dispensings d JOIN public.dispensing_lines x ON x.tenant_id = d.tenant_id AND x.dispensing_id = d.id
               WHERE d.tenant_id = r.tenant_id AND d.state = 'handed' AND (d.invoice_line_id = l.id OR d.visit_id = i.visit_id) AND public.dispensing_billed_by(d, l)
               GROUP BY d.depot_id, x.batch_id ORDER BY min(d.handed_at), (array_agg(x.id ORDER BY d.handed_at, x.id))[1] LOOP
      EXIT WHEN v_left <= 0;
      CONTINUE WHEN dl.quantity <= 0;
      v_q := least(v_left, dl.quantity);
      IF r.cause IS NULL THEN
        PERFORM public.stock_move_depot(r.tenant_id, dl.batch_id, dl.depot_id, 'return', v_q, NULL, 'refund', r.id, p_staff, p_role, NULL);
      ELSE -- P05 (rulebook 31): a batch of its own, held at once; the batch that is sold does not change
        SELECT nb.id INTO v_new FROM public.stock_batches nb WHERE nb.tenant_id = r.tenant_id AND nb.returned_from = dl.batch_id AND nb.batch_no LIKE '%-R' || upper(left(md5(r.id::text), 8));
        IF v_new IS NULL THEN
          INSERT INTO public.stock_batches (tenant_id, branch_id, item_id, batch_no, expiry, quantity, returned_from, returned_left)
          SELECT ob.tenant_id, ob.branch_id, ob.item_id, left(ob.batch_no, 28) || '-R' || upper(left(md5(r.id::text), 8)), ob.expiry, 0, ob.id, coalesce(r.goods_left, true)
            FROM public.stock_batches ob WHERE ob.tenant_id = r.tenant_id AND ob.id = dl.batch_id
          RETURNING id INTO v_new;
          PERFORM public.stock_move_depot(r.tenant_id, v_new, dl.depot_id, 'return', v_q, NULL, 'refund', r.id, p_staff, p_role, NULL);
          INSERT INTO public.stock_batch_holds (tenant_id, branch_id, batch_id, from_state, to_state, reason, by, "as")
          VALUES (r.tenant_id, r.branch_id, v_new, 'active', 'quarantined', 'Dikembalikan pasien', p_staff, p_role);
          UPDATE public.stock_batches SET state = 'quarantined', hold_reason = 'Dikembalikan pasien', held_by = p_staff, held_at = clock_timestamp()
           WHERE tenant_id = r.tenant_id AND id = v_new;
        ELSE
          PERFORM public.stock_move_depot(r.tenant_id, v_new, dl.depot_id, 'return', v_q, NULL, 'refund', r.id, p_staff, p_role, NULL);
        END IF;
      END IF;
      v_left := v_left - v_q;
      v_disp := dl.disp;
    END LOOP;
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (r.tenant_id, r.branch_id, 'ProductReturned', 'refund', r.id, p_staff, p_role, jsonb_build_object('refund_id', r.id, 'dispensing_id', v_disp));
  END IF;
  -- DEC-090 (3): what the refund takes back undelivered is not handed over any more (0188: a visit product's too).
  SELECT x.units_left, x.units_taken INTO g FROM public.line_group_state(r.tenant_id, r.invoice_line_id, NULL, NULL, 'infinity') x;
  PERFORM public.line_dispensings_drop(l, i, g.units_left - greatest(0, public.line_units_left(r.tenant_id, v_group, g.units_taken, 'infinity', false, r.invoice_line_id, r.amount, r.delivered)),
                                       'refund:' || r.id::text, p_staff, p_role);
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (r.tenant_id, r.branch_id, 'RefundPaid', 'refund', r.id, p_staff, p_role,
          jsonb_build_object('refund_id', r.id, 'destination', r.destination) || CASE WHEN p_method IS NOT NULL THEN jsonb_build_object('method', p_method) ELSE '{}'::jsonb END);
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.refund_pay(p_key text, p_refund uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  r public.refunds;
  i public.invoices;
  s record;
  v_fee public.consultation_fees;
  l public.invoice_lines;
  g record;
  v_cash bigint;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'details' <> '{}'::jsonb OR coalesce(p ->> 'method', '') NOT IN ('cash','transfer','split','paylater')
     OR p ? 'details' AND (p ->> 'method' NOT IN ('transfer','split','paylater') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'bank' - 'reference' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') x WHERE jsonb_typeof(x.value) <> 'string' OR length(x.value #>> '{}') NOT BETWEEN 1 AND 60))
     OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund_pay' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_refund;
  IF r.id IS NULL OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: refund not found' USING ERRCODE = 'P0002';
  END IF;
  IF r.state = 'paid' AND r.pay_key = p_key THEN
    RETURN jsonb_build_object('refund_id', r.id, 'state', r.state,
                              'fee_deducted', coalesce((SELECT f.deducted FROM public.consultation_fees f WHERE f.tenant_id = r.tenant_id AND f.recharge_refund_id = r.id), 0));
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_id;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_refund FOR UPDATE;
  IF r.state <> 'approved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund %', r.state USING ERRCODE = '55000';
  END IF;
  -- T-079 (plan §7.5): a sibling refund to balance may since have made this one absorb the whole re-charge.
  IF r.invoice_line_id IS NOT NULL AND coalesce(r.cause, 'patient') = 'patient' THEN
    v_fee := public.consultation_recharge_due(r.tenant_id, r.invoice_line_id, r.amount);
  END IF;
  IF v_fee.id IS NOT NULL AND v_fee.fee_amount >= r.amount THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refund_absorbed_by_fee' USING ERRCODE = '55000';
  END IF;
  IF r.cause IS NULL AND p ->> 'method' = 'split' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund_pay' USING ERRCODE = '22023';
  END IF;
  -- q-market-4: back through the provider, with its reference; no other money goes that way
  IF coalesce(r.by_paylater, false) <> (p ->> 'method' = 'paylater') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN r.by_paylater THEN 'paylater_back' ELSE 'not_paid_by_paylater' END USING ERRCODE = '55000';
  END IF;
  IF r.by_paylater THEN
    IF coalesce(p #>> '{details,reference}', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{3,59}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: paylater_reference' USING ERRCODE = '22023';
    END IF;
    v_cash := 0;
  ELSIF r.cause IS NOT NULL THEN -- P05 (rulebook 28, 32): only money that came in cash leaves in cash; the rest goes by transfer
    SELECT * INTO g FROM public.refund_legs(r.tenant_id, r.patient_id, r.invoice_line_id, r.amount, r.cause);
    g.money := least(g.money, r.amount - least(coalesce(v_fee.fee_amount, 0), r.amount));
    g.cash := least(g.cash, g.money);
    IF g.money <= 0 THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paid_from_balance' USING ERRCODE = '55000';
    END IF;
    IF p ->> 'method' = 'cash' AND g.cash < g.money THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN g.cash > 0 THEN 'cash_part_only' ELSE 'not_paid_in_cash' END USING ERRCODE = '55000';
    END IF;
    IF p ->> 'method' = 'split' AND (g.cash <= 0 OR g.cash >= g.money) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_split' USING ERRCODE = '55000';
    END IF;
    v_cash := CASE p ->> 'method' WHEN 'transfer' THEN 0 ELSE g.cash END;
  END IF;
  IF NOT coalesce(r.by_paylater, false) AND NOT public.kasir_method_enabled(CASE p ->> 'method' WHEN 'split' THEN 'cash' ELSE p ->> 'method' END, clock_timestamp())
     OR p ->> 'method' = 'split' AND NOT public.kasir_method_enabled('transfer', clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  END IF;
  -- 0188: the treatment may have been performed since the request; what the refund reverses (liability or revenue) follows the delivery now.
  IF r.invoice_line_id IS NOT NULL THEN
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_line_id FOR UPDATE;
  r.delivered := r.delivered OR r.amount > (SELECT x.gross_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x)
                 OR public.difference_delivered(l.tenant_id, l.id); -- 0211: the difference of a performed package session
  END IF;
  SELECT * INTO s FROM public.refund_settle(r, a.staff_id, a.role, p ->> 'method');
  UPDATE public.refunds SET state = 'paid', delivered = r.delivered, vat_reversed = s.o_vat, balance_entry_id = s.o_credit, cash_entry_id = s.o_cash, paid_method = p ->> 'method', paid_cash = v_cash,
         paid_details = p -> 'details', paid_by = a.staff_id, paid_as = a.role, paid_at = clock_timestamp(), pay_key = p_key
   WHERE tenant_id = r.tenant_id AND id = r.id;
  PERFORM public.audit_append('money_correction', 'refund', r.id, 'success', CASE WHEN r.kind = 'balance' THEN 'balance_paid_out' ELSE 'refund_cash_paid' END);
  RETURN jsonb_build_object('refund_id', r.id, 'state', 'paid', 'fee_deducted', coalesce(s.o_deducted, 0));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.refund_get(p_refund uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  r public.refunds;
  g record;
  f public.consultation_fees;
  v_open boolean;
BEGIN
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.id = p_refund;
  IF r.id IS NULL OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: refund not found' USING ERRCODE = 'P0002';
  END IF;
  v_open := r.state IN ('requested','approved') AND r.destination = 'cash' AND r.cause IS NOT NULL;
  IF v_open THEN
    SELECT * INTO g FROM public.refund_legs(r.tenant_id, r.patient_id, r.invoice_line_id, r.amount, r.cause);
    IF r.by_paylater THEN
      g.money := r.amount; g.cash := 0;
    END IF;
    IF r.invoice_line_id IS NOT NULL AND r.cause = 'patient' THEN
      f := public.consultation_recharge_due(r.tenant_id, r.invoice_line_id, r.amount);
    END IF;
    g.money := greatest(0, least(g.money, r.amount - least(coalesce(f.fee_amount, 0), r.amount)));
    g.cash := least(g.cash, g.money);
  ELSE
    SELECT -b.amount AS money, r.paid_cash AS cash INTO g FROM public.balance_entries b WHERE b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id;
  END IF;
  RETURN jsonb_build_object('id', r.id, 'branch_id', r.branch_id, 'patient', public.kasir_patient_json(r.tenant_id, r.patient_id, a.role = 'auditor'),
    'invoice_id', r.invoice_id, 'invoice', (SELECT i.number FROM public.invoices i WHERE i.tenant_id = r.tenant_id AND i.id = r.invoice_id),
    'item', (SELECT cv.name FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id WHERE l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id),
    'amount', r.amount, 'destination', r.destination, 'state', r.state, 'cause', r.cause, 'kind', r.kind, 'returned_quantity', r.returned_quantity, 'goods_left', r.goods_left,
    'reason', CASE WHEN a.role = 'auditor' THEN NULL ELSE r.reason END, 'approval_id', r.approval_id, 'requested_at', r.requested_at, 'paid_at', r.paid_at, 'failure_code', r.failure_code,
    'paid_method', r.paid_method, 'by_paylater', coalesce(r.by_paylater, false), 'money', g.money, 'cash', g.cash, 'fee', CASE WHEN v_open THEN least(coalesce(f.fee_amount, 0), r.amount) END,
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = r.tenant_id AND b.id = r.branch_id),
    'account', (SELECT jsonb_build_object('bank', c.bank, 'last4', c.last4) || CASE WHEN a.role IN ('owner','manager','finance') THEN jsonb_build_object('holder', c.holder, 'number', c.number) ELSE '{}'::jsonb END
                  FROM public.refund_accounts c WHERE c.tenant_id = r.tenant_id AND c.refund_id = r.id AND a.role <> 'auditor'));
END
$$;--> statement-breakpoint

-- ── 4. Receiving. ──
CREATE OR REPLACE FUNCTION public.kasir_method_enabled(p_method text, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((public.setting_value_at('SET-14', NULL, p_at) -> 'metode') ?
    CASE p_method WHEN 'cash' THEN 'tunai' WHEN 'edc' THEN 'edc' WHEN 'transfer' THEN 'transfer' WHEN 'qris' THEN 'qris' WHEN 'qris_manual' THEN 'qris' WHEN 'balance' THEN 'saldo' WHEN 'paylater' THEN 'paylater' ELSE '-' END, false)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payment_receive(p_key text, p_invoice uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  i public.invoices;
  v_at timestamptz := clock_timestamp();
  v_t jsonb;
  v_sum bigint := 0;
  v_r jsonb;
  v_con text;
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice FOR UPDATE;
  IF i.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice %', i.state USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = i.tenant_id AND ap.type = 'invoice_void' AND ap.subject_id = i.id AND ap.state = 'pending') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: void_pending' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'tenders' <> '{}'::jsonb OR jsonb_typeof(p -> 'tenders') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p -> 'tenders') NOT BETWEEN 1 AND 6
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t
                 WHERE jsonb_typeof(t) IS DISTINCT FROM 'object' OR t - 'method' - 'amount' - 'cash_tendered' - 'details' <> '{}'::jsonb
                    OR coalesce(t ->> 'method', '') NOT IN ('cash','edc','transfer','qris','qris_manual','va','payment_link','balance','paylater')
                    OR jsonb_typeof(t -> 'amount') IS DISTINCT FROM 'number' OR (t ->> 'amount') !~ '^[1-9]\d{0,12}$'
                    OR (t ->> 'method' = 'cash') <> (t ? 'cash_tendered')
                    OR t ? 'cash_tendered' AND (jsonb_typeof(t -> 'cash_tendered') IS DISTINCT FROM 'number' OR (t ->> 'cash_tendered') !~ '^[1-9]\d{0,12}$'
                                                 OR (t ->> 'cash_tendered')::bigint < (t ->> 'amount')::bigint)
                    OR t ? 'details' AND (t ->> 'method' NOT IN ('edc','transfer','qris_manual','paylater') OR jsonb_typeof(t -> 'details') IS DISTINCT FROM 'object'
                                          OR (t -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' - 'instalment_months' - 'provider' <> '{}'::jsonb
                                          OR EXISTS (SELECT 1 FROM jsonb_each(t -> 'details') d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)))
     OR (SELECT count(*) FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'cash') > 1
     OR (SELECT count(*) FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'balance') > 1 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tenders' USING ERRCODE = '22023';
  END IF;
  -- HYG-AUDIT-35: a manual QRIS tender carries only its reference (the RRN or transaction id from the merchant app), required.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'qris_manual'
               AND (jsonb_typeof(t -> 'details') IS DISTINCT FROM 'object' OR (t -> 'details') - 'reference' <> '{}'::jsonb
                    OR coalesce(t #>> '{details,reference}', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference' USING ERRCODE = '22023';
  END IF;
  -- One reference pays once per tenant (case-insensitive): not twice in this Terima, not again after an earlier one. The unique
  -- index payments_qris_manual_reference_key settles a race (mapped below).
  IF (SELECT count(*) - count(DISTINCT upper(t #>> '{details,reference}')) FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'qris_manual') > 0
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t JOIN public.payments y
                  ON y.tenant_id = a.tenant_id AND y.method = 'qris_manual' AND upper(y.details ->> 'reference') = upper(t #>> '{details,reference}')
                 WHERE t ->> 'method' = 'qris_manual') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference_used' USING ERRCODE = '22023';
  END IF;
  -- q-market-3, 4: a card instalment, and a paylater with its provider and a reference that pays once (payments_paylater_reference_key settles a race)
  SELECT public.tender_refusal(t ->> 'method', t -> 'details') INTO v_con FROM jsonb_array_elements(p -> 'tenders') t WHERE public.tender_refusal(t ->> 'method', t -> 'details') IS NOT NULL LIMIT 1;
  IF v_con IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: %', v_con USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t WHERE t ->> 'method' = 'paylater' GROUP BY t #>> '{details,provider}', upper(t #>> '{details,reference}') HAVING count(*) > 1)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'tenders') t JOIN public.payments y ON y.tenant_id = a.tenant_id AND y.method = 'paylater'
                   AND upper(y.details ->> 'provider') = upper(t #>> '{details,provider}') AND upper(y.details ->> 'reference') = upper(t #>> '{details,reference}')
                 WHERE t ->> 'method' = 'paylater') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: paylater_reference_used' USING ERRCODE = '22023';
  END IF;
  FOR v_t IN SELECT t FROM jsonb_array_elements(p -> 'tenders') t LOOP
    IF v_t ->> 'method' IN ('qris','va','payment_link') THEN
      RAISE EXCEPTION 'ERR_NOT_AVAILABLE: payment_port' USING ERRCODE = '55000';
    ELSIF NOT public.kasir_method_enabled(v_t ->> 'method', v_at) THEN
      RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
    ELSIF v_t ->> 'method' = 'balance' AND i.patient_id IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_AVAILABLE: balance' USING ERRCODE = '55000';
    END IF;
    v_sum := v_sum + (v_t ->> 'amount')::bigint;
  END LOOP;
  -- Lines in id order, locked; the outstanding is read under the lock.
  PERFORM 1 FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id ORDER BY l.id FOR UPDATE;
  IF public.kasir_payable(i.tenant_id, i.id) = 0 AND public.kasir_outstanding(i.tenant_id, i.id) > 0 THEN -- T-080
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: discount_pending' USING ERRCODE = '55000';
  END IF;
  IF v_sum > public.kasir_payable(i.tenant_id, i.id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: overpayment' USING ERRCODE = '22023';
  END IF;
  PERFORM public.promo_payment_check(i.tenant_id, i.id, p -> 'tenders'); -- q-market-2: a code that asks for its own payment
  IF EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = i.tenant_id AND pk.invoice_id = i.id AND public.kasir_line_paid(pk.tenant_id, pk.invoice_line_id) = 0
               AND v_sum < pk.min_dp) THEN
    RAISE EXCEPTION 'ERR_MIN_DP_NOT_MET: min_dp' USING ERRCODE = 'P0422';
  END IF;
  BEGIN
    v_r := public.kasir_record_payment(i, p_key, p -> 'tenders', NULL, a.staff_id, a.role, v_at);
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_con = CONSTRAINT_NAME;
    IF v_con = 'payments_qris_manual_reference_key' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference_used' USING ERRCODE = '22023';
    ELSIF v_con = 'payments_paylater_reference_key' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: paylater_reference_used' USING ERRCODE = '22023';
    END IF;
    RAISE;
  END;
  PERFORM public.audit_append('money_correction', 'receipt', (v_r ->> 'receipt_id')::uuid, 'success', 'payment_received');
  RETURN jsonb_build_object('receipt_id', v_r -> 'receipt_id', 'number', v_r -> 'number', 'paid', v_r -> 'paid', 'change', v_r -> 'change',
    'outstanding', public.kasir_outstanding(i.tenant_id, i.id));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.deposit_receive(p_key text, p_appointment uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  ap public.appointments;
  v public.catalog_versions;
  b public.branches;
  s record;
  v_at timestamptz;
  v_pkp boolean;
  v_split record;
  v_amount bigint;
  v_number text;
  v_receipt uuid;
  v_pay uuid;
  v_id uuid;
  v_patient uuid;
  v_body text;
  tb public.appointment_deposit_terms;
  v_cutoff smallint;
  v_forfeits boolean;
  v_terms text;
  v_con text;
BEGIN
  -- Roles: kasir_actor admits owner, manager, FO/cashier and finance only (mutation run 1: a second check here was redundant).
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'cash_tendered' - 'details' <> '{}'::jsonb
     OR coalesce(p ->> 'method', '') NOT IN ('cash','edc','transfer','qris_manual','balance')
     OR (p ->> 'method' = 'cash') <> (p ? 'cash_tendered')
     OR p ? 'cash_tendered' AND (jsonb_typeof(p -> 'cash_tendered') IS DISTINCT FROM 'number' OR (p ->> 'cash_tendered') !~ '^[1-9]\d{0,12}$')
     OR p ? 'details' AND (p ->> 'method' NOT IN ('edc','transfer','qris_manual') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' - 'instalment_months' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: deposit' USING ERRCODE = '22023';
  END IF;
  IF public.tender_refusal(p ->> 'method', p -> 'details') IS NOT NULL THEN -- q-market-3
    RAISE EXCEPTION 'ERR_INVALID_INPUT: %', public.tender_refusal(p ->> 'method', p -> 'details') USING ERRCODE = '22023';
  END IF;
  -- DEPOSIT-21: a manual QRIS carries its reference and nothing else, as in payment_receive (0161).
  IF p ->> 'method' = 'qris_manual' AND (jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object' OR (p -> 'details') - 'reference' <> '{}'::jsonb
                                         OR coalesce(p #>> '{details,reference}', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference' USING ERRCODE = '22023';
  END IF;
  PERFORM public.booking_expire_holds(a.tenant_id);
  SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = a.tenant_id AND x.id = p_appointment FOR UPDATE;
  IF ap.id IS NULL OR a.branch_id IS NOT NULL AND ap.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  -- Idempotent replay: the same key on the same appointment returns the deposit.
  SELECT x.id INTO v_id FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.id = v_id AND x.appointment_id = ap.id) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a deposit with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN (SELECT jsonb_build_object('deposit_id', x.id, 'receipt_id', x.receipt_id, 'number', r.number, 'amount', x.amount, 'change', 0, 'replayed', true)
              FROM public.booking_deposits x JOIN public.receipts r ON r.tenant_id = x.tenant_id AND r.id = x.receipt_id WHERE x.tenant_id = a.tenant_id AND x.id = v_id);
  END IF;
  IF ap.state NOT IN ('held','booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF ap.state = 'held' AND ap.hold_until <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: hold_expired' USING ERRCODE = '55000';
  END IF;
  IF ap.state = 'held' AND NOT public.tenant_capability('new_booking') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant does not take new bookings now' USING ERRCODE = '42501';
  END IF;
  -- T-120 ARCH-10 >>
  IF ap.state = 'held' AND ap.channel = 'online' THEN
    PERFORM public.real_patient_gate_assert(a.tenant_id);
  END IF;
  -- T-120 ARCH-10 <<
  IF EXISTS (SELECT 1 FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.appointment_id = ap.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: deposit_exists' USING ERRCODE = '55000';
  END IF;
  v_at := clock_timestamp();
  SELECT * INTO v FROM public.catalog_versions x WHERE x.tenant_id = a.tenant_id AND x.id = ap.catalog_version_id;
  SELECT * INTO s FROM public.deposit_setting(ap.branch_id, v_at);
  IF NOT s.enabled OR NOT v.booking_dp_enabled THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: deposit_off' USING ERRCODE = '55000';
  END IF;
  IF NOT public.deposit_covered(a.tenant_id, v.booking_dp_amount) THEN -- DEPOSIT-15: more than the lawyer's answer covers
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: deposit_over_limit' USING ERRCODE = '55000';
  END IF;
  IF NOT public.appointment_deposit_asked(ap, v) THEN -- DEPOSIT-10
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: deposit_not_asked' USING ERRCODE = '55000';
  END IF;
  -- DEPOSIT-18: the terms at the booking and the terms now; the milder binds and is printed.
  SELECT * INTO tb FROM public.appointment_deposit_terms t WHERE t.tenant_id = a.tenant_id AND t.appointment_id = ap.id AND t.stage = 'booking';
  v_cutoff := least(s.cutoff_hours, coalesce(tb.cutoff_hours, s.cutoff_hours));
  v_forfeits := v_cutoff > 0 AND public.deposit_may_forfeit(a.tenant_id) AND coalesce(tb.forfeits, true);
  IF NOT public.kasir_method_enabled(p ->> 'method', v_at) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  END IF;
  v_amount := v.booking_dp_amount;
  IF p ->> 'method' = 'qris_manual' AND EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = a.tenant_id AND y.method = 'qris_manual'
                                                    AND upper(y.details ->> 'reference') = upper(p #>> '{details,reference}')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference_used' USING ERRCODE = '22023';
  END IF;
  IF p ? 'cash_tendered' AND (p ->> 'cash_tendered')::bigint < v_amount THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: cash_tendered' USING ERRCODE = '22023';
  END IF;
  v_pkp := public.tax_pkp_at(a.tenant_id, v_at, ap.branch_id);
  IF v_pkp AND v.tax_category IN ('taxable_service','taxable_goods') THEN
    PERFORM public.feature_gate_lock('vat_on_invoices');
    IF NOT public.feature_gate_open('vat_on_invoices') THEN
      RAISE EXCEPTION 'ERR_GATE_CLOSED: vat_on_invoices' USING ERRCODE = '42501';
    END IF;
  END IF;
  SELECT * INTO v_split FROM public.tax_vat_split(v_amount, v.tax_category, v_pkp);
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = ap.branch_id;
  v_patient := public.patient_canonical(a.tenant_id, ap.patient_id);
  IF ap.state = 'held' THEN
    UPDATE public.appointments SET state = 'booked', hold_until = NULL WHERE tenant_id = ap.tenant_id AND id = ap.id;
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (a.tenant_id, ap.branch_id, 'AppointmentBooked', 'appointment', ap.id, a.staff_id, a.role, jsonb_build_object('appointment_id', ap.id, 'branch_id', ap.branch_id,
            'patient_id', ap.patient_id, 'catalog_version_id', ap.catalog_version_id, 'performer_staff_id', ap.performer_staff_id, 'channel', ap.channel));
  END IF;
  v_number := public.kasir_next_number(a.tenant_id, b.id, 'KW');
  v_terms := public.deposit_terms_text(replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.'), v_cutoff, v_forfeits, public.deposit_contact(b));
  v_body := (SELECT t.legal_name FROM public.tenants t WHERE t.id = a.tenant_id) || E'\n' || b.name || coalesce(' · ' || b.address, '') || E'\n\nStruk ' || v_number
            || E'\n' || to_char((v_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI')
            || E'\n' || public.kasir_kw_header(a.tenant_id, v_patient, a.staff_id)
            || E'\n\nDP booking ' || v.name || '  Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\nJadwal ' || to_char((ap.starts_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI')
            || E'\n\nSubtotal Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || CASE WHEN v_split.vat > 0 THEN E'\nTermasuk PPN Rp' || replace(to_char(v_split.vat, 'FM999G999G999G999'), ',', '.') ELSE E'\nTanpa PPN' END
            || E'\n\nTotal dibayar Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n' || CASE p ->> 'method' WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN public.tender_words('edc', p -> 'details') WHEN 'balance' THEN 'Saldo pasien' WHEN 'qris_manual' THEN 'QRIS ' || (p #>> '{details,reference}') ELSE 'Transfer' END || ' Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n\n' || v_terms;
  BEGIN
    INSERT INTO public.receipts (tenant_id, branch_id, invoice_id, number, total, body, paper, is_simulated, command_key, issued_by, issued_as, issued_at)
    VALUES (a.tenant_id, b.id, NULL, v_number, v_amount, v_body, '80mm', false, p_key, a.staff_id, a.role, v_at)
    RETURNING id INTO v_receipt;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a receipt with this key exists' USING ERRCODE = '23505';
  END;
  INSERT INTO public.booking_deposits (tenant_id, branch_id, appointment_id, patient_id, catalog_version_id, receipt_id, method, amount, tax_category,
                                       is_pkp_at_receipt, vat_base, vat_amount, vat_recognised_amount, cutoff_hours, forfeits, command_key, received_by, received_as, received_at)
  VALUES (a.tenant_id, b.id, ap.id, v_patient, v.id, v_receipt, p ->> 'method', v_amount, v.tax_category, v_pkp, v_split.base, v_split.vat, v_split.vat,
          v_cutoff, v_forfeits, p_key, a.staff_id, a.role, v_at)
  RETURNING id INTO v_id;
  INSERT INTO public.appointment_deposit_terms (tenant_id, branch_id, appointment_id, stage, required, amount, cutoff_hours, forfeits, terms_version, body, recorded_at)
  VALUES (a.tenant_id, b.id, ap.id, 'receipt', true, v_amount, v_cutoff, v_forfeits, public.deposit_terms_version(), v_terms, v_at);
  BEGIN
  INSERT INTO public.payments (tenant_id, branch_id, receipt_id, seq, invoice_id, patient_id, method, amount, cash_tendered, change_given, details,
                               environment, is_simulated, received_by, received_as, received_at)
  VALUES (a.tenant_id, b.id, v_receipt, 1, NULL, v_patient, p ->> 'method', v_amount, (p ->> 'cash_tendered')::bigint,
          CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount END, p -> 'details', 'production', false, a.staff_id, a.role, v_at)
  RETURNING id INTO v_pay;
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_con = CONSTRAINT_NAME;
    IF v_con = 'payments_qris_manual_reference_key' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: qris_reference_used' USING ERRCODE = '22023';
    END IF;
    RAISE;
  END;
  IF p ->> 'method' = 'balance' THEN -- P02: from the patient's balance, never below zero
    PERFORM public.balance_post(a.tenant_id, v_patient, b.id, 'use', -v_amount, jsonb_build_object('payment_id', v_pay), 'use:' || v_pay::text, a.staff_id, a.role);
  END IF;
  INSERT INTO public.payment_allocations (tenant_id, branch_id, payment_id, booking_deposit_id, amount, vat_portion, method, environment, is_simulated)
  VALUES (a.tenant_id, b.id, v_pay, v_id, v_amount, v_split.vat, p ->> 'method', 'production', false);
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (a.tenant_id, b.id, 'PaymentReceived', 'payment', v_pay, a.staff_id, a.role, jsonb_build_object('payment_id', v_pay, 'deposit_id', v_id)),
         (a.tenant_id, b.id, 'BookingDepositReceived', 'booking_deposit', v_id, a.staff_id, a.role, jsonb_build_object('deposit_id', v_id, 'appointment_id', ap.id, 'payment_id', v_pay));
  PERFORM public.audit_append('money_correction', 'booking_deposit', v_id, 'success', 'booking_deposit_received');
  RETURN jsonb_build_object('deposit_id', v_id, 'receipt_id', v_receipt, 'number', v_number, 'amount', v_amount,
                            'change', CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount ELSE 0 END, 'replayed', false);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_top_up(p_key text, p_patient uuid, p_branch uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  -- The branch: a branch role's own; else the named one, the active one, or the tenant's first by name (r-impl F1).
  v_branch uuid := coalesce(a.branch_id, p_branch, NULLIF(current_setting('app.active_branch_id', true), '')::uuid,
                            (SELECT x.id FROM public.branches x WHERE x.tenant_id = a.tenant_id ORDER BY x.name, x.id LIMIT 1));
  v_patient uuid;
  v_at timestamptz := clock_timestamp();
  v_amount bigint;
  v_number text;
  v_receipt uuid;
  v_pay uuid;
  v_id uuid;
  b public.branches;
  v_body text;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'amount' - 'cash_tendered' - 'details' <> '{}'::jsonb
     OR coalesce(p ->> 'method', '') NOT IN ('cash','edc','transfer') OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,12}$'
     OR (p ->> 'method' = 'cash') <> (p ? 'cash_tendered')
     OR p ? 'cash_tendered' AND (jsonb_typeof(p -> 'cash_tendered') IS DISTINCT FROM 'number' OR (p ->> 'cash_tendered') !~ '^[1-9]\d{0,12}$'
                                   OR (p ->> 'cash_tendered')::bigint < (p ->> 'amount')::bigint)
     OR p ? 'details' AND (p ->> 'method' NOT IN ('edc','transfer') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' - 'instalment_months' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: top_up' USING ERRCODE = '22023';
  END IF;
  IF public.tender_refusal(p ->> 'method', p -> 'details') IS NOT NULL THEN -- q-market-3
    RAISE EXCEPTION 'ERR_INVALID_INPUT: %', public.tender_refusal(p ->> 'method', p -> 'details') USING ERRCODE = '22023';
  END IF;
  IF NOT public.kasir_method_enabled(p ->> 'method', v_at) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = v_branch;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT public.patient_canonical(x.tenant_id, x.id) INTO v_patient FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient;
  IF v_patient IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_amount := (p ->> 'amount')::bigint;
  v_number := public.kasir_next_number(a.tenant_id, b.id, 'KW');
  v_body := (SELECT t.legal_name FROM public.tenants t WHERE t.id = a.tenant_id) || E'\n' || b.name || coalesce(' · ' || b.address, '') || E'\n\nStruk ' || v_number
            || E'\n' || to_char((v_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI')
            || E'\n' || public.kasir_kw_header(a.tenant_id, v_patient, a.staff_id)
            || E'\n\nIsi Saldo  Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n\nSubtotal Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\nTanpa PPN'
            || E'\n\nTotal dibayar Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n' || CASE p ->> 'method' WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN public.tender_words('edc', p -> 'details') ELSE 'Transfer' END || ' Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.');
  BEGIN
    INSERT INTO public.receipts (tenant_id, branch_id, invoice_id, number, total, body, paper, is_simulated, command_key, issued_by, issued_as, issued_at)
    VALUES (a.tenant_id, b.id, NULL, v_number, v_amount, v_body, '80mm', false, p_key, a.staff_id, a.role, v_at)
    RETURNING id INTO v_receipt;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a receipt with this key exists' USING ERRCODE = '23505';
  END;
  INSERT INTO public.balance_top_ups (tenant_id, branch_id, patient_id, receipt_id, amount, command_key, received_by, received_as, received_at)
  VALUES (a.tenant_id, b.id, v_patient, v_receipt, v_amount, p_key, a.staff_id, a.role, v_at)
  RETURNING id INTO v_id;
  INSERT INTO public.payments (tenant_id, branch_id, receipt_id, seq, invoice_id, patient_id, method, amount, cash_tendered, change_given, details,
                               environment, is_simulated, received_by, received_as, received_at)
  VALUES (a.tenant_id, b.id, v_receipt, 1, NULL, v_patient, p ->> 'method', v_amount, (p ->> 'cash_tendered')::bigint,
          CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount END, p -> 'details', 'production', false, a.staff_id, a.role, v_at)
  RETURNING id INTO v_pay;
  INSERT INTO public.payment_allocations (tenant_id, branch_id, payment_id, top_up_id, amount, vat_portion, method, environment, is_simulated)
  VALUES (a.tenant_id, b.id, v_pay, v_id, v_amount, 0, p ->> 'method', 'production', false);
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (a.tenant_id, b.id, 'PaymentReceived', 'payment', v_pay, a.staff_id, a.role, jsonb_build_object('payment_id', v_pay, 'top_up_id', v_id));
  PERFORM public.balance_post(a.tenant_id, v_patient, b.id, 'top_up', v_amount, jsonb_build_object('source_kind', 'balance_top_up', 'source_id', v_id),
                              'top_up:' || v_id::text, a.staff_id, a.role);
  PERFORM public.audit_append('money_correction', 'receipt', v_receipt, 'success', 'balance_topped_up');
  RETURN jsonb_build_object('receipt_id', v_receipt, 'number', v_number, 'top_up_id', v_id, 'change',
                            CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount ELSE 0 END);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.receivable_collect(p_key text, p_receivable uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  r public.receivables;
  b public.branches;
  v_at timestamptz := clock_timestamp();
  v_amount bigint;
  v_open bigint;
  v_number text;
  v_receipt uuid;
  v_pay uuid;
  v_body text;
  v_method text;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'amount' - 'cash_tendered' - 'details' <> '{}'::jsonb
     OR coalesce(p ->> 'method', '') NOT IN ('cash','edc','transfer','balance') OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,12}$'
     OR (p ->> 'method' = 'cash') <> (p ? 'cash_tendered')
     OR p ? 'cash_tendered' AND (jsonb_typeof(p -> 'cash_tendered') IS DISTINCT FROM 'number' OR (p ->> 'cash_tendered') !~ '^[1-9]\d{0,12}$'
                                   OR (p ->> 'cash_tendered')::bigint < (p ->> 'amount')::bigint)
     OR p ? 'details' AND (p ->> 'method' NOT IN ('edc','transfer') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' - 'instalment_months' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: collect' USING ERRCODE = '22023';
  END IF;
  IF public.tender_refusal(p ->> 'method', p -> 'details') IS NOT NULL THEN -- q-market-3
    RAISE EXCEPTION 'ERR_INVALID_INPUT: %', public.tender_refusal(p ->> 'method', p -> 'details') USING ERRCODE = '22023';
  END IF;
  v_method := p ->> 'method';
  v_amount := (p ->> 'amount')::bigint;
  SELECT * INTO r FROM public.receivables x WHERE x.tenant_id = a.tenant_id AND x.id = p_receivable FOR UPDATE;
  IF r.id IS NULL OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: receivable not found' USING ERRCODE = 'P0002';
  END IF;
  IF r.state <> 'open' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: receivable %', r.state USING ERRCODE = '55000';
  END IF;
  v_open := r.amount - r.collected_amount - r.written_off_amount;
  IF v_amount > v_open THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: overpayment' USING ERRCODE = '22023';
  END IF;
  IF NOT public.kasir_method_enabled(v_method, v_at) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = r.tenant_id AND x.id = coalesce(a.branch_id, r.branch_id);
  v_number := public.kasir_next_number(r.tenant_id, b.id, 'KW');
  v_body := (SELECT t.legal_name FROM public.tenants t WHERE t.id = r.tenant_id) || E'\n' || b.name || coalesce(' · ' || b.address, '') || E'\n\nStruk ' || v_number
            || E'\n' || to_char((v_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI')
            || E'\n\nPelunasan piutang pasien ' || (SELECT pt.mrn FROM public.patients pt WHERE pt.tenant_id = r.tenant_id AND pt.id = r.patient_id)
            || E'\n\nTotal dibayar Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\nSisa piutang Rp' || replace(to_char(v_open - v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n' || CASE v_method WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN public.tender_words('edc', p -> 'details') WHEN 'transfer' THEN 'Transfer' ELSE 'Saldo' END
            || ' Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.');
  BEGIN
    INSERT INTO public.receipts (tenant_id, branch_id, invoice_id, number, total, body, paper, is_simulated, command_key, issued_by, issued_as, issued_at)
    VALUES (r.tenant_id, b.id, NULL, v_number, v_amount, v_body, '80mm', false, p_key, a.staff_id, a.role, v_at)
    RETURNING id INTO v_receipt;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a receipt with this key exists' USING ERRCODE = '23505';
  END;
  INSERT INTO public.receivable_collections (tenant_id, branch_id, receivable_id, receipt_id, method, amount, command_key, received_by, received_as, received_at)
  VALUES (r.tenant_id, b.id, r.id, v_receipt, v_method, v_amount, p_key, a.staff_id, a.role, v_at);
  INSERT INTO public.payments (tenant_id, branch_id, receipt_id, seq, invoice_id, patient_id, method, amount, cash_tendered, change_given, details,
                               environment, is_simulated, received_by, received_as, received_at)
  VALUES (r.tenant_id, b.id, v_receipt, 1, NULL, r.patient_id, v_method, v_amount, (p ->> 'cash_tendered')::bigint,
          CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount END, p -> 'details', 'production', false, a.staff_id, a.role, v_at)
  RETURNING id INTO v_pay;
  IF v_method = 'balance' THEN
    PERFORM public.balance_post(r.tenant_id, r.patient_id, b.id, 'use', -v_amount, jsonb_build_object('payment_id', v_pay), 'use:' || v_pay::text, a.staff_id, a.role);
  END IF;
  INSERT INTO public.payment_allocations (tenant_id, branch_id, payment_id, receivable_id, amount, vat_portion, method, environment, is_simulated)
  VALUES (r.tenant_id, b.id, v_pay, r.id, v_amount, 0, v_method, 'production', false);
  -- 0188, 0215: the open amount changed, so the pending request is withdrawn (write_off_sync clears the link) before the state changes.
  IF r.write_off_approval_id IS NOT NULL THEN
    UPDATE public.approvals SET state = 'cancelled', decided_by = a.staff_id, decided_as = a.role, decided_at = clock_timestamp(), decision_reason = CASE WHEN v_amount = v_open THEN 'Piutang lunas dibayar pasien' ELSE 'Sebagian piutang sudah dibayar pasien. Ajukan lagi untuk sisanya bila perlu' END
     WHERE tenant_id = r.tenant_id AND id = r.write_off_approval_id AND state = 'pending';
    IF FOUND THEN
      PERFORM public.audit_append('approval', 'approval', r.write_off_approval_id, 'success', 'approval_cancelled');
      INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
      VALUES (r.tenant_id, r.branch_id, 'ApprovalDecided', 'approval', r.write_off_approval_id, a.staff_id, a.role,
              jsonb_build_object('approval_type', 'write_off', 'outcome', 'cancelled', 'subject_kind', 'receivable', 'subject_id', r.id));
    END IF;
  END IF;
  UPDATE public.receivables SET collected_amount = collected_amount + v_amount,
         state = CASE WHEN collected_amount + v_amount = amount THEN 'collected' ELSE 'open' END
   WHERE tenant_id = r.tenant_id AND id = r.id;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (r.tenant_id, b.id, 'PaymentReceived', 'payment', v_pay, a.staff_id, a.role, jsonb_build_object('payment_id', v_pay, 'receivable_id', r.id)),
         (r.tenant_id, b.id, 'ReceivableCollected', 'receivable', r.id, a.staff_id, a.role, jsonb_build_object('receivable_id', r.id, 'payment_id', v_pay));
  PERFORM public.audit_append('money_correction', 'receivable', r.id, 'success', 'receivable_collected');
  RETURN jsonb_build_object('receipt_id', v_receipt, 'number', v_number, 'open', v_open - v_amount,
                            'change', CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount ELSE 0 END);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.kasir_receipt_body(i public.invoices, p_number text, p_at timestamptz, p_tenders jsonb, OUT body text, OUT paper text, OUT template_version_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b public.branches;
  tv public.document_template_versions;
  vi jsonb := public.vendor_identity();
  v_lines text;
  v_methods text;
  v_vals jsonb;
  rp text;
  v_subtotal bigint;
  v_discount bigint;
  v_total bigint;
  v_vat bigint;
  v_cashier text;
  v_patient public.patients;
  v_now bigint;
  v_before bigint;
  v_left bigint;
  v_part boolean;
  fmt CONSTANT text := 'FM999G999G999G999';
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = i.tenant_id AND x.id = i.branch_id;
  SELECT string_agg(cv.name || ' × ' || l.quantity || '  Rp' || to_char(l.line_total, fmt), E'\n' ORDER BY l.created_at, l.id)
    INTO v_lines FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
   WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  SELECT coalesce(sum(l.unit_price * l.quantity), 0), coalesce(sum(l.discount), 0), coalesce(sum(l.line_total), 0), coalesce(sum(l.vat_amount), 0)
    INTO v_subtotal, v_discount, v_total, v_vat FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  SELECT string_agg(CASE t ->> 'method' WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN public.tender_words('edc', t -> 'details') WHEN 'paylater' THEN public.tender_words('paylater', t -> 'details') WHEN 'transfer' THEN 'Transfer' WHEN 'qris' THEN 'QRIS' WHEN 'qris_manual' THEN 'QRIS (Ref ' || (t #>> '{details,reference}') || ')' WHEN 'va' THEN 'Virtual Account' WHEN 'payment_link' THEN 'Link Bayar' WHEN 'balance' THEN 'Saldo' ELSE t ->> 'method' END
                    || ' Rp' || to_char((t ->> 'amount')::bigint, fmt), ', ')
    INTO v_methods FROM jsonb_array_elements(p_tenders) t;
  SELECT coalesce(sum((t ->> 'amount')::bigint), 0) INTO v_now FROM jsonb_array_elements(p_tenders) t;
  rp := 'Rp' || to_char(v_now, fmt);
  SELECT coalesce(sum(public.kasir_line_paid(l.tenant_id, l.id)), 0) INTO v_before FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  v_left := greatest(0, public.kasir_outstanding(i.tenant_id, i.id) - v_now);
  v_part := v_before > 0 OR v_left > 0;
  SELECT pt.* INTO v_patient FROM public.patients pt WHERE pt.tenant_id = i.tenant_id AND pt.id = public.patient_canonical(i.tenant_id, i.patient_id);
  v_cashier := coalesce((SELECT s.display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = public.app_staff_id()), 'Pembayaran online');
  v_vals := jsonb_build_object(
    'klinik.nama', (SELECT t.legal_name FROM public.tenants t WHERE t.id = i.tenant_id),
    'klinik.npwp', (SELECT t.npwp FROM public.tenants t WHERE t.id = i.tenant_id),
    'cabang.nama', b.name, 'cabang.alamat', b.address,
    'tanggal', to_char((p_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI'),
    'struk.nomor', p_number, 'struk.baris', replace(v_lines, ',', '.'), 'struk.total', replace(rp, ',', '.'), 'struk.metode_bayar', replace(v_methods, ',', '.'),
    'struk.subtotal', replace('Rp' || to_char(v_subtotal, fmt), ',', '.'),
    'struk.diskon', replace('Rp' || to_char(v_discount, fmt), ',', '.'),
    'struk.total_tagihan', replace('Rp' || to_char(v_total, fmt), ',', '.'),
    'struk.ppn', CASE WHEN v_vat > 0 THEN replace('Termasuk PPN Rp' || to_char(v_vat, fmt), ',', '.') ELSE 'Tanpa PPN' END,
    'struk.dibayar_sebelumnya', replace('Rp' || to_char(v_before, fmt), ',', '.'),
    'struk.sisa_tagihan', replace('Rp' || to_char(v_left, fmt), ',', '.'),
    'kasir.nama', v_cashier,
    'pasien.nama', v_patient.full_name,
    'pasien.no_rm', v_patient.mrn,
    'vendor.nama', coalesce(vi ->> 'legal_name', '') || CASE WHEN vi -> 'placeholders' ? 'legal_name' THEN ' (contoh, belum diisi)' ELSE '' END);
  SELECT v.* INTO tv FROM public.document_template_versions v JOIN public.document_templates t ON t.tenant_id = v.tenant_id AND t.id = v.template_id
   WHERE v.tenant_id = i.tenant_id AND v.kind = 'receipt' AND v.state = 'active' AND t.state = 'active'
   ORDER BY v.created_at DESC, v.id DESC LIMIT 1;
  IF tv.id IS NOT NULL THEN
    body := public.template_fill(tv.body || CASE WHEN v_part AND position('{{struk.dibayar_sebelumnya}}' IN tv.body) = 0 AND position('{{struk.sisa_tagihan}}' IN tv.body) = 0
                                                 THEN E'\n\nSudah dibayar sebelumnya {{struk.dibayar_sebelumnya}}\nSisa tagihan {{struk.sisa_tagihan}}' ELSE '' END, v_vals);
    paper := tv.paper;
    template_version_id := tv.id;
    UPDATE public.document_template_versions SET used_at = clock_timestamp() WHERE tenant_id = tv.tenant_id AND id = tv.id AND used_at IS NULL;
  ELSE
    body := public.template_fill(E'{{klinik.nama}}\n{{cabang.nama}} · {{cabang.alamat}}\nNPWP {{klinik.npwp}}\n\nStruk {{struk.nomor}}\n{{tanggal}}\n'
              || CASE WHEN v_patient.id IS NOT NULL THEN E'Pasien {{pasien.nama}} · {{pasien.no_rm}}\n' ELSE '' END
              || E'Kasir {{kasir.nama}}\n\n{{struk.baris}}\n\nSubtotal {{struk.subtotal}}\n'
              || CASE WHEN v_discount > 0 THEN E'Diskon {{struk.diskon}}\n' ELSE '' END
              || E'Total tagihan {{struk.total_tagihan}}\n{{struk.ppn}}\n\n'
              || CASE WHEN v_part THEN E'Sudah dibayar sebelumnya {{struk.dibayar_sebelumnya}}\n' ELSE '' END
              || CASE WHEN v_part THEN 'Dibayar sekarang' ELSE 'Total dibayar' END || E' {{struk.total}}\n{{struk.metode_bayar}}'
              || CASE WHEN v_part THEN E'\nSisa tagihan {{struk.sisa_tagihan}}' ELSE '' END, v_vals);
    paper := '80mm';
  END IF;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.kasir_invoice_get(p_invoice uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  i public.invoices;
  v_mask boolean := a.role = 'auditor';
  v_at timestamptz := clock_timestamp();
  c public.payment_port_configs;
  v_port boolean;
  v_prod_mock boolean;
  v_bal bigint;
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  v_bal := CASE WHEN i.patient_id IS NULL THEN 0 ELSE public.balance_of(i.tenant_id, i.patient_id) END;
  c := public.payment_port_of(i.tenant_id);
  v_port := public.payment_port_usable(c);
  -- BILL-29, scenario PR-68: a production tenant whose port is the mock is not offered QRIS, VA or link at all.
  v_prod_mock := c.id IS NOT NULL AND c.provider = 'mock' AND public.payment_deploy_env() = 'production';
  RETURN public.kasir_invoice_row(i, v_mask) || jsonb_build_object(
    'branch', (SELECT jsonb_build_object('id', b.id, 'name', b.name) FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id),
    'is_pkp_at_issue', i.is_pkp_at_issue, 'patient_balance', CASE WHEN v_mask OR i.patient_id IS NULL THEN NULL ELSE v_bal END, 'voided_at', i.voided_at, 'role', a.role,
    'can_pay', a.role IN ('owner','manager','fo_cashier','finance'),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'name', cv.name, 'quantity', l.quantity, 'unit_price', l.unit_price,
                                 'discount', l.discount, 'discount_kind', l.discount_kind,
                                 'discount_requested', (SELECT ap.amount_rupiah FROM public.approvals ap WHERE ap.tenant_id = l.tenant_id AND ap.id = l.discount_approval_id AND ap.state = 'pending'),
                                 'promo_code', (SELECT pc.code FROM public.promo_usages pu JOIN public.promo_codes pc ON pc.tenant_id = pu.tenant_id AND pc.id = pu.promo_id
                                                 WHERE pu.tenant_id = l.tenant_id AND pu.invoice_line_id = l.id AND pu.release_code IS DISTINCT FROM 'removed'),
                                 'line_total', l.line_total, 'tax_category', l.tax_category, 'vat_amount', l.vat_amount,
                                 'vat_recognised', l.vat_recognised_amount, 'paid', public.kasir_line_paid(l.tenant_id, l.id), 'plan_item_id', l.plan_item_id,
                                 'dispensing', (SELECT jsonb_build_object('id', d.id, 'state', d.state) FROM public.dispensings d WHERE d.tenant_id = l.tenant_id AND d.invoice_line_id = l.id
                                                 ORDER BY (d.state IN ('queued','prepared')) DESC, d.part DESC LIMIT 1))
                                 ORDER BY l.created_at, l.id)
                         FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
                        WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), '[]'::jsonb),
    'receipts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'number', r.number, 'total', r.total, 'issued_at', r.issued_at, 'is_simulated', r.is_simulated,
                                    'payments', (SELECT jsonb_agg(jsonb_build_object('seq', y.seq, 'method', y.method, 'amount', y.amount, 'change', y.change_given, 'instalment_months', y.details ->> 'instalment_months', 'provider', CASE WHEN y.method = 'paylater' THEN y.details ->> 'provider' END) ORDER BY y.seq)
                                                   FROM public.payments y WHERE y.tenant_id = r.tenant_id AND y.receipt_id = r.id)) ORDER BY r.issued_at, r.id)
                            FROM public.receipts r WHERE r.tenant_id = i.tenant_id AND r.invoice_id = i.id), '[]'::jsonb),
    -- QRIS, VA and link: available through a usable port with the channel (QRIS also enabled in SET-14); VA listed only
    -- for a provisioned port that has it (r2 F-4); none of them in production with the mock. HYG-AUDIT-35: manual QRIS (a static sticker,
    -- confirmed in the merchant app, no port) follows the SET-14 QRIS switch and is offered with or without a port.
    'tenders', (SELECT jsonb_agg(jsonb_build_object('method', m.k, 'available', m.ok, 'blocked', m.why) ORDER BY m.o) FROM (VALUES
        (1, 'cash', public.kasir_method_enabled('cash', v_at), CASE WHEN NOT public.kasir_method_enabled('cash', v_at) THEN 'method_disabled' END),
        (2, 'qris', v_port AND 'qris' = ANY (c.channels) AND public.kasir_method_enabled('qris', v_at),
            CASE WHEN NOT v_port OR NOT 'qris' = ANY (coalesce(c.channels, '{}')) THEN 'payment_port' WHEN NOT public.kasir_method_enabled('qris', v_at) THEN 'method_disabled' END),
        (3, 'qris_manual', public.kasir_method_enabled('qris_manual', v_at), CASE WHEN NOT public.kasir_method_enabled('qris_manual', v_at) THEN 'method_disabled' END),
        (4, 'edc', public.kasir_method_enabled('edc', v_at), CASE WHEN NOT public.kasir_method_enabled('edc', v_at) THEN 'method_disabled' END),
        (5, 'transfer', public.kasir_method_enabled('transfer', v_at), CASE WHEN NOT public.kasir_method_enabled('transfer', v_at) THEN 'method_disabled' END),
        (6, 'va', v_port AND 'va' = ANY (c.channels), NULL),
        (7, 'payment_link', v_port AND 'payment_link' = ANY (coalesce(c.channels, '{}')), CASE WHEN NOT (v_port AND 'payment_link' = ANY (coalesce(c.channels, '{}'))) THEN 'payment_port' END),
        (8, 'balance', i.patient_id IS NOT NULL AND v_bal > 0 AND public.kasir_method_enabled('balance', v_at),
            CASE WHEN NOT public.kasir_method_enabled('balance', v_at) THEN 'method_disabled' WHEN i.patient_id IS NULL OR v_bal = 0 THEN 'balance' END),
        (9, 'paylater', public.kasir_method_enabled('paylater', v_at), NULL)) m(o, k, ok, why)
      WHERE (m.k <> 'paylater' OR m.ok) AND NOT (v_prod_mock AND m.k IN ('qris','va','payment_link')) AND NOT (m.k = 'va' AND NOT (v_port AND 'va' = ANY (coalesce(c.channels, '{}'))))),
    'port', CASE WHEN v_port THEN jsonb_build_object('provider', c.provider, 'simulated', c.provider = 'mock') END,
    'charges', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'channel', x.channel, 'amount', x.amount, 'state', x.state, 'order_ref', x.order_ref,
                                   'expires_at', x.expires_at, 'is_simulated', x.is_simulated, 'review_flag', x.review_flag, 'balance_pending', x.balance_pending,
                                   'receipt_id', x.receipt_id) ORDER BY x.created_at DESC, x.id)
                           FROM public.payment_charges x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id), '[]'::jsonb),
    'void', (SELECT jsonb_build_object('approval_id', ap.id, 'state', ap.state, 'requested_at', ap.requested_at,
                                       'reason', CASE WHEN v_mask THEN NULL ELSE ap.request_reason END)
               FROM public.approvals ap WHERE ap.tenant_id = i.tenant_id AND ap.type = 'invoice_void' AND ap.subject_id = i.id
              ORDER BY ap.requested_at DESC LIMIT 1));
END
$function$;--> statement-breakpoint

-- ── 5. Kliring gateway and Setoran. ──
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
CREATE OR REPLACE FUNCTION public.gateway_settlement_record(p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['finance'], NULL);
  v_branch uuid;
  v_method text := p ->> 'method';
  v_ref text := btrim(coalesce(p ->> 'reference', ''));
  v_date date;
  v_gross bigint;
  v_received bigint;
  v_id uuid;
  v_same boolean;
  v_open bigint;
BEGIN
  IF NOT public.tenant_capability('configuration') AND NOT public.tenant_capability('cashier') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: settlements are not available now' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$'
     OR p - 'branch_id' - 'method' - 'settled_on' - 'gross' - 'received' - 'reference' <> '{}'::jsonb
     OR coalesce(v_method, '') NOT IN ('edc','qris','qris_manual','va','payment_link','paylater')
     OR jsonb_typeof(p -> 'gross') IS DISTINCT FROM 'number' OR (p ->> 'gross') !~ '^[0-9]{1,13}$'
     OR jsonb_typeof(p -> 'received') IS DISTINCT FROM 'number' OR (p ->> 'received') !~ '^[0-9]{1,13}$'
     OR coalesce(p ->> 'settled_on', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     OR length(v_ref) NOT BETWEEN 3 AND 80 OR coalesce(p ->> 'branch_id', '') !~ '^[0-9a-fA-F-]{36}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: settlement' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_branch := (p ->> 'branch_id')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END;
  -- a branch of another tenant is the same not-found as a missing one (TEN-1)
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  v_gross := (p ->> 'gross')::bigint;
  v_received := (p ->> 'received')::bigint;
  BEGIN
    v_date := (p ->> 'settled_on')::date;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END;
  -- replay: the same key with the same content returns its row; another content is a conflict
  SELECT x.id, (x.branch_id, x.method, x.settled_on, x.gross, x.received, x.reference) IS NOT DISTINCT FROM (v_branch, v_method, v_date, v_gross, v_received, v_ref)
    INTO v_id, v_same FROM public.gateway_settlements x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    IF NOT v_same THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a settlement with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN v_id;
  END IF;
  IF v_gross < 1 OR v_gross > 1000000000000 OR v_received < 1 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: amount' USING ERRCODE = '22023';
  END IF;
  IF v_received > v_gross THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: received_above_gross' USING ERRCODE = '22023';
  END IF;
  IF v_date > public.safety_today(a.tenant_id, v_branch) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('gateway_settlements:' || a.tenant_id::text, 0));
  IF EXISTS (SELECT 1 FROM public.gateway_settlements x WHERE x.tenant_id = a.tenant_id AND upper(btrim(x.reference)) = upper(v_ref)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: duplicate_reference' USING ERRCODE = '22023';
  END IF;
  -- the open clearing of (branch, method) as of the settlement day: the sub-ledger's own gateway_clearing terms
  v_open := coalesce((SELECT sum(y.amount) FROM public.payments y WHERE y.tenant_id = a.tenant_id AND y.branch_id = v_branch AND y.method = v_method
                        AND NOT y.is_simulated AND public.tax_local_date(a.tenant_id, y.received_at, y.branch_id) <= v_date), 0)
          - coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.branch_id = v_branch AND d.state = 'refunded'
                        AND d.refund_method = v_method AND public.tax_local_date(a.tenant_id, d.decided_at, d.branch_id) <= v_date), 0)
          + CASE WHEN v_method = 'paylater' THEN coalesce((SELECT sum(z.amount) FROM (SELECT r.branch_id, r.paid_at, b.amount FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id WHERE r.tenant_id = a.tenant_id AND r.state = 'paid' AND r.paid_method = 'paylater') z WHERE z.branch_id = v_branch AND public.tax_local_date(a.tenant_id, z.paid_at, z.branch_id) <= v_date), 0) ELSE 0 END -- q-market-4: the entry is negative
          - coalesce((SELECT sum(x.gross) FROM public.gateway_settlements x WHERE x.tenant_id = a.tenant_id AND x.branch_id = v_branch AND x.method = v_method), 0);
  IF v_gross > v_open THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: above_open_clearing' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.gateway_settlements (tenant_id, branch_id, method, settled_on, gross, received, reference, command_key, recorded_by, recorded_as)
  VALUES (a.tenant_id, v_branch, v_method, v_date, v_gross, v_received, v_ref, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v_branch, 'GatewaySettlementReceived', 'gateway_settlement', v_id, jsonb_build_object('settlement_id', v_id));
  PERFORM public.audit_append('money_correction', 'gateway_settlement', v_id, 'success', 'gateway_settlement_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.gateway_settlement_desk(p_from date, p_to date, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.subledger_actor(ARRAY['owner','finance','auditor'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN jsonb_build_object(
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', g.id, 'branch_id', g.branch_id, 'method', g.method, 'day', g.settled_on, 'gross', g.gross, 'received', g.received, 'fee', g.fee, 'reference', g.reference)
                        ORDER BY g.settled_on DESC, g.recorded_at DESC, g.id DESC) FROM public.gateway_settlements g
                       WHERE g.tenant_id = a.tenant_id AND (p_branch IS NULL OR g.branch_id = p_branch) AND g.settled_on BETWEEN p_from AND p_to), '[]'::jsonb),
    -- q-market-3, 4: what was paid in the period by card instalment and per paylater provider, to compare with the statement
    'split', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', q.branch_id, 'method', q.method, 'label', q.label, 'count', q.n, 'amount', q.amount) ORDER BY q.method, q.label, q.branch_id)
                         FROM (SELECT y.branch_id, y.method, CASE y.method WHEN 'edc' THEN y.details ->> 'instalment_months' ELSE y.details ->> 'provider' END AS label, count(*)::int AS n, sum(y.amount)::bigint AS amount
                                 FROM public.payments y WHERE y.tenant_id = a.tenant_id AND (p_branch IS NULL OR y.branch_id = p_branch) AND NOT y.is_simulated
                                  AND (y.method = 'paylater' OR y.method = 'edc' AND y.details ? 'instalment_months')
                                  AND public.tax_local_date(a.tenant_id, y.received_at, y.branch_id) BETWEEN p_from AND p_to GROUP BY 1, 2, 3) q), '[]'::jsonb),
    'open', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', o.branch_id, 'method', o.method, 'amount', o.amount) ORDER BY b.name, o.method) FROM (
        SELECT z.branch_id, z.method, sum(z.amount)::bigint AS amount FROM (
          SELECT y.branch_id, y.method, y.amount FROM public.payments y WHERE y.tenant_id = a.tenant_id AND NOT y.is_simulated AND y.method IN ('edc','qris','qris_manual','va','payment_link','paylater')
          UNION ALL SELECT d.branch_id, d.refund_method, -d.amount FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.state = 'refunded' AND d.refund_method = 'edc'
          UNION ALL SELECT z.branch_id, 'paylater', z.amount FROM (SELECT r.branch_id, r.paid_at, b.amount FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id WHERE r.tenant_id = a.tenant_id AND r.state = 'paid' AND r.paid_method = 'paylater') z
          UNION ALL SELECT g.branch_id, g.method, -g.gross FROM public.gateway_settlements g WHERE g.tenant_id = a.tenant_id) z
         WHERE p_branch IS NULL OR z.branch_id = p_branch GROUP BY z.branch_id, z.method HAVING sum(z.amount) > 0) o JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = o.branch_id), '[]'::jsonb));
END
$$;
