-- PF-6 (PR-30, K21, DEC-105): the names behind "Pasien aktif yang tidak datang lagi", the follow-up for the people somebody ticks, and who keeps patients.
--   * report_lost_patients: exactly the patients K21 counts (a visit in the twelve months before the day, none in the dormant days of SET-22, at the branch of the last
--     visit). Owner, manager (own branch) and Central CS; the money a patient spent only for owner and manager. No clinical text: the names of treatments only.
--   * patient_contact_state: 'stopped' (wrote BERHENTI after the last consent), 'no_promo' (no valid consent to promotion) or 'ok'. The one place FF-6 extends.
--   * lost_followups_create: a "Belum kembali" task per ticked patient. Left out, with the reason: who already has an open task, has an appointment or is here, is not lost
--     any more, may not be called for this (BERHENTI, or no consent to promotion: CS would not even see the number), or was called in the last 30 days. Default queue CS (DEC-105); on request the BC who accompanies the patient. The step of the nightly
--     scan is used first, so the scan and a person never make the same task twice.
--   * report_patient_return: for each performer, BC or first treatment, how many patients came back within 30, 60 and 90 days, and to whom. Only patients whose 90 days
--     are over are counted. No basis for pay.
-- Expand only: one check wider (the BC queue for this rule, from 0528), four new functions. Rollback: drop them, restore the check while no such row exists.
-- Patient names to CS and tasks in bulk: REVIEW_REQUIRED.
ALTER TABLE public.followups DROP CONSTRAINT followups_check;--> statement-breakpoint
ALTER TABLE public.followups ADD CONSTRAINT followups_check CHECK (((state = ANY (ARRAY['open'::text, 'done'::text, 'dismissed'::text])) AND ((((((((((((rule_code = 'control_due'::text) AND (source_kind = 'consultation_control'::text) AND (role_queue = 'bc'::text)) OR ((rule_code = 'package_stage'::text) AND (source_kind = 'package'::text) AND (role_queue = 'bc'::text))) OR ((rule_code = 'package_expiry'::text) AND (source_kind = 'package'::text) AND (role_queue = 'bc'::text))) OR ((rule_code = 'instalment_locked'::text) AND (source_kind = 'instalment_row'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'receivable'::text) AND (source_kind = 'receivable'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'plan_unselected'::text) AND (source_kind = 'care_plan'::text) AND (role_queue = 'bc'::text))) OR ((rule_code = 'no_show'::text) AND (source_kind = 'appointment'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'dormant'::text) AND (source_kind = 'patient'::text) AND (role_queue = ANY (ARRAY['cs'::text, 'bc'::text])))) OR ((rule_code = 'reschedule_request'::text) AND (source_kind = 'appointment'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'survey_low'::text) AND (source_kind = 'survey'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'recall'::text) AND (source_kind = 'treatment_execution'::text) AND (role_queue = 'bc'::text)) OR ((rule_code = 'product_refill'::text) AND (source_kind = 'dispensing'::text) AND (role_queue = 'bc'::text)) OR ((rule_code = 'product_refill'::text) AND (source_kind = 'dispensing'::text) AND (role_queue = 'cs'::text)) OR ((rule_code = 'referral_thanks'::text) AND (source_kind = 'patient_referral'::text) AND (role_queue = 'cs'::text)) OR ((rule_code = 'member_end'::text) AND (source_kind = 'patient_member'::text) AND (role_queue = 'cs'::text))) AND (step ~ '^[a-z0-9_]{1,40}$'::text) AND ((snooze_count >= 0) AND (snooze_count <= 50)) AND (due_on >= original_due_on) AND ((assignee_staff_id IS NULL) = (assigned_at IS NULL)) AND ((state = 'open'::text) = (closed_at IS NULL)) AND ((state = 'open'::text) = (outcome IS NULL)) AND ((closed_by IS NULL) = (closed_as IS NULL)) AND ((outcome_note IS NULL) OR ((length(btrim(outcome_note)) >= 3) AND (length(btrim(outcome_note)) <= 500))) AND ((state <> 'done'::text) OR ((outcome = ANY (ARRAY['dihubungi'::text, 'jadwal_dibuat'::text, 'sudah_bayar'::text, 'tidak_tertarik'::text, 'tidak_merespons'::text, 'lainnya'::text])) AND (closed_by IS NOT NULL) AND ((outcome <> 'lainnya'::text) OR (outcome_note IS NOT NULL)))) AND ((state <> 'dismissed'::text) OR ((outcome = 'diganti'::text) AND (closed_by IS NULL)) OR ((outcome = 'dilewati'::text) AND (closed_by IS NOT NULL) AND (outcome_note IS NOT NULL)))));--> statement-breakpoint
CREATE FUNCTION public.patient_contact_state(p_tenant uuid, p_patient uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN public.promo_allowed(p_tenant, p_patient) THEN 'ok'
              WHEN EXISTS (SELECT 1 FROM public.conversations c WHERE c.tenant_id = p_tenant AND c.stop_requested_at IS NOT NULL
                             AND (c.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient))) OR public.promo_number_recorded(p_tenant, public.patient_canonical(p_tenant, p_patient), c.contact_wa_id))) THEN 'stopped'
              ELSE 'no_promo' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_contact_state(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- Who K21 counts as lost on a day: the canonical patient, the branch and day of the last visit, and that visit.
CREATE FUNCTION public.lost_patient_rows(p_tenant uuid, p_as_of date, p_branch uuid, OUT patient_id uuid, OUT branch_id uuid, OUT day date, OUT visit_id uuid, OUT lost boolean) RETURNS SETOF record
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH d AS (SELECT coalesce((public.setting_value_at('SET-22', NULL, ((p_as_of + 1)::timestamp AT TIME ZONE coalesce((SELECT b.timezone FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = p_branch),
                      (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = p_tenant ORDER BY b.created_at, b.id LIMIT 1), 'Asia/Jakarta')) - interval '1 microsecond') ->> 'tidak_datang')::integer, 90) AS days),
  v AS (SELECT public.patient_canonical(p_tenant, x.patient_id) AS cp, x.branch_id, public.tax_local_date(p_tenant, x.checked_in_at, x.branch_id) AS day, x.id, x.checked_in_at FROM public.visits x WHERE x.tenant_id = p_tenant),
  w AS (SELECT DISTINCT ON (v.cp) v.cp, v.branch_id, v.day, v.id FROM v WHERE v.day > (p_as_of - interval '12 months')::date AND v.day <= p_as_of ORDER BY v.cp, v.day DESC, v.branch_id DESC, v.checked_in_at DESC)
  SELECT w.cp, w.branch_id, w.day, w.id, w.day <= p_as_of - d.days FROM w, d WHERE p_branch IS NULL OR w.branch_id = p_branch
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.lost_patient_rows(uuid, date, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.report_lost_patients(p_as_of date, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','manager','central_cs'], p_branch);
  t uuid := a.tenant_id;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF p_as_of IS NULL OR p_as_of > (v_now AT TIME ZONE 'Asia/Jayapura')::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: as_of' USING ERRCODE = '22023';
  END IF;
  RETURN (
    WITH r AS MATERIALIZED (SELECT * FROM public.lost_patient_rows(t, p_as_of, a.branch_id)),
    l AS (SELECT r.*, public.patient_cluster(t, r.patient_id) AS ids FROM r WHERE r.lost),
    s AS (SELECT f.patient_id, sum(CASE WHEN f.kind = 'invoice' THEN f.amount ELSE -f.amount END)::bigint AS spent FROM public.report_sale_facts(t) f WHERE a.role <> 'central_cs' AND f.patient_id IS NOT NULL AND f.day <= p_as_of GROUP BY 1)
    SELECT jsonb_build_object('as_of', p_as_of, 'branch_id', a.branch_id, 'role', a.role, 'active', (SELECT count(*) FROM r), 'lost', (SELECT count(*) FROM l),
      'dormant_days', (SELECT coalesce((public.setting_value_at('SET-22', NULL, v_now) ->> 'tidak_datang')::integer, 90)),
      'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('patient_id', l.patient_id, 'name', p.full_name, 'mrn', p.mrn, 'last_on', l.day, 'branch', b.name, 'spent', s.spent, 'spent_known', a.role <> 'central_cs',
          'treatment', e.names, 'performer', coalesce(e.performer, (SELECT st.display_name FROM public.examinations x JOIN public.staff st ON st.tenant_id = t AND st.id = x.author_id WHERE x.tenant_id = t AND x.visit_id = l.visit_id ORDER BY x.created_at DESC LIMIT 1)),
          'sessions', (SELECT count(*) FROM public.packages k JOIN public.package_sessions z ON z.tenant_id = t AND z.package_id = k.id AND z.state = 'available' WHERE k.tenant_id = t AND k.patient_id = ANY (l.ids) AND k.state = 'active' AND public.package_ends_at(k) > v_now),
          'next_on', (SELECT min(ap.starts_at) FROM public.appointments ap WHERE ap.tenant_id = t AND ap.patient_id = ANY (l.ids) AND public.appointment_live(ap)),
          'here_since', (SELECT max(v.checked_in_at) FROM public.visits v WHERE v.tenant_id = t AND v.patient_id = ANY (l.ids) AND public.tax_local_date(t, v.checked_in_at, v.branch_id) > p_as_of),
          'task', (SELECT jsonb_build_object('id', f.id, 'due_on', f.due_on, 'who', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = t AND st.id = f.assignee_staff_id), 'queue', f.role_queue)
                     FROM public.followups f WHERE f.tenant_id = t AND f.patient_id = ANY (l.ids) AND f.state = 'open' ORDER BY f.due_on, f.id LIMIT 1),
          'called', (SELECT jsonb_build_object('on', f.closed_at, 'outcome', f.outcome) FROM public.followups f WHERE f.tenant_id = t AND f.patient_id = ANY (l.ids) AND f.rule_code = 'dormant' AND f.state = 'done' ORDER BY f.closed_at DESC LIMIT 1),
          'contact', public.patient_contact_state(t, l.patient_id),
          'bc', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = t AND st.id = public.followup_guiding_bc(t, l.patient_id, NULL, NULL, l.branch_id, v_now)))
          ORDER BY l.day DESC, l.patient_id)
        FROM l JOIN public.patients p ON p.tenant_id = t AND p.id = l.patient_id JOIN public.branches b ON b.tenant_id = t AND b.id = l.branch_id LEFT JOIN s ON s.patient_id = l.patient_id
        LEFT JOIN LATERAL (SELECT string_agg(DISTINCT cv.name, ', ') AS names, max(st.display_name) AS performer FROM public.treatment_executions x JOIN public.plan_items pi ON pi.tenant_id = t AND pi.id = x.plan_item_id
                             JOIN public.catalog_versions cv ON cv.tenant_id = t AND cv.id = pi.catalog_version_id JOIN public.staff st ON st.tenant_id = t AND st.id = public.treatment_performer_of(t, x.id)
                            WHERE x.tenant_id = t AND x.visit_id = l.visit_id AND x.state = 'finished' AND x.counted) e ON true), '[]'::jsonb)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.report_lost_patients(date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.report_lost_patients(date, uuid) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.lost_followups_create(p_patients uuid[], p_to_bc boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  v_now timestamptz := clock_timestamp();
  v_branch uuid := a.branch_id;
  l record;
  v_id uuid;
  v_ids uuid[];
  v_bc uuid;
  v_step text;
  v_why text;
  v_made integer := 0;
  v_bcs integer := 0;
  v_left jsonb := '[]'::jsonb;
BEGIN
  IF a.role NOT IN ('owner','manager','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not make these follow-ups' USING ERRCODE = '42501';
  END IF;
  IF coalesce(cardinality(p_patients), 0) NOT BETWEEN 1 AND 200 OR p_to_bc IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patients' USING ERRCODE = '22023';
  END IF;
  FOR v_id IN SELECT DISTINCT public.patient_canonical(a.tenant_id, x) FROM unnest(p_patients) x ORDER BY 1 LOOP
    SELECT r.* INTO l FROM (SELECT v.id AS visit_id, v.branch_id, v.checked_in_at FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.patient_id = ANY (public.patient_cluster(a.tenant_id, v_id)) ORDER BY v.checked_in_at DESC, v.id DESC LIMIT 1) r;
    -- another clinic's or another branch's patient is the same "not found"
    IF l.visit_id IS NULL OR a.role = 'manager' AND l.branch_id IS DISTINCT FROM v_branch THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
    END IF;
    v_ids := public.patient_cluster(a.tenant_id, v_id);
    v_why := CASE
      WHEN EXISTS (SELECT 1 FROM public.followups f WHERE f.tenant_id = a.tenant_id AND f.patient_id = ANY (v_ids) AND f.state = 'open') THEN 'has_task'
      WHEN EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (v_ids) AND public.appointment_live(ap)) THEN 'has_appointment'
      WHEN NOT EXISTS (SELECT 1 FROM public.lost_patient_rows(a.tenant_id, public.followup_branch_today(a.tenant_id, l.branch_id, v_now), NULL) r WHERE r.patient_id = v_id AND r.lost) THEN 'came_back'
      WHEN public.patient_contact_state(a.tenant_id, v_id) <> 'ok' THEN public.patient_contact_state(a.tenant_id, v_id)
      WHEN EXISTS (SELECT 1 FROM public.followups f WHERE f.tenant_id = a.tenant_id AND f.patient_id = ANY (v_ids) AND f.rule_code = 'dormant' AND f.state = 'done' AND f.closed_at > v_now - interval '30 days') THEN 'just_called' END;
    IF v_why IS NOT NULL THEN
      v_left := v_left || jsonb_build_object('name', (SELECT p.full_name FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = v_id), 'why', v_why);
      CONTINUE;
    END IF;
    v_bc := CASE WHEN p_to_bc THEN public.followup_guiding_bc(a.tenant_id, v_id, NULL, NULL, l.branch_id, v_now) END;
    v_step := 'visit_' || replace(l.visit_id::text, '-', '');
    IF EXISTS (SELECT 1 FROM public.followups f WHERE f.tenant_id = a.tenant_id AND f.rule_code = 'dormant' AND f.source_id = v_id AND f.step = v_step) THEN
      v_step := 'again_' || (SELECT count(*) + 1 FROM public.followups f WHERE f.tenant_id = a.tenant_id AND f.rule_code = 'dormant' AND f.source_id = v_id);
    END IF;
    v_made := v_made + public.followup_create(a.tenant_id, l.branch_id, v_id, 'dormant', 'patient', v_id, v_step, CASE WHEN v_bc IS NULL THEN 'cs' ELSE 'bc' END, v_bc, public.followup_branch_today(a.tenant_id, l.branch_id, v_now), v_now);
    v_bcs := v_bcs + (v_bc IS NOT NULL)::integer;
  END LOOP;
  PERFORM public.audit_append('settings_change', 'followup', a.staff_id, 'success', 'lost_followups_created');
  RETURN jsonb_build_object('made', v_made, 'to_bc', v_bcs, 'left', v_left);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.lost_followups_create(uuid[], boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.lost_followups_create(uuid[], boolean) TO clinic_app;--> statement-breakpoint

-- The patients of 180 days whose 90 days to come back are over on p_to. One patient counts once per person (or first treatment), from the first visit there in these days.
CREATE FUNCTION public.report_patient_return(p_to date, p_branch uuid, p_by text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','manager'], p_branch);
  t uuid := a.tenant_id;
BEGIN
  IF p_to IS NULL OR p_to > (clock_timestamp() AT TIME ZONE 'Asia/Jayapura')::date OR coalesce(p_by, '') NOT IN ('performer','bc','service') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: return' USING ERRCODE = '22023';
  END IF;
  RETURN (
    WITH v AS MATERIALIZED (SELECT x.id, public.patient_canonical(t, x.patient_id) AS cp, x.branch_id, x.checked_in_at, public.tax_local_date(t, x.checked_in_at, x.branch_id) AS day, coalesce(x.closed_at, x.checked_in_at + interval '12 hours') AS over_at FROM public.visits x WHERE x.tenant_id = t AND x.checked_in_at >= (p_to - 272)::timestamp AT TIME ZONE 'UTC'),
    e AS MATERIALIZED (SELECT x.visit_id, public.treatment_performer_of(t, x.id) AS performer, cv.item_id FROM public.treatment_executions x JOIN v ON v.id = x.visit_id JOIN public.plan_items pi ON pi.tenant_id = t AND pi.id = x.plan_item_id
             JOIN public.catalog_versions cv ON cv.tenant_id = t AND cv.id = pi.catalog_version_id WHERE x.tenant_id = t AND x.state = 'finished' AND x.counted),
    k AS MATERIALIZED (
      SELECT DISTINCT e.visit_id, e.performer AS key FROM e WHERE p_by = 'performer'
      UNION SELECT x.visit_id, x.author_id FROM public.examinations x JOIN v ON v.id = x.visit_id WHERE p_by = 'performer' AND x.tenant_id = t AND x.state = 'signed'
      UNION SELECT v.id, public.commission_guiding_at(t, v.cp, v.over_at) FROM v WHERE p_by = 'bc' AND EXISTS (SELECT 1 FROM e WHERE e.visit_id = v.id)
      UNION SELECT DISTINCT e.visit_id, e.item_id FROM e WHERE p_by = 'service'),
    c AS (SELECT DISTINCT ON (k.key, v.cp) k.key, v.cp, v.day, v.branch_id FROM k JOIN v ON v.id = k.visit_id
           WHERE k.key IS NOT NULL AND v.day BETWEEN p_to - 269 AND p_to - 90 AND (a.branch_id IS NULL OR v.branch_id = a.branch_id)
             AND (p_by <> 'service' OR NOT EXISTS (SELECT 1 FROM public.treatment_executions o JOIN public.visits ov ON ov.tenant_id = t AND ov.id = o.visit_id
                                                    WHERE o.tenant_id = t AND o.counted AND o.state = 'finished' AND ov.patient_id = ANY (public.patient_cluster(t, v.cp)) AND ov.checked_in_at < v.checked_in_at))
           ORDER BY k.key, v.cp, v.day, v.checked_in_at),
    n AS (SELECT c.key, c.cp, x.id, x.day - c.day AS days FROM c LEFT JOIN LATERAL (SELECT v.id, v.day FROM v WHERE v.cp = c.cp AND v.day > c.day AND v.day <= c.day + 90 ORDER BY v.checked_in_at LIMIT 1) x ON true),
    g AS (SELECT n.key, count(*) AS seen, count(*) FILTER (WHERE n.days <= 30) AS d30, count(*) FILTER (WHERE n.days <= 60) AS d60, count(n.days) AS d90,
                 count(*) FILTER (WHERE n.id IS NOT NULL AND EXISTS (SELECT 1 FROM k WHERE k.visit_id = n.id AND k.key = n.key)) AS same FROM n GROUP BY 1)
    SELECT jsonb_build_object('from', p_to - 269, 'to', p_to - 90, 'rows', coalesce(jsonb_agg(jsonb_build_object('key', g.key, 'seen', g.seen, 'd30', g.d30, 'd60', g.d60, 'd90', g.d90, 'same', g.same,
        'name', CASE WHEN p_by = 'service' THEN (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = t AND cv.item_id = g.key AND cv.state IN ('active','superseded') ORDER BY cv.version DESC LIMIT 1) ELSE (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = t AND st.id = g.key) END)
        ORDER BY g.seen DESC, g.key), '[]'::jsonb)) FROM g);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.report_patient_return(date, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.report_patient_return(date, uuid, text) TO clinic_app;
