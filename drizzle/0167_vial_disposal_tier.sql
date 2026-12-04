-- HYG-AUDIT-52 wave 14 (lane w14-vial, DEC-157): CD-21 lighter tier for Buang Sisa Vial (leftover vials only).
--
-- Permenkes 35/2014 and 73/2016: a non-narcotic expired or damaged drug is destroyed by the pharmacist, witnessed by another pharmacy
-- staff member, with a berita acara; the law asks no second approver. HYG-AUDIT-45/46 (0165) made every Buang Sisa Vial wait for the
-- `disposal` approval (vials a fixed CD-21 trigger), so the routine end-of-day discard of a lapsed reconstituted vial waited daily.
-- The new rule, for vial remainders only (Pemusnahan of whole batches, stock_dispose 0147, keeps CD-21 unchanged):
--   * always: the pharmacist, a witness under the Pemusnahan rules, a reason, the key, the audit, one `waste` movement on posting;
--   * posted at once (level none, no approval) when ALL hold: the vial is past its use-by and the cause is its lapse (vial_lapsed, or
--     expired when the batch also expired; never recalled / quarantined / temperature excursion / unwanted); the item is costed (an
--     uncosted value is unknown, never "below", as 0147 review m1); the value < SET-43 musnah_kedua_kejadian; and the branch's
--     disposals of this local calendar month plus this one stay < SET-43 musnah_kedua_bulan. Round 2 (REVIEW-W14 m1, integrator): ONE
--     shared per-branch-month total, exactly the stock_dispose sum (vial leftovers and whole-batch Pemusnahan together, posted or
--     pending, by requested_at in the branch's time zone), so the two commands cannot each spend a separate Rp5 jt without approval;
--   * otherwise the `disposal` approval as before: second, or owner from SET-43 musnah_owner (the owner never witnesses that tier).
-- The month sum runs after the branch's disposal advisory lock (0147 review m3), the same key stock_dispose takes before its sum, so
-- concurrent vial and batch disposals of a branch serialize and the later sees the earlier (READ COMMITTED: each statement after the lock takes a new snapshot).
-- The berita-acara data (pharmacist, witness, reason, quantity, batch, depot, time) stay on the stock_disposals row either way; a
-- pending vial stays unfit (0165 stock_vial_unfit) and unchanged on rejection.

-- The table check (0165 body): a vial row may be level none only for a lapse cause.
ALTER TABLE "stock_disposals" DROP CONSTRAINT "stock_disposals_check";--> statement-breakpoint
ALTER TABLE "stock_disposals" ADD CONSTRAINT "stock_disposals_check" CHECK ("quantity" > 0 and "quantity" <= 1000000000 and scale("quantity") <= 4
      and "value_rupiah" between 0 and 1000000000000000
      and "cause" in ('expired','recalled','quarantined','temperature_excursion','vial_lapsed','vial_unwanted')
      and length(btrim("reason")) between 3 and 500
      and ("vial_id" is null) = ("depot_id" is null)
      and "witness_id" <> "requested_by"
      and ("vial_id" is not null or "cause" not in ('vial_lapsed','vial_unwanted'))
      and ("vial_id" is null or "level" <> 'none' or "cause" in ('vial_lapsed','expired'))
      and "level" in ('none','second','owner') and "state" in ('posted','pending_approval','rejected','cancelled')
      and ("level" = 'none') = ("approval_id" is null) and ("level" <> 'none' or "state" = 'posted')
      and ("state" = 'pending_approval') = ("closed_at" is null)
      and "command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "requested_as" = 'pharmacist');--> statement-breakpoint

-- Buang Sisa Vial (0165 body, its latest) with the lighter tier above. Returns {id, state, level}.
CREATE OR REPLACE FUNCTION public.stock_vial_dispose(p_key text, p_vial uuid, p_witness uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
  v public.opened_vials;
  b public.stock_batches;
  d public.stock_disposals;
  t jsonb := public.setting_value_at('SET-43', NULL, clock_timestamp());
  v_batch uuid;
  v_cause text;
  v_value bigint;
  v_month bigint;
  v_level text;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
  v_today date;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: disposal' USING ERRCODE = '22023';
  END IF;
  SELECT x.batch_id INTO v_batch FROM public.opened_vials x WHERE x.tenant_id = a.tenant_id AND x.id = p_vial AND x.branch_id = a.branch_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: vial not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = a.tenant_id AND x.id = v_batch FOR UPDATE;
  SELECT * INTO v FROM public.opened_vials x WHERE x.tenant_id = a.tenant_id AND x.id = p_vial FOR UPDATE;
  IF v.state <> 'open' OR v.remaining <= 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the vial is closed' USING ERRCODE = '55000';
  END IF;
  IF public.stock_disposal_blocks(a.tenant_id, b.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a disposal of this batch is waiting for approval' USING ERRCODE = '55000';
  END IF;
  -- The witness under the stock_dispose rules (0147).
  IF p_witness IS NULL OR p_witness = a.staff_id THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the witness is the requester' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
        WHERE s.tenant_id = a.tenant_id AND s.id = p_witness
          AND m.effective_from <= now() AND (m.effective_to IS NULL OR m.effective_to > now())
          AND (EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = a.branch_id)
               OR EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role IN ('owner','admin_pusat')))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: witness not found' USING ERRCODE = 'P0002';
  END IF;
  -- As stock_dispose (review m3): disposals of one branch serialize here, so the month sum below sees every earlier one.
  PERFORM pg_advisory_xact_lock(hashtextextended('stock_disposal:' || a.tenant_id::text || ':' || b.branch_id::text, 0));
  v_cause := coalesce(public.stock_unfit_reason(b), public.stock_vial_unfit(v), 'vial_unwanted');
  v_value := coalesce((SELECT round(v.remaining * c.last_unit_cost)::bigint FROM public.stock_costs c
                        WHERE c.tenant_id = a.tenant_id AND c.branch_id = b.branch_id AND c.item_id = b.item_id), 0);
  v_today := public.stock_local_date(a.tenant_id, b.branch_id, clock_timestamp());
  v_month := coalesce((SELECT sum(x.value_rupiah) FROM public.stock_disposals x
                        WHERE x.tenant_id = a.tenant_id AND x.branch_id = b.branch_id AND x.state IN ('posted','pending_approval')
                          AND date_trunc('month', public.stock_local_date(a.tenant_id, b.branch_id, x.requested_at)) = date_trunc('month', v_today)), 0);
  -- DEC-157 (CD-21 vial-leftover tier): a lapsed, costed, small leftover within the month posts at once; else second / owner.
  v_level := CASE WHEN v_value >= (t ->> 'musnah_owner')::bigint THEN 'owner'
                  WHEN v_cause IN ('vial_lapsed','expired') AND v.use_by <= clock_timestamp()
                       AND EXISTS (SELECT 1 FROM public.stock_costs c WHERE c.tenant_id = a.tenant_id AND c.branch_id = b.branch_id
                                      AND c.item_id = b.item_id AND c.last_unit_cost IS NOT NULL)
                       AND v_value < (t ->> 'musnah_kedua_kejadian')::bigint
                       AND v_month + v_value < (t ->> 'musnah_kedua_bulan')::bigint THEN 'none'
                  ELSE 'second' END;
  IF v_level = 'owner' AND EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = a.tenant_id AND r.staff_id = p_witness AND r.role = 'owner') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the witness cannot approve this disposal' USING ERRCODE = '22023';
  END IF;
  IF v_level <> 'none' THEN
    v_approval := public.approval_request('disposal', 'stock_disposal', v_id, btrim(p_reason), b.branch_id, v_value);
  END IF;
  BEGIN
    INSERT INTO public.stock_disposals (id, tenant_id, branch_id, item_id, batch_id, quantity, value_rupiah, cause, reason, witness_id, level, state,
                                       approval_id, command_key, requested_by, requested_as, closed_at, vial_id, depot_id)
    VALUES (v_id, a.tenant_id, b.branch_id, b.item_id, b.id, v.remaining, v_value, v_cause, btrim(p_reason), p_witness, v_level,
            CASE WHEN v_level = 'none' THEN 'posted' ELSE 'pending_approval' END, v_approval, p_key, a.staff_id, a.role,
            CASE WHEN v_level = 'none' THEN clock_timestamp() END, v.id, v.depot_id)
    RETURNING * INTO d;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a disposal with this key exists' USING ERRCODE = '23505';
  END;
  IF v_level = 'none' THEN
    -- stock_disposal_post (0165): closes the vial (lapsed) and moves its remainder out of the vial's depot once; audit + StockDisposed.
    PERFORM public.stock_disposal_post(d, a.staff_id, a.role);
  ELSE
    PERFORM public.audit_append('settings_change', 'stock_disposal', d.id, 'success', 'stock_disposal_requested');
  END IF;
  RETURN jsonb_build_object('id', d.id, 'state', d.state, 'level', d.level);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_vial_dispose(text, uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_vial_dispose(text, uuid, uuid, text) TO clinic_app;
