-- 0267_timed_clearing_repairs: c-base-2 (review of 0263 and 0264)
-- 1. The last contact of a lead counts the chat it belongs to, also when another number was typed on the lead: clearing by that number would
--    otherwise empty the lead of a person who is still writing.
-- 2. The officer who must tell the person first gets the number of the one person picked, and only while a keeping rule is in force.
CREATE OR REPLACE FUNCTION public.contact_last_contact(p_tenant uuid, p_leads uuid[], p_conversations uuid[]) RETURNS timestamptz LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  -- the last contact of any kind; work of the staff on the lead counts too, so doubt keeps the data longer
  SELECT max(x.at) FROM (
    SELECT greatest(c.created_at, c.last_inbound_at, c.last_outbound_at, c.stop_requested_at) AS at FROM public.conversations c WHERE c.tenant_id = p_tenant
       AND (c.id = ANY (p_conversations) OR c.id IN (SELECT l.conversation_id FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (p_leads)))
    UNION ALL SELECT greatest(l.created_at, l.updated_at) FROM public.leads l WHERE l.tenant_id = p_tenant AND l.id = ANY (p_leads)
    UNION ALL SELECT e.created_at FROM public.lead_events e WHERE e.tenant_id = p_tenant AND e.lead_id = ANY (p_leads)) x
$$;
--> statement-breakpoint
CREATE FUNCTION public.contact_clearing_due_phone(p_lead uuid, p_conversation uuid) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $function$
-- The number of one person whose period is over, to tell them before the clearing (ACCESS-12). NULL when nobody may be cleared by this id: no rule in
-- force, another clinic, already cleared, a patient, or a contact since then.
DECLARE
  a record := public.privacy_actor('data_request');
  z record;
  v_now timestamptz := clock_timestamp();
  v_months integer := public.data_clearing_months('contact', (v_now AT TIME ZONE 'Asia/Jakarta')::date);
BEGIN
  IF num_nonnulls(p_lead, p_conversation) <> 1 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: clearing' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO z FROM public.contact_clearing_scope(a.tenant_id, p_lead, p_conversation);
  RETURN CASE WHEN v_months IS NOT NULL AND z.blocked IS DISTINCT FROM 'patient'
                AND public.contact_last_contact(a.tenant_id, z.leads, z.conversations) < v_now - make_interval(months => v_months) THEN '+' || z.wa END;
END $function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.contact_clearing_due_phone(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.contact_clearing_due_phone(uuid, uuid) TO clinic_app;
