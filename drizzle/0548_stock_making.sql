-- 0548_stock_making: wgoods (GF-10, STOCK-21). Racik Persediaan: the clinic's pharmacist makes a small stock of a cream or a repack ahead, for prescriptions and rooms.
--   * Off until the owner switches it on (stock_making_switches, append only). Existing stock stays usable when it is switched off again; nothing new is made.
--   * stock_formulas: ingredients for one yield, form, steps, days it keeps; a version is written as a draft and released by the pharmacist, then never changed.
--   * stock_makings + stock_making_lines: one making. Ingredients leave first to expire, the result is a batch of a "compounded" item, so it is only handed over on a
--     prescription or used in a room, never sold at the counter (the existing group rule).
--   * Value: the result enters stock at exactly the value its ingredients left with, so the inventory account does not move and no journal entry is made.
--   * Use-by: at most the days of the formula, never past the first ingredient to expire. More than a week of use asks for a confirmation.
--   * Recall: a held or recalled ingredient makes the made batch unfit, and the trace of an ingredient follows it into made batches and single-patient compounding.
-- Expand only. Rollback: restore the bodies; the tables stay unread; batches made so far keep their value. Money, stock, medicine, migration: REVIEW_REQUIRED.
CREATE TABLE public.stock_making_switches (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL CONSTRAINT stock_making_switches_tenant_id_tenants_id_fk REFERENCES public.tenants(id) ON DELETE restrict,
  enabled boolean NOT NULL,
  note text,
  command_key text NOT NULL,
  by uuid NOT NULL,
  at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT stock_making_switches_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT stock_making_switches_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT stock_making_switches_check CHECK (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND (note IS NULL OR length(btrim(note)) BETWEEN 3 AND 300)));--> statement-breakpoint
ALTER TABLE public.stock_making_switches ADD CONSTRAINT stock_making_switches_by_fk FOREIGN KEY (tenant_id, by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX stock_making_switches_at_idx ON public.stock_making_switches USING btree (tenant_id, at);--> statement-breakpoint
ALTER TABLE public.stock_making_switches ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY stock_making_switches_read ON public.stock_making_switches FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','auditor','manager','pharmacist']) AND true);--> statement-breakpoint
GRANT SELECT ON public.stock_making_switches TO clinic_app;--> statement-breakpoint
CREATE POLICY stock_making_switches_operator_read ON public.stock_making_switches FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.stock_making_switches', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.stock_making_switches TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.stock_making_switches', 'tenant-shared', 'inventory', '{owner,admin_pusat,auditor,manager,pharmacist}', 'stock_making_switch (src/modules/inventory/making)', 'none: one switch for the whole clinic');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_making_switches', 'never');--> statement-breakpoint
CREATE TRIGGER stock_making_switches_no_truncate BEFORE TRUNCATE ON public.stock_making_switches FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_making_switches ENABLE ALWAYS TRIGGER stock_making_switches_no_truncate;--> statement-breakpoint
CREATE TABLE public.stock_formulas (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL CONSTRAINT stock_formulas_tenant_id_tenants_id_fk REFERENCES public.tenants(id) ON DELETE restrict,
  item_id uuid NOT NULL,
  version integer NOT NULL,
  state text DEFAULT 'draft' NOT NULL,
  form text NOT NULL,
  yield numeric NOT NULL,
  steps text NOT NULL,
  use_by_days integer NOT NULL,
  use_by_reason text,
  storage text NOT NULL,
  ingredients jsonb NOT NULL,
  command_key text NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  released_by uuid,
  released_at timestamp with time zone,
  ended_by uuid,
  ended_at timestamp with time zone,
  end_reason text,
  CONSTRAINT stock_formulas_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT stock_formulas_version_key UNIQUE (tenant_id, item_id, version),
  CONSTRAINT stock_formulas_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT stock_formulas_check CHECK (version > 0 AND state IN ('draft','released','replaced','withdrawn') AND form IN ('setengah_padat','salep_tanpa_air','kering','cair','cair_pengawet') AND yield > 0 AND yield <= 1000000 AND scale(yield) <= 4 AND length(btrim(steps)) BETWEEN 3 AND 4000 AND use_by_days BETWEEN 1 AND 180 AND (use_by_reason IS NULL OR length(btrim(use_by_reason)) BETWEEN 3 AND 200) AND storage IN ('ruang','sejuk','dingin') AND jsonb_typeof(ingredients) = 'array' AND jsonb_array_length(ingredients) BETWEEN 1 AND 20 AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND (released_at IS NULL) = (released_by IS NULL) AND (state IN ('released','replaced')) <= (released_at IS NOT NULL) AND (state IN ('replaced','withdrawn')) = (ended_at IS NOT NULL) AND (ended_at IS NULL) = (ended_by IS NULL) AND (end_reason IS NULL OR length(btrim(end_reason)) BETWEEN 3 AND 300)));--> statement-breakpoint
ALTER TABLE public.stock_formulas ADD CONSTRAINT stock_formulas_item_id_fk FOREIGN KEY (tenant_id, item_id) REFERENCES public.stock_items(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_formulas ADD CONSTRAINT stock_formulas_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_formulas ADD CONSTRAINT stock_formulas_released_by_fk FOREIGN KEY (tenant_id, released_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_formulas ADD CONSTRAINT stock_formulas_ended_by_fk FOREIGN KEY (tenant_id, ended_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE UNIQUE INDEX stock_formulas_draft_key ON public.stock_formulas USING btree (tenant_id, item_id) WHERE state = 'draft';--> statement-breakpoint
CREATE UNIQUE INDEX stock_formulas_released_key ON public.stock_formulas USING btree (tenant_id, item_id) WHERE state = 'released';--> statement-breakpoint
ALTER TABLE public.stock_formulas ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY stock_formulas_read ON public.stock_formulas FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','auditor','manager','pharmacist']) AND true);--> statement-breakpoint
GRANT SELECT ON public.stock_formulas TO clinic_app;--> statement-breakpoint
CREATE POLICY stock_formulas_operator_read ON public.stock_formulas FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.stock_formulas', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.stock_formulas TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.stock_formulas', 'tenant-shared', 'inventory', '{owner,admin_pusat,auditor,manager,pharmacist}', 'stock_formula_save, stock_formula_release, stock_formula_withdraw (src/modules/inventory/making)', 'none: one formula for the whole clinic');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_formulas', 'never');--> statement-breakpoint
CREATE TRIGGER stock_formulas_no_truncate BEFORE TRUNCATE ON public.stock_formulas FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_formulas ENABLE ALWAYS TRIGGER stock_formulas_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.stock_formulas_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a released formula is never changed' USING ERRCODE = '42501';
  END IF;
  IF OLD.state IN ('replaced','withdrawn')
    OR OLD.state = 'draft' AND NEW.state NOT IN ('draft','released','withdrawn') OR OLD.state = 'released' AND NEW.state NOT IN ('replaced','withdrawn')
    OR OLD.state <> 'draft' AND (NEW.form, NEW.yield, NEW.steps, NEW.use_by_days, NEW.use_by_reason, NEW.storage, NEW.ingredients, NEW.released_by, NEW.released_at) IS DISTINCT FROM (OLD.form, OLD.yield, OLD.steps, OLD.use_by_days, OLD.use_by_reason, OLD.storage, OLD.ingredients, OLD.released_by, OLD.released_at) OR (NEW.id, NEW.tenant_id, NEW.item_id, NEW.version, NEW.command_key, NEW.created_by, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.item_id, OLD.version, OLD.command_key, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'a released formula is never changed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER stock_formulas_guard BEFORE UPDATE OR DELETE ON public.stock_formulas FOR EACH ROW EXECUTE FUNCTION public.stock_formulas_guard();--> statement-breakpoint
ALTER TABLE public.stock_formulas ENABLE ALWAYS TRIGGER stock_formulas_guard;--> statement-breakpoint
CREATE TABLE public.stock_makings (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL CONSTRAINT stock_makings_tenant_id_tenants_id_fk REFERENCES public.tenants(id) ON DELETE restrict,
  branch_id uuid NOT NULL,
  formula_id uuid NOT NULL,
  item_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  batch_no text NOT NULL,
  depot_id uuid NOT NULL,
  planned numeric NOT NULL,
  quantity numeric NOT NULL,
  use_by date NOT NULL,
  storage text NOT NULL,
  extras jsonb DEFAULT '[]'::jsonb NOT NULL,
  week_need numeric,
  command_key text NOT NULL,
  by uuid NOT NULL,
  at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT stock_makings_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT stock_makings_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT stock_makings_batch_key UNIQUE (tenant_id, item_id, batch_no),
  CONSTRAINT stock_makings_check CHECK (planned > 0 AND scale(planned) <= 4 AND quantity > 0 AND quantity <= planned AND scale(quantity) <= 4 AND storage IN ('ruang','sejuk','dingin') AND jsonb_typeof(extras) = 'array' AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$'));--> statement-breakpoint
ALTER TABLE public.stock_makings ADD CONSTRAINT stock_makings_branch_id_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_makings ADD CONSTRAINT stock_makings_formula_id_fk FOREIGN KEY (tenant_id, formula_id) REFERENCES public.stock_formulas(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_makings ADD CONSTRAINT stock_makings_item_id_fk FOREIGN KEY (tenant_id, item_id) REFERENCES public.stock_items(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_makings ADD CONSTRAINT stock_makings_batch_id_fk FOREIGN KEY (tenant_id, batch_id) REFERENCES public.stock_batches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_makings ADD CONSTRAINT stock_makings_depot_id_fk FOREIGN KEY (tenant_id, depot_id) REFERENCES public.depots(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_makings ADD CONSTRAINT stock_makings_by_fk FOREIGN KEY (tenant_id, by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX stock_makings_branch_idx ON public.stock_makings USING btree (tenant_id, branch_id, at);--> statement-breakpoint
CREATE INDEX stock_makings_formula_idx ON public.stock_makings USING btree (tenant_id, formula_id);--> statement-breakpoint
ALTER TABLE public.stock_makings ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY stock_makings_read ON public.stock_makings FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','auditor','manager','pharmacist']) AND public.app_branch_allowed(branch_id));--> statement-breakpoint
GRANT SELECT ON public.stock_makings TO clinic_app;--> statement-breakpoint
CREATE POLICY stock_makings_operator_read ON public.stock_makings FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.stock_makings', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.stock_makings TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.stock_makings', 'branch-scoped', 'inventory', '{owner,admin_pusat,auditor,manager,pharmacist}', 'stock_make (src/modules/inventory/making)', 'the branch whose stock was used and filled');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_makings', 'never');--> statement-breakpoint
CREATE TRIGGER stock_makings_no_truncate BEFORE TRUNCATE ON public.stock_makings FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_makings ENABLE ALWAYS TRIGGER stock_makings_no_truncate;--> statement-breakpoint
CREATE TABLE public.stock_making_lines (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL CONSTRAINT stock_making_lines_tenant_id_tenants_id_fk REFERENCES public.tenants(id) ON DELETE restrict,
  branch_id uuid NOT NULL,
  making_id uuid NOT NULL,
  item_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  quantity numeric NOT NULL,
  CONSTRAINT stock_making_lines_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT stock_making_lines_batch_key UNIQUE (tenant_id, making_id, batch_id),
  CONSTRAINT stock_making_lines_check CHECK (quantity > 0 AND scale(quantity) <= 4));--> statement-breakpoint
ALTER TABLE public.stock_making_lines ADD CONSTRAINT stock_making_lines_branch_id_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_making_lines ADD CONSTRAINT stock_making_lines_making_id_fk FOREIGN KEY (tenant_id, making_id) REFERENCES public.stock_makings(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_making_lines ADD CONSTRAINT stock_making_lines_item_id_fk FOREIGN KEY (tenant_id, item_id) REFERENCES public.stock_items(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_making_lines ADD CONSTRAINT stock_making_lines_batch_id_fk FOREIGN KEY (tenant_id, batch_id) REFERENCES public.stock_batches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX stock_making_lines_batch_idx ON public.stock_making_lines USING btree (tenant_id, batch_id);--> statement-breakpoint
ALTER TABLE public.stock_making_lines ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY stock_making_lines_read ON public.stock_making_lines FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','auditor','manager','pharmacist']) AND public.app_branch_allowed(branch_id));--> statement-breakpoint
GRANT SELECT ON public.stock_making_lines TO clinic_app;--> statement-breakpoint
CREATE POLICY stock_making_lines_operator_read ON public.stock_making_lines FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.stock_making_lines', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.stock_making_lines TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.stock_making_lines', 'branch-scoped', 'inventory', '{owner,admin_pusat,auditor,manager,pharmacist}', 'stock_make (src/modules/inventory/making)', 'the branch of the making');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_making_lines', 'never');--> statement-breakpoint
CREATE TRIGGER stock_making_lines_no_truncate BEFORE TRUNCATE ON public.stock_making_lines FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_making_lines ENABLE ALWAYS TRIGGER stock_making_lines_no_truncate;--> statement-breakpoint
CREATE TRIGGER stock_making_switches_immutable BEFORE UPDATE OR DELETE ON public.stock_making_switches FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_making_switches ENABLE ALWAYS TRIGGER stock_making_switches_immutable;--> statement-breakpoint
CREATE TRIGGER stock_makings_immutable BEFORE UPDATE OR DELETE ON public.stock_makings FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_makings ENABLE ALWAYS TRIGGER stock_makings_immutable;--> statement-breakpoint
CREATE TRIGGER stock_making_lines_immutable BEFORE UPDATE OR DELETE ON public.stock_making_lines FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_making_lines ENABLE ALWAYS TRIGGER stock_making_lines_immutable;--> statement-breakpoint
CREATE INDEX medicine_compoundings_ingredients_idx ON public.medicine_compoundings USING gin (ingredients jsonb_path_ops);--> statement-breakpoint
CREATE FUNCTION public.stock_making_on(p_tenant uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT s.enabled FROM public.stock_making_switches s WHERE s.tenant_id = p_tenant ORDER BY s.at DESC, s.id DESC LIMIT 1), false)
$$;--> statement-breakpoint
-- an ingredient for p_planned out of a formula for p_yield, rounded up to the four decimals of stock
CREATE FUNCTION public.stock_making_share(p_quantity numeric, p_planned numeric, p_yield numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT trim_scale(round(ceil(p_quantity * p_planned / p_yield * 10000) / 10000, 4))
$$;--> statement-breakpoint
-- the making a batch came from; a batch sent to another branch or brought back keeps its number
CREATE FUNCTION public.stock_making_of(b public.stock_batches) RETURNS public.stock_makings
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.* FROM public.stock_makings m WHERE m.tenant_id = b.tenant_id AND m.item_id = b.item_id
     AND m.batch_no = coalesce((SELECT o.batch_no FROM public.stock_batches o WHERE o.tenant_id = b.tenant_id AND o.id = b.returned_from), b.batch_no)
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_making_held(b public.stock_batches) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT i.state FROM public.stock_making_of(b) m JOIN public.stock_making_lines l ON l.tenant_id = m.tenant_id AND l.making_id = m.id JOIN public.stock_batches i ON i.tenant_id = l.tenant_id AND i.id = l.batch_id
   WHERE i.state <> 'active' ORDER BY CASE i.state WHEN 'recalled' THEN 1 WHEN 'quarantined' THEN 2 ELSE 3 END LIMIT 1
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_unfit_reason(b stock_batches, p_at timestamp with time zone DEFAULT clock_timestamp())
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE WHEN b.state = 'recalled' THEN 'recalled'
              WHEN b.state = 'quarantined' THEN 'quarantined'
              WHEN b.state = 'temperature_excursion' THEN 'temperature_excursion'
              WHEN b.expiry <= public.stock_local_date(b.tenant_id, b.branch_id, p_at) THEN 'expired'
              -- 0253 (STOCK-20): the pharmacist found no registration number on the pack: held until one is known
              WHEN (SELECT x.no_pack_number AND NOT EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = b.tenant_id AND i.id = b.item_id AND btrim(coalesce(i.registration_no, '')) <> '') FROM public.stock_item_profiles x WHERE x.tenant_id = b.tenant_id AND x.item_id = b.item_id ORDER BY x.at DESC, x.id DESC LIMIT 1) THEN 'quarantined'
              -- 0548: made from a batch that is held or recalled now
              ELSE public.stock_making_held(b) END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_movements_value()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  c public.stock_costs;
  mo record;
  v_value bigint;
  v_unc numeric;
  v_unit numeric;
  v_costed numeric;
  v_costed_out numeric;
  v_qa numeric;
  v_va bigint;
  v_ua numeric;
BEGIN
  INSERT INTO public.stock_costs (tenant_id, branch_id, item_id) VALUES (NEW.tenant_id, NEW.branch_id, NEW.item_id)
    ON CONFLICT (tenant_id, branch_id, item_id) DO NOTHING;
  SELECT * INTO c FROM public.stock_costs x WHERE x.tenant_id = NEW.tenant_id AND x.branch_id = NEW.branch_id AND x.item_id = NEW.item_id FOR UPDATE;
  IF NEW.leg = 'in' THEN
    SELECT * INTO mo FROM public.transfer_in_value(NEW);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'an in leg follows its valued out leg' USING ERRCODE = '42501';
    END IF;
    v_value := mo.value;
    v_unc := mo.uncosted;
    v_unit := mo.unit_cost;
  ELSIF NEW.source_kind = 'receipt_correction' THEN
    -- 0234: a reversed receipt leaves at the value it came in with, never more than what is left
    v_costed := c.quantity - c.uncosted_quantity;
    v_costed_out := least(-NEW.quantity, v_costed);
    v_value := -CASE WHEN v_costed_out = v_costed THEN c.value
                     ELSE least(c.value, coalesce((SELECT mv.value FROM public.stock_movements m JOIN public.stock_movement_values mv ON mv.tenant_id = m.tenant_id AND mv.movement_id = m.id
                                                    WHERE m.tenant_id = NEW.tenant_id AND m.source_kind = 'supplier_receipt' AND m.source_id = NEW.source_id AND m.batch_id = NEW.batch_id), 0)) END;
    v_unc := -(-NEW.quantity - v_costed_out);
    v_unit := CASE WHEN v_costed_out > 0 THEN round(-v_value::numeric / v_costed_out, 4) END;
  ELSIF NEW.source_kind = 'stock_making' AND NEW.kind = 'receive' THEN
    -- 0548: what was made is worth exactly what its ingredients left with; without any known cost it stays without one
    SELECT -coalesce(sum(mv.value), 0), coalesce(sum(-mv.quantity + mv.uncosted_qty), 0) INTO v_value, v_costed FROM public.stock_movements m JOIN public.stock_movement_values mv ON mv.tenant_id = m.tenant_id AND mv.movement_id = m.id
     WHERE m.tenant_id = NEW.tenant_id AND m.source_kind = 'stock_making' AND m.source_id = NEW.source_id AND m.kind = 'consume';
    v_unc := CASE WHEN v_costed > 0 THEN 0 ELSE NEW.quantity END;
    v_unit := CASE WHEN v_costed > 0 THEN round(v_value::numeric / NEW.quantity, 4) END;
  ELSIF NEW.quantity < 0 THEN
    v_costed := c.quantity - c.uncosted_quantity;
    v_costed_out := least(-NEW.quantity, v_costed);
    v_value := CASE WHEN v_costed_out = 0 THEN 0
                    WHEN v_costed_out = v_costed THEN -c.value
                    ELSE -round(c.value::numeric * v_costed_out / v_costed)::bigint END;
    v_unc := -(-NEW.quantity - v_costed_out);
    v_unit := CASE WHEN v_costed > 0 THEN round(c.value::numeric / v_costed, 4) END;
  ELSE
    v_unit := (SELECT rc.unit_cost FROM public.stock_receipt_costs rc
                WHERE NEW.kind = 'receive' AND rc.tenant_id = NEW.tenant_id AND rc.source_kind = NEW.source_kind AND rc.source_id = NEW.source_id AND rc.item_id = NEW.item_id);
    v_unit := coalesce(v_unit, c.last_unit_cost);
    v_value := CASE WHEN v_unit IS NULL THEN 0 ELSE round(NEW.quantity * v_unit)::bigint END;
    v_unc := CASE WHEN v_unit IS NULL THEN NEW.quantity ELSE 0 END;
  END IF;
  v_qa := c.quantity + NEW.quantity;
  v_va := c.value + v_value;
  v_ua := c.uncosted_quantity + v_unc;
  INSERT INTO public.stock_movement_values (tenant_id, branch_id, item_id, movement_id, seq, quantity, value, uncosted_qty, unit_cost,
                                            quantity_after, value_after, uncosted_after)
  VALUES (NEW.tenant_id, NEW.branch_id, NEW.item_id, NEW.id, NEW.seq, NEW.quantity, v_value, v_unc, v_unit, v_qa, v_va, v_ua);
  UPDATE public.stock_costs SET quantity = v_qa, value = v_va, uncosted_quantity = v_ua, last_seq = NEW.seq,
         last_unit_cost = CASE WHEN v_qa > v_ua THEN round(v_va::numeric / (v_qa - v_ua), 4)
                               WHEN NEW.source_kind = 'receipt_correction' THEN public.stock_cost_before_receipt(NEW.id)
                               ELSE last_unit_cost END
   WHERE tenant_id = c.tenant_id AND id = c.id;
  RETURN NULL;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_journal_export(p_from date, p_to date, p_branch uuid)
 RETURNS SETOF text[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.subledger_actor(ARRAY['owner','finance'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  PERFORM public.audit_append('export', 'subledger', NULL, 'success', 'subledger_export_stock');
  RETURN QUERY SELECT ARRAY['tanggal','cabang','kode_barang','nama_barang','satuan','nomor_batch','kedaluwarsa','jenis','jumlah','nilai','sisa_batch','sumber','id_barang','id_batch','id_sumber'];
  RETURN QUERY SELECT ARRAY[public.tax_local_date(m.tenant_id, m.created_at, m.branch_id)::text, b.code, lb.code, lb.name, i.unit, t.batch_no, t.expiry::text,
      CASE m.kind WHEN 'receive' THEN 'Terima' WHEN 'adjust' THEN 'Penyesuaian' WHEN 'issue' THEN 'Keluar ke ruang' WHEN 'consume' THEN 'Dipakai' WHEN 'return' THEN 'Kembali' WHEN 'waste' THEN 'Terbuang'
                  WHEN 'transfer_out' THEN 'Transfer keluar' WHEN 'transfer_in' THEN 'Transfer masuk' WHEN 'supplier_return' THEN 'Retur pemasok' WHEN 'dispense' THEN 'Diserahkan' ELSE m.kind END,
      trim_scale(m.quantity)::text, CASE WHEN v.uncosted_qty IS DISTINCT FROM v.quantity THEN v.value::text END, trim_scale(m.balance_after)::text,
      CASE m.source_kind WHEN 'supplier_receipt' THEN 'Penerimaan dari pemasok' WHEN 'goods_receipt' THEN 'Penerimaan dari pemasok' WHEN 'stock_count' THEN 'Hitung stok' WHEN 'material_consumption' THEN 'Bahan tindakan'
                         WHEN 'stock_disposal' THEN 'Pemusnahan' WHEN 'stock_sample' THEN 'Contoh atau tester' WHEN 'stock_out' THEN 'Rusak atau dipakai klinik' WHEN 'material_return' THEN 'Pengembalian bahan' WHEN 'material_waste' THEN 'Bahan terbuang'
                         WHEN 'manual' THEN 'Catatan manual' WHEN 'compounding' THEN 'Racikan' WHEN 'stock_making' THEN 'Racik persediaan' WHEN 'dispensing' THEN 'Penyerahan obat atau produk' WHEN 'refund' THEN 'Barang kembali dari refund'
                         WHEN 'depot_transfer' THEN 'Transfer antar gudang' WHEN 'transfer_decision' THEN 'Keputusan selisih transfer' WHEN 'vial_lapsed' THEN 'Vial lewat batas pakai' WHEN 'supplier_return' THEN 'Retur ke pemasok' ELSE replace(m.source_kind, '_', ' ') END,
      m.item_id::text, m.batch_id::text, m.source_id::text]
    FROM public.stock_movements m JOIN public.branches b ON b.tenant_id = m.tenant_id AND b.id = m.branch_id JOIN public.stock_items i ON i.tenant_id = m.tenant_id AND i.id = m.item_id
    JOIN public.stock_batches t ON t.tenant_id = m.tenant_id AND t.id = m.batch_id CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
    LEFT JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
   WHERE m.tenant_id = a.tenant_id AND public.tax_local_date(m.tenant_id, m.created_at, m.branch_id) BETWEEN p_from AND p_to AND (p_branch IS NULL OR m.branch_id = p_branch) ORDER BY m.created_at, m.seq;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dispense_hand_over(p_key text, p_dispensing uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist','fo_cashier','doctor']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  ck constant text[] := public.dispensing_checks(d);
  v_made public.medicine_compoundings;
  v_note text := NULLIF(btrim(coalesce(p ->> 'exception_note', '')), '');
  v_block text;
  v_l record;
BEGIN
  IF a.role <> 'pharmacist' THEN
    PERFORM public.cosmetic_handover_assert(d, a.role);
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'checks' - 'exception_note' - 'batches' - 'receiver' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'checks') IS DISTINCT FROM 'object'
     OR (SELECT count(*) FROM jsonb_object_keys(p -> 'checks') k) <> cardinality(ck)
     OR EXISTS (SELECT 1 FROM unnest(ck) c WHERE jsonb_typeof(p -> 'checks' -> c) IS DISTINCT FROM 'boolean')
     OR p ? 'batches' AND (jsonb_typeof(p -> 'batches') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'batches') NOT BETWEEN 1 AND 20) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the seven checks' USING ERRCODE = '22023';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) NOT BETWEEN 3 AND 500
     OR (EXISTS (SELECT 1 FROM unnest(ck) c WHERE p -> 'checks' -> c = 'false'::jsonb)) <> (v_note IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: checks_incomplete' USING ERRCODE = '22023';
  END IF;
  -- 0328: an exception or another batch than the first to expire is the pharmacist's to decide
  IF a.role <> 'pharmacist' AND (v_note IS NOT NULL OR p ? 'batches') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: pharmacist_hands_over' USING ERRCODE = '42501';
  END IF;
  IF p ? 'receiver' AND (jsonb_typeof(p -> 'receiver') IS DISTINCT FROM 'object' OR (p -> 'receiver') - 'name' - 'relation' - 'reference' <> '{}'::jsonb
       OR length(btrim(coalesce(p -> 'receiver' ->> 'name', ''))) NOT BETWEEN 2 AND 120
       OR coalesce(p -> 'receiver' ->> 'relation', '') NOT IN ('pasangan','orang_tua','anak','keluarga','pendamping','kurir')
       OR p -> 'receiver' ? 'reference' AND (p -> 'receiver' ->> 'relation' <> 'kurir' OR length(btrim(coalesce(p -> 'receiver' ->> 'reference', ''))) NOT BETWEEN 3 AND 60)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receiver' USING ERRCODE = '22023';
  END IF;
  IF d.state <> 'prepared' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  v_block := public.dispensing_blocker(d);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  END IF;
  -- GW-6: what a courier takes is paid; let out before payment it goes to the patient or her family, at the counter
  IF p -> 'receiver' ->> 'relation' = 'kurir' AND EXISTS (SELECT 1 FROM public.dispensing_releases r WHERE r.tenant_id = d.tenant_id AND r.dispensing_id = d.id AND r.kind = 'safety') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: courier_unpaid' USING ERRCODE = '55000';
  END IF;
  -- 0253 (STOCK-06): from the clinic's own start date a medicine leaves only with the days it lasts
  IF d.supply_days IS NULL AND public.dispensing_medicine(d) AND public.pharmacy_rules_on(d.tenant_id, d.branch_id, d.queued_at) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: days_missing' USING ERRCODE = '55000';
  END IF;
  IF a.role = 'pharmacist' AND public.dispensing_sipa_needed(d) AND public.pharmacy_rules_on(d.tenant_id, d.branch_id, clock_timestamp())
     AND public.pharmacist_sipa(d.tenant_id, a.staff_id, d.branch_id, public.stock_local_date(d.tenant_id, d.branch_id, clock_timestamp())) IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: %', CASE WHEN public.branch_pharmacist(d.tenant_id, d.branch_id, true) THEN 'sipa_missing' ELSE 'no_pharmacist_here' END USING ERRCODE = '42501';
  END IF;
  IF public.dispensing_compounded(d) THEN -- STOCK-21
    v_made := public.dispensing_compounding(d);
    IF v_made.id IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN EXISTS (SELECT 1 FROM public.medicine_compoundings c WHERE c.tenant_id = d.tenant_id AND c.dispensing_id = d.id) THEN 'compound_too_old' ELSE 'not_compounded' END
        USING ERRCODE = '55000';
    ELSIF NOT EXISTS (SELECT 1 FROM public.labels l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id AND l.last_printed_at >= v_made.at) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: label_not_printed' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF d.external_use AND p -> 'checks' -> 'label' = 'true'::jsonb
     AND NOT EXISTS (SELECT 1 FROM public.labels l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id AND l.kind = 'external_use') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: label_not_printed' USING ERRCODE = '55000';
  END IF;
  -- The batches: the pharmacist's (each fit in the depot, summing to the quantity) or FEFO; aggregated per batch.
  BEGIN
    IF p ? 'batches' THEN
      IF (SELECT count(DISTINCT x ->> 'batch_id') <> count(*) OR sum((x ->> 'quantity')::numeric) <> d.quantity
            OR bool_or(NOT ((x ->> 'quantity')::numeric > 0 AND scale((x ->> 'quantity')::numeric) <= 4))
            OR bool_or(NOT EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id AND b.branch_id = d.branch_id
                                    AND b.id = (x ->> 'batch_id')::uuid AND b.item_id = d.stock_item_id))
            FROM jsonb_array_elements(p -> 'batches') x) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: batches' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.dispensing_lines (tenant_id, branch_id, dispensing_id, batch_id, quantity)
      SELECT d.tenant_id, d.branch_id, d.id, (x ->> 'batch_id')::uuid, (x ->> 'quantity')::numeric FROM jsonb_array_elements(p -> 'batches') x;
    ELSE
      INSERT INTO public.dispensing_lines (tenant_id, branch_id, dispensing_id, batch_id, quantity)
      SELECT d.tenant_id, d.branch_id, d.id, f.batch_id, sum(f.take) FROM public.dispensing_batches(d, d.depot_id) f GROUP BY f.batch_id;
    END IF;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: batches' USING ERRCODE = '22023';
  END;
  -- 0253: no hand-over from a batch that ends before the medicine does, nor of a compounded medicine from another preparation
  IF EXISTS (SELECT 1 FROM public.dispensing_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
              WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id AND (b.expiry < public.dispensing_until(d) OR v_made.batch_id <> b.id
                   OR EXISTS (SELECT 1 FROM public.medicine_compoundings c WHERE c.tenant_id = b.tenant_id AND c.batch_id = b.id AND c.dispensing_id <> d.id AND (public.stock_making_of(b)).id IS NULL))) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: batch_too_short' USING ERRCODE = 'P0422';
  END IF;
  -- Lock the batches then the depot's holdings in id order (lock order), re-assert fitness, move.
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id
     AND b.id IN (SELECT l.batch_id FROM public.dispensing_lines l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id) ORDER BY b.id FOR UPDATE;
  PERFORM 1 FROM public.batch_holdings h WHERE h.tenant_id = d.tenant_id AND h.depot_id = d.depot_id
     AND h.batch_id IN (SELECT l.batch_id FROM public.dispensing_lines l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id) ORDER BY h.id FOR UPDATE;
  FOR v_l IN SELECT * FROM public.dispensing_lines l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id ORDER BY l.batch_id LOOP
    PERFORM public.stock_assert_fit_depot(d.tenant_id, v_l.batch_id, d.depot_id, v_l.quantity);
    PERFORM public.material_vial_take(d.tenant_id, v_l.batch_id, d.depot_id,
      least(v_l.quantity, coalesce((SELECT v.remaining FROM public.opened_vials v WHERE v.tenant_id = d.tenant_id AND v.batch_id = v_l.batch_id AND v.depot_id = d.depot_id
                                     AND v.state = 'open' AND public.stock_vial_unfit(v) IS NULL), 0)));
    PERFORM public.stock_move_depot(d.tenant_id, v_l.batch_id, d.depot_id, 'dispense', -v_l.quantity, NULL, 'dispensing', d.id, a.staff_id, a.role, NULL);
  END LOOP;
  BEGIN
    UPDATE public.dispensings SET state = 'handed', handed_at = clock_timestamp(), handed_by = a.staff_id, hand_key = p_key, checks = p -> 'checks', exception_note = v_note,
           received_by_name = btrim(p -> 'receiver' ->> 'name'), received_by_relation = p -> 'receiver' ->> 'relation',
           received_reference = btrim(p -> 'receiver' ->> 'reference')
     WHERE tenant_id = d.tenant_id AND id = d.id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a handover with this key exists' USING ERRCODE = '23505';
  END;
  -- T-105 r8 G-VAT-S1 >>
  -- a visit selection product handed over: its exact linked live line recognises the delivered share's VAT now (BILL-6 earlier of payment
  -- or delivery; HYG-023 mechanism). Already paid → 0 more (the payment recognised it). Unlinked / fractional / counter / prescription: none.
  PERFORM public.vat_line_deliver(dl.tenant_id, dl.id, greatest(ceil(d.quantity), (SELECT sum(ceil(x.quantity)) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.state = 'handed' AND (x.invoice_line_id = dl.id OR x.id = dl.dispensing_id OR x.selection_item_id = dl.selection_item_id)))::bigint, dl.quantity, clock_timestamp(), d.id)
     FROM public.invoice_lines dl JOIN public.invoices di ON di.tenant_id = dl.tenant_id AND di.id = dl.invoice_id AND di.state = 'issued'
    WHERE dl.tenant_id = d.tenant_id AND (dl.id = public.dispensing_exact_line(d) AND dl.dispensing_id = d.id
       OR d.selection_item_id IS NOT NULL AND d.quantity = trunc(d.quantity) AND dl.selection_item_id = d.selection_item_id
       OR d.part > 1 AND dl.id = d.invoice_line_id); -- 0253: a later part, over all the parts handed so far
  -- T-105 r8 G-VAT-S1 <<
  IF d.visit_id IS NOT NULL THEN
    PERFORM public.pharmacy_visit_steps(d.tenant_id, d.visit_id);
  END IF;
  PERFORM public.audit_append('sign', 'dispensing', d.id, 'success', 'dispensing_handed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (d.branch_id, CASE WHEN d.prescription_item_id IS NOT NULL THEN 'MedicationDispensed' ELSE 'ProductHandedOver' END, 'dispensing', d.id,
          jsonb_strip_nulls(jsonb_build_object('dispensing_id', d.id, 'visit_id', d.visit_id, 'invoice_line_id', d.invoice_line_id)));
END
$function$;--> statement-breakpoint
-- who one batch reached: handed over by the pharmacy, or in a treatment room (the body of the trace before 0548)
CREATE FUNCTION public.pharmacy_batch_reach(b public.stock_batches) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
    'dispensed', coalesce((SELECT jsonb_agg(jsonb_build_object('dispensing_id', d.id, 'patient', public.pharmacy_dispensing_patient(d),
                                   'quantity', l.quantity, 'handed_at', d.handed_at) ORDER BY d.handed_at DESC, d.id)
                             FROM public.dispensing_lines l JOIN public.dispensings d ON d.tenant_id = l.tenant_id AND d.id = l.dispensing_id AND d.state = 'handed'
                            WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id), '[]'::jsonb),
    'room', coalesce((SELECT jsonb_agg(jsonb_build_object('request_id', x.request_id, 'patient', public.pharmacy_patient_json(b.tenant_id, x.visit_id),
                                 'quantity', x.quantity, 'returned', x.returned, 'at', x.at, 'basis', x.basis) ORDER BY x.at DESC, x.request_id)
                        FROM (SELECT r.id AS request_id, r.visit_id, sum(l.quantity) AS quantity, 0::numeric AS returned, c.consumed_at AS at, 'consumed' AS basis
                                FROM public.material_consumption_lines l
                                JOIN public.material_consumptions c ON c.tenant_id = l.tenant_id AND c.id = l.consumption_id
                                JOIN public.material_requests r ON r.tenant_id = l.tenant_id AND r.id = l.request_id
                               WHERE l.tenant_id = b.tenant_id AND l.branch_id = b.branch_id AND l.batch_id = b.id AND l.quantity > 0
                               GROUP BY r.id, r.visit_id, c.consumed_at
                              UNION ALL
                              -- issued from this batch with no batch-level use recorded: 'estimated' = a bulk line consumed as an
                              -- estimate (no batch), 'issued' = not yet consumed; returned = what came back from the room (any decision)
                              SELECT r.id, r.visit_id, sum(il.quantity), sum(il.returned), i.issued_at,
                                     CASE WHEN bool_or(il.estimated) THEN 'estimated' ELSE 'issued' END
                                FROM (SELECT il.*,
                                             EXISTS (SELECT 1 FROM public.material_consumption_lines l
                                                      WHERE l.tenant_id = il.tenant_id AND l.request_line_id = il.request_line_id AND l.estimated) AS estimated,
                                             coalesce((SELECT sum(rl.quantity) FROM public.material_return_lines rl
                                                        WHERE rl.tenant_id = il.tenant_id AND rl.request_line_id = il.request_line_id AND rl.batch_id = il.batch_id), 0) AS returned
                                        FROM public.material_issue_lines il
                                       WHERE il.tenant_id = b.tenant_id AND il.branch_id = b.branch_id AND il.batch_id = b.id) il
                                JOIN public.material_issues i ON i.tenant_id = il.tenant_id AND i.id = il.issue_id
                                JOIN public.material_requests r ON r.tenant_id = il.tenant_id AND r.id = il.request_id AND r.state <> 'cancelled'
                               WHERE NOT EXISTS (SELECT 1 FROM public.material_consumption_lines l
                                                  WHERE l.tenant_id = il.tenant_id AND l.request_line_id = il.request_line_id AND l.batch_id = b.id AND l.quantity > 0)
                                 AND (il.estimated OR NOT EXISTS (SELECT 1 FROM public.material_consumptions c WHERE c.tenant_id = il.tenant_id AND c.request_id = il.request_id))
                               GROUP BY r.id, r.visit_id, i.issued_at) x), '[]'::jsonb))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.pharmacy_recall_trace(p_batch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist','facility_head','manager']);
  b public.stock_batches;
  v_own jsonb;
  v_made jsonb; -- 0548: what was made from this batch, ahead or for one patient, with whom it reached
BEGIN
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch;
  IF NOT FOUND OR b.branch_id <> a.branch_id OR NOT public.app_branch_allowed(b.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'stock_batch', b.id, 'success', 'recall_traced');
  v_own := public.pharmacy_batch_reach(b);
  SELECT coalesce(jsonb_agg(jsonb_build_object('batch_id', x.id, 'batch_no', x.batch_no, 'name', n.j ->> 'name', 'unit', n.j ->> 'unit', 'branch', (SELECT br.name FROM public.branches br WHERE br.tenant_id = x.tenant_id AND br.id = x.branch_id),
           'here', x.branch_id = b.branch_id, 'left', x.quantity, 'reach', CASE WHEN x.branch_id = b.branch_id THEN public.pharmacy_batch_reach(x) ELSE '{"dispensed":[],"room":[]}'::jsonb END) ORDER BY x.received_at DESC, x.id), '[]'::jsonb) INTO v_made
    FROM public.stock_batches x CROSS JOIN LATERAL (SELECT public.pharmacy_item_name(x.tenant_id, x.item_id) AS j) n
   WHERE x.tenant_id = b.tenant_id AND x.id IN (
     SELECT y.id FROM public.stock_making_lines l JOIN public.stock_makings m ON m.tenant_id = l.tenant_id AND m.id = l.making_id
       JOIN public.stock_batches o ON o.tenant_id = m.tenant_id AND o.item_id = m.item_id AND o.batch_no = m.batch_no
       JOIN public.stock_batches y ON y.tenant_id = o.tenant_id AND (y.id = o.id OR y.returned_from = o.id) WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id
     UNION SELECT c.batch_id FROM public.medicine_compoundings c WHERE c.tenant_id = b.tenant_id AND c.ingredients @> jsonb_build_array(jsonb_build_object('batch_id', b.id)));
  RETURN jsonb_build_object('batch_id', b.id, 'batch_no', b.batch_no, 'expiry', b.expiry, 'state', b.state, 'item', public.pharmacy_item_name(b.tenant_id, b.item_id),
    'dispensed', v_own -> 'dispensed' || coalesce((SELECT jsonb_agg(x.v || jsonb_build_object('through', q ->> 'name', 'through_batch', q ->> 'batch_no', 'unit', q ->> 'unit')) FROM jsonb_array_elements(v_made) q CROSS JOIN LATERAL jsonb_array_elements(q -> 'reach' -> 'dispensed') x(v)), '[]'::jsonb),
    'room', v_own -> 'room' || coalesce((SELECT jsonb_agg(x.v || jsonb_build_object('through', q ->> 'name', 'through_batch', q ->> 'batch_no', 'unit', q ->> 'unit')) FROM jsonb_array_elements(v_made) q CROSS JOIN LATERAL jsonb_array_elements(q -> 'reach' -> 'room') x(v)), '[]'::jsonb),
    'made', (SELECT coalesce(jsonb_agg(q - 'reach'), '[]'::jsonb) FROM jsonb_array_elements(v_made) q),
    'holds', coalesce((SELECT jsonb_agg(jsonb_build_object('from', h.from_state, 'to', h.to_state, 'reason', h.reason, 'at', h.at) ORDER BY h.at, h.id)
                         FROM public.stock_batch_holds h WHERE h.tenant_id = b.tenant_id AND h.batch_id = b.id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE FUNCTION public.stock_making_switch(p_key text, p_on boolean, p_note text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['owner'], 'configuration', NULL);
  v_id uuid;
BEGIN
  IF p_on IS NULL OR p_on = public.stock_making_on(a.tenant_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: making_switched' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.stock_making_switches (tenant_id, enabled, note, command_key, by) VALUES (a.tenant_id, p_on, NULLIF(btrim(coalesce(p_note, '')), ''), p_key, a.staff_id) RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation OR not_null_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'stock_making', v_id, 'success', CASE WHEN p_on THEN 'stock_making_on' ELSE 'stock_making_off' END);
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_making_sipa(p_tenant uuid, p_staff uuid, p_branch uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF public.pharmacy_rules_on(p_tenant, p_branch, clock_timestamp()) AND public.pharmacist_sipa(p_tenant, p_staff, p_branch, public.stock_local_date(p_tenant, p_branch, clock_timestamp())) IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: %', CASE WHEN public.branch_pharmacist(p_tenant, p_branch, true) THEN 'sipa_missing' ELSE 'no_pharmacist_here' END USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint
-- an ingredient from stock: active, never a special or toxin item, never something made here
CREATE FUNCTION public.stock_making_ingredient(p_tenant uuid, p_item uuid, p_result uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT CASE WHEN NOT i.active OR i.id = p_result THEN 'ingredient' WHEN i.toxin OR public.pharmacy_special(i.tenant_id, i.catalog_item_id) THEN 'special_item'
                               WHEN public.stock_item_group(i.tenant_id, i.id) = 'compounded' THEN 'ingredient_compounded' ELSE 'ok' END FROM public.stock_items i WHERE i.tenant_id = p_tenant AND i.id = p_item), 'ingredient')
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_formula_save(p_key text, p_id uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  f public.stock_formulas;
  d record;
  g jsonb;
  v_item uuid;
  v_days integer;
  v_why text := NULLIF(btrim(coalesce(p ->> 'use_by_reason', '')), '');
  v_ing jsonb := '[]'::jsonb;
  v_state text;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'item_id' - 'form' - 'yield' - 'steps' - 'use_by_days' - 'use_by_reason' - 'storage' - 'ingredients' <> '{}'::jsonb
     OR coalesce(p ->> 'item_id', '') !~ '^[0-9a-fA-F-]{36}$' OR coalesce(p ->> 'yield', '') !~ '^\d{1,7}(\.\d{1,4})?$' OR coalesce(p ->> 'use_by_days', '') !~ '^\d{1,3}$' OR length(btrim(coalesce(p ->> 'steps', ''))) NOT BETWEEN 3 AND 4000
     OR coalesce(p ->> 'storage', '') NOT IN ('ruang','sejuk','dingin') OR jsonb_typeof(p -> 'ingredients') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'ingredients') NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: formula' USING ERRCODE = '22023';
  END IF;
  v_item := (p ->> 'item_id')::uuid; v_days := (p ->> 'use_by_days')::integer;
  PERFORM 1 FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id = v_item AND i.active FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  ELSIF public.stock_item_group(a.tenant_id, v_item) IS DISTINCT FROM 'compounded' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_a_compounded_product' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO d FROM public.compounding_days() x WHERE x.form = p ->> 'form';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: compounding_form' USING ERRCODE = '22023';
  ELSIF d.form = 'cair' AND p ->> 'storage' <> 'dingin' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: fridge_needed' USING ERRCODE = '22023';
  ELSIF v_days NOT BETWEEN 1 AND d.maximum THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_by_over_form' USING ERRCODE = '22023';
  ELSIF v_days > d.proposal AND v_why IS NULL OR length(v_why) NOT BETWEEN 3 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_by_reason' USING ERRCODE = '22023';
  END IF;
  FOR g IN SELECT x FROM jsonb_array_elements(p -> 'ingredients') x LOOP
    IF jsonb_typeof(g) IS DISTINCT FROM 'object' OR coalesce(g ->> 'quantity', '') !~ '^\d{1,7}(\.\d{1,4})?$' OR (g ->> 'quantity')::numeric <= 0 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: ingredient' USING ERRCODE = '22023';
    ELSIF g ? 'item_id' THEN
      IF g - 'item_id' - 'quantity' <> '{}'::jsonb OR (g ->> 'item_id') !~ '^[0-9a-fA-F-]{36}$' THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: ingredient' USING ERRCODE = '22023';
      END IF;
      v_state := public.stock_making_ingredient(a.tenant_id, (g ->> 'item_id')::uuid, v_item);
      IF v_state <> 'ok' THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: %', v_state USING ERRCODE = '22023';
      ELSIF v_ing @> jsonb_build_array(jsonb_build_object('item_id', lower(g ->> 'item_id'))) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: ingredient_repeated' USING ERRCODE = '22023';
      END IF;
      v_ing := v_ing || jsonb_build_array(jsonb_build_object('item_id', lower(g ->> 'item_id'), 'quantity', (g ->> 'quantity')::numeric));
    ELSE
      IF g - 'name' - 'quantity' - 'unit' <> '{}'::jsonb OR length(btrim(coalesce(g ->> 'name', ''))) NOT BETWEEN 2 AND 120 OR length(btrim(coalesce(g ->> 'unit', ''))) NOT BETWEEN 1 AND 20 THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: ingredient' USING ERRCODE = '22023';
      END IF;
      v_ing := v_ing || jsonb_build_array(jsonb_build_object('name', btrim(g ->> 'name'), 'quantity', (g ->> 'quantity')::numeric, 'unit', btrim(g ->> 'unit')));
    END IF;
  END LOOP;
  IF NOT v_ing @? '$[*].item_id' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: ingredient_from_stock' USING ERRCODE = '22023';
  END IF;
  IF p_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.stock_formulas x WHERE x.tenant_id = a.tenant_id AND x.item_id = v_item AND x.state = 'draft') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: draft_exists' USING ERRCODE = '55000';
    END IF;
    BEGIN
      INSERT INTO public.stock_formulas (tenant_id, item_id, version, form, yield, steps, use_by_days, use_by_reason, storage, ingredients, command_key, created_by)
      VALUES (a.tenant_id, v_item, 1 + coalesce((SELECT max(x.version) FROM public.stock_formulas x WHERE x.tenant_id = a.tenant_id AND x.item_id = v_item), 0), d.form, (p ->> 'yield')::numeric, btrim(p ->> 'steps'), v_days, v_why, p ->> 'storage', v_ing, p_key, a.staff_id) RETURNING id INTO v_id;
    EXCEPTION WHEN check_violation OR not_null_violation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: formula' USING ERRCODE = '22023';
              WHEN unique_violation THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
    END;
  ELSE
    SELECT * INTO f FROM public.stock_formulas x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
    IF NOT FOUND OR f.item_id <> v_item THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: formula not found' USING ERRCODE = 'P0002';
    ELSIF f.state <> 'draft' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: formula_state' USING ERRCODE = '55000';
    END IF;
    BEGIN
      UPDATE public.stock_formulas SET form = d.form, yield = (p ->> 'yield')::numeric, steps = btrim(p ->> 'steps'), use_by_days = v_days, use_by_reason = v_why, storage = p ->> 'storage', ingredients = v_ing WHERE tenant_id = a.tenant_id AND id = f.id RETURNING id INTO v_id;
    EXCEPTION WHEN check_violation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: formula' USING ERRCODE = '22023';
    END;
  END IF;
  PERFORM public.audit_append('settings_change', 'stock_formula', v_id, 'success', 'stock_formula_saved');
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_formula_decide(p_id uuid, p_action text, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  f public.stock_formulas;
  v_state text;
BEGIN
  SELECT * INTO f FROM public.stock_formulas x WHERE x.tenant_id = a.tenant_id AND x.id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: formula not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM 1 FROM public.stock_items i WHERE i.tenant_id = f.tenant_id AND i.id = f.item_id FOR UPDATE;
  SELECT * INTO f FROM public.stock_formulas x WHERE x.tenant_id = a.tenant_id AND x.id = p_id FOR UPDATE;
  IF p_action = 'release' THEN
    IF f.state <> 'draft' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: formula_state' USING ERRCODE = '55000';
    END IF;
    PERFORM public.stock_making_sipa(a.tenant_id, a.staff_id, a.branch_id);
    SELECT s INTO v_state FROM jsonb_array_elements(f.ingredients) x CROSS JOIN LATERAL public.stock_making_ingredient(f.tenant_id, (x ->> 'item_id')::uuid, f.item_id) s WHERE x ? 'item_id' AND s <> 'ok' LIMIT 1;
    IF v_state IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: %', v_state USING ERRCODE = '22023';
    END IF;
    UPDATE public.stock_formulas SET state = 'replaced', ended_by = a.staff_id, ended_at = clock_timestamp() WHERE tenant_id = f.tenant_id AND item_id = f.item_id AND state = 'released';
    UPDATE public.stock_formulas SET state = 'released', released_by = a.staff_id, released_at = clock_timestamp() WHERE tenant_id = f.tenant_id AND id = f.id;
  ELSIF p_action = 'withdraw' THEN
    IF f.state NOT IN ('draft','released') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: formula_state' USING ERRCODE = '55000';
    ELSIF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
    END IF;
    UPDATE public.stock_formulas SET state = 'withdrawn', ended_by = a.staff_id, ended_at = clock_timestamp(), end_reason = btrim(p_reason) WHERE tenant_id = f.tenant_id AND id = f.id;
  ELSE
    RAISE EXCEPTION 'ERR_INVALID_INPUT: action' USING ERRCODE = '22023';
  END IF;
  PERFORM public.audit_append('settings_change', 'stock_formula', f.id, 'success', CASE p_action WHEN 'release' THEN 'stock_formula_released' ELSE 'stock_formula_withdrawn' END);
END
$$;--> statement-breakpoint
-- what a week of use is and what is there already, for the warning above seven days of need
CREATE FUNCTION public.stock_making_need(p_tenant uuid, p_branch uuid, p_item uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('weekly', (SELECT r.weekly FROM public.stock_use_rates(p_tenant, p_branch, clock_timestamp()) r WHERE r.item_id = p_item),
    'stock', coalesce((SELECT sum(b.quantity) FROM public.stock_batches b WHERE b.tenant_id = p_tenant AND b.branch_id = p_branch AND b.item_id = p_item AND b.quantity > 0 AND public.stock_unfit_reason(b) IS NULL), 0))
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_make(p_key text, p_formula uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  f public.stock_formulas;
  v_id uuid := public.uuid_generate_v7();
  v_today date := public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp());
  v_depot uuid;
  v_plan numeric;
  v_made numeric;
  v_need jsonb;
  v_use_by date;
  v_no text;
  v_batch uuid;
  v_state text;
  g record;
  l record;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'quantity' - 'made' - 'depot_id' - 'over_week' <> '{}'::jsonb OR coalesce(p ->> 'quantity', '') !~ '^\d{1,7}(\.\d{1,4})?$' OR coalesce(p ->> 'made', p ->> 'quantity') !~ '^\d{1,7}(\.\d{1,4})?$'
     OR coalesce(p ->> 'depot_id', '') !~ '^[0-9a-fA-F-]{36}$' OR p ? 'over_week' AND jsonb_typeof(p -> 'over_week') <> 'boolean' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: making' USING ERRCODE = '22023';
  END IF;
  v_plan := (p ->> 'quantity')::numeric; v_made := coalesce((p ->> 'made')::numeric, v_plan); v_depot := (p ->> 'depot_id')::uuid;
  IF v_plan <= 0 OR v_made <= 0 OR v_made > v_plan THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: made_over_plan' USING ERRCODE = '22023';
  END IF;
  IF NOT public.stock_making_on(a.tenant_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: making_off' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO f FROM public.stock_formulas x WHERE x.tenant_id = a.tenant_id AND x.id = p_formula;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: formula not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM 1 FROM public.stock_items i WHERE i.tenant_id = f.tenant_id AND i.id = f.item_id AND i.active FOR SHARE;
  IF NOT FOUND OR public.stock_item_group(f.tenant_id, f.item_id) IS DISTINCT FROM 'compounded' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_a_compounded_product' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO f FROM public.stock_formulas x WHERE x.tenant_id = a.tenant_id AND x.id = p_formula FOR SHARE;
  IF f.state <> 'released' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: formula_state' USING ERRCODE = '55000';
  END IF;
  PERFORM public.stock_making_sipa(a.tenant_id, a.staff_id, a.branch_id);
  IF NOT EXISTS (SELECT 1 FROM public.depots d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.id = v_depot AND d.active AND d.kind <> 'ruang') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: depot not found' USING ERRCODE = 'P0002';
  END IF;
  v_need := public.stock_making_need(a.tenant_id, a.branch_id, f.item_id);
  IF (v_need ->> 'stock')::numeric + v_made > (v_need ->> 'weekly')::numeric AND NOT coalesce((p ->> 'over_week')::boolean, false) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: over_week' USING ERRCODE = '55000';
  END IF;
  v_use_by := v_today + f.use_by_days;
  -- lock what the ingredients may come from in id order, then choose
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = a.tenant_id AND b.branch_id = a.branch_id AND b.quantity > 0 AND b.item_id IN (SELECT (x ->> 'item_id')::uuid FROM jsonb_array_elements(f.ingredients) x WHERE x ? 'item_id') ORDER BY b.id FOR UPDATE;
  FOR g IN SELECT (x ->> 'item_id')::uuid AS item, public.stock_making_share((x ->> 'quantity')::numeric, v_plan, f.yield) AS q FROM jsonb_array_elements(f.ingredients) x WHERE x ? 'item_id' ORDER BY 1 LOOP
    v_state := public.stock_making_ingredient(f.tenant_id, g.item, f.item_id);
    IF v_state <> 'ok' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: %', v_state USING ERRCODE = '22023';
    END IF;
    FOR l IN SELECT t.batch_id, sum(t.take) AS take, coalesce(sum(t.take) FILTER (WHERE t.vial_id IS NOT NULL), 0) AS opened, min(b.expiry) AS expiry, min(public.stock_local_date(v.tenant_id, v.branch_id, v.use_by)) AS vial_until
               FROM public.stock_fefo_depot(a.tenant_id, v_depot, g.item, g.q) t JOIN public.stock_batches b ON b.tenant_id = a.tenant_id AND b.id = t.batch_id LEFT JOIN public.opened_vials v ON v.tenant_id = a.tenant_id AND v.id = t.vial_id GROUP BY t.batch_id LOOP
      v_use_by := least(v_use_by, l.expiry, l.vial_until);
      IF l.opened > 0 THEN
        PERFORM public.material_vial_take(a.tenant_id, l.batch_id, v_depot, l.opened);
      END IF;
      PERFORM public.stock_move_depot(a.tenant_id, l.batch_id, v_depot, 'consume', -l.take, NULL, 'stock_making', v_id, a.staff_id, a.role, NULL);
    END LOOP;
  END LOOP;
  IF v_use_by <= v_today THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_by' USING ERRCODE = '22023';
  END IF;
  v_no := 'RP' || to_char(v_today, 'YYMMDD') || '-' || upper(right(replace(v_id::text, '-', ''), 6));
  PERFORM pg_catalog.set_config('app.compounding', f.item_id::text, true);
  INSERT INTO public.stock_batches (tenant_id, branch_id, item_id, batch_no, expiry, quantity) VALUES (a.tenant_id, a.branch_id, f.item_id, v_no, v_use_by, 0) RETURNING id INTO v_batch;
  PERFORM pg_catalog.set_config('app.compounding', '', true);
  PERFORM public.stock_move_depot(a.tenant_id, v_batch, v_depot, 'receive', v_made, 'Racik persediaan', 'stock_making', v_id, a.staff_id, a.role, NULL);
  BEGIN
    INSERT INTO public.stock_makings (id, tenant_id, branch_id, formula_id, item_id, batch_id, batch_no, depot_id, planned, quantity, use_by, storage, extras, week_need, command_key, by)
    VALUES (v_id, a.tenant_id, a.branch_id, f.id, f.item_id, v_batch, v_no, v_depot, v_plan, v_made, v_use_by, f.storage,
      coalesce((SELECT jsonb_agg(jsonb_build_object('name', x ->> 'name', 'unit', x ->> 'unit', 'quantity', public.stock_making_share((x ->> 'quantity')::numeric, v_plan, f.yield))) FROM jsonb_array_elements(f.ingredients) x WHERE x ? 'name'), '[]'::jsonb),
      (v_need ->> 'weekly')::numeric, p_key, a.staff_id);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
            WHEN check_violation OR not_null_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: making' USING ERRCODE = '22023';
  END;
  INSERT INTO public.stock_making_lines (tenant_id, branch_id, making_id, item_id, batch_id, quantity)
  SELECT m.tenant_id, m.branch_id, v_id, m.item_id, m.batch_id, sum(-m.quantity) FROM public.stock_movements m WHERE m.tenant_id = a.tenant_id AND m.source_kind = 'stock_making' AND m.source_id = v_id AND m.kind = 'consume' GROUP BY 1, 2, 4, 5;
  PERFORM public.audit_append('settings_change', 'stock_making', v_id, 'success', 'stock_made');
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_formula_json(f public.stock_formulas) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', f.id, 'item', public.pharmacy_item_name(f.tenant_id, f.item_id), 'version', f.version, 'state', f.state, 'form', f.form, 'yield', f.yield, 'steps', f.steps, 'use_by_days', f.use_by_days, 'use_by_reason', f.use_by_reason,
    'storage', f.storage, 'created_at', f.created_at, 'created_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = f.tenant_id AND st.id = f.created_by), 'released_at', f.released_at, 'released_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = f.tenant_id AND st.id = f.released_by), 'ended_at', f.ended_at, 'ended_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = f.tenant_id AND st.id = f.ended_by), 'end_reason', f.end_reason,
    'ingredients', (SELECT jsonb_agg(CASE WHEN x.v ? 'item_id' THEN x.v || jsonb_build_object('name', n.j ->> 'name', 'unit', n.j ->> 'unit') ELSE x.v END ORDER BY x.o)
                      FROM jsonb_array_elements(f.ingredients) WITH ORDINALITY x(v, o) LEFT JOIN LATERAL (SELECT public.pharmacy_item_name(f.tenant_id, (x.v ->> 'item_id')::uuid) AS j) n ON true))
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_making_json(m public.stock_makings) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', m.id, 'formula_id', m.formula_id, 'version', (SELECT f.version FROM public.stock_formulas f WHERE f.tenant_id = m.tenant_id AND f.id = m.formula_id), 'item', public.pharmacy_item_name(m.tenant_id, m.item_id), 'batch_id', b.id, 'batch_no', m.batch_no,
    'planned', m.planned, 'quantity', m.quantity, 'left', b.quantity, 'unfit', public.stock_unfit_reason(b), 'use_by', m.use_by, 'storage', m.storage, 'at', m.at, 'by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = m.tenant_id AND st.id = m.by), 'week_need', m.week_need,
    'branch', (SELECT x.name FROM public.branches x WHERE x.tenant_id = m.tenant_id AND x.id = m.branch_id), 'depot', (SELECT x.name FROM public.depots x WHERE x.tenant_id = m.tenant_id AND x.id = m.depot_id))
    FROM public.stock_batches b WHERE b.tenant_id = m.tenant_id AND b.id = m.batch_id
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_making_home(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
BEGIN
  IF a.role NOT IN ('owner','admin_pusat','auditor','manager','pharmacist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read what is made' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'on', public.stock_making_on(a.tenant_id), 'today', public.stock_local_date(a.tenant_id, v_branch, clock_timestamp()),
    'switched', (SELECT jsonb_build_object('at', s.at, 'by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = s.tenant_id AND st.id = s.by), 'note', s.note) FROM public.stock_making_switches s WHERE s.tenant_id = a.tenant_id ORDER BY s.at DESC, s.id DESC LIMIT 1),
    'formulas', coalesce((SELECT jsonb_agg(public.stock_formula_json(f) || jsonb_build_object('need', public.stock_making_need(a.tenant_id, v_branch, f.item_id)) ORDER BY public.pharmacy_item_name(f.tenant_id, f.item_id) ->> 'name', f.version DESC)
                            FROM public.stock_formulas f WHERE f.tenant_id = a.tenant_id AND f.state IN ('draft','released')), '[]'::jsonb),
    'makings', coalesce((SELECT jsonb_agg(public.stock_making_json(m) ORDER BY m.at DESC, m.id DESC) FROM (SELECT * FROM public.stock_makings x WHERE x.tenant_id = a.tenant_id AND x.branch_id = v_branch ORDER BY x.at DESC, x.id DESC LIMIT 100) m), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_formula_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  f public.stock_formulas;
BEGIN
  IF a.role NOT IN ('owner','admin_pusat','auditor','manager','pharmacist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read what is made' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO f FROM public.stock_formulas x WHERE x.tenant_id = a.tenant_id AND x.id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: formula not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'on', public.stock_making_on(a.tenant_id), 'formula', public.stock_formula_json(f),
    'versions', (SELECT jsonb_agg(jsonb_build_object('id', x.id, 'version', x.version, 'state', x.state, 'released_at', x.released_at) ORDER BY x.version DESC) FROM public.stock_formulas x WHERE x.tenant_id = a.tenant_id AND x.item_id = f.item_id));
END
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_formula_options() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
BEGIN
  IF a.role <> 'pharmacist' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the pharmacist writes formulas' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('forms', (SELECT jsonb_agg(jsonb_build_object('form', f.form, 'proposal', f.proposal, 'maximum', f.maximum)) FROM public.compounding_days() f),
    'results', coalesce((SELECT jsonb_agg(public.pharmacy_item_name(i.tenant_id, i.id) || jsonb_build_object('draft', (SELECT x.id FROM public.stock_formulas x WHERE x.tenant_id = i.tenant_id AND x.item_id = i.id AND x.state = 'draft')))
                           FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.active AND public.stock_item_group(i.tenant_id, i.id) = 'compounded'), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(public.pharmacy_item_name(i.tenant_id, i.id)) FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND public.stock_making_ingredient(i.tenant_id, i.id, NULL) = 'ok'), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- Buat Racikan before it is saved: per depot what each ingredient takes and what is short; nothing changes
CREATE FUNCTION public.stock_make_plan(p_formula uuid, p_quantity numeric) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  f public.stock_formulas;
  v_today date := public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp());
BEGIN
  IF a.role <> 'pharmacist' OR a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the pharmacist makes' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO f FROM public.stock_formulas x WHERE x.tenant_id = a.tenant_id AND x.id = p_formula;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: formula not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_quantity IS NULL OR NOT (p_quantity > 0 AND p_quantity <= 1000000 AND scale(p_quantity) <= 4) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: quantity' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('on', public.stock_making_on(a.tenant_id), 'formula', public.stock_formula_json(f), 'today', v_today, 'need', public.stock_making_need(a.tenant_id, a.branch_id, f.item_id),
    'depots', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'lines', l.j) ORDER BY d.kind, d.is_default DESC, d.name)
      FROM public.depots d CROSS JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('name', n.j ->> 'name', 'unit', n.j ->> 'unit', 'quantity', x.q, 'free', x.free, 'expiry', x.expiry) ORDER BY x.o) AS j
          FROM (SELECT g.o, (g.v ->> 'item_id')::uuid AS item, public.stock_making_share((g.v ->> 'quantity')::numeric, p_quantity, f.yield) AS q, s.free, s.expiry
                  FROM jsonb_array_elements(f.ingredients) WITH ORDINALITY g(v, o) CROSS JOIN LATERAL (
                    SELECT coalesce(sum(h.quantity - CASE WHEN public.stock_vial_unfit(ov) IS NOT NULL THEN ov.remaining ELSE 0 END), 0) AS free, min(b.expiry) AS expiry
                      FROM public.batch_holdings h JOIN public.stock_batches b ON b.tenant_id = h.tenant_id AND b.id = h.batch_id
                      LEFT JOIN public.opened_vials ov ON ov.tenant_id = h.tenant_id AND ov.batch_id = h.batch_id AND ov.depot_id = h.depot_id AND ov.state = 'open'
                     WHERE h.tenant_id = d.tenant_id AND h.depot_id = d.id AND h.item_id = (g.v ->> 'item_id')::uuid AND h.quantity > 0 AND public.stock_unfit_reason(b) IS NULL) s
                 WHERE g.v ? 'item_id') x CROSS JOIN LATERAL (SELECT public.pharmacy_item_name(d.tenant_id, x.item) AS j) n) l
     WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.active AND d.kind <> 'ruang'), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_making_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  m public.stock_makings;
BEGIN
  IF a.role NOT IN ('owner','admin_pusat','auditor','manager','pharmacist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read what is made' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM public.stock_makings x WHERE x.tenant_id = a.tenant_id AND x.id = p_id;
  IF NOT FOUND OR a.role IN ('manager','pharmacist') AND m.branch_id IS DISTINCT FROM a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: making not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'making', public.stock_making_json(m), 'extras', m.extras, 'formula', (SELECT public.stock_formula_json(f) FROM public.stock_formulas f WHERE f.tenant_id = m.tenant_id AND f.id = m.formula_id),
    'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = m.tenant_id), 'reader', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'value', CASE WHEN public.stock_cost_readable(m.tenant_id, m.branch_id) THEN (SELECT mv.value FROM public.stock_movements x JOIN public.stock_movement_values mv ON mv.tenant_id = x.tenant_id AND mv.movement_id = x.id
                WHERE x.tenant_id = m.tenant_id AND x.source_kind = 'stock_making' AND x.source_id = m.id AND x.kind = 'receive' AND mv.uncosted_qty = 0) END,
    'lines', (SELECT jsonb_agg(jsonb_build_object('name', n.j ->> 'name', 'unit', n.j ->> 'unit', 'item_id', l.item_id, 'batch_no', b.batch_no, 'expiry', b.expiry, 'state', b.state, 'quantity', l.quantity) ORDER BY n.j ->> 'name', b.expiry, l.id)
                FROM public.stock_making_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id CROSS JOIN LATERAL (SELECT public.pharmacy_item_name(l.tenant_id, l.item_id) AS j) n WHERE l.tenant_id = m.tenant_id AND l.making_id = m.id));
END
$$;--> statement-breakpoint
-- a prescription filled from what was made ahead: the record of this hand-over, no movement of stock
CREATE FUNCTION public.medicine_from_making(p_key text, p_dispensing uuid, p_batch uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  b public.stock_batches;
  m public.stock_makings;
  v_block text;
  v_depot uuid;
  v_id uuid;
BEGIN
  IF NOT public.dispensing_compounded(d) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_a_compounded_product' USING ERRCODE = '22023';
  ELSIF d.state NOT IN ('queued','prepared') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  v_block := public.dispensing_blocker(d);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  ELSIF (public.dispensing_compounding(d)).id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_made' USING ERRCODE = '55000';
  END IF;
  PERFORM public.stock_making_sipa(a.tenant_id, a.staff_id, a.branch_id);
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = d.tenant_id AND x.id = p_batch AND x.branch_id = d.branch_id AND x.item_id = d.stock_item_id FOR UPDATE;
  m := public.stock_making_of(b);
  IF b.id IS NULL OR m.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  ELSIF public.stock_unfit_reason(b) IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: %', public.stock_unfit_reason(b) USING ERRCODE = 'P0422';
  ELSIF b.expiry < public.stock_local_date(d.tenant_id, d.branch_id, clock_timestamp()) + coalesce(d.supply_days, 0) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: use_by' USING ERRCODE = '22023';
  END IF;
  SELECT h.depot_id INTO v_depot FROM public.batch_holdings h JOIN public.depots x ON x.tenant_id = h.tenant_id AND x.id = h.depot_id AND x.active AND x.kind <> 'ruang'
   WHERE h.tenant_id = d.tenant_id AND h.batch_id = b.id AND h.quantity >= d.quantity AND (d.depot_id IS NULL OR h.depot_id = d.depot_id) ORDER BY x.kind = 'apotek' DESC, h.quantity DESC, h.id LIMIT 1;
  IF v_depot IS NULL THEN
    RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: not enough of this batch in one depot' USING ERRCODE = 'P0422';
  END IF;
  BEGIN
    INSERT INTO public.medicine_compoundings (tenant_id, branch_id, dispensing_id, item_id, batch_id, depot_id, quantity, use_by, storage, ingredients, command_key, by, "as", form)
    VALUES (d.tenant_id, d.branch_id, d.id, d.stock_item_id, b.id, v_depot, d.quantity, b.expiry, m.storage, public.stock_making_contents(m, d.quantity), p_key, a.staff_id, a.role, (SELECT f.form FROM public.stock_formulas f WHERE f.tenant_id = m.tenant_id AND f.id = m.formula_id)) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'medicine_from_making');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- the share of the ingredients that is in p_quantity of what was made (at most the 20 lines the record holds)
CREATE FUNCTION public.stock_making_contents(m public.stock_makings, p_quantity numeric) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_agg(z.j ORDER BY z.o, z.n) FROM (
    SELECT 1 AS o, l.id::text AS n, jsonb_build_object('name', x.j ->> 'name', 'unit', x.j ->> 'unit', 'quantity', greatest(0.0001, round(l.quantity * p_quantity / m.quantity, 4)), 'batch_id', l.batch_id, 'batch_no', b.batch_no) AS j
      FROM public.stock_making_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id CROSS JOIN LATERAL (SELECT public.pharmacy_item_name(l.tenant_id, l.item_id) AS j) x WHERE l.tenant_id = m.tenant_id AND l.making_id = m.id
    UNION ALL SELECT 2, e.o::text, e.v || jsonb_build_object('quantity', greatest(0.0001, round((e.v ->> 'quantity')::numeric * p_quantity / m.quantity, 4))) FROM jsonb_array_elements(m.extras) WITH ORDINALITY e(v, o)) z
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.compounding_options(p_dispensing uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist']);
  d public.dispensings;
BEGIN
  SELECT * INTO d FROM public.dispensings x WHERE x.tenant_id = a.tenant_id AND x.id = p_dispensing;
  IF NOT FOUND OR d.branch_id <> a.branch_id OR NOT public.pharmacy_readable(d.tenant_id, d.branch_id) OR NOT public.dispensing_compounded(d) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: dispensing not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    -- 0548: made ahead and enough for this patient, the first to expire first
    'made', coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id', sb.id, 'batch_no', sb.batch_no, 'use_by', sb.expiry, 'held', x.held, 'depot', x.depot, 'ingredients', (SELECT jsonb_agg(DISTINCT i ->> 'name') FROM jsonb_array_elements(public.stock_making_contents(m, d.quantity)) i)) ORDER BY sb.expiry, sb.id)
      FROM public.stock_batches sb CROSS JOIN LATERAL public.stock_making_of(sb) m
      CROSS JOIN LATERAL (SELECT h.quantity AS held, dp.name AS depot FROM public.batch_holdings h JOIN public.depots dp ON dp.tenant_id = h.tenant_id AND dp.id = h.depot_id AND dp.active AND dp.kind <> 'ruang'
                           WHERE h.tenant_id = sb.tenant_id AND h.batch_id = sb.id AND h.quantity >= d.quantity AND (d.depot_id IS NULL OR h.depot_id = d.depot_id) ORDER BY dp.kind = 'apotek' DESC, h.quantity DESC, h.id LIMIT 1) x
     WHERE sb.tenant_id = d.tenant_id AND sb.branch_id = d.branch_id AND sb.item_id = d.stock_item_id AND m.id IS NOT NULL AND public.stock_unfit_reason(sb) IS NULL
       AND sb.expiry >= public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp()) + coalesce(d.supply_days, 0)), '[]'::jsonb),
    'today', public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp()), 'wait_days', public.compounding_wait_days(d.external_use),
    'supply_days', d.supply_days, 'forms', (SELECT jsonb_agg(jsonb_build_object('form', f.form, 'proposal', f.proposal, 'maximum', f.maximum)) FROM public.compounding_days() f),
    'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id', sb.id, 'depot_id', h.depot_id, 'depot', dp.name, 'item', public.pharmacy_item_name(sb.tenant_id, sb.item_id), 'batch_no', sb.batch_no,
                                            'expiry', sb.expiry, 'held', h.quantity) ORDER BY sb.item_id, sb.expiry, sb.id, h.depot_id)
                           FROM public.batch_holdings h JOIN public.stock_batches sb ON sb.tenant_id = h.tenant_id AND sb.id = h.batch_id
                           JOIN public.stock_items si ON si.tenant_id = sb.tenant_id AND si.id = sb.item_id AND si.active
                           JOIN public.depots dp ON dp.tenant_id = h.tenant_id AND dp.id = h.depot_id AND dp.active
                          WHERE h.tenant_id = a.tenant_id AND h.branch_id = a.branch_id AND h.quantity > 0 AND public.stock_unfit_reason(sb) IS NULL
                            AND NOT public.pharmacy_special(si.tenant_id, si.catalog_item_id) AND public.stock_item_group(si.tenant_id, si.id) IS DISTINCT FROM 'compounded'), '[]'::jsonb));
END
$function$;--> statement-breakpoint
-- what is in the made items of a room's request, so an allergy can be seen before use; names only
CREATE FUNCTION public.stock_made_names(p_items uuid[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist','doctor','nurse','therapist']);
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', q.item_id, 'name', public.pharmacy_item_name(a.tenant_id, q.item_id) ->> 'name', 'ingredients', q.names)) FROM (
    SELECT m.item_id, jsonb_agg(DISTINCT i ->> 'name') AS names FROM public.stock_batches b CROSS JOIN LATERAL public.stock_making_of(b) m CROSS JOIN LATERAL jsonb_array_elements(public.stock_making_contents(m, m.quantity)) i
     WHERE b.tenant_id = a.tenant_id AND b.branch_id = a.branch_id AND b.item_id = ANY (p_items) AND b.quantity > 0 AND m.id IS NOT NULL GROUP BY m.item_id) q), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_making_switch(text, boolean, text), public.stock_formula_save(text, uuid, jsonb), public.stock_formula_decide(uuid, text, text), public.stock_make(text, uuid, jsonb), public.stock_making_home(uuid), public.stock_formula_get(uuid), public.stock_formula_options(), public.stock_make_plan(uuid, numeric), public.stock_making_get(uuid), public.medicine_from_making(text, uuid, uuid), public.stock_made_names(uuid[]), public.stock_making_on(uuid), public.stock_making_share(numeric, numeric, numeric), public.stock_making_of(public.stock_batches), public.stock_making_held(public.stock_batches), public.pharmacy_batch_reach(public.stock_batches), public.stock_making_sipa(uuid, uuid, uuid), public.stock_making_ingredient(uuid, uuid, uuid), public.stock_making_need(uuid, uuid, uuid), public.stock_formula_json(public.stock_formulas), public.stock_making_json(public.stock_makings), public.stock_making_contents(public.stock_makings, numeric), public.stock_formulas_guard() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_making_switch(text, boolean, text), public.stock_formula_save(text, uuid, jsonb), public.stock_formula_decide(uuid, text, text), public.stock_make(text, uuid, jsonb), public.stock_making_home(uuid), public.stock_formula_get(uuid), public.stock_formula_options(), public.stock_make_plan(uuid, numeric), public.stock_making_get(uuid), public.medicine_from_making(text, uuid, uuid), public.stock_made_names(uuid[]) TO clinic_app;
