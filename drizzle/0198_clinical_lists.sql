-- Three readers for the clinical lists (PLAN.md ranks 7, 8 and 10; spec 19 §2.1 Pasienku, Ruang Saya and "Doctor (Antrean)", §2.5 Antrean Dokter
-- and Lembar Pemeriksaan). New functions only: no table, policy or existing function changes. They read, write nothing and take no lock
-- (approval_actor, 0048: the actor judged on the wall clock).

-- 1. package_sessions_left: the sessions left and the expiry of the patients' active packages, for the doctor and the BC (spec 19 lines 36, 85
--    and 87). The money readers keep package_patient_get; this one never returns a rupiah, a paid share, a balance, an invoice or who shared the
--    package. "left" counts what Kasir and Profil Pasien call "Sisa sesi": the sessions in state available; "reserved" the ones already booked for
--    a visit. "expired" is the rule of package_locked (0091: a package past its validity_end is refused) until the daily scan closes it.
--    p_patients: 1 to 200 ids. An id the caller may not see (another tenant, or no visit at the active branch and, for a BC, no open follow-up of
--    their own) is left out of the answer, so the answer never tells an unknown id from a foreign one.
CREATE FUNCTION public.package_sessions_left(p_patients uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_tz text;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read package sessions' USING ERRCODE = '42501';
  END IF;
  IF p_patients IS NULL OR array_position(p_patients, NULL) IS NOT NULL OR cardinality(p_patients) > 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patients' USING ERRCODE = '22023';
  END IF;
  SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('patient_id', p.id, 'packages', k.packages) ORDER BY p.id)
      FROM (SELECT DISTINCT x AS id FROM unnest(p_patients) x) p
      JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = p.id
      CROSS JOIN LATERAL (SELECT public.patient_canonical(a.tenant_id, pt.id) AS canon) c
      CROSS JOIN LATERAL (SELECT public.patient_cluster(a.tenant_id, c.canon) AS ids) u
      CROSS JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('id', pk.id, 'name', cv.name, 'left', s.available, 'reserved', s.reserved,
                 'valid_until', (pk.validity_end AT TIME ZONE v_tz)::date, 'expired', pk.validity_end <= clock_timestamp(),
                 'shared', NOT pk.patient_id = ANY (u.ids)) ORDER BY pk.validity_end, pk.id) AS packages
          FROM public.packages pk
          JOIN public.catalog_versions cv ON cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
          CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE x.state = 'available') AS available, count(*) FILTER (WHERE x.state = 'reserved') AS reserved
                                FROM public.package_sessions x WHERE x.tenant_id = pk.tenant_id AND x.package_id = pk.id) s
         WHERE pk.tenant_id = a.tenant_id AND pk.state = 'active' AND s.available + s.reserved > 0
           AND (pk.patient_id = ANY (u.ids)
                OR pk.id IN (SELECT bn.package_id FROM public.package_beneficiaries bn
                              WHERE bn.tenant_id = a.tenant_id AND bn.patient_id = ANY (u.ids) AND bn.removed_at IS NULL)
                   AND public.package_beneficiary_active(a.tenant_id, pk.id, c.canon))) k
     WHERE k.packages IS NOT NULL
       AND (EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.patient_id = ANY (u.ids))
            OR a.role = 'bc' AND EXISTS (SELECT 1 FROM public.followups f WHERE f.tenant_id = a.tenant_id AND f.branch_id = a.branch_id
                                          AND f.assignee_staff_id = a.staff_id AND f.state = 'open' AND f.patient_id = ANY (u.ids)))), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_sessions_left(uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.package_sessions_left(uuid[]) TO clinic_app;--> statement-breakpoint

-- 2. pemeriksaan_unsigned: the draft examinations pemeriksaan_visits (0144) no longer lists as open work: checked in before today, or on a visit
--    already closed. The doctor sees their own (only the author signs, record_sign), the facility head every one of the branch, with its author.
--    Identity, times and the author only: no complaint, finding or caution. Oldest first, at most 200; "total" counts them all. "timezone": the
--    zone "days" is counted in. "elsewhere": how many drafts of the same rule the doctor has at the other branches they work at (a name and a
--    count per branch, no patient): signing needs that branch active, so the page only says where to go. Empty for the facility head.
CREATE FUNCTION public.pemeriksaan_unsigned(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','facility_head') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read unsigned examinations' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN (
    WITH d AS (
      SELECT e.id AS exam_id, e.author_id, v.id AS visit_id, v.checked_in_at, v.patient_id, v.tenant_id,
             today - (v.checked_in_at AT TIME ZONE b.timezone)::date AS days, row_number() OVER (ORDER BY v.checked_in_at, v.id) AS n
        FROM public.examinations e
        JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
       WHERE e.tenant_id = a.tenant_id AND e.branch_id = b.id AND e.state = 'draft'
         AND (a.role = 'facility_head' OR e.author_id = a.staff_id)
         AND (v.closed_at IS NOT NULL OR (v.checked_in_at AT TIME ZONE b.timezone)::date < today))
    SELECT jsonb_build_object('today', today, 'timezone', b.timezone, 'branch_name', b.name, 'total', (SELECT count(*) FROM d),
      'elsewhere', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_name', o.name, 'total', o.total) ORDER BY o.name, o.id)
          FROM (SELECT ob.id, ob.name, count(*) AS total
                  FROM public.examinations e
                  JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
                  JOIN public.branches ob ON ob.tenant_id = e.tenant_id AND ob.id = e.branch_id
                 WHERE a.role = 'doctor' AND e.tenant_id = a.tenant_id AND e.author_id = a.staff_id AND e.branch_id <> b.id AND e.state = 'draft'
                   AND public.app_branch_allowed(ob.id)
                   AND EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = a.tenant_id AND sb.staff_id = a.staff_id AND sb.role = a.role AND sb.branch_id = ob.id)
                   AND (v.closed_at IS NOT NULL OR (v.checked_in_at AT TIME ZONE ob.timezone)::date < (clock_timestamp() AT TIME ZONE ob.timezone)::date)
                 GROUP BY ob.id, ob.name) o), '[]'::jsonb),
      'exams', coalesce((SELECT jsonb_agg(jsonb_build_object('visit_id', d.visit_id, 'exam_id', d.exam_id, 'checked_in_at', d.checked_in_at, 'days', d.days,
                 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'author_id', d.author_id, 'author_name', au.display_name) ORDER BY d.n)
          FROM d
          JOIN public.patients pt ON pt.tenant_id = d.tenant_id AND pt.id = public.patient_canonical(d.tenant_id, d.patient_id)
          JOIN public.staff au ON au.tenant_id = d.tenant_id AND au.id = d.author_id
         WHERE d.n <= 200), '[]'::jsonb)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pemeriksaan_unsigned(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.pemeriksaan_unsigned(uuid) TO clinic_app;--> statement-breakpoint

-- 3. treatment_waits: what the patients of today's open visits at the active branch still wait for before a treatment can start, for the room
--    roles (Ruang Saya puts who can start first). Per visit the item nearest to a start, by the room's own rule (treatment_item_blockers, the
--    codes treatment_get shows): an empty list means it can start. The visit's step columns cannot tell this: a consent signed on an earlier
--    visit leaves this visit's consent step at not_started, and a visit without a bill leaves payment there. Only plan items not started on this
--    visit count; a visit without one is left out. Codes only: no name, treatment or amount.
CREATE FUNCTION public.treatment_waits() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_tz text;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','nurse','therapist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not use the treatment room' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot serve visits now' USING ERRCODE = '42501';
  END IF;
  IF NOT public.treatment_readable(a.tenant_id, a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT x.timezone INTO v_tz FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = a.branch_id;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('visit_id', v.id, 'waits', to_jsonb(w.waits)) ORDER BY v.checked_in_at, v.id)
      FROM public.visits v
      CROSS JOIN LATERAL (
        SELECT i.waits FROM (
          SELECT t.id, t.stage, public.treatment_item_blockers(v, t.id) AS waits
            FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id
           WHERE t.tenant_id = v.tenant_id AND t.removed_at IS NULL AND c.state = 'active'
             AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))
             AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id)) i
         ORDER BY cardinality(i.waits), i.stage, i.id LIMIT 1) w
     WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.closed_at IS NULL
       AND (v.checked_in_at AT TIME ZONE v_tz)::date = (clock_timestamp() AT TIME ZONE v_tz)::date), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_waits() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_waits() TO clinic_app;
