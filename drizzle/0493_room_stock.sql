-- 0493_room_stock: wgoods (GF-2). Stok Ruang: what lies in the treatment rooms, a refill without a patient, opening a pack, a count by the nurse, and ordinary goods used straight from the room.
CREATE TABLE public.room_levels (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL, tenant_id uuid NOT NULL CONSTRAINT room_levels_tenant_id_tenants_id_fk REFERENCES public.tenants(id) ON DELETE restrict, branch_id uuid NOT NULL, depot_id uuid NOT NULL, item_id uuid NOT NULL,
  par numeric NOT NULL, updated_by uuid NOT NULL, updated_as text NOT NULL, updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT room_levels_tenant_id_id_key UNIQUE (tenant_id, id), CONSTRAINT room_levels_item_key UNIQUE (tenant_id, depot_id, item_id),
  CONSTRAINT room_levels_check CHECK (par >= 0 AND par <= 1000000 AND scale(par) <= 4 AND updated_as IN ('pharmacist','manager')));--> statement-breakpoint
ALTER TABLE public.room_levels ADD CONSTRAINT room_levels_branch_id_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.room_levels ADD CONSTRAINT room_levels_depot_id_fk FOREIGN KEY (tenant_id, depot_id) REFERENCES public.depots(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.room_levels ADD CONSTRAINT room_levels_item_id_fk FOREIGN KEY (tenant_id, item_id) REFERENCES public.stock_items(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.room_levels ADD CONSTRAINT room_levels_updated_by_fk FOREIGN KEY (tenant_id, updated_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.room_levels ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY room_levels_read ON public.room_levels FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','auditor','manager','pharmacist','doctor','nurse','therapist']) AND public.app_branch_allowed(branch_id));--> statement-breakpoint
GRANT SELECT ON public.room_levels TO clinic_app;--> statement-breakpoint
CREATE POLICY room_levels_operator_read ON public.room_levels FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.room_levels', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.room_levels TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.room_levels', 'branch-scoped', 'inventory', '{owner,auditor,manager,pharmacist,doctor,nurse,therapist}', 'room_level_set (src/modules/inventory/rooms)', 'the branch of the room');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.room_levels', 'never');--> statement-breakpoint
CREATE TRIGGER room_levels_no_truncate BEFORE TRUNCATE ON public.room_levels FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.room_levels ENABLE ALWAYS TRIGGER room_levels_no_truncate;--> statement-breakpoint
CREATE TABLE public.room_refills (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL, tenant_id uuid NOT NULL CONSTRAINT room_refills_tenant_id_tenants_id_fk REFERENCES public.tenants(id) ON DELETE restrict, branch_id uuid NOT NULL, depot_id uuid NOT NULL,
  state text DEFAULT 'requested' NOT NULL, note text, command_key text NOT NULL, requested_by uuid NOT NULL, requested_as text NOT NULL, requested_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  transfer_id uuid, reason text, closed_by uuid, closed_as text, closed_at timestamp with time zone,
  CONSTRAINT room_refills_tenant_id_id_key UNIQUE (tenant_id, id), CONSTRAINT room_refills_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT room_refills_check CHECK (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND state IN ('requested','issued','refused','cancelled') AND requested_as IN ('doctor','nurse','therapist')
    AND (note IS NULL OR length(btrim(note)) BETWEEN 3 AND 300) AND (reason IS NULL OR length(btrim(reason)) BETWEEN 3 AND 300)
    AND (state = 'issued') = (transfer_id IS NOT NULL) AND (state = 'refused') = (reason IS NOT NULL)
    AND num_nonnulls(closed_by, closed_as, closed_at) = CASE WHEN state = 'requested' THEN 0 ELSE 3 END));--> statement-breakpoint
ALTER TABLE public.room_refills ADD CONSTRAINT room_refills_branch_id_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.room_refills ADD CONSTRAINT room_refills_depot_id_fk FOREIGN KEY (tenant_id, depot_id) REFERENCES public.depots(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.room_refills ADD CONSTRAINT room_refills_requested_by_fk FOREIGN KEY (tenant_id, requested_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.room_refills ADD CONSTRAINT room_refills_closed_by_fk FOREIGN KEY (tenant_id, closed_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.room_refills ADD CONSTRAINT room_refills_transfer_id_fk FOREIGN KEY (tenant_id, transfer_id) REFERENCES public.depot_transfers(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE UNIQUE INDEX room_refills_one_open ON public.room_refills USING btree (tenant_id, depot_id) WHERE state = 'requested';--> statement-breakpoint
CREATE INDEX room_refills_branch_idx ON public.room_refills USING btree (tenant_id, branch_id, requested_at);--> statement-breakpoint
ALTER TABLE public.room_refills ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY room_refills_read ON public.room_refills FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','auditor','manager','pharmacist','doctor','nurse','therapist']) AND public.app_branch_allowed(branch_id));--> statement-breakpoint
GRANT SELECT ON public.room_refills TO clinic_app;--> statement-breakpoint
CREATE POLICY room_refills_operator_read ON public.room_refills FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.room_refills', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.room_refills TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.room_refills', 'branch-scoped', 'inventory', '{owner,auditor,manager,pharmacist,doctor,nurse,therapist}', 'room_refill_request, room_refill_issue, room_refill_close (src/modules/inventory/rooms)', 'the branch of the room');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.room_refills', 'never');--> statement-breakpoint
CREATE TRIGGER room_refills_no_truncate BEFORE TRUNCATE ON public.room_refills FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.room_refills ENABLE ALWAYS TRIGGER room_refills_no_truncate;--> statement-breakpoint
CREATE TABLE public.room_refill_lines (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL, tenant_id uuid NOT NULL CONSTRAINT room_refill_lines_tenant_id_tenants_id_fk REFERENCES public.tenants(id) ON DELETE restrict, branch_id uuid NOT NULL, refill_id uuid NOT NULL, item_id uuid NOT NULL,
  quantity numeric NOT NULL, issued numeric,
  CONSTRAINT room_refill_lines_tenant_id_id_key UNIQUE (tenant_id, id), CONSTRAINT room_refill_lines_item_key UNIQUE (tenant_id, refill_id, item_id),
  CONSTRAINT room_refill_lines_check CHECK (quantity > 0 AND quantity <= 1000000 AND scale(quantity) <= 4 AND (issued IS NULL OR issued >= 0 AND issued <= quantity AND scale(issued) <= 4)));--> statement-breakpoint
ALTER TABLE public.room_refill_lines ADD CONSTRAINT room_refill_lines_branch_id_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.room_refill_lines ADD CONSTRAINT room_refill_lines_refill_id_fk FOREIGN KEY (tenant_id, refill_id) REFERENCES public.room_refills(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.room_refill_lines ADD CONSTRAINT room_refill_lines_item_id_fk FOREIGN KEY (tenant_id, item_id) REFERENCES public.stock_items(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.room_refill_lines ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY room_refill_lines_read ON public.room_refill_lines FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','auditor','manager','pharmacist','doctor','nurse','therapist']) AND public.app_branch_allowed(branch_id));--> statement-breakpoint
GRANT SELECT ON public.room_refill_lines TO clinic_app;--> statement-breakpoint
CREATE POLICY room_refill_lines_operator_read ON public.room_refill_lines FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.room_refill_lines', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.room_refill_lines TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.room_refill_lines', 'branch-scoped', 'inventory', '{owner,auditor,manager,pharmacist,doctor,nurse,therapist}', 'room_refill_request, room_refill_issue (src/modules/inventory/rooms)', 'the branch of the room');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.room_refill_lines', 'never');--> statement-breakpoint
CREATE TRIGGER room_refill_lines_no_truncate BEFORE TRUNCATE ON public.room_refill_lines FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.room_refill_lines ENABLE ALWAYS TRIGGER room_refill_lines_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.room_refills_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a refill request is never deleted' USING ERRCODE = '42501';
  END IF;
  IF OLD.state <> 'requested' OR (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.depot_id, NEW.note, NEW.command_key, NEW.requested_by, NEW.requested_as, NEW.requested_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.depot_id, OLD.note, OLD.command_key, OLD.requested_by, OLD.requested_as, OLD.requested_at) THEN
    RAISE EXCEPTION 'a refill request is answered once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER room_refills_guard BEFORE UPDATE OR DELETE ON public.room_refills FOR EACH ROW EXECUTE FUNCTION public.room_refills_guard();--> statement-breakpoint
ALTER TABLE public.room_refills ENABLE ALWAYS TRIGGER room_refills_guard;--> statement-breakpoint
CREATE FUNCTION public.room_refill_lines_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.issued IS NOT NULL OR (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.refill_id, NEW.item_id, NEW.quantity) IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.refill_id, OLD.item_id, OLD.quantity) THEN
    RAISE EXCEPTION 'a refill line keeps what was asked; what was given is written once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER room_refill_lines_guard BEFORE UPDATE OR DELETE ON public.room_refill_lines FOR EACH ROW EXECUTE FUNCTION public.room_refill_lines_guard();--> statement-breakpoint
ALTER TABLE public.room_refill_lines ENABLE ALWAYS TRIGGER room_refill_lines_guard;--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds) VALUES
  ('room_refill', 'Ruang minta diisi barangnya', '{pharmacist}', '{room_refill}');--> statement-breakpoint
-- The nurse may start a count (of ordinary goods in a room) and give out from the room itself: both are written with her role.
ALTER TABLE public.stock_counts DROP CONSTRAINT stock_counts_check;--> statement-breakpoint
ALTER TABLE public.stock_counts ADD CONSTRAINT stock_counts_check CHECK (((state = ANY (ARRAY['draft'::text, 'pending_approval'::text, 'applied'::text, 'rejected'::text, 'cancelled'::text])) AND (started_as = ANY (ARRAY['pharmacist'::text, 'manager'::text, 'nurse'::text, 'therapist'::text])) AND ((state <> 'draft'::text) OR (submitted_at IS NULL)) AND ((state <> ALL (ARRAY['pending_approval'::text, 'applied'::text, 'rejected'::text])) OR (submitted_at IS NOT NULL)) AND ((state = ANY (ARRAY['draft'::text, 'pending_approval'::text])) = (closed_at IS NULL)) AND ((submitted_at IS NULL) = (reason IS NULL)) AND ((reason IS NULL) OR ((length(btrim(reason)) >= 3) AND (length(btrim(reason)) <= 500))) AND (num_nonnulls(threshold_pct, exceeds, submitted_at) = ANY (ARRAY[0, 3])) AND ((threshold_pct IS NULL) OR (((threshold_pct >= (0)::numeric) AND (threshold_pct <= (100)::numeric)) AND (scale(threshold_pct) <= 4))) AND ((approval_id IS NOT NULL) = COALESCE(exceeds, false)) AND ((state <> 'pending_approval'::text) OR (approval_id IS NOT NULL)) AND ((state <> 'rejected'::text) OR (approval_id IS NOT NULL))));--> statement-breakpoint
ALTER TABLE public.material_issues DROP CONSTRAINT material_issues_check;--> statement-breakpoint
ALTER TABLE public.material_issues ADD CONSTRAINT material_issues_check CHECK (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND issued_as IN ('pharmacist','doctor','nurse','therapist'));--> statement-breakpoint
-- Goods without extra care: no toxin, nothing of high value, nothing on the special list. Only these are counted, opened or used by the room itself.
CREATE FUNCTION public.stock_item_ordinary(si public.stock_items) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT si.active AND NOT si.toxin AND NOT si.high_value AND NOT public.pharmacy_special(si.tenant_id, si.catalog_item_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_item_ordinary(public.stock_items) FROM PUBLIC;--> statement-breakpoint
-- An opened pack never lasts longer than the pack itself: from its expiry date on the stock rules refuse it.
CREATE FUNCTION public.stock_opened_until(b public.stock_batches, i public.stock_items, p_at timestamp with time zone) RETURNS timestamp with time zone
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT least(p_at + make_interval(hours => i.opened_use_hours),
               greatest(b.expiry::timestamp AT TIME ZONE coalesce((SELECT x.timezone FROM public.branches x WHERE x.tenant_id = b.tenant_id AND x.id = b.branch_id), 'Asia/Jakarta'), p_at + interval '1 minute'))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_opened_until(public.stock_batches, public.stock_items, timestamp with time zone) FROM PUBLIC;--> statement-breakpoint
-- stock_vial_open_do, material_vial_opened: newest bodies, use_by from stock_opened_until
CREATE OR REPLACE FUNCTION public.stock_vial_open_do(p_tenant uuid, p_branch uuid, p_staff uuid, p_role text, p_batch uuid, p_depot uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  b public.stock_batches;
  i public.stock_items;
  v public.opened_vials;
  v_held numeric;
  v_id uuid;
  v_now timestamptz;
BEGIN
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = p_tenant AND x.id = p_batch FOR UPDATE;
  IF NOT FOUND OR b.branch_id <> p_branch THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.depots d WHERE d.tenant_id = p_tenant AND d.branch_id = p_branch AND d.id = p_depot) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: depot not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO i FROM public.stock_items x WHERE x.tenant_id = b.tenant_id AND x.id = b.item_id;
  IF i.vial_size IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not a vial item' USING ERRCODE = '22023';
  END IF;
  IF public.stock_unfit_reason(b) IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: %', public.stock_unfit_reason(b) USING ERRCODE = 'P0422';
  END IF;
  SELECT h.quantity INTO v_held FROM public.batch_holdings h WHERE h.tenant_id = p_tenant AND h.depot_id = p_depot AND h.batch_id = b.id FOR UPDATE;
  SELECT * INTO v FROM public.opened_vials x WHERE x.tenant_id = b.tenant_id AND x.batch_id = b.id AND x.depot_id = p_depot AND x.state = 'open' FOR UPDATE;
  v_now := clock_timestamp(); -- HYG-016: one clock read, after the row locks; closed_at, opened_at and use_by share it
  IF FOUND THEN
    -- Round 3 (REVIEW-W10 M1): a vial waiting for its Buang Sisa Vial decision is not closed by a new opening (its waste posts on approval).
    IF EXISTS (SELECT 1 FROM public.stock_disposals x WHERE x.tenant_id = v.tenant_id AND x.vial_id = v.id AND x.state = 'pending_approval') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the vial waits for its disposal decision' USING ERRCODE = '55000';
    END IF;
    IF public.stock_vial_unfit(v) IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a vial of this batch is already open' USING ERRCODE = '55000';
    END IF;
    -- HYG-AUDIT-47: a lapsed vial is never closed by a new opening (its remainder would stay counted as sealed, fit stock); the
    -- pharmacist wastes it first (Buang Sisa Vial, approved), which closes it and moves the remainder out.
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a lapsed vial is open' USING ERRCODE = '55000';
  END IF;
  IF coalesce(v_held, 0) <= 0 THEN
    RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: the batch is empty' USING ERRCODE = 'P0422';
  END IF;
  INSERT INTO public.opened_vials (tenant_id, branch_id, batch_id, depot_id, opened_by, opened_as, opened_at, use_by, remaining)
  VALUES (b.tenant_id, b.branch_id, b.id, p_depot, p_staff, p_role, v_now, public.stock_opened_until(b, i, v_now), least(i.vial_size, v_held))
  RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'opened_vial', v_id, 'success', 'stock_vial_opened');
  RETURN v_id;
END
$function$
;
-- owner postgres acl {postgres=X/postgres};--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.material_vial_opened(p_tenant uuid, p_batch uuid, p_depot uuid, p_sealed numeric, p_at timestamp with time zone, p_by uuid, p_as text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  b public.stock_batches;
  i public.stock_items;
  v_left numeric := (SELECT h.quantity FROM public.batch_holdings h WHERE h.tenant_id = p_tenant AND h.depot_id = p_depot AND h.batch_id = p_batch);
  v_id uuid;
BEGIN
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = p_tenant AND x.id = p_batch;
  SELECT * INTO i FROM public.stock_items x WHERE x.tenant_id = p_tenant AND x.id = b.item_id;
  IF i.vial_size IS NULL OR i.opened_use_hours IS NULL OR coalesce(p_sealed, 0) <= 0 OR coalesce(v_left, 0) <= 0 OR p_sealed % i.vial_size = 0
     OR EXISTS (SELECT 1 FROM public.opened_vials v WHERE v.tenant_id = p_tenant AND v.batch_id = p_batch AND v.depot_id = p_depot AND v.state = 'open') THEN
    RETURN; -- no vial, used whole, nothing left, or an older vial still stands open (it is wasted first)
  END IF;
  INSERT INTO public.opened_vials (tenant_id, branch_id, batch_id, depot_id, opened_by, opened_as, opened_at, use_by, remaining)
  VALUES (p_tenant, b.branch_id, b.id, p_depot, p_by, p_as, p_at, public.stock_opened_until(b, i, p_at), least(i.vial_size - p_sealed % i.vial_size, v_left)) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'opened_vial', v_id, 'success', 'stock_vial_opened');
END
$function$
;
-- owner postgres acl {postgres=X/postgres};--> statement-breakpoint
-- A room depot of the caller's branch.
CREATE FUNCTION public.room_depot(p_tenant uuid, p_branch uuid, p_depot uuid) RETURNS public.depots
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  d public.depots;
BEGIN
  SELECT * INTO d FROM public.depots x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.id = p_depot AND x.kind = 'ruang' AND x.active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: room depot' USING ERRCODE = 'P0002';
  END IF;
  RETURN d;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.room_depot(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- The quantities of a payload [{<key>, quantity}], each key once.
CREATE FUNCTION public.room_lines(p_lines jsonb, p_key text, p_field text, p_zero boolean) RETURNS TABLE(id uuid, quantity numeric)
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
  END IF;
  BEGIN
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_lines) x WHERE NULLIF(x ->> p_key, '')::uuid IS NULL OR NULLIF(x ->> p_field, '')::numeric IS NULL
                  OR NOT ((x ->> p_field)::numeric >= 0 AND (x ->> p_field)::numeric <= 1000000 AND scale((x ->> p_field)::numeric) <= 4) OR NOT p_zero AND (x ->> p_field)::numeric = 0)
       OR (SELECT count(DISTINCT x ->> p_key) <> count(*) FROM jsonb_array_elements(p_lines) x) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
    END IF;
    RETURN QUERY SELECT (x ->> p_key)::uuid, (x ->> p_field)::numeric FROM jsonb_array_elements(p_lines) x;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
  END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.room_lines(jsonb, text, text, boolean) FROM PUBLIC;--> statement-breakpoint
-- What of a batch in a room nobody waits for: what is there, less what was issued for a patient and is not settled yet.
CREATE FUNCTION public.room_free(p_tenant uuid, p_branch uuid, p_depot uuid, p_batch uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT greatest(coalesce((SELECT h.quantity FROM public.batch_holdings h WHERE h.tenant_id = p_tenant AND h.depot_id = p_depot AND h.batch_id = p_batch), 0)
    - coalesce((SELECT sum(g.free + g.pending) FROM public.material_requests r CROSS JOIN LATERAL public.material_batch_ledger(r.tenant_id, r.id) g
                  JOIN public.material_request_lines l ON l.tenant_id = r.tenant_id AND l.id = g.request_line_id
                 WHERE r.tenant_id = p_tenant AND r.branch_id = p_branch AND r.state = 'issued' AND r.room_depot_id = p_depot AND g.batch_id = p_batch
                   AND NOT (l.material_class = 'bulk' AND EXISTS (SELECT 1 FROM public.material_consumption_lines y WHERE y.tenant_id = l.tenant_id AND y.request_line_id = l.id AND y.quantity > 0))), 0), 0)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.room_free(uuid, uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.room_refill_json(r public.room_refills) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', r.id, 'state', r.state, 'depot_id', r.depot_id, 'depot', (SELECT d.name FROM public.depots d WHERE d.tenant_id = r.tenant_id AND d.id = r.depot_id), 'note', r.note, 'reason', r.reason,
    'requested_at', r.requested_at, 'closed_at', r.closed_at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.requested_by),
    'lines', (SELECT jsonb_agg(jsonb_build_object('item_id', l.item_id, 'name', lb.name, 'unit', i.unit, 'quantity', l.quantity, 'issued', l.issued,
                       'there', (SELECT coalesce(sum(h.quantity), 0) FROM public.batch_holdings h WHERE h.tenant_id = r.tenant_id AND h.depot_id = r.depot_id AND h.item_id = l.item_id)) ORDER BY lb.name, l.id)
                FROM public.room_refill_lines l JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
               WHERE l.tenant_id = r.tenant_id AND l.refill_id = r.id))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.room_refill_json(public.room_refills) FROM PUBLIC;--> statement-breakpoint
-- Stok Ruang: the rooms of the active branch. Quantities and dates only, never a price or a value.
CREATE FUNCTION public.room_stock_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_reader();
  v_near integer;
BEGIN
  IF NOT public.material_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  v_near := public.stock_expiry_days(a.tenant_id, a.branch_id, clock_timestamp());
  RETURN jsonb_build_object('today', public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp()),
    'goods', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'name', lb.name, 'unit', i.unit) ORDER BY lb.name, i.id)
                         FROM public.stock_items i CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
                        WHERE i.tenant_id = a.tenant_id AND i.active AND lb.kind = 'material' AND NOT public.pharmacy_special(i.tenant_id, i.catalog_item_id)), '[]'::jsonb),
    'rooms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name,
        'refill', (SELECT public.room_refill_json(r) FROM public.room_refills r WHERE r.tenant_id = d.tenant_id AND r.depot_id = d.id AND r.state = 'requested'),
        'last_refill', (SELECT public.room_refill_json(r) FROM public.room_refills r WHERE r.tenant_id = d.tenant_id AND r.depot_id = d.id AND r.state IN ('issued','refused') ORDER BY r.closed_at DESC, r.id DESC LIMIT 1),
        'count_waits', EXISTS (SELECT 1 FROM public.stock_counts c JOIN public.stock_count_lines l ON l.tenant_id = c.tenant_id AND l.count_id = c.id WHERE c.tenant_id = d.tenant_id AND l.depot_id = d.id AND c.state IN ('draft','pending_approval')),
        'counted_at', (SELECT max(c.submitted_at) FROM public.stock_counts c JOIN public.stock_count_lines l ON l.tenant_id = c.tenant_id AND l.count_id = c.id WHERE c.tenant_id = d.tenant_id AND l.depot_id = d.id AND c.state = 'applied'),
        'items', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', i.id, 'name', lb.name, 'unit', i.unit, 'storage', i.storage, 'ordinary', public.stock_item_ordinary(i),
              'usable', public.stock_item_ordinary(i) AND i.material_class <> 'precise' AND NOT public.stock_item_medicine(i), 'openable', i.vial_size IS NOT NULL AND public.stock_item_ordinary(i),
              'par', (SELECT NULLIF(v.par, 0) FROM public.room_levels v WHERE v.tenant_id = d.tenant_id AND v.depot_id = d.id AND v.item_id = i.id),
              'quantity', x.quantity, 'free', x.free, 'batches', x.batches) ORDER BY lb.name, i.id)
            FROM public.stock_items i CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
            CROSS JOIN LATERAL (SELECT coalesce(sum(h.quantity), 0) AS quantity, coalesce(sum(public.room_free(d.tenant_id, d.branch_id, d.id, b.id)) FILTER (WHERE public.stock_unfit_reason(b) IS NULL), 0) AS free,
                                       coalesce(jsonb_agg(jsonb_build_object('batch_id', b.id, 'batch_no', b.batch_no, 'expiry', b.expiry, 'quantity', h.quantity, 'unfit', public.stock_unfit_reason(b),
                                         'near', b.expiry <= public.stock_local_date(d.tenant_id, d.branch_id, clock_timestamp()) + v_near,
                                         'opened', (SELECT jsonb_build_object('at', v.opened_at, 'use_by', v.use_by, 'remaining', v.remaining, 'lapsed', public.stock_vial_unfit(v) IS NOT NULL)
                                                      FROM public.opened_vials v WHERE v.tenant_id = h.tenant_id AND v.depot_id = h.depot_id AND v.batch_id = h.batch_id AND v.state = 'open')) ORDER BY b.expiry, b.id), '[]'::jsonb) AS batches
                                  FROM public.batch_holdings h JOIN public.stock_batches b ON b.tenant_id = h.tenant_id AND b.id = h.batch_id
                                 WHERE h.tenant_id = d.tenant_id AND h.depot_id = d.id AND h.item_id = i.id AND h.quantity > 0) x
           WHERE i.tenant_id = d.tenant_id AND (x.quantity > 0 OR EXISTS (SELECT 1 FROM public.room_levels v WHERE v.tenant_id = d.tenant_id AND v.depot_id = d.id AND v.item_id = i.id AND v.par > 0))), '[]'::jsonb)) ORDER BY d.name, d.id)
      FROM public.depots d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.kind = 'ruang' AND d.active), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE FUNCTION public.room_refill_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_reader();
BEGIN
  IF NOT public.material_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(public.room_refill_json(r) ORDER BY r.requested_at, r.id) FROM public.room_refills r WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND r.state = 'requested'), '[]'::jsonb);
END
$$;--> statement-breakpoint
CREATE FUNCTION public.room_level_set(p_depot uuid, p_item uuid, p_par numeric) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_actor(ARRAY['pharmacist','manager']);
  d public.depots := public.room_depot(a.tenant_id, a.branch_id, p_depot);
  v_id uuid;
BEGIN
  IF p_par IS NULL OR NOT (p_par >= 0 AND p_par <= 1000000 AND scale(p_par) <= 4) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: quantity' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id = p_item AND i.active) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.room_levels (tenant_id, branch_id, depot_id, item_id, par, updated_by, updated_as) VALUES (a.tenant_id, a.branch_id, d.id, p_item, p_par, a.staff_id, a.role)
  ON CONFLICT (tenant_id, depot_id, item_id) DO UPDATE SET par = EXCLUDED.par, updated_by = EXCLUDED.updated_by, updated_as = EXCLUDED.updated_as, updated_at = clock_timestamp() RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'room_level', v_id, 'success', 'room_level_set');
END
$$;--> statement-breakpoint
CREATE FUNCTION public.room_refill_request(p_key text, p_depot uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_actor(ARRAY['doctor','nurse','therapist']);
  d public.depots := public.room_depot(a.tenant_id, a.branch_id, p_depot);
  v_id uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.room_refills r WHERE r.tenant_id = a.tenant_id AND r.depot_id = d.id AND r.state = 'requested') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refill_open' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.room_lines(p -> 'lines', 'item_id', 'quantity', false) x WHERE NOT EXISTS (
       SELECT 1 FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id = x.id AND i.active AND NOT public.pharmacy_special(i.tenant_id, i.catalog_item_id))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  BEGIN
    INSERT INTO public.room_refills (tenant_id, branch_id, depot_id, note, command_key, requested_by, requested_as)
    VALUES (a.tenant_id, a.branch_id, d.id, NULLIF(btrim(coalesce(p ->> 'note', '')), ''), p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END;
  INSERT INTO public.room_refill_lines (tenant_id, branch_id, refill_id, item_id, quantity) SELECT a.tenant_id, a.branch_id, v_id, x.id, x.quantity FROM public.room_lines(p -> 'lines', 'item_id', 'quantity', false) x;
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id) VALUES (a.tenant_id, 'room_refill', 'pharmacist', a.branch_id, 'room_refill', v_id);
  PERFORM public.audit_append('settings_change', 'room_refill', v_id, 'success', 'room_refill_requested');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- Given out as a move between depots: sealed packs first to expire; less than asked is possible, nothing at all is a refusal.
CREATE FUNCTION public.room_refill_issue(p_key text, p_refill uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_actor(ARRAY['pharmacist']);
  r public.room_refills;
  l record;
  b record;
  v_from uuid;
  v_left numeric;
  v_take numeric;
  v_lines jsonb := '[]'::jsonb;
  v_id uuid;
BEGIN
  SELECT * INTO r FROM public.room_refills x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_refill FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: refill not found' USING ERRCODE = 'P0002';
  END IF;
  IF r.state <> 'requested' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refill_answered' USING ERRCODE = '55000';
  END IF;
  SELECT d.id INTO v_from FROM public.depots d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.id::text = p ->> 'from_depot_id' AND d.kind <> 'ruang' AND d.active;
  IF v_from IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: source depot' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.room_lines(p -> 'lines', 'item_id', 'quantity', true) x LEFT JOIN public.room_refill_lines y ON y.tenant_id = a.tenant_id AND y.refill_id = r.id AND y.item_id = x.id
              WHERE y.id IS NULL OR x.quantity > y.quantity) OR NOT EXISTS (SELECT 1 FROM public.room_lines(p -> 'lines', 'item_id', 'quantity', true) x WHERE x.quantity > 0) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
  END IF;
  FOR l IN SELECT * FROM public.room_lines(p -> 'lines', 'item_id', 'quantity', true) x WHERE x.quantity > 0 ORDER BY x.id LOOP
    v_left := l.quantity;
    FOR b IN SELECT sb.id, h.quantity - coalesce(v.remaining, 0) AS sealed FROM public.batch_holdings h JOIN public.stock_batches sb ON sb.tenant_id = h.tenant_id AND sb.id = h.batch_id
              LEFT JOIN public.opened_vials v ON v.tenant_id = h.tenant_id AND v.batch_id = h.batch_id AND v.depot_id = h.depot_id AND v.state = 'open'
             WHERE h.tenant_id = a.tenant_id AND h.depot_id = v_from AND h.item_id = l.id AND public.stock_unfit_reason(sb) IS NULL AND h.quantity > coalesce(v.remaining, 0) ORDER BY sb.expiry, sb.received_at, sb.id LOOP
      EXIT WHEN v_left <= 0;
      v_take := least(v_left, b.sealed);
      v_left := v_left - v_take;
      v_lines := v_lines || jsonb_build_object('batch_id', b.id, 'quantity', v_take);
    END LOOP;
    IF v_left > 0 THEN
      RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: not enough fit stock in the depot' USING ERRCODE = 'P0422';
    END IF;
  END LOOP;
  v_id := public.depot_transfer(p_key, jsonb_build_object('from_depot_id', v_from, 'to_depot_id', r.depot_id, 'lines', v_lines));
  UPDATE public.room_refill_lines y SET issued = coalesce((SELECT x.quantity FROM public.room_lines(p -> 'lines', 'item_id', 'quantity', true) x WHERE x.id = y.item_id), 0) WHERE y.tenant_id = a.tenant_id AND y.refill_id = r.id;
  UPDATE public.room_refills SET state = 'issued', transfer_id = v_id, closed_by = a.staff_id, closed_as = a.role, closed_at = clock_timestamp() WHERE tenant_id = a.tenant_id AND id = r.id;
  UPDATE public.notifications SET settled_at = clock_timestamp() WHERE tenant_id = a.tenant_id AND type = 'room_refill' AND subject_id = r.id AND settled_at IS NULL AND acknowledged_at IS NULL;
  PERFORM public.audit_append('settings_change', 'room_refill', r.id, 'success', 'room_refill_issued');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- The pharmacist refuses with a reason; the room takes its own request back without one.
CREATE FUNCTION public.room_refill_close(p_refill uuid, p_reason text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_actor(ARRAY['pharmacist','doctor','nurse','therapist']);
  r public.room_refills;
  v_state text := CASE WHEN a.role = 'pharmacist' THEN 'refused' ELSE 'cancelled' END;
BEGIN
  SELECT * INTO r FROM public.room_refills x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_refill FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: refill not found' USING ERRCODE = 'P0002';
  END IF;
  IF r.state <> 'requested' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: refill_answered' USING ERRCODE = '55000';
  END IF;
  IF v_state = 'refused' AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  UPDATE public.room_refills SET state = v_state, reason = CASE WHEN v_state = 'refused' THEN btrim(p_reason) END, closed_by = a.staff_id, closed_as = a.role, closed_at = clock_timestamp()
   WHERE tenant_id = a.tenant_id AND id = r.id;
  UPDATE public.notifications SET settled_at = clock_timestamp() WHERE tenant_id = a.tenant_id AND type = 'room_refill' AND subject_id = r.id AND settled_at IS NULL AND acknowledged_at IS NULL;
  PERFORM public.audit_append('settings_change', 'room_refill', r.id, 'success', 'room_refill_' || v_state);
  RETURN v_state;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.room_pack_open(p_depot uuid, p_batch uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_actor(ARRAY['doctor','nurse','therapist']);
  d public.depots := public.room_depot(a.tenant_id, a.branch_id, p_depot);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.stock_batches b JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
                  WHERE b.tenant_id = a.tenant_id AND b.branch_id = a.branch_id AND b.id = p_batch AND public.stock_item_ordinary(i)) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: pharmacist_opens' USING ERRCODE = '42501';
  END IF;
  RETURN public.stock_vial_open_do(a.tenant_id, a.branch_id, a.staff_id, a.role, p_batch, d.id);
END
$$;--> statement-breakpoint
-- Used from the room itself, for a patient who is being treated: ordinary goods that already lie there and nobody else waits for. One command writes the request, the issue
-- (nothing moves: it is already in the room) and the use, so recall, leftovers and the use report read it like every other use.
CREATE FUNCTION public.room_use(p_key text, p_visit uuid, p_plan_item uuid, p_depot uuid, p_item uuid, p_quantity numeric) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_actor(ARRAY['doctor','nurse','therapist']);
  d public.depots := public.room_depot(a.tenant_id, a.branch_id, p_depot);
  i public.stock_items;
  b record;
  v_req uuid;
  v_line uuid;
  v_issue uuid;
  v_left numeric := p_quantity;
  v_take numeric;
BEGIN
  SELECT * INTO i FROM public.stock_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item AND x.active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.stock_item_ordinary(i) OR i.material_class = 'precise' OR public.stock_item_medicine(i) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: pharmacist_issues' USING ERRCODE = '42501';
  END IF;
  v_req := public.material_request_create(p_key, jsonb_build_object('visit_id', p_visit, 'plan_item_id', p_plan_item, 'room_depot_id', d.id, 'lines', jsonb_build_array(jsonb_build_object('item_id', p_item, 'quantity', p_quantity))));
  SELECT x.id INTO v_line FROM public.material_request_lines x WHERE x.tenant_id = a.tenant_id AND x.request_id = v_req;
  INSERT INTO public.material_issues (tenant_id, branch_id, request_id, from_depot_id, command_key, issued_by, issued_as) VALUES (a.tenant_id, a.branch_id, v_req, d.id, p_key, a.staff_id, a.role) RETURNING id INTO v_issue;
  PERFORM 1 FROM public.stock_batches x JOIN public.batch_holdings h ON h.tenant_id = x.tenant_id AND h.batch_id = x.id AND h.depot_id = d.id WHERE x.tenant_id = a.tenant_id AND x.item_id = p_item ORDER BY x.id FOR UPDATE OF x;
  FOR b IN SELECT sb.id, public.room_free(a.tenant_id, a.branch_id, d.id, sb.id) AS free FROM public.batch_holdings h JOIN public.stock_batches sb ON sb.tenant_id = h.tenant_id AND sb.id = h.batch_id
             LEFT JOIN public.opened_vials v ON v.tenant_id = h.tenant_id AND v.batch_id = h.batch_id AND v.depot_id = h.depot_id AND v.state = 'open'
            WHERE h.tenant_id = a.tenant_id AND h.depot_id = d.id AND h.item_id = p_item AND h.quantity > 0 AND public.stock_unfit_reason(sb) IS NULL ORDER BY v.id IS NULL, sb.expiry, sb.received_at, sb.id LOOP
    EXIT WHEN v_left <= 0;
    v_take := least(v_left, b.free);
    CONTINUE WHEN v_take <= 0;
    INSERT INTO public.material_issue_lines (tenant_id, branch_id, request_id, issue_id, request_line_id, item_id, batch_id, quantity) VALUES (a.tenant_id, a.branch_id, v_req, v_issue, v_line, p_item, b.id, v_take);
    v_left := v_left - v_take;
  END LOOP;
  IF v_left > 0 THEN
    RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: not enough free stock in the room' USING ERRCODE = 'P0422';
  END IF;
  UPDATE public.material_requests SET state = 'issued' WHERE tenant_id = a.tenant_id AND id = v_req;
  RETURN public.material_consume(p_key, v_req, '{}'::jsonb);
END
$$;--> statement-breakpoint
-- who counts a room asks for the decision on its difference; the approvers (owner, manager) stay as they are
UPDATE public.approval_types SET requester_roles = '{pharmacist,manager,purchasing,nurse,therapist}' WHERE key = 'stock_adjustment';--> statement-breakpoint
-- Hitung Ruang: the ordinary goods of one room, blind, in one press. What agrees is done; every difference waits for the manager.
CREATE FUNCTION public.room_count(p_key text, p_depot uuid, p jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.material_actor(ARRAY['nurse','therapist']);
  d public.depots := public.room_depot(a.tenant_id, a.branch_id, p_depot);
  c public.stock_counts;
  v_items uuid[];
  v_id uuid;
  v_off boolean;
  v_pct numeric;
  v_reason text := coalesce(NULLIF(btrim(coalesce(p ->> 'note', '')), ''), 'Hitung ruang');
BEGIN
  SELECT array_agg(DISTINCT h.item_id) INTO v_items FROM public.batch_holdings h JOIN public.stock_items i ON i.tenant_id = h.tenant_id AND i.id = h.item_id
   WHERE h.tenant_id = a.tenant_id AND h.depot_id = d.id AND h.quantity > 0 AND public.stock_item_ordinary(i);
  IF v_items IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: no stock to count' USING ERRCODE = 'P0002';
  END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  v_id := public.stock_count_start_do(a.tenant_id, a.branch_id, a.staff_id, a.role, true, v_items, d.id);
  UPDATE public.stock_count_lines l SET counted_qty = x.quantity, counted_at = clock_timestamp(), counted_by = a.staff_id, counters = l.counters || a.staff_id
    FROM public.room_lines(p -> 'lines', 'batch_id', 'counted', true) x WHERE l.tenant_id = a.tenant_id AND l.count_id = v_id AND l.batch_id = x.id;
  -- what lies there must be exactly what was asked: a batch that came or went meanwhile is counted again
  IF EXISTS (SELECT 1 FROM public.stock_count_lines l WHERE l.tenant_id = a.tenant_id AND l.count_id = v_id AND l.counted_qty IS NULL)
     OR (SELECT count(*) FROM public.stock_count_lines l WHERE l.tenant_id = a.tenant_id AND l.count_id = v_id) <> jsonb_array_length(p -> 'lines') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: room_changed' USING ERRCODE = '55000';
  END IF;
  SELECT coalesce(bool_or(l.counted_qty <> l.system_qty), false) INTO v_off FROM public.stock_count_lines l WHERE l.tenant_id = a.tenant_id AND l.count_id = v_id;
  v_pct := (public.setting_value_at('SET-43', NULL, clock_timestamp()) ->> 'selisih_opname')::numeric;
  IF v_off THEN
    UPDATE public.stock_counts SET state = 'pending_approval', reason = v_reason, threshold_pct = v_pct, exceeds = true, wait_codes = ARRAY['room'],
           approval_id = public.approval_request('stock_adjustment', 'stock_count', v_id, v_reason, a.branch_id, NULL), submitted_at = clock_timestamp() WHERE tenant_id = a.tenant_id AND id = v_id;
  ELSE
    UPDATE public.stock_counts SET state = 'applied', reason = v_reason, threshold_pct = v_pct, exceeds = false, wait_codes = '{}', submitted_at = clock_timestamp(), closed_at = clock_timestamp()
     WHERE tenant_id = a.tenant_id AND id = v_id RETURNING * INTO c;
    PERFORM public.stock_count_apply(c, a.staff_id, a.role);
  END IF;
  PERFORM public.audit_append('settings_change', 'stock_count', v_id, 'success', CASE WHEN v_off THEN 'stock_count_submitted' ELSE 'stock_count_applied' END);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload) VALUES (a.branch_id, 'StockCountSubmitted', 'stock_count', v_id, jsonb_build_object('count_id', v_id, 'exceeds', v_off));
  RETURN CASE WHEN v_off THEN 'pending_approval' ELSE 'applied' END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.room_stock_list(), public.room_refill_list(), public.room_level_set(uuid, uuid, numeric), public.room_refill_request(text, uuid, jsonb), public.room_refill_issue(text, uuid, jsonb), public.room_refill_close(uuid, text), public.room_pack_open(uuid, uuid), public.room_use(text, uuid, uuid, uuid, uuid, numeric), public.room_count(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.room_stock_list(), public.room_refill_list(), public.room_level_set(uuid, uuid, numeric), public.room_refill_request(text, uuid, jsonb), public.room_refill_issue(text, uuid, jsonb), public.room_refill_close(uuid, text), public.room_pack_open(uuid, uuid), public.room_use(text, uuid, uuid, uuid, uuid, numeric), public.room_count(text, uuid, jsonb) TO clinic_app;
