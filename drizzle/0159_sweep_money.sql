-- HYG-AUDIT-22 S5 lane "money" (button sweep P1: Tukar Sesi, 19 §2.7, BILL-11). Two readers, and three writers tightened after the independent review (H1, M1); no table or policy change.
--
-- package_substitution_pending: the package-session substitutions (Tukar Sesi) waiting for a doctor's decision at the actor's active
-- branch, for the doctor or facility head who decides them (package_substitution_decide: the same roles, the requesting branch only).
-- Those roles cannot read package_substitutions under RLS (package_readable: the Kasir readers), and the request reason is not granted
-- to clinic_app at all, so the decision card needs a definer. Per row: who is treated (name, MRN), the package and session, the old and
-- new service with the session value, the new price and the difference (integer rupiah; > 0 the patient pays it in Kasir, < 0 it moves
-- to the patient's balance), the reason and the requester, and `own` (the requester never decides: ERR_APPROVER_IS_REQUESTER).
-- package_actor: the role check, the active-branch check and the cashier capability, like the decide command.
CREATE FUNCTION public.package_substitution_pending() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.package_actor(ARRAY['doctor','facility_head']);
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', u.id, 'requested_at', u.created_at, 'patient', public.kasir_patient_json(pk.tenant_id, pk.patient_id, false),
      'package', cv.name, 'seq', s.seq, 'old_service', ov.name, 'new_service', nv.name,
      'old_value', u.old_value, 'new_price', u.new_price, 'difference', u.difference, 'reason', u.reason,
      'requested_by', st.display_name, 'requested_as', u.requested_as, 'own', u.requested_by = a.staff_id)
      ORDER BY u.created_at, u.id)
    FROM public.package_substitutions u
    JOIN public.packages pk ON pk.tenant_id = u.tenant_id AND pk.id = u.package_id
    JOIN public.package_sessions s ON s.tenant_id = u.tenant_id AND s.id = u.session_id
    JOIN public.catalog_versions cv ON cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
    LEFT JOIN public.catalog_versions ov ON ov.tenant_id = u.tenant_id AND ov.item_id = u.old_service_item_id AND ov.state = 'active'
    LEFT JOIN public.catalog_versions nv ON nv.tenant_id = u.tenant_id AND nv.item_id = u.new_service_item_id AND nv.state = 'active'
    LEFT JOIN public.staff st ON st.tenant_id = u.tenant_id AND st.id = u.requested_by
   WHERE u.tenant_id = a.tenant_id AND u.branch_id = a.branch_id AND u.state = 'pending'
     AND pk.state = 'active' AND pk.validity_end > clock_timestamp()), '[]'::jsonb); -- review L2: only what the decider can still decide
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_substitution_pending() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_substitution_pending() TO clinic_app;--> statement-breakpoint

-- package_substitution_states: for Paket & Saldo (the Kasir readers, kasir_reader like package_patient_get), the latest substitution of
-- each session of the patient's active packages, with the new service, the difference (integer rupiah) and, for an approved dearer one,
-- the issued tagihan that bills it (Tagih Selisih shows until one exists). FO/cashier and the manager cannot read invoices under RLS
-- (invoice_readable: owner, finance, auditor), so "billed" needs the definer. No reason, no requester (not granted to clinic_app).
CREATE FUNCTION public.package_substitution_states(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  v_patient uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_patient := public.patient_canonical(a.tenant_id, p_patient);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'session_id', x.session_id, 'new_service_item_id', x.new_service_item_id, 'state', x.state,
      'difference', x.difference, 'invoice_id', x.invoice_id, 'billed', x.invoice_id IS NOT NULL) ORDER BY x.session_id)
    FROM (SELECT DISTINCT ON (u.session_id) u.id, u.session_id, u.new_service_item_id, u.state, u.difference,
                 (SELECT l.invoice_id FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                   WHERE l.tenant_id = u.tenant_id AND l.substitution_id = u.id AND i.state = 'issued' ORDER BY i.issued_at, i.id LIMIT 1) AS invoice_id
            FROM public.package_substitutions u
            JOIN public.packages pk ON pk.tenant_id = u.tenant_id AND pk.id = u.package_id
           WHERE u.tenant_id = a.tenant_id AND pk.state = 'active' AND pk.patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient))
           -- an approved dearer swap wins (its difference must stay billable and visible: review H1), else the latest request
           ORDER BY u.session_id, (u.state = 'approved' AND u.difference > 0) DESC, u.created_at DESC, u.id DESC) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_substitution_states(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_substitution_states(uuid) TO clinic_app;--> statement-breakpoint

-- Review H1: package_substitution_request (from 0091) refuses a further swap on a session that already has an approved dearer swap.
CREATE OR REPLACE FUNCTION public.package_substitution_request(p_key text, p_session uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.package_actor(ARRAY['fo_cashier','manager','bc']);
  s public.package_sessions;
  pk public.packages;
  v_new uuid;
  v_price bigint;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'service_item_id' - 'reason' <> '{}'::jsonb OR coalesce(p ->> 'service_item_id', '') !~ '^[0-9a-fA-F-]{36}$'
     OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: substitution' USING ERRCODE = '22023';
  END IF;
  v_new := (p ->> 'service_item_id')::uuid;
  SELECT * INTO s FROM public.package_sessions x WHERE x.tenant_id = a.tenant_id AND x.id = p_session;
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: session not found' USING ERRCODE = 'P0002';
  END IF;
  pk := public.package_locked(a.tenant_id, s.package_id);
  SELECT * INTO s FROM public.package_sessions x WHERE x.tenant_id = a.tenant_id AND x.id = p_session FOR UPDATE;
  IF s.state NOT IN ('available','reserved') OR s.reserved_execution_id IS NOT NULL
     OR s.state = 'available' AND public.package_taken(pk) + s.allocated_value > public.package_paid(pk) THEN
    RAISE EXCEPTION 'ERR_SESSION_NOT_UNLOCKED: substitution' USING ERRCODE = 'P0422';
  END IF;
  IF EXISTS (SELECT 1 FROM public.package_substitutions u WHERE u.tenant_id = s.tenant_id AND u.session_id = s.id AND u.state = 'pending') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: substitution_pending' USING ERRCODE = '55000';
  END IF;
  -- HYG-AUDIT-22 review H1: one dearer swap per session. Its value stays allocated_value and the difference is a separate paid line, so a
  -- later swap measured from allocated_value would bill the difference again (dearer) or keep it (cheaper), and a second approval would
  -- hide an unpaid first difference. The session stays usable on its swapped service (pay the difference, then redeem); a further change
  -- goes through Batalkan Paket.
  IF EXISTS (SELECT 1 FROM public.package_substitutions u WHERE u.tenant_id = s.tenant_id AND u.session_id = s.id AND u.state = 'approved' AND u.difference > 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: substitution_dearer' USING ERRCODE = '55000';
  END IF;
  IF v_new = s.service_item_id OR NOT EXISTS (SELECT 1 FROM public.catalog_items i WHERE i.tenant_id = a.tenant_id AND i.id = v_new AND i.kind = 'service') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: service' USING ERRCODE = '22023';
  END IF;
  v_price := public.catalog_branch_price(v_new, a.branch_id, clock_timestamp());
  IF v_price IS NULL OR v_price < 1 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: service' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.package_substitutions (tenant_id, branch_id, package_id, session_id, old_service_item_id, new_service_item_id, old_value, new_price,
                                              difference, reason, requested_by, requested_as, command_key)
    VALUES (a.tenant_id, a.branch_id, pk.id, s.id, s.service_item_id, v_new, s.allocated_value, v_price, v_price - s.allocated_value, btrim(p ->> 'reason'),
            a.staff_id, a.role, p_key)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a substitution with this key exists' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('approval', 'package_substitution', v_id, 'success', 'substitution_requested');
  RETURN v_id;
END
$$;--> statement-breakpoint

-- Review M1: appointment_cancel_clinic (from 0093), clinic cause for the owner or a branch manager only; the reason is audited.
CREATE OR REPLACE FUNCTION public.appointment_cancel_clinic(p_appointment uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  d public.booking_deposits;
BEGIN
  -- HYG-AUDIT-22 review M1 (DEC-146, revisable): declaring the clinic as the cause keeps a DP the SET-10 cutoff would forfeit, so
  -- only the owner or a branch manager may (before: the five booking writers). Others cancel on the patient's request (appointment_cancel).
  IF public.app_acting_role() NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: clinic_cause' USING ERRCODE = '42501';
  END IF;
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  PERFORM public.appointment_release(ap);
  UPDATE public.appointments SET state = 'cancelled', state_reason = btrim(p_reason), state_changed_at = clock_timestamp(), state_changed_by = public.app_staff_id()
   WHERE tenant_id = ap.tenant_id AND id = ap.id;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id AND x.state = 'held' FOR UPDATE;
  IF d.id IS NOT NULL THEN
    PERFORM public.deposit_decide(d, 'moved_to_balance', 'clinic_cancel', public.app_staff_id(), public.app_acting_role(), NULL, NULL);
  END IF;
  PERFORM public.appointment_changed(ap, 'AppointmentCancelled', 'appointment_cancelled_clinic', '{}'::jsonb);
  -- the declared cause in the audit chain (who, role, branch, when) on the appointment, whose state_reason keeps the required reason (audit_events
  -- carries free text only for break_glass, 0010); a per-staff review of clinic-caused cancels reads both
  PERFORM public.audit_append('money_correction', 'appointment', ap.id, 'success', 'clinic_cause');
END
$$;--> statement-breakpoint

-- Review M1: deposit_refund_clinic (from 0093), the clinic-caused DP refund for the owner or a branch manager only; the reason is audited.
CREATE OR REPLACE FUNCTION public.deposit_refund_clinic(p_key text, p_deposit uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  d public.booking_deposits;
  ap public.appointments;
BEGIN
  -- Roles: kasir_actor (owner, manager, FO/cashier, finance) and appointment_open below (no finance), narrowed by the
  -- clinic_cause check below to owner and manager (HYG-AUDIT-22 review M1, DEC-146).
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'reason' - 'details' <> '{}'::jsonb OR coalesce(p ->> 'method', '') NOT IN ('cash','edc','transfer')
     OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500
     OR p ? 'details' AND (p ->> 'method' NOT IN ('edc','transfer') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'bank' - 'reference' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') x WHERE jsonb_typeof(x.value) <> 'string' OR length(x.value #>> '{}') NOT BETWEEN 1 AND 60))
     OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refund' USING ERRCODE = '22023';
  END IF;
  -- HYG-AUDIT-22 review M1 (DEC-146, revisable): a clinic-caused cash refund is the owner's or a branch manager's (before: also
  -- FO/cashier), checked before any row is read.
  IF a.role NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: clinic_cause' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.id = p_deposit;
  IF d.id IS NULL OR a.branch_id IS NOT NULL AND d.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: deposit not found' USING ERRCODE = 'P0002';
  END IF;
  -- A replay of the same key is answered by the command layer (runCommand) before this runs; a second refund is a conflict.
  ap := public.appointment_open(d.appointment_id);
  SELECT * INTO d FROM public.booking_deposits x WHERE x.tenant_id = a.tenant_id AND x.id = p_deposit FOR UPDATE;
  IF d.state <> 'held' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: deposit_decided' USING ERRCODE = '55000';
  END IF;
  IF ap.state IN ('booked','confirmed') THEN
    PERFORM public.appointment_release(ap);
    UPDATE public.appointments SET state = 'cancelled', state_reason = btrim(p ->> 'reason'), state_changed_at = clock_timestamp(), state_changed_by = a.staff_id
     WHERE tenant_id = ap.tenant_id AND id = ap.id;
    PERFORM public.appointment_changed(ap, 'AppointmentCancelled', 'appointment_cancelled_clinic', '{}'::jsonb);
  ELSIF ap.state <> 'cancelled' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  PERFORM public.deposit_decide(d, 'refunded', 'clinic_refund', a.staff_id, a.role, p ->> 'method', p -> 'details');
  PERFORM public.audit_append('money_correction', 'booking_deposit', d.id, 'success', 'booking_deposit_refunded');
  PERFORM public.audit_append('money_correction', 'appointment', ap.id, 'success', 'clinic_cause'); -- review M1: the cause, on the appointment (state_reason above when it cancels here)
  RETURN jsonb_build_object('deposit_id', d.id, 'state', 'refunded');
END
$$;--> statement-breakpoint
