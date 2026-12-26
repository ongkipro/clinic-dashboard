-- 0522_slow_goods: wgoods (GF-8). Lambat dan Hampir Kedaluwarsa: goods that do not move or will not be used up before their expiry at the rate of stock_use_rates (0503), and one decision per batch. Expand-only.
CREATE TABLE public.stock_batch_decisions (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL CONSTRAINT stock_batch_decisions_tenant_id_tenants_id_fk REFERENCES public.tenants(id) ON DELETE restrict,
  branch_id uuid NOT NULL,
  item_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  action text NOT NULL,
  until date NOT NULL,
  note text,
  command_key text NOT NULL,
  decided_by uuid NOT NULL,
  decided_as text NOT NULL,
  decided_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT stock_batch_decisions_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT stock_batch_decisions_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT stock_batch_decisions_check CHECK (action IN ('first','send','return','promo','leave') AND (note IS NULL OR length(btrim(note)) BETWEEN 3 AND 300) AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$'));--> statement-breakpoint
ALTER TABLE public.stock_batch_decisions ADD CONSTRAINT stock_batch_decisions_branch_id_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_batch_decisions ADD CONSTRAINT stock_batch_decisions_item_id_fk FOREIGN KEY (tenant_id, item_id) REFERENCES public.stock_items(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_batch_decisions ADD CONSTRAINT stock_batch_decisions_batch_id_fk FOREIGN KEY (tenant_id, batch_id) REFERENCES public.stock_batches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.stock_batch_decisions ADD CONSTRAINT stock_batch_decisions_decided_by_fk FOREIGN KEY (tenant_id, decided_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX stock_batch_decisions_batch_idx ON public.stock_batch_decisions USING btree (tenant_id, batch_id, decided_at);--> statement-breakpoint
ALTER TABLE public.stock_batch_decisions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY stock_batch_decisions_read ON public.stock_batch_decisions FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','finance','purchasing','auditor','manager','pharmacist']) AND public.stock_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.stock_batch_decisions TO clinic_app;--> statement-breakpoint
CREATE POLICY stock_batch_decisions_operator_read ON public.stock_batch_decisions FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.stock_batch_decisions', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.stock_batch_decisions TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.stock_batch_decisions', 'branch-scoped', 'inventory', '{owner,admin_pusat,finance,purchasing,auditor,manager,pharmacist}', 'stock_batch_decide (src/modules/inventory/slow)', 'branch of the batch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_batch_decisions', 'config');--> statement-breakpoint
CREATE TRIGGER stock_batch_decisions_no_truncate BEFORE TRUNCATE ON public.stock_batch_decisions FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_batch_decisions ENABLE ALWAYS TRIGGER stock_batch_decisions_no_truncate;--> statement-breakpoint
CREATE TRIGGER stock_batch_decisions_frozen BEFORE UPDATE OR DELETE ON public.stock_batch_decisions FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_batch_decisions ENABLE ALWAYS TRIGGER stock_batch_decisions_frozen;--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('stock_promo_wish', 'Usulan promo untuk stok yang lambat', '{marketing}', '{stock_promo_wish}', false),
  ('stock_use_first', 'Barang yang perlu didahulukan', '{manager}', '{stock_item}', false);--> statement-breakpoint
CREATE FUNCTION public.stock_plain_cosmetic(p_tenant uuid, p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT public.registration_class(i.registration_no) = 'kosmetik' AND NOT i.toxin AND i.vial_size IS NULL AND NOT public.pharmacy_special(i.tenant_id, i.catalog_item_id) FROM public.stock_items i WHERE i.tenant_id = p_tenant AND i.id = p_item), false)
     AND coalesce(public.stock_item_group(p_tenant, p_item, clock_timestamp()), 'cosmetic') = 'cosmetic'
$$;--> statement-breakpoint
-- Every fit batch of the branch: how long the item stands still, and what of this batch is left on its last day when the earlier batches go first.
CREATE FUNCTION public.stock_slow_rows(p_tenant uuid, p_branch uuid) RETURNS TABLE(batch_id uuid, item_id uuid, batch_no text, expiry date, quantity numeric, idle integer, days_left integer, weekly numeric, left_over numeric)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH t AS (SELECT public.stock_local_date(p_tenant, p_branch, clock_timestamp()) AS d),
  b AS (SELECT x.id, x.item_id, x.batch_no, x.expiry, h.q, sum(h.q) OVER (PARTITION BY x.item_id ORDER BY x.expiry, x.id) AS upto
          FROM public.stock_batches x CROSS JOIN LATERAL (SELECT sum(y.quantity) AS q FROM public.batch_holdings y WHERE y.tenant_id = x.tenant_id AND y.batch_id = x.id) h
         WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND h.q > 0 AND public.stock_unfit_reason(x) IS NULL),
  came AS (SELECT x.item_id, max(x.received_at) AS at FROM public.stock_batches x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.item_id IN (SELECT b.item_id FROM b) GROUP BY x.item_id),
  moved AS (SELECT m.item_id, max(m.created_at) AS at FROM public.stock_movements m WHERE m.tenant_id = p_tenant AND m.branch_id = p_branch AND m.item_id IN (SELECT b.item_id FROM b)
               AND (m.kind IN ('dispense','consume') OR m.kind = 'waste' AND EXISTS (SELECT 1 FROM public.stock_outs o WHERE o.tenant_id = m.tenant_id AND o.id = m.source_id AND o.reason = 'clinic_use')) GROUP BY m.item_id),
  est AS (SELECT l.item_id, max(c.consumed_at) AS at FROM public.material_consumption_lines l JOIN public.material_consumptions c ON c.tenant_id = l.tenant_id AND c.id = l.consumption_id WHERE l.tenant_id = p_tenant AND l.branch_id = p_branch AND l.estimated GROUP BY l.item_id)
  SELECT b.id, b.item_id, b.batch_no, b.expiry, b.q, greatest(0, floor(extract(epoch FROM clock_timestamp() - greatest(k.at, m.at, e.at)) / 86400))::integer, b.expiry - t.d, r.weekly,
         greatest(0, least(b.q, b.upto - coalesce(r.weekly, 0) * (b.expiry - t.d) / 7))
    FROM b CROSS JOIN t JOIN came k ON k.item_id = b.item_id LEFT JOIN moved m ON m.item_id = b.item_id LEFT JOIN est e ON e.item_id = b.item_id LEFT JOIN public.stock_use_rates(p_tenant, p_branch, clock_timestamp()) r ON r.item_id = b.item_id
$$;--> statement-breakpoint
-- Shown: still for 30 days or more, or ending within a year with something left over. The value only for who may read stock value.
CREATE FUNCTION public.stock_slow_list(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
  v_money boolean := a.role <> 'pharmacist' AND public.stock_cost_readable(a.tenant_id, v_branch);
  v_today date := public.stock_local_date(a.tenant_id, v_branch, clock_timestamp());
BEGIN
  IF NOT public.stock_readable(a.tenant_id, v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'branch_id', v_branch, 'today', v_today, 'may_decide', a.role IN ('pharmacist','purchasing','manager'), 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('batch_id', s.batch_id, 'item_id', s.item_id, 'name', lb.name, 'unit', i.unit, 'batch_no', s.batch_no, 'expiry', s.expiry, 'days_left', s.days_left, 'quantity', s.quantity, 'idle', s.idle, 'weekly', s.weekly,
             'left_over', CASE WHEN s.days_left <= 365 THEN s.left_over ELSE 0 END, 'cosmetic', public.stock_plain_cosmetic(i.tenant_id, i.id),
             'value', CASE WHEN v_money THEN (SELECT CASE WHEN c.quantity > c.uncosted_quantity THEN round(c.value::numeric / (c.quantity - c.uncosted_quantity) * s.quantity) END FROM public.stock_costs c WHERE c.tenant_id = i.tenant_id AND c.branch_id = v_branch AND c.item_id = i.id) END,
             'supplier', u.name, 'return_until', CASE WHEN u.return_days IS NOT NULL AND s.expiry - u.return_days >= v_today THEN s.expiry - u.return_days END,
             'decision', (SELECT jsonb_build_object('action', d.action, 'until', d.until, 'note', d.note, 'at', d.decided_at, 'by', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = d.tenant_id AND x.id = d.decided_by))
                            FROM (SELECT * FROM public.stock_batch_decisions z WHERE z.tenant_id = i.tenant_id AND z.batch_id = s.batch_id ORDER BY z.decided_at DESC, z.id DESC LIMIT 1) d WHERE d.until > v_today)) ORDER BY s.expiry, lb.name, s.batch_id)
      FROM public.stock_slow_rows(a.tenant_id, v_branch) s JOIN public.stock_items i ON i.tenant_id = a.tenant_id AND i.id = s.item_id CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
      LEFT JOIN LATERAL (SELECT y.name, y.return_days FROM public.supplier_receipts c JOIN public.suppliers y ON y.tenant_id = c.tenant_id AND y.id = c.supplier_id WHERE c.tenant_id = i.tenant_id AND c.batch_id = s.batch_id AND NOT public.goods_receipt_reversed(c.tenant_id, c.source_kind, c.source_id)
                          ORDER BY c.received_at DESC, c.id DESC LIMIT 1) u ON true
     WHERE s.idle >= 30 OR s.days_left <= 365 AND s.left_over > 0), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE FUNCTION public.stock_batch_decide(p_key text, p_batch uuid, p_action text, p_until date, p_note text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.stock_batches;
  v_today date;
  v_id uuid;
BEGIN
  SELECT * INTO b FROM public.stock_batches x WHERE x.id = p_batch AND x.tenant_id = public.app_tenant_id();
  a := public.stock_actor(ARRAY['pharmacist','purchasing','manager'], 'operations', NULL);
  IF b.id IS NULL OR b.tenant_id <> a.tenant_id OR a.role IN ('pharmacist','manager') AND b.branch_id IS DISTINCT FROM a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := public.stock_local_date(b.tenant_id, b.branch_id, clock_timestamp());
  IF p_until IS NULL OR p_until <= v_today OR p_until > v_today + 365 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: until' USING ERRCODE = '22023';
  END IF;
  IF public.stock_unfit_reason(b) IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.batch_holdings h WHERE h.tenant_id = b.tenant_id AND h.batch_id = b.id AND h.quantity > 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: batch_gone' USING ERRCODE = '55000';
  END IF;
  IF p_action = 'promo' AND NOT public.stock_plain_cosmetic(b.tenant_id, b.item_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: promo_cosmetic' USING ERRCODE = '22023';
  END IF;
  IF p_action = 'return' AND NOT EXISTS (SELECT 1 FROM public.supplier_receipts c JOIN public.suppliers y ON y.tenant_id = c.tenant_id AND y.id = c.supplier_id WHERE c.tenant_id = b.tenant_id AND c.batch_id = b.id AND y.return_days IS NOT NULL AND b.expiry - y.return_days >= v_today
       AND NOT public.goods_receipt_reversed(c.tenant_id, c.source_kind, c.source_id)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: no_return' USING ERRCODE = '22023';
  END IF;
  BEGIN
    INSERT INTO public.stock_batch_decisions (tenant_id, branch_id, item_id, batch_id, action, until, note, command_key, decided_by, decided_as)
    VALUES (b.tenant_id, b.branch_id, b.item_id, b.id, p_action, p_until, NULLIF(btrim(coalesce(p_note, '')), ''), p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation OR not_null_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'stock_item', b.item_id, 'success', 'stock_batch_decided');
  IF p_action = 'promo' THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by) VALUES (b.tenant_id, 'stock_promo_wish', 'marketing', b.branch_id, 'stock_promo_wish', v_id, a.staff_id);
  ELSIF p_action = 'first' AND a.role <> 'manager' THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by) VALUES (b.tenant_id, 'stock_use_first', 'manager', b.branch_id, 'stock_item', b.item_id, a.staff_id);
  END IF;
  RETURN v_id;
END
$$;--> statement-breakpoint
-- What the pharmacy asks Marketing to offer: the product, how much and until when. No value.
CREATE FUNCTION public.stock_promo_wishes() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','marketing') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read promo wishes' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'catalog_item_id', i.catalog_item_id, 'name', lb.name, 'unit', i.unit, 'branch', br.name, 'quantity', q.n, 'expiry', b.expiry, 'note', d.note, 'at', d.decided_at) ORDER BY b.expiry, d.id)
    FROM (SELECT DISTINCT ON (z.batch_id) z.* FROM public.stock_batch_decisions z WHERE z.tenant_id = a.tenant_id ORDER BY z.batch_id, z.decided_at DESC, z.id DESC) d
    JOIN public.stock_batches b ON b.tenant_id = d.tenant_id AND b.id = d.batch_id JOIN public.stock_items i ON i.tenant_id = d.tenant_id AND i.id = d.item_id JOIN public.branches br ON br.tenant_id = d.tenant_id AND br.id = d.branch_id
    CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb CROSS JOIN LATERAL (SELECT sum(h.quantity) AS n FROM public.batch_holdings h WHERE h.tenant_id = b.tenant_id AND h.batch_id = b.id) q
   WHERE d.action = 'promo' AND d.until > public.stock_local_date(d.tenant_id, d.branch_id, clock_timestamp()) AND q.n > 0 AND public.stock_unfit_reason(b) IS NULL), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_slow_list(uuid), public.stock_batch_decide(text, uuid, text, date, text), public.stock_promo_wishes(), public.stock_plain_cosmetic(uuid, uuid), public.stock_slow_rows(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_slow_list(uuid), public.stock_batch_decide(text, uuid, text, date, text), public.stock_promo_wishes() TO clinic_app;
