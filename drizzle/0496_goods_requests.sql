-- 0496_goods_requests: wgoods (GF-3). Permintaan Barang: a branch asks another branch or Pembelian for goods. Answered by a transfer or a PO that is linked to it, or refused with a reason. Replaces DEC-154.
CREATE TABLE public.goods_requests (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL CONSTRAINT goods_requests_tenant_id_tenants_id_fk REFERENCES public.tenants(id) ON DELETE restrict,
  branch_id uuid NOT NULL,
  to_branch_id uuid,
  needed_by date,
  note text,
  state text DEFAULT 'asked' NOT NULL,
  command_key text NOT NULL,
  requested_by uuid NOT NULL,
  requested_as text NOT NULL,
  requested_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  reason text,
  closed_by uuid,
  closed_as text,
  closed_at timestamp with time zone,
  CONSTRAINT goods_requests_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT goods_requests_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT goods_requests_check CHECK (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND state IN ('asked','refused','cancelled') AND requested_as IN ('pharmacist','manager') AND to_branch_id IS DISTINCT FROM branch_id AND (note IS NULL OR length(btrim(note)) BETWEEN 3 AND 300) AND (reason IS NULL OR length(btrim(reason)) BETWEEN 3 AND 300) AND (state = 'refused') = (reason IS NOT NULL) AND num_nonnulls(closed_by, closed_as, closed_at) = CASE WHEN state = 'asked' THEN 0 ELSE 3 END));--> statement-breakpoint
ALTER TABLE public.goods_requests ADD CONSTRAINT goods_requests_branch_id_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.goods_requests ADD CONSTRAINT goods_requests_to_branch_id_fk FOREIGN KEY (tenant_id, to_branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.goods_requests ADD CONSTRAINT goods_requests_requested_by_fk FOREIGN KEY (tenant_id, requested_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.goods_requests ADD CONSTRAINT goods_requests_closed_by_fk FOREIGN KEY (tenant_id, closed_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX goods_requests_branch_idx ON public.goods_requests USING btree (tenant_id, branch_id, requested_at);--> statement-breakpoint
CREATE INDEX goods_requests_to_idx ON public.goods_requests USING btree (tenant_id, to_branch_id, requested_at);--> statement-breakpoint
ALTER TABLE public.goods_requests ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY goods_requests_read ON public.goods_requests FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','finance','purchasing','auditor','manager','pharmacist']) AND public.transfer_readable(tenant_id, branch_id, coalesce(to_branch_id, branch_id)));--> statement-breakpoint
GRANT SELECT ON public.goods_requests TO clinic_app;--> statement-breakpoint
CREATE POLICY goods_requests_operator_read ON public.goods_requests FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.goods_requests', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.goods_requests TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.goods_requests', 'branch-scoped', 'inventory', '{owner,admin_pusat,finance,purchasing,auditor,manager,pharmacist}', 'goods_request_create, goods_request_close (src/modules/inventory/requests)', 'the asking branch and the branch that is asked');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.goods_requests', 'never');--> statement-breakpoint
CREATE TRIGGER goods_requests_no_truncate BEFORE TRUNCATE ON public.goods_requests FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.goods_requests ENABLE ALWAYS TRIGGER goods_requests_no_truncate;--> statement-breakpoint
CREATE TABLE public.goods_request_lines (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL CONSTRAINT goods_request_lines_tenant_id_tenants_id_fk REFERENCES public.tenants(id) ON DELETE restrict,
  branch_id uuid NOT NULL,
  request_id uuid NOT NULL,
  item_id uuid NOT NULL,
  quantity numeric NOT NULL,
  CONSTRAINT goods_request_lines_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT goods_request_lines_item_key UNIQUE (tenant_id, request_id, item_id),
  CONSTRAINT goods_request_lines_check CHECK (quantity > 0 AND quantity <= 1000000 AND scale(quantity) <= 4));--> statement-breakpoint
ALTER TABLE public.goods_request_lines ADD CONSTRAINT goods_request_lines_branch_id_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.goods_request_lines ADD CONSTRAINT goods_request_lines_request_id_fk FOREIGN KEY (tenant_id, request_id) REFERENCES public.goods_requests(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.goods_request_lines ADD CONSTRAINT goods_request_lines_item_id_fk FOREIGN KEY (tenant_id, item_id) REFERENCES public.stock_items(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.goods_request_lines ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY goods_request_lines_read ON public.goods_request_lines FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','finance','purchasing','auditor','manager','pharmacist']) AND EXISTS (SELECT 1 FROM public.goods_requests r WHERE r.tenant_id = goods_request_lines.tenant_id AND r.id = goods_request_lines.request_id));--> statement-breakpoint
GRANT SELECT ON public.goods_request_lines TO clinic_app;--> statement-breakpoint
CREATE POLICY goods_request_lines_operator_read ON public.goods_request_lines FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.goods_request_lines', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.goods_request_lines TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.goods_request_lines', 'branch-scoped', 'inventory', '{owner,admin_pusat,finance,purchasing,auditor,manager,pharmacist}', 'goods_request_create (src/modules/inventory/requests)', 'the asking branch; read with its request');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.goods_request_lines', 'never');--> statement-breakpoint
CREATE TRIGGER goods_request_lines_no_truncate BEFORE TRUNCATE ON public.goods_request_lines FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.goods_request_lines ENABLE ALWAYS TRIGGER goods_request_lines_no_truncate;--> statement-breakpoint
CREATE TABLE public.goods_request_links (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL CONSTRAINT goods_request_links_tenant_id_tenants_id_fk REFERENCES public.tenants(id) ON DELETE restrict,
  branch_id uuid NOT NULL,
  request_id uuid NOT NULL,
  transfer_id uuid,
  po_id uuid,
  linked_by uuid NOT NULL,
  linked_as text NOT NULL,
  linked_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT goods_request_links_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT goods_request_links_transfer_key UNIQUE (tenant_id, transfer_id),
  CONSTRAINT goods_request_links_po_key UNIQUE (tenant_id, po_id),
  CONSTRAINT goods_request_links_check CHECK (num_nonnulls(transfer_id, po_id) = 1));--> statement-breakpoint
ALTER TABLE public.goods_request_links ADD CONSTRAINT goods_request_links_branch_id_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.goods_request_links ADD CONSTRAINT goods_request_links_request_id_fk FOREIGN KEY (tenant_id, request_id) REFERENCES public.goods_requests(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.goods_request_links ADD CONSTRAINT goods_request_links_transfer_id_fk FOREIGN KEY (tenant_id, transfer_id) REFERENCES public.depot_transfers(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.goods_request_links ADD CONSTRAINT goods_request_links_po_id_fk FOREIGN KEY (tenant_id, po_id) REFERENCES public.purchase_orders(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.goods_request_links ADD CONSTRAINT goods_request_links_linked_by_fk FOREIGN KEY (tenant_id, linked_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX goods_request_links_request_idx ON public.goods_request_links USING btree (tenant_id, request_id);--> statement-breakpoint
ALTER TABLE public.goods_request_links ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY goods_request_links_read ON public.goods_request_links FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','finance','purchasing','auditor','manager','pharmacist']) AND EXISTS (SELECT 1 FROM public.goods_requests r WHERE r.tenant_id = goods_request_links.tenant_id AND r.id = goods_request_links.request_id));--> statement-breakpoint
GRANT SELECT ON public.goods_request_links TO clinic_app;--> statement-breakpoint
CREATE POLICY goods_request_links_operator_read ON public.goods_request_links FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.goods_request_links', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.goods_request_links TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.goods_request_links', 'branch-scoped', 'inventory', '{owner,admin_pusat,finance,purchasing,auditor,manager,pharmacist}', 'goods_request_link (src/modules/inventory/requests)', 'the asking branch; read with its request');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.goods_request_links', 'never');--> statement-breakpoint
CREATE TRIGGER goods_request_links_no_truncate BEFORE TRUNCATE ON public.goods_request_links FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.goods_request_links ENABLE ALWAYS TRIGGER goods_request_links_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.goods_requests_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a request keeps what was asked and is closed once' USING ERRCODE = '42501';
  END IF;
  IF OLD.state <> 'asked' OR (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.to_branch_id, NEW.needed_by, NEW.note, NEW.command_key, NEW.requested_by, NEW.requested_as, NEW.requested_at) IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.to_branch_id, OLD.needed_by, OLD.note, OLD.command_key, OLD.requested_by, OLD.requested_as, OLD.requested_at) THEN
    RAISE EXCEPTION 'a request keeps what was asked and is closed once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER goods_requests_guard BEFORE UPDATE OR DELETE ON public.goods_requests FOR EACH ROW EXECUTE FUNCTION public.goods_requests_guard();--> statement-breakpoint
ALTER TABLE public.goods_requests ENABLE ALWAYS TRIGGER goods_requests_guard;--> statement-breakpoint
CREATE TRIGGER goods_request_lines_frozen BEFORE UPDATE OR DELETE ON public.goods_request_lines FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.goods_request_lines ENABLE ALWAYS TRIGGER goods_request_lines_frozen;--> statement-breakpoint
CREATE TRIGGER goods_request_links_frozen BEFORE UPDATE OR DELETE ON public.goods_request_links FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.goods_request_links ENABLE ALWAYS TRIGGER goods_request_links_frozen;--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds) VALUES
  ('goods_request', 'Cabang lain meminta barang', '{pharmacist,purchasing}', '{goods_request}'),
  ('goods_request_answered', 'Permintaan barang dijawab', '{pharmacist,manager}', '{goods_request}');--> statement-breakpoint
-- How much of an item the linked transfers and orders bring. A cancelled one brings nothing, a draft PO nothing yet, a PO that was closed short only what came.
CREATE FUNCTION public.goods_request_given(p_tenant uuid, p_request uuid, p_item uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT sum(l.quantity) FROM public.goods_request_links k JOIN public.depot_transfers t ON t.tenant_id = k.tenant_id AND t.id = k.transfer_id AND t.state IN ('sent','received')
                     JOIN public.depot_transfer_lines l ON l.tenant_id = t.tenant_id AND l.transfer_id = t.id WHERE k.tenant_id = p_tenant AND k.request_id = p_request AND l.item_id = p_item), 0)
       + coalesce((SELECT sum(CASE WHEN o.state = 'received' THEN l.received_qty ELSE l.ordered_qty END) FROM public.goods_request_links k JOIN public.purchase_orders o ON o.tenant_id = k.tenant_id AND o.id = k.po_id AND o.state IN ('sent','partially_received','received')
                     JOIN public.purchase_order_lines l ON l.tenant_id = o.tenant_id AND l.po_id = o.id AND l.active WHERE k.tenant_id = p_tenant AND k.request_id = p_request AND l.item_id = p_item), 0)
$$;--> statement-breakpoint
-- asked, part, done, refused, cancelled: "part" and "done" are read from the linked documents, so a cancelled transfer opens the request again by itself.
CREATE FUNCTION public.goods_request_state(r public.goods_requests) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN r.state <> 'asked' THEN r.state
              WHEN NOT EXISTS (SELECT 1 FROM public.goods_request_lines l WHERE l.tenant_id = r.tenant_id AND l.request_id = r.id AND public.goods_request_given(r.tenant_id, r.id, l.item_id) < l.quantity) THEN 'done'
              WHEN EXISTS (SELECT 1 FROM public.goods_request_lines l WHERE l.tenant_id = r.tenant_id AND l.request_id = r.id AND public.goods_request_given(r.tenant_id, r.id, l.item_id) > 0) THEN 'part' ELSE 'asked' END
$$;--> statement-breakpoint
CREATE FUNCTION public.goods_request_create(p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','manager'], 'operations', NULL);
  v_to uuid := NULLIF(p ->> 'to_branch_id', '')::uuid;
  v_by date := NULLIF(p ->> 'needed_by', '')::date;
  v_id uuid;
BEGIN
  IF v_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_to) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_to = a.branch_id THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: same branch' USING ERRCODE = '22023';
  END IF;
  IF v_by < public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp()) OR v_by > public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp()) + 180 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: needed_by' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'lines') > 20
     OR EXISTS (SELECT 1 FROM public.room_lines(p -> 'lines', 'item_id', 'quantity', false) x WHERE NOT EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id = x.id AND i.active)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: lines' USING ERRCODE = '22023';
  END IF;
  -- asked twice for the same goods at the same place: the first one is still open
  IF EXISTS (SELECT 1 FROM public.goods_requests r JOIN public.goods_request_lines l ON l.tenant_id = r.tenant_id AND l.request_id = r.id JOIN public.room_lines(p -> 'lines', 'item_id', 'quantity', false) x ON x.id = l.item_id
              WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND r.to_branch_id IS NOT DISTINCT FROM v_to AND r.state = 'asked' AND public.goods_request_state(r) IN ('asked','part')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: asked_already' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.goods_requests (tenant_id, branch_id, to_branch_id, needed_by, note, command_key, requested_by, requested_as)
    VALUES (a.tenant_id, a.branch_id, v_to, v_by, NULLIF(btrim(coalesce(p ->> 'note', '')), ''), p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END;
  INSERT INTO public.goods_request_lines (tenant_id, branch_id, request_id, item_id, quantity) SELECT a.tenant_id, a.branch_id, v_id, x.id, x.quantity FROM public.room_lines(p -> 'lines', 'item_id', 'quantity', false) x;
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
  VALUES (a.tenant_id, 'goods_request', CASE WHEN v_to IS NULL THEN 'purchasing' ELSE 'pharmacist' END, coalesce(v_to, a.branch_id), 'goods_request', v_id);
  PERFORM public.audit_append('settings_change', 'goods_request', v_id, 'success', 'goods_request_made');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- Who answers: the pharmacist of the branch that is asked and Pembelian; for a request to Pembelian who may write a PO. The row is locked, so two answers wait for each other.
CREATE FUNCTION public.goods_request_open(p_tenant uuid, p_role text, p_branch uuid, p_request uuid) RETURNS public.goods_requests
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r public.goods_requests;
BEGIN
  SELECT * INTO r FROM public.goods_requests x WHERE x.tenant_id = p_tenant AND x.id = p_request FOR UPDATE;
  IF NOT FOUND OR p_role = 'pharmacist' AND r.to_branch_id IS DISTINCT FROM p_branch OR p_role = 'manager' AND (r.to_branch_id IS NOT NULL OR r.branch_id <> p_branch)
     OR p_role IN ('admin_pusat','owner') AND r.to_branch_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: request not found' USING ERRCODE = 'P0002';
  END IF;
  IF public.goods_request_state(r) NOT IN ('asked','part') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: request_answered' USING ERRCODE = '55000';
  END IF;
  RETURN r;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.goods_request_told(r public.goods_requests) RETURNS void
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  UPDATE public.notifications SET settled_at = clock_timestamp() WHERE tenant_id = r.tenant_id AND type = 'goods_request' AND subject_id = r.id AND settled_at IS NULL AND acknowledged_at IS NULL;
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id) VALUES (r.tenant_id, 'goods_request_answered', r.requested_as, r.branch_id, 'goods_request', r.id)
$$;--> statement-breakpoint
-- In the transaction of the transfer or the PO: the document says itself what it brings.
CREATE FUNCTION public.goods_request_link(p_request uuid, p_transfer uuid, p_po uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing','admin_pusat','owner','manager'], 'operations', NULL);
  r public.goods_requests := public.goods_request_open(a.tenant_id, a.role, a.branch_id, p_request);
  v_id uuid;
BEGIN
  IF num_nonnulls(p_transfer, p_po) <> 1
     OR p_transfer IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.depot_transfers t JOIN public.depot_transfer_lines l ON l.tenant_id = t.tenant_id AND l.transfer_id = t.id JOIN public.goods_request_lines q ON q.tenant_id = t.tenant_id AND q.request_id = r.id AND q.item_id = l.item_id
          WHERE t.tenant_id = a.tenant_id AND t.id = p_transfer AND t.kind = 'inter' AND t.state = 'sent' AND t.to_branch_id = r.branch_id AND t.from_branch_id = coalesce(r.to_branch_id, t.from_branch_id))
     OR p_po IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.purchase_orders o JOIN public.purchase_order_lines l ON l.tenant_id = o.tenant_id AND l.po_id = o.id JOIN public.goods_request_lines q ON q.tenant_id = o.tenant_id AND q.request_id = r.id AND q.item_id = l.item_id
          WHERE o.tenant_id = a.tenant_id AND o.id = p_po AND o.state = 'draft' AND o.branch_id = r.branch_id AND r.to_branch_id IS NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: request_mismatch' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.goods_request_links (tenant_id, branch_id, request_id, transfer_id, po_id, linked_by, linked_as) VALUES (a.tenant_id, r.branch_id, r.id, p_transfer, p_po, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: request_answered' USING ERRCODE = '55000';
  END;
  PERFORM public.goods_request_told(r);
  PERFORM public.audit_append('settings_change', 'goods_request', r.id, 'success', 'goods_request_filled');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- Refused with a reason by who is asked (also the rest of a request that was filled in part); taken back by the asking branch.
CREATE FUNCTION public.goods_request_close(p_request uuid, p_outcome text, p_reason text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing','admin_pusat','owner','manager'], 'operations', NULL);
  r public.goods_requests;
BEGIN
  IF p_outcome = 'cancelled' THEN
    SELECT * INTO r FROM public.goods_requests x WHERE x.tenant_id = a.tenant_id AND x.id = p_request AND a.role IN ('pharmacist','manager') AND x.branch_id = a.branch_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: request not found' USING ERRCODE = 'P0002';
    END IF;
    IF public.goods_request_state(r) NOT IN ('asked','part') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: request_answered' USING ERRCODE = '55000';
    END IF;
  ELSIF p_outcome = 'refused' THEN
    IF a.role = 'manager' THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: role may not refuse' USING ERRCODE = '42501';
    END IF;
    IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
    END IF;
    r := public.goods_request_open(a.tenant_id, a.role, a.branch_id, p_request);
  ELSE
    RAISE EXCEPTION 'ERR_INVALID_INPUT: outcome' USING ERRCODE = '22023';
  END IF;
  UPDATE public.goods_requests SET state = p_outcome, reason = CASE WHEN p_outcome = 'refused' THEN btrim(p_reason) END, closed_by = a.staff_id, closed_as = a.role, closed_at = clock_timestamp() WHERE tenant_id = a.tenant_id AND id = r.id;
  IF p_outcome = 'refused' THEN
    PERFORM public.goods_request_told(r);
  ELSE
    UPDATE public.notifications SET settled_at = clock_timestamp() WHERE tenant_id = r.tenant_id AND type = 'goods_request' AND subject_id = r.id AND settled_at IS NULL AND acknowledged_at IS NULL;
  END IF;
  PERFORM public.audit_append('settings_change', 'goods_request', r.id, 'success', 'goods_request_' || p_outcome);
  RETURN p_outcome;
END
$$;--> statement-breakpoint
-- Quantities only: no price, no patient. A branch role reads what its branch asked and what is asked of it.
CREATE FUNCTION public.goods_request_list(p_request uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'state', x.state, 'branch_id', r.branch_id, 'branch', b.name, 'to_branch_id', r.to_branch_id, 'to_branch', t.name, 'needed_by', r.needed_by, 'note', r.note, 'reason', r.reason,
      'requested_at', r.requested_at, 'closed_at', r.closed_at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.requested_by),
      'own', a.role IN ('pharmacist','manager') AND r.branch_id = a.branch_id,
      'answers', x.state IN ('asked','part') AND CASE WHEN r.to_branch_id IS NULL THEN a.role IN ('purchasing','admin_pusat','owner') OR a.role = 'manager' AND r.branch_id = a.branch_id ELSE a.role = 'purchasing' OR a.role = 'pharmacist' AND r.to_branch_id = a.branch_id END,
      'lines', (SELECT jsonb_agg(jsonb_build_object('item_id', l.item_id, 'name', lb.name, 'unit', i.unit, 'quantity', l.quantity, 'given', public.goods_request_given(r.tenant_id, r.id, l.item_id)) ORDER BY lb.name, l.id)
                  FROM public.goods_request_lines l JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb WHERE l.tenant_id = r.tenant_id AND l.request_id = r.id),
      'links', coalesce((SELECT jsonb_agg(jsonb_build_object('transfer_id', k.transfer_id, 'po_id', k.po_id, 'number', o.number, 'state', coalesce(d.state, o.state), 'at', k.linked_at) ORDER BY k.linked_at, k.id)
                  FROM public.goods_request_links k LEFT JOIN public.depot_transfers d ON d.tenant_id = k.tenant_id AND d.id = k.transfer_id LEFT JOIN public.purchase_orders o ON o.tenant_id = k.tenant_id AND o.id = k.po_id WHERE k.tenant_id = r.tenant_id AND k.request_id = r.id), '[]'::jsonb))
      ORDER BY r.needed_by NULLS LAST, r.requested_at, r.id)
    FROM public.goods_requests r JOIN public.branches b ON b.tenant_id = r.tenant_id AND b.id = r.branch_id LEFT JOIN public.branches t ON t.tenant_id = r.tenant_id AND t.id = r.to_branch_id CROSS JOIN LATERAL (SELECT public.goods_request_state(r) AS state) x
   WHERE r.tenant_id = a.tenant_id AND (p_request IS NULL OR r.id = p_request) AND public.transfer_readable(r.tenant_id, r.branch_id, coalesce(r.to_branch_id, r.branch_id))
     AND (a.role NOT IN ('pharmacist','manager') OR a.branch_id IN (r.branch_id, r.to_branch_id))
     AND (p_request IS NOT NULL OR x.state IN ('asked','part') OR r.requested_at > clock_timestamp() - interval '60 days')), '[]'::jsonb);
END
$$;--> statement-breakpoint
-- What lies free and fit at the other branches, for who may ask: a figure and the first expiry, no price and no patient.
CREATE FUNCTION public.goods_elsewhere() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
BEGIN
  IF a.role NOT IN ('pharmacist','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not ask for goods' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id) FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id <> a.branch_id), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'name', lb.name, 'unit', i.unit, 'here', public.stock_free(a.tenant_id, a.branch_id, i.id)) ORDER BY lb.name, i.id)
        FROM public.stock_items i CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb WHERE i.tenant_id = a.tenant_id AND i.active), '[]'::jsonb),
    'stock', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', x.item_id, 'branch_id', x.branch_id, 'free', x.free, 'expiry', x.expiry)) FROM (
        SELECT b.item_id, b.branch_id, min(b.expiry) AS expiry, public.stock_free(a.tenant_id, b.branch_id, b.item_id) AS free
          FROM public.stock_batches b JOIN public.batch_holdings h ON h.tenant_id = b.tenant_id AND h.batch_id = b.id AND h.quantity > 0 JOIN public.depots d ON d.tenant_id = h.tenant_id AND d.id = h.depot_id AND d.kind <> 'ruang'
         WHERE b.tenant_id = a.tenant_id AND b.branch_id <> a.branch_id AND b.quantity > 0 AND public.stock_unfit_reason(b) IS NULL GROUP BY b.item_id, b.branch_id) x WHERE x.free > 0), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.goods_request_given(uuid, uuid, uuid), public.goods_request_state(public.goods_requests), public.goods_request_open(uuid, text, uuid, uuid), public.goods_request_told(public.goods_requests), public.goods_request_create(text, jsonb), public.goods_request_link(uuid, uuid, uuid), public.goods_request_close(uuid, text, text), public.goods_request_list(uuid), public.goods_elsewhere() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.goods_request_create(text, jsonb), public.goods_request_link(uuid, uuid, uuid), public.goods_request_close(uuid, text, text), public.goods_request_list(uuid), public.goods_elsewhere() TO clinic_app;
