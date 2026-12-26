-- 0628_outside_review_d1: rreviewdone
-- Outside review of 25 December, batch d, answers 014, 017, 019 and 023. REVIEW_REQUIRED (health data, the bill). Bodies only; no table, right or signature changes.
-- Rollback: the bodies before this one, found with tools/fn-history.sh.

-- A late patient who is still expected stays on the list of a closed place after the end of the booked time, as in appointments_unstaffed.
CREATE OR REPLACE FUNCTION public.resources_down(p_tenant uuid, p_branch uuid, p_until timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH live AS MATERIALIZED (
    SELECT ap AS x, r.kind, r.resource_id, public.appointment_expected(ap) AS a, public.appointment_expected(ap) + (ap.ends_at - ap.starts_at) AS z, (ap.starts_at AT TIME ZONE b.timezone)::date AS day
      FROM public.branches b
      JOIN public.appointments ap ON ap.tenant_id = b.tenant_id AND ap.branch_id = b.id AND ap.starts_at > clock_timestamp() - interval '1 day' AND ap.starts_at < p_until AND public.appointment_expected(ap) + (ap.ends_at - ap.starts_at) > clock_timestamp()
      JOIN public.resource_reservations r ON r.tenant_id = ap.tenant_id AND r.branch_id = ap.branch_id AND r.appointment_id = ap.id AND r.active
     WHERE b.tenant_id = p_tenant AND b.id = p_branch AND public.appointment_live(ap) AND (ap.state <> 'arrived' OR public.appointment_waiting_here(ap))
  ), outs AS MATERIALIZED (
    SELECT o.kind, o.resource_id, o.starts_at AS a, coalesce(o.ends_at, 'infinity') AS z FROM public.resource_outages o
     WHERE o.tenant_id = p_tenant AND o.ended_at IS NULL AND coalesce(o.ends_at, 'infinity') > clock_timestamp()
  ), away AS MATERIALIZED (
    SELECT l.staff_id, l.from_date, l.to_date FROM public.staff_leave l
     WHERE l.tenant_id = p_tenant AND l.branch_id = p_branch AND l.cancelled_at IS NULL AND l.to_date >= (clock_timestamp() - interval '1 day')::date
  ), gone AS MATERIALIZED ( -- a performer who still works here at the last appointment of a service does so at the earlier ones
    SELECT q.performer, q.version FROM (SELECT DISTINCT ON ((l.x).performer_staff_id, (l.x).catalog_version_id) (l.x).performer_staff_id AS performer, (l.x).catalog_version_id AS version, l.x
                                          FROM live l WHERE l.kind = 'staff' ORDER BY (l.x).performer_staff_id, (l.x).catalog_version_id, l.a DESC) q
     WHERE NOT public.appointment_staffed(q.x, NULL, NULL)
  ), places AS MATERIALIZED (
    SELECT 'room' AS kind, o.id, o.name, o.is_active, false AS closed FROM public.rooms o WHERE o.tenant_id = p_tenant AND o.branch_id = p_branch
    UNION ALL
    SELECT 'device', d.id, d.label, d.is_active, public.device_closed(d.tenant_id, d.id) FROM public.branch_devices d WHERE d.tenant_id = p_tenant AND d.branch_id = p_branch
  ), why AS (
    SELECT l.kind, l.resource_id, l.a,
           CASE WHEN l.kind = 'staff' AND EXISTS (SELECT 1 FROM gone g WHERE g.performer = l.resource_id AND g.version = (l.x).catalog_version_id) AND NOT public.appointment_staffed(l.x, NULL, NULL) THEN 'left'
                WHEN l.kind = 'staff' AND EXISTS (SELECT 1 FROM away w WHERE w.staff_id = l.resource_id AND l.day BETWEEN w.from_date AND w.to_date) THEN 'away'
                WHEN NOT p.is_active THEN 'inactive'
                WHEN EXISTS (SELECT 1 FROM outs o WHERE o.kind = l.kind AND o.resource_id = l.resource_id AND o.a < l.z AND l.a < o.z) THEN 'out'
                WHEN p.closed THEN 'out_of_service' END AS cause
      FROM live l LEFT JOIN places p ON p.kind = l.kind AND p.id = l.resource_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('kind', q.kind, 'id', q.resource_id, 'name', coalesce(s.display_name, p.name), 'cause', q.cause, 'count', q.n, 'first_at', q.first_at, 'last_at', q.last_at)
                            ORDER BY q.first_at, coalesce(s.display_name, p.name)), '[]'::jsonb)
    FROM (SELECT y.kind, y.resource_id, y.cause, count(*)::int AS n, min(y.a) AS first_at, max(y.a) AS last_at FROM why y WHERE y.cause IS NOT NULL GROUP BY y.kind, y.resource_id, y.cause) q
    LEFT JOIN places p ON p.kind = q.kind AND p.id = q.resource_id
    LEFT JOIN public.staff s ON q.kind = 'staff' AND s.tenant_id = p_tenant AND s.id = q.resource_id
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.doctor_schedule()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v_days constant integer := 14;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('fo_cashier','central_cs','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the doctor schedule' USING ERRCODE = '42501';
  END IF;
  RETURN (
    WITH b AS (
      SELECT x.id, x.name, x.timezone, x.address, x.whatsapp_number, (clock_timestamp() AT TIME ZONE x.timezone)::date AS today
        FROM public.branches x WHERE x.tenant_id = a.tenant_id
    ), d AS (
      SELECT s.id, s.display_name, b.id AS branch_id, b.today, b.timezone, m.effective_to
        FROM b JOIN public.staff_branches sb ON sb.tenant_id = a.tenant_id AND sb.branch_id = b.id AND sb.role = 'doctor'
        JOIN public.staff s ON s.tenant_id = a.tenant_id AND s.id = sb.staff_id
        JOIN public.memberships m ON m.tenant_id = a.tenant_id AND m.id = s.membership_id AND m.effective_from <= clock_timestamp()
                                 AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
    ), h AS (
      SELECT d.id, x.branch_id, x.shift_date, x.kind, x.starts, x.ends
        FROM d JOIN public.staff_shifts x ON x.tenant_id = a.tenant_id AND x.staff_id = d.id AND x.branch_id = d.branch_id
                                         AND x.shift_date BETWEEN d.today AND d.today + v_days - 1
       WHERE (d.effective_to IS NULL OR (x.shift_date + time '00:00') AT TIME ZONE d.timezone < d.effective_to)
         AND NOT public.staff_leave_on(a.tenant_id, x.staff_id, x.branch_id, x.shift_date)
      UNION ALL
      -- cut by the days of the branch that reads it: an absence of one day in another time zone touches two of them
      SELECT q.id, q.branch_id, q.today + n, 'break', CASE WHEN q.today + n = q.a::date THEN q.a::time ELSE time '00:00' END, CASE WHEN q.z::date > q.today + n THEN time '23:59:59.999999' ELSE q.z::time END
        FROM (SELECT d.id, d.branch_id, d.today, o.starts_at AT TIME ZONE d.timezone AS a, coalesce(o.ended_at, o.ends_at) AT TIME ZONE d.timezone AS z
                FROM d JOIN public.resource_outages o ON o.tenant_id = a.tenant_id AND o.kind = 'staff' AND o.resource_id = d.id AND coalesce(o.ended_at, 'infinity') > o.starts_at
               WHERE coalesce(o.ended_at, o.ends_at) > clock_timestamp()) q
        JOIN generate_series(0, v_days - 1) n ON q.today + n BETWEEN q.a::date AND (q.z - interval '1 microsecond')::date
    )
    SELECT jsonb_build_object(
      'days', v_days,
      'branches', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'id', b.id, 'name', b.name, 'timezone', b.timezone, 'address', b.address, 'whatsapp', b.whatsapp_number, 'today', b.today,
          'book', a.role = 'central_cs' OR a.role = 'fo_cashier' AND public.app_branch_allowed(b.id) AND EXISTS (
                    SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = a.tenant_id AND sb.staff_id = a.staff_id AND sb.role = a.role AND sb.branch_id = b.id),
          'rostered', coalesce((SELECT jsonb_agg(DISTINCT x.shift_date) FROM public.staff_shifts x WHERE x.tenant_id = a.tenant_id AND x.branch_id = b.id
                                  AND x.kind = 'work' AND x.shift_date BETWEEN b.today AND b.today + v_days - 1), '[]'::jsonb),
          'closures', coalesce((SELECT jsonb_agg(jsonb_build_object('date', c.closed_on, 'from', to_char(c.from_time, 'HH24:MI'), 'until', to_char(c.until_time, 'HH24:MI')) ORDER BY c.closed_on, c.from_time)
                                  FROM public.branch_closures c WHERE c.tenant_id = a.tenant_id AND c.branch_id = b.id AND c.closed_on BETWEEN b.today AND b.today + v_days - 1), '[]'::jsonb)
        ) ORDER BY b.name, b.id) FROM b), '[]'::jsonb),
      'doctors', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.display_name, 'branches', p.branches,
          'shifts', coalesce((SELECT jsonb_agg(jsonb_build_object('branch', h.branch_id, 'date', h.shift_date, 'kind', h.kind, 'starts', to_char(h.starts, 'HH24:MI'),
                                     'ends', CASE WHEN h.ends = time '23:59:59.999999' THEN '24:00' ELSE to_char(h.ends, 'HH24:MI') END) ORDER BY h.shift_date, h.starts)
                                FROM h WHERE h.id = p.id), '[]'::jsonb)) ORDER BY p.display_name, p.id)
        FROM (SELECT d.id, d.display_name, jsonb_agg(DISTINCT d.branch_id) AS branches FROM d GROUP BY d.id, d.display_name) p), '[]'::jsonb)));
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.outage_until(p_id uuid, p_branch uuid, p_until timestamp without time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  o public.resource_outages := public.outage_open(p_id, p_branch);
  v_tz text := (SELECT x.timezone FROM public.branches x WHERE x.tenant_id = o.tenant_id AND x.id = p_branch);
  v_home text := (SELECT x.timezone FROM public.branches x WHERE x.tenant_id = o.tenant_id AND x.id = o.branch_id); -- the day is the day of the branch that recorded it
  v_midnight timestamptz := ((o.starts_at AT TIME ZONE v_home)::date + 1)::timestamp AT TIME ZONE v_home;
  v_until timestamptz := CASE WHEN p_until IS NULL AND o.kind = 'staff' THEN v_midnight ELSE p_until AT TIME ZONE v_tz END;
BEGIN
  IF v_until <= greatest(clock_timestamp(), o.starts_at) OR v_until > o.starts_at + interval '367 days' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: until' USING ERRCODE = '22023';
  ELSIF o.kind = 'staff' AND v_until > v_midnight THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: until_day' USING ERRCODE = '22023';
  END IF;
  BEGIN
    UPDATE public.resource_outages SET ends_at = v_until WHERE tenant_id = o.tenant_id AND id = o.id;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_out' USING ERRCODE = '55000';
  END;
  PERFORM public.roster_changed(p_branch, 'outage_changed', 'resource_outage', o.id, jsonb_build_object('kind', o.kind, 'resource_id', o.resource_id));
END
$function$;
--> statement-breakpoint
-- The other branches of this person are told when their own day falls into the absence.
CREATE OR REPLACE FUNCTION public.outage_start(p_branch uuid, p_kind text, p_resource uuid, p_from timestamp without time zone, p_until timestamp without time zone, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  b public.branches;
  v_id uuid := public.uuid_generate_v7();
  v_note text := NULLIF(btrim(coalesce(p_note, '')), '');
  v_from timestamptz;
  v_until timestamptz;
  v_midnight timestamptz;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not close a place' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot change appointments now' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF NOT coalesce(public.outage_subject(a.tenant_id, p_branch, p_kind, p_resource), false) THEN -- another branch's or clinic's reads the same
    RAISE EXCEPTION 'ERR_NOT_FOUND: resource not found' USING ERRCODE = 'P0002';
  END IF;
  IF length(v_note) NOT BETWEEN 3 AND 200 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  v_from := date_trunc('minute', clock_timestamp());
  v_from := greatest(v_from, coalesce(p_from AT TIME ZONE b.timezone, v_from)); -- never back in time: what is over is not moved any more
  v_midnight := ((v_from AT TIME ZONE b.timezone)::date + 1)::timestamp AT TIME ZONE b.timezone;
  v_until := CASE WHEN p_until IS NULL AND p_kind = 'staff' THEN v_midnight ELSE p_until AT TIME ZONE b.timezone END;
  IF v_from > clock_timestamp() + interval '366 days' OR v_until <= v_from OR v_until > v_from + interval '367 days' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: until' USING ERRCODE = '22023';
  ELSIF p_kind = 'staff' AND v_until > v_midnight THEN -- longer than the day is a leave (leave_add)
    RAISE EXCEPTION 'ERR_INVALID_INPUT: until_day' USING ERRCODE = '22023';
  ELSIF p_kind = 'staff' AND public.staff_leave_on(a.tenant_id, p_resource, p_branch, (v_from AT TIME ZONE b.timezone)::date) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_away' USING ERRCODE = '55000';
  END IF;
  PERFORM public.booking_expire_holds(a.tenant_id);
  BEGIN
    INSERT INTO public.resource_outages (id, tenant_id, branch_id, kind, resource_id, starts_at, ends_at, note, recorded_by, recorded_as)
    VALUES (v_id, a.tenant_id, p_branch, p_kind, p_resource, v_from, v_until, v_note, a.staff_id, a.role);
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_out' USING ERRCODE = '55000';
  END;
  PERFORM public.roster_changed(p_branch, 'outage_started', 'resource_outage', v_id, jsonb_build_object('kind', p_kind, 'resource_id', p_resource));
  -- The manager and the front desk of this branch are told, except the role that recorded it; so is every other branch where this person works that day.
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
  SELECT a.tenant_id, 'resource_out', r.role, x.id, 'resource_outage', v_id, a.staff_id
    FROM public.branches x CROSS JOIN (VALUES ('manager'), ('fo_cashier')) r (role)
   WHERE x.tenant_id = a.tenant_id AND (x.id, r.role) IS DISTINCT FROM (p_branch, a.role)
     AND (x.id = p_branch OR p_kind = 'staff' AND EXISTS (SELECT 1 FROM public.staff_shifts w WHERE w.tenant_id = a.tenant_id AND w.staff_id = p_resource AND w.branch_id = x.id
                                                            AND w.kind = 'work' AND w.shift_date BETWEEN (v_from AT TIME ZONE x.timezone)::date AND ((v_until - interval '1 microsecond') AT TIME ZONE x.timezone)::date));
  RETURN jsonb_build_object('id', v_id, 'from', v_from, 'until', v_until, 'count', (
    SELECT count(*) FROM public.resource_reservations r JOIN public.appointments ap ON ap.tenant_id = r.tenant_id AND ap.id = r.appointment_id
     WHERE r.tenant_id = a.tenant_id AND r.branch_id = p_branch AND r.kind = p_kind AND r.resource_id = p_resource AND r.active AND public.appointment_live(ap) AND (ap.state <> 'arrived' OR public.appointment_waiting_here(ap))
       AND r.starts_at < coalesce(v_until, 'infinity') AND r.ends_at > v_from));
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.online_check_send(p_token_hash text, p_session_hash text, p_key text, p jsonb, p_red text[], p_types text[], p_sizes integer[], p_sealed bytea[])
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  g record := public.patient_page_writer(p_token_hash, p_session_hash);
  c public.online_checks;
  k record;
  v_now timestamptz := clock_timestamp();
  v_red text[] := ARRAY(SELECT DISTINCT r FROM unnest(coalesce(p_red, '{}')) r ORDER BY r);
  v_is_red boolean := cardinality(coalesce(p_red, '{}')) > 0;
  v_n integer := coalesce(cardinality(p_sealed), 0);
BEGIN
  SELECT * INTO c FROM public.online_checks x WHERE x.tenant_id = g.tenant_id AND x.command_key = p_key AND x.patient_id = g.patient_id;
  IF c.id IS NOT NULL THEN
    -- sent again after a lost answer: the same content gets the same answer; anything else was not received, and she is told so (a new sign of danger above all)
    IF c.answers IS DISTINCT FROM p OR c.red IS DISTINCT FROM v_red
       OR ARRAY(SELECT f.size_bytes FROM public.online_check_photos f WHERE f.tenant_id = c.tenant_id AND f.check_id = c.id ORDER BY f.position) IS DISTINCT FROM coalesce(p_sizes, '{}') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: sent_before' USING ERRCODE = '55000';
    END IF;
    RETURN cardinality(c.red) > 0;
  END IF;
  SELECT * INTO k FROM public.online_check_block(g.tenant_id, g.patient_id, v_is_red, v_now);
  IF k.why IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: check_%', k.why USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - '{keluhan,sejak,rasa,produk,setuju}'::text[] <> '{}'::jsonb
     OR EXISTS (SELECT 1 FROM jsonb_each(p) e WHERE jsonb_typeof(e.value) <> 'string')
     OR length(btrim(coalesce(p ->> 'keluhan', ''))) NOT BETWEEN 3 AND 1000 OR length(btrim(coalesce(p ->> 'sejak', ''))) NOT BETWEEN 1 AND 100
     OR coalesce(p ->> 'rasa', '') NOT IN ('membaik','sama','memburuk') OR p ? 'produk' AND length(btrim(p ->> 'produk')) NOT BETWEEN 1 AND 500
     OR array_position(v_red, NULL) IS NOT NULL OR NOT v_red <@ '{sesak,bengkak,nyeri,lihat,pucat,demam}'::text[] THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: check' USING ERRCODE = '22023';
  ELSIF p ->> 'setuju' IS DISTINCT FROM 'ya' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: check_consent' USING ERRCODE = '22023';
  ELSIF v_n > 4 OR v_n = 0 AND NOT v_is_red OR coalesce(cardinality(p_types), 0) <> v_n OR coalesce(cardinality(p_sizes), 0) <> v_n THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: check_photos' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.online_checks (tenant_id, branch_id, patient_id, answers, red, command_key, created_at, due_at)
  VALUES (g.tenant_id, k.branch_id, g.patient_id, p, v_red, p_key, v_now,
          v_now + CASE WHEN v_is_red THEN interval '15 minutes' ELSE make_interval(hours => (public.followup_setting(g.tenant_id, 'SET-51', v_now) ->> 'jam')::integer) END) RETURNING * INTO c;
  INSERT INTO public.online_check_photos (tenant_id, check_id, position, content_type, size_bytes, sealed)
  SELECT c.tenant_id, c.id, i, p_types[i], p_sizes[i], p_sealed[i] FROM generate_series(1, v_n) i;
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
  SELECT c.tenant_id, CASE WHEN v_is_red THEN 'online_check_red' ELSE 'online_check_new' END, r, c.branch_id, 'online_check', c.id
    FROM unnest(CASE WHEN v_is_red THEN ARRAY['fo_cashier','nurse','doctor','facility_head','manager'] ELSE ARRAY['doctor'] END) r;
  RETURN v_is_red;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.result_page(p_patient uuid, p_before uuid, p_after uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.result_actor();
  v_people uuid[] := public.result_patient(a.tenant_id, a.branch_id, p_patient);
BEGIN
  PERFORM public.audit_append('clinical_read', 'patient', p_patient, 'success', 'result_pictures_viewed');
  RETURN jsonb_build_object('patient', (SELECT jsonb_build_object('name', p.full_name, 'mrn', p.mrn) FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient),
    'clinic', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'today', public.safety_today(a.tenant_id, a.branch_id),
    'consent', EXISTS (SELECT 1 FROM public.consents c WHERE c.tenant_id = a.tenant_id AND c.patient_id = ANY (v_people) AND c.purpose = 'publication' AND c.withdrawn_at IS NULL),
    -- a photo of another patient reads as one that is gone: her age and the area are not told here
    'barrier', CASE WHEN p_before IS NOT NULL AND p_after IS NOT NULL THEN
                 CASE WHEN EXISTS (SELECT 1 FROM public.clinical_media m WHERE m.tenant_id = a.tenant_id AND m.id IN (p_before, p_after) AND m.patient_id <> ALL (v_people)) THEN 'photo_gone'
                      ELSE public.result_barrier(a.tenant_id, p_before, p_after) END END,
    -- the day each photo shows, in the time of its branch, as it is printed on the picture
    'days', coalesce((SELECT jsonb_object_agg(m.id, public.stock_local_date(m.tenant_id, m.branch_id, m.taken_at)) FROM public.clinical_media m
                       WHERE m.tenant_id = a.tenant_id AND m.patient_id = ANY (v_people) AND m.kind = 'photo' AND m.removed_at IS NULL AND public.media_open(m)), '{}'::jsonb),
    'treatments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.item_id, 'name', q.name) ORDER BY q.last DESC, q.name) FROM (
        SELECT cv.item_id, max(cv.name) AS name, max(e.finished_at) AS last FROM public.treatment_executions e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
          JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
         WHERE e.tenant_id = a.tenant_id AND e.counted AND v.patient_id = ANY (v_people) GROUP BY cv.item_id) q), '[]'::jsonb),
    'pictures', coalesce((SELECT jsonb_agg(public.result_json(r) ORDER BY r.created_at DESC, r.id) FROM public.result_pictures r WHERE r.tenant_id = a.tenant_id AND r.patient_id = ANY (v_people)), '[]'::jsonb));
END
$function$;
--> statement-breakpoint
-- The audit log says that a test spot was read; how the skin reacted stays in the record.
CREATE OR REPLACE FUNCTION public.test_spot_result(p_spot uuid, p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.treatment_actor();
  s public.test_spots;
  v_people uuid[];
  v_result text := p ->> 'result';
  v_last public.test_spot_results;
  v_id uuid;
BEGIN
  IF a.role NOT IN ('doctor','nurse') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: a doctor or nurse reads a test spot' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO s FROM public.test_spots x WHERE x.tenant_id = a.tenant_id AND x.id = p_spot FOR UPDATE;
  IF FOUND THEN
    v_people := public.patient_cluster(s.tenant_id, public.patient_canonical(s.tenant_id, s.patient_id));
  END IF;
  IF s.id IS NULL OR s.branch_id <> a.branch_id AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.closed_at IS NULL AND v.patient_id = ANY (v_people)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: test spot not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'result' - 'note' - 'media_id' - 'seen' <> '{}'::jsonb OR coalesce(v_result, '') NOT IN ('safe','other_settings','postponed','void') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: result' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_last FROM public.test_spot_results x WHERE x.tenant_id = s.tenant_id AND x.spot_id = s.id ORDER BY x.recorded_at DESC, x.id DESC LIMIT 1;
  IF v_last.result IS DISTINCT FROM nullif(p ->> 'seen', '') OR v_last.result = 'void' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: result_changed' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.test_spot_results (tenant_id, branch_id, spot_id, result, note, media_id, recorded_by, recorded_as)
  VALUES (a.tenant_id, a.branch_id, s.id, v_result, public.safety_text(p, 'note', 3, 300, v_result IN ('other_settings','void')), public.test_spot_photo(a.tenant_id, v_people, p ->> 'media_id'), a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('sign', 'visit', s.visit_id, 'success', 'test_spot_read');
  RETURN v_id;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.selection_item_choose_again(p_visit uuid, p_item uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.choice_change_actor(p_visit);
  s public.selection_items;
  w public.selection_withdrawals;
  v_rest numeric;
  v_plan uuid;
BEGIN
  SELECT * INTO s FROM public.selection_items x WHERE x.tenant_id = a.tenant_id AND x.visit_id = p_visit AND x.id = p_item FOR UPDATE;
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: selection item not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO w FROM public.selection_withdrawals x WHERE x.tenant_id = s.tenant_id AND x.selection_item_id = s.id AND x.ended_at IS NULL FOR UPDATE;
  IF w.id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: choice_not_withdrawn' USING ERRCODE = '55000';
  END IF;
  -- the same lines of refusal a new choice meets: off the plan, refused in writing, held by the doctor, or meanwhile chosen, paid or given on another visit
  IF s.plan_item_id IS NOT NULL THEN
    SELECT t.plan_id INTO v_plan FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id AND c.state = 'active'
     WHERE t.tenant_id = s.tenant_id AND t.id = s.plan_item_id AND t.removed_at IS NULL;
    IF v_plan IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_not_in_plan' USING ERRCODE = '55000';
    ELSIF public.consent_refused(s.tenant_id, v_plan, s.plan_item_id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_refused' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF public.contraindication_held(s.tenant_id, s.plan_item_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_held' USING ERRCODE = '55000';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('selection:' || s.tenant_id::text || ':' || public.patient_canonical(s.tenant_id, (a.visit).patient_id)::text, 0));
  v_rest := (public.plan_item_states(s.tenant_id, s.visit_id) -> s.plan_item_id::text ->> 'rest')::numeric;
  IF v_rest IS NOT NULL AND s.quantity > v_rest THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: item_bought' USING ERRCODE = '55000';
  END IF;
  UPDATE public.selection_withdrawals SET ended_by = a.staff_id, ended_as = a.role, ended_at = clock_timestamp() WHERE tenant_id = w.tenant_id AND id = w.id;
  PERFORM public.pharmacy_visit_steps(s.tenant_id, s.visit_id);
  PERFORM public.audit_append('settings_change', 'selection', s.selection_id, 'success', 'choice_taken_again');
  RETURN w.id;
END
$function$;
