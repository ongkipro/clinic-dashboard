-- 0219_exam_hand_over: b-clinic-1 (P20 part 2, RULEBOOK rules 110, 111, 112 and 126; clinical, R3; provisional until the responsible doctor and,
-- for the correction window, the lawyer confirm).
--   1. exam_draft_events (new, insert-only): the unchangeable copy of an unsigned draft with who and when, at a hand-over, a takeover, the close
--      of the visit, and when the facility head closes a draft nobody can sign. Read as record_versions.
--   2. examinations: state "unfinished" (that last case: never signed, final), signed_late (signed after the day of the visit) and
--      safety_answers (the doctor's own safety questions). Null and '{}' for every row before this migration.
--   3. examinations_guard (newest body 0071): the author changes only with the copy that names both doctors; "unfinished" only with its note.
--   4. record_content (only body 0071): the signer's own fact decisions only; the safety answers when there are any; the names of the parts
--      changed after the visit closed. An examination without these keeps the same content, so the same hash.
--   5. exam_hand_over, exam_take_over, exam_close_unfinished, exam_hand_over_options (new).
--   6. exam_save, mark_set, mark_remove (only bodies 0070): also after the visit closed. The care plan stays closed with the visit (exam_draft).
--   7. record_sign(uuid) (0071): stores signed_late. record_correct (newest body 0169): no correction window then, only a signed addendum.
--      Amends DEC-159. An examination signed before this migration keeps its 48 hours.
--   8. exam_answers_save (new). exam_sheet (newest body 0206): the copies, the answers, the booked category, and cleared allergies without an intake.
--      intake_value_before (newest body 0206): the decisions of the author only.
-- Volatility, SECURITY DEFINER, search_path, grants, locks and the tenant / role / branch checks of the re-created functions are unchanged.

-- 1
CREATE TABLE "exam_draft_events" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"examination_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"kind" text NOT NULL,
	"author_id" uuid NOT NULL,
	"to_staff_id" uuid,
	"content" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"reason" text,
	"contact_note" text,
	"created_by" uuid NOT NULL,
	"created_as" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "exam_draft_events_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "exam_draft_events_seq_key" UNIQUE("tenant_id","examination_id","seq"),
	CONSTRAINT "exam_draft_events_check" CHECK ("exam_draft_events"."seq" >= 1 and "exam_draft_events"."kind" in ('handed','taken','visit_closed','unfinished')
      and (("exam_draft_events"."kind" in ('handed','taken')) = ("exam_draft_events"."to_staff_id" is not null)) and "exam_draft_events"."to_staff_id" is distinct from "exam_draft_events"."author_id"
      and (("exam_draft_events"."kind" = 'visit_closed') = ("exam_draft_events"."reason" is null)) and ("exam_draft_events"."reason" is null or length(btrim("exam_draft_events"."reason")) between 3 and 1000)
      and (("exam_draft_events"."kind" = 'taken') = ("exam_draft_events"."contact_note" is not null)) and ("exam_draft_events"."contact_note" is null or length(btrim("exam_draft_events"."contact_note")) between 3 and 300)
      and jsonb_typeof("exam_draft_events"."content") = 'object' and "exam_draft_events"."content_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "exam_draft_events" ADD CONSTRAINT "exam_draft_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_draft_events" ADD CONSTRAINT "exam_draft_events_exam_fk" FOREIGN KEY ("tenant_id","branch_id","examination_id") REFERENCES "public"."examinations"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_draft_events" ADD CONSTRAINT "exam_draft_events_author_fk" FOREIGN KEY ("tenant_id","author_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_draft_events" ADD CONSTRAINT "exam_draft_events_to_fk" FOREIGN KEY ("tenant_id","to_staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_draft_events" ADD CONSTRAINT "exam_draft_events_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.exam_draft_events ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY exam_draft_events_read ON public.exam_draft_events FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.exam_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.exam_draft_events TO clinic_app;--> statement-breakpoint
CREATE POLICY exam_draft_events_operator_read ON public.exam_draft_events FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.exam_draft_events', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.exam_draft_events TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER exam_draft_events_guard BEFORE INSERT OR UPDATE OR DELETE ON public.exam_draft_events FOR EACH ROW EXECUTE FUNCTION public.records_guard();--> statement-breakpoint
ALTER TABLE public.exam_draft_events ENABLE ALWAYS TRIGGER exam_draft_events_guard;--> statement-breakpoint
CREATE TRIGGER exam_draft_events_no_truncate BEFORE TRUNCATE ON public.exam_draft_events FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.exam_draft_events ENABLE ALWAYS TRIGGER exam_draft_events_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.exam_draft_events', 'clinical', 'clinical', '{doctor,facility_head,records_officer}', 'exam_hand_over, exam_take_over, exam_close_unfinished, visits_draft_copy (src/modules/clinical/exam)', 'the examination''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.exam_draft_events', 'clinical');--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('exam_handed_over', 'Pemeriksaan dipindahkan ke dokter lain', '{doctor,facility_head}', '{visit}', false);--> statement-breakpoint

-- 2
ALTER TABLE "examinations" ADD COLUMN "signed_late" boolean;--> statement-breakpoint
ALTER TABLE "examinations" ADD COLUMN "safety_answers" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "examinations" DROP CONSTRAINT "examinations_state_check";--> statement-breakpoint
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_state_check" CHECK ("examinations"."state" in ('draft','signed','unfinished')
      and num_nonnulls("examinations"."signed_at", "examinations"."signed_by", "examinations"."signed_as", "examinations"."content_hash") = (case when "examinations"."state" = 'signed' then 4 else 0 end)
      and ("examinations"."signed_by" is null or "examinations"."signed_by" = "examinations"."author_id") and ("examinations"."signed_as" is null or "examinations"."signed_as" = 'doctor')
      and ("examinations"."content_hash" is null or "examinations"."content_hash" ~ '^[0-9a-f]{64}$'));--> statement-breakpoint
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_late_check" CHECK (("examinations"."signed_late" is null or "examinations"."state" = 'signed') and jsonb_typeof("examinations"."safety_answers") = 'object');--> statement-breakpoint

-- 3
CREATE OR REPLACE FUNCTION public.examinations_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_tenant::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'examinations are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'draft' THEN
      RAISE EXCEPTION 'an examination opens as a draft' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.state <> 'draft' THEN
    RAISE EXCEPTION 'a signed examination is final' USING ERRCODE = '42501';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.visit_id, NEW.patient_id, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.visit_id, OLD.patient_id, OLD.created_at)
     -- 0219: another author only while a draft, right after the stored copy that names both doctors.
     OR NEW.author_id <> OLD.author_id AND NOT (NEW.state = 'draft' AND EXISTS (
          SELECT 1 FROM public.exam_draft_events x WHERE x.tenant_id = OLD.tenant_id AND x.examination_id = OLD.id AND x.author_id = OLD.author_id AND x.to_staff_id = NEW.author_id
             AND x.seq = (SELECT max(y.seq) FROM public.exam_draft_events y WHERE y.tenant_id = OLD.tenant_id AND y.examination_id = OLD.id))) THEN
    RAISE EXCEPTION 'an examination keeps its visit, patient and author' USING ERRCODE = '42501';
  END IF;
  IF NEW.state = 'unfinished' AND NOT EXISTS (SELECT 1 FROM public.exam_draft_events x WHERE x.tenant_id = OLD.tenant_id AND x.examination_id = OLD.id AND x.kind = 'unfinished') THEN
    RAISE EXCEPTION 'an unfinished examination needs its note' USING ERRCODE = '42501';
  END IF;
  IF NEW.state <> 'draft' AND to_jsonb(NEW) - 'signed_late' - 'state' - 'signed_at' - 'signed_by' - 'signed_as' - 'content_hash' - 'updated_at'
                             IS DISTINCT FROM to_jsonb(OLD) - 'signed_late' - 'state' - 'signed_at' - 'signed_by' - 'signed_as' - 'content_hash' - 'updated_at' THEN
    RAISE EXCEPTION 'signing changes only the state and the signature' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.examinations_guard() FROM PUBLIC;--> statement-breakpoint

-- 4
CREATE OR REPLACE FUNCTION public.record_content(e public.examinations) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT b.c || coalesce((
    -- Rule 111: the parts that differ from the copy stored when the visit closed.
    SELECT jsonb_build_object('added_after_close', jsonb_agg(k.k ORDER BY k.k))
      FROM (SELECT x.content FROM public.exam_draft_events x WHERE x.tenant_id = e.tenant_id AND x.examination_id = e.id AND x.kind = 'visit_closed' ORDER BY x.seq DESC LIMIT 1) z
      CROSS JOIN LATERAL jsonb_object_keys(public.record_delta(z.content, b.c)) k(k)
    HAVING count(*) > 0), '{}'::jsonb)
  FROM (SELECT jsonb_build_object(
    'subjective', e.subjective, 'objective', e.objective, 'assessment', e.assessment, 'plan_note', e.plan_note,
    'template_key', e.template_key, 'template_values', e.template_values, 'vitals', e.vitals, 'icd10_codes', to_jsonb(e.icd10_codes),
    'marks', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', m.id, 'template', m.template, 'layer', m.layer, 'x', m.x, 'y', m.y,
               'label', m.label, 'catalog_version_id', m.catalog_version_id, 'dose_micro', m.dose_micro, 'dose_unit', m.dose_unit)) ORDER BY m.created_at, m.id)
               FROM public.face_map_marks m WHERE m.tenant_id = e.tenant_id AND m.examination_id = e.id), '[]'::jsonb),
    'verifications', coalesce((SELECT jsonb_agg(jsonb_build_object('fact_id', w.fact_id, 'decision', w.decision, 'corrected_value', w.corrected_value,
               'version', w.version, 'verified_at', w.verified_at) ORDER BY w.fact_id)
               FROM public.intake_verifications w WHERE w.tenant_id = e.tenant_id AND w.examination_id = e.id AND w.verified_by = e.author_id), '[]'::jsonb))
    || CASE WHEN e.safety_answers = '{}'::jsonb THEN '{}'::jsonb ELSE jsonb_build_object('safety_answers', e.safety_answers) END AS c) b
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_content(public.examinations) FROM PUBLIC;--> statement-breakpoint

-- 5. The next copy of a draft. Internal; exam_draft_events_guard takes the clinic's lock.
CREATE FUNCTION public.exam_draft_copied(e public.examinations, p_kind text, p_to uuid, p_reason text, p_note text, p_by uuid, p_as text) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_content jsonb := public.record_content(e);
  v_seq integer;
BEGIN
  SELECT coalesce(max(x.seq), 0) + 1 INTO v_seq FROM public.exam_draft_events x WHERE x.tenant_id = e.tenant_id AND x.examination_id = e.id;
  INSERT INTO public.exam_draft_events (tenant_id, branch_id, examination_id, seq, kind, author_id, to_staff_id, content, content_hash, reason, contact_note, created_by, created_as)
  VALUES (e.tenant_id, e.branch_id, e.id, v_seq, p_kind, e.author_id, p_to, v_content, public.record_hash(v_content), btrim(p_reason), btrim(p_note), p_by, p_as);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_draft_copied(public.examinations, text, uuid, text, text, uuid, text) FROM PUBLIC;--> statement-breakpoint

-- Rule 111: closing a visit stores the copy of its unsigned draft, whichever way it closes.
CREATE FUNCTION public.visits_draft_copy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations;
BEGIN
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = NEW.tenant_id AND x.visit_id = NEW.id AND x.state = 'draft';
  IF FOUND THEN
    PERFORM public.exam_draft_copied(e, 'visit_closed', NULL, NULL, NULL, coalesce(NEW.closed_by, e.author_id), coalesce(public.app_acting_role(), 'system'));
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visits_draft_copy() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER visits_draft_copy AFTER UPDATE OF closed_at ON public.visits FOR EACH ROW WHEN (OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL) EXECUTE FUNCTION public.visits_draft_copy();--> statement-breakpoint
ALTER TABLE public.visits ENABLE ALWAYS TRIGGER visits_draft_copy;--> statement-breakpoint
-- backfill: a draft whose visit closed before this migration could not change since (exam_draft, 0070), so it stands as it did at the close.
INSERT INTO public.exam_draft_events (tenant_id, branch_id, examination_id, seq, kind, author_id, content, content_hash, created_by, created_as, created_at)
SELECT e.tenant_id, e.branch_id, e.id, 1, 'visit_closed', e.author_id, c.c, public.record_hash(c.c), coalesce(v.closed_by, e.author_id), 'system', v.closed_at
  FROM public.examinations e
  JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id AND v.closed_at IS NOT NULL
  CROSS JOIN LATERAL (SELECT public.record_content(e) AS c) c
 WHERE e.state = 'draft' AND NOT EXISTS (SELECT 1 FROM public.exam_draft_events x WHERE x.tenant_id = e.tenant_id AND x.examination_id = e.id);--> statement-breakpoint

-- The draft of p_from (the doctor the screen showed) that the caller may move or close, locked. Two at once: the second one is stale.
CREATE FUNCTION public.exam_moving(p_exam uuid, p_from uuid, p_roles text[], p_open boolean, OUT a record, OUT e public.examinations)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_closed boolean;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role IS NULL OR NOT a.role = ANY (p_roles) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not move an examination' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot serve visits now' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = a.tenant_id AND x.id = p_exam FOR UPDATE;
  IF NOT FOUND OR e.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(e.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: examination not found' USING ERRCODE = 'P0002';
  END IF;
  IF e.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: examination_%', e.state USING ERRCODE = '55000';
  END IF;
  IF e.author_id IS DISTINCT FROM p_from THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: stale_version' USING ERRCODE = '55000';
  END IF;
  SELECT v.closed_at IS NOT NULL INTO v_closed FROM public.visits v WHERE v.tenant_id = e.tenant_id AND v.id = e.visit_id;
  IF v_closed = p_open THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN p_open THEN 'visit_closed' ELSE 'visit_open' END USING ERRCODE = '55000';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_moving(uuid, uuid, text[], boolean) FROM PUBLIC;--> statement-breakpoint

-- Whether a doctor may receive the examination: a doctor of the branch with a valid licence there now.
CREATE FUNCTION public.exam_receiver_ok(p_tenant uuid, p_staff uuid, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(public.consent_staff_role(p_tenant, p_staff, p_branch, 'doctor') AND public.credential_valid(p_staff, p_branch, clock_timestamp()), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_receiver_ok(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- The change of doctor: the copy, the first doctor's decisions kept under their name, an empty sheet for the second doctor.
CREATE FUNCTION public.exam_moved(a record, e public.examinations, p_kind text, p_to uuid, p_reason text, p_note text) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF NOT public.exam_receiver_ok(e.tenant_id, p_to, e.branch_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: no_valid_licence' USING ERRCODE = '22023';
  END IF;
  PERFORM public.exam_draft_copied(e, p_kind, p_to, p_reason, p_note, a.staff_id, a.role);
  -- A decision on a fact (an allergy above all) stays in force as the first doctor's own; the second doctor decides again on the sheet.
  INSERT INTO public.intake_verifications (tenant_id, branch_id, fact_id, decision, corrected_value, cleared_value, clear_reason, verified_by, verified_at)
  SELECT w.tenant_id, w.branch_id, w.fact_id, w.decision, w.corrected_value, w.cleared_value, w.clear_reason, w.verified_by, w.verified_at
    FROM public.intake_verifications w
   WHERE w.tenant_id = e.tenant_id AND w.examination_id = e.id AND w.id = (public.intake_decision_latest(w.tenant_id, w.fact_id)).id;
  DELETE FROM public.face_map_marks WHERE tenant_id = e.tenant_id AND examination_id = e.id; -- in the copy
  UPDATE public.examinations SET author_id = p_to, subjective = NULL, objective = NULL, assessment = NULL, plan_note = NULL, template_key = NULL,
         template_values = '{}'::jsonb, vitals = '{}'::jsonb, icd10_codes = '{}'::text[], safety_answers = '{}'::jsonb, updated_at = clock_timestamp()
   WHERE tenant_id = e.tenant_id AND id = e.id;
  -- Everyone concerned but the one who did it: the two doctors, and the facility head at a takeover.
  INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
  SELECT e.tenant_id, 'exam_handed_over', s, e.branch_id, 'visit', e.visit_id, a.staff_id FROM unnest(ARRAY[e.author_id, p_to]) s WHERE s <> a.staff_id;
  IF p_kind = 'taken' THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
    VALUES (e.tenant_id, 'exam_handed_over', 'facility_head', e.branch_id, 'visit', e.visit_id, a.staff_id);
  END IF;
  PERFORM public.exam_changed(e.branch_id, 'ExaminationHandedOver', 'examination', e.id, 'examination_' || p_kind,
    jsonb_build_object('examination_id', e.id, 'visit_id', e.visit_id, 'branch_id', e.branch_id, 'from_staff_id', e.author_id, 'to_staff_id', p_to));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_moved(record, public.examinations, text, uuid, text, text) FROM PUBLIC;--> statement-breakpoint

-- exam_hand_over: the first doctor or the facility head gives an unsigned draft of an open visit to another doctor of the branch.
CREATE FUNCTION public.exam_hand_over(p_exam uuid, p_from uuid, p_to uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x record := public.exam_moving(p_exam, p_from, ARRAY['doctor','facility_head'], true);
  a record := x.a;
  e public.examinations := x.e;
BEGIN
  IF a.role = 'doctor' AND e.author_id <> a.staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the first doctor or the facility head hands over' USING ERRCODE = '42501';
  END IF;
  IF p_to IS NULL OR p_to = e.author_id THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: doctor' USING ERRCODE = '22023';
  END IF;
  PERFORM public.exam_moved(a, e, 'handed', p_to, p_reason, NULL);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_hand_over(uuid, uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.exam_hand_over(uuid, uuid, uuid, text) TO clinic_app;--> statement-breakpoint

-- exam_take_over: when neither can be reached, another doctor of the branch takes it, with a note of how they tried to reach the first one.
CREATE FUNCTION public.exam_take_over(p_exam uuid, p_from uuid, p_reason text, p_note text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x record := public.exam_moving(p_exam, p_from, ARRAY['doctor'], true);
  a record := x.a;
  e public.examinations := x.e;
BEGIN
  IF e.author_id = a.staff_id THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_yours' USING ERRCODE = '55000';
  END IF;
  IF length(btrim(coalesce(p_note, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: contact_note' USING ERRCODE = '22023';
  END IF;
  PERFORM public.exam_moved(a, e, 'taken', a.staff_id, p_reason, p_note);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_take_over(uuid, uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.exam_take_over(uuid, uuid, text, text) TO clinic_app;--> statement-breakpoint

-- exam_close_unfinished: the patient has left and the first doctor can no longer sign. Nobody signs for them: the facility head closes the
-- draft with a note (the TS layer verifies the TOTP step-up first, as for signing). No ExaminationSigned event, so no consultation commission.
CREATE FUNCTION public.exam_close_unfinished(p_exam uuid, p_from uuid, p_note text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x record := public.exam_moving(p_exam, p_from, ARRAY['facility_head'], false);
  a record := x.a;
  e public.examinations := x.e;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.staff s
                   JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                   JOIN public.auth_user u ON u.id = m.account_id AND u.two_factor_enabled
                  WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: second_factor_required' USING ERRCODE = '42501';
  END IF;
  IF e.author_id = a.staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: own_draft' USING ERRCODE = '42501'; -- their own examination: they sign it as its doctor
  END IF;
  IF length(btrim(coalesce(p_note, ''))) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  PERFORM public.exam_draft_copied(e, 'unfinished', NULL, p_note, NULL, a.staff_id, a.role);
  UPDATE public.examinations SET state = 'unfinished', updated_at = clock_timestamp() WHERE tenant_id = e.tenant_id AND id = e.id;
  PERFORM public.audit_append('sign', 'examination', e.id, 'success', 'examination_unfinished');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (e.branch_id, 'ExaminationClosedUnfinished', 'examination', e.id, jsonb_build_object('examination_id', e.id, 'visit_id', e.visit_id, 'branch_id', e.branch_id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_close_unfinished(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.exam_close_unfinished(uuid, uuid, text) TO clinic_app;--> statement-breakpoint

-- exam_hand_over_options: who can receive this draft (names only), and whether the caller could. Doctor or facility head of the branch.
CREATE FUNCTION public.exam_hand_over_options(p_exam uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  e public.examinations;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = a.tenant_id AND x.id = p_exam;
  IF NOT FOUND OR a.role IS NULL OR NOT a.role IN ('doctor','facility_head') OR e.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(e.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: examination not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('can_take', a.role = 'doctor' AND e.author_id <> a.staff_id AND public.exam_receiver_ok(e.tenant_id, a.staff_id, e.branch_id),
    'doctors', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
                           FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id <> e.author_id AND public.exam_receiver_ok(s.tenant_id, s.id, e.branch_id)), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_hand_over_options(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.exam_hand_over_options(uuid) TO clinic_app;--> statement-breakpoint

-- 6
CREATE OR REPLACE FUNCTION public.exam_save(p_exam uuid, p jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft_late(p_exam);
  v_tpl text;
  v_vals jsonb;
  v_codes text[];
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'subjective' - 'objective' - 'assessment' - 'plan_note' - 'template_key' - 'template_values' - 'vitals' - 'icd10_codes' <> '{}'::jsonb
     OR EXISTS (SELECT 1 FROM jsonb_each(p) x WHERE x.key IN ('subjective','objective','assessment','plan_note','template_key')
                  AND (jsonb_typeof(x.value) NOT IN ('string','null') OR length(coalesce(x.value #>> '{}', '')) > 4000)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: examination' USING ERRCODE = '22023';
  END IF;
  v_tpl := CASE WHEN p ? 'template_key' THEN NULLIF(p ->> 'template_key', '') ELSE e.template_key END;
  v_vals := CASE WHEN p ? 'template_values' THEN coalesce(NULLIF(p -> 'template_values', 'null'::jsonb), '{}'::jsonb) ELSE e.template_values END;
  IF jsonb_typeof(v_vals) <> 'object'
     OR v_tpl IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.exam_template_fields f WHERE f.template = v_tpl)
     OR v_tpl IS NULL AND v_vals <> '{}'::jsonb
     OR EXISTS (SELECT 1 FROM jsonb_each(v_vals) x WHERE jsonb_typeof(x.value) <> 'string' OR NOT EXISTS (
                  SELECT 1 FROM public.exam_template_fields f WHERE f.template = v_tpl AND f.field = x.key AND (x.value #>> '{}') ~ f.pattern)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: template' USING ERRCODE = '22023';
  END IF;
  IF p ? 'vitals' AND (jsonb_typeof(p -> 'vitals') <> 'object' OR EXISTS (
       SELECT 1 FROM jsonb_each(p -> 'vitals') x WHERE jsonb_typeof(x.value) <> 'number' OR (x.value #>> '{}') !~ '^[0-9]{1,4}$' OR NOT EXISTS (
         SELECT 1 FROM public.exam_vital_ranges r WHERE r.field = x.key AND (x.value #>> '{}')::integer BETWEEN r.lo AND r.hi))) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: vitals' USING ERRCODE = '22023';
  END IF;
  IF p ? 'icd10_codes' THEN
    IF jsonb_typeof(p -> 'icd10_codes') <> 'array' OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(p -> 'icd10_codes') c WHERE jsonb_typeof(c) <> 'string' OR (c #>> '{}') !~ '^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: icd10' USING ERRCODE = '22023';
    END IF;
    v_codes := ARRAY(SELECT DISTINCT c FROM jsonb_array_elements_text(p -> 'icd10_codes') c ORDER BY c);
    IF cardinality(v_codes) > 10 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: icd10' USING ERRCODE = '22023';
    END IF;
  END IF;
  UPDATE public.examinations SET
    subjective = CASE WHEN p ? 'subjective' THEN NULLIF(btrim(coalesce(p ->> 'subjective', '')), '') ELSE subjective END,
    objective = CASE WHEN p ? 'objective' THEN NULLIF(btrim(coalesce(p ->> 'objective', '')), '') ELSE objective END,
    assessment = CASE WHEN p ? 'assessment' THEN NULLIF(btrim(coalesce(p ->> 'assessment', '')), '') ELSE assessment END,
    plan_note = CASE WHEN p ? 'plan_note' THEN NULLIF(btrim(coalesce(p ->> 'plan_note', '')), '') ELSE plan_note END,
    template_key = v_tpl, template_values = v_vals,
    vitals = CASE WHEN p ? 'vitals' THEN p -> 'vitals' ELSE vitals END,
    icd10_codes = coalesce(v_codes, icd10_codes),
    updated_at = clock_timestamp()
   WHERE tenant_id = e.tenant_id AND id = e.id;
  PERFORM public.exam_changed(e.branch_id, NULL, 'examination', e.id, 'examination_saved', '{}'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_save(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.exam_save(uuid, jsonb) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.mark_set(p_exam uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft_late(p_exam);
  v_id uuid;
  v_version uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'template' - 'layer' - 'x' - 'y' - 'label' - 'catalog_version_id' - 'dose_micro' - 'dose_unit' <> '{}'::jsonb
     OR coalesce(p ->> 'template', '') NOT IN ('face_front','face_left','face_right','body')
     OR coalesce(p ->> 'layer', '') NOT IN ('keluhan','pemeriksaan','tindakan')
     OR jsonb_typeof(p -> 'x') IS DISTINCT FROM 'number' OR (p ->> 'x') !~ '^[0-9]{1,4}$'
     OR jsonb_typeof(p -> 'y') IS DISTINCT FROM 'number' OR (p ->> 'y') !~ '^[0-9]{1,4}$'
     OR jsonb_typeof(p -> 'label') IS DISTINCT FROM 'string' OR length(btrim(p ->> 'label')) NOT BETWEEN 1 AND 120
     OR (p ->> 'layer' = 'tindakan') <> (p ? 'dose_micro' AND p ? 'dose_unit')
     OR (p ? 'dose_micro') <> (p ? 'dose_unit')
     OR p ? 'dose_micro' AND (jsonb_typeof(p -> 'dose_micro') <> 'number' OR (p ->> 'dose_micro') !~ '^[0-9]{1,10}$')
     OR p ? 'dose_unit' AND coalesce(p ->> 'dose_unit', '') NOT IN ('unit','ml','mg','cm2')
     OR p ? 'catalog_version_id' AND (p ->> 'layer' <> 'tindakan'
          OR coalesce(p ->> 'catalog_version_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: mark' USING ERRCODE = '22023';
  END IF;
  v_version := (p ->> 'catalog_version_id')::uuid;
  IF v_version IS NOT NULL THEN
    PERFORM public.exam_version(e.tenant_id, v_version, ARRAY['service','product','material']);
  END IF;
  -- the CHECKs (0–1000, 1–10⁹) refuse out-of-range values as 23514; map them to invalid input
  BEGIN
    INSERT INTO public.face_map_marks (tenant_id, branch_id, examination_id, template, layer, x, y, label, catalog_version_id, dose_micro, dose_unit)
    VALUES (e.tenant_id, e.branch_id, e.id, p ->> 'template', p ->> 'layer', (p ->> 'x')::integer, (p ->> 'y')::integer, btrim(p ->> 'label'),
            v_version, (p ->> 'dose_micro')::bigint, p ->> 'dose_unit')
    RETURNING id INTO v_id;
  EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: mark' USING ERRCODE = '22023';
  END;
  PERFORM public.exam_changed(e.branch_id, NULL, 'examination', e.id, 'mark_set', '{}'::jsonb);
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.mark_set(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.mark_set(uuid, jsonb) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.mark_remove(p_exam uuid, p_mark uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft_late(p_exam);
BEGIN
  DELETE FROM public.face_map_marks WHERE tenant_id = e.tenant_id AND examination_id = e.id AND id = p_mark;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: mark not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.exam_changed(e.branch_id, NULL, 'examination', e.id, 'mark_removed', '{}'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.mark_remove(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.mark_remove(uuid, uuid) TO clinic_app;--> statement-breakpoint

-- 7
CREATE OR REPLACE FUNCTION public.record_sign(p_exam uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.exam_actor();
  e public.examinations;
  v_content jsonb;
  v_hash text;
  v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.staff s
                   JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                   JOIN public.auth_user u ON u.id = m.account_id AND u.two_factor_enabled
                  WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: second_factor_required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = a.tenant_id AND x.id = p_exam FOR UPDATE;
  IF NOT FOUND OR e.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(e.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: examination not found' USING ERRCODE = 'P0002';
  END IF;
  IF e.author_id <> a.staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the doctor who examined signs' USING ERRCODE = '42501';
  END IF;
  IF e.state = 'signed' THEN
    RETURN (public.record_current(e.tenant_id, e.id)).id;
  END IF;
  IF e.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: examination_unfinished' USING ERRCODE = '55000';
  END IF;
  v_content := public.record_content(e);
  v_hash := public.record_hash(v_content);
  UPDATE public.examinations SET state = 'signed', signed_at = clock_timestamp(), signed_by = a.staff_id, signed_as = a.role, content_hash = v_hash,
         -- Rule 112: signed after the day of the visit, on the branch's calendar.
         signed_late = (SELECT (clock_timestamp() AT TIME ZONE b.timezone)::date > (v.checked_in_at AT TIME ZONE b.timezone)::date
                          FROM public.visits v JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id WHERE v.tenant_id = e.tenant_id AND v.id = e.visit_id)
   WHERE tenant_id = e.tenant_id AND id = e.id;
  INSERT INTO public.record_versions (tenant_id, branch_id, examination_id, version, kind, content, content_hash, created_by, created_as)
  VALUES (e.tenant_id, e.branch_id, e.id, 1, 'original', v_content, v_hash, a.staff_id, a.role)
  RETURNING id INTO v_id;
  UPDATE public.visits SET doctor = 'done' WHERE tenant_id = e.tenant_id AND id = e.visit_id AND closed_at IS NULL AND doctor <> 'done';
  PERFORM public.audit_append('sign', 'examination', e.id, 'success', 'record_signed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (e.branch_id, 'ExaminationSigned', 'examination', e.id,
          jsonb_build_object('examination_id', e.id, 'visit_id', e.visit_id, 'version_id', v_id, 'branch_id', e.branch_id));
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_sign(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_sign(uuid) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.record_correct(p_exam uuid, p_delta jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  e public.examinations;
  v public.record_versions;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role <> 'doctor' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only a doctor corrects a record' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('record_correction') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot correct records now' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = a.tenant_id AND x.id = p_exam FOR UPDATE;
  IF NOT FOUND OR e.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(e.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: examination not found' USING ERRCODE = 'P0002';
  END IF;
  IF e.author_id <> a.staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the doctor who signed corrects' USING ERRCODE = '42501';
  END IF;
  IF e.state <> 'signed' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_signed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.record_corrections c WHERE c.tenant_id = e.tenant_id AND c.examination_id = e.id AND c.state = 'pending') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_pending' USING ERRCODE = '55000';
  END IF;
  -- Rule 112 (0219): signed after the day of the visit, it gets no second period in which it can be rewritten.
  IF e.signed_late THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: signed_late' USING ERRCODE = '55000';
  END IF;
  -- Pasal 30(6): clinical content is corrected only within 2x24 h of input (signing); afterwards only a signed addendum.
  IF clock_timestamp() > e.signed_at + interval '48 hours' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_window_closed' USING ERRCODE = '55000';
  END IF;
  v := public.record_write_version(e, p_delta, p_reason, a.staff_id, a.role, NULL);
  PERFORM public.audit_append('sign', 'examination', e.id, 'success', 'record_corrected');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (e.branch_id, 'RecordCorrected', 'examination', e.id, jsonb_build_object('examination_id', e.id, 'version_id', v.id, 'change', 'direct'));
  RETURN jsonb_build_object('kind', 'version', 'id', v.id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_correct(uuid, jsonb, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_correct(uuid, jsonb, text) TO clinic_app;--> statement-breakpoint

-- 8. exam_answers_save: the doctor's own safety questions (rule 126): {question: {a: yes|no|unknown, note?}}. A question left out keeps its
-- answer. "Yes" to an allergy needs its name and records it (allergy_add), so every reader is warned.
CREATE FUNCTION public.exam_answers_save(p_exam uuid, p jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft_late(p_exam);
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p = '{}'::jsonb OR EXISTS (
       SELECT 1 FROM jsonb_each(p) x
        WHERE x.key NOT IN ('allergy','medication','pregnancy','isotretinoin','blood_thinner','thick_scar','cold_sore','infection')
           OR CASE WHEN jsonb_typeof(x.value) = 'object' THEN x.value - 'a' - 'note' <> '{}'::jsonb OR coalesce(x.value ->> 'a', '') NOT IN ('yes','no','unknown')
                OR x.value ? 'note' AND (jsonb_typeof(x.value -> 'note') <> 'string' OR length(btrim(x.value ->> 'note')) NOT BETWEEN 1 AND 200) ELSE true END) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: answers' USING ERRCODE = '22023';
  END IF;
  -- Only a new answer: the form posts every answer it shows, and the allergy may have been cleared or corrected since.
  IF p #>> '{allergy,a}' = 'yes' AND p -> 'allergy' IS DISTINCT FROM e.safety_answers -> 'allergy' THEN
    PERFORM public.allergy_add(e.visit_id, p #>> '{allergy,note}');
  END IF;
  UPDATE public.examinations SET safety_answers = safety_answers || p, updated_at = clock_timestamp() WHERE tenant_id = e.tenant_id AND id = e.id;
  PERFORM public.exam_changed(e.branch_id, NULL, 'examination', e.id, 'safety_answers_saved', '{}'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_answers_save(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.exam_answers_save(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- intake_value_before (newest body 0206): the sheet's own decision is the signer's, not the one of the doctor before a hand-over.
CREATE OR REPLACE FUNCTION public.intake_value_before(p_tenant uuid, p_fact uuid, p_exam uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((
    SELECT CASE WHEN f.kind = 'allergy' AND x.corrected_value = 'Tidak ada alergi' THEN x.cleared_value ELSE coalesce(x.corrected_value, f.value) END
      FROM public.intake_verifications x
     WHERE x.tenant_id = f.tenant_id AND x.fact_id = f.id AND x.examination_id IS DISTINCT FROM p_exam
       AND NOT (f.kind = 'allergy' AND x.corrected_value = 'Tidak ada alergi' AND x.cleared_value IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public.examinations e
                         LEFT JOIN public.intake_verifications o ON o.tenant_id = e.tenant_id AND o.examination_id = e.id AND o.fact_id = f.id AND o.verified_by = e.author_id
                        WHERE e.tenant_id = p_tenant AND e.id = p_exam AND e.state = 'signed' AND x.verified_at > coalesce(o.verified_at, e.signed_at))
     ORDER BY x.verified_at DESC, x.id DESC LIMIT 1), f.value)
    FROM public.intake_facts f WHERE f.tenant_id = p_tenant AND f.id = p_fact
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_value_before(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.exam_sheet(p_visit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v public.visits;
  pt public.patients;
  i public.intakes;
  e public.examinations;
  rv public.record_versions;
  c jsonb;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR NOT a.role IN ('doctor','facility_head','records_officer') OR v.branch_id IS DISTINCT FROM a.branch_id
     OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = v.tenant_id AND id = public.patient_canonical(v.tenant_id, v.patient_id);
  SELECT * INTO i FROM public.intakes WHERE tenant_id = v.tenant_id AND visit_id = v.id;
  SELECT * INTO e FROM public.examinations WHERE tenant_id = v.tenant_id AND visit_id = v.id;
  -- T-053: a signed examination shows its latest version (the row itself never changes after signing).
  rv := public.record_current(v.tenant_id, e.id);
  c := CASE WHEN e.state = 'signed' THEN rv.content ELSE to_jsonb(e) END;
  PERFORM public.audit_append('clinical_read', 'examination', coalesce(e.id, v.id), 'success', 'exam_viewed');
  RETURN jsonb_build_object(
    'visit', jsonb_build_object('id', v.id, 'branch_id', v.branch_id, 'checked_in_at', v.checked_in_at, 'closed', v.closed_at IS NOT NULL,
              'intake', v.intake, 'doctor', v.doctor,
              'service_category', (SELECT cv.category FROM public.appointments ap JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
                                    WHERE ap.tenant_id = v.tenant_id AND ap.id = v.appointment_id),
              -- 0219 (rule 112): a signature given now comes after the day of the visit.
              'past_day', (SELECT (clock_timestamp() AT TIME ZONE b.timezone)::date > (v.checked_in_at AT TIME ZONE b.timezone)::date
                             FROM public.branches b WHERE b.tenant_id = v.tenant_id AND b.id = v.branch_id)),
    'patient', jsonb_build_object('id', pt.id, 'name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date, 'sex', pt.sex),
    -- 0206: with the version of each (shown), which the verification form posts back.
    'cautions', coalesce((SELECT jsonb_agg(x.c || jsonb_build_object('shown', coalesce(x.c -> 'verified_at', x.c -> 'sent_at')) ORDER BY x.n)
                            FROM jsonb_array_elements(public.exam_cautions(v.tenant_id, pt.id)) WITH ORDINALITY x(c, n)), '[]'::jsonb),
    -- 0190: allergies this draft examination cleared that no other row of the sheet still shows, with the value an undo puts back.
    -- 0206: only while that clearing is the latest decision on the fact (another branch may have put it back since).
    'cleared_allergies', coalesce((
      SELECT jsonb_agg(jsonb_build_object('fact_id', y.id, 'value', y.value, 'shown', y.verified_at) ORDER BY y.verified_at, y.id)
        FROM (SELECT DISTINCT ON (lower(z.value)) z.* FROM (SELECT f.id, w.verified_at, coalesce(w.cleared_value, public.intake_value_before(w.tenant_id, f.id, e.id)) AS value
                FROM public.intake_verifications w JOIN public.intake_facts f ON f.tenant_id = w.tenant_id AND f.id = w.fact_id
               WHERE w.tenant_id = e.tenant_id AND w.examination_id = e.id AND e.state = 'draft' AND f.kind = 'allergy'
                 AND w.id = (public.intake_decision_latest(w.tenant_id, f.id)).id
                 AND w.corrected_value = 'Tidak ada alergi' AND NOT coalesce(i.state = 'sent' AND (f.intake_id = i.id OR f.id = ANY (i.reviewed_prior)), false)) z
               ORDER BY lower(z.value), z.verified_at DESC, z.id DESC) y
       -- 0219: an allergy recorded twice is one line, and none once a record of it stands again.
       WHERE y.value <> 'Tidak ada alergi' AND NOT EXISTS (
         SELECT 1 FROM jsonb_array_elements(public.exam_cautions(v.tenant_id, pt.id)) q WHERE lower(q ->> 'value') = lower(y.value))), '[]'::jsonb),
    'intake', CASE WHEN i.id IS NULL THEN NULL ELSE jsonb_build_object(
              'id', i.id, 'state', i.state, 'complaint', i.complaint, 'sent_at', i.sent_at, 'author_id', i.author_id,
              'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = i.tenant_id AND s.id = i.author_id),
              'observation', (SELECT jsonb_build_object('chips', to_jsonb(o.chips), 'note', o.note) FROM public.skin_observations o WHERE o.tenant_id = i.tenant_id AND o.intake_id = i.id),
              'facts', coalesce((
                SELECT jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'provenance', f.provenance, 'prior', f.intake_id <> i.id,
                         -- A confirmation shows the text it confirms (a bare one, also from before 0206: the BC's).
                         'value', coalesce((SELECT coalesce(w.corrected_value, f.value) FROM public.intake_verifications w
                                             WHERE w.tenant_id = f.tenant_id AND w.examination_id = e.id AND w.fact_id = f.id AND w.decision = 'confirmed' AND w.verified_by = e.author_id
                                               AND (e.state = 'signed' OR w.id = (public.intake_decision_latest(f.tenant_id, f.id)).id)),
                                           public.intake_value_before(f.tenant_id, f.id, e.id)),
                         'shown', coalesce((public.intake_decision_latest(f.tenant_id, f.id)).verified_at, (SELECT s.sent_at FROM public.intakes s WHERE s.tenant_id = f.tenant_id AND s.id = f.intake_id)),
                         'verification', (SELECT jsonb_build_object('decision', w.decision, 'corrected_value', w.corrected_value, 'version', w.version,
                                                   'verified_at', w.verified_at, 'provenance', w.provenance)
                                            FROM public.intake_verifications w WHERE w.tenant_id = f.tenant_id AND w.examination_id = e.id AND w.fact_id = f.id
                                             -- 0219: a decision of the doctor before the hand-over is not the signer's.
                                             AND w.verified_by = e.author_id
                                             AND (e.state = 'signed' OR w.id = (public.intake_decision_latest(f.tenant_id, f.id)).id)))
                         ORDER BY f.intake_id <> i.id, f.kind, f.id)
                  FROM public.intake_facts f
                 WHERE f.tenant_id = i.tenant_id AND i.state = 'sent' AND (f.intake_id = i.id OR f.id = ANY (i.reviewed_prior))), '[]'::jsonb)) END,
    'examination', CASE WHEN e.id IS NULL THEN NULL ELSE jsonb_build_object(
              'id', e.id, 'state', e.state, 'author_id', e.author_id,
              'author_name', (SELECT display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.author_id),
              'subjective', c -> 'subjective', 'objective', c -> 'objective',
              'assessment', c -> 'assessment', 'plan_note', c -> 'plan_note',
              'template_key', c -> 'template_key', 'template_values', c -> 'template_values',
              'vitals', c -> 'vitals', 'icd10_codes', c -> 'icd10_codes',
              'safety_answers', coalesce(c -> 'safety_answers', '{}'::jsonb), 'signed_late', coalesce(e.signed_late, false),
              'added_after_close', coalesce(CASE WHEN e.state = 'signed' THEN c ELSE public.record_content(e) END -> 'added_after_close', '[]'::jsonb),
              'copies', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'content', x.content, 'reason', x.reason, 'contact_note', x.contact_note, 'created_at', x.created_at,
                          'author_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.author_id),
                          'to_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.to_staff_id),
                          'by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.created_by)) ORDER BY x.seq)
                          FROM public.exam_draft_events x WHERE x.tenant_id = e.tenant_id AND x.examination_id = e.id), '[]'::jsonb),
              'updated_at', e.updated_at, 'signed_at', e.signed_at, 'signed_as', e.signed_as, 'version', rv.version, 'content_hash', rv.content_hash,
              'marks', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', m.id, 'template', m.template, 'layer', m.layer, 'x', m.x, 'y', m.y,
                                   'label', m.label, 'catalog_version_id', m.catalog_version_id, 'dose_micro', m.dose_micro, 'dose_unit', m.dose_unit)) ORDER BY m.created_at, m.id)
                                   FROM public.face_map_marks m WHERE m.tenant_id = e.tenant_id AND m.examination_id = e.id), '[]'::jsonb)) END,
    'earlier', coalesce((
      SELECT jsonb_agg(jsonb_build_object('visit_id', x.id, 'checked_in_at', x.checked_in_at, 'branch_name', x.branch_name, 'complaint', x.complaint,
               'assessment', x.assessment, 'icd10_codes', to_jsonb(x.icd10_codes), 'author_name', x.author_name) ORDER BY x.checked_in_at DESC)
        FROM (SELECT pv.id, pv.checked_in_at, br.name AS branch_name, pi.complaint,
                     CASE WHEN pe.state = 'signed' THEN (public.record_current(pe.tenant_id, pe.id)).content ->> 'assessment' ELSE pe.assessment END AS assessment,
                     CASE WHEN pe.state = 'signed' THEN ARRAY(SELECT jsonb_array_elements_text((public.record_current(pe.tenant_id, pe.id)).content -> 'icd10_codes'))
                          ELSE pe.icd10_codes END AS icd10_codes,
                     pa.display_name AS author_name
                FROM public.visits pv
                JOIN public.branches br ON br.tenant_id = pv.tenant_id AND br.id = pv.branch_id
                LEFT JOIN public.intakes pi ON pi.tenant_id = pv.tenant_id AND pi.visit_id = pv.id AND pi.state = 'sent'
                LEFT JOIN public.examinations pe ON pe.tenant_id = pv.tenant_id AND pe.visit_id = pv.id
                LEFT JOIN public.staff pa ON pa.tenant_id = pe.tenant_id AND pa.id = pe.author_id
               WHERE pv.tenant_id = v.tenant_id AND pv.id <> v.id AND pv.checked_in_at < v.checked_in_at
                 AND pv.patient_id = ANY (public.patient_cluster(v.tenant_id, pt.id))
                 AND (pi.id IS NOT NULL OR pe.id IS NOT NULL)
               ORDER BY pv.checked_in_at DESC LIMIT 5) x), '[]'::jsonb),
    'plans', public.exam_plans_json(v.tenant_id, pt.id, v.branch_id, true));
END
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.exam_sheet(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.exam_sheet(uuid) TO clinic_app;--> statement-breakpoint


-- 9. visit_unsigned_doctor: who still has to sign the examination of an open visit, for the question before Tutup Kunjungan (rule 111). The
--    doctor's name only, null when nothing is unsigned; the roles and the branch rule of visit_close (0063). Reads, takes no lock.
CREATE FUNCTION public.visit_unsigned_doctor(p_visit uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('owner','admin_pusat','manager','fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not close visits' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.visits WHERE tenant_id = a.tenant_id AND id = p_visit;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, v.branch_id);
  RETURN (SELECT s.display_name FROM public.examinations e JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = e.author_id
           WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'draft');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_unsigned_doctor(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_unsigned_doctor(uuid) TO clinic_app;
