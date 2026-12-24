-- 0416_notices_before_sign_in: a-edges
-- What the sign-in page may say to somebody who is not signed in: a gangguan or pemeliharaan meant for every clinic that touches the whole app or
-- the sign-in itself, a planned one from a day before it starts. Kind, title and time only: the text, the news and everything meant for chosen
-- clinics stay behind the sign-in (platform_notices_open, 0399).
CREATE FUNCTION public.platform_notices_entry() RETURNS TABLE (id uuid, kind text, title text, state text, starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT n.id, n.kind, n.title, n.state, n.starts_at, n.ends_at
    FROM public.platform_notices n
   WHERE n.published_at IS NOT NULL AND n.closed_at IS NULL AND n.audience = 'all' AND n.kind IN ('incident','maintenance')
     AND (n.parts = '{}'::text[] OR n.parts && ARRAY['app','sign_in'])
     AND (n.kind = 'incident' OR n.state = 'running' OR n.ends_at > now() AND n.starts_at < now() + interval '24 hours')
   ORDER BY n.kind, n.published_at DESC, n.id
   LIMIT 2
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.platform_notices_entry() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.platform_notices_entry() TO clinic_app;
