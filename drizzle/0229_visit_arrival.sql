-- 0229_visit_arrival: b-clinic-2
-- GAPS N02: arrival, queue and closing the visit. Expand only: one optional column on visits, new readers, visit_walk_in with a purpose and the
-- TV feed without the numbers already being served. visit_close is not touched.

-- ── 1. Keperluan of a walk-in, optional: what the front desk was told. A word for the queue, never a clinical note. ──
ALTER TABLE public.visits ADD COLUMN purpose text;--> statement-breakpoint
ALTER TABLE public.visits ADD CONSTRAINT visits_purpose_check CHECK (purpose IS NULL OR purpose IN ('konsultasi','sesi_paket','kontrol','produk'));--> statement-breakpoint

-- The 0192 body plus p_purpose. The older signatures call this one, so there is one body.
CREATE FUNCTION public.visit_walk_in(p_patient uuid, p_branch uuid, p_separate boolean, p_purpose text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.visit_actor();
  b public.branches := public.queue_branch(a, p_branch);
  v public.visits;
  t public.queue_tickets;
  v_booked boolean;
BEGIN
  IF p_purpose IS NOT NULL AND p_purpose NOT IN ('konsultasi','sesi_paket','kontrol','produk') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: purpose' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient) OR public.patient_is_merged(a.tenant_id, p_patient) THEN -- T-042
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.branch_id = b.id AND x.patient_id = ANY (public.patient_cluster(a.tenant_id, p_patient)) AND x.closed_at IS NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_open' USING ERRCODE = '55000';
  END IF;
  -- HYG-AUDIT-117: the states visit_check_in accepts, over the merge cluster.
  v_booked := EXISTS (SELECT 1 FROM public.appointments ap
                       WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = b.id AND ap.patient_id = ANY (public.patient_cluster(a.tenant_id, p_patient))
                         AND ap.state IN ('booked','confirmed')
                         AND (ap.starts_at AT TIME ZONE b.timezone)::date = (clock_timestamp() AT TIME ZONE b.timezone)::date);
  IF v_booked AND p_separate IS NOT TRUE THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: has_appointment' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.visits (tenant_id, branch_id, patient_id, kind, checked_in_by, purpose)
  VALUES (a.tenant_id, b.id, p_patient, 'walk_in', a.staff_id, p_purpose)
  RETURNING * INTO v;
  t := public.queue_issue(v);
  PERFORM public.visit_changed(v, 'VisitCheckedIn', CASE WHEN v_booked THEN 'visit_walk_in_separate' ELSE 'visit_walk_in' END);
  RETURN jsonb_build_object('visit_id', v.id, 'number', public.queue_number(t));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_walk_in(uuid, uuid, boolean, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_walk_in(uuid, uuid, boolean, text) TO clinic_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.visit_walk_in(p_patient uuid, p_branch uuid, p_separate boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RETURN public.visit_walk_in(p_patient, p_branch, p_separate, NULL::text);
END
$$;--> statement-breakpoint

-- ── 2. A number is served once the intake, the examination or a treatment of its visit has started: the latest of those starts. ──
-- Read from the rows themselves, so no writer changes and older visits answer the same; a later call to another room is newer than it.
CREATE FUNCTION public.visit_served_at(p_tenant uuid, p_visit uuid) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT greatest((SELECT max(i.created_at) FROM public.intakes i WHERE i.tenant_id = p_tenant AND i.visit_id = p_visit),
                  (SELECT max(e.created_at) FROM public.examinations e WHERE e.tenant_id = p_tenant AND e.visit_id = p_visit),
                  (SELECT max(x.started_at) FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.visit_id = p_visit))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_served_at(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- The 0064 body; "next" leaves out a number that is being served.
CREATE OR REPLACE FUNCTION public.queue_display_feed(p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x public.queue_displays;
  b public.branches;
  s jsonb;
  d date;
BEGIN
  IF coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' THEN
    RETURN NULL;
  END IF;
  SELECT q.* INTO x FROM public.queue_displays q JOIN public.tenants_registry tr ON tr.id = q.tenant_id
   WHERE q.token_hash = p_token_hash AND q.revoked_at IS NULL AND tr.lifecycle_state IN ('live','suspended');
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT * INTO b FROM public.branches WHERE tenant_id = x.tenant_id AND id = x.branch_id;
  s := public.queue_settings(x.tenant_id, x.branch_id);
  d := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object(
    'branch', b.name, 'orientation', coalesce(s ->> 'orientasi', 'landscape'), 'voice', coalesce((s ->> 'suara')::boolean, false),
    'current', coalesce((SELECT jsonb_agg(jsonb_build_object('number', c.n, 'room', c.room) ORDER BY c.at DESC) FROM (
        SELECT public.queue_number(t) AS n, r.name AS room, t.called_at AS at
          FROM public.queue_tickets t JOIN public.rooms r ON r.tenant_id = t.tenant_id AND r.id = t.room_id
         WHERE t.tenant_id = x.tenant_id AND t.branch_id = x.branch_id AND t.queue_date = d AND t.state = 'called'
         ORDER BY t.called_at DESC LIMIT 6) c), '[]'::jsonb),
    'next', coalesce((SELECT jsonb_agg(w.n ORDER BY w.seq) FROM (
        SELECT public.queue_number(t) AS n, t.seq FROM public.queue_tickets t
         WHERE t.tenant_id = x.tenant_id AND t.branch_id = x.branch_id AND t.queue_date = d AND t.state = 'waiting'
           AND public.visit_served_at(t.tenant_id, t.visit_id) IS NULL -- 0229
         ORDER BY t.seq LIMIT 6) w), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- ── 3. What the front desk sees beside a name today: purpose, booked service, served or not, a package to use, and whether the record misses
-- a part. The roles and the branch rule of visits_today; its visits and arrivals. No amount, no package name, no clinical content. The five
-- fields of the record go out only as far as src/modules/patients/empty.ts needs them: a filled religion, education or marital status is ''. ──
CREATE FUNCTION public.visit_arrival_facts(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Hari Ini' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, coalesce(p_branch, a.branch_id));
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN (
    WITH v AS (
      SELECT x.id, public.patient_canonical(x.tenant_id, x.patient_id) AS patient_id, x.purpose, x.closed_at, cv.name AS service
        FROM public.visits x
        LEFT JOIN public.appointments ap ON ap.tenant_id = x.tenant_id AND ap.id = x.appointment_id
        LEFT JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
       WHERE x.tenant_id = a.tenant_id AND x.branch_id = b.id AND (x.closed_at IS NULL OR (x.closed_at AT TIME ZONE b.timezone)::date = today)),
    p AS (
      SELECT v.patient_id AS id FROM v
      UNION
      SELECT public.patient_canonical(ap.tenant_id, ap.patient_id) FROM public.appointments ap
       WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = b.id AND ap.state IN ('booked','confirmed') AND (ap.starts_at AT TIME ZONE b.timezone)::date = today)
    SELECT jsonb_build_object(
      'visits', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'patient_id', v.patient_id, 'purpose', v.purpose, 'service', v.service,
                 'served_at', public.visit_served_at(a.tenant_id, v.id),
                 'package', CASE
                   WHEN v.closed_at IS NOT NULL THEN NULL
                   WHEN EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = a.tenant_id AND s.reserved_visit_id = v.id AND s.state = 'reserved') THEN 'reserved'
                   WHEN EXISTS (SELECT 1 FROM public.packages pk
                                 WHERE pk.tenant_id = a.tenant_id AND pk.state = 'active' AND public.package_ends_at(pk) > clock_timestamp()
                                   AND (pk.patient_id = ANY (public.patient_cluster(a.tenant_id, v.patient_id))
                                        OR pk.id IN (SELECT bn.package_id FROM public.package_beneficiaries bn
                                                      WHERE bn.tenant_id = a.tenant_id AND bn.patient_id = ANY (public.patient_cluster(a.tenant_id, v.patient_id)) AND bn.removed_at IS NULL)
                                           AND public.package_beneficiary_active(a.tenant_id, pk.id, v.patient_id))
                                   AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'available')) THEN 'active'
                 END)) FROM v), '[]'::jsonb),
      'patients', coalesce((SELECT jsonb_agg(jsonb_build_object('id', pt.id, 'identity_type', pt.identity_type, 'occupation', pt.occupation,
                 'religion', CASE WHEN pt.religion = 'belum_diisi' THEN pt.religion ELSE '' END,
                 'education', CASE WHEN pt.education = 'belum_diisi' THEN pt.education ELSE '' END,
                 'marital_status', CASE WHEN pt.marital_status = 'belum_diisi' THEN pt.marital_status ELSE '' END))
            FROM p JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = p.id), '[]'::jsonb)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_arrival_facts(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_arrival_facts(uuid) TO clinic_app;--> statement-breakpoint

-- ── 4. What stays open when this visit closes, for the question of Tutup Kunjungan (CLINICAL-04): the doctor who has not signed, and what was
-- paid here and not started. A warning; visit_close decides alone. Roles and branch as visit_close. The counting of patient_paid_not_done
-- (0226) for the services billed at this visit, plus the package sessions held for it (they go back to the package when it closes). Names and
-- numbers only, no amount: Admin Pusat closes visits and does not read the cashier. ──
CREATE FUNCTION public.visit_closing_open(p_visit uuid) RETURNS jsonb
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
    'undone', v_out);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_closing_open(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_closing_open(uuid) TO clinic_app;--> statement-breakpoint

-- ── 5. Bertugas hari ini for front office and Central CS: the people Jadwal Staf lists for this branch who are rostered to work today, with
-- their roles there and their hours. Who is away is said without the kind or the reason (those stay in Jadwal Staf, 0060). ──
CREATE FUNCTION public.duty_today(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('fo_cashier','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read who is on duty' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object('today', today, 'staff', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name, 'roles', r.roles, 'hours', h.hours,
             'away', EXISTS (SELECT 1 FROM public.staff_leave l WHERE l.tenant_id = s.tenant_id AND l.branch_id = b.id AND l.staff_id = s.id AND l.cancelled_at IS NULL
                               AND today BETWEEN l.from_date AND l.to_date)) ORDER BY h.first, s.display_name, s.id)
      FROM public.staff s
      JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id AND m.effective_from <= clock_timestamp()
                               AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
      CROSS JOIN LATERAL (SELECT jsonb_agg(sb.role ORDER BY sb.role) AS roles FROM public.staff_branches sb
                           WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = b.id AND sb.role IN ('doctor','nurse','therapist','bc','fo_cashier')) r
      CROSS JOIN LATERAL (SELECT min(x.starts) AS first, jsonb_agg(jsonb_build_object('starts', to_char(x.starts, 'HH24:MI'),
                                   'ends', CASE WHEN x.ends = time '23:59:59.999999' THEN '24:00' ELSE to_char(x.ends, 'HH24:MI') END) ORDER BY x.starts) AS hours
                            FROM public.staff_shifts x WHERE x.tenant_id = s.tenant_id AND x.staff_id = s.id AND x.branch_id = b.id AND x.shift_date = today AND x.kind = 'work') h
     WHERE s.tenant_id = a.tenant_id AND r.roles IS NOT NULL AND h.hours IS NOT NULL), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.duty_today(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.duty_today(uuid) TO clinic_app;
