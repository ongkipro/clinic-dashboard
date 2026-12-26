-- 0262_deposit_outcomes: b-cash-4 (P07, rulebook 1 to 5, 7, 8 and 14; PR-22, PR-83, BILL-13, BILL-14, DEC-146). REVIEW_REQUIRED (money).
-- What happens to a booking DP when the patient came, was not treated, was moved by the clinic, was here on another visit, was marked wrongly, or paid it in
-- the old system. DP stays off (SET-10) until the lawyer has answered; nothing here turns it on. Expand-only: DPs already decided keep their record.

-- ── A DP the clinic owes back: waiting for the patient's choice, then in the balance with the right to money ─────────────────────────────────────────────
CREATE TABLE "deposit_claims" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"deposit_id" uuid NOT NULL,
	"visit_id" uuid,
	"cause" text NOT NULL,
	"state" text NOT NULL,
	"reason" text,
	"refund_id" uuid,
	"opened_by" uuid NOT NULL,
	"opened_as" text NOT NULL,
	"opened_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"confirmed_by" uuid,
	"confirmed_as" text,
	"confirmed_at" timestamp with time zone,
	CONSTRAINT "deposit_claims_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "deposit_claims_deposit_key" UNIQUE("tenant_id","deposit_id"),
	CONSTRAINT "deposit_claims_check" CHECK ("deposit_claims"."cause" in ('clinic','doctor','declined') and "deposit_claims"."state" in ('unconfirmed','waiting','balance','closed')
      and ("deposit_claims"."reason" is null or length(btrim("deposit_claims"."reason")) between 3 and 500) and "deposit_claims"."opened_as" in ('owner','manager','fo_cashier','doctor')
      and num_nonnulls("deposit_claims"."confirmed_by", "deposit_claims"."confirmed_as", "deposit_claims"."confirmed_at") in (0, 3) and ("deposit_claims"."confirmed_as" is null or "deposit_claims"."confirmed_as" in ('owner','manager','doctor'))
      and ("deposit_claims"."state" not in ('waiting','balance') or "deposit_claims"."confirmed_at" is not null) and ("deposit_claims"."state" <> 'unconfirmed' or "deposit_claims"."confirmed_at" is null))
);--> statement-breakpoint
ALTER TABLE "deposit_claims" ADD CONSTRAINT "deposit_claims_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_claims" ADD CONSTRAINT "deposit_claims_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_claims" ADD CONSTRAINT "deposit_claims_deposit_fk" FOREIGN KEY ("tenant_id","deposit_id") REFERENCES "public"."booking_deposits"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_claims" ADD CONSTRAINT "deposit_claims_visit_fk" FOREIGN KEY ("tenant_id","visit_id") REFERENCES "public"."visits"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_claims" ADD CONSTRAINT "deposit_claims_refund_fk" FOREIGN KEY ("tenant_id","refund_id") REFERENCES "public"."refunds"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_claims" ADD CONSTRAINT "deposit_claims_opened_by_fk" FOREIGN KEY ("tenant_id","opened_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_claims" ADD CONSTRAINT "deposit_claims_confirmed_by_fk" FOREIGN KEY ("tenant_id","confirmed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deposit_claims_open_idx" ON "deposit_claims" USING btree ("tenant_id","branch_id") WHERE "deposit_claims"."state" <> 'closed';--> statement-breakpoint
CREATE UNIQUE INDEX "deposit_claims_refund_key" ON "deposit_claims" USING btree ("tenant_id","refund_id") WHERE "deposit_claims"."refund_id" is not null;--> statement-breakpoint
-- ── A wrong forfeit corrected: one row per DP, taken back at most once ──────────────────────────────────────────────────────────────────────────────────
CREATE TABLE "deposit_corrections" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"deposit_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"reason" text NOT NULL,
	"amount" bigint NOT NULL,
	"vat_amount" bigint NOT NULL,
	"balance_entry_id" uuid NOT NULL,
	"no_show" boolean NOT NULL,
	"decided_by" uuid NOT NULL,
	"decided_as" text NOT NULL,
	"decided_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"reversed_by" uuid,
	"reversed_at" timestamp with time zone,
	"reversed_reason" text,
	"reversal_entry_id" uuid,
	CONSTRAINT "deposit_corrections_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "deposit_corrections_deposit_key" UNIQUE("tenant_id","deposit_id"),
	CONSTRAINT "deposit_corrections_check" CHECK ("deposit_corrections"."kind" in ('mistake','emergency') and length(btrim("deposit_corrections"."reason")) between 3 and 300 and "deposit_corrections"."amount" >= 1
      and "deposit_corrections"."vat_amount" between 0 and "deposit_corrections"."amount" and "deposit_corrections"."decided_as" in ('owner','manager')
      and num_nonnulls("deposit_corrections"."reversed_by", "deposit_corrections"."reversed_at", "deposit_corrections"."reversed_reason", "deposit_corrections"."reversal_entry_id") in (0, 4)
      and ("deposit_corrections"."reversed_reason" is null or length(btrim("deposit_corrections"."reversed_reason")) between 3 and 300))
);--> statement-breakpoint
ALTER TABLE "deposit_corrections" ADD CONSTRAINT "deposit_corrections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_corrections" ADD CONSTRAINT "deposit_corrections_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_corrections" ADD CONSTRAINT "deposit_corrections_deposit_fk" FOREIGN KEY ("tenant_id","deposit_id") REFERENCES "public"."booking_deposits"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_corrections" ADD CONSTRAINT "deposit_corrections_entry_fk" FOREIGN KEY ("tenant_id","balance_entry_id") REFERENCES "public"."balance_entries"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_corrections" ADD CONSTRAINT "deposit_corrections_reversal_fk" FOREIGN KEY ("tenant_id","reversal_entry_id") REFERENCES "public"."balance_entries"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_corrections" ADD CONSTRAINT "deposit_corrections_decided_by_fk" FOREIGN KEY ("tenant_id","decided_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_corrections" ADD CONSTRAINT "deposit_corrections_reversed_by_fk" FOREIGN KEY ("tenant_id","reversed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deposit_corrections_at_idx" ON "deposit_corrections" USING btree ("tenant_id","decided_at");--> statement-breakpoint
ALTER TABLE "booking_deposits" ADD COLUMN "decision_note" text;--> statement-breakpoint
ALTER TABLE "booking_deposits" ADD CONSTRAINT "booking_deposits_note_check" CHECK ("booking_deposits"."decision_note" is null or length(btrim("booking_deposits"."decision_note")) between 3 and 500);--> statement-breakpoint
ALTER TABLE "booking_deposits" DROP CONSTRAINT "booking_deposits_check";--> statement-breakpoint
-- 0249 check: the doctor who stops a visit moves a DP that was paid from the balance back to it.
ALTER TABLE public.booking_deposits ADD CONSTRAINT booking_deposits_check CHECK ((((amount >= 1) AND (amount <= '1000000000000'::bigint)) AND (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$'::text) AND (method = ANY (ARRAY['cash'::text, 'edc'::text, 'transfer'::text, 'balance'::text])) AND (state = ANY (ARRAY['held'::text, 'applied'::text, 'moved_to_balance'::text, 'forfeited'::text, 'refunded'::text, 'opening_reversed'::text])) AND (tax_category = ANY (ARRAY['exempt_medical'::text, 'taxable_service'::text, 'taxable_goods'::text, 'non_object'::text])) AND (vat_base >= 0) AND (vat_amount >= 0) AND ((vat_base + vat_amount) = amount) AND (is_pkp_at_receipt OR (vat_amount = 0)) AND ((vat_recognised_amount >= 0) AND (vat_recognised_amount <= vat_amount)) AND ((cutoff_hours >= 0) AND (cutoff_hours <= 72)) AND (received_as = ANY (ARRAY['owner'::text, 'manager'::text, 'fo_cashier'::text, 'finance'::text])) AND ((state = 'held'::text) = (decided_at IS NULL)) AND ((state = 'held'::text) = (decided_by IS NULL)) AND ((state = 'applied'::text) = (applied_line_id IS NOT NULL)) AND ((state = 'refunded'::text) = (refund_method IS NOT NULL)) AND ((refund_method IS NULL) OR (refund_method = ANY (ARRAY['cash'::text, 'edc'::text, 'transfer'::text]))) AND ((refund_details IS NULL) OR ((refund_method = ANY (ARRAY['edc'::text, 'transfer'::text])) AND (jsonb_typeof(refund_details) = 'object'::text))) AND ((state = 'held'::text) OR (decision_code ~ '^[a-z][a-z_]{2,40}$'::text)) AND ((decided_as IS NULL) OR (decided_as = ANY (ARRAY['owner'::text, 'admin_pusat'::text, 'manager'::text, 'fo_cashier'::text, 'central_cs'::text, 'finance'::text, 'doctor'::text]))) AND (((NOT is_opening) AND (appointment_id IS NOT NULL) AND (catalog_version_id IS NOT NULL) AND (receipt_id IS NOT NULL) AND (opening_batch_id IS NULL) AND (state <> 'opening_reversed'::text)) OR (is_opening AND (receipt_id IS NULL) AND (opening_batch_id IS NOT NULL)))));--> statement-breakpoint
ALTER TABLE "balance_entries" DROP CONSTRAINT "balance_entries_check";--> statement-breakpoint
ALTER TABLE "balance_entries" ADD CONSTRAINT "balance_entries_check" CHECK ("balance_entries"."kind" in ('top_up','use','from_expiry','from_cancel','from_interrupted_treatment','from_substitution','from_refund','dp_transfer','cash_refund','opening_balance','opening_reversal','to_package_restore','from_session_reversal','merge_undo_out','merge_undo_in','merge_restore','dp_correction_undo') and "balance_entries"."amount" <> 0 and "balance_entries"."balance_after" >= 0
      and ("balance_entries"."kind" in ('use','cash_refund','opening_reversal','to_package_restore','merge_undo_out','dp_correction_undo')) = ("balance_entries"."amount" < 0)
      and not "balance_entries"."vat_settled"
      and num_nonnulls("balance_entries"."payment_id", "balance_entries"."charge_id", "balance_entries"."source_id") = 1
      and ("balance_entries"."source_kind" is null) = ("balance_entries"."source_id" is null) and ("balance_entries"."source_kind" is null or "balance_entries"."source_kind" ~ '^[a-z][a-z_]{1,40}$')
      and ("balance_entries"."kind" = 'use') = ("balance_entries"."payment_id" is not null)
      and ("balance_entries"."reason" is null or length(btrim("balance_entries"."reason")) between 3 and 500)
      and "balance_entries"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$');--> statement-breakpoint
ALTER TABLE "vat_events" DROP CONSTRAINT "vat_events_check";--> statement-breakpoint
ALTER TABLE "vat_events" ADD CONSTRAINT "vat_events_check" CHECK ("vat_events"."delta" <> 0 and "vat_events"."object_kind" in ('line','package','session','deposit')
      and "vat_events"."cause" in ('session_delivery','receivable_convert','interrupted','package_close_line','package_close_package','package_sync_reversal','deposit_apply','session_attribution','line_delivery','line_void','deposit_correction'));--> statement-breakpoint
ALTER TABLE public.deposit_claims ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY deposit_claims_read ON public.deposit_claims FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.deposit_readable(tenant_id, branch_id));--> statement-breakpoint
CREATE POLICY deposit_claims_operator_read ON public.deposit_claims FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.deposit_claims', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.deposit_claims TO clinic_app, clinic_operator;--> statement-breakpoint
CREATE TRIGGER deposit_claims_no_truncate BEFORE TRUNCATE ON public.deposit_claims FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.deposit_claims ENABLE ALWAYS TRIGGER deposit_claims_no_truncate;--> statement-breakpoint
ALTER TABLE public.deposit_corrections ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY deposit_corrections_read ON public.deposit_corrections FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.deposit_readable(tenant_id, branch_id));--> statement-breakpoint
CREATE POLICY deposit_corrections_operator_read ON public.deposit_corrections FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.deposit_corrections', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.deposit_corrections TO clinic_app, clinic_operator;--> statement-breakpoint
CREATE TRIGGER deposit_corrections_no_truncate BEFORE TRUNCATE ON public.deposit_corrections FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.deposit_corrections ENABLE ALWAYS TRIGGER deposit_corrections_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.deposit_claims_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE'
     OR to_jsonb(NEW) - ARRAY['cause','state','refund_id','confirmed_by','confirmed_as','confirmed_at'] <> to_jsonb(OLD) - ARRAY['cause','state','refund_id','confirmed_by','confirmed_as','confirmed_at']
     OR OLD.state <> 'unconfirmed' AND (NEW.cause, NEW.confirmed_by, NEW.confirmed_as, NEW.confirmed_at) IS DISTINCT FROM (OLD.cause, OLD.confirmed_by, OLD.confirmed_as, OLD.confirmed_at)
     OR NEW.state <> OLD.state AND (OLD.state, NEW.state) NOT IN (('unconfirmed','waiting'),('unconfirmed','balance'),('unconfirmed','closed'),('waiting','balance'),('waiting','closed'),('balance','closed'))
     OR NEW.refund_id IS DISTINCT FROM OLD.refund_id AND (NEW.state <> 'balance' OR EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = OLD.tenant_id AND r.id = OLD.refund_id AND r.state <> 'failed')) THEN
    RAISE EXCEPTION 'a deposit claim only moves forward' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_claims_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER deposit_claims_guard BEFORE UPDATE OR DELETE ON public.deposit_claims FOR EACH ROW EXECUTE FUNCTION public.deposit_claims_guard();--> statement-breakpoint
ALTER TABLE public.deposit_claims ENABLE ALWAYS TRIGGER deposit_claims_guard;--> statement-breakpoint
CREATE FUNCTION public.deposit_corrections_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NOT (OLD.reversed_at IS NULL AND NEW.reversed_at IS NOT NULL
       AND to_jsonb(NEW) - ARRAY['reversed_by','reversed_at','reversed_reason','reversal_entry_id'] = to_jsonb(OLD) - ARRAY['reversed_by','reversed_at','reversed_reason','reversal_entry_id']) THEN
    RAISE EXCEPTION 'a deposit correction is only taken back, once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_corrections_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER deposit_corrections_guard BEFORE UPDATE OR DELETE ON public.deposit_corrections FOR EACH ROW EXECUTE FUNCTION public.deposit_corrections_guard();--> statement-breakpoint
ALTER TABLE public.deposit_corrections ENABLE ALWAYS TRIGGER deposit_corrections_guard;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.deposit_claims', 'tenant-ledger', 'cashier', '{owner,finance,auditor,manager,fo_cashier}', 'deposit definers (src/modules/cashier/deposits)', 'the deposit''s branch'),
  ('public.deposit_corrections', 'tenant-ledger', 'cashier', '{owner,finance,auditor,manager,fo_cashier}', 'deposit definers (src/modules/cashier/deposits)', 'the deposit''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.deposit_claims', 'personal'), ('public.deposit_corrections', 'personal');--> statement-breakpoint
DROP FUNCTION public.deposit_decide(booking_deposits, text, text, uuid, text, text, jsonb);--> statement-breakpoint
-- 0093 body with a note for a decision the owner or the manager made against the ordinary rule.
CREATE FUNCTION public.deposit_decide(d booking_deposits, p_outcome text, p_code text, p_staff uuid, p_role text, p_refund_method text, p_refund_details jsonb, p_note text DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_at timestamptz := clock_timestamp();
BEGIN
  IF d.state <> 'held' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: deposit_decided' USING ERRCODE = '55000';
  END IF;
  UPDATE public.booking_deposits SET state = p_outcome, decision_code = p_code, decided_by = p_staff, decided_as = p_role, decided_at = v_at,
         vat_recognised_amount = CASE WHEN p_outcome IN ('moved_to_balance','refunded') THEN 0 ELSE vat_recognised_amount END,
         refund_method = p_refund_method, refund_details = p_refund_details, decision_note = NULLIF(btrim(p_note), '')
   WHERE tenant_id = d.tenant_id AND id = d.id;
  IF p_outcome = 'moved_to_balance' THEN
    PERFORM public.balance_post(d.tenant_id, d.patient_id, d.branch_id, 'dp_transfer', d.amount,
                                jsonb_build_object('source_kind', 'booking_deposit', 'source_id', d.id), 'dp_transfer:' || d.id::text, p_staff, p_role);
  END IF;
  -- P07: an open choice follows the DP. In the balance the right to money stays; a stop not yet confirmed by the doctor can still be confirmed.
  UPDATE public.deposit_claims SET state = CASE WHEN p_outcome = 'moved_to_balance' THEN 'balance' ELSE 'closed' END
   WHERE tenant_id = d.tenant_id AND deposit_id = d.id AND (state = 'waiting' OR state = 'unconfirmed' AND p_outcome <> 'moved_to_balance');
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (d.tenant_id, d.branch_id, CASE p_outcome WHEN 'moved_to_balance' THEN 'BookingDepositMovedToBalance' WHEN 'forfeited' THEN 'BookingDepositForfeited'
                                                   ELSE 'BookingDepositRefunded' END,
          'booking_deposit', d.id, p_staff, p_role, jsonb_strip_nulls(jsonb_build_object('deposit_id', d.id, 'appointment_id', d.appointment_id, 'code', p_code)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_decide(booking_deposits, text, text, uuid, text, text, jsonb, text) FROM PUBLIC;--> statement-breakpoint
-- ── Reading what happened ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- A visit counts when it holds at least one service, consultation or doctor's note; a check-in alone, or a product, does not (rulebook 1 and 7).
CREATE FUNCTION public.visit_has_care(p_tenant uuid, p_visit uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit)
      OR EXISTS (SELECT 1 FROM public.examinations x WHERE x.tenant_id = p_tenant AND x.visit_id = p_visit)
      OR EXISTS (SELECT 1 FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
                   JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id
                  WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND (i.consultation OR ci.kind IN ('service','package')))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_has_care(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- Where the patient was seen on the day of the booking, on another visit than the booking's own: 'here', 'elsewhere' (another branch) or null.
CREATE FUNCTION public.appointment_visited(ap appointments) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN bool_or(v.branch_id = ap.branch_id) THEN 'here' WHEN count(*) > 0 THEN 'elsewhere' END
    FROM public.visits v JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
   WHERE v.tenant_id = ap.tenant_id AND v.patient_id = ANY (public.patient_cluster(ap.tenant_id, public.patient_canonical(ap.tenant_id, ap.patient_id)))
     AND v.appointment_id IS DISTINCT FROM ap.id AND (v.checked_in_at AT TIME ZONE b.timezone)::date = (ap.starts_at AT TIME ZONE b.timezone)::date
     AND public.visit_has_care(v.tenant_id, v.id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_visited(appointments) FROM PUBLIC;--> statement-breakpoint
-- What the patient's own change, or a no-show, does to a held DP now. Read by the screen and by the change itself, so both say the same.
-- visited_here: nobody forfeits it from here (deposit_visited decides); visited_elsewhere: only the owner or a branch manager goes on.
CREATE FUNCTION public.deposit_change_result(ap appointments, d booking_deposits, p_no_show boolean, p_role text, OUT result text, OUT why text) RETURNS record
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
  result := 'forfeited'; why := CASE WHEN p_no_show THEN 'no_show' ELSE 'after_cutoff' END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_change_result(appointments, booking_deposits, boolean, text) FROM PUBLIC;--> statement-breakpoint
-- Of a DP the clinic owes back that already went to the balance: how much the patient may still ask in money. The clinic's money is spent last, so what is
-- left is the lowest the balance has been since, less what other requests already hold.
CREATE FUNCTION public.deposit_claimable(d booking_deposits) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN d.method = 'balance' OR d.is_opening THEN 0 WHEN d.state = 'held' THEN d.amount
    ELSE coalesce((SELECT greatest(0, least(d.amount, acc.balance - w.held,
             coalesce((SELECT min(e.balance_after) FROM public.balance_entries e WHERE e.tenant_id = acc.tenant_id AND e.account_id = acc.id AND e.seq >= t.seq), 0) - w.held))
           FROM public.balance_accounts acc
           JOIN LATERAL (SELECT max(e.seq) AS seq FROM public.balance_entries e WHERE e.tenant_id = acc.tenant_id AND e.account_id = acc.id AND e.kind = 'dp_transfer' AND e.source_id = d.id) t ON t.seq IS NOT NULL
           CROSS JOIN LATERAL (SELECT coalesce(sum(r.amount), 0) AS held FROM public.refunds r WHERE r.tenant_id = acc.tenant_id AND r.patient_id = acc.patient_id AND r.kind = 'balance'
                                  AND r.state IN ('requested','approved')) w
          WHERE acc.tenant_id = d.tenant_id AND acc.patient_id = public.patient_canonical(d.tenant_id, d.patient_id)), 0) END::bigint
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_claimable(booking_deposits) FROM PUBLIC;--> statement-breakpoint
-- The clinic is the cause: the DP waits for the patient's choice. One paid from the balance, or taken over from the old system, goes back to the balance.
CREATE FUNCTION public.deposit_clinic_cause(d booking_deposits, p_cause text, p_reason text, p_visit uuid, p_staff uuid, p_role text) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF d.method = 'balance' OR d.is_opening THEN
    PERFORM public.deposit_decide(d, 'moved_to_balance', CASE WHEN p_visit IS NULL THEN 'clinic_cancel' ELSE 'visit_stopped' END, p_staff, p_role, NULL, NULL, p_reason);
    RETURN;
  END IF;
  INSERT INTO public.deposit_claims (tenant_id, branch_id, deposit_id, visit_id, cause, state, reason, opened_by, opened_as, confirmed_by, confirmed_as, confirmed_at)
  VALUES (d.tenant_id, d.branch_id, d.id, p_visit, p_cause, 'waiting', p_reason, p_staff, p_role, p_staff, p_role, clock_timestamp());
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_clinic_cause(booking_deposits, text, text, uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
-- The booked service is on this bill but what is left to pay on it is less than the DP: the whole DP goes to the balance and the bill is paid from it in
-- the same step (rulebook 1). While a discount on that line waits, or the patient still has to choose, nothing moves. The amount moved, or 0.
CREATE FUNCTION public.deposit_to_bill(i invoices, d booking_deposits, p_staff uuid, p_role text) RETURNS bigint
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.state = 'waiting')
     OR (SELECT count(*) = 0 OR bool_or(public.discount_pending(l.tenant_id, l.id)) FROM public.invoice_lines l
          WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.plan_item_id IS NULL AND l.substitution_id IS NULL
            AND l.item_id = (SELECT cv.item_id FROM public.catalog_versions cv WHERE cv.tenant_id = d.tenant_id AND cv.id = d.catalog_version_id)) THEN
    RETURN 0;
  END IF;
  PERFORM public.deposit_decide(d, 'moved_to_balance', 'arrived_not_billed', p_staff, p_role, NULL, NULL);
  PERFORM public.deposit_pay_bills(i.tenant_id, i.visit_id, d, p_staff, p_role);
  RETURN d.amount;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_to_bill(invoices, booking_deposits, uuid, text) FROM PUBLIC;--> statement-breakpoint
-- A DP that just went to the balance pays what is open on the visit's bills, the oldest first, never more than the DP.
CREATE FUNCTION public.deposit_pay_bills(p_tenant uuid, p_visit uuid, d booking_deposits, p_staff uuid, p_role text) RETURNS bigint
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  i public.invoices;
  v_left bigint := d.amount;
  v_pay bigint;
BEGIN
  IF NOT public.kasir_method_enabled('balance', clock_timestamp()) THEN
    RETURN 0;
  END IF;
  FOR i IN SELECT x.* FROM public.invoices x WHERE x.tenant_id = p_tenant AND x.visit_id = p_visit AND x.state = 'issued' ORDER BY x.issued_at, x.id FOR UPDATE LOOP
    v_pay := least(v_left, public.kasir_payable(i.tenant_id, i.id));
    CONTINUE WHEN v_pay <= 0;
    PERFORM public.kasir_record_payment(i, 'dp:' || d.id::text || ':' || i.id::text, jsonb_build_array(jsonb_build_object('method', 'balance', 'amount', v_pay)), NULL, p_staff, p_role, clock_timestamp());
    v_left := v_left - v_pay;
  END LOOP;
  RETURN d.amount - v_left;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_pay_bills(uuid, uuid, booking_deposits, uuid, text) FROM PUBLIC;

-- ── The patient came and was not treated (rulebook 2) ────────────────────────────────────────────────────────────────────────────────────────────────
-- Three fixed reasons, no free text. 'doctor' and 'declined' count once the doctor taps them; the cashier may record them first, unconfirmed.
-- 'clinic' is the owner's or the branch manager's (DEC-146). Also after the DP went to the balance by itself.
CREATE FUNCTION public.deposit_stop(p_visit uuid, p_cause text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
  d public.booking_deposits;
  c public.deposit_claims;
  v_sure boolean;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','manager','fo_cashier','doctor') OR a.role <> 'owner' AND a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not say why a visit stopped' USING ERRCODE = '42501';
  END IF;
  IF p_cause IS NULL OR p_cause NOT IN ('clinic','doctor','declined') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: cause' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit FOR UPDATE;
  IF v.id IS NULL OR a.role <> 'owner' AND v.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_cause = 'clinic' AND a.role NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: clinic_cause' USING ERRCODE = '42501';
  END IF;
  v_sure := p_cause = 'clinic' OR a.role = 'doctor';
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = v.tenant_id AND x.appointment_id = v.appointment_id FOR UPDATE;
  IF d.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: deposit not found' USING ERRCODE = 'P0002';
  END IF;
  IF d.state = 'applied' THEN -- it paid a bill: that line is refunded with the doctor's or the clinic's cause (P05)
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: deposit_on_bill' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO c FROM public.deposit_claims x WHERE x.tenant_id = d.tenant_id AND x.deposit_id = d.id FOR UPDATE;
  IF d.state NOT IN ('held','moved_to_balance') OR d.state = 'moved_to_balance' AND d.decision_code <> 'arrived_not_billed' AND c.id IS NULL
     OR c.id IS NOT NULL AND c.state <> 'unconfirmed' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: deposit_decided' USING ERRCODE = '55000';
  END IF;
  IF c.id IS NULL THEN
    INSERT INTO public.deposit_claims (tenant_id, branch_id, deposit_id, visit_id, cause, state, opened_by, opened_as)
    VALUES (d.tenant_id, d.branch_id, d.id, v.id, p_cause, 'unconfirmed', a.staff_id, a.role) RETURNING * INTO c;
  END IF;
  IF v_sure THEN
    UPDATE public.deposit_claims SET cause = p_cause, state = CASE WHEN d.state = 'held' THEN 'waiting' ELSE 'balance' END,
           confirmed_by = a.staff_id, confirmed_as = a.role, confirmed_at = clock_timestamp()
     WHERE tenant_id = c.tenant_id AND id = c.id RETURNING * INTO c;
    -- without a choice it goes to the balance: at once when there is none to make, or when the visit has already closed
    IF d.state = 'held' AND (v.closed_at IS NOT NULL OR d.method = 'balance' OR d.is_opening) THEN
      PERFORM public.deposit_decide(d, 'moved_to_balance', 'visit_stopped', a.staff_id, a.role, NULL, NULL);
      SELECT * INTO c FROM public.deposit_claims x WHERE x.tenant_id = c.tenant_id AND x.id = c.id;
    END IF;
  END IF;
  PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', CASE WHEN v_sure THEN 'deposit_stop_confirmed' ELSE 'deposit_stop_recorded' END);
  RETURN jsonb_build_object('deposit_id', d.id, 'state', c.state);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_stop(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.deposit_stop(uuid, text) TO clinic_app;--> statement-breakpoint
-- The doctor's card on the examination: is there a DP to decide about, and what was recorded. Never an amount.
CREATE FUNCTION public.deposit_stop_get(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role <> 'doctor' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the doctor confirms' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.id = p_visit AND v.branch_id = a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN (SELECT jsonb_build_object('cause', c.cause, 'state', c.state, 'open', c.id IS NULL AND (d.state = 'held' OR d.decision_code = 'arrived_not_billed') OR coalesce(c.state = 'unconfirmed', false))
            FROM public.visits v JOIN public.booking_deposits d ON d.tenant_id = v.tenant_id AND d.appointment_id = v.appointment_id AND d.state IN ('held','moved_to_balance')
            LEFT JOIN public.deposit_claims c ON c.tenant_id = d.tenant_id AND c.deposit_id = d.id
           WHERE v.tenant_id = a.tenant_id AND v.id = p_visit);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_stop_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.deposit_stop_get(uuid) TO clinic_app;

-- ── The patient chooses (rulebook 2 to 4) ────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 'balance', or 'money': the request is recorded at once, holds that amount in every branch and waits for the owner or the branch manager (a second
-- person); it is paid like every payout of the balance, when the money has really left.
CREATE FUNCTION public.deposit_choose(p_key text, p_deposit uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  d public.booking_deposits;
  c public.deposit_claims;
  r public.refunds;
  v_amount bigint;
  v_out jsonb;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'choice' - 'account' <> '{}'::jsonb OR coalesce(p ->> 'choice', '') NOT IN ('balance','money')
     OR p ? 'account' AND p ->> 'choice' <> 'money' OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: choice' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.id = p_deposit AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) FOR UPDATE;
  SELECT * INTO c FROM public.deposit_claims x WHERE x.tenant_id = d.tenant_id AND x.deposit_id = d.id FOR UPDATE;
  IF d.id IS NULL OR c.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: deposit not found' USING ERRCODE = 'P0002';
  END IF;
  IF c.state NOT IN ('waiting','balance') OR p ->> 'choice' = 'balance' AND c.state <> 'waiting' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN c.state = 'unconfirmed' THEN 'stop_unconfirmed' ELSE 'deposit_decided' END USING ERRCODE = '55000';
  END IF;
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = c.tenant_id AND x.id = c.refund_id;
  IF r.state IN ('requested','approved','paid') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_asked' USING ERRCODE = '55000';
  END IF;
  IF d.state = 'held' THEN
    PERFORM public.deposit_decide(d, 'moved_to_balance', CASE WHEN c.visit_id IS NULL THEN 'clinic_cancel' ELSE 'visit_stopped' END, a.staff_id, a.role, NULL, NULL);
    SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = d.tenant_id AND x.id = d.id;
  END IF;
  IF p ->> 'choice' = 'balance' THEN
    PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'deposit_choice_balance');
    RETURN jsonb_build_object('deposit_id', d.id, 'state', 'balance', 'amount', d.amount);
  END IF;
  PERFORM 1 FROM public.balance_accounts x WHERE x.tenant_id = d.tenant_id AND x.patient_id = public.patient_canonical(d.tenant_id, d.patient_id) FOR UPDATE;
  v_amount := public.deposit_claimable(d);
  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: nothing_left' USING ERRCODE = '55000';
  END IF;
  v_out := public.balance_payout_do(d.tenant_id, a.staff_id, a.role, d.branch_id, d.patient_id, p_key, v_amount, CASE c.cause WHEN 'declined' THEN 'patient' ELSE c.cause END,
    'DP janji: ' || CASE c.cause WHEN 'doctor' THEN 'keputusan dokter' WHEN 'declined' THEN 'pasien tidak jadi setelah penjelasan dokter' ELSE 'kendala klinik' END, p -> 'account');
  UPDATE public.deposit_claims SET refund_id = (v_out ->> 'refund_id')::uuid WHERE tenant_id = c.tenant_id AND id = c.id;
  PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'deposit_choice_money');
  RETURN jsonb_build_object('deposit_id', d.id, 'state', 'asked', 'amount', v_amount, 'refund_id', v_out -> 'refund_id');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_choose(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.deposit_choose(text, uuid, jsonb) TO clinic_app;

-- ── The patient came: by one button, or a DP left behind (rulebook 1 and 14) ───────────────────────────────────────────────────────────────────────────
-- While the visit is open: cashier, manager or owner, to the balance, and the visit's bills are paid from it. After it closed, and for a DP from the old
-- system: the owner or the branch manager, with a reason; only a visit without any care may still be forfeited.
CREATE FUNCTION public.deposit_settle(p_deposit uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  d public.booking_deposits;
  v public.visits;
  c public.deposit_claims;
  v_note text := NULLIF(btrim(coalesce(p ->> 'reason', '')), '');
  v_paid bigint := 0;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'outcome' - 'reason' <> '{}'::jsonb OR coalesce(p ->> 'outcome', '') NOT IN ('balance','forfeit') OR length(v_note) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: settle' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.id = p_deposit AND (a.branch_id IS NULL OR x.branch_id = a.branch_id);
  IF d.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: deposit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = d.tenant_id AND x.appointment_id = d.appointment_id FOR UPDATE;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = d.tenant_id AND x.id = d.id FOR UPDATE;
  SELECT * INTO c FROM public.deposit_claims x WHERE x.tenant_id = d.tenant_id AND x.deposit_id = d.id;
  IF d.state <> 'held' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: deposit_decided' USING ERRCODE = '55000';
  END IF;
  IF c.state = 'waiting' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_chooses' USING ERRCODE = '55000';
  END IF;
  IF d.appointment_id IS NULL THEN
    IF a.role NOT IN ('owner','manager') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: manager_settles' USING ERRCODE = '42501';
    END IF;
    IF p ->> 'outcome' <> 'balance' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: opening_kept' USING ERRCODE = '22023';
    END IF;
    PERFORM public.deposit_decide(d, 'moved_to_balance', 'opening_to_balance', a.staff_id, a.role, NULL, NULL, v_note);
  ELSIF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_arrived' USING ERRCODE = '55000';
  ELSIF v.closed_at IS NULL THEN
    IF p ->> 'outcome' <> 'balance' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_open' USING ERRCODE = '55000';
    END IF;
    IF EXISTS (SELECT 1 FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
                WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND public.discount_pending(l.tenant_id, l.id)
                  AND l.item_id = (SELECT cv.item_id FROM public.catalog_versions cv WHERE cv.tenant_id = d.tenant_id AND cv.id = d.catalog_version_id)) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: discount_pending' USING ERRCODE = '55000';
    END IF;
    PERFORM public.deposit_decide(d, 'moved_to_balance', 'arrived_not_billed', a.staff_id, a.role, NULL, NULL, v_note);
    v_paid := public.deposit_pay_bills(v.tenant_id, v.id, d, a.staff_id, a.role);
  ELSE
    IF a.role NOT IN ('owner','manager') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: manager_settles' USING ERRCODE = '42501';
    END IF;
    IF v_note IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
    END IF;
    IF p ->> 'outcome' = 'forfeit' AND (d.is_opening OR c.id IS NOT NULL OR public.visit_has_care(v.tenant_id, v.id)) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_was_seen' USING ERRCODE = '55000';
    END IF;
    PERFORM public.deposit_decide(d, CASE p ->> 'outcome' WHEN 'forfeit' THEN 'forfeited' ELSE 'moved_to_balance' END,
      CASE p ->> 'outcome' WHEN 'forfeit' THEN 'arrived_without_care' ELSE 'arrived_not_billed' END, a.staff_id, a.role, NULL, NULL, v_note);
  END IF;
  PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', CASE p ->> 'outcome' WHEN 'forfeit' THEN 'deposit_forfeited_by_manager' ELSE 'deposit_to_balance' END);
  RETURN jsonb_build_object('deposit_id', d.id, 'amount', d.amount, 'paid', v_paid);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_settle(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.deposit_settle(uuid, jsonb) TO clinic_app;

-- ── The booked hour was missed, but the patient was here that day (rulebook 7) ─────────────────────────────────────────────────────────────────────────
-- 'balance': closed as came, service not done. 'forfeit': the ordinary no-show rule, the owner or the branch manager only, with a reason.
CREATE FUNCTION public.deposit_visited(p_appointment uuid, p jsonb) RETURNS jsonb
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
  IF NOT v_keep AND clock_timestamp() < public.appointment_no_show_from(ap) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: before_no_show_time' USING ERRCODE = '22023';
  END IF;
  PERFORM public.appointment_release(ap);
  UPDATE public.appointments SET state = CASE WHEN v_keep THEN 'cancelled' ELSE 'no_show' END, state_reason = CASE WHEN v_keep THEN 'Pasien datang, layanan tidak dilakukan' END,
         state_changed_at = clock_timestamp(), state_changed_by = v_staff
   WHERE tenant_id = ap.tenant_id AND id = ap.id;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id AND x.state = 'held' FOR UPDATE;
  IF d.id IS NOT NULL THEN
    v_keep := v_keep OR d.is_opening;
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
REVOKE ALL ON FUNCTION public.deposit_visited(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.deposit_visited(uuid, jsonb) TO clinic_app;

-- ── The clinic moves the date (rulebook 4) ───────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.appointment_reschedule_clinic(p_appointment uuid, p_start timestamptz, p_staff uuid, p_shown text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  d public.booking_deposits;
  r jsonb;
BEGIN
  IF public.app_acting_role() NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: clinic_cause' USING ERRCODE = '42501';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id AND x.state = 'held' FOR UPDATE;
  IF d.id IS NOT NULL THEN -- decided before the move, so that the patient's rule below finds nothing left to decide
    PERFORM public.deposit_clinic_cause(d, 'clinic', btrim(p_reason), NULL, public.app_staff_id(), public.app_acting_role());
  END IF;
  r := public.appointment_reschedule(p_appointment, p_start, p_staff);
  PERFORM public.audit_append('money_correction', 'appointment', ap.id, 'success', 'clinic_cause');
  RETURN r || jsonb_build_object('deposit', public.appointment_deposit_shown(ap, d.id, p_shown));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_reschedule_clinic(uuid, timestamptz, uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.appointment_reschedule_clinic(uuid, timestamptz, uuid, text, text) TO clinic_app;

-- ── A wrong forfeit is corrected by a new entry (rulebook 8) ─────────────────────────────────────────────────────────────────────────────────────────
-- 'mistake': staff or clinic; no limit, the no-show mark is corrected and the patient may ask for money. 'emergency': goodwill, to the balance, once per
-- patient in 12 months by the manager and beyond that by the owner. One correction per DP; the owner may take a wrong one back.
CREATE FUNCTION public.deposit_correct(p_deposit uuid, p_kind text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  d public.booking_deposits;
  ap public.appointments;
  c public.deposit_corrections;
  v_entry uuid;
BEGIN
  IF a.role NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner or a branch manager corrects a forfeit' USING ERRCODE = '42501';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('mistake','emergency') OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: correction' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.id = p_deposit AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) FOR UPDATE;
  IF d.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: deposit not found' USING ERRCODE = 'P0002';
  END IF;
  IF d.state <> 'forfeited' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_forfeited' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.deposit_corrections x WHERE x.tenant_id = d.tenant_id AND x.deposit_id = d.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_corrected' USING ERRCODE = '55000';
  END IF;
  IF a.role <> 'owner' AND d.decided_by = a.staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: own_forfeit' USING ERRCODE = '42501';
  END IF;
  IF p_kind = 'emergency' AND a.role <> 'owner' AND EXISTS (
       SELECT 1 FROM public.deposit_corrections x JOIN public.booking_deposits o ON o.tenant_id = x.tenant_id AND o.id = x.deposit_id
        WHERE x.tenant_id = d.tenant_id AND x.kind = 'emergency' AND x.reversed_at IS NULL AND x.decided_at > clock_timestamp() - interval '12 months'
          AND o.patient_id = ANY (public.patient_cluster(d.tenant_id, public.patient_canonical(d.tenant_id, d.patient_id)))) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: emergency_owner' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = d.tenant_id AND x.id = d.appointment_id FOR UPDATE;
  v_entry := public.balance_post(d.tenant_id, d.patient_id, d.branch_id, 'dp_transfer', d.amount, jsonb_build_object('source_kind', 'booking_deposit', 'source_id', d.id),
                                 'dp_correction:' || d.id::text, a.staff_id, a.role);
  INSERT INTO public.deposit_corrections (tenant_id, branch_id, deposit_id, kind, reason, amount, vat_amount, balance_entry_id, no_show, decided_by, decided_as)
  VALUES (d.tenant_id, d.branch_id, d.id, p_kind, btrim(p_reason), d.amount, d.vat_recognised_amount, v_entry, p_kind = 'mistake' AND coalesce(ap.state = 'no_show', false), a.staff_id, a.role)
  RETURNING * INTO c;
  IF c.vat_amount > 0 THEN
    UPDATE public.booking_deposits SET vat_recognised_amount = 0 WHERE tenant_id = d.tenant_id AND id = d.id;
    INSERT INTO public.vat_events (tenant_id, branch_id, object_kind, object_id, delta, effective_at, cause, source_id)
    VALUES (d.tenant_id, d.branch_id, 'deposit', d.id, -c.vat_amount, c.decided_at, 'deposit_correction', c.id);
  END IF;
  IF c.no_show THEN
    UPDATE public.appointments SET state = 'cancelled', cancel_cause = 'clinic', state_reason = 'Tidak Datang dikoreksi', state_changed_at = clock_timestamp(), state_changed_by = a.staff_id
     WHERE tenant_id = ap.tenant_id AND id = ap.id;
    PERFORM public.audit_append('settings_change', 'appointment', ap.id, 'success', 'no_show_corrected');
  END IF;
  IF p_kind = 'mistake' AND d.method <> 'balance' AND NOT d.is_opening THEN -- what she would have had: the balance, or the money
    INSERT INTO public.deposit_claims (tenant_id, branch_id, deposit_id, cause, state, opened_by, opened_as, confirmed_by, confirmed_as, confirmed_at)
    VALUES (d.tenant_id, d.branch_id, d.id, 'clinic', 'balance', a.staff_id, a.role, a.staff_id, a.role, clock_timestamp())
    ON CONFLICT (tenant_id, deposit_id) DO NOTHING;
  END IF;
  PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'deposit_forfeit_corrected');
  RETURN jsonb_build_object('correction_id', c.id, 'amount', c.amount);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_correct(uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.deposit_correct(uuid, text, text) TO clinic_app;

CREATE FUNCTION public.deposit_correct_undo(p_correction uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  c public.deposit_corrections;
  d public.booking_deposits;
  v_entry uuid;
BEGIN
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner takes a correction back' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO c FROM public.deposit_corrections x WHERE x.tenant_id = a.tenant_id AND x.id = p_correction FOR UPDATE;
  IF c.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: correction not found' USING ERRCODE = 'P0002';
  END IF;
  IF c.reversed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_reversed' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = c.tenant_id AND x.id = c.deposit_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.deposit_claims x JOIN public.refunds r ON r.tenant_id = x.tenant_id AND r.id = x.refund_id
              WHERE x.tenant_id = c.tenant_id AND x.deposit_id = c.deposit_id AND r.state IN ('requested','approved','paid')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_asked' USING ERRCODE = '55000';
  END IF;
  v_entry := public.balance_post(d.tenant_id, d.patient_id, d.branch_id, 'dp_correction_undo', -c.amount, jsonb_build_object('source_kind', 'booking_deposit', 'source_id', d.id),
                                 'dp_correction_undo:' || c.id::text, a.staff_id, a.role);
  UPDATE public.deposit_corrections SET reversed_by = a.staff_id, reversed_at = clock_timestamp(), reversed_reason = btrim(p_reason), reversal_entry_id = v_entry
   WHERE tenant_id = c.tenant_id AND id = c.id RETURNING * INTO c;
  UPDATE public.deposit_claims SET state = 'closed' WHERE tenant_id = c.tenant_id AND deposit_id = c.deposit_id AND state = 'balance';
  IF c.vat_amount > 0 THEN
    UPDATE public.booking_deposits SET vat_recognised_amount = c.vat_amount WHERE tenant_id = d.tenant_id AND id = d.id;
    INSERT INTO public.vat_events (tenant_id, branch_id, object_kind, object_id, delta, effective_at, cause, source_id)
    VALUES (d.tenant_id, d.branch_id, 'deposit', d.id, c.vat_amount, c.reversed_at, 'deposit_correction', c.id);
  END IF;
  IF c.no_show THEN
    UPDATE public.appointments SET state = 'no_show', cancel_cause = NULL, state_reason = NULL, state_changed_at = clock_timestamp(), state_changed_by = a.staff_id
     WHERE tenant_id = d.tenant_id AND id = d.appointment_id;
    PERFORM public.audit_append('settings_change', 'appointment', d.appointment_id, 'success', 'no_show_restored');
  END IF;
  PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'deposit_correction_reversed');
  RETURN jsonb_build_object('correction_id', c.id, 'amount', c.amount);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.deposit_correct_undo(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.deposit_correct_undo(uuid, text) TO clinic_app;

-- ── The list of DPs that need someone (Kasir) ────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.deposit_desk(p_branch uuid) RETURNS jsonb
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
             WHEN v.id IS NOT NULL AND v.closed_at IS NULL THEN 'arrived' WHEN v.id IS NOT NULL THEN 'stuck' END AS name) g
     WHERE d.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR d.branch_id = a.branch_id) AND g.name IS NOT NULL
       AND (g.name <> 'balance' OR public.deposit_claimable(d) > 0)), '[]'::jsonb),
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
REVOKE ALL ON FUNCTION public.deposit_desk(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.deposit_desk(uuid) TO clinic_app;--> statement-breakpoint
-- 0093 body with the one rule the screen reads too (deposit_change_result).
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
  PERFORM public.deposit_decide(d, x.result, CASE WHEN p_no_show THEN CASE x.why WHEN 'opening' THEN 'no_show_opening' ELSE 'no_show' END ELSE p_code || '_' || x.why END,
                                public.app_staff_id(), public.app_acting_role(), NULL, NULL);
END
$$;--> statement-breakpoint
-- 0121 body.
CREATE OR REPLACE FUNCTION public.deposit_apply_do(i invoices, d booking_deposits, p_staff uuid, p_role text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  il public.invoice_lines;
  v_vat bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.state = 'waiting') THEN -- P07: the patient still chooses
    RETURN NULL;
  END IF;
  SELECT x.* INTO il FROM public.invoice_lines x
   WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND x.item_id = (SELECT cv.item_id FROM public.catalog_versions cv WHERE cv.tenant_id = d.tenant_id AND cv.id = d.catalog_version_id)
     AND x.plan_item_id IS NULL AND x.substitution_id IS NULL
     AND x.line_total - x.cancelled_amount - x.receivable_amount - public.kasir_line_paid(x.tenant_id, x.id) >= d.amount AND NOT public.discount_pending(x.tenant_id, x.id)
     AND NOT EXISTS (SELECT 1 FROM public.booking_deposits o WHERE o.tenant_id = x.tenant_id AND o.applied_line_id = x.id)
   ORDER BY x.created_at, x.id LIMIT 1 FOR UPDATE;
  IF il.id IS NULL THEN
    RETURN NULL;
  END IF;
  v_vat := least(d.vat_recognised_amount, il.vat_amount - il.vat_recognised_amount);
  UPDATE public.booking_deposits SET state = 'applied', applied_line_id = il.id, decision_code = 'applied_on_arrival', decided_by = p_staff, decided_as = p_role,
         decided_at = clock_timestamp(), vat_recognised_amount = 0
   WHERE tenant_id = d.tenant_id AND id = d.id;
  UPDATE public.deposit_claims SET state = 'closed' WHERE tenant_id = d.tenant_id AND deposit_id = d.id AND state = 'unconfirmed'; -- P07: it paid the booked service after all
  IF v_vat > 0 THEN
    UPDATE public.invoice_lines SET vat_recognised_amount = vat_recognised_amount + v_vat, vat_recognised_at = coalesce(vat_recognised_at, clock_timestamp())
     WHERE tenant_id = il.tenant_id AND id = il.id;
  END IF;
  IF d.vat_recognised_amount > 0 THEN
    INSERT INTO public.vat_events (tenant_id, branch_id, object_kind, object_id, delta, effective_at, cause, source_id)
    VALUES (d.tenant_id, d.branch_id, 'deposit', d.id, -d.vat_recognised_amount, clock_timestamp(), 'deposit_apply', d.id);
  END IF;
  IF v_vat > 0 THEN
    INSERT INTO public.vat_events (tenant_id, branch_id, object_kind, object_id, delta, effective_at, cause, source_id)
    VALUES (il.tenant_id, il.branch_id, 'line', il.id, v_vat, clock_timestamp(), 'deposit_apply', d.id);
  END IF;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (d.tenant_id, i.branch_id, 'BookingDepositApplied', 'booking_deposit', d.id, p_staff, p_role,
          jsonb_build_object('deposit_id', d.id, 'invoice_id', i.id, 'invoice_line_id', il.id));
  PERFORM public.promo_usage_sync(il.tenant_id, il.id); -- T-081
  RETURN il.id;
END
$$;--> statement-breakpoint
-- 0093 body.
CREATE OR REPLACE FUNCTION public.deposit_apply(p_invoice uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.kasir_actor();
  i public.invoices;
  d public.booking_deposits;
  v_line uuid;
BEGIN
  -- Roles: kasir_actor (owner, manager, FO/cashier, finance).
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF i.id IS NULL OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice FOR UPDATE;
  SELECT dd.* INTO d FROM public.booking_deposits dd JOIN public.visits v ON v.tenant_id = dd.tenant_id AND v.appointment_id = dd.appointment_id
   WHERE dd.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE OF dd;
  IF d.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: deposit not found' USING ERRCODE = 'P0002';
  END IF;
  IF d.state = 'applied' AND EXISTS (SELECT 1 FROM public.invoice_lines x WHERE x.tenant_id = d.tenant_id AND x.id = d.applied_line_id AND x.invoice_id = i.id) THEN
    RETURN jsonb_build_object('deposit_id', d.id, 'invoice_line_id', d.applied_line_id, 'replayed', true);
  END IF;
  IF d.state <> 'held' OR i.state <> 'issued' OR NOT public.invoice_is_ordinary(i.tenant_id, i.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: deposit_not_applicable' USING ERRCODE = '55000';
  END IF;
  v_line := public.deposit_apply_do(i, d, a.staff_id, a.role);
  IF v_line IS NULL AND public.deposit_to_bill(i, d, a.staff_id, a.role) > 0 THEN -- P07: less left on the line than the DP
    PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
    PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'deposit_to_balance');
    RETURN jsonb_build_object('deposit_id', d.id, 'invoice_line_id', NULL, 'moved', d.amount, 'replayed', false);
  END IF;
  IF v_line IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_line_for_deposit' USING ERRCODE = '55000';
  END IF;
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
  PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'booking_deposit_applied');
  RETURN jsonb_build_object('deposit_id', d.id, 'invoice_line_id', v_line, 'replayed', false);
END
$$;--> statement-breakpoint
-- 0259 body.
CREATE OR REPLACE FUNCTION public.invoice_issue(p_key text, p_invoice uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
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
                 OR x ? 'waive_fee' AND (jsonb_typeof(x -> 'waive_fee') <> 'boolean' OR coalesce(x ->> 'discount_reason', '') NOT IN ('hadiah','staf'))
                 OR x ? 'original_line_id' AND (coalesce(x ->> 'discount_reason', '') <> 'touch_up'
                      OR coalesce(x ->> 'original_line_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')
                 OR (x ? 'discount_note' OR x ? 'waive_fee') AND NOT x ? 'discount_reason')) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END IF;
    v_why := (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' AND x ? 'discount_reason' THEN jsonb_build_object('reason', x ->> 'discount_reason', 'note', btrim(x ->> 'discount_note'),
                                 'original', x ->> 'original_line_id', 'fee', coalesce((x ->> 'waive_fee')::boolean, false)) END ORDER BY o)
                FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o));
    p := jsonb_set(p, '{lines}', (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' THEN x - 'selection_item_id' - 'dispensing_id' - 'discount_reason' - 'discount_note' - 'original_line_id' - 'waive_fee' ELSE x END ORDER BY o)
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
        IF v_later AND public.pharmacy_special(i.tenant_id, x_item.item) THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
        ELSIF v_later AND NOT EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = i.tenant_id AND si.catalog_item_id = x_item.item AND si.active) THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: product_without_stock_item' USING ERRCODE = '22023';
        END IF;
        v_added := v_added || x_item.item;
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
    END IF;
    v_line := public.invoice_line_snapshot(i, (v_l ->> 'item_id')::uuid, (v_l ->> 'quantity')::integer, coalesce((v_l ->> 'discount')::bigint, 0), v_at,
                                       (v_l ->> 'plan_item_id')::uuid, (v_l ->> 'substitution_id')::uuid, a.role, pv,
                                       CASE WHEN v_w IS NOT NULL THEN public.discount_reason_text(i.tenant_id, v_w ->> 'reason', v_w ->> 'note', (v_w ->> 'original')::uuid, (v_w ->> 'fee')::boolean) END);
    IF v_w IS NOT NULL THEN
      INSERT INTO public.line_discount_reasons (tenant_id, branch_id, invoice_line_id, reason, note, original_line_id, waives_fee, created_by, created_as)
      VALUES (i.tenant_id, i.branch_id, v_line, v_w ->> 'reason', v_w ->> 'note', (v_w ->> 'original')::uuid, (v_w ->> 'fee')::boolean, a.staff_id, a.role);
      IF v_w ->> 'reason' NOT IN ('touch_up','hadiah','staf') AND EXISTS (SELECT 1 FROM public.invoice_lines x LEFT JOIN public.approvals ap ON ap.tenant_id = x.tenant_id AND ap.id = x.discount_approval_id
                  WHERE x.tenant_id = i.tenant_id AND x.id = v_line AND greatest(x.discount, coalesce(ap.amount_rupiah, 0)) >= x.unit_price * x.quantity) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: discount_reason_full' USING ERRCODE = '22023'; -- free work has three reasons only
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
$$;--> statement-breakpoint
-- 0259 body.
CREATE OR REPLACE FUNCTION public.discount_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  dep public.booking_deposits;
  l public.invoice_lines;
  i public.invoices;
  v_split record;
  v_total bigint;
BEGIN
  IF NEW.type <> 'manual_discount' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.subject_id AND x.discount_approval_id = NEW.id;
  IF l.id IS NULL THEN
    RETURN NULL;
  END IF;
  IF NEW.state IN ('approved','rejected') AND NEW.decided_as = 'manager'
     AND NOT public.discount_manager_may(l.tenant_id, l.id, NEW.amount_rupiah, clock_timestamp()) THEN -- P06: by reason, not only SET-12
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner may decide this discount' USING ERRCODE = '42501';
  END IF;
  -- The Kasir lock hierarchy (r1 P2-5c): the visit, then the invoice, then the line.
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = l.tenant_id AND x.id = l.invoice_id;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = l.tenant_id AND x.id = l.invoice_id FOR UPDATE;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = l.tenant_id AND x.id = l.id FOR UPDATE;
  IF NEW.state = 'approved' THEN
    IF i.state <> 'issued' OR l.vat_recognised_amount <> 0 OR l.cancelled_amount <> 0 OR l.discount <> 0
       OR l.moved_to_balance <> 0 OR l.receivable_amount <> 0 OR l.tax_document_ref IS NOT NULL OR public.kasir_line_paid(l.tenant_id, l.id) <> 0
       OR EXISTS (SELECT 1 FROM public.payment_allocations a WHERE a.tenant_id = l.tenant_id AND a.invoice_line_id = l.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: line_changed' USING ERRCODE = '55000';
    END IF;
    v_total := l.unit_price * l.quantity - NEW.amount_rupiah;
    SELECT * INTO v_split FROM public.tax_vat_split(v_total, l.tax_category, i.is_pkp_at_issue);
    UPDATE public.invoice_lines SET discount = NEW.amount_rupiah, line_total = v_total, vat_base = v_split.base, vat_amount = v_split.vat
     WHERE tenant_id = l.tenant_id AND id = l.id;
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (l.tenant_id, l.branch_id, 'DiscountApproved', 'invoice_line', l.id, NEW.decided_by, NEW.decided_as,
            jsonb_build_object('invoice_id', i.id, 'invoice_line_id', l.id, 'approval_id', NEW.id));
  END IF;
  -- A package line's package opens at the decision, with the issue instant's prices and rules (BILL-7 on the final line_total).
  IF i.state = 'issued' AND EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = l.tenant_id AND ci.id = l.item_id AND ci.kind = 'package')
     AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id) THEN
    SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = i.tenant_id AND x.id = i.id;
    PERFORM public.package_open(i, i.issued_by, i.issued_as, i.issued_at);
  END IF;
  -- HYG-023 A-12 >>
  PERFORM public.vat_line_deliver(dl.tenant_id, dl.id, dt.qty, dl.quantity, dx.finished_at, dx.id)
     FROM public.invoice_lines dl JOIN public.invoices di ON di.tenant_id = dl.tenant_id AND di.id = dl.invoice_id AND di.state = 'issued'
     JOIN public.plan_items dt ON dt.tenant_id = dl.tenant_id AND dt.id = dl.plan_item_id
     CROSS JOIN LATERAL (SELECT e2.id, e2.finished_at FROM public.treatment_executions e2
                          WHERE e2.tenant_id = dl.tenant_id AND e2.visit_id = di.visit_id AND e2.plan_item_id = dl.plan_item_id AND e2.state = 'finished'
                            AND e2.counted AND NOT public.package_execution_covered(e2.tenant_id, e2.id)
                          ORDER BY e2.finished_at, e2.id LIMIT 1) dx
    WHERE dl.tenant_id = l.tenant_id AND dl.id = l.id;
  -- HYG-023 A-12 <<
  -- T-105 r8 G-VAT-S1 >>
  -- a linked line whose selection product was handed over while the discount was pending: delivered at the hand-over once the price is final
  PERFORM public.vat_line_deliver(dl.tenant_id, dl.id, ceil(dd.quantity)::bigint, dl.quantity, dd.handed_at, dd.id)
     FROM public.invoice_lines dl JOIN public.invoices di ON di.tenant_id = dl.tenant_id AND di.id = dl.invoice_id AND di.state = 'issued'
     JOIN public.dispensings dd ON dd.tenant_id = dl.tenant_id AND dd.state = 'handed'
      AND (dd.id = dl.dispensing_id OR dd.selection_item_id = dl.selection_item_id AND dd.quantity = trunc(dd.quantity))
    WHERE dl.tenant_id = l.tenant_id AND dl.id = l.id;
  -- T-105 r8 G-VAT-S1 <<
  -- P07 (rulebook 1): the DP that waited for this decision goes where the line now says
  IF i.state = 'issued' AND i.visit_id IS NOT NULL AND public.invoice_is_ordinary(i.tenant_id, i.id) THEN
    SELECT dd.* INTO dep FROM public.booking_deposits dd JOIN public.visits vv ON vv.tenant_id = dd.tenant_id AND vv.appointment_id = dd.appointment_id
     WHERE dd.tenant_id = i.tenant_id AND vv.id = i.visit_id AND dd.state = 'held' FOR UPDATE OF dd;
    IF dep.id IS NOT NULL AND public.deposit_apply_do(i, dep, NEW.decided_by, NEW.decided_as) IS NULL THEN
      PERFORM public.deposit_to_bill(i, dep, NEW.decided_by, NEW.decided_as);
    END IF;
  END IF;
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
  RETURN NULL;
END
$$;--> statement-breakpoint
-- 0232 body.
CREATE OR REPLACE FUNCTION public.visit_close(p_visit uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.visit_actor();
  v public.visits;
  d public.booking_deposits;
  v_stopped boolean;
BEGIN
  SELECT * INTO v FROM public.visits WHERE tenant_id = a.tenant_id AND id = p_visit FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, v.branch_id);
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_closed' USING ERRCODE = '55000';
  END IF;
  IF public.addition_unbilled_counted(v.tenant_id, v.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: unbilled_addition' USING ERRCODE = '55000';
  END IF;
  IF public.treatment_unbilled_counted(v) THEN -- 0188 (BILL-1)
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: unbilled_treatment' USING ERRCODE = '55000';
  END IF;
  IF public.product_unbilled(v.tenant_id, v.id, true) THEN -- P03 (rulebook 26)
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: unbilled_product' USING ERRCODE = '55000';
  END IF;
  IF v.payment IN ('in_progress','blocked') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: unpaid_bill' USING ERRCODE = '55000';
  END IF;
  IF v.dispensing IN ('in_progress','blocked') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pending_dispensing' USING ERRCODE = '55000';
  END IF;
  IF v.treatment IN ('in_progress','blocked') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pending_treatment' USING ERRCODE = '55000';
  END IF;
  -- T-079 (PR-12, 17:341): the consultation fee is decided before the visit closes (may refuse consultation_fee_due).
  PERFORM public.consultation_fee_on_close(v, a.staff_id, a.role);
  -- P07 (rulebook 1 and 2): a DP still held goes to the balance when the patient was served or seen, or was stopped by the clinic or the doctor. After a
  -- check-in alone it stays for the branch manager (DP Perlu Diputuskan). It never blocks the closing.
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = v.tenant_id AND x.appointment_id = v.appointment_id AND x.state = 'held' FOR UPDATE;
  IF d.id IS NOT NULL THEN
    v_stopped := EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.state = 'waiting');
    IF v_stopped OR public.visit_has_care(v.tenant_id, v.id) THEN
      PERFORM public.deposit_decide(d, 'moved_to_balance', CASE WHEN v_stopped THEN 'visit_stopped' ELSE 'arrived_not_billed' END, a.staff_id, a.role, NULL, NULL);
      PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'deposit_to_balance');
    END IF;
  END IF;
  IF v.appointment_id IS NOT NULL THEN
    UPDATE public.resource_reservations SET active = false
     WHERE tenant_id = v.tenant_id AND branch_id = v.branch_id AND appointment_id = v.appointment_id AND active;
  END IF;
  -- HYG-AUDIT-2 (0144): a step still not started when the visit closes did not apply to it; it closes as not_needed in
  -- the same statement (a closed visit is final), so the board never shows a finished visit as unpaid or waiting.
  UPDATE public.visits SET closed_at = clock_timestamp(), closed_by = a.staff_id,
         intake = CASE WHEN intake = 'not_started' THEN 'not_needed' ELSE intake END,
         doctor = CASE WHEN doctor = 'not_started' THEN 'not_needed' ELSE doctor END,
         selection = CASE WHEN selection = 'not_started' THEN 'not_needed' ELSE selection END,
         consent = CASE WHEN consent = 'not_started' THEN 'not_needed' ELSE consent END,
         payment = CASE WHEN payment = 'not_started' THEN 'not_needed' ELSE payment END,
         preparation = CASE WHEN preparation = 'not_started' THEN 'not_needed' ELSE preparation END,
         treatment = CASE WHEN treatment = 'not_started' THEN 'not_needed' ELSE treatment END,
         dispensing = CASE WHEN dispensing = 'not_started' THEN 'not_needed' ELSE dispensing END
   WHERE tenant_id = v.tenant_id AND id = v.id
  RETURNING * INTO v;
  UPDATE public.queue_tickets SET state = 'done' WHERE tenant_id = v.tenant_id AND visit_id = v.id AND state <> 'done'; -- T-048
  PERFORM public.visit_changed(v, 'VisitClosed', 'visit_closed');
END
$$;--> statement-breakpoint
-- 0235 body.
CREATE OR REPLACE FUNCTION public.appointment_clinic_cancel(p_appointment uuid, p_reason text, p_cause text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  d public.booking_deposits;
BEGIN
  -- HYG-AUDIT-22 review M1 (DEC-146, revisable): declaring the clinic as the cause keeps a DP the SET-10 cutoff would forfeit, so
  -- only the owner or a branch manager may (before: the five booking writers). Others cancel on the patient's request (appointment_cancel).
  IF public.app_acting_role() NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: clinic_cause' USING ERRCODE = '42501';
  END IF;
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF p_cause IS NULL OR p_cause NOT IN ('clinic','doctor') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: cause' USING ERRCODE = '22023';
  END IF;
  PERFORM public.appointment_release(ap);
  UPDATE public.appointments SET state = 'cancelled', cancel_cause = p_cause, state_reason = btrim(p_reason), state_changed_at = clock_timestamp(), state_changed_by = public.app_staff_id()
   WHERE tenant_id = ap.tenant_id AND id = ap.id;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id AND x.state = 'held' FOR UPDATE;
  IF d.id IS NOT NULL THEN
    PERFORM public.deposit_clinic_cause(d, p_cause, btrim(p_reason), NULL, public.app_staff_id(), public.app_acting_role()); -- P07 (rulebook 3): it waits for the patient's choice
  END IF;
  PERFORM public.appointment_changed(ap, 'AppointmentCancelled', 'appointment_cancelled_clinic', '{}'::jsonb);
  -- the declared cause in the audit chain (who, role, branch, when) on the appointment, whose state_reason keeps the required reason (audit_events
  -- carries free text only for break_glass, 0010); a per-staff review of clinic-caused cancels reads both
  PERFORM public.audit_append('money_correction', 'appointment', ap.id, 'success', 'clinic_cause');
END
$$;--> statement-breakpoint
-- 0249 body.
CREATE OR REPLACE FUNCTION public.deposit_refund_clinic(p_key text, p_deposit uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.kasir_actor();
  d public.booking_deposits;
  ap public.appointments;
BEGIN
  -- Roles: kasir_actor (owner, manager, FO/cashier, finance) and appointment_open below (no finance), narrowed by the
  -- clinic_cause check below to owner and manager (HYG-AUDIT-22 review M1, DEC-146).
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'reason' - 'details' - 'cause' <> '{}'::jsonb OR coalesce(p ->> 'cause', 'clinic') NOT IN ('clinic','doctor') OR coalesce(p ->> 'method', '') NOT IN ('cash','edc','transfer')
     OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500
     OR p ? 'details' AND (p ->> 'method' NOT IN ('edc','transfer') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'bank' - 'reference' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') x WHERE jsonb_typeof(x.value) <> 'string' OR length(x.value #>> '{}') NOT BETWEEN 1 AND 60))
     OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund' USING ERRCODE = '22023';
  END IF;
  -- HYG-AUDIT-22 review M1 (DEC-146, revisable): a clinic-caused cash refund is the owner's or a branch manager's (before: also
  -- FO/cashier), checked before any row is read.
  IF a.role NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: clinic_cause' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.id = p_deposit;
  IF d.id IS NULL OR a.branch_id IS NOT NULL AND d.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: deposit not found' USING ERRCODE = 'P0002';
  END IF;
  -- A replay of the same key is answered by the command layer (runCommand) before this runs; a second refund is a conflict.
  ap := public.appointment_open(d.appointment_id);
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.id = p_deposit FOR UPDATE;
  IF d.state <> 'held' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: deposit_decided' USING ERRCODE = '55000';
  END IF;
  -- P05 (rulebook 28): back the way it came. A DP paid from the balance goes back there (Batalkan oleh klinik moves it).
  IF d.method = 'balance' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paid_from_balance' USING ERRCODE = '55000';
  END IF;
  IF p ->> 'method' = 'cash' AND d.method <> 'cash' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_paid_in_cash' USING ERRCODE = '55000';
  END IF;
  IF p ->> 'method' = 'edc' AND d.method <> 'edc' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_paid_by_card' USING ERRCODE = '55000';
  END IF;
  IF ap.state IN ('booked','confirmed') THEN
    PERFORM public.appointment_release(ap);
    UPDATE public.appointments SET state = 'cancelled', cancel_cause = coalesce(p ->> 'cause', 'clinic'), state_reason = btrim(p ->> 'reason'), state_changed_at = clock_timestamp(), state_changed_by = a.staff_id
     WHERE tenant_id = ap.tenant_id AND id = ap.id;
    PERFORM public.appointment_changed(ap, 'AppointmentCancelled', 'appointment_cancelled_clinic', '{}'::jsonb);
  ELSIF ap.state <> 'cancelled' AND NOT EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.state = 'waiting') THEN -- P07: or the patient still chooses (stopped, moved)
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  PERFORM public.deposit_decide(d, 'refunded', 'clinic_refund', a.staff_id, a.role, p ->> 'method', p -> 'details');
  PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'booking_deposit_refunded');
  PERFORM public.audit_append('money_correction', 'appointment', ap.id, 'success', 'clinic_cause'); -- review M1: the cause, on the appointment (state_reason above when it cancels here)
  RETURN jsonb_build_object('deposit_id', d.id, 'state', 'refunded');
END
$$;--> statement-breakpoint
-- 0201 body.
CREATE OR REPLACE FUNCTION public.appointment_deposit_shown(ap appointments, p_deposit uuid, p_shown text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_result text := coalesce((SELECT CASE WHEN d.state = 'held' AND EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.state = 'waiting') THEN 'waiting' ELSE d.state END FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.id = p_deposit), 'none');
BEGIN
  IF v_result IS DISTINCT FROM p_shown AND NOT (v_result = 'waiting' AND p_shown IS NOT DISTINCT FROM 'moved_to_balance') THEN -- P07: the image before this migration said 'to the balance'
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: deposit_result_changed' USING ERRCODE = '55000';
  END IF;
  RETURN v_result;
END
$$;--> statement-breakpoint
-- 0201 body.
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
                                 WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'room'), '[]'::jsonb),
             'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.label) ORDER BY x.label)
                                    FROM public.resource_reservations r JOIN public.branch_devices x ON x.tenant_id = r.tenant_id AND x.id = r.resource_id
                                   WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = 'device'), '[]'::jsonb),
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
$$;--> statement-breakpoint
-- 0241 body.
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
  -- nothing else changes, and the reservations were released first.
  IF NEW.performer_staff_id IS DISTINCT FROM OLD.performer_staff_id AND OLD.state IN ('booked','confirmed')
     AND to_jsonb(NEW) - 'performer_staff_id' = to_jsonb(OLD) - 'performer_staff_id'
     AND NOT public.staff_works_at(OLD.tenant_id, OLD.performer_staff_id, OLD.branch_id, ARRAY['doctor','nurse','therapist'], OLD.starts_at, NULL, NULL)
     AND NOT EXISTS (SELECT 1 FROM public.resource_reservations rr
                      WHERE rr.tenant_id = NEW.tenant_id AND rr.branch_id = NEW.branch_id AND rr.appointment_id = NEW.id AND rr.active) THEN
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
          OR OLD.state = 'booked' AND NEW.state = 'confirmed'
          OR OLD.state IN ('booked','confirmed') AND NEW.state IN ('cancelled','no_show','rescheduled','arrived')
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
-- 0254 body.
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
          NEW.cutoff_hours, NEW.command_key, NEW.received_by, NEW.received_as, NEW.received_at, NEW.is_opening,
          NEW.opening_batch_id, NEW.decided_at, NEW.decided_by, NEW.decided_as, NEW.decision_code,
          NEW.applied_line_id, NEW.refund_method, NEW.refund_details)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.patient_id, OLD.receipt_id, OLD.method, OLD.amount,
          OLD.tax_category, OLD.is_pkp_at_receipt, OLD.vat_base, OLD.vat_amount, OLD.vat_recognised_amount,
          OLD.cutoff_hours, OLD.command_key, OLD.received_by, OLD.received_as, OLD.received_at, OLD.is_opening,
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
      NEW.tax_category, NEW.is_pkp_at_receipt, NEW.vat_base, NEW.vat_amount, NEW.cutoff_hours, NEW.command_key, NEW.received_by, NEW.received_as, NEW.received_at, NEW.is_opening, NEW.opening_batch_id)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.appointment_id, OLD.patient_id, OLD.catalog_version_id, OLD.receipt_id, OLD.method, OLD.amount,
      OLD.tax_category, OLD.is_pkp_at_receipt, OLD.vat_base, OLD.vat_amount, OLD.cutoff_hours, OLD.command_key, OLD.received_by, OLD.received_as, OLD.received_at, OLD.is_opening, OLD.opening_batch_id)
     OR OLD.state <> 'held' OR NEW.state = 'held'
     OR NEW.state = 'forfeited' AND NEW.vat_recognised_amount <> OLD.vat_recognised_amount
     OR NEW.state IN ('moved_to_balance','refunded','applied','opening_reversed') AND NEW.vat_recognised_amount <> 0 THEN
    RAISE EXCEPTION 'a deposit is decided once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- 0090 body.
CREATE OR REPLACE FUNCTION public.balance_post(p_tenant uuid, p_patient uuid, p_branch uuid, p_kind text, p_amount bigint, p_refs jsonb, p_key text, p_staff uuid, p_role text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_patient uuid := public.patient_canonical(p_tenant, p_patient);
  acc public.balance_accounts;
  e public.balance_entries;
  v_payment uuid := NULLIF(p_refs ->> 'payment_id', '')::uuid;
  v_charge uuid := NULLIF(p_refs ->> 'charge_id', '')::uuid;
  v_skind text := NULLIF(p_refs ->> 'source_kind', '');
  v_sid uuid := NULLIF(p_refs ->> 'source_id', '')::uuid;
  v_reason text := NULLIF(btrim(coalesce(p_refs ->> 'reason', '')), '');
  v_type text := CASE WHEN p_kind = 'use' THEN 'BalanceUsed' WHEN p_kind = 'top_up' THEN 'BalanceToppedUp'
                      WHEN p_kind IN ('from_expiry','from_cancel','from_interrupted_treatment','from_substitution','from_refund','dp_transfer','dp_correction_undo') THEN 'BalanceMoved' END;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  IF v_patient IS NULL OR p_amount IS NULL OR p_amount = 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: balance entry' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO e FROM public.balance_entries x WHERE x.tenant_id = p_tenant AND x.command_key = p_key;
  IF e.id IS NOT NULL THEN
    IF (e.branch_id, e.kind, e.amount, e.payment_id, e.charge_id, e.source_kind, e.source_id, e.reason)
       IS DISTINCT FROM (p_branch, p_kind, p_amount, v_payment, v_charge, v_skind, v_sid, v_reason)
       OR NOT EXISTS (SELECT 1 FROM public.balance_accounts x WHERE x.tenant_id = p_tenant AND x.id = e.account_id AND x.patient_id = v_patient) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a balance entry with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN e.id;
  END IF;
  SELECT * INTO acc FROM public.balance_accounts x WHERE x.tenant_id = p_tenant AND x.patient_id = v_patient FOR UPDATE;
  IF acc.id IS NULL THEN
    INSERT INTO public.balance_accounts (tenant_id, patient_id) VALUES (p_tenant, v_patient) RETURNING * INTO acc;
  END IF;
  IF acc.balance + p_amount < 0 THEN
    RAISE EXCEPTION 'ERR_BALANCE_INSUFFICIENT: insufficient' USING ERRCODE = '55000';
  END IF;
  -- P07 (rulebook 3): what a patient asked back of a DP the clinic owes her is hers until it is paid out; nothing else spends it, in any branch
  IF p_kind IN ('use','to_package_restore','dp_correction_undo') AND acc.balance + p_amount < (
       SELECT coalesce(sum(r.amount), 0) FROM public.deposit_claims c JOIN public.refunds r ON r.tenant_id = c.tenant_id AND r.id = c.refund_id
        WHERE c.tenant_id = p_tenant AND r.patient_id = acc.patient_id AND r.state IN ('requested','approved')) THEN
    RAISE EXCEPTION 'ERR_BALANCE_INSUFFICIENT: held_for_refund' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.balance_entries (tenant_id, account_id, branch_id, kind, amount, balance_after, payment_id, charge_id, source_kind, source_id, reason,
                                      command_key, created_by, created_as)
  VALUES (p_tenant, acc.id, p_branch, p_kind, p_amount, acc.balance + p_amount, v_payment, v_charge, v_skind, v_sid, v_reason, p_key, p_staff, p_role)
  RETURNING * INTO e;
  IF v_type IS NOT NULL THEN
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (p_tenant, p_branch, v_type, 'balance_entry', e.id, p_staff, p_role,
            jsonb_strip_nulls(jsonb_build_object('entry_id', e.id, 'account_id', acc.id, 'patient_id', acc.patient_id, 'kind', p_kind,
                                                 'payment_id', v_payment, 'charge_id', v_charge, 'source_kind', v_skind, 'source_id', v_sid)));
  END IF;
  RETURN e.id;
END
$$;--> statement-breakpoint
-- 0254 body.
CREATE OR REPLACE FUNCTION public.ledger_rule_balance_moved(p_tenant uuid, p_entry uuid, p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  b public.balance_entries;
  v_src text;
  v_vat bigint := 0;
  v_rev text;
  r public.refunds;
  v_dp public.booking_deposits;
  v_lines jsonb := '[]'::jsonb;
  v_diff bigint := 0;
  v_net bigint;
  dl record;
  -- 0211: the branch of the source account and of the VAT when it is not the balance's, and what crosses through clearing
  v_src_branch uuid;
  v_vat_branch uuid;
  v_cross bigint;
  v_pkg uuid;
BEGIN
  SELECT * INTO b FROM public.balance_entries x WHERE x.tenant_id = p_tenant AND x.id = p_entry;
  -- P19: what the clinic puts back after a wrong merge is its own cost (provisional: the accountant names the account)
  IF b.kind = 'merge_restore' THEN
    RETURN public.ledger_post(p_tenant, 'auto', 'balance_moved:' || b.id, 'BalanceMoved', 'balance_entry', b.id, p_event, public.tax_local_date(p_tenant, b.created_at, b.branch_id),
      jsonb_build_array(public.jl('branch_expense', b.branch_id, b.amount, 0), public.jl('liability_patient_balance', b.branch_id, 0, b.amount)), NULL, NULL, NULL);
  END IF;
  -- P07 (rulebook 8 and 19): a corrected forfeit takes back the income it was booked as, on the day of the correction, never on the old date. Before the day
  -- the VAT stayed payable the whole amount was income, so no VAT line then. Taken back: the same lines turned round.
  IF b.kind IN ('dp_transfer','dp_correction_undo') THEN
    SELECT x.* INTO v_dp FROM public.booking_deposits x WHERE x.tenant_id = p_tenant AND x.id = b.source_id;
    IF v_dp.state = 'forfeited' THEN
      v_vat := CASE WHEN public.tax_local_date(p_tenant, v_dp.decided_at, v_dp.branch_id) >= public.ledger_rule_since('deposit_forfeit_net') THEN v_dp.vat_amount ELSE 0 END;
      v_net := abs(b.amount) - v_vat;
      RETURN public.ledger_post(p_tenant, 'auto', 'balance_moved:' || b.id, 'BalanceMoved', 'balance_entry', b.id, p_event, public.tax_local_date(p_tenant, b.created_at, b.branch_id),
        CASE WHEN b.amount > 0
          THEN jsonb_build_array(public.jl('other_income', b.branch_id, v_net, 0), public.jl('vat_payable', b.branch_id, v_vat, 0), public.jl('liability_patient_balance', b.branch_id, 0, b.amount))
          ELSE jsonb_build_array(public.jl('liability_patient_balance', b.branch_id, -b.amount, 0), public.jl('other_income', b.branch_id, 0, v_net), public.jl('vat_payable', b.branch_id, 0, v_vat)) END,
        'PENDING A-10 / Q-05 (draft)', NULL, NULL);
    END IF;
  END IF;
  IF b.id IS NULL OR b.kind NOT IN ('from_expiry','from_cancel','from_interrupted_treatment','from_substitution','from_refund','dp_transfer') THEN
    RETURN NULL;
  END IF;
  v_src_branch := b.branch_id;
  v_vat_branch := b.branch_id;
  IF b.kind IN ('from_expiry','from_cancel') THEN
    v_src := 'liability_packages';
    v_vat := -coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.source_id = b.source_id
                          AND v.cause IN ('package_close_line','package_close_package')), 0);
    -- The paid difference lines of its unredeemed dearer substitutions were credited to paid-not-delivered (PaymentAllocated, S12a-J2), so
    -- what the close moved of them leaves that account, at the line's branch. What the close moved = everything moved off the line less
    -- its own refunds (a refund posts by itself, before or after the close); the line's reversed VAT is its package_close_line event.
    FOR dl IN SELECT l.branch_id, sum(l.moved_to_balance - f.refunded + e.delta)::bigint AS net
               FROM public.package_substitutions u
               JOIN public.package_sessions s ON s.tenant_id = u.tenant_id AND s.id = u.session_id AND s.state = 'closed'
               JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.substitution_id = u.id
              CROSS JOIN LATERAL (SELECT coalesce(sum(x.amount), 0) AS refunded FROM public.refunds x
                                   WHERE x.tenant_id = l.tenant_id AND x.invoice_line_id = l.id AND x.state = 'paid') f
              CROSS JOIN LATERAL (SELECT coalesce(sum(v.delta), 0) AS delta FROM public.vat_events v
                                   WHERE v.tenant_id = l.tenant_id AND v.object_kind = 'line' AND v.object_id = l.id
                                     AND v.cause = 'package_close_line' AND v.source_id = u.package_id) e
              WHERE u.tenant_id = p_tenant AND u.package_id = b.source_id
              GROUP BY l.branch_id HAVING sum(l.moved_to_balance - f.refunded + e.delta) > 0 ORDER BY l.branch_id LOOP
      v_diff := v_diff + dl.net;
      v_lines := v_lines || public.jl('liability_paid_not_delivered', dl.branch_id, dl.net, 0);
      IF dl.branch_id <> b.branch_id THEN
        -- billed at another branch than the one that sold the package: balanced clearing in the same entry, as SessionRedeemed
        v_lines := v_lines || public.jl('inter_branch_clearing', dl.branch_id, 0, dl.net) || public.jl('inter_branch_clearing', b.branch_id, dl.net, 0);
      END IF;
    END LOOP;
  ELSIF b.kind = 'from_substitution' THEN
    v_src := 'liability_packages';
    v_vat := -coalesce((SELECT sum(v.delta) FROM public.vat_events v JOIN public.package_substitutions u ON u.tenant_id = v.tenant_id AND u.id = b.source_id
                         WHERE v.tenant_id = p_tenant AND v.object_kind = 'package' AND v.object_id = u.package_id AND v.cause = 'package_sync_reversal'
                           AND v.effective_at = u.decided_at), 0);
    -- 0211: the package's money and its VAT sit at the branch that sold it, the balance at the branch that decided the swap
    SELECT pk.id, pk.sold_branch_id, pk.sold_branch_id INTO v_pkg, v_src_branch, v_vat_branch FROM public.package_substitutions u
      JOIN public.packages pk ON pk.tenant_id = u.tenant_id AND pk.id = u.package_id WHERE u.tenant_id = p_tenant AND u.id = b.source_id;
  ELSIF b.kind = 'from_interrupted_treatment' THEN
    v_src := 'liability_paid_not_delivered';
    v_vat := -coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.cause = 'interrupted' AND v.source_id = b.source_id), 0);
  ELSIF b.kind = 'dp_transfer' THEN
    v_src := 'liability_booking_dp';
    v_vat := coalesce((SELECT d.vat_amount FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.id = b.source_id), 0);
  ELSE
    SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = p_tenant AND x.id = b.source_id;
    v_vat := r.vat_reversed;
    IF r.delivered THEN
      v_src := public.ledger_revenue(p_tenant, (SELECT l.item_id FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.id = r.invoice_line_id), false);
      -- 0211: the difference of a package session was earned by the branch that performed it, not by the one that billed it
      v_src_branch := coalesce((SELECT s.redeemed_branch_id FROM public.invoice_lines l
                                  JOIN public.package_substitutions u ON u.tenant_id = l.tenant_id AND u.id = l.substitution_id
                                  JOIN public.package_sessions s ON s.tenant_id = u.tenant_id AND s.id = u.session_id
                                 WHERE l.tenant_id = p_tenant AND l.id = r.invoice_line_id), b.branch_id);
    ELSE
      v_src := 'liability_paid_not_delivered';
    END IF;
  END IF;
  -- Below zero when the close reverses more VAT than the money left in the package itself (a session swapped to a cheaper service keeps its
  -- VAT in the pool until the close): redemptions took more net than payments put in, so package liability is credited back to zero.
  v_net := b.amount - v_vat - v_diff;
  v_cross := CASE WHEN v_src_branch <> b.branch_id THEN v_net ELSE 0 END + CASE WHEN v_vat_branch <> b.branch_id THEN v_vat ELSE 0 END;
  IF v_cross <> 0 THEN
    v_lines := v_lines || public.jl('inter_branch_clearing', v_src_branch, 0, v_cross) || public.jl('inter_branch_clearing', b.branch_id, v_cross, 0);
  END IF;
  IF v_pkg IS NOT NULL THEN -- a swap from before 0211 has its VAT on another instant than its decision
    PERFORM public.ledger_rule_package_vat(p_tenant, v_pkg, p_event);
  END IF;
  RETURN public.ledger_post(p_tenant, 'auto', 'balance_moved:' || b.id, 'BalanceMoved', 'balance_entry', b.id, p_event,
    public.tax_local_date(p_tenant, b.created_at, b.branch_id),
    v_lines || jsonb_build_array(public.jl(v_src, v_src_branch, greatest(v_net, 0), greatest(-v_net, 0)), public.jl('vat_payable', v_vat_branch, v_vat, 0),
                      public.jl('liability_patient_balance', b.branch_id, 0, b.amount)), NULL, NULL, NULL);
END
$$;--> statement-breakpoint
-- 0249 body.
CREATE OR REPLACE FUNCTION public.refund_manager_may(r refunds, p_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  -- P07 (rulebook 2 and 3): the money of a DP the clinic owes back is the owner's or the branch manager's to confirm
  SELECT EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = r.tenant_id AND c.refund_id = r.id) OR r.kind IS DISTINCT FROM 'harm' AND (r.destination = 'balance' OR public.refund_manager_may_decide(p_at))
     AND (r.kind IS DISTINCT FROM 'goodwill' OR coalesce((SELECT public.discount_within_limit('manager', v.price, v.given + r.amount, p_at) FROM public.line_left_value(r.tenant_id, r.invoice_line_id, r.id) v), false))
$$;--> statement-breakpoint
DROP FUNCTION public.import_opening_deposit_match(uuid, uuid);--> statement-breakpoint
-- 0188 body.
CREATE FUNCTION public.import_opening_deposit_match(p_deposit_id uuid, p_appointment_id uuid, p_check jsonb DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record;
  v_dp public.booking_deposits%ROWTYPE;
  v_ap public.appointments%ROWTYPE;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner', 'manager', 'fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role cannot match opening deposit' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_dp FROM public.booking_deposits
   WHERE tenant_id = a.tenant_id AND id = p_deposit_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: booking deposit not found' USING ERRCODE = 'P0002';
  END IF;
  IF a.branch_id IS NOT NULL AND v_dp.branch_id IS DISTINCT FROM a.branch_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: branch scope mismatch' USING ERRCODE = '42501';
  END IF;
  IF NOT v_dp.is_opening OR v_dp.state <> 'held' OR v_dp.appointment_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: opening deposit is already matched or decided' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_ap FROM public.appointments
   WHERE tenant_id = a.tenant_id AND id = p_appointment_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_ap.branch_id IS DISTINCT FROM v_dp.branch_id
     OR public.patient_canonical(v_ap.tenant_id, v_ap.patient_id) IS DISTINCT FROM public.patient_canonical(v_dp.tenant_id, v_dp.patient_id)
     OR v_ap.state NOT IN ('held', 'booked', 'confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: appointment does not match opening deposit scope' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.booking_deposits o WHERE o.tenant_id = a.tenant_id AND o.appointment_id = v_ap.id) THEN -- one DP per appointment
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the appointment already has a deposit' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.catalog_versions cv
      JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
     WHERE cv.tenant_id = a.tenant_id AND cv.id = v_ap.catalog_version_id AND cv.state = 'active' AND ci.kind = 'service'
  ) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: active catalog service version required' USING ERRCODE = 'P0002';
  END IF;

  -- P07 (rulebook 14): front office links only what matches the old list in name, phone and amount; otherwise the owner or the branch manager
  IF a.role = 'fo_cashier' THEN
    IF jsonb_typeof(p_check) IS DISTINCT FROM 'object' OR p_check - 'name' - 'phone' - 'amount' <> '{}'::jsonb OR length(btrim(coalesce(p_check ->> 'name', ''))) < 2
       OR public.patient_phone_norm(p_check ->> 'phone') IS NULL OR coalesce(p_check ->> 'amount', '') !~ '^[1-9][0-9]{0,11}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: match_details' USING ERRCODE = '22023';
    END IF;
    IF (p_check ->> 'amount')::bigint <> v_dp.amount OR NOT EXISTS (
         SELECT 1 FROM public.patients pt JOIN public.contact_points cp ON cp.tenant_id = pt.tenant_id AND cp.patient_id = pt.id AND cp.kind = 'phone' AND cp.value = public.patient_phone_norm(p_check ->> 'phone')
          WHERE pt.tenant_id = v_dp.tenant_id AND pt.id = ANY (public.patient_cluster(v_dp.tenant_id, public.patient_canonical(v_dp.tenant_id, v_dp.patient_id)))
            AND lower(regexp_replace(btrim(pt.full_name), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(p_check ->> 'name'), '\s+', ' ', 'g'))) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: match_manager' USING ERRCODE = '42501';
    END IF;
  END IF;
  UPDATE public.booking_deposits
     SET appointment_id = v_ap.id,
         catalog_version_id = v_ap.catalog_version_id
   WHERE tenant_id = a.tenant_id AND id = v_dp.id;

  PERFORM public.audit_append('settings_change', 'booking_deposit', v_dp.id, 'success', 'opening_deposit_matched');
  RETURN jsonb_build_object(
    'depositId', v_dp.id,
    'appointmentId', v_ap.id,
    'catalogVersionId', v_ap.catalog_version_id
  );
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.import_opening_deposit_match(uuid, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.import_opening_deposit_match(uuid, uuid, jsonb) TO clinic_app;
