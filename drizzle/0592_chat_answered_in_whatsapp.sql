-- 0592_chat_answered_in_whatsapp: rgrowth
-- AU-growth-vendor-7: while WhatsApp does not send from here, the clinic answers from its own phone. Nothing told the inbox, so every such chat kept "Pasien menunggu" and
-- its lead kept "Belum dibalas" for ever. "Sudah dibalas di WhatsApp" says it: who, and when. It is no message: nothing was sent from here and none is shown.
--   1. conversations.answered_outside_at / _by.
--   2. inbox_conversation_update: action 'answered', refused when a message came after the one the reader saw. It stamps the first response (the lead follows by its trigger).
--   3. inbox_page and inbox_thread_get read it. The same roles and chats as every other action on a chat. Expand only.

ALTER TABLE public.conversations ADD COLUMN answered_outside_at timestamptz, ADD COLUMN answered_outside_by uuid;--> statement-breakpoint
ALTER TABLE public.conversations ADD CONSTRAINT conversations_answered_outside_by_fk FOREIGN KEY (tenant_id, answered_outside_by) REFERENCES public.staff(tenant_id, id) ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE public.conversations ADD CONSTRAINT conversations_answered_outside_check CHECK ((answered_outside_at IS NULL) = (answered_outside_by IS NULL));--> statement-breakpoint
GRANT SELECT (answered_outside_at, answered_outside_by) ON public.conversations TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.inbox_page(p_filter text, p_branch uuid, p_search text, p_ids uuid[], p_limit integer, p_offset integer)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v_now timestamptz;
  v_like text;
  v_digits text;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.approval_actor() x;
  IF a.role NOT IN ('owner','central_cs','manager','fo_cashier','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the inbox' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_filter, 'all') !~ '^(all|unanswered|unassigned|mine|closed|label:[a-z][a-z0-9_]{1,30})$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: filter' USING ERRCODE = '22023';
  END IF;
  IF p_limit NOT BETWEEN 1 AND 100 OR coalesce(p_offset, 0) < 0 OR length(p_search) > 80 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: page' USING ERRCODE = '22023';
  END IF;
  IF p_search IS NOT NULL THEN
    v_like := '%' || replace(replace(replace(lower(btrim(p_search)), '\', '\\'), '%', '\%'), '_', '\_') || '%';
    v_digits := regexp_replace(p_search, '\D', '', 'g'); -- 0812.. and +62 812.. are stored as 62812..
    v_digits := CASE WHEN p_search ~ '[[:alpha:]]' OR length(v_digits) < 3 THEN NULL WHEN v_digits LIKE '0%' THEN '62' || substr(v_digits, 2) ELSE v_digits END;
  END IF;
  v_now := clock_timestamp();
  RETURN (
    WITH q AS MATERIALIZED (
      SELECT c.*, w.since, coalesce(greatest(c.last_inbound_at, c.last_outbound_at), c.created_at) AS active_at
        FROM public.conversations c
        CROSS JOIN LATERAL (SELECT greatest(max(coalesce(m.sent_at, m.provider_at, m.created_at)), c.answered_outside_at) AS at FROM public.messages m
                             WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id AND c.state = 'open' AND m.direction = 'out' AND m.status NOT IN ('queued','failed')
                               AND (m.author_staff_id IS NOT NULL OR m.sent_via = 'business_app')) r
        CROSS JOIN LATERAL (SELECT CASE WHEN c.state = 'open' AND c.last_inbound_at IS NOT NULL AND (r.at IS NULL OR r.at < c.last_inbound_at)
          -- a second message does not restart the wait; a chat reopened by hand without a new message waits as before it was closed
          THEN (SELECT coalesce(min(i.at) FILTER (WHERE c.closed_at IS NULL OR i.at > c.closed_at), min(i.at), c.last_inbound_at)
                  FROM (SELECT coalesce(m.provider_at, m.created_at) AS at FROM public.messages m
                         WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id AND m.direction = 'in') i
                 WHERE r.at IS NULL OR i.at > r.at) END AS since) w
       WHERE c.tenant_id = a.tenant_id AND public.inbox_readable(c.tenant_id, c.branch_id) AND (p_branch IS NULL OR c.branch_id = p_branch OR c.branch_id IS NULL)),
    hit AS MATERIALIZED (
      SELECT c.*, count(*) OVER () AS total FROM q c
       WHERE CASE WHEN p_search IS NOT NULL THEN
                    c.id = ANY (coalesce(p_ids, '{}')) OR v_digits IS NOT NULL AND c.contact_wa_id LIKE '%' || v_digits || '%'
                    OR EXISTS (SELECT 1 FROM public.patients pt WHERE pt.tenant_id = c.tenant_id AND pt.id = c.patient_id AND lower(pt.full_name) LIKE v_like)
                  ELSE CASE coalesce(p_filter, 'all')
               WHEN 'all' THEN c.state = 'open'
               WHEN 'unanswered' THEN c.since IS NOT NULL
               WHEN 'unassigned' THEN c.state = 'open' AND c.assignee_staff_id IS NULL
               WHEN 'mine' THEN c.state = 'open' AND c.assignee_staff_id = a.staff_id
               WHEN 'closed' THEN c.state = 'closed'
               ELSE c.state = 'open' AND substr(p_filter, 7) = ANY (c.labels) END END
       ORDER BY c.since NULLS LAST, c.active_at DESC, c.id LIMIT p_limit OFFSET coalesce(p_offset, 0))
    SELECT jsonb_build_object('role', a.role, 'can_write', a.role <> 'owner', 'now', v_now,
      'sla_minutes', coalesce((public.setting_value_at('SET-20', NULL, v_now) #>> '{}')::integer, 15),
      'unanswered', (SELECT count(*) FROM q WHERE q.since IS NOT NULL),
      'conversations', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'id', c.id, 'branch_id', c.branch_id, 'branch_name', b.name, 'contact_wa_id', c.contact_wa_id, 'contact_name_enc', c.contact_name_enc,
          'patient_id', c.patient_id, 'patient_name', (SELECT pt.full_name FROM public.patients pt WHERE pt.tenant_id = c.tenant_id AND pt.id = c.patient_id),
          'assignee_staff_id', c.assignee_staff_id, 'assignee_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.assignee_staff_id),
          'state', c.state, 'labels', to_jsonb(c.labels), 'last_inbound_at', c.last_inbound_at, 'window_expires_at', c.window_expires_at,
          'window_open', c.window_expires_at IS NOT NULL AND v_now < c.window_expires_at, 'first_response_at', c.first_response_at,
          'awaiting_reply', c.since IS NOT NULL, 'waiting_since', c.since, 'last_activity_at', c.active_at)
          ORDER BY c.since NULLS LAST, c.active_at DESC, c.id)
        FROM hit c LEFT JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id), '[]'::jsonb),
      'total', coalesce((SELECT max(h.total) FROM hit h), 0)));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.inbox_thread_get(p_conversation uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  c public.conversations;
  v_now timestamptz;
  v_cluster uuid[];
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.approval_actor() x;
  IF a.role NOT IN ('owner','central_cs','manager','fo_cashier','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the inbox' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.conversations x WHERE x.tenant_id = a.tenant_id AND x.id = p_conversation;
  IF c.id IS NULL OR NOT public.inbox_readable(c.tenant_id, c.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: conversation not found' USING ERRCODE = 'P0002';
  END IF;
  v_now := clock_timestamp();
  v_cluster := CASE WHEN c.patient_id IS NOT NULL THEN public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, c.patient_id)) END;
  RETURN jsonb_build_object('role', a.role, 'can_write', a.role <> 'owner', 'now', v_now,
    'promo', CASE WHEN NOT public.campaign_gate_open(c.tenant_id) THEN 'locked' WHEN c.patient_id IS NOT NULL AND public.promo_number_recorded(c.tenant_id, c.patient_id, c.contact_wa_id)
                       AND public.promo_allowed(c.tenant_id, c.patient_id) THEN 'open' ELSE 'refused' END,
    'conversation', jsonb_build_object('id', c.id, 'branch_id', c.branch_id, 'contact_wa_id', c.contact_wa_id, 'contact_name_enc', c.contact_name_enc,
      'patient_id', c.patient_id, 'assignee_staff_id', c.assignee_staff_id, 'state', c.state, 'labels', to_jsonb(c.labels), 'stop_requested_at',
      CASE WHEN c.patient_id IS NOT NULL AND public.promo_allowed(c.tenant_id, c.patient_id) THEN NULL ELSE c.stop_requested_at END,
      'window_expires_at', c.window_expires_at, 'window_open', c.window_expires_at IS NOT NULL AND v_now < c.window_expires_at,
      'last_inbound_at', c.last_inbound_at, 'answered_outside_at', c.answered_outside_at,
      'answered_outside_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.answered_outside_by),
      'sending', public.inbox_can_send(c.tenant_id, c.waba_id, c.wa_number_id)),
    'messages', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'direction', m.direction, 'sent_via', m.sent_via, 'kind', m.kind,
        'body_enc', m.body_enc, 'template_name', (SELECT t.name FROM public.wa_templates t WHERE t.tenant_id = m.tenant_id AND t.id = m.template_id),
        'media_mime_type', m.media_mime_type, 'status', m.status, 'at', coalesce(m.provider_at, m.sent_at, m.created_at),
        'author_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = m.tenant_id AND s.id = m.author_staff_id))
        ORDER BY coalesce(m.provider_at, m.sent_at, m.created_at), m.id)
      FROM public.messages m WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id), '[]'::jsonb),
    'patient', CASE WHEN c.patient_id IS NULL THEN NULL ELSE (SELECT jsonb_build_object('id', pt.id, 'full_name', pt.full_name, 'mrn', pt.mrn,
        'marketing_consent', EXISTS (SELECT 1 FROM public.consents k WHERE k.tenant_id = c.tenant_id AND k.purpose = 'marketing_wa'
                                       AND k.withdrawn_at IS NULL AND k.patient_id = ANY (v_cluster)),
        'next_appointment_at', (SELECT min(ap.starts_at) FROM public.appointments ap WHERE ap.tenant_id = c.tenant_id AND ap.patient_id = ANY (v_cluster)
                                  AND ap.starts_at >= v_now AND ap.state IN ('booked','confirmed')))
      FROM public.patients pt WHERE pt.tenant_id = c.tenant_id AND pt.id = public.patient_canonical(c.tenant_id, c.patient_id)) END,
    'templates', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'language', t.language, 'category', t.category,
        'param_count', t.param_count, 'body', t.body) ORDER BY t.name, t.language)
      FROM public.wa_templates t WHERE t.tenant_id = c.tenant_id AND t.waba_id = c.waba_id AND t.status = 'approved' AND t.name <> 'ajakan_ulasan'), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.inbox_conversation_update(p_conversation uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.inbox_actor();
  c public.conversations;
  v_now timestamptz;
  v_action text := p ->> 'action';
  v_uuid uuid;
  v_assignee uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(v_action, '') NOT IN ('assign','unassign','route','match','close','reopen','labels','answered')
     OR p - 'action' - 'staff_id' - 'branch_id' - 'patient_id' - 'labels' - 'reason' - 'seen_at' <> '{}'::jsonb OR (p ? 'seen_at') <> (v_action = 'answered')
     OR p ? 'reason' AND (v_action <> 'match' OR p ->> 'reason' IS NULL OR p ->> 'reason' NOT IN ('nomor_baru','nomor_kedua','nomor_keluarga')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: update' USING ERRCODE = '22023';
  END IF;
  c := public.inbox_conversation_for(a.tenant_id, p_conversation);
  v_now := clock_timestamp();
  BEGIN
    v_uuid := coalesce(p ->> 'staff_id', p ->> 'branch_id', p ->> 'patient_id')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: id' USING ERRCODE = '22023';
  END;
  IF v_action = 'assign' THEN
    -- an active inbox member who can read this conversation's branch
    IF NOT EXISTS (
         SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
          WHERE s.tenant_id = c.tenant_id AND s.id = v_uuid AND m.effective_from <= v_now AND (m.effective_to IS NULL OR m.effective_to > v_now)
            AND (EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role = 'central_cs')
              OR EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id
                           AND sb.role IN ('manager','fo_cashier','bc') AND (c.branch_id IS NULL OR sb.branch_id = c.branch_id)))) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.conversations SET assignee_staff_id = v_uuid, assigned_at = v_now, updated_at = v_now WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSIF v_action = 'unassign' THEN
    UPDATE public.conversations SET assignee_staff_id = NULL, assigned_at = NULL, updated_at = v_now WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSIF v_action = 'route' THEN
    -- a brand-wide conversation to one of the caller's branches (or any branch for central_cs); then SET-42
    IF c.branch_id IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_routed' USING ERRCODE = '55000';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = c.tenant_id AND b.id = v_uuid)
       OR (a.role <> 'central_cs' AND NOT public.app_branch_allowed(v_uuid)) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
    END IF;
    -- whoever cannot read the inbox of that branch does not keep the chat: nobody there would see that it waits
    IF NOT public.staff_works_at(c.tenant_id, c.assignee_staff_id, v_uuid, ARRAY['central_cs','manager','fo_cashier','bc'], v_now, NULL, NULL) THEN
      c.assignee_staff_id := NULL;
      c.assigned_at := NULL;
    END IF;
    v_assignee := CASE WHEN c.assignee_staff_id IS NULL AND public.inbox_assignment_mode(c.tenant_id, v_uuid, v_now) = 'bergilir'
                       THEN public.inbox_next_assignee(c.tenant_id, v_uuid, v_now) END;
    UPDATE public.conversations SET branch_id = v_uuid, updated_at = v_now,
           assignee_staff_id = coalesce(c.assignee_staff_id, v_assignee), assigned_at = CASE WHEN v_assignee IS NOT NULL THEN v_now ELSE c.assigned_at END
     WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSIF v_action = 'match' THEN
    IF NOT EXISTS (SELECT 1 FROM public.patients pt WHERE pt.tenant_id = c.tenant_id AND pt.id = v_uuid) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
    END IF;
    IF public.promo_number_recorded(c.tenant_id, v_uuid, c.contact_wa_id) THEN
      p := p - 'reason';
    ELSIF NOT p ? 'reason' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: match_reason_required' USING ERRCODE = '55000';
    END IF;
    c.stop_requested_at := (SELECT max(x.stop_requested_at) FROM public.conversations x WHERE x.tenant_id = c.tenant_id AND (x.id = c.id OR x.contact_wa_id = c.contact_wa_id));
    UPDATE public.conversations SET patient_id = public.patient_canonical(c.tenant_id, v_uuid), stop_requested_at = c.stop_requested_at, updated_at = v_now WHERE tenant_id = c.tenant_id AND id = c.id;
    IF c.stop_requested_at IS NOT NULL THEN
      PERFORM public.promo_stop_apply(c.tenant_id, c.branch_id, public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, v_uuid)), c.stop_requested_at);
    END IF;
  ELSIF v_action = 'answered' THEN
    -- the clinic answered from its own WhatsApp: the wait ends, except for a message that came after what the reader had on the screen
    IF c.last_inbound_at IS NULL OR c.state <> 'open' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: nothing_to_answer' USING ERRCODE = '55000';
    END IF;
    BEGIN
      IF c.last_inbound_at > (p ->> 'seen_at')::timestamptz THEN
        RAISE EXCEPTION 'ERR_VERSION_CONFLICT: new_message' USING ERRCODE = '55000';
      END IF;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: seen_at' USING ERRCODE = '22023';
    END;
    IF c.answered_outside_at IS NULL OR c.answered_outside_at < c.last_inbound_at THEN -- a second press changes nothing
      UPDATE public.conversations SET answered_outside_at = v_now, answered_outside_by = a.staff_id, first_response_at = coalesce(first_response_at, v_now), updated_at = v_now
       WHERE tenant_id = c.tenant_id AND id = c.id;
    END IF;
  ELSIF v_action IN ('close','reopen') THEN
    UPDATE public.conversations SET state = CASE WHEN v_action = 'close' THEN 'closed' ELSE 'open' END, updated_at = v_now
     WHERE tenant_id = c.tenant_id AND id = c.id;
  ELSE
    IF jsonb_typeof(p -> 'labels') IS DISTINCT FROM 'array' OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(p -> 'labels') e WHERE jsonb_typeof(e) <> 'string' OR (e #>> '{}') !~ '^[a-z][a-z0-9_]{1,30}$') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: labels' USING ERRCODE = '22023';
    END IF;
    UPDATE public.conversations SET labels = ARRAY(SELECT DISTINCT e #>> '{}' FROM jsonb_array_elements(p -> 'labels') e ORDER BY 1), updated_at = v_now
     WHERE tenant_id = c.tenant_id AND id = c.id;
  END IF;
  PERFORM public.audit_append('settings_change', 'conversation', c.id, 'success', 'inbox_' || v_action || coalesce('_' || (p ->> 'reason'), ''));
  RETURN (SELECT jsonb_build_object('id', x.id, 'branch_id', x.branch_id, 'assignee_staff_id', x.assignee_staff_id, 'patient_id', x.patient_id,
                  'state', x.state, 'labels', to_jsonb(x.labels)) FROM public.conversations x WHERE x.tenant_id = c.tenant_id AND x.id = c.id);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: update' USING ERRCODE = '22023';
END
$function$;
