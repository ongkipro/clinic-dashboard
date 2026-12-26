-- 0429_site_custom_design: c-custom
-- Custom designs of the public clinic site (CLINIC-SITE.md 6, ADR-7). REVIEW_REQUIRED (vendor access, tenancy).
-- 1. The first two rows of the flag catalogue and its writer: only platform_owner, second factor of the last 10 minutes, decision number and reason, both logs.
-- 2. tenant_site_designs: which design of our own code draws the site of one clinic. The database knows a key and a contract number, never code or markup.
--    preview: patients still see the default. active: needs an opened preview. Back to the default: the vendor, or the Owner of the clinic. Rows are never deleted.
-- 3. public_site_design(slug): what the public site asks. Flag off or row ended: NULL at once, so the default is drawn.
INSERT INTO public.platform_feature_flags (key, label, description, tender_ref) VALUES
  ('site_custom_design', 'Desain situs khusus', 'Situs klinik memakai desain yang dibuat atas permintaan klinik itu.', 'CLINIC-SITE 6'),
  ('public_api', 'Sambungan API situs', 'Situs milik klinik sendiri boleh membaca data yang sudah terbit dan membuat janji lewat API.', 'CLINIC-SITE 9');--> statement-breakpoint

-- Why the flag stands as it does; the vendor log holds codes only.
ALTER TABLE public.tenant_feature_flags ADD COLUMN reason text;--> statement-breakpoint
ALTER TABLE public.tenant_feature_flags ADD CONSTRAINT tenant_feature_flags_reason_check CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 3 AND 300);--> statement-breakpoint

CREATE TABLE public.tenant_site_designs (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7(),
  tenant_id uuid NOT NULL REFERENCES public.tenants_registry(id) ON DELETE restrict,
  design_key text NOT NULL,
  contract integer NOT NULL,
  state text NOT NULL DEFAULT 'preview',
  created_by uuid NOT NULL REFERENCES public.vendor_staff(id) ON DELETE restrict,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  opened_at timestamptz,
  activated_by uuid REFERENCES public.vendor_staff(id) ON DELETE restrict,
  activated_at timestamptz,
  decision_ref text,
  reason text,
  ended_by_vendor uuid REFERENCES public.vendor_staff(id) ON DELETE restrict,
  ended_by_clinic uuid,
  ended_at timestamptz,
  end_reason text,
  CONSTRAINT tenant_site_designs_clinic_fk FOREIGN KEY (tenant_id, ended_by_clinic) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT tenant_site_designs_key_check CHECK (design_key ~ '^[a-z][a-z0-9-]{2,39}$' AND design_key <> 'default' AND contract BETWEEN 1 AND 99),
  CONSTRAINT tenant_site_designs_state_check CHECK (state IN ('preview','active','ended')),
  CONSTRAINT tenant_site_designs_active_check CHECK (
    num_nulls(activated_by, activated_at, decision_ref, reason) IN (0, 4) AND (state <> 'active' OR activated_at IS NOT NULL AND opened_at IS NOT NULL)
    AND (state <> 'preview' OR activated_at IS NULL) AND (decision_ref IS NULL OR decision_ref ~ '^DEC-[0-9]{3,5}$') AND (reason IS NULL OR length(btrim(reason)) BETWEEN 3 AND 300)),
  CONSTRAINT tenant_site_designs_end_check CHECK (
    (state = 'ended') = (ended_at IS NOT NULL) AND (state = 'ended') = (num_nonnulls(ended_by_vendor, ended_by_clinic) = 1)
    AND (end_reason IS NULL OR length(btrim(end_reason)) BETWEEN 3 AND 300))
);--> statement-breakpoint
CREATE UNIQUE INDEX tenant_site_designs_active_uq ON public.tenant_site_designs (tenant_id) WHERE state = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX tenant_site_designs_preview_uq ON public.tenant_site_designs (tenant_id) WHERE state = 'preview';--> statement-breakpoint
ALTER TABLE public.tenant_site_designs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.tenant_site_designs FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.tenant_site_designs', 'platform', 'vendor/site-designs', '{}', 'vendor_console_site_design_step, site_design_back_to_default (src/modules/vendor/site-designs)', 'none');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.tenant_site_designs', 'never');--> statement-breakpoint

-- History stays: a row is never deleted, an ended row never changes, and who, what and when of a step never change afterwards.
CREATE FUNCTION public.tenant_site_designs_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.state = 'ended'
     OR (NEW.id, NEW.tenant_id, NEW.design_key, NEW.contract, NEW.created_by, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.design_key, OLD.contract, OLD.created_by, OLD.created_at)
     OR OLD.state = 'active' AND (NEW.state = 'preview' OR (NEW.activated_by, NEW.activated_at, NEW.decision_ref, NEW.reason, NEW.opened_at)
          IS DISTINCT FROM (OLD.activated_by, OLD.activated_at, OLD.decision_ref, OLD.reason, OLD.opened_at)) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the history of site designs is kept' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tenant_site_designs_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER tenant_site_designs_guard BEFORE UPDATE OR DELETE ON public.tenant_site_designs FOR EACH ROW EXECUTE FUNCTION public.tenant_site_designs_guard();--> statement-breakpoint

-- Fitur Khusus Klinik: one flag of one clinic on or off. Switching off needs no preparation: every reader asks the flag each time.
CREATE FUNCTION public.vendor_console_flag_set(p_token text, p_ip text, p_tenant uuid, p_key text, p_on boolean, p_decision text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner'];
  -- the log keeps codes only, so the feature is part of the action
  v_action text := concat_ws('_', CASE WHEN p_on THEN 'flag_on' ELSE 'flag_off' END, (SELECT left(f.key, 32) FROM public.platform_feature_flags f WHERE f.key = p_key));
  v_decision text := upper(btrim(coalesce(p_decision, '')));
  v_state text;
  v_why text;
  v_res jsonb;
BEGIN
  IF public.vendor_session_valid(p_token) AND p_tenant IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, v_action, p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT r.lifecycle_state INTO v_state FROM public.tenants_registry r WHERE r.id = p_tenant;
  v_why := CASE
    WHEN v_state IS NULL OR NOT EXISTS (SELECT 1 FROM public.platform_feature_flags f WHERE f.key = p_key) THEN 'not_found'
    WHEN p_on IS NULL OR v_decision !~ '^DEC-[0-9]{3,5}$' OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN 'invalid_input'
    WHEN p_on = coalesce((SELECT tf.enabled FROM public.tenant_feature_flags tf WHERE tf.tenant_id = p_tenant AND tf.flag_key = p_key), false) THEN 'flag_moved' END;
  IF v_why IS NULL THEN
    INSERT INTO public.tenant_feature_flags AS tf (tenant_id, flag_key, enabled, decision_ref, approved_by, updated_at, reason)
    VALUES (p_tenant, p_key, p_on, v_decision, w.account_id, clock_timestamp(), btrim(p_reason))
    ON CONFLICT (tenant_id, flag_key) DO UPDATE SET enabled = excluded.enabled, decision_ref = excluded.decision_ref, approved_by = excluded.approved_by, updated_at = excluded.updated_at, reason = excluded.reason;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, p_tenant, NULL, CASE WHEN v_why IS NULL THEN 'success' ELSE 'denied' END, v_why, p_ip);
  v_res := CASE WHEN v_why IS NULL THEN jsonb_build_object('ok', true)
    ELSE jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END) END;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_flag_set(text, text, uuid, text, boolean, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_flag_set(text, text, uuid, text, boolean, text, text) TO clinic_vendor;--> statement-breakpoint

-- The list of Fitur Khusus Klinik (body of 0140): writes are open now, and a clinic is shown by its name.
CREATE OR REPLACE FUNCTION public.vendor_console_flags(p_token text, p_ip text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v record;
  g record;
  v_roles text[] := ARRAY['platform_owner'];
  v_res jsonb;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session');
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, v_roles, 'flags_read', NULL, NULL, v.second_factor_at, interval '12 hours');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  v_res := jsonb_build_object(
    'ok', true,
    'writesOpen', true,
    'catalogue', coalesce((
      SELECT jsonb_agg(jsonb_build_object('key', f.key, 'label', f.label, 'description', f.description, 'tenderRef', f.tender_ref) ORDER BY f.key)
        FROM public.platform_feature_flags f
    ), '[]'::jsonb),
    'assignments', coalesce((
      SELECT jsonb_agg(jsonb_build_object('tenantId', tf.tenant_id, 'clinic', t.legal_name, 'flagKey', tf.flag_key, 'enabled', tf.enabled, 'decisionRef', tf.decision_ref, 'reason', tf.reason, 'updatedAt', tf.updated_at)
                       ORDER BY t.legal_name, tf.tenant_id, tf.flag_key)
        FROM public.tenant_feature_flags tf LEFT JOIN public.tenants t ON t.id = tf.tenant_id
    ), '[]'::jsonb),
    'clinics', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', t.legal_name, 'state', r.lifecycle_state) ORDER BY t.legal_name, r.id)
        FROM public.tenants_registry r JOIN public.tenants t ON t.id = r.id
    ), '[]'::jsonb)
  );
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'flags_read', NULL, NULL, 'success', 'list', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint

-- Desain Situs of one clinic: what is live, what is in preview, and the whole history.
CREATE FUNCTION public.vendor_console_site_design_list(p_token text, p_ip text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner'];
  v_res jsonb;
BEGIN
  SELECT * INTO w FROM public.vendor_console_guard(p_token, p_ip, 'console_site_design_list');
  IF w.refusal IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.vendor_staff_roles r WHERE r.staff_id = w.staff_id AND r.role = ANY (v_roles)) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', coalesce(w.refusal, 'role_not_held'));
  END IF;
  v_res := jsonb_build_object('ok', true,
    'clinics', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', t.legal_name, 'slug', s.slug, 'published', s.state = 'published' AND r.lifecycle_state = 'live',
                 'flag', coalesce(tf.enabled, false)) ORDER BY t.legal_name, r.id)
               FROM public.tenants_registry r JOIN public.tenants t ON t.id = r.id JOIN public.public_sites s ON s.tenant_id = r.id
               LEFT JOIN public.tenant_feature_flags tf ON tf.tenant_id = r.id AND tf.flag_key = 'site_custom_design'
              WHERE tf.enabled OR EXISTS (SELECT 1 FROM public.tenant_site_designs d WHERE d.tenant_id = r.id)), '[]'::jsonb),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'tenant_id', d.tenant_id, 'design', d.design_key, 'contract', d.contract, 'state', d.state,
                 'created_by', c.display_name, 'created_at', d.created_at, 'opened_at', d.opened_at, 'activated_by', a.display_name, 'activated_at', d.activated_at,
                 'decision', d.decision_ref, 'reason', d.reason, 'ended_by', e.display_name, 'ended_by_clinic', d.ended_by_clinic IS NOT NULL, 'ended_at', d.ended_at, 'end_reason', d.end_reason)
                 ORDER BY d.created_at DESC, d.id DESC)
               FROM public.tenant_site_designs d JOIN public.vendor_staff c ON c.id = d.created_by
               LEFT JOIN public.vendor_staff a ON a.id = d.activated_by LEFT JOIN public.vendor_staff e ON e.id = d.ended_by_vendor), '[]'::jsonb));
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_site_design_list(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_site_design_list(text, text) TO clinic_vendor;--> statement-breakpoint

-- preview: choose a design, patients see nothing of it. cancel: the preview goes. activate: the previewed design, once it was opened and drew without an error.
-- end: back to the default at once; it works with the flag off too.
CREATE FUNCTION public.vendor_console_site_design_step(p_token text, p_ip text, p_tenant uuid, p_step text, p_design text, p_contract integer, p_decision text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  p public.tenant_site_designs;
  a public.tenant_site_designs;
  v_roles text[] := ARRAY['platform_owner'];
  v_step text := CASE WHEN p_step IN ('preview','cancel','activate','end') THEN p_step END;
  v_action text := 'site_design_' || coalesce(v_step, 'preview');
  v_decision text := upper(btrim(coalesce(p_decision, '')));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_flag boolean;
  v_id uuid;
  v_now timestamptz;
  v_why text;
  v_res jsonb;
BEGIN
  IF public.vendor_session_valid(p_token) AND p_tenant IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, v_action, p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO p FROM public.tenant_site_designs d WHERE d.tenant_id = p_tenant AND d.state = 'preview' FOR UPDATE;
  SELECT * INTO a FROM public.tenant_site_designs d WHERE d.tenant_id = p_tenant AND d.state = 'active' FOR UPDATE;
  v_flag := coalesce((SELECT tf.enabled FROM public.tenant_feature_flags tf WHERE tf.tenant_id = p_tenant AND tf.flag_key = 'site_custom_design'), false);
  v_now := clock_timestamp();
  v_why := CASE
    WHEN NOT EXISTS (SELECT 1 FROM public.public_sites s WHERE s.tenant_id = p_tenant) THEN 'not_found'
    WHEN v_step IS NULL
      OR v_step IN ('preview','activate') AND (coalesce(p_design, '') !~ '^[a-z][a-z0-9-]{2,39}$' OR p_design = 'default' OR p_contract IS NULL OR p_contract NOT BETWEEN 1 AND 99)
      OR v_step = 'activate' AND (v_decision !~ '^DEC-[0-9]{3,5}$' OR length(v_reason) NOT BETWEEN 3 AND 300)
      OR v_step = 'end' AND length(v_reason) NOT BETWEEN 3 AND 300 THEN 'invalid_input'
    WHEN v_step IN ('preview','activate') AND NOT v_flag THEN 'design_flag_off'
    WHEN v_step = 'preview' AND a.design_key = p_design AND a.contract = p_contract THEN 'design_moved'
    WHEN v_step = 'cancel' AND p.id IS NULL OR v_step = 'end' AND a.id IS NULL THEN 'design_moved'
    -- what the page showed must still be what is switched on
    WHEN v_step = 'activate' AND (p.id IS NULL OR p.design_key <> p_design OR p.contract <> p_contract) THEN 'design_moved'
    WHEN v_step = 'activate' AND p.opened_at IS NULL THEN 'design_not_opened' END;
  IF v_why IS NULL THEN
    IF v_step IN ('preview','cancel') AND p.id IS NOT NULL THEN
      UPDATE public.tenant_site_designs SET state = 'ended', ended_by_vendor = w.staff_id, ended_at = v_now WHERE id = p.id;
      v_id := p.id;
    END IF;
    IF v_step IN ('activate','end') AND a.id IS NOT NULL THEN
      UPDATE public.tenant_site_designs SET state = 'ended', ended_by_vendor = w.staff_id, ended_at = v_now, end_reason = v_reason WHERE id = a.id;
      v_id := a.id;
    END IF;
    IF v_step = 'preview' THEN
      INSERT INTO public.tenant_site_designs (tenant_id, design_key, contract, created_by, created_at) VALUES (p_tenant, p_design, p_contract, w.staff_id, v_now) RETURNING id INTO v_id;
    ELSIF v_step = 'activate' THEN
      UPDATE public.tenant_site_designs SET state = 'active', activated_by = w.staff_id, activated_at = v_now, decision_ref = v_decision, reason = v_reason WHERE id = p.id;
      v_id := p.id;
    END IF;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, p_tenant, v_id, CASE WHEN v_why IS NULL THEN 'success' ELSE 'denied' END, v_why, p_ip);
  v_res := CASE WHEN v_why IS NULL THEN jsonb_build_object('ok', true, 'id', v_id)
    ELSE jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END) END;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_site_design_step(text, text, uuid, text, text, integer, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_site_design_step(text, text, uuid, text, text, integer, text, text) TO clinic_vendor;--> statement-breakpoint

-- What the public site asks for every page: the design in use, or NULL for the default. No tenant id leaves.
CREATE FUNCTION public.public_site_design(p_slug text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('key', d.design_key, 'contract', d.contract)
    FROM public.public_sites s
    JOIN public.tenant_site_designs d ON d.tenant_id = s.tenant_id AND d.state = 'active'
    JOIN public.tenant_feature_flags tf ON tf.tenant_id = s.tenant_id AND tf.flag_key = 'site_custom_design' AND tf.enabled
   WHERE s.slug = lower(btrim(coalesce(p_slug, '')))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.public_site_design(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.public_site_design(text) TO clinic_app;--> statement-breakpoint
-- The preview page tells that the design drew the home page without falling back. Only a preview row can get the mark, and only once.
CREATE FUNCTION public.public_site_design_opened(p_slug text, p_design text, p_contract integer) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  UPDATE public.tenant_site_designs d SET opened_at = clock_timestamp()
    FROM public.public_sites s
   WHERE s.slug = lower(btrim(coalesce(p_slug, ''))) AND d.tenant_id = s.tenant_id AND d.state = 'preview' AND d.opened_at IS NULL
     AND d.design_key = p_design AND d.contract = p_contract
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.public_site_design_opened(text, text, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.public_site_design_opened(text, text, integer) TO clinic_app;--> statement-breakpoint

-- Situs > Tampilan of the clinic: is a custom design in use, and since when.
CREATE FUNCTION public.site_design_current() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner','admin_pusat','marketing'], NULL);
  RETURN (SELECT jsonb_build_object('key', d.design_key, 'contract', d.contract, 'since', d.activated_at)
            FROM public.tenant_site_designs d JOIN public.tenant_feature_flags tf ON tf.tenant_id = d.tenant_id AND tf.flag_key = 'site_custom_design' AND tf.enabled
           WHERE d.tenant_id = a.tenant_id AND d.state = 'active');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_design_current() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_design_current() TO clinic_app;--> statement-breakpoint
-- The Owner takes the default back without asking KlinikMu.
CREATE FUNCTION public.site_design_back_to_default() RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public._site_actor(ARRAY['owner'], NULL);
  UPDATE public.tenant_site_designs SET state = 'ended', ended_by_clinic = a.staff_id, ended_at = clock_timestamp() WHERE tenant_id = a.tenant_id AND state = 'active' RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RETURN false;
  END IF;
  PERFORM public.audit_append('settings_change', 'site_design', v_id, 'success', 'site_design_default');
  RETURN true;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.site_design_back_to_default() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.site_design_back_to_default() TO clinic_app;--> statement-breakpoint

-- Body of 0425 with one more word: /pratinjau/ on the booking host (parity: src/lib/hosts.ts RESERVED_SEGMENTS).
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
    'webhook','klinik','pratinjau'
  ]::text[];
$$;
