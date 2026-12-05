-- Wave 20 lane w20-import (GAP-07, HYG-AUDIT-63; R3: money, stock). Opening stock from a spreadsheet (Stok › Impor Stok Awal).
--
-- One import is one batch command: every row goes through stock_receive_costed (0080), the same path Terima Stok › Stok awal uses,
-- with reason forced to 'stok_awal' and the default depot (so each row posts StockReceived: Dr inventory / Cr opening_balance_equity,
-- DEC-143 (1), DEC-161). All rows or none: the first refused row aborts the whole import and names its row number.
--
-- Stricter rule while "when is stok_awal allowed" (DEC-161 M1) waits for owner + accountant: an import is refused once the branch
-- has any stock movement other than a supplier-less stok_awal receipt (a sale, use, transfer, count, disposal or supplier receipt
-- means operations started; opening stock after that would bypass the count/adjust path). Manual Terima Stok › Stok awal is unchanged.
-- Same roles as stock_receive_costed (pharmacist on its active branch, purchasing on any branch of its tenant); tenant and branch
-- come from the bound context (stock_actor), never from the caller.

-- Whether the branch has any movement that is not an opening receipt (stok_awal without a supplier). Called by the definers below.
CREATE FUNCTION public.stock_opening_closed(p_tenant uuid, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.stock_movements m
                  WHERE m.tenant_id = p_tenant AND m.branch_id = p_branch
                    AND NOT (m.kind = 'receive' AND m.reason = 'stok_awal' AND m.source_kind = 'stock_receipt'))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_opening_closed(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- The branch's opening lock (transaction-scoped; re-entrant within one transaction). Called by the definers below.
CREATE FUNCTION public.stock_opening_lock(p_tenant uuid, p_branch uuid) RETURNS void
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('stock_opening:' || p_tenant::text || ':' || p_branch::text, 0))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_opening_lock(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- The dry run's question: may this branch still take an opening stock import? Same actor check as the import itself.
CREATE FUNCTION public.stock_opening_open(p_branch uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', p_branch);
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  RETURN NOT public.stock_opening_closed(a.tenant_id, a.branch_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_opening_open(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_opening_open(uuid) TO clinic_app;--> statement-breakpoint

-- p_rows: [{item_id, batch_no, expiry, quantity (whole number as text), unit_cost (integer rupiah, JSON number)}], 1..2000 rows.
-- Returns {rows, batches} (counts only). A refused row raises its own ERR_ code with "row <n>: " after the colon.
CREATE FUNCTION public.stock_opening_import(p_branch uuid, p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', p_branch);
  r jsonb;
  n bigint := 0;
  v_batches uuid[] := '{}';
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows) NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: rows' USING ERRCODE = '22023';
  END IF;
  -- The opening lock of the branch: two imports, and an import and a manual Stok awal (stock_receive_costed below), run one after
  -- the other, so neither adds to a batch the other created after its batch_exists check (review m2).
  -- lazy: a concurrent sale, use or transfer takes no such lock, so it is not serialised against the opening_closed check; the
  -- window is one transaction long at onboarding. Upgrade: take the same lock in stock_move_depot for non-opening kinds.
  PERFORM public.stock_opening_lock(a.tenant_id, a.branch_id);
  IF public.stock_opening_closed(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: opening_closed' USING ERRCODE = '22023';
  END IF;
  -- One handler for the whole loop (review m3: no subtransaction per row); n names the row being received when it fails.
  BEGIN
    FOR r IN SELECT x FROM jsonb_array_elements(p_rows) x LOOP
      n := n + 1;
      IF jsonb_typeof(r) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: item' USING ERRCODE = '22023';
      END IF;
      -- A batch already at the branch is never received again by an import (a second run of the same file would double it).
      -- Typed comparison (review m1): an uppercase id or an unpadded date names the same batch.
      IF EXISTS (SELECT 1 FROM public.stock_batches b
                  WHERE b.tenant_id = a.tenant_id AND b.branch_id = a.branch_id AND b.item_id = (r ->> 'item_id')::uuid
                    AND b.batch_no = r ->> 'batch_no' AND b.expiry = (r ->> 'expiry')::date) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: batch_exists' USING ERRCODE = '22023';
      END IF;
      v_batches := v_batches || public.stock_receive_costed(a.branch_id, jsonb_build_object(
        'item_id', r ->> 'item_id', 'batch_no', r ->> 'batch_no', 'expiry', r ->> 'expiry', 'quantity', r ->> 'quantity',
        'unit_cost', r -> 'unit_cost', 'reason', 'stok_awal'));
    END LOOP;
  EXCEPTION
    WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: row %: item or expiry', n USING ERRCODE = '22023';
    WHEN OTHERS THEN
      RAISE EXCEPTION '%', regexp_replace(SQLERRM, '^(ERR_[A-Z_]+):\s*', '\1: row ' || n || ': ') USING ERRCODE = SQLSTATE;
  END;
  -- Each row is audited by stock_receive_costed ('stock_received'); the batch adds no audit row of its own.
  RETURN jsonb_build_object('rows', jsonb_array_length(p_rows), 'batches', (SELECT count(DISTINCT b) FROM unnest(v_batches) b));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_opening_import(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_opening_import(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- stock_receive_costed re-created from 0080 (its latest definition) with only the opening lock added for a stok_awal receipt
-- (review m2): a manual Stok awal waits for an import into the same branch, and the other way round. Same definer, actor,
-- search_path and grants.
CREATE OR REPLACE FUNCTION public.stock_receive_costed(p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','purchasing'], 'operations', p_branch);
  v_source uuid := public.uuid_generate_v7();
  v_item uuid;
  v_batch uuid;
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(p -> 'unit_cost') IS DISTINCT FROM 'number' OR (p ->> 'unit_cost') !~ '^[0-9]{1,10}$'
     OR (p ->> 'unit_cost')::bigint > 1000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: unit cost' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_item := NULLIF(p ->> 'item_id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: item' USING ERRCODE = '22023';
  END;
  IF NOT EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id = v_item) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  IF p ->> 'reason' = 'stok_awal' THEN
    PERFORM public.stock_opening_lock(a.tenant_id, a.branch_id); -- 0177 (review m2)
  END IF;
  INSERT INTO public.stock_receipt_costs (tenant_id, branch_id, item_id, source_kind, source_id, unit_cost, created_by, created_as)
  VALUES (a.tenant_id, a.branch_id, v_item, 'stock_receipt', v_source, (p ->> 'unit_cost')::bigint, a.staff_id, a.role);
  v_batch := public.stock_receive_into(a.tenant_id, a.staff_id, a.role, a.branch_id, p - 'unit_cost', 'stock_receipt', v_source);
  PERFORM public.audit_append('settings_change', 'stock_batch', v_batch, 'success', 'stock_received');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (a.branch_id, 'StockReceived', 'stock_batch', v_batch, jsonb_build_object('batch_id', v_batch, 'reason', p ->> 'reason'));
  RETURN v_batch;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_receive_costed(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_receive_costed(uuid, jsonb) TO clinic_app;
