-- 0622_bill_of_an_earlier_visit: latervisit. Expand-only; R3 money, REVIEW_REQUIRED.
-- A treatment paid on one visit and given on a later one may start (treatment_own_line, treatment_units_left), but every reader joined the bill to the treatment by
-- its visit: no revenue, no commission, the line stayed undelivered, and its whole price went back to Saldo without an approval after the treatment was given.
-- Its start now writes down which visit's bill lends the unit: treatment_executions.bill_visit_id, empty = the bill of its own visit. Whoever goes from a bill to
-- a treatment, or back, reads coalesce(bill_visit_id, visit_id): one equality an index answers, no OR (0603).
-- Revenue and commission belong to the branch that gave the treatment, on the day it was finished; when the bill is of another branch the money crosses through
-- inter_branch_clearing, as a package session does (0211). The list of every function that reads both: coverage/later-visit.md of the working notes.
-- Treatments given before: treatment_lent_repair names the bill where exactly one fits; the others are counted on the reconciliation page.
ALTER TABLE public.treatment_executions ADD COLUMN bill_visit_id uuid;
--> statement-breakpoint
ALTER TABLE public.treatment_executions ADD CONSTRAINT treatment_executions_bill_visit_fk FOREIGN KEY (tenant_id, bill_visit_id) REFERENCES public.visits(tenant_id, id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE public.treatment_executions ADD CONSTRAINT treatment_executions_bill_visit_check CHECK (bill_visit_id IS NULL OR bill_visit_id <> visit_id AND num_nonnulls(unit_service_id, unit_item_id) = 1);
--> statement-breakpoint
CREATE INDEX treatment_executions_bill_visit_idx ON public.treatment_executions (tenant_id, (coalesce(bill_visit_id, visit_id)));
--> statement-breakpoint
CREATE INDEX treatment_executions_lent_idx ON public.treatment_executions (tenant_id, bill_visit_id) WHERE bill_visit_id IS NOT NULL;
--> statement-breakpoint
-- A treatment of an earlier plan: it was planned, chosen or started on another visit, and not given there (it was a part of treatment_units_left).
CREATE FUNCTION public.treatment_item_elsewhere(v public.visits, p_items uuid[]) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.plan_item_id = ANY (p_items) AND e.visit_id <> v.id
                       AND (e.state <> 'finished' OR e.counted OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = e.tenant_id
                              AND b.source_kind = 'treatment_execution' AND b.source_id = e.id)))
    AND (EXISTS (SELECT 1 FROM public.plan_items t JOIN public.examinations e ON e.tenant_id = t.tenant_id AND e.id = t.examination_id
                  WHERE t.tenant_id = v.tenant_id AND t.id = ANY (p_items) AND e.visit_id <> v.id)
      OR EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = v.tenant_id AND s.plan_item_id = ANY (p_items) AND s.visit_id <> v.id)
      OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.plan_item_id = ANY (p_items) AND e.visit_id <> v.id));
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_item_elsewhere(public.visits, uuid[]) FROM PUBLIC;
--> statement-breakpoint
-- The earlier visit whose bill pays this treatment with a unit of p_service, read when it starts; NULL: the bill of this visit, or no single answer.
-- The gate (treatment_payment_blocker) decided before that a unit is there; this only says which: the visit where the treatment was chosen, this visit, the
-- visit where it was planned, then the oldest. lazy: a treatment of several units split over two earlier bills names none; it is counted on the reconciliation page.
CREATE FUNCTION public.treatment_lending_visit(v public.visits, p_item uuid, p_service uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k record;
  u record;
  w record;
  v_units numeric := public.treatment_item_units(v.tenant_id, v.id, p_item);
  v_own boolean;
  v_left numeric := 0;
  v_short numeric := 0; -- what earlier visits took beyond their own bill, from a bill nobody wrote down
  v_lenders integer := 0;
  v_visit uuid;
  v_rank integer;
BEGIN
  SELECT * INTO k FROM public.treatment_item_chain(v.tenant_id, p_item);
  IF p_service IS NULL OR NOT public.treatment_item_elsewhere(v, k.items) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO u FROM public.treatment_visit_units(v.tenant_id, v.id, ARRAY[p_service]);
  v_own := public.line_units_left(v.tenant_id, u.lines, u.taken, 'infinity', true) >= v_units;
  IF v_own AND EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = v.tenant_id AND s.visit_id = v.id AND s.plan_item_id = ANY (k.items)) THEN
    RETURN NULL;
  END IF;
  FOR w IN SELECT x.id, CASE WHEN EXISTS (SELECT 1 FROM public.selection_items s WHERE s.tenant_id = v.tenant_id AND s.visit_id = x.id AND s.plan_item_id = ANY (k.items)) THEN 1
                             WHEN EXISTS (SELECT 1 FROM public.plan_items t JOIN public.examinations e ON e.tenant_id = t.tenant_id AND e.id = t.examination_id
                                           WHERE t.tenant_id = v.tenant_id AND t.id = ANY (k.items) AND e.visit_id = x.id) THEN 2 ELSE 3 END AS rank
             FROM public.visits x WHERE x.tenant_id = v.tenant_id AND x.id <> v.id AND x.checked_in_at < v.checked_in_at
              AND x.id IN (SELECT e.visit_id FROM public.examinations e WHERE e.tenant_id = v.tenant_id
                              AND e.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id))))
            ORDER BY 2, x.checked_in_at, x.id LOOP
    SELECT * INTO u FROM public.treatment_visit_units(v.tenant_id, w.id, ARRAY[p_service]);
    v_short := v_short + greatest(0, u.taken - u.billed);
    IF public.line_units_left(v.tenant_id, u.paid_lines, u.taken, 'infinity', true) > 0 THEN
      v_left := v_left + public.line_units_left(v.tenant_id, u.paid_lines, u.taken, 'infinity', true);
      v_lenders := v_lenders + 1;
      IF v_visit IS NULL AND public.line_units_left(v.tenant_id, u.paid_lines, u.taken, 'infinity', true) >= v_units THEN
        v_visit := w.id;
        v_rank := w.rank;
      END IF;
    END IF;
  END LOOP;
  RETURN CASE WHEN v_own AND coalesce(v_rank, 9) > 1 THEN NULL
              WHEN v_short > 0 AND (v_lenders > 1 OR v_left - v_short < v_units) THEN NULL
              ELSE v_visit END;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_lending_visit(public.visits, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
-- What pays a treatment, as its start writes it down (0600, 0622): the own line of a planned treatment, or a unit of a service; and the earlier visit whose bill
-- holds it. All empty: a package session, care without a bill, or an addition with its own bill.
CREATE FUNCTION public.treatment_unit_from(v public.visits, p_item uuid, OUT unit_service_id uuid, OUT unit_item_id uuid, OUT bill_visit_id uuid) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  l public.invoice_lines;
  v_other uuid;
  v_service uuid;
BEGIN
  -- on a package session, free, or an addition with a bill of its own: no unit of the visit's bill
  IF (public.package_covering_session(v.tenant_id, v.id, p_item)).id IS NOT NULL OR public.addition_of_visit(v.tenant_id, v.id, p_item)
     OR EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = v.tenant_id AND f.visit_id = v.id AND f.plan_item_id = p_item AND f.withdrawn_at IS NULL) THEN
    RETURN;
  END IF;
  l := public.treatment_own_line(v.tenant_id, v.id, p_item);
  -- a line of its own first (an addition that was changed), as treatment_payment_blocker reads it
  IF l.id IS NOT NULL AND public.treatment_own_line_open(v.tenant_id, v.id, p_item) AND public.kasir_line_paid(l.tenant_id, l.id) >= l.line_total - l.cancelled_amount
     AND NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state IN ('requested','approved')) THEN
    unit_item_id := l.plan_item_id;
    bill_visit_id := (SELECT NULLIF(i.visit_id, v.id) FROM public.invoices i WHERE i.tenant_id = l.tenant_id AND i.id = l.invoice_id);
  ELSE
    v_service := public.treatment_unit_service(v.tenant_id, v.id, p_item, NULL);
    -- a treatment given before took the last unit of that service and is read as another one now (a session came since): this one delivers the unit that is left
    v_other := (WITH g AS (SELECT coalesce(e.unit_service_id, public.package_plan_service(e.tenant_id, e.plan_item_id)) AS written, public.treatment_unit_service(e.tenant_id, e.visit_id, e.plan_item_id, NULL) AS read,
                                  public.treatment_item_units(e.tenant_id, e.visit_id, e.plan_item_id) AS units
                             FROM public.treatment_executions e
                            WHERE e.tenant_id = v.tenant_id AND coalesce(e.bill_visit_id, e.visit_id) = v.id AND e.unit_item_id IS NULL AND NOT public.package_execution_covered(e.tenant_id, e.id) AND NOT public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id)
                              AND (e.state <> 'finished' OR e.counted OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = e.tenant_id AND b.source_kind = 'treatment_execution' AND b.source_id = e.id))),
                     o AS (SELECT s.service, (public.treatment_visit_units(v.tenant_id, v.id, ARRAY[s.service])).billed - coalesce((SELECT sum(g.units) FROM g WHERE g.written = s.service), 0) AS open
                             FROM (SELECT v_service AS service UNION SELECT g.read FROM g WHERE g.read <> g.written) s)
                SELECT o.service FROM o WHERE o.open > 0 AND NOT EXISTS (SELECT 1 FROM o x WHERE x.service = v_service AND x.open > 0) ORDER BY o.service LIMIT 1);
    unit_service_id := coalesce(v_other, v_service);
    IF v_other IS NULL AND unit_service_id IS NOT NULL THEN
      bill_visit_id := public.treatment_lending_visit(v, p_item, unit_service_id);
    END IF;
  END IF;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_unit_from(public.visits, uuid) FROM PUBLIC;
--> statement-breakpoint
-- The branch that earned what a refund of this line takes back, when that is not the branch of the bill: the last treatment given by then was given at another
-- branch on a later visit. NULL: the branch of the bill.
CREATE FUNCTION public.line_worked_branch(p_tenant uuid, p_line uuid, p_at timestamptz) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN d.bill_visit_id IS NOT NULL AND d.branch_id <> d.paid_at THEN d.branch_id END
    FROM (SELECT e.branch_id, e.bill_visit_id, l.branch_id AS paid_at
            FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
            JOIN public.treatment_executions e ON e.tenant_id = i.tenant_id AND coalesce(e.bill_visit_id, e.visit_id) = i.visit_id
           WHERE l.tenant_id = p_tenant AND l.id = p_line AND e.state = 'finished' AND e.counted AND e.finished_at <= p_at AND public.execution_billed_by(e, l)
           ORDER BY e.finished_at DESC, e.id DESC LIMIT 1) d
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.line_worked_branch(uuid, uuid, timestamp with time zone) FROM PUBLIC;
--> statement-breakpoint
-- A treatment that was given and that no bill paid: not on a package session, not free, no addition (that one waits for its own bill before the visit closes).
CREATE FUNCTION public.treatment_without_bill(e public.treatment_executions) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN e.state = 'finished' AND e.counted AND public.commission_execution_line(e.tenant_id, e.id) IS NULL AND NOT public.package_execution_covered(e.tenant_id, e.id)
    AND NOT public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id)
    AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = e.tenant_id AND f.visit_id = e.visit_id AND f.plan_item_id = e.plan_item_id AND f.withdrawn_at IS NULL);
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_without_bill(public.treatment_executions) FROM PUBLIC;
--> statement-breakpoint
-- What this visit gives, or may start now, on the paid bill of an earlier visit, with the day and the receipt: for Kasir and Ruang Tindakan. No amounts.
CREATE FUNCTION public.visit_paid_earlier(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
  v public.visits;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF a.role NOT IN ('doctor','nurse','therapist','owner','manager','fo_cashier','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read this visit' USING ERRCODE = '42501';
  END IF;
  IF v.id IS NULL OR a.role IN ('doctor','nurse','therapist','manager','fo_cashier') AND v.branch_id IS DISTINCT FROM a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('plan_item_id', x.id, 'name', cv.name, 'started', x.started, 'receipt', r.number, 'bill', r.bill, 'day', r.day) ORDER BY cv.name, x.id)
    FROM (SELECT e.plan_item_id AS id, true AS started, e.unit_service_id, e.unit_item_id, e.bill_visit_id FROM public.treatment_executions e
           WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.bill_visit_id IS NOT NULL
          UNION ALL
          SELECT t.id, false, u.unit_service_id, u.unit_item_id, u.bill_visit_id
            FROM (SELECT y.* FROM public.care_plans c JOIN public.plan_items y ON y.tenant_id = c.tenant_id AND y.plan_id = c.id
                   WHERE v.closed_at IS NULL AND c.tenant_id = v.tenant_id AND c.state = 'active' AND y.removed_at IS NULL AND c.patient_id = ANY ((SELECT public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))::uuid[])
                     AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = y.id) OFFSET 0) t
           CROSS JOIN LATERAL (SELECT f.* FROM public.treatment_unit_from(v, t.id) f WHERE public.treatment_item_elsewhere(v, (public.treatment_item_chain(v.tenant_id, t.id)).items)
                                  AND public.treatment_payment_blocker(v, t.id) IS NULL) u
           WHERE u.bill_visit_id IS NOT NULL) x
    JOIN public.plan_items t ON t.tenant_id = v.tenant_id AND t.id = x.id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
    LEFT JOIN LATERAL (SELECT i.number AS bill, p.number, public.tax_local_date(v.tenant_id, coalesce(p.at, i.issued_at), i.branch_id) AS day
                         FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
                         LEFT JOIN LATERAL (SELECT rc.number, y.received_at AS at FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id
                                              JOIN public.receipts rc ON rc.tenant_id = y.tenant_id AND rc.id = y.receipt_id
                                             WHERE al.tenant_id = v.tenant_id AND al.invoice_line_id = l.id AND y.reverses_payment_id IS NULL ORDER BY y.received_at DESC, y.id DESC LIMIT 1) p ON true
                        WHERE i.tenant_id = v.tenant_id AND i.visit_id = x.bill_visit_id AND i.state = 'issued' AND NOT i.consultation AND l.substitution_id IS NULL
                          AND (l.plan_item_id = x.unit_item_id OR l.plan_item_id IS NULL AND l.item_id = x.unit_service_id)
                        ORDER BY i.issued_at, l.id LIMIT 1) r ON true), '[]'::jsonb);
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_paid_earlier(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_paid_earlier(uuid) TO clinic_app;
--> statement-breakpoint
-- The last day of a package as it stood on p_to: before an extension made since, and also of one that was closed since. NULL: closed by then.
CREATE FUNCTION public.package_end_at(pk public.packages, p_to date) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN pk.closed_at IS NULL OR public.tax_local_date(pk.tenant_id, pk.closed_at, pk.sold_branch_id) > p_to THEN
    public.tax_local_date(pk.tenant_id, coalesce((SELECT x.old_end FROM public.package_extensions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id
                                                     AND public.tax_local_date(pk.tenant_id, x.created_at, pk.sold_branch_id) > p_to ORDER BY x.created_at, x.id LIMIT 1), pk.validity_end), pk.sold_branch_id) END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_end_at(public.packages, date) FROM PUBLIC;
--> statement-breakpoint
-- Treatments given on an earlier visit's bill before their start wrote that bill down: named where exactly one earlier paid bill fits, then posted by the rules
-- that post every treatment (a closed month: the entry goes to the open one, as ledger_post does). Everything else stays as it is and is counted on the reconciliation page.
CREATE FUNCTION public.treatment_lent_repair(p_tenant uuid) RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c record;
  e public.treatment_executions;
  v public.visits;
  l public.invoice_lines;
  w record;
  u record;
  v_service uuid;
  v_units numeric;
  v_rivals numeric;
  v_short numeric;
  v_left numeric;
  v_visit uuid;
  v_lenders integer;
  v_item uuid;
  v_people uuid[];
  v_named integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  -- only those without a line come into the loop; the patient's earlier bills are looked up one patient at a time (one join over the clinic did not end)
  FOR c IN SELECT x.id FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.bill_visit_id IS NULL AND (x.state <> 'finished' OR x.counted)
              AND public.commission_execution_line(p_tenant, x.id) IS NULL
            ORDER BY x.started_at, x.id LOOP
    SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.id = c.id;
    SELECT * INTO v FROM public.visits x WHERE x.tenant_id = p_tenant AND x.id = e.visit_id;
    v_people := public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, v.patient_id));
    IF NOT EXISTS (SELECT 1 FROM public.visits z JOIN public.invoices i ON i.tenant_id = z.tenant_id AND i.visit_id = z.id AND i.state = 'issued'
                    WHERE z.tenant_id = p_tenant AND z.patient_id = ANY (v_people) AND z.id <> v.id AND z.checked_in_at < v.checked_in_at) THEN
      CONTINUE;
    END IF;
    IF public.commission_execution_line(p_tenant, e.id) IS NOT NULL OR public.package_execution_covered(p_tenant, e.id) OR public.addition_of_visit(p_tenant, e.visit_id, e.plan_item_id)
       OR (public.package_covering_session(p_tenant, e.visit_id, e.plan_item_id)).id IS NOT NULL
       OR EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = e.visit_id AND f.plan_item_id = e.plan_item_id AND f.withdrawn_at IS NULL)
       OR NOT public.treatment_item_elsewhere(v, (public.treatment_item_chain(p_tenant, e.plan_item_id)).items) THEN
      CONTINUE;
    END IF;
    v_units := public.treatment_item_units(p_tenant, e.visit_id, e.plan_item_id);
    v_visit := NULL;
    v_item := NULL;
    v_service := NULL;
    l := CASE WHEN e.unit_service_id IS NULL THEN public.treatment_own_line(p_tenant, e.visit_id, e.plan_item_id) END;
    IF l.id IS NOT NULL THEN -- its own line; no other start of this treatment holds it (treatment_item_elsewhere)
      IF public.kasir_line_paid(p_tenant, l.id) >= l.line_total - l.cancelled_amount AND public.line_units_left(p_tenant, ARRAY[l.id], 0, 'infinity', true) >= v_units THEN
        v_visit := (SELECT i.visit_id FROM public.invoices i JOIN public.visits z ON z.tenant_id = i.tenant_id AND z.id = i.visit_id
                     WHERE i.tenant_id = p_tenant AND i.id = l.invoice_id AND z.id <> v.id AND z.checked_in_at < v.checked_in_at);
        v_item := l.plan_item_id;
      END IF;
    ELSIF e.unit_item_id IS NULL THEN
      v_service := coalesce(e.unit_service_id, public.treatment_unit_service(p_tenant, e.visit_id, e.plan_item_id, public.package_plan_service(p_tenant, e.plan_item_id)));
      -- every treatment of this patient that asks for such a unit without a bill of its own, and what the visits took beyond their bill: the same, or it is not clear
      v_rivals := (SELECT coalesce(sum(public.treatment_item_units(p_tenant, x.visit_id, x.plan_item_id)), 0) FROM public.treatment_executions x JOIN public.visits z ON z.tenant_id = x.tenant_id AND z.id = x.visit_id
                    WHERE x.tenant_id = p_tenant AND z.patient_id = ANY (v_people) AND x.bill_visit_id IS NULL AND x.unit_item_id IS NULL
                      AND (x.state <> 'finished' OR x.counted) AND NOT public.package_execution_covered(p_tenant, x.id) AND NOT public.addition_of_visit(p_tenant, x.visit_id, x.plan_item_id)
                      AND public.commission_execution_line(p_tenant, x.id) IS NULL
                      AND coalesce(x.unit_service_id, public.treatment_unit_service(p_tenant, x.visit_id, x.plan_item_id, public.package_plan_service(p_tenant, x.plan_item_id))) = v_service);
      v_short := 0;
      v_left := 0;
      v_lenders := 0;
      FOR w IN SELECT z.id, z.checked_in_at < v.checked_in_at AS early FROM public.visits z
                WHERE z.tenant_id = p_tenant AND z.patient_id = ANY (v_people) LOOP
        SELECT * INTO u FROM public.treatment_visit_units(p_tenant, w.id, ARRAY[v_service]);
        v_short := v_short + greatest(0, u.taken - u.billed);
        IF w.early AND public.line_units_left(p_tenant, u.paid_lines, u.taken, 'infinity', true) > 0 THEN
          v_lenders := v_lenders + 1;
          v_left := public.line_units_left(p_tenant, u.paid_lines, u.taken, 'infinity', true);
          v_visit := w.id;
        END IF;
      END LOOP;
      IF v_lenders <> 1 OR v_short <> v_rivals OR v_left < v_rivals THEN
        v_visit := NULL;
      END IF;
    END IF;
    IF v_visit IS NOT NULL THEN
      PERFORM pg_catalog.set_config('app.treatment_lent', e.id::text, true);
      UPDATE public.treatment_executions SET bill_visit_id = v_visit, unit_item_id = v_item, unit_service_id = v_service WHERE tenant_id = p_tenant AND id = e.id;
      PERFORM pg_catalog.set_config('app.treatment_lent', '', true);
      IF e.state = 'finished' THEN
        PERFORM public.ledger_rule_treatment_finished(p_tenant, e.id, NULL);
        PERFORM public.commission_accrue_execution(p_tenant, e.id);
      END IF;
      v_named := v_named + 1;
    END IF;
  END LOOP;
  RETURN v_named;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_lent_repair(uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_executions_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  st constant text[] := ARRAY['preparation','anesthesia','procedure','recovery'];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'treatment executions are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'started' OR NEW.stage <> 'preparation' OR NEW.outcome IS NOT NULL
       OR NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = NEW.tenant_id AND v.branch_id = NEW.branch_id AND v.id = NEW.visit_id AND v.closed_at IS NULL) THEN
      RAISE EXCEPTION 'an execution opens started on an open visit' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- 0622: treatment_lent_repair names the earlier bill of a treatment given before that was written down; once, and nothing else changes (counted is generated: not computed yet here)
  IF current_setting('app.treatment_lent', true) = OLD.id::text AND OLD.bill_visit_id IS NULL AND NEW.bill_visit_id IS NOT NULL
     AND (OLD.unit_service_id IS NULL OR NEW.unit_service_id = OLD.unit_service_id) AND (OLD.unit_item_id IS NULL OR NEW.unit_item_id = OLD.unit_item_id)
     AND to_jsonb(NEW) - '{bill_visit_id,unit_service_id,unit_item_id,counted}'::text[] = to_jsonb(OLD) - '{bill_visit_id,unit_service_id,unit_item_id,counted}'::text[] THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.visit_id, NEW.plan_item_id, NEW.room_id, NEW.material_request_id, NEW.performer_staff_id,
      NEW.assisting_staff_id, NEW.supervisor_staff_id, NEW.identity_confirmed, NEW.started_at, NEW.started_by, NEW.started_as, NEW.start_command_key, NEW.unit_service_id, NEW.unit_item_id, NEW.bill_visit_id)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.visit_id, OLD.plan_item_id, OLD.room_id, OLD.material_request_id, OLD.performer_staff_id,
      OLD.assisting_staff_id, OLD.supervisor_staff_id, OLD.identity_confirmed, OLD.started_at, OLD.started_by, OLD.started_as, OLD.start_command_key, OLD.unit_service_id, OLD.unit_item_id, OLD.bill_visit_id)
     OR OLD.state = 'finished'
     OR array_position(st, NEW.stage) < array_position(st, OLD.stage)
     OR NOT (OLD.state = 'started' AND NEW.state IN ('started','paused','finished') OR OLD.state = 'paused' AND NEW.state IN ('started','finished'))
     OR NEW.stage <> OLD.stage AND (OLD.state <> 'started' OR NEW.state <> 'started') THEN
    RAISE EXCEPTION 'an execution only moves forward and closes once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_visit_units(p_tenant uuid, p_visit uuid, p_services uuid[], OUT billed numeric, OUT taken numeric, OUT taken_new numeric, OUT lines uuid[], OUT paid_lines uuid[], OUT unpaid numeric)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  WITH l AS (SELECT il.id, il.quantity, il.line_total - il.cancelled_amount - il.receivable_amount - public.kasir_line_paid(il.tenant_id, il.id) <= 0 AS paid
               FROM public.invoices i JOIN public.invoice_lines il ON il.tenant_id = i.tenant_id AND il.invoice_id = i.id
              WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND NOT i.consultation AND il.item_id = ANY (p_services)
                AND il.plan_item_id IS NULL AND il.substitution_id IS NULL),
  e AS (SELECT public.treatment_item_units(p_tenant, x.visit_id, x.plan_item_id) AS units, x.started_at FROM public.treatment_executions x
         WHERE x.tenant_id = p_tenant AND coalesce(x.bill_visit_id, x.visit_id) = p_visit -- 0622: a treatment of a later visit took the unit its start wrote down
           AND CASE WHEN x.bill_visit_id IS NOT NULL THEN x.unit_service_id ELSE public.treatment_unit_service(p_tenant, p_visit, x.plan_item_id, public.package_plan_service(p_tenant, x.plan_item_id)) END = ANY (p_services)
           AND (x.state <> 'finished' OR x.counted OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.source_kind = 'treatment_execution' AND b.source_id = x.id))
           AND NOT public.package_execution_covered(p_tenant, x.id) AND NOT public.addition_of_visit(p_tenant, x.visit_id, x.plan_item_id)
           -- its own line, unless that was used up by an earlier start, asked back before this one, or is not paid: then the start took a unit of this visit's bill (treatment_payment_blocker)
           AND (x.bill_visit_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.treatment_own_line(p_tenant, p_visit, x.plan_item_id) o
                            WHERE o.id IS NOT NULL AND public.kasir_line_paid(p_tenant, o.id) >= o.line_total - o.cancelled_amount
                              AND public.treatment_line_units_at(p_tenant, ARRAY[o.id],
                                    (SELECT coalesce(sum(public.treatment_item_units(p_tenant, y.visit_id, y.plan_item_id)), 0)
                                       FROM public.treatment_item_chain(p_tenant, x.plan_item_id) k JOIN public.treatment_executions y ON y.plan_item_id = ANY (k.items)
                                      WHERE y.tenant_id = p_tenant AND (y.started_at, y.id) < (x.started_at, x.id) AND NOT public.package_execution_covered(p_tenant, y.id)
                                        AND (y.state <> 'finished' OR y.counted OR EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = p_tenant
                                               AND b.source_kind = 'treatment_execution' AND b.source_id = y.id))), x.started_at) >= public.treatment_item_units(p_tenant, p_visit, x.plan_item_id))))
  SELECT (SELECT coalesce(sum(l.quantity), 0) FROM l), (SELECT coalesce(sum(e.units), 0) FROM e),
         (SELECT coalesce(sum(e.units) FILTER (WHERE e.started_at >= public.refund_net_cutover()), 0) FROM e),
         (SELECT coalesce(array_agg(l.id), '{}') FROM l), (SELECT coalesce(array_agg(l.id) FILTER (WHERE l.paid), '{}') FROM l),
         (SELECT coalesce(sum(l.quantity) FILTER (WHERE NOT l.paid), 0) FROM l)
    INTO billed, taken, taken_new, lines, paid_lines, unpaid;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_units_left(v visits, p_item uuid, p_mode text)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  k record;
  o record;
  w record;
  u record;
  v_left numeric := 0;
  v_early numeric := 0;
  v_late numeric := 0;
  v_others numeric;
  v_took numeric;
  v_related boolean;
  v_unit uuid;
BEGIN
  SELECT * INTO k FROM public.treatment_item_chain(v.tenant_id, p_item);
  -- a changed item uses the units of the service it was billed as, never those of an item that was chosen as its other service
  v_unit := public.treatment_unit_service(v.tenant_id, v.id, p_item, NULL);
  IF v_unit IS NOT NULL THEN
    k.services := ARRAY[v_unit];
  END IF;
  SELECT * INTO o FROM public.treatment_visit_units(v.tenant_id, v.id, k.services);
  FOR w IN SELECT DISTINCT x.id, x.checked_in_at < v.checked_in_at AS early FROM public.examinations e JOIN public.visits x ON x.tenant_id = e.tenant_id AND x.id = e.visit_id
            WHERE e.tenant_id = v.tenant_id AND x.id <> v.id
              AND e.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id))) LOOP
    SELECT * INTO u FROM public.treatment_visit_units(v.tenant_id, w.id, k.services);
    -- only an earlier visit lends a paid unit: a later one, open at another branch, would spend it a second time
    -- an unpaid line lends nothing to another visit, nor does it free a unit that visit has used (0320)
    v_left := v_left + CASE WHEN w.early OR p_mode = 'billed' THEN 1 ELSE 0 END * greatest(0, CASE WHEN p_mode = 'billed' THEN u.billed - u.unpaid - u.taken
                                        ELSE public.line_units_left(v.tenant_id, u.paid_lines, u.taken, 'infinity', p_mode = 'free') END);
    -- what that visit took beyond its own bill, as that bill stood at its last start
    v_took := greatest(0, CASE WHEN p_mode = 'billed' THEN u.taken_new - u.billed
                               ELSE 0 - public.treatment_line_units_at(v.tenant_id, u.lines, u.taken_new, (SELECT coalesce(max(e.started_at), 'infinity') FROM public.treatment_executions e
                                                                                                            WHERE e.tenant_id = v.tenant_id AND coalesce(e.bill_visit_id, e.visit_id) = w.id)) END);
    IF w.early THEN
      v_early := v_early + v_took;
    ELSE
      v_late := v_late + v_took;
    END IF;
  END LOOP;
  v_others := greatest(0, v_left - v_early) - v_late;
  v_related := public.treatment_item_elsewhere(v, k.items);
  IF NOT v_related THEN -- its own bill only, less this visit's treatments of an earlier plan, which an earlier bill holds
    o.taken := greatest(0, o.taken - least(greatest(0, v_others),
      (SELECT coalesce(sum(public.treatment_item_units(e.tenant_id, e.visit_id, e.plan_item_id)), 0) FROM public.treatment_executions e
        WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.bill_visit_id IS NULL AND public.treatment_unit_service(e.tenant_id, e.visit_id, e.plan_item_id, public.package_plan_service(e.tenant_id, e.plan_item_id)) = ANY (k.services)
          AND (EXISTS (SELECT 1 FROM public.treatment_item_chain(e.tenant_id, e.plan_item_id) c JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = ANY (c.items)
                         JOIN public.examinations x ON x.tenant_id = t.tenant_id AND x.id = t.examination_id WHERE x.visit_id <> v.id)
               OR EXISTS (SELECT 1 FROM public.treatment_item_chain(e.tenant_id, e.plan_item_id) c JOIN public.selection_items s ON s.tenant_id = e.tenant_id AND s.plan_item_id = ANY (c.items)
                           WHERE s.visit_id <> v.id)))));
    v_others := least(0, v_others);
  END IF;
  RETURN v_others + CASE WHEN p_mode = 'billed' THEN o.billed - o.taken ELSE public.line_units_left(v.tenant_id, o.lines, o.taken, 'infinity', p_mode = 'free') END;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_unit_services(p_tenant uuid, p_visit uuid)
 RETURNS TABLE(selection_item_id uuid, service uuid)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
DECLARE
  b public.invoices;
BEGIN
  SELECT i.* INTO b FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit AND i.state = 'issued' AND public.invoice_is_choice(i.tenant_id, i.id)
   ORDER BY i.issued_at, i.id LIMIT 1;
  IF b.id IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
  WITH i AS MATERIALIZED ( -- n: the changed ones, counted
    SELECT x.*, CASE WHEN x.billed <> x.chosen THEN row_number() OVER (PARTITION BY x.billed <> x.chosen ORDER BY x.id) END::integer AS n
      FROM (SELECT si.id, ceil(si.quantity) AS units, cv.item_id AS chosen,
                   CASE WHEN t.removed_by_request_id IS NULL THEN cv.item_id ELSE public.plan_item_service_at(p_tenant, t.id, b.issued_at) END AS billed,
                   public.plan_item_service_now(p_tenant, si.plan_item_id) AS now,
                   -- given, or being given, on a unit of the bill (its start wrote it down), whatever session is reserved since
                   EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND coalesce(e.bill_visit_id, e.visit_id) = p_visit AND e.unit_service_id IS NOT NULL AND si.plan_item_id = ANY ((public.treatment_item_chain(p_tenant, e.plan_item_id)).items)
                              AND (e.state <> 'finished' OR e.counted OR EXISTS (SELECT 1 FROM public.balance_entries x WHERE x.tenant_id = e.tenant_id AND x.source_kind = 'treatment_execution' AND x.source_id = e.id))) AS done
              FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
              LEFT JOIN public.plan_items t ON t.tenant_id = si.tenant_id AND t.id = si.plan_item_id
             WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service'
               -- refused or free before the bill: it holds no unit for them; after it their unit is no other's
               AND NOT (public.selection_item_dropped(si) AND EXISTS (SELECT 1 FROM public.procedure_consents k JOIN public.procedure_consent_items c ON c.tenant_id = k.tenant_id AND c.consent_id = k.id
                                                                       WHERE k.tenant_id = p_tenant AND k.state = 'refused' AND c.plan_item_id = si.plan_item_id AND k.captured_at < b.issued_at))
               AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = p_tenant AND f.visit_id = p_visit AND f.plan_item_id = si.plan_item_id AND f.withdrawn_at IS NULL AND f.marked_at < b.issued_at)
               -- given on a package session, or here on the unit of an earlier bill (0622): it needs no unit of the bill
               AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit AND (e.bill_visit_id IS NOT NULL OR public.package_execution_covered(p_tenant, e.id))
                                  AND si.plan_item_id = ANY ((public.treatment_item_chain(p_tenant, e.plan_item_id)).items))) x),
  s AS MATERIALIZED ( -- what the bill holds of each service, and the free sessions that make up for a unit
    SELECT q.service, (SELECT coalesce(sum(l.quantity), 0) FROM public.invoice_lines l
                        WHERE l.tenant_id = p_tenant AND l.invoice_id = b.id AND l.item_id = q.service AND l.plan_item_id IS NULL AND l.substitution_id IS NULL) AS units,
           (SELECT count(*) FROM public.package_sessions x WHERE x.tenant_id = p_tenant AND x.reserved_visit_id = p_visit AND x.service_item_id = q.service
               AND x.state = 'reserved' AND x.reserved_execution_id IS NULL) AS sessions
      FROM (SELECT i.billed AS service FROM i UNION SELECT i.chosen FROM i) q),
  -- one row per reading and treatment; back: read as the service that was chosen
  -- lazy: 8 changed treatments are read both ways (256 readings), more of them keep the service of the bill's moment
  r AS MATERIALIZED (
    SELECT m.mask, i.id, i.units, i.n, i.done, i.now, x.back, CASE WHEN x.back THEN i.chosen ELSE i.billed END AS service
      FROM generate_series(0, (1 << least(8, (SELECT count(i.n) FROM i))::integer) - 1) m(mask) CROSS JOIN i
      CROSS JOIN LATERAL (SELECT coalesce(i.n <= 8 AND (m.mask >> (i.n - 1)) & 1 = 1, false) AS back) x),
  d AS (SELECT r.mask, r.service, sum(r.units) AS units, count(*) FILTER (WHERE r.n IS NOT NULL AND NOT r.back) AS moved, count(*) FILTER (WHERE r.back) AS back,
               coalesce(sum(r.units) FILTER (WHERE r.done), 0) AS done, coalesce(sum(r.units) FILTER (WHERE r.done OR r.now <> r.service), 0) AS needs FROM r GROUP BY 1, 2),
  best AS (
    SELECT d.mask FROM d JOIN s ON s.service = d.service GROUP BY d.mask
     ORDER BY sum(greatest(0, d.done - s.units)), -- no unit twice
              sum(greatest(0, d.units - s.units - s.sessions)), -- the fewest treatments without a unit or a session
              sum(greatest(0, d.units - s.units)), -- then the units of the bill before the sessions
              sum(greatest(0, d.needs - s.units)), -- and a unit for the ones no session of that service can pay
              sum(CASE WHEN d.units > s.units + s.sessions THEN d.moved ELSE 0 END), -- short either way: the service that was chosen
              sum(d.back), d.mask DESC LIMIT 1)
  SELECT si.id, CASE WHEN t.removed_by_request_id IS NULL OR EXISTS (SELECT 1 FROM r JOIN best ON best.mask = r.mask WHERE r.id = si.id AND r.back) THEN cv.item_id
                     ELSE public.plan_item_service_at(p_tenant, t.id, b.issued_at) END
    FROM public.selection_items si JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
    LEFT JOIN public.plan_items t ON t.tenant_id = si.tenant_id AND t.id = si.plan_item_id
   WHERE si.tenant_id = p_tenant AND si.visit_id = p_visit AND si.kind = 'service';
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_execution_unit()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v public.visits;
  u record;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.visit_id;
  SELECT * INTO u FROM public.treatment_unit_from(v, NEW.plan_item_id);
  NEW.unit_service_id := u.unit_service_id;
  NEW.unit_item_id := u.unit_item_id;
  NEW.bill_visit_id := u.bill_visit_id; -- written here only
  RETURN NEW;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.line_group_state(p_tenant uuid, p_line uuid, p_ref uuid, p_qty numeric, p_at timestamp with time zone, OUT net bigint, OUT gross_left bigint, OUT units_left numeric, OUT units_taken numeric)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  g uuid[] := public.line_group(p_tenant, p_line);
  l public.invoice_lines;
  v_visit uuid;
  v_net numeric;
  v_gross numeric;
  v_units numeric;
  v_refunded boolean := false;
  -- lines of one service at different prices: each unit takes the price of its own line, oldest first
  v_mixed boolean := cardinality(g) > 1 AND (SELECT count(DISTINCT (y.line_total - y.vat_amount)::numeric / y.quantity) > 1 OR count(DISTINCT y.line_total::numeric / y.quantity) > 1
                                               FROM public.invoice_lines y WHERE y.tenant_id = p_tenant AND y.id = ANY (g));
  p record;
  v_first boolean := false; -- a delivery took the price of the first line though the prices differ
  x record;
BEGIN
  SELECT y.* INTO l FROM public.invoice_lines y WHERE y.tenant_id = p_tenant AND y.id = g[1];
  SELECT i.visit_id INTO v_visit FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.id = l.invoice_id;
  SELECT sum(y.line_total - y.vat_amount - y.cancelled_amount + round(y.vat_amount::numeric * y.cancelled_amount / greatest(1, y.line_total))), sum(y.line_total - y.cancelled_amount) INTO v_net, v_gross
    FROM public.invoice_lines y WHERE y.tenant_id = p_tenant AND y.id = ANY (g);
  units_taken := 0;
  FOR x IN
    SELECT * FROM (
      SELECT 'delivery' AS kind, e.finished_at AS at, e.id, t.qty::numeric AS qty, public.treatment_item_units(p_tenant, e.visit_id, t.id) AS units, 0::bigint AS amount, 0::bigint AS vat
        FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
       WHERE e.tenant_id = p_tenant AND coalesce(e.bill_visit_id, e.visit_id) = v_visit AND e.state = 'finished' AND e.counted AND public.execution_billed_by(e, l)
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
       WHERE e.tenant_id = p_tenant AND coalesce(e.bill_visit_id, e.visit_id) = v_visit AND public.execution_billed_by(e, l)) y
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
      ELSIF v_mixed AND x.at >= public.line_price_cutover() THEN
        p := public.line_units_price(p_tenant, g, units_taken, ceil(x.qty), x.at);
        v_net := greatest(0, v_net - floor(p.net * x.qty / ceil(x.qty))); v_gross := greatest(0, v_gross - floor(p.gross * x.qty / ceil(x.qty)));
      ELSE
        v_first := v_first OR v_mixed;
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
  IF units_left <= 0 AND v_first THEN -- with nothing left to deliver nothing is undelivered (deliveries before line_price_cutover all took the price of the first line)
    gross_left := 0;
  END IF;
  net := CASE WHEN p_qty IS NULL THEN NULL
              WHEN NOT v_refunded AND ceil(p_qty) >= units_left AND EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.invoice_line_id = l.id AND d.part > 1) THEN v_net
              WHEN NOT v_refunded AND v_mixed AND p_qty > 0 AND p_at >= public.line_price_cutover()
                THEN floor((SELECT u.net FROM public.line_units_price(p_tenant, g, units_taken, ceil(p_qty), p_at) u) * p_qty / ceil(p_qty))
              WHEN NOT v_refunded OR p_at < public.refund_net_cutover() THEN floor(((l.line_total - l.vat_amount) * p_qty) / l.quantity)
              WHEN ceil(p_qty) >= units_left THEN v_net ELSE floor(v_net * ceil(p_qty) / units_left) END;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.refund_line_delivered(l invoice_lines, i invoices)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT i.consultation -- T-079 (r1 P1-3): the consultation has been performed (11:119)
      OR EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = l.tenant_id AND (d.invoice_line_id = l.id OR d.visit_id = i.visit_id)
                    AND d.state = 'handed' AND public.dispensing_billed_by(d, l))
      OR i.visit_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.treatment_executions e
                                             WHERE e.tenant_id = l.tenant_id AND coalesce(e.bill_visit_id, e.visit_id) = i.visit_id AND e.state = 'finished' AND e.counted
                                               AND public.execution_billed_by(e, l))
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.line_take_off_blocker(l invoice_lines, i invoices)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE WHEN i.state <> 'issued' THEN 'invoice_not_issued' WHEN i.patient_id IS NULL THEN 'invoice_without_patient' WHEN i.consultation THEN 'consultation_line'
              WHEN l.substitution_id IS NOT NULL OR EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id) THEN 'package_line'
              WHEN l.receivable_amount > 0 THEN 'line_on_receivable' WHEN public.discount_pending(l.tenant_id, l.id) THEN 'discount_pending'
              WHEN EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = i.tenant_id AND ap.type = 'invoice_void' AND ap.subject_id = i.id AND ap.state = 'pending') THEN 'void_pending'
              WHEN EXISTS (SELECT 1 FROM public.payment_charges c WHERE c.tenant_id = i.tenant_id AND c.invoice_id = i.id AND c.state = 'pending') THEN 'charge_pending'
              WHEN public.refund_reserved(l.tenant_id, l.id) > 0 THEN 'refund_pending'
              WHEN l.line_total - l.cancelled_amount - public.kasir_line_paid(l.tenant_id, l.id) <= 0 THEN 'line_paid'
              WHEN (SELECT x.units_left FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') x) < 1 THEN 'delivered'
              WHEN i.visit_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = l.tenant_id AND coalesce(e.bill_visit_id, e.visit_id) = i.visit_id AND e.state <> 'finished'
                                                        AND public.execution_billed_by(e, l)) THEN 'treatment_running' END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.payment_cancel_blocker(p_tenant uuid, p_receipt uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  r public.receipts;
  i public.invoices;
  v_shift uuid;
BEGIN
  SELECT * INTO r FROM public.receipts x WHERE x.tenant_id = p_tenant AND x.id = p_receipt;
  IF r.invoice_id IS NULL THEN
    RETURN CASE WHEN EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.receipt_id = r.id) THEN 'is_deposit'
                WHEN EXISTS (SELECT 1 FROM public.balance_top_ups d WHERE d.tenant_id = p_tenant AND d.receipt_id = r.id) THEN 'is_top_up' ELSE 'is_receivable' END;
  ELSIF r.is_simulated OR EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.charge_id IS NOT NULL) THEN
    RETURN 'online';
  ELSIF EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.reverses_payment_id IS NOT NULL) THEN
    RETURN 'cancelled';
  ELSIF EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.method = 'balance') THEN
    RETURN 'from_balance'; -- its money came from Saldo: the refund puts it back there
  END IF;
  SELECT y.shift_id INTO v_shift FROM public.payments y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id ORDER BY y.seq LIMIT 1;
  IF NOT EXISTS (SELECT 1 FROM public.cash_shifts s WHERE s.tenant_id = p_tenant AND s.id = v_shift AND s.state = 'open') THEN
    RETURN 'shift_not_open';
  ELSIF EXISTS (SELECT 1 FROM public.payment_method_corrections c WHERE c.tenant_id = p_tenant AND c.receipt_id = r.id AND c.state = 'pending') THEN
    RETURN 'correction_pending';
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = p_tenant AND x.id = r.invoice_id;
  IF i.state <> 'issued' THEN
    RETURN 'invoice_not_issued';
  END IF;
  IF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.refunds f ON f.tenant_id = al.tenant_id AND f.invoice_line_id = al.invoice_line_id AND f.state <> 'failed'
              WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id)
     OR EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
              WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND (l.moved_to_balance > 0 OR l.vat_reversed_amount > 0)) THEN
    RETURN 'refunded';
  END IF;
  -- something was given for this money
  IF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.packages pk ON pk.tenant_id = al.tenant_id AND pk.invoice_line_id = al.invoice_line_id
              WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id
                AND (pk.state <> 'active' OR EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state <> 'available')))
     OR EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
                 JOIN public.package_substitutions u ON u.tenant_id = l.tenant_id AND u.id = l.substitution_id JOIN public.package_sessions s ON s.tenant_id = u.tenant_id AND s.id = u.session_id
              WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND (s.reserved_execution_id IS NOT NULL OR s.state = 'redeemed')) THEN
    RETURN 'session_used';
  ELSIF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
                  JOIN public.dispensings d ON d.tenant_id = l.tenant_id AND (d.invoice_line_id = l.id OR d.visit_id = i.visit_id) AND d.state = 'handed' AND public.dispensing_billed_by(d, l)
                 WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id) THEN
    RETURN 'goods_handed';
  ELSIF i.visit_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
                  JOIN public.treatment_executions x ON x.tenant_id = l.tenant_id AND coalesce(x.bill_visit_id, x.visit_id) = i.visit_id
                 WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND NOT i.consultation AND l.substitution_id IS NULL AND NOT public.package_execution_covered(x.tenant_id, x.id)
                   AND (l.plan_item_id = coalesce(x.unit_item_id, x.plan_item_id) OR l.plan_item_id IS NULL AND x.unit_item_id IS NULL AND l.item_id = coalesce(x.unit_service_id, public.package_plan_service(x.tenant_id, x.plan_item_id)))) THEN
    RETURN 'treatment_started';
  ELSIF EXISTS (SELECT 1 FROM public.payment_allocations al JOIN public.payments y ON y.tenant_id = al.tenant_id AND y.id = al.payment_id JOIN public.invoice_lines l ON l.tenant_id = al.tenant_id AND l.id = al.invoice_line_id
                 WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND (l.tax_document_ref IS NOT NULL OR i.consultation AND l.vat_amount > 0 OR NOT public.commission_line_earns(l.tenant_id, l.id))) THEN
    RETURN 'needs_refund'; -- a tax invoice was made for it, or tax or commission follows a rule that only a refund takes back
  END IF;
  -- the money went on: a payout already took it (the terms of gateway_settlement_record), or the drawer does not hold it
  IF EXISTS (SELECT 1 FROM (SELECT y.branch_id, y.method, sum(y.amount) AS amount FROM public.payments_now y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.method IN ('edc','qris_manual','paylater','voucher') GROUP BY 1, 2) z
              WHERE z.amount > coalesce((SELECT sum(x.amount) FROM public.payments_now x WHERE x.tenant_id = p_tenant AND x.branch_id = z.branch_id AND x.method = z.method AND NOT x.is_simulated), 0)
                - coalesce((SELECT sum(d.amount) FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.branch_id = z.branch_id AND d.state = 'refunded' AND d.refund_method = z.method), 0)
                -- what went back by the provider: the entry is below zero
                + coalesce((SELECT sum(b.amount) FROM public.refunds f JOIN public.balance_entries b ON b.tenant_id = f.tenant_id AND b.id = f.cash_entry_id
                             WHERE f.tenant_id = p_tenant AND f.branch_id = z.branch_id AND f.state = 'paid' AND f.paid_method = z.method AND z.method IN ('paylater','voucher')), 0)
                - coalesce((SELECT sum(g.gross) FROM public.gateway_settlements_now g WHERE g.tenant_id = p_tenant AND g.branch_id = z.branch_id AND g.method = z.method), 0)) THEN
    RETURN 'settled';
  ELSIF coalesce((SELECT sum(y.amount) FROM public.payments_now y WHERE y.tenant_id = p_tenant AND y.receipt_id = r.id AND y.method = 'cash'), 0)
          > coalesce((SELECT e.expected FROM public.cash_shift_expected(p_tenant, v_shift) e WHERE e.method = 'cash'), 0) THEN
    RETURN 'drawer_short';
  END IF;
  RETURN NULL;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.interrupted_to_balance(p_key text, p_execution uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.package_actor(ARRAY['fo_cashier','manager','owner']);
  e public.treatment_executions;
  v public.visits;
  t public.plan_items;
  l public.invoice_lines;
  v_amount bigint;
  v_vat bigint;
  v_service uuid;
  v_entry uuid;
BEGIN
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = a.tenant_id AND x.id = p_execution;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = e.visit_id AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) FOR UPDATE;
  IF e.id IS NULL OR v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: execution not found' USING ERRCODE = 'P0002';
  END IF;
  IF e.bill_visit_id IS NOT NULL THEN -- 0622: its money is on the bill of an earlier visit
    PERFORM 1 FROM public.visits x WHERE x.tenant_id = e.tenant_id AND x.id = e.bill_visit_id FOR UPDATE;
  END IF;
  -- Replay: the entry this execution already moved.
  SELECT x.id INTO v_entry FROM public.balance_entries x WHERE x.tenant_id = e.tenant_id AND x.source_kind = 'treatment_execution' AND x.source_id = e.id;
  IF v_entry IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_moved' USING ERRCODE = '55000';
  END IF;
  IF e.state <> 'finished' OR e.outcome NOT IN ('medical_stop','clinic_stop') OR public.package_execution_covered(e.tenant_id, e.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_movable' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO t FROM public.plan_items x WHERE x.tenant_id = e.tenant_id AND x.id = e.plan_item_id;
  IF public.addition_of_visit(e.tenant_id, v.id, t.id) THEN
    l := public.addition_line(e.tenant_id, v.id, t.id);
    SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = e.tenant_id AND x.id = l.id FOR UPDATE;
    IF l.id IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_movable' USING ERRCODE = '55000';
    END IF;
    v_amount := public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id);
    UPDATE public.invoice_lines SET cancelled_amount = greatest(0, l.line_total - public.kasir_line_paid(l.tenant_id, l.id))
     WHERE tenant_id = l.tenant_id AND id = l.id AND cancelled_amount = 0;
    PERFORM public.promo_usage_sync(l.tenant_id, l.id); -- T-081 (r1 P1-1): the cancelled remainder settles a partly paid line
  ELSE
    v_service := coalesce(e.unit_service_id, public.package_plan_service(e.tenant_id, coalesce(e.unit_item_id, t.id)));
    SELECT x.* INTO l FROM public.invoice_lines x JOIN public.invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id
     CROSS JOIN LATERAL (SELECT s.gross_left - public.line_group_asked_back(x.tenant_id, x.id) AS gross_left, s.units_left, (x.line_total * t.qty) / x.quantity AS price, public.kasir_line_paid(x.tenant_id, x.id) - x.moved_to_balance - public.refund_reserved(x.tenant_id, x.id) AS room
                           FROM public.line_group_state(x.tenant_id, x.id, NULL, NULL, 'infinity') s) w
     WHERE x.tenant_id = e.tenant_id AND i.visit_id = coalesce(e.bill_visit_id, e.visit_id) AND i.state = 'issued' AND public.invoice_is_ordinary(i.tenant_id, i.id)
       AND x.item_id = v_service AND public.execution_billed_by(e, x) AND public.kasir_line_paid(x.tenant_id, x.id) >= x.line_total - x.cancelled_amount
       AND (w.price <= w.room AND w.price <= w.gross_left -- not what a treatment that was done used up
            OR w.units_left >= t.qty AND least(w.room, w.gross_left) > 0 -- its unit is still there, part of its money went back before: the rest,
               AND NOT EXISTS (SELECT 1 FROM unnest(public.line_group(x.tenant_id, x.id)) o(id) WHERE public.refund_reserved(x.tenant_id, o.id) > 0)) -- once no refund waits
     -- of lines at different prices the one whose unit is the next: a treatment that was done used up the units before it
     ORDER BY (x.plan_item_id IS NOT NULL) DESC, (w.price <= w.room AND w.price <= w.gross_left) DESC, (x.line_total * t.qty) / x.quantity = (SELECT u.gross FROM public.line_group_state(x.tenant_id, x.id, NULL, NULL, 'infinity') s
                                                      CROSS JOIN LATERAL public.line_units_price(x.tenant_id, public.line_group(x.tenant_id, x.id), s.units_taken, t.qty, 'infinity') u) DESC,
              x.created_at, x.id LIMIT 1 FOR UPDATE OF x;
    IF l.id IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_movable' USING ERRCODE = '55000';
    END IF;
    v_amount := least((l.line_total * t.qty) / l.quantity, public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id),
                      (SELECT s.gross_left - public.line_group_asked_back(l.tenant_id, l.id) FROM public.line_group_state(l.tenant_id, l.id, NULL, NULL, 'infinity') s));
  END IF;
  IF v_amount IS NULL OR v_amount <= 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_movable' USING ERRCODE = '55000';
  END IF;
  v_vat := CASE WHEN l.line_total = 0 THEN 0 ELSE (l.vat_recognised_amount * v_amount) / l.line_total END;
  IF least(l.vat_recognised_amount, l.vat_reversed_amount + v_vat) - l.vat_reversed_amount > 0 THEN
    INSERT INTO public.vat_events (tenant_id, branch_id, object_kind, object_id, delta, effective_at, cause, source_id)
    VALUES (l.tenant_id, l.branch_id, 'line', l.id, -(least(l.vat_recognised_amount, l.vat_reversed_amount + v_vat) - l.vat_reversed_amount), clock_timestamp(), 'interrupted', e.id);
  END IF;
  UPDATE public.invoice_lines SET moved_to_balance = moved_to_balance + v_amount,
         vat_reversed_amount = least(vat_recognised_amount, vat_reversed_amount + v_vat),
         vat_reversed_at = CASE WHEN least(vat_recognised_amount, vat_reversed_amount + v_vat) > 0 THEN coalesce(vat_reversed_at, clock_timestamp()) END
   WHERE tenant_id = l.tenant_id AND id = l.id;
  v_entry := public.balance_post(e.tenant_id, v.patient_id, l.branch_id, 'from_interrupted_treatment', v_amount,
                                 jsonb_build_object('source_kind', 'treatment_execution', 'source_id', e.id), p_key, a.staff_id, a.role);
  IF e.outcome = 'clinic_stop' AND NOT EXISTS (
       SELECT 1 FROM public.treatment_executions x WHERE x.tenant_id = e.tenant_id AND x.visit_id = v.id AND x.id <> e.id AND x.outcome = 'clinic_stop'
          AND NOT public.package_execution_covered(x.tenant_id, x.id)
          AND NOT EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = x.tenant_id AND b.source_kind = 'treatment_execution' AND b.source_id = x.id)) THEN
    UPDATE public.visits SET blocker = NULL WHERE tenant_id = v.tenant_id AND id = v.id AND closed_at IS NULL AND blocker IS NOT NULL;
  END IF;
  PERFORM public.kasir_visit_payment(v.tenant_id, v.id);
  PERFORM public.kasir_visit_payment(v.tenant_id, e.bill_visit_id);
  PERFORM public.audit_append('money_correction', 'treatment_execution', e.id, 'success', 'interrupted_to_balance');
  RETURN jsonb_build_object('entry_id', v_entry, 'amount', v_amount);
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.balance_paylater_left(p_tenant uuid, p_patient uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_patient uuid := public.patient_canonical(p_tenant, p_patient);
  e record;
  v_left bigint := 0;
  v_moved jsonb := '{}'; -- per package or line: what already came in from it
  v_from uuid;
  v_cap bigint;
  v_in bigint;
BEGIN
  -- most patients never paid with a paylater
  IF NOT EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = p_tenant AND y.method IN ('paylater','voucher') AND NOT y.is_simulated) THEN
    RETURN 0;
  END IF;
  FOR e IN SELECT b.* FROM public.balance_entries b JOIN public.balance_accounts a ON a.tenant_id = b.tenant_id AND a.id = b.account_id
            WHERE b.tenant_id = p_tenant AND a.patient_id = v_patient ORDER BY b.seq LOOP
    v_from := NULL;
    v_cap := 0;
    IF e.source_kind IN ('package','package_substitution','package_session') THEN
      v_from := CASE e.source_kind WHEN 'package' THEN e.source_id WHEN 'package_session' THEN (SELECT s.package_id FROM public.package_sessions s WHERE s.tenant_id = p_tenant AND s.id = e.source_id)
                                  ELSE (SELECT u.package_id FROM public.package_substitutions u WHERE u.tenant_id = p_tenant AND u.id = e.source_id) END;
      -- a package the clinic brought back was paid with the money of the one before it
      v_from := coalesce((SELECT pk.restored_from_id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.id = v_from), v_from);
      v_cap := coalesce((SELECT sum(public.line_paylater_open(p_tenant, x.id)) FROM (
                 SELECT pk.invoice_line_id AS id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.id = v_from AND pk.invoice_line_id IS NOT NULL
                 UNION SELECT l.id FROM public.package_substitutions u JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.substitution_id = u.id
                        WHERE u.tenant_id = p_tenant AND u.package_id IN (SELECT pk.id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND v_from IN (pk.id, pk.restored_from_id))) x), 0);
    ELSIF e.source_kind = 'treatment_execution' THEN -- the line that interrupted_to_balance took it from
      SELECT l.id, public.line_paylater_open(p_tenant, l.id) INTO v_from, v_cap
        FROM public.treatment_executions t JOIN public.invoices i ON i.tenant_id = t.tenant_id AND i.visit_id = coalesce(t.bill_visit_id, t.visit_id) AND i.state = 'issued'
        JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
       WHERE t.tenant_id = p_tenant AND t.id = e.source_id AND l.moved_to_balance > (SELECT coalesce(sum(r.amount), 0) FROM public.refunds r WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state = 'paid')
         AND (l.plan_item_id = coalesce(t.unit_item_id, t.plan_item_id) OR l.plan_item_id IS NULL AND t.unit_item_id IS NULL AND l.item_id = coalesce(t.unit_service_id, public.package_plan_service(p_tenant, t.plan_item_id)))
       ORDER BY (l.plan_item_id IS NOT NULL) DESC,
             greatest(0, public.line_paylater_open(p_tenant, l.id) - coalesce((v_moved ->> l.id::text)::bigint, 0)) DESC, -- the second stopped treatment came from the other line
             2 DESC, l.id LIMIT 1;
    END IF;
    IF v_from IS NOT NULL THEN
      v_in := coalesce((v_moved ->> v_from::text)::bigint, 0);
      v_cap := CASE WHEN e.amount > 0 THEN least(e.amount, greatest(0, coalesce(v_cap, 0) - v_in)) ELSE -least(-e.amount, v_in) END; -- below nothing: the package was restored
      v_moved := v_moved || jsonb_build_object(v_from::text, v_in + v_cap);
      v_left := v_left + v_cap;
    ELSIF e.kind = 'top_up' THEN -- u-close-money: Isi Saldo by paylater
      v_left := v_left + coalesce((SELECT sum(al.amount) FROM public.payment_allocations al WHERE al.tenant_id = p_tenant AND al.top_up_id = e.source_id AND al.method IN ('paylater','voucher')), 0);
    ELSIF e.kind = 'cash_refund' AND EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.cash_entry_id = e.id AND r.kind = 'balance' AND r.by_paylater) THEN
      v_left := v_left + e.amount;
    END IF;
    v_left := least(greatest(0, v_left), e.balance_after);
  END LOOP;
  RETURN greatest(0, v_left - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.patient_id = v_patient AND r.kind = 'balance'
                                           AND r.by_paylater AND r.state IN ('requested','approved')), 0));
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_execution_line(p_tenant uuid, p_execution uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT l.id FROM public.treatment_executions e
   -- OFFSET 0: the bills of the visit that paid it, then the lines of each of them, then the question about each line
   CROSS JOIN LATERAL (SELECT x.id, x.issued_at FROM public.invoices x WHERE x.tenant_id = e.tenant_id AND x.visit_id = coalesce(e.bill_visit_id, e.visit_id) AND x.state = 'issued' AND NOT x.consultation OFFSET 0) i
   CROSS JOIN LATERAL (SELECT x.id, x.plan_item_id, x.item_id, x.substitution_id FROM public.invoice_lines x WHERE x.tenant_id = e.tenant_id AND x.invoice_id = i.id OFFSET 0) l
   WHERE e.tenant_id = p_tenant AND e.id = p_execution AND l.substitution_id IS NULL
     AND (l.plan_item_id = coalesce(e.unit_item_id, e.plan_item_id) OR l.plan_item_id IS NULL AND e.unit_item_id IS NULL AND l.item_id = coalesce(e.unit_service_id, public.package_plan_service(e.tenant_id, e.plan_item_id))
                                             AND NOT public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id))
   ORDER BY (l.plan_item_id IS NOT NULL) DESC, i.issued_at, l.id LIMIT 1
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_line_executions(p_tenant uuid, p_line uuid)
 RETURNS TABLE(execution_id uuid, qty numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT e.id, CASE WHEN l.plan_item_id IS NOT NULL THEN l.quantity ELSE t.qty END::numeric
    FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
    CROSS JOIN LATERAL (SELECT x.* FROM public.treatment_executions x WHERE x.tenant_id = i.tenant_id AND coalesce(x.bill_visit_id, x.visit_id) = i.visit_id AND x.state = 'finished' AND x.counted OFFSET 0) e -- OFFSET 0: the treatments this bill paid first, then the two questions about each
    JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
   WHERE l.tenant_id = p_tenant AND l.id = p_line AND NOT i.consultation AND public.commission_execution_line(e.tenant_id, e.id) = l.id
     AND NOT public.package_execution_covered(e.tenant_id, e.id)
   ORDER BY e.id
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_line_moved_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_cause text;
  v_new boolean := public.commission_line_earns(NEW.tenant_id, NEW.id);
BEGIN
  IF NEW.moved_to_balance > OLD.moved_to_balance OR v_new AND NEW.cancelled_amount <> OLD.cancelled_amount THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
    -- 0255: a package being closed cancels its unpaid rest first; its commission is read once, when the package itself is closed
    IF v_new AND EXISTS (SELECT 1 FROM public.packages p JOIN public.package_sessions s ON s.tenant_id = p.tenant_id AND s.package_id = p.id AND s.state = 'closed'
                          WHERE p.tenant_id = NEW.tenant_id AND p.invoice_line_id = NEW.id AND p.state = 'active') THEN
      RETURN NULL;
    END IF;
    -- the cause (review r1 P3-1): interrupted_to_balance updates the line before it posts the from_interrupted_treatment entry, so an
    -- unmoved medical/clinic stop on the line's visit marks the move as interrupted; a refund (any other move) stays 'refund' 
    v_cause := CASE WHEN NEW.substitution_id IS NULL AND EXISTS (
                      SELECT 1 FROM public.invoices i JOIN public.treatment_executions e ON e.tenant_id = i.tenant_id AND coalesce(e.bill_visit_id, e.visit_id) = i.visit_id
                       WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id AND e.state = 'finished' AND e.outcome IN ('medical_stop','clinic_stop')
                         AND NOT public.package_execution_covered(e.tenant_id, e.id)
                         AND NOT EXISTS (SELECT 1 FROM public.balance_entries b WHERE b.tenant_id = e.tenant_id AND b.source_kind = 'treatment_execution' AND b.source_id = e.id)
                         AND NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = NEW.tenant_id AND r.invoice_line_id = NEW.id AND r.state IN ('requested','approved')))
                    THEN 'interrupted' ELSE 'refund' END;
    PERFORM public.commission_line_moved(NEW.tenant_id, NEW.id, NEW.moved_to_balance - NEW.vat_reversed_amount, v_cause, 'invoice_line',
                                         public.uuid_generate_v7());
    IF NOT v_new THEN
      PERFORM public.commission_line_performers_reverse(NEW.tenant_id, NEW.id, v_cause, 'invoice_line', NEW.id);
    END IF;
  END IF;
  RETURN NULL;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.target_closing_value(p_tenant uuid, p_staff uuid, p_from timestamp with time zone, p_to timestamp with time zone, p_branch uuid DEFAULT NULL::uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH hit AS MATERIALIZED ( -- 0187: the lines with a flow in the window; every other line's net is 0
    SELECT a.invoice_line_id AS id FROM public.payment_allocations a
     WHERE a.tenant_id = p_tenant AND NOT a.is_simulated AND a.created_at >= p_from AND a.created_at < p_to AND a.invoice_line_id IS NOT NULL
    UNION SELECT d.applied_line_id FROM public.booking_deposits d
     WHERE d.tenant_id = p_tenant AND d.state = 'applied' AND d.decided_at >= p_from AND d.decided_at < p_to
    UNION SELECT rl.invoice_line_id FROM public.payment_allocations a JOIN public.receivable_lines rl ON rl.tenant_id = a.tenant_id AND rl.receivable_id = a.receivable_id
     WHERE a.tenant_id = p_tenant AND NOT a.is_simulated AND a.created_at >= p_from AND a.created_at < p_to
    UNION SELECT r.invoice_line_id FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND r.paid_at >= p_from AND r.paid_at < p_to
    UNION SELECT l.id FROM public.balance_entries b JOIN public.treatment_executions e ON e.tenant_id = b.tenant_id AND e.id = b.source_id
      JOIN public.invoices i ON i.tenant_id = e.tenant_id AND i.visit_id = coalesce(e.bill_visit_id, e.visit_id) JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
     WHERE b.tenant_id = p_tenant AND b.kind = 'from_interrupted_treatment' AND b.source_kind = 'treatment_execution' AND b.created_at >= p_from AND b.created_at < p_to
    UNION SELECT pk.invoice_line_id FROM public.package_substitutions ps JOIN public.packages pk ON pk.tenant_id = ps.tenant_id AND pk.id = ps.package_id
     WHERE ps.tenant_id = p_tenant AND ps.state = 'approved' AND ps.decided_at >= p_from AND ps.decided_at < p_to
    UNION SELECT pk.invoice_line_id FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.closed_at >= p_from AND pk.closed_at < p_to
    UNION SELECT pk.invoice_line_id FROM public.package_session_reversals r JOIN public.packages pk ON pk.tenant_id = r.tenant_id AND pk.id = r.package_id -- 0225
     WHERE r.tenant_id = p_tenant AND r.balance_entry_id IS NOT NULL AND r.decided_at >= p_from AND r.decided_at < p_to AND pk.invoice_line_id IS NOT NULL
  ), lines AS (
    SELECT l.* FROM hit JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = hit.id JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
     WHERE i.tenant_id = p_tenant AND i.state = 'issued' AND NOT i.counter AND NOT i.consultation
       AND (p_branch IS NULL OR i.sold_branch_id = p_branch)
       -- 0187: judged once per catalog version; and a staff member without an attributed sale reads no line
       AND l.catalog_version_id IN (SELECT cv.id FROM public.catalog_versions cv WHERE cv.tenant_id = p_tenant AND 'closing_bc' = ANY (public.commission_item_scopes(cv.tenant_id, cv.id)))
       AND EXISTS (SELECT 1 FROM public.commission_sale_attributions sa WHERE sa.tenant_id = p_tenant AND sa.state = 'active' AND sa.closing_bc_staff_id = p_staff)
       AND EXISTS (SELECT 1 FROM public.commission_sale_attributions sa WHERE sa.tenant_id = i.tenant_id AND sa.invoice_id = i.id AND sa.state = 'active'
                     AND sa.closing_bc_staff_id = p_staff)
       AND NOT EXISTS (SELECT 1 FROM public.receivable_lines rl JOIN public.write_offs w ON w.tenant_id = rl.tenant_id AND w.receivable_id = rl.receivable_id
                        WHERE rl.tenant_id = l.tenant_id AND rl.invoice_line_id = l.id)
  ), flows AS (
    -- inflows: allocations (not simulated), applied deposits, the receivable share collected in the window
    SELECT (SELECT coalesce(sum(a.amount - a.vat_portion), 0) FROM public.payment_allocations a
             WHERE a.tenant_id = l.tenant_id AND a.invoice_line_id = l.id AND NOT a.is_simulated AND a.created_at >= p_from AND a.created_at < p_to)
         + (SELECT coalesce(sum(d.amount - d.vat_amount), 0) FROM public.booking_deposits d
             WHERE d.tenant_id = l.tenant_id AND d.applied_line_id = l.id AND d.state = 'applied' AND d.decided_at >= p_from AND d.decided_at < p_to)
         + coalesce((SELECT sum(public.target_net(public.target_collected_share(rl.tenant_id, rl.receivable_id, rl.invoice_line_id, p_to)
                                                 - public.target_collected_share(rl.tenant_id, rl.receivable_id, rl.invoice_line_id, p_from), l))
                       FROM public.receivable_lines rl WHERE rl.tenant_id = l.tenant_id AND rl.invoice_line_id = l.id), 0)
         -- reductions: paid refunds; interrupted moves of an execution matched to this line; cheaper substitutions; package closes
         - (SELECT coalesce(sum(r.amount - r.vat_reversed), 0) FROM public.refunds r
             WHERE r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id AND r.state = 'paid' AND r.paid_at >= p_from AND r.paid_at < p_to)
         - coalesce((SELECT sum(public.target_net(b.amount, l)) FROM public.balance_entries b
                       JOIN public.treatment_executions e ON e.tenant_id = b.tenant_id AND e.id = b.source_id
                       JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                      WHERE b.tenant_id = l.tenant_id AND b.kind = 'from_interrupted_treatment' AND b.source_kind = 'treatment_execution'
                        AND b.created_at >= p_from AND b.created_at < p_to AND coalesce(e.bill_visit_id, e.visit_id) = i.visit_id AND l.substitution_id IS NULL
                        AND public.commission_execution_line(e.tenant_id, e.id) = l.id), 0)
         - coalesce((SELECT sum(public.target_net(-ps.difference, l)) FROM public.package_substitutions ps JOIN public.packages pk ON pk.tenant_id = ps.tenant_id AND pk.id = ps.package_id
                      WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id AND ps.state = 'approved' AND ps.difference < 0
                        AND ps.decided_at >= p_from AND ps.decided_at < p_to), 0)
         - coalesce((SELECT sum(public.target_net(greatest(0, public.package_paid(pk)
                                   - (SELECT coalesce(sum(s.allocated_value), 0) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id
                                        AND (s.state = 'redeemed' OR s.state = 'reversed' AND s.reversed_at >= pk.closed_at))), l)) -- 0225: as it was at the close
                       FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id AND pk.state IN ('expired','cancelled')
                        AND pk.closed_at >= p_from AND pk.closed_at < p_to), 0)
         -- 0225: a session of a closed package corrected in the window: its value went to the balance
         - coalesce((SELECT sum(public.target_net(r.amount, l)) FROM public.package_session_reversals r JOIN public.packages pk ON pk.tenant_id = r.tenant_id AND pk.id = r.package_id
                      WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id AND r.balance_entry_id IS NOT NULL AND r.decided_at >= p_from AND r.decided_at < p_to), 0) AS net
      FROM lines l
  )
  SELECT greatest(0, coalesce(sum(net), 0))::bigint FROM flows
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_rule_treatment_finished(p_tenant uuid, p_execution uuid, p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  e public.treatment_executions;
  l record;
  d record;
  v_net bigint := 0;
  v_lines jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.id = p_execution;
  IF e.id IS NULL OR e.state <> 'finished' OR NOT e.counted THEN
    RETURN NULL;
  END IF;
  IF public.package_execution_covered(p_tenant, e.id) THEN
    -- A package session's performance is SessionRedeemed's. Scenario 12a's dearer substitution (fixture S12a-J3, PENDING A-02 — the split is
    -- the fixture's draft proposal): the difference line paid up to the delivery moves from paid-not-delivered to revenue here, so the
    -- session value plus the difference is recognised once. Draft only (G-PENDING).
    -- 0207: less what was refunded of that line up to the delivery, net of the VAT each refund reversed (as subledger_movements reads the
    -- redemption, and line_group_state an ordinary line). A later refund is not part of this delivery.
    -- 0211: the money sits at the branch that billed the difference; performed elsewhere, it crosses through clearing, as SessionRedeemed does.
    FOR d IN SELECT il.branch_id, sum(p.net - f.net)::bigint AS net
               FROM public.package_sessions s
               JOIN public.package_substitutions u ON u.tenant_id = s.tenant_id AND u.session_id = s.id
               JOIN public.invoice_lines il ON il.tenant_id = u.tenant_id AND il.substitution_id = u.id
              CROSS JOIN LATERAL (SELECT coalesce(sum(a.amount - a.vat_portion), 0) AS net FROM public.payment_allocations a
                                   WHERE a.tenant_id = il.tenant_id AND a.invoice_line_id = il.id AND NOT a.is_simulated AND a.created_at <= e.finished_at) p
              CROSS JOIN LATERAL (SELECT coalesce(sum(r.amount - r.vat_reversed), 0) AS net FROM public.refunds r
                                   WHERE r.tenant_id = il.tenant_id AND r.invoice_line_id = il.id AND r.state = 'paid' AND r.paid_at <= e.finished_at) f
              WHERE s.tenant_id = p_tenant AND s.reserved_execution_id = e.id AND s.state = 'redeemed'
              GROUP BY il.branch_id HAVING sum(p.net - f.net) <> 0 ORDER BY il.branch_id LOOP
      v_net := v_net + d.net;
      -- below zero only by the rupiah that VAT rounding of part refunds leaves payable
      v_lines := v_lines || public.jl('liability_paid_not_delivered', d.branch_id, greatest(d.net, 0), greatest(-d.net, 0));
      IF d.branch_id <> e.branch_id THEN
        v_lines := v_lines || public.jl('inter_branch_clearing', d.branch_id, greatest(-d.net, 0), greatest(d.net, 0))
                           || public.jl('inter_branch_clearing', e.branch_id, greatest(d.net, 0), greatest(-d.net, 0));
      END IF;
    END LOOP;
    RETURN public.ledger_post(p_tenant, 'auto', 'treatment_finished:' || e.id, 'TreatmentFinished', 'treatment_execution', e.id, p_event,
      public.tax_local_date(p_tenant, e.finished_at, e.branch_id),
      v_lines || public.jl('revenue_treatment', e.branch_id, greatest(-v_net, 0), greatest(v_net, 0)),
      'PENDING A-02 (12a difference line, draft)', NULL, NULL);
  END IF;
  SELECT o.id, o.item_id, o.line_total, o.vat_amount, o.quantity, t.qty INTO l
    FROM public.plan_items t CROSS JOIN LATERAL (
      SELECT il.* FROM public.invoice_lines il JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id
       WHERE il.tenant_id = p_tenant AND i.visit_id = coalesce(e.bill_visit_id, e.visit_id) AND i.state = 'issued' AND il.substitution_id IS NULL AND NOT i.consultation
         AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = il.tenant_id AND pk.invoice_line_id = il.id)
         AND (il.plan_item_id = coalesce(e.unit_item_id, e.plan_item_id) OR il.plan_item_id IS NULL AND e.unit_item_id IS NULL AND il.item_id = coalesce(e.unit_service_id, public.package_plan_service(e.tenant_id, e.plan_item_id))
                                                 AND NOT public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id))
       ORDER BY (il.plan_item_id IS NOT NULL) DESC, il.created_at, il.id LIMIT 1) o
   WHERE t.tenant_id = p_tenant AND t.id = e.plan_item_id;
  IF l.id IS NULL THEN
    -- not final yet: an addition performed before its line is issued (a visit cannot close with an unbilled performed addition, PR-15); a
    -- line whose manual discount waits for its decision waits in ledger_rule_treatment_line. Woken by InvoiceIssued / ApprovalDecided.
    RETURN NULL;
  END IF;
  RETURN public.ledger_rule_treatment_line(p_tenant, e.id, l.id, p_event);
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_rule_treatment_line(p_tenant uuid, p_execution uuid, p_line uuid, p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  e public.treatment_executions;
  l public.invoice_lines;
  v_qty numeric;
  v_net bigint;
  v_vat bigint;
  v_lines jsonb;
BEGIN
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.id = p_execution;
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = p_line;
  IF e.id IS NULL OR l.id IS NULL OR e.state <> 'finished' OR NOT e.counted OR public.discount_pending(p_tenant, l.id) THEN
    RETURN NULL;
  END IF;
  v_qty := (SELECT t.qty FROM public.plan_items t WHERE t.tenant_id = p_tenant AND t.id = e.plan_item_id);
  v_net := (SELECT s.net FROM public.line_group_state(p_tenant, l.id, e.id, v_qty, e.finished_at) s);
  v_vat := coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.object_kind = 'line' AND v.object_id = l.id
                       AND v.cause = 'line_delivery' AND v.source_id = e.id), 0);
  v_lines := jsonb_build_array(public.jl('liability_paid_not_delivered', l.branch_id, v_net + v_vat, 0),
                               public.jl(public.ledger_revenue(p_tenant, l.item_id, false), e.branch_id, 0, v_net),
                               public.jl('vat_payable', l.branch_id, 0, v_vat));
  IF l.branch_id <> e.branch_id THEN -- 0622: paid at another branch, on an earlier visit: the money sits there and crosses through clearing, as SessionRedeemed (0211)
    v_lines := v_lines || public.jl('inter_branch_clearing', l.branch_id, 0, v_net) || public.jl('inter_branch_clearing', e.branch_id, v_net, 0);
  END IF;
  RETURN public.ledger_post(p_tenant, 'auto', 'treatment_finished:' || e.id || ':' || l.id, 'TreatmentFinished', 'treatment_execution', e.id, p_event,
    public.tax_local_date(p_tenant, e.finished_at, e.branch_id),
    v_lines, NULL, NULL, NULL);
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_rule_reversal(p_tenant uuid, p_type text, p_id uuid, p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
       FROM public.invoice_lines l JOIN public.treatment_executions x ON x.tenant_id = l.tenant_id AND coalesce(x.bill_visit_id, x.visit_id) = iv.visit_id
      WHERE l.tenant_id = p_tenant AND l.invoice_id = iv.id AND NOT iv.consultation AND l.substitution_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)
        AND x.state = 'finished' AND x.counted AND x.finished_at <= iv.voided_at AND NOT public.package_execution_covered(p_tenant, x.id)
        AND (l.plan_item_id = coalesce(x.unit_item_id, x.plan_item_id) OR l.plan_item_id IS NULL AND x.unit_item_id IS NULL AND l.item_id = coalesce(x.unit_service_id, public.package_plan_service(x.tenant_id, x.plan_item_id))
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
    PERFORM public.ledger_rule_supplier_credit_note(p_tenant, cn.id, NULL); -- 0256: the note's own entry, then its applications
    v_last := public.ledger_mirror(p_tenant, (SELECT e.id FROM public.journal_entries e WHERE e.tenant_id = p_tenant AND e.posting_key = 'supplier_credit_noted:' || cn.id),
      'supplier_credit_note_reversed:' || cn.id, 'SupplierCreditReversed', 'supplier_credit_note', cn.id, p_event,
      public.tax_local_date(p_tenant, cn.reversed_at, cn.branch_id), 'Nota kredit pemasok dibatalkan');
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
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_rule_balance_moved(p_tenant uuid, p_entry uuid, p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  b public.balance_entries;
  v_src text;
  v_vat bigint := 0;
  v_rev text;
  r public.refunds;
  v_dp public.booking_deposits;
  v_lines jsonb := '[]'::jsonb;
  v_diff bigint := 0;
  v_net bigint;
  dl record;
  -- 0211: the branch of the source account and of the VAT when it is not the balance's, and what crosses through clearing
  v_src_branch uuid;
  v_vat_branch uuid;
  v_cross bigint;
  v_pkg uuid;
BEGIN
  SELECT * INTO b FROM public.balance_entries x WHERE x.tenant_id = p_tenant AND x.id = p_entry;
  -- P19: what the clinic puts back after a wrong merge is its own cost (provisional: the accountant names the account)
  IF b.kind = 'merge_restore' THEN
    RETURN public.ledger_post(p_tenant, 'auto', 'balance_moved:' || b.id, 'BalanceMoved', 'balance_entry', b.id, p_event, public.tax_local_date(p_tenant, b.created_at, b.branch_id),
      jsonb_build_array(public.jl('branch_expense', b.branch_id, b.amount, 0), public.jl('liability_patient_balance', b.branch_id, 0, b.amount)), NULL, NULL, NULL);
  END IF;
  -- P07 (rulebook 8 and 19): a corrected forfeit takes back the income it was booked as, on the day of the correction, never on the old date. Before the day
  -- the VAT stayed payable the whole amount was income, so no VAT line then. Taken back: the same lines turned round.
  IF b.kind IN ('dp_transfer','dp_correction_undo') THEN
    SELECT x.* INTO v_dp FROM public.booking_deposits x WHERE x.tenant_id = p_tenant AND x.id = b.source_id;
    IF v_dp.state = 'forfeited' THEN
      v_vat := CASE WHEN public.tax_local_date(p_tenant, v_dp.decided_at, v_dp.branch_id) >= public.ledger_rule_since('deposit_forfeit_net') THEN v_dp.vat_amount ELSE 0 END;
      v_net := abs(b.amount) - v_vat;
      PERFORM public.ledger_rule_balance_crossed(p_tenant, b.id, p_event); -- a correction taken back; nothing for one made
      RETURN public.ledger_post(p_tenant, 'auto', 'balance_moved:' || b.id, 'BalanceMoved', 'balance_entry', b.id, p_event, public.tax_local_date(p_tenant, b.created_at, b.branch_id),
        CASE WHEN b.amount > 0
          THEN jsonb_build_array(public.jl('other_income', b.branch_id, v_net, 0), public.jl('vat_payable', b.branch_id, v_vat, 0), public.jl('liability_patient_balance', b.branch_id, 0, b.amount))
          ELSE jsonb_build_array(public.jl('liability_patient_balance', b.branch_id, -b.amount, 0), public.jl('other_income', b.branch_id, 0, v_net), public.jl('vat_payable', b.branch_id, 0, v_vat)) END,
        'PENDING A-10 / Q-05 (draft)', NULL, NULL);
    END IF;
  END IF;
  IF b.id IS NULL OR b.kind NOT IN ('from_expiry','from_cancel','from_interrupted_treatment','from_substitution','from_refund','dp_transfer') THEN
    RETURN NULL;
  END IF;
  v_src_branch := b.branch_id;
  v_vat_branch := b.branch_id;
  IF b.kind IN ('from_expiry','from_cancel') THEN
    v_src := 'liability_packages';
    v_vat := -coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.source_id = b.source_id
                          AND v.cause IN ('package_close_line','package_close_package')), 0);
    -- The paid difference lines of its unredeemed dearer substitutions were credited to paid-not-delivered (PaymentAllocated, S12a-J2), so
    -- what the close moved of them leaves that account, at the line's branch. What the close moved = everything moved off the line less
    -- its own refunds (a refund posts by itself, before or after the close); the line's reversed VAT is its package_close_line event.
    FOR dl IN SELECT l.branch_id, sum(l.moved_to_balance - f.refunded + e.delta)::bigint AS net
               FROM public.package_substitutions u
               JOIN public.package_sessions s ON s.tenant_id = u.tenant_id AND s.id = u.session_id AND s.state = 'closed'
               JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.substitution_id = u.id
              CROSS JOIN LATERAL (SELECT coalesce(sum(x.amount), 0) AS refunded FROM public.refunds x
                                   WHERE x.tenant_id = l.tenant_id AND x.invoice_line_id = l.id AND x.state = 'paid') f
              CROSS JOIN LATERAL (SELECT coalesce(sum(v.delta), 0) AS delta FROM public.vat_events v
                                   WHERE v.tenant_id = l.tenant_id AND v.object_kind = 'line' AND v.object_id = l.id
                                     AND v.cause = 'package_close_line' AND v.source_id = u.package_id) e
              WHERE u.tenant_id = p_tenant AND u.package_id = b.source_id
              GROUP BY l.branch_id HAVING sum(l.moved_to_balance - f.refunded + e.delta) > 0 ORDER BY l.branch_id LOOP
      v_diff := v_diff + dl.net;
      v_lines := v_lines || public.jl('liability_paid_not_delivered', dl.branch_id, dl.net, 0);
      IF dl.branch_id <> b.branch_id THEN
        -- billed at another branch than the one that sold the package: balanced clearing in the same entry, as SessionRedeemed
        v_lines := v_lines || public.jl('inter_branch_clearing', dl.branch_id, 0, dl.net) || public.jl('inter_branch_clearing', b.branch_id, dl.net, 0);
      END IF;
    END LOOP;
  ELSIF b.kind = 'from_substitution' THEN
    v_src := 'liability_packages';
    v_vat := -coalesce((SELECT sum(v.delta) FROM public.vat_events v JOIN public.package_substitutions u ON u.tenant_id = v.tenant_id AND u.id = b.source_id
                         WHERE v.tenant_id = p_tenant AND v.object_kind = 'package' AND v.object_id = u.package_id AND v.cause = 'package_sync_reversal'
                           AND v.effective_at = u.decided_at), 0);
    -- 0211: the package's money and its VAT sit at the branch that sold it, the balance at the branch that decided the swap
    SELECT pk.id, pk.sold_branch_id, pk.sold_branch_id INTO v_pkg, v_src_branch, v_vat_branch FROM public.package_substitutions u
      JOIN public.packages pk ON pk.tenant_id = u.tenant_id AND pk.id = u.package_id WHERE u.tenant_id = p_tenant AND u.id = b.source_id;
  ELSIF b.kind = 'from_interrupted_treatment' THEN
    v_src := 'liability_paid_not_delivered';
    v_vat := -coalesce((SELECT sum(v.delta) FROM public.vat_events v WHERE v.tenant_id = p_tenant AND v.cause = 'interrupted' AND v.source_id = b.source_id), 0);
  ELSIF b.kind = 'dp_transfer' THEN
    v_src := 'liability_booking_dp';
    v_vat := coalesce((SELECT d.vat_amount FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.id = b.source_id), 0);
  ELSE
    SELECT * INTO r FROM public.refunds x WHERE x.tenant_id = p_tenant AND x.id = b.source_id;
    v_vat := r.vat_reversed;
    IF r.delivered THEN
      v_src := public.ledger_revenue(p_tenant, (SELECT l.item_id FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.id = r.invoice_line_id), false);
      -- 0211: the difference of a package session was earned by the branch that performed it, not by the one that billed it
      v_src_branch := coalesce((SELECT s.redeemed_branch_id FROM public.invoice_lines l
                                  JOIN public.package_substitutions u ON u.tenant_id = l.tenant_id AND u.id = l.substitution_id
                                  JOIN public.package_sessions s ON s.tenant_id = u.tenant_id AND s.id = u.session_id
                                 WHERE l.tenant_id = p_tenant AND l.id = r.invoice_line_id),
                               public.line_worked_branch(p_tenant, r.invoice_line_id, r.paid_at), b.branch_id); -- 0622: so was a treatment given on a later visit
    ELSE
      v_src := 'liability_paid_not_delivered';
    END IF;
  END IF;
  -- Below zero when the close reverses more VAT than the money left in the package itself (a session swapped to a cheaper service keeps its
  -- VAT in the pool until the close): redemptions took more net than payments put in, so package liability is credited back to zero.
  v_net := b.amount - v_vat - v_diff;
  v_cross := CASE WHEN v_src_branch <> b.branch_id THEN v_net ELSE 0 END + CASE WHEN v_vat_branch <> b.branch_id THEN v_vat ELSE 0 END;
  IF v_cross <> 0 THEN
    v_lines := v_lines || public.jl('inter_branch_clearing', v_src_branch, 0, v_cross) || public.jl('inter_branch_clearing', b.branch_id, v_cross, 0);
  END IF;
  IF v_pkg IS NOT NULL THEN -- a swap from before 0211 has its VAT on another instant than its decision
    PERFORM public.ledger_rule_package_vat(p_tenant, v_pkg, p_event);
  END IF;
  RETURN public.ledger_post(p_tenant, 'auto', 'balance_moved:' || b.id, 'BalanceMoved', 'balance_entry', b.id, p_event,
    public.tax_local_date(p_tenant, b.created_at, b.branch_id),
    v_lines || jsonb_build_array(public.jl(v_src, v_src_branch, greatest(v_net, 0), greatest(-v_net, 0)), public.jl('vat_payable', v_vat_branch, v_vat, 0),
                      public.jl('liability_patient_balance', b.branch_id, 0, b.amount)), NULL, NULL, NULL);
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_wake_visit(p_tenant uuid, p_visit uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  x record;
  v_last uuid;
BEGIN
  -- every finished, counted execution the bills of this visit paid (given here or on a later visit): the rule is idempotent per (execution, line), so a re-billed line posts once
  FOR x IN SELECT e.id FROM public.treatment_executions e
            WHERE e.tenant_id = p_tenant AND coalesce(e.bill_visit_id, e.visit_id) = p_visit AND e.state = 'finished' AND e.counted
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
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.ledger_document(p_tenant uuid, p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  k text;
  v uuid;
  n text;
  f record;
BEGIN
  CASE p_kind
    WHEN 'payment_allocation' THEN
      SELECT 'receipt', r.id, r.number INTO k, v, n FROM public.payment_allocations x JOIN public.payments p ON p.tenant_id = x.tenant_id AND p.id = x.payment_id
        JOIN public.receipts r ON r.tenant_id = p.tenant_id AND r.id = p.receipt_id WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'balance_entry' THEN
      SELECT 'receipt', r.id, r.number INTO k, v, n FROM public.balance_entries x JOIN public.payments p ON p.tenant_id = x.tenant_id AND p.id = x.payment_id
        JOIN public.receipts r ON r.tenant_id = p.tenant_id AND r.id = p.receipt_id WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'payment_method_correction' THEN
      SELECT 'receipt', r.id, r.number INTO k, v, n FROM public.payment_method_corrections x JOIN public.receipts r ON r.tenant_id = x.tenant_id AND r.id = x.receipt_id
       WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'booking_deposit' THEN
      SELECT 'receipt', r.id, r.number INTO k, v, n FROM public.booking_deposits x JOIN public.receipts r ON r.tenant_id = x.tenant_id AND r.id = x.receipt_id
       WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'invoice' THEN
      SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.id = p_id;
    WHEN 'invoice_line' THEN
      SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
       WHERE l.tenant_id = p_tenant AND l.id = p_id;
    WHEN 'dispensing' THEN
      SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
       WHERE l.tenant_id = p_tenant AND l.dispensing_id = p_id AND i.state = 'issued' ORDER BY i.issued_at DESC LIMIT 1;
      IF v IS NULL THEN -- a product chosen in the visit is billed by its choice
        SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.selection_item_id = d.selection_item_id
          JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id WHERE d.tenant_id = p_tenant AND d.id = p_id AND i.state = 'issued' ORDER BY i.issued_at DESC LIMIT 1;
      END IF;
      IF v IS NULL THEN
        SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id
          JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id WHERE d.tenant_id = p_tenant AND d.id = p_id;
      END IF;
    WHEN 'treatment_execution' THEN -- the bill of the visit that paid it; a visit with more than one bill names none
      SELECT 'invoice', min(i.id::text)::uuid, min(i.number) INTO k, v, n FROM public.treatment_executions x JOIN public.invoices i ON i.tenant_id = x.tenant_id AND i.visit_id = coalesce(x.bill_visit_id, x.visit_id) AND i.state = 'issued'
       WHERE x.tenant_id = p_tenant AND x.id = p_id HAVING count(*) = 1;
    WHEN 'material_consumption' THEN -- the bill of the visit the materials went to, by the same rule
      SELECT 'invoice', min(i.id::text)::uuid, min(i.number) INTO k, v, n FROM public.material_consumptions x JOIN public.material_requests q ON q.tenant_id = x.tenant_id AND q.id = x.request_id
        JOIN public.invoices i ON i.tenant_id = q.tenant_id AND i.visit_id = q.visit_id AND i.state = 'issued' WHERE x.tenant_id = p_tenant AND x.id = p_id HAVING count(*) = 1;
    WHEN 'commission_entitlement', 'commission_adjustment' THEN -- what the commission was earned on
      SELECT CASE q.fact_kind WHEN 'allocation' THEN 'payment_allocation' WHEN 'collection' THEN 'payment_allocation' WHEN 'execution' THEN 'treatment_execution'
                              WHEN 'session' THEN 'package_session' WHEN 'deposit' THEN 'booking_deposit' ELSE q.fact_kind END AS kind, q.fact_id INTO f
        FROM (SELECT x.fact_kind, x.fact_id FROM public.commission_entitlements x WHERE p_kind = 'commission_entitlement' AND x.tenant_id = p_tenant AND x.id = p_id
              UNION ALL SELECT x.fact_kind, x.fact_id FROM public.commission_adjustments x WHERE p_kind = 'commission_adjustment' AND x.tenant_id = p_tenant AND x.id = p_id) q;
      RETURN CASE WHEN f.kind IN ('payment_allocation','treatment_execution','package_session','booking_deposit','invoice_line','package','refund','write_off') THEN public.ledger_document(p_tenant, f.kind, f.fact_id) END;
    WHEN 'package' THEN
      SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.packages x JOIN public.invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'package_session' THEN
      SELECT 'invoice', i.id, i.number INTO k, v, n FROM public.package_sessions s JOIN public.packages x ON x.tenant_id = s.tenant_id AND x.id = s.package_id
        JOIN public.invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id WHERE s.tenant_id = p_tenant AND s.id = p_id;
    WHEN 'refund' THEN
      SELECT 'refund', x.id INTO k, v FROM public.refunds x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'receivable' THEN
      SELECT 'receivable', x.id INTO k, v FROM public.receivables x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'write_off' THEN
      SELECT 'receivable', x.receivable_id INTO k, v FROM public.write_offs x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'expense' THEN
      SELECT 'expense', x.id INTO k, v FROM public.expenses x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'goods_receipt' THEN
      SELECT 'goods_receipt', x.id, x.delivery_note INTO k, v, n FROM public.goods_receipts x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'supplier_invoice' THEN
      SELECT 'supplier_invoice', x.id, x.number INTO k, v, n FROM public.supplier_invoices x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'supplier_payment_allocation' THEN
      SELECT 'supplier_invoice', i.id, i.number INTO k, v, n FROM public.supplier_payment_allocations x JOIN public.supplier_invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id
       WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'supplier_credit_application' THEN
      SELECT 'supplier_invoice', i.id, i.number INTO k, v, n FROM public.supplier_credit_applications x JOIN public.supplier_invoices i ON i.tenant_id = x.tenant_id AND i.id = x.invoice_id
       WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'vat_input_credit' THEN
      SELECT 'supplier_invoice', i.id, i.number INTO k, v, n FROM public.vat_input_credits x JOIN public.supplier_invoices i ON i.tenant_id = x.tenant_id AND i.id = x.supplier_invoice_id
       WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'depot_transfer' THEN
      SELECT 'transfer', x.id INTO k, v FROM public.depot_transfers x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'transfer_decision' THEN
      SELECT 'transfer', x.transfer_id INTO k, v FROM public.depot_transfer_decisions x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'transfer_loss_move' THEN
      SELECT 'transfer', x.transfer_id INTO k, v FROM public.depot_transfer_loss_moves x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'stock_count' THEN
      SELECT 'stock_count', x.id INTO k, v FROM public.stock_counts x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'payout_batch' THEN
      SELECT 'payout_batch', x.id, x.period_key INTO k, v, n FROM public.payout_batches x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'cash_shift_count' THEN
      SELECT 'shift', x.shift_id INTO k, v FROM public.cash_shift_counts x WHERE x.tenant_id = p_tenant AND x.id = p_id;
    WHEN 'cash_move' THEN
      SELECT 'shift', x.shift_id, x.reference INTO k, v, n FROM public.cash_moves x WHERE x.tenant_id = p_tenant AND x.id = p_id;
      IF v IS NULL THEN -- to or from the bank or petty cash: the number of its slip
        RETURN CASE WHEN btrim(n) <> '' THEN jsonb_build_object('kind', 'cash_move', 'id', NULL, 'number', btrim(n)) END;
      END IF;
      n := NULL;
    WHEN 'gateway_settlement' THEN -- no page of its own: the reference at the bank, to find it in the bank statement (reference_no only counts attempts)
      SELECT 'settlement', NULL, x.reference INTO k, v, n FROM public.gateway_settlements x WHERE x.tenant_id = p_tenant AND x.id = p_id;
      RETURN CASE WHEN n IS NOT NULL THEN jsonb_build_object('kind', k, 'id', NULL, 'number', n) END;
    ELSE NULL;
  END CASE;
  RETURN CASE WHEN v IS NOT NULL THEN jsonb_build_object('kind', k, 'id', v, 'number', NULLIF(btrim(n), '')) END;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.subledger_performance(p_tenant uuid, p_from timestamp with time zone DEFAULT '-infinity'::timestamp with time zone, p_to timestamp with time zone DEFAULT 'infinity'::timestamp with time zone)
 RETURNS TABLE(at timestamp with time zone, branch_id uuid, amount bigint, source_kind text, source_id uuid, line_id uuid)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
#variable_conflict use_column
BEGIN
RETURN QUERY
WITH rf AS MATERIALIZED (SELECT DISTINCT unnest(public.line_group(p_tenant, r.invoice_line_id)) AS line_id FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND NOT r.delivered
  UNION SELECT d.invoice_line_id FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.part > 1 AND d.invoice_line_id IS NOT NULL -- 0266: parts
  UNION SELECT unnest(m.ids) FROM (SELECT array_agg(l.id) AS ids FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id -- 0357: one service, different prices
     WHERE i.tenant_id = p_tenant AND i.state = 'issued' AND NOT i.consultation AND i.visit_id IS NOT NULL
       AND (l.plan_item_id IS NULL AND l.selection_item_id IS NULL AND l.dispensing_id IS NULL AND l.substitution_id IS NULL) IS TRUE -- the lines of this bill, by its key
     GROUP BY i.visit_id, l.item_id
    HAVING count(*) > 1 AND (min((l.line_total - l.vat_amount)::numeric / l.quantity) <> max((l.line_total - l.vat_amount)::numeric / l.quantity) OR min(l.line_total::numeric / l.quantity) <> max(l.line_total::numeric / l.quantity))) m)
SELECT x.finished_at, x.branch_id, -CASE WHEN rf.line_id IS NULL THEN ((x.line_total - x.vat_amount) * x.qty) / x.quantity ELSE (SELECT s.net FROM public.line_group_state(p_tenant, x.line_id, x.id, x.qty, x.finished_at) s) END,
       'treatment_execution', x.id, x.line_id
  FROM (SELECT DISTINCT ON (e.id) e.id, e.branch_id, e.finished_at, t.qty, l.id AS line_id, l.line_total, l.vat_amount, l.quantity
          FROM public.treatment_executions e
          -- from the treatment to its plan item, the bills of its visit and their lines, each by its key
          CROSS JOIN LATERAL (SELECT x.qty, x.request_id, x.catalog_version_id FROM public.plan_items x WHERE x.tenant_id = e.tenant_id AND x.id = e.plan_item_id OFFSET 0) t
          LEFT JOIN public.catalog_versions cv ON cv.tenant_id = p_tenant AND cv.id = t.catalog_version_id
          CROSS JOIN LATERAL (SELECT x.id, x.tenant_id FROM public.invoices x WHERE x.tenant_id = e.tenant_id AND x.visit_id = coalesce(e.bill_visit_id, e.visit_id) AND x.state = 'issued' AND NOT x.consultation OFFSET 0) i
          JOIN LATERAL (SELECT x.* FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND x.substitution_id IS NULL OFFSET 0) l ON true
           AND (l.plan_item_id = coalesce(e.unit_item_id, e.plan_item_id) OR l.plan_item_id IS NULL AND e.unit_item_id IS NULL AND l.item_id = coalesce(e.unit_service_id, cv.item_id)
                                                   AND NOT (t.request_id IS NOT NULL AND public.addition_of_visit(e.tenant_id, e.visit_id, e.plan_item_id)))
         WHERE e.tenant_id = p_tenant AND e.state = 'finished' AND e.counted AND e.finished_at >= p_from AND e.finished_at <= p_to AND (e.finished_at < p_to OR p_to = 'infinity')
           AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)
           AND NOT EXISTS (SELECT 1 FROM public.visit_free_items f WHERE f.tenant_id = e.tenant_id AND f.visit_id = e.visit_id AND f.plan_item_id = e.plan_item_id AND f.withdrawn_at IS NULL OFFSET 0) -- P06: linked care delivers no line
           -- package_execution_covered (0091), as two joins: the function's OR over an array reads every session per execution
           AND NOT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = e.tenant_id AND s.reserved_execution_id = e.id)
           AND NOT EXISTS (SELECT 1 FROM (SELECT unnest(s.returned_execution_ids) AS id FROM public.package_sessions s
                                           WHERE s.tenant_id = p_tenant AND cardinality(s.returned_execution_ids) > 0) r WHERE r.id = e.id)
         ORDER BY e.id, (l.plan_item_id IS NOT NULL) DESC, l.created_at, l.id) x
  LEFT JOIN rf ON rf.line_id = x.line_id
UNION ALL
SELECT x.handed_at, x.branch_id, -CASE WHEN rf.line_id IS NULL THEN floor(((x.line_total - x.vat_amount) * x.quantity) / x.line_qty)::bigint ELSE (SELECT s.net FROM public.line_group_state(p_tenant, x.line_id, x.id, x.quantity, x.handed_at) s) END,
       'dispensing', x.id, x.line_id
  FROM (SELECT d.id, d.branch_id, d.handed_at, d.quantity, l.id AS line_id, l.line_total, l.vat_amount, l.quantity AS line_qty
          FROM public.dispensings d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id
         WHERE d.tenant_id = p_tenant AND d.state = 'handed' AND d.handed_at >= p_from AND d.handed_at <= p_to AND (d.handed_at < p_to OR p_to = 'infinity')
        UNION ALL
        (SELECT DISTINCT ON (d.id) d.id, d.branch_id, d.handed_at, CASE WHEN l.dispensing_id = d.id THEN ceil(d.quantity) ELSE d.quantity END, l.id, l.line_total, l.vat_amount, l.quantity
           FROM public.dispensings d
           JOIN LATERAL (SELECT k.catalog_item_id FROM public.stock_items k WHERE k.tenant_id = d.tenant_id AND k.id = d.stock_item_id OFFSET 0) si ON true
           CROSS JOIN LATERAL (SELECT x.id, x.tenant_id FROM public.invoices x WHERE x.tenant_id = d.tenant_id AND x.visit_id = d.visit_id AND x.state = 'issued' OFFSET 0) i
           JOIN LATERAL (SELECT x.* FROM public.invoice_lines x WHERE x.tenant_id = i.tenant_id AND x.invoice_id = i.id AND (x.plan_item_id IS NULL) IS TRUE AND x.substitution_id IS NULL OFFSET 0) l ON l.item_id = si.catalog_item_id
            AND (l.dispensing_id IS NULL OR l.dispensing_id = d.id) -- IS TRUE: the lines of this bill, not every line without a plan item
            AND (coalesce(l.dispensing_id = d.id OR l.selection_item_id = d.selection_item_id, false) -- 0253: a paid rest hangs on the same line
                 OR NOT EXISTS (SELECT 1 FROM public.dispensings od WHERE od.tenant_id = l.tenant_id AND od.invoice_line_id = l.id))
          WHERE d.tenant_id = p_tenant AND d.state = 'handed' AND d.invoice_line_id IS NULL AND d.handed_at >= p_from AND d.handed_at <= p_to AND (d.handed_at < p_to OR p_to = 'infinity')
            AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)
            AND NOT EXISTS (SELECT 1 FROM public.dispensing_releases dr WHERE dr.tenant_id = d.tenant_id AND dr.dispensing_id = d.id AND dr.kind = 'complaint' OFFSET 0)
          ORDER BY d.id, (l.dispensing_id IS NOT NULL AND (l.line_total = 0 OR l.cancelled_amount + l.moved_to_balance < l.line_total)) DESC, (l.dispensing_id IS NOT NULL) DESC, (l.selection_item_id = d.selection_item_id) DESC NULLS LAST, (l.selection_item_id IS NULL) DESC, l.created_at, l.id)) x
  LEFT JOIN rf ON rf.line_id = x.line_id
UNION ALL
SELECT c.at, f.branch_id, -(l.line_total - l.vat_amount), 'consultation_fee', f.id, l.id
  FROM public.consultation_fees f JOIN public.invoice_lines l ON l.tenant_id = f.tenant_id AND l.id = f.fee_line_id
 CROSS JOIN LATERAL (SELECT CASE WHEN f.state = 'recharged' THEN f.recharged_at ELSE f.decided_at END AS at) c
 WHERE f.tenant_id = p_tenant AND f.state IN ('charged','recharged') AND c.at >= p_from AND (c.at < p_to OR p_to = 'infinity');
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.subledger_movements(p_tenant uuid, p_ledgers text[] DEFAULT NULL::text[])
 RETURNS TABLE(ledger text, term text, day date, at timestamp with time zone, branch_id uuid, dim text, amount bigint, source_kind text, source_id uuid, object_kind text, object_id uuid, incomplete boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
#variable_conflict use_column
DECLARE
  -- which ledgers to read: a constant to the plan (force_custom_plan), so an arm that is not asked for is not planned or run
  g_cash boolean := p_ledgers IS NULL OR p_ledgers && ARRAY['cash_bank','gateway_clearing'];
  g_pnd boolean := p_ledgers IS NULL OR 'paid_not_delivered' = ANY (p_ledgers);
  g_rcv boolean := p_ledgers IS NULL OR 'receivables' = ANY (p_ledgers);
  g_bal boolean := p_ledgers IS NULL OR 'patient_balance' = ANY (p_ledgers);
  g_pkg boolean := p_ledgers IS NULL OR 'package_liability' = ANY (p_ledgers);
  g_ib boolean := p_ledgers IS NULL OR 'inter_branch' = ANY (p_ledgers);
  g_dp boolean := p_ledgers IS NULL OR 'booking_dp' = ANY (p_ledgers);
  g_com boolean := p_ledgers IS NULL OR 'commission_payable' = ANY (p_ledgers);
  g_vat boolean := p_ledgers IS NULL OR 'vat' = ANY (p_ledgers);
  -- P11: two ledgers since that rule; the comparison with the bodies before it runs without the day (tests/accounting/ledger-rewrite.ts)
  v_split boolean := public.ledger_rule_since('commission_split') IS NOT NULL;
  -- P13: cash that is not patient money is petty cash from this day; NULL (the comparison above) = never
  v_drawer date := public.ledger_rule_since('cash_drawer');
  g_debt boolean := v_split AND (p_ledgers IS NULL OR 'staff_receivable' = ANY (p_ledgers));
BEGIN
RETURN QUERY
WITH
cut AS (SELECT coalesce((SELECT c.cutover_at FROM public.vat_cutovers c WHERE c.tenant_id = p_tenant), '-infinity'::timestamptz) AS at),
pkl AS NOT MATERIALIZED (SELECT pk.*, coalesce(i.is_pkp_at_issue, false) AS is_pkp_at_issue FROM public.packages pk LEFT JOIN public.invoices i ON i.tenant_id = pk.tenant_id AND i.id = pk.invoice_id WHERE pk.tenant_id = p_tenant),
own AS NOT MATERIALIZED (
  SELECT l.id AS line_id, l.branch_id, l.line_total, l.vat_amount, l.quantity, l.item_id, l.plan_item_id, l.substitution_id, l.invoice_id,
         coalesce(p1.id, p2.id) AS package_id, p1.id IS NOT NULL AS package_line, u.session_id AS diff_session, l.created_at
    FROM public.invoice_lines l
    LEFT JOIN pkl p1 ON p1.invoice_line_id = l.id
    LEFT JOIN public.package_substitutions u ON u.tenant_id = l.tenant_id AND u.id = l.substitution_id
    LEFT JOIN pkl p2 ON p2.id = u.package_id
   WHERE l.tenant_id = p_tenant),
-- pkl, own and alloc are read through the keys of their tables, never scanned once per row of something else
dl AS MATERIALIZED (
  SELECT l.id AS line_id, l.branch_id, l.line_total, l.vat_amount, l.quantity, l.item_id, l.plan_item_id, l.substitution_id, l.invoice_id,
         coalesce(p1.id, u.package_id) AS package_id, p1.id IS NOT NULL AS package_line, u.session_id AS diff_session, l.created_at
    FROM (SELECT x.* FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.substitution_id IS NOT NULL OFFSET 0) l
   CROSS JOIN LATERAL (SELECT x.package_id, x.session_id FROM public.package_substitutions x WHERE x.tenant_id = p_tenant AND x.id = l.substitution_id OFFSET 0) u
    LEFT JOIN LATERAL (SELECT x.id FROM public.packages x WHERE x.tenant_id = p_tenant AND x.invoice_line_id = l.id OFFSET 0) p1 ON true),
alloc AS NOT MATERIALIZED (SELECT a.* FROM public.payment_allocations a WHERE a.tenant_id = p_tenant AND NOT a.is_simulated),
ao AS MATERIALIZED (
  SELECT a.id, a.created_at, a.branch_id, a.amount, a.vat_portion, a.booking_deposit_id, l.id AS line_id, coalesce(p1.id, u.package_id) AS package_id, p1.id IS NOT NULL AS package_line
    FROM alloc a
    LEFT JOIN LATERAL (SELECT x.id, x.substitution_id FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = a.invoice_line_id OFFSET 0) l ON true
    LEFT JOIN LATERAL (SELECT x.id FROM public.packages x WHERE x.tenant_id = p_tenant AND x.invoice_line_id = l.id OFFSET 0) p1 ON true
    LEFT JOIN LATERAL (SELECT x.package_id FROM public.package_substitutions x WHERE x.tenant_id = p_tenant AND x.id = l.substitution_id OFFSET 0) u ON l.substitution_id IS NOT NULL),
ev AS (SELECT e.* FROM public.vat_events e WHERE e.tenant_id = p_tenant AND e.effective_at >= (SELECT at FROM cut)),
res AS (SELECT o.object_kind, o.object_id FROM public.vat_cutover_openings o WHERE o.tenant_id = p_tenant),
intr AS (
  SELECT b.id AS entry_id, b.source_id AS execution_id, b.created_at, b.branch_id, b.amount, x.line_id, x.line_total,
         CASE WHEN b.created_at >= (SELECT at FROM cut) OR x.line_id IS NULL OR x.line_total = 0 OR x.n_moves <> 1 OR x.dp THEN NULL
              ELSE least(x.rec - x.rev, div(x.rec * b.amount, x.line_total)) END AS vat_rev -- 0235 (HYG-AUDIT-110): cut as the writer cuts (0121)
    FROM public.balance_entries b
    LEFT JOIN LATERAL (
      SELECT o.line_id, o.line_total,
             coalesce((SELECT sum(a.vat_portion) FROM public.payment_allocations a WHERE a.tenant_id = p_tenant AND NOT a.is_simulated AND a.invoice_line_id = o.line_id AND a.created_at <= b.created_at), 0) AS rec,
             coalesce((SELECT sum(r.vat_reversed) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = o.line_id AND r.state = 'paid' AND r.paid_at <= b.created_at), 0) AS rev,
             -- interruptions moved from THIS line before the cutover (the same line resolution for each execution)
             (SELECT count(*) FROM public.invoices i2 JOIN public.treatment_executions e2 ON e2.tenant_id = i2.tenant_id AND coalesce(e2.bill_visit_id, e2.visit_id) = i2.visit_id
                JOIN public.plan_items t2 ON t2.tenant_id = e2.tenant_id AND t2.id = e2.plan_item_id
                JOIN public.balance_entries b2 ON b2.tenant_id = e2.tenant_id AND b2.source_id = e2.id AND (b2.kind = 'from_interrupted_treatment') IS TRUE -- IS TRUE: by its source, not every one
               WHERE i2.tenant_id = p_tenant AND i2.id = o.invoice_id AND b2.created_at < (SELECT at FROM cut)
                 AND (o.plan_item_id = coalesce(e2.unit_item_id, e2.plan_item_id) OR o.plan_item_id IS NULL AND e2.unit_item_id IS NULL AND o.item_id = coalesce(e2.unit_service_id, public.package_plan_service(e2.tenant_id, e2.plan_item_id)))) AS n_moves,
             EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.applied_line_id = o.line_id AND d.state = 'applied'
                       AND d.decided_at < (SELECT at FROM cut)) AS dp
        FROM public.treatment_executions e JOIN public.invoices i ON i.tenant_id = p_tenant AND i.visit_id = coalesce(e.bill_visit_id, e.visit_id) AND i.state = 'issued'
        JOIN LATERAL (SELECT l.id AS line_id, l.line_total, l.invoice_id, l.plan_item_id, l.item_id, l.created_at FROM public.invoice_lines l
                       WHERE l.tenant_id = p_tenant AND l.invoice_id = i.id AND l.substitution_id IS NULL
                         AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)) o ON true
       WHERE e.tenant_id = p_tenant AND e.id = b.source_id
         AND (o.plan_item_id = coalesce(e.unit_item_id, e.plan_item_id) OR o.plan_item_id IS NULL AND e.unit_item_id IS NULL AND o.item_id = coalesce(e.unit_service_id, public.package_plan_service(e.tenant_id, e.plan_item_id)))
       ORDER BY (o.plan_item_id IS NOT NULL) DESC, o.created_at, o.line_id LIMIT 1) x ON true
   WHERE b.tenant_id = p_tenant AND b.kind = 'from_interrupted_treatment'),
vatm AS (
  SELECT CASE WHEN a.booking_deposit_id IS NOT NULL THEN 'dp_vat' ELSE 'payment_vat' END AS term, a.created_at AS at, a.branch_id, a.vat_portion AS amount,
         'payment_allocation'::text AS sk, a.id AS sid,
         CASE WHEN a.booking_deposit_id IS NOT NULL THEN 'deposit' WHEN a.package_line THEN 'package' ELSE 'line' END AS ok,
         coalesce(a.booking_deposit_id, CASE WHEN a.package_line THEN a.package_id ELSE a.line_id END) AS oid, NULL::uuid AS src, NULL::uuid AS dbr
    FROM ao a WHERE a.vat_portion <> 0
  UNION ALL
  SELECT 'dp_reversal', d.decided_at, d.branch_id, -d.vat_amount, 'booking_deposit', d.id, 'deposit', d.id, NULL, NULL
    FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.state IN ('moved_to_balance','refunded') AND d.vat_amount > 0
  UNION ALL
  SELECT CASE WHEN r.delivered THEN 'refund_reversal_delivered' ELSE 'refund_reversal' END, r.paid_at, r.branch_id, -r.vat_reversed, 'refund', r.id, 'line', r.invoice_line_id, NULL, NULL
    FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND r.vat_reversed > 0
  UNION ALL
  SELECT 'interrupted', x.created_at, x.branch_id, -x.vat_rev, 'balance_entry', x.entry_id, 'line', x.line_id, NULL, NULL
    FROM intr x WHERE x.created_at < (SELECT at FROM cut) AND x.vat_rev > 0
  UNION ALL
  -- 0211: the VAT of a session stays at the branch that recognised it (the seller), as in the journal; dbr: the branch whose day an attribution
  -- (the performing one) and the reversal of a swap (the deciding one) fall on
  SELECT e.cause, e.effective_at, CASE WHEN e.object_kind = 'session' THEN coalesce(p.sold_branch_id, e.branch_id) ELSE e.branch_id END, e.delta, 'vat_event', e.id,
         e.object_kind, e.object_id, e.source_id, coalesce(s.redeemed_branch_id, u.branch_id)
    FROM ev e
    LEFT JOIN public.package_sessions s ON e.cause = 'session_attribution' AND s.tenant_id = p_tenant AND s.id = e.source_id
    LEFT JOIN pkl p ON p.id = s.package_id
    LEFT JOIN LATERAL (SELECT x.branch_id FROM public.package_substitutions x WHERE e.cause = 'package_sync_reversal' AND x.tenant_id = p_tenant AND x.package_id = e.object_id
                          AND x.state = 'approved' AND x.difference < 0 AND x.decided_at = e.effective_at OFFSET 0) u ON true
  UNION ALL
  SELECT 'cutover_residue', o.cutover_at, o.branch_id, o.amount, 'vat_cutover_opening', o.id, o.object_kind, o.object_id, NULL, NULL
    FROM public.vat_cutover_openings o WHERE o.tenant_id = p_tenant),
vobj AS (
  SELECT v.*, CASE WHEN v.ok IN ('deposit','session','balance') OR v.term = 'refund_reversal_delivered' THEN NULL
                   WHEN v.ok = 'package' OR o.package_id IS NOT NULL THEN 'package_liability'
                   ELSE 'paid_not_delivered' END AS liab,
         -- 0211: a difference line's component sits with its money, at the branch that billed it (a close reverses its VAT at the seller)
         CASE WHEN v.ok = 'line' AND o.package_id IS NOT NULL THEN o.branch_id ELSE v.branch_id END AS lbr,
         CASE v.ok WHEN 'package' THEN v.oid WHEN 'session' THEN s.package_id WHEN 'line' THEN o.package_id END AS pkg,
         v.at < (SELECT at FROM cut) AND v.sk <> 'vat_cutover_opening' AND r.object_id IS NOT NULL AS inc
    FROM vatm v LEFT JOIN own o ON o.line_id = v.oid
    LEFT JOIN public.package_sessions s ON v.ok = 'session' AND s.tenant_id = p_tenant AND s.id = v.oid
    LEFT JOIN res r ON r.object_kind = v.ok AND r.object_id = v.oid),
be_all_cr AS (SELECT b.* FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.amount > 0),
be AS (SELECT b.*, sum(abs(b.amount)) FILTER (WHERE b.amount > 0) OVER w AS c_hi, sum(abs(b.amount)) FILTER (WHERE b.amount < 0) OVER w AS d_hi
         FROM public.balance_entries b
        WHERE b.tenant_id = p_tenant
          AND b.kind <> 'opening_reversal'
          AND NOT (
            b.kind = 'opening_balance'
            AND EXISTS (
              SELECT 1 FROM public.balance_entries rev
               WHERE rev.tenant_id = b.tenant_id
                 AND rev.account_id = b.account_id
                 AND rev.kind = 'opening_reversal'
                 AND rev.source_kind = 'import_opening_fact'
                 AND rev.source_id = b.source_id
            )
          )
       WINDOW w AS (PARTITION BY b.account_id ORDER BY b.seq ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)),
cr AS (SELECT be.*, be.c_hi - be.amount AS c_lo FROM be WHERE be.amount > 0),
db AS (SELECT be.*, be.d_hi + be.amount AS d_lo FROM be WHERE be.amount < 0),
fifo AS (SELECT db.id AS debit_id, db.kind, db.created_at, cr.branch_id AS origin_branch, cr.id AS credit_id, db.account_id,
                least(cr.c_hi, db.d_hi) - greatest(cr.c_lo, db.d_lo) AS amt
           FROM db JOIN cr ON cr.account_id = db.account_id AND cr.c_lo < db.d_hi AND db.d_lo < cr.c_hi),
-- paid less refunded of each difference line up to its session; the VAT of those lines is summed once and looked up by its key
dvat AS MATERIALIZED (SELECT coalesce(jsonb_object_agg(x.oid, x.moves), '{}'::jsonb) AS by_line
           FROM (SELECT v.oid, jsonb_agg(jsonb_build_array(v.at, v.amount)) AS moves FROM vobj v WHERE v.ok = 'line' AND v.pkg IS NOT NULL GROUP BY v.oid) x),
dv AS (
  SELECT o.diff_session AS session_id, o.branch_id,
         sum(coalesce((SELECT sum(a.amount) FROM alloc a WHERE a.invoice_line_id = o.line_id AND a.created_at <= s.redeemed_at), 0)
             - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = o.line_id AND r.state = 'paid' AND r.paid_at <= s.redeemed_at), 0)
             - coalesce((SELECT sum((v.x ->> 1)::numeric) FROM jsonb_array_elements((SELECT d.by_line FROM dvat d) -> o.line_id::text) v(x) WHERE (v.x ->> 0)::timestamptz <= s.redeemed_at), 0)) AS amount
    FROM dl o CROSS JOIN LATERAL (SELECT x.redeemed_at, x.state FROM public.package_sessions x WHERE x.tenant_id = p_tenant AND x.id = o.diff_session OFFSET 0) s WHERE s.state = 'redeemed' GROUP BY o.diff_session, o.branch_id),
dvs AS MATERIALIZED (SELECT coalesce(jsonb_object_agg(d.session_id || ':' || d.branch_id, d.amount), '{}'::jsonb) AS of FROM dv d),
dc AS (
  SELECT p.id AS package_id, p.sold_branch_id, p.closed_at, o.branch_id,
         sum(l.moved_to_balance - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = l.id AND r.state = 'paid'), 0)) AS gross,
         -sum(coalesce((SELECT sum(e.delta) FROM public.vat_events e WHERE e.tenant_id = p_tenant AND e.object_kind = 'line' AND e.object_id = l.id
                           AND e.cause = 'package_close_line' AND e.source_id = p.id), 0)) AS vat
    FROM dl o JOIN pkl p ON p.id = o.package_id AND p.closed_at IS NOT NULL AND p.sold_branch_id <> o.branch_id
    JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = o.diff_session AND s.state = 'closed'
    JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = o.line_id GROUP BY p.id, p.sold_branch_id, p.closed_at, o.branch_id),
dcs AS MATERIALIZED (SELECT coalesce(jsonb_object_agg(x.package_id, x.gross), '{}'::jsonb) AS of FROM (SELECT c.package_id, sum(c.gross) AS gross FROM dc c GROUP BY c.package_id) x),
pkg_gross AS (
  SELECT a.package_id, 'settlement'::text AS term, a.created_at AS at, a.branch_id, a.branch_id AS day_branch, a.amount AS amount, 'payment_allocation'::text AS sk, a.id AS sid
    FROM ao a WHERE a.package_id IS NOT NULL
  UNION ALL
  SELECT s.package_id, 'redemption', s.redeemed_at, p.sold_branch_id, s.redeemed_branch_id,
         -(s.allocated_value + coalesce(((SELECT d.of FROM dvs d) ->> (s.id || ':' || p.sold_branch_id))::numeric, 0)), 'package_session', s.id
    FROM public.package_sessions s JOIN pkl p ON p.id = s.package_id WHERE s.tenant_id = p_tenant AND s.state IN ('redeemed','reversed')
  UNION ALL
  SELECT r.package_id, 'session_reversed', r.decided_at, p.sold_branch_id, r.branch_id, r.amount, 'package_session', r.session_id
    FROM public.package_session_reversals r JOIN pkl p ON p.id = r.package_id WHERE r.tenant_id = p_tenant AND r.state = 'approved'
  UNION ALL
  SELECT r.package_id, 'session_reversed_balance', r.decided_at, p.sold_branch_id, r.branch_id, -r.amount, 'package_session', r.session_id
    FROM public.package_session_reversals r JOIN pkl p ON p.id = r.package_id WHERE r.tenant_id = p_tenant AND r.state = 'approved' AND r.balance_entry_id IS NOT NULL
  UNION ALL
  SELECT p.id, 'restore', p.created_at, p.sold_branch_id, p.sold_branch_id, p.price, 'package', p.id FROM pkl p WHERE p.restored_from_id IS NOT NULL
  UNION ALL
  SELECT s.package_id, 'redemption', s.redeemed_at, d.branch_id, s.redeemed_branch_id, -d.amount, 'package_session', s.id
    FROM dv d JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = d.session_id JOIN pkl p ON p.id = s.package_id AND p.sold_branch_id <> d.branch_id
  UNION ALL
  SELECT u.package_id, 'substitution', u.decided_at, p.sold_branch_id, u.branch_id, u.difference, 'package_substitution', u.id
    FROM public.package_substitutions u JOIN pkl p ON p.id = u.package_id WHERE u.tenant_id = p_tenant AND u.state = 'approved' AND u.difference < 0
  UNION ALL
  SELECT o.package_id, 'refund', r.paid_at, r.branch_id, r.branch_id, -r.amount, 'refund', r.id
    FROM public.refunds r JOIN own o ON o.line_id = r.invoice_line_id
   WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND NOT r.delivered AND o.package_id IS NOT NULL
  UNION ALL
  SELECT p.id, 'close', p.closed_at, p.sold_branch_id, p.sold_branch_id,
         -coalesce((SELECT sum(b.amount) FROM public.balance_entries b WHERE b.tenant_id = p_tenant AND b.source_kind = 'package' AND b.source_id = p.id
                     AND b.kind IN ('from_expiry','from_cancel')), 0)
         + coalesce(((SELECT c.of FROM dcs c) ->> p.id::text)::numeric, 0),
         'package', p.id
    FROM pkl p WHERE p.closed_at IS NOT NULL
  UNION ALL
  SELECT c.package_id, 'close', c.closed_at, c.branch_id, c.sold_branch_id, -c.gross, 'package', c.package_id FROM dc c),
-- 0622: treatments given at another branch than the one whose bill paid them (an earlier visit): the money leaves the branch that holds it
away AS MATERIALIZED (SELECT e.id, e.branch_id AS work, w.branch_id AS paid_at, w.id AS bill_visit FROM (SELECT x.* FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.bill_visit_id IS NOT NULL OFFSET 0) e
          CROSS JOIN LATERAL (SELECT x.id, x.branch_id FROM public.visits x WHERE x.tenant_id = p_tenant AND x.id = e.bill_visit_id OFFSET 0) w WHERE w.branch_id <> e.branch_id),
perf AS MATERIALIZED (SELECT x.*, a.work, a.paid_at, a.id IS NOT NULL AS crossed FROM public.subledger_performance(p_tenant) x LEFT JOIN away a ON a.id = x.source_id WHERE g_pnd OR g_ib AND (SELECT count(*) FROM away) > 0),
pay AS MATERIALIZED (SELECT p.*, public.tax_local_date(p_tenant, p.paid_at, NULL) AS on_day FROM public.commission_payout_moves(p_tenant) p WHERE v_split AND (g_cash OR g_ib OR g_com OR g_debt)),
m (ledger, term, day, at, branch_id, dim, amount, source_kind, source_id, object_kind, object_id, incomplete) AS (
SELECT CASE WHEN y.method IN ('cash','transfer') THEN 'cash_bank' ELSE 'gateway_clearing' END, 'receipt',
       NULL::date, y.received_at, y.branch_id,
       CASE y.method WHEN 'cash' THEN 'cash' WHEN 'transfer' THEN 'bank' ELSE y.method END, y.amount, 'payment', y.id, NULL::text, NULL::uuid, false
  FROM public.payments y WHERE g_cash AND y.tenant_id = p_tenant AND NOT y.is_simulated AND y.method <> 'balance'
UNION ALL
SELECT CASE WHEN x.method IN ('cash','transfer') THEN 'cash_bank' ELSE 'gateway_clearing' END, 'method_corrected', NULL, c.decided_at, c.branch_id,
       CASE x.method WHEN 'cash' THEN 'cash' WHEN 'transfer' THEN 'bank' ELSE x.method END, x.amount, 'payment_method_correction', c.id, NULL, NULL, false
  FROM public.payment_method_corrections c CROSS JOIN LATERAL (VALUES (c.method_from, -c.amount), (c.method_to, c.amount)) x(method, amount)
 WHERE g_cash AND c.tenant_id = p_tenant AND c.state IN ('approved','replaced')
UNION ALL
SELECT CASE WHEN d.refund_method = 'edc' THEN 'gateway_clearing' ELSE 'cash_bank' END, 'refund_dp', NULL,
       d.decided_at, d.branch_id, CASE d.refund_method WHEN 'cash' THEN 'cash' WHEN 'transfer' THEN 'bank' ELSE d.refund_method END, -d.amount,
       'booking_deposit', d.id, NULL, NULL, false
  FROM public.booking_deposits d WHERE g_cash AND d.tenant_id = p_tenant AND d.state = 'refunded'
UNION ALL
SELECT CASE WHEN x.dim IN ('paylater','voucher') THEN 'gateway_clearing' ELSE 'cash_bank' END, 'refund', NULL, r.paid_at, r.branch_id,
       x.dim, x.amount, 'refund', r.id, NULL, NULL, false
  FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id
 -- P05: a split refund leaves in two parts
 CROSS JOIN LATERAL (SELECT CASE r.paid_method WHEN 'cash' THEN 'cash' WHEN 'paylater' THEN 'paylater' WHEN 'voucher' THEN 'voucher' ELSE 'bank' END AS dim, b.amount + CASE WHEN r.paid_method = 'split' THEN r.paid_cash ELSE 0 END AS amount
                     UNION ALL SELECT 'cash', -r.paid_cash WHERE r.paid_method = 'split') x
 WHERE g_cash AND r.tenant_id = p_tenant AND r.state = 'paid'
UNION ALL
SELECT 'cash_bank', 'commission_paid', NULL, pb.paid_at, NULL,
       CASE pb.paid_method WHEN 'cash' THEN 'cash' ELSE 'bank' END, -sum(l.net_payable)::bigint, 'payout_batch', pb.id, NULL, NULL, false
  FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
 WHERE g_cash AND NOT v_split AND pb.tenant_id = p_tenant AND pb.state = 'paid' GROUP BY pb.id, pb.paid_at, pb.paid_method HAVING sum(l.net_payable) > 0
UNION ALL
SELECT 'cash_bank', 'commission_paid', p.on_day, p.paid_at, p.branch_id, CASE WHEN p.paid_method = 'cash' THEN CASE WHEN p.on_day >= v_drawer THEN 'petty_cash' ELSE 'cash' END ELSE 'bank' END, -sum(p.money)::bigint, 'payout_batch', p.batch_id, NULL, NULL, false
  FROM pay p WHERE g_cash GROUP BY p.batch_id, p.on_day, p.paid_at, p.paid_method, p.branch_id HAVING sum(p.money) > 0
UNION ALL
SELECT 'cash_bank', 'pay_sheet_paid', q.on_day, ps.paid_at, c.branch_id, CASE WHEN ps.paid_method = 'cash' THEN CASE WHEN q.on_day >= v_drawer THEN 'petty_cash' ELSE 'cash' END ELSE 'bank' END, -(c.seat + c.items - c.tax), 'pay_sheet', ps.id, NULL, NULL, false
  FROM public.pay_sheets ps CROSS JOIN LATERAL (SELECT public.tax_local_date(p_tenant, ps.paid_at, NULL) AS on_day) q CROSS JOIN LATERAL public.pay_cost_rows(p_tenant, ps.period_key) c
 WHERE g_cash AND ps.tenant_id = p_tenant AND ps.state = 'paid' AND c.seat + c.items - c.tax <> 0
UNION ALL
SELECT 'cash_bank', 'commission_tax_corrected', NULL, x.corrected_at, x.branch_id, CASE x.method WHEN 'transfer' THEN 'bank' ELSE x.method END, x.amount, 'payout_tax_correction', x.id, NULL, NULL, false
  FROM public.payout_tax_correction_parts(p_tenant) x WHERE g_cash AND v_split AND x.method IN ('transfer','petty_cash') AND x.amount <> 0
UNION ALL
SELECT 'cash_bank', 'staff_debt_collected', x.received_on, x.decided_at, x.branch_id, CASE x.method WHEN 'transfer' THEN 'bank' ELSE x.method END, x.amount, 'staff_debt_entry', x.id, NULL, NULL, false
  FROM public.staff_debt_entries x WHERE g_cash AND v_split AND x.tenant_id = p_tenant AND x.kind = 'collected' AND x.method <> 'salary'
UNION ALL
SELECT 'cash_bank', 'expense', x.business_date, x.recorded_at, x.branch_id, CASE WHEN x.funding = 'cash' AND x.business_date >= v_drawer THEN 'petty_cash' ELSE x.funding END, -x.amount, 'expense', x.id, NULL, NULL, false
  FROM public.expenses x WHERE g_cash AND x.tenant_id = p_tenant AND x.funding IN ('petty_cash','cash','bank')
UNION ALL
SELECT 'cash_bank', 'expense_reversed', NULL, x.reversed_at, x.branch_id,
       CASE WHEN x.funding = 'cash' AND x.business_date >= v_drawer THEN 'petty_cash' ELSE x.funding END, x.amount, 'expense', x.id, NULL, NULL, false
  FROM public.expenses x WHERE g_cash AND x.tenant_id = p_tenant AND x.funding IN ('petty_cash','cash','bank') AND x.reversed_at IS NOT NULL
UNION ALL
SELECT 'cash_bank', 'supplier_payment', x.paid_on::date, x.recorded_at, x.branch_id, CASE WHEN x.method = 'cash' THEN CASE WHEN public.tax_local_date(p_tenant, x.recorded_at, x.branch_id) >= v_drawer THEN 'petty_cash' ELSE 'cash' END ELSE 'bank' END, -x.amount,
       'supplier_payment', x.id, NULL, NULL, false
  FROM public.supplier_payments x WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'supplier_payment_reversed', NULL, x.reversed_at, x.branch_id,
       CASE WHEN x.method = 'cash' THEN CASE WHEN public.tax_local_date(p_tenant, x.recorded_at, x.branch_id) >= v_drawer THEN 'petty_cash' ELSE 'cash' END ELSE 'bank' END, x.amount, 'supplier_payment', x.id, NULL, NULL, false
  FROM public.supplier_payments x WHERE g_cash AND x.tenant_id = p_tenant AND x.reversed_at IS NOT NULL
UNION ALL
SELECT 'cash_bank', 'supplier_refund', x.received_on, x.recorded_at, x.branch_id, 'bank', x.amount, 'supplier_credit_refund', x.id, NULL, NULL, false
  FROM public.supplier_credit_refunds x WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'supplier_refund_reversed', NULL, x.reversed_at, x.branch_id, 'bank', -x.amount, 'supplier_credit_refund', x.id, NULL, NULL, false
  FROM public.supplier_credit_refunds x WHERE g_cash AND x.tenant_id = p_tenant AND x.reversed_at IS NOT NULL
UNION ALL
SELECT 'cash_bank', 'cash_moved', x.moved_on, x.recorded_at, x.branch_id, CASE z.place WHEN 'drawer' THEN 'cash' ELSE z.place END, z.sign * x.amount, 'cash_move', x.id, NULL, NULL, false
  FROM public.cash_moves x CROSS JOIN LATERAL (VALUES (x.from_place, -1), (x.to_place, 1)) z(place, sign) WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'cash_difference', public.tax_local_date(p_tenant, s.closed_at, s.branch_id), ap.decided_at, c.branch_id, 'cash', c.counted_cash - c.expected_cash, 'cash_shift_count', c.id, NULL, NULL, false
  FROM public.cash_shift_counts c JOIN public.cash_shifts s ON s.tenant_id = c.tenant_id AND s.id = c.shift_id JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id AND ap.state = 'approved'
 WHERE g_cash AND c.tenant_id = p_tenant AND public.tax_local_date(p_tenant, s.closed_at, s.branch_id) >= v_drawer
UNION ALL
SELECT 'cash_bank', 'petty_difference', public.tax_local_date(p_tenant, c.counted_at, c.branch_id), c.closed_at, c.branch_id, 'petty_cash', c.counted - c.book, 'petty_cash_count', c.id, NULL, NULL, false
  FROM public.petty_cash_counts c WHERE g_cash AND c.tenant_id = p_tenant AND c.state = 'approved'
UNION ALL
SELECT 'gateway_clearing', 'gateway_settlement', g.settled_on, g.recorded_at, g.branch_id, g.method, -g.gross, 'gateway_settlement', g.id, NULL, NULL, false
  FROM public.gateway_settlements g WHERE g_cash AND g.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'gateway_settlement', g.settled_on, g.recorded_at, g.branch_id, 'bank', g.received, 'gateway_settlement', g.id, NULL, NULL, false
  FROM public.gateway_settlements g WHERE g_cash AND g.tenant_id = p_tenant
UNION ALL
SELECT z.ledger, 'gateway_settlement_reversed', g.settled_on, x.reversed_at, g.branch_id, z.dim, z.amount, 'gateway_settlement_reversal', x.id, NULL, NULL, false
  FROM public.gateway_settlement_reversals x JOIN public.gateway_settlements g ON g.tenant_id = x.tenant_id AND g.id = x.settlement_id
 CROSS JOIN LATERAL (VALUES ('gateway_clearing', g.method, g.gross), ('cash_bank', 'bank', -g.received)) z(ledger, dim, amount) WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'paid_not_delivered', 'settlement', NULL, a.created_at, a.branch_id, NULL, a.amount, 'payment_allocation', a.id, 'line', a.line_id, false
  FROM ao a WHERE g_pnd AND a.line_id IS NOT NULL AND a.package_id IS NULL
UNION ALL
SELECT 'paid_not_delivered', 'dp_applied', NULL, d.decided_at, d.branch_id, NULL, d.amount, 'booking_deposit', d.id, 'line', d.applied_line_id, false
  FROM public.booking_deposits d WHERE g_pnd AND d.tenant_id = p_tenant AND d.state = 'applied'
UNION ALL
SELECT 'paid_not_delivered', 'receivable_convert', NULL, rv.created_at, rv.branch_id, NULL, rl.amount, 'receivable', rv.id, 'line', rl.invoice_line_id, false
  FROM public.receivables rv JOIN public.receivable_lines rl ON rl.tenant_id = rv.tenant_id AND rl.receivable_id = rv.id WHERE g_pnd AND rv.tenant_id = p_tenant
UNION ALL
SELECT 'paid_not_delivered', 'performance', CASE WHEN x.crossed THEN public.tax_local_date(p_tenant, x.at, x.work) END, x.at, coalesce(x.paid_at, x.branch_id), NULL, x.amount, x.source_kind, x.source_id, 'line', x.line_id, false
  FROM perf x WHERE g_pnd
UNION ALL
SELECT 'paid_not_delivered', 'refund', NULL, r.paid_at, r.branch_id, NULL, -r.amount, 'refund', r.id, 'line', r.invoice_line_id, false
  FROM public.refunds r JOIN own o ON o.line_id = r.invoice_line_id
 WHERE g_pnd AND r.tenant_id = p_tenant AND r.state = 'paid' AND NOT r.delivered AND o.package_id IS NULL
UNION ALL
SELECT 'paid_not_delivered', 'interrupted', NULL, x.created_at, x.branch_id, NULL, -x.amount, 'balance_entry', x.entry_id, 'line', x.line_id, false
  FROM intr x WHERE g_pnd
UNION ALL
SELECT v.liab, 'vat_' || v.term, CASE WHEN coalesce(v.dbr, v.branch_id) <> v.lbr THEN public.tax_local_date(p_tenant, v.at, coalesce(v.dbr, v.branch_id)) END,
       v.at, v.lbr, NULL, -v.amount, v.sk, v.sid,
       CASE WHEN v.liab = 'package_liability' THEN 'package' ELSE v.ok END, CASE WHEN v.liab = 'package_liability' THEN v.pkg ELSE v.oid END, v.inc
  FROM vobj v WHERE (g_pnd OR g_pkg) AND v.liab IS NOT NULL
UNION ALL
SELECT 'receivables', 'created', NULL, rv.created_at, rv.branch_id, NULL, rv.amount, 'receivable', rv.id, 'receivable', rv.id, false
  FROM public.receivables rv WHERE g_rcv AND rv.tenant_id = p_tenant
UNION ALL
SELECT 'receivables', 'collected', NULL, c.received_at, c.branch_id, NULL, -c.amount, 'receivable_collection', c.id, 'receivable', c.receivable_id, false
  FROM public.receivable_collections c WHERE g_rcv AND c.tenant_id = p_tenant
UNION ALL
SELECT 'receivables', 'written_off', NULL, w.created_at, w.branch_id, NULL, -w.amount, 'write_off', w.id, 'receivable', w.receivable_id, false
  FROM public.write_offs w WHERE g_rcv AND w.tenant_id = p_tenant
UNION ALL
SELECT 'patient_balance', b.kind, NULL, b.created_at, b.branch_id, NULL, b.amount,
       'balance_entry', b.id, 'balance_account', b.account_id, false
  FROM be_all_cr b WHERE g_bal
UNION ALL
SELECT 'patient_balance', f.kind, NULL, f.created_at, f.origin_branch, f.credit_id::text, -f.amt,
       'balance_entry', f.debit_id, 'balance_account', f.account_id, false
  FROM fifo f WHERE g_bal AND f.amt > 0
UNION ALL
SELECT 'patient_balance', b.kind, NULL, b.created_at, b.branch_id, NULL, b.amount,
       'balance_entry', b.id, 'balance_account', b.account_id, false
  FROM public.balance_entries b WHERE g_bal AND b.tenant_id = p_tenant AND b.kind = 'opening_reversal'

UNION ALL
SELECT 'package_liability', x.term, CASE WHEN x.day_branch <> x.branch_id THEN public.tax_local_date(p_tenant, x.at, x.day_branch) END, x.at, x.branch_id, NULL, x.amount, x.sk, x.sid, 'package', p.id, false
  FROM pkg_gross x JOIN pkl p ON p.id = x.package_id WHERE g_pkg
UNION ALL
SELECT 'inter_branch', x.term, CASE WHEN x.day_branch <> z.br THEN public.tax_local_date(p_tenant, x.at, x.day_branch) END, x.at, z.br, NULL, z.sign * x.amount, x.sk, x.sid,
       'package', x.package_id, false
  FROM (SELECT g.term, g.package_id, g.branch_id AS f, g.day_branch AS t, g.day_branch, g.at, -g.amount AS amount, g.sk, g.sid
          FROM pkg_gross g WHERE g.term IN ('redemption','substitution','session_reversed')
        UNION ALL
        SELECT 'redemption', v.pkg, v.branch_id, v.dbr, v.dbr, v.at, v.amount, v.sk, v.sid FROM vobj v WHERE v.ok = 'package' AND v.term = 'session_attribution'
        UNION ALL
        SELECT 'close', c.package_id, c.branch_id, c.sold_branch_id, c.sold_branch_id, c.closed_at, c.gross - c.vat, 'package', c.package_id FROM dc c
        UNION ALL
        SELECT 'refund', o.package_id, s.redeemed_branch_id, r.branch_id, r.branch_id, r.paid_at, r.amount - r.vat_reversed, 'refund', r.id
          FROM public.refunds r JOIN LATERAL (SELECT * FROM own w WHERE w.line_id = r.invoice_line_id OFFSET 0) o ON o.diff_session IS NOT NULL JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = o.diff_session
         WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND r.delivered) x
 CROSS JOIN LATERAL (VALUES (x.f, 1), (x.t, -1)) z(br, sign)
 WHERE g_ib AND x.f <> x.t
UNION ALL -- 0622: a treatment of an earlier visit's bill, given at another branch, and what was given back of it afterwards
SELECT 'inter_branch', x.term, CASE WHEN x.day_branch <> z.br THEN public.tax_local_date(p_tenant, x.at, x.day_branch) END, x.at, z.br, NULL, z.sign * x.amount, x.sk, x.sid, 'line', x.line_id, false
  FROM (SELECT 'performance'::text AS term, p.paid_at AS f, p.work AS t, p.work AS day_branch, p.at, -p.amount AS amount, p.source_kind AS sk, p.source_id AS sid, p.line_id FROM perf p WHERE p.crossed
        UNION ALL
        SELECT 'refund', w.br, r.branch_id, r.branch_id, r.paid_at, r.amount - r.vat_reversed, 'refund', r.id, r.invoice_line_id
          FROM (SELECT DISTINCT p.line_id FROM perf p WHERE p.crossed) c JOIN public.refunds r ON r.tenant_id = p_tenant AND r.invoice_line_id = c.line_id AND r.state = 'paid' AND r.delivered
         CROSS JOIN LATERAL (SELECT public.line_worked_branch(p_tenant, r.invoice_line_id, r.paid_at) AS br) w WHERE w.br IS NOT NULL) x
 CROSS JOIN LATERAL (VALUES (x.f, 1), (x.t, -1)) z(br, sign)
 WHERE g_ib AND x.f <> x.t
UNION ALL
SELECT 'inter_branch', 'balance_used', NULL, f.created_at, z.br, NULL, z.sign * f.amt, 'balance_entry', f.debit_id, 'balance_account', f.account_id, false
  FROM fifo f JOIN public.balance_entries e ON e.tenant_id = p_tenant AND e.id = f.debit_id
 CROSS JOIN LATERAL (VALUES (f.origin_branch, 1), (e.branch_id, -1)) z(br, sign)
 WHERE g_ib AND f.kind IN ('use','cash_refund','to_package_restore','dp_correction_undo') AND f.amt > 0 AND f.origin_branch <> e.branch_id
   AND public.tax_local_date(p_tenant, f.created_at, e.branch_id) >= public.ledger_rule_since('balance_branches')
UNION ALL
SELECT 'inter_branch', 'commission_paid', p.on_day, p.paid_at, p.branch_id, NULL, sum(p.between_branches)::bigint, 'payout_batch', p.batch_id, NULL, NULL, false
  FROM pay p WHERE g_ib GROUP BY p.batch_id, p.on_day, p.paid_at, p.branch_id HAVING sum(p.between_branches) <> 0
UNION ALL
SELECT 'booking_dp', 'received', NULL, d.received_at, d.branch_id, NULL, d.vat_base, 'booking_deposit', d.id, 'deposit', d.id, false
  FROM public.booking_deposits d WHERE g_dp AND d.tenant_id = p_tenant
UNION ALL
SELECT 'booking_dp', CASE d.state WHEN 'moved_to_balance' THEN 'moved' ELSE d.state END, NULL, d.decided_at,
       d.branch_id, NULL, -d.vat_base, 'booking_deposit', d.id, 'deposit', d.id, false
  FROM public.booking_deposits d WHERE g_dp AND d.tenant_id = p_tenant AND d.state <> 'held'
UNION ALL
SELECT 'commission_payable', 'accrued', NULL, e.accrued_at, e.branch_id, e.staff_id::text, e.amount,
       'commission_entitlement', e.id, 'staff', e.staff_id, false
  FROM public.commission_entitlements e WHERE g_com AND e.tenant_id = p_tenant AND e.amount <> 0
UNION ALL
SELECT 'commission_payable', 'adjusted', NULL, x.adjusted_at, x.branch_id, x.staff_id::text, x.amount,
       'commission_adjustment', x.id, 'staff', x.staff_id, false
  FROM public.commission_adjustments x WHERE g_com AND x.tenant_id = p_tenant AND NOT (v_split AND x.after_payout)
UNION ALL
SELECT 'commission_payable', 'paid', NULL, pb.paid_at, NULL, l.staff_id::text, -l.net_payable,
       'payout_batch', pb.id, 'staff', l.staff_id, false
  FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
 WHERE g_com AND NOT v_split AND pb.tenant_id = p_tenant AND pb.state = 'paid' AND l.net_payable > 0
UNION ALL
SELECT 'commission_payable', CASE p.part WHEN 'late' THEN 'moved' ELSE 'paid' END, p.on_day, p.paid_at, p.branch_id, p.staff_id::text, -sum(p.payable)::bigint, 'payout_batch', p.batch_id, 'staff', p.staff_id, false
  FROM pay p WHERE g_com GROUP BY p.batch_id, p.part, p.on_day, p.paid_at, p.branch_id, p.staff_id HAVING sum(p.payable) <> 0
UNION ALL
SELECT 'staff_receivable', 'taken_back', NULL, x.adjusted_at, x.branch_id, x.staff_id::text, -x.amount, 'commission_adjustment', x.id, 'staff', x.staff_id, false
  FROM public.commission_adjustments x WHERE g_debt AND x.tenant_id = p_tenant AND x.after_payout
UNION ALL
SELECT 'staff_receivable', CASE p.part WHEN 'late' THEN 'moved' ELSE 'recovered' END, p.on_day, p.paid_at, p.branch_id, p.staff_id::text, -sum(p.debt)::bigint, 'payout_batch', p.batch_id, 'staff', p.staff_id, false
  FROM pay p WHERE g_debt GROUP BY p.batch_id, p.part, p.on_day, p.paid_at, p.branch_id, p.staff_id HAVING sum(p.debt) <> 0
UNION ALL
SELECT 'staff_receivable', x.kind, coalesce(x.received_on, public.tax_local_date(p_tenant, x.decided_at, NULL)), x.decided_at, x.branch_id, x.staff_id::text, -x.amount, 'staff_debt_entry', x.id, 'staff', x.staff_id, false
  FROM public.staff_debt_entries x WHERE g_debt AND x.tenant_id = p_tenant
UNION ALL -- decided before P11: no posting, no branch
SELECT 'staff_receivable', 'decided_before', NULL, r.decided_at, NULL, r.staff_id::text, -r.amount, 'staff_commission_receivable', r.id, 'staff', r.staff_id, false
  FROM public.staff_commission_receivables r WHERE g_debt AND r.tenant_id = p_tenant AND r.state <> 'open' AND r.closed_as IS NULL

UNION ALL
SELECT 'vat', v.term, CASE WHEN v.dbr <> v.branch_id THEN public.tax_local_date(p_tenant, v.at, v.dbr) END, v.at, v.branch_id, NULL, v.amount, v.sk, v.sid, v.ok, v.oid, v.inc FROM vobj v WHERE g_vat
UNION ALL
SELECT 'vat', 'input_credited', c.effective_on, c.recorded_at, NULL, c.tax_period, -c.amount, 'vat_input_credit', c.id, NULL, NULL, false
  FROM public.vat_input_credits c WHERE g_vat AND c.tenant_id = p_tenant
UNION ALL
SELECT 'vat', 'paid', p.paid_on, p.recorded_at, NULL, p.tax_period, -p.amount, 'vat_payment', p.id, NULL, NULL, false
  FROM public.vat_payments p WHERE g_vat AND p.tenant_id = p_tenant
UNION ALL
SELECT 'package_liability', 'opening_import', f.effective_date, f.created_at, f.branch_id, NULL, f.amount_idr,
       'import_opening_fact', f.id, 'package', f.entity_id, false
  FROM public.import_opening_facts f WHERE g_pkg AND f.tenant_id = p_tenant AND f.fact_kind = 'package'
UNION ALL
SELECT 'package_liability', 'opening_import_reversed', f.effective_date, f.reversed_at, f.branch_id, NULL, -f.amount_idr,
       'import_opening_fact', f.id, 'package', f.entity_id, false
  FROM public.import_opening_facts f WHERE g_pkg AND f.tenant_id = p_tenant AND f.fact_kind = 'package' AND f.reversed_at IS NOT NULL
UNION ALL
SELECT 'receivables', 'opening_import_reversed', NULL, rv.created_at, rv.branch_id, NULL, -rv.amount,
       'receivable', rv.id, 'receivable', rv.id, false
  FROM public.receivables rv WHERE g_rcv AND rv.tenant_id = p_tenant AND rv.is_opening AND rv.state = 'opening_reversed'
)
SELECT m.ledger, m.term::text, coalesce(m.day, (m.at AT TIME ZONE coalesce(b.timezone, z.tz))::date), m.at, m.branch_id, m.dim, m.amount::bigint, m.source_kind, m.source_id,
       m.object_kind, m.object_id, m.incomplete
  FROM m LEFT JOIN public.branches b ON b.tenant_id = p_tenant AND b.id = m.branch_id
 CROSS JOIN (SELECT coalesce((SELECT f.timezone FROM public.branches f WHERE f.tenant_id = p_tenant ORDER BY f.created_at, f.id LIMIT 1), 'Asia/Jakarta') AS tz) z
 WHERE m.amount <> 0 AND (p_ledgers IS NULL OR m.ledger = ANY (p_ledgers));
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.recon_report(p_from date, p_to date, p_branch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  a record := public.ledger_reader(ARRAY['owner','finance','auditor']);
  t uuid := a.tenant_id;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  IF p_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = t AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch' USING ERRCODE = 'P0002';
  END IF;
  v_lo := (p_from - 1)::timestamp AT TIME ZONE 'UTC';  -- 0186's coarse instants; the exact local day decides below
  v_hi := (p_to + 2)::timestamp AT TIME ZONE 'UTC';
  RETURN (
    WITH
    br AS (SELECT b.id, b.name FROM public.branches b WHERE b.tenant_id = t AND (p_branch IS NULL OR b.id = p_branch)),
    -- the payments of the window; their operational reference is the receipt number
    pay AS (SELECT y.id, y.branch_id, y.method, y.amount, y.is_simulated, public.tax_local_date(t, y.received_at, y.branch_id) AS day, r.number AS label
              FROM public.payments y JOIN public.receipts r ON r.tenant_id = y.tenant_id AND r.id = y.receipt_id
             WHERE y.tenant_id = t AND y.received_at >= v_lo AND y.received_at < v_hi),
    facts AS (
      -- K1 (dashboard_kpi k1 rows): payments received, not simulated, not balance usage; − cash refunds; − refunded booking DPs
      SELECT 'k1'::text AS metric, 'payment'::text AS kind, p.id, p.label, p.day, p.branch_id, p.amount
        FROM pay p WHERE NOT p.is_simulated AND p.method <> 'balance'
      UNION ALL
      SELECT 'k1', 'refund', r.id, r.id::text, public.tax_local_date(t, r.paid_at, r.branch_id), r.branch_id, b.amount
        FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id
       WHERE r.tenant_id = t AND r.state = 'paid' AND r.paid_at >= v_lo AND r.paid_at < v_hi
      UNION ALL
      SELECT 'k1', 'booking_deposit', d.id, d.id::text, public.tax_local_date(t, d.decided_at, d.branch_id), d.branch_id, -d.amount
        FROM public.booking_deposits d WHERE d.tenant_id = t AND d.state = 'refunded' AND d.decided_at >= v_lo AND d.decided_at < v_hi
      UNION ALL
      -- K2 (dashboard_kpi k2 rows): delivered net value at performance + redeemed package sessions (executing branch)
      SELECT 'k2', f.source_kind, f.source_id, f.source_id::text, f.day, f.branch_id, f.amount FROM public.kpi_k2_facts(t, p_from, p_to) f
      UNION ALL
      -- receivables: created (+), collected (−, its payment), written off (−)
      SELECT 'receivables', 'receivable', rv.id, rv.id::text, public.tax_local_date(t, rv.created_at, rv.branch_id), rv.branch_id, rv.amount
        FROM public.receivables rv WHERE rv.tenant_id = t AND NOT rv.is_opening AND rv.created_at >= v_lo AND rv.created_at < v_hi
      UNION ALL
      SELECT 'receivables', 'payment', p.id, p.label, p.day, p.branch_id, -al.amount
        FROM public.payment_allocations al JOIN pay p ON p.id = al.payment_id
       WHERE al.tenant_id = t AND al.receivable_id IS NOT NULL AND NOT al.is_simulated
      UNION ALL
      SELECT 'receivables', 'write_off', w.id, w.id::text, public.tax_local_date(t, w.created_at, w.branch_id), w.branch_id, -w.amount
        FROM public.write_offs w WHERE w.tenant_id = t AND w.created_at >= v_lo AND w.created_at < v_hi),
    -- each journal line of the tenant with its account and the source document; a reversal (ledger_mirror) keeps the document of the
    -- entry it reverses, so a voided fact nets on its own reference instead of appearing as two unrelated orphans
    jl AS (
      SELECT e.id AS entry_id, coalesce(o.source_kind, e.source_kind) AS source_kind, coalesce(o.source_id, e.source_id) AS source_id,
             e.business_date, e.period, e.original_period, l.branch_id, c.key AS account, l.debit, l.credit
        FROM public.journal_entries e JOIN public.journal_lines l ON l.tenant_id = e.tenant_id AND l.entry_id = e.id
        JOIN public.ledger_accounts c ON c.tenant_id = l.tenant_id AND c.id = l.account_id
        LEFT JOIN public.journal_entries o ON o.tenant_id = e.tenant_id AND o.id = e.reverses_entry_id
       WHERE e.tenant_id = t AND e.business_date BETWEEN p_from AND p_to),
    -- the operational document behind a ledger source
    src AS (
      SELECT j.*,
             CASE WHEN j.source_kind = 'payment_allocation' THEN (SELECT al.payment_id FROM public.payment_allocations al WHERE al.tenant_id = t AND al.id = j.source_id)
                  WHEN j.source_kind = 'balance_entry' THEN (SELECT al.payment_id FROM public.balance_entries b JOIN public.payment_allocations al
                                                                ON al.tenant_id = b.tenant_id AND al.top_up_id = b.source_id
                                                             WHERE b.tenant_id = t AND b.id = j.source_id AND b.kind = 'top_up')
                  WHEN j.source_kind = 'booking_deposit' THEN (SELECT al.payment_id FROM public.payment_allocations al
                                                               WHERE al.tenant_id = t AND al.booking_deposit_id = j.source_id)
             END AS payment_id
        FROM jl j),
    posts AS (
      -- K1 on the tender accounts (debit − credit): a received DP / top-up / allocation is its payment; a refunded DP is the deposit
      SELECT 'k1'::text AS metric,
             CASE WHEN s.source_kind = 'booking_deposit' AND s.credit > 0 THEN 'booking_deposit' WHEN s.payment_id IS NOT NULL THEN 'payment' ELSE s.source_kind END AS kind,
             CASE WHEN s.source_kind = 'booking_deposit' AND s.credit > 0 THEN s.source_id ELSE coalesce(s.payment_id, s.source_id) END AS id,
             s.entry_id, s.business_date, s.period, s.original_period, s.branch_id, s.debit - s.credit AS amount
        FROM src s WHERE s.account IN ('cash_shift','bank','gateway_clearing','petty_cash')
         -- patient money only (the K1 sources); expenses, supplier payments, commission payouts and gateway settlements move tender
         -- accounts too but are not K1 facts, so they are out of this reconciliation rather than false orphans
         AND s.source_kind IN ('payment_allocation','balance_entry','booking_deposit','refund')
      UNION ALL
      -- a consultation fee posts on its invoice line (ConsultationFeeCharged); the operational fact is the fee
      SELECT 'k2', CASE WHEN s.source_kind = 'invoice_line' THEN 'consultation_fee' ELSE s.source_kind END,
             CASE WHEN s.source_kind = 'invoice_line' THEN coalesce((SELECT f.id FROM public.consultation_fees f WHERE f.tenant_id = t AND f.fee_line_id = s.source_id), s.source_id)
                  ELSE s.source_id END,
             s.entry_id, s.business_date, s.period, s.original_period, s.branch_id, s.credit - s.debit
        FROM src s WHERE s.account IN ('revenue_treatment','revenue_product','revenue_consultation')
         -- the K2 sources (performance, redemption, hand-over, consultation fee); revenue from balance moves (a delivered refund) is not a K2 fact
         AND s.source_kind IN ('treatment_execution','package_session','dispensing','invoice_line')
      UNION ALL
      SELECT 'receivables', CASE WHEN s.payment_id IS NOT NULL THEN 'payment' ELSE s.source_kind END, coalesce(s.payment_id, s.source_id),
             s.entry_id, s.business_date, s.period, s.original_period, s.branch_id, s.debit - s.credit
        FROM src s WHERE s.account = 'patient_receivable' AND s.source_kind IN ('receivable','payment_allocation','write_off')),
    -- one posting per (metric, document, entry, day, branch): a multi-allocation receipt is aggregated per payment before matching
    postg AS (SELECT p.metric, p.kind, p.id, p.entry_id, p.business_date, p.period, p.original_period, p.branch_id, sum(p.amount)::bigint AS amount
                FROM posts p GROUP BY 1, 2, 3, 4, 5, 6, 7, 8 HAVING sum(p.amount) <> 0),
    -- open ledger.posting receipts, mapped to the same document reference
    pend AS (
      SELECT er.event_id, ev.type AS event,
             CASE ev.type WHEN 'PaymentAllocated' THEN 'payment' WHEN 'ReceivableCollected' THEN 'payment' WHEN 'BalanceToppedUp' THEN 'payment'
                          WHEN 'BookingDepositReceived' THEN 'payment' WHEN 'BookingDepositRefunded' THEN 'booking_deposit' WHEN 'RefundPaid' THEN 'refund'
                          WHEN 'TreatmentFinished' THEN 'treatment_execution' WHEN 'SessionRedeemed' THEN 'package_session' WHEN 'ProductHandedOver' THEN 'dispensing' WHEN 'MedicationDispensed' THEN 'dispensing'
                          WHEN 'ConsultationFeeCharged' THEN 'consultation_fee' WHEN 'ReceivableCreated' THEN 'receivable' WHEN 'ReceivableWrittenOff' THEN 'write_off' END AS kind,
             CASE ev.type WHEN 'PaymentAllocated' THEN (ev.payload ->> 'payment_id')::uuid WHEN 'ReceivableCollected' THEN (ev.payload ->> 'payment_id')::uuid
                          WHEN 'BalanceToppedUp' THEN (SELECT al.payment_id FROM public.balance_entries b JOIN public.payment_allocations al
                                                         ON al.tenant_id = b.tenant_id AND al.top_up_id = b.source_id
                                                      WHERE b.tenant_id = t AND b.id = (ev.payload ->> 'entry_id')::uuid)
                          WHEN 'BookingDepositReceived' THEN (SELECT al.payment_id FROM public.payment_allocations al
                                                              WHERE al.tenant_id = t AND al.booking_deposit_id = (ev.payload ->> 'deposit_id')::uuid)
                          WHEN 'BookingDepositRefunded' THEN (ev.payload ->> 'deposit_id')::uuid WHEN 'RefundPaid' THEN (ev.payload ->> 'refund_id')::uuid
                          WHEN 'TreatmentFinished' THEN (ev.payload ->> 'execution_id')::uuid WHEN 'SessionRedeemed' THEN (ev.payload ->> 'session_id')::uuid
                          WHEN 'ProductHandedOver' THEN (ev.payload ->> 'dispensing_id')::uuid WHEN 'MedicationDispensed' THEN (ev.payload ->> 'dispensing_id')::uuid WHEN 'ReceivableCreated' THEN (ev.payload ->> 'receivable_id')::uuid
                          WHEN 'ReceivableWrittenOff' THEN (ev.payload ->> 'write_off_id')::uuid
                          WHEN 'ConsultationFeeCharged' THEN (SELECT f.id FROM public.consultation_fees f
                                                              WHERE f.tenant_id = t AND f.fee_line_id = (ev.payload ->> 'invoice_line_id')::uuid) END AS id
        FROM public.event_receipts er JOIN public.domain_events ev ON ev.tenant_id = er.tenant_id AND ev.id = er.event_id
       WHERE er.tenant_id = t AND er.consumer = 'ledger.posting' AND er.done_at IS NULL)
    -- the label of a reference: a payment's receipt number (of any day); any other document its id
    SELECT jsonb_build_object(
      'from', p_from, 'to', p_to, 'branch_id', p_branch, 'as_of', clock_timestamp(),
      'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id) FROM br b), '[]'::jsonb),
      'facts', coalesce((SELECT jsonb_agg(jsonb_build_object('metric', f.metric, 'ref', jsonb_build_object('kind', f.kind, 'id', f.id, 'label', f.label),
                                                           'day', f.day, 'branch_id', f.branch_id, 'amount', f.amount) ORDER BY f.day, f.metric, f.kind, f.id)
                           FROM facts f WHERE f.day BETWEEN p_from AND p_to AND f.amount <> 0 AND f.branch_id IN (SELECT b.id FROM br b)), '[]'::jsonb),
      'postings', coalesce((SELECT jsonb_agg(jsonb_build_object('metric', p.metric,
                                                              'ref', jsonb_build_object('kind', p.kind, 'id', p.id, 'label', coalesce((SELECT n.number FROM public.payments y JOIN public.receipts n ON n.tenant_id = y.tenant_id AND n.id = y.receipt_id WHERE y.tenant_id = t AND y.id = p.id), p.id::text)),
                                                              'entry_id', p.entry_id, 'business_day', p.business_date, 'period', p.period,
                                                              'original_period', p.original_period, 'branch_id', p.branch_id, 'amount', p.amount)
                                             ORDER BY p.business_date, p.metric, p.kind, p.id, p.entry_id)
                              FROM postg p WHERE p.branch_id IN (SELECT b.id FROM br b)), '[]'::jsonb),
      'pending', coalesce((SELECT jsonb_agg(jsonb_build_object('event_id', x.event_id, 'event', x.event,
                                                             'ref', jsonb_build_object('kind', x.kind, 'id', x.id, 'label', coalesce((SELECT n.number FROM public.payments y JOIN public.receipts n ON n.tenant_id = y.tenant_id AND n.id = y.receipt_id WHERE y.tenant_id = t AND y.id = x.id), x.id::text)))
                                            ORDER BY x.event_id)
                             FROM pend x WHERE x.kind IS NOT NULL AND x.id IS NOT NULL), '[]'::jsonb),
      -- inter-branch clearing: the legs of the selected branches only (no other branch's amount is exposed) ...
      'clearing', coalesce((SELECT jsonb_agg(jsonb_build_object('day', c.business_date, 'branch_id', c.branch_id, 'amount', c.amount) ORDER BY c.business_date, c.branch_id)
                              FROM (SELECT j.business_date, j.branch_id, sum(j.debit - j.credit)::bigint AS amount FROM jl j
                                     WHERE j.account = 'inter_branch_clearing' GROUP BY 1, 2) c
                             WHERE c.branch_id IN (SELECT b.id FROM br b)), '[]'::jsonb),
      -- ... and the tenant-wide net per day, which is what must be zero (R3 7adf39f6 F1). Only for a day the selected branches have a leg
      -- on, or a day that does not net to zero (a tenant-wide difference): a balanced day of other branches adds nothing to show.
      'clearing_net', coalesce((SELECT jsonb_agg(jsonb_build_object('day', n.business_date, 'amount', n.amount) ORDER BY n.business_date)
                                  FROM (SELECT j.business_date, sum(j.debit - j.credit)::bigint AS amount,
                                               bool_or(j.branch_id IN (SELECT b.id FROM br b)) AS shown
                                          FROM jl j WHERE j.account = 'inter_branch_clearing' GROUP BY 1) n
                                 WHERE n.shown OR n.amount <> 0), '[]'::jsonb),
      -- G-Q4 U1–U4 exception counts per branch (the 0124 hand-over rule; never valued on either side)
      'handover', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', h.branch_id, 'fractional', h.fractional, 'unlinked', h.unlinked) ORDER BY h.branch_id)
                              FROM (SELECT d.branch_id, count(*) FILTER (WHERE si.quantity <> trunc(si.quantity)) AS fractional,
                                           count(*) FILTER (WHERE si.quantity = trunc(si.quantity)) AS unlinked
                                      FROM public.dispensings d JOIN public.selection_items si ON si.tenant_id = d.tenant_id AND si.id = d.selection_item_id
                                     WHERE d.tenant_id = t AND d.state = 'handed' AND d.handed_at >= v_lo AND d.handed_at < v_hi AND d.branch_id IN (SELECT b.id FROM br b)
                                       AND public.tax_local_date(d.tenant_id, d.handed_at, d.branch_id) BETWEEN p_from AND p_to
                                       AND NOT EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                                        WHERE l.tenant_id = d.tenant_id AND l.selection_item_id = d.selection_item_id AND i.state = 'issued')
                                       AND NOT EXISTS (SELECT 1 FROM public.handover_settlements s WHERE s.tenant_id = d.tenant_id AND s.dispensing_id = d.id AND s.state = 'posted')
                                       AND public.handover_open(d.tenant_id, d.id) -- 0270: as ledger_handover_exceptions since 0256
                                     GROUP BY d.branch_id) h), '[]'::jsonb),
      -- 0622: treatments given in the period that no bill paid (a treatment of an earlier visit's bill that could not be told, or never billed): a count and their days, no value
      'unbilled', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', u.branch_id, 'treatments', u.n, 'days', u.days) ORDER BY u.branch_id)
                              FROM (SELECT e.branch_id, count(*) AS n, jsonb_agg(DISTINCT public.tax_local_date(e.tenant_id, e.finished_at, e.branch_id)) AS days FROM public.treatment_executions e
                                     WHERE e.tenant_id = t AND e.state = 'finished' AND e.counted AND e.finished_at >= v_lo AND e.finished_at < v_hi AND e.branch_id IN (SELECT b.id FROM br b)
                                       AND public.tax_local_date(e.tenant_id, e.finished_at, e.branch_id) BETWEEN p_from AND p_to
                                       AND public.commission_execution_line(e.tenant_id, e.id) IS NULL AND public.treatment_without_bill(e) GROUP BY e.branch_id -- the line first: most stop there
                                   ) u), '[]'::jsonb),
      'unavailable', '[]'::jsonb));
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.subledger_rollforward(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
DECLARE
  a record := public.subledger_reader(ARRAY['owner','finance','auditor'], p_branch);
  v_tz text; -- the tenant's own time zone (its earliest branch, as tax_local_date): rows without a branch, tenant-wide facts
  v_end timestamptz; -- the end of p_to there
  v_ends jsonb; -- the end of p_to at each branch: a row is inside the period by its own branch's local day, like its movement
  v_first timestamptz; -- the earliest and the latest of these ends
  v_last timestamptz;
  v_cut timestamptz;
  v_ledgers jsonb;
  v_checks jsonb;
  v_pkp_ever boolean;
  v_periods jsonb;
  v_expiring bigint;
  v_staff jsonb;
  v_split boolean := coalesce(p_to >= public.kpi_definition_since('k17'), false);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  v_tz := coalesce((SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id ORDER BY b.created_at, b.id LIMIT 1), 'Asia/Jakarta');
  v_end := ((p_to + 1)::timestamp AT TIME ZONE v_tz);
  SELECT coalesce(jsonb_object_agg(b.id, (p_to + 1)::timestamp AT TIME ZONE b.timezone), '{}'::jsonb),
         least(v_end, min((p_to + 1)::timestamp AT TIME ZONE b.timezone)), greatest(v_end, max((p_to + 1)::timestamp AT TIME ZONE b.timezone))
    INTO v_ends, v_first, v_last FROM public.branches b WHERE b.tenant_id = a.tenant_id;
  v_cut := (SELECT c.cutover_at FROM public.vat_cutovers c WHERE c.tenant_id = a.tenant_id);
  -- 0187: the movements up to p_to summed per (ledger, term, branch, part, object, before / in the period); the object only where a check
  -- below compares one, the part only where it is shown; split_spend: a patient-balance spend between the first and the last branch
  -- midnight of p_to. sl_res: the last pre-cutover residue day of each ledger, of every day.
  WITH m AS MATERIALIZED (
         SELECT m.ledger, m.term, m.branch_id, m.day < p_from AS early, m.day <= p_to AS upto, (m.ledger = 'patient_balance' AND m.amount < 0 AND m.term <> 'opening_reversal' AND m.at >= v_first AND m.at < v_last) AS split_spend, sum(m.amount)::bigint AS amount,
                CASE WHEN m.ledger IN ('cash_bank','gateway_clearing','commission_payable','staff_receivable') THEN m.dim END AS dim,
                CASE WHEN m.ledger IN ('patient_balance','booking_dp','receivables','package_liability') THEN m.object_id END AS object_id,
                max(m.day) FILTER (WHERE m.source_kind = 'vat_cutover_opening') AS res
           FROM (SELECT x.day, x.at, x.branch_id, x.dim, x.source_kind, x.object_id, z.* FROM public.subledger_movements(a.tenant_id) x
                  -- P11: before its day a staff debt was a negative part of commission owed
                  CROSS JOIN LATERAL (SELECT CASE WHEN v_split OR x.ledger <> 'staff_receivable' THEN x.ledger ELSE 'commission_payable' END AS ledger,
                                             CASE WHEN v_split OR x.ledger NOT IN ('staff_receivable','commission_payable') THEN x.term WHEN x.term IN ('taken_back','moved') THEN 'adjusted' WHEN x.term = 'recovered' THEN 'paid' ELSE x.term END AS term,
                                             CASE WHEN v_split OR x.ledger <> 'staff_receivable' THEN x.amount ELSE -x.amount END AS amount) z
                  WHERE v_split OR x.term <> 'decided_before') m WHERE p_branch IS NULL OR m.branch_id = p_branch
          GROUP BY m.ledger, m.term, m.branch_id, m.day < p_from, m.day <= p_to, (m.ledger = 'patient_balance' AND m.amount < 0 AND m.term <> 'opening_reversal' AND m.at >= v_first AND m.at < v_last),
                   CASE WHEN m.ledger IN ('cash_bank','gateway_clearing','commission_payable','staff_receivable') THEN m.dim END,
                   CASE WHEN m.ledger IN ('patient_balance','booking_dp','receivables','package_liability') THEN m.object_id END),
       sl_res AS MATERIALIZED (SELECT m.ledger, max(m.res) AS day FROM m WHERE m.res IS NOT NULL GROUP BY m.ledger),
       sl_sum AS MATERIALIZED (SELECT m.ledger, m.term, m.branch_id, m.dim, m.object_id, m.early, m.split_spend, m.amount FROM m WHERE m.upto)
  SELECT (SELECT coalesce(jsonb_object_agg(l.ledger, jsonb_build_object(
           'opening', l.opening, 'closing', l.closing,
           -- (D-C1 / Panel 2 R1) a ledger whose objects carry a pre-cutover residue claims an opening / closing only once every residue row of
           -- the view is inside it — by each row's OWN local date (its object's branch time zone; Sol r2 #2); without a residue every date is
           -- exact
           'closing_complete', NOT (l.res_last IS NOT NULL AND l.res_last > p_to), 'opening_complete', NOT (l.res_last IS NOT NULL AND l.res_last >= p_from),
           'known_before_cutover', CASE WHEN l.res_last IS NOT NULL AND l.res_last > p_to THEN l.closing END,
           'terms', coalesce((SELECT jsonb_object_agg(t.term, t.amount) FROM (SELECT m.term, sum(m.amount)::bigint amount FROM sl_sum m
                                                                            WHERE m.ledger = l.ledger AND NOT m.early GROUP BY m.term) t), '{}'::jsonb),
           'by_dim', coalesce((SELECT jsonb_object_agg(t.dim, t.amount) FROM (SELECT m.dim, sum(m.amount)::bigint amount FROM sl_sum m
                                                                             WHERE m.ledger = l.ledger AND m.dim IS NOT NULL AND l.ledger IN ('cash_bank','gateway_clearing','commission_payable','staff_receivable')
                                                                             GROUP BY m.dim) t), '{}'::jsonb),
           'by_branch', coalesce((SELECT jsonb_object_agg(coalesce(t.branch_id::text, '-'), t.amount) FROM (SELECT m.branch_id, sum(m.amount)::bigint amount FROM sl_sum m
                                                                               WHERE m.ledger = l.ledger GROUP BY m.branch_id) t), '{}'::jsonb))), '{}'::jsonb)
    FROM (SELECT x.ledger, coalesce(sum(m.amount) FILTER (WHERE m.early), 0)::bigint opening, coalesce(sum(m.amount), 0)::bigint closing,
                 (SELECT z.day FROM sl_res z WHERE z.ledger = x.ledger) res_last
            FROM unnest(ARRAY['cash_bank','gateway_clearing','paid_not_delivered','receivables','patient_balance','package_liability','inter_branch',
                              'booking_dp','commission_payable','vat'] || CASE WHEN v_split THEN ARRAY['staff_receivable'] ELSE '{}'::text[] END) x(ledger)
            LEFT JOIN sl_sum m ON m.ledger = x.ledger GROUP BY x.ledger) l),
  -- independent checks at p_to (plan r5 §2.5); each comparator returns its mismatches
  jsonb_build_object(
    -- stored historical stock: per patient balance_after of the last entry ≤ p_to vs the per-account ledger sum (tenant-wide: a balance has
    -- no stored origin split). Between the first and the last branch midnight only some branches' entries are inside: each is added by its
    -- own branch's day, and a spend by the reader's split (it is dated at the branches its money came from). One time zone: no such entry.
    'patient_balance', CASE WHEN p_branch IS NULL THEN (SELECT jsonb_build_object('level', 'stored_stock', 'expected', coalesce(sum(st.v), 0)::bigint,
        'mismatches', count(*) FILTER (WHERE st.v <> coalesce(lg.v, 0)))
        FROM (SELECT ac.account_id, (coalesce(la.balance_after, 0) + coalesce(wi.v, 0) + coalesce(sp.v, 0))::bigint v
                FROM (SELECT DISTINCT b.account_id FROM public.balance_entries b WHERE b.tenant_id = a.tenant_id AND b.created_at < v_last) ac
                LEFT JOIN (SELECT DISTINCT ON (b.account_id) b.account_id, b.balance_after FROM public.balance_entries b WHERE b.tenant_id = a.tenant_id AND b.created_at < v_first
                            ORDER BY b.account_id, b.seq DESC) la ON la.account_id = ac.account_id
                LEFT JOIN (SELECT b.account_id, sum(b.amount) v FROM public.balance_entries b
                            WHERE b.tenant_id = a.tenant_id AND b.created_at >= v_first AND b.created_at < v_last AND (b.amount > 0 OR b.kind = 'opening_reversal')
                              AND b.created_at < coalesce((v_ends ->> b.branch_id::text)::timestamptz, v_end) GROUP BY b.account_id) wi ON wi.account_id = ac.account_id
                LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM sl_sum m WHERE m.split_spend GROUP BY m.object_id) sp ON sp.object_id = ac.account_id) st
        LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM sl_sum m WHERE m.ledger = 'patient_balance' GROUP BY m.object_id) lg ON lg.object_id = st.account_id)
      ELSE jsonb_build_object('level', 'identity') END,
    -- stored historical stock: Σ vat_base of deposits received ≤ p_to and undecided or decided after; per deposit vs the ledger
    'booking_dp', CASE WHEN p_branch IS NULL THEN (SELECT jsonb_build_object('level', 'stored_stock', 'expected', coalesce(sum(CASE WHEN d.decided_at IS NULL OR d.decided_at >= coalesce((v_ends ->> d.branch_id::text)::timestamptz, v_end) THEN d.vat_base ELSE 0 END), 0)::bigint,
        'mismatches', count(*) FILTER (WHERE (CASE WHEN d.decided_at IS NULL OR d.decided_at >= coalesce((v_ends ->> d.branch_id::text)::timestamptz, v_end) THEN d.vat_base ELSE 0 END)
                                              <> coalesce(lg.v, 0)))
        FROM public.booking_deposits d LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM sl_sum m WHERE m.ledger = 'booking_dp' GROUP BY m.object_id) lg ON lg.object_id = d.id WHERE d.tenant_id = a.tenant_id AND d.received_at < coalesce((v_ends ->> d.branch_id::text)::timestamptz, v_end))
      ELSE jsonb_build_object('level', 'identity') END,
    -- object level: per receivable, amount − collections ≤ p_to − write-offs ≤ p_to vs its ledger movements; plus today's stored columns
    'receivables', (SELECT jsonb_build_object('level', 'object', 'expected', coalesce(sum(o.v), 0)::bigint,
        'mismatches', count(*) FILTER (WHERE o.v <> coalesce(lg.v, 0)),
        'stored_now', CASE WHEN v_first > clock_timestamp() THEN coalesce(sum(o.stored), 0)::bigint END,
        'stored_mismatches', CASE WHEN v_first > clock_timestamp() THEN count(*) FILTER (WHERE o.stored <> o.v) END)
        FROM (SELECT r.id, x.amount - r.collected_amount - r.written_off_amount stored,
                     CASE WHEN r.created_at < coalesce((v_ends ->> r.branch_id::text)::timestamptz, v_end) THEN x.amount ELSE 0 END
                              - coalesce((SELECT sum(c.amount) FROM public.receivable_collections c WHERE c.tenant_id = r.tenant_id AND c.receivable_id = r.id AND c.received_at < coalesce((v_ends ->> c.branch_id::text)::timestamptz, v_end)), 0)
                              - coalesce((SELECT sum(w.amount) FROM public.write_offs w WHERE w.tenant_id = r.tenant_id AND w.receivable_id = r.id AND w.created_at < coalesce((v_ends ->> w.branch_id::text)::timestamptz, v_end)), 0) v
                FROM public.receivables r
               -- 0207: an opening receivable whose import was rolled back is worth nothing from its own day on, as its two movements say
               CROSS JOIN LATERAL (SELECT CASE WHEN r.state = 'opening_reversed' THEN 0 ELSE r.amount END AS amount) x
               WHERE r.tenant_id = a.tenant_id AND r.created_at < v_last AND (p_branch IS NULL OR r.branch_id = p_branch)) o
        LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM sl_sum m WHERE m.ledger = 'receivables' GROUP BY m.object_id) lg ON lg.object_id = o.id),
    -- object level, every package (open and closed; tenant-wide), against the STORED package state — independent of the seam events and the
    -- movement reader: closed → 0; open → (paid − moved to balance) on the own line, net of the package object's stored VAT position (PKP at
    -- issue: line recognised − package reversed − what redeemed sessions hold), less the allocated value of redeemed sessions, plus every
    -- difference line of an unredeemed session (paid − moved to balance − its stored VAT position). Stored columns are today's state, so the
    -- comparison runs when the report ends today or later (like the receivables' stored check); an incomplete (residue) package is skipped.
    'package_liability', CASE WHEN p_branch IS NOT NULL OR v_first <= clock_timestamp()
      THEN jsonb_build_object('level', 'object', 'ran', false, 'reason', CASE WHEN p_branch IS NOT NULL THEN 'branch_view' ELSE 'historical' END) ELSE
      (SELECT jsonb_build_object('level', 'object', 'ran', true, 'checked', count(*) FILTER (WHERE NOT k.inc), 'mismatches', count(*) FILTER (WHERE NOT k.inc AND k.ledger_v <> k.expect_v),
        'incomplete', count(*) FILTER (WHERE k.inc),
        'mismatched', coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'ledger', k.ledger_v, 'expected', k.expect_v)) FILTER (WHERE NOT k.inc AND k.ledger_v <> k.expect_v), '[]'::jsonb))
        FROM (SELECT p.id,
                     coalesce(lg.v, 0) ledger_v,
                     EXISTS (SELECT 1 FROM public.vat_cutover_openings o WHERE o.tenant_id = p.tenant_id AND (o.object_kind = 'package' AND o.object_id = p.id
                               OR o.object_kind = 'line' AND o.object_id IN (SELECT l2.id FROM public.invoice_lines l2 JOIN public.package_substitutions u2 ON u2.tenant_id = l2.tenant_id AND u2.id = l2.substitution_id WHERE u2.tenant_id = p.tenant_id AND u2.package_id = p.id))) inc,
                     CASE WHEN p.state <> 'active' THEN 0 ELSE
                       public.package_paid(p)
                       - CASE WHEN i.is_pkp_at_issue THEN l.vat_recognised_amount - p.vat_reversed_amount
                                 - coalesce((SELECT sum(ss.vat_recognised_amount) FROM public.package_sessions ss WHERE ss.tenant_id = p.tenant_id AND ss.package_id = p.id AND ss.state = 'redeemed'), 0)
                              ELSE 0 END
                       - coalesce((SELECT sum(ss.allocated_value) FROM public.package_sessions ss WHERE ss.tenant_id = p.tenant_id AND ss.package_id = p.id AND ss.state = 'redeemed'), 0)
                       + coalesce((SELECT sum(public.kasir_line_paid(dl.tenant_id, dl.id) - dl.moved_to_balance - (dl.vat_recognised_amount - dl.vat_reversed_amount))
                                     FROM public.invoice_lines dl JOIN public.package_substitutions u ON u.tenant_id = dl.tenant_id AND u.id = dl.substitution_id
                                     JOIN public.package_sessions ss ON ss.tenant_id = u.tenant_id AND ss.id = u.session_id
                                    WHERE u.tenant_id = p.tenant_id AND u.package_id = p.id AND ss.state <> 'redeemed'), 0) END expect_v
                FROM public.packages p CROSS JOIN LATERAL (SELECT x.vat_recognised_amount FROM public.invoice_lines x WHERE x.tenant_id = p.tenant_id AND x.id = p.invoice_line_id OFFSET 0) l
                CROSS JOIN LATERAL (SELECT x.is_pkp_at_issue FROM public.invoices x WHERE x.tenant_id = p.tenant_id AND x.id = p.invoice_id OFFSET 0) i
                LEFT JOIN (SELECT m.object_id, sum(m.amount) v FROM sl_sum m WHERE m.ledger = 'package_liability' GROUP BY m.object_id) lg ON lg.object_id = p.id
               WHERE p.tenant_id = a.tenant_id) k) END,
    -- object level per recipient: the ledger per staff vs Σ entitlements + adjustments − Σ paid lines ≤ p_to; and at each paid batch the
    -- batch line's carry-forward identity (net − carry out = gross + adjustments − carry in) and the carry-in equal to the previous paid
    -- line's carry-out
    'commission_payable', (SELECT jsonb_build_object('level', 'object', 'checked', count(*),
        'mismatches', count(*) FILTER (WHERE r.ledger_v <> r.expect_v),
        'carry_forward_mismatches', (SELECT count(*) FROM public.payout_batch_lines bl JOIN public.payout_batches pb ON pb.tenant_id = bl.tenant_id AND pb.id = bl.batch_id
              WHERE bl.tenant_id = a.tenant_id AND pb.state = 'paid' AND pb.paid_at < v_end
                AND (bl.net_payable - bl.carry_forward_out <> bl.gross + bl.adjustments - bl.carry_forward_in
                     -- the writer's carry-in (commission_carry_in, 0102): the latest earlier batch line of the staff member, whatever that batch's
                     -- state, unless its remainder had become a staff receivable when this batch was submitted (B-21)
                     -- P11: what every line submitted before it left open, less what the owner had decided by then
                     OR bl.recovered IS NOT NULL AND bl.carry_forward_in <> coalesce((SELECT sum(pl.carry_forward_out - pl.carry_forward_in) FROM public.payout_batch_lines pl JOIN public.payout_batches pp ON pp.tenant_id = pl.tenant_id AND pp.id = pl.batch_id
                                                                                       WHERE pl.tenant_id = bl.tenant_id AND pl.staff_id = bl.staff_id AND pp.submitted_at < pb.submitted_at), 0)
                                                                         - coalesce((SELECT sum(de.amount) FROM public.staff_debt_entries de WHERE de.tenant_id = bl.tenant_id AND de.staff_id = bl.staff_id AND de.decided_at < pb.submitted_at), 0)
                                                                         - coalesce((SELECT sum(sr.amount) FROM public.staff_commission_receivables sr WHERE sr.tenant_id = bl.tenant_id AND sr.staff_id = bl.staff_id AND sr.state <> 'open' AND sr.closed_as IS NULL AND sr.decided_at < pb.submitted_at), 0)
                     OR bl.recovered IS NULL AND bl.carry_forward_in <> coalesce((SELECT CASE WHEN EXISTS (SELECT 1 FROM public.staff_commission_receivables sr
                                                                                   WHERE sr.tenant_id = pl.tenant_id AND sr.source_batch_line_id = pl.id
                                                                                     AND sr.created_at <= pb.submitted_at)
                                                                     THEN 0 ELSE pl.carry_forward_out END
                                                          FROM public.payout_batch_lines pl JOIN public.payout_batches pp ON pp.tenant_id = pl.tenant_id AND pp.id = pl.batch_id
                                                          WHERE pl.tenant_id = bl.tenant_id AND pl.staff_id = bl.staff_id AND pp.period_start < pb.period_start
                                                          ORDER BY pp.period_start DESC LIMIT 1), 0))))
        FROM (SELECT st.staff_id,
                     coalesce((SELECT sum(m.amount) FROM sl_sum m WHERE m.ledger = 'commission_payable' AND m.dim = st.staff_id::text), 0)
                       - coalesce((SELECT sum(m.amount) FROM sl_sum m WHERE m.ledger = 'staff_receivable' AND m.dim = st.staff_id::text), 0) ledger_v,
                     coalesce((SELECT sum(e.amount) FROM public.commission_entitlements e WHERE e.tenant_id = a.tenant_id AND e.staff_id = st.staff_id AND e.accrued_at < coalesce((v_ends ->> e.branch_id::text)::timestamptz, v_end)
                                AND (p_branch IS NULL OR e.branch_id = p_branch)), 0)
                     + coalesce((SELECT sum(x.amount) FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id AND x.staff_id = st.staff_id AND x.adjusted_at < coalesce((v_ends ->> x.branch_id::text)::timestamptz, v_end)
                                AND (p_branch IS NULL OR x.branch_id = p_branch)), 0)
                     - CASE WHEN p_branch IS NULL THEN coalesce((SELECT sum(bl.net_payable) FROM public.payout_batch_lines bl JOIN public.payout_batches pb ON pb.tenant_id = bl.tenant_id AND pb.id = bl.batch_id
                                WHERE bl.tenant_id = a.tenant_id AND bl.staff_id = st.staff_id AND pb.state = 'paid' AND pb.paid_at < v_end), 0)
                            ELSE coalesce((SELECT sum(bb.earned - bb.lowered - bb.recovered) FROM public.payout_batch_branches bb JOIN public.payout_batches pb ON pb.tenant_id = bb.tenant_id AND pb.id = bb.batch_id
                                            WHERE bb.tenant_id = a.tenant_id AND bb.staff_id = st.staff_id AND bb.branch_id = p_branch AND pb.state = 'paid' AND pb.paid_at < v_end), 0) END
                     -- P11: what the owner decided (collected or waived) is no longer owed back
                     + coalesce((SELECT sum(de.amount) FROM public.staff_debt_entries de WHERE de.tenant_id = a.tenant_id AND de.staff_id = st.staff_id AND (p_branch IS NULL OR de.branch_id = p_branch)
                                  AND coalesce(de.received_on, public.tax_local_date(a.tenant_id, de.decided_at, NULL)) <= p_to), 0)
                     + CASE WHEN v_split AND p_branch IS NULL THEN coalesce((SELECT sum(sr.amount) FROM public.staff_commission_receivables sr WHERE sr.tenant_id = a.tenant_id AND sr.staff_id = st.staff_id AND sr.state <> 'open'
                                  AND sr.closed_as IS NULL AND sr.decided_at < v_end), 0) ELSE 0 END expect_v
                FROM (SELECT DISTINCT e.staff_id FROM public.commission_entitlements e WHERE e.tenant_id = a.tenant_id
                      UNION SELECT DISTINCT x.staff_id FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id) st) r),
    -- identity + cross-ledger invariant: every real receipt by method equals its allocations by target plus what is unallocated, and the
    -- inter-branch clearing nets to zero tenant-wide
    'receipts', (SELECT jsonb_build_object('level', 'identity', 'received', coalesce(sum(y.amount), 0)::bigint,
        'allocated', coalesce(sum(coalesce(al.s, 0)), 0)::bigint,
        'unallocated', coalesce(sum(y.amount - coalesce(al.s, 0)), 0)::bigint,
        'mismatches', count(*) FILTER (WHERE coalesce(al.s, 0) > y.amount),
        'ledger_mismatch', coalesce(sum(y.amount) FILTER (WHERE y.method <> 'balance'), 0)
                           <> coalesce((SELECT sum(m.amount) FROM sl_sum m WHERE m.ledger IN ('cash_bank','gateway_clearing') AND m.term = 'receipt'), 0))
        FROM public.payments y LEFT JOIN LATERAL (SELECT sum(x.amount) s FROM public.payment_allocations x WHERE x.tenant_id = y.tenant_id AND x.payment_id = y.id) al ON true
       WHERE y.tenant_id = a.tenant_id AND NOT y.is_simulated AND y.received_at < coalesce((v_ends ->> y.branch_id::text)::timestamptz, v_end) AND (p_branch IS NULL OR y.branch_id = p_branch)),
    'inter_branch', jsonb_build_object('level', 'identity', 'expected', 0),
    'cash_bank', jsonb_build_object('level', 'identity'), 'gateway_clearing', jsonb_build_object('level', 'identity'),
    'paid_not_delivered', jsonb_build_object('level', 'identity'), 'vat', jsonb_build_object('level', 'identity'))
    -- P11: per person, corrections of paid commission that no paid batch holds yet, plus what the paid lines left open, less the decisions
    || CASE WHEN v_split AND p_branch IS NULL AND v_first > clock_timestamp() THEN jsonb_build_object('staff_receivable', (SELECT jsonb_build_object('level', 'object', 'checked', count(*), 'mismatches', count(*) FILTER (WHERE r.ledger_v <> r.expect_v))
        FROM (SELECT coalesce((SELECT sum(m.amount) FROM sl_sum m WHERE m.ledger = 'staff_receivable' AND m.dim = st.staff_id::text), 0) ledger_v,
                     coalesce((SELECT -sum(x.amount) FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id AND x.staff_id = st.staff_id AND (x.after_payout OR public.commission_entitlement_paid(x.tenant_id, x.entitlement_id))
                                AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i JOIN public.payout_batches pb ON pb.tenant_id = i.tenant_id AND pb.id = i.batch_id AND pb.state = 'paid' WHERE i.tenant_id = x.tenant_id AND i.adjustment_id = x.id)), 0)
                     + coalesce((SELECT sum(bl.carry_forward_out - bl.carry_forward_in) FROM public.payout_batch_lines bl JOIN public.payout_batches pb ON pb.tenant_id = bl.tenant_id AND pb.id = bl.batch_id AND pb.state = 'paid'
                                  WHERE bl.tenant_id = a.tenant_id AND bl.staff_id = st.staff_id), 0)
                     - coalesce((SELECT sum(de.amount) FROM public.staff_debt_entries de WHERE de.tenant_id = a.tenant_id AND de.staff_id = st.staff_id), 0)
                     - coalesce((SELECT sum(sr.amount) FROM public.staff_commission_receivables sr WHERE sr.tenant_id = a.tenant_id AND sr.staff_id = st.staff_id AND sr.state <> 'open' AND sr.closed_as IS NULL), 0) expect_v
                FROM (SELECT DISTINCT x.staff_id FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id) st) r)) ELSE '{}'::jsonb END,
    -- the expiry slice of K5 (dashboard_kpi k5, packages_expiring_30) from the same movements, so a page that shows both reads the sub-ledger once
    (SELECT coalesce(sum(m.amount), 0)::bigint FROM sl_sum m CROSS JOIN LATERAL (SELECT public.package_end_at(x, p_to) AS ends FROM public.packages x WHERE x.tenant_id = a.tenant_id AND x.id = m.object_id OFFSET 0) pk
        WHERE m.ledger = 'package_liability' AND pk.ends > p_to AND pk.ends <= p_to + 30),
    coalesce((SELECT jsonb_object_agg(s.id, s.display_name) FROM public.staff s WHERE s.tenant_id = a.tenant_id
                 AND s.id::text IN (SELECT m.dim FROM sl_sum m WHERE m.ledger IN ('commission_payable','staff_receivable'))), '{}'::jsonb)
    INTO v_ledgers, v_checks, v_expiring, v_staff;
  -- VAT state: PKP at any time up to p_to, completeness against the cutover, and the D-A facts recorded per PKP month of the period
  v_pkp_ever := EXISTS (SELECT 1 FROM public.tax_profile_changes c WHERE c.tenant_id = a.tenant_id AND c.is_pkp AND c.changed_at < v_end);
  SELECT coalesce(jsonb_agg(jsonb_build_object('period', m.p, 'pkp', public.tax_pkp_at(a.tenant_id, least(v_end, ((m.p || '-01')::date + interval '1 month')::timestamp AT TIME ZONE v_tz) - interval '1 microsecond', NULL),
            'input_recorded', EXISTS (SELECT 1 FROM public.vat_input_credits c WHERE c.tenant_id = a.tenant_id AND c.tax_period = m.p),
            'paid_recorded', EXISTS (SELECT 1 FROM public.vat_payments x WHERE x.tenant_id = a.tenant_id AND x.tax_period = m.p)) ORDER BY m.p), '[]'::jsonb)
    INTO v_periods
    FROM (SELECT DISTINCT to_char(g, 'YYYY-MM') p FROM generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g) m;
  RETURN jsonb_build_object('role', a.role, 'from', p_from, 'to', p_to, 'branch_id', p_branch, 'can_record_vat', a.role = 'finance',
    'can_export', a.role IN ('owner','finance'),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'code', b.code) ORDER BY b.name) FROM public.branches b WHERE b.tenant_id = a.tenant_id), '[]'::jsonb),
    'ledgers', v_ledgers, 'checks', v_checks,
    'packages_expiring_30', v_expiring,
    'vat', jsonb_build_object('pkp_ever', v_pkp_ever, 'cutover_at', v_cut,
      -- the VAT closing / opening is claimed only when it includes no undatable pre-cutover movement (per-object residue rule, Panel 2 R1)
      'closing_complete', (v_ledgers -> 'vat' ->> 'closing_complete')::boolean, 'opening_complete', (v_ledgers -> 'vat' ->> 'opening_complete')::boolean,
      'periods', v_periods,
      'input_credits', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'period', c.tax_period, 'amount', c.amount, 'effective_on', c.effective_on,
                                   'evidence_ref', c.evidence_ref, 'reason', c.reason, 'recorded_at', c.recorded_at) ORDER BY c.recorded_at DESC)
                                 FROM public.vat_input_credits c WHERE c.tenant_id = a.tenant_id AND c.effective_on BETWEEN p_from AND p_to), '[]'::jsonb),
      'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'period', x.tax_period, 'amount', x.amount, 'paid_on', x.paid_on,
                              'ntpn', x.ntpn, 'reason', x.reason, 'recorded_at', x.recorded_at) ORDER BY x.recorded_at DESC)
                            FROM public.vat_payments x WHERE x.tenant_id = a.tenant_id AND x.paid_on BETWEEN p_from AND p_to), '[]'::jsonb)),
    'staff', v_staff,
    'aging', CASE WHEN v_end > clock_timestamp() THEN (SELECT jsonb_build_object(
        'd0_30', coalesce(sum(o) FILTER (WHERE age <= 30), 0), 'd31_60', coalesce(sum(o) FILTER (WHERE age BETWEEN 31 AND 60), 0),
        'd61_90', coalesce(sum(o) FILTER (WHERE age BETWEEN 61 AND 90), 0), 'd90', coalesce(sum(o) FILTER (WHERE age > 90), 0))
        FROM (SELECT r.amount - r.collected_amount - r.written_off_amount o, (p_to - public.tax_local_date(r.tenant_id, r.created_at, r.branch_id)) age
                FROM public.receivables r WHERE r.tenant_id = a.tenant_id AND r.state = 'open' AND (p_branch IS NULL OR r.branch_id = p_branch)) x) END);
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.dashboard_kpi(p_kpi text, p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid, p_detail boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
AS $function$
DECLARE
  -- 07 "Dashboards": owner, admin pusat, manager (own branch), finance full; auditor read; marketing K13; purchasing and pharmacist K18;
  -- central CS K13 (PR-33e). K5 keeps the sub-ledger readers' roles (owner, finance, auditor).
  v_roles text[] := CASE p_kpi
    WHEN 'k5' THEN ARRAY['owner','finance','auditor']
    WHEN 'k13' THEN ARRAY['owner','admin_pusat','manager','finance','auditor','central_cs','marketing']
    WHEN 'k14' THEN ARRAY['owner','admin_pusat','manager','finance','auditor','central_cs','marketing']
    WHEN 'k18' THEN ARRAY['owner','admin_pusat','manager','finance','auditor','purchasing','pharmacist']
    ELSE ARRAY['owner','admin_pusat','manager','finance','auditor'] END;
  a record;
  t uuid;
  v_now timestamptz := clock_timestamp();
  v_extra jsonb;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  IF p_kpi IS NULL OR p_kpi NOT IN ('k1','k2','k3','k4','k5','k6','k7','k8','k9','k10','k11','k12','k13','k14','k15','k16','k17','k18') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kpi' USING ERRCODE = '22023';
  END IF;
  a := public.dashboard_actor(v_roles, p_branch);
  t := a.tenant_id;
  PERFORM public.subledger_period_ok(p_from, p_to);
  -- every instant whose local day can be in [p_from, p_to] in any time zone (0186, kpi_k2_facts): an index range; the exact local day decides below
  v_lo := (p_from - 1)::timestamp AT TIME ZONE 'UTC';
  v_hi := (p_to + 2)::timestamp AT TIME ZONE 'UTC';
  CREATE TEMP TABLE IF NOT EXISTS pg_temp.dash_f (branch_id uuid, day date, dim text, amount bigint, money boolean, source_kind text, source_id uuid,
                                                  grp1 text, grp2 text, refs jsonb) ON COMMIT DROP;
  TRUNCATE pg_temp.dash_f;

  -- K1 Uang masuk: payments received (not simulated, not balance usage) − cash refunds (the cash entry of a paid refund, a refunded DP);
  -- by payment / refund local date, branch where paid
  IF p_kpi = 'k1' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT f.branch_id, f.day, f.dim, f.amount, true, f.source_kind, f.source_id, NULL, NULL FROM public.kpi_k1_facts(t, p_from, p_to) f;
  END IF;

  -- K2 Layanan selesai (and the K2 part of K7): the delivered net value the sub-ledger already derives at performance (a counted single
  -- treatment's line, a handed product's line, a charged consultation fee; T-104) + redeemed package sessions at their VAT-exclusive
  -- allocated value (BILL-7), by performance local date, executing branch.
  -- 0186: only the performances of [p_from, p_to] are read (subledger_performance).
  IF p_kpi IN ('k2','k7') THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT f.branch_id, f.day, f.dim, f.amount, true, f.source_kind, f.source_id, NULL, NULL FROM public.kpi_k2_facts(t, p_from, p_to) f;
  END IF;

  -- K3 Penjualan: lines of issued invoices after discount, excl. VAT (frozen at issue), by issue local date, selling branch; − the cancelled
  -- unpaid package remainder (net share) in the month of the close; − refunded sale value (net of reversed VAT) in the month of the refund.
  -- A voided invoice is excluded entirely.
  IF p_kpi = 'k3' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, (i.issued_at AT TIME ZONE b.timezone)::date, CASE WHEN pk.id IS NULL THEN 'line' ELSE 'package' END,
           l.line_total - l.vat_amount, true, 'invoice_line', l.id, NULL, NULL
      FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
      JOIN public.branches b ON b.tenant_id = l.tenant_id AND b.id = l.branch_id
      LEFT JOIN public.packages pk ON pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id
     WHERE l.tenant_id = t AND i.issued_at >= v_lo AND i.issued_at < v_hi
    UNION ALL
    SELECT pk.sold_branch_id, public.tax_local_date(t, pk.closed_at, pk.sold_branch_id), 'cancelled_remainder',
           -((pk.remainder_cancelled * (l.line_total - l.vat_amount)) / l.line_total), true, 'package', pk.id, NULL, NULL
      FROM public.packages pk JOIN public.invoice_lines l ON l.tenant_id = pk.tenant_id AND l.id = pk.invoice_line_id
      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
     WHERE pk.tenant_id = t AND pk.remainder_cancelled > 0 AND l.line_total > 0 AND pk.closed_at >= v_lo AND pk.closed_at < v_hi
    UNION ALL
    -- 0313: the unpaid part of an item taken off a bill, by the day it was taken off, as in report_sale_facts (its paid part is the refund below)
    SELECT l.branch_id, public.tax_local_date(t, k.taken_at, l.branch_id), 'cancelled_remainder',
           -((k.cancelled_amount * (l.line_total - l.vat_amount)) / l.line_total), true, 'invoice_line_take_off', k.id, NULL, NULL
      FROM public.invoice_line_take_offs k JOIN public.invoice_lines l ON l.tenant_id = k.tenant_id AND l.id = k.invoice_line_id
      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
     WHERE k.tenant_id = t AND k.cancelled_amount > 0 AND l.line_total > 0 AND k.taken_at >= v_lo AND k.taken_at < v_hi
    UNION ALL
    SELECT l.branch_id, public.tax_local_date(t, r.paid_at, l.branch_id), 'refund', -(r.amount - r.vat_reversed), true, 'refund', r.id, NULL, NULL
      FROM public.refunds r JOIN public.invoice_lines l ON l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id
      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
     WHERE r.tenant_id = t AND r.state = 'paid' AND r.paid_at >= v_lo AND r.paid_at < v_hi;
  END IF;

  -- K4 Piutang at p_to (Panel 2 decision 1 (b)): open patient receivables (amount − collections − write-offs up to p_to), aged from
  -- the oldest bill they hold (0235, LEDGER-33; an opening balance from its own date; receivables.created_at for a p_to before kpi_definition_since); plus the unpaid part of lines on issued invoices of visits closed by p_to, aged from invoices.issued_at.
  -- Unpaid package remainders and in-progress visits are excluded. dim = aging bucket (0-30, 31-60, 61-90, >90 days at p_to); branch of the
  -- invoice / receivable. r3 (review 3ba1bf52 F2; Sol 2026-11-20): every subtraction is a DATED fact up to p_to, so a later fact never
  -- changes an earlier report — real allocations (created_at), applied deposits (decided_at), conversions (the receivable's created_at), and
  -- a cancellation by its writer's dated fact. One writer of a closed visit line's cancelled_amount (0121 interrupted_to_balance,
  -- addition branch) posts balance_entries 'from_interrupted_treatment' with source = the execution of the line's plan item on this visit;
  -- its created_at dates the cancellation (package_close_do cancels a package line or a substitution difference line, neither a visit line).
  -- 0252: Batalkan Item (invoice_line_take_off) is the second writer; each take-off is dated by its own taken_at, several may stand on one line.
  -- A cancelled_amount no dated fact explains is never valued: K4 is then incomplete (no total, no aging; extra.undated_cancellations).
  IF p_kpi = 'k4' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH lc AS MATERIALIZED (
      SELECT l.id AS line_id, l.cancelled_amount,
             (SELECT min(b.created_at) FROM public.treatment_executions e
                JOIN public.balance_entries b ON b.tenant_id = e.tenant_id AND b.kind = 'from_interrupted_treatment' AND b.source_kind = 'treatment_execution' AND b.source_id = e.id
               WHERE e.tenant_id = l.tenant_id AND e.visit_id = i.visit_id AND e.plan_item_id = l.plan_item_id) AS cancelled_at
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
       WHERE l.tenant_id = t AND l.cancelled_amount > 0 AND l.plan_item_id IS NOT NULL AND i.visit_id IS NOT NULL),
    -- 0187: `at <= p_to` in a branch is `at` before the end of p_to there; each subtraction is summed once per line / receivable
    bt AS (SELECT b.id, b.timezone AS tz, (p_to + 1)::timestamp AT TIME ZONE b.timezone AS till FROM public.branches b WHERE b.tenant_id = t),
    tk AS MATERIALIZED (SELECT k.invoice_line_id AS id, sum(k.cancelled_amount) AS s, coalesce(sum(k.cancelled_amount) FILTER (WHERE k.taken_at < b.till), 0) AS till
             FROM public.invoice_line_take_offs k JOIN bt b ON b.id = k.branch_id WHERE k.tenant_id = t GROUP BY 1),
    rv AS MATERIALIZED (SELECT r.id, r.branch_id, r.created_at, r.amount, b.tz,
                  CASE WHEN p_to >= public.kpi_definition_since('k4') THEN
                    CASE WHEN r.is_opening THEN (SELECT min(f.effective_date) FROM public.import_opening_facts f WHERE f.tenant_id = r.tenant_id AND f.entity_id = r.id)
                         ELSE (SELECT min((i.issued_at AT TIME ZONE b.tz)::date) FROM public.receivable_lines rl JOIN public.invoice_lines il ON il.tenant_id = rl.tenant_id AND il.id = rl.invoice_line_id
                                 JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id WHERE rl.tenant_id = r.tenant_id AND rl.receivable_id = r.id) END END AS billed
             FROM public.receivables r JOIN bt b ON b.id = r.branch_id WHERE r.tenant_id = t AND r.created_at < b.till AND r.state <> 'opening_reversed'), -- 0245: a debt of an import that was undone was never owed, as in the receivables ledger
    co AS MATERIALIZED (SELECT c.receivable_id AS id, sum(c.amount) AS s FROM public.receivable_collections c JOIN bt b ON b.id = c.branch_id
            WHERE c.tenant_id = t AND c.received_at < b.till GROUP BY 1),
    wo AS MATERIALIZED (SELECT w.receivable_id AS id, sum(w.amount) AS s FROM public.write_offs w JOIN bt b ON b.id = w.branch_id
            WHERE w.tenant_id = t AND w.created_at < b.till GROUP BY 1),
    pd AS MATERIALIZED (SELECT pa.invoice_line_id AS id, sum(pa.amount) AS s FROM public.payment_allocations pa JOIN bt b ON b.id = pa.branch_id
            WHERE pa.tenant_id = t AND pa.invoice_line_id IS NOT NULL AND NOT pa.is_simulated AND pa.created_at < b.till GROUP BY 1),
    dp AS MATERIALIZED (SELECT d.applied_line_id AS id, sum(d.amount) AS s FROM public.booking_deposits d JOIN bt b ON b.id = d.branch_id
            WHERE d.tenant_id = t AND d.applied_line_id IS NOT NULL AND d.state = 'applied' AND d.decided_at < b.till GROUP BY 1),
    rc AS MATERIALIZED (SELECT rl.invoice_line_id AS id, sum(rl.amount) AS s FROM public.receivable_lines rl JOIN rv ON rv.id = rl.receivable_id WHERE rl.tenant_id = t GROUP BY 1),
    x AS (
      SELECT rv.branch_id, least(rv.billed, (rv.created_at AT TIME ZONE rv.tz)::date) AS day, 'receivable'::text AS sk, rv.id AS sid,
             rv.amount - coalesce(co.s, 0) - coalesce(wo.s, 0) AS owed
        FROM rv LEFT JOIN co ON co.id = rv.id LEFT JOIN wo ON wo.id = rv.id
      UNION ALL
      SELECT l.branch_id, (i.issued_at AT TIME ZONE lb.tz)::date, CASE WHEN l.cancelled_amount > coalesce(tk.s, 0) AND lc.cancelled_at IS NULL THEN 'undated' ELSE 'invoice_line' END, l.id,
             l.line_total - coalesce(tk.till, 0) - CASE WHEN lc.cancelled_at < lb.till THEN l.cancelled_amount - coalesce(tk.s, 0) ELSE 0 END - coalesce(pd.s, 0) - coalesce(dp.s, 0) - coalesce(rc.s, 0)
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
        JOIN public.visits v ON v.tenant_id = i.tenant_id AND v.id = i.visit_id
        JOIN bt vb ON vb.id = v.branch_id AND v.closed_at < vb.till
        JOIN bt lb ON lb.id = l.branch_id
        LEFT JOIN lc ON lc.line_id = l.id LEFT JOIN tk ON tk.id = l.id LEFT JOIN pd ON pd.id = l.id LEFT JOIN dp ON dp.id = l.id LEFT JOIN rc ON rc.id = l.id
       WHERE l.tenant_id = t
         AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id))
    SELECT x.branch_id, x.day, CASE WHEN x.sk = 'undated' THEN 'undated' WHEN p_to - x.day <= 30 THEN '0-30' WHEN p_to - x.day <= 60 THEN '31-60' WHEN p_to - x.day <= 90 THEN '61-90' ELSE '>90' END,
           x.owed, true, x.sk, x.sid, NULL, NULL, NULL::jsonb
      FROM x WHERE x.owed > 0 OR x.sk = 'undated';
  END IF;

  -- K5 Kewajiban prabayar at p_to: paid-not-delivered + package liability + patient balance + booking DP, from the T-104 sub-ledger
  -- movements up to p_to (branch view = where the liability arose); expiry slice: the package liability of packages whose validity ends
  -- within 30 days after p_to; `incomplete` rows count movements inside a pre-cutover residue (the roll-forward's completeness rule).
  IF p_kpi = 'k5' THEN
    -- 0187: only these four ledgers are computed; without p_detail one row per (branch, ledger, package), dated p_to, is kept
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH m AS MATERIALIZED (
      SELECT x.* FROM public.subledger_movements(t, ARRAY['paid_not_delivered','package_liability','patient_balance','booking_dp']) x WHERE x.day <= p_to)
    SELECT m.branch_id, m.day, m.ledger, m.amount, true, m.source_kind, m.source_id, m.object_kind, m.object_id::text, NULL::jsonb FROM m WHERE p_detail
    UNION ALL
    SELECT m.branch_id, p_to, m.ledger, sum(m.amount)::bigint, true, NULL, NULL, m.object_kind, CASE WHEN m.ledger = 'package_liability' THEN m.object_id END::text, NULL
      FROM m WHERE NOT p_detail GROUP BY m.branch_id, m.ledger, m.object_kind, CASE WHEN m.ledger = 'package_liability' THEN m.object_id END
    UNION ALL
    SELECT m.branch_id, m.day, 'incomplete', 1, false, m.source_kind, m.source_id, NULL, NULL, NULL FROM m WHERE m.incomplete;
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT f.branch_id, f.day, 'packages_expiring_30', f.amount, false, f.source_kind, f.source_id, f.grp1, f.grp2
      FROM pg_temp.dash_f f JOIN public.packages pk ON pk.tenant_id = t AND pk.id = f.grp2::uuid CROSS JOIN LATERAL (SELECT public.package_end_at(pk, p_to) AS ends OFFSET 0) y
     WHERE f.dim = 'package_liability' AND f.grp1 = 'package' AND y.ends > p_to AND y.ends <= p_to + 30;
  END IF;

  -- K6 Paket kedaluwarsa ke saldo: paid-unused value moved to balance at expiry, by close local date, selling branch
  IF p_kpi = 'k6' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT pk.sold_branch_id, public.tax_local_date(t, pk.closed_at, pk.sold_branch_id), 'expired_to_balance', pk.paid_unused_moved, true, 'package', pk.id, NULL, NULL
      FROM public.packages pk WHERE pk.tenant_id = t AND pk.state = 'expired' AND pk.paid_unused_moved > 0 AND pk.closed_at >= v_lo AND pk.closed_at < v_hi;
  END IF;

  -- K7 Kontribusi = K2 − material cost − product cost (moving-average movement values) − performer commission (entitlements and their
  -- adjustments), executing branch. Flags (counts, not money): `estimasi` = a bulk-estimated consumption line (0079), `uncosted` = a
  -- movement valued without a known cost (A-13: "biaya belum lengkap"), never shown as zero cost.
  IF p_kpi = 'k7' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT m.branch_id, public.tax_local_date(t, m.created_at, m.branch_id), CASE m.kind WHEN 'consume' THEN 'material_cost' ELSE 'product_cost' END,
           v.value, true, 'stock_movement', m.id, NULL, NULL
      FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
     WHERE m.tenant_id = t AND m.created_at >= v_lo AND m.created_at < v_hi AND (m.kind = 'consume' AND m.source_kind = 'material_consumption' OR m.kind = 'dispense' AND m.source_kind = 'dispensing')
    UNION ALL
    SELECT m.branch_id, public.tax_local_date(t, m.created_at, m.branch_id), 'uncosted', 1, false, 'stock_movement', m.id, NULL, NULL
      FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
     WHERE m.tenant_id = t AND m.created_at >= v_lo AND m.created_at < v_hi AND v.uncosted_qty <> 0
       AND (m.kind = 'consume' AND m.source_kind = 'material_consumption' OR m.kind = 'dispense' AND m.source_kind = 'dispensing')
    UNION ALL
    SELECT c.branch_id, public.tax_local_date(t, c.consumed_at, c.branch_id), 'estimasi', 1, false, 'material_consumption_line', x.id, NULL, NULL
      FROM public.material_consumption_lines x JOIN public.material_consumptions c ON c.tenant_id = x.tenant_id AND c.id = x.consumption_id
     WHERE x.tenant_id = t AND x.estimated AND c.consumed_at >= v_lo AND c.consumed_at < v_hi
    UNION ALL
    SELECT e.branch_id, public.tax_local_date(t, e.accrued_at, e.branch_id), 'performer_commission', -e.amount, true, 'commission_entitlement', e.id, NULL, NULL
      FROM public.commission_entitlements e JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
     WHERE e.tenant_id = t AND e.accrued_at >= v_lo AND e.accrued_at < v_hi AND c.contribution_type IN ('performer','assistant')
    UNION ALL
    SELECT x.branch_id, public.tax_local_date(t, x.adjusted_at, x.branch_id), 'performer_commission', -x.amount, true, 'commission_adjustment', x.id, NULL, NULL
      FROM public.commission_adjustments x JOIN public.commission_entitlements e ON e.tenant_id = x.tenant_id AND e.id = x.entitlement_id
      JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
     WHERE x.tenant_id = t AND x.adjusted_at >= v_lo AND x.adjusted_at < v_hi AND c.contribution_type IN ('performer','assistant');
  END IF;

  -- K8 Konsultasi jadi pembelian: consultation visits (a consultation-fee decision exists) and those waived by a qualifying purchase on
  -- that visit (BILL-4); visit check-in local date, visit branch
  IF p_kpi = 'k8' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT v.branch_id, public.tax_local_date(t, v.checked_in_at, v.branch_id), d.dim, 1, false, 'visit', v.id, NULL, NULL
      FROM public.consultation_fees f JOIN public.visits v ON v.tenant_id = f.tenant_id AND v.id = f.visit_id
      CROSS JOIN LATERAL (SELECT 'consultation' UNION ALL SELECT 'purchase' WHERE f.state = 'waived' AND f.waiver = 'purchase') d(dim)
     WHERE f.tenant_id = t AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi;
  END IF;

  -- K9 Rencana dipilih: plan items recommended (not removed) by recommendation local date, plan item branch; count and value (the branch
  -- price effective at the recommendation, else the version's normal price, × quantity); selected = on a confirmed selection within
  -- 30 / 60 / 90 days
  IF p_kpi = 'k9' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    WITH r AS (
      SELECT p.id, p.branch_id, public.tax_local_date(t, p.created_at, p.branch_id) AS day,
             p.qty * coalesce((SELECT bp.price FROM public.branch_prices bp WHERE bp.tenant_id = p.tenant_id AND bp.branch_id = p.branch_id AND bp.item_id = cv.item_id
                                  AND bp.state = 'active' AND bp.effective_from <= p.created_at ORDER BY bp.effective_from DESC LIMIT 1), cv.normal_price) AS value,
             (SELECT min(public.tax_local_date(t, s.confirmed_at, p.branch_id)) FROM public.selection_items si
                JOIN public.selections s ON s.tenant_id = si.tenant_id AND s.id = si.selection_id AND s.confirmed_at IS NOT NULL
               WHERE si.tenant_id = p.tenant_id AND si.plan_item_id = p.id) AS sel_day
        FROM public.plan_items p JOIN public.catalog_versions cv ON cv.tenant_id = p.tenant_id AND cv.id = p.catalog_version_id
       WHERE p.tenant_id = t AND p.created_at >= v_lo AND p.created_at < v_hi AND p.removed_at IS NULL)
    SELECT r.branch_id, r.day, d.dim, d.amount, false, 'plan_item', r.id, NULL, NULL
      FROM r CROSS JOIN LATERAL (
        SELECT 'recommended_count', 1::bigint UNION ALL SELECT 'recommended_value', r.value
        UNION ALL SELECT 'selected_' || w || '_count', 1 FROM unnest(ARRAY[30,60,90]) w WHERE r.sel_day IS NOT NULL AND r.sel_day - r.day <= w
        UNION ALL SELECT 'selected_' || w || '_value', r.value FROM unnest(ARRAY[30,60,90]) w WHERE r.sel_day IS NOT NULL AND r.sel_day - r.day <= w) d(dim, amount);
  END IF;

  -- K10 / K11: visits of the canonical patient (merges followed); the first visit in the tenant is "new". K11: new patients of the period
  -- with a completed (closed) later visit within the SET-22 second-visit window in force at the first visit (D-06), first-visit branch.
  IF p_kpi IN ('k10','k11') THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    -- 0187: only the patients with a visit in the window, with every visit of theirs (the merged records too): the first visit and the
    -- earliest completed later day decide
    WITH p AS (SELECT DISTINCT public.patient_canonical(t, x.patient_id) AS cp FROM (
                 SELECT DISTINCT y.patient_id FROM public.visits y JOIN public.branches b ON b.tenant_id = y.tenant_id AND b.id = y.branch_id
                  WHERE y.tenant_id = t AND y.checked_in_at >= v_lo AND y.checked_in_at < v_hi AND (y.checked_in_at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to) x),
         r AS (SELECT p.cp, p.cp AS pid FROM p WHERE public.patient_canonical(t, p.cp) = p.cp
               UNION ALL
               SELECT p.cp, m.merged_id FROM p JOIN public.patient_merges m ON m.tenant_id = t AND m.survivor_id = p.cp AND m.undone_at IS NULL),
         v AS (SELECT x.id, x.branch_id, x.checked_in_at, x.closed_at, (x.checked_in_at AT TIME ZONE b.timezone)::date AS day, r.cp
                 FROM r JOIN public.visits x ON x.tenant_id = t AND x.patient_id = r.pid JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id),
         o AS (SELECT v.*, row_number() OVER (PARTITION BY v.cp ORDER BY v.checked_in_at, v.id) AS n FROM v),
         s AS (SELECT o.cp, min(o.day) AS day FROM o WHERE o.n > 1 AND o.closed_at IS NOT NULL GROUP BY o.cp)
    SELECT o.branch_id, o.day, CASE WHEN o.n = 1 AND NOT EXISTS (SELECT 1 FROM r JOIN public.patients p ON p.tenant_id = t AND p.id = r.pid AND p.opening_batch_id IS NOT NULL AND NOT p.opening_reversed WHERE r.cp = o.cp) THEN 'new' ELSE 'returning' END, 1, false, 'visit', o.id, NULL, NULL FROM o WHERE p_kpi = 'k10' AND o.day BETWEEN p_from AND p_to
    UNION ALL
    SELECT o.branch_id, o.day, d.dim, 1, false, 'visit', o.id, NULL, NULL
      FROM o LEFT JOIN s ON s.cp = o.cp CROSS JOIN LATERAL (
        SELECT 'new' UNION ALL
        SELECT 'second_visit' WHERE s.day - o.day <= coalesce((public.setting_value_at('SET-22', NULL, o.checked_in_at) ->> 'kunjungan_kedua')::integer, 60)) d(dim)
     WHERE p_kpi = 'k11' AND o.n = 1 AND NOT EXISTS (SELECT 1 FROM r JOIN public.patients p ON p.tenant_id = t AND p.id = r.pid AND p.opening_batch_id IS NOT NULL AND NOT p.opening_reversed WHERE r.cp = o.cp) AND o.day BETWEEN p_from AND p_to;
  END IF;

  -- K12 Tidak datang / batal < 24 jam (Panel 2 decision 2 (b)): appointments by start local date, booking branch. Numerator = no_show + a
  -- cancel less than 24 hours before the start (fixed KPI window, not SET-10). Denominator = the appointments that stayed on the book: not
  -- rescheduled, not cancelled 24 hours or more before the start, not an expired hold (held).
  -- 0235 (rulebook 20, amends DEC-121): an appointment the clinic cancelled is in neither, at any time before the start; it is its own dim, clinic_cause
  -- (Kendala klinik) or doctor_decision (Keputusan dokter). A cancellation without a stored cause counts as before.
  IF p_kpi = 'k12' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT ap.branch_id, public.tax_local_date(t, ap.starts_at, ap.branch_id), d.dim, 1, false, 'appointment', ap.id, NULL, NULL
      FROM public.appointments ap CROSS JOIN LATERAL (
        SELECT 'booked' WHERE ap.cancel_cause IS NULL UNION ALL
        SELECT 'no_show' WHERE ap.state = 'no_show' UNION ALL
        SELECT 'late_cancel' WHERE ap.state = 'cancelled' AND ap.cancel_cause IS NULL
            AND NOT EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.decision_code = 'visited_not_served') UNION ALL
        SELECT CASE ap.cancel_cause WHEN 'doctor' THEN 'doctor_decision' ELSE 'clinic_cause' END WHERE ap.cancel_cause IS NOT NULL) d(dim)
     WHERE ap.tenant_id = t AND ap.starts_at >= v_lo AND ap.starts_at < v_hi AND ap.state NOT IN ('rescheduled','held')
       AND NOT (ap.state = 'cancelled' AND ap.cancel_cause IS NULL AND ap.state_changed_at <= ap.starts_at - interval '24 hours');
  END IF;

  -- K14 Respons lead (Panel 2 decision 3 (a)): leads created inside the branch's opening hours (branch_is_open: weekly hours minus
  -- closures), by creation local date, lead branch; minutes to first response. Median and both on-time shares in `extra`: within 15 minutes
  -- (Appendix A literal) and within SET-20 (tenant SLA at creation). A lead without a branch or a response yet is counted as unanswered.
  -- r3 (review 3ba1bf52 F7) / r4 (re-review 3dcdb005 #2): amount = elapsed MICROSECONDS internally (timestamptz precision, lossless), so
  -- the thresholds compare exactly (<= 900 s, <= SET-20 × 60 s) and the median is taken before rounding; the public unit of the K14 amounts
  -- (by_dim / by_branch / rows) stays SECONDS (fraction kept), converted once at serialization; minutes only for display.
  IF p_kpi = 'k14' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, public.tax_local_date(t, l.created_at, l.branch_id), CASE WHEN l.first_response_at IS NULL THEN 'unanswered' ELSE 'answered' END,
           CASE WHEN l.first_response_at IS NULL THEN NULL ELSE (extract(epoch FROM l.first_response_at - l.created_at) * 1000000)::bigint END, false, 'lead', l.id,
           coalesce((public.setting_value_at('SET-20', NULL, l.created_at))::text, '15'), NULL
      FROM public.leads l WHERE l.tenant_id = t AND l.created_at >= v_lo AND l.created_at < v_hi AND l.branch_id IS NOT NULL AND public.branch_is_open(l.branch_id, l.created_at);
  END IF;

  -- K15 Utilisasi performer (Panel 2 decision 4 (b)): per performer and branch-local day, the union of booked intervals (appointments not
  -- cancelled, rescheduled, no-show or an expired hold) and executed intervals (finished counted executions), clipped to the day, ÷ rostered
  -- work minutes less breaks, leave dates excluded (target_scorecard's roster rule, 0103). Rows: dim `covered` / `rostered` minutes, grp1 =
  -- performer staff id. lazy: interval union in SQL per performer-day; a range_agg (PG14+) rewrite if it shows up in a measured read.
  -- r3 (review 3ba1bf52 F4/F6) / r4 (re-review 3dcdb005 #1): the roster is the branch's PERFORMERS only — a staff member for whom
  -- booking_eligible (0061: a role row without a named `assists` demotion, or a named performs / supervised row within the delegation
  -- floor) holds for at least one service version IN EFFECT on the shift's local date (from its activation, coalesce(decided_at,
  -- created_at), until the next active version's) of an item the branch offers (branch_services, the booking rule's offer; it keeps
  -- no history, so today's offer — lazy: a dated offer table if branch menus start changing mid-period). Idle eligible staff count; a
  -- staff member who only assists, a cashier or a manager is not performer capacity. Each row keeps its normalized minutes once;
  -- the contributing appointments / executions / shifts ride along as non-additive `refs` metadata.
  IF p_kpi = 'k15' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH perf AS (
      SELECT DISTINCT s.branch_id, s.staff_id, s.shift_date FROM public.staff_shifts s
        JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id
       WHERE s.tenant_id = t AND s.shift_date BETWEEN p_from AND p_to
         AND EXISTS (SELECT 1 FROM public.branch_services bs
                       JOIN public.catalog_items i ON i.tenant_id = bs.tenant_id AND i.id = bs.item_id AND i.kind = 'service'
                       JOIN public.catalog_versions v ON v.tenant_id = bs.tenant_id AND v.item_id = bs.item_id AND v.state IN ('active','superseded')
                      WHERE bs.tenant_id = t AND bs.branch_id = s.branch_id
                        AND coalesce(v.decided_at, v.created_at) < ((s.shift_date + 1)::timestamp AT TIME ZONE b.timezone)
                        AND NOT EXISTS (SELECT 1 FROM public.catalog_versions nx
                                         WHERE nx.tenant_id = v.tenant_id AND nx.item_id = v.item_id AND nx.version > v.version AND nx.state IN ('active','superseded')
                                           AND coalesce(nx.decided_at, nx.created_at) <= (s.shift_date::timestamp AT TIME ZONE b.timezone))
                        AND public.booking_eligible(t, s.branch_id, v.id, v.category, s.staff_id))),
    iv AS (
      SELECT ap.branch_id, ap.performer_staff_id AS staff, ap.starts_at AS s, ap.ends_at AS e, 'appointment'::text AS sk, ap.id AS sid
        FROM public.appointments ap WHERE ap.tenant_id = t AND ap.starts_at < v_hi AND ap.ends_at >= v_lo AND ap.state IN ('booked','confirmed','arrived')
      UNION ALL
      SELECT e.branch_id, e.performer_staff_id, e.started_at, e.finished_at, 'treatment_execution', e.id
        FROM public.treatment_executions e WHERE e.tenant_id = t AND e.state = 'finished' AND e.counted AND e.finished_at > e.started_at
         AND e.started_at < v_hi AND e.finished_at >= v_lo),
    dd AS (
      SELECT iv.branch_id, iv.staff, iv.sk, iv.sid, d::date AS day,
             greatest(iv.s, (d::date)::timestamp AT TIME ZONE b.timezone) AS s,
             least(iv.e, ((d::date) + 1)::timestamp AT TIME ZONE b.timezone) AS e
        FROM iv JOIN public.branches b ON b.tenant_id = t AND b.id = iv.branch_id
        CROSS JOIN LATERAL generate_series((iv.s AT TIME ZONE b.timezone)::date, ((iv.e - interval '1 microsecond') AT TIME ZONE b.timezone)::date, interval '1 day') d
       WHERE (iv.s AT TIME ZONE b.timezone)::date <= p_to AND ((iv.e - interval '1 microsecond') AT TIME ZONE b.timezone)::date >= p_from),
    ord AS (SELECT dd.*, max(dd.e) OVER (PARTITION BY dd.branch_id, dd.staff, dd.day ORDER BY dd.s, dd.e ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prev_e FROM dd),
    grp AS (SELECT ord.*, sum(CASE WHEN ord.prev_e IS NULL OR ord.s > ord.prev_e THEN 1 ELSE 0 END)
                            OVER (PARTITION BY ord.branch_id, ord.staff, ord.day ORDER BY ord.s, ord.e ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS g FROM ord),
    merged AS (SELECT grp.branch_id, grp.staff, grp.day, min(grp.s) AS s, max(grp.e) AS e FROM grp GROUP BY grp.branch_id, grp.staff, grp.day, grp.g)
    SELECT m.branch_id, m.day, 'covered', (sum(extract(epoch FROM m.e - m.s)) / 60)::bigint, false, 'performer_day', NULL::uuid, m.staff::text, NULL::text,
           (SELECT jsonb_agg(DISTINCT jsonb_build_object('source_kind', d.sk, 'source_id', d.sid)) FROM dd d
             WHERE d.branch_id = m.branch_id AND d.staff = m.staff AND d.day = m.day)
      FROM merged m GROUP BY m.branch_id, m.day, m.staff
    UNION ALL
    SELECT s.branch_id, s.shift_date, 'rostered',
           sum(CASE WHEN s.kind = 'work' THEN 1 ELSE -1 END
               * (extract(epoch FROM public.roster_instant(s.shift_date, s.ends, b.timezone) - public.roster_instant(s.shift_date, s.starts, b.timezone)))::bigint / 60)::bigint,
           false, 'performer_day', NULL::uuid, s.staff_id::text, NULL::text,
           jsonb_agg(jsonb_build_object('source_kind', 'staff_shift', 'source_id', s.id) ORDER BY s.starts, s.id)
      FROM public.staff_shifts s JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id
      JOIN perf ON perf.branch_id = s.branch_id AND perf.staff_id = s.staff_id AND perf.shift_date = s.shift_date
     WHERE s.tenant_id = t
       AND NOT EXISTS (SELECT 1 FROM public.staff_leave lv WHERE lv.tenant_id = s.tenant_id AND lv.staff_id = s.staff_id AND lv.cancelled_at IS NULL
                         AND s.shift_date BETWEEN lv.from_date AND lv.to_date)
     GROUP BY s.branch_id, s.shift_date, s.staff_id;
  END IF;

  -- K13 Konversi lead: leads by creation local date, lead branch; stages reached (booked, arrived, paid = converted); group 1 = source,
  -- group 2 = assignee staff id
  IF p_kpi = 'k13' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, public.tax_local_date(t, l.created_at, l.branch_id), d.dim, 1, false, 'lead', l.id, l.source, l.assignee_staff_id::text
      FROM public.leads l CROSS JOIN LATERAL (
        SELECT 'lead' UNION ALL SELECT 'booked' WHERE l.booked_at IS NOT NULL UNION ALL SELECT 'arrived' WHERE l.arrived_at IS NOT NULL
        UNION ALL SELECT 'paid' WHERE l.converted_at IS NOT NULL) d(dim)
     WHERE l.tenant_id = t AND l.created_at >= v_lo AND l.created_at < v_hi;
  END IF;

  -- K16 Lampiran produk: visits with a finished counted treatment, and those with a product line on an issued invoice of the visit
  IF p_kpi = 'k16' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT v.branch_id, public.tax_local_date(t, v.checked_in_at, v.branch_id), d.dim, 1, false, 'visit', v.id, NULL, NULL
      FROM public.visits v CROSS JOIN LATERAL (
        SELECT 'treatment_visit' UNION ALL
        SELECT 'with_product' WHERE EXISTS (
          SELECT 1 FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
            JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id
           WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND ci.kind = 'product')) d(dim)
     WHERE v.tenant_id = t AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi
       AND EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id
                                         AND e.state = 'finished' AND e.counted);
  END IF;

  -- K17 Komisi terutang (Panel 2 decision 5 (a); r3 review 3ba1bf52 F3, Sol 2026-11-20): owed at p_to from DATED movements, the
  -- commission_payable roll-forward (0121): entitlements (accrued_at) + adjustments (adjusted_at) + the net actually paid, signed negative,
  -- dated payout_batches.paid_at (payout_batch_lines.net_payable — carry-forward and staff receivables already inside the batch line, never
  -- subtracted again). dims accrued / adjusted / paid_net are money and sum to the owed total. The batches' CURRENT workflow state is not
  -- history (a rejection deletes a batch's items, 0102), so it is reported apart in extra.current_workflow (gross rupiah as of now,
  -- informational, never part of owed). grp1 = staff id, grp2 = contribution type (paid_net: '-', a batch line has none).
  IF p_kpi = 'k17' THEN
    -- 0187: refs carries the state of the row's batch now (extra.current_workflow). Without p_detail one row per (branch, part, staff, type,
    -- batch state) is kept, dated p_to for the period and the day before p_from for everything earlier.
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH x AS (
      SELECT e.branch_id, (e.accrued_at AT TIME ZONE b.timezone)::date AS day, 'accrued' AS dim, e.amount, 'commission_entitlement' AS sk, e.id AS sid,
             e.staff_id, c.contribution_type AS ct, pb.state
        FROM public.commission_entitlements e JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
        JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
        LEFT JOIN public.payout_batch_items bi ON bi.tenant_id = e.tenant_id AND bi.entitlement_id = e.id
        LEFT JOIN public.payout_batches pb ON pb.tenant_id = bi.tenant_id AND pb.id = bi.batch_id
       WHERE e.tenant_id = t AND e.amount <> 0 AND e.accrued_at < v_hi
      UNION ALL
      SELECT ad.branch_id, (ad.adjusted_at AT TIME ZONE b.timezone)::date, CASE WHEN ad.after_payout AND p_to >= public.kpi_definition_since('k17') THEN 'taken_back' ELSE 'adjusted' END, ad.amount, 'commission_adjustment', ad.id, ad.staff_id, c.contribution_type, pb.state
        FROM public.commission_adjustments ad JOIN public.commission_entitlements e ON e.tenant_id = ad.tenant_id AND e.id = ad.entitlement_id
        JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
        JOIN public.branches b ON b.tenant_id = ad.tenant_id AND b.id = ad.branch_id
        LEFT JOIN public.payout_batch_items bi ON bi.tenant_id = ad.tenant_id AND bi.adjustment_id = ad.id
        LEFT JOIN public.payout_batches pb ON pb.tenant_id = bi.tenant_id AND pb.id = bi.batch_id
       WHERE ad.tenant_id = t AND ad.amount <> 0 AND ad.adjusted_at < v_hi
      UNION ALL
      SELECT NULL::uuid, public.tax_local_date(t, pb.paid_at, NULL), 'paid_net', -l.net_payable, 'payout_batch', pb.id, l.staff_id, NULL, NULL
        FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
       WHERE pb.tenant_id = t AND pb.state = 'paid' AND l.net_payable > 0 AND (p_to >= public.kpi_definition_since('k17')) IS NOT TRUE
      UNION ALL -- P11 (rulebook 105): what the paid batches cleared of commission owed, what turned into a debt, and the staff debts
      SELECT m.branch_id, m.day, CASE WHEN m.ledger = 'staff_receivable' THEN 'staff_debt' WHEN m.term = 'moved' THEN 'moved' ELSE 'paid_net' END, m.amount, m.source_kind, m.source_id, m.object_id, NULL, NULL
        FROM public.subledger_movements(t, ARRAY['commission_payable','staff_receivable']) m
       WHERE p_to >= public.kpi_definition_since('k17') AND (m.ledger = 'staff_receivable' OR m.term IN ('paid','moved')))
    SELECT x.branch_id, x.day, x.dim, x.amount, true, x.sk, x.sid, x.staff_id::text, x.ct, to_jsonb(x.state) FROM x WHERE p_detail AND x.day <= p_to
    UNION ALL
    SELECT x.branch_id, CASE WHEN x.day >= p_from THEN p_to ELSE p_from - 1 END, x.dim, sum(x.amount)::bigint, true, NULL, NULL, x.staff_id::text, x.ct, to_jsonb(x.state)
      FROM x WHERE NOT p_detail AND x.day <= p_to GROUP BY x.branch_id, CASE WHEN x.day >= p_from THEN p_to ELSE p_from - 1 END, x.dim, x.staff_id, x.ct, x.state;
  END IF;

  -- K18 Risiko stok: now (dated p_to) — items whose fit quantity is below the branch minimum; fit batches expiring within the branch's
  -- SET-27 warning days; and, in the period, count lines with a variance on applied counts (by close local date)
  IF p_kpi = 'k18' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, p_to, 'below_min', 1, false, 'stock_item', l.item_id, NULL, NULL
      FROM public.stock_levels l
     WHERE l.tenant_id = t AND l.min_qty IS NOT NULL
       AND coalesce((SELECT sum(public.stock_fit_qty(b, v_now)) FROM public.stock_batches b
                      WHERE b.tenant_id = l.tenant_id AND b.branch_id = l.branch_id AND b.item_id = l.item_id), 0) < l.min_qty
    UNION ALL
    SELECT b.branch_id, p_to, 'expiring', 1, false, 'stock_batch', b.id, NULL, NULL
      FROM public.stock_batches b
     WHERE b.tenant_id = t AND b.quantity > 0 AND public.stock_unfit_reason(b, v_now) IS NULL
       AND b.expiry <= public.stock_local_date(t, b.branch_id, v_now)
                       + public.stock_expiry_days(t, b.branch_id, v_now)
    UNION ALL
    SELECT x.branch_id, public.tax_local_date(t, c.closed_at, c.branch_id), 'variance', 1, false, 'stock_count_line', x.id, NULL, CASE WHEN x.counted_qty < x.system_qty THEN 'short' ELSE 'surplus' END
      FROM public.stock_count_lines x JOIN public.stock_counts c ON c.tenant_id = x.tenant_id AND c.id = x.count_id
     WHERE x.tenant_id = t AND c.state = 'applied' AND c.closed_at >= v_lo AND c.closed_at < v_hi AND x.counted_qty IS NOT NULL AND x.counted_qty <> x.system_qty;
  END IF;

  -- the period (K4, K5 and K17 rows are a stock at p_to; K18's current rows are dated p_to) and the branch view
  IF p_kpi = 'k17' THEN  -- earned in the period: gross + adjustments with their date inside it (target_scorecard's commission_net)
    v_extra := jsonb_build_object('earned_net', (SELECT coalesce(sum(f.amount), 0)::bigint FROM pg_temp.dash_f f WHERE f.day BETWEEN p_from AND p_to
                                                   AND f.dim IN ('accrued','adjusted','taken_back') AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)),
      -- informational: gross rupiah of the entitlements / adjustments up to p_to by their batch's state NOW (not history; not owed)
      'current_workflow', (SELECT jsonb_build_object('as_of', v_now,
          'accrued', coalesce(sum(f.amount) FILTER (WHERE f.refs IS NULL OR f.refs #>> '{}' = 'draft'), 0)::bigint,
          'pending_approval', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'pending_approval'), 0)::bigint,
          'approved', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'approved'), 0)::bigint,
          'paid', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'paid'), 0)::bigint)
        FROM pg_temp.dash_f f
       WHERE f.dim IN ('accrued','adjusted','taken_back') AND f.day <= p_to AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)));
    IF p_to >= public.kpi_definition_since('k17') THEN
      v_extra := v_extra || (SELECT jsonb_build_object('since', public.kpi_definition_since('k17'), 'staff_debt', coalesce(sum(x.s), 0)::bigint,
          'staff_debt_by_staff', coalesce(jsonb_object_agg(x.g, x.s) FILTER (WHERE x.s <> 0), '{}'::jsonb))
        FROM (SELECT f.grp1 g, sum(f.amount)::bigint s FROM pg_temp.dash_f f WHERE f.dim = 'staff_debt' AND f.day <= p_to AND (a.branch_id IS NULL OR f.branch_id = a.branch_id) GROUP BY f.grp1) x);
      DELETE FROM pg_temp.dash_f f WHERE f.dim IN ('staff_debt','taken_back'); -- never part of commission owed
      UPDATE pg_temp.dash_f SET dim = 'adjusted' WHERE dim = 'moved';
    END IF;
  END IF;
  DELETE FROM pg_temp.dash_f f WHERE NOT (f.day BETWEEN p_from AND p_to OR p_kpi IN ('k4','k5','k17') AND f.day <= p_to)
                                  OR a.branch_id IS NOT NULL AND f.branch_id IS DISTINCT FROM a.branch_id;
  IF p_kpi = 'k14' THEN
    v_extra := (SELECT jsonb_build_object('leads', count(*), 'answered', count(f.amount),
                  'median_minutes', round((percentile_cont(0.5) WITHIN GROUP (ORDER BY f.amount) FILTER (WHERE f.amount IS NOT NULL) / 60000000.0)::numeric, 1),
                  'within_15m', count(*) FILTER (WHERE f.amount <= 900000000), 'within_sla', count(*) FILTER (WHERE f.amount <= f.grp1::bigint * 60000000),
                  'sla_minutes', (public.setting_value_at('SET-20', NULL, v_now))::integer)
                  FROM pg_temp.dash_f f)
              -- r4 (#3): within_sla is per lead against the SET-20 in effect at its entry; sla_mix says which thresholds the count mixes
              -- (sla_minutes is today's setting only, never the label of the historical count)
              || jsonb_build_object('sla_mix', coalesce((SELECT jsonb_agg(jsonb_build_object('minutes', x.m, 'leads', x.n, 'within', x.w) ORDER BY x.m) FROM (
                   SELECT f.grp1::integer m, count(*) n, count(*) FILTER (WHERE f.amount <= f.grp1::bigint * 60000000) w FROM pg_temp.dash_f f GROUP BY 1) x), '[]'::jsonb));
  ELSIF p_kpi = 'k15' THEN
    v_extra := (SELECT jsonb_build_object('covered_minutes', coalesce(sum(f.amount) FILTER (WHERE f.dim = 'covered'), 0)::bigint,
                  'rostered_minutes', coalesce(sum(f.amount) FILTER (WHERE f.dim = 'rostered'), 0)::bigint) FROM pg_temp.dash_f f);
  ELSIF p_kpi = 'k4' THEN
    v_extra := jsonb_build_object('undated_cancellations', (SELECT count(*) FROM pg_temp.dash_f f WHERE f.dim = 'undated'),
                                  'complete', NOT EXISTS (SELECT 1 FROM pg_temp.dash_f f WHERE f.dim = 'undated'))
               || CASE WHEN p_to >= public.kpi_definition_since('k4') THEN jsonb_build_object('since', public.kpi_definition_since('k4')) ELSE '{}'::jsonb END;
    IF EXISTS (SELECT 1 FROM pg_temp.dash_f f WHERE f.dim = 'undated') THEN TRUNCATE pg_temp.dash_f; END IF;  -- never a partial total or aging
  ELSIF p_kpi = 'k12' THEN
    v_extra := (SELECT jsonb_build_object('booked', count(*) FILTER (WHERE f.dim = 'booked'), 'failed', count(*) FILTER (WHERE f.dim IN ('no_show','late_cancel')),
                  'clinic_cause', count(*) FILTER (WHERE f.dim = 'clinic_cause'), 'doctor_decision', count(*) FILTER (WHERE f.dim = 'doctor_decision'),
                  'since', public.kpi_definition_since('k12')) FROM pg_temp.dash_f f);
  ELSIF p_kpi = 'k18' THEN  -- 0235 (LEDGER-11): shortages and surpluses apart, per branch too
    v_extra := (SELECT jsonb_build_object('short', count(*) FILTER (WHERE f.grp2 = 'short'), 'surplus', count(*) FILTER (WHERE f.grp2 = 'surplus'),
                  'by_branch', coalesce((SELECT jsonb_object_agg(y.branch_id, jsonb_build_object('short', y.s, 'surplus', y.p)) FROM (
                     SELECT g.branch_id, count(*) FILTER (WHERE g.grp2 = 'short') s, count(*) FILTER (WHERE g.grp2 = 'surplus') p FROM pg_temp.dash_f g WHERE g.dim = 'variance' GROUP BY g.branch_id) y), '{}'::jsonb))
                  FROM pg_temp.dash_f f WHERE f.dim = 'variance');
    IF a.role IN ('owner','finance','purchasing','manager','admin_pusat','auditor') THEN  -- at average cost, for the roles that read stock value; uncosted: movements without a known cost
      v_extra := v_extra || (SELECT jsonb_build_object('short_value', coalesce(-sum(v.value) FILTER (WHERE m.quantity < 0), 0)::bigint, 'surplus_value', coalesce(sum(v.value) FILTER (WHERE m.quantity > 0), 0)::bigint,
                    'uncosted', count(*) FILTER (WHERE v.uncosted_qty <> 0))
                    FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
                   WHERE m.tenant_id = t AND m.kind = 'adjust' AND m.source_kind = 'stock_count' AND m.created_at >= v_lo AND m.created_at < v_hi AND (a.branch_id IS NULL OR m.branch_id = a.branch_id)
                     AND public.tax_local_date(t, m.created_at, m.branch_id) BETWEEN p_from AND p_to);
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'kpi', p_kpi, 'from', p_from, 'to', p_to, 'branch_id', a.branch_id, 'as_of', v_now, 'extra', v_extra,
    'total', (SELECT sum(f.amount) FILTER (WHERE f.money) FROM pg_temp.dash_f f),
    'by_dim', coalesce((SELECT jsonb_object_agg(x.dim, x.s) FROM (SELECT f.dim, CASE WHEN p_kpi = 'k14' THEN trim_scale(sum(f.amount) / 1000000.0) ELSE sum(f.amount) END s FROM pg_temp.dash_f f GROUP BY f.dim) x), '{}'::jsonb),
    'by_branch', coalesce((SELECT jsonb_object_agg(y.k, y.d) FROM (
        SELECT coalesce(x.branch_id::text, '-') k, jsonb_object_agg(x.dim, x.s) d
          FROM (SELECT f.branch_id, f.dim, CASE WHEN p_kpi = 'k14' THEN trim_scale(sum(f.amount) / 1000000.0) ELSE sum(f.amount) END s FROM pg_temp.dash_f f GROUP BY f.branch_id, f.dim) x GROUP BY x.branch_id) y), '{}'::jsonb),
    'by_grp1', coalesce((SELECT jsonb_object_agg(y.k, y.d) FROM (
        SELECT x.grp1 k, jsonb_object_agg(x.dim, x.s) d
          FROM (SELECT f.grp1, f.dim, sum(f.amount)::bigint s FROM pg_temp.dash_f f WHERE f.grp1 IS NOT NULL AND p_kpi IN ('k13','k15','k17') GROUP BY f.grp1, f.dim) x GROUP BY x.grp1) y), '{}'::jsonb),
    'by_grp2', coalesce((SELECT jsonb_object_agg(y.k, y.d) FROM (
        SELECT x.grp2 k, jsonb_object_agg(x.dim, x.s) d
          FROM (SELECT coalesce(f.grp2, '-') grp2, f.dim, sum(f.amount)::bigint s FROM pg_temp.dash_f f WHERE p_kpi IN ('k13','k17') GROUP BY 1, f.dim) x GROUP BY x.grp2) y), '{}'::jsonb),
    'rows', CASE WHEN p_detail THEN coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', f.branch_id, 'day', f.day, 'dim', f.dim, 'amount', CASE WHEN p_kpi = 'k14' THEN trim_scale(f.amount / 1000000.0) ELSE f.amount END,
                                                                                  'source_kind', f.source_kind, 'source_id', f.source_id)
                                                          || CASE WHEN p_kpi = 'k15' THEN jsonb_build_object('grp1', f.grp1, 'refs', coalesce(f.refs, '[]'::jsonb)) ELSE '{}'::jsonb END
                                                        ORDER BY f.day, f.dim, f.grp1, f.source_id, f.source_kind, f.branch_id, f.amount, f.grp2) FROM pg_temp.dash_f f), '[]'::jsonb) END);
END
$function$;
--> statement-breakpoint
DO $$
DECLARE
  t uuid;
BEGIN
  FOR t IN SELECT x.id FROM public.tenants x ORDER BY x.id LOOP
    PERFORM public.treatment_lent_repair(t);
  END LOOP;
END
$$;
