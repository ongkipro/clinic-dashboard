-- PF-8 (PR-14, PR-95): what became of the packages a clinic sold, per package and month of sale: sold, sessions used, asleep, ended with sessions left, finished, bought again,
-- and the value still owed. Read before a new package or promo. Owner, and the manager for the packages his own branch sold.
--   * One line per package that was sold: a restored package (0220) is the same sale going on, a shared package (PR-93) is the buyer's. A package of the old system has no
--     month of sale here.
--   * The value owed comes from the movements of the package liability (subledger_movements), so the whole clinic's total is the closing of that ledger to the rupiah.
--   * Asleep: sessions left, none reserved, not ended, nothing used for more than 60 days since the last session or the sale.
--   * Bought again: the same patient bought any package between this sale and 60 days after its last session.
-- Expand only: three new functions. Rollback: drop them. Names and money of patients to the manager: REVIEW_REQUIRED.
CREATE FUNCTION public.package_report_rows(p_tenant uuid, p_branch uuid, p_item uuid, p_at timestamptz, OUT id uuid, OUT open_id uuid, OUT item_id uuid, OUT month text, OUT branch_id uuid, OUT patient_id uuid, OUT sold_at timestamptz,
  OUT price bigint, OUT used integer, OUT sessions integer, OUT last_at timestamptz, OUT last_day date, OUT fate text, OUT again boolean, OUT owed bigint) RETURNS SETOF record
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH RECURSIVE c AS (
    SELECT pk.id AS root, pk.id AS leaf, 1 AS n FROM public.packages pk WHERE pk.tenant_id = p_tenant AND pk.restored_from_id IS NULL AND (p_branch IS NULL OR pk.sold_branch_id = p_branch) AND (p_item IS NULL OR pk.item_id = p_item)
    UNION ALL SELECT c.root, r.id, c.n + 1 FROM c JOIN public.packages r ON r.tenant_id = p_tenant AND r.restored_from_id = c.leaf),
  l AS (SELECT DISTINCT ON (c.root) c.root, c.leaf FROM c ORDER BY c.root, c.n DESC),
  s AS (SELECT c.root, count(*) FILTER (WHERE x.state = 'redeemed')::integer AS used, max(x.redeemed_at) FILTER (WHERE x.state = 'redeemed') AS last_at,
               count(*) FILTER (WHERE x.state = 'available' AND c.leaf = l.leaf)::integer AS free, count(*) FILTER (WHERE x.state = 'reserved' AND c.leaf = l.leaf)::integer AS held, count(*) FILTER (WHERE x.state = 'closed' AND c.leaf = l.leaf)::integer AS lost
          FROM c JOIN l ON l.root = c.root JOIN public.package_sessions x ON x.tenant_id = p_tenant AND x.package_id = c.leaf GROUP BY 1),
  m AS (SELECT c.root, sum(v.amount)::bigint AS owed FROM public.subledger_movements(p_tenant, ARRAY['package_liability']) v JOIN c ON c.leaf = v.object_id WHERE v.ledger = 'package_liability' GROUP BY 1)
  SELECT pk.id, k.id, pk.item_id, CASE WHEN NOT pk.is_opening THEN to_char(pk.created_at AT TIME ZONE b.timezone, 'YYYY-MM') END, pk.sold_branch_id, public.patient_canonical(p_tenant, pk.patient_id), pk.created_at, pk.price,
         coalesce(s.used, 0), coalesce(s.used + s.free + s.held + s.lost, 0), s.last_at, public.package_last_day(k),
         CASE WHEN k.state = 'cancelled' THEN 'cancelled'
              WHEN coalesce(s.free + s.held + s.lost, 0) = 0 THEN 'finished'
              WHEN k.state = 'expired' OR public.package_ends_at(k) <= p_at THEN 'ended'
              WHEN s.held = 0 AND greatest(pk.created_at, k.created_at, s.last_at) < p_at - interval '60 days' THEN 'asleep'
              ELSE 'running' END,
         EXISTS (SELECT 1 FROM public.packages o WHERE o.tenant_id = p_tenant AND o.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, pk.patient_id))) AND o.id <> pk.id
                   AND o.restored_from_id IS NULL AND NOT o.is_opening AND o.state <> 'cancelled' AND o.created_at > pk.created_at AND o.created_at <= coalesce(s.last_at, pk.created_at) + interval '60 days'),
         coalesce(m.owed, 0)
    FROM l JOIN public.packages pk ON pk.tenant_id = p_tenant AND pk.id = l.root JOIN public.packages k ON k.tenant_id = p_tenant AND k.id = l.leaf JOIN public.branches b ON b.tenant_id = p_tenant AND b.id = pk.sold_branch_id
    LEFT JOIN s ON s.root = l.root LEFT JOIN m ON m.root = l.root
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.package_report_rows(uuid, uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.report_packages(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','manager'], p_branch);
BEGIN
  RETURN (
    SELECT jsonb_build_object('branch_id', a.branch_id, 'rows', coalesce(jsonb_agg(jsonb_build_object('item_id', g.item_id, 'month', g.month, 'sold', g.sold, 'price', g.price, 'cancelled', g.cancelled, 'used', g.used, 'sessions', g.sessions,
             'running', g.running, 'asleep', g.asleep, 'ended', g.ended, 'finished', g.finished, 'again', g.again, 'owed', g.owed,
             'name', (SELECT v.name FROM public.catalog_versions v WHERE v.tenant_id = a.tenant_id AND v.item_id = g.item_id ORDER BY v.state = 'active' DESC, v.version DESC LIMIT 1)) ORDER BY g.month DESC NULLS LAST, g.item_id), '[]'::jsonb))
      FROM (SELECT r.item_id, r.month, count(*) FILTER (WHERE r.fate <> 'cancelled') AS sold, coalesce(sum(r.price) FILTER (WHERE r.fate <> 'cancelled'), 0) AS price, count(*) FILTER (WHERE r.fate = 'cancelled') AS cancelled,
                   coalesce(sum(r.used) FILTER (WHERE r.fate <> 'cancelled'), 0) AS used, coalesce(sum(r.sessions) FILTER (WHERE r.fate <> 'cancelled'), 0) AS sessions, count(*) FILTER (WHERE r.fate = 'running') AS running,
                   count(*) FILTER (WHERE r.fate = 'asleep') AS asleep, count(*) FILTER (WHERE r.fate = 'ended') AS ended, count(*) FILTER (WHERE r.fate = 'finished') AS finished,
                   count(*) FILTER (WHERE r.fate = 'finished' AND r.again) AS again, sum(r.owed) AS owed
              FROM public.package_report_rows(a.tenant_id, a.branch_id, NULL, clock_timestamp()) r GROUP BY r.item_id, r.month) g);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.report_packages(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.report_packages(uuid) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.report_package_people(p_item uuid, p_branch uuid) RETURNS jsonb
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
             'next_on', (SELECT min(ap.starts_at) FROM public.appointments ap WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (public.patient_cluster(a.tenant_id, r.patient_id)) AND public.appointment_live(ap) AND ap.starts_at > clock_timestamp())) ORDER BY r.sold_at DESC, r.id)
      FROM public.package_report_rows(a.tenant_id, a.branch_id, p_item, clock_timestamp()) r JOIN public.patients p ON p.tenant_id = a.tenant_id AND p.id = r.patient_id JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = r.branch_id), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.report_package_people(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.report_package_people(uuid, uuid) TO clinic_app;
