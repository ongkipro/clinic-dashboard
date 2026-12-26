-- 0444_domain_moved_reads: h-check-manage
-- A domain that worked and broke is read at Cloudflare in every round, not once a day: Cloudflare marks a name whose CNAME went away as moved and serves it
-- again only after a restart, which the worker asks for when it sees the CNAME is back (DOM-6, src/workers/site-domains.ts). Only 'provider_due' changes.
CREATE OR REPLACE FUNCTION public.site_domain_due(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_res jsonb;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: worker only' USING ERRCODE = '42501';
  END IF;
  WITH due AS (
    SELECT x.id FROM public.site_hostnames x WHERE x.next_check_at <= clock_timestamp() AND x.kind = 'own'
     ORDER BY x.next_check_at LIMIT least(greatest(p_limit, 1), 100) FOR UPDATE SKIP LOCKED
  ), taken AS (
    UPDATE public.site_hostnames x SET next_check_at = clock_timestamp() + interval '5 minutes' FROM due WHERE x.id = due.id
    RETURNING x.*
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'domain', t.domain, 'state', t.state, 'proof', t.proof, 'provider_id', t.provider_id,
           'provider_due', t.state IN ('checking','failed') OR t.provider_checked_at IS NULL OR t.provider_checked_at < clock_timestamp() - interval '1 day') ORDER BY t.id), '[]'::jsonb) INTO v_res FROM taken t;
  RETURN v_res;
END
$$;
