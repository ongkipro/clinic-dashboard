-- 0358_paylater_from_saldo: q-market
-- q-market-4, the way around it: cancelling a package (or moving a stopped treatment) puts its paid value into Saldo, and Cairkan Saldo then paid paylater
-- money out by transfer. The part of a balance that came from a paylater now goes back through the provider, before any other money of that balance.
-- The balance itself is unchanged: the patient may keep it or use it. Requests written before this migration stay as they are.

-- What is left in the balance of money paid with a paylater. Every entry in its order: other money is used first, the paylater part never exceeds the balance.
CREATE FUNCTION public.balance_paylater_left(p_tenant uuid, p_patient uuid) RETURNS bigint
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_patient uuid := public.patient_canonical(p_tenant, p_patient);
  e record;
  v_left bigint := 0;
  v_moved jsonb := '{}'; -- per package or line: what already came in from it
  v_from uuid;
  v_cap bigint;
  v_in bigint;
BEGIN
  -- most patients never paid with a paylater
  IF NOT EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.method = 'paylater' AND NOT y.is_simulated) THEN
    RETURN 0;
  END IF;
  FOR e IN SELECT b.* FROM public.balance_entries b JOIN public.balance_accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
            WHERE b.tenant_id = p_tenant AND a.patient_id = v_patient ORDER BY b.seq LOOP
    v_from := NULL;
    v_cap := 0;
    IF e.source_kind IN ('package','package_substitution') THEN
      v_from := CASE e.source_kind WHEN 'package' THEN e.source_id ELSE (SELECT u.package_id FROM public.package_substitutions u WHERE u.tenant_id = p_tenant AND u.id = e.source_id) END;
      v_cap := coalesce((SELECT sum(public.line_paylater_left(p_tenant, x.id)) FROM (
                 SELECT pk.invoice_line_id AS id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.id = v_from AND pk.invoice_line_id IS NOT NULL
                 UNION SELECT l.id FROM public.package_substitutions u JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.substitution_id = u.id
                        WHERE u.tenant_id = p_tenant AND u.package_id = v_from) x), 0);
    ELSIF e.source_kind = 'treatment_execution' THEN -- the line that interrupted_to_balance took it from
      SELECT l.id, public.line_paylater_left(p_tenant, l.id) INTO v_from, v_cap
        FROM public.treatment_executions t JOIN public.invoices i ON i.tenant_id = t.tenant_id AND i.visit_id = t.visit_id AND i.state = 'issued'
        JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
       WHERE t.tenant_id = p_tenant AND t.id = e.source_id AND l.moved_to_balance > 0
         AND (l.plan_item_id = t.plan_item_id OR l.plan_item_id IS NULL AND l.item_id = public.package_plan_service(p_tenant, t.plan_item_id))
       ORDER BY (l.plan_item_id IS NOT NULL) DESC, 2 DESC, l.id LIMIT 1;
    END IF;
    IF v_from IS NOT NULL THEN
      v_in := coalesce((v_moved ->> v_from::text)::bigint, 0);
      v_cap := CASE WHEN e.amount > 0 THEN least(e.amount, greatest(0, coalesce(v_cap, 0) - v_in)) ELSE -least(-e.amount, v_in) END; -- below nothing: the package was restored
      v_moved := v_moved || jsonb_build_object(v_from::text, v_in + v_cap);
      v_left := v_left + v_cap;
    ELSIF e.kind = 'cash_refund' AND EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.cash_entry_id = e.id AND r.kind = 'balance' AND r.by_paylater) THEN
      v_left := v_left + e.amount;
    END IF;
    v_left := least(greatest(0, v_left), e.balance_after);
  END LOOP;
  RETURN greatest(0, v_left - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.patient_id = v_patient AND r.kind = 'balance'
                                           AND r.by_paylater AND r.state IN ('requested','approved')), 0));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.balance_paylater_left(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.refunds_paylater() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_left bigint;
BEGIN
  NEW.by_paylater := NULL;
  IF NEW.command_key LIKE 'take\_off%' OR NEW.invoice_line_id IS NULL AND NEW.kind IS DISTINCT FROM 'balance' THEN -- Batalkan Item: money of that item, which invoice_line_take_off decides
    RETURN NEW;
  END IF;
  -- a DP the patient asks back (deposit_choose) is never paylater money
  IF NEW.invoice_line_id IS NULL AND EXISTS (
       SELECT 1 FROM public.deposit_claims c JOIN public.booking_deposits d ON d.tenant_id = c.tenant_id AND d.id = c.deposit_id
         LEFT JOIN public.refunds r ON r.tenant_id = c.tenant_id AND r.id = c.refund_id
        WHERE c.tenant_id = NEW.tenant_id AND public.patient_canonical(d.tenant_id, d.patient_id) = NEW.patient_id AND d.state = 'moved_to_balance'
          AND (r.id IS NULL OR r.state = 'failed') AND public.deposit_claimable(d) = NEW.amount) THEN
    RETURN NEW;
  END IF;
  v_left := CASE WHEN NEW.invoice_line_id IS NULL THEN public.balance_paylater_left(NEW.tenant_id, NEW.patient_id) -- Cairkan Saldo
                 ELSE public.line_paylater_left(NEW.tenant_id, NEW.invoice_line_id) END;
  IF v_left = 0 THEN
    RETURN NEW;
  END IF;
  IF NEW.destination <> 'cash' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: paylater_not_to_balance' USING ERRCODE = '55000';
  END IF;
  IF NEW.amount > v_left THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN NEW.invoice_line_id IS NULL THEN 'paylater_saldo_first' ELSE 'paylater_first' END USING ERRCODE = '55000';
  END IF;
  NEW.by_paylater := true;
  RETURN NEW;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.balance_payout_options(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  v_patient uuid := public.patient_canonical(a.tenant_id, p_patient);
  v_balance bigint;
  v_open bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.patients pt WHERE pt.tenant_id = a.tenant_id AND pt.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_balance := coalesce((SELECT x.balance FROM public.balance_accounts x WHERE x.tenant_id = a.tenant_id AND x.patient_id = v_patient), 0);
  v_open := coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = a.tenant_id AND r.patient_id = v_patient AND r.kind = 'balance' AND r.state IN ('requested','approved')), 0);
  RETURN jsonb_build_object('patient', public.kasir_patient_json(a.tenant_id, v_patient, a.role = 'auditor'), 'role', a.role, 'balance', v_balance, 'waiting', v_open,
    'room', greatest(0, v_balance - v_open), 'paylater', least(greatest(0, v_balance - v_open), public.balance_paylater_left(a.tenant_id, v_patient)), 'cash', (SELECT least(o.cash, v_balance) FROM public.balance_origin(a.tenant_id, v_patient) o),
    'requests', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'amount', r.amount, 'state', r.state, 'requested_at', r.requested_at) ORDER BY r.requested_at DESC)
                            FROM public.refunds r WHERE r.tenant_id = a.tenant_id AND r.patient_id = v_patient AND r.kind = 'balance' AND r.state IN ('requested','approved')
                             AND (a.branch_id IS NULL OR r.branch_id = a.branch_id)), '[]'::jsonb));
END
$$;
