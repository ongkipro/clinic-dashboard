-- 0501_promo_forms: wmoney
-- MF-2, R3 money, REVIEW_REQUIRED. Expand-only. Five more optional terms of a promo version: days and hours (branch time), the first time for this treatment, only with
-- another item, at least n treatments, and a fixed promo price. A version without them behaves as before. One promo per line stays.
-- The terms about the rest of the bill hold until it is paid: when another line was taken off for the patient, payment waits until the code comes off too; what the
-- clinic or the doctor took off still counts, so the patient does not lose the price for it.
-- Also: the discount reason "Kerja sama konten" with the promo code of that person, and the patient source "Influencer".
ALTER TABLE public.promo_code_versions ADD COLUMN on_days smallint[] NOT NULL DEFAULT '{}', ADD COLUMN from_time time, ADD COLUMN to_time time,
  ADD COLUMN first_time boolean NOT NULL DEFAULT false, ADD COLUMN with_item_ids uuid[] NOT NULL DEFAULT '{}', ADD COLUMN min_items smallint;--> statement-breakpoint
ALTER TABLE public.promo_code_versions ADD CONSTRAINT promo_code_versions_forms_check CHECK (on_days <@ ARRAY[1,2,3,4,5,6,7]::smallint[] AND cardinality(on_days) <= 6
  AND (from_time IS NULL) = (to_time IS NULL) AND (from_time IS NULL OR from_time < to_time) AND cardinality(with_item_ids) <= 200 AND (min_items IS NULL OR min_items BETWEEN 2 AND 50));--> statement-breakpoint
ALTER TABLE public.promo_code_versions DROP CONSTRAINT promo_code_versions_check;--> statement-breakpoint
ALTER TABLE public.promo_code_versions ADD CONSTRAINT promo_code_versions_check CHECK (version BETWEEN 1 AND 1000 AND valid_from <= valid_to AND discount_kind IN ('percent','rupiah','price')
  AND (discount_kind = 'percent' AND discount_value BETWEEN 1 AND 100 OR discount_kind IN ('rupiah','price') AND discount_value BETWEEN 1 AND 1000000000000)
  AND (discount_kind <> 'price' OR max_discount IS NULL)
  AND (max_discount IS NULL OR max_discount BETWEEN 1 AND 1000000000000) AND cardinality(item_ids) <= 200 AND cardinality(branch_ids) <= 50
  AND (per_patient_limit IS NULL OR per_patient_limit BETWEEN 1 AND 1000) AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$'
  AND (cap_pct IS NULL OR cap_pct BETWEEN 1 AND 100)
  AND (cardinality(item_ids) >= 1 AND created_as IN ('owner','admin_pusat','marketing') OR cardinality(item_ids) = 0 AND discount_kind = 'rupiah' AND version = 1 AND created_as IN ('owner','manager')));--> statement-breakpoint
ALTER TABLE public.line_discount_reasons ADD COLUMN promo_id uuid;--> statement-breakpoint
ALTER TABLE public.line_discount_reasons ADD CONSTRAINT line_discount_reasons_promo_fk FOREIGN KEY (tenant_id, promo_id) REFERENCES public.promo_codes(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX line_discount_reasons_promo_idx ON public.line_discount_reasons (tenant_id, promo_id) WHERE promo_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE public.line_discount_reasons DROP CONSTRAINT line_discount_reasons_check;--> statement-breakpoint
ALTER TABLE public.line_discount_reasons ADD CONSTRAINT line_discount_reasons_check CHECK (reason in ('touch_up','hadiah','staf','layanan','setia','janji_harga','lain','konten')
      and (reason = 'touch_up') = (original_line_id is not null) and original_line_id is distinct from invoice_line_id
      and (note is null or length(btrim(note)) between 3 and 200) and (reason <> 'lain' or note is not null)
      and (not waives_fee or reason in ('hadiah','staf','konten')) and (promo_id is null or reason = 'konten') and created_as in ('owner','manager','fo_cashier','finance'));--> statement-breakpoint
ALTER TABLE public.patient_sources DROP CONSTRAINT patient_sources_check;--> statement-breakpoint
ALTER TABLE public.patient_sources ADD CONSTRAINT patient_sources_check CHECK ("command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "source" in ('whatsapp','walk_in','phone','instagram','tiktok','google','website','referral','ads','influencer','other')
      and "recorded_as" in ('fo_cashier','central_cs')
      and "state" in ('active','superseded') and (("state" = 'superseded') = ("superseded_at" is not null)));--> statement-breakpoint
-- Runs this version now? Days and hours are those of the branch; the closing hour itself is outside.
CREATE FUNCTION public.promo_runs_now(v public.promo_code_versions, p_branch uuid, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (cardinality(v.on_days) = 0 OR extract(isodow FROM t.at)::smallint = ANY (v.on_days)) AND (v.from_time IS NULL OR t.at::time >= v.from_time AND t.at::time < v.to_time)
    FROM (SELECT p_at AT TIME ZONE b.timezone AS at FROM public.branches b WHERE b.tenant_id = v.tenant_id AND b.id = p_branch) t
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_runs_now(public.promo_code_versions, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- Had this patient the item here before: a treatment of it that was finished, or a bill with it that still stands (the draft being issued is no bill yet).
CREATE FUNCTION public.promo_had_before(p_tenant uuid, p_patient uuid, p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH who AS (SELECT public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)) AS ids)
  SELECT EXISTS (SELECT 1 FROM who, public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
                  WHERE i.tenant_id = p_tenant AND i.patient_id = ANY (who.ids) AND i.state = 'issued' AND l.item_id = p_item AND l.substitution_id IS NULL AND NOT public.line_undone(l))
      OR EXISTS (SELECT 1 FROM who, public.visits v JOIN public.treatment_executions e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND e.counted
                  WHERE v.tenant_id = p_tenant AND v.patient_id = ANY (who.ids) AND public.package_plan_service(e.tenant_id, e.plan_item_id) = p_item)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_had_before(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- What the rest of the bill still lacks for the code on p_line; null: nothing. A line the clinic or the doctor took off counts as if it were still there.
CREATE FUNCTION public.promo_bill_lacks(p_tenant uuid, p_invoice uuid, p_line uuid, v public.promo_code_versions) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH u AS (
    SELECT l.id, l.item_id, ci.kind, l.quantity - coalesce((SELECT sum(t.quantity) FROM public.invoice_line_take_offs t WHERE t.tenant_id = l.tenant_id AND t.invoice_line_id = l.id AND t.cause = 'patient'), 0) AS units
      FROM public.invoice_lines l JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id
     WHERE l.tenant_id = p_tenant AND l.invoice_id = p_invoice AND l.substitution_id IS NULL
       AND (NOT public.line_undone(l) OR EXISTS (SELECT 1 FROM public.invoice_line_take_offs t WHERE t.tenant_id = l.tenant_id AND t.invoice_line_id = l.id AND t.cause <> 'patient')))
  SELECT CASE WHEN cardinality(v.with_item_ids) > 0 AND NOT EXISTS (SELECT 1 FROM u WHERE u.id <> p_line AND u.units > 0 AND u.item_id = ANY (v.with_item_ids)) THEN 'promo_with_item'
              WHEN v.min_items IS NOT NULL AND coalesce((SELECT sum(u.units) FROM u WHERE u.kind = 'service' AND u.units > 0), 0) < v.min_items THEN 'promo_min_items' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_bill_lacks(uuid, uuid, uuid, public.promo_code_versions) FROM PUBLIC;--> statement-breakpoint
-- The codes on a bill whose terms about the rest of the bill no longer hold.
CREATE FUNCTION public.promo_lost(p_tenant uuid, p_invoice uuid) RETURNS TABLE(line_id uuid, code text, why text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT * FROM (SELECT u.invoice_line_id, c.code, public.promo_bill_lacks(p_tenant, p_invoice, u.invoice_line_id, v) AS why
                   FROM public.promo_usages u JOIN public.promo_code_versions v ON v.tenant_id = u.tenant_id AND v.id = u.version_id JOIN public.promo_codes c ON c.tenant_id = u.tenant_id AND c.id = u.promo_id
                  WHERE u.tenant_id = p_tenant AND u.invoice_id = p_invoice AND u.state IN ('reserved','consumed') AND (cardinality(v.with_item_ids) > 0 OR v.min_items IS NOT NULL)) x
   WHERE x.why IS NOT NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_lost(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- What the code takes off a line: a promo price is a price per unit.
CREATE FUNCTION public.promo_line_discount(v public.promo_code_versions, p_gross bigint, p_quantity integer) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT CASE WHEN v.discount_kind = 'price' THEN p_gross - v.discount_value * p_quantity ELSE public.promo_discount(v, p_gross) END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_line_discount(public.promo_code_versions, bigint, integer) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_version_insert(p_tenant uuid, p_promo uuid, p_key text, p jsonb, p_staff uuid, p_role text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid;
  v_items uuid[];
  v_branches uuid[];
  v_with uuid[];
  v_days smallint[];
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'valid_from' - 'valid_to' - 'discount_kind' - 'discount_value' - 'max_discount' - 'item_ids' - 'branch_ids' - 'per_patient_limit' - 'min_spend' - 'pay_method' - 'pay_bank' - 'birthday_month' - 'on_days' - 'from_time' - 'to_time' - 'first_time' - 'with_item_ids' - 'min_items' <> '{}'::jsonb
     OR coalesce(p ->> 'valid_from', '') !~ '^\d{4}-\d{2}-\d{2}$' OR coalesce(p ->> 'valid_to', '') !~ '^\d{4}-\d{2}-\d{2}$'
     OR coalesce(p ->> 'discount_kind', '') NOT IN ('percent','rupiah','price')
     OR jsonb_typeof(p -> 'discount_value') IS DISTINCT FROM 'number' OR (p ->> 'discount_value') !~ '^\d{1,13}$'
     OR p ? 'max_discount' AND jsonb_typeof(p -> 'max_discount') <> 'null' AND (jsonb_typeof(p -> 'max_discount') <> 'number' OR (p ->> 'max_discount') !~ '^\d{1,13}$')
     OR p ? 'per_patient_limit' AND jsonb_typeof(p -> 'per_patient_limit') <> 'null' AND (jsonb_typeof(p -> 'per_patient_limit') <> 'number' OR (p ->> 'per_patient_limit') !~ '^\d{1,4}$')
     OR p ? 'min_spend' AND jsonb_typeof(p -> 'min_spend') <> 'null' AND (jsonb_typeof(p -> 'min_spend') <> 'number' OR (p ->> 'min_spend') !~ '^\d{1,13}$')
     OR p ? 'pay_method' AND jsonb_typeof(p -> 'pay_method') NOT IN ('null','string') OR p ? 'pay_bank' AND jsonb_typeof(p -> 'pay_bank') NOT IN ('null','string')
     OR p ? 'birthday_month' AND jsonb_typeof(p -> 'birthday_month') <> 'boolean'
     OR p ? 'on_days' AND (jsonb_typeof(p -> 'on_days') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'on_days') > 7 OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> 'on_days') x WHERE x !~ '^[1-7]$'))
     OR coalesce(p ->> 'from_time', '09:00') !~ '^([01]\d|2[0-3]):[0-5]\d$' OR coalesce(p ->> 'to_time', '09:00') !~ '^([01]\d|2[0-3]):[0-5]\d$'
     OR p ? 'first_time' AND jsonb_typeof(p -> 'first_time') <> 'boolean'
     OR p ? 'min_items' AND jsonb_typeof(p -> 'min_items') <> 'null' AND (jsonb_typeof(p -> 'min_items') <> 'number' OR (p ->> 'min_items') !~ '^\d{1,2}$')
     OR p ? 'with_item_ids' AND (jsonb_typeof(p -> 'with_item_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'with_item_ids') > 200
                              OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> 'with_item_ids') x WHERE x !~ '^[0-9a-fA-F-]{36}$'))
     OR jsonb_typeof(p -> 'item_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'item_ids') NOT BETWEEN 1 AND 200
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> 'item_ids') x WHERE x !~ '^[0-9a-fA-F-]{36}$')
     OR p ? 'branch_ids' AND (jsonb_typeof(p -> 'branch_ids') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'branch_ids') > 50
                              OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> 'branch_ids') x WHERE x !~ '^[0-9a-fA-F-]{36}$')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_terms' USING ERRCODE = '22023';
  END IF;
  v_items := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(p -> 'item_ids') x);
  v_branches := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(p -> 'branch_ids', '[]'::jsonb)) x);
  v_with := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(p -> 'with_item_ids', '[]'::jsonb)) x);
  v_days := ARRAY(SELECT DISTINCT x::smallint FROM jsonb_array_elements_text(coalesce(p -> 'on_days', '[]'::jsonb)) x ORDER BY 1);
  IF cardinality(v_days) = 7 THEN
    v_days := '{}'; -- every day is no condition
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_items || v_with) x WHERE NOT EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = p_tenant AND ci.id = x AND ci.kind <> 'material'))
     OR EXISTS (SELECT 1 FROM unnest(v_branches) x WHERE NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = x)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: promo item or branch' USING ERRCODE = 'P0002';
  END IF;
  -- a package is always its own bill, so a term about the rest of the bill could never be met
  IF (cardinality(v_with) > 0 OR p ->> 'min_items' IS NOT NULL) AND EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = p_tenant AND ci.id = ANY (v_items || v_with) AND ci.kind = 'package') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_package_alone' USING ERRCODE = '22023';
  END IF;
  -- Peraturan BPOM 7/2026 Pasal 35 to 37: no promotion of a medicine. Versions from before this rule keep their items.
  IF EXISTS (SELECT 1 FROM unnest(v_items || v_with) x WHERE public.item_is_medicine(p_tenant, x)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_medicine' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.promo_code_versions (tenant_id, promo_id, version, valid_from, valid_to, discount_kind, discount_value, max_discount, item_ids, branch_ids,
                                            per_patient_limit, min_spend, pay_method, pay_bank, birthday_month, on_days, from_time, to_time, first_time, with_item_ids, min_items, command_key, created_by, created_as)
    VALUES (p_tenant, p_promo, 1 + coalesce((SELECT max(x.version) FROM public.promo_code_versions x WHERE x.tenant_id = p_tenant AND x.promo_id = p_promo), 0),
            (p ->> 'valid_from')::date, (p ->> 'valid_to')::date, p ->> 'discount_kind', (p ->> 'discount_value')::bigint,
            NULLIF(p ->> 'max_discount', '')::bigint, v_items, v_branches, NULLIF(p ->> 'per_patient_limit', '')::smallint,
            (p ->> 'min_spend')::bigint, p ->> 'pay_method', btrim(p ->> 'pay_bank'), coalesce((p ->> 'birthday_month')::boolean, false),
            v_days, (p ->> 'from_time')::time, (p ->> 'to_time')::time, coalesce((p ->> 'first_time')::boolean, false), v_with, (p ->> 'min_items')::smallint, p_key, p_staff, p_role)
    RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation OR datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_terms' USING ERRCODE = '22023';
  END;
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_resolve(p_tenant uuid, p_code text, p_item uuid, p_branch uuid, p_patient uuid, p_at timestamptz) RETURNS public.promo_code_versions
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.promo_codes;
  v public.promo_code_versions;
  v_day date := public.promo_branch_date(p_tenant, p_branch, p_at);
BEGIN
  SELECT * INTO c FROM public.promo_codes x WHERE x.tenant_id = p_tenant AND x.code = upper(btrim(coalesce(p_code, '')));
  IF c.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: promo' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v FROM public.promo_code_versions x WHERE x.tenant_id = c.tenant_id AND x.promo_id = c.id ORDER BY x.version DESC LIMIT 1;
  IF NOT c.active THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_inactive' USING ERRCODE = '55000';
  END IF;
  IF v_day NOT BETWEEN v.valid_from AND v.valid_to THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_outside_period' USING ERRCODE = '55000';
  END IF;
  IF NOT public.promo_runs_now(v, p_branch, p_at) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_hours' USING ERRCODE = '55000';
  END IF;
  IF cardinality(v.branch_ids) > 0 AND NOT p_branch = ANY (v.branch_ids) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_branch' USING ERRCODE = '55000';
  END IF;
  IF c.patient_id IS NOT NULL THEN -- q-market-5
    IF p_patient IS NULL OR NOT public.voucher_for_patient(p_tenant, c.patient_id, p_patient) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: voucher_patient' USING ERRCODE = '55000';
    END IF;
    IF public.item_is_medicine(p_tenant, p_item) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: voucher_medicine' USING ERRCODE = '55000';
    END IF;
  ELSIF NOT p_item = ANY (v.item_ids) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_item' USING ERRCODE = '55000';
  END IF;
  IF v.per_patient_limit IS NOT NULL AND p_patient IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_patient_limit' USING ERRCODE = '55000';
  END IF;
  IF v.first_time AND p_patient IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_first_unknown' USING ERRCODE = '55000';
  ELSIF v.first_time AND public.promo_had_before(p_tenant, p_patient, p_item) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_first' USING ERRCODE = '55000';
  END IF;
  RETURN v;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_code_check(p_code text, p_item uuid, p_branch uuid, p_quantity integer DEFAULT 1, p_patient uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  v public.promo_code_versions;
  c public.promo_codes;
  v_price bigint;
  v_disc bigint;
  v_patient uuid;
BEGIN
  IF NOT public.tenant_capability('cashier') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the cashier is not available now' USING ERRCODE = '42501';
  END IF;
  IF a.branch_id IS NULL OR p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 10000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_check' USING ERRCODE = '22023';
  END IF;
  IF p_patient IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_patient := CASE WHEN p_patient IS NOT NULL THEN public.patient_canonical(a.tenant_id, p_patient) END;
  BEGIN
    v := public.promo_resolve(a.tenant_id, p_code, p_item, a.branch_id, v_patient, clock_timestamp());
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('ok', false, 'reason', regexp_replace(SQLERRM, '^ERR_[A-Z_]+: ', ''));
  END;
  SELECT * INTO c FROM public.promo_codes x WHERE x.tenant_id = v.tenant_id AND x.id = v.promo_id;
  IF c.used >= c.quota THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'promo_exhausted');
  END IF;
  IF v.per_patient_limit IS NOT NULL AND (SELECT count(*) FROM public.promo_usages u WHERE u.tenant_id = c.tenant_id AND u.promo_id = c.id
        AND u.state IN ('reserved','consumed') AND public.patient_canonical(u.tenant_id, u.patient_id) = v_patient) >= v.per_patient_limit THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'promo_patient_limit');
  END IF;
  v_price := public.catalog_branch_price(p_item, a.branch_id, clock_timestamp());
  v_disc := CASE WHEN v_price IS NULL THEN NULL ELSE public.promo_line_discount(v, v_price * p_quantity, p_quantity) END;
  -- the snapshot's rule (review r1 P2-1): at least 1, and below the gross on a package line
  IF v_disc IS NULL OR v_disc < 1 OR v_disc >= v_price * p_quantity
     AND EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = a.tenant_id AND ci.id = p_item AND ci.kind = 'package') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'discount');
  END IF;
  RETURN jsonb_build_object('ok', true, 'promo_id', c.id, 'version', v.version, 'gross', v_price * p_quantity, 'discount', v_disc);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.invoice_line_snapshot(p_invoice invoices, p_item uuid, p_quantity integer, p_discount bigint, p_at timestamp with time zone, p_plan_item uuid, p_substitution uuid, p_role text, p_promo promo_code_versions, p_why text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v public.catalog_versions;
  v_price bigint;
  v_total bigint;
  v_pkp boolean;
  v_split record;
  v_id uuid;
  u public.package_substitutions;
  v_kind text;
  v_approval uuid;
  v_disc bigint := p_discount;
BEGIN
  IF p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 10000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: quantity' USING ERRCODE = '22023';
  END IF;
  SELECT x.* INTO v FROM public.catalog_versions x JOIN public.catalog_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
   WHERE x.tenant_id = p_invoice.tenant_id AND x.item_id = p_item AND x.state = 'active' AND i.kind <> 'material';
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: item not found' USING ERRCODE = 'P0002';
  END IF;
  v_price := public.visit_item_price(p_invoice.tenant_id, p_invoice.visit_id, p_item, public.catalog_branch_price(p_item, p_invoice.branch_id, p_at)); -- P09
  -- T-076 (r2 F3): a substitution difference line is priced at the approved difference (never from the request).
  IF p_substitution IS NOT NULL THEN
    SELECT * INTO u FROM public.package_substitutions x WHERE x.tenant_id = p_invoice.tenant_id AND x.id = p_substitution;
    IF u.id IS NULL OR u.state <> 'approved' OR u.difference <= 0 OR u.new_service_item_id <> p_item OR p_quantity <> 1 OR p_discount <> 0 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: substitution_line' USING ERRCODE = '22023';
    END IF;
    v_price := u.difference;
  END IF;
  IF v_price IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: item not found' USING ERRCODE = 'P0002';
  END IF;
  IF public.app_listed_price() IS NOT NULL THEN -- 0284 (rulebook 45): the lower price of a list that still hangs in the clinic
    IF p_discount <> 0 OR p_promo.id IS NOT NULL OR p_substitution IS NOT NULL
       OR EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = p_invoice.tenant_id AND ci.id = p_item AND ci.kind = 'package') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: listed_price_alone' USING ERRCODE = '22023';
    END IF;
    IF public.app_listed_price() >= v_price
       OR NOT EXISTS (SELECT 1 FROM public.catalog_former_prices(p_invoice.tenant_id, p_item, p_invoice.branch_id, p_at) f WHERE f.price = public.app_listed_price()) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: listed_price' USING ERRCODE = '22023';
    END IF;
    v_price := public.app_listed_price();
  END IF;
  IF p_discount IS NULL OR p_discount < 0 OR p_discount > v_price * p_quantity THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: discount' USING ERRCODE = '22023';
  END IF;
  -- T-081 (PR-77, BILL-28): a promo line is pre-approved — its version's discount, kind 'promo', no manual limit, no approval.
  -- One discount per line (r1 P2-7): at least 1, and below the gross on a package line (packages_check price ≥ 1).
  IF p_promo.id IS NOT NULL THEN
    IF p_discount <> 0 OR p_substitution IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_and_discount' USING ERRCODE = '22023';
    END IF;
    v_disc := public.promo_line_discount(p_promo, v_price * p_quantity, p_quantity);
    IF p_promo.discount_kind = 'price' AND v_disc < 1 THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_price_higher' USING ERRCODE = '55000';
    END IF;
    IF v_disc IS NULL OR v_disc < 1 OR v_disc >= v_price * p_quantity
       AND EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = p_invoice.tenant_id AND ci.id = p_item AND ci.kind = 'package') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: discount' USING ERRCODE = '22023';
    END IF;
    v_kind := 'promo';
  END IF;
  -- T-080 (PR-72): within the role's SET-12 limit the discount applies now; over it, the line waits at full price for an
  -- approval of the requested amount (the approval's subject is the line id generated here).
  IF p_discount > 0 THEN
    IF p_discount = v_price * p_quantity AND EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = p_invoice.tenant_id AND ci.id = p_item AND ci.kind = 'package') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: discount' USING ERRCODE = '22023';
    END IF;
    v_kind := 'manual';
    v_id := public.uuid_generate_v7();
    -- P06: the whole price is never given within a limit; only the owner gives it at once
    IF p_role <> 'owner' AND p_discount = v_price * p_quantity OR NOT public.discount_within_limit(p_role, v_price * p_quantity, p_discount, p_at) THEN
      v_disc := 0;  -- the approval is requested after every check and the VAT gate lock (r1 P2-5b)
    END IF;
  END IF;
  v_total := v_price * p_quantity - v_disc;
  v_pkp := public.tax_pkp_at(p_invoice.tenant_id, p_at, p_invoice.branch_id);
  IF v_pkp AND v.tax_category IN ('taxable_service','taxable_goods') THEN
    PERFORM public.feature_gate_lock('vat_on_invoices');
    IF NOT public.feature_gate_open('vat_on_invoices') THEN
      RAISE EXCEPTION 'ERR_GATE_CLOSED: vat_on_invoices' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF v_kind = 'manual' AND v_disc = 0 THEN
    v_approval := public.approval_request('manual_discount', 'invoice_line', v_id, p_why, p_invoice.branch_id, p_discount);
  END IF;
  SELECT * INTO v_split FROM public.tax_vat_split(v_total, v.tax_category, v_pkp);
  PERFORM public.catalog_version_reference(v.id);
  INSERT INTO public.invoice_lines (id, tenant_id, branch_id, invoice_id, item_id, catalog_version_id, quantity, unit_price, discount, line_total,
                                    tax_category, tax_basis, vat_base, vat_amount, plan_item_id, substitution_id, discount_kind, discount_approval_id)
  VALUES (coalesce(v_id, public.uuid_generate_v7()), p_invoice.tenant_id, p_invoice.branch_id, p_invoice.id, p_item, v.id, p_quantity, v_price, v_disc, v_total,
          v.tax_category, v.tax_basis, v_split.base, v_split.vat, p_plan_item, p_substitution, v_kind, v_approval)
  RETURNING id INTO v_id;
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_usages_terms() RETURNS trigger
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
  IF v.first_time AND (SELECT sum(l.quantity) FROM public.invoice_lines l JOIN public.invoice_lines me ON me.tenant_id = l.tenant_id AND me.id = NEW.invoice_line_id AND me.item_id = l.item_id
                        WHERE l.tenant_id = NEW.tenant_id AND l.invoice_id = NEW.invoice_id) > 1 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_first_one' USING ERRCODE = '55000'; -- only one of them is the first
  END IF;
  v_why := public.promo_bill_lacks(NEW.tenant_id, NEW.invoice_id, NEW.invoice_line_id, v);
  IF v_why IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_why USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_payment_check(p_tenant uuid, p_invoice uuid, p_tenders jsonb) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.promo_lost(p_tenant, p_invoice)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_lost' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.promo_payment_due(p_tenant, p_invoice) d
              WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_tenders) t WHERE public.promo_pays_with(t ->> 'method', t -> 'details', d.pay_method, d.pay_bank)
                                   AND (t ->> 'amount')::bigint >= d.amount)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_payment' USING ERRCODE = '55000';
  END IF;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.invoice_lines_promo_receivable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.receivable_amount > OLD.receivable_amount AND NEW.discount_kind = 'promo'
     AND EXISTS (SELECT 1 FROM public.promo_usages u WHERE u.tenant_id = NEW.tenant_id AND u.invoice_line_id = NEW.id AND u.state = 'reserved')
     AND EXISTS (SELECT 1 FROM public.promo_payment_due(NEW.tenant_id, NEW.invoice_id)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_payment' USING ERRCODE = '55000';
  END IF;
  IF NEW.receivable_amount > OLD.receivable_amount AND EXISTS (SELECT 1 FROM public.promo_lost(NEW.tenant_id, NEW.invoice_id)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_lost' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_bill_terms(p_invoice uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.id = p_invoice AND (a.branch_id IS NULL OR i.branch_id = a.branch_id)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('line_id', d.line_id, 'code', d.code, 'pay_method', d.pay_method, 'pay_bank', d.pay_bank, 'amount', d.amount) ORDER BY d.code)
                     FROM public.promo_payment_due(a.tenant_id, p_invoice) d), '[]'::jsonb)
      || coalesce((SELECT jsonb_agg(jsonb_build_object('line_id', x.line_id, 'code', x.code, 'lost', x.why) ORDER BY x.code) FROM public.promo_lost(a.tenant_id, p_invoice) x), '[]'::jsonb);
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
  -- a price that hangs on this item was paid already, so its code can no longer come off: the patient keeps both or gives both back
  IF v_cause = 'patient' AND coalesce((SELECT sum(y.amount) FROM public.payments y WHERE y.tenant_id = i.tenant_id AND y.invoice_id = i.id), 0) > 0
     AND EXISTS (SELECT 1 FROM public.promo_lost(i.tenant_id, i.id)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_needs_line' USING ERRCODE = '55000';
  END IF;
  PERFORM public.audit_append('money_correction', 'invoice_line', l.id, 'success', 'invoice_line_taken_off');
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
  RETURN jsonb_build_object('take_off_id', v_id, 'cancelled', v_cancel, 'moved', v_excess, 'covered', v_cover, 'refund_id', CASE WHEN v_excess > 0 THEN r.id END, 'payout_id', v_payout ->> 'refund_id');
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_take_off(p_line uuid) RETURNS jsonb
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
  IF coalesce((SELECT sum(y.amount) FROM public.payments y WHERE y.tenant_id = i.tenant_id AND y.invoice_id = i.id), 0) > 0 -- a cancelled payment (0490) is no payment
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
CREATE OR REPLACE FUNCTION public.promo_offers(p_branch uuid, p_patient uuid DEFAULT NULL) RETURNS jsonb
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
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('voucher', c.patient_id IS NOT NULL, 'cap_pct', v.cap_pct, 'code', c.code, 'left', c.quota - c.used, 'valid_to', v.valid_to, 'discount_kind', v.discount_kind, 'discount_value', v.discount_value,
      'max_discount', v.max_discount, 'per_patient_limit', v.per_patient_limit, 'min_spend', v.min_spend, 'pay_method', v.pay_method, 'pay_bank', v.pay_bank, 'birthday_month', v.birthday_month,
      'on_days', v.on_days, 'from_time', to_char(v.from_time, 'HH24:MI'), 'to_time', to_char(v.to_time, 'HH24:MI'), 'runs_now', public.promo_runs_now(v, p_branch, v_at), 'first_time', v.first_time, 'min_items', v.min_items,
      'had', CASE WHEN v.first_time AND v_patient IS NOT NULL THEN (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM unnest(v.item_ids) x WHERE public.promo_had_before(a.tenant_id, v_patient, x)) END,
      'with_item_ids', v.with_item_ids, 'with_items', (SELECT jsonb_agg(cv.name ORDER BY cv.name) FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.item_id = ANY (v.with_item_ids) AND cv.state = 'active'),
      'item_ids', CASE WHEN c.patient_id IS NULL THEN to_jsonb(v.item_ids)
                       ELSE (SELECT coalesce(jsonb_agg(ci.id), '[]'::jsonb) FROM public.catalog_items ci WHERE ci.tenant_id = c.tenant_id AND ci.kind <> 'material' AND NOT public.item_is_medicine(ci.tenant_id, ci.id)) END,
      'items', (SELECT jsonb_agg(cv.name ORDER BY cv.name) FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.item_id = ANY (v.item_ids) AND cv.state = 'active'),
      'refusal', CASE WHEN v_patient IS NULL THEN NULL
                      WHEN v.per_patient_limit IS NOT NULL AND (SELECT count(*) FROM public.promo_usages u WHERE u.tenant_id = c.tenant_id AND u.promo_id = c.id AND u.state IN ('reserved','consumed')
                             AND public.patient_canonical(u.tenant_id, u.patient_id) = v_patient) >= v.per_patient_limit THEN 'promo_patient_limit'
                      WHEN v.birthday_month THEN public.promo_birthday_refusal(a.tenant_id, v_patient, p_branch, v_at) END) ORDER BY (c.patient_id IS NULL), v.valid_to, c.code)
    FROM public.promo_codes c
    CROSS JOIN LATERAL (SELECT x.* FROM public.promo_code_versions x WHERE x.tenant_id = c.tenant_id AND x.promo_id = c.id ORDER BY x.version DESC LIMIT 1) v
   WHERE c.tenant_id = a.tenant_id AND (c.patient_id IS NULL OR v_patient IS NOT NULL AND public.voucher_for_patient(c.tenant_id, c.patient_id, v_patient))
     AND c.active AND c.used < c.quota AND public.promo_branch_date(a.tenant_id, p_branch, v_at) BETWEEN v.valid_from AND v.valid_to
     AND (cardinality(v.branch_ids) = 0 OR p_branch = ANY (v.branch_ids))), '[]'::jsonb);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_codes_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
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
                          'on_days', v.on_days, 'from_time', to_char(v.from_time, 'HH24:MI'), 'to_time', to_char(v.to_time, 'HH24:MI'), 'first_time', v.first_time, 'min_items', v.min_items, 'with_item_ids', v.with_item_ids,
                          'with_items', (SELECT jsonb_agg(cv.name ORDER BY cv.name) FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.item_id = ANY (v.with_item_ids) AND cv.state = 'active'),
                          'reserved', (SELECT count(*) FROM public.promo_usages u WHERE u.tenant_id = v.tenant_id AND u.version_id = v.id AND u.state = 'reserved'),
                          'consumed', (SELECT count(*) FROM public.promo_usages u WHERE u.tenant_id = v.tenant_id AND u.version_id = v.id AND u.state = 'consumed'),
                          'released', (SELECT count(*) FROM public.promo_usages u WHERE u.tenant_id = v.tenant_id AND u.version_id = v.id AND u.state = 'released'),
                          'discount_given', (SELECT coalesce(sum(u.discount), 0) FROM public.promo_usages u WHERE u.tenant_id = v.tenant_id AND u.version_id = v.id AND u.state = 'consumed'))
                          ORDER BY v.version DESC)
                     FROM public.promo_code_versions v WHERE v.tenant_id = c.tenant_id AND v.promo_id = c.id))
      ORDER BY c.code) FROM public.promo_codes c WHERE c.tenant_id = a.tenant_id AND c.patient_id IS NULL), '[]'::jsonb);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.discount_reason_label(p_reason text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_reason WHEN 'touch_up' THEN 'Touch-up atau ulang' WHEN 'hadiah' THEN 'Hadiah' WHEN 'staf' THEN 'Staf atau keluarga' WHEN 'layanan' THEN 'Pelayanan kurang baik'
    WHEN 'setia' THEN 'Pasien langganan' WHEN 'janji_harga' THEN 'Harga yang sudah dijanjikan' WHEN 'konten' THEN 'Kerja sama konten' WHEN 'lain' THEN 'Alasan lain' END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.invoice_issue(p_key text, p_invoice uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_dp_moved bigint := 0;
  a record := public.kasir_actor();
  i public.invoices;
  v_at timestamptz := clock_timestamp();
  v_l jsonb;
  v_pkp boolean;
  v_number text;
  l record;
  v_stock uuid;
  v_addition boolean;
  t public.plan_items;
  v_package boolean;
  v_subst boolean;
  u public.package_substitutions;
  dep public.booking_deposits;
  pv public.promo_code_versions;
  v_line uuid;
  v_patient uuid;
  v_lid uuid;
  v_vid uuid;
  v_pid uuid;
  v_dsc bigint;
  v_pl uuid[] := '{}';
  v_pv uuid[] := '{}';
  v_pp uuid[] := '{}';
  -- T-105 G-Q4 S1 >>
  v_sel jsonb; -- each line's selection row id (NULL when none), in line order
  v_n integer := 0;
  v_dsp jsonb; -- P03: each line's dispensing id, as v_sel
  v_ord integer;
  v_later boolean := false;
  v_added uuid[] := '{}'; -- items on this bill that no waiting product of the visit has
  dq public.dispensings;
  x_item record;
  v_why jsonb; -- P06: each line's reason, note, original line and fee, in line order
  v_w jsonb;
  v_lst jsonb; -- 0284: each line's price of a printed list and its note, in line order
  -- T-105 G-Q4 S1 <<
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice FOR UPDATE;
  IF i.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice %', i.state USING ERRCODE = '55000';
  END IF;
  IF i.consultation THEN -- T-079: a consultation invoice is issued only by the consultation definers
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: consultation_invoice' USING ERRCODE = '55000';
  END IF;
  -- T-105 G-Q4 S1 >>
  -- a line may name its visit selection row (validated below); the old shape check then sees the line without it
  IF jsonb_typeof(p) = 'object' AND jsonb_typeof(p -> 'lines') = 'array' THEN
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) = 'object' AND x ? 'selection_item_id'
                 AND coalesce(x ->> 'selection_item_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END IF;
    v_sel := (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' THEN lower(x ->> 'selection_item_id') END ORDER BY o) FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o));
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) = 'object' AND x ? 'dispensing_id' AND (x ? 'selection_item_id'
                 OR coalesce(x ->> 'dispensing_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END IF;
    v_dsp := (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' THEN lower(x ->> 'dispensing_id') END ORDER BY o) FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o));
    -- P06 (rulebook 39): a manual discount says why; the reasons are a fixed list, a touch-up names the paid line it repeats
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) = 'object' AND (
                 x ? 'discount_reason' AND (jsonb_typeof(x -> 'discount_reason') <> 'string' OR public.discount_reason_label(x ->> 'discount_reason') IS NULL)
                 OR x ? 'discount_note' AND (jsonb_typeof(x -> 'discount_note') <> 'string' OR length(btrim(x ->> 'discount_note')) NOT BETWEEN 3 AND 200)
                 OR x ? 'waive_fee' AND (jsonb_typeof(x -> 'waive_fee') <> 'boolean' OR coalesce(x ->> 'discount_reason', '') NOT IN ('hadiah','staf','konten'))
                 OR x ? 'person_code' AND (jsonb_typeof(x -> 'person_code') <> 'string' OR upper(btrim(x ->> 'person_code')) !~ '^[A-Z0-9-]{3,32}$' OR coalesce(x ->> 'discount_reason', '') <> 'konten')
                 OR x ? 'original_line_id' AND (coalesce(x ->> 'discount_reason', '') <> 'touch_up'
                      OR coalesce(x ->> 'original_line_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')
                 OR (x ? 'discount_note' OR x ? 'waive_fee') AND NOT x ? 'discount_reason')) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END IF;
    v_why := (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' AND x ? 'discount_reason' THEN jsonb_build_object('reason', x ->> 'discount_reason', 'note', btrim(x ->> 'discount_note'),
                                 'original', x ->> 'original_line_id', 'fee', coalesce((x ->> 'waive_fee')::boolean, false), 'code', upper(btrim(x ->> 'person_code'))) END ORDER BY o)
                FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o));
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) = 'object' AND (x ? 'listed_price' OR x ? 'listed_note') AND (
                 jsonb_typeof(x -> 'listed_price') IS DISTINCT FROM 'number' OR (x ->> 'listed_price') !~ '^[1-9]\d{0,12}$'
                 OR jsonb_typeof(x -> 'listed_note') IS DISTINCT FROM 'string' OR length(btrim(x ->> 'listed_note')) NOT BETWEEN 3 AND 200)) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END IF;
    v_lst := (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' AND x ? 'listed_price' THEN jsonb_build_object('price', x -> 'listed_price', 'note', btrim(x ->> 'listed_note')) END ORDER BY o)
                FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o));
    p := jsonb_set(p, '{lines}', (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' THEN (x - 'listed_price' - 'listed_note' - 'selection_item_id' - 'dispensing_id' - 'discount_reason' - 'discount_note' - 'original_line_id' - 'waive_fee' - 'person_code')
                                      || coalesce((SELECT jsonb_object_agg(e.key, lower(e.value #>> '{}')) FROM jsonb_each(x) e WHERE e.key IN ('item_id','plan_item_id','substitution_id') AND jsonb_typeof(e.value) = 'string'), '{}'::jsonb) -- one spelling of an id
                                      ELSE x END ORDER BY o)
                                    FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o)));
  END IF;
  -- T-105 G-Q4 S1 <<
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'lines' <> '{}'::jsonb OR jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p -> 'lines') NOT BETWEEN 1 AND 100
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR x - 'item_id' - 'quantity' - 'discount' - 'plan_item_id' - 'substitution_id' - 'promo_code' <> '{}'::jsonb
                  OR x ? 'promo_code' AND (jsonb_typeof(x -> 'promo_code') IS DISTINCT FROM 'string' OR length(btrim(x ->> 'promo_code')) NOT BETWEEN 3 AND 32)
                  OR x ? 'substitution_id' AND coalesce(x ->> 'substitution_id', '') !~ '^[0-9a-fA-F-]{36}$'
                  OR x ? 'plan_item_id' AND coalesce(x ->> 'plan_item_id', '') !~ '^[0-9a-fA-F-]{36}$'
                  OR jsonb_typeof(x -> 'quantity') IS DISTINCT FROM 'number' OR (x ->> 'quantity') !~ '^\d{1,5}$'
                  OR x ? 'discount' AND (jsonb_typeof(x -> 'discount') IS DISTINCT FROM 'number' OR (x ->> 'discount') !~ '^\d{1,13}$')
                  OR coalesce(x ->> 'item_id', '') !~ '^[0-9a-fA-F-]{36}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
  END IF;
  -- T-074 (PR-15, P1-3): an addition invoice has only addition lines (each naming its plan item), on a visit invoice.
  v_addition := EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE x ? 'plan_item_id');
  IF v_addition AND EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE NOT x ? 'plan_item_id') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: mixed_addition_lines' USING ERRCODE = '22023';
  END IF;
  IF v_addition AND i.visit_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: addition_on_visit_only' USING ERRCODE = '22023';
  END IF;
  IF v_addition AND (SELECT count(DISTINCT x ->> 'plan_item_id') FROM jsonb_array_elements(p -> 'lines') x) <> jsonb_array_length(p -> 'lines') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: an addition is billed once' USING ERRCODE = '22023';
  END IF;
  -- T-076 (PR-20, r1 F6, r2 F3): a package invoice is one package line (quantity 1) for the patient with no visit and no
  -- counter; a substitution invoice is one difference line; neither mixes with other lines.
  v_package := EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x JOIN public.catalog_items ci ON ci.tenant_id = i.tenant_id AND ci.id::text = x ->> 'item_id'
                        WHERE ci.kind = 'package');
  v_subst := EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE x ? 'substitution_id');
  IF (v_package OR v_subst) AND (jsonb_array_length(p -> 'lines') <> 1 OR v_addition OR v_package AND v_subst)
     OR v_package AND (i.visit_id IS NOT NULL OR i.counter OR i.patient_id IS NULL OR (p -> 'lines' -> 0 ->> 'quantity')::integer <> 1)
     OR v_subst AND (i.counter OR i.patient_id IS NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: package_invoice' USING ERRCODE = '22023';
  END IF;
  IF v_subst THEN
    SELECT * INTO u FROM public.package_substitutions x WHERE x.tenant_id = i.tenant_id AND x.id = (p -> 'lines' -> 0 ->> 'substitution_id')::uuid FOR UPDATE;
    IF u.id IS NULL OR u.state <> 'approved' OR u.difference <= 0
       OR NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = u.tenant_id AND pk.id = u.package_id AND pk.state = 'active'
                        AND public.patient_canonical(pk.tenant_id, pk.patient_id) = public.patient_canonical(i.tenant_id, i.patient_id))
       OR EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices x ON x.tenant_id = il.tenant_id AND x.id = il.invoice_id
                   WHERE il.tenant_id = u.tenant_id AND il.substitution_id = u.id AND x.state = 'issued') THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: substitution not found' USING ERRCODE = 'P0002';
    END IF;
    IF (p -> 'lines' -> 0 ->> 'item_id')::uuid IS DISTINCT FROM u.new_service_item_id OR p -> 'lines' -> 0 ? 'discount' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: substitution_line' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF i.visit_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id AND v.closed_at IS NOT NULL) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
    END IF;
    -- P03 (rulebook 26): after the bill of the choice, one more bill holds products only, or a treatment whose money went back in full before it was given.
    v_later := NOT v_addition AND NOT v_subst AND public.visit_choice_billed(i.tenant_id, i.visit_id);
    IF v_later AND EXISTS (SELECT 1 FROM (SELECT (x ->> 'item_id')::uuid AS item, sum((x ->> 'quantity')::integer) AS n FROM jsonb_array_elements(p -> 'lines') x GROUP BY 1) y
                             JOIN public.catalog_items ci ON ci.tenant_id = i.tenant_id AND ci.id = y.item AND ci.kind <> 'product'
                            WHERE y.n > public.visit_rebill_units(i.tenant_id, i.visit_id, y.item)) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_already_invoiced' USING ERRCODE = '55000';
    END IF;
  END IF;
  -- Each addition line: an approved addition of this visit (not removed, not in the selection), the same catalog item
  -- and quantity as its plan item, not already on an issued invoice (under the visit lock).
  FOR v_l IN SELECT x FROM jsonb_array_elements(p -> 'lines') x WHERE v_addition LOOP
    SELECT * INTO t FROM public.plan_items x WHERE x.tenant_id = i.tenant_id AND x.id = (v_l ->> 'plan_item_id')::uuid;
    IF t.id IS NULL OR NOT public.addition_of_visit(i.tenant_id, i.visit_id, t.id) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: addition not found' USING ERRCODE = 'P0002';
    END IF;
    IF (v_l ->> 'item_id')::uuid IS DISTINCT FROM (SELECT cv.item_id FROM public.catalog_versions cv WHERE cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id)
       OR (v_l ->> 'quantity')::integer <> t.qty THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: addition_item_or_quantity' USING ERRCODE = '22023';
    END IF;
    IF (public.addition_line(i.tenant_id, i.visit_id, t.id)).id IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: addition_already_invoiced' USING ERRCODE = '55000';
    END IF;
  END LOOP;
  -- T-105 G-Q4 S1 >>
  -- A line may name the visit selection row (a product) it bills: only on an ordinary visit invoice (not counter, addition,
  -- substitution or package); the row is of this tenant, branch and visit, a product, of this catalog item, with exactly this
  -- quantity (a fractional row quantity never equals an integer line quantity: not linkable, no rounding), named once per invoice
  -- and not on another live (issued) line. Serialized by the visit lock taken above.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(v_sel, '[]'::jsonb)) z WHERE z IS NOT NULL) THEN
    IF i.visit_id IS NULL OR i.counter OR v_addition OR v_subst OR v_package THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: selection_link' USING ERRCODE = '22023';
    END IF;
    IF (SELECT count(z) <> count(DISTINCT z) FROM jsonb_array_elements_text(v_sel) z) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: selection_link_repeated' USING ERRCODE = '22023';
    END IF;
    FOR v_l, v_n IN SELECT x, o FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o) WHERE (v_sel ->> (o - 1)::integer) IS NOT NULL LOOP
      IF NOT EXISTS (SELECT 1 FROM public.selection_items si
                      WHERE si.tenant_id = i.tenant_id AND si.branch_id = i.branch_id AND si.visit_id = i.visit_id
                        AND si.id = (v_sel ->> (v_n - 1))::uuid AND si.kind = 'product') THEN
        RAISE EXCEPTION 'ERR_NOT_FOUND: selection item not found' USING ERRCODE = 'P0002';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
                      WHERE si.tenant_id = i.tenant_id AND si.id = (v_sel ->> (v_n - 1))::uuid
                        AND cv.item_id = (v_l ->> 'item_id')::uuid AND si.quantity = (v_l ->> 'quantity')::numeric) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: selection_item_or_quantity' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices x ON x.tenant_id = il.tenant_id AND x.id = il.invoice_id
                  WHERE il.tenant_id = i.tenant_id AND il.selection_item_id = (v_sel ->> (v_n - 1))::uuid AND x.state = 'issued') THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: selection_already_invoiced' USING ERRCODE = '55000';
      END IF;
      -- P03: the same answers as for a line that names the dispensing itself (a page opened before a mark, a cancel or another bill)
      SELECT * INTO dq FROM public.dispensings x WHERE x.tenant_id = i.tenant_id AND x.selection_item_id = (v_sel ->> (v_n - 1))::uuid AND x.queued_at >= public.product_gate_from();
      IF dq.state = 'cancelled' THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_cancelled' USING ERRCODE = '55000';
      ELSIF EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = dq.tenant_id AND n.dispensing_id = dq.id AND n.ended_at IS NULL) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_declined' USING ERRCODE = '55000';
      ELSIF dq.id IS NOT NULL AND public.product_units_open(dq) < ceil(dq.quantity) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_already_invoiced' USING ERRCODE = '55000';
      END IF;
    END LOOP;
  END IF;
  -- T-105 G-Q4 S1 <<
  -- P03: a line may name one waiting (or, after a safety release, handed) dispensing of the visit: its item, all of its whole units, still unbilled and not declined.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(v_dsp, '[]'::jsonb)) z WHERE z IS NOT NULL) THEN
    IF i.visit_id IS NULL OR i.counter OR v_addition OR v_subst OR v_package THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: selection_link' USING ERRCODE = '22023';
    END IF;
    IF (SELECT count(z) <> count(DISTINCT z) FROM jsonb_array_elements_text(v_dsp) z) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: selection_link_repeated' USING ERRCODE = '22023';
    END IF;
    FOR v_l, v_ord IN SELECT x, o FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o) WHERE (v_dsp ->> (o - 1)::integer) IS NOT NULL ORDER BY o LOOP
      SELECT * INTO dq FROM public.dispensings x WHERE x.tenant_id = i.tenant_id AND x.id = (v_dsp ->> (v_ord - 1))::uuid AND x.visit_id = i.visit_id;
      IF dq.id IS NULL OR dq.queued_at < public.product_gate_from() THEN
        RAISE EXCEPTION 'ERR_NOT_FOUND: product not found' USING ERRCODE = 'P0002';
      END IF;
      IF dq.state = 'cancelled' OR public.dispensing_covered(dq.tenant_id, dq.id) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_cancelled' USING ERRCODE = '55000';
      END IF;
      IF EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = dq.tenant_id AND n.dispensing_id = dq.id AND n.ended_at IS NULL) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_declined' USING ERRCODE = '55000';
      END IF;
      IF coalesce(v_sel, '[]'::jsonb) ? dq.selection_item_id::text THEN -- another line of this bill already bills it by its choice
        RAISE EXCEPTION 'ERR_INVALID_INPUT: selection_link_repeated' USING ERRCODE = '22023';
      END IF;
      IF public.product_units_open(dq) < ceil(dq.quantity) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_already_invoiced' USING ERRCODE = '55000';
      END IF;
      IF (v_l ->> 'quantity')::integer <> ceil(dq.quantity) OR NOT EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = dq.tenant_id AND si.id = dq.stock_item_id
                                                                             AND si.catalog_item_id = (v_l ->> 'item_id')::uuid) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: product_item_or_quantity' USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END IF;
  -- P03: a product line that names nothing pays at most what still waits of that item; an item nothing waits for is new, and opens its own dispensing below (on
  -- the first bill once the choice is confirmed). Only a first bill for products queued before the start keeps the old rule.
  IF i.visit_id IS NOT NULL AND NOT v_addition AND NOT v_subst THEN
    FOR x_item IN SELECT y.item, y.n, w.n AS waiting, w.gated
                    FROM (SELECT (x ->> 'item_id')::uuid AS item, sum((x ->> 'quantity')::integer) AS n
                            FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY z(x, o)
                           WHERE (v_sel ->> (o - 1)::integer) IS NULL AND (v_dsp ->> (o - 1)::integer) IS NULL GROUP BY 1) y
                    JOIN public.catalog_items ci ON ci.tenant_id = i.tenant_id AND ci.id = y.item AND ci.kind = 'product'
                    CROSS JOIN LATERAL (SELECT coalesce(sum(public.product_units_open(d)), 0) AS n, coalesce(bool_or(d.queued_at >= public.product_gate_from()), false) AS gated
                                          FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id AND si.catalog_item_id = y.item
                                         WHERE d.tenant_id = i.tenant_id AND d.visit_id = i.visit_id AND d.state <> 'cancelled'
                                           AND NOT EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = d.tenant_id AND n.dispensing_id = d.id AND n.ended_at IS NULL)
                                           AND NOT coalesce(v_dsp, '[]'::jsonb) ? d.id::text AND NOT coalesce(v_sel, '[]'::jsonb) ? coalesce(d.selection_item_id::text, '')) w LOOP
      IF x_item.waiting > 0 THEN
        IF (v_later OR x_item.gated) AND x_item.n > x_item.waiting THEN
          RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_waiting' USING ERRCODE = '55000';
        END IF;
      ELSIF v_later OR EXISTS (SELECT 1 FROM public.selections s WHERE s.tenant_id = i.tenant_id AND s.visit_id = i.visit_id) THEN
        IF public.pharmacy_special(i.tenant_id, x_item.item) THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
        ELSIF NOT EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = i.tenant_id AND si.catalog_item_id = x_item.item AND si.active) THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: product_without_stock_item' USING ERRCODE = '22023';
        END IF;
        v_added := v_added || x_item.item;
      ELSIF public.pharmacy_special(i.tenant_id, x_item.item) THEN -- before the choice too: nobody can hand it over
        RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END IF;
  -- 0215 (PR-20, B-15): what a reserved session of this visit pays is not billed. An addition by its plan item; an ordinary line by its service: never more units than
  -- the patient chose and no session covers. Without a confirmed choice, a service with a free reserved session is not billed at all: which item it pays is open.
  IF v_addition AND EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x JOIN public.visit_session_cover(i.tenant_id, i.visit_id) c ON c.plan_item_id = (x ->> 'plan_item_id')::uuid)
     OR i.visit_id IS NOT NULL AND NOT v_addition AND NOT v_subst AND NOT v_package AND EXISTS (
       SELECT 1 FROM (SELECT (x ->> 'item_id')::uuid AS item, sum((x ->> 'quantity')::integer) AS billed FROM jsonb_array_elements(p -> 'lines') x GROUP BY 1) y
         CROSS JOIN LATERAL (SELECT count(*) AS n FROM public.visit_session_cover(i.tenant_id, i.visit_id) c WHERE c.service_item_id = y.item AND c.selection_item_id IS NOT NULL) c
         CROSS JOIN LATERAL (SELECT coalesce(sum(ceil(si.quantity)), 0) AS n FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
                              WHERE si.tenant_id = i.tenant_id AND si.visit_id = i.visit_id AND si.kind = 'service' AND cv.item_id = y.item) q
        WHERE c.n > 0 AND y.billed > q.n - c.n
           OR NOT EXISTS (SELECT 1 FROM public.selections s WHERE s.tenant_id = i.tenant_id AND s.visit_id = i.visit_id)
              AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = i.tenant_id AND s.reserved_visit_id = i.visit_id AND s.service_item_id = y.item
                             AND s.state = 'reserved' AND s.reserved_execution_id IS NULL)) THEN
    -- P06: a treatment marked as linked care is not billed either; the session is named first
    IF EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = i.tenant_id AND f.visit_id = i.visit_id AND f.withdrawn_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = i.tenant_id AND s.reserved_visit_id = i.visit_id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: free_care' USING ERRCODE = '55000';
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: session_reserved' USING ERRCODE = '55000';
  END IF;
  -- T-079 (r1 P1-1): while the fee rule is active (SET-6 set) the consultation item has one path, the consultation definers.
  IF public.consultation_fee_amount(v_at) IS NOT NULL
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE public.consultation_item_is(i.tenant_id, (x ->> 'item_id')::uuid)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: consultation_item' USING ERRCODE = '22023';
  END IF;
  IF i.counter AND EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x
                             LEFT JOIN public.catalog_items ci ON ci.tenant_id = i.tenant_id AND ci.id = (x ->> 'item_id')::uuid
                            WHERE ci.kind IS DISTINCT FROM 'product') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: counter_products_only' USING ERRCODE = '22023';
  END IF;
  -- T-081 (PR-77, BILL-36): a line may carry a promo code (never with a manual discount, a substitution or the consultation fee,
  -- which never reaches here). Resolution refuses not_found, inactive, outside_period, branch, item (r1 P1-4 A).
  v_patient := CASE WHEN i.patient_id IS NOT NULL THEN public.patient_canonical(i.tenant_id, i.patient_id) END;
  FOR v_l, v_ord IN SELECT x, o FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o) ORDER BY o LOOP
    pv := NULL;
    IF v_l ? 'promo_code' THEN
      pv := public.promo_resolve(i.tenant_id, v_l ->> 'promo_code', (v_l ->> 'item_id')::uuid, i.branch_id, v_patient, v_at);
    END IF;
    v_w := NULLIF(v_why -> (v_ord - 1), 'null'::jsonb);
    IF coalesce((v_l ->> 'discount')::bigint, 0) = 0 THEN
      v_w := NULL; -- a reason without a discount says nothing
    ELSIF v_w IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: discount_reason' USING ERRCODE = '22023';
    ELSIF v_w ->> 'reason' = 'lain' AND v_w ->> 'note' IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: discount_note' USING ERRCODE = '22023';
    ELSIF v_w ->> 'reason' = 'touch_up' AND v_w ->> 'original' IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: discount_original' USING ERRCODE = '22023';
    ELSIF v_w ->> 'original' IS NOT NULL AND (v_patient IS NULL OR NOT public.touch_up_original(i.tenant_id, (v_w ->> 'original')::uuid, v_patient)) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: original line not found' USING ERRCODE = 'P0002';
    ELSIF v_w ->> 'code' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.promo_codes c WHERE c.tenant_id = i.tenant_id AND c.code = v_w ->> 'code' AND c.patient_id IS NULL) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: person_code' USING ERRCODE = '22023';
    END IF;
    PERFORM pg_catalog.set_config('app.listed_price', coalesce(v_lst -> (v_ord - 1) ->> 'price', ''), true);
    v_line := public.invoice_line_snapshot(i, (v_l ->> 'item_id')::uuid, (v_l ->> 'quantity')::integer, coalesce((v_l ->> 'discount')::bigint, 0), v_at,
                                       (v_l ->> 'plan_item_id')::uuid, (v_l ->> 'substitution_id')::uuid, a.role, pv,
                                       CASE WHEN v_w IS NOT NULL THEN public.discount_reason_text(i.tenant_id, v_w ->> 'reason', v_w ->> 'note', (v_w ->> 'original')::uuid, (v_w ->> 'fee')::boolean) END);
    IF public.app_listed_price() IS NOT NULL THEN
      INSERT INTO public.line_listed_prices (tenant_id, branch_id, invoice_line_id, listed_price, system_price, note, created_by, created_as)
      VALUES (i.tenant_id, i.branch_id, v_line, public.app_listed_price(), public.visit_item_price(i.tenant_id, i.visit_id, (v_l ->> 'item_id')::uuid, public.catalog_branch_price((v_l ->> 'item_id')::uuid, i.branch_id, v_at)),
              v_lst -> (v_ord - 1) ->> 'note', a.staff_id, a.role);
      PERFORM public.audit_append('money_correction', 'invoice_line', v_line, 'success', 'listed_price_charged');
      PERFORM pg_catalog.set_config('app.listed_price', '', true);
    END IF;
    IF v_w IS NOT NULL THEN
      INSERT INTO public.line_discount_reasons (tenant_id, branch_id, invoice_line_id, reason, note, original_line_id, waives_fee, promo_id, created_by, created_as)
      VALUES (i.tenant_id, i.branch_id, v_line, v_w ->> 'reason', v_w ->> 'note', (v_w ->> 'original')::uuid, (v_w ->> 'fee')::boolean,
              (SELECT c.id FROM public.promo_codes c WHERE c.tenant_id = i.tenant_id AND c.code = v_w ->> 'code'), a.staff_id, a.role);
      IF v_w ->> 'reason' NOT IN ('touch_up','hadiah','staf','konten') AND EXISTS (SELECT 1 FROM public.invoice_lines x LEFT JOIN public.approvals ap ON ap.tenant_id = x.tenant_id AND ap.id = x.discount_approval_id
                  WHERE x.tenant_id = i.tenant_id AND x.id = v_line AND greatest(x.discount, coalesce(ap.amount_rupiah, 0)) >= x.unit_price * x.quantity) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: discount_reason_full' USING ERRCODE = '22023'; -- free work has four reasons only
      END IF;
    END IF;
  -- T-105 G-Q4 S1 >>
    -- P03: by the line's own ordinal, for both links
    IF coalesce(v_sel ->> (v_ord - 1), v_dsp ->> (v_ord - 1)) IS NOT NULL THEN
      PERFORM pg_catalog.set_config('app.selection_link', v_line::text, true);
      UPDATE public.invoice_lines SET selection_item_id = (v_sel ->> (v_ord - 1))::uuid, dispensing_id = (v_dsp ->> (v_ord - 1))::uuid WHERE tenant_id = i.tenant_id AND id = v_line;
      PERFORM pg_catalog.set_config('app.selection_link', '', true);
    END IF;
  -- T-105 G-Q4 S1 <<
    -- P03 (rulebook 26): a medicine is never a gift. Free for a complaint goes through dispensing_release; a price of Rp0 is a price nobody filled in.
    IF EXISTS (SELECT 1 FROM public.invoice_lines x LEFT JOIN public.approvals ap ON ap.tenant_id = x.tenant_id AND ap.id = x.discount_approval_id
                WHERE x.tenant_id = i.tenant_id AND x.id = v_line AND greatest(x.discount, coalesce(ap.amount_rupiah, 0)) >= x.unit_price * x.quantity
                  AND (public.item_is_medicine(x.tenant_id, x.item_id)
                       OR EXISTS (SELECT 1 FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id AND si.catalog_item_id = x.item_id
                                   WHERE d.tenant_id = i.tenant_id AND d.visit_id = i.visit_id AND d.prescription_item_id IS NOT NULL AND d.queued_at >= public.product_gate_from()))) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: medicine_free' USING ERRCODE = '22023';
    END IF;
    IF pv.id IS NOT NULL THEN
      v_pl := v_pl || v_line; v_pv := v_pv || pv.id; v_pp := v_pp || pv.promo_id;
    END IF;
  END LOOP;
  -- The atomic quota (Done-when), one line at a time in (promo_id, line) order (no deadlock between invoices with several codes):
  -- take a use (the only exhausted check on the write path), insert the line's usage, then under the code row count the
  -- canonical patient's live uses including this one (r1 P1-4 B, r2 P3).
  FOR v_lid, v_vid, v_pid, v_dsc IN SELECT x.line_id, x.version_id, x.promo_id, pl.discount FROM unnest(v_pl, v_pv, v_pp) x(line_id, version_id, promo_id)
              JOIN public.invoice_lines pl ON pl.tenant_id = i.tenant_id AND pl.id = x.line_id ORDER BY x.promo_id, x.line_id LOOP
    PERFORM public.promo_take(i.tenant_id, v_pid);
    INSERT INTO public.promo_usages (tenant_id, branch_id, promo_id, version_id, invoice_id, invoice_line_id, patient_id, discount)
    VALUES (i.tenant_id, i.branch_id, v_pid, v_vid, i.id, v_lid, v_patient, v_dsc);
    IF EXISTS (SELECT 1 FROM public.promo_code_versions pcv WHERE pcv.tenant_id = i.tenant_id AND pcv.id = v_vid AND pcv.per_patient_limit IS NOT NULL
                 AND ((SELECT count(*) FROM public.promo_usages pu WHERE pu.tenant_id = i.tenant_id AND pu.promo_id = v_pid
                        AND pu.state IN ('reserved','consumed') AND public.patient_canonical(pu.tenant_id, pu.patient_id) = v_patient) > pcv.per_patient_limit)) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_patient_limit' USING ERRCODE = '55000';
    END IF;
  END LOOP;
  v_pkp := public.tax_pkp_at(i.tenant_id, v_at, i.branch_id);
  v_number := public.kasir_next_number(i.tenant_id, i.branch_id, 'INV');
  UPDATE public.invoices SET state = 'issued', issued_at = v_at, issued_by = a.staff_id, issued_as = a.role, is_pkp_at_issue = v_pkp, number = v_number
   WHERE tenant_id = i.tenant_id AND id = i.id;
  IF i.counter THEN
    FOR l IN SELECT x.* FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id ORDER BY x.created_at, x.id LOOP
      IF public.pharmacy_special(i.tenant_id, l.item_id) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
      END IF;
      SELECT si.id INTO v_stock FROM public.stock_items si WHERE si.tenant_id = i.tenant_id AND si.catalog_item_id = l.item_id AND si.active;
      IF v_stock IS NULL THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: product_without_stock_item' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.dispensings (tenant_id, branch_id, visit_id, patient_id, invoice_line_id, stock_item_id, quantity)
      VALUES (i.tenant_id, i.branch_id, NULL, i.patient_id, l.id, v_stock, l.quantity);
    END LOOP;
  END IF;
  -- P03: a product the visit had not asked for before: its own dispensing, handed over when this bill is paid (as Jual Cepat).
  IF cardinality(v_added) > 0 THEN
    INSERT INTO public.dispensings (tenant_id, branch_id, visit_id, patient_id, invoice_line_id, stock_item_id, quantity)
    SELECT i.tenant_id, i.branch_id, NULL, i.patient_id, x.id, si.id, x.quantity
      FROM public.invoice_lines x JOIN public.stock_items si ON si.tenant_id = x.tenant_id AND si.catalog_item_id = x.item_id AND si.active
     WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND x.item_id = ANY (v_added) AND x.selection_item_id IS NULL AND x.dispensing_id IS NULL
       AND NOT public.pharmacy_special(x.tenant_id, x.item_id) ORDER BY x.created_at, x.id;
  END IF;
  -- T-080: a package line whose discount waits for approval opens its package at the decision (discount_sync); the issue-time
  -- checks still run now so a decision cannot fail on them.
  IF v_package AND EXISTS (SELECT 1 FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND public.discount_pending(x.tenant_id, x.id)) THEN
    PERFORM public.package_check_open(i, v_at);
  ELSIF v_package THEN
    PERFORM public.package_open(i, a.staff_id, a.role, v_at);
  END IF;
  -- T-077 (scenario 6e): an ordinary visit invoice receives the held DP of the visit's appointment on its booked item's line.
  IF i.visit_id IS NOT NULL AND NOT v_addition AND NOT v_subst THEN
    SELECT dd.* INTO dep FROM public.booking_deposits dd JOIN public.visits vv ON vv.tenant_id = dd.tenant_id AND vv.appointment_id = dd.appointment_id
     WHERE dd.tenant_id = i.tenant_id AND vv.id = i.visit_id AND dd.state = 'held' FOR UPDATE OF dd;
    IF dep.id IS NOT NULL THEN
      SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = i.tenant_id AND x.id = i.id;
      IF public.deposit_apply_do(i, dep, a.staff_id, a.role) IS NULL THEN -- P07 (rulebook 1): less left on the booked line than the DP
        v_dp_moved := public.deposit_to_bill(i, dep, a.staff_id, a.role);
      END IF;
    END IF;
  END IF;
  -- HYG-023 A-12 >>
  PERFORM public.vat_line_deliver(dl.tenant_id, dl.id, dt.qty, dl.quantity, dx.finished_at, dx.id)
     FROM public.invoice_lines dl JOIN public.plan_items dt ON dt.tenant_id = dl.tenant_id AND dt.id = dl.plan_item_id
     CROSS JOIN LATERAL (SELECT e2.id, e2.finished_at FROM public.treatment_executions e2
                          WHERE e2.tenant_id = dl.tenant_id AND e2.visit_id = i.visit_id AND e2.plan_item_id = dl.plan_item_id AND e2.state = 'finished'
                            AND e2.counted AND NOT public.package_execution_covered(e2.tenant_id, e2.id)
                          ORDER BY e2.finished_at, e2.id LIMIT 1) dx
    WHERE v_addition AND dl.tenant_id = i.tenant_id AND dl.invoice_id = i.id;
  -- HYG-023 A-12 <<
  -- T-105 r8 G-VAT-S1 >>
  -- a linked line whose selection product was already handed over (hand-over → invoice): VAT recognised at the hand-over (r8 G-VAT-S1)
  PERFORM public.vat_line_deliver(dl.tenant_id, dl.id, ceil(dd.quantity)::bigint, dl.quantity, dd.handed_at, dd.id)
     FROM public.invoice_lines dl JOIN public.dispensings dd ON dd.tenant_id = dl.tenant_id AND dd.state = 'handed'
      AND (dd.id = dl.dispensing_id OR dd.selection_item_id = dl.selection_item_id AND dd.quantity = trunc(dd.quantity))
    WHERE dl.tenant_id = i.tenant_id AND dl.invoice_id = i.id;
  -- T-105 r8 G-VAT-S1 <<
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (i.branch_id, 'InvoiceIssued', 'invoice', i.id, jsonb_build_object('invoice_id', i.id, 'branch_id', i.branch_id));
  PERFORM public.audit_append('settings_change', 'invoice', i.id, 'success', 'invoice_issued');
  RETURN jsonb_build_object('deposit_moved', v_dp_moved, 'invoice_id', i.id, 'issued_at', v_at, 'is_pkp_at_issue', v_pkp, 'number', v_number,
    'total', (SELECT sum(x.line_total) FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id),
    'discount_pending', (SELECT count(*) FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND public.discount_pending(x.tenant_id, x.id)),
    'promo_lines', (SELECT count(*) FROM public.promo_usages pu WHERE pu.tenant_id = i.tenant_id AND pu.invoice_id = i.id));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.free_work_list(p_from date, p_to date, p_branch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read free work' USING ERRCODE = '42501';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  IF p_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('at', x.at, 'branch', b.name, 'reason', x.reason, 'reason_text', x.why, 'item', x.item, 'value', x.value, 'code', pc.code,
                            'code_bills', CASE WHEN pc.id IS NOT NULL THEN (SELECT count(DISTINCT u.invoice_id) FROM public.promo_usages u WHERE u.tenant_id = pc.tenant_id AND u.promo_id = pc.id AND u.state = 'consumed') END,
                            'code_paid', CASE WHEN pc.id IS NOT NULL THEN (SELECT coalesce(sum(l.line_total - l.cancelled_amount), 0)::bigint FROM public.promo_usages u JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.id = u.invoice_line_id
                                                                            WHERE u.tenant_id = pc.tenant_id AND u.promo_id = pc.id AND u.state = 'consumed') END, 'invoice_id', x.invoice_id, 'invoice_number', x.number,
                            'doctor_id', d.id, 'doctor', d.display_name, 'asked_by', q.display_name, 'approved_by', p.display_name) ORDER BY x.at DESC, x.id)
    FROM (
      SELECT l.id, l.tenant_id, l.branch_id, coalesce(ap.decided_at, i.issued_at) AS at, coalesce(r.reason, 'lain') AS reason,
             CASE WHEN r.id IS NOT NULL THEN public.discount_reason_text(l.tenant_id, r.reason, r.note, r.original_line_id, r.waives_fee) END AS why, r.promo_id,
             cv.name AS item, l.discount AS value, i.id AS invoice_id, i.number, i.visit_id, coalesce(ap.requested_by, i.issued_by) AS asked, coalesce(ap.decided_by, i.issued_by) AS approved
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
        JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
        LEFT JOIN public.line_discount_reasons r ON r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id
        LEFT JOIN public.approvals ap ON ap.tenant_id = l.tenant_id AND ap.id = l.discount_approval_id
       WHERE l.tenant_id = a.tenant_id AND l.discount_kind = 'manual' AND l.discount > 0 AND l.line_total = 0
      UNION ALL
      SELECT f.id, f.tenant_id, f.branch_id, e.started_at, 'perawatan', NULL, NULL, cv.name, f.value, NULL, NULL, f.visit_id, f.marked_by, NULL
        FROM public.visit_free_items f JOIN public.treatment_executions e ON e.tenant_id = f.tenant_id AND e.visit_id = f.visit_id AND e.plan_item_id = f.plan_item_id
        JOIN public.plan_items t ON t.tenant_id = f.tenant_id AND t.id = f.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       WHERE f.tenant_id = a.tenant_id AND f.withdrawn_at IS NULL) x
    JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id
    LEFT JOIN public.examinations ex ON ex.tenant_id = x.tenant_id AND ex.visit_id = x.visit_id
    LEFT JOIN public.staff d ON d.tenant_id = x.tenant_id AND d.id = ex.author_id
    LEFT JOIN public.promo_codes pc ON pc.tenant_id = x.tenant_id AND pc.id = x.promo_id
    LEFT JOIN public.staff q ON q.tenant_id = x.tenant_id AND q.id = x.asked
    LEFT JOIN public.staff p ON p.tenant_id = x.tenant_id AND p.id = x.approved
   WHERE (p_branch IS NULL OR x.branch_id = p_branch) AND (x.at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to), '[]'::jsonb);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_source_record(p_key text, p jsonb) RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record;
  r public.patient_sources;
  v_patient uuid;
  v_ids uuid[];
  v_source text;
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('fo_cashier','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not record a patient source' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('new_booking') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: patient sources are not available now' USING ERRCODE = '42501';
  END IF;
  SELECT x.id INTO v_id FROM public.patient_sources x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'patient_id' - 'lead_id' - 'source' <> '{}'::jsonb OR p ->> 'patient_id' IS NULL OR NOT p ? 'source'
     OR EXISTS (SELECT 1 FROM jsonb_each_text(p - 'source') e WHERE e.value IS NOT NULL AND e.value !~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$')
     OR (p ->> 'source') NOT IN ('whatsapp','walk_in','phone','instagram','tiktok','google','website','referral','ads','influencer','other') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patient_source' USING ERRCODE = '22023';
  END IF;
  v_source := p ->> 'source';
  PERFORM 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'patient_id')::uuid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_patient := public.patient_canonical(a.tenant_id, (p ->> 'patient_id')::uuid);
  v_ids := public.patient_cluster(a.tenant_id, v_patient); -- 0413: a merged patient is one person
  IF p ->> 'lead_id' IS NOT NULL THEN -- the lead the form was filled from; only CS Pusat registers from a lead
    PERFORM 1 FROM public.leads l WHERE l.tenant_id = a.tenant_id AND l.id = (p ->> 'lead_id')::uuid AND a.role = 'central_cs' AND (a.branch_id IS NULL OR l.branch_id IS NULL OR l.branch_id = a.branch_id)
       AND (l.patient_id IS NULL OR l.patient_id = ANY (v_ids));
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: lead not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  PERFORM 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = ANY (v_ids) ORDER BY x.id FOR UPDATE;
  SELECT * INTO r FROM public.patient_sources x WHERE x.tenant_id = a.tenant_id AND x.patient_id = ANY (v_ids) AND x.state = 'active'
   ORDER BY (x.patient_id <> v_patient), x.recorded_at DESC LIMIT 1;
  IF r.id IS NOT NULL THEN
    IF r.source = v_source THEN
      RETURN r.id;
    END IF;
    UPDATE public.patient_sources SET state = 'superseded', superseded_at = clock_timestamp() WHERE tenant_id = r.tenant_id AND patient_id = ANY (v_ids) AND state = 'active';
  END IF;
  IF v_source IS NULL THEN
    IF r.id IS NOT NULL THEN
      PERFORM public.audit_append('settings_change', 'patient_source', r.id, 'success', 'patient_source_removed');
    END IF;
    RETURN r.id;
  END IF;
  INSERT INTO public.patient_sources (tenant_id, branch_id, patient_id, source, lead_id, recorded_by, recorded_as, command_key)
  VALUES (a.tenant_id, a.branch_id, v_patient, v_source, (p ->> 'lead_id')::uuid, a.staff_id, a.role, p_key) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'patient_source', v_id, 'success', 'patient_source_recorded');
  RETURN v_id;
END
$$;
