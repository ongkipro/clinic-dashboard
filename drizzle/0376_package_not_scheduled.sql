-- 0376_package_not_scheduled: x-b-patient
-- A package without a next appointment. One rule for the task of the BC (package_stage in followup_scan_tenant, last body 0319) and for the list
-- Belum Dijadwalkan (package_unscheduled): package_waits says which package, package_due_on from which day.
-- The task closes when an appointment is made (trigger on appointments) and at the scan when it no longer holds.
-- 14 days after the sale for a package never started is our own provisional value. Expand only.
CREATE FUNCTION public.package_waits(pk public.packages, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT pk.state = 'active' AND public.package_ends_at(pk) > p_at
     AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'available')
     AND NOT EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'reserved')
     AND NOT EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = pk.tenant_id AND ap.ends_at > p_at AND public.appointment_live(ap)
                       AND ap.patient_id = ANY (public.patient_cluster(pk.tenant_id, public.patient_canonical(pk.tenant_id, pk.patient_id))))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_waits(public.packages, timestamptz) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.package_step(pk public.packages) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN bool_or(s.state = 'redeemed') OR pk.opening_historical_used_count > 0 THEN 'stage_' || min(s.seq) FILTER (WHERE s.state = 'available') ELSE 'not_started' END
    FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_step(public.packages) FROM PUBLIC;--> statement-breakpoint
-- A package brought over with used sessions has no date of its last session: it counts from the day it was brought over.
CREATE FUNCTION public.package_due_on(pk public.packages) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN public.package_step(pk) = 'not_started' THEN public.followup_branch_today(pk.tenant_id, pk.sold_branch_id, pk.created_at) + 14
    ELSE l.d + coalesce((SELECT r.min_days FROM public.package_sessions s CROSS JOIN LATERAL public.interval_rule_here(pk.tenant_id, pk.sold_branch_id, s.service_item_id, l.d) r
                          WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'available' ORDER BY s.seq LIMIT 1), 30) END
    FROM (SELECT public.followup_branch_today(pk.tenant_id, pk.sold_branch_id, coalesce(max(s.redeemed_at), pk.created_at)) AS d
            FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'redeemed') l
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_due_on(public.packages) FROM PUBLIC;--> statement-breakpoint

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
$function$;--> statement-breakpoint

CREATE FUNCTION public.appointments_package_planned() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF public.appointment_live(NEW) AND NEW.ends_at > clock_timestamp() THEN
    UPDATE public.followups f SET state = 'dismissed', outcome = 'diganti', closed_at = clock_timestamp(), updated_at = clock_timestamp()
     WHERE f.tenant_id = NEW.tenant_id AND f.rule_code = 'package_stage' AND f.state = 'open'
       AND f.patient_id = ANY (public.patient_cluster(NEW.tenant_id, public.patient_canonical(NEW.tenant_id, NEW.patient_id)));
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointments_package_planned() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER appointments_package_planned AFTER INSERT ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.appointments_package_planned();--> statement-breakpoint

-- Belum Dijadwalkan. The owner and Central CS see every branch, the others the packages sold at the own branch. No amounts for anyone.
CREATE FUNCTION public.package_unscheduled() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.approval_actor();
BEGIN
  IF NOT a.role = ANY (ARRAY['owner','manager','fo_cashier','central_cs','bc']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read packages without an appointment' USING ERRCODE = '42501';
  END IF;
  IF a.role NOT IN ('owner','central_cs') AND a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: an active branch is needed' USING ERRCODE = '42501';
  END IF;
  RETURN (
    WITH w AS MATERIALIZED (
      SELECT pk.id, pk.patient_id, pk.sold_branch_id, cv.name, b.name AS branch, public.package_last_day(pk) AS last_day, public.package_due_on(pk) AS due_on,
             (clock_timestamp() AT TIME ZONE b.timezone)::date AS today, s.left_n, (s.last_at AT TIME ZONE b.timezone)::date AS last_on,
             public.package_step(pk) = 'not_started' AS not_started
        FROM public.packages pk JOIN public.branches b ON b.tenant_id = pk.tenant_id AND b.id = pk.sold_branch_id
        JOIN public.catalog_versions cv ON cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
        CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE x.state = 'available') AS left_n, max(x.redeemed_at) FILTER (WHERE x.state = 'redeemed') AS last_at
                              FROM public.package_sessions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id) s
       WHERE pk.tenant_id = a.tenant_id AND pk.state = 'active' AND (a.role IN ('owner','central_cs') OR pk.sold_branch_id = a.branch_id) AND public.package_waits(pk, clock_timestamp()))
    SELECT jsonb_build_object('total', (SELECT count(*) FROM w), 'due', (SELECT count(*) FROM w WHERE w.due_on <= w.today), 'rows', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', x.id, 'patient', public.kasir_patient_json(a.tenant_id, x.patient_id, false), 'branch_id', x.sold_branch_id, 'branch', x.branch, 'name', x.name,
                         'left', x.left_n, 'last_on', x.last_on, 'last_day', x.last_day, 'due_on', x.due_on, 'due', x.due_on <= x.today, 'not_started', x.not_started) ORDER BY x.due_on, x.id)
        FROM (SELECT * FROM w ORDER BY w.due_on, w.id LIMIT 200) x), '[]'::jsonb)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_unscheduled() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_unscheduled() TO clinic_app;
