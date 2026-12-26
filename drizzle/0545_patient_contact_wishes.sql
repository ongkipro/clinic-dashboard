-- 0545_patient_contact_wishes: wfront (FF-6; PR-49, PR-69, UX-29). Expand only.
-- How a patient wants to be served and reached (patient_service_wishes: insert only, the newest row of the patient or of her merged duplicates counts), what the desk
-- said to her outside the app (patient_contacts: insert only), and one dated list of every contact, read from where each stands (patient_history).
-- Replaced from their last bodies: reminder_scan_tenant (0319: no message to who asked for a call or for nothing) and record_copy_data (0306: the wishes stand in her copy).
-- Rollback: the older image ignores the tables; its reminder scan is this one and still answers the same shape.
CREATE TABLE public.patient_service_wishes (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	patient_id uuid NOT NULL,
	staff_id uuid,
	closed_room boolean DEFAULT false NOT NULL,
	no_calls boolean DEFAULT false NOT NULL,
	reminder text DEFAULT 'whatsapp' NOT NULL,
	special boolean DEFAULT false NOT NULL,
	note text,
	recorded_by uuid NOT NULL,
	recorded_as text NOT NULL,
	recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT patient_service_wishes_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT patient_service_wishes_check CHECK (reminder IN ('whatsapp','phone','none') AND NOT (no_calls AND reminder = 'phone') AND (note IS NULL OR length(btrim(note)) BETWEEN 3 AND 140)),
	CONSTRAINT patient_service_wishes_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT patient_service_wishes_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
	CONSTRAINT patient_service_wishes_patient_fk FOREIGN KEY (tenant_id, patient_id) REFERENCES public.patients(tenant_id, id) ON DELETE restrict,
	CONSTRAINT patient_service_wishes_staff_fk FOREIGN KEY (tenant_id, staff_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT patient_service_wishes_recorded_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX patient_service_wishes_patient_idx ON public.patient_service_wishes USING btree (tenant_id, patient_id, recorded_at);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.patient_service_wishes', 'tenant-shared', 'patients', '{}', 'patient_wishes_set (src/modules/patients/contact)', 'the branch where the wish was written; it counts in every branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.patient_service_wishes', 'never');--> statement-breakpoint
ALTER TABLE public.patient_service_wishes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER patient_service_wishes_guard BEFORE UPDATE OR DELETE ON public.patient_service_wishes FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.patient_service_wishes ENABLE ALWAYS TRIGGER patient_service_wishes_guard;--> statement-breakpoint
CREATE TRIGGER patient_service_wishes_no_truncate BEFORE TRUNCATE ON public.patient_service_wishes FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.patient_service_wishes ENABLE ALWAYS TRIGGER patient_service_wishes_no_truncate;--> statement-breakpoint
CREATE TABLE public.patient_contacts (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	patient_id uuid NOT NULL,
	channel text NOT NULL,
	result text NOT NULL,
	next_on date,
	note text,
	made_by uuid NOT NULL,
	made_as text NOT NULL,
	made_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT patient_contacts_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT patient_contacts_check CHECK (channel IN ('phone','whatsapp','in_person') AND result IN ('dijawab','tidak_merespons','minta_dihubungi_lagi') AND (result = 'minta_dihubungi_lagi') = (next_on IS NOT NULL) AND (note IS NULL OR length(btrim(note)) BETWEEN 3 AND 200)),
	CONSTRAINT patient_contacts_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT patient_contacts_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
	CONSTRAINT patient_contacts_patient_fk FOREIGN KEY (tenant_id, patient_id) REFERENCES public.patients(tenant_id, id) ON DELETE restrict,
	CONSTRAINT patient_contacts_made_by_fk FOREIGN KEY (tenant_id, made_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX patient_contacts_patient_idx ON public.patient_contacts USING btree (tenant_id, patient_id, made_at);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.patient_contacts', 'tenant-shared', 'patients', '{}', 'patient_contact_add (src/modules/patients/contact)', 'the branch that spoke to the patient');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.patient_contacts', 'never');--> statement-breakpoint
ALTER TABLE public.patient_contacts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER patient_contacts_guard BEFORE UPDATE OR DELETE ON public.patient_contacts FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.patient_contacts ENABLE ALWAYS TRIGGER patient_contacts_guard;--> statement-breakpoint
CREATE TRIGGER patient_contacts_no_truncate BEFORE TRUNCATE ON public.patient_contacts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.patient_contacts ENABLE ALWAYS TRIGGER patient_contacts_no_truncate;--> statement-breakpoint
CREATE INDEX patient_contacts_next_idx ON public.patient_contacts USING btree (tenant_id, branch_id, next_on) WHERE next_on IS NOT NULL;--> statement-breakpoint

CREATE FUNCTION public.patient_wish_now(p_tenant uuid, p_patient uuid) RETURNS public.patient_service_wishes
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT w.* FROM public.patient_service_wishes w WHERE w.tenant_id = p_tenant AND w.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
   ORDER BY w.recorded_at DESC, w.id DESC LIMIT 1
$$;--> statement-breakpoint
CREATE FUNCTION public.patient_wish_json(p_tenant uuid, p_patient uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', w.id, 'staff_id', w.staff_id, 'staff', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = w.tenant_id AND s.id = w.staff_id),
           'closed_room', w.closed_room, 'no_calls', w.no_calls, 'reminder', w.reminder, 'special', w.special, 'note', w.note, 'at', w.recorded_at,
           'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = w.tenant_id AND s.id = w.recorded_by))
    FROM public.patient_wish_now(p_tenant, p_patient) w WHERE w.id IS NOT NULL
$$;--> statement-breakpoint
-- The patient of this clinic as the survivor of a merge; another clinic's or an unknown id is not found.
CREATE FUNCTION public.patient_contact_subject(p_tenant uuid, p_patient uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN public.patient_canonical(p_tenant, p_patient);
END
$$;--> statement-breakpoint

-- p_seen: the row the writer saw (null: none yet), so that nobody overwrites a wish that was changed meanwhile.
CREATE FUNCTION public.patient_wishes_set(p_patient uuid, p_branch uuid, p_seen uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  v_patient uuid;
  w public.patient_service_wishes;
  v_staff uuid := NULLIF(p ->> 'staff_id', '')::uuid;
  v_special boolean := coalesce((p ->> 'special')::boolean, false);
  v_note text := NULLIF(btrim(p ->> 'note'), '');
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not write how a patient wants to be served' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  v_patient := public.patient_contact_subject(a.tenant_id, p_patient);
  w := public.patient_wish_now(a.tenant_id, v_patient);
  IF w.id IS DISTINCT FROM p_seen THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: wishes_changed' USING ERRCODE = '55000';
  END IF;
  IF v_special IS DISTINCT FROM coalesce(w.special, false) AND a.role NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: special_guest' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p ->> 'reminder', '') NOT IN ('whatsapp','phone','none') OR length(v_note) NOT BETWEEN 3 AND 140 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: wishes' USING ERRCODE = '22023';
  END IF;
  IF coalesce((p ->> 'no_calls')::boolean, false) AND p ->> 'reminder' = 'phone' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: call_or_not' USING ERRCODE = '22023';
  END IF;
  -- the person she had stays allowed when somebody else is written, also after that person left the branch
  IF v_staff IS NOT NULL AND v_staff IS DISTINCT FROM w.staff_id AND NOT coalesce(public.outage_subject(a.tenant_id, b.id, 'staff', v_staff), false) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: person not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.patient_service_wishes (tenant_id, branch_id, patient_id, staff_id, closed_room, no_calls, reminder, special, note, recorded_by, recorded_as)
  VALUES (a.tenant_id, b.id, v_patient, v_staff, coalesce((p ->> 'closed_room')::boolean, false), coalesce((p ->> 'no_calls')::boolean, false), p ->> 'reminder', v_special, v_note, a.staff_id, a.role)
  RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'patient', v_patient, 'success', 'patient_wishes_set');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- The wishes of the patients on a list, by the id that was asked; who has none is left out.
CREATE FUNCTION public.patient_wishes(p_patients uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.approval_actor() x;
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc','doctor','nurse','therapist','facility_head']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read how a patient wants to be served' USING ERRCODE = '42501';
  END IF;
  IF cardinality(p_patients) > 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patients' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((SELECT jsonb_object_agg(x.id, x.w) FROM (SELECT p.id, public.patient_wish_json(a.tenant_id, p.id) AS w FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = ANY (p_patients)) x
                    WHERE x.w IS NOT NULL), '{}'::jsonb);
END
$$;--> statement-breakpoint

-- Catat Kontak: a call, a chat outside the app or a talk at the desk, and how it ended.
CREATE FUNCTION public.patient_contact_add(p_patient uuid, p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  v_patient uuid;
  v_next date := NULLIF(p ->> 'next_on', '')::date;
  v_note text := NULLIF(btrim(p ->> 'note'), '');
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not note a contact' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  v_patient := public.patient_contact_subject(a.tenant_id, p_patient);
  IF coalesce(p ->> 'channel', '') NOT IN ('phone','whatsapp','in_person') OR coalesce(p ->> 'result', '') NOT IN ('dijawab','tidak_merespons','minta_dihubungi_lagi') OR length(v_note) NOT BETWEEN 3 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: contact' USING ERRCODE = '22023';
  END IF;
  IF p ->> 'result' = 'minta_dihubungi_lagi' AND (v_next IS NULL OR v_next < public.roster_today(a.tenant_id, b.id) OR v_next > public.roster_today(a.tenant_id, b.id) + 366) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: next_on' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.patient_contacts (tenant_id, branch_id, patient_id, channel, result, next_on, note, made_by, made_as)
  VALUES (a.tenant_id, b.id, v_patient, p ->> 'channel', p ->> 'result', CASE WHEN p ->> 'result' = 'minta_dihubungi_lagi' THEN v_next END, v_note, a.staff_id, a.role) RETURNING id INTO v_id;
  RETURN v_id;
END
$$;--> statement-breakpoint

-- Every time somebody of the clinic reached for this patient, from where it was recorded. p_ids: the patient with her merged duplicates.
CREATE FUNCTION public.patient_contact_rows(p_tenant uuid, p_ids uuid[]) RETURNS TABLE (at timestamptz, source text, channel text, result text, by_id uuid, branch_id uuid, next_on date, note text)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT c.made_at, 'desk', c.channel, c.result, c.made_by, c.branch_id, c.next_on, c.note FROM public.patient_contacts c WHERE c.tenant_id = p_tenant AND c.patient_id = ANY (p_ids)
  UNION ALL
  SELECT c.made_at, 'appointment', 'phone', CASE c.outcome WHEN 'agreed' THEN 'dijawab' ELSE 'tidak_merespons' END, c.made_by, c.branch_id, NULL, NULL
    FROM public.appointment_call_attempts c JOIN public.appointments ap ON ap.tenant_id = c.tenant_id AND ap.id = c.appointment_id WHERE c.tenant_id = p_tenant AND ap.patient_id = ANY (p_ids)
  UNION ALL
  SELECT c.made_at, 'care', CASE c.kind WHEN 'message_sent' THEN 'whatsapp' ELSE 'phone' END, CASE c.kind WHEN 'reached' THEN 'dijawab' WHEN 'missed' THEN 'tidak_merespons' ELSE 'terkirim' END, c.made_by, c.branch_id, NULL, NULL
    FROM public.followup_call_attempts c JOIN public.followup_calls f ON f.tenant_id = c.tenant_id AND f.id = c.call_id JOIN public.visits v ON v.tenant_id = f.tenant_id AND v.id = f.visit_id
   WHERE c.tenant_id = p_tenant AND v.patient_id = ANY (p_ids) AND c.kind IN ('reached','missed','message_sent')
  UNION ALL
  SELECT f.closed_at, 'followup', NULL, CASE f.outcome WHEN 'tidak_merespons' THEN 'tidak_merespons' ELSE 'dijawab' END, f.closed_by, f.branch_id, NULL, NULL
    FROM public.followups f WHERE f.tenant_id = p_tenant AND f.patient_id = ANY (p_ids) AND f.state = 'done' AND f.outcome <> 'lainnya'
  UNION ALL
  SELECT c.created_at, 'lead', NULL, c.result, c.actor_id, l.branch_id, c.next_on, NULL
    FROM public.lead_contacts c JOIN public.leads l ON l.tenant_id = c.tenant_id AND l.id = c.lead_id WHERE c.tenant_id = p_tenant AND l.patient_id = ANY (p_ids)
$$;--> statement-breakpoint

-- The last contact by a person, for the lists of calls: nobody calls a patient a colleague just spoke to.
CREATE FUNCTION public.patient_last_contacts(p_patients uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.approval_actor() x;
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc','doctor','nurse','therapist','facility_head']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read contacts' USING ERRCODE = '42501';
  END IF;
  IF cardinality(p_patients) > 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patients' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((SELECT jsonb_object_agg(p.id, jsonb_build_object('at', c.at, 'channel', c.channel, 'result', c.result, 'next_on', c.next_on,
                            'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = c.by_id)))
                     FROM public.patients p
                     CROSS JOIN LATERAL (SELECT r.* FROM public.patient_contact_rows(a.tenant_id, public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p.id))) r ORDER BY r.at DESC LIMIT 1) c
                    WHERE p.tenant_id = a.tenant_id AND p.id = ANY (p_patients)), '{}'::jsonb);
END
$$;--> statement-breakpoint

-- Riwayat Hubungan: one dated list, newest first. Each kind only for who may read it where it stands: tasks by followups_readable, the score and the origin by role;
-- of a complaint only that it was opened or closed. No text of a message, no treatment, no health word.
CREATE FUNCTION public.patient_history(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_ids uuid[];
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.approval_actor() x;
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read contacts' USING ERRCODE = '42501';
  END IF;
  v_ids := public.patient_cluster(a.tenant_id, public.patient_contact_subject(a.tenant_id, p_patient));
  RETURN jsonb_build_object('rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('at', x.at, 'kind', x.kind, 'what', x.what, 'channel', x.channel, 'result', x.result, 'on', x.next_on, 'note', x.note,
             'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = x.by_id),
             'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = x.branch_id)) ORDER BY x.at DESC, x.kind)
      FROM (SELECT * FROM (
        SELECT c.at, 'contact' AS kind, c.source AS what, c.channel, c.result, c.next_on, c.note, c.by_id, c.branch_id FROM public.patient_contact_rows(a.tenant_id, v_ids) c
        UNION ALL
        SELECT o.sent_at, 'message', o.purpose, 'whatsapp', 'terkirim', NULL, NULL, o.enqueued_by, o.branch_id
          FROM public.outbound_messages o WHERE o.tenant_id = a.tenant_id AND o.patient_id = ANY (v_ids) AND o.sent_at IS NOT NULL
        UNION ALL
        SELECT f.created_at, 'task', f.rule_code, NULL, f.state, f.due_on, NULL, f.assignee_staff_id, f.branch_id
          FROM public.followups f WHERE f.tenant_id = a.tenant_id AND f.patient_id = ANY (v_ids) AND public.followups_readable(f.tenant_id, f.branch_id, f.rule_code, f.role_queue, f.assignee_staff_id)
        UNION ALL
        SELECT t.created_at, 'complaint', 'opened', NULL, t.state, NULL, NULL, NULL, t.branch_id FROM public.complaint_tasks t WHERE t.tenant_id = a.tenant_id AND t.patient_id = ANY (v_ids)
        UNION ALL
        SELECT t.resolved_at, 'complaint', 'closed', NULL, t.state, NULL, NULL, NULL, t.branch_id FROM public.complaint_tasks t WHERE t.tenant_id = a.tenant_id AND t.patient_id = ANY (v_ids) AND t.resolved_at IS NOT NULL
        UNION ALL
        SELECT s.recorded_at, 'survey', CASE WHEN a.role IN ('owner','central_cs','manager') THEN s.score::text END, NULL, NULL, NULL, NULL, s.recorded_by, s.branch_id
          FROM public.surveys s WHERE s.tenant_id = a.tenant_id AND s.patient_id = ANY (v_ids)
        UNION ALL
        SELECT l.created_at, 'lead', l.source, NULL, NULL, NULL, NULL, NULL, l.branch_id
          FROM public.leads l WHERE l.tenant_id = a.tenant_id AND l.patient_id = ANY (v_ids) AND a.role IN ('owner','central_cs','manager','bc')
      ) y WHERE y.at IS NOT NULL ORDER BY y.at DESC LIMIT 100) x), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- Janji berikutnya: what still stands for her in the branches the reader may see (as appointments_read).
CREATE FUNCTION public.patient_next_appointments(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.approval_actor() x;
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc','doctor','nurse','therapist']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read appointments' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'starts_at', x.starts_at, 'timezone', x.timezone, 'branch', x.branch, 'service', x.service, 'performer', x.performer) ORDER BY x.starts_at, x.id)
    FROM (SELECT ap.id, ap.starts_at, b.timezone, b.name AS branch, v.name AS service, (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = ap.tenant_id AND s.id = ap.performer_staff_id) AS performer
            FROM public.appointments ap JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id JOIN public.catalog_versions v ON v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id
           WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient))) AND public.app_branch_allowed(ap.branch_id)
             AND ap.state IN ('held','booked','confirmed') AND ap.starts_at > clock_timestamp() AND public.appointment_live(ap) ORDER BY ap.starts_at, ap.id LIMIT 20) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
-- Who asked to be called again and was not spoken to since: today, or before. The branch that promised it.
CREATE FUNCTION public.patient_callbacks(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.approval_actor() x;
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read contacts' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'patient_id', p.id, 'patient_name', p.full_name, 'patient_mrn', p.mrn, 'next_on', c.next_on, 'at', c.made_at, 'note', c.note, 'channel', c.channel,
                            'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.made_by)) ORDER BY c.next_on, c.made_at)
     FROM public.patient_contacts c JOIN public.patients p ON p.tenant_id = c.tenant_id AND p.id = public.patient_canonical(c.tenant_id, c.patient_id)
    WHERE c.tenant_id = a.tenant_id AND c.branch_id = b.id AND c.next_on <= public.roster_today(a.tenant_id, b.id)
      AND NOT EXISTS (SELECT 1 FROM public.patient_contact_rows(c.tenant_id, public.patient_cluster(c.tenant_id, p.id)) r WHERE r.at > c.made_at AND r.result <> 'terkirim')), '[]'::jsonb);
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.reminder_scan_tenant(p_tenant uuid, p_now timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '15s'
AS $$
DECLARE
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  ap public.appointments;
  v_tz text;
  v_set jsonb;
  v_kind text;
  v_due timestamptz;
  v_local timestamp;
  v_tpl uuid;
  v_out uuid;
  v_queued integer := 0;
  v_refused integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'reminder_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR ap IN SELECT a.* FROM public.appointments a
             JOIN public.tenants_registry tr ON tr.id = a.tenant_id AND tr.lifecycle_state IN ('onboarding','live','suspended')
            WHERE a.tenant_id = p_tenant AND a.state IN ('booked','confirmed') AND a.starts_at > v_now AND a.starts_at < v_now + interval '2 days'
            ORDER BY a.tenant_id, a.starts_at, a.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || ap.tenant_id::text, 0));
    SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id;
    v_local := v_now AT TIME ZONE v_tz;
    CONTINUE WHEN v_local::time < time '07:00' OR v_local::time >= time '21:00';
    -- FF-6: who asked to be called, or for no reminder, gets no message; the front office calls her from the list Besok
    CONTINUE WHEN coalesce((public.patient_wish_now(ap.tenant_id, ap.patient_id)).reminder, 'whatsapp') <> 'whatsapp';
    v_set := public.reminder_setting(ap.tenant_id, ap.branch_id, v_now);
    FOREACH v_kind IN ARRAY ARRAY['h1','same_day'] LOOP
      CONTINUE WHEN EXISTS (SELECT 1 FROM public.appointment_reminders r WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = v_kind);
      v_due := public.reminder_due_at(ap, v_kind, v_set, v_tz);
      CONTINUE WHEN v_now < v_due;
      CONTINUE WHEN v_kind = 'h1' AND v_local::date <> (ap.starts_at AT TIME ZONE v_tz)::date - 1;
      v_tpl := public.automation_template(ap.tenant_id, 'pengingat_janji', 'utility');
      IF v_tpl IS NULL THEN
        v_refused := v_refused + 1;
        CONTINUE;
      END IF;
      BEGIN
        v_out := public.outbound_enqueue_do(ap.tenant_id, 'reminder:' || ap.id::text || ':' || v_kind, 'care_reminder', ap.patient_id, ap.branch_id,
                                            v_tpl, 'appointment', ap.id, v_local::date, NULL, NULL, v_now);
        INSERT INTO public.appointment_reminders (tenant_id, branch_id, appointment_id, patient_id, kind, outbound_id, due_at, created_at)
        VALUES (ap.tenant_id, ap.branch_id, ap.id, public.patient_canonical(ap.tenant_id, ap.patient_id), v_kind, v_out, v_due, v_now);
        v_queued := v_queued + 1;
      EXCEPTION WHEN SQLSTATE '55000' OR SQLSTATE 'P0002' OR SQLSTATE '22023' THEN
        -- '55000' also matches its class: a lock that was not free within the limit (55P03) is the scan's error, never a refusal
        IF SQLSTATE NOT IN ('55000','P0002','22023') THEN RAISE; END IF;
        -- only the enqueue refusals are swallowed (no phone, no sendable number, template unusable / not found); anything else raises
        v_refused := v_refused + 1;
      END;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('queued', v_queued, 'refused', v_refused);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.record_copy_data(p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.record_copy_actor();
  q public.record_copy_requests;
  pt public.patients;
BEGIN
  SELECT * INTO q FROM public.record_copy_requests x WHERE x.tenant_id = a.tenant_id AND x.id = p_request;
  IF NOT FOUND OR q.branch_id <> a.branch_id OR q.requested_by <> a.staff_id AND NOT EXISTS (
       SELECT 1 FROM public.record_copy_tasks t JOIN public.data_subject_requests r ON r.tenant_id = t.tenant_id AND r.id = t.request_id
         JOIN LATERAL public.record_copy_task_copy(t) c ON c.id = q.id
        WHERE t.tenant_id = a.tenant_id AND t.branch_id = a.branch_id
          AND (t.approved_at IS NULL AND r.state <> 'closed' OR t.approved_at > clock_timestamp() - interval '30 days' OR r.state <> 'closed' AND public.record_copy_task_stale(t))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: copy request not found' USING ERRCODE = 'P0002';
  END IF;
  -- The content is read now: after a later signature it would not be what stands in the file.
  IF (q.requested_by <> a.staff_id OR EXISTS (SELECT 1 FROM public.record_copy_tasks t WHERE t.tenant_id = q.tenant_id AND t.copy_request_id = q.id))
     AND public.record_copy_outdated(q) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: copy_outdated' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = q.tenant_id AND id = q.patient_id;
  PERFORM public.audit_append('export', 'record_copy_request', q.id, 'success', 'record_copy_rendered');
  RETURN jsonb_build_object(
    'request_id', q.id, 'requested_at', q.requested_at,
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = q.tenant_id AND b.id = q.branch_id),
    'patient', jsonb_build_object('name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date),
    'scope', jsonb_build_object('all_branches', q.all_branches, 'consented_on', q.consented_on, 'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = q.tenant_id AND b.id = q.branch_id)),
    'clinic', (SELECT legal_name FROM public.tenants WHERE id = q.tenant_id),
    'service', public.patient_wish_json(q.tenant_id, q.patient_id), -- FF-6: what the clinic noted about how she wants to be served
    'records', coalesce((SELECT jsonb_agg(jsonb_build_object(
                 'checked_in_at', v.checked_in_at, 'branch_name', b.name, 'timezone', b.timezone,
                 'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.author_id),
                 'signed_at', e.signed_at, 'signed_as', e.signed_as,
                 'signer_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.signed_by),
                 'signer_sip', (SELECT c.number FROM public.staff_credentials c
                                 WHERE c.tenant_id = e.tenant_id AND c.staff_id = e.signed_by AND c.kind = 'sip' AND c.state = 'verified'
                                   AND c.branch_id = e.branch_id AND c.valid_from <= (e.signed_at AT TIME ZONE b.timezone)::date
                                   AND (c.expires_on IS NULL OR c.expires_on >= (e.signed_at AT TIME ZONE b.timezone)::date)
                                 ORDER BY c.valid_from DESC, c.id LIMIT 1),
                 'version', cur.version, 'version_at', cur.created_at, 'version_hash', cur.content_hash,
                 'content', cur.content - 'marks' - 'verifications',
                 'treatments', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'outcome', x.outcome, 'finished_at', x.finished_at,
                                                 'performer', (SELECT display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = public.treatment_performer_of(x.tenant_id, x.id)),
                                                 'notes', coalesce((SELECT jsonb_agg(jsonb_build_object('version', n.version, 'kind', n.kind, 'body', n.body, 'reason', n.reason, 'signed_at', n.signed_at,
                                                               'signed_as', n.signed_as, 'content_hash', n.content_hash, 'signed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = n.tenant_id AND s.id = n.signed_by)) ORDER BY n.version)
                                                             FROM public.treatment_notes n WHERE n.tenant_id = x.tenant_id AND n.execution_id = x.id AND n.signed_at IS NOT NULL), '[]'::jsonb))
                                                 ORDER BY x.finished_at, x.id)
                                          FROM public.treatment_executions x
                                          JOIN public.plan_items pi ON pi.tenant_id = x.tenant_id AND pi.id = x.plan_item_id
                                          JOIN public.catalog_versions cv ON cv.tenant_id = pi.tenant_id AND cv.id = pi.catalog_version_id
                                         WHERE x.tenant_id = e.tenant_id AND x.visit_id = e.visit_id AND x.state = 'finished'), '[]'::jsonb),
                 'prescriptions', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'quantity', i.quantity, 'signa', i.signa, 'external_use', i.external_use)
                                                    ORDER BY i.added_at, i.id)
                                             FROM public.prescriptions p
                                             JOIN public.prescription_items i ON i.tenant_id = p.tenant_id AND i.prescription_id = p.id AND i.removed_at IS NULL
                                             JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id
                                            WHERE p.tenant_id = e.tenant_id AND p.visit_id = e.visit_id AND p.state = 'signed'), '[]'::jsonb),
                 'addenda', public.record_addenda_json(e.tenant_id, e.id))
                 ORDER BY e.signed_at, e.id)
               FROM public.record_copy_scoped(q) e
               CROSS JOIN LATERAL public.record_current(e.tenant_id, e.id) cur
               JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
               JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_wish_now(uuid, uuid), public.patient_wish_json(uuid, uuid), public.patient_contact_subject(uuid, uuid), public.patient_contact_rows(uuid, uuid[]), public.patient_wishes_set(uuid, uuid, uuid, jsonb), public.patient_wishes(uuid[]), public.patient_contact_add(uuid, uuid, jsonb), public.patient_last_contacts(uuid[]), public.patient_history(uuid), public.patient_callbacks(uuid), public.patient_next_appointments(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_wishes_set(uuid, uuid, uuid, jsonb), public.patient_wishes(uuid[]), public.patient_contact_add(uuid, uuid, jsonb), public.patient_last_contacts(uuid[]), public.patient_history(uuid), public.patient_callbacks(uuid), public.patient_next_appointments(uuid) TO clinic_app;
