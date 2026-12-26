-- 0468_message_media: ugrowt
-- VW-4 (T-090, TD-23): the photo a patient sends by WhatsApp. Meta keeps it 7 days behind its media id; the first person who opens it in Pesan has it
-- fetched (outside any transaction) and stored here, sealed for this message, so it opens again later. It goes away together with the text of the
-- chat (contact clearing). Expand only: one table, its guard, one trigger on messages, two new definers.
CREATE TABLE "message_media" (
	"tenant_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sealed" "bytea" NOT NULL,
	"stored_by" uuid NOT NULL,
	"stored_as" text NOT NULL,
	"stored_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "message_media_tenant_id_message_id_pk" PRIMARY KEY("tenant_id","message_id"),
	CONSTRAINT "message_media_check" CHECK ("message_media"."content_type" in ('image/jpeg','image/png','image/webp') and "message_media"."size_bytes" between 1 and 5242880
      and octet_length("message_media"."sealed") = "message_media"."size_bytes" + 96 and substring("message_media"."sealed" from 1 for 4) = '\x4b4d4f31'::bytea
      and "message_media"."stored_as" in ('owner','central_cs','manager','fo_cashier','bc'))
);--> statement-breakpoint
ALTER TABLE "message_media" ADD CONSTRAINT "message_media_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_media" ADD CONSTRAINT "message_media_message_fk" FOREIGN KEY ("tenant_id","message_id") REFERENCES "public"."messages"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_media" ADD CONSTRAINT "message_media_stored_by_fk" FOREIGN KEY ("tenant_id","stored_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.message_media ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.message_media FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.message_media', 'tenant-shared', 'messaging', '{}', 'inbox_media_open, inbox_media_store (src/modules/messaging/inbox/media.ts)', 'the conversation''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.message_media', 'never');--> statement-breakpoint
CREATE FUNCTION public.message_media_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a stored photo never changes' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.messages m WHERE m.tenant_id = OLD.tenant_id AND m.id = OLD.message_id AND m.clearing_id IS NOT NULL) THEN
      RAISE EXCEPTION 'a stored photo goes away only with the text of its chat' USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.messages m WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.message_id AND m.kind = 'media' AND m.clearing_id IS NULL) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: message not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.message_media_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER message_media_guard BEFORE INSERT OR UPDATE OR DELETE ON public.message_media FOR EACH ROW EXECUTE FUNCTION public.message_media_guard();--> statement-breakpoint
ALTER TABLE public.message_media ENABLE ALWAYS TRIGGER message_media_guard;--> statement-breakpoint
CREATE TRIGGER message_media_no_truncate BEFORE TRUNCATE ON public.message_media FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.message_media ENABLE ALWAYS TRIGGER message_media_no_truncate;--> statement-breakpoint
-- Every way a chat is cleared (on request 0239, by time 0264, and any later one) sets clearing_id; the photo goes in the same transaction.
CREATE FUNCTION public.message_media_clear() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  DELETE FROM public.message_media x WHERE x.tenant_id = NEW.tenant_id AND x.message_id = NEW.id;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.message_media_clear() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER messages_media_clear AFTER UPDATE OF clearing_id ON public.messages FOR EACH ROW WHEN (NEW.clearing_id IS NOT NULL) EXECUTE FUNCTION public.message_media_clear();--> statement-breakpoint
ALTER TABLE public.messages ENABLE ALWAYS TRIGGER messages_media_clear;--> statement-breakpoint
-- Who may open the photo of a message: the readers of the chat, at their branches. One rule for both definers.
CREATE FUNCTION public.inbox_media_message(p_message uuid, OUT a_tenant uuid, OUT a_staff uuid, OUT a_role text, OUT m public.messages, OUT c public.conversations)
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a_tenant, a_staff, a_role FROM public.approval_actor() x;
  IF a_role NOT IN ('owner','central_cs','manager','fo_cashier','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the inbox' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM public.messages x WHERE x.tenant_id = a_tenant AND x.id = p_message;
  SELECT * INTO c FROM public.conversations x WHERE x.tenant_id = a_tenant AND x.id = m.conversation_id;
  IF m.id IS NULL OR m.kind <> 'media' OR m.clearing_id IS NOT NULL OR NOT public.inbox_readable(c.tenant_id, c.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: message not found' USING ERRCODE = 'P0002';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.inbox_media_message(uuid) FROM PUBLIC;--> statement-breakpoint
-- The stored photo (each opening in Log Audit), or what the server needs to fetch it: Meta's id, the number and the clinic's sealed token.
-- `encrypted_token` null and `sealed` null: the account of this chat is not linked any more, so the photo cannot be fetched.
CREATE FUNCTION public.inbox_media_open(p_message uuid)
RETURNS TABLE (content_type text, sealed bytea, media_meta_id text, media_mime_type text, phone_number_id text, encrypted_token text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  s public.message_media;
BEGIN
  SELECT * INTO a FROM public.inbox_media_message(p_message);
  SELECT * INTO s FROM public.message_media x WHERE x.tenant_id = a.a_tenant AND x.message_id = p_message;
  IF s.message_id IS NOT NULL THEN
    PERFORM public.audit_append('media_view', 'message', p_message, 'success', 'message_photo_viewed');
    RETURN QUERY SELECT s.content_type, s.sealed, NULL::text, NULL::text, NULL::text, NULL::text;
    RETURN;
  END IF;
  RETURN QUERY SELECT NULL::text, NULL::bytea, (a.m).media_meta_id, (a.m).media_mime_type, n.phone_number_id, t.encrypted_token
    FROM public.wa_numbers n
    LEFT JOIN public.waba_accounts w ON w.tenant_id = n.tenant_id AND w.id = n.waba_id AND w.state <> 'revoked'
    LEFT JOIN public.token_vault t ON t.tenant_id = w.tenant_id AND t.waba_id = w.id AND t.revoked_at IS NULL
   WHERE n.tenant_id = a.a_tenant AND n.id = (a.c).wa_number_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.inbox_media_open(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.inbox_media_open(uuid) TO clinic_app;--> statement-breakpoint
-- After the fetch, in a second transaction: the rights are asked again, the first stored copy stays, the opening is written down.
CREATE FUNCTION public.inbox_media_store(p_message uuid, p_type text, p_size integer, p_sealed bytea) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.inbox_media_message(p_message);
  INSERT INTO public.message_media (tenant_id, message_id, content_type, size_bytes, sealed, stored_by, stored_as)
  VALUES (a.a_tenant, p_message, p_type, p_size, p_sealed, a.a_staff, a.a_role) ON CONFLICT (tenant_id, message_id) DO NOTHING;
  PERFORM public.audit_append('media_view', 'message', p_message, 'success', 'message_photo_viewed');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.inbox_media_store(uuid, text, integer, bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.inbox_media_store(uuid, text, integer, bytea) TO clinic_app;
