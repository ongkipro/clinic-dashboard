-- 0482_pesan_quick_replies_notes_pages: wgrowt (VF-1, PR-28)
-- Pesan for many chats: search by name or number and pages (inbox_page), the clinic's own quick replies, and a short internal note on a chat.
-- Expand only: two tables, their guards, five new functions; inbox_list answers as before, from inbox_page.
CREATE TABLE "quick_replies" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"saved_by" uuid NOT NULL,
	"saved_as" text NOT NULL,
	"command_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "quick_replies_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "quick_replies_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "quick_replies_check" CHECK (length(btrim("quick_replies"."title")) between 2 and 40 and length(btrim("quick_replies"."body")) between 2 and 1000 and "quick_replies"."version" > 0
      and "quick_replies"."saved_as" in ('owner','admin_pusat','central_cs','manager') and "quick_replies"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
CREATE TABLE "conversation_notes" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"body_enc" text NOT NULL,
	"body_dek_ref" text NOT NULL,
	"author_staff_id" uuid NOT NULL,
	"author_as" text NOT NULL,
	"command_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "conversation_notes_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "conversation_notes_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "conversation_notes_check" CHECK ("conversation_notes"."body_enc" ~ '^v1\.[1-9][0-9]{0,8}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' and "conversation_notes"."body_dek_ref" ~ '^dek:v[1-9][0-9]{0,8}$'
      and "conversation_notes"."author_as" in ('central_cs','manager','fo_cashier','bc') and "conversation_notes"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
ALTER TABLE "quick_replies" ADD CONSTRAINT "quick_replies_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quick_replies" ADD CONSTRAINT "quick_replies_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quick_replies" ADD CONSTRAINT "quick_replies_saved_by_fk" FOREIGN KEY ("tenant_id","saved_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_notes" ADD CONSTRAINT "conversation_notes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_notes" ADD CONSTRAINT "conversation_notes_conversation_fk" FOREIGN KEY ("tenant_id","conversation_id") REFERENCES "public"."conversations"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_notes" ADD CONSTRAINT "conversation_notes_author_fk" FOREIGN KEY ("tenant_id","author_staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversation_notes_conversation_idx" ON "conversation_notes" USING btree ("tenant_id","conversation_id","created_at");--> statement-breakpoint
ALTER TABLE public.quick_replies ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.conversation_notes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.quick_replies, public.conversation_notes FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.quick_replies', 'tenant-shared', 'messaging', '{}', 'quick_reply_save, quick_reply_list (src/modules/messaging/inbox/replies.ts)', 'one branch, or null = every branch'),
  ('public.conversation_notes', 'tenant-shared', 'messaging', '{}', 'inbox_note_add, inbox_note_list (src/modules/messaging/inbox/replies.ts)', 'the conversation''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.quick_replies', 'config'), ('public.conversation_notes', 'never');
--> statement-breakpoint
CREATE FUNCTION public.quick_replies_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a quick reply is archived, never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND ((NEW.id, NEW.tenant_id, NEW.command_key, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.command_key, OLD.created_at) OR NEW.version <> OLD.version + 1) THEN
    RAISE EXCEPTION 'a quick reply keeps its identity' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.quick_replies_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER quick_replies_guard BEFORE INSERT OR UPDATE OR DELETE ON public.quick_replies FOR EACH ROW EXECUTE FUNCTION public.quick_replies_guard();--> statement-breakpoint
ALTER TABLE public.quick_replies ENABLE ALWAYS TRIGGER quick_replies_guard;--> statement-breakpoint
CREATE TRIGGER quick_replies_no_truncate BEFORE TRUNCATE ON public.quick_replies FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.quick_replies ENABLE ALWAYS TRIGGER quick_replies_no_truncate;
--> statement-breakpoint
-- A note never changes. It goes away only together with the text of its chat.
CREATE FUNCTION public.conversation_notes_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a note on a chat never changes' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.conversations c WHERE c.tenant_id = OLD.tenant_id AND c.id = OLD.conversation_id AND c.clearing_id IS NOT NULL) THEN
      RAISE EXCEPTION 'a note goes away only with the text of its chat' USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.conversation_notes_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER conversation_notes_guard BEFORE INSERT OR UPDATE OR DELETE ON public.conversation_notes FOR EACH ROW EXECUTE FUNCTION public.conversation_notes_guard();--> statement-breakpoint
ALTER TABLE public.conversation_notes ENABLE ALWAYS TRIGGER conversation_notes_guard;--> statement-breakpoint
CREATE TRIGGER conversation_notes_no_truncate BEFORE TRUNCATE ON public.conversation_notes FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.conversation_notes ENABLE ALWAYS TRIGGER conversation_notes_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.conversation_notes_clear() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM public.conversation_notes x WHERE x.tenant_id = NEW.tenant_id AND x.conversation_id = NEW.id;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.conversation_notes_clear() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER conversations_notes_clear AFTER UPDATE OF clearing_id ON public.conversations FOR EACH ROW WHEN (NEW.clearing_id IS NOT NULL) EXECUTE FUNCTION public.conversation_notes_clear();--> statement-breakpoint
ALTER TABLE public.conversations ENABLE ALWAYS TRIGGER conversations_notes_clear;
--> statement-breakpoint
-- The replies a person may use: those of every branch and of the branches they work at. The writers also see the archived ones.
CREATE FUNCTION public.quick_reply_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_all boolean;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.approval_actor() x;
  IF a.role NOT IN ('owner','admin_pusat','central_cs','manager','fo_cashier','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read quick replies' USING ERRCODE = '42501';
  END IF;
  v_all := a.role IN ('owner','admin_pusat','central_cs');
  RETURN jsonb_build_object('role', a.role, 'can_write', v_all OR a.role = 'manager', 'every_branch', v_all, 'limit', 30,
    'used', (SELECT count(*) FROM public.quick_replies r WHERE r.tenant_id = a.tenant_id AND r.is_active),
    'replies', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'branch_id', r.branch_id, 'branch_name', b.name, 'title', r.title, 'body', r.body, 'active', r.is_active,
          'version', r.version, 'updated_at', r.updated_at, 'saved_by', s.display_name, 'editable', v_all OR a.role = 'manager' AND r.branch_id IS NOT NULL) ORDER BY r.is_active DESC, lower(r.title), r.id)
        FROM public.quick_replies r JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.saved_by LEFT JOIN public.branches b ON b.tenant_id = r.tenant_id AND b.id = r.branch_id
       WHERE r.tenant_id = a.tenant_id AND (r.is_active OR v_all OR a.role = 'manager') AND (v_all OR r.branch_id IS NULL OR public.app_branch_allowed(r.branch_id))), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.quick_reply_list() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.quick_reply_list() TO clinic_app;
--> statement-breakpoint
-- p: {id?, version?, branch_id?, title, body, active}. A new one, or a changed one with the version the writer saw. A manager writes for the own branch only.
CREATE FUNCTION public.quick_reply_save(p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  r public.quick_replies;
  v_branch uuid;
  v_active boolean;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','central_cs','manager']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not write quick replies' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('configuration') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: configuration' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'id' - 'version' - 'branch_id' - 'title' - 'body' - 'active' <> '{}'::jsonb OR jsonb_typeof(p -> 'active') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reply' USING ERRCODE = '22023';
  END IF;
  v_branch := (p ->> 'branch_id')::uuid;
  v_active := (p ->> 'active')::boolean;
  SELECT * INTO r FROM public.quick_replies x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF r.id IS NOT NULL THEN
    RETURN r.id;
  END IF;
  IF p ? 'id' THEN
    SELECT * INTO r FROM public.quick_replies x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'id')::uuid FOR UPDATE;
    IF r.id IS NULL OR a.role = 'manager' AND (r.branch_id IS NULL OR NOT public.app_branch_allowed(r.branch_id)) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: reply not found' USING ERRCODE = 'P0002';
    END IF;
    IF r.version IS DISTINCT FROM (p ->> 'version')::integer THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: changed' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF v_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch)
     OR a.role = 'manager' AND (v_branch IS NULL OR NOT public.app_branch_allowed(v_branch)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_active AND r.is_active IS DISTINCT FROM true AND (SELECT count(*) FROM public.quick_replies x WHERE x.tenant_id = a.tenant_id AND x.is_active) >= 30 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: reply_limit' USING ERRCODE = '55000';
  END IF;
  IF r.id IS NULL THEN
    INSERT INTO public.quick_replies (tenant_id, branch_id, title, body, is_active, saved_by, saved_as, command_key)
    VALUES (a.tenant_id, v_branch, btrim(p ->> 'title'), btrim(p ->> 'body'), v_active, a.staff_id, a.role, p_key) RETURNING * INTO r;
  ELSE
    UPDATE public.quick_replies x SET branch_id = v_branch, title = btrim(p ->> 'title'), body = btrim(p ->> 'body'), is_active = v_active, version = x.version + 1,
           saved_by = a.staff_id, saved_as = a.role, updated_at = clock_timestamp() WHERE x.tenant_id = a.tenant_id AND x.id = r.id;
  END IF;
  PERFORM public.audit_append('settings_change', 'quick_reply', r.id, 'success', CASE WHEN v_active THEN 'quick_reply_saved' ELSE 'quick_reply_archived' END);
  RETURN r.id;
EXCEPTION
  WHEN check_violation OR not_null_violation OR invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reply' USING ERRCODE = '22023';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.quick_reply_save(text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.quick_reply_save(text, jsonb) TO clinic_app;
--> statement-breakpoint
-- A note for the colleagues on a chat. It has its own table and no way to the sender: no send command, queue or port reads conversation_notes.
CREATE FUNCTION public.inbox_note_add(p_key text, p_conversation uuid, p_body_enc text, p_dek_ref text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.inbox_actor();
  c public.conversations;
  v_id uuid;
BEGIN
  c := public.inbox_conversation_for(a.tenant_id, p_conversation);
  SELECT x.id INTO v_id FROM public.conversation_notes x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF c.clearing_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_cleared' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.conversation_notes (tenant_id, conversation_id, body_enc, body_dek_ref, author_staff_id, author_as, command_key)
  VALUES (a.tenant_id, c.id, p_body_enc, p_dek_ref, a.staff_id, a.role, p_key) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'conversation', c.id, 'success', 'inbox_note_added');
  RETURN v_id;
EXCEPTION WHEN check_violation OR not_null_violation THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.inbox_note_add(text, uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.inbox_note_add(text, uuid, text, text) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.inbox_note_list(p_conversation uuid) RETURNS TABLE (id uuid, body_enc text, author_name text, at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.approval_actor() x;
  IF a.role NOT IN ('owner','central_cs','manager','fo_cashier','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the inbox' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.conversations c WHERE c.tenant_id = a.tenant_id AND c.id = p_conversation AND public.inbox_readable(c.tenant_id, c.branch_id)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: conversation not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN QUERY SELECT x.id, x.body_enc, s.display_name, x.created_at FROM public.conversation_notes x JOIN public.staff s ON s.tenant_id = x.tenant_id AND s.id = x.author_staff_id
    WHERE x.tenant_id = a.tenant_id AND x.conversation_id = p_conversation ORDER BY x.created_at DESC, x.id DESC LIMIT 50;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.inbox_note_list(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.inbox_note_list(uuid) TO clinic_app;
--> statement-breakpoint
-- The sealed names people gave themselves in WhatsApp, of the chats without a patient: the server opens them to search by name (SQL cannot).
-- lazy: the newest 2,000; upgrade = a keyed search token per word when a clinic has more strangers than that in its inbox.
CREATE FUNCTION public.inbox_contact_names() RETURNS TABLE (id uuid, contact_name_enc text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.approval_actor() x;
  IF a.role NOT IN ('owner','central_cs','manager','fo_cashier','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the inbox' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT c.id, c.contact_name_enc FROM public.conversations c
    WHERE c.tenant_id = a.tenant_id AND c.patient_id IS NULL AND c.contact_name_enc IS NOT NULL AND public.inbox_readable(c.tenant_id, c.branch_id)
    ORDER BY greatest(c.last_inbound_at, c.last_outbound_at, c.created_at) DESC, c.id LIMIT 2000;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.inbox_contact_names() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.inbox_contact_names() TO clinic_app;
--> statement-breakpoint
-- The body of inbox_list (0365) for one page: p_limit rows from p_offset on (null = all), and `total`. p_search looks in the patient's name and in the
-- digits of the number; p_ids are the chats whose sealed contact name matched (inbox_contact_names). A search looks in open and finished chats alike.
CREATE FUNCTION public.inbox_page(p_filter text, p_branch uuid, p_search text, p_ids uuid[], p_limit integer, p_offset integer)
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
        CROSS JOIN LATERAL (SELECT max(coalesce(m.sent_at, m.provider_at, m.created_at)) AS at FROM public.messages m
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
REVOKE ALL ON FUNCTION public.inbox_page(text, uuid, text, uuid[], integer, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.inbox_page(text, uuid, text, uuid[], integer, integer) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.inbox_list(p_filter text, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN public.inbox_page(p_filter, p_branch, NULL, NULL, NULL, 0);
END
$$;
