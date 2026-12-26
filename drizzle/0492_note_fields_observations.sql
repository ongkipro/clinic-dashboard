-- 0492_note_fields_observations: wclini (CF-3, PR-14). Expand only; no signed note is rewritten and old hashes stay as they are.
-- What was done, in a few fields per kind of treatment, the reaction of the skin and the reason when an injection has no product, as part of the note and of
-- what its signature covers. Rows of observation during an infusion or after a heavy reaction. A call for the doctor and a call to the patient the next day.
--   treatment_notes.details       : key -> value by note_field_list; with the category it was written for
--   treatment_observations        : insert only; a mistake is a new row that names the old one
-- Rule: toxin, filler, thread, injection and infusion that were done (or stopped by the patient) are not signed without a product of the stock or a listed
-- reason. A stop for a medical reason or by the clinic is never held. The note itself is always kept.
-- Replaced from their last bodies: treatment_note_write (0370), treatment_notes_json (0238), treatment_record_json, export_snapshot_read, record_copy_data.
-- Rollback: the older image posts no details; it can sign everything except an injection without product, and says "Data sudah berubah" there.
ALTER TABLE public.treatment_notes ADD COLUMN details jsonb, ADD CONSTRAINT treatment_notes_details_check CHECK (details IS NULL OR jsonb_typeof(details) = 'object') NOT VALID;--> statement-breakpoint
ALTER TABLE public.treatment_notes VALIDATE CONSTRAINT treatment_notes_details_check;--> statement-breakpoint

-- The fields of the note per category ('*': every kind). src/modules/treatment/note-fields.ts holds the same list for the form (a test compares them).
CREATE FUNCTION public.note_field_list(p_category text) RETURNS TABLE (n integer, key text, label text, kind text, options jsonb, unit text, decimals integer)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.n, x.key, x.label, x.kind, x.options, x.unit, x.decimals FROM (VALUES
    ('facial', 1, 'extraction', 'Ekstraksi', 'choice', '[["none", "tidak"], ["part", "sebagian"], ["full", "seluruh wajah"]]'::jsonb, '', 0),
    ('facial', 2, 'mask', 'Masker', 'text', NULL::jsonb, '', 0),
    ('facial', 3, 'tool', 'Alat', 'text', NULL::jsonb, '', 0),
    ('body_treatment', 3, 'tool', 'Alat', 'text', NULL::jsonb, '', 0),
    ('peeling_chemical', 1, 'peel', 'Bahan peeling', 'text', NULL::jsonb, '', 0),
    ('peeling_chemical', 2, 'layers', 'Lapis', 'number', NULL::jsonb, 'lapis', 0),
    ('peeling_chemical', 3, 'minutes', 'Lama', 'number', NULL::jsonb, 'menit', 1),
    ('peeling_chemical', 4, 'neutralised', 'Dinetralkan', 'choice', '[["yes", "ya"], ["self", "tidak perlu"]]'::jsonb, '', 0),
    ('laser_ablative', 1, 'endpoint', 'Tanda di kulit saat selesai', 'choice', '[["none", "tidak ada"], ["erythema", "kemerahan"], ["edema", "bengkak ringan"], ["darkening", "bercak menggelap"], ["frosting", "memutih"]]'::jsonb, '', 0),
    ('laser_non_ablative', 1, 'endpoint', 'Tanda di kulit saat selesai', 'choice', '[["none", "tidak ada"], ["erythema", "kemerahan"], ["edema", "bengkak ringan"], ["darkening", "bercak menggelap"], ["frosting", "memutih"]]'::jsonb, '', 0),
    ('laser_ablative', 2, 'cooling', 'Pendinginan', 'choice', '[["none", "tidak"], ["air", "udara dingin"], ["gel", "gel atau kompres"], ["tip", "ujung alat"]]'::jsonb, '', 0),
    ('laser_non_ablative', 2, 'cooling', 'Pendinginan', 'choice', '[["none", "tidak"], ["air", "udara dingin"], ["gel", "gel atau kompres"], ["tip", "ujung alat"]]'::jsonb, '', 0),
    ('microneedling', 1, 'serum', 'Serum', 'text', NULL::jsonb, '', 0),
    ('microneedling', 2, 'bleeding', 'Bintik darah', 'choice', '[["none", "tidak ada"], ["few", "sedikit"], ["even", "merata"]]'::jsonb, '', 0),
    ('threads', 1, 'thread', 'Jenis benang', 'text', NULL::jsonb, '', 0),
    ('threads', 2, 'threads_left', 'Sisi kiri', 'number', NULL::jsonb, 'helai', 0),
    ('threads', 3, 'threads_right', 'Sisi kanan', 'number', NULL::jsonb, 'helai', 0),
    ('toxin', 1, 'dilution', 'Pengenceran per vial', 'number', NULL::jsonb, 'ml', 2),
    ('filler', 1, 'tool', 'Alat suntik', 'choice', '[["needle", "jarum"], ["cannula", "kanula"]]'::jsonb, '', 0),
    ('filler', 2, 'depth', 'Kedalaman', 'choice', '[["dermis", "dermis"], ["subcutis", "subkutan"], ["bone", "di atas tulang"]]'::jsonb, '', 0),
    ('injection', 1, 'technique', 'Cara suntik', 'choice', '[["intradermal", "intradermal"], ["subcutaneous", "subkutan"], ["intramuscular", "intramuskular"], ["intralesional", "dalam lesi"]]'::jsonb, '', 0),
    ('infusion', 1, 'site', 'Tempat jarum', 'text', NULL::jsonb, '', 0),
    ('infusion', 2, 'volume', 'Cairan masuk', 'number', NULL::jsonb, 'ml', 0),
    ('*', 90, 'reaction', 'Reaksi kulit', 'choice', '[["none", "tidak ada"], ["mild", "kemerahan ringan"], ["moderate", "kemerahan sedang"], ["severe", "kemerahan berat"], ["bruise", "memar"], ["blister", "lepuh"], ["pale", "pucat atau nyeri hebat"]]'::jsonb, '', 0),
    ('*', 91, 'care', 'Yang dilakukan', 'text', NULL::jsonb, '', 0),
    ('toxin', 92, 'no_product', 'Produk belum dicatat', 'choice', '[["stock_missing", "stok produk belum ada di sistem"], ["not_used", "tidak ada produk yang dipakai"], ["other_treatment", "dicatat di tindakan lain pada kunjungan ini"]]'::jsonb, '', 0),
    ('filler', 92, 'no_product', 'Produk belum dicatat', 'choice', '[["stock_missing", "stok produk belum ada di sistem"], ["not_used", "tidak ada produk yang dipakai"], ["other_treatment", "dicatat di tindakan lain pada kunjungan ini"]]'::jsonb, '', 0),
    ('threads', 92, 'no_product', 'Produk belum dicatat', 'choice', '[["stock_missing", "stok produk belum ada di sistem"], ["not_used", "tidak ada produk yang dipakai"], ["other_treatment", "dicatat di tindakan lain pada kunjungan ini"]]'::jsonb, '', 0),
    ('injection', 92, 'no_product', 'Produk belum dicatat', 'choice', '[["stock_missing", "stok produk belum ada di sistem"], ["not_used", "tidak ada produk yang dipakai"], ["other_treatment", "dicatat di tindakan lain pada kunjungan ini"]]'::jsonb, '', 0),
    ('infusion', 92, 'no_product', 'Produk belum dicatat', 'choice', '[["stock_missing", "stok produk belum ada di sistem"], ["not_used", "tidak ada produk yang dipakai"], ["other_treatment", "dicatat di tindakan lain pada kunjungan ini"]]'::jsonb, '', 0),
    ('toxin', 93, 'product_text', 'Produk dan batch', 'text', NULL::jsonb, '', 0),
    ('filler', 93, 'product_text', 'Produk dan batch', 'text', NULL::jsonb, '', 0),
    ('threads', 93, 'product_text', 'Produk dan batch', 'text', NULL::jsonb, '', 0),
    ('injection', 93, 'product_text', 'Produk dan batch', 'text', NULL::jsonb, '', 0),
    ('infusion', 93, 'product_text', 'Produk dan batch', 'text', NULL::jsonb, '', 0)
  ) x(category, n, key, label, kind, options, unit, decimals) WHERE x.category IN (coalesce(p_category, '*'), '*') ORDER BY x.n
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.note_field_list(text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.note_needs_product(p_category text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT coalesce(p_category IN ('toxin','filler','threads','injection','infusion'), false) $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.note_needs_product(text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.note_details_clean(p_category text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k text;
  v text;
  f record;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: details' USING ERRCODE = '22023';
  END IF;
  FOR k, v IN SELECT * FROM jsonb_each_text(p) LOOP
    SELECT * INTO f FROM public.note_field_list(p_category) x WHERE x.key = k;
    IF NOT FOUND OR jsonb_typeof(p -> k) <> 'string'
       OR f.kind = 'choice' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(f.options) c WHERE c ->> 0 = v)
       OR f.kind = 'text' AND (v <> btrim(v) OR length(v) NOT BETWEEN 2 AND 200)
       OR f.kind = 'number' AND (v !~ '^(0|[1-9][0-9]{0,4})(\.[0-9]?[1-9])?$' OR v::numeric <= 0 OR scale(v::numeric) > f.decimals) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: details' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF (p ->> 'no_product' IS NOT DISTINCT FROM 'stock_missing') <> (p ? 'product_text') THEN -- a recall must be able to find what was injected
    RAISE EXCEPTION 'ERR_INVALID_INPUT: product_text' USING ERRCODE = '22023';
  END IF;
  RETURN CASE WHEN p = '{}'::jsonb THEN NULL ELSE p || jsonb_strip_nulls(jsonb_build_object('category', p_category)) END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.note_details_clean(text, jsonb) FROM PUBLIC;--> statement-breakpoint
-- "Ekstraksi: sebagian. Reaksi kulit: kemerahan ringan." for the record, the copy and the export
CREATE FUNCTION public.note_details_text(p jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT string_agg(f.label || ': ' || CASE f.kind WHEN 'choice' THEN (SELECT c ->> 1 FROM jsonb_array_elements(f.options) c WHERE c ->> 0 = p ->> f.key)
           WHEN 'number' THEN replace(p ->> f.key, '.', ',') || ' ' || f.unit ELSE p ->> f.key END || '.', ' ' ORDER BY f.n)
    FROM public.note_field_list(p ->> 'category') f WHERE p ? f.key
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.note_details_text(jsonb) FROM PUBLIC;--> statement-breakpoint

CREATE TABLE public.treatment_observations (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  visit_id uuid NOT NULL,
  execution_id uuid NOT NULL,
  kind text NOT NULL,
  systolic integer,
  diastolic integer,
  pulse integer,
  drip integer,
  complaint text,
  corrects uuid,
  recorded_by uuid NOT NULL,
  recorded_as text NOT NULL,
  recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT treatment_observations_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT treatment_observations_corrects_key UNIQUE (tenant_id, corrects),
  CONSTRAINT treatment_observations_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT treatment_observations_execution_fk FOREIGN KEY (tenant_id, branch_id, visit_id, execution_id) REFERENCES public.treatment_executions(tenant_id, branch_id, visit_id, id) ON DELETE restrict,
  CONSTRAINT treatment_observations_corrects_fk FOREIGN KEY (tenant_id, corrects) REFERENCES public.treatment_observations(tenant_id, id) ON DELETE restrict,
  CONSTRAINT treatment_observations_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT treatment_observations_check CHECK (kind IN ('start','reading','end') AND recorded_as IN ('doctor','nurse','therapist')
    AND (systolic IS NULL) = (diastolic IS NULL) AND (systolic IS NULL OR systolic BETWEEN 40 AND 300 AND diastolic BETWEEN 20 AND 200 AND systolic > diastolic)
    AND (pulse IS NULL OR pulse BETWEEN 20 AND 250) AND (drip IS NULL OR drip BETWEEN 1 AND 500) AND (complaint IS NULL OR length(btrim(complaint)) BETWEEN 2 AND 300)
    AND (kind <> 'reading' OR num_nonnulls(systolic, pulse, drip, complaint) >= 1))
);--> statement-breakpoint
CREATE INDEX treatment_observations_execution_idx ON public.treatment_observations USING btree (tenant_id, execution_id, recorded_at);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.treatment_observations', 'tenant-shared', 'treatment', '{}', 'treatment_observation_record (src/modules/treatment)', 'as the treatment');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.treatment_observations', 'never');--> statement-breakpoint
ALTER TABLE public.treatment_observations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER treatment_observations_guard BEFORE INSERT OR UPDATE OR DELETE ON public.treatment_observations FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.treatment_observations ENABLE ALWAYS TRIGGER treatment_observations_guard;--> statement-breakpoint
CREATE TRIGGER treatment_observations_no_truncate BEFORE TRUNCATE ON public.treatment_observations FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.treatment_observations ENABLE ALWAYS TRIGGER treatment_observations_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.treatment_observations_json(p_tenant uuid, p_execution uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', x.id, 'kind', x.kind, 'at', coalesce(first.recorded_at, x.recorded_at), 'systolic', x.systolic, 'diastolic', x.diastolic, 'pulse', x.pulse, 'drip', x.drip,
           'complaint', x.complaint, 'by', s.display_name, 'corrected', CASE WHEN x.corrects IS NOT NULL THEN true END)) ORDER BY coalesce(first.recorded_at, x.recorded_at), x.id)
    FROM public.treatment_observations x JOIN public.staff s ON s.tenant_id = x.tenant_id AND s.id = x.recorded_by
    -- a corrected row keeps the time of the first one
    LEFT JOIN LATERAL (WITH RECURSIVE c AS (SELECT o.corrects, o.recorded_at FROM public.treatment_observations o WHERE o.tenant_id = x.tenant_id AND o.id = x.corrects
        UNION ALL SELECT o.corrects, o.recorded_at FROM c JOIN public.treatment_observations o ON o.tenant_id = x.tenant_id AND o.id = c.corrects) SELECT c.recorded_at FROM c WHERE c.corrects IS NULL) first ON true
   WHERE x.tenant_id = p_tenant AND x.execution_id = p_execution AND NOT EXISTS (SELECT 1 FROM public.treatment_observations n WHERE n.tenant_id = x.tenant_id AND n.corrects = x.id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_observations_json(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- Pantauan: Mulai Infus, a reading, Selesai Infus. Doctor, nurse or therapist at the branch, while the treatment runs or within 24 hours, until the note is signed.
CREATE FUNCTION public.treatment_observation_record(p_execution uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  v_kind text := p ->> 'kind';
  v_old public.treatment_observations;
  v_id uuid;
  k text;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'kind' - 'systolic' - 'diastolic' - 'pulse' - 'drip' - 'complaint' - 'corrects' <> '{}'::jsonb OR v_kind IS NULL OR v_kind NOT IN ('start','reading','end') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: observation' USING ERRCODE = '22023';
  END IF;
  FOREACH k IN ARRAY ARRAY['systolic','diastolic','pulse','drip'] LOOP
    IF p ? k AND (jsonb_typeof(p -> k) <> 'number' OR p ->> k !~ '^[0-9]{1,3}$') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: observation' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.signed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: observation_signed' USING ERRCODE = '55000';
  ELSIF e.finished_at < clock_timestamp() - interval '24 hours' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: observation_late' USING ERRCODE = '55000';
  END IF;
  IF nullif(p ->> 'corrects', '') IS NOT NULL THEN
    SELECT * INTO v_old FROM public.treatment_observations x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id AND x.id::text = p ->> 'corrects';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: observation not found' USING ERRCODE = 'P0002';
    ELSIF v_old.kind <> v_kind THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: observation' USING ERRCODE = '22023';
    ELSIF EXISTS (SELECT 1 FROM public.treatment_observations x WHERE x.tenant_id = e.tenant_id AND x.corrects = v_old.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: observation_corrected' USING ERRCODE = '55000';
    END IF;
  ELSIF v_kind = 'start' AND EXISTS (SELECT 1 FROM public.treatment_observations x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id AND x.kind = 'start') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: infusion_started' USING ERRCODE = '55000';
  ELSIF v_kind = 'end' AND NOT EXISTS (SELECT 1 FROM public.treatment_observations x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id AND x.kind = 'start') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: infusion_not_started' USING ERRCODE = '55000';
  ELSIF v_kind = 'end' AND EXISTS (SELECT 1 FROM public.treatment_observations x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id AND x.kind = 'end') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: infusion_ended' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.treatment_observations (tenant_id, branch_id, visit_id, execution_id, kind, systolic, diastolic, pulse, drip, complaint, corrects, recorded_by, recorded_as)
    VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, v_kind, (p ->> 'systolic')::integer, (p ->> 'diastolic')::integer, (p ->> 'pulse')::integer, (p ->> 'drip')::integer,
            public.safety_text(p, 'complaint', 2, 300, false), v_old.id, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: observation' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('sign', 'treatment_execution', e.id, 'success', 'treatment_observation_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_observation_record(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_observation_record(uuid, jsonb) TO clinic_app;--> statement-breakpoint

INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('room_needs_doctor', 'Dokter diminta ke ruang tindakan', '{doctor}', '{visit}', false);--> statement-breakpoint
-- After a heavy reaction: 'doctor' tells the supervising doctor (else the doctors of the branch), 'call' puts the patient in Telepon Pasien for tomorrow. Returns the day of the call.
CREATE FUNCTION public.treatment_reaction_follow(p_execution uuid, p_what text) RETURNS date
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  v_day date;
BEGIN
  IF p_what = 'doctor' THEN
    IF a.role = 'doctor' THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: a doctor is here' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
    VALUES (e.tenant_id, 'room_needs_doctor', CASE WHEN e.supervisor_staff_id IS NULL THEN 'doctor' END, e.supervisor_staff_id, e.branch_id, 'visit', e.visit_id, a.staff_id);
  ELSIF p_what = 'call' THEN
    IF e.state <> 'finished' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_finished' USING ERRCODE = '55000';
    END IF;
    v_day := public.safety_today(e.tenant_id, e.branch_id) + 1;
    INSERT INTO public.followup_calls (tenant_id, branch_id, visit_id, first_due_on, due_on, watched) VALUES (e.tenant_id, e.branch_id, e.visit_id, v_day, v_day, true)
    ON CONFLICT (tenant_id, visit_id, first_due_on) DO UPDATE SET watched = true WHERE NOT followup_calls.watched AND followup_calls.closed_at IS NULL;
  ELSE
    RAISE EXCEPTION 'ERR_INVALID_INPUT: what' USING ERRCODE = '22023';
  END IF;
  PERFORM public.audit_append('settings_change', 'treatment_execution', e.id, 'success', 'treatment_reaction_' || p_what);
  RETURN v_day;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_reaction_follow(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_reaction_follow(uuid, text) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.treatment_notes_json(p_tenant uuid, p_execution uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('version', n.version, 'kind', n.kind, 'body', n.body, 'details', n.details, 'details_text', public.note_details_text(n.details), 'reason', n.reason, 'written_by', w.display_name, 'written_at', n.written_at,
           'signed_by', s.display_name, 'signed_as', n.signed_as, 'signed_at', n.signed_at) ORDER BY n.version), '[]'::jsonb)
    FROM public.treatment_notes n JOIN public.staff w ON w.tenant_id = n.tenant_id AND w.id = n.written_by LEFT JOIN public.staff s ON s.tenant_id = n.tenant_id AND s.id = n.signed_by
   WHERE n.tenant_id = p_tenant AND n.execution_id = p_execution
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_record_json(e public.treatment_executions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('execution_id', e.id, 'visit_id', e.visit_id, 'plan_item_id', e.plan_item_id, 'name', cv.name, 'started_at', e.started_at, 'finished_at', e.finished_at,
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = e.tenant_id AND b.id = e.branch_id), 'outcome', e.outcome, 'stop_reason', e.stop_reason,
    'room', (SELECT r.name FROM public.rooms r WHERE r.tenant_id = e.tenant_id AND r.id = e.room_id),
    'performer', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = public.treatment_performer_of(e.tenant_id, e.id)),
    'assistant', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = public.treatment_assistant_of(e.tenant_id, e.id)),
    'supervisor', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.supervisor_staff_id),
    'materials', coalesce((SELECT jsonb_agg(jsonb_build_object('name', lb.name, 'unit', si.unit, 'amount', g.consumed, 'batch_no', b.batch_no, 'expiry', g.expiry) ORDER BY lb.name, g.expiry, b.batch_no, g.batch_id)
        FROM public.treatment_requests(e) q CROSS JOIN LATERAL public.material_batch_ledger(q.tenant_id, q.id) g
        JOIN public.stock_batches b ON b.tenant_id = q.tenant_id AND b.id = g.batch_id JOIN public.stock_items si ON si.tenant_id = b.tenant_id AND si.id = b.item_id
        CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb WHERE g.consumed > 0), '[]'::jsonb)
      -- 0281: bulk material is written down as an estimate and has no batch
      || coalesce((SELECT jsonb_agg(jsonb_build_object('name', lb.name, 'unit', si.unit, 'amount', ml.quantity, 'batch_no', NULL, 'expiry', NULL, 'estimated', true) ORDER BY lb.name, ml.id)
        FROM public.treatment_requests(e) q JOIN public.material_consumption_lines ml ON ml.tenant_id = q.tenant_id AND ml.request_id = q.id AND ml.estimated AND ml.quantity > 0
        JOIN public.stock_items si ON si.tenant_id = ml.tenant_id AND si.id = ml.item_id
        CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb), '[]'::jsonb),
    'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('device', d.label, 'area', l.area, 'settings', l.settings) ORDER BY l.recorded_at, l.id)
        FROM public.treatment_device_lines l JOIN public.branch_devices d ON d.tenant_id = l.tenant_id AND d.id = l.device_id
       WHERE l.tenant_id = e.tenant_id AND l.execution_id = e.id AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)), '[]'::jsonb))
    || coalesce((SELECT jsonb_build_object('performer_change', jsonb_build_object('from', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.from_staff_id), 'reason', c.reason,
                          'signed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.signed_by), 'signed_as', c.signed_as, 'signed_at', c.signed_at))
                   FROM public.treatment_performer_corrections c WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id ORDER BY c.seq DESC LIMIT 1), '{}'::jsonb) -- 0255
    || coalesce((SELECT jsonb_build_object('assistant_change', jsonb_build_object('from', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.from_staff_id), 'reason', c.reason,
                          'signed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.signed_by), 'signed_as', c.signed_as, 'signed_at', c.signed_at))
                   FROM public.treatment_assistant_corrections c WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id ORDER BY c.seq DESC LIMIT 1), '{}'::jsonb)
    || jsonb_strip_nulls(jsonb_build_object('category', cv.category, 'observations', public.treatment_observations_json(e.tenant_id, e.id)))
    || coalesce((SELECT jsonb_build_object('points', x) FROM public.treatment_points_json(e.tenant_id, e.id) x WHERE x IS NOT NULL), '{}'::jsonb) -- the points done
    FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
   WHERE t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_note_write(p_execution uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  o public.treatment_notes;
  v_body text;
  v_reason text;
  v_kind text;
  v_sign boolean;
  v_last integer;
  v_content jsonb;
  v_id uuid;
  v_seen timestamptz;
  v_category text;
  v_details jsonb;
  v_before jsonb;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'body' - 'sign' - 'kind' - 'version' - 'reason' - 'seen' - 'points' - 'details' <> '{}'::jsonb OR jsonb_typeof(p -> 'sign') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_seen := (p ->> 'seen')::timestamptz;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END;
  v_sign := (p ->> 'sign')::boolean;
  v_body := public.safety_text(p, 'body', 3, 4000, true);
  IF e.state <> 'finished' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_finished' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO o FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.version = 1;
  SELECT coalesce(max(n.version), 0) INTO v_last FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.signed_at IS NOT NULL;
  -- 0492: the fields of this kind of treatment; a screen that knows no fields leaves them as they stand
  SELECT cv.category INTO v_category FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id WHERE t.tenant_id = e.tenant_id AND t.id = e.plan_item_id;
  SELECT n.details INTO v_before FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.kind <> 'addendum' ORDER BY n.version DESC LIMIT 1;
  IF p ->> 'kind' IS NOT DISTINCT FROM 'addendum' THEN
    IF p ? 'details' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: details' USING ERRCODE = '22023';
    END IF;
  ELSE
    v_details := CASE WHEN p ? 'details' THEN public.note_details_clean(v_category, p -> 'details') ELSE v_before END;
  END IF;
  IF NOT v_sign THEN
    IF a.staff_id IS DISTINCT FROM public.treatment_performer_of(e.tenant_id, e.id) AND a.staff_id IS DISTINCT FROM e.assisting_staff_id AND a.staff_id IS DISTINCT FROM e.finished_by THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: not_your_treatment' USING ERRCODE = '42501';
    ELSIF v_last > 0 THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: note_signed' USING ERRCODE = '55000';
    ELSIF o.id IS NOT NULL AND o.written_at IS DISTINCT FROM v_seen THEN -- 0242: someone else wrote since this screen was opened
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: note_changed' USING ERRCODE = '55000';
    END IF;
    IF o.id IS NULL THEN
      INSERT INTO public.treatment_notes (tenant_id, branch_id, visit_id, execution_id, version, kind, body, details, written_by, written_as)
      VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, 1, 'original', v_body, v_details, a.staff_id, a.role) RETURNING id INTO v_id;
    ELSE
      UPDATE public.treatment_notes SET body = v_body, details = v_details, written_by = a.staff_id, written_as = a.role, written_at = clock_timestamp() WHERE tenant_id = o.tenant_id AND id = o.id RETURNING id INTO v_id;
    END IF;
    PERFORM public.audit_append('settings_change', 'treatment_note', v_id, 'success', 'treatment_note_kept');
    RETURN jsonb_build_object('id', v_id, 'version', 1, 'signed', false);
  END IF;
  IF a.staff_id IS DISTINCT FROM public.treatment_performer_of(e.tenant_id, e.id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: performer_only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                   JOIN public.auth_user u ON u.id = m.account_id AND u.two_factor_enabled WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: second_factor_required' USING ERRCODE = '42501';
  END IF;
  -- the points are part of what is signed: the signer signs the version the screen showed
  IF p ? 'points' AND coalesce(p ->> 'points', '') !~ '^[0-9]{1,6}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  IF coalesce((SELECT max(x.version) FROM public.treatment_points x WHERE x.tenant_id = e.tenant_id AND x.execution_id = e.id), 0) <> coalesce((p ->> 'points')::integer, 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: points_changed' USING ERRCODE = '55000';
  END IF;
  v_kind := coalesce(p ->> 'kind', 'original');
  IF v_kind NOT IN ('original','correction','addendum') OR (v_kind = 'original') <> (v_last = 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN v_last > 0 THEN 'note_signed' ELSE 'not_signed' END USING ERRCODE = '55000';
  END IF;
  IF v_last = 0 AND o.id IS NOT NULL AND o.written_at IS DISTINCT FROM v_seen THEN -- 0242
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: note_changed' USING ERRCODE = '55000';
  END IF;
  IF v_last > 0 THEN
    v_reason := public.safety_text(p, 'reason', 3, 500, true);
    IF (p ->> 'version') IS DISTINCT FROM v_last::text THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: stale_version' USING ERRCODE = '55000';
    ELSIF v_kind = 'correction' AND NOT public.treatment_note_open(e.tenant_id, e.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_window_closed' USING ERRCODE = '55000';
    ELSIF v_kind = 'correction' AND v_body = (SELECT n.body FROM public.treatment_notes n WHERE n.tenant_id = e.tenant_id AND n.execution_id = e.id AND n.kind <> 'addendum' ORDER BY n.version DESC LIMIT 1) AND v_details IS NOT DISTINCT FROM v_before THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: no_change' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- what was signed: the treatment as it stands now, with the note
  v_content := public.treatment_record_json(e) || jsonb_strip_nulls(jsonb_build_object('details', v_details, 'details_text', public.note_details_text(v_details), 'note', v_body, 'kind', v_kind, 'reason', v_reason));
  -- an injection without its product could never be found by a recall; a medical stop or a stop by the clinic is never held
  IF v_kind <> 'addendum' AND e.outcome IN ('completed','patient_stop') AND public.note_needs_product(v_category) AND v_details ->> 'no_product' IS NULL AND jsonb_array_length(v_content -> 'materials') = 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: product_missing' USING ERRCODE = '55000';
  END IF;
  IF o.id IS NOT NULL AND v_last = 0 THEN
    UPDATE public.treatment_notes SET body = v_body, details = v_details, signed_by = a.staff_id, signed_as = a.role, signed_at = clock_timestamp(), content = v_content, content_hash = public.record_hash(v_content)
     WHERE tenant_id = o.tenant_id AND id = o.id RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.treatment_notes (tenant_id, branch_id, visit_id, execution_id, version, kind, body, details, reason, written_by, written_as, signed_by, signed_as, signed_at, content, content_hash)
    VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, v_last + 1, v_kind, v_body, v_details, v_reason, a.staff_id, a.role, a.staff_id, a.role, clock_timestamp(), v_content, public.record_hash(v_content)) RETURNING id INTO v_id;
  END IF;
  PERFORM public.audit_append('sign', 'treatment_note', v_id, 'success', 'treatment_note_' || CASE v_kind WHEN 'original' THEN 'signed' WHEN 'correction' THEN 'corrected' ELSE 'added' END);
  RETURN jsonb_build_object('id', v_id, 'version', greatest(v_last + 1, 1), 'signed', true);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.treatment_room_notes(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  v_today date;
  v_people uuid[];
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := public.safety_today(v.tenant_id, v.branch_id);
  v_people := public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id));
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'device_lines_viewed');
  RETURN jsonb_build_object('rescue', public.filler_rescue_json(v.tenant_id, v.branch_id),
    -- C5, C6: what the patient said about pregnancy, breast feeding and isotretinoin, only where the branch confirmed the advice that is shown with it
    'advice', CASE WHEN EXISTS (SELECT 1 FROM public.clinical_values_adopted x WHERE x.tenant_id = v.tenant_id AND x.branch_id = v.branch_id) THEN jsonb_build_object(
      'pregnancy', coalesce((SELECT jsonb_agg(coalesce((public.intake_decision_latest(f.tenant_id, f.id)).corrected_value, f.value) ORDER BY f.id) FROM public.intakes i
          JOIN public.intake_facts f ON f.tenant_id = i.tenant_id AND (f.intake_id = i.id OR f.id = ANY (i.reviewed_prior)) AND f.kind = 'pregnancy' WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'sent'), '[]'::jsonb),
      'answers', coalesce((SELECT jsonb_strip_nulls(jsonb_build_object('pregnancy', x.safety_answers -> 'pregnancy', 'isotretinoin', x.safety_answers -> 'isotretinoin')) FROM public.examinations x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id), '{}'::jsonb)) END,
    'hold', coalesce(public.delegation_hold_from(v.tenant_id, v.branch_id) <= v_today, false),
    'away', coalesce((SELECT jsonb_agg(s.display_name ORDER BY s.display_name) FROM public.staff s WHERE s.tenant_id = v.tenant_id AND public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'doctor')
        AND public.staff_on_leave(v.tenant_id, s.id, v.branch_id, v_today)), '[]'::jsonb),
    'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'overdue', EXISTS (SELECT 1 FROM public.device_schedules c WHERE c.tenant_id = d.tenant_id AND c.device_id = d.id AND c.active AND c.next_due_on < v_today),
        'type', d.device_type, 'down', public.device_is_down(d.tenant_id, d.id), 'due', (SELECT jsonb_agg(jsonb_build_object('kind', c.kind, 'on', c.next_due_on) ORDER BY c.next_due_on, c.kind) FROM public.device_schedules c WHERE c.tenant_id = d.tenant_id AND c.device_id = d.id AND c.active AND c.next_due_on < v_today)) ORDER BY d.label, d.id)
        FROM public.branch_devices d WHERE d.tenant_id = v.tenant_id AND d.branch_id = v.branch_id AND d.is_active AND d.device_type <> 'centrifuge'), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'category', cv.category,
        'uses_device', coalesce(cv.category IN ('laser_ablative','laser_non_ablative','microneedling'), false) OR EXISTS (SELECT 1 FROM public.service_resources r WHERE r.tenant_id = cv.tenant_id AND r.version_id = cv.id AND r.kind = 'device' AND r.code <> 'centrifuge'),
        'device_types', coalesce((SELECT jsonb_agg(DISTINCT r.code) FROM public.service_resources r WHERE r.tenant_id = cv.tenant_id AND r.version_id = cv.id AND r.kind = 'device'), '[]'::jsonb),
        'delegations', CASE WHEN cv.category IS NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'state', public.delegation_state(v.tenant_id, v.branch_id, s.id, cv.category, v_today)) ORDER BY s.display_name, s.id)
            FROM public.staff s WHERE s.tenant_id = v.tenant_id AND public.consent_mode(v.tenant_id, v.branch_id, s.id, t.catalog_version_id) = 'supervised'), '[]'::jsonb) END,
        'observations', (SELECT public.treatment_observations_json(e.tenant_id, e.id) FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id ORDER BY e.started_at DESC, e.id DESC LIMIT 1),
        'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'device_id', l.device_id, 'device', d.label, 'area', l.area, 'settings', l.settings, 'fields', l.fields, 'by', s.display_name, 'at', l.recorded_at) ORDER BY l.recorded_at, l.id)
            FROM public.treatment_device_lines l JOIN public.treatment_executions e ON e.tenant_id = l.tenant_id AND e.id = l.execution_id JOIN public.branch_devices d ON d.tenant_id = l.tenant_id AND d.id = l.device_id
            JOIN public.staff s ON s.tenant_id = l.tenant_id AND s.id = l.recorded_by
           WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)), '[]'::jsonb),
        'confirmed', (SELECT jsonb_build_object('by', s.display_name, 'at', f.confirmed_at, 'note', f.note) FROM public.treatment_confirmations f JOIN public.treatment_executions e ON e.tenant_id = f.tenant_id AND e.id = f.execution_id
            JOIN public.staff s ON s.tenant_id = f.tenant_id AND s.id = f.confirmed_by WHERE f.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id ORDER BY f.confirmed_at DESC LIMIT 1),
        -- every area of the last session with that device, in the order it was written: a session on two areas has two lines
        'previous', coalesce((SELECT jsonb_agg(q.j ORDER BY q.device_id, q.recorded_at, q.id) FROM (
            SELECT l.device_id, l.recorded_at, l.id, dense_rank() OVER (PARTITION BY l.device_id ORDER BY e.started_at DESC, e.id DESC) AS nth,
                   jsonb_build_object('id', l.id, 'device_id', l.device_id, 'area', l.area, 'settings', l.settings, 'fields', l.fields, 'at', e.started_at, 'outcome', e.outcome, 'stop_reason', e.stop_reason) AS j
              FROM public.treatment_device_lines l JOIN public.treatment_executions e ON e.tenant_id = l.tenant_id AND e.id = l.execution_id JOIN public.visits o ON o.tenant_id = e.tenant_id AND o.id = e.visit_id
              JOIN public.plan_items ot ON ot.tenant_id = e.tenant_id AND ot.id = e.plan_item_id JOIN public.catalog_versions ov ON ov.tenant_id = ot.tenant_id AND ov.id = ot.catalog_version_id
             WHERE l.tenant_id = v.tenant_id AND o.id <> v.id AND o.checked_in_at < v.checked_in_at AND o.patient_id = ANY (v_people) AND ov.item_id = cv.item_id AND l.branch_id = v.branch_id
               AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)) q WHERE q.nth = 1), '[]'::jsonb)))
      FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
     WHERE t.tenant_id = v.tenant_id AND (t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY (v_people)
           OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.export_snapshot_read(p_export uuid, p_gen integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_tenant uuid := public.app_tenant_id();
  x public.tenant_exports;
  v_state text;
  v_legal text;
BEGIN
  IF v_tenant IS NULL OR public.app_staff_id() IS NOT NULL OR public.app_acting_role() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: export_snapshot_read requires staffless roleless tenant context' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO x FROM public.tenant_exports e WHERE e.tenant_id = v_tenant AND e.id = p_export;
  IF NOT FOUND OR x.state <> 'running' OR x.generation <> p_gen OR x.lease_until IS NULL OR x.lease_until <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: lease_lost' USING ERRCODE = '55000';
  END IF;
  SELECT r.lifecycle_state INTO v_state FROM public.tenants_registry r WHERE r.id = v_tenant;
  IF v_state IS NULL OR v_state NOT IN ('live','suspended','exit') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tenant_%', coalesce(v_state, 'unknown') USING ERRCODE = '55000';
  END IF;
  SELECT t.legal_name INTO v_legal FROM public.tenants t WHERE t.id = v_tenant;

  RETURN jsonb_build_object(
    'tenant', jsonb_build_object('id', v_tenant, 'legal_name', coalesce(v_legal, '')),
    'tenant_keys', coalesce((
      SELECT jsonb_agg(jsonb_build_object('version', k.version, 'wrapped', k.wrapped) ORDER BY k.version ASC)
        FROM public.tenant_data_keys k WHERE k.tenant_id = v_tenant
    ), '[]'::jsonb),
    'patients', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'mrn', p.mrn, 'full_name', p.full_name, 'birth_date', p.birth_date, 'sex', p.sex,
        'identity_type', p.identity_type, 'identity_enc', p.identity_enc, 'religion', p.religion,
        'occupation', p.occupation, 'education', p.education, 'marital_status', p.marital_status,
        'address', p.address, 'ihs_patient_id', p.ihs_patient_id, 'registered_branch_id', p.registered_branch_id,
        'created_at', p.created_at,
        'phone', (SELECT cp.value FROM public.contact_points cp WHERE cp.tenant_id = p.tenant_id AND cp.patient_id = p.id AND cp.is_primary LIMIT 1)
      ) ORDER BY p.id ASC)
      FROM public.patients p WHERE p.tenant_id = v_tenant
    ), '[]'::jsonb),
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', v.id, 'branch_id', v.branch_id, 'branch_name', b.name, 'patient_id', v.patient_id,
        'kind', v.kind, 'checked_in_at', v.checked_in_at, 'closed_at', v.closed_at, 'purpose', v.purpose -- 0280
      ) ORDER BY v.checked_in_at ASC, v.id ASC)
      FROM public.visits v JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
      WHERE v.tenant_id = v_tenant
    ), '[]'::jsonb),
    'record_versions', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', rv.id, 'branch_id', rv.branch_id, 'branch_name', b.name, 'examination_id', rv.examination_id,
        'visit_id', e.visit_id, 'patient_id', e.patient_id, 'version', rv.version, 'kind', rv.kind,
        'author_name', st.display_name, 'signed_at', e.signed_at, 'created_at', rv.created_at, 'content', rv.content
      ) ORDER BY rv.created_at ASC, rv.id ASC)
      FROM public.record_versions rv
      JOIN public.examinations e ON e.tenant_id = rv.tenant_id AND e.id = rv.examination_id
      JOIN public.branches b ON b.tenant_id = rv.tenant_id AND b.id = rv.branch_id
      JOIN public.staff st ON st.tenant_id = rv.tenant_id AND st.id = rv.created_by
      WHERE rv.tenant_id = v_tenant
    ), '[]'::jsonb),
    -- HYG-AUDIT-55 (0169): the signed addenda, the only late clinical entry (Pasal 30(6)); exported with the records.
    'record_addenda', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ad.id, 'branch_id', ad.branch_id, 'branch_name', b.name, 'examination_id', ad.examination_id,
        'visit_id', e.visit_id, 'patient_id', e.patient_id, 'seq', ad.seq, 'base_version_id', ad.base_version_id,
        'body', ad.body, 'reason', ad.reason, 'content_hash', ad.content_hash, 'author_name', st.display_name,
        'created_as', ad.created_as, 'created_at', ad.created_at
      ) ORDER BY ad.created_at ASC, ad.id ASC)
      FROM public.record_addenda ad
      JOIN public.examinations e ON e.tenant_id = ad.tenant_id AND e.id = ad.examination_id
      JOIN public.branches b ON b.tenant_id = ad.tenant_id AND b.id = ad.branch_id
      JOIN public.staff st ON st.tenant_id = ad.tenant_id AND st.id = ad.created_by
      WHERE ad.tenant_id = v_tenant
    ), '[]'::jsonb),
    -- 0242: every finished treatment with the signed notes of the person who gave the care; exported with the records.
    'treatments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'execution_id', te.id, 'branch_id', te.branch_id, 'patient_id', tv.patient_id, 'visit_id', te.visit_id, 'treatment', cv.name, 'outcome', te.outcome,
        'started_at', te.started_at, 'finished_at', te.finished_at,
        'performer', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = te.tenant_id AND st.id = public.treatment_performer_of(te.tenant_id, te.id)),
        'note_version', tn.version, 'note_kind', tn.kind, 'note', tn.body, 'note_fields', public.note_details_text(tn.details), 'observations', public.treatment_observations_json(te.tenant_id, te.id), 'reason', tn.reason, 'signed_as', tn.signed_as, 'signed_at', tn.signed_at, 'content_hash', tn.content_hash,
        'signed_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = tn.tenant_id AND st.id = tn.signed_by)
      ) ORDER BY te.finished_at ASC, te.id ASC, tn.version ASC)
      FROM public.treatment_executions te
      JOIN public.visits tv ON tv.tenant_id = te.tenant_id AND tv.id = te.visit_id
      JOIN public.plan_items ti ON ti.tenant_id = te.tenant_id AND ti.id = te.plan_item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = ti.tenant_id AND cv.id = ti.catalog_version_id
      LEFT JOIN public.treatment_notes tn ON tn.tenant_id = te.tenant_id AND tn.execution_id = te.id AND tn.signed_at IS NOT NULL
      WHERE te.tenant_id = v_tenant AND te.state = 'finished'
    ), '[]'::jsonb),
    -- 0424: every version of the points and doses really given; a signed correction has its own reason and seal.
    'treatment_points', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'execution_id', tp.execution_id, 'branch_id', tp.branch_id, 'patient_id', pv.patient_id, 'visit_id', tp.visit_id, 'version', tp.version, 'points', tp.points,
        'saved_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = tp.tenant_id AND st.id = tp.saved_by), 'saved_as', tp.saved_as, 'saved_at', tp.saved_at,
        'reason', tp.reason, 'signed_at', tp.signed_at, 'content_hash', tp.content_hash
      ) ORDER BY tp.execution_id ASC, tp.version ASC)
      FROM public.treatment_points tp
      JOIN public.visits pv ON pv.tenant_id = tp.tenant_id AND pv.id = tp.visit_id
      WHERE tp.tenant_id = v_tenant
    ), '[]'::jsonb),
    -- 0280: what each finished treatment used, as recorded: one row per material and batch. Bulk material is an estimate and has no batch.
    'treatment_materials', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'execution_id', te.id, 'branch_id', te.branch_id, 'patient_id', tv.patient_id, 'visit_id', te.visit_id, 'material', it.name, 'unit', it.unit,
        'amount', ml.quantity, 'batch_no', sb.batch_no, 'expiry', sb.expiry, 'estimated', ml.estimated
      ) ORDER BY te.finished_at ASC, te.id ASC, it.name ASC, sb.expiry ASC, ml.id ASC)
      FROM public.treatment_executions te
      JOIN public.visits tv ON tv.tenant_id = te.tenant_id AND tv.id = te.visit_id
      -- the rule of treatment_requests (0081), joined once for the whole clinic
      JOIN public.material_requests mr ON mr.tenant_id = te.tenant_id AND mr.branch_id = te.branch_id AND mr.visit_id = te.visit_id AND mr.state <> 'cancelled'
       AND (mr.id = te.material_request_id OR mr.plan_item_id = te.plan_item_id)
       AND NOT EXISTS (SELECT 1 FROM public.treatment_executions o WHERE o.tenant_id = mr.tenant_id AND o.material_request_id = mr.id AND o.id <> te.id)
      JOIN public.material_consumption_lines ml ON ml.tenant_id = mr.tenant_id AND ml.request_id = mr.id AND ml.quantity > 0
      JOIN (SELECT si.id, si.unit, lb.name FROM public.stock_items si CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
             WHERE si.tenant_id = v_tenant) it ON it.id = ml.item_id
      LEFT JOIN public.stock_batches sb ON sb.tenant_id = ml.tenant_id AND sb.id = ml.batch_id
      WHERE te.tenant_id = v_tenant AND te.state = 'finished'
    ), '[]'::jsonb),
    'media', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id, 'patient_id', m.patient_id, 'content_type', m.content_type, 'sha256', m.sha256,
        'content_b64', encode(bl.content, 'base64')
      ) ORDER BY m.created_at ASC, m.id ASC)
      FROM public.clinical_media m
      JOIN public.clinical_media_blobs bl ON bl.tenant_id = m.tenant_id AND bl.sha256 = m.sha256
      WHERE m.tenant_id = v_tenant AND m.removed_at IS NULL
    ), '[]'::jsonb),
    'invoices', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'branch_id', i.branch_id, 'patient_id', i.patient_id, 'visit_id', i.visit_id,
        'number', i.number, 'state', i.state, 'issued_at', i.issued_at, 'created_at', i.created_at
      ) ORDER BY i.created_at ASC, i.id ASC)
      FROM public.invoices i WHERE i.tenant_id = v_tenant
    ), '[]'::jsonb),
    'invoice_lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', l.id, 'invoice_id', l.invoice_id, 'item_id', l.item_id, 'quantity', l.quantity,
        'unit_price', l.unit_price, 'discount', l.discount, 'line_total', l.line_total,
        'tax_category', l.tax_category, 'vat_base', l.vat_base, 'vat_amount', l.vat_amount, 'created_at', l.created_at
      ) ORDER BY l.created_at ASC, l.id ASC)
      FROM public.invoice_lines l WHERE l.tenant_id = v_tenant
    ), '[]'::jsonb),
    'payments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', y.id, 'branch_id', y.branch_id, 'invoice_id', y.invoice_id, 'patient_id', y.patient_id,
        'method', y.method, 'amount', y.amount, 'is_simulated', y.is_simulated, 'received_at', y.received_at
      ) ORDER BY y.received_at ASC, y.id ASC)
      FROM public.payments_now y WHERE y.tenant_id = v_tenant
    ), '[]'::jsonb),
    'packages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pk.id, 'sold_branch_id', pk.sold_branch_id, 'patient_id', pk.patient_id, 'invoice_id', pk.invoice_id,
        'item_id', pk.item_id, 'price', pk.price, 'state', pk.state, 'validity_end', pk.validity_end, 'created_at', pk.created_at
      ) ORDER BY pk.created_at ASC, pk.id ASC)
      FROM public.packages pk WHERE pk.tenant_id = v_tenant
    ), '[]'::jsonb),
    'balance_entries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', be.id, 'account_id', be.account_id, 'patient_id', ba.patient_id, 'branch_id', be.branch_id,
        'kind', be.kind, 'amount', be.amount, 'balance_after', be.balance_after, 'created_at', be.created_at
      ) ORDER BY be.seq ASC, be.id ASC)
      FROM public.balance_entries be
      JOIN public.balance_accounts ba ON ba.tenant_id = be.tenant_id AND ba.id = be.account_id
      WHERE be.tenant_id = v_tenant
    ), '[]'::jsonb),
    'receivables', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', rc.id, 'branch_id', rc.branch_id, 'patient_id', rc.patient_id, 'visit_id', rc.visit_id,
        'amount', rc.amount, 'collected_amount', rc.collected_amount, 'written_off_amount', rc.written_off_amount,
        'state', rc.state, 'created_at', rc.created_at
      ) ORDER BY rc.created_at ASC, rc.id ASC)
      FROM public.receivables rc WHERE rc.tenant_id = v_tenant
    ), '[]'::jsonb),
    'journal_entries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', je.id, 'kind', je.kind, 'event', je.event, 'source_kind', je.source_kind,
        'source_id', je.source_id, 'business_date', je.business_date, 'period', je.period, 'posted_at', je.posted_at
      ) ORDER BY je.posted_at ASC, je.id ASC)
      FROM public.journal_entries je WHERE je.tenant_id = v_tenant
    ), '[]'::jsonb),
    'journal_lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', jl.id, 'entry_id', jl.entry_id, 'account_id', jl.account_id, 'branch_id', jl.branch_id,
        'debit', jl.debit, 'credit', jl.credit
      ) ORDER BY jl.id ASC)
      FROM public.journal_lines jl WHERE jl.tenant_id = v_tenant
    ), '[]'::jsonb),
    'leads', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ld.id, 'branch_id', ld.branch_id, 'source', ld.source, 'patient_id', ld.patient_id,
        'contact_name_enc', ld.contact_name_enc, 'contact_phone', ld.contact_phone, 'stage', ld.stage, 'created_at', ld.created_at
      ) ORDER BY ld.created_at ASC, ld.id ASC)
      FROM public.leads ld WHERE ld.tenant_id = v_tenant
    ), '[]'::jsonb),
    'conversations', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', cv.id, 'branch_id', cv.branch_id, 'patient_id', cv.patient_id, 'contact_wa_id', cv.contact_wa_id,
        'contact_name_enc', cv.contact_name_enc, 'state', cv.state, 'last_inbound_at', cv.last_inbound_at, 'created_at', cv.created_at
      ) ORDER BY cv.created_at ASC, cv.id ASC)
      FROM public.conversations cv WHERE cv.tenant_id = v_tenant
    ), '[]'::jsonb),
    'messages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ms.id, 'conversation_id', ms.conversation_id, 'direction', ms.direction, 'kind', ms.kind,
        'body_enc', ms.body_enc, 'status', ms.status, 'created_at', ms.created_at
      ) ORDER BY ms.created_at ASC, ms.id ASC)
      FROM public.messages ms WHERE ms.tenant_id = v_tenant
    ), '[]'::jsonb)
  );
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.record_copy_data(p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
                                                 'notes', coalesce((SELECT jsonb_agg(jsonb_build_object('version', n.version, 'kind', n.kind, 'body', concat_ws(E'\n', n.body, public.note_details_text(n.details)), 'reason', n.reason, 'signed_at', n.signed_at,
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
$function$;
