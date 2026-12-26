-- 0645_ledger_post_meets: z-gates
-- PR-26, TD-50: one fact is posted once, and a second posting of it answers "nothing to post". Two postings of one fact at the same time both looked
-- before the first was stored; the unique key then stopped the second with an error (the books were right, the caller was not). Only ledger_post (0123)
-- changes, by the second look-up under the lock its own insert takes anyway.
CREATE OR REPLACE FUNCTION public.ledger_post(p_tenant uuid, p_kind text, p_key text, p_event text, p_source_kind text, p_source uuid, p_source_event uuid, p_date date, p_lines jsonb, p_memo text, p_staff uuid, p_reverses uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_id uuid := public.uuid_generate_v7();
  x jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.tenant_id = p_tenant AND e.posting_key = p_key) THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_lines) l WHERE coalesce((l ->> 'debit')::bigint, 0) + coalesce((l ->> 'credit')::bigint, 0) <> 0) THEN
    RETURN NULL; -- nothing to post (a zero fact)
  END IF;
  -- the lock every entry takes (journal_entries_guard), then the look-up again: whoever waited here for the same fact finds it posted (0645)
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  IF EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.tenant_id = p_tenant AND e.posting_key = p_key) THEN
    RETURN NULL;
  END IF;
  IF p_kind = 'auto' THEN
    INSERT INTO public.compliance_config_versions (tenant_id, kind, version) VALUES (p_tenant, 'posting_map', public.ledger_map_version())
      ON CONFLICT (tenant_id, kind) DO NOTHING;
  END IF;
  INSERT INTO public.journal_entries (id, tenant_id, kind, posting_key, event, source_kind, source_id, source_event_id, business_date, period, original_period,
                                      map_version, reverses_entry_id, memo, posted_by)
  VALUES (v_id, p_tenant, p_kind, p_key, p_event, p_source_kind, p_source, p_source_event, p_date, public.ledger_open_period(p_tenant, p_date),
          to_char(p_date, 'YYYY-MM'), CASE WHEN p_kind = 'auto' THEN public.ledger_map_version() END, p_reverses, p_memo, p_staff);
  PERFORM public.ledger_entry_open(v_id);
  FOR x IN SELECT l FROM jsonb_array_elements(p_lines) l LOOP
    IF coalesce((x ->> 'debit')::bigint, 0) < 0 OR coalesce((x ->> 'credit')::bigint, 0) < 0 THEN
      RAISE EXCEPTION 'a journal line amount is never negative' USING ERRCODE = '22023';
    END IF;
    IF coalesce((x ->> 'debit')::bigint, 0) + coalesce((x ->> 'credit')::bigint, 0) = 0 THEN
      CONTINUE;
    END IF;
    INSERT INTO public.journal_lines (tenant_id, entry_id, account_id, branch_id, debit, credit)
    VALUES (p_tenant, v_id, public.ledger_account(p_tenant, x ->> 'account'), NULLIF(x ->> 'branch', '')::uuid,
            coalesce((x ->> 'debit')::bigint, 0), coalesce((x ->> 'credit')::bigint, 0));
  END LOOP;
  PERFORM pg_catalog.set_config('app.ledger_entry', '', true);
  RETURN v_id;
END
$function$;
