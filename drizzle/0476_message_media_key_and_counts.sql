-- 0476_message_media_key_and_counts: ugrowt. Expand only.
-- 1. message_media (0468) gets the key every table of a clinic has: UNIQUE (tenant_id, id).
-- 2. VW-7: how many WhatsApp messages of each kind the clinic sent per month, so Meta's bill can be checked. Counts only: no patient, no text, no price.
ALTER TABLE "message_media" ADD COLUMN "id" uuid DEFAULT uuid_generate_v7() NOT NULL;--> statement-breakpoint
ALTER TABLE "message_media" ADD CONSTRAINT "message_media_tenant_id_id_key" UNIQUE("tenant_id","id");--> statement-breakpoint
-- This month and the five before it, in Jakarta time. A message counts in the month it was sent; one written in the WhatsApp Business app of the clinic
-- (an echo) or refused is not in it. `delivered`: what reached the phone, the ones Meta bills. An answer without a template is `reply`.
-- lazy: reads the clinic's messages of six months; upgrade = a partial index on (tenant_id, sent_at) when a clinic sends tens of thousands a month.
CREATE FUNCTION public.wa_message_counts() RETURNS TABLE (month text, category text, sent integer, delivered integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_from timestamptz := (date_trunc('month', clock_timestamp() AT TIME ZONE 'Asia/Jakarta') - interval '5 months') AT TIME ZONE 'Asia/Jakarta';
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.tenant_actor_lock() x;
  IF NOT public.waba_accounts_readable(a.tenant_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read WhatsApp' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT to_char(m.sent_at AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM'), coalesce(m.template_category, 'reply'), count(*)::integer, (count(*) FILTER (WHERE m.status IN ('delivered','read')))::integer
      FROM public.messages m
     WHERE m.tenant_id = a.tenant_id AND m.direction = 'out' AND m.sent_via = 'cloud_api' AND m.status IN ('sent','delivered','read') AND m.sent_at >= v_from
     GROUP BY 1, 2 ORDER BY 1 DESC, 2;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.wa_message_counts() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.wa_message_counts() TO clinic_app;
