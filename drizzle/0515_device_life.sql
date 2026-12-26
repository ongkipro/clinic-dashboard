-- 0515_device_life: wgoods (GF-6). The life of a device on Kartu Alat: heads and cartridges with a count of shots, parts and cost of a repair, the move to another branch, what it cost. The count is read from the signed session lines (0487), so a correction of a session corrects it.
CREATE TABLE public.device_heads (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL CONSTRAINT device_heads_tenant_id_tenants_id_fk REFERENCES public.tenants(id) ON DELETE restrict,
  branch_id uuid NOT NULL,
  device_id uuid NOT NULL,
  name text NOT NULL,
  serial_no text,
  size_mm numeric,
  batch_no text,
  rated_shots integer,
  start_shots integer DEFAULT 0 NOT NULL,
  installed_at timestamp with time zone NOT NULL,
  installed_by uuid NOT NULL,
  installed_as text NOT NULL,
  command_key text NOT NULL,
  recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  removed_at timestamp with time zone,
  removed_by uuid,
  removed_as text,
  removed_reason text,
  low_told_at timestamp with time zone,
  CONSTRAINT device_heads_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT device_heads_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT device_heads_check CHECK (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND length(btrim(name)) BETWEEN 2 AND 80 AND (serial_no IS NULL OR length(btrim(serial_no)) BETWEEN 1 AND 80) AND (batch_no IS NULL OR length(btrim(batch_no)) BETWEEN 1 AND 60) AND (size_mm IS NULL OR size_mm > 0 AND size_mm <= 100 AND scale(size_mm) <= 2) AND (rated_shots IS NULL OR rated_shots BETWEEN 1 AND 100000000) AND start_shots BETWEEN 0 AND 100000000 AND num_nonnulls(removed_at, removed_by, removed_as, removed_reason) IN (0, 4) AND (removed_at IS NULL OR removed_at >= installed_at) AND (removed_reason IS NULL OR length(btrim(removed_reason)) BETWEEN 3 AND 200)));--> statement-breakpoint
ALTER TABLE public.device_heads ADD CONSTRAINT device_heads_branch_id_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.device_heads ADD CONSTRAINT device_heads_device_id_fk FOREIGN KEY (tenant_id, device_id) REFERENCES public.branch_devices(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.device_heads ADD CONSTRAINT device_heads_installed_by_fk FOREIGN KEY (tenant_id, installed_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.device_heads ADD CONSTRAINT device_heads_removed_by_fk FOREIGN KEY (tenant_id, removed_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX device_heads_device_idx ON public.device_heads USING btree (tenant_id, device_id);--> statement-breakpoint
ALTER TABLE public.device_heads ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY device_heads_read ON public.device_heads FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','auditor','facility_head','doctor','nurse','therapist','manager','pharmacist']) AND public.logbook_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.device_heads TO clinic_app;--> statement-breakpoint
CREATE POLICY device_heads_operator_read ON public.device_heads FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.device_heads', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.device_heads TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.device_heads', 'branch-scoped', 'safety', '{owner,admin_pusat,auditor,facility_head,doctor,nurse,therapist,manager,pharmacist}', 'device_head_install, device_head_remove, device_move (src/modules/safety/device-life.ts)', 'the branch of the device');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.device_heads', 'config');--> statement-breakpoint
CREATE TRIGGER device_heads_no_truncate BEFORE TRUNCATE ON public.device_heads FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.device_heads ENABLE ALWAYS TRIGGER device_heads_no_truncate;--> statement-breakpoint
CREATE TABLE public.device_counter_readings (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL CONSTRAINT device_counter_readings_tenant_id_tenants_id_fk REFERENCES public.tenants(id) ON DELETE restrict,
  branch_id uuid NOT NULL,
  head_id uuid NOT NULL,
  counted integer NOT NULL,
  machine integer NOT NULL,
  reason text,
  command_key text NOT NULL,
  recorded_by uuid NOT NULL,
  recorded_as text NOT NULL,
  recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT device_counter_readings_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT device_counter_readings_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT device_counter_readings_check CHECK (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND counted BETWEEN -1000000000 AND 1000000000 AND machine BETWEEN 0 AND 1000000000 AND (counted = machine OR reason IS NOT NULL) AND (reason IS NULL OR length(btrim(reason)) BETWEEN 3 AND 200)));--> statement-breakpoint
ALTER TABLE public.device_counter_readings ADD CONSTRAINT device_counter_readings_branch_id_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.device_counter_readings ADD CONSTRAINT device_counter_readings_head_id_fk FOREIGN KEY (tenant_id, head_id) REFERENCES public.device_heads(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.device_counter_readings ADD CONSTRAINT device_counter_readings_recorded_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX device_counter_readings_head_idx ON public.device_counter_readings USING btree (tenant_id, head_id);--> statement-breakpoint
ALTER TABLE public.device_counter_readings ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY device_counter_readings_read ON public.device_counter_readings FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','auditor','facility_head','doctor','nurse','therapist','manager','pharmacist']) AND public.logbook_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.device_counter_readings TO clinic_app;--> statement-breakpoint
CREATE POLICY device_counter_readings_operator_read ON public.device_counter_readings FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.device_counter_readings', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.device_counter_readings TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.device_counter_readings', 'branch-scoped', 'safety', '{owner,admin_pusat,auditor,facility_head,doctor,nurse,therapist,manager,pharmacist}', 'device_counter_record (src/modules/safety/device-life.ts)', 'the branch of the device');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.device_counter_readings', 'config');--> statement-breakpoint
CREATE TRIGGER device_counter_readings_no_truncate BEFORE TRUNCATE ON public.device_counter_readings FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.device_counter_readings ENABLE ALWAYS TRIGGER device_counter_readings_no_truncate;--> statement-breakpoint
CREATE TABLE public.device_repairs (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL CONSTRAINT device_repairs_tenant_id_tenants_id_fk REFERENCES public.tenants(id) ON DELETE restrict,
  branch_id uuid NOT NULL,
  device_id uuid NOT NULL,
  entry_id uuid NOT NULL,
  parts text,
  expense_id uuid,
  file_name text,
  media_type text,
  size_bytes integer,
  sha256 text,
  content bytea,
  command_key text NOT NULL,
  recorded_by uuid NOT NULL,
  recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT device_repairs_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT device_repairs_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT device_repairs_check CHECK (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND num_nonnulls(parts, expense_id, file_name) >= 1 AND (parts IS NULL OR length(btrim(parts)) BETWEEN 2 AND 500) AND num_nonnulls(file_name, media_type, size_bytes, sha256, content) IN (0, 5) AND (content IS NULL OR octet_length(content) BETWEEN 1 AND 5242880)));--> statement-breakpoint
ALTER TABLE public.device_repairs ADD CONSTRAINT device_repairs_branch_id_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.device_repairs ADD CONSTRAINT device_repairs_device_id_fk FOREIGN KEY (tenant_id, device_id) REFERENCES public.branch_devices(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.device_repairs ADD CONSTRAINT device_repairs_entry_id_fk FOREIGN KEY (tenant_id, entry_id) REFERENCES public.logbook_entries(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.device_repairs ADD CONSTRAINT device_repairs_expense_id_fk FOREIGN KEY (tenant_id, expense_id) REFERENCES public.expenses(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.device_repairs ADD CONSTRAINT device_repairs_recorded_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX device_repairs_entry_idx ON public.device_repairs USING btree (tenant_id, entry_id);--> statement-breakpoint
ALTER TABLE public.device_repairs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY device_repairs_read ON public.device_repairs FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','auditor','manager','facility_head']) AND public.logbook_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.device_repairs TO clinic_app;--> statement-breakpoint
CREATE POLICY device_repairs_operator_read ON public.device_repairs FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.device_repairs', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.device_repairs TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.device_repairs', 'branch-scoped', 'safety', '{owner,admin_pusat,auditor,manager,facility_head}', 'device_repair_note (src/modules/safety/device-life.ts)', 'the branch of the device');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.device_repairs', 'never');--> statement-breakpoint
CREATE TRIGGER device_repairs_no_truncate BEFORE TRUNCATE ON public.device_repairs FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.device_repairs ENABLE ALWAYS TRIGGER device_repairs_no_truncate;--> statement-breakpoint
CREATE TABLE public.device_moves (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL CONSTRAINT device_moves_tenant_id_tenants_id_fk REFERENCES public.tenants(id) ON DELETE restrict,
  from_branch_id uuid NOT NULL,
  from_device_id uuid NOT NULL,
  to_branch_id uuid NOT NULL,
  to_device_id uuid NOT NULL,
  reason text NOT NULL,
  command_key text NOT NULL,
  moved_by uuid NOT NULL,
  moved_as text NOT NULL,
  moved_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT device_moves_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT device_moves_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT device_moves_from_key UNIQUE (tenant_id, from_device_id),
  CONSTRAINT device_moves_to_key UNIQUE (tenant_id, to_device_id),
  CONSTRAINT device_moves_check CHECK (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND from_branch_id <> to_branch_id AND from_device_id <> to_device_id AND length(btrim(reason)) BETWEEN 3 AND 200));--> statement-breakpoint
ALTER TABLE public.device_moves ADD CONSTRAINT device_moves_from_branch_id_fk FOREIGN KEY (tenant_id, from_branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.device_moves ADD CONSTRAINT device_moves_from_device_id_fk FOREIGN KEY (tenant_id, from_device_id) REFERENCES public.branch_devices(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.device_moves ADD CONSTRAINT device_moves_to_branch_id_fk FOREIGN KEY (tenant_id, to_branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.device_moves ADD CONSTRAINT device_moves_to_device_id_fk FOREIGN KEY (tenant_id, to_device_id) REFERENCES public.branch_devices(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.device_moves ADD CONSTRAINT device_moves_moved_by_fk FOREIGN KEY (tenant_id, moved_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.device_moves ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY device_moves_read ON public.device_moves FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','admin_pusat','auditor','facility_head','doctor','nurse','therapist','manager','pharmacist']) AND (public.logbook_readable(tenant_id, from_branch_id) OR public.logbook_readable(tenant_id, to_branch_id)));--> statement-breakpoint
GRANT SELECT ON public.device_moves TO clinic_app;--> statement-breakpoint
CREATE POLICY device_moves_operator_read ON public.device_moves FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.device_moves', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.device_moves TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.device_moves', 'tenant-shared', 'safety', '{owner,admin_pusat,auditor,facility_head,doctor,nurse,therapist,manager,pharmacist}', 'device_move (src/modules/safety/device-life.ts)', 'both branches of the move');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.device_moves', 'config');--> statement-breakpoint
CREATE TRIGGER device_moves_no_truncate BEFORE TRUNCATE ON public.device_moves FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.device_moves ENABLE ALWAYS TRIGGER device_moves_no_truncate;--> statement-breakpoint
CREATE TABLE public.device_prices (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL CONSTRAINT device_prices_tenant_id_tenants_id_fk REFERENCES public.tenants(id) ON DELETE restrict,
  device_id uuid NOT NULL,
  price bigint,
  installment bigint,
  installment_day integer,
  installment_until date,
  command_key text NOT NULL,
  set_by uuid NOT NULL,
  set_as text NOT NULL,
  set_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT device_prices_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT device_prices_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT device_prices_check CHECK (command_key ~ '^[A-Za-z0-9_.:-]{8,128}$' AND (price IS NULL OR price BETWEEN 1 AND 1000000000000) AND (installment IS NULL OR installment BETWEEN 1 AND 1000000000000) AND num_nonnulls(installment, installment_day, installment_until) IN (0, 3) AND (installment_day IS NULL OR installment_day BETWEEN 1 AND 31)));--> statement-breakpoint
ALTER TABLE public.device_prices ADD CONSTRAINT device_prices_device_id_fk FOREIGN KEY (tenant_id, device_id) REFERENCES public.branch_devices(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.device_prices ADD CONSTRAINT device_prices_set_by_fk FOREIGN KEY (tenant_id, set_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX device_prices_device_idx ON public.device_prices USING btree (tenant_id, device_id, set_at);--> statement-breakpoint
ALTER TABLE public.device_prices ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY device_prices_read ON public.device_prices FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.app_role_in(ARRAY['owner','finance']) AND public.stock_member_now(tenant_id));--> statement-breakpoint
GRANT SELECT ON public.device_prices TO clinic_app;--> statement-breakpoint
CREATE POLICY device_prices_operator_read ON public.device_prices FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.device_prices', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.device_prices TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.device_prices', 'tenant-shared', 'safety', '{owner,finance}', 'device_price_set (src/modules/safety/device-life.ts)', 'the whole clinic; owner and finance only');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.device_prices', 'never');--> statement-breakpoint
CREATE TRIGGER device_prices_no_truncate BEFORE TRUNCATE ON public.device_prices FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.device_prices ENABLE ALWAYS TRIGGER device_prices_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.device_heads_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a head keeps what was recorded and is taken off once' USING ERRCODE = '42501';
  END IF;
  IF OLD.removed_at IS NOT NULL OR (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.device_id, NEW.name, NEW.serial_no, NEW.size_mm, NEW.batch_no, NEW.rated_shots, NEW.start_shots, NEW.installed_at, NEW.installed_by, NEW.installed_as, NEW.command_key, NEW.recorded_at) IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.device_id, OLD.name, OLD.serial_no, OLD.size_mm, OLD.batch_no, OLD.rated_shots, OLD.start_shots, OLD.installed_at, OLD.installed_by, OLD.installed_as, OLD.command_key, OLD.recorded_at) THEN
    RAISE EXCEPTION 'a head keeps what was recorded and is taken off once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER device_heads_guard BEFORE UPDATE OR DELETE ON public.device_heads FOR EACH ROW EXECUTE FUNCTION public.device_heads_guard();--> statement-breakpoint
ALTER TABLE public.device_heads ENABLE ALWAYS TRIGGER device_heads_guard;--> statement-breakpoint
CREATE TRIGGER device_counter_readings_frozen BEFORE UPDATE OR DELETE ON public.device_counter_readings FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.device_counter_readings ENABLE ALWAYS TRIGGER device_counter_readings_frozen;--> statement-breakpoint
CREATE TRIGGER device_repairs_frozen BEFORE UPDATE OR DELETE ON public.device_repairs FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.device_repairs ENABLE ALWAYS TRIGGER device_repairs_frozen;--> statement-breakpoint
CREATE TRIGGER device_moves_frozen BEFORE UPDATE OR DELETE ON public.device_moves FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.device_moves ENABLE ALWAYS TRIGGER device_moves_frozen;--> statement-breakpoint
CREATE TRIGGER device_prices_frozen BEFORE UPDATE OR DELETE ON public.device_prices FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.device_prices ENABLE ALWAYS TRIGGER device_prices_frozen;--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('device_head_low', 'Kepala atau kartrid alat hampir habis', '{manager}', '{branch_device}', false),
  ('device_arrived', 'Alat dipindahkan ke cabang ini', '{manager}', '{branch_device}', false);--> statement-breakpoint
-- Which head fired a session line: the one that sat on the device when the treatment began. With several at once (HIFU) the one of the cartridge size that was written down; a size that no
-- head has is given to none, and the page says so. A corrected line does not count: its correction does.
CREATE FUNCTION public.device_shot_lines(p_tenant uuid, p_device uuid) RETURNS TABLE(line_id uuid, shots integer, at timestamp with time zone, head_id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT l.id, l.shots, e.started_at, (
    SELECT h.id FROM public.device_heads h WHERE h.tenant_id = l.tenant_id AND h.device_id = l.device_id AND h.installed_at <= e.started_at AND (h.removed_at IS NULL OR h.removed_at > e.started_at)
       AND (l.fields ->> 'kartrid' IS NULL OR h.size_mm IS NOT DISTINCT FROM (l.fields ->> 'kartrid')::numeric OR (h.size_mm IS NULL AND NOT EXISTS (
         SELECT 1 FROM public.device_heads o WHERE o.tenant_id = h.tenant_id AND o.device_id = h.device_id AND o.id <> h.id AND o.installed_at <= e.started_at AND (o.removed_at IS NULL OR o.removed_at > e.started_at))))
     ORDER BY h.installed_at DESC, h.id DESC LIMIT 1)
    FROM public.treatment_device_lines l JOIN public.treatment_executions e ON e.tenant_id = l.tenant_id AND e.id = l.execution_id
   WHERE l.tenant_id = p_tenant AND l.device_id = p_device AND l.shots IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines c WHERE c.tenant_id = l.tenant_id AND c.corrects = l.id)
$$;--> statement-breakpoint
-- What a head has fired: what it had when it came, the sessions, and what a reading of the machine's own counter added or took off.
CREATE FUNCTION public.device_head_used(h public.device_heads) RETURNS bigint
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT h.start_shots + coalesce((SELECT sum(x.shots) FROM public.device_shot_lines(h.tenant_id, h.device_id) x WHERE x.head_id = h.id), 0)
       + coalesce((SELECT sum(r.machine - r.counted) FROM public.device_counter_readings r WHERE r.tenant_id = h.tenant_id AND r.head_id = h.id), 0)
$$;--> statement-breakpoint
CREATE FUNCTION public.device_head_low(h public.device_heads) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT coalesce(h.removed_at IS NULL AND h.rated_shots - public.device_head_used(h) <= h.rated_shots * 0.1, false) $$;--> statement-breakpoint
-- Tells the manager once per head.
CREATE FUNCTION public.device_heads_tell(p_tenant uuid, p_device uuid) RETURNS void
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  WITH low AS (UPDATE public.device_heads h SET low_told_at = clock_timestamp() WHERE h.tenant_id = p_tenant AND h.device_id = p_device AND h.removed_at IS NULL AND h.rated_shots IS NOT NULL AND h.low_told_at IS NULL AND public.device_head_low(h) RETURNING h.branch_id, h.device_id)
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id) SELECT DISTINCT p_tenant, 'device_head_low', 'manager', low.branch_id, 'branch_device', low.device_id FROM low
$$;--> statement-breakpoint
CREATE FUNCTION public.treatment_device_lines_heads() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.shots IS NOT NULL THEN
    PERFORM public.device_heads_tell(NEW.tenant_id, NEW.device_id);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE TRIGGER treatment_device_lines_heads AFTER INSERT ON public.treatment_device_lines FOR EACH ROW EXECUTE FUNCTION public.treatment_device_lines_heads();--> statement-breakpoint
CREATE FUNCTION public.device_here(p_tenant uuid, p_branch uuid, p_device text) RETURNS public.branch_devices
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  d public.branch_devices;
BEGIN
  SELECT * INTO d FROM public.branch_devices x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.id::text = p_device FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: device not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT d.is_active THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: device_inactive' USING ERRCODE = '22023';
  END IF;
  RETURN d;
END
$$;--> statement-breakpoint
-- p: {device_id, name, serial_no?, size_mm?, batch_no?, rated_shots?, start_shots?, installed_on, replaces?, reason?}. `replaces` takes the old head off in the same moment; its count stays.
CREATE FUNCTION public.device_head_install(p_key text, p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['doctor','nurse','therapist','manager'], p_branch);
  d public.branch_devices := public.device_here(a.tenant_id, a.branch_id, p ->> 'device_id');
  o public.device_heads;
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
  v_on date := public.safety_date(p, 'installed_on');
  v_at timestamptz;
  v_id uuid;
BEGIN
  IF v_on > v_today OR v_on < v_today - 3650 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: installed_on' USING ERRCODE = '22023';
  END IF;
  -- put on today: from now; earlier: from the start of that day
  v_at := CASE WHEN v_on = v_today THEN clock_timestamp() ELSE v_on::timestamp AT TIME ZONE (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id) END;
  IF NULLIF(p ->> 'replaces', '') IS NOT NULL THEN
    SELECT * INTO o FROM public.device_heads h WHERE h.tenant_id = a.tenant_id AND h.device_id = d.id AND h.id::text = p ->> 'replaces' FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: head not found' USING ERRCODE = 'P0002';
    ELSIF o.removed_at IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: head_removed' USING ERRCODE = '55000';
    ELSIF v_at < o.installed_at THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: installed_on' USING ERRCODE = '22023';
    END IF;
    UPDATE public.device_heads SET removed_at = v_at, removed_by = a.staff_id, removed_as = a.role, removed_reason = coalesce(public.safety_text(p, 'reason', 3, 200, false), 'Diganti') WHERE tenant_id = a.tenant_id AND id = o.id;
  END IF;
  BEGIN
    INSERT INTO public.device_heads (tenant_id, branch_id, device_id, name, serial_no, size_mm, batch_no, rated_shots, start_shots, installed_at, installed_by, installed_as, command_key)
    VALUES (a.tenant_id, a.branch_id, d.id, public.safety_text(p, 'name', 2, 80, true), public.safety_text(p, 'serial_no', 1, 80, false), NULLIF(p ->> 'size_mm', '')::numeric, public.safety_text(p, 'batch_no', 1, 60, false),
            NULLIF(p ->> 'rated_shots', '')::integer, coalesce(NULLIF(p ->> 'start_shots', '')::integer, 0), v_at, a.staff_id, a.role, p_key) RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation OR invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: head' USING ERRCODE = '22023';
  END;
  UPDATE public.notifications n SET settled_at = clock_timestamp() WHERE n.tenant_id = a.tenant_id AND n.type = 'device_head_low' AND n.subject_id = d.id AND n.settled_at IS NULL AND n.acknowledged_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.device_heads h WHERE h.tenant_id = a.tenant_id AND h.device_id = d.id AND public.device_head_low(h));
  PERFORM public.audit_append('settings_change', 'branch_device', d.id, 'success', 'device_head_installed');
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.device_head_here(p_tenant uuid, p_branch uuid, p_head uuid) RETURNS public.device_heads
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  h public.device_heads;
BEGIN
  SELECT * INTO h FROM public.device_heads x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.id = p_head FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: head not found' USING ERRCODE = 'P0002';
  ELSIF h.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: head_removed' USING ERRCODE = '55000';
  END IF;
  RETURN h;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.device_head_remove(p_branch uuid, p_head uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['doctor','nurse','therapist','manager'], p_branch);
  h public.device_heads := public.device_head_here(a.tenant_id, a.branch_id, p_head);
BEGIN
  UPDATE public.device_heads SET removed_at = clock_timestamp(), removed_by = a.staff_id, removed_as = a.role, removed_reason = public.safety_text(jsonb_build_object('reason', p_reason), 'reason', 3, 200, true) WHERE tenant_id = a.tenant_id AND id = h.id;
  PERFORM public.audit_append('settings_change', 'branch_device', h.device_id, 'success', 'device_head_removed');
END
$$;--> statement-breakpoint
-- The machine's own counter: p_seen is the count the person compared it with; a difference needs a reason and is carried from now on.
CREATE FUNCTION public.device_counter_record(p_key text, p_branch uuid, p_head uuid, p_machine integer, p_seen integer, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['doctor','nurse','therapist','manager'], p_branch);
  h public.device_heads := public.device_head_here(a.tenant_id, a.branch_id, p_head);
  v_used bigint := public.device_head_used(h);
  v_id uuid;
BEGIN
  IF p_machine IS NULL OR p_machine NOT BETWEEN 0 AND 1000000000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: machine' USING ERRCODE = '22023';
  END IF;
  IF p_seen IS DISTINCT FROM v_used THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: count_changed' USING ERRCODE = '55000';
  END IF;
  IF p_machine <> v_used AND coalesce(length(btrim(p_reason)), 0) NOT BETWEEN 3 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: counter_reason' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.device_counter_readings (tenant_id, branch_id, head_id, counted, machine, reason, command_key, recorded_by, recorded_as)
  VALUES (a.tenant_id, h.branch_id, h.id, v_used, p_machine, NULLIF(btrim(p_reason), ''), p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.device_heads_tell(a.tenant_id, h.device_id);
  PERFORM public.audit_append('settings_change', 'branch_device', h.device_id, 'success', 'device_counter_read');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- Parts, the expense and a paper beside the logbook entry of a repair or maintenance; a later one stands in front of an earlier one, which stays.
CREATE FUNCTION public.device_repair_note(p_key text, p_branch uuid, p jsonb, p_content bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['manager'], p_branch);
  v_entry record;
  v_expense uuid;
  v_type text;
  v_id uuid;
BEGIN
  SELECT e.id, e.device_id INTO v_entry FROM public.logbook_entries e WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.id::text = p ->> 'entry_id' AND e.kind IN ('maintenance','calibration') AND e.device_id IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: entry not found' USING ERRCODE = 'P0002';
  END IF;
  IF NULLIF(p ->> 'expense_id', '') IS NOT NULL THEN
    SELECT x.id INTO v_expense FROM public.expenses x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id::text = p ->> 'expense_id' AND x.state = 'recorded';
    IF v_expense IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: expense not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  IF p_content IS NOT NULL THEN
    v_type := public.stock_file_type(p, p_content);
  END IF;
  BEGIN
    INSERT INTO public.device_repairs (tenant_id, branch_id, device_id, entry_id, parts, expense_id, file_name, media_type, size_bytes, sha256, content, command_key, recorded_by)
    VALUES (a.tenant_id, a.branch_id, v_entry.device_id, v_entry.id, public.safety_text(p, 'parts', 2, 500, false), v_expense, CASE WHEN p_content IS NOT NULL THEN btrim(p ->> 'file_name') END, v_type, octet_length(p_content),
            CASE WHEN p_content IS NOT NULL THEN p ->> 'sha256' END, p_content, p_key, a.staff_id) RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: repair_empty' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'branch_device', v_entry.device_id, 'success', 'device_repair_noted');
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.device_repair_file(p_id uuid) RETURNS TABLE(file_name text, media_type text, content bytea)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r public.device_repairs;
BEGIN
  SELECT * INTO r FROM public.device_repairs x WHERE x.tenant_id = public.app_tenant_id() AND x.id = p_id AND x.content IS NOT NULL;
  IF NOT FOUND OR NOT (public.logbook_readable(r.tenant_id, r.branch_id) AND public.app_role_in(ARRAY['owner','admin_pusat','auditor','manager','facility_head'])) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: file not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN QUERY SELECT r.file_name, r.media_type, r.content;
END
$$;--> statement-breakpoint
-- A device belongs to one branch for ever (its sessions and logbook name both). The move closes it there and opens it here with its card, schedules, heads and price; the old one keeps its history.
CREATE FUNCTION public.device_move(p_key text, p_device uuid, p_to uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  d public.branch_devices;
  h public.device_heads;
  v_id uuid;
  v_n integer;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','admin_pusat','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not move a device' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO d FROM public.branch_devices x WHERE x.tenant_id = a.tenant_id AND x.id = p_device FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: device not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.branch_authorize(a.tenant_id, a.staff_id, a.role, d.branch_id, true);
  IF p_to IS NULL OR p_to = d.branch_id OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_to) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: to_branch' USING ERRCODE = '22023';
  END IF;
  IF NOT d.is_active THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: device_inactive' USING ERRCODE = '55000';
  END IF;
  IF public.device_is_down(d.tenant_id, d.id) OR EXISTS (SELECT 1 FROM public.device_reports r WHERE r.tenant_id = d.tenant_id AND r.device_id = d.id AND r.closed_at IS NULL)
     OR EXISTS (SELECT 1 FROM public.resource_outages o WHERE o.tenant_id = d.tenant_id AND o.kind = 'device' AND o.resource_id = d.id AND o.ended_at IS NULL AND coalesce(o.ends_at, 'infinity') > clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: device_not_ready' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.resource_reservations r WHERE r.tenant_id = d.tenant_id AND r.kind = 'device' AND r.resource_id = d.id AND r.active AND r.ends_at > clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: device_booked' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.branch_devices (tenant_id, branch_id, device_type, label) VALUES (d.tenant_id, p_to, d.device_type, d.label) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: device_label_used' USING ERRCODE = '55000';
  END;
  INSERT INTO public.device_cards (tenant_id, branch_id, device_id, serial_no, permit_no, bought_on, warranty_until, technician_name, technician_phone, warranty_told, set_by)
  SELECT c.tenant_id, p_to, v_id, c.serial_no, c.permit_no, c.bought_on, c.warranty_until, c.technician_name, c.technician_phone, c.warranty_told, a.staff_id FROM public.device_cards c WHERE c.tenant_id = d.tenant_id AND c.device_id = d.id;
  INSERT INTO public.device_schedules (tenant_id, branch_id, device_id, kind, interval_days, next_due_on, active, set_by)
  SELECT s.tenant_id, p_to, v_id, s.kind, s.interval_days, s.next_due_on, s.active, a.staff_id FROM public.device_schedules s WHERE s.tenant_id = d.tenant_id AND s.device_id = d.id;
  FOR h IN SELECT * FROM public.device_heads x WHERE x.tenant_id = d.tenant_id AND x.device_id = d.id AND x.removed_at IS NULL ORDER BY x.installed_at, x.id FOR UPDATE LOOP
    INSERT INTO public.device_heads (tenant_id, branch_id, device_id, name, serial_no, size_mm, batch_no, rated_shots, start_shots, installed_at, installed_by, installed_as, command_key)
    VALUES (h.tenant_id, p_to, v_id, h.name, h.serial_no, h.size_mm, h.batch_no, h.rated_shots, greatest(0, public.device_head_used(h)), clock_timestamp(), a.staff_id, a.role, left(p_key, 90) || ':' || h.id::text);
    UPDATE public.device_heads SET removed_at = clock_timestamp(), removed_by = a.staff_id, removed_as = a.role, removed_reason = 'Alat pindah cabang' WHERE tenant_id = h.tenant_id AND id = h.id;
  END LOOP;
  INSERT INTO public.device_prices (tenant_id, device_id, price, installment, installment_day, installment_until, command_key, set_by, set_as, set_at)
  SELECT y.tenant_id, v_id, y.price, y.installment, y.installment_day, y.installment_until, left(p_key, 100) || ':price', y.set_by, y.set_as, y.set_at FROM public.device_prices y WHERE y.tenant_id = d.tenant_id AND y.device_id = d.id ORDER BY y.set_at DESC, y.id DESC LIMIT 1;
  UPDATE public.branch_devices SET is_active = false WHERE tenant_id = d.tenant_id AND id = d.id;
  INSERT INTO public.device_moves (tenant_id, from_branch_id, from_device_id, to_branch_id, to_device_id, reason, command_key, moved_by, moved_as)
  VALUES (d.tenant_id, d.branch_id, d.id, p_to, v_id, public.safety_text(jsonb_build_object('reason', p_reason), 'reason', 3, 200, true), p_key, a.staff_id, a.role);
  PERFORM public.branch_changed(d.branch_id, 'devices', 'branch_device', d.id);
  PERFORM public.branch_changed(p_to, 'devices', 'branch_device', v_id);
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by) VALUES (d.tenant_id, 'device_arrived', 'manager', p_to, 'branch_device', v_id, a.staff_id);
  RETURN v_id;
END
$$;--> statement-breakpoint
-- Beside device_card_get: heads, the service trip, repairs, moves and what the logbook of an earlier branch says. No price in here.
CREATE FUNCTION public.device_life_get(p_device uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_reader(ARRAY['doctor','nurse','therapist','manager','facility_head','owner','admin_pusat','auditor','pharmacist']);
  d public.branch_devices;
  v_before uuid[];
BEGIN
  SELECT * INTO d FROM public.branch_devices x WHERE x.tenant_id = a.tenant_id AND x.id = p_device;
  IF NOT FOUND OR NOT public.logbook_readable(a.tenant_id, d.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: device not found' USING ERRCODE = 'P0002';
  END IF;
  WITH RECURSIVE b AS (SELECT m.from_device_id AS id, 1 AS n FROM public.device_moves m WHERE m.tenant_id = a.tenant_id AND m.to_device_id = d.id
    UNION ALL SELECT m.from_device_id, b.n + 1 FROM b JOIN public.device_moves m ON m.tenant_id = a.tenant_id AND m.to_device_id = b.id WHERE b.n < 50) SELECT coalesce(array_agg(b.id), '{}') INTO v_before FROM b;
  RETURN jsonb_build_object('can_head', d.is_active AND a.branch_id = d.branch_id AND a.role IN ('doctor','nurse','therapist','manager'), 'can_note', a.branch_id = d.branch_id AND a.role = 'manager',
    'can_move', d.is_active AND (a.role IN ('owner','admin_pusat') OR a.role = 'manager' AND a.branch_id = d.branch_id),
    'heads', coalesce((SELECT jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name, 'serial_no', h.serial_no, 'size_mm', h.size_mm, 'batch_no', h.batch_no, 'rated', h.rated_shots, 'used', public.device_head_used(h), 'low', public.device_head_low(h),
        'installed_at', h.installed_at, 'installed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = h.tenant_id AND s.id = h.installed_by), 'removed_at', h.removed_at, 'removed_reason', h.removed_reason,
        'reading', (SELECT jsonb_build_object('at', r.recorded_at, 'machine', r.machine, 'counted', r.counted, 'reason', r.reason) FROM public.device_counter_readings r WHERE r.tenant_id = h.tenant_id AND r.head_id = h.id ORDER BY r.recorded_at DESC, r.id DESC LIMIT 1))
        ORDER BY h.removed_at DESC NULLS FIRST, h.installed_at DESC, h.id) FROM public.device_heads h WHERE h.tenant_id = d.tenant_id AND h.device_id = d.id), '[]'::jsonb),
    -- shots since the first head was recorded that belong to none
    'loose', coalesce((SELECT sum(x.shots) FROM public.device_shot_lines(d.tenant_id, d.id) x WHERE x.head_id IS NULL AND x.at >= (SELECT min(h.installed_at) FROM public.device_heads h WHERE h.tenant_id = d.tenant_id AND h.device_id = d.id)), 0),
    'trip', (SELECT jsonb_build_object('id', o.id, 'from', o.starts_at, 'until', o.ends_at, 'note', o.note) FROM public.resource_outages o
              WHERE o.tenant_id = d.tenant_id AND o.kind = 'device' AND o.resource_id = d.id AND o.ended_at IS NULL AND coalesce(o.ends_at, 'infinity') > clock_timestamp() ORDER BY o.starts_at LIMIT 1),
    'repairs', coalesce((SELECT jsonb_object_agg(y.entry_id, y.o) FROM (SELECT DISTINCT ON (r.entry_id) r.entry_id, jsonb_build_object('parts', r.parts, 'file_id', (SELECT z.id FROM public.device_repairs z WHERE z.tenant_id = r.tenant_id AND z.entry_id = r.entry_id AND z.content IS NOT NULL ORDER BY z.recorded_at DESC, z.id DESC LIMIT 1),
              'expense_id', r.expense_id, 'cost', CASE WHEN public.expense_readable(r.tenant_id, r.branch_id) THEN (SELECT e.amount FROM public.expenses e WHERE e.tenant_id = r.tenant_id AND e.id = r.expense_id AND e.state = 'recorded') END) AS o
              FROM public.device_repairs r WHERE r.tenant_id = d.tenant_id AND r.device_id = d.id ORDER BY r.entry_id, r.recorded_at DESC, r.id DESC) y), '{}'::jsonb),
    'moves', coalesce((SELECT jsonb_agg(jsonb_build_object('at', m.moved_at, 'from', f.name, 'to', t.name, 'reason', m.reason, 'by', s.display_name) ORDER BY m.moved_at DESC) FROM public.device_moves m JOIN public.branches f ON f.tenant_id = m.tenant_id AND f.id = m.from_branch_id
              JOIN public.branches t ON t.tenant_id = m.tenant_id AND t.id = m.to_branch_id JOIN public.staff s ON s.tenant_id = m.tenant_id AND s.id = m.moved_by
             WHERE m.tenant_id = d.tenant_id AND (m.to_device_id = d.id OR m.from_device_id = d.id OR m.to_device_id = ANY (v_before))), '[]'::jsonb),
    'earlier', coalesce((SELECT jsonb_agg(z.o ORDER BY z.performed_on DESC, z.id) FROM (SELECT e.id, e.performed_on, jsonb_build_object('id', e.id, 'kind', e.kind, 'performed_on', e.performed_on, 'result', e.result, 'performer_name', e.performer_name, 'branch', b.name) AS o
              FROM public.logbook_entries e JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id WHERE e.tenant_id = d.tenant_id AND e.device_id = ANY (v_before) AND e.kind IN ('calibration','maintenance')
               AND NOT EXISTS (SELECT 1 FROM public.logbook_entries c WHERE c.tenant_id = e.tenant_id AND c.corrects = e.id) ORDER BY e.performed_on DESC, e.id LIMIT 50) z), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- For the list of Kartu Alat: how much is left on the emptiest head, and whether the device is out.
CREATE FUNCTION public.device_life_list(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_reader(ARRAY['doctor','nurse','therapist','manager','facility_head','owner','admin_pusat','auditor','pharmacist']);
BEGIN
  IF p_branch IS NULL OR NOT public.logbook_readable(a.tenant_id, p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_object_agg(d.id, jsonb_build_object('left', x.rest, 'low', coalesce(x.low, false), 'out', o.id IS NOT NULL, 'back', o.ends_at)) FROM public.branch_devices d
    LEFT JOIN LATERAL (SELECT min(greatest(0, h.rated_shots - public.device_head_used(h))) AS rest, bool_or(public.device_head_low(h)) AS low FROM public.device_heads h WHERE h.tenant_id = d.tenant_id AND h.device_id = d.id AND h.removed_at IS NULL AND h.rated_shots IS NOT NULL) x ON true
    LEFT JOIN LATERAL (SELECT r.id, r.ends_at FROM public.resource_outages r WHERE r.tenant_id = d.tenant_id AND r.kind = 'device' AND r.resource_id = d.id AND r.ended_at IS NULL AND r.starts_at <= clock_timestamp() AND coalesce(r.ends_at, 'infinity') > clock_timestamp() LIMIT 1) o ON true
   WHERE d.tenant_id = a.tenant_id AND d.branch_id = p_branch AND (x.rest IS NOT NULL OR o.id IS NOT NULL)), '{}'::jsonb);
END
$$;--> statement-breakpoint
CREATE FUNCTION public.device_price_actor(OUT tenant_id uuid, OUT staff_id uuid, OUT role text) RETURNS record
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO tenant_id, staff_id, role FROM public.tenant_actor_lock() x;
  IF role NOT IN ('owner','finance') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only owner and finance' USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.device_price_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.device_price_actor();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'type', d.device_type, 'branch', b.name, 'bought_on', c.bought_on, 'price', p.price, 'installment', p.installment, 'installment_day', p.installment_day, 'installment_until', p.installment_until,
      'running', coalesce(p.installment_until >= public.safety_today(a.tenant_id, d.branch_id), false), 'set_at', p.set_at) ORDER BY b.name, lower(d.label), d.id)
    FROM public.branch_devices d JOIN public.branches b ON b.tenant_id = d.tenant_id AND b.id = d.branch_id LEFT JOIN public.device_cards c ON c.tenant_id = d.tenant_id AND c.device_id = d.id
    LEFT JOIN LATERAL (SELECT * FROM public.device_prices x WHERE x.tenant_id = d.tenant_id AND x.device_id = d.id ORDER BY x.set_at DESC, x.id DESC LIMIT 1) p ON true
   WHERE d.tenant_id = a.tenant_id AND d.is_active), '[]'::jsonb);
END
$$;--> statement-breakpoint
CREATE FUNCTION public.device_price_set(p_key text, p_device uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.device_price_actor();
  v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.branch_devices d WHERE d.tenant_id = a.tenant_id AND d.id = p_device AND d.is_active) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: device not found' USING ERRCODE = 'P0002';
  END IF;
  BEGIN
    INSERT INTO public.device_prices (tenant_id, device_id, price, installment, installment_day, installment_until, command_key, set_by, set_as)
    VALUES (a.tenant_id, p_device, NULLIF(p ->> 'price', '')::bigint, NULLIF(p ->> 'installment', '')::bigint, NULLIF(p ->> 'installment_day', '')::integer, NULLIF(p ->> 'installment_until', '')::date, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation OR invalid_text_representation OR numeric_value_out_of_range OR datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: device_price' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'branch_device', p_device, 'success', 'device_price_set');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.device_shot_lines(uuid, uuid), public.device_head_used(public.device_heads), public.device_head_low(public.device_heads), public.device_heads_tell(uuid, uuid), public.treatment_device_lines_heads(), public.device_here(uuid, uuid, text), public.device_head_here(uuid, uuid, uuid), public.device_heads_guard(), public.device_price_actor(), public.device_head_install(text, uuid, jsonb), public.device_head_remove(uuid, uuid, text), public.device_counter_record(text, uuid, uuid, integer, integer, text), public.device_repair_note(text, uuid, jsonb, bytea), public.device_repair_file(uuid), public.device_move(text, uuid, uuid, text), public.device_life_get(uuid), public.device_life_list(uuid), public.device_price_list(), public.device_price_set(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.device_head_install(text, uuid, jsonb), public.device_head_remove(uuid, uuid, text), public.device_counter_record(text, uuid, uuid, integer, integer, text), public.device_repair_note(text, uuid, jsonb, bytea), public.device_repair_file(uuid), public.device_move(text, uuid, uuid, text), public.device_life_get(uuid), public.device_life_list(uuid), public.device_price_list(), public.device_price_set(text, uuid, jsonb) TO clinic_app;
