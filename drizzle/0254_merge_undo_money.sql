-- 0254_merge_undo_money: c-base-1
-- P19 (RULEBOOK 33 BILLING-MERGE-UNDO; PR-85). Expand-only. REVIEW_REQUIRED (money, patient data).
--
-- 1. Undoing a wrong merge also brings back the money of the second person: what is left in the balance, packages, held DPs, open bills
--    and waiting refunds made since the merge. It is never blocked by money. No balance goes below zero and no old row is changed or
--    deleted: the balance moves with one entry on each side, everything else with a row in patient_merge_moves.
-- 2. Whose a row is comes from the record behind it (the visit, the booking, the bill). A record made on the kept data after the merge
--    does not say who came: the records officer says so (patient_merge_moves, role 'source'); left open it stays with the kept data.
-- 3. Everybody spends their own money first. What one person used of the other's is a shortage: one approval for the owner. Approved, the
--    clinic puts the whole amount back into the balance of the wronged patient; no money is taken from the other patient.
-- Merges already undone stay as they are.

ALTER TABLE "balance_entries" DROP CONSTRAINT "balance_entries_check";--> statement-breakpoint
ALTER TABLE "balance_entries" ADD CONSTRAINT "balance_entries_check" CHECK ("balance_entries"."kind" in ('top_up','use','from_expiry','from_cancel','from_interrupted_treatment','from_substitution','from_refund','dp_transfer','cash_refund','opening_balance','opening_reversal','to_package_restore','from_session_reversal','merge_undo_out','merge_undo_in','merge_restore') and "balance_entries"."amount" <> 0 and "balance_entries"."balance_after" >= 0
      and ("balance_entries"."kind" in ('use','cash_refund','opening_reversal','to_package_restore','merge_undo_out')) = ("balance_entries"."amount" < 0)
      and not "balance_entries"."vat_settled"
      and num_nonnulls("balance_entries"."payment_id", "balance_entries"."charge_id", "balance_entries"."source_id") = 1
      and ("balance_entries"."source_kind" is null) = ("balance_entries"."source_id" is null) and ("balance_entries"."source_kind" is null or "balance_entries"."source_kind" ~ '^[a-z][a-z_]{1,40}$')
      and ("balance_entries"."kind" = 'use') = ("balance_entries"."payment_id" is not null)
      and ("balance_entries"."reason" is null or length(btrim("balance_entries"."reason")) between 3 and 500)
      and "balance_entries"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$');--> statement-breakpoint

CREATE TABLE "patient_merge_moves" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"merge_id" uuid NOT NULL,
	"role" text NOT NULL,
	"object_kind" text NOT NULL,
	"object_id" uuid NOT NULL,
	"amount" bigint,
	"moved_by" uuid NOT NULL,
	"moved_as" text NOT NULL,
	"moved_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "patient_merge_moves_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "patient_merge_moves_object_key" UNIQUE("tenant_id","merge_id","role","object_kind","object_id"),
	CONSTRAINT "patient_merge_moves_check" CHECK (("patient_merge_moves"."role" = 'source' and "patient_merge_moves"."object_kind" in ('appointment','visit','invoice','balance_top_up','refund','receivable','package','booking_deposit') and "patient_merge_moves"."amount" is null
        or "patient_merge_moves"."role" = 'moved' and "patient_merge_moves"."object_kind" in ('package','booking_deposit','receivable','refund','instalment_schedule')
        or "patient_merge_moves"."role" = 'used' and "patient_merge_moves"."object_kind" = 'package_session' and "patient_merge_moves"."amount" is not null)
      and ("patient_merge_moves"."amount" is null or "patient_merge_moves"."amount" >= 0))
);
--> statement-breakpoint
CREATE TABLE "patient_merge_shortages" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"merge_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"approval_id" uuid NOT NULL,
	"balance_entry_id" uuid,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "patient_merge_shortages_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "patient_merge_shortages_merge_key" UNIQUE("tenant_id","merge_id"),
	CONSTRAINT "patient_merge_shortages_approval_key" UNIQUE("tenant_id","approval_id"),
	CONSTRAINT "patient_merge_shortages_check" CHECK ("patient_merge_shortages"."state" in ('open','restored','refused') and "patient_merge_shortages"."amount" >= 1
      and ("patient_merge_shortages"."state" = 'open') = ("patient_merge_shortages"."decided_at" is null) and ("patient_merge_shortages"."state" = 'restored') = ("patient_merge_shortages"."balance_entry_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "patient_merge_moves" ADD CONSTRAINT "patient_merge_moves_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_merge_moves" ADD CONSTRAINT "patient_merge_moves_merge_fk" FOREIGN KEY ("tenant_id","merge_id") REFERENCES "public"."patient_merges"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_merge_moves" ADD CONSTRAINT "patient_merge_moves_by_fk" FOREIGN KEY ("tenant_id","moved_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "patient_merge_moves_object_idx" ON "patient_merge_moves" USING btree ("tenant_id","object_kind","object_id");--> statement-breakpoint
ALTER TABLE "patient_merge_shortages" ADD CONSTRAINT "patient_merge_shortages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_merge_shortages" ADD CONSTRAINT "patient_merge_shortages_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_merge_shortages" ADD CONSTRAINT "patient_merge_shortages_merge_fk" FOREIGN KEY ("tenant_id","merge_id") REFERENCES "public"."patient_merges"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_merge_shortages" ADD CONSTRAINT "patient_merge_shortages_patient_fk" FOREIGN KEY ("tenant_id","patient_id") REFERENCES "public"."patients"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_merge_shortages" ADD CONSTRAINT "patient_merge_shortages_approval_fk" FOREIGN KEY ("tenant_id","approval_id") REFERENCES "public"."approvals"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_merge_shortages" ADD CONSTRAINT "patient_merge_shortages_entry_fk" FOREIGN KEY ("tenant_id","balance_entry_id") REFERENCES "public"."balance_entries"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

-- No role reads the two tables directly: patient_unmerge_view and approval_subject show what each may see.
ALTER TABLE public.patient_merge_moves ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.patient_merge_shortages ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.patient_merge_moves', 'tenant-shared', 'patients', '{}', 'patient_unmerge_do (src/modules/patients/merge)', 'none'),
  ('public.patient_merge_shortages', 'tenant-shared', 'patients', '{}', 'patient_unmerge_do, patient_merge_shortage_sync (src/modules/patients/merge)', 'the branch that undid the merge and bears the shortage');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.patient_merge_moves', 'never'), ('public.patient_merge_shortages', 'never');--> statement-breakpoint
CREATE TRIGGER patient_merge_moves_guard BEFORE UPDATE OR DELETE ON public.patient_merge_moves FOR EACH ROW EXECUTE FUNCTION public.kasir_rows_insert_only();--> statement-breakpoint
ALTER TABLE public.patient_merge_moves ENABLE ALWAYS TRIGGER patient_merge_moves_guard;--> statement-breakpoint
CREATE TRIGGER patient_merge_moves_no_truncate BEFORE TRUNCATE ON public.patient_merge_moves FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.patient_merge_moves ENABLE ALWAYS TRIGGER patient_merge_moves_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.patient_merge_shortages_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'merge shortages are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.state <> 'open'
     OR TG_OP = 'UPDATE' AND (OLD.state <> 'open' OR to_jsonb(NEW) - ARRAY['state','balance_entry_id','decided_at'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['state','balance_entry_id','decided_at']) THEN
    RAISE EXCEPTION 'a merge shortage opens once and is decided once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_merge_shortages_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER patient_merge_shortages_guard BEFORE INSERT OR UPDATE OR DELETE ON public.patient_merge_shortages FOR EACH ROW EXECUTE FUNCTION public.patient_merge_shortages_guard();--> statement-breakpoint
ALTER TABLE public.patient_merge_shortages ENABLE ALWAYS TRIGGER patient_merge_shortages_guard;--> statement-breakpoint
CREATE TRIGGER patient_merge_shortages_no_truncate BEFORE TRUNCATE ON public.patient_merge_shortages FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.patient_merge_shortages ENABLE ALWAYS TRIGGER patient_merge_shortages_no_truncate;--> statement-breakpoint

INSERT INTO public.approval_types (key, label, requester_roles, approver_roles, owner_self) VALUES
  ('merge_shortage', 'Kekurangan saldo pasien', '{records_officer}', '{owner}', false);--> statement-breakpoint

-- Whether this change of patient is exactly one a merge undo recorded: nothing else in the row differs.
CREATE FUNCTION public.patient_merge_moved(p_kind text, p_old jsonb, p_new jsonb) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_old - 'patient_id' = p_new - 'patient_id' AND EXISTS (
    SELECT 1 FROM public.patient_merge_moves mv JOIN public.patient_merges m ON m.tenant_id = mv.tenant_id AND m.id = mv.merge_id
     WHERE mv.tenant_id = (p_old ->> 'tenant_id')::uuid AND mv.role = 'moved' AND mv.object_kind = p_kind AND mv.object_id = (p_old ->> 'id')::uuid
       AND m.undone_at IS NOT NULL AND m.survivor_id = (p_old ->> 'patient_id')::uuid AND m.merged_id = (p_new ->> 'patient_id')::uuid)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_merge_moved(text, jsonb, jsonb) FROM PUBLIC;--> statement-breakpoint
-- The record that says whose a row is: a payment, refund, package, session or bill leads back to the visit, booking, bill or top-up it began with.
CREATE FUNCTION public.patient_merge_root(p_tenant uuid, p_kind text, p_id uuid, OUT kind text, OUT id uuid, OUT patient uuid, OUT made_at timestamptz, OUT day timestamptz, OUT branch uuid)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k text := p_kind;
  i uuid := p_id;
  r record;
BEGIN
  FOR step IN 1..8 LOOP
    CASE k
      WHEN 'payment' THEN
        SELECT y.invoice_id, al.booking_deposit_id, al.receivable_id INTO r FROM public.payments y
          LEFT JOIN LATERAL (SELECT x.booking_deposit_id, x.receivable_id FROM public.payment_allocations x WHERE x.tenant_id = y.tenant_id AND x.payment_id = y.id
                              ORDER BY x.booking_deposit_id NULLS LAST, x.receivable_id NULLS LAST LIMIT 1) al ON true
         WHERE y.tenant_id = p_tenant AND y.id = i;
        IF r.invoice_id IS NOT NULL THEN k := 'invoice'; i := r.invoice_id;
        ELSIF r.booking_deposit_id IS NOT NULL THEN k := 'booking_deposit'; i := r.booking_deposit_id;
        ELSE k := 'receivable'; i := r.receivable_id; END IF;
      WHEN 'treatment_execution' THEN
        SELECT 'visit', e.visit_id INTO k, i FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.id = i;
      WHEN 'package_session' THEN
        SELECT 'package', s.package_id INTO k, i FROM public.package_sessions s WHERE s.tenant_id = p_tenant AND s.id = i;
      WHEN 'package_substitution' THEN
        SELECT 'package', u.package_id INTO k, i FROM public.package_substitutions u WHERE u.tenant_id = p_tenant AND u.id = i;
      WHEN 'package' THEN
        SELECT pk.* INTO r FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.id = i;
        IF r.restored_from_id IS NOT NULL THEN i := r.restored_from_id;
        ELSIF r.invoice_id IS NOT NULL THEN k := 'invoice'; i := r.invoice_id;
        ELSE kind := k; id := r.id; patient := r.patient_id; made_at := r.created_at; day := r.created_at; branch := r.sold_branch_id; RETURN; END IF;
      WHEN 'refund' THEN
        SELECT x.* INTO r FROM public.refunds x WHERE x.tenant_id = p_tenant AND x.id = i;
        IF r.invoice_id IS NOT NULL THEN k := 'invoice'; i := r.invoice_id;
        ELSE kind := k; id := r.id; patient := r.patient_id; made_at := r.requested_at; day := r.requested_at; branch := r.branch_id; RETURN; END IF;
      WHEN 'receivable' THEN
        SELECT x.* INTO r FROM public.receivables x WHERE x.tenant_id = p_tenant AND x.id = i;
        IF r.visit_id IS NOT NULL THEN k := 'visit'; i := r.visit_id;
        ELSE kind := k; id := r.id; patient := r.patient_id; made_at := r.created_at; day := r.created_at; branch := r.branch_id; RETURN; END IF;
      WHEN 'booking_deposit' THEN
        SELECT x.* INTO r FROM public.booking_deposits x WHERE x.tenant_id = p_tenant AND x.id = i;
        IF r.appointment_id IS NOT NULL THEN k := 'appointment'; i := r.appointment_id;
        ELSE kind := k; id := r.id; patient := r.patient_id; made_at := r.received_at; day := r.received_at; branch := r.branch_id; RETURN; END IF;
      WHEN 'invoice' THEN
        SELECT x.* INTO r FROM public.invoices x WHERE x.tenant_id = p_tenant AND x.id = i;
        IF r.visit_id IS NOT NULL THEN k := 'visit'; i := r.visit_id;
        ELSE kind := k; id := r.id; patient := r.patient_id; made_at := r.created_at; day := r.created_at; branch := r.branch_id; RETURN; END IF;
      WHEN 'visit' THEN
        SELECT x.* INTO r FROM public.visits x WHERE x.tenant_id = p_tenant AND x.id = i;
        IF r.appointment_id IS NOT NULL THEN k := 'appointment'; i := r.appointment_id;
        ELSE kind := k; id := r.id; patient := r.patient_id; made_at := r.created_at; day := r.checked_in_at; branch := r.branch_id; RETURN; END IF;
      WHEN 'appointment' THEN
        SELECT x.* INTO r FROM public.appointments x WHERE x.tenant_id = p_tenant AND x.id = i;
        kind := k; id := r.id; patient := r.patient_id; made_at := r.created_at; day := r.starts_at; branch := r.branch_id; RETURN;
      WHEN 'balance_top_up' THEN
        SELECT x.* INTO r FROM public.balance_top_ups x WHERE x.tenant_id = p_tenant AND x.id = i;
        kind := k; id := r.id; patient := r.patient_id; made_at := r.received_at; day := r.received_at; branch := r.branch_id; RETURN;
      ELSE
        RETURN; -- an import or another merge: never the second person's
    END CASE;
  END LOOP;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_merge_root(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint

-- Whose a record is: 'merged' (the second person) or 'survivor'; `asked` when only the records officer can tell.
CREATE FUNCTION public.patient_merge_person(m public.patient_merges, p_kind text, p_id uuid, p_patient uuid, p_made timestamptz, p_choices jsonb, OUT person text, OUT asked boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_patient = m.merged_id OR q.open AND p_choices @> jsonb_build_array(jsonb_build_object('kind', p_kind, 'id', p_id)) THEN 'merged' ELSE 'survivor' END, q.open
    FROM (SELECT coalesce(p_patient = m.survivor_id AND p_made >= m.merged_at
                   -- a record another undo gave to somebody else is settled
                   AND NOT EXISTS (SELECT 1 FROM public.patient_merge_moves mv WHERE mv.tenant_id = m.tenant_id AND mv.role = 'source' AND mv.object_kind = p_kind AND mv.object_id = p_id), false) AS open) q
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_merge_person(public.patient_merges, text, uuid, uuid, timestamptz, jsonb) FROM PUBLIC;--> statement-breakpoint

-- Everything with money on the kept data since the merge, each with the record that says whose it is.
CREATE FUNCTION public.patient_merge_items(m public.patient_merges, p_choices jsonb)
RETURNS TABLE (item text, item_id uuid, seq bigint, kind text, amount bigint, root_kind text, root_id uuid, root_day timestamptz, root_branch uuid, person text, asked boolean, owner_person text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH x AS (
    SELECT 'balance_entry' AS item, b.id AS item_id, b.seq, b.kind, b.amount, CASE WHEN b.payment_id IS NOT NULL THEN 'payment' ELSE b.source_kind END AS sk,
           coalesce(b.payment_id, b.source_id) AS sid, NULL::uuid AS package_id
      FROM public.balance_entries b JOIN public.balance_accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
     WHERE b.tenant_id = m.tenant_id AND a.patient_id = m.survivor_id AND b.created_at > m.merged_at
    UNION ALL
    SELECT 'package', p.id, NULL, p.state, p.price, 'package', p.id, NULL FROM public.packages p
     WHERE p.tenant_id = m.tenant_id AND p.patient_id = m.survivor_id AND p.created_at > m.merged_at
    UNION ALL
    SELECT 'booking_deposit', d.id, NULL, d.state, d.amount, 'booking_deposit', d.id, NULL FROM public.booking_deposits d
     WHERE d.tenant_id = m.tenant_id AND d.patient_id = m.survivor_id AND d.received_at > m.merged_at AND d.state = 'held'
    UNION ALL
    SELECT 'receivable', r.id, NULL, r.state, r.amount - r.collected_amount - r.written_off_amount, 'receivable', r.id, NULL FROM public.receivables r
     WHERE r.tenant_id = m.tenant_id AND r.patient_id = m.survivor_id AND r.created_at > m.merged_at AND r.state = 'open'
    UNION ALL
    SELECT 'refund', f.id, NULL, f.state, f.amount, 'refund', f.id, NULL FROM public.refunds f
     WHERE f.tenant_id = m.tenant_id AND f.patient_id = m.survivor_id AND f.requested_at > m.merged_at AND f.state IN ('requested','approved')
    UNION ALL
    -- a session of either person's package, used since the merge; one shared with the family on purpose does not count
    SELECT 'package_session', s.id, NULL, s.state, s.allocated_value, 'visit', s.reserved_visit_id, s.package_id
      FROM public.package_sessions s JOIN public.packages p ON p.tenant_id = s.tenant_id AND p.id = s.package_id
     WHERE s.tenant_id = m.tenant_id AND p.patient_id IN (m.survivor_id, m.merged_id) AND s.state = 'redeemed' AND s.redeemed_at > m.merged_at
       AND NOT EXISTS (SELECT 1 FROM public.package_beneficiaries bn WHERE bn.tenant_id = s.tenant_id AND bn.package_id = s.package_id AND bn.patient_id IN (m.survivor_id, m.merged_id)
                          AND bn.granted_at <= s.redeemed_at AND (bn.removed_at IS NULL OR bn.removed_at > s.redeemed_at)))
  SELECT x.item, x.item_id, x.seq, x.kind, x.amount, r.kind, r.id, r.day, r.branch, w.person, w.asked,
         CASE WHEN x.package_id IS NOT NULL THEN (SELECT o.person FROM public.patient_merge_root(m.tenant_id, 'package', x.package_id) q
                                                    CROSS JOIN LATERAL public.patient_merge_person(m, q.kind, q.id, q.patient, q.made_at, p_choices) o) END
    FROM x CROSS JOIN LATERAL public.patient_merge_root(m.tenant_id, x.sk, x.sid) r
    CROSS JOIN LATERAL public.patient_merge_person(m, r.kind, r.id, r.patient, r.made_at, p_choices) w
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_merge_items(public.patient_merges, jsonb) FROM PUBLIC;--> statement-breakpoint

-- What the undo would do. Two purses are kept in the order of the entries: each person spends their own first, then the other's.
CREATE FUNCTION public.patient_merge_outcome(m public.patient_merges, p_choices jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  own bigint := coalesce((SELECT b.balance_after FROM public.balance_entries b JOIN public.balance_accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
                           WHERE b.tenant_id = m.tenant_id AND a.patient_id = m.survivor_id AND b.created_at <= m.merged_at ORDER BY b.seq DESC LIMIT 1), 0);
  second bigint := 0;
  owed bigint := 0; -- above 0: the kept person used the second person's money; below 0: the other way round
  v bigint;
  e record;
BEGIN
  FOR e IN SELECT i.* FROM public.patient_merge_items(m, p_choices) i WHERE i.item = 'balance_entry' ORDER BY i.seq LOOP
    IF e.amount > 0 THEN
      IF e.person = 'merged' THEN second := second + e.amount; ELSE own := own + e.amount; END IF;
    ELSIF e.person = 'merged' THEN
      v := least(second, -e.amount);
      second := second - v; own := own + e.amount + v; owed := owed + e.amount + v;
    ELSE
      v := least(own, -e.amount);
      own := own - v; second := second + e.amount + v; owed := owed - e.amount - v;
    END IF;
  END LOOP;
  owed := owed + coalesce((SELECT sum(CASE WHEN i.owner_person = 'merged' THEN i.amount ELSE -i.amount END) FROM public.patient_merge_items(m, p_choices) i
                            WHERE i.item = 'package_session' AND i.person <> i.owner_person), 0);
  RETURN jsonb_build_object('moved', second, 'left', own, 'short', abs(owed), 'short_person', CASE WHEN owed > 0 THEN 'merged' WHEN owed < 0 THEN 'survivor' END,
    'stamp', (SELECT md5(coalesce(string_agg(i.item || i.item_id || i.amount, ',' ORDER BY i.item, i.item_id), '')) FROM public.patient_merge_items(m, '[]'::jsonb) i));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_merge_outcome(public.patient_merges, jsonb) FROM PUBLIC;--> statement-breakpoint

-- The branches whose credits the next debit of this amount takes, oldest first, as subledger_movements reads it: a move between two patients
-- then stands at the same branches on both sides and changes nothing in the books.
CREATE FUNCTION public.balance_next_branches(p_tenant uuid, p_patient uuid, p_amount bigint) RETURNS TABLE (branch_id uuid, amount bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH be AS (
    SELECT b.* FROM public.balance_entries b JOIN public.balance_accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
     WHERE b.tenant_id = p_tenant AND a.patient_id = p_patient AND b.kind <> 'opening_reversal'
       AND NOT (b.kind = 'opening_balance' AND EXISTS (SELECT 1 FROM public.balance_entries r WHERE r.tenant_id = b.tenant_id AND r.account_id = b.account_id
                                                          AND r.kind = 'opening_reversal' AND r.source_kind = 'import_opening_fact' AND r.source_id = b.source_id))),
  spent AS (SELECT coalesce(-sum(be.amount), 0) AS v FROM be WHERE be.amount < 0),
  cr AS (SELECT be.branch_id, be.amount, sum(be.amount) OVER (ORDER BY be.seq) AS hi FROM be WHERE be.amount > 0)
  SELECT cr.branch_id, sum(least(cr.hi, spent.v + p_amount) - greatest(cr.hi - cr.amount, spent.v))::bigint
    FROM cr, spent WHERE cr.hi > spent.v AND cr.hi - cr.amount < spent.v + p_amount GROUP BY cr.branch_id ORDER BY cr.branch_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.balance_next_branches(uuid, uuid, bigint) FROM PUBLIC;--> statement-breakpoint

-- Batalkan Penggabungan: the identities and the money in one step (internal; the two commands below).
CREATE FUNCTION public.patient_unmerge_do(p_merge uuid, p_reason text, p_choices jsonb, p_stamp text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.patient_merge_actor();
  m public.patient_merges;
  o jsonb;
  v_items jsonb;
  v_ids uuid[];
  v_moved bigint;
  v_short bigint;
  v_id uuid;
  v_approval uuid;
  b record;
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 10 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_choices) IS DISTINCT FROM 'array' OR jsonb_array_length(p_choices) > 1000
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_choices) x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR x - 'kind' - 'id' <> '{}'::jsonb
                  OR coalesce(x ->> 'kind', '') !~ '^[a-z_]{3,40}$' OR coalesce(x ->> 'id', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: choices' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO m FROM public.patient_merges WHERE tenant_id = a.tenant_id AND id = p_merge FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: merge not found' USING ERRCODE = 'P0002';
  END IF;
  IF m.undone_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_undone' USING ERRCODE = '55000';
  END IF;
  o := public.patient_merge_outcome(m, p_choices);
  IF p_stamp IS NOT NULL AND p_stamp <> o ->> 'stamp' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: money_changed' USING ERRCODE = '55000';
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(i)), '[]'::jsonb) INTO v_items FROM public.patient_merge_items(m, p_choices) i;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_choices) x
              WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) i WHERE (i ->> 'asked')::boolean AND i ->> 'root_kind' = x ->> 'kind' AND i ->> 'root_id' = x ->> 'id')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: choices' USING ERRCODE = '22023';
  END IF;
  UPDATE public.patient_merges SET undone_at = clock_timestamp(), undone_by = a.staff_id, undone_as = a.role, undo_reason = btrim(p_reason)
   WHERE tenant_id = m.tenant_id AND id = m.id;
  PERFORM public.audit_append('settings_change', 'patient', m.survivor_id, 'success', 'patient_unmerged', NULL, m.id);
  PERFORM public.audit_append('settings_change', 'patient', m.merged_id, 'success', 'patient_unmerged', NULL, m.id);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.branch_id, 'PatientUnmerged', 'patient_merge', m.id, jsonb_build_object('merge_id', m.id, 'survivor_id', m.survivor_id, 'merged_id', m.merged_id));

  -- what the officer said, the objects that change patient (instalments follow their package or bill), and the sessions one used of the other
  INSERT INTO public.patient_merge_moves (tenant_id, merge_id, role, object_kind, object_id, amount, moved_by, moved_as)
  SELECT DISTINCT m.tenant_id, m.id, 'source', x ->> 'kind', (x ->> 'id')::uuid, NULL::bigint, a.staff_id, a.role FROM jsonb_array_elements(p_choices) x;
  INSERT INTO public.patient_merge_moves (tenant_id, merge_id, role, object_kind, object_id, amount, moved_by, moved_as)
  SELECT m.tenant_id, m.id, CASE WHEN i ->> 'item' = 'package_session' THEN 'used' ELSE 'moved' END, i ->> 'item', (i ->> 'item_id')::uuid, (i ->> 'amount')::bigint, a.staff_id, a.role
    FROM jsonb_array_elements(v_items) i
   WHERE i ->> 'item' IN ('package','booking_deposit','receivable','refund') AND i ->> 'person' = 'merged' OR i ->> 'item' = 'package_session' AND i ->> 'person' <> i ->> 'owner_person';
  INSERT INTO public.patient_merge_moves (tenant_id, merge_id, role, object_kind, object_id, moved_by, moved_as)
  SELECT s.tenant_id, m.id, 'moved', 'instalment_schedule', s.id, a.staff_id, a.role FROM public.instalment_schedules s
   WHERE s.tenant_id = m.tenant_id AND s.patient_id = m.survivor_id AND EXISTS (SELECT 1 FROM public.patient_merge_moves mv WHERE mv.tenant_id = m.tenant_id AND mv.merge_id = m.id AND mv.role = 'moved'
         AND (mv.object_kind = 'package' AND mv.object_id = s.package_id OR mv.object_kind = 'receivable' AND mv.object_id = s.receivable_id));
  SELECT array_agg(mv.object_id) INTO v_ids FROM public.patient_merge_moves mv WHERE mv.tenant_id = m.tenant_id AND mv.merge_id = m.id AND mv.role = 'moved';
  UPDATE public.packages SET patient_id = m.merged_id WHERE tenant_id = m.tenant_id AND id = ANY (v_ids);
  UPDATE public.booking_deposits SET patient_id = m.merged_id WHERE tenant_id = m.tenant_id AND id = ANY (v_ids);
  UPDATE public.receivables SET patient_id = m.merged_id WHERE tenant_id = m.tenant_id AND id = ANY (v_ids);
  UPDATE public.refunds SET patient_id = m.merged_id WHERE tenant_id = m.tenant_id AND id = ANY (v_ids);
  UPDATE public.instalment_schedules SET patient_id = m.merged_id WHERE tenant_id = m.tenant_id AND id = ANY (v_ids);

  v_moved := (o ->> 'moved')::bigint;
  IF v_moved > 0 THEN
    FOR b IN SELECT n.* FROM public.balance_next_branches(m.tenant_id, m.survivor_id, v_moved) n LOOP
      PERFORM public.balance_post(m.tenant_id, m.survivor_id, b.branch_id, 'merge_undo_out', -b.amount, jsonb_build_object('source_kind', 'patient_merge', 'source_id', m.id),
                                  'merge_out:' || m.id::text || ':' || b.branch_id::text, a.staff_id, a.role);
      PERFORM public.balance_post(m.tenant_id, m.merged_id, b.branch_id, 'merge_undo_in', b.amount, jsonb_build_object('source_kind', 'patient_merge', 'source_id', m.id),
                                  'merge_in:' || m.id::text || ':' || b.branch_id::text, a.staff_id, a.role);
    END LOOP;
  END IF;
  IF v_moved > 0 OR v_ids IS NOT NULL THEN
    PERFORM public.audit_append('money_correction', 'patient', m.merged_id, 'success', 'patient_unmerge_money', NULL, m.id);
  END IF;
  v_short := (o ->> 'short')::bigint;
  IF v_short > 0 THEN
    v_id := public.uuid_generate_v7();
    v_approval := public.approval_request('merge_shortage', 'patient_merge_shortage', v_id, btrim(p_reason), a.branch_id, v_short);
    INSERT INTO public.patient_merge_shortages (id, tenant_id, branch_id, merge_id, patient_id, amount, approval_id)
    VALUES (v_id, m.tenant_id, a.branch_id, m.id, CASE WHEN o ->> 'short_person' = 'merged' THEN m.merged_id ELSE m.survivor_id END, v_short, v_approval);
  END IF;
  RETURN jsonb_build_object('merge_id', m.id, 'moved', v_moved, 'short', v_short);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_unmerge_do(uuid, text, jsonb, text) FROM PUBLIC;--> statement-breakpoint
-- patient_unmerge (from 0067): the same command, now with the money; what nobody can tell stays with the kept data
CREATE OR REPLACE FUNCTION public.patient_unmerge(p_merge uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.patient_unmerge_do(p_merge, p_reason, '[]'::jsonb, NULL);
END
$$;--> statement-breakpoint
-- With what the officer said (p_choices: [{kind, id}] that belong to the second person) about exactly what the page showed (p_stamp).
CREATE FUNCTION public.patient_unmerge_money(p_merge uuid, p_reason text, p_choices jsonb, p_stamp text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF coalesce(p_stamp, '') !~ '^[0-9a-f]{32}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: stamp' USING ERRCODE = '22023';
  END IF;
  RETURN public.patient_unmerge_do(p_merge, p_reason, p_choices, p_stamp);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_unmerge_money(uuid, text, jsonb, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_unmerge_money(uuid, text, jsonb, text) TO clinic_app;--> statement-breakpoint

-- The page of one merge (records officer): what would happen with these answers, or what happened. Amounts and dates, no treatment names.
CREATE FUNCTION public.patient_unmerge_view(p_merge uuid, p_choices jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.patient_merge_actor();
  m public.patient_merges;
  r jsonb;
BEGIN
  SELECT * INTO m FROM public.patient_merges WHERE tenant_id = a.tenant_id AND id = p_merge;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: merge not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p_choices) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: choices' USING ERRCODE = '22023';
  END IF;
  r := jsonb_build_object('id', m.id, 'merged_at', m.merged_at, 'undone_at', m.undone_at,
    'survivor', (SELECT jsonb_build_object('id', p.id, 'name', p.full_name, 'mrn', p.mrn) FROM public.patients p WHERE p.tenant_id = m.tenant_id AND p.id = m.survivor_id),
    'merged', (SELECT jsonb_build_object('id', p.id, 'name', p.full_name, 'mrn', p.mrn) FROM public.patients p WHERE p.tenant_id = m.tenant_id AND p.id = m.merged_id),
    -- visits opened on the kept data while merged stay there: a doctor corrects the medical record
    'visits', (SELECT count(*) FROM public.visits v WHERE v.tenant_id = m.tenant_id AND v.patient_id = m.survivor_id AND v.created_at > m.merged_at AND (m.undone_at IS NULL OR v.created_at < m.undone_at)));
  IF m.undone_at IS NOT NULL THEN
    RETURN r || jsonb_build_object(
      'moved', coalesce((SELECT sum(b.amount) FROM public.balance_entries b WHERE b.tenant_id = m.tenant_id AND b.kind = 'merge_undo_in' AND b.source_kind = 'patient_merge' AND b.source_id = m.id), 0),
      'counts', coalesce((SELECT jsonb_object_agg(q.k, q.n) FROM (SELECT mv.object_kind AS k, count(*) AS n FROM public.patient_merge_moves mv
                           WHERE mv.tenant_id = m.tenant_id AND mv.merge_id = m.id AND mv.role = 'moved' GROUP BY 1) q), '{}'::jsonb),
      'shortage', (SELECT jsonb_build_object('person', CASE WHEN s.patient_id = m.merged_id THEN 'merged' ELSE 'survivor' END, 'amount', s.amount, 'state', s.state)
                     FROM public.patient_merge_shortages s WHERE s.tenant_id = m.tenant_id AND s.merge_id = m.id));
  END IF;
  RETURN r || jsonb_build_object('outcome', public.patient_merge_outcome(m, p_choices),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', q.root_kind, 'id', q.root_id, 'day', q.root_day, 'branch', br.name, 'timezone', br.timezone, 'person', q.person, 'asked', q.asked, 'items', q.items)
                                       ORDER BY q.root_day, q.root_id)
                        FROM (SELECT i.root_kind, i.root_id, i.root_day, i.root_branch, i.person, i.asked,
                                     jsonb_agg(jsonb_build_object('item', i.item, 'kind', i.kind, 'amount', i.amount) ORDER BY i.item, i.seq, i.item_id) AS items
                                FROM public.patient_merge_items(m, p_choices) i WHERE i.root_id IS NOT NULL GROUP BY 1, 2, 3, 4, 5, 6) q
                        LEFT JOIN public.branches br ON br.tenant_id = m.tenant_id AND br.id = q.root_branch), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_unmerge_view(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_unmerge_view(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- Before a merge: whether the data that would be folded away has a running package (a warning), or a balance or open bill (patient_merges_balance_guard refuses).
CREATE FUNCTION public.patient_merge_check(p_survivor uuid, p_merged uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.patient_merge_actor();
BEGIN
  IF p_survivor IS NOT DISTINCT FROM p_merged OR (SELECT count(*) FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id IN (p_survivor, p_merged)) <> 2 THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'packages', (SELECT count(*) FROM public.packages p WHERE p.tenant_id = a.tenant_id AND p.patient_id = p_merged AND p.state = 'active'),
    'balance', EXISTS (SELECT 1 FROM public.balance_accounts b WHERE b.tenant_id = a.tenant_id AND b.patient_id = p_merged AND b.balance > 0),
    'receivable', EXISTS (SELECT 1 FROM public.receivables r WHERE r.tenant_id = a.tenant_id AND r.patient_id = p_merged AND r.state = 'open'));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_merge_check(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_merge_check(uuid, uuid) TO clinic_app;--> statement-breakpoint

-- The owner decided the shortage. Approved: the whole amount goes into the balance of the wronged patient, paid by the clinic.
CREATE FUNCTION public.patient_merge_shortage_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  s public.patient_merge_shortages;
  e public.balance_entries;
  v_entry uuid;
BEGIN
  IF NEW.type <> 'merge_shortage' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO s FROM public.patient_merge_shortages x WHERE x.tenant_id = NEW.tenant_id AND x.approval_id = NEW.id AND x.state = 'open' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF NEW.state = 'cancelled' OR NEW.decided_as IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner decides a merge shortage' USING ERRCODE = '42501';
  END IF;
  IF NEW.state = 'approved' THEN
    v_entry := public.balance_post(s.tenant_id, s.patient_id, s.branch_id, 'merge_restore', s.amount,
      jsonb_build_object('source_kind', 'patient_merge_shortage', 'source_id', s.id), 'merge_restore:' || s.id::text, NEW.decided_by, NEW.decided_as);
    SELECT * INTO e FROM public.balance_entries x WHERE x.tenant_id = s.tenant_id AND x.id = v_entry;
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (s.tenant_id, s.branch_id, 'BalanceMoved', 'balance_entry', e.id, NEW.decided_by, NEW.decided_as,
            jsonb_build_object('entry_id', e.id, 'account_id', e.account_id, 'patient_id', s.patient_id, 'kind', e.kind, 'source_kind', e.source_kind, 'source_id', s.id));
    PERFORM public.audit_append('money_correction', 'patient', s.patient_id, 'success', 'merge_shortage_restored', NULL, s.merge_id);
  ELSE
    PERFORM public.audit_append('money_correction', 'patient', s.patient_id, 'success', 'merge_shortage_refused', NULL, s.merge_id);
  END IF;
  UPDATE public.patient_merge_shortages SET state = CASE WHEN NEW.state = 'approved' THEN 'restored' ELSE 'refused' END, balance_entry_id = e.id, decided_at = clock_timestamp()
   WHERE tenant_id = s.tenant_id AND id = s.id;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_merge_shortage_sync() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER approvals_merge_shortage_sync AFTER UPDATE OF state ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.patient_merge_shortage_sync();--> statement-breakpoint
ALTER TABLE public.approvals ENABLE ALWAYS TRIGGER approvals_merge_shortage_sync;--> statement-breakpoint
-- packages_guard (from 0220)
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
-- booking_deposits_guard (from 0188)
CREATE OR REPLACE FUNCTION public.booking_deposits_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
$function$;--> statement-breakpoint
-- receivables_guard (from 0141)
CREATE OR REPLACE FUNCTION public.receivables_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'receivables are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'open' OR NEW.collected_amount <> 0 OR NEW.written_off_amount <> 0 OR NEW.write_off_approval_id IS NOT NULL THEN
      RAISE EXCEPTION 'a receivable opens with nothing collected' USING ERRCODE = '42501';
    END IF;
    IF NEW.is_opening AND (NEW.opening_batch_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.import_batches b WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.opening_batch_id AND b.state = 'applying'
    )) THEN
      RAISE EXCEPTION 'an opening receivable requires an applying import batch' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- P19: a merge undo gives it back to the second person, exactly as patient_merge_moves says
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id AND public.patient_merge_moved('receivable', to_jsonb(OLD), to_jsonb(NEW)) THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.patient_id, NEW.visit_id, NEW.amount, NEW.command_key, NEW.created_by, NEW.created_as, NEW.created_at, NEW.is_opening, NEW.opening_batch_id)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.patient_id, OLD.visit_id, OLD.amount, OLD.command_key, OLD.created_by, OLD.created_as, OLD.created_at, OLD.is_opening, OLD.opening_batch_id)
     OR OLD.state <> 'open' OR NEW.collected_amount < OLD.collected_amount OR OLD.written_off_amount <> 0 AND NEW.written_off_amount <> OLD.written_off_amount
     OR NEW.write_off_approval_id IS NOT NULL AND OLD.write_off_approval_id IS NOT NULL AND NEW.write_off_approval_id <> OLD.write_off_approval_id THEN
    RAISE EXCEPTION 'a receivable is only collected or written off' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- instalment_schedules_guard (from 0099)
CREATE OR REPLACE FUNCTION public.instalment_schedules_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'instalment schedules are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'active' OR NEW.version <> 1 + coalesce((SELECT max(x.version) FROM public.instalment_schedules x WHERE x.tenant_id = NEW.tenant_id
         AND (NEW.package_id IS NOT NULL AND x.package_id = NEW.package_id OR NEW.receivable_id IS NOT NULL AND x.receivable_id = NEW.receivable_id)), 0) THEN
      RAISE EXCEPTION 'a schedule opens active as the next version of its target' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- P19: a merge undo gives it back to the second person, exactly as patient_merge_moves says
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id AND public.patient_merge_moved('instalment_schedule', to_jsonb(OLD), to_jsonb(NEW)) THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.patient_id, NEW.package_id, NEW.receivable_id, NEW.version, NEW.base_paid, NEW.command_key,
      NEW.created_by, NEW.created_as, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.patient_id, OLD.package_id, OLD.receivable_id, OLD.version, OLD.base_paid, OLD.command_key,
      OLD.created_by, OLD.created_as, OLD.created_at)
     OR NOT (OLD.state = 'active' AND NEW.state = 'cancelled') THEN
    RAISE EXCEPTION 'a schedule keeps its terms; it is cancelled once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- refunds_guard (from 0249)
CREATE OR REPLACE FUNCTION public.refunds_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'refunds are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT (NEW.approval_id IS NULL AND NEW.destination = 'balance' AND NEW.state = 'paid' OR NEW.approval_id IS NOT NULL AND NEW.state = 'requested')
       OR NEW.kind = 'balance' AND NOT EXISTS (SELECT 1 FROM public.balance_accounts ba WHERE ba.tenant_id = NEW.tenant_id AND ba.patient_id = NEW.patient_id)
       OR NEW.kind IS DISTINCT FROM 'balance' AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                       WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.invoice_line_id AND i.id = NEW.invoice_id AND i.branch_id = NEW.branch_id
                         AND i.state = 'issued' AND NOT i.consultation AND public.patient_canonical(i.tenant_id, i.patient_id) = NEW.patient_id)
       OR NEW.approval_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = NEW.tenant_id AND ap.id = NEW.approval_id
                                                    AND ap.type = 'refund_exception' AND ap.subject_kind = 'refund' AND ap.subject_id = NEW.id
                                                    AND ap.state = 'pending' AND ap.amount_rupiah = NEW.amount) THEN
      RAISE EXCEPTION 'a refund is taken from its issued line, with its own approval when in cash' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- P19: a merge undo gives it back to the second person, exactly as patient_merge_moves says
  IF NEW.patient_id IS DISTINCT FROM OLD.patient_id AND public.patient_merge_moved('refund', to_jsonb(OLD), to_jsonb(NEW)) THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.patient_id, NEW.invoice_id, NEW.invoice_line_id, NEW.amount, NEW.destination,
      NEW.returned_quantity, NEW.reason, NEW.approval_id, NEW.requested_by, NEW.requested_as, NEW.requested_at, NEW.command_key, NEW.cause, NEW.kind, NEW.complaint_id, NEW.patient_agreed, NEW.goods_left)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.patient_id, OLD.invoice_id, OLD.invoice_line_id, OLD.amount, OLD.destination,
      OLD.returned_quantity, OLD.reason, OLD.approval_id, OLD.requested_by, OLD.requested_as, OLD.requested_at, OLD.command_key, OLD.cause, OLD.kind, OLD.complaint_id, OLD.patient_agreed, OLD.goods_left)
     -- 0188: delivered is read again when the refund is paid (the treatment may have been performed while it waited): false to true, once.
     OR NEW.delivered IS DISTINCT FROM OLD.delivered AND NOT (NEW.delivered AND OLD.state IN ('requested','approved') AND NEW.state = 'paid')
     OR NOT (OLD.state = 'requested' AND (NEW.state IN ('approved','failed') OR NEW.state = 'paid' AND NEW.destination = 'balance') -- approved to balance: settled at once
             OR OLD.state = 'approved' AND NEW.state IN ('paid','failed'))
     OR NEW.state <> 'paid' AND (NEW.balance_entry_id, NEW.cash_entry_id, NEW.paid_by, NEW.pay_key) IS DISTINCT FROM (OLD.balance_entry_id, OLD.cash_entry_id, OLD.paid_by, OLD.pay_key) THEN
    RAISE EXCEPTION 'a cash refund moves requested, approved, paid or failed once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
-- approval_subject (from 0250)
CREATE OR REPLACE FUNCTION public.approval_subject(p_approval uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
        LEFT JOIN LATERAL public.refund_legs(r.tenant_id, r.patient_id, r.invoice_line_id, r.amount, r.cause) g ON r.state IN ('requested','approved') AND r.destination = 'cash' AND r.cause IS NOT NULL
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
    WHEN 'payout_batch' THEN
      SELECT jsonb_build_object('batch_id', b.id, 'period', b.period_key, 'recipients', count(l.id), 'gross', coalesce(sum(l.gross), 0),
               'adjustments', coalesce(sum(l.adjustments), 0), 'net', coalesce(sum(l.net_payable), 0),
               'previous', (SELECT jsonb_build_object('period', p.period_key, 'net', (SELECT coalesce(sum(pl.net_payable), 0) FROM public.payout_batch_lines pl WHERE pl.tenant_id = p.tenant_id AND pl.batch_id = p.id))
                              FROM public.payout_batches p WHERE p.tenant_id = b.tenant_id AND p.period_key < b.period_key AND p.state IN ('approved','paid')
                             ORDER BY p.period_key DESC LIMIT 1))
        INTO v FROM public.payout_batches b LEFT JOIN public.payout_batch_lines l ON l.tenant_id = b.tenant_id AND l.batch_id = b.id
       WHERE b.tenant_id = ap.tenant_id AND b.id = ap.subject_id GROUP BY b.tenant_id, b.id, b.period_key;
    WHEN 'commission_sale_attribution' THEN
      SELECT jsonb_build_object('invoice_id', i.id, 'number', i.number, 'closing', cn.display_name, 'guiding', gn.display_name, 'closing_before', co.display_name, 'guiding_before', go.display_name)
        INTO v FROM public.commission_sale_attributions n JOIN public.invoices i ON i.tenant_id = n.tenant_id AND i.id = n.invoice_id
        LEFT JOIN LATERAL (SELECT * FROM public.commission_sale_attributions o WHERE o.tenant_id = n.tenant_id AND o.invoice_id = n.invoice_id AND o.id <> n.id
                              AND (n.state = 'pending_approval' AND o.state = 'active' OR n.state <> 'pending_approval' AND o.state IN ('active','superseded') AND o.attributed_at < n.attributed_at)
                            ORDER BY o.attributed_at DESC, o.id DESC LIMIT 1) o ON true
        LEFT JOIN public.staff cn ON cn.tenant_id = n.tenant_id AND cn.id = n.closing_bc_staff_id LEFT JOIN public.staff gn ON gn.tenant_id = n.tenant_id AND gn.id = n.guiding_bc_staff_id
        LEFT JOIN public.staff co ON co.tenant_id = n.tenant_id AND co.id = o.closing_bc_staff_id LEFT JOIN public.staff go ON go.tenant_id = n.tenant_id AND go.id = o.guiding_bc_staff_id
       WHERE n.tenant_id = ap.tenant_id AND n.id = ap.subject_id AND n.approval_id = ap.id;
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
    ELSE
      RETURN NULL;
  END CASE;
  RETURN v || jsonb_build_object('kind', ap.subject_kind);
END
$$;--> statement-breakpoint
-- ledger_rule_balance_moved (from 0211)
CREATE OR REPLACE FUNCTION public.ledger_rule_balance_moved(p_tenant uuid, p_entry uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b public.balance_entries;
  v_src text;
  v_vat bigint := 0;
  v_rev text;
  r public.refunds;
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
-- package_session_reversal_block (from 0222)
CREATE OR REPLACE FUNCTION public.package_session_reversal_block(s public.package_sessions) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN s.state <> 'redeemed' THEN 'not_counted' 
    -- P19: its value is already settled with the owner after a merge was undone; never given back twice
    WHEN EXISTS (SELECT 1 FROM public.patient_merge_moves mv JOIN public.patient_merge_shortages h ON h.tenant_id = mv.tenant_id AND h.merge_id = mv.merge_id
                  WHERE mv.tenant_id = s.tenant_id AND mv.role = 'used' AND mv.object_kind = 'package_session' AND mv.object_id = s.id AND h.state <> 'refused') THEN 'merge_settled'
    WHEN s.vat_amount > 0 OR s.vat_recognised_amount > 0 THEN 'taxed'
    WHEN EXISTS (SELECT 1 FROM public.package_substitutions u JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.substitution_id = u.id
                   JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
                  WHERE u.tenant_id = s.tenant_id AND u.session_id = s.id) THEN 'difference' END
$$;
