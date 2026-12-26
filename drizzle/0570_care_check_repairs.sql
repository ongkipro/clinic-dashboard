-- 0570_care_check_repairs: q-check-care, repairs on 0555, 0557 and 0558. Expand only; no rows change, no right changes. Rollback: the body of 0320, DROP INDEX and RESET of the setting.
-- dispensing_split (on 0320): the rest of a split sale lost the pharmacist's answer "diminum" (0557) and was asked again.
CREATE OR REPLACE FUNCTION public.dispensing_split(p_key text, p_dispensing uuid, p_quantity numeric) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  pi public.prescription_items;
  s record;
  v_line uuid;
  v_block text;
  v_done integer;
  v_limit integer;
  v_rest uuid;
  v_days integer;
  v_id uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_quantity IS NULL OR p_quantity <> trunc(p_quantity) OR d.quantity <> trunc(d.quantity) OR NOT (p_quantity > 0 AND p_quantity < d.quantity) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: split_quantity' USING ERRCODE = '22023';
  END IF;
  IF d.state NOT IN ('queued','prepared') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  IF (public.dispensing_compounding(d)).id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_made' USING ERRCODE = '55000';
  END IF;
  v_line := coalesce(d.invoice_line_id, public.dispensing_exact_line(d));
  IF d.prescription_item_id IS NOT NULL THEN
    SELECT * INTO pi FROM public.prescription_items x WHERE x.tenant_id = d.tenant_id AND x.id = d.prescription_item_id;
    SELECT * INTO s FROM public.prescription_item_state(pi);
    v_done := s.parts; v_limit := s.part_limit;
  ELSE
    SELECT count(*) INTO v_done FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.state = 'handed' AND x.invoice_line_id = v_line;
    v_done := v_done + CASE WHEN d.part > 1 AND NOT EXISTS (SELECT 1 FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.invoice_line_id = v_line AND x.part = 1) THEN 1 ELSE 0 END;
    v_limit := coalesce((public.setting_value_at('SET-48', NULL, clock_timestamp()) ->> 'sebagian')::integer, 4);
  END IF;
  -- the parts that still wait count too: this one is counted below
  v_done := v_done + (SELECT count(*) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.id <> d.id AND x.state IN ('queued','prepared')
                         AND (x.invoice_line_id = v_line OR x.prescription_item_id = d.prescription_item_id));
  -- 0320: and what a split before the bill left on the prescription is one more to come
  IF d.prescription_item_id IS NOT NULL AND v_line IS NOT NULL THEN
    IF (SELECT sum(x.quantity) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.prescription_item_id = d.prescription_item_id AND x.state IN ('queued','prepared')) < s.left_qty THEN
      v_done := v_done + 1;
    END IF;
  END IF;
  -- this part and at least one more after it
  IF v_done + 2 > v_limit THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: last_part' USING ERRCODE = '55000';
  END IF;
  v_days := ceil(d.supply_days * p_quantity / d.quantity);
  IF v_line IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = d.tenant_id AND n.dispensing_id = d.id AND n.ended_at IS NULL) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_taken' USING ERRCODE = '55000';
    ELSIF d.prescription_item_id IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: split_after_payment' USING ERRCODE = '55000';
    END IF;
    IF d.prescription_item_id IS NULL OR public.product_units_open(d) < d.quantity THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: split_not_possible' USING ERRCODE = '55000';
    END IF;
    UPDATE public.dispensings SET quantity = p_quantity, supply_days = v_days WHERE tenant_id = d.tenant_id AND id = d.id;
  ELSE
    v_block := public.dispensing_blocker(d);
    IF v_block IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
    END IF;
    UPDATE public.dispensings SET quantity = p_quantity, supply_days = v_days WHERE tenant_id = d.tenant_id AND id = d.id;
    INSERT INTO public.dispensings (tenant_id, branch_id, visit_id, patient_id, invoice_line_id, prescription_item_id, stock_item_id, quantity, external_use, use_answered, supply_days, part, queued_at)
    SELECT d.tenant_id, d.branch_id, NULL, i.patient_id, l.id, d.prescription_item_id, d.stock_item_id, d.quantity - p_quantity, d.external_use, d.use_answered, CASE WHEN d.supply_days IS NOT NULL THEN greatest(1, d.supply_days - v_days) END,
           1 + coalesce((SELECT max(x.part) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.invoice_line_id = l.id), 1),
           d.queued_at -- the rules of the day it was asked for
      FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id WHERE l.tenant_id = d.tenant_id AND l.id = v_line
    RETURNING id INTO v_rest;
  END IF;
  BEGIN
    INSERT INTO public.dispensing_splits (tenant_id, branch_id, dispensing_id, rest_dispensing_id, quantity_before, quantity_now, command_key, by, "as")
    VALUES (d.tenant_id, d.branch_id, d.id, v_rest, d.quantity, p_quantity, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'dispensing_split');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- stock_batch_twins (0558) looks for the same batch in every branch, on each receipt, count, release and recall and per row of Penarikan Batch; the only index began with the branch, so each look read
-- all batches of the clinic (5.7 s for a search over 6,000 batches, 1.0 s now).
CREATE INDEX stock_batches_twins_idx ON public.stock_batches USING btree (tenant_id, item_id, expiry);--> statement-breakpoint
-- kasir_invoice_search (0555): from the sixth search on one connection PostgreSQL reused a plan that compares every bill with every found patient (1.5 s in place of 0.07 s at 80,000 bills).
ALTER FUNCTION public.kasir_invoice_search(text, uuid) SET plan_cache_mode = force_custom_plan;
