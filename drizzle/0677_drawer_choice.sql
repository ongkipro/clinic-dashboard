-- 0677_drawer_choice: laci-kasir (KAS-01, KAS-02). Expand-only; R3 money, REVIEW_REQUIRED.
-- THE RULE. cash_float_links holds one row per drawer that goes on: from_shift_id left the money, shift_id goes on with it. A float WAITS while its shift has
-- no row there, and is CONTINUED by the shift the row names. The row is written once, when a shift opens (trigger cash_shift_goes_on) or when a payment
-- names a drawer before it has seen cash (cash_drawer_chosen), under staff_access, and never changes. No reader compares a clock.
-- A shift that opens while the same cashier's last counted drawer is not divided yet goes on with that one, whatever was counted in it, unless she names a float,
-- another own drawer that is not divided, or says "another drawer" ('own'), which is no row at all. What was said is done exactly or refused, never left out and never
-- replaced by this order. Whether a drawer BRINGS money is one question with one answer (cash_drawer_brings): something was counted or left in it, or can still be,
-- and it is not of before the start date. Only then it goes before a waiting float, is offered, and keeps a second drawer out. What the late hand-over leaves belongs
-- to the shift that goes on, in whatever state it is (its count is fixed: only as far as its own opening money, cash_shift_own, and its surplus can hold it, else
-- next_counted or next_without says what to do). No row: the money simply waits.
-- ALSO HERE. Buka Kasir names the float (`from`). A cash payment names its drawer in app.cash_drawer ('shift:<id>', 'float:<hand-over>', 'last:<shift>': the
-- own drawer of that closed shift, not divided, 'own': another one, with nothing of before in it), a wish that is checked here. received_by stays who took it. A counter entry stands in the shift of the payment it takes back. The version before calls the same functions, so it writes the same rows.
-- New: cash_float_links with cash_float_links_guard; cash_shift_goes_on; cash_drawer_brings, cash_shift_own, cash_floats_of, cash_floats_left, cash_drawer_undivided, cash_drawer_empty, cash_floats_waiting, cash_drawer_undecided,
-- cash_drawer_named, cash_drawer_chosen (internal); cash_floats, cash_drawer_options, cash_drawer_of (readers).
-- Replaced, each from its newest body: cash_float_waiting (0282), cash_shift_explain_only (0282), cash_shift_base (0353), cash_shift_hand_over (0296), branch_left (0623),
-- cash_shift_open (0282), cash_shift_undivided (0282), payments_shift (0483), payment_machine_choose (0538), cash_shift_get (0490), cash_shift_cash (0353).
-- Rollback: those bodies back and the trigger cash_shift_goes_on off. float_from and into_shift_id are still written; only a float chosen after the opening stands in
-- cash_float_links alone, so close those shifts first.
CREATE TABLE public.cash_float_links (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	from_shift_id uuid NOT NULL,
	shift_id uuid NOT NULL,
	linked_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT cash_float_links_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT cash_float_links_from_key UNIQUE (tenant_id, from_shift_id),
	CONSTRAINT cash_float_links_check CHECK (from_shift_id <> shift_id),
	CONSTRAINT cash_float_links_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT cash_float_links_from_fk FOREIGN KEY (tenant_id, branch_id, from_shift_id) REFERENCES public.cash_shifts(tenant_id, branch_id, id) ON DELETE restrict,
	CONSTRAINT cash_float_links_shift_fk FOREIGN KEY (tenant_id, branch_id, shift_id) REFERENCES public.cash_shifts(tenant_id, branch_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX cash_float_links_shift ON public.cash_float_links USING btree (tenant_id, shift_id);--> statement-breakpoint
-- read and written by the definers only: no grant and no policy for any role
ALTER TABLE public.cash_float_links ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.cash_float_links FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.cash_float_links', 'tenant-ledger', 'cashier', '{}', 'cash_shift_goes_on (trigger of cash_shifts), cash_drawer_chosen', 'the branch of both shifts');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.cash_float_links', 'never');--> statement-breakpoint
-- Shifts of before this migration get their row here, once. The lock lets no shift open and no cash be divided between this copy and the trigger that writes from
-- now on; a command of the version before that was already running waits, and its row then passes through the trigger. Reading goes on.
LOCK TABLE public.cash_shifts, public.cash_shift_handovers IN SHARE ROW EXCLUSIVE MODE;--> statement-breakpoint
INSERT INTO public.cash_float_links (tenant_id, branch_id, from_shift_id, shift_id)
SELECT h.tenant_id, h.branch_id, h.shift_id, coalesce(s.id, h.into_shift_id) FROM public.cash_shift_handovers h LEFT JOIN public.cash_shifts s ON s.tenant_id = h.tenant_id AND s.float_from = h.id
 WHERE coalesce(s.id, h.into_shift_id) IS NOT NULL;--> statement-breakpoint
-- What 0296 only inferred: the same cashier's next shift had begun before the money was divided (or it is not divided yet) and goes on with no other drawer. A float
-- that shift does not hold was in nobody's drawer and on no list: it waits from now on. One pass over the shifts, no search per row.
INSERT INTO public.cash_float_links (tenant_id, branch_id, from_shift_id, shift_id)
SELECT s.tenant_id, s.branch_id, s.id, s.next_id
  FROM (SELECT x.*, lead(x.id) OVER w AS next_id, lead(x.opened_at) OVER w AS next_at FROM public.cash_shifts x WINDOW w AS (PARTITION BY x.tenant_id, x.branch_id, x.cashier_id ORDER BY x.opened_at, x.id)) s
  LEFT JOIN public.cash_shift_handovers h ON h.tenant_id = s.tenant_id AND h.shift_id = s.id
 WHERE s.state <> 'open' AND s.next_at >= s.closed_at
   AND (h.id IS NULL OR h.float_left > 0 AND s.next_at <= h.handed_at)
   AND NOT EXISTS (SELECT 1 FROM public.cash_float_links k WHERE k.tenant_id = s.tenant_id AND (k.from_shift_id = s.id OR k.shift_id = s.next_id));--> statement-breakpoint
-- Whether money of this drawer goes into the next shift. Divided: what was left. Not divided yet: the latest count, or a count that can still change; never a drawer
-- of before the start date, whose cash is in the opening entry of the books and is not divided (0282).
CREATE FUNCTION public.cash_drawer_brings(p_tenant uuid, p_shift uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(h.float_left > 0, x.state <> 'open' AND (public.tax_local_date(x.tenant_id, x.closed_at, x.branch_id) >= public.ledger_rule_since('cash_drawer')) IS TRUE
         AND ((SELECT c.counted_cash FROM public.cash_shift_counts c WHERE c.tenant_id = x.tenant_id AND c.shift_id = x.id ORDER BY c.seq DESC LIMIT 1) > 0
              OR x.state = 'recount' AND public.cash_shift_explain_only(x.tenant_id, x.id) IS NULL))
    FROM public.cash_shifts x LEFT JOIN public.cash_shift_handovers h ON h.tenant_id = x.tenant_id AND h.shift_id = x.id WHERE x.tenant_id = p_tenant AND x.id = p_shift
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_drawer_brings(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- The drawers one shift goes on with. handover_id null: not divided yet, the amount is the latest count. Only one of them ever brings money (the guard below).
CREATE FUNCTION public.cash_floats_of(p_tenant uuid, p_shift uuid) RETURNS TABLE (from_shift uuid, handover_id uuid, left_amount bigint, from_staff uuid, late boolean, holds boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.id, h.id, coalesce(h.float_left, c.counted_cash), x.cashier_id, s.float_from IS DISTINCT FROM h.id,
         public.cash_drawer_brings(x.tenant_id, x.id)
    FROM public.cash_float_links k JOIN public.cash_shifts s ON s.tenant_id = k.tenant_id AND s.id = k.shift_id JOIN public.cash_shifts x ON x.tenant_id = k.tenant_id AND x.id = k.from_shift_id
    LEFT JOIN public.cash_shift_handovers h ON h.tenant_id = k.tenant_id AND h.shift_id = k.from_shift_id
    LEFT JOIN LATERAL (SELECT q.counted_cash FROM public.cash_shift_counts q WHERE q.tenant_id = x.tenant_id AND q.shift_id = x.id ORDER BY q.seq DESC LIMIT 1) c ON true
   WHERE k.tenant_id = p_tenant AND k.shift_id = p_shift
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_floats_of(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- The last line behind the writers. The keys hold the rest: a drawer goes on once, in its own clinic and branch.
CREATE FUNCTION public.cash_float_links_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.cash_shifts s JOIN public.cash_shifts x ON x.tenant_id = s.tenant_id AND x.id = NEW.from_shift_id LEFT JOIN public.cash_shift_handovers h ON h.tenant_id = x.tenant_id AND h.shift_id = x.id
                  WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.shift_id AND s.state = 'open' AND x.state <> 'open'
                    AND (h.float_left > 0 OR x.cashier_id = s.cashier_id AND (h.id IS NULL OR h.id = s.float_from)) -- cash that is not divided is nobody else's yet; an emptied drawer only when the shift opened on it
                    AND (s.auto_opened OR h.id IS NOT DISTINCT FROM s.float_from))
     OR EXISTS (SELECT 1 FROM public.cash_floats_of(NEW.tenant_id, NEW.shift_id) f WHERE f.holds) THEN
    RAISE EXCEPTION 'a shift goes on with one drawer that holds money' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_float_links_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER cash_float_links_guard BEFORE INSERT ON public.cash_float_links FOR EACH ROW EXECUTE FUNCTION public.cash_float_links_guard();--> statement-breakpoint
ALTER TABLE public.cash_float_links ENABLE ALWAYS TRIGGER cash_float_links_guard;--> statement-breakpoint
CREATE TRIGGER cash_float_links_append_only BEFORE UPDATE OR DELETE ON public.cash_float_links FOR EACH ROW EXECUTE FUNCTION public.subledger_append_only();--> statement-breakpoint
ALTER TABLE public.cash_float_links ENABLE ALWAYS TRIGGER cash_float_links_append_only;--> statement-breakpoint
CREATE TRIGGER cash_float_links_no_truncate BEFORE TRUNCATE ON public.cash_float_links FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.cash_float_links ENABLE ALWAYS TRIGGER cash_float_links_no_truncate;--> statement-breakpoint
-- The one definition of a float that waits. Read by the pages, the payments and the closing of a branch.
CREATE FUNCTION public.cash_floats_left(p_tenant uuid, p_branch uuid) RETURNS TABLE (handover_id uuid, left_amount bigint, from_staff uuid, handed_at timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT h.id, h.float_left, s.cashier_id, h.handed_at FROM public.cash_shift_handovers h JOIN public.cash_shifts s ON s.tenant_id = h.tenant_id AND s.id = h.shift_id
   WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch AND h.float_left > 0
     AND NOT EXISTS (SELECT 1 FROM public.cash_float_links k WHERE k.tenant_id = h.tenant_id AND k.from_shift_id = h.shift_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_floats_left(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- The own drawer that was counted last and is not divided yet, when no shift goes on with it, whatever was counted: a refused count of nothing would else be free to
-- change after the next shift went on with that drawer.
CREATE FUNCTION public.cash_drawer_undivided(p_tenant uuid, p_branch uuid, p_staff uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.id FROM (SELECT s.tenant_id, s.id FROM public.cash_shifts s WHERE s.tenant_id = p_tenant AND s.branch_id = p_branch AND s.cashier_id = p_staff AND s.state <> 'open' ORDER BY s.opened_at DESC, s.id DESC LIMIT 1) x
   WHERE NOT EXISTS (SELECT 1 FROM public.cash_shift_handovers h WHERE h.tenant_id = x.tenant_id AND h.shift_id = x.id)
     AND NOT EXISTS (SELECT 1 FROM public.cash_float_links k WHERE k.tenant_id = x.tenant_id AND k.from_shift_id = x.id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_drawer_undivided(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- The own drawer that was counted last and left empty, when no shift goes on with it: gone on with, so that a typed amount shows as a difference (P13).
CREATE FUNCTION public.cash_drawer_empty(p_tenant uuid, p_branch uuid, p_staff uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT h.id FROM (SELECT s.id FROM public.cash_shifts s WHERE s.tenant_id = p_tenant AND s.branch_id = p_branch AND s.cashier_id = p_staff AND s.state <> 'open' ORDER BY s.opened_at DESC, s.id DESC LIMIT 1) x
    JOIN public.cash_shift_handovers h ON h.tenant_id = p_tenant AND h.shift_id = x.id AND h.float_left = 0
   WHERE NOT EXISTS (SELECT 1 FROM public.cash_float_links k WHERE k.tenant_id = p_tenant AND k.from_shift_id = x.id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_drawer_empty(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- Every shift that opens, by whichever function, writes here which drawer it goes on with: the one that was named, else the own one counted last. 'own': another drawer was said, at a payment or at the opening
-- (cash_shift_open with `from` null); it goes on with none, also when the one before brings nothing, so the count of that one stays free to be corrected.
CREATE FUNCTION public.cash_shift_goes_on() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_from uuid;
  v_float uuid := NEW.float_from;
  v_said text := coalesce(current_setting('app.cash_drawer', true), '');
BEGIN
  IF v_said <> '' THEN -- exactly that one, whichever function opens the shift: looked at here, not trusted
    v_float := NULL;
    IF v_said !~* '^(own|(float|last):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: drawer' USING ERRCODE = '22023'; -- an open drawer ('shift:') is no reason to open one
    ELSIF v_said NOT ILIKE 'own' THEN
      SELECT d.from_shift, d.handover_id INTO v_from, v_float FROM public.cash_drawer_named(NEW.tenant_id, NEW.branch_id, NEW.cashier_id, v_said, NULL) d;
    END IF;
    IF v_float IS DISTINCT FROM NEW.float_from THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: drawer' USING ERRCODE = '22023'; -- that function found another drawer
    END IF;
  ELSIF v_float IS NOT NULL THEN
    SELECT h.shift_id INTO v_from FROM public.cash_shift_handovers h WHERE h.tenant_id = NEW.tenant_id AND h.id = v_float;
  ELSE
    v_from := public.cash_drawer_undivided(NEW.tenant_id, NEW.branch_id, NEW.cashier_id);
  END IF;
  IF v_from IS NOT NULL THEN
    INSERT INTO public.cash_float_links (tenant_id, branch_id, from_shift_id, shift_id) VALUES (NEW.tenant_id, NEW.branch_id, v_from, NEW.id);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_shift_goes_on() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER cash_shift_goes_on AFTER INSERT ON public.cash_shifts FOR EACH ROW EXECUTE FUNCTION public.cash_shift_goes_on();--> statement-breakpoint
ALTER TABLE public.cash_shifts ENABLE ALWAYS TRIGGER cash_shift_goes_on;--> statement-breakpoint
-- What this person may go on with. While the own drawer that was counted last is not divided yet and brings money, that one (handover_id null) stands here and no float
-- of a colleague (0282). undivided: its closed shift, the name it is chosen by.
CREATE FUNCTION public.cash_floats_waiting(p_tenant uuid, p_branch uuid, p_staff uuid) RETURNS TABLE (handover_id uuid, left_amount bigint, from_staff uuid, handed_at timestamptz, undivided uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH mine AS MATERIALIZED (SELECT u.id FROM public.cash_drawer_undivided(p_tenant, p_branch, p_staff) u(id) WHERE public.cash_drawer_brings(p_tenant, u.id))
  SELECT f.*, NULL::uuid FROM public.cash_floats_left(p_tenant, p_branch) f WHERE f.from_staff = p_staff OR NOT EXISTS (SELECT 1 FROM mine)
  UNION ALL
  SELECT NULL, (SELECT c.counted_cash FROM public.cash_shift_counts c WHERE c.tenant_id = x.tenant_id AND c.shift_id = x.id ORDER BY c.seq DESC LIMIT 1), x.cashier_id, x.closed_at, x.id
    FROM mine JOIN public.cash_shifts x ON x.tenant_id = p_tenant AND x.id = mine.id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_floats_waiting(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- 0282 on the definition above: the drawer that is gone on with when nobody is asked. None here while an own drawer that brings money is
-- not divided yet (the trigger above finds that one). The own float; else the only float of a colleague, unless the own drawer holds
-- change from petty cash; else the own drawer that was left empty.
CREATE OR REPLACE FUNCTION public.cash_float_waiting(p_tenant uuid, p_branch uuid, p_staff uuid, OUT handover_id uuid, OUT left_amount bigint, OUT added bigint, OUT from_staff uuid) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  added := public.cash_drawer_fills(p_tenant, p_branch, p_staff, public.cash_drawer_since(p_tenant, p_branch, p_staff, 'infinity'), 'infinity');
  IF EXISTS (SELECT 1 FROM public.cash_floats_waiting(p_tenant, p_branch, p_staff) w WHERE w.handover_id IS NULL) THEN
    added := greatest(added, 0);
    RETURN;
  END IF;
  SELECT w.handover_id, w.left_amount, w.from_staff INTO handover_id, left_amount, from_staff FROM public.cash_floats_waiting(p_tenant, p_branch, p_staff) w
   WHERE w.from_staff = p_staff ORDER BY w.handed_at DESC, w.handover_id LIMIT 1;
  IF handover_id IS NULL AND added <= 0 THEN
    SELECT w.handover_id, w.left_amount, w.from_staff INTO handover_id, left_amount, from_staff FROM public.cash_floats_waiting(p_tenant, p_branch, p_staff) w
     WHERE (SELECT count(*) FROM public.cash_floats_waiting(p_tenant, p_branch, p_staff)) = 1;
  END IF;
  IF handover_id IS NULL THEN
    SELECT e.id, 0, p_staff INTO handover_id, left_amount, from_staff FROM public.cash_drawer_empty(p_tenant, p_branch, p_staff) e(id) WHERE e.id IS NOT NULL;
  END IF;
  added := greatest(added, -coalesce(left_amount, 0));
END
$$;--> statement-breakpoint
-- 0282: once the drawer was divided or a shift went on with it, it is no longer what was counted: a refused count is explained, not changed. 0282 read the second from
-- the clock of the next shift; the row says it, and a drawer beside which another one was opened can still be counted again.
CREATE OR REPLACE FUNCTION public.cash_shift_explain_only(p_tenant uuid, p_shift uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.counted_cash FROM public.cash_shifts s
    JOIN LATERAL (SELECT x.* FROM public.cash_shift_counts x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id ORDER BY x.seq DESC LIMIT 1) c ON true
    JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id AND ap.state IN ('rejected','cancelled')
   WHERE s.tenant_id = p_tenant AND s.id = p_shift AND s.state = 'recount'
     AND (EXISTS (SELECT 1 FROM public.cash_shift_handovers h WHERE h.tenant_id = s.tenant_id AND h.shift_id = s.id)
          OR EXISTS (SELECT 1 FROM public.cash_float_links k WHERE k.tenant_id = s.tenant_id AND k.from_shift_id = s.id))
$$;--> statement-breakpoint
-- 0353 on cash_float_links. A drawer in which nothing was counted, divided after this shift had begun, says nothing about what lay in this one: what was typed stays
CREATE OR REPLACE FUNCTION public.cash_shift_base(p_tenant uuid, p_shift uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT CASE WHEN h.n = 0 AND NOT s.auto_opened THEN (SELECT CASE WHEN s.opening_float >= x.f THEN s.opening_float ELSE greatest(s.opening_float, x.f - x.back) + x.back END -- a fill larger than the typed float was not counted in it: taken back during the shift, it leaves the typed float
                 FROM (SELECT public.cash_drawer_fills(s.tenant_id, s.branch_id, s.cashier_id, d.since, s.opened_at) AS f,
                              coalesce((SELECT sum(m.amount) FROM public.cash_moves m JOIN public.cash_moves o ON o.tenant_id = m.tenant_id AND o.id = m.reversal_of
                                         WHERE m.tenant_id = s.tenant_id AND m.branch_id = s.branch_id AND m.drawer_of = s.cashier_id AND m.from_place = 'drawer' AND o.to_place = 'drawer'
                                           AND m.recorded_at > s.opened_at AND m.recorded_at <= coalesce(s.closed_at, 'infinity') AND o.recorded_at > d.since AND o.recorded_at <= s.opened_at), 0)::bigint AS back
                         FROM (SELECT public.cash_drawer_since(s.tenant_id, s.branch_id, s.cashier_id, s.opened_at) AS since) d) x)
              ELSE h.amount + public.cash_drawer_fills(s.tenant_id, s.branch_id, s.cashier_id, public.cash_drawer_since(s.tenant_id, s.branch_id, s.cashier_id, s.opened_at), s.opened_at) END
    FROM public.cash_shifts s CROSS JOIN LATERAL (SELECT count(*) AS n, coalesce(sum(f.left_amount), 0)::bigint AS amount FROM public.cash_floats_of(s.tenant_id, s.id) f
                                            JOIN public.cash_shift_handovers d ON d.tenant_id = s.tenant_id AND d.id = f.handover_id WHERE d.counted > 0 OR NOT f.late) h
   WHERE s.tenant_id = p_tenant AND s.id = p_shift
$function$;--> statement-breakpoint
-- what this shift began with apart from the change of petty cash that was put in before it opened: the only money of the drawer before that it can hold
CREATE FUNCTION public.cash_shift_own(p_tenant uuid, p_shift uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.cash_shift_base(s.tenant_id, s.id) - public.cash_drawer_fills(s.tenant_id, s.branch_id, s.cashier_id, public.cash_drawer_since(s.tenant_id, s.branch_id, s.cashier_id, s.opened_at), s.opened_at)
    FROM public.cash_shifts s WHERE s.tenant_id = p_tenant AND s.id = p_shift
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_shift_own(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- 0282; the shift that goes on with the drawer is read from cash_float_links: beside another drawer the money stays on the list
CREATE OR REPLACE FUNCTION public.cash_shift_undivided(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
BEGIN
  IF a.role NOT IN ('owner','manager','fo_cashier') THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'branch', q.branch, 'cashier', q.cashier, 'closed_at', q.closed_at, 'counted', q.counted_cash) ORDER BY q.closed_at DESC, q.id) FROM (
    SELECT s.id, b.name AS branch, st.display_name AS cashier, s.closed_at, c.counted_cash
      FROM public.cash_shifts s JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id JOIN public.staff st ON st.tenant_id = s.tenant_id AND st.id = s.cashier_id
      JOIN LATERAL (SELECT y.counted_cash FROM public.cash_shift_counts y WHERE y.tenant_id = s.tenant_id AND y.shift_id = s.id ORDER BY y.seq DESC LIMIT 1) c ON c.counted_cash > 0
      LEFT JOIN (public.cash_float_links k JOIN public.cash_shifts n ON n.tenant_id = k.tenant_id AND n.id = k.shift_id) ON k.tenant_id = s.tenant_id AND k.from_shift_id = s.id
     WHERE s.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR s.branch_id = a.branch_id) AND (a.role <> 'fo_cashier' OR s.cashier_id = a.staff_id) AND s.state IN ('closed','pending_approval')
       AND public.tax_local_date(s.tenant_id, s.closed_at, s.branch_id) >= public.ledger_rule_since('cash_drawer')
       AND NOT EXISTS (SELECT 1 FROM public.cash_shift_handovers h WHERE h.tenant_id = s.tenant_id AND h.shift_id = s.id)
       AND (n.id IS NULL OR n.state IN ('open','recount') OR public.cash_shift_own(n.tenant_id, n.id) < c.counted_cash)
     ORDER BY s.closed_at DESC, s.id LIMIT 10) q), '[]'::jsonb);
END
$$;--> statement-breakpoint
-- 0296; the shift that goes on with this drawer is read from cash_float_links
CREATE OR REPLACE FUNCTION public.cash_shift_hand_over(p_key text, p_shift uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record := public.kasir_actor();
  s public.cash_shifts;
  c public.cash_shift_counts;
  h public.cash_shift_handovers;
  v_bank bigint; v_petty bigint; v_to uuid; v_note text; v_id uuid; v_day date; x_next public.cash_shifts; v_own bigint;
BEGIN
  IF a.role = 'finance' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the cashier, a manager of the branch or the owner divides the cash' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift FOR UPDATE;
  IF s.id IS NULL OR NOT public.cash_shift_readable(s.tenant_id, s.branch_id, s.cashier_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'to_bank' - 'to_petty' - 'received_by' - 'note' - 'counted_again' <> '{}'::jsonb OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,120}$'
     OR coalesce(p ->> 'to_bank', '') !~ '^[0-9]{1,12}$' OR coalesce(p ->> 'to_petty', '') !~ '^[0-9]{1,12}$' OR p ? 'counted_again' AND coalesce(p ->> 'counted_again', '') !~ '^[0-9]{1,12}$'
     OR p ? 'received_by' AND (p ->> 'received_by') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: amounts' USING ERRCODE = '22023';
  END IF;
  v_bank := (p ->> 'to_bank')::bigint; v_petty := (p ->> 'to_petty')::bigint; v_to := (p ->> 'received_by')::uuid; v_note := NULLIF(btrim(coalesce(p ->> 'note', '')), '');
  SELECT * INTO h FROM public.cash_shift_handovers x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF h.id IS NOT NULL THEN
    IF (h.shift_id, h.to_bank, h.to_petty, h.received_by, h.note) IS DISTINCT FROM (s.id, v_bank, v_petty, v_to, v_note) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a hand-over with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN h.id;
  END IF;
  IF EXISTS (SELECT 1 FROM public.cash_shift_handovers x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: handed_over' USING ERRCODE = '55000';
  END IF;
  IF s.state NOT IN ('closed','pending_approval') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_counted' USING ERRCODE = '55000';
  END IF;
  -- 0282: the cash of before the start date is in the opening entry of the books; no start date: nothing is divided
  IF (public.tax_local_date(s.tenant_id, s.closed_at, s.branch_id) >= public.ledger_rule_since('cash_drawer')) IS NOT TRUE THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: before_start' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO c FROM public.cash_shift_counts x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id ORDER BY x.seq DESC LIMIT 1;
  -- a difference above the limit is counted by a second person before the cash is divided (rulebook 38)
  IF greatest(abs(c.counted_cash - c.expected_cash), coalesce((SELECT ap.amount_rupiah FROM public.approvals ap WHERE ap.tenant_id = c.tenant_id AND ap.id = c.approval_id), 0)) > c.threshold THEN
    IF c.counted_by = a.staff_id THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: second_person' USING ERRCODE = '42501';
    ELSIF NOT p ? 'counted_again' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: counted_again' USING ERRCODE = '22023';
    ELSIF (p ->> 'counted_again')::bigint <> c.counted_cash THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: second_count_differs' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF v_bank + v_petty > c.counted_cash THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: above_count' USING ERRCODE = '22023';
  END IF;
  IF v_bank + v_petty > 0 AND v_to IS NULL OR v_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.cash_receivers(s.tenant_id, s.branch_id) r WHERE r.id = v_to) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: received_by' USING ERRCODE = '22023';
  END IF;
  IF length(v_note) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  -- a shift already goes on with this drawer: what stays belongs to it. While its count can still change it just begins with that; once it
  -- is fixed, only what its own opening money or its surplus holds can have stayed, and only what the first did not hold can have gone.
  SELECT x.* INTO x_next FROM public.cash_float_links k JOIN public.cash_shifts x ON x.tenant_id = k.tenant_id AND x.id = k.shift_id WHERE k.tenant_id = s.tenant_id AND k.from_shift_id = s.id;
  IF x_next.state IN ('closed','pending_approval') OR x_next.state = 'recount' AND public.cash_shift_explain_only(x_next.tenant_id, x_next.id) IS NOT NULL THEN
    v_own := public.cash_shift_own(x_next.tenant_id, x_next.id);
    IF v_bank + v_petty > greatest(c.counted_cash - v_own, 0) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: next_counted' USING ERRCODE = '22023';
    ELSIF c.counted_cash - v_bank - v_petty > v_own
          + greatest(0, (SELECT y.counted_cash - y.expected_cash FROM public.cash_shift_counts y WHERE y.tenant_id = s.tenant_id AND y.shift_id = x_next.id ORDER BY y.seq DESC LIMIT 1)) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: next_without' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- into_shift_id holds one drawer of a shift (0273); of a second one, chosen after the shift opened, the link above says it alone
  INSERT INTO public.cash_shift_handovers (tenant_id, branch_id, shift_id, count_id, counted, float_left, to_bank, to_petty, received_by, into_shift_id, note, command_key, handed_by, handed_as)
  VALUES (s.tenant_id, s.branch_id, s.id, c.id, c.counted_cash, c.counted_cash - v_bank - v_petty, v_bank, v_petty, v_to, CASE WHEN NOT EXISTS (SELECT 1 FROM public.cash_shift_handovers y WHERE y.tenant_id = s.tenant_id AND y.into_shift_id = x_next.id) THEN x_next.id END, v_note, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  v_day := public.safety_today(s.tenant_id, s.branch_id);
  IF v_bank > 0 THEN
    PERFORM public.cash_move_add(s.tenant_id, s.branch_id, 'drawer', 'transit', v_bank, v_day, s.id, NULL, '{}'::jsonb, NULL, p_key || ':bank', a.staff_id, a.role);
  END IF;
  IF v_petty > 0 THEN
    PERFORM public.cash_move_add(s.tenant_id, s.branch_id, 'drawer', 'petty_cash', v_petty, v_day, s.id, NULL, '{}'::jsonb, NULL, p_key || ':petty', a.staff_id, a.role);
  END IF;
  PERFORM public.audit_append('money_correction', 'cash_shift', s.id, 'success', 'cash_shift_handed_over');
  RETURN v_id;
END
$function$;--> statement-breakpoint
-- 0623 on cash_floats_left: a branch is not closed over a float another page still offers
CREATE OR REPLACE FUNCTION public.branch_left(p_tenant uuid, p_branch uuid) RETURNS TABLE (kind text, n integer, later integer, stops boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH b AS (SELECT * FROM public.branches x WHERE x.tenant_id = p_tenant AND x.id = p_branch)
  SELECT 'appointments', count(*)::int, (count(*) FILTER (WHERE (q.starts_at AT TIME ZONE b.timezone)::date > b.closes_on))::int, true
    FROM b JOIN public.appointments q ON q.tenant_id = p_tenant AND q.branch_id = p_branch WHERE q.state IN ('booked','confirmed') OR q.state = 'held' AND q.hold_until > clock_timestamp()
  UNION ALL SELECT 'visits', count(*)::int, 0, true FROM public.visits q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.closed_at IS NULL
  UNION ALL SELECT 'cash', count(*)::int, 0, true FROM public.cash_shifts q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.state <> 'closed'
  UNION ALL SELECT 'stock', count(DISTINCT q.item_id)::int, 0, true FROM public.stock_batches q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.quantity > 0
  UNION ALL SELECT 'transfers', count(*)::int, 0, true FROM public.depot_transfers q WHERE q.tenant_id = p_tenant AND q.kind = 'inter' AND q.state = 'sent' AND p_branch IN (q.from_branch_id, q.to_branch_id)
  UNION ALL SELECT 'orders', count(*)::int, 0, true FROM public.purchase_orders q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.state IN ('draft','sent','partially_received')
  UNION ALL SELECT 'deposits', count(*)::int, 0, true FROM public.booking_deposits q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.state = 'held'
  -- 0623: money a patient still waits for, as a held deposit
  UNION ALL SELECT 'refunds', count(*)::int, 0, true FROM public.refunds q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.state IN ('requested','approved')
  -- 0623: places where cash is still written down: the petty cash, money on its way to the bank, a float nobody took over. Told only: the office can still bank the first two afterwards.
  UNION ALL SELECT 'money', (CASE WHEN public.petty_cash_book(p_tenant, p_branch) > 0 THEN 1 ELSE 0 END + CASE WHEN public.cash_transit_open(p_tenant, p_branch) > 0 THEN 1 ELSE 0 END
      + (SELECT count(*) FROM public.cash_floats_left(p_tenant, p_branch)))::int, 0, false
  UNION ALL SELECT 'waitlist', count(*)::int, 0, false FROM public.waitlist_entries q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.state IN ('waiting','offered')
  UNION ALL SELECT 'receivables', count(*)::int, 0, false FROM public.receivables q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.amount > q.collected_amount + q.written_off_amount AND q.state <> 'opening_reversed'
  UNION ALL SELECT 'staff', count(DISTINCT s.id)::int, 0, false FROM public.staff_branches q JOIN public.staff s ON s.tenant_id = q.tenant_id AND s.id = q.staff_id
      JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
     WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch
$$;--> statement-breakpoint
-- an open shift that opened by itself, goes on with no float (own cash that is not divided is none yet) and has seen no cash: who pays cash into it is still asked
-- whose open drawer it goes into. Which closed drawer may still come in is the other question, answered by `holds` (cash_floats_of): own money that is not divided keeps every other one out.
CREATE FUNCTION public.cash_drawer_undecided(p_tenant uuid, p_shift uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.cash_shifts s WHERE s.tenant_id = p_tenant AND s.id = p_shift AND s.state = 'open' AND s.auto_opened AND NOT EXISTS (SELECT 1 FROM public.cash_floats_of(s.tenant_id, s.id) f WHERE f.handover_id IS NOT NULL AND f.left_amount > 0)
     AND NOT EXISTS (SELECT 1 FROM public.payments_now y WHERE y.tenant_id = s.tenant_id AND y.shift_id = s.id AND 'cash' IN (y.method, y.first_method))
     AND NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = s.tenant_id AND r.shift_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = s.tenant_id AND d.shift_id = s.id)
     AND NOT EXISTS (SELECT 1 FROM public.cash_moves m WHERE m.tenant_id = s.tenant_id AND m.branch_id = s.branch_id AND m.drawer_of = s.cashier_id AND m.recorded_at > s.opened_at))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_drawer_undecided(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- The closed drawer a choice names: 'float:<hand-over>', cash that was left there; 'last:<shift>', the own drawer that is counted and not divided. Exactly that one, or
-- why not. p_open: the shift it would come into; a drawer that shift goes on with already is no refusal (a repeat, the second row of a mixed receipt).
CREATE FUNCTION public.cash_drawer_named(p_tenant uuid, p_branch uuid, p_staff uuid, p_choice text, p_open uuid, OUT from_shift uuid, OUT handover_id uuid, OUT left_amount bigint, OUT joined boolean) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_ref uuid := split_part(p_choice, ':', 2)::uuid;
  v_next uuid;
BEGIN
  IF p_choice ILIKE 'float:%' THEN
    SELECT h.shift_id, h.id, h.float_left INTO from_shift, handover_id, left_amount FROM public.cash_shift_handovers h WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch AND h.id = v_ref;
  ELSE
    SELECT s.id INTO from_shift FROM public.cash_shifts s WHERE s.tenant_id = p_tenant AND s.branch_id = p_branch AND s.id = v_ref AND s.cashier_id = p_staff AND s.state <> 'open';
  END IF;
  IF from_shift IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: drawer not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT k.shift_id INTO v_next FROM public.cash_float_links k WHERE k.tenant_id = p_tenant AND k.from_shift_id = from_shift;
  joined := v_next IS NOT NULL;
  IF v_next IS DISTINCT FROM p_open AND joined OR NOT joined AND handover_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.cash_floats_waiting(p_tenant, p_branch, p_staff) w WHERE w.handover_id = cash_drawer_named.handover_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: drawer_taken' USING ERRCODE = '55000';
  ELSIF handover_id IS NULL AND EXISTS (SELECT 1 FROM public.cash_shift_handovers h WHERE h.tenant_id = p_tenant AND h.shift_id = from_shift) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: drawer_waits' USING ERRCODE = '55000'; -- divided meanwhile: what is left there is another amount, so it is said again
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_drawer_named(uuid, uuid, uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
-- The shift the money goes into by the choice of the person who takes it. The caller holds staff_access of the clinic.
CREATE FUNCTION public.cash_drawer_chosen(p_tenant uuid, p_branch uuid, p_staff uuid, p_role text, p_at timestamptz) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_choice text := coalesce(current_setting('app.cash_drawer', true), '');
  v_id uuid;
  v_state text;
  d record;
BEGIN
  IF v_choice !~* '^(own|(shift|float|last):[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: drawer' USING ERRCODE = '22023';
  END IF;
  IF v_choice ILIKE 'shift:%' THEN
    SELECT s.id, s.state INTO v_id, v_state FROM public.cash_shifts s WHERE s.tenant_id = p_tenant AND s.branch_id = p_branch AND s.id = split_part(v_choice, ':', 2)::uuid FOR UPDATE;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: drawer not found' USING ERRCODE = 'P0002';
    ELSIF v_state <> 'open' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: drawer_closed' USING ERRCODE = '55000';
    END IF;
    RETURN v_id;
  END IF;
  SELECT s.id INTO v_id FROM public.cash_shifts s WHERE s.tenant_id = p_tenant AND s.branch_id = p_branch AND s.cashier_id = p_staff AND s.state = 'open' FOR UPDATE;
  SELECT NULL::uuid AS from_shift, NULL::uuid AS handover_id, NULL::bigint AS left_amount, true AS joined INTO d;
  IF v_choice NOT ILIKE 'own' THEN
    d := public.cash_drawer_named(p_tenant, p_branch, p_staff, v_choice, v_id);
  END IF;
  IF v_id IS NOT NULL THEN
    -- the open shift holds the money of another drawer, or cash was in it before this one was named
    IF EXISTS (SELECT 1 FROM public.cash_floats_of(p_tenant, v_id) f WHERE f.holds AND f.from_shift IS DISTINCT FROM d.from_shift) OR NOT d.joined AND NOT public.cash_drawer_undecided(p_tenant, v_id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: drawer_decided' USING ERRCODE = '55000';
    ELSIF NOT d.joined THEN
      INSERT INTO public.cash_float_links (tenant_id, branch_id, from_shift_id, shift_id) VALUES (p_tenant, p_branch, d.from_shift, v_id);
    END IF;
    RETURN v_id;
  END IF;
  INSERT INTO public.cash_shifts (tenant_id, branch_id, cashier_id, cashier_role, state, opening_float, auto_opened, open_key, opened_by, opened_as, opened_at, float_from)
  VALUES (p_tenant, p_branch, p_staff, p_role, 'open',
          CASE WHEN d.handover_id IS NULL THEN 0 ELSE greatest(d.left_amount + public.cash_drawer_fills(p_tenant, p_branch, p_staff, public.cash_drawer_since(p_tenant, p_branch, p_staff, 'infinity'), 'infinity'), 0) END,
          true, 'auto-' || replace(public.uuid_generate_v7()::text, '-', ''), p_staff, p_role, p_at, d.handover_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_drawer_chosen(uuid, uuid, uuid, text, timestamptz) FROM PUBLIC;--> statement-breakpoint
-- the floats that wait at the reader's branches, for Buka Kasir
CREATE FUNCTION public.cash_floats(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', b.id, 'handover_id', w.handover_id, 'undivided', w.undivided, 'own', w.from_staff = a.staff_id, 'from_cashier', st.display_name, 'handed_at', w.handed_at, 'left', w.left_amount)
                                    ORDER BY b.name, b.id, w.from_staff = a.staff_id DESC, w.handed_at DESC, w.handover_id)
    FROM public.branches b CROSS JOIN LATERAL public.cash_floats_waiting(b.tenant_id, b.id, a.staff_id) w JOIN public.staff st ON st.tenant_id = b.tenant_id AND st.id = w.from_staff
   WHERE b.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR b.id = a.branch_id)), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_floats(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cash_floats(uuid) TO clinic_app;--> statement-breakpoint
-- Into which drawers the reader may put cash for this bill, booking or debt, or at this branch, and whether that has to be asked. Never an amount of an open drawer (0197).
CREATE FUNCTION public.cash_drawer_options(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  v_branch uuid;
  v_own uuid;
  v_undecided boolean;
  v_takes boolean;
  v_helpers jsonb;
  v_floats jsonb;
BEGIN
  IF a.role NOT IN ('owner','manager','fo_cashier','finance') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not take money' USING ERRCODE = '42501';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('branch','invoice','appointment','receivable') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: drawer' USING ERRCODE = '22023';
  END IF;
  -- a branch that is not named: as balance_top_up_do finds it
  v_branch := CASE p_kind WHEN 'invoice' THEN (SELECT x.branch_id FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_id)
                          WHEN 'appointment' THEN (SELECT x.branch_id FROM public.appointments x WHERE x.tenant_id = a.tenant_id AND x.id = p_id)
                          WHEN 'receivable' THEN (SELECT x.branch_id FROM public.receivables x WHERE x.tenant_id = a.tenant_id AND x.id = p_id)
                          ELSE coalesce(p_id, a.branch_id, NULLIF(current_setting('app.active_branch_id', true), '')::uuid,
                                        (SELECT x.id FROM public.branches x WHERE x.tenant_id = a.tenant_id ORDER BY x.name, x.id LIMIT 1)) END;
  IF v_branch IS NULL OR a.branch_id IS NOT NULL AND v_branch <> a.branch_id OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT s.id INTO v_own FROM public.cash_shifts s WHERE s.tenant_id = a.tenant_id AND s.branch_id = v_branch AND s.cashier_id = a.staff_id AND s.state = 'open';
  v_undecided := v_own IS NULL OR public.cash_drawer_undecided(a.tenant_id, v_own);
  SELECT coalesce(jsonb_agg(jsonb_build_object('shift_id', s.id, 'cashier', st.display_name, 'opened_at', s.opened_at) ORDER BY s.opened_at, s.id), '[]'::jsonb) INTO v_helpers
    FROM public.cash_shifts s JOIN public.staff st ON st.tenant_id = s.tenant_id AND st.id = s.cashier_id
   WHERE s.tenant_id = a.tenant_id AND s.branch_id = v_branch AND s.state = 'open' AND s.cashier_id <> a.staff_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('handover_id', w.handover_id, 'undivided', w.undivided, 'own', w.from_staff = a.staff_id, 'from_cashier', st.display_name, 'handed_at', w.handed_at, 'left', w.left_amount)
                            ORDER BY w.from_staff = a.staff_id DESC, w.handed_at DESC, w.handover_id), '[]'::jsonb) INTO v_floats
    FROM public.cash_floats_waiting(a.tenant_id, v_branch, a.staff_id) w JOIN public.staff st ON st.tenant_id = a.tenant_id AND st.id = w.from_staff
   WHERE v_own IS NULL OR v_undecided AND NOT EXISTS (SELECT 1 FROM public.cash_floats_of(a.tenant_id, v_own) f WHERE f.holds); -- only what cash_drawer_chosen would take
  -- a new shift goes on with one of them by itself: the own one, a cashier also with that of a colleague
  v_takes := v_own IS NULL AND (v_floats @> '[{"handover_id": null}]' OR EXISTS (SELECT 1 FROM public.cash_float_waiting(a.tenant_id, v_branch, a.staff_id) w WHERE w.left_amount > 0 AND (w.from_staff = a.staff_id OR a.role = 'fo_cashier')));
  RETURN jsonb_build_object('branch_id', v_branch, 'own_shift', v_own, 'undecided', v_undecided, 'helpers', v_helpers, 'floats', v_floats, 'takes', v_takes,
    'ask', v_undecided AND (jsonb_array_length(v_helpers) > 0
       OR jsonb_array_length(v_floats) > v_takes::integer)); -- asked when a drawer would be passed over in silence
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_drawer_options(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cash_drawer_options(text, uuid) TO clinic_app;--> statement-breakpoint
-- whose drawer holds the money the reader took with this receipt, when it is not the own one; else null. The page of that shift stays closed to a helper.
CREATE FUNCTION public.cash_drawer_of(p_receipt uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
BEGIN
  RETURN (SELECT jsonb_build_object('shift_id', s.id, 'branch_id', s.branch_id, 'cashier', st.display_name)
            FROM public.payments y JOIN public.cash_shifts s ON s.tenant_id = y.tenant_id AND s.id = y.shift_id JOIN public.staff st ON st.tenant_id = s.tenant_id AND st.id = s.cashier_id
           WHERE y.tenant_id = a.tenant_id AND y.receipt_id = p_receipt AND (a.branch_id IS NULL OR y.branch_id = a.branch_id) AND y.received_by = a.staff_id AND y.reverses_payment_id IS NULL
             AND s.cashier_id <> a.staff_id ORDER BY y.seq LIMIT 1);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cash_drawer_of(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cash_drawer_of(uuid) TO clinic_app;--> statement-breakpoint
-- 0282 and `from`: the float the opener goes on with (its hand-over), 'last:<shift>' for the own drawer that is not divided, or null for another drawer. Neither word: the own drawer. take_over (the version before): the one float of a colleague, refused when it is gone
CREATE OR REPLACE FUNCTION public.cash_shift_open(p_key text, p_branch uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_actor();
  v_branch uuid;
  v_id uuid;
  v_from uuid;
  v_said text;
  x_same public.cash_shifts;
BEGIN
  v_branch := coalesce(a.branch_id, p_branch);
  IF a.branch_id IS NOT NULL AND p_branch IS NOT NULL AND p_branch <> a.branch_id
     OR v_branch IS NULL OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'opening_float' - 'take_over' - 'from' <> '{}'::jsonb OR p ? 'take_over' AND jsonb_typeof(p -> 'take_over') <> 'boolean' OR jsonb_typeof(p -> 'opening_float') IS DISTINCT FROM 'number'
     OR (p ->> 'opening_float') !~ '^\d{1,10}$' OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: opening_float' USING ERRCODE = '22023';
  END IF;
  IF p ? 'from' AND (p ? 'take_over' OR jsonb_typeof(p -> 'from') NOT IN ('string','null') OR p ->> 'from' !~* '^(last:)?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: drawer' USING ERRCODE = '22023';
  END IF;
  v_said := lower(CASE WHEN NOT p ? 'from' THEN '' WHEN p ->> 'from' IS NULL THEN 'own' WHEN p ->> 'from' ILIKE 'last:%' THEN p ->> 'from' ELSE 'float:' || (p ->> 'from') END);
  -- the command compares the whole request before it comes here (idempotency_records); this is the line behind it. A repeat answers the same person, branch and content only, the drawer she said among it: null went on with none; take_over, and only that, with the float of a
  -- colleague. (A shift that found nothing to go on with looks the same for null and for nothing said.)
  SELECT * INTO x_same FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.open_key = p_key;
  IF x_same.id IS NOT NULL THEN
    IF (x_same.branch_id, x_same.cashier_id, x_same.opening_float) IS DISTINCT FROM (v_branch, a.staff_id, (p ->> 'opening_float')::bigint) OR p ? 'from' AND v_said <> coalesce((SELECT coalesce('float:' || x_same.float_from, 'last:' || k.from_shift_id) FROM public.cash_float_links k WHERE k.tenant_id = a.tenant_id AND k.shift_id = x_same.id), 'own')
       OR NOT p ? 'from' AND ((p -> 'take_over' = 'true'::jsonb) IS TRUE) <> EXISTS (SELECT 1 FROM public.cash_floats_of(a.tenant_id, x_same.id) f WHERE f.handover_id = x_same.float_from AND f.from_staff <> a.staff_id) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a shift with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN x_same.id;
  END IF;
  IF EXISTS (SELECT 1 FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.branch_id = v_branch AND x.cashier_id = a.staff_id AND x.state = 'open') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: shift_open' USING ERRCODE = '55000';
  END IF;
  IF p ? 'from' THEN
    IF v_said <> 'own' THEN
      SELECT d.handover_id INTO v_from FROM public.cash_drawer_named(a.tenant_id, v_branch, a.staff_id, v_said, NULL) d;
    END IF;
  ELSIF p -> 'take_over' = 'true'::jsonb THEN
    BEGIN
      SELECT w.handover_id INTO STRICT v_from FROM public.cash_floats_waiting(a.tenant_id, v_branch, a.staff_id) w WHERE w.from_staff <> a.staff_id;
    EXCEPTION
      WHEN no_data_found THEN RAISE EXCEPTION 'ERR_VERSION_CONFLICT: drawer_taken' USING ERRCODE = '55000';
      WHEN too_many_rows THEN RAISE EXCEPTION 'ERR_VERSION_CONFLICT: drawer_waits' USING ERRCODE = '55000'; -- which one was not said
    END;
  ELSE
    SELECT w.handover_id INTO v_from FROM public.cash_float_waiting(a.tenant_id, v_branch, a.staff_id) w WHERE w.from_staff = a.staff_id;
    v_from := coalesce(v_from, public.cash_drawer_empty(a.tenant_id, v_branch, a.staff_id)); -- P13, also while a float of a colleague waits
  END IF;
  PERFORM set_config('app.cash_drawer', v_said, true); -- read by cash_shift_goes_on
  INSERT INTO public.cash_shifts (tenant_id, branch_id, cashier_id, cashier_role, state, opening_float, auto_opened, open_key, opened_by, opened_as, opened_at, float_from)
  VALUES (a.tenant_id, v_branch, a.staff_id, a.role, 'open', (p ->> 'opening_float')::bigint, false, p_key, a.staff_id, a.role, clock_timestamp(), v_from)
  RETURNING id INTO v_id;
  PERFORM set_config('app.cash_drawer', '', true);
  PERFORM public.audit_append('money_correction', 'cash_shift', v_id, 'success', 'cash_shift_opened');
  RETURN v_id;
END
$function$;--> statement-breakpoint
-- 0483 with the chosen drawer, and a counter entry in the shift of the payment it takes back
CREATE OR REPLACE FUNCTION public.payments_shift() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_shift uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  IF NEW.shift_id IS NOT NULL THEN
    RAISE EXCEPTION 'a payment''s shift is stamped, never supplied' USING ERRCODE = '42501';
  END IF;
  IF NEW.is_simulated OR NEW.method = 'balance' AND EXISTS (SELECT 1 FROM public.receipts r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.receipt_id AND r.command_key LIKE '%:cabang') THEN
    RETURN NEW;
  END IF;
  IF NEW.reverses_payment_id IS NOT NULL THEN -- the money leaves the drawer it went into, whoever asked
    SELECT s.id INTO v_shift FROM public.payments y JOIN public.cash_shifts s ON s.tenant_id = y.tenant_id AND s.id = y.shift_id
     WHERE y.tenant_id = NEW.tenant_id AND y.id = NEW.reverses_payment_id AND s.branch_id = NEW.branch_id AND s.state = 'open';
  END IF;
  IF v_shift IS NULL AND NEW.charge_id IS NULL AND coalesce(current_setting('app.cash_drawer', true), '') <> '' THEN
    v_shift := public.cash_drawer_chosen(NEW.tenant_id, NEW.branch_id, NEW.received_by, NEW.received_as, NEW.received_at);
  END IF;
  IF v_shift IS NOT NULL THEN
    NEW.shift_id := v_shift;
    RETURN NEW;
  END IF;
  NEW.shift_id := public.cash_shift_for(NEW.tenant_id, NEW.branch_id, NEW.received_by, NEW.received_as, NEW.received_at, NEW.charge_id IS NULL);
  RETURN NEW;
END
$$;--> statement-breakpoint
-- 0538 and who took the payment names its machine too, while that shift is open
CREATE OR REPLACE FUNCTION public.payment_machine_choose(p_receipt uuid, p jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_actor();
  x record;
  y record;
  m public.payment_machines;
  n integer := 0;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'array' OR jsonb_array_length(p) NOT BETWEEN 1 AND 12
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p) e WHERE jsonb_typeof(e) <> 'object' OR e - 'seq' - 'machine_id' <> '{}'::jsonb OR coalesce(e ->> 'seq', '') !~ '^[1-6]$' OR coalesce(e ->> 'machine_id', '') !~ '^[0-9a-fA-F-]{36}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: machine' USING ERRCODE = '22023';
  END IF;
  FOR x IN SELECT (e ->> 'seq')::integer AS seq, (e ->> 'machine_id')::uuid AS machine_id FROM jsonb_array_elements(p) e LOOP
    SELECT q.id, q.branch_id, q.method, q.details, q.received_by, s.cashier_id, s.state INTO y FROM public.payments_now q LEFT JOIN public.cash_shifts s ON s.tenant_id = q.tenant_id AND s.id = q.shift_id
     WHERE q.tenant_id = a.tenant_id AND q.receipt_id = p_receipt AND q.seq = x.seq AND q.reverses_payment_id IS NULL AND (a.branch_id IS NULL OR q.branch_id = a.branch_id);
    IF y.id IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: payment not found' USING ERRCODE = 'P0002';
    END IF;
    -- the desk says it for the own shift until that is closed, and for what it took into the open drawer of a colleague; afterwards the manager, finance or the owner
    IF a.role = 'fo_cashier' AND (y.cashier_id IS DISTINCT FROM a.staff_id OR y.state = 'closed')
       AND (y.received_by IS DISTINCT FROM a.staff_id OR y.state IS DISTINCT FROM 'open') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: not your open shift' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO m FROM public.payment_machines k WHERE k.tenant_id = a.tenant_id AND k.id = x.machine_id AND k.branch_id = y.branch_id AND k.kind = CASE y.method WHEN 'edc' THEN 'edc' WHEN 'qris_manual' THEN 'qris' END;
    IF m.id IS NULL OR NOT m.active AND m.id IS DISTINCT FROM public.payment_machine_of(a.tenant_id, y.id, y.method, NULL) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: machine not found' USING ERRCODE = 'P0002';
    END IF;
    IF m.id IS DISTINCT FROM public.payment_machine_of(a.tenant_id, y.id, y.method, NULL) THEN -- the same again is no new row
      INSERT INTO public.payment_machine_uses (tenant_id, branch_id, payment_id, machine_id, chosen_by, chosen_as) VALUES (a.tenant_id, y.branch_id, y.id, m.id, a.staff_id, a.role);
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END
$$;--> statement-breakpoint
-- 0490 and who took a payment, when that is not the cashier of the shift
CREATE OR REPLACE FUNCTION public.cash_shift_get(p_shift uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_reader(NULL);
  s public.cash_shifts;
  v_mask boolean := a.role = 'auditor';
  v_until timestamptz;
  v_out bigint;
  v_blind boolean;
BEGIN
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift
     AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) AND (a.role <> 'fo_cashier' OR x.cashier_id = a.staff_id);
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  -- 0197: whoever may count this drawer reads no cash figure of it until a count is stored (state open = no count yet).
  v_blind := s.state = 'open' AND (s.cashier_id = a.staff_id OR a.role = 'manager');
  v_until := coalesce(s.closed_at, clock_timestamp());
  SELECT e.paid_out INTO v_out FROM public.cash_shift_expected(s.tenant_id, s.id) e WHERE e.method = 'cash';
  RETURN jsonb_build_object('role', a.role, 'staff_id', a.staff_id,
    'shift', jsonb_build_object('id', s.id, 'branch', (SELECT jsonb_build_object('id', b.id, 'name', b.name) FROM public.branches b WHERE b.tenant_id = s.tenant_id AND b.id = s.branch_id),
      'cashier', (SELECT jsonb_build_object('id', st.id, 'name', st.display_name) FROM public.staff st WHERE st.tenant_id = s.tenant_id AND st.id = s.cashier_id),
      'state', s.state, 'auto_opened', s.auto_opened, 'opening_float', s.opening_float, 'opened_at', s.opened_at, 'closed_at', s.closed_at, 'settled_at', s.settled_at),
    'blind', v_blind,
    'can_count', s.state IN ('open','recount') AND (s.cashier_id = a.staff_id AND a.role NOT IN ('finance','auditor') OR a.role = 'manager'),
    'undecided', public.cash_shift_undecided(s.tenant_id, s.id),
    'manager_decides', NOT coalesce((SELECT coalesce(ap.amount_rupiah, abs(c.counted_cash - c.expected_cash)) > c.threshold
                                      FROM public.cash_shift_counts c LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
                                     WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id ORDER BY c.seq DESC LIMIT 1), false),
    'threshold', (public.setting_value_at('SET-13', s.branch_id, clock_timestamp()) #>> '{}')::bigint,
    'expected', CASE WHEN s.state IN ('open','recount') THEN
        coalesce((SELECT jsonb_agg(jsonb_build_object('method', e.method, 'payments', e.payments,
                                     'received', CASE WHEN NOT (v_blind AND e.method = 'cash') THEN e.received END,
                                     'paid_out', CASE WHEN NOT (v_blind AND e.method = 'cash') THEN e.paid_out END,
                                     'expected', CASE WHEN NOT (v_blind AND e.method = 'cash') THEN e.expected END)
                                   ORDER BY e.method) FROM public.cash_shift_expected(s.tenant_id, s.id) e), '[]'::jsonb)
      ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('method', l.method, 'payments', l.payments, 'received', l.received, 'paid_out', l.paid_out,
                                   'expected', l.expected, 'counted', l.counted) ORDER BY l.method)
                      FROM public.cash_shift_count_lines l
                     WHERE l.tenant_id = s.tenant_id AND l.count_id = (SELECT c.id FROM public.cash_shift_counts c WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id
                                                                       ORDER BY c.seq DESC LIMIT 1)), '[]'::jsonb) END,
    'counts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'seq', c.seq, 'counted_cash', c.counted_cash, 'expected_cash', c.expected_cash,
                         'variance', c.counted_cash - c.expected_cash, 'threshold', c.threshold, 'escalated', coalesce(ap.amount_rupiah, abs(c.counted_cash - c.expected_cash)) > c.threshold,
                         'reason', CASE WHEN v_mask THEN NULL ELSE c.reason END, 'counted_at', c.counted_at, 'counted_as', c.counted_as,
                         'counted_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = c.tenant_id AND st.id = c.counted_by),
                         'approval', CASE WHEN ap.id IS NULL THEN NULL ELSE jsonb_build_object('id', ap.id, 'state', ap.state, 'decided_as', ap.decided_as,
                                       'decided_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = ap.tenant_id AND st.id = ap.decided_by),
                                       'decision_reason', CASE WHEN v_mask THEN NULL ELSE ap.decision_reason END) END) ORDER BY c.seq)
                        FROM public.cash_shift_counts c LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
                       WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id), '[]'::jsonb),
    'correction_pending', (SELECT count(*) FROM public.payment_method_corrections c WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id AND c.state = 'pending')
      + (SELECT count(*) FROM public.payment_cancellations c WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id AND c.state = 'pending'),
    'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', y.id, 'cancelled', y.reverses_payment_id IS NOT NULL, 'method', y.method, 'first_method', CASE WHEN y.method <> y.first_method THEN y.first_method END, 'amount', CASE WHEN NOT (v_blind AND y.method = 'cash') THEN y.amount END, 'received_at', y.received_at,
                           'received_by', CASE WHEN y.received_by <> s.cashier_id AND y.reverses_payment_id IS NULL THEN (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = y.tenant_id AND st.id = y.received_by) END,
                           'receipt_id', y.receipt_id, 'invoice_id', y.invoice_id, 'reference', coalesce(y.details ->> 'reference', y.details ->> 'trace', y.details ->> 'approval_code'),
                           'patient', public.kasir_patient_json(y.tenant_id, y.patient_id, v_mask)) ORDER BY y.received_at, y.id)
                          FROM public.payments_now y WHERE y.tenant_id = s.tenant_id AND y.shift_id = s.id), '[]'::jsonb),
    -- money received and sales of the shift give the cash away by subtraction, so they wait for the count too
    'k23', CASE WHEN v_blind THEN jsonb_build_object('received', NULL, 'sales', NULL) ELSE jsonb_build_object(
      'received', coalesce((SELECT sum(y.amount) FROM public.payments y WHERE y.tenant_id = s.tenant_id AND y.shift_id = s.id AND y.method <> 'balance'), 0) - coalesce(v_out, 0),
      -- r1 P2-2 (impl review r1 P2-1): the excl.-VAT value less the cancelled share; an auto-opened shift (opened by the payment of an
      -- invoice issued just before) also counts the invoices it took payment for, issued after that cashier's previous close.
      'sales', coalesce((SELECT sum(CASE WHEN l.cancelled_amount = 0 THEN l.vat_base
                                         ELSE (public.tax_vat_split(l.line_total - l.cancelled_amount, l.tax_category, i.is_pkp_at_issue)).base END)
                           FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
                          WHERE i.tenant_id = s.tenant_id AND i.branch_id = s.branch_id AND i.issued_by = s.cashier_id AND i.state = 'issued'
                            AND i.issued_at <= v_until
                            AND (i.issued_at >= s.opened_at
                                 OR s.auto_opened
                                    AND EXISTS (SELECT 1 FROM public.payments y WHERE y.tenant_id = i.tenant_id AND y.shift_id = s.id AND y.invoice_id = i.id)
                                    AND i.issued_at > coalesce((SELECT max(ps.closed_at) FROM public.cash_shifts ps
                                                                 WHERE ps.tenant_id = s.tenant_id AND ps.branch_id = s.branch_id AND ps.cashier_id = s.cashier_id
                                                                   AND ps.id <> s.id AND ps.closed_at <= s.opened_at), '-infinity'::timestamptz))), 0)) END,
    'open_tagihan', (SELECT jsonb_build_object('count', count(*), 'total', coalesce(sum(public.kasir_outstanding(i.tenant_id, i.id)), 0))
                       FROM public.invoices i WHERE i.tenant_id = s.tenant_id AND i.branch_id = s.branch_id AND i.state = 'issued'
                        AND public.kasir_outstanding(i.tenant_id, i.id) > 0));
END
$function$;--> statement-breakpoint
-- 0353 and whose float was added after the shift opened; late_after: it was chosen then, not divided late. undivided: the drawer this shift goes on with whose money
-- is not divided yet, so this count would show it as a difference; blocked: why the reader cannot divide it now
CREATE OR REPLACE FUNCTION public.cash_shift_cash(p_shift uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  a record := public.kasir_reader(NULL);
  s public.cash_shifts;
  c public.cash_shift_counts;
  f public.cash_shift_handovers;
  v_added bigint;
  v_since timestamptz;
  v_can boolean;
BEGIN
  SELECT * INTO s FROM public.cash_shifts x WHERE x.tenant_id = a.tenant_id AND x.id = p_shift AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) AND (a.role <> 'fo_cashier' OR x.cashier_id = a.staff_id);
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: shift not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO c FROM public.cash_shift_counts x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id ORDER BY x.seq DESC LIMIT 1;
  SELECT * INTO f FROM public.cash_shift_handovers x WHERE x.tenant_id = s.tenant_id AND x.id = s.float_from;
  v_since := public.cash_drawer_since(s.tenant_id, s.branch_id, s.cashier_id, s.opened_at);
  v_added := CASE WHEN f.id IS NOT NULL THEN public.cash_drawer_fills(s.tenant_id, s.branch_id, s.cashier_id, v_since, s.opened_at) ELSE 0 END;
  v_can := s.state IN ('closed','pending_approval') AND (public.tax_local_date(s.tenant_id, s.closed_at, s.branch_id) >= public.ledger_rule_since('cash_drawer')) IS TRUE AND (s.cashier_id = a.staff_id AND a.role NOT IN ('finance','auditor') OR a.role IN ('manager','owner'))
           AND NOT EXISTS (SELECT 1 FROM public.cash_shift_handovers x WHERE x.tenant_id = s.tenant_id AND x.shift_id = s.id);
  RETURN jsonb_build_object('counted', CASE WHEN s.state IN ('closed','pending_approval') THEN c.counted_cash END, 'can_hand_over', v_can,
    'needs_second', coalesce(v_can AND greatest(abs(c.counted_cash - c.expected_cash), coalesce((SELECT ap.amount_rupiah FROM public.approvals ap WHERE ap.tenant_id = c.tenant_id AND ap.id = c.approval_id), 0)) > c.threshold, false), 'counted_by_me', coalesce(c.counted_by = a.staff_id, false),
    'explain_only', public.cash_shift_explain_only(s.tenant_id, s.id),
    'handover', (SELECT jsonb_build_object('float_left', h.float_left, 'to_bank', h.to_bank, 'to_petty', h.to_petty, 'note', CASE WHEN a.role = 'auditor' THEN NULL ELSE h.note END, 'handed_at', h.handed_at,
                          'handed_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = h.tenant_id AND st.id = h.handed_by),
                          'received_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = h.tenant_id AND st.id = h.received_by))
                   FROM public.cash_shift_handovers h WHERE h.tenant_id = s.tenant_id AND h.shift_id = s.id),
    'float', CASE WHEN f.id IS NOT NULL THEN jsonb_build_object('left', f.float_left, 'added', v_added, 'opening', s.opening_float, 'difference', s.opening_float - f.float_left - v_added,
                          'from_shift', CASE WHEN public.cash_shift_readable(s.tenant_id, s.branch_id, (SELECT x.cashier_id FROM public.cash_shifts x WHERE x.tenant_id = s.tenant_id AND x.id = f.shift_id)) THEN f.shift_id END,
                          'from_cashier', (SELECT st.display_name FROM public.cash_shifts x JOIN public.staff st ON st.tenant_id = x.tenant_id AND st.id = x.cashier_id WHERE x.tenant_id = s.tenant_id AND x.id = f.shift_id)) END,
    'filled', public.cash_drawer_fills(s.tenant_id, s.branch_id, s.cashier_id, CASE WHEN s.auto_opened AND f.id IS NULL THEN v_since ELSE s.opened_at END, coalesce(s.closed_at, 'infinity')),
    'late_float', coalesce((SELECT sum(q.left_amount) FROM public.cash_floats_of(s.tenant_id, s.id) q WHERE q.late AND q.handover_id IS NOT NULL), 0),
    'late_from', (SELECT string_agg(DISTINCT st.display_name, ', ') FROM public.cash_floats_of(s.tenant_id, s.id) q JOIN public.staff st ON st.tenant_id = s.tenant_id AND st.id = q.from_staff WHERE q.late AND q.handover_id IS NOT NULL AND q.left_amount > 0),
    'late_after', EXISTS (SELECT 1 FROM public.cash_floats_of(s.tenant_id, s.id) q JOIN public.cash_shift_handovers h ON h.tenant_id = s.tenant_id AND h.id = q.handover_id WHERE q.late AND q.left_amount > 0 AND h.into_shift_id IS NULL),
    'undivided', CASE WHEN s.state IN ('open','recount') THEN (
      SELECT jsonb_build_object('shift', x.id, 'counted', l.counted_cash, 'blocked', CASE
               WHEN NOT (x.cashier_id = a.staff_id AND a.role NOT IN ('finance','auditor') OR a.role IN ('manager','owner')) THEN 'role'
               WHEN x.state = 'recount' THEN 'recount'
               WHEN l.counted_by = a.staff_id AND greatest(abs(l.counted_cash - l.expected_cash), coalesce((SELECT ap.amount_rupiah FROM public.approvals ap WHERE ap.tenant_id = l.tenant_id AND ap.id = l.approval_id), 0)) > l.threshold THEN 'second' END)
        FROM public.cash_float_links k JOIN public.cash_shifts x ON x.tenant_id = k.tenant_id AND x.id = k.from_shift_id
        JOIN LATERAL (SELECT q.* FROM public.cash_shift_counts q WHERE q.tenant_id = x.tenant_id AND q.shift_id = x.id ORDER BY q.seq DESC LIMIT 1) l ON true
       WHERE k.tenant_id = s.tenant_id AND k.shift_id = s.id AND public.cash_drawer_brings(x.tenant_id, x.id)
         AND NOT EXISTS (SELECT 1 FROM public.cash_shift_handovers h WHERE h.tenant_id = x.tenant_id AND h.shift_id = x.id)) END,
    'receivers', CASE WHEN v_can THEN (SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY r.name, r.id) FROM public.cash_receivers(s.tenant_id, s.branch_id) r) ELSE '[]'::jsonb END,
    'dp_tomorrow', CASE WHEN s.state = 'closed' THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(jsonb_build_object('patient', public.kasir_patient_json(d.tenant_id, d.patient_id, a.role = 'auditor'), 'starts_at', ap.starts_at, 'amount', d.amount) ORDER BY ap.starts_at, d.id)
        FROM public.booking_deposits d JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
       WHERE d.tenant_id = s.tenant_id AND d.branch_id = s.branch_id AND d.state = 'held' AND ap.state IN ('booked','confirmed','no_show') AND ap.starts_at < clock_timestamp()
         AND ap.starts_at > clock_timestamp() - interval '2 days'
         AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = ap.tenant_id AND v.appointment_id = ap.id)), '[]'::jsonb) END);
END
$function$;
