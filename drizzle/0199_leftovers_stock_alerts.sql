-- PLAN rank 25 and 26 (HYG-AUDIT, lane materials-alerts).
--   1. Leftover room materials: readers for the room (material_leftover_list, material_leftover_get) and the pharmacist's waiting list
--      (material_return_list) over the ledger of 0079. The commands stay material_return_propose / material_waste / material_return_decide.
--   2. An opened vial cannot return to stock: the guard of material_returns also refuses `usable` for the condition "opened" and for a part
--      of a vial. 0079 only compared with the open vial of the room depot, so a part of a vial the pharmacy had opened came back as sealed.
--      What the room holds is checked when it is recorded: "unopened" is whole, sealed vials per batch, one return per batch
--      (material_return_split), and nothing is recorded that already left the room another way (material_room_left).
--   3. Stock alerts: stock_alerts + stock_alert_scan_tenant. Thresholds are the existing settings only: SET-26 (stock_levels.min_qty),
--      SET-27 kedaluwarsa (days, per branch) and the use-by of an opened vial (stock_items.opened_use_hours -> opened_vials.use_by).
--   4. Readers of the alerts (stock_alert_list) and of value and expiry over the branches (stock_branch_overview, DEC-073 roles).
-- Expand-only: one new table, guard triggers on material_return_lines, material_waste_lines and stock_disposals; material_returns_guard is the
-- only function re-created (from 0079, its newest definition).
CREATE TABLE "stock_alerts" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"item_id" uuid NOT NULL,
	"batch_id" uuid,
	"vial_id" uuid,
	"threshold_qty" numeric,
	"threshold_days" integer,
	"alerted_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "stock_alerts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "stock_alerts_kind_check" CHECK (case "stock_alerts"."kind"
        when 'low' then "stock_alerts"."threshold_qty" is not null and num_nonnulls("stock_alerts"."batch_id", "stock_alerts"."vial_id", "stock_alerts"."threshold_days") = 0
        when 'near_expiry' then num_nonnulls("stock_alerts"."batch_id", "stock_alerts"."threshold_days") = 2 and num_nonnulls("stock_alerts"."vial_id", "stock_alerts"."threshold_qty", "stock_alerts"."resolved_at") = 0
        when 'vial_lapsed' then num_nonnulls("stock_alerts"."batch_id", "stock_alerts"."vial_id") = 2 and num_nonnulls("stock_alerts"."threshold_qty", "stock_alerts"."threshold_days", "stock_alerts"."resolved_at") = 0
        else false end)
);
--> statement-breakpoint
ALTER TABLE "stock_alerts" ADD CONSTRAINT "stock_alerts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_alerts" ADD CONSTRAINT "stock_alerts_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_alerts" ADD CONSTRAINT "stock_alerts_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."stock_items"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_alerts" ADD CONSTRAINT "stock_alerts_batch_fk" FOREIGN KEY ("tenant_id","branch_id","item_id","batch_id") REFERENCES "public"."stock_batches"("tenant_id","branch_id","item_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_alerts" ADD CONSTRAINT "stock_alerts_vial_fk" FOREIGN KEY ("tenant_id","vial_id") REFERENCES "public"."opened_vials"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_alerts_low_open" ON "stock_alerts" USING btree ("tenant_id","branch_id","item_id") WHERE kind = 'low' and resolved_at is null;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_alerts_batch_once" ON "stock_alerts" USING btree ("tenant_id","batch_id","threshold_days") WHERE kind = 'near_expiry';--> statement-breakpoint
CREATE UNIQUE INDEX "stock_alerts_vial_once" ON "stock_alerts" USING btree ("tenant_id","vial_id") WHERE kind = 'vial_lapsed';--> statement-breakpoint

-- No grant and no policy (like logbook_due_alerts, 0085): the staff read the alerts through stock_alert_list. Support never reads it.
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.stock_alerts', 'tenant-shared', 'inventory', '{}', 'stock_alert_scan_tenant (src/modules/inventory/alerts)', 'the branch of the stock');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_alerts', 'never');--> statement-breakpoint
ALTER TABLE public.stock_alerts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER stock_alerts_no_truncate BEFORE TRUNCATE ON public.stock_alerts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_alerts ENABLE ALWAYS TRIGGER stock_alerts_no_truncate;--> statement-breakpoint

-- An alert is written once; only an open "low" alert is closed, once, when the stock is back above the minimum.
CREATE FUNCTION public.stock_alerts_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'stock alerts are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.resolved_at IS NOT NULL THEN
    RAISE EXCEPTION 'a stock alert opens unresolved' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND (OLD.resolved_at IS NOT NULL OR NEW.resolved_at IS NULL
       OR to_jsonb(NEW) - 'resolved_at' IS DISTINCT FROM to_jsonb(OLD) - 'resolved_at') THEN
    RAISE EXCEPTION 'a stock alert is only resolved, once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_alerts_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER stock_alerts_guard BEFORE INSERT OR UPDATE OR DELETE ON public.stock_alerts FOR EACH ROW EXECUTE FUNCTION public.stock_alerts_guard();--> statement-breakpoint
ALTER TABLE public.stock_alerts ENABLE ALWAYS TRIGGER stock_alerts_guard;--> statement-breakpoint

INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('stock_low', 'Stok di bawah minimum', '{pharmacist,manager,purchasing}', '{stock_alert}', false),
  ('stock_near_expiry', 'Batch stok mendekati atau lewat kedaluwarsa', '{pharmacist,manager}', '{stock_alert}', false),
  ('stock_vial_lapsed', 'Vial terbuka lewat batas pakai', '{pharmacist}', '{stock_alert}', false);--> statement-breakpoint

-- ── An opened vial cannot return to stock ───────────────────────────────────────────────────────────────────────
-- material_returns_guard: the body of 0079 plus the last check. A return decided `usable` was not opened, and of an item that comes in
-- vials it holds whole vials only. The pharmacist discards the rest (`waste`).
CREATE OR REPLACE FUNCTION public.material_returns_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'material returns are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'pending' THEN
      RAISE EXCEPTION 'a return opens pending' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.request_id, NEW.condition, NEW.command_key, NEW.proposed_by, NEW.proposed_as, NEW.proposed_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.request_id, OLD.condition, OLD.command_key, OLD.proposed_by, OLD.proposed_as, OLD.proposed_at)
     OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RAISE EXCEPTION 'a return is decided once' USING ERRCODE = '42501';
  END IF;
  IF NEW.state = 'usable' THEN
    IF NEW.condition = 'opened' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: opened material does not return to stock' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM public.material_return_lines l JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
                WHERE l.tenant_id = NEW.tenant_id AND l.return_id = NEW.id AND i.vial_size > 0 AND l.quantity % i.vial_size <> 0) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: a part of a vial does not return to stock' USING ERRCODE = '22023';
    END IF;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_returns_guard() FROM PUBLIC;--> statement-breakpoint

-- ── Leftover room materials ─────────────────────────────────────────────────────────────────────────────────────
-- The room's leftovers may be handled: the use was recorded with the treatment result, or the visit is closed. Before that the material is
-- still for the treatment (a return on a bulk line would make the treatment result fail, 0079 material_consume).
CREATE FUNCTION public.material_leftover_ready(r public.material_requests) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT r.state IN ('issued','reconciled') AND (
    EXISTS (SELECT 1 FROM public.material_consumptions c WHERE c.tenant_id = r.tenant_id AND c.request_id = r.id)
    OR EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = r.tenant_id AND v.id = r.visit_id AND v.closed_at IS NOT NULL))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_leftover_ready(public.material_requests) FROM PUBLIC;--> statement-breakpoint

-- What the issued requests of a branch still claim from their room, per line and batch: `free` of the ledger, and the part of it that is `gone`.
-- The ledger knows only its own commands; stock also leaves a room by Buang Sisa Vial and Pemusnahan (0147, 0165), a count or a transfer. Gone
-- is what the requests claim beyond what the room holds, and at least the vial remainders disposed of there; a vial waiting for its disposal
-- counts as gone, because it is already being handled. It falls on a part of a vial first, then on the oldest leftover. A bulk line that was
-- used claims nothing (it belongs to the room counts, 0079). p_depot and p_batch narrow it (null: all).
-- lazy: stock in the room that no request claims hides a count or a transfer; a movement that names its request would show it.
CREATE FUNCTION public.material_room_left(p_tenant uuid, p_branch uuid, p_depot uuid, p_batch uuid)
RETURNS TABLE (request_id uuid, request_line_id uuid, batch_id uuid, free numeric, gone numeric)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH c AS (
    SELECT r.id AS request_id, r.room_depot_id AS depot_id, g.request_line_id, g.batch_id, g.free, g.pending, s.issued_at,
           public.material_leftover_ready(r) AS ready, coalesce(i.vial_size > 0 AND g.free % i.vial_size <> 0, false) AS part
      FROM public.material_requests r
      JOIN public.material_issues s ON s.tenant_id = r.tenant_id AND s.request_id = r.id
      CROSS JOIN LATERAL public.material_batch_ledger(r.tenant_id, r.id) g
      JOIN public.material_request_lines l ON l.tenant_id = r.tenant_id AND l.id = g.request_line_id
      JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
     WHERE r.tenant_id = p_tenant AND r.branch_id = p_branch AND r.state = 'issued' AND (p_depot IS NULL OR r.room_depot_id = p_depot)
       AND (p_batch IS NULL OR g.batch_id = p_batch AND EXISTS (SELECT 1 FROM public.material_issue_lines x
                                                                 WHERE x.tenant_id = r.tenant_id AND x.request_id = r.id AND x.batch_id = p_batch))
       AND g.free + g.pending > 0
       AND NOT (l.material_class = 'bulk' AND EXISTS (SELECT 1 FROM public.material_consumption_lines y
                                                       WHERE y.tenant_id = l.tenant_id AND y.request_line_id = l.id AND y.quantity > 0))),
  k AS (SELECT c.depot_id, c.batch_id, sum(c.free + c.pending) AS claims, min(c.issued_at) AS since FROM c GROUP BY c.depot_id, c.batch_id),
  lost AS (
    SELECT k.depot_id, k.batch_id, k.claims + d.waiting - coalesce(h.quantity, 0) AS gap, d.waiting + d.posted AS vials
      FROM k LEFT JOIN public.batch_holdings h ON h.tenant_id = p_tenant AND h.depot_id = k.depot_id AND h.batch_id = k.batch_id
      CROSS JOIN LATERAL (
        SELECT coalesce(sum(x.quantity) FILTER (WHERE x.state = 'pending_approval'), 0) AS waiting, coalesce(sum(x.quantity) FILTER (WHERE x.state = 'posted'), 0) AS posted
          FROM public.stock_disposals x JOIN public.opened_vials v ON v.tenant_id = x.tenant_id AND v.id = x.vial_id
         WHERE x.tenant_id = p_tenant AND x.depot_id = k.depot_id AND x.batch_id = k.batch_id
           AND (x.state = 'posted' AND x.closed_at >= k.since OR x.state = 'pending_approval' AND v.state = 'open' AND v.remaining >= x.quantity)) d)
  SELECT o.request_id, o.request_line_id, o.batch_id, o.free,
         least(o.free, greatest(CASE WHEN o.part THEN greatest(o.gap, o.vials) ELSE o.gap END - o.before, 0))
    FROM (SELECT c.*, lost.gap, lost.vials,
                 coalesce(sum(c.free) OVER (PARTITION BY c.depot_id, c.batch_id ORDER BY c.part DESC, c.ready DESC, c.issued_at, c.request_line_id
                                            ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before
            FROM c JOIN lost ON lost.depot_id = c.depot_id AND lost.batch_id = c.batch_id) o
   WHERE o.free > 0
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_room_left(uuid, uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- A return or a discard takes only what is still in the room, and "unopened" means whole, sealed vials of the batch: told when it is recorded,
-- because a return cannot be withdrawn. material_return_decide and material_returns_guard check it again when it goes back to stock.
CREATE FUNCTION public.material_leftover_lines_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r public.material_requests;
  g record;
  v_size numeric := (SELECT i.vial_size FROM public.stock_items i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.item_id);
BEGIN
  SELECT * INTO r FROM public.material_requests x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.request_id;
  SELECT * INTO g FROM public.material_room_left(NEW.tenant_id, NEW.branch_id, r.room_depot_id, NEW.batch_id) x WHERE x.request_line_id = NEW.request_line_id;
  IF g.gone > 0 AND NEW.quantity > g.free - g.gone THEN
    IF EXISTS (SELECT 1 FROM public.stock_disposals x WHERE x.tenant_id = NEW.tenant_id AND x.depot_id = r.room_depot_id AND x.batch_id = NEW.batch_id AND x.state = 'pending_approval') THEN
      RAISE EXCEPTION 'ERR_STOCK_UNFIT: vial_disposal_pending' USING ERRCODE = 'P0422';
    END IF;
    RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: gone' USING ERRCODE = 'P0422';
  END IF;
  IF TG_TABLE_NAME = 'material_return_lines' AND v_size > 0 THEN
    IF EXISTS (SELECT 1 FROM public.material_returns m WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.return_id AND m.condition = 'unopened') THEN
      IF NEW.quantity % v_size <> 0 THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: part_vial' USING ERRCODE = '22023';
      END IF;
      IF NEW.quantity > coalesce((SELECT h.quantity FROM public.batch_holdings h WHERE h.tenant_id = NEW.tenant_id AND h.depot_id = r.room_depot_id AND h.batch_id = NEW.batch_id), 0)
           - coalesce((SELECT v.remaining FROM public.opened_vials v
                        WHERE v.tenant_id = NEW.tenant_id AND v.depot_id = r.room_depot_id AND v.batch_id = NEW.batch_id AND v.state = 'open'), 0)
           - coalesce((SELECT sum(x.quantity) FROM public.material_return_lines x
                         JOIN public.material_returns m ON m.tenant_id = x.tenant_id AND m.id = x.return_id AND m.state = 'pending' AND m.condition = 'unopened'
                         JOIN public.material_requests q ON q.tenant_id = x.tenant_id AND q.id = x.request_id AND q.room_depot_id = r.room_depot_id
                        WHERE x.tenant_id = NEW.tenant_id AND x.batch_id = NEW.batch_id), 0) THEN
        RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: not_sealed' USING ERRCODE = 'P0422';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_leftover_lines_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER material_return_lines_leftover BEFORE INSERT ON public.material_return_lines FOR EACH ROW EXECUTE FUNCTION public.material_leftover_lines_guard();--> statement-breakpoint
ALTER TABLE public.material_return_lines ENABLE ALWAYS TRIGGER material_return_lines_leftover;--> statement-breakpoint
CREATE TRIGGER material_waste_lines_leftover BEFORE INSERT ON public.material_waste_lines FOR EACH ROW EXECUTE FUNCTION public.material_leftover_lines_guard();--> statement-breakpoint
ALTER TABLE public.material_waste_lines ENABLE ALWAYS TRIGGER material_waste_lines_leftover;--> statement-breakpoint

-- The other way round: stock the room already handed back waits for the pharmacist's decision, which discards it. Disposing of it as well would
-- take it out twice, so the decision comes first (a vial: an opened or damaged return of its batch from that room; a batch: any return of it).
CREATE FUNCTION public.stock_disposals_return_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.material_return_lines l
               JOIN public.material_returns m ON m.tenant_id = l.tenant_id AND m.id = l.return_id AND m.state = 'pending'
               JOIN public.material_requests r ON r.tenant_id = l.tenant_id AND r.id = l.request_id
              WHERE l.tenant_id = NEW.tenant_id AND l.batch_id = NEW.batch_id
                AND (NEW.vial_id IS NULL OR r.room_depot_id = NEW.depot_id AND m.condition <> 'unopened')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a return of this batch waits for a decision' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_disposals_return_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER stock_disposals_return_guard BEFORE INSERT ON public.stock_disposals FOR EACH ROW EXECUTE FUNCTION public.stock_disposals_return_guard();--> statement-breakpoint
ALTER TABLE public.stock_disposals ENABLE ALWAYS TRIGGER stock_disposals_return_guard;--> statement-breakpoint

-- The room's return form: one return per material and batch, so the pharmacist decides each on its own (a recalled batch does not take the rest
-- of the form with it). Without a named batch the batches go by expiry; "unopened" of an item in vials takes whole vials only. All or none.
-- p: as material_return_propose, which writes each return. Returns the ids.
CREATE FUNCTION public.material_return_split(p_key text, p_request uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_actor(ARRAY['doctor','nurse','therapist']);
  r public.material_requests := public.material_request_locked(a.tenant_id, a.branch_id, p_request);
  v_l record;
  v_b record;
  v_size numeric;
  v_open numeric;
  v_take numeric;
  v_ids jsonb := '[]'::jsonb;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: return' USING ERRCODE = '22023';
  END IF;
  IF r.state <> 'issued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: request %', r.state USING ERRCODE = '55000';
  END IF;
  FOR v_l IN SELECT * FROM public.material_lines_checked(a.tenant_id, r.id, p -> 'lines', false) LOOP
    PERFORM public.material_assert_open_line(a.tenant_id, v_l.request_line_id, v_l.material_class);
    v_size := (SELECT i.vial_size FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id = v_l.item_id AND i.vial_size > 0 AND p ->> 'condition' = 'unopened');
    IF v_l.quantity % v_size <> 0 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: part_vial' USING ERRCODE = '22023';
    END IF;
    v_open := v_l.quantity;
    FOR v_b IN SELECT g.batch_id, g.free - coalesce(x.gone, 0) AS here, coalesce(x.gone, 0) AS gone
                 FROM public.material_batch_ledger(a.tenant_id, r.id) g
                 LEFT JOIN public.material_room_left(a.tenant_id, r.branch_id, r.room_depot_id, NULL) x ON x.request_line_id = g.request_line_id AND x.batch_id = g.batch_id
                WHERE g.request_line_id = v_l.request_line_id AND (v_l.batch_id IS NULL OR g.batch_id = v_l.batch_id)
                ORDER BY g.expiry, g.received_at, g.batch_id LOOP
      v_take := least(v_open, CASE WHEN v_size IS NULL THEN v_b.here ELSE floor(v_b.here / v_size) * v_size END);
      IF v_l.batch_id IS NOT NULL AND v_b.gone > 0 THEN
        v_take := v_open; -- the guard of the lines names why it is not there
      END IF;
      CONTINUE WHEN v_take <= 0;
      v_open := v_open - v_take;
      v_ids := v_ids || to_jsonb(public.material_return_propose(p_key || ':' || (jsonb_array_length(v_ids) + 1), r.id, jsonb_build_object('condition', p ->> 'condition',
                 'lines', jsonb_build_array(jsonb_build_object('item_id', v_l.item_id, 'quantity', v_take, 'batch_id', v_b.batch_id)))));
    END LOOP;
    IF v_open > 0 THEN
      RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: %', CASE WHEN v_size IS NULL THEN 'more than was issued and is still open on the line' ELSE 'not_sealed' END USING ERRCODE = 'P0422';
    END IF;
  END LOOP;
  RETURN v_ids;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_return_split(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.material_return_split(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- The request of 0079 with the patient's name and MRN, whether its leftovers may be handled, what is left in the room and what is gone from it
-- (p_room: [{line, batch, left, gone}]), the vial size per item, and the lines of every return and every discard. No clinical content.
CREATE FUNCTION public.material_leftover_json(r public.material_requests, p_room jsonb) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.material_request_json(r) || jsonb_build_object(
    'patient_name', p.full_name, 'patient_mrn', p.mrn, 'visit_closed', v.closed_at IS NOT NULL, 'ready', public.material_leftover_ready(r),
    'room', coalesce(p_room, '[]'::jsonb),
    'vial_sizes', coalesce((SELECT jsonb_object_agg(i.id, i.vial_size) FROM public.stock_items i
                             WHERE i.tenant_id = r.tenant_id AND i.vial_size IS NOT NULL
                               AND i.id IN (SELECT l.item_id FROM public.material_request_lines l WHERE l.tenant_id = r.tenant_id AND l.request_id = r.id)), '{}'::jsonb),
    'moves', coalesce((
      SELECT jsonb_agg(m.j ORDER BY m.at, m.id) FROM (
        SELECT x.id, x.proposed_at AS at, jsonb_build_object('id', x.id, 'kind', 'return', 'at', x.proposed_at, 'state', x.state, 'condition', x.condition, 'reason', NULL,
                 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.proposed_by),
                 'lines', (SELECT jsonb_agg(jsonb_build_object('item_id', l.item_id, 'batch_no', b.batch_no, 'quantity', l.quantity) ORDER BY b.batch_no, l.id)
                             FROM public.material_return_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
                            WHERE l.tenant_id = x.tenant_id AND l.return_id = x.id)) AS j
          FROM public.material_returns x WHERE x.tenant_id = r.tenant_id AND x.request_id = r.id
        UNION ALL
        SELECT x.id, x.wasted_at, jsonb_build_object('id', x.id, 'kind', 'waste', 'at', x.wasted_at, 'state', 'waste', 'condition', NULL, 'reason', x.reason,
                 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.wasted_by),
                 'lines', (SELECT jsonb_agg(jsonb_build_object('item_id', l.item_id, 'batch_no', b.batch_no, 'quantity', l.quantity) ORDER BY b.batch_no, l.id)
                             FROM public.material_waste_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
                            WHERE l.tenant_id = x.tenant_id AND l.waste_id = x.id))
          FROM public.material_wastes x WHERE x.tenant_id = r.tenant_id AND x.request_id = r.id) m), '[]'::jsonb))
    FROM public.visits v JOIN public.patients p ON p.tenant_id = v.tenant_id AND p.id = public.patient_canonical(v.tenant_id, v.patient_id)
   WHERE v.tenant_id = r.tenant_id AND v.id = r.visit_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_leftover_json(public.material_requests, jsonb) FROM PUBLIC;--> statement-breakpoint

-- Sisa Bahan: the issued requests of the active branch whose leftovers wait for the room (something is left) or for the pharmacist (a return
-- is pending), oldest first. `total` counts all of them; the list stops at 100.
CREATE FUNCTION public.material_leftover_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_reader();
BEGIN
  IF a.role NOT IN ('doctor','nurse','therapist') OR NOT public.material_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the leftovers' USING ERRCODE = '42501';
  END IF;
  RETURN (
    WITH w AS MATERIALIZED (
      SELECT x.request_id, bool_or(x.free > x.gone) AS any_left, jsonb_agg(jsonb_build_object('line', x.request_line_id, 'batch', x.batch_id, 'left', x.free - x.gone, 'gone', x.gone)) AS room
        FROM public.material_room_left(a.tenant_id, a.branch_id, NULL, NULL) x GROUP BY x.request_id),
    q AS (
      SELECT r AS req, w.room, r.requested_at, r.id, row_number() OVER (ORDER BY r.requested_at, r.id) AS nr
        FROM public.material_requests r LEFT JOIN w ON w.request_id = r.id
       WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND r.state = 'issued' AND public.material_leftover_ready(r)
         AND (coalesce(w.any_left, false)
              OR EXISTS (SELECT 1 FROM public.material_returns m WHERE m.tenant_id = r.tenant_id AND m.request_id = r.id AND m.state = 'pending')))
    SELECT jsonb_build_object('total', (SELECT count(*) FROM q),
             'requests', coalesce((SELECT jsonb_agg(public.material_leftover_json(q.req, q.room) ORDER BY q.nr) FROM q WHERE q.nr <= 100), '[]'::jsonb)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_leftover_list() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.material_leftover_list() TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.material_leftover_get(p_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_reader();
  r public.material_requests;
BEGIN
  IF a.role NOT IN ('doctor','nurse','therapist') OR NOT public.material_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the leftovers' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM public.material_requests x WHERE x.tenant_id = a.tenant_id AND x.id = p_request;
  IF NOT FOUND OR r.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: request not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN public.material_leftover_json(r, (SELECT jsonb_agg(jsonb_build_object('line', x.request_line_id, 'batch', x.batch_id, 'left', x.free - x.gone, 'gone', x.gone))
                                             FROM public.material_room_left(r.tenant_id, r.branch_id, r.room_depot_id, NULL) x WHERE x.request_id = r.id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_leftover_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.material_leftover_get(uuid) TO clinic_app;--> statement-breakpoint

-- Pengembalian Bahan: the returns waiting for the pharmacist at the active branch, oldest first, each with why it cannot go back to stock
-- (`blocked`, null when it can: the checks of material_return_decide and material_returns_guard).
CREATE FUNCTION public.material_return_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_reader();
BEGIN
  IF a.role <> 'pharmacist' OR NOT public.material_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the returns' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'depots', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) ORDER BY d.is_default DESC, d.name, d.id)
                          FROM public.depots d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.active AND d.kind <> 'ruang'), '[]'::jsonb),
    'returns', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', m.id, 'request_id', m.request_id, 'condition', m.condition, 'proposed_at', m.proposed_at,
               'proposed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = m.tenant_id AND s.id = m.proposed_by),
               'room', d.name, 'lines', l.j,
               'blocked', CASE WHEN m.condition IN ('damaged','opened') THEN m.condition ELSE l.blocked END) ORDER BY m.proposed_at, m.id)
        FROM public.material_returns m
        JOIN public.material_requests r ON r.tenant_id = m.tenant_id AND r.id = m.request_id
        JOIN public.depots d ON d.tenant_id = r.tenant_id AND d.id = r.room_depot_id
        CROSS JOIN LATERAL (
          SELECT jsonb_agg(jsonb_build_object('item_id', x.item_id, 'name', x.name, 'unit', x.unit, 'batch_no', x.batch_no, 'expiry', x.expiry, 'quantity', x.quantity)
                           ORDER BY x.name, x.expiry, x.batch_no) AS j, min(x.blocked) AS blocked
            FROM (
              SELECT rl.item_id, lb.name, i.unit, b.batch_no, b.expiry, rl.quantity,
                     coalesce(public.stock_unfit_reason(b),
                              CASE WHEN i.vial_size > 0 AND rl.quantity % i.vial_size <> 0 THEN 'part_vial'
                                   WHEN coalesce((SELECT h.quantity FROM public.batch_holdings h WHERE h.tenant_id = b.tenant_id AND h.depot_id = r.room_depot_id AND h.batch_id = b.id), 0)
                                        - coalesce((SELECT o.remaining FROM public.opened_vials o
                                                     WHERE o.tenant_id = b.tenant_id AND o.depot_id = r.room_depot_id AND o.batch_id = b.id AND o.state = 'open'), 0) < rl.quantity
                                   THEN 'not_sealed' END) AS blocked
                FROM public.material_return_lines rl
                JOIN public.stock_batches b ON b.tenant_id = rl.tenant_id AND b.id = rl.batch_id
                JOIN public.stock_items i ON i.tenant_id = rl.tenant_id AND i.id = rl.item_id
                CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
               WHERE rl.tenant_id = m.tenant_id AND rl.return_id = m.id) x) l
       WHERE m.tenant_id = a.tenant_id AND m.branch_id = a.branch_id AND m.state = 'pending'), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_return_list() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.material_return_list() TO clinic_app;--> statement-breakpoint

-- ── Stock alerts ────────────────────────────────────────────────────────────────────────────────────────────────
-- SET-27 kedaluwarsa of a branch (its own version, else the clinic's, else the default) for a named tenant: setting_value_at reads the bound
-- tenant, which a worker does not have (like reminder_setting, 0110).
CREATE FUNCTION public.stock_expiry_days(p_tenant uuid, p_branch uuid, p_at timestamptz) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((coalesce(
    (SELECT v.value FROM public.setting_versions v
      WHERE v.tenant_id = p_tenant AND v.key = 'SET-27' AND v.state = 'active' AND v.branch_id = p_branch AND v.effective_from <= p_at
      ORDER BY v.effective_from DESC, v.id DESC LIMIT 1),
    public.followup_setting(p_tenant, 'SET-27', p_at)) ->> 'kedaluwarsa')::integer, 30)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_expiry_days(uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint

-- The three conditions, live, one row each. The definitions of K18 (0186) and of the batch watch (0077): below the minimum = the fit quantity
-- of an active item under stock_levels.min_qty (an inactive item cannot be received again); near expiry = an active batch with stock whose
-- expiry is within SET-27 days (or past); an opened vial past its use-by (a disposal waiting for approval is already being handled).
CREATE FUNCTION public.stock_alert_facts(p_tenant uuid, p_at timestamptz)
RETURNS TABLE (kind text, branch_id uuid, item_id uuid, batch_id uuid, vial_id uuid, threshold_qty numeric, threshold_days integer, quantity numeric)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'low', l.branch_id, l.item_id, NULL::uuid, NULL::uuid, l.min_qty, NULL::integer, f.fit
    FROM public.stock_levels l JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id AND i.active
    CROSS JOIN LATERAL (SELECT coalesce(sum(public.stock_fit_qty(b, p_at)), 0) AS fit FROM public.stock_batches b
                         WHERE b.tenant_id = l.tenant_id AND b.branch_id = l.branch_id AND b.item_id = l.item_id) f
   WHERE l.tenant_id = p_tenant AND l.min_qty IS NOT NULL AND f.fit < l.min_qty
  UNION ALL
  SELECT 'near_expiry', b.branch_id, b.item_id, b.id, NULL, NULL, d.days, b.quantity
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

-- The clinics of the scan (unbound worker connection only), the lifecycle states of the other daily scans.
CREATE FUNCTION public.stock_alert_tenants() RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'stock_alert_tenants runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT r.id FROM public.tenants_registry r WHERE r.lifecycle_state IN ('onboarding','live','suspended') ORDER BY r.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_alert_tenants() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_alert_tenants() TO clinic_app;--> statement-breakpoint

-- One clinic per transaction (the caller loops). Once per item while it stays below the minimum (again after it recovered), once per batch and
-- threshold (a batch already told at the same or a shorter term is not told again when the setting grows), once per opened vial. Returns the
-- number of alerts raised. The staff_access lock makes two scans of one clinic wait for each other; the unique indexes hold the rule.
CREATE FUNCTION public.stock_alert_scan_tenant(p_tenant uuid, p_at timestamptz DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_at timestamptz;
  v_sent integer := 0;
  f record;
  v_id uuid;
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
  FOR f IN SELECT * FROM public.stock_alert_facts(p_tenant, v_at) x ORDER BY x.kind, x.branch_id, x.item_id, x.batch_id, x.vial_id LOOP
    CONTINUE WHEN f.kind = 'near_expiry' AND EXISTS (
      SELECT 1 FROM public.stock_alerts o WHERE o.tenant_id = p_tenant AND o.kind = 'near_expiry' AND o.batch_id = f.batch_id AND o.threshold_days <= f.threshold_days);
    v_id := NULL;
    INSERT INTO public.stock_alerts (tenant_id, branch_id, kind, item_id, batch_id, vial_id, threshold_qty, threshold_days, alerted_at)
    VALUES (p_tenant, f.branch_id, f.kind, f.item_id, f.batch_id, f.vial_id, f.threshold_qty, f.threshold_days, v_at)
    ON CONFLICT DO NOTHING RETURNING id INTO v_id;
    CONTINUE WHEN v_id IS NULL;
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
    SELECT p_tenant, t.key, r.role, f.branch_id, 'stock_alert', v_id
      FROM public.notification_types t CROSS JOIN LATERAL unnest(t.recipient_roles) AS r(role)
     WHERE t.key = CASE f.kind WHEN 'vial_lapsed' THEN 'stock_vial_lapsed' ELSE 'stock_' || f.kind END;
    v_sent := v_sent + 1;
  END LOOP;
  RETURN v_sent;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_alert_scan_tenant(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_alert_scan_tenant(uuid, timestamptz) TO clinic_app;--> statement-breakpoint

-- Peringatan Stok: what holds now (never a stale alert), with when the staff was told. A manager or pharmacist reads the active branch; the
-- clinic-wide stock roles one branch or all of them (p_branch null).
CREATE FUNCTION public.stock_alert_list(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_now timestamptz := clock_timestamp();
  v_branch uuid := CASE WHEN p_branch IS NULL AND a.role NOT IN ('manager','pharmacist') THEN NULL
                        ELSE public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch) END;
BEGIN
  IF v_branch IS NOT NULL AND NOT public.stock_readable(a.tenant_id, v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'branch_id', v_branch,
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'near_expiry_days', public.stock_expiry_days(a.tenant_id, b.id, v_now)) ORDER BY b.name, b.id)
                            FROM public.branches b WHERE b.tenant_id = a.tenant_id AND (v_branch IS NULL OR b.id = v_branch)), '[]'::jsonb),
    'alerts', coalesce((
      SELECT jsonb_agg(jsonb_build_object('kind', f.kind, 'branch_id', f.branch_id, 'item_id', f.item_id, 'name', lb.name, 'unit', i.unit, 'quantity', f.quantity,
               'min_qty', f.threshold_qty, 'batch_id', f.batch_id, 'batch_no', b.batch_no, 'expiry', b.expiry,
               'days_left', CASE WHEN f.kind = 'near_expiry' THEN b.expiry - public.stock_local_date(a.tenant_id, f.branch_id, v_now) END,
               'vial_id', f.vial_id, 'use_by', v.use_by, 'depot', d.name,
               'alerted_at', (SELECT max(x.alerted_at) FROM public.stock_alerts x
                               WHERE x.tenant_id = a.tenant_id AND x.kind = f.kind AND x.branch_id = f.branch_id AND x.item_id = f.item_id
                                 AND x.batch_id IS NOT DISTINCT FROM f.batch_id AND x.vial_id IS NOT DISTINCT FROM f.vial_id AND x.resolved_at IS NULL))
               ORDER BY b.expiry NULLS FIRST, lb.name, f.item_id, f.batch_id, f.vial_id)
        FROM public.stock_alert_facts(a.tenant_id, v_now) f
        JOIN public.stock_items i ON i.tenant_id = a.tenant_id AND i.id = f.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
        LEFT JOIN public.stock_batches b ON b.tenant_id = a.tenant_id AND b.id = f.batch_id
        LEFT JOIN public.opened_vials v ON v.tenant_id = a.tenant_id AND v.id = f.vial_id
        LEFT JOIN public.depots d ON d.tenant_id = a.tenant_id AND d.id = v.depot_id
       WHERE v_branch IS NULL OR f.branch_id = v_branch), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_alert_list(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_alert_list(uuid) TO clinic_app;--> statement-breakpoint

-- Nilai Stok: stock value and expiry per branch, and the clinic total (one GROUPING SETS over the same facts, so the total is not an adding up
-- of the rows shown). Value = stock_costs.value, the moving average the ledger uses (0080). A batch has no value of its own: its value is the
-- estimate of the disposal rules (0147), quantity x the item's last average unit cost; a batch of an item without a cost is counted, not
-- priced. Roles as stock_cost_list (DEC-073 (6)): the pharmacist reads no value; the manager only the active branch.
CREATE FUNCTION public.stock_branch_overview() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  v_now timestamptz := clock_timestamp();
  v_branch uuid;
BEGIN
  IF a.role NOT IN ('owner','admin_pusat','finance','purchasing','auditor','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read stock value' USING ERRCODE = '42501';
  END IF;
  IF a.role = 'manager' THEN
    SELECT c.branch_id INTO v_branch FROM public.stock_cost_reader(NULL) c;
  END IF;
  RETURN (
    WITH f AS (
      SELECT b.id AS branch_id, 0::numeric AS value, 0 AS unpriced_items, 0 AS low, 0 AS near_batches, 0::numeric AS near_value, 0 AS near_unpriced,
             0 AS expired_batches, 0::numeric AS expired_value, 0 AS expired_unpriced, 0 AS vials
        FROM public.branches b WHERE b.tenant_id = a.tenant_id
      UNION ALL
      SELECT c.branch_id, c.value, (c.uncosted_quantity > 0)::integer, 0, 0, 0, 0, 0, 0, 0, 0 FROM public.stock_costs c WHERE c.tenant_id = a.tenant_id
      UNION ALL
      SELECT x.branch_id, 0, 0, (x.kind = 'low')::integer, 0, 0, 0, 0, 0, 0, (x.kind = 'vial_lapsed')::integer
        FROM public.stock_alert_facts(a.tenant_id, v_now) x WHERE x.kind IN ('low','vial_lapsed')
      UNION ALL
      SELECT y.branch_id, 0, 0, 0, (NOT y.expired)::integer, CASE WHEN y.expired THEN 0 ELSE coalesce(y.val, 0) END, (NOT y.expired AND y.val IS NULL)::integer,
             y.expired::integer, CASE WHEN y.expired THEN coalesce(y.val, 0) ELSE 0 END, (y.expired AND y.val IS NULL)::integer, 0
        FROM (SELECT b.branch_id, b.expiry <= d.today AS expired,
                     (SELECT round(b.quantity * c.last_unit_cost) FROM public.stock_costs c
                       WHERE c.tenant_id = b.tenant_id AND c.branch_id = b.branch_id AND c.item_id = b.item_id) AS val
                FROM (SELECT br.id, public.stock_expiry_days(a.tenant_id, br.id, v_now) AS days, public.stock_local_date(a.tenant_id, br.id, v_now) AS today
                        FROM public.branches br WHERE br.tenant_id = a.tenant_id) d
                JOIN public.stock_batches b ON b.tenant_id = a.tenant_id AND b.branch_id = d.id
               WHERE b.quantity > 0 AND (b.expiry <= d.today OR b.state = 'active' AND b.expiry <= d.today + d.days)) y),
    g AS (
      SELECT f.branch_id, jsonb_build_object('value', coalesce(sum(f.value), 0)::bigint, 'unpriced_items', coalesce(sum(f.unpriced_items), 0), 'low', coalesce(sum(f.low), 0),
               'near_batches', coalesce(sum(f.near_batches), 0), 'near_value', coalesce(sum(f.near_value), 0)::bigint, 'near_unpriced', coalesce(sum(f.near_unpriced), 0),
               'expired_batches', coalesce(sum(f.expired_batches), 0), 'expired_value', coalesce(sum(f.expired_value), 0)::bigint, 'expired_unpriced', coalesce(sum(f.expired_unpriced), 0),
               'vials', coalesce(sum(f.vials), 0)) AS j
        FROM f WHERE v_branch IS NULL OR f.branch_id = v_branch
       GROUP BY GROUPING SETS ((f.branch_id), ()))
    SELECT jsonb_build_object('role', a.role, 'as_of', v_now, 'total', (SELECT g.j FROM g WHERE g.branch_id IS NULL),
             'branches', coalesce((SELECT jsonb_agg(g.j || jsonb_build_object('id', b.id, 'name', b.name, 'near_expiry_days', public.stock_expiry_days(a.tenant_id, b.id, v_now))
                                           ORDER BY b.name, b.id)
                            FROM g JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = g.branch_id), '[]'::jsonb)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_branch_overview() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_branch_overview() TO clinic_app;
