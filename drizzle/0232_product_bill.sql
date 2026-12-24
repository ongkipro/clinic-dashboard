-- P03 (rulebook 26, 27, part of 23): a visit product or medicine leaves the pharmacy only when its own bill line is paid; a second bill of the visit holds
-- products only (or a treatment whose money went back in full); a signed prescription appears at the cashier. Expand-only. The new rules hold for what is
-- queued from product_gate_from() on: an older row keeps the rule it started with (the visit's payment step), and appears on none of the new lists.

DO $do$ BEGIN
  EXECUTE format('CREATE FUNCTION public.product_gate_from() RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $f$ SELECT %L::timestamptz $f$',
                 to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') || '+00');
END $do$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.product_gate_from() FROM PUBLIC;--> statement-breakpoint

-- The bill line of one waiting medicine (or of a product with a broken quantity, which selection_item_id cannot name): set once by invoice_issue, never inferred.
ALTER TABLE "invoice_lines" ADD COLUMN "dispensing_id" uuid;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_dispensing_key" UNIQUE("tenant_id","invoice_id","dispensing_id");--> statement-breakpoint
CREATE INDEX "invoice_lines_dispensing_idx" ON "invoice_lines" USING btree ("tenant_id","dispensing_id");--> statement-breakpoint
ALTER TABLE public.invoice_lines ADD CONSTRAINT invoice_lines_dispensing_fk FOREIGN KEY (tenant_id, dispensing_id)
  REFERENCES public.dispensings (tenant_id, id) ON DELETE RESTRICT;--> statement-breakpoint

-- "Tidak diambil": front office marks what the patient does not take, only the pharmacist takes it off the queue.
CREATE TABLE "product_declines" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"dispensing_id" uuid NOT NULL,
	"units" integer NOT NULL,
	"cause" text NOT NULL,
	"command_key" text NOT NULL,
	"declined_by" uuid NOT NULL,
	"declined_as" text NOT NULL,
	"declined_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"ended" text,
	"ended_by" uuid,
	"ended_as" text,
	"ended_at" timestamp with time zone,
	CONSTRAINT "product_declines_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "product_declines_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "product_declines_check" CHECK ("product_declines"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "product_declines"."units" between 1 and 10000
      and "product_declines"."cause" in ('not_taken','refunded') and "product_declines"."declined_as" in ('owner','manager','fo_cashier','finance')
      and num_nonnulls("product_declines"."ended", "product_declines"."ended_by", "product_declines"."ended_as", "product_declines"."ended_at") in (0, 4)
      and ("product_declines"."ended" is null or "product_declines"."ended" in ('withdrawn','settled','released')))
);
--> statement-breakpoint
-- A medicine that goes out before it is paid: for the patient's safety (billed after, the unpaid part becomes a debt), or because a recorded complaint or
-- incident needs it (Rp0 to the patient, the cost is the clinic's).
CREATE TABLE "dispensing_releases" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"dispensing_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"reason" text,
	"complaint_id" uuid,
	"incident_id" uuid,
	"command_key" text NOT NULL,
	"released_by" uuid NOT NULL,
	"released_as" text NOT NULL,
	"released_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "dispensing_releases_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "dispensing_releases_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "dispensing_releases_dispensing_key" UNIQUE("tenant_id","dispensing_id"),
	CONSTRAINT "dispensing_releases_check" CHECK ("dispensing_releases"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "dispensing_releases"."released_as" in ('pharmacist','doctor')
      and ("dispensing_releases"."kind" = 'safety' and "dispensing_releases"."reason" is not null and num_nonnulls("dispensing_releases"."complaint_id", "dispensing_releases"."incident_id") = 0
           or "dispensing_releases"."kind" = 'complaint' and num_nonnulls("dispensing_releases"."complaint_id", "dispensing_releases"."incident_id") = 1)
      and ("dispensing_releases"."reason" is null or length(btrim("dispensing_releases"."reason")) between 3 and 300))
);
--> statement-breakpoint
ALTER TABLE "product_declines" ADD CONSTRAINT "product_declines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_declines" ADD CONSTRAINT "product_declines_visit_fk" FOREIGN KEY ("tenant_id","branch_id","visit_id") REFERENCES "public"."visits"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_declines" ADD CONSTRAINT "product_declines_dispensing_fk" FOREIGN KEY ("tenant_id","branch_id","dispensing_id") REFERENCES "public"."dispensings"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_declines" ADD CONSTRAINT "product_declines_by_fk" FOREIGN KEY ("tenant_id","declined_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_declines" ADD CONSTRAINT "product_declines_ended_by_fk" FOREIGN KEY ("tenant_id","ended_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "product_declines_open_key" ON "product_declines" USING btree ("tenant_id","dispensing_id") WHERE "product_declines"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "product_declines_visit_idx" ON "product_declines" USING btree ("tenant_id","visit_id");--> statement-breakpoint
ALTER TABLE "dispensing_releases" ADD CONSTRAINT "dispensing_releases_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dispensing_releases" ADD CONSTRAINT "dispensing_releases_dispensing_fk" FOREIGN KEY ("tenant_id","branch_id","dispensing_id") REFERENCES "public"."dispensings"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.dispensing_releases ADD CONSTRAINT dispensing_releases_complaint_fk FOREIGN KEY (tenant_id, complaint_id) REFERENCES public.complaint_tasks (tenant_id, id) ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE public.dispensing_releases ADD CONSTRAINT dispensing_releases_incident_fk FOREIGN KEY (tenant_id, incident_id) REFERENCES public.clinical_incidents (tenant_id, id) ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "dispensing_releases" ADD CONSTRAINT "dispensing_releases_by_fk" FOREIGN KEY ("tenant_id","released_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.product_declines ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY product_declines_read ON public.product_declines FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','auditor','finance','manager','fo_cashier','pharmacist']) AND public.selection_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.product_declines TO clinic_app;--> statement-breakpoint
CREATE POLICY product_declines_operator_read ON public.product_declines FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.product_declines', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.product_declines TO clinic_operator;--> statement-breakpoint
ALTER TABLE public.dispensing_releases ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY dispensing_releases_read ON public.dispensing_releases FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.pharmacy_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.dispensing_releases TO clinic_app;--> statement-breakpoint
CREATE TRIGGER product_declines_no_truncate BEFORE TRUNCATE ON public.product_declines FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.product_declines ENABLE ALWAYS TRIGGER product_declines_no_truncate;--> statement-breakpoint
CREATE TRIGGER dispensing_releases_no_truncate BEFORE TRUNCATE ON public.dispensing_releases FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.dispensing_releases ENABLE ALWAYS TRIGGER dispensing_releases_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.product_declines', 'branch-scoped', 'pharmacy', '{owner,auditor,finance,manager,fo_cashier,pharmacist}', 'product bill definers (src/modules/pharmacy/product-bill)', 'the visit''s branch'),
  ('public.dispensing_releases', 'branch-scoped', 'pharmacy', '{pharmacist,doctor,facility_head,records_officer}', 'product bill definers (src/modules/pharmacy/product-bill)', 'the dispensing''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.product_declines', 'personal'), ('public.dispensing_releases', 'never');--> statement-breakpoint

CREATE FUNCTION public.product_declines_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a declined product is never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.ended_at IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.dispensing_id AND d.visit_id = NEW.visit_id
                                                 AND d.state IN ('queued','prepared')) THEN
      RAISE EXCEPTION 'only a waiting product of the visit is declined' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF to_jsonb(NEW) - 'ended' - 'ended_by' - 'ended_as' - 'ended_at' IS DISTINCT FROM to_jsonb(OLD) - 'ended' - 'ended_by' - 'ended_as' - 'ended_at'
     OR OLD.ended_at IS NOT NULL OR NEW.ended_at IS NULL THEN
    RAISE EXCEPTION 'a declined product ends once and keeps what was declined' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.product_declines_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER product_declines_guard BEFORE INSERT OR UPDATE OR DELETE ON public.product_declines FOR EACH ROW EXECUTE FUNCTION public.product_declines_guard();--> statement-breakpoint
ALTER TABLE public.product_declines ENABLE ALWAYS TRIGGER product_declines_guard;--> statement-breakpoint
CREATE FUNCTION public.dispensing_releases_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'a release is never changed or deleted' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = NEW.tenant_id AND d.id = NEW.dispensing_id AND d.prescription_item_id IS NOT NULL AND d.state IN ('queued','prepared')) THEN
    RAISE EXCEPTION 'only a waiting medicine of a prescription is released' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_releases_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER dispensing_releases_guard BEFORE INSERT OR UPDATE OR DELETE ON public.dispensing_releases FOR EACH ROW EXECUTE FUNCTION public.dispensing_releases_guard();--> statement-breakpoint
ALTER TABLE public.dispensing_releases ENABLE ALWAYS TRIGGER dispensing_releases_guard;--> statement-breakpoint

-- ── What pays for one waiting product ──
-- A line owned by its own dispensing (a counter sale, or a product added on a later visit bill) bills nothing else of the visit.
CREATE FUNCTION public.line_owned(p_tenant uuid, p_line uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.invoice_line_id = p_line)
$$;--> statement-breakpoint
-- The money of the line went back in full before anything was delivered: the item may be billed again.
CREATE FUNCTION public.line_undone(l public.invoice_lines) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT l.line_total > 0 AND l.cancelled_amount + coalesce((SELECT sum(f.amount) FROM public.refunds f WHERE f.tenant_id = l.tenant_id AND f.invoice_line_id = l.id
                                                               AND f.state = 'paid' AND NOT f.delivered), 0) >= l.line_total
$$;--> statement-breakpoint
CREATE FUNCTION public.dispensing_covered(p_tenant uuid, p_dispensing uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.dispensing_releases r WHERE r.tenant_id = p_tenant AND r.dispensing_id = p_dispensing AND r.kind = 'complaint')
$$;--> statement-breakpoint
CREATE FUNCTION public.dispensing_exact_line(d public.dispensings) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT l.id FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
   WHERE l.tenant_id = d.tenant_id AND i.state = 'issued' AND (l.dispensing_id = d.id OR l.selection_item_id = d.selection_item_id) AND NOT public.line_undone(l)
   ORDER BY l.created_at DESC, l.id DESC LIMIT 1
$$;--> statement-breakpoint

-- dispensing_billed_by (from 0188_refund_follows_money.sql): the line that names a dispensing bills that one only; a line with its own dispensing bills no other; what the clinic covers is billed by none
CREATE OR REPLACE FUNCTION public.dispensing_billed_by(d public.dispensings, l public.invoice_lines) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN d.tenant_id <> l.tenant_id THEN false
    WHEN d.invoice_line_id IS NOT NULL THEN d.invoice_line_id = l.id
    WHEN l.dispensing_id IS NOT NULL THEN l.dispensing_id = d.id
    WHEN l.selection_item_id IS NOT NULL THEN l.selection_item_id IS NOT DISTINCT FROM d.selection_item_id
    WHEN public.line_owned(l.tenant_id, l.id) OR public.dispensing_covered(d.tenant_id, d.id) THEN false
    ELSE l.plan_item_id IS NULL AND l.substitution_id IS NULL
     AND EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.visit_id = d.visit_id)
     AND EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = d.tenant_id AND si.id = d.stock_item_id AND si.catalog_item_id = l.item_id)
     AND NOT EXISTS (SELECT 1 FROM public.invoice_lines o JOIN public.invoices oi ON oi.tenant_id = o.tenant_id AND oi.id = o.invoice_id
                      WHERE o.tenant_id = d.tenant_id AND oi.visit_id = d.visit_id AND oi.state = 'issued' AND (o.selection_item_id = d.selection_item_id OR o.dispensing_id = d.id)) END
$$;--> statement-breakpoint

-- line_group (from 0188_refund_follows_money.sql): a line of one dispensing stands alone
CREATE OR REPLACE FUNCTION public.line_group(p_tenant uuid, p_line uuid) RETURNS uuid[]
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN l.plan_item_id IS NOT NULL OR l.selection_item_id IS NOT NULL OR l.dispensing_id IS NOT NULL OR l.substitution_id IS NOT NULL OR i.visit_id IS NULL OR i.consultation OR i.state <> 'issued' OR public.line_owned(l.tenant_id, l.id)
              THEN ARRAY[l.id]
              ELSE ARRAY(SELECT o.id FROM public.invoices oi JOIN public.invoice_lines o ON o.tenant_id = oi.tenant_id AND o.invoice_id = oi.id
                          WHERE oi.tenant_id = p_tenant AND oi.visit_id = i.visit_id AND oi.state = 'issued' AND NOT oi.consultation AND o.item_id = l.item_id
                            AND o.plan_item_id IS NULL AND o.selection_item_id IS NULL AND o.dispensing_id IS NULL AND o.substitution_id IS NULL AND NOT public.line_owned(o.tenant_id, o.id) ORDER BY o.created_at, o.id) END
    FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
   WHERE l.tenant_id = p_tenant AND l.id = p_line
$$;--> statement-breakpoint

-- line_group_state (from 0188_refund_follows_money.sql): a broken quantity on its own line takes the whole units that were billed
CREATE OR REPLACE FUNCTION public.line_group_state(p_tenant uuid, p_line uuid, p_ref uuid, p_qty numeric, p_at timestamptz,
                                        OUT net bigint, OUT gross_left bigint, OUT units_left numeric, OUT units_taken numeric)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g uuid[] := public.line_group(p_tenant, p_line);
  l public.invoice_lines;
  v_visit uuid;
  v_net numeric;
  v_gross numeric;
  v_units numeric;
  v_refunded boolean := false;
  x record;
BEGIN
  SELECT y.* INTO l FROM public.invoice_lines y WHERE y.tenant_id = p_tenant AND y.id = g[1];
  SELECT i.visit_id INTO v_visit FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.id = l.invoice_id;
  SELECT sum(y.line_total - y.vat_amount - y.cancelled_amount), sum(y.line_total - y.cancelled_amount) INTO v_net, v_gross
    FROM public.invoice_lines y WHERE y.tenant_id = p_tenant AND y.id = ANY (g);
  units_taken := 0;
  FOR x IN
    SELECT * FROM (
      SELECT 'delivery' AS kind, e.finished_at AS at, e.id, t.qty::numeric AS qty, public.treatment_item_units(p_tenant, e.visit_id, t.id) AS units, 0::bigint AS amount, 0::bigint AS vat
        FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
       WHERE e.tenant_id = p_tenant AND e.visit_id = v_visit AND e.state = 'finished' AND e.counted AND public.execution_billed_by(e, l)
      UNION ALL
      SELECT 'delivery', d.handed_at, d.id, CASE WHEN l.dispensing_id = d.id THEN ceil(d.quantity) ELSE d.quantity END, ceil(d.quantity), 0, 0 FROM public.dispensings d
       WHERE d.tenant_id = p_tenant AND (d.invoice_line_id = l.id OR d.visit_id = v_visit) AND d.state = 'handed' AND public.dispensing_billed_by(d, l)
      UNION ALL
      SELECT 'refund', r.paid_at, r.id, 0, 0, r.amount, r.vat_reversed FROM public.refunds r
       WHERE r.tenant_id = p_tenant AND r.invoice_line_id = ANY (g) AND r.state = 'paid' AND NOT r.delivered
      UNION ALL
      SELECT 'moved', b.created_at, b.id, 0, public.treatment_item_units(p_tenant, e.visit_id, e.plan_item_id), b.amount,
             -coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.cause = 'interrupted' AND v.source_id = e.id), 0)::bigint
        FROM public.treatment_executions e JOIN public.balance_entries b ON b.tenant_id = e.tenant_id AND b.source_kind = 'treatment_execution' AND b.source_id = e.id
       WHERE e.tenant_id = p_tenant AND e.visit_id = v_visit AND public.execution_billed_by(e, l)) y
     WHERE p_ref IS NULL OR y.id <> p_ref AND (y.at, y.id) < (p_at, p_ref)
     ORDER BY y.at, y.id
  LOOP
    IF x.kind = 'delivery' THEN
      IF v_refunded AND x.at >= public.refund_net_cutover() THEN
        v_units := public.line_units_left(p_tenant, g, units_taken, x.at, false);
        IF x.units >= v_units THEN
          v_net := 0; v_gross := 0;
        ELSE
          v_net := v_net - floor(v_net * x.units / v_units); v_gross := v_gross - floor(v_gross * x.units / v_units);
        END IF;
      ELSE
        v_net := greatest(0, v_net - floor((l.line_total - l.vat_amount) * x.qty / l.quantity)); v_gross := greatest(0, v_gross - floor(l.line_total * x.qty / l.quantity));
      END IF;
    ELSE
      v_refunded := v_refunded OR x.kind = 'refund';
      v_net := greatest(0, v_net - (x.amount - x.vat)); v_gross := greatest(0, v_gross - x.amount);
    END IF;
    units_taken := units_taken + x.units;
  END LOOP;
  gross_left := v_gross;
  units_left := greatest(0, public.line_units_left(p_tenant, g, units_taken, p_at, false));
  net := CASE WHEN p_qty IS NULL THEN NULL
              WHEN NOT v_refunded OR p_at < public.refund_net_cutover() THEN floor(((l.line_total - l.vat_amount) * p_qty) / l.quantity)
              WHEN ceil(p_qty) >= units_left THEN v_net ELSE floor(v_net * ceil(p_qty) / units_left) END;
END
$$;--> statement-breakpoint

-- The whole units of one visit product that no bill pays: 0 with its own live line or when the clinic covers it; else what the visit's unlinked lines of the
-- same item leave after the products before it (handed first, then in queue order). A broken quantity needs the whole unit (rulebook 26).
CREATE FUNCTION public.product_units_open(d public.dispensings) RETURNS integer
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_need integer := ceil(d.quantity);
  v_line uuid;
  v_group uuid[];
  l public.invoice_lines;
  v_handed numeric;
  v_before numeric;
BEGIN
  IF d.visit_id IS NULL OR d.state = 'cancelled' OR public.dispensing_covered(d.tenant_id, d.id) OR public.dispensing_exact_line(d) IS NOT NULL THEN
    RETURN 0;
  END IF;
  SELECT y.id INTO v_line FROM public.invoice_lines y JOIN public.invoices i ON i.tenant_id = y.tenant_id AND i.id = y.invoice_id
   WHERE i.tenant_id = d.tenant_id AND i.visit_id = d.visit_id AND i.state = 'issued' AND NOT i.consultation AND y.dispensing_id IS NULL AND y.selection_item_id IS NULL
     AND public.dispensing_billed_by(d, y) ORDER BY y.created_at, y.id LIMIT 1;
  IF v_line IS NULL THEN
    RETURN v_need;
  END IF;
  SELECT * INTO l FROM public.invoice_lines y WHERE y.tenant_id = d.tenant_id AND y.id = v_line;
  v_group := public.line_group(d.tenant_id, v_line);
  SELECT coalesce(sum(ceil(x.quantity)) FILTER (WHERE x.state = 'handed'), 0),
         coalesce(sum(ceil(x.quantity)) FILTER (WHERE x.id <> d.id AND (x.state = 'handed' AND (d.state <> 'handed' OR (x.handed_at, x.id) < (d.handed_at, d.id))
                                                                        OR x.state <> 'handed' AND d.state <> 'handed' AND (x.queued_at, x.id) < (d.queued_at, d.id))), 0)
    INTO v_handed, v_before
    FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.visit_id = d.visit_id AND x.state <> 'cancelled' AND public.dispensing_billed_by(x, l);
  RETURN greatest(0, least(v_need, v_need - (public.line_units_left(d.tenant_id, v_group, v_handed, 'infinity', false) + v_handed - v_before)));
END
$$;--> statement-breakpoint
-- A product or medicine of the visit that still has to be billed (p_handed: only what already left the pharmacy).
CREATE FUNCTION public.product_unbilled(p_tenant uuid, p_visit uuid, p_handed boolean) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.visit_id = p_visit AND d.queued_at >= public.product_gate_from()
                    AND (d.state = 'handed' OR NOT p_handed AND d.state IN ('queued','prepared')
                         AND NOT EXISTS (SELECT 1 FROM public.product_declines x WHERE x.tenant_id = d.tenant_id AND x.dispensing_id = d.id AND x.ended_at IS NULL))
                    AND public.product_units_open(d) > 0)
$$;--> statement-breakpoint
-- The bill of the patient's choice: an ordinary bill with at least one line that is neither a medicine nor a product added on a later bill.
CREATE FUNCTION public.invoice_is_choice(p_tenant uuid, p_invoice uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.invoice_is_ordinary(p_tenant, p_invoice)
     AND EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.invoice_id = p_invoice AND l.dispensing_id IS NULL AND NOT public.line_owned(l.tenant_id, l.id))
$$;--> statement-breakpoint
CREATE FUNCTION public.visit_choice_billed(p_tenant uuid, p_visit uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND public.invoice_is_choice(i.tenant_id, i.id))
$$;--> statement-breakpoint
-- The units of a treatment that a later bill may hold: what the first bill had and got its money back in full, undelivered, less what was billed again.
CREATE FUNCTION public.visit_rebill_units(p_tenant uuid, p_visit uuid, p_item uuid) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH b AS (SELECT i.id, row_number() OVER (ORDER BY i.issued_at, i.id) AS n FROM public.invoices i
              WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND public.invoice_is_choice(i.tenant_id, i.id))
  SELECT greatest(0, coalesce(sum(l.quantity) FILTER (WHERE b.n = 1), 0) + coalesce(sum(l.quantity) FILTER (WHERE public.line_undone(l)), 0) - coalesce(sum(l.quantity), 0))::integer
    FROM b JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.invoice_id = b.id WHERE l.item_id = p_item
$$;--> statement-breakpoint
-- A chosen product that nothing is left to bill of: the pharmacist cancelled it, or it is marked "tidak diambil".
CREATE FUNCTION public.selection_item_dropped(si public.selection_items) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT si.kind = 'product' AND EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = si.tenant_id AND d.selection_item_id = si.id AND d.queued_at >= public.product_gate_from()
           AND (d.state = 'cancelled' OR d.state <> 'handed' AND EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = d.tenant_id AND n.dispensing_id = d.id AND n.ended_at IS NULL)))
$$;--> statement-breakpoint
-- The choice has nothing left for a bill: at least one product was dropped, and the rest is dropped too or paid by a reserved session.
CREATE FUNCTION public.visit_choice_dropped(p_tenant uuid, p_visit uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.selection_items si WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND public.selection_item_dropped(si))
     AND NOT EXISTS (SELECT 1 FROM public.selection_items si WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND NOT public.selection_item_dropped(si)
                        AND NOT EXISTS (SELECT 1 FROM public.visit_session_cover(p_tenant, p_visit) c WHERE c.selection_item_id = si.id))
$$;--> statement-breakpoint
-- The visit owes money for products and medicines only: that holds back the pharmacy's hand-over, not the paid treatment and its materials.
CREATE FUNCTION public.visit_owes_products_only(v public.visits) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT v.payment = 'in_progress' AND NOT public.addition_unbilled_counted(v.tenant_id, v.id)
     AND coalesce((SELECT bool_and(NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id AND ci.kind <> 'product'
                                                WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id))
                     FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND public.kasir_outstanding(i.tenant_id, i.id) > 0), false)
$$;--> statement-breakpoint
-- A medicine by its registration (D or G: obat bermerek or generik) or the special list. A cosmetic (NA...) is not one.
CREATE FUNCTION public.item_is_medicine(p_tenant uuid, p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.pharmacy_special(p_tenant, p_item)
      OR EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = p_tenant AND si.catalog_item_id = p_item AND coalesce(si.registration_no, '') ~* '^\s*[DG][A-Z]{2}[ .-]*\d')
$$;--> statement-breakpoint
-- The units of a chosen product that may be billed again: its money went back in full, so it left the queue, and a new line opens a new hand-over.
CREATE FUNCTION public.visit_rebill_product_units(p_tenant uuid, p_visit uuid, p_item uuid) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH x AS (SELECT l.quantity, public.line_undone(l) AS undone, public.line_owned(l.tenant_id, l.id) AS owned, (l.created_at, l.id) AS at
               FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
              WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND l.item_id = p_item AND l.dispensing_id IS NULL AND l.plan_item_id IS NULL AND l.substitution_id IS NULL),
       f AS (SELECT x.at FROM x WHERE x.undone ORDER BY x.at LIMIT 1)
  SELECT greatest(0, coalesce(sum(x.quantity) FILTER (WHERE x.undone), 0) - coalesce(sum(x.quantity) FILTER (WHERE x.owned AND x.at > f.at), 0))::integer FROM x, f
$$;--> statement-breakpoint
-- Why a waiting visit product may not go out yet, from its bill alone.
CREATE FUNCTION public.product_bill_blocker(d public.dispensings) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_line uuid := public.dispensing_exact_line(d);
  v_open integer;
  x record;
BEGIN
  -- the patient's no comes first: a release says it may go out before it is paid, not that it is wanted
  IF EXISTS (SELECT 1 FROM public.product_declines n WHERE n.tenant_id = d.tenant_id AND n.dispensing_id = d.id AND n.ended_at IS NULL) THEN
    RETURN 'not_taken';
  END IF;
  IF EXISTS (SELECT 1 FROM public.dispensing_releases r WHERE r.tenant_id = d.tenant_id AND r.dispensing_id = d.id) THEN
    RETURN NULL;
  END IF;
  -- its own line, or the visit's unlinked lines of the item; the undone ones only say that money went back
  SELECT bool_or(public.refund_reserved(l.tenant_id, l.id) > 0) AS pending, bool_or(l.moved_to_balance > 0) AS refunded,
         bool_or(public.discount_pending(l.tenant_id, l.id) OR public.kasir_line_paid(l.tenant_id, l.id) + l.receivable_amount < l.line_total - l.cancelled_amount) AS unpaid
    INTO x
    FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
   WHERE i.tenant_id = d.tenant_id AND i.visit_id = d.visit_id AND i.state = 'issued' AND (l.id = v_line OR v_line IS NULL AND public.dispensing_billed_by(d, l));
  IF x.pending THEN
    RETURN 'refund_pending';
  END IF;
  v_open := public.product_units_open(d);
  IF v_open > 0 THEN
    RETURN CASE WHEN x.refunded THEN 'refunded' WHEN v_open < ceil(d.quantity) THEN 'partly_billed' ELSE 'not_billed' END;
  END IF;
  RETURN CASE WHEN x.unpaid OR EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = d.tenant_id AND v.id = d.visit_id AND v.payment = 'blocked') THEN 'payment_unpaid' END;
END
$$;--> statement-breakpoint

-- dispensing_blocker (from 0188_refund_follows_money.sql): a visit product queued under the new rule is judged by its own bill line
CREATE OR REPLACE FUNCTION public.dispensing_blocker(d dispensings)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT coalesce(public.pharmacy_rx_blocker(d),
    CASE WHEN d.visit_id IS NOT NULL AND d.queued_at >= public.product_gate_from() THEN CASE WHEN d.state IN ('queued','prepared') THEN public.product_bill_blocker(d) END
         WHEN d.visit_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = d.tenant_id AND v.id = d.visit_id AND v.payment IN ('in_progress','blocked'))
              OR d.visit_id IS NULL AND EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                                  WHERE l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id
                                                    AND (i.state <> 'issued' OR public.kasir_outstanding(i.tenant_id, i.id) > 0))
         THEN 'payment_unpaid' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = d.tenant_id AND si.id = d.stock_item_id AND public.pharmacy_special(si.tenant_id, si.catalog_item_id))
         THEN 'special_item' END,
    -- T-078 (r1 #4): a product whose line has a pending refund is not handed over.
    -- 0188: a visit product too, through its linked or matching line; and none once refunds left no unit to hand over.
    (SELECT CASE WHEN x.pending THEN 'refund_pending'
                 WHEN x.refunded AND (SELECT s.units_left FROM public.line_group_state(d.tenant_id, x.line, NULL, NULL, 'infinity') s) <= 0 THEN 'refunded' END
       FROM (SELECT d.visit_id IS NULL OR d.queued_at < public.product_gate_from() AS old, bool_or(public.refund_reserved(l.tenant_id, l.id) > 0) AS pending, bool_or(l.moved_to_balance > 0) AS refunded, (array_agg(l.id))[1] AS line
               FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
              WHERE l.tenant_id = d.tenant_id AND i.state = 'issued' AND (l.id = d.invoice_line_id OR i.visit_id = d.visit_id) AND public.dispensing_billed_by(d, l)) x WHERE x.old))
$function$;--> statement-breakpoint

-- dispensings_guard (from 0188_refund_follows_money.sql): a product added on a later visit bill opens its own dispensing, as a counter sale does
CREATE OR REPLACE FUNCTION public.dispensings_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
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
             WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.invoice_line_id AND i.branch_id = NEW.branch_id AND (i.counter OR i.visit_id IS NOT NULL) AND i.state = 'issued'
               AND i.patient_id IS NOT DISTINCT FROM NEW.patient_id) THEN
      RAISE EXCEPTION 'a dispensing opens queued on an open visit or an issued counter sale' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- 0188: a refund of some of the units lowers a waiting dispensing; nothing else changes with it, and it never grows.
  IF OLD.state IN ('queued','prepared') AND NEW.quantity > 0 AND NEW.quantity < OLD.quantity AND to_jsonb(NEW) - 'quantity' = to_jsonb(OLD) - 'quantity' THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.visit_id, NEW.patient_id, NEW.selection_item_id, NEW.prescription_item_id, NEW.invoice_line_id, NEW.stock_item_id, NEW.quantity,
      NEW.external_use, NEW.queued_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.visit_id, OLD.patient_id, OLD.selection_item_id, OLD.prescription_item_id, OLD.invoice_line_id, OLD.stock_item_id, OLD.quantity,
      OLD.external_use, OLD.queued_at)
     OR OLD.state IN ('handed','cancelled')
     OR NOT (OLD.state = 'queued' AND NEW.state IN ('prepared','cancelled') OR OLD.state = 'prepared' AND NEW.state IN ('handed','cancelled'))
     OR OLD.prepared_at IS NOT NULL AND (NEW.prepared_at, NEW.prepared_by, NEW.prepare_key, NEW.depot_id) IS DISTINCT FROM (OLD.prepared_at, OLD.prepared_by, OLD.prepare_key, OLD.depot_id) THEN
    RAISE EXCEPTION 'a dispensing moves queued → prepared → handed or cancelled, once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- invoice_lines_guard (from 0124_selection_link.sql): the link to a dispensing is set once, as the selection link
CREATE OR REPLACE FUNCTION public.invoice_lines_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'invoice lines are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
  -- T-105 G-Q4 S1 >>
    IF NEW.selection_item_id IS NOT NULL OR NEW.dispensing_id IS NOT NULL THEN
      RAISE EXCEPTION 'a selection link is set by invoice_issue only' USING ERRCODE = '42501';
    END IF;
  -- T-105 G-Q4 S1 <<
    IF NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id AND i.state = 'draft') THEN
      RAISE EXCEPTION 'lines are added to a draft invoice only' USING ERRCODE = '42501';
    END IF;
    IF NEW.plan_item_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id
                                                     AND i.visit_id IS NOT NULL AND NOT i.counter) THEN
      RAISE EXCEPTION 'an addition line is on a visit invoice' USING ERRCODE = '42501';
    END IF;
    IF NEW.discount_approval_id IS NOT NULL AND (NEW.discount <> 0 OR NOT EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = NEW.tenant_id
         AND ap.id = NEW.discount_approval_id AND ap.type = 'manual_discount' AND ap.subject_kind = 'invoice_line' AND ap.subject_id = NEW.id AND ap.state = 'pending'
         AND ap.amount_rupiah BETWEEN 1 AND NEW.unit_price * NEW.quantity)) THEN
      RAISE EXCEPTION 'a requested discount opens at full price with its own pending approval' USING ERRCODE = '42501';
    END IF;
    IF NEW.discount_kind = 'promo' AND (NEW.discount < 1 OR NEW.discount_approval_id IS NOT NULL OR NEW.substitution_id IS NOT NULL) THEN -- T-081
      RAISE EXCEPTION 'a promo line opens with its discount and no approval' USING ERRCODE = '42501';
    END IF;
    IF NEW.cancelled_amount <> 0 OR NEW.moved_to_balance <> 0 OR NEW.vat_reversed_amount <> 0 OR NEW.receivable_amount <> 0 THEN
      RAISE EXCEPTION 'a line opens with nothing cancelled or moved' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- T-105 G-Q4 S1 >>
  -- the link is set once, from NULL, while the invoice is still a draft (inside invoice_issue, before it is issued); then immutable
  IF (NEW.selection_item_id, NEW.dispensing_id) IS DISTINCT FROM (OLD.selection_item_id, OLD.dispensing_id) AND NOT (
       OLD.selection_item_id IS NULL AND OLD.dispensing_id IS NULL AND public.app_selection_link() = NEW.id::text
       AND EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id AND i.state = 'draft')) THEN
    RAISE EXCEPTION 'an invoice line selection link is set once by invoice_issue' USING ERRCODE = '42501';
  END IF;
  -- T-105 G-Q4 S1 <<
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.invoice_id, NEW.item_id, NEW.catalog_version_id, NEW.quantity, NEW.unit_price,
      NEW.tax_category, NEW.tax_basis, NEW.created_at, NEW.plan_item_id, NEW.substitution_id, NEW.discount_kind, NEW.discount_approval_id)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.invoice_id, OLD.item_id, OLD.catalog_version_id, OLD.quantity, OLD.unit_price,
      OLD.tax_category, OLD.tax_basis, OLD.created_at, OLD.plan_item_id, OLD.substitution_id, OLD.discount_kind, OLD.discount_approval_id)
     -- T-080: discount, total and VAT change once, from 0 to the approved amount, on an untouched line
     OR (NEW.discount, NEW.line_total, NEW.vat_base, NEW.vat_amount) IS DISTINCT FROM (OLD.discount, OLD.line_total, OLD.vat_base, OLD.vat_amount)
        AND NOT coalesce(OLD.discount = 0 AND OLD.discount_approval_id IS NOT NULL AND OLD.vat_recognised_amount = 0 AND OLD.cancelled_amount = 0
                 AND OLD.moved_to_balance = 0 AND OLD.receivable_amount = 0 AND OLD.tax_document_ref IS NULL AND public.kasir_line_paid(OLD.tenant_id, OLD.id) = 0
                 AND NEW.line_total = OLD.unit_price * OLD.quantity - NEW.discount
                 AND (NEW.vat_base, NEW.vat_amount) = (SELECT s.base, s.vat FROM public.invoices iv, public.tax_vat_split(NEW.line_total, OLD.tax_category, iv.is_pkp_at_issue) s
                                                        WHERE iv.tenant_id = OLD.tenant_id AND iv.id = OLD.invoice_id)
                 AND NEW.discount = (SELECT ap.amount_rupiah FROM public.approvals ap WHERE ap.tenant_id = OLD.tenant_id AND ap.id = OLD.discount_approval_id AND ap.state = 'approved')
                 AND NOT EXISTS (SELECT 1 FROM public.payment_allocations a WHERE a.tenant_id = OLD.tenant_id AND a.invoice_line_id = OLD.id), false)
        -- (coalesce: no approved approval → the subquery is NULL, and a NULL here must refuse, not pass)
     OR OLD.cancelled_amount <> 0 AND NEW.cancelled_amount <> OLD.cancelled_amount
     OR NEW.moved_to_balance < OLD.moved_to_balance OR NEW.moved_to_balance > public.kasir_line_paid(NEW.tenant_id, NEW.id)
     -- T-078: the receivable remainder is set once, from 0, within the unpaid remainder at that moment.
     OR OLD.receivable_amount <> 0 AND NEW.receivable_amount <> OLD.receivable_amount
     OR OLD.receivable_amount = 0 AND NEW.receivable_amount > NEW.line_total - NEW.cancelled_amount - public.kasir_line_paid(NEW.tenant_id, NEW.id)
     OR NEW.vat_reversed_amount < OLD.vat_reversed_amount
     OR NEW.vat_recognised_amount < OLD.vat_recognised_amount
     OR OLD.vat_recognised_at IS NOT NULL AND NEW.vat_recognised_at IS DISTINCT FROM OLD.vat_recognised_at AND NEW.vat_recognised_amount = OLD.vat_recognised_amount
     OR OLD.tax_document_ref IS NOT NULL AND NEW.tax_document_ref IS DISTINCT FROM OLD.tax_document_ref THEN
    RAISE EXCEPTION 'an invoice line is frozen' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- dispense_hand_over (from 0124_selection_link.sql): the VAT of a line that names this dispensing is recognised at the hand-over too
CREATE OR REPLACE FUNCTION public.dispense_hand_over(p_key text, p_dispensing uuid, p jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  ck constant text[] := ARRAY['identity','validity','dose','allergy','clarification','label','counselling'];
  v_note text := NULLIF(btrim(coalesce(p ->> 'exception_note', '')), '');
  v_block text;
  v_l record;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'checks' - 'exception_note' - 'batches' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'checks') IS DISTINCT FROM 'object'
     OR (SELECT count(*) FROM jsonb_object_keys(p -> 'checks') k) <> 7
     OR EXISTS (SELECT 1 FROM unnest(ck) c WHERE jsonb_typeof(p -> 'checks' -> c) IS DISTINCT FROM 'boolean')
     OR p ? 'batches' AND (jsonb_typeof(p -> 'batches') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'batches') NOT BETWEEN 1 AND 20) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the seven checks' USING ERRCODE = '22023';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) NOT BETWEEN 3 AND 500
     OR (EXISTS (SELECT 1 FROM unnest(ck) c WHERE p -> 'checks' -> c = 'false'::jsonb)) <> (v_note IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: checks_incomplete' USING ERRCODE = '22023';
  END IF;
  IF d.state <> 'prepared' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  v_block := public.dispensing_blocker(d);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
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
      SELECT d.tenant_id, d.branch_id, d.id, f.batch_id, sum(f.take) FROM public.stock_fefo_depot(d.tenant_id, d.depot_id, d.stock_item_id, d.quantity) f GROUP BY f.batch_id;
    END IF;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: batches' USING ERRCODE = '22023';
  END;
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
    UPDATE public.dispensings SET state = 'handed', handed_at = clock_timestamp(), handed_by = a.staff_id, hand_key = p_key, checks = p -> 'checks', exception_note = v_note
     WHERE tenant_id = d.tenant_id AND id = d.id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a handover with this key exists' USING ERRCODE = '23505';
  END;
  -- T-105 r8 G-VAT-S1 >>
  -- a visit selection product handed over: its exact linked live line recognises the delivered share's VAT now (BILL-6 earlier of payment
  -- or delivery; HYG-023 mechanism). Already paid → 0 more (the payment recognised it). Unlinked / fractional / counter / prescription: none.
  PERFORM public.vat_line_deliver(dl.tenant_id, dl.id, ceil(d.quantity)::bigint, dl.quantity, clock_timestamp(), d.id)
     FROM public.invoice_lines dl JOIN public.invoices di ON di.tenant_id = dl.tenant_id AND di.id = dl.invoice_id AND di.state = 'issued'
    WHERE dl.tenant_id = d.tenant_id AND (dl.id = public.dispensing_exact_line(d) AND dl.dispensing_id = d.id
       OR d.selection_item_id IS NOT NULL AND d.quantity = trunc(d.quantity) AND dl.selection_item_id = d.selection_item_id);
  -- T-105 r8 G-VAT-S1 <<
  IF d.visit_id IS NOT NULL THEN
    PERFORM public.pharmacy_visit_steps(d.tenant_id, d.visit_id);
  END IF;
  PERFORM public.audit_append('sign', 'dispensing', d.id, 'success', 'dispensing_handed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (d.branch_id, CASE WHEN d.prescription_item_id IS NOT NULL THEN 'MedicationDispensed' ELSE 'ProductHandedOver' END, 'dispensing', d.id,
          jsonb_strip_nulls(jsonb_build_object('dispensing_id', d.id, 'visit_id', d.visit_id, 'invoice_line_id', d.invoice_line_id)));
END
$$;--> statement-breakpoint

-- discount_sync (from 0124_selection_link.sql): and for a line whose medicine left while its discount was pending
CREATE OR REPLACE FUNCTION public.discount_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
     AND NOT public.discount_within_limit('manager', l.unit_price * l.quantity, NEW.amount_rupiah, clock_timestamp()) THEN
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

-- invoice_issue (from 0215_cashier_one_path.sql): a line may name a waiting medicine; a later bill of the visit holds products, or a treatment whose money went back; a product nobody chose before opens its dispensing
CREATE OR REPLACE FUNCTION public.invoice_issue(p_key text, p_invoice uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
    p := jsonb_set(p, '{lines}', (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' THEN x - 'selection_item_id' - 'dispensing_id' ELSE x END ORDER BY o)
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
    v_line := public.invoice_line_snapshot(i, (v_l ->> 'item_id')::uuid, (v_l ->> 'quantity')::integer, coalesce((v_l ->> 'discount')::bigint, 0), v_at,
                                       (v_l ->> 'plan_item_id')::uuid, (v_l ->> 'substitution_id')::uuid, a.role, pv);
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

-- refund_settle (from 0188_refund_follows_money.sql): a medicine whose money went back waits as "tidak diambil": only the pharmacist takes it off the queue
CREATE OR REPLACE FUNCTION public.refund_settle(r refunds, p_staff uuid, p_role text, p_method text, OUT o_vat bigint, OUT o_credit uuid, OUT o_cash uuid, OUT o_deducted bigint)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  l public.invoice_lines;
  i public.invoices;
  v_vat bigint;
  dl record;
  v_left numeric;
  v_q numeric;
  v_disp uuid;
  v_fee public.consultation_fees;
  v_group uuid[] := public.line_group(r.tenant_id, r.invoice_line_id);
  g record;
BEGIN
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_id;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = r.tenant_id AND x.id = r.invoice_line_id FOR UPDATE;
  v_vat := least(l.vat_recognised_amount - l.vat_reversed_amount, CASE WHEN l.line_total = 0 THEN 0 ELSE (l.vat_recognised_amount * r.amount) / l.line_total END);
  UPDATE public.invoice_lines SET moved_to_balance = moved_to_balance + r.amount,
         vat_reversed_amount = vat_reversed_amount + v_vat,
         vat_reversed_at = CASE WHEN vat_reversed_amount + v_vat > 0 THEN coalesce(vat_reversed_at, clock_timestamp()) END
   WHERE tenant_id = l.tenant_id AND id = l.id;
  o_vat := v_vat;
  -- T-081 (BILL-36): a refund of the full line value (cash or balance; this one included) releases its promo use; a partial
  -- refund keeps it consumed.
  IF l.line_total - l.cancelled_amount > 0 AND (SELECT coalesce(sum(x.amount), 0) FROM public.refunds x WHERE x.tenant_id = l.tenant_id AND x.invoice_line_id = l.id
                                                  AND x.state = 'paid' AND x.id <> r.id) + r.amount >= l.line_total - l.cancelled_amount THEN
    PERFORM public.promo_release(l.tenant_id, l.id, 'consumed', 'refunded_full');
  END IF;
  o_credit := public.balance_post(r.tenant_id, r.patient_id, r.branch_id, 'from_refund', r.amount,
                                  jsonb_build_object('source_kind', 'refund', 'source_id', r.id), 'refund:' || r.id::text, p_staff, p_role);
  -- T-079 (PR-12, BILL-21, 4c): the last qualifying purchase refunded re-charges the waived fee from this refund, paid from the
  -- balance before any cash leaves; the source's controls are cancelled. A cash refund pays out the rest.
  o_deducted := 0;
  PERFORM public.consultation_controls_cancel(r.tenant_id, l.id, r.amount);
    v_fee := public.consultation_recharge_due(r.tenant_id, l.id, r.amount);
  IF v_fee.id IS NOT NULL THEN
    o_deducted := public.consultation_recharge(v_fee, 'refund', r.id, r.amount, p_staff, p_role);
  END IF;
  IF r.destination = 'cash' AND r.amount - o_deducted > 0 THEN
    o_cash := public.balance_post(r.tenant_id, r.patient_id, r.branch_id, 'cash_refund', -(r.amount - o_deducted),
                                  jsonb_build_object('source_kind', 'refund', 'source_id', r.id), 'cash_refund:' || r.id::text, p_staff, p_role);
  END IF;
  -- The returned product (scenario 15 J2): back to its dispensed batches and depot, newest batch last.
  IF r.returned_quantity IS NOT NULL THEN
    v_left := r.returned_quantity;
    -- 0188: less what earlier refunds of this line (or of its group) already returned to that batch and depot.
    FOR dl IN SELECT (array_agg(d.id ORDER BY d.handed_at, x.id))[1] AS disp, d.depot_id, x.batch_id,
                     sum(x.quantity) - coalesce((SELECT sum(m.quantity) FROM public.stock_movements m JOIN public.refunds e ON e.tenant_id = m.tenant_id AND e.id = m.source_id
                                                  WHERE m.tenant_id = r.tenant_id AND m.source_kind = 'refund' AND m.kind = 'return' AND m.batch_id = x.batch_id
                                                    AND m.depot_id = d.depot_id AND e.invoice_line_id = ANY (v_group)), 0) AS quantity
                FROM public.dispensings d JOIN public.dispensing_lines x ON x.tenant_id = d.tenant_id AND x.dispensing_id = d.id
               WHERE d.tenant_id = r.tenant_id AND d.state = 'handed' AND (d.invoice_line_id = l.id OR d.visit_id = i.visit_id) AND public.dispensing_billed_by(d, l)
               GROUP BY d.depot_id, x.batch_id ORDER BY min(d.handed_at), (array_agg(x.id ORDER BY d.handed_at, x.id))[1] LOOP
      EXIT WHEN v_left <= 0;
      CONTINUE WHEN dl.quantity <= 0;
      v_q := least(v_left, dl.quantity);
      PERFORM public.stock_move_depot(r.tenant_id, dl.batch_id, dl.depot_id, 'return', v_q, NULL, 'refund', r.id, p_staff, p_role, NULL);
      v_left := v_left - v_q;
      v_disp := dl.disp;
    END LOOP;
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
    VALUES (r.tenant_id, r.branch_id, 'ProductReturned', 'refund', r.id, p_staff, p_role, jsonb_build_object('refund_id', r.id, 'dispensing_id', v_disp));
  END IF;
  -- DEC-090 (3): what the refund takes back undelivered is not handed over any more (0188: a visit product's too). Unit by unit: a goodwill refund
  -- keeps the dispensings, one of two units leaves the other waiting. An unlinked line bills by catalog item, so what no line could be linked to (a
  -- prescription, a fractional row) goes first; the newest first.
  SELECT x.units_left, x.units_taken INTO g FROM public.line_group_state(r.tenant_id, r.invoice_line_id, NULL, NULL, 'infinity') x;
  v_left := g.units_left - greatest(0, public.line_units_left(r.tenant_id, v_group, g.units_taken, 'infinity', false, r.invoice_line_id, r.amount, r.delivered));
  IF v_left > 0 THEN
    FOR dl IN SELECT d.id, d.quantity FROM public.dispensings d
               WHERE d.tenant_id = r.tenant_id AND d.state IN ('queued','prepared') AND (d.invoice_line_id = l.id OR d.visit_id = i.visit_id) AND public.dispensing_billed_by(d, l)
               ORDER BY (d.prescription_item_id IS NOT NULL OR d.quantity <> trunc(d.quantity)) DESC, d.queued_at DESC, d.id DESC FOR UPDATE OF d LOOP
      EXIT WHEN v_left <= 0;
      IF dl.quantity > v_left THEN -- P03: whole units, as they were billed: one of the two units of 1.5 leaves 1, not 0.5
        UPDATE public.dispensings SET quantity = ceil(quantity) - v_left WHERE tenant_id = r.tenant_id AND id = dl.id;
      ELSIF l.dispensing_id = dl.id THEN
        INSERT INTO public.product_declines (tenant_id, branch_id, visit_id, dispensing_id, units, cause, command_key, declined_by, declined_as)
        VALUES (r.tenant_id, i.branch_id, i.visit_id, dl.id, ceil(dl.quantity), 'refunded', 'refund:' || r.id::text, p_staff, p_role) ON CONFLICT DO NOTHING;
      ELSE
        UPDATE public.dispensings SET state = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = p_staff, cancel_reason = 'Dikembalikan ke pasien'
         WHERE tenant_id = r.tenant_id AND id = dl.id;
      END IF;
      v_left := v_left - ceil(dl.quantity);
    END LOOP;
    IF i.visit_id IS NOT NULL THEN
      PERFORM public.pharmacy_visit_steps(i.tenant_id, i.visit_id);
    END IF;
  END IF;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (r.tenant_id, r.branch_id, 'RefundPaid', 'refund', r.id, p_staff, p_role,
          jsonb_build_object('refund_id', r.id, 'destination', r.destination) || CASE WHEN p_method IS NOT NULL THEN jsonb_build_object('method', p_method) ELSE '{}'::jsonb END);
  PERFORM public.kasir_visit_payment(i.tenant_id, i.visit_id);
END
$function$;--> statement-breakpoint

-- visit_close (from 0188_refund_follows_money.sql): not with a product that left the pharmacy and is on no bill
CREATE OR REPLACE FUNCTION public.visit_close(p_visit uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.visit_actor();
  v public.visits;
BEGIN
  SELECT * INTO v FROM public.visits WHERE tenant_id = a.tenant_id AND id = p_visit FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, v.branch_id);
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_closed' USING ERRCODE = '55000';
  END IF;
  IF public.addition_unbilled_counted(v.tenant_id, v.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: unbilled_addition' USING ERRCODE = '55000';
  END IF;
  IF public.treatment_unbilled_counted(v) THEN -- 0188 (BILL-1)
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: unbilled_treatment' USING ERRCODE = '55000';
  END IF;
  IF public.product_unbilled(v.tenant_id, v.id, true) THEN -- P03 (rulebook 26)
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: unbilled_product' USING ERRCODE = '55000';
  END IF;
  IF v.payment IN ('in_progress','blocked') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: unpaid_bill' USING ERRCODE = '55000';
  END IF;
  IF v.dispensing IN ('in_progress','blocked') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pending_dispensing' USING ERRCODE = '55000';
  END IF;
  IF v.treatment IN ('in_progress','blocked') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pending_treatment' USING ERRCODE = '55000';
  END IF;
  -- T-079 (PR-12, 17:341): the consultation fee is decided before the visit closes (may refuse consultation_fee_due).
  PERFORM public.consultation_fee_on_close(v, a.staff_id, a.role);
  IF v.appointment_id IS NOT NULL THEN
    UPDATE public.resource_reservations SET active = false
     WHERE tenant_id = v.tenant_id AND branch_id = v.branch_id AND appointment_id = v.appointment_id AND active;
  END IF;
  -- HYG-AUDIT-2 (0144): a step still not started when the visit closes did not apply to it; it closes as not_needed in
  -- the same statement (a closed visit is final), so the board never shows a finished visit as unpaid or waiting.
  UPDATE public.visits SET closed_at = clock_timestamp(), closed_by = a.staff_id,
         intake = CASE WHEN intake = 'not_started' THEN 'not_needed' ELSE intake END,
         doctor = CASE WHEN doctor = 'not_started' THEN 'not_needed' ELSE doctor END,
         selection = CASE WHEN selection = 'not_started' THEN 'not_needed' ELSE selection END,
         consent = CASE WHEN consent = 'not_started' THEN 'not_needed' ELSE consent END,
         payment = CASE WHEN payment = 'not_started' THEN 'not_needed' ELSE payment END,
         preparation = CASE WHEN preparation = 'not_started' THEN 'not_needed' ELSE preparation END,
         treatment = CASE WHEN treatment = 'not_started' THEN 'not_needed' ELSE treatment END,
         dispensing = CASE WHEN dispensing = 'not_started' THEN 'not_needed' ELSE dispensing END
   WHERE tenant_id = v.tenant_id AND id = v.id
  RETURNING * INTO v;
  UPDATE public.queue_tickets SET state = 'done' WHERE tenant_id = v.tenant_id AND visit_id = v.id AND state <> 'done'; -- T-048
  PERFORM public.visit_changed(v, 'VisitClosed', 'visit_closed');
END
$function$;--> statement-breakpoint

-- treatment_payment_blocker (from 0188_refund_follows_money.sql): an unpaid later bill with products only does not hold a paid treatment
CREATE OR REPLACE FUNCTION public.treatment_payment_blocker(v public.visits, p_item uuid) RETURNS text
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_addition boolean;
  v_released boolean;
  v_need numeric := public.treatment_item_units(v.tenant_id, v.id, p_item);
  v_taken numeric;
  l public.invoice_lines;
BEGIN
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

-- treatment_unbilled_counted (from 0188_refund_follows_money.sql): a bill with medicine only is not the bill of the choice
CREATE OR REPLACE FUNCTION public.treatment_unbilled_counted(v public.visits) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND public.invoice_is_choice(i.tenant_id, i.id))
     AND EXISTS (SELECT 1 FROM public.treatment_executions e
    WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND e.counted
      AND NOT public.package_execution_covered(e.tenant_id, e.id) AND NOT public.addition_of_visit(e.tenant_id, v.id, e.plan_item_id)
      AND (public.treatment_own_line(e.tenant_id, v.id, e.plan_item_id)).id IS NULL
      AND public.treatment_units_left(v, e.plan_item_id, 'billed') < 0)
$$;--> statement-breakpoint

-- kasir_queue (from 0224_cashier_path_repairs.sql): new list products: open visits with something waiting at the pharmacy that no bill pays
CREATE OR REPLACE FUNCTION public.kasir_queue(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  b public.branches;
  v_mask boolean := a.role = 'auditor';
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND (x.id = a.branch_id OR a.branch_id IS NULL) ORDER BY x.name, x.id LIMIT 1;
  a.branch_id := b.id;
  RETURN jsonb_build_object('now', clock_timestamp(), 'branch', jsonb_build_object('id', b.id, 'name', b.name), 'role', a.role,
    'ready', coalesce((SELECT jsonb_agg(x.j ORDER BY x.t) FROM (
        SELECT jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, v_mask),
                 'draft_id', (SELECT i.id FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'draft' ORDER BY i.created_at DESC LIMIT 1)) j,
               v.checked_in_at t
          FROM public.visits v
         WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.closed_at IS NULL AND v.selection = 'done'
           -- only the bill of the choice itself hides the visit (invoice_issue's own rule), not its consultation fee or an addition's bill
           AND NOT public.visit_choice_billed(v.tenant_id, v.id)
           AND NOT public.visit_selection_covered(v.tenant_id, v.id) AND NOT public.visit_choice_dropped(v.tenant_id, v.id)
         ORDER BY v.checked_in_at LIMIT 200) x), '[]'::jsonb),
    -- P03: not the visits of 'ready' (their products are on that bill); 'handed': something already left the pharmacy
    'products', coalesce((SELECT jsonb_agg(x.j ORDER BY x.t) FROM (
        SELECT jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, v_mask),
                 'handed', public.product_unbilled(v.tenant_id, v.id, true),
                 'draft_id', (SELECT i.id FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'draft' ORDER BY i.created_at DESC LIMIT 1)) j,
               v.checked_in_at t
          FROM public.visits v
         WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.closed_at IS NULL AND public.product_unbilled(v.tenant_id, v.id, false)
           AND (v.selection <> 'done' OR public.visit_choice_billed(v.tenant_id, v.id) OR public.visit_selection_covered(v.tenant_id, v.id) OR public.visit_choice_dropped(v.tenant_id, v.id))
         ORDER BY v.checked_in_at LIMIT 200) x), '[]'::jsonb),
    'packages', coalesce((SELECT jsonb_agg(x.j ORDER BY x.t) FROM (
        SELECT jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, v_mask),
                 'item_id', c.item_id, 'bc_id', c.chosen_by, 'name', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = c.tenant_id AND cv.item_id = c.item_id
                                                   ORDER BY (cv.state = 'active') DESC, cv.version DESC LIMIT 1)) j, c.chosen_at t
          FROM public.visit_package_choices c JOIN public.visits v ON v.tenant_id = c.tenant_id AND v.id = c.visit_id
         WHERE c.tenant_id = a.tenant_id AND c.branch_id = a.branch_id AND c.withdrawn_at IS NULL AND v.closed_at IS NULL AND public.visit_package_choice_sale(c) IS NULL
         ORDER BY c.chosen_at LIMIT 200) x), '[]'::jsonb),
    -- T-079 (r1 P1-1): consultation visits that owe the fee (the "Pasien Tidak Membeli" route, 17:341), only with SET-6 set.
    'consultation_due', coalesce((SELECT jsonb_agg(x.j ORDER BY x.t) FROM (
        SELECT jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, v_mask),
                 'amount', public.consultation_fee_amount(clock_timestamp()),
                 -- why it is early: the package or the choice still has to be billed (either makes the fee fall away), or the examination is not signed
                 'waits', CASE WHEN EXISTS (SELECT 1 FROM public.visit_package_choices c WHERE c.tenant_id = v.tenant_id AND c.visit_id = v.id AND c.withdrawn_at IS NULL) THEN 'package'
                               WHEN v.selection = 'done' AND NOT public.visit_choice_billed(v.tenant_id, v.id) AND NOT public.visit_choice_dropped(v.tenant_id, v.id) OR public.product_unbilled(v.tenant_id, v.id, false) THEN 'bill'
                               WHEN NOT EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'signed') THEN 'unsigned' END) j, v.checked_in_at t
          FROM public.visits v
         WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.closed_at IS NULL AND public.consultation_fee_amount(clock_timestamp()) IS NOT NULL
           -- every visit whose close asks for the fee (consultation_fee_on_close), signed or not, so that the close never names a bill nobody can make
           AND public.consultation_visit(v.tenant_id, v.id)
           AND NOT EXISTS (SELECT 1 FROM public.consultation_fees f WHERE f.tenant_id = v.tenant_id AND f.visit_id = v.id)
           AND public.consultation_live_invoice(v.tenant_id, v.id) IS NULL
           AND cardinality(public.consultation_qualifying_lines(v, clock_timestamp())) = 0 AND NOT public.package_on_visit(v.tenant_id, v.id)
         ORDER BY v.checked_in_at LIMIT 200) x), '[]'::jsonb),
    'open', coalesce((SELECT jsonb_agg(public.kasir_invoice_row(i, v_mask) ORDER BY i.issued_at)
        FROM (SELECT * FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.branch_id = a.branch_id AND i.state = 'issued'
                AND public.kasir_outstanding(i.tenant_id, i.id) > 0 ORDER BY i.issued_at LIMIT 200) i), '[]'::jsonb),
    'recent', coalesce((SELECT jsonb_agg(public.kasir_invoice_row(i, v_mask) ORDER BY i.issued_at DESC)
        FROM (SELECT * FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.branch_id = a.branch_id AND i.state IN ('issued','void')
                AND i.issued_at >= clock_timestamp() - interval '2 days' AND public.kasir_outstanding(i.tenant_id, i.id) = 0
              ORDER BY i.issued_at DESC LIMIT 50) i), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- kasir_visit_lines (from 0224_cashier_path_repairs.sql): the products and medicines of the visit, its later bills, what may be billed again, and paid items the pharmacist stopped
CREATE OR REPLACE FUNCTION public.kasir_visit_lines(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
                                   'session', EXISTS (SELECT 1 FROM public.visit_session_cover(si.tenant_id, si.visit_id) c WHERE c.selection_item_id = si.id),
                                   'dropped', public.selection_item_dropped(si)) ORDER BY si.id)
                           FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
                          WHERE si.tenant_id = v.tenant_id AND si.visit_id = v.id), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- cash_shift_unbilled (from 0224_cashier_path_repairs.sql): why product: something waiting at the pharmacy that no bill pays
CREATE OR REPLACE FUNCTION public.cash_shift_unbilled(p_shift uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  s public.cash_shifts;
  v_fee boolean;
BEGIN
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift
     AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) AND (a.role <> 'fo_cashier' OR x.cashier_id = a.staff_id);
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  IF s.state = 'closed' THEN
    RETURN '[]'::jsonb;
  END IF;
  v_fee := public.consultation_fee_amount(clock_timestamp()) IS NOT NULL;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('visit_id', x.id, 'checked_in_at', x.checked_in_at, 'why', x.why,
                            'patient', public.kasir_patient_json(x.tenant_id, x.patient_id, a.role = 'auditor'),
                            'draft_id', (SELECT i.id FROM public.invoices i WHERE i.tenant_id = x.tenant_id AND i.visit_id = x.id AND i.state = 'draft' ORDER BY i.created_at DESC LIMIT 1))
                            ORDER BY x.checked_in_at, x.id)
      FROM (SELECT v.id, v.tenant_id, v.patient_id, v.checked_in_at,
                   CASE WHEN public.treatment_unbilled_counted(v)
                          THEN CASE WHEN v.selection = 'done' THEN 'treatment' ELSE 'unselected' END
                        WHEN public.addition_unbilled_counted(v.tenant_id, v.id) THEN 'addition'
                        -- per unit, as in the queue: two of one service and one session leave one to bill
                        WHEN NOT b.billed AND v.selection = 'done' AND EXISTS (SELECT 1 FROM public.selection_items si WHERE si.tenant_id = v.tenant_id AND si.visit_id = v.id)
                             AND NOT public.visit_selection_covered(v.tenant_id, v.id) AND NOT public.visit_choice_dropped(v.tenant_id, v.id) THEN 'selection'
                        WHEN public.product_unbilled(v.tenant_id, v.id, false) THEN 'product'
                        WHEN v_fee AND v.doctor = 'done' AND public.consultation_visit(v.tenant_id, v.id)
                             AND NOT EXISTS (SELECT 1 FROM public.consultation_fees f WHERE f.tenant_id = v.tenant_id AND f.visit_id = v.id)
                             AND public.consultation_live_invoice(v.tenant_id, v.id) IS NULL
                             AND cardinality(public.consultation_qualifying_lines(v, clock_timestamp())) = 0 AND NOT public.package_on_visit(v.tenant_id, v.id) THEN 'consultation' END AS why
              FROM public.visits v
              CROSS JOIN LATERAL (SELECT public.visit_choice_billed(v.tenant_id, v.id) AS billed) b
             WHERE v.tenant_id = s.tenant_id AND v.branch_id = s.branch_id AND v.closed_at IS NULL AND v.doctor <> 'in_progress' AND v.treatment <> 'in_progress'
             ) x
     WHERE x.why IS NOT NULL), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- pharmacy_dispensing_row (from 0087_kasir.sql): what the patient does not take, and a release before payment
CREATE OR REPLACE FUNCTION public.pharmacy_dispensing_row(d public.dispensings) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_depot uuid := coalesce(d.depot_id, public.pharmacy_dispense_depot(d.tenant_id, d.branch_id, d.stock_item_id, d.quantity));
  v_hint jsonb;
BEGIN
  v_hint := CASE WHEN d.state IN ('queued','prepared') THEN public.pharmacy_fefo_hint(d.tenant_id, v_depot, d.stock_item_id, d.quantity) END;
  RETURN jsonb_build_object('id', d.id, 'state', d.state,
    'source', CASE WHEN d.prescription_item_id IS NOT NULL THEN 'prescription' WHEN d.selection_item_id IS NOT NULL THEN 'selection' ELSE 'counter' END,
    'declined', (SELECT jsonb_build_object('units', n.units, 'cause', n.cause) FROM public.product_declines n
                  WHERE n.tenant_id = d.tenant_id AND n.dispensing_id = d.id AND n.ended_at IS NULL AND d.state IN ('queued','prepared')),
    'release', (SELECT r.kind FROM public.dispensing_releases r WHERE r.tenant_id = d.tenant_id AND r.dispensing_id = d.id),
    'patient', public.pharmacy_dispensing_patient(d), 'item', public.pharmacy_item_name(d.tenant_id, d.stock_item_id),
    'quantity', d.quantity, 'external_use', d.external_use, 'queued_at', d.queued_at, 'prepared_at', d.prepared_at, 'handed_at', d.handed_at,
    'depot', (SELECT jsonb_build_object('id', x.id, 'name', x.name, 'kind', x.kind) FROM public.depots x WHERE x.tenant_id = d.tenant_id AND x.id = v_depot),
    'suggestion', v_hint,
    'blocker', coalesce(public.dispensing_blocker(d), CASE WHEN d.state IN ('queued','prepared') AND v_hint IS NULL THEN 'stock_unavailable' END),
    'label', (SELECT jsonb_build_object('kind', l.kind, 'print_count', l.print_count, 'last_printed_at', l.last_printed_at)
                FROM public.labels l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id));
END
$$;--> statement-breakpoint

-- pharmacy_prep_list (from 0087_kasir.sql): an unpaid bill with products only does not hold the materials of a paid treatment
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
       WHERE i.tenant_id = a.tenant_id AND i.branch_id = a.branch_id AND i.kind = 'service'
         AND (r.id IS NULL OR r.state = 'open')), '[]'::jsonb),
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

-- ledger_rule_product_handed (from 0124_selection_link.sql): a medicine posts on its own bill line; one the clinic gives for a complaint is a cost of care
CREATE OR REPLACE FUNCTION public.ledger_rule_product_handed(p_tenant uuid, p_dispensing uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  d public.dispensings;
  v_line uuid;
  v_cost bigint;
BEGIN
  SELECT * INTO d FROM public.dispensings x WHERE x.tenant_id = p_tenant AND x.id = p_dispensing;
  IF d.id IS NULL OR d.state <> 'handed' THEN
    RETURN NULL;
  END IF;
  IF d.invoice_line_id IS NOT NULL THEN
    RETURN public.ledger_rule_product_line(p_tenant, d.id, d.invoice_line_id, 'product_handed:' || d.id, p_event);
  END IF;
  IF public.dispensing_covered(p_tenant, d.id) THEN -- provisional until the accountant confirms: Dr materials_cost / Cr inventory, no revenue
    v_cost := -coalesce((SELECT sum(mv.value) FROM public.stock_movements m JOIN public.stock_movement_values mv ON mv.tenant_id = m.tenant_id AND mv.movement_id = m.id
                          WHERE m.tenant_id = p_tenant AND m.source_kind = 'dispensing' AND m.source_id = d.id AND m.kind = 'dispense'), 0);
    IF v_cost = 0 THEN
      RETURN NULL;
    END IF;
    RETURN public.ledger_post(p_tenant, 'auto', 'product_covered:' || d.id, 'MedicationDispensed', 'dispensing', d.id, p_event, public.tax_local_date(p_tenant, d.handed_at, d.branch_id),
      jsonb_build_array(public.jl('materials_cost', d.branch_id, v_cost, 0), public.jl('inventory', d.branch_id, 0, v_cost)), NULL, NULL, NULL);
  END IF;
  v_line := public.dispensing_exact_line(d);
  IF v_line IS NULL THEN
    RETURN NULL; -- not billed on a linked line (yet): woken by InvoiceIssued; never linked → open G-Q4 U1–U4
  END IF;
  RETURN public.ledger_rule_product_line(p_tenant, d.id, v_line, 'product_handed:' || d.id || ':' || v_line, p_event);
END
$$;--> statement-breakpoint

-- ledger_rule_product_line (from 0188_refund_follows_money.sql): whole billed units for a line that names its dispensing
CREATE OR REPLACE FUNCTION public.ledger_rule_product_line(p_tenant uuid, p_dispensing uuid, p_line uuid, p_key text, p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  d public.dispensings;
  l public.invoice_lines;
  v_net bigint;
  v_cogs bigint;
  v_vat bigint;
BEGIN
  SELECT * INTO d FROM public.dispensings x WHERE x.tenant_id = p_tenant AND x.id = p_dispensing;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = p_line;
  IF d.id IS NULL OR l.id IS NULL OR d.state <> 'handed' OR public.discount_pending(p_tenant, l.id) THEN
    RETURN NULL;
  END IF;
  v_cogs := -coalesce((SELECT sum(mv.value) FROM public.stock_movements m JOIN public.stock_movement_values mv ON mv.tenant_id = m.tenant_id AND mv.movement_id = m.id
                        WHERE m.tenant_id = p_tenant AND m.source_kind = 'dispensing' AND m.source_id = d.id AND m.kind = 'dispense'), 0);
  v_net := (SELECT s.net FROM public.line_group_state(p_tenant, l.id, d.id, CASE WHEN l.dispensing_id = d.id THEN ceil(d.quantity) ELSE d.quantity END, d.handed_at) s);
  -- r8 G-VAT-S1: the VAT first recognised by this hand-over (line_delivery of this dispensing) is credited here; the payment carries the rest
  v_vat := coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.object_kind = 'line' AND v.object_id = l.id
                       AND v.cause = 'line_delivery' AND v.source_id = d.id), 0);
  RETURN public.ledger_post(p_tenant, 'auto', p_key, 'ProductHandedOver', 'dispensing', d.id, p_event,
    public.tax_local_date(p_tenant, d.handed_at, d.branch_id),
    jsonb_build_array(public.jl('liability_paid_not_delivered', d.branch_id, v_net + v_vat, 0), public.jl('revenue_product', d.branch_id, 0, v_net),
                      public.jl('vat_payable', d.branch_id, 0, v_vat),
                      public.jl('cogs', d.branch_id, v_cogs, 0), public.jl('inventory', d.branch_id, 0, v_cogs)), NULL, NULL, NULL);
END
$function$;--> statement-breakpoint

-- ledger_wake_visit (from 0124_selection_link.sql): and a medicine billed after it was handed over
CREATE OR REPLACE FUNCTION public.ledger_wake_visit(p_tenant uuid, p_visit uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x record;
  v_last uuid;
BEGIN
  -- every finished, counted execution of the visit: the rule is idempotent per (execution, line), so a re-billed line posts once
  FOR x IN SELECT e.id FROM public.treatment_executions e
            WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.state = 'finished' AND e.counted
            ORDER BY e.finished_at, e.id LOOP
    v_last := coalesce(public.ledger_rule_treatment_finished(p_tenant, x.id, NULL), v_last);
  END LOOP;
  -- T-105 G-Q4 S1 >>
  -- a handed selection product of the visit whose linked line became live (issued) or final (discount decided)
  FOR x IN SELECT d.id FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.visit_id = p_visit AND d.state = 'handed' AND (d.selection_item_id IS NOT NULL OR d.queued_at >= public.product_gate_from())
            ORDER BY d.handed_at, d.id LOOP
    v_last := coalesce(public.ledger_rule_product_handed(p_tenant, x.id, NULL), v_last);
  END LOOP;
  -- T-105 G-Q4 S1 <<
  RETURN v_last;
END
$$;--> statement-breakpoint

-- ledger_rule_reversal (from 0124_selection_link.sql): and the line that names its dispensing
CREATE OR REPLACE FUNCTION public.ledger_rule_reversal(p_tenant uuid, p_type text, p_id uuid, p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  o record;
  v_last uuid;
  iv public.invoices;
  si public.supplier_invoices;
  cn public.supplier_credit_notes;
BEGIN
  IF p_type = 'InvoiceVoided' THEN
    SELECT * INTO iv FROM public.invoices x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    -- the originals first, from their facts: a consultation fee charged on this invoice, any allocation to its lines
    PERFORM public.ledger_rule_consultation_charged(p_tenant, l.id, NULL) FROM public.invoice_lines l
      WHERE l.tenant_id = p_tenant AND l.invoice_id = iv.id ORDER BY l.id;
    PERFORM public.ledger_rule_payment_allocated(p_tenant, a.id, NULL)
       FROM public.payment_allocations a JOIN public.invoice_lines l ON l.tenant_id = a.tenant_id AND l.id = a.invoice_line_id
      WHERE a.tenant_id = p_tenant AND l.invoice_id = iv.id ORDER BY a.id;
    -- S7-DIFF = A: a line of this invoice delivered (before the void) by a counted single treatment — its (execution, line) performance entry,
    -- valued at this line, is posted from the facts first, then mirrored below. Same line match as ledger_rule_treatment_finished.
    PERFORM public.ledger_rule_treatment_line(p_tenant, x.id, l.id, NULL)
       FROM public.invoice_lines l JOIN public.treatment_executions x ON x.tenant_id = l.tenant_id AND x.visit_id = iv.visit_id
      WHERE l.tenant_id = p_tenant AND l.invoice_id = iv.id AND NOT iv.consultation AND l.substitution_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)
        AND x.state = 'finished' AND x.counted AND x.finished_at <= iv.voided_at AND NOT public.package_execution_covered(p_tenant, x.id)
        AND (l.plan_item_id = x.plan_item_id OR l.plan_item_id IS NULL AND l.item_id = public.package_plan_service(x.tenant_id, x.plan_item_id)
                                                AND NOT public.addition_of_visit(x.tenant_id, x.visit_id, x.plan_item_id))
      ORDER BY l.id, x.id;
  -- T-105 G-Q4 S1 >>
    -- a linked line of this invoice whose selection product was handed over before the void: its coordinated entry, valued at this line,
    -- from the facts first, then mirrored below at voided_at (the re-billed line posts its own once)
    PERFORM public.ledger_rule_product_line(p_tenant, d.id, l.id, 'product_handed:' || d.id || ':' || l.id, NULL)
       FROM public.invoice_lines l JOIN public.dispensings d ON d.tenant_id = l.tenant_id AND (d.selection_item_id = l.selection_item_id OR d.id = l.dispensing_id)
      WHERE l.tenant_id = p_tenant AND l.invoice_id = iv.id AND d.state = 'handed' AND d.handed_at <= iv.voided_at
      ORDER BY l.id, d.id;
    FOR o IN SELECT e.id FROM public.journal_entries e
              WHERE e.tenant_id = p_tenant AND e.kind = 'auto' AND e.source_kind = 'dispensing' AND e.posting_key ~ '^product_handed:[0-9a-f-]{36}:[0-9a-f-]{36}$'
                AND right(e.posting_key, 36)::uuid IN (SELECT l.id FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.invoice_id = p_id)
              ORDER BY e.posted_at, e.id LOOP
      v_last := coalesce(public.ledger_mirror(p_tenant, o.id, 'invoice_voided:' || o.id, 'InvoiceVoided', 'invoice', p_id, p_event,
                                              public.tax_local_date(p_tenant, iv.voided_at, iv.branch_id), 'Invoice dibatalkan'), v_last);
    END LOOP;
  -- T-105 G-Q4 S1 <<
    FOR o IN SELECT e.id, e.posting_key FROM public.journal_entries e
              WHERE e.tenant_id = p_tenant AND e.kind = 'auto' AND (
                    e.source_kind = 'payment_allocation' AND e.source_id IN (SELECT a.id FROM public.payment_allocations a JOIN public.invoice_lines l ON l.tenant_id = a.tenant_id AND l.id = a.invoice_line_id
                                                                            WHERE a.tenant_id = p_tenant AND l.invoice_id = p_id)
                 OR e.source_kind = 'invoice_line' AND e.source_id IN (SELECT l.id FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.invoice_id = p_id)
                 OR e.source_kind = 'treatment_execution' AND e.posting_key ~ '^treatment_finished:[0-9a-f-]{36}:[0-9a-f-]{36}$'
                    AND right(e.posting_key, 36)::uuid IN (SELECT l.id FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.invoice_id = p_id))
              ORDER BY e.posted_at, e.id LOOP
      v_last := coalesce(public.ledger_mirror(p_tenant, o.id, 'invoice_voided:' || o.id, 'InvoiceVoided', 'invoice', p_id, p_event,
                                              public.tax_local_date(p_tenant, iv.voided_at, iv.branch_id), 'Invoice dibatalkan'), v_last);
    END LOOP;
    RETURN v_last;
  ELSIF p_type = 'SupplierInvoiceReversed' THEN
    SELECT * INTO si FROM public.supplier_invoices x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    PERFORM public.ledger_rule_supplier_invoice(p_tenant, si.id, NULL);
    RETURN public.ledger_mirror(p_tenant, (SELECT e.id FROM public.journal_entries e WHERE e.tenant_id = p_tenant AND e.posting_key = 'supplier_invoice:' || si.id),
      'supplier_invoice_reversed:' || si.id, 'SupplierInvoiceReversed', 'supplier_invoice', si.id, p_event,
      public.tax_local_date(p_tenant, si.reversed_at, si.branch_id), 'Tagihan pemasok dibatalkan');
  ELSIF p_type = 'SupplierCreditReversed' THEN
    SELECT * INTO cn FROM public.supplier_credit_notes x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    PERFORM public.ledger_rule_supplier_credit(p_tenant, cn.id, NULL, NULL);
    FOR o IN SELECT e.id FROM public.journal_entries e JOIN public.supplier_credit_applications x ON x.tenant_id = e.tenant_id AND e.posting_key = 'supplier_credit_applied:' || x.id
              WHERE e.tenant_id = p_tenant AND x.credit_note_id = cn.id ORDER BY e.id LOOP
      v_last := coalesce(public.ledger_mirror(p_tenant, o.id, 'supplier_credit_reversed:' || o.id, 'SupplierCreditReversed', 'supplier_credit_note', cn.id, p_event,
                                              public.tax_local_date(p_tenant, cn.reversed_at, cn.branch_id), 'Nota kredit pemasok dibatalkan'), v_last);
    END LOOP;
    RETURN v_last;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint

-- ledger_post_event (from 0222_package_session_reversal.sql): MedicationDispensed and StockSampled
CREATE OR REPLACE FUNCTION public.ledger_post_event(p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
    WHEN 'TreatmentFinished' THEN public.ledger_rule_treatment_finished(e.tenant_id, (p ->> 'execution_id')::uuid, e.id)
    WHEN 'SessionRedeemed' THEN public.ledger_rule_session_redeemed(e.tenant_id, (p ->> 'session_id')::uuid, e.id)
    WHEN 'ConsultationFeeCharged' THEN public.ledger_rule_consultation_charged(e.tenant_id, (p ->> 'invoice_line_id')::uuid, e.id)
    WHEN 'MedicationDispensed' THEN public.ledger_rule_product_handed(e.tenant_id, (p ->> 'dispensing_id')::uuid, e.id) -- P03
    WHEN 'StockSampled' THEN public.ledger_rule_stock(e.tenant_id, 'stock_sample', (p ->> 'sample_id')::uuid, 'waste', e.id) -- P03 (0233)
    WHEN 'ProductHandedOver' THEN public.ledger_rule_product_handed(e.tenant_id, (p ->> 'dispensing_id')::uuid, e.id)
    WHEN 'BalanceToppedUp' THEN public.ledger_rule_balance_topped_up(e.tenant_id, (p ->> 'entry_id')::uuid, e.id)
    WHEN 'BalanceMoved' THEN public.ledger_rule_balance_moved(e.tenant_id, (p ->> 'entry_id')::uuid, e.id)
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
    WHEN 'ApprovalDecided' THEN CASE WHEN p ->> 'approval_type' = 'manual_discount' AND p ->> 'subject_kind' = 'invoice_line' THEN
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
    ELSE NULL END;
END
$$;--> statement-breakpoint

-- subledger_performance (from 0188_refund_follows_money.sql): a medicine on its own line in whole units, a product added on a later bill once, nothing for what the clinic gives
CREATE OR REPLACE FUNCTION public.subledger_performance(p_tenant uuid, p_from timestamptz DEFAULT '-infinity', p_to timestamptz DEFAULT 'infinity')
RETURNS TABLE (at timestamptz, branch_id uuid, amount bigint, source_kind text, source_id uuid, line_id uuid)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp SET jit = off SET plan_cache_mode = force_custom_plan AS $$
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
            AND NOT EXISTS (SELECT 1 FROM public.dispensings od WHERE od.tenant_id = l.tenant_id AND od.invoice_line_id = l.id)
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

-- commission_accrue_line (from 0102_commission.sql): medicine of a prescription earns no sales commission (rulebook 70), for anyone
CREATE OR REPLACE FUNCTION public.commission_accrue_line(p_tenant uuid, p_line uuid, p_fact_kind text, p_fact uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l public.invoice_lines;
  i public.invoices;
  sa public.commission_sale_attributions;
  v_basis bigint;
  v_registrar uuid;
  v_contribution uuid;
BEGIN
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = p_line;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = p_tenant AND x.id = l.invoice_id;
  IF i.id IS NULL OR i.state <> 'issued' THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.receivable_lines rl JOIN public.write_offs w ON w.tenant_id = rl.tenant_id AND w.receivable_id = rl.receivable_id
              WHERE rl.tenant_id = p_tenant AND rl.invoice_line_id = p_line) THEN
    RETURN; -- BILL-23: no commission on a written-off item
  END IF;
  IF EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.id = l.dispensing_id AND d.prescription_item_id IS NOT NULL) THEN
    RETURN; -- P03: provisional until the responsible doctor and a lawyer confirm; to pay it, take this check out in a new migration
  END IF;
  v_basis := public.commission_line_basis(p_tenant, p_line);
  SELECT * INTO sa FROM public.commission_sale_attributions x WHERE x.tenant_id = p_tenant AND x.invoice_id = i.id AND x.state = 'active';
  v_contribution := public.commission_contribution(p_tenant, i.sold_branch_id, sa.closing_bc_staff_id, 'closing_bc', 'invoice_line', l.id, l.id, i.issued_at);
  PERFORM public.commission_accrue_percent(p_tenant, v_contribution, v_basis, p_fact_kind, p_fact);
  v_contribution := public.commission_contribution(p_tenant, i.sold_branch_id, sa.guiding_bc_staff_id, 'guiding_bc', 'invoice_line', l.id, l.id, i.issued_at);
  PERFORM public.commission_accrue_percent(p_tenant, v_contribution, v_basis, p_fact_kind, p_fact);
  IF i.visit_id IS NOT NULL AND i.patient_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.visits v WHERE v.tenant_id = p_tenant AND v.id <> i.visit_id
          AND v.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, i.patient_id)))
          AND v.checked_in_at < (SELECT v2.checked_in_at FROM public.visits v2 WHERE v2.tenant_id = p_tenant AND v2.id = i.visit_id)) THEN
    SELECT p.created_by INTO v_registrar FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = public.patient_canonical(p_tenant, i.patient_id);
    v_contribution := public.commission_contribution(p_tenant, i.sold_branch_id, v_registrar, 'new_patient', 'invoice_line', l.id, l.id, i.issued_at);
    PERFORM public.commission_accrue_percent(p_tenant, v_contribution, v_basis, p_fact_kind, p_fact);
  END IF;
END
$$;--> statement-breakpoint

-- ── Commands ──
CREATE FUNCTION public.product_decline(p_key text, p_dispensing uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  d public.dispensings;
  v_open integer;
  v_id uuid;
BEGIN
  IF a.role NOT IN ('owner','manager','fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not decline a product' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO d FROM public.dispensings x WHERE x.tenant_id = a.tenant_id AND x.id = p_dispensing AND (a.branch_id IS NULL OR x.branch_id = a.branch_id);
  IF d.id IS NULL OR d.visit_id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: product not found' USING ERRCODE = 'P0002';
  END IF;
  d := public.dispensing_locked(d.tenant_id, d.branch_id, d.id);
  IF EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = d.tenant_id AND v.id = d.visit_id AND v.closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  IF d.state NOT IN ('queued','prepared') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_%', d.state USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.product_declines x WHERE x.tenant_id = d.tenant_id AND x.dispensing_id = d.id AND x.ended_at IS NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_declined' USING ERRCODE = '55000';
  END IF;
  -- what is billed goes back through a refund or a void, never through this
  v_open := public.product_units_open(d);
  IF v_open = 0 OR d.queued_at < public.product_gate_from() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_already_invoiced' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.product_declines (tenant_id, branch_id, visit_id, dispensing_id, units, cause, command_key, declined_by, declined_as)
    VALUES (d.tenant_id, d.branch_id, d.visit_id, d.id, v_open, 'not_taken', p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a record with this key exists' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'product_declined');
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.product_decline_withdraw(p_dispensing uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  d public.dispensings;
  v_id uuid;
BEGIN
  IF a.role NOT IN ('owner','manager','fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not decline a product' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO d FROM public.dispensings x WHERE x.tenant_id = a.tenant_id AND x.id = p_dispensing AND (a.branch_id IS NULL OR x.branch_id = a.branch_id);
  IF d.id IS NULL OR d.visit_id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: product not found' USING ERRCODE = 'P0002';
  END IF;
  d := public.dispensing_locked(d.tenant_id, d.branch_id, d.id);
  IF d.state NOT IN ('queued','prepared') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_%', d.state USING ERRCODE = '55000';
  END IF;
  UPDATE public.product_declines SET ended = 'withdrawn', ended_by = a.staff_id, ended_as = a.role, ended_at = clock_timestamp()
   WHERE tenant_id = d.tenant_id AND dispensing_id = d.id AND ended_at IS NULL RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_not_declined' USING ERRCODE = '55000';
  END IF;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'product_decline_withdrawn');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- The pharmacist takes the declined units off the queue: all of them cancels it, some of them lowers it. The prescriber is told on request.
CREATE FUNCTION public.product_decline_settle(p_dispensing uuid, p_tell_doctor boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  n public.product_declines;
  v_doctor uuid;
BEGIN
  SELECT * INTO n FROM public.product_declines x WHERE x.tenant_id = d.tenant_id AND x.dispensing_id = d.id AND x.ended_at IS NULL;
  IF n.id IS NULL OR d.state NOT IN ('queued','prepared') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_not_declined' USING ERRCODE = '55000';
  END IF;
  IF p_tell_doctor THEN
    SELECT rx.prescriber_staff_id INTO v_doctor FROM public.prescription_items pi JOIN public.prescriptions rx ON rx.tenant_id = pi.tenant_id AND rx.id = pi.prescription_id
     WHERE pi.tenant_id = d.tenant_id AND pi.id = d.prescription_item_id;
    IF v_doctor IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: no_prescriber' USING ERRCODE = '22023';
    END IF;
  END IF;
  UPDATE public.product_declines SET ended = 'settled', ended_by = a.staff_id, ended_as = a.role, ended_at = clock_timestamp() WHERE tenant_id = n.tenant_id AND id = n.id;
  IF n.units >= ceil(d.quantity) THEN
    UPDATE public.dispensings SET state = 'cancelled', cancelled_at = clock_timestamp(), cancelled_by = a.staff_id,
           cancel_reason = CASE n.cause WHEN 'refunded' THEN 'Dikembalikan ke pasien' ELSE 'Tidak diambil pasien' END
     WHERE tenant_id = d.tenant_id AND id = d.id;
  ELSE
    UPDATE public.dispensings SET quantity = ceil(quantity) - n.units WHERE tenant_id = d.tenant_id AND id = d.id;
  END IF;
  PERFORM public.pharmacy_visit_steps(d.tenant_id, d.visit_id);
  IF v_doctor IS NOT NULL THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
    VALUES (d.tenant_id, 'medicine_refused', v_doctor, d.branch_id, 'visit', d.visit_id, a.staff_id);
  END IF;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'product_decline_settled');
  RETURN n.id;
END
$$;--> statement-breakpoint
-- p: {kind:'safety', reason} or {kind:'complaint', complaint_id | incident_id, reason?}
CREATE FUNCTION public.dispensing_release(p_key text, p_dispensing uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist','doctor']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  v_kind text := p ->> 'kind';
  v_reason text := NULLIF(btrim(coalesce(p ->> 'reason', '')), '');
  v_complaint uuid;
  v_incident uuid;
  v_cluster uuid[];
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'kind' - 'reason' - 'complaint_id' - 'incident_id' <> '{}'::jsonb OR v_kind IS NULL OR v_kind NOT IN ('safety','complaint')
     OR v_reason IS NOT NULL AND length(v_reason) NOT BETWEEN 3 AND 300 OR v_kind = 'safety' AND (v_reason IS NULL OR p ? 'complaint_id' OR p ? 'incident_id')
     OR v_kind = 'complaint' AND (p ? 'complaint_id') = (p ? 'incident_id')
     OR coalesce(p ->> 'complaint_id', p ->> 'incident_id', '00000000-0000-0000-0000-000000000000') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: release' USING ERRCODE = '22023';
  END IF;
  IF d.prescription_item_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: release_medicine_only' USING ERRCODE = '22023';
  END IF;
  IF d.state NOT IN ('queued','prepared') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = d.tenant_id AND v.id = d.visit_id AND v.closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  IF d.queued_at < public.product_gate_from() THEN -- the older rule: nothing holds it for its bill
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: release_not_needed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.dispensing_releases r WHERE r.tenant_id = d.tenant_id AND r.dispensing_id = d.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_released' USING ERRCODE = '55000';
  END IF;
  IF v_kind = 'complaint' THEN
    v_cluster := public.patient_cluster(d.tenant_id, public.patient_canonical(d.tenant_id, d.patient_id));
    SELECT c.id INTO v_complaint FROM public.complaint_tasks c WHERE c.tenant_id = d.tenant_id AND c.branch_id = d.branch_id AND c.id = (p ->> 'complaint_id')::uuid
       AND c.kind = 'klinis' AND c.patient_id = ANY (v_cluster);
    SELECT c.id INTO v_incident FROM public.clinical_incidents c WHERE c.tenant_id = d.tenant_id AND c.branch_id = d.branch_id AND c.id = (p ->> 'incident_id')::uuid
       AND c.patient_id = ANY (v_cluster);
    IF v_complaint IS NULL AND v_incident IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: complaint not found' USING ERRCODE = 'P0002';
    END IF;
    IF public.product_units_open(d) < ceil(d.quantity) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_already_invoiced' USING ERRCODE = '55000';
    END IF;
  END IF;
  BEGIN
    INSERT INTO public.dispensing_releases (tenant_id, branch_id, dispensing_id, kind, reason, complaint_id, incident_id, command_key, released_by, released_as)
    VALUES (d.tenant_id, d.branch_id, d.id, v_kind, v_reason, v_complaint, v_incident, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a release with this key exists' USING ERRCODE = '23505';
  END;
  UPDATE public.product_declines SET ended = 'released', ended_by = a.staff_id, ended_as = a.role, ended_at = clock_timestamp()
   WHERE tenant_id = d.tenant_id AND dispensing_id = d.id AND ended_at IS NULL;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'dispensing_released');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- The patient's clinical complaints and incidents a free medicine can point to: day and grade, never the text.
CREATE FUNCTION public.dispensing_release_options(p_dispensing uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist','doctor']);
  d public.dispensings;
  v_cluster uuid[];
BEGIN
  SELECT * INTO d FROM public.dispensings x WHERE x.tenant_id = a.tenant_id AND x.id = p_dispensing;
  IF d.id IS NULL OR d.branch_id <> a.branch_id OR NOT public.pharmacy_readable(d.tenant_id, d.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: dispensing not found' USING ERRCODE = 'P0002';
  END IF;
  IF d.prescription_item_id IS NULL OR d.state NOT IN ('queued','prepared') OR d.queued_at < public.product_gate_from()
     OR EXISTS (SELECT 1 FROM public.dispensing_releases r WHERE r.tenant_id = d.tenant_id AND r.dispensing_id = d.id) THEN
    RETURN NULL;
  END IF;
  v_cluster := public.patient_cluster(d.tenant_id, public.patient_canonical(d.tenant_id, d.patient_id));
  PERFORM public.audit_append('clinical_read', 'dispensing', d.id, 'success', 'release_options_viewed');
  RETURN jsonb_build_object('billed', public.product_units_open(d) < ceil(d.quantity),
    'complaints', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'at', x.created_at, 'triage', x.triage) ORDER BY x.created_at DESC)
                              FROM (SELECT * FROM public.complaint_tasks c WHERE c.tenant_id = d.tenant_id AND c.branch_id = d.branch_id AND c.kind = 'klinis' AND c.patient_id = ANY (v_cluster)
                                     ORDER BY c.created_at DESC LIMIT 20) x), '[]'::jsonb),
    'incidents', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'at', x.occurred_at, 'classification', x.classification) ORDER BY x.occurred_at DESC)
                             FROM (SELECT * FROM public.clinical_incidents c WHERE c.tenant_id = d.tenant_id AND c.branch_id = d.branch_id AND c.patient_id = ANY (v_cluster)
                                    ORDER BY c.occurred_at DESC LIMIT 20) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- The cashier's list of the visit's products and medicines: name, whole units and branch price only. Never why, never how it is used.
CREATE FUNCTION public.visit_products_json(p_tenant uuid, p_visit uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('dispensing_id', d.id, 'item_id', si.catalog_item_id, 'name', public.pharmacy_item_name(d.tenant_id, d.stock_item_id) ->> 'name',
             'source', CASE WHEN d.prescription_item_id IS NOT NULL THEN 'prescription' ELSE 'selection' END, 
             -- the row a line can name: only while it still has the chosen quantity (part of it may be taken off); else the line names the dispensing
             'selection_item_id', (SELECT s.id FROM public.selection_items s WHERE s.tenant_id = d.tenant_id AND s.id = d.selection_item_id AND s.quantity = d.quantity AND s.quantity = trunc(s.quantity)),
             'quantity', ceil(d.quantity)::integer, 'open', o.n, 'handed', d.state = 'handed', 'price', public.catalog_branch_price(si.catalog_item_id, d.branch_id, clock_timestamp()),
             'state', CASE WHEN n.id IS NOT NULL THEN 'declined' WHEN public.dispensing_covered(d.tenant_id, d.id) THEN 'covered' WHEN o.n > 0 THEN 'unbilled' ELSE 'billed' END,
             'cause', n.cause) ORDER BY d.queued_at, d.id), '[]'::jsonb)
    FROM public.dispensings d
    JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
    CROSS JOIN LATERAL (SELECT public.product_units_open(d) AS n) o
    LEFT JOIN public.product_declines n ON n.tenant_id = d.tenant_id AND n.dispensing_id = d.id AND n.ended_at IS NULL AND d.state IN ('queued','prepared')
   WHERE d.tenant_id = p_tenant AND d.visit_id = p_visit AND d.state <> 'cancelled' AND d.queued_at >= public.product_gate_from()
$$;--> statement-breakpoint

INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('medicine_refused', 'Obat resep tidak diambil pasien', '{doctor}', '{visit}', false);--> statement-breakpoint
UPDATE public.event_consumers SET event_types = (SELECT array_agg(DISTINCT x) FROM unnest(event_types || ARRAY['MedicationDispensed']) AS x) WHERE name = 'ledger.posting';--> statement-breakpoint

REVOKE ALL ON FUNCTION public.line_owned(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.line_undone(public.invoice_lines) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_covered(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_exact_line(public.dispensings) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.product_units_open(public.dispensings) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.product_unbilled(uuid, uuid, boolean) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.invoice_is_choice(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_choice_billed(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_rebill_units(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.product_bill_blocker(public.dispensings) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.selection_item_dropped(public.selection_items) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_choice_dropped(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_owes_products_only(public.visits) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.item_is_medicine(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_rebill_product_units(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.product_decline(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.product_decline(text, uuid) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.product_decline_withdraw(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.product_decline_withdraw(uuid) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.product_decline_settle(uuid, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.product_decline_settle(uuid, boolean) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_release(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.dispensing_release(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_release_options(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.dispensing_release_options(uuid) TO clinic_app;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_products_json(uuid, uuid) FROM PUBLIC;
