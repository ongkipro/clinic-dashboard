-- 0366_lead_contacts: x-b-growth
-- Hubungi Lagi on a lead: every contact with its result (insert-only), the day to reach the person again on the lead, the lists of today and of
-- late ones, and the counts of one day per person (Rekap Hari Ini). Booking, losing or clearing takes the day away; a clearing also empties the note.
CREATE TABLE "lead_contacts" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"result" text NOT NULL,
	"next_on" date,
	"note" text,
	"actor_id" uuid NOT NULL,
	"actor_role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"command_key" text NOT NULL,
	CONSTRAINT "lead_contacts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "lead_contacts_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "lead_contacts_check" CHECK ("lead_contacts"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "lead_contacts"."result" in ('dijawab','tidak_merespons','minta_dihubungi_lagi')
      and ("lead_contacts"."result" <> 'minta_dihubungi_lagi' or "lead_contacts"."next_on" is not null)
      and ("lead_contacts"."note" is null or length(btrim("lead_contacts"."note")) between 3 and 200)
      and "lead_contacts"."actor_role" in ('central_cs','bc','manager'))
);--> statement-breakpoint
ALTER TABLE "lead_contacts" ADD CONSTRAINT "lead_contacts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_contacts" ADD CONSTRAINT "lead_contacts_lead_fk" FOREIGN KEY ("tenant_id","lead_id") REFERENCES "public"."leads"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_contacts" ADD CONSTRAINT "lead_contacts_actor_fk" FOREIGN KEY ("tenant_id","actor_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lead_contacts_lead_idx" ON "lead_contacts" USING btree ("tenant_id","lead_id","created_at");--> statement-breakpoint
CREATE INDEX "lead_contacts_day_idx" ON "lead_contacts" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "lead_events_day_idx" ON "lead_events" USING btree ("tenant_id","created_at");--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "contact_next_on" date;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_contact_next_check" CHECK ("leads"."contact_next_on" is null or "leads"."stage" in ('new','contacted'));--> statement-breakpoint
CREATE INDEX "leads_contact_next_idx" ON "leads" USING btree ("tenant_id","contact_next_on") WHERE "leads"."contact_next_on" is not null;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.leads_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'leads are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.stage <> 'new' THEN
      RAISE EXCEPTION 'a lead starts new' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- 0366: only a lead that is not booked, closed or cleared has a day to be reached again
  IF NEW.stage NOT IN ('new','contacted') OR NEW.clearing_id IS NOT NULL THEN
    NEW.contact_next_on := NULL;
  END IF;
  -- 0228: the one change that empties a row: contact_clearing_decide, with its report. Nothing changes a cleared row again.
  IF TG_OP = 'UPDATE' AND OLD.clearing_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_cleared' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.clearing_id IS NOT NULL THEN
    IF NOT public.contact_clearing_live(OLD.tenant_id, NEW.clearing_id) OR OLD.patient_id IS NOT NULL OR num_nonnulls(NEW.contact_name_enc, NEW.contact_name_dek_ref, NEW.contact_phone, NEW.lost_note) > 0 OR NEW.stage <> 'lost'
       OR to_jsonb(NEW) - ARRAY['clearing_id','contact_name_enc','contact_name_dek_ref','contact_phone','lost_note','stage','lost_reason','lost_at','updated_at','contact_next_on'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['clearing_id','contact_name_enc','contact_name_dek_ref','contact_phone','lost_note','stage','lost_reason','lost_at','updated_at','contact_next_on'] THEN
      RAISE EXCEPTION 'a clearing empties the contact and nothing else' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.source, NEW.command_key, NEW.created_by, NEW.created_as, NEW.created_at)
       IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.source, OLD.command_key, OLD.created_by, OLD.created_as, OLD.created_at)
     OR OLD.conversation_id IS NOT NULL AND NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
     OR OLD.branch_id IS NOT NULL AND NEW.branch_id IS NULL
     OR OLD.first_response_at IS NOT NULL AND NEW.first_response_at IS DISTINCT FROM OLD.first_response_at
     OR OLD.stage = 'converted' AND to_jsonb(NEW) - 'updated_at' IS DISTINCT FROM to_jsonb(OLD) - 'updated_at'
     OR NOT public.lead_stage_edge(OLD.stage, NEW.stage) THEN
    RAISE EXCEPTION 'a lead keeps its identity; its stage moves along the pipeline only' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.lead_contacts_guard() RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
BEGIN
  -- insert-only; the one change is the note of a cleared lead, which goes with the name and the number (0228)
  IF TG_OP = 'UPDATE' AND NEW.note IS NULL AND to_jsonb(NEW) - 'note' = to_jsonb(OLD) - 'note'
     AND EXISTS (SELECT 1 FROM public.leads l WHERE l.tenant_id = OLD.tenant_id AND l.id = OLD.lead_id AND l.clearing_id IS NOT NULL) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'contacts of a lead are never changed or deleted' USING ERRCODE = '42501';
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.lead_contacts_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER lead_contacts_guard BEFORE UPDATE OR DELETE ON public.lead_contacts FOR EACH ROW EXECUTE FUNCTION public.lead_contacts_guard();--> statement-breakpoint
ALTER TABLE public.lead_contacts ENABLE ALWAYS TRIGGER lead_contacts_guard;--> statement-breakpoint
CREATE TRIGGER lead_contacts_no_truncate BEFORE TRUNCATE ON public.lead_contacts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.lead_contacts ENABLE ALWAYS TRIGGER lead_contacts_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.lead_contacts_cleared() RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
BEGIN
  -- on request and by time (contact_clearing_apply): whichever path cleared the lead, its contact notes go too
  UPDATE public.lead_contacts c SET note = NULL WHERE c.tenant_id = NEW.tenant_id AND c.lead_id = NEW.id AND c.note IS NOT NULL;
  RETURN NULL;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.lead_contacts_cleared() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER leads_contacts_cleared AFTER UPDATE OF clearing_id ON public.leads FOR EACH ROW WHEN (OLD.clearing_id IS NULL AND NEW.clearing_id IS NOT NULL) EXECUTE FUNCTION public.lead_contacts_cleared();--> statement-breakpoint
ALTER TABLE public.leads ENABLE ALWAYS TRIGGER leads_contacts_cleared;--> statement-breakpoint
ALTER TABLE public.lead_contacts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY lead_contacts_read ON public.lead_contacts FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND EXISTS (SELECT 1 FROM public.leads l WHERE l.tenant_id = lead_contacts.tenant_id AND l.id = lead_contacts.lead_id AND public.leads_readable(l.tenant_id, l.branch_id, l.assignee_staff_id)));--> statement-breakpoint
-- the note is read through lead_get only, which decides who sees it
GRANT SELECT (id, tenant_id, lead_id, result, next_on, actor_id, actor_role, created_at, command_key) ON public.lead_contacts TO clinic_app;--> statement-breakpoint
CREATE POLICY lead_contacts_operator_read ON public.lead_contacts FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.lead_contacts', tenant_id, id));--> statement-breakpoint
GRANT SELECT (id, tenant_id, lead_id, result, next_on, actor_id, actor_role, created_at, command_key) ON public.lead_contacts TO clinic_operator;--> statement-breakpoint
GRANT SELECT (contact_next_on) ON public.leads TO clinic_app, clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.lead_contacts', 'tenant-shared', 'crm', '{owner,central_cs,marketing,auditor,manager,bc}', 'lead_contact_record (src/modules/crm/leads)', 'the lead''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.lead_contacts', 'personal');--> statement-breakpoint
CREATE FUNCTION public.lead_contact_record(p_key text, p_lead uuid, p jsonb) RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
-- Catat Kontak: what came of it, and when to reach the person again. The first contact of a new lead is its first response (Dihubungi).
DECLARE
  a record := public.lead_actor();
  l public.leads;
  v_id uuid;
  v_now timestamptz;
  v_today date;
  v_next date;
  v_from text;
  v_note text := NULLIF(btrim(coalesce(p ->> 'note', '')), '');
BEGIN
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot change leads now' USING ERRCODE = '42501';
  END IF;
  SELECT x.id INTO v_id FROM public.lead_contacts x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key AND x.lead_id = p_lead AND x.actor_id = a.staff_id;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'result' - 'next_on' - 'note' <> '{}'::jsonb
     OR coalesce(p ->> 'result', '') NOT IN ('dijawab','tidak_merespons','minta_dihubungi_lagi') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: contact_result' USING ERRCODE = '22023';
  END IF;
  IF length(coalesce(v_note, 'abc')) NOT BETWEEN 3 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: contact_note' USING ERRCODE = '22023';
  END IF;
  l := public.lead_for(a, p_lead);
  IF l.clearing_id IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_cleared' USING ERRCODE = '55000';
  END IF;
  IF l.stage NOT IN ('new','contacted') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: contact_stage' USING ERRCODE = '55000';
  END IF;
  v_now := clock_timestamp();
  v_today := public.followup_branch_today(l.tenant_id, l.branch_id, v_now);
  BEGIN
    v_next := NULLIF(p ->> 'next_on', '')::date;
  EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: contact_next_on' USING ERRCODE = '22023';
  END;
  IF v_next IS NULL AND p ->> 'result' = 'minta_dihubungi_lagi' OR v_next < v_today OR v_next > v_today + 90 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: contact_next_on' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.lead_contacts (tenant_id, lead_id, result, next_on, note, actor_id, actor_role, created_at, command_key)
  VALUES (l.tenant_id, l.id, p ->> 'result', v_next, v_note, a.staff_id, a.role, v_now, p_key) RETURNING id INTO v_id;
  v_from := l.stage;
  UPDATE public.leads SET contact_next_on = v_next, updated_at = v_now, stage = 'contacted', contacted_at = coalesce(contacted_at, v_now),
         first_response_at = coalesce(first_response_at, (SELECT c.first_response_at FROM public.conversations c WHERE c.tenant_id = l.tenant_id AND c.id = l.conversation_id), v_now)
   WHERE tenant_id = l.tenant_id AND id = l.id RETURNING * INTO l;
  PERFORM public.audit_append('settings_change', 'lead', l.id, 'success', 'lead_contact_recorded');
  IF v_from = 'new' THEN
    PERFORM public.lead_logged(a, l, 'stage_changed', v_from, NULL, v_now);
  END IF;
  RETURN v_id;
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: contact_result' USING ERRCODE = '22023';
WHEN unique_violation THEN
  RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: contact' USING ERRCODE = '55000';
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.lead_contact_record(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.lead_contact_record(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.lead_json(l leads, p_role text, p_now timestamp with time zone, p_sla integer, p_full boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  WITH p AS (
    SELECT public.patient_canonical(l.tenant_id, l.patient_id) AS canon),
  k AS (
    SELECT p.canon, CASE WHEN p.canon IS NOT NULL THEN public.patient_cluster(l.tenant_id, p.canon) ELSE '{}'::uuid[] END AS cluster FROM p),
  m AS (
    SELECT k.canon, k.cluster, (k.canon IS NOT NULL AND public.promo_allowed(l.tenant_id, k.canon)) AS consent FROM k),
  v AS (
    SELECT m.*, (p_role IN ('central_cs','bc','manager','owner') OR p_role = 'marketing' AND m.consent) AS identity FROM m)
  SELECT jsonb_build_object(
    'id', l.id, 'branch_id', l.branch_id, 'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = l.tenant_id AND b.id = l.branch_id),
    'source', l.source, 'campaign_id', l.campaign_id,
    'campaign_name', (SELECT c.name FROM public.campaigns c WHERE c.tenant_id = l.tenant_id AND c.id = l.campaign_id),
    'conversation_id', CASE WHEN p_role IN ('central_cs','bc','manager','owner') THEN l.conversation_id END,
    'patient_id', CASE WHEN v.identity OR p_role = 'auditor' THEN v.canon END,
    'patient_name', CASE WHEN v.identity THEN (SELECT pt.full_name FROM public.patients pt WHERE pt.tenant_id = l.tenant_id AND pt.id = v.canon) END,
    'patient_mrn', CASE WHEN v.identity THEN (SELECT pt.mrn FROM public.patients pt WHERE pt.tenant_id = l.tenant_id AND pt.id = v.canon)
                        WHEN p_role = 'auditor' THEN (SELECT '***' || right(pt.mrn, 3) FROM public.patients pt WHERE pt.tenant_id = l.tenant_id AND pt.id = v.canon) END,
    'contact_name_enc', CASE WHEN v.identity THEN coalesce(l.contact_name_enc,
        (SELECT cv.contact_name_enc FROM public.conversations cv WHERE cv.tenant_id = l.tenant_id AND cv.id = l.conversation_id)) END,
    'contact_name_source', CASE WHEN v.identity THEN CASE WHEN l.contact_name_enc IS NOT NULL THEN 'lead' WHEN l.conversation_id IS NOT NULL THEN 'conversation' END END,
    'contact_phone', CASE WHEN v.identity THEN coalesce(l.contact_phone,
        (SELECT '+' || cv.contact_wa_id FROM public.conversations cv WHERE cv.tenant_id = l.tenant_id AND cv.id = l.conversation_id)) END,
    'assignee_staff_id', l.assignee_staff_id,
    'assignee_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = l.tenant_id AND s.id = l.assignee_staff_id),
    'stage', l.stage, 'lost_reason', l.lost_reason, 'lost_note', CASE WHEN p_role IN ('central_cs','bc','manager','owner') THEN l.lost_note END,
    'marketing_consent', v.consent, 'consent_masked', NOT v.identity,
    'first_response_at', l.first_response_at, 'contacted_at', l.contacted_at, 'booked_at', l.booked_at, 'arrived_at', l.arrived_at,
    'converted_at', l.converted_at, 'lost_at', l.lost_at, 'created_at', l.created_at,
    'appointment_id', l.appointment_id, 'visit_id', l.visit_id, 'converted_invoice_id', l.converted_invoice_id,
    'contact_next_on', l.contact_next_on,
    'contact_due', CASE WHEN l.contact_next_on < public.followup_branch_today(l.tenant_id, l.branch_id, p_now) THEN 'late'
                        WHEN l.contact_next_on = public.followup_branch_today(l.tenant_id, l.branch_id, p_now) THEN 'today' END,
    'last_contact', (SELECT jsonb_build_object('result', c.result, 'at', c.created_at) FROM public.lead_contacts c
                      WHERE c.tenant_id = l.tenant_id AND c.lead_id = l.id ORDER BY c.created_at DESC, c.id DESC LIMIT 1),
    'sla_minutes', p_sla,
    'response_minutes', CASE WHEN l.first_response_at IS NOT NULL THEN floor(extract(epoch FROM l.first_response_at - l.created_at) / 60)::integer END,
    'sla_overdue', l.first_response_at IS NULL AND l.stage = 'new' AND p_now > l.created_at + make_interval(mins => p_sla))
  || CASE WHEN p_full THEN jsonb_build_object(
       -- the note is hidden like the name
       'contacts', coalesce((SELECT jsonb_agg(jsonb_build_object('result', c.result, 'next_on', c.next_on, 'note', CASE WHEN v.identity THEN c.note END,
           'actor_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.actor_id), 'at', c.created_at) ORDER BY c.created_at, c.id)
         FROM public.lead_contacts c WHERE c.tenant_id = l.tenant_id AND c.lead_id = l.id), '[]'::jsonb),
       -- readiness for the next step (the facts the definer will check; r1 P2-4: "Belum ada pembayaran untuk konversi")
       'next_appointment_id', CASE WHEN l.stage = 'contacted' AND v.canon IS NOT NULL THEN public.lead_live_appointment(l.tenant_id, v.cluster, l.branch_id, NULL, l.created_at) END,
       'next_visit_id', CASE WHEN l.stage = 'booked' THEN public.lead_checked_in_visit(l.tenant_id, v.cluster, l.branch_id, NULL, l.appointment_id, l.created_at) END,
       'next_invoice_id', CASE WHEN l.stage = 'arrived' THEN public.lead_paid_invoice(l.tenant_id, v.cluster, l.visit_id, NULL, l.created_at) END,
       'events', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', e.kind, 'from_stage', e.from_stage, 'to_stage', e.to_stage, 'reason', e.reason,
           'actor_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.actor_id), 'at', e.created_at) ORDER BY e.created_at, e.id)
         FROM public.lead_events e WHERE e.tenant_id = l.tenant_id AND e.lead_id = l.id), '[]'::jsonb))
     ELSE '{}'::jsonb END
  FROM v
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.lead_list(p_stage text, p_scope text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.lead_reader();
  v_now timestamptz;
  v_sla integer;
  z constant uuid := '00000000-0000-0000-0000-000000000000';
BEGIN
  IF coalesce(p_stage, 'open') NOT IN ('open','all','new','contacted','booked','arrived','converted','lost','call_today','call_late') OR coalesce(p_scope, 'all') NOT IN ('all','mine','unassigned') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: filter' USING ERRCODE = '22023';
  END IF;
  v_now := clock_timestamp();
  v_sla := coalesce((public.setting_value_at('SET-20', NULL, v_now) #>> '{}')::integer, 15);
  RETURN jsonb_build_object('role', a.role, 'can_write', a.role IN ('central_cs','bc','manager'), 'now', v_now, 'sla_minutes', v_sla,
    -- 0187: leads_readable judges (branch, assignee), so it is asked once per pair and not once per lead
    'counts', (SELECT coalesce(jsonb_object_agg(s.stage, s.n), '{}'::jsonb) FROM (SELECT g.stage, sum(g.n)::bigint n FROM (
                SELECT l.stage, l.branch_id, l.assignee_staff_id, count(*) n FROM public.leads l WHERE l.tenant_id = a.tenant_id
                   AND (a.branch_id IS NULL OR l.branch_id IS NULL OR l.branch_id = a.branch_id) GROUP BY l.stage, l.branch_id, l.assignee_staff_id OFFSET 0) g
                WHERE public.leads_readable(a.tenant_id, g.branch_id, g.assignee_staff_id) GROUP BY g.stage) s),
    -- the leads with a day to be reached again: today, and days that have passed
    'calls', (SELECT jsonb_build_object('today', count(*) FILTER (WHERE x.contact_next_on = x.today), 'late', count(*) FILTER (WHERE x.contact_next_on < x.today))
                FROM (SELECT l.contact_next_on, public.followup_branch_today(l.tenant_id, l.branch_id, v_now) AS today FROM public.leads l
                       WHERE l.tenant_id = a.tenant_id AND l.contact_next_on IS NOT NULL AND (a.branch_id IS NULL OR l.branch_id IS NULL OR l.branch_id = a.branch_id)
                         AND public.leads_readable(l.tenant_id, l.branch_id, l.assignee_staff_id)) x),
    'leads', coalesce((SELECT jsonb_agg(public.lead_json(l, a.role, v_now, v_sla, false) ORDER BY CASE WHEN p_stage LIKE 'call%' THEN l.contact_next_on END, l.updated_at DESC, l.id)
      FROM (SELECT * FROM public.leads l
             WHERE l.tenant_id = a.tenant_id
               -- a hashable IS NOT DISTINCT FROM: the two flags keep a missing id apart from any stored one
               AND (l.branch_id IS NULL, coalesce(l.branch_id, z), l.assignee_staff_id IS NULL, coalesce(l.assignee_staff_id, z)) IN (
                     SELECT g.branch_id IS NULL, coalesce(g.branch_id, z), g.assignee_staff_id IS NULL, coalesce(g.assignee_staff_id, z)
                       FROM (SELECT DISTINCT p.branch_id, p.assignee_staff_id FROM public.leads p WHERE p.tenant_id = a.tenant_id OFFSET 0) g
                      WHERE public.leads_readable(a.tenant_id, g.branch_id, g.assignee_staff_id))
               AND (a.branch_id IS NULL OR l.branch_id IS NULL OR l.branch_id = a.branch_id)
               AND CASE coalesce(p_stage, 'open') WHEN 'open' THEN l.stage NOT IN ('converted','lost') WHEN 'all' THEN true
                     WHEN 'call_today' THEN l.contact_next_on = public.followup_branch_today(l.tenant_id, l.branch_id, v_now)
                     WHEN 'call_late' THEN l.contact_next_on < public.followup_branch_today(l.tenant_id, l.branch_id, v_now) ELSE l.stage = p_stage END
               AND CASE coalesce(p_scope, 'all') WHEN 'mine' THEN l.assignee_staff_id = a.staff_id WHEN 'unassigned' THEN l.assignee_staff_id IS NULL ELSE true END
             ORDER BY CASE WHEN p_stage LIKE 'call%' THEN l.contact_next_on END, l.updated_at DESC, l.id LIMIT 200) l), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE FUNCTION public.lead_day_recap() RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
-- Rekap Hari Ini: counts of one day per person, no names of leads. CS and BC read their own row, a manager the leads of the own branch, the owner all.
-- By name, never by number: a report of the day, not a ranking.
DECLARE
  a record;
  v_now timestamptz := clock_timestamp();
  v_zone text;
  v_day date;
  v_from timestamptz;
  v_to timestamptz;
BEGIN
  a := public.lead_reader();
  IF a.role NOT IN ('owner','central_cs','bc','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the daily counts' USING ERRCODE = '42501';
  END IF;
  v_day := public.followup_branch_today(a.tenant_id, a.branch_id, v_now);
  v_zone := coalesce((SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id), 'Asia/Jakarta');
  v_from := v_day::timestamp AT TIME ZONE v_zone;
  v_to := (v_day + 1)::timestamp AT TIME ZONE v_zone;
  RETURN jsonb_build_object('role', a.role, 'day', v_day, 'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'people', coalesce((WITH facts AS (
        SELECT e.actor_id, e.lead_id, CASE WHEN e.kind = 'created' THEN 'created' ELSE e.to_stage END AS fact, NULL::text AS result
          FROM public.lead_events e
         WHERE e.tenant_id = a.tenant_id AND e.created_at >= v_from AND e.created_at < v_to AND e.kind IN ('created','stage_changed') AND e.reason IS DISTINCT FROM 'minta_dihapus'
        UNION ALL
        SELECT c.actor_id, c.lead_id, 'contacted', c.result FROM public.lead_contacts c
         WHERE c.tenant_id = a.tenant_id AND c.created_at >= v_from AND c.created_at < v_to),
      seen AS (
        SELECT f.* FROM facts f JOIN public.leads l ON l.tenant_id = a.tenant_id AND l.id = f.lead_id
         WHERE CASE a.role WHEN 'owner' THEN true WHEN 'manager' THEN CASE WHEN a.branch_id IS NULL THEN public.app_branch_allowed(l.branch_id) ELSE l.branch_id = a.branch_id END
                           ELSE f.actor_id = a.staff_id END),
      people AS (SELECT DISTINCT s.actor_id FROM seen s UNION SELECT a.staff_id WHERE a.role IN ('central_cs','bc'))
      SELECT jsonb_agg(jsonb_build_object('staff_id', p.actor_id, 'name', st.display_name, 'created', n.created, 'contacted', n.contacted, 'answered', n.answered,
                 'no_answer', n.no_answer, 'call_again', n.call_again, 'booked', n.booked, 'arrived', n.arrived, 'converted', n.converted, 'lost', n.lost) ORDER BY st.display_name, p.actor_id)
        FROM people p JOIN public.staff st ON st.tenant_id = a.tenant_id AND st.id = p.actor_id
        CROSS JOIN LATERAL (SELECT count(DISTINCT s.lead_id) FILTER (WHERE s.fact = 'created') AS created, count(DISTINCT s.lead_id) FILTER (WHERE s.fact = 'contacted') AS contacted,
            count(*) FILTER (WHERE s.result = 'dijawab') AS answered, count(*) FILTER (WHERE s.result = 'tidak_merespons') AS no_answer,
            count(*) FILTER (WHERE s.result = 'minta_dihubungi_lagi') AS call_again,
            count(DISTINCT s.lead_id) FILTER (WHERE s.fact = 'booked') AS booked, count(DISTINCT s.lead_id) FILTER (WHERE s.fact = 'arrived') AS arrived,
            count(DISTINCT s.lead_id) FILTER (WHERE s.fact = 'converted') AS converted, count(DISTINCT s.lead_id) FILTER (WHERE s.fact = 'lost') AS lost
          FROM seen s WHERE s.actor_id = p.actor_id) n), '[]'::jsonb));
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.lead_day_recap() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.lead_day_recap() TO clinic_app;
