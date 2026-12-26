-- 0615_choice_changed: wclini
-- 0615 (CF-4, wish "Ubah Pilihan"). Expand only. The patient changes her mind between Diskusi Pilihan and the bill: until now a chosen treatment could only be
-- refused in writing (Pasien Menolak), and nothing could be added. Now, as long as the choice of the visit has no bill: "Tidak Jadi" on a chosen treatment, "Pilih Lagi",
-- and more items of the plan on the same choice (selection_confirm with "more"). The choice itself is never changed or deleted: a withdrawal is a row beside it that
-- ends once. A withdrawn treatment has the effect the refused one has already (selection_item_dropped, 0248): not billed, not in the room, takes no session.
-- A product stays with "Tidak Diambil" of the front office (0232). Rollback: the older image ignores the table; a withdrawn treatment stays off the bill.--> statement-breakpoint
CREATE TABLE public.selection_withdrawals (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  selection_item_id uuid NOT NULL,
  command_key text NOT NULL,
  withdrawn_by uuid NOT NULL,
  withdrawn_as text NOT NULL,
  withdrawn_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  ended_by uuid,
  ended_as text,
  ended_at timestamp with time zone,
  CONSTRAINT selection_withdrawals_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT selection_withdrawals_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT selection_withdrawals_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT selection_withdrawals_item_fk FOREIGN KEY (tenant_id, branch_id, visit_id, selection_item_id) REFERENCES public.selection_items(tenant_id, branch_id, visit_id, id) ON DELETE restrict,
  CONSTRAINT selection_withdrawals_by_fk FOREIGN KEY (tenant_id, withdrawn_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT selection_withdrawals_ended_by_fk FOREIGN KEY (tenant_id, ended_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT selection_withdrawals_check CHECK (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND withdrawn_as IN ('bc','doctor','fo_cashier') AND num_nonnulls(ended_by, ended_as, ended_at) IN (0, 3)
    AND (ended_as IS NULL OR ended_as IN ('bc','doctor','fo_cashier')))
);--> statement-breakpoint
CREATE UNIQUE INDEX selection_withdrawals_open_key ON public.selection_withdrawals USING btree (tenant_id, selection_item_id) WHERE ended_at IS NULL;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.selection_withdrawals', 'branch-scoped', 'pharmacy', '{}', 'selection_item_withdraw, selection_item_choose_again (src/modules/pharmacy/choices)', 'the visit''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.selection_withdrawals', 'never');--> statement-breakpoint
ALTER TABLE public.selection_withdrawals ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE FUNCTION public.selection_withdrawals_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a withdrawn choice is never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.ended_at IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.selection_item_id AND s.kind = 'service') THEN
      RAISE EXCEPTION 'only a chosen treatment is withdrawn' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF to_jsonb(NEW) - 'ended_by' - 'ended_as' - 'ended_at' IS DISTINCT FROM to_jsonb(OLD) - 'ended_by' - 'ended_as' - 'ended_at' OR OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL THEN
    RAISE EXCEPTION 'a withdrawal ends once and keeps what was withdrawn' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.selection_withdrawals_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER selection_withdrawals_guard BEFORE INSERT OR UPDATE OR DELETE ON public.selection_withdrawals FOR EACH ROW EXECUTE FUNCTION public.selection_withdrawals_guard();--> statement-breakpoint
ALTER TABLE public.selection_withdrawals ENABLE ALWAYS TRIGGER selection_withdrawals_guard;--> statement-breakpoint
CREATE TRIGGER selection_withdrawals_no_truncate BEFORE TRUNCATE ON public.selection_withdrawals FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.selection_withdrawals ENABLE ALWAYS TRIGGER selection_withdrawals_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.selection_item_withdrawn(p_tenant uuid, p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.selection_withdrawals w WHERE w.tenant_id = p_tenant AND w.selection_item_id = p_item AND w.ended_at IS NULL)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.selection_item_withdrawn(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- What keeps the choice of a visit as it is; null: it can still be changed. The bill of the choice counts, not the consultation fee, a package or a product sold beside it.
CREATE FUNCTION public.visit_choice_fixed(v public.visits) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN v.closed_at IS NOT NULL THEN 'visit_closed'
    WHEN NOT EXISTS (SELECT 1 FROM public.selections s WHERE s.tenant_id = v.tenant_id AND s.visit_id = v.id) THEN 'nothing_chosen'
    WHEN EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND public.invoice_is_choice(i.tenant_id, i.id)) THEN 'choice_billed' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_choice_fixed(public.visits) FROM PUBLIC;--> statement-breakpoint
-- Who may change the choice: as selection_confirm. A BC and the front office at the branch; a doctor only on her own signed examination of a visit no BC accompanies.
CREATE FUNCTION public.choice_change_actor(p_visit uuid, OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT visit public.visits)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['bc','doctor','fo_cashier']);
  v_fixed text;
BEGIN
  tenant_id := a.tenant_id; staff_id := a.staff_id; role := a.role;
  visit := public.pharmacy_visit_locked(a.tenant_id, a.branch_id, p_visit);
  IF a.role = 'doctor' AND (NOT EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = a.tenant_id AND e.visit_id = p_visit AND e.author_id = a.staff_id AND e.state = 'signed')
       OR EXISTS (SELECT 1 FROM public.intakes i WHERE i.tenant_id = a.tenant_id AND i.visit_id = p_visit)) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the BC of the visit changes the choice' USING ERRCODE = '42501';
  END IF;
  v_fixed := public.visit_choice_fixed(visit);
  IF v_fixed IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_fixed USING ERRCODE = '55000';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.choice_change_actor(uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.selection_item_withdraw(p_key text, p_visit uuid, p_item uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.choice_change_actor(p_visit);
  s public.selection_items;
  v_id uuid;
BEGIN
  SELECT * INTO s FROM public.selection_items x WHERE x.tenant_id = a.tenant_id AND x.visit_id = p_visit AND x.id = p_item FOR UPDATE;
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: selection item not found' USING ERRCODE = 'P0002';
  END IF;
  IF s.kind <> 'service' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: choice_is_product' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.treatment_executions e JOIN LATERAL public.treatment_item_chain(e.tenant_id, e.plan_item_id) k ON s.plan_item_id = ANY (k.items)
              WHERE e.tenant_id = s.tenant_id AND e.visit_id = s.visit_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: choice_started' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.material_requests r WHERE r.tenant_id = s.tenant_id AND r.id = s.material_request_id AND r.state <> 'cancelled') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: choice_prepared' USING ERRCODE = '55000';
  END IF;
  IF public.selection_item_dropped(s) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: choice_withdrawn' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.selection_withdrawals (tenant_id, branch_id, visit_id, selection_item_id, command_key, withdrawn_by, withdrawn_as)
    VALUES (s.tenant_id, s.branch_id, s.visit_id, s.id, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a record with this key exists' USING ERRCODE = '23505';
  END;
  PERFORM public.pharmacy_visit_steps(s.tenant_id, s.visit_id);
  PERFORM public.audit_append('settings_change', 'selection', s.selection_id, 'success', 'choice_withdrawn');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.selection_item_withdraw(text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.selection_item_withdraw(text, uuid, uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.selection_item_choose_again(p_visit uuid, p_item uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.choice_change_actor(p_visit);
  s public.selection_items;
  w public.selection_withdrawals;
  v_rest numeric;
BEGIN
  SELECT * INTO s FROM public.selection_items x WHERE x.tenant_id = a.tenant_id AND x.visit_id = p_visit AND x.id = p_item FOR UPDATE;
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: selection item not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO w FROM public.selection_withdrawals x WHERE x.tenant_id = s.tenant_id AND x.selection_item_id = s.id AND x.ended_at IS NULL FOR UPDATE;
  IF w.id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: choice_not_withdrawn' USING ERRCODE = '55000';
  END IF;
  -- the same lines of refusal a new choice meets: held by the doctor, or meanwhile chosen, paid or given on another visit
  IF public.contraindication_held(s.tenant_id, s.plan_item_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_held' USING ERRCODE = '55000';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('selection:' || s.tenant_id::text || ':' || public.patient_canonical(s.tenant_id, (a.visit).patient_id)::text, 0));
  v_rest := (public.plan_item_states(s.tenant_id, s.visit_id) -> s.plan_item_id::text ->> 'rest')::numeric;
  IF v_rest IS NOT NULL AND s.quantity > v_rest THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_bought' USING ERRCODE = '55000';
  END IF;
  UPDATE public.selection_withdrawals SET ended_by = a.staff_id, ended_as = a.role, ended_at = clock_timestamp() WHERE tenant_id = w.tenant_id AND id = w.id;
  PERFORM public.pharmacy_visit_steps(s.tenant_id, s.visit_id);
  PERFORM public.audit_append('settings_change', 'selection', s.selection_id, 'success', 'choice_taken_again');
  RETURN w.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.selection_item_choose_again(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.selection_item_choose_again(uuid, uuid) TO clinic_app;--> statement-breakpoint
-- What the patient chose on this visit, for the page that sent it: names, quantity, price of the branch, and what became of each line. No condition, no note.
CREATE FUNCTION public.visit_choice_get(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['bc','doctor','fo_cashier']);
  v public.visits;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit AND x.branch_id = a.branch_id;
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('fixed', public.visit_choice_fixed(v),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'plan_item_id', s.plan_item_id, 'name', cv.name, 'kind', s.kind, 'quantity', s.quantity,
        'price', public.catalog_branch_price(cv.item_id, v.branch_id, clock_timestamp()),
        'state', CASE WHEN public.selection_item_withdrawn(s.tenant_id, s.id) THEN 'withdrawn' WHEN public.selection_item_dropped(s) THEN 'dropped'
                      WHEN EXISTS (SELECT 1 FROM public.treatment_executions e JOIN LATERAL public.treatment_item_chain(e.tenant_id, e.plan_item_id) k ON s.plan_item_id = ANY (k.items) WHERE e.tenant_id = s.tenant_id AND e.visit_id = s.visit_id) THEN 'started'
                      ELSE 'chosen' END) ORDER BY s.id)
      FROM public.selection_items s JOIN public.catalog_versions cv ON cv.tenant_id = s.tenant_id AND cv.id = s.catalog_version_id WHERE s.tenant_id = v.tenant_id AND s.visit_id = v.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_choice_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_choice_get(uuid) TO clinic_app;--> statement-breakpoint
-- A cashier's page opened before the change still lists the treatment: it is not billed until it is chosen again. A line of its own plan item (an addition) is another sale.
CREATE FUNCTION public.invoice_lines_choice_withdrawn() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.invoices i JOIN public.selection_items s ON s.tenant_id = i.tenant_id AND s.visit_id = i.visit_id AND s.kind = 'service'
               JOIN public.catalog_versions cv ON cv.tenant_id = s.tenant_id AND cv.id = s.catalog_version_id AND cv.item_id = NEW.item_id
              WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id AND public.selection_item_withdrawn(s.tenant_id, s.id))
     AND NOT EXISTS (SELECT 1 FROM public.invoices i JOIN public.selection_items s ON s.tenant_id = i.tenant_id AND s.visit_id = i.visit_id AND s.kind = 'service'
               JOIN public.catalog_versions cv ON cv.tenant_id = s.tenant_id AND cv.id = s.catalog_version_id AND cv.item_id = NEW.item_id
              WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id AND NOT public.selection_item_dropped(s)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: choice_withdrawn' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.invoice_lines_choice_withdrawn() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER invoice_lines_choice_withdrawn BEFORE INSERT ON public.invoice_lines FOR EACH ROW WHEN (NEW.plan_item_id IS NULL AND NEW.substitution_id IS NULL) EXECUTE FUNCTION public.invoice_lines_choice_withdrawn();--> statement-breakpoint
ALTER TABLE public.invoice_lines ENABLE ALWAYS TRIGGER invoice_lines_choice_withdrawn;--> statement-breakpoint
-- Newest bodies with the withdrawal in them.--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.selection_item_dropped(si public.selection_items) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT si.kind = 'service' AND (public.selection_item_withdrawn(si.tenant_id, si.id) OR EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = si.tenant_id AND t.id = si.plan_item_id AND public.consent_refused(t.tenant_id, t.plan_id, t.id)))
           AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = si.tenant_id AND e.visit_id = si.visit_id AND e.plan_item_id = si.plan_item_id) -- given here before it was refused elsewhere: still billed
    OR si.kind = 'product' AND EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = si.tenant_id AND d.selection_item_id = si.id AND d.queued_at >= public.product_gate_from()
           AND (d.state = 'cancelled' OR d.state <> 'handed' AND EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = d.tenant_id AND n.dispensing_id = d.id AND n.ended_at IS NULL)))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.selection_confirm(p_key text, p_visit uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_actor(ARRAY['bc','doctor','fo_cashier']);
  v public.visits := public.pharmacy_visit_locked(a.tenant_id, a.branch_id, p_visit);
  v_canon uuid;
  v_sel uuid;
  v_guide uuid;
  v_close uuid;
  v_e jsonb;
  v_pi public.plan_items;
  v_ver uuid;
  v_qty numeric;
  v_kind text;
  v_cat uuid;
  v_si uuid;
  v_stock uuid;
  v_states jsonb;
  v_state jsonb;
  v_again boolean;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'items' - 'guiding_bc_id' - 'closing_bc_id' - 'more' <> '{}'::jsonb
     OR p ? 'more' AND p -> 'more' <> 'true'::jsonb
     OR jsonb_typeof(p -> 'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'items') NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: selection' USING ERRCODE = '22023';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the visit is closed' USING ERRCODE = '55000';
  END IF;
  -- 0615: "Tambah Pilihan" puts more plan items on the choice that stands, as long as it has no bill; its BCs and its first moment stay.
  IF p ? 'more' THEN
    IF public.visit_choice_fixed(v) IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', public.visit_choice_fixed(v) USING ERRCODE = '55000';
    END IF;
    IF p ? 'guiding_bc_id' OR p ? 'closing_bc_id' OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'items') x WHERE NOT coalesce(x ? 'plan_item_id', false)) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: selection' USING ERRCODE = '22023';
    END IF;
    SELECT s.id INTO v_sel FROM public.selections s WHERE s.tenant_id = v.tenant_id AND s.visit_id = v.id;
  ELSIF EXISTS (SELECT 1 FROM public.selections s WHERE s.tenant_id = v.tenant_id AND s.visit_id = v.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the selection of this visit is confirmed' USING ERRCODE = '55000';
  END IF;
  -- HYG-AUDIT-22: the doctor path (Kirim ke Kasir on the exam sheet) is for a visit no BC accompanies. Only the examining
  -- doctor, after signing, and only while no intake exists. The visit row is locked above and intake_open now locks it
  -- before it looks for or writes an intake, so a BC opening the intake and the doctor confirming cannot both pass.
  IF a.role = 'doctor' THEN
    IF NOT EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.author_id = a.staff_id) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: only the examining doctor confirms' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.author_id = a.staff_id AND e.state = 'signed') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the examination is not signed' USING ERRCODE = '55000';
    END IF;
    IF v.intake <> 'not_started' OR EXISTS (SELECT 1 FROM public.intakes i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a BC accompanies this visit' USING ERRCODE = '55000';
    END IF;
  END IF;
  BEGIN
    v_guide := NULLIF(p ->> 'guiding_bc_id', '')::uuid;
    v_close := NULLIF(p ->> 'closing_bc_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: staff' USING ERRCODE = '22023';
  END;
  IF a.role = 'bc' THEN
    v_guide := coalesce(v_guide, a.staff_id);
    v_close := coalesce(v_close, a.staff_id);
  END IF;
  IF v_guide IS NOT NULL AND NOT public.consent_staff_role(v.tenant_id, v_guide, v.branch_id, 'bc')
     OR v_close IS NOT NULL AND NOT public.consent_staff_role(v.tenant_id, v_close, v.branch_id, 'bc') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: a guiding or closing BC is a BC of the branch' USING ERRCODE = '22023';
  END IF;
  v_canon := public.patient_canonical(v.tenant_id, v.patient_id);
  IF v_sel IS NULL THEN BEGIN
    INSERT INTO public.selections (tenant_id, branch_id, visit_id, patient_id, guiding_bc_staff_id, closing_bc_staff_id, command_key, confirmed_by, confirmed_as)
    VALUES (v.tenant_id, v.branch_id, v.id, v_canon, v_guide, v_close, p_key, a.staff_id, a.role) RETURNING id INTO v_sel;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a selection with this key exists' USING ERRCODE = '23505';
  END; END IF;
  -- What the patient has of each plan item already. Two open visits of one patient confirm one after the other, so the second sees the first.
  PERFORM pg_advisory_xact_lock(hashtextextended('selection:' || v.tenant_id::text || ':' || v_canon::text, 0));
  v_states := public.plan_item_states(v.tenant_id, v.id);
  FOR v_e IN SELECT x FROM jsonb_array_elements(p -> 'items') x LOOP
    IF jsonb_typeof(v_e) IS DISTINCT FROM 'object' OR v_e - 'plan_item_id' - 'catalog_version_id' - 'quantity' - 'again' <> '{}'::jsonb
       OR (v_e ? 'plan_item_id') = (v_e ? 'catalog_version_id') OR v_e ? 'again' AND NOT (jsonb_typeof(v_e -> 'again') = 'boolean' AND v_e ? 'plan_item_id') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: an item names a plan item or a product version' USING ERRCODE = '22023';
    END IF;
    v_pi := NULL;
    v_again := coalesce((v_e ->> 'again')::boolean, false);
    BEGIN
      IF v_e ? 'plan_item_id' THEN
        SELECT * INTO v_pi FROM public.plan_items x WHERE x.tenant_id = v.tenant_id AND x.id = (v_e ->> 'plan_item_id')::uuid;
        v_ver := v_pi.catalog_version_id;
        v_state := v_states -> v_pi.id::text;
        IF (v_state ->> 'rest')::numeric >= v_pi.qty THEN
          v_state := NULL; -- nothing of it was taken yet
        END IF;
        v_qty := coalesce((v_e ->> 'quantity')::numeric, CASE WHEN NOT v_again THEN NULLIF((v_state ->> 'rest')::numeric, 0) END, v_pi.qty);
      ELSE
        v_ver := (v_e ->> 'catalog_version_id')::uuid;
        v_qty := (v_e ->> 'quantity')::numeric;
      END IF;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: item' USING ERRCODE = '22023';
    END;
    IF v_e ? 'plan_item_id' AND (v_pi.id IS NULL OR v_pi.removed_at IS NOT NULL OR NOT EXISTS (
         SELECT 1 FROM public.care_plans c WHERE c.tenant_id = v_pi.tenant_id AND c.id = v_pi.plan_id AND c.state = 'active'
            AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, v_canon)))) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: plan item not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_pi.id IS NOT NULL AND public.consent_refused(v_pi.tenant_id, v_pi.plan_id, v_pi.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_refused' USING ERRCODE = '55000';
    END IF;
    IF v_pi.id IS NOT NULL AND public.contraindication_held(v_pi.tenant_id, v_pi.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_held' USING ERRCODE = '55000';
    END IF;
    -- Already chosen, paid or given: only the rest is sold, more of it only as an explicit repeat (Beli Lagi).
    IF v_pi.id IS NOT NULL AND v_state IS NOT NULL AND NOT v_again AND v_qty > (v_state ->> 'rest')::numeric THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_bought' USING ERRCODE = '55000';
    END IF;
    IF v_qty IS NULL OR NOT (v_qty > 0 AND v_qty <= 1000 AND scale(v_qty) <= 4) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: quantity' USING ERRCODE = '22023';
    END IF;
    SELECT it.kind, it.id INTO v_kind, v_cat FROM public.catalog_versions cv JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
     WHERE cv.tenant_id = v.tenant_id AND cv.id = v_ver AND (cv.state = 'active' OR v_pi.id IS NOT NULL AND cv.state IN ('active','superseded'));
    IF v_kind IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: catalog version not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_kind NOT IN ('service','product') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: services and products only' USING ERRCODE = '22023';
    END IF;
    IF public.pharmacy_special(v.tenant_id, v_cat) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
    END IF;
    PERFORM public.catalog_version_reference(v_ver);
    BEGIN
      INSERT INTO public.selection_items (tenant_id, branch_id, visit_id, selection_id, kind, plan_item_id, catalog_version_id, quantity)
      VALUES (v.tenant_id, v.branch_id, v.id, v_sel, v_kind, v_pi.id, v_ver, v_qty) RETURNING id INTO v_si;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: a plan item is selected once' USING ERRCODE = '22023';
    END;
    IF v_kind = 'product' THEN
      SELECT si.id INTO v_stock FROM public.stock_items si WHERE si.tenant_id = v.tenant_id AND si.catalog_item_id = v_cat AND si.active;
      IF v_stock IS NULL THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: product_without_stock_item' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.dispensings (tenant_id, branch_id, visit_id, patient_id, selection_item_id, stock_item_id, quantity)
      VALUES (v.tenant_id, v.branch_id, v.id, v_canon, v_si, v_stock, v_qty);
    END IF;
  END LOOP;
  UPDATE public.visits SET selection = 'done' WHERE tenant_id = v.tenant_id AND id = v.id;
  PERFORM public.pharmacy_visit_steps(v.tenant_id, v.id);
  PERFORM public.audit_append('settings_change', 'selection', v_sel, 'success', CASE WHEN p ? 'more' THEN 'choice_added' ELSE 'selection_confirmed' END);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (v.branch_id, 'ItemsSelected', 'selection', v_sel, jsonb_build_object('selection_id', v_sel, 'visit_id', v.id));
  RETURN v_sel;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.pharmacy_visit_steps(p_tenant uuid, p_visit uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_prep text;
  v_disp text;
BEGIN
  v_prep := CASE
    WHEN EXISTS (SELECT 1 FROM public.material_requests r WHERE r.tenant_id = p_tenant AND r.visit_id = p_visit AND r.state = 'open')
      OR EXISTS (SELECT 1 FROM public.selection_items i JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id
                  WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.kind = 'service' AND NOT public.selection_item_dropped(i) AND jsonb_array_length(cv.material_formula) > 0
                    AND NOT EXISTS (SELECT 1 FROM public.material_requests r WHERE r.tenant_id = i.tenant_id AND r.id = i.material_request_id AND r.state <> 'cancelled'))
      THEN 'in_progress'
    WHEN EXISTS (SELECT 1 FROM public.material_requests r WHERE r.tenant_id = p_tenant AND r.visit_id = p_visit AND r.state <> 'cancelled')
      OR EXISTS (SELECT 1 FROM public.selection_items i WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.kind = 'service' AND NOT public.selection_item_dropped(i))
      THEN 'done'
    -- 0615: every chosen treatment was taken back or refused
    WHEN EXISTS (SELECT 1 FROM public.selection_items i WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.kind = 'service') THEN 'not_needed' END;
  v_disp := CASE
    WHEN EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.visit_id = p_visit AND d.state IN ('queued','prepared')) THEN 'in_progress'
    WHEN EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.visit_id = p_visit AND d.state = 'handed') THEN 'done'
    WHEN EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.visit_id = p_visit) THEN 'not_needed' END;
  UPDATE public.visits SET preparation = coalesce(v_prep, preparation), dispensing = coalesce(v_disp, dispensing)
   WHERE tenant_id = p_tenant AND id = p_visit AND closed_at IS NULL
     AND (preparation IS DISTINCT FROM coalesce(v_prep, preparation) OR dispensing IS DISTINCT FROM coalesce(v_disp, dispensing));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.pharmacy_prep_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist']);
  b public.branches;
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = a.branch_id;
  IF NOT FOUND OR NOT public.pharmacy_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('now', clock_timestamp(), 'branch_name', b.name,
    'treatments', coalesce((
      SELECT jsonb_agg(jsonb_build_object('selection_item_id', i.id, 'patient', public.pharmacy_patient_json(i.tenant_id, i.visit_id),
               'name', cv.name, 'catalog_version_id', cv.id, 'quantity', i.quantity,
               'room_depot', (SELECT jsonb_build_object('id', d.id, 'name', d.name) FROM public.depots d
                               WHERE d.tenant_id = i.tenant_id AND d.id = coalesce(r.room_depot_id, public.pharmacy_room_depot(v.tenant_id, v.branch_id, v.appointment_id))),
               'request', CASE WHEN r.id IS NOT NULL THEN jsonb_build_object('id', r.id, 'state', r.state) END,
               'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('row_index', l.row_index, 'material', l.material, 'recipe_qty', l.recipe_qty, 'recipe_unit', l.unit,
                                    'item', CASE WHEN l.stock_item_id IS NOT NULL THEN public.pharmacy_item_name(i.tenant_id, l.stock_item_id) END, 'quantity', l.quantity)
                                    ORDER BY l.row_index)
                                   FROM public.pharmacy_recipe_lines(i.tenant_id, i.catalog_version_id, i.quantity) l), '[]'::jsonb),
               'blocker', CASE
                 WHEN r.id IS NOT NULL THEN NULL
                 WHEN v.payment IN ('in_progress','blocked') AND NOT public.visit_owes_products_only(v) THEN 'payment_unpaid'
                 WHEN jsonb_array_length(cv.material_formula) = 0 THEN 'no_recipe'
                 WHEN EXISTS (SELECT 1 FROM public.pharmacy_recipe_lines(i.tenant_id, i.catalog_version_id, i.quantity) l WHERE l.stock_item_id IS NULL) THEN 'recipe_unmapped'
                 WHEN public.pharmacy_room_depot(v.tenant_id, v.branch_id, v.appointment_id) IS NULL THEN 'room_depot_missing' END)
             ORDER BY v.checked_in_at, i.id)
        FROM public.selection_items i
        JOIN public.visits v ON v.tenant_id = i.tenant_id AND v.id = i.visit_id AND v.closed_at IS NULL
        JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id
        LEFT JOIN public.material_requests r ON r.tenant_id = i.tenant_id AND r.id = i.material_request_id
       WHERE i.tenant_id = a.tenant_id AND i.branch_id = a.branch_id AND i.kind = 'service' AND (r.id IS NOT NULL OR NOT public.selection_item_dropped(i))
         AND (r.state = 'open' OR r.id IS NULL AND NOT EXISTS (
               SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = i.tenant_id AND x.visit_id = i.visit_id AND x.plan_item_id = i.plan_item_id AND x.state = 'finished'))), '[]'::jsonb),
    'products', coalesce((
      SELECT jsonb_agg(public.pharmacy_dispensing_row(d) ORDER BY d.queued_at, d.id)
        FROM public.dispensings d LEFT JOIN public.visits v ON v.tenant_id = d.tenant_id AND v.id = d.visit_id
       WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.state = 'queued' AND v.closed_at IS NULL), '[]'::jsonb), -- no visit row (a counter sale) reads as open
    'unsigned', coalesce((
      SELECT jsonb_agg(jsonb_build_object('prescription_id', rx.id, 'patient', public.pharmacy_patient_json(rx.tenant_id, rx.visit_id),
               'prescriber', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = rx.tenant_id AND s.id = rx.prescriber_staff_id),
               'items', (SELECT count(*) FROM public.prescription_items pi WHERE pi.tenant_id = rx.tenant_id AND pi.prescription_id = rx.id AND pi.removed_at IS NULL),
               'blocker', 'prescription_unsigned') ORDER BY rx.created_at, rx.id)
        FROM public.prescriptions rx JOIN public.visits v ON v.tenant_id = rx.tenant_id AND v.id = rx.visit_id AND v.closed_at IS NULL
       WHERE rx.tenant_id = a.tenant_id AND rx.branch_id = a.branch_id AND rx.state = 'draft'
         AND EXISTS (SELECT 1 FROM public.prescription_items pi WHERE pi.tenant_id = rx.tenant_id AND pi.prescription_id = rx.id AND pi.removed_at IS NULL)), '[]'::jsonb),
    'stock_items', coalesce((SELECT jsonb_agg(public.pharmacy_item_name(si.tenant_id, si.id) ORDER BY si.id)
                               FROM public.stock_items si WHERE si.tenant_id = a.tenant_id AND si.active), '[]'::jsonb),
    'depots', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'kind', d.kind) ORDER BY d.kind, d.name, d.id)
                          FROM public.depots d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.active), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.selection_prepare_materials(p_key text, p_item uuid, p_room_depot uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  v_visit uuid;
  v public.visits;
  i public.selection_items;
  v_depot uuid;
  v_req uuid;
BEGIN
  SELECT x.visit_id INTO v_visit FROM public.selection_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item AND x.branch_id = a.branch_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: selection item not found' USING ERRCODE = 'P0002';
  END IF;
  v := public.pharmacy_visit_locked(a.tenant_id, a.branch_id, v_visit);
  SELECT * INTO i FROM public.selection_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item FOR UPDATE;
  IF v.closed_at IS NOT NULL OR i.kind <> 'service' OR i.material_request_id IS NOT NULL OR public.selection_item_dropped(i) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: nothing to prepare' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pharmacy_recipe_lines(i.tenant_id, i.catalog_version_id, i.quantity)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_recipe' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.pharmacy_recipe_lines(i.tenant_id, i.catalog_version_id, i.quantity) l WHERE l.stock_item_id IS NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: recipe_unmapped' USING ERRCODE = '55000';
  END IF;
  v_depot := coalesce(p_room_depot, public.pharmacy_room_depot(v.tenant_id, v.branch_id, v.appointment_id));
  IF v_depot IS NULL OR NOT EXISTS (SELECT 1 FROM public.depots d WHERE d.tenant_id = v.tenant_id AND d.branch_id = v.branch_id AND d.id = v_depot AND d.kind = 'ruang' AND d.active) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: room_depot_missing' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.material_requests (tenant_id, branch_id, visit_id, plan_item_id, room_depot_id, command_key, requested_by, requested_as)
    VALUES (v.tenant_id, v.branch_id, v.id, i.plan_item_id, v_depot, p_key, a.staff_id, a.role) RETURNING id INTO v_req;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a request with this key exists' USING ERRCODE = '23505';
  END;
  INSERT INTO public.material_request_lines (tenant_id, branch_id, request_id, item_id, material_class, requested_qty)
  SELECT v.tenant_id, v.branch_id, v_req, l.stock_item_id, si.material_class, sum(l.quantity)
    FROM public.pharmacy_recipe_lines(i.tenant_id, i.catalog_version_id, i.quantity) l
    JOIN public.stock_items si ON si.tenant_id = i.tenant_id AND si.id = l.stock_item_id
   GROUP BY l.stock_item_id, si.material_class;
  UPDATE public.selection_items SET material_request_id = v_req WHERE tenant_id = i.tenant_id AND id = i.id;
  PERFORM public.pharmacy_visit_steps(v.tenant_id, v.id);
  PERFORM public.audit_append('settings_change', 'material_request', v_req, 'success', 'material_requested');
  RETURN v_req;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.followup_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '15s'
AS $function$
DECLARE
  t record;
  c record;
  v_now timestamptz := clock_timestamp();
  r record;
  v_today date;
  v_exp date;
  v_d integer;
  v_k integer;
  v_step text;
  v_paid bigint;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'followup_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR t IN SELECT tr.id AS tenant_id FROM public.tenants_registry tr WHERE tr.id = p_tenant AND tr.lifecycle_state IN ('onboarding','live','suspended') ORDER BY tr.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || t.tenant_id::text, 0));
    -- control_due (Scenario PR-30): a scheduled free control whose source line is issued and not refunded, from control_date − 2 to valid_until
    FOR c IN SELECT cc.id, cc.branch_id, cc.patient_id, cc.control_date, cc.valid_until, il.invoice_id, il.plan_item_id
               FROM public.consultation_controls cc
               JOIN public.invoice_lines il ON il.tenant_id = cc.tenant_id AND il.id = cc.invoice_line_id
               JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id AND i.state = 'issued'
              WHERE cc.tenant_id = t.tenant_id AND cc.state = 'scheduled'
                AND NOT public.consultation_line_refunded(cc.tenant_id, cc.invoice_line_id, NULL, 0) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < c.control_date - 2 OR v_today > c.valid_until;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'control_due', 'consultation_control', c.id, 'due', 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id,
          (SELECT pi.plan_id FROM public.plan_items pi WHERE pi.tenant_id = t.tenant_id AND pi.id = c.plan_item_id), c.branch_id, v_now),
        c.control_date - 2, v_now);
    END LOOP;
    -- package_stage (DEC-105, 0376): an active, unexpired package with an available session, none reserved and no appointment of the patient to come.
    -- Due on package_due_on: the clinic's confirmed interval of the next service after the last session (30 days without one), or 14 days after the
    -- sale when no session was used ('not_started'; our own provisional value). An open step that no longer holds is closed by the scan (diganti);
    -- the step comes back with the next number when the appointment that closed it falls away.
    UPDATE public.followups f SET state = 'dismissed', outcome = 'diganti', closed_at = v_now, updated_at = v_now
     WHERE f.tenant_id = t.tenant_id AND f.rule_code = 'package_stage' AND f.state = 'open'
       AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = f.tenant_id AND pk.id = f.source_id AND public.package_waits(pk, v_now)
                         AND (f.step = public.package_step(pk) OR left(f.step, length(public.package_step(pk)) + 1) = public.package_step(pk) || '_'));
    FOR c IN SELECT pk.id, pk.sold_branch_id AS branch_id, pk.patient_id, pk.invoice_id, public.package_due_on(pk) AS due_on, public.package_step(pk) AS step
               FROM public.packages pk WHERE pk.tenant_id = t.tenant_id AND pk.state = 'active' AND public.package_waits(pk, v_now) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < c.due_on;
      SELECT count(*) INTO v_k FROM public.followups f WHERE f.tenant_id = t.tenant_id AND f.rule_code = 'package_stage' AND f.source_id = c.id
         AND f.state = 'dismissed' AND f.outcome = 'diganti' AND (f.step = c.step OR left(f.step, length(c.step) + 1) = c.step || '_');
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'package_stage', 'package', c.id, c.step || CASE WHEN v_k > 0 THEN '_' || (v_k + 1) ELSE '' END, 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id, NULL, c.branch_id, v_now), c.due_on, v_now);
    END LOOP;
    -- package_expiry (SET-23): the smallest threshold d already crossed while unused sessions remain; an earlier still-open expiry step of the
    -- package is closed by the scan (dismissed, diganti — no staff).
    FOR c IN SELECT pk.id, pk.sold_branch_id AS branch_id, pk.patient_id, pk.invoice_id, pk.validity_end
               FROM public.packages pk
              WHERE pk.tenant_id = t.tenant_id AND pk.state = 'active' AND public.package_ends_at(pk) > v_now
                AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state IN ('available','reserved')) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      v_exp := public.followup_branch_today(t.tenant_id, c.branch_id, c.validity_end);
      SELECT min(d) INTO v_d FROM (SELECT (x #>> '{}')::integer AS d FROM jsonb_array_elements(public.followup_setting(t.tenant_id, 'SET-23', v_now)) x) th
       WHERE v_today >= v_exp - d;
      CONTINUE WHEN v_d IS NULL OR v_today > v_exp;
      -- a package that was extended gets a new set of steps for its new last day (d7, then d7_x1): a closed step is never made again
      v_step := 'd' || v_d || coalesce((SELECT '_x' || count(*) FROM public.package_extensions x WHERE x.tenant_id = t.tenant_id AND x.package_id = c.id AND x.kind <> 'restore' HAVING count(*) > 0), '');
      v_k := public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'package_expiry', 'package', c.id, v_step, 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id, NULL, c.branch_id, v_now), v_exp - v_d, v_now);
      v_n := v_n + v_k;
      UPDATE public.followups SET state = 'dismissed', outcome = 'diganti', closed_at = v_now, updated_at = v_now
       WHERE tenant_id = t.tenant_id AND rule_code = 'package_expiry' AND source_id = c.id AND state = 'open' AND step <> v_step;
    END LOOP;
    -- instalment_locked: an active package schedule whose package still has an available session; each row past due and not covered by
    -- what was paid since the schedule was set (the T-083 coverage rule).
    FOR c IN SELECT s.id AS schedule_id, s.branch_id, s.patient_id, s.package_id, s.base_paid
               FROM public.instalment_schedules s JOIN public.packages pk ON pk.tenant_id = s.tenant_id AND pk.id = s.package_id AND pk.state = 'active'
              WHERE s.tenant_id = t.tenant_id AND s.state = 'active' AND s.package_id IS NOT NULL
                AND EXISTS (SELECT 1 FROM public.package_sessions ps WHERE ps.tenant_id = pk.tenant_id AND ps.package_id = pk.id AND ps.state = 'available') LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      v_paid := public.instalment_target_paid(t.tenant_id, c.package_id, NULL) - c.base_paid;
      FOR r IN SELECT x.id, x.due_on, sum(x.amount) OVER (ORDER BY x.seq) AS cum FROM public.instalment_rows x
                WHERE x.tenant_id = t.tenant_id AND x.schedule_id = c.schedule_id ORDER BY x.seq LOOP
        CONTINUE WHEN r.due_on >= v_today OR v_paid >= r.cum;
        v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'instalment_locked', 'instalment_row', r.id, 'overdue', 'cs',
          NULL, r.due_on, v_now);
      END LOOP;
    END LOOP;
    -- receivable: an open receivable with a remaining amount; with an active schedule each uncovered row due by today, else one 'open' step.
    FOR c IN SELECT rc.id, rc.branch_id, rc.patient_id, rc.collected_amount, rc.created_at,
                    (SELECT s.id FROM public.instalment_schedules s WHERE s.tenant_id = rc.tenant_id AND s.receivable_id = rc.id AND s.state = 'active') AS schedule_id,
                    (SELECT s.base_paid FROM public.instalment_schedules s WHERE s.tenant_id = rc.tenant_id AND s.receivable_id = rc.id AND s.state = 'active') AS base_paid,
                    (SELECT s.version FROM public.instalment_schedules s WHERE s.tenant_id = rc.tenant_id AND s.receivable_id = rc.id AND s.state = 'active') AS version
               FROM public.receivables rc
              WHERE rc.tenant_id = t.tenant_id AND rc.state = 'open' AND rc.amount - rc.collected_amount - rc.written_off_amount > 0 LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      IF c.schedule_id IS NULL THEN
        v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'receivable', 'receivable', c.id, 'open', 'cs', NULL,
          public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at), v_now);
      ELSE
        FOR r IN SELECT x.seq, x.due_on, sum(x.amount) OVER (ORDER BY x.seq) AS cum FROM public.instalment_rows x
                  WHERE x.tenant_id = t.tenant_id AND x.schedule_id = c.schedule_id ORDER BY x.seq LOOP
          CONTINUE WHEN r.due_on > v_today OR c.collected_amount - c.base_paid >= r.cum;
          v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'receivable', 'receivable', c.id,
            CASE WHEN c.version > 1 THEN 'v' || c.version || '_' ELSE '' END || 'row_' || r.seq, 'cs', NULL,
            r.due_on, v_now);
        END LOOP;
      END IF;
    END LOOP;
    -- plan_unselected (SET-22 kunjungan_kedua): an active plan with a non-removed item neither selected nor on an issued invoice line, the
    -- window after the plan's date passed.
    v_k := (public.followup_setting(t.tenant_id, 'SET-22', v_now) ->> 'kunjungan_kedua')::integer;
    FOR c IN SELECT cp.id, cp.branch_id, cp.patient_id, cp.created_at FROM public.care_plans cp
              WHERE cp.tenant_id = t.tenant_id AND cp.state = 'active' AND NOT EXISTS (SELECT 1 FROM public.plan_choice_notes n WHERE n.tenant_id = cp.tenant_id AND n.plan_id = cp.id AND n.kind = 'think')
                AND EXISTS (SELECT 1 FROM public.plan_items pi WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.removed_at IS NULL AND NOT public.plan_item_silent(pi.tenant_id, pi.id)
                  AND coalesce((SELECT sum(si.quantity) FROM public.selection_items si WHERE si.tenant_id = pi.tenant_id AND si.plan_item_id = pi.id AND NOT public.selection_item_withdrawn(si.tenant_id, si.id)), 0) < pi.qty
                  AND NOT EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id AND i.state = 'issued'
                                   WHERE il.tenant_id = pi.tenant_id AND il.plan_item_id = pi.id)) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at) + v_k;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'plan_unselected', 'care_plan', c.id, 'unselected', 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, NULL, c.id, c.branch_id, v_now),
        public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at) + v_k, v_now);
    END LOOP;
    -- a stage whose week has come: an earlier stage was given, something of this one is left, and the patient has no appointment ahead and is not here now
    FOR c IN SELECT cp.id, cp.branch_id, cp.patient_id, w.key AS stage, public.followup_branch_today(t.tenant_id, cp.branch_id, cp.created_at) + 7 * w.value::integer AS due_on
               FROM public.care_plans cp
               CROSS JOIN LATERAL (SELECT d.stage_weeks FROM public.plan_details d WHERE d.tenant_id = cp.tenant_id AND d.plan_id = cp.id ORDER BY d.recorded_at DESC, d.id DESC LIMIT 1) d
               CROSS JOIN LATERAL jsonb_each_text(d.stage_weeks) w
              WHERE cp.tenant_id = t.tenant_id AND cp.state = 'active'
                AND EXISTS (SELECT 1 FROM public.plan_items pi JOIN public.treatment_executions e ON e.tenant_id = pi.tenant_id AND e.plan_item_id = pi.id AND e.counted
                             WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.stage < w.key::integer)
                AND EXISTS (SELECT 1 FROM public.plan_items pi WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.stage = w.key::integer AND pi.removed_at IS NULL
                             AND NOT public.plan_item_silent(pi.tenant_id, pi.id)
                             AND (SELECT count(*) FROM public.treatment_executions e WHERE e.tenant_id = pi.tenant_id AND e.plan_item_id = pi.id AND e.counted) < pi.qty
                             AND NOT EXISTS (SELECT 1 FROM public.selection_items si JOIN public.dispensings ds ON ds.tenant_id = si.tenant_id AND ds.selection_item_id = si.id AND ds.state = 'handed'
                                              WHERE si.tenant_id = pi.tenant_id AND si.plan_item_id = pi.id))
                AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = cp.tenant_id AND v.patient_id = ANY (public.patient_cluster(cp.tenant_id, public.patient_canonical(cp.tenant_id, cp.patient_id))) AND v.closed_at IS NULL)
                AND NOT EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = cp.tenant_id AND ap.patient_id = ANY (public.patient_cluster(cp.tenant_id, public.patient_canonical(cp.tenant_id, cp.patient_id)))
                                 AND public.appointment_live(ap)) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < c.due_on;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'plan_unselected', 'care_plan', c.id, 'stage_' || c.stage, 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, NULL, c.id, c.branch_id, v_now), c.due_on, v_now);
    END LOOP;
    -- dormant (SET-22 tidak_datang): a canonical patient with a closed visit, no open visit and no live appointment in the cluster, the last
    -- visit older than the threshold; keyed to that last visit (a later visit and a new dormancy make a new step).
    v_k := (public.followup_setting(t.tenant_id, 'SET-22', v_now) ->> 'tidak_datang')::integer;
    FOR c IN SELECT pt.id AS patient_id, lv.id AS visit_id, lv.branch_id, lv.checked_in_at
               FROM public.patients pt
               CROSS JOIN LATERAL (SELECT v.id, v.branch_id, v.checked_in_at FROM public.visits v
                                    WHERE v.tenant_id = pt.tenant_id AND v.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))
                                    ORDER BY v.checked_in_at DESC, v.id DESC LIMIT 1) lv
              WHERE pt.tenant_id = t.tenant_id AND NOT public.patient_is_merged(pt.tenant_id, pt.id)
                AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = pt.tenant_id AND v.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))
                                 AND v.closed_at IS NULL)
                AND NOT EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = pt.tenant_id AND ap.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))
                                 AND public.appointment_live(ap)) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today <= public.followup_branch_today(t.tenant_id, c.branch_id, c.checked_in_at) + v_k;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'dormant', 'patient', c.patient_id,
        'visit_' || replace(c.visit_id::text, '-', ''), 'cs', NULL, public.followup_branch_today(t.tenant_id, c.branch_id, c.checked_in_at) + v_k + 1, v_now);
    END LOOP;
    -- 0514: the same for a patient who came with an import and has not been here yet, by the last visit of the old system. Every old patient would be due on the first
    -- night, so at most 20 new ones a branch and night, the last seen first; due that day.
    FOR c IN SELECT z.patient_id, z.branch_id, z.today FROM (
               SELECT y.*, row_number() OVER (PARTITION BY y.branch_id ORDER BY y.last_on DESC, y.patient_id) AS n FROM (
                 SELECT pt.id AS patient_id, pt.registered_branch_id AS branch_id, public.patient_old_last_visit(pt.tenant_id, k.ids) AS last_on,
                        coalesce(p_today, public.followup_branch_today(t.tenant_id, pt.registered_branch_id, v_now)) AS today
                   FROM public.patients pt CROSS JOIN LATERAL (SELECT public.patient_cluster(pt.tenant_id, pt.id) AS ids) k
                  WHERE pt.tenant_id = t.tenant_id AND pt.opening_batch_id IS NOT NULL AND NOT pt.opening_reversed AND NOT public.patient_is_merged(pt.tenant_id, pt.id)
                    AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = pt.tenant_id AND v.patient_id = ANY (k.ids))
                    AND NOT EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = pt.tenant_id AND ap.patient_id = ANY (k.ids) AND public.appointment_live(ap))
                    AND NOT EXISTS (SELECT 1 FROM public.followups f WHERE f.tenant_id = pt.tenant_id AND f.rule_code = 'dormant' AND f.source_id = pt.id AND f.step = 'old_system')) y
                WHERE y.last_on IS NOT NULL AND y.today > y.last_on + v_k) z WHERE z.n <= 20 LOOP
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'dormant', 'patient', c.patient_id, 'old_system', 'cs', NULL, c.today, v_now);
    END LOOP;
  END LOOP;
  RETURN v_n;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.target_plans_selected(p_tenant uuid, p_staff uuid, p_from timestamptz, p_to timestamptz) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT count(*)::integer FROM (
    SELECT cp.id,
           (SELECT s FROM public.selections s JOIN public.selection_items si ON si.tenant_id = s.tenant_id AND si.selection_id = s.id
              JOIN public.plan_items pi ON pi.tenant_id = si.tenant_id AND pi.id = si.plan_item_id
             WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.removed_at IS NULL
             ORDER BY s.confirmed_at DESC, s.id DESC LIMIT 1) AS s_last
      FROM public.care_plans cp
     WHERE cp.tenant_id = p_tenant AND cp.state IN ('active','completed')
       -- 0187: the last selection decides, so only a plan with a selection in the window can count
       AND cp.id IN (SELECT pi.plan_id FROM public.selections s JOIN public.selection_items si ON si.tenant_id = s.tenant_id AND si.selection_id = s.id
                       JOIN public.plan_items pi ON pi.tenant_id = si.tenant_id AND pi.id = si.plan_item_id AND pi.removed_at IS NULL
                      WHERE s.tenant_id = p_tenant AND s.confirmed_at >= p_from AND s.confirmed_at < p_to)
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
$$;
