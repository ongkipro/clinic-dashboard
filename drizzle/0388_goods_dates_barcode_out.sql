-- 0388_goods_dates_barcode_out: g-goods. REVIEW_REQUIRED (R3: stock, ledger posting).
-- Expand-only: three empty columns on stock_items, two new tables, new functions, and new bodies on top of the live ones.
-- 1. How long a registration number holds (Peraturan BPOM 20/2026 art. 45 to 47: a cosmetic notification lasts at most 3 years). It only warns. Stopping the sale of an
--    ended product is prepared and OFF: the clinic's own pharmacist switches it on, and it works only together with the clinic's start date (pharmacy_rule_starts).
-- 2. A barcode per item, unique in the clinic. 3. Goods that broke or that the clinic used itself (stock_outs). The expense account is provisional.
ALTER TABLE "stock_items" ADD COLUMN "registration_until" date;--> statement-breakpoint
ALTER TABLE "stock_items" ADD COLUMN "registration_checked_on" date;--> statement-breakpoint
ALTER TABLE "stock_items" ADD COLUMN "barcode" text;--> statement-breakpoint
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_registration_dates_check" CHECK (("stock_items"."registration_until" is null and "stock_items"."registration_checked_on" is null) or "stock_items"."registration_no" is not null);--> statement-breakpoint
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_barcode_check" CHECK ("stock_items"."barcode" is null or "stock_items"."barcode" ~ '^[A-Z0-9][A-Z0-9._/-]{3,47}$');--> statement-breakpoint
CREATE UNIQUE INDEX "stock_items_barcode_key" ON "stock_items" USING btree ("tenant_id","barcode");--> statement-breakpoint
CREATE TABLE "registration_end_choices" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"active" boolean NOT NULL,
	"command_key" text NOT NULL,
	"by" uuid NOT NULL,
	"as" text NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "registration_end_choices_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "registration_end_choices_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "registration_end_choices_check" CHECK ("registration_end_choices"."as" = 'pharmacist' and "registration_end_choices"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
CREATE INDEX "registration_end_choices_at_idx" ON "registration_end_choices" USING btree ("tenant_id","at");--> statement-breakpoint
ALTER TABLE "registration_end_choices" ADD CONSTRAINT "registration_end_choices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registration_end_choices" ADD CONSTRAINT "registration_end_choices_by_fk" FOREIGN KEY ("tenant_id","by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.registration_end_choices ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.registration_end_choices', 'tenant-shared', 'pharmacy', '{}', 'registration_end_set (src/modules/inventory/groups.ts)', 'none (the whole clinic)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.registration_end_choices', 'never');--> statement-breakpoint
CREATE TRIGGER registration_end_choices_no_truncate BEFORE TRUNCATE ON public.registration_end_choices FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.registration_end_choices ENABLE ALWAYS TRIGGER registration_end_choices_no_truncate;--> statement-breakpoint
CREATE TRIGGER registration_end_choices_immutable BEFORE UPDATE OR DELETE ON public.registration_end_choices FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.registration_end_choices ENABLE ALWAYS TRIGGER registration_end_choices_immutable;--> statement-breakpoint
CREATE TABLE "stock_outs" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"depot_id" uuid NOT NULL,
	"quantity" numeric NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"value_rupiah" bigint NOT NULL,
	"command_key" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_as" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "stock_outs_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "stock_outs_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "stock_outs_check" CHECK ("stock_outs"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "stock_outs"."recorded_as" = 'pharmacist' and "stock_outs"."reason" in ('broken','clinic_use')
      and "stock_outs"."quantity" > 0 and scale("stock_outs"."quantity") <= 4 and "stock_outs"."value_rupiah" >= 0 and ("stock_outs"."note" is null or length(btrim("stock_outs"."note")) between 3 and 300))
);
--> statement-breakpoint
ALTER TABLE "stock_outs" ADD CONSTRAINT "stock_outs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_outs" ADD CONSTRAINT "stock_outs_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."stock_batches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_outs" ADD CONSTRAINT "stock_outs_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."stock_items"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_outs" ADD CONSTRAINT "stock_outs_depot_fk" FOREIGN KEY ("tenant_id","branch_id","depot_id") REFERENCES "public"."depots"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_outs" ADD CONSTRAINT "stock_outs_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_outs_branch_idx" ON "stock_outs" USING btree ("tenant_id","branch_id","recorded_at");--> statement-breakpoint
ALTER TABLE public.stock_outs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY stock_outs_read ON public.stock_outs FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','auditor','manager','pharmacist']) AND public.stock_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.stock_outs TO clinic_app;--> statement-breakpoint
CREATE POLICY stock_outs_operator_read ON public.stock_outs FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.stock_outs', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.stock_outs TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.stock_outs', 'branch-scoped', 'inventory', '{owner,auditor,manager,pharmacist}', 'stock_take_out (src/modules/inventory/outs)', 'the batch''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_outs', 'personal');--> statement-breakpoint
CREATE TRIGGER stock_outs_no_truncate BEFORE TRUNCATE ON public.stock_outs FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_outs ENABLE ALWAYS TRIGGER stock_outs_no_truncate;--> statement-breakpoint
CREATE TRIGGER stock_outs_immutable BEFORE UPDATE OR DELETE ON public.stock_outs FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_outs ENABLE ALWAYS TRIGGER stock_outs_immutable;--> statement-breakpoint

-- ── 1. How long a number holds ──
CREATE FUNCTION public.registration_today() RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date $$;--> statement-breakpoint
CREATE FUNCTION public.registration_end_on(p_tenant uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT c.active FROM public.registration_end_choices c WHERE c.tenant_id = p_tenant ORDER BY c.at DESC, c.id DESC LIMIT 1), false)
$$;--> statement-breakpoint
-- The pharmacist's own choice, with name and date; off again by the same hand.
CREATE FUNCTION public.registration_end_set(p_key text, p_active boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  v_id uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_active IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: choice' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('registration_end:' || a.tenant_id::text, 0));
  IF public.registration_end_on(a.tenant_id) = p_active THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: choice_same' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.registration_end_choices (tenant_id, active, command_key, by, "as") VALUES (a.tenant_id, p_active, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'registration_end_choice', v_id, 'success', CASE WHEN p_active THEN 'registration_end_on' ELSE 'registration_end_off' END);
  RETURN v_id;
END
$$;--> statement-breakpoint
-- Peringatan Stok: active items whose number ends within 90 days or has ended, with what is left at the branch (p_branch null: every branch of a clinic-wide role).
CREATE FUNCTION public.stock_registration_dates(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := CASE WHEN p_branch IS NULL AND a.role NOT IN ('manager','pharmacist') THEN NULL ELSE public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch) END;
  v_today date := public.registration_today();
BEGIN
  IF v_branch IS NOT NULL AND NOT public.stock_readable(a.tenant_id, v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', si.id, 'name', lb.name, 'unit', si.unit, 'registration_no', si.registration_no, 'until', si.registration_until,
                            'days_left', si.registration_until - v_today, 'checked_on', si.registration_checked_on, 'quantity', q.v) ORDER BY si.registration_until, lb.name, si.id)
                     FROM public.stock_items si CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
                     CROSS JOIN LATERAL (SELECT coalesce(sum(b.quantity), 0) AS v FROM public.stock_batches b
                                          WHERE b.tenant_id = si.tenant_id AND b.item_id = si.id AND (v_branch IS NULL OR b.branch_id = v_branch)) q
                    WHERE si.tenant_id = a.tenant_id AND si.active AND si.registration_until <= v_today + 90), '[]'::jsonb);
END
$$;--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('stock_registration', 'Izin edar produk hampir habis atau sudah habis', '{pharmacist,purchasing}', '{stock_item}', false);--> statement-breakpoint
-- Daily, unbound worker connection only: 90 days before, 30 days before and after the end, once each, per branch that still holds the item.
CREATE FUNCTION public.stock_registration_scan_tenant(p_tenant uuid, p_at timestamptz DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_at timestamptz := coalesce(p_at, clock_timestamp());
  v_day date := (v_at AT TIME ZONE 'Asia/Jakarta')::date;
  v_n integer;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'stock_registration_scan_tenant runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('stock_registration_scan:' || p_tenant::text, 0));
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, created_at)
  SELECT si.tenant_id, t.key, r.role, b.id, 'stock_item', si.id, v_at
    FROM public.stock_items si
    CROSS JOIN LATERAL (SELECT CASE WHEN v_day > si.registration_until THEN si.registration_until + 1 WHEN v_day >= si.registration_until - 30 THEN si.registration_until - 30
                                    WHEN v_day >= si.registration_until - 90 THEN si.registration_until - 90 END AS since) s
    JOIN public.branches b ON b.tenant_id = si.tenant_id
    JOIN public.notification_types t ON t.key = 'stock_registration'
    CROSS JOIN LATERAL unnest(t.recipient_roles) AS r(role)
   WHERE si.tenant_id = p_tenant AND si.active AND s.since IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.stock_batches x WHERE x.tenant_id = si.tenant_id AND x.branch_id = b.id AND x.item_id = si.id AND x.quantity > 0)
     AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.tenant_id = si.tenant_id AND n.type = t.key AND n.subject_id = si.id AND n.branch_id = b.id AND n.recipient_role = r.role
                        AND n.created_at >= s.since::timestamp AT TIME ZONE 'Asia/Jakarta');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;--> statement-breakpoint
-- stock_item_incomplete (from 0253): 'ended', only while the pharmacist's choice is on
CREATE OR REPLACE FUNCTION public.stock_item_incomplete(si public.stock_items) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = si.tenant_id AND ci.id = si.catalog_item_id AND ci.kind = 'product') THEN NULL
              WHEN g.v IS NULL THEN 'group' WHEN g.v = 'compounded' THEN NULL WHEN NULLIF(btrim(coalesce(si.registration_no, '')), '') IS NULL THEN 'number'
              WHEN public.registration_group(si.registration_no) <> g.v THEN 'mismatch'
              WHEN si.registration_until < public.registration_today() AND public.registration_end_on(si.tenant_id) THEN 'ended' END
    FROM (SELECT public.stock_item_group(si.tenant_id, si.id) AS v) g
$$;--> statement-breakpoint
-- stock_item_profile_json (from 0328): the dates
CREATE OR REPLACE FUNCTION public.stock_item_profile_json(si public.stock_items) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('item_id', si.id, 'code', lb.code, 'name', lb.name, 'kind', lb.kind, 'unit', si.unit, 'registration_no', si.registration_no, 'registration_until', si.registration_until, 'registration_checked_on', si.registration_checked_on,
      'registration_days', si.registration_until - public.registration_today(),
      'suggested', public.registration_group(si.registration_no), 'class', public.registration_class(si.registration_no), 'incomplete', public.stock_item_incomplete(si), 'group', x.product_group, 'injectable', coalesce(x.injectable, false),
      'counts_injectable', coalesce(x.injectable, false) OR si.toxin OR si.high_value OR si.vial_size IS NOT NULL, 'no_pack_number', coalesce(x.no_pack_number, false) AND btrim(coalesce(si.registration_no, '')) = '',
      'maker', x.maker, 'form', x.form, 'strength', x.strength, 'pack_content', x.pack_content, 'at', x.at,
      'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = si.tenant_id AND s.id = x.by))
    FROM public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
    LEFT JOIN LATERAL (SELECT y.* FROM public.stock_item_profiles y WHERE y.tenant_id = si.tenant_id AND y.item_id = si.id ORDER BY y.at DESC, y.id DESC LIMIT 1) x ON true
$$;--> statement-breakpoint
-- stock_item_profile_list (from 0365): the choice
CREATE OR REPLACE FUNCTION public.stock_item_profile_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role <> 'facility_head' THEN
    a := public.stock_reader();
  END IF;
  RETURN jsonb_build_object('role', a.role,
    'ended_stop', (SELECT jsonb_build_object('active', c.active, 'at', c.at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.by))
                     FROM public.registration_end_choices c WHERE c.tenant_id = a.tenant_id ORDER BY c.at DESC, c.id DESC LIMIT 1),
    'start', (SELECT jsonb_build_object('starts_on', r.starts_on, 'active', r.active, 'at', r.at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.by))
                FROM public.pharmacy_rule_starts r WHERE r.tenant_id = a.tenant_id ORDER BY r.at DESC, r.id DESC LIMIT 1),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'pharmacist', public.branch_pharmacist(b.tenant_id, b.id, false), 'sipa', public.branch_pharmacist(b.tenant_id, b.id, true),
                                    'cosmetics', public.cosmetic_handover_on(b.tenant_id, b.id), 'at', c.at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.by)) ORDER BY b.name, b.id)
                            FROM public.branches b LEFT JOIN LATERAL (SELECT x.* FROM public.cosmetic_handover_choices x WHERE x.tenant_id = b.tenant_id AND x.branch_id = b.id ORDER BY x.at DESC, x.id DESC LIMIT 1) c ON true
                           WHERE b.tenant_id = a.tenant_id AND (a.role NOT IN ('manager','pharmacist','facility_head') OR b.id = a.branch_id)), '[]'::jsonb),
    'rows', coalesce((SELECT jsonb_agg(x.j ORDER BY (x.j ->> 'incomplete') IS NULL, lower(x.j ->> 'name'), x.j ->> 'item_id')
                        FROM (SELECT public.stock_item_profile_json(si) j FROM public.stock_items si JOIN public.catalog_items ci ON ci.tenant_id = si.tenant_id AND ci.id = si.catalog_item_id AND ci.kind = 'product'
                               WHERE si.tenant_id = a.tenant_id AND si.active) x), '[]'::jsonb));
END
$function$;--> statement-breakpoint
-- stock_item_save (from 0329): the dates and the barcode
CREATE OR REPLACE FUNCTION public.stock_item_save(p_item uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing','admin_pusat'], 'configuration', NULL);
  i public.stock_items;
  v_cat uuid;
  v_id uuid;
  v_vial numeric;
  v_hours integer;
  v_source text := NULLIF(btrim(coalesce(p ->> 'opened_use_source', '')), '');
  v_asked boolean;
  t record := public.toxin_hours();
  v_pack numeric;
  v_toxin boolean;
  v_high boolean;
  v_why text := NULLIF(btrim(p ->> 'mark_reason'), '');
  v_m record;
  o public.stock_items;
  n public.stock_items;
  v_number text := NULLIF(btrim(p ->> 'registration_no'), '');
  v_until date;
  v_checked date;
  v_barcode text;
  v_index text;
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
    v_until := NULLIF(btrim(p ->> 'registration_until'), '')::date;
    v_checked := NULLIF(btrim(p ->> 'registration_checked_on'), '')::date;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: vial' USING ERRCODE = '22023';
            WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: registration_date' USING ERRCODE = '22023';
  END;
  -- the check of stock_item_marks, before anything is written (a removal without any reason is refused below)
  IF v_why IS NOT NULL AND length(v_why) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: mark_reason' USING ERRCODE = '22023';
  END IF;
  IF length(v_source) NOT BETWEEN 5 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: opened_use_source' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO i FROM public.stock_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item FOR UPDATE;
  -- g-goods: a key the caller does not send keeps its value; the dates belong to the number, so a new number without dates has none.
  IF NOT p ? 'registration_until' AND v_number IS NOT DISTINCT FROM i.registration_no THEN v_until := i.registration_until; END IF;
  IF NOT p ? 'registration_checked_on' AND v_number IS NOT DISTINCT FROM i.registration_no THEN v_checked := i.registration_checked_on; END IF;
  v_barcode := CASE WHEN p ? 'barcode' THEN upper(NULLIF(btrim(p ->> 'barcode'), '')) ELSE i.barcode END;
  IF v_number IS NULL THEN v_until := NULL; v_checked := NULL; END IF;
  IF v_until NOT BETWEEN '2000-01-01' AND '2100-12-31' OR v_checked NOT BETWEEN '2000-01-01' AND public.registration_today() AND v_checked IS DISTINCT FROM i.registration_checked_on THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: registration_date' USING ERRCODE = '22023';
  END IF;
  IF v_barcode !~ '^[A-Z0-9][A-Z0-9._/-]{3,47}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: barcode' USING ERRCODE = '22023';
  END IF;
  -- while ended products are stopped, only the pharmacist moves the date that stops them
  IF a.role <> 'pharmacist' AND i.id IS NOT NULL AND v_until IS DISTINCT FROM i.registration_until AND public.registration_end_on(a.tenant_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: pharmacist_date' USING ERRCODE = '42501';
  END IF;
  v_source := CASE WHEN p ? 'opened_use_source' THEN v_source ELSE i.opened_use_source END;
  v_asked := coalesce(v_toxin, i.toxin, false) AND (i.id IS NULL OR NOT i.toxin OR v_hours IS DISTINCT FROM i.opened_use_hours OR v_source IS DISTINCT FROM i.opened_use_source);
  IF v_asked AND v_hours > t.maximum THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: toxin_hours' USING ERRCODE = '22023';
  ELSIF v_asked AND v_hours > t.proposal AND a.role <> 'pharmacist' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: toxin_pharmacist' USING ERRCODE = '42501';
  ELSIF v_asked AND v_hours > t.proposal AND v_source IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: toxin_source' USING ERRCODE = '22023';
  END IF;
  IF p_item IS NULL THEN
    v_cat := NULLIF(p ->> 'catalog_item_id', '')::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = a.tenant_id AND ci.id = v_cat AND ci.kind IN ('material','product')
                     AND EXISTS (SELECT 1 FROM public.catalog_versions cv WHERE cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active')) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: catalog item not found' USING ERRCODE = 'P0002';
    END IF;
    BEGIN
      INSERT INTO public.stock_items (tenant_id, catalog_item_id, unit, vial_size, opened_use_hours, storage, registration_no, high_value, active, created_by, updated_by,
                                      purchase_unit, pack_size, toxin, patient_use, opened_use_source, registration_until, registration_checked_on, barcode)
      VALUES (a.tenant_id, v_cat, btrim(p ->> 'unit'), v_vial, v_hours, coalesce(p ->> 'storage', 'ruang'), NULLIF(btrim(p ->> 'registration_no'), ''),
              coalesce(v_high, false), coalesce((p ->> 'active')::boolean, true), a.staff_id, a.staff_id,
              NULLIF(btrim(p ->> 'purchase_unit'), ''), v_pack, coalesce(v_toxin, false), NULLIF(p ->> 'patient_use', ''), v_source, v_until, v_checked, v_barcode)
      RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_index = CONSTRAINT_NAME;
      IF v_index = 'stock_items_barcode_key' THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: barcode_used' USING ERRCODE = '22023';
      END IF;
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
    o := i;
    o.toxin := false; -- the mark must not cover a changed number: it can be taken off later
    n := o;
    n.registration_no := NULLIF(btrim(p ->> 'registration_no'), '');
    IF a.role <> 'pharmacist' AND n.registration_no IS DISTINCT FROM i.registration_no
       AND (public.stock_item_medicine(o) AND NOT public.stock_item_medicine(n)
            OR coalesce(btrim(i.registration_no), '') = '' AND (SELECT x.no_pack_number FROM public.stock_item_profiles x WHERE x.tenant_id = i.tenant_id AND x.item_id = i.id ORDER BY x.at DESC, x.id DESC LIMIT 1)) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: pharmacist_number' USING ERRCODE = '42501';
    END IF;
    -- 0217: a key the caller does not send keeps its value. A mark is only removed with a reason (STOCK-12).
    v_toxin := coalesce(v_toxin, i.toxin);
    v_high := coalesce(v_high, i.high_value);
    IF (i.toxin AND NOT v_toxin OR i.high_value AND NOT v_high) AND length(coalesce(v_why, '')) NOT BETWEEN 3 AND 300 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: mark_reason' USING ERRCODE = '22023';
    END IF;
    BEGIN
      UPDATE public.stock_items SET unit = btrim(p ->> 'unit'), vial_size = v_vial, opened_use_hours = v_hours, opened_use_source = v_source, storage = coalesce(p ->> 'storage', 'ruang'),
             registration_no = NULLIF(btrim(p ->> 'registration_no'), ''), high_value = v_high, toxin = v_toxin,
             purchase_unit = CASE WHEN p ? 'purchase_unit' THEN NULLIF(btrim(p ->> 'purchase_unit'), '') ELSE i.purchase_unit END,
             pack_size = CASE WHEN p ? 'pack_size' THEN v_pack ELSE i.pack_size END,
             patient_use = CASE WHEN p ? 'patient_use' THEN NULLIF(p ->> 'patient_use', '') ELSE i.patient_use END,
             registration_until = v_until, registration_checked_on = v_checked, barcode = v_barcode,
             active = coalesce((p ->> 'active')::boolean, true), updated_by = a.staff_id, updated_at = clock_timestamp()
       WHERE tenant_id = i.tenant_id AND id = i.id;
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: barcode_used' USING ERRCODE = '22023';
              WHEN check_violation OR not_null_violation OR invalid_text_representation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: item' USING ERRCODE = '22023';
    END;
    v_id := i.id;
    IF v_until IS DISTINCT FROM i.registration_until THEN
      PERFORM public.notification_settle(a.tenant_id, i.id, '{stock_registration}', true);
    END IF;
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
$function$;--> statement-breakpoint
-- ── 2. Barcode ──
-- kasir_counter_items (from 0328): finds a barcode, whole only, and says when a number has ended
CREATE OR REPLACE FUNCTION public.kasir_counter_items(p_branch uuid, p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_reader(p_branch);
  v_q text := NULLIF(btrim(coalesce(p_query, '')), '');
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  IF length(v_q) > 80 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: query' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(x.j ORDER BY x.n) FROM (
      SELECT jsonb_build_object('item_id', ci.id, 'code', ci.code, 'name', cv.name, 'tax_category', cv.tax_category, 'barcode', bi.barcode,
               'ended', CASE WHEN bi.registration_until < public.registration_today() THEN bi.registration_until END,
               'price', public.catalog_branch_price(ci.id, a.branch_id, clock_timestamp())) j, lower(cv.name) n
        FROM public.catalog_items ci JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
        LEFT JOIN public.stock_items bi ON bi.tenant_id = ci.tenant_id AND bi.catalog_item_id = ci.id
       WHERE ci.tenant_id = a.tenant_id AND ci.kind = 'product'
         AND EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = ci.tenant_id AND si.catalog_item_id = ci.id AND si.active
                        AND NOT public.stock_item_needs_rx(si.tenant_id, a.branch_id, si.id, clock_timestamp())
                        AND NOT (public.pharmacy_rules_on(ci.tenant_id, a.branch_id, clock_timestamp()) AND public.stock_item_incomplete(si) IS NOT NULL))
         AND NOT public.pharmacy_special(ci.tenant_id, ci.id)
         AND (v_q IS NULL OR strpos(lower(cv.name), lower(v_q)) > 0 OR strpos(lower(ci.code), lower(v_q)) > 0 OR bi.barcode = upper(v_q))
       ORDER BY lower(cv.name) LIMIT 50) x), '[]'::jsonb);
END
$function$;--> statement-breakpoint
-- ── 3. Rusak atau dipakai klinik ──
-- What leaves by the disposal route with a witness, or by a count, never here: medicine, toxin, vials, injectables, high value.
CREATE FUNCTION public.stock_item_no_out(si public.stock_items) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT si.high_value OR si.toxin OR si.vial_size IS NOT NULL OR public.item_is_medicine(si.tenant_id, si.catalog_item_id) OR public.stock_item_medicine(si)
      OR coalesce((SELECT x.injectable FROM public.stock_item_profiles x WHERE x.tenant_id = si.tenant_id AND x.item_id = si.id ORDER BY x.at DESC, x.id DESC LIMIT 1), false)
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_take_out(p_key text, p_batch uuid, p_depot uuid, p_quantity numeric, p_reason text, p_note text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
  b public.stock_batches;
  si public.stock_items;
  t jsonb := public.setting_value_at('SET-43', NULL, clock_timestamp());
  v_note text := NULLIF(btrim(coalesce(p_note, '')), '');
  v_id uuid := public.uuid_generate_v7();
  v_value bigint;
  v_month bigint;
  v_today date;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_quantity IS NULL OR NOT (p_quantity > 0 AND p_quantity <= 1000 AND scale(p_quantity) <= 4)
     OR coalesce(p_reason NOT IN ('broken','clinic_use'), true) OR length(v_note) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: stock_out' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF NOT FOUND OR b.branch_id <> a.branch_id OR NOT EXISTS (SELECT 1 FROM public.depots x WHERE x.tenant_id = b.tenant_id AND x.branch_id = b.branch_id AND x.id = p_depot) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO si FROM public.stock_items x WHERE x.tenant_id = b.tenant_id AND x.id = b.item_id;
  IF public.stock_item_no_out(si) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: out_not_allowed' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.batch_holdings h WHERE h.tenant_id = b.tenant_id AND h.depot_id = p_depot AND h.batch_id = b.id FOR UPDATE;
  PERFORM public.stock_assert_fit_depot(b.tenant_id, b.id, p_depot, p_quantity);
  -- Nobody approves this, so it stays under the limits of SET-43 from which a disposal needs a second person: per event, and per month together with the disposals.
  PERFORM pg_advisory_xact_lock(hashtextextended('stock_disposal:' || a.tenant_id::text || ':' || b.branch_id::text, 0));
  v_value := (SELECT round(p_quantity * c.last_unit_cost)::bigint FROM public.stock_costs c WHERE c.tenant_id = b.tenant_id AND c.branch_id = b.branch_id AND c.item_id = b.item_id);
  IF v_value IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: out_uncosted' USING ERRCODE = '22023';
  END IF;
  v_today := public.stock_local_date(b.tenant_id, b.branch_id, clock_timestamp());
  v_month := coalesce((SELECT sum(x.value_rupiah) FROM public.stock_disposals x WHERE x.tenant_id = b.tenant_id AND x.branch_id = b.branch_id AND x.state IN ('posted','pending_approval')
                          AND date_trunc('month', public.stock_local_date(b.tenant_id, b.branch_id, x.requested_at)) = date_trunc('month', v_today)), 0)
           + coalesce((SELECT sum(x.value_rupiah) FROM public.stock_outs x WHERE x.tenant_id = b.tenant_id AND x.branch_id = b.branch_id
                          AND date_trunc('month', public.stock_local_date(b.tenant_id, b.branch_id, x.recorded_at)) = date_trunc('month', v_today)), 0);
  IF v_value >= (t ->> 'musnah_kedua_kejadian')::bigint OR v_month + v_value >= (t ->> 'musnah_kedua_bulan')::bigint THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: out_value' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.stock_outs (id, tenant_id, branch_id, item_id, batch_id, depot_id, quantity, reason, note, value_rupiah, command_key, recorded_by, recorded_as)
    VALUES (v_id, b.tenant_id, b.branch_id, b.item_id, b.id, p_depot, p_quantity, p_reason, v_note, v_value, p_key, a.staff_id, a.role);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.stock_move_depot(b.tenant_id, b.id, p_depot, 'waste', -p_quantity,
    CASE p_reason WHEN 'broken' THEN 'Rusak atau pecah' ELSE 'Dipakai klinik' END || coalesce(': ' || v_note, ''), 'stock_out', v_id, a.staff_id, a.role, NULL);
  PERFORM public.audit_append('settings_change', 'stock_out', v_id, 'success', 'stock_taken_out');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (b.branch_id, 'StockTakenOut', 'stock_out', v_id, jsonb_build_object('out_id', v_id));
  RETURN v_id;
END
$$;--> statement-breakpoint
-- For the pharmacist on Kartu Stok: whether this item may leave this way, and the fit batches at the active branch with their depots. NULL for the other readers.
CREATE FUNCTION public.stock_out_options(p_item uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  si public.stock_items;
BEGIN
  IF a.role <> 'pharmacist' OR a.branch_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO si FROM public.stock_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item;
  IF si.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('allowed', NOT public.stock_item_no_out(si),
    'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id', b.id, 'depot_id', h.depot_id, 'depot', d.name, 'batch_no', b.batch_no, 'expiry', b.expiry, 'held', h.quantity) ORDER BY b.expiry, b.id, d.name, d.id)
                           FROM public.batch_holdings h JOIN public.stock_batches b ON b.tenant_id = h.tenant_id AND b.id = h.batch_id JOIN public.depots d ON d.tenant_id = h.tenant_id AND d.id = h.depot_id
                          WHERE h.tenant_id = si.tenant_id AND h.branch_id = a.branch_id AND b.item_id = si.id AND h.quantity > 0 AND public.stock_unfit_reason(b) IS NULL), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- ledger_post_event (from 0356): StockTakenOut, waste as the samples
CREATE OR REPLACE FUNCTION public.ledger_post_event(p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  e public.domain_events;
  p jsonb;
BEGIN
  SELECT * INTO e FROM public.domain_events x WHERE x.id = p_event;
  IF e.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: event' USING ERRCODE = 'P0002';
  END IF;
  -- a bound caller (the consumer binds the event's tenant) may only post its own tenant's events
  IF public.app_tenant_id() IS DISTINCT FROM e.tenant_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: event of another tenant' USING ERRCODE = '42501';
  END IF;
  p := e.payload;
  RETURN CASE e.type
    WHEN 'PaymentAllocated' THEN public.ledger_rule_payment_allocated(e.tenant_id, (p ->> 'allocation_id')::uuid, e.id)
    WHEN 'PaymentMethodCorrected' THEN public.ledger_rule_method_corrected(e.tenant_id, (p ->> 'correction_id')::uuid, e.id) -- 0356
    WHEN 'TreatmentFinished' THEN public.ledger_rule_treatment_finished(e.tenant_id, (p ->> 'execution_id')::uuid, e.id)
    WHEN 'SessionRedeemed' THEN public.ledger_rule_session_redeemed(e.tenant_id, (p ->> 'session_id')::uuid, e.id)
    WHEN 'ConsultationFeeCharged' THEN public.ledger_rule_consultation_charged(e.tenant_id, (p ->> 'invoice_line_id')::uuid, e.id)
    WHEN 'MedicationDispensed' THEN public.ledger_rule_product_handed(e.tenant_id, (p ->> 'dispensing_id')::uuid, e.id) -- P03
    WHEN 'MedicineCompounded' THEN public.ledger_rule_stock(e.tenant_id, 'compounding', (p ->> 'compounding_id')::uuid, 'consume', e.id) -- 0253 (P17)
    WHEN 'StockSampled' THEN public.ledger_rule_stock(e.tenant_id, 'stock_sample', (p ->> 'sample_id')::uuid, 'waste', e.id) -- P03 (0233)
    WHEN 'StockTakenOut' THEN public.ledger_rule_stock(e.tenant_id, 'stock_out', (p ->> 'out_id')::uuid, 'waste', e.id) -- g-goods
    WHEN 'ProductHandedOver' THEN public.ledger_rule_product_handed(e.tenant_id, (p ->> 'dispensing_id')::uuid, e.id)
    WHEN 'BalanceToppedUp' THEN public.ledger_rule_balance_topped_up(e.tenant_id, (p ->> 'entry_id')::uuid, e.id)
    WHEN 'BalanceMoved' THEN public.ledger_rule_balance_moved(e.tenant_id, (p ->> 'entry_id')::uuid, e.id)
    WHEN 'CommissionTaxCorrected' THEN public.ledger_rule_commission_tax(e.tenant_id, (p ->> 'correction_id')::uuid, e.id) -- 0349 (T1b)
    WHEN 'BalanceVatMoved' THEN public.ledger_rule_balance_vat(e.tenant_id, (p ->> 'move_id')::uuid, e.id) -- 0339 (T8)
    WHEN 'ReceivableCreated' THEN public.ledger_rule_receivable_created(e.tenant_id, (p ->> 'receivable_id')::uuid, e.id)
    WHEN 'ReceivableCollected' THEN public.ledger_rule_receivable_collected(e.tenant_id, (p ->> 'payment_id')::uuid, e.id)
    WHEN 'ReceivableWrittenOff' THEN public.ledger_rule_receivable_written_off(e.tenant_id, (p ->> 'write_off_id')::uuid, e.id)
    WHEN 'BookingDepositReceived' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'received', e.id)
    WHEN 'BookingDepositApplied' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'applied', e.id)
    WHEN 'BookingDepositForfeited' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'forfeited', e.id)
    WHEN 'BookingDepositRefunded' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'refunded', e.id)
    WHEN 'RefundPaid' THEN public.ledger_rule_refund_paid(e.tenant_id, (p ->> 'refund_id')::uuid, e.id)
    WHEN 'ProductReturned' THEN public.ledger_rule_product_returned(e.tenant_id, (p ->> 'refund_id')::uuid, e.id)
    WHEN 'StockConsumed' THEN public.ledger_rule_stock(e.tenant_id, 'material_consumption', (p ->> 'consumption_id')::uuid, 'consume', e.id)
    WHEN 'StockWasted' THEN coalesce(public.ledger_rule_stock(e.tenant_id, 'material_waste', (p ->> 'waste_id')::uuid, 'waste', e.id),
                                     public.ledger_rule_stock(e.tenant_id, 'material_return', (p ->> 'return_id')::uuid, 'waste', e.id))
    -- 0147 (E2-04): a pharmacy disposal, Dr waste_expense / Cr inventory at the value of its `waste` movements.
    WHEN 'StockDisposed' THEN public.ledger_rule_stock(e.tenant_id, 'stock_disposal', (p ->> 'disposal_id')::uuid, 'waste', e.id)
    -- 0150 (HYG-AUDIT-7): a receipt outside the PO path, Dr inventory / Cr grni or opening equity at its movement value.
    WHEN 'StockReceived' THEN public.ledger_rule_stock_received(e.tenant_id, (p ->> 'batch_id')::uuid, e.id)
    -- 0171 (HYG-AUDIT-21): a stock-count variance, net per count: shortage Dr waste_expense / Cr inventory, surplus the reverse.
    WHEN 'StockAdjusted' THEN public.ledger_rule_stock_adjusted(e.tenant_id, (p ->> 'count_id')::uuid, e.id)
    WHEN 'CommissionAccrued' THEN public.ledger_rule_commission(e.tenant_id, 'accrued', (p ->> 'entitlement_id')::uuid, e.id)
    WHEN 'CommissionAdjusted' THEN public.ledger_rule_commission(e.tenant_id, 'adjusted', (p ->> 'adjustment_id')::uuid, e.id)
    WHEN 'CommissionPaid' THEN public.ledger_rule_commission(e.tenant_id, 'paid', (p ->> 'batch_id')::uuid, e.id)
    WHEN 'StockTransferred' THEN public.ledger_rule_stock_transferred(e.tenant_id, (p ->> 'transfer_id')::uuid, p ->> 'state', e.id)
    WHEN 'GoodsReceived' THEN public.ledger_rule_goods_received(e.tenant_id, (p ->> 'receipt_id')::uuid, e.id)
    WHEN 'GoodsReceiptReversed' THEN public.ledger_rule_goods_receipt_reversed(e.tenant_id, (p ->> 'receipt_id')::uuid, e.id) -- N09 (0234)
    WHEN 'SupplierInvoiceRecorded' THEN public.ledger_rule_supplier_invoice(e.tenant_id, (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'ExpenseRecorded' THEN public.ledger_rule_expense(e.tenant_id, (p ->> 'expense_id')::uuid, false, e.id)
    WHEN 'ExpenseReversed' THEN public.ledger_rule_expense(e.tenant_id, (p ->> 'expense_id')::uuid, true, e.id)
    WHEN 'SupplierPaymentAllocated' THEN public.ledger_rule_supplier_payment(e.tenant_id, (p ->> 'payment_id')::uuid, (p ->> 'invoice_id')::uuid, false, e.id)
    WHEN 'SupplierPaymentReversed' THEN public.ledger_rule_supplier_payment(e.tenant_id, (p ->> 'payment_id')::uuid, NULL, true, e.id)
    WHEN 'SupplierReturned' THEN public.ledger_rule_supplier_returned(e.tenant_id, (p ->> 'return_id')::uuid, e.id)
    WHEN 'SupplierCreditApplied' THEN public.ledger_rule_supplier_credit(e.tenant_id, (p ->> 'credit_note_id')::uuid, (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'InvoiceVoided' THEN public.ledger_rule_reversal(e.tenant_id, 'InvoiceVoided', (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'SupplierInvoiceReversed' THEN public.ledger_rule_reversal(e.tenant_id, 'SupplierInvoiceReversed', (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'SupplierCreditReversed' THEN public.ledger_rule_reversal(e.tenant_id, 'SupplierCreditReversed', (p ->> 'credit_note_id')::uuid, e.id)
    WHEN 'InvoiceIssued' THEN public.ledger_wake_visit(e.tenant_id,
      (SELECT i.visit_id FROM public.invoices i WHERE i.tenant_id = e.tenant_id AND i.id = (p ->> 'invoice_id')::uuid))
    WHEN 'ApprovalDecided' THEN CASE WHEN p ->> 'approval_type' IN ('cash_shift_variance','petty_cash_variance') THEN -- P13
      CASE WHEN p ->> 'outcome' = 'approved' THEN public.ledger_rule_cash_difference(e.tenant_id, p ->> 'subject_kind', (p ->> 'subject_id')::uuid, e.id) END
      WHEN p ->> 'approval_type' = 'manual_discount' AND p ->> 'subject_kind' = 'invoice_line' THEN
      public.ledger_wake_visit(e.tenant_id, (SELECT i.visit_id FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                              WHERE l.tenant_id = e.tenant_id AND l.id = (p ->> 'subject_id')::uuid)) END
    WHEN 'OpeningImportApplied' THEN public.ledger_rule_opening_import(e.tenant_id, (p ->> 'fact_id')::uuid, e.id)
    WHEN 'OpeningImportReversed' THEN public.ledger_rule_opening_import_reversed(e.tenant_id, (p ->> 'fact_id')::uuid, e.id)
    -- 0174 (HYG-AUDIT-37): Setoran QRIS/EDC, Dr bank (received) + merchant fee expense (fee) / Cr gateway clearing (gross).
    WHEN 'GatewaySettlementReceived' THEN (SELECT public.ledger_rule_gateway_settlement(e.tenant_id, g.id, g.branch_id, g.settled_on, g.gross, g.fee, e.id)
                                             FROM public.gateway_settlements g WHERE g.tenant_id = e.tenant_id AND g.id = (p ->> 'settlement_id')::uuid)
    -- 0207: a package close that moved no money still reverses the VAT of what was never delivered.
    WHEN 'PackageExpired' THEN public.ledger_rule_package_closed(e.tenant_id, (p ->> 'package_id')::uuid, e.id)
    WHEN 'PackageCancelled' THEN public.ledger_rule_package_closed(e.tenant_id, (p ->> 'package_id')::uuid, e.id)
    -- P18: a restored package, and a counted session corrected
    WHEN 'PackageRestored' THEN public.ledger_rule_package_restored(e.tenant_id, (p ->> 'package_id')::uuid, e.id)
    WHEN 'SessionReversed' THEN public.ledger_rule_session_reversed(e.tenant_id, (p ->> 'reversal_id')::uuid, e.id)
    -- 0256 (P12)
    WHEN 'SupplierCreditWrittenOff' THEN public.ledger_rule_supplier_write_off(e.tenant_id, (p ->> 'return_id')::uuid, e.id)
    WHEN 'SupplierCreditNoteRecorded' THEN public.ledger_rule_supplier_credit_note(e.tenant_id, (p ->> 'credit_note_id')::uuid, e.id)
    WHEN 'SupplierCreditRefunded' THEN public.ledger_rule_supplier_credit_refund(e.tenant_id, (p ->> 'refund_id')::uuid, false, e.id)
    WHEN 'SupplierCreditRefundReversed' THEN public.ledger_rule_supplier_credit_refund(e.tenant_id, (p ->> 'refund_id')::uuid, true, e.id)
    WHEN 'HandoverSettled' THEN public.ledger_rule_handover_settled(e.tenant_id, (p ->> 'settlement_id')::uuid, e.id)
    WHEN 'VatInputCredited' THEN public.ledger_rule_vat_input(e.tenant_id, (p ->> 'credit_id')::uuid, e.id)
    WHEN 'CashMoved' THEN public.ledger_rule_cash_move(e.tenant_id, (p ->> 'move_id')::uuid, e.id) -- P13
    WHEN 'StaffDebtDecided' THEN public.ledger_rule_staff_debt(e.tenant_id, (p ->> 'decision_id')::uuid, e.id) -- P11
    ELSE NULL END;
END
$function$;--> statement-breakpoint
UPDATE public.event_consumers SET event_types = (SELECT array_agg(DISTINCT x) FROM unnest(event_types || ARRAY['StockTakenOut']) AS x) WHERE name = 'ledger.posting';--> statement-breakpoint
-- stock_journal_export (from 0282): the word for it
CREATE OR REPLACE FUNCTION public.stock_journal_export(p_from date, p_to date, p_branch uuid) RETURNS SETOF text[]
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
                         WHEN 'manual' THEN 'Catatan manual' WHEN 'compounding' THEN 'Racikan' WHEN 'dispensing' THEN 'Penyerahan obat atau produk' WHEN 'refund' THEN 'Barang kembali dari refund'
                         WHEN 'depot_transfer' THEN 'Transfer antar gudang' WHEN 'transfer_decision' THEN 'Keputusan selisih transfer' WHEN 'vial_lapsed' THEN 'Vial lewat batas pakai' WHEN 'supplier_return' THEN 'Retur ke pemasok' ELSE replace(m.source_kind, '_', ' ') END,
      m.item_id::text, m.batch_id::text, m.source_id::text]
    FROM public.stock_movements m JOIN public.branches b ON b.tenant_id = m.tenant_id AND b.id = m.branch_id JOIN public.stock_items i ON i.tenant_id = m.tenant_id AND i.id = m.item_id
    JOIN public.stock_batches t ON t.tenant_id = m.tenant_id AND t.id = m.batch_id CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
    LEFT JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
   WHERE m.tenant_id = a.tenant_id AND public.tax_local_date(m.tenant_id, m.created_at, m.branch_id) BETWEEN p_from AND p_to AND (p_branch IS NULL OR m.branch_id = p_branch) ORDER BY m.created_at, m.seq;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.registration_today(), public.registration_end_on(uuid), public.registration_end_set(text, boolean), public.stock_registration_dates(uuid),
  public.stock_registration_scan_tenant(uuid, timestamptz), public.stock_item_no_out(public.stock_items), public.stock_take_out(text, uuid, uuid, numeric, text, text), public.stock_out_options(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.registration_end_set(text, boolean), public.stock_registration_dates(uuid), public.stock_registration_scan_tenant(uuid, timestamptz),
  public.stock_take_out(text, uuid, uuid, numeric, text, text), public.stock_out_options(uuid) TO clinic_app;
