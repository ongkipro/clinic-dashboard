-- 0577_leads_wanted_search_notice: rgrowth
-- Leads (AU-growth-vendor-3, 5, 6, 13; audit growth-2, growth-6, growth-7, growth-8):
--   wanted_item_id                the treatment of the catalogue the person asks for: an id of the price list, no complaint, no note (DEC-104 changed in that part)
--   lead_create, lead_update      take it; lead_update also corrects the name and the number, and keeps silent when nothing changes
--   lead_page, lead_contact_names the list by pages, what is late first, and the search by name or number for the roles that see both
--   lead_list                     as before for its readers, now the first 200 of lead_page
--   notices                       a lead nobody contacted within the time of SET-20, and a lead that a colleague was given
ALTER TABLE "leads" ADD COLUMN "wanted_item_id" uuid;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_wanted_item_fk" FOREIGN KEY ("tenant_id","wanted_item_id") REFERENCES "public"."catalog_items"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_events" DROP CONSTRAINT "lead_events_check";--> statement-breakpoint
ALTER TABLE "lead_events" ADD CONSTRAINT "lead_events_check" CHECK ("lead_events"."kind" in ('created','stage_changed','reopened','assigned','routed','patient_matched','contact_changed','wanted_changed') and "lead_events"."to_stage" in ('new','contacted','booked','arrived','converted','lost')
      and ("lead_events"."from_stage" is null or "lead_events"."from_stage" in ('new','contacted','booked','arrived','converted','lost')) and (("lead_events"."kind" = 'created') = ("lead_events"."from_stage" is null))
      and (("lead_events"."to_stage" = 'lost' and "lead_events"."kind" = 'stage_changed') = ("lead_events"."reason" is not null)));--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('lead_waiting', 'Lead belum dihubungi, batas waktunya sudah lewat', '{central_cs,manager,bc}', '{lead}', false),
  ('lead_given', 'Anda diberi lead untuk dihubungi', '{central_cs,manager,bc}', '{lead}', false);--> statement-breakpoint
-- A treatment a lead may name: a service of this clinic that is on offer now. Its name is the one of the price list.
CREATE FUNCTION public.lead_wanted_ok(p_tenant uuid, p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.catalog_items i JOIN public.catalog_versions v ON v.tenant_id = i.tenant_id AND v.item_id = i.id AND v.state = 'active'
                  WHERE i.tenant_id = p_tenant AND i.id = p_item AND i.kind = 'service')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.lead_wanted_ok(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.lead_create(p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.lead_actor();
  c public.conversations;
  l public.leads;
  v_id uuid;
  v_branch uuid;
  v_patient uuid;
  v_now timestamptz;
  v_source text := p ->> 'source';
BEGIN
  SELECT x.id INTO v_id FROM public.leads x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF NOT public.tenant_capability('new_booking') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot take new leads now' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'source' - 'conversation_id' - 'patient_id' - 'branch_id' - 'campaign_id' - 'contact_name_enc' - 'contact_name_dek_ref' - 'contact_phone' - 'wanted_item_id' <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: lead' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_branch := NULLIF(p ->> 'branch_id', '')::uuid;
    v_patient := NULLIF(p ->> 'patient_id', '')::uuid;
    IF p ? 'conversation_id' THEN
      SELECT * INTO c FROM public.conversations x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'conversation_id')::uuid FOR UPDATE;
      IF c.id IS NULL OR NOT public.inbox_readable(c.tenant_id, c.branch_id) OR NOT (a.branch_id IS NULL OR c.branch_id IS NULL OR c.branch_id = a.branch_id) THEN
        RAISE EXCEPTION 'ERR_NOT_FOUND: conversation not found' USING ERRCODE = 'P0002';
      END IF;
      v_source := 'whatsapp';
      v_branch := coalesce(v_branch, c.branch_id);
      v_patient := coalesce(v_patient, c.patient_id);
    END IF;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: id' USING ERRCODE = '22023';
  END;
  v_branch := coalesce(v_branch, a.branch_id);
  IF a.branch_id IS NOT NULL AND v_branch IS DISTINCT FROM a.branch_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: lead for another branch' USING ERRCODE = '42501';
  END IF;
  IF v_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_patient IS NOT NULL THEN
    v_patient := public.patient_canonical(a.tenant_id, v_patient);
    IF NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = v_patient) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
    END IF;
    IF public.lead_open_for_cluster(a.tenant_id, v_patient, NULL) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: open_lead_exists' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF p ? 'campaign_id' AND NOT EXISTS (SELECT 1 FROM public.campaigns x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'campaign_id')::uuid AND x.active) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: campaign not found' USING ERRCODE = 'P0002';
  END IF;
  IF NULLIF(p ->> 'wanted_item_id', '') IS NOT NULL AND NOT public.lead_wanted_ok(a.tenant_id, (p ->> 'wanted_item_id')::uuid) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: service not found' USING ERRCODE = 'P0002';
  END IF;
  v_now := clock_timestamp();
  INSERT INTO public.leads (tenant_id, branch_id, source, campaign_id, conversation_id, patient_id, contact_name_enc, contact_name_dek_ref, contact_phone,
                            assignee_staff_id, assigned_at, first_response_at, created_by, created_as, created_at, updated_at, command_key, wanted_item_id)
  VALUES (a.tenant_id, v_branch, v_source, NULLIF(p ->> 'campaign_id', '')::uuid, c.id, v_patient, p ->> 'contact_name_enc', p ->> 'contact_name_dek_ref',
          NULLIF(p ->> 'contact_phone', ''), CASE WHEN a.role = 'bc' THEN a.staff_id END, CASE WHEN a.role = 'bc' THEN v_now END, c.first_response_at,
          a.staff_id, a.role, v_now, v_now, p_key, NULLIF(p ->> 'wanted_item_id', '')::uuid)
  RETURNING * INTO l;
  PERFORM public.lead_logged(a, l, 'created', NULL, NULL, v_now);
  RETURN l.id;
EXCEPTION WHEN check_violation OR invalid_text_representation THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: lead' USING ERRCODE = '22023';
WHEN unique_violation THEN
  RAISE EXCEPTION 'ERR_VERSION_CONFLICT: open_lead_exists' USING ERRCODE = '55000';
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.lead_update(p_lead uuid, p jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.lead_actor();
  l public.leads;
  v_now timestamptz;
  v_action text := p ->> 'action';
  v_id uuid;
BEGIN
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot change leads now' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(v_action, '') NOT IN ('assign','unassign','route','match','campaign','contact','wanted')
     OR p - 'action' - 'staff_id' - 'branch_id' - 'patient_id' - 'campaign_id' - 'wanted_item_id' - 'contact_name_enc' - 'contact_name_dek_ref' - 'contact_phone' <> '{}'::jsonb
     OR (v_action = 'contact') IS DISTINCT FROM (p ? 'contact_name_enc') OR v_action <> 'contact' AND (p ? 'contact_phone' OR p ? 'contact_name_dek_ref') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: update' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_id := coalesce(p ->> 'staff_id', p ->> 'branch_id', p ->> 'patient_id', p ->> 'campaign_id', p ->> 'wanted_item_id')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: id' USING ERRCODE = '22023';
  END;
  l := public.lead_for(a, p_lead);
  IF l.stage IN ('converted','lost') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: lead_closed' USING ERRCODE = '55000';
  END IF;
  v_now := clock_timestamp();
  IF v_action = 'assign' THEN
    IF l.assignee_staff_id = v_id THEN
      RETURN; -- a second press
    END IF;
    IF a.role = 'bc' AND v_id IS DISTINCT FROM a.staff_id THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: a BC takes leads for itself' USING ERRCODE = '42501';
    END IF;
    -- an active member with a lead role who may work this lead's branch
    IF NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                    WHERE s.tenant_id = l.tenant_id AND s.id = v_id AND m.effective_from <= v_now AND (m.effective_to IS NULL OR m.effective_to > v_now)
                      AND (EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role = 'central_cs')
                        OR EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.role IN ('bc','manager')
                                     AND (l.branch_id IS NULL OR sb.branch_id = l.branch_id)))) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.leads SET assignee_staff_id = v_id, assigned_at = v_now, updated_at = v_now WHERE tenant_id = l.tenant_id AND id = l.id RETURNING * INTO l;
    -- who was given it by somebody else is told; whoever had the notice before has not to do with it any more
    PERFORM public.notification_settle(l.tenant_id, l.id, '{lead_given}', true);
    IF v_id <> a.staff_id THEN
      INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by, created_at) VALUES (l.tenant_id, 'lead_given', v_id, l.branch_id, 'lead', l.id, a.staff_id, v_now);
    END IF;
  ELSIF v_action = 'contact' THEN
    -- the number of a chat is the chat's own; everything else a person said wrongly or was heard wrongly can be corrected
    IF l.conversation_id IS NOT NULL AND NULLIF(p ->> 'contact_phone', '') IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: chat_number' USING ERRCODE = '22023';
    END IF;
    UPDATE public.leads SET contact_name_enc = p ->> 'contact_name_enc', contact_name_dek_ref = p ->> 'contact_name_dek_ref', contact_phone = NULLIF(p ->> 'contact_phone', ''),
           updated_at = v_now WHERE tenant_id = l.tenant_id AND id = l.id RETURNING * INTO l;
  ELSIF v_action = 'wanted' THEN
    IF l.wanted_item_id IS NOT DISTINCT FROM v_id THEN
      RETURN;
    END IF;
    IF v_id IS NOT NULL AND NOT public.lead_wanted_ok(l.tenant_id, v_id) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: service not found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.leads SET wanted_item_id = v_id, updated_at = v_now WHERE tenant_id = l.tenant_id AND id = l.id RETURNING * INTO l;
  ELSIF v_action = 'unassign' THEN
    PERFORM public.notification_settle(l.tenant_id, l.id, '{lead_given}', true);
    UPDATE public.leads SET assignee_staff_id = NULL, assigned_at = NULL, updated_at = v_now WHERE tenant_id = l.tenant_id AND id = l.id RETURNING * INTO l;
  ELSIF v_action = 'route' THEN
    IF l.branch_id IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_routed' USING ERRCODE = '55000';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = l.tenant_id AND b.id = v_id) OR a.branch_id IS NOT NULL AND v_id <> a.branch_id THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.leads SET branch_id = v_id, updated_at = v_now WHERE tenant_id = l.tenant_id AND id = l.id RETURNING * INTO l;
  ELSIF v_action = 'match' THEN
    v_id := public.patient_canonical(l.tenant_id, v_id);
    IF NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = l.tenant_id AND x.id = v_id) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
    END IF;
    IF public.lead_open_for_cluster(l.tenant_id, v_id, l.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: open_lead_exists' USING ERRCODE = '55000';
    END IF;
    UPDATE public.leads SET patient_id = v_id, updated_at = v_now WHERE tenant_id = l.tenant_id AND id = l.id RETURNING * INTO l;
  ELSE
    IF v_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.campaigns x WHERE x.tenant_id = l.tenant_id AND x.id = v_id AND x.active) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: campaign not found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.leads SET campaign_id = v_id, updated_at = v_now WHERE tenant_id = l.tenant_id AND id = l.id RETURNING * INTO l;
  END IF;
  PERFORM public.lead_logged(a, l, CASE v_action WHEN 'assign' THEN 'assigned' WHEN 'unassign' THEN 'assigned' WHEN 'route' THEN 'routed'
                                                 WHEN 'match' THEN 'patient_matched' WHEN 'contact' THEN 'contact_changed' WHEN 'wanted' THEN 'wanted_changed' ELSE 'assigned' END, l.stage, NULL, v_now);
EXCEPTION WHEN check_violation THEN
  RAISE EXCEPTION 'ERR_INVALID_INPUT: update' USING ERRCODE = '22023';
WHEN unique_violation THEN
  RAISE EXCEPTION 'ERR_VERSION_CONFLICT: open_lead_exists' USING ERRCODE = '55000';
END
$$;--> statement-breakpoint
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
    -- what the person asks for is read by who works the lead, never beside a hidden name
    'wanted_item_id', CASE WHEN p_role IN ('central_cs','bc','manager','owner') THEN l.wanted_item_id END,
    'wanted_name', CASE WHEN p_role IN ('central_cs','bc','manager','owner') THEN (SELECT cv.name FROM public.catalog_versions cv
        WHERE cv.tenant_id = l.tenant_id AND cv.item_id = l.wanted_item_id AND cv.state IN ('active','superseded') ORDER BY cv.version DESC LIMIT 1) END,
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
-- The sealed names of the leads this person may read: the server opens them and hands lead_page the ones that match (as inbox_contact_names, 0482).
CREATE FUNCTION public.lead_contact_names() RETURNS TABLE (id uuid, name_enc text, source text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.approval_actor() x;
  IF a.role NOT IN ('owner','central_cs','manager','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not search leads' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT l.id, coalesce(l.contact_name_enc, c.contact_name_enc), CASE WHEN l.contact_name_enc IS NOT NULL THEN 'lead' ELSE 'conversation' END
    FROM public.leads l LEFT JOIN public.conversations c ON c.tenant_id = l.tenant_id AND c.id = l.conversation_id
   WHERE l.tenant_id = a.tenant_id AND coalesce(l.contact_name_enc, c.contact_name_enc) IS NOT NULL
     AND (a.branch_id IS NULL OR l.branch_id IS NULL OR l.branch_id = a.branch_id) AND public.leads_readable(l.tenant_id, l.branch_id, l.assignee_staff_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.lead_contact_names() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.lead_contact_names() TO clinic_app;--> statement-breakpoint
-- The body of lead_list (0366) for one page: who waits for an answer first, the longest wait on top, then who should have been called, then what changed last.
-- p_search looks in the patient's name and the digits of the number, p_ids are the leads whose sealed name matched; a search looks in every stage. Only a role
-- that sees names and numbers may search.
CREATE FUNCTION public.lead_page(p_stage text, p_scope text, p_search text, p_ids uuid[], p_branch uuid, p_limit integer, p_offset integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.lead_reader();
  v_now timestamptz;
  v_sla integer;
  v_like text;
  v_digits text;
  z constant uuid := '00000000-0000-0000-0000-000000000000';
BEGIN
  IF coalesce(p_stage, 'open') NOT IN ('open','all','new','contacted','booked','arrived','converted','lost','call_today','call_late','late') OR coalesce(p_scope, 'all') NOT IN ('all','mine','unassigned') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: filter' USING ERRCODE = '22023';
  END IF;
  IF p_limit NOT BETWEEN 1 AND 200 OR coalesce(p_offset, 0) < 0 OR length(p_search) > 80 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: page' USING ERRCODE = '22023';
  END IF;
  IF p_search IS NOT NULL THEN
    IF a.role NOT IN ('owner','central_cs','manager','bc') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: role may not search leads' USING ERRCODE = '42501';
    END IF;
    v_like := '%' || replace(replace(replace(lower(btrim(p_search)), '\', '\\'), '%', '\%'), '_', '\_') || '%';
    v_digits := regexp_replace(p_search, '\D', '', 'g'); -- 0812.. and +62 812.. are stored as +62812..
    v_digits := CASE WHEN p_search ~ '[[:alpha:]]' OR length(v_digits) < 3 THEN NULL WHEN v_digits LIKE '0%' THEN '62' || substr(v_digits, 2) ELSE v_digits END;
  END IF;
  v_now := clock_timestamp();
  v_sla := coalesce((public.setting_value_at('SET-20', NULL, v_now) #>> '{}')::integer, 15);
  RETURN (SELECT jsonb_build_object('role', a.role, 'can_write', a.role IN ('central_cs','bc','manager'), 'now', v_now, 'sla_minutes', v_sla,
    -- 0187: leads_readable judges (branch, assignee), so it is asked once per pair and not once per lead
    'counts', (SELECT coalesce(jsonb_object_agg(s.stage, s.n), '{}'::jsonb) FROM (SELECT g.stage, sum(g.n)::bigint n FROM (
                SELECT l.stage, l.branch_id, l.assignee_staff_id, count(*) n FROM public.leads l WHERE l.tenant_id = a.tenant_id
                   AND (a.branch_id IS NULL OR l.branch_id IS NULL OR l.branch_id = a.branch_id) AND (p_branch IS NULL OR l.branch_id = p_branch) GROUP BY l.stage, l.branch_id, l.assignee_staff_id OFFSET 0) g
                WHERE public.leads_readable(a.tenant_id, g.branch_id, g.assignee_staff_id) GROUP BY g.stage) s),
    -- past the minutes of SET-20 without an answer: what the notice, the menu and the homes speak of
    'late', (SELECT count(*) FROM public.leads l WHERE l.tenant_id = a.tenant_id AND l.stage = 'new' AND l.first_response_at IS NULL AND v_now > l.created_at + make_interval(mins => v_sla)
               AND (a.branch_id IS NULL OR l.branch_id IS NULL OR l.branch_id = a.branch_id) AND (p_branch IS NULL OR l.branch_id = p_branch) AND public.leads_readable(l.tenant_id, l.branch_id, l.assignee_staff_id)),
    -- the leads with a day to be reached again: today, and days that have passed
    'calls', (SELECT jsonb_build_object('today', count(*) FILTER (WHERE x.contact_next_on = x.today), 'late', count(*) FILTER (WHERE x.contact_next_on < x.today))
                FROM (SELECT l.contact_next_on, public.followup_branch_today(l.tenant_id, l.branch_id, v_now) AS today FROM public.leads l
                       WHERE l.tenant_id = a.tenant_id AND l.contact_next_on IS NOT NULL AND (a.branch_id IS NULL OR l.branch_id IS NULL OR l.branch_id = a.branch_id) AND (p_branch IS NULL OR l.branch_id = p_branch)
                         AND public.leads_readable(l.tenant_id, l.branch_id, l.assignee_staff_id)) x),
    'total', coalesce(q.total, 0), 'leads', coalesce(q.leads, '[]'::jsonb))
    FROM (SELECT max(h.total) AS total, jsonb_agg(public.lead_json(x, a.role, v_now, v_sla, false) ORDER BY h.pos) AS leads FROM (
      SELECT y.id, count(*) OVER () AS total, row_number() OVER (ORDER BY y.call_on, y.rank, CASE WHEN y.rank = 0 THEN y.created_at END, y.updated_at DESC, y.id) AS pos FROM (
        SELECT l.id, l.created_at, l.updated_at, CASE WHEN p_search IS NULL AND p_stage LIKE 'call%' THEN l.contact_next_on END AS call_on,
               CASE WHEN l.first_response_at IS NULL AND l.stage = 'new' AND v_now > l.created_at + make_interval(mins => v_sla) THEN 0
                    WHEN l.contact_next_on IS NULL THEN 3
                    WHEN l.contact_next_on < public.followup_branch_today(l.tenant_id, l.branch_id, v_now) THEN 1
                    WHEN l.contact_next_on = public.followup_branch_today(l.tenant_id, l.branch_id, v_now) THEN 2 ELSE 3 END AS rank
          FROM public.leads l
         WHERE l.tenant_id = a.tenant_id
           -- a hashable IS NOT DISTINCT FROM: the two flags keep a missing id apart from any stored one
           AND (l.branch_id IS NULL, coalesce(l.branch_id, z), l.assignee_staff_id IS NULL, coalesce(l.assignee_staff_id, z)) IN (
                 SELECT g.branch_id IS NULL, coalesce(g.branch_id, z), g.assignee_staff_id IS NULL, coalesce(g.assignee_staff_id, z)
                   FROM (SELECT DISTINCT p.branch_id, p.assignee_staff_id FROM public.leads p WHERE p.tenant_id = a.tenant_id OFFSET 0) g
                  WHERE public.leads_readable(a.tenant_id, g.branch_id, g.assignee_staff_id))
           AND (a.branch_id IS NULL OR l.branch_id IS NULL OR l.branch_id = a.branch_id) AND (p_branch IS NULL OR l.branch_id = p_branch)
           AND CASE WHEN p_search IS NOT NULL THEN
                 l.id = ANY (coalesce(p_ids, '{}')) OR v_digits IS NOT NULL AND l.contact_phone LIKE '%' || v_digits || '%'
                 OR v_digits IS NOT NULL AND EXISTS (SELECT 1 FROM public.conversations c WHERE c.tenant_id = l.tenant_id AND c.id = l.conversation_id AND c.contact_wa_id LIKE '%' || v_digits || '%')
                 OR EXISTS (SELECT 1 FROM public.patients pt WHERE pt.tenant_id = l.tenant_id AND pt.id = l.patient_id AND lower(pt.full_name) LIKE v_like)
               ELSE CASE coalesce(p_stage, 'open') WHEN 'open' THEN l.stage NOT IN ('converted','lost') WHEN 'all' THEN true WHEN 'late' THEN l.stage = 'new' AND l.first_response_at IS NULL AND v_now > l.created_at + make_interval(mins => v_sla)
                      WHEN 'call_today' THEN l.contact_next_on = public.followup_branch_today(l.tenant_id, l.branch_id, v_now)
                      WHEN 'call_late' THEN l.contact_next_on < public.followup_branch_today(l.tenant_id, l.branch_id, v_now) ELSE l.stage = p_stage END
                    AND CASE coalesce(p_scope, 'all') WHEN 'mine' THEN l.assignee_staff_id = a.staff_id WHEN 'unassigned' THEN l.assignee_staff_id IS NULL ELSE true END END) y
       ORDER BY pos LIMIT p_limit OFFSET coalesce(p_offset, 0)) h
      JOIN public.leads x ON x.tenant_id = a.tenant_id AND x.id = h.id) q);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.lead_page(text, text, text, uuid[], uuid, integer, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.lead_page(text, text, text, uuid[], uuid, integer, integer) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.lead_list(p_stage text, p_scope text) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.lead_page(p_stage, p_scope, NULL, NULL, NULL, 200, 0)
$$;--> statement-breakpoint
-- The worker, every five minutes: a new lead that nobody contacted within the time of SET-20 is told once, to the one who holds it, else to Central CS
-- and to the managers of its branch. Not for a lead older than a day: the list has it on top anyway.
CREATE FUNCTION public.lead_waiting_scan_tenant(p_tenant uuid, p_now timestamptz DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_sla integer;
  v_n integer;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'lead_waiting_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  -- most rounds find nothing: ask before taking the clinic's lock
  IF NOT EXISTS (SELECT 1 FROM public.leads l WHERE l.tenant_id = p_tenant AND l.stage = 'new' AND l.first_response_at IS NULL AND l.created_at > v_now - interval '1 day'
                    AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.tenant_id = l.tenant_id AND n.subject_id = l.id AND n.type = 'lead_waiting')) THEN
    RETURN 0;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  v_sla := coalesce((coalesce((SELECT v.value FROM public.setting_versions v WHERE v.tenant_id = p_tenant AND v.key = 'SET-20' AND v.state = 'active' AND v.branch_id IS NULL AND v.effective_from <= v_now
                      ORDER BY v.effective_from DESC, v.id DESC LIMIT 1), public.setting_default('SET-20')) #>> '{}')::integer, 15);
  INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, branch_id, subject_kind, subject_id, source_event_id, created_at)
  SELECT l.tenant_id, 'lead_waiting', x.role, x.staff, x.branch, 'lead', l.id, l.id, v_now
    FROM public.leads l
   CROSS JOIN LATERAL (SELECT NULL::text AS role, l.assignee_staff_id AS staff, l.branch_id AS branch WHERE l.assignee_staff_id IS NOT NULL
             UNION ALL SELECT 'central_cs', NULL, NULL WHERE l.assignee_staff_id IS NULL
             UNION ALL SELECT 'manager', NULL, l.branch_id WHERE l.assignee_staff_id IS NULL AND l.branch_id IS NOT NULL) x
   WHERE l.tenant_id = p_tenant AND l.stage = 'new' AND l.first_response_at IS NULL AND l.created_at > v_now - interval '1 day' AND l.created_at <= v_now - make_interval(mins => v_sla)
     AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.tenant_id = l.tenant_id AND n.subject_id = l.id AND n.type = 'lead_waiting');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.lead_waiting_scan_tenant(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.lead_waiting_scan_tenant(uuid, timestamptz) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.leads_settle_notices() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.notification_settle(NEW.tenant_id, NEW.id, '{lead_waiting,lead_given}', true); -- somebody spoke to the person, or the lead is over
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.leads_settle_notices() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER leads_settle_notices AFTER UPDATE OF stage, first_response_at ON public.leads FOR EACH ROW
  WHEN (NEW.stage <> 'new' OR NEW.first_response_at IS NOT NULL) EXECUTE FUNCTION public.leads_settle_notices();--> statement-breakpoint
ALTER TABLE public.leads ENABLE ALWAYS TRIGGER leads_settle_notices;