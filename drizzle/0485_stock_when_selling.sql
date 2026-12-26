-- 0485_stock_when_selling: wgoods (GF-1). Expand-only; REVIEW_REQUIRED (stock figure and patient number for the front office).
-- 1. stock_free: what of an item may still be sold at a branch: fit stock outside the treatment rooms, less what is paid or prepared and not handed over yet.
--    The one reader of that figure for the cashier, the doctor and the BC (stock_free_list, a figure only: no batch, no price).
-- 2. stock_waits, "Kabari Saat Ada": patient, item and quantity; goods that come in make one task for the front office, first come first served.
CREATE FUNCTION public.dispensing_holds_stock(d public.dispensings) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- paid (or released before payment), or already set apart by the pharmacist; a hand-over of a visit that was closed waits for nobody
  SELECT d.state = 'prepared' OR d.state = 'queued'
     AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = d.tenant_id AND v.id = d.visit_id AND v.closed_at IS NOT NULL)
     AND coalesce(public.dispensing_blocker(d), '') NOT IN ('not_billed','partly_billed','payment_unpaid','not_taken','refunded','refund_pending','prescription_unsigned','prescription_expired','needs_prescription','special_item')
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_fit_quantity(p_tenant uuid, p_branch uuid, p_item uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(h.quantity), 0)
    FROM public.stock_batches b JOIN public.batch_holdings h ON h.tenant_id = b.tenant_id AND h.batch_id = b.id
    JOIN public.depots d ON d.tenant_id = h.tenant_id AND d.id = h.depot_id AND d.kind <> 'ruang' AND d.active
   WHERE b.tenant_id = p_tenant AND b.branch_id = p_branch AND b.item_id = p_item AND h.quantity > 0 AND public.stock_unfit_reason(b) IS NULL
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_free(p_tenant uuid, p_branch uuid, p_item uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  -- below zero: more is paid than there is; the figure for a screen stops at 0
  SELECT greatest(0, public.stock_fit_quantity(p_tenant, p_branch, p_item) - coalesce((SELECT sum(d.quantity) FROM public.dispensings d
    WHERE d.tenant_id = p_tenant AND d.branch_id = p_branch AND d.stock_item_id = p_item AND d.state IN ('queued','prepared') AND public.dispensing_holds_stock(d)), 0))
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_free_list(p_branch uuid, p_items uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
-- p_items: catalogue items. An item without a stock item is left out: nothing is known about it.
DECLARE
  a record;
  v_branch uuid;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','manager','fo_cashier','finance','auditor','doctor','bc','nurse','therapist','pharmacist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read what is in stock' USING ERRCODE = '42501';
  END IF;
  v_branch := CASE WHEN a.role IN ('owner','finance','auditor') THEN coalesce(p_branch, a.branch_id) ELSE a.branch_id END;
  IF coalesce(cardinality(p_items), 0) > 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: items' USING ERRCODE = '22023';
  END IF;
  IF v_branch IS NULL OR p_branch IS DISTINCT FROM v_branch AND p_branch IS NOT NULL OR NOT public.app_branch_allowed(v_branch)
     OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_object_agg(si.catalog_item_id, jsonb_build_object('free', public.stock_free(si.tenant_id, v_branch, si.id), 'unit', si.unit))
    FROM public.stock_items si WHERE si.tenant_id = a.tenant_id AND si.catalog_item_id = ANY (p_items)), '{}'::jsonb);
END
$$;--> statement-breakpoint
CREATE TABLE "stock_waits" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"quantity" numeric NOT NULL,
	"state" text DEFAULT 'waiting' NOT NULL,
	"arrived_at" timestamp with time zone,
	"outcome" text,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"closed_as" text,
	"command_key" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_as" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "stock_waits_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "stock_waits_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "stock_waits_check" CHECK ("stock_waits"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "stock_waits"."quantity" > 0 and "stock_waits"."quantity" <= 1000 and scale("stock_waits"."quantity") <= 4
      and "stock_waits"."state" in ('waiting','arrived','closed') and ("stock_waits"."state" <> 'arrived' or "stock_waits"."arrived_at" is not null)
      and num_nonnulls("stock_waits"."outcome","stock_waits"."closed_at") = case when "stock_waits"."state" = 'closed' then 2 else 0 end
      and ("stock_waits"."outcome" is null or "stock_waits"."outcome" in ('told','bought','dropped'))
      and ("stock_waits"."closed_by" is null) = ("stock_waits"."closed_as" is null))
);
--> statement-breakpoint
ALTER TABLE "stock_waits" ADD CONSTRAINT "stock_waits_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_waits" ADD CONSTRAINT "stock_waits_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_waits" ADD CONSTRAINT "stock_waits_patient_fk" FOREIGN KEY ("tenant_id","patient_id") REFERENCES "public"."patients"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_waits" ADD CONSTRAINT "stock_waits_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."stock_items"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_waits" ADD CONSTRAINT "stock_waits_created_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_waits" ADD CONSTRAINT "stock_waits_closed_by_fk" FOREIGN KEY ("tenant_id","closed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_waits_item_idx" ON "stock_waits" USING btree ("tenant_id","branch_id","item_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_waits_one_open" ON "stock_waits" USING btree ("tenant_id","branch_id","patient_id","item_id") WHERE "stock_waits"."state" <> 'closed';--> statement-breakpoint
ALTER TABLE public.stock_waits ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY stock_waits_read ON public.stock_waits FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','auditor','manager','fo_cashier']) AND public.app_branch_allowed(branch_id));--> statement-breakpoint
GRANT SELECT ON public.stock_waits TO clinic_app;--> statement-breakpoint
CREATE POLICY stock_waits_operator_read ON public.stock_waits FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.stock_waits', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.stock_waits TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.stock_waits', 'branch-scoped', 'inventory', '{owner,auditor,manager,fo_cashier}', 'stock_wait_add, stock_wait_close (src/modules/inventory/free)', 'the branch where the patient asked');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_waits', 'personal');--> statement-breakpoint
CREATE FUNCTION public.stock_waits_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a noted wish is never deleted' USING ERRCODE = '42501';
  END IF;
  IF OLD.state = 'closed' OR (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.patient_id, NEW.item_id, NEW.quantity, NEW.command_key, NEW.created_by, NEW.created_as, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.patient_id, OLD.item_id, OLD.quantity, OLD.command_key, OLD.created_by, OLD.created_as, OLD.created_at) THEN
    RAISE EXCEPTION 'a noted wish keeps its patient and item; a closed one is final' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER stock_waits_guard BEFORE UPDATE OR DELETE ON public.stock_waits FOR EACH ROW EXECUTE FUNCTION public.stock_waits_guard();--> statement-breakpoint
ALTER TABLE public.stock_waits ENABLE ALWAYS TRIGGER stock_waits_guard;--> statement-breakpoint
CREATE TRIGGER stock_waits_no_truncate BEFORE TRUNCATE ON public.stock_waits FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_waits ENABLE ALWAYS TRIGGER stock_waits_no_truncate;--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds) VALUES
  ('stock_arrived', 'Barang yang ditunggu pasien sudah ada', '{fo_cashier}', '{stock_wait}');--> statement-breakpoint
-- What a wish needs: what the patient paid and still gets, else the quantity noted.
CREATE FUNCTION public.stock_wait_paid(w public.stock_waits) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(d.quantity), 0) FROM public.dispensings d
   WHERE d.tenant_id = w.tenant_id AND d.branch_id = w.branch_id AND d.stock_item_id = w.item_id AND d.state IN ('queued','prepared')
     AND d.patient_id = ANY (public.patient_cluster(w.tenant_id, public.patient_canonical(w.tenant_id, w.patient_id))) AND public.dispensing_holds_stock(d)
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_waits_arrive(p_tenant uuid, p_branch uuid, p_item uuid) RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
-- Shares out what is there: who paid first, then in the order of asking. Each wish is told once.
DECLARE
  w record;
  v_left numeric;
  v_n integer := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.stock_waits x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.item_id = p_item AND x.state = 'waiting') THEN
    RETURN 0;
  END IF;
  PERFORM 1 FROM public.stock_waits x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.item_id = p_item AND x.state <> 'closed' ORDER BY x.id FOR UPDATE;
  v_left := public.stock_fit_quantity(p_tenant, p_branch, p_item)
    - coalesce((SELECT sum(d.quantity) FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.branch_id = p_branch AND d.stock_item_id = p_item AND d.state IN ('queued','prepared') AND public.dispensing_holds_stock(d)), 0)
    + coalesce((SELECT sum(public.stock_wait_paid(x)) FROM public.stock_waits x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.item_id = p_item AND x.state <> 'closed'), 0);
  FOR w IN SELECT q.id, q.state, CASE WHEN q.paid > 0 THEN q.paid ELSE q.quantity END AS need
             FROM (SELECT x.*, public.stock_wait_paid(x) AS paid FROM public.stock_waits x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.item_id = p_item AND x.state <> 'closed') q
            ORDER BY q.paid > 0 DESC, q.state = 'arrived' DESC, q.created_at, q.id LOOP
    CONTINUE WHEN w.need > v_left;
    v_left := v_left - w.need;
    CONTINUE WHEN w.state = 'arrived';
    UPDATE public.stock_waits SET state = 'arrived', arrived_at = clock_timestamp() WHERE tenant_id = p_tenant AND id = w.id;
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id) VALUES (p_tenant, 'stock_arrived', 'fo_cashier', p_branch, 'stock_wait', w.id);
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_waits_after_stock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.stock_waits_arrive(NEW.tenant_id, NEW.branch_id, NEW.item_id);
  RETURN NULL;
END
$$;--> statement-breakpoint
-- after stock_movements_apply (triggers of one kind run by name): the holdings are up to date
CREATE TRIGGER stock_movements_waits AFTER INSERT ON public.stock_movements FOR EACH ROW WHEN (NEW.quantity > 0) EXECUTE FUNCTION public.stock_waits_after_stock();--> statement-breakpoint
ALTER TABLE public.stock_movements ENABLE ALWAYS TRIGGER stock_movements_waits;--> statement-breakpoint
CREATE TRIGGER stock_batches_waits AFTER UPDATE OF state ON public.stock_batches FOR EACH ROW WHEN (NEW.state = 'active' AND OLD.state <> 'active') EXECUTE FUNCTION public.stock_waits_after_stock();--> statement-breakpoint
ALTER TABLE public.stock_batches ENABLE ALWAYS TRIGGER stock_batches_waits;--> statement-breakpoint
CREATE FUNCTION public.dispensings_wait_done() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
-- The patient has it: the wish is done with, whoever told her.
DECLARE
  w record;
BEGIN
  FOR w IN UPDATE public.stock_waits x SET state = 'closed', outcome = 'bought', closed_at = clock_timestamp()
            WHERE x.tenant_id = NEW.tenant_id AND x.branch_id = NEW.branch_id AND x.item_id = NEW.stock_item_id AND x.state <> 'closed'
              AND x.patient_id = ANY (public.patient_cluster(NEW.tenant_id, public.patient_canonical(NEW.tenant_id, NEW.patient_id))) RETURNING x.id LOOP
    PERFORM public.notification_settle(NEW.tenant_id, w.id, '{stock_arrived}', true);
  END LOOP;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE TRIGGER dispensings_wait_done AFTER UPDATE OF state ON public.dispensings FOR EACH ROW WHEN (NEW.state = 'handed' AND OLD.state <> 'handed' AND NEW.patient_id IS NOT NULL) EXECUTE FUNCTION public.dispensings_wait_done();--> statement-breakpoint
ALTER TABLE public.dispensings ENABLE ALWAYS TRIGGER dispensings_wait_done;--> statement-breakpoint
CREATE FUNCTION public.stock_wait_actor(OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid) RETURNS record
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.tenant_actor_lock() a;
  IF role NOT IN ('fo_cashier','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not note a wish' USING ERRCODE = '42501';
  END IF;
  IF NOT (public.tenant_capability('existing_appointment') OR public.tenant_capability('configuration')) THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: not available now' USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_wait_add(p_key text, p_patient uuid, p_items jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
-- p_items: [{item_id (catalogue), quantity}]. An open wish of the same patient for the same item stays as it is.
DECLARE
  a record := public.stock_wait_actor();
  v_patient uuid;
  v_item uuid;
  v_id uuid;
  x record;
  v_n integer := 0;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,120}$' OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: wait' USING ERRCODE = '22023';
  END IF;
  SELECT public.patient_canonical(p.tenant_id, p.id) INTO v_patient FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient;
  IF v_patient IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  FOR x IN SELECT (i.value ->> 'item_id')::uuid AS item, (i.value ->> 'quantity')::numeric AS qty, i.ordinality AS n FROM jsonb_array_elements(p_items) WITH ORDINALITY i LOOP
    SELECT si.id INTO v_item FROM public.stock_items si JOIN public.catalog_items ci ON ci.tenant_id = si.tenant_id AND ci.id = si.catalog_item_id
     WHERE si.tenant_id = a.tenant_id AND si.catalog_item_id = x.item AND si.active AND ci.kind = 'product';
    IF v_item IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: product not found' USING ERRCODE = 'P0002';
    END IF;
    IF x.qty IS NULL OR NOT (x.qty > 0 AND x.qty <= 1000 AND scale(x.qty) <= 4) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: wait_quantity' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.stock_waits (tenant_id, branch_id, patient_id, item_id, quantity, command_key, created_by, created_as)
    VALUES (a.tenant_id, a.branch_id, v_patient, v_item, x.qty, p_key || ':' || x.n, a.staff_id, a.role)
    ON CONFLICT (tenant_id, branch_id, patient_id, item_id) WHERE state <> 'closed' DO NOTHING RETURNING id INTO v_id;
    IF v_id IS NOT NULL THEN
      v_n := v_n + 1;
      PERFORM public.audit_append('settings_change', 'stock_wait', v_id, 'success', 'stock_wait_added');
      v_id := NULL;
    END IF;
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_wait_close(p_wait uuid, p_outcome text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_wait_actor();
  w public.stock_waits;
BEGIN
  IF coalesce(p_outcome NOT IN ('told','dropped'), true) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: outcome' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO w FROM public.stock_waits x WHERE x.tenant_id = a.tenant_id AND x.id = p_wait AND x.branch_id = a.branch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: wish not found' USING ERRCODE = 'P0002';
  END IF;
  IF w.state = 'closed' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: wait_closed' USING ERRCODE = '55000';
  END IF;
  IF p_outcome = 'told' AND w.state <> 'arrived' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: wait_not_there' USING ERRCODE = '55000';
  END IF;
  UPDATE public.stock_waits SET state = 'closed', outcome = p_outcome, closed_at = clock_timestamp(), closed_by = a.staff_id, closed_as = a.role WHERE tenant_id = w.tenant_id AND id = w.id;
  PERFORM public.notification_settle(w.tenant_id, w.id, '{stock_arrived}', true);
  PERFORM public.audit_append('settings_change', 'stock_wait', w.id, 'success', 'stock_wait_closed');
  IF p_outcome = 'dropped' THEN -- what was kept for this patient goes to the next one who asked
    PERFORM public.stock_waits_arrive(w.tenant_id, w.branch_id, w.item_id);
  END IF;
  RETURN p_outcome;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_wait_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
-- The open wishes of the active branch, with the number the front office already sees on the patient's page.
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('fo_cashier','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the wishes' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', w.id, 'state', w.state, 'quantity', w.quantity, 'unit', si.unit, 'item', lb.name, 'catalog_item_id', si.catalog_item_id,
        'patient_id', pt.id, 'patient', pt.full_name, 'mrn', pt.mrn, 'created_at', w.created_at, 'arrived_at', w.arrived_at, 'paid', public.stock_wait_paid(w) > 0,
        'clinic', (SELECT b.name FROM public.branches b WHERE b.tenant_id = w.tenant_id AND b.id = w.branch_id),
        'phone', (SELECT c.value FROM public.contact_points c WHERE c.tenant_id = pt.tenant_id AND c.patient_id = pt.id AND c.kind = 'phone' AND c.is_primary LIMIT 1))
        ORDER BY w.state = 'arrived' DESC, w.created_at, w.id)
      FROM public.stock_waits w JOIN public.stock_items si ON si.tenant_id = w.tenant_id AND si.id = w.item_id
      CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
      JOIN public.patients pt ON pt.tenant_id = w.tenant_id AND pt.id = public.patient_canonical(w.tenant_id, w.patient_id)
     WHERE w.tenant_id = a.tenant_id AND w.branch_id = a.branch_id AND w.state <> 'closed'), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensing_holds_stock(public.dispensings), public.stock_fit_quantity(uuid, uuid, uuid), public.stock_free(uuid, uuid, uuid), public.stock_free_list(uuid, uuid[]),
  public.stock_waits_guard(), public.stock_wait_paid(public.stock_waits), public.stock_waits_arrive(uuid, uuid, uuid), public.stock_waits_after_stock(), public.dispensings_wait_done(), public.stock_wait_actor(),
  public.stock_wait_add(text, uuid, jsonb), public.stock_wait_close(uuid, text), public.stock_wait_list() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_free_list(uuid, uuid[]), public.stock_wait_add(text, uuid, jsonb), public.stock_wait_close(uuid, text), public.stock_wait_list() TO clinic_app;
