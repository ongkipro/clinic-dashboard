-- 0278_commission_slip_tax: c-com-3
-- P30 with N10 point 5 (rulebook 67, 71, 72, 99): the planned pay date of a batch, a submit that is refused when the amounts changed after they were read, the slip of a
-- paid batch, more columns for the tax adviser, the working status of a staff member, and tax withheld per person with its posting (switched off).
-- Expand only. The software calculates no tax: finance types what the accountant worked out, and only after the accountant's written answer is recorded.

-- ── Pay date ──
ALTER TABLE public.payout_batches ADD COLUMN pay_on date;--> statement-breakpoint

-- ── Tax withheld from one person's payout; written with the payment, never changed ──
CREATE TABLE public.payout_batch_taxes (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	batch_id uuid NOT NULL,
	staff_id uuid NOT NULL,
	withheld bigint NOT NULL,
	entered_by uuid NOT NULL,
	entered_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT payout_batch_taxes_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT payout_batch_taxes_key UNIQUE (tenant_id, batch_id, staff_id),
	CONSTRAINT payout_batch_taxes_check CHECK (withheld BETWEEN 0 AND 1000000000000),
	CONSTRAINT payout_batch_taxes_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT payout_batch_taxes_batch_fk FOREIGN KEY (tenant_id, batch_id) REFERENCES public.payout_batches(tenant_id, id) ON DELETE restrict,
	CONSTRAINT payout_batch_taxes_line_fk FOREIGN KEY (tenant_id, batch_id, staff_id) REFERENCES public.payout_batch_lines(tenant_id, batch_id, staff_id) ON DELETE restrict,
	CONSTRAINT payout_batch_taxes_entered_by_fk FOREIGN KEY (tenant_id, entered_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
ALTER TABLE public.payout_batch_taxes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY payout_batch_taxes_read ON public.payout_batch_taxes FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.commission_readable(tenant_id, staff_id));--> statement-breakpoint
GRANT SELECT ON public.payout_batch_taxes TO clinic_app;--> statement-breakpoint
CREATE POLICY payout_batch_taxes_operator_read ON public.payout_batch_taxes FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.payout_batch_taxes', tenant_id, id));--> statement-breakpoint
GRANT SELECT (id, tenant_id, batch_id, staff_id, entered_by, entered_at) ON public.payout_batch_taxes TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER payout_batch_taxes_insert_only BEFORE UPDATE OR DELETE ON public.payout_batch_taxes FOR EACH ROW EXECUTE FUNCTION public.commission_insert_only();--> statement-breakpoint
ALTER TABLE public.payout_batch_taxes ENABLE ALWAYS TRIGGER payout_batch_taxes_insert_only;--> statement-breakpoint
CREATE TRIGGER payout_batch_taxes_no_truncate BEFORE TRUNCATE ON public.payout_batch_taxes FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.payout_batch_taxes ENABLE ALWAYS TRIGGER payout_batch_taxes_no_truncate;--> statement-breakpoint

-- ── Working status, from a date. The three groups of PMK 168/2023; which tax follows from it stays with the adviser ──
CREATE TABLE public.staff_employments (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	staff_id uuid NOT NULL,
	status text NOT NULL,
	effective_from date NOT NULL,
	recorded_by uuid NOT NULL,
	recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	command_key text NOT NULL,
	CONSTRAINT staff_employments_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT staff_employments_command_key UNIQUE (tenant_id, command_key),
	CONSTRAINT staff_employments_check CHECK (status IN ('permanent','non_permanent','independent') AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$'),
	CONSTRAINT staff_employments_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT staff_employments_staff_fk FOREIGN KEY (tenant_id, staff_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT staff_employments_recorded_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX staff_employments_staff_idx ON public.staff_employments USING btree (tenant_id, staff_id);--> statement-breakpoint
ALTER TABLE public.staff_employments ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY staff_employments_read ON public.staff_employments FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.stock_member_now(tenant_id)
  AND (public.app_role_in(ARRAY['owner','admin_pusat','finance','auditor']) OR staff_id = public.app_staff_id()));--> statement-breakpoint
GRANT SELECT ON public.staff_employments TO clinic_app;--> statement-breakpoint
CREATE POLICY staff_employments_operator_read ON public.staff_employments FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.staff_employments', tenant_id, id));--> statement-breakpoint
GRANT SELECT (id, tenant_id, staff_id, recorded_by, recorded_at) ON public.staff_employments TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER staff_employments_insert_only BEFORE UPDATE OR DELETE ON public.staff_employments FOR EACH ROW EXECUTE FUNCTION public.commission_insert_only();--> statement-breakpoint
ALTER TABLE public.staff_employments ENABLE ALWAYS TRIGGER staff_employments_insert_only;--> statement-breakpoint
CREATE TRIGGER staff_employments_no_truncate BEFORE TRUNCATE ON public.staff_employments FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.staff_employments ENABLE ALWAYS TRIGGER staff_employments_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.payout_batch_taxes', 'tenant-ledger', 'commission', '{owner,finance,auditor,manager,bc,doctor,nurse,therapist,fo_cashier,central_cs,pharmacist}', 'commission_batch_pay (src/modules/commission)', 'none (tenant-wide; the recipient reads its own rows)'),
  ('public.staff_employments', 'tenant-ledger', 'commission', '{owner,admin_pusat,finance,auditor,manager,bc,doctor,nurse,therapist,fo_cashier,central_cs,pharmacist}', 'staff_employment_set (src/modules/commission)', 'none (tenant-wide; the person reads its own rows)');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.payout_batch_taxes', 'personal'), ('public.staff_employments', 'personal');--> statement-breakpoint
-- Rule 99: switched off until the accountant's written answer is recorded in Kepatuhan.
INSERT INTO public.compliance_obligations (key, scope, label, area, config_kind, valid_months) VALUES
  ('commission_tax_advice', 'tenant', 'Jawaban akuntan: pajak komisi yang dipotong dan cara mencatatnya', 'tax', NULL, 12);--> statement-breakpoint
INSERT INTO public.feature_gates (key, obligation_key) VALUES ('commission_tax_withheld', 'commission_tax_advice');--> statement-breakpoint

-- payout_batches_guard (from 0102_commission.sql): a draft may get its pay date; from the submit on the date is part of what the owner approves
CREATE OR REPLACE FUNCTION public.payout_batches_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payout batches are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'draft' THEN
      RAISE EXCEPTION 'a batch opens as a draft' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.state = 'draft' AND (to_jsonb(NEW) - 'pay_on') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'pay_on') THEN -- 0278
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.period_key, NEW.period_start, NEW.period_end, NEW.created_by, NEW.created_at, NEW.command_key, NEW.pay_on)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.period_key, OLD.period_start, OLD.period_end, OLD.created_by, OLD.created_at, OLD.command_key, OLD.pay_on)
     OR NOT (OLD.state = 'draft' AND NEW.state = 'pending_approval' OR OLD.state = 'pending_approval' AND NEW.state IN ('approved','draft')
             OR OLD.state = 'approved' AND NEW.state = 'paid') THEN
    RAISE EXCEPTION 'a batch moves draft → pending_approval → approved → paid' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- The days a batch may be paid on: in the month after its closing day and not before today (rule 67: at most one month between two payments). A batch that is late
-- anyway gets two weeks. Suggested: the day of the month of the batch before it, else the 5th.
CREATE FUNCTION public.commission_pay_window(p_tenant uuid, p_batch uuid, OUT first date, OUT last date, OUT suggested date, OUT late boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH b AS (SELECT x.period_start, x.pay_on, public.tax_local_date(p_tenant, x.period_end, NULL) AS f, public.tax_local_date(p_tenant, clock_timestamp(), NULL) AS now
               FROM public.payout_batches x WHERE x.tenant_id = p_tenant AND x.id = p_batch),
  w AS (SELECT b.*, (b.f + interval '1 month')::date - 1 AS l FROM b),
  z AS (SELECT w.*, greatest(w.f, w.now) AS lo, CASE WHEN w.l >= w.now THEN w.l ELSE w.now + 14 END AS hi,
               coalesce((SELECT extract(day FROM p.pay_on) FROM public.payout_batches p WHERE p.tenant_id = p_tenant AND p.pay_on IS NOT NULL AND p.period_start < w.period_start ORDER BY p.period_start DESC LIMIT 1), 5) AS dom FROM w)
  SELECT z.lo, z.hi, greatest(z.lo, least(z.hi, coalesce(z.pay_on, (SELECT d::date FROM generate_series(z.f, z.l, interval '1 day') d
           WHERE extract(day FROM d) = least(z.dom, extract(day FROM date_trunc('month', d) + interval '1 month' - interval '1 day')) ORDER BY d LIMIT 1)))), z.l < z.now FROM z
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_pay_window(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- What a batch pays to whom, as one short text: the same before and after the submit when nothing changed.
CREATE FUNCTION public.commission_batch_seen(p_tenant uuid, p_batch uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH l AS (
    SELECT x.staff_id, x.gross, x.lowered, x.recovered, x.net_payable AS net, x.carry_forward_out AS rest FROM public.payout_batch_lines x WHERE x.tenant_id = p_tenant AND x.batch_id = p_batch
    UNION ALL
    SELECT q.staff_id, sum(q.earned)::bigint, sum(q.lowered)::bigint, sum(q.recovered)::bigint, sum(q.paid)::bigint, sum(q.debt_in + q.debt_new - q.recovered)::bigint
      FROM public.commission_batch_split(p_tenant, p_batch) q
     WHERE EXISTS (SELECT 1 FROM public.payout_batches b WHERE b.tenant_id = p_tenant AND b.id = p_batch AND b.state = 'draft') GROUP BY q.staff_id)
  SELECT md5(coalesce(string_agg(concat_ws(':', l.staff_id, l.gross, l.lowered, l.recovered, l.net, l.rest), ',' ORDER BY l.staff_id), '')) FROM l
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_batch_seen(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- Submit with the pay date, and only with the amounts that were read (N10 point 5). commission_batch_submit does the rest and keeps its own refusals.
CREATE FUNCTION public.commission_batch_send(p_batch uuid, p_pay_on date, p_seen text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_batch_actor(ARRAY['finance']);
  b public.payout_batches;
  w record;
  v_approval uuid;
BEGIN
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF b.state = 'draft' AND b.period_end <= clock_timestamp() THEN
    IF p_pay_on IS NOT NULL THEN
      w := public.commission_pay_window(b.tenant_id, b.id);
      IF p_pay_on < w.first OR p_pay_on > w.last THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: pay_date' USING ERRCODE = '22023';
      END IF;
    END IF;
    IF p_pay_on IS DISTINCT FROM b.pay_on THEN
      UPDATE public.payout_batches SET pay_on = p_pay_on WHERE tenant_id = b.tenant_id AND id = b.id;
    END IF;
  END IF;
  v_approval := public.commission_batch_submit(p_batch);
  IF public.commission_batch_seen(b.tenant_id, b.id) IS DISTINCT FROM p_seen THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: amounts_changed' USING ERRCODE = '55000';
  END IF;
  IF p_pay_on IS NULL AND EXISTS (SELECT 1 FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.net_payable > 0) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: pay_date_missing' USING ERRCODE = '22023';
  END IF;
  RETURN v_approval;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_batch_send(uuid, date, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.commission_batch_send(uuid, date, text) TO clinic_app;--> statement-breakpoint

-- Paid, with the tax the accountant worked out per person. While the gate is closed no tax is taken; while it is open every person who receives money needs an answer, 0 too.
CREATE FUNCTION public.commission_batch_pay(p_batch uuid, p_method text, p_taxes jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_batch_actor(ARRAY['finance']);
  b public.payout_batches;
  v_taxes jsonb := coalesce(p_taxes, '{}'::jsonb);
BEGIN
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(v_taxes) <> 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_amount' USING ERRCODE = '22023';
  END IF;
  IF b.state = 'approved' THEN
    PERFORM public.feature_gate_lock('commission_tax_withheld');
    IF public.feature_gate_open('commission_tax_withheld') THEN
      IF EXISTS (SELECT 1 FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.net_payable > 0 AND NOT v_taxes ? l.staff_id::text) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_missing' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_each_text(v_taxes) t LEFT JOIN public.payout_batch_lines l ON l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.staff_id::text = t.key AND l.net_payable > 0
                  WHERE CASE WHEN l.id IS NULL OR coalesce(t.value, '') !~ '^(0|[1-9][0-9]{0,12})$' THEN true ELSE t.value::bigint > l.net_payable END) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_amount' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.payout_batch_taxes (tenant_id, batch_id, staff_id, withheld, entered_by)
      SELECT b.tenant_id, b.id, t.key::uuid, t.value::bigint, a.staff_id FROM jsonb_each_text(v_taxes) t;
    ELSIF v_taxes <> '{}'::jsonb THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tax_off' USING ERRCODE = '55000';
    END IF;
  ELSIF v_taxes <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_approved' USING ERRCODE = '55000';
  END IF;
  PERFORM public.commission_batch_mark_paid(p_batch, p_method);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_batch_pay(uuid, text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.commission_batch_pay(uuid, text, jsonb) TO clinic_app;--> statement-breakpoint
-- The tax of a person divided over the branches that paid them, in proportion and to the rupiah. A line from before 0269 has no branch.
CREATE FUNCTION public.commission_payout_taxes(p_tenant uuid, p_batch uuid DEFAULT NULL) RETURNS TABLE (batch_id uuid, staff_id uuid, branch_id uuid, tax bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH t AS (SELECT x.batch_id, x.staff_id, x.withheld FROM public.payout_batch_taxes x WHERE x.tenant_id = p_tenant AND x.withheld > 0 AND (p_batch IS NULL OR x.batch_id = p_batch)),
  z AS (SELECT t.batch_id, t.staff_id, q.branch_id, t.withheld::numeric AS w, q.paid, sum(q.paid) OVER (PARTITION BY t.batch_id, t.staff_id ORDER BY q.branch_id) AS hi, sum(q.paid) OVER (PARTITION BY t.batch_id, t.staff_id) AS net
          FROM t JOIN public.payout_batch_branches q ON q.tenant_id = p_tenant AND q.batch_id = t.batch_id AND q.staff_id = t.staff_id AND q.paid > 0)
  SELECT z.batch_id, z.staff_id, z.branch_id, (div(z.w * z.hi, z.net) - div(z.w * (z.hi - z.paid), z.net))::bigint FROM z
  UNION ALL
  SELECT t.batch_id, t.staff_id, NULL, t.withheld FROM t JOIN public.payout_batch_lines l ON l.tenant_id = p_tenant AND l.batch_id = t.batch_id AND l.staff_id = t.staff_id AND l.recovered IS NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_payout_taxes(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- ── The month in which recovered commission was first paid (rule 72): the oldest debt is met first, by what batches took and by what the owner decided ──
CREATE FUNCTION public.commission_recovery_months(p_tenant uuid, p_staff uuid) RETURNS TABLE (batch_id uuid, month text, amount bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH d AS (
    SELECT i.batch_id AS b, x.id, x.adjusted_at, b.submitted_at AS at, -x.amount AS v,
           (SELECT to_char(public.tax_local_date(p_tenant, pb.paid_at, NULL), 'YYYY-MM') FROM public.payout_batch_items e JOIN public.payout_batches pb ON pb.tenant_id = e.tenant_id AND pb.id = e.batch_id
             WHERE e.tenant_id = p_tenant AND e.entitlement_id = x.entitlement_id) AS m
      FROM public.payout_batch_items i JOIN public.payout_batches b ON b.tenant_id = i.tenant_id AND b.id = i.batch_id JOIN public.commission_adjustments x ON x.tenant_id = i.tenant_id AND x.id = i.adjustment_id
     WHERE i.tenant_id = p_tenant AND i.staff_id = p_staff
       AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items e WHERE e.tenant_id = i.tenant_id AND e.batch_id = i.batch_id AND e.entitlement_id = x.entitlement_id)),
  r AS (
    SELECT l.batch_id AS b, l.id, b.submitted_at AS at, coalesce(l.recovered, l.carry_forward_in - l.carry_forward_out + coalesce((SELECT sum(d.v) FROM d WHERE d.b = l.batch_id), 0)) AS v
      FROM public.payout_batch_lines l JOIN public.payout_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id WHERE l.tenant_id = p_tenant AND l.staff_id = p_staff
    UNION ALL
    SELECT NULL, e.id, e.decided_at, e.amount FROM public.staff_debt_entries e WHERE e.tenant_id = p_tenant AND e.staff_id = p_staff
    UNION ALL
    SELECT NULL, c.id, c.decided_at, c.amount FROM public.staff_commission_receivables c WHERE c.tenant_id = p_tenant AND c.staff_id = p_staff AND c.state <> 'open' AND c.closed_as IS NULL),
  dq AS (SELECT d.*, sum(d.v) OVER (ORDER BY d.at, d.adjusted_at, d.id) AS hi FROM d),
  rq AS (SELECT r.*, sum(r.v) OVER (ORDER BY r.at, r.id) AS hi FROM r WHERE r.v > 0)
  SELECT rq.b, dq.m, sum(least(rq.hi, dq.hi) - greatest(rq.hi - rq.v, dq.hi - dq.v))::bigint
    FROM rq JOIN dq ON least(rq.hi, dq.hi) > greatest(rq.hi - rq.v, dq.hi - dq.v) WHERE rq.b IS NOT NULL GROUP BY rq.b, dq.m
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_recovery_months(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- ── Working status ──
-- as it was known at p_known, so a file of a paid batch does not change when the status is corrected later
CREATE FUNCTION public.staff_employment_at(p_tenant uuid, p_staff uuid, p_on date, p_known timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT e.status FROM public.staff_employments e WHERE e.tenant_id = p_tenant AND e.staff_id = p_staff AND e.effective_from <= p_on AND e.recorded_at <= p_known
   ORDER BY e.effective_from DESC, e.recorded_at DESC, e.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_employment_at(uuid, uuid, date, timestamptz) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.staff_employment_set(p_key text, p_staff uuid, p_status text, p_from date) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  v_id uuid;
BEGIN
  IF a.role NOT IN ('owner','admin_pusat') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not record a working status' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = p_staff) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.staff_admin_may_touch(a.tenant_id, a.role, p_staff) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: this staff member is managed by the owner' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR coalesce(p_status, '') NOT IN ('permanent','non_permanent','independent') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: employment_status' USING ERRCODE = '22023';
  END IF;
  IF p_from IS NULL OR p_from < DATE '1980-01-01' OR p_from > public.tax_local_date(a.tenant_id, clock_timestamp(), NULL) + 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: employment_from' USING ERRCODE = '22023';
  END IF;
  SELECT e.id INTO v_id FROM public.staff_employments e WHERE e.tenant_id = a.tenant_id AND e.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id; -- replay
  END IF;
  INSERT INTO public.staff_employments (tenant_id, staff_id, status, effective_from, recorded_by, command_key) VALUES (a.tenant_id, p_staff, p_status, p_from, a.staff_id, p_key) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'staff_employment', v_id, 'success', 'staff_employment_set');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_employment_set(text, uuid, text, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_employment_set(text, uuid, text, date) TO clinic_app;--> statement-breakpoint

-- ── The slip: one person of one paid batch. Owner, finance and auditor read any, everybody else only their own. No patient, no bill number ──
CREATE FUNCTION public.commission_slip(p_batch uuid, p_staff uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_reader();
  b public.payout_batches;
  l public.payout_batch_lines;
  v_staff uuid := coalesce(p_staff, a.staff_id);
BEGIN
  IF v_staff = a.staff_id OR a.role IN ('owner','finance','auditor') THEN
    SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch AND x.state = 'paid';
    SELECT * INTO l FROM public.payout_batch_lines x WHERE x.tenant_id = a.tenant_id AND x.batch_id = b.id AND x.staff_id = v_staff;
  END IF;
  IF l.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: slip not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = a.tenant_id),
    'staff', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = v_staff),
    'printed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id), 'printed_at', clock_timestamp(),
    'timezone', coalesce((SELECT x.timezone FROM public.branches x WHERE x.tenant_id = a.tenant_id ORDER BY x.created_at, x.id LIMIT 1), 'Asia/Jakarta'),
    'period', b.period_key, 'period_start', b.period_start, 'period_end', b.period_end, 'paid_on', public.tax_local_date(a.tenant_id, b.paid_at, NULL), 'paid_method', b.paid_method,
    'gross', l.gross, 'adjustments', l.adjustments, 'carry_forward_in', l.carry_forward_in, 'net_payable', l.net_payable, 'carry_forward_out', l.carry_forward_out, 'lowered', l.lowered, 'recovered', l.recovered,
    'withheld', (SELECT x.withheld FROM public.payout_batch_taxes x WHERE x.tenant_id = a.tenant_id AND x.batch_id = b.id AND x.staff_id = v_staff),
    'types', coalesce((SELECT jsonb_agg(jsonb_build_object('type', z.t, 'count', z.n, 'amount', z.v) ORDER BY z.t) FROM (
        SELECT c.contribution_type AS t, count(*) AS n, sum(e.amount)::bigint AS v FROM public.payout_batch_items i JOIN public.commission_entitlements e ON e.tenant_id = i.tenant_id AND e.id = i.entitlement_id
          JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
         WHERE i.tenant_id = a.tenant_id AND i.batch_id = b.id AND i.staff_id = v_staff GROUP BY 1) z), '[]'::jsonb),
    'recovered_months', coalesce((SELECT jsonb_agg(jsonb_build_object('month', m.month, 'amount', m.amount) ORDER BY m.month) FROM public.commission_recovery_months(a.tenant_id, v_staff) m WHERE m.batch_id = b.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_slip(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.commission_slip(uuid, uuid) TO clinic_app;--> statement-breakpoint

-- ── The file for the tax adviser (rule 72). Same readers and the same audit row as commission_batch_export ──
CREATE FUNCTION public.commission_batch_file(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_reader();
  b public.payout_batches;
BEGIN
  IF a.role NOT IN ('owner','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not export commission' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch AND x.state <> 'draft';
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('export', 'payout_batch', p_batch, 'success', 'commission_export');
  RETURN jsonb_build_object('period', b.period_key, 'paid_on', public.tax_local_date(a.tenant_id, b.paid_at, NULL), 'paid_method', b.paid_method,
    'approved_on', (SELECT public.tax_local_date(a.tenant_id, ap.decided_at, NULL) FROM public.approvals ap WHERE ap.tenant_id = a.tenant_id AND ap.id = b.approval_id AND ap.state = 'approved'),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', l.staff_id, 'staff_name', st.display_name, 'gross', l.gross, 'adjustments', l.adjustments, 'carry_forward_in', l.carry_forward_in,
        'net_payable', l.net_payable, 'carry_forward_out', l.carry_forward_out, 'lowered', l.lowered, 'recovered', l.recovered, 'debt', l.carry_forward_in - l.adjustments - l.lowered,
        'withheld', (SELECT x.withheld FROM public.payout_batch_taxes x WHERE x.tenant_id = l.tenant_id AND x.batch_id = l.batch_id AND x.staff_id = l.staff_id),
        'employment', public.staff_employment_at(l.tenant_id, l.staff_id, public.tax_local_date(l.tenant_id, b.period_end, NULL) - 1, coalesce(b.paid_at, clock_timestamp())),
        'recovered_months', coalesce((SELECT jsonb_agg(jsonb_build_object('month', m.month, 'amount', m.amount) ORDER BY m.month) FROM public.commission_recovery_months(l.tenant_id, l.staff_id) m WHERE m.batch_id = l.batch_id), '[]'::jsonb))
        ORDER BY st.display_name, l.staff_id)
      FROM public.payout_batch_lines l JOIN public.staff st ON st.tenant_id = l.tenant_id AND st.id = l.staff_id WHERE l.tenant_id = a.tenant_id AND l.batch_id = b.id), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_batch_file(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.commission_batch_file(uuid) TO clinic_app;--> statement-breakpoint

-- commission_payout_moves (from 0269_commission_recovery.sql): the money that left is less the tax withheld
CREATE OR REPLACE FUNCTION public.commission_payout_moves(p_tenant uuid, p_batch uuid DEFAULT NULL)
RETURNS TABLE (batch_id uuid, paid_at timestamptz, paid_method text, staff_id uuid, branch_id uuid, part text, payable bigint, debt bigint, money bigint, between_branches bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH b AS (SELECT x.id, x.paid_at, x.paid_method FROM public.payout_batches x WHERE x.tenant_id = p_tenant AND x.state = 'paid' AND (p_batch IS NULL OR x.id = p_batch)),
  tx AS (SELECT * FROM public.commission_payout_taxes(p_tenant, p_batch))
  SELECT b.id, b.paid_at, b.paid_method, z.staff_id, z.branch_id, 'paid', z.earned - z.lowered + z.lowered_debt, z.recovered + z.lowered_debt, z.paid - coalesce(tx.tax, 0), z.earned - z.lowered - z.recovered - z.paid
    FROM b JOIN public.payout_batch_branches z ON z.tenant_id = p_tenant AND z.batch_id = b.id
    LEFT JOIN tx ON tx.batch_id = z.batch_id AND tx.staff_id = z.staff_id AND tx.branch_id = z.branch_id
  UNION ALL
  SELECT b.id, b.paid_at, b.paid_method, l.staff_id, NULL, 'paid', l.gross + k.v, l.gross + k.v - l.net_payable, l.net_payable - coalesce(tx.tax, 0), 0
    FROM b JOIN public.payout_batch_lines l ON l.tenant_id = p_tenant AND l.batch_id = b.id AND l.recovered IS NULL
    LEFT JOIN tx ON tx.batch_id = l.batch_id AND tx.staff_id = l.staff_id AND tx.branch_id IS NULL
   CROSS JOIN LATERAL (SELECT coalesce(sum(x.amount), 0)::bigint AS v FROM public.payout_batch_items i JOIN public.commission_adjustments x ON x.tenant_id = i.tenant_id AND x.id = i.adjustment_id AND NOT x.after_payout
                        WHERE i.tenant_id = p_tenant AND i.batch_id = b.id AND i.staff_id = l.staff_id) k
  UNION ALL
  SELECT b.id, b.paid_at, b.paid_method, x.staff_id, x.branch_id, 'late', x.amount, x.amount, 0, 0
    FROM b JOIN public.payout_batch_items i ON i.tenant_id = p_tenant AND i.batch_id = b.id AND i.entitlement_id IS NOT NULL
    JOIN public.commission_adjustments x ON x.tenant_id = p_tenant AND x.entitlement_id = i.entitlement_id AND NOT x.after_payout
   WHERE NOT EXISTS (SELECT 1 FROM public.payout_batch_items y WHERE y.tenant_id = p_tenant AND y.batch_id = b.id AND y.adjustment_id = x.id)
$$;--> statement-breakpoint

-- commission_batches_list (from 0274_commission_recovery_repairs.sql): the pay date
CREATE OR REPLACE FUNCTION public.commission_batches_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_reader();
BEGIN
  IF a.role NOT IN ('owner','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read commission batches' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'staff_id', a.staff_id,
    'can_open', a.role = 'finance', 'can_pay', a.role = 'finance', 'can_approve', a.role = 'owner',
    'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'period', b.period_key, 'period_start', b.period_start, 'period_end', b.period_end,
                 'closing_day', b.closing_day, 'state', b.state, 'approval_id', b.approval_id, 'submitted_at', b.submitted_at, 'paid_at', b.paid_at, 'paid_method', b.paid_method, 'pay_on', b.pay_on,
                 'submitted_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = b.tenant_id AND st.id = b.submitted_by),
                 'recipients', (SELECT count(*) FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id),
                 'net_payable', (SELECT coalesce(sum(l.net_payable), 0) FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id),
                 'open_period', b.period_end > clock_timestamp()) ORDER BY b.period_start DESC)
               FROM public.payout_batches b WHERE b.tenant_id = a.tenant_id), '[]'::jsonb),
    -- commission accrued and not yet in a batch (the coming batch)
    'unbatched', jsonb_build_object(
      'gross', coalesce((SELECT sum(e.amount) FROM public.commission_entitlements e WHERE e.tenant_id = a.tenant_id
                          AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = e.tenant_id AND i.entitlement_id = e.id)), 0),
      'adjustments', coalesce((SELECT sum(x.amount) FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id
                          AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = x.tenant_id AND i.adjustment_id = x.id)), 0)),
    'receivables', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'staff', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = r.tenant_id AND st.id = r.staff_id),
                 'amount', r.amount, 'open', CASE WHEN r.state = 'open' THEN coalesce((SELECT sum(d.amount) FROM public.commission_debt(r.tenant_id, r.staff_id) d), 0) ELSE 0 END, 'closed_as', r.closed_as,
                 -- 0274: the owner let a rest wait for bills that can still earn; without such a bill it asks for a decision again
                 'deferred', r.state = 'open' AND EXISTS (SELECT 1 FROM public.staff_debt_entries de WHERE de.tenant_id = r.tenant_id AND de.receivable_id = r.id)
                             AND EXISTS (SELECT 1 FROM public.staff_open_instalments(r.tenant_id, r.staff_id)),
                 'state', r.state, 'decided_at', r.decided_at,
                 'decision_reason', CASE WHEN a.role = 'auditor' THEN NULL ELSE r.decision_reason END) ORDER BY r.created_at DESC)
               FROM public.staff_commission_receivables r WHERE r.tenant_id = a.tenant_id), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- commission_batch_get (from 0274_commission_recovery_repairs.sql)
CREATE OR REPLACE FUNCTION public.commission_batch_get(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_reader();
  b public.payout_batches;
BEGIN
  IF a.role NOT IN ('owner','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read commission batches' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('role', a.role,
    'batch', jsonb_build_object('id', b.id, 'period', b.period_key, 'period_start', b.period_start, 'period_end', b.period_end, 'closing_day', b.closing_day,
      'state', b.state, 'approval_id', b.approval_id, 'submitted_at', b.submitted_at, 'paid_at', b.paid_at, 'paid_method', b.paid_method, 'pay_on', b.pay_on,
      'submitted_by_me', b.submitted_by = a.staff_id, 'open_period', b.period_end > clock_timestamp(),
      'approval_state', (SELECT ap.state FROM public.approvals ap WHERE ap.tenant_id = b.tenant_id AND ap.id = b.approval_id)),
    -- 0278: the days it may be paid on and what was read (draft); whether tax is recorded with the payment
    'window', CASE WHEN b.state = 'draft' THEN (SELECT to_jsonb(w) FROM public.commission_pay_window(b.tenant_id, b.id) w) END,
    'seen', CASE WHEN b.state = 'draft' THEN public.commission_batch_seen(b.tenant_id, b.id) END,
    'tax_on', b.state <> 'paid' AND public.feature_gate_open('commission_tax_withheld'),
    'can_submit', a.role = 'finance' AND b.state = 'draft' AND b.period_end <= clock_timestamp(),
    'can_approve', a.role = 'owner' AND b.state = 'pending_approval',
    'can_pay', a.role = 'finance' AND b.state = 'approved',
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', l.staff_id, 'staff', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = l.tenant_id AND st.id = l.staff_id),
                 'gross', l.gross, 'adjustments', l.adjustments, 'carry_forward_in', l.carry_forward_in, 'net_payable', l.net_payable, 'carry_forward_out', l.carry_forward_out,
                 'lowered', l.lowered, 'recovered', l.recovered, 'set_off', l.set_off, 'withheld', (SELECT x.withheld FROM public.payout_batch_taxes x WHERE x.tenant_id = l.tenant_id AND x.batch_id = l.batch_id AND x.staff_id = l.staff_id),
                 'types', (SELECT coalesce(jsonb_agg(DISTINCT c.contribution_type), '[]'::jsonb) FROM public.payout_batch_items i
                             LEFT JOIN public.commission_entitlements e ON e.tenant_id = i.tenant_id AND e.id = i.entitlement_id
                             LEFT JOIN public.commission_adjustments x ON x.tenant_id = i.tenant_id AND x.id = i.adjustment_id
                             LEFT JOIN public.commission_entitlements e2 ON e2.tenant_id = x.tenant_id AND e2.id = x.entitlement_id
                             JOIN public.commission_contributions c ON c.tenant_id = i.tenant_id AND c.id = coalesce(e.contribution_id, e2.contribution_id)
                            WHERE i.tenant_id = l.tenant_id AND i.batch_id = l.batch_id AND i.staff_id = l.staff_id)) ORDER BY l.net_payable DESC, l.staff_id)
               FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id), '[]'::jsonb),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('branch', br.name, 'earned', z.e, 'lowered', z.l, 'recovered', z.r, 'paid', z.p, 'between', z.e - z.l - z.r - z.p) ORDER BY br.name)
               FROM (SELECT q.branch_id, sum(q.earned)::bigint e, sum(q.lowered)::bigint l, sum(q.recovered)::bigint r, sum(q.paid)::bigint p FROM public.payout_batch_branches q
                      WHERE q.tenant_id = b.tenant_id AND q.batch_id = b.id GROUP BY q.branch_id) z JOIN public.branches br ON br.tenant_id = b.tenant_id AND br.id = z.branch_id), '[]'::jsonb),
    'preview', CASE WHEN b.state = 'draft' THEN coalesce((
               WITH k AS MATERIALIZED (SELECT q.staff_id, e.contribution_id FROM public.commission_batch_candidates(b.tenant_id, b.id) q LEFT JOIN public.commission_adjustments x ON x.tenant_id = b.tenant_id AND x.id = q.adjustment_id
                                         JOIN public.commission_entitlements e ON e.tenant_id = b.tenant_id AND e.id = coalesce(q.entitlement_id, x.entitlement_id))
               SELECT jsonb_agg(jsonb_build_object('staff_id', z.staff_id, 'staff', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = b.tenant_id AND st.id = z.staff_id),
                 'gross', z.g, 'adjustments', -(z.l + z.n), 'carry_forward_in', z.c, 'net_payable', z.p, 'carry_forward_out', z.c + z.n - z.r, 'lowered', z.l, 'recovered', z.r, 'set_off', z.o,
                 'types', (SELECT coalesce(jsonb_agg(DISTINCT c.contribution_type), '[]'::jsonb) FROM k -- 0274: a draft names what was earned, as the batch does
                             JOIN public.commission_contributions c ON c.tenant_id = b.tenant_id AND c.id = k.contribution_id WHERE k.staff_id = z.staff_id)) ORDER BY z.p DESC, z.staff_id)
               FROM (SELECT q.staff_id, sum(q.earned)::bigint g, sum(q.lowered)::bigint l, sum(q.debt_new)::bigint n, sum(q.debt_in)::bigint c, sum(q.paid)::bigint p, sum(q.recovered)::bigint r, max(q.set_off) o
                       FROM public.commission_batch_split(b.tenant_id, b.id) q GROUP BY q.staff_id) z), '[]'::jsonb) ELSE '[]'::jsonb END);
END
$$;--> statement-breakpoint

-- commission_mine (from 0274_commission_recovery_repairs.sql): pay date, tax and the way to the slip
CREATE OR REPLACE FUNCTION public.commission_mine(p_month text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_reader();
  v_from timestamptz;
  v_to timestamptz;
BEGIN
  IF coalesce(p_month, '') !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: month' USING ERRCODE = '22023';
  END IF;
  v_from := to_date(p_month || '-01', 'YYYY-MM-DD')::timestamp AT TIME ZONE 'Asia/Jakarta';
  v_to := (to_date(p_month || '-01', 'YYYY-MM-DD') + interval '1 month')::timestamp AT TIME ZONE 'Asia/Jakarta';
  RETURN jsonb_build_object('role', a.role, 'month', p_month,
    'rows', public.commission_rows_json(a.tenant_id, a.staff_id, v_from, v_to),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id', b.id, 'pay_on', b.pay_on, 'withheld', (SELECT x.withheld FROM public.payout_batch_taxes x WHERE x.tenant_id = l.tenant_id AND x.batch_id = l.batch_id AND x.staff_id = l.staff_id), 'period', b.period_key, 'state', b.state, 'gross', l.gross, 'adjustments', l.adjustments,
                 'carry_forward_in', l.carry_forward_in, 'net_payable', l.net_payable, 'carry_forward_out', l.carry_forward_out, 'lowered', l.lowered, 'recovered', l.recovered, 'set_off', l.set_off, 'paid_at', b.paid_at) ORDER BY b.period_start DESC)
               FROM public.payout_batch_lines l JOIN public.payout_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
              WHERE l.tenant_id = a.tenant_id AND l.staff_id = a.staff_id), '[]'::jsonb),
    'debt', coalesce((SELECT sum(d.amount) FROM public.commission_debt(a.tenant_id, a.staff_id) d), 0)
      -- 0274: and what was taken back of paid commission since the last batch
      - coalesce((SELECT sum(x.amount) FROM public.commission_adjustments x WHERE x.tenant_id = a.tenant_id AND x.staff_id = a.staff_id AND public.commission_entitlement_paid(x.tenant_id, x.entitlement_id)
                   AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = x.tenant_id AND i.adjustment_id = x.id)), 0),
    'receivables', coalesce((SELECT jsonb_agg(jsonb_build_object('amount', r.amount, 'state', r.state)) FROM public.staff_commission_receivables r
                              WHERE r.tenant_id = a.tenant_id AND r.staff_id = a.staff_id), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- ledger_seed_accounts (from 0273_cash_drawer_petty_bank.sql): tax withheld, owed to the state until finance records its payment by a manual journal
CREATE OR REPLACE FUNCTION public.ledger_seed_accounts(p_tenant uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  INSERT INTO public.ledger_accounts (tenant_id, key, label, class, system)
  SELECT p_tenant, x.k, x.l, x.c, 'system' FROM (VALUES
    ('cash_shift', 'Kas (shift)', 'asset'), ('petty_cash', 'Kas kecil', 'asset'), ('cash_transit', 'Uang dalam perjalanan ke bank', 'asset'), ('bank', 'Bank', 'asset'),
    ('gateway_clearing', 'Kliring gateway', 'asset'), ('patient_receivable', 'Piutang pasien', 'asset'),
    ('staff_receivable', 'Piutang staf', 'asset'), ('supplier_receivable', 'Piutang pemasok (nota kredit)', 'asset'),
    ('inventory', 'Persediaan', 'asset'), ('vat_input', 'PPN masukan', 'asset'), ('inter_branch_clearing', 'Kliring antarcabang', 'asset'),
    ('liability_paid_not_delivered', 'Kewajiban kontrak — dibayar belum diberikan', 'liability'),
    ('liability_packages', 'Kewajiban kontrak — paket', 'liability'),
    ('liability_patient_balance', 'Kewajiban kontrak — saldo pasien', 'liability'),
    ('liability_booking_dp', 'Kewajiban kontrak — DP booking', 'liability'),
    ('vat_payable', 'PPN keluaran terutang', 'liability'), ('commission_payable', 'Utang komisi', 'liability'),
    ('wages_payable', 'Utang gaji', 'liability'), ('income_tax_payable', 'Utang PPh 21', 'liability'),
    ('grni', 'Barang diterima belum ditagih', 'liability'), ('accounts_payable', 'Utang usaha', 'liability'),
    ('opening_balance_equity', 'Ekuitas saldo awal', 'equity'),
    ('revenue_treatment', 'Pendapatan tindakan', 'revenue'), ('revenue_product', 'Pendapatan produk', 'revenue'),
    ('revenue_consultation', 'Pendapatan konsultasi', 'revenue'), ('other_income', 'Pendapatan lain-lain', 'revenue'),
    ('cogs', 'Harga pokok penjualan', 'expense'), ('materials_cost', 'Biaya bahan', 'expense'), ('waste_expense', 'Biaya bahan terbuang', 'expense'),
    ('bad_debt_expense', 'Beban piutang tak tertagih', 'expense'), ('merchant_fee_expense', 'Beban biaya merchant', 'expense'),
    ('commission_expense', 'Beban komisi', 'expense'), ('purchase_price_variance', 'Selisih harga pembelian', 'expense'),
    ('branch_expense', 'Beban operasional cabang', 'expense')
  ) AS x(k, l, c)
  ON CONFLICT (tenant_id, key) DO NOTHING
$function$
;--> statement-breakpoint
SELECT public.ledger_seed_accounts(t.id) FROM public.tenants t;--> statement-breakpoint

-- ledger_rule_commission (from 0273_cash_drawer_petty_bank.sql): commission owed is cleared in full; the bank pays the net, the tax is owed to the state
CREATE OR REPLACE FUNCTION public.ledger_rule_commission(p_tenant uuid, p_kind text, p_id uuid, p_event uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  e public.commission_entitlements;
  x public.commission_adjustments;
  b public.payout_batches;
  v jsonb;
BEGIN
  IF p_kind = 'accrued' THEN
    SELECT * INTO e FROM public.commission_entitlements y WHERE y.tenant_id = p_tenant AND y.id = p_id;
    IF e.id IS NULL OR e.amount = 0 THEN RETURN NULL; END IF;
    RETURN public.ledger_post(p_tenant, 'auto', 'commission_accrued:' || e.id, 'CommissionAccrued', 'commission_entitlement', e.id, p_event,
      public.tax_local_date(p_tenant, e.accrued_at, e.branch_id),
      jsonb_build_array(public.jl('commission_expense', e.branch_id, e.amount, 0), public.jl('commission_payable', e.branch_id, 0, e.amount)), NULL, NULL, NULL);
  ELSIF p_kind = 'adjusted' THEN
    SELECT * INTO x FROM public.commission_adjustments y WHERE y.tenant_id = p_tenant AND y.id = p_id;
    IF x.id IS NULL OR x.amount = 0 THEN RETURN NULL; END IF;
    RETURN public.ledger_post(p_tenant, 'auto', 'commission_adjusted:' || x.id, 'CommissionAdjusted', 'commission_adjustment', x.id, p_event,
      public.tax_local_date(p_tenant, x.adjusted_at, x.branch_id),
      jsonb_build_array(public.jl(CASE WHEN x.after_payout THEN 'staff_receivable' ELSE 'commission_payable' END, x.branch_id, -x.amount, 0),
                        public.jl('commission_expense', x.branch_id, 0, -x.amount)), NULL, NULL, NULL);
  ELSIF p_kind = 'paid' THEN
    SELECT * INTO b FROM public.payout_batches y WHERE y.tenant_id = p_tenant AND y.id = p_id;
    IF b.id IS NULL OR b.state <> 'paid' THEN RETURN NULL; END IF;
    -- per branch: commission owed and staff debt cleared, the money that left, and what one branch paid for another. Posted also when nothing was paid out.
    SELECT jsonb_agg(k.j) INTO v FROM (
      SELECT q.j FROM (SELECT m.branch_id, sum(m.payable) AS payable, sum(m.debt) AS debt, sum(m.money) AS money, sum(m.between_branches) AS between_branches,
                                (SELECT coalesce(sum(tx.tax), 0) FROM public.commission_payout_taxes(p_tenant, b.id) tx WHERE tx.branch_id IS NOT DISTINCT FROM m.branch_id) AS tax
                         FROM public.commission_payout_moves(p_tenant, b.id) m GROUP BY m.branch_id) s
       CROSS JOIN LATERAL (VALUES
         (1, public.jl('commission_payable', s.branch_id, greatest(s.payable, 0)::bigint, greatest(-s.payable, 0)::bigint)),
         (2, public.jl('staff_receivable', s.branch_id, greatest(-s.debt, 0)::bigint, greatest(s.debt, 0)::bigint)),
         (3, public.jl(public.ledger_cash_out(b.paid_method, public.tax_local_date(p_tenant, b.paid_at, NULL)), s.branch_id, 0, s.money::bigint)),
         (4, public.jl('inter_branch_clearing', s.branch_id, greatest(-s.between_branches, 0)::bigint, greatest(s.between_branches, 0)::bigint)),
         (5, public.jl('income_tax_payable', s.branch_id, 0, s.tax::bigint))) q(n, j)
       ORDER BY s.branch_id, q.n) k;
    IF v IS NULL THEN RETURN NULL; END IF;
    RETURN public.ledger_post(p_tenant, 'auto', 'commission_paid:' || b.id, 'CommissionPaid', 'payout_batch', b.id, p_event,
      public.tax_local_date(p_tenant, b.paid_at, NULL), v, NULL, NULL, NULL);
  END IF;
  RETURN NULL;
END
$function$
;--> statement-breakpoint

-- ledger_map_version (from 0273_cash_drawer_petty_bank.sql)
CREATE OR REPLACE FUNCTION public.ledger_map_version()
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$ SELECT 'draft-11-2026-12-24-p30'::text $function$
;
