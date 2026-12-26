-- 0546_payout_reads_own_patient: phang. Cairkan Saldo held the lock of the clinic for minutes: payment_fed_balance was asked for every payment of the clinic, once per pending correction, before the
-- filter on the patient (any time the planner knew nothing of payments yet: a new database, or one just restored). Same answers, refusals and order; only what is read changes.
CREATE INDEX balance_entries_source_idx ON public.balance_entries USING btree (tenant_id, source_id) WHERE source_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX package_substitutions_package_idx ON public.package_substitutions USING btree (tenant_id, package_id);--> statement-breakpoint
-- Did money of this payment come to the balance? Read by key from the payment to its lines, their packages and the entries of those: never the packages or entries of the clinic.
CREATE OR REPLACE FUNCTION public.payment_fed_balance(p_tenant uuid, p_payment uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $function$
DECLARE
  v_receipt uuid;
  l record;
  v_packages uuid[];
BEGIN
  SELECT y.receipt_id INTO v_receipt FROM public.payments y WHERE y.tenant_id = p_tenant AND y.id = p_payment AND y.reverses_payment_id IS NULL;
  -- a cancelled payment (0490) and the one that takes it back brought nothing
  IF v_receipt IS NULL OR public.payment_is_cancelled(p_tenant, p_payment) THEN
    RETURN false;
  END IF;
  IF EXISTS (SELECT 1 FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.payment_id = p_payment AND al.top_up_id IS NOT NULL)
     OR EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.receipt_id = v_receipt AND d.state = 'moved_to_balance') THEN
    RETURN true;
  END IF;
  FOR l IN SELECT x.id, x.moved_to_balance, x.substitution_id FROM public.invoice_lines x
            WHERE x.tenant_id = p_tenant AND x.id = ANY (ARRAY(SELECT al.invoice_line_id FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.payment_id = p_payment AND al.invoice_line_id IS NOT NULL
                                                               UNION SELECT d.applied_line_id FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.receipt_id = v_receipt AND d.applied_line_id IS NOT NULL)) LOOP
    IF l.moved_to_balance > (SELECT coalesce(sum(r.amount), 0) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = l.id AND r.state = 'paid' AND r.destination = 'cash') THEN
      RETURN true;
    END IF;
    -- a package together with the one it was brought back as (balance_paylater_left): what the restore took off again is not on the balance
    v_packages := ARRAY(SELECT coalesce(pk.restored_from_id, pk.id) FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.invoice_line_id = l.id
                        UNION SELECT coalesce(pk.restored_from_id, pk.id) FROM public.package_substitutions u JOIN public.packages pk ON pk.tenant_id = u.tenant_id AND pk.id = u.package_id
                               WHERE u.tenant_id = p_tenant AND u.id = l.substitution_id);
    CONTINUE WHEN cardinality(v_packages) = 0;
    v_packages := v_packages || ARRAY(SELECT p.id FROM public.packages p WHERE p.tenant_id = p_tenant AND p.restored_from_id = ANY (v_packages));
    IF (SELECT coalesce(sum(b.amount), 0) FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.source_kind IN ('package','package_session','package_substitution')
           AND b.source_id = ANY (v_packages || ARRAY(SELECT s.id FROM public.package_sessions s WHERE s.tenant_id = p_tenant AND s.package_id = ANY (v_packages))
                                                || ARRAY(SELECT u.id FROM public.package_substitutions u WHERE u.tenant_id = p_tenant AND u.package_id = ANY (v_packages)))) > 0 THEN
      RETURN true;
    END IF;
  END LOOP;
  RETURN false;
END
$function$;--> statement-breakpoint
-- The way one of the payments behind this patient's balance was made is being corrected. OFFSET 0: the pending corrections of this patient first, then the question about each of them.
CREATE OR REPLACE FUNCTION public.balance_correction_pending(p_tenant uuid, p_patient uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $function$
  SELECT EXISTS (SELECT 1 FROM (SELECT c.payment_id FROM public.payment_method_corrections c WHERE c.tenant_id = p_tenant AND c.state = 'pending'
                     AND (SELECT y.patient_id FROM public.payments y WHERE y.tenant_id = c.tenant_id AND y.id = c.payment_id)
                         = ANY ((SELECT public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))::uuid[]) OFFSET 0) x
                  WHERE public.payment_fed_balance(p_tenant, x.payment_id))
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_payout_request(p_key text, p_patient uuid, p_branch uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  r public.refunds;
  v_branch uuid := coalesce(a.branch_id, p_branch);
BEGIN
  IF p_key IS NULL OR p_key LIKE 'take\_off%' OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'amount' - 'cause' - 'reason' - 'account' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,11}$' OR coalesce(p ->> 'cause', '') NOT IN ('clinic','doctor','patient')
     OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: payout' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF r.id IS NOT NULL THEN
    IF r.kind IS DISTINCT FROM 'balance' OR r.patient_id <> public.patient_canonical(a.tenant_id, p_patient) OR r.amount <> (p ->> 'amount')::bigint THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a refund with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('refund_id', r.id, 'state', r.state, 'approval_id', r.approval_id);
  END IF;
  IF a.branch_id IS NOT NULL AND p_branch IS NOT NULL AND p_branch <> a.branch_id OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: another branch' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients pt WHERE pt.tenant_id = a.tenant_id AND pt.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  -- a provider takes a paylater refund off the payout of the branch that took the payment: asked at another one, both branches would wait for the wrong amount
  -- lazy: paylater money of two branches on one balance is not split, either branch may ask it back; keep the branch per entry when that happens
  IF public.balance_paylater_left(a.tenant_id, p_patient) > 0
     AND NOT EXISTS (SELECT 1 FROM (SELECT y.id FROM public.payments y WHERE y.tenant_id = a.tenant_id AND y.branch_id = v_branch AND y.method IN ('paylater','voucher') AND NOT y.is_simulated
                                       AND y.patient_id = ANY ((SELECT public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient)))::uuid[]) OFFSET 0) x -- OFFSET 0: this patient first
                      WHERE public.payment_fed_balance(a.tenant_id, x.id)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paylater_other_branch' USING ERRCODE = '55000';
  END IF;
  RETURN public.balance_payout_do(a.tenant_id, a.staff_id, a.role, v_branch, p_patient, p_key, (p ->> 'amount')::bigint, p ->> 'cause', btrim(p ->> 'reason'), p -> 'account');
END
$$;
