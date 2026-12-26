-- 0480_attendance: wpeopl (PF-1, PR-48). Expand only. Personal data of staff and the base of pay: REVIEW_REQUIRED.
-- Kehadiran: Datang and Pulang on the clock of the server. The place is proved by a code of six digits on a paired screen of the branch (as a
-- queue display, 0064); the code is computed here from the hash of the screen's own link and the minute, so no table holds it and an old one is
-- worth nothing. No face, no GPS. What a photo of the screen sent within the minute gets round, the manager sees: she knows who stands in the branch.
-- staff_attendance is one stay of one person at one branch on one work day; attendance_entries holds what was recorded about it, oldest first and
-- never changed: a press of the person (with the screen) or a correction of the manager (with a reason). The newest entry counts, the others are
-- the history. A shift over midnight is two rows of staff_shifts; attendance_shifts puts them together and the work day is the day it began.
-- Rollback: the older image never calls these functions; the setting SET-50 is an unknown row to it and stays unread; one more reserved word harms nothing.
INSERT INTO public.setting_defs (key, group_slug, label, kind, scope, spec, default_value, changers, drafts) VALUES
  ('SET-50', 'jadwal', 'Toleransi terlambat staf', 'value', 'branch', '{"t":"int","min":0,"max":120,"unit":"menit"}'::jsonb, '10'::jsonb, ARRAY['admin_pusat','manager','owner']::text[], '[]'::jsonb);--> statement-breakpoint

CREATE TABLE public.attendance_screens (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	label text NOT NULL,
	token_hash text NOT NULL,
	created_by uuid NOT NULL,
	created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	revoked_at timestamp with time zone,
	revoked_by uuid,
	CONSTRAINT attendance_screens_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT attendance_screens_token_key UNIQUE (token_hash),
	CONSTRAINT attendance_screens_check CHECK (length(btrim(label)) BETWEEN 2 AND 60 AND token_hash ~ '^[0-9a-f]{64}$' AND (revoked_at IS NULL) = (revoked_by IS NULL)),
	CONSTRAINT attendance_screens_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT attendance_screens_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
	CONSTRAINT attendance_screens_created_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT attendance_screens_revoked_by_fk FOREIGN KEY (tenant_id, revoked_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX attendance_screens_branch_idx ON public.attendance_screens USING btree (tenant_id, branch_id);--> statement-breakpoint
CREATE TABLE public.staff_attendance (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	staff_id uuid NOT NULL,
	work_date date NOT NULL,
	created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT staff_attendance_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT staff_attendance_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT staff_attendance_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
	CONSTRAINT staff_attendance_staff_fk FOREIGN KEY (tenant_id, staff_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX staff_attendance_branch_idx ON public.staff_attendance USING btree (tenant_id, branch_id, work_date);--> statement-breakpoint
CREATE INDEX staff_attendance_staff_idx ON public.staff_attendance USING btree (tenant_id, staff_id, work_date);--> statement-breakpoint
-- came_at NULL is an answer of a manager only: not there on that day.
CREATE TABLE public.attendance_entries (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	attendance_id uuid NOT NULL,
	came_at timestamp with time zone,
	left_at timestamp with time zone,
	screen_id uuid,
	reason text,
	entered_by uuid NOT NULL,
	entered_as text NOT NULL,
	entered_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT attendance_entries_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT attendance_entries_check CHECK ((left_at IS NULL OR came_at IS NOT NULL AND left_at >= came_at AND left_at <= came_at + interval '24 hours')
      AND (screen_id IS NULL) = (reason IS NOT NULL) AND (came_at IS NOT NULL OR reason IS NOT NULL) AND (reason IS NULL OR length(btrim(reason)) BETWEEN 3 AND 500)),
	CONSTRAINT attendance_entries_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT attendance_entries_attendance_fk FOREIGN KEY (tenant_id, attendance_id) REFERENCES public.staff_attendance(tenant_id, id) ON DELETE restrict,
	CONSTRAINT attendance_entries_screen_fk FOREIGN KEY (tenant_id, screen_id) REFERENCES public.attendance_screens(tenant_id, id) ON DELETE restrict,
	CONSTRAINT attendance_entries_entered_by_fk FOREIGN KEY (tenant_id, entered_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX attendance_entries_attendance_idx ON public.attendance_entries USING btree (tenant_id, attendance_id, entered_at DESC, id DESC);--> statement-breakpoint
-- No grant and no policy: only the functions below read and write the three tables.
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.attendance_screens', 'tenant-shared', 'attendance', '{}', 'attendance_screen_pair, attendance_screen_revoke (src/modules/attendance)', 'branch of the screen'),
  ('public.staff_attendance', 'tenant-shared', 'attendance', '{}', 'attendance_mark, attendance_correct (src/modules/attendance)', 'branch where the person worked'),
  ('public.attendance_entries', 'tenant-shared', 'attendance', '{}', 'attendance_mark, attendance_correct (src/modules/attendance)', 'branch of the attendance');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES
  ('public.attendance_screens', 'never'), ('public.staff_attendance', 'never'), ('public.attendance_entries', 'never');--> statement-breakpoint
ALTER TABLE public.attendance_screens ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.staff_attendance ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.attendance_entries ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE FUNCTION public.attendance_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'attendance_screens' AND TG_OP = 'UPDATE' AND OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
     AND to_jsonb(NEW) - ARRAY['revoked_at','revoked_by'] = to_jsonb(OLD) - ARRAY['revoked_at','revoked_by'] THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'attendance is corrected by a new entry, never changed or deleted; a screen is revoked once' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.attendance_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER attendance_screens_guard BEFORE UPDATE OR DELETE ON public.attendance_screens FOR EACH ROW EXECUTE FUNCTION public.attendance_guard();--> statement-breakpoint
ALTER TABLE public.attendance_screens ENABLE ALWAYS TRIGGER attendance_screens_guard;--> statement-breakpoint
CREATE TRIGGER attendance_screens_no_truncate BEFORE TRUNCATE ON public.attendance_screens FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.attendance_screens ENABLE ALWAYS TRIGGER attendance_screens_no_truncate;--> statement-breakpoint
CREATE TRIGGER staff_attendance_guard BEFORE UPDATE OR DELETE ON public.staff_attendance FOR EACH ROW EXECUTE FUNCTION public.attendance_guard();--> statement-breakpoint
ALTER TABLE public.staff_attendance ENABLE ALWAYS TRIGGER staff_attendance_guard;--> statement-breakpoint
CREATE TRIGGER staff_attendance_no_truncate BEFORE TRUNCATE ON public.staff_attendance FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.staff_attendance ENABLE ALWAYS TRIGGER staff_attendance_no_truncate;--> statement-breakpoint
CREATE TRIGGER attendance_entries_guard BEFORE UPDATE OR DELETE ON public.attendance_entries FOR EACH ROW EXECUTE FUNCTION public.attendance_guard();--> statement-breakpoint
ALTER TABLE public.attendance_entries ENABLE ALWAYS TRIGGER attendance_entries_guard;--> statement-breakpoint
CREATE TRIGGER attendance_entries_no_truncate BEFORE TRUNCATE ON public.attendance_entries FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.attendance_entries ENABLE ALWAYS TRIGGER attendance_entries_no_truncate;--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds) VALUES
  ('attendance_corrected', 'Kehadiran Anda dikoreksi', '{owner,admin_pusat,manager,facility_head,records_officer,fo_cashier,bc,doctor,nurse,therapist,pharmacist,finance,central_cs,marketing,purchasing,auditor}', '{staff_attendance}');--> statement-breakpoint

-- ── The code of a screen in one minute (minutes since 1970): six digits, from the hash of the screen's link. ──
CREATE FUNCTION public.attendance_code(p_hash text, p_minute bigint) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT lpad((('x' || left(encode(public.hmac(p_minute::text, p_hash, 'sha256'), 'hex'), 8))::bit(32)::bigint % 1000000)::text, 6, '0')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.attendance_code(text, bigint) FROM PUBLIC;--> statement-breakpoint

-- ── The shifts of the roster as people work them: rows that touch are one shift, also over midnight. A row of a whole day stands alone. ──
CREATE FUNCTION public.attendance_shifts(p_tenant uuid, p_branch uuid, p_from date, p_to date, p_staff uuid)
RETURNS TABLE (branch_id uuid, staff_id uuid, work_date date, starts timestamptz, ends timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH r AS (
    SELECT s.branch_id, s.staff_id, b.timezone, public.roster_instant(s.shift_date, s.starts, b.timezone) AS a, public.roster_instant(s.shift_date, s.ends, b.timezone) AS z,
           s.starts = time '00:00' AND s.ends = time '23:59:59.999999' AS whole
      FROM public.staff_shifts s JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id
     WHERE s.tenant_id = p_tenant AND s.kind = 'work' AND s.shift_date BETWEEN p_from - 1 AND p_to + 1
       AND (p_branch IS NULL OR s.branch_id = p_branch) AND (p_staff IS NULL OR s.staff_id = p_staff)
  ), m AS (
    SELECT r.*, CASE WHEN lag(r.z) OVER w = r.a AND NOT r.whole AND NOT lag(r.whole) OVER w THEN 0 ELSE 1 END AS fresh FROM r WINDOW w AS (PARTITION BY r.branch_id, r.staff_id ORDER BY r.a)
  ), g AS (
    SELECT m.*, sum(m.fresh) OVER (PARTITION BY m.branch_id, m.staff_id ORDER BY m.a) AS n FROM m
  ), x AS (
    SELECT g.branch_id, g.staff_id, (min(g.a) AT TIME ZONE min(g.timezone))::date AS work_date, min(g.a) AS a, max(g.z) AS z FROM g GROUP BY g.branch_id, g.staff_id, g.n
  )
  SELECT x.branch_id, x.staff_id, x.work_date, x.a, x.z FROM x WHERE x.work_date BETWEEN p_from AND p_to
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.attendance_shifts(uuid, uuid, date, date, uuid) FROM PUBLIC;--> statement-breakpoint

-- What counts of each stay: the newest entry.
CREATE FUNCTION public.attendance_stays(p_tenant uuid, p_branch uuid, p_from date, p_to date, p_staff uuid)
RETURNS TABLE (id uuid, branch_id uuid, staff_id uuid, work_date date, came_at timestamptz, left_at timestamptz, corrected boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT t.id, t.branch_id, t.staff_id, t.work_date, e.came_at, e.left_at, e.reason IS NOT NULL
    FROM public.staff_attendance t
    CROSS JOIN LATERAL (SELECT x.came_at, x.left_at, x.reason FROM public.attendance_entries x WHERE x.tenant_id = t.tenant_id AND x.attendance_id = t.id ORDER BY x.entered_at DESC, x.id DESC LIMIT 1) e
   WHERE t.tenant_id = p_tenant AND t.work_date BETWEEN p_from AND p_to AND (p_branch IS NULL OR t.branch_id = p_branch) AND (p_staff IS NULL OR t.staff_id = p_staff)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.attendance_stays(uuid, uuid, date, date, uuid) FROM PUBLIC;--> statement-breakpoint

-- ── The attendance of a period laid against the roster and the leave: one row for each shift, and one for each stay without a shift. ──
-- status: upcoming (not begun), missing (begun, nobody yet), absent, present, late (more minutes than SET-50 of that day), leave, extra (there without a shift).
-- A shift counts only when the branch had a screen as it began: before the first screen and after the last one nobody could record. `open`: no Pulang yet;
-- `forgot`: no Pulang although the shift is over for four hours (without a shift: twelve hours after Datang), or a later stay began. One reader for the pages, the export and the pay.
CREATE FUNCTION public.attendance_rows(p_tenant uuid, p_branch uuid, p_from date, p_to date, p_staff uuid)
RETURNS TABLE (branch_id uuid, staff_id uuid, work_date date, starts timestamptz, ends timestamptz, stays uuid[], came_at timestamptz, left_at timestamptz, leave_kind text,
               status text, late_minutes integer, early_minutes integer, tolerance integer, open boolean, forgot boolean, corrected boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH clock AS MATERIALIZED (SELECT clock_timestamp() AS now
  ), sh AS MATERIALIZED (SELECT * FROM public.attendance_shifts(p_tenant, p_branch, p_from, p_to, p_staff)
  ), st AS MATERIALIZED (SELECT * FROM public.attendance_stays(p_tenant, p_branch, p_from, p_to, p_staff)
  ), tol AS MATERIALIZED (
    SELECT d.branch_id, d.work_date, coalesce((public.setting_value_at('SET-50', d.branch_id, d.at) #>> '{}')::integer, 0) AS minutes
      FROM (SELECT sh.branch_id, sh.work_date, least(min(sh.starts), (SELECT c.now FROM clock c)) AS at FROM sh GROUP BY sh.branch_id, sh.work_date) d
  ), laid AS (
    SELECT sh.*, k.ids, k.came, k.gone, k.is_open, k.corrected, k.answered_absent, tol.minutes, l.kind AS leave_kind,
           EXISTS (SELECT 1 FROM public.attendance_screens s WHERE s.tenant_id = p_tenant AND s.branch_id = sh.branch_id AND s.created_at <= sh.starts AND (s.revoked_at IS NULL OR s.revoked_at > sh.starts)) AS recorded
      FROM sh
      JOIN tol ON tol.branch_id = sh.branch_id AND tol.work_date = sh.work_date
      CROSS JOIN LATERAL (
        SELECT array_agg(st.id ORDER BY st.came_at NULLS LAST, st.id) AS ids, min(st.came_at) AS came, CASE WHEN bool_or(st.came_at IS NOT NULL AND st.left_at IS NULL) THEN NULL ELSE max(st.left_at) END AS gone,
               coalesce(bool_or(st.came_at IS NOT NULL AND st.left_at IS NULL), false) AS is_open, coalesce(bool_or(st.corrected), false) AS corrected,
               coalesce(bool_and(st.came_at IS NULL), false) AS answered_absent
          FROM st WHERE st.branch_id = sh.branch_id AND st.staff_id = sh.staff_id AND st.work_date = sh.work_date
                    AND (st.came_at IS NULL OR st.came_at < sh.ends AND coalesce(st.left_at, 'infinity') > sh.starts)) k
      LEFT JOIN LATERAL (SELECT x.kind FROM public.staff_leave x WHERE x.tenant_id = p_tenant AND x.branch_id = sh.branch_id AND x.staff_id = sh.staff_id AND x.cancelled_at IS NULL
                            AND sh.work_date BETWEEN x.from_date AND x.to_date ORDER BY x.created_at DESC LIMIT 1) l ON true
  ), later AS MATERIALIZED (
    SELECT t.staff_id, e.came_at FROM public.staff_attendance t
      CROSS JOIN LATERAL (SELECT x.came_at FROM public.attendance_entries x WHERE x.tenant_id = t.tenant_id AND x.attendance_id = t.id ORDER BY x.entered_at DESC, x.id DESC LIMIT 1) e
     WHERE t.tenant_id = p_tenant AND t.work_date BETWEEN p_from AND p_to + 1 AND (p_staff IS NULL OR t.staff_id = p_staff) AND e.came_at IS NOT NULL
  )
  SELECT q.branch_id, q.staff_id, q.work_date, q.starts, q.ends, coalesce(q.ids, '{}'), q.came, q.gone, q.leave_kind,
         CASE WHEN q.came IS NOT NULL THEN CASE WHEN floor(extract(epoch FROM q.came - q.starts) / 60) > q.minutes THEN 'late' ELSE 'present' END
              WHEN q.leave_kind IS NOT NULL THEN 'leave' WHEN q.answered_absent THEN 'absent' WHEN clock.now < q.starts THEN 'upcoming' WHEN clock.now < q.ends THEN 'missing' ELSE 'absent' END,
         CASE WHEN q.came IS NULL THEN 0 ELSE greatest(0, floor(extract(epoch FROM q.came - q.starts) / 60)::integer) END,
         CASE WHEN q.gone IS NULL THEN 0 ELSE greatest(0, floor(extract(epoch FROM q.ends - date_trunc('minute', q.gone)) / 60)::integer) END,
         q.minutes, q.is_open,
         q.is_open AND (clock.now > q.ends + interval '4 hours' OR EXISTS (SELECT 1 FROM later n WHERE n.staff_id = q.staff_id AND n.came_at > q.came AND n.came_at >= q.ends)), q.corrected
    FROM laid q CROSS JOIN clock
   WHERE q.recorded OR q.ids IS NOT NULL
  UNION ALL
  SELECT st.branch_id, st.staff_id, st.work_date, NULL, NULL, ARRAY[st.id], st.came_at, st.left_at, NULL, 'extra', 0, 0, 0, st.left_at IS NULL,
         st.left_at IS NULL AND (clock.now > st.came_at + interval '12 hours' OR EXISTS (SELECT 1 FROM later n WHERE n.staff_id = st.staff_id AND n.came_at > st.came_at)), st.corrected
    FROM st CROSS JOIN clock
   WHERE st.came_at IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM sh WHERE sh.branch_id = st.branch_id AND sh.staff_id = st.staff_id AND sh.work_date = st.work_date AND st.came_at < sh.ends AND coalesce(st.left_at, 'infinity') > sh.starts)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.attendance_rows(uuid, uuid, date, date, uuid) FROM PUBLIC;--> statement-breakpoint

-- The rows as the pages read them. p_whole: the kind of a leave and the reason of a correction (Owner, Admin Pusat, the manager, the person); finance reads neither.
CREATE FUNCTION public.attendance_json(p_tenant uuid, p_branch uuid, p_from date, p_to date, p_staff uuid, p_whole boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('branch_id', r.branch_id, 'branch', b.name, 'timezone', b.timezone, 'staff_id', r.staff_id, 'staff', s.display_name,
           'roles', (SELECT coalesce(jsonb_agg(x.role ORDER BY x.role), '[]'::jsonb) FROM public.staff_roles x WHERE x.tenant_id = p_tenant AND x.staff_id = r.staff_id),
           'date', r.work_date, 'starts', r.starts, 'ends', r.ends, 'came', r.came_at, 'left', r.left_at, 'leave', CASE WHEN p_whole OR r.leave_kind IS NULL THEN r.leave_kind ELSE 'away' END,
           'status', r.status, 'late', r.late_minutes, 'early', r.early_minutes, 'tolerance', r.tolerance, 'open', r.open, 'forgot', r.forgot, 'corrected', r.corrected,
           'stays', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'entries', (
                        SELECT jsonb_agg(jsonb_build_object('came', e.came_at, 'left', e.left_at, 'by', CASE WHEN e.reason IS NOT NULL THEN w.display_name END, 'as', CASE WHEN e.reason IS NOT NULL THEN e.entered_as END,
                                 'reason', CASE WHEN p_whole THEN e.reason END, 'corrected', e.reason IS NOT NULL, 'at', e.entered_at) ORDER BY e.entered_at, e.id)
                          FROM public.attendance_entries e JOIN public.staff w ON w.tenant_id = e.tenant_id AND w.id = e.entered_by WHERE e.tenant_id = p_tenant AND e.attendance_id = v.id)) ORDER BY v.n), '[]'::jsonb)
                       FROM unnest(r.stays) WITH ORDINALITY v(id, n))
         ) ORDER BY r.work_date, r.starts NULLS LAST, r.came_at, s.display_name, r.staff_id), '[]'::jsonb)
    FROM public.attendance_rows(p_tenant, p_branch, p_from, p_to, p_staff) r
    JOIN public.branches b ON b.tenant_id = p_tenant AND b.id = r.branch_id
    JOIN public.staff s ON s.tenant_id = p_tenant AND s.id = r.staff_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.attendance_json(uuid, uuid, date, date, uuid, boolean) FROM PUBLIC;--> statement-breakpoint

-- Kehadiran Staf of one branch, at most 62 days: Owner, Admin Pusat and finance of the clinic, the manager of the branch.
CREATE FUNCTION public.attendance_list(p_branch uuid, p_from date, p_to date, p_staff uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','manager','finance') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read attendance' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = p_branch;
  IF NOT FOUND OR a.role = 'manager' AND NOT EXISTS (
       SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = a.tenant_id AND sb.staff_id = a.staff_id AND sb.role = 'manager' AND sb.branch_id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 62 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: dates' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('branch_id', b.id, 'branch', b.name, 'timezone', b.timezone, 'today', public.roster_today(a.tenant_id, b.id), 'me', a.staff_id,
    'tolerance', (public.setting_value_at('SET-50', b.id, clock_timestamp()) #>> '{}')::integer,
    'since', (SELECT min((s.created_at AT TIME ZONE b.timezone)::date) FROM public.attendance_screens s WHERE s.tenant_id = a.tenant_id AND s.branch_id = b.id),
    'screens', CASE WHEN a.role = 'finance' THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'label', s.label, 'created_at', s.created_at) ORDER BY s.created_at, s.id)
        FROM public.attendance_screens s WHERE s.tenant_id = a.tenant_id AND s.branch_id = b.id AND s.revoked_at IS NULL), '[]'::jsonb) END,
    'rows', public.attendance_json(a.tenant_id, b.id, p_from, p_to, p_staff, a.role <> 'finance'));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.attendance_list(uuid, date, date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.attendance_list(uuid, date, date, uuid) TO clinic_app;--> statement-breakpoint

-- The newest stay of a person of the last eighteen hours, at p_branch when one is named. `current`: it is still the stay of now (until four hours after the shift, twelve after
-- Datang without a shift), so a second Datang is a double press and a later Pulang moves the first one.
CREATE FUNCTION public.attendance_last(p_tenant uuid, p_staff uuid, p_branch uuid, p_at timestamptz)
RETURNS TABLE (id uuid, branch_id uuid, work_date date, came_at timestamptz, left_at timestamptz, ends timestamptz, current boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT x.id, x.branch_id, x.work_date, x.came_at, x.left_at, h.ends, p_at <= coalesce(h.ends + interval '4 hours', x.came_at + interval '12 hours')
    FROM (SELECT v.* FROM public.attendance_stays(p_tenant, NULL, (p_at - interval '3 days')::date, (p_at + interval '2 days')::date, p_staff) v
           WHERE v.came_at IS NOT NULL ORDER BY v.came_at DESC, v.id DESC LIMIT 1) x
    LEFT JOIN LATERAL (SELECT max(s.ends) AS ends FROM public.attendance_shifts(p_tenant, x.branch_id, x.work_date, x.work_date, p_staff) s
                        WHERE x.came_at < s.ends AND coalesce(x.left_at, 'infinity') > s.starts) h ON true
   WHERE x.came_at > p_at - interval '18 hours' AND (p_branch IS NULL OR x.branch_id = p_branch)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.attendance_last(uuid, uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint

-- Kehadiran Saya: the caller's own rows at every branch, their newest stay of today, and whether a branch of theirs has a screen.
CREATE FUNCTION public.attendance_mine(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 62 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: dates' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('now', clock_timestamp(),
    'screens', (SELECT count(*) FROM public.attendance_screens s WHERE s.tenant_id = a.tenant_id AND s.revoked_at IS NULL AND public.attendance_place(a.tenant_id, a.staff_id, s.branch_id)),
    'last', (SELECT jsonb_build_object('id', o.id, 'branch', b.name, 'timezone', b.timezone, 'date', o.work_date, 'came', o.came_at, 'left', o.left_at, 'ends', o.ends)
               FROM public.attendance_last(a.tenant_id, a.staff_id, NULL, clock_timestamp()) o JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = o.branch_id WHERE o.current),
    'rows', public.attendance_json(a.tenant_id, NULL, p_from, p_to, a.staff_id, true));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.attendance_mine(date, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.attendance_mine(date, date) TO clinic_app;--> statement-breakpoint

-- Where a person may record: the branches they are assigned to; somebody without a branch (Owner, finance, CS pusat) at any branch of the clinic.
CREATE FUNCTION public.attendance_place(p_tenant uuid, p_staff uuid, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = p_tenant AND sb.staff_id = p_staff AND sb.branch_id = p_branch)
      OR NOT EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = p_tenant AND sb.staff_id = p_staff)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.attendance_place(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- Datang ('in') and Pulang ('out') of the caller, now. The code says the branch; the one of the minute before is still taken. A wrong code is an answer, not an error,
-- so that its row in the audit log stays; ten in ten minutes and nothing is taken for a while (a code of six digits can be guessed by a program).
CREATE FUNCTION public.attendance_mark(p_kind text, p_code text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  s record;
  o record;
  h record;
  v_now timestamptz;
  v_minute bigint;
  v_id uuid;
  v_today date;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF p_kind IS NULL OR p_kind NOT IN ('in','out') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM public.audit_events e WHERE e.tenant_id = a.tenant_id AND e.at > clock_timestamp() - interval '10 minutes' AND e.staff_id = a.staff_id
         AND e.action = 'access_denied' AND e.reason_code = 'attendance_code_refused') >= 10 THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'attendance_codes');
  END IF;
  v_now := clock_timestamp();
  v_minute := floor(extract(epoch FROM v_now) / 60)::bigint;
  SELECT x.id, x.branch_id, b.name, b.timezone INTO s
    FROM public.attendance_screens x JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id
   WHERE x.tenant_id = a.tenant_id AND x.revoked_at IS NULL AND public.attendance_place(a.tenant_id, a.staff_id, x.branch_id)
     AND p_code IN (public.attendance_code(x.token_hash, v_minute), public.attendance_code(x.token_hash, v_minute - 1))
   ORDER BY x.branch_id = a.branch_id DESC NULLS LAST, x.id LIMIT 1;
  IF NOT FOUND THEN
    PERFORM public.audit_append('access_denied', 'staff', a.staff_id, 'denied', 'attendance_code_refused');
    RETURN jsonb_build_object('ok', false, 'reason', 'attendance_code');
  END IF;
  SELECT * INTO o FROM public.attendance_last(a.tenant_id, a.staff_id, s.branch_id, v_now);
  -- two taps on one place: the button under the finger has become the other one
  IF v_now < coalesce(o.left_at, o.came_at) + interval '2 minutes' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: attendance_just_now' USING ERRCODE = '55000';
  END IF;
  IF p_kind = 'in' THEN
    IF o.current AND o.left_at IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: attendance_in' USING ERRCODE = '55000';
    END IF;
    v_today := (v_now AT TIME ZONE s.timezone)::date;
    SELECT x.* INTO h FROM public.attendance_shifts(a.tenant_id, s.branch_id, v_today - 1, v_today + 1, a.staff_id) x
     WHERE x.starts - interval '4 hours' <= v_now AND v_now < x.ends ORDER BY x.starts LIMIT 1;
    INSERT INTO public.staff_attendance (tenant_id, branch_id, staff_id, work_date) VALUES (a.tenant_id, s.branch_id, a.staff_id, coalesce(h.work_date, v_today)) RETURNING staff_attendance.id INTO v_id;
    INSERT INTO public.attendance_entries (tenant_id, attendance_id, came_at, screen_id, entered_by, entered_as) VALUES (a.tenant_id, v_id, v_now, s.id, a.staff_id, a.role);
  ELSE
    IF o.id IS NULL OR o.left_at IS NOT NULL AND NOT o.current THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: attendance_not_in' USING ERRCODE = '55000';
    END IF;
    v_id := o.id;
    INSERT INTO public.attendance_entries (tenant_id, attendance_id, came_at, left_at, screen_id, entered_by, entered_as) VALUES (a.tenant_id, v_id, o.came_at, v_now, s.id, a.staff_id, a.role);
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'kind', p_kind, 'branch', s.name, 'timezone', s.timezone, 'at', v_now);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.attendance_mark(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.attendance_mark(text, text) TO clinic_app;--> statement-breakpoint

-- The manager of the branch, Admin Pusat or Owner says how it was, with a reason: hours on the clock of the branch, or no Datang for somebody who was not there.
-- p_attendance NULL: nothing was recorded for that person on that day. Nobody corrects their own day; the Owner may, nobody stands above them. At most 92 days back.
CREATE FUNCTION public.attendance_correct(p_attendance uuid, p_branch uuid, p_staff uuid, p_date date, p_came time, p_left time, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  t public.staff_attendance;
  e public.attendance_entries;
  v_today date;
  v_near timestamptz;
  v_came timestamptz;
  v_left timestamptz;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','admin_pusat','manager') THEN -- first, so nothing is learned about which ids exist
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not correct attendance' USING ERRCODE = '42501';
  END IF;
  IF p_attendance IS NULL THEN
    t.branch_id := p_branch; t.staff_id := p_staff; t.work_date := p_date;
  ELSE
    SELECT * INTO t FROM public.staff_attendance x WHERE x.tenant_id = a.tenant_id AND x.id = p_attendance;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: attendance not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  b := public.branch_authorize(a.tenant_id, a.staff_id, a.role, t.branch_id, true);
  IF t.staff_id = a.staff_id AND a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: own_attendance' USING ERRCODE = '42501';
  END IF;
  v_today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  IF t.work_date IS NULL OR t.work_date > v_today OR t.work_date < v_today - 92 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: attendance_date' USING ERRCODE = '22023';
  END IF;
  IF p_attendance IS NULL AND NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = t.staff_id
       AND (public.attendance_place(a.tenant_id, s.id, b.id) OR EXISTS (SELECT 1 FROM public.staff_shifts x WHERE x.tenant_id = a.tenant_id AND x.staff_id = s.id AND x.branch_id = b.id AND x.shift_date = t.work_date))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF p_came IS NULL AND p_left IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: attendance_came' USING ERRCODE = '22023';
  END IF;
  SELECT x.* INTO e FROM public.attendance_entries x WHERE x.tenant_id = a.tenant_id AND x.attendance_id = t.id ORDER BY x.entered_at DESC, x.id DESC LIMIT 1;
  IF p_came IS NOT NULL THEN
    -- the hour typed is the one nearest to the shift, or to what was recorded: "00.20" of a shift from 22.00 is the next day
    v_came := (t.work_date + p_came) AT TIME ZONE b.timezone;
    SELECT x.starts INTO v_near FROM public.attendance_shifts(a.tenant_id, b.id, t.work_date, t.work_date, t.staff_id) x ORDER BY abs(extract(epoch FROM x.starts - coalesce(e.came_at, v_came))) LIMIT 1;
    v_near := coalesce(e.came_at, v_near);
    IF v_near IS NOT NULL AND abs(extract(epoch FROM v_came + interval '1 day' - v_near)) < abs(extract(epoch FROM v_came - v_near)) THEN
      v_came := v_came + interval '1 day';
    END IF;
    IF p_left IS NOT NULL THEN
      v_left := ((v_came AT TIME ZONE b.timezone)::date + p_left) AT TIME ZONE b.timezone;
      IF v_left <= v_came THEN
        v_left := v_left + interval '1 day';
      END IF;
    END IF;
    -- an hour that was not changed keeps its seconds
    v_came := CASE WHEN date_trunc('minute', e.came_at) = v_came THEN e.came_at ELSE v_came END;
    v_left := CASE WHEN date_trunc('minute', e.left_at) = v_left THEN e.left_at ELSE v_left END;
    IF greatest(v_came, v_left) > clock_timestamp() THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: attendance_future' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF e.id IS NOT NULL AND e.came_at IS NOT DISTINCT FROM v_came AND e.left_at IS NOT DISTINCT FROM v_left THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: attendance_same' USING ERRCODE = '55000';
  END IF;
  -- one person is in one place: no two stays over the same time (one without Pulang holds only its Datang), and one answer for a day without any
  IF EXISTS (SELECT 1 FROM public.attendance_stays(a.tenant_id, NULL, t.work_date - 1, t.work_date + 1, t.staff_id) x WHERE x.id IS DISTINCT FROM t.id AND
       CASE WHEN v_came IS NULL THEN t.id IS NULL AND x.branch_id = b.id AND x.work_date = t.work_date
            ELSE x.came_at < coalesce(v_left, v_came + interval '1 minute') AND v_came < coalesce(x.left_at, x.came_at + interval '1 minute') END) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: attendance_overlap' USING ERRCODE = '55000';
  END IF;
  IF t.id IS NULL THEN
    INSERT INTO public.staff_attendance (tenant_id, branch_id, staff_id, work_date) VALUES (a.tenant_id, b.id, t.staff_id, t.work_date) RETURNING * INTO t;
  END IF;
  INSERT INTO public.attendance_entries (tenant_id, attendance_id, came_at, left_at, reason, entered_by, entered_as) VALUES (a.tenant_id, t.id, v_came, v_left, btrim(p_reason), a.staff_id, a.role);
  IF t.staff_id <> a.staff_id THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, subject_kind, subject_id, raised_by) VALUES (a.tenant_id, 'attendance_corrected', t.staff_id, 'staff_attendance', t.id, a.staff_id);
  END IF;
  PERFORM public.audit_append('settings_change', 'staff_attendance', t.id, 'success', 'attendance_corrected');
  RETURN t.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.attendance_correct(uuid, uuid, uuid, date, time, time, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.attendance_correct(uuid, uuid, uuid, date, time, time, text) TO clinic_app;--> statement-breakpoint

-- ── The screen: paired and revoked by Owner, Admin Pusat and the manager of the branch; its link is shown once, only the hash is kept. ──
CREATE FUNCTION public.attendance_screen_pair(p_branch uuid, p_label text, p_token_hash text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  b := public.branch_authorize(a.tenant_id, a.staff_id, a.role, p_branch, true);
  IF length(btrim(coalesce(p_label, ''))) NOT BETWEEN 2 AND 60 OR coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: label' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.attendance_screens (tenant_id, branch_id, label, token_hash, created_by) VALUES (a.tenant_id, b.id, btrim(p_label), p_token_hash, a.staff_id) RETURNING attendance_screens.id INTO v_id;
  PERFORM public.audit_append('settings_change', 'attendance_screen', v_id, 'success', 'attendance_screen_paired');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.attendance_screen_pair(uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.attendance_screen_pair(uuid, text, text) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.attendance_screen_revoke(p_screen uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  x public.attendance_screens;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','admin_pusat','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not revoke screens' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO x FROM public.attendance_screens q WHERE q.tenant_id = a.tenant_id AND q.id = p_screen FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: screen not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.branch_authorize(a.tenant_id, a.staff_id, a.role, x.branch_id, true);
  IF x.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_revoked' USING ERRCODE = '55000';
  END IF;
  UPDATE public.attendance_screens SET revoked_at = clock_timestamp(), revoked_by = a.staff_id WHERE tenant_id = a.tenant_id AND id = x.id;
  PERFORM public.audit_append('settings_change', 'attendance_screen', x.id, 'success', 'attendance_screen_revoked');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.attendance_screen_revoke(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.attendance_screen_revoke(uuid) TO clinic_app;--> statement-breakpoint
-- Layar Kehadiran: called outside any tenant context with the sha256 of the link's token, as queue_display_feed. The branch, its clock and the code of this minute; no name, no
-- count, no id. Unknown or revoked: null.
CREATE FUNCTION public.attendance_screen_feed(p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x record;
  v_now timestamptz := clock_timestamp();
  v_minute bigint := floor(extract(epoch FROM v_now) / 60)::bigint;
BEGIN
  SELECT s.token_hash, b.name, b.timezone INTO x FROM public.attendance_screens s
    JOIN public.tenants_registry tr ON tr.id = s.tenant_id
    JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id
   WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND tr.lifecycle_state IN ('live','suspended');
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object('branch', x.name, 'timezone', x.timezone, 'code', public.attendance_code(x.token_hash, v_minute),
    'now', floor(extract(epoch FROM v_now) * 1000)::bigint, 'until', (v_minute + 1) * 60000);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.attendance_screen_feed(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.attendance_screen_feed(text) TO clinic_app;--> statement-breakpoint
-- public_site_reserved_slugs (on 0445): 'layar-kehadiran', the screen above, is no address of a clinic (parity: src/lib/hosts.ts).
CREATE OR REPLACE FUNCTION public.public_site_reserved_slugs() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY[
    'aftercare','antrean','api','apotek','audit','ekspor','hari-ini','jadwal',
    'jadwal-staf','kampanye','kasir','katalog','keluhan','kepatuhan','keuangan',
    'komisi','laporan','layanan','lead','logbook','masuk','otomasi','pasien',
    'pasienku','pembelian','pemeriksaan','pendampingan','pengaturan','pengguna-akses',
    'permintaan','persetujuan','persetujuan-tindakan','pesan','piutang','privasi',
    'ringkasan','ruang','satusehat','saya','simulasi','situs','staf','stok',
    'templat','vendor','verifikasi','terkunci','aktifkan-2fa','dev','undangan','layar-antrean',
    'media','klinikmu','ajukan-demo','pelimpahan','salinan-rekam-medis',
    'login','signin','sign-in','lupa-password','lupa-kata-sandi','forgot-password','reset-password',
    'daftar','register','signup','sign-up',
    'www','cname','asal','app','booking','admin','mail','stg','staging','status','ns1','ns2','mx','smtp','imap','pop','ftp','webmail',
    'autodiscover','autoconfig','cdn','static','assets','help','bantuan','support','dukungan','blog','docs','demo','test','m','pay','bayar',
    'webhook','klinik','pratinjau','daftar-cadangan','layar-kehadiran'
  ]::text[];
$$;
