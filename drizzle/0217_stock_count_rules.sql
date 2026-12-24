-- 0217_stock_count_rules: b-stock-1
-- Counting, marks, expiry, opened vials and opening stock (P16; STOCK-07, 08, 10 to 13, 18, 19, 27, 30). All limits here are provisional and
-- are listed in FUTURE-CHANGES; they act from this migration on, and finished counts, disposals and alerts keep the result they had.
--   1. A blind count keeps the system quantity from whoever counted until the approver has decided (stock_count_get).
--   2. A reason per line that differs, an extra batch in a count for found stock, and the monthly limit (stock_count_submit).
--   3. Marks 'toksin' and 'nilai tinggi' with a reason to remove them; the purchase unit and content per pack of an item.
--   4. Expiry warning 90 to 180 days in three steps; one message at zero; the manager when no pharmacist is there.
--   5. Opening stock: 30 days per branch and until the first other movement of a product.
--   6. A single-patient vial, cold materials that come back, and the papers of a disposal.
-- Replaced from their newest body (fn-history), the same signature, definer, search_path and grants: see the claims of b-stock-1.
ALTER TABLE "stock_items" ADD COLUMN "purchase_unit" text;--> statement-breakpoint
ALTER TABLE "stock_items" ADD COLUMN "pack_size" numeric;--> statement-breakpoint
ALTER TABLE "stock_items" ADD COLUMN "toxin" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_items" ADD COLUMN "patient_use" text;--> statement-breakpoint
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_pack_check" CHECK ((("stock_items"."purchase_unit" is null) = ("stock_items"."pack_size" is null))
      and ("stock_items"."purchase_unit" is null or "stock_items"."purchase_unit" ~ '^[a-zA-Z][a-zA-Z0-9.]{0,11}$')
      and ("stock_items"."pack_size" is null or "stock_items"."pack_size" between 0.0001 and 1000000 and scale("stock_items"."pack_size") <= 4));--> statement-breakpoint
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_patient_use_check" CHECK ("stock_items"."patient_use" is null or "stock_items"."patient_use" in ('one','many','tool'));--> statement-breakpoint
ALTER TABLE "stock_counts" ADD COLUMN "wait_codes" text[];--> statement-breakpoint
ALTER TABLE "stock_count_lines" ADD COLUMN "counted_by" uuid;--> statement-breakpoint
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_by_fk" FOREIGN KEY ("tenant_id","counted_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_returns" ADD COLUMN "cold_confirmed" boolean;--> statement-breakpoint
-- ── Append-only histories (read only through the definers below) ────────────────────────────────────────────────
CREATE TABLE "stock_item_marks" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"mark" text NOT NULL,
	"active" boolean NOT NULL,
	"reason" text,
	"by" uuid NOT NULL,
	"as" text NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "stock_item_marks_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "stock_item_marks_check" CHECK ("stock_item_marks"."mark" in ('toxin','high_value') and ("stock_item_marks"."active" or "stock_item_marks"."reason" is not null)
      and ("stock_item_marks"."reason" is null or length(btrim("stock_item_marks"."reason")) between 3 and 300))
);--> statement-breakpoint
ALTER TABLE "stock_item_marks" ADD CONSTRAINT "stock_item_marks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_item_marks" ADD CONSTRAINT "stock_item_marks_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."stock_items"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_item_marks" ADD CONSTRAINT "stock_item_marks_by_fk" FOREIGN KEY ("tenant_id","by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_item_marks_item_idx" ON "stock_item_marks" USING btree ("tenant_id","item_id","at");--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.stock_item_marks', 'tenant-shared', 'inventory', '{}', 'stock_item_save (src/modules/inventory)', 'none (an item belongs to the clinic)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_item_marks', 'never');--> statement-breakpoint
ALTER TABLE public.stock_item_marks ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER stock_item_marks_immutable BEFORE UPDATE OR DELETE ON public.stock_item_marks FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_item_marks ENABLE ALWAYS TRIGGER stock_item_marks_immutable;--> statement-breakpoint
CREATE TRIGGER stock_item_marks_no_truncate BEFORE TRUNCATE ON public.stock_item_marks FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_item_marks ENABLE ALWAYS TRIGGER stock_item_marks_no_truncate;--> statement-breakpoint
CREATE TABLE "stock_count_line_notes" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"count_id" uuid NOT NULL,
	"line_id" uuid NOT NULL,
	"note" text NOT NULL,
	"by" uuid NOT NULL,
	"as" text NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "stock_count_line_notes_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "stock_count_line_notes_check" CHECK (length(btrim("stock_count_line_notes"."note")) between 3 and 300)
);--> statement-breakpoint
ALTER TABLE "stock_count_line_notes" ADD CONSTRAINT "stock_count_line_notes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_line_notes" ADD CONSTRAINT "stock_count_line_notes_count_fk" FOREIGN KEY ("tenant_id","branch_id","count_id") REFERENCES "public"."stock_counts"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_line_notes" ADD CONSTRAINT "stock_count_line_notes_line_fk" FOREIGN KEY ("tenant_id","line_id") REFERENCES "public"."stock_count_lines"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_line_notes" ADD CONSTRAINT "stock_count_line_notes_by_fk" FOREIGN KEY ("tenant_id","by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_count_line_notes_line_idx" ON "stock_count_line_notes" USING btree ("tenant_id","line_id","at");--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.stock_count_line_notes', 'tenant-shared', 'inventory', '{}', 'stock_count_line_note, stock_count_add_batch (src/modules/inventory/counts)', 'the branch of the count');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_count_line_notes', 'never');--> statement-breakpoint
ALTER TABLE public.stock_count_line_notes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER stock_count_line_notes_immutable BEFORE UPDATE OR DELETE ON public.stock_count_line_notes FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_count_line_notes ENABLE ALWAYS TRIGGER stock_count_line_notes_immutable;--> statement-breakpoint
CREATE TRIGGER stock_count_line_notes_no_truncate BEFORE TRUNCATE ON public.stock_count_line_notes FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_count_line_notes ENABLE ALWAYS TRIGGER stock_count_line_notes_no_truncate;--> statement-breakpoint
CREATE TABLE "stock_disposal_papers" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"disposal_id" uuid NOT NULL,
	"packaging_destroyed" boolean NOT NULL,
	"handler_name" text,
	"handover_no" text,
	"by" uuid NOT NULL,
	"as" text NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "stock_disposal_papers_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "stock_disposal_papers_check" CHECK ((("stock_disposal_papers"."handler_name" is null) = ("stock_disposal_papers"."handover_no" is null))
      and ("stock_disposal_papers"."handler_name" is null or length(btrim("stock_disposal_papers"."handler_name")) between 2 and 120)
      and ("stock_disposal_papers"."handover_no" is null or length(btrim("stock_disposal_papers"."handover_no")) between 1 and 60))
);--> statement-breakpoint
ALTER TABLE "stock_disposal_papers" ADD CONSTRAINT "stock_disposal_papers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_disposal_papers" ADD CONSTRAINT "stock_disposal_papers_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_disposal_papers" ADD CONSTRAINT "stock_disposal_papers_disposal_fk" FOREIGN KEY ("tenant_id","disposal_id") REFERENCES "public"."stock_disposals"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_disposal_papers" ADD CONSTRAINT "stock_disposal_papers_by_fk" FOREIGN KEY ("tenant_id","by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_disposal_papers_idx" ON "stock_disposal_papers" USING btree ("tenant_id","disposal_id","at");--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.stock_disposal_papers', 'tenant-shared', 'inventory', '{}', 'stock_disposal_paper_save (src/modules/inventory/papers)', 'the branch of the disposal');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_disposal_papers', 'never');--> statement-breakpoint
ALTER TABLE public.stock_disposal_papers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER stock_disposal_papers_immutable BEFORE UPDATE OR DELETE ON public.stock_disposal_papers FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_disposal_papers ENABLE ALWAYS TRIGGER stock_disposal_papers_immutable;--> statement-breakpoint
CREATE TRIGGER stock_disposal_papers_no_truncate BEFORE TRUNCATE ON public.stock_disposal_papers FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_disposal_papers ENABLE ALWAYS TRIGGER stock_disposal_papers_no_truncate;--> statement-breakpoint
CREATE TABLE "material_vial_reasons" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"vial_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"by" uuid NOT NULL,
	"as" text NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "material_vial_reasons_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "material_vial_reasons_check" CHECK (length(btrim("material_vial_reasons"."reason")) between 3 and 500 and "material_vial_reasons"."as" = 'doctor')
);--> statement-breakpoint
ALTER TABLE "material_vial_reasons" ADD CONSTRAINT "material_vial_reasons_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_vial_reasons" ADD CONSTRAINT "material_vial_reasons_request_fk" FOREIGN KEY ("tenant_id","branch_id","request_id") REFERENCES "public"."material_requests"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_vial_reasons" ADD CONSTRAINT "material_vial_reasons_vial_fk" FOREIGN KEY ("tenant_id","vial_id") REFERENCES "public"."opened_vials"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "material_vial_reasons" ADD CONSTRAINT "material_vial_reasons_by_fk" FOREIGN KEY ("tenant_id","by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "material_vial_reasons_idx" ON "material_vial_reasons" USING btree ("tenant_id","request_id","vial_id");--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.material_vial_reasons', 'tenant-shared', 'inventory', '{}', 'material_vial_reason (src/modules/inventory/vials)', 'the branch of the request');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.material_vial_reasons', 'never');--> statement-breakpoint
ALTER TABLE public.material_vial_reasons ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER material_vial_reasons_immutable BEFORE UPDATE OR DELETE ON public.material_vial_reasons FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.material_vial_reasons ENABLE ALWAYS TRIGGER material_vial_reasons_immutable;--> statement-breakpoint
CREATE TRIGGER material_vial_reasons_no_truncate BEFORE TRUNCATE ON public.material_vial_reasons FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.material_vial_reasons ENABLE ALWAYS TRIGGER material_vial_reasons_no_truncate;--> statement-breakpoint
-- ── 3. Item marks and packs ─────────────────────────────────────────────────────────────────────────────────────
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('stock_mark_removed', 'Tanda toksin atau nilai tinggi dilepas dari barang', '{manager}', '{stock_item}', false),
  ('stock_empty', 'Stok habis', '{pharmacist,purchasing}', '{stock_alert}', false);--> statement-breakpoint
-- STOCK-10: low stock goes to the pharmacist and purchasing; the manager gets it only on a day without a pharmacist (the scan below).
UPDATE public.notification_types SET recipient_roles = '{pharmacist,purchasing}' WHERE key = 'stock_low';--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_item_save(p_item uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing','admin_pusat'], 'configuration', NULL);
  i public.stock_items;
  v_cat uuid;
  v_id uuid;
  v_vial numeric;
  v_hours integer;
  v_pack numeric;
  v_toxin boolean;
  v_high boolean;
  v_why text := NULLIF(btrim(p ->> 'mark_reason'), '');
  v_m record;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: item' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_vial := NULLIF(p ->> 'vial_size', '')::numeric;
    v_hours := NULLIF(p ->> 'opened_use_hours', '')::integer;
    v_pack := NULLIF(p ->> 'pack_size', '')::numeric;
    v_toxin := (p ->> 'toxin')::boolean;
    v_high := (p ->> 'high_value')::boolean;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: vial' USING ERRCODE = '22023';
  END;
  IF p_item IS NULL THEN
    v_cat := NULLIF(p ->> 'catalog_item_id', '')::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = a.tenant_id AND ci.id = v_cat AND ci.kind IN ('material','product')
                     AND EXISTS (SELECT 1 FROM public.catalog_versions cv WHERE cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active')) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: catalog item not found' USING ERRCODE = 'P0002';
    END IF;
    BEGIN
      INSERT INTO public.stock_items (tenant_id, catalog_item_id, unit, vial_size, opened_use_hours, storage, registration_no, high_value, active, created_by, updated_by,
                                      purchase_unit, pack_size, toxin, patient_use)
      VALUES (a.tenant_id, v_cat, btrim(p ->> 'unit'), v_vial, v_hours, coalesce(p ->> 'storage', 'ruang'), NULLIF(btrim(p ->> 'registration_no'), ''),
              coalesce(v_high, false), coalesce((p ->> 'active')::boolean, true), a.staff_id, a.staff_id,
              NULLIF(btrim(p ->> 'purchase_unit'), ''), v_pack, coalesce(v_toxin, false), NULLIF(p ->> 'patient_use', ''))
      RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: the catalog item already has a stock item' USING ERRCODE = '23505';
              WHEN check_violation OR not_null_violation OR invalid_text_representation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: item' USING ERRCODE = '22023';
    END;
    PERFORM public.audit_append('settings_change', 'stock_item', v_id, 'success', 'stock_item_created');
  ELSE
    SELECT * INTO i FROM public.stock_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
    END IF;
    -- 0217: a key the caller does not send keeps its value. A mark is only removed with a reason (STOCK-12).
    v_toxin := coalesce(v_toxin, i.toxin);
    v_high := coalesce(v_high, i.high_value);
    IF (i.toxin AND NOT v_toxin OR i.high_value AND NOT v_high) AND length(coalesce(v_why, '')) NOT BETWEEN 3 AND 300 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: mark_reason' USING ERRCODE = '22023';
    END IF;
    BEGIN
      UPDATE public.stock_items SET unit = btrim(p ->> 'unit'), vial_size = v_vial, opened_use_hours = v_hours, storage = coalesce(p ->> 'storage', 'ruang'),
             registration_no = NULLIF(btrim(p ->> 'registration_no'), ''), high_value = v_high, toxin = v_toxin,
             purchase_unit = CASE WHEN p ? 'purchase_unit' THEN NULLIF(btrim(p ->> 'purchase_unit'), '') ELSE i.purchase_unit END,
             pack_size = CASE WHEN p ? 'pack_size' THEN v_pack ELSE i.pack_size END,
             patient_use = CASE WHEN p ? 'patient_use' THEN NULLIF(p ->> 'patient_use', '') ELSE i.patient_use END,
             active = coalesce((p ->> 'active')::boolean, true), updated_by = a.staff_id, updated_at = clock_timestamp()
       WHERE tenant_id = i.tenant_id AND id = i.id;
    EXCEPTION WHEN check_violation OR not_null_violation OR invalid_text_representation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: item' USING ERRCODE = '22023';
    END;
    v_id := i.id;
    PERFORM public.audit_append('settings_change', 'stock_item', v_id, 'success', 'stock_item_updated');
  END IF;
  -- 0217 (STOCK-12): the history of the two marks; a removal is told to the manager of every branch (an item belongs to the clinic).
  FOR v_m IN SELECT x.mark, x.now_on FROM (VALUES ('toxin', coalesce(i.toxin, false), coalesce(v_toxin, false)), ('high_value', coalesce(i.high_value, false), coalesce(v_high, false))) x(mark, was_on, now_on)
              WHERE x.was_on <> x.now_on LOOP
    INSERT INTO public.stock_item_marks (tenant_id, item_id, mark, active, reason, by, "as")
    VALUES (a.tenant_id, v_id, v_m.mark, v_m.now_on, v_why, a.staff_id, a.role);
    IF NOT v_m.now_on THEN
      PERFORM public.audit_append('settings_change', 'stock_item', v_id, 'success', 'stock_mark_removed');
      INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
      SELECT a.tenant_id, 'stock_mark_removed', 'manager', b.id, 'stock_item', v_id FROM public.branches b WHERE b.tenant_id = a.tenant_id;
    END IF;
  END LOOP;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_item_save(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_item_save(uuid, jsonb) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_item_get(p_item uuid, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
  i public.stock_items;
  lb record;
  v_next uuid;
BEGIN
  SELECT * INTO i FROM public.stock_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  lb := public.stock_item_label(i.tenant_id, i.catalog_item_id);
  BEGIN
    SELECT f.batch_id INTO v_next FROM public.stock_fefo(a.tenant_id, v_branch, i.id, 0.0001) f LIMIT 1;
  EXCEPTION WHEN SQLSTATE 'P0422' THEN
    v_next := NULL;
  END;
  RETURN jsonb_build_object('id', i.id, 'catalog_item_id', i.catalog_item_id, 'code', lb.code, 'name', lb.name, 'kind', lb.kind, 'unit', i.unit,
    'vial_size', i.vial_size, 'opened_use_hours', i.opened_use_hours, 'storage', i.storage, 'registration_no', i.registration_no,
    'high_value', i.high_value, 'active', i.active, 'toxin', i.toxin, 'patient_use', i.patient_use, 'purchase_unit', i.purchase_unit, 'pack_size', i.pack_size,
    'marks', coalesce((SELECT jsonb_agg(jsonb_build_object('mark', m.mark, 'active', m.active, 'reason', m.reason, 'at', m.at,
                                'by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = m.tenant_id AND s.id = m.by)) ORDER BY m.at DESC, m.id DESC)
                         FROM (SELECT * FROM public.stock_item_marks x WHERE x.tenant_id = i.tenant_id AND x.item_id = i.id ORDER BY x.at DESC, x.id DESC LIMIT 10) m), '[]'::jsonb), 'branch_id', v_branch, 'next_batch_id', v_next,
    'level', (SELECT jsonb_build_object('min_qty', l.min_qty, 'target_qty', l.target_qty) FROM public.stock_levels l
               WHERE l.tenant_id = i.tenant_id AND l.branch_id = v_branch AND l.item_id = i.id),
    'batches', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', b.id, 'batch_no', b.batch_no, 'expiry', b.expiry, 'quantity', b.quantity, 'state', b.state,
               'hold_reason', b.hold_reason, 'received_at', b.received_at, 'unfit', public.stock_unfit_reason(b), 'fit_quantity', public.stock_fit_qty(b),
               'vial', (SELECT jsonb_build_object('id', v.id, 'remaining', v.remaining, 'opened_at', v.opened_at, 'use_by', v.use_by,
                                                  'lapsed', public.stock_vial_unfit(v) IS NOT NULL)
                          FROM public.opened_vials v WHERE v.tenant_id = b.tenant_id AND v.batch_id = b.id AND v.state = 'open' ORDER BY v.use_by, v.id LIMIT 1),
               'vials', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'depot_id', v.depot_id, 'remaining', v.remaining, 'opened_at', v.opened_at,
                                                    'use_by', v.use_by, 'lapsed', public.stock_vial_unfit(v) IS NOT NULL) ORDER BY v.use_by, v.id)
                                  FROM public.opened_vials v WHERE v.tenant_id = b.tenant_id AND v.batch_id = b.id AND v.state = 'open'), '[]'::jsonb),
               'holdings', coalesce((SELECT jsonb_agg(jsonb_build_object('depot_id', h.depot_id, 'quantity', h.quantity) ORDER BY h.depot_id)
                                     FROM public.batch_holdings h WHERE h.tenant_id = b.tenant_id AND h.batch_id = b.id AND h.quantity > 0), '[]'::jsonb))
             ORDER BY b.expiry, b.received_at, b.id)
        FROM public.stock_batches b WHERE b.tenant_id = i.tenant_id AND b.branch_id = v_branch AND b.item_id = i.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_item_get(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_item_get(uuid, uuid) TO clinic_app;--> statement-breakpoint
-- ── 4. Expiry warning and alerts ────────────────────────────────────────────────────────────────────────────────
-- STOCK-08: 90 to 180 days, default 180. A saved value below 90 stays in its history and counts as 90.
UPDATE public.setting_defs
   SET spec = '{"t":"obj","f":[{"k":"nilai_tinggi","l":"Hitung item nilai tinggi","s":{"t":"enum","of":[{"v":"harian","l":"Harian"},{"v":"mingguan","l":"Mingguan"},{"v":"bulanan","l":"Bulanan"}]}},{"k":"lainnya","l":"Hitung item lain","s":{"t":"enum","of":[{"v":"harian","l":"Harian"},{"v":"mingguan","l":"Mingguan"},{"v":"bulanan","l":"Bulanan"}]}},{"k":"kedaluwarsa","l":"Peringatan hampir kedaluwarsa","s":{"t":"int","min":90,"max":180,"unit":"hari"}}]}'::jsonb,
       default_value = '{"nilai_tinggi":"mingguan","lainnya":"bulanan","kedaluwarsa":180}'::jsonb
 WHERE key = 'SET-27';--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_expiry_days(p_tenant uuid, p_branch uuid, p_at timestamptz) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT greatest(90, coalesce((coalesce(
    (SELECT v.value FROM public.setting_versions v
      WHERE v.tenant_id = p_tenant AND v.key = 'SET-27' AND v.state = 'active' AND v.branch_id = p_branch AND v.effective_from <= p_at
      ORDER BY v.effective_from DESC, v.id DESC LIMIT 1),
    public.followup_setting(p_tenant, 'SET-27', p_at)) ->> 'kedaluwarsa')::integer, 180))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_expiry_days(uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_context() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
BEGIN
  RETURN jsonb_build_object('role', a.role, 'active_branch_id', a.branch_id,
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id) FROM public.branches b
                           WHERE b.tenant_id = a.tenant_id AND (a.role NOT IN ('manager','pharmacist') OR b.id = a.branch_id)), '[]'::jsonb),
    'can_edit_items', a.role IN ('pharmacist','purchasing','admin_pusat'),
    'can_receive', a.role IN ('pharmacist','purchasing'),
    'can_hold', a.role = 'pharmacist', 'can_open_vial', a.role = 'pharmacist',
    'can_set_levels', a.role IN ('pharmacist','purchasing'),
    'can_count', a.role IN ('pharmacist','manager'),
    'near_expiry_days', public.stock_expiry_days(a.tenant_id, a.branch_id, clock_timestamp()),
    -- 0217 (STOCK-08): the saved value when it is below the lowest allowed one, so the page says that it was raised.
    'near_expiry_raised_from', (SELECT x.d FROM (SELECT (public.setting_value_at('SET-27', a.branch_id, clock_timestamp()) ->> 'kedaluwarsa')::integer AS d) x WHERE x.d < 90));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_context() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_context() TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_item_list(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
  v_days integer := public.stock_expiry_days(a.tenant_id, v_branch, clock_timestamp());
  v_today date := public.stock_local_date(a.tenant_id, v_branch, clock_timestamp());
BEGIN
  RETURN coalesce((
    SELECT jsonb_agg(x.j ORDER BY x.j ->> 'name', x.j ->> 'id') FROM (
      SELECT jsonb_build_object('id', i.id, 'code', lb.code, 'name', lb.name, 'kind', lb.kind, 'unit', i.unit, 'vial_size', i.vial_size,
               'opened_use_hours', i.opened_use_hours, 'storage', i.storage, 'high_value', i.high_value, 'active', i.active, 'toxin', i.toxin, 'purchase_unit', i.purchase_unit, 'pack_size', i.pack_size,
               'quantity', coalesce(q.total, 0), 'fit_quantity', coalesce(q.fit, 0), 'near_expiry', coalesce(q.near, 0), 'unfit', coalesce(q.unfit, 0),
               'min_qty', l.min_qty, 'target_qty', l.target_qty, 'low', l.min_qty IS NOT NULL AND coalesce(q.fit, 0) < l.min_qty) AS j
        FROM public.stock_items i
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
        LEFT JOIN public.stock_levels l ON l.tenant_id = i.tenant_id AND l.branch_id = v_branch AND l.item_id = i.id
        LEFT JOIN LATERAL (
          SELECT sum(b.quantity) AS total, sum(public.stock_fit_qty(b)) AS fit,
                 count(*) FILTER (WHERE b.quantity > 0 AND public.stock_unfit_reason(b) IS NULL AND b.expiry <= v_today + v_days) AS near,
                 count(*) FILTER (WHERE b.quantity > 0 AND public.stock_unfit_reason(b) IS NOT NULL) AS unfit
            FROM public.stock_batches b WHERE b.tenant_id = i.tenant_id AND b.branch_id = v_branch AND b.item_id = i.id) q ON true
       WHERE i.tenant_id = a.tenant_id) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_item_list(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_item_list(uuid) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_batch_watch(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
  v_days integer := public.stock_expiry_days(a.tenant_id, v_branch, clock_timestamp());
  v_today date := public.stock_local_date(a.tenant_id, v_branch, clock_timestamp());
BEGIN
  RETURN jsonb_build_object('near_expiry_days', v_days, 'today', v_today,
    'batches', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', b.id, 'item_id', b.item_id, 'name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry,
               'quantity', b.quantity, 'state', b.state, 'hold_reason', b.hold_reason, 'unfit', public.stock_unfit_reason(b),
               'days_left', b.expiry - v_today) ORDER BY b.expiry, b.id)
        FROM public.stock_batches b JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE b.tenant_id = a.tenant_id AND b.branch_id = v_branch AND b.quantity > 0
         AND (b.state <> 'active' OR b.expiry <= v_today + v_days)), '[]'::jsonb),
    'vials', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', v.id, 'batch_id', b.id, 'item_id', b.item_id, 'name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no,
               'remaining', v.remaining, 'opened_at', v.opened_at, 'use_by', v.use_by, 'lapsed', public.stock_vial_unfit(v) IS NOT NULL) ORDER BY v.use_by, v.id)
        FROM public.opened_vials v JOIN public.stock_batches b ON b.tenant_id = v.tenant_id AND b.id = v.batch_id
        JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = v_branch AND v.state = 'open'), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_batch_watch(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_batch_watch(uuid) TO clinic_app;--> statement-breakpoint
ALTER TABLE "stock_alerts" DROP CONSTRAINT "stock_alerts_kind_check";--> statement-breakpoint
ALTER TABLE "stock_alerts" ADD CONSTRAINT "stock_alerts_kind_check" CHECK (case "stock_alerts"."kind"
        when 'low' then "stock_alerts"."threshold_qty" is not null and num_nonnulls("stock_alerts"."batch_id", "stock_alerts"."vial_id", "stock_alerts"."threshold_days") = 0
        when 'empty' then "stock_alerts"."threshold_qty" is not null and num_nonnulls("stock_alerts"."batch_id", "stock_alerts"."vial_id", "stock_alerts"."threshold_days") = 0
        when 'near_expiry' then num_nonnulls("stock_alerts"."batch_id", "stock_alerts"."threshold_days") = 2 and num_nonnulls("stock_alerts"."vial_id", "stock_alerts"."threshold_qty", "stock_alerts"."resolved_at") = 0
        when 'vial_lapsed' then num_nonnulls("stock_alerts"."batch_id", "stock_alerts"."vial_id") = 2 and num_nonnulls("stock_alerts"."threshold_qty", "stock_alerts"."threshold_days", "stock_alerts"."resolved_at") = 0
        else false end);--> statement-breakpoint
CREATE UNIQUE INDEX "stock_alerts_empty_open" ON "stock_alerts" USING btree ("tenant_id","branch_id","item_id") WHERE kind = 'empty' and resolved_at is null;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_alert_facts(p_tenant uuid, p_at timestamptz)
RETURNS TABLE (kind text, branch_id uuid, item_id uuid, batch_id uuid, vial_id uuid, threshold_qty numeric, threshold_days integer, quantity numeric)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'low', l.branch_id, l.item_id, NULL::uuid, NULL::uuid, l.min_qty, NULL::integer, f.fit
    FROM public.stock_levels l JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id AND i.active
    CROSS JOIN LATERAL (SELECT coalesce(sum(public.stock_fit_qty(b, p_at)), 0) AS fit FROM public.stock_batches b
                         WHERE b.tenant_id = l.tenant_id AND b.branch_id = l.branch_id AND b.item_id = l.item_id) f
   WHERE l.tenant_id = p_tenant AND l.min_qty IS NOT NULL AND f.fit < l.min_qty
  UNION ALL
  -- 0217 (STOCK-08): the step the batch is in: the chosen limit, 90 days, 30 days.
  SELECT 'near_expiry', b.branch_id, b.item_id, b.id, NULL, NULL, CASE WHEN b.expiry <= d.today + 30 THEN 30 WHEN b.expiry <= d.today + 90 THEN 90 ELSE d.days END, b.quantity
    FROM (SELECT br.id, public.stock_expiry_days(p_tenant, br.id, p_at) AS days, public.stock_local_date(p_tenant, br.id, p_at) AS today
            FROM public.branches br WHERE br.tenant_id = p_tenant) d
    JOIN public.stock_batches b ON b.tenant_id = p_tenant AND b.branch_id = d.id
   WHERE b.quantity > 0 AND b.state = 'active' AND b.expiry <= d.today + d.days
  UNION ALL
  SELECT 'vial_lapsed', v.branch_id, b.item_id, v.batch_id, v.id, NULL, NULL, v.remaining
    FROM public.opened_vials v JOIN public.stock_batches b ON b.tenant_id = v.tenant_id AND b.id = v.batch_id
   WHERE v.tenant_id = p_tenant AND v.state = 'open' AND v.remaining > 0 AND v.use_by <= p_at
     AND NOT EXISTS (SELECT 1 FROM public.stock_disposals x WHERE x.tenant_id = v.tenant_id AND x.vial_id = v.id AND x.state = 'pending_approval')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_alert_facts(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- STOCK-10: whether the branch has an active pharmacist that day.
-- lazy: active member with the role at the branch and not on leave that day; the roster of pharmacists is not read (many clinics keep none).
CREATE FUNCTION public.stock_pharmacist_there(p_tenant uuid, p_branch uuid, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.staff_branches sb JOIN public.staff s ON s.tenant_id = sb.tenant_id AND s.id = sb.staff_id
                   JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                  WHERE sb.tenant_id = p_tenant AND sb.branch_id = p_branch AND sb.role = 'pharmacist'
                    AND m.effective_from <= p_at AND (m.effective_to IS NULL OR m.effective_to > p_at)
                    AND NOT EXISTS (SELECT 1 FROM public.staff_leave l WHERE l.tenant_id = sb.tenant_id AND l.staff_id = sb.staff_id AND l.cancelled_at IS NULL
                                      AND public.stock_local_date(p_tenant, p_branch, p_at) BETWEEN l.from_date AND l.to_date))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_pharmacist_there(uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_alert_scan_tenant(p_tenant uuid, p_at timestamptz DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_at timestamptz;
  v_sent integer := 0;
  f record;
  v_id uuid;
  v_low uuid;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'stock_alert_scan_tenant runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenants_registry r WHERE r.id = p_tenant AND r.lifecycle_state IN ('onboarding','live','suspended')) THEN
    RETURN 0;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  v_at := coalesce(p_at, clock_timestamp()); -- after the lock: a scan that waited sees the stock of now
  UPDATE public.stock_alerts x SET resolved_at = v_at
   WHERE x.tenant_id = p_tenant AND x.kind = 'low' AND x.resolved_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.stock_alert_facts(p_tenant, v_at) l WHERE l.kind = 'low' AND l.branch_id = x.branch_id AND l.item_id = x.item_id);
  UPDATE public.stock_alerts x SET resolved_at = v_at
   WHERE x.tenant_id = p_tenant AND x.kind = 'empty' AND x.resolved_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.stock_alert_facts(p_tenant, v_at) l WHERE l.kind = 'low' AND l.branch_id = x.branch_id AND l.item_id = x.item_id AND l.quantity = 0);
  FOR f IN SELECT * FROM public.stock_alert_facts(p_tenant, v_at) x ORDER BY x.kind, x.branch_id, x.item_id, x.batch_id, x.vial_id LOOP
    CONTINUE WHEN f.kind = 'near_expiry' AND EXISTS (
      SELECT 1 FROM public.stock_alerts o WHERE o.tenant_id = p_tenant AND o.kind = 'near_expiry' AND o.batch_id = f.batch_id AND o.threshold_days <= f.threshold_days);
    v_id := NULL;
    INSERT INTO public.stock_alerts (tenant_id, branch_id, kind, item_id, batch_id, vial_id, threshold_qty, threshold_days, alerted_at)
    VALUES (p_tenant, f.branch_id, f.kind, f.item_id, f.batch_id, f.vial_id, f.threshold_qty, f.threshold_days, v_at)
    ON CONFLICT DO NOTHING RETURNING id INTO v_id;
    v_low := v_id;
    IF f.kind = 'low' AND f.quantity = 0 THEN
      -- 0217 (STOCK-10): one more message at zero; an item first seen at zero gets this one instead of the low one, not both.
      v_id := NULL;
      INSERT INTO public.stock_alerts (tenant_id, branch_id, kind, item_id, threshold_qty, alerted_at)
      VALUES (p_tenant, f.branch_id, 'empty', f.item_id, f.threshold_qty, v_at)
      ON CONFLICT DO NOTHING RETURNING id INTO v_id;
      f.kind := CASE WHEN v_id IS NULL THEN 'low' ELSE 'empty' END;
      v_id := coalesce(v_id, v_low);
    END IF;
    CONTINUE WHEN v_id IS NULL;
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
    SELECT p_tenant, t.key, r.role, f.branch_id, 'stock_alert', v_id
      FROM public.notification_types t CROSS JOIN LATERAL (
             SELECT unnest(t.recipient_roles) AS role
             UNION -- 0217 (STOCK-10): the manager too on a day without a pharmacist
             SELECT 'manager' WHERE NOT public.stock_pharmacist_there(p_tenant, f.branch_id, v_at)) AS r
     WHERE t.key = CASE f.kind WHEN 'vial_lapsed' THEN 'stock_vial_lapsed' ELSE 'stock_' || f.kind END;
    v_sent := v_sent + 1;
  END LOOP;
  RETURN v_sent;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_alert_scan_tenant(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_alert_scan_tenant(uuid, timestamptz) TO clinic_app;--> statement-breakpoint
-- ── 1 and 2. Counting ───────────────────────────────────────────────────────────────────────────────────────────
-- Whether a reader must not see the system quantity of a blind count: nobody while it is being counted; until the approver has decided, and
-- after a cancellation, neither a pharmacist nor whoever started, counted or submitted it.
CREATE FUNCTION public.stock_count_hidden(c public.stock_counts, p_staff uuid, p_role text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.blind AND (c.state = 'draft' OR c.state IN ('pending_approval','cancelled') AND (
    p_role = 'pharmacist' OR p_staff = c.started_by
    OR EXISTS (SELECT 1 FROM public.stock_count_lines l WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id AND l.counted_by = p_staff)
    OR EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = c.tenant_id AND ap.id = c.approval_id AND ap.requested_by = p_staff)))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_count_hidden(public.stock_counts, uuid, text) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_counts_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'stock counts are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'draft' THEN
      RAISE EXCEPTION 'a count opens as a draft' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.blind, NEW.started_by, NEW.started_as, NEW.started_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.blind, OLD.started_by, OLD.started_as, OLD.started_at)
     OR NOT (OLD.state = 'draft' AND NEW.state IN ('pending_approval','applied','cancelled')
             OR OLD.state = 'pending_approval' AND NEW.state IN ('applied','rejected','cancelled'))
     OR OLD.state = 'pending_approval' AND (NEW.reason, NEW.threshold_pct, NEW.exceeds, NEW.approval_id, NEW.submitted_at, NEW.wait_codes)
                                         IS DISTINCT FROM (OLD.reason, OLD.threshold_pct, OLD.exceeds, OLD.approval_id, OLD.submitted_at, OLD.wait_codes) THEN
    RAISE EXCEPTION 'a count moves forward once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_counts_guard() FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_count_get(p_count uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  c public.stock_counts;
  v_hide boolean;
BEGIN
  SELECT * INTO c FROM public.stock_counts x WHERE x.tenant_id = a.tenant_id AND x.id = p_count;
  IF NOT FOUND OR NOT public.stock_readable(c.tenant_id, c.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: count not found' USING ERRCODE = 'P0002';
  END IF;
  v_hide := public.stock_count_hidden(c, a.staff_id, a.role);
  RETURN jsonb_build_object('id', c.id, 'branch_id', c.branch_id, 'state', c.state, 'blind', c.blind, 'hidden', v_hide, 'wait_codes', CASE WHEN v_hide THEN NULL ELSE to_jsonb(c.wait_codes) END, 'reason', c.reason,
    'can_note', a.role IN ('pharmacist','manager') AND a.branch_id = c.branch_id AND (c.state = 'draft' OR NOT v_hide AND c.state IN ('pending_approval','applied','rejected')), 'threshold_pct', c.threshold_pct,
    'exceeds', c.exceeds, 'approval_id', c.approval_id, 'started_at', c.started_at, 'started_as', c.started_as, 'submitted_at', c.submitted_at,
    'closed_at', c.closed_at, 'can_count', c.state = 'draft' AND a.role IN ('pharmacist','manager') AND a.branch_id = c.branch_id,
    'can_cancel', a.role IN ('pharmacist','manager') AND a.branch_id = c.branch_id
                  AND (c.state = 'draft' OR c.state = 'pending_approval' AND EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = c.tenant_id AND ap.id = c.approval_id AND ap.requested_by = a.staff_id)),
    'lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'name', lb.name, 'unit', i.unit, 'batch_id', l.batch_id, 'batch_no', b.batch_no,
               'expiry', b.expiry, 'depot', (SELECT d.name FROM public.depots d WHERE d.tenant_id = l.tenant_id AND d.id = l.depot_id),
               'note', n.note, 'note_at', n.at, 'note_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = l.tenant_id AND s.id = n.by),
               'system_qty', CASE WHEN v_hide THEN NULL ELSE l.system_qty END, 'counted_qty', l.counted_qty,
               'difference', CASE WHEN v_hide OR l.counted_qty IS NULL THEN NULL ELSE l.counted_qty - l.system_qty END) ORDER BY lb.name, b.expiry, l.id)
        FROM public.stock_count_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
        JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
        LEFT JOIN LATERAL (SELECT x.note, x.at, x.by FROM public.stock_count_line_notes x WHERE x.tenant_id = l.tenant_id AND x.line_id = l.id ORDER BY x.at DESC, x.id DESC LIMIT 1) n ON true
       WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_count_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_count_get(uuid) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_count_record(p_count uuid, p_line uuid, p_counted numeric) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','manager'], 'operations', NULL);
  c public.stock_counts := public.stock_count_locked(a.tenant_id, a.branch_id, p_count);
BEGIN
  IF c.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: count submitted' USING ERRCODE = '55000';
  END IF;
  IF p_counted IS NULL OR NOT (p_counted >= 0 AND p_counted <= 1000000000 AND scale(p_counted) <= 4) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: counted quantity' USING ERRCODE = '22023';
  END IF;
  UPDATE public.stock_count_lines SET counted_qty = p_counted, counted_at = clock_timestamp(), counted_by = a.staff_id
   WHERE tenant_id = c.tenant_id AND count_id = c.id AND id = p_line;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: line not found' USING ERRCODE = 'P0002';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_count_record(uuid, uuid, numeric) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_count_record(uuid, uuid, numeric) TO clinic_app;--> statement-breakpoint
-- The reason of one line that differs (N08, STOCK-13). While counting any line may get a remark; later only who may see the difference writes it.
CREATE FUNCTION public.stock_count_line_note(p_count uuid, p_line uuid, p_note text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','manager'], 'operations', NULL);
  c public.stock_counts := public.stock_count_locked(a.tenant_id, a.branch_id, p_count);
  v_id uuid;
BEGIN
  IF c.state = 'cancelled' OR c.state <> 'draft' AND public.stock_count_hidden(c, a.staff_id, a.role) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the count waits for its decision' USING ERRCODE = '55000';
  END IF;
  IF length(btrim(coalesce(p_note, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: line reason' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.stock_count_lines l WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id AND l.id = p_line) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: line not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.stock_count_line_notes (tenant_id, branch_id, count_id, line_id, note, by, "as")
  VALUES (c.tenant_id, c.branch_id, c.id, p_line, btrim(p_note), a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'stock_count', c.id, 'success', 'stock_count_reason');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_count_line_note(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_count_line_note(uuid, uuid, text) TO clinic_app;--> statement-breakpoint
-- STOCK-30: stock found while counting enters as a batch of the count at system quantity 0, with its expiry and where it was found; it always
-- waits for approval (stock_count_submit) and is valued at the current average cost (0080). Without a known source the batch is held.
CREATE FUNCTION public.stock_count_add_batch(p_count uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','manager'], 'operations', NULL);
  c public.stock_counts := public.stock_count_locked(a.tenant_id, a.branch_id, p_count);
  b public.stock_batches;
  v_item uuid;
  v_depot uuid;
  v_expiry date;
  v_qty numeric;
  v_note text := btrim(coalesce(p ->> 'note', ''));
  v_known boolean := coalesce(p ->> 'source_known', '') = 'true';
  v_line uuid;
BEGIN
  IF c.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: count submitted' USING ERRCODE = '55000';
  END IF;
  BEGIN
    v_item := NULLIF(p ->> 'item_id', '')::uuid;
    v_depot := coalesce(NULLIF(p ->> 'depot_id', '')::uuid, public.depot_default(a.tenant_id, a.branch_id));
    v_expiry := NULLIF(p ->> 'expiry', '')::date;
    v_qty := NULLIF(p ->> 'counted', '')::numeric;
  EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: found batch' USING ERRCODE = '22023';
  END;
  IF v_expiry IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: found stock needs a readable expiry' USING ERRCODE = '22023';
  END IF;
  IF v_qty IS NULL OR NOT (v_qty > 0 AND v_qty <= 1000000000 AND scale(v_qty) <= 4) OR coalesce(p ->> 'batch_no', '') !~ '^[A-Za-z0-9][A-Za-z0-9./-]{0,39}$'
     OR length(v_note) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: found batch' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id = v_item) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.depots d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.id = v_depot AND d.active) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: depot not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO b FROM public.stock_batches x
   WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.item_id = v_item AND x.batch_no = p ->> 'batch_no' AND x.expiry = v_expiry FOR UPDATE;
  IF FOUND THEN
    IF b.state = 'recalled' THEN
      RAISE EXCEPTION 'ERR_STOCK_UNFIT: recalled' USING ERRCODE = 'P0422';
    END IF;
    IF EXISTS (SELECT 1 FROM public.batch_holdings h WHERE h.tenant_id = b.tenant_id AND h.batch_id = b.id AND h.depot_id = v_depot AND h.quantity > 0)
       OR EXISTS (SELECT 1 FROM public.stock_count_lines l JOIN public.stock_counts o ON o.tenant_id = l.tenant_id AND o.id = l.count_id
                   WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.depot_id = v_depot AND o.state IN ('draft','pending_approval')) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the batch is already on the shelf list' USING ERRCODE = '55000';
    END IF;
  ELSE
    IF NOT v_known AND a.role <> 'pharmacist' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: only a pharmacist adds a batch of unknown source' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.stock_batches (tenant_id, branch_id, item_id, batch_no, expiry, quantity)
    VALUES (a.tenant_id, a.branch_id, v_item, p ->> 'batch_no', v_expiry, 0) RETURNING * INTO b;
    IF NOT v_known THEN
      INSERT INTO public.stock_batch_holds (tenant_id, branch_id, batch_id, from_state, to_state, reason, by, "as")
      VALUES (b.tenant_id, b.branch_id, b.id, 'active', 'quarantined', 'Asal barang temuan belum diketahui', a.staff_id, a.role);
      UPDATE public.stock_batches SET state = 'quarantined', hold_reason = 'Asal barang temuan belum diketahui', held_by = a.staff_id, held_at = clock_timestamp()
       WHERE tenant_id = b.tenant_id AND id = b.id;
    END IF;
  END IF;
  INSERT INTO public.stock_count_lines (tenant_id, branch_id, count_id, item_id, batch_id, depot_id, system_qty, counted_qty, counted_at, counted_by)
  VALUES (a.tenant_id, a.branch_id, c.id, v_item, b.id, v_depot, 0, v_qty, clock_timestamp(), a.staff_id) RETURNING id INTO v_line;
  INSERT INTO public.stock_count_line_notes (tenant_id, branch_id, count_id, line_id, note, by, "as")
  VALUES (a.tenant_id, a.branch_id, c.id, v_line, v_note, a.staff_id, a.role);
  PERFORM public.audit_append('settings_change', 'stock_count', c.id, 'success', 'stock_count_found');
  RETURN v_line;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_count_add_batch(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_count_add_batch(uuid, jsonb) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_count_submit(p_count uuid, p_reason text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','manager'], 'operations', NULL);
  c public.stock_counts := public.stock_count_locked(a.tenant_id, a.branch_id, p_count);
  v_pct numeric;
  v_exceeds boolean;
  v_approval uuid;
  v_wait text[] := '{}';
BEGIN
  IF c.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: count submitted' USING ERRCODE = '55000';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.stock_count_lines l WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id AND l.counted_qty IS NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: every line must be counted' USING ERRCODE = '22023';
  END IF;
  -- 0217 (N08): a line that differs has its own reason. A blind count cannot ask for it (it would tell which line differs): it is written after
  -- the decision, and the report shows what is still missing.
  IF NOT c.blind AND EXISTS (SELECT 1 FROM public.stock_count_lines l WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id AND l.counted_qty <> l.system_qty
                                AND NOT EXISTS (SELECT 1 FROM public.stock_count_line_notes n WHERE n.tenant_id = l.tenant_id AND n.line_id = l.id)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: a line that differs needs a reason' USING ERRCODE = '22023';
  END IF;
  PERFORM public.stock_count_check_unmoved(c);
  v_pct := (public.setting_value_at('SET-43', NULL, clock_timestamp()) ->> 'selisih_opname')::numeric;
  -- STOCK-13 (extends DEC-070). What makes a count wait: found stock, one line over the limit, a product over the limit with every count of the
  -- calendar month together (counts applied since 0217), and any shortage of a toxin or a high-value product.
  SELECT coalesce(array_agg(x.code ORDER BY x.code), '{}') INTO v_wait FROM (
    SELECT DISTINCT unnest(ARRAY[
             CASE WHEN l.system_qty = 0 AND l.counted_qty > 0 THEN 'found' END,
             CASE WHEN l.system_qty > 0 AND abs(l.counted_qty - l.system_qty) * 100 > l.system_qty * v_pct THEN 'line' END,
             CASE WHEN l.counted_qty < l.system_qty AND i.toxin THEN 'toxin' END,
             CASE WHEN l.counted_qty < l.system_qty AND i.high_value THEN 'high_value' END]) AS code
      FROM public.stock_count_lines l JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
     WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id
    UNION
    SELECT 'month' FROM (SELECT l.item_id, sum(abs(l.counted_qty - l.system_qty)) AS off, sum(l.system_qty) AS base FROM public.stock_count_lines l
                          WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id GROUP BY l.item_id) t
     WHERE t.off > 0 AND t.base > 0
       AND (t.off + coalesce((SELECT sum(abs(o.counted_qty - o.system_qty)) FROM public.stock_count_lines o JOIN public.stock_counts k ON k.tenant_id = o.tenant_id AND k.id = o.count_id
                               WHERE o.tenant_id = c.tenant_id AND o.item_id = t.item_id AND k.branch_id = c.branch_id AND k.state = 'applied' AND k.wait_codes IS NOT NULL
                                 AND date_trunc('month', public.stock_local_date(c.tenant_id, c.branch_id, k.closed_at))
                                     = date_trunc('month', public.stock_local_date(c.tenant_id, c.branch_id, clock_timestamp()))), 0)) * 100 > t.base * v_pct) x
   WHERE x.code IS NOT NULL;
  v_exceeds := cardinality(v_wait) > 0;
  IF v_exceeds THEN
    v_approval := public.approval_request('stock_adjustment', 'stock_count', c.id, btrim(p_reason), c.branch_id, NULL);
    UPDATE public.stock_counts SET state = 'pending_approval', reason = btrim(p_reason), threshold_pct = v_pct, exceeds = true, wait_codes = v_wait, approval_id = v_approval,
           submitted_at = clock_timestamp() WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSE
    UPDATE public.stock_counts SET state = 'applied', reason = btrim(p_reason), threshold_pct = v_pct, exceeds = false, wait_codes = v_wait,
           submitted_at = clock_timestamp(), closed_at = clock_timestamp() WHERE tenant_id = c.tenant_id AND id = c.id RETURNING * INTO c;
    PERFORM public.stock_count_apply(c, a.staff_id, a.role);
  END IF;
  PERFORM public.audit_append('settings_change', 'stock_count', c.id, 'success', CASE WHEN v_exceeds THEN 'stock_count_submitted' ELSE 'stock_count_applied' END);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (c.branch_id, 'StockCountSubmitted', 'stock_count', c.id, jsonb_build_object('count_id', c.id, 'exceeds', v_exceeds));
  RETURN CASE WHEN v_exceeds THEN 'pending_approval' ELSE 'applied' END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_count_submit(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_count_submit(uuid, text) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_count_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.stock_counts;
BEGIN
  IF NEW.type <> 'stock_adjustment' OR NEW.subject_kind <> 'stock_count' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO c FROM public.stock_counts WHERE tenant_id = NEW.tenant_id AND approval_id = NEW.id AND state = 'pending_approval' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF NEW.state = 'approved' THEN
    -- 0217 (STOCK-13): whoever counted a line never approves the count.
    IF EXISTS (SELECT 1 FROM public.stock_count_lines l WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id AND l.counted_by = NEW.decided_by) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: a counter does not approve the count' USING ERRCODE = '42501';
    END IF;
    PERFORM public.stock_count_check_unmoved(c);
    UPDATE public.stock_counts SET state = 'applied', closed_at = clock_timestamp() WHERE tenant_id = c.tenant_id AND id = c.id RETURNING * INTO c;
    PERFORM public.stock_count_apply(c, NEW.decided_by, NEW.decided_as);
  ELSIF NEW.state IN ('rejected','cancelled') THEN
    UPDATE public.stock_counts SET state = NEW.state, closed_at = clock_timestamp() WHERE tenant_id = c.tenant_id AND id = c.id;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_count_sync() FROM PUBLIC;--> statement-breakpoint
-- The printable investigation report of a submitted count (STOCK-13): every line that differs with its reason, who counted and who decided, and
-- per product the shortage of all applied counts of the branch in the three months up to this count. Quantities only.
CREATE FUNCTION public.stock_count_report(p_count uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  c public.stock_counts;
  v_to timestamptz;
BEGIN
  SELECT * INTO c FROM public.stock_counts x WHERE x.tenant_id = a.tenant_id AND x.id = p_count;
  IF NOT FOUND OR NOT public.stock_readable(c.tenant_id, c.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: count not found' USING ERRCODE = 'P0002';
  END IF;
  IF c.state IN ('draft','cancelled') OR public.stock_count_hidden(c, a.staff_id, a.role) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the count waits for its decision' USING ERRCODE = '55000';
  END IF;
  v_to := coalesce(c.closed_at, clock_timestamp());
  RETURN jsonb_build_object('id', c.id, 'state', c.state, 'blind', c.blind, 'reason', c.reason, 'threshold_pct', c.threshold_pct, 'wait_codes', to_jsonb(c.wait_codes),
    'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = c.tenant_id),
    'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = c.tenant_id AND b.id = c.branch_id),
    'started_at', c.started_at, 'submitted_at', c.submitted_at, 'closed_at', c.closed_at,
    'started_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.started_by),
    'counted_by', coalesce((SELECT jsonb_agg(DISTINCT s.display_name) FROM public.stock_count_lines l JOIN public.staff s ON s.tenant_id = l.tenant_id AND s.id = l.counted_by
                             WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id), '[]'::jsonb),
    'decided_by', (SELECT s.display_name FROM public.approvals ap JOIN public.staff s ON s.tenant_id = ap.tenant_id AND s.id = ap.decided_by WHERE ap.tenant_id = c.tenant_id AND ap.id = c.approval_id),
    'decided_at', (SELECT ap.decided_at FROM public.approvals ap WHERE ap.tenant_id = c.tenant_id AND ap.id = c.approval_id),
    'lines_total', (SELECT count(*) FROM public.stock_count_lines l WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id),
    'lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', l.id, 'name', lb.name, 'unit', i.unit, 'toxin', i.toxin, 'high_value', i.high_value, 'batch_no', b.batch_no, 'expiry', b.expiry,
               'depot', (SELECT d.name FROM public.depots d WHERE d.tenant_id = l.tenant_id AND d.id = l.depot_id),
               'system_qty', l.system_qty, 'counted_qty', l.counted_qty, 'difference', l.counted_qty - l.system_qty,
               'note', n.note, 'note_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = l.tenant_id AND s.id = n.by)) ORDER BY lb.name, b.expiry, l.id)
        FROM public.stock_count_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
        JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
        LEFT JOIN LATERAL (SELECT x.note, x.by FROM public.stock_count_line_notes x WHERE x.tenant_id = l.tenant_id AND x.line_id = l.id ORDER BY x.at DESC, x.id DESC LIMIT 1) n ON true
       WHERE l.tenant_id = c.tenant_id AND l.count_id = c.id AND l.counted_qty <> l.system_qty), '[]'::jsonb),
    'shortage_from', public.stock_local_date(c.tenant_id, c.branch_id, v_to - interval '3 months'),
    'shortage_to', public.stock_local_date(c.tenant_id, c.branch_id, v_to),
    'shortages', coalesce((
      SELECT jsonb_agg(jsonb_build_object('item_id', x.item_id, 'name', lb.name, 'unit', i.unit, 'quantity', x.q, 'counts', x.n) ORDER BY lb.name, x.item_id)
        FROM (SELECT l.item_id, sum(l.system_qty - l.counted_qty) AS q, count(DISTINCT k.id) AS n
                FROM public.stock_counts k JOIN public.stock_count_lines l ON l.tenant_id = k.tenant_id AND l.count_id = k.id
               WHERE k.tenant_id = c.tenant_id AND k.branch_id = c.branch_id AND k.state = 'applied' AND l.counted_qty < l.system_qty
                 AND k.closed_at > v_to - interval '3 months' AND k.closed_at <= v_to
               GROUP BY l.item_id) x
        JOIN public.stock_items i ON i.tenant_id = c.tenant_id AND i.id = x.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_count_report(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_count_report(uuid) TO clinic_app;--> statement-breakpoint
-- STOCK-11: what is due to be counted at a branch. Opened vials and toxins every day, the other high-value items and the rest by SET-27 (at the
-- slowest monthly). It reminds, it blocks nothing. An item was last counted when the oldest of its shelf places was; a batch that came in later
-- counts from the day it arrived.
CREATE FUNCTION public.stock_count_due(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
  v_set jsonb := public.setting_value_at('SET-27', v_branch, clock_timestamp());
  v_today date := public.stock_local_date(a.tenant_id, v_branch, clock_timestamp());
BEGIN
  RETURN jsonb_build_object('today', v_today, 'items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('item_id', y.item_id, 'name', lb.name, 'why', y.why, 'every', y.every, 'last_counted', y.last_counted, 'due_on', y.due_on,
                                        'days_late', v_today - y.due_on) ORDER BY y.due_on, lb.name, y.item_id)
      FROM (SELECT z.*,
                   (public.stock_local_date(a.tenant_id, v_branch, z.since)
                        + CASE z.every WHEN 'harian' THEN interval '1 day' WHEN 'mingguan' THEN interval '7 days' ELSE interval '1 month' END)::date AS due_on
              FROM (SELECT i.id AS item_id, i.catalog_item_id, h.since, h.last_counted, w.why,
                           CASE WHEN w.why IN ('toxin','open_vial') THEN 'harian' WHEN w.why = 'high_value' THEN coalesce(v_set ->> 'nilai_tinggi', 'mingguan')
                                ELSE coalesce(v_set ->> 'lainnya', 'bulanan') END AS every
                      FROM public.stock_items i
                      CROSS JOIN LATERAL (SELECT min(greatest(b.received_at, coalesce(k.at, b.received_at))) AS since, min(k.at) AS last_counted
                                            FROM public.batch_holdings bh JOIN public.stock_batches b ON b.tenant_id = bh.tenant_id AND b.id = bh.batch_id AND b.state <> 'recalled'
                                            LEFT JOIN LATERAL (SELECT max(c.submitted_at) AS at FROM public.stock_count_lines l
                                                                 JOIN public.stock_counts c ON c.tenant_id = l.tenant_id AND c.id = l.count_id AND c.state IN ('pending_approval','applied','rejected')
                                                                WHERE l.tenant_id = bh.tenant_id AND l.batch_id = bh.batch_id AND l.depot_id = bh.depot_id) k ON true
                                           WHERE bh.tenant_id = i.tenant_id AND bh.branch_id = v_branch AND bh.item_id = i.id AND bh.quantity > 0) h
                      CROSS JOIN LATERAL (SELECT CASE WHEN i.toxin THEN 'toxin'
                                                      WHEN EXISTS (SELECT 1 FROM public.opened_vials v JOIN public.stock_batches b ON b.tenant_id = v.tenant_id AND b.id = v.batch_id
                                                                    WHERE v.tenant_id = i.tenant_id AND v.branch_id = v_branch AND v.state = 'open' AND b.item_id = i.id) THEN 'open_vial'
                                                      WHEN i.high_value THEN 'high_value' ELSE 'other' END AS why) w
                     WHERE i.tenant_id = a.tenant_id AND h.since IS NOT NULL) z) y
      CROSS JOIN LATERAL public.stock_item_label(a.tenant_id, y.catalog_item_id) lb
     WHERE y.due_on <= v_today), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_count_due(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_count_due(uuid) TO clinic_app;--> statement-breakpoint
-- STOCK-12: products bought from Rp500.000 per unit (a vial: per vial) without a mark, for the pharmacist (own branch) and the owner (every branch).
CREATE FUNCTION public.stock_unmarked_costly() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','owner'], 'operations', NULL);
BEGIN
  RETURN jsonb_build_object('from_rupiah', 500000, 'items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('item_id', i.id, 'name', lb.name, 'unit', i.unit, 'vial_size', i.vial_size, 'cost', x.cost) ORDER BY x.cost DESC, lb.name, i.id)
      FROM public.stock_items i
      CROSS JOIN LATERAL (SELECT round(max(c.last_unit_cost) * coalesce(i.vial_size, 1))::bigint AS cost FROM public.stock_costs c
                           WHERE c.tenant_id = i.tenant_id AND c.item_id = i.id AND (a.role = 'owner' OR c.branch_id = a.branch_id)) x
      CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
     WHERE i.tenant_id = a.tenant_id AND i.active AND NOT i.toxin AND NOT i.high_value AND x.cost >= 500000), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_unmarked_costly() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_unmarked_costly() TO clinic_app;--> statement-breakpoint
-- ── 5. Opening stock ────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.stock_opening_first(p_tenant uuid, p_branch uuid) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.stock_local_date(p_tenant, p_branch, min(m.created_at)) FROM public.stock_movements m
   WHERE m.tenant_id = p_tenant AND m.branch_id = p_branch AND m.kind = 'receive' AND m.reason = 'stok_awal' AND m.source_kind = 'stock_receipt'
  HAVING count(*) > 0 -- stock_local_date reads a missing time as now
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_opening_first(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_receive_costed(p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', p_branch);
  v_source uuid := public.uuid_generate_v7();
  v_item uuid;
  v_batch uuid;
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(p -> 'unit_cost') IS DISTINCT FROM 'number' OR (p ->> 'unit_cost') !~ '^[0-9]{1,10}$'
     OR (p ->> 'unit_cost')::bigint > 1000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: unit cost' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_item := NULLIF(p ->> 'item_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: item' USING ERRCODE = '22023';
  END;
  IF NOT EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id = v_item) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  IF p ->> 'reason' = 'stok_awal' THEN
    PERFORM public.stock_opening_lock(a.tenant_id, a.branch_id); -- 0177 (review m2)
    -- 0217 (STOCK-30): opening stock until 30 days after the branch's first entry, and per product until its first other movement.
    IF public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp()) > public.stock_opening_first(a.tenant_id, a.branch_id) + 30 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: opening_closed' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM public.stock_movements m WHERE m.tenant_id = a.tenant_id AND m.branch_id = a.branch_id AND m.item_id = v_item
                  AND NOT (m.kind = 'receive' AND m.reason = 'stok_awal' AND m.source_kind = 'stock_receipt')) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: opening_item_moved' USING ERRCODE = '22023';
    END IF;
  END IF;
  INSERT INTO public.stock_receipt_costs (tenant_id, branch_id, item_id, source_kind, source_id, unit_cost, created_by, created_as)
  VALUES (a.tenant_id, a.branch_id, v_item, 'stock_receipt', v_source, (p ->> 'unit_cost')::bigint, a.staff_id, a.role);
  v_batch := public.stock_receive_into(a.tenant_id, a.staff_id, a.role, a.branch_id, p - 'unit_cost', 'stock_receipt', v_source);
  PERFORM public.audit_append('settings_change', 'stock_batch', v_batch, 'success', 'stock_received');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.branch_id, 'StockReceived', 'stock_batch', v_batch, jsonb_build_object('batch_id', v_batch, 'reason', p ->> 'reason'));
  RETURN v_batch;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_receive_costed(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_receive_costed(uuid, jsonb) TO clinic_app;--> statement-breakpoint
-- The total of opening stock per branch, for the owner and the accountant to confirm (STOCK-30).
CREATE FUNCTION public.stock_opening_totals() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
BEGIN
  IF a.role NOT IN ('owner','finance') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the opening stock total' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('branch_id', b.id, 'name', b.name, 'first_on', o.first_on, 'closes_on', o.first_on + 30,
             'closed', public.stock_local_date(b.tenant_id, b.id, clock_timestamp()) > o.first_on + 30, 'items', o.items, 'batches', o.batches, 'value', o.value, 'uncosted', o.uncosted)
             ORDER BY b.name, b.id)
      FROM public.branches b
      CROSS JOIN LATERAL (SELECT public.stock_opening_first(b.tenant_id, b.id) AS first_on, count(DISTINCT m.item_id) AS items, count(DISTINCT m.batch_id) AS batches,
                                 coalesce(sum(v.value), 0)::bigint AS value, count(*) FILTER (WHERE v.uncosted_qty > 0) AS uncosted
                            FROM public.stock_movements m LEFT JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
                           WHERE m.tenant_id = b.tenant_id AND m.branch_id = b.id AND m.kind = 'receive' AND m.reason = 'stok_awal' AND m.source_kind = 'stock_receipt') o
     WHERE b.tenant_id = a.tenant_id AND o.first_on IS NOT NULL), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_opening_totals() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_opening_totals() TO clinic_app;--> statement-breakpoint
-- ── 6. Disposal, opened vials, cold materials ───────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.stock_dispose(p_key text, p_batch uuid, p_quantity numeric, p_witness uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
  b public.stock_batches;
  d public.stock_disposals;
  t jsonb := public.setting_value_at('SET-43', NULL, clock_timestamp());
  v_cause text;
  v_value bigint;
  v_month bigint;
  v_vial boolean;
  v_level text;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
  v_today date;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_quantity IS NULL OR NOT (p_quantity > 0 AND p_quantity <= 1000000000 AND scale(p_quantity) <= 4)
     OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: disposal' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF NOT FOUND OR b.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  v_cause := public.stock_unfit_reason(b);
  IF v_cause IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the batch is fit' USING ERRCODE = '22023';
  END IF;
  IF p_quantity > b.quantity THEN
    RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: more than the batch holds' USING ERRCODE = 'P0422';
  END IF;
  IF public.stock_disposal_blocks(a.tenant_id, b.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a disposal of this batch is waiting for approval' USING ERRCODE = '55000';
  END IF;
  IF p_witness IS NULL OR p_witness = a.staff_id THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the witness is the requester' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
        WHERE s.tenant_id = a.tenant_id AND s.id = p_witness
          AND m.effective_from <= now() AND (m.effective_to IS NULL OR m.effective_to > now())
          AND (EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = a.branch_id)
               OR EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role IN ('owner','admin_pusat')))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: witness not found' USING ERRCODE = 'P0002';
  END IF;
  -- Review m3: disposals of one branch serialize here, so the monthly SET-43 sum below sees every earlier one.
  PERFORM pg_advisory_xact_lock(hashtextextended('stock_disposal:' || a.tenant_id::text || ':' || b.branch_id::text, 0));
  v_value := coalesce((SELECT round(p_quantity * c.last_unit_cost)::bigint FROM public.stock_costs c
                        WHERE c.tenant_id = a.tenant_id AND c.branch_id = b.branch_id AND c.item_id = b.item_id), 0);
  v_today := public.stock_local_date(a.tenant_id, b.branch_id, clock_timestamp());
  v_month := coalesce((SELECT sum(x.value_rupiah) FROM public.stock_disposals x
                        WHERE x.tenant_id = a.tenant_id AND x.branch_id = b.branch_id AND x.state IN ('posted','pending_approval')
                          AND date_trunc('month', public.stock_local_date(a.tenant_id, b.branch_id, x.requested_at)) = date_trunc('month', v_today)), 0);
  v_vial := EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id = b.item_id
                          AND (i.vial_size IS NOT NULL OR i.high_value OR i.toxin)); -- 0217 (STOCK-19): both marks count as injectable
  v_level := CASE WHEN v_value >= (t ->> 'musnah_owner')::bigint THEN 'owner'
                  -- Review m1: an uncosted item (no last_unit_cost) has an unknown value, never "below the threshold".
                  WHEN v_vial OR v_cause <> 'expired' OR v_value >= (t ->> 'musnah_kedua_kejadian')::bigint
                       OR NOT EXISTS (SELECT 1 FROM public.stock_costs c WHERE c.tenant_id = a.tenant_id AND c.branch_id = b.branch_id
                                         AND c.item_id = b.item_id AND c.last_unit_cost IS NOT NULL)
                       OR v_month + v_value >= (t ->> 'musnah_kedua_bulan')::bigint THEN 'second'
                  ELSE 'none' END;
  -- Review m2: the witness never approves, so an owner-level disposal cannot be witnessed by an owner (with one owner it
  -- could never be approved).
  IF v_level = 'owner' AND EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = a.tenant_id AND r.staff_id = p_witness AND r.role = 'owner') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the witness cannot approve this disposal' USING ERRCODE = '22023';
  END IF;
  IF v_level <> 'none' THEN
    v_approval := public.approval_request('disposal', 'stock_disposal', v_id, btrim(p_reason), b.branch_id, v_value);
  END IF;
  BEGIN
    INSERT INTO public.stock_disposals (id, tenant_id, branch_id, item_id, batch_id, quantity, value_rupiah, cause, reason, witness_id, level, state,
                                       approval_id, command_key, requested_by, requested_as, closed_at)
    VALUES (v_id, a.tenant_id, b.branch_id, b.item_id, b.id, p_quantity, v_value, v_cause, btrim(p_reason), p_witness, v_level,
            CASE WHEN v_level = 'none' THEN 'posted' ELSE 'pending_approval' END, v_approval, p_key, a.staff_id, a.role,
            CASE WHEN v_level = 'none' THEN clock_timestamp() END)
    RETURNING * INTO d;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a disposal with this key exists' USING ERRCODE = '23505';
  END;
  IF v_level = 'none' THEN
    PERFORM public.stock_disposal_post(d, a.staff_id, a.role);
  ELSE
    PERFORM public.audit_append('settings_change', 'stock_disposal', d.id, 'success', 'stock_disposal_requested');
  END IF;
  RETURN jsonb_build_object('id', d.id, 'state', d.state, 'level', d.level);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_dispose(text, uuid, numeric, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_dispose(text, uuid, numeric, uuid, text) TO clinic_app;--> statement-breakpoint
-- STOCK-18: that labels and packaging were destroyed, and the hand-over note of the licensed waste handler. A correction is a new entry.
CREATE FUNCTION public.stock_disposal_paper_save(p_disposal uuid, p_packaging boolean, p_handler text, p_note_no text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
  d public.stock_disposals;
  v_id uuid;
BEGIN
  SELECT * INTO d FROM public.stock_disposals x WHERE x.tenant_id = a.tenant_id AND x.id = p_disposal;
  IF NOT FOUND OR d.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: disposal not found' USING ERRCODE = 'P0002';
  END IF;
  IF d.state <> 'posted' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the disposal is not carried out' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.stock_disposal_papers (tenant_id, branch_id, disposal_id, packaging_destroyed, handler_name, handover_no, by, "as")
    VALUES (d.tenant_id, d.branch_id, d.id, p_packaging, NULLIF(btrim(p_handler), ''), NULLIF(btrim(p_note_no), ''), a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation OR not_null_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: disposal papers' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'stock_disposal', d.id, 'success', 'stock_disposal_papers');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_disposal_paper_save(uuid, boolean, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_disposal_paper_save(uuid, boolean, text, text) TO clinic_app;--> statement-breakpoint
-- The printable disposal report (STOCK-18): what, how much, why, when, who asked, who witnessed, who approved, and its papers.
CREATE FUNCTION public.stock_disposal_report(p_disposal uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  d public.stock_disposals;
BEGIN
  SELECT * INTO d FROM public.stock_disposals x WHERE x.tenant_id = a.tenant_id AND x.id = p_disposal;
  IF NOT FOUND OR NOT public.stock_readable(d.tenant_id, d.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: disposal not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN (
    SELECT jsonb_build_object('id', d.id, 'state', d.state, 'level', d.level, 'cause', d.cause, 'reason', d.reason, 'quantity', d.quantity, 'value', d.value_rupiah,
             'vial', d.vial_id IS NOT NULL, 'requested_at', d.requested_at, 'closed_at', d.closed_at, 'can_write', a.role = 'pharmacist',
             'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = d.tenant_id), 'branch', (SELECT x.name FROM public.branches x WHERE x.tenant_id = d.tenant_id AND x.id = d.branch_id),
             'name', lb.name, 'unit', i.unit, 'registration_no', i.registration_no, 'batch_no', b.batch_no, 'expiry', b.expiry,
             'requested_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.requested_by),
             'witness', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.witness_id),
             'approved_by', (SELECT s.display_name FROM public.approvals ap JOIN public.staff s ON s.tenant_id = ap.tenant_id AND s.id = ap.decided_by
                              WHERE ap.tenant_id = d.tenant_id AND ap.id = d.approval_id AND ap.state = 'approved'),
             'approved_at', (SELECT ap.decided_at FROM public.approvals ap WHERE ap.tenant_id = d.tenant_id AND ap.id = d.approval_id AND ap.state = 'approved'),
             'papers', (SELECT jsonb_build_object('packaging_destroyed', p.packaging_destroyed, 'handler_name', p.handler_name, 'handover_no', p.handover_no, 'at', p.at)
                          FROM public.stock_disposal_papers p WHERE p.tenant_id = d.tenant_id AND p.disposal_id = d.id ORDER BY p.at DESC, p.id DESC LIMIT 1))
      FROM public.stock_batches b JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
      CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
     WHERE b.tenant_id = d.tenant_id AND b.id = d.batch_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_disposal_report(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_disposal_report(uuid) TO clinic_app;--> statement-breakpoint
-- STOCK-07: the opened vials in the room of a request that were already used for another patient, for the items of the request marked 'satu pasien'
-- (one) or 'sekali pakai' (tool). Nobody is named. `reason`: the doctor wrote one for this request and vial.
CREATE FUNCTION public.material_vial_shared(p_tenant uuid, p_request uuid)
RETURNS TABLE (vial_id uuid, batch_id uuid, item_id uuid, patient_use text, remaining numeric, reason boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT v.id, v.batch_id, i.id, i.patient_use, v.remaining,
         EXISTS (SELECT 1 FROM public.material_vial_reasons w WHERE w.tenant_id = r.tenant_id AND w.request_id = r.id AND w.vial_id = v.id)
    FROM public.material_requests r JOIN public.visits me ON me.tenant_id = r.tenant_id AND me.id = r.visit_id
    JOIN public.opened_vials v ON v.tenant_id = r.tenant_id AND v.depot_id = r.room_depot_id AND v.state = 'open'
    JOIN public.stock_batches b ON b.tenant_id = v.tenant_id AND b.id = v.batch_id
    JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id AND i.patient_use IN ('one','tool')
   WHERE r.tenant_id = p_tenant AND r.id = p_request
     AND EXISTS (SELECT 1 FROM public.material_request_lines l WHERE l.tenant_id = r.tenant_id AND l.request_id = r.id AND l.item_id = i.id)
     AND EXISTS (SELECT 1 FROM public.material_consumption_lines u JOIN public.material_consumptions c ON c.tenant_id = u.tenant_id AND c.id = u.consumption_id
                   JOIN public.material_requests o ON o.tenant_id = u.tenant_id AND o.id = u.request_id AND o.room_depot_id = r.room_depot_id
                   JOIN public.visits ov ON ov.tenant_id = o.tenant_id AND ov.id = o.visit_id
                  WHERE u.tenant_id = v.tenant_id AND u.batch_id = v.batch_id AND u.quantity > 0 AND c.consumed_at >= v.opened_at
                    AND public.patient_canonical(ov.tenant_id, ov.patient_id) <> public.patient_canonical(me.tenant_id, me.patient_id))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_vial_shared(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.material_vial_notice(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_reader();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.id = p_visit AND v.branch_id = a.branch_id)
     OR NOT public.material_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('request_id', r.id, 'vial_id', s.vial_id, 'name', lb.name, 'batch_no', b.batch_no, 'patient_use', s.patient_use,
                                        'reason_given', s.reason, 'can_reason', a.role = 'doctor' AND s.patient_use = 'one' AND NOT s.reason) ORDER BY lb.name, s.vial_id, r.id)
      FROM public.material_requests r CROSS JOIN LATERAL public.material_vial_shared(r.tenant_id, r.id) s
      JOIN public.stock_batches b ON b.tenant_id = r.tenant_id AND b.id = s.batch_id
      JOIN public.stock_items i ON i.tenant_id = r.tenant_id AND i.id = s.item_id
      CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
     WHERE r.tenant_id = a.tenant_id AND r.visit_id = p_visit AND r.branch_id = a.branch_id AND r.state = 'issued'), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_vial_notice(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.material_vial_notice(uuid) TO clinic_app;--> statement-breakpoint
-- The doctor's reason to use a 'satu pasien' vial for a second patient. Never for a syringe, needle or cartridge.
CREATE FUNCTION public.material_vial_reason(p_request uuid, p_vial uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_actor(ARRAY['doctor']);
  r public.material_requests := public.material_request_locked(a.tenant_id, a.branch_id, p_request);
  v_use text;
  v_id uuid;
BEGIN
  SELECT s.patient_use INTO v_use FROM public.material_vial_shared(a.tenant_id, r.id) s WHERE s.vial_id = p_vial;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: vial not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_use = 'tool' THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: tool_second_patient' USING ERRCODE = 'P0422';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.material_vial_reasons (tenant_id, branch_id, request_id, vial_id, reason, by, "as")
  VALUES (a.tenant_id, r.branch_id, r.id, p_vial, btrim(p_reason), a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'material_request', r.id, 'success', 'material_vial_reason');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_vial_reason(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.material_vial_reason(uuid, uuid, text) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.material_consume(p_key text, p_request uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.material_actor(ARRAY['doctor','nurse','therapist']);
  r public.material_requests := public.material_request_locked(a.tenant_id, a.branch_id, p_request);
  v_id uuid;
  v_l record;
  v_x record;
  v_al record;
  v_qty numeric;
  v_batch uuid;
  v_found boolean;
  v_at timestamptz;
  v_use text;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: consumption' USING ERRCODE = '22023';
  END IF;
  IF r.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: request %', r.state USING ERRCODE = '55000';
  END IF;
  IF p ? 'lines' THEN
    PERFORM 1 FROM public.material_lines_checked(a.tenant_id, r.id, p -> 'lines', true);
  END IF;
  BEGIN
    INSERT INTO public.material_consumptions (tenant_id, branch_id, request_id, command_key, consumed_by, consumed_as)
    VALUES (a.tenant_id, r.branch_id, r.id, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    IF EXISTS (SELECT 1 FROM public.material_consumptions c WHERE c.tenant_id = a.tenant_id AND c.request_id = r.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the request was already consumed' USING ERRCODE = '55000';
    END IF;
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a consumption with this key exists' USING ERRCODE = '23505';
  END;
  FOR v_l IN SELECT * FROM public.material_request_lines y WHERE y.tenant_id = r.tenant_id AND y.request_id = r.id ORDER BY y.id LOOP
    v_found := false;
    IF p ? 'lines' THEN
      SELECT * INTO v_x FROM public.material_lines_checked(a.tenant_id, r.id, p -> 'lines', true) z WHERE z.request_line_id = v_l.id;
      v_found := FOUND;
    END IF;
    -- T-063 fix: never read a field of an unassigned record (a CASE evaluates it on a fresh connection: "record v_x is not
    -- assigned yet" when lines are omitted).
    IF v_found THEN
      v_batch := v_x.batch_id;
      v_qty := v_x.quantity;
    ELSE
      v_batch := NULL;
      v_qty := (SELECT coalesce(sum(g.free), 0) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id);
    END IF;
    IF v_l.material_class = 'bulk' THEN
      IF v_batch IS NOT NULL THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: a bulk line names no batch' USING ERRCODE = '22023';
      END IF;
      -- Impl review ce8d7903 P1: a bulk line handed to the room count must still hold its whole issue (no return or
      -- waste on it, pending or decided), and the estimate cannot exceed what is open on the line.
      IF v_qty > 0 AND (EXISTS (SELECT 1 FROM public.material_return_lines r0 WHERE r0.tenant_id = a.tenant_id AND r0.request_line_id = v_l.id)
                        OR EXISTS (SELECT 1 FROM public.material_waste_lines w0 WHERE w0.tenant_id = a.tenant_id AND w0.request_line_id = v_l.id)) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a returned or wasted bulk line cannot be consumed' USING ERRCODE = '55000';
      END IF;
      IF v_qty > (SELECT coalesce(sum(g.free), 0) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id) THEN
        RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: more than was issued and is still open on the line' USING ERRCODE = 'P0422';
      END IF;
      INSERT INTO public.material_consumption_lines (tenant_id, branch_id, request_id, consumption_id, request_line_id, item_id, batch_id, quantity, class_used, estimated)
      VALUES (a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, NULL, v_qty, 'bulk', true);
    ELSIF v_qty = 0 THEN
      INSERT INTO public.material_consumption_lines (tenant_id, branch_id, request_id, consumption_id, request_line_id, item_id, batch_id, quantity, class_used, estimated)
      VALUES (a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, NULL, 0, v_l.material_class, false);
    ELSE
      IF v_l.material_class = 'precise' AND v_batch IS NULL AND (SELECT count(*) FROM public.material_batch_ledger(a.tenant_id, r.id) g WHERE g.request_line_id = v_l.id AND g.free > 0) > 1 THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: a precise line names its batch' USING ERRCODE = '22023';
      END IF;
      FOR v_al IN SELECT * FROM public.material_allocate(a.tenant_id, r.id, v_l.id, v_batch, v_qty) LOOP
        INSERT INTO public.material_consumption_lines (tenant_id, branch_id, request_id, consumption_id, request_line_id, item_id, batch_id, quantity, class_used, estimated)
        VALUES (a.tenant_id, r.branch_id, r.id, v_id, v_l.id, v_l.item_id, v_al.batch_id, v_al.take, v_l.material_class, false);
      END LOOP;
    END IF;
  END LOOP;
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = a.tenant_id
     AND b.id IN (SELECT c.batch_id FROM public.material_consumption_lines c WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id) ORDER BY b.id FOR UPDATE;
  PERFORM 1 FROM public.batch_holdings h WHERE h.tenant_id = a.tenant_id AND h.depot_id = r.room_depot_id
     AND h.batch_id IN (SELECT c.batch_id FROM public.material_consumption_lines c WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id) ORDER BY h.id FOR UPDATE;
  -- 0190: what is used beyond the sealed stock came from the open vial, which must have been within its use-by when the treatment started.
  -- A vial whose disposal waits is refused by material_vial_take; its decision cannot commit in between (tenant_actor_lock: one command per
  -- tenant at a time).
  v_at := coalesce((SELECT max(x.started_at) FROM public.treatment_executions x WHERE x.tenant_id = r.tenant_id AND x.visit_id = r.visit_id
                       AND (x.material_request_id = r.id OR x.plan_item_id = r.plan_item_id)), clock_timestamp());
  IF EXISTS (SELECT 1 FROM (SELECT c.batch_id, sum(c.quantity) q FROM public.material_consumption_lines c
                             WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id IS NOT NULL GROUP BY c.batch_id) c
               JOIN public.opened_vials v ON v.tenant_id = a.tenant_id AND v.batch_id = c.batch_id AND v.depot_id = r.room_depot_id AND v.state = 'open'
               JOIN public.batch_holdings h ON h.tenant_id = v.tenant_id AND h.batch_id = v.batch_id AND h.depot_id = v.depot_id
              WHERE v.use_by <= v_at AND h.quantity >= c.q AND h.quantity - v.remaining < c.q
                AND NOT EXISTS (SELECT 1 FROM public.stock_disposals d WHERE d.tenant_id = v.tenant_id AND d.vial_id = v.id AND d.state = 'pending_approval')) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: vial_lapsed' USING ERRCODE = 'P0422';
  END IF;
  -- 0217 (STOCK-07): this use takes from an opened vial (material_vial_take empties the open vial first) that another patient already had.
  v_use := (SELECT max(s.patient_use) FROM public.material_vial_shared(a.tenant_id, r.id) s
             WHERE NOT (s.patient_use = 'one' AND s.reason)
               AND EXISTS (SELECT 1 FROM public.material_consumption_lines c WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id = s.batch_id AND c.quantity > 0));
  IF v_use IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: %', CASE v_use WHEN 'tool' THEN 'tool_second_patient' ELSE 'vial_second_patient' END USING ERRCODE = 'P0422';
  END IF;
  FOR v_al IN SELECT c.batch_id, sum(c.quantity) q FROM public.material_consumption_lines c
             WHERE c.tenant_id = a.tenant_id AND c.consumption_id = v_id AND c.batch_id IS NOT NULL GROUP BY c.batch_id ORDER BY c.batch_id LOOP
    PERFORM public.material_vial_take(a.tenant_id, v_al.batch_id, r.room_depot_id, v_al.q);
    PERFORM public.stock_move_depot(a.tenant_id, v_al.batch_id, r.room_depot_id, 'consume', -v_al.q, NULL, 'material_consumption', v_id, a.staff_id, a.role, NULL);
  END LOOP;
  PERFORM public.material_request_settle(a.tenant_id, r.id);
  PERFORM public.audit_append('settings_change', 'material_request', r.id, 'success', 'material_consumed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (r.branch_id, 'StockConsumed', 'material_request', r.id, jsonb_build_object('request_id', r.id, 'consumption_id', v_id));
  RETURN v_id;
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_consume(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.material_consume(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint
-- STOCK-27: a material kept cold goes back to stock only when the pharmacist confirms that it stayed cold; otherwise it is waste.
CREATE OR REPLACE FUNCTION public.material_return_decide(p_return uuid, p_outcome text, p_to uuid, p_cold boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_actor(ARRAY['pharmacist']);
  m public.material_returns;
  r public.material_requests;
  t public.depots;
  v_l record;
  b public.stock_batches;
BEGIN
  SELECT * INTO m FROM public.material_returns x WHERE x.tenant_id = a.tenant_id AND x.id = p_return;
  IF NOT FOUND OR m.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: return not found' USING ERRCODE = 'P0002';
  END IF;
  r := public.material_request_locked(a.tenant_id, a.branch_id, m.request_id);
  SELECT * INTO m FROM public.material_returns x WHERE x.tenant_id = a.tenant_id AND x.id = p_return FOR UPDATE;
  IF m.state <> 'pending' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: return %', m.state USING ERRCODE = '55000';
  END IF;
  IF p_outcome IS NULL OR p_outcome NOT IN ('usable','waste') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: outcome' USING ERRCODE = '22023';
  END IF;
  IF p_outcome = 'usable' THEN
    IF m.condition = 'damaged' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: damaged material is not usable' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO t FROM public.depots d WHERE d.tenant_id = a.tenant_id AND d.branch_id = r.branch_id AND d.id = p_to;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: depot not found' USING ERRCODE = 'P0002';
    END IF;
    IF t.id = r.room_depot_id OR NOT t.active THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: destination depot' USING ERRCODE = '22023';
    END IF;
    IF p_cold IS NOT TRUE AND EXISTS (SELECT 1 FROM public.material_return_lines rl JOIN public.stock_items i ON i.tenant_id = rl.tenant_id AND i.id = rl.item_id
                                       WHERE rl.tenant_id = a.tenant_id AND rl.return_id = m.id AND i.storage IN ('sejuk','dingin')) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: cold_unconfirmed' USING ERRCODE = '22023';
    END IF;
  ELSIF p_to IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: a wasted return names no depot' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.stock_batches x WHERE x.tenant_id = a.tenant_id
     AND x.id IN (SELECT rl.batch_id FROM public.material_return_lines rl WHERE rl.tenant_id = a.tenant_id AND rl.return_id = m.id) ORDER BY x.id FOR UPDATE;
  PERFORM 1 FROM public.batch_holdings h WHERE h.tenant_id = a.tenant_id AND h.depot_id IN (r.room_depot_id, coalesce(t.id, r.room_depot_id))
     AND h.batch_id IN (SELECT rl.batch_id FROM public.material_return_lines rl WHERE rl.tenant_id = a.tenant_id AND rl.return_id = m.id) ORDER BY h.id FOR UPDATE;
  FOR v_l IN SELECT rl.batch_id, sum(rl.quantity) q FROM public.material_return_lines rl
            WHERE rl.tenant_id = a.tenant_id AND rl.return_id = m.id GROUP BY rl.batch_id ORDER BY rl.batch_id LOOP
    IF p_outcome = 'usable' THEN
      SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = a.tenant_id AND x.id = v_l.batch_id;
      IF public.stock_unfit_reason(b) IS NOT NULL THEN
        RAISE EXCEPTION 'ERR_STOCK_UNFIT: %', public.stock_unfit_reason(b) USING ERRCODE = 'P0422';
      END IF;
      IF coalesce((SELECT h.quantity FROM public.batch_holdings h WHERE h.tenant_id = a.tenant_id AND h.depot_id = r.room_depot_id AND h.batch_id = v_l.batch_id), 0)
         - coalesce((SELECT v.remaining FROM public.opened_vials v WHERE v.tenant_id = a.tenant_id AND v.depot_id = r.room_depot_id AND v.batch_id = v_l.batch_id AND v.state = 'open'), 0) < v_l.q THEN
        RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: not enough sealed stock in the room depot' USING ERRCODE = 'P0422';
      END IF;
      PERFORM public.stock_move_depot(a.tenant_id, v_l.batch_id, r.room_depot_id, 'return', -v_l.q, NULL, 'material_return', m.id, a.staff_id, a.role, 'out');
      PERFORM public.stock_move_depot(a.tenant_id, v_l.batch_id, t.id, 'return', v_l.q, NULL, 'material_return', m.id, a.staff_id, a.role, 'in');
    ELSE
      PERFORM public.material_vial_take(a.tenant_id, v_l.batch_id, r.room_depot_id, v_l.q);
      PERFORM public.stock_move_depot(a.tenant_id, v_l.batch_id, r.room_depot_id, 'waste', -v_l.q, NULL, 'material_return', m.id, a.staff_id, a.role, NULL);
    END IF;
  END LOOP;
  UPDATE public.material_returns SET state = p_outcome, cold_confirmed = CASE WHEN p_outcome = 'usable' THEN p_cold END, to_depot_id = CASE WHEN p_outcome = 'usable' THEN t.id END,
         decided_by = a.staff_id, decided_as = a.role, decided_at = clock_timestamp()
   WHERE tenant_id = m.tenant_id AND id = m.id;
  PERFORM public.material_request_settle(a.tenant_id, r.id);
  PERFORM public.audit_append('settings_change', 'material_return', m.id, 'success', 'material_return_' || p_outcome);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (r.branch_id, CASE WHEN p_outcome = 'usable' THEN 'StockReturned' ELSE 'StockWasted' END, 'material_request', r.id,
          jsonb_build_object('request_id', r.id, 'return_id', m.id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_return_decide(uuid, text, uuid, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.material_return_decide(uuid, text, uuid, boolean) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.material_return_decide(p_return uuid, p_outcome text, p_to uuid) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.material_return_decide(p_return, p_outcome, p_to, NULL::boolean)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_return_decide(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.material_return_decide(uuid, text, uuid) TO clinic_app;
