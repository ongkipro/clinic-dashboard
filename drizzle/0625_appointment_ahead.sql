-- 0625_appointment_ahead: r-check-day
-- An appointment ahead is one the patient has still to come to. appointment_live also says yes to one she came to, on whatever day, and to a booking of the past nobody marked.
-- 1. followup_scan_tenant (a patient who stays away, the next stage of a plan), automation_scan_tenant ("belum_jadwal"), report_lost_patients and lost_followups_create asked it
--    without a time: whoever had ever come by appointment was passed over for good, no task, no message, and "Sudah ada janji" in Pasien yang Hilang. Now: not come yet, and not over.
-- 2. control_request_list, left_doctor_plans, patient_plans, patient_routine, report_package_people showed the appointment of a patient who came early as her next one, until its hour.
-- Nothing else in the nine bodies differs from the migration named at each. Same signatures, same rights, nothing stored. Rollback: those bodies.
-- body of 0615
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
                  AND coalesce((SELECT sum(si.quantity) FROM public.selection_items si WHERE si.tenant_id = pi.tenant_id AND si.plan_item_id = pi.id AND NOT public.selection_item_withdrawn(si.tenant_id, si.id)), 0) < pi.qty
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
                                 AND ap.state <> 'arrived' AND ap.ends_at > v_now AND public.appointment_live(ap)) LOOP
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
                                 AND ap.state <> 'arrived' AND ap.ends_at > v_now AND public.appointment_live(ap)) LOOP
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
                    AND NOT EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = pt.tenant_id AND ap.patient_id = ANY (k.ids) AND ap.state <> 'arrived' AND ap.ends_at > v_now AND public.appointment_live(ap))
                    AND NOT EXISTS (SELECT 1 FROM public.followups f WHERE f.tenant_id = pt.tenant_id AND f.rule_code = 'dormant' AND f.source_id = pt.id AND f.step = 'old_system')) y
                WHERE y.last_on IS NOT NULL AND y.today > y.last_on + v_k) z WHERE z.n <= 20 LOOP
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'dormant', 'patient', c.patient_id, 'old_system', 'cs', NULL, c.today, v_now);
    END LOOP;
  END LOOP;
  RETURN v_n;
END
$function$;--> statement-breakpoint
-- body of 0246
CREATE OR REPLACE FUNCTION public.automation_scan_tenant(p_tenant uuid, p_now timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  t record;
  c record;
  v_set jsonb;
  v_cap integer;
  v_k integer;
  v_tz text;
  v_today date;
  v_care uuid;
  v_remind uuid;
  v_promo uuid;
  v_birthday uuid;
  v_survey uuid;
  v_control uuid;
  v_plan uuid;
  v_review uuid;
  v_open boolean;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'automation_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR t IN SELECT tr.id AS tenant_id FROM public.tenants_registry tr WHERE tr.id = p_tenant AND tr.lifecycle_state IN ('onboarding','live','suspended') ORDER BY tr.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || t.tenant_id::text, 0));
    v_set := public.followup_setting(t.tenant_id, 'SET-19', v_now);
    v_cap := (v_set ->> 'batas_harian')::integer;
    v_care := public.automation_template(t.tenant_id, 'tindak_lanjut_perawatan', 'utility');
    v_remind := public.automation_template(t.tenant_id, 'pengingat_janji', 'utility');
    v_promo := public.automation_template(t.tenant_id, 'isi_ulang_produk', 'marketing');
    v_birthday := public.automation_template(t.tenant_id, 'sapaan_ulang_tahun', 'marketing');
    -- P27 (rule 188): care and promo each have their own template, so one text never serves both
    v_survey := public.automation_template(t.tenant_id, 'survei_kunjungan', 'utility');
    v_control := public.automation_template(t.tenant_id, 'kontrol_dokter', 'utility');
    v_plan := public.automation_template(t.tenant_id, 'rencana_perawatan', 'marketing');
    v_review := public.automation_template(t.tenant_id, 'ajakan_ulasan', 'marketing');
    -- while the legal gate is closed no promo scenario writes a row, so nothing is used up and nothing waits
    v_open := public.campaign_gate_open(t.tenant_id);

    -- pengingat: H-k before a booked / confirmed appointment (H-1 and same day are T-095's) → ('care_reminder', 'appointment')
    v_k := (v_set ->> 'pengingat')::integer;
    IF v_k IS NOT NULL THEN
      FOR c IN SELECT ap.id, ap.branch_id, ap.patient_id, ap.starts_at, b.timezone FROM public.appointments ap
                 JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
                WHERE ap.tenant_id = t.tenant_id AND ap.state IN ('booked','confirmed') AND ap.starts_at > v_now
                  AND (ap.starts_at AT TIME ZONE b.timezone)::date = (v_now AT TIME ZONE b.timezone)::date + v_k LOOP
        CONTINUE WHEN (v_now AT TIME ZONE c.timezone)::time < time '07:00' OR (v_now AT TIME ZONE c.timezone)::time >= time '21:00';
        v_today := (v_now AT TIME ZONE c.timezone)::date;
        PERFORM public.automation_occur(t.tenant_id, c.branch_id, 'pengingat', 'appointment', c.id, c.patient_id, v_k, v_today, v_cap,
                                        (c.starts_at AT TIME ZONE c.timezone)::date, c.timezone, 'care_reminder', 'appointment', c.id, v_remind, v_now);
        v_n := v_n + 1;
      END LOOP;
    END IF;

    -- after the visit. Care ('care_reminder', 'followup'): aftercare (needs a counted execution), kepuasan (stops after a refusal), belum_jadwal
    -- (only a check-up the doctor asked for that has no appointment yet, on the cluster's latest visit). Promo ('promo', 'patient'): rencana (an
    -- unselected, unbilled, non-removed plan item from the visit's examinations) and ulasan (rule 189: the same link for everyone of 18 or older with
    -- promo consent, 3 days after the visit, once in 12 months, never by score; on only when the clinic has the approved template)
    FOR c IN SELECT v.id, v.branch_id, v.patient_id, b.timezone, (v.closed_at AT TIME ZONE b.timezone)::date AS closed_day,
                    k.scenario, k.days::integer AS k
               FROM public.visits v
               JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
               CROSS JOIN LATERAL (VALUES ('aftercare', v_set ->> 'aftercare'), ('kepuasan', v_set ->> 'kepuasan'), ('belum_jadwal', v_set ->> 'belum_jadwal'),
                                          ('rencana', CASE WHEN v_open THEN v_set ->> 'rencana' END), ('ulasan', CASE WHEN v_open AND v_review IS NOT NULL THEN '3' END)) k(scenario, days)
              WHERE v.tenant_id = t.tenant_id AND v.closed_at IS NOT NULL AND k.days IS NOT NULL AND k.days <> 'false'
                AND (v.closed_at AT TIME ZONE b.timezone)::date + k.days::integer = (v_now AT TIME ZONE b.timezone)::date LOOP
      CONTINUE WHEN (v_now AT TIME ZONE c.timezone)::time < time '07:00' OR (v_now AT TIME ZONE c.timezone)::time >= time '21:00';
      CONTINUE WHEN c.scenario = 'aftercare' AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e
                     WHERE e.tenant_id = t.tenant_id AND e.visit_id = c.id AND e.counted);
      CONTINUE WHEN c.scenario = 'kepuasan' AND public.promo_stopped(t.tenant_id, c.patient_id);
      CONTINUE WHEN c.scenario = 'ulasan' AND (NOT public.promo_allowed(t.tenant_id, c.patient_id)
        OR EXISTS (SELECT 1 FROM public.automation_occurrences x WHERE x.tenant_id = t.tenant_id AND x.scenario = 'ulasan' AND x.state = 'queued'
                      AND x.created_at > v_now - interval '12 months'
                      AND x.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, c.patient_id)))));
      CONTINUE WHEN c.scenario = 'rencana' AND NOT EXISTS (
        SELECT 1 FROM public.examinations e
          JOIN public.care_plans cp ON cp.tenant_id = e.tenant_id AND cp.state = 'active'
          JOIN public.plan_items pi ON pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.removed_at IS NULL
                                    AND (cp.created_exam_id = e.id OR pi.examination_id = e.id)
         WHERE e.tenant_id = t.tenant_id AND e.visit_id = c.id
           AND coalesce((SELECT sum(si.quantity) FROM public.selection_items si WHERE si.tenant_id = pi.tenant_id AND si.plan_item_id = pi.id), 0) < pi.qty
           AND NOT EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id AND i.state = 'issued'
                            WHERE il.tenant_id = pi.tenant_id AND il.plan_item_id = pi.id));
      CONTINUE WHEN c.scenario = 'belum_jadwal' AND (
        EXISTS (SELECT 1 FROM public.visits v2 WHERE v2.tenant_id = t.tenant_id AND v2.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, c.patient_id)))
                 AND (v2.closed_at IS NULL OR v2.checked_in_at > (SELECT v3.checked_in_at FROM public.visits v3 WHERE v3.tenant_id = t.tenant_id AND v3.id = c.id)))
        OR EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = t.tenant_id AND ap.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, c.patient_id)))
                    AND ap.state <> 'arrived' AND ap.ends_at > v_now AND public.appointment_live(ap))
        OR NOT (EXISTS (SELECT 1 FROM public.consultation_controls cc WHERE cc.tenant_id = t.tenant_id AND cc.state = 'scheduled' AND cc.valid_until >= (v_now AT TIME ZONE c.timezone)::date
                           AND cc.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, c.patient_id))))
             OR EXISTS (SELECT 1 FROM public.control_visit_requests cr JOIN public.visits rv ON rv.tenant_id = cr.tenant_id AND rv.id = cr.visit_id
                         WHERE cr.tenant_id = t.tenant_id AND cr.closed_at IS NULL
                           AND rv.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, c.patient_id))))));
      v_today := (v_now AT TIME ZONE c.timezone)::date;
      IF c.scenario IN ('rencana','ulasan') THEN
        PERFORM public.automation_occur(t.tenant_id, c.branch_id, c.scenario, 'visit', c.id, c.patient_id, c.k, v_today, v_cap, NULL, c.timezone,
                                        'promo', 'patient', public.patient_canonical(t.tenant_id, c.patient_id), CASE c.scenario WHEN 'rencana' THEN v_plan ELSE v_review END, v_now);
      ELSE
        PERFORM public.automation_occur(t.tenant_id, c.branch_id, c.scenario, 'visit', c.id, c.patient_id, c.k, v_today, v_cap, NULL, c.timezone,
                                        'care_reminder', 'followup', c.id, CASE c.scenario WHEN 'kepuasan' THEN v_survey WHEN 'belum_jadwal' THEN v_control ELSE v_care END, v_now);
      END IF;
      v_n := v_n + 1;
    END LOOP;

    -- isi_ulang (rule 147): H-k before a handed cosmetic runs out: the days of supply in force on the day of handover, for each unit. Never a
    -- prescription item, a medicine or a device, and nothing without days of supply. Not a returned line -> ('promo', 'patient')
    v_k := (v_set ->> 'isi_ulang')::integer;
    IF v_open AND v_k IS NOT NULL THEN
      FOR c IN SELECT d.id, d.branch_id, d.patient_id, b.timezone, d.stock_item_id, d.handed_at, (d.handed_at AT TIME ZONE b.timezone)::date AS handed_day,
                      least(floor(r.days * d.quantity), 3650)::integer AS supply
                 FROM public.dispensings d
                 JOIN public.branches b ON b.tenant_id = d.tenant_id AND b.id = d.branch_id
                 JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
                 CROSS JOIN LATERAL (SELECT x.days FROM public.stock_refill_days x WHERE x.tenant_id = d.tenant_id AND x.item_id = d.stock_item_id AND x.at <= d.handed_at
                                      ORDER BY x.at DESC, x.id DESC LIMIT 1) r
                WHERE d.tenant_id = t.tenant_id AND d.state = 'handed' AND d.prescription_item_id IS NULL AND d.patient_id IS NOT NULL AND r.days IS NOT NULL
                  AND public.stock_item_refillable(si)
                  AND NOT EXISTS (SELECT 1 FROM public.refunds r2 WHERE r2.tenant_id = d.tenant_id AND r2.state = 'paid' AND r2.returned_quantity IS NOT NULL
                                   AND r2.invoice_line_id = d.invoice_line_id) LOOP
        v_today := (v_now AT TIME ZONE c.timezone)::date;
        -- a supply shorter than the notice: halfway through it, never on the day of the sale
        CONTINUE WHEN v_today <> c.handed_day + greatest(c.supply - v_k, (c.supply + 1) / 2, 1);
        -- bought again since (and kept): the later purchase has its own reminder; and never a second one for this purchase when SET-19 changes
        CONTINUE WHEN EXISTS (SELECT 1 FROM public.dispensings d2 WHERE d2.tenant_id = t.tenant_id AND d2.stock_item_id = c.stock_item_id AND d2.state = 'handed'
                                 AND d2.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, c.patient_id)))
                                 AND (d2.handed_at, d2.id) > (c.handed_at, c.id) AND d2.handed_at <= v_now
                                 AND NOT EXISTS (SELECT 1 FROM public.refunds r3 WHERE r3.tenant_id = d2.tenant_id AND r3.state = 'paid' AND r3.returned_quantity IS NOT NULL
                                                  AND r3.invoice_line_id = d2.invoice_line_id))
          OR EXISTS (SELECT 1 FROM public.automation_occurrences x WHERE x.tenant_id = t.tenant_id AND x.scenario = 'isi_ulang' AND x.source_id = c.id AND x.state = 'queued');
        CONTINUE WHEN (v_now AT TIME ZONE c.timezone)::time < time '07:00' OR (v_now AT TIME ZONE c.timezone)::time >= time '21:00';
        PERFORM public.automation_occur(t.tenant_id, c.branch_id, 'isi_ulang', 'dispensing', c.id, c.patient_id, v_k, v_today, v_cap, NULL,
                                        c.timezone, 'promo', 'patient', public.patient_canonical(t.tenant_id, c.patient_id), v_promo, v_now);
        v_n := v_n + 1;
      END LOOP;
    END IF;

    -- ulang_tahun (when true): on the birth date's month / day in the registered branch's timezone (29 Feb → 28 Feb in a non-leap year),
    -- once a year (offset = the year) → ('promo', 'patient') with marketing consent
    IF v_open AND (v_set ->> 'ulang_tahun') = 'true' THEN
      FOR c IN SELECT pt.id, pt.registered_branch_id AS branch_id, b.timezone, pt.birth_date FROM public.patients pt
                 JOIN public.branches b ON b.tenant_id = pt.tenant_id AND b.id = pt.registered_branch_id
                WHERE pt.tenant_id = t.tenant_id AND NOT public.patient_is_merged(pt.tenant_id, pt.id)
                  AND extract(year FROM age((v_now AT TIME ZONE b.timezone)::date, pt.birth_date)) >= 18 LOOP
        v_today := (v_now AT TIME ZONE c.timezone)::date;
        CONTINUE WHEN NOT (extract(month FROM c.birth_date) = extract(month FROM v_today)
          AND (extract(day FROM c.birth_date) = extract(day FROM v_today)
               OR extract(month FROM c.birth_date) = 2 AND extract(day FROM c.birth_date) = 29 AND extract(day FROM v_today) = 28
                  AND extract(day FROM (v_today + 1)) = 1));
        CONTINUE WHEN (v_now AT TIME ZONE c.timezone)::time < time '07:00' OR (v_now AT TIME ZONE c.timezone)::time >= time '21:00';
        PERFORM public.automation_occur(t.tenant_id, c.branch_id, 'ulang_tahun', 'patient', c.id, c.id, extract(year FROM v_today)::integer,
                                        v_today, v_cap, NULL, c.timezone, 'promo', 'patient', c.id, v_birthday, v_now);
        v_n := v_n + 1;
      END LOOP;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('considered', v_n);
END
$$;--> statement-breakpoint
-- body of 0535
CREATE OR REPLACE FUNCTION public.lost_followups_create(p_patients uuid[], p_to_bc boolean) RETURNS jsonb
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
      WHEN EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (v_ids) AND ap.state <> 'arrived' AND ap.ends_at > v_now AND public.appointment_live(ap)) THEN 'has_appointment'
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
-- body of 0535
CREATE OR REPLACE FUNCTION public.report_lost_patients(p_as_of date, p_branch uuid) RETURNS jsonb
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
          'next_on', (SELECT min(ap.starts_at) FROM public.appointments ap WHERE ap.tenant_id = t AND ap.patient_id = ANY (l.ids) AND ap.state <> 'arrived' AND ap.ends_at > v_now AND public.appointment_live(ap)),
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
-- body of 0584
CREATE OR REPLACE FUNCTION public.control_request_list(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('fo_cashier','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read control visit requests' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  RETURN jsonb_build_object('today', public.safety_today(b.tenant_id, b.id), 'requests', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', c.id, 'patient_id', p.id, 'patient_name', p.full_name, 'patient_mrn', p.mrn, 'treatment', cv.name, 'treated_on', (e.finished_at AT TIME ZONE b.timezone)::date,
             'wanted_on', c.wanted_on, 'asked_by', s.display_name, 'again', c.again,
             'next_on', n.on_day, 'next_id', n.id) ORDER BY c.wanted_on, c.asked_at, c.id)
      FROM public.control_visit_requests c JOIN public.visits v ON v.tenant_id = c.tenant_id AND v.id = c.visit_id JOIN public.patients p ON p.tenant_id = v.tenant_id AND p.id = public.patient_canonical(v.tenant_id, v.patient_id)
      JOIN public.treatment_executions e ON e.tenant_id = c.tenant_id AND e.id = c.execution_id JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.asked_by
      LEFT JOIN LATERAL (SELECT ap.id, (ap.starts_at AT TIME ZONE b.timezone)::date AS on_day FROM public.appointments ap WHERE ap.tenant_id = c.tenant_id AND ap.branch_id = c.branch_id
                           AND ap.patient_id = ANY (public.patient_cluster(c.tenant_id, p.id)) AND ap.starts_at > clock_timestamp() AND ap.state <> 'arrived' AND public.appointment_live(ap) ORDER BY ap.starts_at, ap.id LIMIT 1) n ON true
     WHERE c.tenant_id = b.tenant_id AND c.branch_id = b.id AND c.closed_at IS NULL), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- body of 0525
CREATE OR REPLACE FUNCTION public.left_doctor_plans(p_staff uuid, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
  v_branch uuid := public.staff_left_branch(a.tenant_id, a.staff_id, a.role, p_staff, p_branch);
BEGIN
  RETURN jsonb_build_object('branch_id', v_branch, 'doctors', (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements(public.branch_doctors(a.tenant_id, v_branch)) x WHERE (x ->> 'id')::uuid <> p_staff),
    'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('plan_id', c.id, 'title', c.title, 'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn,
          'next_at', (SELECT min(ap.starts_at) FROM public.appointments ap WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (public.patient_cluster(a.tenant_id, pt.id)) AND ap.state <> 'arrived' AND public.appointment_live(ap) AND ap.starts_at > clock_timestamp())) ORDER BY pt.full_name, pt.id, c.created_at)
        FROM public.staff_work_items(a.tenant_id, p_staff, NULL, NULL) w JOIN public.care_plans c ON c.tenant_id = a.tenant_id AND c.id = w.id
        JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = public.patient_canonical(a.tenant_id, c.patient_id) WHERE w.kind = 'doctor_plan' AND w.branch_id = v_branch), '[]'::jsonb),
    'tell', coalesce((SELECT jsonb_agg(jsonb_build_object('patient_id', q.patient_id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'doctor', s.display_name, 'at', q.at) ORDER BY pt.full_name, q.patient_id)
        FROM (SELECT DISTINCT ON (public.patient_canonical(a.tenant_id, d.patient_id)) public.patient_canonical(a.tenant_id, d.patient_id) AS patient_id, d.doctor_id, d.kind, d.recorded_at AS at
                FROM public.patient_doctors d WHERE d.tenant_id = a.tenant_id AND d.branch_id = v_branch AND d.from_doctor_id = p_staff AND d.kind IN ('plan','told') AND d.recorded_at > clock_timestamp() - interval '30 days'
               ORDER BY public.patient_canonical(a.tenant_id, d.patient_id), d.recorded_at DESC, d.id DESC) q
        JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = q.patient_id JOIN public.staff s ON s.tenant_id = a.tenant_id AND s.id = q.doctor_id WHERE q.kind = 'plan'), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- body of 0593
CREATE OR REPLACE FUNCTION public.patient_plans(p_patient uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  x record := public.plan_people(p_patient);
  a record := x.a;
  v_today date;
  v_visit uuid;
BEGIN
  v_today := public.safety_today(a.tenant_id, a.branch_id);
  SELECT v.id INTO v_visit FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.patient_id = ANY (x.people) ORDER BY v.checked_in_at DESC, v.id DESC LIMIT 1;
  PERFORM public.audit_append('clinical_read', 'patient', p_patient, 'success', 'patient_plans_viewed');
  RETURN jsonb_build_object('today', v_today, 'patient', (SELECT jsonb_build_object('name', p.full_name, 'mrn', p.mrn) FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient),
    'clinic', public.clinic_brand(a.tenant_id), 'legal', public.clinic_legal_below(a.tenant_id), 'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'address', (SELECT b.address FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id), 'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'reader', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'plans', public.exam_plans_json(a.tenant_id, p_patient, a.branch_id, a.role = 'doctor'),
    'states', CASE WHEN v_visit IS NULL THEN '{}'::jsonb ELSE public.plan_item_states(a.tenant_id, v_visit) END,
    'extras', coalesce((SELECT jsonb_object_agg(c.id, jsonb_strip_nulls(jsonb_build_object('from', (c.created_at AT TIME ZONE b.timezone)::date, 'branch', b.name, 'stage_weeks', d.stage_weeks,
          'expected_result', CASE WHEN a.role <> 'fo_cashier' THEN d.expected_result END,
          'think_until', (SELECT n.until_on FROM public.plan_choice_notes n WHERE n.tenant_id = c.tenant_id AND n.plan_id = c.id AND n.kind = 'think' ORDER BY n.recorded_at DESC, n.id DESC LIMIT 1),
          'silent', (SELECT jsonb_agg(t.id) FROM public.plan_items t WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL AND public.plan_item_silent(t.tenant_id, t.id)),
          'min_days', (SELECT jsonb_object_agg(q.id, q.min_days) FROM (SELECT t.id, (public.interval_rule_at(t.tenant_id, cv.item_id, v_today)).min_days FROM public.plan_items t
              JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL) q WHERE q.min_days IS NOT NULL))))
        FROM public.care_plans c JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
        LEFT JOIN LATERAL (SELECT pd.expected_result, pd.stage_weeks FROM public.plan_details pd WHERE pd.tenant_id = c.tenant_id AND pd.plan_id = c.id ORDER BY pd.recorded_at DESC, pd.id DESC LIMIT 1) d ON true
       WHERE c.tenant_id = a.tenant_id AND c.state = 'active' AND c.patient_id = ANY (x.people)), '{}'::jsonb),
    'next', (SELECT jsonb_build_object('starts_at', ap.starts_at, 'branch', b.name) FROM public.appointments ap JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
              WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (x.people) AND ap.state <> 'arrived' AND public.appointment_live(ap) AND ap.starts_at > clock_timestamp() ORDER BY ap.starts_at LIMIT 1),
    'goals', CASE WHEN a.role <> 'fo_cashier' THEN (SELECT jsonb_strip_nulls(jsonb_build_object('hope', i.hope, 'event_name', i.event_name, 'event_on', i.event_on, 'budget_month', i.budget_month, 'said_on', i.created_at))
        FROM public.intakes i WHERE i.tenant_id = a.tenant_id AND i.patient_id = ANY (x.people) AND num_nonnulls(i.hope, i.event_on, i.budget_month) > 0 AND (i.state = 'sent' OR i.author_id = a.staff_id)
       ORDER BY i.created_at DESC, i.id DESC LIMIT 1) END);
END
$function$;--> statement-breakpoint
-- body of 0593
CREATE OR REPLACE FUNCTION public.patient_routine(p_patient uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  x record := public.routine_people(p_patient);
  a record := x.a;
  r public.patient_routines := public.routine_now(a.tenant_id, x.people);
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
BEGIN
  PERFORM public.audit_append('clinical_read', 'patient', p_patient, 'success', 'patient_routine_viewed');
  RETURN jsonb_build_object('today', v_today, 'role', a.role, 'patient', (SELECT jsonb_build_object('name', p.full_name, 'mrn', p.mrn) FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient),
    'clinic', public.clinic_brand(a.tenant_id), 'legal', public.clinic_legal_below(a.tenant_id), 'reader', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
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
              WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (x.people) AND ap.state <> 'arrived' AND public.appointment_live(ap) AND ap.starts_at > clock_timestamp() ORDER BY ap.starts_at LIMIT 1),
    'checked', (SELECT jsonb_build_object('at', c.recorded_at, 'by', s.display_name, 'visit_id', c.visit_id, 'version', q.version, 'answers', c.answers) FROM public.routine_checks c JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.recorded_by
                  JOIN public.patient_routines q ON q.tenant_id = c.tenant_id AND q.id = c.routine_id WHERE c.tenant_id = a.tenant_id AND c.patient_id = ANY (x.people) ORDER BY c.recorded_at DESC, c.id DESC LIMIT 1));
END
$function$;--> statement-breakpoint
-- body of 0544
CREATE OR REPLACE FUNCTION public.report_package_people(p_item uuid, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','manager'], p_branch);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.catalog_items i WHERE i.tenant_id = a.tenant_id AND i.id = p_item AND i.kind = 'package') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: package not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', r.open_id, 'month', r.month, 'patient_id', r.patient_id, 'name', p.full_name, 'mrn', p.mrn, 'branch', b.name, 'sold_on', (r.sold_at AT TIME ZONE b.timezone)::date, 'used', r.used, 'sessions', r.sessions,
             'last_on', (r.last_at AT TIME ZONE b.timezone)::date, 'last_day', r.last_day, 'fate', r.fate, 'again', r.again, 'owed', r.owed,
             'next_on', (SELECT min(ap.starts_at) FROM public.appointments ap WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (public.patient_cluster(a.tenant_id, r.patient_id)) AND ap.state <> 'arrived' AND public.appointment_live(ap) AND ap.starts_at > clock_timestamp())) ORDER BY r.sold_at DESC, r.id)
      FROM public.package_report_rows(a.tenant_id, a.branch_id, p_item, clock_timestamp()) r JOIN public.patients p ON p.tenant_id = a.tenant_id AND p.id = r.patient_id JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = r.branch_id), '[]'::jsonb);
END
$$;
