-- 0605_clinic_name_of_the_day: rsettings (AU-people-settings-8).
-- A bill printed again carries the clinic's name of the day it was issued: the display name (SET-1 is versioned) and the PT (tenant_name_changes, 0554). The receipt keeps its
-- printed text already. A display name that came from the site has no history, so today's stands there.
CREATE FUNCTION public.clinic_names_at(p_at timestamptz) RETURNS TABLE (brand text, legal text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(nullif(btrim(public.followup_setting(t.id, 'SET-1', p_at) ->> 'nama'), ''),
      (SELECT nullif(btrim(s.brand_name), '') FROM public.public_sites s WHERE s.tenant_id = t.id), n.legal), n.legal
    FROM public.tenants t
   CROSS JOIN LATERAL (SELECT coalesce((SELECT c.old_name FROM public.tenant_name_changes c WHERE c.tenant_id = t.id AND c.state = 'applied' AND c.decided_at > p_at
        ORDER BY c.decided_at LIMIT 1), t.legal_name) AS legal) n
   WHERE t.id = public.app_tenant_id() AND public.app_staff_id() IS NOT NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinic_names_at(timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.clinic_names_at(timestamptz) TO clinic_app;--> statement-breakpoint
-- The words under an empty display name: what is used then (0593), as in src/modules/settings/registry.ts.
UPDATE public.setting_defs SET spec = jsonb_set(spec, '{f,0,s,off}', '"Nama di situs atau nama PT"'::jsonb) WHERE key = 'SET-1' AND spec #>> '{f,0,k}' = 'nama';
