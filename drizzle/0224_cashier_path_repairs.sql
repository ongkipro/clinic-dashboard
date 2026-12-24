-- 0224_cashier_path_repairs: b-cash-1
-- Repairs of the cashier's one path (0215), functions only: no table, column or stored row changes. Each body starts from the newest one.
--   kasir_queue                a visit with only a consultation bill (or an addition's) is still ready to bill once the patient chose; the consultation
--                              fee is listed for every visit whose close asks for it, with what it still waits for
--   kasir_visit_lines          'issued': the live bill of the choice
--   cash_shift_unbilled        (0197) the same rule for "a choice without a bill" as the queue, counted per unit
--   visit_package_choice_sale  (0215) a package sold at another branch of the clinic is sold
--   package_reserve            (0098) no session for a service the visit's bill already holds
CREATE OR REPLACE FUNCTION public.kasir_queue(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  b public.branches;
  v_mask boolean := a.role = 'auditor';
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND (x.id = a.branch_id OR a.branch_id IS NULL) ORDER BY x.name, x.id LIMIT 1;
  a.branch_id := b.id;
  RETURN jsonb_build_object('now', clock_timestamp(), 'branch', jsonb_build_object('id', b.id, 'name', b.name), 'role', a.role,
    'ready', coalesce((SELECT jsonb_agg(x.j ORDER BY x.t) FROM (
        SELECT jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, v_mask),
                 'draft_id', (SELECT i.id FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'draft' ORDER BY i.created_at DESC LIMIT 1)) j,
               v.checked_in_at t
          FROM public.visits v
         WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.closed_at IS NULL AND v.selection = 'done'
           -- only the bill of the choice itself hides the visit (invoice_issue's own rule), not its consultation fee or an addition's bill
           AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND public.invoice_is_ordinary(i.tenant_id, i.id))
           AND NOT public.visit_selection_covered(v.tenant_id, v.id)
         ORDER BY v.checked_in_at LIMIT 200) x), '[]'::jsonb),
    'packages', coalesce((SELECT jsonb_agg(x.j ORDER BY x.t) FROM (
        SELECT jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, v_mask),
                 'item_id', c.item_id, 'bc_id', c.chosen_by, 'name', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = c.tenant_id AND cv.item_id = c.item_id
                                                   ORDER BY (cv.state = 'active') DESC, cv.version DESC LIMIT 1)) j, c.chosen_at t
          FROM public.visit_package_choices c JOIN public.visits v ON v.tenant_id = c.tenant_id AND v.id = c.visit_id
         WHERE c.tenant_id = a.tenant_id AND c.branch_id = a.branch_id AND c.withdrawn_at IS NULL AND v.closed_at IS NULL AND public.visit_package_choice_sale(c) IS NULL
         ORDER BY c.chosen_at LIMIT 200) x), '[]'::jsonb),
    -- T-079 (r1 P1-1): consultation visits that owe the fee (the "Pasien Tidak Membeli" route, 17:341), only with SET-6 set.
    'consultation_due', coalesce((SELECT jsonb_agg(x.j ORDER BY x.t) FROM (
        SELECT jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, v_mask),
                 'amount', public.consultation_fee_amount(clock_timestamp()),
                 -- why it is early: the package or the choice still has to be billed (either makes the fee fall away), or the examination is not signed
                 'waits', CASE WHEN EXISTS (SELECT 1 FROM public.visit_package_choices c WHERE c.tenant_id = v.tenant_id AND c.visit_id = v.id AND c.withdrawn_at IS NULL) THEN 'package'
                               WHEN v.selection = 'done' AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued'
                                                                                AND public.invoice_is_ordinary(i.tenant_id, i.id)) THEN 'bill'
                               WHEN NOT EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'signed') THEN 'unsigned' END) j, v.checked_in_at t
          FROM public.visits v
         WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.closed_at IS NULL AND public.consultation_fee_amount(clock_timestamp()) IS NOT NULL
           -- every visit whose close asks for the fee (consultation_fee_on_close), signed or not, so that the close never names a bill nobody can make
           AND public.consultation_visit(v.tenant_id, v.id)
           AND NOT EXISTS (SELECT 1 FROM public.consultation_fees f WHERE f.tenant_id = v.tenant_id AND f.visit_id = v.id)
           AND public.consultation_live_invoice(v.tenant_id, v.id) IS NULL
           AND cardinality(public.consultation_qualifying_lines(v, clock_timestamp())) = 0 AND NOT public.package_on_visit(v.tenant_id, v.id)
         ORDER BY v.checked_in_at LIMIT 200) x), '[]'::jsonb),
    'open', coalesce((SELECT jsonb_agg(public.kasir_invoice_row(i, v_mask) ORDER BY i.issued_at)
        FROM (SELECT * FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.branch_id = a.branch_id AND i.state = 'issued'
                AND public.kasir_outstanding(i.tenant_id, i.id) > 0 ORDER BY i.issued_at LIMIT 200) i), '[]'::jsonb),
    'recent', coalesce((SELECT jsonb_agg(public.kasir_invoice_row(i, v_mask) ORDER BY i.issued_at DESC)
        FROM (SELECT * FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.branch_id = a.branch_id AND i.state IN ('issued','void')
                AND i.issued_at >= clock_timestamp() - interval '2 days' AND public.kasir_outstanding(i.tenant_id, i.id) = 0
              ORDER BY i.issued_at DESC LIMIT 50) i), '[]'::jsonb));
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.kasir_visit_lines(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  v public.visits;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND v.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  -- each row's id for a product a line can link exactly (integer quantity), and whether a live line bills it, in the row order of 'lines'
  RETURN jsonb_build_object('visit_id', v.id, 'branch_id', v.branch_id, 'closed', v.closed_at IS NOT NULL,
      'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, a.role = 'auditor'),
      -- the live bill of the choice itself, however old; never the consultation fee, an addition or a substitution
      'issued', (SELECT public.kasir_invoice_row(i, a.role = 'auditor') FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued'
                    AND public.invoice_is_ordinary(i.tenant_id, i.id) ORDER BY i.issued_at DESC, i.id LIMIT 1),
      'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', cv.item_id, 'name', cv.name, 'kind', si.kind, 'quantity', ceil(si.quantity)::integer,
                                   'price', public.catalog_branch_price(cv.item_id, v.branch_id, clock_timestamp()),
                                   'selection_item_id', CASE WHEN si.kind = 'product' AND si.quantity = trunc(si.quantity) THEN si.id END,
                                   'billed', EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices x ON x.tenant_id = il.tenant_id AND x.id = il.invoice_id
                                                      WHERE il.tenant_id = si.tenant_id AND il.selection_item_id = si.id AND x.state = 'issued'),
                                   'session', EXISTS (SELECT 1 FROM public.visit_session_cover(si.tenant_id, si.visit_id) c WHERE c.selection_item_id = si.id)) ORDER BY si.id)
                           FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
                          WHERE si.tenant_id = v.tenant_id AND si.visit_id = v.id), '[]'::jsonb));
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.visit_package_choice_sale(c public.visit_package_choices) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT i.id FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
   WHERE l.tenant_id = c.tenant_id AND l.item_id = c.item_id AND i.state = 'issued' AND i.issued_at >= c.chosen_at
     AND i.patient_id = ANY (public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, c.patient_id)))
   ORDER BY i.issued_at, i.id LIMIT 1
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.cash_shift_unbilled(p_shift uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  s public.cash_shifts;
  v_fee boolean;
BEGIN
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift
     AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) AND (a.role <> 'fo_cashier' OR x.cashier_id = a.staff_id);
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  IF s.state = 'closed' THEN
    RETURN '[]'::jsonb;
  END IF;
  v_fee := public.consultation_fee_amount(clock_timestamp()) IS NOT NULL;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('visit_id', x.id, 'checked_in_at', x.checked_in_at, 'why', x.why,
                            'patient', public.kasir_patient_json(x.tenant_id, x.patient_id, a.role = 'auditor'),
                            'draft_id', (SELECT i.id FROM public.invoices i WHERE i.tenant_id = x.tenant_id AND i.visit_id = x.id AND i.state = 'draft' ORDER BY i.created_at DESC LIMIT 1))
                            ORDER BY x.checked_in_at, x.id)
      FROM (SELECT v.id, v.tenant_id, v.patient_id, v.checked_in_at,
                   CASE WHEN public.treatment_unbilled_counted(v)
                          THEN CASE WHEN v.selection = 'done' THEN 'treatment' ELSE 'unselected' END
                        WHEN public.addition_unbilled_counted(v.tenant_id, v.id) THEN 'addition'
                        -- per unit, as in the queue: two of one service and one session leave one to bill
                        WHEN NOT b.billed AND v.selection = 'done' AND EXISTS (SELECT 1 FROM public.selection_items si WHERE si.tenant_id = v.tenant_id AND si.visit_id = v.id)
                             AND NOT public.visit_selection_covered(v.tenant_id, v.id) THEN 'selection'
                        WHEN v_fee AND v.doctor = 'done' AND public.consultation_visit(v.tenant_id, v.id)
                             AND NOT EXISTS (SELECT 1 FROM public.consultation_fees f WHERE f.tenant_id = v.tenant_id AND f.visit_id = v.id)
                             AND public.consultation_live_invoice(v.tenant_id, v.id) IS NULL
                             AND cardinality(public.consultation_qualifying_lines(v, clock_timestamp())) = 0 AND NOT public.package_on_visit(v.tenant_id, v.id) THEN 'consultation' END AS why
              FROM public.visits v
              CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued'
                                             AND public.invoice_is_ordinary(i.tenant_id, i.id)) AS billed) b
             WHERE v.tenant_id = s.tenant_id AND v.branch_id = s.branch_id AND v.closed_at IS NULL AND v.doctor <> 'in_progress' AND v.treatment <> 'in_progress'
             ) x
     WHERE x.why IS NOT NULL), '[]'::jsonb);
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.package_reserve(p_key text, p_package uuid, p_visit uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.package_actor(ARRAY['fo_cashier','manager']);
  v public.visits;
  pk public.packages;
  s public.package_sessions;
  v_service uuid;
  v_need bigint;
  v_billed bigint;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'service_item_id' <> '{}'::jsonb
     OR p ? 'service_item_id' AND coalesce(p ->> 'service_item_id', '') !~ '^[0-9a-fA-F-]{36}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reserve' USING ERRCODE = '22023';
  END IF;
  v_service := (p ->> 'service_item_id')::uuid;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit AND x.branch_id = a.branch_id FOR UPDATE;
  IF NOT FOUND OR v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  pk := public.package_locked(a.tenant_id, p_package);
  -- T-082 (PR-93, DATA-67): the visit's patient is the owner's or an active beneficiary of a sharing package, checked under the
  -- package row lock (package_locked) together with the paid value below, so two beneficiaries never reserve beyond it.
  IF NOT public.package_patient_may_use(pk.tenant_id, pk.id, v.patient_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: package not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM 1 FROM public.package_sessions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id ORDER BY x.seq FOR UPDATE;
  SELECT * INTO s FROM public.package_sessions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id AND x.state = 'available'
     AND (v_service IS NULL OR x.service_item_id = v_service) ORDER BY x.seq LIMIT 1;
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_SESSION_NOT_UNLOCKED: no_session' USING ERRCODE = 'P0422';
  END IF;
  -- The visit's bill already holds this service (not refunded in full) and no unit of it is left for a session: the patient would pay with money and with the
  -- session. Same visit lock as invoice_issue, so of a bill and a reservation at the same moment only the first stands. Before a bill, or before the choice is
  -- confirmed (which item the bill pays is then open), nothing changes.
  SELECT coalesce(sum(l.quantity), 0) INTO v_billed FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
   WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND NOT i.consultation AND l.item_id = s.service_item_id AND l.substitution_id IS NULL
     AND NOT public.consultation_line_refunded(l.tenant_id, l.id, NULL, NULL);
  IF v_billed > 0 AND EXISTS (SELECT 1 FROM public.selections c WHERE c.tenant_id = v.tenant_id AND c.visit_id = v.id) AND v_billed + (SELECT count(*) FROM public.package_sessions x WHERE x.tenant_id = v.tenant_id AND x.reserved_visit_id = v.id AND x.service_item_id = s.service_item_id
                                     AND x.state IN ('reserved','redeemed','reversed'))
     >= (SELECT coalesce(sum(ceil(si.quantity)), 0) FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
          WHERE si.tenant_id = v.tenant_id AND si.visit_id = v.id AND si.kind = 'service' AND cv.item_id = s.service_item_id)
      + (SELECT coalesce(sum(t.qty), 0) FROM public.clinical_requests q JOIN public.plan_items t ON t.tenant_id = q.tenant_id AND t.id = q.added_item_id
           JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
          WHERE q.tenant_id = v.tenant_id AND q.visit_id = v.id AND cv.item_id = s.service_item_id AND public.addition_of_visit(v.tenant_id, v.id, t.id)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: service_billed' USING ERRCODE = '55000';
  END IF;
  v_need := public.package_taken(pk) + s.allocated_value - public.package_paid(pk);
  IF v_need > 0 THEN
    RAISE EXCEPTION 'ERR_SESSION_NOT_UNLOCKED: need %', v_need USING ERRCODE = 'P0422';
  END IF;
  UPDATE public.package_sessions SET state = 'reserved', reserved_visit_id = v.id, beneficiary_patient_id = public.patient_canonical(v.tenant_id, v.patient_id),
         version = version + 1 WHERE tenant_id = s.tenant_id AND id = s.id;
  PERFORM public.package_sync_vat(pk.tenant_id, pk.id, clock_timestamp());
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (pk.tenant_id, v.branch_id, 'SessionReserved', 'package_session', s.id, a.staff_id, a.role,
          jsonb_build_object('session_id', s.id, 'package_id', pk.id, 'visit_id', v.id));
  PERFORM public.audit_append('settings_change', 'package_session', s.id, 'success', 'session_reserved');
  RETURN jsonb_build_object('session_id', s.id);
END
$$;
