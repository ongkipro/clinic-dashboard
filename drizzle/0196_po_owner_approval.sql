-- 0196 (R3): a purchase order at or above SET-43 "po_owner" waits for the owner before it can be sent (SET-43, 19 §5; owner decision
-- 2026-12-23), and the facts of one approval for the Persetujuan detail (FLOW-01, PR-37, UX-26).
-- Also approval_manager_decides_disposal: the manager's queue leaves out a disposal only someone else may approve.
-- Expand-only: one table, one approval type, new functions and triggers. No existing function is replaced; orders already sent are
-- not touched (the gate acts on draft → sent only).
-- The previous image runs on it: its Kirim at or above the limit is refused with its own copy (ERR_FORBIDDEN, the stricter rule the owner
-- decided); it has no way to ask, so such a draft waits for this image. Everything below the limit works as before.

-- ── The request of one PO ──────────────────────────────────────────────────────────────────────────────────────
-- What the owner decides: the lines, quantities, prices, arrival date and note of that moment (branch, supplier and number are frozen
-- by purchase_orders_guard). A PO has at most one live request (pending or approved);
-- any change of the draft ends it (pending → cancelled, approved → superseded), so a changed PO is asked again.
CREATE TABLE "purchase_order_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"po_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"owner_from" bigint NOT NULL,
	"lines" jsonb NOT NULL,
	"expected_date" text,
	"note" text,
	"state" text DEFAULT 'pending' NOT NULL,
	"approval_id" uuid NOT NULL,
	"command_key" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_as" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "purchase_order_requests_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "purchase_order_requests_approval_key" UNIQUE("tenant_id","approval_id"),
	CONSTRAINT "purchase_order_requests_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "purchase_order_requests_check" CHECK ("purchase_order_requests"."amount" between 0 and 1000000000000000000 and "purchase_order_requests"."owner_from" between 0 and "purchase_order_requests"."amount"
      and jsonb_typeof("purchase_order_requests"."lines") = 'array' and "purchase_order_requests"."state" in ('pending','approved','rejected','cancelled','superseded')
      and ("purchase_order_requests"."state" = 'pending') = ("purchase_order_requests"."closed_at" is null) and "purchase_order_requests"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and "purchase_order_requests"."requested_as" in ('purchasing','admin_pusat','manager'))
);
--> statement-breakpoint
ALTER TABLE "purchase_order_requests" ADD CONSTRAINT "purchase_order_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_requests" ADD CONSTRAINT "purchase_order_requests_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_requests" ADD CONSTRAINT "purchase_order_requests_po_fk" FOREIGN KEY ("tenant_id","po_id") REFERENCES "public"."purchase_orders"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_requests" ADD CONSTRAINT "purchase_order_requests_approval_fk" FOREIGN KEY ("tenant_id","approval_id") REFERENCES "public"."approvals"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_order_requests" ADD CONSTRAINT "purchase_order_requests_by_fk" FOREIGN KEY ("tenant_id","requested_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_order_requests_live_key" ON "purchase_order_requests" USING btree ("tenant_id","po_id") WHERE "purchase_order_requests"."state" in ('pending','approved');--> statement-breakpoint
CREATE INDEX "purchase_order_requests_po_idx" ON "purchase_order_requests" USING btree ("tenant_id","po_id","requested_at");--> statement-breakpoint

-- Same readers as the PO itself; what was asked (amounts, prices, date, note) is not granted (money readers go through the definers below, as unit_cost).
ALTER TABLE public.purchase_order_requests ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY purchase_order_requests_read ON public.purchase_order_requests FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.stock_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT (id, tenant_id, branch_id, po_id, state, approval_id, command_key, requested_by, requested_as, requested_at, closed_at) ON public.purchase_order_requests TO clinic_app;--> statement-breakpoint
CREATE POLICY purchase_order_requests_operator_read ON public.purchase_order_requests FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.purchase_order_requests', tenant_id, id));--> statement-breakpoint
GRANT SELECT (id, tenant_id, branch_id, po_id, state, approval_id, command_key, requested_by, requested_as, requested_at, closed_at) ON public.purchase_order_requests TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER purchase_order_requests_no_truncate BEFORE TRUNCATE ON public.purchase_order_requests FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.purchase_order_requests ENABLE ALWAYS TRIGGER purchase_order_requests_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.purchase_order_requests', 'branch-scoped', 'purchasing', '{owner,admin_pusat,finance,purchasing,auditor,manager,pharmacist}', 'payables definers (src/modules/purchasing)', 'the ordering branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.purchase_order_requests', 'personal');--> statement-breakpoint

-- The approval type. The owner decides and never requests: the requester is never the approver (19 §5 fixed rules, PR-37), and with one
-- owner their own request could never be decided.
INSERT INTO public.approval_types (key, label, requester_roles, approver_roles, owner_self) VALUES
  ('purchase_order', 'Pembelian (PO)', '{purchasing,admin_pusat,manager}', '{owner}', false);--> statement-breakpoint

-- Requests: never deleted; opened pending; the request frozen; pending → approved | rejected | cancelled, approved → superseded.
CREATE FUNCTION public.purchase_order_requests_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'purchase order requests are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'pending' OR NOT EXISTS (SELECT 1 FROM public.purchase_orders po WHERE po.tenant_id = NEW.tenant_id AND po.id = NEW.po_id
                                                AND po.branch_id = NEW.branch_id AND po.state = 'draft') THEN
      RAISE EXCEPTION 'a request opens pending for a draft purchase order of its branch' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF to_jsonb(NEW) - 'state' - 'closed_at' IS DISTINCT FROM to_jsonb(OLD) - 'state' - 'closed_at'
     OR NOT (OLD.state = 'pending' AND NEW.state IN ('approved','rejected','cancelled') OR OLD.state = 'approved' AND NEW.state = 'superseded') THEN
    RAISE EXCEPTION 'a request is decided once and keeps what was asked' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.purchase_order_requests_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER purchase_order_requests_guard BEFORE INSERT OR UPDATE OR DELETE ON public.purchase_order_requests FOR EACH ROW EXECUTE FUNCTION public.purchase_order_requests_guard();--> statement-breakpoint
ALTER TABLE public.purchase_order_requests ENABLE ALWAYS TRIGGER purchase_order_requests_guard;--> statement-breakpoint

-- ── The rule ───────────────────────────────────────────────────────────────────────────────────────────────────
-- The PO total as every PO screen shows it (po_json).
CREATE FUNCTION public.po_total(p_tenant uuid, p_po uuid) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(round(l.ordered_qty * l.unit_price)), 0)::bigint FROM public.purchase_order_lines l WHERE l.tenant_id = p_tenant AND l.po_id = p_po AND l.active
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.po_total(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- "PO perlu owner mulai" in force at p_at; a stored value without the field falls back to the registry default, never to "no limit".
CREATE FUNCTION public.po_owner_from(p_at timestamptz) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((public.setting_value_at('SET-43', NULL, p_at) ->> 'po_owner')::bigint, (public.setting_default('SET-43') ->> 'po_owner')::bigint)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.po_owner_from(timestamptz) FROM PUBLIC;--> statement-breakpoint

-- The gate, in the data: draft → sent of a PO at or above the limit needs its approved request, whichever command sends it, with the
-- approved date and note also when the same update changes them (a change of the lines or of the draft ended the request before) (after
-- purchase_orders_guard by name, so the actor lock is held).
CREATE FUNCTION public.purchase_orders_owner_gate() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_total bigint := public.po_total(NEW.tenant_id, NEW.id);
BEGIN
  IF v_total >= public.po_owner_from(clock_timestamp())
     AND NOT EXISTS (SELECT 1 FROM public.purchase_order_requests r WHERE r.tenant_id = NEW.tenant_id AND r.po_id = NEW.id AND r.state = 'approved' AND r.amount = v_total
                       AND (r.expected_date, r.note) IS NOT DISTINCT FROM (NEW.expected_date, NEW.note)) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: po_owner_approval' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.purchase_orders_owner_gate() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER purchase_orders_owner_gate BEFORE UPDATE OF state ON public.purchase_orders FOR EACH ROW WHEN (OLD.state = 'draft' AND NEW.state = 'sent') EXECUTE FUNCTION public.purchase_orders_owner_gate();--> statement-breakpoint
ALTER TABLE public.purchase_orders ENABLE ALWAYS TRIGGER purchase_orders_owner_gate;--> statement-breakpoint

-- End the live request of a PO: a pending one is cancelled through its approval (purchase_order_request_sync closes the row), an
-- approved one is superseded (its approval stays as decided). Approvals are cancelled as catalog_review_sync does (0055).
CREATE FUNCTION public.po_request_end(p_tenant uuid, p_po uuid, p_approved boolean) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r public.purchase_order_requests;
BEGIN
  SELECT * INTO r FROM public.purchase_order_requests x WHERE x.tenant_id = p_tenant AND x.po_id = p_po AND x.state IN ('pending','approved') FOR UPDATE;
  IF NOT FOUND OR r.state = 'approved' AND NOT p_approved THEN
    RETURN;
  END IF;
  IF r.state = 'approved' THEN
    UPDATE public.purchase_order_requests SET state = 'superseded', closed_at = clock_timestamp() WHERE tenant_id = r.tenant_id AND id = r.id;
    PERFORM public.audit_append('settings_change', 'purchase_order', p_po, 'success', 'po_approval_superseded');
    RETURN;
  END IF;
  UPDATE public.approvals SET state = 'cancelled', decided_by = public.app_staff_id(), decided_as = public.app_acting_role(), decided_at = clock_timestamp()
   WHERE tenant_id = r.tenant_id AND id = r.approval_id AND state = 'pending';
  PERFORM public.audit_append('approval', 'approval', r.approval_id, 'success', 'approval_cancelled');
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (r.tenant_id, r.branch_id, 'ApprovalDecided', 'approval', r.approval_id,
          jsonb_build_object('approval_type', 'purchase_order', 'outcome', 'cancelled', 'subject_kind', 'purchase_order_request', 'subject_id', r.id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.po_request_end(uuid, uuid, boolean) FROM PUBLIC;--> statement-breakpoint

-- A real change of the draft ends its request (po_save writes every line again; only changed values fire these).
CREATE FUNCTION public.purchase_order_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'purchase_order_lines' THEN
    PERFORM public.po_request_end(NEW.tenant_id, (to_jsonb(NEW) ->> 'po_id')::uuid, true);
  ELSE
    -- a sent or cancelled order keeps its approved request as evidence; a request still waiting is closed
    PERFORM public.po_request_end(NEW.tenant_id, NEW.id, OLD.state = NEW.state);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.purchase_order_changed() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER purchase_order_lines_added AFTER INSERT ON public.purchase_order_lines FOR EACH ROW EXECUTE FUNCTION public.purchase_order_changed();--> statement-breakpoint
ALTER TABLE public.purchase_order_lines ENABLE ALWAYS TRIGGER purchase_order_lines_added;--> statement-breakpoint
CREATE TRIGGER purchase_order_lines_changed AFTER UPDATE ON public.purchase_order_lines FOR EACH ROW
  WHEN ((OLD.ordered_qty, OLD.unit_price, OLD.active) IS DISTINCT FROM (NEW.ordered_qty, NEW.unit_price, NEW.active)) EXECUTE FUNCTION public.purchase_order_changed();--> statement-breakpoint
ALTER TABLE public.purchase_order_lines ENABLE ALWAYS TRIGGER purchase_order_lines_changed;--> statement-breakpoint
CREATE TRIGGER purchase_orders_changed AFTER UPDATE ON public.purchase_orders FOR EACH ROW
  WHEN (OLD.state = 'draft' AND (OLD.state, OLD.expected_date, OLD.note) IS DISTINCT FROM (NEW.state, NEW.expected_date, NEW.note)) EXECUTE FUNCTION public.purchase_order_changed();--> statement-breakpoint
ALTER TABLE public.purchase_orders ENABLE ALWAYS TRIGGER purchase_orders_changed;--> statement-breakpoint

-- ── Minta Persetujuan ──────────────────────────────────────────────────────────────────────────────────────────
-- Purchasing, admin pusat or the branch's manager ask for a draft at or above the limit. Returns {request_id, approval_id}.
CREATE FUNCTION public.po_request_approval(p_key text, p_po uuid, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['purchasing','admin_pusat','manager'], 'operations', NULL);
  po public.purchase_orders := public.po_locked(a.tenant_id, a.branch_id, p_po);
  v_total bigint := public.po_total(a.tenant_id, p_po);
  v_from bigint := public.po_owner_from(clock_timestamp());
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR length(coalesce(p_note, '')) > 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: request' USING ERRCODE = '22023';
  END IF;
  IF po.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: purchase order %', po.state USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id AND l.active) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: empty_purchase_order' USING ERRCODE = '22023'; -- with a limit of 0 an empty order reaches it too
  END IF;
  IF v_total < v_from THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: po_approval_not_needed' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.purchase_order_requests r WHERE r.tenant_id = po.tenant_id AND r.po_id = po.id AND r.state IN ('pending','approved')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: po_already_requested' USING ERRCODE = '55000';
  END IF;
  v_approval := public.approval_request('purchase_order', 'purchase_order_request', v_id, p_note, po.branch_id, v_total);
  BEGIN
    INSERT INTO public.purchase_order_requests (id, tenant_id, branch_id, po_id, amount, owner_from, lines, expected_date, note, approval_id, command_key, requested_by, requested_as)
    VALUES (v_id, po.tenant_id, po.branch_id, po.id, v_total, v_from,
            (SELECT jsonb_agg(jsonb_build_object('item_id', l.item_id, 'quantity', l.ordered_qty, 'unit_price', l.unit_price) ORDER BY l.item_id)
               FROM public.purchase_order_lines l WHERE l.tenant_id = po.tenant_id AND l.po_id = po.id AND l.active),
            po.expected_date, po.note, v_approval, p_key, a.staff_id, a.role);
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a request with this key exists' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'purchase_order', po.id, 'success', 'po_approval_requested');
  RETURN jsonb_build_object('request_id', v_id, 'approval_id', v_approval);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.po_request_approval(text, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.po_request_approval(text, uuid, text) TO clinic_app;--> statement-breakpoint

-- The decision closes the request (as stock_count_sync). Sending stays a separate step of the buyer.
CREATE FUNCTION public.purchase_order_request_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.type <> 'purchase_order' OR NEW.subject_kind <> 'purchase_order_request' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  UPDATE public.purchase_order_requests SET state = NEW.state, closed_at = clock_timestamp()
   WHERE tenant_id = NEW.tenant_id AND approval_id = NEW.id AND state = 'pending';
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.purchase_order_request_sync() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER approvals_purchase_order_request_sync AFTER UPDATE OF state ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.purchase_order_request_sync();--> statement-breakpoint
ALTER TABLE public.approvals ENABLE ALWAYS TRIGGER approvals_purchase_order_request_sync;--> statement-breakpoint

-- For the PO page: whether this draft needs the owner now, who may ask, and the newest request with its decision (`own`: asked by the
-- caller, who never decides it). Amounts for cost
-- readers only.
CREATE FUNCTION public.po_approval_get(p_po uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  po public.purchase_orders;
  v_from bigint := public.po_owner_from(clock_timestamp());
  v_money boolean;
BEGIN
  SELECT * INTO po FROM public.purchase_orders x WHERE x.tenant_id = a.tenant_id AND x.id = p_po;
  IF NOT FOUND OR NOT public.stock_readable(po.tenant_id, po.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: purchase order not found' USING ERRCODE = 'P0002';
  END IF;
  v_money := public.stock_cost_readable(po.tenant_id, po.branch_id);
  RETURN jsonb_build_object(
    'needed', po.state = 'draft' AND public.po_total(po.tenant_id, po.id) >= v_from,
    'can_request', a.role IN ('purchasing','admin_pusat','manager'),
    'owner_from', CASE WHEN v_money THEN v_from END,
    'request', (SELECT jsonb_build_object('state', r.state, 'approval_id', r.approval_id, 'amount', CASE WHEN v_money THEN r.amount END, 'requested_at', r.requested_at,
                         'own', r.requested_by = a.staff_id, 'requested_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.requested_by),
                         'decided_at', ap.decided_at, 'decided_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = ap.tenant_id AND s.id = ap.decided_by),
                         'decision_reason', ap.decision_reason)
                  FROM public.purchase_order_requests r JOIN public.approvals ap ON ap.tenant_id = r.tenant_id AND ap.id = r.approval_id
                 WHERE r.tenant_id = po.tenant_id AND r.po_id = po.id ORDER BY r.requested_at DESC, r.id DESC LIMIT 1));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.po_approval_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.po_approval_get(uuid) TO clinic_app;--> statement-breakpoint

-- A manager approves a disposal below the owner level that they did not witness (stock_disposal_sync refuses the rest): the inbox and the
-- detail read it, as approval_manager_decides_shift (0101).
CREATE FUNCTION public.approval_manager_decides_disposal(p_approval uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT d.level <> 'owner' AND d.witness_id <> public.app_staff_id()
                     FROM public.approvals ap JOIN public.stock_disposals d ON d.tenant_id = ap.tenant_id AND d.approval_id = ap.id
                    WHERE ap.tenant_id = public.app_tenant_id() AND ap.id = p_approval AND ap.type = 'disposal'), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.approval_manager_decides_disposal(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.approval_manager_decides_disposal(uuid) TO clinic_app;--> statement-breakpoint

-- ── What one approval decides (FLOW-01) ────────────────────────────────────────────────────────────────────────
-- The record behind an approval with its old and new values, for the staff who may decide its type or who asked it, and only an
-- approval they may read (approvals_read). Names items, batches, staff, tagihan numbers and money; never a patient or clinical text.
-- NULL: not readable, or no record behind it. Catalog reviews and record corrections keep their own readers (0055, 0071).
CREATE FUNCTION public.approval_subject(p_approval uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
    WHEN 'stock_count' THEN
      -- valued as a disposal is (0165): the last unit cost of the item at the branch; the value for cost readers only (stock_cost_readable)
      SELECT jsonb_build_object('count_id', c.id, 'started_at', c.started_at, 'threshold_pct', c.threshold_pct, 'total', count(l.id),
               'lines', coalesce(jsonb_agg(jsonb_build_object('name', lb.name, 'unit', i.unit, 'batch_no', b.batch_no, 'expiry', b.expiry, 'depot', dp.name,
                          'system_qty', l.system_qty, 'counted_qty', l.counted_qty, 'uncosted', sc.last_unit_cost IS NULL,
                          'value', CASE WHEN public.stock_cost_readable(c.tenant_id, c.branch_id) THEN round((l.counted_qty - l.system_qty) * sc.last_unit_cost)::bigint END)
                          ORDER BY lb.name, b.expiry, l.id) FILTER (WHERE l.counted_qty <> l.system_qty), '[]'::jsonb))
        INTO v FROM public.stock_counts c JOIN public.stock_count_lines l ON l.tenant_id = c.tenant_id AND l.count_id = c.id
        JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
        LEFT JOIN public.depots dp ON dp.tenant_id = l.tenant_id AND dp.id = l.depot_id
        LEFT JOIN public.stock_costs sc ON sc.tenant_id = c.tenant_id AND sc.branch_id = c.branch_id AND sc.item_id = l.item_id
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id GROUP BY c.id, c.started_at, c.threshold_pct;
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
      SELECT jsonb_build_object('refund_id', r.id, 'number', i.number, 'item', cv.name, 'line_total', l.line_total,
               -- the patient's money left on this item, other waiting refunds taken off (as refund_request counts its room)
               'held', public.kasir_line_paid(l.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(l.tenant_id, l.id) + CASE WHEN r.state IN ('requested','approved') THEN r.amount ELSE 0 END)
        INTO v FROM public.refunds r JOIN public.invoices i ON i.tenant_id = r.tenant_id AND i.id = r.invoice_id
        JOIN public.invoice_lines l ON l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id
        JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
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
    WHEN 'payout_batch' THEN
      SELECT jsonb_build_object('batch_id', b.id, 'period', b.period_key, 'recipients', count(l.id), 'gross', coalesce(sum(l.gross), 0),
               'adjustments', coalesce(sum(l.adjustments), 0), 'net', coalesce(sum(l.net_payable), 0),
               'previous', (SELECT jsonb_build_object('period', p.period_key, 'net', (SELECT coalesce(sum(pl.net_payable), 0) FROM public.payout_batch_lines pl WHERE pl.tenant_id = p.tenant_id AND pl.batch_id = p.id))
                              FROM public.payout_batches p WHERE p.tenant_id = b.tenant_id AND p.period_key < b.period_key AND p.state IN ('approved','paid')
                             ORDER BY p.period_key DESC LIMIT 1))
        INTO v FROM public.payout_batches b LEFT JOIN public.payout_batch_lines l ON l.tenant_id = b.tenant_id AND l.batch_id = b.id
       WHERE b.tenant_id = ap.tenant_id AND b.id = ap.subject_id GROUP BY b.tenant_id, b.id, b.period_key;
    WHEN 'commission_sale_attribution' THEN
      SELECT jsonb_build_object('invoice_id', i.id, 'number', i.number, 'closing', cn.display_name, 'guiding', gn.display_name, 'closing_before', co.display_name, 'guiding_before', go.display_name)
        INTO v FROM public.commission_sale_attributions n JOIN public.invoices i ON i.tenant_id = n.tenant_id AND i.id = n.invoice_id
        LEFT JOIN LATERAL (SELECT * FROM public.commission_sale_attributions o WHERE o.tenant_id = n.tenant_id AND o.invoice_id = n.invoice_id AND o.id <> n.id
                              AND (n.state = 'pending_approval' AND o.state = 'active' OR n.state <> 'pending_approval' AND o.state IN ('active','superseded') AND o.attributed_at < n.attributed_at)
                            ORDER BY o.attributed_at DESC, o.id DESC LIMIT 1) o ON true
        LEFT JOIN public.staff cn ON cn.tenant_id = n.tenant_id AND cn.id = n.closing_bc_staff_id LEFT JOIN public.staff gn ON gn.tenant_id = n.tenant_id AND gn.id = n.guiding_bc_staff_id
        LEFT JOIN public.staff co ON co.tenant_id = n.tenant_id AND co.id = o.closing_bc_staff_id LEFT JOIN public.staff go ON go.tenant_id = n.tenant_id AND go.id = o.guiding_bc_staff_id
       WHERE n.tenant_id = ap.tenant_id AND n.id = ap.subject_id AND n.approval_id = ap.id;
    WHEN 'guiding_bc_assignment' THEN
      SELECT jsonb_build_object('patient_id', cp.patient_id, 'guiding', gn.display_name, 'guiding_before', go.display_name)
        INTO v FROM public.guiding_bc_assignments n JOIN public.care_plans cp ON cp.tenant_id = n.tenant_id AND cp.id = n.care_plan_id
        LEFT JOIN LATERAL (SELECT * FROM public.guiding_bc_assignments o WHERE o.tenant_id = n.tenant_id AND o.care_plan_id = n.care_plan_id AND o.id <> n.id
                              AND (n.state = 'pending_approval' AND o.state = 'active' OR n.state <> 'pending_approval' AND o.state IN ('active','superseded') AND o.assigned_at < n.assigned_at)
                            ORDER BY o.assigned_at DESC, o.id DESC LIMIT 1) o ON true
        LEFT JOIN public.staff gn ON gn.tenant_id = n.tenant_id AND gn.id = n.staff_id LEFT JOIN public.staff go ON go.tenant_id = n.tenant_id AND go.id = o.staff_id
       WHERE n.tenant_id = ap.tenant_id AND n.id = ap.subject_id AND n.approval_id = ap.id;
    WHEN 'setting_version' THEN
      SELECT CASE WHEN x.state IN ('active','superseded') THEN x.effective_from - interval '1 microsecond' ELSE coalesce(ap.decided_at, clock_timestamp()) END
        INTO v_at FROM public.setting_versions x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.subject_id;
      SELECT jsonb_build_object('key', x.key, 'branch_id', x.branch_id, 'value', x.value, 'before', public.setting_value_at(x.key, x.branch_id, v_at))
        INTO v FROM public.setting_versions x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.subject_id AND x.approval_id = ap.id;
    WHEN 'letter_correction' THEN
      SELECT jsonb_build_object('letter_id', c.letter_id) INTO v FROM public.medical_letter_corrections c
       WHERE c.tenant_id = ap.tenant_id AND c.id = ap.subject_id AND c.approval_id = ap.id;
    ELSE
      RETURN NULL;
  END CASE;
  RETURN v || jsonb_build_object('kind', ap.subject_kind);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.approval_subject(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.approval_subject(uuid) TO clinic_app;
