-- HYG-AUDIT-39 wave 7 (kasir / money P2 sweep, lane w7-kasir). Two Kasir readers re-created from their latest bodies with one more key
-- each; same signature, so the grants, SECURITY DEFINER, search_path and the reader guard (kasir_reader) carry over unchanged. No writer
-- changes: the write commands they feed already exist and keep their own role, branch and idempotency checks.

-- (1) control_list (re-created from 0095): + 'complaints' for the Kasir "Bebaskan" complaint waiver (PR-12, PR-43, B-02).
CREATE OR REPLACE FUNCTION public.control_list(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  v_patient uuid;
BEGIN
  SELECT public.patient_canonical(p.tenant_id, p.id) INTO v_patient FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient;
  IF v_patient IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('patient_id', v_patient,
    'controls', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'invoice_line_id', c.invoice_line_id, 'item', cv.name, 'seq', c.seq,
                                                         'control_date', c.control_date, 'valid_until', c.valid_until, 'state', c.state,
                                                         'used_visit_id', c.used_visit_id, 'branch_id', c.branch_id) ORDER BY c.control_date, c.id)
       FROM public.consultation_controls c JOIN public.invoice_lines l ON l.tenant_id = c.tenant_id AND l.id = c.invoice_line_id
       JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
      WHERE c.tenant_id = a.tenant_id AND public.patient_canonical(c.tenant_id, c.patient_id) = v_patient), '[]'::jsonb),
    -- HYG-AUDIT-39 W7: the patient's kontrol_gratis complaints not yet used for a waiver (consultation_fee_exempt's own terms), so Kasir
    -- can offer "Bebaskan (keluhan)". Id and dates only: no summary, note or triage (no clinical content).
    'complaints', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'resolved_at', t.resolved_at, 'branch_id', t.branch_id) ORDER BY t.resolved_at DESC, t.id)
       FROM public.complaint_tasks t
      WHERE t.tenant_id = a.tenant_id AND t.resolution_outcome = 'kontrol_gratis'
        AND public.patient_canonical(t.tenant_id, t.patient_id) = v_patient
        AND NOT EXISTS (SELECT 1 FROM public.consultation_fees f WHERE f.tenant_id = t.tenant_id AND f.complaint_task_id = t.id)), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- (2) package_patient_get (re-created from 0098): + 'interrupted' and 'can_move_interrupted' for Paket & Saldo "Pindahkan ke Saldo"
-- (BILL-14, BILL-25; interrupted_to_balance: owner, manager, FO/cashier).
CREATE OR REPLACE FUNCTION public.package_patient_get(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  v_patient uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_patient := public.patient_canonical(a.tenant_id, p_patient);
  RETURN jsonb_build_object('patient', public.kasir_patient_json(a.tenant_id, v_patient, a.role = 'auditor'), 'role', a.role,
    'can_reserve', a.role IN ('fo_cashier','manager'), 'can_cancel', a.role IN ('owner','manager'), 'can_top_up', a.role IN ('owner','manager','fo_cashier','finance'),
    'balance', public.balance_of(a.tenant_id, v_patient),
    'packages', coalesce((SELECT jsonb_agg(public.package_row(pk) ORDER BY (pk.state = 'active') DESC, pk.created_at DESC)
                            FROM public.packages pk WHERE pk.tenant_id = a.tenant_id AND pk.patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient))), '[]'::jsonb),
    -- T-082 (r1 P1-3): packages shared with this patient — a beneficiary projection: no invoice or billing fields, no other
    -- beneficiaries, the owner masked for the auditor, a session's visit and patient only for this patient's own reservations.
    'shared_packages', coalesce((SELECT jsonb_agg(jsonb_build_object('id', pk.id, 'name', cv.name, 'state', pk.state, 'validity_end', pk.validity_end,
        'sold_branch', jsonb_build_object('id', b.id, 'name', b.name),
        'shared_from', public.kasir_patient_json(pk.tenant_id, pk.patient_id, a.role = 'auditor'),
        'redeemed', (SELECT count(*) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'redeemed'),
        'reserved', (SELECT count(*) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'reserved'),
        'unlocked_value', greatest(0, public.package_paid(pk) - public.package_taken(pk)),
        'next_need', (SELECT greatest(0, public.package_taken(pk) + s.allocated_value - public.package_paid(pk)) FROM public.package_sessions s
                       WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'available' ORDER BY s.seq LIMIT 1),
        'can_reserve', a.role IN ('fo_cashier','manager'), 'can_cancel', false, 'can_share', false,
        'sessions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'seq', s.seq, 'service_item_id', s.service_item_id, 'service', sv.name, 'state', s.state,
                               'visit_id', CASE WHEN s.beneficiary_patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient)) THEN s.reserved_visit_id END,
                               'mine', coalesce(s.beneficiary_patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient)), false)) ORDER BY s.seq)
                               FROM public.package_sessions s
                               LEFT JOIN public.catalog_versions sv ON sv.tenant_id = s.tenant_id AND sv.item_id = s.service_item_id AND sv.state = 'active'
                              WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id), '[]'::jsonb))
        ORDER BY pk.created_at DESC)
        FROM public.packages pk
        JOIN public.catalog_versions cv ON cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
        JOIN public.branches b ON b.tenant_id = pk.tenant_id AND b.id = pk.sold_branch_id
       WHERE pk.tenant_id = a.tenant_id AND pk.state = 'active' AND pk.sharing_allowed
         AND public.package_beneficiary_active(a.tenant_id, pk.id, v_patient)), '[]'::jsonb),
    -- HYG-AUDIT-39 W7: interrupted treatments (medical or clinic stop) of the patient whose paid value has not moved to the balance yet and
    -- that no package session covers: the rows "Pindahkan ke Saldo" (interrupted_to_balance) acts on. The writer's own roles may move; the
    -- branch roles see their active branch only. Service name and time only: no stop reason (no clinical content).
    'can_move_interrupted', a.role IN ('owner','manager','fo_cashier'),
    'interrupted', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'finished_at', x.finished_at, 'service', x.service,
                                                             'branch', jsonb_build_object('id', x.branch_id, 'name', x.branch_name)) ORDER BY x.finished_at DESC, x.id)
        FROM (SELECT e.id, e.finished_at, cv.name AS service, b.id AS branch_id, b.name AS branch_name
                FROM public.treatment_executions e
                JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
                JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
                JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
               WHERE e.tenant_id = a.tenant_id AND v.patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient))
                 AND (a.branch_id IS NULL OR v.branch_id = a.branch_id)
                 AND e.state = 'finished' AND e.outcome IN ('medical_stop','clinic_stop')
                 AND NOT public.package_execution_covered(e.tenant_id, e.id)
                 AND NOT EXISTS (SELECT 1 FROM public.balance_entries be WHERE be.tenant_id = e.tenant_id AND be.source_kind = 'treatment_execution' AND be.source_id = e.id)
               ORDER BY e.finished_at DESC, e.id LIMIT 20) x), '[]'::jsonb),
    'visits', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'checked_in_at', v.checked_in_at) ORDER BY v.checked_in_at DESC)
                          FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.closed_at IS NULL AND v.branch_id = a.branch_id
                           AND v.patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient))), '[]'::jsonb));
END
$$;--> statement-breakpoint
