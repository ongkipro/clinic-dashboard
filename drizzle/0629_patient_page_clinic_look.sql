-- 0629_patient_page_clinic_look: sr-outside
-- A patient who opens a link sees the clinic she knows (S-patient-1): the name of clinic_brand (0593) instead of the PT, the colour of the published site when the
-- setting has none, and the address name of that site, from which the page takes the logo and the way to booking (S-patient-2). Nothing about a patient is added.
-- patient_page_view on 0507 and survey_page on 0597 with that one step changed; same signatures, one key more in the answer, no table changes: the code before this file works on.
CREATE FUNCTION public.clinic_look(p_tenant uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('clinic_name', public.clinic_brand(p_tenant), 'site_slug', o.slug,
      'accent', coalesce(nullif(btrim(public.followup_setting(p_tenant, 'SET-1', p_now) ->> 'aksen'), ''), CASE WHEN o.slug IS NOT NULL THEN s.accent_hex END))
    FROM (SELECT 1) one
    LEFT JOIN public.public_sites s ON s.tenant_id = p_tenant
    LEFT JOIN LATERAL public._public_booking_tenant(s.slug) o ON true
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinic_look(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_page_view(p_token_hash text, p_session_hash text, p_now timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record;
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_out jsonb;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the patient page is unbound' USING ERRCODE = '42501';
  END IF;
  g := public.patient_page_at(p_token_hash);
  IF g.id IS NULL THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;
  IF g.kind = 'aftercare' THEN
    v_out := public.aftercare_link_lookup(p_token_hash, p_session_hash, p_now) || jsonb_build_object('code_by', 'whatsapp', 'can_send', true);
  ELSE
    v_out := jsonb_build_object('branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = g.tenant_id AND b.id = g.branch_id),
      'masked_phone', CASE WHEN g.phone IS NULL THEN NULL ELSE '•••• ' || right(g.phone, 4) END,
      'can_send', g.phone IS NOT NULL AND (public.patient_page_route(g.tenant_id, g.branch_id)).number_id IS NOT NULL, 'code_by', g.code_by,
      'state', CASE WHEN g.ended OR NOT g.whole THEN 'ended' WHEN g.expires_at <= v_now THEN 'link_expired'
                    WHEN p_session_hash IS NOT NULL AND g.session_hash = p_session_hash AND g.session_expires_at > v_now THEN 'verified'
                    WHEN g.locked_until > v_now THEN 'otp_locked' WHEN g.code_expires_at > v_now THEN 'otp_sent' ELSE 'ready' END);
  END IF;
  v_out := v_out || public.clinic_look(g.tenant_id, v_now) || jsonb_build_object('contact', (SELECT b.whatsapp_number FROM public.branches b WHERE b.tenant_id = g.tenant_id AND b.whatsapp_number IS NOT NULL ORDER BY (b.id = g.branch_id) DESC, b.created_at, b.id LIMIT 1));
  IF v_out ->> 'state' = 'verified' AND g.whole THEN
    PERFORM set_config('app.tenant_id', g.tenant_id::text, true);
    v_out := v_out || jsonb_build_object('page', public.patient_page_content(g.tenant_id, g.patient_id, v_now));
    PERFORM set_config('app.tenant_id', '', true);
  END IF;
  RETURN v_out;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.survey_page(p_token text, p_score integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l public.survey_links;
  v public.visits;
  v_state text;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the survey page is unbound' USING ERRCODE = '42501';
  END IF;
  IF p_score IS NOT NULL AND p_score NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: score' USING ERRCODE = '22023';
  END IF;
  SELECT x.* INTO l FROM public.survey_links x JOIN public.tenants_registry tr ON tr.id = x.tenant_id AND tr.lifecycle_state IN ('onboarding','live','suspended') WHERE x.token = p_token;
  IF l.id IS NULL THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;
  IF p_score IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || l.tenant_id::text, 0));
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = l.tenant_id AND x.id = l.visit_id;
  v_state := CASE WHEN EXISTS (SELECT 1 FROM public.surveys s WHERE s.tenant_id = l.tenant_id AND s.visit_id = l.visit_id) THEN 'answered'
                  WHEN l.expires_at <= clock_timestamp() THEN 'over'
                  WHEN v.closed_at IS NULL AND NOT (v.doctor IN ('done','not_needed') AND v.treatment IN ('done','not_needed')) THEN 'early'
                  ELSE 'open' END;
  IF p_score IS NOT NULL AND v_state = 'open' THEN
    PERFORM set_config('app.tenant_id', l.tenant_id::text, true);
    IF NOT public.tenant_capability('care_message') THEN
      RAISE EXCEPTION 'ERR_TENANT_SUSPENDED' USING ERRCODE = '42501';
    END IF;
    PERFORM public.real_patient_gate_assert(l.tenant_id);
    PERFORM public.survey_write(l.tenant_id, v, p_score, 'patient:' || l.id::text, NULL, 'patient');
    PERFORM set_config('app.tenant_id', '', true);
    v_state := 'answered';
  END IF;
  RETURN jsonb_build_object('state', v_state,
    'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = l.tenant_id AND b.id = l.branch_id),
    'contact', (SELECT b.whatsapp_number FROM public.branches b WHERE b.tenant_id = l.tenant_id AND b.whatsapp_number IS NOT NULL ORDER BY (b.id = l.branch_id) DESC, b.created_at, b.id LIMIT 1)) || public.clinic_look(l.tenant_id, clock_timestamp());
END
$$;
