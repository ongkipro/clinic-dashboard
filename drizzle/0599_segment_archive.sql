-- 0599_segment_archive: rgrowth
-- (AU-growth-vendor-26, DEC-112) A segment that is no longer used is put away and can be taken back; it is never deleted, a campaign that was sent keeps its name.
-- Only a campaign with the channel WhatsApp can be scheduled as a message.
ALTER TABLE "campaign_segments" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint

CREATE FUNCTION public.campaign_segment_archive(p_segment uuid, p_archive boolean) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.campaign_actor('configuration');
  s public.campaign_segments;
BEGIN
  SELECT * INTO s FROM public.campaign_segments x WHERE x.tenant_id = a.tenant_id AND x.id = p_segment FOR UPDATE;
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: segment not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_archive IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: archive' USING ERRCODE = '22023';
  END IF;
  IF (s.archived_at IS NOT NULL) = p_archive THEN
    RETURN p_archive; -- pressed twice
  END IF;
  IF p_archive AND EXISTS (SELECT 1 FROM public.campaigns c WHERE c.tenant_id = a.tenant_id AND c.segment_id = s.id AND c.send_state = 'scheduled') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: segment_scheduled' USING ERRCODE = '55000';
  END IF;
  UPDATE public.campaign_segments SET archived_at = CASE WHEN p_archive THEN clock_timestamp() END, updated_at = clock_timestamp() WHERE tenant_id = a.tenant_id AND id = s.id;
  PERFORM public.audit_append('settings_change', 'campaign_segment', s.id, 'success', CASE WHEN p_archive THEN 'campaign_segment_archived' ELSE 'campaign_segment_restored' END);
  RETURN p_archive;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.campaign_segment_archive(uuid, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.campaign_segment_archive(uuid, boolean) TO clinic_app;--> statement-breakpoint

-- Body of 0115 with the two refusals above.
CREATE OR REPLACE FUNCTION public.campaign_schedule(p_campaign uuid, p jsonb) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.campaign_actor('configuration');
  c public.campaigns := public.campaign_for(a.tenant_id, p_campaign);
  t public.wa_templates;
  v_day date;
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'segment_id' - 'template_id' - 'scheduled_for' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'segment_id') IS DISTINCT FROM 'string' OR jsonb_typeof(p -> 'template_id') IS DISTINCT FROM 'string'
     OR jsonb_typeof(p -> 'scheduled_for') IS DISTINCT FROM 'string'
     OR (p ->> 'segment_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR (p ->> 'template_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR (p ->> 'scheduled_for') !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: schedule' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_day := (p ->> 'scheduled_for')::date;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: schedule' USING ERRCODE = '22023';
  END;
  IF v_day < v_today OR v_day > v_today + 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: scheduled_for' USING ERRCODE = '22023';
  END IF;
  IF c.send_state NOT IN ('draft','scheduled') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: campaign_final' USING ERRCODE = '55000';
  END IF;
  IF c.channel <> 'whatsapp' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_whatsapp' USING ERRCODE = '22023'; -- a campaign of another channel only marks where a lead came from
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.campaign_segments s WHERE s.archived_at IS NULL AND s.tenant_id = a.tenant_id AND s.id = (p ->> 'segment_id')::uuid) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: segment not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO t FROM public.wa_templates x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'template_id')::uuid;
  IF t.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: template not found' USING ERRCODE = 'P0002';
  END IF;
  IF t.status <> 'approved' OR t.category <> 'marketing' OR NOT public.outbound_template_ok(a.tenant_id, t.body) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: template_not_usable' USING ERRCODE = '55000';
  END IF;
  UPDATE public.campaigns SET segment_id = (p ->> 'segment_id')::uuid, template_id = t.id, scheduled_for = v_day, send_state = 'scheduled',
         updated_at = clock_timestamp()
   WHERE tenant_id = c.tenant_id AND id = c.id;
  PERFORM public.audit_append('settings_change', 'campaign', c.id, 'success', 'campaign_scheduled');
  RETURN 'scheduled';
END
$$;--> statement-breakpoint

-- Body of 0365 with `archived`; an archived segment is not counted.
CREATE OR REPLACE FUNCTION public.campaign_workspace_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
  v_open boolean;
  v_now timestamptz := clock_timestamp();
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.approval_actor() x;
  IF NOT public.campaign_workspace_readable(a.tenant_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the campaign workspace' USING ERRCODE = '42501';
  END IF;
  v_open := public.campaign_gate_open(a.tenant_id);
  RETURN jsonb_build_object(
    'role', a.role,
    'can_manage', a.role IN ('owner','admin_pusat','marketing'),
    'gate', jsonb_build_object('open', v_open,
      'missing', CASE WHEN v_open OR a.role NOT IN ('owner','admin_pusat') THEN '[]'::jsonb
                      ELSE coalesce((SELECT jsonb_agg(m.label ORDER BY m.label) FROM public.feature_gate_missing('campaign_sending') m), '[]'::jsonb) END),
    'segments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'rules', s.rules,
                   'archived', s.archived_at IS NOT NULL,
                   'members', CASE WHEN s.archived_at IS NULL THEN (SELECT count(*) FROM public.campaign_members(s.tenant_id, s.rules, v_today)) ELSE 0 END, 'updated_at', s.updated_at)
                 ORDER BY s.name, s.id)
               FROM public.campaign_segments s WHERE s.tenant_id = a.tenant_id), '[]'::jsonb),
    'campaigns', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'code', c.code, 'channel', c.channel, 'active', c.active,
                   'segment_id', c.segment_id, 'template_id', c.template_id, 'template_name', t.name, 'scheduled_for', c.scheduled_for,
                   'send_state', c.send_state, 'queued_at', c.queued_at,
                   'outcomes', (SELECT jsonb_build_object(
                       'queued', count(*) FILTER (WHERE s.effective = 'queued'), 'sending', count(*) FILTER (WHERE s.effective = 'sending'),
                       'sent', count(*) FILTER (WHERE s.effective = 'sent'), 'skipped', count(*) FILTER (WHERE o.state = 'skipped'),
                       'failed', count(*) FILTER (WHERE s.effective = 'failed'),
                       'unknown', count(*) FILTER (WHERE s.effective = 'unknown'))
                     FROM public.outbound_messages o
                     LEFT JOIN public.messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id
                     CROSS JOIN LATERAL (SELECT public.outbound_effective_state(o.state, o.claimed_at, m.status, v_now) AS effective) s
                    WHERE o.tenant_id = c.tenant_id AND o.source_kind = 'campaign' AND o.source_id = c.id))
                 ORDER BY c.active DESC, c.name, c.id)
               FROM public.campaigns c LEFT JOIN public.wa_templates t ON t.tenant_id = c.tenant_id AND t.id = c.template_id
              WHERE c.tenant_id = a.tenant_id), '[]'::jsonb),
    'templates', CASE WHEN a.role IN ('owner','admin_pusat','marketing') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) ORDER BY t.name, t.id)
               FROM public.wa_templates t WHERE t.tenant_id = a.tenant_id AND t.category = 'marketing' AND t.status = 'approved'
                 AND public.outbound_template_ok(t.tenant_id, t.body)), '[]'::jsonb) ELSE '[]'::jsonb END,
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id)
               FROM public.branches b WHERE b.tenant_id = a.tenant_id), '[]'::jsonb));
END
$function$;
