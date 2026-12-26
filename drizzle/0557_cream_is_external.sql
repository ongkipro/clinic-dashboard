-- 0557_cream_is_external: q-clinical (AU-clinical-1, PR-18). Expand only: two columns with a default, new functions, newer bodies. No signed prescription is rewritten.
-- A cream whose box "Obat luar" was left empty was read as a medicine to swallow: the sheet asked for the weight and the label came without OBAT LUAR, TIDAK UNTUK DIMINUM.
-- Now: a cosmetic (its group, or a notification number NA to NE) is always for external use. For every other product somebody answers per line: the doctor on the
-- prescription, the pharmacist on what waits without such an answer (sold without a prescription, or signed before this file). No answer: the prescription is not signed and
-- no label is printed. A copied line (Paket Resep, Pakai Resep Lalu) comes without its answer.
-- use_answered: false on every row from before, so an empty box of then is never taken for "to swallow"; external_use = true counts as an answer.
-- Rollback: the older image always sends external_use and goes on working; the columns stay.
ALTER TABLE public.prescription_items ADD COLUMN use_answered boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE public.dispensings ADD COLUMN use_answered boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- The last answer per product (rx_uses).
CREATE INDEX prescription_items_use_idx ON public.prescription_items USING btree (tenant_id, stock_item_id, added_at) WHERE use_answered OR external_use;--> statement-breakpoint
-- Never swallowed: the pharmacist put it in the group of cosmetics, or its number is a notification number (the same pattern as 0398).
CREATE FUNCTION public.stock_item_cosmetic(p_tenant uuid, p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(public.stock_item_group(p_tenant, p_item) = 'cosmetic', false)
      OR EXISTS (SELECT 1 FROM public.stock_items s WHERE s.tenant_id = p_tenant AND s.id = p_item AND s.registration_no ~* '^\s*((B?POM|NO|NOMOR|NOTIFIKASI)[ .:/-]+(RI[ .:/-]+)?)*N[A-E][ .:/-]*\d')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_item_cosmetic(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- What the label, the pharmacy and the patient page read; also right for a cosmetic queued before this file.
CREATE FUNCTION public.dispensing_external(d public.dispensings) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT d.external_use OR public.stock_item_cosmetic(d.tenant_id, d.stock_item_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_external(public.dispensings) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.dispensing_use_open(d public.dispensings) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT d.state IN ('queued','prepared') AND NOT d.use_answered AND NOT public.dispensing_external(d)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_use_open(public.dispensings) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.prescription_items_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_state text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'prescription items are never deleted' USING ERRCODE = '42501';
  END IF;
  SELECT rx.state INTO v_state FROM public.prescriptions rx WHERE rx.tenant_id = NEW.tenant_id AND rx.id = NEW.prescription_id;
  IF v_state IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'a signed prescription is final' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.removed_at IS NOT NULL THEN
      RAISE EXCEPTION 'an item is added live' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- 0557: the answer of a line that is not removed; once given it is changed, not taken back
  IF OLD.removed_at IS NULL AND NEW.use_answered AND to_jsonb(NEW) - 'external_use' - 'use_answered' = to_jsonb(OLD) - 'external_use' - 'use_answered' THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.visit_id, NEW.prescription_id, NEW.catalog_version_id, NEW.stock_item_id, NEW.kfa_code, NEW.signa,
      NEW.quantity, NEW.external_use, NEW.added_at, NEW.repeats, NEW.supply_days, NEW.use_answered)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.visit_id, OLD.prescription_id, OLD.catalog_version_id, OLD.stock_item_id, OLD.kfa_code, OLD.signa,
      OLD.quantity, OLD.external_use, OLD.added_at, OLD.repeats, OLD.supply_days, OLD.use_answered)
     OR OLD.removed_at IS NOT NULL OR NEW.removed_at IS NULL THEN
    RAISE EXCEPTION 'a prescription item is only removed, once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dispensings_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  k public.prescription_pickups;
  pi public.prescription_items;
  si public.stock_items;
  v_ids text;
  v_ext boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'dispensings are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'queued' OR NEW.prepared_at IS NOT NULL
       OR NEW.visit_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = NEW.tenant_id AND v.branch_id = NEW.branch_id AND v.id = NEW.visit_id AND v.closed_at IS NULL)
       OR NEW.visit_id IS NULL AND NOT EXISTS (
            SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
             WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.invoice_line_id AND i.branch_id = NEW.branch_id AND (i.counter OR i.visit_id IS NOT NULL OR public.invoice_has_package(l.tenant_id, i.id)) AND i.state = 'issued'
               AND i.patient_id IS NOT DISTINCT FROM NEW.patient_id) THEN
      RAISE EXCEPTION 'a dispensing opens queued on an open visit or an issued counter sale' USING ERRCODE = '42501';
    END IF;
    -- 0253: the first row of a sale without a visit. Billed from a pick-up it carries its prescription; anything else may not be a medicine that needs one, nor
    -- (from the clinic's own start date) a product without a group or a number.
    IF NEW.visit_id IS NULL AND NEW.part = 1 THEN
      v_ids := NULLIF(current_setting('app.rx_pickup', true), '');
      IF v_ids IS NOT NULL THEN
        SELECT x.* INTO k FROM public.prescription_pickups x JOIN public.prescription_items y ON y.tenant_id = x.tenant_id AND y.id = x.prescription_item_id
          JOIN public.prescriptions r ON r.tenant_id = x.tenant_id AND r.id = x.prescription_id
         WHERE x.tenant_id = NEW.tenant_id AND x.branch_id = NEW.branch_id AND x.id = ANY (v_ids::uuid[]) AND x.state = 'waiting' AND y.stock_item_id = NEW.stock_item_id AND x.quantity = NEW.quantity
           AND public.patient_canonical(r.tenant_id, r.patient_id) = public.patient_canonical(NEW.tenant_id, NEW.patient_id) ORDER BY x.id LIMIT 1 FOR UPDATE OF x;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pickup_closed' USING ERRCODE = '55000';
        END IF;
        SELECT * INTO pi FROM public.prescription_items x WHERE x.tenant_id = k.tenant_id AND x.id = k.prescription_item_id;
        NEW.prescription_item_id := pi.id;
        NEW.external_use := pi.external_use;
        NEW.supply_days := ceil(pi.supply_days * k.quantity / pi.quantity);
        UPDATE public.prescription_pickups SET state = 'billed', invoice_line_id = NEW.invoice_line_id, closed_by = (SELECT i.issued_by FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id
               AND l.invoice_id = i.id WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.invoice_line_id), closed_at = clock_timestamp() WHERE tenant_id = k.tenant_id AND id = k.id;
      ELSIF NEW.prescription_item_id IS NOT NULL THEN
        RAISE EXCEPTION 'a repeat is billed from its pick-up' USING ERRCODE = '42501';
      ELSE
        SELECT * INTO si FROM public.stock_items x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.stock_item_id;
        IF public.stock_item_needs_rx(si.tenant_id, NEW.branch_id, si.id, NEW.queued_at) THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: needs_prescription' USING ERRCODE = '22023';
        ELSIF public.pharmacy_rules_on(NEW.tenant_id, NEW.branch_id, NEW.queued_at) AND public.stock_item_incomplete(si) IS NOT NULL THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: product_incomplete' USING ERRCODE = '22023';
        END IF;
      END IF;
    -- 0328: a product chosen in a visit without a prescription; before, it was billed and paid first and refused at the hand-over
    ELSIF NEW.visit_id IS NOT NULL AND NEW.part = 1 AND NEW.prescription_item_id IS NULL AND public.stock_item_needs_rx(NEW.tenant_id, NEW.branch_id, NEW.stock_item_id, NEW.queued_at) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: needs_prescription' USING ERRCODE = '22023';
    END IF;
    -- 0557: the answer of the doctor, else the one the pharmacist gave for an earlier hand-over of the same line
    IF NEW.prescription_item_id IS NOT NULL THEN
      SELECT x.external_use INTO v_ext FROM public.prescription_items x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.prescription_item_id AND (x.use_answered OR x.external_use);
      IF NOT FOUND THEN
        SELECT x.external_use INTO v_ext FROM public.dispensings x WHERE x.tenant_id = NEW.tenant_id AND x.prescription_item_id = NEW.prescription_item_id AND x.use_answered ORDER BY x.queued_at DESC, x.id DESC LIMIT 1;
      END IF;
      NEW.use_answered := v_ext IS NOT NULL;
      NEW.external_use := coalesce(v_ext, false);
    ELSE
      NEW.use_answered := NEW.use_answered OR NEW.external_use;
    END IF;
    RETURN NEW;
  END IF;
  -- 0188: a refund of some of the units lowers a waiting dispensing; nothing else changes with it, and it never grows.
  -- 0253: so does a hand-over split in parts; the pharmacist fills in the days it lasts.
  IF OLD.state IN ('queued','prepared') AND NEW.quantity > 0 AND NEW.quantity <= OLD.quantity AND to_jsonb(NEW) <> to_jsonb(OLD)
     AND to_jsonb(NEW) - 'quantity' - 'supply_days' = to_jsonb(OLD) - 'quantity' - 'supply_days' THEN
    RETURN NEW;
  END IF;
  -- 0557: the pharmacist's answer while it waits, never over the answer of the doctor
  IF OLD.state IN ('queued','prepared') AND NEW.use_answered AND to_jsonb(NEW) - 'external_use' - 'use_answered' = to_jsonb(OLD) - 'external_use' - 'use_answered'
     AND NOT EXISTS (SELECT 1 FROM public.prescription_items x WHERE x.tenant_id = OLD.tenant_id AND x.id = OLD.prescription_item_id AND (x.use_answered OR x.external_use)) THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.visit_id, NEW.patient_id, NEW.selection_item_id, NEW.prescription_item_id, NEW.invoice_line_id, NEW.stock_item_id, NEW.quantity,
      NEW.external_use, NEW.queued_at, NEW.part, NEW.supply_days, NEW.use_answered)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.visit_id, OLD.patient_id, OLD.selection_item_id, OLD.prescription_item_id, OLD.invoice_line_id, OLD.stock_item_id, OLD.quantity,
      OLD.external_use, OLD.queued_at, OLD.part, OLD.supply_days, OLD.use_answered)
     OR OLD.state IN ('handed','cancelled')
     OR NOT (OLD.state = 'queued' AND NEW.state IN ('prepared','cancelled') OR OLD.state = 'prepared' AND NEW.state IN ('handed','cancelled'))
     OR OLD.prepared_at IS NOT NULL AND (NEW.prepared_at, NEW.prepared_by, NEW.prepare_key, NEW.depot_id) IS DISTINCT FROM (OLD.prepared_at, OLD.prepared_by, OLD.prepare_key, OLD.depot_id) THEN
    RAISE EXCEPTION 'a dispensing moves queued → prepared → handed or cancelled, once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.labels_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'labels are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND ((NEW.id, NEW.tenant_id, NEW.branch_id, NEW.dispensing_id, NEW.first_printed_at)
                           IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.dispensing_id, OLD.first_printed_at)
                           OR NEW.print_count <> OLD.print_count + 1) THEN
    RAISE EXCEPTION 'a label is only reprinted' USING ERRCODE = '42501';
  END IF;
  RETURN NEW; -- 0557: the kind is that of the last print
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.label_print(p_dispensing uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  v_kind text;
BEGIN
  IF d.state NOT IN ('queued','prepared') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  IF public.dispensing_use_open(d) THEN -- 0557: a label that does not know this is not printed
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_required' USING ERRCODE = '22023';
  END IF;
  v_kind := CASE WHEN public.dispensing_external(d) THEN 'external_use' ELSE 'internal' END;
  INSERT INTO public.labels (tenant_id, branch_id, dispensing_id, kind, last_printed_by)
  VALUES (d.tenant_id, d.branch_id, d.id, v_kind, a.staff_id)
  ON CONFLICT (tenant_id, dispensing_id) DO UPDATE SET kind = EXCLUDED.kind, print_count = labels.print_count + 1, last_printed_at = clock_timestamp(), last_printed_by = EXCLUDED.last_printed_by;
  RETURN v_kind;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.prescription_item_add(p_key text, p_rx uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_actor(ARRAY['doctor']);
  rx public.prescriptions := public.prescription_draft_locked(a.tenant_id, a.branch_id, a.staff_id, p_rx);
  v_ver uuid;
  v_qty numeric;
  v_cat uuid;
  v_stock uuid;
  v_id uuid;
  v_cosmetic boolean;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'catalog_version_id' - 'quantity' - 'signa' - 'kfa_code' - 'external_use' - 'repeats' - 'supply_days' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'signa') IS DISTINCT FROM 'string' OR length(btrim(p ->> 'signa')) NOT BETWEEN 3 AND 200
     OR p ? 'external_use' AND jsonb_typeof(p -> 'external_use') NOT IN ('boolean','null')
     OR p ? 'repeats' AND coalesce(p ->> 'repeats', '') !~ '^\d$' OR p ? 'supply_days' AND coalesce(p ->> 'supply_days', '') !~ '^[1-9]\d{0,2}$'
     OR p ? 'kfa_code' AND coalesce(p ->> 'kfa_code', '') !~ '^[0-9A-Za-z.-]{3,40}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: item' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_ver := (p ->> 'catalog_version_id')::uuid;
    v_qty := (p ->> 'quantity')::numeric;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: item' USING ERRCODE = '22023';
  END;
  IF v_qty IS NULL OR NOT (v_qty > 0 AND v_qty <= 100000 AND scale(v_qty) <= 4) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: quantity' USING ERRCODE = '22023';
  END IF;
  -- STOCK-02: a repeat needs the days one round lasts, and the last round must start inside the 90 days a prescription can hold
  IF coalesce((p ->> 'supply_days')::integer, 1) > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: supply_days' USING ERRCODE = '22023';
  END IF;
  IF coalesce((p ->> 'repeats')::integer, 0) > 0 THEN
    IF NOT p ? 'supply_days' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: repeats_need_days' USING ERRCODE = '22023';
    ELSIF (p ->> 'repeats')::integer * (p ->> 'supply_days')::integer >= 90 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: repeats_too_long' USING ERRCODE = '22023';
    ELSIF v_qty <> trunc(v_qty) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: repeats_whole_units' USING ERRCODE = '22023';
    END IF;
  END IF;
  SELECT it.id INTO v_cat FROM public.catalog_versions cv JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
   WHERE cv.tenant_id = a.tenant_id AND cv.id = v_ver AND cv.state = 'active' AND it.kind = 'product';
  IF v_cat IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: product not found' USING ERRCODE = 'P0002';
  END IF;
  IF public.pharmacy_special(a.tenant_id, v_cat) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
  END IF;
  SELECT si.id INTO v_stock FROM public.stock_items si WHERE si.tenant_id = a.tenant_id AND si.catalog_item_id = v_cat AND si.active;
  IF v_stock IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: product_without_stock_item' USING ERRCODE = '22023';
  END IF;
  -- 0557: a cosmetic is for external use, whatever is sent; of any other product the doctor says it. null: still to be answered before signing (a copied line)
  v_cosmetic := public.stock_item_cosmetic(a.tenant_id, v_stock);
  IF NOT v_cosmetic AND NOT p ? 'external_use' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_required' USING ERRCODE = '22023';
  END IF;
  PERFORM public.catalog_version_reference(v_ver);
  INSERT INTO public.prescription_items (tenant_id, branch_id, visit_id, prescription_id, catalog_version_id, stock_item_id, kfa_code, signa, quantity, external_use, use_answered, repeats, supply_days)
  VALUES (rx.tenant_id, rx.branch_id, rx.visit_id, rx.id, v_ver, v_stock, p ->> 'kfa_code', btrim(p ->> 'signa'), v_qty, v_cosmetic OR coalesce((p ->> 'external_use')::boolean, false), v_cosmetic OR p ->> 'external_use' IS NOT NULL, coalesce((p ->> 'repeats')::smallint, 0), (p ->> 'supply_days')::smallint)
  RETURNING id INTO v_id;
  RETURN v_id;
END
$function$;--> statement-breakpoint
-- "Dioles atau diminum?" on a line of the own draft.
CREATE FUNCTION public.prescription_item_use_set(p_rx uuid, p_item uuid, p_external boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['doctor']);
  rx public.prescriptions := public.prescription_draft_locked(a.tenant_id, a.branch_id, a.staff_id, p_rx);
  i public.prescription_items;
BEGIN
  IF p_external IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO i FROM public.prescription_items x WHERE x.tenant_id = rx.tenant_id AND x.prescription_id = rx.id AND x.id = p_item AND x.removed_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: item not found' USING ERRCODE = 'P0002';
  ELSIF NOT p_external AND public.stock_item_cosmetic(i.tenant_id, i.stock_item_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_cosmetic' USING ERRCODE = '22023';
  END IF;
  UPDATE public.prescription_items SET external_use = p_external, use_answered = true WHERE tenant_id = i.tenant_id AND id = i.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.prescription_item_use_set(uuid, uuid, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.prescription_item_use_set(uuid, uuid, boolean) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.prescription_sign(p_rx uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_actor(ARRAY['doctor']);
  rx public.prescriptions;
  v_now timestamptz := clock_timestamp();
  v_set jsonb;
  v_days integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.staff s
                   JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                   JOIN public.auth_user u ON u.id = m.account_id AND u.two_factor_enabled
                  WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: second_factor_required' USING ERRCODE = '42501';
  END IF;
  rx := public.prescription_draft_locked(a.tenant_id, a.branch_id, a.staff_id, p_rx);
  IF NOT EXISTS (SELECT 1 FROM public.prescription_items i WHERE i.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: empty_prescription' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = rx.tenant_id AND v.id = rx.visit_id AND v.closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the visit is closed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.prescription_items i JOIN public.stock_items si ON si.tenant_id = i.tenant_id AND si.id = i.stock_item_id
              WHERE i.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL AND public.pharmacy_special(si.tenant_id, si.catalog_item_id)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
  END IF;
  -- 0557: every line knows whether it is swallowed; a cosmetic of an older draft is written down as external
  UPDATE public.prescription_items i SET external_use = true, use_answered = true
   WHERE i.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL AND NOT i.external_use AND public.stock_item_cosmetic(i.tenant_id, i.stock_item_id);
  IF EXISTS (SELECT 1 FROM public.prescription_items i WHERE i.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL AND NOT i.external_use AND NOT i.use_answered) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_required' USING ERRCODE = '22023';
  END IF;
  v_set := public.setting_value_at('SET-48', NULL, v_now);
  v_days := (v_set ->> CASE WHEN rx.is_acute THEN 'masa_akut' ELSE 'masa' END)::integer;
  IF v_days IS NULL OR v_days NOT BETWEEN 1 AND 90 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: prescription validity setting' USING ERRCODE = '55000';
  END IF;
  v_days := public.prescription_days(rx, v_set); -- 0253 (STOCK-01)
  UPDATE public.prescriptions SET state = 'signed', signed_at = v_now, valid_until = v_now + make_interval(days => v_days), set48_snapshot = v_set
   WHERE tenant_id = rx.tenant_id AND id = rx.id;
  INSERT INTO public.dispensings (tenant_id, branch_id, visit_id, patient_id, prescription_item_id, stock_item_id, quantity, external_use, supply_days)
  SELECT i.tenant_id, i.branch_id, i.visit_id, rx.patient_id, i.id, i.stock_item_id, i.quantity, i.external_use, i.supply_days
    FROM public.prescription_items i WHERE i.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL ORDER BY i.id;
  PERFORM public.pharmacy_visit_steps(rx.tenant_id, rx.visit_id);
  PERFORM public.audit_append('sign', 'prescription', rx.id, 'success', 'prescription_signed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (rx.branch_id, 'PrescriptionSigned', 'prescription', rx.id, jsonb_build_object('prescription_id', rx.id, 'visit_id', rx.visit_id));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.prescription_fill(p_key text, p_rx uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['doctor']);
  rx public.prescriptions := public.prescription_draft_locked(a.tenant_id, a.branch_id, a.staff_id, p_rx);
  v public.visits;
  v_id uuid;
  v_lines jsonb;
  q jsonb;
  v_n integer := 0;
  v_version uuid;
  v_name text;
  v_why text;
  v_added jsonb := '[]'::jsonb;
  v_left jsonb := '[]'::jsonb;
  v_item uuid;
  v_open integer := 0;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'preset' - 'last' <> '{}'::jsonb OR (p ? 'preset') = (p ? 'last')
     OR coalesce(p ->> 'preset', p ->> 'last', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: source' USING ERRCODE = '22023';
  END IF;
  v_id := coalesce(p ->> 'preset', p ->> 'last')::uuid;
  IF p ? 'preset' THEN
    SELECT x.lines INTO v_lines FROM public.rx_presets x WHERE x.tenant_id = a.tenant_id AND x.id = v_id AND x.removed_at IS NULL AND (x.shared OR x.created_by = a.staff_id);
  ELSE
    SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = rx.visit_id;
    v_lines := CASE WHEN public.rx_last(v) = v_id THEN public.rx_lines(a.tenant_id, v_id) END;
  END IF;
  IF v_lines IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: package or prescription not found' USING ERRCODE = 'P0002';
  END IF;
  FOR q IN SELECT o.l FROM jsonb_array_elements(v_lines) WITH ORDINALITY o(l, n) ORDER BY o.n LOOP
    v_n := v_n + 1;
    v_why := NULL;
    v_version := NULL;
    SELECT cv.id, cv.name INTO v_version, v_name FROM public.catalog_versions cv WHERE cv.tenant_id = a.tenant_id AND cv.item_id = (q ->> 'item_id')::uuid AND cv.state = 'active';
    v_name := coalesce(v_name, q ->> 'name');
    IF v_version IS NULL THEN
      v_why := 'not_in_catalog';
    ELSIF EXISTS (SELECT 1 FROM public.prescription_items i JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id
                   WHERE i.tenant_id = a.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL AND cv.item_id = (q ->> 'item_id')::uuid) THEN
      v_why := 'already';
    ELSIF public.rx_allergy_in_name(a.tenant_id, rx.patient_id, v_name) THEN
      v_why := 'allergy';
    ELSE
      BEGIN
        v_item := public.prescription_item_add(p_key || '.' || v_n, rx.id, jsonb_strip_nulls(jsonb_build_object('catalog_version_id', v_version, 'quantity', (q ->> 'quantity')::numeric, 'signa', q ->> 'signa', 'supply_days', q -> 'supply_days'))
          || '{"external_use": null}'::jsonb); -- 0557: the answer is given again on the line
      EXCEPTION WHEN invalid_parameter_value OR no_data_found OR SQLSTATE 'P0002' THEN
        v_why := CASE WHEN SQLERRM LIKE '%special_item%' THEN 'special_item' WHEN SQLERRM LIKE '%product_without_stock_item%' THEN 'not_in_catalog' ELSE 'refused' END;
      END;
    END IF;
    IF v_why IS NULL THEN
      v_added := v_added || to_jsonb(v_name);
      v_open := v_open + (SELECT count(*) FROM public.prescription_items i WHERE i.tenant_id = a.tenant_id AND i.id = v_item AND NOT i.use_answered)::integer;
    ELSE
      v_left := v_left || jsonb_build_object('name', v_name, 'why', v_why);
    END IF;
  END LOOP;
  PERFORM public.audit_append('settings_change', 'prescription', rx.id, 'success', CASE WHEN p ? 'preset' THEN 'prescription_from_preset' ELSE 'prescription_from_last' END);
  RETURN jsonb_build_object('added', v_added, 'left', v_left, 'open', v_open);
END
$$;--> statement-breakpoint
-- For the doctor who writes: which products of the catalogue are cosmetics, and what was answered last for the others. An empty box from before 0557 is no answer.
CREATE FUNCTION public.rx_uses() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['doctor']);
BEGIN
  RETURN coalesce((SELECT jsonb_object_agg(cv.id, jsonb_build_object('cosmetic', public.stock_item_cosmetic(si.tenant_id, si.id), 'last', l.external_use))
    FROM public.stock_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.item_id = si.catalog_item_id AND cv.state = 'active'
    JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id AND it.kind = 'product'
    LEFT JOIN LATERAL (SELECT i.external_use FROM public.prescription_items i JOIN public.prescriptions r ON r.tenant_id = i.tenant_id AND r.id = i.prescription_id AND r.state = 'signed'
        WHERE i.tenant_id = si.tenant_id AND i.stock_item_id = si.id AND i.removed_at IS NULL AND (i.use_answered OR i.external_use) ORDER BY i.added_at DESC, i.id DESC LIMIT 1) l ON true
   WHERE si.tenant_id = a.tenant_id AND si.active), '{}'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.rx_uses() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.rx_uses() TO clinic_app;--> statement-breakpoint
-- The pharmacist's answer for what waits without one of the doctor; may be corrected until it is handed over. What the doctor signed stays as it is.
CREATE FUNCTION public.dispensing_use_set(p_dispensing uuid, p_external boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
BEGIN
  IF p_external IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_required' USING ERRCODE = '22023';
  ELSIF d.state NOT IN ('queued','prepared') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  ELSIF public.stock_item_cosmetic(d.tenant_id, d.stock_item_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_cosmetic' USING ERRCODE = '22023';
  ELSIF EXISTS (SELECT 1 FROM public.prescription_items i WHERE i.tenant_id = d.tenant_id AND i.id = d.prescription_item_id AND (i.use_answered OR i.external_use)) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: use_by_doctor' USING ERRCODE = '42501';
  END IF;
  UPDATE public.dispensings SET external_use = p_external, use_answered = true WHERE tenant_id = d.tenant_id AND id = d.id;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', CASE WHEN p_external THEN 'dispensing_use_external' ELSE 'dispensing_use_swallowed' END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_use_set(uuid, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.dispensing_use_set(uuid, boolean) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.pharmacy_dispensing_row(d dispensings)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_depot uuid := coalesce(d.depot_id, public.dispensing_depot(d));
  v_hint jsonb;
  v_short boolean := false;
BEGIN
  v_hint := CASE WHEN d.state IN ('queued','prepared') THEN public.dispensing_hint(d, v_depot) END;
  IF v_hint IS NULL AND d.state IN ('queued','prepared') AND public.dispensing_until(d) IS NOT NULL THEN
    v_short := public.pharmacy_fefo_hint(d.tenant_id, v_depot, d.stock_item_id, d.quantity) IS NOT NULL;
  END IF;
  RETURN jsonb_build_object('id', d.id, 'state', d.state,
    'source', CASE WHEN d.prescription_item_id IS NOT NULL THEN 'prescription' WHEN d.selection_item_id IS NOT NULL THEN 'selection' ELSE 'counter' END,
    'declined', (SELECT jsonb_build_object('units', n.units, 'cause', n.cause) FROM public.product_declines n
                  WHERE n.tenant_id = d.tenant_id AND n.dispensing_id = d.id AND n.ended_at IS NULL AND d.state IN ('queued','prepared')),
    'release', (SELECT r.kind FROM public.dispensing_releases r WHERE r.tenant_id = d.tenant_id AND r.dispensing_id = d.id),
    'patient', public.pharmacy_dispensing_patient(d), 'item', public.pharmacy_item_name(d.tenant_id, d.stock_item_id),
    'quantity', d.quantity, 'external_use', public.dispensing_external(d), 'use_open', public.dispensing_use_open(d),
    -- 0557: answered by the pharmacist, who may correct it while it waits
    'use_own', d.use_answered AND d.state IN ('queued','prepared') AND NOT public.stock_item_cosmetic(d.tenant_id, d.stock_item_id)
      AND NOT EXISTS (SELECT 1 FROM public.prescription_items i WHERE i.tenant_id = d.tenant_id AND i.id = d.prescription_item_id AND (i.use_answered OR i.external_use)),
     'queued_at', d.queued_at, 'prepared_at', d.prepared_at, 'handed_at', d.handed_at,
    'depot', (SELECT jsonb_build_object('id', x.id, 'name', x.name, 'kind', x.kind) FROM public.depots x WHERE x.tenant_id = d.tenant_id AND x.id = v_depot),
    'suggestion', v_hint,
    'blocker', coalesce(public.dispensing_blocker(d), CASE WHEN d.state IN ('queued','prepared') AND v_hint IS NULL
                                                       THEN CASE WHEN public.dispensing_compounded(d) THEN 'not_compounded' WHEN v_short THEN 'batch_too_short' ELSE 'stock_unavailable' END END),
    -- why it is here without a visit: the rest or a repeat of a prescription, as the bill line says it was asked for (0253)
    'pickup', (SELECT k.kind FROM public.prescription_pickups k WHERE k.tenant_id = d.tenant_id AND k.invoice_line_id = d.invoice_line_id AND k.state = 'billed' LIMIT 1),
    'has_visit', d.visit_id IS NOT NULL, 'part', d.part, 'supply_days', d.supply_days, 'group', public.stock_item_group(d.tenant_id, d.stock_item_id, d.queued_at), 'checks_needed', to_jsonb(public.dispensing_checks(d)),
    'days_needed', d.supply_days IS NULL AND d.state IN ('queued','prepared') AND public.dispensing_medicine(d) AND public.pharmacy_rules_on(d.tenant_id, d.branch_id, d.queued_at),
    'compounded', public.dispensing_compounded(d),
    'label', (SELECT jsonb_build_object('kind', l.kind, 'print_count', l.print_count, 'last_printed_at', l.last_printed_at)
                FROM public.labels l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.prescription_get(p_rx uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist','doctor','facility_head','records_officer']);
  rx public.prescriptions;
BEGIN
  SELECT * INTO rx FROM public.prescriptions x WHERE x.tenant_id = a.tenant_id AND x.id = p_rx;
  IF NOT FOUND OR rx.branch_id <> a.branch_id OR NOT public.pharmacy_readable(rx.tenant_id, rx.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: prescription not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'prescription', rx.id, 'success', 'prescription_viewed');
  RETURN jsonb_build_object('id', rx.id, 'state', rx.state, 'is_acute', rx.is_acute, 'created_at', rx.created_at, 'signed_at', rx.signed_at, 'valid_until', rx.valid_until,
    'patient', public.pharmacy_patient_json(rx.tenant_id, rx.visit_id), 'weight_kg', rx.weight_kg, 'measured_kg', CASE WHEN rx.state = 'draft' THEN public.visit_weight(rx.tenant_id, rx.visit_id) END,
    'age', (SELECT extract(year FROM age(public.stock_local_date(rx.tenant_id, rx.branch_id, coalesce(rx.signed_at, clock_timestamp())), pt.birth_date))::integer FROM public.patients pt WHERE pt.tenant_id = rx.tenant_id AND pt.id = public.patient_canonical(rx.tenant_id, rx.patient_id)),
    -- a draft: how long it will hold when it is signed now
    'valid_days', CASE WHEN rx.state = 'draft' THEN public.prescription_days(rx, public.setting_value_at('SET-48', NULL, clock_timestamp())) END,
    'prescriber', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = rx.tenant_id AND s.id = rx.prescriber_staff_id),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'item', public.pharmacy_item_name(i.tenant_id, i.stock_item_id), 'signa', i.signa,
                                 'kfa_code', i.kfa_code, 'quantity', i.quantity, 'version', i.catalog_version_id, 'external_use', i.external_use OR rx.state = 'draft' AND public.stock_item_cosmetic(i.tenant_id, i.stock_item_id),
                                 'use_open', rx.state = 'draft' AND NOT i.external_use AND NOT i.use_answered AND NOT public.stock_item_cosmetic(i.tenant_id, i.stock_item_id), 'repeats', i.repeats, 'supply_days', i.supply_days,
                                 'handed', (SELECT coalesce(sum(d.quantity), 0) FROM public.dispensings d WHERE d.tenant_id = i.tenant_id AND d.prescription_item_id = i.id AND d.state = 'handed'),
                                 'dispensing', (SELECT jsonb_build_object('id', d.id, 'state', d.state) FROM public.dispensings d WHERE d.tenant_id = i.tenant_id AND d.prescription_item_id = i.id AND d.visit_id IS NOT NULL))
                                 ORDER BY i.added_at, i.id)
                         FROM public.prescription_items i WHERE i.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.prescription_copy(p_dispensing uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist','doctor']);
  rx public.prescriptions;
  b public.branches;
  v_today date;
BEGIN
  SELECT r.* INTO rx FROM public.dispensings d
    JOIN public.prescription_items i ON i.tenant_id = d.tenant_id AND i.id = d.prescription_item_id
    JOIN public.prescriptions r ON r.tenant_id = i.tenant_id AND r.id = i.prescription_id
   WHERE d.tenant_id = a.tenant_id AND d.id = p_dispensing AND d.branch_id = a.branch_id;
  IF NOT FOUND OR rx.branch_id <> a.branch_id OR a.role = 'doctor' AND rx.prescriber_staff_id <> a.staff_id OR rx.signed_at IS NULL OR NOT public.pharmacy_readable(rx.tenant_id, rx.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: prescription not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = rx.tenant_id AND x.id = rx.branch_id;
  v_today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  PERFORM public.audit_append('clinical_read', 'prescription', rx.id, 'success', 'prescription_copied');
  RETURN jsonb_build_object('id', rx.id, 'state', rx.state, 'signed_at', rx.signed_at, 'printed_at', clock_timestamp(),
    'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = rx.tenant_id), 'branch', b.name, 'address', b.address, 'licence_number', b.licence_number, 'phone', b.whatsapp_number, 'role', a.role,
    'weight_kg', rx.weight_kg, 'age', (SELECT extract(year FROM age(public.stock_local_date(rx.tenant_id, rx.branch_id, coalesce(rx.signed_at, clock_timestamp())), pt.birth_date))::integer FROM public.patients pt WHERE pt.tenant_id = rx.tenant_id AND pt.id = public.patient_canonical(rx.tenant_id, rx.patient_id)),
    'sex', (SELECT pt.sex FROM public.patients pt WHERE pt.tenant_id = rx.tenant_id AND pt.id = public.patient_canonical(rx.tenant_id, rx.patient_id)),
    'patient_address', (SELECT pt.address FROM public.patients pt WHERE pt.tenant_id = rx.tenant_id AND pt.id = public.patient_canonical(rx.tenant_id, rx.patient_id)),
    'patient', public.pharmacy_patient_json(rx.tenant_id, rx.visit_id),
    'birth_date', (SELECT pt.birth_date FROM public.visits v JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = v.patient_id
                    WHERE v.tenant_id = rx.tenant_id AND v.id = rx.visit_id),
    'prescriber', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = rx.tenant_id AND s.id = rx.prescriber_staff_id),
    'prescriber_sip', (SELECT c.number FROM public.staff_credentials c WHERE c.tenant_id = rx.tenant_id AND c.staff_id = rx.prescriber_staff_id AND c.kind = 'sip'
                          AND c.branch_id = rx.branch_id AND c.state = 'verified' ORDER BY c.valid_from DESC, c.id DESC LIMIT 1),
    'pharmacist', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'pharmacist_sipa', (SELECT c.number FROM public.staff_credentials c WHERE c.tenant_id = a.tenant_id AND a.role = 'pharmacist' AND c.staff_id = a.staff_id AND c.kind = 'sipa'
                          AND c.branch_id = rx.branch_id AND c.state = 'verified' AND c.valid_from <= v_today AND (c.expires_on IS NULL OR c.expires_on >= v_today)
                          ORDER BY c.valid_from DESC, c.id DESC LIMIT 1),
    'copies', coalesce((SELECT jsonb_agg(jsonb_build_object('purpose', c.purpose, 'at', c.at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.by)) ORDER BY c.at DESC, c.id DESC)
                          FROM public.prescription_copies c WHERE c.tenant_id = rx.tenant_id AND c.prescription_id = rx.id), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'item', public.pharmacy_item_name(i.tenant_id, i.stock_item_id), 'signa', i.signa,
                                 'quantity', i.quantity, 'external_use', i.external_use, 'cosmetic', public.stock_item_cosmetic(i.tenant_id, i.stock_item_id), 'repeats', i.repeats, 'supply_days', i.supply_days,
                                 'handed_quantity', (SELECT coalesce(sum(d.quantity), 0) FROM public.dispensings d WHERE d.tenant_id = i.tenant_id AND d.prescription_item_id = i.id AND d.state = 'handed'),
                                 'handed', EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = i.tenant_id AND d.prescription_item_id = i.id AND d.state = 'handed'))
                                 ORDER BY i.added_at, i.id)
                         FROM public.prescription_items i WHERE i.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_page_content(p_tenant uuid, p_patient uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_people uuid[] := public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient));
  v_can_write boolean := public.tenant_capability('existing_appointment');
BEGIN
  RETURN jsonb_build_object(
    'name', (SELECT p.full_name FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = p_patient),
    'female', (SELECT p.sex = 'female' FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = p_patient),
    'can_write', v_can_write,
    'appointments', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at) FROM (
      SELECT ap.starts_at AS at, jsonb_build_object('id', ap.id, 'starts_at', ap.starts_at, 'timezone', b.timezone, 'service', v.name, 'branch', b.name, 'address', b.address, 'map_url', b.map_url,
               'state', ap.state, 'hold_until', ap.hold_until, 'can', public.patient_page_can(ap, p_now),
               'limit_hours', (public.deposit_setting(ap.branch_id, p_now)).cutoff_hours,
               'deposit', (SELECT jsonb_build_object('amount', d.amount, 'result', CASE WHEN EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.state = 'waiting') THEN 'waiting'
                             ELSE (public.deposit_change_result(ap, d, false, 'patient_online')).result END)
                             FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.state = 'held'),
               'asked', (SELECT r.kind FROM public.patient_page_requests r WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.done_at IS NULL ORDER BY r.created_at DESC LIMIT 1),
               'before', (SELECT jsonb_build_object('text', nullif(btrim(coalesce(v.before_text, '')), ''), 'days', v.before_days))) AS j
        FROM public.appointments ap JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
        JOIN public.catalog_versions v ON v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id
       WHERE ap.tenant_id = p_tenant AND ap.patient_id = ANY (v_people) AND ap.state IN ('held','booked','confirmed') AND public.appointment_live(ap) AND ap.ends_at > p_now
       ORDER BY ap.starts_at LIMIT 10) x), '[]'::jsonb),
    'packages', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'left', s.n, 'until', public.package_last_day(pk)) ORDER BY pk.validity_end, pk.id)
        FROM public.packages pk JOIN public.catalog_versions cv ON cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
        CROSS JOIN LATERAL (SELECT count(*) AS n FROM public.package_sessions y WHERE y.tenant_id = pk.tenant_id AND y.package_id = pk.id AND y.state IN ('available','reserved')) s
       WHERE pk.tenant_id = p_tenant AND pk.patient_id = ANY (v_people) AND pk.state = 'active' AND s.n > 0 AND public.package_ends_at(pk) > p_now), '[]'::jsonb),
    -- the plan as the patient got it: names, how often and the week a stage begins; not what the doctor calls the condition
    'plan', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'stage', t.stage, 'qty', t.qty, 'kind', it.kind,
               'done', (SELECT count(*) FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.plan_item_id = t.id AND e.state = 'finished' AND e.counted),
               'from', CASE WHEN d.w ? t.stage::text THEN (c.created_at AT TIME ZONE b.timezone)::date + 7 * (d.w ->> t.stage::text)::integer END) ORDER BY c.created_at, t.stage, t.created_at, t.id)
        FROM public.care_plans c JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
        JOIN public.examinations ex ON ex.tenant_id = c.tenant_id AND ex.id = c.created_exam_id AND ex.state = 'signed'
        JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
        JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
        LEFT JOIN LATERAL (SELECT pd.stage_weeks AS w FROM public.plan_details pd WHERE pd.tenant_id = c.tenant_id AND pd.plan_id = c.id ORDER BY pd.recorded_at DESC, pd.id DESC LIMIT 1) d ON true
       WHERE c.tenant_id = p_tenant AND c.patient_id = ANY (v_people) AND c.state = 'active' AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id) AND NOT public.plan_item_silent(t.tenant_id, t.id)), '[]'::jsonb),
    -- what she was handed in the last half year, the newest of each product: the words of its label
    'products', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at DESC, x.name) FROM (
      SELECT DISTINCT ON (d.stock_item_id) d.handed_at AS at, cv.name, jsonb_build_object('name', cv.name, 'on', public.stock_local_date(d.tenant_id, d.branch_id, d.handed_at), 'use', coalesce(pi.signa, nullif(btrim(coalesce(si.patient_use, '')), '')),
               'external', public.dispensing_external(d), 'compounded', m.id IS NOT NULL, 'storage', coalesce(m.storage, si.storage),
               'until', coalesce(m.use_by, (SELECT min(b.expiry) FROM public.dispensing_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id))) AS j
        FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
        JOIN LATERAL (SELECT c.name FROM public.catalog_versions c WHERE c.tenant_id = si.tenant_id AND c.item_id = si.catalog_item_id ORDER BY c.state = 'active' DESC, c.version DESC LIMIT 1) cv ON true
        LEFT JOIN public.prescription_items pi ON pi.tenant_id = d.tenant_id AND pi.id = d.prescription_item_id
        LEFT JOIN LATERAL public.dispensing_compounding(d) m ON true
       WHERE d.tenant_id = p_tenant AND d.patient_id = ANY (v_people) AND d.state = 'handed' AND d.handed_at > p_now - interval '180 days'
       ORDER BY d.stock_item_id, d.handed_at DESC) x), '[]'::jsonb),
    -- Rutinitas di Rumah (CF-7)
    'routine', public.routine_for_page(p_tenant, v_people, public.stock_local_date(p_tenant, (SELECT p.registered_branch_id FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = p_patient), p_now)),
    'aftercare', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at DESC, x.name) FROM (
      SELECT DISTINCT ON (cv.item_id) v.checked_in_at AS at, cv.name, jsonb_build_object('name', cv.name, 'aftercare', cv.aftercare_text, 'on', (v.checked_in_at AT TIME ZONE b.timezone)::date) AS j
        FROM public.aftercare_notices n JOIN public.visits v ON v.tenant_id = n.tenant_id AND v.id = n.visit_id JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
        CROSS JOIN LATERAL unnest(n.catalog_version_ids) i(v) JOIN public.catalog_versions cv ON cv.tenant_id = n.tenant_id AND cv.id = i.v
       WHERE n.tenant_id = p_tenant AND n.patient_id = ANY (v_people) AND v.checked_in_at > p_now - interval '90 days'
       ORDER BY cv.item_id, v.checked_in_at DESC) x), '[]'::jsonb),
    'receipts', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at DESC) FROM (
      SELECT r.issued_at AS at, jsonb_build_object('id', r.id, 'number', r.number, 'total', r.total, 'at', r.issued_at, 'timezone', b.timezone, 'branch', b.name, 'body', r.body, 'void', i.state = 'void') AS j
        FROM public.receipts r JOIN public.invoices i ON i.tenant_id = r.tenant_id AND i.id = r.invoice_id JOIN public.branches b ON b.tenant_id = r.tenant_id AND b.id = r.branch_id
       WHERE r.tenant_id = p_tenant AND i.patient_id = ANY (v_people) ORDER BY r.issued_at DESC LIMIT 10) x), '[]'::jsonb),
    'answers', (SELECT jsonb_build_object('answers', a.answers, 'at', a.created_at, 'checked', a.checked_at IS NOT NULL) FROM public.patient_previsit_answers a WHERE a.tenant_id = p_tenant AND a.patient_id = ANY (v_people) ORDER BY a.created_at DESC, a.id DESC LIMIT 1),
    'requests', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at DESC) FROM (
      SELECT r.created_at AS at, jsonb_build_object('id', r.id, 'kind', r.kind, 'note', r.note, 'wish_on', r.wish_on, 'wish_part', r.wish_part, 'at', r.created_at, 'done', r.done_at IS NOT NULL, 'answer', r.answer) AS j
        FROM public.patient_page_requests r WHERE r.tenant_id = p_tenant AND r.patient_id = ANY (v_people) AND (r.done_at IS NULL OR r.done_at > p_now - interval '30 days') ORDER BY r.created_at DESC LIMIT 10) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.routine_product(p_tenant uuid, p_people uuid[], p_item uuid, p_today date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('stock_item_id', si.id, 'name', n.name, 'medicine', public.stock_item_medicine(si), 'use', coalesce(h.signa, nullif(btrim(coalesce(si.patient_use, '')), '')), 'external', CASE WHEN public.stock_item_cosmetic(si.tenant_id, si.id) THEN true ELSE h.external_use END,
      'on', h.day, 'storage', coalesce(h.storage, si.storage), 'until', h.until,
      'stopped', CASE WHEN h.recalled THEN 'recalled' WHEN NOT si.active OR NOT n.active THEN 'stopped' WHEN h.until < p_today THEN 'expired' END))
    FROM public.stock_items si
    JOIN LATERAL (SELECT c.name, c.state = 'active' AS active FROM public.catalog_versions c WHERE c.tenant_id = si.tenant_id AND c.item_id = si.catalog_item_id ORDER BY c.state = 'active' DESC, c.version DESC LIMIT 1) n ON true
    LEFT JOIN LATERAL (
      SELECT pi.signa, d.external_use, public.stock_local_date(d.tenant_id, d.branch_id, d.handed_at) AS day, m.storage,
             coalesce(m.use_by, (SELECT min(b.expiry) FROM public.dispensing_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id)) AS until,
             EXISTS (SELECT 1 FROM public.dispensing_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id AND b.state = 'recalled') AS recalled
        FROM public.dispensings d LEFT JOIN public.prescription_items pi ON pi.tenant_id = d.tenant_id AND pi.id = d.prescription_item_id LEFT JOIN LATERAL public.dispensing_compounding(d) m ON true
       WHERE d.tenant_id = p_tenant AND d.patient_id = ANY (p_people) AND d.stock_item_id = si.id AND d.state = 'handed' ORDER BY d.handed_at DESC, d.id DESC LIMIT 1) h ON true
   WHERE si.tenant_id = p_tenant AND si.id = p_item
$$;
