-- 0553 (AU-money-4): the 72 hours of a request about personal data and of a data breach are seen before they are over: on the first page and in the bell.
--   privacy_deadlines()            what waits now, for the privacy officers (the Owner, and an Admin Pusat with the data-protection duty): counts, the
--                                  nearest deadline and, when one matter waits alone, its id. No name, no text.
--   privacy_deadline_scan_tenant   the worker, every five minutes: a notice when 24 hours or less are left, and one when the time is over.
--   triggers                       the notices leave the bell when the matter is answered.
-- A prospective patient's request that was put off with a reason ('held') has had its answer: it stays on its own list and is not counted here.
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('data_request_near', 'Permintaan data pribadi: waktu menjawab tinggal 24 jam atau kurang', '{owner,admin_pusat}', '{data_subject_request,contact_clearing}', false),
  ('data_request_late', 'Permintaan data pribadi: waktu menjawab sudah lewat', '{owner,admin_pusat}', '{data_subject_request,contact_clearing}', false),
  ('breach_near', 'Kebocoran data: waktu memberi tahu tinggal 24 jam atau kurang', '{owner,admin_pusat}', '{breach}', false),
  ('breach_late', 'Kebocoran data: waktu memberi tahu sudah lewat', '{owner,admin_pusat}', '{breach}', false);--> statement-breakpoint

-- The matters of a clinic that still wait inside their 72 hours or past them. One definition for the first page and the bell.
CREATE FUNCTION public.privacy_waiting(p_tenant uuid) RETURNS TABLE (kind text, id uuid, deadline_at timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'data_subject_request', r.id, r.deadline_at FROM public.data_subject_requests r WHERE r.tenant_id = p_tenant AND r.state <> 'closed'
  UNION ALL
  SELECT 'contact_clearing', k.id, k.due_at FROM public.contact_clearings k WHERE k.tenant_id = p_tenant AND k.state = 'open'
  UNION ALL
  SELECT 'breach', b.id, b.deadline_at FROM public.breaches b WHERE b.tenant_id = p_tenant AND b.state IN ('open','assessed')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.privacy_waiting(uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.privacy_deadlines() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_now timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT public.privacy_officer() THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the privacy officers read the privacy deadlines' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('kind', x.kind, 'n', x.n, 'late', x.late, 'minutes', x.minutes, 'id', x.only_id) ORDER BY x.minutes) FROM (
    SELECT w.kind, count(*) AS n, count(*) FILTER (WHERE w.deadline_at < v_now) AS late,
           floor(extract(epoch FROM min(w.deadline_at) - v_now) / 60)::bigint AS minutes,
           CASE WHEN count(*) = 1 THEN min(w.id::text) END AS only_id
      FROM public.privacy_waiting(a.tenant_id) w GROUP BY w.kind) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.privacy_deadlines() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.privacy_deadlines() TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.privacy_deadline_scan_tenant(p_tenant uuid, p_now timestamptz DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_n integer;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'privacy_deadline_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  -- the time is over: that notice takes the place of the earlier one
  PERFORM public.notification_settle(p_tenant, w.id, '{data_request_near,breach_near}', true) FROM public.privacy_waiting(p_tenant) w WHERE w.deadline_at <= v_now;
  -- The matter itself is the source, so each recipient is told once of each stage, however often this runs; an officer named later is told as well.
  INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, subject_kind, subject_id, source_event_id, created_at)
  SELECT p_tenant, CASE w.kind WHEN 'breach' THEN 'breach' ELSE 'data_request' END || CASE WHEN w.deadline_at <= v_now THEN '_late' ELSE '_near' END,
         x.role, x.staff, w.kind, w.id, w.id, v_now
    FROM public.privacy_waiting(p_tenant) w
   CROSS JOIN (SELECT 'owner' AS role, NULL::uuid AS staff UNION ALL
               SELECT DISTINCT NULL, d.staff_id FROM public.staff_duties d JOIN public.staff_roles r ON r.tenant_id = d.tenant_id AND r.staff_id = d.staff_id AND r.role = 'admin_pusat'
                WHERE d.tenant_id = p_tenant AND d.duty = 'data_protection' AND d.ended_at IS NULL) x
   WHERE w.deadline_at <= v_now + interval '24 hours'
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.privacy_deadline_scan_tenant(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.privacy_deadline_scan_tenant(uuid, timestamptz) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.privacy_deadline_settle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.privacy_waiting(NEW.tenant_id) w WHERE w.id = NEW.id) THEN
    PERFORM public.notification_settle(NEW.tenant_id, NEW.id, '{data_request_near,data_request_late,breach_near,breach_late,contact_request_new}', true);
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.privacy_deadline_settle() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER data_subject_requests_settle_deadlines AFTER UPDATE OF state ON public.data_subject_requests FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.privacy_deadline_settle();--> statement-breakpoint
CREATE TRIGGER contact_clearings_settle_deadlines AFTER UPDATE OF state ON public.contact_clearings FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.privacy_deadline_settle();--> statement-breakpoint
CREATE TRIGGER breaches_settle_deadlines AFTER UPDATE OF state ON public.breaches FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION public.privacy_deadline_settle();
