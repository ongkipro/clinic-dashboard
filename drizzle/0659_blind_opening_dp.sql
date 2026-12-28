-- 0659_blind_opening_dp: (1) Rulebook 14: front office types the amount of an imported DP that is not attached yet and the database compares it. Until now only the
-- server code held the amount back; here the readers and the table do. (2) receivable_source: the bill a debt came from, however old. Expand only; no row changes.

-- (1) The table. Only this role, only an imported DP without an appointment that waits or whose import was reversed (the next import brings the same amount).
-- The whole row, not the column: every role of the clinic is one database role, so a column grant would take the amount from the owner and finance too.
ALTER POLICY booking_deposits_read ON public.booking_deposits USING (tenant_id = public.app_tenant_id() AND public.deposit_readable(tenant_id, branch_id)
  AND NOT (is_opening AND appointment_id IS NULL AND state IN ('held','opening_reversed') AND coalesce(public.app_role_in(ARRAY['fo_cashier']), true)));--> statement-breakpoint
CREATE INDEX audit_events_opening_deposit_refused_idx ON public.audit_events USING btree (tenant_id, object_id) WHERE reason_code = 'opening_deposit_refused';--> statement-breakpoint
-- from 0356: the amount of such a DP is null for front office
CREATE OR REPLACE FUNCTION public.deposit_desk(p_branch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_reader(p_branch);
  v_mask boolean := a.role = 'auditor';
BEGIN
  RETURN jsonb_build_object('role', a.role, 'staff_id', a.staff_id, 'deposits', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', d.id, 'branch_id', d.branch_id, 'patient', public.kasir_patient_json(d.tenant_id, d.patient_id, v_mask),
             -- rulebook 14: front office types this amount, so it is not told while the DP is not attached (as import_opening_deposit_options and booking_deposits_read)
             'amount', CASE WHEN a.role = 'fo_cashier' AND d.is_opening AND d.appointment_id IS NULL AND d.state = 'held' THEN NULL ELSE d.amount END, 'method', public.deposit_method_now(d.tenant_id, d.receipt_id, d.method),
             'service', cv.name, 'starts_at', ap.starts_at, 'appointment_id', d.appointment_id, 'visit_id', v.id, 'received_at', d.received_at, 'group', g.name,
             'cause', c.cause, 'since', coalesce(c.confirmed_at, c.opened_at, d.received_at),
             'claimable', CASE WHEN g.name IN ('waiting','balance') THEN public.deposit_claimable(d) END,
             'refund_id', r.id, 'refund_state', r.state, 'asked_at', r.requested_at, 'due_at', r.requested_at + interval '7 days', 'refund_amount', r.amount,
             'forfeits', d.forfeits, 'care', CASE WHEN g.name = 'stuck' THEN public.visit_has_care(d.tenant_id, v.id) END) ORDER BY coalesce(r.requested_at, c.opened_at, ap.starts_at, d.received_at), d.id)
      FROM public.booking_deposits d
      LEFT JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
      LEFT JOIN public.catalog_versions cv ON cv.tenant_id = d.tenant_id AND cv.id = d.catalog_version_id
      LEFT JOIN public.visits v ON v.tenant_id = d.tenant_id AND v.appointment_id = d.appointment_id
      LEFT JOIN public.deposit_claims c ON c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.state <> 'closed'
      LEFT JOIN public.refunds r ON r.tenant_id = c.tenant_id AND r.id = c.refund_id AND r.state IN ('requested','approved')
      CROSS JOIN LATERAL (SELECT CASE WHEN r.id IS NOT NULL THEN 'asked' WHEN c.state = 'waiting' THEN 'waiting' WHEN c.state = 'unconfirmed' THEN 'unconfirmed'
             WHEN c.state = 'balance' THEN 'balance' WHEN d.state <> 'held' THEN NULL WHEN d.appointment_id IS NULL THEN 'imported'
             WHEN v.id IS NOT NULL AND v.closed_at IS NULL THEN 'arrived' WHEN v.id IS NOT NULL THEN 'stuck'
             -- rulebook 44: she did not come and nobody decided by closing
             WHEN ap.state IN ('booked','confirmed') AND (ap.starts_at AT TIME ZONE (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id))::date
                    < (clock_timestamp() AT TIME ZONE (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id))::date THEN 'missed' END AS name) g
     WHERE d.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR d.branch_id = a.branch_id) AND g.name IS NOT NULL
       AND (g.name <> 'balance' OR public.deposit_claimable(d) > 0
             AND NOT EXISTS (SELECT 1 FROM public.refunds pr WHERE pr.tenant_id = c.tenant_id AND pr.id = c.refund_id AND pr.state = 'paid'))), '[]'::jsonb),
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
$function$;--> statement-breakpoint
-- from 0357: the same
CREATE OR REPLACE FUNCTION public.import_opening_deposit_options(p_patient uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role IS NULL OR a.role NOT IN ('owner','manager','fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role cannot match opening deposit' USING ERRCODE = '42501';
  END IF;
  IF a.role <> 'owner' AND a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: an active branch is needed' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'branch_id', d.branch_id, 'amount', CASE WHEN a.role = 'fo_cashier' THEN NULL ELSE d.amount END, -- rulebook 14: front office types it
      'received_at', d.received_at,
      'appointments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ap.id, 'starts_at', ap.starts_at, 'service', cv.name) ORDER BY ap.starts_at, ap.id)
           FROM public.appointments ap JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
           JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id AND ci.kind = 'service'
          WHERE ap.tenant_id = d.tenant_id AND ap.branch_id = d.branch_id AND ap.state IN ('booked','confirmed') AND cv.state IN ('active','superseded')
            AND public.patient_canonical(ap.tenant_id, ap.patient_id) = public.patient_canonical(a.tenant_id, p_patient)
            AND NOT EXISTS (SELECT 1 FROM public.booking_deposits o WHERE o.tenant_id = ap.tenant_id AND o.appointment_id = ap.id)), '[]'::jsonb)) ORDER BY d.received_at, d.id)
    FROM public.booking_deposits d
   WHERE d.tenant_id = a.tenant_id AND d.is_opening AND d.state = 'held' AND d.appointment_id IS NULL AND (a.branch_id IS NULL OR d.branch_id = a.branch_id)
     AND public.patient_canonical(d.tenant_id, d.patient_id) = public.patient_canonical(a.tenant_id, p_patient)), '[]'::jsonb);
END
$function$;--> statement-breakpoint
-- from 0357: a wrong try is written down and counted
CREATE OR REPLACE FUNCTION public.import_opening_deposit_match(p_deposit_id uuid, p_appointment_id uuid, p_check jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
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
     OR v_ap.state NOT IN ('booked', 'confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: appointment does not match opening deposit scope' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.booking_deposits o WHERE o.tenant_id = a.tenant_id AND o.appointment_id = v_ap.id) THEN -- one DP per appointment
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the appointment already has a deposit' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.catalog_versions cv
      JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
     WHERE cv.tenant_id = a.tenant_id AND cv.id = v_ap.catalog_version_id AND cv.state IN ('active','superseded') AND ci.kind = 'service'
  ) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: active catalog service version required' USING ERRCODE = 'P0002';
  END IF;

  -- P07 (rulebook 14): front office links only what matches the old list in name, phone and amount; otherwise the owner or the branch manager
  IF a.role = 'fo_cashier' THEN
    IF jsonb_typeof(p_check) IS DISTINCT FROM 'object' OR p_check - 'name' - 'phone' - 'amount' <> '{}'::jsonb OR length(btrim(coalesce(p_check ->> 'name', ''))) < 2
       OR public.patient_phone_norm(p_check ->> 'phone') IS NULL OR coalesce(p_check ->> 'amount', '') !~ '^[1-9][0-9]{0,11}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: match_details' USING ERRCODE = '22023';
    END IF;
    -- 0659: three wrong tries on one DP, by whoever of front office; then the right answer is no longer taken from them either. The count is the audit log.
    IF (SELECT count(*) FROM public.audit_events e WHERE e.tenant_id = a.tenant_id AND e.object_id = v_dp.id AND e.reason_code = 'opening_deposit_refused') >= 3 THEN
      RETURN jsonb_build_object('refused', 'match_limit');
    END IF;
    IF (p_check ->> 'amount')::bigint <> v_dp.amount OR NOT EXISTS (
         SELECT 1 FROM public.patients pt JOIN public.contact_points cp ON cp.tenant_id = pt.tenant_id AND cp.patient_id = pt.id AND cp.kind = 'phone' AND cp.value = public.patient_phone_norm(p_check ->> 'phone')
          WHERE pt.tenant_id = v_dp.tenant_id AND pt.id = ANY (public.patient_cluster(v_dp.tenant_id, public.patient_canonical(v_dp.tenant_id, v_dp.patient_id)))
            AND lower(regexp_replace(btrim(pt.full_name), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(p_check ->> 'name'), '\s+', ' ', 'g'))) THEN
      -- answered, not raised: a raise would take the count back. One answer for the name, the phone and the amount.
      PERFORM public.audit_append('access_denied', 'booking_deposit', v_dp.id, 'denied', 'opening_deposit_refused');
      RETURN jsonb_build_object('refused', 'match_manager');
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
$function$;--> statement-breakpoint
-- (2) receivable_convert writes one receivable_lines row for each bill line it turns into debt, never changed after: that row is the tie, not the visit and not the
-- amount. An imported debt has none, and lines that do not add up to the debt do not explain it: `known` is false and no bill is named.
-- Readers and branch: as piutang_get (kasir_reader). No patient data, so nothing to mask for the auditor.
CREATE FUNCTION public.receivable_source(p_receivable uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  r public.receivables;
BEGIN
  SELECT * INTO r FROM public.receivables x WHERE x.tenant_id = a.tenant_id AND x.id = p_receivable;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: receivable not found' USING ERRCODE = 'P0002';
  END IF;
  IF r.amount IS DISTINCT FROM (SELECT sum(rl.amount) FROM public.receivable_lines rl WHERE rl.tenant_id = r.tenant_id AND rl.receivable_id = r.id) THEN
    RETURN jsonb_build_object('known', false, 'bills', '[]'::jsonb);
  END IF;
  RETURN jsonb_build_object('known', true, 'bills', (SELECT jsonb_agg(jsonb_build_object('id', b.id, 'number', b.number, 'issued_at', b.issued_at) ORDER BY b.issued_at, b.id)
    FROM (SELECT DISTINCT i.id, i.number, i.issued_at
            FROM public.receivable_lines rl JOIN public.invoice_lines l ON l.tenant_id = rl.tenant_id AND l.id = rl.invoice_line_id
            JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
           WHERE rl.tenant_id = r.tenant_id AND rl.receivable_id = r.id) b));
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.receivable_source(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.receivable_source(uuid) TO clinic_app;
