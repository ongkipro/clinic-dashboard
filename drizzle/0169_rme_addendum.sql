-- HYG-AUDIT-55 wave 16A (lane w16-addendum, DEC-159): late RME correction per Permenkes 24/2022 Pasal 30(6)-(7). PR-13, PRIV-2 and
-- S-05 already say this; the code drifted from them (research RESEARCH-PASAL30.md, 2026-12-04).
--
-- (1) Clinical content (SOAP, template values, vitals, ICD-10, plan note; letters' text): within 2x24 h of signing the author corrects
--     as before (a new version, the original kept). After that nothing changes it: record_correct and letter_correct refuse with
--     ERR_VERSION_CONFLICT correction_window_closed instead of opening a record_late_correction approval. The approval path is
--     retired: approving a still-pending late correction (record or letter) is refused with the same code; rejecting or cancelling
--     it closes it as before, the record unchanged. The approval type row stays (history and the pending rows reference it).
-- (2) The late clinical path is a signed addendum (record_addenda): a new note (body + reason) by a doctor acting at the
--     examination's branch with an enrolled second factor (the TS layer verifies the TOTP step-up first, as for signing), linked to
--     the examination and to the version current when it was written, hashed, insert-only (records_guard), audited content-free
--     (record_addendum_added). It never changes the examination or its versions, opens no outbox item and raises no domain event:
--     it is read only by record_get (sheet, patient profile) and record_copy_data (Salinan Rekam Medis).
-- (3) Administrative data (Pasal 30(7)): patient_update takes the kind of the edit, stored on the revision. A field "input more
--     than 2x24 h ago" is one whose last revision (else the registration) is older than 48 h. Integrator decision (review M2):
--     the identity fields (full_name, birth_date, sex) input more than 2x24 h ago are changed ONLY by the records officer or the
--     facility head acting, whatever the kind (a married name too: the approval is the control); the identity number is not
--     editable at all (patients_rows_guard). Any other field: 'error_fix' of a late input needs the records officer or facility
--     head; 'change' (a real-world change: new phone, address, occupation) stays direct. The one of them acting performing it is the
--     approval 30(7) asks for (owner decision open: a separate approval step).

-- ── (2) record_addenda ───────────────────────────────────────────────────────────────────────────
CREATE TABLE "record_addenda" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"examination_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"base_version_id" uuid NOT NULL,
	"body" text NOT NULL,
	"reason" text NOT NULL,
	"content_hash" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_as" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "record_addenda_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "record_addenda_seq_key" UNIQUE("tenant_id","examination_id","seq"),
	CONSTRAINT "record_addenda_check" CHECK ("record_addenda"."seq" >= 1 and "record_addenda"."created_as" = 'doctor'
      and "record_addenda"."body" = btrim("record_addenda"."body") and length("record_addenda"."body") between 3 and 2000
      and "record_addenda"."reason" = btrim("record_addenda"."reason") and length("record_addenda"."reason") between 3 and 500
      and "record_addenda"."content_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "record_addenda" ADD CONSTRAINT "record_addenda_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_addenda" ADD CONSTRAINT "record_addenda_exam_fk" FOREIGN KEY ("tenant_id","branch_id","examination_id") REFERENCES "public"."examinations"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_addenda" ADD CONSTRAINT "record_addenda_version_fk" FOREIGN KEY ("tenant_id","base_version_id") REFERENCES "public"."record_versions"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_addenda" ADD CONSTRAINT "record_addenda_by_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Same readers as record_versions (0071): clinical readers of the examination's branch; the operator under an approved support session.
ALTER TABLE public.record_addenda ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY record_addenda_read ON public.record_addenda FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.exam_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.record_addenda TO clinic_app;--> statement-breakpoint
CREATE POLICY record_addenda_operator_read ON public.record_addenda FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.record_addenda', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.record_addenda TO clinic_operator;--> statement-breakpoint
-- Insert-only (records_guard, 0071: anything but record_corrections never changes and nothing is deleted); never truncated.
CREATE TRIGGER record_addenda_guard BEFORE INSERT OR UPDATE OR DELETE ON public.record_addenda FOR EACH ROW EXECUTE FUNCTION public.records_guard();--> statement-breakpoint
ALTER TABLE public.record_addenda ENABLE ALWAYS TRIGGER record_addenda_guard;--> statement-breakpoint
CREATE TRIGGER record_addenda_no_truncate BEFORE TRUNCATE ON public.record_addenda FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.record_addenda ENABLE ALWAYS TRIGGER record_addenda_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.record_addenda', 'clinical', 'clinical', '{doctor,facility_head,records_officer}', 'record_addendum_add (src/modules/clinical/records)', 'the examination''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.record_addenda', 'clinical');--> statement-breakpoint

-- record_addendum_add: a doctor acting at the signed examination's branch (Pasal 16(3): each doctor writes their own signed note;
-- normally the author) with an enrolled second factor. Body 3-2000, reason 3-500 (trimmed). Returns {id, seq}.
CREATE FUNCTION public.record_addendum_add(p_exam uuid, p_body text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  e public.examinations;
  cur public.record_versions;
  v_body text := btrim(coalesce(p_body, ''));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_seq integer;
  v_id uuid := public.uuid_generate_v7();
  v_at timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role <> 'doctor' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only a doctor adds an addendum' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('record_correction') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot correct records now' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.staff s
                   JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                   JOIN public.auth_user u ON u.id = m.account_id AND u.two_factor_enabled
                  WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: second_factor_required' USING ERRCODE = '42501';
  END IF;
  IF length(v_body) NOT BETWEEN 3 AND 2000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: body' USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = a.tenant_id AND x.id = p_exam FOR UPDATE;
  IF NOT FOUND OR e.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(e.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: examination not found' USING ERRCODE = 'P0002';
  END IF;
  IF e.state <> 'signed' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_signed' USING ERRCODE = '55000';
  END IF;
  cur := public.record_current(e.tenant_id, e.id);
  SELECT coalesce(max(d.seq), 0) + 1 INTO v_seq FROM public.record_addenda d WHERE d.tenant_id = e.tenant_id AND d.examination_id = e.id;
  -- The hash seals the content, the base version, the author, the role and the time (the stored created_at is the same value).
  INSERT INTO public.record_addenda (id, tenant_id, branch_id, examination_id, seq, base_version_id, body, reason, content_hash, created_by, created_as, created_at)
  VALUES (v_id, e.tenant_id, e.branch_id, e.id, v_seq, cur.id, v_body, v_reason,
          public.record_hash(jsonb_build_object('examination_id', e.id, 'seq', v_seq, 'base_version_hash', cur.content_hash, 'body', v_body,
                                                'reason', v_reason, 'created_by', a.staff_id, 'created_as', a.role, 'created_at', v_at)),
          a.staff_id, a.role, v_at);
  PERFORM public.audit_append('sign', 'examination', e.id, 'success', 'record_addendum_added');
  RETURN jsonb_build_object('id', v_id, 'seq', v_seq);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_addendum_add(uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_addendum_add(uuid, text, text) TO clinic_app;--> statement-breakpoint

-- ── (1) record_correct: latest body 0071; the late branch now refuses ───────────────────────────────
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

-- record_correction_sync: latest body 0156; approving a pending late correction is refused (it would change clinical content
-- after 2x24 h). Rejecting or cancelling closes it as before.
CREATE OR REPLACE FUNCTION public.record_correction_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.record_corrections;
  v_state text := NEW.state;
BEGIN
  IF NEW.type <> 'record_late_correction' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO c FROM public.record_corrections WHERE tenant_id = NEW.tenant_id AND approval_id = NEW.id AND state = 'pending' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  -- HYG-AUDIT-22: never decided blind. A person who approves or rejects must be able to read the record where they act,
  -- under the same rules as record_get: a clinical reader of the record's branch, acting at that branch, with clinical reads
  -- available. The requester's cancellation and a decision without a person (no staff bound) are unchanged.
  IF NEW.state IN ('approved','rejected') AND public.app_staff_id() IS NOT NULL AND NOT (
       public.exam_readable(c.tenant_id, c.branch_id)
       AND NULLIF(current_setting('app.active_branch_id', true), '')::uuid IS NOT DISTINCT FROM c.branch_id
       AND public.tenant_capability('clinical_read')) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the approver cannot read the record here' USING ERRCODE = '42501';
  END IF;
  -- HYG-AUDIT-55 (Pasal 30(6)-(7)): a late clinical correction is never applied; the doctor adds a signed addendum instead.
  IF NEW.state = 'approved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_window_closed' USING ERRCODE = '55000';
  ELSIF NEW.state NOT IN ('rejected','cancelled') THEN
    RETURN NULL;
  END IF;
  UPDATE public.record_corrections SET state = v_state, decided_at = clock_timestamp(), version_id = NULL
   WHERE tenant_id = c.tenant_id AND id = c.id;
  IF public.app_staff_id() IS NOT NULL THEN
    PERFORM public.audit_append('sign', 'examination', c.examination_id, 'success',
            CASE v_state WHEN 'rejected' THEN 'record_correction_rejected' ELSE 'record_correction_cancelled' END);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_correction_sync() FROM PUBLIC;--> statement-breakpoint

-- letter_correct: latest body 0075; the late branch now refuses (a wrong signed letter is replaced by a new letter).
CREATE OR REPLACE FUNCTION public.letter_correct(p_letter uuid, p_body text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  l public.medical_letters;
  v public.medical_letter_versions;
  v_body text := public.letter_body_ok(p_body);
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role <> 'doctor' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only a doctor corrects a letter' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('record_correction') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot correct records now' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  l := public.letter_own(a, p_letter);
  IF l.state <> 'signed' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_signed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.medical_letter_corrections c WHERE c.tenant_id = l.tenant_id AND c.letter_id = l.id AND c.state = 'pending') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_pending' USING ERRCODE = '55000';
  END IF;
  IF clock_timestamp() > l.signed_at + interval '48 hours' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_window_closed' USING ERRCODE = '55000';
  END IF;
  v := public.letter_write_version(l, v_body, p_reason, a.staff_id, a.role, NULL);
  PERFORM public.audit_append('sign', 'medical_letter', l.id, 'success', 'letter_corrected');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (l.branch_id, 'LetterCorrected', 'medical_letter', l.id, jsonb_build_object('letter_id', l.id, 'version_id', v.id, 'change', 'direct'));
  RETURN jsonb_build_object('kind', 'version', 'id', v.id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.letter_correct(uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.letter_correct(uuid, text, text) TO clinic_app;--> statement-breakpoint

-- letter_correction_sync: latest body 0075; approving a pending late letter correction is refused; reject / cancel close it.
CREATE OR REPLACE FUNCTION public.letter_correction_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.medical_letter_corrections;
  v_state text := NEW.state;
BEGIN
  IF NEW.type <> 'record_late_correction' OR NEW.subject_kind <> 'letter_correction' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO c FROM public.medical_letter_corrections WHERE tenant_id = NEW.tenant_id AND approval_id = NEW.id AND state = 'pending' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF v_state = 'approved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: correction_window_closed' USING ERRCODE = '55000';
  ELSIF v_state NOT IN ('rejected','cancelled') THEN
    RETURN NULL;
  END IF;
  UPDATE public.medical_letter_corrections SET state = v_state, decided_at = clock_timestamp(), version_id = NULL
   WHERE tenant_id = c.tenant_id AND id = c.id;
  IF public.app_staff_id() IS NOT NULL THEN
    PERFORM public.audit_append('sign', 'medical_letter', c.letter_id, 'success',
            CASE v_state WHEN 'rejected' THEN 'letter_correction_rejected' ELSE 'letter_correction_cancelled' END);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.letter_correction_sync() FROM PUBLIC;--> statement-breakpoint

-- ── Readers ──────────────────────────────────────────────────────────────────────────────────────
-- The addenda of an examination, oldest first (author name, time, body, reason, hash).
CREATE FUNCTION public.record_addenda_json(p_tenant uuid, p_exam uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'seq', d.seq, 'body', d.body, 'reason', d.reason, 'content_hash', d.content_hash,
           'base_version_id', d.base_version_id, 'created_by', d.created_by, 'created_as', d.created_as, 'created_at', d.created_at,
           'author_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.created_by)) ORDER BY d.seq), '[]'::jsonb)
    FROM public.record_addenda d WHERE d.tenant_id = p_tenant AND d.examination_id = p_exam
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_addenda_json(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- record_get: latest body 0071, plus 'addenda'.
CREATE OR REPLACE FUNCTION public.record_get(p_exam uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  e public.examinations;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = a.tenant_id AND x.id = p_exam;
  IF NOT FOUND OR e.state <> 'signed' OR NOT a.role IN ('doctor','facility_head','records_officer')
     OR e.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(e.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: record not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.tenant_capability('clinical_read') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: clinical reads are not available' USING ERRCODE = '42501';
  END IF;
  PERFORM public.audit_append('clinical_read', 'examination', e.id, 'success', 'record_viewed');
  RETURN jsonb_build_object(
    'id', e.id, 'visit_id', e.visit_id, 'patient_id', e.patient_id, 'author_id', e.author_id,
    'signed_at', e.signed_at, 'signed_by', e.signed_by, 'signed_as', e.signed_as, 'content_hash', e.content_hash,
    'current', (public.record_current(e.tenant_id, e.id)).content,
    'versions', (SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', r.id, 'version', r.version, 'kind', r.kind, 'content', r.content,
                   'content_hash', r.content_hash, 'delta', r.delta, 'reason', r.reason, 'approval_id', r.approval_id,
                   'created_by', r.created_by, 'created_as', r.created_as, 'created_at', r.created_at)) ORDER BY r.version)
                   FROM public.record_versions r WHERE r.tenant_id = e.tenant_id AND r.examination_id = e.id),
    'corrections', coalesce((SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', c.id, 'state', c.state, 'delta', c.delta, 'reason', c.reason,
                   'approval_id', c.approval_id, 'requested_by', c.requested_by, 'requested_at', c.requested_at, 'decided_at', c.decided_at,
                   'version_id', c.version_id)) ORDER BY c.requested_at, c.id)
                   FROM public.record_corrections c WHERE c.tenant_id = e.tenant_id AND c.examination_id = e.id), '[]'::jsonb),
    'addenda', public.record_addenda_json(e.tenant_id, e.id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_get(uuid) TO clinic_app;--> statement-breakpoint

-- record_copy_data: latest body 0158, plus 'addenda' per record (Pasal 26: the addendum is record content).
CREATE OR REPLACE FUNCTION public.record_copy_data(p_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.record_copy_actor();
  q public.record_copy_requests;
  pt public.patients;
BEGIN
  SELECT * INTO q FROM public.record_copy_requests x WHERE x.tenant_id = a.tenant_id AND x.id = p_request;
  IF NOT FOUND OR q.requested_by <> a.staff_id OR q.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: copy request not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = q.tenant_id AND id = q.patient_id;
  PERFORM public.audit_append('export', 'record_copy_request', q.id, 'success', 'record_copy_rendered');
  RETURN jsonb_build_object(
    'request_id', q.id, 'requested_at', q.requested_at,
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = q.tenant_id AND b.id = q.branch_id),
    'patient', jsonb_build_object('name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date),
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
                                                 'performer', (SELECT display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.performer_staff_id))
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
               FROM public.record_copy_rows(q.tenant_id, q.patient_id) e
               CROSS JOIN LATERAL public.record_current(e.tenant_id, e.id) cur
               JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
               JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_copy_data(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.record_copy_data(uuid) TO clinic_app;--> statement-breakpoint

-- ── (3) Administrative data: patient_update with the kind of the edit ─────────────────────────────────
-- Earlier revisions keep kind NULL (recorded before the distinction).
ALTER TABLE "patient_revisions" ADD COLUMN "kind" text;--> statement-breakpoint
ALTER TABLE "patient_revisions" ADD CONSTRAINT "patient_revisions_kind_check" CHECK ("patient_revisions"."kind" is null or "patient_revisions"."kind" in ('change','error_fix'));--> statement-breakpoint
DROP FUNCTION public.patient_update(uuid, jsonb, jsonb, text);--> statement-breakpoint
-- Latest body: 0158, plus p_kind ('change' | 'error_fix') and the Pasal 30(7) rule for a late 'error_fix'.
CREATE FUNCTION public.patient_update(p_patient uuid, p_before jsonb, p_after jsonb, p_reason text, p_kind text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  pt public.patients;
  f jsonb := coalesce(p_after, '{}'::jsonb);
  v_tz text;
  v_today date;
  v_birth date;
  v_phone text;
  v_address text;
  v_before jsonb;
  v_after jsonb;
  v_changed text[];
  v_rev integer;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','manager','facility_head','records_officer','fo_cashier','doctor']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not edit patient data' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('data_request') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: patient data cannot be changed now' USING ERRCODE = '42501';
  END IF;
  PERFORM public.real_patient_gate_assert(a.tenant_id);
  IF p_kind IS NULL OR p_kind NOT IN ('change','error_fix') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(f) <> 'object' OR jsonb_typeof(p_before) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: fields must be an object' USING ERRCODE = '22023';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO pt FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient AND NOT p.opening_reversed FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  IF public.patient_is_merged(a.tenant_id, pt.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_merged' USING ERRCODE = '55000';
  END IF;
  v_before := public.patient_edit_fields(pt) || jsonb_build_object('phone',
    (SELECT c.value FROM public.contact_points c WHERE c.tenant_id = pt.tenant_id AND c.patient_id = pt.id AND c.kind = 'phone' AND c.is_primary));
  IF p_before IS DISTINCT FROM v_before THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_changed' USING ERRCODE = '55000';
  END IF;
  -- The same field rules as patient_register (0133); the birth date against the registration branch's clock.
  SELECT timezone INTO v_tz FROM public.branches WHERE tenant_id = pt.tenant_id AND id = pt.registered_branch_id;
  v_today := (clock_timestamp() AT TIME ZONE v_tz)::date;
  BEGIN
    v_birth := (f ->> 'birth_date')::date;
  EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: birth date' USING ERRCODE = '22023';
  END;
  IF v_birth IS NULL OR v_birth < date '1900-01-01' OR v_birth > v_today THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: birth date' USING ERRCODE = '22023';
  END IF;
  v_phone := public.patient_phone_norm(f ->> 'phone');
  IF v_phone IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: phone' USING ERRCODE = '22023';
  END IF;
  v_address := NULLIF(btrim(coalesce(f ->> 'address', '')), '');
  IF f ->> 'sex' IS DISTINCT FROM 'female' AND f ->> 'sex' IS DISTINCT FROM 'male'
     OR coalesce(f ->> 'religion', '') NOT IN ('islam','kristen','katolik','hindu','buddha','konghucu','lainnya')
     OR coalesce(f ->> 'education', '') NOT IN ('tidak_sekolah','sd','smp','sma','diploma','s1','s2','s3','lainnya')
     OR coalesce(f ->> 'marital_status', '') NOT IN ('belum_kawin','kawin','cerai_hidup','cerai_mati')
     OR length(btrim(coalesce(f ->> 'occupation', ''))) NOT BETWEEN 2 AND 80
     OR length(btrim(coalesce(f ->> 'full_name', ''))) NOT BETWEEN 2 AND 120
     OR length(coalesce(v_address, '')) > 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: required_fields' USING ERRCODE = '22023';
  END IF;
  IF v_birth > (v_today - interval '18 years')::date
     AND NOT EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = pt.tenant_id AND g.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: guardian_required' USING ERRCODE = '22023';
  END IF;
  v_after := jsonb_build_object('full_name', btrim(f ->> 'full_name'), 'birth_date', v_birth, 'sex', f ->> 'sex', 'religion', f ->> 'religion',
                                'occupation', btrim(f ->> 'occupation'), 'education', f ->> 'education', 'marital_status', f ->> 'marital_status',
                                'address', v_address, 'phone', v_phone);
  SELECT coalesce(array_agg(k ORDER BY k), '{}') INTO v_changed FROM jsonb_object_keys(v_after) k WHERE v_after -> k IS DISTINCT FROM v_before -> k;
  IF cardinality(v_changed) = 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: no_change' USING ERRCODE = '22023';
  END IF;
  -- Pasal 30(7): a field input more than 2x24 h ago (its last revision, else registration) changes only with the records officer
  -- or the facility head acting (they perform it): always for an identity field, whatever the kind; for any other field when
  -- the edit fixes a wrong input. A real-world change of a contact or other demographic field stays direct.
  IF a.role NOT IN ('records_officer','facility_head') THEN
    IF EXISTS (SELECT 1 FROM unnest(v_changed) k
                WHERE k IN ('full_name','birth_date','sex')
                  AND greatest(pt.created_at, (SELECT max(r.created_at) FROM public.patient_revisions r
                                                WHERE r.tenant_id = pt.tenant_id AND r.patient_id = pt.id AND k = ANY (r.changed))) < clock_timestamp() - interval '48 hours') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: late_identity_needs_records_officer' USING ERRCODE = '42501';
    END IF;
    IF p_kind = 'error_fix' AND EXISTS (
         SELECT 1 FROM unnest(v_changed) k
          WHERE greatest(pt.created_at, (SELECT max(r.created_at) FROM public.patient_revisions r
                                          WHERE r.tenant_id = pt.tenant_id AND r.patient_id = pt.id AND k = ANY (r.changed))) < clock_timestamp() - interval '48 hours') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: late_admin_fix_needs_records_officer' USING ERRCODE = '42501';
    END IF;
  END IF;
  SELECT coalesce(max(r.revision), 0) + 1 INTO v_rev FROM public.patient_revisions r WHERE r.tenant_id = pt.tenant_id AND r.patient_id = pt.id;
  INSERT INTO public.patient_revisions (tenant_id, patient_id, revision, changed, before, after, reason, created_by, created_as, kind)
  VALUES (pt.tenant_id, pt.id, v_rev, v_changed, v_before, v_after, btrim(p_reason), a.staff_id, a.role, p_kind);
  IF v_after - 'phone' IS DISTINCT FROM v_before - 'phone' THEN
    UPDATE public.patients
       SET full_name = v_after ->> 'full_name', birth_date = v_birth, sex = v_after ->> 'sex', religion = v_after ->> 'religion',
           occupation = v_after ->> 'occupation', education = v_after ->> 'education', marital_status = v_after ->> 'marital_status', address = v_address
     WHERE tenant_id = pt.tenant_id AND id = pt.id;
  END IF;
  IF 'phone' = ANY (v_changed) THEN
    UPDATE public.contact_points SET is_primary = false
     WHERE tenant_id = pt.tenant_id AND patient_id = pt.id AND kind = 'phone' AND is_primary;
    INSERT INTO public.contact_points (tenant_id, patient_id, kind, value, is_primary) VALUES (pt.tenant_id, pt.id, 'phone', v_phone, true);
  END IF;
  PERFORM public.audit_append('settings_change', 'patient', pt.id, 'success', 'patient_updated');
  RETURN jsonb_build_object('revision', v_rev, 'changed', to_jsonb(v_changed));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_update(uuid, jsonb, jsonb, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_update(uuid, jsonb, jsonb, text, text) TO clinic_app;--> statement-breakpoint

-- ── Tenant export (review M3): export_snapshot_read, latest body 0135, plus record_addenda ─────────────────
CREATE OR REPLACE FUNCTION public.export_snapshot_read(p_export uuid, p_gen integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
        'kind', v.kind, 'checked_in_at', v.checked_in_at, 'closed_at', v.closed_at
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
      FROM public.payments y WHERE y.tenant_id = v_tenant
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
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.export_snapshot_read(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.export_snapshot_read(uuid, integer) TO clinic_app;
