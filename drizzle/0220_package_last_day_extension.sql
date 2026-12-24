
-- P18 part 1 of 2 (R3, money; PR-20, BILL-10, SET-49; RULEBOOK nos. 34 and 36, provisional: see FUTURE-CHANGES.md):
-- (1) the last day of a package counts until midnight at the branch that sold it: package_ends_at / package_last_day read it from the stored
--     validity_end, which keeps the clock time of the sale. Nothing stored changes, so packages already sold get the rest of their last day.
-- (2) a session reserved on a visit that opened on or before the last day keeps the package open until that visit closes (the scan skips it).
-- (3) package_extensions: every extension and restore as an insert-only row; packages.validity_end moves only to match one.
-- (4) package_extend, package_restore, package_extension_get, package_expiring.
-- The journal and sub-ledger side of a restore is in part 2 (it replaces the same two ledger functions once).
CREATE TABLE "package_extensions" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"package_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"days" integer NOT NULL,
	"lost_from" date,
	"lost_until" date,
	"doctor_staff_id" uuid,
	"old_end" timestamp with time zone NOT NULL,
	"new_end" timestamp with time zone NOT NULL,
	"restored_package_id" uuid,
	"amount" bigint,
	"reason" text NOT NULL,
	"command_key" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_as" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "package_extensions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "package_extensions_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "package_extensions_check" CHECK ("package_extensions"."kind" in ('patient','clinic','medical','restore') and "package_extensions"."days" between 1 and 1095
      and "package_extensions"."new_end" > "package_extensions"."old_end" and "package_extensions"."created_as" in ('owner','manager')
      and ("package_extensions"."kind" in ('clinic','restore')) = ("package_extensions"."lost_from" is not null)
      and ("package_extensions"."lost_from" is null) = ("package_extensions"."lost_until" is null)
      and ("package_extensions"."lost_from" is null or "package_extensions"."days" = "package_extensions"."lost_until" - "package_extensions"."lost_from" + 1)
      and ("package_extensions"."kind" = 'medical') = ("package_extensions"."doctor_staff_id" is not null)
      and ("package_extensions"."kind" <> 'medical' or "package_extensions"."created_as" = 'owner')
      and ("package_extensions"."kind" = 'restore') = ("package_extensions"."restored_package_id" is not null) and ("package_extensions"."kind" = 'restore') = ("package_extensions"."amount" is not null)
      and ("package_extensions"."amount" is null or "package_extensions"."amount" between 1 and 1000000000000)
      and length(btrim("package_extensions"."reason")) between 3 and 500 and "package_extensions"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
ALTER TABLE "packages" ADD COLUMN "restored_from_id" uuid;--> statement-breakpoint
ALTER TABLE "packages" ADD CONSTRAINT "packages_restored_from_fk" FOREIGN KEY ("tenant_id","restored_from_id") REFERENCES "public"."packages"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "packages_restored_from_key" ON "packages" USING btree ("tenant_id","restored_from_id") WHERE "packages"."restored_from_id" is not null;--> statement-breakpoint
ALTER TABLE "package_extensions" ADD CONSTRAINT "package_extensions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_extensions" ADD CONSTRAINT "package_extensions_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_extensions" ADD CONSTRAINT "package_extensions_package_fk" FOREIGN KEY ("tenant_id","package_id") REFERENCES "public"."packages"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_extensions" ADD CONSTRAINT "package_extensions_restored_fk" FOREIGN KEY ("tenant_id","restored_package_id") REFERENCES "public"."packages"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_extensions" ADD CONSTRAINT "package_extensions_doctor_fk" FOREIGN KEY ("tenant_id","doctor_staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_extensions" ADD CONSTRAINT "package_extensions_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "package_extensions_package_idx" ON "package_extensions" USING btree ("tenant_id","package_id");--> statement-breakpoint
CREATE UNIQUE INDEX "package_extensions_once_key" ON "package_extensions" USING btree ("tenant_id","package_id","kind") WHERE "package_extensions"."kind" in ('patient','restore');--> statement-breakpoint
-- A restored package has no invoice of its own (its money is the balance that left with the restore), as an imported one has none.
ALTER TABLE "packages" DROP CONSTRAINT "packages_check";--> statement-breakpoint
ALTER TABLE "packages" ADD CONSTRAINT "packages_check" CHECK ("packages"."state" in ('active','expired','cancelled') and "packages"."price" between 1 and 1000000000000
      and "packages"."min_dp" between 1 and "packages"."price" and "packages"."moved_to_balance" between 0 and "packages"."price"
      and (("packages"."state" = 'active') = ("packages"."closed_at" is null))
      and ("packages"."state" = 'active' or "packages"."close_reason" is not null and "packages"."paid_unused_moved" >= 0 and "packages"."remainder_cancelled" >= 0)
      and "packages"."vat_reversed_amount" >= 0 and (("packages"."vat_reversed_amount" > 0) = ("packages"."vat_reversed_at" is not null))
      and ((not "packages"."is_opening" and "packages"."restored_from_id" is null and "packages"."invoice_id" is not null and "packages"."invoice_line_id" is not null and "packages"."opening_batch_id" is null and "packages"."opening_historical_used_count" = 0)
        or (not "packages"."is_opening" and "packages"."restored_from_id" is not null and "packages"."invoice_id" is null and "packages"."invoice_line_id" is null and "packages"."opening_batch_id" is null and "packages"."opening_historical_used_count" = 0)
        or ("packages"."is_opening" and "packages"."restored_from_id" is null and "packages"."invoice_id" is null and "packages"."invoice_line_id" is null and "packages"."opening_batch_id" is not null and "packages"."opening_historical_used_count" >= 0)));--> statement-breakpoint
-- The balance pays a restore (to_package_restore, out); from_session_reversal (in) belongs to part 2.
ALTER TABLE "balance_entries" DROP CONSTRAINT "balance_entries_check";--> statement-breakpoint
ALTER TABLE "balance_entries" ADD CONSTRAINT "balance_entries_check" CHECK ("balance_entries"."kind" in ('top_up','use','from_expiry','from_cancel','from_interrupted_treatment','from_substitution','from_refund','dp_transfer','cash_refund','opening_balance','opening_reversal','to_package_restore','from_session_reversal') and "balance_entries"."amount" <> 0 and "balance_entries"."balance_after" >= 0
      and ("balance_entries"."kind" in ('use','cash_refund','opening_reversal','to_package_restore')) = ("balance_entries"."amount" < 0)
      and not "balance_entries"."vat_settled"
      and num_nonnulls("balance_entries"."payment_id", "balance_entries"."charge_id", "balance_entries"."source_id") = 1
      and ("balance_entries"."source_kind" is null) = ("balance_entries"."source_id" is null) and ("balance_entries"."source_kind" is null or "balance_entries"."source_kind" ~ '^[a-z][a-z_]{1,40}$')
      and ("balance_entries"."kind" = 'use') = ("balance_entries"."payment_id" is not null)
      and ("balance_entries"."reason" is null or length(btrim("balance_entries"."reason")) between 3 and 500)
      and "balance_entries"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$');--> statement-breakpoint

ALTER TABLE public.package_extensions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY package_extensions_read ON public.package_extensions FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.package_readable(tenant_id));--> statement-breakpoint
GRANT SELECT (id, tenant_id, branch_id, package_id, kind, days, lost_from, lost_until, old_end, new_end, restored_package_id, amount, command_key, created_by, created_as, created_at) ON public.package_extensions TO clinic_app;--> statement-breakpoint
CREATE POLICY package_extensions_operator_read ON public.package_extensions FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.package_extensions', tenant_id, id));--> statement-breakpoint
GRANT SELECT (id, tenant_id, branch_id, package_id, kind, days, lost_from, lost_until, old_end, new_end, restored_package_id, amount, command_key, created_by, created_as, created_at) ON public.package_extensions TO clinic_operator;--> statement-breakpoint
GRANT SELECT (restored_from_id) ON public.packages TO clinic_app;--> statement-breakpoint
GRANT SELECT (restored_from_id) ON public.packages TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.package_extensions', 'tenant-shared', 'cashier', '{owner,finance,auditor,manager,fo_cashier}', 'package_extend, package_restore (src/modules/packages/extension)', 'the branch that sold the package (tenant-wide read, as packages)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.package_extensions', 'personal');--> statement-breakpoint
CREATE FUNCTION public.package_extensions_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'package extensions are never changed or deleted' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_extensions_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER package_extensions_guard BEFORE INSERT OR UPDATE OR DELETE ON public.package_extensions FOR EACH ROW EXECUTE FUNCTION public.package_extensions_guard();--> statement-breakpoint
ALTER TABLE public.package_extensions ENABLE ALWAYS TRIGGER package_extensions_guard;--> statement-breakpoint
CREATE TRIGGER package_extensions_no_truncate BEFORE TRUNCATE ON public.package_extensions FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.package_extensions ENABLE ALWAYS TRIGGER package_extensions_no_truncate;--> statement-breakpoint

-- ── (1) the last day ──
CREATE FUNCTION public.package_last_day(pk public.packages) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (pk.validity_end AT TIME ZONE b.timezone)::date FROM public.branches b WHERE b.tenant_id = pk.tenant_id AND b.id = pk.sold_branch_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_last_day(public.packages) FROM PUBLIC;--> statement-breakpoint
-- The first instant after the last day, in the zone of the branch that sold it. Never before validity_end.
CREATE FUNCTION public.package_ends_at(pk public.packages) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ((pk.validity_end AT TIME ZONE b.timezone)::date + 1)::timestamp AT TIME ZONE b.timezone FROM public.branches b WHERE b.tenant_id = pk.tenant_id AND b.id = pk.sold_branch_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_ends_at(public.packages) FROM PUBLIC;--> statement-breakpoint

-- package_locked: from 0091
CREATE OR REPLACE FUNCTION public.package_locked(p_tenant uuid, p_package uuid) RETURNS public.packages
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  pk public.packages;
BEGIN
  SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = p_tenant AND x.id = p_package FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: package not found' USING ERRCODE = 'P0002';
  END IF;
  IF pk.state <> 'active' OR public.package_ends_at(pk) <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_PACKAGE_EXPIRED: package' USING ERRCODE = 'P0422';
  END IF;
  RETURN pk;
END
$$;--> statement-breakpoint
-- The last day a medical extension may reach: the sale day plus the maximum of SET-8.
CREATE FUNCTION public.package_medical_until(pk public.packages) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.tax_local_date(pk.tenant_id, pk.created_at, pk.sold_branch_id) + (d.spec ->> 'max')::integer FROM public.setting_defs d WHERE d.key = 'SET-8'
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_medical_until(public.packages) FROM PUBLIC;--> statement-breakpoint
-- ── (2) the scan ──
-- package_expiry_scan_tenant: from 0194
CREATE OR REPLACE FUNCTION public.package_expiry_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  c record;
  pk public.packages;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the expiry scan runs unbound' USING ERRCODE = '42501';
  END IF;
  FOR c IN SELECT x.tenant_id, x.id FROM public.packages x JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.sold_branch_id
            WHERE x.tenant_id = p_tenant AND x.state = 'active'
              AND x.validity_end <= coalesce((p_today + 1)::timestamp AT TIME ZONE b.timezone, clock_timestamp())
              AND public.package_ends_at(x) <= coalesce((p_today + 1)::timestamp AT TIME ZONE b.timezone, clock_timestamp()) -- the last day is over
            ORDER BY x.tenant_id, x.validity_end, x.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || c.tenant_id::text, 0));
    SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = c.tenant_id AND x.id = c.id FOR UPDATE;
    CONTINUE WHEN pk.state <> 'active'
      OR EXISTS (SELECT 1 FROM public.package_sessions s JOIN public.treatment_executions e ON e.tenant_id = s.tenant_id AND e.id = s.reserved_execution_id
                  WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND e.state IN ('started','paused'))
      -- a session reserved on a visit that opened in time keeps the package until that visit closes
      OR EXISTS (SELECT 1 FROM public.package_sessions s JOIN public.visits v ON v.tenant_id = s.tenant_id AND v.id = s.reserved_visit_id
                  WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'reserved' AND v.closed_at IS NULL AND v.checked_in_at < public.package_ends_at(pk));
    PERFORM public.package_close_do(pk, 'expired', 'validity_end', pk.created_by, pk.created_as, clock_timestamp());
    PERFORM public.package_audit_service(pk.tenant_id, 'money_correction', 'package', pk.id, 'success', 'package_expired');
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint
-- package_substitution_pending: from 0159
CREATE OR REPLACE FUNCTION public.package_substitution_pending() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.package_actor(ARRAY['doctor','facility_head']);
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', u.id, 'requested_at', u.created_at, 'patient', public.kasir_patient_json(pk.tenant_id, pk.patient_id, false),
      'package', cv.name, 'seq', s.seq, 'old_service', ov.name, 'new_service', nv.name,
      'old_value', u.old_value, 'new_price', u.new_price, 'difference', u.difference, 'reason', u.reason,
      'requested_by', st.display_name, 'requested_as', u.requested_as, 'own', u.requested_by = a.staff_id)
      ORDER BY u.created_at, u.id)
    FROM public.package_substitutions u
    JOIN public.packages pk ON pk.tenant_id = u.tenant_id AND pk.id = u.package_id
    JOIN public.package_sessions s ON s.tenant_id = u.tenant_id AND s.id = u.session_id
    JOIN public.catalog_versions cv ON cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
    LEFT JOIN public.catalog_versions ov ON ov.tenant_id = u.tenant_id AND ov.item_id = u.old_service_item_id AND ov.state = 'active'
    LEFT JOIN public.catalog_versions nv ON nv.tenant_id = u.tenant_id AND nv.item_id = u.new_service_item_id AND nv.state = 'active'
    LEFT JOIN public.staff st ON st.tenant_id = u.tenant_id AND st.id = u.requested_by
   WHERE u.tenant_id = a.tenant_id AND u.branch_id = a.branch_id AND u.state = 'pending'
     AND pk.state = 'active' AND public.package_ends_at(pk) > clock_timestamp()), '[]'::jsonb); -- review L2: only what the decider can still decide
END
$$;--> statement-breakpoint
-- package_paid: from 0141
CREATE OR REPLACE FUNCTION public.package_paid(pk public.packages) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT greatest(
    0,
    (CASE WHEN pk.is_opening OR pk.restored_from_id IS NOT NULL THEN pk.price ELSE public.kasir_line_paid(pk.tenant_id, pk.invoice_line_id) END)
    - pk.moved_to_balance
  )::bigint
$$;--> statement-breakpoint
-- ── (3) the end moves by an extension only ──
-- packages_guard: from 0141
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
-- package_row: a package without an invoice (imported or restored) was dropped by the inner join; it is a row like any other now.
-- package_row: from 0098
CREATE OR REPLACE FUNCTION public.package_row(pk public.packages) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', pk.id, 'name', cv.name, 'price', pk.price, 'paid', public.package_paid(pk), 'min_dp', pk.min_dp,
    'state', pk.state, 'validity_end', pk.validity_end, 'last_day', public.package_last_day(pk), 'ended', public.package_ends_at(pk) <= clock_timestamp(),
    'restored_from_id', pk.restored_from_id, 'extended', EXISTS (SELECT 1 FROM public.package_extensions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id AND x.kind <> 'restore'), 'invoice_id', pk.invoice_id, 'invoice_number', i.number,
    'outstanding', public.kasir_outstanding(pk.tenant_id, pk.invoice_id),
    'sold_branch', jsonb_build_object('id', b.id, 'name', b.name),
    'redeemed', (SELECT count(*) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'redeemed'),
    'reserved', (SELECT count(*) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'reserved'),
    'unlocked_value', greatest(0, public.package_paid(pk) - public.package_taken(pk)),
    'next_need', (SELECT greatest(0, public.package_taken(pk) + s.allocated_value - public.package_paid(pk)) FROM public.package_sessions s
                   WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'available' ORDER BY s.seq LIMIT 1),
    'paid_unused_moved', pk.paid_unused_moved, 'remainder_cancelled', pk.remainder_cancelled,
    -- T-082 (PR-93, 17:198): the sharing snapshot, the active beneficiaries (masked for the auditor, IAM-12) and who may add one
    'sharing_allowed', pk.sharing_allowed,
    'can_share', pk.sharing_allowed AND pk.state = 'active' AND public.app_acting_role() IN ('owner','manager','fo_cashier'),
    'beneficiaries', coalesce((SELECT jsonb_agg(jsonb_build_object('id', bn.id, 'patient', public.kasir_patient_json(bn.tenant_id, bn.patient_id, public.app_acting_role() = 'auditor'),
                                'granted_at', bn.granted_at) ORDER BY bn.granted_at, bn.id)
                                FROM public.package_beneficiaries bn WHERE bn.tenant_id = pk.tenant_id AND bn.package_id = pk.id AND bn.removed_at IS NULL
                                 AND public.patient_canonical(bn.tenant_id, bn.patient_id) <> public.patient_canonical(pk.tenant_id, pk.patient_id)), '[]'::jsonb),
    'sessions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'seq', s.seq, 'service_item_id', s.service_item_id, 'service', sv.name,
                          'value', s.allocated_value, 'state', s.state, 'visit_id', s.reserved_visit_id, 'redeemed_at', s.redeemed_at,
                          'patient', public.kasir_patient_json(s.tenant_id, s.beneficiary_patient_id, public.app_acting_role() = 'auditor'), -- T-082: who redeemed
                          'redeemed_branch', (SELECT bb.name FROM public.branches bb WHERE bb.tenant_id = s.tenant_id AND bb.id = s.redeemed_branch_id),
                          'pending_substitution', EXISTS (SELECT 1 FROM public.package_substitutions u WHERE u.tenant_id = s.tenant_id AND u.session_id = s.id AND u.state = 'pending'))
                          ORDER BY s.seq)
                          FROM public.package_sessions s
                          LEFT JOIN public.catalog_versions sv ON sv.tenant_id = s.tenant_id AND sv.item_id = s.service_item_id AND sv.state = 'active'
                         WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id), '[]'::jsonb))
    FROM public.catalog_versions cv CROSS JOIN public.branches b LEFT JOIN public.invoices i ON i.tenant_id = pk.tenant_id AND i.id = pk.invoice_id
   WHERE cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
     AND b.tenant_id = pk.tenant_id AND b.id = pk.sold_branch_id
$$;--> statement-breakpoint
-- package_patient_get: from 0162
CREATE OR REPLACE FUNCTION public.package_patient_get(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  v_patient uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_patient := public.patient_canonical(a.tenant_id, p_patient);
  RETURN jsonb_build_object('patient', public.kasir_patient_json(a.tenant_id, v_patient, a.role = 'auditor'), 'role', a.role,
    'can_reserve', a.role IN ('fo_cashier','manager'), 'can_cancel', a.role IN ('owner','manager'), 'can_top_up', a.role IN ('owner','manager','fo_cashier','finance'),
    'balance', public.balance_of(a.tenant_id, v_patient),
    'packages', coalesce((SELECT jsonb_agg(public.package_row(pk) ORDER BY (pk.state = 'active') DESC, pk.created_at DESC)
                            FROM public.packages pk WHERE pk.tenant_id = a.tenant_id AND pk.patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient))), '[]'::jsonb),
    -- T-082 (r1 P1-3): packages shared with this patient — a beneficiary projection: no invoice or billing fields, no other
    -- beneficiaries, the owner masked for the auditor, a session's visit and patient only for this patient's own reservations.
    'shared_packages', coalesce((SELECT jsonb_agg(jsonb_build_object('id', pk.id, 'name', cv.name, 'state', pk.state, 'validity_end', pk.validity_end, 'last_day', public.package_last_day(pk), 'ended', public.package_ends_at(pk) <= clock_timestamp(),
        'sold_branch', jsonb_build_object('id', b.id, 'name', b.name),
        'shared_from', public.kasir_patient_json(pk.tenant_id, pk.patient_id, a.role = 'auditor'),
        'redeemed', (SELECT count(*) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'redeemed'),
        'reserved', (SELECT count(*) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'reserved'),
        'unlocked_value', greatest(0, public.package_paid(pk) - public.package_taken(pk)),
        'next_need', (SELECT greatest(0, public.package_taken(pk) + s.allocated_value - public.package_paid(pk)) FROM public.package_sessions s
                       WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'available' ORDER BY s.seq LIMIT 1),
        'can_reserve', a.role IN ('fo_cashier','manager'), 'can_cancel', false, 'can_share', false,
        'sessions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'seq', s.seq, 'service_item_id', s.service_item_id, 'service', sv.name, 'state', s.state,
                               'visit_id', CASE WHEN s.beneficiary_patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient)) THEN s.reserved_visit_id END,
                               'mine', coalesce(s.beneficiary_patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient)), false)) ORDER BY s.seq)
                               FROM public.package_sessions s
                               LEFT JOIN public.catalog_versions sv ON sv.tenant_id = s.tenant_id AND sv.item_id = s.service_item_id AND sv.state = 'active'
                              WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id), '[]'::jsonb))
        ORDER BY pk.created_at DESC)
        FROM public.packages pk
        JOIN public.catalog_versions cv ON cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
        JOIN public.branches b ON b.tenant_id = pk.tenant_id AND b.id = pk.sold_branch_id
       WHERE pk.tenant_id = a.tenant_id AND pk.state = 'active' AND pk.sharing_allowed
         AND public.package_beneficiary_active(a.tenant_id, pk.id, v_patient)), '[]'::jsonb),
    -- HYG-AUDIT-39 W7: interrupted treatments (medical or clinic stop) of the patient whose paid value has not moved to the balance yet and
    -- that no package session covers: the rows "Pindahkan ke Saldo" (interrupted_to_balance) acts on. The writer's own roles may move; the
    -- branch roles see their active branch only. Service name and time only: no stop reason (no clinical content).
    'can_move_interrupted', a.role IN ('owner','manager','fo_cashier'),
    'interrupted', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'finished_at', x.finished_at, 'service', x.service,
                                                             'branch', jsonb_build_object('id', x.branch_id, 'name', x.branch_name)) ORDER BY x.finished_at DESC, x.id)
        FROM (SELECT e.id, e.finished_at, cv.name AS service, b.id AS branch_id, b.name AS branch_name
                FROM public.treatment_executions e
                JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
                JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
                JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
               WHERE e.tenant_id = a.tenant_id AND v.patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient))
                 AND (a.branch_id IS NULL OR v.branch_id = a.branch_id)
                 AND e.state = 'finished' AND e.outcome IN ('medical_stop','clinic_stop')
                 AND NOT public.package_execution_covered(e.tenant_id, e.id)
                 AND NOT EXISTS (SELECT 1 FROM public.balance_entries be WHERE be.tenant_id = e.tenant_id AND be.source_kind = 'treatment_execution' AND be.source_id = e.id)
               ORDER BY e.finished_at DESC, e.id LIMIT 20) x), '[]'::jsonb),
    'visits', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'checked_in_at', v.checked_in_at) ORDER BY v.checked_in_at DESC)
                          FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.closed_at IS NULL AND v.branch_id = a.branch_id
                           AND v.patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient))), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- followup_scan_tenant: from 0194
CREATE OR REPLACE FUNCTION public.followup_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  t record;
  c record;
  v_now timestamptz := clock_timestamp();
  r record;
  v_today date;
  v_exp date;
  v_d integer;
  v_k integer;
  v_step text;
  v_paid bigint;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'followup_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR t IN SELECT tr.id AS tenant_id FROM public.tenants_registry tr WHERE tr.id = p_tenant AND tr.lifecycle_state IN ('onboarding','live','suspended') ORDER BY tr.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || t.tenant_id::text, 0));
    -- control_due (Scenario PR-30): a scheduled free control whose source line is issued and not refunded, from control_date − 2 to valid_until
    FOR c IN SELECT cc.id, cc.branch_id, cc.patient_id, cc.control_date, cc.valid_until, il.invoice_id, il.plan_item_id
               FROM public.consultation_controls cc
               JOIN public.invoice_lines il ON il.tenant_id = cc.tenant_id AND il.id = cc.invoice_line_id
               JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id AND i.state = 'issued'
              WHERE cc.tenant_id = t.tenant_id AND cc.state = 'scheduled'
                AND NOT public.consultation_line_refunded(cc.tenant_id, cc.invoice_line_id, NULL, 0) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < c.control_date - 2 OR v_today > c.valid_until;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'control_due', 'consultation_control', c.id, 'due', 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id,
          (SELECT pi.plan_id FROM public.plan_items pi WHERE pi.tenant_id = t.tenant_id AND pi.id = c.plan_item_id), c.branch_id, v_now),
        c.control_date - 2, v_now);
    END LOOP;
    -- package_stage (DEC-105): an active, unexpired package with ≥1 redeemed, ≥1 available and no reserved session; the next available session
    -- is due 30 days after the last redemption (a fixed rule, revisable by decision).
    FOR c IN SELECT pk.id, pk.sold_branch_id AS branch_id, pk.patient_id, pk.invoice_id,
                    (SELECT max(s.redeemed_at) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'redeemed') AS last_at,
                    (SELECT min(s.seq) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'available') AS next_seq
               FROM public.packages pk
              WHERE pk.tenant_id = t.tenant_id AND pk.state = 'active' AND public.package_ends_at(pk) > v_now
                AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'redeemed')
                AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'available')
                AND NOT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'reserved') LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < public.followup_branch_today(t.tenant_id, c.branch_id, c.last_at) + 30;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'package_stage', 'package', c.id, 'stage_' || c.next_seq, 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id, NULL, c.branch_id, v_now),
        public.followup_branch_today(t.tenant_id, c.branch_id, c.last_at) + 30, v_now);
    END LOOP;
    -- package_expiry (SET-23): the smallest threshold d already crossed while unused sessions remain; an earlier still-open expiry step of the
    -- package is closed by the scan (dismissed, diganti — no staff).
    FOR c IN SELECT pk.id, pk.sold_branch_id AS branch_id, pk.patient_id, pk.invoice_id, pk.validity_end
               FROM public.packages pk
              WHERE pk.tenant_id = t.tenant_id AND pk.state = 'active' AND public.package_ends_at(pk) > v_now
                AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state IN ('available','reserved')) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      v_exp := public.followup_branch_today(t.tenant_id, c.branch_id, c.validity_end);
      SELECT min(d) INTO v_d FROM (SELECT (x #>> '{}')::integer AS d FROM jsonb_array_elements(public.followup_setting(t.tenant_id, 'SET-23', v_now)) x) th
       WHERE v_today >= v_exp - d;
      CONTINUE WHEN v_d IS NULL OR v_today > v_exp;
      -- a package that was extended gets a new set of steps for its new last day (d7, then d7_x1): a closed step is never made again
      v_step := 'd' || v_d || coalesce((SELECT '_x' || count(*) FROM public.package_extensions x WHERE x.tenant_id = t.tenant_id AND x.package_id = c.id AND x.kind <> 'restore' HAVING count(*) > 0), '');
      v_k := public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'package_expiry', 'package', c.id, v_step, 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id, NULL, c.branch_id, v_now), v_exp - v_d, v_now);
      v_n := v_n + v_k;
      UPDATE public.followups SET state = 'dismissed', outcome = 'diganti', closed_at = v_now, updated_at = v_now
       WHERE tenant_id = t.tenant_id AND rule_code = 'package_expiry' AND source_id = c.id AND state = 'open' AND step <> v_step;
    END LOOP;
    -- instalment_locked: an active package schedule whose package still has an available session; each row past due and not covered by
    -- what was paid since the schedule was set (the T-083 coverage rule).
    FOR c IN SELECT s.id AS schedule_id, s.branch_id, s.patient_id, s.package_id, s.base_paid
               FROM public.instalment_schedules s JOIN public.packages pk ON pk.tenant_id = s.tenant_id AND pk.id = s.package_id AND pk.state = 'active'
              WHERE s.tenant_id = t.tenant_id AND s.state = 'active' AND s.package_id IS NOT NULL
                AND EXISTS (SELECT 1 FROM public.package_sessions ps WHERE ps.tenant_id = pk.tenant_id AND ps.package_id = pk.id AND ps.state = 'available') LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      v_paid := public.instalment_target_paid(t.tenant_id, c.package_id, NULL) - c.base_paid;
      FOR r IN SELECT x.id, x.due_on, sum(x.amount) OVER (ORDER BY x.seq) AS cum FROM public.instalment_rows x
                WHERE x.tenant_id = t.tenant_id AND x.schedule_id = c.schedule_id ORDER BY x.seq LOOP
        CONTINUE WHEN r.due_on >= v_today OR v_paid >= r.cum;
        v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'instalment_locked', 'instalment_row', r.id, 'overdue', 'cs',
          NULL, r.due_on, v_now);
      END LOOP;
    END LOOP;
    -- receivable: an open receivable with a remaining amount; with an active schedule each uncovered row due by today, else one 'open' step.
    FOR c IN SELECT rc.id, rc.branch_id, rc.patient_id, rc.collected_amount, rc.created_at,
                    (SELECT s.id FROM public.instalment_schedules s WHERE s.tenant_id = rc.tenant_id AND s.receivable_id = rc.id AND s.state = 'active') AS schedule_id,
                    (SELECT s.base_paid FROM public.instalment_schedules s WHERE s.tenant_id = rc.tenant_id AND s.receivable_id = rc.id AND s.state = 'active') AS base_paid
               FROM public.receivables rc
              WHERE rc.tenant_id = t.tenant_id AND rc.state = 'open' AND rc.amount - rc.collected_amount - rc.written_off_amount > 0 LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      IF c.schedule_id IS NULL THEN
        v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'receivable', 'receivable', c.id, 'open', 'cs', NULL,
          public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at), v_now);
      ELSE
        FOR r IN SELECT x.seq, x.due_on, sum(x.amount) OVER (ORDER BY x.seq) AS cum FROM public.instalment_rows x
                  WHERE x.tenant_id = t.tenant_id AND x.schedule_id = c.schedule_id ORDER BY x.seq LOOP
          CONTINUE WHEN r.due_on > v_today OR c.collected_amount - c.base_paid >= r.cum;
          v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'receivable', 'receivable', c.id, 'row_' || r.seq, 'cs', NULL,
            r.due_on, v_now);
        END LOOP;
      END IF;
    END LOOP;
    -- plan_unselected (SET-22 kunjungan_kedua): an active plan with a non-removed item neither selected nor on an issued invoice line, the
    -- window after the plan's date passed.
    v_k := (public.followup_setting(t.tenant_id, 'SET-22', v_now) ->> 'kunjungan_kedua')::integer;
    FOR c IN SELECT cp.id, cp.branch_id, cp.patient_id, cp.created_at FROM public.care_plans cp
              WHERE cp.tenant_id = t.tenant_id AND cp.state = 'active'
                AND EXISTS (SELECT 1 FROM public.plan_items pi WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.removed_at IS NULL
                  AND coalesce((SELECT sum(si.quantity) FROM public.selection_items si WHERE si.tenant_id = pi.tenant_id AND si.plan_item_id = pi.id), 0) < pi.qty
                  AND NOT EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id AND i.state = 'issued'
                                   WHERE il.tenant_id = pi.tenant_id AND il.plan_item_id = pi.id)) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at) + v_k;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'plan_unselected', 'care_plan', c.id, 'unselected', 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, NULL, c.id, c.branch_id, v_now),
        public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at) + v_k, v_now);
    END LOOP;
    -- dormant (SET-22 tidak_datang): a canonical patient with a closed visit, no open visit and no live appointment in the cluster, the last
    -- visit older than the threshold; keyed to that last visit (a later visit and a new dormancy make a new step).
    v_k := (public.followup_setting(t.tenant_id, 'SET-22', v_now) ->> 'tidak_datang')::integer;
    FOR c IN SELECT pt.id AS patient_id, lv.id AS visit_id, lv.branch_id, lv.checked_in_at
               FROM public.patients pt
               CROSS JOIN LATERAL (SELECT v.id, v.branch_id, v.checked_in_at FROM public.visits v
                                    WHERE v.tenant_id = pt.tenant_id AND v.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))
                                    ORDER BY v.checked_in_at DESC, v.id DESC LIMIT 1) lv
              WHERE pt.tenant_id = t.tenant_id AND NOT public.patient_is_merged(pt.tenant_id, pt.id)
                AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = pt.tenant_id AND v.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))
                                 AND v.closed_at IS NULL)
                AND NOT EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = pt.tenant_id AND ap.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))
                                 AND public.appointment_live(ap)) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today <= public.followup_branch_today(t.tenant_id, c.branch_id, c.checked_in_at) + v_k;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'dormant', 'patient', c.patient_id,
        'visit_' || replace(c.visit_id::text, '-', ''), 'cs', NULL, public.followup_branch_today(t.tenant_id, c.branch_id, c.checked_in_at) + v_k + 1, v_now);
    END LOOP;
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint
-- commission_session_accrue: a session of a restored package pays its performer as the original sale would (its line and sale instant).
-- commission_session_accrue: from 0102
CREATE OR REPLACE FUNCTION public.commission_session_accrue() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.treatment_executions;
  pk public.packages;
  v_issued timestamptz;
  v_contribution uuid;
BEGIN
  IF OLD.state <> 'redeemed' AND NEW.state = 'redeemed' AND NEW.reserved_execution_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
    SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.reserved_execution_id;
    SELECT o.* INTO pk FROM public.packages x JOIN public.packages o ON o.tenant_id = x.tenant_id AND o.id = coalesce(x.restored_from_id, x.id)
     WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.package_id;
    SELECT i.issued_at INTO v_issued FROM public.invoices i WHERE i.tenant_id = pk.tenant_id AND i.id = pk.invoice_id;
    v_contribution := public.commission_contribution(NEW.tenant_id, coalesce(NEW.redeemed_branch_id, e.branch_id), e.performer_staff_id, 'performer',
                                                     'treatment_execution', e.id, pk.invoice_line_id, v_issued);
    PERFORM public.commission_accrue_fixed(NEW.tenant_id, v_contribution, 'session', NEW.id);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint


-- ── (4) commands and readers ──
-- What a restore would bring back now: the closed sessions in their order while their value fits in what was moved to the balance at expiry and
-- is still there. taxed: a session with VAT is not restored (its VAT was reversed at the close; lazy: until the accountant says how).
CREATE FUNCTION public.package_restorable(pk public.packages, OUT ids uuid[], OUT sessions integer, OUT value bigint, OUT closed_sessions integer, OUT taxed boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(array_agg(x.id ORDER BY x.seq) FILTER (WHERE x.upto <= x.budget), '{}'), (count(*) FILTER (WHERE x.upto <= x.budget))::integer,
         coalesce(sum(x.allocated_value) FILTER (WHERE x.upto <= x.budget), 0)::bigint, count(*)::integer, coalesce(bool_or(x.vat_amount > 0), false)
    FROM (SELECT s.id, s.seq, s.allocated_value, s.vat_amount, sum(s.allocated_value) OVER (ORDER BY s.seq) AS upto,
                 least(coalesce(pk.paid_unused_moved, 0), public.balance_of(pk.tenant_id, public.patient_canonical(pk.tenant_id, pk.patient_id))) AS budget
            FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'closed') x
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_restorable(public.packages) FROM PUBLIC;--> statement-breakpoint

-- The days lost through the clinic, checked: from the sale day, not in the future, not after p_until, and not already counted for this package.
CREATE FUNCTION public.package_lost_days(pk public.packages, p jsonb, p_until date) RETURNS integer
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_from date;
  v_until date;
BEGIN
  IF coalesce(p ->> 'from', '') !~ '^\d{4}-\d{2}-\d{2}$' OR coalesce(p ->> 'until', '') !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: lost_days' USING ERRCODE = '22023';
  END IF;
  v_from := (p ->> 'from')::date;
  v_until := (p ->> 'until')::date;
  IF v_until < v_from OR v_until > p_until OR v_from < public.tax_local_date(pk.tenant_id, pk.created_at, pk.sold_branch_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: lost_days' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.package_extensions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id AND x.lost_from <= v_until AND x.lost_until >= v_from) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: days_already_counted' USING ERRCODE = '55000';
  END IF;
  RETURN v_until - v_from + 1;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_lost_days(public.packages, jsonb, date) FROM PUBLIC;--> statement-breakpoint

-- Perpanjang. patient: once per package, up to SET-49 (0 = off). clinic: exactly the days lost, any number of times, never the same day twice.
-- medical: the owner, for a reason a doctor recorded, up to the maximum of SET-8 counted from the sale. Price and sessions stay.
CREATE FUNCTION public.package_extend(p_key text, p_package uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.package_actor(ARRAY['owner','manager']);
  pk public.packages;
  v_kind text := p ->> 'kind';
  v_reason text := btrim(coalesce(p ->> 'reason', ''));
  v_now timestamptz := clock_timestamp();
  v_days integer;
  v_limit integer;
  v_doctor uuid;
  v_tz text;
  v_end timestamptz;
  v_id uuid;
BEGIN
  SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = a.tenant_id AND x.id = p_package FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: package not found' USING ERRCODE = 'P0002';
  END IF;
  IF a.role = 'manager' AND pk.sold_branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the package was sold at another branch' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR v_kind IS NULL OR v_kind NOT IN ('patient','clinic','medical') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  IF v_kind = 'medical' AND a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner extends for a medical reason' USING ERRCODE = '42501';
  END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  PERFORM public.package_locked(a.tenant_id, pk.id); -- active and not past its last day
  IF pk.restored_from_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: restored' USING ERRCODE = 'P0422'; -- restored for exactly the days lost
  END IF;
  IF v_kind = 'clinic' THEN
    v_days := public.package_lost_days(pk, p, public.tax_local_date(a.tenant_id, v_now, pk.sold_branch_id));
  ELSE
    IF coalesce(p ->> 'days', '') !~ '^[0-9]{1,4}$' OR (p ->> 'days')::integer NOT BETWEEN 1 AND 1095 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: days' USING ERRCODE = '22023';
    END IF;
    v_days := (p ->> 'days')::integer;
  END IF;
  IF v_kind = 'patient' THEN
    v_limit := coalesce((public.setting_value_at('SET-49', NULL, v_now) #>> '{}')::integer, 0);
    IF v_limit = 0 THEN
      RAISE EXCEPTION 'ERR_NOT_AVAILABLE: extension_off' USING ERRCODE = 'P0422';
    END IF;
    IF EXISTS (SELECT 1 FROM public.package_extensions x WHERE x.tenant_id = a.tenant_id AND x.package_id = pk.id AND x.kind = 'patient') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_extended' USING ERRCODE = '55000';
    END IF;
    IF v_days > v_limit THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: days_over_limit' USING ERRCODE = '22023';
    END IF;
  ELSIF v_kind = 'medical' THEN
    IF coalesce(p ->> 'doctor_staff_id', '') ~ '^[0-9a-fA-F-]{36}$' THEN
      SELECT s.id INTO v_doctor FROM public.staff s JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role = 'doctor'
       WHERE s.tenant_id = a.tenant_id AND s.id = (p ->> 'doctor_staff_id')::uuid;
    END IF;
    IF v_doctor IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: doctor' USING ERRCODE = '22023';
    END IF;
    IF public.package_last_day(pk) + v_days > public.package_medical_until(pk) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: beyond_max' USING ERRCODE = '22023';
    END IF;
  END IF;
  SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = pk.tenant_id AND b.id = pk.sold_branch_id;
  v_end := (pk.validity_end AT TIME ZONE v_tz + make_interval(days => v_days)) AT TIME ZONE v_tz; -- whole days in the branch's own calendar
  INSERT INTO public.package_extensions (tenant_id, branch_id, package_id, kind, days, lost_from, lost_until, doctor_staff_id, old_end, new_end, reason,
                                         command_key, created_by, created_as)
  VALUES (a.tenant_id, pk.sold_branch_id, pk.id, v_kind, v_days, CASE WHEN v_kind = 'clinic' THEN (p ->> 'from')::date END,
          CASE WHEN v_kind = 'clinic' THEN (p ->> 'until')::date END, v_doctor, pk.validity_end, v_end, v_reason, p_key, a.staff_id, a.role)
  RETURNING id INTO v_id;
  UPDATE public.packages SET validity_end = v_end WHERE tenant_id = pk.tenant_id AND id = pk.id RETURNING * INTO pk;
  -- the reminders of the old last day are answered; the scan makes new ones for the new day
  UPDATE public.followups SET state = 'dismissed', outcome = 'diganti', closed_at = v_now, updated_at = v_now
   WHERE tenant_id = pk.tenant_id AND rule_code = 'package_expiry' AND source_id = pk.id AND state = 'open';
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (pk.tenant_id, pk.sold_branch_id, 'PackageExtended', 'package', pk.id, a.staff_id, a.role, jsonb_build_object('package_id', pk.id, 'extension_id', v_id));
  PERFORM public.audit_append('money_correction', 'package', pk.id, 'success', 'package_extended'); -- the reason stays on the extension
  RETURN jsonb_build_object('extension_id', v_id, 'days', v_days, 'last_day', public.package_last_day(pk));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_extend(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_extend(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- Pulihkan: a package that ended while days had been lost through the clinic. The unused sessions come back at their old value as a new package
-- linked to the old one, valid for exactly those days from today; the balance pays. The old package stays closed. Once per package.
CREATE FUNCTION public.package_restore(p_key text, p_package uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.package_actor(ARRAY['owner','manager']);
  pk public.packages;
  n public.packages;
  r record;
  v_reason text := btrim(coalesce(p ->> 'reason', ''));
  v_now timestamptz := clock_timestamp();
  v_days integer;
  v_tz text;
  v_entry uuid;
  v_ext uuid;
BEGIN
  SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = a.tenant_id AND x.id = p_package FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: package not found' USING ERRCODE = 'P0002';
  END IF;
  IF a.role = 'manager' AND pk.sold_branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the package was sold at another branch' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR length(v_reason) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF pk.state <> 'expired' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_expired' USING ERRCODE = '55000';
  END IF;
  IF pk.restored_from_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: restored' USING ERRCODE = 'P0422';
  END IF;
  IF EXISTS (SELECT 1 FROM public.packages x WHERE x.tenant_id = pk.tenant_id AND x.restored_from_id = pk.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_restored' USING ERRCODE = '55000';
  END IF;
  v_days := public.package_lost_days(pk, p, public.package_last_day(pk));
  PERFORM 1 FROM public.balance_accounts x WHERE x.tenant_id = pk.tenant_id AND x.patient_id = public.patient_canonical(pk.tenant_id, pk.patient_id) FOR UPDATE;
  SELECT * INTO r FROM public.package_restorable(pk);
  IF r.taxed THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: taxed' USING ERRCODE = 'P0422';
  END IF;
  IF r.value < 1 THEN
    RAISE EXCEPTION 'ERR_BALANCE_INSUFFICIENT: restore' USING ERRCODE = '55000';
  END IF;
  -- what the person saw is what happens: the balance can have been used in between
  IF (p ->> 'sessions') IS DISTINCT FROM r.sessions::text OR (p ->> 'value') IS DISTINCT FROM r.value::text THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: restore_changed' USING ERRCODE = '55000';
  END IF;
  SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = pk.tenant_id AND b.id = pk.sold_branch_id;
  INSERT INTO public.packages (tenant_id, sold_branch_id, patient_id, item_id, catalog_version_id, price, min_dp, validity_end, created_by, created_as, created_at,
                               sharing_allowed, restored_from_id)
  VALUES (pk.tenant_id, pk.sold_branch_id, public.patient_canonical(pk.tenant_id, pk.patient_id), pk.item_id, pk.catalog_version_id, r.value, r.value,
          (v_now AT TIME ZONE v_tz + make_interval(days => v_days)) AT TIME ZONE v_tz, a.staff_id, a.role, v_now, pk.sharing_allowed, pk.id)
  RETURNING * INTO n;
  -- the old value; a session swapped to a dearer service comes back as the service it had before (its difference went to the balance as money)
  INSERT INTO public.package_sessions (tenant_id, package_id, seq, service_item_id, allocated_value, tax_category, tax_basis, vat_base, vat_amount)
  SELECT s.tenant_id, n.id, row_number() OVER (ORDER BY s.seq),
         coalesce((SELECT u.old_service_item_id FROM public.package_substitutions u WHERE u.tenant_id = s.tenant_id AND u.session_id = s.id AND u.state = 'approved'
                      AND u.difference > 0 ORDER BY u.decided_at, u.id LIMIT 1), s.service_item_id),
         s.allocated_value, s.tax_category, s.tax_basis, s.allocated_value, 0
    FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.id = ANY (r.ids);
  v_entry := public.balance_post(pk.tenant_id, pk.patient_id, pk.sold_branch_id, 'to_package_restore', -r.value,
                                 jsonb_build_object('source_kind', 'package', 'source_id', n.id), 'package_restore:' || n.id::text, a.staff_id, a.role);
  INSERT INTO public.package_extensions (tenant_id, branch_id, package_id, kind, days, lost_from, lost_until, old_end, new_end, restored_package_id, amount, reason,
                                         command_key, created_by, created_as)
  VALUES (pk.tenant_id, pk.sold_branch_id, pk.id, 'restore', v_days, (p ->> 'from')::date, (p ->> 'until')::date, pk.validity_end, n.validity_end, n.id, r.value, v_reason,
          p_key, a.staff_id, a.role)
  RETURNING id INTO v_ext;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (pk.tenant_id, pk.sold_branch_id, 'PackageRestored', 'package', n.id, a.staff_id, a.role,
          jsonb_build_object('package_id', n.id, 'restored_from_id', pk.id, 'extension_id', v_ext, 'entry_id', v_entry));
  PERFORM public.audit_append('money_correction', 'package', n.id, 'success', 'package_restored');
  RETURN jsonb_build_object('package_id', n.id, 'sessions', r.sessions, 'value', r.value, 'days', v_days, 'last_day', public.package_last_day(n));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_restore(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_restore(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- The Perpanjang page: the package, what this role may do now, the limits, what a restore would bring back, and the history.
CREATE FUNCTION public.package_extension_get(p_package uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  pk public.packages;
  r record;
  v_own boolean;
  v_live boolean;
  v_limit integer := coalesce((public.setting_value_at('SET-49') #>> '{}')::integer, 0);
  v_used boolean;
BEGIN
  SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = a.tenant_id AND x.id = p_package;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: package not found' USING ERRCODE = 'P0002';
  END IF;
  v_own := a.role = 'owner' OR a.role = 'manager' AND a.branch_id = pk.sold_branch_id;
  v_live := pk.state = 'active' AND public.package_ends_at(pk) > clock_timestamp() AND pk.restored_from_id IS NULL;
  v_used := EXISTS (SELECT 1 FROM public.package_extensions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id AND x.kind = 'patient');
  SELECT * INTO r FROM public.package_restorable(pk);
  RETURN jsonb_build_object('id', pk.id, 'state', pk.state, 'patient_ref', public.kasir_patient_json(pk.tenant_id, pk.patient_id, a.role = 'auditor'),
    'name', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id),
    'sold_branch', (SELECT jsonb_build_object('id', b.id, 'name', b.name) FROM public.branches b WHERE b.tenant_id = pk.tenant_id AND b.id = pk.sold_branch_id),
    'sold_on', public.tax_local_date(pk.tenant_id, pk.created_at, pk.sold_branch_id), 'last_day', public.package_last_day(pk),
    'today', public.tax_local_date(pk.tenant_id, clock_timestamp(), pk.sold_branch_id), 'ended', public.package_ends_at(pk) <= clock_timestamp(),
    'own_branch', v_own, 'restored_from_id', pk.restored_from_id,
    'patient', jsonb_build_object('available', v_own AND v_live AND v_limit > 0 AND NOT v_used, 'limit', v_limit, 'used', v_used),
    'clinic', jsonb_build_object('available', v_own AND v_live),
    'medical', jsonb_build_object('available', a.role = 'owner' AND v_live AND public.package_medical_until(pk) > public.package_last_day(pk), 'until', public.package_medical_until(pk),
      'doctors', CASE WHEN a.role = 'owner' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id) FROM public.staff s
        WHERE s.tenant_id = pk.tenant_id AND EXISTS (SELECT 1 FROM public.staff_roles sr WHERE sr.tenant_id = s.tenant_id AND sr.staff_id = s.id AND sr.role = 'doctor')), '[]'::jsonb) ELSE '[]'::jsonb END),
    'restore', jsonb_build_object('available', v_own AND pk.state = 'expired' AND pk.restored_from_id IS NULL AND r.value > 0 AND NOT r.taxed
        AND NOT EXISTS (SELECT 1 FROM public.packages x WHERE x.tenant_id = pk.tenant_id AND x.restored_from_id = pk.id),
      'sessions', r.sessions, 'value', r.value, 'closed_sessions', r.closed_sessions, 'taxed', r.taxed,
      'package_id', (SELECT x.id FROM public.packages x WHERE x.tenant_id = pk.tenant_id AND x.restored_from_id = pk.id)),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'days', x.days, 'lost_from', x.lost_from, 'lost_until', x.lost_until,
        'old_last_day', public.tax_local_date(x.tenant_id, x.old_end, x.branch_id), 'new_last_day', public.tax_local_date(x.tenant_id, x.new_end, x.branch_id),
        'amount', x.amount, 'reason', CASE WHEN a.role IN ('owner','manager') THEN x.reason END, 'at', x.created_at, 'by_role', x.created_as,
        'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.created_by),
        'doctor', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.doctor_staff_id)) ORDER BY x.created_at DESC, x.id DESC)
        FROM public.package_extensions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_extension_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_extension_get(uuid) TO clinic_app;--> statement-breakpoint

-- Packages with unused sessions whose last day is at most 14 days away: the manager's own branch, every branch for the owner.
CREATE FUNCTION public.package_expiring() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.package_actor(ARRAY['owner','manager']);
BEGIN
  RETURN jsonb_build_object('days', 14, 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', x.id, 'patient', public.kasir_patient_json(a.tenant_id, x.patient_id, false), 'name', x.name, 'branch', x.branch, 'last_day', x.last_day,
                                        'left', x.left_n, 'extended', x.extended) ORDER BY x.last_day, x.id)
      FROM (SELECT pk.id, pk.patient_id, cv.name, b.name AS branch, public.package_last_day(pk) AS last_day,
                   (SELECT count(*) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state IN ('available','reserved')) AS left_n,
                   EXISTS (SELECT 1 FROM public.package_extensions e WHERE e.tenant_id = pk.tenant_id AND e.package_id = pk.id AND e.kind = 'patient') AS extended
              FROM public.packages pk JOIN public.branches b ON b.tenant_id = pk.tenant_id AND b.id = pk.sold_branch_id
              JOIN public.catalog_versions cv ON cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
             WHERE pk.tenant_id = a.tenant_id AND pk.state = 'active' AND (a.role = 'owner' OR pk.sold_branch_id = a.branch_id)
               AND pk.validity_end < clock_timestamp() + interval '16 days'
               AND public.package_last_day(pk) BETWEEN (clock_timestamp() AT TIME ZONE b.timezone)::date AND (clock_timestamp() AT TIME ZONE b.timezone)::date + 14
             ORDER BY pk.validity_end LIMIT 200) x
     WHERE x.left_n > 0), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_expiring() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_expiring() TO clinic_app;
