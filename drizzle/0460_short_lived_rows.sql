-- 0460_short_lived_rows: rows that serve a short check and are then only weight. The worker removes once a day (src/workers/clearing.ts): the count of patient searches
-- older than 30 days (the limits read one hour, 0066), and sign-in rows a day after they ended. Idempotency records, events, the audit log and every other history stay.
-- Expand-only: one new function (unbound, clinic_executor only); patient_search_log_guard (on 0066) lets a row go only when it is older than 30 days.
CREATE OR REPLACE FUNCTION public.patient_search_log_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.searched_at < clock_timestamp() - interval '30 days' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'the patient search log is append-only' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint

-- At most p_limit rows of each kind per call; the caller calls again until nothing is left.
CREATE FUNCTION public.short_lived_clear(p_limit integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_ended timestamptz := clock_timestamp() - interval '1 day';
  v_limit integer := greatest(1, least(coalesce(p_limit, 1), 20000));
  v_n integer;
  v_all integer := 0;
BEGIN
  IF coalesce(current_setting('app.tenant_id', true), '') <> '' THEN
    RAISE EXCEPTION 'short_lived_clear must run unbound' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.patient_search_log x WHERE x.id IN (SELECT l.id FROM public.patient_search_log l
    WHERE l.searched_at < clock_timestamp() - interval '30 days' LIMIT v_limit FOR UPDATE SKIP LOCKED);
  GET DIAGNOSTICS v_n = ROW_COUNT; v_all := v_all + v_n;
  DELETE FROM public.auth_session x WHERE x.id IN (SELECT s.id FROM public.auth_session s WHERE s.expires_at < v_ended LIMIT v_limit FOR UPDATE SKIP LOCKED);
  GET DIAGNOSTICS v_n = ROW_COUNT; v_all := v_all + v_n;
  DELETE FROM public.auth_verification x WHERE x.id IN (SELECT s.id FROM public.auth_verification s WHERE s.expires_at < v_ended LIMIT v_limit FOR UPDATE SKIP LOCKED);
  GET DIAGNOSTICS v_n = ROW_COUNT; v_all := v_all + v_n;
  -- counted for 15 minutes (src/auth/policy.ts) and one minute (Better Auth); both are long over after a day
  DELETE FROM public.auth_login_failure x WHERE x.id IN (SELECT s.id FROM public.auth_login_failure s WHERE s.failed_at < v_ended LIMIT v_limit FOR UPDATE SKIP LOCKED);
  GET DIAGNOSTICS v_n = ROW_COUNT; v_all := v_all + v_n;
  DELETE FROM public.auth_rate_limit x WHERE x.id IN (SELECT s.id FROM public.auth_rate_limit s
    WHERE s.last_request < (extract(epoch FROM v_ended) * 1000)::bigint LIMIT v_limit FOR UPDATE SKIP LOCKED);
  GET DIAGNOSTICS v_n = ROW_COUNT; v_all := v_all + v_n;
  RETURN v_all;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.short_lived_clear(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.short_lived_clear(integer) TO clinic_executor;
