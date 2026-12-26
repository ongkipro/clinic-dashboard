-- 0587_count_reason_on_approval: rgoods
-- AU-goods-14 (rule 155): the reason of a count difference was asked after the stock had changed and often stayed empty. Whoever approves the count now names it in the
-- same step: one reason for every difference that has none, or one per line. A reason the counter wrote stays. A blind count stays blind: its counter gets no more than
-- before, and the reason is written only by who may decide (owner, or manager of the branch; never a counter, 0230). New function only; the old ones are not touched.

CREATE FUNCTION public.stock_count_decide_reason(p_approval uuid, p_reason text, p_lines jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  c public.stock_counts;
  l record;
  v_note text;
  v_n integer := 0;
BEGIN
  SELECT * INTO c FROM public.stock_counts x WHERE x.tenant_id = a.tenant_id AND x.approval_id = p_approval;
  IF NOT FOUND OR NOT (a.role = 'owner' OR a.role = 'manager' AND public.app_branch_allowed(c.branch_id)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: approval not found' USING ERRCODE = 'P0002';
  END IF;
  -- approval_decide, called next in the same transaction, refuses a decided request, the requester and a counter with its own words
  IF c.state <> 'pending_approval' OR public.stock_count_counter(c.tenant_id, c.id, a.staff_id)
     OR EXISTS (SELECT 1 FROM public.approvals ap WHERE ap.tenant_id = c.tenant_id AND ap.id = p_approval AND ap.requested_by = a.staff_id) THEN
    RETURN 0;
  END IF;
  FOR l IN SELECT x.id FROM public.stock_count_lines x
            WHERE x.tenant_id = c.tenant_id AND x.count_id = c.id AND x.counted_qty <> x.system_qty
              AND NOT EXISTS (SELECT 1 FROM public.stock_count_line_notes n WHERE n.tenant_id = x.tenant_id AND n.line_id = x.id)
            ORDER BY x.id LOOP
    v_note := CASE coalesce(NULLIF(p_lines ->> l.id::text, ''), p_reason)
      WHEN 'terpakai' THEN 'Terpakai, belum dicatat' WHEN 'rusak' THEN 'Rusak atau tumpah' WHEN 'salah_hitung' THEN 'Salah hitung sebelumnya' WHEN 'hilang' THEN 'Hilang' END;
    IF v_note IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: count_reason' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.stock_count_line_notes (tenant_id, branch_id, count_id, line_id, note, by, "as")
    VALUES (c.tenant_id, c.branch_id, c.id, l.id, v_note, a.staff_id, a.role);
    v_n := v_n + 1;
  END LOOP;
  IF v_n > 0 THEN
    PERFORM public.audit_append('settings_change', 'stock_count', c.id, 'success', 'stock_count_reason');
  END IF;
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_count_decide_reason(uuid, text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_count_decide_reason(uuid, text, jsonb) TO clinic_app;
