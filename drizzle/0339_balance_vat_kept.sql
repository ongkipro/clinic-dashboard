-- 0339_balance_vat_kept: q-tax
-- T8 (DECIDED-q-tax.md): at a PKP the VAT of value that moves to the patient's balance stays paid. The move itself still lowers the VAT of what was not
-- delivered (nothing of that is changed); the same day the VAT is put back on the balance (+V), leaves it when that part pays for something taxed (the new
-- bill carries its own VAT), and lowers what is owed only when money is really paid out. Used for something exempt: nothing is lowered; finance decides.
-- - balance_vat_moves: append-only lots per balance entry (value and VAT). Taken first by a taxed payment; an exempt payment and a refund take the part
--   without VAT first (a refund first takes the entry it refunds).
-- - balance_vat_track: a deferred constraint trigger on balance_entries (sees the whole command, whatever writer made the entry), so no writer changes.
-- - gate balance_vat_kept (obligation balance_vat_rule, tax): in force from the day a person of the clinic switches it on; earlier entries stay as they were.
--   Closed again: no new VAT is kept, what was kept is still released.
-- - ledger: account vat_paid_balance; event BalanceVatMoved; map version draft-12. Expand only. REVIEW_REQUIRED (R3, money).
CREATE TABLE "balance_vat_moves" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
	"account_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"lot_id" uuid NOT NULL,
	"entry_id" uuid,
	"settles_id" uuid,
	"kind" text NOT NULL,
	"value" bigint NOT NULL,
	"vat" bigint NOT NULL,
	"reason" text,
	"decided_by" uuid,
	"decided_as" text,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "balance_vat_moves_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "balance_vat_moves_settles_key" UNIQUE("tenant_id","settles_id"),
	CONSTRAINT "balance_vat_moves_check" CHECK (case when "balance_vat_moves"."kind" in ('held','moved_in') then "balance_vat_moves"."value" > 0 and "balance_vat_moves"."vat" between 1 and "balance_vat_moves"."value"
      when "balance_vat_moves"."kind" in ('used','refunded','undone','exempt','moved_out') then "balance_vat_moves"."value" < 0 and "balance_vat_moves"."vat" between "balance_vat_moves"."value" and 0
      when "balance_vat_moves"."kind" in ('lowered','cost') then "balance_vat_moves"."value" = 0 and "balance_vat_moves"."vat" < 0 else false end
      and case when "balance_vat_moves"."kind" in ('lowered','cost') then num_nonnulls("balance_vat_moves"."settles_id", "balance_vat_moves"."decided_by", "balance_vat_moves"."reason") = 3 and "balance_vat_moves"."entry_id" is null
      and "balance_vat_moves"."decided_as" in ('owner','finance') and length("balance_vat_moves"."reason") between 3 and 300
      else num_nonnulls("balance_vat_moves"."settles_id", "balance_vat_moves"."decided_by", "balance_vat_moves"."decided_as", "balance_vat_moves"."reason") = 0 and "balance_vat_moves"."entry_id" is not null end)
);--> statement-breakpoint
ALTER TABLE "balance_vat_moves" ADD CONSTRAINT "balance_vat_moves_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_vat_moves" ADD CONSTRAINT "balance_vat_moves_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_vat_moves" ADD CONSTRAINT "balance_vat_moves_account_fk" FOREIGN KEY ("tenant_id","account_id") REFERENCES "public"."balance_accounts"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_vat_moves" ADD CONSTRAINT "balance_vat_moves_lot_fk" FOREIGN KEY ("tenant_id","lot_id") REFERENCES "public"."balance_entries"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_vat_moves" ADD CONSTRAINT "balance_vat_moves_entry_fk" FOREIGN KEY ("tenant_id","entry_id") REFERENCES "public"."balance_entries"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_vat_moves" ADD CONSTRAINT "balance_vat_moves_settles_fk" FOREIGN KEY ("tenant_id","settles_id") REFERENCES "public"."balance_vat_moves"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "balance_vat_moves" ADD CONSTRAINT "balance_vat_moves_by_fk" FOREIGN KEY ("tenant_id","decided_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "balance_vat_moves_account_idx" ON "balance_vat_moves" USING btree ("tenant_id","account_id","seq");--> statement-breakpoint
CREATE INDEX "balance_vat_moves_entry_idx" ON "balance_vat_moves" USING btree ("tenant_id","entry_id");--> statement-breakpoint
CREATE INDEX "balance_vat_moves_pending_idx" ON "balance_vat_moves" USING btree ("tenant_id","seq") WHERE "balance_vat_moves"."kind" = 'exempt';--> statement-breakpoint
ALTER TABLE "vat_events" DROP CONSTRAINT "vat_events_check";--> statement-breakpoint
ALTER TABLE "vat_events" ADD CONSTRAINT "vat_events_check" CHECK ("vat_events"."delta" <> 0 and "vat_events"."object_kind" in ('line','package','session','deposit','balance')
      and "vat_events"."cause" in ('session_delivery','receivable_convert','interrupted','package_close_line','package_close_package','package_sync_reversal','deposit_apply','session_attribution','line_delivery','line_void','deposit_correction','balance_vat'));--> statement-breakpoint
ALTER TABLE public.balance_vat_moves ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY balance_vat_moves_read ON public.balance_vat_moves FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.balance_readable(tenant_id));--> statement-breakpoint
CREATE POLICY balance_vat_moves_operator_read ON public.balance_vat_moves FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.balance_vat_moves', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.balance_vat_moves TO clinic_app, clinic_operator;--> statement-breakpoint
CREATE TRIGGER balance_vat_moves_no_truncate BEFORE TRUNCATE ON public.balance_vat_moves FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.balance_vat_moves ENABLE ALWAYS TRIGGER balance_vat_moves_no_truncate;--> statement-breakpoint
CREATE TRIGGER balance_vat_moves_append_only BEFORE UPDATE OR DELETE ON public.balance_vat_moves FOR EACH ROW EXECUTE FUNCTION public.subledger_append_only();--> statement-breakpoint
ALTER TABLE public.balance_vat_moves ENABLE ALWAYS TRIGGER balance_vat_moves_append_only;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.balance_vat_moves', 'tenant-ledger', 'accounting', '{owner,finance,auditor,manager,fo_cashier}', 'balance_vat_track and balance_vat_decide (0339)', 'the branch where the value moved to the balance');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.balance_vat_moves', 'money_total');--> statement-breakpoint
INSERT INTO public.compliance_obligations (key, scope, label, area, config_kind, valid_months) VALUES
  ('balance_vat_rule', 'tenant', 'PPN atas nilai yang pindah ke saldo pasien', 'tax', NULL, 12);--> statement-breakpoint
INSERT INTO public.feature_gates (key, obligation_key) VALUES ('balance_vat_kept', 'balance_vat_rule');--> statement-breakpoint
INSERT INTO public.compliance_proposals (obligation_key, version, title, researched_on, body) VALUES
  ('balance_vat_rule', 1, 'PPN atas nilai yang pindah ke saldo pasien', '2026-12-24', '{"rule": ["Nilai paket, layanan, atau DP yang pindah ke saldo pasien bukan pengembalian uang. Klinik masih berutang layanan, jadi PPN yang sudah dilaporkan tidak diturunkan.", "Bagian saldo itu ditandai \"PPN sudah dibayar\". Saat dipakai untuk layanan atau produk yang kena PPN, bagian ini dipakai lebih dulu dan pasien tidak membayar PPN dua kali.", "PPN turun hanya saat uang benar-benar dibayarkan ke pasien.", "Bila dipakai untuk layanan yang dibebaskan dari PPN, tidak ada yang diturunkan otomatis. Finance memutuskan satu per satu."], "effect": ["Berlaku untuk nilai yang pindah ke saldo sejak usulan ini diaktifkan. Yang sebelumnya tetap seperti tercatat.", "Buku mencatat PPN itu di akun PPN dibayar atas saldo pasien sampai saldonya dipakai atau dibayarkan.", "Pajak menampilkan sisa PPN pada saldo dan daftar yang menunggu keputusan Finance."], "duties": ["Memutuskan daftar pemakaian untuk layanan bebas PPN di Pajak: turunkan lewat pembetulan SPT, atau catat sebagai biaya.", "Menyimpan bukti pembayaran ke pasien bila saldo dikembalikan sebagai uang.", "Klinik yang bukan PKP tidak perlu mengaktifkan ini."], "sources": ["UU PPN Pasal 5A ayat (2) dan Pasal 11 ayat (2) dalam UU 42/2009, dibaca", "PMK 81/2024 Pasal 286 sampai 290, terutama 289 ayat (5): tanpa nota pembatalan, pembatalan dianggap tidak ada. Berlaku untuk faktur biasa, dibaca", "PER-11/PJ/2025 Pasal 53 ayat (3), pedagang eceran, dibaca"], "confidence": "Sedang. Tidak ada aturan yang menyebut saldo pasien klinik secara langsung. Ini pilihan yang paling aman bagi klinik, dengan akibat PPN dibayar lebih awal.", "change": "Cabut persetujuan ini untuk berhenti menahan PPN pada nilai baru. PPN yang sudah tertahan tetap keluar saat saldonya dipakai atau dibayarkan."}');--> statement-breakpoint
-- Whether the clinic keeps the VAT now. By tenant, not by session: the trigger also runs for the package expiry worker.
CREATE FUNCTION public.balance_vat_on(p_tenant uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.evidence_items i WHERE i.tenant_id = p_tenant AND i.obligation_key = 'balance_vat_rule' AND public.evidence_item_open(i.id))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.balance_vat_on(uuid) FROM PUBLIC;--> statement-breakpoint
-- One movement of a lot. The VAT owed changes with held, used, refunded, undone and lowered; an exempt use waits for finance and a merge taken back only
-- changes whose balance it is.
CREATE FUNCTION public.balance_vat_write(p public.balance_vat_moves) RETURNS uuid
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  m public.balance_vat_moves;
BEGIN
  INSERT INTO public.balance_vat_moves (tenant_id, account_id, branch_id, lot_id, entry_id, settles_id, kind, value, vat, reason, decided_by, decided_as, created_at)
  VALUES (p.tenant_id, p.account_id, p.branch_id, p.lot_id, p.entry_id, p.settles_id, p.kind, p.value, p.vat, p.reason, p.decided_by, p.decided_as, coalesce(p.created_at, clock_timestamp()))
  RETURNING * INTO m;
  IF m.vat <> 0 AND m.kind IN ('held','used','refunded','undone','lowered') THEN
    INSERT INTO public.vat_events (tenant_id, branch_id, object_kind, object_id, delta, effective_at, cause, source_id)
    VALUES (m.tenant_id, m.branch_id, 'balance', m.lot_id, m.vat, m.created_at, 'balance_vat', m.id);
  END IF;
  IF m.vat <> 0 AND m.kind NOT IN ('exempt','moved_out','moved_in') THEN
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (m.tenant_id, m.branch_id, 'BalanceVatMoved', 'balance_vat_move', m.id, jsonb_build_object('move_id', m.id));
  END IF;
  RETURN m.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.balance_vat_write(public.balance_vat_moves) FROM PUBLIC;--> statement-breakpoint
-- What is left of the lots of an account, oldest first; `patient`: whose package, treatment, refund or DP the value came from (a merge taken back gives
-- each person her own).
CREATE FUNCTION public.balance_vat_lots(p_tenant uuid, p_account uuid) RETURNS TABLE(lot_id uuid, branch_id uuid, source_id uuid, patient_id uuid, value bigint, vat bigint, first_seq bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT l.lot_id, l.branch_id, b.source_id,
         coalesce((SELECT x.patient_id FROM public.packages x WHERE b.source_kind = 'package' AND x.tenant_id = p_tenant AND x.id = b.source_id),
                  (SELECT k.patient_id FROM public.package_substitutions x JOIN public.packages k ON k.tenant_id = x.tenant_id AND k.id = x.package_id WHERE b.kind = 'from_substitution' AND x.tenant_id = p_tenant AND x.id = b.source_id),
                  (SELECT v.patient_id FROM public.treatment_executions x JOIN public.visits v ON v.tenant_id = x.tenant_id AND v.id = x.visit_id WHERE b.kind = 'from_interrupted_treatment' AND x.tenant_id = p_tenant AND x.id = b.source_id),
                  (SELECT x.patient_id FROM public.refunds x WHERE b.kind = 'from_refund' AND x.tenant_id = p_tenant AND x.id = b.source_id),
                  (SELECT x.patient_id FROM public.booking_deposits x WHERE b.kind = 'dp_transfer' AND x.tenant_id = p_tenant AND x.id = b.source_id)),
         l.value, l.vat, l.first_seq
    FROM (SELECT m.lot_id, m.branch_id, sum(m.value)::bigint AS value, sum(m.vat)::bigint AS vat, min(m.seq) AS first_seq FROM public.balance_vat_moves m
           WHERE m.tenant_id = p_tenant AND m.account_id = p_account AND m.kind NOT IN ('lowered','cost') GROUP BY m.lot_id, m.branch_id HAVING sum(m.value) > 0) l
    JOIN public.balance_entries b ON b.tenant_id = p_tenant AND b.id = l.lot_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.balance_vat_lots(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- Takes up to p_want from the lots, oldest first; the VAT in proportion, the last rupiah of a lot takes what is left. p_source / p_patient: only the lots of
-- that source or person. Returns the value taken.
CREATE FUNCTION public.balance_vat_take(p_entry public.balance_entries, p_want bigint, p_kind text, p_source uuid, p_patient uuid) RETURNS bigint
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l record;
  m public.balance_vat_moves;
  v_left bigint := greatest(p_want, 0);
  v_take bigint;
BEGIN
  FOR l IN SELECT * FROM public.balance_vat_lots(p_entry.tenant_id, p_entry.account_id) x
            WHERE (p_source IS NULL OR x.source_id = p_source) AND (p_patient IS NULL OR x.patient_id = p_patient) ORDER BY x.first_seq LOOP
    EXIT WHEN v_left = 0;
    v_take := least(l.value, v_left);
    m := NULL;
    m.tenant_id := p_entry.tenant_id; m.account_id := p_entry.account_id; m.branch_id := l.branch_id; m.lot_id := l.lot_id; m.entry_id := p_entry.id; m.kind := p_kind;
    m.value := -v_take; m.vat := CASE WHEN v_take = l.value THEN -l.vat ELSE -((l.vat * v_take) / l.value) END; m.created_at := p_entry.created_at;
    PERFORM public.balance_vat_write(m);
    v_left := v_left - v_take;
  END LOOP;
  RETURN greatest(p_want, 0) - v_left;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.balance_vat_take(public.balance_entries, bigint, text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- How much of a payment from the balance is for something with VAT: the taxed part of each line, debt or DP it paid (a package can hold both kinds).
CREATE FUNCTION public.balance_vat_taxed_part(p_tenant uuid, p_payment uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH x AS (
    SELECT a.amount, l.line_total AS total, l.vat_amount AS vat FROM public.payment_allocations a JOIN public.invoice_lines l ON l.tenant_id = a.tenant_id AND l.id = a.invoice_line_id
     WHERE a.tenant_id = p_tenant AND a.payment_id = p_payment
    UNION ALL
    SELECT a.amount, d.amount, d.vat_amount FROM public.payment_allocations a JOIN public.booking_deposits d ON d.tenant_id = a.tenant_id AND d.id = a.booking_deposit_id
     WHERE a.tenant_id = p_tenant AND a.payment_id = p_payment
    UNION ALL
    SELECT a.amount, r.total, r.vat FROM public.payment_allocations a
      JOIN LATERAL (SELECT sum(l.line_total)::bigint AS total, sum(l.vat_amount)::bigint AS vat FROM public.receivable_lines y JOIN public.invoice_lines l ON l.tenant_id = y.tenant_id AND l.id = y.invoice_line_id
                     WHERE y.tenant_id = a.tenant_id AND y.receivable_id = a.receivable_id) r ON r.total > 0
     WHERE a.tenant_id = p_tenant AND a.payment_id = p_payment)
  SELECT coalesce(sum(CASE WHEN x.total > 0 AND x.vat > 0 THEN x.amount * least(x.total, (x.vat * 111 + 5) / 11) / x.total ELSE 0 END), 0)::bigint FROM x
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.balance_vat_taxed_part(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.balance_vat_track() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b public.balance_entries := NEW;
  m public.balance_vat_moves;
  o record;
  v_vat bigint := 0;
  v_free bigint;
  v_want bigint := -NEW.amount;
  v_taxed bigint;
  v_taken bigint;
BEGIN
  IF b.amount > 0 THEN
    IF b.kind = 'merge_undo_in' THEN -- the lots that left the other balance in the entry before this one
      FOR o IN SELECT x.branch_id, -sum(x.value)::bigint AS value, -sum(x.vat)::bigint AS vat FROM public.balance_vat_moves x JOIN public.balance_entries e ON e.tenant_id = x.tenant_id AND e.id = x.entry_id
                WHERE x.tenant_id = b.tenant_id AND x.kind = 'moved_out' AND e.source_id = b.source_id AND e.branch_id = b.branch_id GROUP BY x.branch_id HAVING sum(x.vat) < 0 LOOP
        m := NULL;
        m.tenant_id := b.tenant_id; m.account_id := b.account_id; m.branch_id := o.branch_id; m.lot_id := b.id; m.entry_id := b.id; m.kind := 'moved_in'; m.value := o.value; m.vat := o.vat;
        m.created_at := b.created_at;
        PERFORM public.balance_vat_write(m);
      END LOOP;
      RETURN NULL;
    END IF;
    -- the VAT the move took back, as the journal reads it (ledger_rule_balance_moved)
    v_vat := CASE
      WHEN b.kind IN ('from_expiry','from_cancel') THEN -coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = b.tenant_id AND v.source_id = b.source_id AND v.cause IN ('package_close_line','package_close_package')), 0)
      WHEN b.kind = 'from_substitution' THEN -coalesce((SELECT sum(v.delta) FROM public.vat_events v JOIN public.package_substitutions u ON u.tenant_id = v.tenant_id AND u.id = b.source_id
                                                       WHERE v.tenant_id = b.tenant_id AND v.object_kind = 'package' AND v.object_id = u.package_id AND v.cause = 'package_sync_reversal' AND v.effective_at = u.decided_at), 0)
      WHEN b.kind = 'from_interrupted_treatment' THEN -coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = b.tenant_id AND v.cause = 'interrupted' AND v.source_id = b.source_id), 0)
      WHEN b.kind = 'from_refund' THEN coalesce((SELECT r.vat_reversed FROM public.refunds r WHERE r.tenant_id = b.tenant_id AND r.id = b.source_id), 0)
      WHEN b.kind = 'dp_transfer' THEN coalesce((SELECT c.vat_amount FROM public.deposit_corrections c WHERE c.tenant_id = b.tenant_id AND c.balance_entry_id = b.id),
                                                (SELECT d.vat_amount FROM public.booking_deposits d WHERE d.tenant_id = b.tenant_id AND d.id = b.source_id AND d.state = 'moved_to_balance'), 0)
      ELSE 0 END;
    IF v_vat <= 0 OR NOT public.balance_vat_on(b.tenant_id) THEN
      RETURN NULL;
    END IF;
    v_vat := least(v_vat, b.amount);
    m.tenant_id := b.tenant_id; m.account_id := b.account_id; m.branch_id := b.branch_id; m.lot_id := b.id; m.entry_id := b.id; m.kind := 'held'; m.vat := v_vat;
    -- the taxed value the VAT belongs to; a remainder of rounding is not a part of its own
    m.value := (v_vat * 111 + 5) / 11;
    m.value := CASE WHEN b.amount - m.value < 12 THEN b.amount ELSE m.value END;
    m.created_at := b.created_at;
    PERFORM public.balance_vat_write(m);
    RETURN NULL;
  END IF;
  v_free := b.balance_after - b.amount - coalesce((SELECT sum(l.value) FROM public.balance_vat_lots(b.tenant_id, b.account_id) l), 0);
  IF v_free = b.balance_after - b.amount THEN
    RETURN NULL; -- no VAT on this balance
  END IF;
  IF b.kind = 'use' THEN
    v_taxed := least(v_want, public.balance_vat_taxed_part(b.tenant_id, b.payment_id));
    v_taken := public.balance_vat_take(b, v_taxed, 'used', NULL, NULL);
    PERFORM public.balance_vat_take(b, v_want - v_taken - v_free, 'exempt', NULL, NULL);
  ELSIF b.kind = 'cash_refund' THEN
    v_taken := public.balance_vat_take(b, v_want, 'refunded', b.source_id, NULL);
    FOR o IN SELECT c.deposit_id FROM public.deposit_claims c WHERE c.tenant_id = b.tenant_id AND c.refund_id = b.source_id LOOP
      v_taken := v_taken + public.balance_vat_take(b, v_want - v_taken, 'refunded', o.deposit_id, NULL);
    END LOOP;
    PERFORM public.balance_vat_take(b, v_want - v_taken - v_free, 'refunded', NULL, NULL);
  ELSIF b.kind = 'dp_correction_undo' THEN -- the DP takes its VAT back
    v_taken := public.balance_vat_take(b, v_want, 'undone', b.source_id, NULL);
    PERFORM public.balance_vat_take(b, v_want - v_taken - v_free, 'undone', NULL, NULL);
  ELSIF b.kind = 'merge_undo_out' THEN
    v_taken := public.balance_vat_take(b, v_want, 'moved_out', NULL, (SELECT x.merged_id FROM public.patient_merges x WHERE x.tenant_id = b.tenant_id AND x.id = b.source_id));
    PERFORM public.balance_vat_take(b, v_want - v_taken - v_free, 'moved_out', NULL, NULL);
  ELSE -- a package given back without VAT, an opening balance taken back
    PERFORM public.balance_vat_take(b, v_want - v_free, 'exempt', NULL, NULL);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.balance_vat_track() FROM PUBLIC;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER balance_entries_vat_track AFTER INSERT ON public.balance_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.balance_vat_track();--> statement-breakpoint
ALTER TABLE public.balance_entries ENABLE ALWAYS TRIGGER balance_entries_vat_track;--> statement-breakpoint
-- Finance decides the VAT of a part that paid for something exempt: lowered (a corrected return) or a cost. Once; the reason stays.
CREATE FUNCTION public.balance_vat_decide(p_move uuid, p_decision text, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['finance','owner']);
  x public.balance_vat_moves;
  m public.balance_vat_moves;
BEGIN
  IF p_decision IS NULL OR p_decision NOT IN ('lowered','cost') OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO x FROM public.balance_vat_moves y WHERE y.tenant_id = a.tenant_id AND y.id = p_move AND y.kind = 'exempt' AND y.vat < 0;
  IF x.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: nothing to decide' USING ERRCODE = 'P0002';
  END IF;
  PERFORM 1 FROM public.balance_accounts y WHERE y.tenant_id = a.tenant_id AND y.id = x.account_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.balance_vat_moves y WHERE y.tenant_id = a.tenant_id AND y.settles_id = x.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_decided' USING ERRCODE = '55000';
  END IF;
  m.tenant_id := x.tenant_id; m.account_id := x.account_id; m.branch_id := x.branch_id; m.lot_id := x.lot_id; m.settles_id := x.id; m.kind := p_decision; m.value := 0; m.vat := x.vat;
  m.reason := btrim(p_reason); m.decided_by := a.staff_id; m.decided_as := a.role;
  m.id := public.balance_vat_write(m);
  PERFORM public.audit_append('money_correction', 'balance_vat_move', x.id, 'success', 'balance_vat_' || p_decision);
  RETURN m.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.balance_vat_decide(uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.balance_vat_decide(uuid, text, text) TO clinic_app;--> statement-breakpoint
-- For the tax page: what is on the balances, and the uses that wait for finance (bill number, never a name or a treatment).
CREATE FUNCTION public.balance_vat_summary() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := public.app_tenant_id();
BEGIN
  IF NOT public.subledger_readable(v_tenant) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read tax' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT jsonb_build_object('on', public.balance_vat_on(v_tenant), 'can_decide', public.app_role_in(ARRAY['owner','finance']),
    'value', coalesce(sum(m.value), 0), 'vat', coalesce(sum(m.vat), 0),
    'pending', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'at', p.created_at, 'branch', b.name, 'value', -p.value, 'vat', -p.vat, 'bill', i.number, 'kind', e.kind) ORDER BY p.seq)
       FROM public.balance_vat_moves p JOIN public.branches b ON b.tenant_id = p.tenant_id AND b.id = p.branch_id JOIN public.balance_entries e ON e.tenant_id = p.tenant_id AND e.id = p.entry_id
       LEFT JOIN public.payments y ON y.tenant_id = e.tenant_id AND y.id = e.payment_id LEFT JOIN public.invoices i ON i.tenant_id = y.tenant_id AND i.id = y.invoice_id
      WHERE p.tenant_id = v_tenant AND p.kind = 'exempt' AND p.vat < 0 AND NOT EXISTS (SELECT 1 FROM public.balance_vat_moves s WHERE s.tenant_id = p.tenant_id AND s.settles_id = p.id)), '[]'::jsonb),
    'decided', coalesce((SELECT jsonb_agg(d.j) FROM (SELECT jsonb_build_object('id', s.id, 'at', s.created_at, 'decision', s.kind, 'vat', -s.vat, 'reason', s.reason, 'by', f.display_name) AS j
       FROM public.balance_vat_moves s JOIN public.staff f ON f.tenant_id = s.tenant_id AND f.id = s.decided_by WHERE s.tenant_id = v_tenant AND s.kind IN ('lowered','cost') ORDER BY s.seq DESC LIMIT 20) d), '[]'::jsonb))
    FROM public.balance_vat_moves m WHERE m.tenant_id = v_tenant AND m.kind NOT IN ('lowered','cost'));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.balance_vat_summary() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.balance_vat_summary() TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.ledger_rule_balance_vat(p_tenant uuid, p_move uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  m public.balance_vat_moves;
BEGIN
  SELECT * INTO m FROM public.balance_vat_moves x WHERE x.tenant_id = p_tenant AND x.id = p_move;
  IF m.id IS NULL OR m.vat = 0 OR m.kind IN ('exempt','moved_out','moved_in') THEN
    RETURN NULL;
  END IF;
  RETURN public.ledger_post(p_tenant, 'auto', 'balance_vat:' || m.id, 'BalanceVatMoved', 'balance_vat_move', m.id, p_event, public.tax_local_date(p_tenant, m.created_at, m.branch_id),
    CASE WHEN m.kind = 'held' THEN jsonb_build_array(public.jl('vat_paid_balance', m.branch_id, m.vat, 0), public.jl('vat_payable', m.branch_id, 0, m.vat))
         ELSE jsonb_build_array(public.jl(CASE WHEN m.kind = 'cost' THEN 'branch_expense' ELSE 'vat_payable' END, m.branch_id, -m.vat, 0), public.jl('vat_paid_balance', m.branch_id, 0, -m.vat)) END,
    NULL, NULL, NULL);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_balance_vat(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- ledger_post_event (from 0273): one event more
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
    WHEN 'TreatmentFinished' THEN public.ledger_rule_treatment_finished(e.tenant_id, (p ->> 'execution_id')::uuid, e.id)
    WHEN 'SessionRedeemed' THEN public.ledger_rule_session_redeemed(e.tenant_id, (p ->> 'session_id')::uuid, e.id)
    WHEN 'ConsultationFeeCharged' THEN public.ledger_rule_consultation_charged(e.tenant_id, (p ->> 'invoice_line_id')::uuid, e.id)
    WHEN 'MedicationDispensed' THEN public.ledger_rule_product_handed(e.tenant_id, (p ->> 'dispensing_id')::uuid, e.id) -- P03
    WHEN 'MedicineCompounded' THEN public.ledger_rule_stock(e.tenant_id, 'compounding', (p ->> 'compounding_id')::uuid, 'consume', e.id) -- 0253 (P17)
    WHEN 'StockSampled' THEN public.ledger_rule_stock(e.tenant_id, 'stock_sample', (p ->> 'sample_id')::uuid, 'waste', e.id) -- P03 (0233)
    WHEN 'ProductHandedOver' THEN public.ledger_rule_product_handed(e.tenant_id, (p ->> 'dispensing_id')::uuid, e.id)
    WHEN 'BalanceToppedUp' THEN public.ledger_rule_balance_topped_up(e.tenant_id, (p ->> 'entry_id')::uuid, e.id)
    WHEN 'BalanceMoved' THEN public.ledger_rule_balance_moved(e.tenant_id, (p ->> 'entry_id')::uuid, e.id)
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
    WHEN 'CommissionPaid' THEN public.ledger_rule_commission(e.tenant_id, 'paid', (p ->> 'batch_id')::uuid, e.id)
    WHEN 'StockTransferred' THEN public.ledger_rule_stock_transferred(e.tenant_id, (p ->> 'transfer_id')::uuid, p ->> 'state', e.id)
    WHEN 'GoodsReceived' THEN public.ledger_rule_goods_received(e.tenant_id, (p ->> 'receipt_id')::uuid, e.id)
    WHEN 'GoodsReceiptReversed' THEN public.ledger_rule_goods_receipt_reversed(e.tenant_id, (p ->> 'receipt_id')::uuid, e.id) -- N09 (0234)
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
-- subledger_movements (from 0336): the VAT kept on a balance belongs to no liability (the balance is carried gross)
CREATE OR REPLACE FUNCTION public.subledger_movements(p_tenant uuid, p_ledgers text[] DEFAULT NULL::text[])
 RETURNS TABLE(ledger text, term text, day date, at timestamp with time zone, branch_id uuid, dim text, amount bigint, source_kind text, source_id uuid, object_kind text, object_id uuid, incomplete boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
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
  -- P11: two ledgers since that rule; the comparison with the bodies before it runs without the day (tests/accounting/ledger-rewrite.ts)
  v_split boolean := public.ledger_rule_since('commission_split') IS NOT NULL;
  -- P13: cash that is not patient money is petty cash from this day; NULL (the comparison above) = never
  v_drawer date := public.ledger_rule_since('cash_drawer');
  g_debt boolean := v_split AND (p_ledgers IS NULL OR 'staff_receivable' = ANY (p_ledgers));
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
              ELSE least(x.rec - x.rev, div(x.rec * b.amount, x.line_total)) END AS vat_rev -- 0235 (HYG-AUDIT-110): cut as the writer cuts (0121)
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
  SELECT v.*, CASE WHEN v.ok IN ('deposit','session','balance') OR v.term = 'refund_reversal_delivered' THEN NULL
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
-- P11: what each paid batch cleared, paid and moved between branches
pay AS MATERIALIZED (SELECT p.*, public.tax_local_date(p_tenant, p.paid_at, NULL) AS on_day FROM public.commission_payout_moves(p_tenant) p WHERE v_split AND (g_cash OR g_ib OR g_com OR g_debt)),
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
SELECT CASE x.dim WHEN 'paylater' THEN 'gateway_clearing' ELSE 'cash_bank' END, 'refund', NULL, r.paid_at, r.branch_id,
       x.dim, x.amount, 'refund', r.id, NULL, NULL, false
  FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id
 -- P05: a split refund leaves in two parts
 CROSS JOIN LATERAL (SELECT CASE r.paid_method WHEN 'cash' THEN 'cash' WHEN 'paylater' THEN 'paylater' ELSE 'bank' END AS dim, b.amount + CASE WHEN r.paid_method = 'split' THEN r.paid_cash ELSE 0 END AS amount
                     UNION ALL SELECT 'cash', -r.paid_cash WHERE r.paid_method = 'split') x
 WHERE g_cash AND r.tenant_id = p_tenant AND r.state = 'paid'
UNION ALL
SELECT 'cash_bank', 'commission_paid', NULL, pb.paid_at, NULL,
       CASE pb.paid_method WHEN 'cash' THEN 'cash' ELSE 'bank' END, -sum(l.net_payable)::bigint, 'payout_batch', pb.id, NULL, NULL, false
  FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
 WHERE g_cash AND NOT v_split AND pb.tenant_id = p_tenant AND pb.state = 'paid' GROUP BY pb.id, pb.paid_at, pb.paid_method HAVING sum(l.net_payable) > 0
UNION ALL
SELECT 'cash_bank', 'commission_paid', p.on_day, p.paid_at, p.branch_id, CASE WHEN p.paid_method = 'cash' THEN CASE WHEN p.on_day >= v_drawer THEN 'petty_cash' ELSE 'cash' END ELSE 'bank' END, -sum(p.money)::bigint, 'payout_batch', p.batch_id, NULL, NULL, false
  FROM pay p WHERE g_cash GROUP BY p.batch_id, p.on_day, p.paid_at, p.paid_method, p.branch_id HAVING sum(p.money) > 0
UNION ALL
SELECT 'cash_bank', 'staff_debt_collected', x.received_on, x.decided_at, x.branch_id, CASE x.method WHEN 'transfer' THEN 'bank' ELSE x.method END, x.amount, 'staff_debt_entry', x.id, NULL, NULL, false
  FROM public.staff_debt_entries x WHERE g_cash AND v_split AND x.tenant_id = p_tenant AND x.kind = 'collected' AND x.method <> 'salary'
UNION ALL
SELECT 'cash_bank', 'expense', x.business_date, x.recorded_at, x.branch_id, CASE WHEN x.funding = 'cash' AND x.business_date >= v_drawer THEN 'petty_cash' ELSE x.funding END, -x.amount, 'expense', x.id, NULL, NULL, false
  FROM public.expenses x WHERE g_cash AND x.tenant_id = p_tenant AND x.funding IN ('petty_cash','cash','bank')
UNION ALL
SELECT 'cash_bank', 'expense_reversed', NULL, x.reversed_at, x.branch_id,
       CASE WHEN x.funding = 'cash' AND x.business_date >= v_drawer THEN 'petty_cash' ELSE x.funding END, x.amount, 'expense', x.id, NULL, NULL, false
  FROM public.expenses x WHERE g_cash AND x.tenant_id = p_tenant AND x.funding IN ('petty_cash','cash','bank') AND x.reversed_at IS NOT NULL
UNION ALL
SELECT 'cash_bank', 'supplier_payment', x.paid_on::date, x.recorded_at, x.branch_id, CASE WHEN x.method = 'cash' THEN CASE WHEN public.tax_local_date(p_tenant, x.recorded_at, x.branch_id) >= v_drawer THEN 'petty_cash' ELSE 'cash' END ELSE 'bank' END, -x.amount,
       'supplier_payment', x.id, NULL, NULL, false
  FROM public.supplier_payments x WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'supplier_payment_reversed', NULL, x.reversed_at, x.branch_id,
       CASE WHEN x.method = 'cash' THEN CASE WHEN public.tax_local_date(p_tenant, x.recorded_at, x.branch_id) >= v_drawer THEN 'petty_cash' ELSE 'cash' END ELSE 'bank' END, x.amount, 'supplier_payment', x.id, NULL, NULL, false
  FROM public.supplier_payments x WHERE g_cash AND x.tenant_id = p_tenant AND x.reversed_at IS NOT NULL
-- 0256: a supplier paid a credit back into the bank
UNION ALL
SELECT 'cash_bank', 'supplier_refund', x.received_on, x.recorded_at, x.branch_id, 'bank', x.amount, 'supplier_credit_refund', x.id, NULL, NULL, false
  FROM public.supplier_credit_refunds x WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'supplier_refund_reversed', NULL, x.reversed_at, x.branch_id, 'bank', -x.amount, 'supplier_credit_refund', x.id, NULL, NULL, false
  FROM public.supplier_credit_refunds x WHERE g_cash AND x.tenant_id = p_tenant AND x.reversed_at IS NOT NULL
-- P13: money moved between the drawer, petty cash, the way to the bank and the bank; approved differences
UNION ALL
SELECT 'cash_bank', 'cash_moved', x.moved_on, x.recorded_at, x.branch_id, CASE z.place WHEN 'drawer' THEN 'cash' ELSE z.place END, z.sign * x.amount, 'cash_move', x.id, NULL, NULL, false
  FROM public.cash_moves x CROSS JOIN LATERAL (VALUES (x.from_place, -1), (x.to_place, 1)) z(place, sign) WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'cash_difference', public.tax_local_date(p_tenant, s.closed_at, s.branch_id), ap.decided_at, c.branch_id, 'cash', c.counted_cash - c.expected_cash, 'cash_shift_count', c.id, NULL, NULL, false
  FROM public.cash_shift_counts c JOIN public.cash_shifts s ON s.tenant_id = c.tenant_id AND s.id = c.shift_id JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id AND ap.state = 'approved'
 WHERE g_cash AND c.tenant_id = p_tenant AND public.tax_local_date(p_tenant, s.closed_at, s.branch_id) >= v_drawer
UNION ALL
SELECT 'cash_bank', 'petty_difference', public.tax_local_date(p_tenant, c.counted_at, c.branch_id), c.closed_at, c.branch_id, 'petty_cash', c.counted - c.book, 'petty_cash_count', c.id, NULL, NULL, false
  FROM public.petty_cash_counts c WHERE g_cash AND c.tenant_id = p_tenant AND c.state = 'approved'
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
-- 0256 (rulebook 75): a balance used or paid out at another branch than the one it was paid in at
UNION ALL
SELECT 'inter_branch', 'balance_used', NULL, f.created_at, z.br, NULL, z.sign * f.amt, 'balance_entry', f.debit_id, 'balance_account', f.account_id, false
  FROM fifo f JOIN public.balance_entries e ON e.tenant_id = p_tenant AND e.id = f.debit_id
 CROSS JOIN LATERAL (VALUES (f.origin_branch, 1), (e.branch_id, -1)) z(br, sign)
 WHERE g_ib AND f.kind IN ('use','cash_refund','to_package_restore','dp_correction_undo') AND f.amt > 0 AND f.origin_branch <> e.branch_id
   AND public.tax_local_date(p_tenant, f.created_at, e.branch_id) >= public.ledger_rule_since('balance_branches')
-- P11 (rulebook 80): a branch that paid for another branch of the same person
UNION ALL
SELECT 'inter_branch', 'commission_paid', p.on_day, p.paid_at, p.branch_id, NULL, sum(p.between_branches)::bigint, 'payout_batch', p.batch_id, NULL, NULL, false
  FROM pay p WHERE g_ib GROUP BY p.batch_id, p.on_day, p.paid_at, p.branch_id HAVING sum(p.between_branches) <> 0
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
  FROM public.commission_adjustments x WHERE g_com AND x.tenant_id = p_tenant AND NOT (v_split AND x.after_payout)
UNION ALL
SELECT 'commission_payable', 'paid', NULL, pb.paid_at, NULL, l.staff_id::text, -l.net_payable,
       'payout_batch', pb.id, 'staff', l.staff_id, false
  FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
 WHERE g_com AND NOT v_split AND pb.tenant_id = p_tenant AND pb.state = 'paid' AND l.net_payable > 0
UNION ALL
SELECT 'commission_payable', CASE p.part WHEN 'late' THEN 'moved' ELSE 'paid' END, p.on_day, p.paid_at, p.branch_id, p.staff_id::text, -sum(p.payable)::bigint, 'payout_batch', p.batch_id, 'staff', p.staff_id, false
  FROM pay p WHERE g_com GROUP BY p.batch_id, p.part, p.on_day, p.paid_at, p.branch_id, p.staff_id HAVING sum(p.payable) <> 0
-- ── staff debt (P11; per person, dim = staff id): paid commission taken back, less what batches recovered and the owner decided ──
UNION ALL
SELECT 'staff_receivable', 'taken_back', NULL, x.adjusted_at, x.branch_id, x.staff_id::text, -x.amount, 'commission_adjustment', x.id, 'staff', x.staff_id, false
  FROM public.commission_adjustments x WHERE g_debt AND x.tenant_id = p_tenant AND x.after_payout
UNION ALL
SELECT 'staff_receivable', CASE p.part WHEN 'late' THEN 'moved' ELSE 'recovered' END, p.on_day, p.paid_at, p.branch_id, p.staff_id::text, -sum(p.debt)::bigint, 'payout_batch', p.batch_id, 'staff', p.staff_id, false
  FROM pay p WHERE g_debt GROUP BY p.batch_id, p.part, p.on_day, p.paid_at, p.branch_id, p.staff_id HAVING sum(p.debt) <> 0
UNION ALL
SELECT 'staff_receivable', x.kind, coalesce(x.received_on, public.tax_local_date(p_tenant, x.decided_at, NULL)), x.decided_at, x.branch_id, x.staff_id::text, -x.amount, 'staff_debt_entry', x.id, 'staff', x.staff_id, false
  FROM public.staff_debt_entries x WHERE g_debt AND x.tenant_id = p_tenant
UNION ALL -- decided before P11: no posting, no branch
SELECT 'staff_receivable', 'decided_before', NULL, r.decided_at, NULL, r.staff_id::text, -r.amount, 'staff_commission_receivable', r.id, 'staff', r.staff_id, false
  FROM public.staff_commission_receivables r WHERE g_debt AND r.tenant_id = p_tenant AND r.state <> 'open' AND r.closed_as IS NULL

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
$function$;--> statement-breakpoint
-- ledger_seed_accounts (from 0278)
CREATE OR REPLACE FUNCTION public.ledger_seed_accounts(p_tenant uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  INSERT INTO public.ledger_accounts (tenant_id, key, label, class, system)
  SELECT p_tenant, x.k, x.l, x.c, 'system' FROM (VALUES
    ('cash_shift', 'Kas (shift)', 'asset'), ('petty_cash', 'Kas kecil', 'asset'), ('cash_transit', 'Uang dalam perjalanan ke bank', 'asset'), ('bank', 'Bank', 'asset'),
    ('gateway_clearing', 'Kliring gateway', 'asset'), ('patient_receivable', 'Piutang pasien', 'asset'),
    ('staff_receivable', 'Piutang staf', 'asset'), ('supplier_receivable', 'Piutang pemasok (nota kredit)', 'asset'),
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
    ('branch_expense', 'Beban operasional cabang', 'expense')
  ) AS x(k, l, c)
  ON CONFLICT (tenant_id, key) DO NOTHING
$function$;--> statement-breakpoint
SELECT public.ledger_seed_accounts(t.id) FROM public.tenants t;--> statement-breakpoint
-- ledger_map_version (from 0278): an official book asks for the map again
CREATE OR REPLACE FUNCTION public.ledger_map_version()
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$ SELECT 'draft-12-2026-12-24-saldo'::text $function$;--> statement-breakpoint
-- ledger_journal_export: entries of the map version before this one stay in the file
CREATE OR REPLACE FUNCTION public.ledger_journal_export(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.ledger_actor(ARRAY['finance']);
  s public.ledger_activations;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ledger_period:' || a.tenant_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.domain_events de
      LEFT JOIN public.event_receipts er
        ON er.tenant_id = de.tenant_id AND er.event_id = de.id AND er.consumer = 'ledger.posting'
     WHERE de.tenant_id = a.tenant_id
       AND de.type IN ('OpeningImportApplied', 'OpeningImportReversed')
       AND (er.id IS NULL OR er.done_at IS NULL)
  ) THEN
    PERFORM public.audit_append('export', 'journal', NULL, 'denied', 'posting_incomplete');
    RETURN jsonb_build_object('refused', 'posting_incomplete');
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  -- a refusal RETURNS its reason (no raise) so the denied audit row commits with it
  PERFORM public.feature_gate_lock('journal_export');
  IF NOT public.feature_gate_open('journal_export') THEN
    PERFORM public.audit_append('export', 'journal', NULL, 'denied', 'posting_map_unsigned');
    RETURN jsonb_build_object('refused', 'posting_map_unsigned');
  END IF;
  SELECT * INTO s FROM public.ledger_activations x WHERE x.tenant_id = a.tenant_id AND (x.starts_on IS NOT NULL OR x.map_version = public.ledger_map_version());
  IF s.id IS NULL OR p_to < s.starts_on THEN
    PERFORM public.audit_append('export', 'journal', NULL, 'denied', 'ledger_not_activated');
    RETURN jsonb_build_object('refused', 'ledger_not_activated');
  END IF;
  PERFORM public.audit_append('export', 'journal', NULL, 'success', 'journal_exported');
  RETURN jsonb_build_object('rows', coalesce((SELECT jsonb_agg(jsonb_build_object('date', public.ledger_booked_date(e.business_date, e.period, e.original_period), 'business_date', e.business_date, 'branch', b.code, 'account', c.key, 'debit', l.debit, 'credit', l.credit, 'reference', e.posting_key)
                                    ORDER BY public.ledger_booked_date(e.business_date, e.period, e.original_period), e.id, l.id)
                     FROM public.journal_entries e JOIN public.journal_lines l ON l.tenant_id = e.tenant_id AND l.entry_id = e.id
                     JOIN public.ledger_accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id
                     LEFT JOIN public.branches b ON b.tenant_id = l.tenant_id AND b.id = l.branch_id
                    WHERE e.tenant_id = a.tenant_id AND public.ledger_booked_date(e.business_date, e.period, e.original_period) BETWEEN p_from AND p_to
                      AND (s.starts_on IS NULL OR public.ledger_official(e, s.starts_on, s.activated_at))
                      AND (s.starts_on IS NOT NULL OR e.kind <> 'auto' OR e.map_version IN (public.ledger_map_version(), 'draft-11-2026-11-19', 'draft-11-2026-11-26-t128', 'draft-11-2026-12-24-p12', 'draft-11-2026-12-24-p30'))), '[]'::jsonb));
END
$function$;--> statement-breakpoint
INSERT INTO public.compliance_config_versions (tenant_id, kind, version)
SELECT t.id, 'posting_map', public.ledger_map_version() FROM public.tenants t
ON CONFLICT (tenant_id, kind) DO UPDATE SET version = EXCLUDED.version, changed_at = now() WHERE compliance_config_versions.version <> EXCLUDED.version;--> statement-breakpoint
-- ledger_opening_facts (from 0291): the VAT paid on balances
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
     WHERE l.tenant_id = p_tenant AND e.business_date < p_start AND c.key IN ('inventory','grni','accounts_payable','supplier_receivable'))
  SELECT s.account, s.branch_id, sum(s.amount)::bigint FROM s GROUP BY 1, 2 HAVING sum(s.amount) <> 0
$function$;--> statement-breakpoint
-- ledger_opening_controlled: this account comes from the app's own record
CREATE OR REPLACE FUNCTION public.ledger_opening_controlled(p_account text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT p_account IN ('liability_patient_balance','liability_packages','liability_booking_dp','liability_paid_not_delivered','patient_receivable','commission_payable','staff_receivable',
                       'vat_payable','vat_input','vat_paid_balance','gateway_clearing','inter_branch_clearing','inventory','grni','accounts_payable','supplier_receivable')
$function$;--> statement-breakpoint
UPDATE public.event_consumers SET event_types = (SELECT array_agg(DISTINCT x) FROM unnest(event_types || ARRAY['BalanceVatMoved']) AS x) WHERE name = 'ledger.posting';
