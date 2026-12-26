-- 0572_room_day_repairs: r-room (AU-clinical-11, AU-clinical-13)
-- consent_visits: the body of 0248 plus `items` per plan (names consent_visit already gives the same two roles).
-- satusehat_page: the body of 0465 plus `room_id` per visit without a room. Same roles, same rows; nothing is stored.
CREATE OR REPLACE FUNCTION public.consent_visits(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','nurse') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Persetujuan Tindakan' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object('today', today, 'branch_name', b.name, 'visits', coalesce((
    SELECT jsonb_agg(jsonb_build_object('visit_id', v.id, 'checked_in_at', v.checked_in_at, 'closed', v.closed_at IS NOT NULL,
             'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'exam_state', e.state,
             'plans', (SELECT coalesce(jsonb_agg(jsonb_build_object('plan_id', c.id, 'title', c.title, 'consent', public.consent_state(c.tenant_id, c.id),
                         -- the treatments the signature is for, in the order of the plan; what the patient refused needs none (AU-clinical-13)
                         'items', (SELECT coalesce(jsonb_agg(cv.name ORDER BY t.stage, t.created_at, t.id), '[]'::jsonb)
                                     FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                                    WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND NOT public.consent_refused(c.tenant_id, c.id, t.id)),
                         'refused', (SELECT count(*) FROM public.plan_items t WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND public.consent_refused(c.tenant_id, c.id, t.id)),
                         'unreviewed', (SELECT count(*) FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                                         WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND NULLIF(btrim(cv.contraindications), '') IS NOT NULL
                                           AND NOT public.consent_refused(c.tenant_id, c.id, t.id)
                                           AND NOT EXISTS (SELECT 1 FROM public.contraindication_reviews r WHERE r.tenant_id = t.tenant_id AND r.examination_id = e.id AND r.plan_item_id = t.id)),
                         'held', (SELECT count(*) FROM public.plan_items t JOIN public.contraindication_reviews r ON r.tenant_id = t.tenant_id AND r.examination_id = e.id AND r.plan_item_id = t.id AND r.decision = 'blocked'
                                   WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL)) ORDER BY c.created_at, c.id), '[]'::jsonb)
                         FROM public.care_plans c WHERE c.tenant_id = v.tenant_id AND c.state = 'active'
                          AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, pt.id))
                          AND EXISTS (SELECT 1 FROM public.plan_items t WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL)))
             ORDER BY v.checked_in_at, v.id)
      FROM public.visits v
      JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
      JOIN public.examinations e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id
     WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id
       AND (v.closed_at IS NULL AND (v.checked_in_at AT TIME ZONE b.timezone)::date = today OR (v.closed_at AT TIME ZONE b.timezone)::date = today)), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.satusehat_page(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.satusehat_actor(ARRAY['owner','admin_pusat','manager','facility_head','records_officer','doctor']);
  v_env text := public.satusehat_env();
  v_out jsonb;
  v_counts jsonb;
BEGIN
  PERFORM public.satusehat_branch(a, p_branch);
  v_counts := jsonb_build_object(
    'outbox', (SELECT coalesce(jsonb_object_agg(s, n), '{}'::jsonb) FROM (SELECT x.state || coalesce(':' || x.hold_reason, '') s, count(*) n
               FROM public.satusehat_outbox x WHERE x.tenant_id = a.tenant_id AND x.branch_id = p_branch AND x.state <> 'superseded' GROUP BY 1) q),
    'links', (SELECT coalesce(jsonb_object_agg(s, n), '{}'::jsonb) FROM (SELECT l.status || coalesce(':' || l.status_reason, '') s, count(*) n
               FROM public.satusehat_links l WHERE l.tenant_id = a.tenant_id AND l.branch_id = p_branch AND l.environment = v_env GROUP BY 1) q));
  v_out := jsonb_build_object('role', a.role, 'branch_id', p_branch, 'environment', v_env, 'counts', v_counts,
    'credential_active', EXISTS (SELECT 1 FROM public.satusehat_credentials c WHERE c.tenant_id = a.tenant_id AND c.branch_id = p_branch
                                   AND c.environment = v_env AND c.revoked_at IS NULL));
  IF a.role = 'admin_pusat' AND NOT EXISTS (SELECT 1 FROM public.staff_duties d
       WHERE d.tenant_id = a.tenant_id AND d.staff_id = a.staff_id AND d.duty = 'it_admin' AND d.ended_at IS NULL) THEN
    RETURN v_out;
  END IF;
  IF a.role = 'doctor' THEN
    -- his own signed visits: per visit the item state and each resource type's link states (codes only)
    RETURN v_out - 'counts' || jsonb_build_object('mine', (SELECT coalesce(jsonb_agg(jsonb_build_object('visit_id', c.visit_id, 'patient_id', c.patient_id,
        'patient_name', (SELECT p.full_name FROM public.patients p WHERE p.tenant_id = c.tenant_id AND p.id = c.patient_id), 'signed_at', c.signed_at,
        'state', (SELECT x.state || coalesce(':' || x.hold_reason, '') FROM public.satusehat_outbox x WHERE x.tenant_id = c.tenant_id AND x.visit_id = c.visit_id
                   ORDER BY x.revision DESC, x.created_at DESC LIMIT 1),
        'links', (SELECT coalesce(jsonb_agg(jsonb_build_object('type', l.fhir_type, 'status', l.status, 'reason', l.status_reason,
                    -- plan r4 §9: the rejected code (the latest attempt's code only; never the provider body)
                    'error_code', CASE WHEN l.status = 'failed' THEN (SELECT t0.error_code FROM public.satusehat_attempts t0 WHERE t0.tenant_id = l.tenant_id
                                   AND t0.link_id = l.id ORDER BY t0.started_at DESC, t0.id DESC LIMIT 1) END) ORDER BY l.fhir_type, l.local_key), '[]'::jsonb)
                  FROM public.satusehat_links l WHERE l.tenant_id = c.tenant_id AND l.visit_id = c.visit_id AND l.environment = v_env))
      ORDER BY c.signed_at DESC), '[]'::jsonb)
      FROM (SELECT * FROM public.satusehat_visit_context c0 WHERE c0.tenant_id = a.tenant_id AND c0.branch_id = p_branch AND c0.doctor_staff_id = a.staff_id
             ORDER BY c0.signed_at DESC LIMIT 50) c));
  END IF;
  -- owner, manager, facility head, records officer, Admin Pusat with the duty Admin IT: the exceptions (codes and FHIR paths only; the body is clinical)
  -- the patient (the way to the record) only for the facility head, the one clinical role here (UX-23 "Rejected item → record")
  v_out := v_out || jsonb_build_object('exceptions', (SELECT coalesce(jsonb_agg(jsonb_build_object('visit_id', l.visit_id, 'type', l.fhir_type,
      'status', l.status, 'reason', l.status_reason, 'attempt_id', t.id, 'error_code', t.error_code, 'error_path', t.error_path, 'at', l.updated_at,
      'visit_at', c.signed_at, 'patient_id', CASE WHEN a.role = 'facility_head' THEN c.patient_id END, 'patient_name', CASE WHEN a.role = 'facility_head' THEN p.full_name END)
      ORDER BY l.updated_at DESC), '[]'::jsonb)
    FROM (SELECT * FROM public.satusehat_links l0 WHERE l0.tenant_id = a.tenant_id AND l0.branch_id = p_branch AND l0.environment = v_env
           AND l0.status IN ('failed','exception','withdrawal_pending','held') ORDER BY l0.updated_at DESC LIMIT 100) l
    LEFT JOIN LATERAL (SELECT t0.id, t0.error_code, t0.error_path FROM public.satusehat_attempts t0 WHERE t0.tenant_id = l.tenant_id AND t0.link_id = l.id
                        ORDER BY t0.started_at DESC, t0.id DESC LIMIT 1) t ON true
    LEFT JOIN public.satusehat_visit_context c ON c.tenant_id = l.tenant_id AND c.visit_id = l.visit_id
    LEFT JOIN public.patients p ON p.tenant_id = c.tenant_id AND p.id = c.patient_id),
    'held_items', (SELECT coalesce(jsonb_agg(jsonb_build_object('visit_id', x.visit_id, 'reason', x.hold_reason, 'since', x.created_at,
        'visit_at', c.signed_at, 'patient_id', CASE WHEN a.role = 'facility_head' THEN c.patient_id END, 'patient_name', CASE WHEN a.role = 'facility_head' THEN p.full_name END)
        ORDER BY x.created_at DESC), '[]'::jsonb)
      FROM (SELECT * FROM public.satusehat_outbox x0 WHERE x0.tenant_id = a.tenant_id AND x0.branch_id = p_branch AND x0.state = 'held'
             ORDER BY x0.created_at DESC LIMIT 100) x
      LEFT JOIN public.satusehat_visit_context c ON c.tenant_id = x.tenant_id AND c.visit_id = x.visit_id
      LEFT JOIN public.patients p ON p.tenant_id = c.tenant_id AND p.id = c.patient_id));
  IF a.role = 'admin_pusat' THEN
    RETURN v_out; -- the duty Admin IT: what was refused or held, by code; no patient, no command
  END IF;
  v_out := v_out || jsonb_build_object(
      'identity_queue', (SELECT coalesce(jsonb_agg(jsonb_build_object('patient_id', p.id, 'mrn', p.mrn, 'name', p.full_name, 'reason', i.reason,
          'state', i.state) ORDER BY p.mrn), '[]'::jsonb)
        FROM public.satusehat_patient_identity i JOIN public.patients p ON p.tenant_id = i.tenant_id AND p.id = i.patient_id
       WHERE i.tenant_id = a.tenant_id AND i.is_current AND i.state IN ('review','unresolvable')
         AND EXISTS (SELECT 1 FROM public.satusehat_visit_context c WHERE c.tenant_id = i.tenant_id AND c.branch_id = p_branch
                       AND c.patient_id = ANY (public.patient_cluster(i.tenant_id, i.patient_id)))));
  IF a.role IN ('facility_head','records_officer') THEN
    v_out := v_out || jsonb_build_object(
      'no_room', (SELECT coalesce(jsonb_agg(jsonb_build_object('visit_id', c.visit_id, 'signed_at', c.signed_at,
          -- the room of the visit itself, proposed and never stored by itself: where she was treated, else set for the visit, else booked (AU-clinical-11)
          'room_id', (SELECT q.id FROM (
              SELECT r.id, 1 AS o, x.started_at AS at FROM public.treatment_executions x JOIN public.rooms r ON r.tenant_id = x.tenant_id AND r.branch_id = c.branch_id AND r.id = x.room_id AND r.is_active
               WHERE x.tenant_id = c.tenant_id AND x.visit_id = c.visit_id
              UNION ALL
              SELECT r.id, 2, NULL FROM public.visit_room_now(c.tenant_id, c.visit_id) w JOIN public.rooms r ON r.tenant_id = c.tenant_id AND r.branch_id = c.branch_id AND r.id = w.room_id AND r.is_active
              UNION ALL
              SELECT r.id, 3, NULL FROM public.visits v JOIN public.resource_reservations rr ON rr.tenant_id = v.tenant_id AND rr.appointment_id = v.appointment_id AND rr.kind = 'room' AND rr.active
                JOIN public.rooms r ON r.tenant_id = rr.tenant_id AND r.branch_id = c.branch_id AND r.id = rr.resource_id AND r.is_active
               WHERE v.tenant_id = c.tenant_id AND v.id = c.visit_id
              ) q ORDER BY q.o, q.at, q.id LIMIT 1),
          'patient_id', CASE WHEN a.role = 'facility_head' THEN c.patient_id END, 'patient_name', CASE WHEN a.role = 'facility_head' THEN p.full_name END)
          ORDER BY c.signed_at DESC), '[]'::jsonb)
        FROM public.satusehat_visit_context c LEFT JOIN public.patients p ON p.tenant_id = c.tenant_id AND p.id = c.patient_id WHERE c.tenant_id = a.tenant_id AND c.branch_id = p_branch AND c.room_id IS NULL),
      'rooms', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY r.name), '[]'::jsonb)
        FROM public.rooms r WHERE r.tenant_id = a.tenant_id AND r.branch_id = p_branch AND r.is_active));
  END IF;
  IF a.role IN ('owner','facility_head') THEN
    v_out := v_out || jsonb_build_object(
      'practitioners', (SELECT coalesce(jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name,
          'ihs', (SELECT l.ihs_practitioner_id FROM public.satusehat_practitioner_links l WHERE l.tenant_id = s.tenant_id AND l.staff_id = s.id AND l.ended_at IS NULL))
          ORDER BY s.display_name, s.id), '[]'::jsonb)
        FROM public.staff s WHERE s.tenant_id = a.tenant_id AND EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id
               AND sb.branch_id = p_branch AND sb.role IN ('doctor','nurse','therapist','pharmacist','facility_head'))));
  END IF;
  IF a.role IN ('owner','manager','facility_head') THEN
    v_out := v_out || jsonb_build_object(
      'services', (SELECT coalesce(jsonb_agg(jsonb_build_object('item_id', i.id, 'code', i.code,
          'name', (SELECT v.name FROM public.catalog_versions v WHERE v.tenant_id = i.tenant_id AND v.item_id = i.id ORDER BY v.version DESC LIMIT 1),
          'map', (SELECT jsonb_build_object('code', m.code, 'display', m.display, 'validated', m.validated) FROM public.satusehat_code_maps m
                   WHERE m.tenant_id = i.tenant_id AND m.item_id = i.id AND m.kind = 'icd9cm' AND m.effective_to IS NULL))
          ORDER BY i.code), '[]'::jsonb)
        FROM public.catalog_items i WHERE i.tenant_id = a.tenant_id AND i.kind = 'service'));
  END IF;
  RETURN v_out;
END
$$;
