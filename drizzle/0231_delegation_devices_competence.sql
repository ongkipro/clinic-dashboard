-- 0231_delegation_devices_competence: b-start-2 (RULES-BUILD P22, rules CLINICAL-22, 31, 32, 33).
--   1. The written delegation of a treatment type to a nurse or therapist, with its dates; the doctor's confirmation of a finished delegated treatment.
--      treatment_start_check names a missing or lapsed delegation and a supervising doctor on leave: as a warning, and as a blocker only from the
--      date the facility head sets for the branch (delegation_holds; no row = warnings only). PROVISIONAL until the lawyer answers.
--   2. One device line per treatment (device, area, settings as text) and the last line of the same device, treatment and patient. No setting is suggested.
--   3. The additional-competence letter of a doctor and the practice places outside the clinic. Neither ever blocks.
-- Expand-only. treatment_start_check is re-created from its newest body (0147): same signature, owner, grants and blockers, two blockers and `warnings` added.


CREATE FUNCTION public.treatment_delegations_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'treatment_delegations rows are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND (OLD.revoked_at IS NOT NULL OR to_jsonb(NEW) - ARRAY['revoked_at','revoked_by','revoke_reason'] IS DISTINCT FROM to_jsonb(OLD) - ARRAY['revoked_at','revoked_by','revoke_reason']) THEN
    RAISE EXCEPTION 'a delegation never changes; it is withdrawn once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_delegations_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TABLE "treatment_delegations" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"category" text NOT NULL,
	"doctor_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"valid_until" date NOT NULL,
	"paper_ref" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_as" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"revoke_reason" text,
	CONSTRAINT "treatment_delegations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "treatment_delegations_check" CHECK ("treatment_delegations"."category" in ('filler','toxin','threads','laser_ablative','injection','infusion','laser_non_ablative','peeling_chemical','microneedling','facial','body_treatment','consultation') and "treatment_delegations"."valid_until" >= "treatment_delegations"."valid_from" and "treatment_delegations"."staff_id" <> "treatment_delegations"."doctor_id"
      and length(btrim("treatment_delegations"."paper_ref")) between 2 and 200 and num_nonnulls("treatment_delegations"."revoked_at", "treatment_delegations"."revoked_by", "treatment_delegations"."revoke_reason") in (0, 3)
      and ("treatment_delegations"."revoke_reason" is null or length(btrim("treatment_delegations"."revoke_reason")) between 3 and 500))
);
--> statement-breakpoint
ALTER TABLE "treatment_delegations" ADD CONSTRAINT "treatment_delegations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_delegations" ADD CONSTRAINT "treatment_delegations_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_delegations" ADD CONSTRAINT "treatment_delegations_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_delegations" ADD CONSTRAINT "treatment_delegations_doctor_fk" FOREIGN KEY ("tenant_id","doctor_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_delegations" ADD CONSTRAINT "treatment_delegations_recorded_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_delegations" ADD CONSTRAINT "treatment_delegations_revoked_by_fk" FOREIGN KEY ("tenant_id","revoked_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.treatment_delegations', 'tenant-shared', 'safety', '{}', 'delegation_record, delegation_revoke (src/modules/safety)', 'the branch where it is valid');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.treatment_delegations', 'never');--> statement-breakpoint
ALTER TABLE public.treatment_delegations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER treatment_delegations_guard BEFORE INSERT OR UPDATE OR DELETE ON public.treatment_delegations FOR EACH ROW EXECUTE FUNCTION public.treatment_delegations_guard();--> statement-breakpoint
ALTER TABLE public.treatment_delegations ENABLE ALWAYS TRIGGER treatment_delegations_guard;--> statement-breakpoint
CREATE TRIGGER treatment_delegations_no_truncate BEFORE TRUNCATE ON public.treatment_delegations FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.treatment_delegations ENABLE ALWAYS TRIGGER treatment_delegations_no_truncate;--> statement-breakpoint

CREATE INDEX "treatment_delegations_staff_idx" ON "treatment_delegations" USING btree ("tenant_id","staff_id","branch_id","category","valid_until");--> statement-breakpoint

CREATE TABLE "delegation_holds" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"hold_from" date,
	"reason" text NOT NULL,
	"set_by" uuid NOT NULL,
	"set_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "delegation_holds_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "delegation_holds_check" CHECK (length(btrim("delegation_holds"."reason")) between 3 and 500)
);
--> statement-breakpoint
ALTER TABLE "delegation_holds" ADD CONSTRAINT "delegation_holds_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delegation_holds" ADD CONSTRAINT "delegation_holds_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delegation_holds" ADD CONSTRAINT "delegation_holds_set_by_fk" FOREIGN KEY ("tenant_id","set_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.delegation_holds', 'tenant-shared', 'safety', '{}', 'delegation_hold_set (src/modules/safety)', 'the branch it is set for');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.delegation_holds', 'never');--> statement-breakpoint
ALTER TABLE public.delegation_holds ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER delegation_holds_guard BEFORE INSERT OR UPDATE OR DELETE ON public.delegation_holds FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.delegation_holds ENABLE ALWAYS TRIGGER delegation_holds_guard;--> statement-breakpoint
CREATE TRIGGER delegation_holds_no_truncate BEFORE TRUNCATE ON public.delegation_holds FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.delegation_holds ENABLE ALWAYS TRIGGER delegation_holds_no_truncate;--> statement-breakpoint


CREATE TABLE "treatment_confirmations" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"note" text,
	"confirmed_by" uuid NOT NULL,
	"confirmed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "treatment_confirmations_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "treatment_confirmations_execution_key" UNIQUE("tenant_id","execution_id"),
	CONSTRAINT "treatment_confirmations_check" CHECK ("treatment_confirmations"."note" is null or length(btrim("treatment_confirmations"."note")) between 3 and 1000)
);
--> statement-breakpoint
ALTER TABLE "treatment_confirmations" ADD CONSTRAINT "treatment_confirmations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_confirmations" ADD CONSTRAINT "treatment_confirmations_execution_fk" FOREIGN KEY ("tenant_id","execution_id") REFERENCES "public"."treatment_executions"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_confirmations" ADD CONSTRAINT "treatment_confirmations_confirmed_by_fk" FOREIGN KEY ("tenant_id","confirmed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.treatment_confirmations', 'tenant-shared', 'safety', '{}', 'treatment_confirm (src/modules/safety)', 'as the treatment');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.treatment_confirmations', 'never');--> statement-breakpoint
ALTER TABLE public.treatment_confirmations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER treatment_confirmations_guard BEFORE INSERT OR UPDATE OR DELETE ON public.treatment_confirmations FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.treatment_confirmations ENABLE ALWAYS TRIGGER treatment_confirmations_guard;--> statement-breakpoint
CREATE TRIGGER treatment_confirmations_no_truncate BEFORE TRUNCATE ON public.treatment_confirmations FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.treatment_confirmations ENABLE ALWAYS TRIGGER treatment_confirmations_no_truncate;--> statement-breakpoint


CREATE TABLE "treatment_device_lines" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"area" text NOT NULL,
	"settings" text NOT NULL,
	"corrects" uuid,
	"recorded_by" uuid NOT NULL,
	"recorded_as" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "treatment_device_lines_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "treatment_device_lines_corrects_key" UNIQUE("tenant_id","corrects"),
	CONSTRAINT "treatment_device_lines_check" CHECK (length(btrim("treatment_device_lines"."area")) between 2 and 120 and length(btrim("treatment_device_lines"."settings")) between 2 and 300)
);
--> statement-breakpoint
ALTER TABLE "treatment_device_lines" ADD CONSTRAINT "treatment_device_lines_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_device_lines" ADD CONSTRAINT "treatment_device_lines_execution_fk" FOREIGN KEY ("tenant_id","execution_id") REFERENCES "public"."treatment_executions"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_device_lines" ADD CONSTRAINT "treatment_device_lines_device_fk" FOREIGN KEY ("tenant_id","branch_id","device_id") REFERENCES "public"."branch_devices"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_device_lines" ADD CONSTRAINT "treatment_device_lines_corrects_fk" FOREIGN KEY ("tenant_id","corrects") REFERENCES "public"."treatment_device_lines"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_device_lines" ADD CONSTRAINT "treatment_device_lines_recorded_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.treatment_device_lines', 'tenant-shared', 'safety', '{}', 'device_line_record (src/modules/safety)', 'as the treatment');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.treatment_device_lines', 'never');--> statement-breakpoint
ALTER TABLE public.treatment_device_lines ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER treatment_device_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON public.treatment_device_lines FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.treatment_device_lines ENABLE ALWAYS TRIGGER treatment_device_lines_guard;--> statement-breakpoint
CREATE TRIGGER treatment_device_lines_no_truncate BEFORE TRUNCATE ON public.treatment_device_lines FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.treatment_device_lines ENABLE ALWAYS TRIGGER treatment_device_lines_no_truncate;--> statement-breakpoint

CREATE INDEX "treatment_device_lines_execution_idx" ON "treatment_device_lines" USING btree ("tenant_id","execution_id");--> statement-breakpoint

CREATE TABLE "staff_competence_letters" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"number" text NOT NULL,
	"issuer" text NOT NULL,
	"expires_on" date NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_as" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "staff_competence_letters_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "staff_competence_letters_check" CHECK (length(btrim("staff_competence_letters"."number")) between 2 and 80 and length(btrim("staff_competence_letters"."issuer")) between 2 and 120)
);
--> statement-breakpoint
ALTER TABLE "staff_competence_letters" ADD CONSTRAINT "staff_competence_letters_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_competence_letters" ADD CONSTRAINT "staff_competence_letters_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_competence_letters" ADD CONSTRAINT "staff_competence_letters_recorded_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.staff_competence_letters', 'tenant-shared', 'safety', '{}', 'staff_competence_record (src/modules/safety)', 'none; the doctor');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.staff_competence_letters', 'never');--> statement-breakpoint
ALTER TABLE public.staff_competence_letters ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER staff_competence_letters_guard BEFORE INSERT OR UPDATE OR DELETE ON public.staff_competence_letters FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.staff_competence_letters ENABLE ALWAYS TRIGGER staff_competence_letters_guard;--> statement-breakpoint
CREATE TRIGGER staff_competence_letters_no_truncate BEFORE TRUNCATE ON public.staff_competence_letters FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.staff_competence_letters ENABLE ALWAYS TRIGGER staff_competence_letters_no_truncate;--> statement-breakpoint


CREATE TABLE "staff_practice_places" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"outside_count" smallint NOT NULL,
	"stated_on" date NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "staff_practice_places_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "staff_practice_places_check" CHECK ("staff_practice_places"."outside_count" between 0 and 20)
);
--> statement-breakpoint
ALTER TABLE "staff_practice_places" ADD CONSTRAINT "staff_practice_places_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_practice_places" ADD CONSTRAINT "staff_practice_places_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_practice_places" ADD CONSTRAINT "staff_practice_places_recorded_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.staff_practice_places', 'tenant-shared', 'safety', '{}', 'staff_practice_places_set (src/modules/safety)', 'none; the doctor');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.staff_practice_places', 'never');--> statement-breakpoint
ALTER TABLE public.staff_practice_places ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER staff_practice_places_guard BEFORE INSERT OR UPDATE OR DELETE ON public.staff_practice_places FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.staff_practice_places ENABLE ALWAYS TRIGGER staff_practice_places_guard;--> statement-breakpoint
CREATE TRIGGER staff_practice_places_no_truncate BEFORE TRUNCATE ON public.staff_practice_places FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.staff_practice_places ENABLE ALWAYS TRIGGER staff_practice_places_no_truncate;--> statement-breakpoint


INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('supervisor_chosen', 'Anda dipilih sebagai dokter supervisi', '{doctor}', '{visit}', false),
  ('delegation_due', 'Pelimpahan tindakan hampir habis', '{facility_head,doctor}', '{treatment_delegation}', false),
  ('competence_letter_due', 'Surat kompetensi dokter hampir habis', '{owner,facility_head}', '{competence_letter}', false);--> statement-breakpoint

-- ── 1. Delegation ───────────────────────────────────────────────────────────────────────────────────────────────
-- A letter speaks for the doctor who signed it: once that doctor no longer works at the branch as a doctor it counts as lapsed (PROVISIONAL, CLINICAL-31).
CREATE FUNCTION public.delegation_state(p_tenant uuid, p_branch uuid, p_staff uuid, p_category text, p_on date) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN bool_or(d.valid_from <= p_on AND d.valid_until >= p_on AND public.consent_staff_role(p_tenant, d.doctor_id, p_branch, 'doctor')) THEN 'valid' WHEN bool_or(d.valid_from <= p_on) THEN 'expired' ELSE 'missing' END
    FROM public.treatment_delegations d WHERE d.tenant_id = p_tenant AND d.branch_id = p_branch AND d.staff_id = p_staff AND d.category = p_category AND d.revoked_at IS NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.delegation_state(uuid, uuid, uuid, text, date) FROM PUBLIC;--> statement-breakpoint

-- From when a missing delegation holds the start at this branch; null = it only warns. The latest row decides.
CREATE FUNCTION public.delegation_hold_from(p_tenant uuid, p_branch uuid) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT h.hold_from FROM public.delegation_holds h WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch ORDER BY h.set_at DESC, h.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.delegation_hold_from(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.staff_on_leave(p_tenant uuid, p_staff uuid, p_branch uuid, p_on date) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.staff_leave l WHERE l.tenant_id = p_tenant AND l.staff_id = p_staff AND l.branch_id = p_branch AND l.cancelled_at IS NULL AND p_on BETWEEN l.from_date AND l.to_date)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_on_leave(uuid, uuid, uuid, date) FROM PUBLIC;--> statement-breakpoint

-- May this category be delegated to this person at all? (delegation_floor, 0055: the profession's ceiling is performs or supervised.)
CREATE FUNCTION public.delegation_allowed(p_tenant uuid, p_branch uuid, p_staff uuid, p_category text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM unnest(ARRAY['nurse','therapist']) r LEFT JOIN public.delegation_floor f ON f.category = p_category AND f.profession = r
                  WHERE public.consent_staff_role(p_tenant, p_staff, p_branch, r) AND coalesce(f.max_mode, 'performs') IN ('performs','supervised'))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.delegation_allowed(uuid, uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint

-- p: {staff_id, category, valid_from, valid_until, paper_ref, doctor_id? (the facility head names the doctor who signed; a doctor records their own)}.
CREATE FUNCTION public.delegation_record(p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['doctor','facility_head'], p_branch);
  v_staff uuid;
  v_doctor uuid;
  v_from date;
  v_until date;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(p ->> 'category', '') NOT IN ('filler','toxin','threads','laser_ablative','injection','infusion','laser_non_ablative','peeling_chemical','microneedling','facial','body_treatment','consultation') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: category' USING ERRCODE = '22023';
  END IF;
  v_from := public.safety_date(p, 'valid_from'); v_until := public.safety_date(p, 'valid_until');
  IF v_until < v_from OR v_until < public.safety_today(a.tenant_id, a.branch_id) OR v_until > v_from + 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: valid_until' USING ERRCODE = '22023';
  END IF;
  SELECT s.id INTO v_staff FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id::text = p ->> 'staff_id';
  IF v_staff IS NULL OR NOT (public.consent_staff_role(a.tenant_id, v_staff, a.branch_id, 'nurse') OR public.consent_staff_role(a.tenant_id, v_staff, a.branch_id, 'therapist')) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  IF a.role = 'doctor' THEN
    v_doctor := a.staff_id;
  ELSE
    SELECT s.id INTO v_doctor FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id::text = p ->> 'doctor_id';
  END IF;
  IF v_doctor IS NULL OR v_doctor = v_staff OR NOT public.consent_staff_role(a.tenant_id, v_doctor, a.branch_id, 'doctor') OR NOT public.credential_valid(v_doctor, a.branch_id, clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: doctor' USING ERRCODE = '22023';
  END IF;
  IF NOT public.delegation_allowed(a.tenant_id, a.branch_id, v_staff, p ->> 'category') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_delegable' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.treatment_delegations (tenant_id, branch_id, staff_id, category, doctor_id, valid_from, valid_until, paper_ref, recorded_by, recorded_as)
  VALUES (a.tenant_id, a.branch_id, v_staff, p ->> 'category', v_doctor, v_from, v_until, public.safety_text(p, 'paper_ref', 2, 200, true), a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'treatment_delegation', v_id, 'success', 'delegation_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.delegation_record(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.delegation_record(uuid, jsonb) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.delegation_revoke(p_delegation uuid, p jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['doctor','facility_head'], NULLIF(current_setting('app.active_branch_id', true), '')::uuid);
  d public.treatment_delegations;
BEGIN
  SELECT * INTO d FROM public.treatment_delegations x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_delegation FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: delegation not found' USING ERRCODE = 'P0002';
  END IF;
  IF d.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: delegation_revoked' USING ERRCODE = '55000';
  END IF;
  UPDATE public.treatment_delegations SET revoked_at = clock_timestamp(), revoked_by = a.staff_id, revoke_reason = public.safety_text(p, 'reason', 3, 500, true) WHERE tenant_id = d.tenant_id AND id = d.id;
  PERFORM public.audit_append('settings_change', 'treatment_delegation', d.id, 'success', 'delegation_revoked');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.delegation_revoke(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.delegation_revoke(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- p: {from (a date from today on, or absent: only warn), reason}. A new row; what was started before stays as it was.
CREATE FUNCTION public.delegation_hold_set(p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['facility_head'], p_branch);
  v_from date;
  v_id uuid;
BEGIN
  IF nullif(p ->> 'from', '') IS NOT NULL THEN
    v_from := public.safety_date(p, 'from');
    IF v_from < public.safety_today(a.tenant_id, a.branch_id) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: from' USING ERRCODE = '22023';
    END IF;
  END IF;
  INSERT INTO public.delegation_holds (tenant_id, branch_id, hold_from, reason, set_by) VALUES (a.tenant_id, a.branch_id, v_from, public.safety_text(p, 'reason', 3, 500, true), a.staff_id) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'delegation_hold', v_id, 'success', 'delegation_hold_set');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.delegation_hold_set(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.delegation_hold_set(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- A doctor of the branch, not the one who performed, confirms a finished treatment that was done under supervision.
CREATE FUNCTION public.treatment_confirm(p_execution uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_actor(ARRAY['doctor'], NULLIF(current_setting('app.active_branch_id', true), '')::uuid);
  e public.treatment_executions;
  v_id uuid;
BEGIN
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_execution;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: treatment not found' USING ERRCODE = 'P0002';
  END IF;
  IF e.performer_staff_id = a.staff_id OR NOT public.credential_valid(a.staff_id, a.branch_id, clock_timestamp()) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: another licensed doctor confirms' USING ERRCODE = '42501';
  END IF;
  IF e.state <> 'finished' OR e.supervisor_staff_id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_delegated' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.treatment_confirmations (tenant_id, execution_id, note, confirmed_by) VALUES (e.tenant_id, e.id, public.safety_text(p, 'note', 3, 1000, false), a.staff_id)
    ON CONFLICT (tenant_id, execution_id) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: treatment_confirmed' USING ERRCODE = '55000';
  END IF;
  PERFORM public.audit_append('sign', 'treatment_execution', e.id, 'success', 'delegated_treatment_confirmed');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_confirm(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_confirm(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- The page Pelimpahan Tindakan of the active branch. A nurse reads their own delegations only and no patient.
CREATE FUNCTION public.delegation_overview() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.safety_reader(ARRAY['doctor','facility_head','nurse']);
  v_today date;
  v_all boolean := a.role IN ('doctor','facility_head');
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: no active branch' USING ERRCODE = '42501';
  END IF;
  v_today := public.safety_today(a.tenant_id, a.branch_id);
  IF a.role = 'doctor' THEN
    PERFORM public.audit_append('clinical_read', 'treatment_delegation', NULL, 'success', 'delegated_treatments_listed');
  END IF;
  RETURN jsonb_build_object('role', a.role, 'today', v_today, 'can_write', v_all, 'can_hold', a.role = 'facility_head', 'hold_from', public.delegation_hold_from(a.tenant_id, a.branch_id),
    'staff', CASE WHEN v_all THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name,
          'categories', (SELECT coalesce(jsonb_agg(c), '[]'::jsonb) FROM unnest(ARRAY['filler','toxin','threads','laser_ablative','injection','infusion','laser_non_ablative','peeling_chemical','microneedling','facial','body_treatment','consultation']) c WHERE public.delegation_allowed(a.tenant_id, a.branch_id, s.id, c))) ORDER BY s.display_name, s.id)
        FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id <> a.staff_id AND (public.consent_staff_role(a.tenant_id, s.id, a.branch_id, 'nurse') OR public.consent_staff_role(a.tenant_id, s.id, a.branch_id, 'therapist'))), '[]'::jsonb) ELSE '[]'::jsonb END,
    'doctors', CASE WHEN a.role = 'facility_head' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s WHERE s.tenant_id = a.tenant_id AND public.consent_staff_role(a.tenant_id, s.id, a.branch_id, 'doctor') AND public.credential_valid(s.id, a.branch_id, clock_timestamp())), '[]'::jsonb) ELSE '[]'::jsonb END,
    'delegations', coalesce((SELECT jsonb_agg(x.j ORDER BY x.revoked, x.valid_until DESC, x.id) FROM (
        SELECT d.id, d.valid_until, d.revoked_at IS NOT NULL AS revoked, jsonb_strip_nulls(jsonb_build_object('id', d.id, 'staff_id', d.staff_id, 'staff_name', n.display_name, 'category', d.category, 'doctor_name', dr.display_name,
                 'valid_from', d.valid_from, 'valid_until', d.valid_until, 'paper_ref', d.paper_ref, 'revoked_at', d.revoked_at, 'revoke_reason', d.revoke_reason,
                 'state', CASE WHEN d.revoked_at IS NOT NULL THEN 'revoked' WHEN d.valid_until < v_today THEN 'expired' WHEN NOT public.consent_staff_role(a.tenant_id, d.doctor_id, a.branch_id, 'doctor') THEN 'doctor_left' WHEN d.valid_from > v_today THEN 'future' WHEN d.valid_until <= v_today + 30 THEN 'ending' ELSE 'valid' END)) AS j
          FROM public.treatment_delegations d JOIN public.staff n ON n.tenant_id = d.tenant_id AND n.id = d.staff_id JOIN public.staff dr ON dr.tenant_id = d.tenant_id AND dr.id = d.doctor_id
         WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND (v_all OR d.staff_id = a.staff_id) ORDER BY d.revoked_at IS NOT NULL, d.valid_until DESC, d.id LIMIT 200) x), '[]'::jsonb),
    -- finished under supervision in the last 30 days and not confirmed yet, oldest first
    'to_confirm', CASE WHEN a.role = 'doctor' THEN coalesce((SELECT jsonb_agg(y.j ORDER BY y.at, y.id) FROM (
        SELECT e.id, e.finished_at AS at, jsonb_strip_nulls(jsonb_build_object('execution_id', e.id, 'visit_id', e.visit_id, 'treatment', cv.name, 'patient_name', p.full_name, 'patient_mrn', p.mrn, 'performer_name', n.display_name,
                 'mine', e.supervisor_staff_id = a.staff_id, 'finished_at', e.finished_at, 'outcome', e.outcome, 'stop_reason', e.stop_reason)) AS j
          FROM public.treatment_executions e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id JOIN public.patients p ON p.tenant_id = v.tenant_id AND p.id = v.patient_id
          JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
          JOIN public.staff n ON n.tenant_id = e.tenant_id AND n.id = e.performer_staff_id
         WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.state = 'finished' AND e.supervisor_staff_id IS NOT NULL AND e.performer_staff_id <> a.staff_id AND e.finished_at > clock_timestamp() - interval '30 days'
           AND NOT EXISTS (SELECT 1 FROM public.treatment_confirmations c WHERE c.tenant_id = e.tenant_id AND c.execution_id = e.id)
         ORDER BY e.finished_at, e.id LIMIT 100) y), '[]'::jsonb) ELSE '[]'::jsonb END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.delegation_overview() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.delegation_overview() TO clinic_app;--> statement-breakpoint

-- The supervising doctor is told when chosen (rule CLINICAL-31). Every start writes this row once, whichever command made it.
CREATE FUNCTION public.treatment_supervisor_told() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.supervisor_staff_id IS DISTINCT FROM NEW.started_by THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
    VALUES (NEW.tenant_id, 'supervisor_chosen', NEW.supervisor_staff_id, NEW.branch_id, 'visit', NEW.visit_id, NEW.started_by);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_supervisor_told() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER treatment_executions_supervisor_told AFTER INSERT ON public.treatment_executions FOR EACH ROW WHEN (NEW.supervisor_staff_id IS NOT NULL AND NEW.state = 'started') EXECUTE FUNCTION public.treatment_supervisor_told();--> statement-breakpoint


CREATE OR REPLACE FUNCTION public.treatment_start_check(p_visit uuid, p_items uuid[], p_performer uuid, p_supervisor uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
  e public.examinations;
  v_plan uuid;
  k public.procedure_consents;
  b text[] := '{}';
  v_mode text;
  w text[] := '{}';
  v_today date;
  v_hold boolean;
  v_category text;
  v_paper text;
  t public.plan_items;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','nurse','therapist','facility_head','records_officer') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not check treatment start' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_items IS NULL OR cardinality(p_items) = 0 OR p_performer IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start_check' USING ERRCODE = '22023';
  END IF;
  -- The requested items: of one active plan of the visit's patient cluster.
  SELECT min(c.id::text)::uuid INTO v_plan FROM public.plan_items x JOIN public.care_plans c ON c.tenant_id = x.tenant_id AND c.id = x.plan_id
   WHERE x.tenant_id = v.tenant_id AND x.id = ANY (p_items) AND c.state = 'active'
     AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))
  HAVING count(DISTINCT c.id) = 1 AND count(*) = cardinality(p_items);
  IF v_plan IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: plan items not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id;
  IF e.id IS NULL OR e.state <> 'signed' THEN
    b := b || 'examination_unsigned'::text;
  END IF;
  IF NOT public.credential_valid(p_performer, v.branch_id, clock_timestamp()) THEN
    b := b || CASE WHEN public.consent_credential_lapsed(v.tenant_id, p_performer, v.branch_id) THEN 'credential_expired' ELSE 'credential_missing' END;
  END IF;
  -- 0231: the written delegation and the presence of the supervising doctor; blockers only from the branch's own date, else warnings.
  v_today := public.safety_today(v.tenant_id, v.branch_id);
  v_hold := coalesce(public.delegation_hold_from(v.tenant_id, v.branch_id) <= v_today, false);
  FOR t IN SELECT * FROM public.plan_items x WHERE x.tenant_id = v.tenant_id AND x.id = ANY (p_items) ORDER BY x.stage, x.id LOOP
    v_mode := public.consent_mode(v.tenant_id, v.branch_id, p_performer, t.catalog_version_id);
    IF v_mode IN ('none','assists')
       OR v_mode = 'supervised' AND NOT (p_supervisor IS NOT NULL AND p_supervisor <> p_performer
                                         AND public.consent_staff_role(v.tenant_id, p_supervisor, v.branch_id, 'doctor')
                                         AND public.credential_valid(p_supervisor, v.branch_id, clock_timestamp())) THEN
      IF NOT 'not_eligible' = ANY (b) THEN b := b || 'not_eligible'::text; END IF;
    END IF;
    IF v_mode = 'supervised' THEN
      SELECT cv.category INTO v_category FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.id = t.catalog_version_id;
      IF v_category IS NOT NULL THEN
        v_paper := public.delegation_state(v.tenant_id, v.branch_id, p_performer, v_category, v_today);
        IF v_paper <> 'valid' AND NOT 'delegation_' || v_paper = ANY (w) THEN w := w || ('delegation_' || v_paper); END IF;
      END IF;
      IF p_supervisor IS NOT NULL AND public.staff_on_leave(v.tenant_id, p_supervisor, v.branch_id, v_today) AND NOT 'supervisor_away' = ANY (w) THEN w := w || 'supervisor_away'::text; END IF;
    END IF;
    IF NOT 'contraindication_unresolved' = ANY (b) AND (
         EXISTS (SELECT 1 FROM public.contraindication_reviews r WHERE r.tenant_id = v.tenant_id AND r.examination_id = e.id AND r.plan_item_id = t.id AND r.decision = 'blocked')
         OR EXISTS (SELECT 1 FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.id = t.catalog_version_id AND NULLIF(btrim(cv.contraindications), '') IS NOT NULL)
            AND NOT EXISTS (SELECT 1 FROM public.contraindication_reviews r WHERE r.tenant_id = v.tenant_id AND r.examination_id = e.id AND r.plan_item_id = t.id AND r.decision = 'cleared')) THEN
      b := b || 'contraindication_unresolved'::text;
    END IF;
  END LOOP;
  -- Consent (PR-11, CLIN-022): the active consent covers the plan's active items per (stage, version, unit). A dose
  -- where none was consented is a group of another unit (dose_unit is set exactly when a dose is), so it has no match.
  SELECT * INTO k FROM public.procedure_consents x WHERE x.tenant_id = v.tenant_id AND x.plan_id = v_plan AND x.state = 'active';
  IF k.id IS NULL THEN
    b := b || 'consent_missing'::text;
  ELSIF EXISTS (SELECT 1 FROM public.plan_items x WHERE x.tenant_id = v.tenant_id AND x.id = ANY (p_items) AND x.removed_at IS NOT NULL)
     -- 0147 (SET-47): a consent past its validity window no longer covers the plan.
     OR public.consent_state(v.tenant_id, v_plan) <> 'active'
     OR EXISTS (
       WITH plan AS (SELECT stage, catalog_version_id AS ver, coalesce(dose_unit, '') AS unit, sum(qty) AS qty, sum(dose_micro) AS dose
                       FROM public.plan_items WHERE tenant_id = v.tenant_id AND plan_id = v_plan AND removed_at IS NULL GROUP BY 1, 2, 3),
            cons AS (SELECT stage, catalog_version_id AS ver, coalesce(dose_unit, '') AS unit, sum(qty) AS qty, sum(dose_micro) AS dose
                       FROM public.procedure_consent_items WHERE tenant_id = k.tenant_id AND consent_id = k.id GROUP BY 1, 2, 3)
       SELECT 1 FROM plan LEFT JOIN cons USING (stage, ver, unit)
        WHERE cons.ver IS NULL OR plan.qty > cons.qty OR coalesce(plan.dose, 0) > coalesce(cons.dose, 0)) THEN
    b := b || 'consent_mismatch'::text;
  END IF;
  IF v_hold THEN
    b := b || w;
    w := '{}';
  END IF;
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'treatment_start_checked');
  RETURN jsonb_build_object('ok', cardinality(b) = 0, 'blockers', to_jsonb(b), 'warnings', to_jsonb(w), 'plan_id', v_plan, 'consent_id', k.id);
END
$$;--> statement-breakpoint


-- ── 2. The device line ──────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.device_line_record(p_execution uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions;
  v_device uuid;
  v_corrects uuid;
  v_id uuid;
BEGIN
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_execution;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: treatment not found' USING ERRCODE = 'P0002';
  END IF;
  IF e.started_at < clock_timestamp() - interval '7 days' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: device_line_late' USING ERRCODE = '55000';
  END IF;
  SELECT d.id INTO v_device FROM public.branch_devices d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.id::text = p ->> 'device_id' AND (d.is_active OR nullif(p ->> 'corrects', '') IS NOT NULL);
  IF v_device IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: device not found' USING ERRCODE = 'P0002';
  END IF;
  IF nullif(p ->> 'corrects', '') IS NOT NULL THEN
    SELECT l.id INTO v_corrects FROM public.treatment_device_lines l WHERE l.tenant_id = a.tenant_id AND l.execution_id = e.id AND l.id::text = p ->> 'corrects';
    IF v_corrects IS NULL THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: line not found' USING ERRCODE = 'P0002';
    END IF;
    IF EXISTS (SELECT 1 FROM public.treatment_device_lines l WHERE l.tenant_id = a.tenant_id AND l.corrects = v_corrects) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: device_line_corrected' USING ERRCODE = '55000';
    END IF;
  END IF;
  INSERT INTO public.treatment_device_lines (tenant_id, branch_id, execution_id, device_id, area, settings, corrects, recorded_by, recorded_as)
  VALUES (a.tenant_id, a.branch_id, e.id, v_device, public.safety_text(p, 'area', 2, 120, true), public.safety_text(p, 'settings', 2, 300, true), v_corrects, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('sign', 'treatment_execution', e.id, 'success', 'device_line_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.device_line_record(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.device_line_record(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- What the checklist of a visit shows beside treatment_get: delegations of the people who may do each item under supervision, doctors on leave, the
-- devices with an overdue calibration, the device lines of this visit, the doctor's confirmation and, per device, the last line of the same treatment and patient
-- before this visit.
CREATE FUNCTION public.treatment_room_notes(p_visit uuid) RETURNS jsonb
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
  RETURN jsonb_build_object('hold', coalesce(public.delegation_hold_from(v.tenant_id, v.branch_id) <= v_today, false),
    'away', coalesce((SELECT jsonb_agg(s.display_name ORDER BY s.display_name) FROM public.staff s WHERE s.tenant_id = v.tenant_id AND public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'doctor')
        AND public.staff_on_leave(v.tenant_id, s.id, v.branch_id, v_today)), '[]'::jsonb),
    'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'overdue', EXISTS (SELECT 1 FROM public.device_schedules c WHERE c.tenant_id = d.tenant_id AND c.device_id = d.id AND c.active AND c.next_due_on < v_today)) ORDER BY d.label, d.id)
        FROM public.branch_devices d WHERE d.tenant_id = v.tenant_id AND d.branch_id = v.branch_id AND d.is_active AND d.device_type <> 'centrifuge'), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'category', cv.category,
        'uses_device', coalesce(cv.category IN ('laser_ablative','laser_non_ablative','microneedling'), false) OR EXISTS (SELECT 1 FROM public.service_resources r WHERE r.tenant_id = cv.tenant_id AND r.version_id = cv.id AND r.kind = 'device' AND r.code <> 'centrifuge'),
        'delegations', CASE WHEN cv.category IS NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'state', public.delegation_state(v.tenant_id, v.branch_id, s.id, cv.category, v_today)) ORDER BY s.display_name, s.id)
            FROM public.staff s WHERE s.tenant_id = v.tenant_id AND public.consent_mode(v.tenant_id, v.branch_id, s.id, t.catalog_version_id) = 'supervised'), '[]'::jsonb) END,
        'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'device_id', l.device_id, 'device', d.label, 'area', l.area, 'settings', l.settings, 'by', s.display_name, 'at', l.recorded_at) ORDER BY l.recorded_at, l.id)
            FROM public.treatment_device_lines l JOIN public.treatment_executions e ON e.tenant_id = l.tenant_id AND e.id = l.execution_id JOIN public.branch_devices d ON d.tenant_id = l.tenant_id AND d.id = l.device_id
            JOIN public.staff s ON s.tenant_id = l.tenant_id AND s.id = l.recorded_by
           WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)), '[]'::jsonb),
        'confirmed', (SELECT jsonb_build_object('by', s.display_name, 'at', f.confirmed_at, 'note', f.note) FROM public.treatment_confirmations f JOIN public.treatment_executions e ON e.tenant_id = f.tenant_id AND e.id = f.execution_id
            JOIN public.staff s ON s.tenant_id = f.tenant_id AND s.id = f.confirmed_by WHERE f.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id ORDER BY f.confirmed_at DESC LIMIT 1),
        'previous', coalesce((SELECT jsonb_agg(q.j) FROM (
            SELECT DISTINCT ON (l.device_id) jsonb_build_object('device_id', l.device_id, 'area', l.area, 'settings', l.settings, 'at', e.started_at) AS j
              FROM public.treatment_device_lines l JOIN public.treatment_executions e ON e.tenant_id = l.tenant_id AND e.id = l.execution_id JOIN public.visits o ON o.tenant_id = e.tenant_id AND o.id = e.visit_id
              JOIN public.plan_items ot ON ot.tenant_id = e.tenant_id AND ot.id = e.plan_item_id JOIN public.catalog_versions ov ON ov.tenant_id = ot.tenant_id AND ov.id = ot.catalog_version_id
             WHERE l.tenant_id = v.tenant_id AND o.id <> v.id AND o.checked_in_at < v.checked_in_at AND o.patient_id = ANY (v_people) AND ov.item_id = cv.item_id AND l.branch_id = v.branch_id
               AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)
             ORDER BY l.device_id, e.started_at DESC, l.recorded_at DESC) q), '[]'::jsonb)))
      FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
     WHERE t.tenant_id = v.tenant_id AND (t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY (v_people)
           OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_room_notes(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_room_notes(uuid) TO clinic_app;--> statement-breakpoint

-- ── 3. Competence letter and practice places ────────────────────────────────────────────────────────────────────
-- Owner and Admin Pusat for every doctor of the clinic, the facility head for the doctors of the active branch.
CREATE FUNCTION public.competence_actor(OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.tenant_actor_lock() a;
  IF role NOT IN ('owner','admin_pusat','facility_head') OR role = 'facility_head' AND branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not use the competence register' USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.competence_actor() FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.competence_doctor(p_tenant uuid, p_role text, p_branch uuid, p_staff uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.staff_branches b WHERE b.tenant_id = p_tenant AND b.staff_id = p_staff AND b.role = 'doctor' AND (p_role <> 'facility_head' OR b.branch_id = p_branch)
                   AND public.consent_staff_role(p_tenant, p_staff, b.branch_id, 'doctor'))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.competence_doctor(uuid, text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.staff_competence_record(p_staff uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.competence_actor();
  v_id uuid;
BEGIN
  IF NOT public.competence_doctor(a.tenant_id, a.role, a.branch_id, p_staff) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: doctor not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.staff_competence_letters (tenant_id, staff_id, number, issuer, expires_on, recorded_by, recorded_as)
  VALUES (a.tenant_id, p_staff, public.safety_text(p, 'number', 2, 80, true), public.safety_text(p, 'issuer', 2, 120, true), public.safety_date(p, 'expires_on'), a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'competence_letter', v_id, 'success', 'competence_letter_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_competence_record(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_competence_record(uuid, jsonb) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.staff_practice_places_set(p_staff uuid, p_outside integer) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.competence_actor();
  v_id uuid;
BEGIN
  IF NOT public.competence_doctor(a.tenant_id, a.role, a.branch_id, p_staff) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: doctor not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_outside IS NULL OR p_outside NOT BETWEEN 0 AND 20 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: outside' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.staff_practice_places (tenant_id, staff_id, outside_count, stated_on, recorded_by) VALUES (a.tenant_id, p_staff, p_outside, (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date, a.staff_id) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'practice_places', v_id, 'success', 'practice_places_stated');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_practice_places_set(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_practice_places_set(uuid, integer) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.staff_competence_overview() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.competence_actor();
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  RETURN jsonb_build_object('today', v_today,
    'doctors', coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'branches', br.names,
          'letter', CASE WHEN l.id IS NOT NULL THEN jsonb_build_object('number', l.number, 'issuer', l.issuer, 'expires_on', l.expires_on) END,
          'state', CASE WHEN l.id IS NULL THEN 'missing' WHEN l.expires_on < v_today THEN 'expired' WHEN l.expires_on <= v_today + 60 THEN 'ending' ELSE 'valid' END,
          'outside', o.outside_count, 'stated_on', o.stated_on, 'places', br.n + coalesce(o.outside_count, 0), 'too_many', br.n + coalesce(o.outside_count, 0) > 3) ORDER BY s.display_name, s.id)
        FROM public.staff s
        CROSS JOIN LATERAL (SELECT count(*)::integer AS n, jsonb_agg(b.name ORDER BY b.name) AS names FROM public.branches b WHERE b.tenant_id = s.tenant_id AND public.consent_staff_role(s.tenant_id, s.id, b.id, 'doctor')) br
        LEFT JOIN LATERAL (SELECT x.* FROM public.staff_competence_letters x WHERE x.tenant_id = s.tenant_id AND x.staff_id = s.id ORDER BY x.recorded_at DESC, x.id DESC LIMIT 1) l ON true
        LEFT JOIN LATERAL (SELECT x.* FROM public.staff_practice_places x WHERE x.tenant_id = s.tenant_id AND x.staff_id = s.id ORDER BY x.recorded_at DESC, x.id DESC LIMIT 1) o ON true
       WHERE s.tenant_id = a.tenant_id AND br.n > 0 AND public.competence_doctor(a.tenant_id, a.role, a.branch_id, s.id)), '[]'::jsonb),
    -- CLINICAL-33: one person answering for more than one branch. A warning, no block.
    'shared_heads', coalesce((SELECT jsonb_agg(jsonb_build_object('name', s.display_name, 'branches', h.names) ORDER BY s.display_name, s.id) FROM public.staff s
        CROSS JOIN LATERAL (SELECT count(*) AS n, jsonb_agg(b.name ORDER BY b.name) AS names, bool_or(b.id = a.branch_id) AS here FROM public.branches b WHERE b.tenant_id = s.tenant_id AND public.consent_staff_role(s.tenant_id, s.id, b.id, 'facility_head')) h
       WHERE s.tenant_id = a.tenant_id AND h.n > 1 AND (a.role <> 'facility_head' OR h.here)), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_competence_overview() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_competence_overview() TO clinic_app;--> statement-breakpoint

-- ── The daily reminders of one clinic: competence letters 60 and 30 days before their end, delegations 30 days before. Once per paper and step. ──
CREATE FUNCTION public.staff_paper_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  x record;
  v_today date := coalesce(p_today, (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date);
  v_new uuid;
  v_sent integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'staff_paper_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenants_registry r WHERE r.id = p_tenant AND r.lifecycle_state IN ('onboarding','live','suspended')) THEN
    RETURN 0;
  END IF;
  FOR x IN
    SELECT CASE WHEN l.expires_on - v_today <= 30 THEN 'competence_30' ELSE 'competence_60' END AS kind, l.id, l.expires_on AS due, l.staff_id, NULL::uuid AS branch_id
      FROM public.staff_competence_letters l WHERE l.tenant_id = p_tenant AND l.expires_on BETWEEN v_today AND v_today + 60 AND public.competence_doctor(p_tenant, 'owner', NULL, l.staff_id)
       AND NOT EXISTS (SELECT 1 FROM public.staff_competence_letters n WHERE n.tenant_id = l.tenant_id AND n.staff_id = l.staff_id AND (n.recorded_at, n.id) > (l.recorded_at, l.id))
    UNION ALL
    SELECT 'delegation_30', d.id, d.valid_until, d.staff_id, d.branch_id FROM public.treatment_delegations d WHERE d.tenant_id = p_tenant AND d.revoked_at IS NULL AND d.valid_until BETWEEN v_today AND v_today + 30
       AND public.delegation_allowed(p_tenant, d.branch_id, d.staff_id, d.category)
       AND NOT EXISTS (SELECT 1 FROM public.treatment_delegations n WHERE n.tenant_id = d.tenant_id AND n.branch_id = d.branch_id AND n.staff_id = d.staff_id AND n.category = d.category AND n.revoked_at IS NULL AND n.valid_until > d.valid_until)
    ORDER BY 2
  LOOP
    v_new := NULL;
    INSERT INTO public.safety_alerts (tenant_id, kind, subject_id, due_on, alerted_on) VALUES (p_tenant, x.kind, x.id, x.due, v_today) ON CONFLICT (tenant_id, kind, subject_id, due_on) DO NOTHING RETURNING id INTO v_new;
    CONTINUE WHEN v_new IS NULL;
    IF x.kind = 'delegation_30' THEN
      INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id) VALUES (p_tenant, 'delegation_due', 'facility_head', x.branch_id, 'treatment_delegation', x.id);
    ELSE
      INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id) VALUES (p_tenant, 'competence_letter_due', 'owner', NULL, 'competence_letter', x.id);
      INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
      SELECT p_tenant, 'competence_letter_due', 'facility_head', b.id, 'competence_letter', x.id FROM public.branches b WHERE b.tenant_id = p_tenant AND public.consent_staff_role(p_tenant, x.staff_id, b.id, 'doctor');
    END IF;
    v_sent := v_sent + 1;
  END LOOP;
  RETURN v_sent;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_paper_scan_tenant(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_paper_scan_tenant(uuid, date) TO clinic_app;--> statement-breakpoint

-- /pelimpahan joins the reserved slugs (src/lib/hosts.ts RESERVED_SEGMENTS; parity: tests/public/site.test.ts). Newest body: 0185.
CREATE OR REPLACE FUNCTION public.public_site_reserved_slugs() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY[
    'aftercare','antrean','api','apotek','audit','ekspor','hari-ini','jadwal',
    'jadwal-staf','kampanye','kasir','katalog','keluhan','kepatuhan','keuangan',
    'komisi','laporan','layanan','lead','logbook','masuk','otomasi','pasien',
    'pasienku','pembelian','pemeriksaan','pendampingan','pengaturan','pengguna-akses',
    'permintaan','persetujuan','persetujuan-tindakan','pesan','piutang','privasi',
    'ringkasan','ruang','satusehat','saya','simulasi','situs','staf','stok',
    'templat','vendor','verifikasi','terkunci','aktifkan-2fa','dev','undangan','layar-antrean',
    'media','klinikmu','ajukan-demo','pelimpahan'
  ]::text[];
$$;
