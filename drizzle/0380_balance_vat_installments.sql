-- 0380_balance_vat_installments: d-start
-- Outside review of 0362. Expand-only: one function, no table, no row changed. REVIEW_REQUIRED (R3, money).
-- A receivable with taxed and exempt lines paid from the balance in parts left a rupiah of rounding as "used for something exempt", waiting for finance.
CREATE OR REPLACE FUNCTION public.balance_vat_track() RETURNS trigger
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
    IF b.kind = 'merge_undo_in' THEN -- the lots that left the other balance in the entry before this one, each still the same lot (0339 review: whose it is and what it came from stay known)
      FOR o IN SELECT x.lot_id, x.branch_id, -sum(x.value)::bigint AS value, -sum(x.vat)::bigint AS vat FROM public.balance_vat_moves x JOIN public.balance_entries e ON e.tenant_id = x.tenant_id AND e.id = x.entry_id
                WHERE x.tenant_id = b.tenant_id AND x.kind = 'moved_out' AND e.source_id = b.source_id AND e.branch_id = b.branch_id GROUP BY x.lot_id, x.branch_id HAVING sum(x.vat) < 0 LOOP
        m := NULL;
        m.tenant_id := b.tenant_id; m.account_id := b.account_id; m.branch_id := o.branch_id; m.lot_id := o.lot_id; m.entry_id := b.id; m.kind := 'moved_in'; m.value := o.value; m.vat := o.vat;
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
    -- a bill with taxed and exempt lines paid in parts: the shares are rounded down, so the last part can be some rupiah short; that is no use for something exempt
    PERFORM public.balance_vat_take(b, v_want - v_taken - v_free, CASE WHEN v_want - v_taken - v_free < 12 THEN 'used' ELSE 'exempt' END, NULL, NULL);
  ELSIF b.kind = 'cash_refund' THEN
    v_taken := public.balance_vat_take(b, v_want, 'refunded', b.source_id, NULL);
    FOR o IN SELECT c.deposit_id FROM public.deposit_claims c WHERE c.tenant_id = b.tenant_id AND c.refund_id = b.source_id LOOP
      v_taken := v_taken + public.balance_vat_take(b, v_want - v_taken, 'refunded', o.deposit_id, NULL);
    END LOOP;
    PERFORM public.balance_vat_take(b, v_want - v_taken - v_free, 'refunded', NULL, NULL);
  ELSIF b.kind = 'dp_correction_undo' THEN -- the DP takes its VAT back
    v_taken := public.balance_vat_take(b, v_want, 'undone', b.source_id, NULL);
    -- the value of another lot goes into this DP: a DP with VAT carries its own again; one without VAT is a use for something exempt, finance decides
    PERFORM public.balance_vat_take(b, v_want - v_taken - v_free, CASE WHEN EXISTS (SELECT 1 FROM public.deposit_corrections c
      WHERE c.tenant_id = b.tenant_id AND c.deposit_id = b.source_id AND c.vat_amount > 0) THEN 'undone' ELSE 'exempt' END, NULL, NULL);
  ELSIF b.kind = 'merge_undo_out' THEN
    v_taken := public.balance_vat_take(b, v_want, 'moved_out', NULL, (SELECT x.merged_id FROM public.patient_merges x WHERE x.tenant_id = b.tenant_id AND x.id = b.source_id));
    PERFORM public.balance_vat_take(b, v_want - v_taken - v_free, 'moved_out', NULL, NULL);
  ELSE -- a package given back without VAT, an opening balance taken back
    PERFORM public.balance_vat_take(b, v_want - v_free, 'exempt', NULL, NULL);
  END IF;
  RETURN NULL;
END
$$;
