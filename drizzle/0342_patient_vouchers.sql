-- 0342_patient_vouchers: q-market
-- Voucher pasien (q-market-5) and Diajak oleh (q-market-7). A voucher is a promo code with one use and one patient: the use, the release at a void, the VAT and the counts are
-- those of 0097 and 0327. It is a price cut when used: no revenue and no liability when given, not cash, no change, not on a medicine. A manager gives within SET-12
-- (rupiah when given, percent of the line when used), the owner above it. A referral names the patient who brought a new one: one level, no money, no code to spread;
-- a thank-you voucher only after the friend paid a visit and agreed that the inviter may know. Expand only.
-- Rollback: the older image never gives a voucher or records a referral; a voucher given stays a code that only its patient can use.

-- ── 1. Diajak oleh. ──
CREATE TABLE "patient_referrals" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid,
	"patient_id" uuid,
	"lead_id" uuid,
	"inviter_id" uuid NOT NULL,
	"may_know" boolean NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"superseded_at" timestamp with time zone,
	"recorded_by" uuid NOT NULL,
	"recorded_as" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"command_key" text NOT NULL,
	CONSTRAINT "patient_referrals_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "patient_referrals_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "patient_referrals_check" CHECK ("patient_referrals"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and num_nonnulls("patient_referrals"."patient_id", "patient_referrals"."lead_id") = 1
      and "patient_referrals"."inviter_id" is distinct from "patient_referrals"."patient_id" and "patient_referrals"."recorded_as" in ('owner','manager','fo_cashier','central_cs','bc')
      and "patient_referrals"."state" in ('active','superseded') and (("patient_referrals"."state" = 'superseded') = ("patient_referrals"."superseded_at" is not null)))
);
--> statement-breakpoint
ALTER TABLE "patient_referrals" ADD CONSTRAINT "patient_referrals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_referrals" ADD CONSTRAINT "patient_referrals_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_referrals" ADD CONSTRAINT "patient_referrals_patient_fk" FOREIGN KEY ("tenant_id","patient_id") REFERENCES "public"."patients"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_referrals" ADD CONSTRAINT "patient_referrals_lead_fk" FOREIGN KEY ("tenant_id","lead_id") REFERENCES "public"."leads"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_referrals" ADD CONSTRAINT "patient_referrals_inviter_fk" FOREIGN KEY ("tenant_id","inviter_id") REFERENCES "public"."patients"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_referrals" ADD CONSTRAINT "patient_referrals_recorded_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "patient_referrals_one_patient" ON "patient_referrals" USING btree ("tenant_id","patient_id") WHERE "patient_referrals"."state" = 'active' and "patient_referrals"."patient_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "patient_referrals_one_lead" ON "patient_referrals" USING btree ("tenant_id","lead_id") WHERE "patient_referrals"."state" = 'active' and "patient_referrals"."lead_id" is not null;--> statement-breakpoint
CREATE INDEX "patient_referrals_inviter_idx" ON "patient_referrals" USING btree ("tenant_id","inviter_id");--> statement-breakpoint
CREATE FUNCTION public.patient_referrals_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'referrals are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'active' THEN
      RAISE EXCEPTION 'a referral is recorded active' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'state' - 'superseded_at') IS DISTINCT FROM (to_jsonb(OLD) - 'state' - 'superseded_at')
     OR NOT (OLD.state = 'active' AND NEW.state = 'superseded' AND NEW.superseded_at IS NOT NULL) THEN
    RAISE EXCEPTION 'a referral keeps what was recorded; only active → superseded' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_referrals_guard() FROM PUBLIC;--> statement-breakpoint


CREATE TRIGGER patient_referrals_guard BEFORE INSERT OR UPDATE OR DELETE ON public.patient_referrals FOR EACH ROW EXECUTE FUNCTION public.patient_referrals_guard();--> statement-breakpoint

ALTER TABLE public.patient_referrals ENABLE ALWAYS TRIGGER patient_referrals_guard;--> statement-breakpoint

CREATE TRIGGER patient_referrals_no_truncate BEFORE TRUNCATE ON public.patient_referrals FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint

ALTER TABLE public.patient_referrals ENABLE ALWAYS TRIGGER patient_referrals_no_truncate;--> statement-breakpoint

ALTER TABLE public.patient_referrals ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY patient_referrals_read ON public.patient_referrals FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.stock_member_now(tenant_id) AND public.app_role_in(ARRAY['owner','manager','fo_cashier','central_cs']));--> statement-breakpoint

GRANT SELECT (id, tenant_id, branch_id, patient_id, lead_id, inviter_id, may_know, state, superseded_at, recorded_by, recorded_as, recorded_at, command_key) ON public.patient_referrals TO clinic_app;--> statement-breakpoint

CREATE POLICY patient_referrals_operator_read ON public.patient_referrals FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.patient_referrals', tenant_id, id));--> statement-breakpoint

GRANT SELECT (id, tenant_id, branch_id, patient_id, lead_id, inviter_id, may_know, state, superseded_at, recorded_by, recorded_as, recorded_at, command_key) ON public.patient_referrals TO clinic_operator;--> statement-breakpoint

INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.patient_referrals', 'tenant-ledger', 'crm', '{owner,manager,fo_cashier,central_cs}', 'referral_record (src/modules/crm/referrals)', 'tenant-wide (the branch only says where it was written down)');--> statement-breakpoint

INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.patient_referrals', 'personal');--> statement-breakpoint


-- ── 2. The voucher: columns on the code and its one version. ──
ALTER TABLE public.promo_codes ADD COLUMN patient_id uuid, ADD COLUMN voucher_reason text, ADD COLUMN voucher_note text, ADD COLUMN referral_id uuid;--> statement-breakpoint

ALTER TABLE public.promo_codes ADD CONSTRAINT promo_codes_patient_fk FOREIGN KEY (tenant_id, patient_id) REFERENCES public.patients(tenant_id, id) ON DELETE RESTRICT;--> statement-breakpoint

ALTER TABLE public.promo_codes ADD CONSTRAINT promo_codes_referral_fk FOREIGN KEY (tenant_id, referral_id) REFERENCES public.patient_referrals(tenant_id, id) ON DELETE RESTRICT;--> statement-breakpoint

CREATE INDEX promo_codes_patient_idx ON public.promo_codes (tenant_id, patient_id) WHERE patient_id IS NOT NULL;--> statement-breakpoint

CREATE UNIQUE INDEX promo_codes_referral_key ON public.promo_codes (tenant_id, referral_id) WHERE referral_id IS NOT NULL AND active;--> statement-breakpoint

ALTER TABLE public.promo_codes ADD CONSTRAINT promo_codes_voucher_check CHECK (
  CASE WHEN patient_id IS NULL THEN num_nonnulls(voucher_reason, voucher_note, referral_id) = 0
       ELSE quota = 1 AND coalesce(voucher_reason IN ('maaf','ulang_tahun','terima_kasih','ajak_teman','lain'), false) AND created_as IN ('owner','manager')
            AND (voucher_reason = 'ajak_teman') = (referral_id IS NOT NULL) AND (voucher_reason <> 'lain' OR voucher_note IS NOT NULL)
            AND (voucher_note IS NULL OR length(btrim(voucher_note)) BETWEEN 3 AND 200) END);--> statement-breakpoint

ALTER TABLE public.promo_codes DROP CONSTRAINT promo_codes_check;--> statement-breakpoint

ALTER TABLE public.promo_codes ADD CONSTRAINT promo_codes_check CHECK (code ~ '^[A-Z0-9-]{3,32}$' AND quota BETWEEN 1 AND 1000000 AND used BETWEEN 0 AND quota
  AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND (created_as IN ('owner','admin_pusat','marketing') OR created_as = 'manager' AND patient_id IS NOT NULL));--> statement-breakpoint

-- item_ids empty: a voucher is for any item but a medicine (promo_resolve); cap_pct: at most this percent of the line
ALTER TABLE public.promo_code_versions ADD COLUMN cap_pct smallint;--> statement-breakpoint

ALTER TABLE public.promo_code_versions DROP CONSTRAINT promo_code_versions_check;--> statement-breakpoint

ALTER TABLE public.promo_code_versions ADD CONSTRAINT promo_code_versions_check CHECK (version BETWEEN 1 AND 1000 AND valid_from <= valid_to AND discount_kind IN ('percent','rupiah')
  AND (discount_kind = 'percent' AND discount_value BETWEEN 1 AND 100 OR discount_kind = 'rupiah' AND discount_value BETWEEN 1 AND 1000000000000)
  AND (max_discount IS NULL OR max_discount BETWEEN 1 AND 1000000000000) AND cardinality(item_ids) <= 200 AND cardinality(branch_ids) <= 50
  AND (per_patient_limit IS NULL OR per_patient_limit BETWEEN 1 AND 1000) AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$'
  AND (cap_pct IS NULL OR cap_pct BETWEEN 1 AND 100)
  AND (cardinality(item_ids) >= 1 AND created_as IN ('owner','admin_pusat','marketing') OR cardinality(item_ids) = 0 AND discount_kind = 'rupiah' AND version = 1 AND created_as IN ('owner','manager')));--> statement-breakpoint

-- whose voucher it is stays with those who serve or check the bill; the new columns are read through patient_vouchers only
ALTER POLICY promo_codes_read ON public.promo_codes USING (tenant_id = public.app_tenant_id() AND public.promo_readable(tenant_id)
  AND (patient_id IS NULL OR public.app_role_in(ARRAY['owner','manager','fo_cashier','finance','auditor'])));--> statement-breakpoint

ALTER POLICY promo_code_versions_read ON public.promo_code_versions USING (tenant_id = public.app_tenant_id() AND public.promo_readable(tenant_id)
  AND (cardinality(item_ids) > 0 OR public.app_role_in(ARRAY['owner','manager','fo_cashier','finance','auditor'])));--> statement-breakpoint


-- The voucher's patient, or family already linked to them: the guardian and the patient they are guardian of (guardians). No free transfer.
CREATE FUNCTION public.voucher_for_patient(p_tenant uuid, p_owner uuid, p_patient uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(public.patient_canonical(p_tenant, p_owner) = public.patient_canonical(p_tenant, p_patient)
    OR EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = p_tenant AND g.guardian_patient_id IS NOT NULL
                  AND (g.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_owner))) AND g.guardian_patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
                    OR g.guardian_patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_owner))) AND g.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient))))), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.voucher_for_patient(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint


CREATE FUNCTION public.voucher_reason_text(p_reason text, p_note text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_reason WHEN 'maaf' THEN 'Permintaan maaf' WHEN 'ulang_tahun' THEN 'Ulang tahun' WHEN 'terima_kasih' THEN 'Ucapan terima kasih' WHEN 'ajak_teman' THEN 'Mengajak teman' ELSE 'Lainnya' END
         || coalesce(' (' || btrim(p_note) || ')', '')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.voucher_reason_text(text, text) FROM PUBLIC;--> statement-breakpoint


CREATE OR REPLACE FUNCTION public.promo_codes_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'promo codes are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.patient_id IS NULL AND NEW.code LIKE 'VCR-%' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_code_reserved' USING ERRCODE = '22023'; -- q-market-5: these are the vouchers of one patient
    END IF;
    IF NEW.used <> 0 OR NOT NEW.active THEN
      RAISE EXCEPTION 'a promo code opens active and unused' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.patient_id, NEW.voucher_reason, NEW.voucher_note, NEW.referral_id) IS DISTINCT FROM (OLD.patient_id, OLD.voucher_reason, OLD.voucher_note, OLD.referral_id)
     OR OLD.patient_id IS NOT NULL AND (NEW.quota <> 1 OR NEW.active AND NOT OLD.active)
     OR (NEW.id, NEW.tenant_id, NEW.code, NEW.command_key, NEW.created_by, NEW.created_as, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.code, OLD.command_key, OLD.created_by, OLD.created_as, OLD.created_at)
     OR abs(NEW.used - OLD.used) > 1 THEN
    RAISE EXCEPTION 'a promo code keeps its identity; its use moves one at a time' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_discount(v public.promo_code_versions, p_gross bigint) RETURNS bigint
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT least(CASE WHEN v.discount_kind = 'percent' THEN (p_gross * v.discount_value) / 100 ELSE least(v.discount_value, p_gross) END,
               coalesce(v.max_discount, p_gross),
               -- q-market-5: a manager's voucher never takes off more than the percent of SET-12 when it was given
               coalesce((p_gross * v.cap_pct) / 100, p_gross))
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
  RETURN v;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_code_set(p_promo uuid, p_active boolean, p_quota integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.promo_actor();
  c public.promo_codes;
BEGIN
  SELECT * INTO c FROM public.promo_codes x WHERE x.tenant_id = a.tenant_id AND x.id = p_promo AND x.patient_id IS NULL FOR UPDATE;
  IF c.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: promo' USING ERRCODE = 'P0002';
  END IF;
  IF p_quota IS NOT NULL AND (p_quota NOT BETWEEN 1 AND 1000000) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: quota' USING ERRCODE = '22023';
  END IF;
  IF p_quota IS NOT NULL AND p_quota < c.used THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: quota_below_used' USING ERRCODE = '22023';
  END IF;
  IF (coalesce(p_active, c.active), coalesce(p_quota, c.quota)) = (c.active, c.quota) THEN
    RETURN;
  END IF;
  UPDATE public.promo_codes SET active = coalesce(p_active, active), quota = coalesce(p_quota, quota) WHERE tenant_id = c.tenant_id AND id = c.id;
  PERFORM public.audit_append('settings_change', 'promo_code', c.id, 'success', 'promo_code_changed');
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_code_version(p_key text, p_promo uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.promo_actor();
  v_id uuid;
BEGIN
  SELECT x.id INTO v_id FROM public.promo_code_versions x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: promo' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.promo_codes x WHERE x.tenant_id = a.tenant_id AND x.id = p_promo AND x.patient_id IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: promo' USING ERRCODE = 'P0002';
  END IF;
  v_id := public.promo_version_insert(a.tenant_id, p_promo, p_key, p, a.staff_id, a.role);
  PERFORM public.audit_append('settings_change', 'promo_code', p_promo, 'success', 'promo_code_versioned');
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
      ORDER BY c.code) FROM public.promo_codes c WHERE c.tenant_id = a.tenant_id AND c.patient_id IS NULL), '[]'::jsonb);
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
CREATE OR REPLACE FUNCTION public.report_k25(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','finance','auditor','marketing','central_cs'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN (
    WITH u AS (SELECT x.promo_id, x.version_id, x.branch_id, x.state, x.discount, x.invoice_line_id,
                      public.tax_local_date(a.tenant_id, x.consumed_at, x.branch_id) AS day
                 FROM public.promo_usages x WHERE x.tenant_id = a.tenant_id AND x.state = 'consumed' AND (a.branch_id IS NULL OR x.branch_id = a.branch_id))
    SELECT jsonb_build_object('kpi', 'k25', 'from', p_from, 'to', p_to, 'branch_id', a.branch_id, 'as_of', clock_timestamp(),
      'usages', coalesce((SELECT jsonb_agg(-- q-market-5: the vouchers of patients are one row, without the code of any patient
                                          jsonb_build_object('promo', CASE WHEN c.patient_id IS NULL THEN u.promo_id ELSE a.tenant_id END, 'code', CASE WHEN c.patient_id IS NULL THEN c.code ELSE 'Voucher pasien' END,
                                                             'version', CASE WHEN c.patient_id IS NULL THEN u.version_id ELSE a.tenant_id END, 'version_no', v.version,
                                                             'branch_id', u.branch_id, 'state', u.state, 'day', u.day, 'discount', u.discount,
                                                             'line_value', (l.line_total - l.vat_amount),
                                                             'refunded_in_period', coalesce((SELECT sum(r.amount - r.vat_reversed) FROM public.refunds r
                                                                WHERE r.tenant_id = a.tenant_id AND r.invoice_line_id = u.invoice_line_id AND r.state = 'paid'
                                                                  AND public.tax_local_date(a.tenant_id, r.paid_at, l.branch_id) BETWEEN p_from AND p_to), 0))
                                         ORDER BY (c.patient_id IS NOT NULL), CASE WHEN c.patient_id IS NULL THEN c.code END, v.version, u.day)
                           FROM u JOIN public.promo_codes c ON c.tenant_id = a.tenant_id AND c.id = u.promo_id
                           JOIN public.promo_code_versions v ON v.tenant_id = a.tenant_id AND v.id = u.version_id
                           JOIN public.invoice_lines l ON l.tenant_id = a.tenant_id AND l.id = u.invoice_line_id
                          WHERE u.day BETWEEN p_from AND p_to), '[]'::jsonb)));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.audit_unusual_rows(t uuid, p_from date, p_to date, p_branch uuid)
RETURNS TABLE (kind text, id uuid, at timestamptz, branch_id uuid, amount bigint, by_id uuid, by_role text, ok_id uuid, ok_role text, reason text, marks text[], subject text, subject_id uuid, small boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp SET jit = off AS $$
  WITH w AS (SELECT (p_from - 1)::timestamp AT TIME ZONE 'UTC' AS lo, (p_to + 2)::timestamp AT TIME ZONE 'UTC' AS hi),
  x AS (
    SELECT 'manual_discount' AS kind, l.id, i.issued_at AS at, l.branch_id, l.discount AS amount, coalesce(ap.requested_by, i.issued_by) AS by_id, coalesce(ap.requested_as, i.issued_as) AS by_role,
           ap.decided_by AS ok_id, ap.decided_as AS ok_role, coalesce(ap.request_reason, ap.decision_reason,
             (SELECT public.discount_reason_text(t, dr.reason, dr.note, dr.original_line_id, dr.waives_fee) FROM public.line_discount_reasons dr WHERE dr.tenant_id = t AND dr.invoice_line_id = l.id)) AS reason,
           CASE WHEN l.discount = l.unit_price * l.quantity THEN ARRAY['free'] WHEN l.discount * 2 >= l.unit_price * l.quantity THEN ARRAY['half'] ELSE '{}' END AS marks, 'invoice' AS subject, i.id AS subject_id, false AS small
      FROM w, public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id LEFT JOIN public.approvals ap ON ap.tenant_id = l.tenant_id AND ap.id = l.discount_approval_id
     WHERE i.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi AND l.discount_kind = 'manual' AND l.discount > 0
    UNION ALL
    -- the lower price of a printed list (0284): nobody approved it, so the owner sees what was charged less
    SELECT 'listed_price', x.id, i.issued_at, x.branch_id, (x.system_price - x.listed_price) * l.quantity, x.created_by, x.created_as, NULL, NULL, x.note, '{}', 'invoice', i.id, false
      FROM w, public.line_listed_prices x JOIN public.invoice_lines l ON l.tenant_id = x.tenant_id AND l.id = x.invoice_line_id JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
     WHERE x.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi
    UNION ALL
    -- billed at Rp0 without a discount: worth its catalog price. One made free by a discount or a promo code is listed as that, with the mark 'free'
    SELECT 'free_treatment', l.id, i.issued_at, l.branch_id, (cv.normal_price * l.quantity)::bigint, i.issued_by, i.issued_as, NULL, NULL, NULL, '{}', 'invoice', i.id, false
      FROM w, public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
     WHERE i.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi AND ci.kind = 'service' AND l.line_total = 0 AND l.discount_kind IS NULL AND l.substitution_id IS NULL
    UNION ALL
    -- started without a bill for a complaint or an incident (P06); it needed no approval
    SELECT 'free_treatment', f.id, e.started_at, f.branch_id, f.value, f.marked_by, f.marked_as, NULL, NULL, NULL, ARRAY['care'], 'visit', f.visit_id, false
      FROM w, public.visit_free_items f JOIN public.treatment_executions e ON e.tenant_id = f.tenant_id AND e.visit_id = f.visit_id AND e.plan_item_id = f.plan_item_id
     WHERE f.tenant_id = t AND f.withdrawn_at IS NULL AND e.started_at >= w.lo AND e.started_at < w.hi
    UNION ALL
    SELECT 'void', i.id, i.voided_at, i.branch_id, (SELECT coalesce(sum(l.line_total), 0)::bigint FROM public.invoice_lines l WHERE l.tenant_id = t AND l.invoice_id = i.id),
           ap.requested_by, ap.requested_as, ap.decided_by, ap.decided_as, ap.request_reason, '{}', 'invoice', i.id, false
      FROM w, public.invoices i LEFT JOIN public.approvals ap ON ap.tenant_id = i.tenant_id AND ap.id = i.void_approval_id
     WHERE i.tenant_id = t AND i.state = 'void' AND i.voided_at >= w.lo AND i.voided_at < w.hi
    UNION ALL
    SELECT 'refund', r.id, r.paid_at, r.branch_id, r.amount, r.requested_by, r.requested_as, ap.decided_by, ap.decided_as, r.reason,
           CASE WHEN r.delivered THEN ARRAY['delivered'] ELSE '{}'::text[] END
           -- another method than the bill was paid with; money that came from the patient's balance names none
           || CASE WHEN r.cause IS NULL AND r.paid_method IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.payment_allocations pa WHERE pa.tenant_id = t AND pa.invoice_line_id = r.invoice_line_id AND NOT pa.is_simulated AND pa.method = r.paid_method)
                    AND EXISTS (SELECT 1 FROM public.payment_allocations pa WHERE pa.tenant_id = t AND pa.invoice_line_id = r.invoice_line_id AND NOT pa.is_simulated) THEN ARRAY['other_method'] ELSE '{}'::text[] END, 'refund', r.id, false
      FROM w, public.refunds r LEFT JOIN public.approvals ap ON ap.tenant_id = r.tenant_id AND ap.id = r.approval_id
     WHERE r.tenant_id = t AND r.state = 'paid' AND r.kind IS DISTINCT FROM 'balance' AND r.paid_at >= w.lo AND r.paid_at < w.hi
    UNION ALL
    SELECT 'balance_payout', r.id, r.paid_at, r.branch_id, r.amount, r.requested_by, r.requested_as, ap.decided_by, ap.decided_as, r.reason, '{}', 'refund', r.id, false
      FROM w, public.refunds r LEFT JOIN public.approvals ap ON ap.tenant_id = r.tenant_id AND ap.id = r.approval_id
     WHERE r.tenant_id = t AND r.state = 'paid' AND r.kind = 'balance' AND r.paid_at >= w.lo AND r.paid_at < w.hi
    UNION ALL
    SELECT 'balance_payout', b.id, b.created_at, b.branch_id, -b.amount, b.created_by, b.created_as, NULL, NULL, b.reason, '{}', NULL, NULL, false
      FROM w, public.balance_entries b
     WHERE b.tenant_id = t AND b.kind = 'cash_refund' AND b.created_at >= w.lo AND b.created_at < w.hi
       AND NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = t AND r.cash_entry_id = b.id)
    UNION ALL
    SELECT 'write_off', o.id, o.created_at, o.branch_id, o.amount, o.requested_by, NULL, o.approved_by, NULL, o.reason, '{}', 'receivable', o.receivable_id, false
      FROM w, public.write_offs o WHERE o.tenant_id = t AND o.created_at >= w.lo AND o.created_at < w.hi
    UNION ALL
    SELECT 'stock_variance', m.id, m.created_at, m.branch_id, CASE WHEN v.uncosted_qty = 0 THEN abs(v.value) END, c.started_by, c.started_as, ap.decided_by, ap.decided_as, c.reason,
           ARRAY[CASE WHEN m.quantity < 0 THEN 'short' ELSE 'surplus' END], 'stock_count', c.id, false
      FROM w, public.stock_movements m JOIN public.stock_counts c ON c.tenant_id = m.tenant_id AND c.id = m.source_id
      JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
     WHERE m.tenant_id = t AND m.kind = 'adjust' AND m.source_kind = 'stock_count' AND m.created_at >= w.lo AND m.created_at < w.hi
    UNION ALL
    SELECT 'released_unpaid', r.id, r.released_at, r.branch_id,
           coalesce((SELECT l.line_total FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued' WHERE l.tenant_id = t AND l.plan_item_id = r.plan_item_id ORDER BY l.created_at, l.id LIMIT 1),
                    (SELECT p.qty * coalesce((SELECT bp.price FROM public.branch_prices bp WHERE bp.tenant_id = t AND bp.branch_id = r.branch_id AND bp.item_id = cv.item_id AND bp.state = 'active' AND bp.effective_from <= r.released_at
                                               ORDER BY bp.effective_from DESC LIMIT 1), cv.normal_price)
                       FROM public.plan_items p JOIN public.catalog_versions cv ON cv.tenant_id = p.tenant_id AND cv.id = p.catalog_version_id WHERE p.tenant_id = t AND p.id = r.plan_item_id)),
           r.released_by, r.released_as, r.authorized_by, NULL, NULL, '{}', 'visit', r.visit_id, false
      FROM w, public.addition_releases r WHERE r.tenant_id = t AND r.released_at >= w.lo AND r.released_at < w.hi
    UNION ALL
    -- medicine out of the pharmacy before its bill was paid (0232). The reason can be clinical, so only its kind is told
    SELECT 'medicine_unpaid', r.id, r.released_at, r.branch_id,
           coalesce((SELECT sum(l.line_total)::bigint FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued' WHERE l.tenant_id = t AND l.dispensing_id = r.dispensing_id),
                    (SELECT (ceil(d.quantity) * coalesce((SELECT bp.price FROM public.branch_prices bp WHERE bp.tenant_id = t AND bp.branch_id = r.branch_id AND bp.item_id = si.catalog_item_id AND bp.state = 'active' AND bp.effective_from <= r.released_at
                                                           ORDER BY bp.effective_from DESC LIMIT 1), cv.normal_price))::bigint
                       FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
                       JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.item_id = si.catalog_item_id AND cv.state = 'active' WHERE d.tenant_id = t AND d.id = r.dispensing_id)),
           r.released_by, r.released_as, NULL, NULL, NULL, ARRAY[CASE r.kind WHEN 'safety' THEN 'safety' ELSE 'complaint' END], NULL, NULL, false
      FROM w, public.dispensing_releases r WHERE r.tenant_id = t AND r.released_at >= w.lo AND r.released_at < w.hi
    UNION ALL
    -- money an owner decided about their own work, because nobody else was left (N3, 51)
    SELECT 'own_decision', d.id, coalesce(d.closed_at, d.decided_at), d.branch_id, CASE WHEN d.lost_uncosted = 0 THEN d.lost_value END, d.decided_by, d.decided_as, ap.decided_by, ap.decided_as, d.reason, ARRAY['transfer'], 'transfer', d.transfer_id, false
      FROM w, public.depot_transfer_decisions d JOIN public.depot_transfers tr ON tr.tenant_id = d.tenant_id AND tr.id = d.transfer_id LEFT JOIN public.approvals ap ON ap.tenant_id = d.tenant_id AND ap.id = d.approval_id
     WHERE d.tenant_id = t AND d.kind = 'decide' AND d.lost > 0 AND d.state = 'posted' AND coalesce(ap.decided_by, d.decided_by) IN (tr.created_by, tr.closed_by)
       AND coalesce(d.closed_at, d.decided_at) >= w.lo AND coalesce(d.closed_at, d.decided_at) < w.hi
    UNION ALL
    SELECT 'own_decision', s.id, ap.decided_at, s.branch_id, s.amount, ap.requested_by, ap.requested_as, ap.decided_by, ap.decided_as, ap.decision_reason, ARRAY['merge'], NULL, NULL, false
      FROM w, public.patient_merge_shortages s JOIN public.approvals ap ON ap.tenant_id = s.tenant_id AND ap.id = s.approval_id
     WHERE s.tenant_id = t AND ap.state IN ('approved','rejected') AND ap.requested_by = ap.decided_by AND ap.decided_at >= w.lo AND ap.decided_at < w.hi
    UNION ALL
    SELECT 'deposit_exception', d.id, d.decided_at, d.branch_id, d.amount, coalesce(c.confirmed_by, d.decided_by), coalesce(c.confirmed_as, d.decided_as), NULL, NULL, coalesce(c.reason, d.decision_note, ap.state_reason),
           ARRAY[CASE WHEN coalesce(c.cause, ap.cancel_cause) = 'doctor' THEN 'doctor' ELSE 'clinic' END], NULL, NULL, false
      FROM w, public.booking_deposits d JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
      LEFT JOIN public.deposit_claims c ON c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.confirmed_at IS NOT NULL
     WHERE d.tenant_id = t AND d.decision_code IN ('clinic_cancel','clinic_refund','visit_stopped') AND c.cause IS DISTINCT FROM 'declined' AND d.decided_at >= w.lo AND d.decided_at < w.hi
    UNION ALL
    SELECT 'deposit_exception', x.id, x.decided_at, x.branch_id, x.amount, x.decided_by, x.decided_as, NULL, NULL, x.reason, ARRAY['corrected'], NULL, NULL, false
      FROM w, public.deposit_corrections x WHERE x.tenant_id = t AND x.decided_at >= w.lo AND x.decided_at < w.hi
    UNION ALL
    -- the count a shift was settled with, or its last one. A blind first count (0197) is replaced by the one after it, but the difference the reviewer decides
    -- (amount_rupiah) keeps the larger one: a recount that fits does not take the first difference off this list. small: within SET-13, only in the totals
    SELECT 'cash_difference', c.id, c.counted_at, c.branch_id, d.amount, c.counted_by, c.counted_as, CASE WHEN ap.state = 'approved' THEN ap.decided_by END, CASE WHEN ap.state = 'approved' THEN ap.decided_as END, c.reason,
           CASE WHEN c.counted_cash < c.expected_cash THEN ARRAY['short'] WHEN c.counted_cash > c.expected_cash THEN ARRAY['surplus'] ELSE '{}'::text[] END
           || CASE WHEN d.amount > abs(c.counted_cash - c.expected_cash) THEN ARRAY['recounted'] ELSE '{}'::text[] END
           || CASE WHEN ap.state = 'rejected' THEN ARRAY['rejected'] ELSE '{}'::text[] END, 'shift', c.shift_id, d.amount <= c.threshold
      FROM w, public.cash_shift_counts c LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
      CROSS JOIN LATERAL (SELECT greatest(abs(c.counted_cash - c.expected_cash), coalesce(ap.amount_rupiah, 0)) AS amount) d
     WHERE c.tenant_id = t AND d.amount > 0 AND c.counted_at >= w.lo AND c.counted_at < w.hi
       AND NOT EXISTS (SELECT 1 FROM public.cash_shift_counts n WHERE n.tenant_id = t AND n.shift_id = c.shift_id AND n.seq > c.seq)
    UNION ALL
    SELECT 'promo', u.id, u.consumed_at, u.branch_id, u.discount, i.issued_by, i.issued_as,
           -- q-market-5: who gave the voucher stands where the approver stands
           (SELECT pc.created_by FROM public.promo_codes pc WHERE pc.tenant_id = t AND pc.id = u.promo_id AND pc.patient_id IS NOT NULL), (SELECT pc.created_as FROM public.promo_codes pc WHERE pc.tenant_id = t AND pc.id = u.promo_id AND pc.patient_id IS NOT NULL),
           (SELECT CASE WHEN pc.patient_id IS NULL THEN 'Kode ' || pc.code ELSE 'Voucher pasien ' || pc.code || ': ' || public.voucher_reason_text(pc.voucher_reason, pc.voucher_note) END FROM public.promo_codes pc WHERE pc.tenant_id = t AND pc.id = u.promo_id),
           CASE WHEN EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = t AND l.id = u.invoice_line_id AND l.line_total = 0) THEN ARRAY['free'] ELSE '{}' END, 'invoice', i.id, false
      FROM w, public.promo_usages u JOIN public.invoices i ON i.tenant_id = u.tenant_id AND i.id = u.invoice_id
     WHERE u.tenant_id = t AND u.state = 'consumed' AND u.consumed_at >= w.lo AND u.consumed_at < w.hi
    UNION ALL
    SELECT 'sample', s.id, s.recorded_at, s.branch_id, (SELECT CASE WHEN bool_and(v.uncosted_qty = 0) THEN abs(sum(v.value))::bigint END FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
                                                          WHERE m.tenant_id = t AND m.source_kind = 'stock_sample' AND m.source_id = s.id),
           s.recorded_by, s.recorded_as, NULL, NULL, s.note, '{}', NULL, NULL, false
      FROM w, public.stock_samples s WHERE s.tenant_id = t AND s.recorded_at >= w.lo AND s.recorded_at < w.hi
    UNION ALL
    -- visit_close refuses a visit with unbilled work, so what is left unbilled is still open the day after
    SELECT 'unbilled_visit', v.id, v.checked_in_at, v.branch_id, NULL, v.checked_in_by, NULL, NULL, NULL, NULL, '{}', 'visit', v.id, false
      FROM w, public.visits v
     WHERE v.tenant_id = t AND v.closed_at IS NULL AND v.checked_in_at >= w.lo AND v.checked_in_at < w.hi AND public.tax_local_date(t, v.checked_in_at, v.branch_id) < public.tax_local_date(t, clock_timestamp(), v.branch_id)
       AND (public.treatment_unbilled_counted(v) OR public.addition_unbilled_counted(t, v.id) OR public.product_unbilled(t, v.id, true)))
  SELECT x.kind, x.id, x.at, x.branch_id, x.amount, x.by_id, x.by_role, x.ok_id, x.ok_role, x.reason, x.marks, x.subject, x.subject_id, x.small
    FROM x WHERE (p_branch IS NULL OR x.branch_id = p_branch) AND public.tax_local_date(t, x.at, x.branch_id) BETWEEN p_from AND p_to
$$;--> statement-breakpoint

-- ── 3. Diajak oleh: written down, changed, thanked. ──
-- The person a referral is about: the patient, or the patient its lead was matched with. NULL: a lead without a patient yet.
CREATE FUNCTION public.referral_patient(r public.patient_referrals) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.patient_canonical(r.tenant_id, coalesce(r.patient_id, (SELECT l.patient_id FROM public.leads l WHERE l.tenant_id = r.tenant_id AND l.id = r.lead_id)))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.referral_patient(public.patient_referrals) FROM PUBLIC;--> statement-breakpoint


-- The first day this patient paid for a visit; a simulated payment is none. NULL: not yet.
CREATE FUNCTION public.patient_first_paid_visit(p_tenant uuid, p_patient uuid) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT min(y.received_at) FROM public.invoices i JOIN public.payments y ON y.tenant_id = i.tenant_id AND y.invoice_id = i.id AND NOT y.is_simulated
   WHERE i.tenant_id = p_tenant AND i.patient_id = ANY (public.patient_cluster(p_tenant, p_patient)) AND i.visit_id IS NOT NULL AND i.state = 'issued'
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_first_paid_visit(uuid, uuid) FROM PUBLIC;--> statement-breakpoint



-- p: patient_id or lead_id, inviter_id (null takes the name off), may_know. The inviter is chosen while the new patient has not paid a visit; the tick may change later.
CREATE FUNCTION public.referral_record(p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  r public.patient_referrals;
  l public.leads;
  v_patient uuid;
  v_inviter uuid;
  v_know boolean;
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','manager','fo_cashier','central_cs','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not record a referral' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('new_booking') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: referrals are not available now' USING ERRCODE = '42501';
  END IF;
  SELECT x.id INTO v_id FROM public.patient_referrals x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'patient_id' - 'lead_id' - 'inviter_id' - 'may_know' <> '{}'::jsonb
     OR num_nonnulls(p ->> 'patient_id', p ->> 'lead_id') <> 1 OR coalesce(jsonb_typeof(p -> 'may_know'), 'null') NOT IN ('null','boolean')
     OR EXISTS (SELECT 1 FROM jsonb_each_text(p - 'may_know') e WHERE e.value IS NOT NULL AND e.value !~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: referral' USING ERRCODE = '22023';
  END IF;
  v_know := coalesce((p ->> 'may_know')::boolean, false);
  IF p ->> 'lead_id' IS NOT NULL THEN
    SELECT * INTO l FROM public.leads x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'lead_id')::uuid FOR UPDATE;
    IF l.id IS NULL OR a.role NOT IN ('central_cs','bc','manager') OR a.branch_id IS NOT NULL AND l.branch_id IS NOT NULL AND l.branch_id <> a.branch_id THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: lead not found' USING ERRCODE = 'P0002';
    END IF;
    IF l.source <> 'referral' OR l.lost_reason IS NOT DISTINCT FROM 'minta_dihapus' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: referral_source' USING ERRCODE = '22023';
    END IF;
    v_patient := public.patient_canonical(a.tenant_id, l.patient_id);
    SELECT * INTO r FROM public.patient_referrals x WHERE x.tenant_id = a.tenant_id AND x.lead_id = l.id AND x.state = 'active' FOR UPDATE;
  ELSE
    IF a.role = 'bc' THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: role may not record a referral' USING ERRCODE = '42501';
    END IF;
    PERFORM 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'patient_id')::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
    END IF;
    v_patient := public.patient_canonical(a.tenant_id, (p ->> 'patient_id')::uuid);
    -- the one written on the patient, else the one on the lead they came from
    SELECT * INTO r FROM public.patient_referrals x WHERE x.tenant_id = a.tenant_id AND x.state = 'active' AND public.referral_patient(x) = v_patient ORDER BY (x.patient_id IS NULL), x.recorded_at DESC LIMIT 1;
  END IF;
  IF p ->> 'inviter_id' IS NOT NULL THEN
    PERFORM 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'inviter_id')::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: inviter not found' USING ERRCODE = 'P0002';
    END IF;
    v_inviter := public.patient_canonical(a.tenant_id, (p ->> 'inviter_id')::uuid);
  END IF;
  IF v_inviter IS NOT DISTINCT FROM v_patient AND v_patient IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: referral_self' USING ERRCODE = '22023';
  END IF;
  IF r.id IS NOT NULL AND EXISTS (SELECT 1 FROM public.promo_codes c WHERE c.tenant_id = a.tenant_id AND c.referral_id = r.id AND c.active) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: referral_thanked' USING ERRCODE = '55000';
  END IF;
  IF v_inviter IS DISTINCT FROM public.patient_canonical(a.tenant_id, r.inviter_id) AND v_inviter IS NOT NULL AND v_patient IS NOT NULL AND public.patient_first_paid_visit(a.tenant_id, v_patient) IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: referral_not_new' USING ERRCODE = '55000';
  END IF;
  IF r.id IS NOT NULL THEN
    IF v_inviter = public.patient_canonical(a.tenant_id, r.inviter_id) AND v_know = r.may_know THEN
      RETURN r.id;
    END IF;
    UPDATE public.patient_referrals SET state = 'superseded', superseded_at = clock_timestamp() WHERE tenant_id = r.tenant_id AND id = r.id;
  END IF;
  IF v_inviter IS NULL THEN
    IF r.id IS NOT NULL THEN
      PERFORM public.audit_append('settings_change', 'patient_referral', r.id, 'success', 'referral_removed');
    END IF;
    RETURN r.id;
  END IF;
  INSERT INTO public.patient_referrals (tenant_id, branch_id, patient_id, lead_id, inviter_id, may_know, recorded_by, recorded_as, command_key)
  VALUES (a.tenant_id, a.branch_id, CASE WHEN l.id IS NULL THEN v_patient END, l.id, v_inviter, v_know, a.staff_id, a.role, p_key) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'patient_referral', v_id, 'success', 'referral_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.referral_record(text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.referral_record(text, jsonb) TO clinic_app;--> statement-breakpoint


-- Who brought this patient or lead; null: nobody written down.
CREATE FUNCTION public.referral_of(p_patient uuid, p_lead uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  l public.leads;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','manager','fo_cashier','central_cs','bc') OR a.role = 'bc' AND p_lead IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read a referral' USING ERRCODE = '42501';
  END IF;
  IF p_lead IS NOT NULL THEN
    SELECT * INTO l FROM public.leads x WHERE x.tenant_id = a.tenant_id AND x.id = p_lead;
    IF l.id IS NULL OR a.role NOT IN ('central_cs','bc','manager') OR a.branch_id IS NOT NULL AND l.branch_id IS NOT NULL AND l.branch_id <> a.branch_id THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: lead not found' USING ERRCODE = 'P0002';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN (SELECT jsonb_build_object('id', r.id, 'inviter_id', x.id, 'name', x.full_name, 'mrn', x.mrn, 'may_know', r.may_know, 'recorded_at', r.recorded_at)
            FROM public.patient_referrals r JOIN public.patients x ON x.tenant_id = r.tenant_id AND x.id = public.patient_canonical(r.tenant_id, r.inviter_id)
           WHERE r.tenant_id = a.tenant_id AND r.state = 'active' AND (CASE WHEN p_lead IS NOT NULL THEN r.lead_id = p_lead ELSE public.referral_patient(r) = public.patient_canonical(a.tenant_id, p_patient) END)
           ORDER BY (r.patient_id IS NULL), r.recorded_at DESC LIMIT 1);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.referral_of(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.referral_of(uuid, uuid) TO clinic_app;--> statement-breakpoint


-- Laporan Atribusi: how many new patients were brought in a period, and how many of them paid a visit since. No names.
CREATE FUNCTION public.referral_counts(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','marketing'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN (SELECT jsonb_build_object('brought', count(DISTINCT coalesce(x.patient, x.lead_id)), 'paid', count(DISTINCT x.patient) FILTER (WHERE public.patient_first_paid_visit(a.tenant_id, x.patient) IS NOT NULL))
            FROM (SELECT public.referral_patient(r) AS patient, r.lead_id FROM public.patient_referrals r
                   WHERE r.tenant_id = a.tenant_id AND r.state = 'active' AND (a.branch_id IS NULL OR r.branch_id = a.branch_id)
                     AND public.tax_local_date(a.tenant_id, r.recorded_at, r.branch_id) BETWEEN p_from AND p_to) x);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.referral_counts(date, date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.referral_counts(date, date, uuid) TO clinic_app;--> statement-breakpoint


-- ── 4. The voucher: given, taken back, listed. ──
CREATE FUNCTION public.voucher_give(p_key text, p_patient uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  c public.promo_codes;
  r public.patient_referrals;
  v_patient uuid;
  v_branches uuid[];
  v_amount bigint;
  v_min bigint;
  v_cap smallint;
  v_set jsonb := public.setting_value_at('SET-12', NULL, clock_timestamp());
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
  v_to date;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not give a voucher' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('cashier') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the cashier is not available now' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.promo_codes x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF c.id IS NOT NULL THEN
    RETURN jsonb_build_object('voucher_id', c.id, 'code', c.code);
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,120}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'amount' - 'reason' - 'note' - 'valid_to' - 'branch_ids' - 'min_spend' - 'referral_id' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^\d{1,13}$'
     OR coalesce(jsonb_typeof(p -> 'min_spend'), 'null') <> 'null' AND (jsonb_typeof(p -> 'min_spend') <> 'number' OR (p ->> 'min_spend') !~ '^\d{1,13}$')
     OR coalesce(p ->> 'valid_to', '') !~ '^\d{4}-\d{2}-\d{2}$' OR coalesce(jsonb_typeof(p -> 'branch_ids'), 'array') <> 'array'
     OR coalesce(p ->> 'referral_id', '00000000-0000-0000-0000-000000000000') !~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(p -> 'branch_ids', '[]'::jsonb)) x WHERE x !~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher' USING ERRCODE = '22023';
  END IF;
  v_amount := (p ->> 'amount')::bigint;
  v_min := (p ->> 'min_spend')::bigint;
  BEGIN
    v_to := (p ->> 'valid_to')::date;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher_date' USING ERRCODE = '22023';
  END;
  IF v_to NOT BETWEEN v_today AND v_today + 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher_date' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p ->> 'reason', '') NOT IN ('maaf','ulang_tahun','terima_kasih','ajak_teman','lain') OR p ->> 'reason' = 'lain' AND length(btrim(coalesce(p ->> 'note', ''))) < 3 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher_reason' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_patient := public.patient_canonical(a.tenant_id, p_patient);
  v_branches := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(p -> 'branch_ids', '[]'::jsonb)) x);
  IF EXISTS (SELECT 1 FROM unnest(v_branches) x WHERE NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = x)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  -- rule 39 holds when it is given too: a manager gives within SET-12 and at the own branch; above it the owner gives
  IF a.role = 'manager' THEN
    v_cap := least(coalesce((v_set ->> 'manajer_persen')::int, 10), 100);
    IF v_cap < 1 OR v_amount > coalesce((v_set ->> 'manajer_rupiah')::bigint, 500000) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: voucher_limit' USING ERRCODE = '42501';
    END IF;
    v_branches := ARRAY[a.branch_id];
  END IF;
  IF (p ->> 'reason' = 'ajak_teman') IS DISTINCT FROM (p ->> 'referral_id' IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher_reason' USING ERRCODE = '22023';
  END IF;
  IF p ->> 'referral_id' IS NOT NULL THEN
    SELECT * INTO r FROM public.patient_referrals x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'referral_id')::uuid AND x.state = 'active' FOR UPDATE;
    IF r.id IS NULL OR public.patient_canonical(a.tenant_id, r.inviter_id) <> v_patient THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: referral not found' USING ERRCODE = 'P0002';
    END IF;
    IF NOT r.may_know OR public.patient_first_paid_visit(a.tenant_id, public.referral_patient(r)) IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: referral_not_ready' USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM public.promo_codes x WHERE x.tenant_id = a.tenant_id AND x.referral_id = r.id AND x.active) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: referral_thanked' USING ERRCODE = '55000';
    END IF;
  END IF;
  BEGIN
    INSERT INTO public.promo_codes (tenant_id, code, quota, command_key, created_by, created_as, patient_id, voucher_reason, voucher_note, referral_id)
    VALUES (a.tenant_id, 'VCR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)), 1, p_key, a.staff_id, a.role, v_patient, p ->> 'reason', NULLIF(btrim(coalesce(p ->> 'note', '')), ''), r.id)
    RETURNING * INTO c;
    INSERT INTO public.promo_code_versions (tenant_id, promo_id, version, valid_from, valid_to, discount_kind, discount_value, item_ids, branch_ids, min_spend, cap_pct, command_key, created_by, created_as)
    VALUES (a.tenant_id, c.id, 1, v_today, v_to, 'rupiah', v_amount, '{}', v_branches, v_min, v_cap, p_key || ':v1', a.staff_id, a.role);
  EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'patient_voucher', c.id, 'success', 'voucher_given');
  RETURN jsonb_build_object('voucher_id', c.id, 'code', c.code);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.voucher_give(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.voucher_give(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint


-- An unused voucher given by mistake. The manager takes back what a manager gave; the owner takes back any.
CREATE FUNCTION public.voucher_withdraw(p_voucher uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  c public.promo_codes;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not take back a voucher' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.promo_codes x WHERE x.tenant_id = a.tenant_id AND x.id = p_voucher AND x.patient_id IS NOT NULL FOR UPDATE;
  IF c.id IS NULL OR a.role = 'manager' AND NOT EXISTS (SELECT 1 FROM public.promo_code_versions v WHERE v.tenant_id = c.tenant_id AND v.promo_id = c.id AND a.branch_id = ANY (v.branch_ids)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: voucher not found' USING ERRCODE = 'P0002';
  END IF;
  IF a.role = 'manager' AND c.created_as <> 'manager' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: voucher_of_owner' USING ERRCODE = '42501';
  END IF;
  IF c.used > 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: voucher_used' USING ERRCODE = '55000';
  END IF;
  IF c.active THEN
    UPDATE public.promo_codes SET active = false WHERE tenant_id = c.tenant_id AND id = c.id;
    PERFORM public.audit_append('settings_change', 'patient_voucher', c.id, 'success', 'voucher_withdrawn');
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.voucher_withdraw(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.voucher_withdraw(uuid) TO clinic_app;--> statement-breakpoint


-- The vouchers of one patient, what the reader may give, and (owner, manager) the friends who may be thanked for: they agreed and paid a visit.
CREATE FUNCTION public.patient_vouchers(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_patient uuid;
  v_set jsonb := public.setting_value_at('SET-12', NULL, clock_timestamp());
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','manager','fo_cashier','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read vouchers' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_patient := public.patient_canonical(a.tenant_id, p_patient);
  RETURN jsonb_build_object('can_give', a.role IN ('owner','manager'), 'today', v_today,
    'limit', CASE WHEN a.role = 'manager' THEN jsonb_build_object('rupiah', coalesce((v_set ->> 'manajer_rupiah')::bigint, 500000), 'percent', coalesce((v_set ->> 'manajer_persen')::int, 10)) END,
    -- a text may only be sent to who agreed to promo messages; otherwise it is printed at the counter
    'may_send', public.promo_allowed(a.tenant_id, v_patient),
    'branches', CASE WHEN a.role = 'owner' THEN (SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id) FROM public.branches b WHERE b.tenant_id = a.tenant_id) ELSE '[]'::jsonb END,
    'friends', CASE WHEN a.role IN ('owner','manager') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('referral_id', r.id, 'name', f.full_name, 'mrn', f.mrn) ORDER BY r.recorded_at, r.id)
        FROM public.patient_referrals r JOIN public.patients f ON f.tenant_id = r.tenant_id AND f.id = public.referral_patient(r)
       WHERE r.tenant_id = a.tenant_id AND r.state = 'active' AND r.may_know AND r.inviter_id = ANY (public.patient_cluster(a.tenant_id, v_patient))
         AND public.patient_first_paid_visit(r.tenant_id, f.id) IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.promo_codes c WHERE c.tenant_id = r.tenant_id AND c.referral_id = r.id AND c.active)), '[]'::jsonb) ELSE '[]'::jsonb END,
    'vouchers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'amount', v.discount_value, 'cap_pct', v.cap_pct, 'min_spend', v.min_spend, 'valid_to', v.valid_to,
          'reason', public.voucher_reason_text(c.voucher_reason, c.voucher_note), 'given_by', s.display_name, 'given_at', c.created_at,
          'branches', coalesce((SELECT jsonb_agg(b.name ORDER BY b.name) FROM public.branches b WHERE b.tenant_id = v.tenant_id AND b.id = ANY (v.branch_ids)), '[]'::jsonb),
          'state', CASE WHEN c.used > 0 THEN 'used' WHEN NOT c.active THEN 'withdrawn' WHEN v.valid_to < v_today THEN 'expired' ELSE 'active' END,
          'can_withdraw', c.used = 0 AND c.active AND (a.role = 'owner' OR a.role = 'manager' AND c.created_as = 'manager' AND a.branch_id = ANY (v.branch_ids))) ORDER BY c.created_at DESC, c.id DESC)
        FROM public.promo_codes c JOIN public.promo_code_versions v ON v.tenant_id = c.tenant_id AND v.promo_id = c.id JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.created_by
       WHERE c.tenant_id = a.tenant_id AND c.patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient))), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_vouchers(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_vouchers(uuid) TO clinic_app;
