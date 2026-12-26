-- 0519_opened_life: wgoods (GF-7). How long an item keeps once it is opened (months), and testers with the day they were opened and the day they are replaced. Expand-only.
ALTER TABLE public.stock_items ADD COLUMN keep_open_months integer CONSTRAINT stock_items_keep_open_check CHECK (keep_open_months BETWEEN 1 AND 36);--> statement-breakpoint
CREATE TABLE public.stock_testers (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL CONSTRAINT stock_testers_tenant_id_tenants_id_fk REFERENCES public.tenants(id) ON DELETE restrict,
  branch_id uuid NOT NULL,
  sample_id uuid NOT NULL,
  item_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  opened_on date NOT NULL,
  use_before date NOT NULL,
  replaces uuid,
  closed_at timestamp with time zone,
  closed_by uuid,
  closed_reason text,
  opened_by uuid NOT NULL,
  created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT stock_testers_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT stock_testers_sample_key UNIQUE (tenant_id, sample_id),
  CONSTRAINT stock_testers_check CHECK (use_before >= opened_on AND num_nonnulls(closed_at, closed_by, closed_reason) IN (0, 3) AND (closed_reason IS NULL OR length(btrim(closed_reason)) BETWEEN 3 AND 200)));--> statement-breakpoint
ALTER TABLE public.stock_testers ADD CONSTRAINT stock_testers_branch_id_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_testers ADD CONSTRAINT stock_testers_sample_id_fk FOREIGN KEY (tenant_id, sample_id) REFERENCES public.stock_samples(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_testers ADD CONSTRAINT stock_testers_item_id_fk FOREIGN KEY (tenant_id, item_id) REFERENCES public.stock_items(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_testers ADD CONSTRAINT stock_testers_batch_id_fk FOREIGN KEY (tenant_id, batch_id) REFERENCES public.stock_batches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_testers ADD CONSTRAINT stock_testers_opened_by_fk FOREIGN KEY (tenant_id, opened_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_testers ADD CONSTRAINT stock_testers_closed_by_fk FOREIGN KEY (tenant_id, closed_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX stock_testers_branch_idx ON public.stock_testers USING btree (tenant_id, branch_id, use_before);--> statement-breakpoint
ALTER TABLE public.stock_testers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY stock_testers_read ON public.stock_testers FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','finance','purchasing','auditor','manager','pharmacist']) AND public.stock_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.stock_testers TO clinic_app;--> statement-breakpoint
CREATE POLICY stock_testers_operator_read ON public.stock_testers FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.stock_testers', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.stock_testers TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.stock_testers', 'branch-scoped', 'inventory', '{owner,admin_pusat,finance,purchasing,auditor,manager,pharmacist}', 'stock_tester_out, stock_tester_close (src/modules/inventory/samples)', 'branch of the batch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_testers', 'config');--> statement-breakpoint
CREATE TRIGGER stock_testers_no_truncate BEFORE TRUNCATE ON public.stock_testers FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_testers ENABLE ALWAYS TRIGGER stock_testers_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.stock_testers_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a tester keeps what was recorded and is closed once' USING ERRCODE = '42501';
  END IF;
  IF OLD.closed_at IS NOT NULL OR (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.sample_id, NEW.item_id, NEW.batch_id, NEW.opened_on, NEW.use_before, NEW.replaces, NEW.opened_by, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.sample_id, OLD.item_id, OLD.batch_id, OLD.opened_on, OLD.use_before, OLD.replaces, OLD.opened_by, OLD.created_at) THEN
    RAISE EXCEPTION 'a tester keeps what was recorded and is closed once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER stock_testers_guard BEFORE UPDATE OR DELETE ON public.stock_testers FOR EACH ROW EXECUTE FUNCTION public.stock_testers_guard();--> statement-breakpoint
ALTER TABLE public.stock_testers ENABLE ALWAYS TRIGGER stock_testers_guard;--> statement-breakpoint
-- The last day after opening: the months of the item, never later than the pack itself; an item without months keeps to the date of the pack.
CREATE FUNCTION public.stock_keep_until(p_tenant uuid, p_batch uuid, p_opened date) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT least(b.expiry, (p_opened + make_interval(months => i.keep_open_months))::date) FROM public.stock_batches b JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
   WHERE b.tenant_id = p_tenant AND b.id = p_batch
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_keep_open_set(p_item uuid, p_months integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing','admin_pusat'], 'configuration', NULL);
  v_old integer;
BEGIN
  IF p_months NOT BETWEEN 1 AND 36 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: keep_open' USING ERRCODE = '22023';
  END IF;
  SELECT i.keep_open_months INTO v_old FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id = p_item FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_old IS DISTINCT FROM p_months THEN
    UPDATE public.stock_items SET keep_open_months = p_months, updated_by = a.staff_id, updated_at = clock_timestamp() WHERE tenant_id = a.tenant_id AND id = p_item;
    PERFORM public.audit_append('settings_change', 'stock_item', p_item, 'success', 'stock_keep_open_set');
  END IF;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_tester_close(p_tester uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
  t public.stock_testers;
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tester_reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO t FROM public.stock_testers x WHERE x.tenant_id = a.tenant_id AND x.id = p_tester AND x.branch_id = a.branch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: tester not found' USING ERRCODE = 'P0002';
  ELSIF t.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tester_closed' USING ERRCODE = '55000';
  END IF;
  UPDATE public.stock_testers SET closed_at = clock_timestamp(), closed_by = a.staff_id, closed_reason = btrim(p_reason) WHERE tenant_id = t.tenant_id AND id = t.id;
  PERFORM public.audit_append('settings_change', 'stock_sample', t.sample_id, 'success', 'stock_tester_closed');
END
$$;--> statement-breakpoint
-- A tester: a sample out of stock as any other (stock_sample_out judges the item, the batch and the person), opened now. `p_replaces`: the one it takes the place of.
CREATE FUNCTION public.stock_tester_out(p_key text, p_batch uuid, p_depot uuid, p_used_by uuid, p_note text, p_replaces uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
  v_sample uuid;
  v_today date := public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp());
  v_id uuid;
BEGIN
  IF p_replaces IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.stock_testers t JOIN public.stock_batches b ON b.tenant_id = t.tenant_id AND b.id = p_batch AND b.item_id = t.item_id WHERE t.tenant_id = a.tenant_id AND t.branch_id = a.branch_id AND t.id = p_replaces) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: tester not found' USING ERRCODE = 'P0002';
    END IF;
    PERFORM public.stock_tester_close(p_replaces, 'Diganti yang baru');
  END IF;
  v_sample := public.stock_sample_out(p_key, p_batch, p_depot, 1, p_used_by, p_note);
  INSERT INTO public.stock_testers (tenant_id, branch_id, sample_id, item_id, batch_id, opened_on, use_before, replaces, opened_by)
  SELECT s.tenant_id, s.branch_id, s.id, s.item_id, s.batch_id, v_today, public.stock_keep_until(s.tenant_id, s.batch_id, v_today), p_replaces, a.staff_id FROM public.stock_samples s WHERE s.tenant_id = a.tenant_id AND s.id = v_sample
  RETURNING id INTO v_id;
  RETURN v_id;
END
$$;--> statement-breakpoint
-- The testers that stand open; p_branch null: every branch this person may read.
CREATE FUNCTION public.stock_tester_list(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
BEGIN
  IF p_branch IS NOT NULL AND NOT public.stock_readable(a.tenant_id, p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'sample_id', t.sample_id, 'branch_id', t.branch_id, 'item_id', t.item_id, 'item', public.pharmacy_item_name(t.tenant_id, t.item_id), 'batch_no', b.batch_no, 'opened_on', t.opened_on,
           'use_before', t.use_before, 'days_left', t.use_before - public.stock_local_date(t.tenant_id, t.branch_id, clock_timestamp()), 'note', s.note, 'used_by', s.used_by) ORDER BY t.use_before, t.id)
    FROM public.stock_testers t JOIN public.stock_batches b ON b.tenant_id = t.tenant_id AND b.id = t.batch_id JOIN public.stock_samples s ON s.tenant_id = t.tenant_id AND s.id = t.sample_id
   WHERE t.tenant_id = a.tenant_id AND t.closed_at IS NULL AND (p_branch IS NULL OR t.branch_id = p_branch) AND public.stock_readable(t.tenant_id, t.branch_id)), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_keep_open_set(uuid, integer), public.stock_tester_close(uuid, text), public.stock_tester_out(text, uuid, uuid, uuid, text, uuid), public.stock_tester_list(uuid), public.stock_keep_until(uuid, uuid, date), public.stock_testers_guard() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_keep_open_set(uuid, integer), public.stock_tester_close(uuid, text), public.stock_tester_out(text, uuid, uuid, uuid, text, uuid), public.stock_tester_list(uuid) TO clinic_app;
