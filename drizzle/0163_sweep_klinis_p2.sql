-- HYG-AUDIT-42 wave 8 (klinis P2 sweep, lane w8-klinis).
--
-- (1) DEC-152 (HYG-AUDIT-41 option b): commission batches are finance only. commission_batch_open and commission_batch_submit are
--     re-created from their latest bodies (0102; no later migration replaced them) with the actor roles ARRAY['finance'] instead of
--     ARRAY['finance','manager']; nothing else changes. Same signature, so the grants (clinic_app EXECUTE), SECURITY DEFINER and
--     search_path carry over. The commission_batch approval type (a platform row, 0022; not copied per tenant) loses the manager requester.
--     The batch reader, nav (Rekap Komisi & Batch: owner, finance) and the page already exclude the manager.
--
-- (2) guiding_bc_plans(visit): the Pendampingan "BC Pendamping" card. A BC of the visit's branch reads, per active care plan of the
--     visit's patient at that branch, the active guiding BC and a pending replacement (name, and whether it is the reader). A BC reads
--     only its own guiding_bc_assignments rows under RLS (commission_readable), so the card cannot tell "none" from "another BC" without
--     this definer. No amounts, no staff ids, no clinical content beyond the plan title the BC already reads in plan_options. A reader: the
--     non-locking approval_actor (as plan_options / pendampingan_visit), STABLE. The Pendampingan page calls it after pendampingan_visit has
--     taken the audit lock, so the staff_access lock (tenant_actor_lock) here would invert the staff_access → audit order (REVIEW-W8 M1).

-- (1) DEC-152
CREATE OR REPLACE FUNCTION public.commission_batch_open(p_key text, p_period text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_batch_actor(ARRAY['finance']);
  w record;
  v_id uuid;
BEGIN
  SELECT b.id INTO v_id FROM public.payout_batches b WHERE b.tenant_id = a.tenant_id AND (b.command_key = p_key OR b.period_key = p_period);
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF coalesce(p_period, '') !~ '^\d{4}-(0[1-9]|1[0-2])$' OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  w := public.commission_period(a.tenant_id, p_period);
  IF w.period_end > clock_timestamp() + interval '40 days' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period_in_future' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.payout_batches (tenant_id, period_key, period_start, period_end, closing_day, created_by, command_key)
  VALUES (a.tenant_id, p_period, w.period_start, w.period_end, w.closing_day, a.staff_id, p_key) RETURNING id INTO v_id;
  RETURN v_id;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.commission_batch_submit(p_batch uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_batch_actor(ARRAY['finance']);
  b public.payout_batches;
  v_approval uuid;
  v_total bigint;
BEGIN
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF b.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_draft' USING ERRCODE = '55000';
  END IF;
  IF b.period_end > clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: period_open' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.payout_batches x WHERE x.tenant_id = b.tenant_id AND x.period_start < b.period_start AND x.state IN ('draft','pending_approval')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: earlier_batch_open' USING ERRCODE = '55000';
  END IF;
  -- a draft never holds items or lines (they go with a rejection), so the batch always materializes afresh at submit
  BEGIN
    INSERT INTO public.payout_batch_items (tenant_id, batch_id, staff_id, entitlement_id, amount)
    SELECT e.tenant_id, b.id, e.staff_id, e.id, e.amount FROM public.commission_entitlements e
     WHERE e.tenant_id = b.tenant_id AND e.accrued_at < b.period_end AND e.amount > 0
       AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = e.tenant_id AND i.entitlement_id = e.id);
    -- adjustments up to the period's end, plus a before-payout one made later against an entitlement of this batch (it reduces the unpaid
    -- amount here, r1 P1-7)
    INSERT INTO public.payout_batch_items (tenant_id, batch_id, staff_id, adjustment_id, amount)
    SELECT x.tenant_id, b.id, x.staff_id, x.id, x.amount FROM public.commission_adjustments x
     WHERE x.tenant_id = b.tenant_id
       AND (x.adjusted_at < b.period_end
            OR NOT x.after_payout AND EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = x.tenant_id AND i.batch_id = b.id AND i.entitlement_id = x.entitlement_id))
       AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = x.tenant_id AND i.adjustment_id = x.id);
    INSERT INTO public.payout_batch_lines (tenant_id, batch_id, staff_id, gross, adjustments, carry_forward_in, net_payable, carry_forward_out)
    SELECT b.tenant_id, b.id, s.staff_id, s.gross, s.adj, s.cf_in, greatest(s.gross + s.adj - s.cf_in, 0), greatest(s.cf_in - s.gross - s.adj, 0)
      FROM (SELECT st.staff_id,
                   coalesce(sum(i.amount) FILTER (WHERE i.entitlement_id IS NOT NULL), 0)::bigint AS gross,
                   coalesce(sum(i.amount) FILTER (WHERE i.adjustment_id IS NOT NULL), 0)::bigint AS adj,
                   public.commission_carry_in(b.tenant_id, st.staff_id, b.period_start) AS cf_in
              FROM (SELECT i.staff_id FROM public.payout_batch_items i WHERE i.tenant_id = b.tenant_id AND i.batch_id = b.id
                    UNION
                    SELECT l.staff_id FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.carry_forward_out > 0
                       AND public.commission_carry_in(b.tenant_id, l.staff_id, b.period_start) > 0) st
              LEFT JOIN public.payout_batch_items i ON i.tenant_id = b.tenant_id AND i.batch_id = b.id AND i.staff_id = st.staff_id
             GROUP BY st.staff_id) s;
  END;
  SELECT coalesce(sum(l.net_payable), 0)::bigint INTO v_total FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id;
  v_approval := public.approval_request('commission_batch', 'payout_batch', b.id, 'Batch komisi ' || b.period_key, NULL, NULLIF(v_total, 0));
  UPDATE public.payout_batches SET state = 'pending_approval', approval_id = v_approval, submitted_by = a.staff_id, submitted_at = clock_timestamp()
   WHERE tenant_id = b.tenant_id AND id = b.id;
  RETURN v_approval;
END
$$;--> statement-breakpoint

UPDATE public.approval_types SET requester_roles = '{finance}' WHERE key = 'commission_batch';--> statement-breakpoint

-- (2) guiding_bc_plans
CREATE FUNCTION public.guiding_bc_plans(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role IS DISTINCT FROM 'bc' OR a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the guiding BC' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('plan_id', cp.id, 'title', cp.title,
             'active', (SELECT jsonb_build_object('name', s.display_name, 'mine', g.staff_id = a.staff_id)
                          FROM public.guiding_bc_assignments g JOIN public.staff s ON s.tenant_id = g.tenant_id AND s.id = g.staff_id
                         WHERE g.tenant_id = cp.tenant_id AND g.care_plan_id = cp.id AND g.state = 'active'),
             'pending', (SELECT jsonb_build_object('name', s.display_name, 'mine', g.staff_id = a.staff_id)
                           FROM public.guiding_bc_assignments g JOIN public.staff s ON s.tenant_id = g.tenant_id AND s.id = g.staff_id
                          WHERE g.tenant_id = cp.tenant_id AND g.care_plan_id = cp.id AND g.state = 'pending_approval'))
             ORDER BY cp.created_at, cp.id)
      FROM public.care_plans cp
     WHERE cp.tenant_id = v.tenant_id AND cp.state = 'active' AND cp.branch_id = v.branch_id
       AND cp.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.guiding_bc_plans(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.guiding_bc_plans(uuid) TO clinic_app;--> statement-breakpoint
