-- 0512_home_routine: wclini (CF-7, PR-10, PR-70). Expand only; no prescription, hand-over or intake is rewritten.
-- Rutinitas di Rumah: what a patient uses morning and evening, in order. Versions, each a new row (patient_routines). A medicine line is written by a doctor only; a BC changes the
-- rest and may set a medicine line neither in, out, nor different. Use, OBAT LUAR, use-by date and storage come from the last hand-over; no diagnosis anywhere.
-- A product that was recalled, stopped or is past its use-by date stays in the version and is marked, so staff see it with the reason and the patient's sheet leaves it out.
-- "Masih dipakai?" at the next intake (routine_checks). The patient page (0507) gets the routine; its other parts are unchanged.
-- Replaced from its last body: patient_page_content.
-- Rollback: the older image ignores both tables and the added key.--> statement-breakpoint
CREATE TABLE public.patient_routines (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  version integer NOT NULL,
  lines jsonb NOT NULL,
  note text,
  recorded_by uuid NOT NULL,
  recorded_as text NOT NULL,
  recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT patient_routines_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT patient_routines_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT patient_routines_version_key UNIQUE (tenant_id, patient_id, version),
  CONSTRAINT patient_routines_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
  CONSTRAINT patient_routines_patient_fk FOREIGN KEY (tenant_id, patient_id) REFERENCES public.patients(tenant_id, id) ON DELETE restrict,
  CONSTRAINT patient_routines_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT patient_routines_check CHECK (version >= 1 AND recorded_as IN ('doctor','bc') AND jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) <= 30 AND (note IS NULL OR length(btrim(note)) BETWEEN 3 AND 300))
);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.patient_routines', 'tenant-shared', 'clinical', '{}', 'patient_routine_save (src/modules/clinical/routine)', 'where it was written');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.patient_routines', 'never');--> statement-breakpoint
ALTER TABLE public.patient_routines ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER patient_routines_guard BEFORE INSERT OR UPDATE OR DELETE ON public.patient_routines FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.patient_routines ENABLE ALWAYS TRIGGER patient_routines_guard;--> statement-breakpoint
CREATE TRIGGER patient_routines_no_truncate BEFORE TRUNCATE ON public.patient_routines FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.patient_routines ENABLE ALWAYS TRIGGER patient_routines_no_truncate;--> statement-breakpoint
CREATE TABLE public.routine_checks (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  patient_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  routine_id uuid NOT NULL,
  answers jsonb NOT NULL,
  recorded_by uuid NOT NULL,
  recorded_as text NOT NULL,
  recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT routine_checks_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT routine_checks_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT routine_checks_visit_fk FOREIGN KEY (tenant_id, visit_id) REFERENCES public.visits(tenant_id, id) ON DELETE restrict,
  CONSTRAINT routine_checks_routine_fk FOREIGN KEY (tenant_id, routine_id) REFERENCES public.patient_routines(tenant_id, id) ON DELETE restrict,
  CONSTRAINT routine_checks_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
  CONSTRAINT routine_checks_patient_fk FOREIGN KEY (tenant_id, patient_id) REFERENCES public.patients(tenant_id, id) ON DELETE restrict,
  CONSTRAINT routine_checks_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT routine_checks_check CHECK (recorded_as = 'bc' AND jsonb_typeof(answers) = 'object')
);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.routine_checks', 'tenant-shared', 'clinical', '{}', 'routine_check_save (src/modules/clinical/routine)', 'the branch of the visit');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.routine_checks', 'never');--> statement-breakpoint
ALTER TABLE public.routine_checks ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER routine_checks_guard BEFORE INSERT OR UPDATE OR DELETE ON public.routine_checks FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.routine_checks ENABLE ALWAYS TRIGGER routine_checks_guard;--> statement-breakpoint
CREATE TRIGGER routine_checks_no_truncate BEFORE TRUNCATE ON public.routine_checks FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.routine_checks ENABLE ALWAYS TRIGGER routine_checks_no_truncate;--> statement-breakpoint
CREATE INDEX routine_checks_patient_idx ON public.routine_checks USING btree (tenant_id, patient_id, recorded_at);--> statement-breakpoint
-- What the clinic knows of a product this patient has: the words of its last hand-over, whether it is a medicine, and why it may not be used any more.
CREATE FUNCTION public.routine_product(p_tenant uuid, p_people uuid[], p_item uuid, p_today date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('stock_item_id', si.id, 'name', n.name, 'medicine', public.stock_item_medicine(si), 'use', coalesce(h.signa, nullif(btrim(coalesce(si.patient_use, '')), '')), 'external', h.external_use,
      'on', h.day, 'storage', coalesce(h.storage, si.storage), 'until', h.until,
      'stopped', CASE WHEN h.recalled THEN 'recalled' WHEN NOT si.active OR NOT n.active THEN 'stopped' WHEN h.until < p_today THEN 'expired' END))
    FROM public.stock_items si
    JOIN LATERAL (SELECT c.name, c.state = 'active' AS active FROM public.catalog_versions c WHERE c.tenant_id = si.tenant_id AND c.item_id = si.catalog_item_id ORDER BY c.state = 'active' DESC, c.version DESC LIMIT 1) n ON true
    LEFT JOIN LATERAL (
      SELECT pi.signa, d.external_use, public.stock_local_date(d.tenant_id, d.branch_id, d.handed_at) AS day, m.storage,
             coalesce(m.use_by, (SELECT min(b.expiry) FROM public.dispensing_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id)) AS until,
             EXISTS (SELECT 1 FROM public.dispensing_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id AND b.state = 'recalled') AS recalled
        FROM public.dispensings d LEFT JOIN public.prescription_items pi ON pi.tenant_id = d.tenant_id AND pi.id = d.prescription_item_id LEFT JOIN LATERAL public.dispensing_compounding(d) m ON true
       WHERE d.tenant_id = p_tenant AND d.patient_id = ANY (p_people) AND d.stock_item_id = si.id AND d.state = 'handed' ORDER BY d.handed_at DESC, d.id DESC LIMIT 1) h ON true
   WHERE si.tenant_id = p_tenant AND si.id = p_item
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.routine_product(uuid, uuid[], uuid, date) FROM PUBLIC;--> statement-breakpoint
-- The lines of a version as they stand today: a clinic product with its facts, an own one as it was told.
CREATE FUNCTION public.routine_lines(p_tenant uuid, p_people uuid[], p_lines jsonb, p_today date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(CASE WHEN q.l ? 'stock_item_id' THEN coalesce(public.routine_product(p_tenant, p_people, (q.l ->> 'stock_item_id')::uuid, p_today), '{}'::jsonb) - 'medicine' - 'use' ELSE '{}'::jsonb END || q.l ORDER BY q.n), '[]'::jsonb)
    FROM jsonb_array_elements(p_lines) WITH ORDINALITY q(l, n)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.routine_lines(uuid, uuid[], jsonb, date) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.routine_now(p_tenant uuid, p_people uuid[]) RETURNS public.patient_routines
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT r.* FROM public.patient_routines r WHERE r.tenant_id = p_tenant AND r.patient_id = ANY (p_people) ORDER BY r.recorded_at DESC, r.version DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.routine_now(uuid, uuid[]) FROM PUBLIC;--> statement-breakpoint
-- Doctor and BC of a branch that knows the patient (plan_people, 0499; the front office reads plans, not this).
CREATE FUNCTION public.routine_people(p_patient uuid, OUT a record, OUT people uuid[]) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x record := public.plan_people(p_patient);
BEGIN
  a := x.a;
  people := x.people;
  IF a.role NOT IN ('doctor','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the routine of a patient is read by doctor and BC' USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.routine_people(uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.patient_routine(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x record := public.routine_people(p_patient);
  a record := x.a;
  r public.patient_routines := public.routine_now(a.tenant_id, x.people);
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
BEGIN
  PERFORM public.audit_append('clinical_read', 'patient', p_patient, 'success', 'patient_routine_viewed');
  RETURN jsonb_build_object('today', v_today, 'role', a.role, 'patient', (SELECT jsonb_build_object('name', p.full_name, 'mrn', p.mrn) FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient),
    'clinic', (SELECT t.legal_name FROM public.tenants t WHERE t.id = a.tenant_id), 'reader', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id), 'address', (SELECT b.address FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'version', coalesce(r.version, 0), 'lines', CASE WHEN r.id IS NULL THEN '[]'::jsonb ELSE public.routine_lines(a.tenant_id, x.people, r.lines, v_today) END,
    'versions', coalesce((SELECT jsonb_agg(jsonb_build_object('version', q.version, 'at', q.recorded_at, 'by', s.display_name, 'as', q.recorded_as, 'note', q.note, 'lines', q.lines) ORDER BY q.recorded_at DESC, q.version DESC)
        FROM public.patient_routines q JOIN public.staff s ON s.tenant_id = q.tenant_id AND s.id = q.recorded_by WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (x.people)), '[]'::jsonb),
    -- what was handed over in the last half year or stands on a signed prescription, and is not in the routine yet
    'sources', coalesce((SELECT jsonb_agg(p.j ORDER BY p.j ->> 'name') FROM (SELECT DISTINCT q.item FROM (
          SELECT d.stock_item_id AS item FROM public.dispensings d WHERE d.tenant_id = a.tenant_id AND d.patient_id = ANY (x.people) AND d.state = 'handed' AND d.handed_at > clock_timestamp() - interval '180 days'
          UNION SELECT i.stock_item_id FROM public.prescription_items i JOIN public.prescriptions rx ON rx.tenant_id = i.tenant_id AND rx.id = i.prescription_id
                 WHERE rx.tenant_id = a.tenant_id AND rx.patient_id = ANY (x.people) AND rx.state = 'signed' AND i.removed_at IS NULL AND rx.signed_at > clock_timestamp() - interval '30 days') q
         WHERE r.id IS NULL OR NOT r.lines @> jsonb_build_array(jsonb_build_object('stock_item_id', q.item))) z
        CROSS JOIN LATERAL (SELECT jsonb_strip_nulls(jsonb_build_object('use', (SELECT i.signa FROM public.prescription_items i JOIN public.prescriptions rx ON rx.tenant_id = i.tenant_id AND rx.id = i.prescription_id
              WHERE rx.tenant_id = a.tenant_id AND rx.patient_id = ANY (x.people) AND rx.state = 'signed' AND i.stock_item_id = z.item AND i.removed_at IS NULL ORDER BY rx.signed_at DESC LIMIT 1))) || public.routine_product(a.tenant_id, x.people, z.item, v_today) AS j) p
       WHERE NOT p.j ? 'stopped'), '[]'::jsonb),
    'next', (SELECT jsonb_build_object('starts_at', ap.starts_at, 'on', (ap.starts_at AT TIME ZONE b.timezone)::date) FROM public.appointments ap JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
              WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (x.people) AND public.appointment_live(ap) AND ap.starts_at > clock_timestamp() ORDER BY ap.starts_at LIMIT 1),
    'checked', (SELECT jsonb_build_object('at', c.recorded_at, 'by', s.display_name, 'visit_id', c.visit_id, 'version', q.version, 'answers', c.answers) FROM public.routine_checks c JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.recorded_by
                  JOIN public.patient_routines q ON q.tenant_id = c.tenant_id AND q.id = c.routine_id WHERE c.tenant_id = a.tenant_id AND c.patient_id = ANY (x.people) ORDER BY c.recorded_at DESC, c.id DESC LIMIT 1));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_routine(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_routine(uuid) TO clinic_app;--> statement-breakpoint
-- A new version. "seen" is the version the screen showed. A line: id, stock_item_id or own name, morning/evening, how to use it, how often, from which day, days to stop before a treatment.
CREATE FUNCTION public.patient_routine_save(p_patient uuid, p jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l record := public.tenant_actor_lock();
  x record := public.routine_people(p_patient);
  a record := x.a;
  r public.patient_routines;
  q jsonb;
  v_line jsonb;
  v_old jsonb;
  v_item jsonb;
  v_lines jsonb := '[]'::jsonb;
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
  v_version integer;
BEGIN
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot serve visits now' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = public.patient_canonical(a.tenant_id, p_patient) FOR UPDATE; -- one version after the other
  r := public.routine_now(a.tenant_id, x.people);
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'seen' - 'lines' - 'note' <> '{}'::jsonb OR coalesce(p ->> 'seen', '') !~ '^[0-9]{1,6}$' OR jsonb_typeof(p -> 'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'lines') > 30 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: routine' USING ERRCODE = '22023';
  ELSIF (p ->> 'seen')::integer <> coalesce(r.version, 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: routine_changed' USING ERRCODE = '55000';
  END IF;
  FOR q IN SELECT o.v FROM jsonb_array_elements(p -> 'lines') WITH ORDINALITY o(v, n) ORDER BY o.n LOOP
    IF jsonb_typeof(q) <> 'object' OR q - 'id' - 'stock_item_id' - 'name' - 'medicine' - 'morning' - 'evening' - 'use' - 'every' - 'from_on' - 'stop_days' <> '{}'::jsonb
       OR coalesce(q ->> 'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR v_lines @> jsonb_build_array(jsonb_build_object('id', q ->> 'id'))
       OR jsonb_typeof(q -> 'morning') IS DISTINCT FROM 'boolean' OR jsonb_typeof(q -> 'evening') IS DISTINCT FROM 'boolean' OR NOT ((q ->> 'morning')::boolean OR (q ->> 'evening')::boolean)
       OR coalesce(q ->> 'every', '') NOT IN ('daily','alternate','twice_week','weekly','needed')
       OR q ? 'stop_days' AND (jsonb_typeof(q -> 'stop_days') <> 'number' OR q ->> 'stop_days' !~ '^([1-9]|[1-5][0-9]|60)$')
       OR q ? 'from_on' AND q ->> 'from_on' !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' OR q ? 'medicine' AND jsonb_typeof(q -> 'medicine') <> 'boolean'
       OR q ? 'stock_item_id' AND coalesce(q ->> 'stock_item_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: routine_line' USING ERRCODE = '22023';
    END IF;
    BEGIN
      PERFORM (q ->> 'from_on')::date;
    EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: routine_line' USING ERRCODE = '22023';
    END;
    v_item := NULL;
    IF q ? 'stock_item_id' THEN
      v_item := public.routine_product(a.tenant_id, x.people, (q ->> 'stock_item_id')::uuid, v_today);
      IF v_item IS NULL THEN
        RAISE EXCEPTION 'ERR_NOT_FOUND: product not found' USING ERRCODE = 'P0002';
      END IF;
    END IF;
    v_old := (SELECT e.v FROM jsonb_array_elements(coalesce(r.lines, '[]'::jsonb)) e(v) WHERE e.v ->> 'id' = q ->> 'id');
    -- a clinic product is a medicine by its registration; an own one when the doctor says so. What once was a medicine line stays one.
    v_line := jsonb_strip_nulls(jsonb_build_object('id', q ->> 'id', 'stock_item_id', q ->> 'stock_item_id', 'name', coalesce(v_item ->> 'name', public.safety_text(q, 'name', 2, 120, true)),
      'medicine', coalesce((v_item ->> 'medicine')::boolean, (q ->> 'medicine')::boolean, false), 'morning', (q ->> 'morning')::boolean, 'evening', (q ->> 'evening')::boolean,
      'use', public.safety_text(q, 'use', 2, 200, true), 'every', q ->> 'every', 'from_on', q ->> 'from_on', 'stop_days', (q ->> 'stop_days')::integer));
    IF v_old IS NOT NULL AND (v_old ->> 'stock_item_id') IS NOT DISTINCT FROM (v_line ->> 'stock_item_id') AND v_old - 'name' - 'medicine' = v_line - 'name' - 'medicine' AND (v_item IS NOT NULL OR v_old ->> 'name' = v_line ->> 'name') THEN
      v_line := CASE WHEN a.role = 'bc' THEN v_old ELSE v_line END; -- untouched by the BC: its words and its kind stay
    ELSIF a.role = 'bc' AND ((v_line ->> 'medicine')::boolean OR (v_old ->> 'medicine')::boolean) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: medicine_doctor_only' USING ERRCODE = '42501';
    ELSIF v_item ? 'stopped' THEN -- a line changed or added now
      RAISE EXCEPTION 'ERR_INVALID_INPUT: product_stopped' USING ERRCODE = '22023';
    END IF;
    v_lines := v_lines || jsonb_build_array(v_line);
  END LOOP;
  IF a.role = 'bc' AND EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(r.lines, '[]'::jsonb)) e(v) WHERE (e.v ->> 'medicine')::boolean AND NOT v_lines @> jsonb_build_array(jsonb_build_object('id', e.v ->> 'id'))) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: medicine_doctor_only' USING ERRCODE = '42501';
  ELSIF v_lines = coalesce(r.lines, '[]'::jsonb) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: routine_same' USING ERRCODE = '22023';
  END IF;
  -- the versions of joined records are counted on: one line of numbers for the person
  v_version := coalesce((SELECT max(q2.version) FROM public.patient_routines q2 WHERE q2.tenant_id = a.tenant_id AND q2.patient_id = ANY (x.people)), 0) + 1;
  INSERT INTO public.patient_routines (tenant_id, branch_id, patient_id, version, lines, note, recorded_by, recorded_as)
  VALUES (a.tenant_id, a.branch_id, public.patient_canonical(a.tenant_id, p_patient), v_version, v_lines, public.safety_text(p, 'note', 3, 300, false), a.staff_id, a.role);
  PERFORM public.audit_append('settings_change', 'patient', p_patient, 'success', 'patient_routine_saved');
  RETURN v_version;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_routine_save(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_routine_save(uuid, jsonb) TO clinic_app;--> statement-breakpoint
-- "Masih dipakai?": the answers of the patient for each line of the routine, at an open visit of the active branch. Asked again, the newest counts.
CREATE FUNCTION public.routine_check_save(p_visit uuid, p_version integer, p_answers jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l record := public.tenant_actor_lock();
  v public.visits;
  x record;
  r public.patient_routines;
  v_id uuid;
BEGIN
  IF l.role <> 'bc' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the BC asks at the intake' USING ERRCODE = '42501';
  ELSIF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot serve visits now' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.visits q WHERE q.tenant_id = l.tenant_id AND q.branch_id = l.branch_id AND q.id = p_visit FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  ELSIF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  x := public.routine_people(v.patient_id);
  r := public.routine_now(l.tenant_id, x.people);
  IF r.version IS DISTINCT FROM p_version THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: routine_changed' USING ERRCODE = '55000';
  ELSIF jsonb_typeof(p_answers) IS DISTINCT FROM 'object' OR p_answers = '{}'::jsonb
     OR EXISTS (SELECT 1 FROM jsonb_each(p_answers) e WHERE e.value NOT IN ('"yes"','"sometimes"','"no"') OR NOT r.lines @> jsonb_build_array(jsonb_build_object('id', e.key))) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: answers' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.routine_checks (tenant_id, branch_id, patient_id, visit_id, routine_id, answers, recorded_by, recorded_as)
  VALUES (l.tenant_id, l.branch_id, v.patient_id, v.id, r.id, p_answers, l.staff_id, 'bc') RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'visit', v.id, 'success', 'routine_checked');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.routine_check_save(uuid, integer, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.routine_check_save(uuid, integer, jsonb) TO clinic_app;--> statement-breakpoint
-- The routine for the patient's own page: what may still be used, with the words of the sheet; nothing of versions, notes or who wrote it.
CREATE FUNCTION public.routine_for_page(p_tenant uuid, p_people uuid[], p_today date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT jsonb_agg(q.l - 'id' - 'stock_item_id' - 'medicine' - 'on' ORDER BY q.n) FROM jsonb_array_elements(public.routine_lines(p_tenant, p_people, (public.routine_now(p_tenant, p_people)).lines, p_today)) WITH ORDINALITY q(l, n)
    WHERE NOT q.l ? 'stopped'), '[]'::jsonb)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.routine_for_page(uuid, uuid[], date) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_page_content(p_tenant uuid, p_patient uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_people uuid[] := public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient));
  v_can_write boolean := public.tenant_capability('existing_appointment');
BEGIN
  RETURN jsonb_build_object(
    'name', (SELECT p.full_name FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = p_patient),
    'female', (SELECT p.sex = 'female' FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = p_patient),
    'can_write', v_can_write,
    'appointments', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at) FROM (
      SELECT ap.starts_at AS at, jsonb_build_object('id', ap.id, 'starts_at', ap.starts_at, 'timezone', b.timezone, 'service', v.name, 'branch', b.name, 'address', b.address, 'map_url', b.map_url,
               'state', ap.state, 'hold_until', ap.hold_until, 'can', public.patient_page_can(ap, p_now),
               'limit_hours', (public.deposit_setting(ap.branch_id, p_now)).cutoff_hours,
               'deposit', (SELECT jsonb_build_object('amount', d.amount, 'result', CASE WHEN EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.state = 'waiting') THEN 'waiting'
                             ELSE (public.deposit_change_result(ap, d, false, 'patient_online')).result END)
                             FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.state = 'held'),
               'asked', (SELECT r.kind FROM public.patient_page_requests r WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.done_at IS NULL ORDER BY r.created_at DESC LIMIT 1),
               'before', (SELECT jsonb_build_object('text', nullif(btrim(coalesce(v.before_text, '')), ''), 'days', v.before_days))) AS j
        FROM public.appointments ap JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
        JOIN public.catalog_versions v ON v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id
       WHERE ap.tenant_id = p_tenant AND ap.patient_id = ANY (v_people) AND ap.state IN ('held','booked','confirmed') AND public.appointment_live(ap) AND ap.ends_at > p_now
       ORDER BY ap.starts_at LIMIT 10) x), '[]'::jsonb),
    'packages', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'left', s.n, 'until', public.package_last_day(pk)) ORDER BY pk.validity_end, pk.id)
        FROM public.packages pk JOIN public.catalog_versions cv ON cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
        CROSS JOIN LATERAL (SELECT count(*) AS n FROM public.package_sessions y WHERE y.tenant_id = pk.tenant_id AND y.package_id = pk.id AND y.state IN ('available','reserved')) s
       WHERE pk.tenant_id = p_tenant AND pk.patient_id = ANY (v_people) AND pk.state = 'active' AND s.n > 0 AND public.package_ends_at(pk) > p_now), '[]'::jsonb),
    -- the plan as the patient got it: names, how often and the week a stage begins; not what the doctor calls the condition
    'plan', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'stage', t.stage, 'qty', t.qty, 'kind', it.kind,
               'done', (SELECT count(*) FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.plan_item_id = t.id AND e.state = 'finished' AND e.counted),
               'from', CASE WHEN d.w ? t.stage::text THEN (c.created_at AT TIME ZONE b.timezone)::date + 7 * (d.w ->> t.stage::text)::integer END) ORDER BY c.created_at, t.stage, t.created_at, t.id)
        FROM public.care_plans c JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
        JOIN public.examinations ex ON ex.tenant_id = c.tenant_id AND ex.id = c.created_exam_id AND ex.state = 'signed'
        JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
        JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
        LEFT JOIN LATERAL (SELECT pd.stage_weeks AS w FROM public.plan_details pd WHERE pd.tenant_id = c.tenant_id AND pd.plan_id = c.id ORDER BY pd.recorded_at DESC, pd.id DESC LIMIT 1) d ON true
       WHERE c.tenant_id = p_tenant AND c.patient_id = ANY (v_people) AND c.state = 'active' AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id) AND NOT public.plan_item_silent(t.tenant_id, t.id)), '[]'::jsonb),
    -- what she was handed in the last half year, the newest of each product: the words of its label
    'products', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at DESC, x.name) FROM (
      SELECT DISTINCT ON (d.stock_item_id) d.handed_at AS at, cv.name, jsonb_build_object('name', cv.name, 'on', public.stock_local_date(d.tenant_id, d.branch_id, d.handed_at), 'use', coalesce(pi.signa, nullif(btrim(coalesce(si.patient_use, '')), '')),
               'external', d.external_use, 'compounded', m.id IS NOT NULL, 'storage', coalesce(m.storage, si.storage),
               'until', coalesce(m.use_by, (SELECT min(b.expiry) FROM public.dispensing_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id))) AS j
        FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
        JOIN LATERAL (SELECT c.name FROM public.catalog_versions c WHERE c.tenant_id = si.tenant_id AND c.item_id = si.catalog_item_id ORDER BY c.state = 'active' DESC, c.version DESC LIMIT 1) cv ON true
        LEFT JOIN public.prescription_items pi ON pi.tenant_id = d.tenant_id AND pi.id = d.prescription_item_id
        LEFT JOIN LATERAL public.dispensing_compounding(d) m ON true
       WHERE d.tenant_id = p_tenant AND d.patient_id = ANY (v_people) AND d.state = 'handed' AND d.handed_at > p_now - interval '180 days'
       ORDER BY d.stock_item_id, d.handed_at DESC) x), '[]'::jsonb),
    -- Rutinitas di Rumah (CF-7)
    'routine', public.routine_for_page(p_tenant, v_people, public.stock_local_date(p_tenant, (SELECT p.registered_branch_id FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = p_patient), p_now)),
    'aftercare', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at DESC, x.name) FROM (
      SELECT DISTINCT ON (cv.item_id) v.checked_in_at AS at, cv.name, jsonb_build_object('name', cv.name, 'aftercare', cv.aftercare_text, 'on', (v.checked_in_at AT TIME ZONE b.timezone)::date) AS j
        FROM public.aftercare_notices n JOIN public.visits v ON v.tenant_id = n.tenant_id AND v.id = n.visit_id JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
        CROSS JOIN LATERAL unnest(n.catalog_version_ids) i(v) JOIN public.catalog_versions cv ON cv.tenant_id = n.tenant_id AND cv.id = i.v
       WHERE n.tenant_id = p_tenant AND n.patient_id = ANY (v_people) AND v.checked_in_at > p_now - interval '90 days'
       ORDER BY cv.item_id, v.checked_in_at DESC) x), '[]'::jsonb),
    'receipts', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at DESC) FROM (
      SELECT r.issued_at AS at, jsonb_build_object('id', r.id, 'number', r.number, 'total', r.total, 'at', r.issued_at, 'timezone', b.timezone, 'branch', b.name, 'body', r.body, 'void', i.state = 'void') AS j
        FROM public.receipts r JOIN public.invoices i ON i.tenant_id = r.tenant_id AND i.id = r.invoice_id JOIN public.branches b ON b.tenant_id = r.tenant_id AND b.id = r.branch_id
       WHERE r.tenant_id = p_tenant AND i.patient_id = ANY (v_people) ORDER BY r.issued_at DESC LIMIT 10) x), '[]'::jsonb),
    'answers', (SELECT jsonb_build_object('answers', a.answers, 'at', a.created_at, 'checked', a.checked_at IS NOT NULL) FROM public.patient_previsit_answers a WHERE a.tenant_id = p_tenant AND a.patient_id = ANY (v_people) ORDER BY a.created_at DESC, a.id DESC LIMIT 1),
    'requests', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at DESC) FROM (
      SELECT r.created_at AS at, jsonb_build_object('id', r.id, 'kind', r.kind, 'note', r.note, 'wish_on', r.wish_on, 'wish_part', r.wish_part, 'at', r.created_at, 'done', r.done_at IS NOT NULL, 'answer', r.answer) AS j
        FROM public.patient_page_requests r WHERE r.tenant_id = p_tenant AND r.patient_id = ANY (v_people) AND (r.done_at IS NULL OR r.done_at > p_now - interval '30 days') ORDER BY r.created_at DESC LIMIT 10) x), '[]'::jsonb));
END
$$;