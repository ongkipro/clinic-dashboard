-- HYG-AUDIT-118 (tenancy; TEN-2, DEC-096, DEC-105, DEC-107, DEC-109): each worker scan runs for one clinic per transaction, and visits get the
-- index the scans look patients up with.
-- Every scan took each clinic's staff_access lock and kept it until the last clinic was done, so one large clinic held up the staff of all others,
-- and one clinic's error rolled back every clinic's work. Now the worker lists the clinics (worker_scan_tenants) and calls <scan>_tenant once per
-- clinic, each in its own transaction (src/lib/each-tenant.ts). Each <scan>_tenant is the scan's newest body with one tenant predicate and
-- a 15-second lock limit (a clinic whose lock is held longer is reported and tried again at the next run); reminder_scan_tenant and
-- automation_occur raise that limit's error instead of taking it as an enqueue refusal. tests/db/crm-worker-drift.test.ts compares them. The old signatures stay for the previous image as loops over the same functions; that image keeps the old behaviour.
-- Expand-only. The index has the name and definition of 0187 (HYG-AUDIT-109), so whichever runs second changes nothing.
CREATE INDEX IF NOT EXISTS "visits_patient_idx" ON "visits" USING btree ("tenant_id","patient_id","checked_in_at");--> statement-breakpoint

-- The clinics a scan visits: the operating ones, or every one (package expiry has no lifecycle rule: a package ends on its date). Ids only.
CREATE FUNCTION public.worker_scan_tenants(p_all boolean DEFAULT false) RETURNS TABLE (tenant_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'worker_scan_tenants runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT tr.id FROM public.tenants_registry tr
    WHERE p_all OR tr.lifecycle_state IN ('onboarding','live','suspended') ORDER BY tr.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.worker_scan_tenants(boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.worker_scan_tenants(boolean) TO clinic_app;--> statement-breakpoint

-- followup_scan for one clinic (body: 0108).
CREATE FUNCTION public.followup_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  t record;
  c record;
  v_now timestamptz := clock_timestamp();
  r record;
  v_today date;
  v_exp date;
  v_d integer;
  v_k integer;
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
    -- package_stage (DEC-105): an active, unexpired package with ≥1 redeemed, ≥1 available and no reserved session; the next available session
    -- is due 30 days after the last redemption (a fixed rule, revisable by decision).
    FOR c IN SELECT pk.id, pk.sold_branch_id AS branch_id, pk.patient_id, pk.invoice_id,
                    (SELECT max(s.redeemed_at) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'redeemed') AS last_at,
                    (SELECT min(s.seq) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'available') AS next_seq
               FROM public.packages pk
              WHERE pk.tenant_id = t.tenant_id AND pk.state = 'active' AND pk.validity_end > v_now
                AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'redeemed')
                AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'available')
                AND NOT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'reserved') LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < public.followup_branch_today(t.tenant_id, c.branch_id, c.last_at) + 30;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'package_stage', 'package', c.id, 'stage_' || c.next_seq, 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id, NULL, c.branch_id, v_now),
        public.followup_branch_today(t.tenant_id, c.branch_id, c.last_at) + 30, v_now);
    END LOOP;
    -- package_expiry (SET-23): the smallest threshold d already crossed while unused sessions remain; an earlier still-open expiry step of the
    -- package is closed by the scan (dismissed, diganti — no staff).
    FOR c IN SELECT pk.id, pk.sold_branch_id AS branch_id, pk.patient_id, pk.invoice_id, pk.validity_end
               FROM public.packages pk
              WHERE pk.tenant_id = t.tenant_id AND pk.state = 'active' AND pk.validity_end > v_now
                AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state IN ('available','reserved')) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      v_exp := public.followup_branch_today(t.tenant_id, c.branch_id, c.validity_end);
      SELECT min(d) INTO v_d FROM (SELECT (x #>> '{}')::integer AS d FROM jsonb_array_elements(public.followup_setting(t.tenant_id, 'SET-23', v_now)) x) th
       WHERE v_today >= v_exp - d;
      CONTINUE WHEN v_d IS NULL OR v_today > v_exp;
      v_k := public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'package_expiry', 'package', c.id, 'd' || v_d, 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id, NULL, c.branch_id, v_now), v_exp - v_d, v_now);
      v_n := v_n + v_k;
      UPDATE public.followups SET state = 'dismissed', outcome = 'diganti', closed_at = v_now, updated_at = v_now
       WHERE tenant_id = t.tenant_id AND rule_code = 'package_expiry' AND source_id = c.id AND state = 'open' AND step <> 'd' || v_d;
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
                    (SELECT s.base_paid FROM public.instalment_schedules s WHERE s.tenant_id = rc.tenant_id AND s.receivable_id = rc.id AND s.state = 'active') AS base_paid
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
          v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'receivable', 'receivable', c.id, 'row_' || r.seq, 'cs', NULL,
            r.due_on, v_now);
        END LOOP;
      END IF;
    END LOOP;
    -- plan_unselected (SET-22 kunjungan_kedua): an active plan with a non-removed item neither selected nor on an issued invoice line, the
    -- window after the plan's date passed.
    v_k := (public.followup_setting(t.tenant_id, 'SET-22', v_now) ->> 'kunjungan_kedua')::integer;
    FOR c IN SELECT cp.id, cp.branch_id, cp.patient_id, cp.created_at FROM public.care_plans cp
              WHERE cp.tenant_id = t.tenant_id AND cp.state = 'active'
                AND EXISTS (SELECT 1 FROM public.plan_items pi WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.removed_at IS NULL
                  AND coalesce((SELECT sum(si.quantity) FROM public.selection_items si WHERE si.tenant_id = pi.tenant_id AND si.plan_item_id = pi.id), 0) < pi.qty
                  AND NOT EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id AND i.state = 'issued'
                                   WHERE il.tenant_id = pi.tenant_id AND il.plan_item_id = pi.id)) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at) + v_k;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'plan_unselected', 'care_plan', c.id, 'unselected', 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, NULL, c.id, c.branch_id, v_now),
        public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at) + v_k, v_now);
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
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.followup_scan_tenant(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.followup_scan_tenant(uuid, date) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.followup_scan(p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'followup_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR v_tenant IN SELECT w.tenant_id FROM public.worker_scan_tenants(false) w LOOP
    v_n := v_n + public.followup_scan_tenant(v_tenant, p_today);
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint

-- One occurrence (body: 0112): a lock limit reached while it queues is an error, not a skipped message.
CREATE OR REPLACE FUNCTION public.automation_occur(p_tenant uuid, p_branch uuid, p_scenario text, p_source_kind text, p_source uuid, p_patient uuid,
                                        p_offset integer, p_today date, p_cap integer, p_last date, p_tz text, p_purpose text,
                                        p_queue_kind text, p_queue_source uuid, p_template uuid, p_now timestamptz) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid;
  v_day date;
  v_out uuid;
  v_reason text;
  v_patient uuid := public.patient_canonical(p_tenant, p_patient);
BEGIN
  SELECT x.id INTO v_id FROM public.automation_occurrences x
   WHERE x.tenant_id = p_tenant AND x.scenario = p_scenario AND x.source_id = p_source AND x.offset_days = p_offset;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  PERFORM public.automation_cap_lock(p_tenant, v_patient);
  -- re-read under the cap lock (a concurrent scan may have written it)
  SELECT x.id INTO v_id FROM public.automation_occurrences x
   WHERE x.tenant_id = p_tenant AND x.scenario = p_scenario AND x.source_id = p_source AND x.offset_days = p_offset;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF p_template IS NULL THEN
    v_reason := 'template_missing';
  ELSE
    v_day := public.automation_cap_day(p_tenant, v_patient, p_today, p_cap, p_last, p_tz);
    IF v_day IS NULL THEN
      v_reason := 'cap_horizon_exceeded';
    ELSE
      BEGIN
        v_out := public.outbound_enqueue_do(p_tenant, 'auto:' || p_scenario || ':' || p_source::text || ':' || p_offset::text, p_purpose, v_patient,
                                            p_branch, p_template, p_queue_kind, p_queue_source, v_day, NULL, NULL, p_now);
      EXCEPTION WHEN SQLSTATE '55000' OR SQLSTATE 'P0002' OR SQLSTATE '22023' THEN
        -- '55000' also matches its class: a lock that was not free within the limit (55P03) is the scan's error, never a refusal
        IF SQLSTATE NOT IN ('55000','P0002','22023') THEN RAISE; END IF;
        GET STACKED DIAGNOSTICS v_reason = MESSAGE_TEXT;
        v_reason := CASE WHEN v_reason LIKE '%no_marketing_consent%' THEN 'no_consent'
                         WHEN v_reason LIKE '%patient_phone_required%' THEN 'patient_phone_required'
                         WHEN v_reason LIKE '%number_not_sending%' THEN 'number_not_sending'
                         ELSE 'template_not_usable' END;
        v_out := NULL;
      END;
    END IF;
  END IF;
  INSERT INTO public.automation_occurrences (tenant_id, branch_id, scenario, source_kind, source_id, patient_id, offset_days,
                                             original_planned_for, planned_for, cap_deferred_days, state, skip_reason, outbound_id, created_at)
  VALUES (p_tenant, p_branch, p_scenario, p_source_kind, p_source, v_patient, p_offset, p_today,
          CASE WHEN v_out IS NOT NULL THEN v_day END, CASE WHEN v_out IS NOT NULL THEN v_day - p_today ELSE 0 END,
          CASE WHEN v_out IS NOT NULL THEN 'queued' ELSE 'skipped' END, CASE WHEN v_out IS NULL THEN v_reason END, v_out, p_now)
  RETURNING id INTO v_id;
  RETURN v_id;
END
$$;--> statement-breakpoint

-- automation_scan for one clinic (body: 0112).
CREATE FUNCTION public.automation_scan_tenant(p_tenant uuid, p_now timestamptz DEFAULT NULL) RETURNS jsonb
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

    -- post-visit care: aftercare (needs a counted execution), kepuasan, rencana (an unselected, unbilled, non-removed plan item from the
    -- visit's examinations), belum_jadwal (the cluster's latest visit, no open visit, no live appointment) → ('care_reminder', 'followup')
    FOR c IN SELECT v.id, v.branch_id, v.patient_id, b.timezone, (v.closed_at AT TIME ZONE b.timezone)::date AS closed_day,
                    k.scenario, (v_set ->> k.scenario)::integer AS k
               FROM public.visits v
               JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
               CROSS JOIN (VALUES ('aftercare'), ('kepuasan'), ('rencana'), ('belum_jadwal')) k(scenario)
              WHERE v.tenant_id = t.tenant_id AND v.closed_at IS NOT NULL AND (v_set ->> k.scenario) IS NOT NULL
                AND (v_set ->> k.scenario) <> 'false'
                AND (v.closed_at AT TIME ZONE b.timezone)::date + (v_set ->> k.scenario)::integer = (v_now AT TIME ZONE b.timezone)::date LOOP
      CONTINUE WHEN (v_now AT TIME ZONE c.timezone)::time < time '07:00' OR (v_now AT TIME ZONE c.timezone)::time >= time '21:00';
      CONTINUE WHEN c.scenario = 'aftercare' AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e
                     WHERE e.tenant_id = t.tenant_id AND e.visit_id = c.id AND e.counted);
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
                    AND public.appointment_live(ap)));
      v_today := (v_now AT TIME ZONE c.timezone)::date;
      PERFORM public.automation_occur(t.tenant_id, c.branch_id, c.scenario, 'visit', c.id, c.patient_id, c.k, v_today, v_cap, NULL, c.timezone,
                                      'care_reminder', 'followup', c.id, v_care, v_now);
      v_n := v_n + 1;
    END LOOP;

    -- isi_ulang: H-k before a handed product's estimated run-out (supply days from the prescription's SET-48 snapshot, else SET-48 now),
    -- not a returned line → ('promo', 'patient') with marketing consent (T-094 checks it at enqueue and dispatch)
    v_k := (v_set ->> 'isi_ulang')::integer;
    IF v_k IS NOT NULL THEN
      FOR c IN SELECT d.id, d.branch_id, d.patient_id, b.timezone,
                      (d.handed_at AT TIME ZONE b.timezone)::date
                        + coalesce((rx.set48_snapshot ->> CASE WHEN rx.is_acute THEN 'masa_akut' ELSE 'masa' END)::integer,
                                   (public.followup_setting(d.tenant_id, 'SET-48', v_now) ->> 'masa')::integer, 30) AS run_out
                 FROM public.dispensings d
                 JOIN public.branches b ON b.tenant_id = d.tenant_id AND b.id = d.branch_id
                 LEFT JOIN public.prescription_items pi ON pi.tenant_id = d.tenant_id AND pi.id = d.prescription_item_id
                 LEFT JOIN public.prescriptions rx ON rx.tenant_id = pi.tenant_id AND rx.id = pi.prescription_id
                WHERE d.tenant_id = t.tenant_id AND d.state = 'handed'
                  AND NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = d.tenant_id AND r.state = 'paid' AND r.returned_quantity IS NOT NULL
                                   AND r.invoice_line_id = d.invoice_line_id) LOOP
        v_today := (v_now AT TIME ZONE c.timezone)::date;
        CONTINUE WHEN v_today <> c.run_out - v_k;
        CONTINUE WHEN (v_now AT TIME ZONE c.timezone)::time < time '07:00' OR (v_now AT TIME ZONE c.timezone)::time >= time '21:00';
        PERFORM public.automation_occur(t.tenant_id, c.branch_id, 'isi_ulang', 'dispensing', c.id, c.patient_id, v_k, v_today, v_cap, NULL,
                                        c.timezone, 'promo', 'patient', public.patient_canonical(t.tenant_id, c.patient_id), v_promo, v_now);
        v_n := v_n + 1;
      END LOOP;
    END IF;

    -- ulang_tahun (when true): on the birth date's month / day in the registered branch's timezone (29 Feb → 28 Feb in a non-leap year),
    -- once a year (offset = the year) → ('promo', 'patient') with marketing consent
    IF (v_set ->> 'ulang_tahun') = 'true' THEN
      FOR c IN SELECT pt.id, pt.registered_branch_id AS branch_id, b.timezone, pt.birth_date FROM public.patients pt
                 JOIN public.branches b ON b.tenant_id = pt.tenant_id AND b.id = pt.registered_branch_id
                WHERE pt.tenant_id = t.tenant_id AND NOT public.patient_is_merged(pt.tenant_id, pt.id) LOOP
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
REVOKE ALL ON FUNCTION public.automation_scan_tenant(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.automation_scan_tenant(uuid, timestamptz) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.automation_scan(p_now timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'automation_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR v_tenant IN SELECT w.tenant_id FROM public.worker_scan_tenants(false) w LOOP
    v_n := v_n + (public.automation_scan_tenant(v_tenant, p_now) ->> 'considered')::integer;
  END LOOP;
  RETURN jsonb_build_object('considered', v_n);
END
$$;--> statement-breakpoint

-- reminder_scan for one clinic (body: 0110).
CREATE FUNCTION public.reminder_scan_tenant(p_tenant uuid, p_now timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  ap public.appointments;
  v_tz text;
  v_set jsonb;
  v_kind text;
  v_due timestamptz;
  v_local timestamp;
  v_tpl uuid;
  v_out uuid;
  v_queued integer := 0;
  v_refused integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'reminder_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR ap IN SELECT a.* FROM public.appointments a
             JOIN public.tenants_registry tr ON tr.id = a.tenant_id AND tr.lifecycle_state IN ('onboarding','live','suspended')
            WHERE a.tenant_id = p_tenant AND a.state IN ('booked','confirmed') AND a.starts_at > v_now AND a.starts_at < v_now + interval '2 days'
            ORDER BY a.tenant_id, a.starts_at, a.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || ap.tenant_id::text, 0));
    SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id;
    v_local := v_now AT TIME ZONE v_tz;
    CONTINUE WHEN v_local::time < time '07:00' OR v_local::time >= time '21:00';
    v_set := public.reminder_setting(ap.tenant_id, ap.branch_id, v_now);
    FOREACH v_kind IN ARRAY ARRAY['h1','same_day'] LOOP
      CONTINUE WHEN EXISTS (SELECT 1 FROM public.appointment_reminders r WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.kind = v_kind);
      v_due := public.reminder_due_at(ap, v_kind, v_set, v_tz);
      CONTINUE WHEN v_now < v_due;
      CONTINUE WHEN v_kind = 'h1' AND v_local::date <> (ap.starts_at AT TIME ZONE v_tz)::date - 1;
      SELECT t.id INTO v_tpl FROM public.wa_templates t
       WHERE t.tenant_id = ap.tenant_id AND t.name = 'pengingat_janji' AND t.status = 'approved' AND t.category = 'utility'
       ORDER BY t.language = 'id' DESC, t.id LIMIT 1;
      IF v_tpl IS NULL THEN
        v_refused := v_refused + 1;
        CONTINUE;
      END IF;
      BEGIN
        v_out := public.outbound_enqueue_do(ap.tenant_id, 'reminder:' || ap.id::text || ':' || v_kind, 'care_reminder', ap.patient_id, ap.branch_id,
                                            v_tpl, 'appointment', ap.id, v_local::date, NULL, NULL, v_now);
        INSERT INTO public.appointment_reminders (tenant_id, branch_id, appointment_id, patient_id, kind, outbound_id, due_at, created_at)
        VALUES (ap.tenant_id, ap.branch_id, ap.id, public.patient_canonical(ap.tenant_id, ap.patient_id), v_kind, v_out, v_due, v_now);
        v_queued := v_queued + 1;
      EXCEPTION WHEN SQLSTATE '55000' OR SQLSTATE 'P0002' OR SQLSTATE '22023' THEN
        -- '55000' also matches its class: a lock that was not free within the limit (55P03) is the scan's error, never a refusal
        IF SQLSTATE NOT IN ('55000','P0002','22023') THEN RAISE; END IF;
        -- only the enqueue refusals are swallowed (no phone, no sendable number, template unusable / not found); anything else raises
        v_refused := v_refused + 1;
      END;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('queued', v_queued, 'refused', v_refused);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.reminder_scan_tenant(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.reminder_scan_tenant(uuid, timestamptz) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.reminder_scan(p_now timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid;
  r jsonb;
  v_queued integer := 0;
  v_refused integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'reminder_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR v_tenant IN SELECT w.tenant_id FROM public.worker_scan_tenants(false) w LOOP
    r := public.reminder_scan_tenant(v_tenant, p_now);
    v_queued := v_queued + (r ->> 'queued')::integer;
    v_refused := v_refused + (r ->> 'refused')::integer;
  END LOOP;
  RETURN jsonb_build_object('queued', v_queued, 'refused', v_refused);
END
$$;--> statement-breakpoint

-- package_expiry_scan for one clinic (body: 0091).
CREATE FUNCTION public.package_expiry_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  c record;
  pk public.packages;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the expiry scan runs unbound' USING ERRCODE = '42501';
  END IF;
  FOR c IN SELECT x.tenant_id, x.id FROM public.packages x JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.sold_branch_id
            WHERE x.tenant_id = p_tenant AND x.state = 'active'
              AND x.validity_end <= coalesce((p_today + 1)::timestamp AT TIME ZONE b.timezone, clock_timestamp())
            ORDER BY x.tenant_id, x.validity_end, x.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || c.tenant_id::text, 0));
    SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = c.tenant_id AND x.id = c.id FOR UPDATE;
    CONTINUE WHEN pk.state <> 'active'
      OR EXISTS (SELECT 1 FROM public.package_sessions s JOIN public.treatment_executions e ON e.tenant_id = s.tenant_id AND e.id = s.reserved_execution_id
                  WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND e.state IN ('started','paused'));
    PERFORM public.package_close_do(pk, 'expired', 'validity_end', pk.created_by, pk.created_as, clock_timestamp());
    PERFORM public.package_audit_service(pk.tenant_id, 'money_correction', 'package', pk.id, 'success', 'package_expired');
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_expiry_scan_tenant(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_expiry_scan_tenant(uuid, date) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.package_expiry_scan(p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the expiry scan runs unbound' USING ERRCODE = '42501';
  END IF;
  FOR v_tenant IN SELECT w.tenant_id FROM public.worker_scan_tenants(true) w LOOP
    v_n := v_n + public.package_expiry_scan_tenant(v_tenant, p_today);
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint

-- instalment_reminder_scan for one clinic (body: 0099).
CREATE FUNCTION public.instalment_reminder_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  c record;
  s public.instalment_schedules;
  r record;
  v_today date;
  v_paid bigint;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'instalment_reminder_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR c IN SELECT x.tenant_id, x.id FROM public.instalment_schedules x
             JOIN public.tenants_registry t ON t.id = x.tenant_id AND t.lifecycle_state IN ('onboarding','live','suspended')
            WHERE x.tenant_id = p_tenant AND x.state = 'active' ORDER BY x.tenant_id, x.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || c.tenant_id::text, 0));
    SELECT * INTO s FROM public.instalment_schedules x WHERE x.tenant_id = c.tenant_id AND x.id = c.id FOR UPDATE;
    CONTINUE WHEN s.state <> 'active';
    IF NOT public.instalment_target_open(s.tenant_id, s.package_id, s.receivable_id) THEN
      PERFORM public.instalment_cancel_for(s.tenant_id, s.package_id, s.receivable_id,
        CASE WHEN public.instalment_target_paid(s.tenant_id, s.package_id, s.receivable_id)
                  >= public.instalment_target_total(s.tenant_id, s.package_id, s.receivable_id) THEN 'paid' ELSE 'target_closed' END);
      CONTINUE;
    END IF;
    v_today := coalesce(p_today, public.safety_today(s.tenant_id, s.branch_id));
    v_paid := public.instalment_target_paid(s.tenant_id, s.package_id, s.receivable_id) - s.base_paid;
    PERFORM 1 FROM public.instalment_rows x WHERE x.tenant_id = s.tenant_id AND x.schedule_id = s.id ORDER BY x.seq FOR UPDATE;
    FOR r IN SELECT x.id, x.due_on, x.reminded_on, sum(x.amount) OVER (ORDER BY x.seq) AS cum
               FROM public.instalment_rows x WHERE x.tenant_id = s.tenant_id AND x.schedule_id = s.id ORDER BY x.seq LOOP
      CONTINUE WHEN r.due_on >= v_today OR r.reminded_on IS NOT NULL OR v_paid >= r.cum;
      UPDATE public.instalment_rows SET reminded_on = v_today WHERE tenant_id = s.tenant_id AND id = r.id AND reminded_on IS NULL;
      INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
      VALUES (s.tenant_id, 'instalment_due', 'fo_cashier', s.branch_id, 'instalment_schedule', s.id);
      v_n := v_n + 1;
    END LOOP;
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.instalment_reminder_scan_tenant(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.instalment_reminder_scan_tenant(uuid, date) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.instalment_reminder_scan(p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'instalment_reminder_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR v_tenant IN SELECT w.tenant_id FROM public.worker_scan_tenants(false) w LOOP
    v_n := v_n + public.instalment_reminder_scan_tenant(v_tenant, p_today);
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint

-- credential_alert_scan for one clinic (body: 0068).
CREATE FUNCTION public.credential_alert_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  c record;
  v_today date;
  v_left integer;
  v_threshold integer;
  v_alert uuid;
  v_sent integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'credential_alert_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR c IN
    SELECT k.* FROM public.staff_credentials k
      JOIN public.tenants_registry r ON r.id = k.tenant_id AND r.lifecycle_state IN ('onboarding','live','suspended')
     WHERE k.tenant_id = p_tenant AND k.expires_on IS NOT NULL AND k.state IN ('pending','verified')
       -- Not superseded, by the same rule as credential_valid (review r1 P1-1): a pending renewal does not
       -- silence the expiry alerts of the credential still in force; an ended or verified-and-started one does.
       AND NOT EXISTS (SELECT 1 FROM public.staff_credentials x WHERE x.tenant_id = k.tenant_id AND x.replaces = k.id
                        AND (x.state IN ('suspended','revoked') OR x.state = 'verified' AND x.valid_from <= coalesce(p_today, current_date)))
       AND public.credential_holder_ok(k.tenant_id, k.staff_id, k.branch_id)
     ORDER BY k.tenant_id, k.id
  LOOP
    v_today := coalesce(p_today, (clock_timestamp() AT TIME ZONE public.credential_timezone(c.tenant_id, c.staff_id, c.branch_id))::date);
    v_left := c.expires_on - v_today;
    CONTINUE WHEN v_left < 0 OR v_left > 60;
    v_threshold := CASE WHEN v_left <= 7 THEN 7 WHEN v_left <= 30 THEN 30 ELSE 60 END;
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.credential_alerts ca WHERE ca.tenant_id = c.tenant_id AND ca.credential_id = c.id AND ca.threshold <= v_threshold);
    v_alert := NULL;
    INSERT INTO public.credential_alerts (tenant_id, credential_id, threshold, alerted_on) VALUES (c.tenant_id, c.id, v_threshold, v_today)
      ON CONFLICT (tenant_id, credential_id, threshold) DO NOTHING RETURNING id INTO v_alert;
    CONTINUE WHEN v_alert IS NULL;
    INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id)
    VALUES (c.tenant_id, 'credential_expiry', c.staff_id, c.branch_id, 'staff_credential', c.id);
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
    SELECT c.tenant_id, 'credential_expiry', 'facility_head', b.id, 'staff_credential', c.id
      FROM public.credential_branches(c.tenant_id, c.staff_id, c.branch_id) b(id);
    v_sent := v_sent + 1;
  END LOOP;
  RETURN v_sent;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.credential_alert_scan_tenant(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.credential_alert_scan_tenant(uuid, date) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.credential_alert_scan(p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'credential_alert_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR v_tenant IN SELECT w.tenant_id FROM public.worker_scan_tenants(false) w LOOP
    v_n := v_n + public.credential_alert_scan_tenant(v_tenant, p_today);
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint

-- logbook_due_scan for one clinic (body: 0085).
CREATE FUNCTION public.logbook_due_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  s record;
  v_today date;
  v_alert uuid;
  v_sent integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'logbook_due_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR s IN
    SELECT x.* FROM public.device_schedules x
      JOIN public.tenants_registry r ON r.id = x.tenant_id AND r.lifecycle_state IN ('onboarding','live','suspended')
      JOIN public.branch_devices d ON d.tenant_id = x.tenant_id AND d.id = x.device_id AND d.is_active
     WHERE x.tenant_id = p_tenant AND x.active
     ORDER BY x.tenant_id, x.id
  LOOP
    v_today := coalesce(p_today, public.safety_today(s.tenant_id, s.branch_id));
    CONTINUE WHEN s.next_due_on >= v_today;
    v_alert := NULL;
    INSERT INTO public.logbook_due_alerts (tenant_id, schedule_id, due_on, alerted_on) VALUES (s.tenant_id, s.id, s.next_due_on, v_today)
      ON CONFLICT (tenant_id, schedule_id, due_on) DO NOTHING RETURNING id INTO v_alert;
    CONTINUE WHEN v_alert IS NULL;
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
    VALUES (s.tenant_id, 'logbook_' || s.kind || '_due', 'manager', s.branch_id, 'device_schedule', s.id);
    v_sent := v_sent + 1;
  END LOOP;
  RETURN v_sent;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.logbook_due_scan_tenant(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.logbook_due_scan_tenant(uuid, date) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.logbook_due_scan(p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'logbook_due_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR v_tenant IN SELECT w.tenant_id FROM public.worker_scan_tenants(false) w LOOP
    v_n := v_n + public.logbook_due_scan_tenant(v_tenant, p_today);
  END LOOP;
  RETURN v_n;
END
$$;
