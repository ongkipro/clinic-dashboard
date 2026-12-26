-- 0367_device_cards: x-b-management
-- Kartu Alat and Laporkan Alat Bermasalah (management feature 1 of 24 December). A card per branch device (serial number, permit number, purchase date, end of the
-- warranty, technician; every field optional) and reports of a device that has a problem. The state "cannot be used" stays the one of 0201: the newest logbook entry
-- of calibration or maintenance that was not corrected. A report "cannot be used" and the repair that closes it are such entries, so Janji Terdampak follows by itself.
-- They are no scheduled maintenance: the next due date of a schedule does not move. Expand only: two tables, nine functions, two notice types; nothing is replaced.
-- Rollback: the older image never calls them; a device reported as unusable stays so until a logbook entry says otherwise, as before.
CREATE TABLE public.device_cards (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	device_id uuid NOT NULL,
	serial_no text,
	permit_no text,
	bought_on date,
	warranty_until date,
	technician_name text,
	technician_phone text,
	version integer DEFAULT 1 NOT NULL,
	warranty_told date,
	set_by uuid NOT NULL,
	set_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT device_cards_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT device_cards_device_key UNIQUE (tenant_id, device_id),
	CONSTRAINT device_cards_check CHECK (version >= 1 AND (serial_no IS NULL OR length(btrim(serial_no)) BETWEEN 1 AND 80) AND (permit_no IS NULL OR length(btrim(permit_no)) BETWEEN 1 AND 80)
      AND (technician_name IS NULL OR length(btrim(technician_name)) BETWEEN 2 AND 120) AND (technician_phone IS NULL OR technician_phone ~ '^\+?[0-9][0-9 -]{5,19}$')
      AND (bought_on IS NULL OR warranty_until IS NULL OR warranty_until >= bought_on)),
	CONSTRAINT device_cards_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT device_cards_device_fk FOREIGN KEY (tenant_id, branch_id, device_id) REFERENCES public.branch_devices(tenant_id, branch_id, id) ON DELETE restrict,
	CONSTRAINT device_cards_set_by_fk FOREIGN KEY (tenant_id, set_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE TABLE public.device_reports (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	device_id uuid NOT NULL,
	usable boolean NOT NULL,
	problem text NOT NULL,
	entry_id uuid,
	command_key text NOT NULL,
	reported_by uuid NOT NULL,
	reported_as text NOT NULL,
	reported_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	closed_by uuid,
	closed_as text,
	closed_at timestamp with time zone,
	closed_entry_id uuid,
	CONSTRAINT device_reports_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT device_reports_command_key UNIQUE (tenant_id, command_key),
	CONSTRAINT device_reports_check CHECK (length(btrim(problem)) BETWEEN 3 AND 500 AND (usable OR entry_id IS NOT NULL) AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$'
      AND num_nonnulls(closed_by, closed_as, closed_at, closed_entry_id) IN (0, 4)),
	CONSTRAINT device_reports_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT device_reports_device_fk FOREIGN KEY (tenant_id, branch_id, device_id) REFERENCES public.branch_devices(tenant_id, branch_id, id) ON DELETE restrict,
	CONSTRAINT device_reports_entry_fk FOREIGN KEY (tenant_id, entry_id) REFERENCES public.logbook_entries(tenant_id, id) ON DELETE restrict,
	CONSTRAINT device_reports_closed_entry_fk FOREIGN KEY (tenant_id, closed_entry_id) REFERENCES public.logbook_entries(tenant_id, id) ON DELETE restrict,
	CONSTRAINT device_reports_reported_by_fk FOREIGN KEY (tenant_id, reported_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT device_reports_closed_by_fk FOREIGN KEY (tenant_id, closed_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX device_reports_device_idx ON public.device_reports USING btree (tenant_id, device_id, reported_at DESC);--> statement-breakpoint
-- No grant and no policy, as the tables of 0227: only the functions below read and write them.
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.device_cards', 'tenant-shared', 'safety', '{}', 'device_card_save (src/modules/safety)', 'the device''s branch'),
  ('public.device_reports', 'tenant-shared', 'safety', '{}', 'device_report_record, device_report_close (src/modules/safety)', 'the device''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.device_cards', 'never'), ('public.device_reports', 'never');--> statement-breakpoint
ALTER TABLE public.device_cards ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.device_reports ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER device_cards_no_truncate BEFORE TRUNCATE ON public.device_cards FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.device_cards ENABLE ALWAYS TRIGGER device_cards_no_truncate;--> statement-breakpoint
CREATE TRIGGER device_reports_no_truncate BEFORE TRUNCATE ON public.device_reports FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.device_reports ENABLE ALWAYS TRIGGER device_reports_no_truncate;--> statement-breakpoint

-- A card stays with its device; a report keeps what was written and is closed once.
CREATE FUNCTION public.device_rows_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% rows are never deleted', TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND ((NEW.id, NEW.tenant_id, NEW.branch_id, NEW.device_id) IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.device_id)
     OR TG_TABLE_NAME = 'device_reports' AND (to_jsonb(OLD) ->> 'closed_at' IS NOT NULL
          OR to_jsonb(NEW) - ARRAY['closed_by','closed_as','closed_at','closed_entry_id'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['closed_by','closed_as','closed_at','closed_entry_id'])) THEN
    RAISE EXCEPTION '% rows keep what was recorded', TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.device_rows_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER device_cards_guard BEFORE INSERT OR UPDATE OR DELETE ON public.device_cards FOR EACH ROW EXECUTE FUNCTION public.device_rows_guard();--> statement-breakpoint
ALTER TABLE public.device_cards ENABLE ALWAYS TRIGGER device_cards_guard;--> statement-breakpoint
CREATE TRIGGER device_reports_guard BEFORE INSERT OR UPDATE OR DELETE ON public.device_reports FOR EACH ROW EXECUTE FUNCTION public.device_rows_guard();--> statement-breakpoint
ALTER TABLE public.device_reports ENABLE ALWAYS TRIGGER device_reports_guard;--> statement-breakpoint

INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('device_problem', 'Alat dilaporkan bermasalah', '{manager}', '{branch_device}', false),
  ('device_warranty_ending', 'Garansi alat segera berakhir', '{manager}', '{branch_device}', false);--> statement-breakpoint

-- "Cannot be used" as booking_resources_down (0321) reads it.
CREATE FUNCTION public.device_is_down(p_tenant uuid, p_device uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT e.result FROM public.logbook_entries e
    WHERE e.tenant_id = p_tenant AND e.device_id = p_device AND e.kind IN ('calibration','maintenance')
      AND NOT EXISTS (SELECT 1 FROM public.logbook_entries c WHERE c.tenant_id = e.tenant_id AND c.corrects = e.id)
    ORDER BY e.performed_on DESC, e.recorded_at DESC, e.id DESC LIMIT 1) = 'out_of_service', false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.device_is_down(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- Laporkan Alat Bermasalah: doctor, nurse, therapist or manager at the active branch. p: {device_id, usable, problem}. The manager is told (ids only), not about an own report.
CREATE FUNCTION public.device_report_record(p_key text, p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['doctor','nurse','therapist','manager'], p_branch);
  d public.branch_devices;
  v_id uuid;
  v_entry uuid;
  v_problem text;
BEGIN
  SELECT r.id INTO v_id FROM public.device_reports r WHERE r.tenant_id = a.tenant_id AND r.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'device_id' - 'usable' - 'problem' <> '{}'::jsonb OR jsonb_typeof(p -> 'usable') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: usable' USING ERRCODE = '22023';
  END IF;
  v_problem := public.safety_text(p, 'problem', 3, 500, true);
  SELECT x.* INTO d FROM public.branch_devices x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id::text = p ->> 'device_id';
  IF d.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: device not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT d.is_active THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: device_inactive' USING ERRCODE = '55000';
  END IF;
  IF NOT (p ->> 'usable')::boolean THEN
    INSERT INTO public.logbook_entries (tenant_id, branch_id, kind, performed_on, device_id, result, performer_name, note, command_key, recorded_by, recorded_as)
    VALUES (a.tenant_id, a.branch_id, 'maintenance', public.safety_today(a.tenant_id, a.branch_id), d.id, 'out_of_service',
            (SELECT left(s.display_name, 120) FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id), v_problem,
            encode(sha256(convert_to('device_report:' || p_key, 'UTF8')), 'hex'), a.staff_id, a.role)
    RETURNING id INTO v_entry;
  END IF;
  INSERT INTO public.device_reports (tenant_id, branch_id, device_id, usable, problem, entry_id, command_key, reported_by, reported_as)
  VALUES (a.tenant_id, a.branch_id, d.id, (p ->> 'usable')::boolean, v_problem, v_entry, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  IF a.role <> 'manager' THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id) VALUES (a.tenant_id, 'device_problem', 'manager', a.branch_id, 'branch_device', d.id);
  END IF;
  PERFORM public.audit_append('settings_change', 'branch_device', d.id, 'success', 'device_problem_reported');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.device_report_record(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.device_report_record(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- Sudah Bisa Dipakai: who repaired it. p: {device_id, seen: [report ids], repaired_by, adjusted, note?}. Closes the open reports the person saw; one that came in between refuses.
CREATE FUNCTION public.device_report_close(p_key text, p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['doctor','nurse','therapist','manager'], p_branch);
  v_key text := encode(sha256(convert_to('device_repair:' || p_key, 'UTF8')), 'hex');
  v_device uuid;
  v_open text[];
  v_id uuid;
BEGIN
  SELECT e.id INTO v_id FROM public.logbook_entries e WHERE e.tenant_id = a.tenant_id AND e.command_key = v_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'device_id' - 'seen' - 'repaired_by' - 'adjusted' - 'note' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'seen') IS DISTINCT FROM 'array' OR jsonb_typeof(p -> 'adjusted') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: repair' USING ERRCODE = '22023';
  END IF;
  SELECT x.id INTO v_device FROM public.branch_devices x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id::text = p ->> 'device_id';
  IF v_device IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: device not found' USING ERRCODE = 'P0002';
  END IF;
  v_open := ARRAY(SELECT r.id::text FROM public.device_reports r WHERE r.tenant_id = a.tenant_id AND r.device_id = v_device AND r.closed_at IS NULL ORDER BY 1);
  IF v_open IS DISTINCT FROM ARRAY(SELECT x FROM jsonb_array_elements_text(p -> 'seen') x ORDER BY 1) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: reports_changed' USING ERRCODE = '55000';
  END IF;
  IF cardinality(v_open) = 0 AND NOT public.device_is_down(a.tenant_id, v_device) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: nothing_open' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.logbook_entries (tenant_id, branch_id, kind, performed_on, device_id, result, performer_name, note, command_key, recorded_by, recorded_as)
  VALUES (a.tenant_id, a.branch_id, 'maintenance', public.safety_today(a.tenant_id, a.branch_id), v_device, CASE WHEN (p ->> 'adjusted')::boolean THEN 'adjusted' ELSE 'ok' END,
          public.safety_text(p, 'repaired_by', 2, 120, true), public.safety_text(p, 'note', 3, 500, false), v_key, a.staff_id, a.role)
  RETURNING id INTO v_id;
  UPDATE public.device_reports SET closed_by = a.staff_id, closed_as = a.role, closed_at = clock_timestamp(), closed_entry_id = v_id
   WHERE tenant_id = a.tenant_id AND device_id = v_device AND closed_at IS NULL;
  PERFORM public.audit_append('settings_change', 'branch_device', v_device, 'success', 'device_repaired');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.device_report_close(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.device_report_close(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- The card (manager at the active branch, as the schedules). p: {device_id, version (0: no card yet), serial_no?, permit_no?, bought_on?, warranty_until?, technician_name?, technician_phone?}.
CREATE FUNCTION public.device_card_save(p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['manager'], p_branch);
  v_device uuid;
  v_id uuid;
  v_version integer;
  v_bought date;
  v_until date;
  v_phone text;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'device_id' - 'version' - 'serial_no' - 'permit_no' - 'bought_on' - 'warranty_until' - 'technician_name' - 'technician_phone' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'version') IS DISTINCT FROM 'number' OR (p ->> 'version') !~ '^\d{1,6}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: card' USING ERRCODE = '22023';
  END IF;
  SELECT x.id INTO v_device FROM public.branch_devices x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id::text = p ->> 'device_id';
  IF v_device IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: device not found' USING ERRCODE = 'P0002';
  END IF;
  IF nullif(p ->> 'bought_on', '') IS NOT NULL THEN
    v_bought := public.safety_date(p, 'bought_on');
  END IF;
  IF nullif(p ->> 'warranty_until', '') IS NOT NULL THEN
    v_until := public.safety_date(p, 'warranty_until');
  END IF;
  IF v_bought > public.safety_today(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: bought_on' USING ERRCODE = '22023';
  END IF;
  IF v_until < v_bought THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: warranty_until' USING ERRCODE = '22023';
  END IF;
  v_phone := public.safety_text(p, 'technician_phone', 6, 20, false);
  IF v_phone !~ '^\+?[0-9][0-9 -]{5,19}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: technician_phone' USING ERRCODE = '22023';
  END IF;
  SELECT c.id, c.version INTO v_id, v_version FROM public.device_cards c WHERE c.tenant_id = a.tenant_id AND c.device_id = v_device FOR UPDATE;
  IF coalesce(v_version, 0) <> (p ->> 'version')::integer THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: card_changed' USING ERRCODE = '55000';
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO public.device_cards (tenant_id, branch_id, device_id, serial_no, permit_no, bought_on, warranty_until, technician_name, technician_phone, set_by)
    VALUES (a.tenant_id, a.branch_id, v_device, public.safety_text(p, 'serial_no', 1, 80, false), public.safety_text(p, 'permit_no', 1, 80, false), v_bought, v_until,
            public.safety_text(p, 'technician_name', 2, 120, false), v_phone, a.staff_id) RETURNING id INTO v_id;
  ELSE
    UPDATE public.device_cards SET serial_no = public.safety_text(p, 'serial_no', 1, 80, false), permit_no = public.safety_text(p, 'permit_no', 1, 80, false), bought_on = v_bought,
           warranty_until = v_until, technician_name = public.safety_text(p, 'technician_name', 2, 120, false), technician_phone = v_phone, version = version + 1,
           set_by = a.staff_id, set_at = clock_timestamp()
     WHERE tenant_id = a.tenant_id AND id = v_id;
  END IF;
  PERFORM public.audit_append('settings_change', 'branch_device', v_device, 'success', 'device_card_saved');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.device_card_save(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.device_card_save(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- One device as the list and the page read it.
CREATE FUNCTION public.device_card_json(p_tenant uuid, p_device uuid, p_today date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', d.id, 'branch_id', d.branch_id, 'label', d.label, 'type', d.device_type, 'active', d.is_active, 'down', public.device_is_down(d.tenant_id, d.id),
    'open', (SELECT count(*) FROM public.device_reports r WHERE r.tenant_id = d.tenant_id AND r.device_id = d.id AND r.closed_at IS NULL),
    'schedules', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'kind', s.kind, 'interval_days', s.interval_days, 'next_due_on', s.next_due_on, 'active', s.active,
                             'overdue', s.active AND d.is_active AND s.next_due_on < p_today) ORDER BY s.kind)
                           FROM public.device_schedules s WHERE s.tenant_id = d.tenant_id AND s.device_id = d.id), '[]'::jsonb),
    'card', (SELECT jsonb_build_object('serial_no', c.serial_no, 'permit_no', c.permit_no, 'bought_on', c.bought_on, 'warranty_until', c.warranty_until,
               'technician_name', c.technician_name, 'technician_phone', c.technician_phone, 'version', c.version)
             FROM public.device_cards c WHERE c.tenant_id = d.tenant_id AND c.device_id = d.id))
  FROM public.branch_devices d WHERE d.tenant_id = p_tenant AND d.id = p_device
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.device_card_json(uuid, uuid, date) FROM PUBLIC;--> statement-breakpoint

-- The devices of one branch for the readers of the logbook: the ones that need somebody first.
CREATE FUNCTION public.device_cards_list(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_reader(ARRAY['doctor','nurse','therapist','manager','facility_head','owner','admin_pusat','auditor','pharmacist']);
  v_today date;
BEGIN
  IF p_branch IS NULL OR NOT public.logbook_readable(a.tenant_id, p_branch) OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := public.safety_today(a.tenant_id, p_branch);
  RETURN jsonb_build_object('role', a.role, 'today', v_today, 'can_report', a.branch_id = p_branch AND a.role IN ('doctor','nurse','therapist','manager'),
    'devices', coalesce((SELECT jsonb_agg(x.j ORDER BY NOT (x.j ->> 'active')::boolean, NOT (x.j ->> 'down')::boolean, (x.j ->> 'open')::int = 0, lower(x.j ->> 'label'), x.j ->> 'id')
      FROM (SELECT public.device_card_json(d.tenant_id, d.id, v_today) AS j FROM public.branch_devices d WHERE d.tenant_id = a.tenant_id AND d.branch_id = p_branch) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.device_cards_list(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.device_cards_list(uuid) TO clinic_app;--> statement-breakpoint

-- One device: its card, its schedules, its reports and its logbook entries (the newest 50 of each).
CREATE FUNCTION public.device_card_get(p_device uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_reader(ARRAY['doctor','nurse','therapist','manager','facility_head','owner','admin_pusat','auditor','pharmacist']);
  v_branch uuid;
  v_today date;
BEGIN
  SELECT d.branch_id INTO v_branch FROM public.branch_devices d WHERE d.tenant_id = a.tenant_id AND d.id = p_device;
  IF v_branch IS NULL OR NOT public.logbook_readable(a.tenant_id, v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: device not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := public.safety_today(a.tenant_id, v_branch);
  RETURN jsonb_build_object('role', a.role, 'today', v_today, 'can_report', a.branch_id = v_branch AND a.role IN ('doctor','nurse','therapist','manager'),
    'can_edit', a.branch_id = v_branch AND a.role = 'manager', 'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch),
    'device', public.device_card_json(a.tenant_id, p_device, v_today),
    'reports', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', r.id, 'usable', r.usable, 'problem', r.problem, 'reported_name', s.display_name, 'reported_as', r.reported_as,
                  'reported_at', r.reported_at, 'closed_at', r.closed_at, 'closed_name', (SELECT c.display_name FROM public.staff c WHERE c.tenant_id = r.tenant_id AND c.id = r.closed_by),
                  'closed_as', r.closed_as, 'repaired_by', (SELECT e.performer_name FROM public.logbook_entries e WHERE e.tenant_id = r.tenant_id AND e.id = r.closed_entry_id)))
                  ORDER BY r.closed_at IS NOT NULL, r.reported_at DESC, r.id DESC)
                FROM (SELECT * FROM public.device_reports y WHERE y.tenant_id = a.tenant_id AND y.device_id = p_device ORDER BY y.closed_at IS NOT NULL, y.reported_at DESC, y.id DESC LIMIT 50) r
                JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.reported_by), '[]'::jsonb),
    'entries', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', e.id, 'kind', e.kind, 'performed_on', e.performed_on, 'result', e.result, 'performer_name', e.performer_name,
                  'certificate_no', e.certificate_no, 'note', e.note, 'corrected', EXISTS (SELECT 1 FROM public.logbook_entries c WHERE c.tenant_id = e.tenant_id AND c.corrects = e.id),
                  'recorded_name', s.display_name, 'recorded_as', e.recorded_as)) ORDER BY e.performed_on DESC, e.recorded_at DESC, e.id DESC)
                FROM (SELECT * FROM public.logbook_entries y WHERE y.tenant_id = a.tenant_id AND y.device_id = p_device AND y.kind IN ('calibration','maintenance')
                       ORDER BY y.performed_on DESC, y.recorded_at DESC, y.id DESC LIMIT 50) e
                JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = e.recorded_by), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.device_card_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.device_card_get(uuid) TO clinic_app;--> statement-breakpoint

-- The daily reminder: a warranty that ends within 30 days, once per end date, to the manager of the branch.
CREATE FUNCTION public.device_warranty_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_sent integer;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'device_warranty_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  WITH due AS (
    UPDATE public.device_cards c SET warranty_told = c.warranty_until
      FROM public.branch_devices d, public.tenants_registry r
     WHERE c.tenant_id = p_tenant AND d.tenant_id = c.tenant_id AND d.id = c.device_id AND d.is_active AND r.id = c.tenant_id AND r.lifecycle_state IN ('onboarding','live','suspended')
       AND c.warranty_told IS DISTINCT FROM c.warranty_until
       AND c.warranty_until BETWEEN coalesce(p_today, public.safety_today(c.tenant_id, c.branch_id)) AND coalesce(p_today, public.safety_today(c.tenant_id, c.branch_id)) + 30
    RETURNING c.branch_id, c.device_id
  )
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
  SELECT p_tenant, 'device_warranty_ending', 'manager', due.branch_id, 'branch_device', due.device_id FROM due;
  GET DIAGNOSTICS v_sent = ROW_COUNT;
  RETURN v_sent;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.device_warranty_scan_tenant(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.device_warranty_scan_tenant(uuid, date) TO clinic_app;
