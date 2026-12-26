-- PF-3 (PR-85, DATA-58): the import takes the history along. The patient sheet may carry the last visit, the number of visits, an allergy and a note; a sheet Riwayat
-- Perawatan and a sheet Janji are new; a package may hold several treatments. Read only as "Dari sistem lama".
--   * Tables: patient_old_records (one row per imported patient that brought any of it) and patient_old_treatments. They count while their batch is applied, so a batch
--     that is rolled back takes them along; nothing is deleted.
--   * An imported allergy is an intake fact of provenance 'imported': every warning (exam_cautions) shows it as not confirmed until the doctor decides, as any other.
--   * An appointment is booked by the rules of Buat Janji (booking_pick: opening hours, eligibility, shift, leave, room, device), named clashes in the dry run
--     (import_appointments_check books them in a sub-transaction that is always undone), linked to its DP. No message and no AppointmentBooked event.
--   * The digests of rows without the new parts are the ones of 0141, so a file as before and a batch that waits stay valid.
--   * K10 / K11: a patient who came with an import is a returning patient, as deposits (patient_is_new) and commission (commission_new_patient_staff) already say.
--   * followup_scan_tenant: an imported patient who vanished is called too, at most 20 new ones per branch and night, the last seen first.
-- Expand only: new tables, wider checks, functions replaced from their newest bodies. Rollback: restore those bodies; the rows of the new kinds stay unread.
-- Money, clinical, migration: REVIEW_REQUIRED.
ALTER TABLE public.import_rows DROP CONSTRAINT import_rows_entity_check;--> statement-breakpoint
ALTER TABLE public.import_rows ADD CONSTRAINT "import_rows_entity_check" CHECK ("import_rows"."entity" in ('patients','packages','balances','receivables','booking_dps','treatments','appointments'));--> statement-breakpoint
ALTER TABLE public.source_id_map DROP CONSTRAINT source_id_map_entity_check;--> statement-breakpoint
ALTER TABLE public.source_id_map ADD CONSTRAINT "source_id_map_entity_check" CHECK ("source_id_map"."entity" in ('patients','packages','balances','receivables','booking_dps','treatments','appointments'));--> statement-breakpoint
ALTER TABLE "intake_facts" DROP CONSTRAINT "intake_facts_kind_check";--> statement-breakpoint
ALTER TABLE "intake_facts" ADD CONSTRAINT "intake_facts_kind_check" CHECK ("intake_facts"."kind" in ('allergy','medication','pregnancy','condition','skincare','prior_treatment','note','change') and "intake_facts"."provenance" in ('patient_reported','bc_captured_unverified','staff_reported','imported'));--> statement-breakpoint
ALTER TABLE "intake_facts" DROP CONSTRAINT "intake_facts_source_check";--> statement-breakpoint
ALTER TABLE "intake_facts" ADD CONSTRAINT "intake_facts_source_check" CHECK (case when "intake_facts"."provenance" = 'staff_reported'
      then "intake_facts"."intake_id" is null and "intake_facts"."visit_id" is not null and "intake_facts"."kind" = 'allergy' and "intake_facts"."author_role" is not null and "intake_facts"."author_role" in ('doctor','nurse','therapist','pharmacist','bc','fo_cashier')
      when "intake_facts"."provenance" = 'imported'
      then "intake_facts"."intake_id" is null and "intake_facts"."visit_id" is null and "intake_facts"."kind" = 'allergy' and "intake_facts"."author_role" is null
      else "intake_facts"."intake_id" is not null and "intake_facts"."visit_id" is null and "intake_facts"."author_role" is null end);--> statement-breakpoint

CREATE TABLE public.patient_old_records (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	patient_id uuid NOT NULL,
	batch_id uuid NOT NULL,
	last_visit_on date,
	visit_count integer,
	note text,
	created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT patient_old_records_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT patient_old_records_patient_key UNIQUE (tenant_id, patient_id),
	CONSTRAINT patient_old_records_values_check CHECK (num_nonnulls(last_visit_on, visit_count, note) > 0 and (visit_count is null or visit_count between 0 and 9999) and (note is null or length(btrim(note)) between 1 and 500)),
	CONSTRAINT patient_old_records_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT patient_old_records_patient_fk FOREIGN KEY (tenant_id, patient_id) REFERENCES public.patients(tenant_id, id) ON DELETE restrict,
	CONSTRAINT patient_old_records_batch_fk FOREIGN KEY (tenant_id, batch_id) REFERENCES public.import_batches(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE TABLE public.patient_old_treatments (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	patient_id uuid NOT NULL,
	batch_id uuid NOT NULL,
	treated_on date NOT NULL,
	treatment text NOT NULL,
	performer text,
	created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT patient_old_treatments_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT patient_old_treatments_values_check CHECK (length(btrim(treatment)) between 2 and 160 and (performer is null or length(btrim(performer)) between 1 and 120)),
	CONSTRAINT patient_old_treatments_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT patient_old_treatments_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
	CONSTRAINT patient_old_treatments_patient_fk FOREIGN KEY (tenant_id, patient_id) REFERENCES public.patients(tenant_id, id) ON DELETE restrict,
	CONSTRAINT patient_old_treatments_batch_fk FOREIGN KEY (tenant_id, batch_id) REFERENCES public.import_batches(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX patient_old_treatments_patient_idx ON public.patient_old_treatments USING btree (tenant_id, patient_id, treated_on DESC);--> statement-breakpoint
-- No grant and no policy: only the functions below read and write them.
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.patient_old_records', 'tenant-shared', 'import', '{}', 'import_apply (src/modules/import)', 'none: one row per patient'),
  ('public.patient_old_treatments', 'tenant-shared', 'import', '{}', 'import_apply (src/modules/import)', 'branch of the old treatment');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.patient_old_records', 'never'), ('public.patient_old_treatments', 'never');--> statement-breakpoint
CREATE FUNCTION public.patient_old_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM public.import_batches b WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.batch_id AND b.state = 'applying') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'what the old system says comes with an applying import batch and never changes' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_old_guard() FROM PUBLIC;--> statement-breakpoint
ALTER TABLE public.patient_old_records ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER patient_old_records_guard BEFORE INSERT OR UPDATE OR DELETE ON public.patient_old_records FOR EACH ROW EXECUTE FUNCTION public.patient_old_guard();--> statement-breakpoint
ALTER TABLE public.patient_old_records ENABLE ALWAYS TRIGGER patient_old_records_guard;--> statement-breakpoint
CREATE TRIGGER patient_old_records_no_truncate BEFORE TRUNCATE ON public.patient_old_records FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.patient_old_records ENABLE ALWAYS TRIGGER patient_old_records_no_truncate;--> statement-breakpoint
ALTER TABLE public.patient_old_treatments ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER patient_old_treatments_guard BEFORE INSERT OR UPDATE OR DELETE ON public.patient_old_treatments FOR EACH ROW EXECUTE FUNCTION public.patient_old_guard();--> statement-breakpoint
ALTER TABLE public.patient_old_treatments ENABLE ALWAYS TRIGGER patient_old_treatments_guard;--> statement-breakpoint
CREATE TRIGGER patient_old_treatments_no_truncate BEFORE TRUNCATE ON public.patient_old_treatments FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.patient_old_treatments ENABLE ALWAYS TRIGGER patient_old_treatments_no_truncate;--> statement-breakpoint

-- The last day a patient (all records of a merge) came before the clinic moved here.
CREATE FUNCTION public.patient_old_last_visit(p_tenant uuid, p_ids uuid[]) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT greatest((SELECT max(r.last_visit_on) FROM public.patient_old_records r JOIN public.import_batches b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id AND b.state IN ('applying','applied') WHERE r.tenant_id = p_tenant AND r.patient_id = ANY (p_ids)),
                  (SELECT max(t.treated_on) FROM public.patient_old_treatments t JOIN public.import_batches b ON b.tenant_id = t.tenant_id AND b.id = t.batch_id AND b.state IN ('applying','applied') WHERE t.tenant_id = p_tenant AND t.patient_id = ANY (p_ids)))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_old_last_visit(uuid, uuid[]) FROM PUBLIC;--> statement-breakpoint

-- "Dari sistem lama" on the profile and at the examination. The front desk and the managers read when and how often; the note and the treatments belong to those who
-- treat, at a branch where the patient is registered, has been or is expected. NULL: nothing came along.
CREATE FUNCTION public.patient_old_system(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_ids uuid[];
  v_last date;
  v_care boolean;
  v_n integer;
  v_note text;
  v_rows jsonb;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','manager','fo_cashier','central_cs','bc','doctor','nurse','therapist','pharmacist','facility_head','records_officer') THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient AND NOT p.opening_reversed) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_ids := public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient));
  v_last := public.patient_old_last_visit(a.tenant_id, v_ids);
  SELECT sum(r.visit_count), string_agg(r.note, E'\n' ORDER BY r.created_at, r.id) INTO v_n, v_note
    FROM public.patient_old_records r JOIN public.import_batches b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id AND b.state = 'applied' WHERE r.tenant_id = a.tenant_id AND r.patient_id = ANY (v_ids);
  v_care := a.role IN ('bc','doctor','nurse','therapist','pharmacist','facility_head','records_officer') AND (
    EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = ANY (v_ids) AND p.registered_branch_id = a.branch_id)
    OR EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.patient_id = ANY (v_ids) AND v.branch_id = a.branch_id)
    OR EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (v_ids) AND ap.branch_id = a.branch_id AND public.appointment_live(ap)));
  IF v_care THEN
    SELECT jsonb_agg(jsonb_build_object('on', t.treated_on, 'treatment', t.treatment, 'performer', t.performer, 'branch', br.name) ORDER BY t.treated_on DESC, t.id DESC) INTO v_rows
      FROM public.patient_old_treatments t JOIN public.import_batches b ON b.tenant_id = t.tenant_id AND b.id = t.batch_id AND b.state = 'applied'
      JOIN public.branches br ON br.tenant_id = t.tenant_id AND br.id = t.branch_id WHERE t.tenant_id = a.tenant_id AND t.patient_id = ANY (v_ids);
  END IF;
  IF v_last IS NULL AND v_n IS NULL AND (NOT v_care OR v_note IS NULL) THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object('last_visit', v_last, 'visits', v_n) || CASE WHEN v_care THEN jsonb_build_object('note', v_note, 'treatments', coalesce(v_rows, '[]'::jsonb)) ELSE '{}'::jsonb END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_old_system(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_old_system(uuid) TO clinic_app;--> statement-breakpoint

-- Which of these patients came with an earlier import (hashes of their old codes), so a later file may name them.
CREATE FUNCTION public.import_known_patients(p_source text, p_hashes text[]) RETURNS text[]
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public._import_owner_actor();
  RETURN coalesce((SELECT array_agg(m.source_key_hash) FROM public.source_id_map m WHERE m.tenant_id = a.tenant_id AND m.source_system = lower(btrim(p_source)) AND m.entity = 'patients'
                      AND m.state = 'active' AND m.source_key_hash = ANY (p_hashes)), '{}');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.import_known_patients(text, text[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.import_known_patients(text, text[]) TO clinic_app;--> statement-breakpoint

-- Books one appointment of the old book by the rules of booking_create, or says in one word why it cannot stand there. The person is named as in Data Staf; no name: whoever is free.
CREATE FUNCTION public.import_book(p_tenant uuid, p_staff uuid, p_branch uuid, p_patient uuid, p_version uuid, p_local timestamp, p_performer text, OUT id uuid, OUT problem text, OUT detail jsonb)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b public.branches;
  v public.catalog_versions;
  v_from timestamptz;
  v_until timestamptz;
  v_who uuid;
  v_n integer;
  v_leave record;
  p record;
  x uuid;
BEGIN
  SELECT * INTO b FROM public.branches y WHERE y.tenant_id = p_tenant AND y.id = p_branch;
  SELECT * INTO v FROM public.catalog_versions y WHERE y.tenant_id = p_tenant AND y.id = p_version AND y.state = 'active';
  IF v.id IS NULL OR v.treatment_min IS NULL THEN
    problem := 'service_no_time'; RETURN;
  END IF;
  v_from := p_local AT TIME ZONE b.timezone;
  v_until := v_from + make_interval(mins => public.booking_minutes(v));
  IF p_performer IS NOT NULL THEN
    SELECT count(*), min(s.id::text)::uuid INTO v_n, v_who FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
     WHERE s.tenant_id = p_tenant AND lower(regexp_replace(btrim(s.display_name), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(p_performer), '\s+', ' ', 'g'));
    IF v_n <> 1 THEN
      problem := CASE WHEN v_n = 0 THEN 'performer_unknown' ELSE 'performer_twice' END; RETURN;
    END IF;
    detail := jsonb_build_object('name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = p_tenant AND s.id = v_who));
  END IF;
  IF EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = p_tenant AND ap.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient))) AND public.appointment_live(ap)
              AND public.appointment_expected(ap) < v_until AND v_from < public.appointment_expected(ap) + (ap.ends_at - ap.starts_at)) THEN
    problem := 'patient_overlap'; RETURN;
  END IF;
  SELECT * INTO p FROM public.booking_pick(p_tenant, p_branch, v.id, v_from, v_until, v_who);
  IF NOT FOUND THEN
    IF NOT EXISTS (SELECT 1 FROM public.branch_services bs WHERE bs.tenant_id = p_tenant AND bs.branch_id = p_branch AND bs.item_id = v.item_id) THEN
      problem := 'service_not_here';
    ELSIF NOT public.branch_is_open(p_branch, v_from, v_until) THEN
      problem := 'branch_closed';
    ELSIF v_who IS NULL THEN
      problem := 'nobody_free';
    ELSIF NOT public.booking_eligible(p_tenant, p_branch, v.id, v.category, v_who) THEN
      problem := 'performer_not_allowed';
    ELSE
      SELECT l.from_date, l.to_date INTO v_leave FROM public.staff_leave l WHERE l.tenant_id = p_tenant AND l.branch_id = p_branch AND l.staff_id = v_who AND l.cancelled_at IS NULL AND p_local::date BETWEEN l.from_date AND l.to_date LIMIT 1;
      IF FOUND THEN
        problem := 'performer_leave'; detail := detail || jsonb_build_object('from', v_leave.from_date, 'to', v_leave.to_date);
      ELSIF public.booking_busy(p_tenant, 'staff', v_who, v_from, v_until) THEN
        problem := 'performer_busy';
      ELSIF NOT public.staff_available(v_who, p_branch, v_from, v_until) THEN
        problem := 'performer_no_shift';
      ELSE
        problem := 'no_room';
      END IF;
    END IF;
    RETURN;
  END IF;
  id := public.uuid_generate_v7();
  INSERT INTO public.appointments (id, tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, note, created_by, created_as)
  VALUES (id, p_tenant, p_branch, p_patient, v.id, p.staff_id, v_from, v_until, 'booked', 'staff', 'Dari sistem lama', p_staff, 'owner');
  INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) VALUES (p_tenant, p_branch, id, 'staff', p.staff_id, v_from, v_until);
  FOREACH x IN ARRAY p.rooms LOOP
    INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) VALUES (p_tenant, p_branch, id, 'room', x, v_from, v_until);
  END LOOP;
  FOREACH x IN ARRAY p.devices LOOP
    INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) VALUES (p_tenant, p_branch, id, 'device', x, v_from, v_until);
  END LOOP;
  PERFORM public.catalog_version_reference(v.id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.import_book(uuid, uuid, uuid, uuid, uuid, timestamp, text) FROM PUBLIC;--> statement-breakpoint

-- The dry run of the sheet Janji: every row is really booked, one after the other as import_apply will, in a sub-transaction that is always undone. Answers the rows that
-- cannot stand there. p_rows: [{row, patient (hash of the old code), branch, code, at (YYYY-MM-DDTHH:MM), performer}].
CREATE FUNCTION public.import_appointments_check(p_source text, p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  r jsonb;
  v_batch uuid;
  v_patient uuid;
  v_map jsonb := '{}';
  v_out jsonb := '[]';
  v_branch uuid;
  v_version uuid;
  k record;
  v_n integer := 0;
BEGIN
  SELECT * INTO a FROM public._import_owner_actor();
  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows) > 2000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: rows' USING ERRCODE = '22023';
  END IF;
  PERFORM public.booking_expire_holds(a.tenant_id);
  BEGIN
    INSERT INTO public.import_batches (tenant_id, source_system, cutover_date, state, row_count, staged_by, purge_after, approved_by, approved_at, approved_revision, approved_manifest_sha256)
    VALUES (a.tenant_id, 'dry_run', current_date, 'applying', 0, a.staff_id, clock_timestamp(), a.staff_id, clock_timestamp(), 1, repeat('0', 64)) RETURNING import_batches.id INTO v_batch;
    FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
      IF coalesce(r ->> 'row', '') !~ '^[1-9][0-9]{0,3}$' OR coalesce(r ->> 'patient', '') !~ '^[0-9a-f]{64}$' OR coalesce(r ->> 'at', '') !~ '^20\d\d-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d$' THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: rows' USING ERRCODE = '22023';
      END IF;
      SELECT b.id INTO v_branch FROM public.branches b WHERE b.tenant_id = a.tenant_id AND upper(btrim(b.code)) = upper(btrim(r ->> 'branch'));
      SELECT cv.id INTO v_version FROM public.catalog_items ci JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
       WHERE ci.tenant_id = a.tenant_id AND ci.kind = 'service' AND upper(btrim(ci.code)) = upper(btrim(r ->> 'code'));
      IF v_branch IS NULL THEN
        RAISE EXCEPTION 'ERR_NOT_FOUND: branch' USING ERRCODE = 'P0002';
      END IF;
      IF v_version IS NULL OR (r ->> 'at')::timestamp::date < public.followup_branch_today(a.tenant_id, v_branch, clock_timestamp()) THEN
        v_out := v_out || jsonb_build_object('row', (r ->> 'row')::integer, 'problem', CASE WHEN v_version IS NULL THEN 'service_no_time' ELSE 'day_passed' END, 'detail', NULL);
        CONTINUE;
      END IF;
      v_patient := coalesce((v_map ->> (r ->> 'patient'))::uuid, (SELECT m.local_id FROM public.source_id_map m WHERE m.tenant_id = a.tenant_id AND m.source_system = lower(btrim(p_source)) AND m.entity = 'patients'
                              AND m.source_key_hash = r ->> 'patient' AND m.state = 'active'));
      IF v_patient IS NULL THEN
        v_n := v_n + 1;
        INSERT INTO public.patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, opening_batch_id, created_by, created_as)
        VALUES (a.tenant_id, 'RM-9' || lpad(v_n::text, 11, '0'), 'Uji coba', '2000-01-01', 'female', 'opening_import', 'Impor data awal klinik, lengkapi identitas saat kunjungan', 'belum_diisi', 'Belum diisi', 'belum_diisi', 'belum_diisi', v_branch, v_batch, a.staff_id, 'owner')
        RETURNING patients.id INTO v_patient;
      END IF;
      v_map := v_map || jsonb_build_object(r ->> 'patient', v_patient);
      SELECT * INTO k FROM public.import_book(a.tenant_id, a.staff_id, v_branch, v_patient, v_version, (r ->> 'at')::timestamp, NULLIF(btrim(r ->> 'performer'), ''));
      IF k.problem IS NOT NULL THEN
        v_out := v_out || jsonb_build_object('row', (r ->> 'row')::integer, 'problem', k.problem, 'detail', k.detail);
      END IF;
    END LOOP;
    RAISE EXCEPTION 'dry run' USING ERRCODE = 'CLDRY';
  EXCEPTION WHEN SQLSTATE 'CLDRY' THEN
    NULL; -- everything above is undone; only the answer stays
  END;
  RETURN v_out;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.import_appointments_check(text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.import_appointments_check(text, jsonb) TO clinic_app;--> statement-breakpoint

-- exam_cautions (from 0320): the imported allergy warns like one the staff reported
CREATE OR REPLACE FUNCTION public.exam_cautions(p_tenant uuid, p_patient uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('fact_id', x.id, 'kind', x.kind, 'value', x.value, 'provenance', x.provenance, 'sent_at', x.sent_at)
         || CASE WHEN x.w_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('verified_at', x.verified_at, 'decision', x.decision) END
         || CASE WHEN x.author_role IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('reported_as', x.author_role) END
         ORDER BY x.sent_at DESC, x.id DESC), '[]'::jsonb)
    FROM (SELECT DISTINCT ON (lower(y.value)) y.*
            FROM (SELECT f.id, f.kind, f.author_role,
                         CASE WHEN w.id IS NULL THEN f.value ELSE coalesce(w.corrected_value, f.value) END AS value,
                         CASE WHEN w.id IS NULL THEN f.provenance ELSE w.provenance END AS provenance,
                         coalesce(i.sent_at, f.created_at) AS sent_at, w.id AS w_id, w.verified_at, w.decision
                    FROM public.intake_facts f
                    LEFT JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id AND i.state = 'sent'
                    LEFT JOIN LATERAL (SELECT x.* FROM public.intake_verifications x WHERE x.tenant_id = f.tenant_id AND x.fact_id = f.id
                                        ORDER BY x.verified_at DESC, x.id DESC LIMIT 1) w ON true
                   WHERE f.tenant_id = p_tenant AND f.kind = 'allergy' AND (i.id IS NOT NULL AND f.provenance = 'bc_captured_unverified' OR f.provenance IN ('staff_reported','imported'))
                     AND f.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))) y
           WHERE lower(btrim(y.value)) NOT IN ('tidak ada alergi','tidak tahu')
           ORDER BY lower(y.value), (y.w_id IS NOT NULL) DESC, y.sent_at DESC, y.id DESC) x
$$;--> statement-breakpoint

-- import_stage (from 0153): the two new sheets
CREATE OR REPLACE FUNCTION public.import_stage(
  p_tenant_id uuid,
  p_actor_staff_id uuid,
  p_source_system text,
  p_cutover_date date,
  p_rows jsonb,
  p_command_key text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_now timestamptz;
  v_batch_id uuid;
  v_count integer;
  v_r jsonb;
  v_src text := lower(btrim(coalesce(p_source_system, '')));
  v_branch uuid;
  v_entity text;
  v_row_no_str text;
  v_amt_str text;
  v_dek_str text;
  v_amt bigint;
  v_penc text;
  v_manifest_sha text;
  v_c_pat integer := 0;
  v_c_pkg integer := 0;
  v_c_bal integer := 0;
  v_c_dp integer := 0;
  v_c_ar integer := 0;
  v_c_tr integer := 0;
  v_c_ap integer := 0;
  v_s_pkg bigint := 0;
  v_s_bal bigint := 0;
  v_s_dp bigint := 0;
  v_s_ar bigint := 0;
  v_summary jsonb;
  v_key text := lower(nullif(btrim(coalesce(p_command_key, '')), ''));
  v_prior record;
BEGIN
  SELECT * INTO a FROM public._import_executor_owner(p_tenant_id, p_actor_staff_id);
  PERFORM public.real_patient_gate_assert(a.tenant_id);
  v_now := clock_timestamp();

  IF v_src !~ '^[a-z0-9][a-z0-9_-]{1,39}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid source_system' USING ERRCODE = '22023';
  END IF;
  IF p_cutover_date IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: cutover_date required' USING ERRCODE = '22023';
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: rows must be array' USING ERRCODE = '22023';
  END IF;
  v_count := jsonb_array_length(p_rows);
  IF v_count < 1 OR v_count > 2000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: batch row count out of range' USING ERRCODE = '22023';
  END IF;

  IF v_key IS NOT NULL AND v_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid command key' USING ERRCODE = '22023';
  END IF;

  -- HYG-AUDIT-5: a replayed key answers the batch it already staged (a concurrent twin waits on the unique index,
  -- then finds the committed row). It is a replay only when source, cutover date, row count and every row's
  -- deterministic digests match (source_key_hash, canonical_payload_sha256, apply_digest, branch, amount; they survive
  -- the purge, which nulls only payload_enc). Anything else is refused: corrected data is never answered with the old
  -- batch. The incoming side is compared as normalised text, with no casts: malformed input simply does not match.
  INSERT INTO public.import_batches (
    tenant_id, source_system, cutover_date, state, row_count,
    validation_revision, validated_manifest_sha256, summary_json,
    staged_by, staged_at, purge_after, command_key
  ) VALUES (
    a.tenant_id, v_src, p_cutover_date, 'validated', v_count,
    1, NULL, NULL,
    a.staff_id, v_now, v_now + interval '7 days', v_key
  ) ON CONFLICT (tenant_id, command_key) DO NOTHING
  RETURNING id INTO v_batch_id;

  IF v_batch_id IS NULL THEN
    SELECT b.id, b.state, b.validation_revision, b.row_count, b.validated_manifest_sha256, b.source_system, b.cutover_date
      INTO v_prior
      FROM public.import_batches b
     WHERE b.tenant_id = a.tenant_id AND b.command_key = v_key;
    IF NOT FOUND OR v_prior.source_system <> v_src OR v_prior.cutover_date <> p_cutover_date OR v_prior.row_count <> v_count
       OR (SELECT string_agg(t.s, '|' ORDER BY t.s) FROM (
             SELECT r.entity || ':' || r.row_no::text || ':' || r.source_key_hash || ':' || r.canonical_payload_sha256 || ':' ||
                    r.apply_digest || ':' || coalesce(r.branch_id::text, '') || ':' || r.amount_idr::text AS s
               FROM public.import_rows r
              WHERE r.tenant_id = a.tenant_id AND r.batch_id = v_prior.id) t)
          IS DISTINCT FROM
          (SELECT string_agg(t.s, '|' ORDER BY t.s) FROM (
             SELECT coalesce(x->>'entity', '') || ':' || coalesce(x->>'rowNo', '') || ':' || lower(coalesce(x->>'sourceKeyHash', '')) || ':' ||
                    lower(coalesce(x->>'canonicalPayloadSha256', '')) || ':' || lower(coalesce(x->>'applyDigest', '')) || ':' ||
                    lower(coalesce(x->>'branchId', '')) || ':' || coalesce(x->>'amountIdr', '0') AS s
               FROM jsonb_array_elements(p_rows) x) t) THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: an import batch with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object(
      'batchId', v_prior.id,
      'state', v_prior.state,
      'validationRevision', v_prior.validation_revision,
      'rowCount', v_prior.row_count,
      'validatedManifestSha256', v_prior.validated_manifest_sha256,
      'replayed', true
    );
  END IF;

  FOR v_r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    IF jsonb_typeof(v_r) <> 'object' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged row' USING ERRCODE = '22023';
    END IF;
    v_entity := coalesce(v_r->>'entity', '');
    v_penc := v_r->>'payloadEnc';
    v_row_no_str := coalesce(v_r->>'rowNo', '');
    v_amt_str := coalesce(v_r->>'amountIdr', '0');
    v_dek_str := coalesce(v_r->>'dekVersion', '');
    IF v_entity NOT IN ('patients', 'packages', 'balances', 'receivables', 'booking_dps', 'treatments', 'appointments')
       OR v_row_no_str !~ '^[1-9][0-9]{0,3}$'
       OR v_amt_str !~ '^[0-9]{1,13}$'
       OR v_dek_str !~ '^[1-9][0-9]{0,8}$'
       OR coalesce(v_r->>'sourceKeyHash', '') !~ '^[0-9a-f]{64}$'
       OR coalesce(v_r->>'canonicalPayloadSha256', '') !~ '^[0-9a-f]{64}$'
       OR coalesce(v_r->>'applyDigest', '') !~ '^[0-9a-f]{64}$'
       OR coalesce(v_r->>'branchId', '') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged row metadata' USING ERRCODE = '22023';
    END IF;
    IF v_penc IS NULL OR v_penc !~ '^v1\.[1-9][0-9]{0,8}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: staged payload must be versioned AEAD envelope' USING ERRCODE = '22023';
    END IF;
    v_branch := (v_r->>'branchId')::uuid;
    v_amt := v_amt_str::bigint;
    IF NOT EXISTS (
      SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch
    ) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found in tenant' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO public.import_rows (
      tenant_id, batch_id, entity, row_no, source_key_hash,
      canonical_payload_sha256, apply_digest, branch_id, amount_idr, payload_enc, dek_version
    ) VALUES (
      a.tenant_id, v_batch_id, v_entity, v_row_no_str::int, (v_r->>'sourceKeyHash'),
      (v_r->>'canonicalPayloadSha256'), (v_r->>'applyDigest'), v_branch,
      v_amt, v_penc, v_dek_str::int
    );
    IF v_entity = 'patients' THEN v_c_pat := v_c_pat + 1;
    ELSIF v_entity = 'packages' THEN v_c_pkg := v_c_pkg + 1; v_s_pkg := v_s_pkg + v_amt;
    ELSIF v_entity = 'balances' THEN v_c_bal := v_c_bal + 1; v_s_bal := v_s_bal + v_amt;
    ELSIF v_entity = 'booking_dps' THEN v_c_dp := v_c_dp + 1; v_s_dp := v_s_dp + v_amt;
    ELSIF v_entity = 'receivables' THEN v_c_ar := v_c_ar + 1; v_s_ar := v_s_ar + v_amt;
    ELSIF v_entity = 'treatments' THEN v_c_tr := v_c_tr + 1;
    ELSIF v_entity = 'appointments' THEN v_c_ap := v_c_ap + 1;
    END IF;
  END LOOP;

  -- Server-derived manifest digest over the EXACT staged rows (including ciphertext SHA-256) so approval is
  -- cryptographically bound to the staged rows and never trusts a caller-supplied manifest string (r3 P1 #1).
  SELECT encode(sha256(convert_to(
    'import-manifest-v2|' || v_src || '|' || to_char(p_cutover_date, 'YYYY-MM-DD') || '|' ||
    string_agg(
      r.entity || ':' || r.row_no::text || ':' || r.source_key_hash || ':' || r.canonical_payload_sha256 || ':' ||
      r.apply_digest || ':' || coalesce(r.branch_id::text, '') || ':' || r.amount_idr::text || ':' ||
      r.dek_version::text || ':' || encode(sha256(convert_to(r.payload_enc, 'UTF8')), 'hex'),
      '|' ORDER BY CASE r.entity WHEN 'patients' THEN 0 WHEN 'balances' THEN 1 WHEN 'packages' THEN 2 WHEN 'booking_dps' THEN 3 WHEN 'treatments' THEN 5 WHEN 'appointments' THEN 6 ELSE 4 END, r.row_no
    ),
    'UTF8'
  )), 'hex')
    INTO v_manifest_sha
    FROM public.import_rows r
   WHERE r.tenant_id = a.tenant_id AND r.batch_id = v_batch_id;

  v_summary := jsonb_build_object(
    'cutoverDate', to_char(p_cutover_date, 'YYYY-MM-DD'),
    'validatedManifestSha256', v_manifest_sha,
    'totalRows', v_count,
    'counts', jsonb_build_object('patients', v_c_pat, 'packages', v_c_pkg, 'balances', v_c_bal, 'bookingDps', v_c_dp, 'receivables', v_c_ar, 'treatments', v_c_tr, 'appointments', v_c_ap),
    'totalsIdr', jsonb_build_object('packagesPaidRemaining', v_s_pkg::text, 'balances', v_s_bal::text, 'bookingDps', v_s_dp::text, 'receivables', v_s_ar::text)
  );
  UPDATE public.import_batches
     SET validated_manifest_sha256 = v_manifest_sha,
         summary_json = v_summary
   WHERE tenant_id = a.tenant_id AND id = v_batch_id;

  PERFORM public.audit_append('settings_change', 'import_batch', v_batch_id, 'success', 'import_batch_staged');
  RETURN jsonb_build_object(
    'batchId', v_batch_id,
    'state', 'validated',
    'validationRevision', 1,
    'rowCount', v_count,
    'validatedManifestSha256', v_manifest_sha
  );
END
$$;--> statement-breakpoint

-- import_staged_rows_for_apply (from 0141): the order of the two new sheets: appointments last, after the DP they take
CREATE OR REPLACE FUNCTION public.import_staged_rows_for_apply(p_tenant_id uuid, p_actor_staff_id uuid, p_batch_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_b public.import_batches%ROWTYPE;
BEGIN
  SELECT * INTO a FROM public._import_executor_owner(p_tenant_id, p_actor_staff_id);
  PERFORM public.real_patient_gate_assert(a.tenant_id);
  SELECT * INTO v_b FROM public.import_batches WHERE tenant_id = a.tenant_id AND id = p_batch_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: import batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_b.state <> 'approved' OR v_b.payload_purged_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: batch must be approved and unpurged' USING ERRCODE = '55000';
  END IF;
  RETURN jsonb_build_object(
    'batchId', v_b.id,
    'sourceSystem', v_b.source_system,
    'cutoverDate', to_char(v_b.cutover_date, 'YYYY-MM-DD'),
    'approvedRevision', v_b.approved_revision,
    'approvedManifestSha256', v_b.approved_manifest_sha256,
    'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'entity', r.entity,
        'rowNo', r.row_no,
        'sourceKeyHash', r.source_key_hash,
        'canonicalPayloadSha256', r.canonical_payload_sha256,
        'applyDigest', r.apply_digest,
        'branchId', r.branch_id,
        'amountIdr', r.amount_idr::text,
        'payloadEnc', r.payload_enc,
        'dekVersion', r.dek_version
      ) ORDER BY CASE r.entity WHEN 'patients' THEN 0 WHEN 'balances' THEN 1 WHEN 'packages' THEN 2 WHEN 'booking_dps' THEN 3 WHEN 'treatments' THEN 5 WHEN 'appointments' THEN 6 ELSE 4 END, r.row_no)
      FROM public.import_rows r
      WHERE r.tenant_id = a.tenant_id AND r.batch_id = p_batch_id
    ), '[]'::jsonb)
  );
END
$$;--> statement-breakpoint

-- import_apply (from 0317): history, allergy and note of a patient; a package with several treatments; old treatments; appointments with their DP
CREATE OR REPLACE FUNCTION public.import_apply(p_tenant_id uuid, p_actor_staff_id uuid, p_batch_id uuid, p_revision integer, p_manifest_sha256 text, p_entries jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET log_parameter_max_length_on_error TO '0'
AS $function$
DECLARE
  a record;
  v_b public.import_batches%ROWTYPE;
  v_now timestamptz;
  v_e jsonb;
  v_row public.import_rows%ROWTYPE;
  v_existing public.source_id_map%ROWTYPE;
  v_had_reversed boolean;
  v_local_id uuid;
  v_fact_id uuid;
  v_fact_kind text;
  v_patient_id uuid;
  v_patient_hash text;
  v_acc_id uuid;
  v_acc_bal bigint;
  v_mrn_seq bigint;
  v_branch_tz text;
  v_cutover_ts timestamptz;
  v_cat_item_id uuid;
  v_cat_ver_id uuid;
  v_full_name text;
  v_birth_str text;
  v_birth_date date;
  v_sex text;
  v_phone text;
  v_cat_code text;
  v_cat_ver_str text;
  v_rem_str text;
  v_hist_str text;
  v_exp_str text;
  v_exp_date date;
  v_rem_sessions integer;
  v_hist_used integer;
  v_base_val bigint;
  v_rem_mod bigint;
  v_sess_val bigint;
  v_i integer;
  v_tuple text;
  v_computed_digest text;
  v_applied integer := 0;
  v_replayed integer := 0;
  v_reimported integer := 0;
  v_facts integer := 0;
  v_pending_left integer := 0;
  v_h jsonb; -- 0514
  v_lines jsonb;
  v_line jsonb;
  v_seq integer;
  v_day date;
  v_text text;
  v_who text;
  v_dp uuid;
  k record;
BEGIN
  -- Fail closed if server-level ordinary or sampled statement/duration logging is enabled without bind-parameter suppression (r7/r8 P2 #2).
  IF (coalesce(current_setting('log_statement', true), 'none') <> 'none'
      OR coalesce(current_setting('log_min_duration_statement', true), '-1') <> '-1'
      OR coalesce(current_setting('log_min_duration_sample', true), '-1') <> '-1'
      OR coalesce(nullif(current_setting('log_transaction_sample_rate', true), '')::double precision, 0) > 0)
     AND coalesce(current_setting('log_parameter_max_length', true), '-1') <> '0' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: unsafe server parameter logging configuration' USING ERRCODE = '42501', DETAIL = '', HINT = '';
  END IF;
  SELECT * INTO a FROM public._import_executor_owner(p_tenant_id, p_actor_staff_id);
  PERFORM public.real_patient_gate_assert(a.tenant_id);
  PERFORM pg_advisory_xact_lock(hashtextextended('ledger_period:' || a.tenant_id::text, 0));
  v_now := clock_timestamp();

  SELECT * INTO v_b FROM public.import_batches
   WHERE tenant_id = a.tenant_id AND id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: import batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_b.state <> 'approved' OR v_b.payload_purged_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: batch must be approved and unpurged' USING ERRCODE = '55000';
  END IF;
  IF v_b.approved_revision IS DISTINCT FROM p_revision OR v_b.approved_manifest_sha256 IS DISTINCT FROM p_manifest_sha256 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: approval revision or manifest mismatch' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.ledger_periods lp
     WHERE lp.tenant_id = a.tenant_id AND lp.period = to_char(v_b.cutover_date, 'YYYY-MM')
  ) THEN
    RAISE EXCEPTION 'ERR_PERIOD_LOCKED: cutover period is locked' USING ERRCODE = '55000';
  END IF;
  IF p_entries IS NULL OR jsonb_typeof(p_entries) <> 'array' OR jsonb_array_length(p_entries) <> v_b.row_count THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: entries must cover every batch row' USING ERRCODE = '22023';
  END IF;

  UPDATE public.import_batches SET state = 'applying' WHERE tenant_id = a.tenant_id AND id = p_batch_id;

  FOR v_e IN SELECT * FROM jsonb_array_elements(p_entries) LOOP
    IF jsonb_typeof(v_e) <> 'object' OR coalesce(v_e->>'rowNo', '') !~ '^[1-9][0-9]{0,3}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_row FROM public.import_rows
     WHERE tenant_id = a.tenant_id
       AND batch_id = p_batch_id
       AND entity = (v_e->>'entity')
       AND row_no = (v_e->>'rowNo')::int
     FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: import row missing' USING ERRCODE = 'P0002';
    END IF;
    IF v_row.applied_state <> 'pending' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: duplicate entry in apply request' USING ERRCODE = '22023';
    END IF;
    IF v_row.branch_id IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: opening row requires branch_id' USING ERRCODE = '22023';
    END IF;

    -- Pre-validate fields and compute cryptographic SQL apply_digest over the EXACT values being applied (r2 P1 #1 & P2 #5):
    IF jsonb_typeof(v_e->'data') <> 'object' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
    END IF;

    IF v_row.entity = 'patients' THEN
      v_full_name := btrim(coalesce(v_e->'data'->>'fullName', ''));
      v_birth_str := coalesce(v_e->'data'->>'birthDate', '');
      v_sex := coalesce(v_e->'data'->>'sex', '');
      v_phone := NULLIF(btrim(coalesce(v_e->'data'->>'phone', '')), '');
      IF length(v_full_name) < 2 OR length(v_full_name) > 120
         OR v_sex NOT IN ('female', 'male')
         OR (v_phone IS NOT NULL AND v_phone !~ '^\+[1-9][0-9]{7,14}$') THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
      END IF;
      v_birth_date := public._import_parse_iso_date(v_birth_str);
      v_tuple := 'v1|patients|' || v_row.branch_id::text || '|' || v_full_name || '|' || v_birth_str || '|' || v_sex || '|' || coalesce(v_phone, '');
      v_h := NULLIF(v_e->'data'->'history', 'null'::jsonb);
      IF v_h IS NOT NULL THEN
        IF jsonb_typeof(v_h) <> 'object' OR coalesce(v_h->>'visits', '0') !~ '^[0-9]{1,4}$' OR length(coalesce(v_h->>'allergy', '')) > 500 OR length(coalesce(v_h->>'note', '')) > 500 THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
        END IF;
        v_tuple := v_tuple || '|h1|' || coalesce(v_h->>'lastVisit', '') || '|' || coalesce(v_h->>'visits', '') || '|' || coalesce(v_h->>'allergy', '') || '|' || coalesce(v_h->>'note', '');
      END IF;
    ELSE
      v_patient_hash := coalesce(v_e->'data'->>'patientSourceKeyHash', '');
      IF v_patient_hash !~ '^[0-9a-f]{64}$' OR (v_row.amount_idr <= 0) IS DISTINCT FROM (v_row.entity IN ('treatments','appointments')) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
      END IF;
      IF v_row.entity = 'packages' THEN
        v_cat_code := upper(btrim(coalesce(v_e->'data'->>'catalogCode', '')));
        v_cat_ver_str := coalesce(v_e->'data'->>'catalogVersionId', '');
        v_rem_str := coalesce(v_e->'data'->>'remainingSessions', '');
        v_hist_str := coalesce(v_e->'data'->>'historicalUsedCount', '0');
        v_exp_str := coalesce(v_e->'data'->>'expiresOn', '');
        IF length(v_cat_code) < 1 OR length(v_cat_code) > 64
           OR v_cat_ver_str !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
           OR v_rem_str !~ '^[1-9][0-9]{0,3}$'
           OR v_hist_str !~ '^[0-9]{1,4}$' THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
        END IF;
        v_cat_ver_id := lower(v_cat_ver_str)::uuid;
        v_exp_date := public._import_parse_iso_date(v_exp_str);
        v_rem_sessions := v_rem_str::int;
        v_hist_used := v_hist_str::int;
        IF v_rem_sessions < 1 OR v_rem_sessions > 1000 THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
        END IF;
        v_tuple := 'v1|packages|' || v_row.branch_id::text || '|' || v_patient_hash || '|' || v_row.amount_idr::text || '|' || v_cat_code || '|' || v_cat_ver_id::text || '|' || v_rem_sessions::text || '|' || v_hist_used::text || '|' || v_exp_str;
        -- several treatments in one package: each with its service, sessions left and money left; together the figures above
        v_lines := coalesce(NULLIF(v_e->'data'->'lines', 'null'::jsonb), jsonb_build_array(jsonb_build_object('code', v_cat_code, 'versionId', v_cat_ver_id, 'remaining', v_rem_sessions, 'amount', v_row.amount_idr)));
        IF NULLIF(v_e->'data'->'lines', 'null'::jsonb) IS NOT NULL THEN
          IF jsonb_typeof(v_lines) <> 'array' OR jsonb_array_length(v_lines) NOT BETWEEN 2 AND 20
             OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_lines) l WHERE coalesce(l->>'remaining', '') !~ '^[1-9][0-9]{0,3}$' OR coalesce(l->>'amount', '') !~ '^[0-9]{1,13}$'
                          OR coalesce(l->>'versionId', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR length(coalesce(l->>'code', '')) NOT BETWEEN 1 AND 64)
             OR (SELECT sum((l->>'remaining')::int) FROM jsonb_array_elements(v_lines) l) <> v_rem_sessions OR (SELECT sum((l->>'amount')::bigint) FROM jsonb_array_elements(v_lines) l) <> v_row.amount_idr THEN
            RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
          END IF;
          v_tuple := v_tuple || '|l1|' || (SELECT string_agg((l->>'code') || ':' || (l->>'versionId') || ':' || (l->>'remaining') || ':' || (l->>'amount'), ';' ORDER BY o) FROM jsonb_array_elements(v_lines) WITH ORDINALITY x(l, o));
        END IF;
      ELSIF v_row.entity = 'treatments' THEN
        v_day := public._import_parse_iso_date(coalesce(v_e->'data'->>'treatedOn', ''));
        v_text := coalesce(v_e->'data'->>'treatment', '');
        v_who := NULLIF(v_e->'data'->>'performer', '');
        v_tuple := 'v1|treatments|' || v_row.branch_id::text || '|' || v_patient_hash || '|' || (v_e->'data'->>'treatedOn') || '|' || v_text || '|' || coalesce(v_who, '');
      ELSIF v_row.entity = 'appointments' THEN
        v_cat_code := upper(btrim(coalesce(v_e->'data'->>'catalogCode', '')));
        v_cat_ver_str := coalesce(v_e->'data'->>'catalogVersionId', '');
        v_text := coalesce(v_e->'data'->>'startsAt', '');
        v_who := NULLIF(v_e->'data'->>'performer', '');
        IF v_cat_ver_str !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR v_text !~ '^20\d\d-[01]\d-[0-3]\dT[0-2]\d:(00|15|30|45)$'
           OR coalesce(v_e->'data'->>'depositSourceKeyHash', '') !~ '^([0-9a-f]{64})?$' THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid staged payload' USING ERRCODE = '22023';
        END IF;
        v_tuple := 'v1|appointments|' || v_row.branch_id::text || '|' || v_patient_hash || '|' || v_cat_code || '|' || v_cat_ver_str || '|' || v_text || '|' || coalesce(v_who, '') || '|' || coalesce(v_e->'data'->>'depositSourceKeyHash', '');
      ELSE
        v_tuple := 'v1|' || v_row.entity || '|' || v_row.branch_id::text || '|' || v_patient_hash || '|' || v_row.amount_idr::text;
      END IF;
    END IF;

    v_computed_digest := encode(sha256(convert_to(v_tuple, 'UTF8')), 'hex');
    IF v_computed_digest IS DISTINCT FROM v_row.apply_digest THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: applied payload does not match approved staged digest' USING ERRCODE = '55000';
    END IF;

    SELECT * INTO v_existing FROM public.source_id_map
     WHERE tenant_id = a.tenant_id
       AND source_system = v_b.source_system
       AND entity = v_row.entity
       AND source_key_hash = v_row.source_key_hash
       AND state = 'active'
     FOR UPDATE;

    IF FOUND THEN
      IF v_existing.canonical_payload_sha256 IS DISTINCT FROM v_row.canonical_payload_sha256 THEN
        RAISE EXCEPTION 'ERR_SOURCE_CONFLICT: payload hash mismatch on replay' USING ERRCODE = '23505';
      END IF;
      UPDATE public.import_rows
         SET local_id = v_existing.local_id, applied_state = 'replayed'
       WHERE tenant_id = a.tenant_id AND id = v_row.id;
      v_replayed := v_replayed + 1;
      CONTINUE;
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM public.source_id_map
       WHERE tenant_id = a.tenant_id
         AND source_system = v_b.source_system
         AND entity = v_row.entity
         AND source_key_hash = v_row.source_key_hash
         AND state = 'reversed'
    ) INTO v_had_reversed;

    SELECT b.timezone INTO v_branch_tz FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_row.branch_id;
    IF v_branch_tz IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
    END IF;
    v_cutover_ts := (v_b.cutover_date::timestamp + time '12:00:00') AT TIME ZONE v_branch_tz;

    IF v_row.entity = 'patients' THEN
      INSERT INTO public.patient_mrn_counters (tenant_id, last_seq) VALUES (a.tenant_id, 1)
      ON CONFLICT (tenant_id) DO UPDATE SET last_seq = public.patient_mrn_counters.last_seq + 1
      RETURNING last_seq INTO v_mrn_seq;

      BEGIN
        INSERT INTO public.patients (
          tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason,
          religion, occupation, education, marital_status, registered_branch_id,
          opening_batch_id, created_by, created_as, created_at
        ) VALUES (
          a.tenant_id,
          'RM-' || lpad(v_mrn_seq::text, 6, '0'),
          v_full_name,
          v_birth_date,
          v_sex,
          'opening_import',
          'Impor data awal klinik, lengkapi identitas saat kunjungan',
          'belum_diisi', -- b-access-2: the old system's file does not carry these (N03)
          'Belum diisi',
          'belum_diisi',
          'belum_diisi',
          v_row.branch_id,
          p_batch_id,
          a.staff_id,
          'owner',
          v_cutover_ts
        ) RETURNING id INTO v_local_id;

        IF v_phone IS NOT NULL THEN
          INSERT INTO public.contact_points (tenant_id, patient_id, kind, value, is_primary, created_at)
          VALUES (a.tenant_id, v_local_id, 'phone', v_phone, true, v_cutover_ts);
        END IF;
        IF num_nonnulls(NULLIF(v_h->>'lastVisit', ''), NULLIF(v_h->>'visits', ''), NULLIF(v_h->>'note', '')) > 0 THEN
          INSERT INTO public.patient_old_records (tenant_id, patient_id, batch_id, last_visit_on, visit_count, note)
          VALUES (a.tenant_id, v_local_id, p_batch_id, public._import_parse_iso_date(NULLIF(v_h->>'lastVisit', '')), NULLIF(v_h->>'visits', '')::integer, NULLIF(v_h->>'note', ''));
        END IF;
        -- one warning per allergy: the cell names several with a semicolon between them; "tidak ada" is no answer of today, the intake asks again
        INSERT INTO public.intake_facts (tenant_id, branch_id, patient_id, kind, value, provenance, author_id)
        SELECT a.tenant_id, v_row.branch_id, v_local_id, 'allergy', x.v, 'imported', a.staff_id
          FROM (SELECT DISTINCT ON (lower(y.v)) y.v FROM (SELECT regexp_replace(btrim(z), '\s+', ' ', 'g') AS v FROM regexp_split_to_table(coalesce(v_h->>'allergy', ''), ';') z) y WHERE length(y.v) >= 2 AND NOT public.allergy_names_none(y.v)) x;
      EXCEPTION WHEN others THEN
        -- Catch internal write errors inside PL/pgSQL so PostgreSQL never logs or surfaces DETAIL ("Failing row contains (...)") with patient fields (r6 P2 #1).
        RAISE EXCEPTION 'ERR_INVALID_INPUT: patient write failed' USING ERRCODE = '22023', DETAIL = '', HINT = '';
      END;
      v_fact_kind := NULL;
    ELSE
      SELECT sm.local_id INTO v_patient_id
        FROM public.source_id_map sm
       WHERE sm.tenant_id = a.tenant_id
         AND sm.source_system = v_b.source_system
         AND sm.entity = 'patients'
         AND sm.source_key_hash = v_patient_hash
         AND sm.state = 'active';
      IF v_patient_id IS NULL THEN
        RAISE EXCEPTION 'ERR_NOT_FOUND: referenced patient not mapped' USING ERRCODE = 'P0002';
      END IF;
      v_patient_id := public.patient_canonical(a.tenant_id, v_patient_id);

      v_fact_id := public.uuid_generate_v7();
      IF v_row.entity = 'balances' THEN
        v_fact_kind := 'balance';
        INSERT INTO public.balance_accounts (tenant_id, patient_id)
        VALUES (a.tenant_id, v_patient_id)
        ON CONFLICT (tenant_id, patient_id) DO NOTHING;

        SELECT ba.id, ba.balance INTO v_acc_id, v_acc_bal
          FROM public.balance_accounts ba
         WHERE ba.tenant_id = a.tenant_id AND ba.patient_id = v_patient_id
         FOR UPDATE;

        INSERT INTO public.balance_entries (
          tenant_id, account_id, branch_id, kind, amount, balance_after,
          vat_settled, source_kind, source_id, command_key, created_by, created_as, created_at
        ) VALUES (
          a.tenant_id, v_acc_id, v_row.branch_id, 'opening_balance', v_row.amount_idr, v_acc_bal + v_row.amount_idr,
          false, 'import_opening_fact', v_fact_id, 'openbal:' || v_fact_id::text, a.staff_id, 'owner', v_cutover_ts
        ) RETURNING id INTO v_local_id;

      ELSIF v_row.entity = 'packages' THEN
        v_fact_kind := 'package';
        -- Recheck that the approved (catalog_version_id, catalog_code) is still an active service version in this tenant (r5 P2 #1).
        SELECT ci.id INTO v_cat_item_id
          FROM public.catalog_versions cv
          JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
         WHERE cv.tenant_id = a.tenant_id
           AND cv.id = v_cat_ver_id
           AND upper(btrim(ci.code)) = v_cat_code
           AND cv.state = 'active'
           AND ci.kind = 'service';
        IF v_cat_item_id IS NULL THEN
          RAISE EXCEPTION 'ERR_NOT_FOUND: active catalog service version not found for opening package' USING ERRCODE = 'P0002';
        END IF;

        INSERT INTO public.packages (
          tenant_id, sold_branch_id, patient_id, is_opening, opening_batch_id, opening_historical_used_count,
          item_id, catalog_version_id, price, min_dp, validity_end, state, created_by, created_as, created_at
        ) VALUES (
          a.tenant_id, v_row.branch_id, v_patient_id, true, p_batch_id, v_hist_used,
          v_cat_item_id, v_cat_ver_id, v_row.amount_idr, 1,
          (v_exp_date::timestamp + time '23:59:59') AT TIME ZONE v_branch_tz,
          'active', a.staff_id, 'owner', v_cutover_ts
        ) RETURNING id INTO v_local_id;

        v_seq := 0;
        FOR v_line IN SELECT l FROM jsonb_array_elements(v_lines) WITH ORDINALITY x(l, o) ORDER BY o LOOP
        SELECT ci.id INTO v_cat_item_id FROM public.catalog_versions cv JOIN public.catalog_items ci ON ci.tenant_id = cv.tenant_id AND ci.id = cv.item_id
         WHERE cv.tenant_id = a.tenant_id AND cv.id = (v_line->>'versionId')::uuid AND upper(btrim(ci.code)) = v_line->>'code' AND cv.state = 'active' AND ci.kind = 'service';
        IF v_cat_item_id IS NULL THEN
          RAISE EXCEPTION 'ERR_NOT_FOUND: active catalog service version not found for opening package' USING ERRCODE = 'P0002';
        END IF;
        v_base_val := (v_line->>'amount')::bigint / (v_line->>'remaining')::int;
        v_rem_mod := (v_line->>'amount')::bigint % (v_line->>'remaining')::int;
        FOR v_i IN 1..(v_line->>'remaining')::int LOOP
          v_seq := v_seq + 1;
          v_sess_val := v_base_val + CASE WHEN v_i <= v_rem_mod THEN 1 ELSE 0 END;
          INSERT INTO public.package_sessions (
            tenant_id, package_id, seq, service_item_id, allocated_value,
            tax_category, tax_basis, vat_base, vat_amount, vat_recognised_amount, state, created_at
          ) VALUES (
            a.tenant_id, v_local_id, v_seq::smallint, v_cat_item_id, v_sess_val,
            'non_object', 'opening_import', v_sess_val, 0, 0, 'available', v_cutover_ts
          );
        END LOOP;
        END LOOP;

      ELSIF v_row.entity = 'booking_dps' THEN
        v_fact_kind := 'booking_dp';
        INSERT INTO public.booking_deposits (
          tenant_id, branch_id, patient_id, is_opening, opening_batch_id,
          method, amount, tax_category, is_pkp_at_receipt, vat_base, vat_amount, vat_recognised_amount,
          cutoff_hours, state, command_key, received_by, received_as, received_at
        ) VALUES (
          a.tenant_id, v_row.branch_id, v_patient_id, true, p_batch_id,
          'transfer', v_row.amount_idr, 'non_object', false, v_row.amount_idr, 0, 0,
          24, 'held', 'opendp:' || v_fact_id::text, a.staff_id, 'owner', v_cutover_ts
        ) RETURNING id INTO v_local_id;

      ELSIF v_row.entity = 'receivables' THEN
        v_fact_kind := 'receivable';
        INSERT INTO public.receivables (
          tenant_id, branch_id, patient_id, is_opening, opening_batch_id,
          amount, collected_amount, written_off_amount, state, command_key, created_by, created_as, created_at
        ) VALUES (
          a.tenant_id, v_row.branch_id, v_patient_id, true, p_batch_id,
          v_row.amount_idr, 0, 0, 'open', 'openar:' || v_fact_id::text, a.staff_id, 'owner', v_cutover_ts
        ) RETURNING id INTO v_local_id;
      ELSIF v_row.entity = 'treatments' THEN
        BEGIN
          INSERT INTO public.patient_old_treatments (tenant_id, branch_id, patient_id, batch_id, treated_on, treatment, performer)
          VALUES (a.tenant_id, v_row.branch_id, v_patient_id, p_batch_id, v_day, v_text, v_who) RETURNING id INTO v_local_id;
        EXCEPTION WHEN others THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: treatment write failed' USING ERRCODE = '22023', DETAIL = '', HINT = '';
        END;
      ELSIF v_row.entity = 'appointments' THEN
        SELECT * INTO k FROM public.import_book(a.tenant_id, a.staff_id, v_row.branch_id, v_patient_id, v_cat_ver_str::uuid, v_text::timestamp, v_who);
        IF k.problem IS NOT NULL THEN -- the book changed since the dry run: nothing of the batch goes in
          RAISE EXCEPTION 'ERR_VERSION_CONFLICT: appointment_row_%', v_row.row_no USING ERRCODE = '55000';
        END IF;
        v_local_id := k.id;
        IF v_e->'data'->>'depositSourceKeyHash' <> '' THEN
          SELECT sm.local_id INTO v_dp FROM public.source_id_map sm WHERE sm.tenant_id = a.tenant_id AND sm.source_system = v_b.source_system AND sm.entity = 'booking_dps'
             AND sm.source_key_hash = v_e->'data'->>'depositSourceKeyHash' AND sm.state = 'active';
          UPDATE public.booking_deposits d SET appointment_id = k.id, catalog_version_id = v_cat_ver_str::uuid
           WHERE d.tenant_id = a.tenant_id AND d.id = v_dp AND d.is_opening AND d.state = 'held' AND d.appointment_id IS NULL AND d.branch_id = v_row.branch_id
             AND public.patient_canonical(a.tenant_id, d.patient_id) = v_patient_id;
          IF NOT FOUND THEN
            RAISE EXCEPTION 'ERR_VERSION_CONFLICT: deposit_row_%', v_row.row_no USING ERRCODE = '55000';
          END IF;
        END IF;
      ELSE
        RAISE EXCEPTION 'ERR_INVALID_INPUT: unsupported entity' USING ERRCODE = '22023';
      END IF;

      IF v_row.entity NOT IN ('treatments','appointments') THEN -- 0514: those carry no money
      INSERT INTO public.import_opening_facts (
        id, tenant_id, batch_id, fact_kind, entity_id, branch_id, effective_date, amount_idr, created_at
      ) VALUES (
        v_fact_id, a.tenant_id, p_batch_id, v_fact_kind, v_local_id, v_row.branch_id, v_b.cutover_date, v_row.amount_idr, v_now
      );

      INSERT INTO public.domain_events (
        tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload
      ) VALUES (
        a.tenant_id, v_row.branch_id, 'OpeningImportApplied', 'import_opening_fact', v_fact_id,
        a.staff_id, 'owner',
        jsonb_build_object('batch_id', p_batch_id, 'fact_id', v_fact_id, 'fact_kind', v_fact_kind)
      );
      v_facts := v_facts + 1;
      END IF;
    END IF;

    INSERT INTO public.source_id_map (
      tenant_id, source_system, entity, source_key_hash,
      canonical_payload_sha256, local_id, batch_id, state, created_at
    ) VALUES (
      a.tenant_id, v_b.source_system, v_row.entity, v_row.source_key_hash,
      v_row.canonical_payload_sha256, v_local_id, p_batch_id, 'active', v_now
    );

    UPDATE public.import_rows
       SET local_id = v_local_id, applied_state = 'applied'
     WHERE tenant_id = a.tenant_id AND id = v_row.id;
    v_applied := v_applied + 1;
    IF v_had_reversed THEN
      v_reimported := v_reimported + 1;
    END IF;
  END LOOP;

  SELECT count(*)::int INTO v_pending_left FROM public.import_rows
   WHERE tenant_id = a.tenant_id AND batch_id = p_batch_id AND applied_state = 'pending';
  IF v_pending_left <> 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: unapplied rows remain in batch' USING ERRCODE = '22023';
  END IF;

  UPDATE public.import_batches
     SET state = 'applied', applied_by = a.staff_id, applied_at = v_now
   WHERE tenant_id = a.tenant_id AND id = p_batch_id;

  PERFORM public.audit_append('settings_change', 'import_batch', p_batch_id, 'success', 'import_batch_applied');
  RETURN jsonb_build_object(
    'batchId', p_batch_id,
    'state', 'applied',
    'appliedCount', v_applied,
    'replayedCount', v_replayed,
    'reimportedAfterReversalCount', v_reimported,
    'factCount', v_facts
  );
END
$function$;--> statement-breakpoint

-- import_rollback (from 0172): the batch takes its own appointments along while nobody touched them
CREATE OR REPLACE FUNCTION public.import_rollback(p_batch_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_b public.import_batches%ROWTYPE;
  v_now timestamptz;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_f record;
  v_be public.balance_entries%ROWTYPE;
  v_acc_bal bigint;
  v_rev integer := 0;
BEGIN
  SELECT * INTO a FROM public._import_owner_actor();
  PERFORM pg_advisory_xact_lock(hashtextextended('ledger_period:' || a.tenant_id::text, 0));
  v_now := clock_timestamp();

  IF v_reason NOT IN ('cutover_correction', 'duplicate_batch', 'mapping_error', 'owner_cancelled') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid rollback reason code' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_b FROM public.import_batches
   WHERE tenant_id = a.tenant_id AND id = p_batch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: import batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_b.state <> 'applied' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: only applied batches may roll back' USING ERRCODE = '55000';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.ledger_periods lp
     WHERE lp.tenant_id = a.tenant_id AND lp.period = to_char(v_b.cutover_date, 'YYYY-MM')
  ) THEN
    RAISE EXCEPTION 'ERR_PERIOD_LOCKED: cutover period is locked' USING ERRCODE = '55000';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.audit_events ae
     WHERE ae.tenant_id = a.tenant_id
       AND ae.action = 'export'
       AND ae.object_kind = 'journal'
       AND ae.outcome = 'success'
       AND ae.reason_code = 'journal_exported'
       AND ae.at >= v_b.applied_at
  ) THEN
    RAISE EXCEPTION 'ERR_JOURNAL_EXPORTED: cannot roll back after official journal export' USING ERRCODE = '55000';
  END IF;

  -- HYG-AUDIT-28 (0172): lock the batch's patients before the checks, so a NIK completion (FOR UPDATE on the patient) and the
  -- rollback serialise; a patient with any revision (a completed NIK, an edit by staff) keeps the batch from rolling back.
  PERFORM 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.opening_batch_id = p_batch_id ORDER BY p.id FOR UPDATE;

  -- Check ALL clinical, billing, and outside-batch financial dependencies on imported patients (r2 P1 #2):
  IF EXISTS (
    SELECT 1 FROM public.patients p
     WHERE p.tenant_id = a.tenant_id AND p.opening_batch_id = p_batch_id
       AND (
         EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = p.id AND ap.id NOT IN (SELECT sm.local_id FROM public.source_id_map sm WHERE sm.tenant_id = a.tenant_id AND sm.batch_id = p_batch_id AND sm.entity = 'appointments' AND sm.state = 'active'))
         OR EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.patient_id = p.id)
         OR EXISTS (SELECT 1 FROM public.invoices inv WHERE inv.tenant_id = a.tenant_id AND inv.patient_id = p.id)
         OR EXISTS (SELECT 1 FROM public.consents co WHERE co.tenant_id = a.tenant_id AND co.patient_id = p.id)
         OR EXISTS (SELECT 1 FROM public.patient_revisions pr WHERE pr.tenant_id = a.tenant_id AND pr.patient_id = p.id)
         OR EXISTS (SELECT 1 FROM public.patient_merges pm WHERE pm.tenant_id = a.tenant_id AND (pm.survivor_id = p.id OR pm.merged_id = p.id))
         OR EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = a.tenant_id AND pk.patient_id = p.id AND pk.opening_batch_id IS DISTINCT FROM p_batch_id)
         OR EXISTS (SELECT 1 FROM public.booking_deposits bd WHERE bd.tenant_id = a.tenant_id AND bd.patient_id = p.id AND bd.opening_batch_id IS DISTINCT FROM p_batch_id)
         OR EXISTS (SELECT 1 FROM public.receivables rv WHERE rv.tenant_id = a.tenant_id AND rv.patient_id = p.id AND rv.opening_batch_id IS DISTINCT FROM p_batch_id)
         OR EXISTS (
           SELECT 1 FROM public.balance_accounts ba
             JOIN public.balance_entries be ON be.tenant_id = ba.tenant_id AND be.account_id = ba.id
            WHERE ba.tenant_id = a.tenant_id AND ba.patient_id = p.id
              AND NOT EXISTS (
                SELECT 1 FROM public.import_opening_facts f2
                 WHERE f2.tenant_id = a.tenant_id
                   AND f2.batch_id = p_batch_id
                   AND f2.fact_kind = 'balance'
                   AND be.source_kind = 'import_opening_fact'
                   AND be.source_id = f2.id
              )
         )
       )
  ) THEN
    RAISE EXCEPTION 'ERR_DOWNSTREAM_ACTIVITY: imported patient already has clinical, billing, or outside-batch financial activity' USING ERRCODE = '55000';
  END IF;

  -- Same-batch balance credits are permitted (r2 P2 #4); null-safe NOT EXISTS catches payment-backed debits (NULL source_kind/source_id; r3 P1 #2):
  IF EXISTS (
    SELECT 1 FROM public.import_opening_facts f
      JOIN public.balance_entries be ON be.tenant_id = f.tenant_id AND be.id = f.entity_id
     WHERE f.tenant_id = a.tenant_id AND f.batch_id = p_batch_id AND f.fact_kind = 'balance'
       AND EXISTS (
         SELECT 1 FROM public.balance_entries be2
          WHERE be2.tenant_id = be.tenant_id AND be2.account_id = be.account_id AND be2.seq > be.seq
            AND NOT EXISTS (
              SELECT 1 FROM public.import_opening_facts f2
               WHERE f2.tenant_id = a.tenant_id
                 AND f2.batch_id = p_batch_id
                 AND f2.fact_kind = 'balance'
                 AND be2.source_kind = 'import_opening_fact'
                 AND be2.source_id = f2.id
            )
       )
  ) THEN
    RAISE EXCEPTION 'ERR_DOWNSTREAM_ACTIVITY: imported balance already used or adjusted' USING ERRCODE = '55000';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.packages pk
     WHERE pk.tenant_id = a.tenant_id AND pk.opening_batch_id = p_batch_id
       AND (
         pk.state <> 'active'
         OR EXISTS (SELECT 1 FROM public.package_sessions ps WHERE ps.tenant_id = pk.tenant_id AND ps.package_id = pk.id AND ps.state <> 'available')
         OR EXISTS (SELECT 1 FROM public.package_substitutions su WHERE su.tenant_id = pk.tenant_id AND su.package_id = pk.id)
       )
  ) THEN
    RAISE EXCEPTION 'ERR_DOWNSTREAM_ACTIVITY: imported package already reserved, redeemed, or modified' USING ERRCODE = '55000';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.booking_deposits bd
     WHERE bd.tenant_id = a.tenant_id AND bd.opening_batch_id = p_batch_id
       AND (bd.state <> 'held' OR bd.appointment_id IS NOT NULL AND bd.appointment_id NOT IN (SELECT sm.local_id FROM public.source_id_map sm WHERE sm.tenant_id = a.tenant_id AND sm.batch_id = p_batch_id AND sm.entity = 'appointments' AND sm.state = 'active'))
  ) THEN
    RAISE EXCEPTION 'ERR_DOWNSTREAM_ACTIVITY: imported booking deposit already matched or decided' USING ERRCODE = '55000';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.receivables rv
     WHERE rv.tenant_id = a.tenant_id AND rv.opening_batch_id = p_batch_id
       AND (rv.state <> 'open' OR rv.collected_amount > 0 OR rv.written_off_amount > 0)
  ) THEN
    RAISE EXCEPTION 'ERR_DOWNSTREAM_ACTIVITY: imported receivable already collected or written off' USING ERRCODE = '55000';
  END IF;

  IF EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = a.tenant_id AND ap.id IN (SELECT sm.local_id FROM public.source_id_map sm WHERE sm.tenant_id = a.tenant_id AND sm.batch_id = p_batch_id AND sm.entity = 'appointments' AND sm.state = 'active') AND (ap.state <> 'booked'
              OR EXISTS (SELECT 1 FROM public.booking_deposits bd WHERE bd.tenant_id = ap.tenant_id AND bd.appointment_id = ap.id AND bd.opening_batch_id IS DISTINCT FROM p_batch_id))) THEN
    RAISE EXCEPTION 'ERR_DOWNSTREAM_ACTIVITY: imported appointment already confirmed, moved, started or paid for' USING ERRCODE = '55000';
  END IF;

  -- Unwind financial facts (balances in descending seq order per r2 P2 #4):
  FOR v_f IN
    SELECT f.id, f.fact_kind, f.entity_id, f.branch_id, f.amount_idr,
           coalesce(be.seq, 0) AS bal_seq
      FROM public.import_opening_facts f
      LEFT JOIN public.balance_entries be ON f.fact_kind = 'balance' AND be.tenant_id = f.tenant_id AND be.id = f.entity_id
     WHERE f.tenant_id = a.tenant_id AND f.batch_id = p_batch_id AND f.reversed_at IS NULL
     ORDER BY bal_seq DESC, f.id DESC
     FOR UPDATE OF f
  LOOP
    IF v_f.fact_kind = 'balance' THEN
      SELECT * INTO v_be FROM public.balance_entries WHERE tenant_id = a.tenant_id AND id = v_f.entity_id;
      SELECT ba.balance INTO v_acc_bal FROM public.balance_accounts ba WHERE ba.tenant_id = a.tenant_id AND ba.id = v_be.account_id FOR UPDATE;
      INSERT INTO public.balance_entries (
        tenant_id, account_id, branch_id, kind, amount, balance_after,
        vat_settled, source_kind, source_id, command_key, created_by, created_as, created_at
      ) VALUES (
        a.tenant_id, v_be.account_id, v_be.branch_id, 'opening_reversal', -v_be.amount, v_acc_bal - v_be.amount,
        false, 'import_opening_fact', v_f.id, 'openbalrev:' || v_f.id::text, a.staff_id, 'owner', v_be.created_at
      );
    ELSIF v_f.fact_kind = 'package' THEN
      UPDATE public.package_sessions
         SET state = 'closed', version = version + 1
       WHERE tenant_id = a.tenant_id AND package_id = v_f.entity_id AND state = 'available';
      UPDATE public.packages
         SET state = 'cancelled', closed_at = v_now, closed_by = a.staff_id, closed_as = 'owner',
             close_reason = 'opening_import_reversed', paid_unused_moved = 0, remainder_cancelled = price
       WHERE tenant_id = a.tenant_id AND id = v_f.entity_id AND state = 'active';
    ELSIF v_f.fact_kind = 'booking_dp' THEN
      UPDATE public.booking_deposits
         SET state = 'opening_reversed', decided_at = received_at, decided_by = a.staff_id, decided_as = 'owner',
             decision_code = 'opening_import_reversed'
       WHERE tenant_id = a.tenant_id AND id = v_f.entity_id AND state = 'held';
    ELSIF v_f.fact_kind = 'receivable' THEN
      UPDATE public.receivables
         SET state = 'opening_reversed'
       WHERE tenant_id = a.tenant_id AND id = v_f.entity_id AND state = 'open';
    END IF;

    UPDATE public.import_opening_facts
       SET reversed_at = v_now
     WHERE tenant_id = a.tenant_id AND id = v_f.id;

    INSERT INTO public.domain_events (
      tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, payload
    ) VALUES (
      a.tenant_id, v_f.branch_id, 'OpeningImportReversed', 'import_opening_fact', v_f.id,
      a.staff_id, 'owner',
      jsonb_build_object('batch_id', p_batch_id, 'fact_id', v_f.id, 'fact_kind', v_f.fact_kind)
    );
    v_rev := v_rev + 1;
  END LOOP;

  -- 0514: the appointments of the batch leave the book, on the clinic's account
  UPDATE public.resource_reservations rr SET active = false WHERE rr.tenant_id = a.tenant_id AND rr.active AND rr.appointment_id IN (SELECT sm.local_id FROM public.source_id_map sm WHERE sm.tenant_id = a.tenant_id AND sm.batch_id = p_batch_id AND sm.entity = 'appointments' AND sm.state = 'active');
  UPDATE public.appointments ap SET state = 'cancelled', cancel_cause = 'clinic', state_reason = 'Impor dibatalkan', state_changed_at = v_now, state_changed_by = a.staff_id
   WHERE ap.tenant_id = a.tenant_id AND ap.id IN (SELECT sm.local_id FROM public.source_id_map sm WHERE sm.tenant_id = a.tenant_id AND sm.batch_id = p_batch_id AND sm.entity = 'appointments' AND sm.state = 'active');

  -- Retire imported patients via one-way opening_reversed = true (r2 P1 #2; zero deletes, hidden from active reads):
  UPDATE public.patients
     SET opening_reversed = true
   WHERE tenant_id = a.tenant_id AND opening_batch_id = p_batch_id AND NOT opening_reversed;

  UPDATE public.source_id_map
     SET state = 'reversed', reversed_at = v_now
   WHERE tenant_id = a.tenant_id AND batch_id = p_batch_id AND state = 'active';

  UPDATE public.import_rows
     SET applied_state = 'reversed'
   WHERE tenant_id = a.tenant_id AND batch_id = p_batch_id AND applied_state = 'applied';

  UPDATE public.import_batches
     SET state = 'rolled_back', rolled_back_by = a.staff_id, rolled_back_at = v_now, rollback_reason = v_reason
   WHERE tenant_id = a.tenant_id AND id = p_batch_id;

  PERFORM public.audit_append('settings_change', 'import_batch', p_batch_id, 'success', 'import_batch_rolled_back');
  RETURN jsonb_build_object('batchId', p_batch_id, 'state', 'rolled_back', 'reversedFacts', v_rev);
END
$$;--> statement-breakpoint

-- dashboard_kpi (from 0347): K10 and K11: a patient of the old system is a returning patient
CREATE OR REPLACE FUNCTION public.dashboard_kpi(p_kpi text, p_from date, p_to date, p_branch uuid DEFAULT NULL, p_detail boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  -- 07 "Dashboards": owner, admin pusat, manager (own branch), finance full; auditor read; marketing K13; purchasing and pharmacist K18;
  -- central CS K13 (PR-33e). K5 keeps the sub-ledger readers' roles (owner, finance, auditor).
  v_roles text[] := CASE p_kpi
    WHEN 'k5' THEN ARRAY['owner','finance','auditor']
    WHEN 'k13' THEN ARRAY['owner','admin_pusat','manager','finance','auditor','central_cs','marketing']
    WHEN 'k14' THEN ARRAY['owner','admin_pusat','manager','finance','auditor','central_cs','marketing']
    WHEN 'k18' THEN ARRAY['owner','admin_pusat','manager','finance','auditor','purchasing','pharmacist']
    ELSE ARRAY['owner','admin_pusat','manager','finance','auditor'] END;
  a record;
  t uuid;
  v_now timestamptz := clock_timestamp();
  v_extra jsonb;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  IF p_kpi IS NULL OR p_kpi NOT IN ('k1','k2','k3','k4','k5','k6','k7','k8','k9','k10','k11','k12','k13','k14','k15','k16','k17','k18') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kpi' USING ERRCODE = '22023';
  END IF;
  a := public.dashboard_actor(v_roles, p_branch);
  t := a.tenant_id;
  PERFORM public.subledger_period_ok(p_from, p_to);
  -- every instant whose local day can be in [p_from, p_to] in any time zone (0186, kpi_k2_facts): an index range; the exact local day decides below
  v_lo := (p_from - 1)::timestamp AT TIME ZONE 'UTC';
  v_hi := (p_to + 2)::timestamp AT TIME ZONE 'UTC';
  CREATE TEMP TABLE IF NOT EXISTS pg_temp.dash_f (branch_id uuid, day date, dim text, amount bigint, money boolean, source_kind text, source_id uuid,
                                                  grp1 text, grp2 text, refs jsonb) ON COMMIT DROP;
  TRUNCATE pg_temp.dash_f;

  -- K1 Uang masuk: payments received (not simulated, not balance usage) − cash refunds (the cash entry of a paid refund, a refunded DP);
  -- by payment / refund local date, branch where paid
  IF p_kpi = 'k1' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT f.branch_id, f.day, f.dim, f.amount, true, f.source_kind, f.source_id, NULL, NULL FROM public.kpi_k1_facts(t, p_from, p_to) f;
  END IF;

  -- K2 Layanan selesai (and the K2 part of K7): the delivered net value the sub-ledger already derives at performance (a counted single
  -- treatment's line, a handed product's line, a charged consultation fee; T-104) + redeemed package sessions at their VAT-exclusive
  -- allocated value (BILL-7), by performance local date, executing branch.
  -- 0186: only the performances of [p_from, p_to] are read (subledger_performance).
  IF p_kpi IN ('k2','k7') THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT f.branch_id, f.day, f.dim, f.amount, true, f.source_kind, f.source_id, NULL, NULL FROM public.kpi_k2_facts(t, p_from, p_to) f;
  END IF;

  -- K3 Penjualan: lines of issued invoices after discount, excl. VAT (frozen at issue), by issue local date, selling branch; − the cancelled
  -- unpaid package remainder (net share) in the month of the close; − refunded sale value (net of reversed VAT) in the month of the refund.
  -- A voided invoice is excluded entirely.
  IF p_kpi = 'k3' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, (i.issued_at AT TIME ZONE b.timezone)::date, CASE WHEN pk.id IS NULL THEN 'line' ELSE 'package' END,
           l.line_total - l.vat_amount, true, 'invoice_line', l.id, NULL, NULL
      FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
      JOIN public.branches b ON b.tenant_id = l.tenant_id AND b.id = l.branch_id
      LEFT JOIN public.packages pk ON pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id
     WHERE l.tenant_id = t AND i.issued_at >= v_lo AND i.issued_at < v_hi
    UNION ALL
    SELECT pk.sold_branch_id, public.tax_local_date(t, pk.closed_at, pk.sold_branch_id), 'cancelled_remainder',
           -((pk.remainder_cancelled * (l.line_total - l.vat_amount)) / l.line_total), true, 'package', pk.id, NULL, NULL
      FROM public.packages pk JOIN public.invoice_lines l ON l.tenant_id = pk.tenant_id AND l.id = pk.invoice_line_id
      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
     WHERE pk.tenant_id = t AND pk.remainder_cancelled > 0 AND l.line_total > 0 AND pk.closed_at >= v_lo AND pk.closed_at < v_hi
    UNION ALL
    -- 0313: the unpaid part of an item taken off a bill, by the day it was taken off, as in report_sale_facts (its paid part is the refund below)
    SELECT l.branch_id, public.tax_local_date(t, k.taken_at, l.branch_id), 'cancelled_remainder',
           -((k.cancelled_amount * (l.line_total - l.vat_amount)) / l.line_total), true, 'invoice_line_take_off', k.id, NULL, NULL
      FROM public.invoice_line_take_offs k JOIN public.invoice_lines l ON l.tenant_id = k.tenant_id AND l.id = k.invoice_line_id
      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
     WHERE k.tenant_id = t AND k.cancelled_amount > 0 AND l.line_total > 0 AND k.taken_at >= v_lo AND k.taken_at < v_hi
    UNION ALL
    SELECT l.branch_id, public.tax_local_date(t, r.paid_at, l.branch_id), 'refund', -(r.amount - r.vat_reversed), true, 'refund', r.id, NULL, NULL
      FROM public.refunds r JOIN public.invoice_lines l ON l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id
      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
     WHERE r.tenant_id = t AND r.state = 'paid' AND r.paid_at >= v_lo AND r.paid_at < v_hi;
  END IF;

  -- K4 Piutang at p_to (Panel 2 decision 1 (b)): open patient receivables (amount − collections − write-offs up to p_to), aged from
  -- the oldest bill they hold (0235, LEDGER-33; an opening balance from its own date; receivables.created_at for a p_to before kpi_definition_since); plus the unpaid part of lines on issued invoices of visits closed by p_to, aged from invoices.issued_at.
  -- Unpaid package remainders and in-progress visits are excluded. dim = aging bucket (0-30, 31-60, 61-90, >90 days at p_to); branch of the
  -- invoice / receivable. r3 (review 3ba1bf52 F2; Sol 2026-11-20): every subtraction is a DATED fact up to p_to, so a later fact never
  -- changes an earlier report — real allocations (created_at), applied deposits (decided_at), conversions (the receivable's created_at), and
  -- a cancellation by its writer's dated fact. One writer of a closed visit line's cancelled_amount (0121 interrupted_to_balance,
  -- addition branch) posts balance_entries 'from_interrupted_treatment' with source = the execution of the line's plan item on this visit;
  -- its created_at dates the cancellation (package_close_do cancels a package line or a substitution difference line, neither a visit line).
  -- 0252: Batalkan Item (invoice_line_take_off) is the second writer; each take-off is dated by its own taken_at, several may stand on one line.
  -- A cancelled_amount no dated fact explains is never valued: K4 is then incomplete (no total, no aging; extra.undated_cancellations).
  IF p_kpi = 'k4' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH lc AS (
      SELECT l.id AS line_id, l.cancelled_amount,
             (SELECT min(b.created_at) FROM public.treatment_executions e
                JOIN public.balance_entries b ON b.tenant_id = e.tenant_id AND b.kind = 'from_interrupted_treatment' AND b.source_kind = 'treatment_execution' AND b.source_id = e.id
               WHERE e.tenant_id = l.tenant_id AND e.visit_id = i.visit_id AND e.plan_item_id = l.plan_item_id) AS cancelled_at
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
       WHERE l.tenant_id = t AND l.cancelled_amount > 0 AND l.plan_item_id IS NOT NULL AND i.visit_id IS NOT NULL),
    -- 0187: `at <= p_to` in a branch is `at` before the end of p_to there; each subtraction is summed once per line / receivable
    bt AS (SELECT b.id, b.timezone AS tz, (p_to + 1)::timestamp AT TIME ZONE b.timezone AS till FROM public.branches b WHERE b.tenant_id = t),
    tk AS (SELECT k.invoice_line_id AS id, sum(k.cancelled_amount) AS s, coalesce(sum(k.cancelled_amount) FILTER (WHERE k.taken_at < b.till), 0) AS till
             FROM public.invoice_line_take_offs k JOIN bt b ON b.id = k.branch_id WHERE k.tenant_id = t GROUP BY 1),
    rv AS (SELECT r.id, r.branch_id, r.created_at, r.amount, b.tz,
                  CASE WHEN p_to >= public.kpi_definition_since('k4') THEN
                    CASE WHEN r.is_opening THEN (SELECT min(f.effective_date) FROM public.import_opening_facts f WHERE f.tenant_id = r.tenant_id AND f.entity_id = r.id)
                         ELSE (SELECT min((i.issued_at AT TIME ZONE b.tz)::date) FROM public.receivable_lines rl JOIN public.invoice_lines il ON il.tenant_id = rl.tenant_id AND il.id = rl.invoice_line_id
                                 JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id WHERE rl.tenant_id = r.tenant_id AND rl.receivable_id = r.id) END END AS billed
             FROM public.receivables r JOIN bt b ON b.id = r.branch_id WHERE r.tenant_id = t AND r.created_at < b.till AND r.state <> 'opening_reversed'), -- 0245: a debt of an import that was undone was never owed, as in the receivables ledger
    co AS (SELECT c.receivable_id AS id, sum(c.amount) AS s FROM public.receivable_collections c JOIN bt b ON b.id = c.branch_id
            WHERE c.tenant_id = t AND c.received_at < b.till GROUP BY 1),
    wo AS (SELECT w.receivable_id AS id, sum(w.amount) AS s FROM public.write_offs w JOIN bt b ON b.id = w.branch_id
            WHERE w.tenant_id = t AND w.created_at < b.till GROUP BY 1),
    pd AS (SELECT pa.invoice_line_id AS id, sum(pa.amount) AS s FROM public.payment_allocations pa JOIN bt b ON b.id = pa.branch_id
            WHERE pa.tenant_id = t AND pa.invoice_line_id IS NOT NULL AND NOT pa.is_simulated AND pa.created_at < b.till GROUP BY 1),
    dp AS (SELECT d.applied_line_id AS id, sum(d.amount) AS s FROM public.booking_deposits d JOIN bt b ON b.id = d.branch_id
            WHERE d.tenant_id = t AND d.applied_line_id IS NOT NULL AND d.state = 'applied' AND d.decided_at < b.till GROUP BY 1),
    rc AS (SELECT rl.invoice_line_id AS id, sum(rl.amount) AS s FROM public.receivable_lines rl JOIN rv ON rv.id = rl.receivable_id WHERE rl.tenant_id = t GROUP BY 1),
    x AS (
      SELECT rv.branch_id, least(rv.billed, (rv.created_at AT TIME ZONE rv.tz)::date) AS day, 'receivable'::text AS sk, rv.id AS sid,
             rv.amount - coalesce(co.s, 0) - coalesce(wo.s, 0) AS owed
        FROM rv LEFT JOIN co ON co.id = rv.id LEFT JOIN wo ON wo.id = rv.id
      UNION ALL
      SELECT l.branch_id, (i.issued_at AT TIME ZONE lb.tz)::date, CASE WHEN l.cancelled_amount > coalesce(tk.s, 0) AND lc.cancelled_at IS NULL THEN 'undated' ELSE 'invoice_line' END, l.id,
             l.line_total - coalesce(tk.till, 0) - CASE WHEN lc.cancelled_at < lb.till THEN l.cancelled_amount - coalesce(tk.s, 0) ELSE 0 END - coalesce(pd.s, 0) - coalesce(dp.s, 0) - coalesce(rc.s, 0)
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
        JOIN public.visits v ON v.tenant_id = i.tenant_id AND v.id = i.visit_id
        JOIN bt vb ON vb.id = v.branch_id AND v.closed_at < vb.till
        JOIN bt lb ON lb.id = l.branch_id
        LEFT JOIN lc ON lc.line_id = l.id LEFT JOIN tk ON tk.id = l.id LEFT JOIN pd ON pd.id = l.id LEFT JOIN dp ON dp.id = l.id LEFT JOIN rc ON rc.id = l.id
       WHERE l.tenant_id = t
         AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id))
    SELECT x.branch_id, x.day, CASE WHEN x.sk = 'undated' THEN 'undated' WHEN p_to - x.day <= 30 THEN '0-30' WHEN p_to - x.day <= 60 THEN '31-60' WHEN p_to - x.day <= 90 THEN '61-90' ELSE '>90' END,
           x.owed, true, x.sk, x.sid, NULL, NULL, NULL::jsonb
      FROM x WHERE x.owed > 0 OR x.sk = 'undated';
  END IF;

  -- K5 Kewajiban prabayar at p_to: paid-not-delivered + package liability + patient balance + booking DP, from the T-104 sub-ledger
  -- movements up to p_to (branch view = where the liability arose); expiry slice: the package liability of packages whose validity ends
  -- within 30 days after p_to; `incomplete` rows count movements inside a pre-cutover residue (the roll-forward's completeness rule).
  IF p_kpi = 'k5' THEN
    -- 0187: only these four ledgers are computed; without p_detail one row per (branch, ledger, package), dated p_to, is kept
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH m AS MATERIALIZED (
      SELECT x.* FROM public.subledger_movements(t, ARRAY['paid_not_delivered','package_liability','patient_balance','booking_dp']) x WHERE x.day <= p_to)
    SELECT m.branch_id, m.day, m.ledger, m.amount, true, m.source_kind, m.source_id, m.object_kind, m.object_id::text, NULL::jsonb FROM m WHERE p_detail
    UNION ALL
    SELECT m.branch_id, p_to, m.ledger, sum(m.amount)::bigint, true, NULL, NULL, m.object_kind, CASE WHEN m.ledger = 'package_liability' THEN m.object_id END::text, NULL
      FROM m WHERE NOT p_detail GROUP BY m.branch_id, m.ledger, m.object_kind, CASE WHEN m.ledger = 'package_liability' THEN m.object_id END
    UNION ALL
    SELECT m.branch_id, m.day, 'incomplete', 1, false, m.source_kind, m.source_id, NULL, NULL, NULL FROM m WHERE m.incomplete;
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT f.branch_id, f.day, 'packages_expiring_30', f.amount, false, f.source_kind, f.source_id, f.grp1, f.grp2
      FROM pg_temp.dash_f f JOIN public.packages pk ON pk.tenant_id = t AND pk.id = f.grp2::uuid
     WHERE f.dim = 'package_liability' AND f.grp1 = 'package' AND pk.state = 'active'
       AND public.tax_local_date(t, pk.validity_end, pk.sold_branch_id) > p_to AND public.tax_local_date(t, pk.validity_end, pk.sold_branch_id) <= p_to + 30;
  END IF;

  -- K6 Paket kedaluwarsa ke saldo: paid-unused value moved to balance at expiry, by close local date, selling branch
  IF p_kpi = 'k6' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT pk.sold_branch_id, public.tax_local_date(t, pk.closed_at, pk.sold_branch_id), 'expired_to_balance', pk.paid_unused_moved, true, 'package', pk.id, NULL, NULL
      FROM public.packages pk WHERE pk.tenant_id = t AND pk.state = 'expired' AND pk.paid_unused_moved > 0 AND pk.closed_at >= v_lo AND pk.closed_at < v_hi;
  END IF;

  -- K7 Kontribusi = K2 − material cost − product cost (moving-average movement values) − performer commission (entitlements and their
  -- adjustments), executing branch. Flags (counts, not money): `estimasi` = a bulk-estimated consumption line (0079), `uncosted` = a
  -- movement valued without a known cost (A-13: "biaya belum lengkap"), never shown as zero cost.
  IF p_kpi = 'k7' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT m.branch_id, public.tax_local_date(t, m.created_at, m.branch_id), CASE m.kind WHEN 'consume' THEN 'material_cost' ELSE 'product_cost' END,
           v.value, true, 'stock_movement', m.id, NULL, NULL
      FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
     WHERE m.tenant_id = t AND m.created_at >= v_lo AND m.created_at < v_hi AND (m.kind = 'consume' AND m.source_kind = 'material_consumption' OR m.kind = 'dispense' AND m.source_kind = 'dispensing')
    UNION ALL
    SELECT m.branch_id, public.tax_local_date(t, m.created_at, m.branch_id), 'uncosted', 1, false, 'stock_movement', m.id, NULL, NULL
      FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
     WHERE m.tenant_id = t AND m.created_at >= v_lo AND m.created_at < v_hi AND v.uncosted_qty <> 0
       AND (m.kind = 'consume' AND m.source_kind = 'material_consumption' OR m.kind = 'dispense' AND m.source_kind = 'dispensing')
    UNION ALL
    SELECT c.branch_id, public.tax_local_date(t, c.consumed_at, c.branch_id), 'estimasi', 1, false, 'material_consumption_line', x.id, NULL, NULL
      FROM public.material_consumption_lines x JOIN public.material_consumptions c ON c.tenant_id = x.tenant_id AND c.id = x.consumption_id
     WHERE x.tenant_id = t AND x.estimated AND c.consumed_at >= v_lo AND c.consumed_at < v_hi
    UNION ALL
    SELECT e.branch_id, public.tax_local_date(t, e.accrued_at, e.branch_id), 'performer_commission', -e.amount, true, 'commission_entitlement', e.id, NULL, NULL
      FROM public.commission_entitlements e JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
     WHERE e.tenant_id = t AND e.accrued_at >= v_lo AND e.accrued_at < v_hi AND c.contribution_type IN ('performer','assistant')
    UNION ALL
    SELECT x.branch_id, public.tax_local_date(t, x.adjusted_at, x.branch_id), 'performer_commission', -x.amount, true, 'commission_adjustment', x.id, NULL, NULL
      FROM public.commission_adjustments x JOIN public.commission_entitlements e ON e.tenant_id = x.tenant_id AND e.id = x.entitlement_id
      JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
     WHERE x.tenant_id = t AND x.adjusted_at >= v_lo AND x.adjusted_at < v_hi AND c.contribution_type IN ('performer','assistant');
  END IF;

  -- K8 Konsultasi jadi pembelian: consultation visits (a consultation-fee decision exists) and those waived by a qualifying purchase on
  -- that visit (BILL-4); visit check-in local date, visit branch
  IF p_kpi = 'k8' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT v.branch_id, public.tax_local_date(t, v.checked_in_at, v.branch_id), d.dim, 1, false, 'visit', v.id, NULL, NULL
      FROM public.consultation_fees f JOIN public.visits v ON v.tenant_id = f.tenant_id AND v.id = f.visit_id
      CROSS JOIN LATERAL (SELECT 'consultation' UNION ALL SELECT 'purchase' WHERE f.state = 'waived' AND f.waiver = 'purchase') d(dim)
     WHERE f.tenant_id = t AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi;
  END IF;

  -- K9 Rencana dipilih: plan items recommended (not removed) by recommendation local date, plan item branch; count and value (the branch
  -- price effective at the recommendation, else the version's normal price, × quantity); selected = on a confirmed selection within
  -- 30 / 60 / 90 days
  IF p_kpi = 'k9' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    WITH r AS (
      SELECT p.id, p.branch_id, public.tax_local_date(t, p.created_at, p.branch_id) AS day,
             p.qty * coalesce((SELECT bp.price FROM public.branch_prices bp WHERE bp.tenant_id = p.tenant_id AND bp.branch_id = p.branch_id AND bp.item_id = cv.item_id
                                  AND bp.state = 'active' AND bp.effective_from <= p.created_at ORDER BY bp.effective_from DESC LIMIT 1), cv.normal_price) AS value,
             (SELECT min(public.tax_local_date(t, s.confirmed_at, p.branch_id)) FROM public.selection_items si
                JOIN public.selections s ON s.tenant_id = si.tenant_id AND s.id = si.selection_id AND s.confirmed_at IS NOT NULL
               WHERE si.tenant_id = p.tenant_id AND si.plan_item_id = p.id) AS sel_day
        FROM public.plan_items p JOIN public.catalog_versions cv ON cv.tenant_id = p.tenant_id AND cv.id = p.catalog_version_id
       WHERE p.tenant_id = t AND p.created_at >= v_lo AND p.created_at < v_hi AND p.removed_at IS NULL)
    SELECT r.branch_id, r.day, d.dim, d.amount, false, 'plan_item', r.id, NULL, NULL
      FROM r CROSS JOIN LATERAL (
        SELECT 'recommended_count', 1::bigint UNION ALL SELECT 'recommended_value', r.value
        UNION ALL SELECT 'selected_' || w || '_count', 1 FROM unnest(ARRAY[30,60,90]) w WHERE r.sel_day IS NOT NULL AND r.sel_day - r.day <= w
        UNION ALL SELECT 'selected_' || w || '_value', r.value FROM unnest(ARRAY[30,60,90]) w WHERE r.sel_day IS NOT NULL AND r.sel_day - r.day <= w) d(dim, amount);
  END IF;

  -- K10 / K11: visits of the canonical patient (merges followed); the first visit in the tenant is "new". K11: new patients of the period
  -- with a completed (closed) later visit within the SET-22 second-visit window in force at the first visit (D-06), first-visit branch.
  IF p_kpi IN ('k10','k11') THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    -- 0187: only the patients with a visit in the window, with every visit of theirs (the merged records too): the first visit and the
    -- earliest completed later day decide
    WITH p AS (SELECT DISTINCT public.patient_canonical(t, x.patient_id) AS cp FROM (
                 SELECT DISTINCT y.patient_id FROM public.visits y JOIN public.branches b ON b.tenant_id = y.tenant_id AND b.id = y.branch_id
                  WHERE y.tenant_id = t AND y.checked_in_at >= v_lo AND y.checked_in_at < v_hi AND (y.checked_in_at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to) x),
         r AS (SELECT p.cp, p.cp AS pid FROM p WHERE public.patient_canonical(t, p.cp) = p.cp
               UNION ALL
               SELECT p.cp, m.merged_id FROM p JOIN public.patient_merges m ON m.tenant_id = t AND m.survivor_id = p.cp AND m.undone_at IS NULL),
         v AS (SELECT x.id, x.branch_id, x.checked_in_at, x.closed_at, (x.checked_in_at AT TIME ZONE b.timezone)::date AS day, r.cp
                 FROM r JOIN public.visits x ON x.tenant_id = t AND x.patient_id = r.pid JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id),
         o AS (SELECT v.*, row_number() OVER (PARTITION BY v.cp ORDER BY v.checked_in_at, v.id) AS n FROM v),
         s AS (SELECT o.cp, min(o.day) AS day FROM o WHERE o.n > 1 AND o.closed_at IS NOT NULL GROUP BY o.cp)
    SELECT o.branch_id, o.day, CASE WHEN o.n = 1 AND NOT EXISTS (SELECT 1 FROM r JOIN public.patients p ON p.tenant_id = t AND p.id = r.pid AND p.opening_batch_id IS NOT NULL AND NOT p.opening_reversed WHERE r.cp = o.cp) THEN 'new' ELSE 'returning' END, 1, false, 'visit', o.id, NULL, NULL FROM o WHERE p_kpi = 'k10' AND o.day BETWEEN p_from AND p_to
    UNION ALL
    SELECT o.branch_id, o.day, d.dim, 1, false, 'visit', o.id, NULL, NULL
      FROM o LEFT JOIN s ON s.cp = o.cp CROSS JOIN LATERAL (
        SELECT 'new' UNION ALL
        SELECT 'second_visit' WHERE s.day - o.day <= coalesce((public.setting_value_at('SET-22', NULL, o.checked_in_at) ->> 'kunjungan_kedua')::integer, 60)) d(dim)
     WHERE p_kpi = 'k11' AND o.n = 1 AND NOT EXISTS (SELECT 1 FROM r JOIN public.patients p ON p.tenant_id = t AND p.id = r.pid AND p.opening_batch_id IS NOT NULL AND NOT p.opening_reversed WHERE r.cp = o.cp) AND o.day BETWEEN p_from AND p_to;
  END IF;

  -- K12 Tidak datang / batal < 24 jam (Panel 2 decision 2 (b)): appointments by start local date, booking branch. Numerator = no_show + a
  -- cancel less than 24 hours before the start (fixed KPI window, not SET-10). Denominator = the appointments that stayed on the book: not
  -- rescheduled, not cancelled 24 hours or more before the start, not an expired hold (held).
  -- 0235 (rulebook 20, amends DEC-121): an appointment the clinic cancelled is in neither, at any time before the start; it is its own dim, clinic_cause
  -- (Kendala klinik) or doctor_decision (Keputusan dokter). A cancellation without a stored cause counts as before.
  IF p_kpi = 'k12' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT ap.branch_id, public.tax_local_date(t, ap.starts_at, ap.branch_id), d.dim, 1, false, 'appointment', ap.id, NULL, NULL
      FROM public.appointments ap CROSS JOIN LATERAL (
        SELECT 'booked' WHERE ap.cancel_cause IS NULL UNION ALL
        SELECT 'no_show' WHERE ap.state = 'no_show' UNION ALL
        SELECT 'late_cancel' WHERE ap.state = 'cancelled' AND ap.cancel_cause IS NULL
            AND NOT EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.decision_code = 'visited_not_served') UNION ALL
        SELECT CASE ap.cancel_cause WHEN 'doctor' THEN 'doctor_decision' ELSE 'clinic_cause' END WHERE ap.cancel_cause IS NOT NULL) d(dim)
     WHERE ap.tenant_id = t AND ap.starts_at >= v_lo AND ap.starts_at < v_hi AND ap.state NOT IN ('rescheduled','held')
       AND NOT (ap.state = 'cancelled' AND ap.cancel_cause IS NULL AND ap.state_changed_at <= ap.starts_at - interval '24 hours');
  END IF;

  -- K14 Respons lead (Panel 2 decision 3 (a)): leads created inside the branch's opening hours (branch_is_open: weekly hours minus
  -- closures), by creation local date, lead branch; minutes to first response. Median and both on-time shares in `extra`: within 15 minutes
  -- (Appendix A literal) and within SET-20 (tenant SLA at creation). A lead without a branch or a response yet is counted as unanswered.
  -- r3 (review 3ba1bf52 F7) / r4 (re-review 3dcdb005 #2): amount = elapsed MICROSECONDS internally (timestamptz precision, lossless), so
  -- the thresholds compare exactly (<= 900 s, <= SET-20 × 60 s) and the median is taken before rounding; the public unit of the K14 amounts
  -- (by_dim / by_branch / rows) stays SECONDS (fraction kept), converted once at serialization; minutes only for display.
  IF p_kpi = 'k14' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, public.tax_local_date(t, l.created_at, l.branch_id), CASE WHEN l.first_response_at IS NULL THEN 'unanswered' ELSE 'answered' END,
           CASE WHEN l.first_response_at IS NULL THEN NULL ELSE (extract(epoch FROM l.first_response_at - l.created_at) * 1000000)::bigint END, false, 'lead', l.id,
           coalesce((public.setting_value_at('SET-20', NULL, l.created_at))::text, '15'), NULL
      FROM public.leads l WHERE l.tenant_id = t AND l.created_at >= v_lo AND l.created_at < v_hi AND l.branch_id IS NOT NULL AND public.branch_is_open(l.branch_id, l.created_at);
  END IF;

  -- K15 Utilisasi performer (Panel 2 decision 4 (b)): per performer and branch-local day, the union of booked intervals (appointments not
  -- cancelled, rescheduled, no-show or an expired hold) and executed intervals (finished counted executions), clipped to the day, ÷ rostered
  -- work minutes less breaks, leave dates excluded (target_scorecard's roster rule, 0103). Rows: dim `covered` / `rostered` minutes, grp1 =
  -- performer staff id. lazy: interval union in SQL per performer-day; a range_agg (PG14+) rewrite if it shows up in a measured read.
  -- r3 (review 3ba1bf52 F4/F6) / r4 (re-review 3dcdb005 #1): the roster is the branch's PERFORMERS only — a staff member for whom
  -- booking_eligible (0061: a role row without a named `assists` demotion, or a named performs / supervised row within the delegation
  -- floor) holds for at least one service version IN EFFECT on the shift's local date (from its activation, coalesce(decided_at,
  -- created_at), until the next active version's) of an item the branch offers (branch_services, the booking rule's offer; it keeps
  -- no history, so today's offer — lazy: a dated offer table if branch menus start changing mid-period). Idle eligible staff count; a
  -- staff member who only assists, a cashier or a manager is not performer capacity. Each row keeps its normalized minutes once;
  -- the contributing appointments / executions / shifts ride along as non-additive `refs` metadata.
  IF p_kpi = 'k15' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH perf AS (
      SELECT DISTINCT s.branch_id, s.staff_id, s.shift_date FROM public.staff_shifts s
        JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id
       WHERE s.tenant_id = t AND s.shift_date BETWEEN p_from AND p_to
         AND EXISTS (SELECT 1 FROM public.branch_services bs
                       JOIN public.catalog_items i ON i.tenant_id = bs.tenant_id AND i.id = bs.item_id AND i.kind = 'service'
                       JOIN public.catalog_versions v ON v.tenant_id = bs.tenant_id AND v.item_id = bs.item_id AND v.state IN ('active','superseded')
                      WHERE bs.tenant_id = t AND bs.branch_id = s.branch_id
                        AND coalesce(v.decided_at, v.created_at) < ((s.shift_date + 1)::timestamp AT TIME ZONE b.timezone)
                        AND NOT EXISTS (SELECT 1 FROM public.catalog_versions nx
                                         WHERE nx.tenant_id = v.tenant_id AND nx.item_id = v.item_id AND nx.version > v.version AND nx.state IN ('active','superseded')
                                           AND coalesce(nx.decided_at, nx.created_at) <= (s.shift_date::timestamp AT TIME ZONE b.timezone))
                        AND public.booking_eligible(t, s.branch_id, v.id, v.category, s.staff_id))),
    iv AS (
      SELECT ap.branch_id, ap.performer_staff_id AS staff, ap.starts_at AS s, ap.ends_at AS e, 'appointment'::text AS sk, ap.id AS sid
        FROM public.appointments ap WHERE ap.tenant_id = t AND ap.starts_at < v_hi AND ap.ends_at >= v_lo AND ap.state IN ('booked','confirmed','arrived')
      UNION ALL
      SELECT e.branch_id, e.performer_staff_id, e.started_at, e.finished_at, 'treatment_execution', e.id
        FROM public.treatment_executions e WHERE e.tenant_id = t AND e.state = 'finished' AND e.counted AND e.finished_at > e.started_at
         AND e.started_at < v_hi AND e.finished_at >= v_lo),
    dd AS (
      SELECT iv.branch_id, iv.staff, iv.sk, iv.sid, d::date AS day,
             greatest(iv.s, (d::date)::timestamp AT TIME ZONE b.timezone) AS s,
             least(iv.e, ((d::date) + 1)::timestamp AT TIME ZONE b.timezone) AS e
        FROM iv JOIN public.branches b ON b.tenant_id = t AND b.id = iv.branch_id
        CROSS JOIN LATERAL generate_series((iv.s AT TIME ZONE b.timezone)::date, ((iv.e - interval '1 microsecond') AT TIME ZONE b.timezone)::date, interval '1 day') d
       WHERE (iv.s AT TIME ZONE b.timezone)::date <= p_to AND ((iv.e - interval '1 microsecond') AT TIME ZONE b.timezone)::date >= p_from),
    ord AS (SELECT dd.*, max(dd.e) OVER (PARTITION BY dd.branch_id, dd.staff, dd.day ORDER BY dd.s, dd.e ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prev_e FROM dd),
    grp AS (SELECT ord.*, sum(CASE WHEN ord.prev_e IS NULL OR ord.s > ord.prev_e THEN 1 ELSE 0 END)
                            OVER (PARTITION BY ord.branch_id, ord.staff, ord.day ORDER BY ord.s, ord.e ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS g FROM ord),
    merged AS (SELECT grp.branch_id, grp.staff, grp.day, min(grp.s) AS s, max(grp.e) AS e FROM grp GROUP BY grp.branch_id, grp.staff, grp.day, grp.g)
    SELECT m.branch_id, m.day, 'covered', (sum(extract(epoch FROM m.e - m.s)) / 60)::bigint, false, 'performer_day', NULL::uuid, m.staff::text, NULL::text,
           (SELECT jsonb_agg(DISTINCT jsonb_build_object('source_kind', d.sk, 'source_id', d.sid)) FROM dd d
             WHERE d.branch_id = m.branch_id AND d.staff = m.staff AND d.day = m.day)
      FROM merged m GROUP BY m.branch_id, m.day, m.staff
    UNION ALL
    SELECT s.branch_id, s.shift_date, 'rostered',
           sum(CASE WHEN s.kind = 'work' THEN 1 ELSE -1 END
               * (extract(epoch FROM public.roster_instant(s.shift_date, s.ends, b.timezone) - public.roster_instant(s.shift_date, s.starts, b.timezone)))::bigint / 60)::bigint,
           false, 'performer_day', NULL::uuid, s.staff_id::text, NULL::text,
           jsonb_agg(jsonb_build_object('source_kind', 'staff_shift', 'source_id', s.id) ORDER BY s.starts, s.id)
      FROM public.staff_shifts s JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id
      JOIN perf ON perf.branch_id = s.branch_id AND perf.staff_id = s.staff_id AND perf.shift_date = s.shift_date
     WHERE s.tenant_id = t
       AND NOT EXISTS (SELECT 1 FROM public.staff_leave lv WHERE lv.tenant_id = s.tenant_id AND lv.staff_id = s.staff_id AND lv.cancelled_at IS NULL
                         AND s.shift_date BETWEEN lv.from_date AND lv.to_date)
     GROUP BY s.branch_id, s.shift_date, s.staff_id;
  END IF;

  -- K13 Konversi lead: leads by creation local date, lead branch; stages reached (booked, arrived, paid = converted); group 1 = source,
  -- group 2 = assignee staff id
  IF p_kpi = 'k13' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, public.tax_local_date(t, l.created_at, l.branch_id), d.dim, 1, false, 'lead', l.id, l.source, l.assignee_staff_id::text
      FROM public.leads l CROSS JOIN LATERAL (
        SELECT 'lead' UNION ALL SELECT 'booked' WHERE l.booked_at IS NOT NULL UNION ALL SELECT 'arrived' WHERE l.arrived_at IS NOT NULL
        UNION ALL SELECT 'paid' WHERE l.converted_at IS NOT NULL) d(dim)
     WHERE l.tenant_id = t AND l.created_at >= v_lo AND l.created_at < v_hi;
  END IF;

  -- K16 Lampiran produk: visits with a finished counted treatment, and those with a product line on an issued invoice of the visit
  IF p_kpi = 'k16' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT v.branch_id, public.tax_local_date(t, v.checked_in_at, v.branch_id), d.dim, 1, false, 'visit', v.id, NULL, NULL
      FROM public.visits v CROSS JOIN LATERAL (
        SELECT 'treatment_visit' UNION ALL
        SELECT 'with_product' WHERE EXISTS (
          SELECT 1 FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
            JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id
           WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND ci.kind = 'product')) d(dim)
     WHERE v.tenant_id = t AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi
       AND EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id
                                         AND e.state = 'finished' AND e.counted);
  END IF;

  -- K17 Komisi terutang (Panel 2 decision 5 (a); r3 review 3ba1bf52 F3, Sol 2026-11-20): owed at p_to from DATED movements, the
  -- commission_payable roll-forward (0121): entitlements (accrued_at) + adjustments (adjusted_at) + the net actually paid, signed negative,
  -- dated payout_batches.paid_at (payout_batch_lines.net_payable — carry-forward and staff receivables already inside the batch line, never
  -- subtracted again). dims accrued / adjusted / paid_net are money and sum to the owed total. The batches' CURRENT workflow state is not
  -- history (a rejection deletes a batch's items, 0102), so it is reported apart in extra.current_workflow (gross rupiah as of now,
  -- informational, never part of owed). grp1 = staff id, grp2 = contribution type (paid_net: '-', a batch line has none).
  IF p_kpi = 'k17' THEN
    -- 0187: refs carries the state of the row's batch now (extra.current_workflow). Without p_detail one row per (branch, part, staff, type,
    -- batch state) is kept, dated p_to for the period and the day before p_from for everything earlier.
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH x AS (
      SELECT e.branch_id, (e.accrued_at AT TIME ZONE b.timezone)::date AS day, 'accrued' AS dim, e.amount, 'commission_entitlement' AS sk, e.id AS sid,
             e.staff_id, c.contribution_type AS ct, pb.state
        FROM public.commission_entitlements e JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
        JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
        LEFT JOIN public.payout_batch_items bi ON bi.tenant_id = e.tenant_id AND bi.entitlement_id = e.id
        LEFT JOIN public.payout_batches pb ON pb.tenant_id = bi.tenant_id AND pb.id = bi.batch_id
       WHERE e.tenant_id = t AND e.amount <> 0 AND e.accrued_at < v_hi
      UNION ALL
      SELECT ad.branch_id, (ad.adjusted_at AT TIME ZONE b.timezone)::date, CASE WHEN ad.after_payout AND p_to >= public.kpi_definition_since('k17') THEN 'taken_back' ELSE 'adjusted' END, ad.amount, 'commission_adjustment', ad.id, ad.staff_id, c.contribution_type, pb.state
        FROM public.commission_adjustments ad JOIN public.commission_entitlements e ON e.tenant_id = ad.tenant_id AND e.id = ad.entitlement_id
        JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
        JOIN public.branches b ON b.tenant_id = ad.tenant_id AND b.id = ad.branch_id
        LEFT JOIN public.payout_batch_items bi ON bi.tenant_id = ad.tenant_id AND bi.adjustment_id = ad.id
        LEFT JOIN public.payout_batches pb ON pb.tenant_id = bi.tenant_id AND pb.id = bi.batch_id
       WHERE ad.tenant_id = t AND ad.amount <> 0 AND ad.adjusted_at < v_hi
      UNION ALL
      SELECT NULL::uuid, public.tax_local_date(t, pb.paid_at, NULL), 'paid_net', -l.net_payable, 'payout_batch', pb.id, l.staff_id, NULL, NULL
        FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
       WHERE pb.tenant_id = t AND pb.state = 'paid' AND l.net_payable > 0 AND (p_to >= public.kpi_definition_since('k17')) IS NOT TRUE
      UNION ALL -- P11 (rulebook 105): what the paid batches cleared of commission owed, what turned into a debt, and the staff debts
      SELECT m.branch_id, m.day, CASE WHEN m.ledger = 'staff_receivable' THEN 'staff_debt' WHEN m.term = 'moved' THEN 'moved' ELSE 'paid_net' END, m.amount, m.source_kind, m.source_id, m.object_id, NULL, NULL
        FROM public.subledger_movements(t, ARRAY['commission_payable','staff_receivable']) m
       WHERE p_to >= public.kpi_definition_since('k17') AND (m.ledger = 'staff_receivable' OR m.term IN ('paid','moved')))
    SELECT x.branch_id, x.day, x.dim, x.amount, true, x.sk, x.sid, x.staff_id::text, x.ct, to_jsonb(x.state) FROM x WHERE p_detail AND x.day <= p_to
    UNION ALL
    SELECT x.branch_id, CASE WHEN x.day >= p_from THEN p_to ELSE p_from - 1 END, x.dim, sum(x.amount)::bigint, true, NULL, NULL, x.staff_id::text, x.ct, to_jsonb(x.state)
      FROM x WHERE NOT p_detail AND x.day <= p_to GROUP BY x.branch_id, CASE WHEN x.day >= p_from THEN p_to ELSE p_from - 1 END, x.dim, x.staff_id, x.ct, x.state;
  END IF;

  -- K18 Risiko stok: now (dated p_to) — items whose fit quantity is below the branch minimum; fit batches expiring within the branch's
  -- SET-27 warning days; and, in the period, count lines with a variance on applied counts (by close local date)
  IF p_kpi = 'k18' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, p_to, 'below_min', 1, false, 'stock_item', l.item_id, NULL, NULL
      FROM public.stock_levels l
     WHERE l.tenant_id = t AND l.min_qty IS NOT NULL
       AND coalesce((SELECT sum(public.stock_fit_qty(b, v_now)) FROM public.stock_batches b
                      WHERE b.tenant_id = l.tenant_id AND b.branch_id = l.branch_id AND b.item_id = l.item_id), 0) < l.min_qty
    UNION ALL
    SELECT b.branch_id, p_to, 'expiring', 1, false, 'stock_batch', b.id, NULL, NULL
      FROM public.stock_batches b
     WHERE b.tenant_id = t AND b.quantity > 0 AND public.stock_unfit_reason(b, v_now) IS NULL
       AND b.expiry <= public.stock_local_date(t, b.branch_id, v_now)
                       + public.stock_expiry_days(t, b.branch_id, v_now)
    UNION ALL
    SELECT x.branch_id, public.tax_local_date(t, c.closed_at, c.branch_id), 'variance', 1, false, 'stock_count_line', x.id, NULL, CASE WHEN x.counted_qty < x.system_qty THEN 'short' ELSE 'surplus' END
      FROM public.stock_count_lines x JOIN public.stock_counts c ON c.tenant_id = x.tenant_id AND c.id = x.count_id
     WHERE x.tenant_id = t AND c.state = 'applied' AND c.closed_at >= v_lo AND c.closed_at < v_hi AND x.counted_qty IS NOT NULL AND x.counted_qty <> x.system_qty;
  END IF;

  -- the period (K4, K5 and K17 rows are a stock at p_to; K18's current rows are dated p_to) and the branch view
  IF p_kpi = 'k17' THEN  -- earned in the period: gross + adjustments with their date inside it (target_scorecard's commission_net)
    v_extra := jsonb_build_object('earned_net', (SELECT coalesce(sum(f.amount), 0)::bigint FROM pg_temp.dash_f f WHERE f.day BETWEEN p_from AND p_to
                                                   AND f.dim IN ('accrued','adjusted','taken_back') AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)),
      -- informational: gross rupiah of the entitlements / adjustments up to p_to by their batch's state NOW (not history; not owed)
      'current_workflow', (SELECT jsonb_build_object('as_of', v_now,
          'accrued', coalesce(sum(f.amount) FILTER (WHERE f.refs IS NULL OR f.refs #>> '{}' = 'draft'), 0)::bigint,
          'pending_approval', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'pending_approval'), 0)::bigint,
          'approved', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'approved'), 0)::bigint,
          'paid', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'paid'), 0)::bigint)
        FROM pg_temp.dash_f f
       WHERE f.dim IN ('accrued','adjusted','taken_back') AND f.day <= p_to AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)));
    IF p_to >= public.kpi_definition_since('k17') THEN
      v_extra := v_extra || (SELECT jsonb_build_object('since', public.kpi_definition_since('k17'), 'staff_debt', coalesce(sum(x.s), 0)::bigint,
          'staff_debt_by_staff', coalesce(jsonb_object_agg(x.g, x.s) FILTER (WHERE x.s <> 0), '{}'::jsonb))
        FROM (SELECT f.grp1 g, sum(f.amount)::bigint s FROM pg_temp.dash_f f WHERE f.dim = 'staff_debt' AND f.day <= p_to AND (a.branch_id IS NULL OR f.branch_id = a.branch_id) GROUP BY f.grp1) x);
      DELETE FROM pg_temp.dash_f f WHERE f.dim IN ('staff_debt','taken_back'); -- never part of commission owed
      UPDATE pg_temp.dash_f SET dim = 'adjusted' WHERE dim = 'moved';
    END IF;
  END IF;
  DELETE FROM pg_temp.dash_f f WHERE NOT (f.day BETWEEN p_from AND p_to OR p_kpi IN ('k4','k5','k17') AND f.day <= p_to)
                                  OR a.branch_id IS NOT NULL AND f.branch_id IS DISTINCT FROM a.branch_id;
  IF p_kpi = 'k14' THEN
    v_extra := (SELECT jsonb_build_object('leads', count(*), 'answered', count(f.amount),
                  'median_minutes', round((percentile_cont(0.5) WITHIN GROUP (ORDER BY f.amount) FILTER (WHERE f.amount IS NOT NULL) / 60000000.0)::numeric, 1),
                  'within_15m', count(*) FILTER (WHERE f.amount <= 900000000), 'within_sla', count(*) FILTER (WHERE f.amount <= f.grp1::bigint * 60000000),
                  'sla_minutes', (public.setting_value_at('SET-20', NULL, v_now))::integer)
                  FROM pg_temp.dash_f f)
              -- r4 (#3): within_sla is per lead against the SET-20 in effect at its entry; sla_mix says which thresholds the count mixes
              -- (sla_minutes is today's setting only, never the label of the historical count)
              || jsonb_build_object('sla_mix', coalesce((SELECT jsonb_agg(jsonb_build_object('minutes', x.m, 'leads', x.n, 'within', x.w) ORDER BY x.m) FROM (
                   SELECT f.grp1::integer m, count(*) n, count(*) FILTER (WHERE f.amount <= f.grp1::bigint * 60000000) w FROM pg_temp.dash_f f GROUP BY 1) x), '[]'::jsonb));
  ELSIF p_kpi = 'k15' THEN
    v_extra := (SELECT jsonb_build_object('covered_minutes', coalesce(sum(f.amount) FILTER (WHERE f.dim = 'covered'), 0)::bigint,
                  'rostered_minutes', coalesce(sum(f.amount) FILTER (WHERE f.dim = 'rostered'), 0)::bigint) FROM pg_temp.dash_f f);
  ELSIF p_kpi = 'k4' THEN
    v_extra := jsonb_build_object('undated_cancellations', (SELECT count(*) FROM pg_temp.dash_f f WHERE f.dim = 'undated'),
                                  'complete', NOT EXISTS (SELECT 1 FROM pg_temp.dash_f f WHERE f.dim = 'undated'))
               || CASE WHEN p_to >= public.kpi_definition_since('k4') THEN jsonb_build_object('since', public.kpi_definition_since('k4')) ELSE '{}'::jsonb END;
    IF EXISTS (SELECT 1 FROM pg_temp.dash_f f WHERE f.dim = 'undated') THEN TRUNCATE pg_temp.dash_f; END IF;  -- never a partial total or aging
  ELSIF p_kpi = 'k12' THEN
    v_extra := (SELECT jsonb_build_object('booked', count(*) FILTER (WHERE f.dim = 'booked'), 'failed', count(*) FILTER (WHERE f.dim IN ('no_show','late_cancel')),
                  'clinic_cause', count(*) FILTER (WHERE f.dim = 'clinic_cause'), 'doctor_decision', count(*) FILTER (WHERE f.dim = 'doctor_decision'),
                  'since', public.kpi_definition_since('k12')) FROM pg_temp.dash_f f);
  ELSIF p_kpi = 'k18' THEN  -- 0235 (LEDGER-11): shortages and surpluses apart, per branch too
    v_extra := (SELECT jsonb_build_object('short', count(*) FILTER (WHERE f.grp2 = 'short'), 'surplus', count(*) FILTER (WHERE f.grp2 = 'surplus'),
                  'by_branch', coalesce((SELECT jsonb_object_agg(y.branch_id, jsonb_build_object('short', y.s, 'surplus', y.p)) FROM (
                     SELECT g.branch_id, count(*) FILTER (WHERE g.grp2 = 'short') s, count(*) FILTER (WHERE g.grp2 = 'surplus') p FROM pg_temp.dash_f g WHERE g.dim = 'variance' GROUP BY g.branch_id) y), '{}'::jsonb))
                  FROM pg_temp.dash_f f WHERE f.dim = 'variance');
    IF a.role IN ('owner','finance','purchasing','manager','admin_pusat','auditor') THEN  -- at average cost, for the roles that read stock value; uncosted: movements without a known cost
      v_extra := v_extra || (SELECT jsonb_build_object('short_value', coalesce(-sum(v.value) FILTER (WHERE m.quantity < 0), 0)::bigint, 'surplus_value', coalesce(sum(v.value) FILTER (WHERE m.quantity > 0), 0)::bigint,
                    'uncosted', count(*) FILTER (WHERE v.uncosted_qty <> 0))
                    FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
                   WHERE m.tenant_id = t AND m.kind = 'adjust' AND m.source_kind = 'stock_count' AND m.created_at >= v_lo AND m.created_at < v_hi AND (a.branch_id IS NULL OR m.branch_id = a.branch_id)
                     AND public.tax_local_date(t, m.created_at, m.branch_id) BETWEEN p_from AND p_to);
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'kpi', p_kpi, 'from', p_from, 'to', p_to, 'branch_id', a.branch_id, 'as_of', v_now, 'extra', v_extra,
    'total', (SELECT sum(f.amount) FILTER (WHERE f.money) FROM pg_temp.dash_f f),
    'by_dim', coalesce((SELECT jsonb_object_agg(x.dim, x.s) FROM (SELECT f.dim, CASE WHEN p_kpi = 'k14' THEN trim_scale(sum(f.amount) / 1000000.0) ELSE sum(f.amount) END s FROM pg_temp.dash_f f GROUP BY f.dim) x), '{}'::jsonb),
    'by_branch', coalesce((SELECT jsonb_object_agg(y.k, y.d) FROM (
        SELECT coalesce(x.branch_id::text, '-') k, jsonb_object_agg(x.dim, x.s) d
          FROM (SELECT f.branch_id, f.dim, CASE WHEN p_kpi = 'k14' THEN trim_scale(sum(f.amount) / 1000000.0) ELSE sum(f.amount) END s FROM pg_temp.dash_f f GROUP BY f.branch_id, f.dim) x GROUP BY x.branch_id) y), '{}'::jsonb),
    'by_grp1', coalesce((SELECT jsonb_object_agg(y.k, y.d) FROM (
        SELECT x.grp1 k, jsonb_object_agg(x.dim, x.s) d
          FROM (SELECT f.grp1, f.dim, sum(f.amount)::bigint s FROM pg_temp.dash_f f WHERE f.grp1 IS NOT NULL AND p_kpi IN ('k13','k15','k17') GROUP BY f.grp1, f.dim) x GROUP BY x.grp1) y), '{}'::jsonb),
    'by_grp2', coalesce((SELECT jsonb_object_agg(y.k, y.d) FROM (
        SELECT x.grp2 k, jsonb_object_agg(x.dim, x.s) d
          FROM (SELECT coalesce(f.grp2, '-') grp2, f.dim, sum(f.amount)::bigint s FROM pg_temp.dash_f f WHERE p_kpi IN ('k13','k17') GROUP BY 1, f.dim) x GROUP BY x.grp2) y), '{}'::jsonb),
    'rows', CASE WHEN p_detail THEN coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', f.branch_id, 'day', f.day, 'dim', f.dim, 'amount', CASE WHEN p_kpi = 'k14' THEN trim_scale(f.amount / 1000000.0) ELSE f.amount END,
                                                                                  'source_kind', f.source_kind, 'source_id', f.source_id)
                                                          || CASE WHEN p_kpi = 'k15' THEN jsonb_build_object('grp1', f.grp1, 'refs', coalesce(f.refs, '[]'::jsonb)) ELSE '{}'::jsonb END
                                                        ORDER BY f.day, f.dim, f.grp1, f.source_id, f.source_kind, f.branch_id, f.amount, f.grp2) FROM pg_temp.dash_f f), '[]'::jsonb) END);
END
$$;--> statement-breakpoint

-- followup_scan_tenant (from 0499): the vanished patient of the old system
CREATE OR REPLACE FUNCTION public.followup_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '15s'
AS $function$
DECLARE
  t record;
  c record;
  v_now timestamptz := clock_timestamp();
  r record;
  v_today date;
  v_exp date;
  v_d integer;
  v_k integer;
  v_step text;
  v_paid bigint;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'followup_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR t IN SELECT tr.id AS tenant_id FROM public.tenants_registry tr WHERE tr.id = p_tenant AND tr.lifecycle_state IN ('onboarding','live','suspended') ORDER BY tr.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || t.tenant_id::text, 0));
    -- control_due (Scenario PR-30): a scheduled free control whose source line is issued and not refunded, from control_date − 2 to valid_until
    FOR c IN SELECT cc.id, cc.branch_id, cc.patient_id, cc.control_date, cc.valid_until, il.invoice_id, il.plan_item_id
               FROM public.consultation_controls cc
               JOIN public.invoice_lines il ON il.tenant_id = cc.tenant_id AND il.id = cc.invoice_line_id
               JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id AND i.state = 'issued'
              WHERE cc.tenant_id = t.tenant_id AND cc.state = 'scheduled'
                AND NOT public.consultation_line_refunded(cc.tenant_id, cc.invoice_line_id, NULL, 0) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < c.control_date - 2 OR v_today > c.valid_until;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'control_due', 'consultation_control', c.id, 'due', 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id,
          (SELECT pi.plan_id FROM public.plan_items pi WHERE pi.tenant_id = t.tenant_id AND pi.id = c.plan_item_id), c.branch_id, v_now),
        c.control_date - 2, v_now);
    END LOOP;
    -- package_stage (DEC-105, 0376): an active, unexpired package with an available session, none reserved and no appointment of the patient to come.
    -- Due on package_due_on: the clinic's confirmed interval of the next service after the last session (30 days without one), or 14 days after the
    -- sale when no session was used ('not_started'; our own provisional value). An open step that no longer holds is closed by the scan (diganti);
    -- the step comes back with the next number when the appointment that closed it falls away.
    UPDATE public.followups f SET state = 'dismissed', outcome = 'diganti', closed_at = v_now, updated_at = v_now
     WHERE f.tenant_id = t.tenant_id AND f.rule_code = 'package_stage' AND f.state = 'open'
       AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = f.tenant_id AND pk.id = f.source_id AND public.package_waits(pk, v_now)
                         AND (f.step = public.package_step(pk) OR left(f.step, length(public.package_step(pk)) + 1) = public.package_step(pk) || '_'));
    FOR c IN SELECT pk.id, pk.sold_branch_id AS branch_id, pk.patient_id, pk.invoice_id, public.package_due_on(pk) AS due_on, public.package_step(pk) AS step
               FROM public.packages pk WHERE pk.tenant_id = t.tenant_id AND pk.state = 'active' AND public.package_waits(pk, v_now) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < c.due_on;
      SELECT count(*) INTO v_k FROM public.followups f WHERE f.tenant_id = t.tenant_id AND f.rule_code = 'package_stage' AND f.source_id = c.id
         AND f.state = 'dismissed' AND f.outcome = 'diganti' AND (f.step = c.step OR left(f.step, length(c.step) + 1) = c.step || '_');
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'package_stage', 'package', c.id, c.step || CASE WHEN v_k > 0 THEN '_' || (v_k + 1) ELSE '' END, 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id, NULL, c.branch_id, v_now), c.due_on, v_now);
    END LOOP;
    -- package_expiry (SET-23): the smallest threshold d already crossed while unused sessions remain; an earlier still-open expiry step of the
    -- package is closed by the scan (dismissed, diganti — no staff).
    FOR c IN SELECT pk.id, pk.sold_branch_id AS branch_id, pk.patient_id, pk.invoice_id, pk.validity_end
               FROM public.packages pk
              WHERE pk.tenant_id = t.tenant_id AND pk.state = 'active' AND public.package_ends_at(pk) > v_now
                AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state IN ('available','reserved')) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      v_exp := public.followup_branch_today(t.tenant_id, c.branch_id, c.validity_end);
      SELECT min(d) INTO v_d FROM (SELECT (x #>> '{}')::integer AS d FROM jsonb_array_elements(public.followup_setting(t.tenant_id, 'SET-23', v_now)) x) th
       WHERE v_today >= v_exp - d;
      CONTINUE WHEN v_d IS NULL OR v_today > v_exp;
      -- a package that was extended gets a new set of steps for its new last day (d7, then d7_x1): a closed step is never made again
      v_step := 'd' || v_d || coalesce((SELECT '_x' || count(*) FROM public.package_extensions x WHERE x.tenant_id = t.tenant_id AND x.package_id = c.id AND x.kind <> 'restore' HAVING count(*) > 0), '');
      v_k := public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'package_expiry', 'package', c.id, v_step, 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id, NULL, c.branch_id, v_now), v_exp - v_d, v_now);
      v_n := v_n + v_k;
      UPDATE public.followups SET state = 'dismissed', outcome = 'diganti', closed_at = v_now, updated_at = v_now
       WHERE tenant_id = t.tenant_id AND rule_code = 'package_expiry' AND source_id = c.id AND state = 'open' AND step <> v_step;
    END LOOP;
    -- instalment_locked: an active package schedule whose package still has an available session; each row past due and not covered by
    -- what was paid since the schedule was set (the T-083 coverage rule).
    FOR c IN SELECT s.id AS schedule_id, s.branch_id, s.patient_id, s.package_id, s.base_paid
               FROM public.instalment_schedules s JOIN public.packages pk ON pk.tenant_id = s.tenant_id AND pk.id = s.package_id AND pk.state = 'active'
              WHERE s.tenant_id = t.tenant_id AND s.state = 'active' AND s.package_id IS NOT NULL
                AND EXISTS (SELECT 1 FROM public.package_sessions ps WHERE ps.tenant_id = pk.tenant_id AND ps.package_id = pk.id AND ps.state = 'available') LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      v_paid := public.instalment_target_paid(t.tenant_id, c.package_id, NULL) - c.base_paid;
      FOR r IN SELECT x.id, x.due_on, sum(x.amount) OVER (ORDER BY x.seq) AS cum FROM public.instalment_rows x
                WHERE x.tenant_id = t.tenant_id AND x.schedule_id = c.schedule_id ORDER BY x.seq LOOP
        CONTINUE WHEN r.due_on >= v_today OR v_paid >= r.cum;
        v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'instalment_locked', 'instalment_row', r.id, 'overdue', 'cs',
          NULL, r.due_on, v_now);
      END LOOP;
    END LOOP;
    -- receivable: an open receivable with a remaining amount; with an active schedule each uncovered row due by today, else one 'open' step.
    FOR c IN SELECT rc.id, rc.branch_id, rc.patient_id, rc.collected_amount, rc.created_at,
                    (SELECT s.id FROM public.instalment_schedules s WHERE s.tenant_id = rc.tenant_id AND s.receivable_id = rc.id AND s.state = 'active') AS schedule_id,
                    (SELECT s.base_paid FROM public.instalment_schedules s WHERE s.tenant_id = rc.tenant_id AND s.receivable_id = rc.id AND s.state = 'active') AS base_paid,
                    (SELECT s.version FROM public.instalment_schedules s WHERE s.tenant_id = rc.tenant_id AND s.receivable_id = rc.id AND s.state = 'active') AS version
               FROM public.receivables rc
              WHERE rc.tenant_id = t.tenant_id AND rc.state = 'open' AND rc.amount - rc.collected_amount - rc.written_off_amount > 0 LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      IF c.schedule_id IS NULL THEN
        v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'receivable', 'receivable', c.id, 'open', 'cs', NULL,
          public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at), v_now);
      ELSE
        FOR r IN SELECT x.seq, x.due_on, sum(x.amount) OVER (ORDER BY x.seq) AS cum FROM public.instalment_rows x
                  WHERE x.tenant_id = t.tenant_id AND x.schedule_id = c.schedule_id ORDER BY x.seq LOOP
          CONTINUE WHEN r.due_on > v_today OR c.collected_amount - c.base_paid >= r.cum;
          v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'receivable', 'receivable', c.id,
            CASE WHEN c.version > 1 THEN 'v' || c.version || '_' ELSE '' END || 'row_' || r.seq, 'cs', NULL,
            r.due_on, v_now);
        END LOOP;
      END IF;
    END LOOP;
    -- plan_unselected (SET-22 kunjungan_kedua): an active plan with a non-removed item neither selected nor on an issued invoice line, the
    -- window after the plan's date passed.
    v_k := (public.followup_setting(t.tenant_id, 'SET-22', v_now) ->> 'kunjungan_kedua')::integer;
    FOR c IN SELECT cp.id, cp.branch_id, cp.patient_id, cp.created_at FROM public.care_plans cp
              WHERE cp.tenant_id = t.tenant_id AND cp.state = 'active' AND NOT EXISTS (SELECT 1 FROM public.plan_choice_notes n WHERE n.tenant_id = cp.tenant_id AND n.plan_id = cp.id AND n.kind = 'think')
                AND EXISTS (SELECT 1 FROM public.plan_items pi WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.removed_at IS NULL AND NOT public.plan_item_silent(pi.tenant_id, pi.id)
                  AND coalesce((SELECT sum(si.quantity) FROM public.selection_items si WHERE si.tenant_id = pi.tenant_id AND si.plan_item_id = pi.id), 0) < pi.qty
                  AND NOT EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id AND i.state = 'issued'
                                   WHERE il.tenant_id = pi.tenant_id AND il.plan_item_id = pi.id)) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at) + v_k;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'plan_unselected', 'care_plan', c.id, 'unselected', 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, NULL, c.id, c.branch_id, v_now),
        public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at) + v_k, v_now);
    END LOOP;
    -- a stage whose week has come: an earlier stage was given, something of this one is left, and the patient has no appointment ahead and is not here now
    FOR c IN SELECT cp.id, cp.branch_id, cp.patient_id, w.key AS stage, public.followup_branch_today(t.tenant_id, cp.branch_id, cp.created_at) + 7 * w.value::integer AS due_on
               FROM public.care_plans cp
               CROSS JOIN LATERAL (SELECT d.stage_weeks FROM public.plan_details d WHERE d.tenant_id = cp.tenant_id AND d.plan_id = cp.id ORDER BY d.recorded_at DESC, d.id DESC LIMIT 1) d
               CROSS JOIN LATERAL jsonb_each_text(d.stage_weeks) w
              WHERE cp.tenant_id = t.tenant_id AND cp.state = 'active'
                AND EXISTS (SELECT 1 FROM public.plan_items pi JOIN public.treatment_executions e ON e.tenant_id = pi.tenant_id AND e.plan_item_id = pi.id AND e.counted
                             WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.stage < w.key::integer)
                AND EXISTS (SELECT 1 FROM public.plan_items pi WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.stage = w.key::integer AND pi.removed_at IS NULL
                             AND NOT public.plan_item_silent(pi.tenant_id, pi.id)
                             AND (SELECT count(*) FROM public.treatment_executions e WHERE e.tenant_id = pi.tenant_id AND e.plan_item_id = pi.id AND e.counted) < pi.qty
                             AND NOT EXISTS (SELECT 1 FROM public.selection_items si JOIN public.dispensings ds ON ds.tenant_id = si.tenant_id AND ds.selection_item_id = si.id AND ds.state = 'handed'
                                              WHERE si.tenant_id = pi.tenant_id AND si.plan_item_id = pi.id))
                AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = cp.tenant_id AND v.patient_id = ANY (public.patient_cluster(cp.tenant_id, public.patient_canonical(cp.tenant_id, cp.patient_id))) AND v.closed_at IS NULL)
                AND NOT EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = cp.tenant_id AND ap.patient_id = ANY (public.patient_cluster(cp.tenant_id, public.patient_canonical(cp.tenant_id, cp.patient_id)))
                                 AND public.appointment_live(ap)) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < c.due_on;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'plan_unselected', 'care_plan', c.id, 'stage_' || c.stage, 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, NULL, c.id, c.branch_id, v_now), c.due_on, v_now);
    END LOOP;
    -- dormant (SET-22 tidak_datang): a canonical patient with a closed visit, no open visit and no live appointment in the cluster, the last
    -- visit older than the threshold; keyed to that last visit (a later visit and a new dormancy make a new step).
    v_k := (public.followup_setting(t.tenant_id, 'SET-22', v_now) ->> 'tidak_datang')::integer;
    FOR c IN SELECT pt.id AS patient_id, lv.id AS visit_id, lv.branch_id, lv.checked_in_at
               FROM public.patients pt
               CROSS JOIN LATERAL (SELECT v.id, v.branch_id, v.checked_in_at FROM public.visits v
                                    WHERE v.tenant_id = pt.tenant_id AND v.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))
                                    ORDER BY v.checked_in_at DESC, v.id DESC LIMIT 1) lv
              WHERE pt.tenant_id = t.tenant_id AND NOT public.patient_is_merged(pt.tenant_id, pt.id)
                AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = pt.tenant_id AND v.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))
                                 AND v.closed_at IS NULL)
                AND NOT EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = pt.tenant_id AND ap.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))
                                 AND public.appointment_live(ap)) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today <= public.followup_branch_today(t.tenant_id, c.branch_id, c.checked_in_at) + v_k;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'dormant', 'patient', c.patient_id,
        'visit_' || replace(c.visit_id::text, '-', ''), 'cs', NULL, public.followup_branch_today(t.tenant_id, c.branch_id, c.checked_in_at) + v_k + 1, v_now);
    END LOOP;
    -- 0514: the same for a patient who came with an import and has not been here yet, by the last visit of the old system. Every old patient would be due on the first
    -- night, so at most 20 new ones a branch and night, the last seen first; due that day.
    FOR c IN SELECT z.patient_id, z.branch_id, z.today FROM (
               SELECT y.*, row_number() OVER (PARTITION BY y.branch_id ORDER BY y.last_on DESC, y.patient_id) AS n FROM (
                 SELECT pt.id AS patient_id, pt.registered_branch_id AS branch_id, public.patient_old_last_visit(pt.tenant_id, k.ids) AS last_on,
                        coalesce(p_today, public.followup_branch_today(t.tenant_id, pt.registered_branch_id, v_now)) AS today
                   FROM public.patients pt CROSS JOIN LATERAL (SELECT public.patient_cluster(pt.tenant_id, pt.id) AS ids) k
                  WHERE pt.tenant_id = t.tenant_id AND pt.opening_batch_id IS NOT NULL AND NOT pt.opening_reversed AND NOT public.patient_is_merged(pt.tenant_id, pt.id)
                    AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = pt.tenant_id AND v.patient_id = ANY (k.ids))
                    AND NOT EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = pt.tenant_id AND ap.patient_id = ANY (k.ids) AND public.appointment_live(ap))
                    AND NOT EXISTS (SELECT 1 FROM public.followups f WHERE f.tenant_id = pt.tenant_id AND f.rule_code = 'dormant' AND f.source_id = pt.id AND f.step = 'old_system')) y
                WHERE y.last_on IS NOT NULL AND y.today > y.last_on + v_k) z WHERE z.n <= 20 LOOP
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'dormant', 'patient', c.patient_id, 'old_system', 'cs', NULL, c.today, v_now);
    END LOOP;
  END LOOP;
  RETURN v_n;
END
$function$;--> statement-breakpoint

-- export_rows (from 0452): the clinic takes what came along, the attendance and the pay sheets with it too
CREATE OR REPLACE FUNCTION public.export_rows(p_export uuid, p_gen integer, p_kind text) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := public.app_tenant_id();
  ex public.tenant_exports;
  v_state text;
BEGIN
  IF v_tenant IS NULL OR public.app_staff_id() IS NOT NULL OR public.app_acting_role() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: export_rows requires staffless roleless tenant context' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO ex FROM public.tenant_exports e WHERE e.tenant_id = v_tenant AND e.id = p_export;
  IF NOT FOUND OR ex.state <> 'running' OR ex.generation <> p_gen OR ex.lease_until IS NULL OR ex.lease_until <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: lease_lost' USING ERRCODE = '55000';
  END IF;
  SELECT r.lifecycle_state INTO v_state FROM public.tenants_registry r WHERE r.id = v_tenant;
  IF v_state IS NULL OR v_state NOT IN ('live','suspended','exit') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tenant_%', coalesce(v_state, 'unknown') USING ERRCODE = '55000';
  END IF;

  IF p_kind = 'cabang' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'code', x.code, 'name', x.name, 'timezone', x.timezone, 'address', x.address, 'whatsapp_number', x.whatsapp_number,
        'licence_number', x.licence_number)
      FROM public.branches x
     WHERE x.tenant_id = v_tenant ORDER BY x.code, x.id;
  ELSIF p_kind = 'staf' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'name', x.display_name,
        'roles', (SELECT string_agg(sr.role, ' ' ORDER BY sr.role) FROM public.staff_roles sr WHERE sr.tenant_id = x.tenant_id AND sr.staff_id = x.id),
        'created_at', x.created_at)
      FROM public.staff x
     WHERE x.tenant_id = v_tenant ORDER BY x.created_at, x.id;
  ELSIF p_kind = 'katalog' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'catalog_version_id', x.id, 'item_id', x.item_id, 'kind', ci.kind, 'code', ci.code, 'version', x.version, 'state', x.state, 'name', x.name,
        'category', x.category, 'normal_price', x.normal_price, 'created_at', x.created_at)
      FROM public.catalog_versions x JOIN public.catalog_items ci ON ci.tenant_id = x.tenant_id AND ci.id = x.item_id
     WHERE x.tenant_id = v_tenant ORDER BY ci.code, x.version, x.id;
  ELSIF p_kind = 'janji_temu' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'branch_id', x.branch_id, 'patient_id', x.patient_id, 'catalog_version_id', x.catalog_version_id, 'performer_staff_id', x.performer_staff_id,
        'starts_at', x.starts_at, 'ends_at', x.ends_at, 'state', x.state, 'state_reason', x.state_reason, 'state_changed_at', x.state_changed_at,
        'rescheduled_to', x.rescheduled_to, 'channel', x.channel, 'source', x.source, 'campaign', x.campaign, 'note', x.note, 'created_as', x.created_as,
        'created_at', x.created_at)
      FROM public.appointments x
     WHERE x.tenant_id = v_tenant ORDER BY x.starts_at, x.id;
  ELSIF p_kind = 'persetujuan_data' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'patient_id', x.patient_id, 'purpose', x.purpose, 'text_version', t.version, 'text', t.body, 'granted_at', x.granted_at,
        'granted_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.granted_by), 'granted_as', x.granted_as,
        'grant_channel', x.grant_channel, 'withdrawn_at', x.withdrawn_at,
        'withdrawn_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.withdrawn_by), 'withdrawn_as', x.withdrawn_as,
        'withdraw_channel', x.withdraw_channel, 'withdraw_reason', x.withdraw_reason)
      FROM public.consents x LEFT JOIN public.consent_texts t ON t.tenant_id = x.tenant_id AND t.id = x.consent_text_id
     WHERE x.tenant_id = v_tenant ORDER BY x.granted_at, x.id;
  ELSIF p_kind = 'persetujuan_tindakan' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'branch_id', x.branch_id, 'patient_id', x.patient_id, 'visit_id', x.visit_id, 'examination_id', x.examination_id, 'version', x.version,
        'state', x.state, 'signer', x.signer, 'guardian_name', x.guardian_name, 'guardian_relation', x.guardian_relation,
        'captured_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.captured_by), 'captured_as', x.captured_as,
        'captured_at', x.captured_at, 'consent_text', x.consent_text, 'content_hash', x.content_hash, 'signature_sha256', x.signature_sha256,
        'superseded_at', x.superseded_at, 'superseded_by_id', x.superseded_by_id, 'withdrawn_at', x.withdrawn_at,
        'withdrawn_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.withdrawn_by), 'withdrawn_as', x.withdrawn_as,
        'withdraw_reason', x.withdraw_reason, 'refuse_reason', x.refuse_reason)
      FROM public.procedure_consents x
     WHERE x.tenant_id = v_tenant ORDER BY x.captured_at, x.id;
  ELSIF p_kind = 'keterangan_pasien' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'branch_id', x.branch_id, 'patient_id', x.patient_id, 'visit_id', coalesce(x.visit_id, i.visit_id), 'kind', x.kind, 'value', x.value,
        'provenance', x.provenance, 'reported_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.author_id),
        'reported_as', x.author_role, 'reported_at', coalesce(i.sent_at, x.created_at), 'decision', w.decision, 'corrected_value', w.corrected_value,
        'clear_reason', w.clear_reason, 'decided_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = w.tenant_id AND st.id = w.verified_by),
        'decided_at', w.verified_at)
      FROM public.intake_facts x LEFT JOIN public.intakes i ON i.tenant_id = x.tenant_id AND i.id = x.intake_id
      LEFT JOIN public.intake_verifications w ON w.tenant_id = x.tenant_id AND w.fact_id = x.id
     WHERE x.tenant_id = v_tenant ORDER BY x.created_at, x.id, w.verified_at, w.id;
  ELSIF p_kind = 'alat_tindakan' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'execution_id', x.execution_id, 'branch_id', x.branch_id, 'patient_id', v.patient_id, 'visit_id', te.visit_id, 'device', d.label,
        'device_type', d.device_type, 'area', x.area, 'settings', x.settings, 'corrects', x.corrects,
        'recorded_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.recorded_by), 'recorded_as', x.recorded_as,
        'recorded_at', x.recorded_at)
      FROM public.treatment_device_lines x
      JOIN public.treatment_executions te ON te.tenant_id = x.tenant_id AND te.id = x.execution_id
      JOIN public.visits v ON v.tenant_id = te.tenant_id AND v.id = te.visit_id
      LEFT JOIN public.branch_devices d ON d.tenant_id = x.tenant_id AND d.id = x.device_id
     WHERE x.tenant_id = v_tenant ORDER BY x.recorded_at, x.id;
  ELSIF p_kind = 'resep' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'prescription_id', p.id, 'branch_id', p.branch_id, 'visit_id', p.visit_id, 'patient_id', p.patient_id,
        'prescriber', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = p.tenant_id AND st.id = p.prescriber_staff_id), 'state', p.state,
        'is_acute', p.is_acute, 'signed_at', p.signed_at, 'valid_until', p.valid_until, 'weight_kg', p.weight_kg, 'created_at', p.created_at, 'item_id', x.id,
        'item', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = x.tenant_id AND cv.id = x.catalog_version_id), 'signa', x.signa,
        'quantity', x.quantity, 'repeats', x.repeats, 'supply_days', x.supply_days, 'external_use', x.external_use, 'removed_at', x.removed_at)
      FROM public.prescriptions p LEFT JOIN public.prescription_items x ON x.tenant_id = p.tenant_id AND x.prescription_id = p.id
     WHERE p.tenant_id = v_tenant ORDER BY p.created_at, p.id, x.added_at, x.id;
  ELSIF p_kind = 'keluhan' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'branch_id', x.branch_id, 'patient_id', x.patient_id, 'visit_id', x.visit_id, 'kind', x.kind, 'source', x.source, 'triage', x.triage,
        'category', x.category, 'summary', x.summary, 'state', x.state, 'due_at', x.due_at,
        'assigned_to', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.assigned_to),
        'reported_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.flagged_by), 'created_at', x.created_at,
        'resolved_at', x.resolved_at, 'resolved_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.resolved_by),
        'resolution_outcome', x.resolution_outcome, 'resolution_note', x.resolution_note)
      FROM public.complaint_tasks x
     WHERE x.tenant_id = v_tenant ORDER BY x.created_at, x.id;
  ELSIF p_kind = 'insiden' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'branch_id', x.branch_id, 'classification', x.classification, 'occurred_at', x.occurred_at, 'patient_id', x.patient_id, 'visit_id', x.visit_id,
        'execution_id', x.execution_id, 'complaint_id', x.complaint_id, 'summary', x.summary, 'immediate_response', x.immediate_response, 'state', x.state,
        'reported_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.reported_by), 'reported_at', x.reported_at,
        'investigation', x.investigation, 'root_cause', x.root_cause, 'investigated_at', x.investigated_at, 'corrective_action', x.corrective_action,
        'report_recipient', x.report_recipient, 'submitted_at', x.submitted_at, 'submission_ref', x.submission_ref, 'closed_at', x.closed_at)
      FROM public.clinical_incidents x
     WHERE x.tenant_id = v_tenant ORDER BY x.reported_at, x.id;
  ELSIF p_kind = 'stok' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'batch_id', x.id, 'branch_id', x.branch_id, 'item_id', x.item_id,
        'item', (SELECT lb.name FROM public.stock_items si CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb WHERE si.tenant_id = x.tenant_id AND si.id = x.item_id),
        'unit', (SELECT si.unit FROM public.stock_items si WHERE si.tenant_id = x.tenant_id AND si.id = x.item_id), 'batch_no', x.batch_no, 'expiry', x.expiry,
        'quantity', x.quantity, 'state', x.state, 'hold_reason', x.hold_reason, 'received_at', x.received_at)
      FROM public.stock_batches x
     WHERE x.tenant_id = v_tenant ORDER BY x.branch_id, x.item_id, x.expiry, x.id;
  ELSIF p_kind = 'mutasi_stok' THEN RETURN QUERY
    SELECT jsonb_build_object(
        'id', x.id, 'branch_id', x.branch_id, 'item_id', x.item_id, 'batch_id', x.batch_id, 'kind', x.kind, 'quantity', x.quantity,
        'balance_after', x.balance_after, 'reason', x.reason, 'source_kind', x.source_kind, 'source_id', x.source_id,
        'created_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.created_by), 'created_as', x.created_as,
        'created_at', x.created_at)
      FROM public.stock_movements x
     WHERE x.tenant_id = v_tenant ORDER BY x.seq;
  ELSIF p_kind = 'riwayat_sistem_lama' THEN RETURN QUERY -- 0514
    SELECT y.r FROM (
      SELECT 1 AS o, x.id, jsonb_build_object('id', x.id, 'patient_id', x.patient_id, 'kind', 'ringkasan', 'branch_id', NULL, 'on', x.last_visit_on, 'treatment', NULL, 'performer', NULL,
               'visit_count', x.visit_count, 'note', x.note, 'import_state', b.state) AS r
        FROM public.patient_old_records x JOIN public.import_batches b ON b.tenant_id = x.tenant_id AND b.id = x.batch_id WHERE x.tenant_id = v_tenant
      UNION ALL
      SELECT 2, x.id, jsonb_build_object('id', x.id, 'patient_id', x.patient_id, 'kind', 'perawatan', 'branch_id', x.branch_id, 'on', x.treated_on, 'treatment', x.treatment, 'performer', x.performer,
               'visit_count', NULL, 'note', NULL, 'import_state', b.state)
        FROM public.patient_old_treatments x JOIN public.import_batches b ON b.tenant_id = x.tenant_id AND b.id = x.batch_id WHERE x.tenant_id = v_tenant) y ORDER BY y.o, y.id;
  ELSIF p_kind = 'kehadiran' THEN RETURN QUERY
    SELECT jsonb_build_object('id', x.id, 'attendance_id', d.id, 'branch_id', d.branch_id, 'staff_id', d.staff_id, 'work_date', d.work_date, 'came_at', x.came_at, 'left_at', x.left_at, 'reason', x.reason,
             'entered_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.entered_by), 'entered_as', x.entered_as, 'entered_at', x.entered_at)
      FROM public.attendance_entries x JOIN public.staff_attendance d ON d.tenant_id = x.tenant_id AND d.id = x.attendance_id
     WHERE x.tenant_id = v_tenant ORDER BY d.work_date, d.id, x.entered_at, x.id;
  ELSIF p_kind = 'bayaran' THEN RETURN QUERY
    SELECT y.r FROM (
      SELECT h.period_key AS p, x.id, jsonb_build_object('id', x.id, 'sheet_id', h.id, 'period', h.period_key, 'state', h.state, 'paid_at', h.paid_at, 'staff_id', x.staff_id, 'branch_id', x.branch_id, 'kind', 'uang_duduk',
               'for_period', x.for_period, 'shifts', x.shifts, 'amount', x.paid, 'reason', NULL, 'entered_by', NULL, 'entered_at', NULL, 'voided_at', NULL) AS r
        FROM public.pay_seats x JOIN public.pay_sheets h ON h.tenant_id = x.tenant_id AND h.id = x.sheet_id WHERE x.tenant_id = v_tenant
      UNION ALL
      SELECT h.period_key, x.id, jsonb_build_object('id', x.id, 'sheet_id', h.id, 'period', h.period_key, 'state', h.state, 'paid_at', h.paid_at, 'staff_id', x.staff_id, 'branch_id', x.branch_id, 'kind', x.kind,
               'for_period', h.period_key, 'shifts', NULL, 'amount', x.amount, 'reason', x.reason, 'entered_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.entered_by), 'entered_at', x.entered_at, 'voided_at', x.voided_at)
        FROM public.pay_items x JOIN public.pay_sheets h ON h.tenant_id = x.tenant_id AND h.id = x.sheet_id WHERE x.tenant_id = v_tenant) y ORDER BY y.p, y.id;
  ELSE
    RAISE EXCEPTION 'ERR_INVALID_INPUT: export_kind' USING ERRCODE = '22023';
  END IF;
END
$$;
