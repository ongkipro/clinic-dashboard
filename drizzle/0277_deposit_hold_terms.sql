-- deposit_hold_terms: b-cash-5 (P08, rulebook DEPOSIT-06, 10 to 12, 15 to 18 and 21; PR-22, PR-83; SET-10, SET-15, SET-17). REVIEW_REQUIRED (money).
-- A booking DP for real patients stays off until the owner records the lawyer's answer; the terms are stored at the booking and at the receipt and the milder
-- one binds; an online booking is held until the earlier of 24 hours or 2 hours before the start; a late patient keeps booking and DP; DP by manual QRIS.
-- Expand-only: a DP taken before this migration keeps the rule it was taken under.

CREATE TABLE "deposit_legal_approvals" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"approved_on" date NOT NULL,
	"lawyer" text NOT NULL,
	"reference" text,
	"terms_version" smallint NOT NULL,
	"terms_text" text NOT NULL,
	"forfeits" boolean NOT NULL,
	"max_amount" bigint NOT NULL,
	"command_key" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_as" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "deposit_legal_approvals_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "deposit_legal_approvals_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "deposit_legal_approvals_check" CHECK ("deposit_legal_approvals"."kind" in ('approved','withdrawn') and length(btrim("deposit_legal_approvals"."lawyer")) between 3 and 120
      and ("deposit_legal_approvals"."reference" is null or length(btrim("deposit_legal_approvals"."reference")) between 3 and 120) and "deposit_legal_approvals"."terms_version" >= 1
      and length("deposit_legal_approvals"."terms_text") between 20 and 4000 and "deposit_legal_approvals"."max_amount" between 1 and 1000000000000
      and "deposit_legal_approvals"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "deposit_legal_approvals"."recorded_as" = 'owner')
);--> statement-breakpoint
ALTER TABLE "deposit_legal_approvals" ADD CONSTRAINT "deposit_legal_approvals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_legal_approvals" ADD CONSTRAINT "deposit_legal_approvals_recorded_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.deposit_legal_approvals ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY deposit_legal_approvals_read ON public.deposit_legal_approvals FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner']));--> statement-breakpoint
CREATE POLICY deposit_legal_approvals_operator_read ON public.deposit_legal_approvals FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.deposit_legal_approvals', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.deposit_legal_approvals TO clinic_app, clinic_operator;--> statement-breakpoint
CREATE TRIGGER deposit_legal_approvals_no_truncate BEFORE TRUNCATE ON public.deposit_legal_approvals FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.deposit_legal_approvals ENABLE ALWAYS TRIGGER deposit_legal_approvals_no_truncate;--> statement-breakpoint
CREATE TRIGGER deposit_legal_approvals_immutable BEFORE UPDATE OR DELETE ON public.deposit_legal_approvals FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.deposit_legal_approvals ENABLE ALWAYS TRIGGER deposit_legal_approvals_immutable;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.deposit_legal_approvals', 'tenant-ledger', 'cashier', '{owner}', 'deposit_legal_record (src/modules/cashier/deposits/terms.ts)', 'tenant-wide');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.deposit_legal_approvals', 'config');--> statement-breakpoint
CREATE TABLE "appointment_deposit_terms" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"appointment_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"required" boolean NOT NULL,
	"amount" bigint NOT NULL,
	"cutoff_hours" smallint NOT NULL,
	"forfeits" boolean NOT NULL,
	"terms_version" smallint NOT NULL,
	"body" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "appointment_deposit_terms_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "appointment_deposit_terms_stage_key" UNIQUE("tenant_id","appointment_id","stage"),
	CONSTRAINT "appointment_deposit_terms_check" CHECK ("appointment_deposit_terms"."stage" in ('booking','receipt') and "appointment_deposit_terms"."amount" between 1 and 1000000000000
      and "appointment_deposit_terms"."cutoff_hours" between 0 and 72 and "appointment_deposit_terms"."terms_version" >= 1 and length("appointment_deposit_terms"."body") between 20 and 4000)
);--> statement-breakpoint
ALTER TABLE "appointment_deposit_terms" ADD CONSTRAINT "appointment_deposit_terms_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_deposit_terms" ADD CONSTRAINT "appointment_deposit_terms_appointment_fk" FOREIGN KEY ("tenant_id","branch_id","appointment_id") REFERENCES "public"."appointments"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.appointment_deposit_terms ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY appointment_deposit_terms_read ON public.appointment_deposit_terms FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.deposit_readable(tenant_id, branch_id));--> statement-breakpoint
CREATE POLICY appointment_deposit_terms_operator_read ON public.appointment_deposit_terms FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.appointment_deposit_terms', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.appointment_deposit_terms TO clinic_app, clinic_operator;--> statement-breakpoint
CREATE TRIGGER appointment_deposit_terms_no_truncate BEFORE TRUNCATE ON public.appointment_deposit_terms FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.appointment_deposit_terms ENABLE ALWAYS TRIGGER appointment_deposit_terms_no_truncate;--> statement-breakpoint
CREATE TRIGGER appointment_deposit_terms_immutable BEFORE UPDATE OR DELETE ON public.appointment_deposit_terms FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.appointment_deposit_terms ENABLE ALWAYS TRIGGER appointment_deposit_terms_immutable;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.appointment_deposit_terms', 'tenant-ledger', 'cashier', '{owner,finance,auditor,manager,fo_cashier}', 'appointments insert trigger; deposit_receive', 'the appointment''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.appointment_deposit_terms', 'personal');--> statement-breakpoint
CREATE TABLE "appointment_late_notes" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"appointment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"expected_at" timestamp with time zone,
	"recorded_by" uuid NOT NULL,
	"recorded_as" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "appointment_late_notes_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "appointment_late_notes_check" CHECK ("appointment_late_notes"."kind" in ('released','expected','no_room') and ("appointment_late_notes"."kind" = 'expected') = ("appointment_late_notes"."expected_at" is not null))
);--> statement-breakpoint
ALTER TABLE "appointment_late_notes" ADD CONSTRAINT "appointment_late_notes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_late_notes" ADD CONSTRAINT "appointment_late_notes_appointment_fk" FOREIGN KEY ("tenant_id","branch_id","appointment_id") REFERENCES "public"."appointments"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointment_late_notes" ADD CONSTRAINT "appointment_late_notes_recorded_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "appointment_late_notes_appointment_idx" ON "appointment_late_notes" USING btree ("tenant_id","appointment_id","recorded_at");--> statement-breakpoint
ALTER TABLE public.appointment_late_notes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY appointment_late_notes_read ON public.appointment_late_notes FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc','doctor','nurse','therapist']) AND public.app_branch_allowed(branch_id));--> statement-breakpoint
CREATE POLICY appointment_late_notes_operator_read ON public.appointment_late_notes FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.appointment_late_notes', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.appointment_late_notes TO clinic_app, clinic_operator;--> statement-breakpoint
CREATE TRIGGER appointment_late_notes_no_truncate BEFORE TRUNCATE ON public.appointment_late_notes FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.appointment_late_notes ENABLE ALWAYS TRIGGER appointment_late_notes_no_truncate;--> statement-breakpoint
CREATE TRIGGER appointment_late_notes_immutable BEFORE UPDATE OR DELETE ON public.appointment_late_notes FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.appointment_late_notes ENABLE ALWAYS TRIGGER appointment_late_notes_immutable;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.appointment_late_notes', 'tenant-ledger', 'scheduling', '{owner,admin_pusat,manager,fo_cashier,central_cs,bc,doctor,nurse,therapist}', 'late patient definers (src/modules/scheduling/late.ts)', 'the appointment''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.appointment_late_notes', 'personal');--> statement-breakpoint
CREATE TABLE "booking_hold_notes" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"appointment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"sent_at" timestamp with time zone,
	"amount" bigint,
	"reference" text,
	"outcome" text,
	"reason" text,
	"new_appointment_id" uuid,
	"recorded_by" uuid NOT NULL,
	"recorded_as" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "booking_hold_notes_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "booking_hold_notes_check" CHECK ("booking_hold_notes"."kind" in ('proof','ended','waived','rebooked','late_money')
      and ("booking_hold_notes"."kind" = 'late_money') = ("booking_hold_notes"."amount" is not null and "booking_hold_notes"."outcome" is not null)
      and ("booking_hold_notes"."amount" is null or "booking_hold_notes"."amount" between 1 and 1000000000000)
      and ("booking_hold_notes"."outcome" is null or "booking_hold_notes"."outcome" in ('same_time','other_time','balance','refund'))
      and ("booking_hold_notes"."kind" in ('proof','late_money')) = ("booking_hold_notes"."reference" is not null and "booking_hold_notes"."sent_at" is not null)
      and ("booking_hold_notes"."reference" is null or "booking_hold_notes"."reference" ~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$')
      and ("booking_hold_notes"."kind" in ('ended','waived')) = ("booking_hold_notes"."reason" is not null) and ("booking_hold_notes"."reason" is null or length(btrim("booking_hold_notes"."reason")) between 3 and 300)
      and ("booking_hold_notes"."kind" = 'rebooked') = ("booking_hold_notes"."new_appointment_id" is not null))
);--> statement-breakpoint
ALTER TABLE "booking_hold_notes" ADD CONSTRAINT "booking_hold_notes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_hold_notes" ADD CONSTRAINT "booking_hold_notes_appointment_fk" FOREIGN KEY ("tenant_id","branch_id","appointment_id") REFERENCES "public"."appointments"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_hold_notes" ADD CONSTRAINT "booking_hold_notes_new_appointment_fk" FOREIGN KEY ("tenant_id","branch_id","new_appointment_id") REFERENCES "public"."appointments"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_hold_notes" ADD CONSTRAINT "booking_hold_notes_recorded_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "booking_hold_notes_once_key" ON "booking_hold_notes" USING btree ("tenant_id","appointment_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "booking_hold_notes_late_reference_key" ON "booking_hold_notes" USING btree ("tenant_id",upper("reference")) WHERE "booking_hold_notes"."kind" = 'late_money';--> statement-breakpoint
ALTER TABLE public.booking_hold_notes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY booking_hold_notes_read ON public.booking_hold_notes FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) AND public.app_branch_allowed(branch_id));--> statement-breakpoint
CREATE POLICY booking_hold_notes_operator_read ON public.booking_hold_notes FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.booking_hold_notes', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.booking_hold_notes TO clinic_app, clinic_operator;--> statement-breakpoint
CREATE TRIGGER booking_hold_notes_no_truncate BEFORE TRUNCATE ON public.booking_hold_notes FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.booking_hold_notes ENABLE ALWAYS TRIGGER booking_hold_notes_no_truncate;--> statement-breakpoint
CREATE TRIGGER booking_hold_notes_immutable BEFORE UPDATE OR DELETE ON public.booking_hold_notes FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.booking_hold_notes ENABLE ALWAYS TRIGGER booking_hold_notes_immutable;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.booking_hold_notes', 'tenant-ledger', 'scheduling', '{owner,admin_pusat,manager,fo_cashier,central_cs}', 'hold definers (src/modules/scheduling/holds.ts)', 'the appointment''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.booking_hold_notes', 'personal');--> statement-breakpoint
ALTER TABLE "booking_deposits" ADD COLUMN "forfeits" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD COLUMN "booking_dp_new_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_versions" ADD CONSTRAINT "catalog_versions_dp_new_only_check" CHECK (not "catalog_versions"."booking_dp_new_only" or "catalog_versions"."booking_dp_enabled");--> statement-breakpoint
ALTER TABLE "booking_deposits" DROP CONSTRAINT "booking_deposits_check";--> statement-breakpoint
-- 0262 check with the manual QRIS (DEPOSIT-21)
ALTER TABLE public.booking_deposits ADD CONSTRAINT booking_deposits_check CHECK ((((amount >= 1) AND (amount <= '1000000000000'::bigint)) AND (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$'::text) AND (method = ANY (ARRAY['cash'::text, 'edc'::text, 'transfer'::text, 'balance'::text, 'qris_manual'::text])) AND (state = ANY (ARRAY['held'::text, 'applied'::text, 'moved_to_balance'::text, 'forfeited'::text, 'refunded'::text, 'opening_reversed'::text])) AND (tax_category = ANY (ARRAY['exempt_medical'::text, 'taxable_service'::text, 'taxable_goods'::text, 'non_object'::text])) AND (vat_base >= 0) AND (vat_amount >= 0) AND ((vat_base + vat_amount) = amount) AND (is_pkp_at_receipt OR (vat_amount = 0)) AND ((vat_recognised_amount >= 0) AND (vat_recognised_amount <= vat_amount)) AND ((cutoff_hours >= 0) AND (cutoff_hours <= 72)) AND (received_as = ANY (ARRAY['owner'::text, 'manager'::text, 'fo_cashier'::text, 'finance'::text])) AND ((state = 'held'::text) = (decided_at IS NULL)) AND ((state = 'held'::text) = (decided_by IS NULL)) AND ((state = 'applied'::text) = (applied_line_id IS NOT NULL)) AND ((state = 'refunded'::text) = (refund_method IS NOT NULL)) AND ((refund_method IS NULL) OR (refund_method = ANY (ARRAY['cash'::text, 'edc'::text, 'transfer'::text]))) AND ((refund_details IS NULL) OR ((refund_method = ANY (ARRAY['edc'::text, 'transfer'::text])) AND (jsonb_typeof(refund_details) = 'object'::text))) AND ((state = 'held'::text) OR (decision_code ~ '^[a-z][a-z_]{2,40}$'::text)) AND ((decided_as IS NULL) OR (decided_as = ANY (ARRAY['owner'::text, 'admin_pusat'::text, 'manager'::text, 'fo_cashier'::text, 'central_cs'::text, 'finance'::text, 'doctor'::text]))) AND (((NOT is_opening) AND (appointment_id IS NOT NULL) AND (catalog_version_id IS NOT NULL) AND (receipt_id IS NOT NULL) AND (opening_batch_id IS NULL) AND (state <> 'opening_reversed'::text)) OR (is_opening AND (receipt_id IS NULL) AND (opening_batch_id IS NOT NULL)))));--> statement-breakpoint
-- The draft of DEPOSIT-16. A lawyer reads this text; another wording is another version (and needs a new answer of the lawyer).
CREATE FUNCTION public.deposit_terms_version() RETURNS smallint LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT 1::smallint $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_terms_version() FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.deposit_terms_template(p_forfeits boolean) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'Uang muka (DP) Rp{jumlah} adalah bagian dari harga layanan, bukan biaya tambahan. Saat Anda datang, DP dipakai untuk layanan yang dipesan; bila tidak terpakai, DP masuk ke saldo Anda. '
      || 'Bila Anda mengubah atau membatalkan jadwal paling lambat {jam} jam sebelumnya, DP masuk ke saldo Anda. Saldo tidak kedaluwarsa, dapat dipakai untuk layanan atau produk klinik, dan dapat diminta kembali sebagai uang dengan persetujuan klinik. '
      || 'Bila klinik membatalkan atau memindahkan jadwal, bila dokter menunda tindakan, atau bila Anda tidak jadi setelah penjelasan dokter, Anda memilih: saldo untuk tanggal baru, atau uang kembali paling lama 7 hari sejak Anda memintanya. '
      || CASE WHEN p_forfeits THEN 'Bila Anda mengubah atau membatalkan jadwal kurang dari {jam} jam sebelumnya, atau tidak datang tanpa kabar, DP menjadi hak klinik. ' ELSE '' END
      || 'Hubungi {kontak}.'
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_terms_template(boolean) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.deposit_terms_text(p_amount text, p_cutoff smallint, p_forfeits boolean, p_contact text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT replace(replace(replace(CASE WHEN p_cutoff = 0 THEN replace(t, 'paling lambat {jam} jam sebelumnya', 'sebelum jam janji') ELSE t END, '{jumlah}', p_amount), '{jam}', p_cutoff::text), '{kontak}', p_contact)
    FROM public.deposit_terms_template(p_forfeits AND p_cutoff > 0) t
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_terms_text(text, smallint, boolean, text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.deposit_contact(b public.branches) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT b.name || coalesce(' lewat WhatsApp ' || b.whatsapp_number, '') $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_contact(public.branches) FROM PUBLIC;--> statement-breakpoint
-- The answer of the lawyer that counts now: the newest row, when it approves the present text.
CREATE FUNCTION public.deposit_approval(p_tenant uuid) RETURNS public.deposit_legal_approvals
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT l.* FROM public.deposit_legal_approvals l
   WHERE l.tenant_id = p_tenant AND l.id = (SELECT n.id FROM public.deposit_legal_approvals n WHERE n.tenant_id = p_tenant ORDER BY n.recorded_at DESC, n.id DESC LIMIT 1)
     AND l.kind = 'approved' AND l.terms_version = public.deposit_terms_version()
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_approval(uuid) FROM PUBLIC;--> statement-breakpoint
-- A copy with synthetic data (local, staging, demo; the stamp of the database, never the caller) may practise without the lawyer. No stamp is production.
CREATE FUNCTION public.deposit_practice() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.platform_environment e WHERE e.id = 1 AND e.deploy_env IN ('local','staging','demo'))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_practice() FROM PUBLIC;--> statement-breakpoint
-- May a DP of this amount be asked at all: practice data, or an amount the lawyer's answer covers.
CREATE FUNCTION public.deposit_covered(p_tenant uuid, p_amount bigint) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(p_amount <= (public.deposit_approval(p_tenant)).max_amount, public.deposit_practice())
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_covered(uuid, bigint) FROM PUBLIC;--> statement-breakpoint
-- Does a late change or a no-show without notice cost the DP: what the lawyer approved; practice data without an answer keeps the present rule.
CREATE FUNCTION public.deposit_may_forfeit(p_tenant uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT coalesce((public.deposit_approval(p_tenant)).forfeits, true) $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_may_forfeit(uuid) FROM PUBLIC;--> statement-breakpoint
-- DEPOSIT-10: new = never checked in at any branch. A person from the old system or from a merge is not new.
CREATE FUNCTION public.patient_is_new(p_tenant uuid, p_patient uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT cardinality(c.ids) = 1 AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = p_tenant AND v.patient_id = ANY (c.ids))
     AND NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = ANY (c.ids) AND p.opening_batch_id IS NOT NULL)
    FROM (SELECT public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)) AS ids) c
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_is_new(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- Does this service ask its DP of this patient.
CREATE FUNCTION public.deposit_due(v public.catalog_versions, p_patient uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT v.booking_dp_enabled AND (NOT v.booking_dp_new_only OR public.patient_is_new(v.tenant_id, p_patient))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_due(public.catalog_versions, uuid) FROM PUBLIC;--> statement-breakpoint
-- deposit_setting: 0093 body; 5 (DEPOSIT-15): the switch does nothing for real patients until the lawyer has answered
CREATE OR REPLACE FUNCTION public.deposit_setting(p_branch uuid, p_at timestamptz, OUT enabled boolean, OUT cutoff_hours smallint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((s ->> 'dp_booking')::boolean, false) AND (public.deposit_practice() OR (public.deposit_approval(public.app_tenant_id())).id IS NOT NULL), coalesce((s ->> 'batas_ubah')::smallint, 24::smallint)
    FROM (SELECT public.setting_value_at('SET-10', p_branch, p_at) AS s) x
$$;--> statement-breakpoint
-- SET-10 cannot be switched on for real patients before the answer is recorded; the reader above refuses it as well.
CREATE FUNCTION public.setting_versions_deposit_lock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.key = 'SET-10' AND NEW.value -> 'dp_booking' = 'true'::jsonb AND NOT public.deposit_practice() AND (public.deposit_approval(NEW.tenant_id)).id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: deposit_terms' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.setting_versions_deposit_lock() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER setting_versions_deposit_lock BEFORE INSERT ON public.setting_versions FOR EACH ROW EXECUTE FUNCTION public.setting_versions_deposit_lock();--> statement-breakpoint
ALTER TABLE public.setting_versions ENABLE ALWAYS TRIGGER setting_versions_deposit_lock;--> statement-breakpoint
CREATE FUNCTION public.deposit_legal_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
  x public.deposit_legal_approvals;
  s jsonb;
BEGIN
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner' USING ERRCODE = '42501';
  END IF;
  x := public.deposit_approval(a.tenant_id);
  s := public.setting_value_at('SET-10', NULL, clock_timestamp());
  RETURN jsonb_build_object('version', public.deposit_terms_version(), 'practice', public.deposit_practice(), 'approved', x.id IS NOT NULL, 'forfeits', x.forfeits, 'max_amount', x.max_amount,
    'switched_on', coalesce((s ->> 'dp_booking')::boolean, false), 'cutoff_hours', coalesce((s ->> 'batas_ubah')::integer, 24),
    'plain', public.deposit_terms_template(false), 'forfeit', public.deposit_terms_template(true),
    'highest_dp', (SELECT max(v.booking_dp_amount) FROM public.catalog_versions v WHERE v.tenant_id = a.tenant_id AND v.state = 'active' AND v.booking_dp_enabled),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'approved_on', l.approved_on, 'lawyer', l.lawyer, 'reference', l.reference, 'terms_version', l.terms_version,
                           'forfeits', l.forfeits, 'max_amount', l.max_amount, 'at', l.recorded_at, 'by', st.display_name) ORDER BY l.recorded_at DESC, l.id DESC)
                           FROM public.deposit_legal_approvals l JOIN public.staff st ON st.tenant_id = l.tenant_id AND st.id = l.recorded_by WHERE l.tenant_id = a.tenant_id), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_legal_get() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.deposit_legal_get() TO clinic_app;--> statement-breakpoint
-- The owner records what the lawyer answered (or that the answer no longer holds). A record: nothing is switched on here.
CREATE FUNCTION public.deposit_legal_record(p_key text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  cur public.deposit_legal_approvals;
  v_id uuid;
  v_on date;
BEGIN
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'kind' - 'approved_on' - 'lawyer' - 'reference' - 'terms_version' - 'forfeits' - 'max_amount' <> '{}'::jsonb
     OR coalesce(p ->> 'kind', '') NOT IN ('approved','withdrawn') OR coalesce(p ->> 'approved_on', '') !~ '^\d{4}-\d{2}-\d{2}$'
     OR length(btrim(coalesce(p ->> 'lawyer', ''))) NOT BETWEEN 3 AND 120 OR p ->> 'reference' IS NOT NULL AND length(btrim(p ->> 'reference')) NOT BETWEEN 3 AND 120 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: approval' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_on := (p ->> 'approved_on')::date;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: approved_on' USING ERRCODE = '22023';
  END;
  IF v_on > (clock_timestamp() AT TIME ZONE 'Asia/Jayapura')::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: approved_on' USING ERRCODE = '22023';
  END IF;
  cur := public.deposit_approval(a.tenant_id);
  IF p ->> 'kind' = 'approved' THEN
    IF jsonb_typeof(p -> 'forfeits') IS DISTINCT FROM 'boolean' OR jsonb_typeof(p -> 'max_amount') IS DISTINCT FROM 'number' OR (p ->> 'max_amount') !~ '^[1-9]\d{0,11}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: approval' USING ERRCODE = '22023';
    END IF;
    IF (p ->> 'terms_version') IS DISTINCT FROM public.deposit_terms_version()::text THEN -- the page showed an older text
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: terms_changed' USING ERRCODE = '55000';
    END IF;
  ELSIF cur.id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_approved' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.deposit_legal_approvals (tenant_id, kind, approved_on, lawyer, reference, terms_version, terms_text, forfeits, max_amount, command_key, recorded_by, recorded_as)
  VALUES (a.tenant_id, p ->> 'kind', v_on, btrim(p ->> 'lawyer'), NULLIF(btrim(p ->> 'reference'), ''), CASE WHEN p ->> 'kind' = 'approved' THEN public.deposit_terms_version() ELSE cur.terms_version END,
          CASE WHEN p ->> 'kind' = 'approved' THEN public.deposit_terms_template((p ->> 'forfeits')::boolean) ELSE cur.terms_text END,
          CASE WHEN p ->> 'kind' = 'approved' THEN (p ->> 'forfeits')::boolean ELSE cur.forfeits END, CASE WHEN p ->> 'kind' = 'approved' THEN (p ->> 'max_amount')::bigint ELSE cur.max_amount END,
          p_key, a.staff_id, a.role)
  RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'deposit_legal_approval', v_id, 'success', CASE WHEN p ->> 'kind' = 'approved' THEN 'deposit_terms_approved' ELSE 'deposit_terms_withdrawn' END);
  RETURN jsonb_build_object('id', v_id, 'kind', p ->> 'kind');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_legal_record(text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.deposit_legal_record(text, jsonb) TO clinic_app;--> statement-breakpoint
-- DEPOSIT-18: what the patient was told is stored with the booking, whoever makes it (online, counter, a new date).
CREATE FUNCTION public.appointments_deposit_terms() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v public.catalog_versions;
  b public.branches;
  s record;
  v_forfeits boolean;
BEGIN
  SELECT * INTO v FROM public.catalog_versions x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.catalog_version_id;
  IF NOT v.booking_dp_enabled THEN
    RETURN NULL;
  END IF;
  SELECT * INTO s FROM public.deposit_setting(NEW.branch_id, clock_timestamp());
  IF NOT s.enabled OR NOT public.deposit_covered(NEW.tenant_id, v.booking_dp_amount) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.branch_id;
  v_forfeits := s.cutoff_hours > 0 AND public.deposit_may_forfeit(NEW.tenant_id);
  INSERT INTO public.appointment_deposit_terms (tenant_id, branch_id, appointment_id, stage, required, amount, cutoff_hours, forfeits, terms_version, body)
  VALUES (NEW.tenant_id, NEW.branch_id, NEW.id, 'booking', public.deposit_due(v, NEW.patient_id), v.booking_dp_amount, s.cutoff_hours, v_forfeits, public.deposit_terms_version(),
          public.deposit_terms_text(replace(to_char(v.booking_dp_amount, 'FM999G999G999G999'), ',', '.'), s.cutoff_hours, v_forfeits, public.deposit_contact(b)));
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointments_deposit_terms() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER appointments_deposit_terms AFTER INSERT ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.appointments_deposit_terms();--> statement-breakpoint
ALTER TABLE public.appointments ENABLE ALWAYS TRIGGER appointments_deposit_terms;--> statement-breakpoint
-- Is a DP still asked for this booking: as stored when it was made, unless the front office waived it.
CREATE FUNCTION public.appointment_deposit_asked(ap public.appointments, v public.catalog_versions) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT v.booking_dp_enabled AND public.deposit_covered(ap.tenant_id, v.booking_dp_amount)
     AND coalesce((SELECT t.required FROM public.appointment_deposit_terms t WHERE t.tenant_id = ap.tenant_id AND t.appointment_id = ap.id AND t.stage = 'booking'), public.deposit_due(v, ap.patient_id))
     AND NOT EXISTS (SELECT 1 FROM public.booking_hold_notes n WHERE n.tenant_id = ap.tenant_id AND n.appointment_id = ap.id AND n.kind = 'waived')
     -- moved by the clinic: the new date needs no DP (rulebook 4)
     AND NOT EXISTS (SELECT 1 FROM public.appointments o WHERE o.tenant_id = ap.tenant_id AND o.branch_id = ap.branch_id AND o.rescheduled_to = ap.id AND o.state_reason IS NOT NULL)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_deposit_asked(public.appointments, public.catalog_versions) FROM PUBLIC;--> statement-breakpoint
-- deposit_receive: 0249 body with the terms, the manual QRIS and who pays (P08)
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
                           OR (p -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: deposit' USING ERRCODE = '22023';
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
            || E'\n' || CASE p ->> 'method' WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN 'EDC' WHEN 'balance' THEN 'Saldo pasien' WHEN 'qris_manual' THEN 'QRIS ' || (p #>> '{details,reference}') ELSE 'Transfer' END || ' Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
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
-- payments_guard: 0249 body: a DP by manual QRIS
CREATE OR REPLACE FUNCTION public.payments_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.payment_charges;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  IF (NEW.method IN ('qris','va','payment_link')) <> (NEW.charge_id IS NOT NULL) OR NEW.webhook_event_id IS NOT NULL AND NEW.charge_id IS NULL THEN
    RAISE EXCEPTION 'a port payment names its charge; no other does' USING ERRCODE = '42501';
  END IF;
  IF NEW.method = 'balance' AND (NEW.patient_id IS NULL OR NEW.is_simulated) THEN
    RAISE EXCEPTION 'a balance payment has a patient and is never simulated' USING ERRCODE = '42501';
  END IF;
  IF NEW.charge_id IS NOT NULL THEN
    SELECT * INTO c FROM public.payment_charges x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.charge_id;
    IF c.id IS NULL OR c.invoice_id <> NEW.invoice_id OR c.channel <> NEW.method
       OR (c.provider, c.provider_account, c.environment, c.is_simulated) IS DISTINCT FROM (NEW.provider, NEW.provider_account, NEW.environment, NEW.is_simulated) THEN
      RAISE EXCEPTION 'a port payment copies its charge' USING ERRCODE = '42501';
    END IF;
  END IF;
  -- T-076 (r3 3), T-077 (P1-3): a payment with no invoice is an Isi Saldo or a booking DP: cash, EDC or transfer, a patient, real, no
  -- charge, exactly one of its top-up or its deposit.
  IF NEW.invoice_id IS NULL THEN
    -- T-078 (r1 #3): exactly one of a top-up, a held deposit or a receivable collection (balance only for a collection).
    IF NEW.patient_id IS NULL OR NEW.is_simulated OR NEW.charge_id IS NOT NULL
       OR (NEW.method IN ('cash','edc','transfer') AND EXISTS (SELECT 1 FROM public.balance_top_ups u WHERE u.tenant_id = NEW.tenant_id AND u.receipt_id = NEW.receipt_id
                        AND u.branch_id = NEW.branch_id AND u.patient_id = NEW.patient_id AND u.amount = NEW.amount))::int
        + (NEW.method IN ('cash','edc','transfer','qris_manual','balance') AND EXISTS (SELECT 1 FROM public.booking_deposits u WHERE u.tenant_id = NEW.tenant_id AND u.receipt_id = NEW.receipt_id
                        AND u.branch_id = NEW.branch_id AND u.patient_id = NEW.patient_id AND u.amount = NEW.amount AND u.method = NEW.method AND u.state = 'held'))::int
        + (NEW.method IN ('cash','edc','transfer','balance') AND EXISTS (SELECT 1 FROM public.receivable_collections u JOIN public.receivables rc ON rc.tenant_id = u.tenant_id
                        AND rc.id = u.receivable_id WHERE u.tenant_id = NEW.tenant_id AND u.receipt_id = NEW.receipt_id AND u.branch_id = NEW.branch_id
                        AND public.patient_canonical(rc.tenant_id, rc.patient_id) = public.patient_canonical(NEW.tenant_id, NEW.patient_id)
                        AND u.amount = NEW.amount AND u.method = NEW.method))::int <> 1
       OR NOT EXISTS (SELECT 1 FROM public.receipts r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.receipt_id AND r.invoice_id IS NULL AND r.branch_id = NEW.branch_id
                        AND NOT r.is_simulated) THEN
      RAISE EXCEPTION 'a payment with no invoice is a balance top-up, a booking deposit or a receivable collection' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id
                   AND (i.state = 'issued' OR i.state = 'void' AND NEW.charge_id IS NOT NULL)
                   AND i.patient_id IS NOT DISTINCT FROM NEW.patient_id)
     OR NOT EXISTS (SELECT 1 FROM public.receipts r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.receipt_id AND r.invoice_id IS NOT DISTINCT FROM NEW.invoice_id AND r.branch_id = NEW.branch_id
                      AND r.is_simulated = NEW.is_simulated) THEN
    RAISE EXCEPTION 'a payment is for an issued invoice, its patient and its receipt' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- booking_deposits_guard: 0262 body; whether the DP can be lost never changes after the receipt
CREATE OR REPLACE FUNCTION public.booking_deposits_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'booking deposits are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.is_opening THEN
      IF NEW.state <> 'held' OR NEW.vat_amount <> 0 OR NEW.vat_recognised_amount <> 0
         OR NEW.opening_batch_id IS NULL OR NOT EXISTS (
           SELECT 1 FROM public.import_batches b
            WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.opening_batch_id AND b.state = 'applying'
         ) THEN
        RAISE EXCEPTION 'an opening deposit opens held inside an applying import batch' USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.state <> 'held' OR NEW.vat_recognised_amount <> NEW.vat_amount
       OR NOT EXISTS (SELECT 1 FROM public.receipts r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.receipt_id AND r.invoice_id IS NULL
                        AND r.branch_id = NEW.branch_id AND NOT r.is_simulated AND r.total = NEW.amount)
       OR NOT EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = NEW.tenant_id AND ap.id = NEW.appointment_id AND ap.branch_id = NEW.branch_id
                        AND ap.catalog_version_id = NEW.catalog_version_id AND public.patient_canonical(ap.tenant_id, ap.patient_id) = NEW.patient_id) THEN
      RAISE EXCEPTION 'a deposit is taken held, for its appointment, with its own receipt' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- P19: a merge undo gives it back to the second person, exactly as patient_merge_moves says
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id AND public.patient_merge_moved('booking_deposit', to_jsonb(OLD), to_jsonb(NEW)) THEN
    RETURN NEW;
  END IF;
  -- P07: the VAT of a forfeited DP leaves with its correction and comes back when the correction is taken back; nothing else changes
  IF OLD.state = 'forfeited' AND to_jsonb(NEW) - 'vat_recognised_amount' = to_jsonb(OLD) - 'vat_recognised_amount' AND EXISTS (
       SELECT 1 FROM public.deposit_corrections c WHERE c.tenant_id = OLD.tenant_id AND c.deposit_id = OLD.id
          AND (OLD.vat_recognised_amount, NEW.vat_recognised_amount) = (CASE WHEN c.reversed_at IS NULL THEN c.vat_amount ELSE 0 END, CASE WHEN c.reversed_at IS NULL THEN 0 ELSE c.vat_amount END)) THEN
    RETURN NEW;
  END IF;
  -- One-time appointment match for a held opening deposit (r4 P1 #1): verifies tenant, branch, patient, and active service catalog version,
  -- allowing NULL -> NOT NULL on (appointment_id, catalog_version_id) while every other column stays immutable.
  IF OLD.is_opening AND OLD.state = 'held' AND NEW.state = 'held'
     AND OLD.appointment_id IS NULL AND OLD.catalog_version_id IS NULL
     AND NEW.appointment_id IS NOT NULL AND NEW.catalog_version_id IS NOT NULL
     AND (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.patient_id, NEW.receipt_id, NEW.method, NEW.amount,
          NEW.tax_category, NEW.is_pkp_at_receipt, NEW.vat_base, NEW.vat_amount, NEW.vat_recognised_amount,
          NEW.cutoff_hours, NEW.forfeits, NEW.command_key, NEW.received_by, NEW.received_as, NEW.received_at, NEW.is_opening,
          NEW.opening_batch_id, NEW.decided_at, NEW.decided_by, NEW.decided_as, NEW.decision_code,
          NEW.applied_line_id, NEW.refund_method, NEW.refund_details)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.patient_id, OLD.receipt_id, OLD.method, OLD.amount,
          OLD.tax_category, OLD.is_pkp_at_receipt, OLD.vat_base, OLD.vat_amount, OLD.vat_recognised_amount,
          OLD.cutoff_hours, OLD.forfeits, OLD.command_key, OLD.received_by, OLD.received_as, OLD.received_at, OLD.is_opening,
          OLD.opening_batch_id, OLD.decided_at, OLD.decided_by, OLD.decided_as, OLD.decision_code,
          OLD.applied_line_id, OLD.refund_method, OLD.refund_details)
     AND EXISTS (
       SELECT 1 FROM public.appointments ap
         JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = NEW.catalog_version_id
         JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
        WHERE ap.tenant_id = NEW.tenant_id
          AND ap.id = NEW.appointment_id
          AND ap.branch_id = NEW.branch_id
          AND ap.catalog_version_id = NEW.catalog_version_id
          AND public.patient_canonical(ap.tenant_id, ap.patient_id) = public.patient_canonical(NEW.tenant_id, NEW.patient_id)
          AND cv.state = 'active'
          AND ci.kind = 'service'
     ) THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.appointment_id, NEW.patient_id, NEW.catalog_version_id, NEW.receipt_id, NEW.method, NEW.amount,
      NEW.tax_category, NEW.is_pkp_at_receipt, NEW.vat_base, NEW.vat_amount, NEW.cutoff_hours, NEW.forfeits, NEW.command_key, NEW.received_by, NEW.received_as, NEW.received_at, NEW.is_opening, NEW.opening_batch_id)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.appointment_id, OLD.patient_id, OLD.catalog_version_id, OLD.receipt_id, OLD.method, OLD.amount,
      OLD.tax_category, OLD.is_pkp_at_receipt, OLD.vat_base, OLD.vat_amount, OLD.cutoff_hours, OLD.forfeits, OLD.command_key, OLD.received_by, OLD.received_as, OLD.received_at, OLD.is_opening, OLD.opening_batch_id)
     OR OLD.state <> 'held' OR NEW.state = 'held'
     OR NEW.state = 'forfeited' AND NEW.vat_recognised_amount <> OLD.vat_recognised_amount
     OR NEW.state IN ('moved_to_balance','refunded','applied','opening_reversed') AND NEW.vat_recognised_amount <> 0 THEN
    RAISE EXCEPTION 'a deposit is decided once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- kasir_patient_sale_options: 0215 body: only bookings that are asked for a DP
CREATE OR REPLACE FUNCTION public.kasir_patient_sale_options(p_branch uuid, p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  v_patient uuid;
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT public.patient_canonical(p.tenant_id, p.id) INTO v_patient FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient;
  IF v_patient IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'packages', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', i.id, 'name', v.name, 'price', public.catalog_branch_price(i.id, a.branch_id, clock_timestamp()))
                                           ORDER BY v.name, i.id)
        FROM public.catalog_items i JOIN public.catalog_versions v ON v.tenant_id = i.tenant_id AND v.item_id = i.id AND v.state = 'active'
       WHERE i.tenant_id = a.tenant_id AND i.kind = 'package'), '[]'::jsonb),
    'dp_due', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ap.id, 'starts_at', ap.starts_at, 'name', v.name, 'amount', v.booking_dp_amount) ORDER BY ap.starts_at, ap.id)
        FROM public.appointments ap JOIN public.catalog_versions v ON v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id
       WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = a.branch_id AND public.patient_canonical(ap.tenant_id, ap.patient_id) = v_patient
         AND ap.state IN ('held','booked','confirmed') AND (ap.state <> 'held' OR ap.hold_until > clock_timestamp()) AND public.appointment_deposit_asked(ap, v)
         AND (public.deposit_setting(a.branch_id, clock_timestamp())).enabled
         AND NOT EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id)), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- deposit_change_result: 0262 body
CREATE OR REPLACE FUNCTION public.deposit_change_result(ap appointments, d booking_deposits, p_no_show boolean, p_role text, OUT result text, OUT why text) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_cutoff timestamptz := ap.starts_at - make_interval(hours => d.cutoff_hours);
  v_seen text;
BEGIN
  IF d.is_opening THEN -- the patient never read a forfeit rule for it (rulebook 14)
    result := 'moved_to_balance'; why := 'opening'; RETURN;
  END IF;
  IF NOT p_no_show AND clock_timestamp() <= v_cutoff THEN
    result := 'moved_to_balance'; why := 'before_cutoff'; RETURN;
  END IF;
  -- booked inside the limit: 30 minutes from the payment to think again (rulebook 5, own choice)
  IF NOT p_no_show AND ap.created_at > v_cutoff AND clock_timestamp() <= d.received_at + interval '30 minutes' THEN
    result := 'moved_to_balance'; why := 'grace'; RETURN;
  END IF;
  v_seen := public.appointment_visited(ap);
  IF v_seen = 'here' THEN
    result := 'visited_here'; RETURN;
  END IF;
  IF v_seen = 'elsewhere' AND p_role NOT IN ('owner','manager') THEN
    result := 'visited_elsewhere'; RETURN;
  END IF;
  IF NOT d.forfeits THEN -- DEPOSIT-16 and 18: the terms this DP was taken under have no forfeit
    result := 'moved_to_balance'; why := 'no_forfeit'; RETURN;
  END IF;
  result := 'forfeited'; why := CASE WHEN p_no_show THEN 'no_show' ELSE 'after_cutoff' END;
END
$$;--> statement-breakpoint
-- deposit_on_patient_change: 0262 body
CREATE OR REPLACE FUNCTION public.deposit_on_patient_change(ap appointments, p_code text, p_no_show boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  d public.booking_deposits;
  x record;
BEGIN
  SELECT * INTO d FROM public.booking_deposits o WHERE o.tenant_id = ap.tenant_id AND o.appointment_id = ap.id AND o.state = 'held' FOR UPDATE;
  IF d.id IS NULL THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = d.tenant_id AND c.deposit_id = d.id) THEN -- P07: the clinic is the cause; the patient chooses
    RETURN;
  END IF;
  SELECT * INTO x FROM public.deposit_change_result(ap, d, p_no_show, public.app_acting_role());
  IF x.result NOT IN ('moved_to_balance','forfeited') THEN -- P07 (rulebook 7): she was here that day
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', x.result USING ERRCODE = '55000';
  END IF;
  PERFORM public.deposit_decide(d, x.result, CASE WHEN p_no_show THEN CASE x.why WHEN 'opening' THEN 'no_show_opening' WHEN 'no_forfeit' THEN 'no_show_kept' ELSE 'no_show' END ELSE p_code || '_' || x.why END,
                                public.app_staff_id(), public.app_acting_role(), NULL, NULL);
END
$$;--> statement-breakpoint
-- deposit_visited: 0262 body: she was here, so the last booking hour of the day says nothing about her
CREATE OR REPLACE FUNCTION public.deposit_visited(p_appointment uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  v_role text := public.app_acting_role();
  v_staff uuid := public.app_staff_id();
  v_note text := NULLIF(btrim(coalesce(p ->> 'reason', '')), '');
  v_seen text;
  v_keep boolean;
  d public.booking_deposits;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'outcome' - 'reason' <> '{}'::jsonb OR coalesce(p ->> 'outcome', '') NOT IN ('balance','forfeit') OR length(v_note) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: visited' USING ERRCODE = '22023';
  END IF;
  v_keep := p ->> 'outcome' = 'balance';
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  v_seen := public.appointment_visited(ap);
  IF v_seen IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_visited' USING ERRCODE = '55000';
  END IF;
  IF v_role NOT IN ('owner','manager') AND (NOT v_keep OR v_seen = 'elsewhere') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: manager_settles' USING ERRCODE = '42501';
  END IF;
  IF NOT v_keep AND v_note IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF NOT v_keep AND clock_timestamp() < ap.starts_at THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: before_no_show_time' USING ERRCODE = '22023';
  END IF;
  PERFORM public.appointment_release(ap);
  UPDATE public.appointments SET state = CASE WHEN v_keep THEN 'cancelled' ELSE 'no_show' END, state_reason = CASE WHEN v_keep THEN 'Pasien datang, layanan tidak dilakukan' END,
         state_changed_at = clock_timestamp(), state_changed_by = v_staff
   WHERE tenant_id = ap.tenant_id AND id = ap.id;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id AND x.state = 'held' FOR UPDATE;
  IF d.id IS NOT NULL THEN
    v_keep := v_keep OR d.is_opening OR NOT d.forfeits;
    PERFORM public.deposit_decide(d, CASE WHEN v_keep THEN 'moved_to_balance' ELSE 'forfeited' END, CASE WHEN v_keep THEN 'visited_not_served' ELSE 'no_show' END, v_staff, v_role, NULL, NULL, v_note);
    PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', CASE WHEN v_keep THEN 'deposit_to_balance' ELSE 'deposit_forfeited_by_manager' END);
  END IF;
  IF p ->> 'outcome' = 'balance' THEN
    PERFORM public.appointment_changed(ap, 'AppointmentCancelled', 'appointment_visited_not_served', '{}'::jsonb);
  ELSE
    PERFORM public.appointment_changed(ap, 'AppointmentNoShow', 'appointment_no_show', '{}'::jsonb);
  END IF;
  RETURN jsonb_build_object('appointment_id', ap.id, 'deposit', CASE WHEN d.id IS NULL THEN 'none' WHEN v_keep THEN 'moved_to_balance' ELSE 'forfeited' END);
END
$$;--> statement-breakpoint
-- The time a late patient counts from: the newest later time noted, else the booked start.
CREATE FUNCTION public.appointment_expected(ap public.appointments) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT n.expected_at FROM public.appointment_late_notes n WHERE n.tenant_id = ap.tenant_id AND n.appointment_id = ap.id AND n.kind = 'expected' ORDER BY n.recorded_at DESC, n.id DESC LIMIT 1), ap.starts_at)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_expected(public.appointments) FROM PUBLIC;--> statement-breakpoint
-- appointment_no_show_from: 0062 body; DEPOSIT-06: a booking with a DP is a no-show only after the last hour its service could still begin that day; a noted later arrival counts
CREATE OR REPLACE FUNCTION public.appointment_no_show_from(ap public.appointments) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT greatest(
      public.appointment_expected(ap) + make_interval(mins => coalesce((public.setting_value_at('SET-15', ap.branch_id, clock_timestamp()) #>> '{}')::integer, 0)),
      CASE WHEN ap.state IN ('booked','confirmed') AND EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.state = 'held') THEN
        (SELECT t.at FROM public.branches b CROSS JOIN LATERAL ( -- latest first, so the search ends at the first one that fits
            SELECT ((ap.starts_at AT TIME ZONE b.timezone)::date + make_interval(mins => i * 15)) AT TIME ZONE b.timezone AS at FROM generate_series(95, 0, -1) i) t
          WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id AND t.at > ap.starts_at AND public.branch_is_open(b.id, t.at, t.at + (ap.ends_at - ap.starts_at)) LIMIT 1) END)
$$;--> statement-breakpoint
-- DEPOSIT-11: how long an online booking waits for its DP: the earlier of 24 hours or 2 hours before the start, never less than SET-17, never past the start.
CREATE FUNCTION public.booking_hold_until(p_starts timestamptz, p_now timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT least(p_starts, greatest(p_now + make_interval(mins => (public.setting_value_at('SET-17', NULL, p_now) #>> '{}')::integer), least(p_now + interval '24 hours', p_starts - interval '2 hours')))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_hold_until(timestamptz, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- public_booking_otp_verify_and_book: 0226 body with the longer hold and one unpaid hold per number (P08)
CREATE OR REPLACE FUNCTION public.public_booking_otp_verify_and_book(p_slug text, p_intent_hash text, p_otp_hash text, p_command_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_t record;
  v_intent public.public_booking_intents;
  v_existing_appt public.appointments;
  v_branch public.branches;
  v_ver public.catalog_versions;
  v_patient_id uuid;
  v_mrn_seq bigint;
  v_mrn text;
  v_pick record;
  v_end timestamptz;
  v_is_hold boolean;
  v_hold_until timestamptz;
  v_appt_id uuid := public.uuid_generate_v7();
  x uuid;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: public booking runs unbound' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_t FROM public._public_booking_tenant(p_slug);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  -- OD-1 Option B: re-assert real-patient gate inside booking commit transaction!
  PERFORM set_config('app.tenant_id', v_t.tenant_id::text, true);
  PERFORM public.real_patient_gate_assert(v_t.tenant_id);

  IF NOT public.tenant_capability('new_booking') THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  -- Serialize with tenant clinical/scheduling/doctor-consent writers (canonical lock order: staff_access:<tenant> BEFORE row locks).
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_t.tenant_id::text, 0));

  SELECT * INTO v_intent
    FROM public.public_booking_intents i
   WHERE i.tenant_id = v_t.tenant_id AND i.intent_hash = p_intent_hash
     FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  -- T-125 r3 Finding #1: refresh clock AFTER acquiring staff_access and intent row locks so a request
  -- that waited past OTP expiry, branch unpublish, or doctor membership expiry fails closed cleanly!
  v_now := clock_timestamp();

  IF v_intent.consumed_at IS NOT NULL THEN
    IF v_intent.command_key = p_command_key AND v_intent.appointment_id IS NOT NULL THEN
      SELECT * INTO v_existing_appt
        FROM public.appointments ap
       WHERE ap.tenant_id = v_t.tenant_id AND ap.id = v_intent.appointment_id;
      RETURN jsonb_build_object(
        'state', CASE
          WHEN v_existing_appt.state = 'held' AND (v_existing_appt.hold_until IS NULL OR v_existing_appt.hold_until > v_now) THEN 'held'
          WHEN v_existing_appt.state IN ('booked', 'confirmed', 'arrived') THEN 'confirmed'
          ELSE 'inactive'
        END,
        'replayed', true,
        'sourceTag', v_intent.source_tag,
        'startsAt', to_char(v_existing_appt.starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'endsAt', to_char(v_existing_appt.ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'holdUntil', CASE WHEN v_existing_appt.hold_until IS NOT NULL THEN to_char(v_existing_appt.hold_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') ELSE NULL END
      );
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: intent_already_used' USING ERRCODE = '55000';
  END IF;

  IF v_intent.otp_attempts >= 5 THEN
    IF v_intent.purged_at IS NULL THEN
      UPDATE public.public_booking_intents
         SET phone_e164 = NULL, patient_name = NULL, birth_date = NULL, sex = NULL, purged_at = v_now
       WHERE id = v_intent.id;
    END IF;
    RETURN jsonb_build_object('state', 'otp_locked');
  END IF;
  IF v_intent.purged_at IS NOT NULL OR v_intent.otp_expires_at <= v_now THEN
    IF v_intent.purged_at IS NULL THEN
      UPDATE public.public_booking_intents
         SET phone_e164 = NULL, patient_name = NULL, birth_date = NULL, sex = NULL, purged_at = v_now
       WHERE id = v_intent.id;
    END IF;
    RETURN jsonb_build_object('state', 'otp_expired');
  END IF;

  IF v_intent.otp_hash IS DISTINCT FROM p_otp_hash THEN
    IF v_intent.otp_attempts + 1 >= 5 THEN
      UPDATE public.public_booking_intents
         SET otp_attempts = otp_attempts + 1,
             phone_e164 = NULL,
             patient_name = NULL,
             birth_date = NULL,
             sex = NULL,
             purged_at = v_now
       WHERE id = v_intent.id;
    ELSE
      UPDATE public.public_booking_intents
         SET otp_attempts = otp_attempts + 1
       WHERE id = v_intent.id;
    END IF;
    RETURN jsonb_build_object(
      'state', CASE WHEN v_intent.otp_attempts + 1 >= 5 THEN 'otp_locked' ELSE 'otp_mismatch' END,
      'attemptsRemaining', greatest(0, 5 - (v_intent.otp_attempts + 1))
    );
  END IF;

  SELECT * INTO v_branch
    FROM public.branches b
   WHERE b.tenant_id = v_t.tenant_id AND b.id = v_intent.branch_id
     AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
     AND (b.publish_until IS NULL OR b.publish_until > v_now);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  SELECT cv.* INTO v_ver
    FROM public.catalog_versions cv
    JOIN public.public_web_fields wf ON wf.tenant_id = cv.tenant_id AND wf.item_id = cv.item_id
   WHERE cv.tenant_id = v_t.tenant_id AND cv.id = v_intent.catalog_version_id
     AND cv.state = 'active' AND cv.online_bookable = true
     AND wf.published = true
     AND wf.clinical_reviewed_version = cv.version
     AND wf.clinical_reviewed_artifact_sha IS NOT NULL
     AND wf.clinical_reviewed_artifact_sha = public._site_web_review_artifact_sha(
       wf.public_slug, cv.name, wf.purpose, wf.performed_by,
       cv.treatment_min, wf.downtime, wf.sessions, wf.interval_days,
       cv.contraindications, wf.hero_photo, wf.hero_alt, wf.caption
     );
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: service_unavailable' USING ERRCODE = 'P0002';
  END IF;

  -- T-125: Re-verify the EXACT consent row under staff_access lock so a mid-flow withdrawal (even followed by re-grant) fails closed immediately!
  IF v_intent.doctor_staff_id IS NOT NULL THEN
    IF v_intent.doctor_consent_id IS NULL OR NOT EXISTS (
      SELECT 1
        FROM public.doctor_listing_consents d
        JOIN public.public_sites s ON s.tenant_id = d.tenant_id
        JOIN public.staff st ON st.tenant_id = d.tenant_id AND st.id = d.staff_id
        JOIN public.memberships m ON m.tenant_id = st.tenant_id AND m.id = st.membership_id
        JOIN public.staff_roles sr ON sr.tenant_id = st.tenant_id AND sr.staff_id = st.id AND sr.role = 'doctor'
        JOIN public.staff_branches sb ON sb.tenant_id = st.tenant_id AND sb.staff_id = st.id AND sb.role = 'doctor' AND sb.branch_id = v_branch.id
       WHERE d.tenant_id = v_t.tenant_id
         AND d.id = v_intent.doctor_consent_id
         AND d.staff_id = v_intent.doctor_staff_id
         AND d.state = 'granted'
         AND s.state = 'published' AND s.show_doctors = true
         AND m.effective_from <= v_now AND (m.effective_to IS NULL OR m.effective_to > v_now)
    ) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: doctor_unavailable' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  SELECT p.id INTO v_patient_id
    FROM public.contact_points cp
    JOIN public.patients p ON p.tenant_id = cp.tenant_id AND p.id = cp.patient_id
   WHERE cp.tenant_id = v_t.tenant_id
     AND cp.kind = 'phone'
     AND cp.value = v_intent.phone_e164
     AND lower(btrim(p.full_name)) = lower(btrim(v_intent.patient_name))
     AND p.birth_date = v_intent.birth_date
     AND NOT public.patient_is_merged(v_t.tenant_id, p.id)
   ORDER BY p.created_at ASC
   LIMIT 1;

  IF v_patient_id IS NULL THEN
    INSERT INTO public.patient_mrn_counters (tenant_id, last_seq) VALUES (v_t.tenant_id, 1)
      ON CONFLICT (tenant_id) DO UPDATE SET last_seq = public.patient_mrn_counters.last_seq + 1
      RETURNING last_seq INTO v_mrn_seq;
    v_mrn := 'RM-' || lpad(v_mrn_seq::text, 6, '0');

    INSERT INTO public.patients (
      tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason,
      religion, occupation, education, marital_status, registered_branch_id,
      created_by, created_as, created_at
    ) VALUES (
      v_t.tenant_id, v_mrn, v_intent.patient_name, v_intent.birth_date, v_intent.sex,
      'online_pending', 'Pendaftaran awal booking online, lengkapi identitas di Front Office',
      'belum_diisi', 'Belum diisi', 'belum_diisi', 'belum_diisi', -- b-access-2: nobody was asked (N03)
      v_branch.id, NULL, 'patient_online', v_now
    ) RETURNING id INTO v_patient_id;

    INSERT INTO public.contact_points (tenant_id, patient_id, kind, value, is_primary, created_at)
    VALUES (v_t.tenant_id, v_patient_id, 'phone', v_intent.phone_e164, true, v_now);
  END IF;

  PERFORM public.booking_expire_holds(v_t.tenant_id);
  v_end := v_intent.slot_start + make_interval(mins => public.booking_minutes(v_ver));

  IF EXISTS (
    SELECT 1 FROM public.appointments ap
     WHERE ap.tenant_id = v_t.tenant_id
       AND ap.patient_id = ANY (public.patient_cluster(v_t.tenant_id, v_patient_id))
       AND public.appointment_live(ap)
       AND ap.starts_at < v_end AND v_intent.slot_start < ap.ends_at
  ) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_overlap' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_pick
    FROM public._public_booking_pick(v_t.tenant_id, v_branch.id, v_ver.id, v_intent.slot_start, v_end, v_intent.doctor_staff_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END IF;

  -- G-33 (review fix): a DP hold needs the service flag AND the branch's SET-10 DP booking switch, the same rule
  -- deposit_receive applies (0133) and the booking page shows (public_booking_catalog dpBooking). Tenant context is
  -- bound above, so setting_value_at resolves this tenant.
  -- P08: and only of a patient the service asks it of, for an amount the lawyer's answer covers.
  v_is_hold := coalesce((public.deposit_setting(v_branch.id, v_now)).enabled, false) AND public.deposit_due(v_ver, v_patient_id) AND public.deposit_covered(v_t.tenant_id, v_ver.booking_dp_amount);
  IF v_is_hold THEN
    -- DEPOSIT-11: one unpaid hold for a verified number, whoever of the family it is for
    IF EXISTS (SELECT 1 FROM public.appointments ap JOIN public.contact_points cp ON cp.tenant_id = ap.tenant_id AND cp.patient_id = ap.patient_id AND cp.kind = 'phone' AND cp.value = v_intent.phone_e164
                WHERE ap.tenant_id = v_t.tenant_id AND ap.state = 'held' AND ap.channel = 'online' AND ap.hold_until > v_now) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: hold_exists' USING ERRCODE = '55000';
    END IF;
    v_hold_until := public.booking_hold_until(v_intent.slot_start, v_now);
  END IF;

  INSERT INTO public.appointments (
    id, tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id,
    starts_at, ends_at, state, hold_until, channel, source, created_by, created_as
  ) VALUES (
    v_appt_id, v_t.tenant_id, v_branch.id, v_patient_id, v_ver.id, v_pick.staff_id,
    v_intent.slot_start, v_end, CASE WHEN v_is_hold THEN 'held' ELSE 'booked' END,
    v_hold_until, 'online', v_intent.source_tag, NULL, 'patient_online'
  );

  BEGIN
    INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
    VALUES (v_t.tenant_id, v_branch.id, v_appt_id, 'staff', v_pick.staff_id, v_intent.slot_start, v_end);
    FOREACH x IN ARRAY v_pick.rooms LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
      VALUES (v_t.tenant_id, v_branch.id, v_appt_id, 'room', x, v_intent.slot_start, v_end);
    END LOOP;
    FOREACH x IN ARRAY v_pick.devices LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
      VALUES (v_t.tenant_id, v_branch.id, v_appt_id, 'device', x, v_intent.slot_start, v_end);
    END LOOP;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END;

  PERFORM public.catalog_version_reference(v_ver.id);
  UPDATE public.public_booking_intents
     SET consumed_at = v_now,
         appointment_id = v_appt_id,
         command_key = p_command_key,
         phone_e164 = NULL,
         patient_name = NULL,
         birth_date = NULL,
         sex = NULL
   WHERE id = v_intent.id;

  IF NOT v_is_hold THEN
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (
      v_t.tenant_id, v_branch.id, 'AppointmentBooked', 'appointment', v_appt_id,
      jsonb_build_object('appointment_id', v_appt_id, 'branch_id', v_branch.id, 'patient_id', v_patient_id,
                         'catalog_version_id', v_ver.id, 'performer_staff_id', v_pick.staff_id, 'channel', 'online')
    );
  END IF;

  RETURN jsonb_build_object(
    'state', CASE WHEN v_is_hold THEN 'held' ELSE 'confirmed' END,
    'replayed', false,
    'sourceTag', v_intent.source_tag,
    'startsAt', to_char(v_intent.slot_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'endsAt', to_char(v_end AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'holdUntil', CASE WHEN v_hold_until IS NOT NULL THEN to_char(v_hold_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') ELSE NULL END
  );
END
$function$;--> statement-breakpoint
-- public_booking_catalog: 0145 body with the terms text of each branch and who pays (P08)
CREATE OR REPLACE FUNCTION public.public_booking_catalog(p_slug text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_t record;
  v_branches jsonb;
  v_treatments jsonb;
  v_doctors jsonb;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: public booking runs unbound' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_t FROM public._public_booking_tenant(p_slug);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  -- G-33: each branch carries its SET-10 DP rule (DP booking on/off, change cutoff hours), read through the same
  -- deposit_setting() the deposit engine applies. setting_value_at() resolves the tenant from app.tenant_id, so it is
  -- bound for this read only and cleared again (the function stays callable unbound only).
  PERFORM set_config('app.tenant_id', v_t.tenant_id::text, true);
  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'slug', lower(b.code),
      'name', b.name,
      'timezone', b.timezone,
      'whatsapp', b.whatsapp_number,
      'dpBooking', ds.enabled,
      'dpCutoffHours', ds.cutoff_hours,
      'dpTerms', CASE WHEN ds.enabled THEN public.deposit_terms_text('{jumlah}', ds.cutoff_hours, public.deposit_may_forfeit(v_t.tenant_id), public.deposit_contact(b)) END
    ) ORDER BY lower(b.code)
  ), '[]'::jsonb) INTO v_branches
  FROM public.branches b
  CROSS JOIN LATERAL public.deposit_setting(b.id, v_now) ds
  WHERE b.tenant_id = v_t.tenant_id
    AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
    AND (b.publish_until IS NULL OR b.publish_until > v_now);
  PERFORM set_config('app.tenant_id', '', true);

  IF jsonb_array_length(v_branches) = 0 THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;

  IF v_t.show_treatments THEN
    SELECT coalesce(jsonb_agg(t_row.obj ORDER BY t_row.slug), '[]'::jsonb)
      INTO v_treatments
      FROM (
        SELECT
          wf.public_slug AS slug,
          jsonb_build_object(
            'slug', wf.public_slug,
            'name', cv.name,
            'durationMin', cv.treatment_min,
            'dpRequired', cv.booking_dp_enabled AND public.deposit_covered(cv.tenant_id, cv.booking_dp_amount),
            'dpAmount', CASE WHEN cv.booking_dp_enabled AND public.deposit_covered(cv.tenant_id, cv.booking_dp_amount) THEN cv.booking_dp_amount ELSE NULL END,
            'dpNewOnly', cv.booking_dp_new_only,
            'branchSlugs', br.slugs
          ) AS obj
        FROM public.public_web_fields wf
        JOIN public.catalog_items ci ON ci.tenant_id = wf.tenant_id AND ci.id = wf.item_id AND ci.kind = 'service'
        JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
        JOIN LATERAL (
          SELECT jsonb_agg(lower(b.code) ORDER BY lower(b.code)) AS slugs
            FROM public.branch_services bs
            JOIN public.branches b ON b.tenant_id = bs.tenant_id AND b.id = bs.branch_id
           WHERE bs.tenant_id = v_t.tenant_id AND bs.item_id = ci.id
             AND b.publish_from IS NOT NULL AND b.publish_from <= v_now
             AND (b.publish_until IS NULL OR b.publish_until > v_now)
        ) br ON br.slugs IS NOT NULL
        WHERE wf.tenant_id = v_t.tenant_id
          AND wf.published = true
          AND wf.clinical_reviewed_version = cv.version
          AND wf.clinical_reviewed_artifact_sha IS NOT NULL
          AND wf.clinical_reviewed_artifact_sha = public._site_web_review_artifact_sha(
            wf.public_slug, cv.name, wf.purpose, wf.performed_by,
            cv.treatment_min, wf.downtime, wf.sessions, wf.interval_days,
            cv.contraindications, wf.hero_photo, wf.hero_alt, wf.caption
          )
          AND cv.online_bookable = true
      ) t_row;
  ELSE
    v_treatments := '[]'::jsonb;
  END IF;

  SELECT coalesce(jsonb_agg(
    jsonb_build_object(
      'slug', elem->>'slug',
      'name', elem->>'name',
      'branchSlugs', elem->'branchSlugs'
    )
  ), '[]'::jsonb)
    INTO v_doctors
    FROM jsonb_array_elements(public.public_doctors_by_slug(v_t.slug)) AS elem;

  RETURN jsonb_build_object(
    'state', 'open',
    'slug', v_t.slug,
    'brand', v_t.brand_name,
    'branches', v_branches,
    'treatments', v_treatments,
    'doctors', v_doctors
  );
END
$$;--> statement-breakpoint
-- catalog_publish: 0178 body with who pays the DP (P08)
CREATE OR REPLACE FUNCTION public.catalog_publish(p_item uuid, p_kind text, p_code text, p_fields jsonb, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v_item uuid := p_item;
  v_kind text;
  cur public.catalog_versions;
  src public.catalog_versions;
  v_formula jsonb;
  v_category text;
  v_prep integer;
  v_treat integer;
  v_buffer integer;
  v_online boolean;
  v_aftercare text;
  v_recall integer;
  v_resources jsonb;
  v_elig jsonb;
  v_cur_elig jsonb;
  v_kept uuid[];
  v_floor integer;
  e jsonb;
  v_next integer;
  v_clinical boolean;
  v_materials boolean;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
  v_mapproval uuid;
  v_state text;
  f jsonb := coalesce(p_fields, '{}'::jsonb);
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not publish catalog versions' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(f) <> 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: fields must be an object' USING ERRCODE = '22023';
  END IF;
  IF v_item IS NULL THEN
    IF p_kind IS NULL OR p_code IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: a new item needs a kind and a code' USING ERRCODE = '22023';
    END IF;
    BEGIN
      INSERT INTO public.catalog_items (tenant_id, kind, code, created_by) VALUES (a.tenant_id, p_kind, upper(btrim(p_code)), a.staff_id)
      RETURNING id, kind INTO v_item, v_kind;
    EXCEPTION
      WHEN unique_violation THEN RAISE EXCEPTION 'ERR_VERSION_CONFLICT: code already used' USING ERRCODE = '23505';
      WHEN check_violation THEN RAISE EXCEPTION 'ERR_INVALID_INPUT: kind or code not allowed' USING ERRCODE = '22023';
    END;
  ELSE
    SELECT kind INTO v_kind FROM public.catalog_items WHERE tenant_id = a.tenant_id AND id = v_item FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: catalog item not found' USING ERRCODE = 'P0002';
    END IF;
    IF EXISTS (SELECT 1 FROM public.catalog_versions WHERE tenant_id = a.tenant_id AND item_id = v_item AND state = 'pending_review') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: catalog_review_pending' USING ERRCODE = '55000';
    END IF;
  END IF;
  SELECT * INTO cur FROM public.catalog_versions WHERE tenant_id = a.tenant_id AND item_id = v_item AND state = 'active';
  -- The carry-forward source: the active version, else the latest (a first version rejected or
  -- withdrawn, corrected from the latest one). Never the gate baseline (that is cur only).
  SELECT * INTO src FROM public.catalog_versions WHERE tenant_id = a.tenant_id AND item_id = v_item
   ORDER BY (state = 'active') DESC, version DESC LIMIT 1;
  SELECT coalesce(max(version), 0) + 1 INTO v_next FROM public.catalog_versions WHERE tenant_id = a.tenant_id AND item_id = v_item;
  BEGIN
    -- An omitted recipe keeps the source's; an explicit [] clears it.
    v_formula := CASE WHEN f ? 'material_formula' THEN f -> 'material_formula' ELSE coalesce(src.material_formula, '[]'::jsonb) END;
    IF jsonb_typeof(v_formula) <> 'array' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: material formula must be a list' USING ERRCODE = '22023';
    END IF;
    IF jsonb_array_length(v_formula) > 50 OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(v_formula) x
          WHERE jsonb_typeof(x) <> 'object' OR jsonb_typeof(x -> 'material') IS DISTINCT FROM 'string'
             OR jsonb_typeof(x -> 'qty') IS DISTINCT FROM 'number' OR jsonb_typeof(x -> 'unit') IS DISTINCT FROM 'string') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: material formula rows need material, qty and unit' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_formula) x
                WHERE length(btrim(x ->> 'material')) NOT BETWEEN 1 AND 120 OR (x ->> 'qty')::numeric <= 0
                   OR (x ->> 'qty')::numeric > 100000 OR length(btrim(x ->> 'unit')) NOT BETWEEN 1 AND 16) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: material formula rows need material, qty > 0 and unit' USING ERRCODE = '22023';
    END IF;
    IF v_kind <> 'service' THEN
      IF f ?| ARRAY['category','prep_min','treatment_min','buffer_min','online_bookable','aftercare_text','resources','eligibility','recall_after_days'] THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: service fields are for services only' USING ERRCODE = '22023';
      END IF;
      v_online := false;
      v_recall := NULL;
      v_resources := '[]'::jsonb;
      v_elig := '[]'::jsonb;
    ELSE
      v_category := CASE WHEN f ? 'category' THEN NULLIF(f ->> 'category', '') ELSE src.category END;
      IF v_category IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.delegation_floor d WHERE d.category = v_category) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: category not allowed' USING ERRCODE = '22023';
      END IF;
      v_prep := coalesce((f ->> 'prep_min')::integer, src.prep_min, 10);
      v_treat := coalesce((f ->> 'treatment_min')::integer, src.treatment_min, 30);
      v_buffer := coalesce((f ->> 'buffer_min')::integer, src.buffer_min, 10);
      v_online := coalesce((f ->> 'online_bookable')::boolean, src.online_bookable, false);
      v_aftercare := CASE WHEN f ? 'aftercare_text' THEN public.catalog_norm(f ->> 'aftercare_text') ELSE src.aftercare_text END;
      -- GAP-10 (0178): an omitted recall carries forward; an explicit null turns it off (bounds: the column check).
      v_recall := CASE WHEN f ? 'recall_after_days' THEN (f ->> 'recall_after_days')::integer ELSE src.recall_after_days END;
      IF f ? 'resources' THEN
        IF jsonb_typeof(f -> 'resources') <> 'array' OR jsonb_array_length(f -> 'resources') > 20 THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: resources must be a list of at most 20' USING ERRCODE = '22023';
        END IF;
        v_resources := (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', x ->> 'kind', 'code', x ->> 'code',
                                                                    'required', coalesce((x ->> 'required')::boolean, true))
                                                  ORDER BY x ->> 'kind', x ->> 'code'), '[]'::jsonb)
                          FROM jsonb_array_elements(f -> 'resources') x);
      ELSE
        v_resources := coalesce((SELECT jsonb_agg(jsonb_build_object('kind', r.kind, 'code', r.code, 'required', r.required) ORDER BY r.kind, r.code)
                                   FROM public.service_resources r WHERE r.tenant_id = a.tenant_id AND r.version_id = src.id), '[]'::jsonb);
      END IF;
      IF f ? 'eligibility' THEN
        IF jsonb_typeof(f -> 'eligibility') <> 'array' OR jsonb_array_length(f -> 'eligibility') > 50 THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: eligibility must be a list of at most 50' USING ERRCODE = '22023';
        END IF;
        v_elig := (SELECT coalesce(jsonb_agg(jsonb_build_object('role', NULLIF(x ->> 'role', ''), 'staff_id', lower(NULLIF(x ->> 'staff_id', '')), 'mode', x ->> 'mode')
                                             ORDER BY NULLIF(x ->> 'role', ''), lower(NULLIF(x ->> 'staff_id', '')), x ->> 'mode'), '[]'::jsonb)
                     FROM jsonb_array_elements(f -> 'eligibility') x);
      ELSE
        v_elig := coalesce((SELECT jsonb_agg(jsonb_build_object('role', e.role, 'staff_id', e.staff_id::text, 'mode', e.mode)
                                   ORDER BY e.role, e.staff_id::text, e.mode)
                         FROM public.service_staff_eligibility e WHERE e.tenant_id = a.tenant_id AND e.version_id = src.id), '[]'::jsonb);
      END IF;
      -- W4 fix A (HYG-AUDIT-6 / 0151, REVIEW-W4-org H1 + R-M1; review W4-fixA L1): a manager reads only the staff of its own
      -- branches (staff_manager_visible), so its form neither shows nor posts a named row for anyone else. Those rows are never
      -- the manager's to set. A posted row for a staff member the manager cannot read is refused (other_branch_eligibility)
      -- unless it repeats a row of the carry-forward source exactly (a manager neither adds nor changes one); every such row of
      -- the source that catalog_eligibility_kept keeps (member active, floor of the source's category met) is carried unchanged
      -- (a manager never removes one). A row whose member left or lost the clinical role is dropped, as the form drops it for a
      -- member the manager can read (T-035 review Argon), so it never blocks the save; the drop is an eligibility change and
      -- goes to clinical review. A category change is the manager's own act: a kept row the new category's floor no longer
      -- allows is refused (other_branch_eligibility), never dropped.
      IF a.role = 'manager' THEN
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_elig) x
                    WHERE x ->> 'staff_id' IS NOT NULL AND NOT public.staff_manager_visible((x ->> 'staff_id')::uuid)
                      AND NOT EXISTS (SELECT 1 FROM public.service_staff_eligibility e
                                       WHERE e.tenant_id = a.tenant_id AND e.version_id = src.id
                                         AND e.staff_id = (x ->> 'staff_id')::uuid AND e.mode = x ->> 'mode')) THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: other_branch_eligibility' USING ERRCODE = '22023';
        END IF;
        v_kept := public.catalog_eligibility_kept_at(src.id, src.category);
        IF v_category IS NOT NULL AND v_category IS DISTINCT FROM src.category
           AND EXISTS (SELECT 1 FROM unnest(v_kept) k WHERE NOT k = ANY (public.catalog_eligibility_kept_at(src.id, v_category))) THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: other_branch_eligibility' USING ERRCODE = '22023';
        END IF;
        v_elig := (SELECT coalesce(jsonb_agg(t.x ORDER BY t.x ->> 'role', t.x ->> 'staff_id', t.x ->> 'mode'), '[]'::jsonb) FROM (
            SELECT x FROM jsonb_array_elements(v_elig) x
             WHERE x ->> 'staff_id' IS NULL OR public.staff_manager_visible((x ->> 'staff_id')::uuid)
            UNION ALL
            SELECT jsonb_build_object('role', e.role, 'staff_id', e.staff_id::text, 'mode', e.mode)
              FROM public.service_staff_eligibility e
             WHERE e.tenant_id = a.tenant_id AND e.version_id = src.id AND e.staff_id = ANY (v_kept)
          ) t(x));
      END IF;
    END IF;
    -- The legal floor (DEC-047 (3)): every row, carried or new, against the version's category.
    IF jsonb_array_length(v_elig) > 0 AND v_category IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: category_required' USING ERRCODE = '22023';
    END IF;
    FOR e IN SELECT x FROM jsonb_array_elements(v_elig) x LOOP
      IF (e ->> 'role' IS NULL) = (e ->> 'staff_id' IS NULL) OR e ->> 'role' NOT IN ('doctor','nurse','therapist')
         OR e ->> 'mode' IS DISTINCT FROM 'performs' AND e ->> 'mode' IS DISTINCT FROM 'supervised' AND e ->> 'mode' IS DISTINCT FROM 'assists' THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: eligibility rows name a doctor, nurse or therapist role or one staff member, and a mode' USING ERRCODE = '22023';
      END IF;
      IF e ->> 'role' IS NOT NULL THEN
        SELECT public.catalog_mode_rank(d.max_mode) INTO v_floor FROM public.delegation_floor d
         WHERE d.category = v_category AND d.profession = e ->> 'role';
      ELSE
        SELECT max(public.catalog_mode_rank(d.max_mode)) INTO v_floor
          FROM public.staff s
          JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
          JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id
          JOIN public.delegation_floor d ON d.category = v_category AND d.profession = r.role
         WHERE s.tenant_id = a.tenant_id AND s.id = (e ->> 'staff_id')::uuid
           AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp());
      END IF;
      IF coalesce(v_floor, 0) < public.catalog_mode_rank(e ->> 'mode') THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: delegation_floor' USING ERRCODE = '22023';
      END IF;
    END LOOP;
  EXCEPTION
    -- Bad casts only (my own ERR_ raises use 22023 and pass through untouched).
    WHEN invalid_text_representation OR numeric_value_out_of_range OR invalid_datetime_format THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: %', SQLERRM USING ERRCODE = '22023';
  END;
  v_cur_elig := coalesce((SELECT jsonb_agg(jsonb_build_object('role', e.role, 'staff_id', e.staff_id::text, 'mode', e.mode)
                                   ORDER BY e.role, e.staff_id::text, e.mode)
                         FROM public.service_staff_eligibility e WHERE e.tenant_id = a.tenant_id AND e.version_id = cur.id), '[]'::jsonb);
  v_clinical := (public.catalog_norm(f ->> 'indications'), public.catalog_norm(f ->> 'contraindications'),
                 public.catalog_norm(f ->> 'consent_template'), public.catalog_norm(f ->> 'delegation'), v_aftercare, v_elig)
                IS DISTINCT FROM
                (public.catalog_norm(cur.indications), public.catalog_norm(cur.contraindications),
                 public.catalog_norm(cur.consent_template), public.catalog_norm(cur.delegation), cur.aftercare_text, v_cur_elig);
  v_materials := v_formula IS DISTINCT FROM coalesce(cur.material_formula, '[]'::jsonb);
  -- The approvals name the version that will exist (same transaction); tenant-wide reviews.
  IF v_clinical THEN
    v_approval := public.approval_request('catalog_clinical_review', 'catalog_version', v_id, p_reason, NULL, NULL);
  END IF;
  IF v_materials THEN
    v_mapproval := public.approval_request('catalog_materials_review', 'catalog_version', v_id, p_reason, NULL, NULL);
  END IF;
  IF v_clinical OR v_materials THEN
    v_state := 'pending_review';
  ELSE
    v_state := 'active';
    IF cur.id IS NOT NULL THEN
      UPDATE public.catalog_versions SET state = 'superseded' WHERE tenant_id = a.tenant_id AND id = cur.id;
    END IF;
  END IF;
  BEGIN
    INSERT INTO public.catalog_versions (id, tenant_id, item_id, version, state, name, tax_category, tax_basis, normal_price, control_count,
        control_validity_days, booking_dp_enabled, booking_dp_amount, booking_dp_new_only, min_dp_pct, installments_allowed, validity_days, material_formula,
        commission_scope, indications, contraindications, consent_template, delegation, category, prep_min, treatment_min, buffer_min,
        online_bookable, aftercare_text, recall_after_days, reason, created_by, created_as, approval_id, materials_approval_id)
    VALUES (v_id, a.tenant_id, v_item, v_next, v_state, btrim(f ->> 'name'), f ->> 'tax_category', btrim(f ->> 'tax_basis'),
        (f ->> 'normal_price')::bigint, coalesce((f ->> 'control_count')::integer, 0), (f ->> 'control_validity_days')::integer,
        coalesce((f ->> 'booking_dp_enabled')::boolean, false), (f ->> 'booking_dp_amount')::bigint,
        coalesce((f ->> 'booking_dp_enabled')::boolean, false) AND coalesce((f ->> 'booking_dp_new_only')::boolean, src.booking_dp_new_only, false), (f ->> 'min_dp_pct')::integer,
        coalesce((f ->> 'installments_allowed')::boolean, false), (f ->> 'validity_days')::integer,
        v_formula,
        coalesce(ARRAY(SELECT jsonb_array_elements_text(f -> 'commission_scope')), '{}'::text[]),
        public.catalog_norm(f ->> 'indications'), public.catalog_norm(f ->> 'contraindications'),
        public.catalog_norm(f ->> 'consent_template'), public.catalog_norm(f ->> 'delegation'),
        v_category, v_prep, v_treat, v_buffer, v_online, v_aftercare, v_recall,
        btrim(coalesce(p_reason, '')), a.staff_id, a.role, v_approval, v_mapproval);
    INSERT INTO public.service_resources (tenant_id, version_id, kind, code, required)
    SELECT a.tenant_id, v_id, x ->> 'kind', x ->> 'code', (x ->> 'required')::boolean FROM jsonb_array_elements(v_resources) x;
    INSERT INTO public.service_staff_eligibility (tenant_id, version_id, role, staff_id, mode)
    SELECT a.tenant_id, v_id, x ->> 'role', (x ->> 'staff_id')::uuid, x ->> 'mode' FROM jsonb_array_elements(v_elig) x;
  EXCEPTION
    WHEN check_violation OR not_null_violation OR invalid_text_representation OR numeric_value_out_of_range
      OR unique_violation OR foreign_key_violation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: %', SQLERRM USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'catalog_version', v_id, 'success',
          CASE WHEN v_state = 'pending_review' THEN 'catalog_review_requested' ELSE 'catalog_version_published' END);
  IF v_state = 'active' THEN
    INSERT INTO public.domain_events (type, aggregate_kind, aggregate_id, payload)
    VALUES ('CatalogVersionPublished', 'catalog_version', v_id, jsonb_build_object('item_id', v_item));
  END IF;
  RETURN jsonb_build_object('item_id', v_item, 'version_id', v_id, 'version', v_next, 'state', v_state,
                            'approval_id', v_approval, 'materials_approval_id', v_mapproval);
END
$function$;--> statement-breakpoint
-- resource_reservations_guard: 0061 body
CREATE OR REPLACE FUNCTION public.resource_reservations_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r public.resource_reservations := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  ap public.appointments;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || r.tenant_id::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'reservations are released, never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.appointment_id, NEW.kind, NEW.resource_id, NEW.starts_at, NEW.ends_at)
       IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.appointment_id, OLD.kind, OLD.resource_id, OLD.starts_at, OLD.ends_at)
       OR NOT (OLD.active AND NOT NEW.active) THEN
      RAISE EXCEPTION 'a reservation is only released' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO ap FROM public.appointments WHERE tenant_id = NEW.tenant_id AND branch_id = NEW.branch_id AND id = NEW.appointment_id;
  -- P08 (DEPOSIT-06): or for the later time noted for a late patient, as long as the booking itself
  IF NOT NEW.active OR (NEW.starts_at, NEW.ends_at) IS DISTINCT FROM (ap.starts_at, ap.ends_at)
        AND NOT EXISTS (SELECT 1 FROM public.appointment_late_notes n WHERE n.tenant_id = ap.tenant_id AND n.appointment_id = ap.id AND n.kind = 'expected'
                           AND (n.expected_at, n.expected_at + (ap.ends_at - ap.starts_at)) = (NEW.starts_at, NEW.ends_at))
     OR NOT coalesce(NEW.kind = 'staff' AND NEW.resource_id = ap.performer_staff_id
                     OR NEW.kind = 'room' AND EXISTS (SELECT 1 FROM public.rooms x
                                                       WHERE x.tenant_id = NEW.tenant_id AND x.branch_id = NEW.branch_id AND x.id = NEW.resource_id AND x.is_active)
                     OR NEW.kind = 'device' AND EXISTS (SELECT 1 FROM public.branch_devices x
                                                         WHERE x.tenant_id = NEW.tenant_id AND x.branch_id = NEW.branch_id AND x.id = NEW.resource_id AND x.is_active), false) THEN
    RAISE EXCEPTION 'a reservation holds the performer of its appointment or an active resource of that branch for its time' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.appointment_late_note(ap public.appointments, p_kind text, p_expected timestamptz) RETURNS void
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO public.appointment_late_notes (tenant_id, branch_id, appointment_id, kind, expected_at, recorded_by, recorded_as)
  VALUES (ap.tenant_id, ap.branch_id, ap.id, p_kind, p_expected, public.app_staff_id(), public.app_acting_role())
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_late_note(public.appointments, text, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- When the room and the staff time may be given away: 15 minutes after that time, or the branch's own SET-15.
CREATE FUNCTION public.appointment_release_from(ap public.appointments) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.appointment_expected(ap) + make_interval(mins => coalesce((public.setting_value_at('SET-15', ap.branch_id, clock_timestamp()) #>> '{}')::integer, 15))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_release_from(public.appointments) FROM PUBLIC;--> statement-breakpoint
-- The later times of the booked day at which the same person and a room are free. The booking's own reservations count as free: the caller releases them first.
CREATE FUNCTION public.appointment_free_later(ap public.appointments) RETURNS SETOF timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT t.at
    FROM public.branches b
    JOIN public.catalog_versions old ON old.tenant_id = ap.tenant_id AND old.id = ap.catalog_version_id
    JOIN public.catalog_versions v ON v.tenant_id = old.tenant_id AND v.item_id = old.item_id AND v.state = 'active'
    CROSS JOIN LATERAL (SELECT ((ap.starts_at AT TIME ZONE b.timezone)::date + make_interval(mins => i * 15)) AT TIME ZONE b.timezone AS at FROM generate_series(0, 95) i) t
   WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id AND t.at > ap.starts_at AND t.at > clock_timestamp()
     AND EXISTS (SELECT 1 FROM public.booking_pick(ap.tenant_id, ap.branch_id, v.id, t.at, t.at + (ap.ends_at - ap.starts_at), ap.performer_staff_id))
   ORDER BY t.at
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_free_later(public.appointments) FROM PUBLIC;--> statement-breakpoint
-- The page of a late patient: reads as if the booking's own room were free, and leaves it as it was.
CREATE FUNCTION public.appointment_late_options(p_appointment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  b public.branches;
  v_times jsonb := '[]'::jsonb;
  v_today boolean;
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.branch_id;
  v_today := (ap.starts_at AT TIME ZONE b.timezone)::date = (clock_timestamp() AT TIME ZONE b.timezone)::date;
  IF ap.state IN ('booked','confirmed') AND v_today THEN
    BEGIN
      PERFORM public.appointment_release(ap);
      v_times := coalesce((SELECT jsonb_agg(x ORDER BY x) FROM public.appointment_free_later(ap) x), '[]'::jsonb);
      RAISE EXCEPTION 'read only' USING ERRCODE = 'P0L8E';
    EXCEPTION WHEN SQLSTATE 'P0L8E' THEN NULL;
    END;
  END IF;
  RETURN jsonb_build_object('today', v_today, 'times', v_times, 'expected_at', NULLIF(public.appointment_expected(ap), ap.starts_at), 'release_from', public.appointment_release_from(ap),
    'reserved', EXISTS (SELECT 1 FROM public.resource_reservations r WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.active),
    'deposit', (SELECT d.amount FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.state = 'held'));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_late_options(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.appointment_late_options(uuid) TO clinic_app;--> statement-breakpoint
-- Lepas Slot: only the room and the staff time; the booking and the DP stay.
CREATE FUNCTION public.appointment_slot_release(p_appointment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
BEGIN
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF clock_timestamp() < public.appointment_release_from(ap) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: before_release_time' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.resource_reservations r WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.active) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_released' USING ERRCODE = '55000';
  END IF;
  PERFORM public.appointment_release(ap);
  PERFORM public.appointment_late_note(ap, 'released', NULL);
  PERFORM public.appointment_changed(ap, 'AppointmentSlotReleased', 'appointment_slot_released', '{}'::jsonb);
  RETURN jsonb_build_object('appointment_id', ap.id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_slot_release(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.appointment_slot_release(uuid) TO clinic_app;--> statement-breakpoint
-- Datang Terlambat Hari Ini: the booking and the DP stay as they are, the room moves to the new time.
CREATE FUNCTION public.appointment_arrive_late(p_appointment uuid, p_expected timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  b public.branches;
  v_end timestamptz := p_expected + (ap.ends_at - ap.starts_at);
  p record;
  r record;
BEGIN
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.branch_id;
  IF p_expected IS NULL OR p_expected <= ap.starts_at OR p_expected < clock_timestamp() - interval '1 minute' OR extract(epoch FROM (p_expected AT TIME ZONE b.timezone)::time) % 900 <> 0
     OR (p_expected AT TIME ZONE b.timezone)::date <> (ap.starts_at AT TIME ZONE b.timezone)::date OR (clock_timestamp() AT TIME ZONE b.timezone)::date <> (ap.starts_at AT TIME ZONE b.timezone)::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start' USING ERRCODE = '22023';
  END IF;
  PERFORM public.appointment_release(ap);
  IF EXISTS (SELECT 1 FROM public.appointments o WHERE o.tenant_id = ap.tenant_id AND o.patient_id = ANY (public.patient_cluster(ap.tenant_id, public.patient_canonical(ap.tenant_id, ap.patient_id))) AND o.id <> ap.id
              AND public.appointment_live(o) AND o.starts_at < v_end AND p_expected < o.ends_at) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_overlap' USING ERRCODE = '55000';
  END IF;
  SELECT x.* INTO p FROM public.catalog_versions old JOIN public.catalog_versions v ON v.tenant_id = old.tenant_id AND v.item_id = old.item_id AND v.state = 'active'
    CROSS JOIN LATERAL public.booking_pick(ap.tenant_id, ap.branch_id, v.id, p_expected, v_end, ap.performer_staff_id) x
   WHERE old.tenant_id = ap.tenant_id AND old.id = ap.catalog_version_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END IF;
  PERFORM public.appointment_late_note(ap, 'expected', p_expected);
  BEGIN
    FOR r IN SELECT 'staff' AS kind, p.staff_id AS id UNION ALL SELECT 'room', unnest(p.rooms) UNION ALL SELECT 'device', unnest(p.devices) LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at)
      VALUES (ap.tenant_id, ap.branch_id, ap.id, r.kind, r.id, p_expected, v_end);
    END LOOP;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END;
  PERFORM public.appointment_changed(ap, 'AppointmentLateExpected', 'appointment_late_expected', '{}'::jsonb);
  RETURN jsonb_build_object('appointment_id', ap.id, 'expected_at', p_expected);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_arrive_late(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.appointment_arrive_late(uuid, timestamptz) TO clinic_app;--> statement-breakpoint
-- Tidak Ada Tempat Hari Ini: the late patient cannot be helped any more today. The DP goes to the balance: being late never costs it.
CREATE FUNCTION public.appointment_no_room(p_appointment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  b public.branches;
  d public.booking_deposits;
BEGIN
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.branch_id;
  IF clock_timestamp() < ap.starts_at OR (clock_timestamp() AT TIME ZONE b.timezone)::date <> (ap.starts_at AT TIME ZONE b.timezone)::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_today' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id AND x.state = 'held' FOR UPDATE;
  IF d.id IS NULL THEN -- without a DP the ordinary cancellation does it
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_deposit' USING ERRCODE = '55000';
  END IF;
  IF public.appointment_visited(ap) IS NOT NULL THEN -- P07: she was treated that day; the owner or the manager decides
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visited_here' USING ERRCODE = '55000';
  END IF;
  PERFORM public.appointment_release(ap);
  IF EXISTS (SELECT 1 FROM public.appointment_free_later(ap)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: still_room' USING ERRCODE = '55000';
  END IF;
  PERFORM public.appointment_late_note(ap, 'no_room', NULL);
  UPDATE public.appointments SET state = 'cancelled', state_reason = 'Terlambat, tidak ada tempat lagi hari ini', state_changed_at = clock_timestamp(), state_changed_by = public.app_staff_id()
   WHERE tenant_id = ap.tenant_id AND id = ap.id;
  PERFORM public.deposit_decide(d, 'moved_to_balance', 'late_no_room', public.app_staff_id(), public.app_acting_role(), NULL, NULL);
  PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'deposit_to_balance');
  PERFORM public.appointment_changed(ap, 'AppointmentCancelled', 'appointment_late_no_room', '{}'::jsonb);
  RETURN jsonb_build_object('appointment_id', ap.id, 'amount', d.amount);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_no_room(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.appointment_no_room(uuid) TO clinic_app;--> statement-breakpoint
-- appointments_guard: 0275 body; P08: the end of an unpaid hold moves (a proof was sent, or the hold is ended)
CREATE OR REPLACE FUNCTION public.appointments_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  r public.appointments := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || r.tenant_id::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'appointments are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- T-045: an appointment is created held or booked; the later states come from the writers.
    IF NEW.state NOT IN ('held','booked') THEN
      RAISE EXCEPTION 'an appointment is created held or booked' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- appointment_replace_staff: another performer for a scheduled appointment whose performer no longer works at the branch at that time;
  -- nothing else changes. The performer's own reservation was released first; the room and the devices stay reserved (0275).
  IF NEW.performer_staff_id IS DISTINCT FROM OLD.performer_staff_id AND OLD.state IN ('booked','confirmed')
     AND to_jsonb(NEW) - 'performer_staff_id' = to_jsonb(OLD) - 'performer_staff_id'
     AND NOT public.staff_works_at(OLD.tenant_id, OLD.performer_staff_id, OLD.branch_id, ARRAY['doctor','nurse','therapist'], OLD.starts_at, NULL, NULL)
     AND NOT EXISTS (SELECT 1 FROM public.resource_reservations rr
                      WHERE rr.tenant_id = NEW.tenant_id AND rr.branch_id = NEW.branch_id AND rr.appointment_id = NEW.id AND rr.kind = 'staff' AND rr.active) THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.patient_id, NEW.catalog_version_id, NEW.performer_staff_id, NEW.starts_at, NEW.ends_at,
      NEW.channel, NEW.source, NEW.campaign, NEW.note, NEW.created_by, NEW.created_as, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.patient_id, OLD.catalog_version_id, OLD.performer_staff_id, OLD.starts_at, OLD.ends_at,
      OLD.channel, OLD.source, OLD.campaign, OLD.note, OLD.created_by, OLD.created_as, OLD.created_at) THEN
    RAISE EXCEPTION 'an appointment keeps its patient, service, performer, time and source' USING ERRCODE = '42501';
  END IF;
  -- T-045 (PR-83, DEC-055): held → booked; booked → confirmed; booked|confirmed → cancelled, no-show,
  -- rescheduled or arrived (T-047). A releasing state needs its reservations released first.
  IF NOT (OLD.state = 'held' AND NEW.state = 'booked' AND NEW.hold_until IS NULL
          OR OLD.state = 'held' AND NEW.state = 'held' AND OLD.hold_until > clock_timestamp() AND to_jsonb(NEW) - 'hold_until' = to_jsonb(OLD) - 'hold_until'
          OR OLD.state = 'booked' AND NEW.state = 'confirmed'
          OR OLD.state IN ('booked','confirmed') AND NEW.state IN ('cancelled','no_show','rescheduled','arrived')
          OR OLD.state = 'rescheduled' AND OLD.state_reason IS NULL AND to_jsonb(NEW) - 'state_reason' = to_jsonb(OLD) - 'state_reason'
          -- P07 (rulebook 8): a no-show marked by mistake is corrected with its DP, and comes back when the owner takes the correction back
          OR (OLD.state, NEW.state) IN (('no_show','cancelled'),('cancelled','no_show')) AND EXISTS (
               SELECT 1 FROM public.deposit_corrections c JOIN public.booking_deposits d ON d.tenant_id = c.tenant_id AND d.id = c.deposit_id
                WHERE c.tenant_id = NEW.tenant_id AND d.appointment_id = NEW.id AND c.no_show AND (c.reversed_at IS NULL) = (NEW.state = 'cancelled'))) THEN
    RAISE EXCEPTION 'the only change to an appointment here is confirming a hold' USING ERRCODE = '42501';
  END IF;
  IF NEW.state IN ('cancelled','no_show','rescheduled') AND EXISTS (
       SELECT 1 FROM public.resource_reservations rr
        WHERE rr.tenant_id = NEW.tenant_id AND rr.branch_id = NEW.branch_id AND rr.appointment_id = NEW.id AND rr.active) THEN
    RAISE EXCEPTION 'release the reservations before leaving the schedule' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.booking_hold_note(ap public.appointments, p_kind text, p jsonb, p_new uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.booking_hold_notes (tenant_id, branch_id, appointment_id, kind, sent_at, amount, reference, outcome, reason, new_appointment_id, recorded_by, recorded_as)
  VALUES (ap.tenant_id, ap.branch_id, ap.id, p_kind, (p ->> 'sent_at')::timestamptz, (p ->> 'amount')::bigint, p ->> 'reference', p ->> 'outcome', btrim(p ->> 'reason'), p_new, public.app_staff_id(), public.app_acting_role());
EXCEPTION WHEN unique_violation THEN
  IF p_kind = 'late_money' AND NOT EXISTS (SELECT 1 FROM public.booking_hold_notes n WHERE n.tenant_id = ap.tenant_id AND n.appointment_id = ap.id AND n.kind = p_kind) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reference_used' USING ERRCODE = '22023';
  END IF;
  RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_noted' USING ERRCODE = '55000';
WHEN invalid_datetime_format OR datetime_field_overflow THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: sent_at' USING ERRCODE = '22023';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_hold_note(public.appointments, text, jsonb, uuid) FROM PUBLIC;--> statement-breakpoint
-- An unpaid hold that still runs.
CREATE FUNCTION public.booking_hold_open(p_appointment uuid) RETURNS public.appointments
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
BEGIN
  IF ap.state <> 'held' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_held' USING ERRCODE = '55000';
  END IF;
  IF ap.hold_until <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: hold_expired' USING ERRCODE = '55000';
  END IF;
  RETURN ap;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_hold_open(uuid) FROM PUBLIC;--> statement-breakpoint
-- Bukti Sudah Dikirim: the slot stays until the front office has checked the money, at the longest until the start.
CREATE FUNCTION public.booking_hold_proof(p_appointment uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.booking_hold_open(p_appointment);
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'reference' <> '{}'::jsonb OR coalesce(p ->> 'reference', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reference' USING ERRCODE = '22023';
  END IF;
  PERFORM public.booking_hold_note(ap, 'proof', p || jsonb_build_object('sent_at', clock_timestamp()));
  UPDATE public.appointments SET hold_until = greatest(hold_until, starts_at) WHERE tenant_id = ap.tenant_id AND id = ap.id;
  PERFORM public.appointment_changed(ap, 'BookingHoldExtended', 'booking_hold_proof', '{}'::jsonb);
  RETURN jsonb_build_object('appointment_id', ap.id, 'hold_until', greatest(ap.hold_until, ap.starts_at));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_hold_proof(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.booking_hold_proof(uuid, jsonb) TO clinic_app;--> statement-breakpoint
-- Lepas Tahanan: the patient does not want it, or the proof was not true. No no-show mark: she never had a booking.
CREATE FUNCTION public.booking_hold_end(p_appointment uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.booking_hold_open(p_appointment);
BEGIN
  IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  PERFORM public.booking_hold_note(ap, 'ended', jsonb_build_object('reason', p_reason));
  PERFORM public.appointment_release(ap);
  UPDATE public.appointments SET hold_until = clock_timestamp() WHERE tenant_id = ap.tenant_id AND id = ap.id;
  PERFORM public.appointment_changed(ap, 'BookingHoldEnded', 'booking_hold_ended', '{}'::jsonb);
  RETURN jsonb_build_object('appointment_id', ap.id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_hold_end(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.booking_hold_end(uuid, text) TO clinic_app;--> statement-breakpoint
-- Tanpa DP: the front office lets this patient book without paying first (DEPOSIT-10).
CREATE FUNCTION public.booking_hold_waive(p_appointment uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.booking_hold_open(p_appointment);
BEGIN
  IF public.app_acting_role() NOT IN ('owner','manager','fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not waive a deposit' USING ERRCODE = '42501';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF NOT public.tenant_capability('new_booking') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant does not take new bookings now' USING ERRCODE = '42501';
  END IF;
  IF ap.channel = 'online' THEN -- ARCH-10, as in deposit_receive
    PERFORM public.real_patient_gate_assert(ap.tenant_id);
  END IF;
  PERFORM public.booking_hold_note(ap, 'waived', jsonb_build_object('reason', p_reason));
  UPDATE public.appointments SET state = 'booked', hold_until = NULL WHERE tenant_id = ap.tenant_id AND id = ap.id;
  PERFORM public.audit_append('money_correction', 'appointment', ap.id, 'success', 'booking_deposit_waived');
  PERFORM public.appointment_changed(ap, 'AppointmentBooked', 'appointment_booked', jsonb_build_object('catalog_version_id', ap.catalog_version_id, 'performer_staff_id', ap.performer_staff_id, 'channel', ap.channel));
  RETURN jsonb_build_object('appointment_id', ap.id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_hold_waive(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.booking_hold_waive(uuid, text) TO clinic_app;--> statement-breakpoint
-- An unpaid hold whose time is over.
CREATE FUNCTION public.booking_hold_lapsed(p_appointment uuid) RETURNS public.appointments
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
BEGIN
  IF ap.state <> 'held' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_held' USING ERRCODE = '55000';
  END IF;
  IF ap.hold_until > clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: hold_running' USING ERRCODE = '55000';
  END IF;
  RETURN ap;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_hold_lapsed(uuid) FROM PUBLIC;--> statement-breakpoint
-- Pesan Ulang: the same service at the same time, when it is still free; a new hold, so that the money is taken the ordinary way.
CREATE FUNCTION public.booking_hold_again(p_appointment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.booking_hold_lapsed(p_appointment);
  v public.catalog_versions;
  v_patient uuid := public.patient_canonical(ap.tenant_id, ap.patient_id);
  v_hold boolean;
  v_same boolean;
  r jsonb;
BEGIN
  SELECT n.* INTO v FROM public.catalog_versions o JOIN public.catalog_versions n ON n.tenant_id = o.tenant_id AND n.item_id = o.item_id AND n.state = 'active'
   WHERE o.tenant_id = ap.tenant_id AND o.id = ap.catalog_version_id;
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: service_gone' USING ERRCODE = '55000';
  END IF;
  IF ap.starts_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: start_passed' USING ERRCODE = '55000';
  END IF;
  v_hold := (public.deposit_setting(ap.branch_id, clock_timestamp())).enabled AND public.deposit_covered(ap.tenant_id, v.booking_dp_amount) AND public.deposit_due(v, v_patient);
  v_same := EXISTS (SELECT 1 FROM public.booking_pick(ap.tenant_id, ap.branch_id, v.id, ap.starts_at, ap.starts_at + make_interval(mins => public.booking_minutes(v)), ap.performer_staff_id));
  r := public.booking_create(ap.branch_id, v_patient, v.id, ap.starts_at, CASE WHEN v_same THEN ap.performer_staff_id END, 'staff', ap.source, ap.campaign, ap.note, v_hold);
  IF v_hold THEN
    UPDATE public.appointments SET hold_until = greatest(hold_until, public.booking_hold_until(starts_at, clock_timestamp())) WHERE tenant_id = ap.tenant_id AND id = (r ->> 'appointment_id')::uuid;
  END IF;
  PERFORM public.booking_hold_note(ap, 'rebooked', '{}'::jsonb, (r ->> 'appointment_id')::uuid);
  RETURN jsonb_build_object('appointment_id', r -> 'appointment_id', 'state', r -> 'state');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_hold_again(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.booking_hold_again(uuid) TO clinic_app;--> statement-breakpoint
-- DEPOSIT-12: money that came after the deadline is written down (amount, reference, outcome). It enters the books the ordinary way: Terima DP or Isi Saldo.
CREATE FUNCTION public.booking_hold_late_money(p_appointment uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.booking_hold_lapsed(p_appointment);
  v_sent timestamptz;
BEGIN
  IF public.app_acting_role() NOT IN ('owner','manager','fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not record money' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'sent_at' - 'amount' - 'reference' - 'outcome' <> '{}'::jsonb OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,11}$'
     OR coalesce(p ->> 'reference', '') !~ '^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$' OR coalesce(p ->> 'outcome', '') NOT IN ('same_time','other_time','balance','refund') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: late_money' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_sent := (p ->> 'sent_at')::timestamptz;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN v_sent := NULL;
  END;
  IF v_sent IS NULL OR v_sent > clock_timestamp() OR v_sent < ap.created_at - interval '1 minute' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: sent_at' USING ERRCODE = '22023';
  END IF;
  IF p ->> 'outcome' = 'same_time' AND NOT EXISTS (SELECT 1 FROM public.booking_hold_notes n WHERE n.tenant_id = ap.tenant_id AND n.appointment_id = ap.id AND n.kind = 'rebooked') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_rebooked' USING ERRCODE = '55000';
  END IF;
  PERFORM public.booking_hold_note(ap, 'late_money', p);
  PERFORM public.audit_append('money_correction', 'appointment', ap.id, 'success', 'booking_late_money');
  RETURN jsonb_build_object('appointment_id', ap.id, 'on_time', v_sent <= ap.hold_until);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_hold_late_money(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.booking_hold_late_money(uuid, jsonb) TO clinic_app;--> statement-breakpoint
-- One appointment: is a DP asked, was it waived, what was noted about the hold and about a late patient. The five writers of the calendar.
CREATE FUNCTION public.appointment_desk_facts(p_appointment uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
  ap public.appointments;
  v public.catalog_versions;
BEGIN
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not change appointments' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = a.tenant_id AND x.id = p_appointment;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, ap.branch_id);
  SELECT * INTO v FROM public.catalog_versions x WHERE x.tenant_id = a.tenant_id AND x.id = ap.catalog_version_id;
  RETURN jsonb_build_object('asked', ap.state IN ('held','booked','confirmed') AND (public.deposit_setting(ap.branch_id, clock_timestamp())).enabled AND public.appointment_deposit_asked(ap, v)
        AND NOT EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id),
    'amount', v.booking_dp_amount, 'expected_at', NULLIF(public.appointment_expected(ap), ap.starts_at),
    'reserved', EXISTS (SELECT 1 FROM public.resource_reservations r WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.active),
    'notes', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', n.kind, 'at', n.recorded_at, 'by', s.display_name, 'sent_at', n.sent_at, 'on_time', n.sent_at <= ap.hold_until, 'amount', n.amount,
                         'reference', n.reference, 'outcome', n.outcome, 'reason', n.reason, 'new_id', n.new_appointment_id) ORDER BY n.recorded_at, n.id)
                         FROM public.booking_hold_notes n JOIN public.staff s ON s.tenant_id = n.tenant_id AND s.id = n.recorded_by WHERE n.tenant_id = ap.tenant_id AND n.appointment_id = ap.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_desk_facts(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.appointment_desk_facts(uuid) TO clinic_app;--> statement-breakpoint
-- Online bookings whose DP did not come in time, of the last 14 days, until the front office did something with them ('Lewat batas DP').
CREATE FUNCTION public.booking_hold_desk(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
BEGIN
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not change appointments' USING ERRCODE = '42501';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', ap.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'service_name', v.name, 'starts_at', ap.starts_at, 'ends_at', ap.ends_at,
                                      'hold_until', ap.hold_until, 'amount', v.booking_dp_amount) ORDER BY ap.starts_at, ap.id)
      FROM public.appointments ap JOIN public.patients pt ON pt.tenant_id = ap.tenant_id AND pt.id = public.patient_canonical(ap.tenant_id, ap.patient_id)
      JOIN public.catalog_versions v ON v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id
     WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch AND ap.state = 'held' AND ap.channel = 'online' AND ap.hold_until <= clock_timestamp() AND ap.hold_until > clock_timestamp() - interval '14 days'
       AND NOT EXISTS (SELECT 1 FROM public.booking_hold_notes n WHERE n.tenant_id = ap.tenant_id AND n.appointment_id = ap.id AND n.kind IN ('ended','rebooked','late_money'))), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.booking_hold_desk(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.booking_hold_desk(uuid) TO clinic_app;--> statement-breakpoint
-- deposit_desk: 0272 body with the DPs of patients who did not come (rulebook 44)
CREATE OR REPLACE FUNCTION public.deposit_desk(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  v_mask boolean := a.role = 'auditor';
BEGIN
  RETURN jsonb_build_object('role', a.role, 'staff_id', a.staff_id, 'deposits', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', d.id, 'branch_id', d.branch_id, 'patient', public.kasir_patient_json(d.tenant_id, d.patient_id, v_mask), 'amount', d.amount, 'method', d.method,
             'service', cv.name, 'starts_at', ap.starts_at, 'appointment_id', d.appointment_id, 'visit_id', v.id, 'received_at', d.received_at, 'group', g.name,
             'cause', c.cause, 'since', coalesce(c.confirmed_at, c.opened_at, d.received_at),
             'claimable', CASE WHEN g.name IN ('waiting','balance') THEN public.deposit_claimable(d) END,
             'refund_id', r.id, 'refund_state', r.state, 'asked_at', r.requested_at, 'due_at', r.requested_at + interval '7 days', 'refund_amount', r.amount,
             'care', CASE WHEN g.name = 'stuck' THEN public.visit_has_care(d.tenant_id, v.id) END) ORDER BY coalesce(r.requested_at, c.opened_at, ap.starts_at, d.received_at), d.id)
      FROM public.booking_deposits d
      LEFT JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
      LEFT JOIN public.catalog_versions cv ON cv.tenant_id = d.tenant_id AND cv.id = d.catalog_version_id
      LEFT JOIN public.visits v ON v.tenant_id = d.tenant_id AND v.appointment_id = d.appointment_id
      LEFT JOIN public.deposit_claims c ON c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.state <> 'closed'
      LEFT JOIN public.refunds r ON r.tenant_id = c.tenant_id AND r.id = c.refund_id AND r.state IN ('requested','approved')
      CROSS JOIN LATERAL (SELECT CASE WHEN r.id IS NOT NULL THEN 'asked' WHEN c.state = 'waiting' THEN 'waiting' WHEN c.state = 'unconfirmed' THEN 'unconfirmed'
             WHEN c.state = 'balance' THEN 'balance' WHEN d.state <> 'held' THEN NULL WHEN d.appointment_id IS NULL THEN 'imported'
             WHEN v.id IS NOT NULL AND v.closed_at IS NULL THEN 'arrived' WHEN v.id IS NOT NULL THEN 'stuck'
             -- rulebook 44: she did not come and nobody decided by closing
             WHEN ap.state IN ('booked','confirmed') AND (ap.starts_at AT TIME ZONE (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id))::date
                    < (clock_timestamp() AT TIME ZONE (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id))::date THEN 'missed' END AS name) g
     WHERE d.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR d.branch_id = a.branch_id) AND g.name IS NOT NULL
       AND (g.name <> 'balance' OR public.deposit_claimable(d) > 0
             AND NOT EXISTS (SELECT 1 FROM public.refunds pr WHERE pr.tenant_id = c.tenant_id AND pr.id = c.refund_id AND pr.state = 'paid'))), '[]'::jsonb),
    'forfeited', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'branch_id', d.branch_id, 'patient', public.kasir_patient_json(d.tenant_id, d.patient_id, v_mask), 'amount', d.amount,
             'service', cv.name, 'starts_at', ap.starts_at, 'at', d.decided_at, 'code', d.decision_code, 'by', s.display_name, 'mine', d.decided_by = a.staff_id) ORDER BY d.decided_at DESC, d.id)
      FROM public.booking_deposits d JOIN public.staff s ON s.tenant_id = d.tenant_id AND s.id = d.decided_by
      LEFT JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
      LEFT JOIN public.catalog_versions cv ON cv.tenant_id = d.tenant_id AND cv.id = d.catalog_version_id
     WHERE d.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR d.branch_id = a.branch_id) AND d.state = 'forfeited' AND d.decided_at > clock_timestamp() - interval '12 months'
       AND NOT EXISTS (SELECT 1 FROM public.deposit_corrections x WHERE x.tenant_id = d.tenant_id AND x.deposit_id = d.id)), '[]'::jsonb),
    'corrections', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'branch_id', x.branch_id, 'patient', public.kasir_patient_json(d.tenant_id, d.patient_id, v_mask), 'amount', x.amount,
             'kind', x.kind, 'reason', CASE WHEN v_mask THEN NULL ELSE x.reason END, 'at', x.decided_at, 'by', s.display_name, 'reversed_at', x.reversed_at) ORDER BY x.decided_at DESC, x.id)
      FROM public.deposit_corrections x JOIN public.booking_deposits d ON d.tenant_id = x.tenant_id AND d.id = x.deposit_id JOIN public.staff s ON s.tenant_id = x.tenant_id AND s.id = x.decided_by
     WHERE x.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) AND x.decided_at > clock_timestamp() - interval '12 months'), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- appointments_window: 0067 body: the room of a moved late patient, not the one given back
CREATE OR REPLACE FUNCTION public.appointments_window(p_branch uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc','doctor','nurse','therapist']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the calendar' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 62 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: dates' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object(
    'appointments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', ap.id, 'state', ap.state, 'starts_at', ap.starts_at, 'ends_at', ap.ends_at, 'hold_until', ap.hold_until,
               'no_show_from', public.appointment_no_show_from(ap), 'expected_at', NULLIF(public.appointment_expected(ap), ap.starts_at), 'channel', ap.channel,
               'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn,
               'service_name', v.name, 'version_id', v.id, 'performer_id', ap.performer_staff_id, 'performer_name', s.display_name,
               'rooms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) ORDER BY x.name)
                                    FROM public.resource_reservations r JOIN public.rooms x ON x.tenant_id = r.tenant_id AND x.id = r.resource_id
                                   WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'room' AND (r.active OR NOT EXISTS (SELECT 1 FROM public.resource_reservations q WHERE q.tenant_id = r.tenant_id AND q.appointment_id = r.appointment_id AND q.active))), '[]'::jsonb),
               'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.label) ORDER BY x.label)
                                      FROM public.resource_reservations r JOIN public.branch_devices x ON x.tenant_id = r.tenant_id AND x.id = r.resource_id
                                     WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'device' AND (r.active OR NOT EXISTS (SELECT 1 FROM public.resource_reservations q WHERE q.tenant_id = r.tenant_id AND q.appointment_id = r.appointment_id AND q.active))), '[]'::jsonb))
             ORDER BY ap.starts_at, ap.id)
        FROM public.appointments ap
        JOIN public.patients pt ON pt.tenant_id = ap.tenant_id AND pt.id = public.patient_canonical(ap.tenant_id, ap.patient_id) -- T-042
        JOIN public.catalog_versions v ON v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id
        JOIN public.staff s ON s.tenant_id = ap.tenant_id AND s.id = ap.performer_staff_id
       WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch
         AND (ap.starts_at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to
         AND NOT (ap.state = 'held' AND ap.hold_until <= clock_timestamp())), '[]'::jsonb),
    'performers', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s
       WHERE s.tenant_id = a.tenant_id AND public.roster_staff_at(a.tenant_id, s.id, p_branch)
         AND EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = p_branch
                       AND sb.role IN ('doctor','nurse','therapist'))), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- appointment_detail: 0262 body: the room of a moved late patient, not the one given back
CREATE OR REPLACE FUNCTION public.appointment_detail(p_appointment uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record;
  ap public.appointments;
  b public.branches;
  d public.booking_deposits;
  v_now timestamptz := clock_timestamp();
  v_write boolean;
  v_money boolean;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc','doctor','nurse','therapist']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the calendar' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO ap FROM public.appointments WHERE tenant_id = a.tenant_id AND id = p_appointment;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, ap.branch_id);
  v_write := a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']);
  v_money := public.deposit_readable(a.tenant_id, ap.branch_id);
  IF v_write THEN
    SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.appointment_id = ap.id;
  END IF;
  RETURN (
    SELECT jsonb_build_object(
             'id', ap.id, 'branch_id', b.id, 'branch_name', b.name, 'timezone', b.timezone, 'now', v_now,
             'state', ap.state, 'starts_at', ap.starts_at, 'ends_at', ap.ends_at, 'hold_until', ap.hold_until,
             'no_show_from', public.appointment_no_show_from(ap), 'channel', ap.channel,
             'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn,
             'service_name', v.name, 'version_id', v.id, 'performer_id', ap.performer_staff_id, 'performer_name', s.display_name,
             'movable', v.state = 'active' AND EXISTS (SELECT 1 FROM public.branch_services bs WHERE bs.tenant_id = v.tenant_id AND bs.branch_id = ap.branch_id AND bs.item_id = v.item_id),
             'rooms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) ORDER BY x.name)
                                  FROM public.resource_reservations r JOIN public.rooms x ON x.tenant_id = r.tenant_id AND x.id = r.resource_id
                                 WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'room' AND (r.active OR NOT EXISTS (SELECT 1 FROM public.resource_reservations q WHERE q.tenant_id = r.tenant_id AND q.appointment_id = r.appointment_id AND q.active))), '[]'::jsonb),
             'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.label) ORDER BY x.label)
                                    FROM public.resource_reservations r JOIN public.branch_devices x ON x.tenant_id = r.tenant_id AND x.id = r.resource_id
                                   WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'device' AND (r.active OR NOT EXISTS (SELECT 1 FROM public.resource_reservations q WHERE q.tenant_id = r.tenant_id AND q.appointment_id = r.appointment_id AND q.active))), '[]'::jsonb),
             'moved_to', ap.rescheduled_to,
             'moved_from', (SELECT jsonb_build_object('id', o.id, 'starts_at', o.starts_at, 'deposit', CASE WHEN v_write THEN
                                     (SELECT CASE WHEN x.state = 'held' THEN 'waiting' ELSE x.state END FROM public.booking_deposits x WHERE x.tenant_id = o.tenant_id AND x.appointment_id = o.id) END)
                              FROM public.appointments o WHERE o.tenant_id = ap.tenant_id AND o.branch_id = ap.branch_id AND o.rescheduled_to = ap.id LIMIT 1),
             'note', CASE WHEN v_write THEN ap.note END,
             'reason', CASE WHEN v_write THEN ap.state_reason END,
             'permit_expired', v_write AND public.appointment_live(ap)
                               AND public.booking_permit_expired(ap.tenant_id, ap.performer_staff_id, ap.branch_id, (ap.starts_at AT TIME ZONE b.timezone)::date),
             'deposit', CASE WHEN d.id IS NOT NULL THEN jsonb_build_object(
                          'id', CASE WHEN v_money THEN d.id END, 'amount', CASE WHEN v_money THEN d.amount END,
                          'state', d.state, 'cutoff_hours', d.cutoff_hours, 'cutoff_at', ap.starts_at - make_interval(hours => d.cutoff_hours),
                          'result_now', CASE WHEN d.state = 'held' THEN
                             CASE WHEN EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.state = 'waiting') THEN 'waiting'
                                  ELSE (public.deposit_change_result(ap, d, false, a.role)).result END END,
                          -- P07: what 'Tidak Datang' does (the visits of that day are counted, the time is not)
                          'no_show_now', CASE WHEN d.state = 'held' AND ap.state IN ('booked','confirmed') THEN (public.deposit_change_result(ap, d, true, a.role)).result END,
                          'visited', CASE WHEN d.state = 'held' AND ap.state IN ('booked','confirmed') THEN public.appointment_visited(ap) END) END)
      FROM public.patients pt
      JOIN public.catalog_versions v ON v.tenant_id = pt.tenant_id AND v.id = ap.catalog_version_id
      JOIN public.staff s ON s.tenant_id = pt.tenant_id AND s.id = ap.performer_staff_id
     WHERE pt.tenant_id = ap.tenant_id AND pt.id = public.patient_canonical(ap.tenant_id, ap.patient_id));
END
$$;
