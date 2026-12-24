-- 0327_promo_terms: q-market
-- Promo terms (q-market-2): the ordinary conditions of a clinic promo beside period, quota, items and branches: a minimum purchase, "only with this
-- payment", "only in the birthday month"; the offers a cashier taps; and taking a code off a bill that is issued and not paid. Expand only: five
-- columns with a default, four functions with one more rule each. A version without the new terms behaves exactly as before (0097).
-- Rollback: the older image never sets the new terms; a code that has them stays enforced by these triggers.

-- ── 1. The terms, on the version, so an old version stays what it was. ──
ALTER TABLE public.promo_code_versions ADD COLUMN min_spend bigint, ADD COLUMN pay_method text, ADD COLUMN pay_bank text, ADD COLUMN birthday_month boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE public.promo_code_versions ADD CONSTRAINT promo_code_versions_terms_check CHECK (
  (min_spend IS NULL OR min_spend BETWEEN 1 AND 1000000000000) AND (pay_method IS NULL OR pay_method IN ('edc','qris'))
  AND (pay_bank IS NULL OR pay_method = 'edc' AND length(btrim(pay_bank)) BETWEEN 2 AND 40));--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_version_insert(p_tenant uuid, p_promo uuid, p_key text, p jsonb, p_staff uuid, p_role text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid;
  v_items uuid[];
  v_branches uuid[];
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'valid_from' - 'valid_to' - 'discount_kind' - 'discount_value' - 'max_discount' - 'item_ids' - 'branch_ids' - 'per_patient_limit' - 'min_spend' - 'pay_method' - 'pay_bank' - 'birthday_month' <> '{}'::jsonb
     OR coalesce(p ->> 'valid_from', '') !~ '^\d{4}-\d{2}-\d{2}$' OR coalesce(p ->> 'valid_to', '') !~ '^\d{4}-\d{2}-\d{2}$'
     OR coalesce(p ->> 'discount_kind', '') NOT IN ('percent','rupiah')
     OR jsonb_typeof(p -> 'discount_value') IS DISTINCT FROM 'number' OR (p ->> 'discount_value') !~ '^\d{1,13}$'
     OR p ? 'max_discount' AND jsonb_typeof(p -> 'max_discount') <> 'null' AND (jsonb_typeof(p -> 'max_discount') <> 'number' OR (p ->> 'max_discount') !~ '^\d{1,13}$')
     OR p ? 'per_patient_limit' AND jsonb_typeof(p -> 'per_patient_limit') <> 'null' AND (jsonb_typeof(p -> 'per_patient_limit') <> 'number' OR (p ->> 'per_patient_limit') !~ '^\d{1,4}$')
     OR p ? 'min_spend' AND jsonb_typeof(p -> 'min_spend') <> 'null' AND (jsonb_typeof(p -> 'min_spend') <> 'number' OR (p ->> 'min_spend') !~ '^\d{1,13}$')
     OR p ? 'pay_method' AND jsonb_typeof(p -> 'pay_method') NOT IN ('null','string') OR p ? 'pay_bank' AND jsonb_typeof(p -> 'pay_bank') NOT IN ('null','string')
     OR p ? 'birthday_month' AND jsonb_typeof(p -> 'birthday_month') <> 'boolean'
     OR jsonb_typeof(p -> 'item_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'item_ids') NOT BETWEEN 1 AND 200
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> 'item_ids') x WHERE x !~ '^[0-9a-fA-F-]{36}$')
     OR p ? 'branch_ids' AND (jsonb_typeof(p -> 'branch_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'branch_ids') > 50
                              OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> 'branch_ids') x WHERE x !~ '^[0-9a-fA-F-]{36}$')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_terms' USING ERRCODE = '22023';
  END IF;
  v_items := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(p -> 'item_ids') x);
  v_branches := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(p -> 'branch_ids', '[]'::jsonb)) x);
  IF EXISTS (SELECT 1 FROM unnest(v_items) x WHERE NOT EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = p_tenant AND ci.id = x AND ci.kind <> 'material'))
     OR EXISTS (SELECT 1 FROM unnest(v_branches) x WHERE NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = x)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: promo item or branch' USING ERRCODE = 'P0002';
  END IF;
  -- Peraturan BPOM 7/2026 Pasal 35 to 37: no promotion of a medicine. Versions from before this rule keep their items.
  IF EXISTS (SELECT 1 FROM unnest(v_items) x WHERE public.item_is_medicine(p_tenant, x)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_medicine' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.promo_code_versions (tenant_id, promo_id, version, valid_from, valid_to, discount_kind, discount_value, max_discount, item_ids, branch_ids,
                                            per_patient_limit, min_spend, pay_method, pay_bank, birthday_month, command_key, created_by, created_as)
    VALUES (p_tenant, p_promo, 1 + coalesce((SELECT max(x.version) FROM public.promo_code_versions x WHERE x.tenant_id = p_tenant AND x.promo_id = p_promo), 0),
            (p ->> 'valid_from')::date, (p ->> 'valid_to')::date, p ->> 'discount_kind', (p ->> 'discount_value')::bigint,
            NULLIF(p ->> 'max_discount', '')::bigint, v_items, v_branches, NULLIF(p ->> 'per_patient_limit', '')::smallint,
            (p ->> 'min_spend')::bigint, p ->> 'pay_method', btrim(p ->> 'pay_bank'), coalesce((p ->> 'birthday_month')::boolean, false), p_key, p_staff, p_role)
    RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation OR datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_terms' USING ERRCODE = '22023';
  END;
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_codes_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','admin_pusat','marketing','finance','auditor','manager','fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read promo codes' USING ERRCODE = '42501';
  END IF;
  IF NOT (public.tenant_capability('configuration') OR public.tenant_capability('cashier')) THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: promo codes are not available now' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'quota', c.quota, 'used', c.used, 'active', c.active,
      'versions', (SELECT jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'valid_from', v.valid_from, 'valid_to', v.valid_to,
                          'discount_kind', v.discount_kind, 'discount_value', v.discount_value, 'max_discount', v.max_discount,
                          'item_ids', v.item_ids, 'branch_ids', v.branch_ids, 'per_patient_limit', v.per_patient_limit,
                          'min_spend', v.min_spend, 'pay_method', v.pay_method, 'pay_bank', v.pay_bank, 'birthday_month', v.birthday_month,
                          'reserved', (SELECT count(*) FROM public.promo_usages u WHERE u.tenant_id = v.tenant_id AND u.version_id = v.id AND u.state = 'reserved'),
                          'consumed', (SELECT count(*) FROM public.promo_usages u WHERE u.tenant_id = v.tenant_id AND u.version_id = v.id AND u.state = 'consumed'),
                          'released', (SELECT count(*) FROM public.promo_usages u WHERE u.tenant_id = v.tenant_id AND u.version_id = v.id AND u.state = 'released'),
                          'discount_given', (SELECT coalesce(sum(u.discount), 0) FROM public.promo_usages u WHERE u.tenant_id = v.tenant_id AND u.version_id = v.id AND u.state = 'consumed'))
                          ORDER BY v.version DESC)
                     FROM public.promo_code_versions v WHERE v.tenant_id = c.tenant_id AND v.promo_id = c.id))
      ORDER BY c.code) FROM public.promo_codes c WHERE c.tenant_id = a.tenant_id), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- ── 2. Minimum and birthday month, checked when the code is taken (promo_usages is written after every line of the bill exists). ──
-- The bill before any discount, without medicines: what counts towards "Belanja minimum".
CREATE FUNCTION public.promo_bill_gross(p_tenant uuid, p_invoice uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(l.unit_price * l.quantity), 0)::bigint FROM public.invoice_lines l
   WHERE l.tenant_id = p_tenant AND l.invoice_id = p_invoice AND l.cancelled_amount < l.line_total AND NOT public.item_is_medicine(l.tenant_id, l.item_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_bill_gross(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- NULL = this patient may use a birthday code on that day at the branch; else why not.
CREATE FUNCTION public.promo_birthday_refusal(p_tenant uuid, p_patient uuid, p_branch uuid, p_at timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN d.birth_date IS NULL THEN 'promo_birthday_unknown'
              WHEN extract(month FROM d.birth_date) <> extract(month FROM public.promo_branch_date(p_tenant, p_branch, p_at)) THEN 'promo_birthday' END
    FROM (SELECT (SELECT x.birth_date FROM public.patients x WHERE x.tenant_id = p_tenant AND x.id = public.patient_canonical(p_tenant, p_patient)) AS birth_date) d
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_birthday_refusal(uuid, uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.promo_usages_terms() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v public.promo_code_versions;
  v_why text;
BEGIN
  SELECT * INTO v FROM public.promo_code_versions x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.version_id;
  IF v.min_spend IS NOT NULL AND public.promo_bill_gross(NEW.tenant_id, NEW.invoice_id) < v.min_spend THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_min_spend' USING ERRCODE = '55000';
  END IF;
  IF v.birthday_month THEN
    v_why := public.promo_birthday_refusal(NEW.tenant_id, NEW.patient_id, NEW.branch_id, clock_timestamp());
    IF v_why IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_why USING ERRCODE = '55000';
    END IF;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_usages_terms() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER promo_usages_terms BEFORE INSERT ON public.promo_usages FOR EACH ROW EXECUTE FUNCTION public.promo_usages_terms();--> statement-breakpoint
ALTER TABLE public.promo_usages ENABLE ALWAYS TRIGGER promo_usages_terms;--> statement-breakpoint

-- ── 3. "Bayar dengan": checked when money comes in. A bank refuses a split payment, so ONE payment of the named kind must, with the discount added
-- back, reach the minimum; a code without a minimum asks that payment to cover what is left of its lines. Met once, the rest may be paid in any way. ──
CREATE FUNCTION public.promo_bank_key(p_bank text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT regexp_replace(upper(coalesce(p_bank, '')), '[^A-Z0-9]|^(BANK|PT)\s+', '', 'g') $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_bank_key(text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.promo_pays_with(p_method text, p_details jsonb, p_want text, p_bank text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_want WHEN 'edc' THEN p_method = 'edc' AND (p_bank IS NULL OR public.promo_bank_key(p_details ->> 'bank') = public.promo_bank_key(p_bank))
                     WHEN 'qris' THEN p_method IN ('qris','qris_manual') ELSE false END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_pays_with(text, jsonb, text, text) FROM PUBLIC;--> statement-breakpoint
-- The codes of a bill that still wait for their payment: how, with which bank, and at least how much in one payment.
CREATE FUNCTION public.promo_payment_due(p_tenant uuid, p_invoice uuid)
RETURNS TABLE (line_id uuid, code text, pay_method text, pay_bank text, amount bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH u AS (
    SELECT v.id AS version_id, c.code, v.pay_method, v.pay_bank, (array_agg(l.id ORDER BY l.id))[1] AS line_id, v.min_spend, coalesce(v.min_spend, 0) - sum(l.discount) AS floor,
           sum(greatest(0, l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id))) AS left_over
      FROM public.promo_usages x JOIN public.promo_code_versions v ON v.tenant_id = x.tenant_id AND v.id = x.version_id AND v.pay_method IS NOT NULL
      JOIN public.promo_codes c ON c.tenant_id = v.tenant_id AND c.id = v.promo_id
      JOIN public.invoice_lines l ON l.tenant_id = x.tenant_id AND l.id = x.invoice_line_id
     WHERE x.tenant_id = p_tenant AND x.invoice_id = p_invoice AND x.state = 'reserved'
     GROUP BY v.id, c.code, v.pay_method, v.pay_bank, v.min_spend)
  SELECT u.line_id, u.code, u.pay_method, u.pay_bank, greatest(CASE WHEN u.min_spend IS NULL THEN u.left_over ELSE u.floor END, 1)::bigint FROM u
   WHERE NOT EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.invoice_id = p_invoice AND NOT y.is_simulated
                        AND public.promo_pays_with(y.method, y.details, u.pay_method, u.pay_bank) AND y.amount >= u.floor)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_payment_due(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.promo_payment_check(p_tenant uuid, p_invoice uuid, p_tenders jsonb) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.promo_payment_due(p_tenant, p_invoice) d
              WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_tenders) t WHERE public.promo_pays_with(t ->> 'method', t -> 'details', d.pay_method, d.pay_bank)
                                   AND (t ->> 'amount')::bigint >= d.amount)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_payment' USING ERRCODE = '55000';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_payment_check(uuid, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
-- Leaving the rest as Piutang is not that payment.
CREATE FUNCTION public.invoice_lines_promo_receivable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.receivable_amount > OLD.receivable_amount AND NEW.discount_kind = 'promo'
     AND EXISTS (SELECT 1 FROM public.promo_usages u WHERE u.tenant_id = NEW.tenant_id AND u.invoice_line_id = NEW.id AND u.state = 'reserved')
     AND EXISTS (SELECT 1 FROM public.promo_payment_due(NEW.tenant_id, NEW.invoice_id)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_payment' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.invoice_lines_promo_receivable() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER invoice_lines_promo_receivable BEFORE UPDATE OF receivable_amount ON public.invoice_lines FOR EACH ROW EXECUTE FUNCTION public.invoice_lines_promo_receivable();--> statement-breakpoint
ALTER TABLE public.invoice_lines ENABLE ALWAYS TRIGGER invoice_lines_promo_receivable;--> statement-breakpoint

-- ── 4. Lepas Kode: the patient pays another way, so the code comes off the issued bill before any money. ──
CREATE FUNCTION public.app_promo_take_off() RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT NULLIF(pg_catalog.current_setting('app.promo_take_off', true), '') $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_promo_take_off() FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.invoice_lines_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'invoice lines are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
  -- T-105 G-Q4 S1 >>
    IF NEW.selection_item_id IS NOT NULL OR NEW.dispensing_id IS NOT NULL THEN
      RAISE EXCEPTION 'a selection link is set by invoice_issue only' USING ERRCODE = '42501';
    END IF;
  -- T-105 G-Q4 S1 <<
    IF NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id AND i.state = 'draft') THEN
      RAISE EXCEPTION 'lines are added to a draft invoice only' USING ERRCODE = '42501';
    END IF;
    IF NEW.plan_item_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id
                                                     AND i.visit_id IS NOT NULL AND NOT i.counter) THEN
      RAISE EXCEPTION 'an addition line is on a visit invoice' USING ERRCODE = '42501';
    END IF;
    IF NEW.discount_approval_id IS NOT NULL AND (NEW.discount <> 0 OR NOT EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = NEW.tenant_id
         AND ap.id = NEW.discount_approval_id AND ap.type = 'manual_discount' AND ap.subject_kind = 'invoice_line' AND ap.subject_id = NEW.id AND ap.state = 'pending'
         AND ap.amount_rupiah BETWEEN 1 AND NEW.unit_price * NEW.quantity)) THEN
      RAISE EXCEPTION 'a requested discount opens at full price with its own pending approval' USING ERRCODE = '42501';
    END IF;
    IF NEW.discount_kind = 'promo' AND (NEW.discount < 1 OR NEW.discount_approval_id IS NOT NULL OR NEW.substitution_id IS NOT NULL) THEN -- T-081
      RAISE EXCEPTION 'a promo line opens with its discount and no approval' USING ERRCODE = '42501';
    END IF;
    IF NEW.cancelled_amount <> 0 OR NEW.moved_to_balance <> 0 OR NEW.vat_reversed_amount <> 0 OR NEW.receivable_amount <> 0 THEN
      RAISE EXCEPTION 'a line opens with nothing cancelled or moved' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- T-105 G-Q4 S1 >>
  -- the link is set once, from NULL, while the invoice is still a draft (inside invoice_issue, before it is issued); then immutable
  IF (NEW.selection_item_id, NEW.dispensing_id) IS DISTINCT FROM (OLD.selection_item_id, OLD.dispensing_id) AND NOT (
       OLD.selection_item_id IS NULL AND OLD.dispensing_id IS NULL AND public.app_selection_link() = NEW.id::text
       AND EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id AND i.state = 'draft')) THEN
    RAISE EXCEPTION 'an invoice line selection link is set once by invoice_issue' USING ERRCODE = '42501';
  END IF;
  -- T-105 G-Q4 S1 <<
  -- q-market-2: promo_take_off puts the full price back, once, before any payment; a DP already on the line stays on it
  IF OLD.discount_kind = 'promo' AND NEW.discount_kind IS NULL AND public.app_promo_take_off() = OLD.id::text THEN
    IF to_jsonb(NEW) - ARRAY['discount','discount_kind','line_total','vat_base','vat_amount'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['discount','discount_kind','line_total','vat_base','vat_amount']
       OR NEW.discount <> 0 OR NEW.line_total <> OLD.unit_price * OLD.quantity OR OLD.cancelled_amount <> 0 OR OLD.moved_to_balance <> 0 OR OLD.receivable_amount <> 0 OR OLD.vat_reversed_amount <> 0
       OR OLD.tax_document_ref IS NOT NULL OR EXISTS (SELECT 1 FROM public.payment_allocations a WHERE a.tenant_id = OLD.tenant_id AND a.invoice_line_id = OLD.id)
       OR NOT EXISTS (SELECT 1 FROM public.invoices iv, public.tax_vat_split(NEW.line_total, OLD.tax_category, iv.is_pkp_at_issue) s
                                                             WHERE iv.tenant_id = OLD.tenant_id AND iv.id = OLD.invoice_id AND iv.state = 'issued' AND s.base = NEW.vat_base AND s.vat = NEW.vat_amount) THEN
      RAISE EXCEPTION 'an invoice line is frozen' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.invoice_id, NEW.item_id, NEW.catalog_version_id, NEW.quantity, NEW.unit_price,
      NEW.tax_category, NEW.tax_basis, NEW.created_at, NEW.plan_item_id, NEW.substitution_id, NEW.discount_kind, NEW.discount_approval_id)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.invoice_id, OLD.item_id, OLD.catalog_version_id, OLD.quantity, OLD.unit_price,
      OLD.tax_category, OLD.tax_basis, OLD.created_at, OLD.plan_item_id, OLD.substitution_id, OLD.discount_kind, OLD.discount_approval_id)
     -- T-080: discount, total and VAT change once, from 0 to the approved amount, on an untouched line
     OR (NEW.discount, NEW.line_total, NEW.vat_base, NEW.vat_amount) IS DISTINCT FROM (OLD.discount, OLD.line_total, OLD.vat_base, OLD.vat_amount)
        AND NOT coalesce(OLD.discount = 0 AND OLD.discount_approval_id IS NOT NULL AND OLD.vat_recognised_amount = 0 AND OLD.cancelled_amount = 0
                 AND OLD.moved_to_balance = 0 AND OLD.receivable_amount = 0 AND OLD.tax_document_ref IS NULL AND public.kasir_line_paid(OLD.tenant_id, OLD.id) = 0
                 AND NEW.line_total = OLD.unit_price * OLD.quantity - NEW.discount
                 AND (NEW.vat_base, NEW.vat_amount) = (SELECT s.base, s.vat FROM public.invoices iv, public.tax_vat_split(NEW.line_total, OLD.tax_category, iv.is_pkp_at_issue) s
                                                        WHERE iv.tenant_id = OLD.tenant_id AND iv.id = OLD.invoice_id)
                 AND NEW.discount = (SELECT ap.amount_rupiah FROM public.approvals ap WHERE ap.tenant_id = OLD.tenant_id AND ap.id = OLD.discount_approval_id AND ap.state = 'approved')
                 AND NOT EXISTS (SELECT 1 FROM public.payment_allocations a WHERE a.tenant_id = OLD.tenant_id AND a.invoice_line_id = OLD.id), false)
        -- (coalesce: no approved approval → the subquery is NULL, and a NULL here must refuse, not pass)
     OR NEW.cancelled_amount < OLD.cancelled_amount -- units may be taken off one after another, never put back
     OR NEW.moved_to_balance < OLD.moved_to_balance OR NEW.moved_to_balance > public.kasir_line_paid(NEW.tenant_id, NEW.id)
     -- T-078: the receivable remainder is set once, from 0, within the unpaid remainder at that moment.
     OR OLD.receivable_amount <> 0 AND NEW.receivable_amount <> OLD.receivable_amount
     OR OLD.receivable_amount = 0 AND NEW.receivable_amount > NEW.line_total - NEW.cancelled_amount - public.kasir_line_paid(NEW.tenant_id, NEW.id)
     OR NEW.vat_reversed_amount < OLD.vat_reversed_amount
     OR NEW.vat_recognised_amount < OLD.vat_recognised_amount
     OR OLD.vat_recognised_at IS NOT NULL AND NEW.vat_recognised_at IS DISTINCT FROM OLD.vat_recognised_at AND NEW.vat_recognised_amount = OLD.vat_recognised_amount
     OR OLD.tax_document_ref IS NOT NULL AND NEW.tax_document_ref IS DISTINCT FROM OLD.tax_document_ref THEN
    RAISE EXCEPTION 'an invoice line is frozen' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.package_sessions_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  pk public.packages;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'package sessions are never deleted' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.package_id;
  IF TG_OP = 'INSERT' THEN
    -- the replacement of a corrected session: the same service and value, on the same package
    IF NEW.replaces_session_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM public.package_sessions o WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.replaces_session_id AND o.package_id = NEW.package_id AND o.state = 'reversed'
            AND o.service_item_id = NEW.service_item_id AND o.allocated_value = NEW.allocated_value) THEN
      RAISE EXCEPTION 'a replacement session takes the place of a corrected one' USING ERRCODE = '42501';
    END IF;
    IF NEW.state <> 'available' OR NEW.vat_recognised_amount <> 0 OR NEW.version <> 0 OR cardinality(NEW.returned_execution_ids) <> 0 OR pk.state IS DISTINCT FROM 'active' THEN
      RAISE EXCEPTION 'a session opens available on an active package' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- a counted session becomes 'reversed' once, by an approved reversal, and keeps everything it was
  IF OLD.state = 'redeemed' AND NEW.state = 'reversed' THEN
    IF to_jsonb(NEW) - ARRAY['state','reversed_at','version'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['state','reversed_at','version'] OR NEW.version <> OLD.version + 1
       OR NOT EXISTS (SELECT 1 FROM public.package_session_reversals r WHERE r.tenant_id = NEW.tenant_id AND r.session_id = NEW.id AND r.state = 'approved' AND r.decided_at = NEW.reversed_at) THEN
      RAISE EXCEPTION 'a counted session is corrected only by an approved reversal' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.state = 'reversed' THEN
    RAISE EXCEPTION 'a corrected session never changes again' USING ERRCODE = '42501';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.package_id, NEW.seq, NEW.replaces_session_id, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.package_id, OLD.seq, OLD.replaces_session_id, OLD.created_at)
     OR OLD.state IN ('redeemed','closed') AND (NEW.state, NEW.service_item_id, NEW.allocated_value, NEW.reserved_visit_id, NEW.reserved_execution_id, NEW.redeemed_at)
        IS DISTINCT FROM (OLD.state, OLD.service_item_id, OLD.allocated_value, OLD.reserved_visit_id, OLD.reserved_execution_id, OLD.redeemed_at)
     OR NOT (NEW.state = OLD.state OR OLD.state = 'available' AND NEW.state IN ('reserved','closed') OR OLD.state = 'reserved' AND NEW.state IN ('available','redeemed','closed'))
     OR NOT (OLD.returned_execution_ids <@ NEW.returned_execution_ids)
     -- T-082 (r1 P1-2): the treated patient is frozen once redeemed or closed, and the visit and patient stay while reserved
     OR OLD.state IN ('redeemed','closed') AND NEW.beneficiary_patient_id IS DISTINCT FROM OLD.beneficiary_patient_id
     OR OLD.state = 'reserved' AND NEW.state IN ('reserved','redeemed')
        AND (NEW.reserved_visit_id, NEW.beneficiary_patient_id) IS DISTINCT FROM (OLD.reserved_visit_id, OLD.beneficiary_patient_id)
     OR NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'a session moves available ⇄ reserved → redeemed, or closes with its package' USING ERRCODE = '42501';
  END IF;
  IF NEW.state = 'reserved' AND OLD.state <> 'reserved' AND (pk.state <> 'active' OR NOT EXISTS (
       SELECT 1 FROM public.visits v WHERE v.tenant_id = NEW.tenant_id AND v.id = NEW.reserved_visit_id AND v.closed_at IS NULL
          AND NEW.beneficiary_patient_id = public.patient_canonical(v.tenant_id, v.patient_id) -- T-082: the treated patient
          AND public.package_patient_may_use(pk.tenant_id, pk.id, v.patient_id))) THEN
    RAISE EXCEPTION 'a session is reserved on an open visit of its patient' USING ERRCODE = '42501';
  END IF;
  IF NEW.state = 'redeemed' AND OLD.state <> 'redeemed' AND NOT EXISTS (
       SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.reserved_execution_id AND e.state = 'finished' AND e.counted
          AND e.visit_id = NEW.reserved_visit_id) THEN -- T-082: on the reserved visit
    RAISE EXCEPTION 'a session is redeemed by its counted execution' USING ERRCODE = '42501';
  END IF;
  IF (NEW.service_item_id, NEW.allocated_value, NEW.tax_category, NEW.tax_basis) IS DISTINCT FROM (OLD.service_item_id, OLD.allocated_value, OLD.tax_category, OLD.tax_basis)
     AND NOT EXISTS (SELECT 1 FROM public.package_substitutions u WHERE u.tenant_id = NEW.tenant_id AND u.session_id = NEW.id AND u.state = 'approved'
                       AND u.new_service_item_id = NEW.service_item_id AND u.old_service_item_id = OLD.service_item_id)
     -- q-market-2: promo_take_off shares the full price over the unused sessions of its own package; nothing else of a session changes
     AND NOT (coalesce(public.app_promo_take_off() = pk.invoice_line_id::text, false) AND OLD.state = 'available'
              AND to_jsonb(NEW) - ARRAY['allocated_value','vat_base','vat_amount','version'] = to_jsonb(OLD) - ARRAY['allocated_value','vat_base','vat_amount','version']) THEN
    RAISE EXCEPTION 'a session changes service only by an approved substitution' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.packages_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'packages are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'active' OR NEW.moved_to_balance <> 0 OR NEW.vat_reversed_amount <> 0 THEN
      RAISE EXCEPTION 'a package opens active' USING ERRCODE = '42501';
    END IF;
    IF NEW.is_opening THEN
      IF NEW.opening_batch_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.import_batches b
         WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.opening_batch_id AND b.state = 'applying'
      ) THEN
        RAISE EXCEPTION 'an opening package requires an applying import batch' USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    END IF;
    -- a restore: the same patient and package item at the same branch, never worth more than what the expiry moved to the balance
    IF NEW.restored_from_id IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM public.packages o WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.restored_from_id AND o.state = 'expired' AND o.restored_from_id IS NULL
                        AND o.sold_branch_id = NEW.sold_branch_id AND o.item_id = NEW.item_id AND o.catalog_version_id = NEW.catalog_version_id AND NEW.price <= o.paid_unused_moved
                        AND public.patient_canonical(o.tenant_id, o.patient_id) = public.patient_canonical(NEW.tenant_id, NEW.patient_id)) THEN
        RAISE EXCEPTION 'a restored package comes from its expired one' USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                    WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.invoice_line_id AND i.id = NEW.invoice_id AND i.state = 'issued'
                      AND i.visit_id IS NULL AND NOT i.counter AND NEW.patient_id IN (i.patient_id, public.patient_canonical(i.tenant_id, i.patient_id)) AND i.branch_id = NEW.sold_branch_id
                      AND l.item_id = NEW.item_id AND l.catalog_version_id = NEW.catalog_version_id AND l.line_total = NEW.price AND l.quantity = 1) THEN
      RAISE EXCEPTION 'a package opens active from its invoice line' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- P19: a merge undo gives it back to the second person, exactly as patient_merge_moves says
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id AND public.patient_merge_moved('package', to_jsonb(OLD), to_jsonb(NEW)) THEN
    RETURN NEW;
  END IF;
  -- q-market-2: promo_take_off sells it at the full price of its line, before any payment and any session
  IF NEW.price > OLD.price AND public.app_promo_take_off() = OLD.invoice_line_id::text THEN
    IF OLD.state <> 'active' OR to_jsonb(NEW) - ARRAY['price','min_dp'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['price','min_dp']
       OR NEW.price IS DISTINCT FROM (SELECT l.line_total FROM public.invoice_lines l WHERE l.tenant_id = OLD.tenant_id AND l.id = OLD.invoice_line_id)
       OR public.kasir_line_paid(OLD.tenant_id, OLD.invoice_line_id) <> 0
       OR EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = OLD.tenant_id AND s.package_id = OLD.id AND s.state <> 'available') THEN
      RAISE EXCEPTION 'a package keeps its sale; it closes once' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.sold_branch_id, NEW.patient_id, NEW.invoice_id, NEW.invoice_line_id, NEW.item_id, NEW.catalog_version_id, NEW.price,
      NEW.min_dp, NEW.restored_from_id, NEW.created_by, NEW.created_as, NEW.created_at, NEW.sharing_allowed, NEW.is_opening, NEW.opening_batch_id, NEW.opening_historical_used_count)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.sold_branch_id, OLD.patient_id, OLD.invoice_id, OLD.invoice_line_id, OLD.item_id, OLD.catalog_version_id, OLD.price,
      OLD.min_dp, OLD.restored_from_id, OLD.created_by, OLD.created_as, OLD.created_at, OLD.sharing_allowed, OLD.is_opening, OLD.opening_batch_id, OLD.opening_historical_used_count)
     -- the last day moves only as an extension says
     OR NEW.validity_end IS DISTINCT FROM OLD.validity_end AND (OLD.state <> 'active' OR NEW.state <> 'active' OR NOT EXISTS (
          SELECT 1 FROM public.package_extensions x WHERE x.tenant_id = OLD.tenant_id AND x.package_id = OLD.id AND x.kind <> 'restore'
             AND x.old_end = OLD.validity_end AND x.new_end = NEW.validity_end))
     OR NEW.moved_to_balance < OLD.moved_to_balance OR NEW.vat_reversed_amount < OLD.vat_reversed_amount
     OR OLD.state <> 'active' AND (NEW.state, NEW.closed_at, NEW.closed_by, NEW.closed_as, NEW.close_reason, NEW.paid_unused_moved, NEW.remainder_cancelled, NEW.moved_to_balance)
        IS DISTINCT FROM (OLD.state, OLD.closed_at, OLD.closed_by, OLD.closed_as, OLD.close_reason, OLD.paid_unused_moved, OLD.remainder_cancelled, OLD.moved_to_balance) THEN
    RAISE EXCEPTION 'a package keeps its sale; it closes once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

CREATE FUNCTION public.promo_take_off(p_line uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  l public.invoice_lines;
  i public.invoices;
  pk public.packages;
  v_split record;
  v_total bigint;
  v_alloc bigint[];
  v_vat bigint[];
  v_min bigint;
BEGIN
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.id = p_line;
  IF l.id IS NULL OR a.branch_id IS NOT NULL AND l.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice line not found' USING ERRCODE = 'P0002';
  END IF;
  -- the Kasir lock order: the visit, the invoice, the line, then the code (promo_release)
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = l.tenant_id AND x.id = l.invoice_id;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = l.tenant_id AND x.id = l.invoice_id FOR UPDATE;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = l.tenant_id AND x.id = l.id FOR UPDATE;
  IF i.state <> 'issued' OR l.discount_kind IS DISTINCT FROM 'promo'
     OR EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = i.tenant_id AND ap.type = 'invoice_void' AND ap.subject_id = i.id AND ap.state = 'pending') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_not_on_line' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = i.tenant_id AND y.invoice_id = i.id)
     OR EXISTS (SELECT 1 FROM public.payment_charges ch WHERE ch.tenant_id = i.tenant_id AND ch.invoice_id = i.id AND ch.state = 'pending')
     OR l.cancelled_amount <> 0 OR l.moved_to_balance <> 0 OR l.receivable_amount <> 0 OR l.tax_document_ref IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_paid' USING ERRCODE = '55000';
  END IF;
  PERFORM public.promo_release(l.tenant_id, l.id, 'reserved', 'removed');
  v_total := l.unit_price * l.quantity;
  SELECT * INTO v_split FROM public.tax_vat_split(v_total, l.tax_category, i.is_pkp_at_issue);
  PERFORM pg_catalog.set_config('app.promo_take_off', l.id::text, true);
  UPDATE public.invoice_lines SET discount = 0, discount_kind = NULL, line_total = v_total, vat_base = v_split.base, vat_amount = v_split.vat WHERE tenant_id = l.tenant_id AND id = l.id;
  -- a package shares its new price over its sessions, by the shares they had
  SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = l.tenant_id AND x.invoice_line_id = l.id FOR UPDATE;
  IF pk.id IS NOT NULL THEN
    PERFORM 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id ORDER BY s.id FOR UPDATE;
    v_alloc := public.package_allocate(v_total, (SELECT array_agg(greatest(s.allocated_value, 1) ORDER BY s.seq) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id));
    v_vat := CASE WHEN v_split.vat = 0 THEN array_fill(0::bigint, ARRAY[cardinality(v_alloc)])
                  ELSE public.package_allocate(v_split.vat, (SELECT array_agg(greatest(x, 1) ORDER BY o) FROM unnest(v_alloc) WITH ORDINALITY t(x, o))) END;
    -- the first payment keeps its share of the price; a package sold without instalments is paid at once
    v_min := least(v_total, greatest(v_alloc[1], CASE WHEN pk.min_dp >= pk.price THEN v_total ELSE (pk.min_dp::numeric * v_total / pk.price)::bigint END));
    UPDATE public.packages SET price = v_total, min_dp = v_min WHERE tenant_id = pk.tenant_id AND id = pk.id;
    UPDATE public.package_sessions s SET allocated_value = n.value, vat_amount = least(n.vat, n.value), vat_base = n.value - least(n.vat, n.value), version = s.version + 1
      FROM (SELECT x.id, v_alloc[row_number() OVER (ORDER BY x.seq)] AS value, v_vat[row_number() OVER (ORDER BY x.seq)] AS vat
              FROM public.package_sessions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id) n
     WHERE s.tenant_id = pk.tenant_id AND s.id = n.id;
  END IF;
  PERFORM pg_catalog.set_config('app.promo_take_off', '', true);
  -- what was already delivered owes the VAT of the full price too (as discount_sync)
  PERFORM public.vat_line_deliver(dl.tenant_id, dl.id, dt.qty, dl.quantity, dx.finished_at, dx.id)
     FROM public.invoice_lines dl JOIN public.plan_items dt ON dt.tenant_id = dl.tenant_id AND dt.id = dl.plan_item_id
     CROSS JOIN LATERAL (SELECT e2.id, e2.finished_at FROM public.treatment_executions e2
                          WHERE e2.tenant_id = dl.tenant_id AND e2.visit_id = i.visit_id AND e2.plan_item_id = dl.plan_item_id AND e2.state = 'finished'
                            AND e2.counted AND NOT public.package_execution_covered(e2.tenant_id, e2.id)
                          ORDER BY e2.finished_at, e2.id LIMIT 1) dx
    WHERE dl.tenant_id = l.tenant_id AND dl.id = l.id;
  PERFORM public.vat_line_deliver(dl.tenant_id, dl.id, ceil(dd.quantity)::bigint, dl.quantity, dd.handed_at, dd.id)
     FROM public.invoice_lines dl JOIN public.dispensings dd ON dd.tenant_id = dl.tenant_id AND dd.state = 'handed'
      AND (dd.id = dl.dispensing_id OR dd.selection_item_id = dl.selection_item_id AND dd.quantity = trunc(dd.quantity))
    WHERE dl.tenant_id = l.tenant_id AND dl.id = l.id;
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
  PERFORM public.audit_append('money_correction', 'invoice_line', l.id, 'success', 'promo_taken_off');
  RETURN jsonb_build_object('invoice_id', i.id, 'outstanding', public.kasir_outstanding(i.tenant_id, i.id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_take_off(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.promo_take_off(uuid) TO clinic_app;--> statement-breakpoint
-- Which codes of an open bill still ask for a payment of their own (the bill's page).
CREATE FUNCTION public.promo_bill_terms(p_invoice uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.id = p_invoice AND (a.branch_id IS NULL OR i.branch_id = a.branch_id)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('line_id', d.line_id, 'code', d.code, 'pay_method', d.pay_method, 'pay_bank', d.pay_bank, 'amount', d.amount) ORDER BY d.code)
                     FROM public.promo_payment_due(a.tenant_id, p_invoice) d), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_bill_terms(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.promo_bill_terms(uuid) TO clinic_app;--> statement-breakpoint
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
                    OR coalesce(t ->> 'method', '') NOT IN ('cash','edc','transfer','qris','qris_manual','va','payment_link','balance')
                    OR jsonb_typeof(t -> 'amount') IS DISTINCT FROM 'number' OR (t ->> 'amount') !~ '^[1-9]\d{0,12}$'
                    OR (t ->> 'method' = 'cash') <> (t ? 'cash_tendered')
                    OR t ? 'cash_tendered' AND (jsonb_typeof(t -> 'cash_tendered') IS DISTINCT FROM 'number' OR (t ->> 'cash_tendered') !~ '^[1-9]\d{0,12}$'
                                                 OR (t ->> 'cash_tendered')::bigint < (t ->> 'amount')::bigint)
                    OR t ? 'details' AND (t ->> 'method' NOT IN ('edc','transfer','qris_manual') OR jsonb_typeof(t -> 'details') IS DISTINCT FROM 'object'
                                          OR (t -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' <> '{}'::jsonb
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
    END IF;
    RAISE;
  END;
  PERFORM public.audit_append('money_correction', 'receipt', (v_r ->> 'receipt_id')::uuid, 'success', 'payment_received');
  RETURN jsonb_build_object('receipt_id', v_r -> 'receipt_id', 'number', v_r -> 'number', 'paid', v_r -> 'paid', 'change', v_r -> 'change',
    'outstanding', public.kasir_outstanding(i.tenant_id, i.id));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payment_charge_create(p_key text, p_invoice uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  i public.invoices;
  c public.payment_port_configs;
  ch public.payment_charges;
  v_out bigint;
  v_amount bigint;
  v_ids uuid[];
  v_room bigint[];
  v_alloc record;
  v_hours integer;
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice FOR UPDATE;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'channel' - 'amount' <> '{}'::jsonb OR coalesce(p ->> 'channel', '') NOT IN ('qris','va','payment_link')
     OR p ? 'amount' AND (jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,12}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: charge' USING ERRCODE = '22023';
  END IF;
  c := public.payment_port_of(i.tenant_id);
  IF NOT public.payment_port_usable(c) OR NOT (p ->> 'channel') = ANY (c.channels) OR p ->> 'channel' = 'qris' AND NOT public.kasir_method_enabled('qris', clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: payment_port' USING ERRCODE = '55000';
  END IF;
  -- A replay of the same key, or a pending charge of the invoice: return it (no second charge).
  SELECT * INTO ch FROM public.payment_charges x WHERE x.tenant_id = i.tenant_id AND (x.command_key = p_key OR x.invoice_id = i.id AND x.state = 'pending')
   ORDER BY (x.command_key = p_key) DESC LIMIT 1;
  IF ch.id IS NOT NULL THEN
    IF ch.invoice_id <> i.id THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a charge with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('charge_id', ch.id, 'order_ref', ch.order_ref, 'external_id', ch.external_id, 'amount', ch.amount, 'expires_at', ch.expires_at,
      'channel', ch.channel, 'is_simulated', ch.is_simulated, 'state', ch.state, 'reused', true);
  END IF;
  IF i.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice %', i.state USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = i.tenant_id AND ap.type = 'invoice_void' AND ap.subject_id = i.id AND ap.state = 'pending') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: void_pending' USING ERRCODE = '55000';
  END IF;
  PERFORM 1 FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id ORDER BY l.id FOR UPDATE;
  v_out := public.kasir_payable(i.tenant_id, i.id); -- T-080: a pending discount line is not payable yet
  IF v_out = 0 AND public.kasir_outstanding(i.tenant_id, i.id) > 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: discount_pending' USING ERRCODE = '55000';
  END IF;
  v_amount := coalesce((p ->> 'amount')::bigint, v_out);
  IF v_amount < 1 OR v_amount > v_out THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: overpayment' USING ERRCODE = '22023';
  END IF;
  PERFORM public.promo_payment_check(i.tenant_id, i.id, jsonb_build_array(jsonb_build_object('method', p ->> 'channel', 'amount', v_amount))); -- q-market-2
  IF EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = i.tenant_id AND pk.invoice_id = i.id AND public.kasir_line_paid(pk.tenant_id, pk.invoice_line_id) = 0
               AND v_amount < pk.min_dp) THEN
    RAISE EXCEPTION 'ERR_MIN_DP_NOT_MET: min_dp' USING ERRCODE = 'P0422';
  END IF;
  v_hours := coalesce((public.setting_value_at('SET-14', NULL, clock_timestamp()) ->> 'link_jam')::integer, 24);
  INSERT INTO public.payment_charges (tenant_id, branch_id, invoice_id, config_id, provider, provider_account, environment, channel, amount, description,
                                      order_ref, external_id, expires_at, is_simulated, command_key, created_by, created_as)
  VALUES (i.tenant_id, i.branch_id, i.id, c.id, c.provider, c.provider_account, c.environment, p ->> 'channel', v_amount,
          public.payment_description(i.tenant_id, i.id), c.order_prefix || '-' || replace(public.uuid_generate_v7()::text, '-', ''),
          'mock_' || replace(public.uuid_generate_v7()::text, '-', ''), clock_timestamp() + make_interval(hours => v_hours), c.provider = 'mock',
          p_key, a.staff_id, a.role)
  RETURNING * INTO ch;
  SELECT array_agg(l.id ORDER BY l.id), array_agg(l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id) ORDER BY l.id)
    INTO v_ids, v_room FROM public.invoice_lines l
   WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id) > 0 AND NOT public.discount_pending(l.tenant_id, l.id);
  FOR v_alloc IN SELECT * FROM public.kasir_allocate(v_amount, v_ids, v_room) LOOP
    INSERT INTO public.payment_charge_lines (tenant_id, branch_id, charge_id, invoice_line_id, amount) VALUES (i.tenant_id, i.branch_id, ch.id, v_alloc.line_id, v_alloc.amount);
  END LOOP;
  IF ch.is_simulated THEN
    INSERT INTO public.payment_mock_states (tenant_id, branch_id, charge_id, amount) VALUES (ch.tenant_id, ch.branch_id, ch.id, ch.amount);
  END IF;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (i.tenant_id, i.branch_id, 'PaymentChargeCreated', 'payment_charge', ch.id, a.staff_id, a.role, jsonb_build_object('charge_id', ch.id, 'invoice_id', i.id));
  PERFORM public.audit_append('money_correction', 'payment_charge', ch.id, 'success', 'payment_charge_created');
  RETURN jsonb_build_object('charge_id', ch.id, 'order_ref', ch.order_ref, 'external_id', ch.external_id, 'amount', ch.amount, 'expires_at', ch.expires_at,
    'channel', ch.channel, 'is_simulated', ch.is_simulated, 'state', ch.state, 'reused', false);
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
                                    'payments', (SELECT jsonb_agg(jsonb_build_object('seq', y.seq, 'method', y.method, 'amount', y.amount, 'change', y.change_given) ORDER BY y.seq)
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
            CASE WHEN NOT public.kasir_method_enabled('balance', v_at) THEN 'method_disabled' WHEN i.patient_id IS NULL OR v_bal = 0 THEN 'balance' END)) m(o, k, ok, why)
      WHERE NOT (v_prod_mock AND m.k IN ('qris','va','payment_link')) AND NOT (m.k = 'va' AND NOT (v_port AND 'va' = ANY (coalesce(c.channels, '{}'))))),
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

-- What a code may name: the treatments, products and packages on sale, without medicines (the form of Kode Promo).
CREATE FUNCTION public.promo_items() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('owner','admin_pusat','marketing') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not manage promo codes' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', ci.id, 'name', cv.name, 'kind', ci.kind) ORDER BY cv.name, ci.id)
                     FROM public.catalog_items ci JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
                    WHERE ci.tenant_id = a.tenant_id AND ci.kind IN ('service','product','package') AND NOT public.item_is_medicine(ci.tenant_id, ci.id)), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_items() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.promo_items() TO clinic_app;--> statement-breakpoint

-- ── 5. The codes that run at a branch today, with their terms: for the desk, Central CS and BC (Promo Berlaku) and, with the patient, for the lines
-- at Kasir. No price is worked out here; the bill decides. ──
CREATE FUNCTION public.promo_offers(p_branch uuid, p_patient uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_patient uuid;
  v_at timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('owner','admin_pusat','marketing','manager','finance','fo_cashier','central_cs','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read promo codes' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_patient IS NOT NULL THEN
    IF NOT a.role IN ('owner','manager','finance','fo_cashier') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the cashier' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
    END IF;
    v_patient := public.patient_canonical(a.tenant_id, p_patient);
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('code', c.code, 'left', c.quota - c.used, 'valid_to', v.valid_to, 'discount_kind', v.discount_kind, 'discount_value', v.discount_value,
      'max_discount', v.max_discount, 'per_patient_limit', v.per_patient_limit, 'min_spend', v.min_spend, 'pay_method', v.pay_method, 'pay_bank', v.pay_bank, 'birthday_month', v.birthday_month,
      'item_ids', v.item_ids,
      'items', (SELECT jsonb_agg(cv.name ORDER BY cv.name) FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.item_id = ANY (v.item_ids) AND cv.state = 'active'),
      'refusal', CASE WHEN v_patient IS NULL THEN NULL
                      WHEN v.per_patient_limit IS NOT NULL AND (SELECT count(*) FROM public.promo_usages u WHERE u.tenant_id = c.tenant_id AND u.promo_id = c.id AND u.state IN ('reserved','consumed')
                             AND public.patient_canonical(u.tenant_id, u.patient_id) = v_patient) >= v.per_patient_limit THEN 'promo_patient_limit'
                      WHEN v.birthday_month THEN public.promo_birthday_refusal(a.tenant_id, v_patient, p_branch, v_at) END) ORDER BY v.valid_to, c.code)
    FROM public.promo_codes c
    CROSS JOIN LATERAL (SELECT x.* FROM public.promo_code_versions x WHERE x.tenant_id = c.tenant_id AND x.promo_id = c.id ORDER BY x.version DESC LIMIT 1) v
   WHERE c.tenant_id = a.tenant_id AND c.active AND c.used < c.quota AND public.promo_branch_date(a.tenant_id, p_branch, v_at) BETWEEN v.valid_from AND v.valid_to
     AND (cardinality(v.branch_ids) = 0 OR p_branch = ANY (v.branch_ids))), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_offers(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.promo_offers(uuid, uuid) TO clinic_app;
