-- 0610_onboarding_move_and_training: rvendor
-- AU-growth-vendor-21: two more points of the preparation, for the whole clinic. Pindah Data: which file, who checked it, how many rows. Pelatihan: which roles
-- were trained. Both are asked for and shown before Mulai Beroperasi; neither keeps a clinic from opening, so they stand in no list of blockers and in no count of it.
ALTER TABLE public.onboarding_checklist_items DROP CONSTRAINT onboarding_checklist_items_item_check;
--> statement-breakpoint
ALTER TABLE public.onboarding_checklist_items ADD CONSTRAINT onboarding_checklist_items_item_check CHECK (
  (branch_id IS NULL AND item IN ('entity_tax','catalog','staff_credentials','money_settings','payment_port','waba','satusehat','data_move','training'))
  OR (branch_id IS NOT NULL AND item = 'branch_setup'));
--> statement-breakpoint
ALTER TABLE public.onboarding_checklist_items DROP CONSTRAINT onboarding_checklist_items_na_check;
--> statement-breakpoint
ALTER TABLE public.onboarding_checklist_items ADD CONSTRAINT onboarding_checklist_items_na_check CHECK (
  status <> 'not_applicable' OR (item IN ('payment_port','waba','satusehat','data_move') AND length(btrim(coalesce(note, ''))) BETWEEN 3 AND 500));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.onboarding_checklist_seed(p_tenant uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  INSERT INTO public.onboarding_checklist_items (tenant_id, branch_id, item)
  SELECT p_tenant, NULL, k FROM unnest(array['entity_tax','catalog','staff_credentials','money_settings','payment_port','waba','satusehat','data_move','training']) k
  UNION ALL
  SELECT p_tenant, b.id, 'branch_setup' FROM public.branches b WHERE b.tenant_id = p_tenant
  ON CONFLICT (tenant_id, branch_id, item) DO NOTHING
$function$;
--> statement-breakpoint
-- the clinics being prepared now; one that is open keeps its list as it was locked
INSERT INTO public.onboarding_checklist_items (tenant_id, branch_id, item)
SELECT r.id, NULL, k FROM public.tenants_registry r CROSS JOIN unnest(ARRAY['data_move','training']) k
 WHERE r.lifecycle_state = 'onboarding' AND EXISTS (SELECT 1 FROM public.onboarding_checklist_items c WHERE c.tenant_id = r.id)
ON CONFLICT (tenant_id, branch_id, item) DO NOTHING;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.tenant_go_live_blockers(p_tenant uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT coalesce((SELECT array_agg(x ORDER BY o, k) FROM (
    -- HYG-014 (PR-59, DEC-045): the signed processor agreement, checked when onboarding started, is
    -- checked again here: revoked, replaced by an unapproved file or expired since, it blocks go-live
    -- and is named first.
    SELECT 0 AS o, '' AS k, 'agreement:processor_agreement_signed' AS x
     WHERE NOT coalesce((SELECT public.evidence_item_open(i.id) FROM public.evidence_items i
                          WHERE i.tenant_id = p_tenant AND i.obligation_key = 'processor_agreement_signed'), false)
    UNION ALL
    SELECT 1 AS o, CASE WHEN c.branch_id IS NULL THEN 0 ELSE 1 END || ':' || coalesce(b.code, '') || ':' || c.item AS k,
           'checklist:' || c.item || coalesce('@' || b.code, '') AS x
      FROM public.onboarding_checklist_items c LEFT JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
     WHERE c.tenant_id = p_tenant AND c.status = 'open' AND c.item NOT IN ('data_move','training') -- asked, never a blocker (0610)
    UNION ALL
    SELECT 1, '9', 'checklist:not_seeded' WHERE NOT EXISTS (SELECT 1 FROM public.onboarding_checklist_items c WHERE c.tenant_id = p_tenant)
    UNION ALL
    SELECT 2, lpad(n::text, 4, '0'), 'vendor:' || v FROM unnest(public.vendor_go_live_blockers()) WITH ORDINALITY AS u(v, n)
    UNION ALL
    SELECT 3, g.obligation_key, 'clinical:' || g.obligation_key
      FROM public.feature_gates g
     WHERE g.key = 'clinical_go_live'
       AND NOT CASE (SELECT scope FROM public.compliance_obligations WHERE key = g.obligation_key)
             WHEN 'vendor' THEN public.vendor_evidence_open(g.obligation_key)
             WHEN 'tenant' THEN coalesce((SELECT public.evidence_item_open(i.id) FROM public.evidence_items i
                                           WHERE i.tenant_id = p_tenant AND i.obligation_key = g.obligation_key), false)
             ELSE false END
  ) q), '{}')
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_clinic_stage(p_tenant uuid, p_now timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH r AS (SELECT lifecycle_state AS state, created_at FROM public.tenants_registry WHERE id = p_tenant AND lifecycle_state IN ('provisioning','onboarding')),
       i AS (SELECT CASE WHEN x.state = 'issued' AND x.expires_at <= p_now THEN 'expired' ELSE x.state END AS state
               FROM public.tenant_owner_invitations x WHERE x.tenant_id = p_tenant ORDER BY x.requested_at DESC, x.id DESC LIMIT 1),
       b AS (SELECT u.x, u.x LIKE 'vendor:%' OR u.x IN ('checklist:payment_port','checklist:waba','checklist:satusehat','checklist:not_seeded') AS ours
               FROM r, unnest(public.tenant_go_live_blockers(p_tenant)) u(x) WHERE r.state = 'onboarding'),
       c AS (SELECT greatest((SELECT r.created_at FROM r),
                    (SELECT max(e.at) FROM public.tenant_lifecycle_events e WHERE e.tenant_id = p_tenant),
                    (SELECT max(k.updated_at) FROM public.onboarding_checklist_items k WHERE k.tenant_id = p_tenant),
                    (SELECT max(v.updated_at) FROM public.evidence_items v WHERE v.tenant_id = p_tenant),
                    (SELECT max(greatest(o.requested_at, o.approved_at, o.closed_at)) FROM public.tenant_owner_invitations o WHERE o.tenant_id = p_tenant)) AS at)
  SELECT jsonb_build_object(
           'step', CASE
             WHEN r.state = 'onboarding' THEN CASE WHEN EXISTS (SELECT 1 FROM b) THEN 'preparing' ELSE 'ready_to_open' END
             WHEN public.tenant_has_role(p_tenant, 'owner') THEN
               CASE WHEN coalesce((SELECT public.evidence_item_open(v.id) FROM public.evidence_items v WHERE v.tenant_id = p_tenant AND v.obligation_key = 'processor_agreement_signed'), false)
                    THEN 'ready_to_start' ELSE 'agreement' END
             ELSE CASE (SELECT i.state FROM i) WHEN 'pending' THEN 'invite_approval' WHEN 'issued' THEN 'invite_sent' WHEN 'expired' THEN 'invite_expired' ELSE 'invite_none' END END,
           'total', CASE WHEN r.state = 'onboarding' THEN (SELECT count(*) FROM public.onboarding_checklist_items k WHERE k.tenant_id = p_tenant AND k.item NOT IN ('data_move','training')) + 1
                      + (SELECT count(*) FROM public.feature_gates f JOIN public.compliance_obligations z ON z.key = f.obligation_key WHERE f.key = 'clinical_go_live' AND z.scope = 'tenant') END,
           'open', (SELECT count(*) FROM b WHERE b.x NOT LIKE 'vendor:%' AND b.x <> 'checklist:not_seeded'),
           'clinic_open', (SELECT count(*) FROM b WHERE NOT b.ours), 'vendor_open', (SELECT count(*) FROM b WHERE b.ours),
           'blockers', coalesce((SELECT jsonb_agg(b.x) FROM b), '[]'::jsonb),
           'changed_at', (SELECT c.at FROM c), 'still_days', greatest(0, floor(extract(epoch FROM p_now - (SELECT c.at FROM c)) / 86400))::int)
    FROM r
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_checklist_set(p_token text, p_ip text, p_tenant uuid, p_branch uuid, p_item text, p_status text, p_note text, p_owner uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  w record;
  v_state text;
  v_id uuid;
BEGIN
  IF public.vendor_session_valid(p_token) AND p_tenant IS NOT NULL AND EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, ARRAY['onboarding','platform_owner'], 'checklist_set', p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT lifecycle_state INTO v_state FROM public.tenants_registry WHERE id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'checklist_set', NULL, NULL, 'denied', 'not_found', p_ip);
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND');
  END IF;
  SELECT c.id INTO v_id FROM public.onboarding_checklist_items c
   WHERE c.tenant_id = p_tenant AND c.branch_id IS NOT DISTINCT FROM p_branch AND c.item = p_item FOR UPDATE;
  IF v_id IS NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'checklist_set', p_tenant, p_tenant, 'denied', 'not_found', p_ip);
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND');
  END IF;
  IF v_state <> 'onboarding' THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'checklist_set', p_tenant, v_id, 'denied', 'not_onboarding', p_ip);
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'not_onboarding');
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('open','done','not_applicable')
     OR (p_status = 'not_applicable' AND (p_item NOT IN ('payment_port','waba','satusehat','data_move') OR length(btrim(coalesce(p_note, ''))) NOT BETWEEN 3 AND 500))
     OR (p_status = 'done' AND p_item IN ('data_move','training') AND length(btrim(coalesce(p_note, ''))) < 3) -- the note is the point: file, rows, who checked; the roles
     OR length(coalesce(p_note, '')) > 500
     OR (p_owner IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.vendor_staff v JOIN public.vendor_staff_roles r ON r.staff_id = v.id
                                             WHERE v.id = p_owner AND v.state = 'active' AND r.role IN ('onboarding','platform_owner'))) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'checklist_set', p_tenant, v_id, 'denied', 'invalid_input', p_ip);
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT');
  END IF;
  UPDATE public.onboarding_checklist_items
     SET status = p_status, note = nullif(btrim(coalesce(p_note, '')), ''), owner_staff = p_owner, updated_by = w.staff_id, updated_at = now()
   WHERE id = v_id;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'checklist_set', p_tenant, v_id, 'success', NULL, p_ip);
  -- HYG-008b: authority re-read after the last wait, before this exit.
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.vendor_console_onboarding_facts(p_token text, p_ip text, p_tenant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v record;
  g record;
  v_roles text[] := ARRAY['onboarding','platform_owner'];
  v_why text;
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
  v_res jsonb;
BEGIN
  -- staff_access before anything that can log or lock the tenant's rows, as vendor_console_checklist_set does (0307): tenant_lifecycle_apply_request
  -- asks for the same rows.
  IF public.vendor_session_valid(p_token) AND p_tenant IS NOT NULL AND EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  END IF;
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session');
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, v_roles, 'onboarding_facts_read', p_tenant, p_tenant, v.second_factor_at, interval '12 hours');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  v_why := CASE WHEN p_tenant IS NULL OR NOT EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant) THEN 'not_found'
    WHEN NOT EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = p_tenant AND lifecycle_state = 'onboarding') THEN 'not_onboarding'
    WHEN NOT public.onboarding_grant_active(p_tenant) THEN 'grant_not_active' END;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'onboarding_facts_read', p_tenant, NULL, 'denied', v_why, p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
    RETURN jsonb_build_object('ok', false, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' ELSE 'ERR_FORBIDDEN' END, 'reason', v_why);
  END IF;
  v_res := jsonb_build_object('ok', true,
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'address', length(btrim(coalesce(b.address, ''))) > 0,
                              'open_days', (SELECT count(DISTINCT h.weekday) FROM public.branch_hours h WHERE h.tenant_id = b.tenant_id AND h.branch_id = b.id),
                              'rooms', (SELECT count(*) FROM public.rooms r WHERE r.tenant_id = b.tenant_id AND r.branch_id = b.id AND r.is_active)) ORDER BY b.code)
                            FROM public.branches b WHERE b.tenant_id = p_tenant), '[]'::jsonb),
    'services', (SELECT count(*) FROM public.catalog_versions x JOIN public.catalog_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
                  WHERE x.tenant_id = p_tenant AND x.state = 'active' AND i.kind = 'service'),
    'services_no_price', (SELECT count(*) FROM public.catalog_versions x JOIN public.catalog_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
                           WHERE x.tenant_id = p_tenant AND x.state = 'active' AND i.kind = 'service' AND x.normal_price = 0),
    'services_no_staff', (SELECT count(*) FROM public.catalog_versions x JOIN public.catalog_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
                           WHERE x.tenant_id = p_tenant AND x.state = 'active' AND i.kind = 'service'
                             AND NOT EXISTS (SELECT 1 FROM public.service_staff_eligibility e WHERE e.tenant_id = x.tenant_id AND e.version_id = x.id)),
    'staff', (SELECT count(*) FROM public.staff s WHERE s.tenant_id = p_tenant),
    'credentials_waiting', (SELECT count(*) FROM public.staff_credentials c WHERE c.tenant_id = p_tenant AND c.state = 'pending'),
    'credentials_ok', (SELECT count(*) FROM public.staff_credentials c WHERE c.tenant_id = p_tenant AND c.state = 'verified' AND c.ended_at IS NULL AND (c.expires_on IS NULL OR c.expires_on >= v_today)),
    'tax_set', EXISTS (SELECT 1 FROM public.tax_profile_changes t WHERE t.tenant_id = p_tenant),
    'payment_methods_set', EXISTS (SELECT 1 FROM public.setting_versions t WHERE t.tenant_id = p_tenant AND t.key = 'SET-14' AND t.branch_id IS NULL AND t.state IN ('active','superseded')),
    'roles', coalesce((SELECT jsonb_agg(x.role ORDER BY x.role) FROM (SELECT DISTINCT q.role FROM public.staff_roles q WHERE q.tenant_id = p_tenant) x), '[]'::jsonb), -- whom to train: the roles, no person
    'whatsapp', public.vendor_service_connected(p_tenant, 'whatsapp'), 'satusehat', public.vendor_service_connected(p_tenant, 'satusehat'),
    'papers', coalesce((SELECT jsonb_object_agg(z.key, coalesce((SELECT CASE WHEN public.evidence_item_open(e.id) THEN 'approved' ELSE e.state END FROM public.evidence_items e
                                                                   WHERE e.tenant_id = p_tenant AND e.obligation_key = z.key), 'missing'))
                          FROM public.compliance_obligations z
                         WHERE z.scope = 'tenant' AND (z.key = 'processor_agreement_signed' OR z.key IN (SELECT f.obligation_key FROM public.feature_gates f WHERE f.key = 'clinical_go_live'))), '{}'::jsonb));
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'onboarding_facts_read', p_tenant, NULL, 'success', 'read', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$function$;
