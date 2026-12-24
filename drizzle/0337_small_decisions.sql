-- 0337_small_decisions: q-day
-- P28 point 3: who left with work still in their name, for the home of the branch manager; the message for the patient names the clinic.
-- N1  the number of the patient of one own, open follow-up, one at a time, in the audit log. N2  queue number and arrival beside "Intake pasien siap".
-- N3  a loss of a transfer the owner sent or received. 51  the money of an undone merge when the only owner undid it.
-- N4  medicine handed over before it is paid, and what an owner decided alone, in Aktivitas Mencurigakan (read from the records, so older ones show too).
-- N6  CR LF is not a change of a treatment text. Stored versions stay as they are.
-- N7  visits of both records beside the choice in Gabung Data Ganda.
-- Expand only: one wider check, new functions, replaced bodies. REVIEW_REQUIRED (R3: N3 and 51 decide money; N1 shows a phone number).

-- P28 point 3. Live: a person disappears from it when the last piece of work is handed over. The notice of the branch names who left.
CREATE FUNCTION public.branch_left_work(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['manager'], p_branch);
BEGIN
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('staff_id', x.id, 'name', x.display_name, 'n', x.n) ORDER BY x.display_name, x.id)
      FROM (SELECT s.id, s.display_name, (SELECT count(*)::int FROM public.staff_work_items(a.tenant_id, s.id, NULL, NULL) w WHERE w.branch_id = a.branch_id) AS n
              FROM public.staff s
             WHERE s.tenant_id = a.tenant_id AND s.id IN (SELECT q.subject_id FROM public.notifications q
                                                           WHERE q.tenant_id = a.tenant_id AND q.type = 'staff_left' AND q.branch_id = a.branch_id)) x
     WHERE x.n > 0), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_left_work(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_left_work(uuid) TO clinic_app;--> statement-breakpoint

-- staff_left_work: 0306_access_review_repairs.sql body; with the name of the clinic, for the message to the patient
CREATE OR REPLACE FUNCTION public.staff_left_work(p_staff uuid, p_branch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  b public.branches;
  v_wide boolean;
  v_branch uuid;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  v_wide := a.role IN ('owner','admin_pusat');
  v_branch := public.staff_left_branch(a.tenant_id, a.staff_id, a.role, p_staff, p_branch);
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = v_branch;
  RETURN (
    WITH w AS MATERIALIZED (SELECT * FROM public.staff_work_items(a.tenant_id, p_staff, NULL, NULL)),
         mine AS (SELECT * FROM w WHERE w.branch_id = b.id OR v_wide AND w.branch_id IS NULL)
    SELECT jsonb_build_object('staff_id', s.id, 'name', s.display_name,
      'clinic', coalesce((SELECT NULLIF(btrim(ps.brand_name), '') FROM public.public_sites ps WHERE ps.tenant_id = a.tenant_id), (SELECT t.legal_name FROM public.tenants t WHERE t.id = a.tenant_id)), 'last_at', m.effective_to, 'now', clock_timestamp(),
      'branch', jsonb_build_object('id', b.id, 'name', b.name, 'timezone', b.timezone), 'today', to_char(clock_timestamp() AT TIME ZONE b.timezone, 'YYYY-MM-DD'),
      'branches', CASE WHEN v_wide THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) ORDER BY o.name)
                    FROM public.branches o WHERE o.tenant_id = a.tenant_id AND (o.id = b.id OR EXISTS (SELECT 1 FROM w WHERE w.branch_id = o.id))), '[]'::jsonb) ELSE '[]'::jsonb END,
      'counts', coalesce((SELECT jsonb_object_agg(k.kind, k.n) FROM (SELECT mine.kind, count(*)::int AS n FROM mine GROUP BY mine.kind) k), '{}'::jsonb),
      'appointments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'starts_at', x.starts_at, 'ends_at', x.ends_at, 'state', x.state, 'patient_id', x.patient_id,
                        'patient_name', x.full_name, 'patient_mrn', x.mrn, 'service', x.name, 'soon', x.soon) ORDER BY x.starts_at, x.id)
          FROM (SELECT ap.id, ap.starts_at, ap.ends_at, ap.state, pt.id AS patient_id, pt.full_name, pt.mrn, cv.name,
                       (ap.starts_at AT TIME ZONE b.timezone)::date <= (clock_timestamp() AT TIME ZONE b.timezone)::date + 2 AS soon
                  FROM mine JOIN public.appointments ap ON ap.tenant_id = a.tenant_id AND ap.id = mine.id
                  JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = public.patient_canonical(a.tenant_id, ap.patient_id)
                  JOIN public.catalog_versions cv ON cv.tenant_id = a.tenant_id AND cv.id = ap.catalog_version_id
                 WHERE mine.kind = 'appointment' ORDER BY ap.starts_at, ap.id LIMIT 200) x), '[]'::jsonb),
      'waiting', coalesce((SELECT jsonb_agg(jsonb_build_object('id', mine.id, 'at', mine.starts_at, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn) ORDER BY mine.starts_at, mine.id)
          FROM mine JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = public.patient_canonical(a.tenant_id, mine.patient_id) WHERE mine.kind = 'waiting'), '[]'::jsonb),
      'cash', coalesce((SELECT jsonb_agg(jsonb_build_object('id', mine.id, 'at', mine.starts_at) ORDER BY mine.starts_at, mine.id) FROM mine WHERE mine.kind = 'cash'), '[]'::jsonb),
      'plans', coalesce((SELECT jsonb_agg(jsonb_build_object('patient_id', x.id, 'patient_name', x.full_name, 'patient_mrn', x.mrn, 'plans', x.n) ORDER BY x.full_name, x.id)
          FROM (SELECT pt.id, pt.full_name, pt.mrn, count(*)::int AS n FROM mine
                  JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = public.patient_canonical(a.tenant_id, mine.patient_id)
                 WHERE mine.kind = 'plan' GROUP BY pt.id, pt.full_name, pt.mrn ORDER BY pt.full_name, pt.id LIMIT 200) x), '[]'::jsonb))
      FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
     WHERE s.tenant_id = a.tenant_id AND s.id = p_staff);
END
$function$;--> statement-breakpoint

-- N1 (07 "Patient identity"; UU 27/2022 art. 16(2)a, b and 39): Central CS and BC see phone numbers masked, yet they are the ones who call. The number of
-- the patient of a follow-up that is open and theirs (or still nobody's in their own queue); every showing is in the audit log.
CREATE FUNCTION public.followup_phone_show(p_followup uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  f public.followups;
  v_patient uuid;
  v_phone text;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.tenant_actor_lock() x;
  IF a.role NOT IN ('central_cs','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not show the number' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO f FROM public.followups x WHERE x.tenant_id = a.tenant_id AND x.id = p_followup AND (a.branch_id IS NULL OR x.branch_id = a.branch_id)
     AND public.followups_readable(x.tenant_id, x.branch_id, x.rule_code, x.role_queue, x.assignee_staff_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: follow-up not found' USING ERRCODE = 'P0002';
  END IF;
  IF f.state <> 'open' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: followup_closed' USING ERRCODE = '55000';
  END IF;
  IF f.assignee_staff_id IS DISTINCT FROM a.staff_id AND NOT (f.assignee_staff_id IS NULL AND f.role_queue = CASE a.role WHEN 'bc' THEN 'bc' ELSE 'cs' END) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: followup_not_own' USING ERRCODE = '42501';
  END IF;
  IF f.rule_code = 'dormant' AND NOT public.promo_allowed(f.tenant_id, f.patient_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: promo_blocked' USING ERRCODE = '42501';
  END IF;
  v_patient := public.patient_canonical(f.tenant_id, f.patient_id);
  SELECT c.value INTO v_phone FROM public.contact_points c WHERE c.tenant_id = f.tenant_id AND c.patient_id = v_patient AND c.kind = 'phone' AND c.is_primary LIMIT 1;
  PERFORM public.audit_append('clinical_read', 'patient', v_patient, 'success', 'followup_phone_shown', NULL, f.id);
  RETURN v_phone;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.followup_phone_show(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.followup_phone_show(uuid) TO clinic_app;--> statement-breakpoint

-- N2: which visit an "Intake pasien siap" notice is about, for who examines at the branch. No name and nothing clinical.
CREATE FUNCTION public.intake_notice_visits(p_visits uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('doctor','facility_head') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role gets no intake notices' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((
    SELECT jsonb_object_agg(v.id, jsonb_build_object('number', (SELECT public.queue_number(t) FROM public.queue_tickets t WHERE t.tenant_id = v.tenant_id AND t.visit_id = v.id),
                                                     'at', v.checked_in_at, 'timezone', b.timezone))
      FROM public.visits v JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
     WHERE v.tenant_id = a.tenant_id AND v.id = ANY (p_visits) AND public.app_branch_allowed(v.branch_id)
       AND EXISTS (SELECT 1 FROM public.notifications n WHERE n.tenant_id = v.tenant_id AND n.type = 'intake_ready' AND n.subject_id = v.id)), '{}'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.intake_notice_visits(uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.intake_notice_visits(uuid[]) TO clinic_app;--> statement-breakpoint

-- N3. Who can still decide a loss when the owner sent or received the goods: another owner, or a manager of the sending branch, who touched neither end.
CREATE FUNCTION public.transfer_free_owner(t public.depot_transfers) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.staff_roles r JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.staff_id JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                  WHERE r.tenant_id = t.tenant_id AND r.role = 'owner' AND r.staff_id <> t.created_by AND r.staff_id IS DISTINCT FROM t.closed_by
                    AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_free_owner(public.depot_transfers) FROM PUBLIC;--> statement-breakpoint

-- p_not: the manager who already put it forward.
CREATE FUNCTION public.transfer_free_manager(t public.depot_transfers, p_not uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.staff_branches sb JOIN public.staff s ON s.tenant_id = sb.tenant_id AND s.id = sb.staff_id JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                  WHERE sb.tenant_id = t.tenant_id AND sb.branch_id = t.from_branch_id AND sb.role = 'manager' AND sb.staff_id <> t.created_by AND sb.staff_id IS DISTINCT FROM t.closed_by
                    AND sb.staff_id IS DISTINCT FROM p_not AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_free_manager(public.depot_transfers, uuid) FROM PUBLIC;--> statement-breakpoint

-- Whether this person may answer a loss somebody else put forward. Who sent or received the goods may not, except the owner when no other owner is
-- left and, for a loss a manager may approve, no other manager of the sending branch either. A manager never closes a loss of the owner's level.
CREATE FUNCTION public.transfer_loss_decider_ok(d public.depot_transfer_decisions, t public.depot_transfers, p_by uuid, p_as text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (d.level <> 'owner' OR p_as = 'owner')
     AND (p_by <> t.created_by AND p_by IS DISTINCT FROM t.closed_by
          OR p_as = 'owner' AND NOT public.transfer_free_owner(t) AND (d.level = 'owner' OR NOT public.transfer_free_manager(t, d.decided_by)))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.transfer_loss_decider_ok(public.depot_transfer_decisions, public.depot_transfers, uuid, text) FROM PUBLIC;--> statement-breakpoint

-- approval_decides_transfer_loss: 0247_transfer_differences.sql body; the rule above
CREATE OR REPLACE FUNCTION public.approval_decides_transfer_loss(p_approval uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT public.transfer_loss_decider_ok(d, t, public.app_staff_id(), public.app_acting_role())
                     FROM public.approvals ap JOIN public.depot_transfer_decisions d ON d.tenant_id = ap.tenant_id AND d.approval_id = ap.id
                     JOIN public.depot_transfers t ON t.tenant_id = d.tenant_id AND t.id = d.transfer_id
                    WHERE ap.tenant_id = public.app_tenant_id() AND ap.id = p_approval AND ap.type = 'transfer_loss'), false)
$$;--> statement-breakpoint

-- transfer_loss_sync: 0295_outside_review_stock.sql body; the rule above
CREATE OR REPLACE FUNCTION public.transfer_loss_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  d public.depot_transfer_decisions;
BEGIN
  IF NEW.type <> 'transfer_loss' OR NEW.subject_kind <> 'transfer_decision' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO d FROM public.depot_transfer_decisions x WHERE x.tenant_id = NEW.tenant_id AND x.approval_id = NEW.id AND x.state = 'pending_approval' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF NEW.state IN ('approved','rejected') THEN
    IF d.level = 'owner' AND NEW.decided_as <> 'owner' THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: the owner approves this loss' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM public.depot_transfers t WHERE t.tenant_id = d.tenant_id AND t.id = d.transfer_id AND NOT public.transfer_loss_decider_ok(d, t, NEW.decided_by, NEW.decided_as)) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: transfer_involved' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF NEW.state = 'approved' THEN
    UPDATE public.depot_transfer_decisions SET state = 'posted', closed_at = clock_timestamp() WHERE tenant_id = d.tenant_id AND id = d.id RETURNING * INTO d;
    PERFORM public.transfer_decision_post(d, NEW.decided_by, NEW.decided_as);
  ELSIF NEW.state IN ('rejected','cancelled') THEN
    UPDATE public.depot_transfer_decisions SET state = NEW.state, closed_at = clock_timestamp() WHERE tenant_id = d.tenant_id AND id = d.id;
  END IF;
  RETURN NULL;
END
$function$;--> statement-breakpoint

-- transfer_difference_decide: 0251_transfer_difference_repairs.sql body; an owner who sent or received it
CREATE OR REPLACE FUNCTION public.transfer_difference_decide(p_key text, p_difference uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['manager','owner'], 'operations', NULL);
  f public.depot_transfer_differences;
  t public.depot_transfers;
  d public.depot_transfer_decisions;
  s jsonb := public.setting_value_at('SET-43', NULL, clock_timestamp());
  o record;
  x record;
  v_from numeric := public.transfer_part_qty(p ->> 'found_from');
  v_to numeric := public.transfer_part_qty(p ->> 'found_to');
  v_lost numeric := public.transfer_part_qty(p ->> 'lost');
  v_event bigint;
  v_uncosted numeric;
  v_month bigint;
  v_marked boolean;
  v_level text := 'none';
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
BEGIN
  SELECT * INTO f FROM public.depot_transfer_differences y WHERE y.tenant_id = a.tenant_id AND y.id = p_difference;
  IF NOT FOUND OR a.role = 'manager' AND f.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: difference not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR length(btrim(coalesce(p ->> 'reason', ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision_reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO t FROM public.depot_transfers y WHERE y.tenant_id = f.tenant_id AND y.id = f.transfer_id FOR UPDATE; -- one decision of a transfer at a time
  IF a.staff_id IN (t.created_by, t.closed_by) THEN
    IF a.role <> 'owner' OR public.transfer_free_owner(t) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: transfer_involved' USING ERRCODE = '42501';
    ELSIF public.transfer_free_manager(t, NULL) THEN -- N3: the manager puts it forward, the owner answers
      RAISE EXCEPTION 'ERR_FORBIDDEN: transfer_manager_first' USING ERRCODE = '42501';
    ELSIF length(btrim(p ->> 'reason')) < 10 THEN -- nobody else is left: alone, with a reason; it stands in Aktivitas Mencurigakan
      RAISE EXCEPTION 'ERR_INVALID_INPUT: alone_reason' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.depot_transfer_decisions y WHERE y.tenant_id = f.tenant_id AND y.difference_id = f.id AND y.state = 'pending_approval') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: decision_waiting' USING ERRCODE = '55000';
  END IF;
  IF f.kind = 'damaged' AND v_from + v_to > 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: damaged_not_found' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO o FROM public.transfer_difference_left(f);
  IF v_from + v_to + v_lost = 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision_empty' USING ERRCODE = '22023';
  END IF;
  IF v_from + v_to + v_lost > o.quantity THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: more_than_open' USING ERRCODE = '55000';
  END IF;
  IF v_lost > 0 THEN
    SELECT * INTO x FROM public.transfer_decision_values(f, v_from, v_to, v_lost);
    SELECT sum(y.value - coalesce(g.value, 0)) - x.from_value - x.to_value, sum(y.uncosted_qty - coalesce(g.uncosted, 0)) - x.from_uncosted - x.to_uncosted INTO v_event, v_uncosted
      FROM public.depot_transfer_differences y
      LEFT JOIN LATERAL (SELECT sum(z.found_from_value + z.found_to_value) AS value, sum(z.found_from_uncosted + z.found_to_uncosted) AS uncosted
                           FROM public.depot_transfer_decisions z WHERE z.tenant_id = y.tenant_id AND z.difference_id = y.id AND z.state = 'posted') g ON true
     WHERE y.tenant_id = f.tenant_id AND y.transfer_id = f.transfer_id;
    -- What the sending branch lost this month: transfers (counted by the day they were decided) and disposals, waiting ones included, as the monthly limit of stock_dispose (0217)
    v_month := coalesce((SELECT sum(z.lost_value) FROM public.depot_transfer_decisions z
                          WHERE z.tenant_id = f.tenant_id AND z.branch_id = f.branch_id AND z.lost > 0 AND z.state IN ('posted','pending_approval')
                            AND date_trunc('month', public.stock_local_date(f.tenant_id, f.branch_id, z.decided_at)) = date_trunc('month', public.stock_local_date(f.tenant_id, f.branch_id, clock_timestamp()))), 0)
             + coalesce((SELECT sum(z.value_rupiah) FROM public.stock_disposals z
                          WHERE z.tenant_id = f.tenant_id AND z.branch_id = f.branch_id AND z.state IN ('posted','pending_approval')
                            AND date_trunc('month', public.stock_local_date(f.tenant_id, f.branch_id, z.requested_at)) = date_trunc('month', public.stock_local_date(f.tenant_id, f.branch_id, clock_timestamp()))), 0);
    v_marked := EXISTS (SELECT 1 FROM public.depot_transfer_lines y JOIN public.stock_batches b ON b.tenant_id = y.tenant_id AND b.id = y.source_batch_id
                          JOIN public.stock_items i ON i.tenant_id = b.tenant_id AND i.id = b.item_id
                         WHERE y.tenant_id = f.tenant_id AND y.id = f.line_id AND (i.vial_size IS NOT NULL OR i.high_value OR i.toxin));
    v_level := CASE WHEN f.special OR v_event >= (s ->> 'musnah_owner')::bigint THEN 'owner'
                    -- units without a known cost are never "below the limit" (as stock_dispose, 0147)
                    WHEN v_marked OR v_uncosted > 0 OR v_event >= (s ->> 'musnah_kedua_kejadian')::bigint OR v_month + x.lost_value >= (s ->> 'musnah_kedua_bulan')::bigint THEN 'second' ELSE 'none' END;
  END IF;
  IF v_level <> 'none' AND a.role <> 'owner' THEN
    v_approval := public.approval_request('transfer_loss', 'transfer_decision', v_id, btrim(p ->> 'reason'), f.branch_id, x.lost_value);
  END IF;
  d := public.transfer_decision_add(f, v_id, 'decide', v_from, v_to, v_lost, p ->> 'reason', v_level, v_approval, p_key, a.staff_id, a.role);
  IF v_approval IS NULL THEN
    PERFORM public.transfer_decision_post(d, a.staff_id, a.role);
  ELSE
    PERFORM public.audit_append('settings_change', 'depot_transfer', t.id, 'success', 'stock_transfer_loss_asked');
  END IF;
  RETURN jsonb_build_object('id', d.id, 'state', d.state, 'level', d.level);
END
$$;--> statement-breakpoint

-- transfer_case: 0247_transfer_differences.sql body; who decides when the owner was involved
CREATE OR REPLACE FUNCTION public.transfer_case(p_transfer uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  t public.depot_transfers;
  v_money boolean;
  v_involved boolean;
  v_today date;
  v_inbound boolean;
BEGIN
  SELECT * INTO t FROM public.depot_transfers x WHERE x.tenant_id = a.tenant_id AND x.id = p_transfer AND x.kind = 'inter';
  IF NOT FOUND OR NOT public.transfer_readable(t.tenant_id, t.from_branch_id, t.to_branch_id) OR a.role IN ('manager','pharmacist') AND a.branch_id NOT IN (t.from_branch_id, t.to_branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: transfer not found' USING ERRCODE = 'P0002';
  END IF;
  v_money := public.stock_cost_readable(t.tenant_id, t.from_branch_id) OR public.stock_cost_readable(t.tenant_id, t.to_branch_id);
  v_involved := a.staff_id IN (t.created_by, t.closed_by);
  v_today := public.stock_local_date(t.tenant_id, t.from_branch_id, clock_timestamp());
  v_inbound := a.role = 'purchasing' OR a.role = 'pharmacist' AND a.branch_id = t.to_branch_id;
  RETURN public.transfer_json(t) || jsonb_build_object('money', v_money, 'today', v_today, 'involved', v_involved,
    'closed_by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id = t.closed_by),
    'can_receive', t.state = 'sent' AND v_inbound,
    'can_cancel', t.state = 'sent' AND (a.role = 'purchasing' OR a.role = 'pharmacist' AND a.branch_id = t.from_branch_id),
    'can_decide', t.state = 'received' AND (NOT v_involved AND (a.role = 'owner' OR a.role = 'manager' AND a.branch_id = t.from_branch_id)
                                            OR v_involved AND a.role = 'owner' AND NOT public.transfer_free_owner(t) AND NOT public.transfer_free_manager(t, NULL)),
    'alone', v_involved AND a.role = 'owner' AND NOT public.transfer_free_owner(t) AND NOT public.transfer_free_manager(t, NULL),
    'decided_by', CASE WHEN public.transfer_free_owner(t) THEN 'owner' WHEN public.transfer_free_manager(t, NULL) THEN 'manager' END,
    'can_handle', t.state = 'received' AND a.role = 'pharmacist' AND a.branch_id = t.to_branch_id,
    'can_move', a.role = 'owner', 'can_note', t.state <> 'cancelled' AND a.role IN ('pharmacist','purchasing'),
    'medicine', coalesce((SELECT jsonb_agg(l.id) FROM public.depot_transfer_lines l JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
                           WHERE l.tenant_id = t.tenant_id AND l.transfer_id = t.id AND public.stock_item_medicine(i)), '[]'::jsonb),
    'cold', EXISTS (SELECT 1 FROM public.depot_transfer_lines l JOIN public.stock_items i ON i.tenant_id = l.tenant_id AND i.id = l.item_id
                     WHERE l.tenant_id = t.tenant_id AND l.transfer_id = t.id AND i.storage = 'dingin'),
    'depots', CASE WHEN t.state = 'sent' AND v_inbound THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) ORDER BY x.is_default DESC, x.name, x.id)
                 FROM public.depots x WHERE x.tenant_id = t.tenant_id AND x.branch_id = t.to_branch_id AND x.active AND x.kind <> 'ruang'), '[]'::jsonb) ELSE '[]'::jsonb END,
    'witnesses', CASE WHEN t.state = 'received' AND a.role = 'pharmacist' AND a.branch_id = t.to_branch_id THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
                 FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id <> a.staff_id AND public.stock_witness_ok(s.tenant_id, t.to_branch_id, s.id)), '[]'::jsonb) ELSE '[]'::jsonb END,
    'receipt', (SELECT jsonb_build_object('labels_checked', r.labels_checked, 'temperature', r.temperature, 'reason', r.reason, 'due_on', r.due_on, 'received_at', r.received_at)
                  FROM public.depot_transfer_receipts r WHERE r.tenant_id = t.tenant_id AND r.transfer_id = t.id),
    'request', (SELECT jsonb_build_object('id', q.id, 'shortage', q.shortage, 'request_no', q.request_no, 'requested_on', q.requested_on, 'pharmacist_name', q.pharmacist_name, 'recorded_at', q.recorded_at,
                         'recorded_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = q.tenant_id AND s.id = q.recorded_by))
                  FROM public.depot_transfer_requests q WHERE q.tenant_id = t.tenant_id AND q.transfer_id = t.id ORDER BY q.recorded_at DESC, q.id DESC LIMIT 1),
    'papers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'purpose', p.purpose, 'subject_id', p.subject_id, 'file_name', p.file_name, 'uploaded_at', p.uploaded_at) ORDER BY p.uploaded_at, p.id)
                          FROM public.depot_transfer_papers p WHERE p.tenant_id = t.tenant_id AND p.transfer_id = t.id), '[]'::jsonb),
    'differences', coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'line_id', f.line_id, 'kind', f.kind, 'quantity', f.quantity, 'special', f.special, 'open', o.quantity,
                         'value', CASE WHEN v_money THEN f.value END, 'uncosted', f.uncosted_qty > 0, 'waiting', EXISTS (SELECT 1 FROM public.depot_transfer_decisions w WHERE w.tenant_id = f.tenant_id AND w.difference_id = f.id AND w.state = 'pending_approval'),
                         'decisions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'found_from', d.found_from, 'found_to', d.found_to, 'lost', d.lost, 'lost_value', CASE WHEN v_money THEN d.lost_value END,
                                       'reason', d.reason, 'level', d.level, 'state', d.state, 'approval_id', d.approval_id, 'at', coalesce(d.closed_at, d.decided_at),
                                       'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.decided_by),
                                       'answer', (SELECT ap.decision_reason FROM public.approvals ap WHERE ap.tenant_id = d.tenant_id AND ap.id = d.approval_id),
                                       'bearer', CASE WHEN d.lost > 0 AND d.state = 'posted' THEN public.transfer_loss_bearer(d.tenant_id, d.id) END,
                                       'moved', (SELECT jsonb_build_object('reason', m.reason, 'at', m.moved_at) FROM public.depot_transfer_loss_moves m WHERE m.tenant_id = d.tenant_id AND m.decision_id = d.id ORDER BY m.seq DESC LIMIT 1),
                                       'disposal', (SELECT jsonb_build_object('at', x.disposed_at, 'packaging_destroyed', x.packaging_destroyed, 'handler', x.handler_name, 'handover_no', x.handover_no,
                                                       'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.disposed_by),
                                                       'witness', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.witness_id))
                                                      FROM public.depot_transfer_disposals x WHERE x.tenant_id = d.tenant_id AND x.decision_id = d.id)) ORDER BY d.decided_at, d.id)
                                     FROM public.depot_transfer_decisions d WHERE d.tenant_id = f.tenant_id AND d.difference_id = f.id), '[]'::jsonb)) ORDER BY f.line_id, f.kind)
                       FROM public.depot_transfer_differences f CROSS JOIN LATERAL public.transfer_difference_left(f) o WHERE f.tenant_id = t.tenant_id AND f.transfer_id = t.id), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- 51 (rule 33): only an owner answers the shortage of an undone merge, and nobody answers their own request. The only owner who undid the merge as records
-- officer was stuck. He may answer it with a reason of at least ten characters, for this kind only, and while there is no other active owner.
ALTER TABLE public.approvals DROP CONSTRAINT approvals_maker_checker_check;--> statement-breakpoint
ALTER TABLE public.approvals ADD CONSTRAINT approvals_maker_checker_check CHECK ("approvals"."decided_by" is null or "approvals"."decided_by" <> "approvals"."requested_by" or "approvals"."state" = 'cancelled'
          or ("approvals"."owner_self" and "approvals"."requested_as" = 'owner' and "approvals"."decided_as" = 'owner' and length(btrim("approvals"."decision_reason")) >= 10)
          or ("approvals"."type" = 'merge_shortage' and "approvals"."decided_as" = 'owner' and coalesce(length(btrim("approvals"."decision_reason")), 0) >= 10));--> statement-breakpoint

CREATE FUNCTION public.approval_owner_alone(p_approval uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.approvals ap
                  WHERE ap.tenant_id = public.app_tenant_id() AND ap.id = p_approval AND ap.type = 'merge_shortage' AND ap.state = 'pending'
                    AND ap.requested_by = public.app_staff_id() AND public.app_acting_role() = 'owner'
                    AND NOT EXISTS (SELECT 1 FROM public.staff_roles r JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.staff_id JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                                     WHERE r.tenant_id = ap.tenant_id AND r.role = 'owner' AND r.staff_id <> ap.requested_by AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.approval_owner_alone(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.approval_owner_alone(uuid) TO clinic_app;--> statement-breakpoint

-- approval_decide: 0055_service_master.sql body; the only owner and the shortage of his own undone merge
CREATE OR REPLACE FUNCTION public.approval_decide(p_approval uuid, p_approve boolean, p_reason text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  ap public.approvals;
  t public.approval_types;
  v_tenant_draft boolean;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  SELECT * INTO ap FROM public.approvals WHERE tenant_id = a.tenant_id AND id = p_approval FOR UPDATE;
  v_tenant_draft := FOUND AND public.approval_is_tenant_setting_draft(a.tenant_id, p_approval);
  -- What the caller cannot read (approvals_read) does not exist for it: no state, no
  -- existence leak (TD-51). A tenant-scope clinical draft is readable by every facility head.
  IF NOT FOUND OR NOT (a.role = 'owner'
                       OR a.role IN ('manager','facility_head','records_officer') AND public.app_branch_allowed(ap.branch_id)
                       OR a.role = 'facility_head' AND v_tenant_draft
                       OR a.role = 'pharmacist' AND ap.type = 'catalog_materials_review'
                       OR ap.requested_by = a.staff_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: approval not found' USING ERRCODE = 'P0002';
  END IF;
  IF ap.requested_by = a.staff_id AND NOT (ap.type = 'merge_shortage' AND (public.approval_owner_alone(ap.id) OR ap.state <> 'pending' AND ap.decided_by = a.staff_id)) THEN
    RAISE EXCEPTION 'ERR_APPROVER_IS_REQUESTER: the requester cannot decide their own request' USING ERRCODE = 'P0422';
  END IF;
  SELECT * INTO t FROM public.approval_types WHERE key = ap.type;
  IF NOT a.role = ANY (t.approver_roles) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not decide this approval' USING ERRCODE = '42501';
  END IF;
  -- D2: the owner is only the fallback for clinical drafts.
  -- A facility head who drafted it cannot decide it, so they do not count (no deadlock).
  IF ap.type IN ('setting_change_fh','catalog_clinical_review') AND a.role = 'owner' AND public.approval_fh_available(a.tenant_id, p_approval, ap.requested_by) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a facility head decides this draft' USING ERRCODE = '42501';
  END IF;
  -- DEC-047 (2): a pharmacist decides the materials review; the facility head or the owner only
  -- while no pharmacist other than the requester could.
  IF ap.type = 'catalog_materials_review' AND a.role IN ('facility_head','owner') AND public.approval_ph_available(p_approval) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a pharmacist decides this review' USING ERRCODE = '42501';
  END IF;
  IF ap.state <> 'pending' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: approval already decided' USING ERRCODE = '55000';
  END IF;
  IF length(coalesce(p_reason, '')) > 500 THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: reason over 500 characters' USING ERRCODE = '22023';
  END IF;
  IF p_approve IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a decision must approve or reject' USING ERRCODE = '22023';
  END IF;
  IF NOT p_approve AND length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a rejection needs a reason' USING ERRCODE = '22023';
  END IF;
  IF ap.requested_by = a.staff_id AND length(btrim(coalesce(p_reason, ''))) < 10 THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: alone_reason' USING ERRCODE = '22023';
  END IF;
  UPDATE public.approvals
     SET state = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         decided_by = a.staff_id, decided_as = a.role, decided_at = now(), decision_reason = NULLIF(btrim(p_reason), '')
   WHERE tenant_id = a.tenant_id AND id = p_approval;
  PERFORM public.audit_append('approval', 'approval', p_approval, 'success',
                              CASE WHEN p_approve THEN 'approval_approved' ELSE 'approval_rejected' END);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (ap.branch_id, 'ApprovalDecided', 'approval', p_approval,
          jsonb_build_object('approval_type', ap.type, 'outcome', CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
                             'subject_kind', ap.subject_kind, 'subject_id', ap.subject_id));
  RETURN CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END;
END
$function$;--> statement-breakpoint

-- audit_unusual_rows: 0284_listed_price.sql body; medicine before payment, and what an owner decided alone
CREATE OR REPLACE FUNCTION public.audit_unusual_rows(t uuid, p_from date, p_to date, p_branch uuid)
RETURNS TABLE (kind text, id uuid, at timestamptz, branch_id uuid, amount bigint, by_id uuid, by_role text, ok_id uuid, ok_role text, reason text, marks text[], subject text, subject_id uuid, small boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp SET jit = off AS $$
  WITH w AS (SELECT (p_from - 1)::timestamp AT TIME ZONE 'UTC' AS lo, (p_to + 2)::timestamp AT TIME ZONE 'UTC' AS hi),
  x AS (
    SELECT 'manual_discount' AS kind, l.id, i.issued_at AS at, l.branch_id, l.discount AS amount, coalesce(ap.requested_by, i.issued_by) AS by_id, coalesce(ap.requested_as, i.issued_as) AS by_role,
           ap.decided_by AS ok_id, ap.decided_as AS ok_role, coalesce(ap.request_reason, ap.decision_reason,
             (SELECT public.discount_reason_text(t, dr.reason, dr.note, dr.original_line_id, dr.waives_fee) FROM public.line_discount_reasons dr WHERE dr.tenant_id = t AND dr.invoice_line_id = l.id)) AS reason,
           CASE WHEN l.discount = l.unit_price * l.quantity THEN ARRAY['free'] WHEN l.discount * 2 >= l.unit_price * l.quantity THEN ARRAY['half'] ELSE '{}' END AS marks, 'invoice' AS subject, i.id AS subject_id, false AS small
      FROM w, public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id LEFT JOIN public.approvals ap ON ap.tenant_id = l.tenant_id AND ap.id = l.discount_approval_id
     WHERE i.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi AND l.discount_kind = 'manual' AND l.discount > 0
    UNION ALL
    -- the lower price of a printed list (0284): nobody approved it, so the owner sees what was charged less
    SELECT 'listed_price', x.id, i.issued_at, x.branch_id, (x.system_price - x.listed_price) * l.quantity, x.created_by, x.created_as, NULL, NULL, x.note, '{}', 'invoice', i.id, false
      FROM w, public.line_listed_prices x JOIN public.invoice_lines l ON l.tenant_id = x.tenant_id AND l.id = x.invoice_line_id JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
     WHERE x.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi
    UNION ALL
    -- billed at Rp0 without a discount: worth its catalog price. One made free by a discount or a promo code is listed as that, with the mark 'free'
    SELECT 'free_treatment', l.id, i.issued_at, l.branch_id, (cv.normal_price * l.quantity)::bigint, i.issued_by, i.issued_as, NULL, NULL, NULL, '{}', 'invoice', i.id, false
      FROM w, public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
     WHERE i.tenant_id = t AND i.state = 'issued' AND i.issued_at >= w.lo AND i.issued_at < w.hi AND ci.kind = 'service' AND l.line_total = 0 AND l.discount_kind IS NULL AND l.substitution_id IS NULL
    UNION ALL
    -- started without a bill for a complaint or an incident (P06); it needed no approval
    SELECT 'free_treatment', f.id, e.started_at, f.branch_id, f.value, f.marked_by, f.marked_as, NULL, NULL, NULL, ARRAY['care'], 'visit', f.visit_id, false
      FROM w, public.visit_free_items f JOIN public.treatment_executions e ON e.tenant_id = f.tenant_id AND e.visit_id = f.visit_id AND e.plan_item_id = f.plan_item_id
     WHERE f.tenant_id = t AND f.withdrawn_at IS NULL AND e.started_at >= w.lo AND e.started_at < w.hi
    UNION ALL
    SELECT 'void', i.id, i.voided_at, i.branch_id, (SELECT coalesce(sum(l.line_total), 0)::bigint FROM public.invoice_lines l WHERE l.tenant_id = t AND l.invoice_id = i.id),
           ap.requested_by, ap.requested_as, ap.decided_by, ap.decided_as, ap.request_reason, '{}', 'invoice', i.id, false
      FROM w, public.invoices i LEFT JOIN public.approvals ap ON ap.tenant_id = i.tenant_id AND ap.id = i.void_approval_id
     WHERE i.tenant_id = t AND i.state = 'void' AND i.voided_at >= w.lo AND i.voided_at < w.hi
    UNION ALL
    SELECT 'refund', r.id, r.paid_at, r.branch_id, r.amount, r.requested_by, r.requested_as, ap.decided_by, ap.decided_as, r.reason,
           CASE WHEN r.delivered THEN ARRAY['delivered'] ELSE '{}'::text[] END
           -- another method than the bill was paid with; money that came from the patient's balance names none
           || CASE WHEN r.cause IS NULL AND r.paid_method IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.payment_allocations pa WHERE pa.tenant_id = t AND pa.invoice_line_id = r.invoice_line_id AND NOT pa.is_simulated AND pa.method = r.paid_method)
                    AND EXISTS (SELECT 1 FROM public.payment_allocations pa WHERE pa.tenant_id = t AND pa.invoice_line_id = r.invoice_line_id AND NOT pa.is_simulated) THEN ARRAY['other_method'] ELSE '{}'::text[] END, 'refund', r.id, false
      FROM w, public.refunds r LEFT JOIN public.approvals ap ON ap.tenant_id = r.tenant_id AND ap.id = r.approval_id
     WHERE r.tenant_id = t AND r.state = 'paid' AND r.kind IS DISTINCT FROM 'balance' AND r.paid_at >= w.lo AND r.paid_at < w.hi
    UNION ALL
    SELECT 'balance_payout', r.id, r.paid_at, r.branch_id, r.amount, r.requested_by, r.requested_as, ap.decided_by, ap.decided_as, r.reason, '{}', 'refund', r.id, false
      FROM w, public.refunds r LEFT JOIN public.approvals ap ON ap.tenant_id = r.tenant_id AND ap.id = r.approval_id
     WHERE r.tenant_id = t AND r.state = 'paid' AND r.kind = 'balance' AND r.paid_at >= w.lo AND r.paid_at < w.hi
    UNION ALL
    SELECT 'balance_payout', b.id, b.created_at, b.branch_id, -b.amount, b.created_by, b.created_as, NULL, NULL, b.reason, '{}', NULL, NULL, false
      FROM w, public.balance_entries b
     WHERE b.tenant_id = t AND b.kind = 'cash_refund' AND b.created_at >= w.lo AND b.created_at < w.hi
       AND NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = t AND r.cash_entry_id = b.id)
    UNION ALL
    SELECT 'write_off', o.id, o.created_at, o.branch_id, o.amount, o.requested_by, NULL, o.approved_by, NULL, o.reason, '{}', 'receivable', o.receivable_id, false
      FROM w, public.write_offs o WHERE o.tenant_id = t AND o.created_at >= w.lo AND o.created_at < w.hi
    UNION ALL
    SELECT 'stock_variance', m.id, m.created_at, m.branch_id, CASE WHEN v.uncosted_qty = 0 THEN abs(v.value) END, c.started_by, c.started_as, ap.decided_by, ap.decided_as, c.reason,
           ARRAY[CASE WHEN m.quantity < 0 THEN 'short' ELSE 'surplus' END], 'stock_count', c.id, false
      FROM w, public.stock_movements m JOIN public.stock_counts c ON c.tenant_id = m.tenant_id AND c.id = m.source_id
      JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
     WHERE m.tenant_id = t AND m.kind = 'adjust' AND m.source_kind = 'stock_count' AND m.created_at >= w.lo AND m.created_at < w.hi
    UNION ALL
    SELECT 'released_unpaid', r.id, r.released_at, r.branch_id,
           coalesce((SELECT l.line_total FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued' WHERE l.tenant_id = t AND l.plan_item_id = r.plan_item_id ORDER BY l.created_at, l.id LIMIT 1),
                    (SELECT p.qty * coalesce((SELECT bp.price FROM public.branch_prices bp WHERE bp.tenant_id = t AND bp.branch_id = r.branch_id AND bp.item_id = cv.item_id AND bp.state = 'active' AND bp.effective_from <= r.released_at
                                               ORDER BY bp.effective_from DESC LIMIT 1), cv.normal_price)
                       FROM public.plan_items p JOIN public.catalog_versions cv ON cv.tenant_id = p.tenant_id AND cv.id = p.catalog_version_id WHERE p.tenant_id = t AND p.id = r.plan_item_id)),
           r.released_by, r.released_as, r.authorized_by, NULL, NULL, '{}', 'visit', r.visit_id, false
      FROM w, public.addition_releases r WHERE r.tenant_id = t AND r.released_at >= w.lo AND r.released_at < w.hi
    UNION ALL
    -- medicine out of the pharmacy before its bill was paid (0232). The reason can be clinical, so only its kind is told
    SELECT 'medicine_unpaid', r.id, r.released_at, r.branch_id,
           coalesce((SELECT sum(l.line_total)::bigint FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued' WHERE l.tenant_id = t AND l.dispensing_id = r.dispensing_id),
                    (SELECT (ceil(d.quantity) * coalesce((SELECT bp.price FROM public.branch_prices bp WHERE bp.tenant_id = t AND bp.branch_id = r.branch_id AND bp.item_id = si.catalog_item_id AND bp.state = 'active' AND bp.effective_from <= r.released_at
                                                           ORDER BY bp.effective_from DESC LIMIT 1), cv.normal_price))::bigint
                       FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
                       JOIN public.catalog_versions cv ON cv.tenant_id = si.tenant_id AND cv.item_id = si.catalog_item_id AND cv.state = 'active' WHERE d.tenant_id = t AND d.id = r.dispensing_id)),
           r.released_by, r.released_as, NULL, NULL, NULL, ARRAY[CASE r.kind WHEN 'safety' THEN 'safety' ELSE 'complaint' END], NULL, NULL, false
      FROM w, public.dispensing_releases r WHERE r.tenant_id = t AND r.released_at >= w.lo AND r.released_at < w.hi
    UNION ALL
    -- money an owner decided about their own work, because nobody else was left (N3, 51)
    SELECT 'own_decision', d.id, coalesce(d.closed_at, d.decided_at), d.branch_id, CASE WHEN d.lost_uncosted = 0 THEN d.lost_value END, d.decided_by, d.decided_as, ap.decided_by, ap.decided_as, d.reason, ARRAY['transfer'], 'transfer', d.transfer_id, false
      FROM w, public.depot_transfer_decisions d JOIN public.depot_transfers tr ON tr.tenant_id = d.tenant_id AND tr.id = d.transfer_id LEFT JOIN public.approvals ap ON ap.tenant_id = d.tenant_id AND ap.id = d.approval_id
     WHERE d.tenant_id = t AND d.kind = 'decide' AND d.lost > 0 AND d.state = 'posted' AND coalesce(ap.decided_by, d.decided_by) IN (tr.created_by, tr.closed_by)
       AND coalesce(d.closed_at, d.decided_at) >= w.lo AND coalesce(d.closed_at, d.decided_at) < w.hi
    UNION ALL
    SELECT 'own_decision', s.id, ap.decided_at, s.branch_id, s.amount, ap.requested_by, ap.requested_as, ap.decided_by, ap.decided_as, ap.decision_reason, ARRAY['merge'], NULL, NULL, false
      FROM w, public.patient_merge_shortages s JOIN public.approvals ap ON ap.tenant_id = s.tenant_id AND ap.id = s.approval_id
     WHERE s.tenant_id = t AND ap.state IN ('approved','rejected') AND ap.requested_by = ap.decided_by AND ap.decided_at >= w.lo AND ap.decided_at < w.hi
    UNION ALL
    SELECT 'deposit_exception', d.id, d.decided_at, d.branch_id, d.amount, coalesce(c.confirmed_by, d.decided_by), coalesce(c.confirmed_as, d.decided_as), NULL, NULL, coalesce(c.reason, d.decision_note, ap.state_reason),
           ARRAY[CASE WHEN coalesce(c.cause, ap.cancel_cause) = 'doctor' THEN 'doctor' ELSE 'clinic' END], NULL, NULL, false
      FROM w, public.booking_deposits d JOIN public.appointments ap ON ap.tenant_id = d.tenant_id AND ap.id = d.appointment_id
      LEFT JOIN public.deposit_claims c ON c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.confirmed_at IS NOT NULL
     WHERE d.tenant_id = t AND d.decision_code IN ('clinic_cancel','clinic_refund','visit_stopped') AND c.cause IS DISTINCT FROM 'declined' AND d.decided_at >= w.lo AND d.decided_at < w.hi
    UNION ALL
    SELECT 'deposit_exception', x.id, x.decided_at, x.branch_id, x.amount, x.decided_by, x.decided_as, NULL, NULL, x.reason, ARRAY['corrected'], NULL, NULL, false
      FROM w, public.deposit_corrections x WHERE x.tenant_id = t AND x.decided_at >= w.lo AND x.decided_at < w.hi
    UNION ALL
    -- the count a shift was settled with, or its last one. A blind first count (0197) is replaced by the one after it, but the difference the reviewer decides
    -- (amount_rupiah) keeps the larger one: a recount that fits does not take the first difference off this list. small: within SET-13, only in the totals
    SELECT 'cash_difference', c.id, c.counted_at, c.branch_id, d.amount, c.counted_by, c.counted_as, CASE WHEN ap.state = 'approved' THEN ap.decided_by END, CASE WHEN ap.state = 'approved' THEN ap.decided_as END, c.reason,
           CASE WHEN c.counted_cash < c.expected_cash THEN ARRAY['short'] WHEN c.counted_cash > c.expected_cash THEN ARRAY['surplus'] ELSE '{}'::text[] END
           || CASE WHEN d.amount > abs(c.counted_cash - c.expected_cash) THEN ARRAY['recounted'] ELSE '{}'::text[] END
           || CASE WHEN ap.state = 'rejected' THEN ARRAY['rejected'] ELSE '{}'::text[] END, 'shift', c.shift_id, d.amount <= c.threshold
      FROM w, public.cash_shift_counts c LEFT JOIN public.approvals ap ON ap.tenant_id = c.tenant_id AND ap.id = c.approval_id
      CROSS JOIN LATERAL (SELECT greatest(abs(c.counted_cash - c.expected_cash), coalesce(ap.amount_rupiah, 0)) AS amount) d
     WHERE c.tenant_id = t AND d.amount > 0 AND c.counted_at >= w.lo AND c.counted_at < w.hi
       AND NOT EXISTS (SELECT 1 FROM public.cash_shift_counts n WHERE n.tenant_id = t AND n.shift_id = c.shift_id AND n.seq > c.seq)
    UNION ALL
    SELECT 'promo', u.id, u.consumed_at, u.branch_id, u.discount, i.issued_by, i.issued_as, NULL, NULL, (SELECT 'Kode ' || pc.code FROM public.promo_codes pc WHERE pc.tenant_id = t AND pc.id = u.promo_id),
           CASE WHEN EXISTS (SELECT 1 FROM public.invoice_lines l WHERE l.tenant_id = t AND l.id = u.invoice_line_id AND l.line_total = 0) THEN ARRAY['free'] ELSE '{}' END, 'invoice', i.id, false
      FROM w, public.promo_usages u JOIN public.invoices i ON i.tenant_id = u.tenant_id AND i.id = u.invoice_id
     WHERE u.tenant_id = t AND u.state = 'consumed' AND u.consumed_at >= w.lo AND u.consumed_at < w.hi
    UNION ALL
    SELECT 'sample', s.id, s.recorded_at, s.branch_id, (SELECT CASE WHEN bool_and(v.uncosted_qty = 0) THEN abs(sum(v.value))::bigint END FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
                                                          WHERE m.tenant_id = t AND m.source_kind = 'stock_sample' AND m.source_id = s.id),
           s.recorded_by, s.recorded_as, NULL, NULL, s.note, '{}', NULL, NULL, false
      FROM w, public.stock_samples s WHERE s.tenant_id = t AND s.recorded_at >= w.lo AND s.recorded_at < w.hi
    UNION ALL
    -- visit_close refuses a visit with unbilled work, so what is left unbilled is still open the day after
    SELECT 'unbilled_visit', v.id, v.checked_in_at, v.branch_id, NULL, v.checked_in_by, NULL, NULL, NULL, NULL, '{}', 'visit', v.id, false
      FROM w, public.visits v
     WHERE v.tenant_id = t AND v.closed_at IS NULL AND v.checked_in_at >= w.lo AND v.checked_in_at < w.hi AND public.tax_local_date(t, v.checked_in_at, v.branch_id) < public.tax_local_date(t, clock_timestamp(), v.branch_id)
       AND (public.treatment_unbilled_counted(v) OR public.addition_unbilled_counted(t, v.id) OR public.product_unbilled(t, v.id, true)))
  SELECT x.kind, x.id, x.at, x.branch_id, x.amount, x.by_id, x.by_role, x.ok_id, x.ok_role, x.reason, x.marks, x.subject, x.subject_id, x.small
    FROM x WHERE (p_branch IS NULL OR x.branch_id = p_branch) AND public.tax_local_date(t, x.at, x.branch_id) BETWEEN p_from AND p_to
$$;--> statement-breakpoint

-- catalog_norm: 0054_catalog.sql body; a browser sends CR LF, a file or an import LF: one line break
CREATE OR REPLACE FUNCTION public.catalog_norm(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT NULLIF(btrim(replace(replace(p, E'\r\n', E'\n'), E'\r', E'\n')), '')
$$;--> statement-breakpoint

-- catalog_publish: 0277_deposit_hold_terms.sql body; an older aftercare text with CR LF is not a change either
CREATE OR REPLACE FUNCTION public.catalog_publish(p_item uuid, p_kind text, p_code text, p_fields jsonb, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v_item uuid := p_item;
  v_kind text;
  cur public.catalog_versions;
  src public.catalog_versions;
  v_formula jsonb;
  v_category text;
  v_prep integer;
  v_treat integer;
  v_buffer integer;
  v_online boolean;
  v_aftercare text;
  v_recall integer;
  v_resources jsonb;
  v_elig jsonb;
  v_cur_elig jsonb;
  v_kept uuid[];
  v_floor integer;
  e jsonb;
  v_next integer;
  v_clinical boolean;
  v_materials boolean;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
  v_mapproval uuid;
  v_state text;
  f jsonb := coalesce(p_fields, '{}'::jsonb);
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not publish catalog versions' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(f) <> 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: fields must be an object' USING ERRCODE = '22023';
  END IF;
  IF v_item IS NULL THEN
    IF p_kind IS NULL OR p_code IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: a new item needs a kind and a code' USING ERRCODE = '22023';
    END IF;
    BEGIN
      INSERT INTO public.catalog_items (tenant_id, kind, code, created_by) VALUES (a.tenant_id, p_kind, upper(btrim(p_code)), a.staff_id)
      RETURNING id, kind INTO v_item, v_kind;
    EXCEPTION
      WHEN unique_violation THEN RAISE EXCEPTION 'ERR_VERSION_CONFLICT: code already used' USING ERRCODE = '23505';
      WHEN check_violation THEN RAISE EXCEPTION 'ERR_INVALID_INPUT: kind or code not allowed' USING ERRCODE = '22023';
    END;
  ELSE
    SELECT kind INTO v_kind FROM public.catalog_items WHERE tenant_id = a.tenant_id AND id = v_item FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: catalog item not found' USING ERRCODE = 'P0002';
    END IF;
    IF EXISTS (SELECT 1 FROM public.catalog_versions WHERE tenant_id = a.tenant_id AND item_id = v_item AND state = 'pending_review') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: catalog_review_pending' USING ERRCODE = '55000';
    END IF;
  END IF;
  SELECT * INTO cur FROM public.catalog_versions WHERE tenant_id = a.tenant_id AND item_id = v_item AND state = 'active';
  -- The carry-forward source: the active version, else the latest (a first version rejected or
  -- withdrawn, corrected from the latest one). Never the gate baseline (that is cur only).
  SELECT * INTO src FROM public.catalog_versions WHERE tenant_id = a.tenant_id AND item_id = v_item
   ORDER BY (state = 'active') DESC, version DESC LIMIT 1;
  SELECT coalesce(max(version), 0) + 1 INTO v_next FROM public.catalog_versions WHERE tenant_id = a.tenant_id AND item_id = v_item;
  BEGIN
    -- An omitted recipe keeps the source's; an explicit [] clears it.
    v_formula := CASE WHEN f ? 'material_formula' THEN f -> 'material_formula' ELSE coalesce(src.material_formula, '[]'::jsonb) END;
    IF jsonb_typeof(v_formula) <> 'array' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: material formula must be a list' USING ERRCODE = '22023';
    END IF;
    IF jsonb_array_length(v_formula) > 50 OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(v_formula) x
          WHERE jsonb_typeof(x) <> 'object' OR jsonb_typeof(x -> 'material') IS DISTINCT FROM 'string'
             OR jsonb_typeof(x -> 'qty') IS DISTINCT FROM 'number' OR jsonb_typeof(x -> 'unit') IS DISTINCT FROM 'string') THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: material formula rows need material, qty and unit' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_formula) x
                WHERE length(btrim(x ->> 'material')) NOT BETWEEN 1 AND 120 OR (x ->> 'qty')::numeric <= 0
                   OR (x ->> 'qty')::numeric > 100000 OR length(btrim(x ->> 'unit')) NOT BETWEEN 1 AND 16) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: material formula rows need material, qty > 0 and unit' USING ERRCODE = '22023';
    END IF;
    IF v_kind <> 'service' THEN
      IF f ?| ARRAY['category','prep_min','treatment_min','buffer_min','online_bookable','aftercare_text','resources','eligibility','recall_after_days'] THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: service fields are for services only' USING ERRCODE = '22023';
      END IF;
      v_online := false;
      v_recall := NULL;
      v_resources := '[]'::jsonb;
      v_elig := '[]'::jsonb;
    ELSE
      v_category := CASE WHEN f ? 'category' THEN NULLIF(f ->> 'category', '') ELSE src.category END;
      IF v_category IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.delegation_floor d WHERE d.category = v_category) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: category not allowed' USING ERRCODE = '22023';
      END IF;
      v_prep := coalesce((f ->> 'prep_min')::integer, src.prep_min, 10);
      v_treat := coalesce((f ->> 'treatment_min')::integer, src.treatment_min, 30);
      v_buffer := coalesce((f ->> 'buffer_min')::integer, src.buffer_min, 10);
      v_online := coalesce((f ->> 'online_bookable')::boolean, src.online_bookable, false);
      v_aftercare := CASE WHEN f ? 'aftercare_text' THEN public.catalog_norm(f ->> 'aftercare_text') ELSE src.aftercare_text END;
      -- GAP-10 (0178): an omitted recall carries forward; an explicit null turns it off (bounds: the column check).
      v_recall := CASE WHEN f ? 'recall_after_days' THEN (f ->> 'recall_after_days')::integer ELSE src.recall_after_days END;
      IF f ? 'resources' THEN
        IF jsonb_typeof(f -> 'resources') <> 'array' OR jsonb_array_length(f -> 'resources') > 20 THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: resources must be a list of at most 20' USING ERRCODE = '22023';
        END IF;
        v_resources := (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', x ->> 'kind', 'code', x ->> 'code',
                                                                    'required', coalesce((x ->> 'required')::boolean, true))
                                                  ORDER BY x ->> 'kind', x ->> 'code'), '[]'::jsonb)
                          FROM jsonb_array_elements(f -> 'resources') x);
      ELSE
        v_resources := coalesce((SELECT jsonb_agg(jsonb_build_object('kind', r.kind, 'code', r.code, 'required', r.required) ORDER BY r.kind, r.code)
                                   FROM public.service_resources r WHERE r.tenant_id = a.tenant_id AND r.version_id = src.id), '[]'::jsonb);
      END IF;
      IF f ? 'eligibility' THEN
        IF jsonb_typeof(f -> 'eligibility') <> 'array' OR jsonb_array_length(f -> 'eligibility') > 50 THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: eligibility must be a list of at most 50' USING ERRCODE = '22023';
        END IF;
        v_elig := (SELECT coalesce(jsonb_agg(jsonb_build_object('role', NULLIF(x ->> 'role', ''), 'staff_id', lower(NULLIF(x ->> 'staff_id', '')), 'mode', x ->> 'mode')
                                             ORDER BY NULLIF(x ->> 'role', ''), lower(NULLIF(x ->> 'staff_id', '')), x ->> 'mode'), '[]'::jsonb)
                     FROM jsonb_array_elements(f -> 'eligibility') x);
      ELSE
        v_elig := coalesce((SELECT jsonb_agg(jsonb_build_object('role', e.role, 'staff_id', e.staff_id::text, 'mode', e.mode)
                                   ORDER BY e.role, e.staff_id::text, e.mode)
                         FROM public.service_staff_eligibility e WHERE e.tenant_id = a.tenant_id AND e.version_id = src.id), '[]'::jsonb);
      END IF;
      -- W4 fix A (HYG-AUDIT-6 / 0151, REVIEW-W4-org H1 + R-M1; review W4-fixA L1): a manager reads only the staff of its own
      -- branches (staff_manager_visible), so its form neither shows nor posts a named row for anyone else. Those rows are never
      -- the manager's to set. A posted row for a staff member the manager cannot read is refused (other_branch_eligibility)
      -- unless it repeats a row of the carry-forward source exactly (a manager neither adds nor changes one); every such row of
      -- the source that catalog_eligibility_kept keeps (member active, floor of the source's category met) is carried unchanged
      -- (a manager never removes one). A row whose member left or lost the clinical role is dropped, as the form drops it for a
      -- member the manager can read (T-035 review Argon), so it never blocks the save; the drop is an eligibility change and
      -- goes to clinical review. A category change is the manager's own act: a kept row the new category's floor no longer
      -- allows is refused (other_branch_eligibility), never dropped.
      IF a.role = 'manager' THEN
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_elig) x
                    WHERE x ->> 'staff_id' IS NOT NULL AND NOT public.staff_manager_visible((x ->> 'staff_id')::uuid)
                      AND NOT EXISTS (SELECT 1 FROM public.service_staff_eligibility e
                                       WHERE e.tenant_id = a.tenant_id AND e.version_id = src.id
                                         AND e.staff_id = (x ->> 'staff_id')::uuid AND e.mode = x ->> 'mode')) THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: other_branch_eligibility' USING ERRCODE = '22023';
        END IF;
        v_kept := public.catalog_eligibility_kept_at(src.id, src.category);
        IF v_category IS NOT NULL AND v_category IS DISTINCT FROM src.category
           AND EXISTS (SELECT 1 FROM unnest(v_kept) k WHERE NOT k = ANY (public.catalog_eligibility_kept_at(src.id, v_category))) THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: other_branch_eligibility' USING ERRCODE = '22023';
        END IF;
        v_elig := (SELECT coalesce(jsonb_agg(t.x ORDER BY t.x ->> 'role', t.x ->> 'staff_id', t.x ->> 'mode'), '[]'::jsonb) FROM (
            SELECT x FROM jsonb_array_elements(v_elig) x
             WHERE x ->> 'staff_id' IS NULL OR public.staff_manager_visible((x ->> 'staff_id')::uuid)
            UNION ALL
            SELECT jsonb_build_object('role', e.role, 'staff_id', e.staff_id::text, 'mode', e.mode)
              FROM public.service_staff_eligibility e
             WHERE e.tenant_id = a.tenant_id AND e.version_id = src.id AND e.staff_id = ANY (v_kept)
          ) t(x));
      END IF;
    END IF;
    -- The legal floor (DEC-047 (3)): every row, carried or new, against the version's category.
    IF jsonb_array_length(v_elig) > 0 AND v_category IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: category_required' USING ERRCODE = '22023';
    END IF;
    FOR e IN SELECT x FROM jsonb_array_elements(v_elig) x LOOP
      IF (e ->> 'role' IS NULL) = (e ->> 'staff_id' IS NULL) OR e ->> 'role' NOT IN ('doctor','nurse','therapist')
         OR e ->> 'mode' IS DISTINCT FROM 'performs' AND e ->> 'mode' IS DISTINCT FROM 'supervised' AND e ->> 'mode' IS DISTINCT FROM 'assists' THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: eligibility rows name a doctor, nurse or therapist role or one staff member, and a mode' USING ERRCODE = '22023';
      END IF;
      IF e ->> 'role' IS NOT NULL THEN
        SELECT public.catalog_mode_rank(d.max_mode) INTO v_floor FROM public.delegation_floor d
         WHERE d.category = v_category AND d.profession = e ->> 'role';
      ELSE
        SELECT max(public.catalog_mode_rank(d.max_mode)) INTO v_floor
          FROM public.staff s
          JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
          JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id
          JOIN public.delegation_floor d ON d.category = v_category AND d.profession = r.role
         WHERE s.tenant_id = a.tenant_id AND s.id = (e ->> 'staff_id')::uuid
           AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp());
      END IF;
      IF coalesce(v_floor, 0) < public.catalog_mode_rank(e ->> 'mode') THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: delegation_floor' USING ERRCODE = '22023';
      END IF;
    END LOOP;
  EXCEPTION
    -- Bad casts only (my own ERR_ raises use 22023 and pass through untouched).
    WHEN invalid_text_representation OR numeric_value_out_of_range OR invalid_datetime_format THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: %', SQLERRM USING ERRCODE = '22023';
  END;
  v_cur_elig := coalesce((SELECT jsonb_agg(jsonb_build_object('role', e.role, 'staff_id', e.staff_id::text, 'mode', e.mode)
                                   ORDER BY e.role, e.staff_id::text, e.mode)
                         FROM public.service_staff_eligibility e WHERE e.tenant_id = a.tenant_id AND e.version_id = cur.id), '[]'::jsonb);
  v_clinical := (public.catalog_norm(f ->> 'indications'), public.catalog_norm(f ->> 'contraindications'),
                 public.catalog_norm(f ->> 'consent_template'), public.catalog_norm(f ->> 'delegation'), public.catalog_norm(v_aftercare), v_elig)
                IS DISTINCT FROM
                (public.catalog_norm(cur.indications), public.catalog_norm(cur.contraindications),
                 public.catalog_norm(cur.consent_template), public.catalog_norm(cur.delegation), public.catalog_norm(cur.aftercare_text), v_cur_elig);
  v_materials := v_formula IS DISTINCT FROM coalesce(cur.material_formula, '[]'::jsonb);
  -- The approvals name the version that will exist (same transaction); tenant-wide reviews.
  IF v_clinical THEN
    v_approval := public.approval_request('catalog_clinical_review', 'catalog_version', v_id, p_reason, NULL, NULL);
  END IF;
  IF v_materials THEN
    v_mapproval := public.approval_request('catalog_materials_review', 'catalog_version', v_id, p_reason, NULL, NULL);
  END IF;
  IF v_clinical OR v_materials THEN
    v_state := 'pending_review';
  ELSE
    v_state := 'active';
    IF cur.id IS NOT NULL THEN
      UPDATE public.catalog_versions SET state = 'superseded' WHERE tenant_id = a.tenant_id AND id = cur.id;
    END IF;
  END IF;
  BEGIN
    INSERT INTO public.catalog_versions (id, tenant_id, item_id, version, state, name, tax_category, tax_basis, normal_price, control_count,
        control_validity_days, booking_dp_enabled, booking_dp_amount, booking_dp_new_only, min_dp_pct, installments_allowed, validity_days, material_formula,
        commission_scope, indications, contraindications, consent_template, delegation, category, prep_min, treatment_min, buffer_min,
        online_bookable, aftercare_text, recall_after_days, reason, created_by, created_as, approval_id, materials_approval_id)
    VALUES (v_id, a.tenant_id, v_item, v_next, v_state, btrim(f ->> 'name'), f ->> 'tax_category', btrim(f ->> 'tax_basis'),
        (f ->> 'normal_price')::bigint, coalesce((f ->> 'control_count')::integer, 0), (f ->> 'control_validity_days')::integer,
        coalesce((f ->> 'booking_dp_enabled')::boolean, false), (f ->> 'booking_dp_amount')::bigint,
        coalesce((f ->> 'booking_dp_enabled')::boolean, false) AND coalesce((f ->> 'booking_dp_new_only')::boolean, src.booking_dp_new_only, false), (f ->> 'min_dp_pct')::integer,
        coalesce((f ->> 'installments_allowed')::boolean, false), (f ->> 'validity_days')::integer,
        v_formula,
        coalesce(ARRAY(SELECT jsonb_array_elements_text(f -> 'commission_scope')), '{}'::text[]),
        public.catalog_norm(f ->> 'indications'), public.catalog_norm(f ->> 'contraindications'),
        public.catalog_norm(f ->> 'consent_template'), public.catalog_norm(f ->> 'delegation'),
        v_category, v_prep, v_treat, v_buffer, v_online, v_aftercare, v_recall,
        btrim(coalesce(p_reason, '')), a.staff_id, a.role, v_approval, v_mapproval);
    INSERT INTO public.service_resources (tenant_id, version_id, kind, code, required)
    SELECT a.tenant_id, v_id, x ->> 'kind', x ->> 'code', (x ->> 'required')::boolean FROM jsonb_array_elements(v_resources) x;
    INSERT INTO public.service_staff_eligibility (tenant_id, version_id, role, staff_id, mode)
    SELECT a.tenant_id, v_id, x ->> 'role', (x ->> 'staff_id')::uuid, x ->> 'mode' FROM jsonb_array_elements(v_elig) x;
  EXCEPTION
    WHEN check_violation OR not_null_violation OR invalid_text_representation OR numeric_value_out_of_range
      OR unique_violation OR foreign_key_violation THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: %', SQLERRM USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'catalog_version', v_id, 'success',
          CASE WHEN v_state = 'pending_review' THEN 'catalog_review_requested' ELSE 'catalog_version_published' END);
  IF v_state = 'active' THEN
    INSERT INTO public.domain_events (type, aggregate_kind, aggregate_id, payload)
    VALUES ('CatalogVersionPublished', 'catalog_version', v_id, jsonb_build_object('item_id', v_item));
  END IF;
  RETURN jsonb_build_object('item_id', v_item, 'version_id', v_id, 'version', v_next, 'state', v_state,
                            'approval_id', v_approval, 'materials_approval_id', v_mapproval);
END
$function$;--> statement-breakpoint

-- N7: how much each of two records was used, beside the choice of the one that stays. Who merges only; the whole clinic, not one branch.
CREATE FUNCTION public.patient_merge_visits(p_patients uuid[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.patient_merge_actor();
BEGIN
  RETURN coalesce((SELECT jsonb_object_agg(p.id, (SELECT jsonb_build_object('n', count(*), 'last', max(v.checked_in_at)) FROM public.visits v WHERE v.tenant_id = p.tenant_id AND v.patient_id = p.id))
                     FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = ANY (p_patients)), '{}'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_merge_visits(uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_merge_visits(uuid[]) TO clinic_app;
