-- 0215 (R3 money; GAPS-NEXT N01, RULES-BUILD P04 rest; PR-15, PR-18, PR-19, PR-20, PR-21, B-15, 17:120, 17:341): the cashier bills what the patient still has to
-- pay, and the way from the doctor's plan to the cashier has no gap.
--   1. A session reserved for the visit covers its treatment: it is left off the bill, and a line for it is refused (until now only the start of the
--      treatment looked at the reservation, so a prepaid treatment could be billed again at full price).
--   2. The BC marks a package of the plan as chosen, and records that the patient buys nothing, with a reason; both can be taken back while the visit is open.
--   3. The cashier queue: visits a session covers completely are not "ready to bill"; the consultation fee only after the examination is signed; chosen
--      packages that are not sold yet.
--   4. "Terima DP" is offered only where deposit_receive accepts it (SET-10).
--   5. The receipt of a part payment says what was paid before and what is left. Receipts are frozen: earlier ones do not change.
--   6. A part payment of a receivable withdraws a waiting write-off: it was asked for another amount (0188 did this only for a full payment).
-- Expand-only: two tables and new functions; replaced functions keep their signature, owner and grants. The previous image runs on it: new keys are ignored,
-- and a line it sends for a covered treatment is refused with its own copy (ERR_VERSION_CONFLICT).

-- ── 1. Which treatments of a visit a package session pays ───────────────────────────────────────────────────────────
-- One row per treatment (a selected plan item, or an approved addition) and the session that pays it. The session is the one bound to its execution, or a
-- reserved one that is still free, in the order the start check takes them (package_covering_session: package_id, seq). The conditions are those of the start
-- check: the same service, one unit. A dearer swapped session whose difference is not paid covers too: that difference has its own bill (package_substitution).
CREATE FUNCTION public.visit_session_cover(p_tenant uuid, p_visit uuid) RETURNS TABLE (plan_item_id uuid, selection_item_id uuid, service_item_id uuid, session_id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH s AS (
    SELECT x.id, x.service_item_id, x.package_id, x.seq, e.plan_item_id AS bound
      FROM public.package_sessions x LEFT JOIN public.treatment_executions e ON e.tenant_id = x.tenant_id AND e.id = x.reserved_execution_id
     WHERE x.tenant_id = p_tenant AND x.reserved_visit_id = p_visit AND x.state IN ('reserved','redeemed')),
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
          WHERE NOT EXISTS (SELECT 1 FROM b WHERE b.item = w.item)
            -- already treated without a session, or an addition already on a bill: that one is paid as billed
            AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND e.plan_item_id = w.item
                              AND (e.state <> 'finished' OR e.counted))
            AND (w.later = 0 OR (public.addition_line(p_tenant, p_visit, w.item)).id IS NULL))
  SELECT b.item, b.sel, b.service, b.session FROM b
  UNION ALL
  SELECT fw.item, fw.sel, fw.service, fs.id FROM fw JOIN fs ON fs.service_item_id = fw.service AND fs.n = fw.n
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_session_cover(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- Nothing of the patient's choice is left to bill: every chosen item is covered (the cheap test first: most visits have no reserved session).
CREATE FUNCTION public.visit_selection_covered(p_tenant uuid, p_visit uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = p_tenant AND s.reserved_visit_id = p_visit) THEN false
    ELSE EXISTS (SELECT 1 FROM public.selection_items si WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit)
     AND NOT EXISTS (SELECT 1 FROM public.selection_items si WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit
                        AND NOT EXISTS (SELECT 1 FROM public.visit_session_cover(p_tenant, p_visit) c WHERE c.selection_item_id = si.id)) END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_selection_covered(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- ── 2. The BC's answers besides "Konfirmasi & Kirim ke Kasir" ───────────────────────────────────────────────────────
-- A package of the plan the patient takes. The cashier sells it (Jual Paket); it is never a selection item (0082: services and products only).
CREATE TABLE "visit_package_choices" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"plan_item_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"command_key" text NOT NULL,
	"chosen_by" uuid NOT NULL,
	"chosen_as" text NOT NULL,
	"chosen_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"withdrawn_by" uuid,
	"withdrawn_as" text,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "visit_package_choices_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "visit_package_choices_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "visit_package_choices_check" CHECK ("visit_package_choices"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "visit_package_choices"."chosen_as" = 'bc'
      and num_nonnulls("visit_package_choices"."withdrawn_by", "visit_package_choices"."withdrawn_as", "visit_package_choices"."withdrawn_at") in (0, 3))
);
--> statement-breakpoint
-- "Pasien Tidak Membeli" (17:120, 17:341): one live row per visit. The reason is a fixed word of a short list, never free text: nothing clinical can be typed.
CREATE TABLE "visit_no_purchases" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"command_key" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_as" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"withdrawn_by" uuid,
	"withdrawn_as" text,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "visit_no_purchases_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "visit_no_purchases_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "visit_no_purchases_check" CHECK ("visit_no_purchases"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "visit_no_purchases"."recorded_as" = 'bc'
      and "visit_no_purchases"."reason" in ('price','thinking','family','time','consultation_only','not_said','other')
      and num_nonnulls("visit_no_purchases"."withdrawn_by", "visit_no_purchases"."withdrawn_as", "visit_no_purchases"."withdrawn_at") in (0, 3))
);
--> statement-breakpoint
ALTER TABLE "visit_package_choices" ADD CONSTRAINT "visit_package_choices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_package_choices" ADD CONSTRAINT "visit_package_choices_visit_fk" FOREIGN KEY ("tenant_id","branch_id","visit_id") REFERENCES "public"."visits"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_package_choices" ADD CONSTRAINT "visit_package_choices_patient_fk" FOREIGN KEY ("tenant_id","patient_id") REFERENCES "public"."patients"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_package_choices" ADD CONSTRAINT "visit_package_choices_plan_item_fk" FOREIGN KEY ("tenant_id","plan_item_id") REFERENCES "public"."plan_items"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_package_choices" ADD CONSTRAINT "visit_package_choices_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."catalog_items"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_package_choices" ADD CONSTRAINT "visit_package_choices_by_fk" FOREIGN KEY ("tenant_id","chosen_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_package_choices" ADD CONSTRAINT "visit_package_choices_withdrawn_by_fk" FOREIGN KEY ("tenant_id","withdrawn_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "visit_package_choices_live_key" ON "visit_package_choices" USING btree ("tenant_id","visit_id","plan_item_id") WHERE "visit_package_choices"."withdrawn_at" is null;--> statement-breakpoint
CREATE INDEX "visit_package_choices_branch_idx" ON "visit_package_choices" USING btree ("tenant_id","branch_id","chosen_at");--> statement-breakpoint
ALTER TABLE public.visit_package_choices ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY visit_package_choices_read ON public.visit_package_choices FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['bc','manager','fo_cashier','owner','auditor']) AND public.selection_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.visit_package_choices TO clinic_app;--> statement-breakpoint
CREATE POLICY visit_package_choices_operator_read ON public.visit_package_choices FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.visit_package_choices', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.visit_package_choices TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER visit_package_choices_no_truncate BEFORE TRUNCATE ON public.visit_package_choices FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.visit_package_choices ENABLE ALWAYS TRIGGER visit_package_choices_no_truncate;--> statement-breakpoint
ALTER TABLE "visit_no_purchases" ADD CONSTRAINT "visit_no_purchases_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_no_purchases" ADD CONSTRAINT "visit_no_purchases_visit_fk" FOREIGN KEY ("tenant_id","branch_id","visit_id") REFERENCES "public"."visits"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_no_purchases" ADD CONSTRAINT "visit_no_purchases_patient_fk" FOREIGN KEY ("tenant_id","patient_id") REFERENCES "public"."patients"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_no_purchases" ADD CONSTRAINT "visit_no_purchases_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_no_purchases" ADD CONSTRAINT "visit_no_purchases_withdrawn_by_fk" FOREIGN KEY ("tenant_id","withdrawn_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "visit_no_purchases_live_key" ON "visit_no_purchases" USING btree ("tenant_id","visit_id") WHERE "visit_no_purchases"."withdrawn_at" is null;--> statement-breakpoint
ALTER TABLE public.visit_no_purchases ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY visit_no_purchases_read ON public.visit_no_purchases FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['bc','manager','fo_cashier','owner','auditor']) AND public.selection_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.visit_no_purchases TO clinic_app;--> statement-breakpoint
CREATE POLICY visit_no_purchases_operator_read ON public.visit_no_purchases FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.visit_no_purchases', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.visit_no_purchases TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER visit_no_purchases_no_truncate BEFORE TRUNCATE ON public.visit_no_purchases FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.visit_no_purchases ENABLE ALWAYS TRIGGER visit_no_purchases_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.visit_package_choices', 'branch-scoped', 'pharmacy', '{owner,auditor,manager,fo_cashier,bc}', 'choice definers (src/modules/pharmacy/choices)', 'the visit''s branch'),
  ('public.visit_no_purchases', 'branch-scoped', 'pharmacy', '{owner,auditor,manager,fo_cashier,bc}', 'choice definers (src/modules/pharmacy/choices)', 'the visit''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.visit_package_choices', 'personal'), ('public.visit_no_purchases', 'personal');--> statement-breakpoint

-- Rows are written once and taken back once; never deleted.
CREATE FUNCTION public.visit_choices_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'choices of a visit are never deleted' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = NEW.tenant_id AND v.id = NEW.visit_id AND v.closed_at IS NULL) THEN
    RAISE EXCEPTION 'a choice is made or taken back on an open visit' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.withdrawn_at IS NOT NULL THEN
      RAISE EXCEPTION 'a choice opens live' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF to_jsonb(NEW) - 'withdrawn_by' - 'withdrawn_as' - 'withdrawn_at' IS DISTINCT FROM to_jsonb(OLD) - 'withdrawn_by' - 'withdrawn_as' - 'withdrawn_at'
     OR OLD.withdrawn_at IS NOT NULL OR NEW.withdrawn_at IS NULL THEN
    RAISE EXCEPTION 'a choice is taken back once and keeps what was chosen' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_choices_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER visit_package_choices_guard BEFORE INSERT OR UPDATE OR DELETE ON public.visit_package_choices FOR EACH ROW EXECUTE FUNCTION public.visit_choices_guard();--> statement-breakpoint
ALTER TABLE public.visit_package_choices ENABLE ALWAYS TRIGGER visit_package_choices_guard;--> statement-breakpoint
CREATE TRIGGER visit_no_purchases_guard BEFORE INSERT OR UPDATE OR DELETE ON public.visit_no_purchases FOR EACH ROW EXECUTE FUNCTION public.visit_choices_guard();--> statement-breakpoint
ALTER TABLE public.visit_no_purchases ENABLE ALWAYS TRIGGER visit_no_purchases_guard;--> statement-breakpoint

-- A selection confirmed after all (by the BC, the doctor or front office) takes back "tidak membeli".
CREATE FUNCTION public.selections_end_no_purchase() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.visit_no_purchases SET withdrawn_by = NEW.confirmed_by, withdrawn_as = NEW.confirmed_as, withdrawn_at = clock_timestamp()
   WHERE tenant_id = NEW.tenant_id AND visit_id = NEW.visit_id AND withdrawn_at IS NULL;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.selections_end_no_purchase() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER selections_end_no_purchase AFTER INSERT ON public.selections FOR EACH ROW EXECUTE FUNCTION public.selections_end_no_purchase();--> statement-breakpoint
ALTER TABLE public.selections ENABLE ALWAYS TRIGGER selections_end_no_purchase;--> statement-breakpoint

-- Sold since it was chosen: an issued package bill of the same package for the same patient (merged records too).
CREATE FUNCTION public.visit_package_choice_sale(c public.visit_package_choices) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT i.id FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
   WHERE l.tenant_id = c.tenant_id AND l.item_id = c.item_id AND i.state = 'issued' AND i.branch_id = c.branch_id AND i.issued_at >= c.chosen_at
     AND i.patient_id = ANY (public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, c.patient_id)))
   ORDER BY i.issued_at, i.id LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_package_choice_sale(public.visit_package_choices) FROM PUBLIC;--> statement-breakpoint

-- The BC's visit for a choice: open, at the active branch, examined and signed.
CREATE FUNCTION public.visit_choice_locked(p_tenant uuid, p_branch uuid, p_visit uuid) RETURNS public.visits
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v public.visits := public.pharmacy_visit_locked(p_tenant, p_branch, p_visit);
BEGIN
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  IF v.doctor <> 'done' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: doctor_not_done' USING ERRCODE = '55000';
  END IF;
  RETURN v;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_choice_locked(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.visit_package_choose(p_key text, p_visit uuid, p_plan_item uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['bc']);
  v public.visits := public.visit_choice_locked(a.tenant_id, a.branch_id, p_visit);
  v_item uuid;
  v_kind text;
  v_id uuid;
BEGIN
  SELECT it.id, it.kind INTO v_item, v_kind
    FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id AND c.state = 'active'
    JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
    JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
   WHERE t.tenant_id = v.tenant_id AND t.id = p_plan_item AND t.removed_at IS NULL
     AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)));
  IF v_item IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: plan item not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_kind <> 'package' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_a_package' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.item_id = v_item AND cv.state = 'active') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: package_not_sold_now' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visit_no_purchases n WHERE n.tenant_id = v.tenant_id AND n.visit_id = v.id AND n.withdrawn_at IS NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_purchase_recorded' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visit_package_choices c WHERE c.tenant_id = v.tenant_id AND c.visit_id = v.id AND c.plan_item_id = p_plan_item AND c.withdrawn_at IS NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: package_already_chosen' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.visit_package_choices (tenant_id, branch_id, visit_id, patient_id, plan_item_id, item_id, command_key, chosen_by, chosen_as)
    VALUES (v.tenant_id, v.branch_id, v.id, public.patient_canonical(v.tenant_id, v.patient_id), p_plan_item, v_item, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a choice with this key exists' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'visit', v.id, 'success', 'package_chosen');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_package_choose(text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_package_choose(text, uuid, uuid) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.visit_package_unchoose(p_visit uuid, p_plan_item uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['bc']);
  v public.visits := public.visit_choice_locked(a.tenant_id, a.branch_id, p_visit);
  c public.visit_package_choices;
BEGIN
  SELECT * INTO c FROM public.visit_package_choices x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.plan_item_id = p_plan_item AND x.withdrawn_at IS NULL FOR UPDATE;
  IF c.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: choice not found' USING ERRCODE = 'P0002';
  END IF;
  IF public.visit_package_choice_sale(c) IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: package_sold' USING ERRCODE = '55000';
  END IF;
  UPDATE public.visit_package_choices SET withdrawn_by = a.staff_id, withdrawn_as = a.role, withdrawn_at = clock_timestamp() WHERE tenant_id = c.tenant_id AND id = c.id;
  PERFORM public.audit_append('settings_change', 'visit', v.id, 'success', 'package_choice_withdrawn');
  RETURN c.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_package_unchoose(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_package_unchoose(uuid, uuid) TO clinic_app;--> statement-breakpoint

-- The visit's selection step becomes not_needed: the visit leaves "belum memilih" and goes on to the consultation fee at the cashier, and to its close.
CREATE FUNCTION public.visit_no_purchase_record(p_key text, p_visit uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['bc']);
  v public.visits := public.visit_choice_locked(a.tenant_id, a.branch_id, p_visit);
  v_id uuid;
BEGIN
  IF coalesce(p_reason, '') NOT IN ('price','thinking','family','time','consultation_only','not_said','other') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: no_purchase_reason' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visit_no_purchases n WHERE n.tenant_id = v.tenant_id AND n.visit_id = v.id AND n.withdrawn_at IS NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_purchase_recorded' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.selections s WHERE s.tenant_id = v.tenant_id AND s.visit_id = v.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: selection_confirmed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visit_package_choices c WHERE c.tenant_id = v.tenant_id AND c.visit_id = v.id AND c.withdrawn_at IS NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: package_chosen' USING ERRCODE = '55000';
  END IF;
  -- A consultation bill is no purchase; any other issued bill of the visit is.
  IF EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND NOT i.consultation) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_billed' USING ERRCODE = '55000';
  END IF;
  IF v.selection NOT IN ('not_started','in_progress') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: selection_confirmed' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.visit_no_purchases (tenant_id, branch_id, visit_id, patient_id, reason, command_key, recorded_by, recorded_as)
    VALUES (v.tenant_id, v.branch_id, v.id, public.patient_canonical(v.tenant_id, v.patient_id), p_reason, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a record with this key exists' USING ERRCODE = '23505';
  END;
  UPDATE public.visits SET selection = 'not_needed' WHERE tenant_id = v.tenant_id AND id = v.id;
  PERFORM public.audit_append('settings_change', 'visit', v.id, 'success', 'no_purchase_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_no_purchase_record(text, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_no_purchase_record(text, uuid, text) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.visit_no_purchase_withdraw(p_visit uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['bc']);
  v public.visits := public.visit_choice_locked(a.tenant_id, a.branch_id, p_visit);
  v_id uuid;
BEGIN
  UPDATE public.visit_no_purchases SET withdrawn_by = a.staff_id, withdrawn_as = a.role, withdrawn_at = clock_timestamp()
   WHERE tenant_id = v.tenant_id AND visit_id = v.id AND withdrawn_at IS NULL RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: record not found' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.visits SET selection = 'not_started' WHERE tenant_id = v.tenant_id AND id = v.id;
  PERFORM public.audit_append('settings_change', 'visit', v.id, 'success', 'no_purchase_withdrawn');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_no_purchase_withdraw(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_no_purchase_withdraw(uuid) TO clinic_app;--> statement-breakpoint

-- What Pendampingan shows beside the plan: the reserved sessions of the visit (service and count, no rupiah), the chosen packages, the no-purchase record.
CREATE FUNCTION public.visit_choices_get(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['bc']);
  v public.visits;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit AND x.branch_id = a.branch_id;
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('visit_id', v.id,
    'sessions', coalesce((SELECT jsonb_agg(jsonb_build_object('service_item_id', x.service_item_id, 'name', x.name, 'count', x.n) ORDER BY x.name, x.service_item_id) FROM (
        SELECT s.service_item_id, (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = s.tenant_id AND cv.item_id = s.service_item_id
                                    ORDER BY (cv.state = 'active') DESC, cv.version DESC LIMIT 1) AS name, count(*) AS n
          FROM public.package_sessions s WHERE s.tenant_id = v.tenant_id AND s.reserved_visit_id = v.id AND s.state IN ('reserved','redeemed')
         GROUP BY s.tenant_id, s.service_item_id) x), '[]'::jsonb),
    'packages', coalesce((SELECT jsonb_agg(jsonb_build_object('plan_item_id', c.plan_item_id, 'name', (SELECT cv.name FROM public.plan_items t
                             JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id WHERE t.tenant_id = c.tenant_id AND t.id = c.plan_item_id),
                             'sold', public.visit_package_choice_sale(c) IS NOT NULL) ORDER BY c.chosen_at, c.id)
        FROM public.visit_package_choices c WHERE c.tenant_id = v.tenant_id AND c.visit_id = v.id AND c.withdrawn_at IS NULL), '[]'::jsonb),
    'no_purchase', (SELECT jsonb_build_object('reason', n.reason, 'recorded_at', n.recorded_at,
                      'recorded_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = n.tenant_id AND s.id = n.recorded_by))
                      FROM public.visit_no_purchases n WHERE n.tenant_id = v.tenant_id AND n.visit_id = v.id AND n.withdrawn_at IS NULL));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_choices_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_choices_get(uuid) TO clinic_app;--> statement-breakpoint

-- ── 3. The cashier ────────────────────────────────────────────────────────────────────────────────────────────────
-- kasir_visit_lines (re-created from 0124): 'session', the row is paid by a reserved package session and is not billed.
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
      'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', cv.item_id, 'name', cv.name, 'kind', si.kind, 'quantity', ceil(si.quantity)::integer,
                                   'price', public.catalog_branch_price(cv.item_id, v.branch_id, clock_timestamp()),
                                   'selection_item_id', CASE WHEN si.kind = 'product' AND si.quantity = trunc(si.quantity) THEN si.id END,
                                   'billed', EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices x ON x.tenant_id = il.tenant_id AND x.id = il.invoice_id
                                                      WHERE il.tenant_id = si.tenant_id AND il.selection_item_id = si.id AND x.state = 'issued'),
                                   'session', EXISTS (SELECT 1 FROM public.visit_session_cover(si.tenant_id, si.visit_id) c WHERE c.selection_item_id = si.id)) ORDER BY si.id)
                           FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
                          WHERE si.tenant_id = v.tenant_id AND si.visit_id = v.id), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- invoice_issue (re-created from 0124): a line for a treatment a package session pays is refused (session_reserved), under the visit lock that package_reserve takes too.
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
  v_lines jsonb;
  v_n integer := 0;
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
    v_sel := (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' THEN x ->> 'selection_item_id' END ORDER BY o) FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o));
    p := jsonb_set(p, '{lines}', (SELECT jsonb_agg(CASE WHEN jsonb_typeof(x) = 'object' THEN x - 'selection_item_id' ELSE x END ORDER BY o)
                                    FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY y(x, o)));
    v_lines := p -> 'lines'; -- the stripped lines, by ordinal (the link is matched to the inserted line by identity of its payload object)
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
    IF NOT v_addition AND NOT v_subst AND EXISTS (SELECT 1 FROM public.invoices x WHERE x.tenant_id = i.tenant_id AND x.visit_id = i.visit_id AND x.state = 'issued'
                                   AND public.invoice_is_ordinary(x.tenant_id, x.id)) THEN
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
    END LOOP;
  END IF;
  -- T-105 G-Q4 S1 <<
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
  FOR v_l IN SELECT x FROM jsonb_array_elements(p -> 'lines') x LOOP
    pv := NULL;
    IF v_l ? 'promo_code' THEN
      pv := public.promo_resolve(i.tenant_id, v_l ->> 'promo_code', (v_l ->> 'item_id')::uuid, i.branch_id, v_patient, v_at);
    END IF;
    v_line := public.invoice_line_snapshot(i, (v_l ->> 'item_id')::uuid, (v_l ->> 'quantity')::integer, coalesce((v_l ->> 'discount')::bigint, 0), v_at,
                                       (v_l ->> 'plan_item_id')::uuid, (v_l ->> 'substitution_id')::uuid, a.role, pv);
  -- T-105 G-Q4 S1 >>
    -- the ordinal of this payload object (lines are distinct objects only up to equality: a repeated identical object shares no link,
    -- because a repeated selection id is refused above and two identical objects without a link need none)
    v_n := (SELECT min(o) FROM jsonb_array_elements(v_lines) WITH ORDINALITY y(x, o) WHERE x = v_l AND (v_sel ->> (o - 1)::integer) IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM public.invoice_lines il WHERE il.tenant_id = i.tenant_id AND il.invoice_id = i.id AND il.selection_item_id = (v_sel ->> (o - 1)::integer)::uuid));
    IF v_n IS NOT NULL THEN
      PERFORM pg_catalog.set_config('app.selection_link', v_line::text, true);
      UPDATE public.invoice_lines SET selection_item_id = (v_sel ->> (v_n - 1))::uuid WHERE tenant_id = i.tenant_id AND id = v_line;
      PERFORM pg_catalog.set_config('app.selection_link', '', true);
    END IF;
  -- T-105 G-Q4 S1 <<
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
     FROM public.invoice_lines dl JOIN public.dispensings dd ON dd.tenant_id = dl.tenant_id AND dd.selection_item_id = dl.selection_item_id AND dd.state = 'handed'
    WHERE dl.tenant_id = i.tenant_id AND dl.invoice_id = i.id AND dl.selection_item_id IS NOT NULL AND dd.quantity = trunc(dd.quantity);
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

-- kasir_queue (re-created from 0095): see 3. in the header. 'packages': chosen in the plan and not sold since, with the BC who will be named on the sale.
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
           AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued')
           AND NOT public.visit_selection_covered(v.tenant_id, v.id)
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
                 'amount', public.consultation_fee_amount(clock_timestamp())) j, v.checked_in_at t
          FROM public.visits v
         WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.closed_at IS NULL AND public.consultation_fee_amount(clock_timestamp()) IS NOT NULL
           -- 0215: only once the examination is signed; until then the patient may still buy (the fee at the close, consultation_fee_on_close, is unchanged)
           AND EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'signed')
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

-- kasir_addition_queue (re-created from 0148) and addition_visit_list (re-created from 0089): an addition a package session pays is not waiting for a bill.
CREATE OR REPLACE FUNCTION public.kasir_addition_queue(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(x.j ORDER BY x.t) FROM (
      SELECT jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'patient', public.kasir_patient_json(v.tenant_id, v.patient_id, a.role = 'auditor'),
               'unbilled', count(*), 'unreleased', count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.addition_releases r WHERE r.tenant_id = t.tenant_id AND r.plan_item_id = t.id)),
               'counted', public.addition_unbilled_counted(v.tenant_id, v.id)) j, v.checked_in_at t
        FROM public.visits v
        JOIN public.clinical_requests q ON q.tenant_id = v.tenant_id AND q.visit_id = v.id
        JOIN public.plan_items t ON t.tenant_id = q.tenant_id AND t.id = q.added_item_id
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.closed_at IS NULL
         AND public.addition_of_visit(v.tenant_id, v.id, t.id) AND (public.addition_line(v.tenant_id, v.id, t.id)).id IS NULL
         AND NOT EXISTS (SELECT 1 FROM public.visit_session_cover(v.tenant_id, v.id) c WHERE c.plan_item_id = t.id)
       GROUP BY v.tenant_id, v.id, v.checked_in_at, v.patient_id
       ORDER BY v.checked_in_at LIMIT 200) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.addition_visit_list(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
        'consent_active', public.consent_state(t.tenant_id, t.plan_id) = 'active',
        'authorized_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = q.tenant_id AND s.id = q.decided_by),
        'release', (SELECT jsonb_build_object('id', r.id, 'released_at', r.released_at,
                      'released_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.released_by),
                      'collector', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.collector_staff_id))
                      FROM public.addition_releases r WHERE r.tenant_id = t.tenant_id AND r.plan_item_id = t.id),
        'invoice_line_id', (public.addition_line(v.tenant_id, v.id, t.id)).id,
        'invoice_id', (public.addition_line(v.tenant_id, v.id, t.id)).invoice_id,
        'paid', public.addition_paid(v.tenant_id, v.id, t.id),
        'session', EXISTS (SELECT 1 FROM public.visit_session_cover(v.tenant_id, v.id) c WHERE c.plan_item_id = t.id),
        'counted', EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id
                             AND e.state = 'finished' AND e.counted)) ORDER BY q.decided_at, t.id)
      FROM public.clinical_requests q
      JOIN public.plan_items t ON t.tenant_id = q.tenant_id AND t.id = q.added_item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
     WHERE q.tenant_id = v.tenant_id AND q.visit_id = v.id AND public.addition_of_visit(v.tenant_id, v.id, t.id)), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- kasir_patient_sale_options (re-created from 0148): the DP rows only where deposit_receive accepts them now (SET-10 of the branch).
CREATE OR REPLACE FUNCTION public.kasir_patient_sale_options(p_branch uuid, p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  v_patient uuid;
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT public.patient_canonical(p.tenant_id, p.id) INTO v_patient FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient;
  IF v_patient IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'packages', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', i.id, 'name', v.name, 'price', public.catalog_branch_price(i.id, a.branch_id, clock_timestamp()))
                                           ORDER BY v.name, i.id)
        FROM public.catalog_items i JOIN public.catalog_versions v ON v.tenant_id = i.tenant_id AND v.item_id = i.id AND v.state = 'active'
       WHERE i.tenant_id = a.tenant_id AND i.kind = 'package'), '[]'::jsonb),
    'dp_due', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ap.id, 'starts_at', ap.starts_at, 'name', v.name, 'amount', v.booking_dp_amount) ORDER BY ap.starts_at, ap.id)
        FROM public.appointments ap JOIN public.catalog_versions v ON v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id
       WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = a.branch_id AND public.patient_canonical(ap.tenant_id, ap.patient_id) = v_patient
         AND ap.state IN ('held','booked','confirmed') AND (ap.state <> 'held' OR ap.hold_until > clock_timestamp()) AND v.booking_dp_enabled
         AND (public.deposit_setting(a.branch_id, clock_timestamp())).enabled
         AND NOT EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id)), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- ── 4. The receipt ────────────────────────────────────────────────────────────────────────────────────────────────
-- kasir_receipt_body (re-created from 0161): it is built before the payment is stored, so what the lines hold now is what was paid before, a booking DP included.
-- A clinic's own template prints both amounts where it names them; one that does not gets the two lines at the end, on a part payment only.
CREATE OR REPLACE FUNCTION public.kasir_receipt_body(i public.invoices, p_number text, p_at timestamptz, p_tenders jsonb, OUT body text, OUT paper text, OUT template_version_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b public.branches;
  tv public.document_template_versions;
  vi jsonb := public.vendor_identity();
  v_lines text;
  v_methods text;
  v_vals jsonb;
  rp text;
  v_subtotal bigint;
  v_discount bigint;
  v_total bigint;
  v_vat bigint;
  v_cashier text;
  v_patient public.patients;
  v_now bigint;
  v_before bigint;
  v_left bigint;
  v_part boolean;
  fmt CONSTANT text := 'FM999G999G999G999';
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = i.tenant_id AND x.id = i.branch_id;
  SELECT string_agg(cv.name || ' × ' || l.quantity || '  Rp' || to_char(l.line_total, fmt), E'\n' ORDER BY l.created_at, l.id)
    INTO v_lines FROM public.invoice_lines l JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
   WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  SELECT coalesce(sum(l.unit_price * l.quantity), 0), coalesce(sum(l.discount), 0), coalesce(sum(l.line_total), 0), coalesce(sum(l.vat_amount), 0)
    INTO v_subtotal, v_discount, v_total, v_vat FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  SELECT string_agg(CASE t ->> 'method' WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN 'EDC' WHEN 'transfer' THEN 'Transfer' WHEN 'qris' THEN 'QRIS' WHEN 'qris_manual' THEN 'QRIS (Ref ' || (t #>> '{details,reference}') || ')' WHEN 'va' THEN 'Virtual Account' WHEN 'payment_link' THEN 'Link Bayar' WHEN 'balance' THEN 'Saldo' ELSE t ->> 'method' END
                    || ' Rp' || to_char((t ->> 'amount')::bigint, fmt), ', ')
    INTO v_methods FROM jsonb_array_elements(p_tenders) t;
  SELECT coalesce(sum((t ->> 'amount')::bigint), 0) INTO v_now FROM jsonb_array_elements(p_tenders) t;
  rp := 'Rp' || to_char(v_now, fmt);
  SELECT coalesce(sum(public.kasir_line_paid(l.tenant_id, l.id)), 0) INTO v_before FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id;
  v_left := greatest(0, public.kasir_outstanding(i.tenant_id, i.id) - v_now);
  v_part := v_before > 0 OR v_left > 0;
  SELECT pt.* INTO v_patient FROM public.patients pt WHERE pt.tenant_id = i.tenant_id AND pt.id = public.patient_canonical(i.tenant_id, i.patient_id);
  v_cashier := coalesce((SELECT s.display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = public.app_staff_id()), 'Pembayaran online');
  v_vals := jsonb_build_object(
    'klinik.nama', (SELECT t.legal_name FROM public.tenants t WHERE t.id = i.tenant_id),
    'klinik.npwp', (SELECT t.npwp FROM public.tenants t WHERE t.id = i.tenant_id),
    'cabang.nama', b.name, 'cabang.alamat', b.address,
    'tanggal', to_char((p_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI'),
    'struk.nomor', p_number, 'struk.baris', replace(v_lines, ',', '.'), 'struk.total', replace(rp, ',', '.'), 'struk.metode_bayar', replace(v_methods, ',', '.'),
    'struk.subtotal', replace('Rp' || to_char(v_subtotal, fmt), ',', '.'),
    'struk.diskon', replace('Rp' || to_char(v_discount, fmt), ',', '.'),
    'struk.total_tagihan', replace('Rp' || to_char(v_total, fmt), ',', '.'),
    'struk.ppn', CASE WHEN v_vat > 0 THEN replace('Termasuk PPN Rp' || to_char(v_vat, fmt), ',', '.') ELSE 'Tanpa PPN' END,
    'struk.dibayar_sebelumnya', replace('Rp' || to_char(v_before, fmt), ',', '.'),
    'struk.sisa_tagihan', replace('Rp' || to_char(v_left, fmt), ',', '.'),
    'kasir.nama', v_cashier,
    'pasien.nama', v_patient.full_name,
    'pasien.no_rm', v_patient.mrn,
    'vendor.nama', coalesce(vi ->> 'legal_name', '') || CASE WHEN vi -> 'placeholders' ? 'legal_name' THEN ' (contoh, belum diisi)' ELSE '' END);
  SELECT v.* INTO tv FROM public.document_template_versions v JOIN public.document_templates t ON t.tenant_id = v.tenant_id AND t.id = v.template_id
   WHERE v.tenant_id = i.tenant_id AND v.kind = 'receipt' AND v.state = 'active' AND t.state = 'active'
   ORDER BY v.created_at DESC, v.id DESC LIMIT 1;
  IF tv.id IS NOT NULL THEN
    body := public.template_fill(tv.body || CASE WHEN v_part AND position('{{struk.dibayar_sebelumnya}}' IN tv.body) = 0 AND position('{{struk.sisa_tagihan}}' IN tv.body) = 0
                                                 THEN E'\n\nSudah dibayar sebelumnya {{struk.dibayar_sebelumnya}}\nSisa tagihan {{struk.sisa_tagihan}}' ELSE '' END, v_vals);
    paper := tv.paper;
    template_version_id := tv.id;
    UPDATE public.document_template_versions SET used_at = clock_timestamp() WHERE tenant_id = tv.tenant_id AND id = tv.id AND used_at IS NULL;
  ELSE
    body := public.template_fill(E'{{klinik.nama}}\n{{cabang.nama}} · {{cabang.alamat}}\nNPWP {{klinik.npwp}}\n\nStruk {{struk.nomor}}\n{{tanggal}}\n'
              || CASE WHEN v_patient.id IS NOT NULL THEN E'Pasien {{pasien.nama}} · {{pasien.no_rm}}\n' ELSE '' END
              || E'Kasir {{kasir.nama}}\n\n{{struk.baris}}\n\nSubtotal {{struk.subtotal}}\n'
              || CASE WHEN v_discount > 0 THEN E'Diskon {{struk.diskon}}\n' ELSE '' END
              || E'Total tagihan {{struk.total_tagihan}}\n{{struk.ppn}}\n\n'
              || CASE WHEN v_part THEN E'Sudah dibayar sebelumnya {{struk.dibayar_sebelumnya}}\n' ELSE '' END
              || E'Total dibayar {{struk.total}}\n{{struk.metode_bayar}}'
              || CASE WHEN v_part THEN E'\nSisa tagihan {{struk.sisa_tagihan}}' ELSE '' END, v_vals);
    paper := '80mm';
  END IF;
END
$$;--> statement-breakpoint

-- template_placeholders and template_get (re-created from 0210): the two new optional fields of a receipt, with their example.
CREATE OR REPLACE FUNCTION public.template_placeholders(p_kind text, OUT required text[], OUT allowed text[])
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT r, r || o FROM (SELECT
    CASE p_kind
      WHEN 'letter' THEN ARRAY['klinik.nama','tanggal','pasien.nama','pasien.no_rm','dokter.nama','dokter.sip']
      WHEN 'receipt' THEN ARRAY['klinik.nama','cabang.alamat','klinik.npwp','struk.nomor','tanggal','struk.baris','struk.total']
      WHEN 'consent' THEN ARRAY['klinik.nama','pasien.nama','pasien.no_rm','tindakan.daftar','tindakan.risiko','tanggal','tanda_tangan']
      WHEN 'legal' THEN ARRAY['klinik.nama','vendor.nama','tanggal'] END AS r,
    CASE p_kind
      WHEN 'letter' THEN ARRAY['cabang.nama','cabang.alamat','pasien.tanggal_lahir','pasien.jenis_kelamin','kunjungan.tanggal',
                               'pemeriksaan.keluhan','pemeriksaan.objektif','pemeriksaan.asesmen','pemeriksaan.rencana','pemeriksaan.icd10']
      WHEN 'receipt' THEN ARRAY['cabang.nama','pasien.nama','pasien.no_rm','kasir.nama','struk.subtotal','struk.diskon','struk.total_tagihan','struk.ppn',
                                'struk.metode_bayar','struk.dibayar_sebelumnya','struk.sisa_tagihan','vendor.nama']
      WHEN 'consent' THEN ARRAY['cabang.nama','dokter.nama','dokter.sip']
      WHEN 'legal' THEN ARRAY['klinik.npwp','cabang.alamat','vendor.nib','vendor.pse','vendor.npwp','vendor.situs','vendor.url_privasi',
                              'vendor.email_dukungan','vendor.telepon_dukungan'] END AS o) x
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.template_get(p_template uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.template_reader();
  t public.document_templates;
  ph record;
  vi jsonb := public.vendor_identity();
  sample jsonb;
  f text;
  k text;
BEGIN
  SELECT * INTO t FROM public.document_templates x WHERE x.tenant_id = a.tenant_id AND x.id = p_template;
  IF NOT FOUND OR NOT public.template_readable(t.tenant_id, t.kind) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: template not found' USING ERRCODE = 'P0002';
  END IF;
  ph := public.template_placeholders(t.kind);
  sample := jsonb_build_object(
    'klinik.nama', (SELECT x.legal_name FROM public.tenants x WHERE x.id = t.tenant_id),
    'klinik.npwp', (SELECT x.npwp FROM public.tenants x WHERE x.id = t.tenant_id),
    'tanggal', to_char((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date, 'DD-MM-YYYY'),
    'cabang.nama', 'Cabang Contoh', 'cabang.alamat', 'Jl. Contoh No. 1',
    'pasien.nama', 'Pasien Contoh', 'pasien.no_rm', 'RM-CONTOH', 'pasien.tanggal_lahir', '01-01-1990', 'pasien.jenis_kelamin', 'Perempuan',
    'kunjungan.tanggal', to_char((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date, 'DD-MM-YYYY'),
    'dokter.nama', 'dr. Contoh', 'dokter.sip', 'SIP-CONTOH',
    'pemeriksaan.keluhan', 'Keluhan contoh', 'pemeriksaan.objektif', 'Temuan contoh', 'pemeriksaan.asesmen', 'Asesmen contoh',
    'pemeriksaan.rencana', 'Rencana contoh', 'pemeriksaan.icd10', 'L70.0',
    'struk.nomor', 'INV-CONTOH', 'struk.baris', 'Layanan contoh × 1  Rp100.000', 'struk.total', 'Rp100.000', 'struk.metode_bayar', 'Tunai',
    'struk.subtotal', 'Rp100.000', 'struk.diskon', 'Rp0', 'struk.total_tagihan', 'Rp100.000', 'struk.ppn', 'Tanpa PPN', 'struk.dibayar_sebelumnya', 'Rp0', 'struk.sisa_tagihan', 'Rp0', 'kasir.nama', 'Kasir Contoh',
    'tindakan.daftar', 'Tindakan contoh', 'tindakan.risiko', 'Risiko contoh', 'tanda_tangan', '(tanda tangan)');
  -- vendor_identity() keys (0017) under the template's names.
  FOR f, k IN SELECT * FROM (VALUES ('nama','legal_name'), ('nib','nib'), ('pse','pse_number'), ('npwp','npwp'), ('situs','website'),
                                     ('url_privasi','privacy_url'), ('email_dukungan','support_email'), ('telepon_dukungan','support_phone')) m(a, b) LOOP
    sample := sample || jsonb_build_object('vendor.' || f, coalesce(vi ->> k, '')
      || CASE WHEN vi -> 'placeholders' ? k THEN ' (contoh, belum diisi)' ELSE '' END);
  END LOOP;
  RETURN jsonb_build_object('id', t.id, 'kind', t.kind, 'letter_type', t.letter_type, 'name', t.name, 'state', t.state,
    'writable', a.role IN ('owner','admin_pusat') OR a.role = 'facility_head' AND t.kind IN ('consent','letter'),
    'required', to_jsonb(ph.required), 'allowed', to_jsonb(ph.allowed),
    'versions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'state', v.state, 'paper', v.paper, 'body', v.body,
                 'used', v.used_at IS NOT NULL, 'created_at', v.created_at,
                 'created_by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = v.tenant_id AND s.id = v.created_by),
                 'preview', public.template_fill(v.body, sample)) ORDER BY v.version DESC)
               FROM public.document_template_versions v WHERE v.tenant_id = t.tenant_id AND v.template_id = t.id), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- ── 5. A receivable with a waiting write-off ──────────────────────────────────────────────────────────────────────
-- receivable_collect (re-created from 0188): any payment withdraws the pending request, not only the last one. It was asked and would be approved for an amount that
-- is no longer open; whoever still wants the rest written off asks again with the new amount.
CREATE OR REPLACE FUNCTION public.receivable_collect(p_key text, p_receivable uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  r public.receivables;
  b public.branches;
  v_at timestamptz := clock_timestamp();
  v_amount bigint;
  v_open bigint;
  v_number text;
  v_receipt uuid;
  v_pay uuid;
  v_body text;
  v_method text;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'method' - 'amount' - 'cash_tendered' - 'details' <> '{}'::jsonb
     OR coalesce(p ->> 'method', '') NOT IN ('cash','edc','transfer','balance') OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^[1-9]\d{0,12}$'
     OR (p ->> 'method' = 'cash') <> (p ? 'cash_tendered')
     OR p ? 'cash_tendered' AND (jsonb_typeof(p -> 'cash_tendered') IS DISTINCT FROM 'number' OR (p ->> 'cash_tendered') !~ '^[1-9]\d{0,12}$'
                                   OR (p ->> 'cash_tendered')::bigint < (p ->> 'amount')::bigint)
     OR p ? 'details' AND (p ->> 'method' NOT IN ('edc','transfer') OR jsonb_typeof(p -> 'details') IS DISTINCT FROM 'object'
                           OR (p -> 'details') - 'card_type' - 'bank' - 'trace' - 'approval_code' - 'reference' <> '{}'::jsonb
                           OR EXISTS (SELECT 1 FROM jsonb_each(p -> 'details') d WHERE jsonb_typeof(d.value) <> 'string' OR length(d.value #>> '{}') NOT BETWEEN 1 AND 60)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: collect' USING ERRCODE = '22023';
  END IF;
  v_method := p ->> 'method';
  v_amount := (p ->> 'amount')::bigint;
  SELECT * INTO r FROM public.receivables x WHERE x.tenant_id = a.tenant_id AND x.id = p_receivable FOR UPDATE;
  IF r.id IS NULL OR a.branch_id IS NOT NULL AND r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: receivable not found' USING ERRCODE = 'P0002';
  END IF;
  IF r.state <> 'open' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: receivable %', r.state USING ERRCODE = '55000';
  END IF;
  v_open := r.amount - r.collected_amount - r.written_off_amount;
  IF v_amount > v_open THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: overpayment' USING ERRCODE = '22023';
  END IF;
  IF NOT public.kasir_method_enabled(v_method, v_at) THEN
    RAISE EXCEPTION 'ERR_NOT_AVAILABLE: method_disabled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = r.tenant_id AND x.id = coalesce(a.branch_id, r.branch_id);
  v_number := public.kasir_next_number(r.tenant_id, b.id, 'KW');
  v_body := (SELECT t.legal_name FROM public.tenants t WHERE t.id = r.tenant_id) || E'\n' || b.name || coalesce(' · ' || b.address, '') || E'\n\nStruk ' || v_number
            || E'\n' || to_char((v_at AT TIME ZONE b.timezone), 'DD-MM-YYYY HH24:MI')
            || E'\n\nPelunasan piutang pasien ' || (SELECT pt.mrn FROM public.patients pt WHERE pt.tenant_id = r.tenant_id AND pt.id = r.patient_id)
            || E'\n\nTotal dibayar Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\nSisa piutang Rp' || replace(to_char(v_open - v_amount, 'FM999G999G999G999'), ',', '.')
            || E'\n' || CASE v_method WHEN 'cash' THEN 'Tunai' WHEN 'edc' THEN 'EDC' WHEN 'transfer' THEN 'Transfer' ELSE 'Saldo' END
            || ' Rp' || replace(to_char(v_amount, 'FM999G999G999G999'), ',', '.');
  BEGIN
    INSERT INTO public.receipts (tenant_id, branch_id, invoice_id, number, total, body, paper, is_simulated, command_key, issued_by, issued_as, issued_at)
    VALUES (r.tenant_id, b.id, NULL, v_number, v_amount, v_body, '80mm', false, p_key, a.staff_id, a.role, v_at)
    RETURNING id INTO v_receipt;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a receipt with this key exists' USING ERRCODE = '23505';
  END;
  INSERT INTO public.receivable_collections (tenant_id, branch_id, receivable_id, receipt_id, method, amount, command_key, received_by, received_as, received_at)
  VALUES (r.tenant_id, b.id, r.id, v_receipt, v_method, v_amount, p_key, a.staff_id, a.role, v_at);
  INSERT INTO public.payments (tenant_id, branch_id, receipt_id, seq, invoice_id, patient_id, method, amount, cash_tendered, change_given, details,
                               environment, is_simulated, received_by, received_as, received_at)
  VALUES (r.tenant_id, b.id, v_receipt, 1, NULL, r.patient_id, v_method, v_amount, (p ->> 'cash_tendered')::bigint,
          CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount END, p -> 'details', 'production', false, a.staff_id, a.role, v_at)
  RETURNING id INTO v_pay;
  IF v_method = 'balance' THEN
    PERFORM public.balance_post(r.tenant_id, r.patient_id, b.id, 'use', -v_amount, jsonb_build_object('payment_id', v_pay), 'use:' || v_pay::text, a.staff_id, a.role);
  END IF;
  INSERT INTO public.payment_allocations (tenant_id, branch_id, payment_id, receivable_id, amount, vat_portion, method, environment, is_simulated)
  VALUES (r.tenant_id, b.id, v_pay, r.id, v_amount, 0, v_method, 'production', false);
  -- 0188, 0215: the open amount changed, so the pending request is withdrawn (write_off_sync clears the link) before the state changes.
  IF r.write_off_approval_id IS NOT NULL THEN
    UPDATE public.approvals SET state = 'cancelled', decided_by = a.staff_id, decided_as = a.role, decided_at = clock_timestamp(), decision_reason = CASE WHEN v_amount = v_open THEN 'Piutang lunas dibayar pasien' ELSE 'Sebagian piutang sudah dibayar pasien. Ajukan lagi untuk sisanya bila perlu' END
     WHERE tenant_id = r.tenant_id AND id = r.write_off_approval_id AND state = 'pending';
    IF FOUND THEN
      PERFORM public.audit_append('approval', 'approval', r.write_off_approval_id, 'success', 'approval_cancelled');
      INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
      VALUES (r.tenant_id, r.branch_id, 'ApprovalDecided', 'approval', r.write_off_approval_id, a.staff_id, a.role,
              jsonb_build_object('approval_type', 'write_off', 'outcome', 'cancelled', 'subject_kind', 'receivable', 'subject_id', r.id));
    END IF;
  END IF;
  UPDATE public.receivables SET collected_amount = collected_amount + v_amount,
         state = CASE WHEN collected_amount + v_amount = amount THEN 'collected' ELSE 'open' END
   WHERE tenant_id = r.tenant_id AND id = r.id;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload)
  VALUES (r.tenant_id, b.id, 'PaymentReceived', 'payment', v_pay, a.staff_id, a.role, jsonb_build_object('payment_id', v_pay, 'receivable_id', r.id)),
         (r.tenant_id, b.id, 'ReceivableCollected', 'receivable', r.id, a.staff_id, a.role, jsonb_build_object('receivable_id', r.id, 'payment_id', v_pay));
  PERFORM public.audit_append('money_correction', 'receivable', r.id, 'success', 'receivable_collected');
  RETURN jsonb_build_object('receipt_id', v_receipt, 'number', v_number, 'open', v_open - v_amount,
                            'change', CASE WHEN p ? 'cash_tendered' THEN (p ->> 'cash_tendered')::bigint - v_amount ELSE 0 END);
END
$function$;
