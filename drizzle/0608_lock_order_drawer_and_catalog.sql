-- 0608_lock_order_drawer_and_catalog: r-tests. The two places left that name the clinic's staff_access lock behind a row (ARCHITECTURE.md, "Lock order";
-- tests/db/lock-order.test.ts). Same answers, same rights.
-- cash_drawer_holds (on 0556) only asks whether a drawer is open: it reads the shift itself, and no longer goes through cash_shift_for, which can open one.
-- catalog_version_reference (on 0054) takes staff_access before it marks the version. Every command that calls it holds that lock already.
CREATE OR REPLACE FUNCTION public.cash_drawer_holds(p_branch uuid, p_amount bigint) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  v_id uuid;
  w record;
BEGIN
  IF a.role = 'auditor' OR a.branch_id IS NULL THEN
    RETURN false;
  END IF;
  SELECT s.id INTO v_id FROM public.cash_shifts s
   WHERE s.tenant_id = a.tenant_id AND s.branch_id = a.branch_id AND s.cashier_id = a.staff_id AND s.state = 'open';
  IF v_id IS NOT NULL THEN
    RETURN p_amount <= coalesce((SELECT e.expected FROM public.cash_shift_expected(a.tenant_id, v_id) e WHERE e.method = 'cash'), 0);
  END IF;
  SELECT * INTO w FROM public.cash_float_waiting(a.tenant_id, a.branch_id, a.staff_id);
  RETURN p_amount <= CASE WHEN w.from_staff = a.staff_id OR a.role = 'fo_cashier' THEN coalesce(w.left_amount, 0) ELSE 0 END + coalesce(w.added, 0);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.catalog_version_reference(p_version uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || public.app_tenant_id()::text, 0));
  UPDATE public.catalog_versions SET referenced_at = clock_timestamp()
   WHERE tenant_id = public.app_tenant_id() AND id = p_version AND state IN ('active','superseded') AND referenced_at IS NULL;
  IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM public.catalog_versions WHERE tenant_id = public.app_tenant_id() AND id = p_version AND referenced_at IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: catalog version not found or not published' USING ERRCODE = 'P0002';
  END IF;
END
$$;
