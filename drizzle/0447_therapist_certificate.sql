-- 0447_therapist_certificate (u-close-clinical, CW-1)
-- A beauty therapist without STR and SIP could not start a facial, although the delegation floor (0055) lets a therapist perform facial and body
-- treatments: credential_valid asks everybody for an STR and a practice permit. New credential kind 'sertifikat' (competence certificate, profession
-- 'terapis'): personal like an STR (no branch, the expiry optional), checked by the clinic's own person as every credential.
-- It is enough for a therapist (not a doctor or nurse) in the categories facial and body_treatment only. credential_valid itself does not change:
-- supervision, consent, confirmation, SATUSEHAT and every other category still need STR and permit.
-- Expand only: both checks accept every row they accepted before.
ALTER TABLE public.staff_credentials DROP CONSTRAINT staff_credentials_kind_check;--> statement-breakpoint
ALTER TABLE public.staff_credentials ADD CONSTRAINT staff_credentials_kind_check CHECK (kind IN ('str','sip','sipp','sipa','sertifikat')
      AND (kind IN ('str','sertifikat')) = (branch_id IS NULL)
      AND (kind IN ('str','sertifikat') OR expires_on IS NOT NULL));--> statement-breakpoint
ALTER TABLE public.staff_credentials DROP CONSTRAINT staff_credentials_profession_check;--> statement-breakpoint
ALTER TABLE public.staff_credentials ADD CONSTRAINT staff_credentials_profession_check CHECK (profession IN ('dokter','dokter_gigi','perawat','bidan','apoteker','tenaga_kesehatan_lain','terapis')
      AND (kind <> 'sipp' OR profession = 'perawat') AND (kind <> 'sipa' OR profession = 'apoteker')
      AND (kind <> 'sip' OR profession IN ('dokter','dokter_gigi','bidan','tenaga_kesehatan_lain'))
      AND (kind = 'sertifikat') = (profession = 'terapis'));--> statement-breakpoint

-- A verified competence certificate in force at the branch's own date, of someone who works there as a therapist and not as a doctor or nurse.
-- Superseded by the same rule as credential_valid (0068).
CREATE FUNCTION public.therapist_certificate_valid(p_tenant uuid, p_staff uuid, p_branch uuid, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.branches b
      CROSS JOIN LATERAL (SELECT (p_at AT TIME ZONE b.timezone)::date AS d) x
      JOIN public.staff_credentials c ON c.tenant_id = b.tenant_id AND c.staff_id = p_staff AND c.kind = 'sertifikat' AND c.state = 'verified'
       AND c.valid_from <= x.d AND (c.expires_on IS NULL OR c.expires_on >= x.d)
     WHERE b.tenant_id = p_tenant AND b.id = p_branch
       AND NOT EXISTS (SELECT 1 FROM public.staff_credentials r WHERE r.tenant_id = c.tenant_id AND r.replaces = c.id
                        AND (r.state IN ('suspended','revoked') OR r.state = 'verified' AND r.valid_from <= x.d))
       AND public.consent_staff_role(p_tenant, p_staff, p_branch, 'therapist')
       AND NOT public.consent_staff_role(p_tenant, p_staff, p_branch, 'doctor')
       AND NOT public.consent_staff_role(p_tenant, p_staff, p_branch, 'nurse'))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.therapist_certificate_valid(uuid, uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint

-- May this person perform this catalog version as far as the papers go: STR and permit, or for a facial or body treatment the certificate.
CREATE FUNCTION public.performer_credential_valid(p_tenant uuid, p_staff uuid, p_branch uuid, p_version uuid, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(public.credential_valid(p_staff, p_branch, p_at)
      OR EXISTS (SELECT 1 FROM public.catalog_versions cv WHERE cv.tenant_id = p_tenant AND cv.id = p_version AND cv.category IN ('facial','body_treatment'))
         AND public.therapist_certificate_valid(p_tenant, p_staff, p_branch, p_at), false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.performer_credential_valid(uuid, uuid, uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.consent_credential_lapsed(p_tenant uuid, p_staff uuid, p_branch uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH b AS (SELECT (clock_timestamp() AT TIME ZONE timezone)::date AS d FROM public.branches WHERE tenant_id = p_tenant AND id = p_branch)
  SELECT EXISTS (
    SELECT 1 FROM public.staff_credentials s JOIN public.staff_credentials p ON p.tenant_id = s.tenant_id AND p.staff_id = s.staff_id AND p.profession = s.profession, b
     WHERE s.tenant_id = p_tenant AND s.staff_id = p_staff AND s.kind = 'str' AND s.state = 'verified'
       AND p.kind IN ('sip','sipp','sipa') AND p.branch_id = p_branch AND p.state = 'verified'
       AND s.valid_from <= b.d AND p.valid_from <= b.d
       AND (s.expires_on < b.d OR p.expires_on < b.d))
      -- a therapist's certificate that ran out (only asked when no valid paper was found)
      OR EXISTS (SELECT 1 FROM public.staff_credentials c, b WHERE c.tenant_id = p_tenant AND c.staff_id = p_staff AND c.kind = 'sertifikat' AND c.state = 'verified'
                    AND c.valid_from <= b.d AND c.expires_on < b.d)
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.treatment_start_check(p_visit uuid, p_items uuid[], p_performer uuid, p_supervisor uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  -- per item: a therapist's certificate is enough for a facial or body treatment and for nothing else
  IF EXISTS (SELECT 1 FROM public.plan_items x WHERE x.tenant_id = v.tenant_id AND x.id = ANY (p_items)
               AND NOT public.performer_credential_valid(v.tenant_id, p_performer, v.branch_id, x.catalog_version_id, clock_timestamp())) THEN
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
  -- One rule for the gate and the pages: consent_state (window, amounts, an ended refusal). 0248: a refused item says so instead.
  SELECT * INTO k FROM public.procedure_consents x WHERE x.tenant_id = v.tenant_id AND x.plan_id = v_plan AND x.state = 'active';
  IF EXISTS (SELECT 1 FROM unnest(p_items) x WHERE public.consent_refused(v.tenant_id, v_plan, x)) THEN
    b := b || 'consent_refused'::text;
  ELSIF k.id IS NULL THEN
    b := b || 'consent_missing'::text;
  ELSIF EXISTS (SELECT 1 FROM public.plan_items x WHERE x.tenant_id = v.tenant_id AND x.id = ANY (p_items) AND x.removed_at IS NOT NULL)
     OR public.consent_state(v.tenant_id, v_plan) <> 'active' THEN
    b := b || 'consent_mismatch'::text;
  END IF;
  IF v_hold THEN
    b := b || w;
    w := '{}';
  END IF;
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'treatment_start_checked');
  RETURN jsonb_build_object('ok', cardinality(b) = 0, 'blockers', to_jsonb(b), 'warnings', to_jsonb(w), 'plan_id', v_plan, 'consent_id', k.id);
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.treatment_get(p_visit uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  pt public.patients;
  b public.branches;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pt FROM public.patients x WHERE x.tenant_id = v.tenant_id AND x.id = public.patient_canonical(v.tenant_id, v.patient_id);
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = v.tenant_id AND x.id = v.branch_id;
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'treatment_viewed');
  RETURN jsonb_build_object('now', clock_timestamp(),
    'visit', jsonb_build_object('id', v.id, 'closed', v.closed_at IS NOT NULL, 'blocker', v.blocker,
                                'steps', jsonb_build_object('intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'consent', v.consent, 'payment', v.payment,
                                                            'preparation', v.preparation, 'treatment', v.treatment, 'dispensing', v.dispensing)),
    'patient', jsonb_build_object('id', pt.id, 'name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date),
    'items', coalesce((
      SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'name', cv.name, 'stage', t.stage, 'qty', t.qty,
               'blockers', to_jsonb(public.treatment_item_blockers(v, t.id)),
               'performers', coalesce((
                 SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'mode', m.mode,
                          'credential_ok', public.performer_credential_valid(v.tenant_id, s.id, v.branch_id, t.catalog_version_id, clock_timestamp())) ORDER BY s.display_name, s.id)
                   FROM public.staff s
                   CROSS JOIN LATERAL (SELECT public.consent_mode(v.tenant_id, v.branch_id, s.id, t.catalog_version_id) AS mode) m
                  WHERE s.tenant_id = v.tenant_id AND m.mode IN ('performs','supervised')), '[]'::jsonb),
               'execution', (SELECT to_jsonb(e) - 'tenant_id' - 'start_command_key' - 'finish_command_key' || jsonb_build_object('performer_staff_id', public.treatment_performer_of(e.tenant_id, e.id))
                               FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))
             ORDER BY t.stage, cv.name, t.id)
        FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
        JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       WHERE t.tenant_id = v.tenant_id AND (t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, pt.id)) AND public.treatment_item_listed(v, t.id)
             OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))), '[]'::jsonb),
    'assigned', (SELECT jsonb_build_object('room_id', r.room_id, 'staff_id', r.staff_id) FROM public.visit_room_now(v.tenant_id, v.id) r WHERE r.id IS NOT NULL), -- 0238
    'supervisors', coalesce((
      SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s
       WHERE s.tenant_id = v.tenant_id AND public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'doctor')
         AND public.credential_valid(s.id, v.branch_id, clock_timestamp())), '[]'::jsonb),
    'assistants', coalesce((
      SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s
       WHERE s.tenant_id = v.tenant_id AND (public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'doctor')
             OR public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'nurse') OR public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'therapist'))), '[]'::jsonb),
    'rooms', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY r.name, r.id)
        FROM public.rooms r WHERE r.tenant_id = v.tenant_id AND r.branch_id = v.branch_id AND r.kind = 'treatment' AND r.is_active), '[]'::jsonb),
    'material_requests', coalesce((
      SELECT jsonb_agg(public.material_request_json(r) ORDER BY r.requested_at, r.id)
        FROM public.material_requests r WHERE r.tenant_id = v.tenant_id AND r.branch_id = v.branch_id AND r.visit_id = v.id), '[]'::jsonb),
    'room_depots', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'room_id', d.room_id) ORDER BY d.name, d.id)
        FROM public.depots d WHERE d.tenant_id = v.tenant_id AND d.branch_id = v.branch_id AND d.kind = 'ruang' AND d.active), '[]'::jsonb),
    'stock_items', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', i.id, 'code', lb.code, 'name', lb.name, 'unit', i.unit, 'class', i.material_class) ORDER BY lb.name, i.id)
        FROM public.stock_items i CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb
       WHERE i.tenant_id = v.tenant_id AND i.active), '[]'::jsonb),
    'open_vials', coalesce((
      SELECT jsonb_agg(jsonb_build_object('batch_id', o.batch_id, 'depot_id', o.depot_id, 'remaining', o.remaining, 'use_by', o.use_by,
               'lapsed', public.stock_vial_unfit(o) IS NOT NULL, 'item_name', lb.name, 'unit', si.unit, 'batch_no', sb.batch_no,
               'disposal_pending', EXISTS (SELECT 1 FROM public.stock_disposals sd WHERE sd.tenant_id = o.tenant_id AND sd.vial_id = o.id AND sd.state = 'pending_approval')) ORDER BY o.use_by, o.id)
        FROM public.opened_vials o JOIN public.depots d ON d.tenant_id = o.tenant_id AND d.id = o.depot_id AND d.kind = 'ruang'
        JOIN public.stock_batches sb ON sb.tenant_id = o.tenant_id AND sb.id = o.batch_id
        JOIN public.stock_items si ON si.tenant_id = sb.tenant_id AND si.id = sb.item_id
        CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
       WHERE o.tenant_id = v.tenant_id AND o.branch_id = v.branch_id AND o.state = 'open'
         AND o.batch_id IN (SELECT il.batch_id FROM public.material_issue_lines il WHERE il.tenant_id = v.tenant_id
                              AND il.request_id IN (SELECT r.id FROM public.material_requests r WHERE r.tenant_id = v.tenant_id AND r.visit_id = v.id))), '[]'::jsonb));
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.credential_record(p_staff uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v_kind text := p ->> 'kind';
  v_branch uuid;
  v_replaces uuid;
  v_from date;
  v_until date;
  v_open uuid;
  c public.staff_credentials;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','admin_pusat') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the Owner or Admin Pusat records credentials' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('configuration') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot change this now' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(v_kind, '') NOT IN ('str','sip','sipp','sipa','sertifikat')
     OR coalesce(p ->> 'profession', '') NOT IN ('dokter','dokter_gigi','perawat','bidan','apoteker','tenaga_kesehatan_lain','terapis')
     OR length(btrim(coalesce(p ->> 'number', ''))) NOT BETWEEN 3 AND 60 OR length(btrim(coalesce(p ->> 'issuer', ''))) NOT BETWEEN 3 AND 120
     OR length(btrim(coalesce(p ->> 'scope', ''))) > 200 OR length(btrim(coalesce(p ->> 'evidence_note', ''))) > 300
     OR coalesce(p ->> 'valid_from', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     OR (p ->> 'expires_on') IS NOT NULL AND (p ->> 'expires_on') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     OR (p ->> 'branch_id') IS NOT NULL AND (p ->> 'branch_id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR (p ->> 'replaces') IS NOT NULL AND (p ->> 'replaces') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: credential' USING ERRCODE = '22023';
  END IF;
  v_branch := (p ->> 'branch_id')::uuid;
  v_replaces := (p ->> 'replaces')::uuid;
  v_from := (p ->> 'valid_from')::date;
  v_until := (p ->> 'expires_on')::date;
  IF (v_kind IN ('str','sertifikat')) <> (v_branch IS NULL) OR v_kind NOT IN ('str','sertifikat') AND v_until IS NULL OR v_until < v_from
     OR (v_kind = 'sertifikat') <> (p ->> 'profession' = 'terapis')
     OR v_kind = 'sipp' AND p ->> 'profession' <> 'perawat' OR v_kind = 'sipa' AND p ->> 'profession' <> 'apoteker'
     OR v_kind = 'sip' AND p ->> 'profession' NOT IN ('dokter','dokter_gigi','bidan','tenaga_kesehatan_lain') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: credential' USING ERRCODE = '22023';
  END IF;
  -- The holder: an active member with a clinical role (at the permit's branch).
  IF NOT public.credential_holder_ok(a.tenant_id, p_staff, v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: clinical staff not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_kind = 'sertifikat' AND NOT EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = a.tenant_id AND sb.staff_id = p_staff AND sb.role = 'therapist') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: certificate_therapist' USING ERRCODE = '22023';
  END IF;
  -- One live credential per staff, kind and branch: a second needs to name the one it replaces (r2 (b)).
  SELECT id INTO v_open FROM public.staff_credentials o
   WHERE o.tenant_id = a.tenant_id AND o.staff_id = p_staff AND o.kind = v_kind AND o.branch_id IS NOT DISTINCT FROM v_branch
     AND o.state IN ('pending','verified')
     AND NOT EXISTS (SELECT 1 FROM public.staff_credentials r WHERE r.tenant_id = o.tenant_id AND r.replaces = o.id AND r.state <> 'rejected')
   LIMIT 1;
  IF v_open IS NOT NULL AND v_replaces IS DISTINCT FROM v_open THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: credential_exists' USING ERRCODE = '55000';
  END IF;
  IF v_replaces IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.staff_credentials t WHERE t.tenant_id = a.tenant_id AND t.id = v_replaces AND t.staff_id = p_staff
          AND t.kind = v_kind AND t.branch_id IS NOT DISTINCT FROM v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: replaced credential not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_replaces IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.staff_credentials r WHERE r.tenant_id = a.tenant_id AND r.replaces = v_replaces AND r.state <> 'rejected') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_replaced' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, scope, branch_id, valid_from, expires_on, evidence_note, replaces, recorded_by)
  VALUES (a.tenant_id, p_staff, v_kind, btrim(p ->> 'number'), btrim(p ->> 'issuer'), p ->> 'profession', NULLIF(btrim(coalesce(p ->> 'scope', '')), ''),
          v_branch, v_from, v_until, NULLIF(btrim(coalesce(p ->> 'evidence_note', '')), ''), v_replaces, a.staff_id)
  RETURNING * INTO c;
  PERFORM public.credential_changed(c, 'settings_change', 'credential_recorded');
  RETURN c.id;
END
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.booking_permit_expired(p_tenant uuid, p_staff uuid, p_branch uuid, p_on date)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT EXISTS (
           SELECT 1 FROM public.staff_credentials c
            WHERE c.tenant_id = p_tenant AND c.staff_id = p_staff AND c.state = 'verified'
              AND (c.kind IN ('str','sertifikat') OR c.kind IN ('sip','sipp','sipa') AND c.branch_id = p_branch)
              AND c.valid_from <= p_on AND c.expires_on < p_on)
     AND NOT public.credential_valid(p_staff, p_branch,
           (SELECT (p_on + time '12:00') AT TIME ZONE b.timezone FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = p_branch))
     -- the floor gives a therapist only facial and body treatments, so a valid certificate is enough for any booking of theirs
     AND NOT public.therapist_certificate_valid(p_tenant, p_staff, p_branch,
           (SELECT (p_on + time '12:00') AT TIME ZONE b.timezone FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = p_branch))
$function$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.booking_permits_not_valid(p_branch uuid, p_on date)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not book' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF p_on IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((
    SELECT array_agg(x.staff_id ORDER BY x.staff_id)
      FROM (SELECT DISTINCT sb.staff_id FROM public.staff_branches sb
             WHERE sb.tenant_id = a.tenant_id AND sb.branch_id = p_branch AND sb.role IN ('doctor','nurse','therapist')) x
     WHERE NOT public.credential_valid(x.staff_id, p_branch, (p_on + time '12:00') AT TIME ZONE b.timezone)
       AND NOT public.therapist_certificate_valid(a.tenant_id, x.staff_id, p_branch, (p_on + time '12:00') AT TIME ZONE b.timezone)
       AND NOT public.booking_permit_expired(a.tenant_id, x.staff_id, p_branch, p_on)), '{}'::uuid[]);
END
$function$;
