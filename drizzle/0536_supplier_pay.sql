-- 0536_supplier_pay: wgoods (GF-9, PR-24, PR-26). Paying suppliers once a week as finance does it.
--   * supplier_accounts: where a supplier is paid. A new number is proposed by one person and checked by another one before it is used; the old one stays in force
--     until then and every number stays readable. A transfer keeps the account it was sent to.
--   * supplier_payment_record: "exact": the invoices named are paid with exactly the amounts named, or nothing happens (somebody else paid one meanwhile).
--     "po_id": Bayar di Muka, money for goods of one sent PO that did not come yet; at most the value still to come less what was already paid in advance.
--   * The books: what a payment holds above its invoices was nowhere in the journal while the money had left the bank list. It is now an asset, supplier_advance (Uang muka ke
--     pemasok), posted when it is paid; using it for an invoice moves it from there, so the bank is credited once. Payments from before this file keep their old posting.
-- Expand only. Rollback: restore the bodies; the columns stay unread; the journal entries stay. Money, ledger, migration: REVIEW_REQUIRED.
CREATE TABLE public.supplier_accounts (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL CONSTRAINT supplier_accounts_tenant_id_tenants_id_fk REFERENCES public.tenants(id) ON DELETE restrict,
  supplier_id uuid NOT NULL,
  bank text NOT NULL,
  number text NOT NULL,
  holder text NOT NULL,
  note text,
  state text DEFAULT 'waiting' NOT NULL,
  command_key text NOT NULL,
  proposed_by uuid NOT NULL,
  proposed_as text NOT NULL,
  proposed_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  decided_by uuid,
  decided_as text,
  decided_at timestamp with time zone,
  decide_note text,
  CONSTRAINT supplier_accounts_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT supplier_accounts_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT supplier_accounts_check CHECK (length(btrim(bank)) BETWEEN 2 AND 40 AND number ~ '^[0-9]{5,30}$' AND length(btrim(holder)) BETWEEN 2 AND 80 AND (note IS NULL OR length(btrim(note)) BETWEEN 3 AND 300) AND state IN ('waiting','active','rejected','withdrawn','replaced') AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND (state = 'waiting') = (decided_at IS NULL) AND num_nonnulls(decided_at, decided_by, decided_as) IN (0, 3) AND (state NOT IN ('active','rejected','replaced') OR decided_by <> proposed_by) AND (state <> 'rejected' OR length(btrim(decide_note)) BETWEEN 3 AND 300)));--> statement-breakpoint
ALTER TABLE public.supplier_accounts ADD CONSTRAINT supplier_accounts_supplier_id_fk FOREIGN KEY (tenant_id, supplier_id) REFERENCES public.suppliers(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.supplier_accounts ADD CONSTRAINT supplier_accounts_proposed_by_fk FOREIGN KEY (tenant_id, proposed_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.supplier_accounts ADD CONSTRAINT supplier_accounts_decided_by_fk FOREIGN KEY (tenant_id, decided_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE UNIQUE INDEX supplier_accounts_waiting_key ON public.supplier_accounts USING btree (tenant_id, supplier_id) WHERE state = 'waiting';--> statement-breakpoint
CREATE UNIQUE INDEX supplier_accounts_active_key ON public.supplier_accounts USING btree (tenant_id, supplier_id) WHERE state = 'active';--> statement-breakpoint
ALTER TABLE public.supplier_accounts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY supplier_accounts_read ON public.supplier_accounts FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','finance','purchasing','auditor']) AND true);--> statement-breakpoint
GRANT SELECT ON public.supplier_accounts TO clinic_app;--> statement-breakpoint
CREATE POLICY supplier_accounts_operator_read ON public.supplier_accounts FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.supplier_accounts', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.supplier_accounts TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.supplier_accounts', 'tenant-shared', 'purchasing', '{owner,admin_pusat,finance,purchasing,auditor}', 'supplier_account_propose, supplier_account_decide (src/modules/purchasing/accounts)', 'none: one account per supplier for the whole clinic');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.supplier_accounts', 'never');--> statement-breakpoint
CREATE TRIGGER supplier_accounts_no_truncate BEFORE TRUNCATE ON public.supplier_accounts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.supplier_accounts ENABLE ALWAYS TRIGGER supplier_accounts_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.supplier_accounts_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a supplier account is decided once and never changed' USING ERRCODE = '42501';
  END IF;
  IF NOT (OLD.state = 'waiting' AND NEW.state IN ('active','rejected','withdrawn') OR OLD.state = 'active' AND NEW.state = 'replaced' AND (NEW.decided_by, NEW.decided_as, NEW.decided_at) IS NOT DISTINCT FROM (OLD.decided_by, OLD.decided_as, OLD.decided_at)) OR (NEW.id, NEW.tenant_id, NEW.supplier_id, NEW.bank, NEW.number, NEW.holder, NEW.note, NEW.command_key, NEW.proposed_by, NEW.proposed_as, NEW.proposed_at) IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.supplier_id, OLD.bank, OLD.number, OLD.holder, OLD.note, OLD.command_key, OLD.proposed_by, OLD.proposed_as, OLD.proposed_at) THEN
    RAISE EXCEPTION 'a supplier account is decided once and never changed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER supplier_accounts_guard BEFORE UPDATE OR DELETE ON public.supplier_accounts FOR EACH ROW EXECUTE FUNCTION public.supplier_accounts_guard();--> statement-breakpoint
ALTER TABLE public.supplier_accounts ENABLE ALWAYS TRIGGER supplier_accounts_guard;--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('supplier_account_check', 'Rekening pemasok perlu diperiksa', '{finance,owner}', '{supplier}', false);--> statement-breakpoint
CREATE FUNCTION public.supplier_account_propose(p_key text, p_supplier uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['purchasing','finance','admin_pusat','owner'], 'operations', NULL);
  v_number text := regexp_replace(coalesce(p ->> 'number', ''), '[ .-]', '', 'g');
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'bank' - 'number' - 'holder' - 'note' <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: account' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.suppliers s WHERE s.tenant_id = a.tenant_id AND s.id = p_supplier FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: supplier not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.supplier_accounts x WHERE x.tenant_id = a.tenant_id AND x.supplier_id = p_supplier AND x.state = 'waiting') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: account_waiting' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.supplier_accounts x WHERE x.tenant_id = a.tenant_id AND x.supplier_id = p_supplier AND x.state = 'active' AND x.number = v_number
              AND lower(btrim(x.bank)) = lower(btrim(p ->> 'bank')) AND lower(btrim(x.holder)) = lower(btrim(p ->> 'holder'))) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: account_same' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.supplier_accounts (tenant_id, supplier_id, bank, number, holder, note, command_key, proposed_by, proposed_as)
    VALUES (a.tenant_id, p_supplier, btrim(p ->> 'bank'), v_number, btrim(p ->> 'holder'), NULLIF(btrim(coalesce(p ->> 'note', '')), ''), p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation OR not_null_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: account' USING ERRCODE = '22023';
            WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: an account with this key exists' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'supplier', p_supplier, 'success', 'supplier_account_proposed');
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
  SELECT a.tenant_id, 'supplier_account_check', r, NULL, 'supplier', p_supplier, a.staff_id FROM unnest(ARRAY['finance','owner']) r WHERE r <> a.role;
  RETURN v_id;
END
$$;--> statement-breakpoint
-- approve | reject (a note) by another person of finance, admin pusat or the owner; withdraw by who proposed it.
CREATE FUNCTION public.supplier_account_decide(p_account uuid, p_action text, p_note text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(CASE WHEN p_action = 'withdraw' THEN ARRAY['purchasing','finance','admin_pusat','owner'] ELSE ARRAY['finance','admin_pusat','owner'] END, 'operations', NULL);
  x public.supplier_accounts;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('approve','reject','withdraw') OR p_action = 'reject' AND length(btrim(coalesce(p_note, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: account_decision' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.suppliers s WHERE s.tenant_id = a.tenant_id AND s.id = (SELECT y.supplier_id FROM public.supplier_accounts y WHERE y.tenant_id = a.tenant_id AND y.id = p_account) FOR UPDATE;
  SELECT * INTO x FROM public.supplier_accounts y WHERE y.tenant_id = a.tenant_id AND y.id = p_account FOR UPDATE;
  IF x.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: account not found' USING ERRCODE = 'P0002';
  END IF;
  IF x.state <> 'waiting' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: account_decided' USING ERRCODE = '55000';
  END IF;
  IF (p_action = 'withdraw') <> (x.proposed_by = a.staff_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: %', CASE WHEN p_action = 'withdraw' THEN 'account_not_yours' ELSE 'account_own' END USING ERRCODE = '42501';
  END IF;
  IF p_action = 'approve' THEN
    UPDATE public.supplier_accounts SET state = 'replaced' WHERE tenant_id = a.tenant_id AND supplier_id = x.supplier_id AND state = 'active';
  END IF;
  UPDATE public.supplier_accounts SET state = CASE p_action WHEN 'approve' THEN 'active' WHEN 'reject' THEN 'rejected' ELSE 'withdrawn' END, decided_by = a.staff_id, decided_as = a.role, decided_at = clock_timestamp(),
         decide_note = NULLIF(btrim(coalesce(p_note, '')), '') WHERE tenant_id = a.tenant_id AND id = x.id;
  PERFORM public.audit_append('settings_change', 'supplier', x.supplier_id, 'success', 'supplier_account_' || CASE p_action WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'withdrawn' END);
END
$$;--> statement-breakpoint
-- The account in force and the one that waits, of one supplier (with every number before) or of all.
CREATE FUNCTION public.supplier_accounts_list(p_supplier uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','finance','purchasing','auditor']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read supplier accounts' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'supplier_id', x.supplier_id, 'bank', x.bank, 'number', x.number, 'holder', x.holder, 'note', x.note, 'state', x.state, 'proposed_at', x.proposed_at,
           'proposed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.proposed_by), 'decided_at', x.decided_at, 'decide_note', x.decide_note,
           'decided_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.decided_by),
           'own', x.proposed_by = a.staff_id, 'may_decide', x.state = 'waiting' AND x.proposed_by <> a.staff_id AND a.role IN ('finance','admin_pusat','owner')) ORDER BY x.proposed_at DESC, x.id DESC)
    FROM public.supplier_accounts x WHERE x.tenant_id = a.tenant_id AND (x.supplier_id = p_supplier OR p_supplier IS NULL AND x.state IN ('active','waiting'))), '[]'::jsonb);
END
$$;--> statement-breakpoint
ALTER TABLE public.supplier_payments ADD COLUMN po_id uuid, ADD COLUMN account_id uuid, ADD COLUMN advance_amount bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE public.supplier_payments ADD CONSTRAINT supplier_payments_po_fk FOREIGN KEY (tenant_id, po_id) REFERENCES public.purchase_orders(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.supplier_payments ADD CONSTRAINT supplier_payments_account_fk FOREIGN KEY (tenant_id, account_id) REFERENCES public.supplier_accounts(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.supplier_payments ADD CONSTRAINT supplier_payments_advance_check CHECK (advance_amount BETWEEN 0 AND amount AND (account_id IS NULL OR method = 'bank_transfer'));--> statement-breakpoint
CREATE INDEX supplier_payments_po_idx ON public.supplier_payments USING btree (tenant_id, po_id) WHERE po_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE public.supplier_payment_allocations ADD COLUMN from_advance boolean DEFAULT false NOT NULL;--> statement-breakpoint
GRANT SELECT (po_id, account_id, advance_amount) ON public.supplier_payments TO clinic_app;--> statement-breakpoint
GRANT SELECT (from_advance) ON public.supplier_payment_allocations TO clinic_app;--> statement-breakpoint
-- What of a live payment is still an advance, and what a PO can still take: the value to come less the advances not used yet.
CREATE FUNCTION public.supplier_advance_left(pm public.supplier_payments) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN pm.state = 'live' THEN pm.advance_amount - coalesce((SELECT sum(x.amount) FROM public.supplier_payment_allocations x WHERE x.tenant_id = pm.tenant_id AND x.payment_id = pm.id AND x.from_advance AND NOT x.reversed), 0) ELSE 0 END::bigint
$$;--> statement-breakpoint
CREATE FUNCTION public.po_advance_open(p_tenant uuid, p_po uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT greatest(0, (SELECT coalesce(sum(round(l.ordered_qty * l.unit_price) - round(l.received_qty * l.unit_price)), 0) FROM public.purchase_order_lines l WHERE l.tenant_id = p_tenant AND l.po_id = p_po AND l.active)
       - coalesce((SELECT sum(public.supplier_advance_left(pm)) FROM public.supplier_payments pm WHERE pm.tenant_id = p_tenant AND pm.po_id = p_po), 0))::bigint
$$;--> statement-breakpoint
-- The orders of a branch that can be paid in advance (finance).
CREATE FUNCTION public.supplier_advance_orders(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_cost_reader(p_branch);
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', po.id, 'number', po.number, 'supplier_id', po.supplier_id, 'supplier_name', s.name, 'total', public.po_total(po.tenant_id, po.id), 'left', q.n, 'sent_at', po.sent_at,
             'blocked', public.supplier_advance_block(po.tenant_id, po.branch_id, po.supplier_id)) ORDER BY po.sent_at DESC, po.id)
    FROM public.purchase_orders po JOIN public.suppliers s ON s.tenant_id = po.tenant_id AND s.id = po.supplier_id CROSS JOIN LATERAL (SELECT public.po_advance_open(po.tenant_id, po.id) AS n) q
   WHERE po.tenant_id = a.tenant_id AND po.branch_id = a.branch_id AND po.state IN ('sent','partially_received') AND q.n > 0), '[]'::jsonb);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.supplier_payments_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'supplier payments are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'live' OR NEW.allocated_amount <> 0 OR NEW.advance_amount <> 0 THEN
      RAISE EXCEPTION 'a payment opens live with nothing allocated' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.supplier_id, NEW.amount, NEW.method, NEW.paid_on, NEW.reference, NEW.command_key, NEW.recorded_at, NEW.recorded_by, NEW.po_id, NEW.account_id)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.supplier_id, OLD.amount, OLD.method, OLD.paid_on, OLD.reference, OLD.command_key, OLD.recorded_at, OLD.recorded_by, OLD.po_id, OLD.account_id)
     OR NEW.advance_amount <> OLD.advance_amount AND (OLD.advance_amount <> 0 OR OLD.recorded_at < transaction_timestamp()) -- 0536: set once, while it is recorded
     OR OLD.state = 'reversed'
     OR NEW.allocated_amount <> coalesce((SELECT sum(x.amount) FROM public.supplier_payment_allocations x WHERE x.tenant_id = NEW.tenant_id AND x.payment_id = NEW.id AND NOT x.reversed), 0) THEN
    RAISE EXCEPTION 'a payment keeps its amount; allocated follows its live allocations' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payables_allocate(pm supplier_payments, p_invoice uuid, p_amount bigint, p_key text)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  inv public.supplier_invoices;
  v_take bigint;
BEGIN
  SELECT * INTO inv FROM public.supplier_invoices x WHERE x.tenant_id = pm.tenant_id AND x.id = p_invoice FOR UPDATE;
  IF NOT FOUND OR inv.branch_id <> pm.branch_id OR inv.supplier_id <> pm.supplier_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  -- 0234 (BILLING-PO-BYPASS)
  IF public.payable_block(inv.tenant_id, inv.id) IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: %', public.payable_block(inv.tenant_id, inv.id) USING ERRCODE = '42501';
  END IF;
  SELECT x.amount - x.allocated_amount INTO v_take FROM public.supplier_payments x WHERE x.tenant_id = pm.tenant_id AND x.id = pm.id;
  v_take := least(coalesce(p_amount, v_take), v_take, CASE WHEN inv.state = 'open' THEN inv.total - inv.paid_amount - inv.credited_amount ELSE 0 END);
  IF v_take <= 0 THEN
    RETURN 0;
  END IF;
  BEGIN
    INSERT INTO public.supplier_payment_allocations (tenant_id, branch_id, supplier_id, payment_id, invoice_id, amount, command_key, from_advance)
    VALUES (pm.tenant_id, pm.branch_id, pm.supplier_id, pm.id, inv.id, v_take, p_key, (SELECT x.advance_amount > 0 FROM public.supplier_payments x WHERE x.tenant_id = pm.tenant_id AND x.id = pm.id));
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: an allocation with this key exists' USING ERRCODE = '23505';
  END;
  UPDATE public.supplier_invoices SET paid_amount = paid_amount + v_take,
         state = CASE WHEN paid_amount + v_take + credited_amount = total THEN 'paid' ELSE 'open' END
   WHERE tenant_id = inv.tenant_id AND id = inv.id;
  UPDATE public.supplier_payments SET allocated_amount = allocated_amount + v_take WHERE tenant_id = pm.tenant_id AND id = pm.id;
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (pm.branch_id, 'SupplierPaymentAllocated', 'supplier_payment', pm.id, jsonb_build_object('payment_id', pm.id, 'invoice_id', inv.id));
  RETURN v_take;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.supplier_payment_record(p_key text, p_branch uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.payables_actor(ARRAY['finance'], p_branch);
  v_id uuid;
  pm public.supplier_payments;
  po public.purchase_orders;
  v_account uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'supplier_id' - 'amount' - 'method' - 'paid_on' - 'reference' - 'allocations' - 'po_id' - 'exact' <> '{}'::jsonb
     OR p ? 'exact' AND (p -> 'exact' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(p -> 'allocations') IS DISTINCT FROM 'array')
     OR p ? 'po_id' AND (p ? 'allocations' OR coalesce(p ->> 'po_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
     OR public.payables_money(p -> 'amount') IS NULL OR coalesce(p ->> 'method', '') NOT IN ('cash','bank_transfer')
     OR public.payables_date(p ->> 'paid_on') IS NULL
     OR p ? 'reference' AND coalesce(p ->> 'reference', '') !~ '^[A-Za-z0-9][A-Za-z0-9./ -]{0,39}$'
     OR coalesce(p ->> 'supplier_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: payment' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.tenant_id = a.tenant_id AND s.id = (p ->> 'supplier_id')::uuid) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: supplier not found' USING ERRCODE = 'P0002';
  END IF;
  IF p ? 'po_id' THEN -- 0536: Bayar di Muka
    po := public.po_locked(a.tenant_id, a.branch_id, (p ->> 'po_id')::uuid);
    IF po.supplier_id::text <> p ->> 'supplier_id' OR po.state NOT IN ('sent','partially_received') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: po_not_waiting' USING ERRCODE = '55000';
    END IF;
    IF public.payables_money(p -> 'amount') > public.po_advance_open(a.tenant_id, po.id) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: advance_above_po' USING ERRCODE = '22023';
    END IF;
    IF public.supplier_advance_block(a.tenant_id, a.branch_id, po.supplier_id) IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: %', public.supplier_advance_block(a.tenant_id, a.branch_id, po.supplier_id) USING ERRCODE = '42501';
    END IF;
  END IF;
  IF p ->> 'method' = 'bank_transfer' THEN
    v_account := (SELECT x.id FROM public.supplier_accounts x WHERE x.tenant_id = a.tenant_id AND x.supplier_id = (p ->> 'supplier_id')::uuid AND x.state = 'active');
  END IF;
  BEGIN
    INSERT INTO public.supplier_payments (tenant_id, branch_id, supplier_id, amount, method, paid_on, reference, command_key, recorded_by, po_id, account_id)
    VALUES (a.tenant_id, a.branch_id, (p ->> 'supplier_id')::uuid, public.payables_money(p -> 'amount'), p ->> 'method', p ->> 'paid_on', p ->> 'reference', p_key, a.staff_id, po.id, v_account)
    RETURNING * INTO pm;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a payment with this key exists' USING ERRCODE = '23505';
  END;
  IF po.id IS NULL THEN
    PERFORM public.payables_allocate_many(pm, p -> 'allocations', p_key);
    -- 0536: every invoice got what was named for it and nothing is left over; otherwise one of them changed since the list was read
    IF p ? 'exact' AND ((SELECT x.amount <> x.allocated_amount FROM public.supplier_payments x WHERE x.tenant_id = pm.tenant_id AND x.id = pm.id)
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'allocations') t WHERE NOT EXISTS (SELECT 1 FROM public.supplier_payment_allocations x WHERE x.tenant_id = pm.tenant_id AND x.payment_id = pm.id
                     AND x.invoice_id::text = t ->> 'invoice_id' AND x.amount = public.payables_money(t -> 'amount')))) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice_changed' USING ERRCODE = '55000';
    END IF;
  END IF;
  UPDATE public.supplier_payments SET advance_amount = amount - allocated_amount WHERE tenant_id = pm.tenant_id AND id = pm.id AND allocated_amount < amount;
  IF FOUND THEN
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (pm.branch_id, 'SupplierAdvancePaid', 'supplier_payment', pm.id, jsonb_build_object('payment_id', pm.id));
  END IF;
  PERFORM public.audit_append('money_correction', 'supplier_payment', pm.id, 'success', 'supplier_payment_recorded');
  RETURN pm.id;
END
$function$;--> statement-breakpoint
CREATE FUNCTION public.ledger_rule_supplier_advance(p_tenant uuid, p_payment uuid, p_reversed boolean, p_event uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
DECLARE
  pm public.supplier_payments;
  v_paid text;
  v_id uuid;
BEGIN
  SELECT * INTO pm FROM public.supplier_payments y WHERE y.tenant_id = p_tenant AND y.id = p_payment;
  IF pm.id IS NULL OR pm.advance_amount = 0 THEN
    RETURN NULL;
  END IF;
  v_paid := public.ledger_cash_out(pm.method, public.tax_local_date(p_tenant, pm.recorded_at, pm.branch_id));
  -- posted from the fact, whichever event is consumed first
  v_id := public.ledger_post(p_tenant, 'auto', 'supplier_advance_paid:' || pm.id, 'SupplierAdvancePaid', 'supplier_payment', pm.id, CASE WHEN NOT p_reversed THEN p_event END,
    public.tax_local_date(p_tenant, pm.recorded_at, pm.branch_id), jsonb_build_array(public.jl('supplier_advance', pm.branch_id, pm.advance_amount, 0), public.jl(v_paid, pm.branch_id, 0, pm.advance_amount)), NULL, NULL, NULL);
  IF p_reversed AND pm.state = 'reversed' THEN
    v_id := public.ledger_post(p_tenant, 'reversal', 'supplier_advance_reversed:' || pm.id, 'SupplierPaymentReversed', 'supplier_payment', pm.id, p_event,
      public.tax_local_date(p_tenant, pm.reversed_at, pm.branch_id),
      jsonb_build_array(public.jl(coalesce(public.ledger_paid_from(p_tenant, 'supplier_advance_paid:' || pm.id), v_paid), pm.branch_id, pm.advance_amount, 0), public.jl('supplier_advance', pm.branch_id, 0, pm.advance_amount)),
      'Pembayaran pemasok dibatalkan', NULL, (SELECT j.id FROM public.journal_entries j WHERE j.tenant_id = p_tenant AND j.posting_key = 'supplier_advance_paid:' || pm.id));
  END IF;
  RETURN v_id;
END
$$;--> statement-breakpoint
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
      jsonb_build_array(public.jl('accounts_payable', x.branch_id, x.amount, 0), public.jl(CASE WHEN x.from_advance THEN 'supplier_advance' ELSE v_paid END, x.branch_id, 0, x.amount)), NULL, NULL, NULL);
    IF NOT p_reversed THEN
      v_last := coalesce(v_id, v_last);
    ELSIF x.reversed THEN
      v_last := coalesce(public.ledger_post(p_tenant, 'reversal', 'supplier_payment_reversed:' || x.id, 'SupplierPaymentReversed', 'supplier_payment_allocation', x.id, p_event,
        public.tax_local_date(p_tenant, pm.reversed_at, x.branch_id),
        jsonb_build_array(public.jl(CASE WHEN x.from_advance THEN 'supplier_advance' ELSE coalesce(public.ledger_paid_from(p_tenant, 'supplier_payment_allocated:' || x.id), v_paid) END, x.branch_id, x.amount, 0), public.jl('accounts_payable', x.branch_id, 0, x.amount)), 'Pembayaran pemasok dibatalkan', NULL,
        (SELECT j.id FROM public.journal_entries j WHERE j.tenant_id = p_tenant AND j.posting_key = 'supplier_payment_allocated:' || x.id)), v_last);
    END IF;
  END LOOP;
  IF p_reversed THEN
    v_last := coalesce(public.ledger_rule_supplier_advance(p_tenant, p_payment, true, p_event), v_last); -- 0536
  END IF;
  RETURN v_last;
END
$function$;--> statement-breakpoint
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
    WHEN 'PaymentMethodCorrected' THEN public.ledger_rule_method_corrected(e.tenant_id, (p ->> 'correction_id')::uuid, e.id) -- 0356
    WHEN 'TreatmentFinished' THEN public.ledger_rule_treatment_finished(e.tenant_id, (p ->> 'execution_id')::uuid, e.id)
    WHEN 'SessionRedeemed' THEN public.ledger_rule_session_redeemed(e.tenant_id, (p ->> 'session_id')::uuid, e.id)
    WHEN 'ConsultationFeeCharged' THEN public.ledger_rule_consultation_charged(e.tenant_id, (p ->> 'invoice_line_id')::uuid, e.id)
    WHEN 'MedicationDispensed' THEN public.ledger_rule_product_handed(e.tenant_id, (p ->> 'dispensing_id')::uuid, e.id) -- P03
    WHEN 'MedicineCompounded' THEN public.ledger_rule_stock(e.tenant_id, 'compounding', (p ->> 'compounding_id')::uuid, 'consume', e.id) -- 0253 (P17)
    WHEN 'StockSampled' THEN public.ledger_rule_stock(e.tenant_id, 'stock_sample', (p ->> 'sample_id')::uuid, 'waste', e.id) -- P03 (0233)
    WHEN 'StockTakenOut' THEN public.ledger_rule_stock(e.tenant_id, 'stock_out', (p ->> 'out_id')::uuid, 'waste', e.id) -- g-goods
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
    WHEN 'PaySheetApproved' THEN public.ledger_rule_pay_sheet(e.tenant_id, (p ->> 'sheet_id')::uuid, false, e.id) -- 0500
    WHEN 'PaySheetPaid' THEN public.ledger_rule_pay_sheet(e.tenant_id, (p ->> 'sheet_id')::uuid, true, e.id)
    WHEN 'CommissionPaid' THEN public.ledger_rule_commission(e.tenant_id, 'paid', (p ->> 'batch_id')::uuid, e.id)
    WHEN 'StockTransferred' THEN public.ledger_rule_stock_transferred(e.tenant_id, (p ->> 'transfer_id')::uuid, p ->> 'state', e.id)
    WHEN 'GoodsReceived' THEN public.ledger_rule_goods_received(e.tenant_id, (p ->> 'receipt_id')::uuid, e.id)
    WHEN 'GoodsReceiptReversed' THEN public.ledger_rule_goods_receipt_reversed(e.tenant_id, (p ->> 'receipt_id')::uuid, e.id) -- N09 (0234)
    WHEN 'SupplierInvoiceRecorded' THEN public.ledger_rule_supplier_invoice(e.tenant_id, (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'ExpenseRecorded' THEN public.ledger_rule_expense(e.tenant_id, (p ->> 'expense_id')::uuid, false, e.id)
    WHEN 'ExpenseReversed' THEN public.ledger_rule_expense(e.tenant_id, (p ->> 'expense_id')::uuid, true, e.id)
    WHEN 'SupplierPaymentAllocated' THEN public.ledger_rule_supplier_payment(e.tenant_id, (p ->> 'payment_id')::uuid, (p ->> 'invoice_id')::uuid, false, e.id)
    WHEN 'SupplierAdvancePaid' THEN public.ledger_rule_supplier_advance(e.tenant_id, (p ->> 'payment_id')::uuid, false, e.id) -- 0536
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
    WHEN 'GatewaySettlementReversed' THEN public.ledger_rule_gateway_settlement_reversed(e.tenant_id, (p ->> 'settlement_id')::uuid, e.id) -- u-close-money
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
CREATE OR REPLACE FUNCTION public.ledger_seed_accounts(p_tenant uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  INSERT INTO public.ledger_accounts (tenant_id, key, label, class, system)
  SELECT p_tenant, x.k, x.l, x.c, 'system' FROM (VALUES
    ('cash_shift', 'Kas (shift)', 'asset'), ('petty_cash', 'Kas kecil', 'asset'), ('cash_transit', 'Uang dalam perjalanan ke bank', 'asset'), ('bank', 'Bank', 'asset'),
    ('gateway_clearing', 'Kliring gateway', 'asset'), ('patient_receivable', 'Piutang pasien', 'asset'),
    ('staff_receivable', 'Piutang staf', 'asset'), ('supplier_receivable', 'Piutang pemasok (nota kredit)', 'asset'), ('supplier_advance', 'Uang muka ke pemasok', 'asset'),
    ('inventory', 'Persediaan', 'asset'), ('vat_input', 'PPN masukan', 'asset'), ('vat_paid_balance', 'PPN dibayar atas saldo pasien', 'asset'), ('inter_branch_clearing', 'Kliring antarcabang', 'asset'),
    ('liability_paid_not_delivered', 'Kewajiban kontrak — dibayar belum diberikan', 'liability'),
    ('liability_packages', 'Kewajiban kontrak — paket', 'liability'),
    ('liability_patient_balance', 'Kewajiban kontrak — saldo pasien', 'liability'),
    ('liability_booking_dp', 'Kewajiban kontrak — DP booking', 'liability'),
    ('vat_payable', 'PPN keluaran terutang', 'liability'), ('commission_payable', 'Utang komisi', 'liability'),
    ('wages_payable', 'Utang gaji', 'liability'), ('income_tax_payable', 'Utang PPh 21', 'liability'),
    ('grni', 'Barang diterima belum ditagih', 'liability'), ('accounts_payable', 'Utang usaha', 'liability'),
    ('opening_balance_equity', 'Ekuitas saldo awal', 'equity'),
    ('revenue_treatment', 'Pendapatan tindakan', 'revenue'), ('revenue_product', 'Pendapatan produk', 'revenue'),
    ('revenue_consultation', 'Pendapatan konsultasi', 'revenue'), ('other_income', 'Pendapatan lain-lain', 'revenue'),
    ('cogs', 'Harga pokok penjualan', 'expense'), ('materials_cost', 'Biaya bahan', 'expense'), ('waste_expense', 'Biaya bahan terbuang', 'expense'),
    ('bad_debt_expense', 'Beban piutang tak tertagih', 'expense'), ('merchant_fee_expense', 'Beban biaya merchant', 'expense'),
    ('commission_expense', 'Beban komisi', 'expense'), ('purchase_price_variance', 'Selisih harga pembelian', 'expense'),
    ('branch_expense', 'Beban operasional cabang', 'expense'), ('staff_pay_expense', 'Beban uang duduk dan bonus', 'expense')
  ) AS x(k, l, c)
  ON CONFLICT (tenant_id, key) DO NOTHING
$function$;--> statement-breakpoint
SELECT public.ledger_seed_accounts(t.id) FROM public.tenants t;--> statement-breakpoint
UPDATE public.event_consumers SET event_types = ARRAY(SELECT DISTINCT t FROM unnest(event_types || ARRAY['SupplierAdvancePaid']) t ORDER BY 1) WHERE name = 'ledger.posting';--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_opening_differences(p_tenant uuid)
 RETURNS TABLE(account text, journal bigint, detail bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH j AS (
    SELECT c.key, coalesce(sum(l.debit - l.credit), 0)::bigint AS v FROM public.ledger_accounts c
      LEFT JOIN public.journal_lines l ON l.tenant_id = c.tenant_id AND l.account_id = c.id
     WHERE c.tenant_id = p_tenant AND c.key IN ('inventory','grni','accounts_payable','supplier_receivable','supplier_advance') GROUP BY c.key),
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
      + coalesce((SELECT sum(c.available_amount) FROM public.supplier_credit_notes c WHERE c.tenant_id = p_tenant AND c.state = 'live'), 0)
    UNION ALL
    SELECT 'supplier_advance', coalesce((SELECT sum(public.supplier_advance_left(pm)) FROM public.supplier_payments pm WHERE pm.tenant_id = p_tenant AND pm.advance_amount > 0), 0))
  SELECT j.key, j.v, d.v::bigint FROM j JOIN d ON d.key = j.key WHERE j.v <> d.v
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_opening_facts(p_tenant uuid, p_start date)
 RETURNS TABLE(account text, branch_id uuid, amount bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH s AS (
    SELECT CASE m.ledger WHEN 'patient_balance' THEN 'liability_patient_balance' WHEN 'package_liability' THEN 'liability_packages' WHEN 'booking_dp' THEN 'liability_booking_dp'
                         WHEN 'paid_not_delivered' THEN 'liability_paid_not_delivered' WHEN 'receivables' THEN 'patient_receivable' WHEN 'gateway_clearing' THEN 'gateway_clearing'
                         WHEN 'inter_branch' THEN 'inter_branch_clearing' WHEN 'vat' THEN CASE WHEN m.term = 'input_credited' THEN 'vat_input' ELSE 'vat_payable' END
                         WHEN 'commission_payable' THEN 'commission_payable' WHEN 'staff_receivable' THEN 'staff_receivable' END AS account,
           m.branch_id, CASE WHEN m.ledger IN ('receivables','gateway_clearing','staff_receivable') THEN m.amount WHEN m.ledger = 'inter_branch' THEN -m.amount ELSE -m.amount END AS amount
      FROM public.subledger_movements(p_tenant, ARRAY['patient_balance','package_liability','booking_dp','paid_not_delivered','receivables','gateway_clearing','inter_branch','vat','commission_payable','staff_receivable']) m
     WHERE m.day < p_start
    UNION ALL
    SELECT 'vat_paid_balance', x.branch_id, x.vat FROM public.balance_vat_moves x -- 0339
     WHERE x.tenant_id = p_tenant AND x.kind NOT IN ('exempt','moved_out','moved_in') AND public.tax_local_date(p_tenant, x.created_at, x.branch_id) < p_start
    UNION ALL
    SELECT c.key, l.branch_id, l.debit - l.credit
      FROM public.journal_lines l JOIN public.journal_entries e ON e.tenant_id = l.tenant_id AND e.id = l.entry_id
      JOIN public.ledger_accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id
     WHERE l.tenant_id = p_tenant AND e.business_date < p_start AND c.key IN ('inventory','grni','accounts_payable','supplier_receivable','supplier_advance'))
  SELECT s.account, s.branch_id, sum(s.amount)::bigint FROM s GROUP BY 1, 2 HAVING sum(s.amount) <> 0
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_opening_controlled(p_account text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_account IN ('liability_patient_balance','liability_packages','liability_booking_dp','liability_paid_not_delivered','patient_receivable','commission_payable','staff_receivable',
                       'vat_payable','vat_input','vat_paid_balance','gateway_clearing','inter_branch_clearing','inventory','grni','accounts_payable','supplier_receivable','supplier_advance')
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payable_overview(p_branch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.stock_cost_reader(p_branch);
  v_today date := public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp());
BEGIN
  RETURN jsonb_build_object('branch_id', a.branch_id, 'today', v_today,
    'invoices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'supplier_id', i.supplier_id, 'supplier_name', s.name, 'number', i.number, 'kind', i.kind,
                     'invoice_date', i.invoice_date, 'due_date', i.due_date, 'total', i.total, 'paid', i.paid_amount, 'credited', i.credited_amount,
                     'outstanding', CASE WHEN i.state = 'open' THEN i.total - i.paid_amount - i.credited_amount ELSE 0 END, 'state', i.state,
                     'overdue', i.state = 'open' AND i.due_date::date < v_today,
                     'variance', (SELECT sum(l.amount - l.grni_amount) FROM public.supplier_invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id),
                     'blocked', CASE WHEN i.state = 'open' THEN public.payable_block(i.tenant_id, i.id) END) -- 0234
                     ORDER BY (i.state = 'open') DESC, i.due_date, i.id)
                     FROM public.supplier_invoices i JOIN public.suppliers s ON s.tenant_id = i.tenant_id AND s.id = i.supplier_id
                    WHERE i.tenant_id = a.tenant_id AND i.branch_id = a.branch_id AND (i.kind = 'purchase' OR public.expense_readable(i.tenant_id, i.branch_id))
                      AND (i.state = 'open' OR i.recorded_at > clock_timestamp() - interval '90 days')), '[]'::jsonb),
    'uninvoiced', coalesce((SELECT jsonb_agg(jsonb_build_object('receipt_id', r.id, 'supplier_id', r.supplier_id, 'supplier_name', s.name, 'item', lb.name, 'unit', it.unit,
                     'batch_no', b.batch_no, 'quantity', r.quantity, 'unit_cost', r.unit_cost, 'grni', public.payables_grni(r), 'received_at', r.received_at,
                     'delivery_note', r.delivery_note) ORDER BY s.name, r.received_at, r.id)
                     FROM public.supplier_receipts r JOIN public.suppliers s ON s.tenant_id = r.tenant_id AND s.id = r.supplier_id
                     JOIN public.stock_batches b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id
                     JOIN public.stock_items it ON it.tenant_id = b.tenant_id AND it.id = b.item_id
                     CROSS JOIN LATERAL public.stock_item_label(it.tenant_id, it.catalog_item_id) lb
                    WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND NOT r.bonus AND NOT public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id) -- 0234
                      AND NOT EXISTS (SELECT 1 FROM public.supplier_invoice_lines l WHERE l.tenant_id = r.tenant_id AND l.receipt_id = r.id AND NOT l.reversed)), '[]'::jsonb),
    'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', pm.id, 'supplier_id', pm.supplier_id, 'supplier_name', s.name, 'amount', pm.amount,
                     'unallocated', CASE WHEN pm.state = 'live' THEN pm.amount - pm.allocated_amount ELSE 0 END, 'method', pm.method, 'paid_on', pm.paid_on,
                     'reference', pm.reference, 'state', pm.state, 'po_id', pm.po_id, 'po_number', (SELECT o.number FROM public.purchase_orders o WHERE o.tenant_id = pm.tenant_id AND o.id = pm.po_id)) ORDER BY pm.paid_on DESC, pm.id)
                     FROM public.supplier_payments pm JOIN public.suppliers s ON s.tenant_id = pm.tenant_id AND s.id = pm.supplier_id
                    WHERE pm.tenant_id = a.tenant_id AND pm.branch_id = a.branch_id AND public.supplier_payment_readable(pm.tenant_id, pm.branch_id, pm.id)
                      AND (pm.state = 'live' AND pm.allocated_amount < pm.amount OR pm.recorded_at > clock_timestamp() - interval '90 days')), '[]'::jsonb),
    'credit_notes', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'supplier_id', c.supplier_id, 'supplier_name', s.name, 'number', c.number, 'amount', c.amount,
                     'available', c.available_amount, 'source', c.source_kind, 'issued_on', c.issued_on, 'state', c.state) ORDER BY c.issued_on DESC, c.id)
                     FROM public.supplier_credit_notes c JOIN public.suppliers s ON s.tenant_id = c.tenant_id AND s.id = c.supplier_id
                    WHERE c.tenant_id = a.tenant_id AND c.branch_id = a.branch_id
                      AND (c.state = 'live' AND c.available_amount > 0 OR c.recorded_at > clock_timestamp() - interval '90 days')), '[]'::jsonb),
    'expected_credits', coalesce((SELECT jsonb_agg(jsonb_build_object('return_id', e.return_id, 'supplier_id', e.supplier_id, 'supplier_name', s.name, 'amount', e.amount,
                     'uncosted', e.uncosted, 'created_at', e.created_at,
                     'write_off_waiting', EXISTS (SELECT 1 FROM public.supplier_write_off_requests w WHERE w.tenant_id = e.tenant_id AND w.return_id = e.return_id AND w.state = 'pending')) ORDER BY e.created_at, e.id)
                     FROM public.supplier_credit_expectations e JOIN public.suppliers s ON s.tenant_id = e.tenant_id AND s.id = e.supplier_id
                    WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.state = 'expected'), '[]'::jsonb),
    -- 0256: written off, and no credit came since: a late note is recorded on the same return
    'written_off', coalesce((SELECT jsonb_agg(jsonb_build_object('return_id', e.return_id, 'supplier_id', e.supplier_id, 'supplier_name', s.name, 'amount', e.amount, 'created_at', e.created_at,
                     'closed_at', e.closed_at, 'reason', e.closed_reason) ORDER BY e.closed_at DESC, e.id)
                     FROM public.supplier_credit_expectations e JOIN public.suppliers s ON s.tenant_id = e.tenant_id AND s.id = e.supplier_id
                    WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.state = 'written_off'
                      AND NOT EXISTS (SELECT 1 FROM public.supplier_credit_notes n WHERE n.tenant_id = e.tenant_id AND n.return_id = e.return_id AND n.state = 'live')), '[]'::jsonb),
    'credit_refunds', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'supplier_name', s.name, 'number', n.number, 'amount', r.amount, 'received_on', r.received_on, 'reference', r.reference, 'state', r.state)
                       ORDER BY r.received_on DESC, r.id)
                     FROM public.supplier_credit_refunds r JOIN public.suppliers s ON s.tenant_id = r.tenant_id AND s.id = r.supplier_id
                     JOIN public.supplier_credit_notes n ON n.tenant_id = r.tenant_id AND n.id = r.credit_note_id
                    WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND r.recorded_at > clock_timestamp() - interval '90 days'), '[]'::jsonb),
    'balances', coalesce((SELECT jsonb_agg(public.supplier_balance_json(a.tenant_id, a.branch_id, s.id) ORDER BY lower(s.name), s.id)
                     FROM public.suppliers s WHERE s.tenant_id = a.tenant_id
                      AND (EXISTS (SELECT 1 FROM public.supplier_invoices i WHERE i.tenant_id = s.tenant_id AND i.branch_id = a.branch_id AND i.supplier_id = s.id AND i.state <> 'reversed' AND (i.kind = 'purchase' OR public.expense_readable(i.tenant_id, i.branch_id)))
                           OR EXISTS (SELECT 1 FROM public.supplier_payments pm WHERE pm.tenant_id = s.tenant_id AND pm.branch_id = a.branch_id AND pm.supplier_id = s.id AND pm.state = 'live' AND public.supplier_payment_readable(pm.tenant_id, pm.branch_id, pm.id))
                           OR EXISTS (SELECT 1 FROM public.supplier_credit_notes c WHERE c.tenant_id = s.tenant_id AND c.branch_id = a.branch_id AND c.supplier_id = s.id))), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payable_get(p_invoice uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  -- one invoice whatever its age or state (payable_overview keeps closed ones 90 days)
  a record := public.stock_reader();
  i public.supplier_invoices;
  v_today date;
BEGIN
  SELECT * INTO i FROM public.supplier_invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND OR NOT public.stock_cost_readable(i.tenant_id, i.branch_id) OR i.kind = 'expense' AND NOT public.expense_readable(i.tenant_id, i.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := public.stock_local_date(i.tenant_id, i.branch_id, clock_timestamp());
  RETURN jsonb_build_object('today', v_today, 'branch', (SELECT jsonb_build_object('id', b.id, 'name', b.name) FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id),
    'invoice', jsonb_build_object('id', i.id, 'supplier_id', i.supplier_id, 'supplier_name', (SELECT s.name FROM public.suppliers s WHERE s.tenant_id = i.tenant_id AND s.id = i.supplier_id), 'number', i.number, 'kind', i.kind,
      'invoice_date', i.invoice_date, 'due_date', i.due_date, 'total', i.total, 'paid', i.paid_amount, 'credited', i.credited_amount,
      'outstanding', CASE WHEN i.state = 'open' THEN i.total - i.paid_amount - i.credited_amount ELSE 0 END, 'state', i.state, 'overdue', i.state = 'open' AND i.due_date::date < v_today,
      'variance', (SELECT sum(l.amount - l.grni_amount) FROM public.supplier_invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id),
      'blocked', CASE WHEN i.state = 'open' THEN public.payable_block(i.tenant_id, i.id) END),
    -- 0536: money paid in advance to this supplier that can settle it, that of its own orders first
    'advances', CASE WHEN i.state = 'open' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', pm.id, 'left', pm.amount - pm.allocated_amount, 'paid_on', pm.paid_on, 'po_number', (SELECT o.number FROM public.purchase_orders o WHERE o.tenant_id = pm.tenant_id AND o.id = pm.po_id), 'own', q.own) ORDER BY q.own DESC, pm.paid_on, pm.id)
         FROM public.supplier_payments pm CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM public.supplier_invoice_lines l JOIN public.supplier_receipts r ON r.tenant_id = l.tenant_id AND r.id = l.receipt_id JOIN public.goods_receipts g ON g.tenant_id = r.tenant_id AND g.id = r.source_id
                                                                                WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND g.po_id = pm.po_id) AS own) q
        WHERE pm.tenant_id = i.tenant_id AND pm.branch_id = i.branch_id AND pm.supplier_id = i.supplier_id AND pm.state = 'live' AND pm.allocated_amount < pm.amount), '[]'::jsonb) ELSE '[]'::jsonb END,
    'reverse_reason', i.reverse_reason,
    'tax', (SELECT jsonb_build_object('amount', x.amount, 'included', x.included, 'number', x.tax_invoice_number, 'date', x.tax_invoice_date,
                     'credited', coalesce((SELECT sum(c.amount) FROM public.vat_input_credits c WHERE c.tenant_id = x.tenant_id AND c.supplier_invoice_id = x.invoice_id), 0),
                     'can_credit', a.role = 'finance' AND i.state <> 'reversed' AND x.tax_invoice_number IS NOT NULL
                       AND public.tax_pkp_at(x.tenant_id, least(clock_timestamp(), ((x.tax_invoice_date + 1)::timestamp AT TIME ZONE 'Asia/Jakarta') - interval '1 microsecond'), NULL))
              FROM public.supplier_invoice_taxes x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id), -- 0256
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('receipt_id', r.id, 'goods_receipt_id', CASE WHEN r.source_kind = 'goods_receipt' THEN r.source_id END, 'item', lb.name, 'unit', it.unit, 'batch_no', b.batch_no,
                          'quantity', r.quantity, 'grni', l.grni_amount, 'amount', l.amount, 'received_at', r.received_at) ORDER BY lb.name, r.id)
                         FROM public.supplier_invoice_lines l JOIN public.supplier_receipts r ON r.tenant_id = l.tenant_id AND r.id = l.receipt_id JOIN public.stock_batches b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id
                         JOIN public.stock_items it ON it.tenant_id = b.tenant_id AND it.id = b.item_id CROSS JOIN LATERAL public.stock_item_label(it.tenant_id, it.catalog_item_id) lb
                        WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), '[]'::jsonb),
    'papers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'file_name', x.file_name, 'uploaded_at', x.uploaded_at) ORDER BY x.uploaded_at, x.id) FROM public.supplier_invoice_papers x
                          WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.po_json(po purchase_orders, p_lines boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE WHEN p_lines AND public.stock_cost_readable(po.tenant_id, po.branch_id) THEN jsonb_build_object('advance', (SELECT jsonb_build_object('paid', sum(pm.advance_amount), 'left', sum(public.supplier_advance_left(pm))) FROM public.supplier_payments pm
             WHERE pm.tenant_id = po.tenant_id AND pm.po_id = po.id AND pm.state = 'live' HAVING count(*) > 0)) ELSE '{}'::jsonb END -- 0536
      || jsonb_build_object('id', po.id, 'number', po.number, 'branch_id', po.branch_id, 'supplier_id', po.supplier_id,
           'supplier_name', (SELECT s.name FROM public.suppliers s WHERE s.tenant_id = po.tenant_id AND s.id = po.supplier_id),
           'state', po.state, 'expected_date', po.expected_date, 'note', po.note, 'created_at', po.created_at, 'sent_at', po.sent_at, 'cancel_reason', po.cancel_reason, 'closed_short_reason', po.closed_short_reason,
           'total', CASE WHEN public.stock_cost_readable(po.tenant_id, po.branch_id)
                         THEN (SELECT sum(round(l.ordered_qty * l.unit_price))::bigint FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id AND l.active) END)
      || CASE WHEN p_lines THEN jsonb_build_object('lines', coalesce((
           SELECT jsonb_agg(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'name', lb.name, 'unit', i.unit, 'ordered', l.ordered_qty, 'received', l.received_qty,
                    'active', l.active, 'unit_price', CASE WHEN public.stock_cost_readable(po.tenant_id, po.branch_id) THEN l.unit_price END,
                    'list_price', CASE WHEN public.stock_cost_readable(po.tenant_id, po.branch_id) THEN l.list_price END, 'discount_pct', CASE WHEN public.stock_cost_readable(po.tenant_id, po.branch_id) THEN l.discount_pct END,
                    'discount_rp', CASE WHEN public.stock_cost_readable(po.tenant_id, po.branch_id) THEN l.discount_rp END) ORDER BY lb.name, l.id)
             FROM public.purchase_order_lines l JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
             CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
            WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id), '[]'::jsonb)) ELSE '{}'::jsonb END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_account_propose(text, uuid, jsonb), public.supplier_account_decide(uuid, text, text), public.supplier_accounts_list(uuid), public.supplier_advance_orders(uuid), public.supplier_advance_left(public.supplier_payments), public.po_advance_open(uuid, uuid), public.ledger_rule_supplier_advance(uuid, uuid, boolean, uuid), public.supplier_accounts_guard() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.supplier_account_propose(text, uuid, jsonb), public.supplier_account_decide(uuid, text, text), public.supplier_accounts_list(uuid), public.supplier_advance_orders(uuid) TO clinic_app;
