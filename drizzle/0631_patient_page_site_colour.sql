-- 0631_patient_page_site_colour: sr-outside
-- S-patient-1, a repair of 0629: SET-1 always answers with a colour (its default is ours), so the colour of the published site never came through. The setting
-- counts only when it differs from that default; then the site's colour; then the default. clinic_look on 0629, same signature, internal as before.
CREATE OR REPLACE FUNCTION public.clinic_look(p_tenant uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('clinic_name', public.clinic_brand(p_tenant), 'site_slug', o.slug,
      'accent', coalesce(nullif(c.own, c.ours), CASE WHEN o.slug IS NOT NULL THEN s.accent_hex END, c.own))
    FROM (SELECT nullif(btrim(public.followup_setting(p_tenant, 'SET-1', p_now) ->> 'aksen'), '') own, public.setting_default('SET-1') ->> 'aksen' ours) c
    LEFT JOIN public.public_sites s ON s.tenant_id = p_tenant
    LEFT JOIN LATERAL public._public_booking_tenant(s.slug) o ON true
$$;
