-- 0331_vendor_billing_decisions: q-vendor
-- Server fee, decisions V1 to V5 of DECIDED-q-vendor.md (research, 24 December 2026): the billing decisions are entered by one vendor person
-- and approved by another; bank transfers recorded and confirmed by two people; VAT rounded half up (PER-11/PJ/2025 Pasal 129); a bill made
-- late carries today's date; PPh 23 withheld by the clinic with its slip; the vendor carries the channel cost; tax invoice number and date.
-- Issued bills never change.

-- ── Tables ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.vendor_billing_decisions (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  kind text NOT NULL,
  payload jsonb NOT NULL,
  evidence_ref text NOT NULL,
  responsible_name text,
  responsible_on date,
  effective_from date NOT NULL,
  reason text NOT NULL,
  state text DEFAULT 'pending' NOT NULL,
  requested_by uuid NOT NULL,
  requested_as text NOT NULL,
  requested_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  decided_by uuid,
  decided_at timestamp with time zone,
  decision_reason text,
  CONSTRAINT vendor_billing_decisions_check CHECK (kind in ('tax_status','tax_treatment','income_tax','bank_account','fee_bearer','settlement_rule')
    and jsonb_typeof(payload) = 'object' and length(btrim(evidence_ref)) between 3 and 200 and length(btrim(reason)) between 3 and 500
    and (kind in ('tax_status','tax_treatment','income_tax')) = (responsible_name is not null and responsible_on is not null)
    and (responsible_name is null or length(btrim(responsible_name)) between 3 and 120)
    and requested_as in ('vendor_finance','platform_owner') and state in ('pending','approved','rejected','cancelled')
    and (state = 'pending') = (decided_at is null) and (state in ('approved','rejected')) = (decided_by is not null)
    and (decided_by is null or decided_by <> requested_by) and (state <> 'rejected' or decision_reason is not null))
);--> statement-breakpoint
CREATE TABLE public.vendor_bank_transfers (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  command_key text NOT NULL,
  received_on date NOT NULL,
  amount_rupiah integer NOT NULL,
  sender_name text NOT NULL,
  bank_reference text NOT NULL,
  reference_key text NOT NULL,
  state text DEFAULT 'recorded' NOT NULL,
  recorded_by uuid NOT NULL,
  recorded_as text NOT NULL,
  recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  decided_by uuid,
  decided_at timestamp with time zone,
  decision_reason text,
  CONSTRAINT vendor_bank_transfers_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT vendor_bank_transfers_command_key UNIQUE (command_key),
  CONSTRAINT vendor_bank_transfers_check CHECK (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' and amount_rupiah > 0
    and length(btrim(sender_name)) between 2 and 120 and length(btrim(bank_reference)) between 4 and 80 and reference_key ~ '^[A-Z0-9]{4,80}$'
    and recorded_as = 'vendor_finance' and state in ('recorded','confirmed','rejected')
    and (state = 'recorded') = (decided_by is null) and (state = 'recorded') = (decided_at is null)
    and (decided_by is null or decided_by <> recorded_by) and (state <> 'rejected' or decision_reason is not null))
);--> statement-breakpoint
CREATE TABLE public.vendor_withholdings (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  command_key text NOT NULL,
  decision_id uuid NOT NULL,
  rate_bp integer NOT NULL,
  basis_rupiah integer NOT NULL,
  amount_rupiah integer NOT NULL,
  source_text text NOT NULL,
  state text DEFAULT 'active' NOT NULL,
  chosen_by uuid NOT NULL,
  chosen_as text NOT NULL,
  chosen_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  cancelled_at timestamp with time zone,
  CONSTRAINT vendor_withholdings_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT vendor_withholdings_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT vendor_withholdings_check CHECK (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' and rate_bp between 0 and 10000 and basis_rupiah >= 0
    and amount_rupiah between 0 and basis_rupiah and length(btrim(source_text)) between 3 and 300 and chosen_as in ('owner','finance')
    and state in ('active','cancelled') and (state = 'cancelled') = (cancelled_at is not null))
);--> statement-breakpoint
CREATE TABLE public.vendor_withholding_slips (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  withholding_id uuid NOT NULL,
  command_key text NOT NULL,
  slip_number text NOT NULL,
  slip_date date NOT NULL,
  amount_rupiah integer NOT NULL,
  file_name text NOT NULL,
  media_type text NOT NULL,
  sha256 text NOT NULL,
  content bytea NOT NULL,
  state text DEFAULT 'submitted' NOT NULL,
  submitted_by uuid NOT NULL,
  submitted_as text NOT NULL,
  submitted_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  decided_by uuid,
  decided_at timestamp with time zone,
  decision_reason text,
  CONSTRAINT vendor_withholding_slips_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT vendor_withholding_slips_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT vendor_withholding_slips_check CHECK (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' and slip_number ~ '^[A-Z0-9./-]{4,60}$' and amount_rupiah >= 0
    and length(file_name) between 1 and 200 and media_type in ('application/pdf','image/png','image/jpeg') and sha256 ~ '^[0-9a-f]{64}$'
    and octet_length(content) between 1 and 5242880 and submitted_as in ('owner','finance') and state in ('submitted','accepted','rejected')
    and (state = 'submitted') = (decided_by is null) and (state = 'submitted') = (decided_at is null)
    and (state <> 'rejected' or decision_reason is not null))
);--> statement-breakpoint
CREATE TABLE public.vendor_tax_invoices (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  number text NOT NULL,
  issued_on date NOT NULL,
  recorded_by uuid NOT NULL,
  recorded_as text NOT NULL,
  recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT vendor_tax_invoices_check CHECK (number ~ '^[0-9]{16,17}$' and recorded_as = 'vendor_finance')
);--> statement-breakpoint
ALTER TABLE public.vendor_billing_decisions ADD CONSTRAINT vendor_billing_decisions_requested_by_fk FOREIGN KEY (requested_by) REFERENCES public.vendor_staff(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.vendor_billing_decisions ADD CONSTRAINT vendor_billing_decisions_decided_by_fk FOREIGN KEY (decided_by) REFERENCES public.vendor_staff(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.vendor_bank_transfers ADD CONSTRAINT vendor_bank_transfers_invoice_fk FOREIGN KEY (tenant_id, invoice_id) REFERENCES public.vendor_invoices(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.vendor_bank_transfers ADD CONSTRAINT vendor_bank_transfers_recorded_by_fk FOREIGN KEY (recorded_by) REFERENCES public.vendor_staff(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.vendor_bank_transfers ADD CONSTRAINT vendor_bank_transfers_decided_by_fk FOREIGN KEY (decided_by) REFERENCES public.vendor_staff(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.vendor_withholdings ADD CONSTRAINT vendor_withholdings_invoice_fk FOREIGN KEY (tenant_id, invoice_id) REFERENCES public.vendor_invoices(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.vendor_withholdings ADD CONSTRAINT vendor_withholdings_decision_fk FOREIGN KEY (decision_id) REFERENCES public.vendor_billing_decisions(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.vendor_withholdings ADD CONSTRAINT vendor_withholdings_by_fk FOREIGN KEY (tenant_id, chosen_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.vendor_withholding_slips ADD CONSTRAINT vendor_withholding_slips_withholding_fk FOREIGN KEY (tenant_id, withholding_id) REFERENCES public.vendor_withholdings(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.vendor_withholding_slips ADD CONSTRAINT vendor_withholding_slips_by_fk FOREIGN KEY (tenant_id, submitted_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.vendor_withholding_slips ADD CONSTRAINT vendor_withholding_slips_decided_by_fk FOREIGN KEY (decided_by) REFERENCES public.vendor_staff(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.vendor_tax_invoices ADD CONSTRAINT vendor_tax_invoices_invoice_fk FOREIGN KEY (tenant_id, invoice_id) REFERENCES public.vendor_invoices(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.vendor_tax_invoices ADD CONSTRAINT vendor_tax_invoices_recorded_by_fk FOREIGN KEY (recorded_by) REFERENCES public.vendor_staff(id) ON DELETE restrict;--> statement-breakpoint
-- one waiting decision of a kind; one use of a bank reference; one PPh 23 choice per bill; one slip in play per choice
CREATE UNIQUE INDEX vendor_billing_decisions_one_pending ON public.vendor_billing_decisions USING btree (kind) WHERE state = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX vendor_bank_transfers_reference_key ON public.vendor_bank_transfers USING btree (reference_key) WHERE state <> 'rejected';--> statement-breakpoint
CREATE INDEX vendor_bank_transfers_invoice_idx ON public.vendor_bank_transfers USING btree (invoice_id);--> statement-breakpoint
CREATE UNIQUE INDEX vendor_withholdings_one_active ON public.vendor_withholdings USING btree (invoice_id) WHERE state = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX vendor_withholding_slips_one_open ON public.vendor_withholding_slips USING btree (withholding_id) WHERE state <> 'rejected';--> statement-breakpoint
CREATE UNIQUE INDEX vendor_withholding_slips_number_key ON public.vendor_withholding_slips USING btree (tenant_id, slip_number) WHERE state <> 'rejected';--> statement-breakpoint
CREATE INDEX vendor_tax_invoices_invoice_idx ON public.vendor_tax_invoices USING btree (invoice_id, recorded_at);--> statement-breakpoint

ALTER TABLE public.vendor_billing_decisions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.vendor_bank_transfers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.vendor_withholdings ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.vendor_withholding_slips ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.vendor_tax_invoices ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.vendor_billing_decisions', 'platform', 'vendor', '{}', 'vendor_console_decision_request / _decide / _cancel (vendor finance, platform owner)', 'none'),
  ('public.vendor_bank_transfers', 'platform', 'vendor', '{}', 'vendor_console_transfer_record / _decide (vendor finance, then platform owner)', 'none'),
  ('public.vendor_withholdings', 'platform', 'vendor', '{}', 'vendor_withholding_choose / _cancel (clinic owner, finance)', 'none'),
  ('public.vendor_withholding_slips', 'platform', 'vendor', '{}', 'vendor_withholding_slip (clinic owner, finance); vendor_console_slip_decide (vendor finance)', 'none'),
  ('public.vendor_tax_invoices', 'platform', 'vendor', '{}', 'vendor_console_tax_invoice_record (vendor finance; append-only)', 'none');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES
  ('public.vendor_billing_decisions', 'never'), ('public.vendor_bank_transfers', 'never'), ('public.vendor_withholdings', 'never'),
  ('public.vendor_withholding_slips', 'never'), ('public.vendor_tax_invoices', 'never');--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('vendor_slip_missing', 'Bukti potong PPh 23 belum diterima', '{owner,finance}', '{vendor_invoice}', false);--> statement-breakpoint

-- ── Existing tables ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- A payment comes from a provider attempt or from a confirmed bank transfer, never both, never neither.
ALTER TABLE public.vendor_payments ADD COLUMN transfer_id uuid;--> statement-breakpoint
ALTER TABLE public.vendor_payments ALTER COLUMN attempt_id DROP NOT NULL;--> statement-breakpoint
ALTER TABLE public.vendor_payments ALTER COLUMN observation_id DROP NOT NULL;--> statement-breakpoint
ALTER TABLE public.vendor_payments DROP CONSTRAINT vendor_payments_check;--> statement-breakpoint
ALTER TABLE public.vendor_payments ADD CONSTRAINT vendor_payments_check CHECK (settled_rupiah > 0 and (attempt_id is null) = (observation_id is null)
  and (attempt_id is null) <> (transfer_id is null));--> statement-breakpoint
ALTER TABLE public.vendor_payments ADD CONSTRAINT vendor_payments_transfer_key UNIQUE (transfer_id);--> statement-breakpoint
ALTER TABLE public.vendor_payments ADD CONSTRAINT vendor_payments_transfer_fk FOREIGN KEY (tenant_id, transfer_id) REFERENCES public.vendor_bank_transfers(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
-- An accepted slip becomes a credit note of its own kind.
ALTER TABLE public.vendor_credit_notes ADD COLUMN slip_id uuid;--> statement-breakpoint
ALTER TABLE public.vendor_credit_notes DROP CONSTRAINT vendor_credit_notes_check;--> statement-breakpoint
ALTER TABLE public.vendor_credit_notes ADD CONSTRAINT vendor_credit_notes_check CHECK (kind in ('waiver','credit','overpayment','exit_remainder','withholding') and amount_rupiah > 0
  and remaining_rupiah between 0 and amount_rupiah and length(btrim(reason)) between 3 and 500
  and (kind in ('waiver','credit')) = (request_id is not null and requested_by is not null and approved_by is not null)
  and (kind = 'overpayment') = (payment_id is not null) and (kind = 'withholding') = (slip_id is not null)
  and (requested_by is null or requested_by <> approved_by));--> statement-breakpoint
ALTER TABLE public.vendor_credit_notes ADD CONSTRAINT vendor_credit_notes_slip_key UNIQUE (slip_id);--> statement-breakpoint
ALTER TABLE public.vendor_credit_notes ADD CONSTRAINT vendor_credit_notes_slip_fk FOREIGN KEY (tenant_id, slip_id) REFERENCES public.vendor_withholding_slips(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.vendor_payment_attempts DROP CONSTRAINT vendor_payment_attempts_check;--> statement-breakpoint
ALTER TABLE public.vendor_payment_attempts ADD CONSTRAINT vendor_payment_attempts_check CHECK (reff_id ~ '^SF[0-9]{10,}A[0-9]{1,}$' and length(reff_id) <= 30 and command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' and channel_code ~ '^[A-Z0-9_]{2,20}$'
  and amount_rupiah > 0 and state in ('creating','pending','unknown','paid','expired','failed') and generation >= 1
  and (provider_trx_id is null or provider_trx_id ~ '^[A-Za-z0-9_-]{1,64}$') and (rc is null or rc ~ '^[0-9A-Za-z]{1,8}$')
  and (ket is null or length(ket) <= 200) and (provider_admin is null or provider_admin >= 0) and (provider_total is null or provider_total >= 0)
  and (instruction is null or jsonb_typeof(instruction) = 'object') and created_as in ('owner','finance') and advice_count >= 0
  and (state <> 'pending' or provider_trx_id is not null) and (state <> 'paid' or provider_trx_id is not null)
  and (closed_by is null or closed_by in ('advice','create_rc','total_mismatch'))
  and (finish_token_hash is null or finish_token_hash ~ '^[0-9a-f]{64}$'));--> statement-breakpoint
ALTER TABLE public.vendor_billing_reviews DROP CONSTRAINT vendor_billing_reviews_check;--> statement-breakpoint
ALTER TABLE public.vendor_billing_reviews ADD CONSTRAINT vendor_billing_reviews_check CHECK (kind in ('advice_unconfirmed','amount_mismatch','attempt_unknown','tax_status_unknown','total_mismatch')
  and (subject_id is not null) <> (period is not null) and (period is null or period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'));--> statement-breakpoint
ALTER TABLE public.vendor_reminders DROP CONSTRAINT vendor_reminders_check;--> statement-breakpoint
ALTER TABLE public.vendor_reminders ADD CONSTRAINT vendor_reminders_check CHECK (kind in ('due','plus7','plus14','slip_ended'));--> statement-breakpoint
-- V5: the vendor carries the channel cost; "tenant" is the surcharge PBI 23/6/PBI/2021 Pasal 52(1) forbids.
UPDATE public.vendor_billing_policy SET channel_fee_bearer = NULL, fee_bearer_ref = NULL WHERE channel_fee_bearer = 'tenant';--> statement-breakpoint
ALTER TABLE public.vendor_billing_policy DROP CONSTRAINT vendor_billing_policy_check;--> statement-breakpoint
ALTER TABLE public.vendor_billing_policy ADD CONSTRAINT vendor_billing_policy_check CHECK (id = 1 and (channel_fee_bearer is null or channel_fee_bearer = 'vendor')
  and (channel_fee_bearer is null) = (fee_bearer_ref is null) and (tax_treatment_ref is null or length(btrim(tax_treatment_ref)) between 3 and 200));--> statement-breakpoint

-- ── Guards ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.vendor_billing_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  o jsonb;
  n jsonb;
  k text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: % rows are never deleted', TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  n := to_jsonb(NEW);
  IF TG_OP = 'INSERT' THEN
    IF TG_TABLE_NAME = 'vendor_invoices' AND n ->> 'state' <> 'issued'
       OR TG_TABLE_NAME = 'vendor_payment_attempts' AND n ->> 'state' <> 'creating'
       OR TG_TABLE_NAME = 'vendor_credit_notes' AND (n ->> 'remaining_rupiah')::integer <> (n ->> 'amount_rupiah')::integer
       OR TG_TABLE_NAME IN ('vendor_billing_decisions','vendor_bank_transfers','vendor_withholdings','vendor_withholding_slips')
          AND n ->> 'state' NOT IN ('pending','recorded','active','submitted') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: % starts in its initial state', TG_TABLE_NAME USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
  END IF;
  o := to_jsonb(OLD);
  FOREACH k IN ARRAY CASE TG_TABLE_NAME
      WHEN 'vendor_invoices' THEN ARRAY['state','closed_at']
      WHEN 'vendor_payment_attempts' THEN ARRAY['state','generation','provider_trx_id','provider_admin','provider_total','instruction','rc','ket',
                                                'advice_next_at','advice_count','closed_by','updated_at']
      WHEN 'vendor_credit_notes' THEN ARRAY['remaining_rupiah']
      WHEN 'autolaris_settlement_rules' THEN ARRAY['confirmed','flag','evidence_ref','confirmed_by']
      WHEN 'vendor_billing_policy' THEN ARRAY['channel_fee_bearer','fee_bearer_ref','tax_treatment_ref']
      WHEN 'vendor_billing_decisions' THEN ARRAY['state','decided_by','decided_at','decision_reason']
      WHEN 'vendor_bank_transfers' THEN ARRAY['state','decided_by','decided_at','decision_reason']
      WHEN 'vendor_withholding_slips' THEN ARRAY['state','decided_by','decided_at','decision_reason']
      WHEN 'vendor_withholdings' THEN ARRAY['state','cancelled_at']
      ELSE ARRAY[]::text[] END LOOP
    o := o - k;
    n := n - k;
  END LOOP;
  IF o <> n THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: % is frozen', TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  o := to_jsonb(OLD);
  n := to_jsonb(NEW);
  IF TG_TABLE_NAME = 'vendor_invoices' AND (o ->> 'state') IS DISTINCT FROM (n ->> 'state') AND NOT ((o ->> 'state') = 'issued') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice % -> %', (o ->> 'state'), (n ->> 'state') USING ERRCODE = '40001';
  ELSIF TG_TABLE_NAME = 'vendor_payment_attempts' THEN
    IF (o ->> 'state') IS DISTINCT FROM (n ->> 'state') AND NOT (
          (o ->> 'state') = 'creating' AND (n ->> 'state') IN ('pending','failed','unknown')
       OR (o ->> 'state') = 'unknown' AND (n ->> 'state') IN ('pending','paid','expired','failed')
       OR (o ->> 'state') = 'pending' AND (n ->> 'state') IN ('paid','expired','failed')
       OR (o ->> 'state') = 'expired' AND (n ->> 'state') = 'paid') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: attempt % -> %', (o ->> 'state'), (n ->> 'state') USING ERRCODE = '40001';
    END IF;
    IF (o ->> 'provider_trx_id') IS NOT NULL AND (n ->> 'provider_trx_id') IS DISTINCT FROM (o ->> 'provider_trx_id') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: a provider transaction id is learnt once' USING ERRCODE = '42501';
    END IF;
    IF (n ->> 'generation')::integer < (o ->> 'generation')::integer THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: generations only move forward' USING ERRCODE = '40001';
    END IF;
  ELSIF TG_TABLE_NAME IN ('vendor_billing_decisions','vendor_bank_transfers','vendor_withholdings','vendor_withholding_slips')
        AND (o ->> 'state') NOT IN ('pending','recorded','active','submitted') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: % is decided once', TG_TABLE_NAME USING ERRCODE = '40001';
  ELSIF TG_TABLE_NAME = 'vendor_credit_notes' AND (n ->> 'remaining_rupiah')::integer > (o ->> 'remaining_rupiah')::integer THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a credit is only consumed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER vendor_billing_decisions_guard BEFORE INSERT OR UPDATE OR DELETE ON public.vendor_billing_decisions FOR EACH ROW EXECUTE FUNCTION public.vendor_billing_guard();--> statement-breakpoint
ALTER TABLE public.vendor_billing_decisions ENABLE ALWAYS TRIGGER vendor_billing_decisions_guard;--> statement-breakpoint
CREATE TRIGGER vendor_billing_decisions_no_truncate BEFORE TRUNCATE ON public.vendor_billing_decisions FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
CREATE TRIGGER vendor_bank_transfers_guard BEFORE INSERT OR UPDATE OR DELETE ON public.vendor_bank_transfers FOR EACH ROW EXECUTE FUNCTION public.vendor_billing_guard();--> statement-breakpoint
ALTER TABLE public.vendor_bank_transfers ENABLE ALWAYS TRIGGER vendor_bank_transfers_guard;--> statement-breakpoint
CREATE TRIGGER vendor_bank_transfers_no_truncate BEFORE TRUNCATE ON public.vendor_bank_transfers FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
CREATE TRIGGER vendor_withholdings_guard BEFORE INSERT OR UPDATE OR DELETE ON public.vendor_withholdings FOR EACH ROW EXECUTE FUNCTION public.vendor_billing_guard();--> statement-breakpoint
ALTER TABLE public.vendor_withholdings ENABLE ALWAYS TRIGGER vendor_withholdings_guard;--> statement-breakpoint
CREATE TRIGGER vendor_withholdings_no_truncate BEFORE TRUNCATE ON public.vendor_withholdings FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
CREATE TRIGGER vendor_withholding_slips_guard BEFORE INSERT OR UPDATE OR DELETE ON public.vendor_withholding_slips FOR EACH ROW EXECUTE FUNCTION public.vendor_billing_guard();--> statement-breakpoint
ALTER TABLE public.vendor_withholding_slips ENABLE ALWAYS TRIGGER vendor_withholding_slips_guard;--> statement-breakpoint
CREATE TRIGGER vendor_withholding_slips_no_truncate BEFORE TRUNCATE ON public.vendor_withholding_slips FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
CREATE TRIGGER vendor_tax_invoices_guard BEFORE INSERT OR UPDATE OR DELETE ON public.vendor_tax_invoices FOR EACH ROW EXECUTE FUNCTION public.vendor_billing_guard();--> statement-breakpoint
ALTER TABLE public.vendor_tax_invoices ENABLE ALWAYS TRIGGER vendor_tax_invoices_guard;--> statement-breakpoint
CREATE TRIGGER vendor_tax_invoices_no_truncate BEFORE TRUNCATE ON public.vendor_tax_invoices FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint

-- ── Rules ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- V4. VAT 12% x 11/12, both steps rounded half up to whole rupiah (PER-11/PJ/2025 Pasal 129(2)-(3); 0119 rounded down twice). A bill dated
-- before the PKP start date is a bill of a company that is not PKP; it was held for ever. NULL = the status is not recorded.
CREATE OR REPLACE FUNCTION public.vendor_billing_vat(p_amount integer, p_on date, OUT vat integer, OUT basis jsonb)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v public.vendor_profile;
  t text := (SELECT tax_treatment_ref FROM public.vendor_billing_policy WHERE id = 1);
  dpp integer;
BEGIN
  SELECT * INTO v FROM public.vendor_profile WHERE id = 1;
  IF t IS NULL OR v.id IS NULL OR v.tax_evidence_ref IS NULL THEN RETURN; END IF;
  IF v.is_pkp AND v.pkp_effective_from <= p_on THEN
    dpp := round(p_amount::numeric * 11 / 12);
    vat := round(dpp::numeric * 12 / 100);
    basis := jsonb_build_object('status', 'pkp', 'dpp', dpp, 'rate', '12/100 x 11/12', 'treatment_ref', t, 'evidence_ref', v.tax_evidence_ref);
  ELSIF NOT v.is_pkp OR v.pkp_effective_from > p_on THEN
    vat := 0;
    basis := jsonb_build_object('status', 'non_pkp', 'treatment_ref', t, 'evidence_ref', v.tax_evidence_ref);
  END IF;
END
$$;--> statement-breakpoint

-- V3. The PPh 23 rate that applies to the vendor on a day: the latest approved decision in force (200 = 2%, 50 = 0.5% final, 0 = exemption letter).
CREATE FUNCTION public.vendor_income_tax_on(p_on date, OUT decision_id uuid, OUT rate_bp integer, OUT source_text text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT d.id, (d.payload ->> 'rate_bp')::integer, d.evidence_ref FROM public.vendor_billing_decisions d
   WHERE d.kind = 'income_tax' AND d.state = 'approved' AND d.effective_from <= p_on AND coalesce((d.payload ->> 'valid_until')::date, p_on) >= p_on
   ORDER BY d.effective_from DESC, d.decided_at DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_income_tax_on(date) FROM PUBLIC;--> statement-breakpoint

-- V3. Where a bill's PPh 23 part stands. `held` is what is not asked from the clinic now: the withheld part while its slip is awaited or being
-- checked. The slip is due by the 20th of the month after the rest was paid (PMK 81/2024 Pasal 171(1)e); at the end of that month without a slip
-- the part is an ordinary open amount again.
CREATE FUNCTION public.vendor_withholding_now(p_invoice uuid, p_today date, OUT withholding_id uuid, OUT rate_bp integer, OUT amount integer, OUT held integer,
                                              OUT slip_state text, OUT expected_by date, OUT ends_on date, OUT lapsed boolean)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  h public.vendor_withholdings;
  v_open integer;
  v_paid date;
BEGIN
  held := 0;
  lapsed := false;
  SELECT * INTO h FROM public.vendor_withholdings WHERE invoice_id = p_invoice AND state = 'active';
  IF h.id IS NULL THEN RETURN; END IF;
  withholding_id := h.id; rate_bp := h.rate_bp; amount := h.amount_rupiah;
  slip_state := (SELECT s.state FROM public.vendor_withholding_slips s WHERE s.withholding_id = h.id ORDER BY s.submitted_at DESC, s.id DESC LIMIT 1);
  v_open := public.vendor_invoice_outstanding(p_invoice);
  IF v_open <= h.amount_rupiah THEN
    SELECT coalesce(max(x.d), (h.chosen_at AT TIME ZONE 'Asia/Jakarta')::date) INTO v_paid FROM (
      SELECT (p.settled_at AT TIME ZONE 'Asia/Jakarta')::date AS d FROM public.vendor_payment_allocations a JOIN public.vendor_payments p ON p.id = a.payment_id WHERE a.invoice_id = p_invoice
      UNION ALL SELECT (c.created_at AT TIME ZONE 'Asia/Jakarta')::date FROM public.vendor_credit_allocations c WHERE c.invoice_id = p_invoice) x;
    expected_by := (date_trunc('month', v_paid) + interval '1 month 19 days')::date;
    ends_on := (date_trunc('month', v_paid) + interval '2 months - 1 day')::date;
  END IF;
  IF slip_state = 'accepted' OR v_open <= 0 THEN RETURN; END IF;
  lapsed := slip_state IS DISTINCT FROM 'submitted' AND coalesce(ends_on < p_today, false);
  IF NOT lapsed THEN held := least(h.amount_rupiah, v_open); END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_withholding_now(uuid, date) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.vendor_invoice_payable(p_invoice uuid, p_today date) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.vendor_invoice_outstanding(p_invoice) - (SELECT n.held FROM public.vendor_withholding_now(p_invoice, p_today) n)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_invoice_payable(uuid, date) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.vendor_withholding_view(p_invoice uuid, p_today date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN n.withholding_id IS NOT NULL THEN jsonb_build_object('rate_bp', n.rate_bp, 'amount', n.amount, 'held', n.held, 'expected_by', n.expected_by,
           'ends_on', n.ends_on, 'lapsed', n.lapsed,
           'slip', (SELECT jsonb_build_object('id', s.id, 'number', s.slip_number, 'date', s.slip_date, 'amount', s.amount_rupiah, 'state', s.state,
                           'file_name', s.file_name, 'reason', s.decision_reason)
                      FROM public.vendor_withholding_slips s WHERE s.withholding_id = n.withholding_id ORDER BY s.submitted_at DESC, s.id DESC LIMIT 1)) END
    FROM public.vendor_withholding_now(p_invoice, p_today) n
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_withholding_view(uuid, date) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.vendor_tax_invoice_of(p_invoice uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('number', t.number, 'date', t.issued_on) FROM public.vendor_tax_invoices t WHERE t.invoice_id = p_invoice
   ORDER BY t.recorded_at DESC, t.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_tax_invoice_of(uuid) FROM PUBLIC;--> statement-breakpoint

-- ── V1. Bills ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- What a clinic is still to be billed: one row per month without a bill, from Mulai Beroperasi to today (or the exit month). Used by the issuer
-- and by the console, so vendor finance sees exactly what the button makes. A month whose own bill date has passed is dated today and due 10 days
-- later, never in the past. vat NULL = held (the vendor's tax status is not recorded).
CREATE FUNCTION public.vendor_billing_plan_tenant(p_tenant uuid, p_now timestamptz)
RETURNS TABLE (period text, kind text, service_from date, service_to date, issue_date date, due_date date, fee_version_id uuid, fee_amount integer,
               days integer, days_in_month integer, amount integer, vat integer, basis jsonb)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_today date := (p_now AT TIME ZONE 'Asia/Jakarta')::date;
  v_go date;
  v_exit date;
  v_month date;
  f record;
  x record;
BEGIN
  SELECT (min(e.at) AT TIME ZONE 'Asia/Jakarta')::date INTO v_go FROM public.tenant_lifecycle_events e
   WHERE e.tenant_id = p_tenant AND e.from_state = 'onboarding' AND e.to_state = 'live';
  IF v_go IS NULL OR v_go > v_today THEN RETURN; END IF;
  SELECT (min(e.at) AT TIME ZONE 'Asia/Jakarta')::date INTO v_exit FROM public.tenant_lifecycle_events e WHERE e.tenant_id = p_tenant AND e.to_state = 'exit';
  v_month := date_trunc('month', v_go)::date;
  WHILE v_month <= date_trunc('month', v_today)::date AND (v_exit IS NULL OR v_month <= date_trunc('month', v_exit)::date) LOOP
    period := to_char(v_month, 'YYYY-MM');
    IF NOT EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.tenant_id = p_tenant AND i.period = to_char(v_month, 'YYYY-MM')) THEN
      service_to := (v_month + interval '1 month - 1 day')::date;
      days_in_month := extract(day FROM service_to)::integer;
      IF v_month = date_trunc('month', v_go)::date THEN
        kind := 'first'; service_from := v_go; issue_date := v_go; due_date := v_go + 10;
      ELSE
        kind := 'monthly'; service_from := v_month; issue_date := v_month; due_date := v_month + 9;
      END IF;
      IF issue_date < v_today THEN issue_date := v_today; due_date := v_today + 10; END IF;
      SELECT s.id, s.amount_rupiah INTO f FROM public.server_fee_versions s
       WHERE s.tenant_id = p_tenant AND s.effective_month <= to_char(v_month, 'YYYY-MM') ORDER BY s.effective_month DESC LIMIT 1;
      fee_version_id := f.id;
      fee_amount := coalesce(f.amount_rupiah, 1000000);
      days := service_to - service_from + 1;
      amount := floor(fee_amount::numeric * days / days_in_month);
      SELECT * INTO x FROM public.vendor_billing_vat(amount, issue_date);
      vat := x.vat;
      basis := x.basis;
      RETURN NEXT;
    END IF;
    v_month := (v_month + interval '1 month')::date;
  END LOOP;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_billing_plan_tenant(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_billing_issue_tenant(p_tenant uuid, p_now timestamptz, p_service text, OUT issued integer, OUT held integer)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  q record;
  v_exit date;
  v_seq bigint;
  v_id uuid;
BEGIN
  issued := 0;
  held := 0;
  IF p_service IS NULL OR p_service !~ '^[a-z][a-z_.-]{1,60}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: a named executing service issues invoices' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenants_registry t WHERE t.id = p_tenant) THEN RETURN; END IF;
  PERFORM public.vendor_billing_lock(p_tenant);
  FOR q IN SELECT * FROM public.vendor_billing_plan_tenant(p_tenant, p_now) ORDER BY period LOOP
    IF q.vat IS NULL THEN
      PERFORM public.vendor_billing_review(p_tenant, 'tax_status_unknown', NULL, q.period);
      held := held + 1;
      CONTINUE;
    END IF;
    -- the internal number from a sequence: never blocks, so the issuer holds only per-tenant locks (0120)
    v_seq := nextval('public.vendor_invoice_number_seq');
    INSERT INTO public.vendor_invoices (tenant_id, number, kind, period, service_from, service_to, issue_date, due_date, fee_version_id,
                                        fee_source, fee_amount, proration, amount_rupiah, vat_rupiah, total_rupiah, tax_basis, created_by)
    VALUES (p_tenant, 'VND-' || to_char(q.issue_date, 'YYYYMM') || '-' || CASE WHEN v_seq < 10000 THEN lpad(v_seq::text, 4, '0') ELSE v_seq::text END, q.kind, q.period,
            q.service_from, q.service_to, q.issue_date, q.due_date, q.fee_version_id, CASE WHEN q.fee_version_id IS NULL THEN 'default' ELSE 'version' END, q.fee_amount,
            jsonb_build_object('days', q.days, 'days_in_month', q.days_in_month, 'formula', 'floor(fee * days / days_in_month)'),
            q.amount, q.vat, q.amount + q.vat, q.basis, public.vendor_service_name(p_service))
    RETURNING id INTO v_id;
    PERFORM public.vendor_billing_allocate(p_tenant, v_id);
    PERFORM public.vendor_log(NULL, NULL, NULL, 'vendor_invoice_issue', p_tenant, v_id, 'success', NULL, NULL, NULL, public.vendor_service_name(p_service));
    issued := issued + 1;
  END LOOP;
  -- exit: the advance-billed remainder of the exit month, per day from the frozen monthly fee, capped (§2 exit)
  SELECT (min(e.at) AT TIME ZONE 'Asia/Jakarta')::date INTO v_exit FROM public.tenant_lifecycle_events e WHERE e.tenant_id = p_tenant AND e.to_state = 'exit';
  IF v_exit IS NOT NULL THEN
    PERFORM public.vendor_billing_exit_credit(p_tenant, v_exit, p_service);
  END IF;
END
$$;--> statement-breakpoint
-- The worker's issuer: only clinics that already have a first bill. The first one is a person's act in the console (fee, days and VAT seen).
CREATE OR REPLACE FUNCTION public.vendor_billing_issue(p_now timestamptz, p_service text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r record;
  x record;
  n integer := 0;
BEGIN
  IF p_service IS NULL OR p_service !~ '^[a-z][a-z_.-]{1,60}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: a named executing service issues invoices' USING ERRCODE = '22023';
  END IF;
  FOR r IN SELECT t.id FROM public.tenants_registry t WHERE EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.tenant_id = t.id) ORDER BY t.id LOOP
    SELECT * INTO x FROM public.vendor_billing_issue_tenant(r.id, p_now, p_service);
    n := n + x.issued;
  END LOOP;
  RETURN n;
END
$$;--> statement-breakpoint
-- At most one reminder per bill per run, the latest stage only. Nothing while the only open part is a PPh 23 slip that is still awaited; once
-- when that slip did not come in time.
CREATE FUNCTION public.vendor_billing_remind_tenant(p_tenant uuid, p_now timestamptz) RETURNS integer
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  i record;
  k text;
  h record;
  v_today date := (p_now AT TIME ZONE 'Asia/Jakarta')::date;
  n integer := 0;
BEGIN
  FOR i IN SELECT v.id, v.due_date FROM public.vendor_invoices v
            WHERE v.tenant_id = p_tenant AND v.state = 'issued' AND EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = v.tenant_id) ORDER BY v.id LOOP
    SELECT * INTO h FROM public.vendor_withholding_now(i.id, v_today);
    k := CASE WHEN h.lapsed THEN 'slip_ended'
              WHEN public.vendor_invoice_outstanding(i.id) - h.held <= 0 THEN NULL
              WHEN v_today >= i.due_date + 14 THEN 'plus14' WHEN v_today >= i.due_date + 7 THEN 'plus7' WHEN v_today >= i.due_date THEN 'due' END;
    CONTINUE WHEN k IS NULL;
    INSERT INTO public.vendor_reminders AS vr (tenant_id, invoice_id, kind) VALUES (p_tenant, i.id, k) ON CONFLICT ON CONSTRAINT vendor_reminders_key DO NOTHING;
    IF FOUND THEN
      INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
      SELECT p_tenant, CASE k WHEN 'slip_ended' THEN 'vendor_slip_missing' ELSE 'vendor_invoice_reminder' END, r, NULL, 'vendor_invoice', i.id
        FROM unnest(ARRAY['owner','finance']) r;
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_billing_remind_tenant(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_billing_reminders(p_now timestamptz, p_service text) RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(public.vendor_billing_remind_tenant(t.id, p_now)), 0)::integer FROM (SELECT id FROM public.tenants_registry ORDER BY id) t
$$;--> statement-breakpoint
-- The daily job, one clinic per call: later bills, then reminders. Runs as often as the worker wants: both steps are idempotent.
CREATE FUNCTION public.vendor_billing_daily(p_tenant uuid, p_now timestamptz, p_service text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x record;
BEGIN
  PERFORM public.vendor_billing_unbound();
  IF NOT EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.tenant_id = p_tenant) THEN
    RETURN jsonb_build_object('issued', 0, 'held', 0, 'reminded', 0);
  END IF;
  SELECT * INTO x FROM public.vendor_billing_issue_tenant(p_tenant, p_now, p_service);
  RETURN jsonb_build_object('issued', x.issued, 'held', x.held, 'reminded', public.vendor_billing_remind_tenant(p_tenant, p_now));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_billing_daily(uuid, timestamptz, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_billing_daily(uuid, timestamptz, text) TO clinic_executor;--> statement-breakpoint

-- ── Functions that change with these rules (bodies from 0119 / 0120) ─────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.vendor_billing_bayar_begin(p_key text, p_invoice uuid, p_channel text, p_channels text[], p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  i public.vendor_invoices;
  x public.vendor_payment_attempts;
  p public.vendor_billing_policy;
  v_out integer;
  v_seq integer;
  v_id uuid;
  v_reff text;
  v_token text;
BEGIN
  SELECT x0.tenant_id, x0.staff_id, x0.role INTO a FROM public.tenant_actor_lock() x0;
  IF a.role NOT IN ('owner','finance') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner or finance pays the server fee' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_channel IS NULL OR p_channel !~ '^[A-Z0-9_]{2,20}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: bayar' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO x FROM public.vendor_payment_attempts WHERE tenant_id = a.tenant_id AND command_key = p_key;
  IF x.id IS NOT NULL THEN
    -- a replay never receives the finish token (a2-1): the first caller finishes, or recovery + Advice resolve it
    RETURN jsonb_build_object('attempt_id', x.id, 'reff_id', x.reff_id, 'amount', x.amount_rupiah, 'channel', x.channel_code,
                              'expires_at', x.expires_at, 'generation', x.generation, 'state', x.state, 'replayed', true);
  END IF;
  IF p_channels IS NULL OR NOT p_channel = ANY (p_channels) OR p_channel = 'COD' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: channel_unavailable' USING ERRCODE = '22023';
  END IF;
  PERFORM public.vendor_billing_lock(a.tenant_id);
  SELECT * INTO i FROM public.vendor_invoices WHERE tenant_id = a.tenant_id AND id = p_invoice FOR UPDATE;
  IF i.id IS NULL THEN RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO p FROM public.vendor_billing_policy WHERE id = 1;
  IF p.channel_fee_bearer IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: fee_policy_pending' USING ERRCODE = '40001';
  ELSIF p.channel_fee_bearer <> 'vendor' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: fee_policy_unsupported' USING ERRCODE = '40001';
  END IF;
  IF i.state <> 'issued' THEN RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice_closed' USING ERRCODE = '40001'; END IF;
  IF EXISTS (SELECT 1 FROM public.vendor_payment_attempts WHERE invoice_id = i.id AND state IN ('creating','pending','unknown')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: attempt_open' USING ERRCODE = '40001';
  END IF;
  -- the part the clinic withholds as PPh 23 is not asked again (V3)
  v_out := public.vendor_invoice_payable(i.id, (p_now AT TIME ZONE 'Asia/Jakarta')::date);
  IF v_out <= 0 THEN RAISE EXCEPTION 'ERR_VERSION_CONFLICT: nothing_payable' USING ERRCODE = '40001'; END IF;
  SELECT coalesce(max(seq), 0) + 1 INTO v_seq FROM public.vendor_payment_attempts WHERE invoice_id = i.id;
  v_reff := 'SF' || replace(substring(i.number FROM 5), '-', '') || 'A' || v_seq::text;
  v_token := translate(encode(public.gen_random_bytes(32), 'base64'), '+/=', '-_');
  INSERT INTO public.vendor_payment_attempts (tenant_id, invoice_id, seq, reff_id, command_key, channel_code, amount_rupiah, expires_at,
                                              created_by, created_as, finish_token_hash)
  VALUES (a.tenant_id, i.id, v_seq, v_reff, p_key, p_channel, v_out, p_now + interval '24 hours', a.staff_id, a.role,
          encode(public.digest(v_token, 'sha256'), 'hex'))
  RETURNING id INTO v_id;
  PERFORM public.audit_append('money_correction', 'vendor_payment_attempt', v_id, 'success', 'vendor_bayar_begin');
  RETURN jsonb_build_object('attempt_id', v_id, 'reff_id', v_reff, 'amount', v_out, 'channel', p_channel, 'expires_at', p_now + interval '24 hours',
                            'generation', 1, 'state', 'creating', 'replayed', false, 'finish_token', v_token);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_billing_bayar_finish(p_attempt uuid, p_token text, p_generation integer, p_outcome text, p jsonb, p_now timestamptz,
                                                    p_service text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x public.vendor_payment_attempts;
  v_trx text := p ->> 'trx_id';
  v_raw jsonb := coalesce(p -> 'raw', '{}'::jsonb);
  v_total integer;
BEGIN
  PERFORM public.vendor_billing_unbound();
  IF p_outcome IS NULL OR p_outcome NOT IN ('ok','rc','transport') OR jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p_service IS NULL OR p_service !~ '^[a-z][a-z_.-]{1,60}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: bayar finish' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO x FROM public.vendor_payment_attempts WHERE id = p_attempt;
  IF x.id IS NULL THEN RAISE EXCEPTION 'ERR_NOT_FOUND: attempt not found' USING ERRCODE = 'P0002'; END IF;
  -- the per-attempt token (constant-time compare of the hashes); the tenant is the persisted attempt's, never the caller's
  IF x.finish_token_hash IS NULL OR p_token IS NULL OR length(p_token) NOT BETWEEN 40 AND 64
     OR NOT public.vendor_billing_hash_eq(x.finish_token_hash, encode(public.digest(p_token, 'sha256'), 'hex')) THEN
    -- refused without a write to the attempt; the denial is logged durably (returned, not raised, so the log row commits)
    PERFORM public.vendor_log(NULL, NULL, NULL, 'vendor_bayar_finish', x.tenant_id, x.id, 'denied', 'finish_token', NULL, NULL,
                              public.vendor_service_name(p_service));
    RETURN 'refused';
  END IF;
  PERFORM public.vendor_billing_lock(x.tenant_id);
  PERFORM 1 FROM public.vendor_invoices WHERE id = x.invoice_id FOR UPDATE;
  SELECT * INTO x FROM public.vendor_payment_attempts WHERE id = p_attempt FOR UPDATE;
  IF p_outcome = 'ok' AND (v_trx IS NULL OR v_trx !~ '^[A-Za-z0-9_-]{1,64}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: provider id' USING ERRCODE = '22023';
  END IF;
  v_total := CASE WHEN (p ->> 'total') ~ '^[0-9]{1,9}$' THEN (p ->> 'total')::integer END;
  -- V5: the clinic pays exactly the bill. A provider total that differs (or is missing) is refused: the attempt closes without its
  -- instruction ever being stored, and vendor finance gets a review item.
  IF p_outcome = 'ok' AND v_total IS DISTINCT FROM x.amount_rupiah
     AND (x.state = 'creating' AND x.generation = p_generation OR x.state = 'unknown' AND x.provider_trx_id IS NULL) THEN
    UPDATE public.vendor_payment_attempts SET state = 'failed', provider_trx_id = v_trx, provider_admin = (p ->> 'admin')::integer, provider_total = v_total,
           rc = '00', closed_by = 'total_mismatch', updated_at = clock_timestamp()
     WHERE id = x.id;
    PERFORM public.vendor_billing_review(x.tenant_id, 'total_mismatch', x.id, NULL);
    PERFORM public.vendor_log(NULL, NULL, NULL, 'vendor_bayar_finish', x.tenant_id, x.id, 'denied', 'total_mismatch', NULL, NULL,
                              public.vendor_service_name(p_service));
    RETURN 'failed';
  END IF;
  IF x.state = 'creating' AND x.generation = p_generation THEN
    IF p_outcome = 'ok' THEN
      UPDATE public.vendor_payment_attempts SET state = 'pending', provider_trx_id = v_trx, provider_admin = (p ->> 'admin')::integer,
             provider_total = v_total, instruction = p -> 'instruction', rc = '00', ket = left(p ->> 'ket', 200),
             advice_next_at = p_now + interval '1 minute', updated_at = clock_timestamp()
       WHERE id = x.id;
      RETURN 'pending';
    ELSIF p_outcome = 'rc' THEN
      UPDATE public.vendor_payment_attempts SET state = 'failed', rc = left(p ->> 'rc', 8), ket = left(p ->> 'ket', 200), closed_by = 'create_rc',
             updated_at = clock_timestamp()
       WHERE id = x.id;
      RETURN 'failed';
    ELSE
      UPDATE public.vendor_payment_attempts SET state = 'unknown', updated_at = clock_timestamp() WHERE id = x.id;
      PERFORM public.vendor_billing_review(x.tenant_id, 'attempt_unknown', x.id, NULL);
      RETURN 'unknown';
    END IF;
  END IF;
  IF x.state = 'unknown' AND x.provider_trx_id IS NULL AND p_outcome = 'ok' THEN
    UPDATE public.vendor_payment_attempts SET state = 'pending', provider_trx_id = v_trx, provider_admin = (p ->> 'admin')::integer,
           provider_total = v_total, instruction = p -> 'instruction', rc = '00', ket = left(p ->> 'ket', 200),
           advice_next_at = p_now + interval '1 minute', updated_at = clock_timestamp()
     WHERE id = x.id;
    RETURN 'pending';
  END IF;
  INSERT INTO public.vendor_advice_observations (tenant_id, attempt_id, source, rc, status, interpreted, raw)
  VALUES (x.tenant_id, x.id, 'create_late', left(p ->> 'rc', 8), NULL, 'unrecognized', jsonb_strip_nulls(v_raw));
  RETURN 'stale';
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_billing_tenant_view() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  tx record;
BEGIN
  SELECT x0.tenant_id, x0.staff_id, x0.role INTO a FROM public.tenant_actor_lock() x0;
  IF a.role NOT IN ('owner','finance','admin_pusat','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the server-fee invoices' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO tx FROM public.vendor_income_tax_on(v_today);
  RETURN jsonb_build_object(
    'role', a.role,
    'can_pay', a.role IN ('owner','finance'),
    'payment_available', (SELECT channel_fee_bearer = 'vendor' FROM public.vendor_billing_policy WHERE id = 1) IS TRUE,
    -- V2: the vendor's own account, only from a decision two vendor people made; NULL → the page says "Hubungi KlinikMu"
    'bank_account', (SELECT d.payload FROM public.vendor_billing_decisions d WHERE d.kind = 'bank_account' AND d.state = 'approved'
                      ORDER BY d.decided_at DESC LIMIT 1),
    -- V3: the PPh 23 rate in force for the vendor (basis points); NULL → the vendor has not recorded its income tax status
    'withholding_rate_bp', tx.rate_bp,
    'credit_balance', coalesce((SELECT sum(remaining_rupiah) FROM public.vendor_credit_notes WHERE tenant_id = a.tenant_id), 0),
    'invoices', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id, 'number', i.number, 'kind', i.kind, 'period', i.period, 'service_from', i.service_from, 'service_to', i.service_to,
        'issue_date', i.issue_date, 'due_date', i.due_date, 'fee_amount', i.fee_amount, 'proration', i.proration, 'amount', i.amount_rupiah,
        'vat', i.vat_rupiah, 'total', i.total_rupiah, 'state', i.state, 'outstanding', public.vendor_invoice_outstanding(i.id),
        'payable', public.vendor_invoice_payable(i.id, v_today), 'vat_status', i.tax_basis ->> 'status',
        'tax_invoice', public.vendor_tax_invoice_of(i.id), 'withholding', public.vendor_withholding_view(i.id, v_today),
        'transfers', (SELECT coalesce(jsonb_agg(jsonb_build_object('received_on', b.received_on, 'amount', b.amount_rupiah) ORDER BY b.received_on), '[]'::jsonb)
                        FROM public.vendor_bank_transfers b WHERE b.invoice_id = i.id AND b.state = 'recorded'),
        'credits', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', c.kind, 'amount', ca.amount_rupiah) ORDER BY ca.created_at), '[]'::jsonb)
                      FROM public.vendor_credit_allocations ca JOIN public.vendor_credit_notes c ON c.id = ca.credit_id WHERE ca.invoice_id = i.id),
        'attempts', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'reff_id', x.reff_id, 'channel', x.channel_code, 'amount', x.amount_rupiah,
                       'state', x.state, 'expires_at', x.expires_at, 'admin', x.provider_admin, 'total', x.provider_total,
                       'instruction', CASE WHEN x.state = 'pending' AND i.state = 'issued' THEN x.instruction END) ORDER BY x.seq), '[]'::jsonb)
                       FROM public.vendor_payment_attempts x WHERE x.invoice_id = i.id),
        -- UX-49 "receipt" (17 :88): the verified settlements applied to this invoice (date, amount applied, attempt reff and channel)
        'payments', (SELECT coalesce(jsonb_agg(jsonb_build_object('settled_at', p.settled_at, 'amount', pa.amount_rupiah, 'method', CASE WHEN p.transfer_id IS NULL THEN 'provider' ELSE 'transfer' END,
                       'reff_id', coalesce(x.reff_id, bt.bank_reference),
                       'channel', x.channel_code) ORDER BY p.settled_at), '[]'::jsonb)
                       FROM public.vendor_payment_allocations pa JOIN public.vendor_payments p ON p.id = pa.payment_id
                       LEFT JOIN public.vendor_payment_attempts x ON x.id = p.attempt_id
                       LEFT JOIN public.vendor_bank_transfers bt ON bt.id = p.transfer_id WHERE pa.invoice_id = i.id))
        ORDER BY i.period DESC), '[]'::jsonb)
      FROM public.vendor_invoices i WHERE i.tenant_id = a.tenant_id));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_billing(p_token text, p_ip text, p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  r jsonb;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_roles text[] := ARRAY['vendor_finance','platform_owner','vendor_auditor'];
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'billing_read', p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF p_tenant IS NULL THEN
    r := jsonb_build_object('ok', true, 'role', w.role,
      'gates', jsonb_build_object(
        'settlement_confirmed', EXISTS (SELECT 1 FROM public.autolaris_settlement_rules WHERE meaning = 'settled' AND confirmed),
        'fee_bearer', (SELECT channel_fee_bearer FROM public.vendor_billing_policy WHERE id = 1),
        'bank_account_set', EXISTS (SELECT 1 FROM public.vendor_billing_decisions d WHERE d.kind = 'bank_account' AND d.state = 'approved'),
        'income_tax_set', EXISTS (SELECT 1 FROM public.vendor_income_tax_on(v_today) t WHERE t.rate_bp IS NOT NULL),
        'pending_decisions', (SELECT count(*) FROM public.vendor_billing_decisions d WHERE d.state = 'pending'),
        'tax_treatment_set', (SELECT tax_treatment_ref IS NOT NULL FROM public.vendor_billing_policy WHERE id = 1),
        -- review r1 P2: the vendor's own tax status is a separate blocker (PKP with effective date + evidence, or non-PKP with evidence);
        -- a boolean only — no evidence reference leaves the reader
        'vendor_tax_status_set', coalesce((SELECT (v.is_pkp AND v.pkp_effective_from IS NOT NULL AND v.tax_evidence_ref IS NOT NULL)
                                                  OR (NOT v.is_pkp AND v.tax_evidence_ref IS NOT NULL) FROM public.vendor_profile v WHERE v.id = 1), false)),
      'tenants', coalesce((SELECT jsonb_agg(jsonb_build_object('id', g.id, 'name', t.legal_name, 'state', g.lifecycle_state,
          -- V1: a live clinic without any bill waits for vendor finance; what the button would make, with the fee used and whether it is the default
          'first_bill', CASE WHEN g.lifecycle_state IN ('live','suspended') AND NOT EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.tenant_id = g.id)
                             THEN (SELECT jsonb_build_object('since', min(pl.service_from), 'bills', count(*), 'fee', (array_agg(pl.fee_amount ORDER BY pl.period))[1],
                                            'fee_default', bool_or(pl.fee_version_id IS NULL), 'held', bool_or(pl.vat IS NULL))
                                     FROM public.vendor_billing_plan_tenant(g.id, now()) pl HAVING count(*) > 0) END,
          'transfers_waiting', (SELECT count(*) FROM public.vendor_bank_transfers b WHERE b.tenant_id = g.id AND b.state = 'recorded'),
          'slips_waiting', (SELECT count(*) FROM public.vendor_withholding_slips b WHERE b.tenant_id = g.id AND b.state = 'submitted'),
          'issued', (SELECT count(*) FROM public.vendor_invoices i WHERE i.tenant_id = g.id AND i.state = 'issued'),
          'outstanding', (SELECT coalesce(sum(public.vendor_invoice_outstanding(i.id)), 0) FROM public.vendor_invoices i WHERE i.tenant_id = g.id AND i.state = 'issued'),
          'reviews', (SELECT count(*) FROM public.vendor_billing_reviews v WHERE v.tenant_id = g.id),
          'pending_requests', (SELECT count(*) FROM public.vendor_requests q WHERE q.tenant_id = g.id AND q.state = 'pending'
                                  AND q.kind IN ('server_fee_change','invoice_waiver')))
          ORDER BY t.legal_name, g.id)
        FROM public.tenants_registry g LEFT JOIN public.tenants t ON t.id = g.id
       WHERE g.lifecycle_state IN ('live','suspended','exit') OR EXISTS (SELECT 1 FROM public.vendor_invoices i WHERE i.tenant_id = g.id)), '[]'::jsonb),
      -- V4: what this app billed in the calendar year, without VAT (the vendor's other income is not known here)
      'billed_this_year', (SELECT coalesce(sum(i.amount_rupiah), 0) FROM public.vendor_invoices i WHERE date_part('year', i.issue_date) = date_part('year', v_today)),
      'is_pkp', (SELECT v.is_pkp FROM public.vendor_profile v WHERE v.id = 1));
    -- review r1 P2: a successful list read is an authenticated outcome — logged like the detail read
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_read', NULL, NULL, 'success', 'list', p_ip);
  ELSIF NOT EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_read', NULL, NULL, 'denied', 'not_found', p_ip);
    r := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND');
  ELSE
    r := jsonb_build_object('ok', true, 'role', w.role, 'tenant', jsonb_build_object('id', p_tenant,
        'name', (SELECT legal_name FROM public.tenants WHERE id = p_tenant),
        'state', (SELECT lifecycle_state FROM public.tenants_registry WHERE id = p_tenant)),
      -- V1: the bills the button would make now (nothing is written by reading)
      'plan', coalesce((SELECT jsonb_agg(jsonb_build_object('period', pl.period, 'kind', pl.kind, 'service_from', pl.service_from, 'service_to', pl.service_to,
          'issue_date', pl.issue_date, 'due_date', pl.due_date, 'fee_amount', pl.fee_amount, 'fee_default', pl.fee_version_id IS NULL, 'days', pl.days,
          'days_in_month', pl.days_in_month, 'amount', pl.amount, 'vat', pl.vat) ORDER BY pl.period) FROM public.vendor_billing_plan_tenant(p_tenant, now()) pl), '[]'::jsonb),
      'fee_versions', coalesce((SELECT jsonb_agg(jsonb_build_object('amount', f.amount_rupiah, 'effective_month', f.effective_month, 'reason', f.reason,
          'created_at', f.created_at) ORDER BY f.effective_month) FROM public.server_fee_versions f WHERE f.tenant_id = p_tenant), '[]'::jsonb),
      'invoices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'number', i.number, 'kind', i.kind, 'period', i.period,
          'service_from', i.service_from, 'service_to', i.service_to, 'issue_date', i.issue_date, 'due_date', i.due_date, 'fee_amount', i.fee_amount,
          'fee_source', i.fee_source, 'proration', i.proration, 'amount', i.amount_rupiah, 'vat', i.vat_rupiah, 'total', i.total_rupiah,
          'state', i.state, 'outstanding', public.vendor_invoice_outstanding(i.id),
          'payable', public.vendor_invoice_payable(i.id, v_today), 'vat_status', i.tax_basis ->> 'status', 'tax_invoice', public.vendor_tax_invoice_of(i.id),
          'withholding', public.vendor_withholding_view(i.id, v_today),
          'transfers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'received_on', b.received_on, 'amount', b.amount_rupiah, 'sender', b.sender_name,
              'reference', b.bank_reference, 'state', b.state, 'mine', b.recorded_by = w.staff_id, 'decision_reason', b.decision_reason,
              'recorded_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = b.recorded_by),
              'decided_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = b.decided_by)) ORDER BY b.recorded_at)
              FROM public.vendor_bank_transfers b WHERE b.invoice_id = i.id), '[]'::jsonb),
          'attempts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'reff_id', x.reff_id, 'channel', x.channel_code, 'amount', x.amount_rupiah,
              'state', x.state, 'rc', x.rc, 'closed_by', x.closed_by, 'expires_at', x.expires_at, 'advice_count', x.advice_count, 'channel_cost', x.provider_admin,
              'observations', coalesce((SELECT jsonb_agg(jsonb_build_object('at', o.at, 'interpreted', o.interpreted, 'rc', o.rc, 'status', o.status)
                                          ORDER BY o.at) FROM public.vendor_advice_observations o WHERE o.attempt_id = x.id), '[]'::jsonb),
              'notes', coalesce((SELECT jsonb_agg(jsonb_build_object('at', n.at, 'evidence_ref', n.evidence_ref, 'reason', n.reason) ORDER BY n.at)
                                   FROM public.vendor_attempt_notes n WHERE n.attempt_id = x.id), '[]'::jsonb))
              ORDER BY x.seq) FROM public.vendor_payment_attempts x WHERE x.invoice_id = i.id), '[]'::jsonb),
          -- UX-43 "reminders" (17 :82): the reminders sent for this invoice (kind and time only)
          'reminders', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', m.kind, 'sent_at', m.sent_at) ORDER BY m.sent_at)
                                   FROM public.vendor_reminders m WHERE m.invoice_id = i.id), '[]'::jsonb))
          ORDER BY i.period DESC) FROM public.vendor_invoices i WHERE i.tenant_id = p_tenant), '[]'::jsonb),
      'credits', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', c.kind, 'amount', c.amount_rupiah, 'remaining', c.remaining_rupiah,
          'reason', c.reason, 'created_at', c.created_at) ORDER BY c.created_at) FROM public.vendor_credit_notes c WHERE c.tenant_id = p_tenant), '[]'::jsonb),
      'reviews', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', v.kind, 'subject_id', v.subject_id, 'period', v.period, 'created_at', v.created_at)
          ORDER BY v.created_at) FROM public.vendor_billing_reviews v WHERE v.tenant_id = p_tenant), '[]'::jsonb),
      'requests', coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'payload', q.payload, 'reason', q.reason, 'state', q.state,
          'requested_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = q.requested_by), 'requested_at', q.requested_at,
          'decided_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = q.decided_by), 'decided_at', q.decided_at,
          'consumed', q.consumed_at IS NOT NULL, 'mine', q.requested_by = w.staff_id) ORDER BY q.requested_at DESC)
        FROM public.vendor_requests q WHERE q.tenant_id = p_tenant AND q.kind IN ('server_fee_change','invoice_waiver')), '[]'::jsonb));
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_read', p_tenant, p_tenant, 'success', NULL, p_ip);
  END IF;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN r;
END
$$;--> statement-breakpoint

-- ── V2 to V5: decisions by two vendor people ─────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.vendor_billing_decision_ok(p_kind text, p jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  RETURN coalesce(CASE p_kind
    WHEN 'tax_status' THEN jsonb_typeof(p -> 'is_pkp') = 'boolean' AND CASE WHEN (p ->> 'is_pkp')::boolean THEN (p ->> 'from')::date >= '2000-01-01' ELSE p ->> 'from' IS NULL END
    WHEN 'tax_treatment' THEN p = '{}'::jsonb
    WHEN 'income_tax' THEN p ->> 'rate_bp' IN ('200','50','0') AND jsonb_typeof(p -> 'rate_bp') = 'number'
                           AND CASE WHEN p ->> 'rate_bp' = '200' THEN p ->> 'valid_until' IS NULL ELSE (p ->> 'valid_until')::date >= '2000-01-01' END
    WHEN 'bank_account' THEN length(btrim(p ->> 'bank')) BETWEEN 2 AND 60 AND p ->> 'number' ~ '^[0-9]{6,20}$' AND length(btrim(p ->> 'holder')) BETWEEN 3 AND 120
    WHEN 'fee_bearer' THEN p ->> 'bearer' IN ('vendor','none')
    WHEN 'settlement_rule' THEN p ->> 'meaning' IN ('settled','expired','failed') AND p ->> 'status' ~ '^[A-Z0-9_]{2,40}$'
  END, false);
EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN RETURN false;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_billing_decision_ok(text, jsonb) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.vendor_console_billing_settings(p_token text, p_ip text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  r jsonb;
  tx record;
  v_roles text[] := ARRAY['vendor_finance','platform_owner','vendor_auditor'];
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'billing_settings_read', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO tx FROM public.vendor_income_tax_on(v_today);
  r := jsonb_build_object('ok', true, 'role', w.role,
    'current', jsonb_build_object(
      'tax_status', (SELECT CASE WHEN v.tax_evidence_ref IS NOT NULL THEN jsonb_build_object('is_pkp', v.is_pkp, 'from', v.pkp_effective_from) END FROM public.vendor_profile v WHERE v.id = 1),
      'tax_treatment', (SELECT tax_treatment_ref FROM public.vendor_billing_policy WHERE id = 1),
      'income_tax_bp', tx.rate_bp,
      'bank_account', (SELECT d.payload FROM public.vendor_billing_decisions d WHERE d.kind = 'bank_account' AND d.state = 'approved' ORDER BY d.decided_at DESC LIMIT 1),
      'fee_bearer', (SELECT channel_fee_bearer FROM public.vendor_billing_policy WHERE id = 1),
      'settlement_rules', coalesce((SELECT jsonb_agg(jsonb_build_object('meaning', s.meaning, 'status', s.status) ORDER BY s.meaning, s.status)
                                      FROM public.autolaris_settlement_rules s WHERE s.confirmed), '[]'::jsonb)),
    'billed_this_year', (SELECT coalesce(sum(i.amount_rupiah), 0) FROM public.vendor_invoices i WHERE date_part('year', i.issue_date) = date_part('year', v_today)),
    'decisions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'payload', d.payload, 'evidence_ref', d.evidence_ref,
        'responsible_name', d.responsible_name, 'responsible_on', d.responsible_on, 'effective_from', d.effective_from, 'reason', d.reason, 'state', d.state,
        'requested_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = d.requested_by), 'requested_at', d.requested_at,
        'decided_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = d.decided_by), 'decided_at', d.decided_at,
        'decision_reason', d.decision_reason, 'mine', d.requested_by = w.staff_id) ORDER BY d.requested_at DESC)
      FROM (SELECT * FROM public.vendor_billing_decisions ORDER BY requested_at DESC LIMIT 200) d), '[]'::jsonb));
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_settings_read', NULL, NULL, 'success', NULL, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN r;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_billing_settings(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_billing_settings(text, text) TO clinic_vendor;--> statement-breakpoint

CREATE FUNCTION public.vendor_console_decision_request(p_token text, p_ip text, p_kind text, p_payload jsonb, p_evidence text, p_responsible text, p_responsible_on date,
                                                       p_effective date, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_id uuid;
  v_bad text;
  v_tax boolean := coalesce(p_kind IN ('tax_status','tax_treatment','income_tax'), false);
  v_roles text[] := ARRAY['vendor_finance','platform_owner'];
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'billing_decision_request', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF NOT public.vendor_billing_decision_ok(p_kind, p_payload) OR length(btrim(coalesce(p_evidence, ''))) NOT BETWEEN 3 AND 200
     OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500
     OR v_tax AND (length(btrim(coalesce(p_responsible, ''))) NOT BETWEEN 3 AND 120 OR p_responsible_on IS NULL OR p_responsible_on > v_today) THEN
    v_bad := 'invalid_input';
  END IF;
  IF v_bad IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('vendor_billing_decision:' || p_kind, 0));
    IF EXISTS (SELECT 1 FROM public.vendor_billing_decisions d WHERE d.kind = p_kind AND d.state = 'pending') THEN v_bad := 'already_pending'; END IF;
  END IF;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_decision_request', NULL, NULL, 'denied', v_bad, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_bad WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_IDEMPOTENCY_CONFLICT' END, 'reason', v_bad);
  END IF;
  INSERT INTO public.vendor_billing_decisions (kind, payload, evidence_ref, responsible_name, responsible_on, effective_from, reason, requested_by, requested_as)
  VALUES (p_kind, p_payload, btrim(p_evidence), CASE WHEN v_tax THEN btrim(p_responsible) END, CASE WHEN v_tax THEN p_responsible_on END,
          coalesce(CASE p_kind WHEN 'tax_status' THEN (p_payload ->> 'from')::date WHEN 'income_tax' THEN p_effective END, v_today), btrim(p_reason), w.staff_id, w.role)
  RETURNING id INTO v_id;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_decision_request', NULL, v_id, 'success', p_kind, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_decision_request(text, text, text, jsonb, text, text, date, date, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_decision_request(text, text, text, jsonb, text, text, date, date, text) TO clinic_vendor;--> statement-breakpoint

-- Approve or refuse: a platform owner who is not the requester. Approval puts the value in force in the same transaction.
CREATE FUNCTION public.vendor_console_decision_decide(p_token text, p_ip text, p_decision uuid, p_approve boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  d public.vendor_billing_decisions;
  v public.vendor_profile;
  v_bad text;
  v_roles text[] := ARRAY['platform_owner'];
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'billing_decision_decide', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO d FROM public.vendor_billing_decisions WHERE id = p_decision FOR UPDATE;
  IF d.id IS NOT NULL AND p_approve THEN SELECT * INTO v FROM public.vendor_profile WHERE id = 1 FOR UPDATE; END IF;
  v_bad := CASE
    WHEN d.id IS NULL THEN 'not_found'
    WHEN d.requested_by = w.staff_id THEN 'approver_is_requester'
    WHEN d.state <> 'pending' THEN 'already_decided'
    WHEN p_approve IS NULL OR NOT p_approve AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN 'invalid_input'
    WHEN NOT p_approve THEN NULL
    WHEN NOT EXISTS (SELECT 1 FROM public.vendor_staff s JOIN public.vendor_staff_roles r ON r.staff_id = s.id AND r.role = d.requested_as
                      WHERE s.id = d.requested_by AND s.state = 'active') THEN 'requester_inactive'
    WHEN d.kind = 'tax_status' AND v.id IS NULL THEN 'profile_missing'
    -- a clinic must not pay through a provider whose "settled" status nobody confirmed
    WHEN d.kind = 'fee_bearer' AND d.payload ->> 'bearer' = 'vendor'
         AND NOT EXISTS (SELECT 1 FROM public.autolaris_settlement_rules s WHERE s.meaning = 'settled' AND s.confirmed) THEN 'settlement_rule_first'
    WHEN d.kind = 'settlement_rule' AND EXISTS (SELECT 1 FROM public.autolaris_settlement_rules s WHERE s.status = d.payload ->> 'status' AND s.confirmed
                                                  AND s.meaning <> d.payload ->> 'meaning') THEN 'status_has_other_meaning' END;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_decision_decide', NULL, p_decision, 'denied', v_bad, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_bad WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'approver_is_requester' THEN 'ERR_APPROVER_IS_REQUESTER'
                                                             WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_bad);
  END IF;
  UPDATE public.vendor_billing_decisions SET state = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, decided_by = w.staff_id, decided_at = clock_timestamp(),
         decision_reason = nullif(btrim(p_reason), '') WHERE id = d.id;
  IF p_approve THEN
    CASE d.kind
      WHEN 'tax_status' THEN
        UPDATE public.vendor_profile SET is_pkp = (d.payload ->> 'is_pkp')::boolean, pkp_effective_from = (d.payload ->> 'from')::date, tax_evidence_ref = d.evidence_ref,
               updated_at = now() WHERE id = 1;
        INSERT INTO public.vendor_profile_changes (actor_account_id, actor_role, field, old_value, new_value, reason)
        SELECT w.account_id, w.role, k, to_jsonb(v) -> k, to_jsonb(p) -> k, d.reason FROM public.vendor_profile p, unnest(ARRAY['is_pkp','pkp_effective_from','tax_evidence_ref']) k
         WHERE p.id = 1 AND to_jsonb(v) -> k IS DISTINCT FROM to_jsonb(p) -> k;
      WHEN 'tax_treatment' THEN UPDATE public.vendor_billing_policy SET tax_treatment_ref = d.evidence_ref WHERE id = 1;
      WHEN 'fee_bearer' THEN UPDATE public.vendor_billing_policy SET channel_fee_bearer = nullif(d.payload ->> 'bearer', 'none'),
             fee_bearer_ref = CASE WHEN d.payload ->> 'bearer' = 'vendor' THEN d.evidence_ref END WHERE id = 1;
      WHEN 'settlement_rule' THEN
        INSERT INTO public.autolaris_settlement_rules AS s (meaning, status, confirmed, evidence_ref, confirmed_by)
        VALUES (d.payload ->> 'meaning', d.payload ->> 'status', true, d.evidence_ref, w.staff_id)
        ON CONFLICT ON CONSTRAINT autolaris_settlement_rules_key DO UPDATE SET confirmed = true, flag = NULL, evidence_ref = excluded.evidence_ref, confirmed_by = excluded.confirmed_by;
      ELSE NULL; -- income_tax and bank_account are read from the approved decision itself
    END CASE;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_decision_decide', NULL, d.id, 'success', CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'state', CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_decision_decide(text, text, uuid, boolean, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_decision_decide(text, text, uuid, boolean, text) TO clinic_vendor;--> statement-breakpoint

CREATE FUNCTION public.vendor_console_decision_cancel(p_token text, p_ip text, p_decision uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['vendor_finance','platform_owner'];
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'billing_decision_cancel', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  PERFORM 1 FROM public.vendor_billing_decisions WHERE id = p_decision AND requested_by = w.staff_id AND state = 'pending' FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_decision_cancel', NULL, p_decision, 'denied', 'not_found', p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND');
  END IF;
  UPDATE public.vendor_billing_decisions SET state = 'cancelled', decided_at = clock_timestamp() WHERE id = p_decision;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_decision_cancel', NULL, p_decision, 'success', NULL, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_decision_cancel(text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_decision_cancel(text, text, uuid) TO clinic_vendor;--> statement-breakpoint

-- ── V2. Bank transfers ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Vendor finance records money seen on the vendor's own bank statement. Nothing changes on the bill until another person confirms.
CREATE FUNCTION public.vendor_console_transfer_record(p_token text, p_ip text, p_invoice uuid, p_key text, p_received_on date, p_amount integer, p_sender text, p_reference text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  i public.vendor_invoices;
  t public.vendor_bank_transfers;
  v_ref text := upper(regexp_replace(coalesce(p_reference, ''), '[^A-Za-z0-9]', '', 'g'));
  v_bad text;
  v_id uuid;
  v_today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
  v_roles text[] := ARRAY['vendor_finance'];
BEGIN
  SELECT * INTO i FROM public.vendor_invoices WHERE id = p_invoice;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'billing_transfer_record', i.tenant_id);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF i.id IS NULL THEN v_bad := 'not_found';
  ELSIF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_received_on IS NULL OR p_received_on > v_today OR p_received_on < v_today - 366
     OR p_amount IS NULL OR p_amount <= 0 OR length(btrim(coalesce(p_sender, ''))) NOT BETWEEN 2 AND 120
     OR length(btrim(coalesce(p_reference, ''))) NOT BETWEEN 4 AND 80 OR length(v_ref) < 4 THEN v_bad := 'invalid_input';
  ELSE
    -- one lock for the reference and the key: two people typing the same line of the statement
    PERFORM pg_advisory_xact_lock(hashtextextended('vendor_bank_transfer', 0));
    SELECT * INTO t FROM public.vendor_bank_transfers WHERE command_key = p_key;
    IF t.id IS NOT NULL THEN
      IF t.invoice_id = i.id AND t.amount_rupiah = p_amount AND t.reference_key = v_ref AND t.recorded_by = w.staff_id THEN
        PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
        RETURN jsonb_build_object('ok', true, 'id', t.id, 'replayed', true);
      END IF;
      v_bad := 'key_reused';
    ELSIF EXISTS (SELECT 1 FROM public.vendor_bank_transfers b WHERE b.reference_key = v_ref AND b.state <> 'rejected') THEN v_bad := 'reference_used';
    END IF;
  END IF;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_transfer_record', i.tenant_id, i.id, 'denied', v_bad, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_bad WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_IDEMPOTENCY_CONFLICT' END, 'reason', v_bad);
  END IF;
  INSERT INTO public.vendor_bank_transfers (tenant_id, invoice_id, command_key, received_on, amount_rupiah, sender_name, bank_reference, reference_key, recorded_by, recorded_as)
  VALUES (i.tenant_id, i.id, p_key, p_received_on, p_amount, btrim(p_sender), btrim(p_reference), v_ref, w.staff_id, w.role) RETURNING id INTO v_id;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_transfer_record', i.tenant_id, v_id, 'success', NULL, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'replayed', false);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_transfer_record(text, text, uuid, text, date, integer, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_transfer_record(text, text, uuid, text, date, integer, text, text) TO clinic_vendor;--> statement-breakpoint

-- The second person: a platform owner who did not record it, without exception. Confirmed money pays the bill up to what is open; the rest is a
-- credit that goes to the clinic's other open bills, oldest first, then to the next bill.
CREATE FUNCTION public.vendor_console_transfer_decide(p_token text, p_ip text, p_transfer uuid, p_approve boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  t public.vendor_bank_transfers;
  i public.vendor_invoices;
  o record;
  v_bad text;
  v_pay uuid;
  v_alloc integer;
  v_roles text[] := ARRAY['platform_owner'];
BEGIN
  SELECT * INTO t FROM public.vendor_bank_transfers WHERE id = p_transfer;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'billing_transfer_decide', t.tenant_id);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF t.id IS NOT NULL THEN
    PERFORM public.vendor_billing_lock(t.tenant_id);
    SELECT * INTO i FROM public.vendor_invoices WHERE id = t.invoice_id FOR UPDATE;
    SELECT * INTO t FROM public.vendor_bank_transfers WHERE id = p_transfer FOR UPDATE;
  END IF;
  v_bad := CASE WHEN t.id IS NULL THEN 'not_found' WHEN t.recorded_by = w.staff_id THEN 'approver_is_requester' WHEN t.state <> 'recorded' THEN 'already_decided'
                WHEN p_approve IS NULL OR NOT p_approve AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN 'invalid_input' END;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_transfer_decide', t.tenant_id, p_transfer, 'denied', v_bad, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_bad WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'approver_is_requester' THEN 'ERR_APPROVER_IS_REQUESTER'
                                                             WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_bad);
  END IF;
  UPDATE public.vendor_bank_transfers SET state = CASE WHEN p_approve THEN 'confirmed' ELSE 'rejected' END, decided_by = w.staff_id, decided_at = clock_timestamp(),
         decision_reason = nullif(btrim(p_reason), '') WHERE id = t.id;
  IF p_approve THEN
    INSERT INTO public.vendor_payments (tenant_id, transfer_id, invoice_id, settled_rupiah, settled_at)
    VALUES (t.tenant_id, t.id, t.invoice_id, t.amount_rupiah, t.received_on::timestamp AT TIME ZONE 'Asia/Jakarta') RETURNING id INTO v_pay;
    v_alloc := least(CASE WHEN i.state = 'issued' THEN greatest(public.vendor_invoice_outstanding(i.id), 0) ELSE 0 END, t.amount_rupiah);
    IF v_alloc > 0 THEN
      INSERT INTO public.vendor_payment_allocations (tenant_id, payment_id, invoice_id, amount_rupiah) VALUES (t.tenant_id, v_pay, i.id, v_alloc);
      PERFORM public.vendor_invoice_settle_state(i.id);
    END IF;
    IF t.amount_rupiah > v_alloc THEN
      INSERT INTO public.vendor_credit_notes (tenant_id, source_invoice_id, kind, amount_rupiah, remaining_rupiah, reason, payment_id, created_by)
      VALUES (t.tenant_id, i.id, 'overpayment', t.amount_rupiah - v_alloc, t.amount_rupiah - v_alloc, 'Transfer melebihi sisa tagihan', v_pay, 'billing.transfer');
      -- one transfer for two bills; a bill whose PPh 23 part waits for its slip is left alone
      FOR o IN SELECT v.id FROM public.vendor_invoices v WHERE v.tenant_id = t.tenant_id AND v.state = 'issued'
                AND NOT EXISTS (SELECT 1 FROM public.vendor_withholdings h WHERE h.invoice_id = v.id AND h.state = 'active') ORDER BY v.period LOOP
        PERFORM public.vendor_billing_allocate(t.tenant_id, o.id);
      END LOOP;
    END IF;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_transfer_decide', t.tenant_id, t.id, 'success', CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'state', CASE WHEN p_approve THEN 'confirmed' ELSE 'rejected' END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_transfer_decide(text, text, uuid, boolean, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_transfer_decide(text, text, uuid, boolean, text) TO clinic_vendor;--> statement-breakpoint

-- ── V4. The tax invoice made in Coretax: its number and date on the bill. A correction is a new row. ──────────────────────────────────
CREATE FUNCTION public.vendor_console_tax_invoice_record(p_token text, p_ip text, p_invoice uuid, p_number text, p_issued_on date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  i public.vendor_invoices;
  v_no text := regexp_replace(coalesce(p_number, ''), '[ .-]', '', 'g');
  v_bad text;
  v_roles text[] := ARRAY['vendor_finance'];
BEGIN
  SELECT * INTO i FROM public.vendor_invoices WHERE id = p_invoice;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'billing_tax_invoice', i.tenant_id);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF i.id IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended('vendor_tax_invoice', 0)); END IF;
  v_bad := CASE WHEN i.id IS NULL THEN 'not_found' WHEN i.tax_basis ->> 'status' IS DISTINCT FROM 'pkp' THEN 'bill_without_vat'
                WHEN v_no !~ '^[0-9]{16,17}$' OR p_issued_on IS NULL OR p_issued_on > (now() AT TIME ZONE 'Asia/Jakarta')::date OR p_issued_on < i.issue_date - 31 THEN 'invalid_input'
                WHEN EXISTS (SELECT 1 FROM public.vendor_tax_invoices t WHERE t.number = v_no AND t.invoice_id <> i.id) THEN 'number_used' END;
  IF v_bad IS NULL AND public.vendor_tax_invoice_of(i.id) IS DISTINCT FROM jsonb_build_object('number', v_no, 'date', p_issued_on) THEN
    INSERT INTO public.vendor_tax_invoices (tenant_id, invoice_id, number, issued_on, recorded_by, recorded_as) VALUES (i.tenant_id, i.id, v_no, p_issued_on, w.staff_id, w.role);
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_tax_invoice', i.tenant_id, i.id, CASE WHEN v_bad IS NULL THEN 'success' ELSE 'denied' END, v_bad, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN CASE WHEN v_bad IS NULL THEN jsonb_build_object('ok', true) ELSE jsonb_build_object('ok', false, 'code',
    CASE v_bad WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_bad) END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_tax_invoice_record(text, text, uuid, text, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_tax_invoice_record(text, text, uuid, text, date) TO clinic_vendor;--> statement-breakpoint

-- ── V3. PPh 23 withheld by the clinic ────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.vendor_withholding_choose(p_key text, p_invoice uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  i public.vendor_invoices;
  h public.vendor_withholdings;
  tx record;
BEGIN
  SELECT x0.tenant_id, x0.staff_id, x0.role INTO a FROM public.tenant_actor_lock() x0;
  IF a.role NOT IN ('owner','finance') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner or finance withholds tax on the server fee' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN RAISE EXCEPTION 'ERR_INVALID_INPUT: key' USING ERRCODE = '22023'; END IF;
  PERFORM public.vendor_billing_lock(a.tenant_id);
  SELECT * INTO i FROM public.vendor_invoices WHERE tenant_id = a.tenant_id AND id = p_invoice FOR UPDATE;
  IF i.id IS NULL THEN RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO h FROM public.vendor_withholdings WHERE tenant_id = a.tenant_id AND command_key = p_key;
  IF h.id IS NOT NULL THEN
    IF h.invoice_id <> i.id THEN RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: key_reused' USING ERRCODE = '40001'; END IF;
    RETURN jsonb_build_object('id', h.id, 'amount', h.amount_rupiah, 'replayed', true);
  END IF;
  IF i.state NOT IN ('issued','paid') THEN RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice_closed' USING ERRCODE = '40001'; END IF;
  IF EXISTS (SELECT 1 FROM public.vendor_withholdings x WHERE x.invoice_id = i.id AND x.state = 'active') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: withholding_active' USING ERRCODE = '40001';
  END IF;
  -- an open VA or QRIS asks the full amount: it must end first
  IF EXISTS (SELECT 1 FROM public.vendor_payment_attempts x WHERE x.invoice_id = i.id AND x.state IN ('creating','pending','unknown')) AND i.state = 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: attempt_open' USING ERRCODE = '40001';
  END IF;
  SELECT * INTO tx FROM public.vendor_income_tax_on((now() AT TIME ZONE 'Asia/Jakarta')::date);
  IF tx.rate_bp IS NULL THEN RAISE EXCEPTION 'ERR_VERSION_CONFLICT: income_tax_pending' USING ERRCODE = '40001'; END IF;
  -- the full fee without VAT, not the 11/12 base; half a rupiah and more goes up (PMK 141/2015 Pasal 1; PER-11/PJ/2025 Pasal 129)
  INSERT INTO public.vendor_withholdings (tenant_id, invoice_id, command_key, decision_id, rate_bp, basis_rupiah, amount_rupiah, source_text, chosen_by, chosen_as)
  VALUES (a.tenant_id, i.id, p_key, tx.decision_id, tx.rate_bp, i.amount_rupiah, round(i.amount_rupiah::numeric * tx.rate_bp / 10000), tx.source_text, a.staff_id, a.role)
  RETURNING * INTO h;
  PERFORM public.audit_append('money_correction', 'vendor_withholding', h.id, 'success', 'vendor_withholding_choose');
  RETURN jsonb_build_object('id', h.id, 'amount', h.amount_rupiah, 'replayed', false);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_withholding_choose(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_withholding_choose(text, uuid) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.vendor_withholding_cancel(p_invoice uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  h public.vendor_withholdings;
BEGIN
  SELECT x0.tenant_id, x0.staff_id, x0.role INTO a FROM public.tenant_actor_lock() x0;
  IF a.role NOT IN ('owner','finance') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner or finance withholds tax on the server fee' USING ERRCODE = '42501';
  END IF;
  PERFORM public.vendor_billing_lock(a.tenant_id);
  PERFORM 1 FROM public.vendor_invoices WHERE tenant_id = a.tenant_id AND id = p_invoice FOR UPDATE;
  SELECT * INTO h FROM public.vendor_withholdings WHERE tenant_id = a.tenant_id AND invoice_id = p_invoice AND state = 'active' FOR UPDATE;
  IF h.id IS NULL THEN RAISE EXCEPTION 'ERR_NOT_FOUND: no active withholding' USING ERRCODE = 'P0002'; END IF;
  IF EXISTS (SELECT 1 FROM public.vendor_withholding_slips s WHERE s.withholding_id = h.id AND s.state <> 'rejected') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slip_sent' USING ERRCODE = '40001';
  END IF;
  -- an open VA or QRIS asks the lower amount: it must end first
  IF EXISTS (SELECT 1 FROM public.vendor_payment_attempts x WHERE x.invoice_id = p_invoice AND x.state IN ('creating','pending','unknown')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: attempt_open' USING ERRCODE = '40001';
  END IF;
  UPDATE public.vendor_withholdings SET state = 'cancelled', cancelled_at = clock_timestamp() WHERE id = h.id;
  PERFORM public.audit_append('money_correction', 'vendor_withholding', h.id, 'success', 'vendor_withholding_cancel');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_withholding_cancel(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_withholding_cancel(uuid) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.vendor_withholding_slip(p_key text, p_invoice uuid, p_number text, p_date date, p_amount integer, p_file_name text, p_content bytea, p_sha256 text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  i public.vendor_invoices;
  h public.vendor_withholdings;
  s public.vendor_withholding_slips;
  v_no text := upper(btrim(coalesce(p_number, '')));
  v_type text;
BEGIN
  SELECT x0.tenant_id, x0.staff_id, x0.role INTO a FROM public.tenant_actor_lock() x0;
  IF a.role NOT IN ('owner','finance') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner or finance sends a withholding slip' USING ERRCODE = '42501';
  END IF;
  -- the type comes from the bytes and the checksum is recomputed here, never the caller's
  v_type := public.media_sniff(p_content);
  IF p_content IS NULL OR octet_length(p_content) NOT BETWEEN 1 AND 5242880 OR v_type IS NULL OR p_sha256 IS DISTINCT FROM encode(sha256(p_content), 'hex') THEN
    RAISE EXCEPTION 'ERR_INVALID_FILE: PDF, PNG or JPEG up to 5 MB' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR v_no !~ '^[A-Z0-9./-]{4,60}$' OR p_amount IS NULL OR p_amount < 0
     OR length(btrim(coalesce(p_file_name, ''))) NOT BETWEEN 1 AND 200 OR p_file_name ~ '[/\\]' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: slip' USING ERRCODE = '22023';
  END IF;
  PERFORM public.vendor_billing_lock(a.tenant_id);
  SELECT * INTO i FROM public.vendor_invoices WHERE tenant_id = a.tenant_id AND id = p_invoice FOR UPDATE;
  SELECT * INTO h FROM public.vendor_withholdings WHERE tenant_id = a.tenant_id AND invoice_id = p_invoice AND state = 'active' FOR UPDATE;
  IF h.id IS NULL THEN RAISE EXCEPTION 'ERR_NOT_FOUND: no active withholding' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO s FROM public.vendor_withholding_slips WHERE tenant_id = a.tenant_id AND command_key = p_key;
  IF s.id IS NOT NULL THEN
    IF s.withholding_id <> h.id OR s.sha256 <> p_sha256 OR s.slip_number <> v_no THEN RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: key_reused' USING ERRCODE = '40001'; END IF;
    RETURN jsonb_build_object('id', s.id, 'replayed', true);
  END IF;
  IF p_date IS NULL OR p_date > (now() AT TIME ZONE 'Asia/Jakarta')::date OR p_date < i.issue_date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: slip_date' USING ERRCODE = '22023';
  END IF;
  IF p_amount > h.amount_rupiah OR p_amount = 0 AND h.amount_rupiah > 0 THEN RAISE EXCEPTION 'ERR_INVALID_INPUT: slip_amount' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM public.vendor_withholding_slips x WHERE x.withholding_id = h.id AND x.state <> 'rejected') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slip_sent' USING ERRCODE = '40001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.vendor_withholding_slips x WHERE x.tenant_id = a.tenant_id AND x.slip_number = v_no AND x.state <> 'rejected') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slip_number_used' USING ERRCODE = '40001';
  END IF;
  INSERT INTO public.vendor_withholding_slips (tenant_id, withholding_id, command_key, slip_number, slip_date, amount_rupiah, file_name, media_type, sha256, content, submitted_by, submitted_as)
  VALUES (a.tenant_id, h.id, p_key, v_no, p_date, p_amount, btrim(p_file_name), v_type, p_sha256, p_content, a.staff_id, a.role) RETURNING id INTO s.id;
  PERFORM public.audit_append('money_correction', 'vendor_withholding_slip', s.id, 'success', 'vendor_withholding_slip');
  RETURN jsonb_build_object('id', s.id, 'replayed', false);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_withholding_slip(text, uuid, text, date, integer, text, bytea, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_withholding_slip(text, uuid, text, date, integer, text, bytea, text) TO clinic_app;--> statement-breakpoint

-- Vendor finance opens the slip and checks it. Accepted: its amount becomes a credit on this bill, or on the next one when the bill was paid in full.
CREATE FUNCTION public.vendor_console_slip_file(p_token text, p_ip text, p_slip uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  s public.vendor_withholding_slips;
  v_roles text[] := ARRAY['vendor_finance','platform_owner','vendor_auditor'];
BEGIN
  SELECT * INTO s FROM public.vendor_withholding_slips WHERE id = p_slip;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'billing_slip_file', s.tenant_id);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_slip_file', s.tenant_id, s.id, CASE WHEN s.id IS NULL THEN 'denied' ELSE 'success' END,
                            CASE WHEN s.id IS NULL THEN 'not_found' END, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  IF s.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND'); END IF;
  RETURN jsonb_build_object('ok', true, 'file_name', s.file_name, 'media_type', s.media_type, 'content', encode(s.content, 'base64'));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_slip_file(text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_slip_file(text, text, uuid) TO clinic_vendor;--> statement-breakpoint

CREATE FUNCTION public.vendor_console_slip_decide(p_token text, p_ip text, p_slip uuid, p_approve boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  s record;
  v_bad text;
  v_roles text[] := ARRAY['vendor_finance'];
BEGIN
  SELECT x.id, x.tenant_id, x.state, x.amount_rupiah, h.invoice_id INTO s FROM public.vendor_withholding_slips x JOIN public.vendor_withholdings h ON h.id = x.withholding_id WHERE x.id = p_slip;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'billing_slip_decide', s.tenant_id);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF s.id IS NOT NULL THEN
    PERFORM public.vendor_billing_lock(s.tenant_id);
    PERFORM 1 FROM public.vendor_invoices WHERE id = s.invoice_id FOR UPDATE;
    s.state := (SELECT x.state FROM public.vendor_withholding_slips x WHERE x.id = p_slip FOR UPDATE);
  END IF;
  v_bad := CASE WHEN s.id IS NULL THEN 'not_found' WHEN s.state <> 'submitted' THEN 'already_decided'
                WHEN p_approve IS NULL OR NOT p_approve AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN 'invalid_input' END;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_slip_decide', s.tenant_id, p_slip, 'denied', v_bad, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_bad WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END, 'reason', v_bad);
  END IF;
  UPDATE public.vendor_withholding_slips SET state = CASE WHEN p_approve THEN 'accepted' ELSE 'rejected' END, decided_by = w.staff_id, decided_at = clock_timestamp(),
         decision_reason = nullif(btrim(p_reason), '') WHERE id = s.id;
  IF p_approve AND s.amount_rupiah > 0 THEN
    INSERT INTO public.vendor_credit_notes (tenant_id, source_invoice_id, kind, amount_rupiah, remaining_rupiah, reason, slip_id, created_by)
    VALUES (s.tenant_id, s.invoice_id, 'withholding', s.amount_rupiah, s.amount_rupiah, 'Bukti potong PPh 23 diterima', s.id, 'billing.slip');
    PERFORM public.vendor_billing_allocate(s.tenant_id, s.invoice_id);
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'billing_slip_decide', s.tenant_id, s.id, 'success', CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'state', CASE WHEN p_approve THEN 'accepted' ELSE 'rejected' END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_slip_decide(text, text, uuid, boolean, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_slip_decide(text, text, uuid, boolean, text) TO clinic_vendor;
