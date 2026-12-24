
-- P18 part 2 of 2 (R3, money; PR-20, BILL-15; RULEBOOK no. 37, provisional: see FUTURE-CHANGES.md): a package session counted on the wrong patient.
-- (1) package_session_reversals: staff asks, the performer (or the responsible doctor) confirms in writing, the owner (a third person) decides.
-- (2) an approved one is a dated correcting entry. The counted session keeps its day, branch and execution and becomes 'reversed'; an open package
--     gets a replacement session of the same value, a closed one gives the value to the patient balance. Revenue, commission and unopened material
--     are corrected on the day of the decision; what was reported before that day stays as it was.
-- (3) the journal and sub-ledger rules of the reversal and of the package restore (part 1).
-- lazy: a session with VAT or with a billed difference (a swap to a dearer service) is refused until the accountant says how it is corrected.
CREATE TABLE "package_session_reversals" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"package_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"state" text DEFAULT 'requested' NOT NULL,
	"request_reason" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_as" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"command_key" text NOT NULL,
	"answer_reason" text,
	"unopened" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"answered_by" uuid,
	"answered_as" text,
	"answered_at" timestamp with time zone,
	"decision_reason" text,
	"decided_by" uuid,
	"decided_as" text,
	"decided_at" timestamp with time zone,
	"amount" bigint,
	"balance_entry_id" uuid,
	CONSTRAINT "package_session_reversals_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "package_session_reversals_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "package_session_reversals_check" CHECK ("package_session_reversals"."state" in ('requested','denied','confirmed','rejected','approved')
      and "package_session_reversals"."requested_as" in ('fo_cashier','manager') and length(btrim("package_session_reversals"."request_reason")) between 3 and 500
      and "package_session_reversals"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and jsonb_typeof("package_session_reversals"."unopened") = 'array'
      and num_nonnulls("package_session_reversals"."answered_by", "package_session_reversals"."answered_as", "package_session_reversals"."answered_at", "package_session_reversals"."answer_reason") in (0, 4)
      and ("package_session_reversals"."state" = 'requested') = ("package_session_reversals"."answered_at" is null)
      and ("package_session_reversals"."answered_as" is null or "package_session_reversals"."answered_as" in ('doctor','nurse','therapist','facility_head'))
      and ("package_session_reversals"."answer_reason" is null or length(btrim("package_session_reversals"."answer_reason")) between 3 and 500)
      and num_nonnulls("package_session_reversals"."decided_by", "package_session_reversals"."decided_as", "package_session_reversals"."decided_at") in (0, 3)
      and ("package_session_reversals"."state" in ('approved','rejected')) = ("package_session_reversals"."decided_at" is not null)
      and ("package_session_reversals"."decided_as" is null or "package_session_reversals"."decided_as" = 'owner')
      and ("package_session_reversals"."state" <> 'rejected' or length(btrim("package_session_reversals"."decision_reason")) between 3 and 500)
      and ("package_session_reversals"."state" = 'approved') = ("package_session_reversals"."amount" is not null)
      and ("package_session_reversals"."state" = 'approved' or "package_session_reversals"."balance_entry_id" is null)
      and "package_session_reversals"."requested_by" is distinct from "package_session_reversals"."answered_by" and "package_session_reversals"."requested_by" is distinct from "package_session_reversals"."decided_by"
      and ("package_session_reversals"."decided_by" is null or "package_session_reversals"."decided_by" <> "package_session_reversals"."answered_by"))
);
--> statement-breakpoint
ALTER TABLE "package_sessions" ADD COLUMN "reversed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "package_sessions" ADD COLUMN "replaces_session_id" uuid;--> statement-breakpoint
ALTER TABLE "package_sessions" ADD CONSTRAINT "package_sessions_replaces_fk" FOREIGN KEY ("tenant_id","replaces_session_id") REFERENCES "public"."package_sessions"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "package_sessions_replaces_key" ON "package_sessions" USING btree ("tenant_id","replaces_session_id") WHERE "package_sessions"."replaces_session_id" is not null;--> statement-breakpoint
CREATE INDEX "package_sessions_reversed_idx" ON "package_sessions" USING btree ("tenant_id","reversed_at") WHERE "package_sessions"."reversed_at" is not null;--> statement-breakpoint
ALTER TABLE "package_session_reversals" ADD CONSTRAINT "package_session_reversals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_session_reversals" ADD CONSTRAINT "package_session_reversals_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_session_reversals" ADD CONSTRAINT "package_session_reversals_package_fk" FOREIGN KEY ("tenant_id","package_id") REFERENCES "public"."packages"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_session_reversals" ADD CONSTRAINT "package_session_reversals_session_fk" FOREIGN KEY ("tenant_id","session_id") REFERENCES "public"."package_sessions"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_session_reversals" ADD CONSTRAINT "package_session_reversals_execution_fk" FOREIGN KEY ("tenant_id","execution_id") REFERENCES "public"."treatment_executions"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_session_reversals" ADD CONSTRAINT "package_session_reversals_requested_by_fk" FOREIGN KEY ("tenant_id","requested_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_session_reversals" ADD CONSTRAINT "package_session_reversals_answered_by_fk" FOREIGN KEY ("tenant_id","answered_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_session_reversals" ADD CONSTRAINT "package_session_reversals_decided_by_fk" FOREIGN KEY ("tenant_id","decided_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_session_reversals" ADD CONSTRAINT "package_session_reversals_entry_fk" FOREIGN KEY ("tenant_id","balance_entry_id") REFERENCES "public"."balance_entries"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "package_session_reversals_open_key" ON "package_session_reversals" USING btree ("tenant_id","session_id") WHERE "package_session_reversals"."state" in ('requested','confirmed','approved');--> statement-breakpoint
CREATE INDEX "package_session_reversals_state_idx" ON "package_session_reversals" USING btree ("tenant_id","state","branch_id");--> statement-breakpoint
ALTER TABLE "package_sessions" DROP CONSTRAINT "package_sessions_check";--> statement-breakpoint
ALTER TABLE "package_sessions" ADD CONSTRAINT "package_sessions_check" CHECK ("package_sessions"."state" in ('available','reserved','redeemed','closed','reversed') and "package_sessions"."seq" between 1 and 1000
      and "package_sessions"."allocated_value" >= 0 and "package_sessions"."tax_category" in ('exempt_medical','taxable_service','taxable_goods','non_object')
      and "package_sessions"."vat_base" >= 0 and "package_sessions"."vat_amount" >= 0 and "package_sessions"."vat_base" + "package_sessions"."vat_amount" = "package_sessions"."allocated_value"
      and "package_sessions"."vat_recognised_amount" between 0 and "package_sessions"."vat_amount" and (("package_sessions"."vat_recognised_amount" > 0) = ("package_sessions"."vat_recognised_at" is not null))
      and ("package_sessions"."state" <> 'reserved' or "package_sessions"."reserved_visit_id" is not null) and ("package_sessions"."state" not in ('available','closed') or "package_sessions"."reserved_visit_id" is null) and ("package_sessions"."reserved_execution_id" is null or "package_sessions"."state" in ('reserved','redeemed','reversed'))
      and (("package_sessions"."state" in ('redeemed','reversed')) = ("package_sessions"."redeemed_at" is not null)) and (("package_sessions"."state" in ('redeemed','reversed')) = ("package_sessions"."redeemed_branch_id" is not null))
      and (("package_sessions"."state" = 'reversed') = ("package_sessions"."reversed_at" is not null))
      and ("package_sessions"."state" not in ('redeemed','reversed') or "package_sessions"."reserved_execution_id" is not null) and "package_sessions"."version" >= 0);--> statement-breakpoint
ALTER TABLE "package_sessions" DROP CONSTRAINT "package_sessions_beneficiary_check";--> statement-breakpoint
ALTER TABLE "package_sessions" ADD CONSTRAINT "package_sessions_beneficiary_check" CHECK (("package_sessions"."state" in ('reserved','redeemed','reversed')) = ("package_sessions"."beneficiary_patient_id" is not null));--> statement-breakpoint
ALTER TABLE "commission_adjustments" DROP CONSTRAINT "commission_adjustments_check";--> statement-breakpoint
ALTER TABLE "commission_adjustments" ADD CONSTRAINT "commission_adjustments_check" CHECK ("commission_adjustments"."amount" between -1000000000000 and -1 and "commission_adjustments"."cause" in ('refund','interrupted','package_close','substitution','write_off','attribution','session_reversal')
      and "commission_adjustments"."fact_kind" in ('refund','invoice_line','package','package_session','write_off','attribution','package_session_reversal'));--> statement-breakpoint

ALTER TABLE public.package_session_reversals ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY package_session_reversals_read ON public.package_session_reversals FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.package_readable(tenant_id));--> statement-breakpoint
GRANT SELECT (id, tenant_id, branch_id, package_id, session_id, execution_id, state, requested_by, requested_as, requested_at, command_key, answered_by, answered_as, answered_at, decided_by, decided_as, decided_at, amount, balance_entry_id) ON public.package_session_reversals TO clinic_app;--> statement-breakpoint
CREATE POLICY package_session_reversals_operator_read ON public.package_session_reversals FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.package_session_reversals', tenant_id, id));--> statement-breakpoint
GRANT SELECT (id, tenant_id, branch_id, package_id, session_id, execution_id, state, requested_by, requested_as, requested_at, command_key, answered_by, answered_as, answered_at, decided_by, decided_as, decided_at, amount, balance_entry_id) ON public.package_session_reversals TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.package_session_reversals', 'tenant-shared', 'cashier', '{owner,finance,auditor,manager,fo_cashier}', 'package_session_reversal_request, _answer, _decide (src/modules/packages/reversal)', 'the branch that performed the session (tenant-wide read, as packages)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.package_session_reversals', 'personal');--> statement-breakpoint
-- A request keeps its facts and moves requested → denied | confirmed → rejected | approved; a final one never changes.
CREATE FUNCTION public.package_session_reversals_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'session reversals are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'requested' THEN
      RAISE EXCEPTION 'a session reversal starts as a request' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.package_id, NEW.session_id, NEW.execution_id, NEW.request_reason, NEW.requested_by, NEW.requested_as, NEW.requested_at, NEW.command_key)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.package_id, OLD.session_id, OLD.execution_id, OLD.request_reason, OLD.requested_by, OLD.requested_as, OLD.requested_at, OLD.command_key)
     OR NOT (OLD.state = 'requested' AND NEW.state IN ('denied','confirmed') OR OLD.state = 'confirmed' AND NEW.state IN ('rejected','approved'))
     OR OLD.state = 'confirmed' AND (NEW.answered_by, NEW.answered_as, NEW.answered_at, NEW.answer_reason, NEW.unopened)
        IS DISTINCT FROM (OLD.answered_by, OLD.answered_as, OLD.answered_at, OLD.answer_reason, OLD.unopened) THEN
    RAISE EXCEPTION 'a session reversal is requested, then answered, then decided, once each' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_session_reversals_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER package_session_reversals_guard BEFORE INSERT OR UPDATE OR DELETE ON public.package_session_reversals FOR EACH ROW EXECUTE FUNCTION public.package_session_reversals_guard();--> statement-breakpoint
ALTER TABLE public.package_session_reversals ENABLE ALWAYS TRIGGER package_session_reversals_guard;--> statement-breakpoint
CREATE TRIGGER package_session_reversals_no_truncate BEFORE TRUNCATE ON public.package_session_reversals FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.package_session_reversals ENABLE ALWAYS TRIGGER package_session_reversals_no_truncate;--> statement-breakpoint

-- ── (2) the session states ──
-- package_sessions_guard: from 0098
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
                       AND u.new_service_item_id = NEW.service_item_id AND u.old_service_item_id = OLD.service_item_id) THEN
    RAISE EXCEPTION 'a session changes service only by an approved substitution' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- package_row: from 0220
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
                          'reversed_at', s.reversed_at, 'replaces_seq', (SELECT o.seq FROM public.package_sessions o WHERE o.tenant_id = s.tenant_id AND o.id = s.replaces_session_id),
                          'reversal', (SELECT r.state FROM public.package_session_reversals r WHERE r.tenant_id = s.tenant_id AND r.session_id = s.id ORDER BY r.requested_at DESC, r.id DESC LIMIT 1),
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
-- the package line's base against its sessions: a corrected session and its replacement are one, so the corrected one is left out
-- commission_session_cheaper: from 0102
CREATE OR REPLACE FUNCTION public.commission_session_cheaper() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  pk public.packages;
  v_drop bigint;
BEGIN
  IF NEW.allocated_value < OLD.allocated_value THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
    SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.package_id;
    -- the cumulative drop of the sessions' bases against the package line's base (independent of who earns and how much is paid)
    v_drop := greatest((SELECT l.vat_base FROM public.invoice_lines l WHERE l.tenant_id = pk.tenant_id AND l.id = pk.invoice_line_id)
                       - (SELECT coalesce(sum(s.vat_base), 0) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state <> 'reversed'), 0)::bigint;
    PERFORM public.commission_line_moved(pk.tenant_id, pk.invoice_line_id, v_drop, 'substitution', 'package_session', NEW.id);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
-- commission_attribution_reconcile: from 0102
CREATE OR REPLACE FUNCTION public.commission_attribution_reconcile(p_tenant uuid, p_invoice uuid, p_staff uuid, p_role text) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  sa public.commission_sale_attributions;
  c record;
  v_line uuid;
BEGIN
  SELECT * INTO sa FROM public.commission_sale_attributions x WHERE x.tenant_id = p_tenant AND x.invoice_id = p_invoice AND x.state = 'active';
  FOR c IN SELECT cc.id FROM public.commission_contributions cc
             JOIN public.invoice_lines l ON l.tenant_id = cc.tenant_id AND l.id = cc.invoice_line_id
            WHERE cc.tenant_id = p_tenant AND l.invoice_id = p_invoice AND NOT cc.blocked
              AND (cc.contribution_type = 'closing_bc' AND cc.staff_id IS DISTINCT FROM sa.closing_bc_staff_id
                OR cc.contribution_type = 'guiding_bc' AND cc.staff_id IS DISTINCT FROM sa.guiding_bc_staff_id)
            ORDER BY cc.id LOOP
    PERFORM public.commission_reverse_contribution(p_tenant, c.id, 'attribution', 'attribution', sa.id);
  END LOOP;
  FOR v_line IN SELECT l.id FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.invoice_id = p_invoice ORDER BY l.id LOOP
    PERFORM public.commission_accrue_line(p_tenant, v_line, 'attribution', sa.id);
    -- the newly attributed BC accrued on the settled basis; re-apply what already left the line (refunds, moves; a package line's
    -- cheaper substitutions) so it earns only on what stayed (review r1 P2-1)
    PERFORM public.commission_line_moved(p_tenant, v_line,
      (SELECT (greatest(0, l.moved_to_balance - l.vat_reversed_amount)
            + coalesce((SELECT greatest(0, l.vat_base - (SELECT coalesce(sum(s.vat_base), 0) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state <> 'reversed'))
                          FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id), 0))::bigint
         FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.id = v_line),
      'attribution', 'attribution', sa.id);
  END LOOP;
END
$$;--> statement-breakpoint
-- K2: the day it was counted keeps it; the day it was corrected takes it off.
-- kpi_k2_facts: from 0187
CREATE OR REPLACE FUNCTION public.kpi_k2_facts(p_tenant uuid, p_from date DEFAULT '-infinity', p_to date DEFAULT 'infinity')
RETURNS TABLE (branch_id uuid, day date, dim text, amount bigint, source_kind text, source_id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp SET jit = off AS $$
  -- w: every instant whose local day can be in [p_from, p_to] in any time zone (UTC-12 to UTC+14); the exact local day decides below
  WITH w AS (SELECT CASE WHEN isfinite(p_from) THEN (p_from - 1)::timestamp AT TIME ZONE 'UTC' ELSE '-infinity' END AS lo,
                    CASE WHEN isfinite(p_to) THEN (p_to + 2)::timestamp AT TIME ZONE 'UTC' ELSE 'infinity' END AS hi)
  SELECT x.branch_id, x.day, x.dim, x.amount, x.source_kind, x.source_id FROM (
    SELECT m.branch_id, (m.at AT TIME ZONE b.timezone)::date AS day,
           CASE m.source_kind WHEN 'treatment_execution' THEN 'treatment' WHEN 'dispensing' THEN 'product' ELSE 'consultation' END AS dim,
           -m.amount AS amount, m.source_kind, m.source_id
      FROM w CROSS JOIN LATERAL public.subledger_performance(p_tenant, w.lo, w.hi) m
      JOIN public.branches b ON b.tenant_id = p_tenant AND b.id = m.branch_id WHERE m.amount <> 0
    UNION ALL
    SELECT s.redeemed_branch_id, public.tax_local_date(p_tenant, s.redeemed_at, s.redeemed_branch_id), 'session', s.vat_base, 'package_session', s.id
      FROM w JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.state IN ('redeemed','reversed') AND s.redeemed_at >= w.lo AND s.redeemed_at <= w.hi
    UNION ALL
    SELECT s.redeemed_branch_id, public.tax_local_date(p_tenant, s.reversed_at, s.redeemed_branch_id), 'session', -s.vat_base, 'package_session_reversed', s.id
      FROM w JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.reversed_at IS NOT NULL AND s.reversed_at >= w.lo AND s.reversed_at <= w.hi) x
   WHERE x.day BETWEEN p_from AND p_to
$$;--> statement-breakpoint
-- ── (3) journal and sub-ledger ──
-- ledger_rule_session_redeemed: from 0211
CREATE OR REPLACE FUNCTION public.ledger_rule_session_redeemed(p_tenant uuid, p_session uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  s public.package_sessions;
  pk public.packages;
  v_vat_now bigint;
  v_vat_before bigint;
  v_net bigint;
  v_lines jsonb;
  v_id uuid;
BEGIN
  SELECT * INTO s FROM public.package_sessions x WHERE x.tenant_id = p_tenant AND x.id = p_session;
  IF s.id IS NULL OR s.state NOT IN ('redeemed','reversed') THEN
    RETURN NULL;
  END IF;
  SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = p_tenant AND x.id = s.package_id;
  v_vat_now := coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.object_kind = 'session' AND v.object_id = s.id
                           AND v.cause = 'session_delivery'), 0);
  v_vat_before := coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.object_kind = 'session' AND v.object_id = s.id
                              AND v.cause = 'session_attribution' AND v.effective_at <= s.redeemed_at), 0); -- 0211: up to the session, whenever it is posted
  v_net := s.allocated_value - v_vat_now - v_vat_before;
  IF coalesce(s.redeemed_branch_id, pk.sold_branch_id) = pk.sold_branch_id THEN
    v_lines := jsonb_build_array(public.jl('liability_packages', pk.sold_branch_id, v_net + v_vat_now, 0),
                                 public.jl('revenue_treatment', pk.sold_branch_id, 0, v_net), public.jl('vat_payable', pk.sold_branch_id, 0, v_vat_now));
  ELSE
    v_lines := jsonb_build_array(public.jl('liability_packages', pk.sold_branch_id, v_net + v_vat_now, 0),
                                 public.jl('inter_branch_clearing', pk.sold_branch_id, 0, v_net + v_vat_now),
                                 public.jl('inter_branch_clearing', s.redeemed_branch_id, v_net + v_vat_now, 0),
                                 public.jl('revenue_treatment', s.redeemed_branch_id, 0, v_net), public.jl('vat_payable', s.redeemed_branch_id, 0, v_vat_now));
  END IF;
  v_id := public.ledger_post(p_tenant, 'auto', 'session_redeemed:' || s.id, 'SessionRedeemed', 'package_session', s.id, p_event,
    public.tax_local_date(p_tenant, s.redeemed_at, coalesce(s.redeemed_branch_id, pk.sold_branch_id)), v_lines, NULL, NULL, NULL);
  PERFORM public.ledger_rule_package_vat(p_tenant, pk.id, p_event); -- 0211: the rupiah this session took from one performed before it
  RETURN v_id;
END
$$;--> statement-breakpoint
-- A corrected session: revenue of the performing branch back to the package (or, once it is closed, to the patient balance) at the selling
-- branch, on the day of the decision (a locked month: the next open one); and unopened material back into stock.
CREATE FUNCTION public.ledger_rule_session_reversed(p_tenant uuid, p_reversal uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r public.package_session_reversals;
  v_sold uuid;
  v_day date;
  v_stock bigint;
  v_id uuid;
BEGIN
  SELECT * INTO r FROM public.package_session_reversals x WHERE x.tenant_id = p_tenant AND x.id = p_reversal;
  IF r.id IS NULL OR r.state <> 'approved' THEN
    RETURN NULL;
  END IF;
  SELECT pk.sold_branch_id INTO v_sold FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.id = r.package_id;
  v_day := public.tax_local_date(p_tenant, r.decided_at, r.branch_id);
  PERFORM public.ledger_rule_session_redeemed(p_tenant, r.session_id, NULL); -- the entry it corrects comes first (posted once)
  IF r.amount > 0 THEN
    v_id := public.ledger_post(p_tenant, 'auto', 'session_reversed:' || r.id, 'SessionReversed', 'package_session', r.session_id, p_event, v_day,
      jsonb_build_array(public.jl('revenue_treatment', r.branch_id, r.amount, 0),
                        public.jl(CASE WHEN r.balance_entry_id IS NULL THEN 'liability_packages' ELSE 'liability_patient_balance' END, v_sold, 0, r.amount))
      || CASE WHEN r.branch_id <> v_sold THEN jsonb_build_array(public.jl('inter_branch_clearing', r.branch_id, 0, r.amount), public.jl('inter_branch_clearing', v_sold, r.amount, 0))
              ELSE '[]'::jsonb END, 'Koreksi sesi paket', NULL, NULL);
  END IF;
  SELECT sum(mv.value) INTO v_stock FROM public.stock_movements m JOIN public.stock_movement_values mv ON mv.tenant_id = m.tenant_id AND mv.movement_id = m.id
   WHERE m.tenant_id = p_tenant AND m.source_kind = 'package_session_reversal' AND m.source_id = r.id;
  IF v_stock > 0 THEN
    PERFORM public.ledger_post(p_tenant, 'auto', 'session_reversed_stock:' || r.id, 'SessionReversed', 'package_session', r.session_id, p_event, v_day,
      jsonb_build_array(public.jl('inventory', r.branch_id, v_stock, 0), public.jl('materials_cost', r.branch_id, 0, v_stock)), 'Bahan belum dibuka kembali ke stok', NULL, NULL);
  END IF;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_session_reversed(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- A restored package (part 1): the balance pays its price back into the package liability, at the branch that sold it.
CREATE FUNCTION public.ledger_rule_package_restored(p_tenant uuid, p_package uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  pk public.packages;
BEGIN
  SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = p_tenant AND x.id = p_package AND x.restored_from_id IS NOT NULL;
  IF pk.id IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN public.ledger_post(p_tenant, 'auto', 'package_restored:' || pk.id, 'PackageRestored', 'package', pk.id, p_event,
    public.tax_local_date(p_tenant, pk.created_at, pk.sold_branch_id),
    jsonb_build_array(public.jl('liability_patient_balance', pk.sold_branch_id, pk.price, 0), public.jl('liability_packages', pk.sold_branch_id, 0, pk.price)), NULL, NULL, NULL);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_package_restored(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- ledger_post_event: from 0207
CREATE OR REPLACE FUNCTION public.ledger_post_event(p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
    WHEN 'ApprovalDecided' THEN CASE WHEN p ->> 'approval_type' = 'manual_discount' AND p ->> 'subject_kind' = 'invoice_line' THEN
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
    ELSE NULL END;
END
$$;--> statement-breakpoint
UPDATE public.event_consumers
   SET event_types = (SELECT array_agg(DISTINCT x) FROM unnest(event_types || ARRAY['PackageRestored','SessionReversed']) AS x)
 WHERE name = 'ledger.posting';--> statement-breakpoint
-- subledger_movements: a counted session stays on its day; new terms session_reversed (and its move to the balance of a closed package) and restore.
-- subledger_movements: from 0211
CREATE OR REPLACE FUNCTION public.subledger_movements(p_tenant uuid, p_ledgers text[] DEFAULT NULL)
RETURNS TABLE (ledger text, term text, day date, at timestamptz, branch_id uuid, dim text, amount bigint, source_kind text, source_id uuid,
               object_kind text, object_id uuid, incomplete boolean)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp SET jit = off SET plan_cache_mode = force_custom_plan AS $$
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
              ELSE least(x.rec - x.rev, (x.rec * b.amount) / x.line_total) END AS vat_rev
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
       CASE r.paid_method WHEN 'cash' THEN 'cash' ELSE 'bank' END, b.amount, 'refund', r.id, NULL, NULL, false
  FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id
 WHERE g_cash AND r.tenant_id = p_tenant AND r.state = 'paid'
UNION ALL
SELECT 'cash_bank', 'commission_paid', NULL, pb.paid_at, NULL,
       CASE pb.paid_method WHEN 'cash' THEN 'cash' ELSE 'bank' END, -sum(l.net_payable)::bigint, 'payout_batch', pb.id, NULL, NULL, false
  FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
 WHERE g_cash AND pb.tenant_id = p_tenant AND pb.state = 'paid' GROUP BY pb.id, pb.paid_at, pb.paid_method HAVING sum(l.net_payable) > 0
UNION ALL
SELECT 'cash_bank', 'expense', x.business_date, x.recorded_at, x.branch_id, CASE x.funding WHEN 'bank' THEN 'bank' ELSE x.funding END, -x.amount, 'expense', x.id, NULL, NULL, false
  FROM public.expenses x WHERE g_cash AND x.tenant_id = p_tenant AND x.funding IN ('petty_cash','cash','bank')
UNION ALL
SELECT 'cash_bank', 'expense_reversed', NULL, x.reversed_at, x.branch_id,
       CASE x.funding WHEN 'bank' THEN 'bank' ELSE x.funding END, x.amount, 'expense', x.id, NULL, NULL, false
  FROM public.expenses x WHERE g_cash AND x.tenant_id = p_tenant AND x.funding IN ('petty_cash','cash','bank') AND x.reversed_at IS NOT NULL
UNION ALL
SELECT 'cash_bank', 'supplier_payment', x.paid_on::date, x.recorded_at, x.branch_id, CASE x.method WHEN 'cash' THEN 'cash' ELSE 'bank' END, -x.amount,
       'supplier_payment', x.id, NULL, NULL, false
  FROM public.supplier_payments x WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'supplier_payment_reversed', NULL, x.reversed_at, x.branch_id,
       CASE x.method WHEN 'cash' THEN 'cash' ELSE 'bank' END, x.amount, 'supplier_payment', x.id, NULL, NULL, false
  FROM public.supplier_payments x WHERE g_cash AND x.tenant_id = p_tenant AND x.reversed_at IS NOT NULL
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
  FROM public.commission_adjustments x WHERE g_com AND x.tenant_id = p_tenant
UNION ALL
SELECT 'commission_payable', 'paid', NULL, pb.paid_at, NULL, l.staff_id::text, -l.net_payable,
       'payout_batch', pb.id, 'staff', l.staff_id, false
  FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
 WHERE g_com AND pb.tenant_id = p_tenant AND pb.state = 'paid' AND l.net_payable > 0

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
$$;--> statement-breakpoint
-- a treatment recorded on the wrong patient stays covered on her visit: it never goes to her bill
-- visit_session_cover: from 0215
CREATE OR REPLACE FUNCTION public.visit_session_cover(p_tenant uuid, p_visit uuid) RETURNS TABLE (plan_item_id uuid, selection_item_id uuid, service_item_id uuid, session_id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH s AS (
    SELECT x.id, x.service_item_id, x.package_id, x.seq, e.plan_item_id AS bound
      FROM public.package_sessions x LEFT JOIN public.treatment_executions e ON e.tenant_id = x.tenant_id AND e.id = x.reserved_execution_id
     WHERE x.tenant_id = p_tenant AND x.reserved_visit_id = p_visit AND x.state IN ('reserved','redeemed','reversed')),
  w AS (
    SELECT t.id AS item, si.id AS sel, cv.item_id AS service, 0 AS later
      FROM public.selection_items si
      JOIN public.plan_items t ON t.tenant_id = si.tenant_id AND t.id = si.plan_item_id AND t.qty = 1
      JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
     WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service' AND si.quantity = 1 AND EXISTS (SELECT 1 FROM s)
    UNION ALL
    SELECT t.id, NULL, cv.item_id, 1
      FROM public.clinical_requests q
      JOIN public.plan_items t ON t.tenant_id = q.tenant_id AND t.id = q.added_item_id AND t.qty = 1
      JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
     WHERE q.tenant_id = p_tenant AND q.visit_id = p_visit AND EXISTS (SELECT 1 FROM s) AND public.addition_of_visit(p_tenant, p_visit, t.id)),
  -- (the chain: when the doctor changed the selected item after the choice, its successor was treated)
  b AS (SELECT DISTINCT ON (w.item) w.item, w.sel, w.service, s.id AS session FROM w JOIN s
           ON s.bound = w.item OR w.later = 0 AND s.bound IS NOT NULL AND w.item = ANY ((public.treatment_item_chain(p_tenant, s.bound)).items) ORDER BY w.item, s.id),
  fs AS (SELECT s.id, s.service_item_id, row_number() OVER (PARTITION BY s.service_item_id ORDER BY s.package_id, s.seq) AS n FROM s WHERE s.bound IS NULL),
  fw AS (SELECT w.item, w.sel, w.service, row_number() OVER (PARTITION BY w.service ORDER BY w.later, w.item) AS n FROM w
          WHERE NOT EXISTS (SELECT 1 FROM b WHERE b.item = w.item)
            -- already treated without a session, or an addition already on a bill: that one is paid as billed
            AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id = w.item
                              AND (e.state <> 'finished' OR e.counted))
            AND (w.later = 0 OR (public.addition_line(p_tenant, p_visit, w.item)).id IS NULL))
  SELECT b.item, b.sel, b.service, b.session FROM b
  UNION ALL
  SELECT fw.item, fw.sel, fw.service, fs.id FROM fw JOIN fs ON fs.service_item_id = fw.service AND fs.n = fw.n
$$;--> statement-breakpoint
-- the whole last day counts here too (part 1)
-- package_sessions_left: from 0214
CREATE OR REPLACE FUNCTION public.package_sessions_left(p_patients uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','bc','nurse','therapist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read package sessions' USING ERRCODE = '42501';
  END IF;
  IF p_patients IS NULL OR array_position(p_patients, NULL) IS NOT NULL OR cardinality(p_patients) > 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patients' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('patient_id', p.id, 'packages', k.packages) ORDER BY p.id)
      FROM (SELECT DISTINCT x AS id FROM unnest(p_patients) x) p
      JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = p.id
      CROSS JOIN LATERAL (SELECT public.patient_canonical(a.tenant_id, pt.id) AS canon) c
      CROSS JOIN LATERAL (SELECT public.patient_cluster(a.tenant_id, c.canon) AS ids) u
      CROSS JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('id', pk.id, 'name', cv.name, 'left', s.available, 'reserved', s.reserved,
                 'valid_until', public.package_last_day(pk), 'expired', public.package_ends_at(pk) <= clock_timestamp(),
                 'shared', NOT pk.patient_id = ANY (u.ids),
                 'status', CASE WHEN public.package_ends_at(pk) > clock_timestamp() AND (s.available = 0 OR s.next_max <= public.package_paid(pk) - public.package_taken(pk))
                                THEN 'ready' ELSE 'ask_cashier' END) ORDER BY pk.validity_end, pk.id) AS packages
          FROM public.packages pk
          JOIN public.catalog_versions cv ON cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
          CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE x.state = 'available') AS available, count(*) FILTER (WHERE x.state = 'reserved') AS reserved,
                                     max(x.allocated_value) FILTER (WHERE x.state = 'available' AND x.n = 1) AS next_max
                                FROM (SELECT y.state, y.allocated_value, row_number() OVER (PARTITION BY y.state, y.service_item_id ORDER BY y.seq) AS n
                                        FROM public.package_sessions y WHERE y.tenant_id = pk.tenant_id AND y.package_id = pk.id) x) s
         WHERE pk.tenant_id = a.tenant_id AND pk.state = 'active' AND s.available + s.reserved > 0
           AND (pk.patient_id = ANY (u.ids)
                OR pk.id IN (SELECT bn.package_id FROM public.package_beneficiaries bn
                              WHERE bn.tenant_id = a.tenant_id AND bn.patient_id = ANY (u.ids) AND bn.removed_at IS NULL)
                   AND public.package_beneficiary_active(a.tenant_id, pk.id, c.canon))) k
     WHERE k.packages IS NOT NULL
       AND (EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.patient_id = ANY (u.ids)
                       AND (a.role IN ('doctor','bc') OR v.closed_at IS NULL))
            OR a.role = 'bc' AND EXISTS (SELECT 1 FROM public.followups f WHERE f.tenant_id = a.tenant_id AND f.branch_id = a.branch_id
                                          AND f.assignee_staff_id = a.staff_id AND f.state = 'open' AND f.patient_id = ANY (u.ids)))), '[]'::jsonb);
END
$$;--> statement-breakpoint


-- ── commands ──
-- Why a counted session cannot be corrected here: taxed, difference (billed or paid), not_counted; NULL = it can.
CREATE FUNCTION public.package_session_reversal_block(s public.package_sessions) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN s.state <> 'redeemed' THEN 'not_counted' WHEN s.vat_amount > 0 OR s.vat_recognised_amount > 0 THEN 'taxed'
    WHEN EXISTS (SELECT 1 FROM public.package_substitutions u JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.substitution_id = u.id
                   JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
                  WHERE u.tenant_id = s.tenant_id AND u.session_id = s.id) THEN 'difference' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_session_reversal_block(public.package_sessions) FROM PUBLIC;--> statement-breakpoint
-- Who may answer for the room: the person who performed it, the doctor responsible for it, or the facility head of that branch.
CREATE FUNCTION public.package_session_reversal_answers(p_tenant uuid, p_execution uuid, p_staff uuid, p_role text, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_role IN ('doctor','nurse','therapist','facility_head') AND EXISTS (
    SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.id = p_execution AND e.branch_id = p_branch
       AND (p_role = 'facility_head' OR e.performer_staff_id = p_staff OR p_role = 'doctor' AND e.supervisor_staff_id = p_staff))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_session_reversal_answers(uuid, uuid, uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
-- The batches the treatment used, for "still unopened": batch lines only (a bulk estimate has no batch and is never sent back).
CREATE FUNCTION public.package_session_materials(p_tenant uuid, p_execution uuid) RETURNS TABLE (line_id uuid, item_id uuid, batch_id uuid, depot_id uuid, quantity numeric)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT l.id, l.item_id, l.batch_id, r.room_depot_id, l.quantity
    FROM public.treatment_executions e JOIN public.material_requests r ON r.tenant_id = e.tenant_id AND r.id = e.material_request_id
    JOIN public.material_consumption_lines l ON l.tenant_id = r.tenant_id AND l.request_id = r.id AND l.batch_id IS NOT NULL
   WHERE e.tenant_id = p_tenant AND e.id = p_execution
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_session_materials(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.package_session_reversal_request(p_key text, p_session uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.package_actor(ARRAY['fo_cashier','manager']);
  s public.package_sessions;
  v_block text;
  v_id uuid;
BEGIN
  SELECT * INTO s FROM public.package_sessions x WHERE x.tenant_id = a.tenant_id AND x.id = p_session FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: session not found' USING ERRCODE = 'P0002';
  END IF;
  IF s.redeemed_branch_id IS NOT NULL AND s.redeemed_branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the session was performed at another branch' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  v_block := public.package_session_reversal_block(s);
  IF v_block = 'not_counted' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_counted' USING ERRCODE = '55000';
  ELSIF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: %', v_block USING ERRCODE = 'P0422';
  END IF;
  BEGIN
    INSERT INTO public.package_session_reversals (tenant_id, branch_id, package_id, session_id, execution_id, request_reason, requested_by, requested_as, command_key)
    VALUES (a.tenant_id, s.redeemed_branch_id, s.package_id, s.id, s.reserved_execution_id, btrim(p_reason), a.staff_id, a.role, p_key) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: reversal_open' USING ERRCODE = '55000';
  END;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (a.tenant_id, s.redeemed_branch_id, 'SessionReversalRequested', 'package_session_reversal', v_id, a.staff_id, a.role,
          jsonb_build_object('reversal_id', v_id, 'session_id', s.id, 'package_id', s.package_id));
  PERFORM public.audit_append('money_correction', 'package_session', s.id, 'success', 'session_reversal_requested');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_session_reversal_request(text, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_session_reversal_request(text, uuid, text) TO clinic_app;--> statement-breakpoint

-- The room's written answer: it did not happen for this patient (p_confirm), or it did. p_unopened: [{line_id, quantity}] in whole units.
CREATE FUNCTION public.package_session_reversal_answer(p_reversal uuid, p_confirm boolean, p_reason text, p_unopened jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.package_actor(ARRAY['doctor','nurse','therapist','facility_head']);
  r public.package_session_reversals;
  v_un jsonb := coalesce(p_unopened, '[]'::jsonb);
BEGIN
  SELECT * INTO r FROM public.package_session_reversals x WHERE x.tenant_id = a.tenant_id AND x.id = p_reversal FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: reversal not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.package_session_reversal_answers(a.tenant_id, r.execution_id, a.staff_id, a.role, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the performer, the responsible doctor or the facility head of that branch' USING ERRCODE = '42501';
  END IF;
  IF r.requested_by = a.staff_id THEN
    RAISE EXCEPTION 'ERR_APPROVER_IS_REQUESTER: another person answers' USING ERRCODE = 'P0422';
  END IF;
  IF r.state <> 'requested' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: reversal_answered' USING ERRCODE = '55000';
  END IF;
  IF p_confirm IS NULL OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF NOT p_confirm THEN
    v_un := '[]'::jsonb;
  END IF;
  IF jsonb_typeof(v_un) <> 'array' OR jsonb_array_length(v_un) > 100
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_un) x WHERE jsonb_typeof(x) <> 'object' OR coalesce(x ->> 'quantity', '') !~ '^[1-9][0-9]{0,8}$')
     OR (SELECT count(DISTINCT x ->> 'line_id') FROM jsonb_array_elements(v_un) x) <> jsonb_array_length(v_un)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_un) x WHERE NOT EXISTS (
          SELECT 1 FROM public.package_session_materials(a.tenant_id, r.execution_id) m WHERE m.line_id::text = x ->> 'line_id' AND m.quantity >= (x ->> 'quantity')::numeric)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: unopened' USING ERRCODE = '22023';
  END IF;
  UPDATE public.package_session_reversals SET state = CASE WHEN p_confirm THEN 'confirmed' ELSE 'denied' END, answer_reason = btrim(p_reason), unopened = v_un,
         answered_by = a.staff_id, answered_as = a.role, answered_at = clock_timestamp()
   WHERE tenant_id = r.tenant_id AND id = r.id;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (r.tenant_id, r.branch_id, 'SessionReversalAnswered', 'package_session_reversal', r.id, a.staff_id, a.role,
          jsonb_build_object('reversal_id', r.id, 'session_id', r.session_id, 'outcome', CASE WHEN p_confirm THEN 'confirmed' ELSE 'denied' END));
  PERFORM public.audit_append('money_correction', 'package_session', r.session_id, 'success', CASE WHEN p_confirm THEN 'session_reversal_confirmed' ELSE 'session_reversal_denied' END);
  RETURN CASE WHEN p_confirm THEN 'confirmed' ELSE 'denied' END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_session_reversal_answer(uuid, boolean, text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_session_reversal_answer(uuid, boolean, text, jsonb) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.package_session_reversal_decide(p_reversal uuid, p_approve boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.package_actor(ARRAY['owner']);
  r public.package_session_reversals;
  pk public.packages;
  s public.package_sessions;
  v_now timestamptz := clock_timestamp();
  v_block text;
  v_entry uuid;
  v_reason text := NULLIF(btrim(coalesce(p_reason, '')), '');
  c record;
  m record;
BEGIN
  SELECT * INTO r FROM public.package_session_reversals x WHERE x.tenant_id = a.tenant_id AND x.id = p_reversal;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: reversal not found' USING ERRCODE = 'P0002';
  END IF;
  -- the lock order of the package commands: package, its sessions, then the rest
  SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = a.tenant_id AND x.id = r.package_id FOR UPDATE;
  PERFORM 1 FROM public.package_sessions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id ORDER BY x.seq FOR UPDATE;
  SELECT * INTO r FROM public.package_session_reversals x WHERE x.tenant_id = a.tenant_id AND x.id = p_reversal FOR UPDATE;
  IF a.staff_id IN (r.requested_by, r.answered_by) THEN
    RAISE EXCEPTION 'ERR_APPROVER_IS_REQUESTER: another person decides' USING ERRCODE = 'P0422';
  END IF;
  IF r.state <> 'confirmed' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN r.state = 'requested' THEN 'reversal_unanswered' ELSE 'reversal_decided' END USING ERRCODE = '55000';
  END IF;
  IF p_approve IS NULL OR length(coalesce(v_reason, '')) > 500 OR (NOT p_approve OR v_reason IS NOT NULL) AND length(coalesce(v_reason, '')) < 3 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM public.package_sessions x WHERE x.tenant_id = r.tenant_id AND x.id = r.session_id;
  IF NOT p_approve THEN
    UPDATE public.package_session_reversals SET state = 'rejected', decision_reason = v_reason, decided_by = a.staff_id, decided_as = a.role, decided_at = v_now
     WHERE tenant_id = r.tenant_id AND id = r.id;
    PERFORM public.audit_append('money_correction', 'package_session', s.id, 'success', 'session_reversal_rejected');
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (r.tenant_id, r.branch_id, 'SessionReversalRejected', 'package_session_reversal', r.id, a.staff_id, a.role, jsonb_build_object('reversal_id', r.id, 'session_id', s.id));
    RETURN jsonb_build_object('state', 'rejected');
  END IF;
  v_block := public.package_session_reversal_block(s);
  IF v_block = 'not_counted' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_counted' USING ERRCODE = '55000';
  ELSIF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: %', v_block USING ERRCODE = 'P0422';
  END IF;
  -- the value back: a new session while the package is open, money on the balance once it is closed
  IF pk.state <> 'active' AND s.allocated_value > 0 THEN
    v_entry := public.balance_post(pk.tenant_id, pk.patient_id, pk.sold_branch_id, 'from_session_reversal', s.allocated_value,
                                   jsonb_build_object('source_kind', 'package_session', 'source_id', s.id), 'session_reversal:' || r.id::text, a.staff_id, a.role);
  END IF;
  UPDATE public.package_session_reversals SET state = 'approved', decision_reason = v_reason, decided_by = a.staff_id, decided_as = a.role, decided_at = v_now,
         amount = s.allocated_value, balance_entry_id = v_entry
   WHERE tenant_id = r.tenant_id AND id = r.id;
  UPDATE public.package_sessions SET state = 'reversed', reversed_at = v_now, version = version + 1 WHERE tenant_id = s.tenant_id AND id = s.id;
  IF pk.state = 'active' THEN
    INSERT INTO public.package_sessions (tenant_id, package_id, seq, service_item_id, allocated_value, tax_category, tax_basis, vat_base, vat_amount, replaces_session_id)
    SELECT s.tenant_id, s.package_id, max(x.seq) + 1, s.service_item_id, s.allocated_value, s.tax_category, s.tax_basis, s.vat_base, s.vat_amount, s.id
      FROM public.package_sessions x WHERE x.tenant_id = s.tenant_id AND x.package_id = s.package_id;
  END IF;
  -- the commission of that treatment (already paid out: it is taken from the next payout, BILL-15), and what the seller earned on money that
  -- went back to the balance of a closed package
  FOR c IN SELECT cc.id FROM public.commission_contributions cc WHERE cc.tenant_id = r.tenant_id AND cc.source_kind = 'treatment_execution' AND cc.source_id = r.execution_id ORDER BY cc.id LOOP
    PERFORM public.commission_reverse_contribution(r.tenant_id, c.id, 'session_reversal', 'package_session_reversal', r.id);
  END LOOP;
  IF v_entry IS NOT NULL AND pk.invoice_line_id IS NOT NULL THEN
    PERFORM public.commission_line_moved(pk.tenant_id, pk.invoice_line_id,
      greatest(0, public.kasir_line_paid(pk.tenant_id, pk.invoice_line_id)
                  - (SELECT coalesce(sum(x.allocated_value), 0) FROM public.package_sessions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id AND x.state = 'redeemed')
                  - pk.vat_reversed_amount)::bigint, 'session_reversal', 'package_session_reversal', r.id);
  END IF;
  -- only what the room said is still unopened goes back to the room's stock; the rest stays used
  FOR m IN SELECT x.batch_id, x.depot_id, sum((u ->> 'quantity')::numeric) AS quantity FROM jsonb_array_elements(r.unopened) u
             JOIN public.package_session_materials(r.tenant_id, r.execution_id) x ON x.line_id::text = u ->> 'line_id' GROUP BY x.batch_id, x.depot_id ORDER BY x.batch_id LOOP
    PERFORM public.stock_move_depot(r.tenant_id, m.batch_id, m.depot_id, 'adjust', m.quantity, 'Bahan belum dibuka, sesi dikoreksi', 'package_session_reversal', r.id, a.staff_id, a.role, NULL);
  END LOOP;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (r.tenant_id, r.branch_id, 'SessionReversed', 'package_session', s.id, a.staff_id, a.role,
          jsonb_build_object('reversal_id', r.id, 'session_id', s.id, 'package_id', pk.id, 'patient_id', pk.patient_id));
  PERFORM public.audit_append('money_correction', 'package_session', s.id, 'success', 'session_reversed');
  RETURN jsonb_build_object('state', 'approved', 'amount', s.allocated_value, 'to', CASE WHEN v_entry IS NULL THEN 'package' ELSE 'balance' END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_session_reversal_decide(uuid, boolean, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_session_reversal_decide(uuid, boolean, text) TO clinic_app;--> statement-breakpoint

-- ── readers ──
-- One session and its latest request. The cashier roles read it as they read packages; a room role only the sessions it may answer for.
CREATE FUNCTION public.package_session_reversal_get(p_session uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.package_actor(ARRAY['owner','manager','fo_cashier','finance','auditor','doctor','nurse','therapist','facility_head']);
  s public.package_sessions;
  pk public.packages;
  r public.package_session_reversals;
  e public.treatment_executions;
  v_block text;
  v_open boolean;
  v_answers boolean;
BEGIN
  SELECT * INTO s FROM public.package_sessions x WHERE x.tenant_id = a.tenant_id AND x.id = p_session;
  v_answers := s.reserved_execution_id IS NOT NULL AND public.package_session_reversal_answers(a.tenant_id, s.reserved_execution_id, a.staff_id, a.role, a.branch_id);
  IF s.id IS NULL OR a.role IN ('doctor','nurse','therapist','facility_head') AND NOT v_answers THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: session not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = a.tenant_id AND x.id = s.package_id;
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = a.tenant_id AND x.id = s.reserved_execution_id;
  SELECT * INTO r FROM public.package_session_reversals x WHERE x.tenant_id = a.tenant_id AND x.session_id = s.id ORDER BY x.requested_at DESC, x.id DESC LIMIT 1;
  v_block := public.package_session_reversal_block(s);
  v_open := coalesce(r.state IN ('requested','confirmed','approved'), false);
  RETURN jsonb_build_object('session_id', s.id, 'seq', s.seq, 'state', s.state, 'value', s.allocated_value, 'redeemed_at', s.redeemed_at, 'visit_id', s.reserved_visit_id,
    'service', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = s.tenant_id AND cv.item_id = s.service_item_id AND cv.state = 'active' LIMIT 1),
    'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = s.tenant_id AND b.id = s.redeemed_branch_id),
    'package', jsonb_build_object('id', pk.id, 'state', pk.state, 'name', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id)),
    'owner_patient_id', pk.patient_id, 'patient', public.kasir_patient_json(s.tenant_id, coalesce(s.beneficiary_patient_id, pk.patient_id), a.role = 'auditor'),
    'performer', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = e.tenant_id AND x.id = e.performer_staff_id),
    'blocked', v_block, 'can_request', a.role IN ('fo_cashier','manager') AND s.redeemed_branch_id = a.branch_id AND v_block IS NULL AND NOT v_open,
    'can_answer', coalesce(r.state = 'requested' AND v_answers AND r.requested_by <> a.staff_id, false),
    'can_decide', coalesce(r.state = 'confirmed' AND a.role = 'owner' AND a.staff_id NOT IN (r.requested_by, r.answered_by), false),
    'materials', coalesce((SELECT jsonb_agg(jsonb_build_object('line_id', m.line_id, 'name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'quantity', trunc(m.quantity),
                             'unopened', coalesce((SELECT (u ->> 'quantity')::numeric FROM jsonb_array_elements(coalesce(r.unopened, '[]'::jsonb)) u WHERE u ->> 'line_id' = m.line_id::text), 0))
                             ORDER BY lb.name, b.batch_no, m.line_id)
                             FROM public.package_session_materials(s.tenant_id, s.reserved_execution_id) m
                             JOIN public.stock_items i ON i.tenant_id = s.tenant_id AND i.id = m.item_id
                             JOIN public.stock_batches b ON b.tenant_id = s.tenant_id AND b.id = m.batch_id
                             CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
                            WHERE m.quantity >= 1), '[]'::jsonb),
    'request', CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object('id', r.id, 'state', r.state, 'reason', r.request_reason, 'at', r.requested_at,
        'by', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = r.tenant_id AND x.id = r.requested_by), 'by_role', r.requested_as,
        'answer', r.answer_reason, 'answered_at', r.answered_at, 'answered_as', r.answered_as,
        'answered_by', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = r.tenant_id AND x.id = r.answered_by),
        'decision', r.decision_reason, 'decided_at', r.decided_at,
        'decided_by', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = r.tenant_id AND x.id = r.decided_by),
        'amount', r.amount, 'to', CASE WHEN r.state = 'approved' THEN CASE WHEN r.balance_entry_id IS NULL THEN 'package' ELSE 'balance' END END) END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_session_reversal_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_session_reversal_get(uuid) TO clinic_app;--> statement-breakpoint

-- What waits for this person: the room sees the requests it may answer, the owner the confirmed ones, the cashier side its branch's open ones.
CREATE FUNCTION public.package_session_reversal_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.package_actor(ARRAY['owner','manager','fo_cashier','doctor','nurse','therapist','facility_head']);
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'session_id', x.session_id, 'state', x.state, 'at', x.requested_at,
      'patient', public.kasir_patient_json(x.tenant_id, x.patient_id, false), 'package', x.package, 'service', x.service, 'redeemed_at', x.redeemed_at, 'branch', x.branch)
      ORDER BY x.requested_at, x.id)
    FROM (SELECT r.id, r.tenant_id, r.session_id, r.state, r.requested_at, s.redeemed_at, coalesce(s.beneficiary_patient_id, pk.patient_id) AS patient_id, cv.name AS package, b.name AS branch,
                 (SELECT sv.name FROM public.catalog_versions sv WHERE sv.tenant_id = s.tenant_id AND sv.item_id = s.service_item_id AND sv.state = 'active' LIMIT 1) AS service
            FROM public.package_session_reversals r JOIN public.package_sessions s ON s.tenant_id = r.tenant_id AND s.id = r.session_id
            JOIN public.packages pk ON pk.tenant_id = r.tenant_id AND pk.id = r.package_id JOIN public.catalog_versions cv ON cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
            JOIN public.branches b ON b.tenant_id = r.tenant_id AND b.id = r.branch_id
           WHERE r.tenant_id = a.tenant_id
             AND CASE WHEN a.role = 'owner' THEN r.state = 'confirmed' AND a.staff_id NOT IN (r.requested_by, r.answered_by)
                      WHEN a.role IN ('manager','fo_cashier') THEN r.state IN ('requested','confirmed') AND r.branch_id = a.branch_id
                      ELSE r.state = 'requested' AND r.requested_by <> a.staff_id
                           AND public.package_session_reversal_answers(a.tenant_id, r.execution_id, a.staff_id, a.role, a.branch_id) END
           ORDER BY r.requested_at, r.id LIMIT 200) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_session_reversal_list() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_session_reversal_list() TO clinic_app;
