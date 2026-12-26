-- P03 (rulebook 26): testers and sachets leave stock with the reason "sampel", with the item and who used it, and stand in a monthly list. Never a medicine.
-- Expand-only. The value goes to waste_expense as other stock written off (provisional: the accountant decides the account and the tax on free goods).
CREATE TABLE "stock_samples" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"depot_id" uuid NOT NULL,
	"quantity" numeric NOT NULL,
	"used_by" uuid NOT NULL,
	"note" text,
	"command_key" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_as" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "stock_samples_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "stock_samples_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "stock_samples_check" CHECK ("stock_samples"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "stock_samples"."recorded_as" = 'pharmacist'
      and "stock_samples"."quantity" > 0 and scale("stock_samples"."quantity") <= 4 and ("stock_samples"."note" is null or length(btrim("stock_samples"."note")) between 3 and 300))
);
--> statement-breakpoint
ALTER TABLE "stock_samples" ADD CONSTRAINT "stock_samples_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_samples" ADD CONSTRAINT "stock_samples_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."stock_batches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_samples" ADD CONSTRAINT "stock_samples_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."stock_items"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_samples" ADD CONSTRAINT "stock_samples_depot_fk" FOREIGN KEY ("tenant_id","branch_id","depot_id") REFERENCES "public"."depots"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_samples" ADD CONSTRAINT "stock_samples_used_by_fk" FOREIGN KEY ("tenant_id","used_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_samples" ADD CONSTRAINT "stock_samples_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_samples_branch_idx" ON "stock_samples" USING btree ("tenant_id","branch_id","recorded_at");--> statement-breakpoint
ALTER TABLE public.stock_samples ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY stock_samples_read ON public.stock_samples FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','auditor','manager','pharmacist']) AND public.stock_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.stock_samples TO clinic_app;--> statement-breakpoint
CREATE POLICY stock_samples_operator_read ON public.stock_samples FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.stock_samples', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.stock_samples TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER stock_samples_no_truncate BEFORE TRUNCATE ON public.stock_samples FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_samples ENABLE ALWAYS TRIGGER stock_samples_no_truncate;--> statement-breakpoint
CREATE TRIGGER stock_samples_immutable BEFORE UPDATE OR DELETE ON public.stock_samples FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_samples ENABLE ALWAYS TRIGGER stock_samples_immutable;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.stock_samples', 'branch-scoped', 'inventory', '{owner,auditor,manager,pharmacist}', 'stock_sample_out (src/modules/inventory/samples)', 'the batch''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_samples', 'personal');--> statement-breakpoint

-- What may never be given as a sample: a medicine (ever prescribed, registered as one, on the special list), an injectable or costly item.
CREATE FUNCTION public.stock_item_no_sample(si public.stock_items) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT si.high_value OR si.toxin OR si.vial_size IS NOT NULL OR public.item_is_medicine(si.tenant_id, si.catalog_item_id)
      OR NOT EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = si.tenant_id AND ci.id = si.catalog_item_id AND ci.kind = 'product')
      OR EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = si.tenant_id AND d.stock_item_id = si.id AND d.prescription_item_id IS NOT NULL)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_item_no_sample(public.stock_items) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.stock_sample_staff(p_tenant uuid, p_branch uuid) RETURNS TABLE (id uuid, name text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT s.id, s.display_name FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
   WHERE s.tenant_id = p_tenant AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
     AND EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = p_branch)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_sample_staff(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.stock_sample_out(p_key text, p_batch uuid, p_depot uuid, p_quantity numeric, p_used_by uuid, p_note text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
  b public.stock_batches;
  si public.stock_items;
  v_note text := NULLIF(btrim(coalesce(p_note, '')), '');
  v_id uuid := public.uuid_generate_v7();
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_quantity IS NULL OR NOT (p_quantity > 0 AND p_quantity <= 1000 AND scale(p_quantity) <= 4) OR v_note IS NOT NULL AND length(v_note) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: sample' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF NOT FOUND OR b.branch_id <> a.branch_id OR NOT EXISTS (SELECT 1 FROM public.depots x WHERE x.tenant_id = b.tenant_id AND x.branch_id = b.branch_id AND x.id = p_depot) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.stock_sample_staff(b.tenant_id, b.branch_id) s WHERE s.id = p_used_by) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO si FROM public.stock_items x WHERE x.tenant_id = b.tenant_id AND x.id = b.item_id;
  IF public.stock_item_no_sample(si) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: sample_not_allowed' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.batch_holdings h WHERE h.tenant_id = b.tenant_id AND h.depot_id = p_depot AND h.batch_id = b.id FOR UPDATE;
  PERFORM public.stock_assert_fit_depot(b.tenant_id, b.id, p_depot, p_quantity);
  BEGIN
    INSERT INTO public.stock_samples (id, tenant_id, branch_id, item_id, batch_id, depot_id, quantity, used_by, note, command_key, recorded_by, recorded_as)
    VALUES (v_id, b.tenant_id, b.branch_id, b.item_id, b.id, p_depot, p_quantity, p_used_by, v_note, p_key, a.staff_id, a.role);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a sample with this key exists' USING ERRCODE = '23505';
  END;
  PERFORM public.stock_move_depot(b.tenant_id, b.id, p_depot, 'waste', -p_quantity, 'Sampel', 'stock_sample', v_id, a.staff_id, a.role, NULL);
  PERFORM public.audit_append('settings_change', 'stock_sample', v_id, 'success', 'stock_sampled');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (b.branch_id, 'StockSampled', 'stock_sample', v_id, jsonb_build_object('sample_id', v_id));
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_sample_out(text, uuid, uuid, numeric, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_sample_out(text, uuid, uuid, numeric, uuid, text) TO clinic_app;--> statement-breakpoint
-- One branch, one month (its own calendar): the samples, and for the pharmacist what can be given now.
CREATE FUNCTION public.stock_sample_list(p_branch uuid, p_month date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  b public.branches;
  v_from date;
  v_now date;
BEGIN
  IF a.role NOT IN ('owner','auditor','manager','pharmacist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read samples' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = CASE WHEN a.role IN ('manager','pharmacist') THEN coalesce(p_branch, a.branch_id) ELSE p_branch END;
  IF b.id IS NULL OR NOT public.stock_readable(a.tenant_id, b.id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  v_now := public.stock_local_date(b.tenant_id, b.id, clock_timestamp());
  v_from := date_trunc('month', coalesce(p_month, v_now))::date;
  RETURN jsonb_build_object('branch', jsonb_build_object('id', b.id, 'name', b.name), 'role', a.role, 'month', v_from, 'today', v_now,
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'at', s.recorded_at, 'item', public.pharmacy_item_name(s.tenant_id, s.item_id), 'batch_no', sb.batch_no,
                                'quantity', s.quantity, 'note', s.note,
                                'used_by', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = s.tenant_id AND x.id = s.used_by),
                                'recorded_by', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = s.tenant_id AND x.id = s.recorded_by)) ORDER BY s.recorded_at DESC, s.id DESC)
                        FROM public.stock_samples s JOIN public.stock_batches sb ON sb.tenant_id = s.tenant_id AND sb.id = s.batch_id
                       WHERE s.tenant_id = b.tenant_id AND s.branch_id = b.id
                         AND s.recorded_at >= v_from::timestamp AT TIME ZONE b.timezone AND s.recorded_at < (v_from + interval '1 month') AT TIME ZONE b.timezone), '[]'::jsonb),
    'options', CASE WHEN a.role = 'pharmacist' THEN jsonb_build_object(
      'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id', sb.id, 'depot_id', h.depot_id, 'depot', dp.name, 'item', public.pharmacy_item_name(sb.tenant_id, sb.item_id), 'batch_no', sb.batch_no,
                                              'expiry', sb.expiry, 'held', h.quantity) ORDER BY sb.item_id, sb.expiry, sb.id, h.depot_id)
                             FROM public.batch_holdings h JOIN public.stock_batches sb ON sb.tenant_id = h.tenant_id AND sb.id = h.batch_id
                             JOIN public.stock_items si ON si.tenant_id = sb.tenant_id AND si.id = sb.item_id AND si.active
                             JOIN public.depots dp ON dp.tenant_id = h.tenant_id AND dp.id = h.depot_id
                            WHERE h.tenant_id = b.tenant_id AND h.branch_id = b.id AND h.quantity > 0 AND public.stock_unfit_reason(sb) IS NULL AND NOT public.stock_item_no_sample(si)), '[]'::jsonb),
      'staff', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) ORDER BY x.name, x.id) FROM public.stock_sample_staff(b.tenant_id, b.id) x), '[]'::jsonb)) END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_sample_list(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_sample_list(uuid, date) TO clinic_app;--> statement-breakpoint
UPDATE public.event_consumers SET event_types = (SELECT array_agg(DISTINCT x) FROM unnest(event_types || ARRAY['StockSampled']) AS x) WHERE name = 'ledger.posting';
