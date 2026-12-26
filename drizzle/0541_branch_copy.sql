-- PF-7 (PR-2, SET-2): a new branch takes over what another branch of the clinic has: opening hours, rooms, services, branch prices, stock minimum. Only what is ticked and only
-- what the new branch does not have yet; nothing there is changed or removed. Never stock, staff, permits, closures, devices, targets or patients.
--   * Owner and Admin Pusat. A branch price stays the owner's (0056): Admin Pusat copies the rest.
--   * stock_levels: Pharmacist and Purchasing set a limit one by one; a copy is written by owner or Admin Pusat, so their role may stand on the row.
-- Expand only: one check wider, three new functions. Rollback: drop them; restore the check while no such row exists. Prices and a widened check: REVIEW_REQUIRED.
ALTER TABLE public.stock_levels DROP CONSTRAINT stock_levels_check;--> statement-breakpoint
ALTER TABLE public.stock_levels ADD CONSTRAINT stock_levels_check CHECK (min_qty >= 0 AND min_qty <= 1000000000 AND scale(min_qty) <= 4 AND target_qty >= 0 AND target_qty <= 1000000000 AND scale(target_qty) <= 4 AND target_qty >= min_qty
  AND updated_as IN ('pharmacist','purchasing','owner','admin_pusat'));--> statement-breakpoint

-- What a copy would add, by part: the one list that the preview counts and the copy writes. here: the new branch has it already.
CREATE FUNCTION public.branch_copy_rows(p_tenant uuid, p_to uuid, p_from uuid, OUT part text, OUT ref uuid, OUT own jsonb, OUT here boolean) RETURNS SETOF record
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'hours', h.id, jsonb_build_object('weekday', h.weekday, 'opens', h.opens, 'closes', h.closes), EXISTS (SELECT 1 FROM public.branch_hours x WHERE x.tenant_id = p_tenant AND x.branch_id = p_to)
    FROM public.branch_hours h WHERE h.tenant_id = p_tenant AND h.branch_id = p_from
  UNION ALL
  SELECT 'rooms', r.id, jsonb_build_object('name', r.name, 'kind', r.kind), EXISTS (SELECT 1 FROM public.rooms x WHERE x.tenant_id = p_tenant AND x.branch_id = p_to AND lower(btrim(x.name)) = lower(btrim(r.name)))
    FROM public.rooms r WHERE r.tenant_id = p_tenant AND r.branch_id = p_from AND r.is_active
  UNION ALL
  SELECT 'services', s.item_id, '{}'::jsonb, EXISTS (SELECT 1 FROM public.branch_services x WHERE x.tenant_id = p_tenant AND x.branch_id = p_to AND x.item_id = s.item_id)
    FROM public.branch_services s WHERE s.tenant_id = p_tenant AND s.branch_id = p_from AND EXISTS (SELECT 1 FROM public.catalog_versions v WHERE v.tenant_id = p_tenant AND v.item_id = s.item_id AND v.state = 'active')
  UNION ALL
  SELECT 'prices', p.item_id, jsonb_build_object('price', p.price), EXISTS (SELECT 1 FROM public.branch_prices x WHERE x.tenant_id = p_tenant AND x.branch_id = p_to AND x.item_id = p.item_id AND x.state = 'active')
    FROM (SELECT DISTINCT ON (b.item_id) b.item_id, b.price FROM public.branch_prices b WHERE b.tenant_id = p_tenant AND b.branch_id = p_from AND b.state = 'active' AND b.effective_from <= clock_timestamp() ORDER BY b.item_id, b.effective_from DESC) p
   WHERE p.price IS NOT NULL AND EXISTS (SELECT 1 FROM public.catalog_versions v WHERE v.tenant_id = p_tenant AND v.item_id = p.item_id AND v.state = 'active')
  UNION ALL
  SELECT 'stock', l.item_id, jsonb_build_object('min', l.min_qty, 'target', l.target_qty), EXISTS (SELECT 1 FROM public.stock_levels x WHERE x.tenant_id = p_tenant AND x.branch_id = p_to AND x.item_id = l.item_id)
    FROM public.stock_levels l WHERE l.tenant_id = p_tenant AND l.branch_id = p_from
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_copy_rows(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.branch_copy_preview(p_to uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
BEGIN
  IF a.role NOT IN ('owner','admin_pusat') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not fill a branch' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_to) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'parts', (SELECT coalesce(jsonb_object_agg(g.part, jsonb_build_object('has', g.has, 'adds', g.adds)), '{}'::jsonb)
             FROM (SELECT r.part, count(*) AS has, count(*) FILTER (WHERE NOT r.here) AS adds FROM public.branch_copy_rows(a.tenant_id, p_to, b.id) r GROUP BY 1) g)) ORDER BY b.created_at, b.id)
      FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id <> p_to), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_copy_preview(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_copy_preview(uuid) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.branch_copy(p_to uuid, p_from uuid, p_parts text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  b public.branches;
  f public.branches;
  v_part text;
  v_n integer;
  v_done jsonb := '{}'::jsonb;
BEGIN
  b := public.branch_authorize(a.tenant_id, a.staff_id, a.role, p_to, false);
  SELECT * INTO f FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = p_from AND x.id <> p_to;
  IF f.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(cardinality(p_parts), 0) = 0 OR NOT p_parts <@ ARRAY['hours','rooms','services','prices','stock'] THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: parts' USING ERRCODE = '22023';
  END IF;
  IF 'prices' = ANY (p_parts) AND a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: copy_prices' USING ERRCODE = '42501';
  END IF;
  FOREACH v_part IN ARRAY ARRAY['hours','rooms','services','prices','stock'] LOOP
    CONTINUE WHEN NOT v_part = ANY (p_parts);
    IF v_part = 'hours' THEN
      INSERT INTO public.branch_hours (tenant_id, branch_id, weekday, opens, closes)
      SELECT a.tenant_id, p_to, (r.own ->> 'weekday')::smallint, (r.own ->> 'opens')::time, (r.own ->> 'closes')::time FROM public.branch_copy_rows(a.tenant_id, p_to, p_from) r WHERE r.part = v_part AND NOT r.here;
    ELSIF v_part = 'rooms' THEN
      INSERT INTO public.rooms (tenant_id, branch_id, name, kind)
      SELECT a.tenant_id, p_to, r.own ->> 'name', r.own ->> 'kind' FROM public.branch_copy_rows(a.tenant_id, p_to, p_from) r WHERE r.part = v_part AND NOT r.here;
    ELSIF v_part = 'services' THEN
      INSERT INTO public.branch_services (tenant_id, branch_id, item_id)
      SELECT a.tenant_id, p_to, r.ref FROM public.branch_copy_rows(a.tenant_id, p_to, p_from) r WHERE r.part = v_part AND NOT r.here;
    ELSIF v_part = 'prices' THEN
      PERFORM public.branch_price_set(x.ref, p_to, x.price, clock_timestamp(), 'Disalin dari cabang ' || f.name)
        FROM (SELECT r.ref, (r.own ->> 'price')::bigint AS price FROM public.branch_copy_rows(a.tenant_id, p_to, p_from) r WHERE r.part = v_part AND NOT r.here ORDER BY r.ref OFFSET 0) x;
    ELSE
      INSERT INTO public.stock_levels (tenant_id, branch_id, item_id, min_qty, target_qty, updated_by, updated_as)
      SELECT a.tenant_id, p_to, r.ref, (r.own ->> 'min')::numeric, (r.own ->> 'target')::numeric, a.staff_id, a.role FROM public.branch_copy_rows(a.tenant_id, p_to, p_from) r WHERE r.part = v_part AND NOT r.here;
    END IF;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_done := v_done || jsonb_build_object(v_part, v_n);
    IF v_n > 0 AND v_part = 'stock' THEN
      PERFORM public.audit_append('settings_change', 'branch', p_to, 'success', 'stock_levels_copied');
    ELSIF v_n > 0 AND v_part <> 'prices' THEN
      PERFORM public.branch_changed(p_to, v_part, 'branch', p_to);
    END IF;
  END LOOP;
  RETURN v_done;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_copy(uuid, uuid, text[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_copy(uuid, uuid, text[]) TO clinic_app;
