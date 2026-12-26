-- 0588_branch_close_and_history: rsettings (AU-people-settings-16, AU-people-settings-26).
-- Closing a branch, beside making one: a last day (Hari terakhir buka) stops new work after it, Tutup Cabang ends it when nothing is left there, Buka Lagi undoes both.
-- Refused while live appointments, visits that are not finished, open cash shifts, stock, transfers on the way, purchase orders or held deposits remain; what is owed, who waits and
-- who works there is told and does not stop it. Nothing is deleted: patients, bills, records and their numbers stay, every report keeps the branch.
-- The code of a branch can be corrected while no bill, receipt or public page carries it.
-- And the history of a branch names what changed, before and after: branch_authorize keeps how the branch read, branch_changed writes the difference down (branch_changes).
-- Expand-only: three empty columns, one table, new functions, one trigger on six tables; earlier history keeps its lines without details.
ALTER TABLE public.branches ADD COLUMN closes_on date, ADD COLUMN closed_at timestamp with time zone, ADD COLUMN closed_by uuid,
  ADD CONSTRAINT branches_closed_by_fk FOREIGN KEY (tenant_id, closed_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  ADD CONSTRAINT branches_closed_check CHECK ((closed_at IS NULL) = (closed_by IS NULL) AND (closed_at IS NULL OR closes_on IS NOT NULL));--> statement-breakpoint
CREATE TABLE public.branch_changes (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  audit_event_id uuid NOT NULL,
  section text NOT NULL,
  changes jsonb NOT NULL,
  created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT branch_changes_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT branch_changes_event_key UNIQUE (tenant_id, audit_event_id),
  CONSTRAINT branch_changes_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
  CONSTRAINT branch_changes_check CHECK (section IN ('profile','hours','closures','rooms','devices','services') AND jsonb_typeof(changes) = 'array' AND jsonb_array_length(changes) > 0)
);--> statement-breakpoint
CREATE INDEX branch_changes_branch_idx ON public.branch_changes (tenant_id, branch_id, created_at DESC);--> statement-breakpoint
-- No grant and no policy: the Owner reads it through branch_history.
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.branch_changes', 'tenant-shared', 'org', '{}', 'branch_changed (src/modules/org/branches)', 'the branch that changed');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.branch_changes', 'never');--> statement-breakpoint
ALTER TABLE public.branch_changes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER branch_changes_guard BEFORE UPDATE OR DELETE ON public.branch_changes FOR EACH ROW EXECUTE FUNCTION public.branch_papers_guard();--> statement-breakpoint
ALTER TABLE public.branch_changes ENABLE ALWAYS TRIGGER branch_changes_guard;--> statement-breakpoint
CREATE TRIGGER branch_changes_no_truncate BEFORE TRUNCATE ON public.branch_changes FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.branch_changes ENABLE ALWAYS TRIGGER branch_changes_no_truncate;--> statement-breakpoint

-- How a branch reads now, per section: the words of the page are made there (labels.ts), names of staff and services as they are today. Internal.
CREATE FUNCTION public.branch_facts(p_tenant uuid, p_branch uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object(
    'profile', (SELECT jsonb_strip_nulls(jsonb_build_object('name', b.name, 'code', b.code, 'timezone', b.timezone, 'address', b.address, 'whatsapp_number', b.whatsapp_number, 'map_url', b.map_url,
        'licence_number', b.licence_number, 'nib', b.nib, 'facility_code', b.facility_code, 'satusehat_org_id', b.satusehat_org_id,
        'responsible_staff', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = b.tenant_id AND s.id = b.responsible_staff_id),
        'publish_from', to_char(b.publish_from AT TIME ZONE b.timezone, 'YYYY-MM-DD'), 'publish_until', to_char(b.publish_until AT TIME ZONE b.timezone, 'YYYY-MM-DD'),
        'closes_on', b.closes_on)) FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = p_branch),
    'hours', coalesce((SELECT jsonb_object_agg(h.weekday, h.v) FROM (
        SELECT x.weekday, string_agg(to_char(x.opens, 'HH24.MI') || '–' || CASE WHEN x.closes = time '23:59:59.999999' THEN '24.00' ELSE to_char(x.closes, 'HH24.MI') END, ', ' ORDER BY x.opens) AS v
          FROM public.branch_hours x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch GROUP BY x.weekday) h), '{}'::jsonb),
    'closures', coalesce((SELECT jsonb_object_agg(c.id, jsonb_build_object('date', c.closed_on, 'from', to_char(c.from_time, 'HH24.MI'), 'until', to_char(c.until_time, 'HH24.MI'), 'reason', c.reason))
        FROM public.branch_closures c WHERE c.tenant_id = p_tenant AND c.branch_id = p_branch), '{}'::jsonb),
    'rooms', coalesce((SELECT jsonb_object_agg(r.id, jsonb_build_object('name', r.name, 'kind', r.kind, 'active', r.is_active, 'satusehat', r.satusehat_location_id))
        FROM public.rooms r WHERE r.tenant_id = p_tenant AND r.branch_id = p_branch), '{}'::jsonb),
    'devices', coalesce((SELECT jsonb_object_agg(d.id, jsonb_build_object('name', d.label, 'kind', d.device_type, 'active', d.is_active))
        FROM public.branch_devices d WHERE d.tenant_id = p_tenant AND d.branch_id = p_branch), '{}'::jsonb),
    'services', coalesce((SELECT jsonb_object_agg(s.item_id, (SELECT v.name FROM public.catalog_versions v WHERE v.tenant_id = s.tenant_id AND v.item_id = s.item_id ORDER BY (v.state = 'active') DESC, v.version DESC LIMIT 1))
        FROM public.branch_services s WHERE s.tenant_id = p_tenant AND s.branch_id = p_branch), '{}'::jsonb))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_facts(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- A code that stands on a bill, a receipt or the public address of the branch is not changed any more. Internal.
CREATE FUNCTION public.branch_code_used(p_tenant uuid, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.branch_id = p_branch)
      OR EXISTS (SELECT 1 FROM public.receipts r WHERE r.tenant_id = p_tenant AND r.branch_id = p_branch)
      OR EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = p_branch AND b.publish_from <= clock_timestamp())
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_code_used(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.branches_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'branches are never deleted' USING ERRCODE = '42501';
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a branch keeps its id and tenant' USING ERRCODE = '42501';
  END IF;
  IF NEW.code <> OLD.code AND public.branch_code_used(OLD.tenant_id, OLD.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: code_in_use' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.branch_authorize(p_tenant uuid, p_staff uuid, p_role text, p_branch uuid, p_operational boolean)
 RETURNS branches
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  b public.branches;
BEGIN
  IF NOT (p_role IN ('owner','admin_pusat') OR p_operational AND p_role = 'manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not change this part of the branch' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM public.branches WHERE tenant_id = p_tenant AND id = p_branch FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_role = 'manager' AND NOT EXISTS (
       SELECT 1 FROM public.staff_branches sb
        WHERE sb.tenant_id = p_tenant AND sb.staff_id = p_staff AND sb.role = 'manager' AND sb.branch_id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  -- What the branch reads like before this command, so branch_changed can write down what became different (0588). Only inside this transaction.
  PERFORM set_config('app.branch_before', (coalesce(NULLIF(current_setting('app.branch_before', true), '')::jsonb, '{}'::jsonb) || jsonb_build_object(p_branch::text, public.branch_facts(p_tenant, p_branch)))::text, true);
  RETURN b;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.branch_changed(p_branch uuid, p_section text, p_object_kind text, p_object uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_event uuid;
  v_all jsonb := coalesce(NULLIF(current_setting('app.branch_before', true), '')::jsonb, '{}'::jsonb);
  v_before jsonb := v_all -> p_branch::text -> p_section;
  v_now jsonb;
  v_changes jsonb;
BEGIN
  v_event := public.audit_append('settings_change', p_object_kind, p_object, 'success', 'branch_' || p_section);
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (p_branch, 'BranchChanged', 'branch', p_branch, jsonb_build_object('branch_id', p_branch, 'section', p_section));
  IF v_all ? p_branch::text THEN
    v_now := public.branch_facts(public.app_tenant_id(), p_branch);
    SELECT jsonb_agg(jsonb_build_object('key', k.key, 'before', v_before -> k.key, 'after', v_now -> p_section -> k.key) ORDER BY k.key) INTO v_changes
      FROM (SELECT jsonb_object_keys(coalesce(v_before, '{}'::jsonb)) AS key UNION SELECT jsonb_object_keys(coalesce(v_now -> p_section, '{}'::jsonb))) k
     WHERE v_before -> k.key IS DISTINCT FROM v_now -> p_section -> k.key;
    IF v_changes IS NOT NULL THEN
      INSERT INTO public.branch_changes (tenant_id, branch_id, audit_event_id, section, changes) VALUES (public.app_tenant_id(), p_branch, v_event, p_section, v_changes);
    END IF;
    PERFORM set_config('app.branch_before', (v_all || jsonb_build_object(p_branch::text, v_now))::text, true);
  END IF;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.branch_is_open(p_branch uuid, p_from timestamp with time zone, p_until timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT coalesce((
    SELECT CASE
      WHEN p_from IS NULL OR (p_until IS NOT NULL AND p_until < p_from) THEN false
      WHEN p_until IS NULL OR p_until = p_from THEN
        EXISTS (SELECT 1 FROM public.branch_hours h
                 WHERE h.tenant_id = b.tenant_id AND h.branch_id = b.id
                   AND h.weekday = extract(dow FROM (p_from AT TIME ZONE b.timezone))
                   AND h.opens <= (p_from AT TIME ZONE b.timezone)::time AND (p_from AT TIME ZONE b.timezone)::time < h.closes)
        AND NOT EXISTS (SELECT 1 FROM public.branch_closures c
                         WHERE c.tenant_id = b.tenant_id AND c.branch_id = b.id AND c.closed_on = (p_from AT TIME ZONE b.timezone)::date
                           AND (c.from_time IS NULL OR (c.from_time <= (p_from AT TIME ZONE b.timezone)::time AND (p_from AT TIME ZONE b.timezone)::time < c.until_time)))
      ELSE
        -- One local date (an interval ending exactly at midnight counts as ending on that date).
        (p_from AT TIME ZONE b.timezone)::date = ((p_until - interval '1 microsecond') AT TIME ZONE b.timezone)::date
        AND EXISTS (SELECT 1 FROM public.branch_hours h
                     WHERE h.tenant_id = b.tenant_id AND h.branch_id = b.id
                       AND h.weekday = extract(dow FROM (p_from AT TIME ZONE b.timezone))
                       AND h.opens <= (p_from AT TIME ZONE b.timezone)::time
                       -- the last instant inside the interval is before closing; "24:00" is stored as 23:59:59.999999,
                       -- so an interval ending at midnight has its last instant equal to it: allowed with <=
                       AND (((p_until - interval '1 microsecond') AT TIME ZONE b.timezone)::time < h.closes
                            OR (h.closes = time '23:59:59.999999' AND ((p_until - interval '1 microsecond') AT TIME ZONE b.timezone)::time = h.closes)))
        AND NOT EXISTS (SELECT 1 FROM public.branch_closures c
                         WHERE c.tenant_id = b.tenant_id AND c.branch_id = b.id AND c.closed_on = (p_from AT TIME ZONE b.timezone)::date
                           AND (c.from_time IS NULL OR (c.from_time < ((p_until - interval '1 microsecond') AT TIME ZONE b.timezone)::time
                                                        AND (p_from AT TIME ZONE b.timezone)::time < c.until_time)))
    END
      FROM public.branches b
     WHERE b.tenant_id = public.app_tenant_id() AND b.id = p_branch AND public.app_staff_id() IS NOT NULL
       AND b.closed_at IS NULL AND (b.closes_on IS NULL OR (p_from AT TIME ZONE b.timezone)::date <= b.closes_on)), false)
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.branch_open_on(p_tenant uuid, p_branch uuid, p_day date)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT (NOT EXISTS (SELECT 1 FROM public.branch_hours h WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch)
          OR EXISTS (SELECT 1 FROM public.branch_hours h WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch AND h.weekday = extract(dow FROM p_day)))
     AND NOT EXISTS (SELECT 1 FROM public.branch_closures c WHERE c.tenant_id = p_tenant AND c.branch_id = p_branch AND c.closed_on = p_day AND c.from_time IS NULL)
     AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = p_branch AND b.closes_on < p_day)
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.branch_open_days(p_tenant uuid, p_branch uuid, p_from date, p_to date)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM public.branch_hours h WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch) THEN
    (SELECT count(*)::int FROM generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d
      WHERE EXISTS (SELECT 1 FROM public.branch_hours h WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch AND h.weekday = extract(dow FROM d))
        AND NOT EXISTS (SELECT 1 FROM public.branch_closures c WHERE c.tenant_id = p_tenant AND c.branch_id = p_branch AND c.closed_on = d::date AND c.from_time IS NULL)
        AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = p_branch AND b.closes_on < d::date)) END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.branch_paper_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '15s'
AS $function$
DECLARE
  k record;
  v_threshold integer;
  v_alert uuid;
  v_sent integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'branch_paper_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR k IN
    SELECT p.id, p.branch_id, p.private, t.d AS today, p.valid_until - t.d AS days
      FROM public.branch_papers p
      JOIN public.tenants_registry r ON r.id = p.tenant_id AND r.lifecycle_state IN ('onboarding','live','suspended')
      JOIN public.branches b ON b.tenant_id = p.tenant_id AND b.id = p.branch_id AND b.closed_at IS NULL
     CROSS JOIN LATERAL (SELECT coalesce(p_today, (clock_timestamp() AT TIME ZONE b.timezone)::date) AS d) t
     WHERE p.tenant_id = p_tenant AND p.valid_until - t.d BETWEEN 0 AND 60
       AND NOT EXISTS (SELECT 1 FROM public.branch_papers n WHERE n.tenant_id = p.tenant_id AND n.branch_id = p.branch_id AND n.kind = p.kind AND lower(n.title) IS NOT DISTINCT FROM lower(p.title) AND (n.recorded_at, n.id) > (p.recorded_at, p.id))
     ORDER BY p.id
  LOOP
    v_threshold := CASE WHEN k.days <= 7 THEN 7 WHEN k.days <= 30 THEN 30 ELSE 60 END;
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.branch_paper_alerts x WHERE x.tenant_id = p_tenant AND x.paper_id = k.id AND x.threshold <= v_threshold);
    v_alert := NULL;
    INSERT INTO public.branch_paper_alerts (tenant_id, paper_id, threshold, alerted_on) VALUES (p_tenant, k.id, v_threshold, k.today)
      ON CONFLICT (tenant_id, paper_id, threshold) DO NOTHING RETURNING id INTO v_alert;
    CONTINUE WHEN v_alert IS NULL;
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
    SELECT p_tenant, 'branch_paper_expiry', x.role, k.branch_id, 'branch_paper', k.id FROM unnest(ARRAY['owner','admin_pusat','facility_head']) AS x(role)
     WHERE NOT k.private OR x.role <> 'facility_head';
    v_sent := v_sent + 1;
  END LOOP;
  RETURN v_sent;
END
$function$;--> statement-breakpoint

CREATE FUNCTION public.branch_set_code(p_branch uuid, p_code text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  b public.branches := public.branch_authorize(a.tenant_id, a.staff_id, a.role, p_branch, false);
  v_code text := upper(btrim(coalesce(p_code, '')));
BEGIN
  IF v_code !~ '^[A-Z0-9][A-Z0-9-]{1,15}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: code' USING ERRCODE = '22023';
  END IF;
  IF v_code = b.code THEN
    RETURN;
  END IF;
  IF public.branch_code_used(a.tenant_id, p_branch) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: code_in_use' USING ERRCODE = '55000';
  END IF;
  BEGIN
    UPDATE public.branches SET code = v_code WHERE tenant_id = a.tenant_id AND id = p_branch;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: code already used' USING ERRCODE = '23505';
  END;
  PERFORM public.branch_changed(p_branch, 'profile', 'branch', p_branch);
END
$$;--> statement-breakpoint

-- What is left at a branch. stops: it has to be finished or moved first. `after`: of the appointments, those after the last day. Internal.
CREATE FUNCTION public.branch_left(p_tenant uuid, p_branch uuid) RETURNS TABLE (kind text, n integer, later integer, stops boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH b AS (SELECT * FROM public.branches x WHERE x.tenant_id = p_tenant AND x.id = p_branch)
  SELECT 'appointments', count(*)::int, (count(*) FILTER (WHERE (q.starts_at AT TIME ZONE b.timezone)::date > b.closes_on))::int, true
    FROM b JOIN public.appointments q ON q.tenant_id = p_tenant AND q.branch_id = p_branch WHERE q.state IN ('booked','confirmed') OR q.state = 'held' AND q.hold_until > clock_timestamp()
  UNION ALL SELECT 'visits', count(*)::int, 0, true FROM public.visits q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.closed_at IS NULL
  UNION ALL SELECT 'cash', count(*)::int, 0, true FROM public.cash_shifts q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.state <> 'closed'
  UNION ALL SELECT 'stock', count(DISTINCT q.item_id)::int, 0, true FROM public.stock_batches q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.quantity > 0
  UNION ALL SELECT 'transfers', count(*)::int, 0, true FROM public.depot_transfers q WHERE q.tenant_id = p_tenant AND q.kind = 'inter' AND q.state = 'sent' AND p_branch IN (q.from_branch_id, q.to_branch_id)
  UNION ALL SELECT 'orders', count(*)::int, 0, true FROM public.purchase_orders q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.state IN ('draft','sent','partially_received')
  UNION ALL SELECT 'deposits', count(*)::int, 0, true FROM public.booking_deposits q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.state = 'held'
  UNION ALL SELECT 'waitlist', count(*)::int, 0, false FROM public.waitlist_entries q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.state IN ('waiting','offered')
  UNION ALL SELECT 'receivables', count(*)::int, 0, false FROM public.receivables q WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch AND q.amount > q.collected_amount + q.written_off_amount AND q.state <> 'opening_reversed'
  UNION ALL SELECT 'staff', count(DISTINCT s.id)::int, 0, false FROM public.staff_branches q JOIN public.staff s ON s.tenant_id = q.tenant_id AND s.id = q.staff_id
      JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
     WHERE q.tenant_id = p_tenant AND q.branch_id = p_branch
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_left(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.branch_close_get(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not close a branch' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = p_branch;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('closed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = b.closed_by), 'code_used', public.branch_code_used(a.tenant_id, p_branch),
    'last', NOT EXISTS (SELECT 1 FROM public.branches o WHERE o.tenant_id = a.tenant_id AND o.id <> p_branch AND o.closed_at IS NULL AND o.closes_on IS NULL),
    'left', CASE WHEN b.closed_at IS NULL THEN coalesce((SELECT jsonb_agg(jsonb_build_object('kind', l.kind, 'n', l.n, 'after', l.later, 'stops', l.stops)) FROM public.branch_left(a.tenant_id, p_branch) l WHERE l.n > 0), '[]'::jsonb) ELSE '[]'::jsonb END);
END
$$;--> statement-breakpoint

-- The site keeps the branch until its last day has passed. A window that would begin after that is emptied. Internal.
CREATE FUNCTION public.branch_last_day(p_tenant uuid, p_branch uuid, p_last date) RETURNS void
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  UPDATE public.branches b SET closes_on = p_last,
      publish_from = CASE WHEN p_last IS NOT NULL AND b.publish_from >= e.ends THEN NULL ELSE b.publish_from END,
      publish_until = CASE WHEN p_last IS NULL THEN CASE WHEN b.publish_until = e.ended THEN NULL ELSE b.publish_until END
                           WHEN b.publish_from IS NULL OR b.publish_from >= e.ends THEN NULL
                           WHEN b.publish_until IS NULL OR b.publish_until > e.ends OR b.publish_until = e.ended THEN e.ends ELSE b.publish_until END
    FROM (SELECT x.id, ((p_last + 1)::timestamp AT TIME ZONE x.timezone) AS ends, ((x.closes_on + 1)::timestamp AT TIME ZONE x.timezone) AS ended FROM public.branches x WHERE x.tenant_id = p_tenant AND x.id = p_branch) e
   WHERE b.tenant_id = p_tenant AND b.id = p_branch AND e.id = b.id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_last_day(uuid, uuid, date) FROM PUBLIC;--> statement-breakpoint

-- The last day (null: no longer closing). Appointments after it stay: they are listed, moved or cancelled one by one before the branch can close.
CREATE FUNCTION public.branch_close_plan(p_branch uuid, p_last date) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  b public.branches := public.branch_authorize(a.tenant_id, a.staff_id, a.role, p_branch, false);
BEGIN
  IF b.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_closed' USING ERRCODE = '55000';
  END IF;
  IF p_last IS NOT DISTINCT FROM b.closes_on THEN
    RETURN;
  END IF;
  IF p_last IS NOT NULL THEN
    IF p_last NOT BETWEEN (clock_timestamp() AT TIME ZONE b.timezone)::date AND (clock_timestamp() AT TIME ZONE b.timezone)::date + 730 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: last_day' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.branches o WHERE o.tenant_id = a.tenant_id AND o.id <> p_branch AND o.closed_at IS NULL AND o.closes_on IS NULL) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: last_branch' USING ERRCODE = '55000';
    END IF;
  END IF;
  PERFORM public.branch_last_day(a.tenant_id, p_branch, p_last);
  PERFORM public.branch_changed(p_branch, 'profile', 'branch', p_branch);
END
$$;--> statement-breakpoint

CREATE FUNCTION public.branch_close(p_branch uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  b public.branches := public.branch_authorize(a.tenant_id, a.staff_id, a.role, p_branch, false);
  v_today date := (clock_timestamp() AT TIME ZONE b.timezone)::date;
BEGIN
  IF b.closed_at IS NOT NULL THEN
    RETURN; -- the second press
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches o WHERE o.tenant_id = a.tenant_id AND o.id <> p_branch AND o.closed_at IS NULL AND o.closes_on IS NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: last_branch' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.branch_left(a.tenant_id, p_branch) l WHERE l.stops AND l.n > 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: work_left' USING ERRCODE = '55000';
  END IF;
  PERFORM public.branch_last_day(a.tenant_id, p_branch, least(coalesce(b.closes_on, v_today), v_today));
  UPDATE public.branches SET closed_at = clock_timestamp(), closed_by = a.staff_id WHERE tenant_id = a.tenant_id AND id = p_branch;
  PERFORM public.branch_changed(p_branch, 'closed', 'branch', p_branch);
END
$$;--> statement-breakpoint

CREATE FUNCTION public.branch_reopen(p_branch uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  b public.branches := public.branch_authorize(a.tenant_id, a.staff_id, a.role, p_branch, false);
BEGIN
  IF b.closed_at IS NULL THEN
    RETURN;
  END IF;
  UPDATE public.branches SET closed_at = NULL, closed_by = NULL WHERE tenant_id = a.tenant_id AND id = p_branch;
  PERFORM public.branch_last_day(a.tenant_id, p_branch, NULL);
  PERFORM public.branch_changed(p_branch, 'reopened', 'branch', p_branch);
END
$$;--> statement-breakpoint

-- New work at a branch that closed, or after its last day, is refused where it is written, whichever screen or worker writes it. The share lock makes closing wait for work that is
-- being written, and the other way round.
CREATE FUNCTION public.branch_open_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  n jsonb := to_jsonb(NEW);
  b record;
BEGIN
  SELECT x.closes_on, x.closed_at, x.timezone INTO b FROM public.branches x WHERE x.tenant_id = NEW.tenant_id AND x.id = (n ->> TG_ARGV[0])::uuid FOR SHARE;
  IF b.closed_at IS NOT NULL OR b.closes_on < (CASE TG_ARGV[1] WHEN '' THEN (clock_timestamp() AT TIME ZONE b.timezone)::date WHEN 'shift_date' THEN (n ->> 'shift_date')::date
       ELSE ((n ->> TG_ARGV[1])::timestamptz AT TIME ZONE b.timezone)::date END) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: branch_closed' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_open_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER appointments_branch_open BEFORE INSERT ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.branch_open_guard('branch_id', 'starts_at');--> statement-breakpoint
ALTER TABLE public.appointments ENABLE ALWAYS TRIGGER appointments_branch_open;--> statement-breakpoint
CREATE TRIGGER staff_shifts_branch_open BEFORE INSERT ON public.staff_shifts FOR EACH ROW EXECUTE FUNCTION public.branch_open_guard('branch_id', 'shift_date');--> statement-breakpoint
ALTER TABLE public.staff_shifts ENABLE ALWAYS TRIGGER staff_shifts_branch_open;--> statement-breakpoint
CREATE TRIGGER purchase_orders_branch_open BEFORE INSERT ON public.purchase_orders FOR EACH ROW EXECUTE FUNCTION public.branch_open_guard('branch_id', '');--> statement-breakpoint
ALTER TABLE public.purchase_orders ENABLE ALWAYS TRIGGER purchase_orders_branch_open;--> statement-breakpoint
CREATE TRIGGER depot_transfers_branch_open BEFORE INSERT ON public.depot_transfers FOR EACH ROW WHEN (NEW.kind = 'inter') EXECUTE FUNCTION public.branch_open_guard('to_branch_id', '');--> statement-breakpoint
ALTER TABLE public.depot_transfers ENABLE ALWAYS TRIGGER depot_transfers_branch_open;--> statement-breakpoint
-- A visit and a cash shift may still be needed after the last day to finish what is left, so these two stop only when the branch has closed.
CREATE FUNCTION public.branch_closed_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM 1 FROM public.branches x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.branch_id AND x.closed_at IS NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: branch_closed' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_closed_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER visits_branch_open BEFORE INSERT ON public.visits FOR EACH ROW EXECUTE FUNCTION public.branch_closed_guard();--> statement-breakpoint
ALTER TABLE public.visits ENABLE ALWAYS TRIGGER visits_branch_open;--> statement-breakpoint
CREATE TRIGGER cash_shifts_branch_open BEFORE INSERT ON public.cash_shifts FOR EACH ROW EXECUTE FUNCTION public.branch_closed_guard();--> statement-breakpoint
ALTER TABLE public.cash_shifts ENABLE ALWAYS TRIGGER cash_shifts_branch_open;--> statement-breakpoint

-- The last changes of a branch, newest first, with what became different where it was written down. The Owner, as the audit log.
CREATE FUNCTION public.branch_history(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: history of a branch' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('at', x.at, 'section', substr(x.reason_code, 8), 'by', s.display_name, 'changes', x.changes) ORDER BY x.seq DESC) FROM (
      SELECT e.at, e.seq, e.reason_code, e.staff_id, c.changes FROM public.audit_events e LEFT JOIN public.branch_changes c ON c.tenant_id = e.tenant_id AND c.audit_event_id = e.id
       WHERE e.tenant_id = a.tenant_id AND e.action = 'settings_change' AND e.reason_code LIKE 'branch\_%'
         AND (c.branch_id = p_branch OR c.id IS NULL AND e.object_id IN (SELECT p_branch UNION ALL SELECT r.id FROM public.rooms r WHERE r.tenant_id = a.tenant_id AND r.branch_id = p_branch
           UNION ALL SELECT d.id FROM public.branch_devices d WHERE d.tenant_id = a.tenant_id AND d.branch_id = p_branch UNION ALL SELECT o.id FROM public.branch_closures o WHERE o.tenant_id = a.tenant_id AND o.branch_id = p_branch))
       ORDER BY e.seq DESC LIMIT 20) x
    LEFT JOIN public.staff s ON s.tenant_id = a.tenant_id AND s.id = x.staff_id), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_set_code(uuid, text), public.branch_close_get(uuid), public.branch_close_plan(uuid, date), public.branch_close(uuid), public.branch_reopen(uuid), public.branch_history(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.branch_set_code(uuid, text), public.branch_close_get(uuid), public.branch_close_plan(uuid, date), public.branch_close(uuid), public.branch_reopen(uuid), public.branch_history(uuid) TO clinic_app;
