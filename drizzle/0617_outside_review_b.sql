-- 0617_outside_review_b: rreviewtwo
-- Outside review of 25 December, batch b (REVIEW-batch-1225-b.md): seven functions replaced on their live bodies, same arguments and rights. Nothing stored changes.
-- target_plans_selected (on 0615): an item that was taken back is no purchase, so the choice before it is the last one again
CREATE OR REPLACE FUNCTION public.target_plans_selected(p_tenant uuid, p_staff uuid, p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT count(*)::integer FROM (
    SELECT cp.id,
           (SELECT s FROM public.selections s JOIN public.selection_items si ON si.tenant_id = s.tenant_id AND si.selection_id = s.id
              JOIN public.plan_items pi ON pi.tenant_id = si.tenant_id AND pi.id = si.plan_item_id
             WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.removed_at IS NULL AND NOT public.selection_item_withdrawn(si.tenant_id, si.id)
             ORDER BY s.confirmed_at DESC, s.id DESC LIMIT 1) AS s_last
      FROM public.care_plans cp
     WHERE cp.tenant_id = p_tenant AND cp.state IN ('active','completed')
       -- 0187: the last selection decides, so only a plan with a selection in the window can count
       AND cp.id IN (SELECT pi.plan_id FROM public.selections s JOIN public.selection_items si ON si.tenant_id = s.tenant_id AND si.selection_id = s.id
                       JOIN public.plan_items pi ON pi.tenant_id = si.tenant_id AND pi.id = si.plan_item_id AND pi.removed_at IS NULL
                      WHERE s.tenant_id = p_tenant AND s.confirmed_at >= p_from AND s.confirmed_at < p_to AND NOT public.selection_item_withdrawn(si.tenant_id, si.id))
       AND EXISTS (SELECT 1 FROM public.plan_items pi WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.removed_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public.plan_items pi WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.removed_at IS NULL
                         AND coalesce((SELECT sum(si.quantity) FROM public.selection_items si WHERE si.tenant_id = pi.tenant_id AND si.plan_item_id = pi.id AND NOT public.selection_item_withdrawn(si.tenant_id, si.id)), 0) < pi.qty)
  ) x
  WHERE (x.s_last).confirmed_at >= p_from AND (x.s_last).confirmed_at < p_to
    AND coalesce((x.s_last).closing_bc_staff_id,
                 (SELECT sa.closing_bc_staff_id FROM public.commission_sale_attributions sa JOIN public.invoices i ON i.tenant_id = sa.tenant_id AND i.id = sa.invoice_id
                   WHERE sa.tenant_id = p_tenant AND i.visit_id = (x.s_last).visit_id AND sa.state = 'active' AND NOT i.consultation
                   ORDER BY i.issued_at DESC, i.id DESC LIMIT 1),
                 (x.s_last).guiding_bc_staff_id,
                 (SELECT g.staff_id FROM public.guiding_bc_assignments g WHERE g.tenant_id = p_tenant AND g.care_plan_id = x.id AND g.state IN ('active','superseded')
                     AND g.effective_from <= (x.s_last).confirmed_at AND (g.effective_to IS NULL OR g.effective_to > (x.s_last).confirmed_at)
                   ORDER BY g.effective_from DESC, g.id DESC LIMIT 1)) = p_staff
$function$;
--> statement-breakpoint
-- target_closing_value (on 0600): the money of one stopped treatment leaves one line, the line that it was given on
CREATE OR REPLACE FUNCTION public.target_closing_value(p_tenant uuid, p_staff uuid, p_from timestamp with time zone, p_to timestamp with time zone, p_branch uuid DEFAULT NULL::uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH hit AS MATERIALIZED ( -- 0187: the lines with a flow in the window; every other line's net is 0
    SELECT a.invoice_line_id AS id FROM public.payment_allocations a
     WHERE a.tenant_id = p_tenant AND NOT a.is_simulated AND a.created_at >= p_from AND a.created_at < p_to AND a.invoice_line_id IS NOT NULL
    UNION SELECT d.applied_line_id FROM public.booking_deposits d
     WHERE d.tenant_id = p_tenant AND d.state = 'applied' AND d.decided_at >= p_from AND d.decided_at < p_to
    UNION SELECT rl.invoice_line_id FROM public.payment_allocations a JOIN public.receivable_lines rl ON rl.tenant_id = a.tenant_id AND rl.receivable_id = a.receivable_id
     WHERE a.tenant_id = p_tenant AND NOT a.is_simulated AND a.created_at >= p_from AND a.created_at < p_to
    UNION SELECT r.invoice_line_id FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND r.paid_at >= p_from AND r.paid_at < p_to
    UNION SELECT l.id FROM public.balance_entries b JOIN public.treatment_executions e ON e.tenant_id = b.tenant_id AND e.id = b.source_id
      JOIN public.invoices i ON i.tenant_id = e.tenant_id AND i.visit_id = e.visit_id JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
     WHERE b.tenant_id = p_tenant AND b.kind = 'from_interrupted_treatment' AND b.source_kind = 'treatment_execution' AND b.created_at >= p_from AND b.created_at < p_to
    UNION SELECT pk.invoice_line_id FROM public.package_substitutions ps JOIN public.packages pk ON pk.tenant_id = ps.tenant_id AND pk.id = ps.package_id
     WHERE ps.tenant_id = p_tenant AND ps.state = 'approved' AND ps.decided_at >= p_from AND ps.decided_at < p_to
    UNION SELECT pk.invoice_line_id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.closed_at >= p_from AND pk.closed_at < p_to
    UNION SELECT pk.invoice_line_id FROM public.package_session_reversals r JOIN public.packages pk ON pk.tenant_id = r.tenant_id AND pk.id = r.package_id -- 0225
     WHERE r.tenant_id = p_tenant AND r.balance_entry_id IS NOT NULL AND r.decided_at >= p_from AND r.decided_at < p_to AND pk.invoice_line_id IS NOT NULL
  ), lines AS (
    SELECT l.* FROM hit JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = hit.id JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
     WHERE i.tenant_id = p_tenant AND i.state = 'issued' AND NOT i.counter AND NOT i.consultation
       AND (p_branch IS NULL OR i.sold_branch_id = p_branch)
       -- 0187: judged once per catalog version; and a staff member without an attributed sale reads no line
       AND l.catalog_version_id IN (SELECT cv.id FROM public.catalog_versions cv WHERE cv.tenant_id = p_tenant AND 'closing_bc' = ANY (public.commission_item_scopes(cv.tenant_id, cv.id)))
       AND EXISTS (SELECT 1 FROM public.commission_sale_attributions sa WHERE sa.tenant_id = p_tenant AND sa.state = 'active' AND sa.closing_bc_staff_id = p_staff)
       AND EXISTS (SELECT 1 FROM public.commission_sale_attributions sa WHERE sa.tenant_id = i.tenant_id AND sa.invoice_id = i.id AND sa.state = 'active'
                     AND sa.closing_bc_staff_id = p_staff)
       AND NOT EXISTS (SELECT 1 FROM public.receivable_lines rl JOIN public.write_offs w ON w.tenant_id = rl.tenant_id AND w.receivable_id = rl.receivable_id
                        WHERE rl.tenant_id = l.tenant_id AND rl.invoice_line_id = l.id)
  ), flows AS (
    -- inflows: allocations (not simulated), applied deposits, the receivable share collected in the window
    SELECT (SELECT coalesce(sum(a.amount - a.vat_portion), 0) FROM public.payment_allocations a
             WHERE a.tenant_id = l.tenant_id AND a.invoice_line_id = l.id AND NOT a.is_simulated AND a.created_at >= p_from AND a.created_at < p_to)
         + (SELECT coalesce(sum(d.amount - d.vat_amount), 0) FROM public.booking_deposits d
             WHERE d.tenant_id = l.tenant_id AND d.applied_line_id = l.id AND d.state = 'applied' AND d.decided_at >= p_from AND d.decided_at < p_to)
         + coalesce((SELECT sum(public.target_net(public.target_collected_share(rl.tenant_id, rl.receivable_id, rl.invoice_line_id, p_to)
                                                 - public.target_collected_share(rl.tenant_id, rl.receivable_id, rl.invoice_line_id, p_from), l))
                       FROM public.receivable_lines rl WHERE rl.tenant_id = l.tenant_id AND rl.invoice_line_id = l.id), 0)
         -- reductions: paid refunds; interrupted moves of an execution matched to this line; cheaper substitutions; package closes
         - (SELECT coalesce(sum(r.amount - r.vat_reversed), 0) FROM public.refunds r
             WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state = 'paid' AND r.paid_at >= p_from AND r.paid_at < p_to)
         - coalesce((SELECT sum(public.target_net(b.amount, l)) FROM public.balance_entries b
                       JOIN public.treatment_executions e ON e.tenant_id = b.tenant_id AND e.id = b.source_id
                       JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                      WHERE b.tenant_id = l.tenant_id AND b.kind = 'from_interrupted_treatment' AND b.source_kind = 'treatment_execution'
                        AND b.created_at >= p_from AND b.created_at < p_to AND e.visit_id = i.visit_id AND l.substitution_id IS NULL
                        AND public.commission_execution_line(e.tenant_id, e.id) = l.id), 0)
         - coalesce((SELECT sum(public.target_net(-ps.difference, l)) FROM public.package_substitutions ps JOIN public.packages pk ON pk.tenant_id = ps.tenant_id AND pk.id = ps.package_id
                      WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id AND ps.state = 'approved' AND ps.difference < 0
                        AND ps.decided_at >= p_from AND ps.decided_at < p_to), 0)
         - coalesce((SELECT sum(public.target_net(greatest(0, public.package_paid(pk)
                                   - (SELECT coalesce(sum(s.allocated_value), 0) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id
                                        AND (s.state = 'redeemed' OR s.state = 'reversed' AND s.reversed_at >= pk.closed_at))), l)) -- 0225: as it was at the close
                       FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id AND pk.state IN ('expired','cancelled')
                        AND pk.closed_at >= p_from AND pk.closed_at < p_to), 0)
         -- 0225: a session of a closed package corrected in the window: its value went to the balance
         - coalesce((SELECT sum(public.target_net(r.amount, l)) FROM public.package_session_reversals r JOIN public.packages pk ON pk.tenant_id = r.tenant_id AND pk.id = r.package_id
                      WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id AND r.balance_entry_id IS NOT NULL AND r.decided_at >= p_from AND r.decided_at < p_to), 0) AS net
      FROM lines l
  )
  SELECT greatest(0, coalesce(sum(net), 0))::bigint FROM flows
$function$;
--> statement-breakpoint
-- consent_credential_lapsed (on 0447): a certificate that was renewed did not run out; something else is missing
CREATE OR REPLACE FUNCTION public.consent_credential_lapsed(p_tenant uuid, p_staff uuid, p_branch uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH b AS (SELECT (clock_timestamp() AT TIME ZONE timezone)::date AS d FROM public.branches WHERE tenant_id = p_tenant AND id = p_branch)
  SELECT EXISTS (
    SELECT 1 FROM public.staff_credentials s JOIN public.staff_credentials p ON p.tenant_id = s.tenant_id AND p.staff_id = s.staff_id AND p.profession = s.profession, b
     WHERE s.tenant_id = p_tenant AND s.staff_id = p_staff AND s.kind = 'str' AND s.state = 'verified'
       AND p.kind IN ('sip','sipp','sipa') AND p.branch_id = p_branch AND p.state = 'verified'
       AND s.valid_from <= b.d AND p.valid_from <= b.d
       AND (s.expires_on < b.d OR p.expires_on < b.d))
      -- a therapist's certificate that ran out (only asked when no valid paper was found)
      OR EXISTS (SELECT 1 FROM public.staff_credentials c, b WHERE c.tenant_id = p_tenant AND c.staff_id = p_staff AND c.kind = 'sertifikat' AND c.state = 'verified'
                    AND c.valid_from <= b.d AND c.expires_on < b.d
                    AND NOT EXISTS (SELECT 1 FROM public.staff_credentials n WHERE n.tenant_id = c.tenant_id AND n.staff_id = c.staff_id AND n.kind = 'sertifikat' AND n.state = 'verified'
                                      AND n.valid_from <= b.d AND (n.expires_on IS NULL OR n.expires_on >= b.d)))
$function$;
--> statement-breakpoint
-- goods_elsewhere (on 0496): the date is that of goods which can be sent, so not of a closed depot
CREATE OR REPLACE FUNCTION public.goods_elsewhere()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.stock_reader();
BEGIN
  IF a.role NOT IN ('pharmacist','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not ask for goods' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id) FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id <> a.branch_id), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'name', lb.name, 'unit', i.unit, 'here', public.stock_free(a.tenant_id, a.branch_id, i.id)) ORDER BY lb.name, i.id)
        FROM public.stock_items i CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb WHERE i.tenant_id = a.tenant_id AND i.active), '[]'::jsonb),
    'stock', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', x.item_id, 'branch_id', x.branch_id, 'free', x.free, 'expiry', x.expiry)) FROM (
        SELECT b.item_id, b.branch_id, min(b.expiry) AS expiry, public.stock_free(a.tenant_id, b.branch_id, b.item_id) AS free
          FROM public.stock_batches b JOIN public.batch_holdings h ON h.tenant_id = b.tenant_id AND h.batch_id = b.id AND h.quantity > 0 JOIN public.depots d ON d.tenant_id = h.tenant_id AND d.id = h.depot_id AND d.kind <> 'ruang' AND d.active
         WHERE b.tenant_id = a.tenant_id AND b.branch_id <> a.branch_id AND b.quantity > 0 AND public.stock_unfit_reason(b) IS NULL GROUP BY b.item_id, b.branch_id) x WHERE x.free > 0), '[]'::jsonb));
END
$function$;
--> statement-breakpoint
-- stock_recalled_at (on 0558): made stock counts as recalled from the hour its ingredient was, also when it is recalled itself later
CREATE OR REPLACE FUNCTION public.stock_recalled_at(b stock_batches)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT least(CASE WHEN b.state = 'recalled' THEN b.held_at END,
    (SELECT min(i.held_at) FROM public.stock_making_of(b) m JOIN public.stock_making_lines l ON l.tenant_id = m.tenant_id AND l.making_id = m.id
            JOIN public.stock_batches i ON i.tenant_id = l.tenant_id AND i.id = l.batch_id WHERE i.state = 'recalled'))
$function$;
--> statement-breakpoint
-- material_consume (on 0558): goods used by estimate name no batch; the batches that were given out for the line are asked instead
CREATE OR REPLACE FUNCTION public.material_consume(p_key text, p_request uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.material_actor(ARRAY['doctor','nurse','therapist']);
  r public.material_requests := public.material_request_locked(a.tenant_id, a.branch_id, p_request);
  v_id uuid;
  v_l record;
  v_al record;
  v_qty numeric;
  v_batches uuid[];
  v_takes numeric[];
  v_found boolean;
  v_at timestamptz;
  v_use text;
  v_open numeric;
  v_vial uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: consumption' USING ERRCODE = '22023';
  END IF;
  IF r.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: request %', r.state USING ERRCODE = '55000';
  END IF;
  IF p ? 'lines' THEN
    -- One line may be used from several batches: then every row names its batch, each batch once. The other rules are those of material_lines_checked.
    IF EXISTS (SELECT 1 FROM public.material_payload_lines(a.tenant_id, r.id, p -> 'lines') x
                WHERE x.request_line_id IS NULL OR x.quantity IS NULL OR scale(x.quantity) > 4 OR x.quantity > 1000000000 OR x.quantity < 0)
       OR EXISTS (SELECT 1 FROM public.material_payload_lines(a.tenant_id, r.id, p -> 'lines') x
                   GROUP BY x.request_line_id HAVING count(*) > 1 AND count(DISTINCT x.batch_id) < count(*)) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END IF;
  END IF;
  BEGIN
    INSERT INTO public.material_consumptions (tenant_id, branch_id, request_id, command_key, consumed_by, consumed_as)
    VALUES (a.tenant_id, r.branch_id, r.id, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    IF EXISTS (SELECT 1 FROM public.material_consumptions c WHERE c.tenant_id = a.tenant_id AND c.request_id = r.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the request was already consumed' USING ERRCODE = '55000';
    END IF;
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a consumption with this key exists' USING ERRCODE = '23505';
  END;
  FOR v_l IN SELECT * FROM public.material_request_lines y WHERE y.tenant_id = r.tenant_id AND y.request_id = r.id ORDER BY y.id LOOP
    v_found := false;
    IF p ? 'lines' THEN
      SELECT array_agg(z.batch_id ORDER BY z.batch_id), array_agg(z.quantity ORDER BY z.batch_id), sum(z.quantity) INTO v_batches, v_takes, v_qty
        FROM public.material_payload_lines(a.tenant_id, r.id, p -> 'lines') z WHERE z.request_line_id = v_l.id;
      v_found := v_takes IS NOT NULL;
    END IF;
    IF NOT v_found THEN
      v_qty := (SELECT coalesce(sum(g.free), 0) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id);
      v_batches := ARRAY[NULL::uuid];
      v_takes := ARRAY[v_qty];
    END IF;
    IF v_l.material_class = 'bulk' THEN
      IF v_batches[1] IS NOT NULL THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: a bulk line names no batch' USING ERRCODE = '22023';
      END IF;
      -- Impl review ce8d7903 P1: a bulk line handed to the room count must still hold its whole issue (no return or
      -- waste on it, pending or decided), and the estimate cannot exceed what is open on the line.
      IF v_qty > 0 AND (EXISTS (SELECT 1 FROM public.material_return_lines r0 WHERE r0.tenant_id = a.tenant_id AND r0.request_line_id = v_l.id)
                        OR EXISTS (SELECT 1 FROM public.material_waste_lines w0 WHERE w0.tenant_id = a.tenant_id AND w0.request_line_id = v_l.id)) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a returned or wasted bulk line cannot be consumed' USING ERRCODE = '55000';
      END IF;
      IF v_qty > (SELECT coalesce(sum(g.free), 0) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id) THEN
        RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: more than was issued and is still open on the line' USING ERRCODE = 'P0422';
      END IF;
      INSERT INTO public.material_consumption_lines (tenant_id, branch_id, request_id, consumption_id, request_line_id, item_id, batch_id, quantity, class_used, estimated)
      VALUES (a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, NULL, v_qty, 'bulk', true);
    ELSIF v_qty = 0 THEN
      INSERT INTO public.material_consumption_lines (tenant_id, branch_id, request_id, consumption_id, request_line_id, item_id, batch_id, quantity, class_used, estimated)
      VALUES (a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, NULL, 0, v_l.material_class, false);
    ELSE
      IF v_l.material_class = 'precise' AND v_batches[1] IS NULL AND (SELECT count(*) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id AND g.free > 0) > 1
         AND v_qty <> (SELECT sum(g.free) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: a precise line names its batch' USING ERRCODE = '22023';
      END IF;
      FOR i IN 1 .. cardinality(v_takes) LOOP
        FOR v_al IN SELECT * FROM public.material_allocate(a.tenant_id, r.id, v_l.id, v_batches[i], v_takes[i]) LOOP
          INSERT INTO public.material_consumption_lines (tenant_id, branch_id, request_id, consumption_id, request_line_id, item_id, batch_id, quantity, class_used, estimated)
          VALUES (a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, v_al.batch_id, v_al.take, v_l.material_class, false);
        END LOOP;
      END LOOP;
    END IF;
  END LOOP;
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = a.tenant_id
     AND b.id IN (SELECT c.batch_id FROM public.material_consumption_lines c WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id) ORDER BY b.id FOR UPDATE;
  PERFORM 1 FROM public.batch_holdings h WHERE h.tenant_id = a.tenant_id AND h.depot_id = r.room_depot_id
     AND h.batch_id IN (SELECT c.batch_id FROM public.material_consumption_lines c WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id) ORDER BY h.id FOR UPDATE;
  -- 0190: what is used beyond the sealed stock came from the open vial, which must have been within its use-by when the treatment started.
  -- A vial whose disposal waits is refused by material_vial_take; its decision cannot commit in between (tenant_actor_lock: one command per
  -- tenant at a time).
  v_at := coalesce((SELECT max(x.started_at) FROM public.treatment_executions x WHERE x.tenant_id = r.tenant_id AND x.visit_id = r.visit_id
                       AND (x.material_request_id = r.id OR x.plan_item_id = r.plan_item_id)),
                   (SELECT c.consumed_at FROM public.material_consumptions c WHERE c.tenant_id = a.tenant_id AND c.id = v_id));
  IF EXISTS (SELECT 1 FROM (SELECT c.batch_id, sum(c.quantity) q FROM public.material_consumption_lines c
                             WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id IS NOT NULL GROUP BY c.batch_id) c
               JOIN public.opened_vials v ON v.tenant_id = a.tenant_id AND v.batch_id = c.batch_id AND v.depot_id = r.room_depot_id AND v.state = 'open'
               JOIN public.batch_holdings h ON h.tenant_id = v.tenant_id AND h.batch_id = v.batch_id AND h.depot_id = v.depot_id
              WHERE v.use_by <= v_at AND h.quantity >= c.q AND h.quantity - v.remaining < c.q
                AND NOT EXISTS (SELECT 1 FROM public.stock_disposals d WHERE d.tenant_id = v.tenant_id AND d.vial_id = v.id AND d.state = 'pending_approval')) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: vial_lapsed' USING ERRCODE = 'P0422';
  END IF;
  -- 0558: recalled before the treatment began (without a treatment: before now). One that was under way keeps its true record, so the patient is found.
  IF EXISTS (SELECT 1 FROM public.material_consumption_lines c JOIN public.stock_batches b ON b.tenant_id = c.tenant_id AND b.id = c.batch_id
              WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.quantity > 0 AND public.stock_recalled_at(b) <= v_at)
     OR EXISTS (SELECT 1 FROM public.material_consumption_lines c JOIN public.material_batch_ledger(a.tenant_id, r.id) g ON g.request_line_id = c.request_line_id AND g.free > 0
                  JOIN public.stock_batches b ON b.tenant_id = a.tenant_id AND b.id = g.batch_id
                 WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id IS NULL AND c.quantity > 0 AND public.stock_recalled_at(b) <= v_at) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: recalled_in_room' USING ERRCODE = 'P0422';
  END IF;
  -- 0217 (STOCK-07): this use takes from an opened vial (material_vial_take empties the open vial first) that another patient already had.
  v_use := (SELECT max(s.patient_use) FROM public.material_vial_shared(a.tenant_id, r.id) s
             WHERE NOT (s.patient_use = 'one' AND s.reason)
               AND EXISTS (SELECT 1 FROM public.material_consumption_lines c WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id = s.batch_id AND c.quantity > 0));
  IF v_use IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: %', CASE v_use WHEN 'tool' THEN 'tool_second_patient' ELSE 'vial_second_patient' END USING ERRCODE = 'P0422';
  END IF;
  FOR v_al IN SELECT c.batch_id, sum(c.quantity) q FROM public.material_consumption_lines c
             WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id IS NOT NULL GROUP BY c.batch_id ORDER BY c.batch_id LOOP
    v_vial := NULL;
    SELECT v.id, v.remaining INTO v_vial, v_open FROM public.opened_vials v WHERE v.tenant_id = a.tenant_id AND v.batch_id = v_al.batch_id AND v.depot_id = r.room_depot_id AND v.state = 'open';
    PERFORM public.material_vial_take(a.tenant_id, v_al.batch_id, r.room_depot_id, v_al.q);
    v_open := CASE WHEN v_vial IS NULL THEN 0 ELSE v_open - (SELECT v.remaining FROM public.opened_vials v WHERE v.tenant_id = a.tenant_id AND v.id = v_vial) END;
    PERFORM public.stock_move_depot(a.tenant_id, v_al.batch_id, r.room_depot_id, 'consume', -v_al.q, NULL, 'material_consumption', v_id, a.staff_id, a.role, NULL);
    PERFORM public.material_vial_opened(a.tenant_id, v_al.batch_id, r.room_depot_id, v_al.q - v_open, v_at, a.staff_id, a.role);
  END LOOP;
  PERFORM public.material_request_settle(a.tenant_id, r.id);
  PERFORM public.audit_append('settings_change', 'material_request', r.id, 'success', 'material_consumed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (r.branch_id, 'StockConsumed', 'material_request', r.id, jsonb_build_object('request_id', r.id, 'consumption_id', v_id));
  RETURN v_id;
END
$function$;
--> statement-breakpoint
-- stock_waits_arrive (on 0485): goods that a paid patient waits for are not offered to somebody who has not paid; paid goods count once for merged records
CREATE OR REPLACE FUNCTION public.stock_waits_arrive(p_tenant uuid, p_branch uuid, p_item uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
-- Shares out what is there: who paid first, then in the order of asking. Each wish is told once.
DECLARE
  w record;
  v_left numeric;
  v_owed numeric := 0;
  v_n integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.stock_waits x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.item_id = p_item AND x.state = 'waiting') THEN
    RETURN 0;
  END IF;
  PERFORM 1 FROM public.stock_waits x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.item_id = p_item AND x.state <> 'closed' ORDER BY x.id FOR UPDATE;
  -- what a person paid counts once, also with a wish on each of two merged records: with the first of them
  v_left := public.stock_fit_quantity(p_tenant, p_branch, p_item)
    - coalesce((SELECT sum(d.quantity) FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.branch_id = p_branch AND d.stock_item_id = p_item AND d.state IN ('queued','prepared') AND public.dispensing_holds_stock(d)), 0)
    + coalesce((SELECT sum(y.paid) FROM (SELECT DISTINCT ON (public.patient_canonical(x.tenant_id, x.patient_id)) public.stock_wait_paid(x) AS paid
                                           FROM public.stock_waits x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.item_id = p_item AND x.state <> 'closed'
                                          ORDER BY public.patient_canonical(x.tenant_id, x.patient_id), x.created_at, x.id) y), 0);
  FOR w IN SELECT q.id, q.state, q.paid > 0 AS owed, CASE WHEN q.paid > 0 THEN q.paid ELSE q.quantity END AS need
             FROM (SELECT x.*, CASE WHEN row_number() OVER (PARTITION BY public.patient_canonical(x.tenant_id, x.patient_id) ORDER BY x.created_at, x.id) = 1 THEN public.stock_wait_paid(x) ELSE 0 END AS paid
                     FROM public.stock_waits x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.item_id = p_item AND x.state <> 'closed') q
            ORDER BY q.paid > 0 DESC, q.state = 'arrived' DESC, q.created_at, q.id LOOP
    IF w.need > v_left - (CASE WHEN w.owed THEN 0 ELSE v_owed END) THEN
      v_owed := v_owed + CASE WHEN w.owed THEN w.need ELSE 0 END; -- paid and not yet enough: what is there stays for this patient, another paid one may have it, nobody else
      CONTINUE;
    END IF;
    v_left := v_left - w.need;
    CONTINUE WHEN w.state = 'arrived';
    UPDATE public.stock_waits SET state = 'arrived', arrived_at = clock_timestamp() WHERE tenant_id = p_tenant AND id = w.id;
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id) VALUES (p_tenant, 'stock_arrived', 'fo_cashier', p_branch, 'stock_wait', w.id);
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$function$;
