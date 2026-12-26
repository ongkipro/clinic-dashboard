-- 0583_requests_end_with_visit: rsheet
-- AU-clinical-2: a clinical request that still waited when the visit closed could never be decided (the decision asks for an open visit), and the person who asked was
-- not told. Closing the visit now ends it: state cancelled, ended_with_visit, one notice to the one who asked. A decided request is not touched. The question of Tutup
-- Kunjungan names what still waits.
-- AU-clinical-3: patient_allergy_answers tells "nobody asked", "does not know" and "none" apart for the lists and the sheet, by the pharmacy's rule. That rule now also
-- counts the answer the doctor wrote in the safety questions of the examination: else "belum ditanyakan" stood there after the doctor had asked.
-- AU-clinical-5: the two lists of the day carry the booked treatments and the purpose of a walk-in.
-- Expand only: one column with a default, a trigger, function bodies. Risk: access.

ALTER TABLE public.clinical_requests ADD COLUMN ended_with_visit boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE public.clinical_requests ADD CONSTRAINT clinical_requests_ended_check CHECK (NOT ended_with_visit OR state = 'cancelled');--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.clinical_requests_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  o jsonb := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END;
  n jsonb := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END;
  decision constant text[] := ARRAY['state','decided_by','decided_as','decided_at','decision_reason','added_item_id','ended_with_visit'];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || (coalesce(n, o) ->> 'tenant_id'), 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'clinical requests are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF n ->> 'state' <> 'pending' OR num_nonnulls(n ->> 'decided_by', n ->> 'decided_at', n ->> 'decision_reason', n ->> 'added_item_id') > 0 OR (n ->> 'ended_with_visit')::boolean THEN
      RAISE EXCEPTION 'a clinical request opens pending' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF o ->> 'state' <> 'pending' OR n ->> 'state' = 'pending'
     OR EXISTS (SELECT 1 FROM jsonb_each(n) x WHERE NOT x.key = ANY (decision) AND x.value IS DISTINCT FROM o -> x.key) THEN
    RAISE EXCEPTION 'a clinical request is decided once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff, news) VALUES
  ('request_ended', 'Permintaan Anda berakhir karena kunjungan ditutup', '{bc,doctor,nurse,therapist}', '{clinical_request}', false, true);--> statement-breakpoint
CREATE FUNCTION public.clinical_requests_visit_closed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  q public.clinical_requests;
  v_actor uuid := public.app_staff_id();
BEGIN
  FOR q IN UPDATE public.clinical_requests x SET state = 'cancelled', decided_at = NEW.closed_at, ended_with_visit = true
            WHERE x.tenant_id = NEW.tenant_id AND x.visit_id = NEW.id AND x.state = 'pending' RETURNING x.* LOOP
    IF v_actor IS NULL THEN
      CONTINUE; -- no staff context (a repair by hand): no audit actor and nobody to name
    END IF;
    PERFORM public.audit_append('settings_change', 'clinical_request', q.id, 'success', 'clinical_request_ended');
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (q.branch_id, 'ClinicalRequestCancelled', 'clinical_request', q.id, jsonb_build_object('request_id', q.id, 'kind', q.kind));
    IF q.requested_by <> v_actor THEN
      INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
      VALUES (q.tenant_id, 'request_ended', q.requested_by, q.branch_id, 'clinical_request', q.id, v_actor);
    END IF;
  END LOOP;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinical_requests_visit_closed() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER visits_end_requests AFTER UPDATE OF closed_at ON public.visits FOR EACH ROW WHEN (OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL) EXECUTE FUNCTION public.clinical_requests_visit_closed();--> statement-breakpoint
ALTER TABLE public.visits ENABLE ALWAYS TRIGGER visits_end_requests;--> statement-breakpoint
-- The ones that already hang on a closed visit; no notice, the day is long over.
UPDATE public.clinical_requests q SET state = 'cancelled', decided_at = v.closed_at, ended_with_visit = true
  FROM public.visits v WHERE v.tenant_id = q.tenant_id AND v.id = q.visit_id AND q.state = 'pending' AND v.closed_at IS NOT NULL;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.request_json(q public.clinical_requests, p_full boolean, p_staff uuid, p_role text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', q.id, 'visit_id', q.visit_id, 'plan_id', q.plan_id, 'kind', q.kind, 'state', q.state,
           'patient_id', q.patient_id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'plan_title', c.title,
           'item_name', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = q.tenant_id AND cv.id = q.catalog_version_id),
           'target_name', (SELECT cv.name FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                            WHERE t.tenant_id = q.tenant_id AND t.id = q.target_item_id),
           'target_qty', (SELECT t.qty FROM public.plan_items t WHERE t.tenant_id = q.tenant_id AND t.id = q.target_item_id),
           'stage', q.stage, 'qty', q.qty, 'price_impact', public.request_price_impact(q),
           'requested_by', q.requested_by, 'requested_as', q.requested_as, 'requested_at', q.requested_at,
           'requester_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = q.tenant_id AND s.id = q.requested_by),
           'decided_as', q.decided_as, 'decided_at', q.decided_at, 'ended_with_visit', q.ended_with_visit,
           'decider_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = q.tenant_id AND s.id = q.decided_by),
           'visit_open', (SELECT v.closed_at IS NULL FROM public.visits v WHERE v.tenant_id = q.tenant_id AND v.id = q.visit_id),
           'consent', CASE WHEN q.state = 'approved' THEN public.consent_state(q.tenant_id, q.plan_id) END,
           'can_decide', q.state = 'pending' AND p_role IN ('doctor','facility_head') AND q.requested_by <> p_staff,
           'can_cancel', q.state = 'pending' AND q.requested_by = p_staff, 'full', p_full)
    || CASE WHEN p_full THEN jsonb_build_object('reason', q.reason, 'decision_reason', q.decision_reason, 'dose_micro', q.dose_micro, 'dose_unit', q.dose_unit,
              'target_dose_micro', (SELECT t.dose_micro FROM public.plan_items t WHERE t.tenant_id = q.tenant_id AND t.id = q.target_item_id),
              'target_dose_unit', (SELECT t.dose_unit FROM public.plan_items t WHERE t.tenant_id = q.tenant_id AND t.id = q.target_item_id),
              'plan_condition', c.condition)
            ELSE '{}'::jsonb END
    FROM public.patients pt, public.care_plans c
   WHERE pt.tenant_id = q.tenant_id AND pt.id = public.patient_canonical(q.tenant_id, q.patient_id) AND c.tenant_id = q.tenant_id AND c.id = q.plan_id
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.own_requests(p_state text DEFAULT NULL, p_ids uuid[] DEFAULT NULL, p_limit integer DEFAULT 100)
RETURNS TABLE (id uuid, source text, kind text, state text, requested_at timestamptz, requested_as text, branch_id uuid, branch_name text,
               decided_at timestamptz, decided_as text, decider_name text, reason text, decision_reason text, amount bigint, about jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor(); -- an active member in the bound role and branch, on the wall clock
  IF p_state IS NOT NULL AND p_state NOT IN ('pending','decided') OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 201 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: own requests' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  WITH mine AS (
    SELECT x.id, 'approval'::text AS source, x.type AS kind, CASE x.state WHEN 'rejected' THEN 'declined' ELSE x.state END AS state,
           x.requested_at, x.requested_as, x.branch_id, x.decided_at, x.decided_as, x.decided_by, x.request_reason AS reason, x.decision_reason,
           x.amount_rupiah AS amount, x.subject_id
      FROM public.approvals x WHERE x.tenant_id = a.tenant_id AND x.requested_by = a.staff_id AND NOT x.owner_self
    UNION ALL
    SELECT x.id, 'clinical_request', x.kind, x.state, x.requested_at, x.requested_as, x.branch_id, x.decided_at, x.decided_as, x.decided_by, NULL, CASE WHEN x.ended_with_visit THEN 'Kunjungan ditutup' END, NULL, NULL
      FROM public.clinical_requests x WHERE x.tenant_id = a.tenant_id AND x.requested_by = a.staff_id
    UNION ALL
    SELECT x.id, 'role_request', x.change, CASE x.state WHEN 'rejected' THEN 'declined' WHEN 'awaiting_confirmation' THEN 'confirming' ELSE x.state END,
           x.created_at, x.requested_as, NULL, CASE WHEN k.known OR x.state = 'approved' THEN coalesce(x.confirmed_at, x.decided_at) END, CASE WHEN k.known THEN 'owner' END,
           CASE WHEN k.known THEN x.decided_by END, NULL, NULL, NULL, NULL
      FROM public.role_requests x
           -- who decided, only where the row says it: an Owner grant that ended declined was refused by an Owner or by its recipient
           -- (role_owner_confirm keeps decided_by and decided_at of the grant and records no time of the refusal), and the proposer's own
           -- hand on a grant is not a decision about it (its acceptance has a time, confirmed_at)
           CROSS JOIN LATERAL (SELECT x.decided_by <> x.requested_by AND x.state <> 'awaiting_confirmation' AND NOT (x.role = 'owner' AND x.state = 'rejected') AS known) k
     WHERE x.tenant_id = a.tenant_id AND x.requested_by = a.staff_id
    UNION ALL
    SELECT x.id, 'package_substitution', 'package_substitution', x.state, x.created_at, x.requested_as, x.branch_id, x.decided_at, x.decided_as, x.decided_by,
           NULL, NULL, x.difference, NULL
      FROM public.package_substitutions x WHERE x.tenant_id = a.tenant_id AND x.requested_by = a.staff_id
    UNION ALL
    SELECT x.id, 'leave_request', x.kind, x.state, x.requested_at, x.requested_as, x.branch_id, x.decided_at, x.decided_as, x.decided_by, x.note, x.decision_reason, NULL, NULL
      FROM public.leave_requests x WHERE x.tenant_id = a.tenant_id AND x.requested_by = a.staff_id
  ), picked AS (
    SELECT m.* FROM mine m
     WHERE (p_ids IS NULL OR m.id = ANY (p_ids))
       AND (p_state IS NULL OR (p_state = 'pending') = (m.state IN ('pending','confirming')))
     ORDER BY coalesce(m.decided_at, m.requested_at) DESC, m.id DESC LIMIT p_limit
  )
  SELECT m.id, m.source, m.kind, m.state, m.requested_at, m.requested_as, m.branch_id, b.name, m.decided_at, m.decided_as, d.display_name,
         m.reason, m.decision_reason, m.amount,
         CASE m.source
           WHEN 'approval' THEN (SELECT CASE
                 WHEN m.kind IN ('setting_change_owner','setting_change_fh') THEN (SELECT jsonb_build_object('setting', s.key) FROM public.setting_versions s
                                                                                    WHERE s.tenant_id = a.tenant_id AND s.id = m.subject_id)
                 WHEN m.kind IN ('catalog_clinical_review','catalog_materials_review') THEN (SELECT jsonb_build_object('item', v.name) FROM public.catalog_versions v
                                                                                              WHERE v.tenant_id = a.tenant_id AND v.id = m.subject_id)
                 WHEN m.kind IN ('invoice_void','manual_discount','refund_exception') THEN (SELECT jsonb_build_object('invoice_id', i.id, 'invoice', i.number)
                   FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.id = CASE m.kind WHEN 'invoice_void' THEN m.subject_id
                     WHEN 'manual_discount' THEN (SELECT l.invoice_id FROM public.invoice_lines l WHERE l.tenant_id = a.tenant_id AND l.id = m.subject_id)
                     ELSE (SELECT f.invoice_id FROM public.refunds f WHERE f.tenant_id = a.tenant_id AND f.id = m.subject_id) END)
                 WHEN m.kind = 'write_off' THEN (SELECT jsonb_build_object('receivable_id', r.id, 'invoice',
                     (SELECT string_agg(DISTINCT i.number, ', ') FROM public.receivable_lines rl
                        JOIN public.invoice_lines l ON l.tenant_id = rl.tenant_id AND l.id = rl.invoice_line_id
                        JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                       WHERE rl.tenant_id = r.tenant_id AND rl.receivable_id = r.id))
                   FROM public.receivables r WHERE r.tenant_id = a.tenant_id AND r.id = m.subject_id) END)
           WHEN 'role_request' THEN (SELECT jsonb_build_object('role', r.role, 'person', s.display_name) FROM public.role_requests r
                                       JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.staff_id WHERE r.tenant_id = a.tenant_id AND r.id = m.id)
           WHEN 'package_substitution' THEN (SELECT jsonb_build_object('patient_id', pk.patient_id,
                 'from', (SELECT v.name FROM public.catalog_versions v WHERE v.tenant_id = u.tenant_id AND v.item_id = u.old_service_item_id AND v.state = 'active'),
                 'to', (SELECT v.name FROM public.catalog_versions v WHERE v.tenant_id = u.tenant_id AND v.item_id = u.new_service_item_id AND v.state = 'active'))
                FROM public.package_substitutions u JOIN public.packages pk ON pk.tenant_id = u.tenant_id AND pk.id = u.package_id
               WHERE u.tenant_id = a.tenant_id AND u.id = m.id)
           WHEN 'leave_request' THEN (SELECT jsonb_build_object('leave_from', to_char(q.from_date, 'YYYY-MM-DD'), 'leave_to', to_char(q.to_date, 'YYYY-MM-DD'))
                FROM public.leave_requests q WHERE q.tenant_id = a.tenant_id AND q.id = m.id)
         END
    FROM picked m
    LEFT JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = m.branch_id
    LEFT JOIN public.staff d ON d.tenant_id = a.tenant_id AND d.id = m.decided_by
   ORDER BY coalesce(m.decided_at, m.requested_at) DESC, m.id DESC;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.visit_closing_open(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
  g uuid[];
  s record;
  w record;
  u record;
  v_n numeric;
  v_here numeric;
  v_left numeric;
  v_out jsonb := '[]'::jsonb;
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
  g := public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id));
  -- Billed at this visit; never more than what is left over all visits of the patient (a session paid here may have been done at another one).
  FOR s IN
    SELECT l.item_id, (array_agg(cv.name ORDER BY i.issued_at DESC, l.id))[1] AS name
      FROM public.invoices i
      JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
      JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id AND ci.kind = 'service'
      JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id AND cv.category IS DISTINCT FROM 'consultation'
     WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND NOT i.consultation AND l.plan_item_id IS NULL AND l.substitution_id IS NULL
     GROUP BY l.item_id ORDER BY 2, 1
  LOOP
    v_here := 0;
    v_left := 0;
    FOR w IN SELECT x.id FROM public.visits x WHERE x.tenant_id = v.tenant_id AND x.patient_id = ANY (g) LOOP
      SELECT * INTO u FROM public.treatment_visit_units(v.tenant_id, w.id, ARRAY[s.item_id]);
      v_n := greatest(0, public.line_units_left(v.tenant_id, u.paid_lines, greatest(0, u.taken - u.unpaid), 'infinity', false));
      IF w.id = v.id THEN
        v_here := v_n;
      END IF;
      v_left := v_left + v_n - greatest(0, u.taken_new - u.billed);
    END LOOP;
    IF least(v_here, v_left) > 0 THEN
      v_out := v_out || jsonb_build_object('name', s.name, 'quantity', least(v_here, v_left), 'package', false);
    END IF;
  END LOOP;
  -- An added or replaced treatment with its own line.
  FOR s IN
    SELECT cv.name
      FROM public.invoices i
      JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND l.plan_item_id IS NOT NULL
      JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
     WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued'
       AND l.line_total - l.cancelled_amount - l.receivable_amount - public.kasir_line_paid(l.tenant_id, l.id) <= 0
       AND public.line_units_left(l.tenant_id, ARRAY[l.id], 0, 'infinity', false) > 0
       AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e
                        WHERE e.tenant_id = l.tenant_id AND (public.treatment_own_line(e.tenant_id, e.visit_id, e.plan_item_id)).id = l.id
                          AND e.visit_id IN (SELECT x.id FROM public.visits x WHERE x.tenant_id = l.tenant_id AND x.patient_id = ANY (g)))
     ORDER BY cv.name, l.id
  LOOP
    v_out := v_out || jsonb_build_object('name', s.name, 'quantity', 1, 'package', false);
  END LOOP;
  -- A package session held for this visit.
  FOR s IN
    SELECT n.name, count(*) AS quantity
      FROM public.package_sessions k
      CROSS JOIN LATERAL (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = k.tenant_id AND cv.item_id = k.service_item_id
                           ORDER BY (cv.state = 'active') DESC, cv.version DESC LIMIT 1) n
     WHERE k.tenant_id = v.tenant_id AND k.reserved_visit_id = v.id AND k.state = 'reserved'
     GROUP BY n.name ORDER BY n.name
  LOOP
    v_out := v_out || jsonb_build_object('name', s.name, 'quantity', s.quantity, 'package', true);
  END LOOP;
  RETURN jsonb_build_object(
    'doctor', (SELECT st.display_name FROM public.examinations e JOIN public.staff st ON st.tenant_id = e.tenant_id AND st.id = e.author_id
                WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'draft'),
    -- what a clinician asked and no doctor decided: it ends with the visit (names of the item and of the staff member, no reason or dose)
    'requests', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', q.kind, 'by', st.display_name,
                                   'item', (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = q.tenant_id AND cv.id = q.catalog_version_id)) ORDER BY q.requested_at, q.id)
                            FROM public.clinical_requests q JOIN public.staff st ON st.tenant_id = q.tenant_id AND st.id = q.requested_by
                           WHERE q.tenant_id = v.tenant_id AND q.visit_id = v.id AND q.state = 'pending'), '[]'::jsonb),
    'undone', v_out);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_allergy_answer(p_tenant uuid, p_patient uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_patient IS NULL THEN 'ask' WHEN jsonb_array_length(public.exam_cautions(p_tenant, p_patient)) > 0 THEN 'recorded'
              ELSE coalesce((SELECT y.answer FROM (
                     (SELECT CASE WHEN lower(btrim(coalesce(w.corrected_value, f.value))) = 'tidak tahu' THEN 'unknown' ELSE 'none' END AS answer, coalesce(i.sent_at, f.created_at) AS at, f.id
                        FROM public.intake_facts f LEFT JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id
                        LEFT JOIN LATERAL (SELECT x.corrected_value FROM public.intake_verifications x WHERE x.tenant_id = f.tenant_id AND x.fact_id = f.id ORDER BY x.verified_at DESC, x.id DESC LIMIT 1) w ON true
                       WHERE f.tenant_id = p_tenant AND f.kind = 'allergy' AND (f.intake_id IS NULL OR i.state = 'sent')
                         AND f.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
                       ORDER BY coalesce(i.sent_at, f.created_at) DESC, f.id DESC LIMIT 1)
                     UNION ALL
                     -- the doctor's own question on the sheet
                     (SELECT CASE e.safety_answers #>> '{allergy,a}' WHEN 'unknown' THEN 'unknown' ELSE 'none' END, coalesce(e.signed_at, e.updated_at), e.id
                        FROM public.examinations e
                       WHERE e.tenant_id = p_tenant AND e.safety_answers #>> '{allergy,a}' IN ('no','unknown')
                         AND e.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
                       ORDER BY 2 DESC, e.id DESC LIMIT 1)) y
                     ORDER BY y.at DESC, y.id DESC LIMIT 1), 'ask') END
$$;--> statement-breakpoint
-- Only patients who have been at the active branch; one who has not is left out of the answer, not refused, so a list still reads.
CREATE FUNCTION public.patient_allergy_answers(p_patients uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('bc','doctor','nurse','therapist','pharmacist','facility_head','records_officer') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read clinical cautions' USING ERRCODE = '42501';
  END IF;
  IF p_patients IS NULL OR cardinality(p_patients) > 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patients' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((SELECT jsonb_object_agg(x.id, public.patient_allergy_answer(a.tenant_id, x.id))
                     FROM (SELECT DISTINCT u AS id FROM unnest(p_patients) u) x
                    WHERE EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id
                                   AND v.patient_id = ANY (public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, x.id))))), '{}'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_allergy_answers(uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_allergy_answers(uuid[]) TO clinic_app;--> statement-breakpoint
-- "Facial Hydrating + Laser Rejuvenation": the appointment the visit was opened on, then the joined ones. NULL for a walk-in. Internal.
CREATE FUNCTION public.visit_booked_names(p_tenant uuid, p_visit uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT string_agg(cv.name, ' + ' ORDER BY (ap.id = v.appointment_id) DESC, ap.starts_at, ap.id)
    FROM public.visits v
    JOIN public.appointments ap ON ap.tenant_id = v.tenant_id AND (ap.id = v.appointment_id
         OR ap.id IN (SELECT j.appointment_id FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id))
    JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
   WHERE v.tenant_id = p_tenant AND v.id = p_visit
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_booked_names(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.pemeriksaan_visits(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','facility_head','records_officer') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Pemeriksaan' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object('today', today, 'branch_name', b.name,
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', v.id, 'kind', v.kind, 'service', public.visit_booked_names(v.tenant_id, v.id), 'purpose', v.purpose, 'checked_in_at', v.checked_in_at, 'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn,
               'intake', v.intake, 'doctor', v.doctor, 'closed', v.closed_at IS NOT NULL, 'intake_state', i.state,
               'exam_id', e.id, 'exam_state', e.state, 'author_id', e.author_id, 'author_name', au.display_name,
               'cautions', jsonb_array_length(public.exam_cautions(v.tenant_id, pt.id)))
             ORDER BY v.checked_in_at, v.id)
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
        LEFT JOIN public.intakes i ON i.tenant_id = v.tenant_id AND i.visit_id = v.id
        LEFT JOIN public.examinations e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id
        LEFT JOIN public.staff au ON au.tenant_id = e.tenant_id AND au.id = e.author_id
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id
         AND (v.closed_at IS NULL AND (v.checked_in_at AT TIME ZONE b.timezone)::date = today
              OR (v.closed_at AT TIME ZONE b.timezone)::date = today)), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.pendampingan_visits(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role <> 'bc' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Pendampingan' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object('today', today, 'branch_name', b.name,
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', v.id, 'kind', v.kind, 'service', public.visit_booked_names(v.tenant_id, v.id), 'purpose', v.purpose, 'checked_in_at', v.checked_in_at, 'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn,
               'intake', v.intake, 'doctor', v.doctor, 'closed', v.closed_at IS NOT NULL,
               'intake_id', i.id, 'intake_state', i.state, 'author_id', i.author_id, 'author_name', au.display_name)
             ORDER BY v.checked_in_at, v.id)
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
        LEFT JOIN public.intakes i ON i.tenant_id = v.tenant_id AND i.visit_id = v.id
        LEFT JOIN public.staff au ON au.tenant_id = i.tenant_id AND au.id = i.author_id
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id
         AND (v.closed_at IS NULL AND (v.checked_in_at AT TIME ZONE b.timezone)::date = today
              OR (v.closed_at AT TIME ZONE b.timezone)::date = today)), '[]'::jsonb));
END
$$;
