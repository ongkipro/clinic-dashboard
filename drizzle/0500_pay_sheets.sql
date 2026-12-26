-- 0500_pay_sheets: wpeopl (PF-2, PR-23). Expand only. R3 money and pay of staff: REVIEW_REQUIRED.
-- Rekap Bayaran: once a month one sheet for the clinic with uang duduk (a rate per attended shift, read from Kehadiran 0480), typed bonuses, additions,
-- deductions and tax, beside the approved commission batch of the same month. Finance submits, the owner approves, finance pays both with one press, and
-- everybody reads one slip. The commission batch stays the source of commission: no figure of it is stored here, and while it stands in a submitted sheet it
-- is paid through that sheet only (commission_batch_mark_paid below).
-- Uang duduk is counted by difference: what the shifts are worth now minus what earlier sheets counted. So an attendance corrected after the approval comes
-- back as a correction in the next sheet, and nothing is counted twice or lost, also when the closing day (SET-44) changes.
-- No basic salary, no BPJS, no tax calculation (A-09): tax is an amount finance types.
-- Rollback: the older image never calls these functions; a sheet left approved keeps its commission batch from being paid by the older page: reject or pay it first.
CREATE TABLE public.pay_rates (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	staff_id uuid NOT NULL,
	amount bigint NOT NULL,
	basis text NOT NULL,
	effective_from date NOT NULL,
	set_by uuid NOT NULL,
	set_as text NOT NULL,
	set_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT pay_rates_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT pay_rates_check CHECK (amount BETWEEN 0 AND 100000000 AND basis IN ('plus','higher') AND set_as IN ('owner','finance')),
	CONSTRAINT pay_rates_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT pay_rates_staff_fk FOREIGN KEY (tenant_id, staff_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT pay_rates_set_by_fk FOREIGN KEY (tenant_id, set_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX pay_rates_staff_idx ON public.pay_rates USING btree (tenant_id, staff_id, effective_from DESC, set_at DESC);--> statement-breakpoint
CREATE TABLE public.pay_sheets (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	period_key text NOT NULL,
	first_day date,
	last_day date,
	state text DEFAULT 'draft' NOT NULL,
	batch_id uuid,
	batch_apart boolean DEFAULT false NOT NULL,
	approval_id uuid,
	submitted_by uuid,
	submitted_at timestamp with time zone,
	paid_by uuid,
	paid_at timestamp with time zone,
	paid_method text,
	created_by uuid NOT NULL,
	created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT pay_sheets_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT pay_sheets_period_key UNIQUE (tenant_id, period_key),
	CONSTRAINT pay_sheets_check CHECK (period_key ~ '^\d{4}-\d{2}$' AND state IN ('draft','pending_approval','approved','paid')
      AND (state = 'draft') = (submitted_at IS NULL) AND (state = 'draft') = (first_day IS NULL) AND (first_day IS NULL) = (last_day IS NULL) AND last_day >= first_day
      AND (submitted_at IS NULL) = (submitted_by IS NULL) AND (state = 'draft' OR approval_id IS NOT NULL) AND (state <> 'draft' OR batch_id IS NULL) AND (batch_id IS NOT NULL OR NOT batch_apart)
      AND (state = 'paid') = (paid_at IS NOT NULL) AND (paid_at IS NULL) = (paid_by IS NULL) AND (paid_at IS NULL) = (paid_method IS NULL) AND (paid_method IS NULL OR paid_method IN ('cash','transfer'))),
	CONSTRAINT pay_sheets_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT pay_sheets_batch_fk FOREIGN KEY (tenant_id, batch_id) REFERENCES public.payout_batches(tenant_id, id) ON DELETE restrict,
	CONSTRAINT pay_sheets_approval_fk FOREIGN KEY (tenant_id, approval_id) REFERENCES public.approvals(tenant_id, id) ON DELETE restrict,
	CONSTRAINT pay_sheets_submitted_by_fk FOREIGN KEY (tenant_id, submitted_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT pay_sheets_paid_by_fk FOREIGN KEY (tenant_id, paid_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT pay_sheets_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE UNIQUE INDEX pay_sheets_batch_key ON public.pay_sheets USING btree (tenant_id, batch_id) WHERE batch_id IS NOT NULL;--> statement-breakpoint
-- What finance types: the amount is always positive, the kind says the direction. Taken back while the sheet is a draft, never deleted.
CREATE TABLE public.pay_items (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	sheet_id uuid NOT NULL,
	staff_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	kind text NOT NULL,
	amount bigint NOT NULL,
	reason text NOT NULL,
	entered_by uuid NOT NULL,
	entered_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	voided_by uuid,
	voided_at timestamp with time zone,
	CONSTRAINT pay_items_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT pay_items_check CHECK (kind IN ('bonus','addition','deduction','tax') AND amount BETWEEN 1 AND 1000000000 AND length(btrim(reason)) BETWEEN 3 AND 500 AND (voided_at IS NULL) = (voided_by IS NULL)),
	CONSTRAINT pay_items_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT pay_items_sheet_fk FOREIGN KEY (tenant_id, sheet_id) REFERENCES public.pay_sheets(tenant_id, id) ON DELETE restrict,
	CONSTRAINT pay_items_staff_fk FOREIGN KEY (tenant_id, staff_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT pay_items_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
	CONSTRAINT pay_items_entered_by_fk FOREIGN KEY (tenant_id, entered_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT pay_items_voided_by_fk FOREIGN KEY (tenant_id, voided_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX pay_items_sheet_idx ON public.pay_items USING btree (tenant_id, sheet_id, staff_id);--> statement-breakpoint
-- The shifts a submitted sheet counted: `amount` and `shifts` are differences (a shift of its own month: +1 and the rate; a correction may be below zero).
CREATE TABLE public.pay_shifts (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	sheet_id uuid NOT NULL,
	staff_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	for_period text NOT NULL,
	work_date date NOT NULL,
	starts_at timestamp with time zone NOT NULL,
	shifts smallint NOT NULL,
	amount bigint NOT NULL,
	CONSTRAINT pay_shifts_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT pay_shifts_key UNIQUE (tenant_id, sheet_id, staff_id, branch_id, starts_at),
	CONSTRAINT pay_shifts_check CHECK (shifts BETWEEN -1 AND 1 AND for_period ~ '^\d{4}-\d{2}$'),
	CONSTRAINT pay_shifts_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT pay_shifts_sheet_fk FOREIGN KEY (tenant_id, sheet_id) REFERENCES public.pay_sheets(tenant_id, id) ON DELETE restrict,
	CONSTRAINT pay_shifts_staff_fk FOREIGN KEY (tenant_id, staff_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT pay_shifts_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX pay_shifts_period_idx ON public.pay_shifts USING btree (tenant_id, for_period, staff_id);--> statement-breakpoint
-- The same per person, branch and month: `seat` the worth of the shifts, `paid` what is paid of it (less when somebody gets the higher of uang duduk and commission).
CREATE TABLE public.pay_seats (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	sheet_id uuid NOT NULL,
	staff_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	for_period text NOT NULL,
	shifts integer NOT NULL,
	seat bigint NOT NULL,
	paid bigint NOT NULL,
	CONSTRAINT pay_seats_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT pay_seats_key UNIQUE (tenant_id, sheet_id, staff_id, branch_id, for_period),
	CONSTRAINT pay_seats_check CHECK (for_period ~ '^\d{4}-\d{2}$'),
	CONSTRAINT pay_seats_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT pay_seats_sheet_fk FOREIGN KEY (tenant_id, sheet_id) REFERENCES public.pay_sheets(tenant_id, id) ON DELETE restrict,
	CONSTRAINT pay_seats_staff_fk FOREIGN KEY (tenant_id, staff_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT pay_seats_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX pay_seats_period_idx ON public.pay_seats USING btree (tenant_id, for_period, staff_id);--> statement-breakpoint
-- No grant and no policy: only the functions below read and write the five tables.
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.pay_rates', 'tenant-shared', 'pay', '{}', 'pay_rate_set (src/modules/pay)', 'none: one rate for every branch'),
  ('public.pay_sheets', 'tenant-shared', 'pay', '{}', 'pay_item_add, pay_sheet_send, pay_sheet_pay, pay_sheet_sync (src/modules/pay)', 'none: one sheet a month for the clinic'),
  ('public.pay_items', 'tenant-shared', 'pay', '{}', 'pay_item_add, pay_item_void (src/modules/pay)', 'branch that carries the cost'),
  ('public.pay_shifts', 'tenant-shared', 'pay', '{}', 'pay_sheet_send, pay_sheet_sync (src/modules/pay)', 'branch of the shift'),
  ('public.pay_seats', 'tenant-shared', 'pay', '{}', 'pay_sheet_send, pay_sheet_sync (src/modules/pay)', 'branch of the shifts');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES
  ('public.pay_rates', 'never'), ('public.pay_sheets', 'never'), ('public.pay_items', 'never'), ('public.pay_shifts', 'never'), ('public.pay_seats', 'never');--> statement-breakpoint
CREATE FUNCTION public.pay_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'pay_sheets' AND TG_OP = 'INSERT' THEN
    IF NEW.state <> 'draft' THEN
      RAISE EXCEPTION 'a pay sheet opens as a draft' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  ELSIF TG_TABLE_NAME = 'pay_sheets' AND TG_OP = 'UPDATE' THEN
    IF (NEW.id, NEW.tenant_id, NEW.period_key, NEW.created_by, NEW.created_at) IS NOT DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.period_key, OLD.created_by, OLD.created_at)
       AND (OLD.state = 'draft' AND NEW.state = 'pending_approval' OR OLD.state = 'pending_approval' AND NEW.state = 'draft'
            OR (OLD.state = 'pending_approval' AND NEW.state = 'approved' OR OLD.state = 'approved' AND NEW.state = 'paid')
               AND to_jsonb(NEW) - ARRAY['state','paid_by','paid_at','paid_method'] = to_jsonb(OLD) - ARRAY['state','paid_by','paid_at','paid_method']) THEN
      RETURN NEW;
    END IF;
  ELSIF TG_TABLE_NAME = 'pay_items' AND TG_OP = 'UPDATE' THEN
    IF OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL AND to_jsonb(NEW) - ARRAY['voided_at','voided_by'] = to_jsonb(OLD) - ARRAY['voided_at','voided_by']
       AND EXISTS (SELECT 1 FROM public.pay_sheets s WHERE s.tenant_id = OLD.tenant_id AND s.id = OLD.sheet_id AND s.state = 'draft') THEN
      RETURN NEW;
    END IF;
  ELSIF TG_TABLE_NAME IN ('pay_shifts','pay_seats') AND TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.pay_sheets s WHERE s.tenant_id = OLD.tenant_id AND s.id = OLD.sheet_id AND s.state = 'draft') THEN
      RETURN OLD; -- a sheet the owner sent back counts afresh
    END IF;
  END IF;
  RAISE EXCEPTION 'pay is corrected by a new row or in the next sheet, never changed or deleted' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_guard() FROM PUBLIC;--> statement-breakpoint
ALTER TABLE public.pay_rates ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER pay_rates_guard BEFORE UPDATE OR DELETE ON public.pay_rates FOR EACH ROW EXECUTE FUNCTION public.pay_guard();--> statement-breakpoint
ALTER TABLE public.pay_rates ENABLE ALWAYS TRIGGER pay_rates_guard;--> statement-breakpoint
CREATE TRIGGER pay_rates_no_truncate BEFORE TRUNCATE ON public.pay_rates FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.pay_rates ENABLE ALWAYS TRIGGER pay_rates_no_truncate;--> statement-breakpoint
ALTER TABLE public.pay_sheets ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER pay_sheets_guard BEFORE INSERT OR UPDATE OR DELETE ON public.pay_sheets FOR EACH ROW EXECUTE FUNCTION public.pay_guard();--> statement-breakpoint
ALTER TABLE public.pay_sheets ENABLE ALWAYS TRIGGER pay_sheets_guard;--> statement-breakpoint
CREATE TRIGGER pay_sheets_no_truncate BEFORE TRUNCATE ON public.pay_sheets FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.pay_sheets ENABLE ALWAYS TRIGGER pay_sheets_no_truncate;--> statement-breakpoint
ALTER TABLE public.pay_items ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER pay_items_guard BEFORE UPDATE OR DELETE ON public.pay_items FOR EACH ROW EXECUTE FUNCTION public.pay_guard();--> statement-breakpoint
ALTER TABLE public.pay_items ENABLE ALWAYS TRIGGER pay_items_guard;--> statement-breakpoint
CREATE TRIGGER pay_items_no_truncate BEFORE TRUNCATE ON public.pay_items FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.pay_items ENABLE ALWAYS TRIGGER pay_items_no_truncate;--> statement-breakpoint
ALTER TABLE public.pay_shifts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER pay_shifts_guard BEFORE UPDATE OR DELETE ON public.pay_shifts FOR EACH ROW EXECUTE FUNCTION public.pay_guard();--> statement-breakpoint
ALTER TABLE public.pay_shifts ENABLE ALWAYS TRIGGER pay_shifts_guard;--> statement-breakpoint
CREATE TRIGGER pay_shifts_no_truncate BEFORE TRUNCATE ON public.pay_shifts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.pay_shifts ENABLE ALWAYS TRIGGER pay_shifts_no_truncate;--> statement-breakpoint
ALTER TABLE public.pay_seats ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER pay_seats_guard BEFORE UPDATE OR DELETE ON public.pay_seats FOR EACH ROW EXECUTE FUNCTION public.pay_guard();--> statement-breakpoint
ALTER TABLE public.pay_seats ENABLE ALWAYS TRIGGER pay_seats_guard;--> statement-breakpoint
CREATE TRIGGER pay_seats_no_truncate BEFORE TRUNCATE ON public.pay_seats FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.pay_seats ENABLE ALWAYS TRIGGER pay_seats_no_truncate;--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds) VALUES
  ('pay_paid', 'Bayaran Anda sudah dibayar', '{owner,admin_pusat,manager,facility_head,records_officer,fo_cashier,bc,doctor,nurse,therapist,pharmacist,finance,central_cs,marketing,purchasing,auditor}', '{pay_sheet}');--> statement-breakpoint
INSERT INTO public.approval_types (key, label, requester_roles, approver_roles, owner_self) VALUES
  ('pay_sheet', 'Rekap Bayaran', '{finance}', '{owner}', false);--> statement-breakpoint
UPDATE public.event_consumers SET event_types = (SELECT array_agg(DISTINCT x) FROM unnest(event_types || ARRAY['PaySheetApproved','PaySheetPaid']) AS x) WHERE name = 'ledger.posting';--> statement-breakpoint

-- ── What counts now ──
-- The rate of a person on a day: the newest start on or before it, of two with one start the one set last. Amount 0 = none.
CREATE FUNCTION public.pay_rate_at(p_tenant uuid, p_staff uuid, p_day date, OUT amount bigint, OUT basis text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT r.amount, r.basis FROM public.pay_rates r WHERE r.tenant_id = p_tenant AND r.staff_id = p_staff AND r.effective_from <= p_day ORDER BY r.effective_from DESC, r.set_at DESC, r.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_rate_at(uuid, uuid, date) FROM PUBLIC;--> statement-breakpoint

-- The days of a month as commission counts them (SET-44), cut to what neighbouring submitted sheets left: a changed closing day never takes a shift twice or drops one.
CREATE FUNCTION public.pay_period(p_tenant uuid, p_key text, OUT first_day date, OUT last_day date)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  m date := to_date(p_key || '-01', 'YYYY-MM-DD');
  c record;
  v date;
BEGIN
  SELECT s.first_day, s.last_day INTO first_day, last_day FROM public.pay_sheets s WHERE s.tenant_id = p_tenant AND s.period_key = p_key AND s.state <> 'draft';
  IF FOUND THEN
    RETURN;
  END IF;
  c := public.commission_period(p_tenant, p_key);
  first_day := (c.period_start AT TIME ZONE 'Asia/Jakarta')::date;
  last_day := (c.period_end AT TIME ZONE 'Asia/Jakarta')::date - 1;
  SELECT s.last_day + 1 INTO v FROM public.pay_sheets s WHERE s.tenant_id = p_tenant AND s.period_key = to_char(m - interval '1 month', 'YYYY-MM') AND s.state <> 'draft';
  first_day := coalesce(v, first_day);
  v := NULL;
  SELECT s.first_day - 1 INTO v FROM public.pay_sheets s WHERE s.tenant_id = p_tenant AND s.period_key = to_char(m + interval '1 month', 'YYYY-MM') AND s.state <> 'draft';
  last_day := greatest(first_day, coalesce(v, last_day));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_period(uuid, text) FROM PUBLIC;--> statement-breakpoint

-- The shifts of a month against what sheets counted of it so far. Only the days a sheet may still correct are read again: attendance is corrected up to
-- 92 days back and a rate starts at most 92 days back, so the months whose last day lies within 125 days before this one.
CREATE FUNCTION public.pay_shift_rows(p_tenant uuid, p_key text, p_staff uuid)
RETURNS TABLE (for_period text, staff_id uuid, branch_id uuid, work_date date, starts_at timestamptz, now_shifts integer, now_amount bigint, was_shifts integer, was_amount bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH own AS (SELECT x.first_day, x.last_day FROM public.pay_period(p_tenant, p_key) x),
  per AS MATERIALIZED (
    SELECT p_key AS k, own.first_day, own.last_day FROM own
    UNION ALL
    SELECT s.period_key, s.first_day, s.last_day FROM public.pay_sheets s, own WHERE s.tenant_id = p_tenant AND s.state <> 'draft' AND s.period_key < p_key AND s.last_day >= own.first_day - 125
  ), now AS (
    SELECT per.k, r.staff_id, r.branch_id, r.work_date, r.starts, 1 AS n, coalesce(q.amount, 0) AS amount
      FROM per JOIN public.branches b ON b.tenant_id = p_tenant
      CROSS JOIN LATERAL public.attendance_rows(p_tenant, b.id, per.first_day, per.last_day, p_staff) r
      CROSS JOIN LATERAL public.pay_rate_at(p_tenant, r.staff_id, r.work_date) q
     WHERE r.status IN ('present','late')
  ), was AS (
    SELECT x.for_period AS k, x.staff_id, x.branch_id, x.work_date, x.starts_at, sum(x.shifts)::integer AS n, sum(x.amount)::bigint AS amount
      FROM public.pay_shifts x JOIN per ON per.k = x.for_period WHERE x.tenant_id = p_tenant AND (p_staff IS NULL OR x.staff_id = p_staff) GROUP BY 1, 2, 3, 4, 5
  )
  SELECT coalesce(n.k, w.k), coalesce(n.staff_id, w.staff_id), coalesce(n.branch_id, w.branch_id), coalesce(n.work_date, w.work_date), coalesce(n.starts, w.starts_at),
         coalesce(n.n, 0), coalesce(n.amount, 0), coalesce(w.n, 0), coalesce(w.amount, 0)
    FROM now n FULL JOIN was w ON w.k = n.k AND w.staff_id = n.staff_id AND w.branch_id = n.branch_id AND w.starts_at = n.starts
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_shift_rows(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint

-- What the sheet of a month adds: per person, branch and month the difference to what was counted. Somebody with the basis 'higher' gets, over the whole
-- month and all branches, only what uang duduk is above their commission of that month (lowered by what was taken back in it), shared over the branches by uang duduk.
-- lazy: one comparison a month, no choice per shift; a clinic that compares per day needs its own rule here.
CREATE FUNCTION public.pay_seat_rows(p_tenant uuid, p_key text, p_staff uuid)
RETURNS TABLE (for_period text, staff_id uuid, branch_id uuid, shifts integer, seat bigint, paid bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH s AS MATERIALIZED (
    SELECT x.for_period, x.staff_id, x.branch_id, sum(x.now_shifts)::integer AS n, sum(x.now_amount)::bigint AS seat FROM public.pay_shift_rows(p_tenant, p_key, p_staff) x GROUP BY 1, 2, 3
  ), t AS (
    SELECT s.*, sum(s.seat) OVER w AS hi, sum(s.seat) OVER (PARTITION BY s.for_period, s.staff_id) AS total FROM s WINDOW w AS (PARTITION BY s.for_period, s.staff_id ORDER BY s.branch_id)
  ), due AS (
    SELECT t.*, CASE WHEN q.basis = 'higher' THEN greatest(0, t.total - coalesce(l.earned, 0)) ELSE t.total END AS pay
      FROM t
      CROSS JOIN LATERAL public.pay_period(p_tenant, t.for_period) d
      LEFT JOIN LATERAL public.pay_rate_at(p_tenant, t.staff_id, d.last_day) q ON true
      LEFT JOIN LATERAL (SELECT y.gross - coalesce(y.lowered, 0) AS earned FROM public.payout_batches b JOIN public.payout_batch_lines y ON y.tenant_id = b.tenant_id AND y.batch_id = b.id
                          WHERE b.tenant_id = p_tenant AND b.period_key = t.for_period AND b.state IN ('approved','paid') AND y.staff_id = t.staff_id) l ON true
  ), was AS (
    SELECT x.for_period, x.staff_id, x.branch_id, sum(x.shifts)::integer AS n, sum(x.seat)::bigint AS seat, sum(x.paid)::bigint AS paid
      FROM public.pay_seats x WHERE x.tenant_id = p_tenant AND x.for_period IN (SELECT DISTINCT s.for_period FROM s) AND (p_staff IS NULL OR x.staff_id = p_staff) GROUP BY 1, 2, 3
  )
  SELECT due.for_period, due.staff_id, due.branch_id, due.n - coalesce(w.n, 0), due.seat - coalesce(w.seat, 0),
         CASE WHEN due.total = 0 THEN 0 ELSE (div(due.pay * due.hi, due.total) - div(due.pay * (due.hi - due.seat), due.total))::bigint END - coalesce(w.paid, 0)
    FROM due LEFT JOIN was w ON w.for_period = due.for_period AND w.staff_id = due.staff_id AND w.branch_id = due.branch_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_seat_rows(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint

-- The commission batch of the month that goes with the sheet: the one stored with a submitted sheet, else the batch of that month.
CREATE FUNCTION public.pay_batch(p_tenant uuid, p_key text) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN s.state IS NULL OR s.state = 'draft' THEN b.id ELSE s.batch_id END
    FROM (SELECT 1) one LEFT JOIN public.pay_sheets s ON s.tenant_id = p_tenant AND s.period_key = p_key LEFT JOIN public.payout_batches b ON b.tenant_id = p_tenant AND b.period_key = p_key
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_batch(uuid, text) FROM PUBLIC;--> statement-breakpoint

-- The people of a sheet. `commission` is what the batch pays them after what it held back; `withheld` its tax once paid. `total` counts it only when it is paid with the sheet.
-- `waits`: below zero without anything typed, so left out; the difference comes back by itself in the next sheet.
CREATE FUNCTION public.pay_people(p_tenant uuid, p_key text, p_staff uuid)
RETURNS TABLE (staff_id uuid, shifts integer, seat bigint, seat_paid bigint, correction bigint, bonus bigint, addition bigint, deduction bigint, tax bigint, earned bigint, commission bigint, withheld bigint, total bigint, typed boolean, waits boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH sh AS (SELECT s.id, s.state, s.batch_apart FROM public.pay_sheets s WHERE s.tenant_id = p_tenant AND s.period_key = p_key),
  b AS (SELECT x.id, x.state, CASE WHEN (SELECT sh.state FROM sh) <> 'draft' THEN (SELECT sh.batch_apart FROM sh) ELSE x.state = 'paid' END AS apart FROM public.payout_batches x WHERE x.tenant_id = p_tenant AND x.id = public.pay_batch(p_tenant, p_key)),
  seats AS (
    SELECT x.for_period, x.staff_id, x.shifts, x.seat, x.paid FROM public.pay_seats x JOIN sh ON sh.id = x.sheet_id AND sh.state <> 'draft' WHERE x.tenant_id = p_tenant AND (p_staff IS NULL OR x.staff_id = p_staff)
    UNION ALL
    SELECT x.for_period, x.staff_id, x.shifts, x.seat, x.paid FROM public.pay_seat_rows(p_tenant, CASE WHEN EXISTS (SELECT 1 FROM sh WHERE sh.state <> 'draft') THEN NULL ELSE p_key END, p_staff) x
  ), s AS (
    SELECT seats.staff_id, sum(seats.shifts) FILTER (WHERE seats.for_period = p_key)::integer AS n, sum(seats.seat) FILTER (WHERE seats.for_period = p_key)::bigint AS seat,
           sum(seats.paid) FILTER (WHERE seats.for_period = p_key)::bigint AS paid, sum(seats.paid) FILTER (WHERE seats.for_period <> p_key)::bigint AS fix FROM seats GROUP BY 1
  ), i AS (
    SELECT x.staff_id, coalesce(sum(x.amount) FILTER (WHERE x.kind = 'bonus'), 0)::bigint AS bonus, coalesce(sum(x.amount) FILTER (WHERE x.kind = 'addition'), 0)::bigint AS addition,
           coalesce(sum(x.amount) FILTER (WHERE x.kind = 'deduction'), 0)::bigint AS deduction, coalesce(sum(x.amount) FILTER (WHERE x.kind = 'tax'), 0)::bigint AS tax
      FROM public.pay_items x JOIN sh ON sh.id = x.sheet_id WHERE x.tenant_id = p_tenant AND x.voided_at IS NULL AND (p_staff IS NULL OR x.staff_id = p_staff) GROUP BY 1
  ), l AS (
    SELECT y.staff_id, y.gross - coalesce(y.lowered, 0) AS earned, y.net_payable, b.apart, (SELECT t.withheld FROM public.payout_batch_taxes t WHERE t.tenant_id = y.tenant_id AND t.batch_id = y.batch_id AND t.staff_id = y.staff_id) AS withheld
      FROM public.payout_batch_lines y JOIN b ON b.id = y.batch_id AND b.state IN ('approved','paid') WHERE y.tenant_id = p_tenant AND (p_staff IS NULL OR y.staff_id = p_staff)
  ), z AS (
    SELECT k.staff_id, coalesce(s.n, 0) AS n, coalesce(s.seat, 0) AS seat, coalesce(s.paid, 0) AS paid, coalesce(s.fix, 0) AS fix, coalesce(i.bonus, 0) AS bonus, coalesce(i.addition, 0) AS addition,
           coalesce(i.deduction, 0) AS deduction, coalesce(i.tax, 0) AS tax, coalesce(l.earned, 0) AS earned, coalesce(l.net_payable, 0) AS net, coalesce(l.withheld, 0) AS withheld, i.staff_id IS NOT NULL AS typed,
           coalesce(s.paid, 0) + coalesce(s.fix, 0) + coalesce(i.bonus, 0) + coalesce(i.addition, 0) - coalesce(i.deduction, 0) - coalesce(i.tax, 0) + CASE WHEN l.apart THEN 0 ELSE coalesce(l.net_payable, 0) - coalesce(l.withheld, 0) END AS total
      FROM (SELECT s.staff_id FROM s UNION SELECT i.staff_id FROM i UNION SELECT l.staff_id FROM l) k
      LEFT JOIN s ON s.staff_id = k.staff_id LEFT JOIN i ON i.staff_id = k.staff_id LEFT JOIN l ON l.staff_id = k.staff_id
  )
  SELECT z.staff_id, z.n, z.seat, z.paid, z.fix, z.bonus, z.addition, z.deduction, z.tax, z.earned, z.net, z.withheld, z.total, z.typed, z.total < 0 AND NOT z.typed FROM z
   WHERE z.n <> 0 OR z.seat <> 0 OR z.paid <> 0 OR z.fix <> 0 OR z.typed OR z.earned <> 0 OR z.net <> 0
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_people(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint

-- ── The pages ──
CREATE FUNCTION public.pay_reader(OUT tenant_id uuid, OUT staff_id uuid, OUT role text)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT a.tenant_id, a.staff_id, a.role INTO tenant_id, staff_id, role FROM public.approval_actor() a;
  IF role NOT IN ('owner','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read pay sheets' USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_reader() FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.pay_key(p_key text) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_key IS NULL OR p_key !~ '^20\d{2}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: month' USING ERRCODE = '22023';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_key(text) FROM PUBLIC;--> statement-breakpoint

-- What keeps a draft from being sent, in the order it is solved.
CREATE FUNCTION public.pay_blocks(p_tenant uuid, p_key text) RETURNS text[]
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT array_remove(ARRAY[
    CASE WHEN d.last_day >= (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date THEN 'period_open' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.pay_sheets s WHERE s.tenant_id = p_tenant AND s.period_key < p_key AND s.state = 'pending_approval') THEN 'earlier_sheet_open' END,
    CASE WHEN b.id IS NULL AND EXISTS (SELECT 1 FROM public.commission_entitlements e, public.commission_period(p_tenant, p_key) c WHERE e.tenant_id = p_tenant AND e.amount <> 0 AND e.accrued_at >= c.period_start AND e.accrued_at < c.period_end
                 AND NOT EXISTS (SELECT 1 FROM public.payout_batch_items i WHERE i.tenant_id = p_tenant AND i.entitlement_id = e.id)) THEN 'commission_open' END,
    CASE WHEN b.state IN ('draft','pending_approval') THEN 'commission_not_approved' END], NULL)
    FROM public.pay_period(p_tenant, p_key) d LEFT JOIN public.payout_batches b ON b.tenant_id = p_tenant AND b.period_key = p_key
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_blocks(uuid, text) FROM PUBLIC;--> statement-breakpoint

-- What was read before a press: names nothing, changes with every figure of the sheet.
CREATE FUNCTION public.pay_seen(p_tenant uuid, p_key text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT md5(coalesce(string_agg(concat_ws(':', p.staff_id, p.shifts, p.seat_paid, p.correction, p.bonus, p.addition, p.deduction, p.tax, p.commission, p.total, p.waits), ',' ORDER BY p.staff_id), '')) FROM public.pay_people(p_tenant, p_key, NULL) p
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_seen(uuid, text) FROM PUBLIC;--> statement-breakpoint

-- Rekap Bayaran of a month: Owner, finance, auditor.
CREATE FUNCTION public.pay_month(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pay_reader();
  s public.pay_sheets;
  b public.payout_batches;
  d record;
  v_people jsonb;
BEGIN
  PERFORM public.pay_key(p_key);
  SELECT * INTO s FROM public.pay_sheets x WHERE x.tenant_id = a.tenant_id AND x.period_key = p_key;
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = public.pay_batch(a.tenant_id, p_key);
  d := public.pay_period(a.tenant_id, p_key);
  SELECT coalesce(jsonb_agg(to_jsonb(p) || jsonb_build_object('staff', st.display_name,
           'basis', (SELECT q.basis FROM public.pay_rate_at(a.tenant_id, p.staff_id, d.last_day) q), 'rate', (SELECT q.amount FROM public.pay_rate_at(a.tenant_id, p.staff_id, d.last_day) q),
           'roles', (SELECT coalesce(jsonb_agg(r.role ORDER BY r.role), '[]'::jsonb) FROM public.staff_roles r WHERE r.tenant_id = a.tenant_id AND r.staff_id = p.staff_id),
           'left', NOT EXISTS (SELECT 1 FROM public.memberships m WHERE m.tenant_id = st.tenant_id AND m.id = st.membership_id AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()))) ORDER BY p.total DESC, st.display_name, p.staff_id), '[]'::jsonb)
    INTO v_people FROM public.pay_people(a.tenant_id, p_key, NULL) p JOIN public.staff st ON st.tenant_id = a.tenant_id AND st.id = p.staff_id;
  RETURN jsonb_build_object('role', a.role, 'period', p_key, 'first_day', d.first_day, 'last_day', d.last_day, 'id', s.id, 'state', coalesce(s.state, 'draft'),
    'approval_id', s.approval_id, 'submitted_at', s.submitted_at, 'submitted_by', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = a.tenant_id AND x.id = s.submitted_by), 'submitted_by_me', coalesce(s.submitted_by = a.staff_id, false),
    'paid_on', public.tax_local_date(a.tenant_id, s.paid_at, NULL), 'paid_method', s.paid_method,
    'sent_back', CASE WHEN coalesce(s.state, 'draft') = 'draft' THEN (SELECT ap.decision_reason FROM public.approvals ap WHERE ap.tenant_id = a.tenant_id AND ap.subject_kind = 'pay_sheet' AND ap.subject_id = s.id AND ap.state = 'rejected' ORDER BY ap.requested_at DESC, ap.id DESC LIMIT 1) END,
    'batch', CASE WHEN b.id IS NOT NULL THEN jsonb_build_object('id', b.id, 'state', b.state, 'apart', CASE WHEN coalesce(s.state, 'draft') = 'draft' THEN b.state = 'paid' ELSE s.batch_apart END,
                'net', (SELECT coalesce(sum(l.net_payable), 0) FROM public.payout_batch_lines l WHERE l.tenant_id = a.tenant_id AND l.batch_id = b.id)) END,
    'blocks', CASE WHEN coalesce(s.state, 'draft') = 'draft' THEN to_jsonb(public.pay_blocks(a.tenant_id, p_key)) ELSE '[]'::jsonb END,
    'tax_on', b.state = 'approved' AND public.feature_gate_open('commission_tax_withheld'),
    'screens', EXISTS (SELECT 1 FROM public.attendance_screens x WHERE x.tenant_id = a.tenant_id), 'rates', EXISTS (SELECT 1 FROM public.pay_rates x WHERE x.tenant_id = a.tenant_id),
    'seen', public.pay_seen(a.tenant_id, p_key), 'people', v_people, 'branches', public.pay_costs(a.tenant_id, p_key));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_month(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pay_month(text) TO clinic_app;--> statement-breakpoint

-- The cost of a sheet per branch: uang duduk and what was typed (commission is booked by its own batch). `tax` is owed to the state, not to the person.
CREATE FUNCTION public.pay_cost_rows(p_tenant uuid, p_key text) RETURNS TABLE (branch_id uuid, seat bigint, items bigint, tax bigint)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH sh AS (SELECT s.id, s.state FROM public.pay_sheets s WHERE s.tenant_id = p_tenant AND s.period_key = p_key),
  waits AS (SELECT p.staff_id FROM public.pay_people(p_tenant, p_key, NULL) p WHERE p.waits AND NOT EXISTS (SELECT 1 FROM sh WHERE sh.state <> 'draft')),
  r AS (
    SELECT x.branch_id, x.paid AS seat, 0::bigint AS items, 0::bigint AS tax FROM public.pay_seats x JOIN sh ON sh.id = x.sheet_id AND sh.state <> 'draft' WHERE x.tenant_id = p_tenant
    UNION ALL
    SELECT x.branch_id, x.paid, 0, 0 FROM public.pay_seat_rows(p_tenant, CASE WHEN EXISTS (SELECT 1 FROM sh WHERE sh.state <> 'draft') THEN NULL ELSE p_key END, NULL) x WHERE x.staff_id NOT IN (SELECT w.staff_id FROM waits w)
    UNION ALL
    SELECT x.branch_id, 0, CASE x.kind WHEN 'deduction' THEN -x.amount WHEN 'tax' THEN 0 ELSE x.amount END, CASE WHEN x.kind = 'tax' THEN x.amount ELSE 0 END
      FROM public.pay_items x JOIN sh ON sh.id = x.sheet_id WHERE x.tenant_id = p_tenant AND x.voided_at IS NULL
  )
  SELECT r.branch_id, sum(r.seat)::bigint, sum(r.items)::bigint, sum(r.tax)::bigint FROM r GROUP BY r.branch_id HAVING sum(abs(r.seat)) + sum(abs(r.items)) + sum(r.tax) <> 0
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_cost_rows(uuid, text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.pay_costs(p_tenant uuid, p_key text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('branch_id', c.branch_id, 'branch', b.name, 'seat', c.seat, 'items', c.items, 'cost', c.seat + c.items) ORDER BY b.name), '[]'::jsonb)
    FROM public.pay_cost_rows(p_tenant, p_key) c JOIN public.branches b ON b.tenant_id = p_tenant AND b.id = c.branch_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_costs(uuid, text) FROM PUBLIC;--> statement-breakpoint

-- One person in one sheet: the shifts and the typed lines behind the figures. For a draft they are computed, for a submitted sheet they are the stored rows.
CREATE FUNCTION public.pay_person_json(p_tenant uuid, p_key text, p_staff uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH sh AS (SELECT s.* FROM public.pay_sheets s WHERE s.tenant_id = p_tenant AND s.period_key = p_key),
  fixed AS (SELECT EXISTS (SELECT 1 FROM sh WHERE sh.state <> 'draft') AS yes),
  d AS (SELECT * FROM public.pay_period(p_tenant, p_key)),
  r AS (
    SELECT x.for_period, x.branch_id, x.work_date, x.starts_at, x.shifts, x.amount FROM public.pay_shifts x JOIN sh ON sh.id = x.sheet_id WHERE x.tenant_id = p_tenant AND x.staff_id = p_staff AND (SELECT fixed.yes FROM fixed)
    UNION ALL
    SELECT x.for_period, x.branch_id, x.work_date, x.starts_at, x.now_shifts - x.was_shifts, x.now_amount - x.was_amount FROM public.pay_shift_rows(p_tenant, p_key, p_staff) x
     WHERE NOT (SELECT fixed.yes FROM fixed) AND (x.now_shifts <> x.was_shifts OR x.now_amount <> x.was_amount)
  ), e AS (
    SELECT x.for_period, sum(x.paid)::bigint AS paid FROM public.pay_seats x JOIN sh ON sh.id = x.sheet_id WHERE x.tenant_id = p_tenant AND x.staff_id = p_staff AND (SELECT fixed.yes FROM fixed) GROUP BY 1
    UNION ALL
    SELECT x.for_period, sum(x.paid)::bigint FROM public.pay_seat_rows(p_tenant, p_key, p_staff) x WHERE NOT (SELECT fixed.yes FROM fixed) GROUP BY 1
  )
  SELECT jsonb_build_object('staff_id', p_staff, 'staff', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = p_tenant AND s.id = p_staff),
    'roles', (SELECT coalesce(jsonb_agg(x.role ORDER BY x.role), '[]'::jsonb) FROM public.staff_roles x WHERE x.tenant_id = p_tenant AND x.staff_id = p_staff),
    'period', p_key, 'first_day', d.first_day, 'last_day', d.last_day,
    'basis', (SELECT q.basis FROM public.pay_rate_at(p_tenant, p_staff, d.last_day) q), 'rate', (SELECT q.amount FROM public.pay_rate_at(p_tenant, p_staff, d.last_day) q),
    'sums', (SELECT to_jsonb(p) FROM public.pay_people(p_tenant, p_key, p_staff) p),
    'shifts', coalesce((SELECT jsonb_agg(jsonb_build_object('for_period', r.for_period, 'branch', b.name, 'timezone', b.timezone, 'date', r.work_date, 'starts', r.starts_at, 'shifts', r.shifts, 'amount', r.amount) ORDER BY r.for_period DESC, r.starts_at, b.name)
                          FROM r JOIN public.branches b ON b.tenant_id = p_tenant AND b.id = r.branch_id), '[]'::jsonb),
    'corrections', coalesce((SELECT jsonb_agg(jsonb_build_object('period', e.for_period, 'paid', e.paid) ORDER BY e.for_period) FROM e WHERE e.for_period <> p_key AND e.paid <> 0), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'amount', i.amount, 'reason', i.reason, 'branch', b.name, 'by', w.display_name, 'at', i.entered_at) ORDER BY i.entered_at, i.id)
                         FROM public.pay_items i JOIN sh ON sh.id = i.sheet_id JOIN public.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id JOIN public.staff w ON w.tenant_id = i.tenant_id AND w.id = i.entered_by
                        WHERE i.tenant_id = p_tenant AND i.staff_id = p_staff AND i.voided_at IS NULL), '[]'::jsonb),
    'sheet_id', (SELECT sh.id FROM sh), 'state', coalesce((SELECT sh.state FROM sh), 'draft'), 'batch_id', public.pay_batch(p_tenant, p_key), 'batch_apart', coalesce((SELECT sh.batch_apart FROM sh), false),
    'paid_on', (SELECT public.tax_local_date(p_tenant, sh.paid_at, NULL) FROM sh), 'paid_method', (SELECT sh.paid_method FROM sh))
    FROM d
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_person_json(uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.pay_person(p_key text, p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pay_reader();
BEGIN
  PERFORM public.pay_key(p_key);
  IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = p_staff) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN public.pay_person_json(a.tenant_id, p_key, p_staff) || jsonb_build_object('role', a.role,
    'home', (SELECT sb.branch_id FROM public.staff_branches sb WHERE sb.tenant_id = a.tenant_id AND sb.staff_id = p_staff ORDER BY sb.branch_id LIMIT 1),
    'branches', (SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name) FROM public.branches b WHERE b.tenant_id = a.tenant_id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_person(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pay_person(text, uuid) TO clinic_app;--> statement-breakpoint

-- The slip: of a paid sheet, for the person; Owner, finance and auditor for anybody. A manager or Admin Pusat never reads somebody else's pay (DEC-099).
CREATE FUNCTION public.pay_slip(p_sheet uuid, p_staff uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  s public.pay_sheets;
  v_staff uuid;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  v_staff := coalesce(p_staff, a.staff_id);
  IF v_staff = a.staff_id OR a.role IN ('owner','finance','auditor') THEN
    SELECT * INTO s FROM public.pay_sheets x WHERE x.tenant_id = a.tenant_id AND x.id = p_sheet AND x.state = 'paid';
  END IF;
  IF s.id IS NULL OR NOT EXISTS (SELECT 1 FROM public.pay_people(a.tenant_id, s.period_key, v_staff)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: slip not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN public.pay_person_json(a.tenant_id, s.period_key, v_staff) || jsonb_build_object('clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = a.tenant_id),
    'printed_by', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = a.tenant_id AND x.id = a.staff_id), 'printed_at', clock_timestamp(),
    'timezone', coalesce((SELECT x.timezone FROM public.branches x WHERE x.tenant_id = a.tenant_id ORDER BY x.created_at, x.id LIMIT 1), 'Asia/Jakarta'));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_slip(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pay_slip(uuid, uuid) TO clinic_app;--> statement-breakpoint

-- Bayaran Saya: the caller's own paid sheets, newest first (two years).
CREATE FUNCTION public.pay_mine() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('sheet_id', s.id, 'period', s.period_key, 'paid_on', public.tax_local_date(a.tenant_id, s.paid_at, NULL), 'seat', p.seat_paid + p.correction, 'commission', p.commission - p.withheld, 'apart', s.batch_apart,
             'other', p.bonus + p.addition - p.deduction - p.tax, 'total', p.total) ORDER BY s.period_key DESC)
    FROM (SELECT x.* FROM public.pay_sheets x WHERE x.tenant_id = a.tenant_id AND x.state = 'paid' ORDER BY x.period_key DESC LIMIT 24) s CROSS JOIN LATERAL public.pay_people(a.tenant_id, s.period_key, a.staff_id) p), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_mine() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pay_mine() TO clinic_app;--> statement-breakpoint

-- The sheet a commission batch is paid with, so the commission pages lead there. For a person of the clinic who is no reader: only a paid one.
CREATE FUNCTION public.pay_sheet_of(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  RETURN (SELECT jsonb_build_object('id', s.id, 'period', s.period_key, 'state', s.state, 'apart', s.batch_apart) FROM public.pay_sheets s
           WHERE s.tenant_id = a.tenant_id AND s.batch_id = p_batch AND s.state <> 'draft' AND (s.state = 'paid' OR a.role IN ('owner','finance','auditor')));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_sheet_of(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pay_sheet_of(uuid) TO clinic_app;--> statement-breakpoint

-- Uang Duduk: everybody who works here with the rate of today, one that starts later, and what stood before.
CREATE FUNCTION public.pay_rates_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pay_reader();
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  RETURN jsonb_build_object('role', a.role, 'today', v_today, 'people', coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'staff', s.display_name,
      'roles', (SELECT coalesce(jsonb_agg(x.role ORDER BY x.role), '[]'::jsonb) FROM public.staff_roles x WHERE x.tenant_id = s.tenant_id AND x.staff_id = s.id),
      'branches', (SELECT coalesce(jsonb_agg(DISTINCT b.name), '[]'::jsonb) FROM public.staff_branches sb JOIN public.branches b ON b.tenant_id = sb.tenant_id AND b.id = sb.branch_id WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id),
      'amount', coalesce(q.amount, 0), 'basis', coalesce(q.basis, 'plus'),
      'history', (SELECT coalesce(jsonb_agg(jsonb_build_object('amount', r.amount, 'basis', r.basis, 'from', r.effective_from, 'by', w.display_name, 'at', r.set_at) ORDER BY r.effective_from DESC, r.set_at DESC, r.id DESC), '[]'::jsonb)
                    FROM public.pay_rates r JOIN public.staff w ON w.tenant_id = r.tenant_id AND w.id = r.set_by WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id)) ORDER BY s.display_name, s.id)
    FROM public.staff s LEFT JOIN LATERAL public.pay_rate_at(s.tenant_id, s.id, v_today) q ON true WHERE s.tenant_id = a.tenant_id AND EXISTS (SELECT 1 FROM public.memberships m WHERE m.tenant_id = s.tenant_id AND m.id = s.membership_id AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()))), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_rates_list() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pay_rates_list() TO clinic_app;--> statement-breakpoint

-- ── The commands ──
CREATE FUNCTION public.pay_writer(p_roles text[], OUT tenant_id uuid, OUT staff_id uuid, OUT role text)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT a.tenant_id, a.staff_id, a.role INTO tenant_id, staff_id, role FROM public.tenant_actor_lock() a;
  IF NOT role = ANY (p_roles) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not handle pay' USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_writer(text[]) FROM PUBLIC;--> statement-breakpoint
-- A rate from a day on, at most 92 days back (earlier shifts are settled) and a year ahead. The same people get the same rate with one press. Amount 0 ends it.
CREATE FUNCTION public.pay_rate_set(p_staff uuid[], p_amount bigint, p_basis text, p_from date) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pay_writer(ARRAY['owner','finance']);
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
  v_n integer;
BEGIN
  IF coalesce(cardinality(p_staff), 0) NOT BETWEEN 1 AND 100 OR p_amount IS NULL OR p_amount NOT BETWEEN 0 AND 100000000 OR coalesce(p_basis, '') NOT IN ('plus','higher') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: rate' USING ERRCODE = '22023';
  END IF;
  IF p_from IS NULL OR p_from < v_today - 92 OR p_from > v_today + 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: rate_from' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.pay_rates (tenant_id, staff_id, amount, basis, effective_from, set_by, set_as)
  SELECT a.tenant_id, s.id, p_amount, p_basis, p_from, a.staff_id, a.role FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = ANY (p_staff) AND EXISTS (SELECT 1 FROM public.memberships m WHERE m.tenant_id = s.tenant_id AND m.id = s.membership_id AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> (SELECT count(DISTINCT x) FROM unnest(p_staff) x) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('money_correction', 'staff', x, 'success', 'pay_rate_set') FROM (SELECT DISTINCT u AS x FROM unnest(p_staff) u ORDER BY u) q;
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_rate_set(uuid[], bigint, text, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pay_rate_set(uuid[], bigint, text, date) TO clinic_app;--> statement-breakpoint
-- The draft of a month, made by the first line or the submission.
CREATE FUNCTION public.pay_draft(p_tenant uuid, p_staff uuid, p_key text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  s public.pay_sheets;
BEGIN
  PERFORM public.pay_key(p_key);
  IF p_key > to_char(clock_timestamp() AT TIME ZONE 'Asia/Jakarta' + interval '1 month', 'YYYY-MM') OR p_key < to_char(clock_timestamp() AT TIME ZONE 'Asia/Jakarta' - interval '12 months', 'YYYY-MM') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: month' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM public.pay_sheets x WHERE x.tenant_id = p_tenant AND x.period_key = p_key FOR UPDATE;
  IF s.id IS NULL THEN
    INSERT INTO public.pay_sheets (tenant_id, period_key, created_by) VALUES (p_tenant, p_key, p_staff) RETURNING * INTO s;
  ELSIF s.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_draft' USING ERRCODE = '55000';
  END IF;
  RETURN s.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_draft(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.pay_item_add(p_key text, p_staff uuid, p_branch uuid, p_kind text, p_amount bigint, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pay_writer(ARRAY['finance']);
  v_sheet uuid;
  v_id uuid;
BEGIN
  IF coalesce(p_kind, '') NOT IN ('bonus','addition','deduction','tax') OR p_amount IS NULL OR p_amount NOT BETWEEN 1 AND 1000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: item' USING ERRCODE = '22023';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = p_staff) OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff or branch not found' USING ERRCODE = 'P0002';
  END IF;
  v_sheet := public.pay_draft(a.tenant_id, a.staff_id, p_key);
  INSERT INTO public.pay_items (tenant_id, sheet_id, staff_id, branch_id, kind, amount, reason, entered_by) VALUES (a.tenant_id, v_sheet, p_staff, p_branch, p_kind, p_amount, btrim(p_reason), a.staff_id) RETURNING id INTO v_id;
  PERFORM public.audit_append('money_correction', 'pay_sheet', v_sheet, 'success', 'pay_item_added');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_item_add(text, uuid, uuid, text, bigint, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pay_item_add(text, uuid, uuid, text, bigint, text) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.pay_item_void(p_item uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pay_writer(ARRAY['finance']);
  i record;
BEGIN
  SELECT x.id, x.voided_at, x.sheet_id, s.state INTO i FROM public.pay_items x JOIN public.pay_sheets s ON s.tenant_id = x.tenant_id AND s.id = x.sheet_id WHERE x.tenant_id = a.tenant_id AND x.id = p_item FOR UPDATE;
  IF i.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: item not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_draft' USING ERRCODE = '55000';
  END IF;
  IF i.voided_at IS NOT NULL THEN
    RETURN;
  END IF;
  UPDATE public.pay_items SET voided_at = clock_timestamp(), voided_by = a.staff_id WHERE tenant_id = a.tenant_id AND id = i.id;
  PERFORM public.audit_append('money_correction', 'pay_sheet', i.sheet_id, 'success', 'pay_item_removed');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_item_void(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pay_item_void(uuid) TO clinic_app;--> statement-breakpoint

-- Ajukan ke Owner: the month is over, its commission is approved, and the figures are the ones that were read. The shifts are stored as counted.
CREATE FUNCTION public.pay_sheet_send(p_key text, p_seen text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pay_writer(ARRAY['finance']);
  v_sheet uuid := public.pay_draft(a.tenant_id, a.staff_id, p_key);
  v_blocks text[] := public.pay_blocks(a.tenant_id, p_key);
  d record := public.pay_period(a.tenant_id, p_key);
  b public.payout_batches;
  v_total bigint;
  v_low text;
  v_waits uuid[];
  v_shifts jsonb;
  v_seats jsonb;
  v_approval uuid;
BEGIN
  IF cardinality(v_blocks) > 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_blocks[1] USING ERRCODE = '55000';
  END IF;
  IF public.pay_seen(a.tenant_id, p_key) IS DISTINCT FROM p_seen THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: amounts_changed' USING ERRCODE = '55000';
  END IF;
  SELECT sum(p.total) FILTER (WHERE p.total > 0), min(p.staff_id::text) FILTER (WHERE p.total < 0 AND NOT p.waits), coalesce(array_agg(p.staff_id) FILTER (WHERE p.waits), '{}')
    INTO v_total, v_low, v_waits FROM public.pay_people(a.tenant_id, p_key, NULL) p;
  IF v_low IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pay_below_zero' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pay_people(a.tenant_id, p_key, NULL) p WHERE NOT p.waits AND (p.typed OR p.seat_paid <> 0 OR p.correction <> 0)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pay_empty' USING ERRCODE = '55000'; -- commission alone is paid by its batch
  END IF;
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.period_key = p_key FOR UPDATE;
  -- read both before anything is stored: the readers look at the stored rows
  SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) INTO v_shifts FROM public.pay_shift_rows(a.tenant_id, p_key, NULL) x WHERE NOT x.staff_id = ANY (v_waits) AND (x.now_shifts <> x.was_shifts OR x.now_amount <> x.was_amount);
  SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) INTO v_seats FROM public.pay_seat_rows(a.tenant_id, p_key, NULL) x WHERE NOT x.staff_id = ANY (v_waits) AND (x.shifts <> 0 OR x.seat <> 0 OR x.paid <> 0);
  v_approval := public.approval_request('pay_sheet', 'pay_sheet', v_sheet, 'Rekap Bayaran ' || p_key, NULL, v_total);
  UPDATE public.pay_sheets SET state = 'pending_approval', first_day = d.first_day, last_day = d.last_day, batch_id = b.id, batch_apart = coalesce(b.state = 'paid', false), approval_id = v_approval, submitted_by = a.staff_id, submitted_at = clock_timestamp()
   WHERE tenant_id = a.tenant_id AND id = v_sheet;
  INSERT INTO public.pay_shifts (tenant_id, sheet_id, staff_id, branch_id, for_period, work_date, starts_at, shifts, amount)
  SELECT a.tenant_id, v_sheet, x.staff_id, x.branch_id, x.for_period, x.work_date, x.starts_at, x.now_shifts - x.was_shifts, x.now_amount - x.was_amount
    FROM jsonb_to_recordset(v_shifts) AS x(for_period text, staff_id uuid, branch_id uuid, work_date date, starts_at timestamptz, now_shifts integer, now_amount bigint, was_shifts integer, was_amount bigint);
  INSERT INTO public.pay_seats (tenant_id, sheet_id, staff_id, branch_id, for_period, shifts, seat, paid)
  SELECT a.tenant_id, v_sheet, x.staff_id, x.branch_id, x.for_period, x.shifts, x.seat, x.paid FROM jsonb_to_recordset(v_seats) AS x(for_period text, staff_id uuid, branch_id uuid, shifts integer, seat bigint, paid bigint);
  RETURN v_approval;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_sheet_send(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pay_sheet_send(text, text) TO clinic_app;--> statement-breakpoint
-- The owner decided (Persetujuan; the requester never may). Approved: the cost is booked. Sent back: a draft again, counted afresh when it is sent.
CREATE FUNCTION public.pay_sheet_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.type <> 'pay_sheet' OR NEW.subject_kind <> 'pay_sheet' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  IF NEW.state = 'approved' THEN
    UPDATE public.pay_sheets SET state = 'approved' WHERE tenant_id = NEW.tenant_id AND id = NEW.subject_id AND state = 'pending_approval';
    IF FOUND THEN
      INSERT INTO public.domain_events (tenant_id, type, aggregate_kind, aggregate_id, payload) VALUES (NEW.tenant_id, 'PaySheetApproved', 'pay_sheet', NEW.subject_id, jsonb_build_object('sheet_id', NEW.subject_id));
    END IF;
  ELSE
    UPDATE public.pay_sheets SET state = 'draft', first_day = NULL, last_day = NULL, batch_id = NULL, batch_apart = false, submitted_at = NULL, submitted_by = NULL
     WHERE tenant_id = NEW.tenant_id AND id = NEW.subject_id AND state = 'pending_approval';
    IF FOUND THEN
      DELETE FROM public.pay_shifts WHERE tenant_id = NEW.tenant_id AND sheet_id = NEW.subject_id;
      DELETE FROM public.pay_seats WHERE tenant_id = NEW.tenant_id AND sheet_id = NEW.subject_id;
    END IF;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_sheet_sync() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER approvals_pay_sheet_sync AFTER UPDATE OF state ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.pay_sheet_sync();--> statement-breakpoint
ALTER TABLE public.approvals ENABLE ALWAYS TRIGGER approvals_pay_sheet_sync;--> statement-breakpoint

-- Tandai Dibayar: the sheet and its commission batch in one transaction, so nobody is paid one half twice or not at all. p_taxes, p_bases as commission_batch_pay.
CREATE FUNCTION public.pay_sheet_pay(p_sheet uuid, p_method text, p_taxes jsonb, p_bases jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pay_writer(ARRAY['finance']);
  s public.pay_sheets;
BEGIN
  SELECT * INTO s FROM public.pay_sheets x WHERE x.tenant_id = a.tenant_id AND x.id = p_sheet FOR UPDATE;
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: sheet not found' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(p_method, '') NOT IN ('cash','transfer') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: method' USING ERRCODE = '22023';
  END IF;
  IF s.state = 'paid' THEN
    IF s.paid_method IS DISTINCT FROM p_method THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_paid' USING ERRCODE = '55000';
    END IF;
    RETURN;
  END IF;
  IF s.state <> 'approved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_approved' USING ERRCODE = '55000';
  END IF;
  -- the sheet first: commission_batch_mark_paid takes a batch in a sheet only when that sheet is paid, so the two can not come apart
  UPDATE public.pay_sheets SET state = 'paid', paid_by = a.staff_id, paid_at = clock_timestamp(), paid_method = p_method WHERE tenant_id = s.tenant_id AND id = s.id;
  IF s.batch_id IS NOT NULL AND NOT s.batch_apart THEN
    PERFORM public.commission_batch_pay(s.batch_id, p_method, p_taxes, p_bases);
  END IF;
  INSERT INTO public.domain_events (tenant_id, type, aggregate_kind, aggregate_id, payload) VALUES (s.tenant_id, 'PaySheetPaid', 'pay_sheet', s.id, jsonb_build_object('sheet_id', s.id));
  -- one notice for the one slip; the row carries no amount
  INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, subject_kind, subject_id)
  SELECT s.tenant_id, 'pay_paid', p.staff_id, 'pay_sheet', s.id FROM public.pay_people(s.tenant_id, s.period_key, NULL) p WHERE p.total > 0;
  PERFORM public.audit_append('money_correction', 'pay_sheet', s.id, 'success', 'pay_sheet_paid');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pay_sheet_pay(uuid, text, jsonb, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pay_sheet_pay(uuid, text, jsonb, jsonb) TO clinic_app;--> statement-breakpoint

-- ── The ledger ──
-- approved: Dr staff_pay_expense / Cr wages_payable and income_tax_payable per branch, on the last day of the month; paid: Dr wages_payable / Cr money. Commission is booked by its own rules.
CREATE FUNCTION public.ledger_rule_pay_sheet(p_tenant uuid, p_sheet uuid, p_paid boolean, p_event uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  s public.pay_sheets;
  v jsonb;
  v_day date;
BEGIN
  SELECT * INTO s FROM public.pay_sheets x WHERE x.tenant_id = p_tenant AND x.id = p_sheet;
  IF s.id IS NULL OR s.state NOT IN ('approved','paid') OR p_paid AND s.state <> 'paid' THEN
    RETURN NULL;
  END IF;
  v_day := CASE WHEN p_paid THEN public.tax_local_date(p_tenant, s.paid_at, NULL) ELSE s.last_day END;
  SELECT jsonb_agg(q.j ORDER BY c.branch_id, q.n) INTO v FROM public.pay_cost_rows(p_tenant, s.period_key) c
   CROSS JOIN LATERAL (SELECT c.seat + c.items AS cost, c.seat + c.items - c.tax AS net) x
   CROSS JOIN LATERAL (VALUES
     (1, public.jl('staff_pay_expense', c.branch_id, CASE WHEN p_paid THEN 0 ELSE greatest(x.cost, 0) END, CASE WHEN p_paid THEN 0 ELSE greatest(-x.cost, 0) END)),
     (2, public.jl('income_tax_payable', c.branch_id, 0, CASE WHEN p_paid THEN 0 ELSE c.tax END)),
     (3, public.jl('wages_payable', c.branch_id, CASE WHEN p_paid THEN greatest(x.net, 0) ELSE greatest(-x.net, 0) END, CASE WHEN p_paid THEN greatest(-x.net, 0) ELSE greatest(x.net, 0) END)),
     (4, public.jl(public.ledger_cash_out(s.paid_method, v_day), c.branch_id, CASE WHEN p_paid THEN greatest(-x.net, 0) ELSE 0 END, CASE WHEN p_paid THEN greatest(x.net, 0) ELSE 0 END))) q(n, j)
   WHERE coalesce((q.j ->> 'debit')::bigint, 0) + coalesce((q.j ->> 'credit')::bigint, 0) > 0;
  IF v IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN public.ledger_post(p_tenant, 'auto', CASE WHEN p_paid THEN 'pay_sheet_paid:' ELSE 'pay_sheet_approved:' END || s.id, CASE WHEN p_paid THEN 'PaySheetPaid' ELSE 'PaySheetApproved' END, 'pay_sheet', s.id, p_event, v_day, v, NULL, NULL, NULL);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_rule_pay_sheet(uuid, uuid, boolean, uuid) FROM PUBLIC;--> statement-breakpoint
-- ledger_seed_accounts (from 0339): the cost of the pay sheet, apart from commission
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
    ('inventory', 'Persediaan', 'asset'), ('vat_input', 'PPN masukan', 'asset'), ('vat_paid_balance', 'PPN dibayar atas saldo pasien', 'asset'), ('inter_branch_clearing', 'Kliring antarcabang', 'asset'),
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
    ('branch_expense', 'Beban operasional cabang', 'expense'), ('staff_pay_expense', 'Beban uang duduk dan bonus', 'expense')
  ) AS x(k, l, c)
  ON CONFLICT (tenant_id, key) DO NOTHING
$function$;--> statement-breakpoint
SELECT public.ledger_seed_accounts(t.id) FROM public.tenants t;--> statement-breakpoint
-- ledger_post_event (from 0449): two events of the pay sheet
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
    WHEN 'PaySheetApproved' THEN public.ledger_rule_pay_sheet(e.tenant_id, (p ->> 'sheet_id')::uuid, false, e.id) -- 0500
    WHEN 'PaySheetPaid' THEN public.ledger_rule_pay_sheet(e.tenant_id, (p ->> 'sheet_id')::uuid, true, e.id)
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
    WHEN 'GatewaySettlementReversed' THEN public.ledger_rule_gateway_settlement_reversed(e.tenant_id, (p ->> 'settlement_id')::uuid, e.id) -- u-close-money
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
-- subledger_movements (from 0490): the money of a paid sheet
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
-- Include opening packages (invoice_id IS NULL, is_pkp_at_issue = false) so redemption/substitution/close
-- lifecycle movements reduce package_liability without synthesizing an invoice settlement (r3 P1 #4).
pkl AS (SELECT pk.*, coalesce(i.is_pkp_at_issue, false) AS is_pkp_at_issue FROM public.packages pk LEFT JOIN public.invoices i ON i.tenant_id = pk.tenant_id AND i.id = pk.invoice_id WHERE pk.tenant_id = p_tenant),
-- an invoice line's owner: the package of its own line, the package of its substitution (difference line), or none (ordinary)
own AS (
  SELECT l.id AS line_id, l.branch_id, l.line_total, l.vat_amount, l.quantity, l.item_id, l.plan_item_id, l.substitution_id, l.invoice_id,
         coalesce(p1.id, p2.id) AS package_id, p1.id IS NOT NULL AS package_line, u.session_id AS diff_session, l.created_at
    FROM public.invoice_lines l
    LEFT JOIN pkl p1 ON p1.invoice_line_id = l.id
    LEFT JOIN public.package_substitutions u ON u.tenant_id = l.tenant_id AND u.id = l.substitution_id
    LEFT JOIN pkl p2 ON p2.id = u.package_id
   WHERE l.tenant_id = p_tenant),
-- the difference lines alone (few): a redeemed session reads these, not every invoice line
dl AS MATERIALIZED (SELECT o.* FROM own o WHERE o.diff_session IS NOT NULL),
alloc AS (SELECT a.* FROM public.payment_allocations a WHERE a.tenant_id = p_tenant AND NOT a.is_simulated),
-- seam events from the tenant's cutover on (an event inside the cutover transaction itself is in that object's residue)
ev AS (SELECT e.* FROM public.vat_events e WHERE e.tenant_id = p_tenant AND e.effective_at >= (SELECT at FROM cut)),
res AS (SELECT o.object_kind, o.object_id FROM public.vat_cutover_openings o WHERE o.tenant_id = p_tenant),
-- a pre-cutover interrupted move (S3 unrecorded) reconstructed only where provable FROM THE PRE-CUTOVER SNAPSHOT (Sol r2 #1: never from later
-- facts, so a later interruption or deposit decision cannot change it): the only interruption of that line before the cutover, the line
-- carrying no deposit applied before the cutover, by the writer's formula over the dated recognition (vat_portion) and reversals (paid
-- refunds) up to it (Sol r1 P1-3); otherwise its VAT stays in the line's residue. A move from the cutover on is S3 (never reconstructed).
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
             (SELECT count(*) FROM public.balance_entries b2 JOIN public.treatment_executions e2 ON e2.tenant_id = b2.tenant_id AND e2.id = b2.source_id
                JOIN public.plan_items t2 ON t2.tenant_id = e2.tenant_id AND t2.id = e2.plan_item_id
               WHERE b2.tenant_id = p_tenant AND b2.kind = 'from_interrupted_treatment' AND b2.created_at < (SELECT at FROM cut)
                 AND EXISTS (SELECT 1 FROM public.invoices i2 WHERE i2.tenant_id = p_tenant AND i2.id = o.invoice_id AND i2.visit_id = e2.visit_id)
                 AND (o.plan_item_id = e2.plan_item_id OR o.plan_item_id IS NULL AND o.item_id = public.package_plan_service(e2.tenant_id, e2.plan_item_id))) AS n_moves,
             EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = p_tenant AND d.applied_line_id = o.line_id AND d.state = 'applied'
                       AND d.decided_at < (SELECT at FROM cut)) AS dp
        FROM public.treatment_executions e JOIN public.invoices i ON i.tenant_id = p_tenant AND i.visit_id = e.visit_id AND i.state = 'issued'
        JOIN LATERAL (SELECT l.id AS line_id, l.line_total, l.invoice_id, l.plan_item_id, l.item_id, l.created_at FROM public.invoice_lines l
                       WHERE l.tenant_id = p_tenant AND l.invoice_id = i.id AND l.substitution_id IS NULL
                         AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id)) o ON true
       WHERE e.tenant_id = p_tenant AND e.id = b.source_id
         AND (o.plan_item_id = e.plan_item_id OR o.plan_item_id IS NULL AND o.item_id = public.package_plan_service(e.tenant_id, e.plan_item_id))
       ORDER BY (o.plan_item_id IS NOT NULL) DESC, o.created_at, o.line_id LIMIT 1) x ON true
   WHERE b.tenant_id = p_tenant AND b.kind = 'from_interrupted_treatment'),
-- VAT movements of every canonical object (the VAT ledger and the liabilities' VAT components)
vatm AS (
  SELECT CASE WHEN a.booking_deposit_id IS NOT NULL THEN 'dp_vat' ELSE 'payment_vat' END AS term, a.created_at AS at, a.branch_id, a.vat_portion AS amount,
         'payment_allocation'::text AS sk, a.id AS sid,
         CASE WHEN a.booking_deposit_id IS NOT NULL THEN 'deposit' WHEN o.package_line THEN 'package' ELSE 'line' END AS ok,
         coalesce(a.booking_deposit_id, CASE WHEN o.package_line THEN o.package_id ELSE o.line_id END) AS oid, NULL::uuid AS src, NULL::uuid AS dbr
    FROM alloc a LEFT JOIN own o ON o.line_id = a.invoice_line_id WHERE a.vat_portion <> 0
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
    LEFT JOIN public.package_substitutions u ON e.cause = 'package_sync_reversal' AND u.tenant_id = p_tenant AND u.package_id = e.object_id
                                            AND u.state = 'approved' AND u.difference < 0 AND u.decided_at = e.effective_at
  UNION ALL
  SELECT 'cutover_residue', o.cutover_at, o.branch_id, o.amount, 'vat_cutover_opening', o.id, o.object_kind, o.object_id, NULL, NULL
    FROM public.vat_cutover_openings o WHERE o.tenant_id = p_tenant),
-- which liability a VAT object's movement belongs to: an ordinary line → paid-not-delivered; the package object and a difference line of a
-- package → package liability; a session's VAT is delivered VAT (out of any liability); a deposit is carried net already (vat_base)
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
-- patient balance: FIFO consumption of credits by debits per account (owner D-B2): overlap of cumulative intervals over seq.
-- opening_reversal matches its original opening credit's branch directly outside ordinary FIFO, and reversed opening credits
-- are excluded from the ordinary FIFO credit pool so later debits never consume them (r3 P1 #3).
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
-- package liability, money (its VAT component comes from vobj: the package object — payment VAT, S1b/S5b attribution to a delivered session,
-- S4/S5 reversals, residue — and difference lines): settlements of the own line and difference lines (gross); a redemption takes the
-- session's allocated value (a PKP-at-issue package's session VAT leaves through the attribution; a non-PKP-at-issue session's VAT is first
-- due at delivery, S1, inside that value) plus the dearer difference line's remaining net of its VAT position; a cheaper substitution moves
-- its gross difference to balance (its VAT reversal is S5, now or later); a difference line refunded (undelivered); the close moves the gross
-- 0211: every row at the branch where the money sits (the selling branch; a difference line's own branch) and dated by the branch whose fact it is
-- (day_branch), as the journal posts it.
-- what a performed session takes of its difference lines, per branch that billed them: paid less refunded up to the delivery, net of the line's
-- VAT position, which leaves with the delivery (its VAT movements stay subtracted in the VAT component)
dv AS (
  SELECT o.diff_session AS session_id, o.branch_id,
         sum(coalesce((SELECT sum(a.amount) FROM alloc a WHERE a.invoice_line_id = o.line_id AND a.created_at <= s.redeemed_at), 0)
             - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = o.line_id AND r.state = 'paid' AND r.paid_at <= s.redeemed_at), 0)
             - coalesce((SELECT sum(v.amount) FROM vobj v WHERE v.ok = 'line' AND v.oid = o.line_id AND v.at <= s.redeemed_at), 0)) AS amount
    FROM dl o JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = o.diff_session WHERE s.state = 'redeemed' GROUP BY o.diff_session, o.branch_id),
-- what a close moved of the unused difference lines billed at another branch than the seller: gross, and the VAT it reversed of them
dc AS (
  SELECT p.id AS package_id, p.sold_branch_id, p.closed_at, o.branch_id,
         sum(l.moved_to_balance - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = p_tenant AND r.invoice_line_id = l.id AND r.state = 'paid'), 0)) AS gross,
         -sum(coalesce((SELECT sum(e.delta) FROM public.vat_events e WHERE e.tenant_id = p_tenant AND e.object_kind = 'line' AND e.object_id = l.id
                           AND e.cause = 'package_close_line' AND e.source_id = p.id), 0)) AS vat
    FROM dl o JOIN pkl p ON p.id = o.package_id AND p.closed_at IS NOT NULL AND p.sold_branch_id <> o.branch_id
    JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = o.diff_session AND s.state = 'closed'
    JOIN public.invoice_lines l ON l.tenant_id = p_tenant AND l.id = o.line_id GROUP BY p.id, p.sold_branch_id, p.closed_at, o.branch_id),
pkg_gross AS (
  SELECT o.package_id, 'settlement'::text AS term, a.created_at AS at, a.branch_id, a.branch_id AS day_branch, a.amount AS amount, 'payment_allocation'::text AS sk, a.id AS sid
    FROM alloc a JOIN own o ON o.line_id = a.invoice_line_id WHERE o.package_id IS NOT NULL
  UNION ALL
  SELECT s.package_id, 'redemption', s.redeemed_at, p.sold_branch_id, s.redeemed_branch_id,
         -(s.allocated_value + coalesce((SELECT sum(d.amount) FROM dv d WHERE d.session_id = s.id AND d.branch_id = p.sold_branch_id), 0)), 'package_session', s.id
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
         + coalesce((SELECT sum(c.gross) FROM dc c WHERE c.package_id = p.id), 0),
         'package', p.id
    FROM pkl p WHERE p.closed_at IS NOT NULL
  UNION ALL
  SELECT c.package_id, 'close', c.closed_at, c.branch_id, c.sold_branch_id, -c.gross, 'package', c.package_id FROM dc c),
-- P11: what each paid batch cleared, paid and moved between branches
pay AS MATERIALIZED (SELECT p.*, public.tax_local_date(p_tenant, p.paid_at, NULL) AS on_day FROM public.commission_payout_moves(p_tenant) p WHERE v_split AND (g_cash OR g_ib OR g_com OR g_debt)),
-- every row (day NULL = the local day of (at, branch_id), filled in below) (ledger, term, day, at, branch_id, dim, amount, source_kind, source_id, object_kind, object_id, incomplete)
m (ledger, term, day, at, branch_id, dim, amount, source_kind, source_id, object_kind, object_id, incomplete) AS (
-- ── cash / bank (dim: cash, petty_cash, bank) and gateway clearing (dim: the method) ──
SELECT CASE WHEN y.method IN ('cash','transfer') THEN 'cash_bank' ELSE 'gateway_clearing' END, 'receipt',
       NULL::date, y.received_at, y.branch_id,
       CASE y.method WHEN 'cash' THEN 'cash' WHEN 'transfer' THEN 'bank' ELSE y.method END, y.amount, 'payment', y.id, NULL::text, NULL::uuid, false
  FROM public.payments y WHERE g_cash AND y.tenant_id = p_tenant AND NOT y.is_simulated AND y.method <> 'balance'
UNION ALL
-- 0356: a payment method corrected after approval moves the money on the day it was approved; the first receipt row stays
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
SELECT CASE x.dim WHEN 'paylater' THEN 'gateway_clearing' ELSE 'cash_bank' END, 'refund', NULL, r.paid_at, r.branch_id,
       x.dim, x.amount, 'refund', r.id, NULL, NULL, false
  FROM public.refunds r JOIN public.balance_entries b ON b.tenant_id = r.tenant_id AND b.id = r.cash_entry_id
 -- P05: a split refund leaves in two parts
 CROSS JOIN LATERAL (SELECT CASE r.paid_method WHEN 'cash' THEN 'cash' WHEN 'paylater' THEN 'paylater' ELSE 'bank' END AS dim, b.amount + CASE WHEN r.paid_method = 'split' THEN r.paid_cash ELSE 0 END AS amount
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
-- 0500: a pay sheet paid, without the commission of its batch (that is the row above)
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
-- 0256: a supplier paid a credit back into the bank
UNION ALL
SELECT 'cash_bank', 'supplier_refund', x.received_on, x.recorded_at, x.branch_id, 'bank', x.amount, 'supplier_credit_refund', x.id, NULL, NULL, false
  FROM public.supplier_credit_refunds x WHERE g_cash AND x.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'supplier_refund_reversed', NULL, x.reversed_at, x.branch_id, 'bank', -x.amount, 'supplier_credit_refund', x.id, NULL, NULL, false
  FROM public.supplier_credit_refunds x WHERE g_cash AND x.tenant_id = p_tenant AND x.reversed_at IS NOT NULL
-- P13: money moved between the drawer, petty cash, the way to the bank and the bank; approved differences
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
-- 0174 (HYG-AUDIT-37): a Setoran QRIS/EDC clears its gross from Kliring gateway (dim = method) and puts what was received in the bank
UNION ALL
SELECT 'gateway_clearing', 'gateway_settlement', g.settled_on, g.recorded_at, g.branch_id, g.method, -g.gross, 'gateway_settlement', g.id, NULL, NULL, false
  FROM public.gateway_settlements g WHERE g_cash AND g.tenant_id = p_tenant
UNION ALL
SELECT 'cash_bank', 'gateway_settlement', g.settled_on, g.recorded_at, g.branch_id, 'bank', g.received, 'gateway_settlement', g.id, NULL, NULL, false
  FROM public.gateway_settlements g WHERE g_cash AND g.tenant_id = p_tenant
-- u-close-money: a payout taken back, on the day of the payout; the first row stays
UNION ALL
SELECT z.ledger, 'gateway_settlement_reversed', g.settled_on, x.reversed_at, g.branch_id, z.dim, z.amount, 'gateway_settlement_reversal', x.id, NULL, NULL, false
  FROM public.gateway_settlement_reversals x JOIN public.gateway_settlements g ON g.tenant_id = x.tenant_id AND g.id = x.settlement_id
 CROSS JOIN LATERAL (VALUES ('gateway_clearing', g.method, g.gross), ('cash_bank', 'bank', -g.received)) z(ledger, dim, amount) WHERE g_cash AND x.tenant_id = p_tenant
-- ── paid-not-delivered (ordinary lines): money in gross, delivery at the contractual net (line total − its VAT, frozen at issue; plan r5
-- §2.1), and the VAT component of the line objects (vobj) ──
UNION ALL
SELECT 'paid_not_delivered', 'settlement', NULL, a.created_at, a.branch_id, NULL, a.amount, 'payment_allocation', a.id, 'line', o.line_id, false
  FROM alloc a JOIN own o ON o.line_id = a.invoice_line_id WHERE g_pnd AND o.package_id IS NULL
UNION ALL
SELECT 'paid_not_delivered', 'dp_applied', NULL, d.decided_at, d.branch_id, NULL, d.amount, 'booking_deposit', d.id, 'line', d.applied_line_id, false
  FROM public.booking_deposits d WHERE g_pnd AND d.tenant_id = p_tenant AND d.state = 'applied'
UNION ALL
SELECT 'paid_not_delivered', 'receivable_convert', NULL, rv.created_at, rv.branch_id, NULL, rl.amount, 'receivable', rv.id, 'line', rl.invoice_line_id, false
  FROM public.receivables rv JOIN public.receivable_lines rl ON rl.tenant_id = rv.tenant_id AND rl.receivable_id = rv.id WHERE g_pnd AND rv.tenant_id = p_tenant
UNION ALL
SELECT 'paid_not_delivered', 'performance', NULL, x.at, x.branch_id, NULL, x.amount, x.source_kind, x.source_id, 'line', x.line_id, false
  FROM public.subledger_performance(p_tenant) x WHERE g_pnd
UNION ALL
SELECT 'paid_not_delivered', 'refund', NULL, r.paid_at, r.branch_id, NULL, -r.amount, 'refund', r.id, 'line', r.invoice_line_id, false
  FROM public.refunds r JOIN own o ON o.line_id = r.invoice_line_id
 WHERE g_pnd AND r.tenant_id = p_tenant AND r.state = 'paid' AND NOT r.delivered AND o.package_id IS NULL
UNION ALL
SELECT 'paid_not_delivered', 'interrupted', NULL, x.created_at, x.branch_id, NULL, -x.amount, 'balance_entry', x.entry_id, 'line', x.line_id, false
  FROM intr x WHERE g_pnd
-- the VAT component of both net liabilities: every VAT-object movement, with the opposite sign, in its owning liability
UNION ALL
SELECT v.liab, 'vat_' || v.term, CASE WHEN coalesce(v.dbr, v.branch_id) <> v.lbr THEN public.tax_local_date(p_tenant, v.at, coalesce(v.dbr, v.branch_id)) END,
       v.at, v.lbr, NULL, -v.amount, v.sk, v.sid,
       CASE WHEN v.liab = 'package_liability' THEN 'package' ELSE v.ok END, CASE WHEN v.liab = 'package_liability' THEN v.pkg ELSE v.oid END, v.inc
  FROM vobj v WHERE (g_pnd OR g_pkg) AND v.liab IS NOT NULL
-- ── receivables (gross) ──
UNION ALL
SELECT 'receivables', 'created', NULL, rv.created_at, rv.branch_id, NULL, rv.amount, 'receivable', rv.id, 'receivable', rv.id, false
  FROM public.receivables rv WHERE g_rcv AND rv.tenant_id = p_tenant
UNION ALL
SELECT 'receivables', 'collected', NULL, c.received_at, c.branch_id, NULL, -c.amount, 'receivable_collection', c.id, 'receivable', c.receivable_id, false
  FROM public.receivable_collections c WHERE g_rcv AND c.tenant_id = p_tenant
UNION ALL
SELECT 'receivables', 'written_off', NULL, w.created_at, w.branch_id, NULL, -w.amount, 'write_off', w.id, 'receivable', w.receivable_id, false
  FROM public.write_offs w WHERE g_rcv AND w.tenant_id = p_tenant
-- ── patient balance (gross): credits at their own branch; ordinary debits FIFO against live credits (D-B2);
-- opening_reversal debits matched directly to their original opening credit branch (r3 P1 #3) ──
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

-- ── package liability (gross money; its VAT component above) and inter-branch clearing ──
UNION ALL
SELECT 'package_liability', x.term, CASE WHEN x.day_branch <> x.branch_id THEN public.tax_local_date(p_tenant, x.at, x.day_branch) END, x.at, x.branch_id, NULL, x.amount, x.sk, x.sid, 'package', p.id, false
  FROM pkg_gross x JOIN pkl p ON p.id = x.package_id WHERE g_pkg
UNION ALL
-- inter-branch: value that leaves the branch where it sits (f, credit) for the branch that earns it or holds it next (t). A redemption takes the
-- session's value from the seller and its difference from the branch that billed it to the performing branch, with each attribution of
-- package-object VAT to that session (S1b at the redemption, S5b later) at its own time. 0211: a cheaper swap decided at another branch, the
-- unused difference of another branch at a close, and a difference refunded after its session cross the same way.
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
          FROM public.refunds r JOIN dl o ON o.line_id = r.invoice_line_id JOIN public.package_sessions s ON s.tenant_id = p_tenant AND s.id = o.diff_session
         WHERE r.tenant_id = p_tenant AND r.state = 'paid' AND r.delivered) x
 CROSS JOIN LATERAL (VALUES (x.f, 1), (x.t, -1)) z(br, sign)
 WHERE g_ib AND x.f <> x.t
-- 0256 (rulebook 75): a balance used or paid out at another branch than the one it was paid in at
UNION ALL
SELECT 'inter_branch', 'balance_used', NULL, f.created_at, z.br, NULL, z.sign * f.amt, 'balance_entry', f.debit_id, 'balance_account', f.account_id, false
  FROM fifo f JOIN public.balance_entries e ON e.tenant_id = p_tenant AND e.id = f.debit_id
 CROSS JOIN LATERAL (VALUES (f.origin_branch, 1), (e.branch_id, -1)) z(br, sign)
 WHERE g_ib AND f.kind IN ('use','cash_refund','to_package_restore','dp_correction_undo') AND f.amt > 0 AND f.origin_branch <> e.branch_id
   AND public.tax_local_date(p_tenant, f.created_at, e.branch_id) >= public.ledger_rule_since('balance_branches')
-- P11 (rulebook 80): a branch that paid for another branch of the same person
UNION ALL
SELECT 'inter_branch', 'commission_paid', p.on_day, p.paid_at, p.branch_id, NULL, sum(p.between_branches)::bigint, 'payout_batch', p.batch_id, NULL, NULL, false
  FROM pay p WHERE g_ib GROUP BY p.batch_id, p.on_day, p.paid_at, p.branch_id HAVING sum(p.between_branches) <> 0
-- ── booking DP (net) ──
UNION ALL
SELECT 'booking_dp', 'received', NULL, d.received_at, d.branch_id, NULL, d.vat_base, 'booking_deposit', d.id, 'deposit', d.id, false
  FROM public.booking_deposits d WHERE g_dp AND d.tenant_id = p_tenant
UNION ALL
SELECT 'booking_dp', CASE d.state WHEN 'moved_to_balance' THEN 'moved' ELSE d.state END, NULL, d.decided_at,
       d.branch_id, NULL, -d.vat_base, 'booking_deposit', d.id, 'deposit', d.id, false
  FROM public.booking_deposits d WHERE g_dp AND d.tenant_id = p_tenant AND d.state <> 'held'
-- ── commission payable (per recipient, dim = staff id) ──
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
-- ── staff debt (P11; per person, dim = staff id): paid commission taken back, less what batches recovered and the owner decided ──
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

-- ── VAT payable: the signed position of the canonical objects, plus the finance facts (D-A1) ──
UNION ALL
SELECT 'vat', v.term, CASE WHEN v.dbr <> v.branch_id THEN public.tax_local_date(p_tenant, v.at, v.dbr) END, v.at, v.branch_id, NULL, v.amount, v.sk, v.sid, v.ok, v.oid, v.inc FROM vobj v WHERE g_vat
UNION ALL
SELECT 'vat', 'input_credited', c.effective_on, c.recorded_at, NULL, c.tax_period, -c.amount, 'vat_input_credit', c.id, NULL, NULL, false
  FROM public.vat_input_credits c WHERE g_vat AND c.tenant_id = p_tenant
UNION ALL
SELECT 'vat', 'paid', p.paid_on, p.recorded_at, NULL, p.tax_period, -p.amount, 'vat_payment', p.id, NULL, NULL, false
  FROM public.vat_payments p WHERE g_vat AND p.tenant_id = p_tenant
-- ── opening-data import adjustments (T-128, PR-85, DATA-58, DEC-133) ──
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
-- the local day of (at, branch_id) unless the row has its own date: tax_local_date's rule (0086), joined once instead of called per row
SELECT m.ledger, m.term::text, coalesce(m.day, (m.at AT TIME ZONE coalesce(b.timezone, z.tz))::date), m.at, m.branch_id, m.dim, m.amount::bigint, m.source_kind, m.source_id,
       m.object_kind, m.object_id, m.incomplete
  FROM m LEFT JOIN public.branches b ON b.tenant_id = p_tenant AND b.id = m.branch_id
 CROSS JOIN (SELECT coalesce((SELECT f.timezone FROM public.branches f WHERE f.tenant_id = p_tenant ORDER BY f.created_at, f.id LIMIT 1), 'Asia/Jakarta') AS tz) z
 WHERE m.amount <> 0 AND (p_ledgers IS NULL OR m.ledger = ANY (p_ledgers));
END
$function$;--> statement-breakpoint
-- commission_batch_mark_paid (from 0474): never beside a sheet
CREATE OR REPLACE FUNCTION public.commission_batch_mark_paid(p_batch uuid, p_method text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_batch_actor(ARRAY['finance']);
  b public.payout_batches;
BEGIN
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(p_method, '') NOT IN ('cash','transfer') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: method' USING ERRCODE = '22023';
  END IF;
  IF b.state = 'paid' THEN
    IF b.paid_method IS DISTINCT FROM p_method THEN -- 0304
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_paid' USING ERRCODE = '55000';
    END IF;
    RETURN;
  END IF;
  IF b.state <> 'approved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_approved' USING ERRCODE = '55000';
  END IF;
  -- 0500: in a sheet the owner has before him or approved, commission is paid with the sheet and never beside it
  IF EXISTS (SELECT 1 FROM public.pay_sheets ps WHERE ps.tenant_id = b.tenant_id AND ps.batch_id = b.id AND ps.state IN ('pending_approval','approved')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: in_pay_sheet' USING ERRCODE = '55000';
  END IF;
  PERFORM public.feature_gate_lock('commission_tax_withheld'); -- 0304
  -- 0285: while tax is recorded with a payment, nobody is paid without an answer, whichever command asks (commission_batch_pay writes the answers first)
  IF public.feature_gate_open('commission_tax_withheld') AND EXISTS (SELECT 1 FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.net_payable > 0
       AND NOT EXISTS (SELECT 1 FROM public.payout_batch_taxes x WHERE x.tenant_id = l.tenant_id AND x.batch_id = l.batch_id AND x.staff_id = l.staff_id)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_missing' USING ERRCODE = '22023';
  END IF;
  UPDATE public.payout_batches SET state = 'paid', paid_by = a.staff_id, paid_at = clock_timestamp(), paid_method = p_method
   WHERE tenant_id = b.tenant_id AND id = b.id;
  INSERT INTO public.domain_events (tenant_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (b.tenant_id, 'CommissionPaid', 'payout_batch', b.id, jsonb_build_object('batch_id', b.id));
  PERFORM public.commission_exit_receivables(b.tenant_id);
  -- everybody who received money hears it once; the row carries no amount, the slip does
  INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, subject_kind, subject_id)
  SELECT l.tenant_id, 'commission_paid', l.staff_id, 'payout_batch', b.id FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.net_payable > 0
     AND NOT EXISTS (SELECT 1 FROM public.pay_sheets ps WHERE ps.tenant_id = b.tenant_id AND ps.batch_id = b.id AND ps.state <> 'draft'); -- 0500: with a sheet there is one notice, for the one slip
  PERFORM public.audit_append('money_correction', 'payout_batch', b.id, 'success', 'commission_batch_paid');
END
$function$;--> statement-breakpoint
-- approval_subject (from 0490): the pay sheet
CREATE OR REPLACE FUNCTION public.approval_subject(p_approval uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  ap public.approvals;
  v_at timestamptz;
  v jsonb;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT x.* INTO ap FROM public.approvals x JOIN public.approval_types t ON t.key = x.type
   WHERE x.tenant_id = a.tenant_id AND x.id = p_approval
     AND (x.requested_by = a.staff_id
          OR a.role = ANY (t.approver_roles)
             AND (a.role = 'owner' OR public.app_branch_allowed(x.branch_id) OR a.role = 'facility_head' AND public.approval_is_tenant_setting_draft(x.tenant_id, x.id)));
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  CASE ap.subject_kind
    WHEN 'purchase_order_request' THEN
      -- as asked, never the draft of today; `previous` is the last one the owner decided (one withdrawn by an edit was never decided);
      -- prices for cost readers only, so not for its requester in another role or at another branch
      SELECT jsonb_build_object('po_id', po.id, 'number', po.number, 'supplier', s.name, 'expected_date', r.expected_date, 'note', r.note, 'po_state', po.state,
               'amount', r.amount, 'owner_from', r.owner_from, 'request_state', r.state,
               'lines', (SELECT jsonb_agg(l || jsonb_build_object('name', lb.name, 'unit', i.unit) ORDER BY lb.name, i.id)
                           FROM jsonb_array_elements(r.lines) l JOIN public.stock_items i ON i.tenant_id = r.tenant_id AND i.id = (l ->> 'item_id')::uuid
                           CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb),
               'previous', (SELECT jsonb_build_object('state', p.state, 'amount', p.amount, 'expected_date', p.expected_date, 'note', p.note,
                                     'lines', (SELECT jsonb_agg(l || jsonb_build_object('name', lb.name, 'unit', i.unit) ORDER BY lb.name, i.id)
                                                 FROM jsonb_array_elements(p.lines) l JOIN public.stock_items i ON i.tenant_id = p.tenant_id AND i.id = (l ->> 'item_id')::uuid
                                                 CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb))
                              FROM public.purchase_order_requests p WHERE p.tenant_id = r.tenant_id AND p.po_id = r.po_id AND p.state IN ('superseded','rejected')
                               AND (p.requested_at, p.id) < (r.requested_at, r.id)
                             ORDER BY p.requested_at DESC, p.id DESC LIMIT 1))
        INTO v FROM public.purchase_order_requests r JOIN public.purchase_orders po ON po.tenant_id = r.tenant_id AND po.id = r.po_id
        JOIN public.suppliers s ON s.tenant_id = po.tenant_id AND s.id = po.supplier_id
       WHERE r.tenant_id = ap.tenant_id AND r.id = ap.subject_id AND r.approval_id = ap.id AND public.stock_cost_readable(r.tenant_id, r.branch_id);
    WHEN 'goods_receipt_review' THEN -- 0234: goods that came without an order, at their cost
      SELECT jsonb_build_object('receipt_id', CASE WHEN r.source_kind = 'goods_receipt' THEN r.source_id END, 'supplier', s.name, 'amount', r.amount, 'owner_from', r.owner_from,
               'request_state', r.state, 'received_at', min(x.received_at), 'delivery_note', min(x.delivery_note), 'reversed', public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id),
               'week_total', w.total, 'week_entries', w.entries,
               'lines', jsonb_agg(jsonb_build_object('name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry, 'quantity', x.quantity, 'unit_price', x.unit_cost) ORDER BY lb.name, x.id))
        INTO v FROM public.goods_receipt_reviews r JOIN public.suppliers s ON s.tenant_id = r.tenant_id AND s.id = r.supplier_id
        JOIN public.supplier_receipts x ON x.tenant_id = r.tenant_id AND x.source_kind = r.source_kind AND x.source_id = r.source_id
        JOIN public.stock_batches b ON b.tenant_id = x.tenant_id AND b.id = x.batch_id JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
        CROSS JOIN LATERAL public.supplier_week(r.tenant_id, r.branch_id, r.supplier_id, r.requested_at) w
       WHERE r.tenant_id = ap.tenant_id AND r.id = ap.subject_id AND r.approval_id = ap.id AND public.stock_cost_readable(r.tenant_id, r.branch_id)
       GROUP BY r.id, r.tenant_id, r.source_kind, r.source_id, r.amount, r.owner_from, r.state, s.name, w.total, w.entries;
    WHEN 'stock_count' THEN
      -- the blind count of stock_count_get: `hidden` for whoever counted, no line and no difference then; `counter` never decides it
      -- valued as a disposal is (0165): the last unit cost of the item at the branch; the value for cost readers only (stock_cost_readable)
      SELECT jsonb_build_object('count_id', c.id, 'started_at', c.started_at, 'threshold_pct', c.threshold_pct, 'total', count(l.id), 'blind', c.blind, 'hidden', h.hidden,
               'counter', public.stock_count_counter(c.tenant_id, c.id, a.staff_id),
               'lines', CASE WHEN h.hidden THEN '[]'::jsonb ELSE coalesce(jsonb_agg(jsonb_build_object('name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry, 'depot', dp.name,
                          'system_qty', l.system_qty, 'counted_qty', l.counted_qty, 'uncosted', sc.last_unit_cost IS NULL,
                          'value', CASE WHEN public.stock_cost_readable(c.tenant_id, c.branch_id) THEN round((l.counted_qty - l.system_qty) * sc.last_unit_cost)::bigint END)
                          ORDER BY lb.name, b.expiry, l.id) FILTER (WHERE l.counted_qty <> l.system_qty), '[]'::jsonb) END)
        INTO v FROM public.stock_counts c CROSS JOIN LATERAL (SELECT public.stock_count_hidden(c, a.staff_id, a.role) AS hidden) h
        JOIN public.stock_count_lines l ON l.tenant_id = c.tenant_id AND l.count_id = c.id
        JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
        LEFT JOIN public.depots dp ON dp.tenant_id = l.tenant_id AND dp.id = l.depot_id
        LEFT JOIN public.stock_costs sc ON sc.tenant_id = c.tenant_id AND sc.branch_id = c.branch_id AND sc.item_id = l.item_id
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id GROUP BY c.tenant_id, c.id, c.blind, c.started_at, c.threshold_pct, h.hidden;
    WHEN 'stock_disposal' THEN
      SELECT jsonb_build_object('item_id', d.item_id, 'name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry, 'quantity', d.quantity,
               'batch_qty', b.quantity, 'cause', d.cause, 'vial', d.vial_id IS NOT NULL, 'owner_level', d.level = 'owner',
               'uncosted', NOT EXISTS (SELECT 1 FROM public.stock_costs sc WHERE sc.tenant_id = d.tenant_id AND sc.branch_id = d.branch_id AND sc.item_id = d.item_id AND sc.last_unit_cost IS NOT NULL),
               'witness', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.witness_id),
               'depot', (SELECT dp.name FROM public.depots dp WHERE dp.tenant_id = d.tenant_id AND dp.id = d.depot_id))
        INTO v FROM public.stock_disposals d JOIN public.stock_batches b ON b.tenant_id = d.tenant_id AND b.id = d.batch_id
        JOIN public.stock_items i ON i.tenant_id = d.tenant_id AND i.id = d.item_id CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE d.tenant_id = ap.tenant_id AND d.id = ap.subject_id AND d.approval_id = ap.id;
    WHEN 'invoice' THEN
      SELECT jsonb_build_object('invoice_id', i.id, 'number', i.number, 'issued_at', i.issued_at, 'items', count(l.id), 'total', coalesce(sum(l.line_total), 0),
               'paid', coalesce(sum(public.kasir_line_paid(l.tenant_id, l.id)), 0))
        INTO v FROM public.invoices i LEFT JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
       WHERE i.tenant_id = ap.tenant_id AND i.id = ap.subject_id GROUP BY i.id, i.number, i.issued_at;
    WHEN 'invoice_line' THEN
      SELECT jsonb_build_object('invoice_id', i.id, 'number', i.number, 'item', cv.name, 'quantity', l.quantity, 'gross', l.unit_price * l.quantity)
        INTO v FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
        JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
       WHERE l.tenant_id = ap.tenant_id AND l.id = ap.subject_id AND l.discount_approval_id = ap.id;
    WHEN 'refund' THEN
      -- 0250: also a payout of the balance (no bill), a refund to the balance that counts as a discount, and one the clinic caused
      SELECT jsonb_build_object('refund_id', r.id, 'number', i.number, 'item', cv.name, 'line_total', l.line_total, 'type', r.kind, 'cause', r.cause, 'destination', r.destination,
               -- the patient's money left on this item (as refund_request counts its room), or in the balance for a payout; other waiting refunds taken off
               'held', CASE WHEN r.kind = 'balance' THEN coalesce((SELECT b.balance FROM public.balance_accounts b WHERE b.tenant_id = r.tenant_id AND b.patient_id = r.patient_id), 0)
                              - coalesce((SELECT sum(o.amount) FROM public.refunds o WHERE o.tenant_id = r.tenant_id AND o.patient_id = r.patient_id AND o.kind = 'balance'
                                                                                        AND o.state IN ('requested','approved') AND o.id <> r.id), 0)
                            ELSE public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id) + CASE WHEN r.state IN ('requested','approved') THEN r.amount ELSE 0 END END,
               -- how it leaves while it is still open: money, of it cash; what this item was given away before (its discount and earlier goodwill)
               'money', g.money, 'cash', g.cash, 'fee', g.fee, 'given', CASE WHEN r.kind = 'goodwill' THEN public.line_given_away(l.tenant_id, l.id, r.id) END,
               'returned', r.returned_quantity, 'goods_left', r.goods_left)
        INTO v FROM public.refunds r LEFT JOIN public.invoices i ON i.tenant_id = r.tenant_id AND i.id = r.invoice_id
        LEFT JOIN public.invoice_lines l ON l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id
        LEFT JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
        LEFT JOIN LATERAL (SELECT y.fee, y.money, least(y.cash, y.money) AS cash -- the consultation fee that comes back stays here, as refund_get says
                             FROM public.refund_legs(r.tenant_id, r.patient_id, r.invoice_line_id, r.amount, r.cause) x
                             CROSS JOIN LATERAL (SELECT CASE WHEN r.invoice_line_id IS NOT NULL AND r.cause = 'patient'
                                                             THEN least(coalesce((public.consultation_recharge_due(r.tenant_id, r.invoice_line_id, r.amount)).fee_amount, 0), r.amount) ELSE 0 END AS fee) f
                             CROSS JOIN LATERAL (SELECT f.fee, greatest(0, least(CASE WHEN r.by_paylater THEN r.amount ELSE x.money END, r.amount - f.fee)) AS money,
                                                        CASE WHEN r.by_paylater THEN 0 ELSE x.cash END AS cash) y) g ON r.state IN ('requested','approved') AND r.destination = 'cash' AND r.cause IS NOT NULL
       WHERE r.tenant_id = ap.tenant_id AND r.id = ap.subject_id AND r.approval_id = ap.id;
    WHEN 'receivable' THEN
      SELECT jsonb_build_object('receivable_id', r.id, 'amount', r.amount, 'collected', r.collected_amount, 'created_at', r.created_at)
        INTO v FROM public.receivables r WHERE r.tenant_id = ap.tenant_id AND r.id = ap.subject_id;
    WHEN 'cash_shift_count' THEN
      SELECT jsonb_build_object('shift_id', c.shift_id, 'opened_at', s.opened_at, 'counted', c.counted_cash, 'expected', c.expected_cash, 'threshold', c.threshold,
               -- 0197: the shift's first, blind count when it differed and this request came with the recount
               'first', (SELECT f.counted_cash FROM public.cash_shift_counts f WHERE f.tenant_id = c.tenant_id AND f.shift_id = c.shift_id AND f.seq = 1 AND f.approval_id IS NULL AND f.id <> c.id AND f.counted_cash <> f.expected_cash),
               'cashier', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = s.tenant_id AND st.id = s.cashier_id))
        INTO v FROM public.cash_shift_counts c JOIN public.cash_shifts s ON s.tenant_id = c.tenant_id AND s.id = c.shift_id
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    WHEN 'payment_method_correction' THEN -- 0356
      SELECT jsonb_build_object('receipt_id', c.receipt_id, 'number', r.number, 'shift_id', c.shift_id, 'received_at', y.received_at, 'amount', c.amount, 'from', c.method_from, 'to', c.method_to,
               'reference', coalesce(c.details ->> 'reference', c.details ->> 'trace', c.details ->> 'approval_code'), 'request_state', c.state,
               'cashier', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = c.tenant_id AND st.id = c.requested_by))
        INTO v FROM public.payment_method_corrections c JOIN public.payments y ON y.tenant_id = c.tenant_id AND y.id = c.payment_id JOIN public.receipts r ON r.tenant_id = c.tenant_id AND r.id = c.receipt_id
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    WHEN 'payment_cancellation' THEN -- 0490
      SELECT jsonb_build_object('receipt_id', c.receipt_id, 'number', r.number, 'bill', i.number, 'received_at', r.issued_at, 'amount', c.amount, 'request_state', c.state,
               'tenders', (SELECT jsonb_agg(jsonb_build_object('method', y.method, 'amount', y.amount) ORDER BY y.seq) FROM public.payments_now y WHERE y.tenant_id = c.tenant_id AND y.receipt_id = c.receipt_id AND y.reverses_payment_id IS NULL),
               'cashier', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = c.tenant_id AND st.id = c.requested_by))
        INTO v FROM public.payment_cancellations c JOIN public.receipts r ON r.tenant_id = c.tenant_id AND r.id = c.receipt_id JOIN public.invoices i ON i.tenant_id = c.tenant_id AND i.id = c.invoice_id
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    WHEN 'petty_cash_count' THEN -- P13
      SELECT jsonb_build_object('branch_id', c.branch_id, 'branch', b.name, 'counted', c.counted, 'book', c.book, 'counted_at', c.counted_at, 'threshold', c.threshold,
               'counter', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = c.tenant_id AND st.id = c.counted_by))
        INTO v FROM public.petty_cash_counts c JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    WHEN 'payout_batch' THEN
      SELECT jsonb_build_object('batch_id', b.id, 'period', b.period_key, 'recipients', count(l.id), 'gross', coalesce(sum(l.gross), 0),
               'adjustments', coalesce(sum(l.adjustments), 0), 'net', coalesce(sum(l.net_payable), 0), 'pay_on', b.pay_on,
               'previous', (SELECT jsonb_build_object('period', p.period_key, 'net', (SELECT coalesce(sum(pl.net_payable), 0) FROM public.payout_batch_lines pl WHERE pl.tenant_id = p.tenant_id AND pl.batch_id = p.id))
                              FROM public.payout_batches p WHERE p.tenant_id = b.tenant_id AND p.period_key < b.period_key AND p.state IN ('approved','paid')
                             ORDER BY p.period_key DESC LIMIT 1))
        INTO v FROM public.payout_batches b LEFT JOIN public.payout_batch_lines l ON l.tenant_id = b.tenant_id AND l.batch_id = b.id
       WHERE b.tenant_id = ap.tenant_id AND b.id = ap.subject_id GROUP BY b.tenant_id, b.id, b.period_key, b.pay_on;
    WHEN 'commission_sale_attribution' THEN
      SELECT jsonb_build_object('invoice_id', i.id, 'number', i.number, 'closing', cn.display_name, 'guiding', gn.display_name, 'closing_before', co.display_name, 'guiding_before', go.display_name)
        INTO v FROM public.commission_sale_attributions n JOIN public.invoices i ON i.tenant_id = n.tenant_id AND i.id = n.invoice_id
        LEFT JOIN LATERAL (SELECT * FROM public.commission_sale_attributions o WHERE o.tenant_id = n.tenant_id AND o.invoice_id = n.invoice_id AND o.id <> n.id
                              AND (n.state = 'pending_approval' AND o.state = 'active' OR n.state <> 'pending_approval' AND o.state IN ('active','superseded') AND o.attributed_at < n.attributed_at)
                            ORDER BY o.attributed_at DESC, o.id DESC LIMIT 1) o ON true
        LEFT JOIN public.staff cn ON cn.tenant_id = n.tenant_id AND cn.id = n.closing_bc_staff_id LEFT JOIN public.staff gn ON gn.tenant_id = n.tenant_id AND gn.id = n.guiding_bc_staff_id
        LEFT JOIN public.staff co ON co.tenant_id = n.tenant_id AND co.id = o.closing_bc_staff_id LEFT JOIN public.staff go ON go.tenant_id = n.tenant_id AND go.id = o.guiding_bc_staff_id
       WHERE n.tenant_id = ap.tenant_id AND n.id = ap.subject_id AND n.approval_id = ap.id;
    WHEN 'commission_performer_correction' THEN -- 0255
      SELECT jsonb_build_object('treatment', cv.name, 'finished_at', e.finished_at, 'before', o.display_name, 'after', n.display_name, 'patient_id', w.patient_id, 'number', i.number, 'invoice_id', i.id)
        INTO v FROM public.commission_performer_corrections c JOIN public.treatment_executions e ON e.tenant_id = c.tenant_id AND e.id = c.execution_id
        JOIN public.visits w ON w.tenant_id = e.tenant_id AND w.id = e.visit_id
        LEFT JOIN public.invoice_lines l ON l.tenant_id = e.tenant_id AND l.id = public.commission_execution_line(e.tenant_id, e.id)
        LEFT JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
        JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        JOIN public.staff o ON o.tenant_id = c.tenant_id AND o.id = c.from_staff_id JOIN public.staff n ON n.tenant_id = c.tenant_id AND n.id = c.to_staff_id
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    WHEN 'guiding_bc_assignment' THEN
      SELECT jsonb_build_object('patient_id', cp.patient_id, 'guiding', gn.display_name, 'guiding_before', go.display_name)
        INTO v FROM public.guiding_bc_assignments n JOIN public.care_plans cp ON cp.tenant_id = n.tenant_id AND cp.id = n.care_plan_id
        LEFT JOIN LATERAL (SELECT * FROM public.guiding_bc_assignments o WHERE o.tenant_id = n.tenant_id AND o.care_plan_id = n.care_plan_id AND o.id <> n.id
                              AND (n.state = 'pending_approval' AND o.state = 'active' OR n.state <> 'pending_approval' AND o.state IN ('active','superseded') AND o.assigned_at < n.assigned_at)
                            ORDER BY o.assigned_at DESC, o.id DESC LIMIT 1) o ON true
        LEFT JOIN public.staff gn ON gn.tenant_id = n.tenant_id AND gn.id = n.staff_id LEFT JOIN public.staff go ON go.tenant_id = n.tenant_id AND go.id = o.staff_id
       WHERE n.tenant_id = ap.tenant_id AND n.id = ap.subject_id AND n.approval_id = ap.id;
    WHEN 'pay_sheet' THEN -- 0500: the month in sums; the people are on Rekap Bayaran, the owner's own page
      SELECT jsonb_build_object('period', s.period_key, 'first_day', s.first_day, 'last_day', s.last_day, 'request_state', s.state, 'people', count(p.staff_id), 'seat', coalesce(sum(p.seat_paid), 0), 'correction', coalesce(sum(p.correction), 0),
               'bonus', coalesce(sum(p.bonus + p.addition), 0), 'deduction', coalesce(sum(p.deduction), 0), 'tax', coalesce(sum(p.tax), 0), 'commission', CASE WHEN s.batch_apart THEN 0 ELSE coalesce(sum(p.commission), 0) END, 'amount', coalesce(sum(p.total), 0),
               'previous', (SELECT jsonb_build_object('period', q.period_key, 'amount', (SELECT coalesce(sum(r.total), 0) FROM public.pay_people(q.tenant_id, q.period_key, NULL) r)) FROM public.pay_sheets q
                             WHERE q.tenant_id = s.tenant_id AND q.period_key < s.period_key AND q.state IN ('approved','paid') ORDER BY q.period_key DESC LIMIT 1))
        INTO v FROM public.pay_sheets s LEFT JOIN LATERAL public.pay_people(s.tenant_id, s.period_key, NULL) p ON true
       WHERE s.tenant_id = ap.tenant_id AND s.id = ap.subject_id AND s.approval_id = ap.id GROUP BY s.id, s.tenant_id, s.period_key, s.first_day, s.last_day, s.state, s.batch_apart;
    WHEN 'setting_version' THEN
      SELECT CASE WHEN x.state IN ('active','superseded') THEN x.effective_from - interval '1 microsecond' ELSE coalesce(ap.decided_at, clock_timestamp()) END
        INTO v_at FROM public.setting_versions x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.subject_id;
      SELECT jsonb_build_object('key', x.key, 'branch_id', x.branch_id, 'value', x.value, 'before', public.setting_value_at(x.key, x.branch_id, v_at))
        INTO v FROM public.setting_versions x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.subject_id AND x.approval_id = ap.id;
    WHEN 'transfer_decision' THEN -- 0247: the loss of a transfer as its manager asked it
      SELECT jsonb_build_object('transfer_id', d.transfer_id, 'from_branch', bf.name, 'to_branch', bt.name, 'name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry,
               'difference', f.kind, 'sent', l.quantity, 'short', f.quantity, 'lost', d.lost, 'found_from', d.found_from, 'found_to', d.found_to,
               'owner_level', d.level = 'owner', 'special', f.special, 'uncosted', d.lost_uncosted > 0, 'request_state', d.state)
        INTO v FROM public.depot_transfer_decisions d JOIN public.depot_transfer_differences f ON f.tenant_id = d.tenant_id AND f.id = d.difference_id
        JOIN public.depot_transfer_lines l ON l.tenant_id = f.tenant_id AND l.id = f.line_id JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.source_batch_id
        JOIN public.branches bf ON bf.tenant_id = l.tenant_id AND bf.id = l.from_branch_id JOIN public.branches bt ON bt.tenant_id = l.tenant_id AND bt.id = l.to_branch_id
        JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE d.tenant_id = ap.tenant_id AND d.id = ap.subject_id AND d.approval_id = ap.id;
    WHEN 'patient_merge_shortage' THEN -- P19: who is short after a merge was undone, and who used it
      SELECT jsonb_build_object('patient_id', s.patient_id, 'patient', p.full_name, 'mrn', p.mrn, 'used_by', q.full_name, 'used_by_mrn', q.mrn, 'amount', s.amount, 'undone_at', m.undone_at,
               'moved', coalesce((SELECT sum(b.amount) FROM public.balance_entries b WHERE b.tenant_id = m.tenant_id AND b.kind = 'merge_undo_in' AND b.source_kind = 'patient_merge' AND b.source_id = m.id), 0))
        INTO v FROM public.patient_merge_shortages s JOIN public.patient_merges m ON m.tenant_id = s.tenant_id AND m.id = s.merge_id
        JOIN public.patients p ON p.tenant_id = s.tenant_id AND p.id = s.patient_id
        JOIN public.patients q ON q.tenant_id = s.tenant_id AND q.id = CASE WHEN s.patient_id = m.merged_id THEN m.survivor_id ELSE m.merged_id END
       WHERE s.tenant_id = ap.tenant_id AND s.id = ap.subject_id AND s.approval_id = ap.id;
    WHEN 'letter_correction' THEN
      SELECT jsonb_build_object('letter_id', c.letter_id) INTO v FROM public.medical_letter_corrections c
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    WHEN 'supplier_write_off_request' THEN -- 0256
      SELECT jsonb_build_object('return_id', w.return_id, 'supplier', s.name, 'amount', w.amount, 'returned_at', t.returned_at, 'name', lb.name, 'unit', i.unit, 'quantity', t.quantity,
               'uncosted', e.uncosted, 'request_state', w.state, 'credited', e.state = 'received')
        INTO v FROM public.supplier_write_off_requests w JOIN public.suppliers s ON s.tenant_id = w.tenant_id AND s.id = w.supplier_id
        JOIN public.supplier_returns t ON t.tenant_id = w.tenant_id AND t.id = w.return_id JOIN public.supplier_credit_expectations e ON e.tenant_id = w.tenant_id AND e.return_id = w.return_id
        JOIN public.stock_batches b ON b.tenant_id = t.tenant_id AND b.id = t.batch_id JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE w.tenant_id = ap.tenant_id AND w.id = ap.subject_id AND w.approval_id = ap.id;
    WHEN 'handover_settlement' THEN -- 0256: no patient
      SELECT jsonb_build_object('name', cv.name, 'quantity', d.quantity, 'handed_at', d.handed_at, 'cost', h.cost, 'request_state', h.state)
        INTO v FROM public.handover_settlements h JOIN public.dispensings d ON d.tenant_id = h.tenant_id AND d.id = h.dispensing_id
        JOIN public.selection_items si ON si.tenant_id = d.tenant_id AND si.id = d.selection_item_id JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.id = si.catalog_version_id
       WHERE h.tenant_id = ap.tenant_id AND h.id = ap.subject_id AND h.approval_id = ap.id;
    ELSE
      RETURN NULL;
  END CASE;
  RETURN v || jsonb_build_object('kind', ap.subject_kind);
END
$function$;
