-- 0259_discount_reasons: b-cash-4 (P06, rulebook 23 and 39; PR-72, SET-12, B-02). Every manual discount says why; work that is free because the clinic owes it
-- starts without a bill. Expand-only: a discount written before this migration has no reason row and keeps the rule it started with.

-- ── Why a line was discounted: written once with the line, shown to who asked and who decides ───────────────────────────────────────────────────────
CREATE TABLE "line_discount_reasons" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"invoice_line_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"original_line_id" uuid,
	"waives_fee" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_as" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "line_discount_reasons_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "line_discount_reasons_line_key" UNIQUE("tenant_id","invoice_line_id"),
	CONSTRAINT "line_discount_reasons_check" CHECK ("line_discount_reasons"."reason" in ('touch_up','hadiah','staf','layanan','setia','janji_harga','lain')
      and ("line_discount_reasons"."reason" = 'touch_up') = ("line_discount_reasons"."original_line_id" is not null) and "line_discount_reasons"."original_line_id" is distinct from "line_discount_reasons"."invoice_line_id"
      and ("line_discount_reasons"."note" is null or length(btrim("line_discount_reasons"."note")) between 3 and 200) and ("line_discount_reasons"."reason" <> 'lain' or "line_discount_reasons"."note" is not null)
      and (not "line_discount_reasons"."waives_fee" or "line_discount_reasons"."reason" in ('hadiah','staf')) and "line_discount_reasons"."created_as" in ('owner','manager','fo_cashier','finance'))
);--> statement-breakpoint
ALTER TABLE "line_discount_reasons" ADD CONSTRAINT "line_discount_reasons_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "line_discount_reasons" ADD CONSTRAINT "line_discount_reasons_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "line_discount_reasons" ADD CONSTRAINT "line_discount_reasons_line_fk" FOREIGN KEY ("tenant_id","invoice_line_id") REFERENCES "public"."invoice_lines"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "line_discount_reasons" ADD CONSTRAINT "line_discount_reasons_original_fk" FOREIGN KEY ("tenant_id","original_line_id") REFERENCES "public"."invoice_lines"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "line_discount_reasons" ADD CONSTRAINT "line_discount_reasons_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "line_discount_reasons_original_idx" ON "line_discount_reasons" USING btree ("tenant_id","original_line_id") WHERE "line_discount_reasons"."original_line_id" is not null;--> statement-breakpoint

-- ── A treatment of a visit that is free because it cares for a problem linked to a complaint or an incident (group A). Never a price, never a bill ──────────
CREATE TABLE "visit_free_items" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"plan_item_id" uuid NOT NULL,
	"complaint_id" uuid,
	"incident_id" uuid,
	"value" bigint,
	"command_key" text NOT NULL,
	"marked_by" uuid NOT NULL,
	"marked_as" text NOT NULL,
	"marked_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"withdrawn_by" uuid,
	"withdrawn_as" text,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "visit_free_items_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "visit_free_items_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "visit_free_items_check" CHECK (num_nonnulls("visit_free_items"."complaint_id", "visit_free_items"."incident_id") = 1 and ("visit_free_items"."value" is null or "visit_free_items"."value" >= 0)
      and "visit_free_items"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "visit_free_items"."marked_as" in ('doctor','nurse')
      and num_nonnulls("visit_free_items"."withdrawn_by", "visit_free_items"."withdrawn_as", "visit_free_items"."withdrawn_at") in (0, 3) and ("visit_free_items"."withdrawn_as" is null or "visit_free_items"."withdrawn_as" in ('doctor','nurse')))
);--> statement-breakpoint
ALTER TABLE "visit_free_items" ADD CONSTRAINT "visit_free_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_free_items" ADD CONSTRAINT "visit_free_items_visit_fk" FOREIGN KEY ("tenant_id","branch_id","visit_id") REFERENCES "public"."visits"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_free_items" ADD CONSTRAINT "visit_free_items_plan_item_fk" FOREIGN KEY ("tenant_id","plan_item_id") REFERENCES "public"."plan_items"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_free_items" ADD CONSTRAINT "visit_free_items_complaint_fk" FOREIGN KEY ("tenant_id","complaint_id") REFERENCES "public"."complaint_tasks"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_free_items" ADD CONSTRAINT "visit_free_items_incident_fk" FOREIGN KEY ("tenant_id","incident_id") REFERENCES "public"."clinical_incidents"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_free_items" ADD CONSTRAINT "visit_free_items_marked_by_fk" FOREIGN KEY ("tenant_id","marked_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_free_items" ADD CONSTRAINT "visit_free_items_withdrawn_by_fk" FOREIGN KEY ("tenant_id","withdrawn_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "visit_free_items_live_key" ON "visit_free_items" USING btree ("tenant_id","visit_id","plan_item_id") WHERE "visit_free_items"."withdrawn_at" is null;--> statement-breakpoint
CREATE INDEX "visit_free_items_at_idx" ON "visit_free_items" USING btree ("tenant_id","marked_at");--> statement-breakpoint

ALTER TABLE public.line_discount_reasons ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY line_discount_reasons_read ON public.line_discount_reasons FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.receivable_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.line_discount_reasons TO clinic_app;--> statement-breakpoint
CREATE TRIGGER line_discount_reasons_no_truncate BEFORE TRUNCATE ON public.line_discount_reasons FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.line_discount_reasons ENABLE ALWAYS TRIGGER line_discount_reasons_no_truncate;--> statement-breakpoint

ALTER TABLE public.visit_free_items ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY visit_free_items_read ON public.visit_free_items FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.treatment_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.visit_free_items TO clinic_app;--> statement-breakpoint
CREATE TRIGGER visit_free_items_no_truncate BEFORE TRUNCATE ON public.visit_free_items FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.visit_free_items ENABLE ALWAYS TRIGGER visit_free_items_no_truncate;--> statement-breakpoint
CREATE TRIGGER line_discount_reasons_immutable BEFORE UPDATE OR DELETE ON public.line_discount_reasons FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.line_discount_reasons ENABLE ALWAYS TRIGGER line_discount_reasons_immutable;--> statement-breakpoint
CREATE POLICY line_discount_reasons_operator_read ON public.line_discount_reasons FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.line_discount_reasons', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.line_discount_reasons TO clinic_operator;--> statement-breakpoint
CREATE FUNCTION public.visit_free_items_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NOT (OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL
       AND to_jsonb(NEW) - 'withdrawn_by' - 'withdrawn_as' - 'withdrawn_at' = to_jsonb(OLD) - 'withdrawn_by' - 'withdrawn_as' - 'withdrawn_at') THEN
    RAISE EXCEPTION 'free care is only withdrawn, once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_free_items_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER visit_free_items_guard BEFORE UPDATE OR DELETE ON public.visit_free_items FOR EACH ROW EXECUTE FUNCTION public.visit_free_items_guard();--> statement-breakpoint
ALTER TABLE public.visit_free_items ENABLE ALWAYS TRIGGER visit_free_items_guard;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.line_discount_reasons', 'tenant-ledger', 'cashier', '{owner,finance,auditor,manager,fo_cashier}', 'invoice_issue (src/modules/cashier/kasir)', 'the invoice''s branch'),
  ('public.visit_free_items', 'branch-scoped', 'treatment', '{doctor,nurse,therapist}', 'free care definers (src/modules/treatment/free-care)', 'the visit''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.line_discount_reasons', 'personal'), ('public.visit_free_items', 'never');--> statement-breakpoint

-- ── Reasons ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.discount_reason_label(p_reason text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE p_reason WHEN 'touch_up' THEN 'Touch-up atau ulang' WHEN 'hadiah' THEN 'Hadiah' WHEN 'staf' THEN 'Staf atau keluarga' WHEN 'layanan' THEN 'Pelayanan kurang baik'
    WHEN 'setia' THEN 'Pasien langganan' WHEN 'janji_harga' THEN 'Harga yang sudah dijanjikan' WHEN 'lain' THEN 'Alasan lain' END
$$;--> statement-breakpoint
-- What the requester and the approver read: the reason, the note, the bill a touch-up repeats, and that the consultation is included.
CREATE FUNCTION public.discount_reason_text(p_tenant uuid, p_reason text, p_note text, p_original uuid, p_waives boolean) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT concat_ws('. ', concat_ws(': ', public.discount_reason_label(p_reason), p_note),
    (SELECT 'Dari tagihan ' || i.number || ', ' || to_char(i.issued_at AT TIME ZONE b.timezone, 'DD/MM/YYYY') || ', Rp' || replace(to_char(l.line_total, 'FM999,999,999,999,999'), ',', '.')
       FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id JOIN public.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id
      WHERE l.tenant_id = p_tenant AND l.id = p_original),
    CASE WHEN p_waives THEN 'Biaya konsultasi kunjungan ini ikut gratis' END)
$$;--> statement-breakpoint
-- The first free touch-up of a paid treatment is the manager's: not above what was paid for it, no goodwill money given back on it before, no earlier touch-up.
CREATE FUNCTION public.touch_up_first(p_tenant uuid, p_line uuid, p_original uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.invoice_lines l JOIN public.invoice_lines o ON o.tenant_id = l.tenant_id AND o.id = p_original
      JOIN public.invoices oi ON oi.tenant_id = o.tenant_id AND oi.id = o.invoice_id AND oi.state = 'issued'
      JOIN public.catalog_items ci ON ci.tenant_id = o.tenant_id AND ci.id = o.item_id AND ci.kind = 'service'
     WHERE l.tenant_id = p_tenant AND l.id = p_line AND l.unit_price * l.quantity <= o.line_total - o.cancelled_amount - o.moved_to_balance
       AND public.kasir_line_paid(o.tenant_id, o.id) > 0)
   AND NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = p_original AND r.kind = 'goodwill' AND r.state <> 'failed')
   AND NOT EXISTS (SELECT 1 FROM public.line_discount_reasons d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id
                     JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                    WHERE d.tenant_id = p_tenant AND d.original_line_id = p_original AND d.invoice_line_id <> p_line AND l.discount > 0 AND i.state = 'issued')
$$;--> statement-breakpoint
-- May a manager decide this request? A part of the price: SET-12, as before. The whole price: only the first touch-up; a gift, staff and family are the owner's.
CREATE FUNCTION public.discount_manager_may(p_tenant uuid, p_line uuid, p_amount bigint, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT CASE WHEN r.id IS NULL OR p_amount < l.unit_price * l.quantity THEN public.discount_within_limit('manager', l.unit_price * l.quantity, p_amount, p_at)
                               WHEN r.reason = 'touch_up' THEN public.touch_up_first(l.tenant_id, l.id, r.original_line_id) ELSE false END
                     FROM public.invoice_lines l LEFT JOIN public.line_discount_reasons r ON r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id
                    WHERE l.tenant_id = p_tenant AND l.id = p_line), false)
$$;--> statement-breakpoint
-- Free work on a visit that takes the consultation fee with it (rulebook 23): linked care, an approved free touch-up, a gift whose approval names the fee.
-- p_asked also counts what still waits for its decision, so that nobody bills the fee in the meantime.
CREATE FUNCTION public.visit_free_work(p_tenant uuid, p_visit uuid, p_asked boolean) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.withdrawn_at IS NULL)
      OR EXISTS (SELECT 1 FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
                   JOIN public.line_discount_reasons r ON r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND (r.reason = 'touch_up' OR r.waives_fee)
                   LEFT JOIN public.approvals ap ON ap.tenant_id = l.tenant_id AND ap.id = l.discount_approval_id AND ap.state = 'pending'
                  WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued'
                    AND (l.discount = l.unit_price * l.quantity OR p_asked AND ap.amount_rupiah = l.unit_price * l.quantity))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.discount_reason_label(text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.discount_reason_text(uuid, text, text, uuid, boolean) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.touch_up_first(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.discount_manager_may(uuid, uuid, bigint, timestamptz) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_free_work(uuid, uuid, boolean) FROM PUBLIC;--> statement-breakpoint

-- 0097 body: the reason goes to the approval; a whole price waits for its decision whatever SET-12 says.
DROP FUNCTION public.invoice_line_snapshot(public.invoices, uuid, integer, bigint, timestamptz, uuid, uuid, text, public.promo_code_versions);--> statement-breakpoint
CREATE FUNCTION public.invoice_line_snapshot(p_invoice invoices, p_item uuid, p_quantity integer, p_discount bigint, p_at timestamp with time zone, p_plan_item uuid, p_substitution uuid, p_role text, p_promo promo_code_versions, p_why text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v public.catalog_versions;
  v_price bigint;
  v_total bigint;
  v_pkp boolean;
  v_split record;
  v_id uuid;
  u public.package_substitutions;
  v_kind text;
  v_approval uuid;
  v_disc bigint := p_discount;
BEGIN
  IF p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 10000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: quantity' USING ERRCODE = '22023';
  END IF;
  SELECT x.* INTO v FROM public.catalog_versions x JOIN public.catalog_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
   WHERE x.tenant_id = p_invoice.tenant_id AND x.item_id = p_item AND x.state = 'active' AND i.kind <> 'material';
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: item not found' USING ERRCODE = 'P0002';
  END IF;
  v_price := public.catalog_branch_price(p_item, p_invoice.branch_id, p_at);
  -- T-076 (r2 F3): a substitution difference line is priced at the approved difference (never from the request).
  IF p_substitution IS NOT NULL THEN
    SELECT * INTO u FROM public.package_substitutions x WHERE x.tenant_id = p_invoice.tenant_id AND x.id = p_substitution;
    IF u.id IS NULL OR u.state <> 'approved' OR u.difference <= 0 OR u.new_service_item_id <> p_item OR p_quantity <> 1 OR p_discount <> 0 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: substitution_line' USING ERRCODE = '22023';
    END IF;
    v_price := u.difference;
  END IF;
  IF v_price IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: item not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_discount IS NULL OR p_discount < 0 OR p_discount > v_price * p_quantity THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: discount' USING ERRCODE = '22023';
  END IF;
  -- T-081 (PR-77, BILL-28): a promo line is pre-approved — its version's discount, kind 'promo', no manual limit, no approval.
  -- One discount per line (r1 P2-7): at least 1, and below the gross on a package line (packages_check price ≥ 1).
  IF p_promo.id IS NOT NULL THEN
    IF p_discount <> 0 OR p_substitution IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_and_discount' USING ERRCODE = '22023';
    END IF;
    v_disc := public.promo_discount(p_promo, v_price * p_quantity);
    IF v_disc IS NULL OR v_disc < 1 OR v_disc >= v_price * p_quantity
       AND EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = p_invoice.tenant_id AND ci.id = p_item AND ci.kind = 'package') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: discount' USING ERRCODE = '22023';
    END IF;
    v_kind := 'promo';
  END IF;
  -- T-080 (PR-72): within the role's SET-12 limit the discount applies now; over it, the line waits at full price for an
  -- approval of the requested amount (the approval's subject is the line id generated here).
  IF p_discount > 0 THEN
    IF p_discount = v_price * p_quantity AND EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = p_invoice.tenant_id AND ci.id = p_item AND ci.kind = 'package') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: discount' USING ERRCODE = '22023';
    END IF;
    v_kind := 'manual';
    v_id := public.uuid_generate_v7();
    -- P06: the whole price is never given within a limit; only the owner gives it at once
    IF p_role <> 'owner' AND p_discount = v_price * p_quantity OR NOT public.discount_within_limit(p_role, v_price * p_quantity, p_discount, p_at) THEN
      v_disc := 0;  -- the approval is requested after every check and the VAT gate lock (r1 P2-5b)
    END IF;
  END IF;
  v_total := v_price * p_quantity - v_disc;
  v_pkp := public.tax_pkp_at(p_invoice.tenant_id, p_at, p_invoice.branch_id);
  IF v_pkp AND v.tax_category IN ('taxable_service','taxable_goods') THEN
    PERFORM public.feature_gate_lock('vat_on_invoices');
    IF NOT public.feature_gate_open('vat_on_invoices') THEN
      RAISE EXCEPTION 'ERR_GATE_CLOSED: vat_on_invoices' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF v_kind = 'manual' AND v_disc = 0 THEN
    v_approval := public.approval_request('manual_discount', 'invoice_line', v_id, p_why, p_invoice.branch_id, p_discount);
  END IF;
  SELECT * INTO v_split FROM public.tax_vat_split(v_total, v.tax_category, v_pkp);
  PERFORM public.catalog_version_reference(v.id);
  INSERT INTO public.invoice_lines (id, tenant_id, branch_id, invoice_id, item_id, catalog_version_id, quantity, unit_price, discount, line_total,
                                    tax_category, tax_basis, vat_base, vat_amount, plan_item_id, substitution_id, discount_kind, discount_approval_id)
  VALUES (coalesce(v_id, public.uuid_generate_v7()), p_invoice.tenant_id, p_invoice.branch_id, p_invoice.id, p_item, v.id, p_quantity, v_price, v_disc, v_total,
          v.tax_category, v.tax_basis, v_split.base, v_split.vat, p_plan_item, p_substitution, v_kind, v_approval)
  RETURNING id INTO v_id;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.invoice_line_snapshot(public.invoices, uuid, integer, bigint, timestamptz, uuid, uuid, text, public.promo_code_versions, text) FROM PUBLIC;--> statement-breakpoint
-- A line a touch-up may repeat: a treatment or a package the same patient paid for, on a live bill.
CREATE FUNCTION public.touch_up_original(p_tenant uuid, p_line uuid, p_patient uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued' AND NOT i.consultation
                   JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id AND ci.kind IN ('service','package')
                  WHERE l.tenant_id = p_tenant AND l.id = p_line AND public.patient_canonical(i.tenant_id, i.patient_id) = p_patient
                    AND l.line_total - l.cancelled_amount - l.moved_to_balance > 0 AND public.kasir_line_paid(l.tenant_id, l.id) >= l.line_total - l.cancelled_amount)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.touch_up_original(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- 0232 body: the reason of a manual discount (P06), and linked care is not billed.
CREATE OR REPLACE FUNCTION public.invoice_issue(p_key text, p_invoice uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.kasir_actor();
  i public.invoices;
  v_at timestamptz := clock_timestamp();
  v_l jsonb;
  v_pkp boolean;
  v_number text;
  l record;
  v_stock uuid;
  v_addition boolean;
  t public.plan_items;
  v_package boolean;
  v_subst boolean;
  u public.package_substitutions;
  dep public.booking_deposits;
  pv public.promo_code_versions;
  v_line uuid;
  v_patient uuid;
  v_lid uuid;
  v_vid uuid;
  v_pid uuid;
  v_dsc bigint;
  v_pl uuid[] := '{}';
  v_pv uuid[] := '{}';
  v_pp uuid[] := '{}';
  -- T-105 G-Q4 S1 >>
  v_sel jsonb; -- each line's selection row id (NULL when none), in line order
  v_n integer := 0;
  v_dsp jsonb; -- P03: each line's dispensing id, as v_sel
  v_ord integer;
  v_later boolean := false;
  v_added uuid[] := '{}'; -- items on this bill that no waiting product of the visit has
  dq public.dispensings;
  x_item record;
  v_why jsonb; -- P06: each line's reason, note, original line and fee, in line order
  v_w jsonb;
  -- T-105 G-Q4 S1 <<
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND i.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice FOR UPDATE;
  IF i.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: invoice %', i.state USING ERRCODE = '55000';
  END IF;
  IF i.consultation THEN -- T-079: a consultation invoice is issued only by the consultation definers
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: consultation_invoice' USING ERRCODE = '55000';
  END IF;
  -- T-105 G-Q4 S1 >>
  -- a line may name its visit selection row (validated below); the old shape check then sees the line without it
  IF jsonb_typeof(p) = 'object' AND jsonb_typeof(p -> 'lines') = 'array' THEN
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) = 'object' AND x ? 'selection_item_id'
                 AND coalesce(x ->> 'selection_item_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END IF;
    v_sel := (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' THEN lower(x ->> 'selection_item_id') END ORDER BY o) FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o));
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) = 'object' AND x ? 'dispensing_id' AND (x ? 'selection_item_id'
                 OR coalesce(x ->> 'dispensing_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END IF;
    v_dsp := (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' THEN lower(x ->> 'dispensing_id') END ORDER BY o) FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o));
    -- P06 (rulebook 39): a manual discount says why; the reasons are a fixed list, a touch-up names the paid line it repeats
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) = 'object' AND (
                 x ? 'discount_reason' AND (jsonb_typeof(x -> 'discount_reason') <> 'string' OR public.discount_reason_label(x ->> 'discount_reason') IS NULL)
                 OR x ? 'discount_note' AND (jsonb_typeof(x -> 'discount_note') <> 'string' OR length(btrim(x ->> 'discount_note')) NOT BETWEEN 3 AND 200)
                 OR x ? 'waive_fee' AND (jsonb_typeof(x -> 'waive_fee') <> 'boolean' OR coalesce(x ->> 'discount_reason', '') NOT IN ('hadiah','staf'))
                 OR x ? 'original_line_id' AND (coalesce(x ->> 'discount_reason', '') <> 'touch_up'
                      OR coalesce(x ->> 'original_line_id', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')
                 OR (x ? 'discount_note' OR x ? 'waive_fee') AND NOT x ? 'discount_reason')) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END IF;
    v_why := (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' AND x ? 'discount_reason' THEN jsonb_build_object('reason', x ->> 'discount_reason', 'note', btrim(x ->> 'discount_note'),
                                 'original', x ->> 'original_line_id', 'fee', coalesce((x ->> 'waive_fee')::boolean, false)) END ORDER BY o)
                FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o));
    p := jsonb_set(p, '{lines}', (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' THEN x - 'selection_item_id' - 'dispensing_id' - 'discount_reason' - 'discount_note' - 'original_line_id' - 'waive_fee' ELSE x END ORDER BY o)
                                    FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o)));
  END IF;
  -- T-105 G-Q4 S1 <<
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'lines' <> '{}'::jsonb OR jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p -> 'lines') NOT BETWEEN 1 AND 100
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE jsonb_typeof(x) IS DISTINCT FROM 'object' OR x - 'item_id' - 'quantity' - 'discount' - 'plan_item_id' - 'substitution_id' - 'promo_code' <> '{}'::jsonb
                  OR x ? 'promo_code' AND (jsonb_typeof(x -> 'promo_code') IS DISTINCT FROM 'string' OR length(btrim(x ->> 'promo_code')) NOT BETWEEN 3 AND 32)
                  OR x ? 'substitution_id' AND coalesce(x ->> 'substitution_id', '') !~ '^[0-9a-fA-F-]{36}$'
                  OR x ? 'plan_item_id' AND coalesce(x ->> 'plan_item_id', '') !~ '^[0-9a-fA-F-]{36}$'
                  OR jsonb_typeof(x -> 'quantity') IS DISTINCT FROM 'number' OR (x ->> 'quantity') !~ '^\d{1,5}$'
                  OR x ? 'discount' AND (jsonb_typeof(x -> 'discount') IS DISTINCT FROM 'number' OR (x ->> 'discount') !~ '^\d{1,13}$')
                  OR coalesce(x ->> 'item_id', '') !~ '^[0-9a-fA-F-]{36}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
  END IF;
  -- T-074 (PR-15, P1-3): an addition invoice has only addition lines (each naming its plan item), on a visit invoice.
  v_addition := EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE x ? 'plan_item_id');
  IF v_addition AND EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE NOT x ? 'plan_item_id') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: mixed_addition_lines' USING ERRCODE = '22023';
  END IF;
  IF v_addition AND i.visit_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: addition_on_visit_only' USING ERRCODE = '22023';
  END IF;
  IF v_addition AND (SELECT count(DISTINCT x ->> 'plan_item_id') FROM jsonb_array_elements(p -> 'lines') x) <> jsonb_array_length(p -> 'lines') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: an addition is billed once' USING ERRCODE = '22023';
  END IF;
  -- T-076 (PR-20, r1 F6, r2 F3): a package invoice is one package line (quantity 1) for the patient with no visit and no
  -- counter; a substitution invoice is one difference line; neither mixes with other lines.
  v_package := EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x JOIN public.catalog_items ci ON ci.tenant_id = i.tenant_id AND ci.id::text = x ->> 'item_id'
                        WHERE ci.kind = 'package');
  v_subst := EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE x ? 'substitution_id');
  IF (v_package OR v_subst) AND (jsonb_array_length(p -> 'lines') <> 1 OR v_addition OR v_package AND v_subst)
     OR v_package AND (i.visit_id IS NOT NULL OR i.counter OR i.patient_id IS NULL OR (p -> 'lines' -> 0 ->> 'quantity')::integer <> 1)
     OR v_subst AND (i.counter OR i.patient_id IS NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: package_invoice' USING ERRCODE = '22023';
  END IF;
  IF v_subst THEN
    SELECT * INTO u FROM public.package_substitutions x WHERE x.tenant_id = i.tenant_id AND x.id = (p -> 'lines' -> 0 ->> 'substitution_id')::uuid FOR UPDATE;
    IF u.id IS NULL OR u.state <> 'approved' OR u.difference <= 0
       OR NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = u.tenant_id AND pk.id = u.package_id AND pk.state = 'active'
                        AND public.patient_canonical(pk.tenant_id, pk.patient_id) = public.patient_canonical(i.tenant_id, i.patient_id))
       OR EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices x ON x.tenant_id = il.tenant_id AND x.id = il.invoice_id
                   WHERE il.tenant_id = u.tenant_id AND il.substitution_id = u.id AND x.state = 'issued') THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: substitution not found' USING ERRCODE = 'P0002';
    END IF;
    IF (p -> 'lines' -> 0 ->> 'item_id')::uuid IS DISTINCT FROM u.new_service_item_id OR p -> 'lines' -> 0 ? 'discount' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: substitution_line' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF i.visit_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id AND v.closed_at IS NOT NULL) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
    END IF;
    -- P03 (rulebook 26): after the bill of the choice, one more bill holds products only, or a treatment whose money went back in full before it was given.
    v_later := NOT v_addition AND NOT v_subst AND public.visit_choice_billed(i.tenant_id, i.visit_id);
    IF v_later AND EXISTS (SELECT 1 FROM (SELECT (x ->> 'item_id')::uuid AS item, sum((x ->> 'quantity')::integer) AS n FROM jsonb_array_elements(p -> 'lines') x GROUP BY 1) y
                             JOIN public.catalog_items ci ON ci.tenant_id = i.tenant_id AND ci.id = y.item AND ci.kind <> 'product'
                            WHERE y.n > public.visit_rebill_units(i.tenant_id, i.visit_id, y.item)) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_already_invoiced' USING ERRCODE = '55000';
    END IF;
  END IF;
  -- Each addition line: an approved addition of this visit (not removed, not in the selection), the same catalog item
  -- and quantity as its plan item, not already on an issued invoice (under the visit lock).
  FOR v_l IN SELECT x FROM jsonb_array_elements(p -> 'lines') x WHERE v_addition LOOP
    SELECT * INTO t FROM public.plan_items x WHERE x.tenant_id = i.tenant_id AND x.id = (v_l ->> 'plan_item_id')::uuid;
    IF t.id IS NULL OR NOT public.addition_of_visit(i.tenant_id, i.visit_id, t.id) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: addition not found' USING ERRCODE = 'P0002';
    END IF;
    IF (v_l ->> 'item_id')::uuid IS DISTINCT FROM (SELECT cv.item_id FROM public.catalog_versions cv WHERE cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id)
       OR (v_l ->> 'quantity')::integer <> t.qty THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: addition_item_or_quantity' USING ERRCODE = '22023';
    END IF;
    IF (public.addition_line(i.tenant_id, i.visit_id, t.id)).id IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: addition_already_invoiced' USING ERRCODE = '55000';
    END IF;
  END LOOP;
  -- T-105 G-Q4 S1 >>
  -- A line may name the visit selection row (a product) it bills: only on an ordinary visit invoice (not counter, addition,
  -- substitution or package); the row is of this tenant, branch and visit, a product, of this catalog item, with exactly this
  -- quantity (a fractional row quantity never equals an integer line quantity: not linkable, no rounding), named once per invoice
  -- and not on another live (issued) line. Serialized by the visit lock taken above.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(v_sel, '[]'::jsonb)) z WHERE z IS NOT NULL) THEN
    IF i.visit_id IS NULL OR i.counter OR v_addition OR v_subst OR v_package THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: selection_link' USING ERRCODE = '22023';
    END IF;
    IF (SELECT count(z) <> count(DISTINCT z) FROM jsonb_array_elements_text(v_sel) z) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: selection_link_repeated' USING ERRCODE = '22023';
    END IF;
    FOR v_l, v_n IN SELECT x, o FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o) WHERE (v_sel ->> (o - 1)::integer) IS NOT NULL LOOP
      IF NOT EXISTS (SELECT 1 FROM public.selection_items si
                      WHERE si.tenant_id = i.tenant_id AND si.branch_id = i.branch_id AND si.visit_id = i.visit_id
                        AND si.id = (v_sel ->> (v_n - 1))::uuid AND si.kind = 'product') THEN
        RAISE EXCEPTION 'ERR_NOT_FOUND: selection item not found' USING ERRCODE = 'P0002';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
                      WHERE si.tenant_id = i.tenant_id AND si.id = (v_sel ->> (v_n - 1))::uuid
                        AND cv.item_id = (v_l ->> 'item_id')::uuid AND si.quantity = (v_l ->> 'quantity')::numeric) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: selection_item_or_quantity' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices x ON x.tenant_id = il.tenant_id AND x.id = il.invoice_id
                  WHERE il.tenant_id = i.tenant_id AND il.selection_item_id = (v_sel ->> (v_n - 1))::uuid AND x.state = 'issued') THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: selection_already_invoiced' USING ERRCODE = '55000';
      END IF;
      -- P03: the same answers as for a line that names the dispensing itself (a page opened before a mark, a cancel or another bill)
      SELECT * INTO dq FROM public.dispensings x WHERE x.tenant_id = i.tenant_id AND x.selection_item_id = (v_sel ->> (v_n - 1))::uuid AND x.queued_at >= public.product_gate_from();
      IF dq.state = 'cancelled' THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_cancelled' USING ERRCODE = '55000';
      ELSIF EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = dq.tenant_id AND n.dispensing_id = dq.id AND n.ended_at IS NULL) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_declined' USING ERRCODE = '55000';
      ELSIF dq.id IS NOT NULL AND public.product_units_open(dq) < ceil(dq.quantity) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_already_invoiced' USING ERRCODE = '55000';
      END IF;
    END LOOP;
  END IF;
  -- T-105 G-Q4 S1 <<
  -- P03: a line may name one waiting (or, after a safety release, handed) dispensing of the visit: its item, all of its whole units, still unbilled and not declined.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(v_dsp, '[]'::jsonb)) z WHERE z IS NOT NULL) THEN
    IF i.visit_id IS NULL OR i.counter OR v_addition OR v_subst OR v_package THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: selection_link' USING ERRCODE = '22023';
    END IF;
    IF (SELECT count(z) <> count(DISTINCT z) FROM jsonb_array_elements_text(v_dsp) z) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: selection_link_repeated' USING ERRCODE = '22023';
    END IF;
    FOR v_l, v_ord IN SELECT x, o FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o) WHERE (v_dsp ->> (o - 1)::integer) IS NOT NULL ORDER BY o LOOP
      SELECT * INTO dq FROM public.dispensings x WHERE x.tenant_id = i.tenant_id AND x.id = (v_dsp ->> (v_ord - 1))::uuid AND x.visit_id = i.visit_id;
      IF dq.id IS NULL OR dq.queued_at < public.product_gate_from() THEN
        RAISE EXCEPTION 'ERR_NOT_FOUND: product not found' USING ERRCODE = 'P0002';
      END IF;
      IF dq.state = 'cancelled' OR public.dispensing_covered(dq.tenant_id, dq.id) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_cancelled' USING ERRCODE = '55000';
      END IF;
      IF EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = dq.tenant_id AND n.dispensing_id = dq.id AND n.ended_at IS NULL) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_declined' USING ERRCODE = '55000';
      END IF;
      IF public.product_units_open(dq) < ceil(dq.quantity) THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_already_invoiced' USING ERRCODE = '55000';
      END IF;
      IF (v_l ->> 'quantity')::integer <> ceil(dq.quantity) OR NOT EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = dq.tenant_id AND si.id = dq.stock_item_id
                                                                             AND si.catalog_item_id = (v_l ->> 'item_id')::uuid) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: product_item_or_quantity' USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END IF;
  -- P03: a product line that names nothing pays at most what still waits of that item; an item nothing waits for is new, and opens its own dispensing below (on
  -- the first bill once the choice is confirmed). Only a first bill for products queued before the start keeps the old rule.
  IF i.visit_id IS NOT NULL AND NOT v_addition AND NOT v_subst THEN
    FOR x_item IN SELECT y.item, y.n, w.n AS waiting, w.gated
                    FROM (SELECT (x ->> 'item_id')::uuid AS item, sum((x ->> 'quantity')::integer) AS n
                            FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY z(x, o)
                           WHERE (v_sel ->> (o - 1)::integer) IS NULL AND (v_dsp ->> (o - 1)::integer) IS NULL GROUP BY 1) y
                    JOIN public.catalog_items ci ON ci.tenant_id = i.tenant_id AND ci.id = y.item AND ci.kind = 'product'
                    CROSS JOIN LATERAL (SELECT coalesce(sum(public.product_units_open(d)), 0) AS n, coalesce(bool_or(d.queued_at >= public.product_gate_from()), false) AS gated
                                          FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id AND si.catalog_item_id = y.item
                                         WHERE d.tenant_id = i.tenant_id AND d.visit_id = i.visit_id AND d.state <> 'cancelled'
                                           AND NOT EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = d.tenant_id AND n.dispensing_id = d.id AND n.ended_at IS NULL)
                                           AND NOT coalesce(v_dsp, '[]'::jsonb) ? d.id::text AND NOT coalesce(v_sel, '[]'::jsonb) ? coalesce(d.selection_item_id::text, '')) w LOOP
      IF x_item.waiting > 0 THEN
        IF (v_later OR x_item.gated) AND x_item.n > x_item.waiting THEN
          RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_waiting' USING ERRCODE = '55000';
        END IF;
      ELSIF v_later OR EXISTS (SELECT 1 FROM public.selections s WHERE s.tenant_id = i.tenant_id AND s.visit_id = i.visit_id) THEN
        IF v_later AND public.pharmacy_special(i.tenant_id, x_item.item) THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
        ELSIF v_later AND NOT EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = i.tenant_id AND si.catalog_item_id = x_item.item AND si.active) THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: product_without_stock_item' USING ERRCODE = '22023';
        END IF;
        v_added := v_added || x_item.item;
      END IF;
    END LOOP;
  END IF;
  -- 0215 (PR-20, B-15): what a reserved session of this visit pays is not billed. An addition by its plan item; an ordinary line by its service: never more units than
  -- the patient chose and no session covers. Without a confirmed choice, a service with a free reserved session is not billed at all: which item it pays is open.
  IF v_addition AND EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x JOIN public.visit_session_cover(i.tenant_id, i.visit_id) c ON c.plan_item_id = (x ->> 'plan_item_id')::uuid)
     OR i.visit_id IS NOT NULL AND NOT v_addition AND NOT v_subst AND NOT v_package AND EXISTS (
       SELECT 1 FROM (SELECT (x ->> 'item_id')::uuid AS item, sum((x ->> 'quantity')::integer) AS billed FROM jsonb_array_elements(p -> 'lines') x GROUP BY 1) y
         CROSS JOIN LATERAL (SELECT count(*) AS n FROM public.visit_session_cover(i.tenant_id, i.visit_id) c WHERE c.service_item_id = y.item AND c.selection_item_id IS NOT NULL) c
         CROSS JOIN LATERAL (SELECT coalesce(sum(ceil(si.quantity)), 0) AS n FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
                              WHERE si.tenant_id = i.tenant_id AND si.visit_id = i.visit_id AND si.kind = 'service' AND cv.item_id = y.item) q
        WHERE c.n > 0 AND y.billed > q.n - c.n
           OR NOT EXISTS (SELECT 1 FROM public.selections s WHERE s.tenant_id = i.tenant_id AND s.visit_id = i.visit_id)
              AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = i.tenant_id AND s.reserved_visit_id = i.visit_id AND s.service_item_id = y.item
                             AND s.state = 'reserved' AND s.reserved_execution_id IS NULL)) THEN
    -- P06: a treatment marked as linked care is not billed either; the session is named first
    IF EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = i.tenant_id AND f.visit_id = i.visit_id AND f.withdrawn_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = i.tenant_id AND s.reserved_visit_id = i.visit_id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: free_care' USING ERRCODE = '55000';
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: session_reserved' USING ERRCODE = '55000';
  END IF;
  -- T-079 (r1 P1-1): while the fee rule is active (SET-6 set) the consultation item has one path, the consultation definers.
  IF public.consultation_fee_amount(v_at) IS NOT NULL
     AND EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x WHERE public.consultation_item_is(i.tenant_id, (x ->> 'item_id')::uuid)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: consultation_item' USING ERRCODE = '22023';
  END IF;
  IF i.counter AND EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'lines') x
                             LEFT JOIN public.catalog_items ci ON ci.tenant_id = i.tenant_id AND ci.id = (x ->> 'item_id')::uuid
                            WHERE ci.kind IS DISTINCT FROM 'product') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: counter_products_only' USING ERRCODE = '22023';
  END IF;
  -- T-081 (PR-77, BILL-36): a line may carry a promo code (never with a manual discount, a substitution or the consultation fee,
  -- which never reaches here). Resolution refuses not_found, inactive, outside_period, branch, item (r1 P1-4 A).
  v_patient := CASE WHEN i.patient_id IS NOT NULL THEN public.patient_canonical(i.tenant_id, i.patient_id) END;
  FOR v_l, v_ord IN SELECT x, o FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o) ORDER BY o LOOP
    pv := NULL;
    IF v_l ? 'promo_code' THEN
      pv := public.promo_resolve(i.tenant_id, v_l ->> 'promo_code', (v_l ->> 'item_id')::uuid, i.branch_id, v_patient, v_at);
    END IF;
    v_w := NULLIF(v_why -> (v_ord - 1), 'null'::jsonb);
    IF coalesce((v_l ->> 'discount')::bigint, 0) = 0 THEN
      v_w := NULL; -- a reason without a discount says nothing
    ELSIF v_w IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: discount_reason' USING ERRCODE = '22023';
    ELSIF v_w ->> 'reason' = 'lain' AND v_w ->> 'note' IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: discount_note' USING ERRCODE = '22023';
    ELSIF v_w ->> 'reason' = 'touch_up' AND v_w ->> 'original' IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: discount_original' USING ERRCODE = '22023';
    ELSIF v_w ->> 'original' IS NOT NULL AND (v_patient IS NULL OR NOT public.touch_up_original(i.tenant_id, (v_w ->> 'original')::uuid, v_patient)) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: original line not found' USING ERRCODE = 'P0002';
    END IF;
    v_line := public.invoice_line_snapshot(i, (v_l ->> 'item_id')::uuid, (v_l ->> 'quantity')::integer, coalesce((v_l ->> 'discount')::bigint, 0), v_at,
                                       (v_l ->> 'plan_item_id')::uuid, (v_l ->> 'substitution_id')::uuid, a.role, pv,
                                       CASE WHEN v_w IS NOT NULL THEN public.discount_reason_text(i.tenant_id, v_w ->> 'reason', v_w ->> 'note', (v_w ->> 'original')::uuid, (v_w ->> 'fee')::boolean) END);
    IF v_w IS NOT NULL THEN
      INSERT INTO public.line_discount_reasons (tenant_id, branch_id, invoice_line_id, reason, note, original_line_id, waives_fee, created_by, created_as)
      VALUES (i.tenant_id, i.branch_id, v_line, v_w ->> 'reason', v_w ->> 'note', (v_w ->> 'original')::uuid, (v_w ->> 'fee')::boolean, a.staff_id, a.role);
      IF v_w ->> 'reason' NOT IN ('touch_up','hadiah','staf') AND EXISTS (SELECT 1 FROM public.invoice_lines x LEFT JOIN public.approvals ap ON ap.tenant_id = x.tenant_id AND ap.id = x.discount_approval_id
                  WHERE x.tenant_id = i.tenant_id AND x.id = v_line AND greatest(x.discount, coalesce(ap.amount_rupiah, 0)) >= x.unit_price * x.quantity) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: discount_reason_full' USING ERRCODE = '22023'; -- free work has three reasons only
      END IF;
    END IF;
  -- T-105 G-Q4 S1 >>
    -- P03: by the line's own ordinal, for both links
    IF coalesce(v_sel ->> (v_ord - 1), v_dsp ->> (v_ord - 1)) IS NOT NULL THEN
      PERFORM pg_catalog.set_config('app.selection_link', v_line::text, true);
      UPDATE public.invoice_lines SET selection_item_id = (v_sel ->> (v_ord - 1))::uuid, dispensing_id = (v_dsp ->> (v_ord - 1))::uuid WHERE tenant_id = i.tenant_id AND id = v_line;
      PERFORM pg_catalog.set_config('app.selection_link', '', true);
    END IF;
  -- T-105 G-Q4 S1 <<
    -- P03 (rulebook 26): a medicine is never a gift. Free for a complaint goes through dispensing_release; a price of Rp0 is a price nobody filled in.
    IF EXISTS (SELECT 1 FROM public.invoice_lines x LEFT JOIN public.approvals ap ON ap.tenant_id = x.tenant_id AND ap.id = x.discount_approval_id
                WHERE x.tenant_id = i.tenant_id AND x.id = v_line AND greatest(x.discount, coalesce(ap.amount_rupiah, 0)) >= x.unit_price * x.quantity
                  AND (public.item_is_medicine(x.tenant_id, x.item_id)
                       OR EXISTS (SELECT 1 FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id AND si.catalog_item_id = x.item_id
                                   WHERE d.tenant_id = i.tenant_id AND d.visit_id = i.visit_id AND d.prescription_item_id IS NOT NULL AND d.queued_at >= public.product_gate_from()))) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: medicine_free' USING ERRCODE = '22023';
    END IF;
    IF pv.id IS NOT NULL THEN
      v_pl := v_pl || v_line; v_pv := v_pv || pv.id; v_pp := v_pp || pv.promo_id;
    END IF;
  END LOOP;
  -- The atomic quota (Done-when), one line at a time in (promo_id, line) order (no deadlock between invoices with several codes):
  -- take a use (the only exhausted check on the write path), insert the line's usage, then under the code row count the
  -- canonical patient's live uses including this one (r1 P1-4 B, r2 P3).
  FOR v_lid, v_vid, v_pid, v_dsc IN SELECT x.line_id, x.version_id, x.promo_id, pl.discount FROM unnest(v_pl, v_pv, v_pp) x(line_id, version_id, promo_id)
              JOIN public.invoice_lines pl ON pl.tenant_id = i.tenant_id AND pl.id = x.line_id ORDER BY x.promo_id, x.line_id LOOP
    PERFORM public.promo_take(i.tenant_id, v_pid);
    INSERT INTO public.promo_usages (tenant_id, branch_id, promo_id, version_id, invoice_id, invoice_line_id, patient_id, discount)
    VALUES (i.tenant_id, i.branch_id, v_pid, v_vid, i.id, v_lid, v_patient, v_dsc);
    IF EXISTS (SELECT 1 FROM public.promo_code_versions pcv WHERE pcv.tenant_id = i.tenant_id AND pcv.id = v_vid AND pcv.per_patient_limit IS NOT NULL
                 AND ((SELECT count(*) FROM public.promo_usages pu WHERE pu.tenant_id = i.tenant_id AND pu.promo_id = v_pid
                        AND pu.state IN ('reserved','consumed') AND public.patient_canonical(pu.tenant_id, pu.patient_id) = v_patient) > pcv.per_patient_limit)) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: promo_patient_limit' USING ERRCODE = '55000';
    END IF;
  END LOOP;
  v_pkp := public.tax_pkp_at(i.tenant_id, v_at, i.branch_id);
  v_number := public.kasir_next_number(i.tenant_id, i.branch_id, 'INV');
  UPDATE public.invoices SET state = 'issued', issued_at = v_at, issued_by = a.staff_id, issued_as = a.role, is_pkp_at_issue = v_pkp, number = v_number
   WHERE tenant_id = i.tenant_id AND id = i.id;
  IF i.counter THEN
    FOR l IN SELECT x.* FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id ORDER BY x.created_at, x.id LOOP
      IF public.pharmacy_special(i.tenant_id, l.item_id) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
      END IF;
      SELECT si.id INTO v_stock FROM public.stock_items si WHERE si.tenant_id = i.tenant_id AND si.catalog_item_id = l.item_id AND si.active;
      IF v_stock IS NULL THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: product_without_stock_item' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.dispensings (tenant_id, branch_id, visit_id, patient_id, invoice_line_id, stock_item_id, quantity)
      VALUES (i.tenant_id, i.branch_id, NULL, i.patient_id, l.id, v_stock, l.quantity);
    END LOOP;
  END IF;
  -- P03: a product the visit had not asked for before: its own dispensing, handed over when this bill is paid (as Jual Cepat).
  IF cardinality(v_added) > 0 THEN
    INSERT INTO public.dispensings (tenant_id, branch_id, visit_id, patient_id, invoice_line_id, stock_item_id, quantity)
    SELECT i.tenant_id, i.branch_id, NULL, i.patient_id, x.id, si.id, x.quantity
      FROM public.invoice_lines x JOIN public.stock_items si ON si.tenant_id = x.tenant_id AND si.catalog_item_id = x.item_id AND si.active
     WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND x.item_id = ANY (v_added) AND x.selection_item_id IS NULL AND x.dispensing_id IS NULL
       AND NOT public.pharmacy_special(x.tenant_id, x.item_id) ORDER BY x.created_at, x.id;
  END IF;
  -- T-080: a package line whose discount waits for approval opens its package at the decision (discount_sync); the issue-time
  -- checks still run now so a decision cannot fail on them.
  IF v_package AND EXISTS (SELECT 1 FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND public.discount_pending(x.tenant_id, x.id)) THEN
    PERFORM public.package_check_open(i, v_at);
  ELSIF v_package THEN
    PERFORM public.package_open(i, a.staff_id, a.role, v_at);
  END IF;
  -- T-077 (scenario 6e): an ordinary visit invoice receives the held DP of the visit's appointment on its booked item's line.
  IF i.visit_id IS NOT NULL AND NOT v_addition AND NOT v_subst THEN
    SELECT dd.* INTO dep FROM public.booking_deposits dd JOIN public.visits vv ON vv.tenant_id = dd.tenant_id AND vv.appointment_id = dd.appointment_id
     WHERE dd.tenant_id = i.tenant_id AND vv.id = i.visit_id AND dd.state = 'held' FOR UPDATE OF dd;
    IF dep.id IS NOT NULL THEN
      SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = i.tenant_id AND x.id = i.id;
      PERFORM public.deposit_apply_do(i, dep, a.staff_id, a.role);
    END IF;
  END IF;
  -- HYG-023 A-12 >>
  PERFORM public.vat_line_deliver(dl.tenant_id, dl.id, dt.qty, dl.quantity, dx.finished_at, dx.id)
     FROM public.invoice_lines dl JOIN public.plan_items dt ON dt.tenant_id = dl.tenant_id AND dt.id = dl.plan_item_id
     CROSS JOIN LATERAL (SELECT e2.id, e2.finished_at FROM public.treatment_executions e2
                          WHERE e2.tenant_id = dl.tenant_id AND e2.visit_id = i.visit_id AND e2.plan_item_id = dl.plan_item_id AND e2.state = 'finished'
                            AND e2.counted AND NOT public.package_execution_covered(e2.tenant_id, e2.id)
                          ORDER BY e2.finished_at, e2.id LIMIT 1) dx
    WHERE v_addition AND dl.tenant_id = i.tenant_id AND dl.invoice_id = i.id;
  -- HYG-023 A-12 <<
  -- T-105 r8 G-VAT-S1 >>
  -- a linked line whose selection product was already handed over (hand-over → invoice): VAT recognised at the hand-over (r8 G-VAT-S1)
  PERFORM public.vat_line_deliver(dl.tenant_id, dl.id, ceil(dd.quantity)::bigint, dl.quantity, dd.handed_at, dd.id)
     FROM public.invoice_lines dl JOIN public.dispensings dd ON dd.tenant_id = dl.tenant_id AND dd.state = 'handed'
      AND (dd.id = dl.dispensing_id OR dd.selection_item_id = dl.selection_item_id AND dd.quantity = trunc(dd.quantity))
    WHERE dl.tenant_id = i.tenant_id AND dl.invoice_id = i.id;
  -- T-105 r8 G-VAT-S1 <<
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (i.branch_id, 'InvoiceIssued', 'invoice', i.id, jsonb_build_object('invoice_id', i.id, 'branch_id', i.branch_id));
  PERFORM public.audit_append('settings_change', 'invoice', i.id, 'success', 'invoice_issued');
  RETURN jsonb_build_object('invoice_id', i.id, 'issued_at', v_at, 'is_pkp_at_issue', v_pkp, 'number', v_number,
    'total', (SELECT sum(x.line_total) FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id),
    'discount_pending', (SELECT count(*) FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND public.discount_pending(x.tenant_id, x.id)),
    'promo_lines', (SELECT count(*) FROM public.promo_usages pu WHERE pu.tenant_id = i.tenant_id AND pu.invoice_id = i.id));
END
$$;--> statement-breakpoint
-- 0232 body.
CREATE OR REPLACE FUNCTION public.discount_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  l public.invoice_lines;
  i public.invoices;
  v_split record;
  v_total bigint;
BEGIN
  IF NEW.type <> 'manual_discount' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.subject_id AND x.discount_approval_id = NEW.id;
  IF l.id IS NULL THEN
    RETURN NULL;
  END IF;
  IF NEW.state IN ('approved','rejected') AND NEW.decided_as = 'manager'
     AND NOT public.discount_manager_may(l.tenant_id, l.id, NEW.amount_rupiah, clock_timestamp()) THEN -- P06: by reason, not only SET-12
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the owner may decide this discount' USING ERRCODE = '42501';
  END IF;
  -- The Kasir lock hierarchy (r1 P2-5c): the visit, then the invoice, then the line.
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = l.tenant_id AND x.id = l.invoice_id;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = l.tenant_id AND x.id = l.invoice_id FOR UPDATE;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = l.tenant_id AND x.id = l.id FOR UPDATE;
  IF NEW.state = 'approved' THEN
    IF i.state <> 'issued' OR l.vat_recognised_amount <> 0 OR l.cancelled_amount <> 0 OR l.discount <> 0
       OR l.moved_to_balance <> 0 OR l.receivable_amount <> 0 OR l.tax_document_ref IS NOT NULL OR public.kasir_line_paid(l.tenant_id, l.id) <> 0
       OR EXISTS (SELECT 1 FROM public.payment_allocations a WHERE a.tenant_id = l.tenant_id AND a.invoice_line_id = l.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: line_changed' USING ERRCODE = '55000';
    END IF;
    v_total := l.unit_price * l.quantity - NEW.amount_rupiah;
    SELECT * INTO v_split FROM public.tax_vat_split(v_total, l.tax_category, i.is_pkp_at_issue);
    UPDATE public.invoice_lines SET discount = NEW.amount_rupiah, line_total = v_total, vat_base = v_split.base, vat_amount = v_split.vat
     WHERE tenant_id = l.tenant_id AND id = l.id;
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (l.tenant_id, l.branch_id, 'DiscountApproved', 'invoice_line', l.id, NEW.decided_by, NEW.decided_as,
            jsonb_build_object('invoice_id', i.id, 'invoice_line_id', l.id, 'approval_id', NEW.id));
  END IF;
  -- A package line's package opens at the decision, with the issue instant's prices and rules (BILL-7 on the final line_total).
  IF i.state = 'issued' AND EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = l.tenant_id AND ci.id = l.item_id AND ci.kind = 'package')
     AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id) THEN
    SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = i.tenant_id AND x.id = i.id;
    PERFORM public.package_open(i, i.issued_by, i.issued_as, i.issued_at);
  END IF;
  -- HYG-023 A-12 >>
  PERFORM public.vat_line_deliver(dl.tenant_id, dl.id, dt.qty, dl.quantity, dx.finished_at, dx.id)
     FROM public.invoice_lines dl JOIN public.invoices di ON di.tenant_id = dl.tenant_id AND di.id = dl.invoice_id AND di.state = 'issued'
     JOIN public.plan_items dt ON dt.tenant_id = dl.tenant_id AND dt.id = dl.plan_item_id
     CROSS JOIN LATERAL (SELECT e2.id, e2.finished_at FROM public.treatment_executions e2
                          WHERE e2.tenant_id = dl.tenant_id AND e2.visit_id = di.visit_id AND e2.plan_item_id = dl.plan_item_id AND e2.state = 'finished'
                            AND e2.counted AND NOT public.package_execution_covered(e2.tenant_id, e2.id)
                          ORDER BY e2.finished_at, e2.id LIMIT 1) dx
    WHERE dl.tenant_id = l.tenant_id AND dl.id = l.id;
  -- HYG-023 A-12 <<
  -- T-105 r8 G-VAT-S1 >>
  -- a linked line whose selection product was handed over while the discount was pending: delivered at the hand-over once the price is final
  PERFORM public.vat_line_deliver(dl.tenant_id, dl.id, ceil(dd.quantity)::bigint, dl.quantity, dd.handed_at, dd.id)
     FROM public.invoice_lines dl JOIN public.invoices di ON di.tenant_id = dl.tenant_id AND di.id = dl.invoice_id AND di.state = 'issued'
     JOIN public.dispensings dd ON dd.tenant_id = dl.tenant_id AND dd.state = 'handed'
      AND (dd.id = dl.dispensing_id OR dd.selection_item_id = dl.selection_item_id AND dd.quantity = trunc(dd.quantity))
    WHERE dl.tenant_id = l.tenant_id AND dl.id = l.id;
  -- T-105 r8 G-VAT-S1 <<
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.approval_manager_decides_discount(p_approval uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  SELECT coalesce((SELECT public.discount_manager_may(l.tenant_id, l.id, ap.amount_rupiah, clock_timestamp())
                     FROM public.approvals ap JOIN public.invoice_lines l ON l.tenant_id = ap.tenant_id AND l.id = ap.subject_id AND l.discount_approval_id = ap.id
                    WHERE ap.tenant_id = public.app_tenant_id() AND ap.id = p_approval AND ap.type = 'manual_discount'), false)
$$;--> statement-breakpoint
-- 0096 body with the reason.
CREATE OR REPLACE FUNCTION public.discount_manual_list(p_branch uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the discount report' USING ERRCODE = '42501';
  END IF;
  IF p_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'line_id', l.id, 'invoice_id', i.id, 'invoice_number', i.number, 'invoice_state', i.state, 'issued_at', i.issued_at,
      'branch', jsonb_build_object('id', b.id, 'name', b.name), 'gross', l.unit_price * l.quantity, 'discount', l.discount,
      'requested', ap.amount_rupiah, 'reason', r.reason, 'reason_text', CASE WHEN r.id IS NOT NULL THEN public.discount_reason_text(l.tenant_id, r.reason, r.note, r.original_line_id, r.waives_fee) END,
      'state', CASE WHEN ap.id IS NULL THEN 'within_limit' ELSE ap.state END,
      'requester', jsonb_build_object('id', coalesce(ap.requested_by, i.issued_by), 'name', coalesce(rq.display_name, ib.display_name),
                                      'role', coalesce(ap.requested_as, i.issued_as), 'at', coalesce(ap.requested_at, i.issued_at)),
      'approver', CASE WHEN ap.decided_by IS NULL THEN NULL
                       ELSE jsonb_build_object('id', ap.decided_by, 'name', dc.display_name, 'role', ap.decided_as, 'at', ap.decided_at) END)
      ORDER BY i.issued_at DESC, l.id)
    FROM public.invoice_lines l
    JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state IN ('issued','void')
    JOIN public.branches b ON b.tenant_id = l.tenant_id AND b.id = l.branch_id
    LEFT JOIN public.approvals ap ON ap.tenant_id = l.tenant_id AND ap.id = l.discount_approval_id
    LEFT JOIN public.line_discount_reasons r ON r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id
    LEFT JOIN public.staff rq ON rq.tenant_id = l.tenant_id AND rq.id = ap.requested_by
    LEFT JOIN public.staff dc ON dc.tenant_id = l.tenant_id AND dc.id = ap.decided_by
    LEFT JOIN public.staff ib ON ib.tenant_id = l.tenant_id AND ib.id = i.issued_by
   WHERE l.tenant_id = a.tenant_id AND l.discount_kind = 'manual' AND (p_branch IS NULL OR l.branch_id = p_branch)), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- ── Linked care: no bill, no session, no commission, no revenue; the same places that know a package session know it ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.package_execution_covered(p_tenant uuid, p_execution uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  SELECT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = p_tenant
                   AND (s.reserved_execution_id = p_execution OR p_execution = ANY (s.returned_execution_ids)))
      -- P06: or linked care, which nothing pays
      OR EXISTS (SELECT 1 FROM public.treatment_executions e JOIN public.visit_free_items f ON f.tenant_id = e.tenant_id AND f.visit_id = e.visit_id AND f.plan_item_id = e.plan_item_id AND f.withdrawn_at IS NULL
                  WHERE e.tenant_id = p_tenant AND e.id = p_execution)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.package_covering_session(p_tenant uuid, p_visit uuid, p_item uuid)
 RETURNS package_sessions
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  SELECT s.* FROM public.package_sessions s
   WHERE s.tenant_id = p_tenant AND s.reserved_visit_id = p_visit AND s.state = 'reserved' AND s.reserved_execution_id IS NULL
     AND s.service_item_id = public.package_plan_service(p_tenant, p_item)
     AND EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.id = p_item AND t.qty = 1)
     AND public.package_session_settled(s)
     AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = p_item AND f.withdrawn_at IS NULL) -- P06
   ORDER BY s.package_id, s.seq LIMIT 1
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.visit_session_cover(p_tenant uuid, p_visit uuid)
 RETURNS TABLE(plan_item_id uuid, selection_item_id uuid, service_item_id uuid, session_id uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  WITH f AS (SELECT x.plan_item_id FROM public.visit_free_items x WHERE x.tenant_id = p_tenant AND x.visit_id = p_visit AND x.withdrawn_at IS NULL),
  s AS (
    SELECT x.id, x.service_item_id, x.package_id, x.seq, e.plan_item_id AS bound
      FROM public.package_sessions x LEFT JOIN public.treatment_executions e ON e.tenant_id = x.tenant_id AND e.id = x.reserved_execution_id
     WHERE x.tenant_id = p_tenant AND x.reserved_visit_id = p_visit AND x.state IN ('reserved','redeemed','reversed')),
  w AS (
    SELECT t.id AS item, si.id AS sel, cv.item_id AS service, 0 AS later
      FROM public.selection_items si
      JOIN public.plan_items t ON t.tenant_id = si.tenant_id AND t.id = si.plan_item_id AND t.qty = 1
      JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
     WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service' AND si.quantity = 1 AND EXISTS (SELECT 1 FROM s)
    UNION ALL
    SELECT t.id, NULL, cv.item_id, 1
      FROM public.clinical_requests q
      JOIN public.plan_items t ON t.tenant_id = q.tenant_id AND t.id = q.added_item_id AND t.qty = 1
      JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
     WHERE q.tenant_id = p_tenant AND q.visit_id = p_visit AND EXISTS (SELECT 1 FROM s) AND public.addition_of_visit(p_tenant, p_visit, t.id)),
  -- (the chain: when the doctor changed the selected item after the choice, its successor was treated)
  b AS (SELECT DISTINCT ON (w.item) w.item, w.sel, w.service, s.id AS session FROM w JOIN s
           ON s.bound = w.item OR w.later = 0 AND s.bound IS NOT NULL AND w.item = ANY ((public.treatment_item_chain(p_tenant, s.bound)).items) ORDER BY w.item, s.id),
  fs AS (SELECT s.id, s.service_item_id, row_number() OVER (PARTITION BY s.service_item_id ORDER BY s.package_id, s.seq) AS n FROM s WHERE s.bound IS NULL),
  fw AS (SELECT w.item, w.sel, w.service, row_number() OVER (PARTITION BY w.service ORDER BY w.later, w.item) AS n FROM w
          WHERE NOT EXISTS (SELECT 1 FROM b WHERE b.item = w.item) AND NOT EXISTS (SELECT 1 FROM f WHERE f.plan_item_id = w.item)
            -- already treated without a session, or an addition already on a bill: that one is paid as billed
            AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id = w.item
                              AND (e.state <> 'finished' OR e.counted))
            AND (w.later = 0 OR (public.addition_line(p_tenant, p_visit, w.item)).id IS NULL))
  SELECT b.item, b.sel, b.service, b.session FROM b
  UNION ALL
  SELECT fw.item, fw.sel, fw.service, fs.id FROM fw JOIN fs ON fs.service_item_id = fw.service AND fs.n = fw.n
  UNION ALL
  -- P06: linked care, one row per unit, without a session
  SELECT f.plan_item_id, (SELECT si.id FROM public.selection_items si WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.plan_item_id = f.plan_item_id ORDER BY si.id LIMIT 1),
         public.treatment_billed_service(p_tenant, f.plan_item_id), NULL
    FROM f CROSS JOIN LATERAL generate_series(1, public.treatment_item_units(p_tenant, p_visit, f.plan_item_id)::integer)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.visit_selection_covered(p_tenant uuid, p_visit uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = p_tenant AND s.reserved_visit_id = p_visit)
                AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.withdrawn_at IS NULL) THEN false
    ELSE EXISTS (SELECT 1 FROM public.selection_items si WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit)
     AND NOT EXISTS (SELECT 1 FROM public.selection_items si WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit
                        AND NOT EXISTS (SELECT 1 FROM public.visit_session_cover(p_tenant, p_visit) c WHERE c.selection_item_id = si.id)) END
$$;--> statement-breakpoint
-- 0232 body.
CREATE OR REPLACE FUNCTION public.kasir_visit_lines(p_visit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  v public.visits;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND v.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  -- each row's id for a product a line can link exactly (integer quantity), and whether a live line bills it, in the row order of 'lines'
  RETURN jsonb_build_object('visit_id', v.id, 'branch_id', v.branch_id, 'closed', v.closed_at IS NOT NULL,
      'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, a.role = 'auditor'),
      -- the live bill of the choice itself, however old; never the consultation fee, an addition or a substitution
      'issued', (SELECT public.kasir_invoice_row(i, a.role = 'auditor') FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued'
                    AND public.invoice_is_choice(i.tenant_id, i.id) ORDER BY i.issued_at, i.id LIMIT 1),
      'later', coalesce((SELECT jsonb_agg(public.kasir_invoice_row(i, a.role = 'auditor') ORDER BY i.issued_at, i.id)
                           FROM (SELECT x.*, row_number() OVER (PARTITION BY public.invoice_is_choice(x.tenant_id, x.id) ORDER BY x.issued_at, x.id) AS n, public.invoice_is_choice(x.tenant_id, x.id) AS choice
                                   FROM public.invoices x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.state = 'issued' AND public.invoice_is_ordinary(x.tenant_id, x.id)) y
                           JOIN public.invoices i ON i.tenant_id = y.tenant_id AND i.id = y.id
                          WHERE NOT y.choice OR y.n > 1), '[]'::jsonb),
      'products', public.visit_products_json(v.tenant_id, v.id),
      'rebill', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', x.item_id, 'units', x.n, 'price', public.catalog_branch_price(x.item_id, v.branch_id, clock_timestamp()),
                                   'name', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.item_id = x.item_id
                                             ORDER BY (cv.state = 'active') DESC, cv.version DESC LIMIT 1)) ORDER BY x.item_id)
                            FROM (SELECT y.item_id, CASE y.kind WHEN 'product' THEN public.visit_rebill_product_units(v.tenant_id, v.id, y.item_id) ELSE public.visit_rebill_units(v.tenant_id, v.id, y.item_id) END AS n
                                    FROM (SELECT DISTINCT l.item_id, ci.kind FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                            JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id AND ci.kind IN ('service','product')
                                           WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND l.dispensing_id IS NULL AND public.line_undone(l)) y) x
                           WHERE x.n > 0), '[]'::jsonb),
      'stopped', coalesce((SELECT jsonb_agg(jsonb_build_object('invoice_id', l.invoice_id, 'name', public.pharmacy_item_name(d.tenant_id, d.stock_item_id) ->> 'name',
                                    'paid', public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance) ORDER BY d.cancelled_at, d.id)
                             FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id
                              AND l.id = public.dispensing_exact_line(d) AND l.line_total - l.cancelled_amount - l.moved_to_balance > 0
                            WHERE d.tenant_id = v.tenant_id AND d.visit_id = v.id AND d.state = 'cancelled'), '[]'::jsonb),
      'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', cv.item_id, 'name', cv.name, 'kind', si.kind, 'quantity', ceil(si.quantity)::integer,
                                   'price', public.catalog_branch_price(cv.item_id, v.branch_id, clock_timestamp()),
                                   'selection_item_id', CASE WHEN si.kind = 'product' AND si.quantity = trunc(si.quantity) THEN si.id END,
                                   'billed', EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices x ON x.tenant_id = il.tenant_id AND x.id = il.invoice_id
                                                      WHERE il.tenant_id = si.tenant_id AND il.selection_item_id = si.id AND x.state = 'issued'),
                                   'session', EXISTS (SELECT 1 FROM public.visit_session_cover(si.tenant_id, si.visit_id) c WHERE c.selection_item_id = si.id AND c.session_id IS NOT NULL),
                                   'free', EXISTS (SELECT 1 FROM public.visit_session_cover(si.tenant_id, si.visit_id) c WHERE c.selection_item_id = si.id AND c.session_id IS NULL),
                                   'dropped', public.selection_item_dropped(si)) ORDER BY si.id)
                           FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
                          WHERE si.tenant_id = v.tenant_id AND si.visit_id = v.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- 0248 body.
CREATE OR REPLACE FUNCTION public.addition_visit_list(p_visit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  v public.visits;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR a.branch_id IS NOT NULL AND v.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('visit_id', v.id, 'branch_id', v.branch_id, 'closed', v.closed_at IS NOT NULL, 'payment', v.payment,
    'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, a.role = 'auditor'),
    'additions', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'plan_item_id', t.id, 'request_id', q.id, 'item_id', cv.item_id, 'name', cv.name, 'quantity', t.qty,
        'price', public.catalog_branch_price(cv.item_id, v.branch_id, clock_timestamp()),
        'consent_active', public.consent_state(t.tenant_id, t.plan_id) = 'active' AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id),
        'authorized_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = q.tenant_id AND s.id = q.decided_by),
        'release', (SELECT jsonb_build_object('id', r.id, 'released_at', r.released_at,
                      'released_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.released_by),
                      'collector', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.collector_staff_id))
                      FROM public.addition_releases r WHERE r.tenant_id = t.tenant_id AND r.plan_item_id = t.id),
        'invoice_line_id', (public.addition_line(v.tenant_id, v.id, t.id)).id,
        'invoice_id', (public.addition_line(v.tenant_id, v.id, t.id)).invoice_id,
        'paid', public.addition_paid(v.tenant_id, v.id, t.id),
        'session', EXISTS (SELECT 1 FROM public.visit_session_cover(v.tenant_id, v.id) c WHERE c.plan_item_id = t.id AND c.session_id IS NOT NULL),
        'free', EXISTS (SELECT 1 FROM public.visit_session_cover(v.tenant_id, v.id) c WHERE c.plan_item_id = t.id AND c.session_id IS NULL),
        'counted', EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id
                             AND e.state = 'finished' AND e.counted)) ORDER BY q.decided_at, t.id)
      FROM public.clinical_requests q
      JOIN public.plan_items t ON t.tenant_id = q.tenant_id AND t.id = q.added_item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
     WHERE q.tenant_id = v.tenant_id AND q.visit_id = v.id AND public.addition_of_visit(v.tenant_id, v.id, t.id)), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- 0232 body.
CREATE OR REPLACE FUNCTION public.treatment_payment_blocker(v visits, p_item uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_addition boolean;
  v_released boolean;
  v_need numeric := public.treatment_item_units(v.tenant_id, v.id, p_item);
  v_taken numeric;
  l public.invoice_lines;
BEGIN
  IF EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = v.tenant_id AND f.visit_id = v.id AND f.plan_item_id = p_item AND f.withdrawn_at IS NULL) THEN
    RETURN NULL; -- P06 (rulebook 23): care for a problem the clinic caused never waits for money
  END IF;
  IF v.payment = 'blocked' THEN
    RETURN 'payment_unpaid';
  END IF;
  IF (public.package_covering_session(v.tenant_id, v.id, p_item)).id IS NOT NULL THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued'
               AND public.invoice_is_ordinary(i.tenant_id, i.id) AND public.kasir_outstanding(i.tenant_id, i.id) > 0
               AND EXISTS (SELECT 1 FROM public.invoice_lines sl JOIN public.catalog_items ci ON ci.tenant_id = sl.tenant_id AND ci.id = sl.item_id AND ci.kind <> 'product'
                            WHERE sl.tenant_id = i.tenant_id AND sl.invoice_id = i.id))
     OR v.payment = 'in_progress' AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued')
        AND NOT public.addition_unbilled_counted(v.tenant_id, v.id) THEN
    RETURN 'payment_unpaid';
  END IF;
  v_addition := public.addition_of_visit(v.tenant_id, v.id, p_item);
  v_released := v_addition AND EXISTS (SELECT 1 FROM public.addition_releases r WHERE r.tenant_id = v.tenant_id AND r.visit_id = v.id AND r.plan_item_id = p_item);
  -- An addition is judged by its own line only, on a later visit too (BILL-14): never by another line of the same service.
  l := public.treatment_own_line(v.tenant_id, v.id, p_item);
  IF l.id IS NOT NULL THEN
    v_taken := (SELECT coalesce(sum(public.treatment_item_units(e.tenant_id, e.visit_id, e.plan_item_id)), 0)
                  FROM public.treatment_item_chain(v.tenant_id, p_item) k JOIN public.treatment_executions e ON e.plan_item_id = ANY (k.items)
                 WHERE e.tenant_id = v.tenant_id AND NOT public.package_execution_covered(e.tenant_id, e.id)
                   AND (e.state <> 'finished' OR e.counted OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = e.tenant_id
                          AND b.source_kind = 'treatment_execution' AND b.source_id = e.id)));
    IF public.line_units_left(v.tenant_id, ARRAY[l.id], v_taken, 'infinity', true) >= v_need THEN
      IF v_released OR public.kasir_line_paid(l.tenant_id, l.id) >= l.line_total - l.cancelled_amount THEN
        RETURN NULL;
      ELSIF v_addition THEN
        RETURN 'payment_unpaid';
      END IF;
    ELSIF v_addition THEN
      RETURN CASE WHEN public.line_units_left(v.tenant_id, ARRAY[l.id], v_taken, 'infinity', false) >= v_need THEN 'refund_pending' ELSE 'refunded' END;
    END IF;
  ELSIF v_addition THEN
    RETURN CASE WHEN NOT v_released THEN 'payment_unpaid' END;
  END IF;
  RETURN CASE WHEN public.treatment_units_left(v, p_item, 'free') >= v_need THEN NULL
              WHEN public.treatment_units_left(v, p_item, 'kept') >= v_need THEN 'refund_pending'
              WHEN EXISTS (SELECT 1 FROM public.treatment_item_chain(v.tenant_id, p_item) k CROSS JOIN LATERAL public.treatment_visit_units(v.tenant_id, v.id, k.services) u WHERE u.billed > 0)
                   AND public.treatment_units_left(v, p_item, 'billed') >= v_need THEN 'refunded'
              ELSE 'payment_unpaid' END;
END
$$;--> statement-breakpoint

-- ── The consultation fee ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.consultation_fees DROP CONSTRAINT consultation_fees_check;--> statement-breakpoint
ALTER TABLE public.consultation_fees ADD CONSTRAINT consultation_fees_check CHECK (((state = ANY (ARRAY['charged'::text, 'waived'::text, 'recharged'::text])) AND (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$'::text) AND ((waiver IS NULL) OR (waiver = ANY (ARRAY['purchase'::text, 'package_session'::text, 'control'::text, 'complaint'::text, 'free_work'::text]))) AND ((state = 'charged'::text) = (waiver IS NULL)) AND ((state <> 'charged'::text) OR (fee_line_id IS NOT NULL)) AND ((state <> 'waived'::text) OR (fee_line_id IS NULL)) AND (((state = 'charged'::text) OR (waiver = 'purchase'::text)) = (fee_amount IS NOT NULL)) AND ((fee_amount IS NULL) OR ((fee_amount >= 1) AND (fee_amount <= '1000000000000'::bigint))) AND ((waiver = 'control'::text) = (control_id IS NOT NULL)) AND ((waiver = 'complaint'::text) = (complaint_task_id IS NOT NULL)) AND ((state = 'recharged'::text) = (recharged_at IS NOT NULL)) AND ((state <> 'recharged'::text) OR ((waiver = 'purchase'::text) AND (fee_line_id IS NOT NULL) AND (num_nonnulls(recharge_refund_id, recharge_package_id) = 1) AND ((deducted >= 0) AND (deducted <= fee_amount)))) AND ((state = 'recharged'::text) OR (num_nonnulls(recharge_refund_id, recharge_package_id, deducted) = 0)) AND (decided_as = ANY (ARRAY['owner'::text, 'admin_pusat'::text, 'manager'::text, 'fo_cashier'::text, 'finance'::text]))));--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.package_on_visit(p_tenant uuid, p_visit uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  SELECT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = p_tenant AND s.reserved_visit_id = p_visit)
      OR EXISTS (SELECT 1 FROM public.package_sessions s JOIN public.treatment_executions e ON e.tenant_id = s.tenant_id AND e.id = s.reserved_execution_id
                  WHERE s.tenant_id = p_tenant AND e.visit_id = p_visit)
      OR public.visit_free_work(p_tenant, p_visit, true) -- P06: every reader asks the same thing, is the consultation fee owed
$$;--> statement-breakpoint
-- 0095 body.
CREATE OR REPLACE FUNCTION public.consultation_fee_on_close(v visits, p_staff uuid, p_role text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  v_at timestamptz := clock_timestamp();
  v_inv uuid;
  v_line public.invoice_lines;
  v_lines uuid[];
  v_amount bigint;
  v_control uuid;
  v_id uuid := public.uuid_generate_v7();
  v_key text := 'visit_close:' || v.id::text;
  v_patient uuid := public.patient_canonical(v.tenant_id, v.patient_id);
BEGIN
  IF EXISTS (SELECT 1 FROM public.consultation_fees f WHERE f.tenant_id = v.tenant_id AND f.visit_id = v.id) THEN
    RETURN;
  END IF;
  v_inv := public.consultation_live_invoice(v.tenant_id, v.id);
  IF v_inv IS NOT NULL THEN
    SELECT * INTO v_line FROM public.invoice_lines l WHERE l.tenant_id = v.tenant_id AND l.invoice_id = v_inv;
    INSERT INTO public.consultation_fees (id, tenant_id, branch_id, visit_id, patient_id, state, fee_amount, fee_line_id, decided_by, decided_as, decided_at, command_key)
    VALUES (v_id, v.tenant_id, v.branch_id, v.id, v_patient, 'charged', v_line.line_total, v_line.id, p_staff, p_role, v_at, v_key);
    RETURN;
  END IF;
  v_amount := public.consultation_fee_amount(v_at);
  IF v_amount IS NULL OR NOT public.consultation_visit(v.tenant_id, v.id) THEN
    RETURN;
  END IF;
  v_lines := public.consultation_qualifying_lines(v, v_at);
  IF cardinality(v_lines) > 0 THEN
    INSERT INTO public.consultation_fees (id, tenant_id, branch_id, visit_id, patient_id, state, waiver, fee_amount, decided_by, decided_as, decided_at, command_key)
    VALUES (v_id, v.tenant_id, v.branch_id, v.id, v_patient, 'waived', 'purchase', v_amount, p_staff, p_role, v_at, v_key);
    INSERT INTO public.consultation_fee_purchases (tenant_id, branch_id, fee_id, invoice_line_id)
    SELECT v.tenant_id, v.branch_id, v_id, x FROM unnest(v_lines) x;
  ELSIF public.visit_free_work(v.tenant_id, v.id, false) THEN -- P06
    INSERT INTO public.consultation_fees (id, tenant_id, branch_id, visit_id, patient_id, state, waiver, decided_by, decided_as, decided_at, command_key)
    VALUES (v_id, v.tenant_id, v.branch_id, v.id, v_patient, 'waived', 'free_work', p_staff, p_role, v_at, v_key);
  ELSIF public.package_on_visit(v.tenant_id, v.id) THEN
    INSERT INTO public.consultation_fees (id, tenant_id, branch_id, visit_id, patient_id, state, waiver, decided_by, decided_as, decided_at, command_key)
    VALUES (v_id, v.tenant_id, v.branch_id, v.id, v_patient, 'waived', 'package_session', p_staff, p_role, v_at, v_key);
  ELSE
    v_control := public.consultation_valid_control(v, v_at);
    IF v_control IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: consultation_fee_due' USING ERRCODE = '55000';
    END IF;
    UPDATE public.consultation_controls SET state = 'used', used_visit_id = v.id, used_at = v_at WHERE tenant_id = v.tenant_id AND id = v_control;
    INSERT INTO public.consultation_fees (id, tenant_id, branch_id, visit_id, patient_id, state, waiver, control_id, decided_by, decided_as, decided_at, command_key)
    VALUES (v_id, v.tenant_id, v.branch_id, v.id, v_patient, 'waived', 'control', v_control, p_staff, p_role, v_at, v_key);
  END IF;
  PERFORM public.audit_append('money_correction', 'consultation_fee', v_id, 'success', 'consultation_fee_waived');
END
$$;--> statement-breakpoint
-- 0253 body: linked care (P06) is no delivery of a paid line of the same service.
CREATE OR REPLACE FUNCTION public.subledger_performance(p_tenant uuid, p_from timestamp with time zone DEFAULT '-infinity'::timestamp with time zone, p_to timestamp with time zone DEFAULT 'infinity'::timestamp with time zone)
 RETURNS TABLE(at timestamp with time zone, branch_id uuid, amount bigint, source_kind text, source_id uuid, line_id uuid)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $$
#variable_conflict use_column
BEGIN
RETURN QUERY
WITH rf AS MATERIALIZED (SELECT DISTINCT unnest(public.line_group(p_tenant, r.invoice_line_id)) AS line_id FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND NOT r.delivered)
-- the delivered ordinary line of a counted single treatment (the commission performer's line rule, 0102): the visit's line of the plan item,
-- else its unlinked line of the same service unless the item was an approved addition; never a package line or a covered execution
-- 0188: net of a refund paid before the delivery (line_group_state), asked only for a line whose group has one
SELECT x.finished_at, x.branch_id, -CASE WHEN rf.line_id IS NULL THEN ((x.line_total - x.vat_amount) * x.qty) / x.quantity ELSE (SELECT s.net FROM public.line_group_state(p_tenant, x.line_id, x.id, x.qty, x.finished_at) s) END,
       'treatment_execution', x.id, x.line_id
  FROM (SELECT DISTINCT ON (e.id) e.id, e.branch_id, e.finished_at, t.qty, l.id AS line_id, l.line_total, l.vat_amount, l.quantity
          FROM public.treatment_executions e
          JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
          LEFT JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
          JOIN public.invoices i ON i.tenant_id = e.tenant_id AND i.visit_id = e.visit_id AND i.state = 'issued' AND NOT i.consultation
          JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.substitution_id IS NULL
           AND (l.plan_item_id = e.plan_item_id OR l.plan_item_id IS NULL AND l.item_id = cv.item_id
                                                   AND NOT (t.request_id IS NOT NULL AND public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id)))
         WHERE e.tenant_id = p_tenant AND e.state = 'finished' AND e.counted AND e.finished_at >= p_from AND e.finished_at <= p_to AND (e.finished_at < p_to OR p_to = 'infinity')
           AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)
           AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = e.tenant_id AND f.visit_id = e.visit_id AND f.plan_item_id = e.plan_item_id AND f.withdrawn_at IS NULL) -- P06: linked care delivers no line
           -- package_execution_covered (0091), as two joins: the function's OR over an array reads every session per execution
           AND NOT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = e.tenant_id AND s.reserved_execution_id = e.id)
           AND NOT EXISTS (SELECT 1 FROM (SELECT unnest(s.returned_execution_ids) AS id FROM public.package_sessions s
                                           WHERE s.tenant_id = p_tenant AND cardinality(s.returned_execution_ids) > 0) r WHERE r.id = e.id)
         ORDER BY e.id, (l.plan_item_id IS NOT NULL) DESC, l.created_at, l.id) x
  LEFT JOIN rf ON rf.line_id = x.line_id
UNION ALL
-- a handed product: its counter line, or the visit's line of that catalog item (0188: the line linked to its selection row first, as its journal)
SELECT x.handed_at, x.branch_id, -CASE WHEN rf.line_id IS NULL THEN floor(((x.line_total - x.vat_amount) * x.quantity) / x.line_qty)::bigint ELSE (SELECT s.net FROM public.line_group_state(p_tenant, x.line_id, x.id, x.quantity, x.handed_at) s) END,
       'dispensing', x.id, x.line_id
  FROM (SELECT d.id, d.branch_id, d.handed_at, d.quantity, l.id AS line_id, l.line_total, l.vat_amount, l.quantity AS line_qty
          FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id
         WHERE d.tenant_id = p_tenant AND d.state = 'handed' AND d.handed_at >= p_from AND d.handed_at <= p_to AND (d.handed_at < p_to OR p_to = 'infinity')
        UNION ALL
        (SELECT DISTINCT ON (d.id) d.id, d.branch_id, d.handed_at, CASE WHEN l.dispensing_id = d.id THEN ceil(d.quantity) ELSE d.quantity END, l.id, l.line_total, l.vat_amount, l.quantity
           FROM public.dispensings d
           JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
           JOIN public.invoices i ON i.tenant_id = d.tenant_id AND i.visit_id = d.visit_id AND i.state = 'issued'
           JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.item_id = si.catalog_item_id
            AND l.plan_item_id IS NULL AND l.substitution_id IS NULL AND (l.dispensing_id IS NULL OR l.dispensing_id = d.id)
            AND (coalesce(l.dispensing_id = d.id OR l.selection_item_id = d.selection_item_id, false) -- 0253: a paid rest hangs on the same line
                 OR NOT EXISTS (SELECT 1 FROM public.dispensings od WHERE od.tenant_id = l.tenant_id AND od.invoice_line_id = l.id))
          WHERE d.tenant_id = p_tenant AND d.state = 'handed' AND d.invoice_line_id IS NULL AND d.handed_at >= p_from AND d.handed_at <= p_to AND (d.handed_at < p_to OR p_to = 'infinity')
            AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)
            AND NOT EXISTS (SELECT 1 FROM public.dispensing_releases dr WHERE dr.tenant_id = d.tenant_id AND dr.dispensing_id = d.id AND dr.kind = 'complaint')
          ORDER BY d.id, (l.dispensing_id IS NOT NULL AND (l.line_total = 0 OR l.cancelled_amount + l.moved_to_balance < l.line_total)) DESC, (l.dispensing_id IS NOT NULL) DESC, (l.selection_item_id = d.selection_item_id) DESC NULLS LAST, (l.selection_item_id IS NULL) DESC, l.created_at, l.id)) x
  LEFT JOIN rf ON rf.line_id = x.line_id
UNION ALL
-- a charged (or recharged) consultation fee
SELECT c.at, f.branch_id, -(l.line_total - l.vat_amount), 'consultation_fee', f.id, l.id
  FROM public.consultation_fees f JOIN public.invoice_lines l ON l.tenant_id = f.tenant_id AND l.id = f.fee_line_id
 CROSS JOIN LATERAL (SELECT CASE WHEN f.state = 'recharged' THEN f.recharged_at ELSE f.decided_at END AS at) c
 WHERE f.tenant_id = p_tenant AND f.state IN ('charged','recharged') AND c.at >= p_from AND (c.at < p_to OR p_to = 'infinity');
END
$$;--> statement-breakpoint

-- ── Commands and lists ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- What a touch-up may repeat: the patient's paid treatments, newest first; 'given': how many free ones it already had. For the desk that makes the bill.
CREATE FUNCTION public.touch_up_options(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  v_patient uuid;
BEGIN
  SELECT public.patient_canonical(p.tenant_id, p.id) INTO v_patient FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient;
  IF v_patient IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(x.j ORDER BY x.at DESC, x.id) FROM (
      SELECT l.id, i.issued_at AS at, jsonb_build_object('line_id', l.id, 'name', cv.name, 'invoice_number', i.number, 'issued_at', i.issued_at, 'branch', b.name, 'amount', l.line_total,
               'given', (SELECT count(*) FROM public.line_discount_reasons d JOIN public.invoice_lines dl ON dl.tenant_id = d.tenant_id AND dl.id = d.invoice_line_id AND dl.discount > 0
                           JOIN public.invoices di ON di.tenant_id = dl.tenant_id AND di.id = dl.invoice_id AND di.state = 'issued'
                          WHERE d.tenant_id = l.tenant_id AND d.original_line_id = l.id)) AS j
        FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
        JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id JOIN public.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id
       WHERE i.tenant_id = a.tenant_id AND i.patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient)) AND public.touch_up_original(l.tenant_id, l.id, v_patient)
       ORDER BY i.issued_at DESC, l.id LIMIT 50) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.touch_up_options(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.touch_up_options(uuid) TO clinic_app;--> statement-breakpoint

-- The doctor or nurse in the room marks a treatment as care for a problem of an earlier one, linked to the complaint or the incident. No approval: the link is the proof.
CREATE FUNCTION public.free_care_mark(p_key text, p_visit uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits := public.treatment_visit_locked(a.tenant_id, a.branch_id, p_visit);
  f public.visit_free_items;
  v_item uuid;
  v_complaint uuid;
  v_incident uuid;
  v_cluster uuid[];
  v_id uuid;
  c_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
BEGIN
  IF a.role NOT IN ('doctor','nurse') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a doctor or a nurse marks free care' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'plan_item_id' - 'complaint_id' - 'incident_id' <> '{}'::jsonb OR coalesce(p ->> 'plan_item_id', '') !~ c_uuid
     OR (p ? 'complaint_id') = (p ? 'incident_id') OR coalesce(p ->> 'complaint_id', p ->> 'incident_id', '') !~ c_uuid OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: free_care' USING ERRCODE = '22023';
  END IF;
  v_item := (p ->> 'plan_item_id')::uuid;
  SELECT * INTO f FROM public.visit_free_items x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF f.id IS NOT NULL THEN
    IF f.visit_id <> v.id OR f.plan_item_id <> v_item THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: free care with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN f.id;
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.plan_items t JOIN public.care_plans tp ON tp.tenant_id = t.tenant_id AND tp.id = t.plan_id
                   JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id AND ci.kind = 'service'
                  WHERE t.tenant_id = v.tenant_id AND t.id = v_item AND t.removed_at IS NULL AND public.patient_canonical(tp.tenant_id, tp.patient_id) = public.patient_canonical(v.tenant_id, v.patient_id)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: treatment not found' USING ERRCODE = 'P0002';
  END IF;
  v_cluster := public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id));
  SELECT c.id INTO v_complaint FROM public.complaint_tasks c WHERE c.tenant_id = v.tenant_id AND c.branch_id = v.branch_id AND c.id = (p ->> 'complaint_id')::uuid
     AND c.kind = 'klinis' AND c.patient_id = ANY (v_cluster);
  SELECT c.id INTO v_incident FROM public.clinical_incidents c WHERE c.tenant_id = v.tenant_id AND c.branch_id = v.branch_id AND c.id = (p ->> 'incident_id')::uuid
     AND c.patient_id = ANY (v_cluster);
  IF v_complaint IS NULL AND v_incident IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: complaint not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = v_item) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_started' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visit_free_items x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.plan_item_id = v_item AND x.withdrawn_at IS NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_free' USING ERRCODE = '55000';
  END IF;
  -- billed on this visit, or paid earlier: the money goes back first, by a refund
  IF (public.treatment_own_line(v.tenant_id, v.id, v_item)).id IS NOT NULL
     OR NOT public.addition_of_visit(v.tenant_id, v.id, v_item) AND (public.treatment_visit_units(v.tenant_id, v.id, ARRAY[public.treatment_billed_service(v.tenant_id, v_item)])).billed > 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_billed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visit_session_cover(v.tenant_id, v.id) c WHERE c.plan_item_id = v_item AND c.session_id IS NOT NULL)
     OR (public.package_covering_session(v.tenant_id, v.id, v_item)).id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: session_reserved' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.visit_free_items (tenant_id, branch_id, visit_id, plan_item_id, complaint_id, incident_id, value, command_key, marked_by, marked_as)
  VALUES (v.tenant_id, v.branch_id, v.id, v_item, v_complaint, v_incident,
          (public.catalog_branch_price(public.treatment_billed_service(v.tenant_id, v_item), v.branch_id, clock_timestamp()) * public.treatment_item_units(v.tenant_id, v.id, v_item))::bigint, p_key, a.staff_id, a.role)
  RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'visit', v.id, 'success', 'free_care_marked');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.free_care_mark(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.free_care_mark(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.free_care_withdraw(p_visit uuid, p_item uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits := public.treatment_visit_locked(a.tenant_id, a.branch_id, p_visit);
  v_id uuid;
BEGIN
  IF a.role NOT IN ('doctor','nurse') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a doctor or a nurse marks free care' USING ERRCODE = '42501';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = p_item) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_started' USING ERRCODE = '55000';
  END IF;
  UPDATE public.visit_free_items SET withdrawn_by = a.staff_id, withdrawn_as = a.role, withdrawn_at = clock_timestamp()
   WHERE tenant_id = v.tenant_id AND visit_id = v.id AND plan_item_id = p_item AND withdrawn_at IS NULL RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: free care not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('settings_change', 'visit', v.id, 'success', 'free_care_withdrawn');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.free_care_withdraw(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.free_care_withdraw(uuid, uuid) TO clinic_app;--> statement-breakpoint

-- For the room: what the marks of this visit are, and which complaints and incidents of the patient a mark may name (dates and state only).
CREATE FUNCTION public.free_care_get(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  v_cluster uuid[];
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit AND x.branch_id = a.branch_id;
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  v_cluster := public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id));
  RETURN jsonb_build_object('can_mark', a.role IN ('doctor','nurse') AND v.closed_at IS NULL,
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('plan_item_id', f.plan_item_id, 'marked_at', f.marked_at, 'marked_by', s.display_name, 'cause', CASE WHEN f.complaint_id IS NULL THEN 'incident' ELSE 'complaint' END)
                                        ORDER BY f.marked_at) FROM public.visit_free_items f JOIN public.staff s ON s.tenant_id = f.tenant_id AND s.id = f.marked_by
                        WHERE f.tenant_id = v.tenant_id AND f.visit_id = v.id AND f.withdrawn_at IS NULL), '[]'::jsonb),
    'complaints', CASE WHEN a.role IN ('doctor','nurse') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'at', c.created_at, 'open', c.state <> 'resolved') ORDER BY c.created_at DESC) FROM public.complaint_tasks c
                        WHERE c.tenant_id = v.tenant_id AND c.branch_id = v.branch_id AND c.kind = 'klinis' AND c.patient_id = ANY (v_cluster)), '[]'::jsonb) ELSE '[]'::jsonb END,
    'incidents', CASE WHEN a.role IN ('doctor','nurse') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'at', c.occurred_at) ORDER BY c.occurred_at DESC) FROM public.clinical_incidents c
                        WHERE c.tenant_id = v.tenant_id AND c.branch_id = v.branch_id AND c.patient_id = ANY (v_cluster)), '[]'::jsonb) ELSE '[]'::jsonb END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.free_care_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.free_care_get(uuid) TO clinic_app;--> statement-breakpoint

-- Free work of a period for the owner (and the auditor): what it was worth at the normal price, why, who asked and approved, and the doctor of the visit. No patient.
CREATE FUNCTION public.free_work_list(p_from date, p_to date, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read free work' USING ERRCODE = '42501';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  IF p_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('at', x.at, 'branch', b.name, 'reason', x.reason, 'reason_text', x.why, 'item', x.item, 'value', x.value, 'invoice_id', x.invoice_id, 'invoice_number', x.number,
                            'doctor_id', d.id, 'doctor', d.display_name, 'asked_by', q.display_name, 'approved_by', p.display_name) ORDER BY x.at DESC, x.id)
    FROM (
      SELECT l.id, l.tenant_id, l.branch_id, coalesce(ap.decided_at, i.issued_at) AS at, coalesce(r.reason, 'lain') AS reason,
             CASE WHEN r.id IS NOT NULL THEN public.discount_reason_text(l.tenant_id, r.reason, r.note, r.original_line_id, r.waives_fee) END AS why,
             cv.name AS item, l.discount AS value, i.id AS invoice_id, i.number, i.visit_id, coalesce(ap.requested_by, i.issued_by) AS asked, coalesce(ap.decided_by, i.issued_by) AS approved
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
        JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
        LEFT JOIN public.line_discount_reasons r ON r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id
        LEFT JOIN public.approvals ap ON ap.tenant_id = l.tenant_id AND ap.id = l.discount_approval_id
       WHERE l.tenant_id = a.tenant_id AND l.discount_kind = 'manual' AND l.discount > 0 AND l.line_total = 0
      UNION ALL
      SELECT f.id, f.tenant_id, f.branch_id, e.started_at, 'perawatan', NULL, cv.name, f.value, NULL, NULL, f.visit_id, f.marked_by, NULL
        FROM public.visit_free_items f JOIN public.treatment_executions e ON e.tenant_id = f.tenant_id AND e.visit_id = f.visit_id AND e.plan_item_id = f.plan_item_id
        JOIN public.plan_items t ON t.tenant_id = f.tenant_id AND t.id = f.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       WHERE f.tenant_id = a.tenant_id AND f.withdrawn_at IS NULL) x
    JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id
    LEFT JOIN public.examinations ex ON ex.tenant_id = x.tenant_id AND ex.visit_id = x.visit_id
    LEFT JOIN public.staff d ON d.tenant_id = x.tenant_id AND d.id = ex.author_id
    LEFT JOIN public.staff q ON q.tenant_id = x.tenant_id AND q.id = x.asked
    LEFT JOIN public.staff p ON p.tenant_id = x.tenant_id AND p.id = x.approved
   WHERE (p_branch IS NULL OR x.branch_id = p_branch) AND (x.at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.free_work_list(date, date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.free_work_list(date, date, uuid) TO clinic_app;
