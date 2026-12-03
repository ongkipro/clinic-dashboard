-- HYG-AUDIT-46 wave 10 (stok P2 sweep, lane w10-stok) and HYG-AUDIT-45 Buang Sisa Vial.
--
-- PR-18 (HYG-AUDIT-45): a lapsed or unwanted opened vial in a room or branch depot is wasted by the pharmacist. material_waste (0079)
-- only wastes the unconsumed part of an issued request, and Pemusnahan (stock_dispose, 0147) takes a whole unfit batch from the
-- default gudang first with no depot choice, so the remainder of an opened vial of an in-date batch had no writer (a later Buka Vial
-- closes the lapsed vial without moving stock, leaving its remainder counted as sealed). The waste is a stock_disposals row like a
-- Pemusnahan (one record, append-only, the same `disposal` approval and decision trigger, the same StockDisposed → GL rule
-- ledger_rule_stock Dr waste_expense / Cr inventory), with:
--   * vial_id + depot_id set (both or neither), the quantity the vial's remaining, cause vial_lapsed (use-by passed) / vial_unwanted
--     (still in use-by, the pharmacist does not want it) unless the batch itself is unfit (its cause);
--   * a witness under the Pemusnahan rules (another active staff member of the branch, or owner / admin pusat; never the requester;
--     not an owner when the owner must approve);
--   * CD-21 as written (integrator decision 2026-12-04, owner-delegated): vials are a fixed trigger type, so a vial remainder always opens
--     the `disposal` approval at least at the second level, the owner level from SET-43 musnah_owner on top. It posts only when approved;
--     until then the vial stays open and unchanged, and the pending state is shown on Stok ▸ Item and Ruang (treatment_get).
-- stock_disposal_post (0147, the latest body) gains the vial branch: the vial must still be open with at least the quantity, it is
-- closed (lapsed / finished) first, then one `waste` movement leaves the vial's depot. Nothing is deleted; the vial row keeps its
-- remaining as the amount wasted. stock_disposal_view (0147) adds depot_name and vial to each row.

ALTER TABLE "stock_disposals" ADD COLUMN "vial_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_disposals" ADD COLUMN "depot_id" uuid;--> statement-breakpoint
ALTER TABLE "stock_disposals" ADD CONSTRAINT "stock_disposals_vial_fk" FOREIGN KEY ("tenant_id","vial_id") REFERENCES "public"."opened_vials"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_disposals" ADD CONSTRAINT "stock_disposals_depot_fk" FOREIGN KEY ("tenant_id","branch_id","depot_id") REFERENCES "public"."depots"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_disposals" DROP CONSTRAINT "stock_disposals_check";--> statement-breakpoint
ALTER TABLE "stock_disposals" ADD CONSTRAINT "stock_disposals_check" CHECK ("quantity" > 0 and "quantity" <= 1000000000 and scale("quantity") <= 4
      and "value_rupiah" between 0 and 1000000000000000
      and "cause" in ('expired','recalled','quarantined','temperature_excursion','vial_lapsed','vial_unwanted')
      and length(btrim("reason")) between 3 and 500
      and ("vial_id" is null) = ("depot_id" is null)
      and "witness_id" <> "requested_by"
      and ("vial_id" is not null or "cause" not in ('vial_lapsed','vial_unwanted')) and ("vial_id" is null or "level" <> 'none')
      and "level" in ('none','second','owner') and "state" in ('posted','pending_approval','rejected','cancelled')
      and ("level" = 'none') = ("approval_id" is null) and ("level" <> 'none' or "state" = 'posted')
      and ("state" = 'pending_approval') = ("closed_at" is null)
      and "command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "requested_as" = 'pharmacist');--> statement-breakpoint

-- Round 3 (REVIEW-W10 M1): whether a pending disposal blocks another disposal of the batch. A batch disposal always does; a vial
-- disposal only while its vial is still open with at least the requested quantity (one that changed can never post, so it waits
-- only for its rejection and does not hold the batch).
CREATE FUNCTION public.stock_disposal_blocks(p_tenant uuid, p_batch uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.stock_disposals x
                  WHERE x.tenant_id = p_tenant AND x.batch_id = p_batch AND x.state = 'pending_approval'
                    AND (x.vial_id IS NULL OR EXISTS (SELECT 1 FROM public.opened_vials ov WHERE ov.tenant_id = x.tenant_id AND ov.id = x.vial_id
                                                         AND ov.state = 'open' AND ov.remaining >= x.quantity)))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_disposal_blocks(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- Round 3 (REVIEW-W10 M1): a vial waiting for a Buang Sisa Vial decision is unfit (0077 body + the pending disposal), so FEFO,
-- stock_assert_fit_depot, stock_fit_qty, issue and dispensing never draw from it and the readers mark it; a rejection restores it.
CREATE OR REPLACE FUNCTION public.stock_vial_unfit(v public.opened_vials, p_at timestamptz DEFAULT clock_timestamp()) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN v.state <> 'open' OR v.use_by <= coalesce(p_at, clock_timestamp())
                   OR EXISTS (SELECT 1 FROM public.stock_disposals x WHERE x.tenant_id = v.tenant_id AND x.vial_id = v.id AND x.state = 'pending_approval')
              THEN 'vial_lapsed' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_vial_unfit(public.opened_vials, timestamptz) FROM PUBLIC;--> statement-breakpoint

-- Round 3 (REVIEW-W10 M1): room consumption, material waste and dispensing run an open vial down through material_vial_take (0079
-- body). A vial waiting for disposal is never run down: the take must come from the depot's sealed stock, else it is refused.
CREATE OR REPLACE FUNCTION public.material_vial_take(p_tenant uuid, p_batch uuid, p_depot uuid, p_qty numeric) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v public.opened_vials;
  v_new numeric;
BEGIN
  SELECT * INTO v FROM public.opened_vials x WHERE x.tenant_id = p_tenant AND x.batch_id = p_batch AND x.depot_id = p_depot AND x.state = 'open' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.stock_disposals x WHERE x.tenant_id = v.tenant_id AND x.vial_id = v.id AND x.state = 'pending_approval') THEN
    IF coalesce((SELECT h.quantity FROM public.batch_holdings h WHERE h.tenant_id = p_tenant AND h.depot_id = p_depot AND h.batch_id = p_batch), 0)
       - v.remaining < coalesce(p_qty, 0) THEN
      RAISE EXCEPTION 'ERR_STOCK_UNFIT: vial_disposal_pending' USING ERRCODE = 'P0422';
    END IF;
    RETURN;
  END IF;
  v_new := greatest(v.remaining - p_qty, 0);
  UPDATE public.opened_vials SET remaining = v_new,
         state = CASE WHEN v_new = 0 THEN CASE WHEN public.stock_vial_unfit(v) IS NOT NULL THEN 'lapsed' ELSE 'finished' END ELSE state END,
         closed_at = CASE WHEN v_new = 0 THEN clock_timestamp() END
   WHERE tenant_id = v.tenant_id AND id = v.id AND remaining > v_new;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_vial_take(uuid, uuid, uuid, numeric) FROM PUBLIC;--> statement-breakpoint

-- Post (internal; 0147 body + the vial branch). A batch disposal: `waste` movements from the batch's holdings of its branch, the
-- default gudang first. A vial disposal: the vial still open holding at least the quantity (it may have been used while the approval
-- waited), closed first (so the movement's vial clamp leaves it alone), then one `waste` movement from the vial's depot.
CREATE OR REPLACE FUNCTION public.stock_disposal_post(d public.stock_disposals, p_by uuid, p_as text) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_left numeric := d.quantity;
  v_take numeric;
  h record;
  v public.opened_vials;
BEGIN
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id AND b.id = d.batch_id FOR UPDATE;
  IF d.vial_id IS NOT NULL THEN
    PERFORM 1 FROM public.batch_holdings x WHERE x.tenant_id = d.tenant_id AND x.depot_id = d.depot_id AND x.batch_id = d.batch_id FOR UPDATE;
    SELECT * INTO v FROM public.opened_vials x WHERE x.tenant_id = d.tenant_id AND x.id = d.vial_id FOR UPDATE;
    IF v.state <> 'open' OR v.remaining < d.quantity THEN
      -- Round 3 (REVIEW-W10 M1): a stock refusal, not a version conflict (Persetujuan reads that as "already decided"). The request
      -- stays pending for a rejection but no longer blocks the batch (stock_disposal_blocks).
      RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: the vial changed since the request' USING ERRCODE = 'P0422';
    END IF;
    UPDATE public.opened_vials SET state = CASE WHEN public.stock_vial_unfit(v) IS NOT NULL THEN 'lapsed' ELSE 'finished' END, closed_at = clock_timestamp()
     WHERE tenant_id = v.tenant_id AND id = v.id;
    PERFORM public.stock_move_depot(d.tenant_id, d.batch_id, d.depot_id, 'waste', -d.quantity, d.reason, 'stock_disposal', d.id, p_by, p_as, NULL);
    v_left := 0;
  END IF;
  FOR h IN SELECT x.depot_id, x.quantity FROM public.batch_holdings x
            WHERE v_left > 0 AND x.tenant_id = d.tenant_id AND x.batch_id = d.batch_id AND x.branch_id = d.branch_id AND x.quantity > 0
            ORDER BY (x.depot_id = public.depot_default(d.tenant_id, d.branch_id)) DESC, x.depot_id FOR UPDATE LOOP
    EXIT WHEN v_left <= 0;
    v_take := least(h.quantity, v_left);
    PERFORM public.stock_move_depot(d.tenant_id, d.batch_id, h.depot_id, 'waste', -v_take, d.reason, 'stock_disposal', d.id, p_by, p_as, NULL);
    v_left := v_left - v_take;
  END LOOP;
  IF v_left > 0 THEN
    RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: the batch no longer holds the quantity' USING ERRCODE = 'P0422';
  END IF;
  PERFORM public.audit_append('settings_change', 'stock_disposal', d.id, 'success', 'stock_disposed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (d.branch_id, 'StockDisposed', 'stock_disposal', d.id, jsonb_build_object('disposal_id', d.id, 'batch_id', d.batch_id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_disposal_post(public.stock_disposals, uuid, text) FROM PUBLIC;--> statement-breakpoint

-- Buang Sisa Vial (pharmacist at the active branch): an open vial of the branch, in any of its depots, a witness and a reason. Locks
-- the batch (as every stock writer) then the vial. One pending disposal per batch (as stock_dispose). The value at the moving-average
-- cost; the level second (CD-21 fixed vial trigger) or owner (≥ SET-43 musnah_owner); always one `disposal` approval, posted by its
-- decision (stock_disposal_sync). Returns {id, state, level}.
CREATE FUNCTION public.stock_vial_dispose(p_key text, p_vial uuid, p_witness uuid, p_reason text) RETURNS jsonb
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
  v_level text;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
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
  -- As stock_dispose (review m3): disposals of one branch serialize here.
  PERFORM pg_advisory_xact_lock(hashtextextended('stock_disposal:' || a.tenant_id::text || ':' || b.branch_id::text, 0));
  v_cause := coalesce(public.stock_unfit_reason(b), public.stock_vial_unfit(v), 'vial_unwanted');
  v_value := coalesce((SELECT round(v.remaining * c.last_unit_cost)::bigint FROM public.stock_costs c
                        WHERE c.tenant_id = a.tenant_id AND c.branch_id = b.branch_id AND c.item_id = b.item_id), 0);
  -- CD-21: vials are a fixed second-approval trigger; the owner from SET-43 musnah_owner.
  v_level := CASE WHEN v_value >= (t ->> 'musnah_owner')::bigint THEN 'owner' ELSE 'second' END;
  IF v_level = 'owner' AND EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = a.tenant_id AND r.staff_id = p_witness AND r.role = 'owner') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the witness cannot approve this disposal' USING ERRCODE = '22023';
  END IF;
  v_approval := public.approval_request('disposal', 'stock_disposal', v_id, btrim(p_reason), b.branch_id, v_value);
  BEGIN
    INSERT INTO public.stock_disposals (id, tenant_id, branch_id, item_id, batch_id, quantity, value_rupiah, cause, reason, witness_id, level, state,
                                       approval_id, command_key, requested_by, requested_as, closed_at, vial_id, depot_id)
    VALUES (v_id, a.tenant_id, b.branch_id, b.item_id, b.id, v.remaining, v_value, v_cause, btrim(p_reason), p_witness, v_level,
            'pending_approval', v_approval, p_key, a.staff_id, a.role, NULL, v.id, v.depot_id)
    RETURNING * INTO d;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a disposal with this key exists' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'stock_disposal', d.id, 'success', 'stock_disposal_requested');
  RETURN jsonb_build_object('id', d.id, 'state', d.state, 'level', d.level);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_vial_dispose(text, uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_vial_dispose(text, uuid, uuid, text) TO clinic_app;--> statement-breakpoint

-- Pemusnahan reader (0147 body): each row also names its depot and whether it was an opened vial's remainder.
CREATE OR REPLACE FUNCTION public.stock_disposal_view(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
BEGIN
  RETURN jsonb_build_object(
    'disposals', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', x.id, 'batch_id', x.batch_id, 'batch_no', b.batch_no, 'name', lb.name, 'unit', i.unit,
               'quantity', x.quantity, 'value', x.value_rupiah, 'cause', x.cause, 'reason', x.reason, 'level', x.level, 'state', x.state,
               'approval_id', x.approval_id, 'requested_at', x.requested_at, 'vial', x.vial_id IS NOT NULL,
               'depot_name', (SELECT dp.name FROM public.depots dp WHERE dp.tenant_id = x.tenant_id AND dp.id = x.depot_id),
               'requested_by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.requested_by),
               'witness_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.witness_id))
             ORDER BY x.requested_at DESC, x.id DESC)
        FROM (SELECT * FROM public.stock_disposals y WHERE y.tenant_id = a.tenant_id AND y.branch_id = v_branch ORDER BY y.requested_at DESC, y.id DESC LIMIT 50) x
        JOIN public.stock_batches b ON b.tenant_id = x.tenant_id AND b.id = x.batch_id
        JOIN public.stock_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb), '[]'::jsonb),
    'witnesses', CASE WHEN a.role <> 'pharmacist' THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
       WHERE s.tenant_id = a.tenant_id AND s.id <> a.staff_id
         AND m.effective_from <= now() AND (m.effective_to IS NULL OR m.effective_to > now())
         AND (EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = v_branch)
              OR EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role IN ('owner','admin_pusat')))), '[]'::jsonb) END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_disposal_view(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_disposal_view(uuid) TO clinic_app;--> statement-breakpoint

-- treatment_get (0144 body, its latest): each open vial says whether a Buang Sisa Vial waits for approval (HYG-AUDIT-45 round 2), so the
-- room sees the pending waste. Nothing else changes.
CREATE OR REPLACE FUNCTION public.treatment_get(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  pt public.patients;
  b public.branches;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pt FROM public.patients x WHERE x.tenant_id = v.tenant_id AND x.id = public.patient_canonical(v.tenant_id, v.patient_id);
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = v.tenant_id AND x.id = v.branch_id;
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'treatment_viewed');
  RETURN jsonb_build_object('now', clock_timestamp(),
    'visit', jsonb_build_object('id', v.id, 'closed', v.closed_at IS NOT NULL, 'blocker', v.blocker,
                                'steps', jsonb_build_object('intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'consent', v.consent, 'payment', v.payment,
                                                            'preparation', v.preparation, 'treatment', v.treatment, 'dispensing', v.dispensing)),
    'patient', jsonb_build_object('id', pt.id, 'name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date),
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'name', cv.name, 'stage', t.stage, 'qty', t.qty,
               'blockers', to_jsonb(public.treatment_item_blockers(v, t.id)),
               'performers', coalesce((
                 SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'mode', m.mode,
                          'credential_ok', public.credential_valid(s.id, v.branch_id, clock_timestamp())) ORDER BY s.display_name, s.id)
                   FROM public.staff s
                   CROSS JOIN LATERAL (SELECT public.consent_mode(v.tenant_id, v.branch_id, s.id, t.catalog_version_id) AS mode) m
                  WHERE s.tenant_id = v.tenant_id AND m.mode IN ('performs','supervised')), '[]'::jsonb),
               'execution', (SELECT to_jsonb(e) - 'tenant_id' - 'start_command_key' - 'finish_command_key'
                               FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))
             ORDER BY t.stage, cv.name, t.id)
        FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
        JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       WHERE t.tenant_id = v.tenant_id AND (t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, pt.id))
             OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))), '[]'::jsonb),
    'supervisors', coalesce((
      SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s
       WHERE s.tenant_id = v.tenant_id AND public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'doctor')
         AND public.credential_valid(s.id, v.branch_id, clock_timestamp())), '[]'::jsonb),
    'assistants', coalesce((
      SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s
       WHERE s.tenant_id = v.tenant_id AND (public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'doctor')
             OR public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'nurse') OR public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'therapist'))), '[]'::jsonb),
    'rooms', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY r.name, r.id)
        FROM public.rooms r WHERE r.tenant_id = v.tenant_id AND r.branch_id = v.branch_id AND r.kind = 'treatment' AND r.is_active), '[]'::jsonb),
    'material_requests', coalesce((
      SELECT jsonb_agg(public.material_request_json(r) ORDER BY r.requested_at, r.id)
        FROM public.material_requests r WHERE r.tenant_id = v.tenant_id AND r.branch_id = v.branch_id AND r.visit_id = v.id), '[]'::jsonb),
    'room_depots', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'room_id', d.room_id) ORDER BY d.name, d.id)
        FROM public.depots d WHERE d.tenant_id = v.tenant_id AND d.branch_id = v.branch_id AND d.kind = 'ruang' AND d.active), '[]'::jsonb),
    'stock_items', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', i.id, 'code', lb.code, 'name', lb.name, 'unit', i.unit, 'class', i.material_class) ORDER BY lb.name, i.id)
        FROM public.stock_items i CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE i.tenant_id = v.tenant_id AND i.active), '[]'::jsonb),
    'open_vials', coalesce((
      SELECT jsonb_agg(jsonb_build_object('batch_id', o.batch_id, 'depot_id', o.depot_id, 'remaining', o.remaining, 'use_by', o.use_by,
               'lapsed', public.stock_vial_unfit(o) IS NOT NULL, 'item_name', lb.name, 'unit', si.unit, 'batch_no', sb.batch_no,
               'disposal_pending', EXISTS (SELECT 1 FROM public.stock_disposals sd WHERE sd.tenant_id = o.tenant_id AND sd.vial_id = o.id AND sd.state = 'pending_approval')) ORDER BY o.use_by, o.id)
        FROM public.opened_vials o JOIN public.depots d ON d.tenant_id = o.tenant_id AND d.id = o.depot_id AND d.kind = 'ruang'
        JOIN public.stock_batches sb ON sb.tenant_id = o.tenant_id AND sb.id = o.batch_id
        JOIN public.stock_items si ON si.tenant_id = sb.tenant_id AND si.id = sb.item_id
        CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
       WHERE o.tenant_id = v.tenant_id AND o.branch_id = v.branch_id AND o.state = 'open'
         AND o.batch_id IN (SELECT il.batch_id FROM public.material_issue_lines il WHERE il.tenant_id = v.tenant_id
                              AND il.request_id IN (SELECT r.id FROM public.material_requests r WHERE r.tenant_id = v.tenant_id AND r.visit_id = v.id))), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_get(uuid) TO clinic_app;--> statement-breakpoint

-- Round 3 (REVIEW-W10 M1): Buka Vial (0092 body, its latest) refuses to close a vial that waits for its disposal decision.
CREATE OR REPLACE FUNCTION public.stock_vial_open_do(p_tenant uuid, p_branch uuid, p_staff uuid, p_role text, p_batch uuid, p_depot uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b public.stock_batches;
  i public.stock_items;
  v public.opened_vials;
  v_held numeric;
  v_id uuid;
  v_now timestamptz;
BEGIN
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = p_tenant AND x.id = p_batch FOR UPDATE;
  IF NOT FOUND OR b.branch_id <> p_branch THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.depots d WHERE d.tenant_id = p_tenant AND d.branch_id = p_branch AND d.id = p_depot) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: depot not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO i FROM public.stock_items x WHERE x.tenant_id = b.tenant_id AND x.id = b.item_id;
  IF i.vial_size IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not a vial item' USING ERRCODE = '22023';
  END IF;
  IF public.stock_unfit_reason(b) IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: %', public.stock_unfit_reason(b) USING ERRCODE = 'P0422';
  END IF;
  SELECT h.quantity INTO v_held FROM public.batch_holdings h WHERE h.tenant_id = p_tenant AND h.depot_id = p_depot AND h.batch_id = b.id FOR UPDATE;
  SELECT * INTO v FROM public.opened_vials x WHERE x.tenant_id = b.tenant_id AND x.batch_id = b.id AND x.depot_id = p_depot AND x.state = 'open' FOR UPDATE;
  v_now := clock_timestamp(); -- HYG-016: one clock read, after the row locks; closed_at, opened_at and use_by share it
  IF FOUND THEN
    -- Round 3 (REVIEW-W10 M1): a vial waiting for its Buang Sisa Vial decision is not closed by a new opening (its waste posts on approval).
    IF EXISTS (SELECT 1 FROM public.stock_disposals x WHERE x.tenant_id = v.tenant_id AND x.vial_id = v.id AND x.state = 'pending_approval') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the vial waits for its disposal decision' USING ERRCODE = '55000';
    END IF;
    IF public.stock_vial_unfit(v) IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a vial of this batch is already open' USING ERRCODE = '55000';
    END IF;
    UPDATE public.opened_vials SET state = 'lapsed', closed_at = v_now WHERE tenant_id = v.tenant_id AND id = v.id;
  END IF;
  IF coalesce(v_held, 0) <= 0 THEN
    RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: the batch is empty' USING ERRCODE = 'P0422';
  END IF;
  INSERT INTO public.opened_vials (tenant_id, branch_id, batch_id, depot_id, opened_by, opened_as, opened_at, use_by, remaining)
  VALUES (b.tenant_id, b.branch_id, b.id, p_depot, p_staff, p_role, v_now, v_now + make_interval(hours => i.opened_use_hours), least(i.vial_size, v_held))
  RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'opened_vial', v_id, 'success', 'stock_vial_opened');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_vial_open_do(uuid, uuid, uuid, text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- Round 3 (REVIEW-W10 M1): stock_dispose (0147 body) with the one-pending-per-batch rule through stock_disposal_blocks (a changed vial
-- request no longer blocks the batch). Nothing else changes.
CREATE OR REPLACE FUNCTION public.stock_dispose(p_key text, p_batch uuid, p_quantity numeric, p_witness uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
  b public.stock_batches;
  d public.stock_disposals;
  t jsonb := public.setting_value_at('SET-43', NULL, clock_timestamp());
  v_cause text;
  v_value bigint;
  v_month bigint;
  v_vial boolean;
  v_level text;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
  v_today date;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_quantity IS NULL OR NOT (p_quantity > 0 AND p_quantity <= 1000000000 AND scale(p_quantity) <= 4)
     OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: disposal' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF NOT FOUND OR b.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  v_cause := public.stock_unfit_reason(b);
  IF v_cause IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the batch is fit' USING ERRCODE = '22023';
  END IF;
  IF p_quantity > b.quantity THEN
    RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: more than the batch holds' USING ERRCODE = 'P0422';
  END IF;
  IF public.stock_disposal_blocks(a.tenant_id, b.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a disposal of this batch is waiting for approval' USING ERRCODE = '55000';
  END IF;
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
  -- Review m3: disposals of one branch serialize here, so the monthly SET-43 sum below sees every earlier one.
  PERFORM pg_advisory_xact_lock(hashtextextended('stock_disposal:' || a.tenant_id::text || ':' || b.branch_id::text, 0));
  v_value := coalesce((SELECT round(p_quantity * c.last_unit_cost)::bigint FROM public.stock_costs c
                        WHERE c.tenant_id = a.tenant_id AND c.branch_id = b.branch_id AND c.item_id = b.item_id), 0);
  v_today := public.stock_local_date(a.tenant_id, b.branch_id, clock_timestamp());
  v_month := coalesce((SELECT sum(x.value_rupiah) FROM public.stock_disposals x
                        WHERE x.tenant_id = a.tenant_id AND x.branch_id = b.branch_id AND x.state IN ('posted','pending_approval')
                          AND date_trunc('month', public.stock_local_date(a.tenant_id, b.branch_id, x.requested_at)) = date_trunc('month', v_today)), 0);
  v_vial := EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id = b.item_id AND i.vial_size IS NOT NULL);
  v_level := CASE WHEN v_value >= (t ->> 'musnah_owner')::bigint THEN 'owner'
                  -- Review m1: an uncosted item (no last_unit_cost) has an unknown value, never "below the threshold".
                  WHEN v_vial OR v_cause <> 'expired' OR v_value >= (t ->> 'musnah_kedua_kejadian')::bigint
                       OR NOT EXISTS (SELECT 1 FROM public.stock_costs c WHERE c.tenant_id = a.tenant_id AND c.branch_id = b.branch_id
                                         AND c.item_id = b.item_id AND c.last_unit_cost IS NOT NULL)
                       OR v_month + v_value >= (t ->> 'musnah_kedua_bulan')::bigint THEN 'second'
                  ELSE 'none' END;
  -- Review m2: the witness never approves, so an owner-level disposal cannot be witnessed by an owner (with one owner it
  -- could never be approved).
  IF v_level = 'owner' AND EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = a.tenant_id AND r.staff_id = p_witness AND r.role = 'owner') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the witness cannot approve this disposal' USING ERRCODE = '22023';
  END IF;
  IF v_level <> 'none' THEN
    v_approval := public.approval_request('disposal', 'stock_disposal', v_id, btrim(p_reason), b.branch_id, v_value);
  END IF;
  BEGIN
    INSERT INTO public.stock_disposals (id, tenant_id, branch_id, item_id, batch_id, quantity, value_rupiah, cause, reason, witness_id, level, state,
                                       approval_id, command_key, requested_by, requested_as, closed_at)
    VALUES (v_id, a.tenant_id, b.branch_id, b.item_id, b.id, p_quantity, v_value, v_cause, btrim(p_reason), p_witness, v_level,
            CASE WHEN v_level = 'none' THEN 'posted' ELSE 'pending_approval' END, v_approval, p_key, a.staff_id, a.role,
            CASE WHEN v_level = 'none' THEN clock_timestamp() END)
    RETURNING * INTO d;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a disposal with this key exists' USING ERRCODE = '23505';
  END;
  IF v_level = 'none' THEN
    PERFORM public.stock_disposal_post(d, a.staff_id, a.role);
  ELSE
    PERFORM public.audit_append('settings_change', 'stock_disposal', d.id, 'success', 'stock_disposal_requested');
  END IF;
  RETURN jsonb_build_object('id', d.id, 'state', d.state, 'level', d.level);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_dispose(text, uuid, numeric, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_dispose(text, uuid, numeric, uuid, text) TO clinic_app;
